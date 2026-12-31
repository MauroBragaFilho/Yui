// O lembrete do DONO criado pela Fase D é o MESMO que a visão do dono ("meus lembretes", adiar, cancelar) e o painel (API admin) enxergam.
// Usa o armazenamento REAL (createReminderStore num diretório temporário); sem Discord, sem rede, sem IA.
// Execução: npm run test:lembretesdono   (node tests/test-lembretes-dono-integrado.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-lem-dono-'));
const DONO = '111111111111111111'; const OUTRO = '222222222222222222';
Object.assign(process.env, {
  DATABASE_DIR: tmp, YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: DONO, YUI_TRUSTED_IDS: '', YUI_MEMORY_ENABLED: 'true', YUI_ALERTS: 'false',
  LOG_LEVEL: 'error', YUI_APPROVALS_FILE: '', YUI_FUSO: 'America/Cuiaba', YUI_REMINDERS_FILE: path.join(tmp, 'lembretes-padrao.json'),
});
delete process.env.YUI_FASE_D;

const { initMemory } = await import('../src/core/index.js');
const { createApiServer, parseTokens } = await import('../src/core/api/server.js');
const { createAdmin } = await import('../src/core/api/admin.js');
const { createReminderStore } = await import('../src/reminders/store.js');
const { routeReminders, scopedReminderStore, limparCorrecoesParaTestes } = await import('../src/reminders/assistant.js');
const { criarFaseD } = await import('../src/core/orquestracao/acoesLocais.js');
const { createApprovalManager } = await import('../src/core/security/approvalManager.js');
await initMemory();

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`  ok   ${name}`); };

const store = createReminderStore({ file: path.join(tmp, 'lembretes.json') });
const faseD = criarFaseD({
  env: { YUI_FASE_D: 'ativo' },
  adaptadores: { lembretes: () => store, listas: () => ({}), memoria: {} },
  aprovacoes: createApprovalManager({ auditFn: () => {}, persistFile: null, env: {} }),
  gravar: async () => {},
});
const dm = (texto) => faseD.processar({ userId: DONO, texto, canal: 'discord', tipoDeCanal: 'dm', ehDono: true, origem: 'direct' });
const dep = { store, env: { YUI_GOOGLE_ESCRITA: '' }, isOwner: (id) => id === DONO };
const visaoDono = (texto) => routeReminders({ text: texto, userId: DONO }, dep);

// API do painel sobre o MESMO armazenamento
const TOKEN = 'owner-token-0123456789';
const relogio = (() => { let t = 0; return () => (t += 60_000); })();
const server = createApiServer({ tokens: parseTokens(`${TOKEN}=${DONO}`), admin: createAdmin({ reminders: { store, compose: async () => 'x', send: async () => true }, relogio }) });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
async function api(method, route, body) {
  const res = await fetch(base + route, { method, headers: { Authorization: `Bearer ${TOKEN}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => null) };
}

console.log('Lembrete do dono: Fase D, visão do dono e painel enxergam o mesmo');

await test('criado pela Fase D: fica sem userId (a convenção do dono) e a confirmação traz a data com o ano', async () => {
  const r = await dm('me lembra amanhã às 10h de pagar a conta');
  assert.equal(r.handled, true); assert.match(r.text, /^Feito: lembrete #\d+ criado para amanhã \(\d{2}\/\d{2}\/\d{4}\) às 10:00 \("pagar a conta"\)/, r.text);
  assert.equal(store.list().length, 1);
  assert.ok(!store.list()[0].userId, 'sem userId, como o da pré-rota do dono');
});

await test('"meus lembretes" (visão do dono) lista o que a Fase D criou', async () => {
  const r = await visaoDono('meus lembretes');
  assert.equal(r.handled, true); assert.match(r.text, /pagar a conta/); assert.match(r.text, new RegExp(`#${store.list()[0].id}\\b`));
  assert.equal(scopedReminderStore(store, DONO, true).list().length, 1);
});

await test('a visão do dono ALTERA (adiar) o lembrete da Fase D, e o painel vê o novo horário', async () => {
  const id = store.list()[0].id; const antes = store.list()[0].at;
  const r = await visaoDono(`adia o lembrete ${id} por 30 minutos`);
  assert.match(r.text, /Adiado/, r.text);
  const depois = store.get(id).at; assert.notEqual(depois, antes);
  const lista = await api('GET', '/v1/admin/reminders');
  assert.equal(lista.status, 200); assert.equal(lista.json.reminders.length, 1);
  assert.equal(lista.json.reminders[0].at, depois, 'o painel mostra o mesmo horário');
  assert.equal(lista.json.reminders[0].text, 'pagar a conta');
  assert.equal(scopedReminderStore(store, DONO, true).get(id).at, depois);
});

await test('a visão do dono CANCELA o lembrete da Fase D', async () => {
  const id = store.list()[0].id;
  const r = await visaoDono(`cancela o lembrete ${id}`);
  assert.match(r.text, /Cancelei/, r.text); assert.equal(store.list().length, 0);
  assert.equal((await api('GET', '/v1/admin/reminders')).json.reminders.length, 0);
});

await test('"terça e quinta" na DM: a pergunta, o "sim" e o painel que muda os dias do MESMO lembrete', async () => {
  limparCorrecoesParaTestes();
  const falar = async (t) => { const d = await dm(t); return d?.handled ? d : visaoDono(t); }; // a ordem da DM: a Fase D primeiro, depois os lembretes
  assert.match((await falar('me lembra terça e quinta às 19h de regar')).text, /É toda semana\? Responde “sim”/); assert.equal(store.list().length, 0);
  assert.match((await falar('sim')).text, /toda terça e quinta às 19:00/); assert.equal(store.list().length, 1);
  const { id, repeat } = store.list()[0]; assert.deepEqual(repeat.dias, [2, 4]);
  assert.equal((await api('POST', `/v1/admin/reminders/${id}/snooze`, { when: 'toda segunda e sexta às 8h' })).status, 200);
  assert.deepEqual(store.get(id).repeat, { kind: 'weekly', weekday: 1, dias: [1, 5], hour: 8, minute: 0 });
  await api('POST', `/v1/admin/reminders/${id}/snooze`, { when: 'toda semana às 10h' }); assert.deepEqual([store.get(id).repeat.dias, store.get(id).repeat.hour], [[1, 5], 10], 'sem dizer o dia, ficam os dele');
  assert.match((await falar(`adia o lembrete ${id} para todo sábado e domingo às 9h`)).text, /todo sábado e domingo às 09:00/); assert.deepEqual(store.get(id).repeat.dias, [6, 0]);
  await falar(`cancela o lembrete ${id}`); assert.equal(store.list().length, 0);
});

await test('criado pela Fase D de novo: o painel adia e cancela o MESMO lembrete', async () => {
  limparCorrecoesParaTestes();
  await dm('me lembra amanhã às 11h de ligar para o dentista');
  assert.equal(store.list().length, 1); const id = store.list()[0].id;
  const painel = (await api('GET', '/v1/admin/reminders')).json.reminders;
  assert.deepEqual(painel.map((x) => [x.id, x.text]), [[id, 'ligar para o dentista']]);
  const s = await api('POST', `/v1/admin/reminders/${id}/snooze`, { minutes: 45 });
  assert.equal(s.status, 200); assert.equal(s.json.reminder.id, id);
  assert.equal(store.get(id).at, s.json.reminder.at, 'o arquivo e o painel concordam');
  assert.match((await visaoDono('meus lembretes')).text, /ligar para o dentista/, 'a visão do dono enxerga o que o painel adiou');
  assert.equal((await api('DELETE', `/v1/admin/reminders/${id}`)).status, 200);
  assert.equal(store.list().length, 0); assert.match((await visaoDono('meus lembretes')).text, /não tem|nenhum|vazi/i);
  assert.equal((await api('DELETE', `/v1/admin/reminders/${id}`)).status, 404);
});

await test('o caminho inverso: criado pela visão do dono ou pelo painel, a Fase D também encontra e altera', async () => {
  limparCorrecoesParaTestes();
  await visaoDono('me lembra amanhã às 9h de comprar pão');
  const viaPainel = await api('POST', '/v1/admin/reminders', { text: 'renovar o seguro', when: 'amanhã às 15h' });
  assert.equal(viaPainel.status, 200);
  assert.equal(store.list().length, 2);
  const lista = await visaoDono('meus lembretes'); // (a Fase D não lista: "meus lembretes" fica com o fluxo da visão do dono)
  assert.equal(lista.handled, true); assert.match(lista.text, /comprar pão/); assert.match(lista.text, /renovar o seguro/);
  const alvo = store.list().find((x) => x.text === 'comprar pão');
  const alt = await dm(`adia o lembrete ${alvo.id} para amanhã às 16h`);
  assert.equal(alt.handled, true, alt.text); assert.match(alt.text, /^Feito: lembrete #\d+ remarcado para amanhã \(\d{2}\/\d{2}\/\d{4}\) às 16:00/, alt.text);
  assert.match((await visaoDono('meus lembretes')).text, /16:00/, 'a visão do dono vê o horário que a Fase D alterou');
  for (const x of store.list()) store.remove(x.id);
});

await test('o lembrete de OUTRA pessoa não aparece na visão do dono, no painel das ações do dono nem é alterado por ela', async () => {
  const alheio = store.add({ text: 'recado do amigo', at: new Date(Date.now() + 3_600_000), userId: OUTRO });
  const meu = store.add({ text: 'meu recado', at: new Date(Date.now() + 3_600_000), userId: null });
  const lista = (await visaoDono('meus lembretes')).text;
  assert.match(lista, /meu recado/); assert.doesNotMatch(lista, /recado do amigo/);
  assert.equal(scopedReminderStore(store, DONO, true).get(alheio.id), null);
  const r = await visaoDono(`cancela o lembrete ${alheio.id}`);
  assert.doesNotMatch(r.text, /Cancelei/, r.text); assert.ok(store.get(alheio.id), 'o do amigo continua lá');
  assert.ok(store.get(meu.id));
});

server.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} testes OK`);
process.exit(0);
