// Quem escreveu a última resposta em cada conversa do dono: só o nome do provedor e do modelo, só em RAM, nenhum texto de conversa. Puro, sem imports.
// Serve para ela responder "qual modelo você usa?" e "por que você demorou?" com o que de fato aconteceu, em vez de chutar (src/core/autoconhecimento).

const PORTAS = new Set(['dm', 'desktop', 'celular']);
const ultimas = new Map(); // porta -> { provedor, modelo, quando, ms? }
const comecos = new Map(); // porta -> quando chegou a mensagem que está sendo respondida
const TURNO_MAXIMO_MS = 60 * 60 * 1000;
const nome = (v) => { const s = typeof v === 'string' ? v.trim() : ''; return s.length <= 80 && /^[\p{L}\p{N} .:\/_@+-]+$/u.test(s) && !s.includes('://') ? s : null; };

/** Chegou uma mensagem nova: o relógio desta resposta começa aqui. */
export function anotarComeco(porta, agora = Date.now()) {
  if (!PORTAS.has(porta)) return;
  // a mensagem anterior terminou sem nota (falhou, ou o código respondeu sem IA): o tempo guardado já não é o da última resposta
  if (comecos.has(porta) && ultimas.has(porta)) { const { ms: _, ...quem } = ultimas.get(porta); ultimas.set(porta, quem); }
  comecos.set(porta, agora);
}

export function anotarUltimaResposta(porta, { provedor, modelo } = {}, agora = Date.now()) {
  if (!PORTAS.has(porta)) return;
  const p = nome(provedor);
  const ms = agora - (comecos.get(porta) ?? -Infinity); comecos.delete(porta);
  if (p) ultimas.set(porta, { provedor: p, modelo: nome(modelo), quando: agora, ...(ms >= 0 && ms <= TURNO_MAXIMO_MS ? { ms } : {}) });
  else ultimas.delete(porta); // respondeu alguém que não dá para nomear: melhor nada que o nome de antes
}
export const ultimaResposta = (porta) => ultimas.get(porta) ?? null;
export function _esquecerUltimasRespostas() { ultimas.clear(); comecos.clear(); }
