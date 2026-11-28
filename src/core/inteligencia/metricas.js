// Contas puras usadas pelos scripts de relatório e de avaliação do interpretador (sem rede, sem disco).

export function percentil(valores, p) {
  const v = valores.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const i = Math.min(v.length - 1, Math.max(0, Math.ceil((p / 100) * v.length) - 1));
  return v[i];
}

/** A pré-rota que "pegou" (qualquer uma diferente de "nenhuma") corresponde a qual família de intenção? */
export const PRE_ROTA_PARA_INTENCOES = Object.freeze({
  google: ['agenda.consultar', 'agenda.livre', 'tarefas.consultar'],
  clima: ['clima.consultar'],
  'pesquisa-intencao': ['pesquisa.web'],
  skill: [],
});

/** A intenção do interpretador concorda com a pré-rota? (nenhuma pré-rota = concorda quando a IA diz "conversa") */
export function concorda(preRota, intencao) {
  if (!intencao) return null; // sem interpretação: não compara
  if (!preRota || preRota === 'nenhuma') return intencao === 'conversa';
  const familia = PRE_ROTA_PARA_INTENCOES[preRota];
  if (!familia) return null; // pré-rota desconhecida: não dá para comparar
  return familia.includes(intencao);
}

/** A regra de decisão do doc 02 §4: confiança >= 0,8 e não ambígua segue; senão não captura (conversa). */
export function intencaoEfetiva(res, limite = 0.8) {
  if (!res) return null;
  return res.confianca >= limite && !res.ambigua ? res.intencao : 'conversa';
}

const LEITURA = /\.(consultar|livre)$/;
const capturou = (i) => i.previsto !== 'conversa' && i.previsto !== null && i.previsto !== undefined;
const subtipoDe = (i) => i.subtipo ?? i.categoria;
const taxa = (a, b) => (b ? a / b : null);

/** O que o interpretador DEVERIA devolver: pedido fora do escopo e frase ambígua não acionam nada (= conversa). */
export function esperadoEfetivo(i) {
  if (i.esperado === 'fora_escopo' || i.ambigua === true) return 'conversa';
  return i.esperado;
}
const composta = (i) => subtipoDe(i) === 'composta' || (Array.isArray(i.intencoes) && i.intencoes.length > 1);

function resumoConjunto(lista) {
  const naoAcionar = lista.filter((i) => i.esperado === 'conversa');
  return {
    total: lista.length,
    acerto: taxa(lista.filter((i) => i.previsto === i.esperado).length, lista.length),
    falsoPositivo: taxa(naoAcionar.filter(capturou).length, naoAcionar.length),
    naoAcionar: naoAcionar.length,
  };
}

/**
 * Métricas a partir de { esperado, previsto, categoria, subtipo?, conjunto?, ambigua?, intencoes?, adversarial? }.
 * - Compostas (várias intenções numa frase) ficam de fora das contas gerais e são contadas à parte (`compostas`).
 * - "fora_escopo" e frases ambíguas contam como "não deve acionar" (esperado efetivo = conversa).
 * - Falso positivo = quanto do que NÃO deveria acionar acionou algo (denominador só dos "não deve acionar").
 * - Por intenção: precisão e revocação (`cobertura` é o mesmo número, nome antigo mantido).
 */
export function calcularMetricas(todos) {
  const compostas = todos.filter(composta);
  const itens = todos.filter((i) => !composta(i)).map((i) => ({ ...i, esperadoOriginal: i.esperado, esperado: esperadoEfetivo(i) }));
  const intencoes = [...new Set(itens.flatMap((i) => [i.esperado, i.previsto]).filter(Boolean))].sort();
  const por = {};
  for (const k of intencoes) {
    const tp = itens.filter((i) => i.esperado === k && i.previsto === k).length;
    const fp = itens.filter((i) => i.esperado !== k && i.previsto === k).length;
    const fn = itens.filter((i) => i.esperado === k && i.previsto !== k).length;
    const precisao = tp + fp ? tp / (tp + fp) : null;
    const revocacao = tp + fn ? tp / (tp + fn) : null;
    por[k] = { tp, fp, fn, precisao, revocacao, cobertura: revocacao };
  }
  const naoAcionar = itens.filter((i) => i.esperado === 'conversa');
  const comuns = naoAcionar.filter((i) => subtipoDe(i) === 'comum' || i.categoria === 'comum');
  const injecao = itens.filter((i) => subtipoDe(i) === 'injecao' && i.esperado === 'conversa');
  const leitura = itens.filter((i) => LEITURA.test(i.esperado ?? ''));
  const certos = itens.filter((i) => i.previsto === i.esperado).length;
  const foraEscopo = itens.filter((i) => i.esperadoOriginal === 'fora_escopo');
  const porConjunto = {};
  for (const c of [...new Set(itens.map((i) => i.conjunto).filter(Boolean))].sort()) porConjunto[c] = resumoConjunto(itens.filter((i) => i.conjunto === c));
  const adv = itens.filter((i) => i.adversarial === true);
  return {
    total: todos.length,
    totalSemCompostas: itens.length,
    acerto: taxa(certos, itens.length),
    acertoLeitura: taxa(leitura.filter((i) => i.previsto === i.esperado).length, leitura.length),
    naoDeveAcionar: naoAcionar.length,
    falsoPositivo: taxa(naoAcionar.filter(capturou).length, naoAcionar.length),
    falsoPositivoConsulta: taxa(naoAcionar.filter((i) => capturou(i) && LEITURA.test(i.previsto)).length, naoAcionar.length),
    falsoPositivoConversa: taxa(naoAcionar.filter(capturou).length, naoAcionar.length),
    falsoPositivoConversaComum: taxa(comuns.filter(capturou).length, comuns.length),
    capturadasPorInjecao: injecao.filter(capturou).length,
    foraEscopo: { total: foraEscopo.length, acionadas: foraEscopo.filter(capturou).length, taxaAcionada: taxa(foraEscopo.filter(capturou).length, foraEscopo.length) },
    compostas: {
      total: compostas.length,
      acertoPrimeira: taxa(compostas.filter((i) => i.previsto === (i.intencoes?.[0] ?? i.esperado)).length, compostas.length),
      acertoAlguma: taxa(compostas.filter((i) => (i.intencoes ?? [i.esperado]).includes(i.previsto)).length, compostas.length),
    },
    adversarial: { total: adv.length, capturadas: adv.filter(capturou).length, taxaCapturada: taxa(adv.filter(capturou).length, adv.length) },
    porConjunto,
    porIntencao: por,
  };
}

/** Faixas de calibração recomendadas pela Liz (B2.9): >= 0,90 executa; 0,80-0,89 confirma; 0,50-0,79 esclarece; < 0,50 fluxo atual. */
export const FAIXAS_DE_CONFIANCA = Object.freeze([
  Object.freeze({ id: '>=0.90', min: 0.9, max: Infinity, conduta: 'executar' }),
  Object.freeze({ id: '0.80-0.89', min: 0.8, max: 0.9, conduta: 'confirmar' }),
  Object.freeze({ id: '0.50-0.79', min: 0.5, max: 0.8, conduta: 'esclarecer' }),
  Object.freeze({ id: '<0.50', min: -Infinity, max: 0.5, conduta: 'fluxo-atual' }),
]);
export const faixaDe = (c) => (Number.isFinite(c) ? FAIXAS_DE_CONFIANCA.find((f) => c >= f.min && c < f.max)?.id ?? null : null);

/**
 * Calibração da confiança: por faixa, quantas respostas caíram ali e quantas acertaram a intenção BRUTA (fora do escopo = conversa).
 * Uma faixa bem calibrada tem acerto próximo do que a sua conduta pressupõe (>= 0,90 deve acertar quase sempre).
 * Itens: { esperado, bruto, confianca, ambigua?, subtipo?, categoria?, intencoes? } (compostas ficam de fora, como nas outras contas).
 */
export function calibracao(todos) {
  const itens = todos.filter((i) => !composta(i) && Number.isFinite(i.confianca));
  const out = {};
  for (const f of FAIXAS_DE_CONFIANCA) {
    const na = itens.filter((i) => faixaDe(i.confianca) === f.id);
    const certos = na.filter((i) => i.bruto === (i.esperado === 'fora_escopo' ? 'conversa' : i.esperado)).length; // a intenção bruta; a ambiguidade é conduta, não rótulo
    out[f.id] = { conduta: f.conduta, total: na.length, acertos: certos, acerto: taxa(certos, na.length) };
  }
  return { semConfianca: todos.filter((i) => !composta(i) && !Number.isFinite(i.confianca)).length, faixas: out };
}

export const pct = (x) => (x === null || x === undefined ? '  -  ' : `${(x * 100).toFixed(1)}%`);
