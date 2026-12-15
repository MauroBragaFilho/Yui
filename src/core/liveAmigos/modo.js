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

// A ENTRADA AUTOMÁTICA POR MODERAÇÃO (docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA3.md §13, 30/11/2026): YUI_LIVE_ENTRADA_AUTO = off (padrão) | observar | ligado.
// off: tudo como hoje (os canais do avisador vêm dos vínculos do Discord). observar: os canais vêm do REGISTRO de canais autorizados e a Yui só VERIFICA a moderação (e registra). ligado: o mesmo, e marca a sessão
// como liberada para o passo seguinte (responder, E3.5: respondedorDeAmigo.js, só com `ligado`). Valor desconhecido vale off (falha fechada). Desde 01/12/2026 NÃO depende de YUI_LIVE_AMIGOS. Lida a cada uso (vale na hora).
export const MODOS_DA_ENTRADA_AUTO = Object.freeze(['off', 'observar', 'ligado']);

/** O modo pedido na chave, já validado: um dos três nomes, ou 'off' para qualquer outra coisa. */
export function modoPedidoDaEntradaAuto(env = process.env) {
  const v = String(env?.YUI_LIVE_ENTRADA_AUTO ?? 'off').trim().toLowerCase();
  return MODOS_DA_ENTRADA_AUTO.includes(v) ? v : 'off';
}

/**
 * O modo que vale agora: o pedido. Desde 01/12/2026 NÃO depende mais de YUI_LIVE_AMIGOS (o Braga segurou o vínculo e o aceite pelo Discord; a entrada automática vale sozinha).
 * Os comandos de vínculo continuam atrás de YUI_LIVE_AMIGOS.
 */
export function modoDaEntradaAuto(env = process.env) {
  return modoPedidoDaEntradaAuto(env);
}

/**
 * A máquina da live dos amigos (orçamento de cota do dia, relato do avisador, eventos de live) está viva? Vale com o vínculo (YUI_LIVE_AMIGOS=true) OU com a entrada automática
 * em observar/ligado. Só isto decide se o gasto do dono e do avisador é anotado e se os eventos do avisador seguem para o serviço; nenhum comando de vínculo usa isto.
 */
export const liveAmigosAtiva = (env = process.env) => liveAmigosGeralLigado(env) || modoDaEntradaAuto(env) !== 'off';

export const PRAZO_DA_VERIFICACAO_PADRAO_MS = 600_000;
/** O prazo da verificação de moderação (YUI_LIVE_ENTRADA_AUTO_PRAZO_MS, de 1 a 30 minutos; fora disso vale o padrão de 10 min). */
export function prazoDaVerificacaoMs(env = process.env) {
  const n = Number(String(env?.YUI_LIVE_ENTRADA_AUTO_PRAZO_MS ?? '').trim());
  return Number.isInteger(n) && n >= 60_000 && n <= 1_800_000 ? n : PRAZO_DA_VERIFICACAO_PADRAO_MS;
}

// PUXAR ASSUNTO NAS LIVES DOS AMIGOS (docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA3.md, seção 16): YUI_LIVE_AMIGOS_PUXAR_ASSUNTO = off (padrão) | ligado. Só tem efeito dentro do respondedor (que já exige
// YUI_LIVE_ENTRADA_AUTO=ligado e a moderação confirmada) e ainda depende do perfil do canal (`puxarAssunto` pouco ou padrao, `soChamado` falso). Valor desconhecido vale off (falha fechada). Lida a cada uso.
export const MODOS_DO_PUXAR_ASSUNTO = Object.freeze(['off', 'ligado']);

/** O modo pedido na chave, já validado: 'ligado' ou 'off' para qualquer outra coisa. */
export function modoDoPuxarAssunto(env = process.env) {
  const v = String(env?.YUI_LIVE_AMIGOS_PUXAR_ASSUNTO ?? 'off').trim().toLowerCase();
  return MODOS_DO_PUXAR_ASSUNTO.includes(v) ? v : 'off';
}

/** O puxar assunto das lives dos amigos está ligado? */
export const puxarAssuntoLigado = (env = process.env) => modoDoPuxarAssunto(env) === 'ligado';
