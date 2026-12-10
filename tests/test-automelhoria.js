// FASE G: automelhoria (src/core/automelhoria). Sem rede, sem IA, sem GitHub: só a avaliação dos sinais e as propostas (modo "propor"), com relógio e sinais dublês.
//  proposta gerada a partir de sinais; "propor" não executa nada (aprovar é recusado); YUI_AUTOMELHORIA=ativo (modo aposentado na poda da Fase 1) vale como "propor", com aviso; off = nada.
// Execução: npm run test:automelhoria   (node tests/test-automelhoria.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const repoRoot = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-automelhoria-'));
Object.assign(process.env, { DATABASE_DIR: path.join(tmp, 'db'), YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_FACHADA_LOG: path.join(tmp, 'fachada.jsonl'), LOG_LEVEL: 'error', YUI_ALERTS: 'false' });
for (const k of ['YUI_AUTOMELHORIA', 'YUI_TAREFAS', 'YUI_DB_OWNER_ROLE']) delete process.env[k];
fs.mkdirSync(path.join(tmp, 'db'), { recursive: true });

const imp = (rel) => import(pathToFileURL(path.join(repoRoot, rel)).href);
const { modoAutomelhoria, pediuModoAtivoAposentado } = await imp('src/core/automelhoria/modo.js');
const { gerarPropostas } = await imp('src/core/automelhoria/sinais.js');
const { criarAutomelhoria, reconhecerComando } = await imp('src/core/automelhoria/servico.js');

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

let n = 0;
function montar({ modo, sinais = SINAIS, logger = null } = {}) {
  n += 1;
  const env = { ...process.env, ...(modo ? { YUI_AUTOMELHORIA: modo } : {}) };
  const am = criarAutomelhoria({ env, arquivo: path.join(tmp, `am-${n}.json`), lerSinais: async () => sinais, repo: path.join(tmp, 'repo-prod'), logger });
  return { am, env };
}

section('modo');
await test('padrão é off; valores inválidos viram off; "ativo" (aposentado) vale como "propor"', () => {
  assert.equal(modoAutomelhoria({}), 'off');
  assert.equal(modoAutomelhoria({ YUI_AUTOMELHORIA: 'qualquer' }), 'off');
  assert.equal(modoAutomelhoria({ YUI_AUTOMELHORIA: ' Propor ' }), 'propor');
  assert.equal(modoAutomelhoria({ YUI_AUTOMELHORIA: 'ativo' }), 'propor');
  assert.equal(pediuModoAtivoAposentado({ YUI_AUTOMELHORIA: ' Ativo ' }), true);
  assert.equal(pediuModoAtivoAposentado({ YUI_AUTOMELHORIA: 'propor' }), false);
  assert.equal(pediuModoAtivoAposentado({}), false);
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
  const { am } = montar({ modo: 'propor' });
  assert.equal((await am.avaliar()).length, 4);
  assert.equal((await am.avaliar()).length, 0);
  const l = await am.processar({ userId: DONO, texto: 'propostas de melhoria', ehDono: true });
  assert.equal(l.handled, true); assert.match(l.text, /#1/);
  assert.match((await am.processar({ userId: DONO, texto: 'detalhes da melhoria 1', ehDono: true })).text, /Reversão/);
  assert.equal((await am.processar({ userId: '2', texto: 'propostas de melhoria', ehDono: false })).handled, false, 'terceiro não vê');
});
await test('"propor" não executa: aprovar é recusado e a proposta continua nova; não existe mais tique nem área isolada', async () => {
  const { am } = montar({ modo: 'propor' });
  await am.avaliar();
  const r = await am.processar({ userId: DONO, texto: 'aprova melhoria 1', ehDono: true });
  assert.match(r.text, /modo "propor"/);
  assert.equal(am.obter(1).estado, 'proposta');
  assert.equal(am.tique, undefined);
  assert.equal(fs.existsSync(path.join(repoRoot, 'src', 'core', 'automelhoria', 'executor.js')), false);
  assert.equal(fs.existsSync(path.join(repoRoot, 'src', 'core', 'automelhoria', 'areaIsolada.js')), false);
});
await test('YUI_AUTOMELHORIA=ativo (aposentado): cai no "propor" com UM aviso no log, lista normalmente e nunca executa', async () => {
  const avisos = [];
  const { am } = montar({ modo: 'ativo', logger: { warn: (m) => avisos.push(m), info: () => {} } });
  assert.ok(am, 'não quebra');
  assert.equal(am.modo, 'propor');
  assert.equal(avisos.length, 1); assert.match(avisos[0], /ativo/);
  assert.equal((await am.avaliar()).length, 4);
  assert.match((await am.processar({ userId: DONO, texto: 'aprova melhoria 1', ehDono: true })).text, /modo "propor"/);
  assert.equal(am.obter(1).estado, 'proposta');
});
await test('rejeitar fecha a proposta; comandos reconhecidos', async () => {
  const { am } = montar({ modo: 'propor' });
  await am.avaliar();
  const r = await am.processar({ userId: DONO, texto: 'rejeita melhoria 1', ehDono: true });
  assert.match(r.text, /rejeitada/);
  assert.equal(am.obter(1).estado, 'rejeitada');
  assert.deepEqual(reconhecerComando('Propostas de melhoria?'), { tipo: 'listar' });
  assert.equal(reconhecerComando('aprova objetivo 3'), null, 'não rouba os comandos da Fase E');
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
