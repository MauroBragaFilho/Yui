// Reentrada automática na call depois de uma queda de verdade (chave YUI_VOZ_REENTRAR).
// Sem Discord e sem rede aqui: o voiceHandler passa as funções (entrar, encerrar a sessão velha), então dá para testar com dublês.
import { PermissionFlagsBits } from 'discord.js';
import { VoiceConnectionDisconnectReason } from '@discordjs/voice';

/** Esperas entre as tentativas (a 1ª vem depois de 2 s, a 2ª de 5 s, a 3ª de 10 s). */
export const ESPERAS_PADRAO_MS = [2000, 5000, 10000];

/** Janela em que um problema do gateway ainda explica um 4014 (cobre a espera de 5 s antes do julgamento). */
export const JANELA_GATEWAY_MS = 60000;

// Hora (só o timestamp) do último problema do gateway do Discord. Um 4014 logo depois disso é queda de rede, não expulsão.
let ultimoProblemaGateway = 0;
export const registrarProblemaGateway = (agora = Date.now()) => { ultimoProblemaGateway = agora; };
export const horaDoUltimoProblemaGateway = () => ultimoProblemaGateway;
export const EVENTOS_GATEWAY = ['shardDisconnect', 'shardReconnecting', 'shardResume', 'shardError', 'invalidated'];
const observados = new WeakSet();
/** Escuta os eventos de shard do client (uma vez por client). Guarda só a hora. */
export function observarGateway(client) {
    if (!client || typeof client.on !== 'function' || observados.has(client)) return;
    observados.add(client);
    for (const ev of EVENTOS_GATEWAY) {
        try { client.on(ev, () => registrarProblemaGateway()); } catch (_) {}
    }
}

/** Lida a cada uso: "ativo" liga; qualquer outra coisa (ou nada) é desligado. */
export function modoReentrar(env = process.env) {
    return String(env.YUI_VOZ_REENTRAR ?? '').trim().toLowerCase() === 'ativo' ? 'ativo' : 'off';
}

/**
 * Julga se a queda parece de rede (pode voltar) ou se alguém tirou/moveu a Yui (não volta).
 * Na dúvida, NÃO volta. Devolve { voltar, motivo }.
 *  - 4014 = o Discord mandou desconectar (moderador tirou, canal apagado ou movida): não volta.
 *  - Desconexão manual: não volta.
 *  - Canal sumiu, sem permissão de entrar, ou o estado de voz dela já não está neste canal: não volta.
 */
export function julgarQueda({ estado, guild, canalId, ultimaQuedaDoGateway = 0, agora = Date.now() } = {}) {
    if (!estado || !guild || !canalId) return { voltar: false, motivo: 'sem dados' };
    const R = VoiceConnectionDisconnectReason;
    let gatewayCaiu = false;
    if (estado.reason === R.WebSocketClose) {
        if (estado.closeCode === undefined) return { voltar: false, motivo: 'sem código de fechamento' };
        if (estado.closeCode === 4014) {
            // 4014 também vem quando a sessão do gateway cai (internet oscilando): só volta com problema recente do gateway.
            gatewayCaiu = ultimaQuedaDoGateway > 0 && agora - ultimaQuedaDoGateway >= 0 && agora - ultimaQuedaDoGateway <= JANELA_GATEWAY_MS;
            if (!gatewayCaiu) return { voltar: false, motivo: 'desconectada pelo Discord (4014) com o gateway saudável' };
        }
    } else if (estado.reason !== R.AdapterUnavailable && estado.reason !== R.EndpointRemoved) {
        return { voltar: false, motivo: 'saída manual ou motivo desconhecido' };
    }
    const canal = guild.channels?.cache?.get?.(canalId);
    if (!canal) return { voltar: false, motivo: 'canal não existe mais' };
    const eu = guild.members?.me;
    if (!eu) return { voltar: false, motivo: 'sem dados da própria conta' };
    // Depois do resume do gateway o cache mostra a Yui sem canal: com problema do gateway isso não prova expulsão.
    if (!gatewayCaiu && eu.voice?.channelId !== canalId) return { voltar: false, motivo: 'a conta já não está neste canal de voz' };
    let perms = null;
    try { perms = canal.permissionsFor?.(eu); } catch (_) { perms = null; }
    if (!perms || !perms.has(PermissionFlagsBits.ViewChannel) || !perms.has(PermissionFlagsBits.Connect)) {
        return { voltar: false, motivo: 'sem permissão para entrar' };
    }
    return { voltar: true, motivo: gatewayCaiu ? 'queda de rede (gateway caiu)' : 'queda de rede' };
}

/** Primeiro humano que está no canal (quem "chama" a Yui de volta), ou null. */
export function humanoNoCanal(guild, canalId) {
    const canal = guild?.channels?.cache?.get?.(canalId);
    const membros = canal?.members;
    if (!membros) return null;
    const lista = typeof membros.values === 'function' ? [...membros.values()] : [];
    return lista.find((m) => m && !m.user?.bot) || null;
}

/**
 * Controle das sequências de reentrada: uma por servidor, cancelável, nunca em laço infinito.
 * `esperar(ms)` é injetável (teste); o padrão é um setTimeout que o cancelamento interrompe na hora.
 */
export function criarReentrada({ logger = null, esperas = ESPERAS_PADRAO_MS } = {}) {
    const ativas = new Map(); // guildId -> { cancelado, canalId, acordar }

    const log = (nivel, msg) => { try { logger?.[nivel]?.(msg); } catch (_) {} };

    function esperar(ctx, ms) {
        return new Promise((resolve) => {
            const t = setTimeout(resolve, ms);
            ctx.acordar = () => { clearTimeout(t); resolve(); };
        });
    }

    /** Há uma sequência em andamento neste servidor? Devolve o contexto (canalId) ou null. */
    function pendente(guildId) {
        const ctx = ativas.get(guildId);
        return ctx && !ctx.cancelado ? ctx : null;
    }

    /** Cancela a sequência (saída manual ou inatividade). Devolve true se havia uma. */
    function cancelar(guildId, motivo = '') {
        const ctx = ativas.get(guildId);
        if (!ctx) return false;
        ctx.cancelado = true;
        try { ctx.acordar?.(); } catch (_) {}
        log('info', `[VOICE] Reentrada na call cancelada (servidor ${guildId})${motivo ? `: ${motivo}` : ''}.`);
        return true;
    }

    /**
     * Roda a sequência. `temGente()` diz se ainda há humano no canal; `entrar()` tenta voltar (true/false).
     * Resultado: 'voltou' | 'sem-gente' | 'falhou' | 'cancelada' | 'ja-em-andamento'.
     */
    async function rodar(guildId, { canalId = null, temGente, entrar }) {
        if (ativas.has(guildId)) return 'ja-em-andamento';
        const ctx = { cancelado: false, canalId, acordar: null };
        ativas.set(guildId, ctx);
        try {
            for (let i = 0; i < esperas.length; i++) {
                await esperar(ctx, esperas[i]);
                if (ctx.cancelado) return 'cancelada';
                let gente = false;
                try { gente = await temGente(); } catch (_) { gente = false; }
                if (!gente) { log('info', `[VOICE] Reentrada na call encerrada: ninguém no canal (servidor ${guildId}).`); return 'sem-gente'; }
                log('info', `[VOICE] Tentativa ${i + 1} de ${esperas.length} de voltar para a call (servidor ${guildId}).`);
                let ok = false;
                try { ok = await entrar(); } catch (_) { ok = false; }
                if (ctx.cancelado) return 'cancelada';
                if (ok) { log('info', `[VOICE] De volta à call na tentativa ${i + 1} (servidor ${guildId}).`); return 'voltou'; }
                log('warn', `[VOICE] Tentativa ${i + 1} de voltar para a call falhou (servidor ${guildId}).`);
            }
            return 'falhou';
        } finally {
            ativas.delete(guildId);
        }
    }

    return { rodar, cancelar, pendente, esperas };
}
