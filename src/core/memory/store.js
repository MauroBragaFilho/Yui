// A MEMÓRIA da Yui: guardar, procurar, corrigir e apagar lembranças. São dois bancos SQLite: um só do dono (memory-personal) e um dos usuários do Discord (memory-discord); um nunca lê o outro.
// Como ela lembra: a cada fala, `recall` procura as lembranças DAQUELA pessoa que têm alguma palavra da fala e escolhe até 8, pelas palavras em comum, pela importância e por serem recentes. É busca por
// palavra, não por sentido: "o que eu gosto de comer?" não acha "adoro pizza" (para isso as lembranças curtas do dono podem ir sempre: lembrancasCurtas.js).
// Como ela guarda: `remember` grava o que a pessoa pediu para lembrar; o mesmo texto só renova a data. A do dono nunca expira; a dos outros some depois de um tempo sem conversa (MEMORY_RETENTION_DAYS).
// Só o cérebro abre estes bancos; o bot do Discord pede por facade.js.
import { apagarPlanosDe } from '../planos/store.js';
import { apagarVinculoDe } from '../liveAmigos/porta.js';
import { initDatabase, getDbWrapper, getDatabaseEngine } from '../../database/db.js';
import { MEMORY_PERSONAL_SCHEMA, MEMORY_DISCORD_SCHEMA } from './schemas.js';
import { MEMORY_SCOPES, ROLES } from '../permissions.js';
import { audit } from '../audit.js';
import path from 'node:path';
import { config } from '../../config/index.js';
import { logger } from '../../utils/logger.js';
import { migrarMemoriaV2 } from './v2/migracao.js';
import { memoriaV2Ligada, politicaDeGravacao, ORIGENS } from './v2/politica.js';
import { procurar } from './procura.js';
import { aplicarMarca, assuntoNormalizado, mesmoAssunto, norm as normV2, preencher, resolverConflitosDe } from './v2/marcar.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const DB_PERSONAL = 'memory-personal';
const DB_PUBLIC = 'memory-discord';
const VALID_TYPES = new Set(['fact', 'preference', 'project', 'decision', 'summary', 'note']);
const MAX_CONTENT = 2000;
/** A procura ampla compara em memória: as mais recentes, com folga para a memória de uma pessoa. */
const MAX_LIDAS_NA_PROCURA = 1000;

const STOPWORDS = new Set([
  'que', 'com', 'uma', 'para', 'por', 'dos', 'das', 'nos', 'nas', 'como', 'mais', 'mas',
  'foi', 'ser', 'tem', 'isso', 'esse', 'essa', 'sobre', 'the', 'and', 'you', 'yui', 'lembra',
]);

const FOREVER = new Set(['0', 'forever', 'permanente', 'infinito', 'nunca', 'sempre']);

/** MEMORY_RETENTION_DAYS=0 (ou "permanente"): a memória dos usuários do Discord NUNCA expira (só some se alguém mandar apagar). */
export function isPermanent(env = process.env) {
  return FOREVER.has(String(env.MEMORY_RETENTION_DAYS ?? '').trim().toLowerCase());
}

export function retentionDays() {
  const n = parseInt(process.env.MEMORY_RETENTION_DAYS || '30', 10);
  return Number.isFinite(n) && n > 0 ? n : 30;
}

/** Texto para a tela: "permanente" ou "30 dias sem interação". */
export function retentionLabel() {
  return isPermanent() ? 'permanente' : `${retentionDays()} dias sem interação`;
}

/** Quando uma memória escrita agora expira (null = nunca). A do dono nunca expira, nem a que ele grava num canal público. */
function expiryFrom(ctx, now) {
  return isPermanent() || ctx.role === ROLES.OWNER ? null : now + retentionDays() * DAY_MS;
}

export async function initMemory() {
  await initDatabase(DB_PERSONAL, MEMORY_PERSONAL_SCHEMA);
  await initDatabase(DB_PUBLIC, MEMORY_DISCORD_SCHEMA);
  // Fase F: migração ADITIVA (colunas novas + memory_conflitos), idempotente e com cópia do arquivo antes. Roda com a chave off
  // também (as colunas existem, nada as usa). Falha aqui nunca derruba a memória de hoje.
  for (const name of [DB_PERSONAL, DB_PUBLIC]) {
    try {
      const db = getDbWrapper(name);
      const r = migrarMemoriaV2(db, { arquivo: path.join(path.resolve(config.database.dir), `${name}.db`), antesDaCopia: () => esvaziarWal(name, db) });
      if (r.migrado) logger.info(`[Memória] "${name}": migração da Fase F aplicada (${r.adicionadas.length} coluna(s) nova(s); cópia antes: ${r.backup ? 'sim' : 'banco novo'}).`);
    } catch (err) {
      logger.warn(`[Memória] "${name}": migração da Fase F não aplicada (${String(err?.message ?? err).slice(0, 80)}); a memória segue como antes.`);
    }
  }
  // Modo permanente: o que ainda tinha prazo de validade passa a valer para sempre.
  if (isPermanent()) {
    try { getDbWrapper(DB_PUBLIC).prepare('UPDATE memories SET expires_at = NULL WHERE expires_at IS NOT NULL').run(); } catch { /* banco novo/sem tabela: nada a fazer */ }
  }
}

// Migração falhou na subida? Sem a coluna `estado`, o recall segue como antes (sem o filtro) em vez de lançar.
const _comEstado = new WeakSet();
function temColunaEstado(db) {
  if (_comEstado.has(db)) return true;
  try {
    const ok = db.prepare('PRAGMA table_info(memories)').all().some((c) => c.name === 'estado');
    if (ok) _comEstado.add(db);
    return ok;
  } catch { return false; }
}

/**
 * Escolhe o banco SOMENTE a partir do contexto resolvido pelo backend.
 * Não existe parâmetro que permita ao chamador (ou ao LLM) pedir outro escopo.
 */
function dbFor(ctx) {
  if (!ctx?.userId) throw new Error('Contexto sem userId.');
  if (ctx.role === ROLES.BLOCKED) throw new Error('Usuário bloqueado: memória indisponível.');
  return ctx.memoryScope === MEMORY_SCOPES.PERSONAL
    ? { db: getDbWrapper(DB_PERSONAL), personal: true }
    : { db: getDbWrapper(DB_PUBLIC), personal: false };
}

function normalize(text) {
  return String(text).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function tokenize(query) {
  return [...new Set(normalize(query).split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !STOPWORDS.has(t)))];
}

function escapeLike(s) {
  return s.replace(/[\\%_]/g, (c) => '\\' + c);
}

/** Registra atividade e renova a retenção de todas as memórias do usuário. */
/**
 * Opções (usadas pelo caminho da conversa, para não regravar o arquivo inteiro a cada mensagem):
 *  - minIntervalMs: não faz nada se a última atividade registrada for mais recente que isso;
 *  - onlyExisting: não cria registro para quem ainda não tem memória (conversar não passa a guardar dados de ninguém).
 * Sem opções, comporta-se como sempre (renova sempre).
 */
export function touchUser(ctx, { minIntervalMs = 0, onlyExisting = false } = {}) {
  const { db, personal } = dbFor(ctx);
  if (personal) return;
  const now = Date.now();
  if (minIntervalMs > 0 || onlyExisting) {
    const row = db.prepare('SELECT last_seen FROM memory_users WHERE user_id = ?').get(ctx.userId);
    if (!row && onlyExisting) return;
    if (row && minIntervalMs > 0 && now - Number(row.last_seen) < minIntervalMs) return;
  }
  db.prepare(
    `INSERT INTO memory_users (user_id, first_seen, last_seen) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET last_seen = excluded.last_seen`
  ).run(ctx.userId, now, now);
  db.prepare('UPDATE memories SET expires_at = ? WHERE user_id = ?').run(expiryFrom(ctx, now), ctx.userId);
}

/**
 * Grava (ou renova) uma lembrança. Opcionais da Fase 2 (só valem com YUI_MEMORIA_V2=ativo e as colunas da migração):
 *  - origem: de onde veio ('dono_disse', 'ferramenta', 'observado', 'web', 'inferido'); sem origem vale 'observado' (o mais conservador);
 *  - classe, assunto, tipoV2, pedidoExplicito: como no `lembrarV2`; o `type` do chamador nunca muda;
 *  - semMarca: o chamador (o `lembrarV2`) já marca a linha sozinho.
 * Com a v2 ligada a gravação passa pela política: se ela recusar (credencial, ou dado sensível sem pedido explícito) nada é gravado e a
 * resposta é `{ changes: 0, recusado: motivo }`, sem lançar. Com a v2 desligada, nada disso existe e o comportamento é o de sempre.
 */
export function remember(ctx, { type = 'fact', content, tags = [], source = '', importance = 1, origem = null, classe = null, assunto = null, pedidoExplicito = false, tipoV2 = null, semMarca = false } = {}) {
  const text = String(content ?? '').trim();
  if (!text) throw new Error('Conteúdo da memória vazio.');
  if (!VALID_TYPES.has(type)) throw new Error(`Tipo de memória inválido: ${type}`);

  const { db, personal } = dbFor(ctx);
  let marca = null;
  if (!semMarca && memoriaV2Ligada() && temColunaEstado(db)) {
    const de = ORIGENS.includes(origem) ? origem : 'observado';
    const politica = politicaDeGravacao({ texto: text, origem: de, classe: classe ?? (type === 'preference' ? 'preferencia' : null), tipo: tipoV2, pedidoExplicito: pedidoExplicito === true });
    if (!politica.grava) {
      audit('memory.v2.recusa', ctx, { motivo: politica.motivo });
      return { changes: 0, recusado: politica.motivo };
    }
    marca = { politica, origem: de, assunto: assuntoNormalizado(assunto) };
  }
  return marca ? db.transaction(() => gravar(ctx, db, personal, { type, text, tags, source, importance, marca }))() : gravar(ctx, db, personal, { type, text, tags, source, importance, marca });
}

function gravar(ctx, db, personal, { type, text, tags, source, importance, marca }) {
  const now = Date.now();
  const expiresAt = personal ? null : expiryFrom(ctx, now);
  const marcar = (id) => aplicarMarca(db, { id, userId: ctx.userId, politica: marca.politica, origem: marca.origem, texto: text, type, assunto: marca.assunto, now });

  // Idempotente: o mesmo texto do mesmo usuário não vira outra linha, só renova.
  // A comparação é feita em JS (normalizada): o lower() do SQLite não trata maiúsculas acentuadas.
  const key = normalize(text.slice(0, MAX_CONTENT));
  const existing = db.prepare('SELECT id, content, importance FROM memories WHERE user_id = ? ORDER BY updated_at DESC LIMIT 500')
    .all(ctx.userId)
    .find((r) => normalize(r.content) === key);
  if (existing) {
    db.prepare('UPDATE memories SET updated_at = ?, expires_at = ?, importance = ? WHERE id = ?')
      .run(now, expiresAt, Math.max(existing.importance, Math.min(5, Math.max(1, importance | 0))), existing.id);
    if (!personal) touchUser(ctx);
    audit('memory.write', ctx, { scope: ctx.memoryScope, type, deduplicated: true });
    if (!marca) return { changes: 1, deduplicated: true };
    // A linha antiga sem origem ganha a marca agora; uma linha arquivada que o dono volta a afirmar volta a valer.
    const linha = db.prepare('SELECT origem, estado FROM memories WHERE id = ?').get(existing.id);
    const conflito = !linha?.origem || (linha.estado === 'arquivado' && marca.origem === 'dono_disse') ? marcar(existing.id) : null;
    return { changes: 1, deduplicated: true, id: existing.id, conflito };
  }

  const result = db.prepare(
    `INSERT INTO memories (user_id, type, content, tags, source, importance, created_at, updated_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    ctx.userId, type, text.slice(0, MAX_CONTENT), normalize([].concat(tags).join(',')),
    String(source).slice(0, 100), Math.min(5, Math.max(1, importance | 0)), now, now, expiresAt
  );
  if (!personal) touchUser(ctx);
  audit('memory.write', ctx, { scope: ctx.memoryScope, type, ...(marca ? { origem: marca.origem } : {}) });
  if (!marca) return result;
  const id = db.prepare('SELECT id FROM memories WHERE user_id = ? ORDER BY id DESC LIMIT 1').get(ctx.userId).id;
  return { ...result, id, conflito: marcar(id) };
}

/**
 * Busca memórias relevantes para uma pergunta. Pontua por tokens em
 * conteúdo/tags + importância + recência. (O sql.js não tem FTS5; embeddings
 * podem substituir este ranking numa fase futura.)
 *
 * `amplo`: quem procura é o modelo, que já escreveu sinônimos na busca (yui_memoria_buscar). Lê as lembranças do usuário e ordena por procura.js: palavra
 * da mesma família também conta e a rara vale mais. Sem ele (o bloco do prompt, a cada mensagem), tudo como sempre.
 */
export function recall(ctx, query, { limit = 8, type = null, amplo = false } = {}) {
  const { db, personal } = dbFor(ctx);
  const now = Date.now();
  const tokens = tokenize(query ?? '');

  const where = ['user_id = ?'];
  const params = [ctx.userId];
  if (!personal) { where.push('(expires_at IS NULL OR expires_at > ?)'); params.push(now); }
  if (type) { where.push('type = ?'); params.push(type); }
  // Fase F ligada: o histórico (arquivado) não volta para o prompt.
  if (memoriaV2Ligada() && temColunaEstado(db)) where.push("(estado IS NULL OR estado <> 'arquivado')");
  if (amplo && tokens.length) {
    const todas = db.prepare(`SELECT id, type, content, tags, importance, created_at, updated_at FROM memories WHERE ${where.join(' AND ')} ORDER BY updated_at DESC LIMIT ${MAX_LIDAS_NA_PROCURA}`).all(...params);
    const achadas = procurar(todas, tokens, { limit });
    if (personal) audit('memory.read', ctx, { scope: ctx.memoryScope, results: achadas.length });
    return achadas;
  }
  if (tokens.length) {
    // O token vem sem acento ("aniversario") e o lower() do SQLite não tira acento ("aniversário"): no filtro do banco cada vogal e o "c"
    // viram "_" (um caractere qualquer, acentuado ou não). A conferência exata, sem acento, é feita abaixo, em JS.
    const clause = "(lower(content) LIKE ? ESCAPE '\\' OR tags LIKE ? ESCAPE '\\')";
    where.push('(' + tokens.map(() => clause).join(' OR ') + ')');
    for (const t of tokens) { const p = `%${escapeLike(t).replace(/[aeiouc]/g, '_')}%`; params.push(p, p); }
  }

  const rows = db.prepare(
    `SELECT id, type, content, tags, importance, created_at, updated_at FROM memories
     WHERE ${where.join(' AND ')} ORDER BY updated_at DESC LIMIT 200`
  ).all(...params);

  const scored = rows.map((r) => {
    const hay = normalize(`${r.content} ${r.tags}`);
    const hits = tokens.reduce((n, t) => n + (hay.includes(t) ? 1 : 0), 0);
    const ageDays = (now - r.updated_at) / DAY_MS;
    return { ...r, hits, score: hits * 3 + r.importance + 1 / (1 + ageDays) };
  }).filter((r) => !tokens.length || r.hits > 0).map(({ hits, ...r }) => r).sort((a, b) => b.score - a.score).slice(0, limit);

  if (personal) audit('memory.read', ctx, { scope: ctx.memoryScope, results: scored.length });
  return scored;
}

/** Texto pronto para injetar no prompt como contexto de memória. */
export function formatForPrompt(memories) {
  if (!memories.length) return '';
  return memories.map((m) => `- [${m.type}] ${m.content}`).join('\n');
}

/**
 * Motor nativo (node:sqlite, WAL): depois de apagar, o texto antigo ainda fica nas versões velhas das páginas dentro do -wal.
 * O checkpoint TRUNCATE copia as páginas atuais para o .db e zera o -wal (igual ao contextStore.js). No sql.js não há -wal: nada roda.
 * Nunca lança; devolve true se o -wal foi esvaziado (ou não se aplica).
 */
export function esvaziarWal(name, db) {
  try {
    if (getDatabaseEngine(name) !== 'native') return true;
    const row = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
    return Number(row?.busy ?? 0) === 0;
  } catch { return false; }
}
/** Checkpoint só quando algo foi apagado; o resultado vai para a auditoria (walLimpo=false: o texto pode seguir no -wal). */
const walDepois = (name, db, changes) => (changes > 0 ? esvaziarWal(name, db) : null);
const nomeDoBanco = (personal) => (personal ? DB_PERSONAL : DB_PUBLIC);

export function forget(ctx, id) {
  const { db, personal } = dbFor(ctx);
  const { changes } = db.prepare('DELETE FROM memories WHERE id = ? AND user_id = ?').run(id, ctx.userId);
  const walLimpo = walDepois(nomeDoBanco(personal), db, changes);
  audit('memory.forget', ctx, { id, ...(walLimpo === false ? { walLimpo } : {}) });
  return changes > 0;
}

/** Apaga TODA a memória do próprio usuário (direito de exclusão). */
export function forgetAll(ctx) {
  const { db, personal } = dbFor(ctx);
  const { changes } = db.prepare('DELETE FROM memories WHERE user_id = ?').run(ctx.userId);
  if (!personal) db.prepare('DELETE FROM memory_users WHERE user_id = ?').run(ctx.userId);
  const walLimpo = walDepois(nomeDoBanco(personal), db, changes);
  audit('memory.forgetAll', ctx, { removed: changes, ...(walLimpo === false ? { walLimpo } : {}) });
  apagarPlanosDe(ctx.userId); // planos com aprovação (sem arquivo, nada acontece)
  apagarVinculoDe(ctx.userId); // vínculo da live dos amigos (só onde o serviço mora; sem vínculo, nada acontece)
  return changes;
}

/**
 * Aprendizado pelo chat (Fase 2, bloco 2): grava o que o dono disse com o ASSUNTO e trata o conflito com o que já valia sobre ele.
 *  - `correcao: true` (o dono marcou "corrige: ..."): os itens ativos ou contestados do mesmo assunto vão para o histórico (arquivado)
 *    e o novo os substitui, sem perguntar;
 *  - sem a marca: se já havia outro valor ativo no assunto, o conflito fica registrado (os dois "contestado") e `anteriores` os lista,
 *    para quem chama perguntar; `resolverAprendizado` fecha a pergunta.
 * @returns {{ desligada: true } | { recusado: string } | { id: number, deduplicated: boolean, conflito: null|'corrigido'|'substituido'|'contestado', anteriores: Array<{id:number, texto:string}> }}
 */
export function aprender(ctx, { texto, assunto, correcao = false, soComAnterior = false } = {}) {
  const a = assuntoNormalizado(assunto);
  const { db } = dbFor(ctx);
  if (!memoriaV2Ligada() || !a || !temColunaEstado(db)) return { desligada: true };
  return db.transaction(() => {
    const valor = normV2(texto);
    const antes = mesmoAssunto(db, ctx.userId, a, 0).filter((r) => normV2(r.content) !== valor);
    // Correção por marca fraca ("na verdade", "errei"): sem outro valor guardado no assunto, não grava nada (era conversa comum).
    if (soComAnterior && !antes.length) return { semAnterior: true };
    const r = remember(ctx, { type: 'fact', content: texto, source: 'aprendizado', importance: 4, origem: 'dono_disse', pedidoExplicito: true, assunto: a });
    if (r.recusado) return { recusado: r.recusado };
    const id = r.id;
    const resumo = (rows) => rows.map((x) => ({ id: x.id, texto: String(x.content) }));
    if (correcao && antes.length) {
      const ids = antes.map((x) => x.id);
      for (const x of ids) preencher(db, x, { estado: 'arquivado' });
      preencher(db, id, { estado: 'ativo', substitui_id: ids[0], validado_em: Date.now() });
      resolverConflitosDe(db, ctx.userId, [id, ...ids], 'corrigido');
      audit('memory.v2.corrigido', ctx, { arquivados: ids.length });
      return { id, deduplicated: r.deduplicated === true, conflito: 'corrigido', anteriores: resumo(antes) };
    }
    const contestados = r.conflito === 'contestado'
      ? antes.filter((x) => db.prepare('SELECT estado FROM memories WHERE id = ?').get(x.id)?.estado === 'contestado') : [];
    return { id, deduplicated: r.deduplicated === true, conflito: r.conflito ?? null, anteriores: resumo(contestados) };
  })();
}

/**
 * O "sim" ou o "não" da pergunta do `aprender`: 'novo' mantém o valor novo (o antigo vai para o histórico), 'antigo' mantém o antigo
 * (o novo vai para o histórico). Só mexe em itens do próprio usuário que ainda estão ativos ou contestados.
 * @returns {{ desligada: true } | { ok: boolean }}
 */
export function resolverAprendizado(ctx, { manter, novoId, antigosIds } = {}) {
  const { db } = dbFor(ctx);
  if (!memoriaV2Ligada() || !temColunaEstado(db)) return { desligada: true };
  if (manter !== 'novo' && manter !== 'antigo') return { ok: false };
  const meu = (n) => (Number.isInteger(Number(n)) && Number(n) > 0
    ? db.prepare("SELECT id FROM memories WHERE id = ? AND user_id = ? AND estado IN ('ativo','contestado')").get(Number(n), ctx.userId) : null);
  const novo = meu(novoId);
  const antigos = [...new Set([].concat(antigosIds ?? []).map(Number))].filter((n) => meu(n));
  if (!novo || !antigos.length) return { ok: false };
  const agora = Date.now();
  db.transaction(() => {
    if (manter === 'novo') {
      for (const x of antigos) preencher(db, x, { estado: 'arquivado' });
      preencher(db, novo.id, { estado: 'ativo', substitui_id: antigos[0], validado_em: agora });
    } else {
      preencher(db, novo.id, { estado: 'arquivado' });
      for (const x of antigos) preencher(db, x, { estado: 'ativo', validado_em: agora });
    }
    resolverConflitosDe(db, ctx.userId, [novo.id, ...antigos], `manter:${manter}`);
  })();
  audit('memory.v2.conflito', ctx, { manter });
  return { ok: true };
}

/**
 * As regras do dono (Fase 2, bloco 3): procedimentos ATIVOS que ele mesmo pediu (`tipo_v2='procedure'`, origem `dono_disse`), só na memória pessoal e
 * com a v2 ligada; fora disso, lista vazia. As da `area` (tag) vêm primeiro; dentro de cada grupo, as mais recentes. Nunca lança por falta de coluna.
 * @returns {Array<{id:number, content:string, tags:string, updated_at:number}>}
 */
export function regras(ctx, { limit = 10, area = null } = {}) {
  const { db, personal } = dbFor(ctx);
  if (!personal || !memoriaV2Ligada() || !temColunaEstado(db)) return [];
  const n = Math.min(200, Math.max(1, Number.isInteger(Number(limit)) ? Number(limit) : 10));
  const rows = db.prepare(
    `SELECT id, content, tags, updated_at FROM memories
     WHERE user_id = ? AND tipo_v2 = 'procedure' AND origem = 'dono_disse' AND (estado IS NULL OR estado = 'ativo')
     ORDER BY updated_at DESC, id DESC LIMIT 300`
  ).all(ctx.userId);
  const alvo = area ? normalize(String(area)) : null;
  const daArea = (r) => (alvo ? String(r.tags ?? '').split(',').includes(alvo) : false);
  const ordenadas = [...rows.filter(daArea), ...rows.filter((r) => !daArea(r))].slice(0, n);
  audit('memory.read', ctx, { scope: ctx.memoryScope, results: ordenadas.length, regras: true });
  return ordenadas;
}

export function listMemories(ctx, { limit = 50 } = {}) {
  const { db, personal } = dbFor(ctx);
  const now = Date.now();
  return personal
    ? db.prepare('SELECT * FROM memories WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?').all(ctx.userId, limit)
    : db.prepare('SELECT * FROM memories WHERE user_id = ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY updated_at DESC LIMIT ?')
        .all(ctx.userId, now, limit);
}

/** Remove memórias públicas expiradas e usuários inativos. Chamar do scheduler (ex.: 1x/dia). */
export function purgeExpired() {
  if (isPermanent()) return 0; // memória permanente: nada expira nem sai por inatividade
  const db = getDbWrapper(DB_PUBLIC);
  const now = Date.now();
  const { changes } = db.prepare('DELETE FROM memories WHERE expires_at IS NOT NULL AND expires_at <= ?').run(now);
  db.prepare('DELETE FROM memory_users WHERE last_seen <= ?').run(now - retentionDays() * DAY_MS);
  return changes;
}

// ───────────────────────── Administração (somente o dono) ─────────────────────────
// Operam APENAS na memória pública/temporária dos usuários do Discord e expõem
// apenas METADADOS (nunca o conteúdo). A memória pessoal do dono fica fora daqui.

function requireOwner(ctx) {
  if (ctx?.role !== ROLES.OWNER) throw new Error('Apenas o dono pode administrar memórias.');
}

function publicDb() {
  return getDbWrapper(DB_PUBLIC);
}

/** Usuários com memória ativa: id, quantidade, última interação e próxima expiração. */
export function adminListUsers(ctx, { limit = 25 } = {}) {
  requireOwner(ctx);
  const now = Date.now();
  const rows = publicDb().prepare(
    `SELECT u.user_id AS userId, u.last_seen AS lastSeen,
            COUNT(m.id) AS count, MIN(m.expires_at) AS expiresAt
     FROM memory_users u
     LEFT JOIN memories m ON m.user_id = u.user_id AND (m.expires_at IS NULL OR m.expires_at > ?)
     GROUP BY u.user_id ORDER BY u.last_seen DESC LIMIT ?`
  ).all(now, limit);
  const total = publicDb().prepare('SELECT COUNT(*) AS n FROM memory_users').get().n;
  audit('memory.admin.list', ctx, { users: rows.length });
  return { users: rows, total };
}

/** Metadados das memórias de um usuário (sem o conteúdo). */
export function adminListMetadata(ctx, userId, { limit = 25 } = {}) {
  requireOwner(ctx);
  const now = Date.now();
  const rows = publicDb().prepare(
    `SELECT id, type, length(content) AS chars, source, created_at AS createdAt, expires_at AS expiresAt
     FROM memories WHERE user_id = ? AND (expires_at IS NULL OR expires_at > ?)
     ORDER BY updated_at DESC LIMIT ?`
  ).all(String(userId), now, limit);
  audit('memory.admin.inspect', ctx, { target: String(userId), results: rows.length });
  return rows;
}

/**
 * Lembranças de um usuário COM o conteúdo, só para o dono (decisão do dono: a memória dos usuários é dele para ver e limpar).
 * Cada leitura fica na auditoria (memory.admin.content), sem o texto.
 */
export function adminListContent(ctx, userId, { limit = 100 } = {}) {
  requireOwner(ctx);
  const now = Date.now();
  const rows = publicDb().prepare(
    `SELECT id, type, content, tags, source, importance, created_at AS createdAt, updated_at AS updatedAt, expires_at AS expiresAt
     FROM memories WHERE user_id = ? AND (expires_at IS NULL OR expires_at > ?)
     ORDER BY updated_at DESC LIMIT ?`
  ).all(String(userId), now, limit);
  audit('memory.admin.content', ctx, { target: String(userId), results: rows.length });
  return rows;
}

export function adminForget(ctx, userId, id) {
  requireOwner(ctx);
  const { changes } = publicDb().prepare('DELETE FROM memories WHERE id = ? AND user_id = ?').run(id, String(userId));
  const walLimpo = walDepois(DB_PUBLIC, publicDb(), changes);
  audit('memory.admin.forget', ctx, { target: String(userId), id, ...(walLimpo === false ? { walLimpo } : {}) });
  return changes > 0;
}

export function adminForgetUser(ctx, userId) {
  requireOwner(ctx);
  const db = publicDb();
  const { changes } = db.prepare('DELETE FROM memories WHERE user_id = ?').run(String(userId));
  db.prepare('DELETE FROM memory_users WHERE user_id = ?').run(String(userId));
  const walLimpo = walDepois(DB_PUBLIC, db, changes);
  audit('memory.admin.forgetUser', ctx, { target: String(userId), removed: changes, ...(walLimpo === false ? { walLimpo } : {}) });
  return changes;
}
