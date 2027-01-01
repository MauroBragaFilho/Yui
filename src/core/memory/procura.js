// PROCURAR NA MEMÓRIA PELO SENTIDO: a ordem das lembranças quando quem procura manda várias palavras parecidas ("pequena filha menina criança").
//
// Quem entende o sentido é o modelo da conversa: ele escreve na busca as palavras do dono e outras que o dono pode ter usado ao contar. Aqui o código só decide qual lembrança
// combina mais, e por isso não há vetor, modelo extra nem nada novo guardado sobre o dono. Com muitas palavras na busca, contar acertos não basta:
//  - a palavra RARA na memória vale mais que a comum ("furadeira" diz mais que "casa");
//  - a palavra inteira vale mais que a da mesma família ("emprestei" para "emprestado"), que vale mais que um pedaço solto dentro de outra.
// Módulo puro: sem banco, sem rede.
const normal = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const palavras = (s) => normal(s).split(/[^a-z0-9]+/).filter((p) => p.length >= 2);

/** O quanto a palavra procurada combina com a da lembrança: 1 é a mesma, 0.6 é da mesma família, 0 não tem a ver. */
export function parentesco(a, b) {
  if (a === b) return 1;
  if (a.length < 4 || b.length < 4 || /\d/.test(a + b)) return 0;
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n += 1;
  return n >= Math.max(4, Math.ceil(Math.max(a.length, b.length) * 0.6)) ? 0.6 : 0;
}

/**
 * As lembranças que combinam com as palavras, da mais parecida para a menos.
 * @template {{ content: string, tags?: string, importance?: number, updated_at?: number }} T
 * @param {T[]} lembrancas @param {string[]} termos já sem acento e em minúsculas @param {{ limit?: number }} [o]
 * @returns {T[]}
 */
export function procurar(lembrancas, termos, { limit = 8 } = {}) {
  const lidas = lembrancas.map((m) => ({ m, lista: [...new Set(palavras(`${m.content} ${m.tags ?? ''}`))] }));
  const notas = lidas.map(() => 0);
  for (const t of new Set(termos)) {
    const casa = lidas.map(({ lista }) => lista.reduce((v, p) => (v === 1 ? 1 : Math.max(v, parentesco(t, p))), 0));
    const quantas = casa.filter((v) => v > 0).length;
    if (!quantas) continue;
    const raridade = Math.log(1 + lembrancas.length / quantas);
    casa.forEach((v, i) => { notas[i] += v * raridade; });
  }
  return lidas.map(({ m }, i) => ({ m, nota: notas[i] })).filter((x) => x.nota > 0)
    .sort((a, b) => b.nota - a.nota || (b.m.importance ?? 0) - (a.m.importance ?? 0) || (b.m.updated_at ?? 0) - (a.m.updated_at ?? 0))
    .slice(0, limit).map((x) => x.m);
}
