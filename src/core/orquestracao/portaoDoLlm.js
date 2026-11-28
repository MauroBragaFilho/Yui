// B2.4: portão da fachada para as decisões que o llmHandler toma sozinho (despacho de toolData.tool, fallback por regex do texto livre,
// porta de memória por conversa). Só age com YUI_FACHADA=ativo. Em off e em sombra devolve null SEM avaliar nada: o caminho atual fica idêntico.
//
// Em ativo, cada ferramenta de risco passa por avaliarSeguranca (Security.evaluate: registro + matriz + papel + canal + parâmetros).
//   - deny            -> bloqueia (o llmHandler responde a recusa e NÃO executa).
//   - confirm         -> bloqueia, salvo quando o próprio domínio já tem confirmação (memória "apagar tudo", ia_automod em modo proposta).
//   - allow           -> null: o executor existente roda como hoje (é o Runtime.execute desta fase).
// Ferramenta de risco fora do registro é negada (default-deny). Ferramentas de baixo risco (generate_reply, consultas) passam direto.
import { modoDaFachada, avaliarSeguranca, hashCurto, gravadorEmArquivo } from './fachada.js';
import { requestContextDoCore } from './adaptadores.js';

/** Ferramentas que, no modo ativo, só executam depois do Security.evaluate (lacunas de maior risco da B2.2). */
export const FERRAMENTAS_DE_RISCO = Object.freeze(new Set([
  'ia_automod', 'criar_lembrete', 'join_voice_call', 'leave_voice_call',
  'download_audio', 'download_video', 'search_and_download_music', 'search_game', 'generate_image',
  'radio_play_music', 'radio_pause_resume', 'radio_stop_music', 'radio_next_track', 'radio_prev_track', 'radio_skip_to',
  'radio_remove_track', 'radio_toggle_shuffle', 'radio_set_repeat', 'radio_leave_call',
  'prerota.memoria_conversa', 'prerota.radio', 'prerota.lembretes',
  'bds.buscar', 'bds.listar', 'bds.recentes', 'bds.status',
]));

/** Tipos da porta de memória que apagam algo (ver/cancelar não passam pelo portão). */
export const MEMORIA_DESTRUTIVA = Object.freeze(new Set(['forget_all', 'confirm_forget_all', 'forget_id', 'forget_text']));

let gravar = null;
const gravador = (env) => (gravar ??= gravadorEmArquivo({ env }));
export function resetPortaoParaTestes() { gravar = null; }

const RECUSA = {
  deny: 'Não posso fazer isso por aqui: essa ação não está liberada para você neste canal.',
  confirm: 'Essa ação precisa de uma confirmação que eu ainda não sei pedir por aqui. Peça ao dono da Yui pelo painel.',
};

/**
 * Decide uma ferramenta pedida pelo llmHandler.
 * @param {{ tool: string, args?: object, coreCtx: object, guildId?: string|null, origem?: string, fonte?: string, confirmacaoDoDominio?: boolean }} p
 * @param {{ env?: object, avaliar?: Function, registrar?: Function }} o dublês nos testes
 * @returns {null | { bloqueado: true, decision: string, reason: string, message: string }}
 */
export function portaoDaFerramenta(p = {}, { env = process.env, avaliar = avaliarSeguranca, registrar = null } = {}) {
  if (modoDaFachada(env) !== 'ativo') return null;
  const tool = typeof p.tool === 'string' ? p.tool : '';
  if (!FERRAMENTAS_DE_RISCO.has(tool)) return null;
  try {
    const ctx = requestContextDoCore({ ...(p.coreCtx ?? {}), channelKind: p.guildId ? 'public' : 'dm' }, { canal: 'discord', authLevel: 'discord-session', origem: p.origem ?? 'direct' });
    const params = p.args && typeof p.args === 'object' ? p.args : {};
    const dec = avaliar(ctx, { toolId: tool, params });
    const passa = dec.decision === 'allow' || (dec.decision === 'confirm' && p.confirmacaoDoDominio === true);
    const linha = { ts: new Date().toISOString(), ponto: 'llmHandler', fonte: p.fonte ?? 'toolData', modo: 'ativo', pessoa: hashCurto(ctx.principal.id), papel: ctx.principal.type, toolId: tool, riskClass: dec.riskClass ?? null, decision: dec.decision, passou: passa, reason: dec.reason };
    try { (registrar ?? gravador(env))(linha); } catch { /* o registro nunca derruba nada */ }
    if (passa) return null;
    return { bloqueado: true, decision: dec.decision, reason: dec.reason, message: RECUSA[dec.decision] ?? RECUSA.deny };
  } catch (e) {
    // Falha do portão no modo ativo: nega (default-deny), nunca executa às cegas.
    return { bloqueado: true, decision: 'deny', reason: `falha no portão: ${e?.message ?? e}`, message: RECUSA.deny };
  }
}

/** Porta de memória por conversa: só os tipos destrutivos passam pelo portão; a confirmação de "apagar tudo" é a do próprio domínio. */
export function portaoDaMemoria(kind, p = {}, o = {}) {
  if (!MEMORIA_DESTRUTIVA.has(kind)) return null;
  return portaoDaFerramenta({ ...p, tool: 'prerota.memoria_conversa', args: { texto: String(p.texto ?? '').slice(0, 500) || '-' }, fonte: 'porta.memoria', confirmacaoDoDominio: kind === 'forget_all' || kind === 'confirm_forget_all' }, o);
}
