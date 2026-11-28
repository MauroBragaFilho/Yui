// FASE F (memória estendida, doc 04): as OPERAÇÕES novas, por cima do MemoryStore da B2.7 (adaptadores/sqljs.js).
// Gravar, ler e apagar passam pelo adaptador (o mesmo dbFor/auditoria/retenção/checkpoint do WAL do store.js); este módulo só lê e
// preenche as colunas novas da migração (v2/migracao.js) e a tabela memory_conflitos. Tudo aqui só roda com YUI_MEMORIA_V2=ativo:
// com a chave off cada função devolve { desligada: true } sem tocar no banco.
//
// Retenção não muda: terceiros continuam com expires_at (30 dias sem interação) e o dono, permanente (o put do adaptador decide).
import { getDbWrapper } from '../../../database/db.js';
import { MEMORY_SCOPES } from '../../permissions.js';
import { audit } from '../../audit.js';
import { criarAdaptadorSqlJs } from '../adaptadores/sqljs.js';
import { memoriaV2Ligada, politicaDeGravacao, resolverConflito, ehCredencial, ORIGENS } from './politica.js';

const DB = Object.freeze({ personal: 'memory-personal', public: 'memory-discord' });
const LIMIAR_HIPOTESE = 3;
const MAX_CONTADORES = 500;

let adaptadorPadrao = null;
const storeDe = (deps) => deps?.store ?? (adaptadorPadrao ??= criarAdaptadorSqlJs());
const dbDe = (ctx) => getDbWrapper(ctx?.memoryScope === MEMORY_SCOPES.PERSONAL ? DB.personal : DB.public);
const DESLIGADA = Object.freeze({ desligada: true });
const curto = (t, n = 120) => String(t ?? '').slice(0, n);
const norm = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

function preencher(db, id, campos) {
  const chaves = Object.keys(campos);
  db.prepare(`UPDATE memories SET ${chaves.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...chaves.map((c) => campos[c]), id);
}

/** Itens do mesmo assunto, ativos ou contestados, do mesmo usuário (fora o próprio). */
function mesmoAssunto(db, ctx, assunto, exceto) {
  if (!assunto) return [];
  return db.prepare("SELECT * FROM memories WHERE user_id = ? AND assunto = ? AND id <> ? AND estado IN ('ativo','contestado') ORDER BY id DESC LIMIT 20")
    .all(ctx.userId, assunto, exceto);
}

function registrarConflito(db, ctx, a, b, now) {
  db.prepare('INSERT INTO memory_conflitos (user_id, memoria_a, memoria_b, detectado_em) VALUES (?, ?, ?, ?)').run(ctx.userId, a, b, now);
}

/**
 * Grava pela política (doc 04 §3) e trata conflito (doc 04 §4).
 * @param {{ texto: string, origem: string, classe?: string, tipo?: 'episode'|'procedure', pedidoExplicito?: boolean, assunto?: string, projeto?: string, evidencia?: string }} item
 * @returns {{ desligada: true } | { gravado: false, motivo: string, aviso?: string } | { gravado: true, id: number, conflito: null|'substituido'|'contestado' }}
 */
export function lembrarV2(ctx, item, { env = process.env, now = Date.now(), ...deps } = {}) {
  if (!memoriaV2Ligada(env)) return DESLIGADA;
  const p = politicaDeGravacao(item);
  if (!p.grava) {
    audit('memory.v2.recusa', ctx, { motivo: p.motivo });
    const aviso = p.motivo === 'credencial'
      ? 'Não guardo senhas, tokens nem outras credenciais na memória. Use um gerenciador de senhas.'
      : p.motivo === 'sensivel' ? 'Isso parece um dado sensível; só guardo se você pedir explicitamente ("lembra que ...").' : undefined;
    return { gravado: false, motivo: p.motivo, ...(aviso ? { aviso } : {}) };
  }
  const store = storeDe(deps);
  const db = dbDe(ctx);
  const assunto = item.assunto ? norm(item.assunto).slice(0, 80) : null;
  return store.transaction(ctx.memoryScope === MEMORY_SCOPES.PERSONAL ? 'personal' : 'public', () => {
    const { id } = store.put(ctx, { type: p.type, content: String(item.texto).trim(), source: `v2:${item.origem}`, importance: p.confianca >= 1 ? 4 : 2 });
    preencher(db, id, {
      classe: p.classe, confianca: p.confianca, origem: item.origem, evidencia: item.evidencia ? curto(item.evidencia, 300) : null,
      projeto: item.projeto ? curto(item.projeto, 80) : null, assunto, sensibilidade: p.sensibilidade, tipo_v2: p.tipoV2,
      validado_em: item.origem === 'dono_disse' ? now : null, estado: 'ativo',
    });
    let conflito = null;
    // Episódio (ferramenta/web) não contesta fato: fica só como registro.
    if (!p.tipoV2 || p.tipoV2 === 'procedure') {
      const novo = { id, type: p.type, classe: p.classe, origem: item.origem };
      for (const antigo of mesmoAssunto(db, ctx, assunto, id)) {
        if (norm(antigo.content) === norm(item.texto)) continue;
        if (resolverConflito(antigo, novo) === 'substituir') {
          preencher(db, antigo.id, { estado: 'arquivado' });
          preencher(db, id, { substitui_id: antigo.id });
          conflito = conflito ?? 'substituido';
        } else {
          preencher(db, antigo.id, { estado: 'contestado' });
          preencher(db, id, { estado: 'contestado' });
          registrarConflito(db, ctx, antigo.id, id, now);
          conflito = 'contestado';
        }
      }
    }
    audit('memory.v2.write', ctx, { classe: p.classe, origem: item.origem, ...(conflito ? { conflito } : {}) });
    return { gravado: true, id, conflito };
  });
}

/** Resultado de ferramenta ou web: só como episódio ligado à tarefa (evidencia). */
export function registrarEpisodio(ctx, { texto, origem = 'ferramenta', evidencia = null, projeto = null }, opts = {}) {
  return lembrarV2(ctx, { texto, origem: origem === 'web' ? 'web' : 'ferramenta', evidencia, projeto }, opts);
}

// ── Inferência recorrente (>= 3) -> hipótese proposta ao dono; só vira fato com o "sim" ──
const contadores = new Map(); // `${userId}:${texto normalizado}` -> n
export function __resetInferenciasForTests() { contadores.clear(); }

/**
 * Conta uma inferência. Na terceira, grava como hipótese e devolve a proposta (o texto da pergunta e o id) para quem chama
 * entregar pelo fluxo de propostas da continuidade.js (proporHipotese). Antes disso, { proposta: null }.
 */
export function registrarInferencia(ctx, { texto, assunto = null }, opts = {}) {
  if (!memoriaV2Ligada(opts.env ?? process.env)) return DESLIGADA;
  if (ehCredencial(texto)) return { proposta: null, motivo: 'credencial' };
  const k = `${ctx.userId}:${norm(texto)}`;
  const n = (contadores.get(k) ?? 0) + 1;
  if (contadores.size >= MAX_CONTADORES && !contadores.has(k)) contadores.delete(contadores.keys().next().value);
  contadores.set(k, n);
  if (n < LIMIAR_HIPOTESE) return { proposta: null, vezes: n };
  contadores.delete(k);
  const r = lembrarV2(ctx, { texto, origem: 'inferido', assunto }, opts);
  if (!r.gravado) return { proposta: null, motivo: r.motivo };
  return { proposta: { id: r.id, texto: `Reparei algumas vezes que: "${curto(texto, 300)}". Posso guardar isso como fato? Responda sim ou não.` } };
}

/** O "sim" do dono: a hipótese vira fato (confiança 1, validada agora). Só hipótese/inferência ativa do próprio usuário. */
export function confirmarHipotese(ctx, id, { env = process.env, now = Date.now() } = {}) {
  if (!memoriaV2Ligada(env)) return DESLIGADA;
  const db = dbDe(ctx);
  const row = db.prepare("SELECT id FROM memories WHERE id = ? AND user_id = ? AND classe IN ('hipotese','inferencia') AND estado = 'ativo'").get(Number(id), ctx.userId);
  if (!row) return { ok: false };
  preencher(db, row.id, { classe: 'fato', confianca: 1, validado_em: now });
  db.prepare("UPDATE memories SET type = 'fact', updated_at = ? WHERE id = ?").run(now, row.id);
  audit('memory.v2.hipotese', ctx, { resultado: 'confirmada' });
  return { ok: true };
}

/** O "não": a hipótese é arquivada (não vira fato). */
export function recusarHipotese(ctx, id, { env = process.env } = {}) {
  if (!memoriaV2Ligada(env)) return DESLIGADA;
  const db = dbDe(ctx);
  const { changes } = db.prepare("UPDATE memories SET estado = 'arquivado' WHERE id = ? AND user_id = ? AND classe = 'hipotese'").run(Number(id), ctx.userId);
  audit('memory.v2.hipotese', ctx, { resultado: 'recusada' });
  return { ok: changes > 0 };
}

// ── Painel: ver, corrigir, apagar, conflitos ──
const VISTA = (r) => ({
  id: r.id, tipo: r.tipo_v2 ?? r.type, conteudo: r.content, classe: r.classe ?? null, confianca: r.confianca ?? null, origem: r.origem ?? null,
  estado: r.estado ?? 'ativo', sensibilidade: r.sensibilidade ?? 'normal', assunto: r.assunto ?? null, projeto: r.projeto ?? null,
  substituiId: r.substitui_id ?? null, validadoEm: r.validado_em ?? null, criadoEm: r.created_at, atualizadoEm: r.updated_at,
});

export function listarV2(ctx, { limit = 100, env = process.env, ...deps } = {}) {
  if (!memoriaV2Ligada(env)) return DESLIGADA;
  return { itens: storeDe(deps).list(ctx, { limit: Math.min(500, Math.max(1, limit | 0)) }).map(VISTA) };
}

/** Corrigir = item novo (dono_disse) que substitui o antigo, preservado como arquivado (histórico via substitui_id). */
export function corrigirV2(ctx, id, conteudo, { env = process.env, now = Date.now(), ...deps } = {}) {
  if (!memoriaV2Ligada(env)) return DESLIGADA;
  const store = storeDe(deps);
  const antigo = store.get(ctx, Number(id));
  if (!antigo || antigo.estado === 'arquivado') return { ok: false, motivo: 'nao-encontrado' };
  if (ehCredencial(conteudo)) return { ok: false, motivo: 'credencial' };
  const db = dbDe(ctx);
  preencher(db, antigo.id, { estado: 'arquivado' });
  const r = lembrarV2(ctx, { texto: conteudo, origem: 'dono_disse', classe: antigo.classe === 'preferencia' ? 'preferencia' : 'fato', pedidoExplicito: true }, { env, now, ...deps });
  if (!r.gravado) { preencher(db, antigo.id, { estado: antigo.estado ?? 'ativo' }); return { ok: false, motivo: r.motivo }; }
  preencher(db, r.id, { substitui_id: antigo.id, assunto: antigo.assunto ?? null, projeto: antigo.projeto ?? null });
  db.prepare("UPDATE memory_conflitos SET resolucao = 'corrigido', resolvido_por = 'dono' WHERE user_id = ? AND resolucao IS NULL AND (memoria_a = ? OR memoria_b = ?)").run(ctx.userId, antigo.id, antigo.id);
  return { ok: true, id: r.id };
}

/** Apagar de verdade (pelo adaptador: DELETE + checkpoint do WAL) e tirar o item dos conflitos. */
export function apagarV2(ctx, id, { env = process.env, ...deps } = {}) {
  if (!memoriaV2Ligada(env)) return DESLIGADA;
  const ok = storeDe(deps).delete(ctx, Number(id));
  if (ok) dbDe(ctx).prepare('DELETE FROM memory_conflitos WHERE user_id = ? AND (memoria_a = ? OR memoria_b = ?)').run(ctx.userId, Number(id), Number(id));
  return { ok };
}

export function listarConflitos(ctx, { env = process.env } = {}) {
  if (!memoriaV2Ligada(env)) return DESLIGADA;
  const db = dbDe(ctx);
  const rows = db.prepare('SELECT * FROM memory_conflitos WHERE user_id = ? AND resolucao IS NULL ORDER BY id DESC LIMIT 50').all(ctx.userId);
  const item = (id) => { const r = db.prepare('SELECT * FROM memories WHERE id = ? AND user_id = ?').get(id, ctx.userId); return r ? VISTA(r) : null; };
  return { conflitos: rows.map((c) => ({ id: c.id, detectadoEm: c.detectado_em, a: item(c.memoria_a), b: item(c.memoria_b) })) };
}

/** O dono escolhe: manter 'a', 'b' ou 'ambos'. O perdedor é arquivado (não apagado). */
export function resolverConflitoV2(ctx, conflitoId, manter, { env = process.env } = {}) {
  if (!memoriaV2Ligada(env)) return DESLIGADA;
  if (!['a', 'b', 'ambos'].includes(manter)) return { ok: false, motivo: 'escolha' };
  const db = dbDe(ctx);
  const c = db.prepare('SELECT * FROM memory_conflitos WHERE id = ? AND user_id = ? AND resolucao IS NULL').get(Number(conflitoId), ctx.userId);
  if (!c) return { ok: false, motivo: 'nao-encontrado' };
  const [fica, sai] = manter === 'b' ? [c.memoria_b, c.memoria_a] : [c.memoria_a, c.memoria_b];
  preencher(db, fica, { estado: 'ativo', validado_em: Date.now() });
  if (manter === 'ambos') preencher(db, sai, { estado: 'ativo' });
  else { preencher(db, sai, { estado: 'arquivado' }); preencher(db, fica, { substitui_id: sai }); }
  db.prepare("UPDATE memory_conflitos SET resolucao = ?, resolvido_por = 'dono' WHERE id = ?").run(`manter:${manter}`, c.id);
  audit('memory.v2.conflito', ctx, { manter });
  return { ok: true };
}

/** A pergunta dos conflitos pendentes para o próximo resumo (texto curto; vazio se não há). */
export function perguntasDosConflitos(ctx, opts = {}) {
  const r = listarConflitos(ctx, opts);
  if (r.desligada || !r.conflitos.length) return '';
  const linhas = r.conflitos.slice(0, 5).map((c) => `- #${c.id}: "${curto(c.a?.conteudo, 100)}" x "${curto(c.b?.conteudo, 100)}"`);
  return `**Memória: informações em conflito** (qual vale? responda pelo painel)\n${linhas.join('\n')}`;
}

export { ORIGENS };
