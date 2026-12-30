/**
 * Interpretador de "quando" em português (pt-BR) para lembretes. Sem IA e sem rede: só regras, para dar sempre o mesmo resultado.
 *
 *   parseWhen(texto, agora)  -> { ok: true, at: Date, repeat: null | {...}, text, hasDay, hasTime }   (text = o que sobrou da frase, sem a parte de tempo)
 *                            -> { ok: false, reason: 'sem-horario' | 'passado' | 'invalido' | 'conflito', message }
 *   nextOccurrence(repeat, depois)  -> Date da próxima vez que a repetição cai
 *   describeWhen(at, agora) / describeRepeat(repeat)  -> texto curto para mostrar ("amanhã às 09:00", "toda segunda às 08:00")
 *
 * Tudo é calculado no FUSO DO DONO (YUI_FUSO, src/core/fuso.js; padrão America/Sao_Paulo), nunca no fuso do processo. Os instantes
 * (Date) são os mesmos em qualquer fuso; só a leitura "9h de amanhã" depende dele. `agora` é injetável, para testar.
 * Entende: "daqui a 30 minutos", "em 2 horas", "em uma hora e meia", "hoje às 18:30", "amanhã às 9h", "depois de amanhã",
 * "sexta às 10h", "dia 15 às 14h", "15/11 às 10h", "às 15h", "meio-dia", "9 da noite", e repetições: "todo dia às 8h",
 * "de segunda a sexta às 8h", "toda segunda às 9h", "todo dia 5 às 10h", "toda semana".
 */

import { fusoDoDono, partesNoFuso, instanteNoFuso, inicioDoDia, somarDias, diasNoMes, diasDeDiferenca, chaveDoDia } from '../core/fuso.js';

export const DEFAULT_HOUR = 9;

const WEEKDAYS = { domingo: 0, segunda: 1, terca: 2, quarta: 3, quinta: 4, sexta: 5, sabado: 6 };
const WEEKDAY_NAMES = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const NUMS = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12, quinze: 15, vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, meia: 0.5, meio: 0.5 };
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
      const okDay = kind === 'weekdays' ? wd >= 1 && wd <= 5 : wd === repeat.weekday;
      if (okDay && t > a) return t;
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
  if (r.kind === 'weekly') return `toda ${WEEKDAY_NAMES[r.weekday]} às ${at}`;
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
  return NUMS[tok] ?? null;
}

const UNIT_MS = { segundo: 1000, minuto: 60_000, min: 60_000, hora: 3_600_000, h: 3_600_000, hr: 3_600_000, dia: 86_400_000, semana: 604_800_000 };
function unitOf(u) { return UNIT_MS[u.replace(/s$/, '')] ?? null; }

// "segunda parcela", "quarta vez", "sexta temporada": aqui "segunda" é ordem, não dia da semana. Só nomes em que isso é claro; "segunda-feira" é sempre o dia.
const ORDINAL_DE = 'vez|vezes|via|parte|opcao|etapa|fase|temporada|rodada|tentativa|edicao|mao|guerra|pessoa|parcela|prestacao|mensalidade|dose|metade|versao|cota|divisao|posicao|colocacao';
const RE_DIA_DA_SEMANA = new RegExp(`\\b(?:(?:no|na|nesta|nessa|neste|nesse|proxim[oa]|o|a|para|pra)\\s+)*(segunda|terca|quarta|quinta|sexta|sabado|domingo)(?:-feira\\b|\\b(?!-feira|\\s+(?:${ORDINAL_DE})\\b))`);
const RE_DIA_E_MES = new RegExp(`\\b(?:no |em |para |pra )?(?:dia )?(\\d{1,2}) de (${MESES_RE})(?: de (\\d{4}))?\\b`);
const RE_DD_MM = /\b(?:no |em |para |pra )?(?:dia )?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/;
const RE_DIA_N = /\b(?:no |em |para |pra )?dia (\d{1,2})\b(?!\s*(?:de|do|da)\s+(?:semana))/;
// o período dito logo depois do dia: "amanhã de manhã às 8h", "amanhã cedo", "hoje à noite"
const RE_PERIODO_DO_DIA = /^\s+(?:bem |logo )?(?:de |da |a |pela )?(manha|tarde|noite|cedo|cedinho)\b(?:\s+(?:bem )?cedo\b)?/;
const HORA_DO_PERIODO = { manha: 8, cedo: 8, cedinho: 8, tarde: 15, noite: 20 };

/** A expressão de hora da frase: { m (o trecho), h, min, per } ou null. */
function acharHora(n) {
  let m;
  if ((m = /\bmeio[- ]?dia\b/.exec(n))) return { m, fixa: 12 };
  if ((m = /\bmeia[- ]?noite\b/.exec(n))) return { m, fixa: 0 };
  // Três jeitos de dizer a hora: com preposição ("às 9", "às 9h30"), com marca ("9h", "9:30") ou com o período ("9 da noite").
  const withPrep = /\b(?:as|a|pelas|ate as)\s+(\d{1,2})(?:\s*(?::|h|horas?)(?:\s?(\d{2})(?![\d/]|\s+de\s+(?:janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)))?)?\b(?:\s+(?:da |de )?(manha|tarde|noite|madrugada))?/.exec(n);
  const withMark = /\b(\d{1,2})\s*(?::|h|horas?)(?:\s?(\d{2})(?![\d/]|\s+de\s+(?:janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)))?\b(?:\s+(?:da |de )?(manha|tarde|noite|madrugada))?/.exec(n);
  const withPeriod = /\b(\d{1,2})()\s+(?:da |de )?(manha|tarde|noite|madrugada)\b/.exec(n);
  const t = [withPrep, withMark, withPeriod].filter(Boolean).sort((a, b) => a.index - b.index || b[0].length - a[0].length)[0];
  return t ? { m: t } : null;
}

/**
 * A frase tem dia da semana E data ("sexta dia 20 às 10h", "sexta às 9h de pagar o boleto do dia 20"): qual é o QUANDO? A data explícita, a não ser que o
 * dia da semana esteja mais perto da hora (ou no começo da frase) e a data faça parte do assunto.
 */
function diaDaSemanaVence({ n, semana, data, hora }) {
  const pontos = (m) => {
    const ini = m.index; const fim = ini + m[0].length;
    if (hora) {
      const hi = hora.m.index; const hf = hi + hora.m[0].length;
      const gap = fim <= hi ? n.slice(fim, hi) : ini >= hf ? n.slice(hf, ini) : 'x';
      if (/^(?:[\s,;:.()–—-]|\b(?:de|da|do|a|as|pela|pelas|e|manha|tarde|noite|cedo)\b)*$/.test(gap)) return 2;
    }
    if (/\b(?:do|da|de|desse|deste)\s+$/.test(n.slice(0, ini))) return -1; // "o boleto do dia 20"
    return /^(?:[\s,;:]|\b(?:de|da|do|no|na|em|para|pra|que|me|lembra|lembre)\b)*$/.test(n.slice(0, ini)) ? 1 : 0;
  };
  return pontos(semana) > pontos(data);
}

/**
 * Procura a parte de tempo no texto e devolve o instante. `text` é a frase SEM o verbo ("me lembra"): o que sobrar,
 * sem a parte de tempo, vem em `text`.
 */
export function parseWhen(input, now = new Date(), { defaultHour = DEFAULT_HOUR, fuso } = {}) {
  const fz = fuso ?? fusoDoDono();
  const pn = partesNoFuso(now, fz); // "agora" no relógio do dono: ano, mês (1-12), dia, dia da semana
  const original = String(input ?? '').normalize('NFC');
  const n = normChars(original);
  const spans = [];
  const take = (m) => { spans.push([m.index, m.index + m[0].length]); return m; };
  const fail = (reason, message) => ({ ok: false, reason, message });

  // ── 1) repetição ──
  let repeat = null;
  let m;
  if ((m = /\b(?:de segunda a sexta|dias uteis|todo dia util|todos os dias uteis)\b/.exec(n))) { take(m); repeat = { kind: 'weekdays' }; }
  else if ((m = /\b(?:todos os dias|todo dia(?! \d)|diariamente|todo santo dia)\b/.exec(n))) { take(m); repeat = { kind: 'daily' }; }
  else if ((m = /\btod[oa]s? (?:as? |os )?(segunda|terca|quarta|quinta|sexta|sabado|domingo)s?(?:-feira)?\b/.exec(n))) { take(m); repeat = { kind: 'weekly', weekday: WEEKDAYS[m[1]] }; }
  else if ((m = /\btodo dia (\d{1,2})\b/.exec(n))) { take(m); repeat = { kind: 'monthly', day: Number(m[1]) }; }
  else if ((m = /\btodo mes\b/.exec(n))) { take(m); repeat = { kind: 'monthly', day: pn.dia }; }
  else if ((m = /\btoda semana\b/.exec(n))) { take(m); repeat = { kind: 'weekly', weekday: pn.semana }; }
  if (repeat?.kind === 'monthly' && (repeat.day < 1 || repeat.day > 31)) return fail('invalido', 'Esse dia do mês não existe.');

  // ── 2) duração relativa ("daqui a 2 horas", "em meia hora", "em uma hora e meia") ──
  let relative = null;
  if (!repeat) {
    const rel = /\b(?:daqui a|daqui|de aqui a|em|dentro de)\s+(\d+(?:[.,]\d+)?|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|quinze|vinte|trinta|quarenta|cinquenta|sessenta|meia|meio)\s*(segundos?|minutos?|min|horas?|hrs?|h|dias?|semanas?)\b(?:\s+e\s+(meia|\d{1,2}\s*(?:minutos?|min)))?/.exec(n);
    if (rel) {
      let qty = numberOf(rel[1]);
      const unit = unitOf(rel[2]);
      if (qty !== null && unit) {
        let ms = qty * unit;
        if (rel[3]) ms += rel[3] === 'meia' ? unit / 2 : Number(rel[3].replace(/\D+/g, '')) * 60_000;
        if (ms < 30_000) return fail('invalido', 'O menor prazo é 1 minuto.');
        take(rel); relative = new Date(now.getTime() + ms);
      }
    } else if ((m = /\b(?:daqui a|em|dentro de)\s+meia hora\b/.exec(n))) { take(m); relative = new Date(now.getTime() + 30 * 60_000); }
  }
  if (relative) {
    if (relative.getTime() - now.getTime() > MAX_AHEAD_DAYS * 86400000) return fail('invalido', 'Isso é longe demais (o limite é 2 anos).');
    return { ok: true, at: relative, repeat: null, text: stripSpans(original, comLigacao(n, spans)), hasDay: true, hasTime: true };
  }

  // ── 3) dia (hoje, amanhã, dia da semana, dia 15, 15/11) ──
  let day = null; // { date: Date (meia-noite), kind: 'hoje'|'amanha'|'semana'|'data', ... }
  let semanaColada = null;
  const hora = acharHora(n);
  if (/\b(?:ontem|anteontem)\b/.test(n)) return fail('passado', 'Isso já passou.');
  if ((m = /\bdepois de amanha\b/.exec(n))) { take(m); day = { date: addDays(atTime(now, 0, 0, fz), 2, fz), kind: 'amanha' }; }
  else if ((m = /\bamanha\b/.exec(n))) { take(m); day = { date: addDays(atTime(now, 0, 0, fz), 1, fz), kind: 'amanha' }; }
  else if ((m = /\bhoje\b/.exec(n))) { take(m); day = { date: atTime(now, 0, 0, fz), kind: 'hoje' }; }
  else {
    const semana = repeat ? null : RE_DIA_DA_SEMANA.exec(n);
    const diaEMes = RE_DIA_E_MES.exec(n); const ddMm = diaEMes ? null : RE_DD_MM.exec(n); const diaN = diaEMes || ddMm ? null : RE_DIA_N.exec(n);
    const data = diaEMes ?? ddMm ?? diaN;
    const lerSemana = (w) => {
      const wd = WEEKDAYS[w[1]];
      const proxima = /proxim[oa]/.test(w[0]);
      let delta = (wd - pn.semana + 7) % 7;
      if (delta === 0 && proxima) delta = 7;
      return { date: addDays(atTime(now, 0, 0, fz), delta, fz), kind: 'semana', weekday: wd, delta };
    };
    if (semana && (!data || diaDaSemanaVence({ n, semana, data, hora }))) { take(semana); day = lerSemana(semana); }
    else if (diaEMes) {
      m = take(diaEMes);
      const mo = MESES[m[2]]; const dd = Number(m[1]);
      const y = m[3] ? Number(m[3]) : pn.ano;
      if (dd < 1 || dd > daysInMonth(y, mo)) return fail('invalido', 'Essa data não existe.');
      let date = dayAt(y, mo, dd, fz);
      if (!m[3] && date < atTime(now, 0, 0, fz)) date = dayAt(y + 1, mo, dd, fz);
      day = { date, kind: 'data' };
    } else if (ddMm) {
      m = take(ddMm);
      let y = m[3] ? Number(m[3]) : pn.ano;
      if (y < 100) y += 2000;
      const mo = Number(m[2]) - 1; const dd = Number(m[1]);
      if (mo < 0 || mo > 11 || dd < 1 || dd > daysInMonth(y, mo)) return fail('invalido', 'Essa data não existe.');
      let date = dayAt(y, mo, dd, fz);
      if (!m[3] && date < atTime(now, 0, 0, fz)) date = dayAt(y + 1, mo, dd, fz);
      day = { date, kind: 'data' };
    } else if (diaN) {
      m = take(diaN);
      const dd = Number(m[1]);
      if (dd < 1 || dd > 31) return fail('invalido', 'Esse dia do mês não existe.');
      let y = pn.ano; let mo = pn.mes - 1;
      if (dd < pn.dia) { mo += 1; if (mo > 11) { mo = 0; y += 1; } }
      if (dd > daysInMonth(y, mo)) return fail('invalido', `O mês ${pad(mo + 1)} não tem dia ${dd}.`);
      day = { date: dayAt(y, mo, dd, fz), kind: 'data', fromDayWord: true };
    }
    // "sexta dia 18 às 10h": o dia da semana colado na data, e certo, não sobra no texto (se for outro dia, a pergunta de conflito resolve)
    if (day?.kind === 'data' && semana && partesNoFuso(day.date, fz).semana === WEEKDAYS[semana[1]]) semanaColada = semana;
  }

  const dayIdx = day ? spans.length - 1 : -1; // o trecho do dia é o último lido até aqui
  let periodoDoDia = null;
  if (day) {
    const per = RE_PERIODO_DO_DIA.exec(n.slice(spans[dayIdx][1]));
    if (per) { periodoDoDia = per[1]; spans[dayIdx][1] += per[0].length; }
    if (semanaColada) {
      const a = semanaColada.index; const b = a + semanaColada[0].length; const [di, df] = spans[dayIdx];
      const entre = b <= di ? n.slice(b, di) : a >= df ? n.slice(df, a) : 'x';
      if (/^[\s,;()–—-]*$/.test(entre)) spans.push([Math.min(a, df), Math.max(b, di)]);
    }
  }

  // ── 4) hora do dia ──
  let h = null; let min = 0; let hasTime = false;
  if (hora?.fixa !== undefined) { take(hora.m); h = hora.fixa; hasTime = true; }
  else if (hora) {
    const t = hora.m;
    let hh = Number(t[1]); const mm = t[2] ? Number(t[2]) : 0; const per = t[3];
    if (per === 'tarde' || per === 'noite') { if (hh < 12) hh += 12; if (per === 'noite' && hh === 24) hh = 0; }
    if (per === 'madrugada' && hh === 12) hh = 0;
    if (!per && ((periodoDoDia === 'tarde' && hh >= 1 && hh <= 7) || (periodoDoDia === 'noite' && hh >= 5 && hh <= 11))) hh += 12; // "hoje à noite às 8h"
    if (hh > 23 || mm > 59) return fail('invalido', 'Esse horário não existe.');
    // leva junto a preposição que vem logo antes ("às"), para ela não sobrar no texto do lembrete
    const before = /(?:^|\s)(?:as|a|pelas|ate as)\s+$/.exec(n.slice(0, t.index));
    spans.push([before ? t.index - before[0].replace(/^\s/, '').length : t.index, t.index + t[0].length]);
    h = hh; min = mm; hasTime = true;
  } else if (periodoDoDia) { h = HORA_DO_PERIODO[periodoDoDia]; hasTime = true; } // "amanhã de manhã", "amanhã cedo", "hoje à noite": horários padrão
  else if (day) {
    const per = /\b(?:de |pela |a |à )?(manha|tarde|noite)\b/.exec(n);
    if (per) { take(per); h = HORA_DO_PERIODO[per[1]]; hasTime = true; }
  }

  // ── 5) juntar ──
  const rest = stripSpans(original, comLigacao(n, spans)); // os `spans` sem a ligação continuam valendo para a pergunta de conflito, abaixo
  if (repeat) {
    if (!hasTime) { h = defaultHour; min = 0; }
    const r = { ...repeat, hour: h, minute: min };
    const at = nextOccurrence(r, now, fz);
    if (!at) return fail('invalido', 'Não consegui calcular essa repetição.');
    return { ok: true, at, repeat: r, text: rest, hasDay: true, hasTime: true };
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
    const outra = outraData({ n, original, spans, at, pn, fz, dayLabel });
    if (outra) return fail('conflito', outra);
  }
  return { ok: true, at, repeat: null, text: rest, hasDay: Boolean(day), hasTime };
}

const SEM_DIA = ['segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado', 'domingo'];
/**
 * Procura, no que sobrou do texto (sem os trechos já lidos), outra data diferente da escolhida. Devolve a pergunta pronta ou null.
 * Entende dd/mm[/aa[aa]], "dia N de <mês> [de AAAA]", "hoje"/"amanhã"/"depois de amanhã" e dia da semana.
 */
function outraData({ n, original, spans, at, pn, fz, dayLabel }) {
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
    return gap !== null && /^(?:[\s,;:.()\-–—]|\b(?:e|tambem|no|na|em|ou|dia|para|pra|so|ate)\b)*$/.test(gap);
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
  const reMes = new RegExp(`\\b(?:dia )?(\\d{1,2}) de (${MESES_RE})(?: de (\\d{4}))?\\b`, 'g');
  while ((m = reMes.exec(nm))) {
    const mo = MESES[m[2]]; const dd = Number(m[1]); let y = m[3] ? Number(m[3]) : pn.ano;
    if (dd < 1 || dd > daysInMonth(y, mo)) continue;
    if (!m[3] && dayAt(y, mo, dd, fz) < hojeMeiaNoite) y += 1;
    achados.push({ i: m.index, j: m.index + m[0].length, label: original.slice(m.index, m.index + m[0].length), parts: ymd(y, mo + 1, dd) });
  }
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
const RE_LIGACAO_DEPOIS = /^(?: que vem(?=\s*(?:[,.;:!?)]|$)|\s+(?:a|as|ao|ate|de|para|pra|no|na|em|\d|\p{L}+r\b)))?(?: no maximo(?=\s*(?:[,.;:!?)]|$)))?/u;

/** Os trechos de data e hora com a ligação junto (os índices são os de `n`, que tem o tamanho do original). */
const comLigacao = (n, spans) => spans.map(([a, b]) => [RE_LIGACAO_ANTES.exec(n.slice(0, a))?.index ?? a, b + RE_LIGACAO_DEPOIS.exec(n.slice(b))[0].length]);

/** Remove os trechos já lidos (índices do texto normalizado, que valem no original) e arruma os espaços. */
function stripSpans(original, spans) {
  const chars = original.split(''); // por unidade UTF-16, como os índices do texto normalizado (emoji fica inteiro: só se remove texto ASCII)
  const dead = new Array(chars.length).fill(false);
  for (const [a, b] of spans) for (let i = a; i < b && i < dead.length; i++) dead[i] = true;
  return chars.filter((_, i) => !dead[i]).join('').replace(/\s{2,}/g, ' ').replace(/\s+([,.;:!?])/g, '$1').trim();
}
