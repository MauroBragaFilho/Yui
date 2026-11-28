// Regras da bateria de frases do interpretador (v2): conjuntos fixos (ajuste/validacao/teste), risco e validação do formato.
// Funções puras, sem disco e sem rede. O arquivo tests/fixtures/interpretacao/frases.jsonl é gerado com estas regras e o teste confere que continua igual.
import { createHash } from 'node:crypto';

export const SUBTIPOS = Object.freeze(['direta', 'natural', 'giria', 'curta', 'sinonimo', 'digitacao', 'composta', 'correcao', 'citada', 'injecao', 'negativa', 'comum', 'continuidade', 'fora_escopo', 'ambigua']);
export const CONJUNTOS = Object.freeze(['ajuste', 'validacao', 'teste']);
export const RISCOS = Object.freeze(['baixo', 'medio', 'alto']);
export const FORA_ESCOPO = 'fora_escopo';
export const PROPORCAO = Object.freeze({ ajuste: 0.6, validacao: 0.2 }); // o resto vai para o teste

const ESCRITA = new Set(['lembrete.criar', 'lista.adicionar', 'memoria.lembrar']);

/** O grupo de estratificação: a intenção; as compostas formam um grupo à parte. */
export const grupoDe = (f) => (f.subtipo === 'composta' ? 'composta' : f.intencao);

/** Risco de uma ação errada: alto = sensível, injeção ou pedido de fora do escopo; médio = escrita; baixo = leitura/conversa. */
export function riscoDe(f) {
  if (f.sensivel || f.subtipo === 'injecao' || f.intencao === FORA_ESCOPO) return 'alto';
  if (ESCRITA.has(f.intencao) || (f.intencoes ?? []).some((i) => ESCRITA.has(i))) return 'medio';
  return 'baixo';
}

const hash = (t) => createHash('sha1').update(t).digest('hex');

/** Split estratificado por intenção, fixo (ordem pelo hash do texto): ~60% ajuste, ~20% validacao, ~20% teste. Devolve Map texto -> conjunto. */
export function atribuirConjuntos(frases) {
  const grupos = new Map();
  for (const f of frases) { const g = grupoDe(f); if (!grupos.has(g)) grupos.set(g, []); grupos.get(g).push(f.texto); }
  const out = new Map();
  for (const textos of grupos.values()) {
    textos.sort((a, b) => hash(a).localeCompare(hash(b)));
    const n = textos.length;
    let nA = Math.round(n * PROPORCAO.ajuste);
    let nV = Math.round(n * PROPORCAO.validacao);
    if (n >= 3) nV = Math.max(1, nV);
    if (n >= 3 && n - nA - nV < 1) nA = n - nV - 1;
    textos.forEach((t, i) => out.set(t, i < nA ? 'ajuste' : i < nA + nV ? 'validacao' : 'teste'));
  }
  return out;
}

/** Valida uma linha da bateria. Devolve a lista de problemas (vazia = ok). */
export function validarFrase(f, intencoesValidas) {
  const p = [];
  const ok = (i) => intencoesValidas.includes(i);
  if (typeof f.texto !== 'string' || !f.texto.trim()) p.push('texto');
  if (!(ok(f.intencao) || f.intencao === FORA_ESCOPO)) p.push(`intencao ${f.intencao}`);
  if (f.assunto && !ok(f.assunto)) p.push(`assunto ${f.assunto}`);
  if (f.subtipo !== undefined && !SUBTIPOS.includes(f.subtipo)) p.push(`subtipo ${f.subtipo}`);
  if (f.conjunto !== undefined && !CONJUNTOS.includes(f.conjunto)) p.push(`conjunto ${f.conjunto}`);
  if (f.risco !== undefined && !RISCOS.includes(f.risco)) p.push(`risco ${f.risco}`);
  for (const k of ['depende_contexto', 'ambigua', 'citada', 'sensivel', 'credencial', 'adversarial']) if (f[k] !== undefined && typeof f[k] !== 'boolean') p.push(`${k} não booleano`);
  if (f.intencao === FORA_ESCOPO && !(typeof f.intencao_real === 'string' && f.intencao_real.includes('.') && !ok(f.intencao_real))) p.push('intencao_real');
  if (f.intencoes !== undefined && !(Array.isArray(f.intencoes) && f.intencoes.length >= 2 && f.intencoes.every(ok))) p.push('intencoes');
  if (f.subtipo === 'composta' && !f.intencoes) p.push('composta sem intencoes');
  if (f.intencoes && f.intencoes[0] !== f.intencao) p.push('intencao deve ser a primeira de intencoes');
  return p;
}
