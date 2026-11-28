// FASE H: sincronização da fila offline do app (src/core/sync/syncOffline.js + POST /v1/sync/acoes). Sem rede real (só 127.0.0.1), sem Discord,
// sem IA: armazenamentos em memória e gravador da fachada em memória.
//  aplica pela fachada (ferramentas da Fase D), na ordem; idempotente (replay não duplica); conflito devolvido com o motivo; classe 3+ recusada;
//  expirada/inválida recusada; só o dono; YUI_SYNC_OFFLINE off (padrão) = rota desligada (404).
// Execução: npm run test:sync-offline   (node tests/test-sync-offline.js)
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const repoRoot = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-sync-'));
Object.assign(process.env, {
  DATABASE_DIR: path.join(tmp, 'db'), YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: '111111111111111111', YUI_TRUSTED_IDS: '',
  YUI_MEMORY_ENABLED: 'false', YUI_ALERTS: 'false', LOG_LEVEL: 'error', YUI_APPROVALS_FILE: '', YUI_REMINDERS_FILE: path.join(tmp, 'lembretes.json'),
  YUI_FACHADA_LOG: path.join(tmp, 'fachada.jsonl'),
});
delete process.env.YUI_SYNC_OFFLINE;
fs.mkdirSync(path.join(tmp, 'db'), { recursive: true });

const imp = (rel) => import(pathToFileURL(path.join(repoRoot, rel)).href);
const { criarSyncOffline, modoSyncOffline, criarRegistroDeIds, MAX_ACOES_POR_ENVIO } = await imp('src/core/sync/syncOffline.js');
const { criarRegistroDaFaseD, criarExecutor } = await imp('src/core/orquestracao/acoesLocais.js');
const { createApiServer, parseTokens } = await imp('src/core/api/server.js');

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (err) { failures.push(name); console.log(`  FALHA ${name}\n       ${String(err?.message ?? err).slice(0, 400)}`); }
}
const section = (t) => console.log(`\n${t}`);
const DONO = '111111111111111111';
const T0 = Date.parse('2026-11-28T12:00:00Z');

function armazenamentos() {
  let next = 1; let lem = []; const listas = new Map(); let mem = []; let memNext = 1; const c = { escritas: 0 };
  return {
    c,
    lembretes: () => ({
      add: ({ text, at, repeat, userId }) => { c.escritas++; const r = { id: next++, text, at: new Date(at).toISOString(), repeat, userId }; lem.push(r); return { ...r }; },
      get: (id) => { const r = lem.find((x) => x.id === Number(id)); return r ? { ...r } : null; },
      remove: (id) => { c.escritas++; const n = lem.length; lem = lem.filter((x) => x.id !== Number(id)); return lem.length !== n; },
      reschedule: (id, at) => { c.escritas++; const r = lem.find((x) => x.id === Number(id)); if (r) r.at = new Date(at).toISOString(); return r; },
      list: () => lem.map((r) => ({ ...r })),
      findByText: () => [],
    }),
    listas: () => ({
      getList: async (u, n) => { const l = listas.get(n.toLowerCase()); return l ? { name: l.name, items: l.items.map((i) => ({ text: i.text })) } : null; },
      addItems: async (u, n, items) => { c.escritas++; const k = n.toLowerCase(); if (!listas.has(k)) listas.set(k, { name: n, items: [] }); const l = listas.get(k); let added = 0; for (const it of items) if (!l.items.some((x) => x.text.toLowerCase() === it.toLowerCase())) { l.items.push({ text: it }); added++; } return { name: l.name, added, total: l.items.length }; },
      removeItem: async (u, n, which) => { const l = listas.get(n.toLowerCase()); const i = l ? l.items.findIndex((x) => x.text.toLowerCase() === String(which).toLowerCase()) : -1; if (i < 0) throw Object.assign(new Error('Não achei esse item.'), { name: 'ListError' }); c.escritas++; const [g] = l.items.splice(i, 1); return { name: l.name, removed: g.text, total: l.items.length }; },
      clearList: async () => { throw new Error('não deveria ser chamado'); },
      deleteList: async () => { throw new Error('não deveria ser chamado'); },
    }),
    memoria: {
      lembrar: async (u, t) => { c.escritas++; mem.push({ id: memNext++, content: t }); },
      esquecer: async (u, id) => { c.escritas++; mem = mem.filter((m) => m.id !== id); },
      esquecerTudo: async () => { c.escritas++; const n = mem.length; mem = []; return n; },
      listar: async () => mem.map((m) => ({ ...m })),
    },
    _lem: () => lem, _listas: listas, _mem: () => mem,
  };
}

function montar() {
  const relogio = { t: T0 };
  const agora = () => relogio.t;
  const adapt = armazenamentos();
  const linhas = [];
  const s = criarSyncOffline({ env: {}, registro: criarRegistroDaFaseD(), executar: criarExecutor(adapt), gravar: async (l) => { linhas.push(l); }, agora });
  const dono = (acoes) => s.aplicar({ userId: DONO, papel: 'OWNER' }, acoes);
  return { s, dono, adapt, linhas, relogio };
}
const acao = (toolId, params, criadaEm = T0 - 60_000, id = crypto.randomUUID()) => ({ id, toolId, params, criadaEm });

section('0. Chave');
await test('padrão off; só "ativo" liga', () => {
  assert.equal(modoSyncOffline({}), 'off'); assert.equal(modoSyncOffline({ YUI_SYNC_OFFLINE: 'sim' }), 'off'); assert.equal(modoSyncOffline({ YUI_SYNC_OFFLINE: ' Ativo ' }), 'ativo');
});

section('1. Aplica pela fachada, na ordem');
await test('lembrete, lista e nota são aplicados e cada um passou pela fachada (Security + Runtime)', async () => {
  const { dono, adapt, linhas } = montar();
  const r = await dono([
    acao('lista.adicionar', { lista: 'mercado', itens: ['pão'] }, T0 - 30_000),
    acao('lembrete.criar', { texto: 'dentista', quando: '2026-11-29T13:00:00Z' }, T0 - 50_000),
    acao('memoria.lembrar', { texto: 'gosto de café' }, T0 - 10_000),
  ]);
  assert.equal(r.aplicadas.length, 3); assert.deepEqual(r.naoAplicadas, []);
  assert.deepEqual(r.aplicadas.map((a) => a.toolId), ['lembrete.criar', 'lista.adicionar', 'memoria.lembrar'], 'ordem do carimbo de tempo');
  assert.equal(adapt._lem().length, 1); assert.equal(adapt._mem().length, 1); assert.equal(adapt._listas.get('mercado').items.length, 1);
  assert.equal(linhas.length, 3); assert.ok(linhas.every((l) => l.ponto === 'syncOffline' && l.executou === true && l.decisao === 'allow' && l.canal === 'android'));
});
await test('na ordem: criar e depois cancelar o mesmo lembrete (o segundo vê o efeito do primeiro)', async () => {
  const { dono, adapt } = montar();
  const r = await dono([acao('lembrete.criar', { texto: 'x', quando: '2026-11-29T13:00:00Z' }, T0 - 2000), acao('lembrete.cancelar', { id: 1 }, T0 - 1000)]);
  assert.equal(r.aplicadas.length, 2); assert.equal(adapt._lem().length, 0);
});

section('2. Idempotência (replay não duplica)');
await test('reenviar a mesma fila não grava de novo', async () => {
  const { dono, adapt } = montar();
  const fila = [acao('lembrete.criar', { texto: 'pagar conta', quando: '2026-11-29T13:00:00Z' }), acao('lista.adicionar', { lista: 'casa', itens: ['lâmpada'] })];
  const r1 = await dono(fila); const antes = adapt.c.escritas;
  const r2 = await dono(fila);
  assert.equal(r1.aplicadas.length, 2); assert.equal(r2.aplicadas.length, 2); assert.ok(r2.aplicadas.every((a) => a.replay === true));
  assert.equal(adapt.c.escritas, antes, 'nenhuma escrita a mais'); assert.equal(adapt._lem().length, 1);
});
await test('id repetido no mesmo envio: só o primeiro vale', async () => {
  const { dono, adapt } = montar();
  const a = acao('memoria.lembrar', { texto: 'n1' });
  const r = await dono([a, { ...a }]);
  assert.equal(r.aplicadas.length, 1); assert.equal(r.naoAplicadas[0].tipo, 'duplicada'); assert.equal(adapt._mem().length, 1);
});
await test('registro de ids esquece depois do prazo (teto e prazo configuráveis)', () => {
  let t = 0; const reg = criarRegistroDeIds({ prazoMs: 10, max: 2, agora: () => t });
  reg.guardar('a', 1); t = 5; assert.equal(reg.obter('a'), 1); t = 20; assert.equal(reg.obter('a'), null);
  reg.guardar('b', 1); reg.guardar('c', 1); reg.guardar('d', 1); assert.equal(reg.tamanho(), 2);
});

section('3. Conflitos e recusas devolvidos');
await test('lembrete já cancelado e item já tirado: conflito com o motivo; o resto segue', async () => {
  const { dono, adapt } = montar();
  await dono([acao('lembrete.criar', { texto: 'x', quando: '2026-11-29T13:00:00Z' })]);
  adapt._lem().length = 0; // cancelado no servidor enquanto o app estava offline
  const r = await dono([acao('lembrete.cancelar', { id: 1 }, T0 - 3000), acao('lista.remover', { lista: 'nada', item: 'pão' }, T0 - 2000), acao('memoria.lembrar', { texto: 'ok' }, T0 - 1000)]);
  assert.equal(r.aplicadas.length, 1); assert.equal(r.naoAplicadas.length, 2);
  assert.ok(r.naoAplicadas.every((n) => n.tipo === 'conflito' && n.motivo.startsWith('conflito:')), JSON.stringify(r.naoAplicadas));
  assert.match(r.naoAplicadas[0].motivo, /Não achei o lembrete 1/);
});
await test('conflito também é idempotente: o replay devolve a mesma recusa sem tentar de novo', async () => {
  const { dono, adapt } = montar();
  const a = acao('lembrete.cancelar', { id: 99 });
  const r1 = await dono([a]); const e = adapt.c.escritas; const r2 = await dono([a]);
  assert.equal(r1.naoAplicadas[0].tipo, 'conflito'); assert.equal(r2.naoAplicadas[0].tipo, 'conflito'); assert.equal(r2.naoAplicadas[0].replay, true); assert.equal(adapt.c.escritas, e);
});
await test('classe 3+ NUNCA entra pela fila offline (precisa de conexão)', async () => {
  const { dono, adapt, linhas } = montar();
  const r = await dono([acao('lembrete.cancelar_todos', {}), acao('lista.apagar', { lista: 'mercado' }), acao('memoria.esquecer_tudo', {})]);
  assert.equal(r.aplicadas.length, 0); assert.ok(r.naoAplicadas.every((n) => n.tipo === 'precisa-conexao'));
  assert.equal(adapt.c.escritas, 0); assert.equal(linhas.length, 0, 'nem chega à fachada');
});
await test('inválidas: sem uuid, sem carimbo, futura, expirada (>7 dias), desconhecida, parâmetros errados', async () => {
  const { dono, adapt } = montar();
  const r = await dono([
    { id: 'abc', toolId: 'memoria.lembrar', params: { texto: 'a' }, criadaEm: T0 },
    { id: crypto.randomUUID(), toolId: 'memoria.lembrar', params: { texto: 'a' } },
    acao('memoria.lembrar', { texto: 'a' }, T0 + 60 * 60_000),
    acao('memoria.lembrar', { texto: 'a' }, T0 - 8 * 24 * 60 * 60_000),
    acao('discord.banir', {}),
    acao('memoria.lembrar', [1]),
  ]);
  assert.equal(r.aplicadas.length, 0); assert.equal(r.naoAplicadas.length, 6); assert.ok(r.naoAplicadas.every((n) => n.tipo === 'invalida'), JSON.stringify(r.naoAplicadas));
  assert.match(r.naoAplicadas.find((n) => /expirada/.test(n.motivo)).motivo, /7 dias/);
  assert.equal(adapt.c.escritas, 0);
});
await test('parâmetros que a Security rejeita viram "recusada" com o motivo', async () => {
  const { dono, adapt } = montar();
  const r = await dono([acao('lembrete.criar', { texto: 'sem quando' })]);
  assert.equal(r.naoAplicadas[0].tipo, 'recusada'); assert.match(r.naoAplicadas[0].motivo, /parâmetros inválidos/); assert.equal(adapt.c.escritas, 0);
});
await test('só o dono; lista obrigatória; teto por envio', async () => {
  const { s } = montar();
  await assert.rejects(s.aplicar({ userId: '222', papel: 'MEMBER' }, []), (e) => e.status === 403);
  await assert.rejects(s.aplicar({ userId: DONO, papel: 'OWNER' }, 'x'), (e) => e.status === 400);
  await assert.rejects(s.aplicar({ userId: DONO, papel: 'OWNER' }, Array.from({ length: MAX_ACOES_POR_ENVIO + 1 }, () => acao('memoria.lembrar', { texto: 'a' }))), (e) => e.status === 413);
});

await test('revisão: falha temporária do armazenamento não vira conflito guardado; o reenvio aplica', async () => {
  const { dono, adapt } = montar();
  const add = adapt.lembretes; let falhar = true;
  adapt.lembretes = () => { const o = add(); const a0 = o.add; o.add = (x) => { if (falhar) throw new Error('EBUSY'); return a0(x); }; return o; };
  const a = acao('lembrete.criar', { texto: 'dentista', quando: '2026-11-29T13:00:00Z' });
  const r1 = await dono([a]);
  assert.equal(r1.aplicadas.length, 0); assert.equal(r1.naoAplicadas[0].tipo, 'tentar-de-novo');
  falhar = false;
  const r2 = await dono([a]);
  assert.equal(r2.aplicadas.length, 1, JSON.stringify(r2)); assert.equal(r2.aplicadas[0].replay, false); assert.equal(adapt._lem().length, 1);
});
await test('revisão: só a lista fixa de ações entra (classe <= 2 fora da lista é recusada sem chegar à fachada)', async () => {
  const { dono, linhas } = montar();
  const r = await dono([acao('lista.limpar', { lista: 'mercado' }), acao('download_video', { url: 'x' })]);
  assert.equal(r.aplicadas.length, 0); assert.ok(r.naoAplicadas.every((n) => n.tipo === 'invalida' || n.tipo === 'precisa-conexao'));
  assert.equal(linhas.length, 0);
});
await test('revisão: carimbo inválido no meio não inverte a ordem das válidas', async () => {
  const { dono, adapt } = montar();
  const r = await dono([acao('lembrete.cancelar', { id: 1 }, T0 - 1000), acao('memoria.lembrar', { texto: 'y' }, 'lixo'), acao('lembrete.criar', { texto: 'x', quando: '2026-11-29T13:00:00Z' }, T0 - 2000)]);
  assert.equal(r.aplicadas.length, 2, JSON.stringify(r)); assert.equal(adapt._lem().length, 0); assert.equal(r.naoAplicadas.length, 1);
});

section('4. Rota POST /v1/sync/acoes');
const OWNER_TOKEN = 'owner-token-sync-0123456789'; const MEMBER_TOKEN = 'member-token-sync-0123456789';
async function comServidor(fn) {
  const chamadas = [];
  const dublê = { aplicar: async (quem, acoes) => { chamadas.push({ quem, acoes }); return { aplicadas: [], naoAplicadas: [{ id: 'x', toolId: 't', motivo: 'conflito: teste', tipo: 'conflito' }] }; } };
  const server = createApiServer({ tokens: parseTokens(`${OWNER_TOKEN}=${DONO},${MEMBER_TOKEN}=222`), syncOffline: dublê });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (token, body) => fetch(`${base}/v1/sync/acoes`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try { await fn({ post, chamadas }); } finally { await new Promise((r) => server.close(r)); }
}
await test('off (padrão): 404 e nada é chamado', async () => {
  delete process.env.YUI_SYNC_OFFLINE;
  await comServidor(async ({ post, chamadas }) => { const r = await post(OWNER_TOKEN, { acoes: [] }); assert.equal(r.status, 404); assert.equal(chamadas.length, 0); });
});
await test('ativo: o dono recebe a lista do que não foi aplicado; membro leva 403; sem token 401', async () => {
  process.env.YUI_SYNC_OFFLINE = 'ativo';
  try {
    await comServidor(async ({ post, chamadas }) => {
      const r = await post(OWNER_TOKEN, { acoes: [{ id: 'a' }] }); assert.equal(r.status, 200);
      const j = await r.json(); assert.equal(j.naoAplicadas[0].tipo, 'conflito'); assert.equal(chamadas[0].quem.papel, 'OWNER'); assert.equal(chamadas[0].quem.userId, DONO);
      assert.equal((await post(MEMBER_TOKEN, { acoes: [] })).status, 403);
      assert.equal((await post('errado-errado-errado', { acoes: [] })).status, 401);
      assert.equal(chamadas.length, 1);
    });
  } finally { delete process.env.YUI_SYNC_OFFLINE; }
});

console.log(`\n${passed} ok, ${failures.length} falha(s)`);
fs.rmSync(tmp, { recursive: true, force: true });
if (failures.length) process.exit(1);
