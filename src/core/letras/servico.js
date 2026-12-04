// O pedido de letra de ponta a ponta, sem Discord: reconhece a frase (pedido.js), busca no LRCLIB (lrclib.js) e monta o texto da resposta.
// Quem entrega é cada porta (o Discord em src/handlers/letrasHandler.js, o app em src/core/api/preRotas.js, o Desktop em core/desktop/ferramentasServidor.js).
//
// YUI_LETRAS: `ativo` (padrão) liga; `off` desliga TUDO (a frase volta a seguir o caminho de antes e a ferramenta do Desktop some). Lida a cada pedido.
// A auditoria leva só o resultado, o canal e o tamanho: NUNCA a letra, e o nome da música não entra.
//
// Seguimento (04/12/2026): cada conversa (a chave que a porta passa em `conversa`) guarda SÓ a hora do último pedido de letra, em memória. Até
// SEGUIMENTO_MS depois dele, "e a X?" e "Artista - Música" também são pedido de letra; qualquer outra fala direta encerra o seguimento.
// "Não achei" de "Música do Artista": uma 2ª busca com o artista na frente (pedido.js, `buscaAlternativa`).
import { clienteLrclibDoProcesso } from './lrclib.js';
import { detectarPedidoDeLetra, detectarSeguimentoDeLetra, buscaAlternativa } from './pedido.js';
import { audit as auditoriaDoCore } from '../audit.js';

export const SEGUIMENTO_MS = 10 * 60 * 1000;
export const SEGUIMENTO_MAX_CONVERSAS = 500;
const ultimoPedido = new Map(); // conversa -> hora (ms) do último pedido de letra

function notarPedido(conversa, agora) {
  ultimoPedido.delete(conversa);
  ultimoPedido.set(conversa, agora);
  while (ultimoPedido.size > SEGUIMENTO_MAX_CONVERSAS) ultimoPedido.delete(ultimoPedido.keys().next().value);
}
function emSeguimento(conversa, agora) {
  const em = ultimoPedido.get(conversa);
  return typeof em === 'number' && agora - em >= 0 && agora - em <= SEGUIMENTO_MS;
}
/** Só para teste: esquece todos os seguimentos. */
export const esquecerSeguimentos = () => ultimoPedido.clear();

export const TEXTO_NAO_ACHEI = 'Não achei essa letra no LRCLIB. Tenta escrever "Artista - Música".';
export const TEXTO_INDISPONIVEL = 'O LRCLIB não respondeu agora. Tenta de novo daqui a pouco.';
export const TEXTO_DM_ENVIADA = 'Te mandei a letra na DM.';
export const TEXTO_DM_FECHADA = 'Não consegui te mandar a letra na DM (parece que ela está fechada). Abra suas mensagens diretas e peça de novo.';
export const FONTE = 'Letra: LRCLIB';

/** YUI_LETRAS (padrão ativo). Só "off" (e os sinônimos óbvios) desliga; valor desconhecido mantém o padrão. */
export function letrasLigado(env = process.env) {
  const v = String(env?.YUI_LETRAS ?? '').trim().toLowerCase();
  return !['off', 'false', '0', 'nao', 'não', 'no', 'desligado', 'desligada'].includes(v);
}

/** "Artista — Música (álbum)", a letra e a fonte. `markdown: false` para telas que mostram o texto cru. */
export function montarMensagemDaLetra(r, { markdown = true } = {}) {
  const negrito = (t) => (markdown ? `**${t}**` : t);
  const titulo = [r.artista, r.musica].filter(Boolean).join(' — ') || 'Letra';
  const cab = `${negrito(titulo)}${r.album ? ` (${r.album})` : ''}`;
  if (r.instrumental) return `${cab}\nEssa música é instrumental, não tem letra.\n\n${FONTE}`;
  return `${cab}\n\n${r.letra}\n\n${FONTE}`;
}

/**
 * Responde (ou não) a um pedido de letra.
 * @param {{ texto: string, contexto?: object, env?: object, markdown?: boolean, conversa?: string|null }} p  `texto`: SÓ a fala do próprio autor;
 *   `conversa`: a chave da conversa (porta + pessoa + lugar) para o seguimento; sem ela, só o pedido com a palavra "letra" vale
 * @param {{ cliente?: object, fetchImpl?: Function, agora?: () => number }} [deps]
 * @returns {Promise<{ handled: false, motivo: string } | { handled: true, tipo: 'letra'|'instrumental'|'nao-achei'|'indisponivel', texto: string, chars: number, via: 'pedido'|'seguimento' }>}
 */
export async function resolverPedidoDeLetra({ texto, contexto = { direct: true }, env = process.env, markdown = true, conversa = null } = {}, deps = {}) {
  try {
    if (!letrasLigado(env)) return { handled: false, motivo: 'desligado' };
    const agora = typeof deps.agora === 'function' ? deps.agora() : Date.now();
    const chave = typeof conversa === 'string' && conversa ? conversa : null;
    let pedido = detectarPedidoDeLetra(texto, contexto);
    let via = 'pedido';
    if (!pedido.letra && chave && emSeguimento(chave, agora)) {
      const seguimento = detectarSeguimentoDeLetra(texto, contexto);
      if (seguimento.letra) { pedido = seguimento; via = 'seguimento'; }
    }
    if (!pedido.letra) {
      if (chave) ultimoPedido.delete(chave);
      return { handled: false, motivo: pedido.motivo };
    }
    if (chave) notarPedido(chave, agora);
    const cliente = clienteLrclibDoProcesso(deps);
    let r = await cliente.buscar(pedido.busca);
    if (r?.ok !== true && r?.motivo === 'nao-achei') {
      const outra = buscaAlternativa(pedido.busca);
      if (outra) r = await cliente.buscar(outra);
    }
    return { ...respostaDoResultado(r, { markdown }), via };
  } catch {
    return { handled: true, tipo: 'indisponivel', texto: TEXTO_INDISPONIVEL, chars: 0 };
  }
}

/** O resultado do cliente do LRCLIB como resposta pronta. */
export function respostaDoResultado(r, { markdown = true } = {}) {
  if (r?.ok === true) {
    return { handled: true, tipo: r.instrumental ? 'instrumental' : 'letra', texto: montarMensagemDaLetra(r, { markdown }), chars: String(r.letra ?? '').length };
  }
  if (r?.motivo === 'nao-achei') return { handled: true, tipo: 'nao-achei', texto: TEXTO_NAO_ACHEI, chars: 0 };
  return { handled: true, tipo: 'indisponivel', texto: TEXTO_INDISPONIVEL, chars: 0 };
}

/**
 * Registra o pedido na auditoria: só o resultado, o canal ('dm' | 'servidor' | 'app' | 'desktop'), a entrega e o tamanho. Nunca a letra nem o nome da música. Nunca lança.
 * @param {object} ctx  o contexto da pessoa (userId, role, platform...)
 * @param {{ resultado: string, canal: string, entrega?: string, chars?: number, via?: string }} dados  `via`: só o "seguimento" entra (o pedido comum não muda o registro)
 */
export function auditarPedidoDeLetra(ctx, { resultado, canal, entrega = null, chars = 0, via = null }, auditar = auditoriaDoCore) {
  try { auditar('letra.pedido', ctx, { resultado, canal, ...(entrega ? { entrega } : {}), ...(via === 'seguimento' ? { via } : {}), chars: Number(chars) || 0 }); } catch { /* a auditoria nunca derruba a resposta */ }
}

/** A chave da conversa para o seguimento: porta, pessoa e lugar (o servidor, ou "dm"). null sem pessoa. */
export function chaveDaConversa(porta, userId, lugar = 'dm') {
  return userId ? `${porta}:${userId}:${lugar || 'dm'}` : null;
}
