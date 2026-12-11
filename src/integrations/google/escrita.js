// FASE 4: ESCRITA na Agenda e nas Tarefas do Google (YUI_GOOGLE_ESCRITA=ativo; padrão off). O Gmail NUNCA: nem escopo, nem chamada, nem ferramenta.
// Estas funções são os EXECUTORES das ferramentas google.agenda.* e google.tarefas.* do registro central (ferramentas/google.js). Ninguém as chama
// direto: quem executa é a fachada (src/core/orquestracao/fachada.js), depois da confirmação vinculada (approvalManager) consumida.
//
// Regras:
//  - escrita só com o escopo de escrita CONFERIDO no arquivo da autorização (temEscopoDeEscrita); sem ele: motivo 'sem-escopo-escrita' (o texto ao dono manda
//    reconectar a conta pelo painel), sem chamar o Google. O token antigo (só leitura) continua lendo normalmente;
//  - depois de escrever, RELÊ pela API e só devolve ok quando o que voltou bate com o pedido (título e horário; status da tarefa). Falha = { ok: false }.
//  - o resultado leva só códigos fixos, o id e o link do Google (nunca token nem corpo de resposta).
import { createHash } from 'node:crypto';
import { hostsDoGoogle, temEscopoDeEscrita } from './endpoints.js';
import { pedirJson } from './http.js';
import { lerDoGoogle } from './cliente.js';
import { escritaLigada, fusoDoGoogle, PRAZO_DA_CHAMADA_MS } from './config.js';

export const DURACAO_PADRAO_MIN = 60;
export const AGENDA_PADRAO = 'primary';
export const LISTA_PADRAO = '@default';
const MAX_TITULO = 300;
const ID_RE = /^[A-Za-z0-9_@.\-]{1,1024}$/;
const DIA_RE = /^\d{4}-\d{2}-\d{2}$/;

/** O texto fixo para quem pediu escrita sem o escopo certo. */
export const TEXTO_SEM_ESCOPO = 'A conta Google está conectada só para leitura: reconecte a conta pelo painel (Admin > Integrações > Reautorizar o Google) para permitir escrita na Agenda e nas Tarefas.';

const linkSeguro = (v) => (typeof v === 'string' && /^https:\/\/[^\s]{1,480}$/.test(v) ? v : null);
const textoLimpo = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_TITULO);

/**
 * UMA escrita na API do Google. Confere a chave e o escopo de escrita ANTES de qualquer chamada.
 * @returns {Promise<{ ok: true, json: any } | { ok: false, motivo: string }>}
 */
export async function escreverNoGoogle({ autenticador, recurso, url, metodo, corpo = null, env = process.env, fetchImpl = globalThis.fetch, timeoutMs = PRAZO_DA_CHAMADA_MS }) {
  if (recurso !== 'agenda' && recurso !== 'tarefas') return { ok: false, motivo: 'recurso-invalido' }; // Gmail e qualquer outro: nunca
  if (!escritaLigada(env)) return { ok: false, motivo: 'escrita-desligada' };
  let est = null;
  try { est = autenticador.estado?.() ?? null; } catch { est = null; }
  if (est && est.ligado === false) return { ok: false, motivo: 'desligado' };
  if (est && est.arquivo && est.arquivo !== 'ok') return { ok: false, motivo: est.arquivo === 'ausente' ? 'nao-conectado' : 'arquivo-invalido' };
  if (!temEscopoDeEscrita(est?.escopos ?? null, recurso)) return { ok: false, motivo: 'sem-escopo-escrita' };
  const t = await autenticador.obterToken({ recurso });
  if (!t.ok) return { ok: false, motivo: t.motivo };
  if (!temEscopoDeEscrita(t.escopos, recurso)) return { ok: false, motivo: 'sem-escopo-escrita' };
  const r = await pedirJson(url, {
    metodo, fetchImpl, timeoutMs, corpo: corpo ? JSON.stringify(corpo) : null,
    headers: { Authorization: `Bearer ${t.token}`, ...(corpo ? { 'Content-Type': 'application/json' } : {}) },
  });
  if (r.ok) return { ok: true, json: r.json };
  if (r.motivo === 'resposta-invalida' && r.status >= 200 && r.status < 300) return { ok: true, json: null }; // DELETE: 204 sem corpo
  if (r.status === 401) { autenticador.descartarToken?.(); return { ok: false, motivo: 'erro' }; }
  if (r.status === 403) return { ok: false, motivo: 'sem-escopo-escrita' }; // o Google recusou a escrita (escopo insuficiente ou revogado)
  if (r.status === 404 || r.status === 410) return { ok: false, motivo: 'nao-encontrado' };
  if (r.status === 429) return { ok: false, motivo: 'cota' };
  if (r.motivo === 'rede' || r.motivo === 'tempo' || r.status >= 500) return { ok: false, motivo: 'rede' };
  return { ok: false, motivo: 'erro' };
}

const REGRA_RE = /^RRULE:FREQ=(DAILY|WEEKLY|MONTHLY)(?:;BYDAY=(?:MO|TU|WE|TH|FR|SA|SU)(?:,(?:MO|TU|WE|TH|FR|SA|SU))*|;BYMONTHDAY=\d{1,2})?$/;
const DIAS_DA_SEMANA = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
/** A repetição lida da frase (when.js: daily, weekdays, weekly, monthly) na regra que o Google entende. null = sem repetição conhecida. */
export function regraDeRepeticao(r) {
  if (r?.kind === 'daily') return 'RRULE:FREQ=DAILY';
  if (r?.kind === 'weekdays') return 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR';
  if (r?.kind === 'weekly' && DIAS_DA_SEMANA[r.weekday]) return `RRULE:FREQ=WEEKLY;BYDAY=${DIAS_DA_SEMANA[r.weekday]}`;
  if (r?.kind === 'monthly' && r.day >= 1 && r.day <= 31) return `RRULE:FREQ=MONTHLY;BYMONTHDAY=${r.day}`;
  return null;
}

/** O corpo do evento: título, início e fim (início + duração) com o fuso do dono, e a repetição, se houver. */
export function corpoDoEvento({ titulo, inicio, duracaoMin = DURACAO_PADRAO_MIN, fuso, local = '', repete = null }) {
  const ms = Date.parse(inicio);
  const dur = Number.isInteger(duracaoMin) && duracaoMin > 0 && duracaoMin <= 24 * 60 ? duracaoMin : DURACAO_PADRAO_MIN;
  return {
    summary: textoLimpo(titulo),
    ...(textoLimpo(local) ? { location: textoLimpo(local) } : {}),
    ...(repete ? { recurrence: [repete] } : {}),
    start: { dateTime: new Date(ms).toISOString(), timeZone: fuso },
    end: { dateTime: new Date(ms + dur * 60_000).toISOString(), timeZone: fuso },
  };
}

const agendaOk = (a) => (typeof a === 'string' && ID_RE.test(a) ? a : AGENDA_PADRAO);
const listaOk = (l) => (typeof l === 'string' && ID_RE.test(l) ? l : LISTA_PADRAO);
const falha = (motivo) => ({ ok: false, motivo });

// Eventos que o Google ACEITOU criar mas cuja releitura falhou: uma nova tentativa com o mesmo pedido não cria outro, só confere este (em memória, 30 min).
const JANELA_CRIADO_SEM_CONFERIR_MS = 30 * 60_000;
const criadosSemConferir = new Map(); // chave do pedido -> { id, link, em }
const chaveDoPedido = (agenda, corpo) => createHash('sha256').update(`${agenda}\n${JSON.stringify(corpo)}`).digest('hex');
export function limparCriadosSemConferirParaTestes() { criadosSemConferir.clear(); }
const LEITURA_FALHOU = Symbol('leitura-falhou');

/** Relê o evento e confere com o esperado (título e início). Com `distinguir`, a leitura que falhou volta como LEITURA_FALHOU (e não como null). */
async function conferirEvento({ autenticador, agenda, id, esperado, fetchImpl, hosts, timeoutMs, distinguir = false }) {
  const r = await lerDoGoogle({ autenticador, recurso: 'agenda', url: `${hosts().agenda}/calendars/${encodeURIComponent(agenda)}/events/${encodeURIComponent(id)}`, fetchImpl, timeoutMs });
  if (!r.ok) return distinguir ? LEITURA_FALHOU : null;
  const e = r.json ?? {};
  if (e.status === 'cancelled') return esperado === null ? e : null;
  if (esperado === null) return null;
  if (textoLimpo(e.summary) !== esperado.summary) return null;
  if (Date.parse(e.start?.dateTime ?? '') !== Date.parse(esperado.start.dateTime)) return null;
  // com repetição: o Google tem de devolver a mesma frequência (o texto da regra ele pode reescrever)
  const freq = esperado.recurrence ? REGRA_RE.exec(esperado.recurrence[0])?.[1] : null;
  if (freq && !(Array.isArray(e.recurrence) && e.recurrence.some((x) => String(x).includes(`FREQ=${freq}`)))) return null;
  return e;
}

/**
 * Os executores, por id de ferramenta. Cada um recebe (params, deps) e devolve { ok: true, id, link, verificado: true, ... } ou { ok: false, motivo }.
 * deps: { autenticador, env, fetchImpl, hosts, timeoutMs }
 */
export const EXECUTORES = Object.freeze({
  async 'google.agenda.criar'(p, d) {
    const fuso = p.fuso || fusoDoGoogle(d.env);
    if (!p.titulo || Number.isNaN(Date.parse(p.inicio ?? '')) || (p.repete && !REGRA_RE.test(p.repete))) return falha('parametros');
    const agenda = agendaOk(p.agenda);
    const corpo = corpoDoEvento({ titulo: p.titulo, inicio: p.inicio, duracaoMin: p.duracaoMin, fuso, local: p.local, repete: p.repete });
    // já criado numa tentativa cuja conferência falhou: NÃO cria de novo, só tenta conferir o mesmo evento
    const chave = chaveDoPedido(agenda, corpo);
    const antes = criadosSemConferir.get(chave);
    if (antes && Date.now() - antes.em > JANELA_CRIADO_SEM_CONFERIR_MS) criadosSemConferir.delete(chave);
    else if (antes) {
      const rel = await conferirEvento({ ...d, agenda, id: antes.id, esperado: corpo, distinguir: true });
      if (rel === LEITURA_FALHOU) return { ok: false, motivo: 'criado-nao-conferido', id: antes.id };
      criadosSemConferir.delete(chave);
      if (!rel) return falha('nao-verificado');
      return { ok: true, id: antes.id, link: linkSeguro(rel.htmlLink) ?? antes.link, verificado: true };
    }
    const w = await escreverNoGoogle({ ...d, recurso: 'agenda', metodo: 'POST', url: `${d.hosts().agenda}/calendars/${encodeURIComponent(agenda)}/events`, corpo });
    if (!w.ok) return w;
    const id = typeof w.json?.id === 'string' && ID_RE.test(w.json.id) ? w.json.id : null;
    if (!id) return falha('nao-verificado');
    const lido = await conferirEvento({ ...d, agenda, id, esperado: corpo, distinguir: true });
    if (lido === LEITURA_FALHOU) { // o Google aceitou; só a releitura falhou: o evento existe, então lembra para não duplicar
      criadosSemConferir.set(chave, { id, link: linkSeguro(w.json.htmlLink), em: Date.now() });
      return { ok: false, motivo: 'criado-nao-conferido', id };
    }
    if (!lido) return falha('nao-verificado');
    return { ok: true, id, link: linkSeguro(lido.htmlLink) ?? linkSeguro(w.json.htmlLink), verificado: true };
  },
  async 'google.agenda.alterar'(p, d) {
    const agenda = agendaOk(p.agenda);
    if (!p.eventoId || !ID_RE.test(p.eventoId)) return falha('parametros');
    const atual = await lerDoGoogle({ autenticador: d.autenticador, recurso: 'agenda', url: `${d.hosts().agenda}/calendars/${encodeURIComponent(agenda)}/events/${encodeURIComponent(p.eventoId)}`, fetchImpl: d.fetchImpl, timeoutMs: d.timeoutMs });
    if (!atual.ok) return falha(atual.motivo === 'negado' ? 'nao-encontrado' : atual.motivo);
    const fuso = p.fuso || fusoDoGoogle(d.env);
    const iniAtual = atual.json?.start?.dateTime; const fimAtual = atual.json?.end?.dateTime;
    const durAtual = iniAtual && fimAtual ? Math.round((Date.parse(fimAtual) - Date.parse(iniAtual)) / 60_000) : DURACAO_PADRAO_MIN;
    const corpo = corpoDoEvento({ titulo: p.titulo ?? atual.json?.summary ?? '', inicio: p.inicio ?? iniAtual, duracaoMin: p.duracaoMin ?? durAtual, fuso });
    if (Number.isNaN(Date.parse(corpo.start.dateTime))) return falha('parametros');
    const w = await escreverNoGoogle({ ...d, recurso: 'agenda', metodo: 'PATCH', url: `${d.hosts().agenda}/calendars/${encodeURIComponent(agenda)}/events/${encodeURIComponent(p.eventoId)}`, corpo });
    if (!w.ok) return w;
    const lido = await conferirEvento({ ...d, agenda, id: p.eventoId, esperado: corpo });
    if (!lido) return falha('nao-verificado');
    return { ok: true, id: p.eventoId, link: linkSeguro(lido.htmlLink), verificado: true };
  },
  async 'google.agenda.cancelar'(p, d) {
    const agenda = agendaOk(p.agenda);
    if (!p.eventoId || !ID_RE.test(p.eventoId)) return falha('parametros');
    const w = await escreverNoGoogle({ ...d, recurso: 'agenda', metodo: 'DELETE', url: `${d.hosts().agenda}/calendars/${encodeURIComponent(agenda)}/events/${encodeURIComponent(p.eventoId)}` });
    if (!w.ok) return w;
    const r = await lerDoGoogle({ autenticador: d.autenticador, recurso: 'agenda', url: `${d.hosts().agenda}/calendars/${encodeURIComponent(agenda)}/events/${encodeURIComponent(p.eventoId)}`, fetchImpl: d.fetchImpl, timeoutMs: d.timeoutMs });
    // relido: cancelado (status) ou sumido (404/410 viram 'erro' no lerDoGoogle) conta como verificado; ainda ativo = não verificado
    if ((r.ok && r.json?.status !== 'cancelled') || (!r.ok && r.motivo !== 'erro')) return falha('nao-verificado');
    return { ok: true, id: p.eventoId, link: null, verificado: true };
  },
  async 'google.tarefas.criar'(p, d) {
    const lista = listaOk(p.lista);
    const titulo = textoLimpo(p.titulo);
    if (!titulo || (p.prazo && !DIA_RE.test(p.prazo))) return falha('parametros');
    const corpo = { title: titulo, ...(p.prazo ? { due: `${p.prazo}T00:00:00.000Z` } : {}) };
    const w = await escreverNoGoogle({ ...d, recurso: 'tarefas', metodo: 'POST', url: `${d.hosts().tarefas}/lists/${encodeURIComponent(lista)}/tasks`, corpo });
    if (!w.ok) return w;
    const id = typeof w.json?.id === 'string' && ID_RE.test(w.json.id) ? w.json.id : null;
    if (!id) return falha('nao-verificado');
    const r = await lerDoGoogle({ autenticador: d.autenticador, recurso: 'tarefas', url: `${d.hosts().tarefas}/lists/${encodeURIComponent(lista)}/tasks/${encodeURIComponent(id)}`, fetchImpl: d.fetchImpl, timeoutMs: d.timeoutMs });
    if (!r.ok || textoLimpo(r.json?.title) !== titulo) return falha('nao-verificado');
    return { ok: true, id, link: linkSeguro(r.json?.webViewLink), verificado: true };
  },
  async 'google.tarefas.concluir'(p, d) {
    const lista = listaOk(p.lista);
    if (!p.tarefaId || !ID_RE.test(p.tarefaId)) return falha('parametros');
    const url = `${d.hosts().tarefas}/lists/${encodeURIComponent(lista)}/tasks/${encodeURIComponent(p.tarefaId)}`;
    const w = await escreverNoGoogle({ ...d, recurso: 'tarefas', metodo: 'PATCH', url, corpo: { status: 'completed' } });
    if (!w.ok) return w;
    const r = await lerDoGoogle({ autenticador: d.autenticador, recurso: 'tarefas', url, fetchImpl: d.fetchImpl, timeoutMs: d.timeoutMs });
    if (!r.ok || r.json?.status !== 'completed') return falha('nao-verificado');
    return { ok: true, id: p.tarefaId, link: linkSeguro(r.json?.webViewLink), verificado: true };
  },
  async 'google.tarefas.alterar'(p, d) {
    const lista = listaOk(p.lista);
    if (!p.tarefaId || !ID_RE.test(p.tarefaId) || (p.prazo && !DIA_RE.test(p.prazo))) return falha('parametros');
    const corpo = { ...(p.titulo ? { title: textoLimpo(p.titulo) } : {}), ...(p.prazo ? { due: `${p.prazo}T00:00:00.000Z` } : {}) };
    if (!Object.keys(corpo).length) return falha('parametros');
    const url = `${d.hosts().tarefas}/lists/${encodeURIComponent(lista)}/tasks/${encodeURIComponent(p.tarefaId)}`;
    const w = await escreverNoGoogle({ ...d, recurso: 'tarefas', metodo: 'PATCH', url, corpo });
    if (!w.ok) return w;
    const r = await lerDoGoogle({ autenticador: d.autenticador, recurso: 'tarefas', url, fetchImpl: d.fetchImpl, timeoutMs: d.timeoutMs });
    if (!r.ok || (corpo.title && textoLimpo(r.json?.title) !== corpo.title)) return falha('nao-verificado');
    return { ok: true, id: p.tarefaId, link: linkSeguro(r.json?.webViewLink), verificado: true };
  },
});

/**
 * O Runtime.execute das ferramentas do Google para a fachada: `executar(def, params, ctx)`. Ferramenta sem executor = erro (nunca executa outra coisa).
 * @param {{ autenticador: object, env?: object, fetchImpl?: Function, hosts?: () => object, timeoutMs?: number }} deps
 */
export function executorDoGoogle({ autenticador, env = process.env, fetchImpl = globalThis.fetch, hosts = hostsDoGoogle, timeoutMs = PRAZO_DA_CHAMADA_MS }) {
  return async (def, params) => {
    const fn = EXECUTORES[def?.id];
    if (!fn) { const e = new Error('ferramenta sem executor'); e.code = 'SEM_EXECUTOR'; throw e; }
    return fn(params ?? {}, { autenticador, env, fetchImpl, hosts, timeoutMs });
  };
}

/** Procura uma tarefa PENDENTE pelo título (para "conclui a tarefa X"). Só leitura. { ok: true, tarefa: { id, titulo } | null, varias } ou { ok: false, motivo }. */
export async function procurarTarefa({ autenticador, titulo, lista = LISTA_PADRAO, fetchImpl, hosts = hostsDoGoogle, timeoutMs }) {
  const alvo = normalizar(titulo);
  if (!alvo) return { ok: true, tarefa: null, varias: false };
  const q = new URLSearchParams({ showCompleted: 'false', showHidden: 'false', maxResults: '100' });
  const r = await lerDoGoogle({ autenticador, recurso: 'tarefas', url: `${hosts().tarefas}/lists/${encodeURIComponent(listaOk(lista))}/tasks?${q}`, fetchImpl, timeoutMs });
  if (!r.ok) return r;
  const itens = (Array.isArray(r.json?.items) ? r.json.items : []).filter((t) => t && t.status !== 'completed' && typeof t.id === 'string' && ID_RE.test(t.id));
  const exatas = itens.filter((t) => normalizar(t.title) === alvo);
  const parecidas = exatas.length ? exatas : itens.filter((t) => normalizar(t.title).includes(alvo));
  if (parecidas.length !== 1) return { ok: true, tarefa: null, varias: parecidas.length > 1 };
  return { ok: true, tarefa: { id: parecidas[0].id, titulo: textoLimpo(parecidas[0].title) }, varias: false };
}

function normalizar(t) {
  return String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();
}
