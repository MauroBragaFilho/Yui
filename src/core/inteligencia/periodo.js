// PERÍODOS E HORÁRIOS LIVRES (Fase C, docs/inteligencia/06): contas puras, no fuso do dono (src/core/fuso.js), sem rede e sem IA.
//  - resolverPeriodo: transforma as entidades que o interpretador extraiu ("hoje", "amanhã", "quinta", "sexta à tarde", "2026-12-01", "semana") numa janela de dias.
//    Entidade que o código não entende = null (o chamador cai no fluxo atual: nunca chuta uma data).
//  - intervalosLivres: dado os eventos com horário de uma janela, devolve os intervalos livres (o código calcula; a IA só escreve a resposta).
import { partesNoFuso, inicioDoDia, somarDias } from '../fuso.js';

const pad = (n) => String(n).padStart(2, '0');
const DIAS_NOME = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const DIAS_RE = [/\bdomingo\b/, /\bsegunda(?:\s*-?\s*feira)?\b/, /\bterca(?:\s*-?\s*feira)?\b/, /\bquarta(?:\s*-?\s*feira)?\b/, /\bquinta(?:\s*-?\s*feira)?\b/, /\bsexta(?:\s*-?\s*feira)?\b/, /\bsabado\b/];

/** Partes do dia: tarde = 12h às 18h (decisão das diretrizes). */
export const PARTES = Object.freeze({
  manha: { nome: 'manhã', horaDe: 6, horaAte: 12 },
  tarde: { nome: 'tarde', horaDe: 12, horaAte: 18 },
  noite: { nome: 'noite', horaDe: 18, horaAte: 22 },
});
/** Sem parte do dia dita: o horário em que "estou livre?" faz sentido. */
export const HORARIO_PADRAO = Object.freeze({ horaDe: 8, horaAte: 18 });

// só as entidades que falam de DATA/HORA entram na leitura do período (cidade, lista, item... ficam de fora)
const CHAVE_DE_DATA = /data|periodo|per[ií]odo|quando|dia|semana|hora|turno|parte|mes|mês/i;

function normalizar(t) {
  return String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function textoDeData(entidades) {
  const out = [];
  for (const [k, v] of Object.entries(entidades ?? {})) {
    if (!CHAVE_DE_DATA.test(k)) continue;
    if (typeof v === 'string' || typeof v === 'number') out.push(String(v));
  }
  return normalizar(out.join(' '));
}

function diaValido(a, m, d) {
  if (!(a >= 2000 && a <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return false;
  const dt = new Date(Date.UTC(a, m - 1, d));
  return dt.getUTCFullYear() === a && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function umDia(base, deslocamento, fuso, rotuloFixo = null) {
  const d = somarDias(base, deslocamento);
  const de = inicioDoDia(d.ano, d.mes, d.dia, fuso);
  const prox = somarDias(d, 1);
  const ate = inicioDoDia(prox.ano, prox.mes, prox.dia, fuso);
  const semana = partesNoFuso(de.getTime() + 12 * 3_600_000, fuso).semana;
  return { de, ate, dias: 1, rotulo: rotuloFixo ?? `${DIAS_NOME[semana]} (${pad(d.dia)}/${pad(d.mes)})`, dia: `${d.ano}-${pad(d.mes)}-${pad(d.dia)}` };
}

function variosDias(base, deslocamento, dias, fuso, rotulo) {
  const ini = somarDias(base, deslocamento);
  const fim = somarDias(base, deslocamento + dias);
  return { de: inicioDoDia(ini.ano, ini.mes, ini.dia, fuso), ate: inicioDoDia(fim.ano, fim.mes, fim.dia, fuso), dias, rotulo, dia: null };
}

/**
 * @param {object} entidades  as entidades do interpretador (valores curtos)
 * @param {{ agora?: number, fuso: string }} p
 * @returns {null | { de: Date, ate: Date, dias: number, rotulo: string, dia: string|null, parte: null|{nome:string,horaDe:number,horaAte:number}, explicito: boolean }}
 *   `explicito` = a pessoa disse um período (sem ele, o padrão é hoje). null = disse algo que o código não entende.
 */
export function resolverPeriodo(entidades, { agora = Date.now(), fuso } = {}) {
  const t = textoDeData(entidades);
  const hoje = partesNoFuso(agora, fuso);
  const base = { ano: hoje.ano, mes: hoje.mes, dia: hoje.dia };
  let parte = null;
  if (/\bmanha\b|\bmadrugada\b/.test(t)) parte = PARTES.manha;
  else if (/\btarde\b/.test(t)) parte = PARTES.tarde;
  else if (/\bnoite\b/.test(t)) parte = PARTES.noite;
  const semParte = t.replace(/\b(?:de |da |na |no |a |à )?(?:manha|madrugada|tarde|noite)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const fecha = (j, explicito) => ({ ...j, parte, explicito });
  if (!semParte) return fecha(umDia(base, 0, fuso, 'hoje'), Boolean(parte));
  let m;
  if ((m = /(\d{4})-(\d{2})-(\d{2})/.exec(semParte))) {
    const [a, mes, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (!diaValido(a, mes, d)) return null;
    const desl = Math.round((Date.UTC(a, mes - 1, d) - Date.UTC(base.ano, base.mes - 1, base.dia)) / 86_400_000);
    return fecha(umDia(base, desl, fuso), true);
  }
  if ((m = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/.exec(semParte))) {
    const d = Number(m[1]); const mes = Number(m[2]);
    let a = m[3] ? Number(m[3]) : base.ano;
    if (a < 100) a += 2000;
    if (!diaValido(a, mes, d)) return null;
    let alvo = Date.UTC(a, mes - 1, d);
    if (!m[3] && alvo < Date.UTC(base.ano, base.mes - 1, base.dia)) alvo = Date.UTC(a + 1, mes - 1, d); // "dia 3/2" já passou este ano: o próximo
    return fecha(umDia(base, Math.round((alvo - Date.UTC(base.ano, base.mes - 1, base.dia)) / 86_400_000), fuso), true);
  }
  if (/\bdepois de amanha\b/.test(semParte)) return fecha(umDia(base, 2, fuso), true);
  if (/\bamanha\b/.test(semParte)) return fecha(umDia(base, 1, fuso, 'amanhã'), true);
  if (/\bhoje\b/.test(semParte) || /\bagora\b/.test(semParte)) return fecha(umDia(base, 0, fuso, 'hoje'), true);
  if (/\bfim de semana\b|\bfinal de semana\b/.test(semParte)) {
    const desl = hoje.semana === 6 ? 0 : hoje.semana === 0 ? 0 : 6 - hoje.semana;
    return fecha(variosDias(base, desl, hoje.semana === 0 ? 1 : 2, fuso, 'o fim de semana'), true);
  }
  if (/\bsemana que vem\b|\bproxima semana\b/.test(semParte)) {
    const desl = ((8 - hoje.semana) % 7) || 7; // próxima segunda
    return fecha(variosDias(base, desl, 7, fuso, 'a semana que vem'), true);
  }
  if (/\bsemana\b|\bproximos dias\b|\bproximos 7 dias\b/.test(semParte)) return fecha(variosDias(base, 0, 7, fuso, 'os próximos 7 dias'), true);
  for (let i = 0; i < 7; i += 1) {
    if (DIAS_RE[i].test(semParte)) return fecha(umDia(base, (i - hoje.semana + 7) % 7, fuso), true);
  }
  return null;
}

const fmt = (instante, fuso) => { const p = partesNoFuso(instante, fuso); return `${pad(p.hora)}:${pad(p.minuto)}`; };

/**
 * Os intervalos livres de cada dia da janela, entre `horaDe` e `horaAte` (do fuso), descontando os eventos COM horário. Evento de dia inteiro não ocupa horário
 * (vem avisado no texto). Hoje começa no agora. Janela de mais de 7 dias é cortada em 7.
 * @returns {{ dias: Array<{ rotulo: string, de: string, ate: string, livres: Array<{de: string, ate: string}> }> }}
 */
export function intervalosLivres({ eventos = [], janela, fuso, parte = null, agora = Date.now() }) {
  const horaDe = parte?.horaDe ?? HORARIO_PADRAO.horaDe;
  const horaAte = parte?.horaAte ?? HORARIO_PADRAO.horaAte;
  const ocupados = [];
  for (const e of eventos) {
    if (!e || e.diaInteiro) continue;
    const ini = Date.parse(e.inicio);
    if (Number.isNaN(ini)) continue;
    let fim = e.fim ? Date.parse(e.fim) : NaN;
    if (Number.isNaN(fim) || fim <= ini) fim = ini + 30 * 60_000;
    ocupados.push([ini, fim]);
  }
  ocupados.sort((a, b) => a[0] - b[0]);
  const dias = [];
  const inicio = partesNoFuso(janela.de.getTime() + 12 * 3_600_000, fuso);
  const n = Math.min(7, Math.max(1, Math.round(Number(janela.dias) || 1)));
  for (let i = 0; i < n; i += 1) {
    const d = somarDias({ ano: inicio.ano, mes: inicio.mes, dia: inicio.dia }, i);
    const meiaNoite = inicioDoDia(d.ano, d.mes, d.dia, fuso).getTime();
    let de = meiaNoite + horaDe * 3_600_000;
    const ate = meiaNoite + horaAte * 3_600_000;
    if (agora > de) de = Math.min(agora, ate);
    const livres = [];
    let cursor = de;
    for (const [oi, of] of ocupados) {
      if (of <= cursor || oi >= ate) continue;
      if (oi > cursor) livres.push({ de: cursor, ate: Math.min(oi, ate) });
      cursor = Math.max(cursor, of);
      if (cursor >= ate) break;
    }
    if (cursor < ate) livres.push({ de: cursor, ate });
    const semana = partesNoFuso(meiaNoite + 12 * 3_600_000, fuso).semana;
    dias.push({
      rotulo: `${DIAS_NOME[semana]} (${pad(d.dia)}/${pad(d.mes)})`,
      de: fmt(meiaNoite + horaDe * 3_600_000, fuso), ate: fmt(ate, fuso),
      livres: livres.filter((x) => x.ate - x.de >= 15 * 60_000).map((x) => ({ de: fmt(x.de, fuso), ate: fmt(x.ate, fuso) })),
      passou: de >= ate,
    });
  }
  return { dias };
}

/** O texto dos intervalos livres para o bloco de dados (calculado pelo código; a IA só o reescreve). */
export function textoDosLivres(r, { parte = null } = {}) {
  const linhas = [`Horários livres${parte ? ` (${parte.nome})` : ''}, calculados a partir dos compromissos com horário (dia inteiro não ocupa horário):`];
  for (const d of r.dias) {
    if (d.passou) { linhas.push(`- ${d.rotulo}, ${d.de}–${d.ate}: esse horário já passou`); continue; }
    linhas.push(`- ${d.rotulo}, entre ${d.de} e ${d.ate}: ${d.livres.length ? d.livres.map((x) => `${x.de}–${x.ate}`).join(', ') : 'sem horário livre'}`);
  }
  return linhas.join('\n');
}
