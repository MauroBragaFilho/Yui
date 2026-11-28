import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { audit } from '../audit.js';
import { segredoLocal } from './segredoLocal.js';
import { ROLES } from '../permissions.js';
import { ORIGINS } from './permissionMatrix.js';

/**
 * Tickets de aprovação (Fase 1, especificação §3 e §4).
 *
 * Toda ação que precisa de um "sim" humano vira um ApprovalPlan imutável. O ticket:
 *  - tem validade (CRITICAL 60 s, ASK 120 s) e vale UMA vez: ao ser consumido vira CONSUMED no mesmo tick;
 *  - guarda o hash SHA-256 canônico dos parâmetros. Na hora de executar, `consume()` recalcula o hash com o que
 *    realmente vai ser executado: qualquer diferença de um caractere cancela o ticket (adulteração);
 *  - leva uma assinatura HMAC feita com uma chave que só existe na memória deste processo;
 *  - nível CRITICAL só pode ser aprovado por origem LOCAL_PC (canal local autenticado). Pedido vindo da API,
 *    do Tailscale ou do Discord é recusado e registrado como violação;
 *  - ticket expirado, recusado ou consumido não volta a valer (replay): o id fica guardado por 1 hora só para
 *    reconhecer a tentativa.
 * Tudo é auditado (`policy.approval_created`, `policy.approved`, `policy.rejected`, `policy.expired`,
 * `policy.enacted`, `policy.violation`). A decisão de QUAL nível uma ação exige é do motor de políticas.
 *
 * B2.5 (autorização vinculada, doc 03 §1), tudo opcional e compatível com quem já chama `request`:
 *  - `toolVersion`: a autorização vale só para essa versão da ferramenta; `consume` com outra versão cancela;
 *  - `maxUses` (padrão 1): quantas execuções a mesma aprovação cobre (cada uma confere ação e parâmetros);
 *  - `riskClass` 3 ou 4: TTL próprio, YUI_APPROVAL_TTL_CLASSE_3_4_MS (padrão 10 min); `ttlMs` explícito vence (limitado a 24 h);
 *  - persistência opcional (`persistFile` ou YUI_APPROVALS_FILE): grava só metadados e o hash dos parâmetros (nunca os parâmetros), com a
 *    assinatura feita pela chave do segredo LOCAL (segredoLocal.js), para que uma reinicialização não perca nem falsifique tickets.
 */

export const LEVELS = Object.freeze({ ASK: 'ASK', CRITICAL: 'CRITICAL' });
export const TTL_MS = Object.freeze({ ASK: 120_000, CRITICAL: 60_000 });
export const STATUS = Object.freeze({ PENDING: 'PENDING', APPROVED: 'APPROVED', REJECTED: 'REJECTED', EXPIRED: 'EXPIRED', CONSUMED: 'CONSUMED' });
const POLICY_VERSION = '1.0.0';
const RETAIN_MS = 60 * 60 * 1000;
const MAX_RETAINED = 2000;

export class ApprovalError extends Error {
  constructor(message, status = 400, code = 'ERRO') {
    super(message);
    this.name = 'ApprovalError';
    this.status = status;
    this.code = code;
  }
}

/** JSON determinístico: chaves em ordem alfabética (recursivo), sem campos indefinidos. */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value === undefined ? null : value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  return `{${Object.keys(value).filter((k) => value[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

export const hashParams = (params) => crypto.createHash('sha256').update(canonicalJson(params ?? {})).digest('hex');

const clip = (s, n) => String(s ?? '').slice(0, n);
const clone = (v) => JSON.parse(JSON.stringify(v ?? {}));

const MAX_TTL_MS = 24 * 60 * 60 * 1000;
export const TTL_CLASSE_3_4_PADRAO_MS = 10 * 60 * 1000;

/** TTL efetivo do ticket (B2.5). Sem riskClass/ttlMs: o de sempre (ASK 120 s, CRITICAL 60 s). */
export function ttlDoTicket({ level, riskClass = null, ttlMs = null } = {}, env = process.env) {
  const n = Number(ttlMs);
  if (ttlMs !== null && ttlMs !== undefined && Number.isFinite(n) && n > 0) return Math.min(n, MAX_TTL_MS);
  if (riskClass === 3 || riskClass === 4) {
    const v = Number(env.YUI_APPROVAL_TTL_CLASSE_3_4_MS);
    return Number.isFinite(v) && v > 0 ? Math.min(v, MAX_TTL_MS) : TTL_CLASSE_3_4_PADRAO_MS;
  }
  return TTL_MS[level];
}

export function createApprovalManager({ auditFn = audit, now = () => Date.now(), key = null, persistFile = process.env.YUI_APPROVALS_FILE || null, env = process.env } = {}) {
  const records = new Map(); // id -> { ticket, sig, waiters, timer }
  const stats = { created: 0, approved: 0, rejected: 0, expired: 0, consumed: 0, violations: 0 };
  // Com persistência a chave tem de sobreviver à reinicialização: vem do segredo local (nunca gravado junto dos tickets).
  if (!key) key = persistFile ? segredoLocal(env) : crypto.randomBytes(32);

  // Ticket antigo (sem toolVersion/maxUses) assina exatamente como antes.
  const sign = (t) => crypto.createHmac('sha256', key).update([t.id, t.action, t.paramsHash, t.levelRequired, t.expiresAt, t.requesterId, t.requesterOrigin,
    ...(t.toolVersion != null || t.maxUses !== 1 ? [t.toolVersion ?? '', t.maxUses] : [])].join('|')).digest('hex');
  // Assinatura do ESTADO persistido (status, usos, aprovador, versão da política): editar o arquivo não aprova nem reabre ticket.
  const signEstado = (t, sig) => crypto.createHmac('sha256', key).update(['estado', sig, t.status, t.uses ?? 0, t.approverId ?? '', t.approverOrigin ?? '', t.approvedAt ?? '', t.policyVersion ?? ''].join('|')).digest('hex');
  const igual = (a, b) => typeof a === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

  function persist() {
    if (!persistFile) return;
    try {
      const vivos = [];
      for (const rec of records.values()) if (rec.ticket.status === STATUS.PENDING || rec.ticket.status === STATUS.APPROVED) vivos.push({ ticket: rec.ticket, sig: rec.sig, est: signEstado(rec.ticket, rec.sig) });
      fs.mkdirSync(path.dirname(persistFile), { recursive: true });
      const tmp = `${persistFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ v: 1, tickets: vivos }), { mode: 0o600 });
      fs.renameSync(tmp, persistFile);
    } catch { /* persistência nunca derruba a política */ }
  }
  const ctxOf = (t) => ({ userId: t.requesterId ?? null, role: t.requesterRole ?? null, platform: 'policy', channelKind: null });
  const view = (t) => ({
    id: t.id, policyVersion: t.policyVersion, createdAt: t.createdAt, expiresAt: t.expiresAt, requesterId: t.requesterId, requesterRole: t.requesterRole,
    requesterOrigin: t.requesterOrigin, sessionId: t.sessionId, action: t.action, canonicalTarget: t.canonicalTarget, paramsHash: t.paramsHash,
    levelRequired: t.levelRequired, allowedApprovalOrigin: t.allowedApprovalOrigin, summary: t.summary, preview: t.preview, status: t.status,
    approvedAt: t.approvedAt, approverId: t.approverId, approverOrigin: t.approverOrigin,
    toolVersion: t.toolVersion ?? null, riskClass: t.riskClass ?? null, maxUses: t.maxUses ?? 1, uses: t.uses ?? 0,
  });

  // Recarrega o que estava pendente/aprovado (B2.5). Assinatura inválida ou vencido: descartado (e registrado).
  if (persistFile) {
    try {
      const dados = JSON.parse(fs.readFileSync(persistFile, 'utf8'));
      for (const item of Array.isArray(dados?.tickets) ? dados.tickets : []) {
        const t = item?.ticket;
        if (!t?.id || typeof item.sig !== 'string') continue;
        const esperado = sign(t);
        if (item.sig.length !== esperado.length || !crypto.timingSafeEqual(Buffer.from(item.sig), Buffer.from(esperado))) { violation(t, 'ticket_persistido_adulterado'); continue; }
        if (!igual(item.est, signEstado(t, item.sig))) { violation(t, 'ticket_persistido_adulterado'); continue; }
        if (t.policyVersion !== POLICY_VERSION) continue; // aprovação de outra versão da política não sobrevive ao deploy
        if (now() >= t.expiresAt || (t.status !== STATUS.PENDING && t.status !== STATUS.APPROVED)) continue;
        const rec = { ticket: t, sig: item.sig, waiters: [], timer: null, settledAt: null };
        rec.timer = setTimeout(() => expire(rec), Math.max(0, t.expiresAt - now()));
        rec.timer.unref?.();
        records.set(t.id, rec);
      }
    } catch { /* arquivo ausente ou ilegível: começa vazio */ }
  }

  function violation(ticket, violationType, extra = {}) {
    stats.violations += 1;
    try {
      auditFn('policy.violation', ticket ? ctxOf(ticket) : null, { approvalId: ticket?.id ?? extra.approvalId ?? null, action: ticket?.action ?? null, violationType, attemptedOrigin: extra.attemptedOrigin ?? null });
    } catch { /* auditoria nunca derruba a política */ }
  }

  function settle(rec) {
    clearTimeout(rec.timer);
    const v = view(rec.ticket);
    for (const resolve of rec.waiters.splice(0)) resolve(v);
  }

  function prune() {
    const t = now();
    for (const [id, rec] of records) {
      if (rec.ticket.status !== STATUS.PENDING && t - (rec.settledAt ?? t) > RETAIN_MS) records.delete(id);
    }
    if (records.size > MAX_RETAINED) {
      for (const [id, rec] of records) {
        if (records.size <= MAX_RETAINED) break;
        if (rec.ticket.status !== STATUS.PENDING) records.delete(id);
      }
    }
  }

  function expire(rec) {
    if (rec.ticket.status !== STATUS.PENDING && rec.ticket.status !== STATUS.APPROVED) return;
    rec.ticket.status = STATUS.EXPIRED;
    rec.settledAt = now();
    stats.expired += 1;
    try { auditFn('policy.expired', ctxOf(rec.ticket), { approvalId: rec.ticket.id, action: rec.ticket.action, timeoutMs: rec.ticket.expiresAt - rec.ticket.createdAt }); } catch { /* */ }
    settle(rec);
  }

  /**
   * Abre um ticket PENDING.
   * @param {{ action: string, params?: object, level: 'ASK'|'CRITICAL', requester?: object, origin?: string, sessionId?: string, canonicalTarget?: string, summary?: string, preview?: string }} plan
   */
  function request(plan) {
    const level = plan?.level;
    if (!Object.values(LEVELS).includes(level)) throw new ApprovalError('nível de aprovação inválido', 400, 'NIVEL');
    if (!plan.action || typeof plan.action !== 'string') throw new ApprovalError('ação ausente', 400, 'ACAO');
    prune();
    const t0 = now();
    const params = clone(plan.params);
    const ttl = ttlDoTicket({ level, riskClass: plan.riskClass ?? null, ttlMs: plan.ttlMs ?? null }, env);
    const maxUses = Number.isInteger(plan.maxUses) && plan.maxUses >= 1 ? Math.min(plan.maxUses, 100) : 1;
    const ticket = {
      id: crypto.randomUUID(),
      policyVersion: POLICY_VERSION,
      createdAt: t0,
      expiresAt: t0 + ttl,
      toolVersion: plan.toolVersion != null ? String(plan.toolVersion).slice(0, 40) : null,
      riskClass: plan.riskClass ?? null,
      maxUses,
      uses: 0,
      requesterId: plan.requester?.userId ?? null,
      requesterRole: plan.requester?.role ?? null,
      requesterOrigin: plan.origin ?? null,
      sessionId: plan.sessionId ?? null,
      action: plan.action,
      canonicalTarget: clip(plan.canonicalTarget, 500),
      paramsHash: hashParams(params),
      levelRequired: level,
      allowedApprovalOrigin: level === LEVELS.CRITICAL ? 'LOCAL_ONLY' : 'ANY_OWNER_CHANNEL',
      summary: clip(plan.summary, 300),
      preview: clip(plan.preview, 2000),
      status: STATUS.PENDING,
      approvedAt: null,
      approverId: null,
      approverOrigin: null,
      consumptionNonce: null,
    };
    const rec = { ticket, sig: sign(ticket), waiters: [], timer: null, settledAt: null };
    rec.timer = setTimeout(() => expire(rec), ttl);
    rec.timer.unref?.();
    records.set(ticket.id, rec);
    stats.created += 1;
    persist();
    try { auditFn('policy.approval_created', ctxOf(ticket), { approvalId: ticket.id, action: ticket.action, paramsHash: ticket.paramsHash, expiresAt: ticket.expiresAt, levelRequired: level }); } catch { /* */ }
    return view(ticket);
  }

  /** Resolve quando o ticket deixa de estar PENDING (aprovado, recusado ou expirado). */
  function waitFor(id) {
    const rec = records.get(String(id));
    if (!rec) return Promise.reject(new ApprovalError('ticket inexistente', 404, 'NAO_EXISTE'));
    if (rec.ticket.status !== STATUS.PENDING) return Promise.resolve(view(rec.ticket));
    return new Promise((resolve) => rec.waiters.push(resolve));
  }

  /**
   * Aprova ou recusa. CRITICAL só é aprovado por origem LOCAL_PC; recusar é permitido de qualquer origem do dono.
   * @param {{ approve: boolean, approverId?: string, approverRole?: string, approverOrigin?: string }} decision
   */
  function decide(id, { approve, approverId = null, approverRole = null, approverOrigin = null } = {}) {
    const rec = records.get(String(id));
    if (!rec) { violation(null, 'ticket_desconhecido', { approvalId: String(id).slice(0, 64), attemptedOrigin: approverOrigin }); throw new ApprovalError('Esse pedido de aprovação não existe (ou já foi descartado).', 404, 'NAO_EXISTE'); }
    const t = rec.ticket;
    if (t.status === STATUS.PENDING && now() >= t.expiresAt) expire(rec);
    if (t.status !== STATUS.PENDING) {
      violation(t, t.status === STATUS.EXPIRED ? 'ticket_expirado' : 'ticket_replay', { attemptedOrigin: approverOrigin });
      throw new ApprovalError(t.status === STATUS.EXPIRED ? 'Esse pedido de aprovação expirou.' : 'Esse pedido de aprovação já foi respondido.', t.status === STATUS.EXPIRED ? 410 : 409, t.status);
    }
    if (approverRole !== ROLES.OWNER) { violation(t, 'aprovador_nao_e_dono', { attemptedOrigin: approverOrigin }); throw new ApprovalError('Só o dono pode aprovar.', 403, 'PAPEL'); }
    if (approve && t.levelRequired === LEVELS.CRITICAL && approverOrigin !== ORIGINS.LOCAL_PC) {
      violation(t, 'aprovacao_critica_fora_do_pc', { attemptedOrigin: approverOrigin });
      throw new ApprovalError('Aprovação crítica só vale no computador da Yui (use o comando yui-aprovar).', 403, 'ORIGEM');
    }
    t.status = approve ? STATUS.APPROVED : STATUS.REJECTED;
    t.approvedAt = approve ? now() : null;
    t.approverId = approverId;
    t.approverOrigin = approverOrigin;
    if (approve) stats.approved += 1; else stats.rejected += 1;
    try { auditFn(approve ? 'policy.approved' : 'policy.rejected', { userId: approverId, role: approverRole, platform: 'policy', channelKind: null }, { approvalId: t.id, action: t.action, approverId, approverRole, approverOrigin, ...(approve ? {} : { reason: 'recusado' }) }); } catch { /* */ }
    if (!approve) rec.settledAt = now();
    settle(rec);
    persist();
    return view(t);
  }

  /**
   * Usa a aprovação para executar AGORA, uma única vez. Confere de novo ação e parâmetros.
   * Síncrono de propósito: verificar e marcar CONSUMED acontece no mesmo tick (sem corrida).
   * @returns {{ ok: true, nonce: string } | { ok: false, reason: string }}
   */
  function consume(id, { action, params, toolVersion } = {}) {
    const rec = records.get(String(id));
    if (!rec) { violation(null, 'ticket_desconhecido', { approvalId: String(id).slice(0, 64) }); return { ok: false, reason: 'aprovação inexistente' }; }
    const t = rec.ticket;
    if (t.status === STATUS.APPROVED && now() >= t.expiresAt) expire(rec);
    if (t.status !== STATUS.APPROVED) {
      if (t.status === STATUS.CONSUMED || t.status === STATUS.REJECTED || t.status === STATUS.EXPIRED) violation(t, t.status === STATUS.CONSUMED ? 'ticket_replay' : 'ticket_nao_aprovado');
      return { ok: false, reason: t.status === STATUS.CONSUMED ? 'aprovação já usada' : t.status === STATUS.EXPIRED ? 'aprovação expirada' : 'sem aprovação válida' };
    }
    if (!crypto.timingSafeEqual(Buffer.from(rec.sig), Buffer.from(sign(t)))) {
      t.status = STATUS.REJECTED; rec.settledAt = now(); violation(t, 'assinatura_invalida');
      return { ok: false, reason: 'ticket adulterado' };
    }
    if (String(action) !== t.action || hashParams(clone(params)) !== t.paramsHash) {
      t.status = STATUS.REJECTED; rec.settledAt = now(); violation(t, 'parametros_adulterados');
      return { ok: false, reason: 'o que seria executado difere do que foi aprovado' };
    }
    if (t.toolVersion != null && String(toolVersion ?? '') !== t.toolVersion) {
      t.status = STATUS.REJECTED; rec.settledAt = now(); violation(t, 'versao_da_ferramenta_diferente');
      persist();
      return { ok: false, reason: 'a versão da ferramenta mudou desde a aprovação' };
    }
    t.uses = (t.uses ?? 0) + 1;
    t.consumptionNonce = crypto.randomUUID();
    stats.consumed += 1;
    if (t.uses >= (t.maxUses ?? 1)) { t.status = STATUS.CONSUMED; rec.settledAt = now(); }
    persist();
    return { ok: true, nonce: t.consumptionNonce, usesLeft: (t.maxUses ?? 1) - t.uses };
  }

  /** Registra a execução concluída (ligada ao ticket consumido). */
  function enacted(id, { executionTimeMs = null, exitCode = null } = {}) {
    const rec = records.get(String(id));
    if (!rec) return;
    try { auditFn('policy.enacted', ctxOf(rec.ticket), { approvalId: rec.ticket.id, action: rec.ticket.action, executionTimeMs, exitCode }); } catch { /* */ }
  }

  /** Recusa tudo que ainda está pendente de uma sessão (execução cancelada ou terminada). */
  function cancelPending(sessionId) {
    let n = 0;
    for (const rec of records.values()) {
      if (rec.ticket.sessionId === sessionId && rec.ticket.status === STATUS.PENDING) {
        rec.ticket.status = STATUS.REJECTED; rec.settledAt = now(); stats.rejected += 1; n += 1;
        try { auditFn('policy.rejected', ctxOf(rec.ticket), { approvalId: rec.ticket.id, action: rec.ticket.action, reason: 'sessão encerrada' }); } catch { /* */ }
        settle(rec);
      }
    }
    return n;
  }

  /** Cópias para exibição (sem os parâmetros brutos). */
  function list({ status = STATUS.PENDING } = {}) {
    prune();
    const out = [];
    for (const rec of records.values()) {
      if (rec.ticket.status === STATUS.PENDING && now() >= rec.ticket.expiresAt) expire(rec);
      if (!status || rec.ticket.status === status) out.push(view(rec.ticket));
    }
    return out.sort((a, b) => a.createdAt - b.createdAt);
  }

  const get = (id) => { const rec = records.get(String(id)); return rec ? view(rec.ticket) : null; };

  return { request, waitFor, decide, consume, enacted, cancelPending, list, get, stats: () => ({ ...stats }), verifySignature: (id) => { const rec = records.get(String(id)); return Boolean(rec) && rec.sig === sign(rec.ticket); } };
}

let shared = null;
/** Gerenciador único do processo (o canal local e o agente usam o mesmo). */
export function getApprovalManager() {
  shared ??= createApprovalManager();
  return shared;
}
export function resetApprovalManagerForTests() {
  shared = null;
}
