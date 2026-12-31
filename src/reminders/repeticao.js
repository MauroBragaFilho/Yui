/**
 * A REPETIÇÃO dita na frase: "todo dia", "toda terça e quinta", "às terças", "de segunda a sexta", "toda noite", "todo dia 5", "toda semana".
 * A mesma expressão pode dizer QUANDO lembrar ("toda terça às 19h de ir no vôlei") ou ser do ASSUNTO ("amanhã às 9h de avisar que o treino é toda terça"). Aqui todas as
 * repetições da frase são achadas e cada uma recebe um papel; a do assunto fica no texto e não muda quando lembrar. Na dúvida, a Yui pergunta em vez de gravar errado.
 *
 * Só regras, sobre o texto já normalizado (`normChars`: sem acento, em minúsculas, com as mesmas posições do original).
 */
import { DIAS_RE, ligados } from './periodoSemDia.js';
import { COISAS } from './horaDita.js';
import { LISTA_COM_FDS, TODO, acharMenos, diasDaRepeticao, diasDitos, ficaDeFora, lerDias, nomeDosDias, nomesDos, repeticaoDosDias, semanasTodas } from './diasDaSemana.js';

// o dia do mês, em número ou por extenso: "5", "1º", "primeiro", "vinte e cinco"
const DEZENOVE = ['um', 'dois', 'tres', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze', 'treze', 'quatorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
const DIA_EXTENSO = `primeiro|trinta e um|trinta|vinte e (?:${DEZENOVE.slice(0, 9).join('|')})|vinte|catorze|${DEZENOVE.slice(1).reverse().join('|')}`;
export const NUM_DO_DIA = `1[º°o]|\\d{1,2}|${DIA_EXTENSO}`;
export const diaDito = (t) => (/^\d/.test(t) ? parseInt(t, 10) : t === 'primeiro' ? 1 : t.split(' e ').reduce((s, p) => s + (p === 'vinte' ? 20 : p === 'trinta' ? 30 : p === 'catorze' ? 14 : DEZENOVE.indexOf(p) + 1), 0));

const RE_DIA_UTIL = new RegExp(`\\b(?:(?:${TODO} (?:os )?|n?os |em )?(?:dias uteis|dias? de semana)|(?:${TODO}|(?:a )?cada) dia util)\\b`, 'g');
const RE_TODO_DIA = new RegExp(`\\b(?:${TODO} os dias|(?:todo|td) dia(?= \\d{1,2}(?:\\s*(?:h|:\\d)|\\s+(?:e (?:meia|quinze|trinta|\\d{2})|pras? |em ponto|da (?:manha|tarde|noite)))|(?! \\d| primeiro\\b))|diariamente|todo santo dia)\\b`, 'g');
const RE_TODA_NOITE = new RegExp(`\\b(${TODO} (?:as )?)(manha|tarde|noite)s?\\b`, 'g');
const RE_DE_DIAS = new RegExp(`^\\s+d[aeo]s?\\s+(${LISTA_COM_FDS})`, 'u'); // "toda noite DE SEXTA"
const DO_MES = '(?: d[eo] (?:cada |todo )?mes\\b(?! (?:que|q) vem))?';
const RE_DIA_DO_MES = new RegExp(`\\b(?:todo|td|cada) dia (\\d{1,2}|primeiro)\\b${DO_MES}`, 'g');
// "todo dia cinco pagar o aluguel" é o dia do mês; "todo dia seis da manhã", "todo dia oito e meia" e "todo dia dez flexões", não
const RE_DIA_DO_MES_EXTENSO = new RegExp(`\\b(?:todo|td) dia (${DIA_EXTENSO}|um)\\b(?=\\s*(?:$|[,.;!?])|\\s+(?:(?:de\\s+)?[a-z]+(?:[aei]r|por)\\b|(?:as|ao|pelas|a partir)\\s|d[eo]\\s+(?:cada\\s+|todo\\s+)?mes\\b|\\d{1,2}\\s*[h:]))${DO_MES}`, 'g');
const RE_TODO_MES = new RegExp(`\\b(?:(?:todo|td) mes|mensalmente)\\b(?:,? (?:(?:no|todo) )?dia (${NUM_DO_DIA})(?![\\p{L}\\d]))?|\\bcada mes,? (?:no )?dia (${NUM_DO_DIA})(?![\\p{L}\\d])|\\bdia (${NUM_DO_DIA}) (?:de )?(?:todo|td|cada) mes\\b`, 'gu'); // "todo mês no dia 15"
// o que ela ainda não sabe repetir: pergunta, em vez de gravar outra coisa
const N_DIAS = '\\d{1,2}(?:(?:\\s*,\\s*|\\s+e\\s+)(?:(?:(?:todo|n?o)\\s+)?dia\\s+)?\\d{1,2}(?!\\d|\\s*(?:h|:\\d|/)))+(?!\\s*(?:,|\\se\\s)\\s*\\d)';
const RE_DOIS_DIAS_DO_MES = new RegExp(`\\b(?:(?:todo|td) dia|${TODO} os dias|(?:todo|td|cada) mes,? (?:n?os? )?dias?) ${N_DIAS}${DO_MES}|\\b(?:n?os? )?dias? ${N_DIAS} (?:de )?(?:todo|td|cada) mes\\b`, 'g'); // "todo dia 5 e 20"
const ORDEM = '(?:primeir|segund|terceir|quart|quint|ultim)[ao]s?';
const RE_ORDEM_NO_MES = new RegExp(`\\b(?:${TODO}|cada) (?:[ao]s? )?${ORDEM} (?:${DIAS_RE})s?(?:[- ]feiras?)? d[eo] (?:cada |todo )?mes\\b|\\b(?:n?[ao] )?${ORDEM} (?:${DIAS_RE})s?(?:[- ]feiras?)? (?:de )?(?:cada|${TODO}) mes\\b|\\b(?:${TODO} mes|mensalmente),? (?:n?[ao] )?${ORDEM} (?:${DIAS_RE})(?:[- ]feira)?\\b`, 'g'); // "toda primeira segunda do mês", "todo mês na primeira segunda"

const RE_COISAS = new RegExp(`^(?:${COISAS}|\\s+(?:minutos?|min|horas?|comprimido|capsula|copo|litro|dose|gota|colher|pagina|capitulo|flexao)\\b)`); // "todo dia 30 minutos de caminhada"
const RE_ALTERNADO = new RegExp(`\\b(?:(dia|semana|mes|${DIAS_RE})s? sim,? (?:e )?(?:(?:um |uma |o |a )?(?:outr[oa]|\\1) )?nao|(?:em |n?[ao]s? )?(?:(?:dias?|semanas?|mes|meses|${DIAS_RE})s?(?:[- ]feiras?)? alternad[ao]s?)|quinzenalmente|de (\\d{1,2}|dois|duas|tres|quatro|cinco|dez|quinze) em \\2 (?:dias|semanas|meses)|(?:a )?cada (?:\\d{1,2}|dois|duas|tres|quatro|cinco|dez|quinze) (?:dias|semanas|meses))\\b`, 'g'); // "dia sim, dia não"
const RE_DE_HORA_EM_HORA = /\b(?:(?:de|a cada) (\d{1,2}|duas|tres|quatro|cinco|seis|oito|doze)(?: horas?)? em \1|(?:a )?cada (?:\d{1,2}|uma|duas|tres|quatro|cinco|seis|oito|doze|quinze|vinte|trinta))\s*(?:h|hs|hrs|horas?|min|minutos?)\b|\bde hora em hora\b|\b(?:a )?cada hora\b/g; // "de 8 em 8 horas"
const RE_CONTADOS = /(?<!\b(?:as|pelas) )\b(?:\d{1,3}|dois|duas|tres|quatro|cinco|seis|sete|oito|dez|quinze|vinte|trinta|quantos)\s+$/; // "o prazo de 5 DIAS ÚTEIS"
const RE_EM_DIAS_UTEIS = /\b(?:em(?: ate)?|dentro de|da(?:qu|k)i(?: a)?|depois de|apos)\s+(?:\d{1,3}|dois|duas|tres|quatro|cinco|seis|sete|oito|dez|quinze|vinte|trinta) dias uteis\b/g; // "EM 5 DIAS ÚTEIS de cobrar o banco"
const RE_POR_UM_TEMPO = /(?:^|[\s,])((?:so|somente|apenas)\s+(?:(?:n?[ao]|durante [ao])\s+)?(?:(?:n?(?:est|ess)a\s+)semana|semana (?:que|q) vem|proxima semana|(?:n?(?:est|ess)e\s+)mes|mes (?:que|q) vem|proximo mes))\b/; // "toda terça às 19h, SÓ ESSA SEMANA"

const RE_SO_INICIO = /^(?:[\s,;:]|\b(?:de|da|do|no|na|nos|em|para|pra|pro|a|o|as|que|me|lembra|lembre|so|ai|tambem)\b)*$/;
const RE_PERIODO_DO_DIA = /\b(?:a|de|da|pela)\s(?:manha|tarde|noite)\b/g;
const RE_VERBO_SER = /(?:^|\s)(?:é|eh|são|será|serão|vai ser|vão ser|fica|ficam|ficou|virou|cai|passou a ser|(?:passou|mudou|foi) (?:para|pra))\s+$/i;
const RE_ACAO = /\b(?:[a-z]+[aeio]r|ir)\s/;
const RE_GENITIVO = /(?:^|\s)(?:d[aeo]s?|sobre(?: [ao]s?)?|pr[ao]s?|para(?: [ao]s?)?)\s+$/;
// "avisar que a loja fecha ...", "ver se o banco abre ...", "ligar pra clínica que só atende ...": a repetição está dentro da outra oração. A vírgula encerra: "avisar que mudou, toda terça"
export const RE_ORACAO = /\b[a-z]+[aei]r\s+(?:[^\s,]+\s+){0,4}(?:que(?! vem\b)|se|quem|quando|porque|pq|onde|quanto)\s+[^,]*$|\S\s+(?<!\b(?:semana|mes|ano|segunda|terca|quarta|quinta|sexta|sabado|domingo)\s+)que\s+(?:[^\s,]+\s+){1,3}$/;
const RE_AVISAR_QUE = /\b(?:avisar|dizer|falar|contar|informar|confirmar)\b[^,]*\sque\s/;
const RE_TEM_DIAS = /\b(?:planos?|cursos?|aulas?|turnos?|expediente|jornada|atendimento|pacotes?|assinatura|contrato|escalas?|cardapios?|horarios?|funcionamento|plantao|plantoes|programacao|promocao|promocoes|precos?)(?:\s+d[aeo]s?\s+\S+)?\s+$/; // "a ESCALA de segunda a sábado"
const RE_FIM = /^[\s.!?]*$/;
const RE_SO_A_HORA = /^\s*(?:(?:as|a|pelas)\s+)?\d{1,2}(?::\d{2}|\s*h(?:s|rs|\d{2})?)?\s+(?:n?[ao]s?\s+)?$/; // "seg a sex às 7 sáb às 9 acordar"
// "como eram bons os domingos", "que o mercado fecha aos domingos", "quanto eu gasto aos fins de semana": conversa, a não ser que haja o que fazer ("que tenho que regar aos sábados")
const RE_CONVERSA = /^\s*(?:d[eo]\s+)?(?:que|como|quanto|quantos|quantas|quando|onde|qual|quais|quem|por ?que|pq|se|o que)\b/;
const RE_TEM_QUE = /\b(?:tenho|temos|tem|preciso|precisamos|devo)\s+(?:que\s+|de\s+)?[a-z]+(?:[aei]r|por)\b/;
const RE_INFINITIVO = /\b(?:[a-z]+(?:[aei]r|por)|ir)\s/;
const RE_FATO = /(?:[aei]r|por)\s(?:.*\s)?(?:que|quem|quanto|onde|se|como)\s/; // "ver SE a farmácia abre aos sábados", "pagar a moça QUE vem às sextas"
const RE_COM_SO = /(?:^|[\s,])((?:mas\s+)?(?:so|somente|apenas)\s+(?:(?:n?[ao]s?|aos?|de|em)\s+)?)$/; // "todo dia às 7h correr SÓ nos dias úteis"
const RE_DOIS_PERIODOS = /^\s+(?:de |a |pela )?(manha|tarde|noite)\s*(?:,|e)\s+(?:de |a |pela )?(?!\1)(manha|tarde|noite)\b/; // "todo dia de manhã e de noite"
const DOIS_HORARIOS = 'São dois horários no mesmo dia. Me diz as horas, por exemplo: “todo dia às 8h e às 20h”.';

/**
 * @param {{ n: string, original: string, hora: null | { ini: number, fim: number }, outros?: { ini: number, fim: number, duracao?: boolean, semana?: number, diaDoMes?: number, comeca?: number, ate?: boolean }[], hoje: { dia: number, semana: number } }} o
 *   `outros`: os outros "quandos" da frase (amanhã, quinta, dia 20, daqui a 2 horas); `semana` é o dia da semana dele, quando se sabe, e `diaDoMes`, o 5 de "dia 5"; `comeca`: é
 *   o início ("a partir de amanhã") e `ate`, o fim ("até dia 30") da repetição, não outro quando
 * @returns {{ n: string, repeat: object | null, spans: [number, number][], pergunta: string | null, periodo?: string, semDia?: boolean }} `n` com o que é do assunto em branco (vira "x"), para
 *   o resto da leitura não usar; `periodo`: o "noite" de "toda noite de sexta"; `semDia`: "toda semana" ou "todo mês", sem dizer o dia (vale o de hoje, ou o do lembrete que já existe)
 */
export function acharRepeticao({ n, original, hora, outros = [], hoje }) {
  const h = hora && [hora.ini, hora.fim];
  const dito = (t) => original.slice(...t).trim().toLowerCase();
  const pronto = (r) => ({ n, repeat: null, spans: [], pergunta: null, ...r });
  const semHora = (h ? n.slice(0, h[0]) + ' '.repeat(h[1] - h[0]) + n.slice(h[1]) : n).replace(RE_PERIODO_DO_DIA, (t) => ' '.repeat(t.length));
  const noInicio = (c) => RE_SO_INICIO.test(semHora.slice(0, c[0]));
  const comHora = (c) => Boolean(h) && ligados(n, c, h);
  const cruza = (a, b) => a[0] < b[1] && b[0] < a[1];

  // ── 1) todas as repetições da frase ──
  const achadas = [];
  const por = (c) => { if (!achadas.some((x) => cruza(x.trecho, c.trecho))) achadas.push({ sai: [c.trecho], ...c }); };
  const cada = (re, faz) => { for (const m of n.matchAll(re)) { const c = faz(m); if (c) por({ trecho: [m.index, m.index + m[0].length], ...c }); } };
  cada(RE_ORDEM_NO_MES, (m) => ({ tipo: 'mensal', repeat: null, naoSei: `Ainda não sei repetir assim (“${dito([m.index, m.index + m[0].length])}”). Me pede um de cada vez, com a data, ou um dia fixo, como “todo dia 5 às 9h”.` }));
  cada(RE_DOIS_DIAS_DO_MES, (m) => {
    const horas = /^(?:todo|td) dia (\d{1,2}) e (\d{2})$/.exec(m[0]); const naHora = Boolean(h) && cruza(h, [m.index, m.index + m[0].length]) && !/\bas \d|\d\s*(?:h\b|:\d)/.test(n.slice(0, m.index) + n.slice(m.index + m[0].length));
    if (horas && naHora && /^(?:30|45)$/.test(horas[2]) && horas[1] !== '15') return null; // "todo dia 8 e 30" é a hora; "todo dia 15 e 30" e "todo dia 10 e 20", pergunta
    return { tipo: 'mensal', repeat: null, naoSei: `Ainda não junto dois dias do mês num lembrete só. Me pede um de cada vez, como “todo dia 5 às 9h”.${horas && naHora ? ` Se for o horário, diga “todo dia às ${horas[1]}:${horas[2]}”.` : ''}` };
  });
  cada(RE_ALTERNADO, (m) => ({ tipo: 'mensal', repeat: null, alterna: true, naoSei: `Ainda não sei repetir assim (“${dito([m.index, m.index + m[0].length])}”). Me pede um de cada vez, com a data, ou em dias fixos da semana, como “toda segunda, quarta e sexta às 8h”.` }));
  cada(RE_DE_HORA_EM_HORA, (m) => ({ tipo: 'mensal', repeat: null, horas: true, naoSei: `Ainda não sei repetir de hora em hora (“${dito([m.index, m.index + m[0].length])}”). Me diz os horários, por exemplo: “todo dia às 8h e às 20h”.` }));
  cada(RE_EM_DIAS_UTEIS, () => ({ tipo: 'mensal', repeat: null, horas: true, naoSei: 'Ainda não sei contar dias úteis. Me diz a data, por exemplo: “dia 20 às 9h”.' }));
  cada(RE_DIA_UTIL, (m) => (/^dias uteis/.test(m[0]) && RE_CONTADOS.test(n.slice(0, m.index)) ? null : { tipo: 'todo', repeat: { kind: 'weekdays' }, objeto: /^os\b/.test(m[0]) && /[aeio]r\s+$/.test(n.slice(0, m.index)) })); // "contar OS dias úteis do mês"
  cada(RE_DIA_DO_MES_EXTENSO, (m) => ({ tipo: 'mensal', repeat: { kind: 'monthly', day: diaDito(m[1]) } }));
  cada(RE_TODO_DIA, () => ({ tipo: 'todo', repeat: { kind: 'daily' } }));
  cada(RE_TODA_NOITE, (m) => {
    const fim = m.index + m[0].length; const de = RE_DE_DIAS.exec(n.slice(fim));
    if (!de) return { tipo: 'periodo', repeat: { kind: 'daily' }, periodo: m[2] };
    const dias = lerDias(de[1]); // "toda noite de sexta": é toda sexta
    return { tipo: 'toda', trecho: [m.index, fim + de[0].length], dias, repeat: repeticaoDosDias(dias), periodo: m[2] };
  });
  const ditos = diasDitos(n, h, noInicio);
  const fimDeSemana = [...n.matchAll(/\b(?:(?:fim|final) de semana|fds|findi)\b/g)].map((m) => ({ tipo: 'um', trecho: [m.index, m.index + m[0].length], dias: [6, 0] })).filter((d) => !ditos.some((x) => cruza(x.trecho, d.trecho))); // sozinho, quem lê é periodoSemDia.js
  const semanas = semanasTodas(n).filter((s) => !ditos.some((d) => cruza(d.trecho, s)));
  for (const d of ditos) {
    const s = semanas.find((x) => ligados(n, d.trecho, x, h)); // "quinta às 19h, toda semana"
    if ((d.tipo === 'um' && !s && !d.outros) || ficaDeFora(n.slice(0, d.trecho[0]))) continue;
    por({ ...d, tipo: s ? 'toda' : d.tipo, sai: s ? [d.trecho, s] : [d.trecho], repeat: d.umaVez || d.outros || (!s && (d.tipo === 'lista' || d.tipo === 'um')) ? null : repeticaoDosDias(d.dias) });
  }
  cada(RE_DIA_DO_MES, (m) => {
    const coisa = Number(m[1]) > 0 && !/mes$/.test(m[0]) && RE_COISAS.exec(n.slice(m.index + m[0].length)); // "todo dia 2 comprimidos": é o dia 2, ou são 2 comprimidos?
    if (!coisa) return { tipo: 'mensal', repeat: { kind: 'monthly', day: diaDito(m[1]) } };
    const tudo = dito([m.index, m.index + m[0].length + coisa[0].length]);
    return { tipo: 'mensal', repeat: null, naoSei: `Não sei se “${tudo}” é todo dia ou só no dia ${m[1]} de cada mês. Diga com a hora, por exemplo: “todo dia às 8h, ${tudo.replace(/^\S+ dia /, '')}” ou “todo mês no dia ${m[1]} às 8h”.` };
  });
  cada(RE_TODO_MES, (m) => {
    const dia = m[1] ?? m[2] ?? m[3];
    if (dia) return { tipo: 'mensal', repeat: { kind: 'monthly', day: diaDito(dia) } };
    if (/\bdias? util\b|\bdias uteis\b/.test(n)) return { tipo: 'mensal', repeat: null, naoSei: 'Ainda não sei repetir pelo dia útil do mês. Me diz um dia fixo, como “todo mês no dia 5 às 9h”.' };
    const trecho = [m.index, m.index + m[0].length]; const o = outros.find((x) => x.diaDoMes && !x.ate && x.comeca === undefined); // "todo mês pagar o aluguel DIA 5"
    if (!o) return { tipo: 'mensal', repeat: { kind: 'monthly', day: hoje.dia }, semDia: true };
    if (RE_GENITIVO.test(n.slice(0, o.ini))) return { tipo: 'mensal', repeat: null, naoSei: 'Todo mês, em que dia? Por exemplo: “todo mês no dia 5 às 9h”.' }; // "todo mês de pagar o boleto DO DIA 20"
    return { tipo: 'mensal', repeat: { kind: 'monthly', day: o.diaDoMes }, sai: [trecho, [o.ini, o.fim]] };
  });
  for (const s of semanas) if (!achadas.some((x) => x.sai.some((t) => cruza(t, s)))) por({ tipo: 'semana', trecho: s, repeat: { kind: 'weekly', weekday: hoje.semana }, semDia: true });

  // ── 2) o papel de cada uma ──
  const forte = (o) => o.comeca === undefined && !o.ate && (o.duracao || noInicio([o.ini]) || comHora([o.ini, o.fim]) || (RE_FIM.test(semHora.slice(o.fim)) && !RE_GENITIVO.test(n.slice(0, o.ini))));
  const papel = (c) => {
    if (/\bnao (?:e |eh )?$/.test(n.slice(0, c.trecho[0])) && ['todo', 'toda', 'semana', 'periodo'].includes(c.tipo)) return 'assunto'; // "levar o lixo na quarta, NÃO toda quarta"
    const outro = outros.find((o) => forte(o) && ![[c.desde ?? c.trecho[0], c.ate ?? c.trecho[1]], ...c.sai].some((t) => cruza([o.ini, o.fim], t)));
    if (c.horas) return !noInicio(c.trecho) && (outro || (h && !cruza(h, c.trecho))) ? 'assunto' : 'duvida'; // "em 3 dias de comprar o remédio de 8 em 8 horas"
    if (c.proximas) { c.repeat = null; return outro ? 'assunto' : 'duvida'; } // "nas próximas sextas às 18h": quantas?
    if (noInicio(c.trecho) && !(c.objeto && outro)) return 'quando';
    if (c.objeto || c.deAlguem) return 'assunto'; // "planejar os fins de semana", "a aula das terças", "ligar pro Domingos"
    const antes = n.slice(0, c.trecho[0]); const colada = comHora(c.trecho);
    if (c.alterna && !colada && outro && !achadas.some((x) => x !== c && cruza(x.trecho, [outro.ini, outro.fim])) && !ligados(n, [outro.ini, outro.fim], c.trecho, h)) return 'assunto'; // "amanhã às 9h de falar do rodízio dia sim, dia não"
    if (c.tipo === 'plural' && !h && !outro) { // sem a hora, "aos domingos" pode ser só conversa; com o que fazer ("regar as plantas aos domingos"), pergunta se é toda semana
      if (!/^(?:aos|n?[ao]s)\s/.test(n.slice(c.trecho[0])) || (RE_CONVERSA.test(antes) && !RE_TEM_QUE.test(antes)) || !RE_INFINITIVO.test(antes) || RE_FATO.test(antes)) return 'assunto';
      c.repeat = null; return 'duvida';
    }
    const oracao = RE_ORACAO.test(antes); const genitivo = RE_GENITIVO.test(antes); const ser = RE_VERBO_SER.test(original.slice(0, c.trecho[0])) && RE_ACAO.test(antes);
    if (c.tipo === 'periodo' && !h && /\bsobre\s/.test(antes)) return 'assunto'; // "falar com o síndico sobre o barulho toda noite"
    const dita = ['todo', 'toda', 'mensal', 'semana'].includes(c.tipo); // "todo", "toda": diz com todas as letras que se repete
    if (outro && (!colada || comHora([outro.ini, outro.fim]) || noInicio([outro.ini]))) {
      if (!colada && (!dita || ser || oracao || genitivo)) return 'assunto'; // "amanhã às 9h de avisar que o treino é toda terça", "daqui a 2 horas de ver a promoção aos sábados"
      if (c.tipo === 'semana' && outro.semana !== undefined) { c.repeat = { kind: 'weekly', weekday: outro.semana }; c.semDia = false; c.sai = [...c.sai, [outro.ini, outro.fim]]; return 'quando'; } // "amanhã às 10h, toda semana": no dia da semana de amanhã
      if (c.tipo === 'toda' && c.repeat && outro.semana !== undefined && diasDaRepeticao(c.repeat).includes(outro.semana)) { c.sai = [...c.sai, [outro.ini, outro.fim]]; return 'quando'; } // "quinta às 19h de ir no vôlei toda quinta"
      if (c.tipo === 'todo' && !outro.duracao) return 'quando'; // "amanhã às 8h de tomar remédio todo dia": começa amanhã
      c.contra = outro; return 'conflito';
    }
    const semQuando = colada || !h; // é a hora dela, ou a frase não tem hora nenhuma
    if (ser) return semQuando ? 'duvida' : 'assunto';
    if (oracao) {
      if (c.tipo === 'plural' || (c.tipo === 'periodo' && !colada)) return 'assunto';
      if (RE_AVISAR_QUE.test(antes) || c.tipo === 'faixa' || c.tipo === 'lista') return semQuando ? 'duvida' : 'assunto';
      return semQuando ? 'quando' : 'duvida'; // "de ver se o portão está trancado todo dia às 22h"
    }
    if (dita) return 'quando';
    if (c.tipo === 'periodo') return genitivo ? 'assunto' : 'quando'; // "o remédio DE toda noite"
    if (c.tipo === 'plural') return semQuando ? 'quando' : 'duvida'; // "às 10h de pedir folga aos sábados"
    if (c.tipo === 'faixa') return c.repeat?.kind === 'weekdays' || (c.dias[0] === 1 && c.dias.length > 3 && !c.dias.includes(0) && !RE_TEM_DIAS.test(antes)) ? 'quando' : 'duvida'; // "pagar o hotel de sexta a domingo"
    return 'duvida';
  };
  for (const c of achadas) c.papel = papel(c);

  // ── 3) a que vale: a do começo da frase, depois a que está com a hora, depois a primeira ──
  const peso = (c) => (noInicio(c.trecho) ? 0 : comHora(c.trecho) ? 1 : 2);
  const escolher = (p) => achadas.filter((c) => c.papel === p).sort((a, b) => peso(a) - peso(b) || a.trecho[0] - b.trecho[0])[0];
  const vale = escolher('quando');
  const naoSei = achadas.find((c) => c.naoSei && c.papel !== 'assunto');
  if (naoSei) return pronto({ pergunta: naoSei.naoSei });
  let conflito = null;
  if (vale) {
    // "todo dia às 7h correr só na terça": o "só" diz os dias, longe do "todo dia"
    for (const d of vale.repeat?.kind === 'daily' || vale.tipo === 'semana' ? [...ditos, ...fimDeSemana] : []) {
      const so = RE_COM_SO.exec(n.slice(0, d.trecho[0])); const c = achadas.find((x) => cruza(x.trecho, d.trecho));
      if (so && c !== vale && c?.papel !== 'assunto') { vale.repeat = repeticaoDosDias(d.dias); vale.semDia = false; vale.sai = [...vale.sai, [d.trecho[0] - so[1].length, d.trecho[1]]]; if (c) c.papel = 'assunto'; break; }
    }
    const outroDia = (dias) => !vale.repeat || dias.some((d) => !diasDaRepeticao(vale.repeat).includes(d));
    for (const c of achadas) {
      if (c === vale || c.papel === 'assunto') continue;
      const junto = ligados(n, vale.trecho, c.trecho, h) || /^\s+e\s+$/.test(n.slice(vale.trecho[1], c.trecho[0]));
      if (c.periodo && vale.periodo && c.periodo !== vale.periodo && junto) return pronto({ pergunta: DOIS_HORARIOS }); // "toda manhã e toda noite"
      const so = RE_COM_SO.exec(n.slice(0, c.trecho[0])); const util = c.repeat?.kind === 'weekdays' && (so || (/^nos\b/.test(n.slice(c.trecho[0])) && RE_FIM.test(semHora.slice(c.trecho[1])))); // "todo dia às 7h correr nos dias úteis"
      if (util && so) c.sai = [[c.trecho[0] - so[1].length, c.trecho[1]]];
      const dias = (x) => ['toda', 'plural', 'faixa', 'lista'].includes(x.tipo) || x.repeat?.kind === 'weekdays';
      const restringe = (a, b) => (a.repeat?.kind === 'daily' && dias(b) && (junto || (util && b === c) || (b.tipo === 'faixa' && b.papel === 'quando' && !RE_TEM_DIAS.test(n.slice(0, b.trecho[0]))))) || (a.tipo === 'semana' && dias(b) && !RE_GENITIVO.test(n.slice(0, b.trecho[0])));
      if (restringe(vale, c)) { vale.repeat = repeticaoDosDias(c.dias ?? [1, 2, 3, 4, 5]); vale.semDia = false; vale.sai = [...vale.sai, ...c.sai]; } // "todo dia, de segunda a sábado", "toda semana às 19h inglês seg e qua"
      else if (restringe(c, vale)) { vale.repeat = repeticaoDosDias(vale.dias ?? [1, 2, 3, 4, 5]); vale.sai = [...vale.sai, ...c.sai]; }
      else if (junto && (c.repeat ? JSON.stringify(c.repeat) !== JSON.stringify(vale.repeat) : outroDia(c.dias))) conflito ??= c; // "todo dia 5 e toda sexta"
      else if (junto) vale.sai = [...vale.sai, ...c.sai];
    }
    if (!h && RE_DOIS_PERIODOS.test(n.slice(Math.max(...vale.sai.map((t) => t[1]))))) return pronto({ pergunta: DOIS_HORARIOS });
    // "toda terça 19h inglês e quinta", "toda terça 19h inglês, quinta também", "toda segunda 7h, sexta 8h pilates": o dia que ficou no fim da frase, ou com outra hora, é outro quando
    if (vale.repeat && (['toda', 'plural', 'faixa'].includes(vale.tipo) || vale.repeat.kind === 'weekdays')) conflito ??= [...ditos, ...fimDeSemana].find((d) => d.trecho[0] > vale.trecho[1] && !achadas.some((c) => c.papel !== 'duvida' && cruza(c.trecho, d.trecho)) && outroDia(d.dias)
      && (/(?:\se|,)\s+(?:(?:tambem|tb|tbm)\s+)?(?:(?:n?[ao]s?|aos)\s+)?$/.test(n.slice(0, d.trecho[0])) || RE_SO_A_HORA.test(n.slice(vale.trecho[1], d.trecho[0]))) && (/^(?:\s+(?:tambem|tb|tbm))?[\s.!?]*$/.test(semHora.slice(d.trecho[1])) || /^\s+(?:(?:as|pelas)\s+\d|\d{1,2}\s*(?:h|:\d))/.test(n.slice(d.trecho[1]))));
  }

  // ── 4) o resultado, ou a pergunta ──
  const nome = (r) => (r.kind === 'daily' ? 'todo dia' : r.kind === 'monthly' ? `todo dia ${r.day}` : nomeDosDias(diasDaRepeticao(r)));
  const nomeDe = (c) => (c.repeat ? nome(c.repeat) : nomesDos(c.dias));
  const c = vale ?? escolher('conflito') ?? escolher('duvida'); const tempo = RE_POR_UM_TEMPO.exec(n);
  if (vale && tempo && vale.tipo !== 'mensal') return pronto({ pergunta: `Ainda não sei repetir só por um tempo (“${dito([tempo.index + tempo[0].length - tempo[1].length, tempo.index + tempo[0].length])}”). Me pede um dia de cada vez. Se for toda semana, diga “${nomeDe(vale)} às…”.` });
  if (conflito) return pronto({ pergunta: `Você disse ${nomeDe(vale)} e também ${nomeDe(conflito)}: qual vale? Se são os dois, me pede um de cada vez.` });
  if (c && c.papel !== 'assunto') {
    if (c.outros) return pronto({ pergunta: `Você disse ${nomesDos(c.dias)} ou ${nomesDos(c.outros)}: qual vale?` });
    if (c.papel === 'conflito') return pronto({ pergunta: `Você disse ${dito([c.contra.ini, c.contra.fim])} e também ${nomeDe(c)}: qual vale?` });
    if (!c.repeat) { // "terça e quinta às 19h": toda semana, ou uma vez em cada dia?
      const dias = nomesDos(c.dias);
      const toda = `tod${/^[sd][áo]/.test(dias) ? 'o' : 'a'} ${dias}`;
      return pronto({
        pergunta: c.umaVez ? `Você disse ${dias} de uma semana só. Me pede um dia de cada vez. Se for toda semana, diga “${toda} às…”.` : `Você disse ${dias}. É toda semana? Então diga “${toda} às…”. Se for uma vez só, me pede um dia de cada vez.`,
        ...(c.umaVez ? {} : { semanal: { dias, frase: `${original.slice(0, c.trecho[0])} ${toda} ${original.slice(c.trecho[1])}`.trim() } }), // o mesmo pedido, para quem responder "sim"
      });
    }
    if (c.papel === 'duvida') return pronto({ pergunta: `Não sei se “${dito(c.trecho)}” é quando eu lembro ou se é do assunto. Se é para repetir, comece com “${nome(c.repeat)} às…”; se é uma vez só, comece com o dia, como “amanhã às…”.` });
  }
  const cobrir = (t, [a, b]) => t.slice(0, a) + 'x'.repeat(b - a) + t.slice(b);
  if (!vale) return pronto({ n: achadas.reduce((t, x) => cobrir(t, x.trecho), n) });

  let { repeat } = vale; const spans = [...vale.sai];
  const menos = repeat.kind === 'monthly' ? null : acharMenos(achadas.reduce((t, x) => (x.papel === 'assunto' ? cobrir(t, x.trecho) : t), n), vale.trecho, h);
  if (menos?.umaData) return pronto({ pergunta: `Ainda não sei pular um dia só (“${dito(menos.trecho)}”). Posso marcar sem pular: diga “${nome(repeat)} às…”.` });
  if (menos) {
    repeat = repeticaoDosDias(diasDaRepeticao(repeat).filter((d) => !menos.dias.includes(d))); spans.push(menos.trecho);
    if (!repeat) return pronto({ pergunta: 'Tirando esses dias, não sobra nenhum. Em quais dias eu lembro?' });
  }
  // com a repetição escolhida, os outros dias da frase são do assunto ("toda terça às 9h de pagar o boleto do dia 20"), menos o que está com a hora ou no começo
  if (repeat.kind === 'daily') for (const o of outros) if (o.diaDoMes && vale.trecho[0] < o.ini && o.ini < vale.trecho[1] && vale.trecho[1] < o.fim && !(h && cruza(h, [vale.trecho[1], o.fim]))) n = cobrir(n, [vale.trecho[1], o.fim]); // "todo dia DOIS comprimidos"
  const texto = outros.filter((o) => !forte(o) && !spans.some((s) => cruza(s, [o.ini, o.fim]))).reduce((t, o) => cobrir(t, [o.ini, o.fim]), n);
  return pronto({ n: texto, repeat, spans, ...(vale.periodo ? { periodo: vale.periodo } : {}), ...(vale.semDia ? { semDia: true } : {}) });
}
