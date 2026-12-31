/**
 * Os dias da semana de uma repetição: "toda terça e quinta", "de segunda a quinta", "às terças", "seg, qua e sex toda semana", "todo dia menos domingo", "todo fim de semana".
 * O lembrete guarda { kind: 'weekly', weekday, dias: [2, 4] }: `dias` são todos (0 = domingo) e `weekday`, o primeiro (quem só conhece `weekday` continua funcionando).
 *
 * Só regras, sobre o texto já normalizado (`normChars`: sem acento, em minúsculas, com as mesmas posições do original).
 */
import { DIAS_RE, ligados } from './periodoSemDia.js';

export const TODO = '(?:tod[oa]s?|tds?)';

const NOMES = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const SEM_ACENTO = NOMES.map((d) => d.normalize('NFD').replace(/[̀-ͯ]/g, ''));
const CURTOS = 'seg|ter|qua|qta|qui|sex|sab|dom';
// "segunda parcela", "quarta vez", "sexta temporada": aqui "segunda" é ordem, não dia da semana. Só nomes em que isso é claro; "segunda-feira" é sempre o dia.
export const ORDINAL_DE = 'vez|vezes|via|parte|opcao|etapa|fase|temporada|rodada|tentativa|edicao|mao|guerra|pessoa|parcela|prestacao|mensalidade|dose|metade|versao|cota|divisao|posicao|colocacao';
const NAO_E_DIA = `(?:${ORDINAL_DE}|vias|partes|opcoes|etapas|fases|temporadas|rodadas|tentativas|edicoes|maos|pessoas|parcelas|doses|versoes|intencoes|de final)`;

const FIM_DE_SEMANA = '(?:(?:fim|fins|final|finais) de semana|fds|findi)';
const UM_DIA = `(?:(?:${DIAS_RE})s?(?:[- ]feiras?)?|(?:${CURTOS})\\b\\.?|[2-6][aª]s?\\.?(?:[- ]?feiras?)?)(?![\\p{L}\\d])(?!\\s+${NAO_E_DIA}\\b)`;
const LIGA = `(?:(?:n?[ao]s?|aos?|de|d[ao]s?|em|${TODO}(?: [ao]s)?|cada) )*`;
const ATE = '(?:\\s+(?:a|ate(?: [ao])?|ao)\\s+|\\s*[-–]\\s*)';
const SEPARA = `(?:\\s*(?:[,/+&;|–-])\\s*(?:e\\s+)?(?:(?:tambem|tb|tbm)\\s+)?|\\s+(?:e|mais|e\\s*/\\s*ou)\\s+(?:(?:tambem|tb|tbm|sempre)\\s+)?|(?<=\\b(?:${CURTOS})\\.?)\\s+(?=(?:${CURTOS})\\b))`;
// "toda segunda quarta e sexta": sem a vírgula, só no começo da frase ("de ver o jogo de quinta sexta às 10h" é na sexta)
const SEPARA_SOLTO = `(?:${SEPARA}|(?<!s)\\s+(?=${UM_DIA})|(?<=s)\\s+(?=(?:${DIAS_RE})s))`;
const ENTRE = `entre\\s+(?:[ao]\\s+)?(?:${UM_DIA})\\s+e\\s+(?:[ao]\\s+)?(?:${UM_DIA})`; // "entre segunda e sexta" vai de um ao outro
const lista = (dia, separa = SEPARA) => { const grupo = `(?:${ENTRE}|${dia}(?:${ATE}${dia})?)`; return `${grupo}(?:${separa}${LIGA}${grupo})*`; };
const DIA_OU_FDS = `(?:${UM_DIA}|${FIM_DE_SEMANA}\\b)`;
const LISTA = lista(UM_DIA);
export const LISTA_COM_FDS = lista(DIA_OU_FDS);
const SEMANA_TODA = `(?:${TODO}(?: as)? semanas?|semanalmente)`;

// "toda terça e quinta", "cada segunda", "toda semana na terça e na quinta", "todo fim de semana"
const reToda = (dias) => new RegExp(`\\b(?:${SEMANA_TODA},?\\s+(?:(?:n?[ao]s?|aos?|de|${TODO}(?: [ao]s)?) )*|(?:a )?(?:${TODO}|cada)\\s+(?:[ao]s?\\s+)?)(${dias})`, 'gu');
const reLista = (dias) => new RegExp(`(?<![\\p{L}\\d])(?:(?:n?[ao]s?|aos?|de|em)\\s+)?(${dias})`, 'gu');
const RE_TODA = reToda(LISTA_COM_FDS); const RE_TODA_SOLTA = reToda(lista(DIA_OU_FDS, SEPARA_SOLTO));
const RE_LISTA = reLista(LISTA); const RE_LISTA_SOLTA = reLista(lista(UM_DIA, SEPARA_SOLTO));
const RE_FINS_DE_SEMANA = /\b(?:(n?os|aos)\s+)?((?:fins|finais) de semana)\b/g;
const RE_MENOS = new RegExp(`(?<!\\s)(?:\\s*[,(]\\s*|\\s+)?\\b(?:menos|exceto|salvo|tirando|fora|sem ser|(?:so|mas) nao|(?:com |a )?excecao)\\s+(?:(?:n?[ao]s?|aos?|de|em|${TODO}(?: [ao]s)?)\\s+)?(${LISTA_COM_FDS})\\)?`, 'gu');
const RE_DIA_NAO = new RegExp(`(?<![\\s,])[\\s,]+(?:(?:n?[ao]s?|aos?)\\s+)?(${LISTA_COM_FDS})\\s+nao(?: (?:precisa|conta|vale|tem))?(?=[\\s.!]*$)`, 'gu'); // "todo dia às 7h, domingo não"
const RE_PLURAL = new RegExp(`\\b(?:${DIAS_RE})s\\b|feiras\\b`);
const RE_DE_ALGUEM = /(?:^|\s)(?:meus|minhas|seus|suas|noss[ao]s|d?(?:ess|est|aquel)[ae]s|pr[ao]s?|para(?: [ao])?|com(?: [ao])?|d[ao]s?|o|a|ao|seu|dona?|tio|tia|sao|e)\s+$/;
const semana = (a, b) => (a + 6) % 7 - (b + 6) % 7; // a semana começa na segunda
const diaDe = (t) => (/^\d/.test(t) ? Number(t[0]) - 1 : { seg: 1, ter: 2, qua: 3, qta: 4, qui: 4, sex: 5, sab: 6, dom: 0 }[t.replace('.', '')] ?? SEM_ACENTO.findIndex((d) => t.startsWith(d)));
const RE_TOKEN = new RegExp(`(${FIM_DE_SEMANA})\\b|entre\\s+(?:[ao]\\s+)?(${UM_DIA})\\s+e\\s+(?:[ao]\\s+)?(${UM_DIA})|(${UM_DIA})(?:${ATE}(${UM_DIA}))?`, 'gu');
const RE_TRACO = new RegExp(`(?<=${UM_DIA})\\s*[-–]\\s*(?=${UM_DIA})`, 'gu');
const semTracos = (trecho) => ([...trecho.matchAll(RE_TRACO)].length > 1 ? trecho.replace(RE_TRACO, ', ') : trecho); // "seg-sex" vai de segunda a sexta; "seg - qua - sex" são três dias
/** "segunda a quarta e sexta" -> [1, 2, 3, 5], na ordem da semana. */
export function lerDias(trecho) {
  const dias = new Set();
  for (const m of semTracos(trecho).matchAll(RE_TOKEN)) {
    if (m[1]) { dias.add(6); dias.add(0); continue; }
    const de = diaDe(m[2] ?? m[4]); const ate = m[3] ?? m[5]; const quantos = ate ? (diaDe(ate) - de + 7) % 7 || 7 : 0; // "de segunda a segunda" é todo dia
    for (let i = 0; i <= quantos; i++) dias.add((de + i) % 7);
  }
  return [...dias].sort(semana);
}

/** O conjunto de dias na repetição guardada: todos = todo dia; segunda a sexta = dias úteis; um só = como sempre foi. */
export function repeticaoDosDias(dias) {
  if (!dias.length) return null;
  if (dias.length === 7) return { kind: 'daily' };
  if (dias.join() === '1,2,3,4,5') return { kind: 'weekdays' };
  return { kind: 'weekly', weekday: dias[0], ...(dias.length > 1 ? { dias } : {}) };
}
export const diasDaRepeticao = (r) => (r.kind === 'daily' ? [1, 2, 3, 4, 5, 6, 0] : r.kind === 'weekdays' ? [1, 2, 3, 4, 5] : r.dias ?? [r.weekday]);

const juntar = (nomes) => (nomes.length > 1 ? `${nomes.slice(0, -1).join(', ')} e ${nomes.at(-1)}` : nomes[0]);
/** "toda terça e quinta", "todo sábado e domingo", "de segunda a quinta" */
export function nomeDosDias(dias) {
  const inicio = dias.filter((d) => !dias.includes((d + 6) % 7)); // "de quinta a domingo", "de domingo a quinta": seguidos, mesmo virando a semana
  if (dias.length > 2 && inicio.length === 1) return `de ${NOMES[inicio[0]]} a ${NOMES[(inicio[0] + dias.length - 1) % 7]}`;
  return `tod${dias[0] === 0 || dias[0] === 6 ? 'o' : 'a'} ${juntar(dias.map((d) => NOMES[d]))}`;
}

// "toda terça e quinta DA SEMANA QUE VEM", "segunda e quarta às 9h DA PRÓXIMA SEMANA", "segunda e quarta QUE VEM": é uma vez só, em dois dias
const RE_UMA_SEMANA_SO = /^(?:\s*,)?\s+(?:so\s+)?(?:(?:d|n)?[ae]ss?[ae]\s+semana\b|(?:d|n)?est[ae]\s+semana\b|(?:d[ae]\s+|n[ao]\s+)?(?:proxima semana|semana (?:que|q) vem)\b|(?:que|q) vem(?=\s*(?:$|[,.;])|\s+(?:as|ao|de|pra)\b|\s+\d))/;
const RE_SO_ESTA = /\b(?:n?est[ae]|n?ess[ae]|proxim[ao])\s+$/; // "NESTA terça e quinta": também é uma vez só
const RE_SEMANA_ANTES = /\b(?:n?a )?(?:semana (?:que|q) vem|proxima semana|(?:n?ess|n?est)[ae] semana)\s*,?\s+(?:d[ae]\s+)?$/; // "SEMANA QUE VEM, terça e quinta"
const RE_PROXIMAS = /(^|\s)(?:n?[ao]s\s+)?(?:\d{1,2}\s+)?(?:proxim|ultim|primeir)[ao]s\s+(?:\d{1,2}\s+)?$/; // "NAS PRÓXIMAS sextas"
const RE_SEGUIDA_DE_NOME = /^\s+(?!(?:as?|ao|de|da|do|das|no|na|nos|nas|em|pra|para|pelas?|toda|todas|tds?|cada|e|ou|ate|menos|exceto|tirando|fora|que)\b)[a-z]/; // "a 2ª e 3ª AULA": é ordem
const RE_SEMANA_TODA = new RegExp(`\\b${SEMANA_TODA}\\b`, 'g');
const fim = (m) => m.index + m[0].length;

/**
 * Todos os dias da semana ditos na frase, sem decidir se são o "quando" ou o assunto (quem decide é repeticao.js).
 * @param {string} n texto normalizado
 * @param {[number, number] | null} h o trecho da hora
 * @param {(t: [number, number]) => boolean} noInicio o trecho está no começo da frase?
 * @returns {{ tipo: 'toda'|'plural'|'faixa'|'lista'|'um', trecho: [number, number], dias: number[], outros?: number[], deAlguem?: boolean, objeto?: boolean, proximas?: boolean, umaVez?: boolean, desde: number, ate: number }[]}
 *   'toda': "toda terça e quinta"; 'plural': "às terças"; 'faixa': "de segunda a quinta"; 'lista': "terça e quinta"; 'um': só "quinta". `outros`: os de depois do "ou".
 *   `deAlguem`: "a aula das terças", "pro Domingos"; `objeto`: "planejar os fins de semana"; `proximas`: "nas próximas sextas"; `umaVez`: é de uma semana só ("semana que vem"), que vai de `desde` a `ate`
 */
export function diasDitos(n, h = null, noInicio = () => false) {
  const semHora = h ? n.slice(0, h[0]) + ' '.repeat(h[1] - h[0]) + n.slice(h[1]) : n;
  const saida = [];
  const por = (tipo, m, dias, resto = {}) => {
    if (saida.some((x) => m.index < x.trecho[1] && x.trecho[0] < fim(m))) return;
    const ou = new RegExp(`^\\s+ou\\s+${LIGA}(${LISTA})`, 'u').exec(n.slice(fim(m)));
    const trecho = [m.index, fim(m) + (ou?.[0].length ?? 0)]; const uma = RE_UMA_SEMANA_SO.exec(semHora.slice(trecho[1])); const antes = tipo === 'toda' ? null : RE_SEMANA_ANTES.exec(semHora.slice(0, m.index));
    saida.push({ tipo, trecho, dias, ...(ou ? { outros: lerDias(ou[1]) } : {}), umaVez: (Boolean(uma) || RE_SO_ESTA.test(n.slice(0, m.index)) || Boolean(antes)) && dias.length > 1, desde: antes?.index ?? m.index, ate: trecho[1] + (uma?.[0].length ?? 0), ...resto });
  };
  const achar = (re, solta) => [...[...n.matchAll(solta)].filter((m) => noInicio([m.index])), ...n.matchAll(re)];
  for (const m of achar(RE_TODA, RE_TODA_SOLTA)) por('toda', m, lerDias(m[1]));
  for (const m of n.matchAll(RE_FINS_DE_SEMANA)) por('plural', m, [6, 0], { objeto: m[1] === 'os', deAlguem: !m[1] && RE_DE_ALGUEM.test(n.slice(0, m.index)) });
  for (const m of achar(RE_LISTA, RE_LISTA_SOLTA)) {
    if (/[2-6][aª]s?\.?$/.test(m[1]) && RE_SEGUIDA_DE_NOME.test(n.slice(fim(m)))) continue;
    const dias = lerDias(m[1]); const antes = n.slice(0, m.index);
    // "às terças e quintas às 19h", "terças 19h"; "a aula das terças" e "ligar pro Domingos 10h" não dizem quando
    const proximas = RE_PLURAL.test(m[1]) && RE_PROXIMAS.exec(antes);
    if (proximas) por('plural', m, dias, { proximas: true, trecho: [proximas.index + proximas[1].length, fim(m)] });
    else if (RE_PLURAL.test(m[1])) por('plural', m, dias, { deAlguem: !/^(?:n?[ao]s|aos)\b/.test(m[0]) && RE_DE_ALGUEM.test(antes), objeto: /^os\b/.test(m[0]) || (/^as\b/.test(m[0]) && /[aeio]r\s+$/.test(antes)) });
    else if (dias.length > 1) por(new RegExp(`${UM_DIA}${ATE}${UM_DIA}`, 'u').test(semTracos(m[1])) ? 'faixa' : 'lista', m, dias);
    else por('um', m, dias);
  }
  return saida;
}
export const semanasTodas = (n) => [...n.matchAll(RE_SEMANA_TODA)].map((m) => [m.index, fim(m)]);

// "menos quinta QUE VEM", "menos sexta SANTA", "menos segunda QUE É FERIADO": pula uma data só, não todas as quintas
const RE_UMA_DATA_SO = /^(?:\s+(?:(?:que|q) vem|agora|santa|gorda|de (?:cinzas|carnaval|pascoa|aleluia|ramos)|d(?:ess|est)a semana|da (?:proxima semana|semana (?:que|q) vem)|dia \d{1,2}|(?:que|q) (?:e|eh|vai ser|sera|for) feriado)\b|\s*,?\s*\d{1,2}\/\d)/;
const RE_MENOS_UMA_DATA = new RegExp(`(?:^|[\\s,(])((?:menos|exceto|salvo|tirando|fora|mas nao)\\s+(?:(?:n?[ao]|em)\\s+)?(?:depois de amanha|amanha|hoje|dia \\d{1,2}|\\d{1,2}/\\d{1,2}|(?:semana (?:que|q) vem|(?:n?(?:est|ess)[ae]|proxim[ao])(?:\\s+(?:(?:${DIAS_RE})(?:[- ]feira)?|semana)|(?=\\s*(?:$|[,.;!)]|(?:as|de|pra|para)\\s|\\d))))))(?![\\p{L}\\d/])`, 'gu');
const RE_DEPOIS_DO_MENOS = /^\s*(?:$|[,.;!)]|(?:as|pelas)\s+\d|\d|(?:pq|porque)\s|(?:e\s+(?:nos?\s+)?feriados?|por favor|pfvr?|pf|ok|blz|beleza|viu|ta(?: bom)?|ne|valeu|vlw|obg|obrigad[oa]|k{2,})(?=[\s.!]*$))/;
const RE_ANTES_MENOS = /\b(?:menos|exceto|salvo|tirando|sem ser|(?:so|mas) nao|excecao)\s+(?:(?:n?[ao]s?|aos?|de|em)\s+)?$/;
/** "todos os dias, exceto ÀS TERÇAS": o que vem antes do dia diz que ele fica de fora */
export const ficaDeFora = (antes) => { const m = RE_ANTES_MENOS.exec(antes); return Boolean(m) && !RE_FAZER_MENOS.test(antes.slice(0, m.index)); };
const RE_FAZER_MENOS = /\b(?:tudo|todos|todas|nada|comer|beber|fumar|gastar|falar|dormir|trabalhar|jogar|usar|mexer|reclamar)\s*$/; // "COMER menos no sábado", "falar de TUDO menos domingo"
/** "todo dia, menos domingo", "todo dia às 8h exceto sábado e domingo": { trecho, dias } dos que ficam de fora, ou null. `umaData`: é uma data só ("menos quinta que vem"). `n` vem com a repetição do assunto coberta de "x". */
export function acharMenos(n, repeticao, hora = null) {
  const noFim = (m, trecho) => !/\bfora\b/.test(m[0]) && !/x{4}\s*$/.test(n.slice(0, m.index)) && !RE_FAZER_MENOS.test(n.slice(0, m.index)) && RE_DEPOIS_DO_MENOS.test(n.slice(trecho[1])); // "todo dia às 6h academia MENOS DOMINGO, viu"
  for (const m of n.matchAll(RE_MENOS_UMA_DATA)) { const trecho = [fim(m) - m[1].length, fim(m)]; if (ligados(n, repeticao, trecho, hora) || noFim(m, trecho)) return { trecho, dias: [], umaData: true }; }
  for (const m of [...n.matchAll(RE_MENOS), ...n.matchAll(RE_DIA_NAO)]) {
    const trecho = [m.index, fim(m)];
    if (trecho[0] < repeticao[1] && repeticao[0] < trecho[1]) continue; // "beber menos aos domingos": esse dia é a própria repetição
    const uma = RE_UMA_DATA_SO.exec(n.slice(trecho[1])); const folga = /^\s*,?\s*(?:que|q|pq|porque)\s+(?:e|eh)\s+(?:(?:o |a )?(?:meu|minha) )?(?:dia de )?(?:folga|descanso)\b/.exec(n.slice(trecho[1])); // "menos domingo, que é folga"
    if (uma) trecho[1] += uma[0].length; else if (folga) trecho[1] += folga[0].length;
    if (ligados(n, repeticao, trecho, hora)) return { trecho, dias: lerDias(m[1]), umaData: Boolean(uma) };
    if (noFim(m, trecho)) return { trecho, dias: lerDias(m[1]), umaData: Boolean(uma) };
  }
  return null;
}

/** Os trechos com dois ou mais dias ("terça e quinta"): o "e" de dentro não separa dois lembretes. */
export const trechosDeDias = (n) => [...n.matchAll(new RegExp(`(?<![\\p{L}\\d])${LISTA_COM_FDS}`, 'gu'))].filter((m) => lerDias(m[0]).length > 1).map((m) => [m.index, m.index + m[0].length]);
export const nomesDos = (dias) => juntar(dias.map((d) => NOMES[d]));
