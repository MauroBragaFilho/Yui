/**
 * Interpretador de "quando" em português (pt-BR) para lembretes. Sem IA e sem rede: só regras, para dar sempre o mesmo resultado.
 *
 *   parseWhen(texto, agora)  -> { ok: true, at: Date, repeat: null | {...}, text, hasDay, hasTime }   (text = o que sobrou da frase, sem a parte de tempo)
 *                            -> { ok: false, reason: 'sem-horario' | 'passado' | 'invalido' | 'conflito', message }
 *                            -> { ok: false, reason: 'dia-vago', message, pergunta, exemplo, completo, repete, trecho, hour, minute, text }   ("semana que vem às 9h": falta o dia)
 *   nextOccurrence(repeat, depois)  -> Date da próxima vez que a repetição cai
 *   repeticaoPara(lido, lembrete, agora)  -> { repeat, at }: a repetição dita para um lembrete que já existe ("adia para toda semana às 20h")
 *   describeWhen(at, agora) / describeRepeat(repeat)  -> texto curto para mostrar ("amanhã às 09:00", "toda segunda às 08:00")
 *
 * Tudo é calculado no FUSO DO DONO (YUI_FUSO, src/core/fuso.js; padrão America/Sao_Paulo), nunca no fuso do processo. Os instantes
 * (Date) são os mesmos em qualquer fuso; só a leitura "9h de amanhã" depende dele. `agora` é injetável, para testar.
 * Entende: "daqui a 30 minutos", "em 2 horas", "em uma hora e meia", "hoje às 18:30", "amanhã às 9h", "depois de amanhã",
 * "sexta às 10h", "dia 15 às 14h", "15/11 às 10h", "às 15h", "meio-dia", "9 da noite", e repetições: "todo dia às 8h",
 * "de segunda a sexta às 8h", "toda segunda às 9h", "toda terça e quinta às 19h" (diasDaSemana.js), "todo dia 5 às 10h", "toda semana".
 * Período sem o dia ("semana que vem às 9h", "no fim do mês às 10h") nunca vira hoje nem amanhã: volta 'dia-vago', com a pergunta (periodoSemDia.js).
 */

import { fusoDoDono, partesNoFuso, instanteNoFuso, inicioDoDia, somarDias, diasNoMes, diasDeDiferenca, chaveDoDia } from '../core/fuso.js';
import { acharPeriodo, periodoEhQuando, periodoDoAssunto, periodoCompletaOAssunto, ligados } from './periodoSemDia.js';
import { acharHora, COISAS } from './horaDita.js';
import { diasDaRepeticao, nomeDosDias, ORDINAL_DE } from './diasDaSemana.js';
import { acharRepeticao, diaDito, NUM_DO_DIA, RE_ORACAO } from './repeticao.js';

export const DEFAULT_HOUR = 9;

const WEEKDAYS = { domingo: 0, segunda: 1, terca: 2, quarta: 3, quinta: 4, sexta: 5, sabado: 6 };
const WEEKDAY_NAMES = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const NUMS = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12, treze: 13, catorze: 14, quatorze: 14, quinze: 15, dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19, vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, meia: 0.5, meio: 0.5 };
const MESES = { janeiro: 0, fevereiro: 1, marco: 2, abril: 3, maio: 4, junho: 5, julho: 6, agosto: 7, setembro: 8, outubro: 9, novembro: 10, dezembro: 11 };
const MESES_RE = Object.keys(MESES).join('|');
const MAX_AHEAD_DAYS = 366 * 2;

/** Mesmo tamanho do original, sem acento e em minúsculas (assim a posição de um trecho vale para as duas versões). */
export function normChars(s) {
  return Array.from(String(s ?? '').normalize('NFC'))
    .map((c) => (c.length > 1 ? ' '.repeat(c.length) : c.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().slice(0, 1) || ' '))
    .join('');
}

const pad = (n) => String(n).padStart(2, '0');
const hm = (h, m) => `${pad(h)}:${pad(m)}`;

// Relógio do fuso do dono (nunca o do processo): `fz` é o fuso. O mês dos helpers é o do Date (0-11) para manter a leitura do restante do arquivo.
function atTime(base, h, m = 0, fz = fusoDoDono()) { const p = partesNoFuso(base, fz); return instanteNoFuso(p.ano, p.mes, p.dia, h, m, fz); }
function addDays(base, n, fz = fusoDoDono()) { const p = partesNoFuso(base, fz); const d = somarDias(p, n); return instanteNoFuso(d.ano, d.mes, d.dia, p.hora, p.minuto, fz); }
function daysInMonth(y, mIdx) { return diasNoMes(y, mIdx + 1); }
function dayAt(y, mIdx, d, fz = fusoDoDono(), h = 0, m = 0) { return instanteNoFuso(y, mIdx + 1, d, h, m, fz); }

/** "toda terça", "toda semana às 20h" para um lembrete que já existe: a hora e os dias que não foram ditos são os dele. `w`: o resultado de `parseWhen`, com `repeat`. */
export function repeticaoPara(w, lembrete, now = new Date(), fz = fusoDoDono()) {
  const dele = lembrete.repeat; const p = partesNoFuso(new Date(lembrete.at), fz);
  let { repeat } = w;
  if (w.semDia && repeat.kind === 'monthly') repeat = { ...repeat, day: dele?.kind === 'monthly' ? dele.day : p.dia }; // "todo mês": no dia do mês em que ele está
  else if (w.semDia) repeat = { ...(dele && dele.kind !== 'monthly' && dele.kind !== 'daily' ? dele : { kind: 'weekly', weekday: p.semana }), hour: repeat.hour, minute: repeat.minute };
  if (w.horaPadrao) repeat = { ...repeat, hour: dele?.hour ?? p.hora, minute: dele?.minute ?? p.minuto };
  return { repeat, at: nextOccurrence(repeat, w.comeca > now ? w.comeca : now, fz) };
}

/** Próxima ocorrência de uma repetição estritamente depois de `after`. */
export function nextOccurrence(repeat, after = new Date(), fz = fusoDoDono()) {
  const { kind, hour, minute = 0 } = repeat;
  const a = new Date(after);
  if (kind === 'daily') {
    const t = atTime(a, hour, minute, fz);
    return t > a ? t : addDays(t, 1, fz);
  }
  if (kind === 'weekdays' || kind === 'weekly') {
    for (let i = 0; i < 9; i++) {
      const t = atTime(addDays(a, i, fz), hour, minute, fz);
      const wd = partesNoFuso(t, fz).semana;
      if (diasDaRepeticao(repeat).includes(wd) && t > a) return t;
    }
  }
  if (kind === 'monthly') {
    const pa = partesNoFuso(a, fz);
    for (let i = 0; i < 3; i++) {
      const base = new Date(Date.UTC(pa.ano, pa.mes - 1 + i, 1)); // só o calendário (ano e mês)
      const y = base.getUTCFullYear(); const mo = base.getUTCMonth();
      const day = Math.min(repeat.day, daysInMonth(y, mo));
      const t = dayAt(y, mo, day, fz, hour, minute);
      if (t > a) return t;
    }
  }
  return null;
}

/**
 * A próxima vez DEPOIS de avisar: `vencido` é o horário que estava marcado (r.at) e `depois` o instante a partir do qual procurar.
 * Uma repetição nunca avisa duas vezes no mesmo dia do relógio do dono: se o horário que estava gravado foi marcado com o relógio de outro fuso
 * (um "todo dia às 8h" criado antes de o dono configurar YUI_FUSO), a próxima 8h do dia seria uma hora depois do aviso e sairia em dobro.
 */
export function nextAfterFire(repeat, vencido, depois, fz = fusoDoDono()) {
  let next = nextOccurrence(repeat, depois, fz);
  if (next && chaveDoDia(next, fz) === chaveDoDia(vencido, fz)) {
    const p = partesNoFuso(next, fz); const d = somarDias(p, 1);
    next = nextOccurrence(repeat, new Date(inicioDoDia(d.ano, d.mes, d.dia, fz).getTime() - 1), fz);
  }
  return next;
}

export function describeRepeat(r) {
  if (!r) return '';
  const at = hm(r.hour, r.minute ?? 0);
  if (r.kind === 'daily') return `todo dia às ${at}`;
  if (r.kind === 'weekdays') return `de segunda a sexta às ${at}`;
  if (r.kind === 'weekly') return `${nomeDosDias(diasDaRepeticao(r))} às ${at}`;
  if (r.kind === 'monthly') return `todo dia ${r.day} às ${at}`;
  return '';
}

/** "hoje (29/11/2026) às 15:00", "amanhã (30/11/2026) às 09:00", "sexta, 14/11 às 10:00", "15/12/2027 às 08:00". */
export function describeWhen(at, now = new Date(), fz = fusoDoDono()) {
  const d = partesNoFuso(at, fz); const n = partesNoFuso(now, fz);
  const diffDays = diasDeDiferenca(at, now, fz);
  const time = hm(d.hora, d.minuto);
  const date = `${pad(d.dia)}/${pad(d.mes)}${d.ano !== n.ano ? `/${d.ano}` : ''}`;
  // Sempre com a data absoluta ao lado: um dia errado fica visível na confirmação ("amanhã (30/11/2026) às 19:00").
  if (diffDays === 0) return `hoje (${pad(d.dia)}/${pad(d.mes)}/${d.ano}) às ${time}`;
  if (diffDays === 1) return `amanhã (${pad(d.dia)}/${pad(d.mes)}/${d.ano}) às ${time}`;
  if (diffDays > 1 && diffDays < 7) return `${WEEKDAY_NAMES[d.semana]}, ${date} às ${time}`;
  return `${date} às ${time}`;
}

/** "sexta, 04/12/2026 às 19:00": dia da semana e data completa, sem "hoje/amanhã" (para perguntas de confirmação). */
export function describeAbsoluto(at, fz = fusoDoDono()) {
  const d = partesNoFuso(at, fz);
  return `${WEEKDAY_NAMES[d.semana]}, ${pad(d.dia)}/${pad(d.mes)}/${d.ano} às ${hm(d.hora, d.minuto)}`;
}

function numberOf(tok) {
  if (tok === undefined || tok === null) return null;
  if (/^\d+(?:[.,]\d+)?$/.test(tok)) return Number(tok.replace(',', '.'));
  const [dezena, resto] = tok.split(/\s+e\s+/); // "vinte e cinco"
  return NUMS[dezena] === undefined ? null : NUMS[dezena] + (resto ? NUMS[resto] ?? 0 : 0);
}

const UNIT_MS = { segundo: 1000, minuto: 60_000, min: 60_000, hora: 3_600_000, h: 3_600_000, hr: 3_600_000, dia: 86_400_000, semana: 604_800_000 };
function unitOf(u) { return UNIT_MS[u.replace(/s$/, '')] ?? null; }
const DIA_MS = UNIT_MS.dia;
const UNIDADE_NUM = 'um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove';
const NUM_RE = `\\d+(?:[.,]\\d+)?|(?:vinte|trinta|quarenta|cinquenta) e (?:${UNIDADE_NUM})|${UNIDADE_NUM}|dez|onze|doze|treze|catorze|quatorze|quinze|dezesseis|dezessete|dezoito|dezenove|vinte|trinta|quarenta|cinquenta|sessenta|meia|meio`;
const RE_DURACAO = new RegExp(`(?<!\\bde (?:\\d{1,3}|meia|uma?|dois|duas|tres|quatro|cinco|seis|sete|oito|dez|doze) )\\b(?:d(?:a(?:qu|k)|qu)i(?: a| ha)?|de aqui a|(?:de )?hoje a(?= \\S+ (?:dias?|semanas?|mes(?:es)?|anos?)\\b)|em|dentro de)\\s+(?:(?:uns|umas|mais|cerca de)\\s+)?(${NUM_RE})\\s*(segundos?|minutos?|min|horas?|hrs?|h|dias?|semanas?|mes(?:es)?|anos?)\\b(?:\\s+e\\s+(mei[ao]\\b|\\d{1,2}\\s*(?:minutos?|min)|(?:${NUM_RE})\\s+dias?\\b))?`);

// "daqui 1h30", "em 2h15": no formato da expressão de cima
const duracaoColada = (n) => { const m = /\b(?:d(?:a(?:qu|k)|qu)i(?: a| ha)?|em|dentro de)\s+(\d{1,2})h(\d{2})(?:\s?min)?\b/.exec(n); return m && { index: m.index, 0: m[0], 1: m[1], 2: 'h', 3: `${m[2]} min` }; };
/** "daqui a 2 horas", "em uma semana e meia", "daqui a um mês": { at, dias (a duração é contada em dias, semanas, meses ou anos) } ou null (não deu para ler). */
function lerDuracao(rel, now, pn, fz) {
  const qty = numberOf(rel[1]);
  if (qty === null) return null;
  const meia = /^mei[ao]$/.test(rel[3] ?? '') ? 0.5 : 0;
  const mais = /dias?$/.test(rel[3] ?? '') ? numberOf(rel[3].replace(/\s*dias?$/, '')) * DIA_MS : rel[3] && !meia ? Number(rel[3].replace(/\D+/g, '')) * 60_000 : 0;
  if (/^(?:mes|ano)/.test(rel[2])) { // o mesmo dia do mês; se o mês não tem esse dia, o último dele ("daqui a um mês" em 31/01 é 28/02)
    const meses = (qty + meia) * (/^ano/.test(rel[2]) ? 12 : 1);
    const idx = pn.mes - 1 + Math.floor(meses); const ano = pn.ano + Math.floor(idx / 12); const mes = idx % 12;
    if (ano > pn.ano + 100) return { at: new Date(now.getTime() + 100 * 366 * DIA_MS), dias: true }; // longe demais: quem chama recusa
    const dia = dayAt(ano, mes, Math.min(pn.dia, daysInMonth(ano, mes)), fz, pn.hora, pn.minuto);
    return { at: new Date(dia.getTime() + Math.round((meses % 1) * 30) * DIA_MS + mais), dias: true };
  }
  const unit = unitOf(rel[2]);
  return unit && { at: new Date(now.getTime() + (qty + meia) * unit + mais), dias: unit >= DIA_MS && (qty + meia) * unit >= DIA_MS };
}

// "sab 7h", "2a feira às 9h": a abreviação só vale antes da hora, "ter" (que também é verbo) só no começo ou depois de "na", e "Dom" é também nome de gente: só no começo
const DIA_CURTO = '(?:seg|qua|qta|qui|sex|sab|(?<=(?:^|[,;(] ?|^no ))dom|(?<=(?:^|[,;(] ?|\\b(?:na|proxima) ))ter)(?=[\\s,.]+(?:as? \\d|\\d{1,2}\\s*(?:h|:\\d)))|[2-6] ?[aª](?=[- ]feira\\b)';
const diaDaSemana = (tok) => (/^\d/.test(tok) ? Number(tok[0]) - 1 : { seg: 1, ter: 2, qua: 3, qta: 4, qui: 4, sex: 5, sab: 6, dom: 0 }[tok] ?? WEEKDAYS[tok]);
const RE_DIA_DA_SEMANA = new RegExp(`\\b(?:(?:no|na|nesta|nessa|neste|nesse|proxim[oa]|o|a|para|pra)\\s+)*(segunda|terca|quarta|quinta|sexta|sabado|domingo|${DIA_CURTO})(?:[- ]feira\\b|\\b(?![- ]feira|\\s+(?:${ORDINAL_DE})\\b)(?:(?<=\\b(?:seg|ter|qua|qta|qui|sex|sab|dom))\\.)?)`);
// "dia 15", "1º de maio", "dia primeiro", "vinte de abril"; "rua 15 de novembro" é endereço
const FORA_DE_ENDERECO = '(?<!\\b(?:rua|avenida|av|praca|largo) )';
const RE_DIA_E_MES = new RegExp(`${FORA_DE_ENDERECO}\\b(?:no |em |para |pra )?(?:dia )?(${NUM_DO_DIA})(?: de |(?<=\\d) )(${MESES_RE})(?: de (\\d{4}))?\\b`);
const RE_DD_MM = /\b(?:no |em |para |pra )?(?:dia )?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/;
const RE_DIA_N = new RegExp(`\\b(?:no |em |para |pra )?(?:proximo )?dia (${NUM_DO_DIA}|um)(?![\\p{L}\\d])(?!\\s*(?:de|do|da)\\s+(?:semana))`, 'u');
// um dia dito com todas as letras: serve para saber se a duração ("em 3 dias") que vem depois é o quando ou o assunto
const RE_DIA_DITO = new RegExp(`\\b(?:depois de amanha|amanha|hoje|(?:segunda|terca|quarta|quinta|sexta|sabado|domingo)(?!\\s+(?:${ORDINAL_DE})\\b)|\\d{1,2}\\/\\d{1,2}|dia (?:${NUM_DO_DIA}|um)|(?:${NUM_DO_DIA}) de (?:${MESES_RE}))\\b`);
// o período dito logo depois do dia: "amanhã de manhã às 8h", "amanhã cedo", "hoje à noite"
const RE_PERIODO_DO_DIA = /^\s+(?:bem |logo )?(?:de |da |a |pela )?(manha|tarde|noite|cedo|cedinho)\b(?:\s+(?:bem )?cedo\b)?/;
// o que sai do texto junto com a hora: "às", "das", "lá pelas", "por volta das", "antes das"
const RE_ANTES_DA_HORA = /(?:(?:^|\s)(?:as|a|(?:(?:umas|mais ou menos|quase|la por)\s*)+|pelas|das|ate as|(?:la )?(?:por volta|perto|cerca|em torno|antes|depois|a partir) d[aeo]s?)\s+)?$/;
const HORA_DO_PERIODO = { manha: 8, cedo: 8, cedinho: 8, tarde: 15, noite: 20 };

/**
 * A frase tem dia da semana E data ("sexta dia 20 às 10h", "sexta às 9h de pagar o boleto do dia 20"): qual é o QUANDO? A data explícita, a não ser que o
 * dia da semana esteja mais perto da hora (ou no começo da frase) e a data faça parte do assunto.
 */
function diaDaSemanaVence({ n, semana, data, hora }) {
  const pontos = (m) => {
    const ini = m.index; const fim = ini + m[0].length;
    if (hora) {
      const hi = hora.ini; const hf = hora.fim;
      const gap = fim <= hi ? n.slice(fim, hi) : ini >= hf ? n.slice(hf, ini) : 'x';
      if (/^(?:[\s,;:.()–—-]|\b(?:de|da|do|a|as|pela|pelas|e|manha|tarde|noite|cedo)\b)*$/.test(gap)) return 2;
    }
    if (/\b(?:do|da|de|desse|deste)\s+$/.test(n.slice(0, ini))) return -1; // "o boleto do dia 20"
    return /^(?:[\s,;:]|\b(?:de|da|do|no|na|em|para|pra|que|me|lembra|lembre)\b)*$/.test(n.slice(0, ini)) ? 1 : 0;
  };
  return pontos(semana) > pontos(data);
}

const RE_MEIA_HORA = /\b(?:da(?:qu|k)i(?: a| ha)?|em|dentro de)\s+meia hora\b/;
const RE_A_PARTIR = /(?:(?:^|[\s,]+)(?:a partir d[aeo]|comecando(?: a partir d[aeo]| em| n[ao]| d[aeo])?)|\s*,\s*comeca(?: em| n[ao])?)\s+$/; // "toda terça, A PARTIR DE amanhã"
const RE_MES_SO = new RegExp(`(?<=\\b(?:a partir de|comecando em) )(?:${MESES_RE})\\b`);
/** Os "quandos" da frase que não são repetição (duração, amanhã, quinta, dia 20, semana que vem), para saber se a repetição diz quando lembrar ou é do assunto. */
function outrosQuandos(n, pn, duracao) {
  const saida = duracao ? [{ ini: duracao.index, fim: duracao.index + duracao[0].length, duracao: true }] : [];
  const cada = (re, semana, mais) => { for (const m of n.matchAll(new RegExp(re.source, 'gu'))) if (!saida.some((o) => m.index < o.fim && o.ini < m.index + m[0].length)) saida.push({ ini: m.index, fim: m.index + m[0].length, ...(semana ? { semana: semana(m) } : {}), ...mais?.(m) }); };
  cada(/\bdepois de amanha\b/, () => (pn.semana + 2) % 7); cada(/\bamanha\b/, () => (pn.semana + 1) % 7); cada(/\b(?:hoje|hj)\b/, () => pn.semana);
  cada(RE_DIA_E_MES); cada(RE_MES_SO); cada(RE_DD_MM); cada(RE_DIA_N, null, (m) => ({ diaDoMes: diaDito(m[1]) })); cada(/\b(?:semana|mes) (?:que|q) vem\b|\b(?:proxima semana|proximo mes)\b/); cada(RE_DIA_DA_SEMANA, (m) => diaDaSemana(m[1]));
  for (const o of saida) { const antes = n.slice(0, o.ini); const comeco = RE_A_PARTIR.exec(antes); if (comeco && !RE_ORACAO.test(antes)) o.comeca = comeco.index; else if (comeco) o.ate = true; // "avisar que a loja abre a partir de amanhã"
    else if (/\bate\s+(?:[oa]\s+)?$/.test(antes)) o.ate = true; }
  return saida;
}
/** O primeiro dia de "a partir de amanhã", "a partir de janeiro", "começando semana que vem": a meia-noite dele, ou null (não deu para ler). */
function primeiroDia(dito, now, pn, fz) {
  const mes = MESES[dito];
  if (/^(?:semana|proxima semana)/.test(dito)) return addDays(atTime(now, 0, 0, fz), 7 - (pn.semana + 6) % 7, fz);
  if (/^(?:mes|proximo mes)/.test(dito)) return dayAt(pn.mes === 12 ? pn.ano + 1 : pn.ano, pn.mes % 12, 1, fz);
  if (mes !== undefined) return dayAt(pn.ano + (mes < pn.mes - 1 ? 1 : 0), mes, 1, fz); // MESES conta de 0; o mês de agora já começou
  const w = /^h/.test(dito) ? { ok: true, at: now } : parseWhen(dito, now, { fuso: fz });
  return w.ok ? atTime(w.at, 0, 0, fz) : null;
}

/**
 * Procura a parte de tempo no texto e devolve o instante. `text` é a frase SEM o verbo ("me lembra"): o que sobrar,
 * sem a parte de tempo, vem em `text`.
 */
export function parseWhen(input, now = new Date(), { defaultHour = DEFAULT_HOUR, fuso } = {}) {
  const fz = fuso ?? fusoDoDono();
  const pn = partesNoFuso(now, fz); // "agora" no relógio do dono: ano, mês (1-12), dia, dia da semana
  const original = String(input ?? '').normalize('NFC');
  let n = normChars(original);
  const spans = [];
  const take = (m) => { spans.push([m.index, m.index + m[0].length]); return m; };
  const fail = (reason, message) => ({ ok: false, reason, message });

  // ── 1) repetição ──
  let m;
  const duracao = RE_DURACAO.exec(n) ?? duracaoColada(n) ?? RE_MEIA_HORA.exec(n);
  const horaDaFrase = acharHora(duracao ? n.slice(0, duracao.index) + ' '.repeat(duracao[0].length) + n.slice(duracao.index + duracao[0].length) : n, original); // "daqui a 2 horas" não é às 2h
  const outros = outrosQuandos(n, pn, duracao);
  const achada = acharRepeticao({ n, original, hora: horaDaFrase, outros, hoje: pn });
  if (achada.pergunta) return { ...fail('conflito', achada.pergunta), ...(achada.semanal ? { semanal: achada.semanal } : {}) };
  const { repeat } = achada;
  let comeca = now; // de quando em diante a repetição vale
  const inicio = repeat && outros.find((o) => o.comeca !== undefined);
  if (inicio) {
    const dia = primeiroDia(n.slice(inicio.ini, inicio.fim), now, pn, fz);
    if (!dia) return fail('conflito', 'Não entendi a partir de quando. Diga a data, por exemplo: “a partir de 10/12”.');
    if (dia > now) comeca = new Date(dia.getTime() - 1);
  }
  n = achada.n; spans.push(...achada.spans);
  if (inicio) spans.push([inicio.comeca, inicio.fim]);
  if (repeat?.kind === 'monthly' && (repeat.day < 1 || repeat.day > 31)) return fail('invalido', 'Esse dia do mês não existe.');

  // ── 2) duração relativa ("daqui a 2 horas", "em meia hora", "em uma hora e meia", "daqui a 3 dias às 10h") ──
  let relative = null;
  let day = null; // { date: Date (meia-noite), kind: 'hoje'|'amanha'|'semana'|'data'|'relativo', ... }
  let hora = null;
  let semDuracao = n; // a frase com a duração em branco: "2 horas" e "meio dia" de dentro dela não são o relógio
  if (!repeat) {
    const rel = RE_DURACAO.exec(n) ?? duracaoColada(n);
    if (rel) {
      const lida = lerDuracao(rel, now, pn, fz);
      const fimRel = rel.index + rel[0].length;
      semDuracao = n.slice(0, rel.index) + ' '.repeat(rel[0].length) + n.slice(fimRel);
      hora = acharHora(semDuracao, original, { duracao: [rel.index, fimRel] });
      // "amanhã às 9h de fazer a prova em 2 horas", "sexta de entregar o que vence em 3 dias": o dia já foi dito antes, a duração é do assunto
      const dito = RE_DIA_DITO.exec(n.slice(0, rel.index));
      const doAssunto = dito && !ligados(n, [dito.index, dito.index + dito[0].length], [rel.index, fimRel]) && (lida?.dias || acharHora(semDuracao, original));
      if (lida && !doAssunto) {
        if (lida.at.getTime() - now.getTime() < 30_000) return fail('invalido', 'O menor prazo é 1 minuto.');
        take(rel); relative = lida.at;
        if (lida.dias && (hora || RE_PERIODO_DO_DIA.test(n.slice(fimRel)))) day = { date: atTime(relative, 0, 0, fz), kind: 'relativo' }; // "daqui a 3 dias às 10h": o dia é da duração, a hora é a dita
      }
    } else if ((m = RE_MEIA_HORA.exec(n))) { take(m); relative = new Date(now.getTime() + 30 * 60_000); }
  }
  if (relative && !day) {
    if (relative.getTime() - now.getTime() > MAX_AHEAD_DAYS * 86400000) return fail('invalido', 'Isso é longe demais (o limite é 2 anos).');
    return { ok: true, at: relative, repeat: null, text: stripSpans(original, comLigacao(n, spans)), hasDay: true, hasTime: true };
  }

  // ── 3) dia (hoje, amanhã, dia da semana, dia 15, 15/11) ──
  let semanaColada = null;
  hora ??= day ? null : acharHora(semDuracao, original);
  const horaSpan = hora && [hora.ini, hora.fim];
  // "semana que vem", "fim do mês", "no carnaval": com o dia junto, diz de qual semana ou mês ele é; sem o dia, é uma pergunta (abaixo)
  const periodo = repeat || day ? null : acharPeriodo(semDuracao, original);
  const doPeriodo = (m) => Boolean(periodo) && !periodo.nomeSolto && !(m.index < periodo.fim && periodo.ini < m.index + m[0].length) && ligados(n, [periodo.ini, periodo.fim], [m.index, m.index + m[0].length], horaSpan)
    && !(m.index >= periodo.fim && periodoDoAssunto(periodo, n)) // "montar a escala da semana que vem na sexta": a sexta é a que chega
    // "sexta às 9h, semana que vem tem prova": outra frase ("dia 17, semana que vem, às 9h" é a mesma)
    && !(m.index < periodo.ini && /[a-z0-9]\s*,\s*(?:(?:no|na|nos|nas|em)\s+)?$/.test(n.slice(0, periodo.ini)) && !/^\s*(?:$|[,;.)]|(?:as|a|pelas)\s+\d|\d{1,2}\s*[h:]|de\s)/.test(n.slice(periodo.fim)));
  let periodoUsado = false;
  if (day) { const s = RE_DIA_DA_SEMANA.exec(n); if (s && partesNoFuso(day.date, fz).semana === diaDaSemana(s[1])) semanaColada = s; } // "daqui a 3 dias, sexta, às 10h"
  else if (/\b(?:ontem|anteontem)\b/.test(n)) return fail('passado', 'Isso já passou.');
  else if ((m = /\bdepois de amanha\b/.exec(n))) { take(m); day = { date: addDays(atTime(now, 0, 0, fz), 2, fz), kind: 'amanha' }; }
  else if ((m = /\bamanha\b/.exec(n))) { take(m); day = { date: addDays(atTime(now, 0, 0, fz), 1, fz), kind: 'amanha' }; }
  else if ((m = /\b(?:hoje|hj)\b/.exec(n))) { take(m); day = { date: atTime(now, 0, 0, fz), kind: 'hoje' }; }
  else {
    let semana = repeat ? null : RE_DIA_DA_SEMANA.exec(n);
    if (semana && periodo) { // o dia da semana que está junto do período vale mais que o do assunto ("a escala de sábado na segunda da semana que vem")
      const todos = [...n.matchAll(new RegExp(RE_DIA_DA_SEMANA.source, 'g'))].filter((x) => x.index + x[0].length <= periodo.ini || x.index >= periodo.fim);
      semana = todos.find(doPeriodo) ?? todos[0] ?? null;
    }
    const diaEMes = RE_DIA_E_MES.exec(n); const ddMm = diaEMes ? null : RE_DD_MM.exec(n); const diaN = diaEMes || ddMm ? null : RE_DIA_N.exec(n);
    const data = diaEMes ?? ddMm ?? diaN;
    const lerSemana = (w) => {
      const wd = diaDaSemana(w[1]);
      const fimDoDia = w.index + w[0].length;
      let proxima = /proxim[oa]/.test(w[0]) || /^ (?:que|q) vem/.test(RE_LIGACAO_DEPOIS.exec(n.slice(fimDoDia))[0]); // "terça que vem" dita numa terça: a outra
      let delta = (wd - pn.semana + 7) % 7;
      if (doPeriodo(w)) {
        const seg = (d) => (d + 6) % 7; // a semana começa na segunda (a mesma conta de src/core/inteligencia/periodo.js)
        if (periodo.tipo === 'semana-que-vem') { periodoUsado = true; return { date: addDays(atTime(now, 0, 0, fz), 7 - seg(pn.semana) + seg(wd), fz), kind: 'semana', weekday: wd }; }
        if (periodo.tipo === 'semana-atual') { periodoUsado = true; return { date: addDays(atTime(now, 0, 0, fz), seg(wd) - seg(pn.semana), fz), kind: 'semana', weekday: wd }; }
        if (periodo.tipo === 'fim-de-semana' && (wd === 0 || wd === 6)) { periodoUsado = true; proxima ||= periodo.proximo; }
        if (periodo.tipo === 'poucos-dias' || /^(?:fim|final|finalzinho|comeco|comecinho|inicio|meio|meados) da semana$/.test(periodo.trecho) || (periodo.tipo === 'feriado' && !periodo.nomeado)) periodoUsado = true; // "no feriado, sexta às 9h"
      }
      if (delta === 0 && proxima) delta = 7;
      return { date: addDays(atTime(now, 0, 0, fz), delta, fz), kind: 'semana', weekday: wd, delta };
    };
    if (semana && (!data || diaDaSemanaVence({ n, semana, data, hora }))) { take(semana); day = lerSemana(semana); }
    else if (diaEMes) {
      m = take(diaEMes);
      const mo = MESES[m[2]]; const dd = diaDito(m[1]);
      const doAno = doPeriodo(m); periodoUsado = doAno;
      const y = m[3] ? Number(m[3]) : pn.ano + (doAno ? periodo.anoRel : 0); // "10 de janeiro do ano que vem"
      if (dd < 1 || dd > daysInMonth(y, mo)) return fail('invalido', 'Essa data não existe.');
      let date = dayAt(y, mo, dd, fz);
      if (!m[3] && date < atTime(now, 0, 0, fz)) date = dayAt(y + 1, mo, dd, fz);
      day = { date, kind: 'data' };
    } else if (ddMm) {
      m = take(ddMm);
      const doAno = doPeriodo(m); periodoUsado = doAno;
      let y = m[3] ? Number(m[3]) : pn.ano + (doAno ? periodo.anoRel : 0);
      if (y < 100) y += 2000;
      const mo = Number(m[2]) - 1; const dd = Number(m[1]);
      if (mo < 0 || mo > 11 || dd < 1 || dd > daysInMonth(y, mo)) return fail('invalido', 'Essa data não existe.');
      let date = dayAt(y, mo, dd, fz);
      if (!m[3] && date < atTime(now, 0, 0, fz)) date = dayAt(y + 1, mo, dd, fz);
      day = { date, kind: 'data' };
    } else if (diaN) {
      m = take(diaN);
      const dd = diaDito(m[1]);
      if (dd < 1 || dd > 31) return fail('invalido', 'Esse dia do mês não existe.');
      let y = pn.ano; let mo = pn.mes - 1;
      const doMes = doPeriodo(m) && !periodo.nomeado && !(periodo.anoRel && periodo.mes === null); periodoUsado = doMes;
      if (doMes && periodo.mes !== null) { y = periodo.ano ?? pn.ano + (periodo.anoRel || (periodo.mes < mo || (periodo.mes === mo && dd < pn.dia) ? 1 : 0)); mo = periodo.mes; } // "em janeiro, dia 10"
      else if (doMes && periodo.mesRel) { mo += 1; if (mo > 11) { mo = 0; y += 1; } } // "dia 10 do mês que vem": o do mês que vem, mesmo que o deste mês não tenha passado
      else if (doMes && periodo.tipo === 'mes-atual') { if (dd < pn.dia) return fail('passado', 'Esse dia já passou.'); }
      else if (dd < pn.dia) { mo += 1; if (mo > 11) { mo = 0; y += 1; } }
      if (dd > daysInMonth(y, mo)) return fail('invalido', `O mês ${pad(mo + 1)} não tem dia ${dd}.`);
      day = { date: dayAt(y, mo, dd, fz), kind: 'data', fromDayWord: !(doMes && (periodo.mes !== null || periodo.mesRel || periodo.tipo === 'mes-atual')), diaSolto: true };
    }
    // "sexta dia 18 às 10h": o dia da semana colado na data, e certo, não sobra no texto (se for outro dia, a pergunta de conflito resolve)
    if (day?.kind === 'data' && semana && partesNoFuso(day.date, fz).semana === diaDaSemana(semana[1])) semanaColada = semana;
  }

  // "no natal às 20h": tem data certa
  if (!day && periodo?.tipo === 'natal' && periodoEhQuando(periodo, { n, hora: horaSpan })) {
    const dd = /^vespera/.test(periodo.trecho) ? 24 : 25; const deste = dayAt(pn.ano, 11, dd, fz);
    take({ index: periodo.ini, 0: periodo.trecho }); day = { date: deste < atTime(now, 0, 0, fz) ? dayAt(pn.ano + 1, 11, dd, fz) : deste, kind: 'data' };
  }
  const dayIdx = day ? spans.length - 1 : -1; // o trecho do dia é o último lido até aqui
  let periodoDoDia = achada.periodo ?? null; // "toda noite de sexta"
  if (repeat) { // "toda terça à noite", "todo dia de manhã", "toda noite"
    const antes = /^\s*(?:de |a |pela )(manha|tarde|noite)\s*,?\s*$/.exec(n.slice(0, Math.min(...spans.map((s) => s[0])))); // "à noite, toda terça"
    if (antes) { periodoDoDia = antes[1]; spans.push([0, antes[0].length]); }
    const i = spans.reduce((maior, s, k) => (s[1] > spans[maior][1] ? k : maior), 0); const per = /^\s*(?:bem |logo )?(?:de |da |a |pela )?(?:(manha|tarde|noite)s?|cedo|cedinho)\b(?:\s+(?:bem )?cedo\b)?/.exec(n.slice(spans[i][1]));
    if (per) { periodoDoDia = per[1] ?? periodoDoDia ?? 'cedo'; spans[i][1] += per[0].length; }
    else for (const s of spans) { const p = /^\s+(?:de|da|a|pela) (manha|tarde|noite)\b/.exec(n.slice(s[1])); if (p) { periodoDoDia = p[1]; s[1] += p[0].length; break; } } // "sexta à noite, toda semana"
  }
  if (day) {
    const per = RE_PERIODO_DO_DIA.exec(n.slice(spans[dayIdx][1]));
    if (per) { periodoDoDia = per[1]; spans[dayIdx][1] += per[0].length; }
    if (semanaColada) {
      const a = semanaColada.index; const b = a + semanaColada[0].length; const [di, df] = spans[dayIdx];
      const entre = b <= di ? n.slice(b, di) : a >= df ? n.slice(df, a) : 'x';
      if (/^[\s,;()–—-]*$/.test(entre)) spans.push([Math.min(a, df), Math.max(b, di)]);
    }
  }
  if (periodoUsado) spans.push([periodo.ini, periodo.fim]); // "segunda DA SEMANA QUE VEM": já foi lido, não sobra no texto

  // ── 4) hora do dia ──
  let h = null; let min = 0; let hasTime = false;
  if (hora) {
    const { per } = hora; h = hora.h; min = hora.min;
    if (per === 'tarde' || per === 'noite') { if (h < 12) h += 12; else if (per === 'noite' && h === 12) h = 0; }
    if (per === 'madrugada' && h === 12) h = 0;
    if (!per && !hora.fixa && ((periodoDoDia === 'tarde' && h >= 1 && h <= 7) || (periodoDoDia === 'noite' && h >= 5 && h <= 11))) h += 12; // "hoje à noite às 8h"
    if (h > 23 || min > 59) return fail('invalido', 'Esse horário não existe.');
    // leva junto o que vem logo antes ("às", "por volta das"), para não sobrar no texto do lembrete; o intervalo ("reunião das 14h às 16h") fica inteiro nele
    if (!hora.faixa) spans.push([(hora.prep === 'pelas' ? /(?:(?:^|\s)la\s+)?$/ : RE_ANTES_DA_HORA).exec(n.slice(0, hora.ini)).index, hora.fim]);
    hasTime = true;
  } else if (periodoDoDia) { h = HORA_DO_PERIODO[periodoDoDia]; hasTime = true; } // "amanhã de manhã", "amanhã cedo", "hoje à noite": horários padrão
  else if (day) {
    const per = /(?<!\bmais )\b(?:de |pela |a |à )?(manha|tarde|noite)\b/.exec(n); // "hoje mais tarde" não diz a hora
    if (per) { take(per); h = HORA_DO_PERIODO[per[1]]; hasTime = true; }
  }

  // ── 5) juntar ──
  const rest = stripSpans(original, comLigacao(n, spans)); // os `spans` sem a ligação continuam valendo para a pergunta de conflito, abaixo
  if (repeat) {
    if (!hasTime) { h = defaultHour; min = 0; }
    const r = { ...repeat, hour: h, minute: min };
    const at = nextOccurrence(r, comeca, fz);
    if (!at) return fail('invalido', 'Não consegui calcular essa repetição.');
    return { ok: true, at, repeat: r, text: rest, hasDay: true, hasTime: true, horaPadrao: !hasTime, ...(achada.semDia ? { semDia: true } : {}), ...(comeca > now ? { comeca } : {}) }; // `comeca`: "a partir de 01/12"
  }
  // sem a hora, "semana que vem de planejar o sábado e domingo" ainda diz quando: falta o dia
  if (!day && !hasTime && !(periodo?.pergunta && achada.n !== normChars(original))) return fail('sem-horario', 'Não achei quando.');
  if (periodo?.pergunta && !periodoUsado) {
    const lido = day && { ini: spans[dayIdx][0], fim: spans[dayIdx][1], exato: day.kind !== 'semana' && !day.diaSolto, junto: doPeriodo({ index: spans[dayIdx][0], 0: n.slice(...spans[dayIdx]) }) };
    if (periodoEhQuando(periodo, { n, hora: horaSpan, dia: lido })) {
      const completo = `${periodo.exemploInteiro} às ${hasTime ? hm(h, min) : '09:00'}`;
      return {
        ...fail('dia-vago', `${periodo.pergunta} Diga o dia, por exemplo: “${completo}”.`), pergunta: periodo.pergunta, exemplo: periodo.exemplo, completo, repete: periodo.repete, trecho: original.slice(periodo.ini, periodo.fim),
        hour: hasTime ? h : null, minute: min, text: stripSpans(original, comLigacao(n, [...spans.filter((_, i) => i !== dayIdx), ...(periodoCompletaOAssunto(periodo, n) ? [] : [[periodo.ini, periodo.fim]])])),
      };
    }
  }
  if (!day && !hasTime) return fail('sem-horario', 'Não achei quando.');
  let at;
  if (day) {
    if (!hasTime) {
      if (day.kind === 'hoje') return fail('sem-horario', 'Hoje a que horas?');
      h = defaultHour; min = 0;
    }
    at = atTime(day.date, h, min, fz);
    if (at <= now) {
      if (day.kind === 'semana' && day.delta === 0) at = addDays(at, 7, fz); // "na sexta às 9h" dito na sexta depois das 9h: a da semana que vem
      else if (day.fromDayWord) { // o mesmo dia, no mês seguinte que TENHA esse dia ("dia 31" passado em outubro vai para dezembro, nunca vira 1º de dezembro)
        const pd = partesNoFuso(day.date, fz); let mo = pd.mes; // pd.mes é 1-based: como índice (0-based), já é o mês seguinte
        for (let i = 0; i < 13 && pd.dia > daysInMonth(pd.ano + Math.floor(mo / 12), mo % 12); i++) mo += 1;
        at = dayAt(pd.ano + Math.floor(mo / 12), mo % 12, pd.dia, fz, h, min);
      }
      else return fail('passado', day.kind === 'hoje' ? 'Esse horário já passou hoje.' : 'Essa data já passou.');
    }
  } else {
    at = atTime(now, h, min, fz);
    if (at <= new Date(now.getTime() + 30_000)) at = addDays(at, 1, fz); // só a hora ("às 15h") e já passou: amanhã
  }
  if (at.getTime() - now.getTime() > MAX_AHEAD_DAYS * 86400000) return fail('invalido', 'Isso é longe demais (o limite é 2 anos).');
  // Conflito: sobrou no texto outra data que NÃO é a que foi lida ("amanhã às 19h ... 04/12"): não grava, pergunta qual vale.
  if (day) {
    const dayLabel = dayIdx >= 0 ? original.slice(...spans[dayIdx]).replace(/^(?:no|na|em|para|pra|o|a)\s+/i, '').trim() : '';
    const outra = outraData({ n, original, spans, at, pn, fz, dayLabel, diaSpan: spans[dayIdx] });
    if (outra) return fail('conflito', outra);
  }
  // de qual período é o dia ("terça da semana que vem"): quem corrige depois ("não, é quarta") fala da mesma semana ou do mesmo mês
  const doPeriodoDito = periodoUsado && (periodo.tipo === 'semana-que-vem' ? 'semana' : day?.diaSolto && (periodo.mesRel || periodo.mes !== null) ? 'mes' : null);
  return { ok: true, at, repeat: null, text: rest, hasDay: Boolean(day), hasTime, ...(doPeriodoDito ? { doPeriodo: doPeriodoDito } : {}) };
}

const SEM_DIA = ['segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado', 'domingo'];
/**
 * Procura, no que sobrou do texto (sem os trechos já lidos), outra data diferente da escolhida. Devolve a pergunta pronta ou null.
 * Entende dd/mm[/aa[aa]], "dia N de <mês> [de AAAA]", "hoje"/"amanhã"/"depois de amanhã" e dia da semana.
 */
const RE_OUTRO_DIA = new RegExp(`^[\\s,]*(?:ou|e)\\s+(?:dia\\s+)?(\\d{1,2})(?![\\d/:]|\\s*h|${COISAS}|\\s+de\\s+(?:${MESES_RE}))`);
function outraData({ n, original, spans, at, pn, fz, dayLabel, diaSpan }) {
  const mask = n.split('');
  for (const [a, b] of spans) for (let i = a; i < b && i < mask.length; i++) mask[i] = ' ';
  const nm = mask.join('');
  const alvo = partesNoFuso(at, fz);
  const dm = (p) => `${pad(p.dia)}/${pad(p.mes)}`;
  const ehData = (t) => /^\d{1,2}\/\d{1,2}(?:\/\d{2,4})?$/.test(t.trim());
  const ymd = (a, b, c) => ({ ano: a, mes: b, dia: c });
  const hojeMeiaNoite = inicioDoDia(pn.ano, pn.mes, pn.dia, fz);
  const achados = []; // { label, parts: { ano, mes, dia }, semana?: number, i, j }
  // Só vale como conflito a data que está COLADA na expressão de tempo (sem palavras de assunto no meio): "amanhã às 19h 04/12".
  // Uma data lá no fim do assunto ("amanhã às 9h de pagar o boleto 10/12") faz parte do que se quer lembrar.
  const colada = (i, j) => spans.some(([a, b]) => {
    const gap = b <= i ? n.slice(b, i) : a >= j ? n.slice(j, a) : null;
    return gap !== null && /^(?:[\s,;:.()\-–—]|\b(?:e|tambem|tb|tbm|no|na|em|ou|dia|para|pra|so|ate)\b)*$/.test(gap);
  });
  let m;
  const reDm = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g;
  while ((m = reDm.exec(nm))) {
    let y = m[3] ? Number(m[3]) : pn.ano; if (y < 100) y += 2000;
    const mo = Number(m[2]) - 1; const dd = Number(m[1]);
    if (mo < 0 || mo > 11 || dd < 1 || dd > daysInMonth(y, mo)) continue;
    if (!m[3] && dayAt(y, mo, dd, fz) < hojeMeiaNoite) y += 1;
    achados.push({ i: m.index, j: m.index + m[0].length, label: original.slice(m.index, m.index + m[0].length), parts: ymd(y, mo + 1, dd) });
  }
  const reMes = new RegExp(`${FORA_DE_ENDERECO}\\b(?:dia )?(\\d{1,2}) de (${MESES_RE})(?: de (\\d{4}))?\\b`, 'g');
  while ((m = reMes.exec(nm))) {
    const mo = MESES[m[2]]; const dd = Number(m[1]); let y = m[3] ? Number(m[3]) : pn.ano;
    if (dd < 1 || dd > daysInMonth(y, mo)) continue;
    if (!m[3] && dayAt(y, mo, dd, fz) < hojeMeiaNoite) y += 1;
    achados.push({ i: m.index, j: m.index + m[0].length, label: original.slice(m.index, m.index + m[0].length), parts: ymd(y, mo + 1, dd) });
  }
  // "dia 15 ou 16 às 9h", "dia 15 e 16": dois dias num pedido só
  const outroDia = /\bdia \d{1,2}$/.test(n.slice(...diaSpan)) && RE_OUTRO_DIA.exec(n.slice(diaSpan[1]));
  if (outroDia) return `Você disse ${dayLabel} e também dia ${outroDia[1]}: qual vale?`;
  const palavras = [[/\bdepois de amanha\b/g, 2], [/\bamanha\b(?!\s+(?:de |a )?(?:manha|cedo))/g, 1], [/\bhoje\b/g, 0]];
  for (const [re, k] of palavras) {
    while ((m = re.exec(nm))) { const d = somarDias(pn, k); achados.push({ i: m.index, j: m.index + m[0].length, label: original.slice(m.index, m.index + m[0].length), parts: ymd(d.ano, d.mes, d.dia) }); }
  }
  const reSem = new RegExp(`\\b(${SEM_DIA.join('|')})(?:-feira)?\\b(?!\\s+(?:chamada|${ORDINAL_DE}))`, 'g');
  while ((m = reSem.exec(nm))) {
    const wd = WEEKDAYS[m[1]];
    const d = somarDias(pn, (wd - pn.semana + 7) % 7);
    achados.push({ i: m.index, j: m.index + m[0].length, label: original.slice(m.index, m.index + m[0].length), parts: ymd(d.ano, d.mes, d.dia), semana: wd });
  }
  const diferente = achados.filter((a) => colada(a.i, a.j)).find((a) => (a.semana !== undefined ? a.semana !== alvo.semana : !(a.parts.ano === alvo.ano && a.parts.mes === alvo.mes && a.parts.dia === alvo.dia)));
  if (!diferente) return null;
  const com = (label, parts) => (ehData(label) || /^\d{1,2} de /i.test(label.trim()) ? label.trim() : `${label.trim()} (${dm(parts)})`);
  const primeira = dayLabel ? com(dayLabel, alvo) : dm(alvo);
  const segunda = com(diferente.label, diferente.parts);
  return `Você disse ${primeira} e também ${segunda}: qual vale?`;
}

// O que liga o assunto à data e não diz nada sem ela: "pagar o boleto ATÉ sexta", "NO MÁXIMO amanhã", "COM PRAZO para sexta", "QUE VENCE dia 5", ", VENCE sexta",
// "PARA amanhã", "às 18h DE sexta". Só vale colado num trecho que foi tirado: "ler até o capítulo 5" e "revisar o contrato com prazo" ficam inteiros.
const PREP = '(?:para|pra|pro|de|da|do|em|na|no)';
const RE_LIGACAO_ANTES = new RegExp(`(?:(?<=^|[\\s,;(])(?:no maximo(?: ate)?|ate(?: no maximo)?|com (?:o )?(?:prazo|vencimento)(?: (?:ate|${PREP}))?|que vence(?: (?:ate|${PREP}))?|${PREP})`
  + `|[,;–—-] ?vence(?: ${PREP})?)(?: (?:o|a|as))? $`);
// "sexta QUE VEM", "sexta NO MÁXIMO". Em "sexta que vem o técnico" o "vem" é do assunto e fica.
const RE_LIGACAO_DEPOIS = /^(?: (?:que|q) vem(?=\s*(?:[,.;:!?)]|$)|\s+(?:a|as|ao|ate|pelas|por|meio|meia|de|para|pra|no|na|em|\d|\p{L}+r\b)))?(?: no maximo(?=\s*(?:[,.;:!?)]|$)))?/u;

/** Os trechos de data e hora com a ligação junto (os índices são os de `n`, que tem o tamanho do original). */
const comLigacao = (n, spans) => spans.map(([a, b]) => [RE_LIGACAO_ANTES.exec(n.slice(0, a))?.index ?? a, b + RE_LIGACAO_DEPOIS.exec(n.slice(b))[0].length]);

/** Remove os trechos já lidos (índices do texto normalizado, que valem no original) e arruma os espaços. */
function stripSpans(original, spans) {
  const chars = original.split(''); // por unidade UTF-16, como os índices do texto normalizado (emoji fica inteiro: só se remove texto ASCII)
  const dead = new Array(chars.length).fill(false);
  for (const [a, b] of spans) for (let i = a; i < b && i < dead.length; i++) dead[i] = true;
  return chars.filter((_, i) => !dead[i]).join('').replace(/\s{2,}/g, ' ').replace(/\s+([,.;:!?])/g, '$1').trim();
}
