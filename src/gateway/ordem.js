/**
 * A ORDEM DAS IAs escolhida pelo dono no Yui Desktop (Inteligência > Ordem das IAs). Só contas puras: não lê arquivo, rede nem ambiente.
 *
 * Cada item da ordem é o id de um modelo no Gateway ("groq/openai/gpt-oss-120b"); o id de um provedor sozinho ("gemini") vale para os
 * modelos dele que não foram citados. Sem ordem escolhida, nada muda: vale a de sempre (a prioridade de cada provedor).
 *
 * A ordem nunca libera nada: quem decide que uma conversa pessoal não vai a um provedor anônimo é o roteador, depois desta conta.
 */

/** Teto de itens numa ordem (os provedores próprios têm até 10 modelos cada). */
export const MAX_ITENS_DA_ORDEM = 200;

const provedorDe = (id) => { const i = id.indexOf('/'); return i < 0 ? id : id.slice(0, i); };

/** Lê uma lista "a,b,c" (ou um array): sem vazios nem repetidos, até o teto. */
export function lerOrdem(valor) {
  const lista = (Array.isArray(valor) ? valor : String(valor ?? '').split(',')).map((s) => String(s ?? '').trim()).filter(Boolean);
  return [...new Set(lista)].slice(0, MAX_ITENS_DA_ORDEM);
}

/**
 * Põe os ids na ordem escolhida.
 *  - Citado: vai para o lugar que o dono deu.
 *  - Não citado, de um provedor que tem na ordem um modelo que já não existe (o modelo foi trocado): herda o lugar do antigo.
 *  - Não citado, com o provedor citado sozinho: o lugar do provedor.
 *  - O resto vai depois de todos, na ordem em que já estava.
 * @param {string[]} ids os ids que existem hoje, na ordem normal
 * @param {string[]} ordem a ordem escolhida
 * @returns {string[]} os mesmos ids, reordenados (nunca some nem aparece um)
 */
export function ordenarIds(ids, ordem) {
  const escolhida = lerOrdem(ordem);
  if (!escolhida.length) return [...ids];
  const existem = new Set(ids);
  const lugar = new Map(escolhida.map((id, i) => [id, i]));
  // Os lugares deixados por modelos que saíram, por provedor, do primeiro ao último.
  const vagas = new Map();
  escolhida.forEach((id, i) => {
    if (existem.has(id) || !id.includes('/')) return;
    const p = provedorDe(id);
    vagas.set(p, [...(vagas.get(p) ?? []), i]);
  });
  const posicao = (id) => {
    if (lugar.has(id)) return lugar.get(id);
    const p = provedorDe(id);
    const vaga = vagas.get(p)?.shift();
    if (vaga !== undefined) return vaga;
    return lugar.get(p) ?? Infinity;
  };
  return ids
    .map((id, i) => ({ id, i, p: posicao(id) }))
    .sort((a, b) => (a.p === b.p ? a.i - b.i : a.p - b.p))
    .map((x) => x.id);
}

/**
 * A ordem nova sem esquecer os provedores que hoje estão fora (desligados ou sem chave): cada modelo deles continua logo depois de quem
 * vinha antes (ou, se esse trocou de modelo, depois do provedor dele), para voltar ao mesmo lugar. O modelo antigo de um provedor que está no ar já foi trocado: esse é esquecido.
 */
export function guardarAusentes(nova, anterior, existentes) {
  const saida = lerOrdem(nova);
  const noAr = new Set(existentes.map(provedorDe));
  const antes = lerOrdem(anterior);
  antes.forEach((id, i) => {
    if (saida.includes(id) || noAr.has(provedorDe(id))) return;
    let onde = 0;
    for (let j = i - 1; j >= 0; j -= 1) {
      const k = saida.includes(antes[j]) ? saida.indexOf(antes[j]) : saida.findLastIndex((x) => provedorDe(x) === provedorDe(antes[j]));
      if (k >= 0) { onde = k + 1; break; }
    }
    saida.splice(onde, 0, id);
  });
  return saida.slice(0, MAX_ITENS_DA_ORDEM);
}

/**
 * Tira do fim da ordem o que já ficaria ali sem ela. Assim só fica guardado o que o dono mexeu, e um provedor novo entra no lugar normal
 * dele (antes do provedor anônimo, por exemplo) em vez de cair atrás de todos.
 * @param {string[]} normal os ids de hoje, na ordem normal
 */
export function enxugarOrdem(ordem, normal) {
  const existem = new Set(normal);
  const alvo = ordenarIds(normal, ordem).join('\n');
  const saida = [...ordem];
  while (saida.length && existem.has(saida.at(-1)) && ordenarIds(normal, saida.slice(0, -1)).join('\n') === alvo) saida.pop();
  return saida;
}
