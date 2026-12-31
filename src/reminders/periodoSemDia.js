/**
 * O PERÍODO dito sem o dia: "semana que vem às 9h", "no fim de semana às 10h", "mês que vem", "no fim do mês", "em janeiro", "no quinto dia útil", "no carnaval".
 * Com uma hora do lado, o leitor de datas (when.js) lia só a hora e marcava para hoje ou amanhã. Aqui o período é reconhecido: quando o dia vem junto
 * ("terça da semana que vem", "dia 10 do mês que vem"), ele diz de qual semana ou mês é o dia; quando não vem, a Yui PERGUNTA em vez de adivinhar.
 *
 * Só regras, sobre o texto já normalizado (sem acento, em minúsculas, com o mesmo tamanho do original). Não importa nada.
 */
export const DIAS_RE = 'segunda|terca|quarta|quinta|sexta|sabado|domingo';
const MES_NOMES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const MES_SEM_ACENTO = MES_NOMES.map((m) => m.replace('ç', 'c'));
export const MESES_RE = MES_SEM_ACENTO.join('|');
const QV = '(?:que|q) vem';
const FEIRA = '(?:[- ]feira)?';
const MES_QV = `(?:mes ${QV}|mes que entra|proximo mes|mes (?:seguinte|proximo)|outro mes)`;
const ANO_QV = `(?:ano ${QV}|proximo ano|ano (?:seguinte|proximo))`;
const DE_QUANDO = `d[eo] (?:${MES_QV}|${ANO_QV}|(?:mes de )?(?:${MESES_RE})|mes|ano)`;
const ORDEM = '(?:primeir|segund|terceir|quart|ultim|penultim)';

// [tipo, expressão, pergunta, exemplo de resposta]. No mesmo lugar da frase vale o trecho mais longo ("fim do mês que vem", e não "mês que vem").
const PERIODOS = [
  ['fim-de-semana', `(?:(?:proximo|outro) )?(?:(?:fim|final) de semana|fds|findi)(?: ${QV})?`, 'Sábado ou domingo?', 'sábado'],
  ['semana-que-vem', `(?:semana ${QV}|semana que entra|(?:proxima|prox\\.?|outra) semana|semana (?:seguinte|proxima))`, 'Em que dia da semana que vem?', 'terça'],
  ['semana-atual', '(?:[nd]?essa|[nd]?esta) semana', 'Em que dia desta semana?', 'sexta'],
  ['mes-que-vem', MES_QV, 'Em que dia do mês que vem?', 'dia 10'],
  ['mes-atual', '(?:[nd]?esse|[nd]?este) mes', 'Em que dia deste mês?', 'dia 28'],
  ['ano-que-vem', ANO_QV, 'Em que dia do ano que vem?', '10 de março'],
  ['mes-nome', `(?:(?:em|no mes de) (?:${MESES_RE})|(?:para|pra|ate) (?:${MESES_RE.replace('marco|', '')})|(?:${MESES_RE}) ${QV})(?: de \\d{4})?`, null, 'dia 10'], // "para Marco" é gente
  ['parte', `(?:(?:fim|final|finalzinho|comeco|comecinho|inicio|meio|meados|virada) (?:${DE_QUANDO}|da semana)|${ORDEM}a (?:semana|quinzena)(?! ${QV})(?: ${DE_QUANDO})?)`, 'Em que dia, exatamente?', 'dia 28'],
  ['ordem', `(?:${ORDEM}[ao] (?:${DIAS_RE})${FEIRA}|(?:(?:proxim|primeir|segund|terceir|quart|quint|sext|setim|oitav|non|decim|ultim|penultim)o|\\d{1,2} ?[oº°]?) dia util|(?:proxim|primeir|ultim|penultim)o dia(?! \\d))(?: ${DE_QUANDO})?`, 'Em que data cai esse dia?', '05/02'],
  ['poucos-dias', '(?:(?:da(?:qu|k)i(?: a| ha)?|de aqui a|dentro de) (?!pouco )(?:[a-z]+ ){1,2}|em (?:uns|umas|alguns|algumas|poucos|poucas|varios|varias) )(?:dias|semanas|meses|anos)|(?:n?[oa]s )?proxim[oa]s (?:dias|semanas|meses)', 'Em que dia, exatamente?', 'sexta'],
  ['natal', '(?:vespera d[eo] )?natal', null, null], // "no natal" tem data: 25/12
  ['feriado', `(?:depois|antes) d[oa] (?:natal|feriad(?:o|ao)|carnaval|pascoa|reveillon|ano novo)|feriado|feriadao|carnaval|pascoa|reveillon|ano novo|black friday|corpus christi|dia d[ao]s (?:maes|pais|namorados|criancas|professores)|(?:${DIAS_RE})${FEIRA} (?:santa|gorda|de (?:carnaval|pascoa|cinzas|aleluia|ramos))`, 'Em que data cai?', '15/02'],
].map(([tipo, expressao, pergunta, exemplo]) => ({ tipo, re: new RegExp(`\\b(?:${expressao})\\b`, 'g'), pergunta, exemplo }));

/** O período sem dia da frase: o primeiro que não é do assunto ("ver o relatório do fim do mês na semana que vem"); se todos são, o primeiro. @returns {null | { tipo, ini, fim, trecho, pergunta, exemplo, exemploInteiro, repete, proximo, nomeado, nomeSolto, mesRel, mes, ano, anoRel }} (`mes` 0-11) */
export function acharPeriodo(n, original = n) {
  // "ver o filme Fim de Semana no Paraíso": com maiúscula no meio da frase, é título
  const titulo = (p) => /semana|\bmes\b|\bano\b/.test(p.trecho) && /^\p{Lu}/u.test(original.slice(p.ini)) && /\p{Ll}\s$/u.test(original.slice(0, p.ini));
  const todos = PERIODOS.flatMap(({ tipo, re, pergunta, exemplo }) => [...n.matchAll(re)].map((m) => ({ tipo, ini: m.index, fim: m.index + m[0].length, trecho: m[0], pergunta, exemplo })))
    .sort((a, b) => a.ini - b.ini || b.trecho.length - a.trecho.length)
    .filter((p) => !titulo(p)).filter((p, i, lista) => !lista.slice(0, i).some((q) => p.ini < q.fim)); // "natal" dentro de "semana de natal": vale o trecho maior
  const achado = todos.find((p) => !periodoDoAssunto(p, n)) ?? todos[0];
  if (!achado) return null;
  const t = achado.trecho;
  const nome = new RegExp(`\\b(${MESES_RE})\\b`).exec(t);
  achado.mes = nome ? MES_SEM_ACENTO.indexOf(nome[1]) : null;
  achado.ano = Number(/\bde (\d{4})$/.exec(t)?.[1]) || null;
  achado.mesRel = new RegExp(MES_QV).test(t) ? 1 : 0;
  achado.anoRel = new RegExp(ANO_QV).test(t) ? 1 : 0;
  achado.nomeado = achado.tipo === 'feriado' && !/^feriad|^(?:depois|antes) d/.test(t); // "no carnaval": só a data completa resolve ("terça" e "dia 15" ainda seriam palpite)
  achado.nomeSolto = (achado.tipo === 'feriado' || achado.tipo === 'natal') && !/^(?:depois|antes) d/.test(t) && !RE_PREPOSICAO.test(n.slice(0, achado.ini)); // "Natal, 25 de dezembro às 20h": é o nome do que marcar
  if (/^(?:depois|antes) d/.test(t)) { achado.pergunta = 'Em que dia, exatamente?'; achado.exemplo = 'dia 26'; }
  achado.proximo = /\b(?:proximo|outro|vem)\b/.test(t);
  achado.pergunta ??= achado.mes === null ? null : `Em que dia de ${MES_NOMES[achado.mes]}?`;
  if (achado.tipo === 'parte') achado.exemplo = /\bsemana$/.test(t) ? 'sexta' : /\bano\b/.test(t) ? '15/12' : /^(?:comec|inicio|primeir)/.test(t) ? 'dia 5' : /^(?:mei|segund)/.test(t) ? 'dia 15' : 'dia 28';
  // o jeito inteiro de dizer, para o exemplo da pergunta: "terça da semana que vem", "dia 10 de março"
  achado.exemploInteiro = `${achado.exemplo}${achado.tipo === 'semana-que-vem' ? ' da semana que vem' : /^dia /.test(achado.exemplo ?? '') ? (achado.mesRel ? ' do mês que vem' : achado.mes !== null ? ` de ${MES_NOMES[achado.mes]}` : '') : ''}`;
  achado.repete = /\btod[oa]s? (?:[oa]s? )?$/.test(n.slice(0, achado.ini)); // "todo fim de semana": a resposta curta criaria um lembrete de uma vez só
  if (achado.repete) achado.exemploInteiro = achado.tipo === 'fim-de-semana' ? 'todo sábado' : 'todo dia 5';
  return achado;
}

const RE_SO_LIGACAO = /^(?:[\s,()–—-]|\b(?:de|da|do|a|o|as|os|no|na|em|para|pra|pro|la|ja|logo|pela|pelas|pelo|por|volta|das|cedo|manha|tarde|noite|ate|dia)\b)*$/;
/** Entre os dois trechos só há ligação ("terça ... da ... semana que vem")? A hora no meio não separa ("segunda às 9h da semana que vem"). */
export function ligados(n, a, b, hora = null) {
  const [i, j] = a[1] <= b[0] ? [a[1], b[0]] : b[1] <= a[0] ? [b[1], a[0]] : [0, 0];
  const semHora = hora ? n.slice(0, hora[0]) + ' '.repeat(hora[1] - hora[0]) + n.slice(hora[1]) : n;
  return RE_SO_LIGACAO.test(semHora.slice(i, j));
}

const RE_SO_INICIO = /^(?:[\s,;:]|\b(?:de|da|do|no|na|nos|em|para|pra|pro|a|o|que|me|lembra|lembre|la|ja|ate|so|ai|tambem)\b)*$/;
const RE_OBJETO = /[a-z]{2,}[aeio]r\s+(?:a|o|as|os)\s+$/; // "de planejar A semana que vem": é o assunto
const RE_PREPOSICAO = /(?:^|\s)(?:na|no|nos|nas|em|durante [ao])\s+$/;
const RE_DO_ASSUNTO = /(?:^|\s)(?:de|da|do|das|dos|dess[ae]|dest[ae]|a|o|as|os|pra|pro|para|ao|com|sem|sobre|minha|meu|sua|seu|noss[ao]|cada|tod[ao]|um|uma|por|pela|pelo|ate|e|que(?: n[ao]s?| em)?)\s+$/;

// o que a pessoa vai FAZER ("de fechar a escala do mês que vem"); "ir na reunião da semana que vem" não conta: aí o período é o dia do compromisso
const RE_ACAO = /(?:^\s*|\b(?:de|pra|para|e|preciso|que)\s+|\d(?:h\d{0,2}|hs|hrs)?\s+)(?!(?:ir|vir|estar|participar|comparecer|assistir|jantar|bar|mar|lar|par)\b)[a-z]+(?:[aei]r|por)\s/;
const RE_GENITIVO = /(?:^|\s)d[aeo]s?\s+$/;
const RE_ORACAO = /\b[a-z]+[aei]r\s+(?:\S+\s+){0,2}(?:que(?! vem\b)|se)\s+\S/; // "avisar que a reunião é no mês que vem", "ver o que fazer no fim de semana"
// "cobrar o João, ele prometeu pagar semana que vem", "pagar porque vence semana que vem", "confirmar quem vem no natal": o período é da explicação
const RE_EXPLICACAO = /\b(?:porque|pois|ja que|quem|quando|onde|quais|o que)\s+\S|,\s*(?:el[ea]s?|eu|vc|voce|a gente|nos|isso|senao)\s+\S/;
const RE_COMPLEMENTO = /(?:^|\s)(?:d[aeo]s?|(?<!\bla )(?:pra|pro|para)|pras|pros|a|o|as|os|sobre|com)\s+$/;
const RE_DIA_LOGO_ANTES = new RegExp(`\\b(?:(?:${DIAS_RE})${FEIRA}|dia \\d{1,2})\\s+d[aeo]\\s+$`); // "sexta DA semana que vem", "dia 5 DO mês que vem": é o dia que ele completa
const RE_DE_QUEM = /\bque\s+\S+\s+$/; // "ligar pro tio QUE VOLTA mês que vem"
const RE_PARA = /(?<!\bla )\b(?:pra|pro|para|sobre)\s+(?:[oa]s?\s+)?$/;
const DO_NOME = new Set(['fim-de-semana', 'parte', 'ordem', 'feriado', 'natal']); // "o churrasco do fim de semana", "a festa de fim de ano", "ovo de páscoa"
/** O período, dito ANTES do dia, é do assunto ("montar a escala da semana que vem na sexta", "pagar a fatura deste mês dia 5")? Então não muda o dia nem sai do texto. */
export function periodoDoAssunto(p, n) {
  const antes = n.slice(0, p.ini);
  if (RE_SO_INICIO.test(antes) || RE_DIA_LOGO_ANTES.test(antes)) return false;
  if (DO_NOME.has(p.tipo) && RE_COMPLEMENTO.test(antes)) return true;
  return RE_ACAO.test(antes) && (RE_GENITIVO.test(antes) || RE_OBJETO.test(antes) || /^d(?:ess|est)/.test(p.trecho) || (RE_ORACAO.test(antes) && !/^\s*,/.test(n.slice(p.fim)))); // "avisar que mudou na semana que vem, quinta": a quinta é dela
}

/**
 * O período está dizendo QUANDO lembrar, ou faz parte do assunto ("às 9h de planejar a semana que vem", "comprar carne pro fim de semana")?
 * `hora`: o trecho da hora [início, fim] ou null. `dia`: o dia lido na frase que NÃO resolve esse período ({ ini, fim, exato: é uma data certa, junto: está ligado
 * ao período }), ou null.
 */
export function periodoEhQuando(p, { n, hora = null, dia = null }) {
  const antes = n.slice(0, p.ini);
  const colado = Boolean(hora) && ligados(n, [p.ini, p.fim], hora);
  if (dia) {
    if (p.nomeSolto) return false;
    if (!dia.exato && (dia.junto || RE_SO_INICIO.test(antes))) return true;
    // "semana que vem às 9h de pagar o boleto de 15/02": a data é do boleto
    if (dia.exato && colado && RE_SO_INICIO.test(antes) && dia.ini > p.fim) { const meio = n.slice(p.fim, dia.ini); return RE_ACAO.test(meio) && (RE_GENITIVO.test(meio) || RE_DE_QUEM.test(meio)); }
    // "confirmar o voo de sexta na semana que vem às 9h": a hora está no período, e a sexta é do assunto
    return colado && p.fim <= hora[0] && RE_PREPOSICAO.test(antes) && !RE_SO_INICIO.test(n.slice(0, dia.ini)) && !ligados(n, [dia.ini, dia.fim], hora);
  }
  if (/^(?:primeir|ultim|penultim)o dia$/.test(p.trecho) && !(/\bno\s+$/.test(antes) && (colado || RE_SO_INICIO.test(antes)))) return false; // "9h último dia pra pagar o IPTU"
  if (RE_SO_INICIO.test(antes)) return true;
  if (RE_OBJETO.test(antes)) return false;
  if ((!colado || p.tipo === 'feriado' || p.tipo === 'natal') && RE_EXPLICACAO.test(antes)) return false;
  if (DO_NOME.has(p.tipo) && /(?:^|\s)de\s+$/.test(antes)) return false; // "a festa DE fim de ano às 17h", "a viagem DE fim de semana": é o nome dela
  if (p.tipo === 'feriado' || p.tipo === 'natal') return !p.nomeSolto && !RE_DE_QUEM.test(antes) && !RE_ORACAO.test(antes);
  if (colado) {
    if (!RE_ACAO.test(antes)) return true;
    // "fechar a escala do mês que vem às 15h", "comprar carne pro fds às 19h", "avisar sobre o fds às 18h", "ver o que fazer no fds às 18h": hoje, na hora dita
    return !(RE_GENITIVO.test(antes) || /\bsobre\s+(?:[oa]s?\s+)?$/.test(antes) || (p.tipo === 'fim-de-semana' && RE_PARA.test(antes)) || /\bque\s+[a-z]+[aei]r\s+n[ao]s?\s+$/.test(antes));
  }
  if (p.tipo === 'semana-atual' || p.tipo === 'mes-atual') return false; // "às 9h de fechar essa semana": hoje ou amanhã já é nela
  if (RE_DE_QUEM.test(antes) || (/^(?:para|pra|ate) /.test(p.trecho) && RE_ACAO.test(antes))) return false; // "às 15h de ligar pro tio que volta em janeiro", "às 18h de comprar passagem pra janeiro"
  return !RE_ORACAO.test(antes) && (RE_PREPOSICAO.test(antes) || !RE_DO_ASSUNTO.test(antes));
}

/** Na dúvida ela pergunta o dia, mas o período que também completa o assunto continua no texto ("pedir férias PRA JANEIRO", "o churrasco DO FIM DE SEMANA"). */
export function periodoCompletaOAssunto(p, n) {
  const antes = n.slice(0, p.ini);
  if (RE_SO_INICIO.test(antes) || RE_DIA_LOGO_ANTES.test(antes)) return false;
  if (DO_NOME.has(p.tipo) && RE_GENITIVO.test(antes)) return true;
  if (RE_DE_QUEM.test(antes) || RE_ORACAO.test(antes)) return true;
  return RE_ACAO.test(antes) && (RE_PARA.test(antes) || /^(?:para|pra) /.test(p.trecho));
}
