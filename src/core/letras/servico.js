// O pedido de letra de ponta a ponta, sem Discord: reconhece a frase (pedido.js), busca no LRCLIB (lrclib.js) e monta o texto da resposta.
// Quem entrega é cada porta (o Discord em src/handlers/letrasHandler.js, o app em src/core/api/preRotas.js, o Desktop em core/desktop/ferramentasServidor.js).
//
// YUI_LETRAS: `ativo` (padrão) liga; `off` desliga TUDO (a frase volta a seguir o caminho de antes e a ferramenta do Desktop some). Lida a cada pedido.
// A auditoria leva só o resultado, o canal e o tamanho: NUNCA a letra, e o nome da música não entra.
import { clienteLrclibDoProcesso } from './lrclib.js';
import { detectarPedidoDeLetra } from './pedido.js';
import { audit as auditoriaDoCore } from '../audit.js';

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
 * @param {{ texto: string, contexto?: object, env?: object, markdown?: boolean }} p  `texto`: SÓ a fala do próprio autor
 * @param {{ cliente?: object, fetchImpl?: Function, agora?: () => number }} [deps]
 * @returns {Promise<{ handled: false, motivo: string } | { handled: true, tipo: 'letra'|'instrumental'|'nao-achei'|'indisponivel', texto: string, chars: number }>}
 */
export async function resolverPedidoDeLetra({ texto, contexto = { direct: true }, env = process.env, markdown = true } = {}, deps = {}) {
  try {
    if (!letrasLigado(env)) return { handled: false, motivo: 'desligado' };
    const pedido = detectarPedidoDeLetra(texto, contexto);
    if (!pedido.letra) return { handled: false, motivo: pedido.motivo };
    const r = await clienteLrclibDoProcesso(deps).buscar(pedido.busca);
    return respostaDoResultado(r, { markdown });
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
 * @param {{ resultado: string, canal: string, entrega?: string, chars?: number }} dados
 */
export function auditarPedidoDeLetra(ctx, { resultado, canal, entrega = null, chars = 0 }, auditar = auditoriaDoCore) {
  try { auditar('letra.pedido', ctx, { resultado, canal, ...(entrega ? { entrega } : {}), chars: Number(chars) || 0 }); } catch { /* a auditoria nunca derruba a resposta */ }
}
