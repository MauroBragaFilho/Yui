// Os nomes dos campos que o modelo manda numa chamada de ferramenta: alguns trocam maiúscula, acento ou idioma ("Texto", "título", "text").
// Quem lê esses argumentos (as ferramentas do servidor e o ciclo do laboratório) usa ESTA leitura, para um não aceitar um nome que o outro não enxerga.

/** O nome sem maiúscula nem acento, só para comparar. */
export const nomeComparavel = (n) => String(n).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const semValor = (v) => v === undefined || v === null;

/**
 * O valor do primeiro nome da lista que veio preenchido: o nome exato vence, depois o mesmo nome com maiúscula ou acento, depois o próximo da lista.
 * @param {object} src  os argumentos já lidos (objeto)
 * @param {string[]} nomes  o nome certo e os apelidos, nesta ordem
 * @param {(v: unknown) => boolean} [vazio]  o que conta como "não veio"
 */
export function valorDoCampo(src, nomes, vazio = semValor) {
  const chaves = Object.keys(src);
  for (const nome of nomes) {
    if (Object.hasOwn(src, nome) && !vazio(src[nome])) return src[nome];
    const alvo = nomeComparavel(nome);
    const achada = chaves.find((n) => nomeComparavel(n) === alvo && !vazio(src[n]));
    if (achada !== undefined) return src[achada];
  }
  return undefined;
}

/** O mesmo, para argumentos crus (texto JSON ou objeto): undefined quando não dá para ler. */
export function campoDosArgumentos(argumentos, nome) {
  let a = argumentos;
  if (typeof a === 'string') { try { a = JSON.parse(a); } catch { return undefined; } }
  return a && typeof a === 'object' && !Array.isArray(a) ? valorDoCampo(a, [nome]) : undefined;
}
