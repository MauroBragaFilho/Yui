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
import { normChars, parseWhen, describeRepeat } from '../../reminders/when.js';
import { lerPedidoDeAgenda, separarFaixa } from './pedidoDeAgenda.js';
import { lerPedidoDeTarefa, tirarSobrasDoTitulo } from './pedidoDeTarefa.js';
import { escritaLigada, googleLigado, fusoDoGoogle } from './config.js';
import { temEscopoDeEscrita } from './endpoints.js';
import { DURACAO_PADRAO_MIN, AGENDA_PADRAO, TEXTO_SEM_ESCOPO, executorDoGoogle, procurarTarefa, regraDeRepeticao } from './escrita.js';
import { dataEHoraNoFuso, rotuloDoFuso, chaveDoDia, FUSO_PADRAO, partesNoFuso, instanteNoFuso, diasNoMes } from '../../core/fuso.js';

const POLITE = '(?:(?:voce\\s+)?(?:poderia|podia|pode|consegue|conseguiria|daria)\\s+|da\\s+(?:pra|para)\\s+(?:voce\\s+)?|(?:queria|quero|gostaria|preciso)\\s+que\\s+(?:voce\\s+)?|por favor[, ]*)?';
const VERBO_AGENDA_EVENTO = '(?:adiciona|adicione|adicionar|coloca|coloque|colocar|poe|ponha|por|bota|bote|botar|cria|crie|criar|marca|marque|marcar|agenda|agende|agendar|salva|salve|salvar|insere|insira|inserir)';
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
const limparTitulo = (t) => maiuscula(tirarSobrasDoTitulo(String(t ?? '').replace(/^(?:de|do|da|para|pra|que)\s+/i, '')).trim()).slice(0, 300);

/**
 * Reconhece um pedido de escrita. null = não é. Pura (sem rede).
 * @returns {null | { tipo: 'agenda', itens: Array<{ titulo: string, inicio: Date, repete?: object, duracaoMin?: number }> } | { tipo: 'agenda-sem-horario', titulo?: string, aviso?: string } | { tipo: 'tarefa', titulo: string, prazo: string|null } | { tipo: 'concluir', titulo: string }}
 */
export function reconhecerPedido(texto, now = new Date(), fuso = FUSO_PADRAO) {
  const original = limparCabeca(texto);
  const head = normChars(original).trim();
  if (!head) return null;
  const corpo = (m) => original.slice(head.length - m[1].length).trim();
  let m;
  if ((m = RE.agenda.exec(head)) || (m = RE.evento.exec(head))) {
    const body = corpo(m);
    // a lista nas linhas de baixo ("coloca na agenda amanhã:" + "09:00 dentista" + "12:00 almoço") vale como o resto do pedido
    const linhas = String(texto ?? '').normalize('NFC').split(/\r?\n/).slice(1).map((l) => l.trim()).filter(Boolean).slice(0, 12);
    let r = null;
    for (const tentativa of linhas.length ? [`${body}\n${linhas.join('\n')}`, body] : [body]) {
      const faixa = separarFaixa(tentativa.trim());
      if (!faixa.texto) continue;
      r = parseReminderRequest(`lembrete: ${faixa.texto}`, now);
      const itens = r?.target ? null : r?.action === 'add' ? [{ ...r, duracaoMin: faixa.duracaoMin }] : r?.action === 'add-multiple' ? r.items : null;
      if (!itens || itens.some((i) => !(i.at instanceof Date))) continue;
      if (itens.length === 1 && !itens[0].repeat) { // só o dia, sem hora dita: não vira 9h calado, pergunta o horário
        const w = parseWhen(faixa.texto, now);
        if (w.ok && w.hasDay && !w.hasTime && limparTitulo(itens[0].text)) return { tipo: 'agenda-sem-horario', titulo: limparTitulo(itens[0].text), dia: w.at };
      }
      return { tipo: 'agenda', itens: itens.map(itemDaAgenda).filter((i) => i.titulo) };
    }
    if (r?.action === 'ask-when') return { tipo: 'agenda-sem-horario', titulo: limparTitulo(r.text) }; // só falta dizer quando
    return { tipo: 'agenda-sem-horario', ...(r?.message ? { aviso: String(r.message) } : {}) }; // "esse horário já passou", duas datas diferentes...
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
  // A tarefa dita do jeito que a pessoa fala ("cria uma tarefa: pagar a luz", "coloca comprar pão nas minhas tarefas").
  const tarefa = lerPedidoDeTarefa(texto, now, fuso);
  if (tarefa) return tarefa;
  // O pedido dito de outro jeito ("adiciona dentista dia 15 às 14h no calendário"). O do anúncio colado ("adiciona esse evento no meu calendário") tem fluxo próprio.
  if (pedidoDeEventoColado(texto)) return null;
  const livre = lerPedidoDeAgenda(texto, now);
  if (livre?.itens) return { tipo: 'agenda', itens: livre.itens.map(itemDaAgenda).filter((i) => i.titulo) };
  if (livre?.semHorario) return { tipo: 'agenda-sem-horario', titulo: limparTitulo(livre.titulo), ...(livre.dia ? { dia: livre.dia } : {}) };
  return null;
}

const itemDaAgenda = (i) => ({ titulo: limparTitulo(i.text), inicio: i.at, ...(i.repeat ? { repete: i.repeat } : {}), ...(i.duracaoMin ? { duracaoMin: i.duracaoMin } : {}) });

/** A frase é um pedido de pôr algo na AGENDA (por qualquer dos caminhos)? Só leitura do texto. Quem usa: a Fase D, para não tomar o pedido como lembrete. */
export function ehPedidoDeAgenda(texto, now = new Date()) {
  const p = reconhecerPedido(texto, now);
  return p ? p.tipo === 'agenda' || p.tipo === 'agenda-sem-horario' : pedidoDeEventoColado(texto) !== null;
}

// ── Evento a partir do TEXTO COLADO de um anúncio ("adiciona esse evento no meu calendário" + o texto do post) ──
// A Yui não abre links (Instagram etc.): com o pedido sem texto, ela pede que o dono cole o anúncio e guarda a pendência por 10 min. Do texto tira título, data,
// horário de início e fim e local; o que faltar vira UMA pergunta; com tudo, segue o fluxo de sempre (proposta + autorização vinculada + "sim" + releitura).
export const TEXTO_COLE_O_ANUNCIO = 'Não consigo abrir o post; cole aqui o texto do anúncio (data, horário e local) que eu monto o evento.';
export const TEXTO_ESCRITA_NAO_LIBERADA = 'A escrita na agenda do Google ainda não está liberada (é preciso reconectar a conta pelo painel com permissão de escrita), então não consigo criar o evento agora.';
const JANELA_MS = 10 * 60_000;
const OBJETO = '(?:isso|isto|esse|essa|este|esta|aquele|aquela|o|um|mais um)';
const RE_PEDIDO_EVENTO = new RegExp(`^${POLITE}${VERBO_AGENDA_EVENTO}\\s+${OBJETO}\\s*(?:evento|compromisso|encontro|show|festa|feira|post|anuncio|programacao)?\\s*(?:(?:no|na|em|ao|para o|pra)\\s+)?(?:meu\\s+|minha\\s+|o\\s+|a\\s+)?(?:google\\s+)?(?:calendario|agenda)(?:\\s+do\\s+google)?\\b[\\s?!.,:;-]*(.*)$`);
const MESES = { janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6, julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12 };
const RE_URL = /(?:https?:\/\/|www\.)\S+/gi;
const RE_EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\u200d\ufe0f\u20e3]/gu;
const RE_DATA_NUM = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?!\d)/;
const RE_DATA_EXT = new RegExp(`\\b(\\d{1,2})\\s*(?:de\\s+)?(${Object.keys(MESES).join('|')})(?:\\s+de\\s+(\\d{4}))?\\b`);
const RE_FAIXA = /\b(\d{1,2})(?::(\d{2})|h(\d{2})?)\s*(?:as|a|ate|-|–|—)\s*(\d{1,2})(?::(\d{2})|h(\d{2})?)?(?![\d/])/;
const RE_HORA = /\b(\d{1,2})(?::(\d{2})|h(\d{2})?)(?![\d/])/;
const RE_HORA_AS = /\bas\s+(\d{1,2})(?![\d/:h])/;
const EVENTO_PALAVRAS = /\b(?:feira|show|festa|encontro|edicao|workshop|palestra|evento|live|torneio|campeonato|convencao|expo|festival|meetup|aula|curso|lancamento|casamento|formatura|bazar|exposicao|stand|noite|dia)\b/;
const LINHA_META = /^(?:data|hora|horario|local|onde|quando|endereco|ingresso|entrada|valor|preco|vagas|informacoes|mais info|garanta|siga|link|contato|duvidas|apoio|patrocinio|realizacao)\b/;
const LINHA_RUIDO = /^(?:pode|poderia|por favor|pf|yui|pega|pegue|ai|entao|obrigad|valeu|olha|segue|aqui|oi|ola|esse|essa|isso|vc|voce)\b/;

const semUrl = (t) => String(t ?? '').replace(RE_URL, ' ');
const tiraEnfeite = (t) => String(t ?? '').replace(RE_EMOJI, ' ').replace(/(?:^|\s)[#@][\p{L}\p{N}_.]+/gu, ' ').replace(/[*_~`]+/g, '').replace(/\s+/g, ' ').trim();
const dois = (n) => String(n).padStart(2, '0');

/** Acha a primeira data do texto. @returns {null | { ano, mes, dia, passada: boolean }} */
function acharData(n, now, fuso) {
  const hoje = partesNoFuso(now, fuso);
  const mn = RE_DATA_NUM.exec(n); const me = RE_DATA_EXT.exec(n);
  const numerica = Boolean(mn) && (!me || mn.index <= me.index);
  const m = numerica ? mn : me;
  if (!m) return null;
  const dia = Number(m[1]); const mes = numerica ? Number(m[2]) : MESES[m[2]];
  let ano = m[3] ? Number(m[3]) : hoje.ano; if (ano < 100) ano += 2000;
  if (mes < 1 || mes > 12 || dia < 1 || dia > diasNoMes(ano, mes)) return null;
  const antes = (a) => a < hoje.ano || (a === hoje.ano && (mes < hoje.mes || (mes === hoje.mes && dia < hoje.dia)));
  if (!m[3] && antes(ano)) ano += 1;
  return { ano, mes, dia, passada: Boolean(m[3]) && antes(ano) };
}

/** Acha o horário de início (e o de fim, se for uma faixa "14h às 19h"). @returns {null | { ini: { h, m }, fim: { h, m } | null }} */
function acharHora(n) {
  const hm = (h, mi) => ({ h: Number(h), m: mi ? Number(mi) : 0 });
  const valido = (x) => x.h >= 0 && x.h <= 23 && x.m >= 0 && x.m <= 59;
  const f = RE_FAIXA.exec(n); const s = RE_HORA.exec(n);
  if (f && (!s || f.index <= s.index)) {
    const ini = hm(f[1], f[2] ?? f[3]); const fim = hm(f[4], f[5] ?? f[6]);
    if (valido(ini) && valido(fim)) return { ini, fim };
  }
  if (s) { const ini = hm(s[1], s[2] ?? s[3]); if (valido(ini)) return { ini, fim: null }; }
  const a = RE_HORA_AS.exec(n);
  if (a) { const ini = hm(a[1]); if (valido(ini)) return { ini, fim: null }; }
  return null;
}

/**
 * Tira do texto colado: título, data, horário (início e fim) e local. Só leitura do texto (nunca abre link). Pura.
 * @returns {{ titulo: string|null, data: object|null, hora: object|null, local: string|null }}
 */
export function extrairEvento(texto, now = new Date(), fuso = FUSO_PADRAO) {
  const limpo = semUrl(texto).normalize('NFC');
  const linhas = limpo.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const n = normChars(limpo);
  const data = acharData(n, now, fuso);
  const hora = acharHora(n);
  let local = null;
  for (const l of linhas) {
    const ln = normChars(l);
    if (l.includes('📍')) { local = tiraEnfeite(l.slice(l.indexOf('📍') + 2)); if (local) break; }
    const m = /^[^\p{L}\p{N}]*(?:local|onde|endereco)\s*[:\-–]\s*(.+)$/u.exec(ln);
    if (m) { local = tiraEnfeite(l.slice(l.length - m[1].length)); if (local) break; }
  }
  const candidatas = [];
  linhas.forEach((l, i) => {
    if (/[📅⏰🕐🕑🕒🕓🕔🕕🕖🕗🕘🕙🕚🕛🗓⌚📍]/u.test(l)) return;
    const t = tiraEnfeite(l);
    const tn = normChars(t).trim();
    if (!t || (t.match(/\p{L}/gu) ?? []).length < 3 || LINHA_META.test(tn) || LINHA_RUIDO.test(tn) || /\?\s*$/.test(t)) return;
    let titulo = t.replace(/^(?:evento|titulo|nome)\s*[:\-–]\s*/i, '');
    titulo = titulo.replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, ' ').replace(/\b\d{1,2}(?::\d{2}|h\d{0,2})(?:\s*(?:às|as|a|-|–|—)\s*\d{1,2}(?::\d{2}|h\d{0,2})?)?/gi, ' ').replace(/\b(?:dia|às|as)\s*$/i, ' ');
    titulo = titulo.replace(/\s+/g, ' ').replace(/^[\s\-–—,:|·•.]+|[\s\-–—,:|·•.]+$/g, '').trim();
    if ((titulo.match(/\p{L}/gu) ?? []).length < 3) return;
    const pontos = (EVENTO_PALAVRAS.test(normChars(titulo)) ? 2 : 0) + (titulo.length <= 90 ? 1 : 0) - i * 0.01;
    candidatas.push({ titulo, pontos });
  });
  candidatas.sort((a, b) => b.pontos - a.pontos);
  return { titulo: candidatas[0] ? limparTitulo(candidatas[0].titulo) : null, data, hora, local: local ? local.slice(0, 300) : null };
}

/** Acha o pedido "adiciona esse evento no meu calendário" em qualquer linha. @returns {null | { conteudo: string }} (conteudo = o resto do texto, sem links) */
export function pedidoDeEventoColado(texto) {
  const linhas = String(texto ?? '').normalize('NFC').split(/\r?\n/);
  for (let i = 0; i < linhas.length; i++) {
    const original = linhas[i].replace(/^\s*@?yui[\s,:;!-]+/i, '').trim();
    const head = normChars(original).trim();
    const m = RE_PEDIDO_EVENTO.exec(head);
    if (!m) continue;
    const resto = original.slice(head.length - m[1].length).trim();
    const conteudo = [resto, ...linhas.filter((_, j) => j !== i)].join('\n').trim();
    return { conteudo: semUrl(conteudo).trim() };
  }
  return null;
}

/** "sábado, 28 de novembro de 2026 às 18:00" no fuso do dono. */
export function quandoNoFuso(instante, fuso) {
  const { day, time } = dataEHoraNoFuso(instante, fuso);
  return `${day} às ${time}`;
}
const duracaoTexto = (min) => (min % 60 === 0 ? `${min / 60} h` : `${min} min`);

const PERGUNTA_FIM = 'Até que horas vai o evento? (ex.: até 19h, ou 2 horas)';
const PERGUNTA_1H = 'Sem horário de término, posso marcar como evento de 1 hora? Responda **sim** para eu montar a proposta, ou diga até que horas vai (ex.: até 19h, ou 2 horas).';
const SEM_FIM_RE = /^(?:nao sei|nao sei nao|sei la|sem horario|sem horario de termino|nao tem horario|nao tem|nao informaram|nao informado|sem fim|sem previsao)[\s.!]*$/;
const HORA_FIM_RE = /^(?:(?:vai\s+)?ate\s+(?:as\s+)?|as\s+|termina\s+(?:as\s+)?)?(\d{1,2})(?::(\d{2})|h(\d{2})?)[\s.!]*$/;
const HORA_FIM_NUM_RE = /^(?:(?:vai\s+)?ate|as|termina(?:\s+as)?)\s+(\d{1,2})[\s.!]*$/;
const DUR_HORAS_RE = /^(?:dura\w*\s+)?(\d{1,2})\s*(?:horas?|hrs?)(?:\s*e\s*(?:(\d{1,2})\s*(?:min\w*)?|(meia)))?[\s.!]*$/;
const DUR_MEIA_RE = /^(?:dura\w*\s+)?(?:uma\s+)?hora\s+e\s+meia[\s.!]*$/;
const DUR_MIN_RE = /^(?:dura\w*\s+)?(\d{1,4})\s*(?:min\w*)[\s.!]*$/;

/**
 * Lê a resposta a "até que horas vai?": horário de término ("até 19h", "19:30", "às 19h") ou duração ("2 horas", "1h30", "90 minutos").
 * @returns {{ tipo: 'fim', fim: {h,m} } | { tipo: 'duracao', min: number } | { tipo: 'invalido' } | { tipo: 'nao-sei' } | null} null = não é resposta
 */
export function lerFimOuDuracao(norm, ini) {
  const t = String(norm ?? '').trim();
  if (SEM_FIM_RE.test(t)) return { tipo: 'nao-sei' };
  const dur = (min) => (min >= 1 && min < 1440 ? { tipo: 'duracao', min } : { tipo: 'invalido' });
  let m;
  if (DUR_MEIA_RE.test(t)) return dur(90);
  if ((m = DUR_HORAS_RE.exec(t))) return dur(Number(m[1]) * 60 + (m[3] ? 30 : m[2] ? Number(m[2]) : 0));
  if ((m = DUR_MIN_RE.exec(t))) return dur(Number(m[1]));
  const hora = (h, mi) => {
    const fim = { h: Number(h), m: mi ? Number(mi) : 0 };
    if (fim.h > 23 || fim.m > 59) return { tipo: 'invalido' };
    return fim.h * 60 + fim.m > ini.h * 60 + ini.m ? { tipo: 'fim', fim } : { tipo: 'invalido' };
  };
  if ((m = /^(\d{1,2})h(\d{2})[\s.!]*$/.exec(t)) && Number(m[1]) * 60 + Number(m[2]) <= ini.h * 60 + ini.m && Number(m[1]) < 12) return dur(Number(m[1]) * 60 + Number(m[2])); // "1h30" depois do início = duração
  if ((m = HORA_FIM_RE.exec(t))) return hora(m[1], m[2] ?? m[3]);
  if ((m = HORA_FIM_NUM_RE.exec(t))) return hora(m[1], null);
  return null;
}

const FALHAS = Object.freeze({
  'sem-escopo-escrita': TEXTO_SEM_ESCOPO,
  'nao-verificado': 'o Google não confirmou na releitura, então não considero feito',
  'criado-nao-conferido': 'o Google aceitou criar, mas não consegui conferir; olhe na agenda antes de pedir de novo (se pedir de novo, não crio outro)',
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
  const esperando = new Map(); // userId -> { tipo: 'texto' | 'complemento', dados?, canal, expiraEm }: pendência do evento a partir do texto colado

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
      else if (r?.motivo === 'criado-nao-conferido') linhas.push(`Criei, mas não consegui conferir: ${it.feito.replace(/^criei /, '')}. Olhe na agenda; se pedir de novo, não crio outro.`);
      else linhas.push(`Não ${it.naoFeito}: ${r?.motivo ? textoDaFalha(r.motivo) : out?.autorizacao && out.autorizacao !== 'consumida' ? out.autorizacao : 'a execução foi recusada'}.`);
    }
    return { handled: true, text: linhas.join('\n') };
  }

  /** Junta o que foi lido; o que faltar vira UMA pergunta; com tudo, abre a proposta de sempre (autorização vinculada). */
  function completarEvento(uid, dados, canal, fuso, agoraD) {
    const faltas = [];
    if (!dados.titulo) faltas.push('o título');
    if (!dados.data || dados.data.passada) faltas.push('o dia');
    if (!dados.hora) faltas.push('o horário de início');
    if (faltas.length) {
      esperando.set(uid, { tipo: 'complemento', dados, canal: String(canal), expiraEm: agora() + JANELA_MS });
      const lido = [dados.titulo ? `"${dados.titulo}"` : null, dados.data && !dados.data.passada ? `${dois(dados.data.dia)}/${dois(dados.data.mes)}/${dados.data.ano}` : null].filter(Boolean).join(', ');
      const aviso = dados.data?.passada ? `A data que li (${dois(dados.data.dia)}/${dois(dados.data.mes)}/${dados.data.ano}) já passou. ` : '';
      return { handled: true, text: `${aviso}${lido ? `Li ${lido}. ` : ''}Falta ${faltas.length > 1 ? `${faltas.slice(0, -1).join(', ')} e ${faltas.at(-1)}` : faltas[0]}: pode me dizer?`, pergunta: true };
    }
    esperando.delete(uid);
    const { ini } = dados.hora;
    let fim = dados.hora.fim;
    const dur = fim ? (((fim.h * 60 + fim.m) - (ini.h * 60 + ini.m)) + 1440) % 1440 : 0;
    if (dur <= 0 && !dados.padrao1h) {
      // sem horário de término (ou faixa sem sentido): não invento; pergunto
      esperando.set(uid, { tipo: 'fim', dados: { ...dados, hora: { ini, fim: null } }, canal: String(canal), expiraEm: agora() + JANELA_MS });
      const lido = [`"${dados.titulo}"`, `${dois(dados.data.dia)}/${dois(dados.data.mes)}/${dados.data.ano}`, `início às ${dois(ini.h)}:${dois(ini.m)}`].join(', ');
      return { handled: true, text: `Li ${lido}. ${PERGUNTA_FIM}`, pergunta: true };
    }
    const inicio = instanteNoFuso(dados.data.ano, dados.data.mes, dados.data.dia, ini.h, ini.m, fuso);
    const duracaoMin = dur > 0 ? dur : DURACAO_PADRAO_MIN;
    const fimInstante = new Date(inicio.getTime() + duracaoMin * 60_000);
    const quando = quandoNoFuso(inicio, fuso);
    const mesmoDia = chaveDoDia(inicio, fuso) === chaveDoDia(fimInstante, fuso);
    const faixa = fim ? `${quando}–${mesmoDia ? dataEHoraNoFuso(fimInstante, fuso).time : quandoNoFuso(fimInstante, fuso)}` : quando;
    const params = { titulo: dados.titulo, inicio: inicio.toISOString(), duracaoMin, agenda: AGENDA_PADRAO, fuso, ...(dados.local ? { local: dados.local } : {}) };
    const item = {
      toolId: 'google.agenda.criar', params,
      linha: `**${dados.titulo}** — ${faixa} (${rotuloDoFuso(fuso)}), ${dados.local ? `local: ${dados.local}, ` : ''}${fim ? '' : `duração ${duracaoTexto(duracaoMin)} (sem horário de término: marquei como evento de 1 hora, como você aceitou), `}agenda principal`,
      feito: `criei "${dados.titulo}" na agenda (${quando})`, naoFeito: `criei "${dados.titulo}"`,
    };
    return propor(uid, [item], 'Vou criar este evento na sua agenda do Google:', canal);
  }

  /** "marca dentista amanhã às 10h": verbo de comando + assunto que não é só data/hora = pedido novo, não a resposta ao "qual dia e horário?". */
  function ehPedidoNovo(norm) {
    const m = /^(?:yui[\s,:;!-]+)?(?:por favor[\s,]+)?(?:cria|crie|marca|marque|agenda|agende|adiciona|adicione|coloca|coloque|bota|bote|poe|ponha|anota|anote|lembra|lembre|me lembra|me avisa|manda|mande|abre|abra|apaga|apague|cancela|cancele|mostra|mostre|toca|toque|pesquisa|busca|procura|baixa|baixe|faz|faca|diz|fala)\b(.*)$/.exec(norm);
    if (!m) return false;
    const sobra = m[1].replace(/\b(?:dia|de|do|da|pra|para|as|a|o|hoje|amanha|depois|semana|proxima|proximo|que|vem|mes|ano|hora|horas|h|min|minutos|manha|tarde|noite|segunda|terca|quarta|quinta|sexta|sabado|domingo|janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|na|no|em|um|uma|e)\b|\d+(?:h\d*|:\d+)?|[:/.,;!?-]+/g, ' ');
    return /[a-z]{3,}/.test(sobra);
  }

  /** Abre a proposta dos eventos (um ticket por evento) e espera o "sim". */
  function proporEventos(uid, lista, canal, fuso) {
    esperando.delete(uid);
    const itens = lista.map((i) => {
      const regra = i.repete ? regraDeRepeticao(i.repete) : null;
      const duracaoMin = i.duracaoMin ?? DURACAO_PADRAO_MIN;
      const params = { titulo: i.titulo, inicio: i.inicio.toISOString(), duracaoMin, agenda: AGENDA_PADRAO, fuso, ...(regra ? { repete: regra } : {}) };
      const quando = regra ? `${describeRepeat(i.repete)}, a partir de ${quandoNoFuso(i.inicio, fuso)}` : quandoNoFuso(i.inicio, fuso);
      return {
        toolId: 'google.agenda.criar', params,
        linha: `**${i.titulo}** — ${quando} (${rotuloDoFuso(fuso)}), duração ${duracaoTexto(duracaoMin)}, agenda principal`,
        feito: `criei "${i.titulo}" na agenda (${quando})`, naoFeito: `criei "${i.titulo}"`,
      };
    });
    return propor(uid, itens, itens.length > 1 ? `Vou criar ${itens.length} eventos na sua agenda do Google:` : 'Vou criar este evento na sua agenda do Google:', canal);
  }

  /** Pedido de evento com o texto do anúncio (na mesma mensagem ou na seguinte) e as respostas às perguntas do que faltou. null = não é com este fluxo. */
  function tratarEventoColado(uid, text, canal, fuso, agoraD, norm) {
    const esp = esperando.get(uid);
    const vivo = esp && agora() < esp.expiraEm && esp.canal === String(canal);
    if (esp && !vivo) esperando.delete(uid);
    const pedido = pedidoDeEventoColado(text);
    if (pedido) {
      if (!temEscopoDeEscrita(escoposDeEscrita(), 'agenda')) return { handled: true, text: TEXTO_ESCRITA_NAO_LIBERADA };
      const lido = extrairEvento(pedido.conteudo, agoraD, fuso);
      if (!lido.data && !lido.hora && !lido.titulo) {
        esperando.set(uid, { tipo: 'texto', canal: String(canal), expiraEm: agora() + JANELA_MS });
        return { handled: true, text: TEXTO_COLE_O_ANUNCIO, pergunta: true };
      }
      return completarEvento(uid, lido, canal, fuso, agoraD);
    }
    if (!vivo) return null;
    esperando.delete(uid);
    if (NAO_RE.test(norm)) return { handled: true, text: 'Tudo bem, não mexi no Google.' };
    if (esp.tipo === 'fim' || esp.tipo === 'fim-1h') {
      const { ini } = esp.dados.hora;
      const r = lerFimOuDuracao(norm, ini);
      const reperguntar = (msg) => { esperando.set(uid, { ...esp, expiraEm: agora() + JANELA_MS }); return { handled: true, text: msg, pergunta: true }; };
      if (!r) {
        if (esp.tipo === 'fim-1h' && SIM_RE.test(norm)) return completarEvento(uid, { ...esp.dados, padrao1h: true }, canal, fuso, agoraD);
        return null; // não era resposta: segue a conversa normal
      }
      if (r.tipo === 'nao-sei') { esperando.set(uid, { ...esp, tipo: 'fim-1h', expiraEm: agora() + JANELA_MS }); return { handled: true, text: PERGUNTA_1H, pergunta: true }; }
      if (r.tipo === 'invalido') return reperguntar(`Não consegui usar esse horário (o término tem de ser depois do início, ${dois(ini.h)}:${dois(ini.m)}). ${PERGUNTA_FIM}`);
      const fim = r.tipo === 'fim' ? r.fim : { h: Math.floor(((ini.h * 60 + ini.m + r.min) % 1440) / 60), m: (ini.h * 60 + ini.m + r.min) % 60 };
      return completarEvento(uid, { ...esp.dados, hora: { ini, fim } }, canal, fuso, agoraD);
    }
    if (esp.tipo === 'quando') { // a resposta ao "qual é o dia e o horário?"
      if (ehPedidoNovo(norm)) return null; // outro comando com outro assunto: a pergunta cai e o pedido segue
      const resposta = String(text).trim();
      let w = resposta.length <= 80 ? parseWhen(resposta, agoraD) : null;
      if (esp.dia && resposta.length <= 80 && !w?.hasDay) { // o dia já foi dito no pedido ("reunião dia 12"): a resposta "às 14h" é a hora daquele dia
        const dmy = esp.dia.split('-').reverse().join('/');
        w = [`${dmy} às ${resposta.replace(/^(?:às|as|ás)\s+/i, '')}`, `${dmy} ${resposta}`].map((t) => parseWhen(t, agoraD)).find((x) => x?.ok && x.hasTime && !x.text) ?? null;
      }
      return w?.ok && w.at instanceof Date ? proporEventos(uid, [{ titulo: esp.titulo, inicio: w.at, ...(w.repeat ? { repete: w.repeat } : {}) }], canal, fuso) : null;
    }
    const lido = extrairEvento(text, agoraD, fuso);
    if (esp.tipo === 'texto') {
      if (!lido.data && !lido.hora) return null; // não era o anúncio: segue a conversa
      return completarEvento(uid, lido, canal, fuso, agoraD);
    }
    // resposta ao que faltava: junta com o que já se tinha
    const d = esp.dados;
    let titulo = d.titulo;
    if (!titulo) titulo = lido.titulo ?? (!lido.data && !lido.hora && String(text).trim().length <= 120 ? limparTitulo(tiraEnfeite(semUrl(text))) : null);
    const novo = { titulo: titulo || null, data: lido.data ?? (d.data && !d.data.passada ? d.data : null), hora: lido.hora ?? d.hora, local: d.local ?? lido.local };
    if (novo.titulo === d.titulo && novo.data === d.data && novo.hora === d.hora && !lido.data && !lido.hora) return null; // nada novo: não era resposta
    return completarEvento(uid, novo, canal, fuso, agoraD);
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
    if (!pedido || pedido.tipo === 'agenda-sem-horario') {
      // Pedido de evento com o texto do anúncio (ou à espera dele): "adiciona esse evento no meu calendário" + o post colado.
      const colado = tratarEventoColado(uid, String(text ?? ''), canal, fuso, now, norm);
      if (colado) return colado;
    }
    if (!pedido) return { handled: false };
    const escopos = escoposDeEscrita();
    if (pedido.tipo === 'agenda' || pedido.tipo === 'agenda-sem-horario') {
      if (!temEscopoDeEscrita(escopos, 'agenda')) return { handled: false, nota: TEXTO_SEM_LIBERACAO };
      if (pedido.aviso) return { handled: true, text: pedido.aviso };
      if (pedido.tipo === 'agenda-sem-horario' && pedido.titulo) {
        esperando.set(uid, { tipo: 'quando', titulo: pedido.titulo, ...(pedido.dia ? { dia: chaveDoDia(pedido.dia, fuso) } : {}), canal: String(canal), expiraEm: agora() + JANELA_MS });
        if (pedido.dia) return { handled: true, text: `Que horas é "${pedido.titulo}", dia ${chaveDoDia(pedido.dia, fuso).split('-').reverse().join('/')}?`, pergunta: true };
        return { handled: true, text: `Para colocar "${pedido.titulo}" na agenda do Google preciso do dia e do horário. Qual é?`, pergunta: true };
      }
      if (pedido.tipo === 'agenda-sem-horario' || !pedido.itens.length) return { handled: true, text: 'Para colocar na agenda do Google preciso do dia e do horário (ex.: "coloca na agenda amanhã às 18h reunião").' };
      return proporEventos(uid, pedido.itens, canal, fuso);
    }
    if (!temEscopoDeEscrita(escopos, 'tarefas')) return { handled: true, text: TEXTO_SEM_ESCOPO };
    if (pedido.tipo === 'tarefa' || pedido.tipo === 'tarefas') {
      const itens = (pedido.itens ?? [pedido]).map(({ titulo, prazo }) => ({
        toolId: 'google.tarefas.criar', params: { titulo, lista: '@default', ...(prazo ? { prazo } : {}) },
        linha: `**${titulo}**${prazo ? ` — prazo ${prazo.split('-').reverse().join('/')}` : ' — sem prazo'}, lista principal`,
        feito: `criei a tarefa "${titulo}"`, naoFeito: `criei a tarefa "${titulo}"`,
      }));
      return propor(uid, itens, itens.length > 1 ? `Vou criar ${itens.length} tarefas no Google:` : 'Vou criar esta tarefa no Google:', canal);
    }
    const achada = await procurarTarefa({ autenticador: deps.autenticador, titulo: pedido.titulo, fetchImpl: deps.fetchImpl, hosts: deps.hosts });
    if (!achada.ok) return { handled: true, text: `Não consegui ler as tarefas do Google: ${textoDaFalha(achada.motivo)}.` };
    if (!achada.tarefa) return { handled: true, text: achada.varias ? `Achei mais de uma tarefa pendente com "${pedido.titulo}"; diga o nome completo.` : `Não achei tarefa pendente com "${pedido.titulo}" no Google.` };
    const t = achada.tarefa;
    return propor(uid, [{ toolId: 'google.tarefas.concluir', params: { tarefaId: t.id, titulo: t.titulo, lista: '@default' }, linha: `**${t.titulo}** (lista principal) → concluída`, feito: `concluí a tarefa "${t.titulo}"`, naoFeito: `concluí a tarefa "${t.titulo}"` }], 'Vou marcar como concluída esta tarefa do Google:', canal);
  }

  return { rotear, pendente: (userId) => pendentes.has(String(userId)) || esperando.has(String(userId)), descartar: (userId) => { esperando.delete(String(userId)); descartar(userId); } };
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
