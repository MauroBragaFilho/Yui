// B2.1/B2.8: contratos da Fase B2 como VALIDADORES PUROS (sem rede, sem disco, sem relógio escondido). Só descrevem e conferem a forma:
// nada aqui executa, autoriza de verdade nem é chamado pela produção. Servem de base à fachada (B2.3) e aos testes estruturais.
// Fonte: docs/inteligencia/B2_1_Auditoria_e_Contratos.md §C.

export const CANAIS = Object.freeze(['discord', 'panel', 'android', 'desktop', 'system']);
export const TIPOS_DE_PRINCIPAL = Object.freeze(['owner', 'trusted', 'member', 'guest', 'blocked', 'system']);
export const NIVEIS_DE_AUTENTICACAO = Object.freeze(['local-secret', 'bearer', 'discord-session', 'none']);
export const TIPOS_DE_ORIGEM = Object.freeze(['direct', 'quoted', 'forwarded', 'external', 'voice', 'third_party_log']);
export const STATUS_DE_INTERPRETACAO = Object.freeze(['classified', 'ambiguous', 'abstain', 'out_of_scope']);
export const FONTES_DE_INTENCAO = Object.freeze(['rule', 'model', 'preroute']);
export const DECISOES = Object.freeze(['allow', 'confirm', 'deny']);
export const STATUS_DE_EXECUCAO = Object.freeze(['success', 'failed', 'rejected', 'timeout']);
const ESCOPOS_DE_MEMORIA = Object.freeze(['personal', 'public', 'none']);
const TIPOS_DE_CANAL_DA_CONVERSA = Object.freeze(['dm', 'private', 'public']);

const ehObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const ehTexto = (v) => typeof v === 'string' && v.trim() !== '';
const ehIso = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) && !Number.isNaN(Date.parse(v));
const resultado = (erros) => ({ ok: erros.length === 0, erros });

/** RequestContext (C.1). `principal` vem do backend, nunca do cliente: aqui só se confere a forma. */
export function validarRequestContext(ctx) {
  const e = [];
  if (!ehObjeto(ctx)) return resultado(['contexto ausente ou não é um objeto']);
  for (const k of ['requestId', 'correlationId']) if (!ehTexto(ctx[k])) e.push(`${k} ausente`);
  if (!ehIso(ctx.receivedAt)) e.push('receivedAt inválido (esperado ISO 8601)');
  if (!ehObjeto(ctx.principal)) e.push('principal ausente');
  else {
    if (!ehTexto(ctx.principal.id)) e.push('principal.id ausente');
    if (!TIPOS_DE_PRINCIPAL.includes(ctx.principal.type)) e.push('principal.type desconhecido');
    if (!NIVEIS_DE_AUTENTICACAO.includes(ctx.principal.authLevel)) e.push('principal.authLevel desconhecido');
  }
  if (!ehObjeto(ctx.channel)) e.push('channel ausente');
  else {
    if (!CANAIS.includes(ctx.channel.type)) e.push('channel.type desconhecido');
    if (ctx.channel.kind !== undefined && !TIPOS_DE_CANAL_DA_CONVERSA.includes(ctx.channel.kind)) e.push('channel.kind desconhecido');
  }
  if (!ehObjeto(ctx.origin)) e.push('origin ausente');
  else {
    if (!TIPOS_DE_ORIGEM.includes(ctx.origin.type)) e.push('origin.type desconhecido');
    if (typeof ctx.origin.trusted !== 'boolean') e.push('origin.trusted precisa ser booleano');
  }
  if (ctx.timezone !== 'America/Cuiaba') e.push('timezone precisa ser America/Cuiaba');
  if (ctx.locale !== undefined && ctx.locale !== 'pt-BR') e.push('locale precisa ser pt-BR');
  if (ctx.memoryScope !== undefined && !ESCOPOS_DE_MEMORIA.includes(ctx.memoryScope)) e.push('memoryScope desconhecido');
  return resultado(e);
}

/** InterpretResult (C.2). A interpretação NÃO executa nada: o validador também recusa um resultado que traga campo de execução. */
export function validarInterpretResult(r) {
  const e = [];
  if (!ehObjeto(r)) return resultado(['resultado ausente ou não é um objeto']);
  if (!STATUS_DE_INTERPRETACAO.includes(r.status)) e.push('status desconhecido');
  if (!Array.isArray(r.intents)) e.push('intents precisa ser uma lista');
  else {
    r.intents.forEach((it, i) => {
      if (!ehObjeto(it)) { e.push(`intents[${i}] não é um objeto`); return; }
      if (!ehTexto(it.id)) e.push(`intents[${i}].id ausente`);
      if (!ehObjeto(it.entities)) e.push(`intents[${i}].entities ausente`);
      if (typeof it.confidence !== 'number' || !(it.confidence >= 0 && it.confidence <= 1)) e.push(`intents[${i}].confidence fora de 0 a 1`);
      if (!Array.isArray(it.missing)) e.push(`intents[${i}].missing precisa ser uma lista`);
      if (!FONTES_DE_INTENCAO.includes(it.source)) e.push(`intents[${i}].source desconhecido`);
    });
    if ((r.status === 'abstain' || r.status === 'out_of_scope') && r.intents.length > 0) e.push(`status ${r.status} não pode trazer intenções`);
    if (r.status === 'classified' && r.intents.length === 0) e.push('status classified exige ao menos uma intenção');
  }
  if (typeof r.ambiguous !== 'boolean') e.push('ambiguous precisa ser booleano');
  else if ((r.status === 'ambiguous') !== r.ambiguous) e.push('ambiguous não combina com o status');
  if (!Array.isArray(r.reasons)) e.push('reasons precisa ser uma lista');
  if (!ehTexto(r.parserVersion)) e.push('parserVersion ausente');
  for (const proibido of ['execute', 'result', 'toolCalls', 'authorization']) if (proibido in r) e.push(`a interpretação não pode trazer "${proibido}" (ela não executa)`);
  return resultado(e);
}

/** Authorization (C.3): artefato do Security, vinculado a pessoa, ferramenta e parâmetros. */
export function validarAuthorization(a) {
  const e = [];
  if (!ehObjeto(a)) return resultado(['autorização ausente']);
  for (const k of ['id', 'principalId', 'toolId', 'toolVersion', 'paramsHash', 'policyVersion', 'signature']) if (!ehTexto(a[k])) e.push(`${k} ausente`);
  if (!Array.isArray(a.scope)) e.push('scope precisa ser uma lista');
  if (!ehIso(a.notBefore)) e.push('notBefore inválido');
  if (!ehIso(a.expiresAt)) e.push('expiresAt inválido');
  if (!Number.isInteger(a.maxUses) || a.maxUses < 1) e.push('maxUses precisa ser inteiro >= 1');
  if (!Number.isInteger(a.usedCount) || a.usedCount < 0) e.push('usedCount precisa ser inteiro >= 0');
  return resultado(e);
}

/** SecurityDecision (C.3). `allow` sem autorização e `confirm` sem aprovação exigida são recusados; `deny` nunca traz autorização. */
export function validarSecurityDecision(d) {
  const e = [];
  if (!ehObjeto(d)) return resultado(['decisão ausente']);
  if (!DECISOES.includes(d.decision)) e.push('decision desconhecida');
  if (!ehTexto(d.reason)) e.push('reason ausente');
  if (!ehTexto(d.policyVersion)) e.push('policyVersion ausente');
  if (d.decision === 'deny' && d.authorization) e.push('uma decisão deny não pode trazer autorização');
  if (d.decision === 'allow' && !d.authorization) e.push('uma decisão allow precisa trazer a autorização');
  if (d.decision === 'confirm') {
    if (!ehObjeto(d.requiredApproval)) e.push('uma decisão confirm precisa de requiredApproval');
    else {
      if (!['ASK', 'CRITICAL'].includes(d.requiredApproval.level)) e.push('requiredApproval.level desconhecido');
      if (!['LOCAL_PC', 'ANY'].includes(d.requiredApproval.allowedApprovalOrigin)) e.push('requiredApproval.allowedApprovalOrigin desconhecido');
      if (!Number.isInteger(d.requiredApproval.ttlMs) || d.requiredApproval.ttlMs <= 0) e.push('requiredApproval.ttlMs inválido');
    }
    if (d.authorization) e.push('uma decisão confirm ainda não traz autorização (ela nasce depois da aprovação)');
  }
  if (d.authorization) for (const m of validarAuthorization(d.authorization).erros) e.push(`authorization: ${m}`);
  return resultado(e);
}

/** ExecutionRequest (C.4). */
export function validarExecutionRequest(r) {
  const e = [];
  if (!ehObjeto(r)) return resultado(['pedido ausente']);
  for (const k of ['toolId', 'toolVersion', 'requestId', 'idempotencyKey']) if (!ehTexto(r[k])) e.push(`${k} ausente`);
  if (!('params' in r)) e.push('params ausente');
  for (const m of validarAuthorization(r.authorization).erros) e.push(`authorization: ${m}`);
  return resultado(e);
}

/** ExecutionResult (C.4). */
export function validarExecutionResult(r) {
  const e = [];
  if (!ehObjeto(r)) return resultado(['resultado ausente']);
  if (!STATUS_DE_EXECUCAO.includes(r.status)) e.push('status desconhecido');
  if (!ehIso(r.startedAt)) e.push('startedAt inválido');
  if (!ehIso(r.completedAt)) e.push('completedAt inválido');
  if (!Array.isArray(r.evidence)) e.push('evidence precisa ser uma lista');
  if (!Array.isArray(r.sideEffects)) e.push('sideEffects precisa ser uma lista');
  if (r.status !== 'success' && !ehObjeto(r.error)) e.push('uma execução sem sucesso precisa de error');
  if (r.status === 'success' && r.error) e.push('uma execução com sucesso não pode trazer error');
  return resultado(e);
}

/**
 * Permissão (validador puro, SEM efeito): a ferramenta exige permissões e o principal tem de trazê-las todas. Permissão AUSENTE = negado.
 * Também nega principal bloqueado, papel fora do que a ferramenta aceita, canal não permitido e ferramenta desligada.
 * @returns {{ permitido: boolean, motivo: string|null }}
 */
export function conferirPermissao(definicao, { principal, canal, permissoes } = {}) {
  if (!definicao || !ehObjeto(definicao)) return { permitido: false, motivo: 'ferramenta fora do registro' };
  if (definicao.enabled === false) return { permitido: false, motivo: 'ferramenta desligada' };
  if (!ehObjeto(principal) || !ehTexto(principal.type)) return { permitido: false, motivo: 'principal ausente' };
  if (principal.type === 'blocked') return { permitido: false, motivo: 'principal bloqueado' };
  if (!(definicao.roles ?? []).includes(principal.type)) return { permitido: false, motivo: `papel ${principal.type} não pode usar esta ferramenta` };
  if (canal !== undefined && !(definicao.allowedChannels ?? []).includes(canal)) return { permitido: false, motivo: `canal ${canal} não é permitido para esta ferramenta` };
  const tem = new Set(Array.isArray(permissoes) ? permissoes : []);
  const faltando = (definicao.requiredPermissions ?? []).filter((p) => !tem.has(p));
  if (faltando.length) return { permitido: false, motivo: `permissão ausente: ${faltando.join(', ')}` };
  return { permitido: true, motivo: null };
}

/**
 * A autorização vale para ESTE pedido? (identidade, ferramenta, versão, hash dos parâmetros, validade e usos). Pura: o relógio e o hash vêm de fora.
 * Autorização ausente = negado.
 */
export function conferirAutorizacao(autorizacao, { principalId, toolId, toolVersion, paramsHash, agora = Date.now() } = {}) {
  const forma = validarAuthorization(autorizacao);
  if (!forma.ok) return { valida: false, motivo: autorizacao ? `autorização malformada: ${forma.erros[0]}` : 'autorização ausente' };
  if (autorizacao.principalId !== principalId) return { valida: false, motivo: 'autorização de outra pessoa' };
  if (autorizacao.toolId !== toolId) return { valida: false, motivo: 'autorização de outra ferramenta' };
  if (autorizacao.toolVersion !== toolVersion) return { valida: false, motivo: 'autorização de outra versão da ferramenta' };
  if (autorizacao.paramsHash !== paramsHash) return { valida: false, motivo: 'os parâmetros diferem do que foi autorizado' };
  if (agora < Date.parse(autorizacao.notBefore)) return { valida: false, motivo: 'autorização ainda não vale' };
  if (agora >= Date.parse(autorizacao.expiresAt)) return { valida: false, motivo: 'autorização expirada' };
  if (autorizacao.usedCount >= autorizacao.maxUses) return { valida: false, motivo: 'autorização já usada' };
  return { valida: true, motivo: null };
}
