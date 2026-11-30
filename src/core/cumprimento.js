// Cumprimento só no começo da conversa (pedido do dono, 30/11/2026). A persona da Yui é uma só e, sem esta regra, ela abria quase toda resposta com "Oi, Braga!".
// Regra para TODOS os chats do dono: cumprimentar e chamar pelo nome SÓ quando a conversa começa (fio vazio, conversa nova do app) ou quando a última troca foi há
// YUI_CUMPRIMENTO_HORAS horas ou mais (padrão 3). Nos outros casos o prompt traz a instrução explícita de continuar direto. Funções puras (o relógio é um argumento).
import crypto from 'node:crypto';

export const CUMPRIMENTO_HORAS_PADRAO = 3;
const HORA_MS = 3_600_000;

/** YUI_CUMPRIMENTO_HORAS: número > 0 (até 168); inválido volta ao padrão. */
export function horasDoCumprimento(env = process.env) {
  const n = Number(String(env?.YUI_CUMPRIMENTO_HORAS ?? '').trim().replace(',', '.'));
  return Number.isFinite(n) && n > 0 && n <= 168 ? n : CUMPRIMENTO_HORAS_PADRAO;
}

/** Um hash curto do id da sessão do app (nunca o id): só serve para saber se a sessão mudou. */
export function hashDaSessao(id) {
  if (typeof id !== 'string' || !id.trim()) return null;
  return crypto.createHash('sha256').update(id.trim().slice(0, 256)).digest('hex').slice(0, 12);
}

/**
 * Esta é a abertura de uma conversa? Sim quando: o histórico está vazio; ou a sessão do app mudou (`sessao` e `sessaoAnterior` conhecidas e diferentes); ou a última
 * troca (`ultimaTrocaMs`) foi há `horas` ou mais. Histórico com troca de hora desconhecida e sessão igual/desconhecida: NÃO é abertura.
 */
export function conversaNova({ historicoVazio = false, sessao = null, sessaoAnterior = null, ultimaTrocaMs = null, agoraMs = Date.now(), horas = CUMPRIMENTO_HORAS_PADRAO } = {}) {
  if (historicoVazio) return true;
  if (sessao && sessaoAnterior && sessao !== sessaoAnterior) return true;
  if (Number.isFinite(ultimaTrocaMs) && ultimaTrocaMs > 0 && agoraMs - ultimaTrocaMs >= horas * HORA_MS) return true;
  return false;
}

/** A instrução que vai no prompt (depois da persona). */
export function instrucaoDeCumprimento(nova) {
  return nova
    ? '[CUMPRIMENTO] Esta é a abertura da conversa (ou faz horas que vocês não falam): pode cumprimentar de forma curta e chamar o dono pelo nome, uma vez.'
    : '[CUMPRIMENTO] Continue a conversa direto, sem cumprimentar nem dizer o nome dele no começo da resposta.';
}
