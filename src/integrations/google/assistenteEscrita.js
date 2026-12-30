// FASE 4: os pedidos de ESCRITA no Google por conversa (só o dono; YUI_GOOGLE_ESCRITA=ativo, padrão off). Reconhecimento POR CÓDIGO, sem IA:
//   "coloca na agenda ... às 18h", "marca na agenda ...", "cria um evento ...", "adiciona uma tarefa no Google ...", "conclui a tarefa ...".
// Vários compromissos na mesma frase ("... às 18h e pelas 22h ...") usam o MESMO interpretador dos lembretes (parseReminderRequest/parseConjuncao).
//
// Fluxo: proposta -> UMA autorização vinculada por item (fachada.pedirAutorizacao -> approvalManager: versão da ferramenta, hash dos parâmetros, uso único,
// TTL 10 min) -> a mensagem lista TODOS os itens finais (título, data e hora no fuso do dono, duração, agenda) e pede "sim" (lote) -> no "sim", cada item é
// aprovado e EXECUTADO PELA FACHADA (consume confere tudo de novo) -> o executor relê pela API -> só então "feito" com o link.
// Um pedido novo substitui a proposta pendente (os tickets antigos são recusados): mudou qualquer campo = nova confirmação.
//
// ALTERAR (YUI_GOOGLE_ALTERAR=ativo, também por código e só com a escrita ligada): "muda o evento X para 15h" (mantém a duração), "cancela o evento X" e "apaga a tarefa X".
// Acha pelo título (sem caixa, acento nem [etiqueta]); vários = lista numerada; remarcar pede "sim", cancelar e apagar pedem "sim CÓDIGO"; série que se repete nunca é mexida.
//
// ORGANIZAR A SEMANA (YUI_GOOGLE_SEMANA=ativo): "organiza minha semana" lê a agenda e as tarefas abertas, propõe um horário para cada (semana.js, puro) e só
// marca depois do "sim" (todos ou "só 1 e 3"). Só na conversa particular.
//
// Com a chave off: `routeEscritaGoogle` devolve { handled: false } sem olhar o texto (o comportamento de hoje fica igual).
// Escrita ativa mas sem o escopo (ou o Google desligado): um pedido de AGENDA segue para os lembretes da Yui como hoje, com a `nota` de que a agenda do
// Google ainda não está liberada; um pedido de TAREFA responde que é preciso reconectar a conta pelo painel.
import { parseReminderRequest } from '../../reminders/assistant.js';
import { normChars, parseWhen, describeRepeat } from '../../reminders/when.js';
import { lerPedidoDeAgenda, separarFaixa } from './pedidoDeAgenda.js';
import { lerPedidoDeTarefa, tirarSobrasDoTitulo } from './pedidoDeTarefa.js';
import { escritaLigada, alterarLigado, semanaLigada, googleLigado, fusoDoGoogle } from './config.js';
import { listarEventos } from './agenda.js';
import { listarTarefas } from './tarefas.js';
import { formatarDia, formatarHora } from './fuso.js';
import { temEscopoDeEscrita } from './endpoints.js';
import { DURACAO_PADRAO_MIN, AGENDA_PADRAO, LISTA_PADRAO, TEXTO_SEM_ESCOPO, executorDoGoogle, procurarTarefa, procurarTarefas, procurarEventos, regraDeRepeticao } from './escrita.js';
import { dataEHoraNoFuso, rotuloDoFuso, chaveDoDia, FUSO_PADRAO, partesNoFuso, instanteNoFuso, inicioDoDia, diasNoMes, somarDias } from '../../core/fuso.js';
import { randomInt } from 'node:crypto';
import { semCodigoLigado } from '../../core/orquestracao/semCodigo.js';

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

// ── ALTERAR e CANCELAR evento, APAGAR tarefa (YUI_GOOGLE_ALTERAR=ativo, padrão off; só com YUI_GOOGLE_ESCRITA=ativo também) ──
// Reconhecido POR CÓDIGO (sem IA), só do dono. Achar o alvo: pelo título (sem caixa, acento nem etiqueta [..]; basta um pedaço), no dia dito ou nos próximos 30 dias
// (tarefa: pendentes da lista principal). Um só = proposta; vários = lista numerada ("responda o número"); nenhum = diz que não achou. Remarcar pede "sim";
// cancelar e apagar pedem "sim CÓDIGO". Série que se repete nunca é mexida. Depois de agir, a Yui relê no Google e só então diz "Feito".
const ALFABETO_DO_CODIGO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sem 0/O, 1/I/L (o mesmo do "sim CÓDIGO" do Desktop)
const novoCodigo = () => Array.from({ length: 4 }, () => ALFABETO_DO_CODIGO[randomInt(ALFABETO_DO_CODIGO.length)]).join('');
const SIM_CODIGO_RE = /^(?:sim|confirmo|confirma)[\s,:-]+([a-z0-9]{4})[\s.!]*$/;
const NUMERO_RE = /^(?:(?:o|a)\s+)?(?:(?:numero|n)\s*)?(\d{1,2})[\s.!]*$/;
const JANELA_BUSCA_DIAS = 30;
const MAX_NA_LISTA = 8;

const VERBO_MUDAR = '(?:muda|mude|mudar|altera|altere|alterar|remarca|remarque|remarcar|reagenda|reagende|reagendar|adia|adie|adiar|antecipa|antecipe|antecipar|move|mova|mover|transfere|transfira|transferir)';
const VERBO_MUDAR_EVENTO = '(?:muda|mude|mudar|altera|altere|alterar|remarca|remarque|remarcar|reagenda|reagende|reagendar|adia|adie|adiar|antecipa|antecipe|antecipar|move|mova|mover|transfere|transfira|transferir|passa|passe|passar)';
const VERBO_APAGAR = '(?:cancela|cancele|cancelar|apaga|apague|apagar|exclui|exclua|excluir|remove|remova|remover|deleta|delete|deletar|desmarca|desmarque|desmarcar|tira|tire|tirar)';
const RE_ALTERAR = {
  remarcar: new RegExp(`^${POLITE}${VERBO_MUDAR_EVENTO}\\s+(?:o\\s+|um\\s+)?(?:evento|compromisso)\\b[:,]?\\s*(.*)$`),
  remarcarLivre: new RegExp(`^${POLITE}${VERBO_MUDAR}\\s+(?:o\\s+|a\\s+)?(.+)$`),
  cancelarEvento: new RegExp(`^${POLITE}${VERBO_APAGAR}\\s+(?:o\\s+|um\\s+)?(?:evento|compromisso)\\b[:,]?\\s*(.*)$`),
  apagarTarefa: new RegExp(`^${POLITE}${VERBO_APAGAR}\\s+(?:a\\s+|uma\\s+)?tarefa\\b[:,]?\\s*(.*)$`),
};
// o que parece "muda X para 15h" mas é de outro assunto
const OBJETO_DE_OUTRO_ASSUNTO = /^(?:(?:o|a|os|as)\s+)?(?:lembretes?|alarmes?|avisos?|despertador|timer|tarefas?|listas?|musicas?|volume|voz|idioma|modo|nome|apelido|persona|senha|canal|servidor|config\w*|chave|tema|foto|imagem|video|audio|arquivos?|pasta|texto|resposta|prompt|radio|som|brilho|data|hora|horario)\b/;
const TAREFA_DE_OUTRO_ASSUNTO = /^(?:(?:agendada|automatica|recorrente|de fundo)\b|(?:no|do|na|da)\s+(?:windows|agendador|pc|computador|notebook|servidor|sistema|yui)\b|#?\d+\s*[.!?]*$)/;
const COMECO_RE = /\b(?:comecar|comecando|comeca|iniciar|iniciando|inicia|ficar|fique|ser|seja)\b/g;
const SEM_DESTINO = 'Para quando devo mudar? Diga o dia e/ou o horário (ex.: "muda o evento X para 15h" ou "remarca o evento X para sexta às 10h").';
// "... de amanhã", "... da sexta", "... dia 15", "... 15/12" no fim do título: o dia em que o evento está
const DIA_NO_FIM_RE = /\s+(?:(?:de|do|da|para|pra|no|na|em)\s+)?(hoje|amanha|depois de amanha|(?:segunda|terca|quarta|quinta|sexta|sabado|domingo)(?:\s*-?\s*feira)?(?:\s+(?:que vem|proxima|passada))?|dia\s+\d{1,2}(?:\s+de\s+[a-z]+)?|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)[\s.!?]*$/;
const SOBRA_DO_TITULO = /\s+(?:(?:da|na|no|do|em)\s+(?:minha\s+)?(?:agenda|calendario)(?:\s+do\s+google)?|do\s+google)[\s.!?]*$/;

/** O dia ("amanhã", "sexta", "dia 15", "15/12") em AAAA-MM-DD no fuso do dono; { erro: 'passado' } se já passou; null se não for um dia. */
function lerDia(fragmento, now, fuso) {
  const w = parseWhen(`${fragmento} as 23:59`, now, { fuso });
  if (!w.ok) return w.reason === 'passado' ? { erro: 'passado' } : null;
  return w.hasDay && !w.repeat ? { dia: chaveDoDia(w.at, fuso) } : null;
}

/** O destino do "para ...": só o horário ("15h"), o dia e o horário ("sexta às 10h") ou só o dia ("amanhã"). null = não é um destino. */
function lerDestino(tail, now, fuso) {
  const t = tail.replace(COMECO_RE, ' ').replace(/\s+/g, ' ').replace(/^[\s,.:;!?-]+|[\s,.:;!?-]+$/g, '');
  if (!t) return null;
  let w = parseWhen(t, now, { fuso });
  let semHora = false;
  if (!w.ok && w.reason === 'sem-horario' && /\bhoje\b/.test(t)) { w = parseWhen(`${t} as 23:59`, now, { fuso }); semHora = true; }
  if (!w.ok) return w.reason === 'passado' ? { erro: 'passado' } : null;
  if (w.repeat || !/^[\s,.;:!?-]*(?:e|o|a|as|pelas)?[\s,.;:!?-]*$/.test(normChars(w.text))) return null;
  const p = partesNoFuso(w.at, fuso);
  const dia = w.hasDay ? chaveDoDia(w.at, fuso) : null;
  const hora = w.hasTime && !semHora ? { h: p.hora, m: p.minuto } : null;
  return dia || hora ? { dia, hora } : null;
}

/** "Revisão da Yui de amanhã" -> { titulo: "Revisão da Yui", dia: "2026-11-29", tituloInteiro } (sem dia dito: dia null). */
function separarTituloEDia(texto, now, fuso) {
  const o = String(texto ?? '').replace(/^["“'‘]+|["”'’]+$/g, '').trim();
  const n = normChars(o);
  const sobra = SOBRA_DO_TITULO.exec(n);
  const semSobra = sobra ? o.slice(0, sobra.index).trim() : o;
  const m = DIA_NO_FIM_RE.exec(normChars(semSobra));
  const limpo = (t) => t.replace(/^(?:o|a|um|uma)\s+/i, '').replace(/[\s,;:.!?-]+$/, '').replace(/^["“'‘]+|["”'’]+$/g, '').trim().slice(0, 300);
  if (m) {
    const d = lerDia(m[1], now, fuso);
    if (d?.erro) return { erro: d.erro };
    const titulo = limpo(semSobra.slice(0, m.index));
    if (d?.dia && titulo) return { titulo, dia: d.dia, tituloInteiro: limpo(semSobra) };
  }
  return { titulo: limpo(semSobra), dia: null };
}

/**
 * Reconhece "muda o evento X para 15h", "cancela o evento X (de amanhã)", "apaga a tarefa X". Pura (sem rede). null = não é.
 * @returns {null
 *   | { tipo: 'remarcar', titulo: string, dia: string|null, destino: { dia: string|null, hora: { h: number, m: number }|null }, livre: boolean }
 *   | { tipo: 'cancelar-evento', titulo: string, dia: string|null }
 *   | { tipo: 'apagar-tarefa', titulo: string }
 *   | { tipo: 'aviso', texto: string }}
 */
export function reconhecerAlteracao(texto, now = new Date(), fuso = FUSO_PADRAO) {
  const original = limparCabeca(texto).replace(/[()]/g, ' ');
  const head = normChars(original).trim();
  if (!head) return null;
  const corpo = (m) => original.slice(head.length - m[1].length).trim();
  let m;
  if ((m = RE_ALTERAR.apagarTarefa.exec(head))) {
    const titulo = corpo(m).replace(/^["“'‘]+|["”'’]+$/g, '').replace(/\s+(?:(?:da|das|na|nas|do|dos)\s+(?:minhas?\s+)?(?:lista\s+de\s+)?tarefas?|do\s+google|da\s+lista)[\s.!?]*$/i, '').replace(/[\s,;:.!?-]+$/, '').trim().slice(0, 300);
    if (!titulo || TAREFA_DE_OUTRO_ASSUNTO.test(normChars(titulo))) return null;
    return { tipo: 'apagar-tarefa', titulo };
  }
  if ((m = RE_ALTERAR.cancelarEvento.exec(head))) {
    const r = separarTituloEDia(corpo(m), now, fuso);
    if (r.erro) return { tipo: 'aviso', texto: 'Essa data já passou; só mexo em eventos de hoje em diante.' };
    return r.titulo ? { tipo: 'cancelar-evento', titulo: r.titulo, dia: r.dia, ...(r.tituloInteiro ? { tituloInteiro: r.tituloInteiro } : {}) } : { tipo: 'aviso', texto: 'Qual evento devo cancelar? Diga o título (ex.: "cancela o evento Revisão da Yui").' };
  }
  let livre = false;
  m = RE_ALTERAR.remarcar.exec(head);
  if (!m && (m = RE_ALTERAR.remarcarLivre.exec(head))) {
    // sem a palavra "evento": só com um horário dito ("... para começar às 15h") e se o assunto não for outra coisa
    const resto = normChars(corpo(m));
    if (OBJETO_DE_OUTRO_ASSUNTO.test(resto) || !/\bpara\b|\bpra\b/.test(resto) || !/\d\s*h\b|\d:\d\d|\bas\s+\d|\d\s*horas?\b/.test(resto)) return null;
    livre = true;
  }
  if (!m) return null;
  const rest = corpo(m);
  const nr = normChars(rest);
  const paras = [...nr.matchAll(/\b(?:para|pra|pro)\b/g)];
  for (const p of paras.reverse()) {
    const destino = lerDestino(nr.slice(p.index + p[0].length), now, fuso);
    if (!destino) continue;
    if (destino.erro) return { tipo: 'aviso', texto: 'Esse horário já passou; escolha um horário de agora em diante.' };
    const r = separarTituloEDia(rest.slice(0, p.index), now, fuso);
    if (r.erro) return { tipo: 'aviso', texto: 'Essa data já passou; só mexo em eventos de hoje em diante.' };
    if (!r.titulo) return livre ? null : { tipo: 'aviso', texto: 'Qual evento devo mudar? Diga o título (ex.: "muda o evento Revisão da Yui para 15h").' };
    return { tipo: 'remarcar', titulo: r.titulo, dia: r.dia, destino, livre, ...(r.tituloInteiro ? { tituloInteiro: r.tituloInteiro } : {}) };
  }
  return livre ? null : { tipo: 'aviso', texto: SEM_DESTINO };
}

/** A frase é um pedido de alterar/cancelar evento ou apagar tarefa? Só leitura do texto (a Fase D usa para não tomar o pedido). */
export function ehPedidoDeAlteracao(texto, now = new Date()) {
  return reconhecerAlteracao(texto, now) !== null;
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
  recorrente: 'o evento se repete (é uma série) e eu não mexo em série; mude pelo Google Agenda',
  'dia-inteiro': 'o evento é de dia inteiro, sem horário para remarcar; mude pelo Google Agenda',
});
const textoDaFalha = (motivo) => FALHAS[motivo] ?? 'deu um erro ao falar com o Google';

// ── organizar a semana ──
const TEXTO_SEMANA_SO_PRIVADO = 'Isso eu só faço na conversa particular. Me chama na DM.';
const TEXTO_SEMANA_SEM_ESCOPO = 'A agenda do Google ainda não está liberada para eu escrever: é preciso reconectar a conta pelo painel.';
const TEXTO_SEMANA_CHEIA = 'Sua agenda tem compromissos demais nesse período para eu planejar com segurança. Peça um dia só, como “organiza minha quinta”.';
const TEXTO_SEMANA_INCERTA = 'Não sei se todos os horários foram marcados. Confira na agenda antes de pedir de novo.';
// a ligação do bot com o cérebro espera 30 s, e um item pode levar 20 s (criar e conferir, 10 s cada): depois deste tempo nenhum começa. O pedido novo não repete o que já está na agenda
const PRAZO_DO_LOTE_MS = 8_000;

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
  const escolhendo = new Map(); // userId -> { alt, candidatos, canal, expiraEm }: a lista numerada de "qual deles?" (alterar/cancelar/apagar)
  const gerarCodigo = deps.gerarCodigo ?? novoCodigo;
  /** Cancelar e apagar confirmam com "sim CÓDIGO"; com YUI_SEM_CODIGO, com um "sim" (a Yui acha o item pelo título, então ainda mostra qual é). */
  const comCodigo = (verbo) => (semCodigoLigado(env) ? {} : { codigo: gerarCodigo(), verbo });

  const sessao = (userId) => `google-escrita:${userId}`;
  const descartar = (userId) => { pendentes.delete(userId); try { deps.aprovacoes.cancelPending?.(sessao(userId)); } catch { /* */ } };

  function escoposDeEscrita() {
    if (!googleLigado(env) || !deps.autenticador) return null;
    let est = null;
    try { est = deps.autenticador.estado?.() ?? null; } catch { est = null; }
    if (!est || est.arquivo !== 'ok') return null;
    return est.escopos ?? null;
  }

  const recusar = (userId, tickets, canal) => { for (const a of tickets) try { deps.aprovacoes.decide(a.ticketId, { approve: false, approverId: userId, approverRole: 'OWNER', approverOrigin: origemDoCanal(canal) }); } catch { /* */ } };

  /**
   * `codigo`: a confirmação exige "sim CÓDIGO" (cancelar e apagar); `verbo`: o que a pergunta diz ("cancelar", "apagar").
   * Organizar a semana: `rodape` entre a lista e a pergunta; `escolher` aceita "só 1 e 3"; `resumido` encurta a resposta do "sim".
   */
  function propor(userId, itens, cabecalho, canal, { codigo = null, verbo = null, rodape = '', escolher = false, resumido = false } = {}) {
    descartar(userId);
    escolhendo.delete(userId);
    const ctx = deps.contexto(userId);
    const abertos = [];
    for (const it of itens) {
      const r = deps.fachada.pedirAutorizacao(ctx, { toolId: it.toolId, params: it.params, resumo: it.linha.slice(0, 300), previa: it.linha, sessionId: sessao(userId) });
      if (!r.ok) { recusar(userId, abertos, canal); return { handled: true, text: `Não posso fazer isso agora (${r.motivo}).` }; }
      abertos.push({ ...it, ticketId: r.ticket.id, expiraEm: r.ticket.expiresAt });
    }
    pendentes.set(userId, { itens: abertos, canal: String(canal ?? 'desconhecido'), expiraEm: Math.min(...abertos.map((a) => a.expiraEm)), ...(codigo ? { codigo, verbo, tentativas: 0 } : {}), ...(escolher ? { escolher } : {}), ...(resumido ? { resumido } : {}) });
    const lista = abertos.map((a, i) => (abertos.length > 1 ? `${i + 1}. ${a.linha}` : a.linha)).join('\n');
    let pergunta = abertos.length > 1 ? `Confirma os ${abertos.length}? Responda **sim** para fazer todos ou **não** para cancelar (vale por 10 minutos).` : 'Confirma? Responda **sim** para fazer ou **não** para cancelar (vale por 10 minutos).';
    if (escolher && abertos.length > 1) pergunta = `Confirma os ${abertos.length}? Responda **sim** para marcar todos, **${abertos.length > 2 ? 'só 1 e 3' : 'só a 1'}** para escolher, ou **não** para cancelar (vale por 10 minutos).`;
    if (codigo) pergunta = `Para ${verbo}, responda: sim ${codigo} (vale por 10 minutos, uma vez só; sem o código não vale). Para desistir, responda não.`;
    return { handled: true, text: `${cabecalho}\n${lista}\n${rodape ? `\n${rodape}\n` : ''}${pergunta}`, proposta: abertos.map((a) => ({ toolId: a.toolId, params: a.params })) };
  }

  async function confirmar(userId, p) {
    pendentes.delete(userId);
    if (!p.resumido) return executarLote(userId, p);
    // depois do "sim" o erro não pode virar conversa comum, que não sabe o que foi marcado
    try { return await executarLote(userId, p); } catch { return { handled: true, text: TEXTO_SEMANA_INCERTA }; }
  }

  async function executarLote(userId, p) {
    const ctx = deps.contexto(userId);
    const linhas = [];
    const marcados = []; // só no resumido
    const comeco = agora();
    for (const [i, it] of p.itens.entries()) {
      if (p.resumido && agora() - comeco >= (deps.prazoDoLoteMs ?? PRAZO_DO_LOTE_MS)) {
        const faltam = p.itens.slice(i);
        recusar(userId, faltam, p.canal);
        linhas.push(`Não deu tempo de marcar: ${faltam.map((f) => f.params.titulo).join(', ')}. Peça de novo que eu continuo.`);
        break;
      }
      try {
        deps.aprovacoes.decide(it.ticketId, { approve: true, approverId: userId, approverRole: 'OWNER', approverOrigin: origemDoCanal(p.canal) });
      } catch {
        linhas.push(`Não fiz "${it.params.titulo}": a confirmação expirou ou já foi usada. Peça de novo.`);
        continue;
      }
      const out = await deps.fachada.conduzir(ctx, { ponto: 'google.escrita', intencao: { id: it.toolId, fonte: 'rule' }, params: it.params, aprovacaoId: it.ticketId, idempotencyKey: `google-escrita:${it.ticketId}` }, { modo: 'ativo' });
      const r = out?.resultado;
      if (out?.executou && r?.ok === true && r.verificado === true) {
        if (p.resumido) marcados.push(`- ${it.curto}`);
        else linhas.push(`Feito: ${it.feito}${r.link ? ` — ${r.link}` : ''}`);
      }
      else if (r?.motivo === 'criado-nao-conferido') linhas.push(`Criei, mas não consegui conferir: ${it.feito.replace(/^criei /, '')}. Olhe na agenda; se pedir de novo, não crio outro.`);
      else linhas.push(`Não ${it.naoFeito}: ${r?.motivo ? textoDaFalha(r.motivo) : out?.autorizacao && out.autorizacao !== 'consumida' ? out.autorizacao : 'a execução foi recusada'}.`);
    }
    if (marcados.length) linhas.unshift(`Pronto, marquei ${marcados.length} na sua agenda:`, ...marcados);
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

  // ── alterar e cancelar evento, apagar tarefa ──
  const dmy = (aaaammdd) => String(aaaammdd).split('-').reverse().join('/');
  /** "sábado, 28 de novembro de 2026 às 14:00–16:00" (o fim só com a hora, se for no mesmo dia). */
  function faixaTxt(inicio, fim, fuso) {
    const quando = quandoNoFuso(inicio, fuso);
    if (!fim) return quando;
    return `${quando}–${chaveDoDia(inicio, fuso) === chaveDoDia(fim, fuso) ? dataEHoraNoFuso(fim, fuso).time : quandoNoFuso(fim, fuso)}`;
  }
  /** O início e o fim do dia (AAAA-MM-DD) no fuso do dono, ou de agora a 30 dias. */
  function janelaDeBusca(dia, now, fuso) {
    if (dia) {
      const [a, m, d] = dia.split('-').map(Number);
      const prox = somarDias({ ano: a, mes: m, dia: d }, 1);
      return [instanteNoFuso(a, m, d, 0, 0, fuso), instanteNoFuso(prox.ano, prox.mes, prox.dia, 0, 0, fuso)];
    }
    return [now, new Date(now.getTime() + JANELA_BUSCA_DIAS * 86_400_000)];
  }

  /** Acha o alvo e, com UM só, abre a proposta; com vários, a lista numerada; com nenhum, diz que não achou. null = deixa a conversa seguir (pedido "livre" sem alvo). */
  async function tratarAlteracao(uid, alt, canal, fuso, now) {
    if (alt.tipo === 'aviso') return { handled: true, text: alt.texto };
    const precisa = alt.tipo === 'apagar-tarefa' ? 'tarefas' : 'agenda';
    if (!temEscopoDeEscrita(escoposDeEscrita(), precisa)) return alt.livre ? null : { handled: true, text: TEXTO_SEM_ESCOPO };
    descartar(uid); esperando.delete(uid); escolhendo.delete(uid); // pedido novo: o anterior cai
    const falhou = (motivo) => (alt.livre ? null : { handled: true, text: `Não consegui ler ${precisa === 'tarefas' ? 'as tarefas' : 'a agenda'} do Google: ${textoDaFalha(motivo)}.` });
    let candidatos = [];
    let naoAchei;
    if (alt.tipo === 'apagar-tarefa') {
      const r = await procurarTarefas({ autenticador: deps.autenticador, titulo: alt.titulo, fetchImpl: deps.fetchImpl, hosts: deps.hosts });
      if (!r.ok) return falhou(r.motivo);
      candidatos = r.tarefas;
      naoAchei = `Não achei tarefa pendente com "${alt.titulo}" no Google.`;
    } else {
      const tentativas = [{ titulo: alt.titulo, dia: alt.dia }];
      if (alt.dia && alt.tituloInteiro) tentativas.push({ titulo: alt.tituloInteiro, dia: null }); // "Aula de sexta" pode ser o título inteiro
      const ultima = tentativas[0]; // a leitura do pedido (com o dia dito) é a que a resposta "não achei" cita
      for (const t of tentativas) {
        const [de, ate] = janelaDeBusca(t.dia, now, fuso);
        const r = await procurarEventos({ autenticador: deps.autenticador, titulo: t.titulo, de, ate, fetchImpl: deps.fetchImpl, hosts: deps.hosts });
        if (!r.ok) return falhou(r.motivo);
        if (r.eventos.length) { candidatos = r.eventos; break; }
      }
      naoAchei = `Não achei evento com "${ultima.titulo}" ${ultima.dia ? `no dia ${dmy(ultima.dia)}` : `nos próximos ${JANELA_BUSCA_DIAS} dias`} na sua agenda do Google.`;
    }
    if (!candidatos.length) return alt.livre ? null : { handled: true, text: naoAchei };
    if (candidatos.length === 1) return proporAlteracao(uid, alt, candidatos[0], canal, fuso, now);
    const oQue = alt.tipo === 'apagar-tarefa' ? 'tarefas pendentes' : 'eventos';
    if (candidatos.length > MAX_NA_LISTA) return { handled: true, text: `Achei ${candidatos.length} ${oQue} com "${alt.titulo}"; diga mais do nome${alt.tipo === 'apagar-tarefa' ? '' : ' ou o dia'} para eu achar só um.` };
    escolhendo.set(uid, { alt, candidatos, canal: String(canal), expiraEm: agora() + JANELA_MS });
    const linhas = candidatos.map((c, i) => `${i + 1}. **${c.titulo}** — ${alt.tipo === 'apagar-tarefa' ? (c.vence ? `prazo ${dmy(c.vence)}` : 'sem prazo') : c.inicio ? `${quandoNoFuso(new Date(c.inicio), fuso)}${c.recorrente ? ' (repete)' : ''}` : `dia inteiro, ${dmy(c.dia)}${c.recorrente ? ' (repete)' : ''}`}`);
    return { handled: true, text: `Achei ${candidatos.length} ${oQue} com "${alt.titulo}". Qual ${alt.tipo === 'apagar-tarefa' ? 'delas' : 'deles'}? Responda o número (ou não para desistir):\n${linhas.join('\n')}`, pergunta: true };
  }

  /** Com o alvo escolhido, monta a proposta: remarcar (antes -> depois, confirma com "sim"), cancelar e apagar (confirmam com "sim CÓDIGO"). */
  function proporAlteracao(uid, alt, c, canal, fuso, now) {
    const rotuloFuso = rotuloDoFuso(fuso);
    if (alt.tipo === 'apagar-tarefa') {
      const item = {
        toolId: 'google.tarefas.apagar', params: { tarefaId: c.id, titulo: c.titulo, lista: LISTA_PADRAO },
        linha: `**${c.titulo}** (lista principal)${c.vence ? `, prazo ${dmy(c.vence)}` : ''}`,
        feito: `apaguei a tarefa "${c.titulo}"`, naoFeito: `apaguei a tarefa "${c.titulo}"`,
      };
      return propor(uid, [item], 'Vou apagar esta tarefa do Google (ela some da lista):', canal, comCodigo('apagar'));
    }
    if (c.recorrente) return { handled: true, text: `"${c.titulo}" se repete (é uma série) e eu não mexo em série por aqui. Para mudar ou cancelar, use o Google Agenda.` };
    const inicio = c.inicio ? new Date(c.inicio) : null;
    const fim = c.fim ? new Date(c.fim) : null;
    if (alt.tipo === 'cancelar-evento') {
      const quando = inicio ? `${faixaTxt(inicio, fim, fuso)} (${rotuloFuso})` : `dia inteiro, ${dmy(c.dia)}`;
      const item = {
        toolId: 'google.agenda.cancelar', params: { eventoId: c.id, agenda: AGENDA_PADRAO, titulo: c.titulo, inicio: String(c.inicio ?? c.dia).slice(0, 40) },
        linha: `**${c.titulo}** — ${quando}, agenda principal`,
        feito: `cancelei "${c.titulo}" (${inicio ? quandoNoFuso(inicio, fuso) : dmy(c.dia)})`, naoFeito: `cancelei "${c.titulo}"`,
      };
      return propor(uid, [item], 'Vou cancelar este evento da sua agenda do Google:', canal, comCodigo('cancelar'));
    }
    // remarcar: mantém a duração
    if (!inicio) return { handled: true, text: `"${c.titulo}" é um evento de dia inteiro, sem horário para remarcar. Para mudar, use o Google Agenda.` };
    const duracaoMin = fim && fim > inicio ? Math.round((fim.getTime() - inicio.getTime()) / 60_000) : DURACAO_PADRAO_MIN;
    const fimAntes = new Date(inicio.getTime() + duracaoMin * 60_000);
    const pa = partesNoFuso(inicio, fuso);
    const [ano, mes, dia] = alt.destino.dia ? alt.destino.dia.split('-').map(Number) : [pa.ano, pa.mes, pa.dia];
    const novo = instanteNoFuso(ano, mes, dia, alt.destino.hora?.h ?? pa.hora, alt.destino.hora?.m ?? pa.minuto, fuso);
    if (novo.getTime() <= now.getTime()) return { handled: true, text: 'Esse horário já passou; escolha um horário de agora em diante. Não mexi no Google.' };
    if (novo.getTime() === inicio.getTime()) return { handled: true, text: `"${c.titulo}" já está nesse horário. Não mexi no Google.` };
    const novoFim = new Date(novo.getTime() + duracaoMin * 60_000);
    const horaDe = (d) => dataEHoraNoFuso(d, fuso).time;
    const mesmoDia = chaveDoDia(inicio, fuso) === chaveDoDia(novo, fuso) && chaveDoDia(inicio, fuso) === chaveDoDia(fimAntes, fuso) && chaveDoDia(novo, fuso) === chaveDoDia(novoFim, fuso);
    const mudanca = mesmoDia
      ? `${dataEHoraNoFuso(inicio, fuso).day}: ${horaDe(inicio)}–${horaDe(fimAntes)} → ${horaDe(novo)}–${horaDe(novoFim)}`
      : `${faixaTxt(inicio, fimAntes, fuso)} → ${faixaTxt(novo, novoFim, fuso)}`;
    const item = {
      toolId: 'google.agenda.alterar', params: { eventoId: c.id, titulo: c.titulo, inicio: novo.toISOString(), duracaoMin, agenda: AGENDA_PADRAO, fuso },
      linha: `**${c.titulo}** — ${mudanca} (${rotuloFuso}), agenda principal`,
      feito: `remarquei "${c.titulo}" para ${faixaTxt(novo, novoFim, fuso)}`, naoFeito: `remarquei "${c.titulo}"`,
    };
    return propor(uid, [item], 'Vou remarcar este evento na sua agenda do Google:', canal);
  }

  /** A mensagem seguinte a uma proposta: confirma, escolhe ou recusa. null = era outro assunto (a proposta cai). */
  async function responderPendencia(uid, p, norm, canal) {
    // A proposta vale só para a PRÓXIMA mensagem do dono e só no MESMO canal: qualquer outra coisa (ou outro canal) a descarta.
    const mesmoCanal = p.canal === String(canal);
    const vivo = agora() < p.expiraEm && mesmoCanal;
    if (p.codigo) {
      // cancelar e apagar: só "sim CÓDIGO" confirma. "sim" sozinho pede o código; código errado não faz nada (3 erros cancelam o pedido).
      const c = SIM_CODIGO_RE.exec(norm);
      if (vivo && c) {
        if (c[1].toUpperCase() === p.codigo) return confirmar(uid, p);
        p.tentativas += 1;
        if (p.tentativas >= 3) { descartar(uid); return { handled: true, text: 'Esse código não é o do pedido. Cancelei o pedido: nada foi feito no Google.' }; }
        return { handled: true, text: `Esse código não é o do pedido, então não fiz nada. Para ${p.verbo}, responda: sim ${p.codigo}` };
      }
      if (vivo && SIM_RE.test(norm)) return { handled: true, text: `Para ${p.verbo} preciso do código: responda sim ${p.codigo} (ou não para desistir).` };
      if (!vivo && c && c[1].toUpperCase() === p.codigo) { descartar(uid); return { handled: true, text: 'Esse pedido já venceu (vale por 10 minutos) e nada foi feito no Google. Peça de novo.' }; }
    } else if (vivo && SIM_RE.test(norm)) return confirmar(uid, p);
    let recusou = vivo && NAO_RE.test(norm);
    if (vivo && p.escolher) {
      const { escolhaDaLista } = await import('./semana.js');
      const e = escolhaDaLista(norm, p.itens.length);
      const n = p.itens.length;
      const opcoes = `**sim**${n > 1 ? `, **${n > 2 ? 'só 1 e 3' : 'só a 1'}**` : ''} ou **não**`;
      if (e && e.invalido !== undefined) return { handled: true, text: `Não tem o número ${e.invalido} na lista. Responda ${opcoes}.` };
      if (e?.ambiguo) return { handled: true, text: `Não sei se “${e.ambiguo}” é um número da lista ou o dia da semana, então não marquei nada. Responda com os números, ou ${opcoes}.` };
      if (e?.duvida) return { handled: true, text: `Ainda não marquei nada${e.duvida === 'mudar' ? ', e não consigo mudar um item da lista' : ''}. Responda ${opcoes}.` };
      if (e?.indices.length) {
        recusar(uid, p.itens.filter((_, i) => !e.indices.includes(i)), p.canal);
        return confirmar(uid, { ...p, itens: e.indices.map((i) => p.itens[i]) });
      }
      if (e) recusou = true;
    }
    descartar(uid);
    return recusou ? { handled: true, text: 'Tudo bem, não mexi no Google.' } : null;
  }

  /** "Organiza minha semana": lê a agenda e as tarefas abertas e propõe um horário para cada. Nada é escrito aqui. */
  async function tratarSemana(uid, pedido, canal, fuso, now, privado) {
    esperando.delete(uid); escolhendo.delete(uid); // pedido novo
    if (privado !== true) return { handled: true, text: TEXTO_SEMANA_SO_PRIVADO };
    if (!temEscopoDeEscrita(escoposDeEscrita(), 'agenda')) return { handled: true, text: TEXTO_SEMANA_SEM_ESCOPO };
    descartar(uid);
    const S = await import('./semana.js');
    const quando = now.getTime();
    const janela = S.janelaDaSemana(pedido, { agora: quando, fuso });
    // lê de hoje até pelo menos 14 dias: o que já está marcado fora da janela também não se repete
    const hoje = partesNoFuso(quando, fuso);
    const longe = somarDias(hoje, 14);
    const de = new Date(Math.min(janela.de.getTime(), inicioDoDia(hoje.ano, hoje.mes, hoje.dia, fuso).getTime()));
    const ate = new Date(Math.max(janela.ate.getTime(), inicioDoDia(longe.ano, longe.mes, longe.dia, fuso).getTime()));
    const leitura = { autenticador: deps.autenticador, env, fetchImpl: deps.fetchImpl, hosts: deps.hosts, estadoDaRota: deps.estadoDaRota };
    const [agenda, tarefas] = await Promise.all([
      listarEventos({ ...leitura, fuso, comDisponibilidade: true, paraPlanejar: true, maxEventos: 250, janela: { de, ate, dias: janela.dias, rotulo: 'a semana' } }),
      listarTarefas({ ...leitura, maxTarefas: 200 }),
    ]);
    if (!agenda.ok || !tarefas.ok) {
      const { fraseDaFalha } = await import('./google.js');
      return { handled: true, text: agenda.ok ? fraseDaFalha(tarefas.motivo, 'tarefas') : fraseDaFalha(agenda.motivo, 'agenda') };
    }
    const ultimo = agenda.eventos.at(-1);
    if (agenda.truncado && (!ultimo || (ultimo.diaInteiro ? ultimo.inicio < chaveDoDia(janela.ate, fuso) : Date.parse(ultimo.inicio) < janela.ate.getTime()))) return { handled: true, text: TEXTO_SEMANA_CHEIA };
    const plano = S.planejarSemana({ eventos: agenda.eventos, tarefas: tarefas.tarefas, janela, agora: quando, fuso, pedido });
    if (!plano.propostas.length) {
      const motivo = !tarefas.tarefas.length ? 'sem-tarefas' : plano.semVaga.length ? 'sem-vaga' : plano.paraDepois ? 'prazo-longe' : plano.jaMarcadas.length ? 'ja-na-agenda' : 'sem-tarefas';
      return { handled: true, text: S.semTarefas(plano, { janela, fuso, agora: quando, motivo }) };
    }
    const itens = plano.propostas.map((x) => {
      const inicio = `${formatarDia(x.inicio, fuso)}, ${formatarHora(x.inicio, fuso)}`;
      return {
        toolId: 'google.agenda.criar', params: { titulo: x.titulo, inicio: x.inicio.toISOString(), duracaoMin: x.duracaoMin, agenda: AGENDA_PADRAO, fuso },
        linha: S.linhaDaProposta(x, { fuso, agora: quando }), curto: `${inicio}: ${x.titulo}`,
        feito: `criei "${x.titulo}" na agenda (${quandoNoFuso(x.inicio, fuso)})`, naoFeito: `criei "${x.titulo}"`,
      };
    });
    return propor(uid, itens, S.cabecalhoDaSemana(plano, { janela, fuso, agora: quando }), canal, { rodape: S.rodapeDaSemana(plano, { fuso }), escolher: true, resumido: true });
  }

  /** O "organiza minha semana" do chat do Yui Desktop, que não passa pelo `rotear`: só a proposta da semana deste canal e o pedido novo. */
  async function rotearSemana({ text, userId, isOwner, canal = 'desconhecido', privado = false, now = new Date(agora()) }) {
    if (!semanaLigada(env) || !isOwner) return { handled: false };
    const uid = String(userId);
    const p = pendentes.get(uid);
    if (p?.escolher && p.canal === String(canal)) {
      const r = await responderPendencia(uid, p, normChars(String(text ?? '').trim()).trim(), canal);
      if (r) return r;
    }
    const { pedidoDeSemana } = await import('./semana.js');
    const s = pedidoDeSemana(text);
    return s ? tratarSemana(uid, s, canal, fusoDoGoogle(env), now, privado) : { handled: false };
  }

  /**
   * @param {{ text: string, userId: string, isOwner: boolean, now?: Date }} p
   * @returns {Promise<{ handled: boolean, text?: string, nota?: string }>}
   */
  async function rotear({ text, userId, isOwner, canal = 'desconhecido', privado = false, now = new Date(agora()) }) {
    if (!escritaLigada(env) || !isOwner) return { handled: false };
    const uid = String(userId);
    const norm = normChars(String(text ?? '').trim()).trim();
    const p = pendentes.get(uid);
    if (p) {
      const r = await responderPendencia(uid, p, norm, canal);
      if (r) return r;
    }
    if (semanaLigada(env)) {
      const { pedidoDeSemana } = await import('./semana.js');
      const s = pedidoDeSemana(text);
      if (s) return tratarSemana(uid, s, canal, fusoDoGoogle(env), now, privado);
    }
    const fuso = fusoDoGoogle(env);
    const alterar = alterarLigado(env);
    if (alterar) {
      // "qual deles?": a resposta com o número escolhe da lista; qualquer outra coisa a descarta
      const esc = escolhendo.get(uid);
      if (esc) {
        escolhendo.delete(uid);
        if (agora() < esc.expiraEm && esc.canal === String(canal)) {
          const n = NUMERO_RE.exec(norm);
          if (n) {
            const c = esc.candidatos[Number(n[1]) - 1];
            if (c) return proporAlteracao(uid, esc.alt, c, canal, fuso, now);
            escolhendo.set(uid, esc);
            return { handled: true, text: `Não tem o número ${n[1]}. Responda um número de 1 a ${esc.candidatos.length} (ou não para desistir).`, pergunta: true };
          }
          if (NAO_RE.test(norm)) return { handled: true, text: 'Tudo bem, não mexi no Google.' };
        }
      }
      const alt = reconhecerAlteracao(text, now, fuso);
      if (alt) {
        const r = await tratarAlteracao(uid, alt, canal, fuso, now);
        if (r) return r;
      }
    }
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

  return { rotear, rotearSemana, pendente: (userId) => pendentes.has(String(userId)) || esperando.has(String(userId)) || escolhendo.has(String(userId)), descartar: (userId) => { esperando.delete(String(userId)); escolhendo.delete(String(userId)); descartar(userId); } };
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
export async function routeEscritaGoogle({ text, userId, isOwner, canal, privado, now }, { env = process.env, assistente = null } = {}) {
  if (!escritaLigada(env) || !isOwner) return { handled: false };
  try {
    const a = assistente ?? (await assistenteDoProcesso(env));
    return await a.rotear({ text, userId, isOwner, canal, privado, now });
  } catch {
    return { handled: false };
  }
}

/** Ponto de uso do chat do Yui Desktop (só a semana); com a chave off devolve { handled: false } na hora. O erro depois do "sim" é tratado no lote. */
export async function routeSemanaGoogle({ text, userId, isOwner, canal, privado, now }, { env = process.env, assistente = null } = {}) {
  if (!semanaLigada(env) || !isOwner) return { handled: false };
  try {
    const a = assistente ?? (await assistenteDoProcesso(env));
    return await a.rotearSemana({ text, userId, isOwner, canal, privado, now });
  } catch {
    return { handled: false };
  }
}
