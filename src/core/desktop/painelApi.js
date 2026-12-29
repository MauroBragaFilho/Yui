// Yui Desktop, fase D0 (30/11/2026): a PORTA DO APP para todas as funções do painel, /v1/desktop/painel/<resto> (contrato: docs/fases/DESKTOP_PAINEL_API.md).
// Este módulo só diz QUAIS rotas passam (lista FECHADA: método + padrão do caminho) e valida o caminho. Quem executa é o server.js, que REENTRA no mesmo despacho
// da rota original (mesmos handlers, mesmo guarda de rotas / policyEngine / confirmações), com o ctx do dono pelo aparelho. Nada de lógica nova aqui.
//
// O caminho pedido é `/v1/desktop/painel` + `/<resto>` e vira `/v1/<resto>`. Fora da lista (inclusive /auth/*, /agent*, /sync/*, /desktop/*) = 404 `rota-nao-encontrada`.

export const PREFIXO_PAINEL = '/v1/desktop/painel';
/** O pedido é para a porta do painel? (com o `/` depois, ou o prefixo sozinho) */
export const ehRotaDoPainel = (pathname) => pathname === PREFIXO_PAINEL || String(pathname ?? '').startsWith(`${PREFIXO_PAINEL}/`);

const ID = '\\d{1,20}';
const G = `guilds/(${ID})`;
const AMIGO = 'amigo-[a-z2-9]{16}';
// Cada item: método, regex do caminho SEM o /v1 (começa com /) e o padrão para a auditoria e a documentação. As regexes repetem os formatos da rota original
// (server.js adminRoute / bdsRoute / rotas soltas); a rota original confere o formato de novo, então esta lista só pode ser MAIS estrita, nunca mais larga.
const L = (metodo, re, padrao) => Object.freeze({ metodo, re: new RegExp(`^${re}$`), padrao });

export const LISTA_DO_PAINEL = Object.freeze([
  // sessão, saúde e resumo
  L('GET', '/health', '/health'),
  L('GET', '/me', '/me'),
  L('GET', '/painel/resumo', '/painel/resumo'),
  // memória do próprio dono
  L('GET', '/memory', '/memory'),
  L('POST', '/memory', '/memory'),
  L('DELETE', '/memory', '/memory'),
  L('DELETE', `/memory/${ID}`, '/memory/:id'),
  // leituras do Admin
  ...['overview', 'limites', 'guilds', 'bans', 'memory/users', 'audit', 'tools', 'gateway', 'diagnostico', 'integrations', 'tos', 'radio', 'logs', 'live', 'google', 'planos', 'tarefas',
    'avisos', 'gta', 'listas', 'skills', 'continuidade', 'morning', 'config', 'ai', 'monitores', 'reminders', 'live/canais', 'canal'].map((r) => L('GET', `/admin/${r}`, `/admin/${r}`)),
  L('GET', `/admin/${G}`, '/admin/guilds/:guildId'),
  L('GET', `/admin/${G}/mcp-tools`, '/admin/guilds/:guildId/mcp-tools'),
  L('GET', `/admin/${G}/tos`, '/admin/guilds/:guildId/tos'),
  L('GET', `/admin/${G}/channels/(${ID})`, '/admin/guilds/:guildId/channels/:channelId'),
  L('GET', `/admin/radio/(${ID})/canais`, '/admin/radio/:guildId/canais'),
  L('GET', `/admin/memory/users/(${ID})`, '/admin/memory/users/:userId'),
  L('GET', `/admin/live/canais/${AMIGO}`, '/admin/live/canais/:id'),
  // servidores (guilds)
  L('POST', `/admin/${G}/automod`, '/admin/guilds/:guildId/automod'),
  L('PUT', `/admin/${G}/channels`, '/admin/guilds/:guildId/channels'),
  L('PUT', `/admin/${G}/mentions`, '/admin/guilds/:guildId/mentions'),
  L('POST', `/admin/${G}/mcp-tools/reset`, '/admin/guilds/:guildId/mcp-tools/reset'),
  L('PUT', `/admin/${G}/mcp-tools/[a-z0-9_]{1,64}`, '/admin/guilds/:guildId/mcp-tools/:nome'),
  L('POST', `/admin/${G}/tos`, '/admin/guilds/:guildId/tos'),
  L('DELETE', `/admin/${G}/tos`, '/admin/guilds/:guildId/tos'),
  L('PUT', `/admin/${G}/channels/(${ID})/persona`, '/admin/guilds/:guildId/channels/:channelId/persona'),
  L('DELETE', `/admin/${G}/channels/(${ID})/persona`, '/admin/guilds/:guildId/channels/:channelId/persona'),
  L('PUT', `/admin/${G}/channels/(${ID})/espontaneo`, '/admin/guilds/:guildId/channels/:channelId/espontaneo'),
  L('POST', `/admin/${G}/youtube`, '/admin/guilds/:guildId/youtube'),
  L('PUT', `/admin/${G}/youtube/[\\w-]{1,64}/(${ID})`, '/admin/guilds/:guildId/youtube/:youtubeId/:channelId'),
  L('DELETE', `/admin/${G}/youtube/[\\w-]{1,64}/(${ID})`, '/admin/guilds/:guildId/youtube/:youtubeId/:channelId'),
  L('POST', `/admin/${G}/twitch`, '/admin/guilds/:guildId/twitch'),
  L('DELETE', `/admin/${G}/twitch/\\w{1,64}/(${ID})`, '/admin/guilds/:guildId/twitch/:login/:channelId'),
  // bloqueios, memória de terceiros, lembretes, monitores
  L('POST', '/admin/bans', '/admin/bans'),
  L('DELETE', `/admin/bans/(user|guild|channel)/(${ID})`, '/admin/bans/:tipo/:id'),
  L('DELETE', `/admin/memory/users/(${ID})`, '/admin/memory/users/:userId'),
  L('DELETE', `/admin/memory/users/(${ID})/(${ID})`, '/admin/memory/users/:userId/:memoryId'),
  L('POST', '/admin/reminders', '/admin/reminders'),
  L('DELETE', `/admin/reminders/(${ID})`, '/admin/reminders/:id'),
  L('POST', `/admin/reminders/(${ID})/snooze`, '/admin/reminders/:id/snooze'),
  L('POST', '/admin/morning/send', '/admin/morning/send'),
  L('DELETE', `/admin/monitores/(${ID})`, '/admin/monitores/:id'),
  // objetivos e tarefas, planos, continuidade
  L('POST', '/admin/tarefas/(objetivo|tarefa)/(\\d{1,7})/(pausar|retomar|cancelar)', '/admin/tarefas/:alvo/:id/:acao'),
  L('POST', '/admin/planos/[0-9a-f]{6,32}/decisao', '/admin/planos/:id/decisao'),
  L('DELETE', '/admin/continuidade/(\\d{1,12})', '/admin/continuidade/:id'),
  // rádio, GTA, live, Google
  L('POST', `/admin/radio/(${ID})`, '/admin/radio/:guildId'),
  L('POST', '/admin/gta/republicar', '/admin/gta/republicar'),
  L('POST', '/admin/live/entrar', '/admin/live/entrar'),
  L('POST', '/admin/live/sair', '/admin/live/sair'),
  L('POST', '/admin/live/canais', '/admin/live/canais'),
  L('POST', `/admin/live/canais/${AMIGO}/revogar`, '/admin/live/canais/:id/revogar'),
  L('POST', `/admin/live/canais/${AMIGO}/perfil`, '/admin/live/canais/:id/perfil'),
  L('DELETE', `/admin/live/canais/${AMIGO}`, '/admin/live/canais/:id'),
  L('POST', '/admin/confirmacao/pedir', '/admin/confirmacao/pedir'),
  L('POST', '/admin/google/autorizar/inicio', '/admin/google/autorizar/inicio'),
  L('POST', '/admin/google/autorizar/retorno', '/admin/google/autorizar/retorno'),
  // IA, gateway, cofre de ajustes
  L('POST', '/admin/ai/keys', '/admin/ai/keys'),
  L('DELETE', '/admin/ai/keys/[a-z0-9-]{1,64}/\\d{1,4}', '/admin/ai/keys/:provedor/:indice'),
  L('PUT', '/admin/ai/cloudflare', '/admin/ai/cloudflare'),
  L('PUT', '/admin/ai/ordem', '/admin/ai/ordem'),
  L('POST', '/admin/ai/providers/[a-z0-9-]{1,64}', '/admin/ai/providers/:provedor'),
  L('POST', '/admin/ai/custom', '/admin/ai/custom'),
  L('POST', '/admin/ai/custom/[a-z0-9-]{1,64}/keys', '/admin/ai/custom/:id/keys'),
  L('POST', '/admin/ai/custom/[a-z0-9-]{1,64}/options', '/admin/ai/custom/:id/options'),
  L('DELETE', '/admin/ai/custom/[a-z0-9-]{1,64}', '/admin/ai/custom/:id'),
  L('POST', '/admin/ai/test/[a-z0-9-]{1,64}', '/admin/ai/test/:provedor'),
  L('POST', '/admin/gateway/reset', '/admin/gateway/reset'),
  L('GET', '/admin/desktop/areas-livres', '/admin/desktop/areas-livres'),
  L('PUT', '/admin/config/[A-Z0-9_]{3,80}', '/admin/config/:chave'),
  L('DELETE', '/admin/config/[A-Z0-9_]{3,80}', '/admin/config/:chave'),
  // operação
  L('POST', '/admin/restart', '/admin/restart'),
  L('POST', '/admin/discord/dm', '/admin/discord/dm'),
  // arquivos do BDS (o corpo do envio passa em fluxo, o mesmo da rota original; o link curto e a imagem do chat são binários e vão com os cabeçalhos da original)
  ...['status', 'audit', 'roots', 'list', 'search', 'recent', 'usage', 'trash'].map((r) => L('GET', `/admin/bds/${r}`, `/admin/bds/${r}`)),
  ...['mkdir', 'rename', 'delete', 'restore', 'purge', 'link'].map((r) => L('POST', `/admin/bds/${r}`, `/admin/bds/${r}`)),
  L('PUT', '/admin/bds/upload', '/admin/bds/upload'),
  L('GET', '/bds/get/[A-Za-z0-9_-]{8,64}', '/bds/get/:codigo'),
  L('GET', '/imagem/[A-Za-z0-9_-]{16,64}', '/imagem/:codigo'),
]);

/**
 * Resolve um pedido à porta do painel.
 * @param {string} metodo
 * @param {string} urlBruta o `req.url` como chegou (caminho e query); o caminho é conferido ANTES de qualquer normalização do `new URL`.
 * @returns {{ ok: true, caminho: string, padrao: string, busca: string } | { ok: false, status: 400 | 404, codigo: 'entrada-invalida' | 'rota-nao-encontrada' }}
 */
export function resolverRotaDoPainel(metodo, urlBruta) {
  const bruta = String(urlBruta ?? '');
  const i = bruta.indexOf('?');
  const caminhoBruto = i < 0 ? bruta : bruta.slice(0, i);
  const busca = i < 0 ? '' : bruta.slice(i);
  if (!caminhoBruto.startsWith(`${PREFIXO_PAINEL}/`)) return { ok: false, status: 404, codigo: 'rota-nao-encontrada' };
  const resto = caminhoBruto.slice(PREFIXO_PAINEL.length); // "/admin/overview"
  // Nada de truque no caminho: sem codificação (%), barra invertida, "//", segmentos "." ou "..", caractere de controle ou fora do ASCII visível.
  if (/[^\x21-\x7e]/.test(resto) || resto.includes('%') || resto.includes('\\') || resto.includes('//') || resto.split('/').some((s) => s === '.' || s === '..')) {
    return { ok: false, status: 400, codigo: 'entrada-invalida' };
  }
  const m = String(metodo ?? '').toUpperCase();
  const achada = LISTA_DO_PAINEL.find((x) => x.metodo === m && x.re.test(resto));
  if (!achada) return { ok: false, status: 404, codigo: 'rota-nao-encontrada' };
  return { ok: true, caminho: `/v1${resto}`, padrao: achada.padrao, busca };
}
