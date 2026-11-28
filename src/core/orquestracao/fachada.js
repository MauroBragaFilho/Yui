// B2.3: FACHADA ÚNICA DE ORQUESTRAÇÃO. Recebe um RequestContext (runtime/contratos.js) e conduz, sempre na mesma ordem:
//   interpretar -> Security.evaluate (matriz do policyEngine + registro: classe de risco, canal, papel) -> Runtime.execute (ferramenta do registro) -> resposta,
// com registro proporcional (logs/fachada.jsonl, sem texto bruto: só hashes) e idempotência (a mesma chave devolve a mesma resposta, sem decidir de novo).
//
// Chave YUI_FACHADA: off (PADRÃO: nada é chamado) | sombra (roda em paralelo, decide e REGISTRA o que faria; NUNCA executa e nunca atrasa a resposta)
// | ativo (aceito, mas até a B2.4 fica igual à sombra: a execução só é ligada quando a B2.4 entregar a autorização assinada; `execucaoLiberada`).
// Nada aqui muda o comportamento de produção: os pontos de entrada (B2.6, ./adaptadores.js) só chamam `emSombra()`, que não devolve nada útil e não lança.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { validarRequestContext, validarInterpretResult, conferirPermissao } from '../runtime/contratos.js';
import { validarParametros } from '../runtime/toolDefinition.js';
import { registroPadrao } from '../runtime/registro.js';
import { getPolicyEngine } from '../security/policyEngine.js';
import { POLICY_STATES } from '../permissions.js';
import { ORIGINS, stricter } from '../security/permissionMatrix.js';
import { createIdemCache } from '../channel/protocol.js';

export const MODOS = Object.freeze(['off', 'sombra', 'ativo']);
export const POLITICA_DA_FACHADA = 'fachada-b2.3-v1';

/** Modo pedido pela chave (desconhecido = off). */
export function modoDaFachada(env = process.env) {
  const m = String(env.YUI_FACHADA ?? 'off').trim().toLowerCase();
  return MODOS.includes(m) ? m : 'off';
}

export const hashCurto = (v) => (v === undefined || v === null || v === '' ? null : crypto.createHash('sha256').update(String(v)).digest('hex').slice(0, 16));

/** JSON canônico (chaves ordenadas) para o hash dos parâmetros. */
function canonico(v) {
  if (Array.isArray(v)) return `[${v.map(canonico).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonico(v[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}
export const hashDosParametros = (p) => crypto.createHash('sha256').update(canonico(p ?? {})).digest('hex');

/**
 * Interpretador padrão da B2.3: só aceita a intenção DECLARADA pelo ponto de entrada (a rota da API, o comando, a pré-rota que o código já reconheceu).
 * Texto livre sem intenção declarada = abstain (o interpretador de verdade, com regras e modelo, é da B2.4/B2.5). Nunca executa nada.
 */
export function interpretadorPadrao(entrada = {}) {
  const it = entrada.intencao;
  if (it && typeof it.id === 'string' && it.id) {
    return { status: 'classified', intents: [{ id: it.id, entities: {}, confidence: 1, missing: [], source: it.fonte === 'rule' ? 'rule' : 'preroute' }], ambiguous: false, reasons: ['intenção declarada pelo ponto de entrada'], parserVersion: 'declarada-1' };
  }
  return { status: 'abstain', intents: [], ambiguous: false, reasons: ['sem intenção declarada (texto livre fica com o fluxo atual)'], parserVersion: 'declarada-1' };
}

const PAPEL_DO_MOTOR = { owner: 'OWNER', trusted: 'TRUSTED', member: 'MEMBER', guest: 'GUEST', blocked: 'BLOCKED' };

/** Origem confiável do motor de políticas a partir do RequestContext. */
export function origemDoMotor(ctx) {
  if (ctx?.channel?.type === 'discord') return ctx.channel.kind === 'public' ? ORIGINS.DISCORD_GUILD : ORIGINS.DISCORD_DM;
  return ctx?.channel?.local === true ? ORIGINS.LOCAL_PC : ORIGINS.REMOTE;
}

/**
 * Security.evaluate: ferramenta do registro + matriz + papel + canal + parâmetros. O motor é injetado e só o `evaluate` dele é usado (não audita, não muda nada).
 * Default-deny: ferramenta fora do registro, desligada, papel/canal não permitidos, matriz que nega ou parâmetros inválidos.
 */
export function avaliarSeguranca(ctx, { toolId, params } = {}, { registro = registroPadrao(), engine = getPolicyEngine() } = {}) {
  const base = { policyVersion: POLITICA_DA_FACHADA, toolId: toolId ?? null, toolVersion: null, riskClass: null, column: null };
  const negar = (reason, extra = {}) => ({ ...base, ...extra, decision: 'deny', estado: POLICY_STATES.DENY, reason });
  const def = toolId ? registro.consultar(toolId) : null;
  if (!def) return negar('ferramenta fora do registro (negada por padrão)');
  const info = { toolId: def.id, toolVersion: def.version, riskClass: def.riskClass, auditLevel: def.auditLevel };
  let veredito = null;
  if (def.acaoMatriz) {
    veredito = engine.evaluate({ action: def.acaoMatriz, role: PAPEL_DO_MOTOR[ctx.principal.type] ?? ctx.principal.type, origin: origemDoMotor(ctx) });
    info.column = veredito.column ?? null;
  }
  const permissoes = !veredito || veredito.decision !== POLICY_STATES.DENY ? def.requiredPermissions : [];
  const perm = conferirPermissao(def, { principal: ctx.principal, canal: ctx.channel.type, permissoes });
  if (!perm.permitido) return negar(veredito?.decision === POLICY_STATES.DENY ? `matriz: ${veredito.reason}` : perm.motivo, info);
  if (params !== undefined && params !== null) {
    const v = validarParametros(def, params);
    if (!v.ok) return negar(`parâmetros inválidos: ${v.erros[0]}`, info);
  }
  let estado = veredito ? veredito.decision : POLICY_STATES.AUTO;
  if (!veredito && def.riskClass >= 3) estado = stricter(estado, POLICY_STATES.ASK); // sem linha na matriz e com efeito relevante: no mínimo pergunta
  if (def.confirmationPolicy === 'ask') estado = stricter(estado, POLICY_STATES.ASK);
  if (def.confirmationPolicy === 'critical') estado = stricter(estado, POLICY_STATES.CRITICAL);
  if (estado === POLICY_STATES.DENY) return negar('negado', info);
  if (estado === POLICY_STATES.AUTO) return { ...base, ...info, decision: 'allow', estado, reason: 'permitido pela matriz e pelo registro' };
  const critica = estado === POLICY_STATES.CRITICAL;
  return {
    ...base, ...info, decision: 'confirm', estado, reason: critica ? 'ação crítica: exige aprovação no computador da Yui' : 'exige confirmação',
    requiredApproval: { level: estado, allowedApprovalOrigin: critica ? 'LOCAL_PC' : 'ANY', ttlMs: critica ? 60_000 : 120_000 },
  };
}

/** Gravador padrão: uma linha JSON por decisão em logs/fachada.jsonl (YUI_FACHADA_LOG troca o caminho). Assíncrono; erro de disco é engolido. */
export function gravadorEmArquivo({ env = process.env } = {}) {
  const arquivo = env.YUI_FACHADA_LOG || path.join(process.cwd(), 'logs', 'fachada.jsonl');
  let pasta = false;
  return async (linha) => {
    try {
      if (!pasta) { await fs.promises.mkdir(path.dirname(arquivo), { recursive: true }); pasta = true; }
      await fs.promises.appendFile(arquivo, `${JSON.stringify(linha)}\n`, 'utf8');
    } catch { /* o registro nunca derruba nada */ }
  };
}

/**
 * Cria a fachada. Tudo injetável (os testes usam dublês). `executar(def, params, ctx)` é o Runtime.execute: só é chamado em modo ativo COM
 * `execucaoLiberada` (a B2.4 liga); em sombra, e em ativo sem a B2.4, a fachada decide e registra, sem executar.
 */
export function criarFachada({
  env = process.env, registro = null, engine = null, interpretar = interpretadorPadrao, executar = null, gravar = null,
  execucaoLiberada = false, agora = () => Date.now(), agendar = (fn) => setImmediate(fn), idem = createIdemCache({ max: 1000, ttlMs: 10 * 60_000 }),
  aprovacoes = null,
} = {}) {
  const reg = () => registro ?? registroPadrao();
  const motor = () => engine ?? getPolicyEngine();
  let gravador = gravar;
  const gravarLinha = (l) => { gravador ??= gravadorEmArquivo({ env }); return gravador(l); };

  /** Registro proporcional: sempre o resumo; com auditLevel "full" (classe >= 3) entram hash dos parâmetros, coluna da matriz e aprovação exigida. */
  function linhaDeRegistro(ctx, entrada, interp, dec, extra) {
    const l = {
      ts: new Date(agora()).toISOString(), modo: extra.modo, requestId: ctx?.requestId ?? null, correlationId: ctx?.correlationId ?? null,
      principalHash: hashCurto(ctx?.principal?.id), papel: ctx?.principal?.type ?? null, canal: ctx?.channel?.type ?? null, tipoDeCanal: ctx?.channel?.kind ?? null,
      origem: ctx?.origin?.type ?? null, ponto: entrada?.ponto ?? null, textoHash: hashCurto(entrada?.texto), interpretacao: interp?.status ?? null,
      toolId: dec?.toolId ?? null, toolVersion: dec?.toolVersion ?? null, riskClass: dec?.riskClass ?? null, decisao: dec?.decision ?? null, motivo: dec?.reason ?? null,
      executaria: dec?.decision === 'allow', executou: extra.executou === true, ms: extra.ms ?? null,
    };
    if (dec?.auditLevel === 'full') Object.assign(l, { paramsHash: entrada?.params ? hashDosParametros(entrada.params) : null, coluna: dec.column ?? null, aprovacao: dec.requiredApproval?.level ?? null });
    if (extra.erro) l.erro = extra.erro;
    return l;
  }

  /** O fluxo completo de um pedido. Nunca lança: erro vira deny. Com a mesma chave de idempotência (por pessoa), devolve a mesma resposta (replay: true). */
  // Fase D: `autorizacao` (opcional) = { consumir(dec) -> { ok, reason } }. Só é usada quando a decisão é "confirm" (classe 3 com confirmação
  // VINCULADA do approvalManager): a execução só acontece se o ticket for consumido agora (mesma ação, mesmos parâmetros, uso único, dentro do TTL).
  // Sem `autorizacao`, nada muda: "confirm" nunca executa.
  async function conduzir(ctx, entrada = {}, { modo = modoDaFachada(env), autorizacao = null } = {}) {
    const inicio = agora();
    const forma = validarRequestContext(ctx);
    if (!forma.ok) {
      const motivo = `contexto inválido: ${forma.erros[0]}`;
      await gravarLinha(linhaDeRegistro(ctx, entrada, null, { decision: 'deny', reason: motivo }, { modo, ms: agora() - inicio }));
      return { decisao: 'deny', motivo, executou: false, replay: false };
    }
    const chave = `${ctx.principal.id}\u0000${entrada.idempotencyKey ?? ctx.requestId}`;
    const { promise, replay } = idem.run(chave, async () => {
      let interp;
      try { interp = await interpretar(entrada, ctx); } catch { interp = null; }
      if (!interp || !validarInterpretResult(interp).ok) interp = { status: 'abstain', intents: [], ambiguous: false, reasons: ['interpretação inválida'], parserVersion: 'invalida' };
      const intencao = interp.status === 'classified' ? interp.intents[0] : null;
      const dec = intencao
        ? avaliarSeguranca(ctx, { toolId: intencao.id, params: entrada.params }, { registro: reg(), engine: motor() })
        : { decision: 'deny', reason: `nada a executar (${interp.status})`, toolId: null, policyVersion: POLITICA_DA_FACHADA };
      let executou = false; let resultado = null; let erro = null;
      // Fase D: confirmação vinculada pelo objeto autorizacao (consumir). Fase 4: pelo approvalManager (aprovacaoId). Qualquer uma libera UMA execução.
      let liberada = dec.decision === 'allow';
      if (!liberada && dec.decision === 'confirm' && modo === 'ativo' && execucaoLiberada && autorizacao && typeof autorizacao.consumir === 'function') {
        let c = null;
        try { c = autorizacao.consumir(dec); } catch { c = null; }
        if (c?.ok === true) liberada = true;
        else dec.reason = `confirmação vinculada recusada: ${String(c?.reason ?? 'sem aprovação válida')}`;
      }
      let aprovacao = null;
      const execucaoPossivel = modo === 'ativo' && execucaoLiberada && typeof executar === 'function';
      if (!liberada && execucaoPossivel && dec.decision === 'confirm' && entrada.aprovacaoId && aprovacoes && typeof aprovacoes.consume === 'function') {
        const def = reg().consultar(dec.toolId);
        let c;
        try { c = aprovacoes.consume(String(entrada.aprovacaoId), { action: dec.toolId, params: entrada.params ?? {}, toolVersion: def?.version }); } catch { c = { ok: false, reason: 'falha ao conferir a aprovação' }; }
        aprovacao = c.ok ? 'consumida' : String(c.reason ?? 'sem aprovação válida');
        if (c.ok) liberada = true;
      }
      if (execucaoPossivel && liberada) {
        try { resultado = await executar(reg().consultar(dec.toolId), entrada.params ?? {}, ctx); executou = true; } catch (e) { erro = String(e?.code ?? 'ERRO'); }
      }
      await gravarLinha(linhaDeRegistro(ctx, entrada, interp, dec, { modo, executou, ms: agora() - inicio, erro }));
      // o cache de idempotência do canal guarda só { ok: true, payload } (erro de execução não fica guardado: a próxima tentativa decide de novo)
      if (aprovacao === 'consumida' && executou) { try { aprovacoes.enacted?.(String(entrada.aprovacaoId), { executionTimeMs: agora() - inicio, exitCode: resultado?.ok === false ? 1 : 0 }); } catch { /* */ } }
      const payload = { decisao: dec.decision, motivo: dec.reason, toolId: dec.toolId ?? null, riskClass: dec.riskClass ?? null, interpretacao: interp.status, executou, resultado, ...(dec.requiredApproval ? { aprovacao: dec.requiredApproval } : {}), ...(aprovacao ? { autorizacao: aprovacao } : {}) };
      return erro ? { ok: false, payload } : { ok: true, payload };
    });
    try { return { ...(await promise).payload, replay }; } catch { return { decisao: 'deny', motivo: 'falha interna da fachada', executou: false, replay }; }
  }

  /**
   * Ponto de uso da B2.6: em off não faz NADA (nem monta o contexto); em sombra/ativo agenda a condução para depois (setImmediate), sempre em modo
   * sombra, e volta na hora. `montar()` devolve { ctx, entrada } e só roda fora do caminho da resposta. Nunca lança; nunca executa ferramenta.
   * @returns {boolean} se agendou
   */
  function sombra(montar) {
    let modo;
    try { modo = modoDaFachada(env); } catch { return false; }
    if (modo === 'off') return false;
    try {
      agendar(() => {
        Promise.resolve().then(() => montar()).then((m) => (m && m.ctx ? conduzir(m.ctx, m.entrada ?? {}, { modo: 'sombra' }) : null)).catch(() => {});
      });
      return true;
    } catch { return false; }
  }

  /**
   * Fase 4: abre a autorização VINCULADA de uma ferramenta que a Security manda confirmar (versão da ferramenta, hash dos parâmetros, uso único; o TTL das
   * classes 3-4 é o do approvalManager, 10 min). Devolve { ok: true, ticket } ou { ok: false, decisao, motivo } (negada, ou permitida sem confirmação).
   */
  function pedirAutorizacao(ctx, { toolId, params, resumo = '', previa = '', sessionId = null } = {}) {
    if (!aprovacoes || typeof aprovacoes.request !== 'function') return { ok: false, decisao: 'deny', motivo: 'sem gerenciador de aprovações' };
    const dec = avaliarSeguranca(ctx, { toolId, params }, { registro: reg(), engine: motor() });
    if (dec.decision !== 'confirm') return { ok: false, decisao: dec.decision, motivo: dec.reason };
    const ticket = aprovacoes.request({
      action: dec.toolId, params: params ?? {}, level: dec.estado === POLICY_STATES.CRITICAL ? 'CRITICAL' : 'ASK', riskClass: dec.riskClass, toolVersion: dec.toolVersion, maxUses: 1,
      requester: { userId: ctx.principal.id, role: String(ctx.principal.type).toUpperCase() }, origin: origemDoMotor(ctx), sessionId, canonicalTarget: dec.toolId, summary: resumo, preview: previa,
    });
    return { ok: true, ticket };
  }

  return { conduzir, sombra, pedirAutorizacao, modo: () => modoDaFachada(env), avaliar: (ctx, pedido) => avaliarSeguranca(ctx, pedido, { registro: reg(), engine: motor() }) };
}

let compartilhada = null;
/** A fachada do processo (preguiçosa: em off os pontos de entrada nem chegam a criá-la). */
export function fachadaPadrao() {
  compartilhada ??= criarFachada();
  return compartilhada;
}
export function resetFachadaParaTestes() { compartilhada = null; }

/** Atalho da B2.6: `emSombra(() => ({ ctx, entrada }))`. Em off devolve false sem tocar em nada; nunca lança. */
export function emSombra(montar, env = process.env) {
  try {
    if (modoDaFachada(env) === 'off') return false;
    return fachadaPadrao().sombra(montar);
  } catch { return false; }
}
