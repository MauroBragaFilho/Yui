// FASE E: o banco tarefas.db (node:sqlite com WAL, aberto pelo src/database/db.js; dono = cérebro em src/database/owners.js).
// Objetivos, tarefas, passos, dependências, evidências e a cota diária de IA de fundo. Toda mudança de estado passa por `mudarEstado`, que
// confere a transição (estado inválido ou salto proibido lança) e grava o registro (RF-14) na mesma transação.
// Nada aqui guarda texto bruto de resultado: evidência = resumo curto gerado pelo código + hash.
import crypto from 'node:crypto';
import { initDatabase, getDbWrapper, closeDatabase } from '../../database/db.js';

export const NOME_DO_BANCO = 'tarefas';

export const ESTADOS = Object.freeze({
  PROPOSTA: 'proposta', AGUARDANDO_APROVACAO: 'aguardando_aprovacao', PRONTA: 'pronta', EXECUTANDO: 'executando', VERIFICANDO: 'verificando',
  CONCLUIDA: 'concluida', BLOQUEADA: 'bloqueada', AGUARDANDO_DEPENDENCIA: 'aguardando_dependencia', FALHOU: 'falhou', CANCELADA: 'cancelada', PAUSADA: 'pausada',
});
const E = ESTADOS;
export const ROTULOS = Object.freeze({
  proposta: 'proposta', aguardando_aprovacao: 'aguardando aprovação', pronta: 'pronta', executando: 'executando', verificando: 'verificando',
  concluida: 'concluída', bloqueada: 'bloqueada', aguardando_dependencia: 'aguardando dependência', falhou: 'falhou', cancelada: 'cancelada', pausada: 'pausada',
});

/** Transições permitidas (de -> para). Terminais: concluída e cancelada. */
export const TRANSICOES = Object.freeze({
  proposta: [E.AGUARDANDO_APROVACAO, E.CANCELADA],
  aguardando_aprovacao: [E.PRONTA, E.AGUARDANDO_DEPENDENCIA, E.CANCELADA],
  pronta: [E.EXECUTANDO, E.PAUSADA, E.CANCELADA, E.AGUARDANDO_DEPENDENCIA, E.BLOQUEADA],
  aguardando_dependencia: [E.PRONTA, E.PAUSADA, E.CANCELADA, E.BLOQUEADA],
  executando: [E.VERIFICANDO, E.BLOQUEADA, E.FALHOU, E.PAUSADA, E.PRONTA, E.CANCELADA],
  verificando: [E.EXECUTANDO, E.CONCLUIDA, E.PRONTA, E.FALHOU, E.BLOQUEADA, E.PAUSADA, E.CANCELADA],
  bloqueada: [E.PRONTA, E.CANCELADA, E.FALHOU],
  pausada: [E.PRONTA, E.AGUARDANDO_DEPENDENCIA, E.CANCELADA],
  falhou: [E.PRONTA, E.CANCELADA],
  concluida: [],
  cancelada: [],
});
export const TERMINAIS = Object.freeze([E.CONCLUIDA, E.CANCELADA]);

/** Classificação dos impedimentos (RF-09). */
export const DIAGNOSTICOS = Object.freeze(['permissao', 'dado_ausente', 'servico_fora', 'erro', 'limite_recurso', 'decisao_do_dono']);

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS objetivos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, titulo TEXT NOT NULL, dono TEXT NOT NULL, escopo TEXT NOT NULL DEFAULT '[]', importancia INTEGER NOT NULL DEFAULT 1,
  prazo INTEGER, canal TEXT NOT NULL DEFAULT 'discord', tipo_canal TEXT, estado TEXT NOT NULL, motivo TEXT, origem TEXT NOT NULL DEFAULT 'dono', ref TEXT,
  criado_em INTEGER NOT NULL, atualizado_em INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tarefas (
  id INTEGER PRIMARY KEY AUTOINCREMENT, objetivo_id INTEGER NOT NULL, titulo TEXT NOT NULL, estado TEXT NOT NULL, motivo TEXT, importancia INTEGER,
  prazo INTEGER, intervalo_ms INTEGER, proxima_em INTEGER, tentativas INTEGER NOT NULL DEFAULT 0, de_fundo INTEGER NOT NULL DEFAULT 1,
  criado_em INTEGER NOT NULL, atualizado_em INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tarefas_estado ON tarefas(estado);
CREATE TABLE IF NOT EXISTS passos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tarefa_id INTEGER NOT NULL, n INTEGER NOT NULL, tool_id TEXT NOT NULL, params TEXT NOT NULL DEFAULT '{}',
  estado TEXT NOT NULL DEFAULT 'pendente', atualizado_em INTEGER NOT NULL, UNIQUE(tarefa_id, n)
);
CREATE TABLE IF NOT EXISTS dependencias (tarefa_id INTEGER NOT NULL, depende_de INTEGER NOT NULL, PRIMARY KEY (tarefa_id, depende_de));
CREATE TABLE IF NOT EXISTS evidencias (
  id INTEGER PRIMARY KEY AUTOINCREMENT, objetivo_id INTEGER, tarefa_id INTEGER, passo_n INTEGER, tipo TEXT NOT NULL, resumo TEXT, hash TEXT, ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_evid_tarefa ON evidencias(tarefa_id);
CREATE TABLE IF NOT EXISTS cota (dia TEXT PRIMARY KEY, chamadas INTEGER NOT NULL DEFAULT 0);
`;

export const hashDoTexto = (v) => crypto.createHash('sha256').update(String(v ?? '')).digest('hex').slice(0, 16);
const curto = (v, max = 160) => String(v ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, max);
const json = (v, padrao) => { try { return JSON.parse(v); } catch { return padrao; } };

export class ErroDeTransicao extends Error {
  constructor(de, para) { super(`transição proibida: ${de} -> ${para}`); this.code = 'TAREFA_TRANSICAO'; }
}

/** Abre o banco (idempotente) e devolve o store. */
export async function abrirStoreDeTarefas({ agora = () => Date.now() } = {}) {
  await initDatabase(NOME_DO_BANCO, SCHEMA);
  return criarStore(getDbWrapper(NOME_DO_BANCO), { agora });
}
export const fecharStoreDeTarefas = () => closeDatabase(NOME_DO_BANCO);

export function criarStore(db, { agora = () => Date.now() } = {}) {
  const q = (sql) => db.prepare(sql);
  const tx = (fn) => db.transaction(fn)();

  const objetivo = (r) => (r ? { ...r, escopo: json(r.escopo, []) } : null);
  const tarefa = (r) => r;
  const passo = (r) => (r ? { ...r, params: json(r.params, {}) } : null);

  function registrar({ objetivoId = null, tarefaId = null, passoN = null, tipo, resumo = '', hash = null }) {
    q('INSERT INTO evidencias (objetivo_id, tarefa_id, passo_n, tipo, resumo, hash, ts) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(objetivoId, tarefaId, passoN, String(tipo), curto(resumo, 300), hash, agora());
  }

  const obterTarefa = (id) => tarefa(q('SELECT * FROM tarefas WHERE id = ?').get(Number(id)));
  const obterObjetivo = (id) => objetivo(q('SELECT * FROM objetivos WHERE id = ?').get(Number(id)));

  /** Muda o estado de uma tarefa conferindo a transição; grava o registro na mesma transação. */
  function mudarEstado(id, para, { motivo = null, extra = {} } = {}) {
    return tx(() => {
      const t = obterTarefa(id);
      if (!t) return null;
      if (!Object.hasOwn(TRANSICOES, para)) throw new ErroDeTransicao(t.estado, para);
      if (t.estado !== para && !TRANSICOES[t.estado].includes(para)) throw new ErroDeTransicao(t.estado, para);
      const campos = { estado: para, motivo: motivo === null ? null : curto(motivo, 120), atualizado_em: agora(), ...extra };
      const sets = Object.keys(campos).map((k) => `${k} = ?`).join(', ');
      q(`UPDATE tarefas SET ${sets} WHERE id = ?`).run(...Object.values(campos), t.id);
      registrar({ objetivoId: t.objetivo_id, tarefaId: t.id, tipo: 'estado', resumo: `${t.estado} -> ${para}${motivo ? ` (${curto(motivo, 80)})` : ''}` });
      return obterTarefa(id);
    });
  }

  return {
    registrar,
    obterTarefa,
    obterObjetivo,
    mudarEstado,
    /** Cria um objetivo com as tarefas e os passos. `tarefas`: [{ titulo, passos: [{ toolId, params }], dependeDe: [índices], intervaloMs, importancia, prazo }]. */
    criarObjetivo({ titulo, dono, escopo = [], importancia = 1, prazo = null, canal = 'discord', tipoCanal = 'dm', origem = 'dono', ref = null, tarefas = [], estado = E.AGUARDANDO_APROVACAO }) {
      return tx(() => {
        const t0 = agora();
        const r = q('INSERT INTO objetivos (titulo, dono, escopo, importancia, prazo, canal, tipo_canal, estado, origem, ref, criado_em, atualizado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id')
          .get(curto(titulo, 120), String(dono), JSON.stringify([...new Set(escopo.map(String))]), importancia, prazo, canal, tipoCanal, estado === E.PROPOSTA ? 'proposta' : 'aguardando_aprovacao', origem, ref, t0, t0);
        const objetivoId = r.id;
        const ids = [];
        for (const tf of tarefas) {
          const x = q('INSERT INTO tarefas (objetivo_id, titulo, estado, importancia, prazo, intervalo_ms, proxima_em, criado_em, atualizado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id')
            .get(objetivoId, curto(tf.titulo ?? titulo, 120), estado, tf.importancia ?? null, tf.prazo ?? null, tf.intervaloMs ?? null, null, t0, t0);
          ids.push(x.id);
          (tf.passos ?? []).forEach((p, i) => q('INSERT INTO passos (tarefa_id, n, tool_id, params, atualizado_em) VALUES (?, ?, ?, ?, ?)').run(x.id, i + 1, String(p.toolId), JSON.stringify(p.params ?? {}), t0));
        }
        tarefas.forEach((tf, i) => { for (const d of tf.dependeDe ?? []) if (ids[d] && d !== i) q('INSERT OR IGNORE INTO dependencias (tarefa_id, depende_de) VALUES (?, ?)').run(ids[i], ids[d]); });
        registrar({ objetivoId, tipo: 'objetivo.criado', resumo: `${tarefas.length} tarefa(s); escopo: ${escopo.join(', ') || '(vazio)'}` });
        return { objetivoId, tarefaIds: ids };
      });
    },
    mudarObjetivo(id, estado, motivo = null) {
      q('UPDATE objetivos SET estado = ?, motivo = ?, atualizado_em = ? WHERE id = ?').run(estado, motivo ? curto(motivo, 120) : null, agora(), Number(id));
      registrar({ objetivoId: Number(id), tipo: 'objetivo.estado', resumo: `${estado}${motivo ? ` (${curto(motivo, 80)})` : ''}` });
    },
    listarObjetivos: ({ dono = null, limite = 50 } = {}) => q(`SELECT * FROM objetivos ${dono ? 'WHERE dono = ?' : ''} ORDER BY id DESC LIMIT ${Number(limite) | 0}`).all(...(dono ? [String(dono)] : [])).map(objetivo),
    tarefasDoObjetivo: (objetivoId) => q('SELECT * FROM tarefas WHERE objetivo_id = ? ORDER BY id').all(Number(objetivoId)),
    tarefasNoEstado: (...estados) => q(`SELECT * FROM tarefas WHERE estado IN (${estados.map(() => '?').join(',')}) ORDER BY id`).all(...estados),
    passos: (tarefaId) => q('SELECT * FROM passos WHERE tarefa_id = ? ORDER BY n').all(Number(tarefaId)).map(passo),
    marcarPasso(tarefaId, n, estado) { q('UPDATE passos SET estado = ?, atualizado_em = ? WHERE tarefa_id = ? AND n = ?').run(estado, agora(), Number(tarefaId), Number(n)); },
    reiniciarPassos(tarefaId) { q("UPDATE passos SET estado = 'pendente', atualizado_em = ? WHERE tarefa_id = ?").run(agora(), Number(tarefaId)); },
    dependenciasDe: (tarefaId) => q('SELECT d.depende_de AS id, t.estado FROM dependencias d LEFT JOIN tarefas t ON t.id = d.depende_de WHERE d.tarefa_id = ?').all(Number(tarefaId)),
    dependentesDe: (tarefaId) => q('SELECT tarefa_id AS id FROM dependencias WHERE depende_de = ?').all(Number(tarefaId)).map((r) => r.id),
    evidencias: (tarefaId, limite = 20) => q(`SELECT * FROM evidencias WHERE tarefa_id = ? ORDER BY id DESC LIMIT ${Number(limite) | 0}`).all(Number(tarefaId)),
    evidenciasDoObjetivo: (objetivoId, limite = 30) => q(`SELECT * FROM evidencias WHERE objetivo_id = ? ORDER BY id DESC LIMIT ${Number(limite) | 0}`).all(Number(objetivoId)),
    contarTentativa(id, zerar = false) { q(`UPDATE tarefas SET tentativas = ${zerar ? '0' : 'tentativas + 1'} WHERE id = ?`).run(Number(id)); return obterTarefa(id)?.tentativas ?? 0; },
    definirProxima(id, quando) { q('UPDATE tarefas SET proxima_em = ? WHERE id = ?').run(quando, Number(id)); },
    usoDaCota: (dia) => q('SELECT chamadas FROM cota WHERE dia = ?').get(dia)?.chamadas ?? 0,
    gastarCota(dia, n = 1) { q('INSERT INTO cota (dia, chamadas) VALUES (?, ?) ON CONFLICT(dia) DO UPDATE SET chamadas = chamadas + excluded.chamadas').run(dia, n); },
    /** "Apagar minha memória" / limpeza: tira os objetivos (e tudo o que pende deles) de uma pessoa. */
    apagarDe(dono) {
      return tx(() => {
        const ids = q('SELECT id FROM objetivos WHERE dono = ?').all(String(dono)).map((r) => r.id);
        for (const id of ids) {
          const ts = q('SELECT id FROM tarefas WHERE objetivo_id = ?').all(id).map((r) => r.id);
          for (const t of ts) { q('DELETE FROM passos WHERE tarefa_id = ?').run(t); q('DELETE FROM dependencias WHERE tarefa_id = ? OR depende_de = ?').run(t, t); }
          q('DELETE FROM tarefas WHERE objetivo_id = ?').run(id);
          q('DELETE FROM evidencias WHERE objetivo_id = ?').run(id);
          q('DELETE FROM objetivos WHERE id = ?').run(id);
        }
        return ids.length;
      });
    },
  };
}
