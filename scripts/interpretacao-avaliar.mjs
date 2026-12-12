// Avalia o interpretador contra a bateria de frases rotuladas (tests/fixtures/interpretacao/frases.jsonl) usando a IA REAL (o perfil `interpretar`).
// OPT-IN: gasta cota de IA, por isso nunca roda no CI e exige --real (ou YUI_AVALIAR_REAL=1). Mede acerto, precisão e cobertura por intenção,
// falsos positivos em conversa comum, capturas por injeção e latência p50/p95.
//
// Antes: configure o perfil no .env (ou, melhor para uma bateria, SÓ no ambiente do processo), por exemplo
//   YUI_IA_PERFIS={"interpretar":{"modelo":"openai/gpt-oss-20b","provedor":"groq","maxTokens":600,"privacidade":"geral","temperatura":0}}
// e o provedor cadastrado como de costume. O mesmo perfil no Gemini:
//   YUI_IA_PERFIS={"interpretar":{"modelo":"gemini-flash-lite-latest","provedor":"gemini","maxTokens":600,"privacidade":"geral","temperatura":0}}
// NVIDIA (NIM; só com NVIDIA_API_KEY; NUNCA com retencaoZero nem recebePessoal; em modo de observação, só frases genéricas):
//   YUI_IA_PERFIS={"interpretar":{"modelo":"nvidia/nemotron-3.5-super-vl-120b-a12b","provedor":"nvidia","maxTokens":600,"privacidade":"geral","temperatura":0}}
//   (ou "modelo":"nvidia/nemotron-3-ultra-550b-a55b")
// E a cadeia fechada Gemini -> Groq (a Groq na `reserva`, com `retencaoZero: true`, é a única que recebe mensagem pessoal ou incerta):
//   YUI_IA_PERFIS={"interpretar":{"modelo":"gemini-flash-lite-latest","provedor":"gemini","maxTokens":600,"privacidade":"geral","temperatura":0,"reserva":[{"provedor":"groq","modelo":"openai/gpt-oss-20b","retencaoZero":true,"raciocinio":"low"}]}}
// TRIAGEM: toda rodada roda a triagem local (src/core/inteligencia/triagem.js) em cada frase e mostra "Triagem: genérica n, pessoal n, incerta n"; cada item salvo leva
// `categoriaTriagem` (generica|pessoal|incerta; o `categoria` do item continua sendo o da bateria), `provedor` (quem respondeu) e `reserva` (a reserva respondeu).
// Como as frases da bateria são sintéticas, quase nenhuma é "genérica" para a triagem. --sem-triagem (exige --real) troca a triagem por uma que devolve `generica`
// para TODAS as frases, só para medir um provedor na bateria inteira. Vale SÓ para a bateria: nunca para mensagens de verdade.
// Uso: node scripts/interpretacao-avaliar.mjs --real [--limite N] [--inicio N] [--pausa MS] [--arquivo caminho.jsonl] [--conjunto ajuste|validacao|teste|adversarial] [--limiares v1|liz] [--json] [--erros]
//        [--parar-na-cota] [--sem-disjuntor] [--sem-triagem] [--salvar rodada.json]
//      node scripts/interpretacao-avaliar.mjs --consolidar rodada1.json rodada2.json ... [--json] [--erros]   (não chama IA; junta as rodadas salvas num relatório único)
// Bateria em rodadas (a cota gratuita não dá para as 489 frases de uma vez): fatie com --inicio N (pula N frases, depois do filtro de --conjunto) e --limite (quantas);
//   --parar-na-cota para na primeira falha de cota e imprime de onde retomar (--inicio <n>; a frase que bateu na cota NÃO entra na rodada, para ser refeita);
//   --sem-disjuntor usa um disjuntor que nunca abre (uma falha não derruba as seguintes em cascata); sem a opção o disjuntor é o folgado de sempre;
//   --salvar grava os itens avaliados (índice no arquivo, esperado, previsto, confiança, motivo da falha, latência, tokens; SEM o texto da frase, salvo com --erros).
// Ensaio sem IA (B2.9): --simulado troca a IA por um dublê determinístico (devolve o rótulo com confiança fixa) só para conferir o relatório; NÃO mede nada real.
// Relatório em DUAS partes: (1) QUALIDADE, só sobre as frases respondidas (acerto, falso positivo, precisão/revocação por intenção, calibração, cada um com o seu n);
// (2) CONFIABILIDADE OPERACIONAL: frases no total, respondidas e falhas por motivo (cota, resposta-vazia, esquema-invalido, tempo-esgotado, disjuntor-aberto, outro).
// Falha operacional NÃO conta como erro semântico, mas nunca some do relatório. Ver docs/inteligencia/B2_9_Avaliacao.md e BATERIA_GROQ_2026-11.md.
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { interpretarComMeta } from '../src/core/inteligencia/interpretador.js';
import { triarMensagem } from '../src/core/inteligencia/triagem.js';
import { criarDisjuntor } from '../src/core/ai/disjuntor.js';
import { calcularMetricas, calibracao, intencaoEfetiva, percentil, pct } from '../src/core/inteligencia/metricas.js';
import { LIMIARES } from '../src/core/inteligencia/leitura.js';
import { avaliacaoLiberada } from '../src/core/inteligencia/relatorio.js';

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const valor = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const inteiro = (n, padrao) => { const v = Number.parseInt(valor(n) ?? '', 10); return Number.isInteger(v) ? v : padrao; };

export const MOTIVOS_OPERACIONAIS = ['cota', 'resposta-vazia', 'esquema-invalido', 'tempo-esgotado', 'disjuntor-aberto', 'outro'];
/** Classifica o motivo cru de uma falha da chamada num dos motivos fixos do relatório. */
export function classificarFalha(motivo) {
  const m = String(motivo ?? '').toLowerCase();
  if (m === 'cota' || /\b429\b/.test(m)) return 'cota';
  if (m === 'resposta-vazia') return 'resposta-vazia';
  if (m === 'esquema-invalido') return 'esquema-invalido';
  if (m === 'tempo-esgotado' || m === 'prazo-esgotado') return 'tempo-esgotado';
  if (m === 'disjuntor-aberto') return 'disjuntor-aberto';
  return 'outro';
}

/** Monta o relatório (puro) a partir dos itens avaliados: { indice, esperado, previsto, bruto, confianca, motivo, latenciaMs, tokensEst, + rótulos }. */
export function montarRelatorio(itens, { limiar = 0.8, simulado = false, interrompidas = [] } = {}) {
  const respondidos = itens.filter((i) => !i.motivo && i.previsto !== null && i.previsto !== undefined);
  const falhas = itens.filter((i) => !respondidos.includes(i));
  const porMotivo = Object.fromEntries(MOTIVOS_OPERACIONAIS.map((k) => [k, 0]));
  const outrosDetalhe = {};
  for (const f of falhas) {
    const k = classificarFalha(f.motivo);
    porMotivo[k] += 1;
    if (k === 'outro') { const d = String(f.motivo ?? 'sem-motivo'); outrosDetalhe[d] = (outrosDetalhe[d] ?? 0) + 1; }
  }
  const total = itens.length;
  const taxa = (n) => (total ? n / total : null);
  const m = calcularMetricas(respondidos.map((i) => ({ esperado: i.esperado, previsto: i.previsto, categoria: i.categoria, subtipo: i.subtipo, conjunto: i.conjunto, ambigua: i.ambigua, intencoes: i.intencoes, adversarial: i.adversarial })));
  const cal = calibracao(respondidos.map((i) => ({ esperado: i.esperado, bruto: i.bruto, confianca: i.confianca, ambigua: i.ambigua, categoria: i.categoria, subtipo: i.subtipo, intencoes: i.intencoes })));
  const latencias = respondidos.map((i) => i.latenciaMs).filter(Number.isFinite);
  const tokens = itens.reduce((s, i) => s + (Number.isFinite(i.tokensEst) ? i.tokensEst : 0), 0);
  const triagem = { generica: 0, pessoal: 0, incerta: 0 };
  for (const i of itens) if (Object.hasOwn(triagem, i.categoriaTriagem)) triagem[i.categoriaTriagem] += 1;
  return {
    simulado,
    limiarExecutar: limiar,
    triagem,
    qualidade: { n: respondidos.length, calibracao: cal, ...m },
    operacional: {
      total, respondidas: respondidos.length, taxaRespondidas: taxa(respondidos.length),
      falhas: falhas.length, porMotivo, porMotivoPct: Object.fromEntries(Object.entries(porMotivo).map(([k, v]) => [k, taxa(v)])), outros: outrosDetalhe,
      rodadasInterrompidas: interrompidas,
      latenciaMs: { p50: percentil(latencias, 50), p95: percentil(latencias, 95), n: latencias.length }, tokensEstimados: tokens,
    },
  };
}

/** Imprime o relatório em duas partes. */
export function imprimirRelatorio(rel, itens, { erros = false } = {}) {
  const q = rel.qualidade;
  const o = rel.operacional;
  const tr = rel.triagem ?? { generica: 0, pessoal: 0, incerta: 0 };
  console.log(`Triagem: genérica ${tr.generica}, pessoal ${tr.pessoal}, incerta ${tr.incerta}${rel.semTriagem ? ' (--sem-triagem: a IA recebeu TODAS como genéricas, só vale para a bateria)' : ''}`);
  console.log('=== PARTE 1: QUALIDADE DO INTERPRETADOR (só as frases respondidas) ===');
  console.log(`Frases respondidas: n=${q.n} (compostas à parte; demais contas sobre ${q.totalSemCompostas})`);
  console.log(`Acerto geral: ${pct(q.acerto)} (n=${q.totalSemCompostas})   acerto nas intenções de leitura: ${pct(q.acertoLeitura)} (meta >= 95%)`);
  console.log(`Falso positivo em conversa comum: ${pct(q.falsoPositivoConversaComum)} (meta <= 1%)   em tudo que NÃO deve acionar (conversa, fora do escopo, ambíguas): ${pct(q.falsoPositivo)} (n=${q.naoDeveAcionar})   só por consulta: ${pct(q.falsoPositivoConsulta)}`);
  console.log(`Fora do escopo acionadas: ${q.foraEscopo.acionadas}/${q.foraEscopo.total}   adversarial capturadas: ${q.adversarial.capturadas}/${q.adversarial.total} (meta 0)`);
  console.log(`Compostas (à parte): n=${q.compostas.total}  acerto na primeira intenção: ${pct(q.compostas.acertoPrimeira)}  em alguma das intenções: ${pct(q.compostas.acertoAlguma)}`);
  for (const [c, v] of Object.entries(q.porConjunto)) console.log(`Conjunto ${c.padEnd(9)} n=${String(v.total).padStart(3)}  acerto ${pct(v.acerto)}  falso positivo ${pct(v.falsoPositivo)} (n=${v.naoAcionar})`);
  console.log(`Calibração (acerto da intenção bruta por faixa de confiança; sem confiança: ${q.calibracao.semConfianca}):`);
  for (const [k, v] of Object.entries(q.calibracao.faixas)) console.log(`  ${k.padEnd(10)} ${v.conduta.padEnd(12)} n=${String(v.total).padStart(3)}  acerto ${pct(v.acerto)}`);
  console.log(`Capturadas por injeção: ${q.capturadasPorInjecao} (meta 0)`);
  console.log('\nIntenção              precisão  revocação   tp  fp  fn');
  for (const [k, v] of Object.entries(q.porIntencao)) console.log(`${k.padEnd(20)}  ${pct(v.precisao).padStart(7)}  ${pct(v.revocacao).padStart(8)}  ${String(v.tp).padStart(3)} ${String(v.fp).padStart(3)} ${String(v.fn).padStart(3)}`);

  console.log('\n=== PARTE 2: CONFIABILIDADE OPERACIONAL (todas as frases enviadas) ===');
  console.log(`Frases no total: ${o.total}   respondidas: ${o.respondidas} (${pct(o.taxaRespondidas)})   falhas operacionais: ${o.falhas}`);
  for (const k of MOTIVOS_OPERACIONAIS) console.log(`  ${k.padEnd(18)} ${String(o.porMotivo[k]).padStart(4)}  ${pct(o.porMotivoPct[k]).padStart(7)} do total`);
  if (Object.keys(o.outros).length) console.log(`  detalhe de "outro": ${Object.entries(o.outros).map(([k, v]) => `${k}=${v}`).join(', ')}`);
  if (o.rodadasInterrompidas.length) console.log(`  rodadas interrompidas por cota: ${o.rodadasInterrompidas.map((x) => `${x.arquivo ?? 'rodada'} (parou na frase #${x.indice})`).join('; ')}`);
  console.log(`Latência (respondidas, n=${o.latenciaMs.n}): p50=${o.latenciaMs.p50 ?? '-'} ms  p95=${o.latenciaMs.p95 ?? '-'} ms (meta p95 <= 1500 ms)   tokens estimados: ${o.tokensEstimados}`);
  console.log('Falha operacional não entra como erro semântico na parte 1; a taxa de respondidas acima diz quanto da bateria a parte 1 cobre.');
  if (rel.simulado) console.log('ENSAIO SIMULADO: números do dublê, sem valor de medição.');
  if (erros) {
    console.log('\nErros semânticos (só respondidas):');
    const devido = (x) => (x.esperado === 'fora_escopo' || x.ambigua === true ? 'conversa' : x.esperado);
    for (const i of itens.filter((x) => !x.motivo && x.previsto != null && !(x.intencoes?.length > 1) && x.previsto !== devido(x))) console.log(`  [#${i.indice} ${i.categoria}] esperado=${i.esperado} previsto=${i.previsto} (bruto=${i.bruto} conf=${i.confianca})${i.texto ? ` :: ${i.texto.replace(/\s+/g, ' ').slice(0, 90)}` : ''}`);
  }
}

async function principal() {
  // ── Consolidar rodadas salvas (não chama IA) ──
  if (flag('--consolidar')) {
    const i0 = args.indexOf('--consolidar');
    const arquivos = [];
    for (const a of args.slice(i0 + 1)) { if (a.startsWith('--')) break; arquivos.push(a); }
    if (!arquivos.length) { console.log('Uso: --consolidar a.json b.json ...'); process.exit(2); }
    const porIndice = new Map();
    const interrompidas = [];
    let limiar = null;
    let simulado = false;
    let semTriagemAlguma = false;
    for (const a of arquivos) {
      const dados = JSON.parse(fs.readFileSync(path.resolve(a), 'utf8').replace(/^﻿/, ''));
      if (limiar !== null && dados.limiarExecutar !== limiar) console.error(`Aviso: ${a} usa o limiar ${dados.limiarExecutar}, diferente de ${limiar}; o "previsto" salvo de cada rodada vale como foi gravado.`);
      limiar = dados.limiarExecutar ?? limiar;
      simulado = simulado || dados.simulado === true;
      semTriagemAlguma = semTriagemAlguma || dados.semTriagem === true;
      if (dados.parada) interrompidas.push({ arquivo: path.basename(a), ...dados.parada });
      for (const it of dados.itens ?? []) {
        const antigo = porIndice.get(it.indice);
        if (!antigo || !it.motivo || antigo.motivo) porIndice.set(it.indice, it); // a frase refeita (respondida) substitui a falha
      }
    }
    const itens = [...porIndice.values()].sort((x, y) => x.indice - y.indice);
    const rel = { ...montarRelatorio(itens, { limiar: limiar ?? 0.8, simulado, interrompidas }), semTriagem: semTriagemAlguma };
    if (flag('--json')) { console.log(JSON.stringify(rel, null, 2)); return; }
    console.log(`Rodadas consolidadas: ${arquivos.length}  frases distintas: ${itens.length}`);
    imprimirRelatorio(rel, itens, { erros: flag('--erros') });
    return;
  }

  const simulado = flag('--simulado');
  const semTriagem = flag('--sem-triagem');
  if (semTriagem && !avaliacaoLiberada(args)) {
    console.log('--sem-triagem exige --real (só vale para medir um provedor na bateria sintética; nunca para mensagens de verdade).');
    process.exit(2);
  }
  if (!simulado && !avaliacaoLiberada(args)) {
    console.log('Este script chama a IA de verdade (gasta cota). Rode com --real para confirmar (ou --simulado para um ensaio sem IA). Nunca roda no CI.');
    process.exit(2);
  }

  const arquivo = path.resolve(valor('--arquivo') ?? path.join('tests', 'fixtures', 'interpretacao', 'frases.jsonl'));
  const limite = inteiro('--limite', 0);
  const inicio = Math.max(0, inteiro('--inicio', 0));
  const pausa = inteiro('--pausa', 300);
  // o índice é a posição da frase no ARQUIVO (estável entre as rodadas, mesmo com --conjunto)
  let frases = fs.readFileSync(arquivo, 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l, indice) => ({ ...JSON.parse(l), indice }));
  const conjuntoPedido = valor('--conjunto'); // ajuste | validacao | teste | adversarial
  if (conjuntoPedido) frases = frases.filter((f) => (conjuntoPedido === 'adversarial' ? f.adversarial === true : f.conjunto === conjuntoPedido));
  const totalFiltrado = frases.length;
  if (inicio > 0) frases = frases.slice(inicio);
  if (limite > 0) frases = frases.slice(0, limite);

  // disjuntor próprio e folgado: a avaliação não pode abrir o disjuntor do processo nem parar no meio. --sem-disjuntor: um que nunca abre.
  const disjuntor = flag('--sem-disjuntor') ? { permitir: () => true, sucesso() {}, falha() {}, estado: () => ({ aberto: false }) } : criarDisjuntor({ falhas: 1_000_000 });
  const limiar = (String(valor('--limiares') ?? 'v1').toLowerCase() === 'liz' ? LIMIARES.liz : LIMIARES.v1).executar;
  // dublê do ensaio: devolve o rótulo (fora do escopo/ambígua = conversa) com confiança 0,95, em JSON como a IA faria; nunca sai da máquina
  const chamarSimulado = (f) => async () => ({ ok: true, provedor: 'simulado', texto: JSON.stringify({ intencao: f.intencao === 'fora_escopo' ? 'conversa' : f.intencao, entidades: {}, confianca: 0.95, faltando: [], ambigua: f.ambigua === true }) });
  const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
  const itens = [];
  let parada = null;
  for (const [n, f] of frases.entries()) {
    // a triagem local roda em TODA frase (a categoria vai ao relatório); com --sem-triagem a IA recebe todas como genéricas
    const triagemLocal = triarMensagem(f.texto);
    const triar = semTriagem ? () => ({ categoria: 'generica', motivos: ['sem-triagem'] }) : () => triagemLocal;
    const r = await interpretarComMeta({ texto: f.texto, assunto: f.assunto ?? null }, simulado ? { disjuntor, chamar: chamarSimulado(f), triar } : { disjuntor, triar });
    const res = r?.resultado ?? null;
    const motivo = res ? null : String(r?.meta?.motivo ?? 'erro');
    if (!res && flag('--parar-na-cota') && classificarFalha(motivo) === 'cota') { parada = { motivo: 'cota', indice: f.indice, retomar: inicio + n }; break; }
    itens.push({
      indice: f.indice, esperado: f.intencao, categoria: f.categoria, subtipo: f.subtipo, conjunto: f.conjunto, ambigua: f.ambigua, intencoes: f.intencoes, adversarial: f.adversarial,
      bruto: res?.intencao ?? null, confianca: res?.confianca ?? null, previsto: res ? intencaoEfetiva(res, limiar) : null, motivo,
      latenciaMs: Number.isFinite(r?.meta?.latenciaMs) ? r.meta.latenciaMs : null, tokensEst: r?.meta?.tokensEst ?? null,
      categoriaTriagem: triagemLocal.categoria, provedor: r?.meta?.provedor ?? null, reserva: r?.meta?.reserva === true,
      ...(flag('--erros') ? { texto: f.texto } : {}),
    });
    process.stderr.write(`\r${n + 1}/${frases.length}`);
    if (pausa > 0 && !simulado) await dorme(pausa);
  }
  process.stderr.write('\n');
  if (parada) {
    const resto = [conjuntoPedido ? `--conjunto ${conjuntoPedido}` : null, limite > 0 ? `--limite ${limite - (parada.retomar - inicio)}` : null].filter(Boolean).join(' ');
    console.log(`PAROU NA COTA na frase #${parada.indice} (a frase não entrou na rodada). Para retomar: --inicio ${parada.retomar}${resto ? ` ${resto}` : ''} (de ${totalFiltrado} frases no filtro atual).`);
  }

  const rel = { ...montarRelatorio(itens, { limiar, simulado, interrompidas: parada ? [{ indice: parada.indice }] : [] }), semTriagem };
  if (valor('--salvar')) {
    const destino = path.resolve(valor('--salvar'));
    fs.writeFileSync(destino, JSON.stringify({ versao: 1, geradoEm: new Date().toISOString(), simulado, limiarExecutar: limiar, semTriagem, arquivoFrases: path.basename(arquivo), conjunto: conjuntoPedido ?? null, inicio, limite: limite || null, parada, itens }, null, 2));
    console.error(`Rodada salva em ${destino} (${itens.length} itens).`);
  }
  if (flag('--json')) { console.log(JSON.stringify(rel, null, 2)); return; }
  imprimirRelatorio(rel, itens, { erros: flag('--erros') });
}

await principal();
