// O INTERRUPTOR DA ETAPA 3 da live dos amigos (docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA3.md §10): YUI_LIVE_AMIGOS_LIVE = off (padrão) | observar | ligado.
// Nos passos E3.0 a E3.2 ele só é DECLARADO e VALIDADO: nada lê o chat de amigo ainda (isso é E3.4, "observar", e E3.5, "ligado"). Qualquer valor desconhecido vale off (falha fechada).
// O modo só vale com o interruptor geral (YUI_LIVE_AMIGOS=true); sem ele, é sempre off.
export const MODOS_DA_LIVE_AMIGOS = Object.freeze(['off', 'observar', 'ligado']);

/** O interruptor geral da live dos amigos (YUI_LIVE_AMIGOS=true). */
export const liveAmigosGeralLigado = (env = process.env) => String(env?.YUI_LIVE_AMIGOS ?? 'false').trim().toLowerCase() === 'true';

/** O modo pedido na chave, já validado: um dos três nomes, ou 'off' para qualquer outra coisa. */
export function modoPedidoDaLiveAmigos(env = process.env) {
  const v = String(env?.YUI_LIVE_AMIGOS_LIVE ?? 'off').trim().toLowerCase();
  return MODOS_DA_LIVE_AMIGOS.includes(v) ? v : 'off';
}

/** O modo que vale agora: o pedido, mas só com YUI_LIVE_AMIGOS=true. */
export function modoDaLiveAmigos(env = process.env) {
  return liveAmigosGeralLigado(env) ? modoPedidoDaLiveAmigos(env) : 'off';
}
