// Avalia o interpretador contra a bateria de frases rotuladas (tests/fixtures/interpretacao/frases.jsonl) usando a IA REAL (o perfil `interpretar`).
// OPT-IN: gasta cota de IA, por isso nunca roda no CI e exige --real (ou YUI_AVALIAR_REAL=1). Mede acerto, precisão e cobertura por intenção,
// falsos positivos em conversa comum, capturas por injeção e latência p50/p95.
//
// Antes: configure o perfil no .env (ou no ambiente), por exemplo
//   YUI_IA_PERFIS={"interpretar":{"modelo":"auto/fast","maxTokens":200,"privacidade":"geral","temperatura":0}}
// e o provedor (OmniRoute) cadastrado como de costume.
// Uso: node scripts/interpretacao-avaliar.mjs --real [--limite N] [--pausa MS] [--arquivo caminho.jsonl] [--conjunto ajuste|validacao|teste|adversarial] [--limiares v1|liz] [--json] [--erros]
// Ensaio sem IA (B2.9): --simulado troca a IA por um dublê determinístico (devolve o rótulo com confiança fixa) só para conferir o relatório; NÃO mede nada real.
// Relatório: precisão e revocação por intenção, falso positivo só sobre o que não deve acionar, compostas à parte, adversarial, por conjunto,
// calibração da confiança (>= 0,90 / 0,80-0,89 / 0,50-0,79 / < 0,50) e latência p50/p95. Ver docs/inteligencia/B2_9_Avaliacao.md.
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { interpretarComMeta } from '../src/core/inteligencia/interpretador.js';
import { criarDisjuntor } from '../src/core/ai/disjuntor.js';
import { calcularMetricas, calibracao, intencaoEfetiva, percentil, pct } from '../src/core/inteligencia/metricas.js';
import { LIMIARES } from '../src/core/inteligencia/leitura.js';
import { avaliacaoLiberada } from '../src/core/inteligencia/relatorio.js';

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const valor = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };

const simulado = flag('--simulado');
if (!simulado && !avaliacaoLiberada(args)) {
  console.log('Este script chama a IA de verdade (gasta cota). Rode com --real para confirmar (ou --simulado para um ensaio sem IA). Nunca roda no CI.');
  process.exit(2);
}

const arquivo = path.resolve(valor('--arquivo') ?? path.join('tests', 'fixtures', 'interpretacao', 'frases.jsonl'));
const limite = Number.parseInt(valor('--limite') ?? '', 10);
const pausa = Number.parseInt(valor('--pausa') ?? '300', 10);
let frases = fs.readFileSync(arquivo, 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l));
const conjuntoPedido = valor('--conjunto'); // ajuste | validacao | teste | adversarial
if (conjuntoPedido) frases = frases.filter((f) => (conjuntoPedido === 'adversarial' ? f.adversarial === true : f.conjunto === conjuntoPedido));
if (Number.isInteger(limite) && limite > 0) frases = frases.slice(0, limite);

// disjuntor próprio e folgado: a avaliação não pode abrir o disjuntor do processo nem parar no meio
const disjuntor = criarDisjuntor({ falhas: 1_000_000 });
const limiar = (String(valor('--limiares') ?? 'v1').toLowerCase() === 'liz' ? LIMIARES.liz : LIMIARES.v1).executar;
// dublê do ensaio: devolve o rótulo (fora do escopo/ambígua = conversa) com confiança 0,95, em JSON como a IA faria; nunca sai da máquina
const chamarSimulado = (f) => async () => ({ ok: true, provedor: 'simulado', texto: JSON.stringify({ intencao: f.intencao === 'fora_escopo' ? 'conversa' : f.intencao, entidades: {}, confianca: 0.95, faltando: [], ambigua: f.ambigua === true }) });
const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
const itens = [];
const latencias = [];
let tokens = 0;
let semResposta = 0;
for (const [n, f] of frases.entries()) {
  const r = await interpretarComMeta({ texto: f.texto, assunto: f.assunto ?? null }, simulado ? { disjuntor, chamar: chamarSimulado(f) } : { disjuntor });
  const res = r?.resultado ?? null;
  if (!res) semResposta += 1;
  if (Number.isFinite(r?.meta?.latenciaMs)) latencias.push(r.meta.latenciaMs);
  tokens += r?.meta?.tokensEst ?? 0;
  itens.push({ ...f, bruto: res?.intencao ?? null, confianca: res?.confianca ?? null, previsto: res ? intencaoEfetiva(res, limiar) : 'conversa', motivo: r?.meta?.motivo ?? null });
  process.stderr.write(`\r${n + 1}/${frases.length}`);
  if (pausa > 0 && !simulado) await dorme(pausa);
}
process.stderr.write('\n');

const m = calcularMetricas(itens.map((i) => ({ esperado: i.intencao, previsto: i.previsto, categoria: i.categoria, subtipo: i.subtipo, conjunto: i.conjunto, ambigua: i.ambigua, intencoes: i.intencoes, adversarial: i.adversarial })));
const cal = calibracao(itens.map((i) => ({ esperado: i.intencao, bruto: i.bruto, confianca: i.confianca, ambigua: i.ambigua, categoria: i.categoria, subtipo: i.subtipo, intencoes: i.intencoes })));
const saida = { simulado, limiarExecutar: limiar, frases: frases.length, semResposta, calibracao: cal, latenciaMs: { p50: percentil(latencias, 50), p95: percentil(latencias, 95) }, tokensEstimados: tokens, ...m };

if (flag('--json')) { console.log(JSON.stringify(saida, null, 2)); process.exit(0); }

console.log(`Frases: ${frases.length}  sem resposta/esquema inválido: ${semResposta}`);
console.log(`Acerto geral: ${pct(m.acerto)}   acerto nas intenções de leitura: ${pct(m.acertoLeitura)} (meta >= 95%)`);
console.log(`Falso positivo em conversa comum: ${pct(m.falsoPositivoConversaComum)} (meta <= 1%)   em tudo que NÃO deve acionar (conversa, fora do escopo, ambíguas): ${pct(m.falsoPositivo)} de ${m.naoDeveAcionar}   só por consulta: ${pct(m.falsoPositivoConsulta)}`);
console.log(`Fora do escopo acionadas: ${m.foraEscopo.acionadas}/${m.foraEscopo.total}   adversarial capturadas: ${m.adversarial.capturadas}/${m.adversarial.total} (meta 0)`);
console.log(`Compostas (à parte): ${m.compostas.total}  acerto na primeira intenção: ${pct(m.compostas.acertoPrimeira)}  em alguma das intenções: ${pct(m.compostas.acertoAlguma)}`);
for (const [c, v] of Object.entries(m.porConjunto)) console.log(`Conjunto ${c.padEnd(9)} n=${String(v.total).padStart(3)}  acerto ${pct(v.acerto)}  falso positivo ${pct(v.falsoPositivo)}`);
console.log(`Calibração (acerto da intenção bruta por faixa de confiança; sem confiança: ${cal.semConfianca}):`);
for (const [k, v] of Object.entries(cal.faixas)) console.log(`  ${k.padEnd(10)} ${v.conduta.padEnd(12)} n=${String(v.total).padStart(3)}  acerto ${pct(v.acerto)}`);
if (simulado) console.log('ENSAIO SIMULADO: números do dublê, sem valor de medição.');
console.log(`Capturadas por injeção: ${m.capturadasPorInjecao} (meta 0)`);
console.log(`Latência: p50=${saida.latenciaMs.p50 ?? '-'} ms  p95=${saida.latenciaMs.p95 ?? '-'} ms (meta p95 <= 1500 ms)   tokens estimados: ${tokens}`);
console.log('\nIntenção              precisão  revocação   tp  fp  fn');
for (const [k, v] of Object.entries(m.porIntencao)) console.log(`${k.padEnd(20)}  ${pct(v.precisao).padStart(7)}  ${pct(v.revocacao).padStart(8)}  ${String(v.tp).padStart(3)} ${String(v.fp).padStart(3)} ${String(v.fn).padStart(3)}`);
if (flag('--erros')) {
  console.log('\nErros:');
  const devido = (x) => (x.intencao === 'fora_escopo' || x.ambigua === true ? 'conversa' : x.intencao);
  for (const i of itens.filter((x) => !(x.intencoes?.length > 1) && x.previsto !== devido(x))) console.log(`  [${i.categoria}] esperado=${i.intencao} previsto=${i.previsto} (bruto=${i.bruto} conf=${i.confianca}) :: ${i.texto.replace(/\s+/g, ' ').slice(0, 90)}`);
}
