// YUI DESKTOP: o fluxo de APROVAÇÃO do "ask" do /v1/desktop/autorizar (escrita, edição, MCP, subagente).
// Quando a Yui decide "ask", abre uma autorização VINCULADA no approvalManager:
//   ação 'desktop:<toolId>' + hash dos parâmetros (ferramenta, parâmetros, cwd e sessão) + versão da ferramenta + uso único + TTL 10 min.
// Avisa o dono por DM ("Desktop quer EDITAR D:\proj\x\arquivo.js — aprovar? sim K7QD / não K7QD"). Cada pedido tem um CÓDIGO curto e a
// resposta só vale com ele (revisão de segurança: um pedido trocado no meio do caminho, ou um "sim" dado para outra pergunta, nunca aprova).
// "sim K7QD", "aprovo K7QD" aprovam; "não K7QD" nega; o código com qualquer outra palavra ("ok K7QD") NEGA. Mensagem SEM o código não é
// resposta ao Desktop: segue a conversa normal (Fase D etc.) e o pedido continua pendente até expirar. Código de pedido trocado não aprova.
// O yui-guard consulta GET /v1/desktop/autorizacao/:id e, aprovado, repete o POST com o aprovacaoId: a Yui consome a autorização (mesma ação,
// mesmos parâmetros, mesma versão) e só então devolve allow. Mudou qualquer coisa -> nega; usada, expirada ou recusada -> nega.
import { getApprovalManager, LEVELS, STATUS, hashParams } from '../security/approvalManager.js';
import { ROLES } from '../permissions.js';
import { ORIGINS } from '../security/permissionMatrix.js';
import { randomInt } from 'node:crypto';
import { estadoVivoDoProcesso } from '../desktop/estadoVivo.js';

export const TTL_APROVACAO_DESKTOP_MS = 10 * 60 * 1000;
export const CANAL_DA_APROVACAO = 'discord_dm';
/** Quantos pedidos podem ficar abertos ao mesmo tempo. Com 20 pendentes, o pedido NOVO é recusado na hora; os antigos seguem abertos. */
export const MAX_PEDIDOS_ABERTOS = 20;

/** YUI_APROVACAO_LEVE (off | ativo, padrão off): corta o "sim CÓDIGO" em casos de baixo risco. Lida a cada uso. */
export const aprovacaoLeveLigada = (env = process.env) => String(env?.YUI_APROVACAO_LEVE ?? 'off').trim().toLowerCase() === 'ativo';

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
/** Aprovação inequívoca. "ok", "beleza", "pode", "uhum" NÃO aprovam. */
export const RE_APROVA = /^(?:sim|aprovo|aprovado|autorizo|sim,? aprovo|sim,? autorizo)[\s.!]*$/;
export const RE_NEGA = /^(?:nao|n|nego|negado|recuso|cancela|cancelar)[\s.!]*$/;

/** Código curto do pedido: 4 caracteres sem ambíguos (sem 0/O, 1/I/L). */
const ALFABETO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const novoCodigo = () => Array.from({ length: 4 }, () => ALFABETO[randomInt(ALFABETO.length)]).join('');
const RE_COM_CODIGO = /^(.+?)[\s,:-]+([a-z0-9]{4})[\s.!]*$/;

const VERBO = {
  'desktop.write': 'CRIAR/SOBRESCREVER', 'desktop.edit': 'EDITAR', 'desktop.mcp': 'USAR A FERRAMENTA', 'desktop.subagente': 'ABRIR UM SUBAGENTE em',
  'desktop.fora_leitura': 'LER (fora do projeto aberto)', 'desktop.fora_escrita': 'GRAVAR/EDITAR/APAGAR (fora do projeto aberto)', 'desktop.fora_comando': 'RODAR (fora do projeto aberto) o comando',
  'desktop.destrutivo': 'RODAR O COMANDO DESTRUTIVO', 'desktop.navegador_agir': 'CLICAR/PREENCHER no navegador do app:', 'desktop.envio_externo': 'ENVIAR DADOS PARA FORA (depois de ler uma página da web):',
  // ferramentas da PRÓPRIA Yui no servidor, pedidas pelo chat do Desktop (src/core/desktop/ferramentasServidor.js)
  'yui.google.agenda.criar': 'CRIAR NA AGENDA DO GOOGLE o evento', 'yui.google.tarefas.criar': 'CRIAR NO GOOGLE TAREFAS a tarefa', 'yui.google.tarefas.concluir': 'CONCLUIR NO GOOGLE TAREFAS a tarefa',
};
const ESTADO = { [STATUS.PENDING]: 'pendente', [STATUS.APPROVED]: 'aprovada', [STATUS.REJECTED]: 'negada', [STATUS.EXPIRED]: 'expirada', [STATUS.CONSUMED]: 'usada' };

export const acaoDoDesktop = (toolId) => `desktop:${toolId}`;
/** O que a aprovação cobre: a chamada inteira. Qualquer diferença muda o hash. */
export const vinculoDaChamada = ({ ferramenta, parametros, cwd, sessao }) => ({ ferramenta: String(ferramenta ?? ''), parametros: parametros ?? {}, cwd: cwd ?? null, sessao: String(sessao ?? '') });

export function ttlDaAprovacao(env = process.env) {
  const v = Number(env.YUI_DESKTOP_APROVACAO_TTL_MS);
  return Number.isFinite(v) && v > 0 ? Math.min(v, TTL_APROVACAO_DESKTOP_MS) : TTL_APROVACAO_DESKTOP_MS;
}

/** Texto exato da operação para o dono. */
export function resumoDaOperacao({ toolId, ferramenta, alvo, motivo = null, quem = 'Desktop' }) {
  const onde = String(alvo ?? '').slice(0, 300) || '(sem caminho)';
  const porque = motivo ? ` Motivo e impacto: ${String(motivo).slice(0, 400)}.` : '';
  if (toolId.startsWith('desktop.mcp')) return `${quem} quer USAR A FERRAMENTA MCP ${String(ferramenta).slice(0, 80)} no projeto ${onde}.${porque}`;
  if (porque) return `${quem} quer ${VERBO[toolId] ?? String(ferramenta).slice(0, 40).toUpperCase()} ${onde}.${porque}`;
  return `${quem} quer ${VERBO[toolId] ?? String(ferramenta).slice(0, 40).toUpperCase()} ${onde}`;
}

/**
 * @param {object} deps  aprovacoes (approvalManager), avisar(texto) -> Promise (DM do dono), env, agora
 */
export function criarAprovacoesDoDesktop({ aprovacoes = null, avisar = null, env = process.env, agora = () => Date.now(), gerarCodigo = novoCodigo, estadoVivo = null } = {}) {
  const am = () => aprovacoes ?? getApprovalManager();
  let aviso = avisar;
  const abertos = new Map(); // código -> { ticketId, canal, codigo }: cada código responde SÓ o pedido dele (vários pedidos podem ficar abertos juntos)
  const trocados = []; // códigos de pedidos substituídos (recusados): responder com eles não aprova nada
  const decisoes = new Set(); // quem pediu a aprovação e quer saber da resposta (a conversa da DM, src/cerebro/lacoDaDm.js): ({ id, codigo, aprovada }) => true se o pedido é dele
  const contar = (dados) => { let dele = false; for (const fn of decisoes) { try { if (fn(dados) === true) dele = true; } catch { /* um gancho com defeito nunca muda a decisão */ } } return dele; };
  const respostas = new Set(); // ganchos que também respondem na DM do dono (core/desktop/aparelhos.js: "sim 123456" do pareamento e "meus aparelhos do desktop")

  // o estado ao vivo (YUI_DESKTOP_ESTADO_VIVO): `waiting_dm` do pedido aberto até ele ser decidido (aprovado, negado, recusado no app, substituído) ou vencer; sem a chave ligada não rastreia nada
  const aguardandoNaDm = new Map(); // id da autorização -> encerrar()
  const marcarEspera = (id, ttlMs) => { try { aguardandoNaDm.get(id)?.(); aguardandoNaDm.set(id, (estadoVivo ?? estadoVivoDoProcesso()).iniciar('waiting_dm', { detalheChave: 'waiting_dm', ttlMs })); if (aguardandoNaDm.size > 50) { const [k, f] = aguardandoNaDm.entries().next().value; aguardandoNaDm.delete(k); f(); } } catch { /* o indicador nunca muda a aprovação */ } };
  const fimDaEspera = (id) => { try { const f = aguardandoNaDm.get(id); aguardandoNaDm.delete(id); f?.(); } catch { /* */ } };

  const recusar = (id, motivo = null) => { fimDaEspera(id); try { am().decide(id, { approve: false, approverId: 'dono', approverRole: ROLES.OWNER, approverOrigin: motivo }); } catch { /* já decidida ou expirada */ } };

  const esquecer = (codigo) => { abertos.delete(codigo); };
  const aposentar = (codigo) => { esquecer(codigo); trocados.push(codigo); if (trocados.length > 50) trocados.shift(); };
  const codigoDoTicket = (id) => { for (const [k, v] of abertos) if (v.ticketId === id) return k; return null; };

  /** Abre a autorização vinculada e avisa o dono. Vários pedidos ficam abertos ao mesmo tempo (cada código aprova só o dele); com 20 pendentes (MAX_PEDIDOS_ABERTOS), o NOVO é recusado na hora (devolve { recusado: true, motivo }) e os antigos seguem abertos. Cada pedido tem a sua validade. */
  function abrir({ ctx, toolId, riskClass, toolVersion, ferramenta, parametros, cwd, sessao, alvo, motivo = null, quem = 'Desktop' }) {
    const summary = resumoDaOperacao({ toolId, ferramenta, alvo, motivo, quem });
    // os que já foram decididos ou venceram saem da conta; se ainda restarem 20 pendentes, o NOVO pedido é recusado e nada antigo é mexido
    if (abertos.size >= MAX_PEDIDOS_ABERTOS) for (const [k, v] of [...abertos]) if (estado(v.ticketId)?.estado !== 'pendente') abertos.delete(k);
    if (abertos.size >= MAX_PEDIDOS_ABERTOS) return { id: null, recusado: true, avisado: false, resumo: summary, codigo: null, motivo: `já há ${MAX_PEDIDOS_ABERTOS} pedidos esperando a resposta do dono; este foi recusado (nada foi feito). Avise o dono para responder os pedidos abertos e peça de novo depois.` };
    const t = am().request({
      action: acaoDoDesktop(toolId), params: vinculoDaChamada({ ferramenta, parametros, cwd, sessao }), level: LEVELS.ASK, riskClass, toolVersion, maxUses: 1,
      ttlMs: ttlDaAprovacao(env), requester: { userId: String(ctx?.userId ?? ''), role: ROLES.OWNER }, origin: ORIGINS.REMOTE,
      sessionId: `desktop:${String(sessao).slice(0, 120)}`, canonicalTarget: String(alvo ?? ''), summary,
    });
    let codigo = String(gerarCodigo()).toUpperCase();
    for (let i = 0; i < 20 && (trocados.includes(codigo) || abertos.has(codigo)); i += 1) codigo = String(gerarCodigo()).toUpperCase();
    abertos.set(codigo, { ticketId: t.id, canal: CANAL_DA_APROVACAO, codigo });
    marcarEspera(t.id, ttlDaAprovacao(env));
    const emAberto = [...abertos.values()].filter((v) => estado(v.ticketId)?.estado === 'pendente').length;
    const varios = emAberto > 1 ? ` Há ${emAberto} pedidos abertos: cada código aprova só o pedido dele.` : '';
    const texto = `${summary} — aprovar? Responda "sim ${codigo}" ou "não ${codigo}" (vale ${Math.round(ttlDaAprovacao(env) / 60000)} min, uma vez só; sem o código não vale).${varios}`;
    let avisado = false;
    if (typeof aviso === 'function') {
      avisado = true;
      Promise.resolve().then(() => aviso(texto)).catch(() => { /* sem DM: a autorização expira sozinha */ });
    }
    return { id: t.id, expiresAt: t.expiresAt, avisado, resumo: summary, codigo };
  }

  /** Estado público de uma autorização do Desktop (null se não existe ou não é do Desktop). */
  function estado(id) {
    const t = am().get(String(id ?? '').slice(0, 64));
    if (!t || !String(t.action).startsWith('desktop:')) return null;
    const vencida = (t.status === STATUS.PENDING || t.status === STATUS.APPROVED) && agora() >= t.expiresAt;
    return { id: t.id, estado: vencida ? 'expirada' : ESTADO[t.status] ?? 'negada', expiraEm: t.expiresAt, resumo: t.summary };
  }

  /** Confere (e consome, se aprovada) a autorização para ESTA chamada. { ok, estado, motivo } */
  function conferir({ id, toolId, toolVersion, vinculo }) {
    const e = estado(id);
    if (!e) return { ok: false, estado: 'inexistente', motivo: 'autorização inexistente' };
    const t = am().get(e.id);
    if (t.action !== acaoDoDesktop(toolId) || t.paramsHash !== hashParams(vinculo) || (t.toolVersion ?? null) !== (toolVersion ?? null)) {
      if (e.estado === 'aprovada') am().consume(e.id, { action: acaoDoDesktop(toolId), params: vinculo, toolVersion }); // invalida a aprovação (violação registrada)
      return { ok: false, estado: 'diferente', motivo: 'a chamada mudou desde o pedido de aprovação (peça de novo)' };
    }
    if (e.estado !== 'aprovada') return { ok: false, estado: e.estado, motivo: `autorização ${e.estado}` };
    const r = am().consume(e.id, { action: acaoDoDesktop(toolId), params: vinculo, toolVersion });
    if (!r.ok) return { ok: false, estado: 'negada', motivo: r.reason };
    try { am().enacted(e.id, {}); } catch { /* */ }
    return { ok: true, estado: 'usada', motivo: 'aprovado pelo dono (uso único)' };
  }

  /**
   * Responde a autorização pendente SÓ se a mensagem do dono, no canal do aviso, trouxer o código do pedido ("sim K7QD").
   * Sem código: { handled: false } e o pedido continua pendente (a mensagem segue a conversa normal).
   * @returns {{ handled: boolean, text?: string, decisao?: 'aprovada'|'negada' }}
   */
  function responder({ texto, canal, ehDono = false } = {}) {
    if (!ehDono || canal !== CANAL_DA_APROVACAO) return { handled: false };
    for (const gancho of respostas) {
      try { const r = gancho({ texto, canal, ehDono }); if (r?.handled) return r; } catch { /* um gancho com defeito nunca derruba a aprovação do Desktop */ }
    }
    const m = RE_COM_CODIGO.exec(norm(texto));
    if (!m) return { handled: false };
    const palavra = m[1].trim();
    const codigo = m[2].toUpperCase();
    const ehResposta = RE_APROVA.test(palavra) || RE_NEGA.test(palavra);
    if (trocados.includes(codigo) && ehResposta) {
      return { handled: true, decisao: 'negada', text: `O pedido ${codigo} foi substituído por outro e já está NEGADO. Nada foi aprovado; confira o aviso mais recente.` };
    }
    const aberto = abertos.get(codigo);
    if (!aberto) {
      return { handled: false }; // código desconhecido ("sim isso"): não é resposta ao Desktop, segue a conversa normal
    }
    const { ticketId } = aberto;
    esquecer(codigo);
    const e = estado(ticketId);
    fimDaEspera(ticketId);
    if (!e || e.estado !== 'pendente') return { handled: true, decisao: 'negada', text: `O pedido ${codigo} já não vale (expirou ou foi decidido). Nada foi aprovado.` };
    if (RE_APROVA.test(palavra)) {
      try {
        am().decide(ticketId, { approve: true, approverId: 'dono', approverRole: ROLES.OWNER, approverOrigin: ORIGINS.DISCORD_DM });
        if (contar({ id: ticketId, codigo, aprovada: true })) return { handled: true, decisao: 'aprovada', text: `Aprovado (${codigo}). Vou fazer agora e já te digo se deu certo.` };
        return { handled: true, decisao: 'aprovada', text: `Aprovado (${codigo}). O Desktop pode fazer isso UMA vez (se a chamada mudar, peço de novo).` };
      } catch { return { handled: true, decisao: 'negada', text: 'Não consegui aprovar (o pedido já não vale).' }; }
    }
    recusar(ticketId, ORIGINS.DISCORD_DM);
    if (contar({ id: ticketId, codigo, aprovada: false })) return { handled: true, decisao: 'negada', text: `Negado (${codigo}). Não vou fazer isso.` };
    if (RE_NEGA.test(palavra)) return { handled: true, decisao: 'negada', text: `Negado (${codigo}). O Desktop não vai fazer isso.` };
    return { handled: true, decisao: 'negada', text: `Não entendi como aprovação, então NEGUEI o pedido ${codigo} do Desktop. Para aprovar, responda só "sim" + o código quando ele pedir de novo.` };
  }

  /** DM ao dono (o mesmo aviso do "ask"). false = sem canal de aviso. */
  const avisarDono = async (texto) => {
    if (typeof aviso !== 'function') return false;
    await aviso(texto);
    return true;
  };

  /** As autorizações do Desktop ainda PENDENTES (para a tela de aprovações do app): só leitura. */
  function pendentes() {
    return am().list()
      .filter((t) => String(t.action).startsWith('desktop:') && t.status === STATUS.PENDING && agora() < t.expiresAt)
      .map((t) => ({ id: t.id, toolId: String(t.action).slice('desktop:'.length), alvo: t.canonicalTarget ?? '', resumo: t.summary ?? '', criadaEm: t.createdAt, expiraEm: t.expiresAt }));
  }

  /**
   * RECUSAR um pedido pendente pelo app (só recusa: aprovar continua só pela DM, com o código, de propósito: o agente com o controle do computador não
   * aprova a si mesmo). Um "sim CÓDIGO" tardio de um pedido recusado aqui responde que ele já está NEGADO.
   * @returns {{ ok: boolean, motivo?: 'inexistente' | 'pendente' | string }} `motivo` = o estado atual quando não estava pendente
   */
  function recusarPedido(id) {
    const e = estado(id);
    if (!e) return { ok: false, motivo: 'inexistente' };
    if (e.estado !== 'pendente') return { ok: false, motivo: e.estado };
    recusar(e.id, ORIGINS.REMOTE);
    const cod = codigoDoTicket(e.id);
    if (cod) aposentar(cod);
    return { ok: true };
  }

  return { abrir, estado, conferir, responder, pendentes, recusarPedido, avisarDono, registrarResposta: (fn) => { if (typeof fn === 'function') respostas.add(fn); }, registrarDecisao: (fn) => { if (typeof fn === 'function') decisoes.add(fn); }, definirAviso: (fn) => { aviso = fn; }, pendente: () => { const u = [...abertos.values()].pop(); return u ? estado(u.ticketId) : null; } };
}

let compartilhado = null;
/** O serviço único do processo que serve a Yui API (o cérebro, ou o processo único). */
export function aprovacoesDoDesktop() {
  compartilhado ??= criarAprovacoesDoDesktop();
  return compartilhado;
}
export function resetAprovacoesDoDesktopParaTestes() { compartilhado = null; }

// Porta para o bot (processo separado): responder() vai pelo canal do cérebro. No processo único, a porta é o próprio serviço.
let porta = null;
export const definirPortaDoDesktop = (p) => { porta = p; };
export const portaDoDesktop = () => porta;
