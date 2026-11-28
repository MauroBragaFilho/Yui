// Adaptador do motor ATUAL para a interface MemoryStore (src/core/memory/memoryStore.js).
// Camada fina por cima de store.js e db.js: não muda comportamento nem quem chama hoje. O motor de cada banco (sql.js ou
// node:sqlite/WAL) é decidido pelo db.js via YUI_DB_NATIVE; o adaptador só REPORTA o motor (health/engine).
// Pasta dos bancos: DATABASE_DIR (config); os testes apontam para uma pasta temporária.
import * as store from '../store.js';
import { validarAdaptador } from '../memoryStore.js';
import { databaseStats, getDatabaseEngine, getDbWrapper, closeDatabase } from '../../../database/db.js';
import { MEMORY_SCOPES } from '../../permissions.js';

const DB = Object.freeze({ personal: 'memory-personal', public: 'memory-discord' });

/** Mesma regra do dbFor() do store.js (o escopo vem do principal já resolvido). */
function dbDe(p) {
  if (!p?.userId) throw new Error('Contexto sem userId.');
  return p.memoryScope === MEMORY_SCOPES.PERSONAL ? { name: DB.personal, personal: true } : { name: DB.public, personal: false };
}

export function criarAdaptadorSqlJs({ nome = 'sqljs', motorEsperado = null } = {}) {
  const adaptador = {
    get engine() { return getDatabaseEngine(DB.public) === 'native' ? 'native' : getDatabaseEngine(DB.public) ?? nome; },

    async init() {
      await store.initMemory();
      const motor = getDatabaseEngine(DB.public);
      if (motorEsperado && motor !== motorEsperado) {
        throw new Error(`Motor esperado "${motorEsperado}", mas o banco abriu em "${motor}" (confira YUI_DB_NATIVE).`);
      }
    },

    put(p, rec) {
      const r = store.remember(p, rec);
      // O wrapper do db.js só devolve { changes }: o id vem da linha mais recente do próprio usuário.
      const { name } = dbDe(p);
      const row = getDbWrapper(name).prepare('SELECT id FROM memories WHERE user_id = ? ORDER BY updated_at DESC, id DESC LIMIT 1').get(p.userId);
      return { id: row?.id ?? null, deduplicated: r.deduplicated === true };
    },

    get(p, id) {
      const { name, personal } = dbDe(p);
      const row = getDbWrapper(name).prepare('SELECT * FROM memories WHERE id = ? AND user_id = ?').get(Number(id), p.userId);
      if (!row) return null;
      if (!personal && row.expires_at != null && row.expires_at <= Date.now()) return null;
      return row;
    },

    query(p, { query = '', limit = 8, type = null } = {}) {
      return store.recall(p, query, { limit, type });
    },

    list(p, { limit = 50 } = {}) {
      return store.listMemories(p, { limit });
    },

    expire() {
      return store.purgeExpired();
    },

    delete(p, id) {
      return store.forget(p, Number(id));
    },

    deleteAll(p) {
      return store.forgetAll(p);
    },

    transaction(scope, fn) {
      const name = DB[scope];
      if (!name) throw new Error(`Escopo desconhecido: ${scope}`);
      return getDbWrapper(name).transaction(fn)();
    },

    health() {
      const todas = databaseStats();
      const dbs = {};
      for (const [escopo, name] of Object.entries(DB)) {
        const s = todas.find((x) => x.name === name);
        dbs[escopo] = { open: s?.open === true, engine: s?.engine ?? null, sizes: s?.sizes ?? { db: 0, wal: 0, shm: 0 } };
      }
      const ok = Object.values(dbs).every((d) => d.open);
      return { ok, engine: dbs.public.engine ?? dbs.personal.engine, dbs };
    },

    stats() {
      return databaseStats().filter((s) => Object.values(DB).includes(s.name));
    },

    close() {
      let n = 0;
      for (const name of Object.values(DB)) if (closeDatabase(name)) n += 1;
      return n;
    },
  };
  return validarAdaptador(adaptador);
}
