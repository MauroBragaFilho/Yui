// Quem escreveu a última resposta em cada conversa do dono: só o nome do provedor e do modelo, só em RAM, nenhum texto de conversa. Puro, sem imports.
// Serve para ela responder "qual modelo você usa?" com o que de fato aconteceu, em vez de chutar (src/core/autoconhecimento).

const PORTAS = new Set(['dm', 'desktop', 'celular']);
const ultimas = new Map(); // porta -> { provedor, modelo, quando }
const nome = (v) => { const s = typeof v === 'string' ? v.trim() : ''; return s.length <= 80 && /^[\p{L}\p{N} .:\/_@+-]+$/u.test(s) && !s.includes('://') ? s : null; };

export function anotarUltimaResposta(porta, { provedor, modelo } = {}, agora = Date.now()) {
  if (!PORTAS.has(porta)) return;
  const p = nome(provedor);
  if (p) ultimas.set(porta, { provedor: p, modelo: nome(modelo), quando: agora });
  else ultimas.delete(porta); // respondeu alguém que não dá para nomear: melhor nada que o nome de antes
}
export const ultimaResposta = (porta) => ultimas.get(porta) ?? null;
export function _esquecerUltimasRespostas() { ultimas.clear(); }
