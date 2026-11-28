// B2.6: ADAPTADORES dos pontos de entrada. Cada canal (cérebro chat.turn vindo do bot do Discord pelo canal, API do app/painel, e qualquer método do canal)
// monta o MESMO RequestContext (runtime/contratos.js) a partir do contexto do Core (permissions.buildContext): o papel e o escopo vêm do backend, nunca
// do cliente. Só montam objetos: não executam, não chamam rede, não mudam nada. Quem chama a fachada (em sombra) é o ponto de entrada.
import crypto from 'node:crypto';

const PAPEL = { OWNER: 'owner', TRUSTED: 'trusted', MEMBER: 'member', GUEST: 'guest', BLOCKED: 'blocked' };
/** Papel do canal (src/core/channel/protocol.js CHANNEL_ROLES) -> tipo de canal do contrato. */
export const CANAL_DO_PAPEL = Object.freeze({ bot: 'discord', app: 'android', pc: 'desktop', youtube: 'system' });

const novoId = () => crypto.randomUUID();

/**
 * Contexto do Core -> RequestContext (C.1).
 * @param {object} core resultado de buildContext (platform, userId, channelKind, role, memoryScope)
 * @param {{ canal: string, authLevel: string, requestId?: string, correlationId?: string, origem?: string, local?: boolean, agora?: () => number }} o
 */
export function requestContextDoCore(core, { canal, authLevel, requestId, correlationId, origem = 'direct', local = false, agora = Date.now } = {}) {
  const rid = requestId || novoId();
  const ctx = {
    requestId: rid,
    correlationId: correlationId || rid,
    receivedAt: new Date(agora()).toISOString(),
    principal: { id: core?.userId ? String(core.userId) : 'anonimo', type: PAPEL[core?.role] ?? 'guest', authLevel },
    channel: { type: canal, ...(core?.channelKind ? { kind: core.channelKind } : {}), local: local === true },
    origin: { type: origem, trusted: origem === 'direct' || origem === 'voice' },
    timezone: 'America/Cuiaba',
    locale: 'pt-BR',
    memoryScope: core?.memoryScope ?? 'none',
  };
  return Object.freeze(ctx);
}

/** Cérebro chat.turn (o bot do Discord pelo canal). `f` = turnFactsFromWire (ctx remontado pelo cérebro), `meta` = meta do canal. */
export function doTurnoDoChat(f, { meta = {}, prompt = '', step = 1, agora } = {}) {
  const requestId = `chat.turn:${f.turnId}:${step}`;
  const origem = f.call?.voiceItem ? 'voice' : f.call?.thirdParty ? 'quoted' : 'direct';
  const ctx = requestContextDoCore(f.ctx, { canal: CANAL_DO_PAPEL[meta.role] ?? 'discord', authLevel: 'discord-session', requestId, correlationId: String(f.turnId), origem, agora });
  return { ctx, entrada: { ponto: 'chat.turn', texto: prompt, idempotencyKey: typeof meta.idem === 'string' && meta.idem ? meta.idem : requestId } };
}

/** Qualquer método do canal (cérebro <- bot/app/pc): o papel do par diz o canal. */
export function doPedidoDoCanal(core, { meta = {}, metodo = '', texto = '', intencao = null, params = null, agora } = {}) {
  const requestId = meta.requestId ? `${metodo}:${meta.requestId}` : undefined;
  const ctx = requestContextDoCore(core, { canal: CANAL_DO_PAPEL[meta.role] ?? 'system', authLevel: meta.role === 'bot' ? 'discord-session' : 'local-secret', requestId, agora });
  return { ctx, entrada: { ponto: `canal:${metodo}`, texto, ...(intencao ? { intencao } : {}), ...(params ? { params } : {}), ...(meta.idem ? { idempotencyKey: meta.idem } : {}) } };
}

/** Rotas da API que mudam estado -> ferramenta do registro (ferramentas/api.js). A primeira que casa vale. */
const ROTAS = [
  [/^\/v1\/memory(\/|$)/, 'api.memoria_propria'],
  [/^\/v1\/admin\/memory\/users\//, 'api.memoria_terceiros'],
  [/^\/v1\/admin\/guilds\/[^/]+\/(youtube|twitch)/, 'api.redes_sociais'],
  [/^\/v1\/admin\/guilds\//, 'api.servidor_config'],
  [/^\/v1\/admin\/bans/, 'api.bans'],
  [/^\/v1\/admin\/radio\//, 'api.radio'],
  [/^\/v1\/admin\/(reminders|monitores|morning)/, 'api.lembretes'],
  [/^\/v1\/admin\/continuidade\//, 'api.continuidade'],
  [/^\/v1\/admin\/planos\/[^/]+\/decisao/, 'api.plano_decisao'],
  [/^\/v1\/admin\/live\//, 'api.live'],
  [/^\/v1\/admin\/google\/autorizar/, 'api.google_reautorizar'],
  [/^\/v1\/admin\/(confirmacao\/pedir|discord\/dm)/, 'api.dm_dono'],
  [/^\/v1\/admin\/gta\/republicar/, 'api.gta_republicar'],
  [/^\/v1\/admin\/(ai\/|config\/)/, 'api.ia_config'],
  [/^\/v1\/admin\/gateway\/reset/, 'api.gateway_reset'],
  [/^\/v1\/admin\/ia\/rota-privada\/verificar/, 'api.rota_privada_sonda'],
  [/^\/v1\/admin\/restart/, 'api.reiniciar'],
  [/^\/v1\/admin\/bds\//, 'api.bds_arquivos'],
  [/^\/v1\/(chat|agent)(\/|$)/, 'api.chat_agent'],
];

/** A ferramenta do registro de uma rota que muda estado (GET/HEAD = leitura: null, a fachada abstém). Rota desconhecida = id que não existe no registro (a fachada nega). */
export function ferramentaDaRota(method, pathname) {
  const m = String(method ?? '').toUpperCase();
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return null;
  const p = String(pathname ?? '');
  for (const [re, id] of ROTAS) if (re.test(p)) return id;
  return `api.desconhecida:${m}`;
}

/** Cliente declarado (só rótulo de canal, não dá poder): o app Android e o desktop mandam x-yui-cliente; o resto é o painel. */
export function canalDoCliente(cabecalho) {
  const c = String(cabecalho ?? '').trim().toLowerCase();
  return c === 'android' || c === 'desktop' ? c : 'panel';
}

/** API do app/painel (src/core/api/server.js), depois da autenticação. Sem corpo (o corpo é lido depois): params ficam sem conferir. */
export function doPedidoDaApi(core, { method, pathname, local = false, cliente = null, requestId, agora } = {}) {
  const ctx = requestContextDoCore(core, { canal: canalDoCliente(cliente), authLevel: local ? 'local-secret' : 'bearer', requestId, local, agora });
  const toolId = ferramentaDaRota(method, pathname);
  return { ctx, entrada: { ponto: `api:${String(method ?? '').toUpperCase()}`, ...(toolId ? { intencao: { id: toolId, fonte: 'rule' } } : {}) } };
}
