// FASE D: ações locais com confirmação (classes 2 e 3). Chave YUI_FASE_D: off (PADRÃO: nada aqui é chamado) | ativo.
//
// Lembretes, itens de lista e notas de memória criados/alterados/cancelados a partir de pedidos do DONO, em DM do Discord, painel ou app
// (nunca voz, nunca terceiros, nunca conteúdo citado/encaminhado). Toda execução passa pela FACHADA da B2 (Security.evaluate + Runtime.execute,
// ../orquestracao/fachada.js) com o registro da B2 acrescido das ferramentas desta fase; a classe 3 só executa com a confirmação VINCULADA do
// approvalManager (ação + parâmetros com o alvo, uso único, TTL 10 min). Não há outro caminho de escrita aqui.
//
//  - Reconhecimento: com a Fase C desligada, só os reconhecedores por código (parseReminderRequest, parseListRequest, detectMemoryIntent e
//    a frase de "guarda na memória"); com a C ligada (futuro), aceita também a intenção do interpretador com confiança >= 0,90 (aceitarIntencao).
//  - Dado obrigatório faltando: UMA pergunta objetiva e retoma com a próxima mensagem (estado por usuário, 10 min).
//  - Classe 2: executa, relê do armazenamento (RF-12) e oferece "desfaz" por 10 min. Classe 3: pede confirmação ("sim") antes.
import crypto from 'node:crypto';
import { criarFachada } from '../orquestracao/fachada.js';
import { criarRegistro, CATALOGO } from '../runtime/registro.js';
import { FERRAMENTAS_DA_FASE_D, CANAIS_DA_FASE_D } from '../runtime/ferramentas/faseD.js';
import { getApprovalManager, LEVELS } from '../security/approvalManager.js';
import { ROLES, isOwnerId } from '../permissions.js';
import { ORIGINS } from '../security/permissionMatrix.js';
import { parseReminderRequest, registrarUltimoLembrete, isRemindersRemote } from '../../reminders/assistant.js';
import { parseWhen, normChars, describeWhen } from '../../reminders/when.js';
import { parseListRequest } from '../../handlers/listAssistant.js';
import { detectMemoryIntent } from '../../handlers/chatIntents.js';

export const JANELA_MS = 10 * 60_000; // pergunta pendente, desfazer e confirmação
export const CONFIANCA_MINIMA = 0.9;
export { FERRAMENTAS_DA_FASE_D, CANAIS_DA_FASE_D };

import { ehCredencial, AVISO_CREDENCIAL } from '../memory/v2/politica.js';
import { modoFaseD } from './modoFaseD.js';
import { NOTA_DAS_COPIAS } from '../memory/copiasAntigas.js';
export { modoFaseD };

// ---------------------------------------------------------------------------------------------
// Ferramentas da fase (registradas no MESMO formato do catálogo da B2; a fachada decide por elas)
// ---------------------------------------------------------------------------------------------


/** O registro da B2 (catálogo inteiro) + as ferramentas da Fase D. */
export function criarRegistroDaFaseD() {
  const r = criarRegistro();
  for (const d of CATALOGO) r.registrar(d);
  for (const d of FERRAMENTAS_DA_FASE_D) r.registrar(d);
  return r;
}

// ---------------------------------------------------------------------------------------------
// Reconhecimento (por código; e o ponto de integração com o interpretador da Fase C)
// ---------------------------------------------------------------------------------------------
const RE_LEMBRAR_MEMORIA = [
  /^(?:guarda|guarde|anota|anote|salva|salve|registra|registre|grava|grave)\s+(?:isso\s+)?(?:na|em)\s+(?:sua\s+|tua\s+|minha\s+)?memoria\s*[:,-]?\s*(.+)$/,
  /^(?:lembre-se|lembra-te|memoriza|memorize|guarda|guarde)\s+(?:de\s+)?que\s+(.+)$/,
];
// Classe 3: só confirmação explícita ("ok"/"isso"/"pode" soltos podem responder a outra coisa).
const RE_SIM = /^(?:sim|confirmo|confirma|confirmado|sim,? confirmo|pode apagar|pode sim)[\s.!]*$/;
/** Resposta a uma pergunta pendente que, na verdade, é outro assunto (pergunta, fala longa): a pendência cai e segue o fluxo. */
const pareceOutroAssunto = (bruto, falta) => /\?\s*$/.test(bruto) || /^(?:qual|quais|quando|onde|como|quem|por ?que|o que|quanto|voce|vc|me (?:fala|diz|conta|explica))\b/.test(normChars(bruto).trim()) || bruto.split(/\s+/).length > (falta === 'lista' ? 5 : 25);
const RE_NAO = /^(?:nao|n|cancela|cancelar|deixa|deixa pra la|melhor nao|esquece)[\s.!]*$/;
const RE_DESFAZ = /^(?:desfaz|desfaca|desfazer|desfaz isso|desfaz ai|volta atras|desfaz o ultimo)[\s.!]*$/;

const pedido = (toolId, params, extra = {}) => ({ toolId, params, ...extra });
const isoDe = (at) => (at instanceof Date ? at.toISOString() : String(at));

/**
 * Reconhece um pedido de escrita por código. @returns {null | { toolId, params, falta?: 'quando'|'texto'|'lista'|'itens', pergunta?, resolver? }}
 * `resolver` (opcional) completa os parâmetros lendo o armazenamento (ex.: o texto do item 3, o lembrete "do dentista").
 */
export function reconhecerPorCodigo(texto, agora = new Date()) {
  const bruto = String(texto ?? '').normalize('NFC').trim();
  if (!bruto) return null;
  const r = parseReminderRequest(bruto, agora);
  if (r) {
    switch (r.action) {
      case 'add': return pedido('lembrete.criar', { texto: r.text, quando: isoDe(r.at), ...(r.repeat ? { repete: JSON.stringify(r.repeat) } : {}) });
      case 'ask-when': return pedido('lembrete.criar', { texto: r.text }, { falta: 'quando', pergunta: 'Quando?' });
      case 'ask-text': return r.target ? null : pedido('lembrete.criar', r.at ? { quando: r.at, ...(r.repeat ? { repete: JSON.stringify(r.repeat) } : {}) } : {}, { falta: 'texto', pergunta: 'Do que devo te lembrar?' });
      case 'cancel':
        if (r.all) return pedido('lembrete.cancelar_todos', {});
        if (Number.isInteger(r.id)) return pedido('lembrete.cancelar', { id: r.id });
        if (r.text) return pedido('lembrete.cancelar', {}, { resolver: { tipo: 'lembretePorTexto', termo: r.text } });
        return null;
      case 'snooze': {
        const w = parseWhen(r.when, agora);
        if (w.repeat) return null; // "adia o lembrete 1 para toda terça": quem troca a repetição é o fluxo atual
        return w.ok ? pedido('lembrete.alterar', { id: r.id, quando: isoDe(w.at) }) : pedido('lembrete.alterar', { id: r.id }, { falta: 'quando', pergunta: 'Para quando?' });
      }
      default: return null; // listar, agenda, vários de uma vez, reenviar, descartar: ficam com o fluxo atual
    }
  }
  const l = parseListRequest(bruto);
  if (l) {
    switch (l.action) {
      case 'add':
        if (!l.listName) return pedido('lista.adicionar', { itens: l.items }, { falta: 'lista', pergunta: 'Em qual lista?' });
        if (!l.items?.length) return pedido('lista.adicionar', { lista: l.listName }, { falta: 'itens', pergunta: 'O que eu anoto?' });
        return pedido('lista.adicionar', { lista: l.listName, itens: l.items });
      case 'remove':
        if (!l.listName) return null;
        return typeof l.position === 'number'
          ? pedido('lista.remover', { lista: l.listName }, { resolver: { tipo: 'itemPorPosicao', posicao: l.position } })
          : pedido('lista.remover', { lista: l.listName, item: l.which });
      case 'clear': return l.listName ? pedido('lista.limpar', { lista: l.listName }) : null;
      case 'delete': return l.listName ? pedido('lista.apagar', { lista: l.listName }) : null;
      default: return null;
    }
  }
  const cabeca = bruto.split(/\r?\n/)[0].replace(/^\s*@?yui[\s,:;!-]+/i, '');
  const n = normChars(cabeca); // normChars preserva o tamanho: o trecho original sai pela mesma posição
  for (const re of RE_LEMBRAR_MEMORIA) {
    const m = re.exec(n);
    if (m) {
      const conteudo = cabeca.slice(n.length - m[1].length).replace(/[\s.!]+$/, '').trim();
      return conteudo ? pedido('memoria.lembrar', { texto: conteudo.slice(0, 500) }) : null;
    }
  }
  const mi = detectMemoryIntent(bruto, { direct: true });
  if (mi.kind === 'forget_all') return pedido('memoria.esquecer_tudo', {});
  if (mi.kind === 'forget_id') return pedido('memoria.esquecer', { id: mi.id });
  return null;
}

/** Intenções do interpretador (Fase C) que a D aceita, com as entidades -> parâmetros. */
const INTENCOES_ACEITAS = {
  'lembrete.criar': (e, agora) => {
    const p = {}; if (e.texto) p.texto = String(e.texto);
    if (e.quando) { const w = parseWhen(String(e.quando), agora); if (w.ok) p.quando = isoDe(w.at); else if (!Number.isNaN(Date.parse(e.quando))) p.quando = new Date(e.quando).toISOString(); }
    return p;
  },
  'lembrete.alterar': (e, agora) => { const p = {}; if (Number.isInteger(Number(e.id))) p.id = Number(e.id); if (e.quando) { const w = parseWhen(String(e.quando), agora); if (w.ok) p.quando = isoDe(w.at); } return p; },
  'lembrete.cancelar': (e) => (Number.isInteger(Number(e.id)) ? { id: Number(e.id) } : {}),
  'lista.adicionar': (e) => ({ ...(e.lista ? { lista: String(e.lista) } : {}), ...(e.itens ? { itens: [].concat(e.itens).map(String) } : {}) }),
  'lista.remover': (e) => ({ ...(e.lista ? { lista: String(e.lista) } : {}), ...(e.item ? { item: String(e.item) } : {}) }),
  'memoria.lembrar': (e) => (e.texto ? { texto: String(e.texto).slice(0, 500) } : {}),
  'memoria.esquecer': (e) => (Number.isInteger(Number(e.id)) ? { id: Number(e.id) } : {}),
};
const PERGUNTAS = { quando: 'Quando?', texto: 'Do que devo te lembrar?', lista: 'Em qual lista?', itens: 'O que eu anoto?', id: 'Qual o número?', item: 'Qual item?' };

/**
 * Ponto de integração com o interpretador (Fase C): aceita só `classified`, não ambíguo, intenção conhecida da D e confiança >= 0,90.
 * @returns {null | { toolId, params, falta?, pergunta? }}
 */
export function aceitarIntencao(interpretacao, agora = new Date()) {
  if (!interpretacao || interpretacao.status !== 'classified' || interpretacao.ambiguous === true) return null;
  const it = Array.isArray(interpretacao.intents) ? interpretacao.intents[0] : null;
  if (!it || typeof it.id !== 'string' || !(it.id in INTENCOES_ACEITAS)) return null;
  if (!(typeof it.confidence === 'number' && it.confidence >= CONFIANCA_MINIMA)) return null;
  const params = INTENCOES_ACEITAS[it.id](it.entities ?? {}, agora);
  const obrig = { 'lembrete.criar': ['texto', 'quando'], 'lembrete.alterar': ['id', 'quando'], 'lembrete.cancelar': ['id'], 'lista.adicionar': ['lista', 'itens'], 'lista.remover': ['lista', 'item'], 'memoria.lembrar': ['texto'], 'memoria.esquecer': ['id'] }[it.id];
  const falta = obrig.find((k) => params[k] === undefined || (Array.isArray(params[k]) && !params[k].length));
  return falta ? pedido(it.id, params, { falta, pergunta: PERGUNTAS[falta] }) : pedido(it.id, params);
}

/** Conteúdo que nunca dispara escrita: citação ("> ..."), encaminhado, bloco de código, texto colado longo com várias linhas de instrução. */
export function pareceConteudoCitado(texto) {
  const t = String(texto ?? '');
  if (/^\s*>/.test(t)) return true;
  if (/```/.test(t)) return true;
  if (/^\s*(?:-{3,}\s*)?(?:mensagem encaminhada|forwarded message|encaminhado)/im.test(t)) return true;
  return false;
}

// ---------------------------------------------------------------------------------------------
// Adaptadores de armazenamento (produção) e o executor (Runtime.execute das ferramentas da fase)
// ---------------------------------------------------------------------------------------------
const memCtx = (userId) => ({ userId: String(userId), role: ROLES.OWNER, memoryScope: 'personal', platform: 'faseD', channelKind: 'dm' });
const norm = (s) => normChars(String(s ?? '')).trim();

/** Adaptadores de produção (preguiçosos). */
export async function adaptadoresDeProducao() {
  const { getReminderStore } = await import('../../reminders/assistant.js');
  const { createListStore } = await import('../../handlers/listStore.js');
  const memoria = await import('../memory/facade.js');
  let listas = null;
  return {
    lembretes: () => getReminderStore(),
    listas: () => (listas ??= createListStore()),
    memoria: {
      lembrar: (userId, texto) => memoria.remember(memCtx(userId), { type: 'fact', content: texto, source: 'faseD', origem: 'dono_disse', pedidoExplicito: true }),
      esquecer: (userId, id) => memoria.forget(memCtx(userId), id),
      esquecerTudo: (userId) => memoria.forgetAll(memCtx(userId)),
      listar: (userId) => memoria.listMemories(memCtx(userId), { limit: 500 }),
    },
  };
}

/** Executor das ferramentas da fase. Erro de domínio vira { ok: false, mensagem } (a pessoa vê o motivo); devolve também como desfazer. */
export function criarExecutor(adapt) {
  const L = () => adapt.lembretes();
  const LS = () => adapt.listas();
  const M = adapt.memoria;
  const dono = (r, userId) => r && (!r.userId || r.userId === String(userId));
  const f = {
    async 'lembrete.criar'(p, u) {
      // O lembrete do DONO fica sem userId (a mesma convenção da pré-rota): com o id dele, "meus lembretes" e "cancela o lembrete N" na visão do dono não o enxergavam.
      const r = await L().add({ text: p.texto, at: p.quando, repeat: p.repete ? JSON.parse(p.repete) : null, userId: isOwnerId(u) ? null : u });
      try { registrarUltimoLembrete(u, r, new Date(), 'dm'); } catch { /* só habilita a correção por conversa */ }
      return { ok: true, dados: { id: r.id, texto: r.text, quando: r.at }, desfazer: { toolId: 'lembrete.cancelar', params: { id: r.id } } };
    },
    async 'lembrete.alterar'(p, u) {
      const antes = await L().get(p.id);
      if (!dono(antes, u)) return { ok: false, mensagem: `Não achei o lembrete ${p.id}.` };
      await L().reschedule(p.id, p.quando);
      return { ok: true, dados: { id: p.id, texto: antes.text, quando: p.quando }, desfazer: { toolId: 'lembrete.alterar', params: { id: p.id, quando: antes.at } } };
    },
    async 'lembrete.cancelar'(p, u) {
      const antes = await L().get(p.id);
      if (!dono(antes, u)) return { ok: false, mensagem: `Não achei o lembrete ${p.id}.` };
      await L().remove(p.id);
      return { ok: true, dados: { id: p.id, texto: antes.text }, desfazer: { toolId: 'lembrete.criar', params: { texto: antes.text, quando: antes.at, ...(antes.repeat ? { repete: JSON.stringify(antes.repeat) } : {}) } } };
    },
    async 'lembrete.cancelar_todos'(p, u) {
      const meus = (await L().list()).filter((r) => dono(r, u));
      for (const r of meus) await L().remove(r.id);
      return { ok: true, dados: { total: meus.length } };
    },
    async 'lista.adicionar'(p, u) {
      const antes = await LS().getList(u, p.lista);
      const ja = new Set((antes?.items ?? []).map((i) => i.text.toLowerCase()));
      const r = await LS().addItems(u, p.lista, p.itens);
      const novos = p.itens.map((x) => String(x).trim()).filter((x) => x && !ja.has(x.toLowerCase()));
      return { ok: true, dados: { lista: r.name, added: r.added, total: r.total }, desfazer: novos.length ? { toolId: 'lista.remover', params: { lista: p.lista, item: novos[0] }, resto: novos.slice(1) } : null };
    },
    async 'lista.remover'(p, u) {
      const r = await LS().removeItem(u, p.lista, p.item);
      return { ok: true, dados: { lista: r.name, item: r.removed, total: r.total }, desfazer: { toolId: 'lista.adicionar', params: { lista: p.lista, itens: [r.removed] } } };
    },
    async 'lista.limpar'(p, u) { const r = await LS().clearList(u, p.lista); return { ok: true, dados: { lista: r.name, total: r.count } }; },
    async 'lista.apagar'(p, u) { const r = await LS().deleteList(u, p.lista); return { ok: true, dados: { lista: r.name, total: r.count } }; },
    async 'memoria.lembrar'(p, u) {
      if (ehCredencial(p.texto)) return { ok: false, mensagem: AVISO_CREDENCIAL };
      const antes = new Set((await M.listar(u)).map((m) => String(m.id)));
      await M.lembrar(u, p.texto);
      // só a nota NOVA pode ser desfeita (se a memória deduplicou, não há o que desfazer: a antiga fica)
      const achada = (await M.listar(u)).find((m) => !antes.has(String(m.id)) && norm(m.content) === norm(p.texto));
      return { ok: true, dados: { id: achada?.id ?? null }, desfazer: achada ? { toolId: 'memoria.esquecer', params: { id: Number(achada.id) } } : null };
    },
    async 'memoria.esquecer'(p, u) {
      const antes = (await M.listar(u)).find((m) => Number(m.id) === p.id);
      if (!antes) return { ok: false, mensagem: `Não achei a nota ${p.id} na memória.` };
      await M.esquecer(u, p.id);
      return { ok: true, dados: { id: p.id }, desfazer: { toolId: 'memoria.lembrar', params: { texto: String(antes.content).slice(0, 500) } } };
    },
    async 'memoria.esquecer_tudo'(p, u) { const n = await M.esquecerTudo(u); return { ok: true, dados: { total: Number(n) || 0 } }; },
  };
  return async (def, params, ctx) => {
    const fn = f[def?.id];
    if (!fn) throw Object.assign(new Error('ferramenta sem executor na Fase D'), { code: 'SEM_EXECUTOR' });
    try { return await fn(params, String(ctx.principal.id)); } catch (e) {
      const msg = e?.name === 'ListError' || e?.name === 'ReminderError' || e?.code ? String(e.message ?? '').slice(0, 200) : '';
      return msg ? { ok: false, mensagem: msg } : { ok: false, mensagem: 'Não consegui fazer isso agora.', temporaria: true };
    }
  };
}

/** RF-12: relê do armazenamento e confirma que o efeito aconteceu. Nunca lança (falha = não confirmado). */
export async function verificar(adapt, toolId, params, resultado, userId) {
  try {
    const u = String(userId);
    switch (toolId) {
      case 'lembrete.criar': { const r = await adapt.lembretes().get(resultado.dados.id); return !!r && norm(r.text) === norm(params.texto); }
      case 'lembrete.alterar': { const r = await adapt.lembretes().get(params.id); return !!r && Date.parse(r.at) === Date.parse(params.quando); }
      case 'lembrete.cancelar': return (await adapt.lembretes().get(params.id)) === null;
      case 'lembrete.cancelar_todos': return !(await adapt.lembretes().list()).some((r) => !r.userId || r.userId === u);
      case 'lista.adicionar': { const l = await adapt.listas().getList(u, params.lista); const tem = new Set((l?.items ?? []).map((i) => norm(i.text))); return !!l && params.itens.every((i) => tem.has(norm(i))); }
      case 'lista.remover': { const l = await adapt.listas().getList(u, params.lista); return !!l && !l.items.some((i) => norm(i.text) === norm(resultado.dados.item)); }
      case 'lista.limpar': { const l = await adapt.listas().getList(u, params.lista); return !!l && l.items.length === 0; }
      case 'lista.apagar': return (await adapt.listas().getList(u, params.lista)) === null;
      case 'memoria.lembrar': return (await adapt.memoria.listar(u)).some((m) => norm(m.content) === norm(params.texto));
      case 'memoria.esquecer': return !(await adapt.memoria.listar(u)).some((m) => Number(m.id) === params.id);
      case 'memoria.esquecer_tudo': return (await adapt.memoria.listar(u)).length === 0;
      default: return false;
    }
  } catch { return false; }
}

const FEITO = {
  // sempre com a data absoluta ("amanhã (30/11) às 19:00"): um dia errado fica visível
  'lembrete.criar': (d, agora) => `Feito: lembrete #${d.id} criado para ${d.quando ? describeWhen(d.quando, new Date(agora)) : 'o horário combinado'} ("${d.texto}").`,
  'lembrete.alterar': (d, agora) => `Feito: lembrete #${d.id} remarcado${d.quando ? ` para ${describeWhen(d.quando, new Date(agora))}` : ''}.`,
  'lembrete.cancelar': (d) => `Feito: lembrete #${d.id} cancelado ("${d.texto}").`,
  'lembrete.cancelar_todos': (d) => `Feito: apaguei ${d.total} lembrete(s).`,
  'lista.adicionar': (d) => `Feito: anotei ${d.added} item(ns) na lista **${d.lista}** (agora ela tem ${d.total}).`,
  'lista.remover': (d) => `Feito: tirei "${d.item}" da lista **${d.lista}**.`,
  'lista.limpar': (d) => `Feito: esvaziei a lista **${d.lista}** (${d.total} item(ns)).`,
  'lista.apagar': (d) => `Feito: apaguei a lista **${d.lista}**.`,
  'memoria.lembrar': () => 'Feito: guardei isso na memória.',
  'memoria.esquecer': (d) => `Feito: apaguei a nota ${d.id} da memória.`,
  'memoria.esquecer_tudo': (d) => `Feito: apaguei toda a sua memória pessoal (${d.total} nota(s)).${NOTA_DAS_COPIAS}`,
};
const RESUMO = {
  'lembrete.cancelar_todos': () => 'apagar TODOS os seus lembretes',
  'lista.limpar': (p) => `esvaziar a lista "${p.lista}"`,
  'lista.apagar': (p) => `apagar a lista "${p.lista}" inteira`,
  'memoria.esquecer_tudo': () => 'apagar TODA a sua memória pessoal',
};

// ---------------------------------------------------------------------------------------------
// O processador da fase
// ---------------------------------------------------------------------------------------------
/**
 * @param {object} deps  tudo injetável (os testes usam dublês): env, adaptadores, aprovacoes (approvalManager), fachada, gravar, agora
 */
export function criarFaseD({ env = process.env, adaptadores = null, aprovacoes = null, fachada = null, registro = null, gravar = null, agora = () => Date.now(), lembretesNoCerebro = isRemindersRemote } = {}) {
  const reg = registro ?? criarRegistroDaFaseD();
  let adapt = adaptadores;
  const obterAdapt = async () => (adapt ??= await adaptadoresDeProducao());
  const am = () => aprovacoes ?? getApprovalManager();
  let fach = fachada;
  const obterFachada = async () => {
    if (fach) return fach;
    const a = await obterAdapt();
    fach = criarFachada({ env, registro: reg, executar: criarExecutor(a), execucaoLiberada: true, agora, ...(gravar ? { gravar } : {}) });
    return fach;
  };
  const pendentes = new Map(); // userId -> { tipo: 'pergunta' | 'confirmacao', ..., expira }
  const desfazeres = new Map(); // userId -> { toolId, params, resto?, expira }

  const vivo = (m, u) => { const v = m.get(u); if (!v) return null; if (agora() > v.expira) { m.delete(u); return null; } return v; };

  function montarCtx({ userId, canal, tipoDeCanal, origem }) {
    const t = new Date(agora()).toISOString();
    return {
      requestId: crypto.randomUUID(), correlationId: crypto.randomUUID(), receivedAt: t,
      principal: { id: String(userId), type: 'owner', authLevel: canal === 'discord' ? 'discord-session' : 'bearer' },
      channel: { type: canal, ...(tipoDeCanal ? { kind: tipoDeCanal } : {}), local: false },
      origin: { type: origem, trusted: origem === 'direct' }, timezone: 'America/Cuiaba', locale: 'pt-BR', memoryScope: 'personal',
    };
  }

  async function resolverParametros(p, userId) {
    if (!p.resolver) return { ok: true, params: p.params };
    const a = await obterAdapt();
    if (p.resolver.tipo === 'itemPorPosicao') {
      const l = await a.listas().getList(String(userId), p.params.lista);
      const it = l?.items?.[p.resolver.posicao - 1];
      return it ? { ok: true, params: { ...p.params, item: it.text } } : { ok: false, text: 'Não achei esse item na lista.' };
    }
    if (p.resolver.tipo === 'lembretePorTexto') {
      const achados = (await a.lembretes().findByText(p.resolver.termo)).filter((r) => !r.userId || r.userId === String(userId));
      if (achados.length === 1) return { ok: true, params: { ...p.params, id: achados[0].id } };
      return { ok: false, text: achados.length ? `Achei ${achados.length} lembretes com isso; diga o número (ex.: "cancela o lembrete ${achados[0].id}").` : 'Não achei esse lembrete. Diga "meus lembretes" para ver os números.' };
    }
    return { ok: false, text: 'Não entendi o pedido.' };
  }

  /** Conduz pela fachada e interpreta o resultado. `autorizacao` só na classe 3 confirmada. */
  async function conduzir(ctx, toolId, params, { autorizacao = null, ehDesfazer = false } = {}) {
    const f = await obterFachada();
    const r = await f.conduzir(ctx, { intencao: { id: toolId, fonte: 'rule' }, params, ponto: 'faseD', idempotencyKey: crypto.randomUUID() }, { modo: 'ativo', autorizacao });
    return { ...r, ehDesfazer };
  }

  async function responderExecucao(ctx, toolId, params, r) {
    const u = ctx.principal.id;
    if (!r.executou) return { handled: true, text: r.erro ? 'Não consegui fazer isso agora.' : `Não posso fazer isso: ${r.motivo}.`, decisao: r.decisao, executou: false };
    if (!r.resultado?.ok) return { handled: true, text: r.resultado?.mensagem ?? 'Não consegui fazer isso agora.', decisao: r.decisao, executou: true, verificado: false };
    const ok = await verificar(await obterAdapt(), toolId, params, r.resultado, u);
    if (!ok) return { handled: true, text: 'Tentei, mas não consegui confirmar que deu certo. Confira e, se precisar, peça de novo.', decisao: r.decisao, executou: true, verificado: false };
    const def = reg.consultar(toolId);
    let text = FEITO[toolId](r.resultado.dados, agora());
    if (def.riskClass === 2 && r.resultado.desfazer && !r.ehDesfazer) {
      desfazeres.set(u, { ...r.resultado.desfazer, expira: agora() + JANELA_MS });
      text += ' Se não era isso, diga "desfaz" (vale por 10 min).';
    } else if (r.ehDesfazer) text = `Desfeito. ${text}`;
    return { handled: true, text, decisao: r.decisao, executou: true, verificado: true };
  }

  async function iniciar(ctx, p) {
    const u = ctx.principal.id;
    const res = await resolverParametros(p, u);
    if (!res.ok) return { handled: true, text: res.text };
    const def = reg.consultar(p.toolId);
    const r = await conduzir(ctx, p.toolId, res.params);
    if (r.decisao === 'confirm' && !r.executou) {
      const ticket = am().request({
        action: p.toolId, params: res.params, level: LEVELS.ASK, riskClass: def.riskClass, toolVersion: def.version,
        requester: { userId: u, role: ROLES.OWNER }, origin: ctx.channel.type === 'discord' ? ORIGINS.DISCORD_DM : ORIGINS.REMOTE,
        sessionId: `faseD:${u}`, canonicalTarget: `${p.toolId}:${u}:${res.params.lista ?? '*'}`, summary: RESUMO[p.toolId]?.(res.params) ?? p.toolId,
      });
      pendentes.set(u, { tipo: 'confirmacao', ticketId: ticket.id, toolId: p.toolId, params: res.params, expira: agora() + JANELA_MS });
      return { handled: true, text: `Isso vai ${RESUMO[p.toolId]?.(res.params) ?? 'fazer uma mudança grande'}. Confirma? Responda "sim" (vale por 10 min) ou "não".`, decisao: 'confirm', executou: false, ticketId: ticket.id };
    }
    return responderExecucao(ctx, p.toolId, res.params, r);
  }

  /** Executa um pedido de classe 3 com o ticket (aprova em nome do dono que respondeu "sim" e consome NA fachada). */
  async function executarComTicket(ctx, { ticketId, toolId, params, aprovar = true }) {
    const u = ctx.principal.id;
    const def = reg.consultar(toolId);
    if (aprovar) {
      try { am().decide(ticketId, { approve: true, approverId: u, approverRole: ROLES.OWNER, approverOrigin: ctx.channel.type === 'discord' ? ORIGINS.DISCORD_DM : ORIGINS.REMOTE }); } catch { /* já decidido/expirado: o consumo decide */ }
    }
    const autorizacao = { consumir: () => am().consume(ticketId, { action: toolId, params, toolVersion: def?.version }) };
    const r = await conduzir(ctx, toolId, params, { autorizacao });
    if (r.executou) try { am().enacted(ticketId, {}); } catch { /* */ }
    return responderExecucao(ctx, toolId, params, r);
  }

  /**
   * Processa uma mensagem. @returns {{ handled: boolean, text?: string, ... }} (handled false = segue o fluxo atual)
   * @param {{ userId, texto, canal, tipoDeCanal?, ehDono, origem?: 'direct'|'quoted'|'forwarded'|'voice'|..., terceiros?: boolean, interpretacao? }} m
   */
  async function processar({ userId, texto, canal, tipoDeCanal = null, ehDono = false, origem = 'direct', terceiros = false, interpretacao = null } = {}) {
    if (modoFaseD(env) !== 'ativo') return { handled: false };
    if (!ehDono || terceiros || !userId) return { handled: false };
    if (!CANAIS_DA_FASE_D.includes(canal) || (canal === 'discord' && tipoDeCanal !== 'dm')) return { handled: false };
    if (origem !== 'direct' || pareceConteudoCitado(texto)) return { handled: false }; // voz, citado, encaminhado, externo: nunca escreve
    const u = String(userId);
    const ctx = montarCtx({ userId: u, canal, tipoDeCanal, origem });
    const curto = normChars(String(texto ?? '')).trim();
    const agoraD = new Date(agora());

    // AGENDA PRIMEIRO (escrita no Google ligada): "coloca na agenda..." é da Agenda do Google, que avisa no celular, e "coloca na lista de tarefas..." é das Tarefas do
    // Google (as mesmas de "minhas tarefas"). Sem isto, o "lembrete" e a lista local abaixo tomavam o pedido antes
    // da porta da agenda. Sem o Google liberado, a porta dos lembretes (logo depois) cria o lembrete e diz por quê.
    if (String(env?.YUI_GOOGLE_ESCRITA ?? '').trim().toLowerCase() === 'ativo') {
      const [{ ehPedidoDeAgenda, ehPedidoDeAlteracao }, { ehPedidoDeTarefa }, { alterarLigado, semanaLigada }] = await Promise.all([import('../../integrations/google/assistenteEscrita.js'), import('../../integrations/google/pedidoDeTarefa.js'), import('../../integrations/google/config.js')]);
      // alterar/cancelar evento e apagar tarefa (YUI_GOOGLE_ALTERAR=ativo) e "organiza minha semana" (YUI_GOOGLE_SEMANA=ativo) também são da porta do Google, nunca de lembrete ou lista
      if (ehPedidoDeTarefa(texto, agoraD) || ehPedidoDeAgenda(texto, agoraD) || (alterarLigado(env) && ehPedidoDeAlteracao(texto, agoraD))
        || (semanaLigada(env) && (await import('../../integrations/google/semana.js')).pedidoDeSemana(texto))) {
        const antes = vivo(pendentes, u);
        if (antes?.tipo === 'confirmacao') try { am().decide(antes.ticketId, { approve: false, approverId: u, approverRole: ROLES.OWNER }); } catch { /* já decidido */ }
        pendentes.delete(u); // pedido novo: a pergunta ou a confirmação antiga cai
        return { handled: false };
      }
    }

    const pend = vivo(pendentes, u);
    if (pend?.tipo === 'confirmacao') {
      pendentes.delete(u);
      if (RE_SIM.test(curto)) return executarComTicket(ctx, pend);
      try { am().decide(pend.ticketId, { approve: false, approverId: u, approverRole: ROLES.OWNER }); } catch { /* */ }
      if (RE_NAO.test(curto)) return { handled: true, text: 'Ok, não fiz nada.' };
      // outro assunto: a confirmação cai e a mensagem segue
    }
    if (RE_DESFAZ.test(curto)) {
      const d = vivo(desfazeres, u);
      if (!d) return { handled: false }; // nada da Fase D para desfazer: segue o fluxo atual
      desfazeres.delete(u);
      if (d.toolId === 'lembrete.criar' && !(Date.parse(d.params.quando) > agora())) return { handled: true, text: 'Não dá para desfazer: o horário desse lembrete já passou.' };
      let ult = null;
      for (const p of [d.params, ...(d.resto ?? []).map((item) => ({ ...d.params, item }))]) {
        ult = await responderExecucao(ctx, d.toolId, p, await conduzir(ctx, d.toolId, p, { ehDesfazer: true }));
        if (!ult.verificado) break;
      }
      return ult;
    }

    let p = reconhecerPorCodigo(texto, agoraD) ?? aceitarIntencao(interpretacao, agoraD);
    if (!p && pend?.tipo === 'pergunta') {
      pendentes.delete(u);
      const params = { ...pend.params };
      const bruto = String(texto ?? '').trim();
      if (pend.falta !== 'quando' && pareceOutroAssunto(bruto, pend.falta)) return { handled: false };
      if (pend.falta === 'quando') { const w = parseWhen(bruto, agoraD); if (!w.ok) return { handled: false }; params.quando = isoDe(w.at); }
      else if (pend.falta === 'texto') params.texto = bruto.slice(0, 300);
      else if (pend.falta === 'lista') params.lista = bruto.slice(0, 60);
      else if (pend.falta === 'itens') params.itens = bruto.split(/[\n;,]+/).map((s) => s.trim()).filter(Boolean);
      p = pedido(pend.toolId, params);
      if (p.toolId === 'lembrete.criar' && (!params.texto || !params.quando)) {
        const falta = params.texto ? 'quando' : 'texto';
        pendentes.set(u, { tipo: 'pergunta', toolId: p.toolId, params, falta, expira: agora() + JANELA_MS });
        return { handled: true, text: PERGUNTAS[falta], pergunta: true };
      }
    } else if (pend?.tipo === 'pergunta') pendentes.delete(u); // pedido novo: a pergunta antiga cai
    // Cérebro separado (o bot com YUI_CEREBRO_EXTERNO): o lembretes.json é do CÉREBRO. O pedido de lembrete segue o fluxo de sempre
    // (routeReminders pede ao cérebro). Gravar daqui usava a cópia do bot: o agendador do cérebro não via o lembrete novo, e a próxima
    // gravação do cérebro apagava o que o bot tinha escrito.
    if (p && String(p.toolId).startsWith('lembrete.') && lembretesNoCerebro()) return { handled: false };
    if (!p) return { handled: false };
    if (p.falta) {
      pendentes.set(u, { tipo: 'pergunta', toolId: p.toolId, params: p.params, falta: p.falta, expira: agora() + JANELA_MS });
      return { handled: true, text: p.pergunta, pergunta: true };
    }
    return iniciar(ctx, p);
  }

  /** Outra porta respondeu (WhatsApp): o que esperava um "sim" ou uma resposta cai, e o ticket é recusado. */
  function descartar(userId) {
    const u = String(userId);
    const antes = pendentes.get(u);
    if (antes?.tipo === 'confirmacao') try { am().decide(antes.ticketId, { approve: false, approverId: u, approverRole: ROLES.OWNER }); } catch { /* já decidido ou vencido */ }
    pendentes.delete(u);
  }

  return { processar, executarComTicket, descartar, montarCtx, registro: reg, _estado: { pendentes, desfazeres } };
}

let padrao = null;
/** A Fase D do processo (preguiçosa: com a chave off ninguém a cria). */
export function faseDPadrao() { padrao ??= criarFaseD(); return padrao; }
export function resetFaseDParaTestes() { padrao = null; }
