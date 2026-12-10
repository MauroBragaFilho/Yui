// B2.7: contrato da interface MemoryStore contra o adaptador do motor atual, em pasta temporária (nunca toca em banco real).
// Roda 2x: sql.js e node:sqlite/WAL (YUI_DB_NATIVE), ambos no mesmo processo. Depois, um mini benchmark NÃO bloqueante
// (só registra tempos; nunca falha por tempo). npm run test:memorystore
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'memstore-'));
process.env.DATABASE_DIR = tmp;
process.env.YUI_AUDIT_FILE = path.join(tmp, 'audit.jsonl');
process.env.YUI_MEMORY_ENABLED = 'true';
process.env.MEMORY_RETENTION_DAYS = '30';
delete process.env.YUI_DB_OWNER_ROLE;
delete process.env.YUI_DB_NATIVE;

const { OPERACOES, validarAdaptador } = await import('../src/core/memory/memoryStore.js');
const { criarAdaptadorSqlJs } = await import('../src/core/memory/adaptadores/sqljs.js');
// a variante "exige node:sqlite" (antes nodesqlite.js, removido por não ter quem a use em produção) é o mesmo adaptador com `motorEsperado: 'native'`
const criarAdaptadorNodeSqlite = () => criarAdaptadorSqlJs({ nome: 'native', motorEsperado: 'native' });
const { getDbWrapper } = await import('../src/database/db.js');
const { ROLES, MEMORY_SCOPES } = await import('../src/core/permissions.js');

const DAY = 86400000;
const pub = (id) => ({ userId: id, role: ROLES.MEMBER, memoryScope: MEMORY_SCOPES.PUBLIC, platform: 'discord' });
const dono = { userId: '1', role: ROLES.OWNER, memoryScope: MEMORY_SCOPES.PERSONAL, platform: 'discord' };
const A = '222222222222222222';
const B = '333333333333333333';

async function contrato(store, motorEsperado) {
  validarAdaptador(store);
  for (const op of OPERACOES) assert.equal(typeof store[op], 'function', op);
  await store.init();
  await store.init(); // idempotente
  assert.equal(store.engine, motorEsperado);

  // put / get / query / list
  const r1 = store.put(pub(A), { content: 'gosta de arknights e de café', tags: ['jogo'], importance: 3 });
  assert.ok(r1.id > 0 && r1.deduplicated === false);
  const lido = store.get(pub(A), r1.id);
  assert.equal(lido.content, 'gosta de arknights e de café');
  assert.ok(lido.expires_at > Date.now() + 29 * DAY, 'terceiro: prazo de ~30 dias');
  const dup = store.put(pub(A), { content: 'GOSTA de arknights e de café' });
  assert.equal(dup.deduplicated, true, 'mesmo texto normalizado não vira outra linha');
  assert.equal(store.list(pub(A)).length, 1);
  store.put(pub(A), { type: 'preference', content: 'prefere respostas curtas' });
  const achados = store.query(pub(A), { query: 'arknights' });
  assert.equal(achados.length, 1);
  assert.match(achados[0].content, /arknights/);
  assert.equal(store.query(pub(A), { query: '', type: 'preference' }).length, 1);
  assert.throws(() => store.put(pub(A), { content: '   ' }), /vazio/);
  assert.throws(() => store.put(pub(A), { type: 'xyz', content: 'a' }), /inválido/);

  // isolamento por usuário
  const rb = store.put(pub(B), { content: 'segredo do B sobre arknights' });
  assert.equal(store.get(pub(A), rb.id), null, 'A não lê a memória do B pelo id');
  assert.ok(!store.query(pub(A), { query: 'arknights' }).some((m) => m.id === rb.id), 'query do A não traz a do B');
  assert.equal(store.delete(pub(A), rb.id), false, 'A não apaga a memória do B');
  assert.ok(store.get(pub(B), rb.id));

  // isolamento por escopo: o dono é pessoal, permanente e invisível aos terceiros
  const rd = store.put(dono, { content: 'meu projeto arknights pessoal' });
  assert.ok(![store.get(pub(A), rd.id)?.content].includes('meu projeto arknights pessoal'), 'ids são por banco: o conteúdo do dono não aparece para o A');
  assert.equal(store.get(dono, rd.id).expires_at, null, 'dono: nunca expira');
  assert.ok(store.query(pub(A), { query: 'pessoal' }).length === 0);

  // transação (um banco): reverte tudo se falhar
  const antes = store.list(pub(B)).length;
  assert.throws(() => store.transaction('public', () => {
    getDbWrapper('memory-discord').prepare('DELETE FROM memories WHERE user_id = ?').run(B);
    throw new Error('falha de propósito');
  }), /falha de propósito/);
  assert.equal(store.list(pub(B)).length, antes, 'rollback devolveu as linhas');
  assert.equal(store.transaction('public', () => 42), 42);
  assert.throws(() => store.transaction('nada', () => 1), /Escopo desconhecido/);

  // expiração de 30 dias: o vencido some da leitura e o expire() remove; o dono permanece
  const velho = store.put(pub(B), { content: 'lembrança antiga do B' });
  getDbWrapper('memory-discord').prepare('UPDATE memories SET expires_at = ? WHERE id = ?').run(Date.now() - 1000, velho.id);
  assert.equal(store.get(pub(B), velho.id), null, 'vencida: não é lida');
  assert.ok(!store.list(pub(B)).some((m) => m.id === velho.id));
  assert.ok(!store.query(pub(B), { query: 'antiga' }).length);
  assert.ok(store.expire() >= 1, 'expire() removeu a vencida');
  assert.equal(getDbWrapper('memory-discord').prepare('SELECT COUNT(*) AS n FROM memories WHERE id = ?').get(velho.id).n, 0);
  // usuário inativo há mais de 30 dias sai de memory_users
  getDbWrapper('memory-discord').prepare('UPDATE memory_users SET last_seen = ? WHERE user_id = ?').run(Date.now() - 31 * DAY, B);
  store.expire();
  assert.equal(getDbWrapper('memory-discord').prepare('SELECT COUNT(*) AS n FROM memory_users WHERE user_id = ?').get(B).n, 0);
  assert.ok(store.get(dono, rd.id), 'o dono permanece depois do expire()');

  // saúde e estatísticas
  const h = store.health();
  assert.equal(h.ok, true);
  assert.equal(h.engine, motorEsperado);
  assert.equal(h.dbs.personal.open && h.dbs.public.open, true);
  const st = store.stats();
  assert.equal(st.length, 2);
  assert.ok(st.every((s) => s.engine === motorEsperado));
  assert.ok(!JSON.stringify(st).includes('arknights'), 'estatística nunca carrega texto');

  // apagar: uma e tudo
  assert.equal(store.delete(pub(A), r1.id), true);
  assert.equal(store.get(pub(A), r1.id), null);
  assert.ok(store.deleteAll(pub(A)) >= 1);
  assert.equal(store.list(pub(A)).length, 0);
  assert.ok(store.get(dono, rd.id), 'apagar o A não toca no dono');
  assert.equal(store.deleteAll(dono) >= 1, true);

  assert.equal(store.close(), 2);
  assert.equal(store.health().ok, false, 'fechado: saúde acusa');
}

// ── 1) sql.js (o padrão de hoje) ──
await contrato(criarAdaptadorSqlJs(), 'sqljs');
console.log('  [sqljs] contrato OK');

// a variante com motorEsperado 'native' recusa abrir sem YUI_DB_NATIVE (não migra por acidente)
await assert.rejects(() => criarAdaptadorNodeSqlite().init(), /Motor esperado/);
const dbApi = await import('../src/database/db.js');
dbApi.closeAllDatabases();

// ── 2) node:sqlite com WAL, no mesmo processo: fecha, apaga os arquivos temporários e reabre com YUI_DB_NATIVE (o motor é decidido na abertura) ──
for (const f of fs.readdirSync(tmp)) if (f.startsWith('memory-')) fs.rmSync(path.join(tmp, f), { force: true });
process.env.YUI_DB_NATIVE = 'memory-personal,memory-discord';
await contrato(criarAdaptadorNodeSqlite(), 'native');
console.log('  [native] contrato OK');
dbApi.closeAllDatabases();
delete process.env.YUI_DB_NATIVE;

// ── 3) mini benchmark NÃO bloqueante: só registra, nunca falha por tempo ──
try {
  const N = Number(process.env.MEMSTORE_BENCH_N || 200);
  const SCHEMA = 'CREATE TABLE IF NOT EXISTS m (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, content TEXT, updated_at INTEGER);';
  process.env.YUI_DB_NATIVE = 'bench-native';
  const resultado = {};
  for (const [motor, nome] of [['sqljs', 'bench-sqljs'], ['node:sqlite+WAL', 'bench-native']]) {
    await dbApi.initDatabase(nome, SCHEMA);
    const db = dbApi.getDbWrapper(nome);
    const texto = 'lembrança de teste '.repeat(10);
    const rss0 = process.memoryUsage().rss;
    let t = performance.now();
    for (let i = 0; i < N; i++) db.prepare('INSERT INTO m (user_id, content, updated_at) VALUES (?, ?, ?)').run('u' + (i % 20), texto + i, Date.now());
    const escritaMs = performance.now() - t;
    t = performance.now();
    for (let i = 0; i < N; i++) db.prepare('SELECT * FROM m WHERE user_id = ? ORDER BY updated_at DESC LIMIT 8').all('u' + (i % 20));
    const leituraMs = performance.now() - t;
    resultado[motor] = {
      escrita_ms_por_op: Math.round((escritaMs / N) * 1000) / 1000,
      leitura_ms_por_op: Math.round((leituraMs / N) * 1000) / 1000,
      rss_delta_mb: Math.round((process.memoryUsage().rss - rss0) / 1048576 * 10) / 10,
      db_bytes: fs.statSync(path.join(tmp, nome + '.db')).size,
      wal_bytes: fs.existsSync(path.join(tmp, nome + '.db-wal')) ? fs.statSync(path.join(tmp, nome + '.db-wal')).size : 0,
    };
  }
  console.log(`  [benchmark informativo, N=${N}, disco do temp: ${tmp}]`);
  console.log('  ' + JSON.stringify(resultado));
} catch (err) {
  console.log(`  [benchmark ignorado: ${err.message}]`);
}

try { dbApi.closeAllDatabases(); fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* o temp do SO limpa */ }
console.log('test-memorystore: OK');
