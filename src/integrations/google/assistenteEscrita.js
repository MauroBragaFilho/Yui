// FASE 4: os pedidos de ESCRITA no Google por conversa (só o dono; YUI_GOOGLE_ESCRITA=ativo, padrão off). Reconhecimento POR CÓDIGO, sem IA:
//   "coloca na agenda ... às 18h", "marca na agenda ...", "cria um evento ...", "adiciona uma tarefa no Google ...", "conclui a tarefa ...".
// Vários compromissos na mesma frase ("... às 18h e pelas 22h ...") usam o MESMO interpretador dos lembretes (parseReminderRequest/parseConjuncao).
//
// Fluxo: proposta -> UMA autorização vinculada por item (fachada.pedirAutorizacao -> approvalManager: versão da ferramenta, hash dos parâmetros, uso único,
// TTL 10 min) -> a mensagem lista TODOS os itens finais (título, data e hora no fuso do dono, duração, agenda) e pede "sim" (lote) -> no "sim", cada item é
// aprovado e EXECUTADO PELA FACHADA (consume confere tudo de novo) -> o executor relê pela API -> só então "feito" com o link.
// Um pedido novo substitui a proposta pendente (os tickets antigos são recusados): mudou qualquer campo = nova confirmação.
//
// Com a chave off: `routeEscritaGoogle` devolve { handled: false } sem olhar o texto (o comportamento de hoje fica igual).
// Escrita ativa mas sem o escopo (ou o Google desligado): um pedido de AGENDA segue para os lembretes da Yui como hoje, com a `nota` de que a agenda do
// Google ainda não está liberada; um pedido de TAREFA responde que é preciso reconectar a conta pelo painel.
import { parseReminderRequest } from '../../reminders/assistant.js';
import { normChars, parseWhen } from '../../reminders/when.js';
import { escritaLigada, googleLigado, fusoDoGoogle } from './config.js';
import { temEscopoDeEscrita } from './endpoints.js';
import { DURACAO_PADRAO_MIN, AGENDA_PADRAO, TEXTO_SEM_ESCOPO, executorDoGoogle, procurarTarefa } from './escrita.js';
import { dataEHoraNoFuso, rotuloDoFuso, chaveDoDia, FUSO_PADRAO } from '../../core/fuso.js';

const POLITE = '(?:(?:voce\\s+)?(?:poderia|podia|pode|consegue|conseguiria|daria)\\s+|da\\s+(?:pra|para)\\s+(?:voce\\s+)?|(?:queria|quero|gostaria|preciso)\\s+que\\s+(?:voce\\s+)?|por favor[, ]*)?';
const VERBO_AGENDA = '(?:coloca|coloque|colocar|poe|ponha|por|bota|bote|botar|marca|marque|marcar|adiciona|adicione|adicionar|salva|salve|salvar|anota|anote|anotar|agenda|agende|agendar)';
const RE = {
  agenda: new RegExp(`^${POLITE}${VERBO_AGENDA}\\s+(?:isso\\s+|isto\\s+)?(?:na|em|no)\\s+(?:minha\\s+)?agenda(?:\\s+do\\s+google)?\\b[:,]?(.*)$`),
  evento: new RegExp(`^${POLITE}(?:cria|crie|criar|marca|marque|marcar|adiciona|adicione|adicionar|agenda|agende|agendar)\\s+(?:um|o)\\s+(?:novo\\s+)?(?:evento|compromisso)(?:\\s+(?:na|no)\\s+(?:minha\\s+)?agenda(?:\\s+do\\s+google)?)?\\b[:,]?(.*)$`),
  tarefa: new RegExp(`^${POLITE}(?:adiciona|adicione|adicionar|cria|crie|criar|coloca|coloque|colocar|anota|anote|anotar|poe|ponha)\\s+(?:uma\\s+)?(?:nova\\s+)?tarefa\\s+(?:no|nas)\\s+(?:google|tarefas do google|google tarefas)\\b[:,]?(.*)$`),
  concluir: new RegExp(`^${POLITE}(?:conclui|conclua|concluir|finaliza|finalize|finalizar|completa|complete|completar|marca como (?:concluida|feita)|marque como (?:concluida|feita))\\s+(?:a\\s+)?tarefa\\b[:,]?(.*)$`),
};
// Só respostas inequívocas confirmam (revisão da Fase 4: "ok", "isso", "beleza", "pode", "s" respondiam a outro assunto e escreviam no Google).
const SIM_RE = /^(?:sim|confirma|confirmo|confirmado|sim,? pode|sim,? confirmo|pode criar|pode fazer|pode concluir)[\s.!]*$/;
/** Origem do aprovador (auditoria e ticket assinado) a partir do canal real da conversa. */
export function origemDoCanal(canal) {
  const c = String(canal ?? '');
  if (c.startsWith('discord-dm:')) return 'DISCORD_DM';
  if (c.startsWith('discord-guild:')) return 'DISCORD_GUILD';
  return 'REMOTE';
}
const NAO_RE = /^(?:nao|n|cancela|cancelar|deixa|deixa pra la|esquece|nao precisa)[\s.!]*$/;

export const TEXTO_SEM_LIBERACAO = 'A agenda do Google ainda não está liberada para a Yui escrever (é preciso reconectar a conta pelo painel com escrita), então criei os lembretes da Yui.';

const limparCabeca = (t) => String(t ?? '').normalize('NFC').split(/\r?\n/)[0].slice(0, 600).replace(/^\s*@?yui[\s,:;!-]+/i, '').trim();
const maiuscula = (t) => (t ? t[0].toLocaleUpperCase('pt-BR') + t.slice(1) : t);
const limparTitulo = (t) => maiuscula(String(t ?? '').replace(/^(?:de|do|da|para|pra|que)\s+/i, '').replace(/[\s,;:.!?-]+$/, '').trim()).slice(0, 300);

/**
 * Reconhece um pedido de escrita. null = não é. Pura (sem rede).
 * @returns {null | { tipo: 'agenda', itens: Array<{ titulo: string, inicio: Date }> } | { tipo: 'agenda-sem-horario' } | { tipo: 'tarefa', titulo: string, prazo: string|null } | { tipo: 'concluir', titulo: string }}
 */
export function reconhecerPedido(texto, now = new Date(), fuso = FUSO_PADRAO) {
  const original = limparCabeca(texto);
  const head = normChars(original).trim();
  if (!head) return null;
  const corpo = (m) => original.slice(head.length - m[1].length).trim();
  let m;
  if ((m = RE.agenda.exec(head)) || (m = RE.evento.exec(head))) {
    const body = corpo(m);
    if (!body) return { tipo: 'agenda-sem-horario' };
    const r = parseReminderRequest(`lembrete: ${body}`, now);
    const itens = r?.action === 'add' ? [r] : r?.action === 'add-multiple' ? r.items : null;
    if (!itens) return { tipo: 'agenda-sem-horario' };
    if (itens.some((i) => i.repeat || !(i.at instanceof Date))) return null; // repetição: fica com os lembretes da Yui
    return { tipo: 'agenda', itens: itens.map((i) => ({ titulo: limparTitulo(i.text), inicio: i.at })).filter((i) => i.titulo) };
  }
  if ((m = RE.tarefa.exec(head))) {
    const body = corpo(m);
    if (!body) return null;
    const w = parseWhen(body, now);
    if (w.ok && w.at instanceof Date && !w.repeat && limparTitulo(w.text)) return { tipo: 'tarefa', titulo: limparTitulo(w.text), prazo: chaveDoDia(w.at, fuso) };
    return { tipo: 'tarefa', titulo: limparTitulo(body), prazo: null };
  }
  if ((m = RE.concluir.exec(head))) {
    const titulo = limparTitulo(corpo(m).replace(/^["“']|["”']$/g, ''));
    return titulo ? { tipo: 'concluir', titulo } : null;
  }
  return null;
}

/** "sábado, 28 de novembro de 2026 às 18:00" no fuso do dono. */
export function quandoNoFuso(instante, fuso) {
  const { day, time } = dataEHoraNoFuso(instante, fuso);
  return `${day} às ${time}`;
}
const duracaoTexto = (min) => (min % 60 === 0 ? `${min / 60} h` : `${min} min`);

const FALHAS = Object.freeze({
  'sem-escopo-escrita': TEXTO_SEM_ESCOPO,
  'nao-verificado': 'o Google não confirmou na releitura, então não considero feito',
  'escrita-desligada': 'a escrita no Google está desligada',
  rede: 'o Google não respondeu',
  cota: 'o Google limitou os pedidos agora',
  'nao-encontrado': 'não achei o item no Google',
  'precisa-autorizar': 'a autorização do Google precisa ser refeita pelo painel',
});
const textoDaFalha = (motivo) => FALHAS[motivo] ?? 'deu um erro ao falar com o Google';

/**
 * Cria o assistente (um por processo; tudo injetável para teste).
 * @param {{ env?: object, agora?: () => number, fachada: { pedirAutorizacao: Function, conduzir: Function }, aprovacoes: object, autenticador?: object,
 *           contexto: (userId: string) => object, fetchImpl?: Function, hosts?: () => object }} deps
 */
export function criarAssistenteDeEscrita(deps) {
  const env = deps.env ?? process.env;
  const agora = deps.agora ?? Date.now;
  const pendentes = new Map(); // userId -> { itens: [{ ticketId, toolId, params, linha }], expiraEm }

  const sessao = (userId) => `google-escrita:${userId}`;
  const descartar = (userId) => { pendentes.delete(userId); try { deps.aprovacoes.cancelPending?.(sessao(userId)); } catch { /* */ } };

  function escoposDeEscrita() {
    if (!googleLigado(env) || !deps.autenticador) return null;
    let est = null;
    try { est = deps.autenticador.estado?.() ?? null; } catch { est = null; }
    if (!est || est.arquivo !== 'ok') return null;
    return est.escopos ?? null;
  }

  function propor(userId, itens, cabecalho, canal) {
    descartar(userId);
    const ctx = deps.contexto(userId);
    const abertos = [];
    for (const it of itens) {
      const r = deps.fachada.pedirAutorizacao(ctx, { toolId: it.toolId, params: it.params, resumo: it.linha.slice(0, 300), previa: it.linha, sessionId: sessao(userId) });
      if (!r.ok) { for (const a of abertos) try { deps.aprovacoes.decide(a.ticketId, { approve: false, approverId: userId, approverRole: 'OWNER', approverOrigin: origemDoCanal(canal) }); } catch { /* */ } return { handled: true, text: `Não posso fazer isso agora (${r.motivo}).` }; }
      abertos.push({ ...it, ticketId: r.ticket.id, expiraEm: r.ticket.expiresAt });
    }
    pendentes.set(userId, { itens: abertos, canal: String(canal ?? 'desconhecido'), expiraEm: Math.min(...abertos.map((a) => a.expiraEm)) });
    const lista = abertos.map((a, i) => (abertos.length > 1 ? `${i + 1}. ${a.linha}` : a.linha)).join('\n');
    const pergunta = abertos.length > 1 ? `Confirma os ${abertos.length}? Responda **sim** para fazer todos ou **não** para cancelar (vale por 10 minutos).` : 'Confirma? Responda **sim** para fazer ou **não** para cancelar (vale por 10 minutos).';
    return { handled: true, text: `${cabecalho}\n${lista}\n${pergunta}`, proposta: abertos.map((a) => ({ toolId: a.toolId, params: a.params })) };
  }

  async function confirmar(userId, p) {
    pendentes.delete(userId);
    const ctx = deps.contexto(userId);
    const linhas = [];
    for (const it of p.itens) {
      try {
        deps.aprovacoes.decide(it.ticketId, { approve: true, approverId: userId, approverRole: 'OWNER', approverOrigin: origemDoCanal(p.canal) });
      } catch {
        linhas.push(`Não fiz "${it.params.titulo}": a confirmação expirou ou já foi usada. Peça de novo.`);
        continue;
      }
      const out = await deps.fachada.conduzir(ctx, { ponto: 'google.escrita', intencao: { id: it.toolId, fonte: 'rule' }, params: it.params, aprovacaoId: it.ticketId, idempotencyKey: `google-escrita:${it.ticketId}` }, { modo: 'ativo' });
      const r = out?.resultado;
      if (out?.executou && r?.ok === true && r.verificado === true) linhas.push(`Feito: ${it.feito}${r.link ? ` — ${r.link}` : ''}`);
      else linhas.push(`Não ${it.naoFeito}: ${r?.motivo ? textoDaFalha(r.motivo) : out?.autorizacao && out.autorizacao !== 'consumida' ? out.autorizacao : 'a execução foi recusada'}.`);
    }
    return { handled: true, text: linhas.join('\n') };
  }

  /**
   * @param {{ text: string, userId: string, isOwner: boolean, now?: Date }} p
   * @returns {Promise<{ handled: boolean, text?: string, nota?: string }>}
   */
  async function rotear({ text, userId, isOwner, canal = 'desconhecido', now = new Date(agora()) }) {
    if (!escritaLigada(env) || !isOwner) return { handled: false };
    const uid = String(userId);
    const norm = normChars(String(text ?? '').trim()).trim();
    const p = pendentes.get(uid);
    if (p) {
      // A proposta vale só para a PRÓXIMA mensagem do dono e só no MESMO canal: qualquer outra coisa (ou outro canal) a descarta.
      const mesmoCanal = p.canal === String(canal);
      if (agora() < p.expiraEm && mesmoCanal && SIM_RE.test(norm)) return confirmar(uid, p);
      descartar(uid);
      if (agora() < p.expiraEm && mesmoCanal && NAO_RE.test(norm)) return { handled: true, text: 'Tudo bem, não mexi no Google.' };
    }
    const fuso = fusoDoGoogle(env);
    const pedido = reconhecerPedido(text, now, fuso);
    if (!pedido) return { handled: false };
    const escopos = escoposDeEscrita();
    if (pedido.tipo === 'agenda' || pedido.tipo === 'agenda-sem-horario') {
      if (!temEscopoDeEscrita(escopos, 'agenda')) return { handled: false, nota: TEXTO_SEM_LIBERACAO };
      if (pedido.tipo === 'agenda-sem-horario' || !pedido.itens.length) return { handled: true, text: 'Para colocar na agenda do Google preciso do dia e do horário (ex.: "coloca na agenda amanhã às 18h reunião").' };
      const itens = pedido.itens.map((i) => {
        const params = { titulo: i.titulo, inicio: i.inicio.toISOString(), duracaoMin: DURACAO_PADRAO_MIN, agenda: AGENDA_PADRAO, fuso };
        const quando = quandoNoFuso(i.inicio, fuso);
        return {
          toolId: 'google.agenda.criar', params,
          linha: `**${i.titulo}** — ${quando} (${rotuloDoFuso(fuso)}), duração ${duracaoTexto(DURACAO_PADRAO_MIN)}, agenda principal`,
          feito: `criei "${i.titulo}" na agenda (${quando})`, naoFeito: `criei "${i.titulo}"`,
        };
      });
      return propor(uid, itens, itens.length > 1 ? `Vou criar ${itens.length} eventos na sua agenda do Google:` : 'Vou criar este evento na sua agenda do Google:', canal);
    }
    if (!temEscopoDeEscrita(escopos, 'tarefas')) return { handled: true, text: TEXTO_SEM_ESCOPO };
    if (pedido.tipo === 'tarefa') {
      const params = { titulo: pedido.titulo, lista: '@default', ...(pedido.prazo ? { prazo: pedido.prazo } : {}) };
      return propor(uid, [{ toolId: 'google.tarefas.criar', params, linha: `**${pedido.titulo}**${pedido.prazo ? ` — prazo ${pedido.prazo.split('-').reverse().join('/')}` : ' — sem prazo'}, lista principal`, feito: `criei a tarefa "${pedido.titulo}"`, naoFeito: `criei a tarefa "${pedido.titulo}"` }], 'Vou criar esta tarefa no Google:', canal);
    }
    const achada = await procurarTarefa({ autenticador: deps.autenticador, titulo: pedido.titulo, fetchImpl: deps.fetchImpl, hosts: deps.hosts });
    if (!achada.ok) return { handled: true, text: `Não consegui ler as tarefas do Google: ${textoDaFalha(achada.motivo)}.` };
    if (!achada.tarefa) return { handled: true, text: achada.varias ? `Achei mais de uma tarefa pendente com "${pedido.titulo}"; diga o nome completo.` : `Não achei tarefa pendente com "${pedido.titulo}" no Google.` };
    const t = achada.tarefa;
    return propor(uid, [{ toolId: 'google.tarefas.concluir', params: { tarefaId: t.id, titulo: t.titulo, lista: '@default' }, linha: `**${t.titulo}** (lista principal) → concluída`, feito: `concluí a tarefa "${t.titulo}"`, naoFeito: `concluí a tarefa "${t.titulo}"` }], 'Vou marcar como concluída esta tarefa do Google:', canal);
  }

  return { rotear, pendente: (userId) => pendentes.has(String(userId)), descartar };
}

let doProcesso = null;
/** O assistente do processo (preguiçoso: só é montado com a chave ligada). Usa a fachada da B2 com o executor do Google e o approvalManager do processo. */
export async function assistenteDoProcesso(env = process.env) {
  if (doProcesso) return doProcesso;
  const [{ criarFachada }, { getApprovalManager }, { googleDoProcesso }, { requestContextDoCore }] = await Promise.all([
    import('../../core/orquestracao/fachada.js'), import('../../core/security/approvalManager.js'), import('./index.js'), import('../../core/orquestracao/adaptadores.js'),
  ]);
  const aprovacoes = getApprovalManager();
  const autenticador = googleLigado(env) ? googleDoProcesso(env).autenticador : null;
  const fachada = criarFachada({ env, aprovacoes, execucaoLiberada: true, executar: autenticador ? executorDoGoogle({ autenticador, env }) : null });
  doProcesso = criarAssistenteDeEscrita({
    env, fachada, aprovacoes, autenticador,
    contexto: (userId) => requestContextDoCore({ userId, role: 'OWNER', memoryScope: 'none' }, { canal: 'discord', authLevel: 'discord-session' }),
  });
  return doProcesso;
}
export function reiniciarAssistenteParaTeste() { doProcesso = null; }

/** Ponto de uso do routeReminders: com a chave off devolve { handled: false } NA HORA, sem carregar nada. */
export async function routeEscritaGoogle({ text, userId, isOwner, canal, now }, { env = process.env, assistente = null } = {}) {
  if (!escritaLigada(env) || !isOwner) return { handled: false };
  try {
    const a = assistente ?? (await assistenteDoProcesso(env));
    return await a.rotear({ text, userId, isOwner, canal, now });
  } catch {
    return { handled: false };
  }
}
