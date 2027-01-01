/**
 * A hora do relógio dita na frase ("às 9 e meia", "15h", "sete da noite", "ao meio-dia"), separada dos números que são do assunto ("comprar 2 e meia kg", "o simulado
 * de 4 horas", "buscar as 3 crianças", "o jogo 3 a 2", "suporte 24h"). Em vez de ficar com o primeiro número, pontua cada candidato pelo que o cerca e fica com o que
 * mais parece relógio; no empate, o que está junto do dia e, depois, o que vem antes. Recebe o texto normalizado (`normChars`), com as mesmas posições do original.
 */
import { DIAS_RE, MESES_RE, ligados } from './periodoSemDia.js';

const POR_EXTENSO = { uma: 1, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12, treze: 13, catorze: 14, quatorze: 14, quinze: 15, dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19, vinte: 20, 'vinte e uma': 21, 'vinte e duas': 22, 'vinte e tres': 23 };
const EXTENSO = Object.keys(POR_EXTENSO).sort((a, b) => b.length - a.length).join('|');
const MINUTOS = { meia: 30, cinco: 5, dez: 10, quinze: 15, vinte: 20, 'vinte e cinco': 25, trinta: 30, quarenta: 40, 'quarenta e cinco': 45, cinquenta: 50 };
const E_MINUTOS = 'meia|quinze|dez|vinte e cinco|vinte|trinta|quarenta e cinco|quarenta|cinquenta|[1-5][05]'; // "9 e meia", "5 e 20"

// o que vem depois de um número e diz que ele conta coisas: um plural ("3 crianças", "30 reais") ou uma medida ("2 e meia kg")
const PLURAL = '\\s+(?!(?:[dn][ao]s|as|os|tres|seis|depois|antes|mais|menos|apos|horas|minutos|mes|nos|temos|teremos|vamos|iremos|estamos|onibus|apenas|pr[ao]s|aos|mas|pois|vcs|voces|eles|elas|meus|minhas|seus|suas|nossos|nossas|dois|duas|todos|todas|ingles|tenis)\\b)[a-z]{2,}s\\b';
export const COISAS = `(?:${PLURAL}|\\s*(?:kg|g|mg|ml|l|km|m|cm|x|%)(?![a-z]))`;
const DE_MES = `\\s+de\\s+(?:${MESES_RE})\\b`; // "às 9h 20 de março": o 20 é o dia
const RE_NUMERO = new RegExp(`\\b(?:(ate as|as|a|pelas)\\s+)?(\\d{1,2}|${EXTENSO})(?:\\s*(:|hrs?|hs|h|horas?|em ponto\\b)(?:\\s?(\\d{2})(?:\\s?min(?:utos)?\\b|(?<=:\\s?\\d{2})\\s?(?:hrs?|hs|h|horas)\\b)?(?![\\d/]|${DE_MES}))?)?`
  + `(?:\\s+e\\s+(${E_MINUTOS})(?![\\d:/]|\\s*h\\b|[- ]?noite|${DE_MES}|${COISAS})(?:\\s+min(?:utos)?\\b)?)?(?![\\p{L}\\d])(?:\\s+em ponto\\b)?(?:\\s+(da |de )?(manha|matina|tarde|noite|madrugada)\\b)?`, 'gu');
const RE_FIXA = /\b(?:(ao|a|as|pelo|ate o|ate a)\s+)?(?:(meio[- ]?dia)|meia[- ]?noite)\b(?:\s+e\s+(meia|quinze|dez|vinte|trinta|quarenta|[1-5][05])\b(?![:/]|\s*h\b))?/g;
// "10 pras 9", "quinze para as três", "5 pro meio-dia": os minutos que faltam para a hora
const RE_FALTAM = new RegExp(`\\b(?:(as)\\s+)?(5|10|15|20|25|cinco|dez|quinze|vinte e cinco|vinte)(?:\\s+min(?:utos)?)?\\s+(?:pras?|para as?|pro|para o)\\s+(?:(\\d{1,2}|${EXTENSO})(?:\\s?(?:h|hs|horas?))?|(meio[- ]?dia)|(meia[- ]?noite))(?![\\p{L}\\d:])(?:\\s+(?:da |de )?(manha|tarde|noite|madrugada)\\b)?`, 'gu');

const RE_INFINITIVO = /(?:^|\s)[a-z]+(?:[aei]r|por)\s+$/; // "buscar AS 3 crianças", "comprar 2 e meia"
const RE_GASTA_TEMPO = /\b(?:estudar|dormir|treinar|correr|trabalhar|jogar|descansar|caminhar|meditar|ler|esperar|pedalar|assistir|ficar|ensaiar|passar|gastar|dura|durar|demora|demorar|leva|levar)\s+$/; // "estudar 2 horas"
const RE_QUANTO_DURA = /(?:^|\s)(?:de|em|por|durante|umas?|cada|mais|menos|quase|cerca de)\s+$/; // "o simulado DE 4 horas", "chegou EM 24h"
const RE_POR_VOLTA = /\b(?:(?:por volta|perto|antes|depois|a partir) d[aeo]s?|cerca das)\s+$/; // "por volta de 15 horas" é o relógio
const RE_APROXIMADA = /(?:^|\s)(?:(?:umas?|mais ou menos|cerca de|quase|em torno de|la por)\s+)+$/; // "sexta umas 15 horas"
const RE_DE_COISA = /^\s+de (?!\S*(?:[aei]r|por)\b|casa\b|novo\b)/; // "2h DE estudo"; "9h de ligar" é a hora
const RE_COMECO = /^(?:[\s,;:]|\b(?:daqui a pouco|mais tarde|de|da|do|no|na|em|para|pra|que|me|lembra|lembre|la|ja)\b)*$/;
const DIA_ANTES = `\\b(?:amanha|hoje|hj|todo dia|todos os dias|diariamente|dias uteis|tod[oa]s? (?:as )?(?:manha|tarde|noite)s?|(?:${DIAS_RE})s?(?:[- ]feira)?|(?:seg|ter|qua|qui|sex|sab|dom)|dia (?:\\d{1,2}|[a-z]+)|\\d{1,2}\\/\\d{1,2}(?:\\/\\d{2,4})?|(?:${MESES_RE})(?: de \\d{4})?|que vem|natal)`;
const RE_DEPOIS_DO_DIA = new RegExp(`${DIA_ANTES}(?:\\s+(?:de |da |a )?(?:manha|tarde|noite|cedo))?[\\s,]*$`);
const RE_ANTES_DO_DIA = new RegExp(`^[\\s,]*(?:(?:de|da|do|no|na|em)\\s+)?(?:amanha|hoje|depois de amanha|(?:${DIAS_RE})|dia \\d|\\d{1,2}\\/\\d{1,2}|\\d{1,2} de (?:${MESES_RE}))\\b`);
const RE_PAUSA = /^\s*(?:$|[,.;:!?)–—-]|(?:de|da|do|pra|pro|para|que|no|na|em|com|hoje|amanha)\s|[a-z]+(?:[aei]r|por)(?:\s|$))/; // depois da hora a frase para, liga ou diz o que fazer

const RE_DURA_DE_ATE = /(?:^|\b(?:aula|plantao|reuniao|turno|expediente|curso|treino|ensaio|oficina|evento|live|trabalho|atendimento|palestra))\s*$/;
const RE_TEM_HORA_NO_NOME = /\b(?:jornal|novela|missa|culto|jogo|sessao|filme|programa|trem|onibus|voo|alarme|turma|horario|consulta|exame|dentista|jantar|almoco|reserva)\s+$/;
const RE_FAIXA = /\b(?:(das|de|entre(?: as)?)\s+)?(\d{1,2})(?:\s*(?::|hrs?|hs|h|horas?)(?:\s?(\d{2}))?)?\s+(as|ate as|ate o|ate|ao|a|e as|e o|e)\s+(?:(\d{1,2})(?:\s*(?::|hrs?|hs|h|horas?)(?:\s?\d{2})?)?|(meio[- ]?dia)|meia[- ]?noite)(?![\p{L}\d/])(?:\s+(?:da |de )(manha|tarde|noite)\b)?/gu;
/**
 * "das 14h às 16h", "9h às 10h", "de 8 ao meio-dia", "entre as 8 e as 12": o começo é a hora, o fim não ("das 2 às 4 da tarde" começa às 14h).
 * Não são faixa: "aula de 2h às 15h", "a parcela 10 de 12 às 15h", "a reunião das 14h às 9h" e "ver a novela das 9 às 21h" (o nome tem hora).
 */
function faixas(n) {
  const saida = [];
  for (const m of n.matchAll(RE_FAIXA)) {
    const antes = n.slice(0, m.index); const entre = /^entre/.test(m[1] ?? ''); const tarde = /tarde|noite/.test(m[7] ?? '');
    let de = Number(m[2]); let ate = m[5] ? Number(m[5]) : m[6] ? 12 : 24;
    if (tarde && ate < 12) ate += 12;
    if (tarde && de + 12 <= ate) de += 12;
    if (de > 23 || ate > 24 || !(de < ate || (de >= 17 && ate <= 9)) || entre !== /^e/.test(m[4])) continue;
    if (!m[7] && !/[h:]| as |meio|meia/.test(m[0])) continue; // "de 10 a 20 páginas"
    if (!m[1] && (de < 6 || !/^\d+(?::|\s?h)/.test(m[0]) || (m[4] === 'a' && m[5]) || RE_GASTA_TEMPO.test(antes) || RE_QUANTO_DURA.test(antes))) continue; // "estudar 8h às 20h"
    if (m[1] === 'de' && ((de < 6 && !m[7]) || !(RE_DURA_DE_ATE.test(antes) || RE_DEPOIS_DO_DIA.test(antes)))) continue;
    if (RE_TEM_HORA_NO_NOME.test(antes) && ate - de > 4) continue;
    saida.push({ ini: m.index, fim: m.index + m[0].length, h: de, min: Number(m[3] ?? 0) });
  }
  return saida;
}

/** Onde o número está: logo depois do dia ("amanhã 9h", "sexta umas 15 horas") ou no começo da frase ("9h de ligar")? */
function lugar(n, x) {
  const antes = n.slice(0, x.ini).replace(RE_APROXIMADA, ' ');
  return { depoisDoDia: RE_DEPOIS_DO_DIA.test(antes), comeco: RE_COMECO.test(antes) };
}

/** Quanto este número parece uma hora do relógio: 0 (não é) a 3 (dito como hora). */
function nota(x, n, original) {
  const antes = n.slice(0, x.ini); const depois = n.slice(x.fim); const { depoisDoDia, comeco } = lugar(n, x);
  const contaCoisas = new RegExp(`^${COISAS}`).test(depois) && !/^\s+\p{Lu}/u.test(original.slice(x.fim)); // "as 5 Carlos na rodoviária"
  const pausa = RE_PAUSA.test(depois);
  if (x.faltam) return x.prep || depoisDoDia || comeco ? 3.5 : 0; // "mandar 10 pras 9 pessoas" não é hora
  if (x.fixa) {
    if (x.prep || depoisDoDia || comeco) return 3;
    return /\bd[oa]\s+$/.test(antes) ? 1 : /^\s*(?:$|[,.;!?]|(?:de|pra|para)\s)/.test(depois) ? 2 : 1.5; // "o almoço DO meio-dia"; "ver Meia-noite em Paris"
  }
  if (!x.prep && !x.marca && /\bdia\s+$/.test(antes) && (!/\btodo dia\s+$/.test(antes) || x.comDa === 'de ')) return 0; // "dia 5 de manhã" é o dia 5; "todo dia 5 da manhã", a hora
  if (RE_POR_VOLTA.test(antes) && (x.marca || x.per || /das\s+$/.test(antes))) return 3;
  const emHoras = /^hora/.test(x.marca ?? '');
  if (x.prep === 'pelas' || x.prep === 'ate as') return 3;
  if (x.prep && /[àáÀÁ]/.test(original[x.ini] ?? '')) return contaCoisas && x.extenso && !x.marca && !x.per && !x.meia ? 0 : 3; // "dar banho às duas cachorras"
  if (x.prep === 'as') {
    if (x.per || (x.marca && !emHoras)) return 3;
    if (contaCoisas) return x.extenso || (RE_INFINITIVO.test(antes) && (x.h < 6 || emHoras)) ? 0 : 1; // "buscar as 3 crianças", "cobrar as 2 horas extras"; em "mandar as 8 fotos" fica o 8, se não houver outra hora
    return pausa || x.meia ? 3 : 2;
  }
  if (x.prep === 'a') {
    if (/\d\s+$/.test(antes)) return 0; // "3 a 2"
    if (x.per || x.marca) return 2;
    return pausa && !x.extenso && !RE_INFINITIVO.test(antes) ? 1 : 0;
  }
  if (x.per) return x.comDa ? 3 : x.marca ? 2 : x.extenso ? 0 : 1; // "9 da noite"; "ficar 1 noite"
  if (x.h > 23 && x.marca !== ':' && !depoisDoDia) return 0; // "o suporte 24h"; "25:00" é hora que não existe
  if (x.marca && RE_APROXIMADA.test(antes) && !RE_DE_COISA.test(depois)) {
    if (depoisDoDia || comeco) return 2.5;
    if (x.h >= 6 && !RE_GASTA_TEMPO.test(antes.replace(RE_APROXIMADA, ' '))) return 1.5; // "ligar umas 8 horas"; "estudar umas 8 horas" é duração
  }
  if (emHoras) {
    if (RE_QUANTO_DURA.test(antes) || RE_GASTA_TEMPO.test(antes) || /^\s+(?:extras?|seguidas?|diretas?)/.test(depois) || RE_DE_COISA.test(depois)) return 0;
    return x.extenso ? (depoisDoDia ? 2 : 0) : RE_INFINITIVO.test(antes) ? 1 : 2;
  }
  if (x.marca === ':' && /[a-z]\s+$/.test(antes) && !depoisDoDia) return 1; // "ler João 3:16"
  if (x.marca) return depoisDoDia ? 2.5 : RE_QUANTO_DURA.test(antes) || RE_GASTA_TEMPO.test(antes) ? 1 : 2; // "a prova DE 4h"
  if (x.meia) return depoisDoDia || (x.meia === 'meia' && pausa && comeco) ? 2 : 0; // "amanhã 9 e meia"
  return 0;
}

/**
 * A hora junto do dia ou no começo da frase é a do lembrete, e as outras são do assunto: "amanhã 9h de confirmar o jantar das 8 da noite". "amanhã 2h de estudo às 15h" não entra: é duração.
 */
function bonus(c, n, duracao) {
  const depois = n.slice(c.fim); const antesDoDia = RE_ANTES_DO_DIA.test(depois);
  const { depoisDoDia, comeco } = lugar(n, c); const junto = depoisDoDia || (duracao && ligados(n, duracao, [c.ini, c.fim]));
  if (c.nota < 2 || (RE_DE_COISA.test(depois) && !antesDoDia)) return junto || antesDoDia ? 0.2 : 0;
  return junto || comeco ? 1 : antesDoDia ? 0.9 : 0;
}

/**
 * @param duracao [início, fim] de "daqui a 2 dias", quando ela já diz o dia: aí só vale a hora colada nela ou dita como hora ("daqui a 2 dias de renovar o plano de 12h").
 * @returns {null | { ini, fim, h, min, per, faixa }} `h` como foi dita (o período ainda não somado); `faixa`: o trecho fica no texto ("reunião das 14h às 16h")
 */
export function acharHora(n, original = n, { duracao = null } = {}) {
  const daFaixa = faixas(n);
  const candidatos = [];
  for (const m of n.matchAll(RE_FALTAM)) {
    const hora = m[3] ? (/^\d/.test(m[3]) ? Number(m[3]) : POR_EXTENSO[m[3]]) : m[4] ? 12 : 24; const falta = /^\d/.test(m[2]) ? Number(m[2]) : MINUTOS[m[2]];
    const cheia = m[6] && /tarde|noite/.test(m[6]) && hora < 12 ? hora + 12 : hora || 24;
    if (cheia <= 24) candidatos.push({ ini: m.index, fim: m.index + m[0].length, prep: m[1], faltam: true, h: cheia - 1, min: 60 - falta });
  }
  for (const m of n.matchAll(RE_FIXA)) candidatos.push({ ini: m.index, fim: m.index + m[0].length, prep: m[1], fixa: true, h: m[2] ? 12 : 0, min: MINUTOS[m[3]] ?? Number(m[3] ?? 0) });
  for (const m of n.matchAll(RE_NUMERO)) {
    const ini = m.index; const fim = ini + m[0].length;
    if (candidatos.some((c) => c.fixa && ini < c.fim && fim > c.ini)) continue;
    const extenso = !/^\d/.test(m[2]);
    candidatos.push({ ini, fim, prep: m[1], extenso, h: extenso ? POR_EXTENSO[m[2]] : Number(m[2]), marca: m[3], meia: m[5], min: m[4] ? Number(m[4]) : MINUTOS[m[5]] ?? Number(m[5] ?? 0), comDa: m[6], per: m[7] });
  }
  const lidos = [...candidatos.map((c) => ({ ...c, nota: nota(c, n, original) })), ...daFaixa.map((f) => ({ ...f, faixa: true, nota: 3 }))]
    .filter((c) => c.nota > 0 && (!duracao || c.nota >= 2 || ligados(n, duracao, [c.ini, c.fim])))
    .map((c) => ({ ...c, nota: c.nota + bonus(c, n, duracao) }))
    .sort((a, b) => b.nota - a.nota || a.ini - b.ini);
  return lidos[0] ?? null;
}
