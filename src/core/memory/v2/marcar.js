// FASE F / Fase 2 (memória v2): a parte de GRAVAR que é comum ao `lembrarV2` (memoriaV2.js) e ao `store.remember` (store.js):
// preencher as colunas novas da migração e tratar o conflito do mesmo assunto (doc 04 §4). Só mexe no banco que recebe (o wrapper do db.js),
// sem importar o store.js nem o adaptador (os dois importam este módulo: nada de ciclo).
import { resolverConflito } from './politica.js';

/** Sem acento, minúsculas, espaços únicos: a mesma normalização que compara textos e assuntos. */
export const norm = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
export const curto = (t, n = 120) => String(t ?? '').slice(0, n);

/** Assunto como é guardado: normalizado e com até 80 caracteres; vazio vira null. */
export function assuntoNormalizado(assunto) {
  const a = assunto ? norm(assunto).slice(0, 80) : '';
  return a || null;
}

export function preencher(db, id, campos) {
  const chaves = Object.keys(campos);
  db.prepare(`UPDATE memories SET ${chaves.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...chaves.map((c) => campos[c]), id);
}

/** Itens do mesmo assunto, ativos ou contestados, do mesmo usuário (fora o próprio). */
export function mesmoAssunto(db, userId, assunto, exceto) {
  if (!assunto) return [];
  return db.prepare("SELECT * FROM memories WHERE user_id = ? AND assunto = ? AND id <> ? AND estado IN ('ativo','contestado') ORDER BY id DESC LIMIT 20")
    .all(userId, assunto, exceto);
}

export function registrarConflito(db, userId, a, b, now) {
  db.prepare('INSERT INTO memory_conflitos (user_id, memoria_a, memoria_b, detectado_em) VALUES (?, ?, ?, ?)').run(userId, a, b, now);
}

/**
 * Preenche as colunas da v2 da linha `id` e trata o conflito do mesmo assunto. Roda dentro da transação de quem chama.
 * @param {object} db  wrapper do banco (prepare)
 * @param {{ id: number, userId: string, politica: object, origem: string, texto: string, type: string, assunto?: string|null, projeto?: string|null, evidencia?: string|null, now?: number }} p
 *   `politica`: o retorno de politicaDeGravacao com grava:true. `type`: o tipo do item (decisão e preferência nunca são substituídas sozinhas).
 * @returns {null|'substituido'|'contestado'}
 */
export function aplicarMarca(db, { id, userId, politica: p, origem, texto, type, assunto = null, projeto = null, evidencia = null, now = Date.now() }) {
  preencher(db, id, {
    classe: p.classe, confianca: p.confianca, origem, evidencia: evidencia ? curto(evidencia, 300) : null,
    projeto: projeto ? curto(projeto, 80) : null, assunto, sensibilidade: p.sensibilidade, tipo_v2: p.tipoV2,
    validado_em: origem === 'dono_disse' ? now : null, estado: 'ativo',
  });
  let conflito = null;
  // Episódio (ferramenta/web) não contesta fato: fica só como registro.
  if (assunto && (!p.tipoV2 || p.tipoV2 === 'procedure')) {
    const novo = { id, type, classe: p.classe, origem };
    for (const antigo of mesmoAssunto(db, userId, assunto, id)) {
      if (norm(antigo.content) === norm(texto)) continue;
      if (resolverConflito(antigo, novo) === 'substituir') {
        preencher(db, antigo.id, { estado: 'arquivado' });
        preencher(db, id, { substitui_id: antigo.id });
        conflito = conflito ?? 'substituido';
      } else {
        preencher(db, antigo.id, { estado: 'contestado' });
        preencher(db, id, { estado: 'contestado' });
        registrarConflito(db, userId, antigo.id, id, now);
        conflito = 'contestado';
      }
    }
  }
  return conflito;
}

/** Marca os conflitos ainda abertos que citam algum destes itens como resolvidos. */
export function resolverConflitosDe(db, userId, ids, resolucao, por = 'dono') {
  for (const id of ids) {
    db.prepare('UPDATE memory_conflitos SET resolucao = ?, resolvido_por = ? WHERE user_id = ? AND resolucao IS NULL AND (memoria_a = ? OR memoria_b = ?)')
      .run(resolucao, por, userId, id, id);
  }
}
