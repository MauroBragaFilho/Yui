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
import { COR_VALIDA } from './cor.js';
import { inicioDoDia, somarDias } from '../../core/fuso.js';
import { partesDe } from '../../reminders/intervalo.js';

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

const REGRA_RE = /^RRULE:FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)(?:;INTERVAL=(\d{1,3}))?(?:;BYDAY=(?:MO|TU|WE|TH|FR|SA|SU)(?:,(?:MO|TU|WE|TH|FR|SA|SU))*|;BYMONTHDAY=\d{1,2})?(?:;UNTIL=(\d{8})T\d{6}Z)?$/;
const DIAS_DA_SEMANA = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
/** A repetição lida da frase (when.js: daily, weekdays, weekly, monthly) na regra que o Google entende. O intervalo é contado do começo do evento, e o fim é o último dia inteiro no fuso do dono. null = sem repetição conhecida. */
export function regraDeRepeticao(r, fuso) {
  const anos = r?.kind === 'monthly' && r.every > 1 && r.every % 12 === 0 ? r.every / 12 : 0; // "todo ano em 10/03": o dia e o mês são os do evento
  const cada = anos || r?.every; const a = cada > 1 ? `;INTERVAL=${cada}` : ''; let ate = '';
  if (r?.until) { const d = somarDias(partesDe(r.until), 1); ate = `;UNTIL=${new Date(inicioDoDia(d.ano, d.mes, d.dia, fuso).getTime() - 1000).toISOString().replace(/[-:]|\.\d+/g, '')}`; }
  if (anos) return `RRULE:FREQ=YEARLY${a}${ate}`;
  if (r?.kind === 'daily') return `RRULE:FREQ=DAILY${a}${ate}`;
  if (r?.kind === 'weekdays') return `RRULE:FREQ=WEEKLY${a};BYDAY=MO,TU,WE,TH,FR${ate}`;
  if (r?.kind === 'weekly' && DIAS_DA_SEMANA[r.weekday]) return `RRULE:FREQ=WEEKLY${a};BYDAY=${(r.dias ?? [r.weekday]).map((d) => DIAS_DA_SEMANA[d]).join(',')}${ate}`;
  if (r?.kind === 'monthly' && r.day >= 1 && r.day <= 31) return `RRULE:FREQ=MONTHLY${a};BYMONTHDAY=${r.day}${ate}`;
  return null;
}

/** A regra que o Google devolveu é a pedida? Ele pode reescrever o texto; a frequência, o intervalo e o fim (com a folga do fuso) têm de estar lá. */
function mesmaRegra(lida, pedida) {
  const [, freq, cada = '1', ate] = REGRA_RE.exec(pedida); const t = String(lida);
  const dia = (s) => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(4, 6)) - 1, Number(s.slice(6, 8)));
  const fim = /\bUNTIL=(\d{8})/.exec(t)?.[1];
  return t.includes(`FREQ=${freq}`) && (/\bINTERVAL=(\d+)/.exec(t)?.[1] ?? '1') === cada && Boolean(fim) === Boolean(ate) && (!ate || Math.abs(dia(fim) - dia(ate)) <= 86_400_000);
}

/** O corpo do evento: título, início e fim (início + duração) com o fuso do dono, e a repetição e a cor, se houver. */
export function corpoDoEvento({ titulo, inicio, duracaoMin = DURACAO_PADRAO_MIN, fuso, local = '', repete = null, cor = null }) {
  const ms = Date.parse(inicio);
  const dur = Number.isInteger(duracaoMin) && duracaoMin > 0 && duracaoMin <= 24 * 60 ? duracaoMin : DURACAO_PADRAO_MIN;
  return {
    summary: textoLimpo(titulo),
    ...(textoLimpo(local) ? { location: textoLimpo(local) } : {}),
    ...(repete ? { recurrence: [repete] } : {}),
    ...(cor ? { colorId: cor } : {}),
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

/** Uma leitura (GET) que devolve também o status HTTP: 404/410 ("sumiu") se distingue de uma falha qualquer. Só códigos fixos, nunca o corpo da resposta de erro. */
async function lerComStatus({ autenticador, recurso, url, fetchImpl = globalThis.fetch, timeoutMs = PRAZO_DA_CHAMADA_MS }) {
  const t = await autenticador.obterToken({ recurso });
  if (!t.ok) return { ok: false, status: 0, motivo: t.motivo };
  const r = await pedirJson(url, { fetchImpl, timeoutMs, headers: { Authorization: `Bearer ${t.token}` } });
  if (r.ok) return { ok: true, status: r.status, json: r.json };
  if (r.status === 401) { autenticador.descartarToken?.(); return { ok: false, status: r.status, motivo: 'erro' }; }
  if (r.status === 403) return { ok: false, status: r.status, motivo: 'negado' };
  if (r.status === 429) return { ok: false, status: r.status, motivo: 'cota' };
  if (r.motivo === 'rede' || r.motivo === 'tempo' || r.status >= 500) return { ok: false, status: r.status, motivo: 'rede' };
  return { ok: false, status: r.status, motivo: 'erro' };
}

/** Relê o evento e confere com o esperado (título e início). Com `distinguir`, a leitura que falhou volta como LEITURA_FALHOU (e não como null). */
async function conferirEvento({ autenticador, agenda, id, esperado, fetchImpl, hosts, timeoutMs, distinguir = false, conferirFim = false }) {
  const r = await lerDoGoogle({ autenticador, recurso: 'agenda', url: `${hosts().agenda}/calendars/${encodeURIComponent(agenda)}/events/${encodeURIComponent(id)}`, fetchImpl, timeoutMs });
  if (!r.ok) return distinguir ? LEITURA_FALHOU : null;
  const e = r.json ?? {};
  if (e.status === 'cancelled') return esperado === null ? e : null;
  if (esperado === null) return null;
  if (textoLimpo(e.summary) !== esperado.summary) return null;
  if (Date.parse(e.start?.dateTime ?? '') !== Date.parse(esperado.start.dateTime)) return null;
  if (conferirFim && Date.parse(e.end?.dateTime ?? '') !== Date.parse(esperado.end.dateTime)) return null;
  if (esperado.colorId && String(e.colorId ?? '') !== esperado.colorId) return null;
  if (esperado.recurrence && !(Array.isArray(e.recurrence) && e.recurrence.some((x) => mesmaRegra(x, esperado.recurrence[0])))) return null;
  return e;
}

/**
 * Os executores, por id de ferramenta. Cada um recebe (params, deps) e devolve { ok: true, id, link, verificado: true, ... } ou { ok: false, motivo }.
 * deps: { autenticador, env, fetchImpl, hosts, timeoutMs }
 */
export const EXECUTORES = Object.freeze({
  async 'google.agenda.criar'(p, d) {
    const fuso = p.fuso || fusoDoGoogle(d.env);
    if (!p.titulo || Number.isNaN(Date.parse(p.inicio ?? '')) || (p.repete && !REGRA_RE.test(p.repete)) || (p.cor && (!COR_VALIDA.test(p.cor) || p.cor === 'padrao'))) return falha('parametros');
    const agenda = agendaOk(p.agenda);
    const corpo = corpoDoEvento({ titulo: p.titulo, inicio: p.inicio, duracaoMin: p.duracaoMin, fuso, local: p.local, repete: p.repete, cor: p.cor });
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
    if (atual.json?.recurringEventId || atual.json?.recurrence) return falha('recorrente'); // a série não é mexida por aqui
    if (!atual.json?.start?.dateTime) return falha('dia-inteiro'); // evento de dia inteiro não tem horário para remarcar
    const fuso = p.fuso || fusoDoGoogle(d.env);
    const iniAtual = atual.json?.start?.dateTime; const fimAtual = atual.json?.end?.dateTime;
    const durAtual = iniAtual && fimAtual ? Math.round((Date.parse(fimAtual) - Date.parse(iniAtual)) / 60_000) : DURACAO_PADRAO_MIN;
    const corpo = corpoDoEvento({ titulo: p.titulo ?? atual.json?.summary ?? '', inicio: p.inicio ?? iniAtual, duracaoMin: p.duracaoMin ?? durAtual, fuso });
    if (Number.isNaN(Date.parse(corpo.start.dateTime))) return falha('parametros');
    const w = await escreverNoGoogle({ ...d, recurso: 'agenda', metodo: 'PATCH', url: `${d.hosts().agenda}/calendars/${encodeURIComponent(agenda)}/events/${encodeURIComponent(p.eventoId)}`, corpo });
    if (!w.ok) return w;
    const lido = await conferirEvento({ ...d, agenda, id: p.eventoId, esperado: corpo, conferirFim: true });
    if (!lido) return falha('nao-verificado');
    return { ok: true, id: p.eventoId, link: linkSeguro(lido.htmlLink), verificado: true };
  },
  /** Só a cor (`cor`: 1 a 11, ou "padrao" para tirar): o nome, o dia e a hora nem vão no pedido, então vale também para o evento que se repete e o de dia inteiro. */
  async 'google.agenda.colorir'(p, d) {
    const agenda = agendaOk(p.agenda);
    if (!p.eventoId || !ID_RE.test(p.eventoId) || !COR_VALIDA.test(p.cor ?? '')) return falha('parametros');
    const url = `${d.hosts().agenda}/calendars/${encodeURIComponent(agenda)}/events/${encodeURIComponent(p.eventoId)}`;
    const colorId = p.cor === 'padrao' ? null : p.cor; // null apaga o campo: o evento volta à cor da agenda
    const w = await escreverNoGoogle({ ...d, recurso: 'agenda', metodo: 'PATCH', url, corpo: { colorId } });
    if (!w.ok) return w;
    const r = await lerDoGoogle({ autenticador: d.autenticador, recurso: 'agenda', url, fetchImpl: d.fetchImpl, timeoutMs: d.timeoutMs });
    if (r.ok && r.json?.status === 'cancelled') return falha('nao-encontrado');
    if (!r.ok || (r.json?.colorId || null) !== colorId) return falha('nao-verificado');
    return { ok: true, id: p.eventoId, link: linkSeguro(r.json?.htmlLink), verificado: true };
  },
  async 'google.agenda.cancelar'(p, d) {
    const agenda = agendaOk(p.agenda);
    if (!p.eventoId || !ID_RE.test(p.eventoId)) return falha('parametros');
    const url = `${d.hosts().agenda}/calendars/${encodeURIComponent(agenda)}/events/${encodeURIComponent(p.eventoId)}`;
    const antes = await lerComStatus({ autenticador: d.autenticador, recurso: 'agenda', url, fetchImpl: d.fetchImpl, timeoutMs: d.timeoutMs });
    if (!antes.ok) return falha(antes.status === 404 || antes.status === 410 ? 'nao-encontrado' : antes.motivo);
    if (antes.json?.status === 'cancelled') return falha('nao-encontrado');
    if (antes.json?.recurringEventId || antes.json?.recurrence) return falha('recorrente'); // a série não é apagada por aqui
    const w = await escreverNoGoogle({ ...d, recurso: 'agenda', metodo: 'DELETE', url });
    if (!w.ok) return w;
    const r = await lerComStatus({ autenticador: d.autenticador, recurso: 'agenda', url, fetchImpl: d.fetchImpl, timeoutMs: d.timeoutMs });
    // relido: cancelado (status) ou sumido (404/410) conta como verificado; ainda ativo (ou releitura que falhou) = não verificado
    const sumiu = r.ok ? r.json?.status === 'cancelled' : r.status === 404 || r.status === 410;
    if (!sumiu) return falha('nao-verificado');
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
  async 'google.tarefas.apagar'(p, d) {
    const lista = listaOk(p.lista);
    if (!p.tarefaId || !ID_RE.test(p.tarefaId)) return falha('parametros');
    const url = `${d.hosts().tarefas}/lists/${encodeURIComponent(lista)}/tasks/${encodeURIComponent(p.tarefaId)}`;
    const w = await escreverNoGoogle({ ...d, recurso: 'tarefas', metodo: 'DELETE', url });
    if (!w.ok) return w;
    const r = await lerComStatus({ autenticador: d.autenticador, recurso: 'tarefas', url, fetchImpl: d.fetchImpl, timeoutMs: d.timeoutMs });
    // relida: sumiu (404/410) ou o Google a devolve marcada como apagada
    const sumiu = r.ok ? r.json?.deleted === true : r.status === 404 || r.status === 410;
    if (!sumiu) return falha('nao-verificado');
    return { ok: true, id: p.tarefaId, link: null, verificado: true };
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

/** O título sem as etiquetas entre colchetes ("[TESTE] Revisão da Yui" vira "revisao da yui"), sem acento nem caixa; só a etiqueta (sem mais nada) volta inteira. */
export function semEtiquetas(t) {
  const sem = normalizar(String(t ?? '').replace(/\[[^\]]*\]/g, ' '));
  return sem || normalizar(t);
}

/** Dos itens com título, os que casam com o pedido: título igual (se houver) ou que CONTÉM o pedido; ignora caixa, acento e etiquetas [..]. */
export function casarTitulo(itens, pedido, tituloDe = (i) => i.titulo) {
  const alvo = semEtiquetas(pedido);
  if (!alvo) return [];
  const exatos = itens.filter((i) => semEtiquetas(tituloDe(i)) === alvo);
  return exatos.length ? exatos : itens.filter((i) => semEtiquetas(tituloDe(i)).includes(alvo));
}

/**
 * Procura eventos da agenda pelo título na janela [de, ate) (`qualquer`: todos, para quem escolhe pelo horário). Só leitura. Uma série que se repete aparece UMA vez (recorrente: true).
 * { ok: true, eventos: [{ id, titulo, inicio, fim, dia, recorrente, serie, cor, excecao? }], truncado } ou { ok: false, motivo }.
 * `comSerie`: lê o nome de cada série achada e marca `excecao` na repetição que tem um nome só dela ("Live especial" numa série de "Live"): o que se pede dela não vale para a série. Sem conseguir ler, também marca.
 */
export async function procurarEventos({ autenticador, titulo, qualquer = false, comSerie = false, de, ate, agenda = AGENDA_PADRAO, fetchImpl, hosts = hostsDoGoogle, timeoutMs, maxPaginas = 4 }) {
  if (!qualquer && !semEtiquetas(titulo)) return { ok: true, eventos: [], truncado: false };
  const todos = [];
  let pagina = null; let paginas = 0;
  do {
    const q = new URLSearchParams({ timeMin: de.toISOString(), timeMax: ate.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '250', fields: 'nextPageToken,items(id,summary,start,end,status,recurringEventId,recurrence,colorId)' });
    if (pagina) q.set('pageToken', pagina);
    const r = await lerDoGoogle({ autenticador, recurso: 'agenda', url: `${hosts().agenda}/calendars/${encodeURIComponent(agendaOk(agenda))}/events?${q}`, fetchImpl, timeoutMs });
    if (!r.ok) return r;
    for (const e of Array.isArray(r.json?.items) ? r.json.items : []) {
      if (!e || e.status === 'cancelled' || typeof e.id !== 'string' || !ID_RE.test(e.id)) continue;
      const inicio = typeof e.start?.dateTime === 'string' && !Number.isNaN(Date.parse(e.start.dateTime)) ? e.start.dateTime : null;
      const dia = !inicio && typeof e.start?.date === 'string' && DIA_RE.test(e.start.date) ? e.start.date : null;
      if (!inicio && !dia) continue;
      const fim = typeof e.end?.dateTime === 'string' && !Number.isNaN(Date.parse(e.end.dateTime)) ? e.end.dateTime : null;
      todos.push({ id: e.id, titulo: textoLimpo(e.summary) || '(sem título)', inicio, fim, dia, recorrente: Boolean(e.recurringEventId || e.recurrence), serie: typeof e.recurringEventId === 'string' ? e.recurringEventId : e.id, cor: /^\d{1,2}$/.test(e.colorId ?? '') ? e.colorId : null });
    }
    paginas += 1;
    pagina = typeof r.json?.nextPageToken === 'string' && r.json.nextPageToken && r.json.nextPageToken.length <= 2000 ? r.json.nextPageToken : null;
  } while (pagina && paginas < maxPaginas);
  let casados = qualquer ? todos : casarTitulo(todos, titulo);
  if (comSerie) {
    const nomes = new Map(await Promise.all([...new Set(casados.filter((e) => e.recorrente && ID_RE.test(e.serie)).map((e) => e.serie))].slice(0, 20).map(async (serie) => {
      const r = await lerDoGoogle({ autenticador, recurso: 'agenda', url: `${hosts().agenda}/calendars/${encodeURIComponent(agendaOk(agenda))}/events/${encodeURIComponent(serie)}?fields=id,summary`, fetchImpl, timeoutMs });
      return [serie, r.ok ? textoLimpo(r.json?.summary) || '(sem título)' : null];
    })));
    casados = casados.map((e) => (e.recorrente && nomes.get(e.serie) !== e.titulo ? { ...e, excecao: true } : e));
  }
  const comNome = new Set(casados.filter((e) => e.recorrente && !e.excecao).map((e) => e.serie));
  const vistas = new Set();
  const eventos = casados.filter((e) => {
    if (!e.recorrente || (e.excecao && !comNome.has(e.serie))) return true;
    if (e.excecao || vistas.has(e.serie)) return false;
    vistas.add(e.serie); return true;
  });
  return { ok: true, eventos, truncado: Boolean(pagina) };
}

/** Procura as tarefas PENDENTES pelo título (todas as que casam; ignora caixa, acento e etiquetas [..]). Só leitura. { ok: true, tarefas: [{ id, titulo, vence }], truncado } ou { ok: false, motivo }. */
export async function procurarTarefas({ autenticador, titulo, lista = LISTA_PADRAO, fetchImpl, hosts = hostsDoGoogle, timeoutMs, maxPaginas = 5 }) {
  if (!semEtiquetas(titulo)) return { ok: true, tarefas: [], truncado: false };
  const todas = [];
  let pagina = null; let paginas = 0;
  do {
    const q = new URLSearchParams({ showCompleted: 'false', showHidden: 'false', maxResults: '100' });
    if (pagina) q.set('pageToken', pagina);
    const r = await lerDoGoogle({ autenticador, recurso: 'tarefas', url: `${hosts().tarefas}/lists/${encodeURIComponent(listaOk(lista))}/tasks?${q}`, fetchImpl, timeoutMs });
    if (!r.ok) return r;
    for (const t of Array.isArray(r.json?.items) ? r.json.items : []) {
      if (!t || t.status === 'completed' || t.deleted === true || typeof t.id !== 'string' || !ID_RE.test(t.id)) continue;
      todas.push({ id: t.id, titulo: textoLimpo(t.title) || '(sem título)', vence: typeof t.due === 'string' && /^\d{4}-\d{2}-\d{2}/.test(t.due) ? t.due.slice(0, 10) : null });
    }
    paginas += 1;
    pagina = typeof r.json?.nextPageToken === 'string' && r.json.nextPageToken && r.json.nextPageToken.length <= 2000 ? r.json.nextPageToken : null;
  } while (pagina && paginas < maxPaginas);
  return { ok: true, tarefas: casarTitulo(todas, titulo), truncado: Boolean(pagina) };
}

function normalizar(t) {
  return String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();
}
