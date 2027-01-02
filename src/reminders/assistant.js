/**
 * Lembretes por conversa natural (só o dono): "me lembra amanhã às 9h de pagar a conta", "meus lembretes",
 * "cancela o lembrete 3", "adia o lembrete 2 por 30 minutos", "resumo do dia".
 *
 *   parseReminderRequest(texto, agora) -> null | { action, ... }        (null = não é pedido de lembrete)
 *   runReminderRequest({ text, store, now, report }) -> null | string     (resposta pronta)
 *   routeReminders({ text, userId }, deps) -> { handled, text?, researched? }   (ponto de entrada igual ao das listas)
 *
 * Regras: só age quando a frase COMEÇA com um verbo de lembrete ("me lembra", "me avisa", "cria um lembrete", "lembrete:").
 * Conversa comum ("você lembra do Gabriel?") nunca é capturada. Sem horário, só pergunta "quando?" se o pedido é claro
 * ("me lembra de pagar a conta"). O horário vem do interpretador por regras (when.js), sem IA.
 */
import { createReminderStore, ReminderError, cleanReminderText } from './store.js';
import { NAO_SOBRA, parseWhen, normChars, describeWhen, describeRepeat, describeAbsoluto, nextOccurrence, repeticaoPara, firmarRepeticao, marcarRepeticao } from './when.js';
import { chaveDe, tirarFim, trocarIntervalos } from './intervalo.js';
import { trechosDeDias, semanasTodas } from './diasDaSemana.js';
import { DIAS_RE } from './periodoSemDia.js';
import { ehCondicao, ehParaOutraPessoa, lerOutrasPalavras, quemLembraEOutro, semJeitoDeFalar } from './outrasPalavras.js';
import { lerAssunto, lerQuando } from './respostaCurta.js';
import { comHoraDaMesmaParte, lerCorrecaoFalada } from './correcaoFalada.js';
import { fusoDoDono, partesNoFuso, inicioDoDia, somarDias, instanteNoFuso, diasNoMes } from '../core/fuso.js';
import { avisosComAcaoLigados, ehAvisoDeLembrete, ehAvisoPessoal, guardaDaProposta } from '../core/avisos/propostaAberta.js';
import { fazSozinhaLigada, rotearFazerSozinha } from '../core/avisos/fazerSozinha.js';
import { notarAtividadeDoDono } from '../core/atividadeDoDono.js';

const MAX_HEAD = 400;

// Jeitos educados de pedir, antes do verbo: "poderia me lembrar...", "você pode me lembrar...", "dá pra me lembrar...", "queria que você me lembrasse..."
const POLITE = '(?:(?:voce\\s+)?(?:poderia|podia|pode|consegue|conseguiria|daria)\\s+|da\\s+(?:pra|para)\\s+(?:voce\\s+)?|(?:queria|quero|gostaria|preciso)\\s+que\\s+(?:voce\\s+)?|por favor[, ]*)?';

const RE = {
  add: new RegExp(`^${POLITE}(?:me )?(?:lembra|lembre|lembrar|lembrasse|lembrares|avisa|avise|avisar|avisasse)(?:-me)?\\b(.*)$`),
  addNoun: new RegExp(`^${POLITE}(?:cria|crie|criar|agenda|agende|adiciona|adicione|programa|programe|coloca|coloque|colocar|poe|ponha|faz|faca|fazer|salva|salve|salvar|anota|anote|anotar)\\s+(?:um |uma |o |a )?(?:novo |nova )?(?:lembrete(?:s)?|(?:na |nos |para a |pra )agenda|(?:nos )?lembretes)\\b[:,]?(.*)$`),
  noun: /^lembretes?\b[:,]?(.*)$/,
  list: /^(?:me )?(?:mostra|mostre|ve|ver|lista|liste|quais?(?: sao)?|manda|mande|envia|envie|cade|exibe|exiba)?\s*(?:os |todos os |meus )*lembretes?(?: (?:de |para |pra )?(hoje|amanha|pendentes|ativos|cadastrados|marcados))?\s*[?!.]*$/,
  hasAny: /^(?:eu )?(?:tenho|tem) (?:algum |algum outro )?lembrete(?:s)?(?: (?:de |para |pra )?(hoje|amanha))?\s*[?!.]*$/,
  agenda: /^(?:me )?(?:da|manda|mande|mostra|mostre|faz|faca|gera|gere|envia|envie)?\s*(?:o |um |a )?(?:resumo do dia|resumo da manha|relatorio (?:da manha|matinal|do dia)|agenda de hoje|agenda do dia|meu dia)\s*[?!.]*$/,
  agenda2: /^(?:o que|que)(?: eu)? tenho (?:pra|para) hoje\s*[?!.]*$/,
  cancelAll: /^(?:cancela|cancele|apaga|apague|remove|remova|exclui|exclua|deleta|delete|limpa|limpe|tira|tire)\s+(?:todos os |todos |tudo dos |tudo de |os )?(?:meus )?lembretes\s*[?!.]*$/,
  cancelNum: /^(?:cancela|cancele|apaga|apague|remove|remova|exclui|exclua|deleta|delete|tira|tire)\s+(?:o |a )?(?:meu )?lembrete\s*(?:numero |n[o.]? ?|#)?(\d{1,4})\s*[?!.]*$/,
  cancelText: /^(?:cancela|cancele|apaga|apague|remove|remova|exclui|exclua|deleta|delete|tira|tire)\s+(?:o |a )?(?:meu )?lembrete\s+(?:de |da |do |sobre |que )?(.+?)\s*[?!.]*$/,
  snooze: /^(?:adia|adie|empurra|empurre|posterga|postergue|remarca|remarque)\s+(?:o |a )?(?:meu )?lembrete\s*(?:numero |n[o.]? ?|#)?(\d{1,4})\s+(por |mais |em |para |pra |ate )?(.+?)\s*[?!.]*$/,
  // Recuperação de um aviso com entrega INCERTA (cérebro separado): só o dono decide.
  resend: /^(?:reenvia|reenvie|reenviar|(?:manda|mande|envia|envie) de novo)\s+(?:o |a )?(?:meu )?lembrete\s*(?:numero |n[o.]? ?|#)?(\d{1,4})\s*[?!.]*$/,
  discard: /^(?:descarta|descarte|descartar)\s+(?:o |a )?(?:aviso do |meu )?lembrete\s*(?:numero |n[o.]? ?|#)?(\d{1,4})\s*[?!.]*$/,
};

/**
 * "adia o lembrete 2 para 15h" é o RELÓGIO (15:00); "por 30 minutos", "mais 1 hora" e "para 2 horas" são duração. O "para" só vale como hora quando o que vem
 * depois não é uma duração: sem unidade ("para 15"), com minutos ("para 15h30") ou com "h/horas" a partir das 6.
 */
function quandoDoAdiamento(ligacao, quando) {
  const n = normChars(quando);
  if (/^(?:para|pra|ate)\b/.test(ligacao ?? '')) {
    const m = /^(\d{1,2})(?::\d{2}|\s*h\d{2}|(\s*h(?:oras?)?\b))?(?![\d/:]|\s*(?:m|min|minutos?|seg\w*|dias?|semanas?|mes|meses|de\s+(?!(?:hoje|amanha|manha|tarde|noite|madrugada|segunda|terca|quarta|quinta|sexta|sabado|domingo)\b)\w+)\b)/.exec(n);
    if (m && !(m[2] && Number(m[1]) < 6 && !/\b(?:manha|tarde|noite|madrugada|amanha)\b/.test(n))) return `às ${quando}`;
  }
  return /^\d|^(?:um|uma|meia|meio|dois|duas|tres)\b/.test(n) ? `em ${quando}` : quando; // "por 30 minutos" / "mais 1 hora"
}

/** Tira a ligação do começo ("de pagar", "que tenho dentista", "para ligar") e a pontuação do fim. */
function cleanBody(text) {
  let t = String(text ?? '').trim();
  t = t.replace(/^[,:;\-–—\s]+/, '').replace(/^(?:por favor[, ]*)/i, '');
  t = t.replace(/^(?:de|do|da|dos|das|que|q|para|pra|a|ao|pro)\s+/i, '').replace(/^eu\s+(?=(?:n[ãa]o\s+)?\p{L}+(?:ar|er|ir|por|pôr)(?![\p{L}]))/iu, ''); // "pra eu acordar o Davi"
  t = t.replace(/\s+(?:por favor|pf|pfv)\s*[.!?]*$/i, '').replace(/[\s,;:.!?-]+$/, '');
  if (/^(?:que|q)\s/i.test(String(text ?? '').trim())) t = t.replace(/(?<!\b(?:quem|onde|como|quanto|qual|que))\s+(?:é|eh|são|vai ser|vão ser|será)$/i, ''); // "que a reunião é às 15h": o assunto é a reunião
  return cleanReminderText(t);
}

const RE_HORARIO_INICIO = /^(?:(?:as\s+)?(?:[01]?\d|2[0-3])(?::[0-5]\d|h(?:[0-5]\d)?|\s*horas?\b)|(?:as\s+(?:[01]?\d|2[0-3])\b)|meio[- ]dia\b|meia[- ]noite\b)/i;

/** Tenta extrair vários lembretes em lista (separados por barra '/' com espaço nos dois lados ou quebra de linha), onde cada item começa com um horário próprio. */
function parseListItems(body, now) {
  const norm = normChars(body);
  const m = /^(?:(?:para|pra|de)\s+)?(hoje|amanha|depois de amanha|segunda(?:-feira)?|terca(?:-feira)?|quarta(?:-feira)?|quinta(?:-feira)?|sexta(?:-feira)?|sabado|domingo|dia\s+\d{1,2}(?:\/\d{1,2})?)\b[:\s]*/i.exec(norm);
  const headerDate = m ? m[1] : null;
  const rest = headerDate ? body.slice(m[0].length).trim() : body;

  let rawParts;
  if (/\r?\n/.test(rest)) {
    rawParts = rest.split(/\r?\n+/);
  } else if (/\s+\/\s+/.test(rest)) {
    rawParts = rest.split(/\s+\/\s+/);
  } else {
    return null;
  }

  const parts = rawParts.map((s) => s.trim().replace(/^[-*•\s]*(?:\d+[\s.)\-]+)?/, '')).filter(Boolean);
  if (parts.length <= 1) return null;

  for (const p of parts) {
    if (!RE_HORARIO_INICIO.test(normChars(p))) {
      return null;
    }
  }

  if (parts.length > 10) {
    return { excesso: true, total: parts.length };
  }

  const items = [];
  for (const p of parts) {
    let w = null;
    if (headerDate && !/^(?:hoje|amanha|segunda|terca|quarta|quinta|sexta|sabado|domingo|dia)\b/i.test(normChars(p))) {
      w = parseWhen(headerDate + ' ' + p, now);
    }
    if (!w || !w.ok) w = parseWhen(p, now);
    if (!w.ok) return null;
    const clean = cleanBody(w.text);
    if (!clean) return null;
    items.push({ text: clean, at: w.at, repeat: w.repeat });
  }
  // A mesma linha repetida no pedido (mesmo texto, mesmo instante, mesma repetição) vira um lembrete só.
  const vistos = new Set();
  const unicos = items.filter((it) => {
    const k = it.text.toLowerCase() + '|' + (it.at instanceof Date ? it.at.getTime() : String(it.at)) + '|' + JSON.stringify(it.repeat ?? null);
    if (vistos.has(k)) return false;
    vistos.add(k);
    return true;
  });
  return { items: unicos };
}

// Um horário dentro do texto ("18h", "às 9", "9:30", "meio-dia"): conta quantos há para só tentar dividir quando houver dois ou mais.
const RE_HORARIO_SOLTO = /(?:\b(?:[01]?\d|2[0-3])(?::[0-5]\d|h(?:[0-5]\d)?\b|\s*horas?\b)|\bas\s+(?:[01]?\d|2[0-3])\b|\bmeio[- ]dia\b|\bmeia[- ]noite\b)/gi;
const dma = (at) => dmaHm(at).slice(0, 10); // DD/MM/AAAA
const RE_DIA = /\b(hoje|amanha|depois de amanha|segunda(?:-feira)?|terca(?:-feira)?|quarta(?:-feira)?|quinta(?:-feira)?|sexta(?:-feira)?|sabado|domingo|dia\s+\d{1,2}(?:\/\d{1,2})?)\b/i;

/**
 * "X às 18h e (pelas) 22h Y" / "X às 18h e Y às 22h": tenta dividir no " e " (ou ";") em dois lembretes, cada um com o seu horário.
 * Só divide quando a frase tem pelo menos dois horários, os dois pedaços têm horário e texto, e os instantes são diferentes.
 * O dia dito só no primeiro pedaço ("amanhã às 18h ... e às 22h ...") vale para o segundo. Devolve null quando não se aplica.
 */
const semConta = ({ every, base, until, ...repeat }) => repeat;
/** O que falta na conta de um (o intervalo, o fim) vem da do outro. */
const juntarConta = (dele, outro) => ({ every: dele?.every ?? outro?.every, mes: dele?.mes ?? outro?.mes, fim: dele?.fim ?? outro?.fim });

/** "a cada 2 dias às 8h e às 20h", "todo dia às 8h e às 20h por 7 dias": o intervalo e o fim valem para os dois horários. `junto`: é o mesmo assunto. */
function mesmaConta(wa, wb, junto, now) {
  const contas = [junto ? juntarConta(wa.conta, wb.conta) : wa.conta, juntarConta(wb.conta, wa.conta)];
  return alinhar([wa, wb], contas, now);
}
/** Cada horário com a sua conta, e o intervalo de todos contado do mesmo dia (ou da mesma semana): "a cada 2 dias às 8h e às 20h". */
function alinhar(ws, contas, now) {
  const marcar = (base) => ws.map((w, i) => marcarRepeticao(semConta(w.repeat), [w, ...ws].map((x) => x.comeca).find((d) => d > now) ?? now, { ...contas[i], ...(base ? { base } : {}) }));
  const firmes = marcar();
  const bases = firmes.filter(Boolean).map((x) => x.repeat?.base ?? chaveDe(partesNoFuso(x.at, fusoDoDono()))); // o que só cabe uma vez até o fim volta sem a base
  return bases.length && contas[0].every > 1 && contas.every((c) => c.every === contas[0].every && !c.mes) ? marcar(bases.sort()[0]) : firmes;
}

const E_TODO_DIA = 'É todo dia? Me diz assim: “todo dia às 8h e às 20h até dia 10”. Se for uma vez só, me pede um horário de cada vez.';
const UMA_HORA = '(?:\\d{1,2}(?::[0-5]\\d|\\s?h(?:[0-5]\\d)?(?![a-z\\d])|\\s*horas?\\b)?(?![\\d/:])(?:\\s+e\\s+meia\\b(?![- ]noite))?(?:\\s+d[ae]\\s+(?:manha|tarde|noite|madrugada)\\b)?|meio[- ]?dia\\b|meia[- ]?noite\\b)';
const RE_VARIAS_HORAS = new RegExp(`(?<![\\d:/,]\\s*|\\b(?:d[aeo]s?|dia|ate(?: as)?)\\s+)(?<![a-z\\d])(?:(?:as|pelas)\\s+)?${UMA_HORA}(?:(?:\\s*,\\s*(?:e\\s+)?|\\s+e\\s+)(?:(?:as|ao?|pelas)\\s+)?${UMA_HORA}|\\s+${UMA_HORA})+`);
const RE_TEM_MARCA = /\dh|\d:\d|horas?\b|mei[oa]|d[ae] (?:manha|tarde|noite|madrugada)/;
/** "todo dia às 8h, 14h e 20h de tomar o remédio", "remédio 8h e 20h a cada 2 dias": os horários do MESMO assunto, um lembrete para cada um. null = não é isso. */
function parseVariasHoras(body, now) {
  const m = RE_VARIAS_HORAS.exec(normChars(body)); if (!m) return null;
  const horas = [...m[0].matchAll(new RegExp(UMA_HORA, 'g'))].map((x) => x[0]);
  if (horas.length < 3 && !trocarIntervalos(normChars(body), () => true).trocas.length) return null; // só dois, sem intervalo: quem lê é parseConjuncao
  const todas = horas.every((h) => RE_TEM_MARCA.test(h)); // "às 8, 14 e 20h": o "às" e o último dizem que são horas; "dia 5, 10 e 15" não são
  if (!todas && !(/^(?:as|pelas)\s/.test(m[0]) && RE_TEM_MARCA.test(horas.at(-1)) && !/\d\s+\d/.test(m[0]))) return null;
  const ws = horas.map((h) => parseWhen(`${body.slice(0, m.index)}às ${/^\d+$/.test(h) ? `${h}h` : h}${body.slice(m.index + m[0].length)}`, now, { soRepete: true }));
  const textos = ws.map((w) => (w.ok ? cleanBody(w.text) : null));
  if (textos.some((t) => t === null || t !== textos[0]) || (normChars(textos[0]).match(RE_HORARIO_SOLTO) ?? []).length) return null;
  if (!textos[0]) return { semTexto: true };
  if (!ws[0].repeat && tirarFim(normChars(body)).achou) return { erro: E_TODO_DIA }; // "às 8h, 14h e 20h até dia 10"
  const firmes = ws[0].repeat ? alinhar(ws, ws.map((w) => w.conta ?? {}), now) : ws;
  const vistos = new Set();
  return firmes.filter((x) => x && !vistos.has(x.at.getTime()) && vistos.add(x.at.getTime())).map((x) => ({ text: textos[0], at: x.at, repeat: x.repeat }));
}

const RE_SO_HORAS = new RegExp(`^(?:(?:as|e|,)\\s*)*${UMA_HORA}(?:(?:\\s*,\\s*|\\s+)(?:(?:as|e)\\s+)*${UMA_HORA})*$`);
const RE_NO_DIA = new RegExp(`^(?:n?[ao]s?|em)\\s+(?=(?:${DIAS_RE})\\b)`, 'i');
const RE_COMECA_COM_DIA = new RegExp(`^(?:n?[ao]s?\\s+)?(?:${DIAS_RE})\\b`);
const RE_OS_DOIS = /\s*,?\s+(?:n?os dois|n?as duas|ambos|ambas|os 2|as 2)(?=[\s.!,]|$)/; // "todo dia 8h remédio e 20h vitamina, OS DOIS por 2 semanas"
const VALE_PARA_OS_DOIS = 'Esse fim vale para os dois? Se vale, diga “os dois até…” no fim da frase. Se não, me pede um de cada vez.';
const NAO_SEI_AS_HORAS = 'Entendi mais de um horário, mas não consegui separar todos. Me diz assim: “todo dia às 8h, às 14h e às 20h de tomar água”.';

function parseConjuncao(corpo, now) {
  const dois = RE_OS_DOIS.exec(normChars(corpo)); const comFim = dois && tirarFim(normChars(corpo).slice(dois.index)).achou;
  const body = comFim ? corpo.slice(0, dois.index) + corpo.slice(dois.index + dois[0].length) : corpo;
  const norm = normChars(body);
  if ((norm.match(RE_HORARIO_SOLTO) ?? []).length < 2) return null;
  const re = new RegExp(`\\s*(?:;|,?\\s+e\\s+(?:depois\\s+)?|,\\s+(?=(?:(?:n?[ao]s?|aos)\\s+)?(?:${DIAS_RE})s?(?:[- ]feiras?)?\\s+(?:as\\s+)?\\d{1,2}\\s*(?:h|:\\d)))`, 'gi');
  const listas = trechosDeDias(norm); // "toda terça E quinta às 8h e às 20h": o primeiro "e" é da lista de dias
  let m;
  while ((m = re.exec(norm))) {
    if (listas.some(([a, b]) => m.index >= a && m.index < b)) continue;
    const a = body.slice(0, m.index).trim();
    const b = body.slice(m.index + m[0].length).trim();
    if (!a || !b || /é/i.test(body.slice(m.index, m.index + m[0].length)) || /^d[aeo]s? (?:\d|mei[oa]\b)/.test(normChars(b))) continue; // "ver o filme das 14h e DAS 16h"
    const ler = (t) => parseWhen(t, now, { soRepete: true });
    let wa = ler(a);
    const comToda = (t) => { const w = ler(`toda ${t.replace(RE_NO_DIA, '')}`); return w.ok && w.repeat ? w : null; };
    const emSemanas = (t) => semanasTodas(trocarIntervalos(normChars(t), () => true).n);
    const semanal = emSemanas(b).length > 0; // "terça às 19h e quinta às 20h, toda semana, curso": os dois
    if (semanal && !wa.repeat) {
      const w = comToda(a); const c = ler(`${a}, toda semana`); const fimDeB = ler(b);
      if (w && !cleanBody(w.text)) wa = w;
      else if (c.ok && c.repeat?.kind === 'weekly' && !c.semDia && fimDeB.ok && !cleanBody(fimDeB.text)) wa = c; // "academia segunda 7h e quarta 8h, semana sim, semana não"
    }
    if (!wa.ok || (/^\s*,\s*$/.test(m[0]) && !(wa.repeat && !cleanBody(wa.text) && norm.match(RE_HORARIO_SOLTO).length === 2))) continue; // "toda segunda e quarta 7h, sexta 8h pilates"
    let wb = ler(b);
    if (!wb.ok && wa.repeat && !cleanBody(wa.text)) wb = comToda(b) ?? wb; // "de segunda a sexta às 7h e sábado e domingo às 9h acordar"
    if (!wa.repeat && wb.semanal?.diario) return { erro: E_TODO_DIA }; // "amanhã às 8h e às 20h de tomar antibiótico por 7 dias"
    if (wb.reason === 'dia-vago') return { vago: wb }; // "amanhã às 9h de X e semana que vem às 14h de Y": pergunta, não grava metade nem adivinha
    // o segundo sem dia próprio herda o do primeiro: a DATA lida ("terça que vem", "daqui a 3 dias"), ou a repetição ("todo dia às 8h e às 20h" são dois que se repetem)
    const diaA = wa.repeat ? describeRepeat(semConta(wa.repeat)).replace(/ às .*/, '') : wa.hasDay ? dma(wa.at) : null; let herdou = false;
    const semFim = wa.repeat ? tirarFim(normChars(b)) : { n: normChars(b), achou: false }; // "e às 20h ATÉ SEXTA": o dia é o do fim
    if (diaA && (!(wb.ok && wb.hasDay) || (semFim.achou && !wb.repeat)) && !RE_DIA.test(semFim.n)) { const comDia = ler(`${diaA} ${b}`); if (comDia.ok) { wb = comDia; herdou = Boolean(wb.repeat); } }
    if (!wb.ok && /^\d/.test(b)) wb = ler(`as ${b}`); // "8h e 20h": o segundo horário vem sem o "às"
    if (!wb.ok) continue;
    const ta0 = cleanBody(wa.text); let tb0 = cleanBody(wb.text);
    // "toda terça às 19h e quinta às 20h de ir no vôlei": o mesmo assunto, então a quinta também se repete; "a cada 2 semanas, terça às 19h vôlei e quinta às 20h futebol": o intervalo é dos dois
    const naFrente = wa.repeat && !wb.repeat && /^\s*toda semana\b/.test(trocarIntervalos(normChars(a), () => true).n) && RE_COMECA_COM_DIA.test(normChars(b));
    if (naFrente) { const w = comToda(b); if (w) { wb = w; herdou = true; tb0 = cleanBody(wb.text); } }
    if (wa.repeat && !wb.repeat && (!ta0 || !tb0)) { wb = comToda(b) ?? wb; tb0 = cleanBody(wb.text); }
    if ([ta0, tb0].some((t) => RE_SO_HORAS.test(normChars(t)))) return { erro: NAO_SEI_AS_HORAS }; // "às 8h, 14 e às 20h": nunca um lembrete chamado "14h"
    // "remédio às 8h e 20h" / "às 8h e às 20h de tomar remédio": o pedaço sem texto herda o do outro
    const ta = ta0 || tb0; const tb = tb0 || ta0;
    if (!ta || !tb) continue;
    if (!wa.repeat && !wb.repeat && !wa.hasDay && (!ta0 || !tb0 || !cleanBody(tirarFim(normChars(tb0)).n)) && tirarFim(normChars(b)).achou) return { erro: E_TODO_DIA }; // "remédio às 8h e às 20h até dia 10": não é um hoje e outro no dia 10
    if (wa.repeat && wb.repeat && herdou && ta0 && tb0 && !comFim && Boolean(wa.conta?.fim) !== Boolean(wb.conta?.fim)) return { erro: VALE_PARA_OS_DOIS }; // "todo dia às 8h de remédio por 7 dias e às 20h de vitamina"
    if (wa.repeat && wb.repeat && (herdou || !ta0 || !tb0)) [wa, wb] = mesmaConta(wa, wb, !ta0 || !tb0 || comFim, now);
    if (!wa || !wb) return wa || wb ? [{ text: wa ? ta : tb, at: (wa ?? wb).at, repeat: (wa ?? wb).repeat }] : null; // até o fim dito, um dos horários já passou
    if (wa.at instanceof Date && wb.at instanceof Date && wa.at.getTime() === wb.at.getTime()) continue;
    return [{ text: ta, at: wa.at, repeat: wa.repeat }, { text: tb, at: wb.at, repeat: wb.repeat }];
  }
  return null;
}

// Âncora numa coisa dita na CONVERSA ("no dia anterior ao evento", "na véspera", "1 hora antes da reunião", "no dia da feira"): o código não tem a
// conversa, então não adivinha nem pergunta "Quando?": deixa seguir para o modelo, que pode chamar criar_lembrete com a data absoluta calculada.
const ALVO_ANCORA = '(?:evento|feira|reuniao|compromisso|show|festa|jogo|prova|consulta|encontro|aniversario|viagem|voo|aula|live|lancamento|casamento|formatura|entrevista|apresentacao|palestra|culto|missa|partida|campeonato|churrasco|passeio|exame|prazo|vencimento|inscricao|sorteio|estreia)';
const RE_ANCORA = new RegExp(`\\b(?:dia anterior|vespera|dia seguinte|dia d[oae]s? ${ALVO_ANCORA}|dia d(?:esse|este|aquele|essa|esta|aquela) ${ALVO_ANCORA}|(?:\\d+|um|uma|dois|duas|tres|meia|meio)\\s*(?:dias?|horas?|h|semanas?|minutos?|min)(?: e meia)?\\s+antes\\b)`);
// "antes da festa" sozinho pode ser só o assunto ("tirar o bolo antes da festa"): só é âncora quando o pedido não traz horário próprio.
const RE_ANCORA_FRACA = new RegExp(`\\bantes d(?:[oae]s?|esse|este|aquele|essa|esta|aquela) ${ALVO_ANCORA}\\b|\\bantes d(?:isso|aquilo)\\b`);
// O tempo por extenso, como se fala: "quinze minutos", "quarenta e cinco minutos", "duas horas e meia", "1h30" ("7h30 antes de sair" é hora do relógio). No COMEÇO do pedido, depois
// de uma pausa ou no fim da frase, o "... antes" é do lembrete ("me lembra quinze minutos antes do jogo de hoje às 21h" não é às 21h); no meio ("tomar o remédio quinze minutos
// antes do café") é assunto.
const NUM_DITO = '(?:\\d+|(?:uma?|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|quatorze|catorze|quinze|dezesseis|dezessete|dezoito|dezenove|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa)(?: e (?:uma?|dois|duas|tres|quatro|cinco|seis|sete|oito|nove))?|mei[ao])';
const HORAS_OU_MINUTOS = 'horas?|horinhas?|h|minutos?|minutinhos?|min';
const tempoDito = (unidade) => `(?:[1-5]\\s?h\\s?\\d{2}(?:\\s?min)?|${NUM_DITO}\\s*(?:${unidade})(?:\\s+e\\s+${NUM_DITO}(?:\\s*(?:minutos?|min))?)?)\\s+antes\\b`;
const TEMPO_ANTES = tempoDito(`dias?|semanas?|${HORAS_OU_MINUTOS}`);
const RE_TEMPO_ANTES = new RegExp(`(?:^|[.,;:!?\\u2026\\u2013\\u2014-]|\\b(?:lembr\\w*|avis\\w*))\\s*(?:(?:me|pra mim|para mim|ai|com|de|tipo|so|sempre|uns|umas|faltando|pelo menos) )*${TEMPO_ANTES}|\\b${TEMPO_ANTES}\\s*[.!?]*$`);
export function temAncoraNaConversa(texto, now = new Date()) {
  const n = normChars(String(texto ?? ''));
  if (RE_ANCORA.test(n) || RE_TEMPO_ANTES.test(n)) return true;
  return RE_ANCORA_FRACA.test(n) && !parseWhen(String(texto ?? ''), now).ok;
}

/** "pode me lembrar semana que vem às 9h de ligar pro banco?" é um pedido; "me lembra o que marcamos na semana que vem às 9h?", uma pergunta. */
const pedeAcao = (body) => { const n = normChars(body).trim(); return /(?:^|\b(?:de|pra|para)\s+)[a-z]+(?:[aei]r|por)\b/.test(n) && !/^(?:d?[oa] que|qual|quando|quem|onde|como|se)\b/.test(n); };

export function parseReminderRequest(raw, now = new Date(), { deModelo = false, reescrita = false } = {}) {
  const original = String(raw ?? '').normalize('NFC').slice(0, MAX_HEAD * 4);
  const lines = original.split(/\r?\n/);
  const headOriginal = lines[0].slice(0, MAX_HEAD).replace(/^\s*@?yui[\s,:;!-]+/i, '').trim();
  const head = normChars(headOriginal).trim();
  if (!head) return null;
  let m;

  if (RE.agenda.test(head) || RE.agenda2.test(head)) return { action: 'agenda' };
  if ((m = RE.resend.exec(head))) return { action: 'resend', id: Number(m[1]) };
  if ((m = RE.discard.exec(head))) return { action: 'discard', id: Number(m[1]) };
  if (RE.cancelAll.test(head)) return { action: 'cancel', all: true };
  if ((m = RE.cancelNum.exec(head))) return { action: 'cancel', id: Number(m[1]) };
  if ((m = RE.snooze.exec(head))) {
    const fim = m.index + m[0].replace(/\s*[?!.]*$/, '').length;
    return { action: 'snooze', id: Number(m[1]), when: quandoDoAdiamento(m[2], headOriginal.slice(fim - m[3].length, fim)) };
  }
  if (RE.list.test(head) || RE.hasAny.test(head)) {
    const scope = (RE.list.exec(head) || RE.hasAny.exec(head))[1] || null;
    return { action: 'list', scope };
  }
  if ((m = RE.cancelText.exec(head)) && !/^\d+$/.test(m[1])) {
    const idx = head.indexOf(m[1], m.index);
    return { action: 'cancel', text: headOriginal.slice(idx, idx + m[1].length) };
  }

  // criar
  const outras = reescrita ? undefined : lerOutrasPalavras(headOriginal, head, { // "não deixa eu esquecer de…", "amanhã às 9h me lembra de…", "me acorda às 7h"
    ler: (frase) => parseReminderRequest([frase, ...lines.slice(1)].join('\n'), now, { deModelo, reescrita: true }), quando: (t) => parseWhen(t, now), limpar: cleanBody, ancora: (t) => !deModelo && temAncoraNaConversa(t, now) });
  if (outras !== undefined) return outras;
  let trigger = null; let bodyHead = null;
  if ((m = RE.addNoun.exec(head))) { trigger = 'noun'; bodyHead = m[1]; }
  else if ((m = RE.noun.exec(head))) { trigger = 'noun'; bodyHead = m[1]; }
  else if ((m = RE.add.exec(head))) { trigger = 'verb'; bodyHead = m[1]; }
  if (trigger === null) {
    // "Yui, pelamor do mundo tecnológico me lembre de abrir arknights daqui 5 minutos": até 60 caracteres de enrolação antes do
    // "me lembra/me avisa". Só vale se acha um horário (action 'add'); sem horário continua sendo conversa comum.
    const loose = /^(.{1,60}?\s)(me (?:lembra|lembre|lembrar|lembrasse|avisa|avise|avisar)\b.*)$/.exec(head);
    if (loose && !loose[1].includes('?') && !quemLembraEOutro(loose[1])) {
      const sub = parseReminderRequest(headOriginal.slice(loose[1].length), now, { deModelo });
      if (sub?.action === 'add' || sub?.action === 'ask-day') return sub;
    }
    return null;
  }
  // Pergunta ("poderia me lembrar daqui 15 minutos de ir para casa?") só vira lembrete se achou um horário válido; sem isso
  // ("me lembra o que falamos ontem?") é conversa e segue para a IA.
  const isQuestion = /\?\s*$/.test(headOriginal);
  const start = head.length - bodyHead.length;
  const rawBodyHead = headOriginal.slice(start).trim();
  const restLines = lines.slice(1).join('\n').trim();
  const rawBody = (rawBodyHead + (restLines ? '\n' + restLines : '')).trim();

  // "lembra o <@id> de ir jogar daqui 2 minutos": o lembrete é para OUTRA pessoa (só o dono pode; quem decide é o runReminderRequest).
  const tm = /^(?:o |a )?<@!?(\d{5,25})>[\s,:;-]*([\s\S]*)$/.exec(rawBody);
  const target = tm ? tm[1] : null;
  const body = semJeitoDeFalar((tm ? tm[2] : rawBody).trim());
  const T = (o) => (target ? { ...o, target } : o);
  if (trigger === 'verb' && !target && (ehCondicao(normChars(body)) || (!/\bme (?:lembr|avis)|-me\b/.test(head.slice(0, start)) && ehParaOutraPessoa(body, normChars(body))))) return null; // "avisa o João que eu chego às 8h", "me avisa se chover"
  if (!body) return trigger === 'noun' ? { action: 'ask-text' } : (target ? { action: 'ask-text', target } : null);

  // Âncora na conversa: não é com o código (a não ser que o MODELO já tenha calculado a data e chamado a ferramenta: `deModelo`).
  if (!deModelo && temAncoraNaConversa(body, now)) return null;

  // Lembretes em lista (vários itens separados por quebra de linha ou '/')
  const listResult = parseListItems(body, now);
  if (listResult?.excesso) {
    return T({ action: 'too-many-items', total: listResult.total });
  }
  if (listResult?.items && listResult.items.length > 1) {
    return T({ action: 'add-multiple', items: listResult.items });
  }
  if (listResult?.items && listResult.items.length === 1) {
    const unico = listResult.items[0];
    return T({ action: 'add', text: unico.text, at: unico.at, repeat: unico.repeat });
  }

  // Dois compromissos numa frase só, ligados por "e" ("ir no aniversário às 18h e pelas 22h buscar a Helena"): cada um vira o seu lembrete.
  const varias = parseVariasHoras(body, now);
  if (varias?.semTexto) return T({ action: 'ask-text' });
  const dupla = varias ?? parseConjuncao(body, now);
  if (dupla?.erro) return { action: 'conflict', message: dupla.erro };
  if (dupla?.length === 1) return T({ action: 'add', ...dupla[0] });
  if (dupla?.vago) return isQuestion && !pedeAcao(body) ? null : T({ action: 'ask-day', falta: dupla.vago, varios: true });
  if (dupla) return T({ action: 'add-multiple', items: dupla });

  const w = parseWhen(body, now);
  if (w.ok) {
    const text = cleanBody(w.text);
    if (!text) return T({ action: 'ask-text', at: w.at.toISOString(), repeat: w.repeat, ...(w.hasTime && !w.horaPadrao ? { comHora: true } : {}) });
    return T({ action: 'add', text, at: w.at, repeat: w.repeat, ...(w.doPeriodo ? { doPeriodo: w.doPeriodo } : {}), ...(w.palpite ? { palpite: true } : {}) });
  }
  if (w.reason === 'sem-horario') {
    const nb = normChars(body);
    const semDia = !isQuestion && !/^(?:d[oa]s? |o que\b|que\b)/.test(nb) ? parseWhen(`${body} às 9h`, now) : null; // "me lembra semana que vem de ligar pro banco": falta o dia, e a hora é a de sempre
    if (semDia?.reason === 'dia-vago' && (/^(?:n[ao] |pra |para )?(?:semana|mes|ano|fim|final|comeco|inicio|outr[ao]|proxim[ao])\b/.test(nb) || /^(?:de|para|pra)\s+\p{L}+r\b/u.test(nb)) && cleanBody(semDia.text) && !/\b(?:[oa]s?|d[eoa]s?|n[oa]s?)$/.test(normChars(cleanBody(semDia.text)))) return T({ action: 'ask-day', text: cleanBody(semDia.text), falta: semDia });
    // sem horário: só pergunta "quando?" se o pedido é claro (começa com "de/para + verbo no infinitivo" ou é um "lembrete" de verdade)
    if (trigger === 'noun' || /^(?:de|para|pra)\s+\p{L}+r\b/u.test(nb)) return T({ action: 'ask-when', text: cleanBody(body) });
    return null;
  }
  if (w.reason === 'conflito') { // duas datas diferentes no pedido: não grava, pergunta qual vale
    const sim = !target && w.semanal ? parseWhen(w.semanal.frase, now) : null; const texto = sim?.ok && sim.repeat && !temOutraHora(sim.text) && !(w.semanal.diario && normChars(sim.text).match(RE_HORARIO_SOLTO)) ? cleanBody(sim.text) : '';
    return { action: 'conflict', message: w.message, ...(texto ? { seSemanal: { dias: w.semanal.dias, ...(w.semanal.diario ? { diario: true } : {}), text: texto, repeat: sim.repeat, conta: sim.conta, comeca: sim.comeca ?? null } } : {}) }; // "terça e quinta às 19h": o que gravar se a resposta for "sim"
  }
  if (isQuestion && !(w.reason === 'dia-vago' && pedeAcao(body))) return null; // pergunta sem horário utilizável ("o que falamos ontem?"): é conversa
  if (w.reason === 'dia-vago') return T({ action: 'ask-day', text: cleanBody(w.text), falta: w, ...(temOutraHora(w.text) ? { maisDeUm: true } : {}) }); // "semana que vem às 9h": não grava, pergunta o dia
  return { action: 'error', message: w.message, ...(w.reason === 'passado' && !target && cleanBody(w.text) ? { text: cleanBody(w.text), hora: horaPorExtenso(w) } : {}) };
}
/** " às 15:00", ou vazio quando o pedido não disse a hora */
const horaPorExtenso = ({ hour = null, minute = 0 }) => (hour === null ? '' : `às ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`);

// "semana que vem às 9h E ÀS 14H de tomar o remédio", "reunião às 9h e academia às 18h": são dois, e a resposta curta criaria um só
const temOutraHora = (texto) => /(?:^|[\s,])e\s+(?:(?!d[aeo]s?\s)\S+\s+){0,4}?(?:(?:as|pelas)\s+\d{1,2}(?![\d/])|\d{1,2}\s*(?:h(?![a-z])|hs\b|hrs\b|:\d{2}|d[ae] (?:manha|tarde|noite)\b)|meio[- ]?dia\b|meia[- ]?noite\b)/.test(normChars(texto));

// ── "Em que dia da semana que vem?" ──
// O pedido trouxe o período e a hora, mas não o dia: nada é gravado e a pessoa responde só o dia ("terça", "dia 10", "sábado às 15h"). A resposta é lida JUNTO
// com o período ("terça" + "semana que vem"), senão "terça" seria a desta semana. Um pedido por pessoa, na mesma conversa, por 10 minutos.
export const JANELA_DIA_MS = 10 * 60_000;
export const FALTA_A_DATA = 'Ainda não consegui fechar a data. Me diz o dia e o mês, por exemplo: “15/02”.';
const diasPendentes = new Map(); // userId -> { falta: { trecho, hour, minute }, text, expira, conv }, { seSemanal: { dias, text, repeat }, … }, { quando: { text, frase? }, … } ou { assunto: { at, repeat }, … }
export function limparDiasParaTestes() { diasPendentes.clear(); }

/** "Em que dia da semana que vem? Pode responder só o dia, por exemplo: “terça”." */
export const perguntaDoDia = (falta) => `${falta.pergunta} Pode responder só o dia, por exemplo: “${falta.exemplo}”.`;

// "na sexta mesmo, por favor", "terça, pode ser", "não, na verdade é quinta": o que cerca o dia na resposta e não muda o dia
const CORTESIA = 'n[ée]|p[ôo]|obg|foi mal|vai ser|s[óo] que|mas|k{2,}|(?:rs)+|\\p{Extended_Pictographic}\\uFE0F?|por favor(?:zinho)?|por gentileza|sem falta|sem problemas?|se poss[íi]vel|dessa vez|combinado|fechado|show|massa|tranquilo|viu|valeu demais|pfvr?|pf|pode (?:ser|marcar|colocar|deixar|criar|p[ôo]r)|se der|valeu|vlw|obrigad[oa]|(?:n?[oa] )?m(?:e)?sm[oa]? hor(?:[áa]rio|a)|mesmo|msm|mano|cara|a[íi]|certo|ent[ãa]o|t[áa] bom|t[áa]|ok|beleza|blz|perfeito|acho que|seria|isso|hum+|ah|bom';
const RE_CORTESIA = new RegExp(`(^|[\\s,.!])(?:${CORTESIA})(?=[\\s,.!]|$)`, 'giu');
const RE_ANTES_DO_DIA = /^(?:(?:(?:n[ãa]o|errado|errei)\s*[,;.!:]|na verdade|mud[ae]r?|troca|coloca|bota|p[õo]e|marca|é|eh|para|pra)(?![\p{L}\d])[\s,.!]*)+/iu; // "não quero sexta" não perde o "não"
const DIA_DITO = `(?:${DIAS_RE})(?:[- ]feira)?`;
const RE_SO_O_DIA = new RegExp(`^(?:(?:no|na|em|o|a)\\s+)*(?:hoje|ontem|${DIA_DITO}|dia \\d{1,2}|\\d{1,2}\\/\\d{1,2}(?:\\/\\d{2,4})?)(?:[\\s,]+(?:as\\s+)?\\d{1,2}(?:h\\d{0,2}|:\\d{2})?)?$`);
const DIA_INTEIRO = { seg: 'segunda', ter: 'terça', qua: 'quarta', qta: 'quarta', qui: 'quinta', qnt: 'quinta', 2: 'segunda', 3: 'terça', 4: 'quarta', 5: 'quinta', 6: 'sexta', sex: 'sexta', sab: 'sábado', dom: 'domingo' };
const RE_DIA_ABREVIADO = /^((?:n[oa]\s+)?)(seg|ter|qua|qta|qui|qnt|sex|s[áa]b|dom|[2-6] ?[aª](?:[- ]?feira)?)(?![\p{L}\d])/iu;
/**
 * A resposta ao "em que dia?", lida junto com o período e a hora do pedido.
 * @returns {{ at: Date, doPeriodo?: string } | { falta: object, text: string } | null} `at`: a data fechada. `falta` + `text`: é uma resposta, mas ainda não fecha (só a hora; um dia que já
 * passou ou que não é do período; "sexta" para o quinto dia útil): continua esperando com `falta` e diz `text`. null: não é a resposta.
 */
export function lerDiaQueFaltava(bruto, falta, now) {
  const { trecho, hour, minute } = falta;
  const inteira = String(bruto ?? '').normalize('NFC').replace(/^\s*@?yui[\s,:;!-]+/i, '').replace(/[?!.\s]+$/, '').trim();
  if (inteira.length > 60 || /\n|\?/.test(inteira)) return null;
  const semCortesia = (t) => t.replace(RE_CORTESIA, '$1').replace(RE_CORTESIA, '$1').replace(RE_ANTES_DO_DIA, '').replace(/^[\s,.!]+|[\s,.!]+$/g, '').replace(/\s*,[\s,]*/g, ', ');
  const daSemana = /semana/.test(normChars(trecho));
  let resposta = semCortesia(semCortesia(inteira)).replace(RE_DIA_ABREVIADO, (_, antes, d) => `${antes}${DIA_INTEIRO[/^\d/.test(d) ? d[0] : normChars(d)]}`); // "sab", "na qta às 10h"
  if (daSemana) resposta = resposta.replace(new RegExp(`(${DIA_DITO.replace('terca', 'ter[çc]a').replace('sabado', 's[áa]bado')})\\s+(?:que|q)\\s+vem`, 'iu'), '$1'); // "sexta que vem" é a sexta da semana perguntada
  const n = normChars(resposta);
  if (!n) return null;
  const dia = resposta.replace(/^(\D*?)(\d{1,2})(?![\d/:h]|\s*h)/, (tudo, antes, d) => (/\bdia\s*$/.test(normChars(antes)) || /[^\s]/.test(antes.replace(/\b(?:no|é|e|em|o)\b/gi, '')) ? tudo : `${antes}dia ${d}`)); // "10", "no 10"
  const hora = hour === null ? '' : ` às ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  const semHora = /\bdaqui\b.*\b(?:dias?|semanas?|mes(?:es)?|anos?)\b(?!.*(?:\bas\s+\d|\d\s*[h:]))/.test(n); // "daqui a 10 dias": a hora é a do pedido, não a de agora
  const ler = (frase) => { const w = parseWhen(frase, now); return w.ok && w.hasTime && !semHora ? w : parseWhen(`${frase}${hora}`, now); };
  const semSobra = (w) => w.ok && !w.repeat && !w.text.replace(/[\s,;.:!–—-]+/g, ''); // só o dia (e a hora): "sexta eu te falo" é conversa
  const limpa = (w) => semSobra(w) && w.hasDay;
  const passou = { falta, text: `Esse dia ou horário já passou. ${perguntaDoDia(falta)}` };
  const so = parseWhen(dia, now);
  if (semSobra(so) && !so.hasDay && so.hasTime) { // "às 10h": muda a hora e continua faltando o dia
    const p = partesNoFuso(so.at, fusoDoDono());
    return { falta: { ...falta, hour: p.hora, minute: p.minuto }, text: `Às ${String(p.hora).padStart(2, '0')}:${String(p.minuto).padStart(2, '0')}, então. ${perguntaDoDia(falta)}` };
  }
  const sozinho = ler(dia);
  const soODia = RE_SO_O_DIA.test(normChars(dia));
  if (!limpa(sozinho) && !(sozinho.reason === 'invalido' && soODia)) return sozinho.reason === 'passado' && soODia ? passou : null; // não é um dia (ou é um que já passou). "dia 31" pode não caber neste mês e caber no pedido
  if (/\b(?:hoje|amanha|daqui|semana|mes|ano)\b/.test(n)) return { at: sozinho.at }; // já é uma data certa, ou já veio com o período junto
  const w = ler(`${dia} no ${trecho}`); // "sexta no semana que vem", "09/02 no carnaval": só o leitor de datas vê esta frase
  if (w.reason === 'passado') return passou;
  if (w.reason === 'invalido') return { falta, text: `${w.message} ${perguntaDoDia(falta)}` }; // "dia 31" de um mês que não tem
  if (!limpa(w)) return { falta, text: FALTA_A_DATA };
  if (daSemana && /^(?:no )?dia \d{1,2}(?!\d|\/| de )/.test(normChars(dia)) && !mesmaSemana(w.at, parseWhen(`segunda no ${trecho} as 23:59`, now).at ?? now)) return { falta, text: `O dia ${dma(w.at).slice(0, 5)} não cai aí. ${perguntaDoDia(falta)}` };
  return { at: w.at, ...(w.doPeriodo ? { doPeriodo: w.doPeriodo } : {}) };
}
// ── "É toda semana?" ── ("me lembra terça e quinta às 19h de ir no vôlei")
const primeiraVez = (repeat, now, comeca = null) => nextOccurrence(repeat, comeca > now ? comeca : now); // "a partir de 01/12"
const doisDig = (x) => String(x).padStart(2, '0');
export const perguntaSeSemanal = ({ dias, repeat, diario }) => (diario ? `Você disse “${dias}”. É todo dia? Responde “sim” que eu marco **${describeRepeat(repeat)}**. Se for uma vez só, me pede com um dia só.` : `Você disse ${dias}. É toda semana? Responde “sim” que eu marco **${describeRepeat(repeat)}**. Se for uma vez só, me pede um dia de cada vez.`);
const SIM = 'combinado|si+m+|ss?|isso|exato|exatamente|claro(?: que sim)?|certo|correto|com certeza|perfeito|positivo|pode(?: ser| marcar| gravar| criar)?|marca|marque|grava|confirm(?:o|a|ado)|uhum|aham|quero|bora|fech(?:ou|ado)|beleza|blz|show|yes|ok|ta(?: bom| certo| ok)?|e|eh';
const RE_SIM_SEMANAL = new RegExp(`^(?:(?:${SIM}|semanal(?:mente)?|sempre|(?:em )?tod[ao]s? (?:as )?semanas?|cada semana|ser|mesmo|msm|ai|por favor|pfvr?|pf|obrigad[oa]|obg|vlw|valeu|ne|po|entao|mano|cara|viu|yui)(?=[\\s,.!]|$)[\\s,.!]*)+$`);
const RE_SIM_NA_FRENTE = new RegExp(`^(?:(?:${SIM}|mas|so que)(?![a-z0-9])[\\s,.!]*)+`); // "sim, MAS às 20h"
const RE_NAO_SEMANAL = /^(?:(?:nao|n|so|somente|apenas|e|eh|uma|vez|um dia so|n?[ae]?ss?[ae]|n?est[ae]|dessa|desta|semana|mesmo|msm|agora)(?=[\s,.!]|$)[\s,.!]*)+$/;
/** O joinha vale "sim"; as risadas e os outros enfeites saem. */
const semEnfeite = (bruto) => normChars(String(bruto ?? '').replace(/[👍✅👌🆗]/gu, ' sim ')).replace(/\p{Extended_Pictographic}|\uFE0F|(?:^|\s)(?:k{2,}|(?:rs)+|(?:ha){2,})(?=\s|$)/gu, ' ').trim();
const RE_OBRIGADO = /^(?:(?:ok(?:ay)?|certo|ta(?: bom| certo| ok)?|beleza|blz|show|perfeito|bom|muito|mto?|e|ai|yui|mesmo|tmj|(?:muito )?(?:obrigad|brigad)[oa]|obg|vlw|valeu)(?=[\s,.!]|$)[\s,.!]*)+$/;
/** "ok, obrigado", "beleza, valeu": agradece como se já estivesse feito, e não respondeu. */
const soAgradeceu = (bruto) => { const n = semEnfeite(bruto); return n.length <= 60 && RE_OBRIGADO.test(n) && /\b(?:o?brigad[oa]|obg|vlw|valeu)\b/.test(n); };
/** @returns {'sim' | 'nao' | null} a resposta ao "é toda semana?"; null: é outro assunto */
export function lerSeSemanal(bruto) {
  const n = semEnfeite(bruto);
  if (soAgradeceu(bruto) || /\be ai\b/.test(n)) return null;
  if (!n || n.length > 60 || /\?/.test(n)) return null;
  if (RE_NAO_SEMANAL.test(n) && /\b(?:nao|n|so|somente|apenas|uma)\b/.test(n)) return 'nao';
  return RE_SIM_SEMANAL.test(n) && !/^(?:(?:ser|mesmo|msm|ai|yui|obrigad[oa]|obg|vlw|valeu|ne|po|entao|mano|cara|viu)(?![a-z])|[\s,.!])+$|^e ai\b/.test(n) ? 'sim' : null; // "é" responde; "valeu" e "e aí" não
}

const RE_SO_O_FIM = /^(?:(?:mas|so|somente|apenas|e)\s+)*(?:ate|por|durante|a partir|comecando|(?:n?ess|n?est)[ea])\b/;
const RE_SO_UM_DIA = new RegExp(`^(?:nao[\\s,]+)?(?:e |eh )?(?:so|somente|apenas) (?:(?:n?[ao]|em) )?(${DIAS_RE})(?:[- ]feira)?(?: mesmo| msm)?[\\s.!]*$`);
/**
 * A resposta à pergunta "É toda semana?". `base`: { text, repeat, conta, comeca } do que foi perguntado; o que a resposta não disser (os dias, a hora, o começo) fica como estava.
 * @returns {{ repeat: object, conta?: object, comeca: Date | null } | { nao: true } | { denovo: string } | null} `denovo`: pergunta outra vez, com esse aviso na frente ("é toda semana?", "ok, obrigado", "todo mês"); null: é outro assunto
 */
function respostaSemanal(bruto, base, now) {
  const dito = String(bruto ?? '').normalize('NFC').trim();
  if (/\?/.test(dito)) return /\?\s*$/.test(dito) && respostaSemanal(dito.replace(/[?\s]+$/, '').replace(/\?/g, 'x'), base, now)?.repeat ? { denovo: '' } : null;
  if (soAgradeceu(dito)) return { denovo: '', agradeceu: true };
  const resp = lerSeSemanal(dito);
  if (resp) return resp === 'nao' ? { nao: true } : { repeat: base.repeat, conta: base.conta, comeca: base.comeca ?? null };
  const frente = RE_SIM_NA_FRENTE.exec(normChars(dito))?.[0].length ?? 0;
  const resto = dito.slice(frente).replace(/^n(?:[ãa]o)?\s*,\s*/i, '');
  const soFim = RE_SO_O_FIM.test(normChars(resto)); const daBase = `${doisDig(base.repeat.hour)}:${doisDig(base.repeat.minute ?? 0)}`;
  const w = parseWhen(soFim ? `todo dia ${normChars(resto).match(RE_HORARIO_SOLTO) ? '' : `às ${daBase} `}${resto}` : resto, now, { soRepete: soFim }); if (soFim && frente && !w.ok) return { denovo: `${w.message} ` }; // "sim, até março", "toda terça e quinta", "sim, toda terça e quinta às 20h", "não, toda segunda"
  const sobra = w.ok ? normChars(cleanBody(w.text)).replace(/^(?:por favor|pfvr?|pf|mesmo|msm|yui)$/, '') : null;
  if (sobra === null || (sobra && sobra !== normChars(base.text))) return null; // "toda terça e quinta eu trabalho" é conversa
  if (!w.repeat && (!frente || w.hasDay || !w.hasTime)) return null;
  if (w.semDia && w.repeat.kind === 'monthly') return { denovo: 'Todo mês, em que dia? Responde, por exemplo, “todo dia 5”. ' };
  const p = partesNoFuso(w.at, fusoDoDono());
  const hora = w.horaPadrao ? base.repeat : { hour: p.hora, minute: p.minuto }; // "sim, às 20h"
  const comeca = w.comeca ?? base.comeca ?? null; const conta = juntarConta(w.conta, base.conta);
  const emSemanas = w.repeat?.kind === 'daily' && conta.every > 6 && conta.every % 7 < 2 && ['weekly', 'weekdays'].includes(base.repeat.kind); // "a cada 15 dias", para "terça e quinta"
  if (emSemanas) conta.every = Math.floor(conta.every / 7);
  const firme = firmarRepeticao({ ...semConta(w.repeat && !soFim && !w.semDia && !emSemanas ? w.repeat : base.repeat), hour: hora.hour, minute: hora.minute }, comeca > now ? comeca : now, conta);
  return firme ? { repeat: firme.repeat, conta, comeca } : { denovo: 'Até esse dia não sobra nenhuma vez. ' };
}

const RE_FALA_DE_DIA = new RegExp(`^(?:n[ao]\\s+)?(?:${DIAS_RE})(?:[- ]feira)?\\s+(?:depois|dps|antes|mais (?:cedo|tarde)|no (?:fim|final|comeco)) `);
const segundaDaSemana = (d) => { const p = partesNoFuso(new Date(d), fusoDoDono()); const s = somarDias(p, -((p.semana + 6) % 7)); return `${s.ano}-${s.mes}-${s.dia}`; };
const mesmaSemana = (a, b) => segundaDaSemana(a) === segundaDaSemana(b);

/** O mesmo dia (ou a mesma repetição) do pedido, na hora que veio junto do assunto */
function naHora({ at, repeat }, hora, now) {
  const h = partesNoFuso(hora, fusoDoDono());
  if (repeat) { const r = { ...repeat, hour: h.hora, minute: h.minuto }; return { at: nextOccurrence(r, now), repeat: r }; }
  const d = partesNoFuso(new Date(at), fusoDoDono());
  return { at: instanteNoFuso(d.ano, d.mes, d.dia, h.hora, h.minuto, fusoDoDono()) };
}

/** O dia ou a hora dita depois, sem perder a parte que já estava certa ("sábado às 10h" + "às 11h"; "amanhã às 9h" + "sexta"). */
function trocarQuando(assunto, w, now) {
  const antes = assunto.at ? { at: new Date(assunto.at), repeat: assunto.repeat } : null; const comHora = w.hasTime && !w.horaPadrao;
  const novo = antes && comHora && !w.hasDay && !w.repeat ? naHora(antes, w.at, now) : antes && !comHora && assunto.comHora ? naHora({ at: w.at, repeat: w.repeat ?? null }, antes.at, now) : { at: w.at, repeat: w.repeat ?? null };
  return { at: new Date(novo.at).toISOString(), repeat: novo.repeat ?? null, comHora: comHora || assunto.comHora === true };
}
/** A resposta pendente desta pessoa: { pronta: o que dizer }, { texto: o pedido completo, pedido: já lido } ou null (a mensagem é outro assunto). */
function respostaDoDia(userId, text, now, conv) {
  const p = diasPendentes.get(userId);
  if (!p || !mesmaConversa(p.conv, conv)) return null;
  diasPendentes.delete(userId);
  if (new Date(now).getTime() > p.expira) return null;
  const outro = parseReminderRequest(text, now); // "me lembra às 9h" ainda responde "quando?", e "me lembra de pagar a luz" ainda responde "do quê?"
  const mesmoPedido = p.quando && outro?.action === 'add' && (/^(?:acordar|alarme|timer|o toque que voce pediu)$/.test(normChars(outro.text)) || normChars(outro.text) === normChars(p.quando.text)); // "me acorda segunda" + "me acorda às 6h"; "quando te lembro de ligar?" + "me chama às 18h"
  if (outro && !mesmoPedido && !(p.quando && outro.action === 'ask-text') && !(p.assunto && outro.action === 'ask-when')) return null;
  const s = p.seSemanal;
  if (/^(?:nao|n|cancela|(?:nao[\s,]+)?deixa(?: pra la| quieto| assim| pra depois)?|esquece|nada|melhor nao|nao precisa(?: mais)?)[\s.!]*$/.test(normChars(String(text ?? '')).trim())) return { pronta: 'Ok, não criei o lembrete.' };
  if (p.assunto?.confirma) { // "É para te lembrar de “consulta no dr Paulo”?"
    const c = /^(?:pode (?:mandar|salvar|anotar)|anota|salva|manda)(?: ai)?[\s.!]*$/.test(normChars(text).trim()) ? 'sim' : lerSeSemanal(text);
    const mas = c === 'sim' ? null : parseWhen(String(text ?? '').replace(/^\s*(?:sim|isso|s|pode(?: ser)?|ok|claro|n[ãa]o|n)[\s,.!]+(?:(?:mas|s[óo] que|por[ée]m)[\s,]+)?/i, ''), now); // "sim, mas às 11h"
    if (c === 'sim') p.assunto = { ...p.assunto, pronto: p.assunto.confirma };
    else if (mas?.ok && !cleanBody(mas.text)) p.assunto = { ...trocarQuando(p.assunto, mas, now), pronto: p.assunto.confirma };
    else { // "não, é o pix da rifa", "pix da rifa"
      const outroNome = String(text ?? '').replace(/^\s*(?:n[ãa]o|n|errado|nada disso)[\s,.!]+(?:(?:é|eh|e)\s+)?/i, ''); const novo = lerAssunto(outroNome, now, cleanBody, p.assunto);
      if (!novo || novo.desiste) return novo ? { pronta: 'Ok, não criei o lembrete.' } : null;
      p.assunto = { ...p.assunto, confirma: null, ...(novo.confirma && outroNome !== String(text ?? '') ? { pronto: novo.confirma } : {}) }; text = outroNome;
    }
  }
  if (p.quando || p.assunto) { // "quando devo te lembrar de X?" e "do que devo te lembrar?"
    const r = p.quando ? mesmoPedido && !p.quando.frase ? { at: outro.at, repeat: outro.repeat ?? null } : lerQuando(text, p.quando, now, cleanBody, (f) => parseReminderRequest(f, now)) : p.assunto.pronto ? { text: p.assunto.pronto } : lerAssunto(outro?.text ? `de ${outro.text}` : text, now, cleanBody, p.assunto);
    if (!r) { if (!semEnfeite(text)) diasPendentes.set(userId, p); return null; } // só uma risada ou um emoji: a pergunta continua aberta
    if (r.desiste) return { pronta: 'Ok, não criei o lembrete.' };
    if (r.quando) { // veio o dia ou a hora, e ainda falta o assunto: o quando fica guardado
      const assunto = trocarQuando(p.assunto, r.quando, now);
      diasPendentes.set(userId, { ...p, assunto }); return { pronta: `Certo, **${assunto.repeat ? describeRepeat(assunto.repeat) : describeWhen(new Date(assunto.at), now)}**. E do que eu te lembro?` };
    }
    if (r.denovo) { diasPendentes.set(userId, p.quando ? { ...p, quando: { ...p.quando, ...(r.frase ? { frase: r.frase } : {}), ...(r.hora ? { hora: r.hora } : {}), ...(r.numero ? { numero: r.numero } : {}) } } : p); return { pronta: r.denovo }; }
    if (r.confirma) { diasPendentes.set(userId, { ...p, assunto: { ...p.assunto, confirma: r.confirma } }); return { pronta: `É para te lembrar de “${r.confirma}”${p.assunto.at ? ` **${p.assunto.repeat ? describeRepeat(p.assunto.repeat) : describeWhen(new Date(p.assunto.at), now)}**` : ''}? Responde “sim” que eu gravo.` }; }
    if (r.completo) return { texto: r.completo, pedido: null };
    if (p.assunto && !p.assunto.at) { // "cria um lembrete" + "pagar a luz": agora falta o quando
      if (r.hora) return { texto: `me lembra ${dmaHm(r.hora)} de ${r.text}`, pedido: { action: 'add', text: r.text, at: r.hora, repeat: null } };
      const inteiro = parseReminderRequest(`me lembra de ${r.text}`, now); if (inteiro && inteiro.action !== 'ask-when') return { texto: `me lembra de ${r.text}`, pedido: inteiro };
      return { texto: `me lembra de ${r.text}`, pedido: { action: 'ask-when', text: r.text } };
    }
    const { at, repeat, doPeriodo } = p.quando ? r : r.hora ? naHora(p.assunto, r.hora, now) : { ...p.assunto, at: new Date(p.assunto.at) }; const assunto = r.text ?? p.quando.text;
    return { texto: `me lembra ${dmaHm(at)} de ${assunto}`, pedido: { action: 'add', text: assunto, at, repeat: repeat ?? null, ...(doPeriodo ? { doPeriodo } : {}) } };
  }
  if (s) {
    const so = RE_SO_UM_DIA.exec(semEnfeite(text)); // "só na quinta"
    const r = so ? { nao: true } : respostaSemanal(text, s, now);
    if (r?.agradeceu && p.insistiu) return null;
    if (r?.denovo !== undefined) { diasPendentes.set(userId, { ...p, insistiu: r.agradeceu }); return { pronta: `${r.agradeceu ? 'Ainda não gravei. ' : r.denovo}${perguntaSeSemanal(s)}` }; }
    if (r?.nao && s.diario) return { pronta: `Então me pede com um dia só, por exemplo: “me lembra amanhã às ${doisDig(s.repeat.hour)}:${doisDig(s.repeat.minute)} de ${s.text}”. Ainda não gravei nada.` };
    if (r?.nao) return { pronta: `Então me pede um dia de cada vez, por exemplo: “me lembra ${so ? DIA_INTEIRO[so[1].slice(0, 3)] : s.dias.split(/,| e /)[0]} às ${doisDig(s.repeat.hour)}:${doisDig(s.repeat.minute)} de ${s.text}”. Ainda não gravei nada.` };
    if (!r) return null;
    return { texto: `me lembra ${describeRepeat(r.repeat)} de ${s.text}`, pedido: { action: 'add', text: s.text, at: primeiraVez(r.repeat, now, r.comeca), repeat: r.repeat } };
  }
  const r = lerDiaQueFaltava(text, p.falta, now);
  if (r?.falta) { diasPendentes.set(userId, { ...p, falta: r.falta }); return { pronta: r.text }; }
  if (!r) { // "terça depois do almoço": a conversa responde, e a pergunta continua aberta para o "terça" seguinte
    if (String(text ?? '').length <= 40 && !/\?/.test(text) && RE_FALA_DE_DIA.test(normChars(text))) diasPendentes.set(userId, p);
    return null;
  }
  // o assunto já foi separado: não é lido de novo ("ver o jogo de amanhã" não pode brigar com a data nem virar dois lembretes)
  return { texto: `me lembra ${dmaHm(r.at)}${p.text ? ` de ${p.text}` : ''}`, pedido: p.text ? { action: 'add', text: p.text, at: r.at, repeat: null, ...(r.doPeriodo ? { doPeriodo: r.doPeriodo } : {}) } : null };
}

// ── Correção do último lembrete ──
// Nos 10 minutos seguintes a criar um lembrete, a MESMA pessoa que manda "não é para ser amanhã", "não, é dia 4", "muda para as 19h" ou
// "errado, ..." está CORRIGINDO esse lembrete: ele é alterado (nunca se cria um segundo). Sem horário novo legível, pergunta "Para quando, então?"
// e a resposta seguinte altera o mesmo lembrete. O estado é por pessoa e vive na memória do processo (como o desfazer da Fase D).
export const JANELA_CORRECAO_MS = 10 * 60_000;
// Garantias: só lembrete da MESMA pessoa (o do dono é o sem userId; o de outra pessoa nunca), criado na MESMA conversa (DM x canal; "desconhecido" não prova
// diferença), de uma vez só (repetição nunca) e ainda no futuro. Mais de um candidato na janela: pergunta qual. "Cancela o lembrete" é o fluxo de cancelamento.
const ultimosLembretes = new Map(); // userId -> [{ id, texto, em, conv, doPeriodo }] (até 5, os da janela). `doPeriodo`: 'semana' ou 'mes' quando o dia foi dito com o período ("terça da semana que vem")
const correcoesPendentes = new Map(); // userId -> { expira, id }   ("Para quando, então?")
const escolhasPendentes = new Map(); // userId -> { expira, ids, bruto }   ("Qual deles?")

/** A conversa de onde veio o pedido: 'dm' (qualquer DM da pessoa), 'guild:<canal>' ou 'desconhecido' (sem canal informado). */
export function conversaDoPedido({ guildId = null, channelId = null } = {}) {
  if (guildId) return channelId ? `guild:${channelId}` : 'desconhecido';
  return channelId ? 'dm' : 'desconhecido';
}
const mesmaConversa = (a, b) => a === 'desconhecido' || b === 'desconhecido' || a === b;

/** Guarda o lembrete recém-criado por esta pessoa. O que se repete não é corrigido por aqui; entra (`repete`) para "muda para toda segunda", dito logo depois dele, não cair no anterior. */
export function registrarUltimoLembrete(userId, r, now = new Date(), conv = 'desconhecido', doPeriodo = null) {
  if (!userId || !r) return;
  const k = String(userId); const t = new Date(now).getTime();
  const lista = (ultimosLembretes.get(k) || []).filter((e) => t - e.em <= JANELA_CORRECAO_MS && e.id !== r.id);
  lista.push({ id: r.id, texto: r.text, em: t, conv: String(conv || 'desconhecido'), doPeriodo, ...(r.repeat ? { repete: true } : {}) });
  ultimosLembretes.set(k, lista.slice(-5));
  correcoesPendentes.delete(k); escolhasPendentes.delete(k);
}
export function limparCorrecoesParaTestes() { ultimosLembretes.clear(); correcoesPendentes.clear(); escolhasPendentes.clear(); }

const RE_REJEICAO = /\b(?:e|era|eh) (?:para|pra) (?:o lembrete |ele |isso )?ser\b/;
// Só é correção quando o que vem depois PARECE um dia ou horário ("é amanhã", "19h", "dia 4", "daqui a 2 horas"); "e amanhã eu viajo" ou "não, 10 pessoas" não.
const RE_SO_HORA = /^(?:(?:la )?(?:as|pelas)\s+\S|(?:ao )?meio[- ]?dia|(?:a )?meia[- ]?noite|\d{1,2}\s*[h:])/;
const RE_INICIO_QUANDO = /^(?:(?:o|no|na|em|as|a|ao|para|pra|pro|p)\s+)*(?:\d|amanha|hoje|depois de amanha|dia\b|meio[ -]?dia|meia[ -]?noite|(?:de |pela |a )?(?:manha|tarde|noite)\b|cedo|daqui|vespera|(?:segunda|terca|quarta|quinta|sexta|sabado|domingo)\b|(?:proxim|semana|mes\b|fim de semana|final de semana)|uma? |duas? |tres |quatro |cinco |seis |sete |oito |nove |dez |onze |doze )/;
const RE_RELEVANTE = /lembrete|\bser\b|\bdia\b|\bhora|\d|\b(?:manha|tarde|noite|madrugada)\b|\be meia\b|amanha|hoje|vespera|anterior|segunda|terca|quarta|quinta|sexta|sabado|domingo|antes|evento|depois/;

// "não, às 20h eu tenho jogo", "não, amanhã eu vou no médico": o que sobra depois do dia é outra frase, e não a hora certa do lembrete
const SO_EXPLICA = '(?:(?:que|ja|so|te|me|lhe|tinha|tava|estava|nao) )*(?:disse|dito|falei|falado|pedi|pedido|avis(?:ei|ado)|quis|quero|queria|prefiro|acho|err(?:ei|ado)|engan(?:ei|ado)|confund(?:i|ido)|troquei|mud(?:ei|ou|aram)|combin(?:ei|ou|amos|ado)|(?:coloquei|botei|marquei|escrevi|digitei|mandei)(?: \\S+)? errado)';
const RE_OUTRA_FRASE = new RegExp(`^(?:(?:eu|a gente|nos|ele|ela|eles|elas) (?!${SO_EXPLICA}(?![a-z]))[a-z]|(?:tem(?! que ser)|tenho|vou|vai ter|estou|to) )`);

/** Só o dia da semana ("na quarta": 'semana') ou só o dia do mês ("dia 12": 'mes')? null = a data veio inteira, ou só a hora. */
function soDoPeriodo(limpa) {
  const soDaSemana = new RegExp(`^(?:(?:no|na|o|a|em|para|pra|p)\\s+)*${DIA_DITO}(?!\\s+(?:que|q)\\s+vem)`).test(limpa) && !/\b(?:semana|mes|dia|proxim)|\//.test(limpa);
  return soDaSemana ? 'semana' : /^(?:(?:no|o|em|para|pra|p)\s+)*dia \d{1,2}(?![\d/]| de )/.test(limpa) && !/\b(?:mes|semana)\b/.test(limpa) ? 'mes' : null;
}

/** Lê uma frase de correção. @returns {null | { w: parseWhen-ok | null, conflito?: string }}  (w null = corrigiu, mas não disse para quando) */
function reconhecerCorrecao(bruto, now) {
  const raiz = String(bruto ?? '').split(/\r?\n/)[0].replace(/^\s*@?yui[\s,:;!-]+/i, '').trim().toLowerCase();
  const head = normChars(raiz).trim();
  if (!head || head.length > 220) return null;
  let m; let tipo; let rest;
  if ((m = /^(?:nao|nn|ops|errado|errada|errou|errei|incorreto|calma|espera|opa)\b[\s,.!:;-]*(.*)$/.exec(head))) { tipo = 'neg'; rest = m[1]; }
  else if ((m = /^na (?:verdade|vdd)\b[\s,.!:;-]*(.*)$/.exec(head))) { tipo = 'verdade'; rest = m[1]; }
  else if ((m = /^(?:entao[ ,]+)?(?:muda|mude|troca|troque|altera|altere|corrige|corrija|remarca|remarque|ajusta|ajuste|conserta|conserte)\b(?: (?:isso|ele|esse|o lembrete|o ultimo lembrete|o lembrete que voce criou))*[\s,]*(?:(?:para|pra|pro|p) )?(.*)$/.exec(head))) { tipo = 'muda'; rest = m[1]; }
  // "é amanhã" só vale com o "é" acentuado (ou "eh"): o "e" solto é a conjunção ("e amanhã eu viajo")
  else if ((m = /^(?:(?:o )?lembrete )?(?:era|seria|deveria ser|devia ser|deve ser|tem que ser|tinha que ser|eh|\u00e9)\s+(?:(?:para|pra|no|na|em) )?(.*)$/.exec(raiz))) { tipo = 'era'; rest = normChars(m[1]); }
  else return null;
  rest = rest.replace(/[?!.\s]+$/, '').trim();
  if (!rest || !RE_RELEVANTE.test(rest)) return null;
  if (/\b(?:cancel\w*|apag\w*|delet\w*|exclu\w*|remov\w*|esquec\w*|desfa\w*)\b/.test(rest)) return null; // "cancela o lembrete" é o fluxo de cancelamento, não correção
  if (tipo !== 'neg' && /\?\s*$/.test(String(bruto))) return null;
  const rejeicao = RE_REJEICAO.test(rest);
  const separar = (t) => t.split(/\s*[,;]\s*|\s+mas\s+|\s+e sim\s+/).map((p) => p.trim()).filter(Boolean);
  let partes = separar(rest);
  // "não é segunda, é quinta": sem a vírgula depois do "não", o primeiro é o que NÃO vale
  if (partes.length > 1 && /^(?:nao|nn) (?:e|eh|era)\b/.test(head) && RE_INICIO_QUANDO.test(partes[1].replace(/^(?:e|eh|era|sim)\s+/, ''))) partes.shift();
  // uma repetição: "muda para toda segunda, quarta e sexta às 7h" (a vírgula é da lista), "não, é toda terça e quinta mas às 20h"
  const repete = (t) => { const w = parseWhen(t.replace(/^(?:(?:e|eh|é|era|sim|so|só|para|pra)\s+)+/, '').replace(/\s+mas\s+/g, ' '), now, { soRepete: true }); return w.ok && w.repeat && !w.text.replace(/[\s,;.:!–—-]+/g, '') ? w : null; };
  const desabafo = tipo === 'era' && (/\bsanto\b/.test(rest) || /(?:\.{2,}|…)\s*$/.test(bruto)); // "é todo santo dia...": reclama, não corrige
  if (/^(?:nao|nn) (?:e|eh|era)\b/.test(head)) { // "não é toda terça, é toda quinta": o que está junto do "não" é o que NÃO vale
    const certa = (/^.*?(?:[,;]\s*(?:é|eh|mas|e sim|sim|só|so)|\s(?:mas|e sim))\s+(.*)$/.exec(raiz) ?? /^[^,;]*[,;]\s*(.*)$/.exec(raiz))?.[1];
    const w = certa ? repete(certa.replace(/[?!.\s]+$/, '')) : null;
    if (w) return { w, so: null };
    if (!certa && repete(rest)) return { w: null }; // "não é todo dia": pergunta para quando é
    if (certa && trechosDeDias(normChars(certa)).length) partes = separar(normChars(certa).replace(/[?!.\s]+$/, '')); // "não é segunda e quarta, é terça e quinta"
  } else if (!rejeicao && !desabafo) { const w = repete(rest); if (w) return { w, so: null }; }
  for (const [i, parte] of partes.entries()) {
    let limpa = parte.replace(/^(?:ele |o lembrete |isso )?(?:devera ser|deve ser|tem que ser|tinha que ser|deveria ser|devia ser|seria|era|e|eh|ser)?\s*(?:(?:para|pra) )?(?:(?:so|somente|apenas) )?/, '').trim();
    if (RE_SO_HORA.test(partes[i + 1] ?? '') && !/\d\s*[h:]|\bas\s/.test(limpa)) limpa = `${limpa} ${partes[i + 1]}`; // "não, quinta, às 10h"
    if (!limpa || (rejeicao && RE_REJEICAO.test(parte))) continue; // "não é para ser amanhã": o que vem depois do "ser" é o que NÃO vale
    if (!RE_INICIO_QUANDO.test(limpa)) continue; // não parece dia nem horário
    const w = parseWhen(limpa, now, { soRepete: true });
    if (w.ok && tipo !== 'muda' && RE_OUTRA_FRASE.test(normChars(w.text).trim())) continue;
    if (w.ok) { // só o dia da semana ("na quarta") ou só o dia do mês ("dia 12"): `aplicar` decide se é o da semana ou do mês do lembrete
      return { w, so: soDoPeriodo(limpa) };
    }
    if (w.reason === 'conflito') return { w: null, conflito: w.message, semanal: w.semanal };
    if (w.reason === 'dia-vago') return { w: null, conflito: w.pergunta, falta: w }; // "não, é semana que vem às 9h": pergunta o dia e corrige com a resposta
    if (w.reason === 'passado') return { w: null, passado: w.message }; // "não, é hoje às 10h" (já passou): é correção, mas o horário não serve
  }
  // não achou horário novo: só vale como correção se houve rejeição explícita, âncora ("no dia anterior ao evento") ou foi dito "lembrete"
  if (rejeicao || temAncoraNaConversa(rest, now) || (/lembrete/.test(rest) && tipo !== 'neg') || tipo === 'muda') return { w: null };
  return null;
}

/** O dia ou a hora dita (texto de lerCorrecaoFalada), completada com o que o lembrete `r` já tem: "hoje" mantém a hora, e "às oito" é da mesma parte do dia. */
function lerComOLembrete(quando, r, now) {
  const fz = fusoDoDono(); const atual = partesNoFuso(new Date(r.at), fz); const [data, hora] = dmaHm(new Date(r.at)).split(' às ');
  const ler = (texto) => ({ texto, w: parseWhen(texto, now, { soRepete: true }) });
  if (/^(?:para )?hoje$/.test(quando)) return ler(`hoje às ${hora}`);
  if (/^(?:(?:n?a|de|da|pela) )?(?:manha|tarde|noite)$/.test(quando)) return ler(`${data} de ${quando.split(' ').pop()}`);
  const puro = ler(quando);
  // "sábado às dez" é lido como num pedido novo; a parte do dia do lembrete só vale para o mesmo dia ou quando a hora veio sozinha
  return puro.w.ok && !puro.w.repeat && puro.w.hasDay !== false && !mesmaData(partesNoFuso(puro.w.at, fz), atual) ? puro : ler(comHoraDaMesmaParte(quando, atual.hora));
}
const mesmaData = (a, b) => a.dia === b.dia && a.mes === b.mes && a.ano === b.ano;
/** O que foi lido é o dia ou a hora que o lembrete já tem? */
function jaEsta(w, r) {
  if (!w.ok || w.repeat) return false;
  const [novo, atual] = [w.at, new Date(r.at)].map((x) => partesNoFuso(x, fusoDoDono()));
  return (w.hasDay === false || mesmaData(novo, atual)) && (w.hasTime === false || (novo.hora === atual.hora && novo.minuto === atual.minuto));
}

/**
 * O mesmo que `reconhecerCorrecao`, para a fala da chamada (correcaoFalada.js), com o lembrete `r` na mão: "não, às oito" num lembrete das 19h é às 20h; "não, é hoje" mantém a hora; e
 * "não é amanhã", num lembrete de amanhã, é o que NÃO vale.
 */
function reconhecerFalada(bruto, r, now, o) {
  const lido = lerCorrecaoFalada(bruto, now, o);
  if (!lido) return null;
  let { quando } = lido;
  if (lido.duvida) { // "às oito não às nove": o que o lembrete já tem é o que não vale
    const [a, b] = [jaEsta(lerComOLembrete(quando, r, now).w, r), jaEsta(lerComOLembrete(lido.negada, r, now).w, r)];
    if (a === b) return { w: null };
    if (a) quando = lido.negada;
  }
  const { w, texto } = lerComOLembrete(quando, r, now);
  if (w.ok) return lido.nega && jaEsta(w, r) ? { w: null } : { w, so: w.repeat ? null : soDoPeriodo(texto) };
  if (w.reason === 'conflito') return { w: null, conflito: w.message, semanal: w.semanal };
  if (w.reason === 'dia-vago') return { w: null, conflito: w.pergunta, falta: w };
  return w.reason === 'passado' ? { w: null, passado: w.message } : null;
}

/** Escolhe, entre os candidatos, o que a pessoa apontou: pelo número ("2", "#2", "o lembrete 2") ou por uma palavra do assunto que só um deles tem. */
function escolherCandidato(bruto, candidatos) {
  const n = normChars(String(bruto ?? ''));
  const num = /(?:^|\D)#?(\d{1,6})(?:\D|$)/.exec(n);
  if (num) return candidatos.find(({ r }) => r.id === Number(num[1])) || null;
  const porTexto = candidatos.filter(({ r }) => normChars(r.text).split(/\s+/).filter((w) => w.length >= 4 && w !== 'para').some((w) => n.includes(w)));
  return porTexto.length === 1 ? porTexto[0] : null;
}
const palavrasDe = (x) => normChars(String(x ?? '')).split(/[^a-z0-9]+/).filter(Boolean);
const LIGA = new Set('a o as os um uma uns umas e de do da dos das no na nos nas em com por pra pro pras pros para que meu minha meus minhas seu sua ao'.split(' '));
const APONTA = new Set('eh esse essa aquele aquela lembrete aviso muda mudar troca trocar corrige corrigir quero queria pode ser acho yui ah hum so mesmo sim favor tem'.split(' '));
/** O mesmo, na chamada, onde quem ouve "qual deles?" também pode mudar de assunto: a frase INTEIRA precisa apontar ("o do pão", "o primeiro", "o de sexta", "o das nove"). */
function escolherFalando(bruto, candidatos, now) {
  const ditas = palavrasDe(bruto); const ditoDeFato = ditas.filter((w) => !LIGA.has(w) && !APONTA.has(w));
  if (!ditas.length || ditas.length > 12) return null;
  const so = (l) => (l.length === 1 ? l[0] : null);
  if (!ditoDeFato.length) return null;
  const ordem = { primeiro: 0, segundo: 1, terceiro: 2, ultimo: candidatos.length - 1 };
  if (ditoDeFato.length === 1 && Object.hasOwn(ordem, ditoDeFato[0])) return candidatos[ordem[ditoDeFato[0]]] ?? null;
  if (ditoDeFato.length === 1 && /^\d+$/.test(ditoDeFato[0])) return candidatos.find(({ r }) => r.id === Number(ditoDeFato[0])) ?? null;
  const porTexto = so(candidatos.filter(({ r }) => { const dele = new Set(palavrasDe(r.text)); return ditoDeFato.every((w) => dele.has(w)); }));
  if (porTexto) return porTexto;
  const m = /^(?:(?:e|eh|ah|hum|yui|quero|muda|acho que|pode ser|sim)[\s,]+)*(?:[oa]|ess[ea]|aquel[ea])(?: (?:lembrete|aviso))? (?:que (?:e|eh) )?(d[aeo]s?|no|na|para|pra) (.+)$/.exec(normChars(String(bruto)).trim());
  const quando = m ? lerCorrecaoFalada(`${/^das?$/.test(m[1]) ? 'as ' : ''}${m[2]}`, now, { resposta: true })?.quando ?? lerCorrecaoFalada(m[2], now, { resposta: true })?.quando : null;
  return quando ? so(candidatos.filter(({ r }) => { const { w, texto } = lerComOLembrete(quando, r, now); return jaEsta(w, r) || (soDoPeriodo(texto) === 'semana' && w.hasTime === false && partesNoFuso(w.at, fusoDoDono()).semana === partesNoFuso(new Date(r.at), fusoDoDono()).semana); })) : null;
}
/** Os dois textos falam da mesma coisa? Tudo o que um diz (fora a ligação) está no outro: "ligar pro banco" não é "ligar para o dentista", nem a conta de água é a de luz. */
function mesmoAssunto(a, b) {
  const [p, q] = [a, b].map((x) => new Set(palavrasDe(x).filter((w) => !LIGA.has(w)))).sort((x, y) => x.size - y.size);
  return p.size ? [...p].every((w) => q.has(w)) : q.size === 0 && normChars(String(a)).trim() === normChars(String(b)).trim();
}

// o que pode cercar o dia na resposta ("pode ser na sexta então", "coloca para quinta"); com mais que isso, é outro assunto
const RE_SO_RESPOSTA = /^(?:[\s,;.:!?()–—-]|\b(?:e|eh|sim|nao|so|somente|apenas|pode|ser|deixa|coloca|bota|poe|marca|muda|passa|remarca|quero|queria|prefiro|melhor|acho|que|entao|ai|mesmo|msm|por|favor|pfvr?|pf|no|na|em|de|do|da|das|dos|o|a|os|as|um|umas?|para|pras?|pros?|pelas?|la|ele|isso|lembrete|yui|ta|bom|ok|certo|beleza|blz|vai|fica|ficar|seria|talvez|tipo|dia|data|hora|horario|mas|n?ess[ae]|n?est[ae]|n?outr[ao]|feira|deixar|colocar|botar|marcar|mudar|passar|remarcar|agenda|transferir?|transfere|antecipa|combinado|fechado|show|viu|sem falta|tranquilo|gentileza|mesm[ao]|jog[ae]r?|troc[ae]r?|puxar?|adiar?|avis[ae]r?|lembr[ae]r?|me|mim|eu|seja|fosse|era|vamos|vamo|bora|ah|ahn?|hu?m+|opa|ne|rs+|otimo|perfeito|joia|valeu|vlw|obrigad[oa]|k{2,})\b)*$/;
const quandoAvisa = (r, now) => (r.repeat ? `${describeRepeat(r.repeat)} (a primeira, ${describeWhen(r.at, now)})` : describeWhen(r.at, now));

/**
 * Trata a correção do último lembrete desta pessoa (ou a resposta ao "Para quando, então?" / "Qual deles?"). @returns {string|null} a resposta pronta, ou null (não é correção).
 * `store` é o armazenamento SEM filtro: o dono dos lembretes é conferido aqui (`ownerView`: o do dono é o sem userId; o de outra pessoa nunca é tocado).
 * Da chamada de voz vêm `falada` (a frase é lida por correcaoFalada.js, e o lembrete que se repete também pode mudar), `logo` (foi a fala logo depois de ela confirmar: é do último que se
 * fala) e `assunto` (a IA ia criar um lembrete com este assunto e esta hora, mas a pessoa só estava corrigindo: muda o que já existe).
 */
function tratarCorrecao({ text, userId, store, now, ownerView = false, conv = 'desconhecido', falada = false, logo = false, assunto = null }) {
  const t = new Date(now).getTime();
  const solta = () => { ultimosLembretes.delete(userId); correcoesPendentes.delete(userId); escolhasPendentes.delete(userId); return null; };
  const meu = (r) => (ownerView ? !r.userId : String(r.userId ?? '') === userId);
  const candidatos = []; const repetem = [];
  for (const e of ultimosLembretes.get(userId) || []) {
    if (t - e.em > JANELA_CORRECAO_MS) continue;
    const r = store.get?.(e.id);
    const daVoz = falada || assunto;
    if (e.repete && !daVoz) { if (r?.repeat && meu(r)) repetem.push(e); continue; }
    if (r && r.text === e.texto && meu(r) && (!r.repeat || e.virou || daVoz) && Date.parse(r.at) > t) candidatos.push({ e, r });
  }
  if (!candidatos.length) return solta();
  ultimosLembretes.set(userId, [...candidatos.map((c) => c.e), ...repetem].sort((a, b) => a.em - b.em));
  const daConversa = candidatos.filter(({ e }) => mesmaConversa(e.conv, conv));
  if (!daConversa.length) return null; // criado em outra conversa: não é desta
  const bruto = String(text ?? '').trim();
  if (!bruto || bruto.length > 300) return null;
  const lido = falada ? lerCorrecaoFalada(bruto, now) : null; // "não, me lembra às 20h" é correção, não um pedido novo
  const pedido = lido ? null : parseReminderRequest(bruto, now);
  if (pedido && ['cancel', 'snooze', 'list', 'resend', 'discard', 'agenda'].includes(pedido.action)) return null; // comando explícito: fluxo normal
  // o último foi "toda terça às 19h" e veio "muda para toda segunda": é dele que a pessoa fala, e o anterior (de uma vez só) só muda se ela disser qual é
  const citado = () => candidatos.some(({ r }) => new RegExp(`(?:#|\\blembrete )${r.id}\\b`).test(normChars(bruto)) || normChars(r.text).split(/\s+/).some((w) => w.length >= 4 && normChars(bruto).includes(w)));
  if (repetem.some((e) => mesmaConversa(e.conv, conv) && e.em >= Math.max(...daConversa.map((c) => c.e.em))) && !correcoesPendentes.has(userId) && !escolhasPendentes.has(userId) && !citado()) return null;

  let alvo = null; let brutoEfetivo = bruto;
  const esc = escolhasPendentes.get(userId);
  if (esc) {
    escolhasPendentes.delete(userId);
    if (t <= esc.expira) {
      const escolhido = (falada ? escolherFalando : escolherCandidato)(bruto, daConversa.filter(({ r }) => esc.ids.includes(r.id)), now);
      if (escolhido) { alvo = escolhido; brutoEfetivo = esc.bruto; }
      else if (/^(?:nenhum|nao|deixa|deixa pra la|esquece|melhor nao)[\s.!]*$/.test(normChars(bruto).trim())) return 'Ok, deixei os lembretes como estavam.';
    }
  }
  const pend = correcoesPendentes.get(userId);
  if (!alvo && pend) alvo = daConversa.find(({ r }) => r.id === pend.id) || null;
  const reconhecer = (frase, r) => (falada ? reconhecerFalada(frase, r, now) : reconhecerCorrecao(frase, now));
  if (assunto) {
    alvo = daConversa.filter(({ r }) => mesmoAssunto(r.text, assunto)).at(-1) ?? null;
    if (!alvo) return null;
  }
  if (!alvo) {
    if (daConversa.length === 1 || (falada && logo)) alvo = daConversa.at(-1);
    else {
      if (falada ? !lido : !reconhecerCorrecao(bruto, now)) return null;
      escolhasPendentes.set(userId, { expira: t + JANELA_CORRECAO_MS, ids: daConversa.map(({ r }) => r.id), bruto });
      if (falada) return `Você criou mais de um lembrete agora há pouco: ${daConversa.map(({ r }) => `${r.text}, ${quandoAvisa(r, now)}`).join('; ')}. Qual deles eu mudo?`;
      return `Você criou mais de um lembrete nos últimos 10 minutos. Qual devo corrigir? Responda com o número:\n${daConversa.map(({ r }) => `- #${r.id} (${r.text}) — ${quandoAvisa(r, now)}`).join('\n')}`;
    }
  }
  const r = alvo.r;
  const horaDita = pend?.id === r.id ? pend.hora : null; // "muda para terça e quinta às 7h" e, depois, "só quinta": às 7h

  const aplicar = (w, so = null) => {
    const fz = fusoDoDono();
    if ((falada || assunto) && r.repeat && !w.repeat && w.hasDay !== false) { // "não, é quinta", num que é toda terça: uma vez só ou toda quinta?
      correcoesPendentes.set(userId, { expira: t + JANELA_CORRECAO_MS, id: r.id });
      return `O lembrete #${r.id} (${r.text}) se repete: ${describeRepeat(r.repeat)}. Me diz a repetição nova inteira, por exemplo: “toda quinta às 19h”.`;
    }
    if (horaDita && (w.hasTime === false || w.horaPadrao)) { const p = partesNoFuso(w.at, fz); w = { ...w, at: instanteNoFuso(p.ano, p.mes, p.dia, horaDita.hour, horaDita.minute, fz), hasTime: true, horaPadrao: false, ...(w.repeat ? { repeat: { ...w.repeat, ...horaDita } } : {}) }; }
    let at = w.at; let doPeriodo = w.doPeriodo ?? (w.hasDay === false ? alvo.e.doPeriodo : null);
    // "terça" (da semana que vem) e depois "não, é na quarta": a quarta é a da semana do lembrete, não a que chega antes
    // e "não, é dia 12", depois de "dia 10 do mês que vem", é o dia 12 daquele mês. Num lembrete marcado sem o período, vale o que chega antes.
    if (so && so === alvo.e.doPeriodo && Date.parse(r.at) > at.getTime()) {
      const p = partesNoFuso(new Date(r.at), fz); const novo = partesNoFuso(at, fz);
      const d = so === 'semana' ? somarDias(p, (novo.semana + 6) % 7 - (p.semana + 6) % 7) : novo.dia <= diasNoMes(p.ano, p.mes) ? { ...p, dia: novo.dia } : novo;
      at = instanteNoFuso(d.ano, d.mes, d.dia, novo.hora, novo.minuto, fz); w = { ...w, at }; doPeriodo = so;
    }
    if (w.hasDay === false || w.hasTime === false) { // corrige só o que foi dito: "muda para as 19h" mantém o dia; "é dia 4" mantém a hora
      const antes = partesNoFuso(new Date(r.at), fz); const novo = partesNoFuso(w.at, fz);
      const dia = w.hasDay === false ? antes : novo; const hora = w.hasTime === false ? antes : novo;
      at = instanteNoFuso(dia.ano, dia.mes, dia.dia, hora.hora, hora.minuto, fz);
    }
    if (at.getTime() <= t) {
      correcoesPendentes.set(userId, { expira: t + JANELA_CORRECAO_MS, id: r.id });
      return `Esse horário (${describeWhen(at, now)}) já passou. Para quando devo remarcar o lembrete #${r.id}?`;
    }
    if (!w.repeat && !r.repeat && at.getTime() === Date.parse(r.at)) { // nada mudou: dizer "Corrigido!" esconderia que eu não entendi
      correcoesPendentes.set(userId, { expira: t + JANELA_CORRECAO_MS, id: r.id });
      return `O lembrete #${r.id} (${r.text}) já está para **${quandoAvisa(r, now)}**. Se era outro dia ou outra hora, me diz qual.`;
    }
    let repeat = null;
    if (w.repeat) ({ repeat, at } = repeticaoPara(w, r, now));
    else if (r.repeat && w.hasDay === false) { const p = partesNoFuso(w.at, fz); repeat = { ...r.repeat, hour: p.hora, minute: p.minuto }; at = primeiraVez(repeat, now); } // "muda para as 20h", no que passou a se repetir
    if (!at) { correcoesPendentes.set(userId, { expira: t + JANELA_CORRECAO_MS, id: r.id }); return `Nesse horário não sobra nenhuma vez${repeat?.until ? ` até ${repeat.until.split('-').reverse().join('/')}` : ''}. Para quando devo remarcar o lembrete #${r.id}?`; }
    const upd = store.reschedule(r.id, at, { contar: false, repeat, umaVez: !repeat }); // corrigir o horário que eu entendi errado não é adiar
    if (!upd) return solta();
    correcoesPendentes.delete(userId);
    ultimosLembretes.set(userId, [...(ultimosLembretes.get(userId) || []).filter((e) => e.id !== r.id), { ...alvo.e, em: t, doPeriodo, virou: Boolean(repeat) }]); // `virou`: passou a se repetir na correção, e ainda dá para corrigir de novo
    return `Corrigido! O lembrete #${upd.id} (${upd.text}) agora avisa **${quandoAvisa(upd, now)}**. Não criei outro.`;
  };

  // a pergunta sobre este lembrete, com o que a resposta curta quer dizer ("terça", "sim")
  const semanalDele = (s) => { const w = s ? parseWhen(s.frase, now) : null; return w?.ok && w.repeat ? { dias: s.dias, text: r.text, repeat: repeticaoPara(w, r, now).repeat, conta: w.conta, comeca: w.comeca ?? null } : null; };
  const perguntar = (texto, o, expira = t + JANELA_CORRECAO_MS) => {
    const s = semanalDele(o.semanal);
    correcoesPendentes.set(userId, { expira, id: r.id, ...o, ...(s ? { hora: { hour: s.repeat.hour, minute: s.repeat.minute } } : {}) });
    return s ? perguntaSeSemanal(s) : texto;
  };
  if (pend && pend.id === r.id) {
    correcoesPendentes.delete(userId);
    if (t > pend.expira) return null;
    if (/^(?:nao|deixa|deixa pra la|esquece|melhor nao|cancela)[\s.!]*$/.test(normChars(bruto).trim())) return `Ok, deixei o lembrete #${r.id} como estava.`;
    if (pedido) return null; // é um pedido novo: segue o fluxo
    const semanal = semanalDele(pend.semanal); // "terça e quinta" -> "é toda semana?" -> "sim"
    const resp = semanal && respostaSemanal(bruto, semanal, now);
    if (resp?.agradeceu && pend.insistiu) return null;
    if (resp?.denovo !== undefined) { correcoesPendentes.set(userId, { ...pend, insistiu: resp.agradeceu }); return `${resp.agradeceu ? 'Ainda não mudei. ' : resp.denovo}${perguntaSeSemanal(semanal)}`; }
    if (resp?.nao) { correcoesPendentes.set(userId, { expira: pend.expira, id: r.id, hora: pend.hora }); return `Então ele fica num dia só. Em qual dia eu deixo o lembrete #${r.id}?`; }
    if (resp) return aplicar({ ok: true, repeat: resp.repeat, conta: resp.conta, comeca: resp.comeca, at: primeiraVez(resp.repeat, now, resp.comeca), hasDay: true, hasTime: true });
    const direta = falada && !pend.falta && !lido ? reconhecerFalada(bruto, r, now, { resposta: true }) : null; // "vinte horas", "dia cinco às oito"
    if (direta?.w) return aplicar(direta.w, direta.so);
    if (!reconhecer(bruto, r)) { // resposta direta ("dia 4 às 19h"); uma nova frase de correção segue abaixo
      const dito = pend.falta ? lerDiaQueFaltava(bruto, pend.falta, now) : null; // "terça", depois de "em que dia da semana que vem?"
      if (dito?.at) return aplicar(dito);
      if (dito) { correcoesPendentes.set(userId, { ...pend, falta: dito.falta }); return dito.text; }
      const w = parseWhen(bruto, now, { soRepete: true });
      if (w.ok && !RE_SO_RESPOSTA.test(normChars(String(w.text).replace(RE_CORTESIA, '$1')))) return null; // "todo dia eu acordo cedo", "show de sexta foi bom" é conversa
      if (w.ok) return aplicar(w);
      if (w.reason === 'conflito') return perguntar(w.message, { semanal: w.semanal }, pend.expira);
      if (w.reason === 'dia-vago') { correcoesPendentes.set(userId, { expira: pend.expira, id: r.id, falta: w }); return w.pergunta; }
      return null;
    }
  }
  const c = reconhecer(brutoEfetivo, r);
  if (!c) return null;
  if (c.conflito) return perguntar(c.conflito, { falta: c.falta ?? null, semanal: c.semanal });
  if (c.passado) { correcoesPendentes.set(userId, { expira: t + JANELA_CORRECAO_MS, id: r.id }); return `${c.passado} Para quando devo remarcar o lembrete #${r.id}?`; }
  if (!c.w) {
    correcoesPendentes.set(userId, { expira: t + JANELA_CORRECAO_MS, id: r.id });
    return `Para quando, então? Diga o dia e a hora do lembrete #${r.id} (${r.text}); por exemplo: “04/12 às 19h”.`;
  }
  return aplicar(c.w, c.so);
}

/** Estado da entrega (só com o cérebro separado): o dono vê o aviso incerto e o que fazer com ele. */
function entregaTag(r) {
  const estado = r?.entrega?.estado;
  if (estado === 'incerto') return ` ⚠️ **entrega incerta** (não sei se o aviso chegou): “reenvia o lembrete ${r.id}” ou “descarta o lembrete ${r.id}”`;
  if (estado === 'enviando') return ' ⏳ confirmando a entrega do aviso';
  return '';
}

function line(r, now) {
  const when = r.repeat ? `${describeRepeat(r.repeat)} (próximo: ${describeWhen(r.at, now)})` : describeWhen(r.at, now);
  return `**#${r.id}** · ${when} — ${r.fromOwner && r.userId ? `(para <@${r.userId}>) ` : ''}${r.text}${entregaTag(r)}`;
}

export function formatReminderList(items, now = new Date(), scope = null) {
  let list = items;
  if (scope === 'hoje' || scope === 'amanha') {
    const fuso = fusoDoDono();
    const hoje = partesNoFuso(now, fuso); // os dias são os do relógio do dono (um dia pode ter 23 ou 25 h se o fuso tiver horário de verão)
    const dia = (n) => { const d = somarDias(hoje, n); return inicioDoDia(d.ano, d.mes, d.dia, fuso); };
    const from = scope === 'hoje' ? dia(0) : dia(1);
    const to = scope === 'hoje' ? dia(1) : dia(2);
    list = items.filter((r) => { const t = Date.parse(r.at); return t >= (scope === 'hoje' ? 0 : from.getTime()) && t < to.getTime(); });
  }
  if (list.length === 0) return scope === 'hoje' ? 'Você não tem lembretes para hoje.' : scope === 'amanha' ? 'Você não tem lembretes para amanhã.' : 'Você não tem lembretes marcados.';
  const head = scope === 'hoje' ? 'Seus lembretes de hoje' : scope === 'amanha' ? 'Seus lembretes de amanhã' : 'Seus lembretes';
  return [`**${head}** (${list.length})`, ...list.slice(0, 30).map((r) => line(r, now)), ...(list.length > 30 ? [`… e mais ${list.length - 30}.`] : [])].join('\n');
}

export async function runReminderRequest({ text, store, now = new Date(), report = null, privado = false, isOwner = true, isOwnerId = () => false, audit = () => {}, aoMudar = null, deModelo = false, onCriado = null, onFaltaDia = null, onSeSemanal = null, onFaltaQuando = null, pedido = null }) {
  const req = pedido ?? parseReminderRequest(text, now, { deModelo }); // `pedido`: já lido pelo código (a resposta ao "em que dia?")
  if (!req) return null;
  if (req.action === 'agenda' && !isOwner) return null; // o resumo do dia é do dono
  try {
    if (req.action === 'resend' || req.action === 'discard') {
      // Recuperação controlada de um aviso com entrega INCERTA: só o dono, só para o que está incerto, sempre na auditoria.
      if (!isOwner) return 'Só o dono decide o que fazer com um aviso de entrega incerta.';
      const r = store.get(req.id);
      if (!r) return `Não achei o lembrete #${req.id}. Diga “meus lembretes” para ver os números.`;
      const estado = r.entrega?.estado;
      if (estado !== 'incerto') {
        return `O lembrete #${r.id} não está com a entrega incerta${estado === 'enviando' ? ' (ainda estou confirmando a entrega dele)' : ''}: não há o que ${req.action === 'resend' ? 'reenviar' : 'descartar'}.`;
      }
      const registrar = (event, data) => { try { audit(event, null, data); } catch { /* a auditoria nunca derruba a resposta */ } };
      if (req.action === 'resend') {
        const n = (Number(r.entrega.reenvio) || 0) + 1;
        store.setEntrega(r.id, { estado: 'pendente', reenvio: n, autorizadoEm: new Date(now).toISOString(), anterior: r.entrega.chave ?? null });
        registrar('reminder.reenvio_autorizado', { id: r.id, reenvio: n });
        try { aoMudar?.(); } catch { /* a próxima passada manda de qualquer jeito */ }
        return `Certo: vou mandar o aviso do lembrete #${r.id} de novo, uma vez, agora. Se o anterior tiver chegado, você vai vê-lo duas vezes.`;
      }
      store.complete(r.id, new Date(now).getTime());
      registrar('reminder.incerto_descartado', { id: r.id, repeat: Boolean(r.repeat) });
      return `Descartei o aviso incerto do lembrete #${r.id}${r.repeat ? '; ele continua valendo para a próxima vez' : ''}. Nada foi reenviado.`;
    }
    if (req.action === 'agenda') return report ? await report({ privado }) : 'O resumo do dia não está disponível agora.';
    if (req.action === 'list') return formatReminderList(store.list(), now, req.scope);
    if (req.target && req.action !== 'add') {
      if (!isOwner) return 'Eu só crio lembrete para você mesmo. Para você: “me lembra daqui 10 minutos de ...”.';
      if (req.action === 'ask-day') return `Ainda não gravei nada: falta o dia do lembrete de <@${req.target}>. ${req.falta.pergunta} Manda o pedido inteiro de novo com o dia, por exemplo “${req.falta.completo}”.`;
      return `Para lembrar <@${req.target}> preciso do horário e do assunto. Exemplo: “lembra o <@${req.target}> amanhã às 9h de ...”.`;
    }
    if (req.action === 'ask-when' && req.text && onFaltaQuando) {
      onFaltaQuando({ quando: { text: req.text, ...(req.frase ? { frase: req.frase } : {}) } });
      return req.frase ? `A que horas${/^acordar\b/.test(req.text) ? ' eu te acordo' : ''}? Pode responder só a hora, por exemplo: “às 7h”.` : `Quando devo te lembrar de “${req.text}”? Pode responder só o dia e a hora, por exemplo: “amanhã às 9h” ou “daqui a 2 horas”.`;
    }
    if (req.action === 'ask-text' && !req.target && onFaltaQuando) {
      onFaltaQuando({ assunto: { at: req.at ?? null, repeat: req.repeat ?? null, comHora: req.comHora === true } });
      if (!req.at) return 'Do que devo te lembrar? Pode responder só o assunto, por exemplo: “pagar a conta amanhã às 9h”.';
      return `Do que devo te lembrar **${req.repeat ? describeRepeat(req.repeat) : describeWhen(new Date(req.at), now)}**? Pode responder só o assunto, por exemplo: “pagar a conta”.`;
    }
    if (req.action === 'ask-when') return `Quando devo te lembrar${req.text ? ` de “${req.text}”` : ''}? Diga o horário, por exemplo: “me lembra amanhã às 9h ${req.text ? `de ${req.text}` : 'de pagar a conta'}” ou “daqui a 2 horas”.`;
    if (req.action === 'ask-text') return 'Do que devo te lembrar? Por exemplo: “me lembra amanhã às 9h de pagar a conta”.';
    if (req.action === 'conflict') {
      if (req.seSemanal && onSeSemanal) { onSeSemanal(req.seSemanal); return perguntaSeSemanal(req.seSemanal); }
      return req.message;
    }
    if (req.action === 'ask-day') {
      if (req.varios) return `Ainda não gravei nada, porque falta o dia de um dos lembretes. ${req.falta.message} Manda o pedido de novo com os dois dias.`;
      const sozinho = !req.falta.repete && !req.maisDeUm && !/\n/.test(req.text); // a resposta curta só vale quando há quem a espere (a conversa), o assunto é uma linha só e não se repete
      if (sozinho && onFaltaDia) { onFaltaDia(req); return `Ainda não gravei${req.text ? ` “${req.text}”` : ''}: falta o dia. ${perguntaDoDia(req.falta)}`; }
      return `Ainda não gravei nada: falta o dia. ${req.falta.pergunta} Manda o pedido inteiro de novo com o dia, por exemplo “${req.falta.completo}”.`;
    }
    if (req.action === 'error' && req.text && onFaltaQuando) onFaltaQuando({ quando: { text: req.text, hora: req.hora } }); // "amanhã" responde, na mesma hora pedida
    if (req.action === 'error') return /já passou/.test(req.message) ? `Não gravei nada: ${req.message} Para quando devo marcar?` : `Não consegui marcar: ${req.message}`;
    if (req.action === 'too-many-items') return `São muitos lembretes de uma vez (${req.total}). O limite é de 10 por pedido: por favor, divida em pedidos menores.`;
    if (req.action === 'add-multiple') {
      const criados = [];
      const falhas = [];
      for (const it of req.items) {
        try {
          let r;
          if (req.target && !isOwnerId(req.target)) {
            if (!isOwner) return 'Eu só crio lembrete para você mesmo (quem me pede). Para você: “me lembra daqui 10 minutos de ...”.';
            if (typeof store.addFor !== 'function') return 'Não consegui criar o lembrete para essa pessoa agora.';
            r = store.addFor(req.target, { text: it.text, at: it.at, repeat: it.repeat });
          } else {
            r = store.add({ text: it.text, at: it.at, repeat: it.repeat });
          }
          criados.push(r);
        } catch (err) {
          falhas.push({ text: it.text, motivo: err instanceof ReminderError ? err.message : 'erro ao salvar' });
        }
      }
      if (!criados.length && falhas.length) {
        return `Não consegui criar os lembretes: ${falhas[0].motivo}`;
      }
      const linhas = [];
      if (criados.length) {
        linhas.push(`Anotado! Criei ${criados.length} lembrete(s):`);
        for (const r of criados) {
          const quando = r.repeat ? `${describeRepeat(r.repeat)} (a primeira, ${describeWhen(r.at, now)})` : describeWhen(r.at, now);
          linhas.push(`• **#${r.id}** · **${quando}**: ${r.text}`);
        }
      }
      if (falhas.length) {
        linhas.push(`⚠️ Não consegui criar ${falhas.length} lembrete(s):`);
        for (const f of falhas) {
          linhas.push(`• ${f.text} (${f.motivo})`);
        }
      }
      linhas.push('-# Para ver: “meus lembretes”. Para cancelar um: “cancela o lembrete <número>”.');
      return linhas.join('\n');
    }
    if (req.action === 'add' && req.target && !isOwnerId(req.target)) {
      if (!isOwner) return 'Eu só crio lembrete para você mesmo (quem me pede). Para você: “me lembra daqui 10 minutos de ...”.';
      if (typeof store.addFor !== 'function') return 'Não consegui criar o lembrete para essa pessoa agora.';
      const r = store.addFor(req.target, { text: req.text, at: req.at, repeat: req.repeat });
      const quando = r.repeat ? `${describeRepeat(r.repeat)} (a primeira, ${describeWhen(r.at, now)})` : describeWhen(r.at, now);
      return `Anotado! Vou lembrar <@${req.target}> **${quando}**: ${r.text}\n-# Lembrete #${r.id} (o aviso vai por mensagem privada para ela, dizendo que foi você quem pediu). Para ver tudo: “meus lembretes”. Para cancelar: “cancela o lembrete ${r.id}”.`;
    }
    if (req.action === 'add') {
      const r = store.add({ text: req.text, at: req.at, repeat: req.repeat });
      try { onCriado?.(r, req); } catch { /* o registro da correção nunca derruba o pedido */ }
      if (!isOwner) return `Anotado! Vou te lembrar **${r.repeat ? `${describeRepeat(r.repeat)} (a primeira, ${describeWhen(r.at, now)})` : describeWhen(r.at, now)}**: ${r.text}\n-# Lembrete #${r.id}. O aviso vai por mensagem privada: deixe suas DMs abertas para mim. Para ver: “meus lembretes”.`;
      const quando = r.repeat ? `${describeRepeat(r.repeat)} (a primeira, ${describeWhen(r.at, now)})` : describeWhen(r.at, now);
      return `Anotado! Vou te lembrar **${quando}**: ${r.text}\n-# Lembrete #${r.id}. Aviso por mensagem privada aqui no Discord. Para ver: “meus lembretes”.`;
    }
    if (req.action === 'cancel') {
      if (req.all) { const n = store.removeAll(); return n ? `Pronto, apaguei ${n} lembrete(s).` : 'Você não tem lembretes para apagar.'; }
      if (req.id !== undefined) {
        const r = store.get(req.id);
        if (!r) return `Não achei o lembrete #${req.id}. Diga “meus lembretes” para ver os números.`;
        store.remove(req.id);
        return `Cancelei o lembrete #${r.id}: ${r.text}`;
      }
      const found = store.findByText(req.text);
      if (found.length === 0) return `Não achei nenhum lembrete com “${req.text}”. Diga “meus lembretes” para ver a lista.`;
      if (found.length > 1) return [`Achei ${found.length} lembretes parecidos; diga o número do que quer cancelar:`, ...found.slice(0, 10).map((r) => line(r, now))].join('\n');
      store.remove(found[0].id);
      return `Cancelei o lembrete #${found[0].id}: ${found[0].text}`;
    }
    if (req.action === 'snooze') {
      const r = store.get(req.id) ?? store.avisado?.(req.id); // o aviso convida a adiar: o lembrete que acabou de avisar também vale
      if (!r) return `Não achei o lembrete #${req.id}. Diga “meus lembretes” para ver os números.`;
      let w = parseWhen(req.when, now, { soRepete: true });
      // só a hora ("para 15h") de um lembrete de outro dia: vale o dia DELE, senão "adiar" traria o aviso para antes
      const marcado = new Date(r.at);
      if (w.ok && !w.hasDay && marcado > now && w.at < marcado) w = parseWhen(req.when, marcado);
      if (w.reason === 'dia-vago') return `Ainda não adiei: falta o dia. ${w.pergunta} Exemplo: “adia o lembrete ${r.id} para ${w.completo}”.`;
      if (!w.ok) return `Não entendi para quando adiar (${w.message}). Exemplos: “adia o lembrete ${r.id} por 30 minutos”, “adia o lembrete ${r.id} para amanhã às 9h”.`;
      if (w.repeat) { // "adia o lembrete 1 para toda terça e quinta às 19h": ele passa a se repetir
        const { repeat, at } = repeticaoPara(w, r, now); if (!at) return `Ainda não adiei. ${NAO_SOBRA}`;
        const upd = store.reschedule(r.id, at, { contar: false, repeat });
        return `Pronto! O lembrete #${upd.id} (${upd.text}) agora avisa **${quandoAvisa(upd, now)}**.`;
      }
      const upd = store.reschedule(r.id, w.at);
      return `Adiado! O lembrete #${upd.id} (${upd.text}) vai avisar **${describeWhen(upd.at, now)}**.`;
    }
  } catch (err) {
    if (err instanceof ReminderError) return err.message;
    throw err;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Ponto de entrada único para /yui, +yui e menção/DM (igual ao das listas).
// ---------------------------------------------------------------------------------------------
let sharedStore = null;
function defaultStore() {
  if (!sharedStore) sharedStore = createReminderStore(); // preguiçoso: nada acontece ao importar
  return sharedStore;
}

/** Instância única do armazenamento (a mesma do agendador e do painel). */
export function getReminderStore() { return defaultStore(); }

// ── Cérebro separado (etapa 3): o lembretes.json é do CÉREBRO ──
// O bot com YUI_CEREBRO_EXTERNO=true instala aqui o pedido ao cérebro ({ route({ text, userId, authorName }), list({ userId }) }):
// o pedido por conversa é interpretado e gravado no cérebro, e o bot nunca abre o arquivo (dois processos gravando o mesmo
// JSON perdem lembretes). Sem o remoto (processo único), tudo como sempre.
export const REMINDERS_UNAVAILABLE_TEXT = 'Os lembretes estão indisponíveis agora: o cérebro da Yui não está conectado. Tente de novo daqui a pouco.';
let remindersRemote = null;
export function setRemindersRemote(remote) {
  remindersRemote = remote && typeof remote.route === 'function' && typeof remote.list === 'function' ? remote : null;
}
export function isRemindersRemote() { return remindersRemote !== null; }

/** Os lembretes de UMA pessoa (o dono vê os dele). Com o cérebro separado, pede ao cérebro; fora do ar = erro REMINDERS_UNAVAILABLE. */
export async function listRemindersFor(userId, { isOwner = false } = {}) {
  if (!remindersRemote) return scopedReminderStore(defaultStore(), userId, isOwner).list();
  try {
    return await remindersRemote.list({ userId: String(userId) });
  } catch (err) {
    throw Object.assign(new Error(REMINDERS_UNAVAILABLE_TEXT), { code: 'REMINDERS_UNAVAILABLE', cause: err });
  }
}

/**
 * Visão de um usuário sobre o armazenamento: cada pessoa vê e mexe só nos PRÓPRIOS lembretes. O dono (`ownerView`) é a pessoa
 * de `userId: null` (os de antes) e novos lembretes dele continuam com userId null.
 */
export function scopedReminderStore(store, userId, ownerView, authorName = '') {
  const uid = ownerView ? null : String(userId);
  const mine = (r) => r && (ownerView ? (!r.userId || r.fromOwner === true) : r.userId === uid);
  return {
    // só o dono: lembrete para OUTRA pessoa (o aviso vai para ela, com "pedido por <nome>"); o dono continua podendo ver e cancelar
    addFor: ownerView ? (targetId, data) => store.add({ ...data, userId: String(targetId), from: authorName || 'o dono', fromOwner: true }) : null,
    list: () => store.list().filter(mine),
    get: (id) => { const r = store.get(id); return mine(r) ? r : null; },
    // o que está GRAVADO agora (a conferência depois de uma escrita); um armazenamento sem essa leitura responde com o que tem na memória
    conferir: (id) => { const r = typeof store.conferir === 'function' ? store.conferir(id) : store.get(id); return mine(r) ? r : null; },
    add: (data) => store.add({ ...data, userId: uid }),
    remove: (id) => (mine(store.get(id)) ? store.remove(id) : false),
    removeAll: () => { let n = 0; for (const r of store.list().filter(mine)) if (store.remove(r.id)) n++; store.esquecerAvisados?.(mine); return n; },
    avisado: (id) => { const r = store.avisado?.(id) ?? null; return mine(r) ? r : null; },
    /** Algum outro lembrete de quem pergunta avisou depois de `desde` (ms)? O que ele responder agora pode ser sobre esse. */
    outroAvisou: (id, desde) => [...store.list(), ...(store.avisadosHaPouco?.() ?? [])].some((r) => (r.userId ?? null) === uid && r.id !== Number(id) && Date.parse(r.lastFiredAt) > desde),
    reschedule: (id, at, opcoes) => (mine(store.get(id) ?? store.avisado?.(id)) ? store.reschedule(id, at, opcoes) : null),
    findByText: (term) => store.findByText(term).filter(mine),
    // só o dono: decidir o que fazer com um aviso de entrega incerta (reenviar ou descartar)
    setEntrega: ownerView ? (id, entrega) => (mine(store.get(id)) && typeof store.setEntrega === 'function' ? store.setEntrega(id, entrega) : null) : null,
    complete: ownerView ? (id, at) => (mine(store.get(id)) ? store.complete(id, at) : null) : null,
  };
}

/**
 * Se a mensagem é um pedido de lembrete, executa e devolve { handled: true, text, researched: true }
 * (researched: true = a troca NÃO vai ao contexto/histórico). Senão { handled: false }. YUI_REMINDERS_ENABLED=false desliga tudo;
 * YUI_REMINDERS_ALL_USERS=false volta a só o dono. Qualquer pessoa cria e mexe nos PRÓPRIOS lembretes (aviso por DM para ela);
 * só o dono tem o "resumo do dia".
 */
function observarLembrete(texto, userId, env) {
  if (!['observar', 'ativo'].includes(String(env?.YUI_INTERPRETADOR ?? 'off').trim().toLowerCase())) return;
  import('../core/inteligencia/observador.js').then(({ observadorPadrao }) => {
    const h = observadorPadrao().iniciar({ texto, canal: 'lembrete', userId, role: 'OWNER', memoryScope: 'personal', principal: true });
    h?.marcar('lembrete');
    h?.fechar();
  }).catch(() => {});
}

/** De onde veio o pedido de escrita no Google. O cérebro recebe a DM e os servidores com o mesmo canal "cerebro", e a API recebe o celular e o Desktop como "api":
 * a conversa entra junto, senão um "sim" dado em outro lugar confirmaria o pedido. O começo do texto não muda (origemDoCanal olha para ele). */
export function ondeFoiPedido({ canal = null, guildId = null, channelId = null, aparelho = null } = {}) {
  if (!canal) return channelId ? `discord-${guildId ? 'guild' : 'dm'}:${channelId}` : 'desconhecido';
  const onde = channelId ? `${guildId ? `guild:${guildId}` : 'dm'}:${channelId}` : aparelho;
  return onde ? `${canal}@${onde}` : canal;
}

export async function routeReminders(pedido = {}, deps = {}) {
  // `privado`: a conversa é só do dono (DM, app): o "o que tenho pra hoje?" também leva a agenda e as tarefas do Google.
  const { text, userId, authorName = '', canal = null, aparelho = null, guildId = null, channelId = null, deModelo = false, privado = false, conversa = false, correcao = null } = pedido ?? {}; // `conversa`: a mensagem comum da DM, que tem a conversa com ferramentas logo depois daqui
  // `correcao` ({ falada, logo, assunto }): a fala da chamada, que só pode CORRIGIR o último lembrete (tratarCorrecao). Nada mais é lido: o resto é com a IA.
  const { store = null, env = process.env, now = new Date(), report = null, isOwner = null, audit = () => {}, aoMudar = null, escritaGoogle = null, pedidoLido = null } = deps ?? {};
  if (String(env?.YUI_REMINDERS_ENABLED ?? 'true').trim().toLowerCase() === 'false') return { handled: false };
  if (!userId || !/^\d{5,25}$/.test(String(userId))) return { handled: false };
  // Resposta à confirmação da âncora ("Para confirmar: o evento é em ...? Então o lembrete fica em ... — confirma?"): "sim" grava o instante calculado pelo código.
  const respAncora = correcao ? null : respostaDaAncora(String(userId), text, now);
  if (respAncora?.sim === false) return { handled: true, text: NAO_CRIEI_TEXT, researched: true };
  if (respAncora?.sim) return routeReminders({ ...pedido, text: respAncora.texto, deModelo: true }, deps);
  // Resposta ao "em que dia da semana que vem?": "terça" vira o pedido completo, com a data calculada pelo código.
  const respDia = deModelo || correcao ? null : respostaDoDia(String(userId), text, now, conversaDoPedido({ guildId, channelId }));
  if (respDia?.pronta) return { handled: true, text: respDia.pronta, researched: true };
  if (respDia) return routeReminders({ ...pedido, text: respDia.texto, deModelo: true }, { ...deps, pedidoLido: respDia.pedido });
  if (remindersRemote && !store) {
    // Cérebro separado: ele interpreta e grava. Fora do ar: se a frase É um pedido de lembrete, avisa; senão segue a conversa.
    try {
      const out = await remindersRemote.route({ text: String(text ?? ''), userId: String(userId), authorName: String(authorName ?? ''), ...(privado === true ? { privado: true } : {}), ...(conversa === true ? { conversa: true } : {}), ...(correcao ? { correcao } : {}), ...(guildId ? { guildId: String(guildId) } : {}), ...(channelId ? { channelId: String(channelId) } : {}) });
      return out && typeof out === 'object' && out.handled === true ? { handled: true, text: String(out.text ?? ''), researched: true } : { handled: false };
    } catch {
      return correcao || parseReminderRequest(text, now) ? { handled: true, text: REMINDERS_UNAVAILABLE_TEXT, researched: true } : { handled: false };
    }
  }
  const owner = isOwner ?? (await import('../core/permissions.js')).isOwnerId;
  const ownerView = Boolean(owner(String(userId)));
  if (!ownerView && String(env?.YUI_REMINDERS_ALL_USERS ?? 'true').trim().toLowerCase() === 'false') return { handled: false };
  if (correcao) {
    const mudou = tratarCorrecao({ text, userId: String(userId), store: store || defaultStore(), now, ownerView, conv: conversaDoPedido({ guildId, channelId }), falada: correcao.falada === true, logo: correcao.logo === true, assunto: correcao.assunto ? String(correcao.assunto).slice(0, 300) : null });
    return mudou === null ? { handled: false } : { handled: true, text: mudou, researched: true };
  }
  // Um /yui dele na DM pode perguntar outra coisa ("qual deles? responda o número"): a proposta que ela mandou sozinha cai, como numa mensagem comum, e o "2" é da pergunta nova.
  if (ownerView && privado === true && conversa !== true && !guildId && canal !== 'api' && avisosComAcaoLigados(env) && ehAvisoPessoal(guardaDaProposta()?.aberta()?.id)) guardaDaProposta().fechar();
  // O que ela pode fazer sem perguntar (YUI_DM_ASSUNTO_SOZINHA): a resposta à pergunta da permissão, "desfaz" e as frases de liberar e de voltar a perguntar.
  if (ownerView && privado === true && !guildId && fazSozinhaLigada(env)) {
    const naDm = canal !== 'api';
    notarAtividadeDoDono(new Date(now).getTime()); // ela não mexe em nada sozinha no meio de uma conversa, mesmo a que o código responde sem a IA
    const r = await rotearFazerSozinha({
      texto: String(text ?? ''), conversa: conversa === true && naDm, naDm, env, fuso: fusoDoDono(env),
      desfazer: async (feito) => (feito.tipo === 'lembrete'
        ? (await import('./lembreteAdiado.js')).desfazerLembrete({ feito, store: scopedReminderStore(store || defaultStore(), userId, ownerView), agora: new Date(now).getTime() })
        : (escritaGoogle ?? await (await import('../integrations/google/assistenteEscrita.js')).assistenteDoProcesso(env)).desfazerFeito({ userId, feito, canal: ondeFoiPedido({ canal, guildId, channelId, aparelho }), now: new Date(now) })),
    });
    if (r) {
      for (const m of [ultimosLembretes, correcoesPendentes, escolhasPendentes, diasPendentes]) m.delete(String(userId));
      if (r.mexeu) { try { aoMudar?.(); } catch { /* a próxima passada confere de qualquer jeito */ } }
      return { handled: true, text: r.texto, researched: true };
    }
  }
  // O aviso com ação (YUI_DM_ASSUNTO_AGIR): a resposta ao "você já adiou este lembrete várias vezes". Só na conversa comum da DM do dono, antes da correção e da agenda.
  if (ownerView && privado === true && conversa === true && avisosComAcaoLigados(env) && ehAvisoDeLembrete(guardaDaProposta()?.aberta()?.id)) {
    const { responderLembreteAdiado } = await import('./lembreteAdiado.js');
    const r = responderLembreteAdiado({ texto: String(text ?? ''), store: scopedReminderStore(store || defaultStore(), userId, ownerView), agora: new Date(now).getTime(), env });
    if (r) {
      for (const m of [ultimosLembretes, correcoesPendentes, escolhasPendentes, diasPendentes]) m.delete(String(userId)); // "não, às 20h" agora é sobre este lembrete, não sobre o último criado
      if (r.mexeu) { try { aoMudar?.(); } catch { /* a próxima passada confere de qualquer jeito */ } }
      return { handled: true, text: r.texto, researched: true };
    }
  }
  // Correção do último lembrete (nos 10 min seguintes): "não é para ser amanhã", "muda para as 19h": altera o MESMO lembrete, não cria outro.
  const conv = conversaDoPedido({ guildId, channelId });
  const corrigido = tratarCorrecao({ text, userId: String(userId), store: store || defaultStore(), now, ownerView, conv });
  if (corrigido !== null) return { handled: true, text: corrigido, researched: true };
  // Fase 4 (YUI_GOOGLE_ESCRITA=ativo, padrão off): "coloca na agenda..." do DONO vira proposta de evento no Google com confirmação vinculada. Desligada, nada é
  // carregado e o fluxo é o de sempre. Sem a escrita liberada (escopo), o pedido de agenda segue para os lembretes e ganha a nota.
  let notaDoGoogle = null;
  if (ownerView && String(env?.YUI_GOOGLE_ESCRITA ?? '').trim().toLowerCase() === 'ativo') {
    const { routeEscritaGoogle } = await import('../integrations/google/assistenteEscrita.js');
    const g = await routeEscritaGoogle({ text: String(text ?? ''), userId: String(userId), isOwner: true, canal: ondeFoiPedido({ canal, guildId, channelId, aparelho }), privado: privado === true, conversa: conversa === true && privado === true, now }, { env, assistente: escritaGoogle });
    if (g?.handled) { // o assunto agora é o evento (ou a tarefa): "não, às 20h" não pode mudar um lembrete de antes
      ultimosLembretes.delete(String(userId)); correcoesPendentes.delete(String(userId)); escolhasPendentes.delete(String(userId)); diasPendentes.delete(String(userId));
      return { handled: true, text: String(g.text ?? ''), researched: true };
    }
    if (g?.paraConversa === true) return { handled: false }; // dois pedidos numa frase só ("coloca X às 19h e cancela o Y"): é com a conversa, nunca um lembrete
    notaDoGoogle = typeof g?.nota === 'string' ? g.nota : null;
  }
  const esperar = (o) => { const k = String(userId); ultimosLembretes.delete(k); correcoesPendentes.delete(k); escolhasPendentes.delete(k); diasPendentes.set(k, { ...o, expira: new Date(now).getTime() + JANELA_DIA_MS, conv }); };
  const reply = await runReminderRequest({ text, store: scopedReminderStore(store || defaultStore(), userId, ownerView, authorName), now, report, privado: privado === true, isOwner: ownerView, isOwnerId: (id) => Boolean(owner(String(id))), audit, aoMudar, deModelo, pedido: pedidoLido, onCriado: (r, req) => registrarUltimoLembrete(String(userId), r, now, conv, req.doPeriodo ?? null),
    // com a pergunta aberta, "não, terça" é a resposta dela, nunca a correção de um lembrete anterior
    onFaltaDia: (req) => esperar({ falta: req.falta, text: req.text }), onSeSemanal: (seSemanal) => esperar({ seSemanal }), onFaltaQuando: (o) => esperar(o) });
  // Fase B: o pedido de lembrete do DONO também entra na observação do interpretador (só registra; YUI_INTERPRETADOR=observar). Nunca atrasa nem lança.
  if (reply !== null && ownerView) observarLembrete(String(text ?? ''), String(userId), env);
  return reply === null ? { handled: false } : { handled: true, text: notaDoGoogle ? `${reply}\n${notaDoGoogle}` : reply, researched: true };
}

/**
 * Texto de pedido de lembrete a partir dos argumentos que o MODELO mandou na ferramenta criar_lembrete ({ quando, texto }).
 * Só vale para a própria pessoa: menções (<@id>, @nome), canais e quebras de linha somem, e o tamanho é limitado. O horário continua sendo
 * interpretado pelo código (parseWhen), nunca pelo modelo. Devolve null se faltar horário ou assunto.
 * `agenda`: o pedido é de compromisso (não de lembrete) e vai para a Agenda do Google.
 */
export function reminderTextFromTool(args = {}, { agenda = false } = {}) {
  const clean = (v) => String(v ?? '').replace(/<@[!&]?\d+>|<#\d+>|@\S+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
  const quando = clean(args?.quando);
  const assunto = clean(args?.texto);
  if (!quando || !assunto) return null;
  return agenda ? `coloca na agenda: ${assunto} ${quando}` : `me lembra ${quando} de ${assunto}`;
}

// ── Âncora validada pelo CÓDIGO (criar_lembrete com referencia + relacao) ──
// Quando a frase da PESSOA ancora o lembrete numa coisa dita na conversa ("um dia antes da feira às 19h", "na véspera", "1 hora antes da reunião"), o
// modelo não decide a data sozinho: ele passa a data ABSOLUTA da coisa citada (`referencia`) e a `relacao` ("véspera", "N dias antes", "N horas antes",
// "N minutos antes", "no dia", "N dias depois"). O código calcula o instante, no fuso do dono, e compara com o `quando` do modelo: se bate, grava; se não
// bate, ou faltou referencia/relacao, NÃO grava e pergunta (a confirmação "sim" grava o instante calculado pelo código).
const RE_ANCORA_G = new RegExp(`${RE_ANCORA.source}|\\b${TEMPO_ANTES}`, 'g');
const NUM_REL = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10 };
export const JANELA_ANCORA_MS = 10 * 60_000;
const ancorasPendentes = new Map(); // quem (e por onde) -> { assunto, at (ms), expira }
/** A pergunta feita FALANDO na chamada só se responde falando, e a escrita, escrevendo: um "sim" na DM a outra coisa não grava o lembrete da chamada. */
const chaveDaAncora = (userId, falada) => `${falada ? 'voz:' : ''}${userId}`;

/** Lê a `relacao`. @returns {null | { dias: number } | { ms: number }}  (negativo = antes; null = não reconhecida) */
export function lerRelacao(bruto) {
  const n = normChars(String(bruto ?? '')).replace(/[.!?\s]+$/, '').trim();
  if (!n || n.length > 60) return null;
  if (/^(?:na |a )?vespera(?: d.*)?$/.test(n) || /^(?:no )?dia anterior(?: .*)?$/.test(n)) return { dias: -1 };
  if (/^(?:no )?dia seguinte(?: .*)?$/.test(n)) return { dias: 1 };
  if (/^(?:no|mesmo) dia(?: mesmo| d.*)?$/.test(n) || n === 'mesmo dia') return { dias: 0 };
  const m = /^(\d+|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez)\s+(dia|hora|minuto|min|semana)s?\s+(antes|depois)(?: d.*)?$/.exec(n);
  if (!m) { // "meia hora antes", "quinze minutos antes", "uma hora e meia antes": a mesma leitura do "daqui a meia hora"
    const d = /^(.{1,30}?)\s+(antes|depois)(?: d.*)?$/.exec(n);
    if (!d || !/\d\s?(?:h|min)|\b(?:horas?|minutos?|min)\b/.test(d[1])) return null;
    const base = new Date(Date.UTC(2026, 0, 5, 12)); const w = parseWhen(`daqui a ${d[1]}`, base);
    return w.ok && !w.repeat && !String(w.text ?? '').trim() && w.at > base ? { ms: (d[2] === 'antes' ? -1 : 1) * (w.at.getTime() - base.getTime()) } : null;
  }
  const k = /^\d+$/.test(m[1]) ? Number(m[1]) : NUM_REL[m[1]];
  if (!(k > 0) || k > 400) return null;
  const sinal = m[3] === 'antes' ? -1 : 1;
  if (m[2] === 'dia') return { dias: sinal * k };
  if (m[2] === 'semana') return { dias: sinal * k * 7 };
  return { ms: sinal * k * (m[2] === 'hora' ? 3_600_000 : 60_000) };
}

/** O horário que a PESSOA disse na frase ("pelas 19h"), sem contar as expressões de âncora ("1 hora antes"). */
function horaDoPedido(pedido, now) {
  const orig = String(pedido ?? '').normalize('NFC');
  const chars = orig.split('');
  for (const m of normChars(orig).matchAll(RE_ANCORA_G)) for (let i = m.index; i < m.index + m[0].length && i < chars.length; i++) chars[i] = ' ';
  const w = parseWhen(chars.join(''), now);
  if (!w.ok || !w.hasTime || w.hasDay || w.repeat) return null;
  const p = partesNoFuso(w.at, fusoDoDono());
  return { hora: p.hora, minuto: p.minuto };
}

// "... de comprar o ingresso DO dia do show", "carvão PRO dia do churrasco": o dia é do assunto, não do lembrete ("NO dia do show" e "NA véspera" são do lembrete).
// "... de tomar o remédio meia hora antes do café" também é assunto; com um evento ("antes do show") ou uma vírgula antes, a dúvida vale uma pergunta.
const RE_ANCORA_NO_ASSUNTO = new RegExp(`\\b(?:d[oa]|pr[oa]|para [oa])\\s+(?:dia anterior|dia seguinte|vespera|dia d[oae]s? ${ALVO_ANCORA})\\b|(?<![,;]\\s*)\\b${tempoDito(HORAS_OU_MINUTOS)} (?:de |d[oae]s? (?!${ALVO_ANCORA}\\b))[a-z]+`, 'g');
/** "me lembra amanhã às 9h de comprar o ingresso do dia do show": o horário vem logo depois do pedido, o modelo leu o MESMO instante e a "âncora" é só parte do assunto. */
function ancoraSoNoAssunto(pedido, quando, now) {
  const n = normChars(String(pedido ?? '').slice(0, MAX_HEAD));
  const m = /\b(?:lembr\w*|avis\w*)\b(.{3,60}?)\b(?:de|pra|para)\s+[a-z]+(?:[aei]r|por)\b/.exec(n);
  if (!m || RE_ANCORA.test(m[1]) || RE_ANCORA.test(n.slice(0, m.index)) || RE_TEMPO_ANTES.test(n)) return false;
  if (RE_ANCORA.test(n.slice(m.index + m[0].length).replace(RE_ANCORA_NO_ASSUNTO, ' '))) return false;
  const dito = parseWhen(m[1], now); const lido = parseWhen(String(quando ?? ''), now);
  return dito.ok && dito.hasTime && !dito.repeat && /^[\s,.]*(?:cedo)?[\s,.]*$/.test(String(dito.text ?? '')) && lido.ok && !lido.repeat && Math.abs(dito.at.getTime() - lido.at.getTime()) < 60_000;
}

const dmaHm = (at) => { const p = partesNoFuso(at, fusoDoDono()); const z = (x) => String(x).padStart(2, '0'); return `${z(p.dia)}/${z(p.mes)}/${p.ano} às ${z(p.hora)}:${z(p.minuto)}`; };

/**
 * Valida o que o modelo mandou em criar_lembrete contra a frase da pessoa. @returns {{ ok: true, args } | { ok: false, text }}
 * `ok: true` devolve os args com `quando` reescrito para o instante calculado pelo código (DD/MM/AAAA às HH:MM).
 * Sem âncora na frase e sem referencia/relacao nos args: nada a validar (ok: true com os args como vieram).
 * `falada`: a pessoa falou na chamada, e a resposta ao "confirma?" vem por respostaFaladaDaAncora. `confirma: true` = a pergunta foi essa.
 */
export function prepararCriarLembrete({ pedido, args, userId = null, now = new Date(), falada = false } = {}) {
  const a = args && typeof args === 'object' ? args : {};
  const referencia = String(a.referencia ?? '').trim(); const relacaoBruta = String(a.relacao ?? '').trim();
  const ancorada = temAncoraNaConversa(pedido, now);
  if (!ancorada && !referencia && !relacaoBruta) return { ok: true, args: a };
  if (!referencia && !relacaoBruta && ancoraSoNoAssunto(pedido, a.quando, now)) return { ok: true, args: a };
  const pergunta = (text) => ({ ok: false, text });
  const pedirData = 'Qual é a data do evento (dia, mês e ano; e a hora, se for o caso)? Preciso dela para calcular o lembrete sem errar.';
  if (!referencia) return pergunta(pedirData);
  const ref = parseWhen(referencia, now);
  if (!ref.ok || !ref.hasDay || ref.repeat) return pergunta(`Não consegui entender a data do evento (“${referencia.slice(0, 60)}”). ${pedirData}`);
  if (!relacaoBruta) return pergunta('O lembrete é na véspera, no dia do evento ou quanto tempo antes ou depois? Diga, por exemplo: “na véspera” ou “1 hora antes”.');
  const rel = lerRelacao(relacaoBruta);
  if (!rel) return pergunta(`Não entendi a relação com o evento (“${relacaoBruta.slice(0, 40)}”). O lembrete é na véspera, no dia do evento ou quanto tempo antes ou depois?`);
  const fz = fusoDoDono();
  const descEvento = ref.hasTime ? describeAbsoluto(ref.at, fz) : describeAbsoluto(ref.at, fz).slice(0, -9); // sem a hora quando só a data foi dita
  let alvo;
  if (rel.ms !== undefined) {
    if (!ref.hasTime) return pergunta('A que horas é o evento? Preciso da hora para calcular o lembrete.');
    alvo = new Date(ref.at.getTime() + rel.ms);
  } else {
    const hora = horaDoPedido(pedido, now) || (!ancorada ? (() => { const q = parseWhen(String(a.quando ?? ''), now); if (!q.ok || !q.hasTime) return null; const p = partesNoFuso(q.at, fz); return { hora: p.hora, minuto: p.minuto }; })() : null);
    if (!hora) return pergunta('A que horas devo te avisar? Diga o horário do lembrete, por exemplo: “às 19h”.');
    const dia = somarDias(partesNoFuso(ref.at, fz), rel.dias);
    alvo = instanteNoFuso(dia.ano, dia.mes, dia.dia, hora.hora, hora.minuto, fz);
  }
  if (alvo.getTime() <= new Date(now).getTime() + 30_000) {
    return pergunta(`Pelo que entendi o lembrete cairia em ${describeAbsoluto(alvo, fz)}, e isso já passou. Confira a data do evento (${describeAbsoluto(ref.at, fz).replace(/ às \d\d:\d\d$/, ref.hasTime ? '$&' : '')}): qual é a certa?`);
  }
  const q = parseWhen(String(a.quando ?? ''), now);
  if (q.ok && !q.repeat && Math.abs(q.at.getTime() - alvo.getTime()) < 60_000) return { ok: true, args: { ...a, quando: dmaHm(alvo) } };
  // Não bateu: o modelo calculou outra data. Nada é gravado; a pessoa confirma a conta do código.
  const assunto = String(a.texto ?? '').replace(/<@[!&]?\d+>|<#\d+>|@\S+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (userId && assunto) ancorasPendentes.set(chaveDaAncora(userId, falada), { assunto, at: alvo.getTime(), expira: new Date(now).getTime() + JANELA_ANCORA_MS });
  const evento = ref.hasTime ? describeAbsoluto(ref.at, fz) : describeAbsoluto(ref.at, fz).replace(/ às \d\d:\d\d$/, '');
  return { ...pergunta(`Para confirmar: o evento é em ${descEvento}? Então o lembrete fica em ${describeAbsoluto(alvo, fz)} — confirma?`), confirma: true };
}

const SIM_ANCORA = '(?:sim|s|e isso mesmo|e isso ai|e isso|isso mesmo|isso ai|isso|confirmo|confirmado|confirma|pode (?:sim|criar|gravar|salvar|anotar|marcar|confirmar|ser)|pode|ok|(?:ta |esta )?(?:certo|bom|correto|otimo)|claro|positivo|exato|exatamente|com certeza|aham|uhum)';
const NAO_ANCORA = '(?:nao confirmo|nao precisa|nao cria|nao|n|cancela|deixa pra la|deixa|esquece|melhor nao)';
const RE_SIM_ANCORA = new RegExp(`^${SIM_ANCORA}(?:[\\s,.!]+(?:${SIM_ANCORA}|por favor|obrigad[oa]|yui))*$`);
const RE_NAO_ANCORA = new RegExp(`^${NAO_ANCORA}(?:[\\s,.!]+(?:${NAO_ANCORA}|obrigad[oa]|yui))*$`);
/** A resposta ("sim"/"não") à confirmação acima. @returns {null | { sim: true, texto, args } | { sim: false, args }}  (null = a mensagem não é a resposta) */
function respostaDaAncora(chave, text, now) {
  const p = ancorasPendentes.get(chave);
  if (!p) return null;
  ancorasPendentes.delete(chave);
  if (new Date(now).getTime() > p.expira) return null;
  const n = normChars(String(text ?? '')).replace(/[.!\s]+$/, '').trim();
  if (n.length > 60) return null; // confirmação é curta (e a leitura de combinações não pode receber um texto comprido)
  const args = { quando: dmaHm(new Date(p.at)), texto: p.assunto };
  if (RE_SIM_ANCORA.test(n)) return { sim: true, texto: reminderTextFromTool(args), args };
  return RE_NAO_ANCORA.test(n) ? { sim: false, args } : null;
}
/**
 * A resposta FALADA à pergunta feita na chamada (o texto da DM passa por routeReminders, a voz não). Só lê: quem grava é o llmHandler. `barrada(args)` são as travas da
 * voz: se alguém entrou na chamada, devolve { barrada: true } e a pergunta continua aberta até vencer, para valer quando a pessoa ficar a sós de novo.
 */
export function respostaFaladaDaAncora({ userId, text, now = new Date(), barrada = () => false } = {}) {
  const chave = chaveDaAncora(userId, true); const aberta = ancorasPendentes.get(chave);
  const r = respostaDaAncora(chave, text, now);
  if (!r || !barrada(r.args)) return r;
  ancorasPendentes.set(chave, aberta);
  return { barrada: true };
}
export const NAO_CRIEI_TEXT = 'Ok, não criei o lembrete.';
export function limparAncorasParaTestes() { ancorasPendentes.clear(); }

// ── Corrigir FALANDO, na chamada ──
// O lembrete e a correção vivem no cérebro; aqui, no lado que ouve, fica só a marca de que ela acabou de falar de um lembrete com esta pessoa: sem ela, "não, às oito" é conversa.
const falandoDeLembrete = new Map(); // userId -> { expira, falas, pergunta }   `falas`: quantas vezes a pessoa falou desde então; `pergunta`: ela perguntou "para quando?" ou "qual deles?"
const FALAS_DEPOIS = 3; // "não, às oito" vale até a terceira fala depois do lembrete; passou disso, só dizendo "o lembrete"
const RE_OUTRO_LEMBRETE = /\b(?:outr[oa]|mais um|tambem|alem d|de novo|novamente)/;
// Depois do lembrete a conversa andou, e a última coisa que ela disse foi uma pergunta ou tem dia ou hora ("o jogo é às sete"): o "não, às oito" é resposta a isso.
const RE_DISSE_QUANDO = new RegExp(`\\?\\s*$|\\b(?:${DIAS_RE}|hoje|amanha|ontem|dia|horas?|meio[- ]dia|meia[- ]noite|da (?:manha|tarde|noite))\\b|\\b(?:as|pelas|pras|a) (?:uma|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|catorze|quatorze|quinze|dezesseis|dezessete|dezoito|dezenove|vinte)\\b|\\d\\s*[h:]`);

/** Ela acabou de gravar um lembrete pedido falando. */
export function notarLembreteFalado(userId, now = new Date()) {
  falandoDeLembrete.set(String(userId), { expira: new Date(now).getTime() + JANELA_CORRECAO_MS, falas: 0, pergunta: false });
}
/** Ela perguntou outra coisa ("qual é a data do evento?"): o "não, às oito" que vier é sobre isso, e não sobre o lembrete de antes. */
export const esquecerLembreteFalado = (userId) => falandoDeLembrete.delete(String(userId));
const marcaDaFala = (userId, now) => { const m = falandoDeLembrete.get(String(userId)); return m && new Date(now).getTime() <= m.expira ? m : null; };
/** Para ouvir: sem o número do lembrete e com um exemplo que se fala. */
const paraOuvir = (texto) => texto.replace(/\b([Oo]|do) lembrete #\d+ \(([^)]*)\)/g, '$1 lembrete “$2”').replace('“04/12 às 19h”', '“sexta às sete da noite”').replace('“toda quinta às 19h”', '“toda quinta às sete da noite”');
async function levarCorrecao({ userId, now, ...pedido }, deps) {
  const r = await routeReminders({ userId, ...pedido }, { now, ...deps });
  if (!r.handled) return null;
  const pergunta = r.text !== REMINDERS_UNAVAILABLE_TEXT && !/^(?:Corrigido|Ok)\b/.test(r.text);
  falandoDeLembrete.set(String(userId), { expira: new Date(now).getTime() + JANELA_CORRECAO_MS, falas: 0, pergunta });
  return { text: paraOuvir(r.text), pergunta };
}

/**
 * A fala é a correção do lembrete que acabou de ser gravado? @returns {null | { barrada: true } | { text, pergunta }}  (null = não é; a fala segue para a IA)
 * `falado`: a última coisa que ela disse. `barrada(args)`: as travas da voz (o dono a sós); com mais gente na chamada nada é lido nem mudado.
 */
export async function corrigirFalando({ userId, text, falado = '', guildId = null, channelId = null, authorName = '', now = new Date(), barrada = () => false } = {}, deps = {}) {
  const m = marcaDaFala(userId, now); const lido = lerCorrecaoFalada(text, now);
  if (!m && !lido?.cita) return null;
  const falas = m?.falas ?? 0;
  if (m) m.falas += 1;
  const doLembrete = lido?.cita || (lido && (falas === 0 || (lido.forte && falas < FALAS_DEPOIS && !RE_DISSE_QUANDO.test(normChars(String(falado ?? '')).trim()))));
  if (!m?.pergunta && !doLembrete) return null;
  if (barrada({ quando: String(text), texto: 'lembrete' })) return m && lido ? { barrada: true } : null;
  const r = await levarCorrecao({ userId, text, guildId, channelId, authorName, now, correcao: { falada: true, logo: Boolean(m) && falas === 0 } }, deps);
  if (!r && m) m.pergunta = false;
  return r;
}

/**
 * A IA ia criar um lembrete, mas a pessoa não pediu outro: logo depois de um, ela disse a hora certa de um jeito que o código não leu ("às vinte horas fica melhor pra mim"). Se o assunto
 * é o mesmo, muda o que já existe. `pediu`: a fala pede lembrete com todas as letras. @returns {null | { text, pergunta }}  (null = é um lembrete novo)
 */
export async function corrigirEmVezDeCriar({ userId, fala, args, pediu = false, guildId = null, channelId = null, now = new Date() } = {}, deps = {}) {
  const dita = normChars(String(fala ?? ''));
  if (!marcaDaFala(userId, now) || !args?.quando || !args?.texto || RE_OUTRO_LEMBRETE.test(dita) || (pediu && !/^(?:yui[\s,]+)?(?:nao(?![\s,]+(?:(?:se|me|te|vai|pode|va) )*(?:esque|deix))|errado|na verdade|errei|errou)\b/.test(dita))) return null;
  return levarCorrecao({ userId, text: `muda para ${args.quando}`, guildId, channelId, now, correcao: { assunto: args.texto } }, deps);
}
export function limparFalasParaTestes() { falandoDeLembrete.clear(); }
