// FASE E + AVISOS: integração das tarefas persistentes (src/core/tarefas) com o FILTRO DE AVISOS de verdade (src/core/avisos/fila.js).
// Peças reais: comandos do dono, orquestrador, fachada da B2, banco tarefas.db (WAL, pasta temporária), o filtro `ligar` (arquivo temporário, relógio falso) e os
// dois caminhos de aviso do cérebro (src/core/tarefas/avisosDoCerebro.js, o mesmo código de produção). Dublês: o executor dos passos, o medidor de recursos e a
// DM (dmThroughBot grava as chamadas). Sem rede, sem Discord, sem IA, um processo só.
//  ciclo completo; mesma novidade não repete; silêncio da noite; teto do dia; impedimento; reinício no meio; troca de modo no mesmo banco; canal de DM que falha.
// Execução: npm run test:tarefas-integracao   (node tests/test-tarefas-integracao.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { useIsolatedDatabaseDir, assertNotRealDatabaseDir } from './helpers/isolatedDatabaseDir.js';

const repoRoot = path.resolve(import.meta.dirname, '..');
const isolated = useIsolatedDatabaseDir('yui-tarefas-integracao-');
const tmp = isolated.dir;
Object.assign(process.env, {
  DATABASE_DIR: tmp, YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_FACHADA_LOG: path.join(tmp, 'fachada.jsonl'),
  YUI_OWNER_ID: '111111111111111111', LOG_LEVEL: 'error', YUI_ALERTS: 'false', YUI_FUSO: 'America/Cuiaba',
});
for (const k of ['YUI_TAREFAS', 'YUI_TAREFAS_ENTREGA', 'YUI_AVISOS_FILTRO', 'YUI_AVISOS_POR_DIA', 'YUI_SILENCIO', 'YUI_DB_OWNER_ROLE']) delete process.env[k];

const imp = (rel) => import(pathToFileURL(path.join(repoRoot, rel)).href);
const { config } = await imp('src/config/index.js');
assertNotRealDatabaseDir(path.resolve(config.database.dir));
const { fecharStoreDeTarefas, ESTADOS: E, NOME_DO_BANCO } = await imp('src/core/tarefas/store.js');
const { iniciarTarefas } = await imp('src/core/tarefas/servico.js');
const { criarAvisosDasTarefas } = await imp('src/core/tarefas/avisosDoCerebro.js');
const { criarFiltroDeAvisos } = await imp('src/core/avisos/fila.js');
const { observarAviso } = await imp('src/core/avisos/observar.js');

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (err) { failures.push(name); console.log(`  FALHA ${name}\n       ${String(err?.stack ?? err).slice(0, 700)}`); }
}
const section = (t) => console.log(`\n${t}`);
const DONO = '111111111111111111';
const FUSO = 'America/Cuiaba'; // UTC-4, sem horário de verão
const em = (iso) => Date.parse(`${iso}-04:00`);
const MIN = 60_000;
const mudo = { info() {}, warn() {}, error() {} };
const ENV_BASE = { ...process.env, YUI_TAREFAS: 'ativo', YUI_TAREFAS_ENTREGA: 'ativo', YUI_FUSO: FUSO };
const FILA_ARQ = path.join(tmp, 'avisos-fila.json');

let relogio = em('2026-11-26T12:00:00');
const agora = () => relogio;

/** Tudo montado: filtro real (ligar), DM falsa, serviço das tarefas com executor dublê. Cada cenário começa com banco e fila limpos. */
async function montar({ envTarefas = {}, envFiltro = {}, resposta = () => 'RTX 5070: R$ 4.000', inicio = '2026-11-26T12:00:00', dmFalha = false } = {}) {
  limpar();
  relogio = em(inicio);
  const execucoes = [];
  const dms = [];
  const estado = { dmFalha, resposta };
  const filtro = criarFiltroDeAvisos({ env: { YUI_AVISOS_FILTRO: 'ligar', YUI_FUSO: FUSO, ...envFiltro }, file: FILA_ARQ, now: agora, logger: mudo });
  const dmThroughBot = async (dono, texto, motivo) => {
    if (estado.dmFalha) throw Object.assign(new Error('bot fora'), { code: 'BOT_FORA' });
    dms.push({ dono, texto, motivo });
  };
  const { avisarTarefa, entregarTarefa } = criarAvisosDasTarefas({ avisos: filtro, dmThroughBot, observarAviso, env: { YUI_FUSO: FUSO, ...envFiltro }, agora });
  const iniciar = (extra = {}) => iniciarTarefas({
    env: { ...ENV_BASE, ...envTarefas, ...extra.env }, timer: false, agora, ehDono: (id) => id === DONO, avisar: avisarTarefa, entregar: entregarTarefa,
    medir: () => ({ ramLivreMB: 4000, cpuPct: 5 }),
    executar: extra.executar ?? (async (def) => { execucoes.push(def.id); return typeof estado.resposta === 'function' ? estado.resposta(def, execucoes.length) : estado.resposta; }),
  });
  const s = await iniciar();
  return { s, filtro, dms, execucoes, estado, iniciar, impedimentos: () => dms.filter((d) => /parou|falhou/.test(d.texto)), novidades: () => dms.filter((d) => /: novidade\n/.test(d.texto)) };
}
function limpar() {
  try { fecharStoreDeTarefas(); } catch { /* */ }
  for (const f of fs.readdirSync(tmp)) if (f.startsWith(NOME_DO_BANCO) || f.startsWith('avisos-fila')) fs.rmSync(path.join(tmp, f), { force: true });
}
const tipos = (x, tarefaId, prefixo = 'entrega.') => x.s.store.evidencias(tarefaId, 300).filter((e) => e.tipo.startsWith(prefixo)).map((e) => e.tipo).reverse();
/** O texto de TODOS os arquivos do banco (tarefas.db, -wal, -shm) numa string só. */
const bancoBruto = () => fs.readdirSync(tmp).filter((f) => f.startsWith(NOME_DO_BANCO)).map((f) => fs.readFileSync(path.join(tmp, f)).toString('latin1')).join('\n');
const filaBruta = () => (fs.existsSync(FILA_ARQ) ? fs.readFileSync(FILA_ARQ, 'utf8') : '');
/** Cria e aprova (pelos comandos do dono, como pela DM) "acompanha <assunto> a cada N min". */
async function acompanhar(x, assunto = 'o computador', cada = '30 min') {
  const r = await x.s.comandos.processar({ userId: DONO, texto: `acompanha ${assunto} a cada ${cada}`, ehDono: true });
  assert.equal(r.handled, true);
  const id = Number(/[Oo]bjetivo (\d+)/.exec(r.text)[1]);
  const a = await x.s.comandos.processar({ userId: DONO, texto: `aprova objetivo ${id}`, ehDono: true });
  assert.match(a.text, /aprovado/);
  return { objetivoId: id, tarefaId: x.s.store.tarefasDoObjetivo(id)[0].id, proposta: r.text };
}

section('Ciclo completo e novidade');
await test('1. acompanha + aprova + tique: executa, verifica, entrega por DM, só o hash no disco e volta a PRONTA em +30 min', async () => {
  const x = await montar();
  const { objetivoId, tarefaId, proposta } = await acompanhar(x);
  assert.match(proposta, /a cada 30 min/);
  assert.equal(x.s.store.obterTarefa(tarefaId).estado, E.PRONTA);
  const r = await x.s.tique();
  assert.equal(r.executadas, 1);
  assert.deepEqual(x.execucoes, ['computador']);
  assert.equal(x.dms.length, 1);
  assert.equal(x.dms[0].dono, DONO);
  assert.equal(x.dms[0].motivo, 'alerta');
  assert.equal(x.dms[0].texto, `Objetivo ${objetivoId} (computador): novidade\nRTX 5070: R$ 4.000`);
  const t = x.s.store.obterTarefa(tarefaId);
  assert.equal(t.estado, E.PRONTA);
  assert.equal(t.proxima_em, relogio + 30 * MIN);
  assert.deepEqual(tipos(x, tarefaId), ['entrega.enviada']);
  assert.ok(x.s.store.evidencias(tarefaId, 50).find((e) => e.tipo === 'entrega.enviada').hash, 'a evidência leva o hash');
  assert.ok(!bancoBruto().includes('RTX 5070'), 'o texto entregue não está no tarefas.db (nem no WAL)');
  assert.ok(!filaBruta().includes('RTX 5070'), 'nem na fila de avisos');
  assert.ok(objetivoId > 0);
  await x.s.parar();
});

await test('2. a mesma novidade não se repete (entrega.semnovidade, sem 2ª DM); resultado novo gera nova DM', async () => {
  const x = await montar();
  const { tarefaId } = await acompanhar(x);
  await x.s.tique();
  relogio += 31 * MIN;
  await x.s.tique();
  assert.equal(x.dms.length, 1);
  assert.deepEqual(tipos(x, tarefaId), ['entrega.enviada', 'entrega.semnovidade']);
  x.estado.resposta = 'RTX 5070: R$ 3.800';
  relogio += 31 * MIN;
  await x.s.tique();
  assert.equal(x.dms.length, 2);
  assert.match(x.dms[1].texto, /R\$ 3\.800/);
  assert.deepEqual(tipos(x, tarefaId), ['entrega.enviada', 'entrega.semnovidade', 'entrega.enviada']);
  assert.ok(!bancoBruto().includes('3.800'));
  await x.s.parar();
});

section('Silêncio da noite e teto do dia');
await test('3. às 23:30 a novidade fica "adiado" (entrega.adiada, nada na fila); na primeira rodada depois das 07:00 entrega', async () => {
  const x = await montar({ inicio: '2026-11-26T23:30:00', resposta: 'Disco C: 91% cheio' });
  const { tarefaId } = await acompanhar(x);
  await x.s.tique();
  assert.equal(x.dms.length, 0);
  assert.deepEqual(tipos(x, tarefaId), ['entrega.adiada']);
  assert.equal(x.s.store.obterTarefa(tarefaId).estado, E.PRONTA, 'a rodada continua verificada e agendada');
  assert.ok(!filaBruta().includes('Disco C'), 'a novidade nunca vai para a fila de avisos');
  relogio = em('2026-11-27T06:59:00');
  await x.s.tique();
  assert.equal(x.dms.length, 0, 'ainda no silêncio');
  assert.deepEqual(tipos(x, tarefaId), ['entrega.adiada', 'entrega.adiada']);
  // a rodada das 06:59 reagendou para 07:29: às 07:01 ainda não é a hora dela (nada roda), às 07:30 entrega
  relogio = em('2026-11-27T07:01:00');
  const antes = x.execucoes.length;
  await x.s.tique();
  assert.equal(x.execucoes.length, antes);
  assert.equal(x.dms.length, 0);
  relogio = em('2026-11-27T07:30:00');
  await x.s.tique();
  assert.equal(x.dms.length, 1);
  assert.match(x.dms[0].texto, /Disco C: 91% cheio/);
  assert.deepEqual(tipos(x, tarefaId), ['entrega.adiada', 'entrega.adiada', 'entrega.enviada']);
  assert.ok(!filaBruta().includes('Disco C'));
  await x.s.parar();
});

await test('4. teto do dia gasto: tarefa:achado fica "adiado"; tarefa:impedimento (importante) sai uma vez por assunto', async () => {
  const x = await montar({ envFiltro: { YUI_AVISOS_POR_DIA: '2' } });
  // gasta o teto com dois informativos de verdade
  assert.equal(x.filtro.filtrar({ chave: 'youtube', texto: 'v1' }).acao, 'enviar');
  assert.equal(x.filtro.filtrar({ chave: 'twitch', texto: 't1' }).acao, 'enviar');
  const { tarefaId } = await acompanhar(x);
  await x.s.tique();
  assert.equal(x.dms.length, 0, 'a novidade (informativa) espera');
  assert.deepEqual(tipos(x, tarefaId), ['entrega.adiada']);
  // dois impedimentos de objetos diferentes: o primeiro sai (acima do teto, 1x por assunto), o segundo é guardado pelo filtro
  const a = await acompanhar(x, 'a agenda');
  const b = await acompanhar(x, 'os lembretes');
  x.estado.resposta = () => ({ ok: false, code: 'ERRO' });
  for (let i = 0; i < 12 && x.impedimentos().length < 1; i += 1) { relogio += 31 * MIN; await x.s.tique(); }
  assert.equal(x.impedimentos().length, 1, 'o primeiro impedimento sai mesmo acima do teto');
  assert.equal(x.dms.filter((d) => /: novidade\n/.test(d.texto)).length, 0);
  for (let i = 0; i < 12; i += 1) { relogio += 31 * MIN; await x.s.tique(); }
  assert.equal(x.impedimentos().length, 1, 'o segundo assunto repetido não sai de novo no mesmo dia');
  assert.match(filaBruta(), /tarefa:impedimento/, 'o segundo impedimento ficou guardado na fila');
  assert.ok(a.objetivoId && b.objetivoId);
  await x.s.parar();
});

section('Impedimento');
await test('5. executor falha até o limite: um único aviso tarefa:impedimento, tarefa "falhou", nenhuma DM de novidade', async () => {
  const x = await montar({ resposta: () => ({ ok: false, code: 'ERRO' }) });
  const { tarefaId } = await acompanhar(x);
  let n = 0;
  while (x.s.store.obterTarefa(tarefaId).estado !== E.FALHOU && n < 10) { await x.s.tique(); relogio += 31 * MIN; n += 1; }
  const t = x.s.store.obterTarefa(tarefaId);
  assert.equal(t.estado, E.FALHOU);
  assert.match(t.motivo, /3 tentativas/);
  assert.equal(x.execucoes.length, 3, 'tentou 3 vezes (limite)');
  assert.equal(x.impedimentos().length, 1);
  assert.match(x.impedimentos()[0].texto, /^A tarefa \d+ \("Acompanhar computador"\) falhou: erro/);
  assert.equal(x.novidades().length, 0);
  assert.deepEqual(tipos(x, tarefaId), []);
  // parada de vez: novos tiques não repetem o aviso nem executam
  relogio += 24 * 60 * MIN;
  await x.s.tique();
  assert.equal(x.impedimentos().length, 1);
  assert.equal(x.execucoes.length, 3);
  await x.s.parar();
});

section('Reinício e troca de modo');
await test('6. reinício no meio da rodada: retoma do primeiro passo NÃO verificado, sem repetir o verificado', async () => {
  const x = await montar();
  const { objetivoId, tarefaIds } = (() => {
    const r = x.s.store.criarObjetivo({ titulo: 'dois passos', dono: DONO, escopo: ['computador', 'lembretes'], canal: 'discord', tipoCanal: 'dm', tarefas: [{ titulo: 'dois passos', passos: [{ toolId: 'computador', params: { parte: 'all' } }, { toolId: 'lembretes', params: {} }] }] });
    return r;
  })();
  const [tarefaId] = tarefaIds;
  assert.match((await x.s.comandos.processar({ userId: DONO, texto: `aprova objetivo ${objetivoId}`, ehDono: true })).text, /aprovado/);
  // o 2º passo "trava" (a Yui cai no meio da rodada): o 1º já está verificado e a tarefa fica EXECUTANDO
  const chamadas = [];
  await x.s.parar();
  const trava = new Promise(() => {});
  const a = await x.iniciar({ executar: async (def) => { chamadas.push(def.id); if (def.id === 'lembretes') await trava; return `ok ${def.id}`; } });
  const tiqueAberto = a.tique();
  for (let i = 0; i < 200 && !chamadas.includes('lembretes'); i += 1) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(chamadas, ['computador', 'lembretes']);
  assert.equal(a.store.obterTarefa(tarefaId).estado, E.EXECUTANDO);
  assert.deepEqual(a.store.passos(tarefaId).map((p) => p.estado), ['verificado', 'pendente']);
  fecharStoreDeTarefas(); // "queda": nada de parar() nem de terminar o tique
  void tiqueAberto;
  const depois = [];
  const b = await x.iniciar({ executar: async (def) => { depois.push(def.id); return `ok ${def.id}`; } });
  assert.equal(b.store.obterTarefa(tarefaId).estado, E.PRONTA, 'retomada sozinha na subida');
  assert.deepEqual(b.store.passos(tarefaId).map((p) => p.estado), ['verificado', 'pendente']);
  await b.tique();
  assert.deepEqual(depois, ['lembretes'], 'só o passo que faltava roda de novo');
  assert.equal(b.store.obterTarefa(tarefaId).estado, E.CONCLUIDA);
  // comportamento real: o texto da novidade só junta os passos rodados NESTA rodada (fica em memória); depois da retomada, só o passo que faltava
  assert.equal(x.dms.length, 1);
  assert.equal(x.dms[0].texto, `Objetivo ${objetivoId} (dois passos): novidade\nok lembretes`);
  // o tique da "vida anterior" nunca é solto: um processo que caiu não volta a escrever no banco
  await b.parar();
});

await test('7. mesmo banco: criado e aprovado em "observar" (só observa, 0 execuções); em "ativo" passa a executar, sem objetivo duplicado', async () => {
  const x = await montar({ envTarefas: { YUI_TAREFAS: 'observar' } });
  const { objetivoId, tarefaId, proposta } = await acompanhar(x);
  assert.match(proposta, /só anoto/);
  const r = await x.s.tique();
  assert.equal(r.modo, 'observar');
  assert.equal(r.executadas, 0);
  assert.equal(x.execucoes.length, 0);
  assert.equal(x.dms.length, 0);
  assert.equal(x.s.store.obterTarefa(tarefaId).estado, E.PRONTA);
  assert.ok(x.s.store.evidencias(tarefaId, 20).some((e) => e.tipo === 'observar'));
  await x.s.parar();
  const y = await x.iniciar({ env: { YUI_TAREFAS: 'ativo' } });
  const r2 = await y.tique();
  assert.equal(r2.modo, 'ativo');
  assert.equal(r2.executadas, 1);
  assert.deepEqual(x.execucoes, ['computador']);
  assert.equal(x.dms.length, 1);
  assert.equal(y.store.listarObjetivos({ dono: DONO }).length, 1, 'o objetivo do modo observar é o mesmo, sem duplicata');
  assert.equal(y.store.listarObjetivos({ dono: DONO })[0].id, objetivoId);
  await y.parar();
});

section('Canal de entrega falhando');
await test('8. DM que lança: entrega.falhou, tarefa não trava, próxima rodada tenta de novo e o hash só vale depois do envio', async () => {
  const x = await montar({ dmFalha: true });
  const { tarefaId } = await acompanhar(x);
  await x.s.tique();
  assert.equal(x.dms.length, 0);
  assert.deepEqual(tipos(x, tarefaId), ['entrega.falhou']);
  assert.equal(x.s.store.obterTarefa(tarefaId).estado, E.PRONTA);
  assert.equal(x.s.store.obterTarefa(tarefaId).proxima_em, relogio + 30 * MIN);
  assert.ok(x.s.store.evidencias(tarefaId, 20).filter((e) => e.tipo === 'entrega.falhou').every((e) => !e.hash), 'falha não deixa hash de entregue');
  const fila = filaBruta();
  assert.ok(!fila || JSON.parse(fila).uso.total === 0, 'o teto do dia não foi gasto por um envio que não saiu');
  relogio += 31 * MIN;
  await x.s.tique();
  assert.deepEqual(tipos(x, tarefaId), ['entrega.falhou', 'entrega.falhou'], 'continua tentando');
  x.estado.dmFalha = false;
  relogio += 31 * MIN;
  await x.s.tique();
  assert.equal(x.dms.length, 1);
  assert.deepEqual(tipos(x, tarefaId), ['entrega.falhou', 'entrega.falhou', 'entrega.enviada']);
  assert.ok(x.s.store.evidencias(tarefaId, 20).find((e) => e.tipo === 'entrega.enviada').hash);
  relogio += 31 * MIN;
  await x.s.tique();
  assert.equal(x.dms.length, 1);
  assert.equal(tipos(x, tarefaId).at(-1), 'entrega.semnovidade');
  await x.s.parar();
});

section('Acompanhamento que dura dias');
await test('9. de madrugada a novidade espera mesmo com o filtro de avisos só observando (como na produção)', async () => {
  const x = await montar({ inicio: '2026-11-26T23:30:00', envFiltro: { YUI_AVISOS_FILTRO: 'observar' } });
  const { tarefaId } = await acompanhar(x);
  await x.s.tique();
  assert.equal(x.dms.length, 0);
  assert.deepEqual(tipos(x, tarefaId), ['entrega.adiada']);
  relogio = em('2026-11-27T07:30:00');
  await x.s.tique();
  assert.equal(x.dms.length, 1);
  await x.s.parar();
});
await test('10. serviço fora por horas: avisa uma vez, pula a rodada, continua vivo e volta a entregar; nova queda avisa de novo', async () => {
  const fora = () => ({ ok: false, code: 'STEAM_FORA' });
  const x = await montar({ inicio: '2026-11-26T08:00:00', resposta: fora });
  const { tarefaId } = await acompanhar(x, 'o computador', '60 min');
  const quedas = () => x.dms.filter((d) => /serviço fora/.test(d.texto));
  for (let i = 0; i < 12; i += 1) { await x.s.tique(); relogio += 31 * MIN; }
  assert.equal(x.s.store.obterTarefa(tarefaId).estado, E.PRONTA, 'não morreu');
  assert.ok(tipos(x, tarefaId, 'rodada.').length >= 2, 'pulou mais de uma rodada');
  assert.equal(quedas().length, 1, 'um aviso só');
  x.estado.resposta = 'R$ 73,99';
  relogio += 61 * MIN;
  await x.s.tique();
  assert.equal(x.novidades().length, 1);
  assert.equal(tipos(x, tarefaId, 'rodada.').at(-1), 'rodada.concluida');
  x.estado.resposta = fora;
  for (let i = 0; i < 5; i += 1) { relogio += 61 * MIN; await x.s.tique(); }
  assert.equal(quedas().length, 2, 'a queda nova avisa de novo, uma vez');
  assert.equal(x.s.store.obterTarefa(tarefaId).estado, E.PRONTA);
  await x.s.parar();
});

limpar();
isolated.cleanup();
console.log(`\n${passed} ok, ${failures.length} falha(s)`);
if (failures.length) { for (const f of failures) console.log(`  - ${f}`); process.exit(1); }
process.exit(0);
