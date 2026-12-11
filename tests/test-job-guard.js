// Motor de políticas nas tarefas automáticas (agendador, lembretes, limpezas, manutenção).
// Execução: npm run test:jobguard
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-jobs-'));
process.env.YUI_AUDIT_FILE = path.join(tmp, 'audit.jsonl');
process.env.YUI_OWNER_ID = '111';
delete process.env.YUI_POLICY_MODE;

const { JOBS, jobAllowed, guardedJob, resetJobGuardForTests } = await import('../src/core/security/jobGuard.js');
const { createPolicyEngine } = await import('../src/core/security/policyEngine.js');
const { MATRIX } = await import('../src/core/security/permissionMatrix.js');

let passed = 0;
const test = async (name, fn) => { resetJobGuardForTests(); await fn(); passed++; console.log(`  ✔ ${name}`); };
const events = [];
const engine = (mode, readOnly) => createPolicyEngine({ env: { YUI_POLICY_MODE: mode }, readOnly: () => readOnly, auditFn: (ev, c, d) => events.push({ ev, ...d }) });
const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

console.log('Tabela');
await test('toda tarefa da tabela aponta para uma ação job.* que existe na matriz', () => {
  for (const [name, action] of Object.entries(JOBS)) assert.ok(MATRIX.has(action) && action.startsWith('job.'), `${name} -> ${action}`);
  assert.equal(MATRIX.get('job.maintenance').modifies, false, 'desde 29/11 a manutenção do sistema não é modifies');
  assert.equal(MATRIX.get('commands.run').modifies, true);
  for (const a of ['job.publish', 'job.notify', 'job.data_cleanup', 'job.cleanup_files']) assert.equal(MATRIX.get(a).modifies, false, a);
});

console.log('observe e enforce');
await test('em observe toda tarefa roda, até a de manutenção em somente leitura; registra no máximo 1 vez por hora', () => {
  events.length = 0;
  const e = engine('observe', true);
  let t = 10_000_000;
  const now = () => t;
  for (let i = 0; i < 5; i++) assert.equal(jobAllowed('maintenance.ytdlp_update', { engine: e, now }), true);
  assert.equal(events.filter((x) => x.ev === 'policy.evaluate').length, 1, 'registro limitado');
  t += 61 * 60 * 1000;
  jobAllowed('maintenance.ytdlp_update', { engine: e, now });
  assert.equal(events.filter((x) => x.ev === 'policy.evaluate').length, 2);
});
await test('enforce + somente leitura: manutenção segue (não é modifies); publicar, lembrar e limpar seguem; ferramentas que mexem no PC continuam negadas', () => {
  events.length = 0;
  const e = engine('enforce', true);
  const auditFn = (ev, c, d) => events.push({ ev, ...d });
  for (const j of ['maintenance.ytdlp_update', 'maintenance.data_refresh']) assert.equal(jobAllowed(j, { engine: e, auditFn }), true, j);
  for (const action of ['commands.run', 'bds.purge', 'dev.write_apply_diff']) assert.equal(e.evaluate({ action, role: 'OWNER', origin: 'LOCAL_PC' }).decision, 'DENY', `somente leitura ainda nega ${action}`);
  for (const j of ['scheduler.youtube', 'scheduler.daily', 'reminders.tick', 'reminders.morning', 'scheduler.memory_purge', 'cleanup.context', 'cleanup.radio_temp']) assert.equal(jobAllowed(j, { engine: e }), true, j);
  assert.ok(!events.some((x) => x.ev === 'policy.job_skipped' && x.job === 'maintenance.ytdlp_update'), 'manutenção não é pulada');
});
await test('enforce com somente leitura desligado: a manutenção roda', () => {
  assert.equal(jobAllowed('maintenance.ytdlp_update', { engine: engine('enforce', false) }), true);
});
await test('tarefa fora da tabela roda como antes', () => {
  assert.equal(jobAllowed('qualquer.coisa', { engine: engine('enforce', true) }), true);
  assert.equal(jobAllowed(undefined), true);
});
await test('FALHA FECHADA: erro ao avaliar a política = a tarefa não roda (em observe e em enforce), com auditoria e log no máximo 1 vez por hora', () => {
  const quebra = () => { throw Object.assign(new Error('detalhe que não pode vazar'), { code: 'EQUEBROU' }); };
  const casos = {
    'o motor quebra ao dizer o modo': { mode: quebra },
    'o motor quebra ao decidir (enforce)': { mode: () => 'enforce', evaluate: quebra, gate: () => ({}) },
    'o motor não devolve decisão (enforce)': { mode: () => 'enforce', evaluate: () => undefined, gate: () => ({}) },
    'o registro quebra em observe': { mode: () => 'observe', gate: quebra },
    'não é um motor': {},
  };
  for (const [nome, e] of Object.entries(casos)) {
    resetJobGuardForTests();
    const audit = [];
    const linhas = [];
    let t = 10_000_000;
    const o = { engine: e, auditFn: (ev, _c, d) => audit.push([ev, d]), log: { error: (l) => linhas.push(l) }, now: () => t };
    assert.equal(jobAllowed('maintenance.ytdlp_update', o), false, nome);
    assert.equal(jobAllowed('maintenance.ytdlp_update', o), nome === 'o registro quebra em observe', `${nome}: 2ª passada`);
    assert.equal(audit.length, 1, nome);
    assert.equal(audit[0][0], 'policy.job_skipped');
    assert.deepEqual([audit[0][1].job, audit[0][1].decision], ['maintenance.ytdlp_update', 'DENY']);
    assert.equal(linhas.length, 1, nome);
    assert.ok(!JSON.stringify([audit, linhas]).includes('detalhe'), 'só o código do erro');
    t += 60 * 60 * 1000 + 1;
    assert.equal(jobAllowed('maintenance.ytdlp_update', o), false, nome);
    assert.equal(audit.length, 2, 'uma hora depois registra de novo');
    let rodou = false;
    guardedJob('reminders.tick', () => { rodou = true; }, o)();
    assert.equal(rodou, false, `${nome}: guardedJob também não roda`);
  }
  // a auditoria e o log quebrados não liberam a tarefa
  assert.equal(jobAllowed('alerts.send', { engine: casos['não é um motor'], auditFn: quebra, log: { error: quebra } }), false);
  // o motor de verdade segue liberando
  assert.equal(jobAllowed('reminders.tick', { engine: engine('observe', false) }), true);
});
await test('guardedJob só chama a função quando permitido e repassa os argumentos', async () => {
  const calls = [];
  const fn = (a) => { calls.push(a); return 'ok'; };
  assert.equal(await guardedJob('maintenance.data_refresh', fn, { engine: engine('enforce', false) })(7), 'ok');
  assert.equal(guardedJob('maintenance.data_refresh', fn, { engine: engine('enforce', true) })(8), 'ok', 'somente leitura não para a manutenção (job.maintenance não é modifies)');
  assert.deepEqual(calls, [7, 8]);
});

console.log('Vigias dos pontos de entrada');
await test('o agendador e os lembretes não chamam cron.schedule direto: todos passam pelo guarda', () => {
  const sched = read('src/scheduler/scheduler.js');
  assert.equal((sched.match(/cron\.schedule\(/g) ?? []).length, 1, 'só dentro do wrapper');
  assert.equal((sched.match(/\bschedule\('scheduler\./g) ?? []).length, 7);
  const rem = read('src/reminders/service.js');
  assert.equal((rem.match(/cron\.schedule\(/g) ?? []).length, 1, 'só dentro do wrapper');
  for (const n of ['reminders.tick', 'reminders.morning', 'reminders.health']) assert.ok(rem.includes(`'${n}'`), n);
});
await test('limpezas e manutenção consultam o guarda', () => {
  assert.match(read('src/core/context/contextStore.js'), /jobAllowed\('cleanup\.context'\)/);
  assert.match(read('src/music/radioCleaner.js'), /jobAllowed\('cleanup\.radio_temp'\)/);
  assert.match(read('src/utils/binaries.js'), /jobAllowed\('maintenance\.ytdlp_update'\)/);
  assert.equal((read('src/index.js').match(/jobAllowed\('maintenance\.data_refresh'\)/g) ?? []).length, 3);
});
await test('o serviço de lembretes registra as tarefas pelo agendador injetado e a passada roda em observe', async () => {
  const { startReminderService } = await import('../src/reminders/service.js');
  const registered = [];
  const cron = { schedule: (expr, fn, opts) => registered.push({ expr, fn, opts }) };
  const logger = { info() {}, warn() {} };
  startReminderService({ cron, client: null, logger, env: { YUI_MORNING_REPORT: 'false', YUI_HEALTH_REPORT: 'false' } });
  assert.ok(registered.some((r) => r.expr === '* * * * *' && typeof r.fn === 'function'), 'tick a cada minuto');
});

console.log('Alertas e downloads');
await test('alertas por DM: em enforce + somente leitura continuam saindo; POLICY_JOB_AUTONOMY=DENY (dono) os pausa', async () => {
  const { createAlerter } = await import('../src/core/alerts.js');
  const mk = () => { const sent = []; return { sent, alerter: createAlerter({ notify: async (id, text) => { sent.push(text); }, ownerId: '111', env: {} }) }; };
  process.env.YUI_POLICY_MODE = 'enforce'; process.env.YUI_READ_ONLY = 'true';
  try {
    const a = mk(); assert.equal(await a.alerter.alert('k1', 'teste'), true); assert.equal(a.sent.length, 1, 'alerta sai em somente leitura');
    process.env.POLICY_JOB_AUTONOMY = 'DENY';
    const b = mk(); assert.equal(await b.alerter.alert('k2', 'teste'), false); assert.equal(b.sent.length, 0, 'pausado pelo dono');
    delete process.env.POLICY_JOB_AUTONOMY;
    process.env.YUI_POLICY_MODE = 'observe';
    const c = mk(); assert.equal(await c.alerter.alert('k3', 'teste'), true, 'em observe nunca bloqueia');
  } finally { delete process.env.YUI_POLICY_MODE; delete process.env.YUI_READ_ONLY; delete process.env.POLICY_JOB_AUTONOMY; resetJobGuardForTests(); }
});
await test('download inicial de binários e atualização do GTACars: liberados em qualquer modo (job.maintenance não é modifies desde 29/11); só as ferramentas que mexem no PC seguem negadas em somente leitura', () => {
  for (const action of ['commands.run', 'bds.purge', 'dev.write_apply_diff']) assert.equal(engine('enforce', true).evaluate({ action, role: 'OWNER', origin: 'LOCAL_PC' }).decision, 'DENY', action);
  for (const j of ['maintenance.binaries_download', 'maintenance.gtacars_update']) {
    assert.equal(jobAllowed(j, { engine: engine('enforce', true) }), true, j);
    resetJobGuardForTests();
    assert.equal(jobAllowed(j, { engine: engine('enforce', false) }), true, j);
    assert.equal(jobAllowed(j, { engine: engine('observe', true) }), true, j);
  }
});
await test('vigias: alertas, instalação de yt-dlp/ffmpeg e GTACars consultam o guarda antes de agir', () => {
  assert.match(read('src/core/alerts.js'), /jobAllowed\('alerts\.send'\)/);
  const bin = read('src/utils/binaries.js');
  const y = bin.slice(bin.indexOf('export async function ensureYtdlp'), bin.indexOf('export async function ensureFfmpeg'));
  const f = bin.slice(bin.indexOf('export async function ensureFfmpeg'), bin.indexOf('const YTDLP_UPDATE_TIMEOUT_MS'));
  for (const [n, s] of [['ensureYtdlp', y], ['ensureFfmpeg', f]]) {
    const g = s.indexOf("jobAllowed('maintenance.binaries_download')");
    assert.ok(g > 0 && g < s.indexOf('downloadVerified('), `${n}: guarda antes de baixar`);
  }
  assert.match(read('src/index.js'), /jobAllowed\('maintenance\.gtacars_update'\)/);
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} testes OK`);
process.exit(0);
