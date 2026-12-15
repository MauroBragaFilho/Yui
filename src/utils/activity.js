import { ActivityType } from 'discord.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkWatchedUsers, checkActiveRadio, resolveEventPresence } from './watchedPresence.js';
import { presencaVivaLigada } from '../core/presencaViva/chave.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PRESENCE_PATH = path.join(__dirname, '../data/presence.json');

const ACTIVITY_TYPE_MAP = {
    Playing: ActivityType.Playing,
    Watching: ActivityType.Watching,
    Listening: ActivityType.Listening,
    Competing: ActivityType.Competing,
    Custom: ActivityType.Custom,
};

const DEFAULT_CONFIG = {
    defaultIntervalHours: 2,
    statuses: [
        { type: 'Custom', text: 'GTA Online Updates', status: 'online' },
    ],
};

let cachedConfig = null;
let cachedMtimeMs = 0;

function loadPresenceConfig() {
    try {
        const stat = fs.statSync(PRESENCE_PATH);
        if (cachedConfig && stat.mtimeMs === cachedMtimeMs) {
            return cachedConfig;
        }
        const raw = fs.readFileSync(PRESENCE_PATH, 'utf-8');
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed.statuses) || parsed.statuses.length === 0) {
            throw new Error('presence.json não contém uma lista "statuses" válida.');
        }
        cachedConfig = parsed;
        cachedMtimeMs = stat.mtimeMs;
        return cachedConfig;
    } catch (err) {
        console.warn(`[Activity] Falha ao ler presence.json (usando fallback): ${err.message}`);
        return DEFAULT_CONFIG;
    }
}

// ──────────────────────────────────────────────────────────────
// Config ajustável do sistema
// ──────────────────────────────────────────────────────────────

const CHECK_INTERVAL_MS = 30_000;   // frequência da checagem de eventos
const MIN_SET_PRESENCE_INTERVAL_MS = 12_000; // respeita o rate limit do Discord
const EVENT_DEBOUNCE_CHECKS = 3;    // nº de checagens "sem evento" antes de liberar o ciclo

// ──────────────────────────────────────────────────────────────
// Estado interno
// ──────────────────────────────────────────────────────────────

let clientRef = null;
let cycleTimer = null;       // timer do ciclo normal (presence.json)
let checkTimer = null;       // timer da checagem de eventos

let currentIndex = 0;            // posição no ciclo normal
let currentPresenceSource = 'cycle'; // 'watched' | 'radio' | 'cycle'
let consecutiveNullChecks = 0;  // debounce antes de voltar ao ciclo
let lastPresenceUpdate = 0;     // cooldown do rate limit

// ──────────────────────────────────────────────────────────────
// Presença viva (YUI_PRESENCA_VIVA=ativo; padrão off = nada daqui roda e o status fica idêntico ao de antes)
// Prioridade: live > pessoa acompanhada > rádio > vídeo novo (90 min) > frases pensadas > presence.json.
// ──────────────────────────────────────────────────────────────

let pvMotor = null;

/** A IA que o bot já usa para textos curtos fora de conversa (o mesmo caminho do rádio e do semanal do GTA). `sensitive: false`: o status é público em todos os servidores. */
async function iaDaPresenca(prompt) {
    const { generateResponse } = await import('../handlers/llmHandler.js');
    return generateResponse(prompt, null, { allowSearch: false, disableTools: true, noHistory: true, sensitive: false, isInternalComment: true });
}

/** O bônus da semana do GTA (só leitura), se o semanal já estiver no banco; senão null. Dado público. */
async function gtaDaPresenca() {
    try {
        const { weeklyRepository } = await import('../database/repositories/weeklyRepo.js');
        const { limparDeTerceiros } = await import('../core/presencaViva/texto.js');
        const w = weeklyRepository.getLatestValidWeekly();
        const bonus = Array.isArray(w?.data?.bonus) ? w.data.bonus.slice(0, 2) : [];
        const linhas = bonus.map((x) => {
            const ativ = (Array.isArray(x?.atividades) ? x.atividades : []).slice(0, 3).map((a) => limparDeTerceiros(a, 40)).filter(Boolean).join(', ');
            const mult = limparDeTerceiros(x?.multiplicador, 8);
            return ativ && mult ? `${mult}x em ${ativ}` : null;
        }).filter(Boolean);
        // A semana vai junto: o motor a grava no estado da presença e o cérebro (que não abre o banco do semanal, dono = bot) a lê de lá para o assunto na DM.
        return linhas.length ? { semana: String(w?.event_week ?? ''), linhas } : null;
    } catch { return null; }
}

async function motorDaPresenca() {
    if (!presencaVivaLigada()) return null;
    if (!pvMotor) {
        const m = await import('../core/presencaViva/motor.js');
        pvMotor = m.motorDoBot({ log: (l) => console.warn(l), ia: iaDaPresenca, gta: gtaDaPresenca });
    }
    return pvMotor;
}

/** Espera a promessa até `ms` (o timer não segura o processo); depois segue sem ela. Nunca lança. */
function esperarNoMaximo(promessa, ms) {
    let timer = null;
    const prazo = new Promise((r) => { timer = setTimeout(r, ms); timer.unref?.(); });
    return Promise.race([Promise.resolve(promessa).catch(() => {}), prazo]).finally(() => clearTimeout(timer));
}

function applyTexto(clientInstance, texto, status) {
    return applyPresence(clientInstance, { type: ActivityType.Custom, name: 'custom', state: texto }, status || 'online');
}


// ──────────────────────────────────────────────────────────────
// Aplicação de presence (com cooldown de rate limit)
// ──────────────────────────────────────────────────────────────

function applyPresence(clientInstance, activityPayload, statusText) {
    if (!clientInstance || !clientInstance.user) return false;

    const now = Date.now();
    if (now - lastPresenceUpdate < MIN_SET_PRESENCE_INTERVAL_MS) {
        return false;
    }
    lastPresenceUpdate = now;

    clientInstance.user.setPresence({
        activities: [activityPayload],
        status: statusText || 'online',
    });
    return true;
}

// ──────────────────────────────────────────────────────────────
// Ciclo normal (Fonte 3 — presence.json)
// ──────────────────────────────────────────────────────────────

function applyCycleStatus(clientInstance) {
    if (!clientInstance || !clientInstance.user) return;

    const config = loadPresenceConfig();

    // Frases "pensadas" pela IA substituem o ciclo enquanto valem; o presence.json é a reserva.
    const pensada = pvMotor && presencaVivaLigada() ? pvMotor.proximaPensada() : null;
    if (pensada) {
        if (applyTexto(clientInstance, pensada, 'online')) console.log(`[Activity][Pensada] "${pensada}"`);
        scheduleCycle(clientInstance, {}, config.defaultIntervalHours);
        return;
    }

    const list = config.statuses;
    if (currentIndex >= list.length) currentIndex = 0;

    const entry = list[currentIndex];
    const activityType = ACTIVITY_TYPE_MAP[entry.type] ?? ActivityType.Custom;

    const activityPayload = { type: activityType };
    if (activityType === ActivityType.Custom) {
        activityPayload.name = 'custom';
        activityPayload.state = entry.text;
    } else {
        activityPayload.name = entry.text;
    }

    const applied = applyPresence(clientInstance, activityPayload, entry.status || 'online');
    if (applied) {
        console.log(`[Activity][Ciclo] ${entry.type}: "${entry.text}" (${entry.status || 'online'})`);
        currentIndex = (currentIndex + 1) % list.length;
    }

    scheduleCycle(clientInstance, entry, config.defaultIntervalHours);
}

function scheduleCycle(clientInstance, entry, defaultIntervalHours) {
    if (cycleTimer) clearTimeout(cycleTimer);

    const hours = typeof entry.intervalHours === 'number' && entry.intervalHours > 0
        ? entry.intervalHours
        : (defaultIntervalHours || 2);

    cycleTimer = setTimeout(() => {
        if (currentPresenceSource === 'cycle') {
            applyCycleStatus(clientInstance);
        }
    }, hours * 60 * 60 * 1000);
}

// ──────────────────────────────────────────────────────────────
// Aplicação de evento (Fontes 1 e 2)
// ──────────────────────────────────────────────────────────────

async function applyEvent(clientInstance, event, pv = null) {
    const resolved = resolveEventPresence(event);
    if (!resolved) return;
    if (pv) {
        // Com a presença viva, o texto pode vir da IA (validado por código); o modelo de presenceEvents.json é a reserva.
        const rotulo = event.eventType === 'radio_track' ? event.extra?.track : event.label;
        const fato = event.eventType === 'radio_track' || event.eventType === 'listening_music'
            ? `${event.extra?.track ?? ''} de ${event.extra?.artist ?? ''}` : (event.extra?.game ?? '');
        let texto = null;
        try {
            texto = await pv.fraseParaDiscord({ chave: `${event.eventType}:${event.userId ?? ''}:${rotulo}:${fato}`.slice(0, 200), tipo: event.eventType, rotulo, fato });
        } catch { texto = null; }
        if (texto && applyTexto(clientInstance, texto, resolved.status)) {
            console.log(`[Activity][${event.eventType}] ${event.label || ''} → "${texto}" (IA)`);
            return;
        }
        if (texto) return;
    }

    const applied = applyPresence(clientInstance, resolved.activityPayload, resolved.status);
    if (applied) {
        console.log(`[Activity][${event.eventType}] ${event.label || ''} → "${resolved.activityPayload.name}"`);
    }
}

// ──────────────────────────────────────────────────────────────
// Checagem de eventos (Timer rápido)
// ──────────────────────────────────────────────────────────────

async function runEventCheck() {
    if (!clientRef || !clientRef.user) return;

    let watchedEvent = null;
    let radioEvent = null;

    // Presença viva (null com a chave desligada: nada muda abaixo). A live vence tudo; o vídeo novo só entra se nada acima dele estiver acontecendo.
    let pv = null;
    try { pv = await motorDaPresenca(); } catch { pv = null; }
    // A leitura (feeds, IA) segue sozinha em segundo plano (tick() é uma por vez); a checagem de 30 s espera no máximo 3 s por ela, para não atrasar pessoa acompanhada e rádio.
    if (pv) await esperarNoMaximo(pv.tick(), 3_000);
    const pvLive = pv ? pv.eventoDeLive() : null;

    if (!pvLive) {
        try {
            watchedEvent = await checkWatchedUsers(clientRef);
        } catch {
            watchedEvent = null;
        }

        if (!watchedEvent) {
            try {
                const radio = checkActiveRadio();
                if (radio) {
                    radioEvent = { eventType: 'radio_track', extra: radio };
                    if (pv) pv.anotarFaixa({ track: radio.track, artist: radio.artist });
                }
            } catch {
                radioEvent = null;
            }
        }
    }

    const activeEvent = watchedEvent || radioEvent;
    const pvVideo = pv && !pvLive && !activeEvent ? pv.eventoDeVideo() : null;

    if (pvLive || pvVideo) {
        const alvo = pvLive || pvVideo;
        consecutiveNullChecks = 0;
        if (currentPresenceSource !== 'viva') {
            currentPresenceSource = 'viva';
            console.log(`[Activity] Controle assumido por: presença viva (${alvo.tipo})`);
        }
        if (applyTexto(clientRef, alvo.texto, 'online')) console.log(`[Activity][${alvo.tipo}] ${alvo.rotulo} → "${alvo.texto}"`);
    } else if (activeEvent) {
        consecutiveNullChecks = 0;
        if (currentPresenceSource !== (watchedEvent ? 'watched' : 'radio')) {
            currentPresenceSource = watchedEvent ? 'watched' : 'radio';
            console.log(`[Activity] Controle assumido por: ${currentPresenceSource}`);
        }
        applyEvent(clientRef, activeEvent, pv).catch(() => {});
    } else {
        consecutiveNullChecks++;
        if (currentPresenceSource !== 'cycle' && consecutiveNullChecks >= EVENT_DEBOUNCE_CHECKS) {
            currentPresenceSource = 'cycle';
            consecutiveNullChecks = 0;
            console.log('[Activity] Sem eventos ativos — retomando ciclo normal.');
            applyCycleStatus(clientRef);
        }
    }
}

function startEventChecker(client) {
    if (checkTimer) clearInterval(checkTimer);
    checkTimer = setInterval(() => {
        runEventCheck();
    }, CHECK_INTERVAL_MS);
}

// ──────────────────────────────────────────────────────────────
// API pública (compatível com o que já existia)
// ──────────────────────────────────────────────────────────────

function startActivityUpdater(client) {
    if (cycleTimer) {
        clearTimeout(cycleTimer);
        cycleTimer = null;
    }
    if (checkTimer) {
        clearInterval(checkTimer);
        checkTimer = null;
    }
    if (client) clientRef = client;
    currentIndex = 0;
    currentPresenceSource = 'cycle';
    consecutiveNullChecks = 0;

    if (presencaVivaLigada()) motorDaPresenca().catch(() => {}); // prepara o motor (o primeiro ciclo ainda sai pelo presence.json)

    if (clientRef && clientRef.user) {
        applyCycleStatus(clientRef);
    }
    startEventChecker(clientRef);
}

function updateBotActivity(clientInstance, queueLength) {
    if (!clientInstance || !clientInstance.user) return;
    if (!cycleTimer) {
        startActivityUpdater(clientInstance);
    } else if (!clientRef) {
        clientRef = clientInstance;
    }
}

export { updateBotActivity, startActivityUpdater, runEventCheck as _checarEventosParaTeste };
export default { updateBotActivity, startActivityUpdater };

