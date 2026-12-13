// RECARGA SEM REINÍCIO, ETAPA 2 (12/12/2026): as partes da Yui que leem um ajuste só quando ligam (um agendador, a voz, um laço) se registram aqui com as
// chaves delas e uma função `recarregar`. Quando o cofre do painel muda (src/core/painelConfig.js), as chaves que mudaram NESTE processo chegam aqui e só
// quem usa uma delas é religado. Cada processo (cérebro ou bot) tem o próprio registro e só religa o que ele mesmo roda.
//
// Regras:
//  - registrar de novo com o mesmo nome troca o registro anterior (uma parte que se religa não fica duas vezes na lista);
//  - o aviso leva só os NOMES das chaves que mudaram, nunca os valores (a parte relê o ambiente dela);
//  - `recarregar` nunca derruba quem avisou: um erro vira `ok: false` no resultado (só o código do erro) e as outras partes seguem;
//  - `recarregar` pode ser assíncrona (a voz espera a fala terminar): o aviso não espera por ela, e a rejeição fica com ela.

/** nome -> { chaves: Set<string>, recarregar } */
const partes = new Map();

/**
 * Registra uma parte. Devolve a função que tira o registro (só tira se ainda for este mesmo registro).
 * @param {string} nome  nome curto da parte, para o log e os testes (ex.: 'agendador.youtube', 'voz')
 * @param {string|string[]} chaves  as chaves do painel que essa parte só lê quando liga
 * @param {(o: { chaves: string[], env: object }) => unknown} recarregar
 */
export function registrarRecarga(nome, chaves, recarregar) {
  const n = String(nome ?? '').trim();
  if (!n || typeof recarregar !== 'function') throw new TypeError('registrarRecarga: informe o nome da parte e a função de recarregar.');
  const lista = new Set((Array.isArray(chaves) ? chaves : [chaves]).map((c) => String(c ?? '').trim()).filter(Boolean));
  const entrada = { chaves: lista, recarregar };
  partes.set(n, entrada);
  return () => { if (partes.get(n) === entrada) partes.delete(n); };
}

/**
 * Avisa as partes que usam alguma das chaves que mudaram. Nunca lança.
 * @param {string[]} mudaram  os nomes das chaves que mudaram neste processo
 * @returns {{ nome: string, chaves: string[], ok: boolean, erro?: string }[]} quem foi avisado
 */
export function avisarMudancas(mudaram, { env = process.env } = {}) {
  const nomes = [...new Set((Array.isArray(mudaram) ? mudaram : []).map((c) => String(c)))];
  const avisadas = [];
  if (!nomes.length) return avisadas;
  for (const [nome, parte] of [...partes]) {
    const delas = nomes.filter((c) => parte.chaves.has(c));
    if (!delas.length) continue;
    try {
      const r = parte.recarregar({ chaves: delas, env });
      if (r && typeof r.then === 'function') r.then(null, () => {});
      avisadas.push({ nome, chaves: delas, ok: true });
    } catch (err) {
      avisadas.push({ nome, chaves: delas, ok: false, erro: String(err?.code ?? err?.name ?? 'erro').slice(0, 40) });
    }
  }
  return avisadas;
}

/** Os nomes das partes registradas neste processo (diagnóstico e testes). */
export function partesRegistradas() {
  return [...partes.keys()].sort();
}

/** As chaves que alguma parte deste processo sabe recarregar. */
export function chavesComRecarga() {
  const todas = new Set();
  for (const p of partes.values()) for (const c of p.chaves) todas.add(c);
  return [...todas].sort();
}

/** Só para teste: esquece todos os registros. */
export function esquecerRecargasParaTeste() {
  partes.clear();
}
