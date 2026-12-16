// FASE E: tarefas persistentes (src/core/tarefas). Sem rede, sem Discord, sem IA: banco tarefas.db de verdade (node:sqlite, WAL) numa pasta temporária,
// fachada da B2 de verdade com um registro de teste, executor e medidor de recursos dublês, relógio falso.
//  estados e transições; retomada após "queda" (fecha e reabre o banco); prioridade e dependência; ausência do dono: classes 1-2 executam, 3+ param;
//  limite de recursos pausa (RAM, CPU, cota de IA); bloqueio de permissão nunca contornado; off = nada roda; comandos do dono.
// Execução: npm run test:tarefas   (node tests/test-tarefas.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const repoRoot = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-tarefas-'));
Object.assign(process.env, {
  DATABASE_DIR: path.join(tmp, 'db'), YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_FACHADA_LOG: path.join(tmp, 'fachada.jsonl'),
  YUI_OWNER_ID: '111111111111111111', LOG_LEVEL: 'error', YUI_ALERTS: 'false',
});
delete process.env.YUI_TAREFAS;
delete process.env.YUI_DB_OWNER_ROLE;
fs.mkdirSync(path.join(tmp, 'db'), { recursive: true });

const imp = (rel) => import(pathToFileURL(path.join(repoRoot, rel)).href);
const { abrirStoreDeTarefas, fecharStoreDeTarefas, ESTADOS: E, ErroDeTransicao, NOME_DO_BANCO } = await imp('src/core/tarefas/store.js');
const { criarOrquestrador, prioridade, urgencia, textoDaEntrega, ENTREGA_MAX_CARACTERES } = await imp('src/core/tarefas/orquestrador.js');
const { criarComandos, reconhecerComando, escolherPasso, jogoDoPedido } = await imp('src/core/tarefas/comandos.js');
const { iniciarTarefas, executorDeLeitura } = await imp('src/core/tarefas/servico.js');
const { precoNaSteam, escolherJogo } = await imp('src/core/tarefas/precoNaSteam.js');
const { criarFerramentasDePlano } = await imp('src/core/planos/ferramentas.js');
const { modoTarefas, limitesDeTarefas } = await imp('src/core/tarefas/modo.js');
const { criarFachada } = await imp('src/core/orquestracao/fachada.js');
const { criarRegistro, registroPadrao } = await imp('src/core/runtime/registro.js');
const { ferr } = await imp('src/core/runtime/ferramentas/_ajuda.js');
const { isWalFile, databaseOwnerStats } = await imp('src/database/db.js');
const { databaseOwner } = await imp('src/database/owners.js');

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (err) { failures.push(name); console.log(`  FALHA ${name}\n       ${String(err?.stack ?? err).slice(0, 600)}`); }
}
const section = (t) => console.log(`\n${t}`);
const DONO = '111111111111111111';
const OUTRO = '222222222222222222';

// registro de teste: classes 1, 2, 3 e uma "usa IA"
const T = { origem: 'planos', central: true, canais: ['discord', 'panel'] };
function registroDeTeste() {
  const r = criarRegistro();
  r.registrar(ferr({ ...T, id: 't.ler', desc: 'lê algo', risco: 1 }));
  r.registrar(ferr({ ...T, id: 't.ler2', desc: 'lê outra coisa', risco: 1, params: 'q:string!/20' }));
  r.registrar(ferr({ ...T, id: 't.anotar', desc: 'anota (classe 2)', risco: 2, op: 'create', rev: 'r' }));
  r.registrar(ferr({ ...T, id: 't.apagar', desc: 'apaga (classe 3)', risco: 3, op: 'delete', rev: 'c' }));
  r.registrar(ferr({ ...T, id: 't.ia', desc: 'resume com IA', risco: 1, origem: 'agent' }));
  return r;
}

let relogio = Date.parse('2026-11-28T12:00:00Z');
const agora = () => relogio;
let recursos = { ramLivreMB: 2000, cpuPct: 10 };

/** Ambiente montado: store, fachada real com gravador em memória, executor dublê. */
async function montar({ modo = 'ativo', ehDono = (id) => id === DONO, execucoes = [], falhar = {}, env: extra = {}, entregar = null } = {}) {
  const env = { ...process.env, YUI_TAREFAS: modo, ...extra };
  const store = await abrirStoreDeTarefas({ agora });
  const registro = registroDeTeste();
  const linhas = [];
  const executar = async (def, params) => {
    execucoes.push(def.id);
    if (falhar[def.id]) return falhar[def.id];
    return `resultado de ${def.id}`;
  };
  const fachada = criarFachada({ env, registro, executar, execucaoLiberada: true, agora, gravar: async (l) => { linhas.push(l); } });
  const avisos = [];
  const orq = criarOrquestrador({ store, fachada, registro, env, agora, ehDono, avisar: async (d, t) => { avisos.push(t); }, ...(entregar ? { entregar } : {}), medir: () => recursos });
  return { env, store, registro, orq, linhas, avisos, execucoes, comandos: criarComandos({ store, registro }) };
}
function objetivo(store, { passos = [{ toolId: 't.ler' }], escopo = null, dono = DONO, tarefas = null, aprovar = true, ...resto } = {}) {
  const r = store.criarObjetivo({ titulo: 'teste', dono, escopo: escopo ?? [...new Set((tarefas ?? [{ passos }]).flatMap((t) => t.passos.map((p) => p.toolId)))], tarefas: tarefas ?? [{ titulo: 'teste', passos }], ...resto });
  if (aprovar) criarComandos({ store, registro: registroDeTeste() }).acao(dono, { tipo: 'aprovar', alvo: 'objetivo', id: r.objetivoId }, 'discord');
  return r;
}
function limparBanco() {
  fecharStoreDeTarefas();
  for (const f of fs.readdirSync(path.join(tmp, 'db'))) if (f.startsWith(NOME_DO_BANCO)) fs.rmSync(path.join(tmp, 'db', f), { force: true });
}

section('Chave e banco');
await test('padrão: off; valores desconhecidos = off; limites padrão do doc 02 §7', () => {
  assert.equal(modoTarefas({}), 'off');
  assert.equal(modoTarefas({ YUI_TAREFAS: 'sim' }), 'off');
  assert.equal(modoTarefas({ YUI_TAREFAS: ' Ativo ' }), 'ativo');
  const l = limitesDeTarefas({});
  assert.deepEqual({ ...l }, { ramLivreMinMB: 400, cpuMaxPct: 85, cotaIaDia: 200, simultaneas: 1, custoNuvem: 0 });
  assert.equal(limitesDeTarefas({ YUI_TAREFAS_SIMULTANEAS: '9' }).simultaneas, 1, 'fora da faixa = padrão');
});
await test('off: iniciarTarefas não abre o banco nem liga nada', async () => {
  const r = await iniciarTarefas({ env: { YUI_TAREFAS: 'off' }, timer: false });
  assert.equal(r, null);
  assert.equal(fs.existsSync(path.join(tmp, 'db', 'tarefas.db')), false);
});
await test('o banco é do cérebro e nasce no motor nativo (WAL)', async () => {
  assert.equal(databaseOwner('tarefas'), 'cerebro');
  await abrirStoreDeTarefas({ agora });
  assert.equal(isWalFile(path.join(tmp, 'db', 'tarefas.db')), true);
  limparBanco();
});

section('Estados');
await test('transições válidas passam; proibidas lançam; terminal não sai', async () => {
  const { store } = await montar();
  const { tarefaIds: [id] } = objetivo(store, { aprovar: false });
  assert.equal(store.obterTarefa(id).estado, E.AGUARDANDO_APROVACAO);
  assert.throws(() => store.mudarEstado(id, E.EXECUTANDO), ErroDeTransicao);
  store.mudarEstado(id, E.PRONTA);
  store.mudarEstado(id, E.PAUSADA, { motivo: 'dono' });
  assert.equal(store.obterTarefa(id).motivo, 'dono');
  store.mudarEstado(id, E.CANCELADA);
  assert.throws(() => store.mudarEstado(id, E.PRONTA), ErroDeTransicao);
  assert.throws(() => store.mudarEstado(id, 'inventado'), ErroDeTransicao);
  const reg = store.evidencias(id).filter((e) => e.tipo === 'estado');
  assert.ok(reg.length >= 3, 'cada mudança deixa registro (RF-14)');
  limparBanco();
});
await test('objetivo não aprovado não roda; aprovado roda, verifica e conclui', async () => {
  const x = await montar();
  const { objetivoId, tarefaIds: [id] } = objetivo(x.store, { aprovar: false, passos: [{ toolId: 't.ler' }, { toolId: 't.anotar' }] });
  await x.orq.tique();
  assert.equal(x.execucoes.length, 0);
  x.comandos.acao(DONO, { tipo: 'aprovar', alvo: 'objetivo', id: objetivoId }, 'discord');
  const r = await x.orq.tique();
  assert.equal(r.executadas, 1);
  assert.deepEqual(x.execucoes, ['t.ler', 't.anotar']);
  assert.equal(x.store.obterTarefa(id).estado, E.CONCLUIDA);
  assert.equal(x.store.obterObjetivo(objetivoId).estado, 'concluido');
  const ev = x.store.evidencias(id).filter((e) => e.tipo === 'passo.verificado');
  assert.equal(ev.length, 2);
  assert.ok(ev.every((e) => /^[0-9a-f]{16}$/.test(e.hash) && !e.resumo.includes('resultado de')), 'evidência = resumo + hash, sem o texto bruto');
  assert.ok(x.linhas.every((l) => l.ponto === 'tarefas' && l.executou === true), 'cada passo passou pela fachada');
  limparBanco();
});
await test('verificação (RF-12): resultado que diz falhou não conta; erro tenta de novo até 3 vezes e então falha com diagnóstico', async () => {
  const x = await montar({ falhar: { 't.ler': { ok: false, code: 'ECONNREFUSED' } } });
  const { tarefaIds: [id] } = objetivo(x.store);
  await x.orq.tique();
  let t = x.store.obterTarefa(id);
  assert.equal(t.estado, E.PRONTA);
  assert.match(t.motivo, /^servico_fora/);
  assert.ok(t.proxima_em > relogio, 'espera antes de tentar de novo');
  await x.orq.tique();
  assert.equal(x.execucoes.length, 1, 'antes da hora não tenta');
  for (let i = 0; i < 3; i += 1) { relogio += 3 * 3_600_000; await x.orq.tique(); }
  t = x.store.obterTarefa(id);
  assert.equal(t.estado, E.FALHOU);
  assert.match(t.motivo, /servico_fora/);
  assert.equal(x.execucoes.length, 3);
  assert.ok(x.avisos.some((a) => /falhou/.test(a)), 'o dono é avisado');
  limparBanco();
});

section('Retomada após queda');
await test('fecha e reabre o banco: continua do último passo verificado', async () => {
  const x = await montar();
  const { tarefaIds: [id] } = objetivo(x.store, { passos: [{ toolId: 't.ler' }, { toolId: 't.ler2', params: { q: 'abc' } }, { toolId: 't.anotar' }] });
  // simula a queda no meio: passo 1 verificado, tarefa "executando"
  x.store.mudarEstado(id, E.EXECUTANDO);
  x.store.marcarPasso(id, 1, 'verificado');
  fecharStoreDeTarefas(); // "queda"
  const y = await montar();
  assert.equal(y.store.obterTarefa(id).estado, E.EXECUTANDO, 'o estado sobreviveu à queda');
  assert.equal(y.orq.retomar(), 1);
  assert.equal(y.store.obterTarefa(id).estado, E.PRONTA);
  await y.orq.tique();
  assert.deepEqual(y.execucoes, ['t.ler2', 't.anotar'], 'não refaz o passo verificado');
  assert.equal(y.store.obterTarefa(id).estado, E.CONCLUIDA);
  limparBanco();
});
await test('serviço completo: iniciarTarefas retoma sozinho na subida', async () => {
  const x = await montar();
  const { tarefaIds: [id] } = objetivo(x.store);
  x.store.mudarEstado(id, E.EXECUTANDO);
  fecharStoreDeTarefas();
  const s = await iniciarTarefas({ env: { ...process.env, YUI_TAREFAS: 'ativo' }, timer: false, agora, medir: () => recursos, executar: async () => 'ok' });
  assert.equal(s.store.obterTarefa(id).estado, E.PRONTA);
  await s.parar();
  limparBanco();
});

await test('revisão: parar() espera o tique em andamento antes de fechar o banco', async () => {
  let soltar; const preso = new Promise((r) => { soltar = r; });
  const s = await iniciarTarefas({ env: { ...process.env, YUI_TAREFAS: 'ativo' }, timer: false, agora, medir: () => recursos, executar: async () => 'ok' });
  let fim = false;
  s.orquestrador.tique = async () => { await preso; fim = true; };
  s.tique();
  const p = s.parar();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(fim, false);
  soltar(); await p;
  assert.equal(fim, true, 'parar só resolve depois do tique');
  limparBanco();
});
await test('revisão: sem ehDono, o padrão não eleva a dono', () => {
  assert.match(fs.readFileSync(new URL('../src/core/tarefas/orquestrador.js', import.meta.url), 'utf8'), /ehDono = \(\) => false/);
  assert.match(fs.readFileSync(new URL('../src/core/tarefas/servico.js', import.meta.url), 'utf8'), /ehDono = \(\) => false/);
});

section('Prioridade e dependência');
await test('fórmula do doc 02 §6', () => {
  const h = 3_600_000;
  assert.equal(urgencia(null, 0), 0);
  assert.equal(urgencia(10 * 24 * h, 0), 1);
  assert.equal(urgencia(3 * 24 * h, 0), 2);
  assert.equal(urgencia(5 * h, 0), 3);
  assert.equal(urgencia(-5, 0), 3, 'vencido = urgente');
  assert.equal(prioridade({ prazo: 5 * h, importancia: 2, dependentes: 5, penalidade: 2 }, 0), 9 + 4 + 3 - 2);
  assert.equal(prioridade({}, 0), 2, 'sem prazo, importância padrão 1');
});
await test('a mais prioritária roda primeiro; 1 por vez; empate pela chegada', async () => {
  const x = await montar();
  const a = objetivo(x.store, { passos: [{ toolId: 't.ler' }] }).tarefaIds[0];
  const b = objetivo(x.store, { passos: [{ toolId: 't.ler2', params: { q: 'b' } }], prazo: relogio + 3_600_000 }).tarefaIds[0];
  const c = objetivo(x.store, { passos: [{ toolId: 't.anotar' }] }).tarefaIds[0];
  assert.deepEqual(x.orq.fila().map((f) => f.id), [b, a, c]);
  await x.orq.tique();
  assert.equal(x.store.obterTarefa(b).estado, E.CONCLUIDA);
  assert.equal(x.store.obterTarefa(a).estado, E.PRONTA, 'só uma por tique (YUI_TAREFAS_SIMULTANEAS=1)');
  await x.orq.tique();
  assert.equal(x.store.obterTarefa(a).estado, E.CONCLUIDA);
  limparBanco();
});
await test('dependência pendente não entra na fila; ao concluir, libera; dependência cancelada bloqueia', async () => {
  const x = await montar();
  const { tarefaIds: [t1, t2] } = objetivo(x.store, { tarefas: [{ titulo: 'base', passos: [{ toolId: 't.ler' }] }, { titulo: 'depois', passos: [{ toolId: 't.anotar' }], dependeDe: [0] }] });
  assert.deepEqual(x.orq.fila().map((f) => f.id), [t1], 'a dependente não está na fila');
  assert.ok(x.orq.fila()[0].prioridade >= 3, 'quem desbloqueia outras ganha pontos');
  await x.orq.tique();
  assert.equal(x.store.obterTarefa(t1).estado, E.CONCLUIDA);
  await x.orq.tique();
  assert.equal(x.store.obterTarefa(t2).estado, E.CONCLUIDA);
  const { tarefaIds: [u1, u2] } = objetivo(x.store, { tarefas: [{ titulo: 'base', passos: [{ toolId: 't.ler' }] }, { titulo: 'depois', passos: [{ toolId: 't.ler' }], dependeDe: [0] }] });
  x.comandos.acao(DONO, { tipo: 'cancelar', alvo: 'tarefa', id: u1 });
  await x.orq.tique();
  assert.equal(x.store.obterTarefa(u2).estado, E.BLOQUEADA);
  assert.match(x.store.obterTarefa(u2).motivo, /^dado_ausente/);
  limparBanco();
});

section('Ausência do dono e permissões');
await test('classes 1 e 2 executam; classe 3 para, pede decisão e não executa', async () => {
  const x = await montar();
  const { tarefaIds: [id] } = objetivo(x.store, { passos: [{ toolId: 't.ler' }, { toolId: 't.anotar' }, { toolId: 't.apagar' }] });
  await x.orq.tique();
  assert.deepEqual(x.execucoes, ['t.ler', 't.anotar']);
  const t = x.store.obterTarefa(id);
  assert.equal(t.estado, E.BLOQUEADA);
  assert.match(t.motivo, /^decisao_do_dono/);
  assert.ok(x.avisos.some((a) => /sua decisão/.test(a)));
  await x.orq.tique();
  assert.deepEqual(x.execucoes, ['t.ler', 't.anotar'], 'continua parada');
  assert.equal(x.comandos.acao(DONO, { tipo: 'retomar', alvo: 'tarefa', id }).ok, false, 'retomar não pula a confirmação');
  limparBanco();
});
await test('ferramenta fora do escopo aprovado: bloqueio de permissão, sem executar', async () => {
  const x = await montar();
  const { tarefaIds: [id] } = objetivo(x.store, { passos: [{ toolId: 't.ler' }, { toolId: 't.anotar' }], escopo: ['t.ler'] });
  await x.orq.tique();
  assert.deepEqual(x.execucoes, ['t.ler']);
  assert.match(x.store.obterTarefa(id).motivo, /^permissao/);
  limparBanco();
});
await test('Security nega (não é o dono): bloqueio de permissão nunca contornado nem tentado de novo', async () => {
  const x = await montar({ ehDono: () => false });
  const { tarefaIds: [id] } = objetivo(x.store, { dono: OUTRO });
  await x.orq.tique();
  assert.equal(x.execucoes.length, 0);
  const t = x.store.obterTarefa(id);
  assert.equal(t.estado, E.BLOQUEADA);
  assert.match(t.motivo, /^permissao/);
  assert.equal(x.linhas[0].decisao, 'deny', 'a negativa veio da fachada');
  relogio += 48 * 3_600_000;
  await x.orq.tique();
  assert.equal(x.execucoes.length, 0);
  assert.equal(x.store.obterTarefa(id).estado, E.BLOQUEADA);
  assert.equal(x.comandos.acao(OUTRO, { tipo: 'retomar', alvo: 'tarefa', id }).ok, false, 'nem o comando retoma um bloqueio de permissão');
  limparBanco();
});
await test('parâmetro inválido: dado ausente (bloqueada, sem executar)', async () => {
  const x = await montar();
  const { tarefaIds: [id] } = objetivo(x.store, { passos: [{ toolId: 't.ler2', params: {} }] });
  await x.orq.tique();
  assert.equal(x.execucoes.length, 0);
  assert.match(x.store.obterTarefa(id).motivo, /^dado_ausente/);
  limparBanco();
});

section('Recursos');
await test('RAM livre baixa pausa as tarefas de fundo; volta sozinha quando normaliza', async () => {
  const x = await montar();
  const { tarefaIds: [id] } = objetivo(x.store);
  recursos = { ramLivreMB: 300, cpuPct: 10 };
  const r = await x.orq.tique();
  assert.match(r.pausadoPorRecurso, /RAM/);
  assert.equal(x.store.obterTarefa(id).estado, E.PAUSADA);
  assert.equal(x.execucoes.length, 0);
  recursos = { ramLivreMB: 2000, cpuPct: 10 };
  await x.orq.tique();
  assert.equal(x.store.obterTarefa(id).estado, E.CONCLUIDA);
  limparBanco();
});
await test('CPU alta adia; pausa do dono não é desfeita pela volta dos recursos', async () => {
  const x = await montar();
  const { tarefaIds: [a] } = objetivo(x.store);
  const { tarefaIds: [b] } = objetivo(x.store);
  x.comandos.acao(DONO, { tipo: 'pausar', alvo: 'tarefa', id: b });
  recursos = { ramLivreMB: 2000, cpuPct: 95 };
  await x.orq.tique();
  assert.equal(x.store.obterTarefa(a).estado, E.PAUSADA);
  recursos = { ramLivreMB: 2000, cpuPct: 10 };
  await x.orq.tique();
  await x.orq.tique();
  assert.equal(x.store.obterTarefa(a).estado, E.CONCLUIDA);
  assert.equal(x.store.obterTarefa(b).estado, E.PAUSADA);
  limparBanco();
});
await test('cota diária de IA de fundo: gasta por passo com IA e pausa ao esgotar', async () => {
  const x = await montar({ env: { YUI_TAREFAS_COTA_IA_DIA: '2' } });
  const { tarefaIds: [id] } = objetivo(x.store, { passos: [{ toolId: 't.ia' }, { toolId: 't.ia' }, { toolId: 't.ia' }] });
  await x.orq.tique();
  assert.equal(x.execucoes.length, 2);
  assert.equal(x.store.obterTarefa(id).estado, E.PAUSADA);
  assert.match(x.store.obterTarefa(id).motivo, /cota/);
  relogio += 24 * 3_600_000; // dia seguinte
  await x.orq.tique();
  assert.equal(x.store.obterTarefa(id).estado, E.CONCLUIDA);
  limparBanco();
});

section('Modos');
await test('off: o tique não faz nada', async () => {
  const x = await montar({ modo: 'off' });
  const { tarefaIds: [id] } = objetivo(x.store);
  assert.deepEqual(await x.orq.tique(), { rodou: false, modo: 'off' });
  assert.equal(x.execucoes.length, 0);
  assert.equal(x.store.obterTarefa(id).estado, E.PRONTA);
  limparBanco();
});
await test('observar: decide pela fachada em sombra, registra e não executa nem muda estado', async () => {
  const x = await montar({ modo: 'observar' });
  const { tarefaIds: [id] } = objetivo(x.store);
  const r = await x.orq.tique();
  assert.equal(r.observadas, 1);
  assert.equal(x.execucoes.length, 0);
  assert.equal(x.store.obterTarefa(id).estado, E.PRONTA);
  assert.equal(x.linhas[0].modo, 'sombra');
  assert.ok(x.store.evidencias(id).some((e) => e.tipo === 'observar'));
  limparBanco();
});
await test('recorrente: conclui a rodada e volta a ficar pronta no intervalo', async () => {
  const x = await montar();
  const { tarefaIds: [id] } = objetivo(x.store, { tarefas: [{ titulo: 'olho', passos: [{ toolId: 't.ler' }], intervaloMs: 3_600_000 }] });
  await x.orq.tique();
  assert.equal(x.store.obterTarefa(id).estado, E.PRONTA);
  await x.orq.tique();
  assert.equal(x.execucoes.length, 1, 'antes do intervalo não roda');
  relogio += 3_600_001;
  await x.orq.tique();
  assert.equal(x.execucoes.length, 2);
  limparBanco();
});

section('Comandos do dono');
await test('reconhecimento', () => {
  assert.deepEqual(reconhecerComando('acompanha a biblioteca a cada 2 horas'), { tipo: 'criar', assunto: 'biblioteca', intervaloMs: 7_200_000 });
  assert.equal(reconhecerComando('fica de olho no preço da RTX 5060').tipo, 'criar');
  assert.equal(reconhecerComando('acompanha x a cada 1 min').intervaloMs, 30 * 60_000, 'mínimo de 30 min');
  assert.deepEqual(reconhecerComando('Pausa o objetivo 3'), { tipo: 'pausar', alvo: 'objetivo', id: 3 });
  assert.deepEqual(reconhecerComando('evidências da tarefa 7'), { tipo: 'evidencias', alvo: 'tarefa', id: 7 });
  assert.equal(reconhecerComando('aprova tarefa 2'), null);
  assert.equal(reconhecerComando('qual o clima hoje?'), null);
});
await test('criar (escopo mostrado), aprovar, listar, evidências, pausar e cancelar; terceiro nunca', async () => {
  const store = await abrirStoreDeTarefas({ agora });
  const c = criarComandos({ store, registro: registroPadrao() });
  assert.deepEqual(await c.processar({ userId: OUTRO, texto: 'acompanha a biblioteca', ehDono: false }), { handled: false });
  const r = await c.processar({ userId: DONO, texto: 'acompanha a biblioteca', ehDono: true });
  assert.match(r.text, /biblioteca_recentes/);
  const id = Number(r.text.match(/Objetivo (\d+)/)[1]);
  assert.equal(store.obterObjetivo(id).estado, 'aguardando_aprovacao');
  assert.match((await c.processar({ userId: DONO, texto: `aprova objetivo ${id}`, ehDono: true })).text, /aprovado/);
  assert.match((await c.processar({ userId: DONO, texto: 'meus objetivos', ehDono: true })).text, new RegExp(`#${id}`));
  assert.match((await c.processar({ userId: DONO, texto: `evidencias do objetivo ${id}`, ehDono: true })).text, /objetivo/);
  assert.match((await c.processar({ userId: DONO, texto: `pausa objetivo ${id}`, ehDono: true })).text, /pausado/);
  assert.match((await c.processar({ userId: DONO, texto: `cancela objetivo ${id}`, ehDono: true })).text, /cancelado/);
  const p = await c.processar({ userId: DONO, texto: 'fica de olho no preço da placa', ehDono: true, canal: 'panel' });
  assert.match(p.text, /só pela DM/, 'pesquisa só se aprova pela DM');
  // revisão: objetivo de pesquisa criado na DM não se aprova pelo painel/app
  const q = await c.processar({ userId: DONO, texto: 'fica de olho no preço da placa', ehDono: true, canal: 'discord' });
  const qid = Number(q.text.match(/Objetivo (\d+)/)[1]);
  assert.match((await c.processar({ userId: DONO, texto: `aprova objetivo ${qid}`, ehDono: true, canal: 'panel' })).text, /só vale pela DM/);
  assert.match((await c.processar({ userId: DONO, texto: `aprova objetivo ${qid}`, ehDono: true, canal: 'android' })).text, /só vale pela DM/);
  assert.equal(store.obterObjetivo(qid).estado, 'aguardando_aprovacao', 'continua aguardando');
  assert.equal(c.acao(DONO, { tipo: 'aprovar', alvo: 'objetivo', id: qid }).ok, false, 'sem canal não aprova');
  assert.match((await c.processar({ userId: DONO, texto: `aprova objetivo ${qid}`, ehDono: true, canal: 'discord' })).text, /aprovado/);
  c.acao(DONO, { tipo: 'cancelar', alvo: 'objetivo', id: qid });
  assert.equal(c.vistaDoPainel(DONO).length, 2);
  assert.equal(c.acao(OUTRO, { tipo: 'cancelar', alvo: 'objetivo', id }).ok, false, 'objetivo de outra pessoa não é achado');
  limparBanco();
});

section('Entrega autônoma (YUI_TAREFAS_ENTREGA)');
const HORA = 3_600_000;
const recorrente = (store) => objetivo(store, { tarefas: [{ titulo: 'preço', passos: [{ toolId: 't.ler' }], intervaloMs: 6 * HORA }] });
await test('chave desligada (padrão): nada é enviado numa rodada com sucesso', async () => {
  const x = await montar({ falhar: { 't.ler': 'RTX 5070: R$ 4.000' } });
  const { tarefaIds: [id] } = recorrente(x.store);
  await x.orq.tique();
  assert.equal(x.avisos.length, 0);
  assert.equal(x.store.evidencias(id).filter((e) => e.tipo.startsWith('entrega.')).length, 0);
  limparBanco();
});
await test('ligada: primeira rodada envia; mesmo hash não envia; hash novo envia; cabeçalho e só hash no disco', async () => {
  const dados = { 't.ler': 'RTX 5070: R$ 4.000' };
  const enviados = [];
  const x = await montar({ falhar: dados, env: { YUI_TAREFAS_ENTREGA: 'ativo' }, entregar: async (d, t, e) => { enviados.push({ d, t, e }); return 'enviado'; } });
  const { objetivoId, tarefaIds: [id] } = recorrente(x.store);
  await x.orq.tique();
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].d, DONO);
  assert.equal(enviados[0].e.chave, 'tarefa:achado');
  assert.equal(enviados[0].t, `Objetivo ${objetivoId} (teste): novidade\nRTX 5070: R$ 4.000`);
  relogio += 7 * HORA; await x.orq.tique();
  assert.equal(enviados.length, 1, 'mesmo resultado: sem novidade');
  dados['t.ler'] = 'RTX 5070: R$ 3.800';
  relogio += 7 * HORA; await x.orq.tique();
  assert.equal(enviados.length, 2);
  assert.match(enviados[1].t, /R\$ 3\.800/);
  relogio += 7 * HORA; await x.orq.tique();
  assert.equal(enviados.length, 2);
  const tipos = x.store.evidencias(id, 200).filter((e) => e.tipo.startsWith('entrega.')).map((e) => e.tipo).reverse();
  assert.deepEqual(tipos, ['entrega.enviada', 'entrega.semnovidade', 'entrega.enviada', 'entrega.semnovidade']);
  const tudo = JSON.stringify(x.store.evidencias(id, 500));
  assert.ok(!tudo.includes('RTX') && !tudo.includes('3.800'), 'o texto bruto não vai para as evidências');
  const texto = await x.comandos.processar({ userId: DONO, texto: `evidências do objetivo ${objetivoId}`, ehDono: true });
  assert.match(texto.text, /novidade enviada/);
  assert.match(texto.text, /sem novidade/);
  assert.ok(!texto.text.includes('RTX'));
  for (const f of fs.readdirSync(tmp, { recursive: true })) {
    const p = path.join(tmp, f);
    if (fs.statSync(p).isFile() && !/tarefas\.db/.test(p)) assert.ok(!fs.readFileSync(p, 'utf8').includes('R$ 3.800'), `texto bruto em ${f}`);
  }
  limparBanco();
});
await test('adiado (silêncio/teto) não conta como entregue: a próxima rodada tenta de novo; erro de envio também', async () => {
  const respostas = ['adiado', 'erro', 'enviado'];
  const enviados = [];
  const x = await montar({ falhar: { 't.ler': 'mesmo texto' }, env: { YUI_TAREFAS_ENTREGA: 'ativo' }, entregar: async (d, t) => { const r = respostas.shift(); if (r === 'erro') throw new Error('bot fora'); if (r === 'enviado') enviados.push(t); return r; } });
  const { tarefaIds: [id] } = recorrente(x.store);
  for (let i = 0; i < 4; i += 1) { await x.orq.tique(); relogio += 7 * HORA; }
  assert.equal(enviados.length, 1);
  assert.deepEqual(x.store.evidencias(id, 200).filter((e) => e.tipo.startsWith('entrega.')).map((e) => e.tipo).reverse(), ['entrega.adiada', 'entrega.falhou', 'entrega.enviada', 'entrega.semnovidade']);
  assert.equal(x.store.obterTarefa(id).estado, E.PRONTA, 'a rodada continua verificada');
  limparBanco();
});
await test('sem entregar injetado, usa o avisar com a chave tarefa:achado; impedimento mantém o texto de sempre e a chave tarefa:impedimento', async () => {
  const chaves = [];
  const x = await montar({ falhar: { 't.ler': 'olá' }, env: { YUI_TAREFAS_ENTREGA: 'ativo' } });
  const orq = criarOrquestrador({ store: x.store, fachada: criarFachada({ env: x.env, registro: x.registro, executar: async () => 'olá', execucaoLiberada: true, agora, gravar: async () => {} }), registro: x.registro, env: x.env, agora, ehDono: (id) => id === DONO, avisar: async (d, t, e) => { chaves.push([e.chave, t]); }, medir: () => recursos });
  const { objetivoId } = recorrente(x.store);
  await orq.tique();
  assert.equal(chaves.length, 1);
  assert.equal(chaves[0][0], 'tarefa:achado');
  assert.match(chaves[0][1], new RegExp(`^Objetivo ${objetivoId} `));
  limparBanco();
  const y = await montar({ falhar: { 't.apagar': 'x' } });
  objetivo(y.store, { passos: [{ toolId: 't.apagar' }] });
  await y.orq.tique();
  assert.match(y.avisos[0], /^A tarefa \d+ \("teste"\) parou: decisao do dono \(passo 1 é classe 3\)\. Ela precisa da sua decisão; nada foi feito\.$/);
  limparBanco();
});
await test('textoDaEntrega: corta em ~1500 caracteres com reticências e tira "Acompanhar" do título', () => {
  const t = textoDaEntrega({ id: 7, titulo: 'Acompanhar o preço da RTX 5070' }, 'a'.repeat(5000));
  const [cab, corpo] = t.split('\n');
  assert.equal(cab, 'Objetivo 7 (o preço da RTX 5070): novidade');
  assert.equal(corpo.length, ENTREGA_MAX_CARACTERES);
  assert.ok(corpo.endsWith('…'));
  assert.equal(textoDaEntrega({ id: 1, titulo: 'x' }, 'curto'), 'Objetivo 1 (x): novidade\ncurto');
});

section('Preço de jogo na Steam');
const JOGOS = [{ id: 1, type: 'app', name: 'Hades II' }, { id: 2, type: 'app', name: 'Hades' }, { id: 3, type: 'app', name: 'Hades Original Soundtrack' }, { id: 4, type: 'bundle', name: 'Hades 1 + 2' }];
/** Loja falsa: devolve a busca e a ficha; `pedidos` guarda os endereços. Nenhuma rede. */
function lojaFalsa({ itens = JOGOS, ficha = {}, ok = true } = {}) {
  const pedidos = [];
  const buscar = async (url) => {
    pedidos.push(String(url));
    const u = new URL(url);
    const corpo = u.pathname === '/api/storesearch/' ? { items: itens } : { [u.searchParams.get('appids')]: { success: true, data: ficha } };
    return { ok, json: async () => corpo };
  };
  return { buscar, pedidos };
}
await test('o pedido: precisa dizer "jogo" ou "na Steam"; o resto continua sendo pesquisa', () => {
  for (const t of ['fica de olho no preço do jogo Hades', 'acompanha a promoção do Hades na Steam', 'Yui, fica de olho no preço do Hades na Steam', 'me avisa quando o jogo Hades entrar em promoção', 'me avisa quando o Hades entrar em promoção na Steam', 'me avisa se o jogo Hades baixar de preço']) {
    const c = reconhecerComando(t);
    assert.equal(c?.tipo, 'criar', t);
    assert.deepEqual(escolherPasso(c.assunto), { toolId: 'check_steam', params: { game: 'hades' } }, t);
  }
  assert.equal(jogoDoPedido('preço da gasolina'), null);
  assert.equal(escolherPasso('preço da RTX 5060').toolId, 'pesquisa');
  for (const t of ['me avisa quando a gasolina baixar de preço', 'me avisa quando der 18h', 'me avisa quando o jogo acabar', 'me avisa amanhã do jogo']) assert.equal(reconhecerComando(t), null, t);
});
await test('escolhe o jogo certo: nome igual ganha do primeiro da busca; "2" acha "II"; sem parecido não chuta', () => {
  assert.equal(escolherJogo(JOGOS, 'hades').id, 2);
  assert.equal(escolherJogo(JOGOS, 'hades 2').id, 1);
  assert.equal(escolherJogo([{ id: 9, name: 'Baldur\u2019s Gate 3' }], "baldur's gate 3").id, 9);
  assert.equal(escolherJogo([{ id: 8, name: 'The Witcher 3: Wild Hunt' }], 'witcher 3').id, 8);
  assert.equal(escolherJogo([{ id: 7, name: 'Deadrock' }], 'hades'), null);
  assert.equal(escolherJogo(undefined, 'hades'), null);
});
await test('o texto: preço, desconto, gratuito, sem preço e não achei; para fora só vai o nome do jogo, e só à loja', async () => {
  const cheio = lojaFalsa({ ficha: { name: 'Hades', price_overview: { final_formatted: 'R$ 73,99', initial_formatted: '', discount_percent: 0 } } });
  assert.equal(await precoNaSteam('hades', cheio), 'Hades na Steam: R$ 73,99, sem desconto.\nhttps://store.steampowered.com/app/2/');
  assert.equal(cheio.pedidos.length, 2);
  assert.ok(cheio.pedidos.every((u) => u.startsWith('https://store.steampowered.com/api/')));
  const oferta = lojaFalsa({ ficha: { name: 'Hades', price_overview: { final_formatted: 'R$ 36,99', initial_formatted: 'R$ 73,99', discount_percent: 50 } } });
  assert.match(await precoNaSteam('hades', oferta), /^Hades na Steam: R\$ 36,99, com 50% de desconto \(o preço cheio é R\$ 73,99\)\./);
  assert.match(await precoNaSteam('hades', lojaFalsa({ ficha: { name: 'Hades', is_free: true } })), /: gratuito\./);
  assert.match(await precoNaSteam('hades', lojaFalsa({ ficha: { name: 'Hades' } })), /: ainda sem preço na loja\./);
  assert.match(await precoNaSteam('xyz', lojaFalsa()), /^Não achei um jogo chamado "xyz"/);
  assert.doesNotMatch(await precoNaSteam('hades', lojaFalsa({ ficha: { name: '@everyone **Hades**', is_free: true } })), /@|\*/);
});
await test('loja fora do ar: código STEAM_FORA (vira "serviço fora", com nova tentativa)', async () => {
  await assert.rejects(precoNaSteam('hades', lojaFalsa({ ok: false })), { code: 'STEAM_FORA' });
  await assert.rejects(precoNaSteam('hades', { buscar: async () => { throw new TypeError('fetch failed'); } }), { code: 'STEAM_FORA' });
});
await test('a proposta mostra o escopo da Steam e diz como vai avisar (só com a entrega ligada); fora da DM não se cria', async () => {
  const store = await abrirStoreDeTarefas({ agora });
  const pedir = (c, canal = 'discord') => c.processar({ userId: DONO, texto: 'me avisa quando o jogo Hades entrar em promoção', ehDono: true, canal });
  const com = await pedir(criarComandos({ store, registro: registroPadrao(), entrega: () => true }));
  assert.match(com.text, /Acompanhar o preço de hades na Steam, a cada 6 h/);
  assert.match(com.text, /check_steam/);
  assert.match(com.text, /só volto a avisar quando ele mudar/);
  assert.doesNotMatch((await pedir(criarComandos({ store, registro: registroPadrao() }))).text, /só volto a avisar/);
  assert.match((await pedir(criarComandos({ store, registro: registroPadrao() }), 'android')).text, /só pela DM/);
  limparBanco();
});

section('Executor de verdade (só o buscador e a loja são falsos)');
await test('a pesquisa web recebe o dono do objetivo: criar, aprovar e o tique chegam ao buscador', async () => {
  const perguntas = [];
  const env = { ...process.env, YUI_TAREFAS: 'ativo', YUI_PRIVATE_SEARCH: 'all' };
  const ferramentas = criarFerramentasDePlano({ env, deps: { pesquisa: async (o) => { perguntas.push(o); return { sources: [{ title: 'Um resultado', url: 'https://exemplo.com/a' }] }; } } });
  const s = await iniciarTarefas({ env, agora, timer: false, ehDono: (id) => id === DONO, executar: executorDeLeitura({ env, ferramentas }), medir: () => recursos });
  await s.comandos.processar({ userId: DONO, texto: 'fica de olho no preço da RTX 5060', ehDono: true });
  await s.comandos.processar({ userId: DONO, texto: 'aprova objetivo 1', ehDono: true });
  await s.tique();
  assert.equal(perguntas.length, 1, 'o buscador foi chamado');
  assert.equal(perguntas[0].userId, DONO);
  assert.ok(s.store.evidencias(1, 50).some((e) => e.tipo === 'passo.verificado'));
  await s.parar();
  limparBanco();
});
await test('check_steam roda pelo executor das tarefas sem entrar na lista dos planos', async () => {
  const env = { ...process.env };
  assert.equal(criarFerramentasDePlano({ env }).has('check_steam'), false);
  const antes = globalThis.fetch;
  globalThis.fetch = lojaFalsa({ ficha: { name: 'Hades', is_free: true } }).buscar;
  try { assert.match(await executorDeLeitura({ env })({ id: 'check_steam' }, { game: 'hades' }, { principal: { id: DONO } }), /^Hades na Steam/); } finally { globalThis.fetch = antes; }
});

fecharStoreDeTarefas();
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ }
console.log(`\n${passed} ok, ${failures.length} falha(s)`);
if (failures.length) { for (const f of failures) console.log(`  - ${f}`); process.exit(1); }
void databaseOwnerStats;
