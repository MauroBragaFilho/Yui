// PRESENÇA VIVA da Yui (o status do Discord que acompanha o que acontece de verdade). Chave: YUI_PRESENCA_VIVA = off (padrão) | ativo; qualquer outro valor vale off.
// Com a chave desligada NADA daqui roda: nenhum arquivo nasce, nenhuma leitura de rede, nenhuma chamada à IA, e o ciclo do status fica idêntico ao de antes.
// YUI_PRESENCA_VIVA_MIN = de quantos em quantos minutos ler os canais do YouTube (padrão 10, mínimo 5).
// Esta chave NÃO entra no catálogo do painel (painelConfig.js), de propósito: é decisão do dono pelo .env.

export const MODOS_DA_PRESENCA_VIVA = Object.freeze(['off', 'ativo']);
export const INTERVALO_PADRAO_MIN = 10;
export const INTERVALO_MINIMO_MIN = 5;

/** A presença viva está ligada? Só o valor exato `ativo` (sem diferenciar maiúsculas) liga. */
export const presencaVivaLigada = (env = process.env) => String(env?.YUI_PRESENCA_VIVA ?? 'off').trim().toLowerCase() === 'ativo';

/** O intervalo de leitura dos canais, em milissegundos (padrão 10 min, nunca abaixo de 5 min). */
export function intervaloDeLeituraMs(env = process.env) {
  const n = Number(String(env?.YUI_PRESENCA_VIVA_MIN ?? '').trim());
  const min = Number.isFinite(n) && n > 0 ? Math.max(INTERVALO_MINIMO_MIN, n) : INTERVALO_PADRAO_MIN;
  return Math.round(min * 60_000);
}
