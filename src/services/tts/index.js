/**
 * Fachada do TTS (a Yui falando e respondendo na call de voz).
 *
 * É a ÚNICA porta que o resto do bot usa. Costura os módulos de src/services/tts/:
 *
 *   texto da IA -> decideSpeak (contexto) -> checkSpeakableText (texto BRUTO)
 *     -> normalizeForSpeech -> checkSpeakableText (texto FINAL, com a transcrição)
 *     -> prepareSpeech (modo + frases) -> fila do servidor (output.js)
 *     -> por frase: engine.synthesize -> toDiscordPcm -> player
 *
 * Regras que explicam o código:
 *  - NADA aqui lança nem bloqueia. `initTts` e `speakVoiceReply` engolem qualquer erro
 *    (o texto já está no chat; falhar na fala nunca pode derrubar a resposta).
 *  - `speakVoiceReply` é síncrona e dispara-e-esquece: até a fila tudo é síncrono (portões,
 *    normalização, divisão em frases); a síntese acontece depois, dentro de `job.synth`,
 *    chamado pelo gerenciador, que já trata a rejeição de cada frase.
 *  - O módulo não importa llmHandler/voiceHandler: tudo que depende do Discord entra por
 *    `deps` (síncronas; falha, ausência ou promessa = nega). Isso evita o ciclo de imports.
 *  - Privacidade nos logs: SÓ metadados (servidor, usuário, provedor, contagens, ms, razão).
 *    Nunca o texto falado, a transcrição, a `message` de um erro nem saída de processo.
 *  - Importar este arquivo não abre processo, timer, banco nem pasta de logs. O logger do
 *    projeto só é carregado na primeira mensagem (e `overrides.logger` o substitui nos testes).
 *  - Nenhum processo pesado sobe no boot: o SAPI só é sondado "por fora" (o powershell.exe
 *    existe?). O helper residente (~150 MB) nasce na 1ª fala ou em `warmupTts()`.
 *
 * Provedores: `sapi` (voz do Windows, local), `edge` e `azure` (nuvem da Microsoft) e `omniroute` (nuvem, pelo gateway de IA: a Leda do Gemini TTS;
 * providers/omniroute.js) e `gemini` (a mesma Leda direto no Google, com a chave paga: providers/gemini.js). O Piper ficou para depois (T1b §1).
 *
 * Contrato de `deps` (todas SÍNCRONAS): isEnabled(guildId), isBanned(userId, guildId),
 * isBot(userId, guildId) (só `false` EXATO prova humano; `undefined`/`null`/desconhecido = bot),
 * isRadioActive(guildId), isAiCallActive(guildId),
 * isUserInSameVoice(guildId, userId), canSpeakInChannel(guildId), containsForbidden(text),
 * matchesTrigger(text), resolveName(guildId, id[, kind]) e isOpusAvailable(). Opcional:
 * isStageChannel(guildId, connection).
 */

import { existsSync } from 'node:fs';
import { getTtsConfig } from './config.js';
import { normalizeForSpeech } from './normalize.js';
import { FIXED_PHRASES, prepareSpeech } from './segment.js';
import { pcmDurationMs, toDiscordPcm } from './audio.js';
import { createEngine } from './engine.js';
import { criarSomAosPoucos } from './aosPoucos.js';
import { aplicarDsp, criarAvisoDeValorInvalido, criarAvisoDoDsp, perfilDsp } from './dsp.js';
import { createSapiProvider, getPowerShellPath } from './providers/sapi.js';
import { createEdgeProvider } from './providers/edge.js';
import { createAzureProvider } from './providers/azure.js';
import { createOmnirouteProvider } from './providers/omniroute.js';
import { createGeminiProvider } from './providers/gemini.js';
import { checkSpeakableText, createLimiter, decideSpeak, findPii, isBlockedSpeech } from './policy.js';
import { createSpeakerManager } from './output.js';
import { registrarRecarga } from '../../core/recargaAoVivo.js';

// Helpers puros que o voiceHandler/llmHandler usam mesmo com o TTS desligado.
export {
  echoesInput,
  isParrotRequest,
  isStopCommand,
  looksLikeToolJson,
  wakeWordInFirstWords,
} from './policy.js';

/** Teto do cache de PCM das frases fixas (só RAM). */
const FIXED_CACHE_MAX_BYTES = 20 * 1024 * 1024;
/** A voz Maria fala ~12 caracteres por segundo: serve para estimar o gasto do orçamento. */
const CHARS_PER_SECOND = 12;
/** Recusas esperadas e frequentes (TTS desligado no servidor etc.) não enchem o log. */
const QUIET_REASONS = new Set(['tts-off', 'not-voice', 'guild-disabled']);
const QUIET_LOG_MS = 10 * 60_000;
const MAX_REASON_KEYS = 50;
const FIXED_TEXTS = new Set(Object.values(FIXED_PHRASES));
/** Por quanto tempo uma 1ª frase adiantada espera a entrega do texto no chat antes de ser jogada fora. */
const ADIANTADA_VALE_MS = 20_000;
/** Fins de resposta que indicam problema (o resto — fim normal, interrupção, troca — é só informação). */
const FAILURE_REASONS = new Set([
  'synth-failed',
  'synth-timeout',
  'next-sentence-timeout',
  'no-connection',
  'not-ready',
  'buffering-timeout',
  'error',
]);

const NOOP = () => {};

// ── Utilidades ────────────────────────────────────────────────────────

/** Etiqueta segura para log: só caracteres simples e curta (IDs, razões, códigos). */
function tag(value, fallback = 'desconhecido') {
  const s = String(value ?? '').replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 40);
  return s || fallback;
}

/** Nome de modelo ou de voz para log/status (vem da configuração do dono): como `tag`, mas deixa passar a "/" e o "@" (google/gemini-3.8-flash-tts). */
function modelTag(value) {
  return String(value ?? '').replace(/[^A-Za-z0-9_.:/@-]/g, '').slice(0, 80) || 'desconhecido';
}

/** Código/nome do erro, nunca a mensagem (pode carregar texto falado ou saída de processo). */
function errTag(err) {
  try {
    return tag(err?.code || err?.name, 'ERRO');
  } catch {
    return 'ERRO';
  }
}

/**
 * Chama uma dependência SÍNCRONA. Falha (ausente, lançou ou devolveu promessa) vem como
 * `{ failed: true }`: uma promessa seria sempre "verdadeira" e liberaria a fala por engano.
 */
function syncCall(fn, ...args) {
  if (typeof fn !== 'function') return { failed: true };
  try {
    const value = fn(...args);
    if (value && typeof value.then === 'function') {
      try { value.then(null, NOOP); } catch { /* ignora */ }
      return { failed: true };
    }
    return { value };
  } catch {
    return { failed: true };
  }
}

function abortError() {
  return Object.assign(new Error('aborted'), { code: 'ABORTED' });
}

/** Logger padrão: carrega o logger do projeto na 1ª mensagem (ele cria a pasta de logs). */
function createLazyLogger() {
  let loaded = null;
  const emit = (level) => (msg) => {
    loaded ??= import('../../utils/logger.js').then((m) => m.logger).catch(() => null);
    loaded.then((l) => l?.[level]?.(msg)).catch(NOOP);
  };
  return { info: emit('info'), warn: emit('warn'), error: emit('error'), debug: emit('debug') };
}

/**
 * Logger injetado, blindado: um método ausente ou que lança nunca derruba a fala nem o boot.
 * Sem logger (ou com algo que não é objeto), usa o do projeto, carregado sob demanda.
 */
function safeLogger(candidate) {
  if (!candidate || typeof candidate !== 'object') return createLazyLogger();
  const wrap = (level) => (msg) => {
    try { candidate[level]?.(msg); } catch { /* o log nunca derruba nada */ }
  };
  return { info: wrap('info'), warn: wrap('warn'), error: wrap('error'), debug: wrap('debug') };
}

/**
 * O nome de uma menção (apelido de terceiros) pode ser falado? Fica de fora o que a lista de bloqueio pega
 * mesmo disfarçado ("pu.ta", "p u t a", "pu<ZWSP>ta"), a lista do banHandler, a palavra de ativação (a Yui
 * falando o próprio nome aciona o microfone de novo) e dado pessoal. Dependência ausente, que lança ou
 * assíncrona = nega. Negar só omite o nome da frase; a resposta continua.
 */
function mentionNameSpeakable(name, deps) {
  const compact = name.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '');
  if (!compact) return true; // só símbolos: o normalizador descarta
  if (isBlockedSpeech(name) || isBlockedSpeech(compact) || findPii(name)) return false;
  const denied = (fn, ...args) => {
    const r = syncCall(fn, ...args);
    return r.failed || Boolean(r.value);
  };
  return !(denied(deps.containsForbidden, name) || denied(deps.containsForbidden, compact) || denied(deps.matchesTrigger, name));
}

/** Procura o nome de uma menção no cache do cliente (sem rede). Só se `deps.resolveName` faltar. */
function clientNameLookup(client) {
  return (guildId, id, kind) => {
    const guild = client?.guilds?.cache?.get?.(guildId);
    if (!guild) return null;
    if (kind === 'role') return guild.roles?.cache?.get?.(id)?.name ?? null;
    if (kind === 'channel') return guild.channels?.cache?.get?.(id)?.name ?? null;
    const member = guild.members?.cache?.get?.(id);
    return member?.displayName ?? member?.user?.globalName ?? member?.user?.username ?? null;
  };
}

// ── Cache LRU de PCM das frases fixas ─────────────────────────────────

/**
 * Cache LRU em RAM. Guarda o PCM já no formato do Discord das frases fixas ("O resto está
 * no chat." etc.), que se repetem e custam uma síntese cada. Os Buffers guardados NÃO podem
 * ser alterados por quem os recebe (o stream do player lê por `subarray`, sem copiar).
 */
export function createPcmCache(maxBytes = FIXED_CACHE_MAX_BYTES) {
  const map = new Map(); // a ordem de inserção é a ordem de uso (o mais antigo vem primeiro)
  let bytes = 0;
  let hits = 0;
  let misses = 0;
  return {
    get(key) {
      const pcm = map.get(key);
      if (!pcm) {
        misses += 1;
        return null;
      }
      map.delete(key);
      map.set(key, pcm); // usado agora: vai para o fim
      hits += 1;
      return pcm;
    },
    set(key, pcm) {
      if (!Buffer.isBuffer(pcm) || pcm.length === 0 || pcm.length > maxBytes) return false;
      const old = map.get(key);
      if (old) {
        bytes -= old.length;
        map.delete(key);
      }
      map.set(key, pcm);
      bytes += pcm.length;
      while (bytes > maxBytes && map.size > 1) {
        const [oldestKey, oldest] = map.entries().next().value;
        map.delete(oldestKey);
        bytes -= oldest.length;
      }
      return true;
    },
    clear() {
      map.clear();
      bytes = 0;
    },
    stats() {
      return { entries: map.size, bytes, maxBytes, hits, misses };
    },
  };
}

// ── Estado do módulo ──────────────────────────────────────────────────

/** Instância ativa (null = TTS desligado ou ainda não iniciado). */
let tts = null;
let lastInit = { enabled: false, reason: 'not-initialized' };

// ── Recarga sem reinício (etapa 2, 12/12/2026) ──────────────────────
// As chaves do painel que a voz lê ao ligar. Mudou uma delas: a voz espera nenhuma call estar falando (nem com fala na fila) e religa com as MESMAS dependências
// da subida (`initTts`); a Yui continua na call (a conexão é do voiceHandler; a voz só solta o player dela). Os contadores dos tetos (falas do dia no OmniRoute,
// caracteres do mês no Azure e do dia no Edge) passam para a voz nova: mudar um ajuste não zera o teto.
export const CHAVES_DA_VOZ = Object.freeze([
  'YUI_TTS_ENABLED', 'YUI_TTS_GEMINI', 'YUI_TTS_GEMINI_MODELO', 'YUI_TTS_OMNIROUTE', 'YUI_TTS_CLOUD', 'YUI_TTS_OMNIROUTE_KEEPALIVE_MINUTES', 'YUI_TTS_ESPERA_429_S', 'YUI_TTS_OMNIROUTE_ESTILO',
  'YUI_TTS_OMNIROUTE_MODELO', 'YUI_TTS_OMNIROUTE_VOZ', 'YUI_TTS_OMNIROUTE_TETO_DIA', 'YUI_TTS_OMNIROUTE_TIMEOUT_MS', 'YUI_TTS_AZURE_VOICE', 'YUI_TTS_EDGE_VOICE',
  'YUI_TTS_SAPI_RATE', 'YUI_TTS_MAX_CHARS', 'YUI_TTS_MAX_SENTENCES', 'YUI_TTS_MAX_SENTENCE_CHARS', 'YUI_TTS_MAX_SECONDS', 'YUI_TTS_USER_GAP_SECONDS',
  'YUI_TTS_USER_PER_MIN', 'YUI_TTS_GUILD_PER_MIN', 'YUI_TTS_GLOBAL_PER_MIN', 'YUI_TTS_BARGE_IN', 'YUI_TTS_BARGE_IN_MS', 'AZURE_SPEECH_KEY', 'AZURE_SPEECH_REGION',
]);
/** As opções da última `initTts` (o cliente e as dependências da subida), para a recarga ligar a voz do mesmo jeito. */
let ultimasOpcoes = null;
/** Os contadores que a próxima `initTts` herda (só a recarga preenche; uma subida normal começa do zero, como sempre). */
let usosHerdados = null;
let tirarRecargaDaVoz = null;
const novosUsos = () => ({ azure: { month: '', chars: 0 }, edge: { day: '', chars: 0 }, omniroute: { day: '', used: 0 } });

function newCounters() {
  // Mapas sem protótipo: a chave vem de uma razão de texto, e "__proto__" não pode ter efeito.
  return {
    requests: 0,
    accepted: 0,
    spoken: 0,
    skipped: Object.create(null),
    finished: Object.create(null),
    interrupts: 0,
    errors: 0,
  };
}

function bump(map, key) {
  const k = Object.hasOwn(map, key) || Object.keys(map).length < MAX_REASON_KEYS ? key : 'other';
  map[k] = (map[k] || 0) + 1;
}

// ── Provedores ────────────────────────────────────────────────────────

/**
 * O `probe()` do SAPI sobe o PowerShell (~1 s, ~150 MB) e o deixaria vivo por minutos. No boot
 * só conferimos o que é barato; a voz pt-BR é conferida na 1ª fala (ou em warmupTts()), e um
 * `SAPI_NOVOICE` vira falha normal do disjuntor.
 */
function withBootProbe(provider, env) {
  return {
    ...provider,
    async probe() {
      if (process.platform !== 'win32') return { ok: false, detail: 'o SAPI só existe no Windows' };
      let exe = false;
      try { exe = existsSync(getPowerShellPath(env)); } catch { /* conta como ausente */ }
      return exe
        ? { ok: true, detail: 'powershell.exe presente (voz conferida na 1ª fala)' }
        : { ok: false, detail: 'powershell.exe não encontrado' };
    },
  };
}

function buildProviders(cfg, overrides, log, now, usos = novosUsos()) {
  if (Array.isArray(overrides.providers)) {
    // Injetados (testes): a cadeia segue a ordem deles, salvo configuração explícita.
    if (!overrides.config?.providers) {
      cfg.providers = overrides.providers
        .map((p) => String(p?.name ?? '').trim().toLowerCase())
        .filter(Boolean);
    }
    return overrides.providers;
  }
  const out = [];
  for (const name of cfg.providers) {
    // Nomes ainda não implementados (piper, edge) e desconhecidos o engine avisa.
    if (name === 'sapi') {
      const sapi = createSapiProvider({ spawn: overrides.spawn, config: cfg, logger: log, now });
      out.push(withBootProbe(sapi, process.env));
    } else if (name === 'azure') {
      out.push(createAzureProvider({ config: cfg, env: process.env, logger: log, now, usage: usos.azure }));
    } else if (name === 'omniroute') {
      // Nuvem pelo OmniRoute: a chave própria (YUI_TTS_OMNIROUTE) e o texto sensível (YUI_TTS_OMNIROUTE_SENSIVEL) são decididos pela porta do próprio
      // provedor (engine.js); o endereço e a chave são os do provedor "omniroute" da IA, lidos do ambiente a cada fala.
      out.push(createOmnirouteProvider({ config: cfg, env: overrides.env ?? process.env, logger: log, now, usage: usos.omniroute }));
    } else if (name === 'gemini') {
      // Nuvem direto no Google: YUI_TTS_GEMINI, a chave paga e os tetos são conferidos pela porta do próprio provedor, a cada fala.
      out.push(createGeminiProvider({ config: cfg, env: overrides.env ?? process.env, logger: log, now }));
    } else if (name === 'edge') {
      // Nuvem: o motor só a usa com YUI_TTS_CLOUD=true e texto não sensível (porta de privacidade do engine.js).
      out.push(createEdgeProvider({ config: cfg, logger: log, now, usage: usos.edge }));
    }
  }
  return out;
}

// ── Inicialização ─────────────────────────────────────────────────────

/**
 * Liga o TTS. Nunca lança nem rejeita; o chamador pode não esperar a promessa
 * (`void initTts(...)`) sem atrasar o boot. A instância fica pronta ANTES da sondagem.
 *
 * @param {object} [o]
 * @param {object} [o.client]    cliente do Discord (só para resolver nomes de menção, se faltar deps.resolveName)
 * @param {object} [o.deps]      dependências síncronas (ver cabeçalho)
 * @param {object} [o.overrides] injeção para testes: env, config, providers, manager, logger, now, timers, spawn, voice
 * @returns {Promise<{ enabled: boolean, reason?: string, providers?: object[] }>}
 */
export async function initTts(options) {
  // Argumentos lidos aqui dentro (e não na assinatura): `initTts(null)` não pode lançar.
  const opts = options && typeof options === 'object' ? options : {};
  const client = opts.client ?? null;
  const ov = opts.overrides && typeof opts.overrides === 'object' ? opts.overrides : {};
  const log = safeLogger(ov.logger);
  let created = null;
  try {
    if (tts) {
      log.info('[TTS] initTts chamado de novo: a instância ativa foi mantida.');
      return { enabled: true, reason: 'already-initialized' };
    }
    // Recarga sem reinício: guarda como a voz foi ligada e se registra (uma vez) para religar quando o painel mudar uma das CHAVES_DA_VOZ.
    ultimasOpcoes = opts;
    tirarRecargaDaVoz ??= registrarRecarga('voz', CHAVES_DA_VOZ, () => recarregarTts());
    const usos = usosHerdados ?? novosUsos();
    usosHerdados = null;
    const cfg = { ...getTtsConfig(ov.env ?? process.env), ...(ov.config || {}) };
    if (!cfg.enabled) {
      log.info('[TTS] Desligado (YUI_TTS_ENABLED=false): nenhum processo será iniciado.');
      lastInit = { enabled: false, reason: 'disabled' };
      return { enabled: false, reason: 'disabled' };
    }

    const d = opts.deps && typeof opts.deps === 'object' ? opts.deps : {};
    const opus = syncCall(d.isOpusAvailable);
    if (opus.failed || !opus.value) {
      log.warn('[TTS] Desligado: o codificador Opus não está disponível (sem ele a Yui não consegue falar).');
      lastInit = { enabled: false, reason: 'no-opus' };
      return { enabled: false, reason: 'no-opus' };
    }

    // O MESMO @discordjs/voice (ESM) que o voiceHandler usa para entrar na call: ele guarda as conexões num registro
    // próprio, e a cópia CJS (que o output.js pegaria por `require`) tem OUTRO registro. Sem isto o getVoiceConnection
    // do gerenciador voltaria sempre vazio ("no-connection") e a Yui responderia no chat sem nunca falar.
    // Carregado antes de qualquer processo/objeto nascer; se falhar, o catch abaixo desliga o TTS com 1 linha de log.
    // (o await abre uma janela: confere de novo se outra chamada não ligou o TTS nesse meio tempo)
    const voiceLib = ov.manager ? null : (ov.voice ?? await import('@discordjs/voice'));
    if (tts) {
      log.info('[TTS] initTts chamado de novo: a instância ativa foi mantida.');
      return { enabled: true, reason: 'already-initialized' };
    }

    const now = typeof ov.now === 'function' ? ov.now : () => Date.now();
    const providers = buildProviders(cfg, ov, log, now, usos);
    const engine = createEngine({ providers, config: cfg, logger: log, now, timers: ov.timers, env: ov.env ?? process.env });
    if (engine.getStatus().chain.length === 0) {
      log.warn('[TTS] Desligado: nenhum provedor de voz implementado na configuração (YUI_TTS_PROVIDERS).');
      await engine.disposeAll();
      lastInit = { enabled: false, reason: 'no-providers' };
      return { enabled: false, reason: 'no-providers' };
    }

    const isRadioActive = (guildId) => {
      const r = syncCall(d.isRadioActive, guildId);
      return r.failed ? true : Boolean(r.value); // na dúvida o rádio manda (a música nunca é coberta)
    };
    const manager = ov.manager || createSpeakerManager({
      logger: log,
      config: cfg,
      voice: voiceLib,
      now: ov.now,
      timers: ov.timers,
      isRadioActive,
      isStageChannel: typeof d.isStageChannel === 'function' ? (g, conn) => d.isStageChannel(g, conn) : undefined,
    });

    const clientLookup = clientNameLookup(client);
    const runtime = {
      cfg,
      deps: d,
      log,
      now,
      engine,
      manager,
      usos, // os contadores dos tetos dos provedores de nuvem (passam para a voz nova na recarga)
      // Relógio monotônico em produção (mexer na hora do PC não pode travar os limites); testes injetam o deles.
      limiter: createLimiter({ config: cfg, now: typeof ov.now === 'function' ? ov.now : undefined }),
      cache: createPcmCache(),
      // Acabamento da voz (YUI_VOZ_DSP, desligado por padrão): o perfil é lido do ambiente a CADA fala (vale sem reiniciar). Os testes trocam o aplicador,
      // o caminho do FFmpeg e o spawn por `overrides` (dspAplicar, ffmpegPath, spawn).
      env: ov.env ?? process.env,
      dsp: {
        aplicar: typeof ov.dspAplicar === 'function' ? ov.dspAplicar : aplicarDsp,
        ffmpegPath: typeof ov.ffmpegPath === 'string' ? ov.ffmpegPath : null,
        spawn: typeof ov.spawn === 'function' ? ov.spawn : undefined,
        avisar: criarAvisoDoDsp({ logger: log, now }),
        avisarValor: criarAvisoDeValorInvalido({ logger: log }),
      },
      omniroute: providers.find((p) => p?.name === 'omniroute' && typeof p.getUsage === 'function') ?? null,
      counters: newCounters(),
      quietLogAt: new Map(),
      warming: null,
      timers: ov.timers,
      adiantadas: new Map(), // "servidor:usuário" -> 1ª frase já em síntese, à espera da entrega no chat (YUI_VOZ_ADIANTAR)
      keepWarm: { guilds: new Set(), timer: null }, // calls em que a Yui está com a voz ligada: o toque no OmniRoute roda enquanto houver alguma
      resolveName(guildId, id, kind) {
        // Lida a cada chamada: `deps` é um objeto vivo (o integrador pode trocar uma função).
        const r = syncCall(typeof d.resolveName === 'function' ? d.resolveName : clientLookup, guildId, id, kind);
        const name = !r.failed && typeof r.value === 'string' ? r.value : null;
        return name !== null && mentionNameSpeakable(name, d) ? name : null;
      },
    };
    created = runtime;
    tts = runtime; // pronta para falar já; a sondagem abaixo só tira da cadeia quem falhar

    const probes = await engine.probeAll();
    if (tts !== runtime) return { enabled: false, reason: 'shutdown' }; // encerrada durante a sondagem
    const summary = probes.map((p) => ({ name: tag(p.name), ok: Boolean(p.ok), detail: String(p.detail ?? '').slice(0, 120) }));
    for (const p of summary) {
      log.info(`[TTS] Provedor "${p.name}": ${p.ok ? 'disponível' : 'indisponível'} (${p.detail.replace(/[\r\n]+/g, ' ')}).`);
    }
    if (!summary.some((p) => p.ok)) {
      log.warn('[TTS] Nenhum provedor disponível: a Yui seguirá só em texto até algum voltar.');
    }
    log.info(
      `[TTS] Pronto: provedores=${cfg.providers.map((n) => tag(n)).join(',')}, nuvem=${cfg.cloud ? 'ligada' : 'desligada'}, ` +
        `${cfg.gemini && cfg.providers.includes('gemini') ? `gemini=ligado (${modelTag(cfg.geminiModel)}), ` : ''}${cfg.omniroute ? 'omniroute=ligado, ' : ''}limite=${cfg.maxChars} caracteres/${cfg.maxSentences} frases/${cfg.maxSeconds}s.`,
    );
    if (cfg.gemini && !cfg.providers.includes('gemini')) log.warn('[TTS] YUI_TTS_GEMINI=true, mas "gemini" não está em YUI_TTS_PROVIDERS: a voz com a chave paga não será usada.');
    if (cfg.omniroute) {
      if (cfg.providers.includes('omniroute')) {
        log.info(
          `[TTS] OmniRoute ligado: modelo=${modelTag(cfg.omnirouteModel)} voz=${modelTag(cfg.omnirouteVoice)} sensivel=${cfg.omnirouteSensitive ? 'sim' : 'nao'} ` +
            `teto_dia=${cfg.omnirouteDailyCap} prazo=${cfg.omnirouteTimeoutMs}ms (o endereco e a chave sao os do provedor "omniroute" da IA).`,
        );
      } else {
        log.warn('[TTS] YUI_TTS_OMNIROUTE=true, mas "omniroute" não está em YUI_TTS_PROVIDERS: a voz do OmniRoute não será usada.');
      }
    }
    lastInit = { enabled: true, reason: 'ready' };
    return { enabled: true, providers: summary };
  } catch (err) {
    log.error(`[TTS] Falha ao iniciar (${errTag(err)}): TTS desligado.`);
    lastInit = { enabled: false, reason: 'init-error' };
    const broken = created;
    if (broken && tts === broken) {
      tts = null;
      try { broken.manager.disposeAll?.('init-error'); } catch { /* ignora */ }
      try { await broken.engine.disposeAll(); } catch { /* ignora */ }
    }
    return { enabled: false, reason: 'init-error' };
  }
}

/**
 * Mantém o OmniRoute acordado enquanto a Yui está numa call com a voz ligada: de `omnirouteKeepaliveMinutes` em `omnirouteKeepaliveMinutes` (0 = nunca)
 * o motor faz um toque leve (GET /models). Começa em `warmupTts(guildId)` (entrada na call) e acaba quando a última call sai (`disposeGuild`) ou no
 * `shutdownTts`. O temporizador não segura o processo; nada daqui lança nem bloqueia a call ou a fala.
 */
function startKeepWarm(t, guildId) {
  try {
    const minutes = Number(t.cfg.omnirouteKeepaliveMinutes);
    const id = String(guildId ?? '');
    if (!id || !t.omniroute || t.cfg.omniroute !== true || !(minutes > 0)) return;
    const kw = t.keepWarm;
    kw.guilds.add(id);
    if (kw.timer) return;
    const setT = (...a) => (typeof t.timers?.setTimeout === 'function' ? t.timers.setTimeout(...a) : setTimeout(...a));
    const schedule = () => {
      if (tts !== t || !kw.guilds.size) { kw.timer = null; return; }
      try {
        kw.timer = setT(tick, minutes * 60_000);
        if (kw.timer && typeof kw.timer.unref === 'function') kw.timer.unref();
      } catch { kw.timer = null; }
    };
    const tick = () => {
      kw.timer = null;
      if (tts !== t || !kw.guilds.size) return;
      Promise.resolve().then(() => t.engine.keepWarm()).catch(() => {}).finally(schedule);
    };
    schedule();
  } catch { /* o toque nunca atrapalha a call */ }
}

function stopKeepWarm(t, guildId) {
  try {
    const kw = t.keepWarm;
    if (guildId === undefined) kw.guilds.clear(); else kw.guilds.delete(String(guildId));
    if (!kw.guilds.size && kw.timer) {
      const clearT = (h) => (typeof t.timers?.clearTimeout === 'function' ? t.timers.clearTimeout(h) : clearTimeout(h));
      try { clearT(kw.timer); } catch { /* ignora */ }
      kw.timer = null;
    }
  } catch { /* ignora */ }
}

/**
 * Sobe os helpers dos provedores (ex.: ao entrar numa call de servidor com `voice_tts` ligado),
 * para a 1ª fala não pagar a partida a frio do SAPI. Nunca rejeita. Chamadas simultâneas
 * dividem a mesma execução.
 * @returns {Promise<boolean>} true se o aquecimento rodou sem erro
 */
export async function warmupTts(guildId) {
  const t = tts;
  if (!t) return false;
  startKeepWarm(t, guildId);
  try {
    // Provedores (SAPI) e codificador Opus: a partida a frio do Opus trava o laço de eventos por ~100 ms,
    // melhor pagar isso ao entrar na call do que no meio da 1ª fala (e do áudio das outras calls).
    t.warming ??= Promise.all([
      t.engine.warmup(),
      Promise.resolve(t.manager.warmup?.()).catch(() => false),
    ]).finally(() => { t.warming = null; });
    await t.warming;
    return true;
  } catch (err) {
    t.log.warn(`[TTS] Falha ao aquecer (${errTag(err)}).`);
    return false;
  }
}

/**
 * Encerra tudo: cancela a fala, descarta os servidores, fecha os provedores e limpa o cache.
 * Serve ao desligamento do bot e aos testes. Nunca rejeita.
 */
export async function shutdownTts() {
  const t = tts;
  if (!t) return false;
  tts = null;
  lastInit = { enabled: false, reason: 'shutdown' };
  stopKeepWarm(t);
  for (const chave of [...t.adiantadas.keys()]) descartarAdiantada(t, chave);
  try { t.manager.disposeAll?.('shutdown'); } catch { /* ignora */ }
  try { await t.engine.disposeAll(); } catch { /* ignora */ }
  t.cache.clear();
  return true;
}

/** Alguma call está falando ou com fala na fila? Na dúvida (gerenciador sem o método ou com erro), true: a troca espera. */
function falaEmCurso(t) {
  try {
    if (typeof t.manager.algumaFalaEmCurso === 'function') return Boolean(t.manager.algumaFalaEmCurso());
    return true;
  } catch {
    return true;
  }
}

let recarga = null; // a recarga em andamento (uma só por vez)
let faseDaRecarga = null; // 'esperando' (a fala acabar) | 'religando'
let recarregarDeNovo = false; // chegou outra mudança enquanto religava

/**
 * Religa a voz com os ajustes atuais do ambiente (recarga sem reinício, etapa 2). Espera nenhuma call estar falando nem ter fala na fila: a fala em
 * andamento nunca é cortada pela troca. Mudanças seguidas viram uma recarga só. Nunca rejeita.
 * @param {{ intervaloMs?: number, avisoAposMs?: number, esperar?: (ms: number) => Promise<void> }} [o]  (testes) o passo da espera e o relógio
 * @returns {Promise<{ religada: boolean, motivo?: string, enabled?: boolean }>}
 */
export function recarregarTts({ intervaloMs = 250, avisoAposMs = 60_000, esperar = (ms) => new Promise((r) => { const h = setTimeout(r, ms); h.unref?.(); }) } = {}) {
  if (recarga) {
    // Esperando a fala acabar: a recarga que vem já lê o ambiente novo. Religando: pode ter lido antes da mudança, então religa mais uma vez no fim.
    if (faseDaRecarga === 'religando') recarregarDeNovo = true;
    return recarga;
  }
  recarga = (async () => {
    // O corpo só começa depois de `recarga` ser guardada: um caminho sem nenhuma espera (a voz nunca ligada) terminaria antes e deixaria a promessa
    // velha presa em `recarga`, e toda recarga seguinte devolveria esse resultado sem religar nada.
    await null;
    let r = { religada: false, motivo: 'nunca-ligada' };
    try {
      do {
        recarregarDeNovo = false;
        faseDaRecarga = 'esperando';
        let esperou = 0;
        let avisou = false;
        let avisouDeNovo = false;
        while (tts && falaEmCurso(tts)) {
          if (!avisou) { avisou = true; tts.log.info('[TTS] Ajuste da voz mudou no painel: a troca fica para quando a fala atual acabar.'); }
          if (esperou >= avisoAposMs && !avisouDeNovo) { avisouDeNovo = true; tts.log.info('[TTS] A call segue falando; a troca da voz continua esperando a fala acabar.'); }
          await esperar(intervaloMs);
          esperou += intervaloMs;
        }
        faseDaRecarga = 'religando';
        // Nunca ligada neste processo (sem Discord pronto, ou desligada antes da subida terminar): nada a religar; a subida lê o ambiente novo.
        if (!ultimasOpcoes) { r = { religada: false, motivo: 'nunca-ligada' }; continue; }
        const anterior = tts;
        const calls = anterior ? [...anterior.keepWarm.guilds] : [];
        usosHerdados = anterior?.usos ?? usosHerdados;
        if (anterior) await shutdownTts();
        const res = await initTts(ultimasOpcoes);
        usosHerdados = null;
        const nova = tts;
        if (nova) for (const g of calls) startKeepWarm(nova, g); // o toque no OmniRoute continua nas calls em que a Yui já estava
        (nova ?? anterior)?.log?.info?.(`[TTS] Voz religada com os ajustes novos do painel (${res?.enabled ? 'ligada' : `desligada: ${res?.reason ?? 'sem motivo'}`}).`);
        r = { religada: true, enabled: res?.enabled === true, ...(res?.enabled ? {} : { motivo: res?.reason }) };
      } while (recarregarDeNovo);
    } catch {
      r = { religada: false, motivo: 'erro' };
    } finally {
      faseDaRecarga = null;
      recarga = null;
    }
    return r;
  })();
  return recarga;
}

/** Só para teste: os contadores dos tetos da voz ligada agora (a recarga passa os mesmos para a voz nova). */
export function usosDaVozParaTeste() {
  return tts?.usos ?? null;
}

/** Só para teste: esquece as opções da subida e a recarga registrada (a próxima initTts registra de novo). */
export function esquecerRecargaDaVozParaTeste() {
  ultimasOpcoes = null;
  usosHerdados = null;
  try { tirarRecargaDaVoz?.(); } catch { /* */ }
  tirarRecargaDaVoz = null;
}

// ── Fala ──────────────────────────────────────────────────────────────

function skip(t, reason, guildId, userId) {
  const r = tag(reason, 'error');
  bump(t.counters.skipped, r);
  try {
    if (QUIET_REASONS.has(r)) {
      const at = t.now();
      const prev = t.quietLogAt.get(r);
      if (prev !== undefined && at - prev >= 0 && at - prev < QUIET_LOG_MS) return { ok: false, reason: r };
      t.quietLogAt.set(r, at);
    }
    t.log.info(`[TTS] Sem fala: servidor=${tag(guildId, '-')} usuario=${tag(userId, '-')} motivo=${r}`);
  } catch { /* o log nunca derruba a fala */ }
  return { ok: false, reason: r };
}

/** O FFmpeg do acabamento: o injetado, FFMPEG_PATH ou o do projeto (src/utils/binaries.js, carregado só aqui e só quando o acabamento está ligado). */
async function ffmpegDoDsp(t) {
  if (t.dsp.ffmpegPath) return t.dsp.ffmpegPath;
  const doEnv = typeof t.env?.FFMPEG_PATH === 'string' ? t.env.FFMPEG_PATH.trim() : '';
  if (doEnv) return doEnv;
  try {
    return (await import('../../utils/binaries.js')).getFfmpegPath();
  } catch {
    return null;
  }
}

/** Aplica o acabamento ao áudio do provedor (na taxa nativa, antes do PCM do Discord). Falha = o áudio original, com um aviso limitado. Só o cancelamento rejeita. */
async function acabamentoDaVoz(t, res, perfil, signal) {
  try {
    const r = await t.dsp.aplicar(res, { perfil, ffmpegPath: await ffmpegDoDsp(t), spawn: t.dsp.spawn, signal });
    if (r?.aplicado === true && r.audio && Buffer.isBuffer(r.audio.pcm)) return r.audio;
    if (r?.motivo) t.dsp.avisar(perfil, r.motivo);
  } catch (err) {
    if (err?.name === 'AbortError' || err?.code === 'ABORTED' || signal?.aborted) throw err;
    t.dsp.avisar(perfil, 'falhou');
  }
  return res;
}

/** YUI_VOZ_AOS_POUCOS (desligada por padrão): a 1ª frase toca enquanto ainda está chegando. Só com um provedor que entrega aos pedaços (a voz com a chave paga). */
const aosPoucosLigado = (env) => ['ativo', 'true'].includes(String(env?.YUI_VOZ_AOS_POUCOS ?? '').trim().toLowerCase());

/**
 * Monta a execução de UMA resposta: sintetiza frase a frase (a ordem importa para o corte por
 * duração e para o provedor "sticky"), usa o cache nas frases fixas e mede os tempos.
 */
function createRun(t, { guildId, userId, sentences, mode, chars, requestedAt, sensitive, audienciaOk = null, aoTerminar = null, porEscrito = false }) {
  const { cfg, engine, cache, deps, log } = t;
  const sticky = {}; // o engine grava o provedor da 1ª síntese: a resposta inteira usa a mesma voz
  const tasks = [];
  const st = { spentMs: 0, synthMs: 0, firstReadyAt: null, dead: false, cut: false, provider: null, adiantadaMs: null, aosPoucos: false, resto: null };

  /** PCM Discord da frase, do cache (só fixas) ou do engine. null = não deu para falar. */
  async function pcmFor(text, fixed, signal) {
    const perfil = perfilDsp(t.env);
    t.dsp.avisarValor(t.env);
    const primary = sticky.provider || engine.selectChain({ sensitive })[0]?.name;
    if (fixed && primary) {
      // O perfil entra na chave: trocar o acabamento nunca toca de novo o áudio do perfil antigo.
      const hit = cache.get(`${primary}|${perfil}|${text}`);
      if (hit) {
        sticky.provider ||= primary;
        st.provider = primary;
        return hit;
      }
    }
    const t0 = t.now();
    const res = await engine.synthesize(text, { sensitive, signal, sticky });
    const pcm = res && await acabar(res, perfil, signal, t0);
    if (pcm && fixed) cache.set(`${res.provider}|${perfil}|${text}`, pcm);
    return pcm;
  }

  /** O áudio do provedor vira PCM do Discord (com o acabamento, se ligado). null = só silêncio ou áudio recusado. */
  async function acabar(res, perfil, signal, t0) {
    if (perfil !== 'desligado') res = await acabamentoDaVoz(t, res, perfil, signal);
    let pcm;
    try {
      pcm = toDiscordPcm(res);
    } catch (err) {
      log.warn(`[TTS] Áudio do provedor "${tag(res.provider)}" recusado (${errTag(err)}).`);
      return null;
    }
    if (!pcm.length) return null; // só silêncio: conta como "o provedor não falou"
    st.synthMs += t.now() - t0;
    st.provider = res.provider;
    return pcm;
  }

  /**
   * A 1ª frase, tocada enquanto chega (YUI_VOZ_AOS_POUCOS). Devolve o som assim que dá para começar, e `st.resto` termina quando ele está inteiro (as próximas
   * frases esperam por ele). Se a frase chegar toda antes disso, ou se o provedor cair antes, é o caminho de sempre: nada toca pela metade.
   */
  async function primeiraAosPoucos(text, signal) {
    const perfil = perfilDsp(t.env);
    t.dsp.avisarValor(t.env);
    const acabamento = perfil === 'desligado' ? null : { perfil, ffmpegPath: await ffmpegDoDsp(t), spawn: t.dsp.spawn };
    let comecar;
    const comecou = new Promise((r) => { comecar = r; });
    const som = criarSomAosPoucos({ acabamento, avisar: (motivo) => t.dsp.avisar(perfil, motivo), aoComecar: () => { st.aosPoucos = true; comecar(som); } });

    const gerar = async () => {
      const t0 = t.now();
      const res = await engine.synthesize(text, { sensitive, signal, sticky, aoChegar: som.receber });
      if (!som.comecou) som.descartar();
      else if (res?.provider === som.provedor) {
        st.synthMs += t.now() - t0;
        st.provider = res.provider;
        await som.concluir();
        return som;
      }
      const pcm = res && await acabar(res, perfil, signal, t0);
      if (!som.comecou) return pcm;
      som.trocar(pcm); // caiu no meio, já no ar: a frase recomeça pela reserva, na mesma fala
      return pcm && som;
    };
    const inteira = gerar();
    st.resto = inteira.then((r) => {
      if (r === som) st.spentMs += som.duracaoMs();
      if (!r) st.dead = true;
    }, () => { st.dead = true; som.descartar(); });
    return Promise.race([comecou, inteira]);
  }

  async function work(index, signal) {
    // Em ordem: o corte por duração precisa da soma das frases anteriores. O engine já
    // serializa a síntese, então esperar a anterior não custa tempo.
    if (index > 0) await (tasks[index - 1] ?? Promise.resolve()).catch(NOOP);
    if (index > 0) await st.resto;
    if (signal?.aborted) throw abortError();
    if (st.dead) return null; // alguma frase anterior falhou ou foi cortada: para por aqui
    const text = sentences[index];
    if (typeof text !== 'string' || !text) return null;

    const fixed = FIXED_TEXTS.has(text);
    const aosPoucos = index === 0 && !fixed && aosPoucosLigado(t.env) && engine.selectChain({ sensitive })[0]?.aosPoucos === true;
    let pcm = aosPoucos ? await primeiraAosPoucos(text, signal) : await pcmFor(text, fixed, signal);
    if (!pcm) {
      st.dead = true;
      if (signal?.aborted) throw abortError();
      return null;
    }
    // Estourou o tempo: nunca corta no meio da frase. Esta vira "O resto está no chat." e as
    // seguintes não tocam. A 1ª frase sempre toca; as fixas (curtas) nunca são cortadas.
    if (!fixed && index > 0 && st.spentMs + pcmDurationMs(pcm) > cfg.maxSeconds * 1000) {
      st.dead = true;
      st.cut = true;
      pcm = await pcmFor(porEscrito ? FIXED_PHRASES.restEscrito : FIXED_PHRASES.rest, true, signal);
      if (!pcm) {
        if (signal?.aborted) throw abortError();
        return null;
      }
    }
    st.spentMs += pcmDurationMs(pcm);
    st.firstReadyAt ??= t.now();
    return pcm;
  }

  const ms = (a, b) => (Number.isFinite(a) && Number.isFinite(b) ? Math.max(0, Math.round(a - b)) : '-');

  return {
    synth: (index, signal) => (tasks[index] ??= work(index, signal)),

    /** A fala adiantada vira a fala de verdade: valem o pedido e o portão de audiência de AGORA, não os de quando a síntese começou. */
    assumir(pedido) {
      requestedAt = pedido.requestedAt;
      audienciaOk = pedido.audienciaOk;
      aoTerminar = pedido.aoTerminar;
      st.adiantadaMs = pedido.adiantadaMs;
    },

    /**
     * Antes de CADA frase (a fala pode começar até 30 s depois do pedido): o interruptor do servidor
     * continua ligado, o rádio continua parado, e quem pediu não foi banido nem saiu da call?
     */
    canSpeak() {
      if (tts !== t) return false;
      const enabled = syncCall(deps.isEnabled, guildId);
      if (enabled.failed || !enabled.value) return false;
      const radio = syncCall(deps.isRadioActive, guildId);
      if (radio.failed || radio.value) return false;
      const banned = syncCall(deps.isBanned, userId, guildId);
      if (banned.failed || banned.value) return false;
      const inCall = syncCall(deps.isUserInSameVoice, guildId, userId);
      if (inCall.failed || !inCall.value) return false;
      // Voz unificada, turno PRIVADO: a call é recontada AGORA, antes de cada frase. Um convidado que entra depois do último portão
      // (síntese, fila, frases longas) faz a fala parar. Só `true` estrito libera: falso, exceção ou Promise (não é síncrono) = não fala.
      // Sem `audienciaOk` (turno público e chave desligada) nada muda.
      if (typeof audienciaOk === 'function') {
        try { if (audienciaOk() !== true) return false; } catch { return false; }
      }
      return true;
    },

    onFinish(info) {
      try {
        const reason = st.cut && info.reason === 'synth-failed' ? 'cut-duration' : tag(info.reason);
        bump(t.counters.finished, reason);
        if (info.sentencesPlayed > 0) t.counters.spoken += 1;
        log[FAILURE_REASONS.has(reason) ? 'warn' : 'info'](
          `[TTS] Fala: servidor=${tag(guildId, '-')} usuario=${tag(userId, '-')} provedor=${tag(st.provider, '-')} ` +
            `modo=${mode} frases=${info.sentencesPlayed}/${info.sentencesTotal} caracteres=${chars} ` +
            `ms_pedido_ate_pronto=${ms(st.firstReadyAt, requestedAt)} ms_sintese=${Math.round(st.synthMs)} ` +
            `ms_primeiro_som=${ms(info.firstSoundAt, requestedAt)} motivo=${reason}` +
            (st.adiantadaMs === null ? '' : ` adiantada=${Math.max(0, Math.round(st.adiantadaMs))}ms`) +
            (st.aosPoucos ? ' aos_poucos=sim' : ''),
        );
      } catch { /* o log nunca derruba a fala */ }
      // Quem pediu a fala decide o que fazer com o fim dela (escrever o que não deu para falar, sair da chamada). `cortou` = passou do tempo máximo.
      try { aoTerminar?.({ reason: info.reason, sentencesPlayed: info.sentencesPlayed, sentencesTotal: info.sentencesTotal, cortou: st.cut }); } catch { /* idem */ }
    },
  };
}

/**
 * Pode falar esta resposta? Só julga (portões, texto, frases): não enfileira, não conta limite e não escreve no log.
 * @returns {{ reason: string } | { sentences: string[], mode: string, chars: number, sensitive: boolean }}
 */
function julgarFala(t, r, guildId, userId) {
  const { cfg, deps } = t;
  const negar = (reason) => ({ reason });

  // 1. Portões de contexto (interruptor, banido, rádio, prazo, limites...).
  const decision = decideSpeak(r, deps, {
    limiter: t.limiter,
    now: t.now,
    cfg,
    hasProviders: t.engine.selectChain({ sensitive: false }).length > 0,
  });
  if (!decision.ok) return negar(decision.reason);

  // 1b. A transcrição do pedido é OBRIGATÓRIA: sem ela o anti-papagaio (eco da entrada) fica cego, e um
  //     integrador que esquecesse o campo desligaria a proteção sem aviso. Falha fechada.
  if (typeof r.transcript !== 'string' || !r.transcript.trim()) return negar('no-transcript');

  // 2. Texto BRUTO da IA: dado pessoal e palavras bloqueadas valem antes de qualquer limpeza.
  const raw = typeof r.text === 'string' ? r.text : '';
  const rawCheck = checkSpeakableText(raw, deps);
  if (!rawCheck.ok) return negar(rawCheck.reason);

  // 3. Normalização. O nome de uma menção só aparece AGORA, por isso o texto FINAL é conferido de novo.
  const norm = normalizeForSpeech(raw, { resolveMention: (id, kind) => t.resolveName(guildId, id, kind) });
  const hasWords = /[\p{L}\p{N}]/u.test(norm.text);
  const pointerOnly = !hasWords && (norm.flags.hadCode || norm.flags.hadList || norm.flags.hadLink);
  if (hasWords) {
    // requireReadable: texto que a voz pt-BR não lê (japonês, russo, árabe...) volta como áudio vazio e
    // contaria como falha do provedor; três pedidos assim em 2 min derrubariam a fala de TODOS por 60 s.
    // Sem plateia (só quem pediu está na call, conferido antes de cada frase por audienciaOk) não há para quem usar a Yui de alto-falante: repetir a fala da pessoa é conversa.
    const semPlateia = r.semPlateia === true && typeof r.audienciaOk === 'function';
    const finalCheck = checkSpeakableText(norm.text, deps, { transcript: semPlateia ? undefined : r.transcript, requireReadable: true });
    if (!finalCheck.ok) return negar(finalCheck.reason);
  } else if (!pointerOnly) {
    return negar('not-speakable');
  }
  // (só código/lista/link: não sobra texto, mas a frase fixa "Mandei os detalhes no chat." é segura)

  const speech = prepareSpeech(norm, cfg, { porEscrito: r.porEscrito === true });
  if (speech.mode === 'none' || speech.sentences.length === 0) return negar('nothing-to-say');

  const sentences = speech.sentences;
  return { sentences, mode: speech.mode, chars: sentences.reduce((sum, s) => sum + s.length, 0), sensitive: r.sensitive === false ? false : true };
}

const pedidoDe = (req) => {
  const r = req && typeof req === 'object' ? req : {};
  return { r, guildId: r.guildId == null ? '' : String(r.guildId), userId: r.userId == null ? '' : String(r.userId) };
};

// ── Voz adiantada (YUI_VOZ_ADIANTAR) ──────────────────────────────────
// Gerar a voz leva ~3 s e mandar o texto ao chat ~0,4 s, um depois do outro. Com a chave ligada a 1ª frase começa a ser gerada enquanto o texto vai
// para o chat. O SOM continua preso à regra de sempre: só o speakVoiceReply, depois da entrega confirmada, põe a fala na fila, e ele julga tudo de
// novo. Entrega que falhou, texto diferente ou público diferente = o áudio adiantado é jogado fora sem tocar.

const adiantarLigado = (env) => ['ativo', 'true'].includes(String(env?.YUI_VOZ_ADIANTAR ?? '').trim().toLowerCase());

function tirarAdiantada(t, chave) {
  const item = t.adiantadas.get(chave);
  if (!item) return null;
  t.adiantadas.delete(chave);
  try { (t.timers?.clearTimeout ?? clearTimeout)(item.timer); } catch { /* ignora */ }
  return item;
}

function descartarAdiantada(t, chave) {
  const item = tirarAdiantada(t, chave);
  item?.controle.abort();
  return Boolean(item);
}

/**
 * Começa a gerar a 1ª frase da resposta antes da entrega no chat. SÍNCRONA, nunca lança e nunca toca nada; os campos são os do speakVoiceReply.
 * Com a chave desligada, com outra fala em curso (a síntese é uma por vez e atrasaria a que está tocando) ou com a fala recusada, não faz nada.
 * @returns {{ ok: boolean, reason: string }}
 */
export function adiantarFala(req) {
  const t = tts;
  if (!t) return { ok: false, reason: 'tts-off' };
  try {
    if (!adiantarLigado(t.env)) return { ok: false, reason: 'desligado' };
    if (falaEmCurso(t)) return { ok: false, reason: 'fala-em-curso' };
    const { r, guildId, userId } = pedidoDe(req);
    const fala = julgarFala(t, r, guildId, userId);
    if (!fala.sentences) return { ok: false, reason: fala.reason };
    const chave = `${guildId}:${userId}`;
    descartarAdiantada(t, chave);
    const controle = new AbortController();
    const run = createRun(t, { guildId, userId, ...fala, requestedAt: Number(r.requestedAt), audienciaOk: null });
    const timer = (t.timers?.setTimeout ?? setTimeout)(() => descartarAdiantada(t, chave), ADIANTADA_VALE_MS);
    timer?.unref?.();
    t.adiantadas.set(chave, { run, controle, timer, sentences: fala.sentences, sensitive: fala.sensitive, desde: t.now() });
    Promise.resolve(run.synth(0, controle.signal)).catch(NOOP); // quem usa (ou descarta) trata o erro; aqui só não pode virar rejeição solta
    return { ok: true, reason: 'adiantada' };
  } catch {
    return { ok: false, reason: 'error' };
  }
}

/** A adiantada serve para a fala de agora? Precisa ser exatamente o mesmo texto e o mesmo tratamento de sensível. */
const serveAdiantada = (item, fala) =>
  item.sensitive === fala.sensitive && item.sentences.length === fala.sentences.length && item.sentences.every((s, i) => s === fala.sentences[i]);

function speak(t, req) {
  const { cfg } = t;
  t.counters.requests += 1;
  const { r, guildId, userId } = pedidoDe(req);
  const adiantada = tirarAdiantada(t, `${guildId}:${userId}`);
  const recusar = (reason) => {
    adiantada?.controle.abort();
    return skip(t, reason, guildId, userId);
  };

  const fala = julgarFala(t, r, guildId, userId);
  if (!fala.sentences) return recusar(fala.reason);

  const { sentences, chars } = fala;
  const requestedAt = Number(r.requestedAt);
  const audienciaOk = typeof r.audienciaOk === 'function' ? r.audienciaOk : null;
  const aoTerminar = typeof r.aoTerminar === 'function' ? r.aoTerminar : null;
  const usar = adiantada !== null && serveAdiantada(adiantada, fala);
  if (adiantada && !usar) adiantada.controle.abort();
  const run = usar ? adiantada.run : createRun(t, { guildId, userId, ...fala, requestedAt, audienciaOk, aoTerminar, porEscrito: r.porEscrito === true });
  if (usar) run.assumir({ requestedAt, audienciaOk, aoTerminar, adiantadaMs: t.now() - adiantada.desde });

  const queued = t.manager.enqueue(guildId, {
    userId,
    requestedAt,
    count: sentences.length,
    // A 1ª frase adiantada nasceu com o cancelamento dela: interromper ou descartar a fala tem de cancelar aquela síntese também.
    synth: usar ? (index, signal) => {
      if (index === 0) {
        if (signal?.aborted) adiantada.controle.abort();
        else signal?.addEventListener?.('abort', () => adiantada.controle.abort(), { once: true });
      }
      return run.synth(index, signal);
    } : run.synth,
    canSpeak: run.canSpeak,
    onFinish: run.onFinish,
    texto: sentences.join(' '),
  });
  if (!queued || queued.ok !== true) return recusar(queued?.reason ?? 'error');

  // O limite conta quando a fala entra na fila (e não só quando termina): dois pedidos seguidos
  // do mesmo usuário esbarram no intervalo mínimo mesmo com a 1ª resposta ainda sendo sintetizada.
  const seconds = Math.min(cfg.maxSeconds, Math.max(1, Math.ceil(chars / CHARS_PER_SECOND)));
  t.limiter.recordSpeech(guildId, userId, seconds);
  t.counters.accepted += 1;
  return { ok: true, reason: 'queued', mode: fala.mode, sentences: sentences.length };
}

/**
 * Fala a resposta da IA na call de voz. SÍNCRONA, nunca lança, dispara-e-esquece.
 *
 * @param {{ guildId: string, userId: string, text: string, sensitive: boolean, requestedAt: number,
 *           fromVoice: boolean, transcript: string, audienciaOk?: () => boolean, aoTerminar?: (info: object) => void }} req
 *   `aoTerminar` (opcional): chamada UMA vez quando a fala que entrou na fila acaba, por qualquer motivo, com { reason, sentencesPlayed, sentencesTotal, cortou };
 *   fala recusada (ok=false) não a chama. `porEscrito` (opcional): o texto só será mandado depois, então o aviso do que sobrou não diz "está no chat".
 *   `audienciaOk` (opcional, SÍNCRONA, só no turno de voz privado): consultada antes de CADA frase; só `true` deixa falar.
 *   `semPlateia` (opcional, só vale junto com `audienciaOk`): só quem pediu está na call; o anti-papagaio não se aplica.
 *   `fromVoice` só pode ser true quando o pedido nasceu na call (o voiceHandler marca);
 *   `sensitive` precisa ser exatamente `false` (conteúdo pessoal nunca é falado numa call pública);
 *   `transcript` (o que a pessoa disse) é OBRIGATÓRIO e não vazio: sem ele a resposta não é falada
 *   (razão `no-transcript`), pois é com ele que o anti-papagaio compara a resposta.
 * @returns {{ ok: boolean, reason: string, mode?: string, sentences?: number }}
 *   ok=true: entrou na fila (a síntese continua em segundo plano); ok=false: `reason` diz o porquê.
 */
export function speakVoiceReply(req) {
  const t = tts;
  if (!t) return { ok: false, reason: 'tts-off' };
  try {
    return speak(t, req);
  } catch (err) {
    try {
      t.counters.errors += 1;
      t.log.error(`[TTS] Erro inesperado ao preparar a fala (${errTag(err)}).`);
    } catch { /* ignora */ }
    return { ok: false, reason: 'error' };
  }
}

// ── Controle da fala (delegam ao gerenciador; nunca lançam) ───────────

/** Interrompe a fala do servidor (barge-in, rádio, /sair, interruptor desligado...). */
export function interruptSpeech(guildId, reason = 'interrupted') {
  const t = tts;
  if (!t) return false;
  try {
    const stopped = t.manager.interrupt(String(guildId ?? ''), reason);
    if (stopped) t.counters.interrupts += 1;
    return Boolean(stopped);
  } catch {
    return false;
  }
}

/**
 * Descarta fila, player e janelas de eco do servidor (saiu da call, conexão caiu). O histórico
 * de conversa de voz NÃO é daqui: quem o limpa é o llmHandler.
 */
export function disposeGuild(guildId) {
  const t = tts;
  if (!t) return false;
  stopKeepWarm(t, guildId ?? '');
  try {
    return Boolean(t.manager.dispose(String(guildId ?? ''), 'disposed'));
  } catch {
    return false;
  }
}

/** A Yui está no meio de uma resposta falada neste servidor? */
export function isSpeaking(guildId) {
  const t = tts;
  if (!t) return false;
  try {
    return Boolean(t.manager.isSpeaking(String(guildId ?? '')));
  } catch {
    return false;
  }
}

/** [startMs, endMs] cruza a fala da Yui (mais a margem anti-eco)? Usado para descartar áudio antes do STT. */
export function overlapsSpeech(guildId, startMs, endMs) {
  const t = tts;
  if (!t) return false;
  try {
    return Boolean(t.manager.overlapsSpeech(String(guildId ?? ''), startMs, endMs));
  } catch {
    return false;
  }
}

/**
 * A última fala AUDÍVEL da Yui que já acabou no servidor: `{ userId, inicio, fim, motivo, texto }` ou null (não falou, está falando, ou a conversa foi
 * encerrada). É o que abre a janela da conversa seguida e reconhece o eco dela (src/handlers/conversaSeguida.js). O texto nunca vai a log nem a disco.
 */
export function ultimaFala(guildId) {
  const t = tts;
  if (!t) return null;
  try {
    return t.manager.ultimaFala?.(String(guildId ?? '')) ?? null;
  } catch {
    return null;
  }
}

/** Encerra a conversa seguida no servidor: a próxima fala volta a precisar do "Yui". */
export function esquecerUltimaFala(guildId) {
  const t = tts;
  if (!t) return false;
  try {
    return Boolean(t.manager.esquecerUltimaFala?.(String(guildId ?? '')));
  } catch {
    return false;
  }
}

/**
 * Um pedido da conversa (continuação ou interrupção) foi aceito: a resposta dele pode ser falada sem esperar o intervalo entre falas da mesma pessoa.
 * Sem isto, quem interrompe a Yui teria o pedido atendido só em texto. Quem chama já passou pelo limite de pedidos do voiceHandler.
 */
export function soltarIntervaloDaFala(guildId, userId) {
  const t = tts;
  if (!t) return false;
  try {
    return t.limiter.soltarIntervalo(String(guildId ?? ''), String(userId ?? ''));
  } catch {
    return false;
  }
}

/** Alimenta o barge-in: `userId` começou (true) ou parou (false) de falar. Idempotente. */
export function noteHumanSpeaking(guildId, userId, speaking) {
  const t = tts;
  if (!t) return;
  try {
    t.manager.noteHumanSpeaking(String(guildId ?? ''), userId, Boolean(speaking));
  } catch { /* ignora */ }
}

// Textos dos motivos: em ./reasons.js (puro), para o painel da API não carregar o serviço de voz na subida.
export { describeTtsReason } from './reasons.js';

/**
 * Diagnóstico para /status: provedores, disjuntores, fila e contadores. Nunca contém texto.
 * Por padrão a saída traz só CONTAGENS: a lista por servidor (com os IDs de todos eles) só sai com
 * `{ detailed: true }`, para quem chama garantir que quem lê é o dono do bot.
 */
export function getTtsStatus(options) {
  const t = tts;
  if (!t) return { initialized: false, enabled: false, reason: lastInit.reason };
  try {
    const c = t.counters;
    const out = t.manager.getStatus();
    const output = options?.detailed === true
      ? out
      : {
        count: out.count,
        speaking: out.guilds.filter((g) => g.speaking).length,
        queued: out.guilds.reduce((sum, g) => sum + (Number(g.queued) || 0), 0),
      };
    return {
      initialized: true,
      enabled: true,
      config: {
        providers: [...t.cfg.providers],
        cloud: t.cfg.cloud,
        maxChars: t.cfg.maxChars,
        maxSentences: t.cfg.maxSentences,
        maxSeconds: t.cfg.maxSeconds,
        bargeIn: t.cfg.bargeIn,
      },
      engine: t.engine.getStatus(),
      output,
      fixedCache: t.cache.stats(),
      // só contadores e latências (nunca o texto, a chave nem o endereço); ausente se o provedor não está na ordem
      ...(t.omniroute ? { omniroute: { enabled: t.cfg.omniroute === true, sensitive: t.cfg.omnirouteSensitive === true, model: modelTag(t.cfg.omnirouteModel), voice: modelTag(t.cfg.omnirouteVoice), ...t.omniroute.getUsage() } } : {}),
      counters: {
        requests: c.requests,
        accepted: c.accepted,
        spoken: c.spoken,
        interrupts: c.interrupts,
        errors: c.errors,
        skipped: { ...c.skipped },
        finished: { ...c.finished },
      },
    };
  } catch {
    return { initialized: true, enabled: true, error: true };
  }
}
