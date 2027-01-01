/**
 * DE QUANTO EM QUANTO TEMPO e ATÉ QUANDO uma repetição vale: "a cada 2 semanas", "dia sim, dia não", "sextas alternadas", "a cada 3 meses", "todo ano", "até dia 15", "por 7 dias", "só essa semana".
 * No lembrete: `every` (a cada quantos dias, semanas ou meses; sem ele, 1), contado de `base` (o dia da primeira vez, 'AAAA-MM-DD'), e `until` (o último dia, inclusive).
 *
 * Só regras e contas de calendário, sobre o texto já normalizado (`normChars`: sem acento, em minúsculas, com as mesmas posições do original).
 */
import { diasNoMes, somarDias } from '../core/fuso.js';
import { DIAS_RE, ligados } from './periodoSemDia.js';
import { TODO } from './diasDaSemana.js';

export const MESES = { janeiro: 0, fevereiro: 1, marco: 2, abril: 3, maio: 4, junho: 5, julho: 6, agosto: 7, setembro: 8, outubro: 9, novembro: 10, dezembro: 11 };
export const MESES_RE = Object.keys(MESES).join('|');
const DATA_DITA = `(?:dia )?\\d{1,2}(\\/\\d{1,2}(?:\\/\\d{2,4})?| de (?:${MESES_RE}))?`;
/** "de 05/01 a 20/01", "do dia 5 ao dia 20", "de 5 a 20 de janeiro" */
export const RE_DE_DATA_A_DATA = new RegExp(`\\b(?:de |do |desde (?:o )?|a partir d[eo] )(${DATA_DITA}) (?:ao?|ate(?: o)?) (${DATA_DITA})(?!\\d|\\s*(?:h\\b|hs\\b|hrs\\b|horas?\\b|:|\\/))`);

/** "todo dia 10 DE JANEIRO A JUNHO", "toda terça às 19h A PARTIR DE MARÇO ATÉ JUNHO"; o dia do mês na frente ("10 de janeiro a junho") só depois de "todo dia" */
export const RE_DE_MES_A_MES = new RegExp(`(?:\\b(?:a partir de|desde)|(?<!(?<!\\b(?:as|pelas) )\\b\\d{1,2} |\\bprimeiro )\\bde) (${MESES_RE}) (?:a|ate) (${MESES_RE})\\b|(?<=\\b(?:todo|td|cada) dia (?:\\d{1,2}|primeiro),? |\\bmes,? (?:no )?dia (?:\\d{1,2}|primeiro),? )de (${MESES_RE}) (?:a|ate) (${MESES_RE})\\b`);

// ───────────────────────────── as contas ─────────────────────────────
const pad = (n) => String(n).padStart(2, '0');
export const chaveDe = ({ ano, mes, dia }) => `${ano}-${pad(mes)}-${pad(dia)}`;
export const partesDe = (chave) => { const [ano, mes, dia] = String(chave).split('-').map(Number); return { ano, mes, dia }; };
const NOS_DIAS = ['num domingo', 'numa segunda', 'numa terça', 'numa quarta', 'numa quinta', 'numa sexta', 'num sábado'];
const diaDaSemanaDe = ({ ano, mes, dia }) => new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay();
const numeroDoDia = ({ ano, mes, dia }) => Math.round(Date.UTC(ano, mes - 1, dia) / 86_400_000);
const semanaDe = (p) => Math.floor((numeroDoDia(p) + 3) / 7); // a semana começa na segunda (01/01/1970 foi quinta)

/** O dia `p` cai na conta do intervalo ("a cada 2 semanas" a partir da base)? Sem intervalo, sempre. */
export function noIntervalo(repeat, p) {
  if (!(repeat.every > 1) || !repeat.base) return true;
  const b = partesDe(repeat.base);
  const passou = repeat.kind === 'daily' ? numeroDoDia(p) - numeroDoDia(b) : repeat.kind === 'monthly' ? (p.ano - b.ano) * 12 + p.mes - b.mes : semanaDe(p) - semanaDe(b);
  return passou % repeat.every === 0;
}

const noAnoSeguinte = ({ ano, mes }) => ({ ano: ano + 1, mes, dia: diasNoMes(ano + 1, mes) }); // o fim de um mês dito pelo nome
/** O último dia da repetição, em 'AAAA-MM-DD'. `fim`: { n, unidade } (duração, contada da primeira vez) ou { dia, rola } ("até sexta", "até dia 15": o próximo depois da primeira vez). */
export function ultimoDia(fim, primeira) {
  if (fim.n) {
    if (fim.unidade === 'dia' || fim.unidade === 'semana') return chaveDe(somarDias(primeira, fim.n * (fim.unidade === 'semana' ? 7 : 1) - 1));
    const idx = primeira.mes - 1 + fim.n * (fim.unidade === 'ano' ? 12 : 1); const ano = primeira.ano + Math.floor(idx / 12); const mes = (idx % 12) + 1;
    return chaveDe(somarDias({ ano, mes, dia: Math.min(primeira.dia, diasNoMes(ano, mes)) }, -1)); // "por 3 meses" desde 05/01 vai até 04/04
  }
  let { dia } = fim;
  if (fim.rola === 'semana') while (chaveDe(dia) < chaveDe(primeira)) dia = somarDias(dia, 7);
  if (fim.rola === 'mes' && chaveDe(dia) < chaveDe(primeira)) { const mes = (dia.mes % 12) + 1; const ano = dia.ano + (dia.mes === 12 ? 1 : 0); dia = { ano, mes, dia: Math.min(dia.dia, diasNoMes(ano, mes)) }; }
  if (fim.rola === 'ano' && chaveDe(dia) < chaveDe(primeira)) dia = noAnoSeguinte(dia); // "até dezembro", dito no fim de dezembro
  return chaveDe(dia);
}

/** "de 28/12 a 10/01", dito no dia 31: o começo já passou e o fim ainda não. `comeco` é o que foi lido (28/12 do ano que vem); `teto`: quantos dias a faixa pode ter para valer essa leitura. Devolve o fim certo, ou null. */
export function jaComecou(comeco, fim, hoje, teto) {
  let dia = fim?.dia; if (!dia) return null;
  if (fim.rola === 'ano' && chaveDe(dia) < chaveDe(hoje)) dia = noAnoSeguinte(dia); // "de outubro a fevereiro"
  return chaveDe(dia) < chaveDe(comeco) && chaveDe(dia) >= chaveDe(hoje) && numeroDoDia(dia) - numeroDoDia({ ...comeco, ano: comeco.ano - 1 }) <= teto ? { dia } : null;
}

/** "a cada 2 dias", "a cada 2 semanas (terça e quinta)", "todo ano em 10/03": só a parte do intervalo, sem a hora; null = sem intervalo. */
export function nomeDoIntervalo(r, nomesDosDias) {
  if (!(r.every > 1)) return null;
  if (r.kind === 'daily') return `a cada ${r.every} dias`;
  if (r.kind !== 'monthly') return `a cada ${r.every} semanas (${nomesDosDias})`;
  if (r.every % 12) return `a cada ${r.every} meses (dia ${r.day})`;
  return `${r.every === 12 ? 'todo ano' : `a cada ${r.every / 12} anos`} em ${pad(r.day)}/${pad(partesDe(r.base).mes)}`;
}
export const nomeDoFim = (r) => (r.until ? `, até ${r.until.split('-').reverse().join('/')}` : '');

// ───────────────────────────── "a cada 2 semanas" ─────────────────────────────
const VALOR = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, doze: 12, catorze: 14, quatorze: 14, quinze: 15, vinte: 20, trinta: 30 };
const NUM = `\\d{1,3}|${Object.keys(VALOR).sort((a, b) => b.length - a.length).join('|')}`;
const numero = (t) => (/^\d/.test(t) ? Number(t) : VALOR[t]);
const DIA = `(?:${DIAS_RE})s?(?:[- ]feiras?)?`;
const UNIDADE = `dias?|semanas?|mes(?:es)?|anos?|${DIA}`;
const POR_NOME = { quinzenal: 2, bimestral: 2, trimestral: 3, semestral: 6 };
const RE_INTERVALO = new RegExp('\\b(?:'
  + `(?:(?:uma?|1) vez )?(?:`
  + `(?:(?:uma?|em|n?[ao]s?|${TODO}(?: [ao]s)?) )?(${UNIDADE}) sim,? (?:e )?(?:(?:(?:uma?|[oa]) )?(?:outr[oa]|${UNIDADE}) )?nao` // "dia sim, dia não", "uma sexta sim, outra não"
  + `|(?:(?:em|n?[ao]s?|${TODO}(?: [ao]s)?) )*(${UNIDADE}) alternad[ao]s?` // "em dias alternados", "sextas alternadas"
  + `|de (${NUM}) em \\3 (${UNIDADE})|(?:a )?cada (${NUM}) (${UNIDADE})`
  + `|(${Object.keys(POR_NOME).join('|')})mente|a cada (semana|mes|ano|dia)(?!,? (?:(?:no )?dia|\\d|primeiro|util)))`
  + '|(?:uma|1) vez (?:por|ao?) (dia|semana|mes|ano)'
  + ')\\b( uteis\\b)?', 'g'); // "uma vez a cada 2 semanas", "uma vez por mês\"
const MAXIMO = { dia: 366, semana: 52, mes: 24, ano: 5 };

/**
 * Troca cada intervalo da frase pela repetição simples de mesmo sentido, no mesmo lugar ("a cada 2 semanas" -> "toda semana" com espaços antes), para o resto da leitura não precisar conhecê-lo.
 * O de dias vira "diariamente", e não "todo dia": "a cada 3 dias 08/01" não é "todo dia 8" de cada mês.
 * @param {string} n
 * @param {(trecho: [number, number]) => boolean} comDiaDaSemana há um dia da semana dito junto do intervalo? "a cada 15 dias, na sexta" é de duas em duas semanas
 * @returns {{ n: string, trocas: { trecho: [number, number], every?: number, naoSei?: string }[] }} `naoSei`: o que perguntar (esse trecho fica como estava)
 */
export function trocarIntervalos(n, comDiaDaSemana) {
  const trocas = [];
  for (const m of n.matchAll(RE_INTERVALO)) {
    const trecho = [m.index, m.index + m[0].length];
    const naoSei = (frase) => trocas.push({ trecho, naoSei: frase });
    const dita = m[1] ?? m[2] ?? m[4] ?? m[6] ?? m[8] ?? m[9] ?? (m[7] === 'quinzenal' ? 'semana' : 'mes');
    let unidade = /^(?:dia|semana|mes|ano)/.exec(dita)?.[0] ?? 'dela'; // 'dela': um dia da semana
    let every = m[8] || m[9] ? 1 : m[7] ? POR_NOME[m[7]] : m[3] ?? m[5] ? numero(m[3] ?? m[5]) : 2;
    if (m[10]) { naoSei('Ainda não sei contar dias úteis. Me diz de quantos em quantos dias, ou os dias da semana, por exemplo: “toda segunda e quinta às 8h”.'); continue; }
    if (unidade === 'dia' && every % 7 < 2 && every > 6 && every < 30 && comDiaDaSemana(trecho)) { unidade = 'semana'; every = Math.floor(every / 7); } // "a cada 15 dias, na sexta"
    if (!(every >= 1 && every <= (MAXIMO[unidade] ?? MAXIMO.semana))) { naoSei('Não entendi de quanto em quanto tempo. Me diz de outro jeito, por exemplo: “a cada 2 semanas às 9h”.'); continue; }
    const simples = { dia: every > 1 ? 'diariamente' : 'todo dia', semana: 'toda semana', mes: 'todo mes', ano: 'todo ano' }[unidade] ?? `toda ${new RegExp(DIAS_RE).exec(dita)[0]}`;
    if (simples.length > m[0].length) continue;
    n = n.slice(0, trecho[0]) + simples.padStart(m[0].length) + n.slice(trecho[1]);
    trocas.push({ trecho, every });
  }
  return { n, trocas };
}

// ───────────────────────────── "até sexta", "por 7 dias", "só essa semana" ─────────────────────────────
const RE_POR = new RegExp(`\\b(?:(?:por|durante)(?: (?:mais|uns|umas|[oa]s))?(?: proxim[oa]s)?|(?:pel|n)[oa]s proxim[oa]s) (${NUM}) (?:proxim[oa]s )?(dia|semana|mes|ano)(?:e?s)?\\b( uteis\\b)?(?: seguid[oa]s\\b)?( e (?:mei[ao]\\b|(?:${NUM}) (?:dias?|semanas?|mes(?:es)?)\\b))?`, 'g'); // m[4]: "por 2 semanas E MEIA\"
const RE_ATE_PERIODO = new RegExp(`\\bate (?:[oa] )?(?:(?:fim|final) d(?:[oa]|ess[ea]|est[ea]) (mes|ano|semana)((?: (?:que|q) vem)?)|(?:(?:fim|final) de )?(${MESES_RE})(?: de (\\d{4}))?)\\b`, 'g');
const INTEIRO = `(?: (?:inteir[ao]|tod[ao](?!,? (?:[ao]s? )?(?:dia|semana|mes|ano|manha|tarde|noite|santo|${DIAS_RE}))))?`; // "essa semana TODA", não "mês que vem TODO dia"
const RE_PERIODO = new RegExp(`\\b(?:(so|somente|apenas) )?(?:(?:n|durante )?(?:est|ess)[ae] (semana|mes)${INTEIRO}|(?:(?:n|durante )?[ao] )?(?:proxim[ao] (semana|mes)|(semana|mes) (?:que|q) vem)${INTEIRO})(?![\\p{L}\\d])`, 'gu');
/** "só em janeiro", "durante o mês de janeiro", "em janeiro": do dia 1 ao último dia desse mês */
const RE_NO_MES = new RegExp(`(?<!\\b(?:comecando|comeca|comecar|inicio|inicia|iniciando) )\\b(?:(so|somente|apenas) )?(?:em|(durante)(?: todo)?(?: o mes de)?|(no mes de|(?:durante )?todo o mes de)) (${MESES_RE})\\b(?! (?:a|ate|e) (?:${MESES_RE})\\b|,? (?:${MESES_RE})\\b| de \\d)`, 'g');
const RE_PRAZO = /\b(?:pagar|entregar|enviar|mandar|resolver|terminar|fazer|concluir|renovar|cobrar|quitar|finalizar|acabar|devolver|responder|confirmar|fechar|agendar|marcar|comprar|preparar|revisar|postar|publicar|lancar|assinar)\b/; // "mandar o relatório ATÉ SEXTA": é o prazo da tarefa
const RE_PLANEJAR = /\b(?:planejar|organizar|programar|preparar|montar|definir|combinar|agendar|marcar|fechar|revisar)\b/; // "todo dia 18h PLANEJAR semana que vem": é o que planejar, não quando
const RE_DO_PERIODO = new RegExp(`(?:\\b(?:ate|a|o|da|do|de|pra|pro|para|ao|sobre|com)|${RE_PLANEJAR.source})\\s+$`); // "reunião SOBRE a semana que vem", "ORGANIZAR essa semana"
// um fim que ela ainda não lê: pergunta, em vez de repetir para sempre. "até 15 de jan", "até 15-01", "até o meio de janeiro", "p/ 7 dias", "7 dias seguidos", "durante janeiro"
const RE_FIM_ESTRANHO = new RegExp(`\\bate (?:o |a )?(?:dia )?\\d{1,2}(?:-\\d{1,2}\\b| (?:de )?(?:jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)\\b)|\\bate (?:o |a )?(?:meio|meados|comeco|inicio|primeir[ao]|segund[ao]|ultim[ao]) (?:[a-z]+ )?d[eoa]\\b|\\bp\\/ ?(?:${NUM}) (?:dias?|semanas?|mes(?:es)?)\\b|\\b(?:${NUM}) (?:dias|semanas|meses) (?:seguid[oa]s|corrid[oa]s|diret[oa]s?)\\b|\\bentre (?:os meses de )?(?:${MESES_RE}) e (?:${MESES_RE})\\b|\\b(?:durante|(?<!\\b(?:comecando|comeca|comecar|inicio|inicia|iniciando)\\s)em|no mes de|(?:durante )?todo o mes de) (?:${MESES_RE})\\b`, 'g');
const RE_ANTES_DO_LIMITE = /(?:\s*,)?(?:\s+(?:e|mas))?(?:(?:^|\s+)(?:so|somente|apenas))?\s*$/;
const RE_ATE_SOLTO = /^\s*,?\s*ate\s+(?!(?:as?\s+|o\s+)?\d|(?:o\s+|a\s+)?mei[oa]\b)/;
const NAO_ENTENDI = 'Não entendi até quando. Diga a data, por exemplo: “até 15/01”.';
const PERTO = /[,(]\s*$/;
// "sexta DA SEMANA QUE VEM", "dia 10 DO MÊS QUE VEM", "dia 30 DESSE MÊS", "10/03 DO ANO QUE VEM"
const RE_DE_QUAL = /^,? (?:d[ao]|n[ao]|dess[ae]|dest[ae]|ness[ae]|nest[ae]) (?:(proxim[ao]|outr[ao]) )?(semana|mes|ano)\b(?: ((?:que|q) vem)\b)?/;
const RE_INCLUSIVE = /^,? inclusive\b/;

// ── o "até", o "por" e o "de ... a ..." que são do ASSUNTO, não da repetição ──
// outra oração: "avisar QUE a inscrição vai até dia 15", "ver SE o desconto de 10/01 a 20/01 abriu", "e o projeto VAI até dia 30"
const RE_OUTRA_ORACAO = /\b(?:(?:que|q)(?! vem\b)|(?<!\b(?:semana|mes|ano|feira|segunda|terca|quarta|quinta|sexta|sabado|domingo) )(?:que|q) vem|quando|quem|onde|porque|pq|quanto|se(?! [a-z]+[aei]r\b)|vai|vao|ta|tao|estao|eh|fecha|fecham|abre|abrem|dura|duram|valem?|funciona|funcionam|atende|atendem|termina|acaba|fiquei|ficou|estive|estava|valid[ao]s?|vigentes?)\b/;
const RE_E_ESTA = /(?:^|\s)(?:é|são|está|estão|tá|tão)\s/i; // no original: sem o acento, "é" é "e" e "está" é "esta"
const RE_TENHO_QUE = /^[\s,]*(?:(?:que|q)\s+)?(?:(?:eu|a gente|nos)\s+)?(?:(?:tenho|temos|preciso|precisamos|devo|devemos|tem)\s+(?:(?:que|q|de)\s+)?|(?:(?:e|eh)\s+)?(?:pra|para)\s+(?:eu\s+)?)(?=[a-z]+(?:[aei]r|por)\b)/; // "todo dia às 8h QUE EU TENHO QUE tomar o remédio até sexta": o assunto é "tomar o remédio"
const RE_POR_DELE = /\b(?:para|pra) (?:durar|render|sobrar|viajar|ficar|passar|morar|alugar)\b|\b(?:planos?|pacotes?|garantias?|contratos?|assinaturas?|seguros?|licencas?|atestados?|hospedagens?|hospedagem|reservas?|renovar|contratar|assinar|alugar|reservar|prorrogar|estender)\b/; // "renovar o PLANO por 12 meses"
const FIM_DA_FAIXA = '(?:\\s+(?!d[oe] )[^\\s,]+){0,2}\\s*$';
const RE_DIVULGAR = /\b(?:divulgar|anunciar|convidar|reservar|falar|sobre)\b/;
const RE_IR = /\b(?:ir|vir|participar|comparecer|estar) /;
const RE_DOCUMENTO = new RegExp(`\\b(?:escalas?|descontos?|promocao|promocoes|ofertas?|relatorios?|extratos?|faturas?|cronogramas?|calendarios?|agenda|inscricao|inscricoes|matriculas?|licencas?|atestados?|contratos?|planos?|seguros?|garantias?|periodo)${FIM_DA_FAIXA}`); // "mandar a ESCALA de 05/01 a 20/01"
const RE_PAPEL = new RegExp(`\\b(?:parcelas?|mensalidades?|contas?|boletos?|notas?|recibos?|comprovantes?|holerites?|dados|vendas?|gastos|despesas|planilhas?|resumos?|balancos?|balancetes?|resultados?|metas?|numeros|historico|fotos?)${FIM_DA_FAIXA}`); // "pagar as PARCELAS de janeiro a junho"
const RE_ACONTECIMENTO = new RegExp(`\\b(?:cursos?|feiras?|shows?|festas?|aulas?|turmas?|semanas?|oficinas?|workshops?|jogos|torneios?|campeonatos?|retiros?|excursao|passeios?|encontros?|seminarios?|mostras?|bazar|provas?|simulados?|hotel|pousada|eventos?|estagios?|plantao|plantoes|ferias|recesso|viagem|viagens|hospedagem|reservas?|congresso|festival|exposicao|temporada|campanhas?|liquidacao|greve|obras?)${FIM_DA_FAIXA}`);
/** "divulgar a FEIRA de 10 a 12 de janeiro", "confirmar o CURSO de 05/01 a 20/01": as datas são do que se divulga. "curso de 05/01 a 20/02 toda segunda" e "ir na feira de 10 a 12": são os dias do próprio compromisso. */
const faixaDele = (antes) => RE_DIVULGAR.test(antes) || RE_DOCUMENTO.test(antes) || RE_PAPEL.test(antes) || (RE_ACONTECIMENTO.test(antes) && !RE_IR.test(antes) && /\b[a-z]+(?:[aei]r|por)\b/.test(antes));
/**
 * O trecho `t` ("até dia 15", "por 12 meses", "de 05/01 a 20/01") faz parte do assunto? `juntos`: os trechos da repetição e a hora; `qual`: 'ate', 'por' ou 'faixa'.
 * Vale o que foi dito entre a repetição (ou a hora, ou a vírgula) e ele: "toda segunda às 9h de AVISAR QUE A INSCRIÇÃO VAI até dia 15".
 */
export function doAssunto(n, original, t, juntos, qual) {
  const de = Math.max(0, n.lastIndexOf(',', t[0] - 1) + 1, ...juntos.filter((a) => a[1] <= t[0]).map((a) => a[1]));
  const meu = RE_TENHO_QUE.exec(n.slice(de, t[0]))?.[0].length ?? 0; const antes = n.slice(de + meu, t[0]);
  if (RE_OUTRA_ORACAO.test(antes) || RE_E_ESTA.test(original.slice(de + meu, t[0]))) return true;
  return qual === 'por' ? RE_POR_DELE.test(antes) : qual === 'faixa' && faixaDele(antes);
}

/**
 * Até quando a repetição vale. O mesmo "até sexta" pode ser o fim dela ("todo dia às 8h até sexta") ou o prazo do assunto ("toda segunda às 9h de mandar o relatório até sexta").
 * @param {{ n: string, original: string, tipo: string, repeat: object, ancoras: [number, number][], hora: [number, number] | null, outros: { ini: number, fim: number, ate?: boolean, semana?: number, diaDoMes?: number, data?: { dia: number, mes: number } }[], noInicio: (t: [number, number]) => boolean, hoje: { ano: number, mes: number, dia: number, semana: number }, dataDe: (texto: string) => object | null }} o
 *   `ancoras`: os trechos da repetição e do começo dela; `dataDe`: "sexta", "10/03", "dia 15" -> { ano, mes, dia }
 * @returns {null | { pergunta: string } | { fim: object, dito: [number, number], comeca?: object, longe?: boolean, palpite?: boolean, spans: [number, number][] }} `spans`: o que sai do texto (vazio quando também é o prazo do assunto); `longe`: foi dito depois do assunto; `palpite`: e é um período, que podia ser do assunto
 */
export function acharLimite({ n, original, tipo, repeat, every = 1, ancoras, hora, outros, noInicio, hoje, dataDe }) {
  const cruza = (a, b) => a[0] < b[1] && b[0] < a[1];
  const juntos = hora ? [...ancoras, hora] : ancoras;
  const perto = (t) => noInicio(t) || PERTO.test(n.slice(0, t[0])) || juntos.some((a) => ligados(n, a, t, hora));
  const diario = repeat.kind === 'daily'; const mensal = tipo === 'mensal';
  const fimDoMes = (ano, mes) => { const a = ano + Math.floor((mes - 1) / 12); const m = ((mes - 1) % 12) + 1; return { ano: a, mes: m, dia: diasNoMes(a, m) }; };
  const domingo = (mais = 0) => somarDias(hoje, 6 - (hoje.semana + 6) % 7 + mais);
  const achados = [];
  const por = (trecho, fim, { solto, ...resto }) => { if (!juntos.some((a) => cruza(a, trecho)) && !achados.some((x) => cruza(x.trecho, trecho))) achados.push({ trecho, fim, solto, ...resto }); };
  const prazo = (t) => RE_PRAZO.test(n.slice(0, t[0]));
  const dele = (t, qual) => doAssunto(n, original, t, juntos, qual) && !(qual === 'por' && mensal && /\bpagar\b/.test(n.slice(0, t[0]))); // "todo dia 5 de pagar o seguro por 12 meses": são 12 vezes
  const naSemana = (dia, mais) => somarDias(hoje, (dia + 6) % 7 - (hoje.semana + 6) % 7 + mais);

  for (const m of n.matchAll(RE_ATE_PERIODO)) {
    const t = [m.index, m.index + m[0].length]; const vem = m[2] ? 1 : 0; if (dele(t, 'ate') || outros.some((x) => (x.ateIni !== undefined || x.assunto) && cruza([x.ateIni ?? x.ini, x.fim], t))) continue; // "de março ATÉ JUNHO" é lido inteiro, abaixo
    const dia = m[3] ? fimDoMes(m[4] ? Number(m[4]) : hoje.ano + (MESES[m[3]] + 1 < hoje.mes ? 1 : 0), MESES[m[3]] + 1) : m[1] === 'semana' ? domingo(7 * vem) : m[1] === 'mes' ? fimDoMes(hoje.ano, hoje.mes + vem) : { ano: hoje.ano + vem, mes: 12, dia: 31 };
    por(t, { dia, ...(m[3] && !m[4] ? { rola: 'ano' } : {}) }, { solto: m[3] || m[1] === 'ano' || diario || (!mensal && !prazo(t)), longe: Boolean(m[3]) || m[1] === 'ano' });
  }
  for (const o of outros.filter((x) => x.ate)) {
    const comeco = o.ateIni === undefined ? /\bate\s+(?:[oa]\s+)?$/.exec(n.slice(0, o.ini)) : { index: o.ateIni }; if (!comeco) continue;
    const quem = o.ateIni === undefined && RE_DE_QUAL.exec(n.slice(o.fim)); const [deQual, outra, unidade, queVem] = quem || [];
    const resto = deQual ?? /^ (?:que|q) vem\b/.exec(n.slice(o.fim))?.[0] ?? ''; const t = [comeco.index, o.fim + resto.length]; const dito = o.texto ?? n.slice(o.ini, deQual ? o.fim : t[1]);
    if (dele(t, 'ate')) continue;
    const periodo = /\b(semana|mes)\b/.exec(dito)?.[1]; const semana = o.semana !== undefined && !/amanha|hoje|hj/.test(dito); const vem = queVem || outra ? 1 : 0;
    const dela = periodo === 'semana' && outros.find((x) => x.semana !== undefined && x.ini >= o.fim && ligados(n, t, [x.ini, x.fim])); // "até semana que vem, SEXTA"
    if (dela) t[1] = dela.fim;
    let dia = dela ? naSemana(dela.semana, 7) : periodo === 'semana' ? domingo(7) : periodo === 'mes' ? fimDoMes(hoje.ano, hoje.mes + 1) : deQual ? null : dataDe(dito);
    if (deQual && !/^outr/.test(outra ?? '')) { // "até sexta da semana que vem", "até o dia 10 do mês que vem"; "da outra semana", pergunta
      const mes = fimDoMes(hoje.ano, hoje.mes + vem);
      if (unidade === 'semana' && semana) dia = naSemana(o.semana, 7 * vem);
      else if (unidade === 'mes' && o.diaDoMes) dia = { ...mes, dia: Math.min(o.diaDoMes, mes.dia) };
      else if (unidade === 'ano' && o.data) dia = { ano: hoje.ano + vem, ...o.data };
    } else if (semana && resto && dia && chaveDe(dia) <= chaveDe(somarDias(hoje, 1))) dia = somarDias(dia, 7); // "até sexta que vem", dito na quinta
    if (MESES[dito] !== undefined) dia = fimDoMes(hoje.ano, MESES[dito] + 1); // "todo dia 10 de janeiro A JUNHO"
    if (!dia) return { pergunta: NAO_ENTENDI };
    if (o.confere !== undefined && diaDaSemanaDe(dia) !== o.confere) return { pergunta: `O dia ${pad(dia.dia)}/${pad(dia.mes)} cai ${NOS_DIAS[diaDaSemanaDe(dia)]}. Até que dia eu repito? Me diz só a data, por exemplo: “até ${pad(dia.dia)}/${pad(dia.mes)}”.` }; // "até sexta dia 16", e o 16 é sábado
    por(t, { dia, ...(semana && !resto ? { rola: 'semana' } : MESES[dito] !== undefined ? { rola: 'ano' } : o.diaDoMes && !deQual && o.confere === undefined ? { rola: 'mes' } : {}) }, { desde: outros.find((x) => x.comeca !== undefined && x.fim === o.ateIni)?.comeca, solto: diario || o.ateIni !== undefined || (!semana && !o.diaDoMes && !periodo) || (!semana && !mensal && !prazo(t)), nunca: Boolean(o.diaDoMes) && mensal });
  }
  for (const m of n.matchAll(RE_POR)) {
    const t = [m.index, m.index + m[0].length]; const quantos = numero(m[1]);
    if (dele(t, 'por')) continue;
    if (m[4]) return { pergunta: 'Não entendi por quanto tempo. Me diz até que dia, por exemplo: “até 15/01”.' }; // "por 1 mês e 10 dias"
    if (m[3]) { if (perto(t) || !mensal) return { pergunta: 'Ainda não sei contar dias úteis. Me diz até que dia, por exemplo: “até 15/01”.' }; continue; }
    if (quantos > 0) por(t, { n: quantos, unidade: m[2] }, { solto: !mensal || m[2] === 'mes' || m[2] === 'ano' });
  }
  for (const m of n.matchAll(RE_PERIODO)) {
    const t = [m.index, m.index + m[0].length]; const qual = m[2] ?? m[3] ?? m[4]; const vem = m[2] ? 0 : 1;
    if (mensal || (!m[1] && !/^(?:n|durante)/.test(m[0]) && RE_DO_PERIODO.test(n.slice(0, t[0]))) || (/^[ao] /.test(m[0]) && !perto(t)) || (!m[1] && (dele(t, 'ate') || (vem && !/^n/.test(m[0]) && !perto(t) && RE_PLANEJAR.test(n.slice(0, t[0])))))) continue; // "planejar A SEMANA QUE VEM", "organizar as contas MÊS QUE VEM"
    const comeca = !vem ? null : qual === 'semana' ? somarDias(domingo(), 1) : { ...fimDoMes(hoje.ano, hoje.mes + 1), dia: 1 };
    por(t, { dia: qual === 'semana' ? domingo(7 * vem) : fimDoMes(hoje.ano, hoje.mes + vem) }, { solto: Boolean(m[1]) || diario || repeat.kind === 'weekdays', ...(comeca ? { comeca } : {}) });
  }
  for (const m of n.matchAll(RE_NO_MES)) {
    const t = [m.index, m.index + m[0].length]; const mes = MESES[m[4]] + 1; const certo = Boolean(m[1] ?? m[2] ?? m[3]);
    if (dele(t, 'ate') || outros.some((x) => x.comeca !== undefined && cruza([x.comeca, x.fim], t)) || (!certo && !perto(t))) continue; // "planejar a viagem EM JANEIRO"
    const ano = hoje.ano + (mes < hoje.mes ? 1 : 0);
    por(t, { dia: fimDoMes(ano, mes) }, { solto: true, comeca: { ano, mes, dia: 1 } });
  }
  const vale = achados.filter((x) => !x.nunca && (x.solto || perto(x.trecho))).sort((a, b) => a.trecho[0] - b.trecho[0]);
  if (vale.length > 1) return { pergunta: 'Entendi mais de um fim para essa repetição. Diga só um, por exemplo: “todo dia às 8h até 15/01”.' };
  if (!vale.length && [...n.matchAll(RE_FIM_ESTRANHO)].some((m) => (every > 1 || perto([m.index, m.index + m[0].length])) && !dele([m.index, m.index + m[0].length], 'ate'))) return { pergunta: NAO_ENTENDI };
  if (!vale.length) return juntos.some((a) => RE_ATE_SOLTO.test(n.slice(a[1])) && !achados.some((x) => cruza(x.trecho, [a[1], a[1] + 12]))) ? { pergunta: NAO_ENTENDI } : null;
  const [{ trecho, fim, comeca, longe, desde }] = vale; const inteiro = [desde ?? trecho[0], trecho[1]]; const colado = noInicio(inteiro) || juntos.some((a) => a[0] !== desde && ligados(n, a, inteiro, hora)); // com a vírgula depois do assunto ("apresentar o balanço, até dia 18"), não está colado
  trecho[1] += RE_INCLUSIVE.exec(n.slice(trecho[1]))?.[0].length ?? 0; // "até o dia 20, inclusive"
  const tarefa = !longe && !perto(trecho) && /^ate\b/.test(n.slice(trecho[0])) && prazo(trecho); // "todo dia às 8h de cobrar o orçamento até sexta": é o fim e também o prazo; fica no texto
  const perto2 = colado || /^(?:so|somente|apenas)\b/.test(n.slice(trecho[0]));
  return { fim, dito: [...inteiro], ...(comeca ? { comeca } : {}), ...(perto2 ? {} : { longe: true, ...(comeca || desde !== undefined ? { palpite: true } : {}) }), spans: tarefa ? [] : [[RE_ANTES_DO_LIMITE.exec(n.slice(0, trecho[0])).index, trecho[1]]] };
}

// ───────────────────────────── "tomar antibiótico às 9h por 7 dias": é todo dia? ─────────────────────────────
const RE_TRATAMENTO = /\b(?:tomar(?! (?:conta|cuidado|posse|nota|a? ?vacina|cafe|sorvete|cerveja|sol|banho de loja))|tomo|pingar|injetar|inalar)\b|\b(?:remedios?|antibioticos?|xaropes?|vitaminas?|comprimidos?|capsulas?|creatina|colirio|pomada|insulina|anticoncepcional|anti-?inflamatorio|dieta|jejum|repouso|compressas?|inalacao|nebulizacao)\b/;
/**
 * O período dito sem o "todo dia": "tomar antibiótico às 9h POR 7 DIAS", "daily às 9h DE 05/01 A 20/01". Devolve o trecho, ou null (é do assunto, ou a frase já tem outro dia).
 * O "por 7 dias" e o "até dia 10" soltos só contam para o que se faz todo dia, como remédio: "deixar o carro na oficina por 7 dias" é uma vez só.
 */
export function periodoSemTodoDia({ n, original, hora, outros, outroDia }) {
  const juntos = hora ? [hora] : []; const livre = (t, qual) => !(hora && t[0] < hora[1] && hora[0] < t[1]) && !doAssunto(n, original, t, juntos, qual);
  const a = outros.find((o) => o.ateIni !== undefined && MESES[o.texto] === undefined); const de = a && outros.find((o) => o.comeca !== undefined && o.fim === a.ateIni);
  if (de && !outroDia && livre([de.comeca, a.fim], 'faixa')) return [de.comeca, a.fim];
  if (!RE_TRATAMENTO.test(n) || /\b(?:vezes|x) (?:ao|por) dia\b/.test(n)) return null; // "3 vezes ao dia": faltam os horários
  for (const m of n.matchAll(RE_POR)) { const t = [m.index, m.index + m[0].length]; if (livre(t, 'por')) return t; }
  const ate = hora && outros.find((o) => o.ate && o.ateIni === undefined && o.duracao === undefined); const comeco = ate && /\bate\s+(?:[oa]\s+)?$/.exec(n.slice(0, ate.ini));
  return comeco && livre([comeco.index, ate.fim], 'ate') ? [comeco.index, ate.fim] : null;
}
// "a inscrição VAI até sexta", "o almoço É até as 14h": o fim é dele, e não o dia do lembrete
const RE_VAI_ATE = /\b(?:vai|vao|ia|dura|duram|vale|valem|funciona|funcionam|abre|abrem|abert[oa]s?|fica|ficam|segue|seguem|atende|atendem|rola|corre)\s+$/;
export const ateDoAssunto = (n, original, ini) => { const ate = /\bate\s+(?:[oa]\s+)?$/.exec(n.slice(0, ini)); return ate && (RE_VAI_ATE.test(n.slice(0, ate.index)) || /(?:^|\s)(?:é|são)\s+$/i.test(original.slice(0, ate.index))) ? ate.index : null; };

// "pesquisar treino EM DIAS ALTERNADOS", "ligar pro João e de regar A CADA 2 DIAS": o intervalo é do tema, ou de outro assunto
const RE_TEMA = /\b(?:pesquisar|definir|combinar|avaliar|decidir|escolher|comparar|negociar|planejar|propor|sugerir|pedir|entender|procurar|buscar|assinar|contratar|montar|criar|agendar|marcar|orcar|discutir)\b|\S\s+(?:para|pra)\s+(?:eu\s+)?[a-z]+(?:[aei]r|por)\b|\S\s+e\s+(?:(?:de|para|pra)\s+)?(?:[a-z]+(?:[aei]r|por)\b.*)?$/;
const RE_PARA_FAZER = /^\s*(?:para|pra|e|e (?:de|para|pra|depois))\s+[a-z]+(?:[aei]r|por)\b/;
const RE_EXPLICACAO = /^\s*(?:(?:ja\s+)?(?:que|pois|porque|pq|ele|ela|eles|elas|eu|a gente|isso|quem)\b|(?:[oa]s?|meus?|minhas?|noss[oa]s?)\s+\S+\s+(?:\S+\s+){0,2}?(?:vem|vai|vao|toma|tomam|faz|fazem|fica|ficam|passa|passam|usa|usam|precisa|precisam|tem|pede|pedem|troca|trocam|limpa|limpam|aparece|aparecem|chega|chegam|cobra|cobram|vence|vencem|atrasa|liga|recebe|recebem|entrega|entregam|come|comem|visita|sai|muda)\b)/; // ", a diarista VEM a cada 15 dias"
const RE_SO_LIGA = /^(?:[\s,;:()–—-]|\b(?:de|da|do|no|na|nos|nas|em|para|pra|pro|a|o|as|os|que|me|lembra|lembre|so|ai|tambem|e|ja|depois|sempre)\b)*$/;
/**
 * O intervalo do trecho `t` ("a cada 15 dias"), dito depois do dia ou da outra repetição, que acaba em `de`: null = é da repetição; 'assunto' = é de outra oração ou de um comentário
 * entre parênteses ("..., a diarista vem a cada 15 dias"); 'duvida' = pode ser do tema. `comNome`: o assunto veio antes do dia ("reunião dia 10 às 9h PARA DEFINIR a limpeza a cada 3 meses").
 */
export function papelDoIntervalo(n, original, t, de, comNome = false) {
  const meio = n.slice(de, t[0]); const abre = n.lastIndexOf('(', t[0]);
  if (abre > n.lastIndexOf(')', t[0] - 1)) { const fecha = n.indexOf(')', t[1]); return RE_SO_LIGA.test(n.slice(abre + 1, t[0])) && RE_SO_LIGA.test(n.slice(t[1], fecha < 0 ? n.length : fecha)) ? null : 'assunto'; } // "(sexta sim, sexta não)" é dela; "(dia sim, dia não ela vaza)", não
  if (RE_SO_LIGA.test(meio)) return null;
  const v = meio.lastIndexOf(','); const explica = v >= 0 && !RE_SO_LIGA.test(meio.slice(0, v)) && !RE_SO_LIGA.test(meio.slice(v + 1));
  if ((explica && RE_EXPLICACAO.test(meio.slice(v + 1))) || doAssunto(n, original, t, [[0, de]], 'ate')) return 'assunto';
  return explica || RE_TEMA.test(meio) || (comNome && RE_PARA_FAZER.test(meio)) ? 'duvida' : null;
}

// ───────────────────────────── o mesmo trecho, para quem confere a leitura ─────────────────────────────
const RE_ATE_DITO = new RegExp(`\\bate (?:[oa] )?(?:${DATA_DITA}(?: de \\d{4})?(?!\\d|\\s?(?:h\\b|hs\\b|horas?\\b|:))|(?:depois de )?amanha\\b|hoje\\b|${DIA},? (?:dia \\d{1,2}(?:\\/\\d{1,2})?|\\d{1,2}\\/\\d{1,2})(?!\\d|\\s?(?:h\\b|:))|${DIA}(?: (?:que|q) vem)?\\b)`, 'g');
const RE_COMECO_DITO = new RegExp(`,?\\s*\\b(?:a partir d[aeo]|comecando(?: a partir d[aeo]| em| n[ao]| d[aeo])?) (?:${DATA_DITA}(?! de \\d|\\d|\\s?(?:h\\b|hs\\b|horas?\\b|:))|amanha\\b|${DIA}(?: (?:que|q) vem)?\\b|(?:semana|mes) (?:que|q) vem\\b|(?:${MESES_RE})\\b)`, 'g');
const RE_DIA_DO_FIM = new RegExp(`(?:^| )(?:ao?|ate(?: [oa])?) (?:${DIA},? )?(?:dia )?(\\d{1,2})(?!\\d)`);
export const tirarComeco = (n) => n.replace(RE_COMECO_DITO, ' '); // "a partir de sexta", "começando dia 15"
/** A frase sem o "até sexta", "por 7 dias", "só esse mês", "de 05/01 a 20/01". `dias`: os dias do mês ditos nesses fins, para comparar com o que foi lido. */
export function tirarFim(n) {
  const dias = []; let achou = false;
  const sai = (m) => { achou = true; const d = RE_DIA_DO_FIM.exec(m); if (d) dias.push(Number(d[1])); return ' '; };
  for (const re of [new RegExp(RE_DE_DATA_A_DATA.source, 'g'), new RegExp(RE_DE_MES_A_MES.source, 'g'), RE_ATE_PERIODO, RE_ATE_DITO, RE_POR, RE_PERIODO, RE_NO_MES]) n = n.replace(re, sai);
  return { n: n.replace(/(?:\s*,)?(?:\s+(?:e|mas))?\s+(?:so|somente|apenas)(?=\s*(?:,|$|\s{2}))/g, ' '), dias, achou };
}
