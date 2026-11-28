// FASE G: automelhoria (src/core/automelhoria). Sem rede, sem IA, sem GitHub: git, trabalhador (a "IA") e testes são DUBLÊS; banco das tarefas de verdade
// (node:sqlite) numa pasta temporária, relógio falso.
//  proposta gerada a partir de sinais; "propor" não executa; aprovação vira objetivo da Fase E; a área isolada não lê secrets/.env/bancos e o ambiente
//  não leva segredos; nunca faz merge/push; 1 por vez, prazo, cota de IA e falta de recurso; off = nada.
// Execução: npm run test:automelhoria   (node tests/test-automelhoria.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const repoRoot = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-automelhoria-'));
Object.assign(process.env, { DATABASE_DIR: path.join(tmp, 'db'), YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_FACHADA_LOG: path.join(tmp, 'fachada.jsonl'), LOG_LEVEL: 'error', YUI_ALERTS: 'false' });
for (const k of ['YUI_AUTOMELHORIA', 'YUI_AUTOMELHORIA_DIR', 'YUI_TAREFAS', 'YUI_DB_OWNER_ROLE']) delete process.env[k];
fs.mkdirSync(path.join(tmp, 'db'), { recursive: true });

const imp = (rel) => import(pathToFileURL(path.join(repoRoot, rel)).href);
const { modoAutomelhoria, diretorioDeTrabalho, limitesDeAutomelhoria } = await imp('src/core/automelhoria/modo.js');
const { gerarPropostas } = await imp('src/core/automelhoria/sinais.js');
const { conferirGit, ambienteIsolado, fsDaArea, validarDiretorio, arquivoProibido, prepararArea, descartarArea, ligarDependencias } = await imp('src/core/automelhoria/areaIsolada.js');
const { criarAutomelhoria, reconhecerComando } = await imp('src/core/automelhoria/servico.js');
const { abrirStoreDeTarefas } = await imp('src/core/tarefas/store.js');

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (err) { failures.push(name); console.log(`  FALHA ${name}\n       ${String(err?.stack ?? err).slice(0, 600)}`); }
}
const section = (t) => console.log(`\n${t}`);

const DONO = '111111111111111111';
const linhas = (n, o) => Array.from({ length: n }, () => JSON.stringify(o)).join('\n');
const SINAIS = {
  interpretacao: `${linhas(4, { intencao: 'agenda.ler', confianca: 0.3 })}\n${linhas(2, { intencao: 'clima', confianca: 0.9 })}\nlinha quebrada {`,
  fachada: linhas(3, { toolId: 'clima.ler', ok: false, code: 'FORA' }),
  auditoria: '',
  log: Array.from({ length: 3 }, (_, i) => `2026-11-28T10:0${i}:00Z ERROR [Bot] falha ao ler token=abcdefghijklmnopqrstuvwxyz ${i}`).join('\n'),
  testes: [{ suite: 'test:clima', ok: false, saida: 'esperado 1, veio 2' }, { suite: 'test:ok', ok: true }],
};

/** git DUBLÊ: registra tudo; "worktree add" cria a pasta com um .env, um secrets/ e um banco plantados (para provar que a área os tira). */
function gitDuble() {
  const chamadas = [];
  let mudou = false;
  const git = async (args, { cwd }) => {
    chamadas.push({ args: [...args], cwd });
    if (args[0] === 'rev-parse') return 'abc1234def\n';
    if (args[0] === 'worktree' && args[1] === 'add') {
      const area = args[4];
      fs.mkdirSync(path.join(area, 'src'), { recursive: true });
      fs.writeFileSync(path.join(area, 'src', 'a.js'), 'export const a = 1;\n');
      fs.writeFileSync(path.join(area, '.env'), 'DISCORD_TOKEN=segredo');
      fs.mkdirSync(path.join(area, 'secrets'), { recursive: true });
      fs.writeFileSync(path.join(area, 'secrets', 'k.txt'), 'x');
      fs.writeFileSync(path.join(area, 'producao.db'), 'x');
      return '';
    }
    if (args[0] === 'status') return mudou ? ' M src/a.js\n' : '';
    if (args[0] === 'diff' && args[1] === '--numstat') return mudou ? '1\t1\tsrc/a.js\n' : '';
    if (args[0] === 'diff' && args[1] === '--name-status') return mudou ? 'M\tsrc/a.js\n' : '';
    if (args[0] === 'diff') return mudou ? '--- a/src/a.js\n+++ b/src/a.js\n-export const a = 1;\n+export const a = 2;\n' : '';
    return '';
  };
  return { git, chamadas, marcarMudanca: () => { mudou = true; } };
}
const testesOk = async () => ({ comando: 'npm run test:ci', executados: 1, passaram: 1, falharam: 0, duracaoMs: 10, saidaFinal: 'ok' });

let n = 0;
function montar({ modo, dir = null, sinais = SINAIS, tarefasStore = null, trabalhar = null, medir = null, extraEnv = {} } = {}) {
  n += 1;
  const env = { ...process.env, ...(modo ? { YUI_AUTOMELHORIA: modo } : {}), ...(dir ? { YUI_AUTOMELHORIA_DIR: dir } : {}), ...extraEnv };
  const g = gitDuble();
  const avisos = [];
  const am = criarAutomelhoria({
    env, arquivo: path.join(tmp, `am-${n}.json`), lerSinais: async () => sinais, tarefasStore, git: g.git, rodarTestes: testesOk, medir,
    trabalhar: trabalhar ?? (async ({ fs: f }) => { f.escrever('src/a.js', 'export const a = 2;\n'); g.marcarMudanca(); }),
    repo: path.join(tmp, 'repo-prod'), avisar: async (d, t) => { avisos.push({ d, t }); }, dono: DONO,
  });
  return { am, g, avisos, env };
}

section('modo e limites');
await test('padrão é off; valores inválidos viram off; DIR vazio ou relativo = null', () => {
  assert.equal(modoAutomelhoria({}), 'off');
  assert.equal(modoAutomelhoria({ YUI_AUTOMELHORIA: 'qualquer' }), 'off');
  assert.equal(modoAutomelhoria({ YUI_AUTOMELHORIA: ' Propor ' }), 'propor');
  assert.equal(diretorioDeTrabalho({}), null);
  assert.equal(diretorioDeTrabalho({ YUI_AUTOMELHORIA_DIR: 'relativo/x' }), null);
  const l = limitesDeAutomelhoria({ YUI_AUTOMELHORIA_TEMPO_MAX_MIN: '9999', YUI_TAREFAS_COTA_IA_DIA: '7' });
  assert.equal(l.tempoMaxMs, 60 * 60_000); assert.equal(l.simultaneas, 1); assert.equal(l.cotaIaDia, 7);
});
await test('off = nada: o serviço nem é criado, nenhum arquivo é gravado', () => {
  const { am } = montar({});
  assert.equal(am, null);
  assert.equal(fs.readdirSync(tmp).some((f) => f.startsWith('am-')), false);
});

section('autoavaliação');
await test('propostas geradas a partir dos sinais (dublê), com todos os campos e sem segredo', () => {
  const p = gerarPropostas(SINAIS);
  const origens = p.map((x) => x.origem).sort();
  assert.deepEqual(origens, ['fachada', 'interpretacao', 'log', 'testes']);
  for (const x of p) for (const k of ['chave', 'problema', 'evidencia', 'solucao', 'risco', 'impacto', 'reversao']) assert.ok(x[k], `${x.origem} sem ${k}`);
  assert.ok(p.find((x) => x.origem === 'interpretacao').problema.includes('agenda.ler'));
  assert.equal(JSON.stringify(p).includes('abcdefghijklmnop'), false, 'token do log vazou');
});
await test('abaixo do limiar não gera; sinais vazios não geram', () => {
  assert.equal(gerarPropostas({ interpretacao: linhas(2, { intencao: 'x', confianca: 0.1 }) }).length, 0);
  assert.equal(gerarPropostas({}).length, 0);
});

section('modo propor: só lista');
await test('avaliar grava propostas; repetir não duplica; listar e detalhes pela DM do dono', async () => {
  const { am, g } = montar({ modo: 'propor', dir: path.join(tmp, 'areas-p') });
  assert.equal((await am.avaliar()).length, 4);
  assert.equal((await am.avaliar()).length, 0);
  const l = await am.processar({ userId: DONO, texto: 'propostas de melhoria', ehDono: true });
  assert.equal(l.handled, true); assert.match(l.text, /#1/);
  assert.match((await am.processar({ userId: DONO, texto: 'detalhes da melhoria 1', ehDono: true })).text, /Reversão/);
  assert.equal((await am.processar({ userId: '2', texto: 'propostas de melhoria', ehDono: false })).handled, false, 'terceiro não vê');
  assert.equal(g.chamadas.length, 0);
});
await test('"propor" não executa: aprovar é recusado, o tique não faz nada e nenhum git roda', async () => {
  const store = await abrirStoreDeTarefas();
  const { am, g } = montar({ modo: 'propor', dir: path.join(tmp, 'areas-p2'), tarefasStore: store });
  await am.avaliar();
  const r = await am.processar({ userId: DONO, texto: 'aprova melhoria 1', ehDono: true });
  assert.match(r.text, /modo "propor"/);
  assert.equal(am.obter(1).estado, 'proposta');
  assert.equal(await am.tique(), null);
  assert.equal(g.chamadas.length, 0);
  assert.equal(fs.existsSync(path.join(tmp, 'areas-p2')), false);
});

section('modo ativo');
let store;
await test('aprovação vira objetivo da Fase E (origem automelhoria, sem passos de ferramenta)', async () => {
  store = await abrirStoreDeTarefas();
  const { am } = montar({ modo: 'ativo', dir: path.join(tmp, 'areas-a'), tarefasStore: store });
  await am.avaliar();
  const r = await am.processar({ userId: DONO, texto: 'Aprova melhoria 1', ehDono: true });
  assert.match(r.text, /objetivo/);
  const p = am.obter(1);
  assert.equal(p.estado, 'aprovada');
  const o = store.obterObjetivo(p.objetivoId);
  assert.equal(o.origem, 'automelhoria'); assert.equal(o.ref, 'melhoria:1'); assert.equal(o.estado, 'ativo');
  assert.equal(store.tarefasDoObjetivo(o.id).length, 0);
  assert.equal((await am.processar({ userId: '2', texto: 'aprova melhoria 2', ehDono: false })).handled, false, 'só o dono aprova');
});
await test('execução na área isolada: branch + diff + testes + relatório; .env/secrets/banco tirados; nunca merge/push', async () => {
  const areas = path.join(tmp, 'areas-b');
  let viuProibido = null; let envDoTrabalho = null;
  const { am, g, avisos } = montar({ modo: 'ativo', dir: areas, tarefasStore: store, extraEnv: { DISCORD_TOKEN: 'tok-de-producao-123', OPENAI_API_KEY: 'sk-xxxxxxxxxxxxxxxxxxxxxxxx' },
    trabalhar: async ({ fs: f, env, area }) => {
      envDoTrabalho = env;
      for (const alvo of ['.env', 'secrets/k.txt', 'producao.db', '../fora.txt', path.join(tmp, 'db', 'x.db')]) {
        try { f.ler(alvo); viuProibido = alvo; } catch (err) { assert.ok(['arquivo-proibido', 'fora-da-area'].includes(err.code), `${alvo}: ${err.code}`); }
      }
      assert.equal(fs.existsSync(path.join(area, '.env')), false);
      f.escrever('src/a.js', 'export const a = 2;\n');
    } });
  await am.avaliar();
  await am.processar({ userId: DONO, texto: 'aprova melhoria 1', ehDono: true });
  g.marcarMudanca();
  const r = await am.tique();
  assert.equal(viuProibido, null);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(r.branch, /^yui\/mel1-/);
  assert.equal(r.testes.ok, true);
  assert.equal(am.obter(1).estado, 'revisao');
  assert.match(avisos[0].t, /nada foi publicado/);
  assert.match(avisos[0].t, /Merge e deploy são seus/);
  const sub = g.chamadas.map((c) => c.args[0]);
  for (const proibido of ['push', 'merge', 'pull', 'fetch', 'rebase', 'reset', 'checkout']) assert.equal(sub.includes(proibido), false, proibido);
  assert.ok(g.chamadas.find((c) => c.args[0] === 'worktree' && c.args[1] === 'add'));
  assert.ok(g.chamadas.filter((c) => c.args[0] === 'commit').every((c) => path.resolve(c.cwd) === path.join(areas, 'melhoria-1')), 'commit só na área');
  const ambiente = JSON.stringify(envDoTrabalho);
  assert.equal(/tok-de-producao|sk-x|OWNER|DISCORD_TOKEN|OPENAI/.test(ambiente), false, 'segredo no ambiente da área');
  assert.ok(envDoTrabalho.DATABASE_DIR.startsWith(path.join(areas, 'melhoria-1')));
  assert.equal(store.obterObjetivo(am.obter(1).objetivoId).estado, 'concluida');
});
await test('git da área recusa merge, push, pull, rebase, reset, checkout, config e -c', () => {
  for (const a of [['push', 'origin', 'x'], ['merge', 'x'], ['pull'], ['fetch'], ['rebase', 'main'], ['reset', '--hard'], ['checkout', 'main'], ['config', 'x'], ['commit', '--amend'], ['worktree', 'move', 'x', 'y'], ['branch', '-D', 'main'], ['-c', 'x=y', 'status']]) {
    assert.throws(() => conferirGit(a), (e) => e.code === 'git-proibido', a.join(' '));
  }
  assert.deepEqual(conferirGit(['diff', '--numstat']), ['diff', '--numstat']);
});
await test('a área nunca fica junto do projeto, dos segredos ou dos bancos; arquivos proibidos reconhecidos', () => {
  const repo = path.join(tmp, 'repo-prod');
  assert.throws(() => validarDiretorio(path.join(repo, 'areas'), { repo, env: {} }), (e) => e.code === 'dir-proibido');
  assert.throws(() => validarDiretorio('C:\\Yui\\secrets\\x', { repo, env: {} }), (e) => e.code === 'dir-proibido');
  assert.throws(() => validarDiretorio(path.join(tmp, 'db', 'a'), { repo, env: { DATABASE_DIR: path.join(tmp, 'db') } }), (e) => e.code === 'dir-proibido');
  for (const f of ['.env', 'a/.env.local', 'secrets/x', 'data/yui.db', 'x.sqlite', 'chave.pem', 'credentials.json', '.git/config']) assert.equal(arquivoProibido(f), true, f);
  assert.equal(arquivoProibido('src/core/a.js'), false);
  const amb = ambienteIsolado(path.join(tmp, 'z'), { PATH: '/bin', DISCORD_TOKEN: 'x', YUI_OWNER_ID: '1', DATABASE_DIR: '/prod' });
  assert.equal(amb.DISCORD_TOKEN, undefined); assert.equal(amb.YUI_OWNER_ID, undefined); assert.notEqual(amb.DATABASE_DIR, '/prod');
});
await test('1 por vez: a segunda aprovada espera; sem DIR nada roda', async () => {
  const s2 = store;
  const { am, g } = montar({ modo: 'ativo', dir: null, tarefasStore: s2 });
  await am.avaliar();
  const r = await am.processar({ userId: DONO, texto: 'aprova melhoria 1', ehDono: true });
  assert.match(r.text, /YUI_AUTOMELHORIA_DIR/);
  assert.equal(await am.tique(), null);
  assert.equal(g.chamadas.length, 0);
  let solta;
  const trava = new Promise((res) => { solta = res; });
  const b = montar({ modo: 'ativo', dir: path.join(tmp, 'areas-c'), tarefasStore: s2, trabalhar: async () => { await trava; } });
  await b.am.avaliar();
  await b.am.processar({ userId: DONO, texto: 'aprova melhoria 1', ehDono: true });
  await b.am.processar({ userId: DONO, texto: 'aprova melhoria 2', ehDono: true });
  const primeiro = b.am.tique();
  assert.equal(await b.am.tique(), null, 'segundo tique com uma em andamento');
  solta(); await primeiro;
  assert.equal(b.am.obter(2).estado, 'aprovada');
});
await test('falta de RAM/CPU adia; cota de IA esgotada adia; cota zero para o trabalho que usa IA', async () => {
  const a = montar({ modo: 'ativo', dir: path.join(tmp, 'areas-d'), tarefasStore: store, medir: () => ({ ramLivreMB: 10, cpuPct: 5 }) });
  await a.am.avaliar(); await a.am.processar({ userId: DONO, texto: 'aprova melhoria 1', ehDono: true });
  assert.deepEqual(await a.am.tique(), { adiada: 'recurso' });
  const b = montar({ modo: 'ativo', dir: path.join(tmp, 'areas-e'), tarefasStore: store, extraEnv: { YUI_TAREFAS_COTA_IA_DIA: '1' } });
  store.gastarCota(new Date().toISOString().slice(0, 10), 5);
  await b.am.avaliar(); await b.am.processar({ userId: DONO, texto: 'aprova melhoria 1', ehDono: true });
  assert.deepEqual(await b.am.tique(), { adiada: 'cota' });
  const c = montar({ modo: 'ativo', dir: path.join(tmp, 'areas-f'), tarefasStore: store, extraEnv: { YUI_AUTOMELHORIA_TEMPO_MAX_MIN: '5', YUI_TAREFAS_COTA_IA_DIA: '0' }, trabalhar: ({ gastarIa }) => { gastarIa(1); } });
  await c.am.avaliar(); await c.am.processar({ userId: DONO, texto: 'aprova melhoria 1', ehDono: true });
  const r = await c.am.tique();
  assert.equal(r.ok, false); assert.equal(r.erro, 'COTA');
  assert.equal(c.am.obter(1).estado, 'falhou');
});
await test('rejeitar fecha a proposta e cancela o objetivo; comandos reconhecidos', async () => {
  const { am } = montar({ modo: 'ativo', dir: path.join(tmp, 'areas-g'), tarefasStore: store });
  await am.avaliar(); await am.processar({ userId: DONO, texto: 'aprova melhoria 1', ehDono: true });
  const r = await am.processar({ userId: DONO, texto: 'rejeita melhoria 1', ehDono: true });
  assert.match(r.text, /rejeitada/);
  assert.equal(store.obterObjetivo(am.obter(1).objetivoId).estado, 'cancelada');
  assert.deepEqual(reconhecerComando('Propostas de melhoria?'), { tipo: 'listar' });
  assert.equal(reconhecerComando('aprova objetivo 3'), null, 'não rouba os comandos da Fase E');
});
await test('prepararArea com git dublê: worktree NOVO; repetir a mesma melhoria descarta a área anterior e recria', async () => {
  const g = gitDuble();
  const dir = path.join(tmp, 'areas-h');
  const r = await prepararArea({ repo: path.join(tmp, 'repo-prod'), dir, id: 9, titulo: 'teste', git: g.git, env: {} });
  assert.match(r.branch, /^yui\/mel9-teste$/);
  const r2 = await prepararArea({ repo: path.join(tmp, 'repo-prod'), dir, id: 9, titulo: 'teste', git: g.git, env: {} });
  assert.equal(r2.area, r.area);
  assert.ok(g.chamadas.some((c) => c.args[0] === 'worktree' && c.args[1] === 'remove'));
  assert.ok(g.chamadas.some((c) => c.args[0] === 'branch' && c.args[1] === '-D' && c.args[2] === r.branch));
  assert.throws(() => fsDaArea(r.area).escrever('.env', 'x'), (e) => e.code === 'arquivo-proibido');
  // pasta que não é área da Yui (sem .yui-area): recusa
  const estranha = path.join(dir, 'melhoria-10'); fs.mkdirSync(estranha, { recursive: true });
  await assert.rejects(prepararArea({ repo: path.join(tmp, 'repo-prod'), dir, id: 10, titulo: 'x', git: g.git, env: {} }), (e) => e.code === 'area-existe');
});

await test('descartarArea: remove worktree, prune e só branch yui/melN; git branch -D de outra branch é recusado', async () => {
  const g = gitDuble();
  const dir = path.join(tmp, 'areas-d');
  const r = await prepararArea({ repo: path.join(tmp, 'repo-prod'), dir, id: 3, titulo: 'lixo', git: g.git, env: {} });
  await descartarArea({ repo: path.join(tmp, 'repo-prod'), dir, id: 3, branch: r.branch, git: g.git, env: {} });
  assert.equal(fs.existsSync(r.area), false);
  assert.ok(g.chamadas.some((c) => c.args[0] === 'worktree' && c.args[1] === 'prune'));
  assert.throws(() => conferirGit(['branch', '-D', 'main']), (e) => e.code === 'git-proibido');
  assert.throws(() => conferirGit(['branch', '-D', 'yui/mel3', 'main']), (e) => e.code === 'git-proibido');
  assert.throws(() => conferirGit(['branch', '-m', 'yui/mel3']), (e) => e.code === 'git-proibido');
});

await test('ligarDependencias: node_modules do repo vira junção na área (sem npm install)', () => {
  const repo = path.join(tmp, 'repo-nm'); const area = path.join(tmp, 'area-nm');
  fs.mkdirSync(path.join(repo, 'node_modules', 'pkg'), { recursive: true }); fs.writeFileSync(path.join(repo, 'node_modules', 'pkg', 'i.js'), '1');
  fs.mkdirSync(area, { recursive: true });
  assert.equal(ligarDependencias(repo, area), true);
  assert.equal(fs.readFileSync(path.join(area, 'node_modules', 'pkg', 'i.js'), 'utf8'), '1');
  assert.equal(ligarDependencias(repo, area), false); // já existe: não mexe
  fs.unlinkSync(path.join(area, 'node_modules'));
  assert.ok(fs.existsSync(path.join(repo, 'node_modules', 'pkg', 'i.js')), 'desligar a junção não apaga as dependências do repo');
});

await test('matarArvore: no Windows usa taskkill /T no PRÓPRIO filho (sem órfãos); fora dele, kill', async () => {
  const { matarArvore } = await imp('src/core/automelhoria/executor.js');
  const chamadas = []; let morto = null;
  const filho = { pid: 4321, exitCode: null, kill: (s) => { morto = s; } };
  matarArvore(filho, { plataforma: 'win32', rodar: (cmd, args) => { chamadas.push([cmd, ...args]); return {}; } });
  assert.deepEqual(chamadas, [['taskkill', '/pid', '4321', '/T', '/F']]);
  assert.equal(morto, null);
  matarArvore(filho, { plataforma: 'linux', rodar: () => { throw new Error('não'); } });
  assert.equal(morto, 'SIGKILL');
  chamadas.length = 0;
  matarArvore({ pid: 1, exitCode: 0, kill() {} }, { plataforma: 'win32', rodar: (c) => chamadas.push(c) });
  assert.equal(chamadas.length, 0, 'filho já encerrado: nada');
});

section('registro');
await test('registrado no package.json, no CI (SUITES) e no README_TESTES.md', () => {
  assert.match(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'), /"test:automelhoria": "node tests\/test-automelhoria\.js"/);
  assert.match(fs.readFileSync(path.join(repoRoot, 'scripts', 'run-ci.mjs'), 'utf8'), /'test:automelhoria'/);
  assert.match(fs.readFileSync(path.join(repoRoot, 'README_TESTES.md'), 'utf8'), /test:automelhoria/);
});

try { (await imp('src/core/tarefas/store.js')).fecharStoreDeTarefas(); } catch { /* */ }
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ }
console.log(`\n${passed} ok, ${failures.length} falha(s)`);
if (failures.length) { console.log(failures.map((f) => `  - ${f}`).join('\n')); process.exit(1); }
