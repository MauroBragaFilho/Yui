// FASE F: migração ADITIVA dos bancos memory-* (doc 04 §2). Idempotente; faz cópia do arquivo ANTES de mudar algo; reversível.
//
// Acrescenta (nada é apagado nem reescrito):
//   memories: classe, confianca, origem, evidencia, projeto, assunto, validado_em, substitui_id, sensibilidade, estado, tipo_v2
//     (tipo_v2 = 'episode' | 'procedure': o CHECK antigo de `type` só aceita os 6 tipos e trocá-lo exigiria recriar a tabela.
//      Os tipos novos gravam type='note' + tipo_v2; quem não conhece a Fase F continua vendo uma "note".)
//   tabela memory_conflitos (id, user_id, memoria_a, memoria_b, detectado_em, resolucao, resolvido_por).
// Com YUI_MEMORIA_V2=off nada lê nem escreve as colunas novas.
//
// REVERTER (docs/inteligencia/F_Memoria_v2.md):
//   1) parar a Yui e restaurar a cópia <banco>.pre-v2-<ts>.db por cima de <banco>.db (e apagar -wal/-shm), ou
//   2) reverterMemoriaV2(db): DROP COLUMN de cada coluna nova + DROP TABLE memory_conflitos (SQLite >= 3.35; sql.js 3.49 e node:sqlite servem).
import fs from 'node:fs';
import path from 'node:path';

export const COLUNAS_V2 = Object.freeze([
  ['classe', 'TEXT'],
  ['confianca', 'REAL'],
  ['origem', 'TEXT'],
  ['evidencia', 'TEXT'],
  ['projeto', 'TEXT'],
  ['assunto', 'TEXT'],
  ['validado_em', 'INTEGER'],
  ['substitui_id', 'INTEGER'],
  ['sensibilidade', "TEXT NOT NULL DEFAULT 'normal'"],
  ['estado', "TEXT NOT NULL DEFAULT 'ativo'"],
  ['tipo_v2', 'TEXT'],
]);

const TABELA_CONFLITOS = `CREATE TABLE IF NOT EXISTS memory_conflitos (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       TEXT    NOT NULL,
  memoria_a     INTEGER NOT NULL,
  memoria_b     INTEGER NOT NULL,
  detectado_em  INTEGER NOT NULL,
  resolucao     TEXT,
  resolvido_por TEXT
)`;

const colunas = (db) => new Set(db.prepare('PRAGMA table_info(memories)').all().map((c) => c.name));
const temTabela = (db, nome) => Boolean(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(nome));

/** Falta algo? (sem mudar nada) */
export function precisaMigrar(db) {
  const tem = colunas(db);
  return COLUNAS_V2.some(([c]) => !tem.has(c)) || !temTabela(db, 'memory_conflitos');
}

/**
 * Aplica a migração. `arquivo`: caminho do .db (para a cópia; sem arquivo no disco, não copia). `antesDaCopia`: ex. checkpoint do WAL.
 * Se a cópia falhar, lança SEM mudar o banco.
 * @returns {{ migrado: boolean, backup: string|null, adicionadas: string[] }}
 */
export function migrarMemoriaV2(db, { arquivo = null, antesDaCopia = null, now = Date.now(), fsImpl = fs } = {}) {
  if (!precisaMigrar(db)) return { migrado: false, backup: null, adicionadas: [] };
  let backup = null;
  if (arquivo && fsImpl.existsSync(arquivo)) {
    try { antesDaCopia?.(); } catch { /* segue: a cópia ainda vale */ }
    const { dir, name } = path.parse(arquivo);
    backup = path.join(dir, `${name}.pre-v2-${now}.db`); // memory-*.db: coberto pelo .gitignore
    fsImpl.copyFileSync(arquivo, backup);
  }
  const tem = colunas(db);
  const adicionadas = [];
  // Tudo numa transação: se um ALTER falhar no meio, nada fica pela metade (e a próxima subida não copia um banco meio alterado).
  const aplicar = () => {
    for (const [c, tipo] of COLUNAS_V2) {
      if (tem.has(c)) continue;
      db.prepare(`ALTER TABLE memories ADD COLUMN ${c} ${tipo}`).run();
      adicionadas.push(c);
    }
    db.prepare(TABELA_CONFLITOS).run();
  };
  if (typeof db.transaction === 'function') db.transaction(aplicar)();
  else aplicar();
  return { migrado: true, backup, adicionadas };
}

/** Desfaz a migração no próprio banco (as colunas antigas e seus dados ficam intactos). Idempotente. */
export function reverterMemoriaV2(db) {
  const tem = colunas(db);
  const removidas = [];
  for (const [c] of [...COLUNAS_V2].reverse()) {
    if (!tem.has(c)) continue;
    db.prepare(`ALTER TABLE memories DROP COLUMN ${c}`).run();
    removidas.push(c);
  }
  db.prepare('DROP TABLE IF EXISTS memory_conflitos').run();
  return { removidas };
}
