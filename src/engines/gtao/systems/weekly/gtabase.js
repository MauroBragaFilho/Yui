/**
 * Fonte do semanal: página "GTA Online Weekly Update" do GTABase (gtabase.com).
 *
 * É um site de terceiros (não oficial), mas o HTML já vem pronto do servidor, sem Chrome nem login, e traz os mesmos dados
 * estruturados do post do Reddit: bônus com multiplicador, descontos com percentual, pódio, carro premiado, desafio da semana e
 * descontos da Van de Armas. Por isso entra como 2ª opção (Reddit -> GTABase -> Newswire).
 *
 * Num evento de várias semanas (Natal de 2026, 17/12 a 06/01) a página muda um pouco: "Weekly Challenge" vira "Weekly Challenges", os presentes
 * ficam num texto antes dele, entra "Other Bonuses" e cada item diz os dias em que vale. Por isso a leitura vai pela ordem do artigo, não por um
 * título exato, e o que já passou fica de fora.
 *
 * Cuidados: só a parte do evento é lida (o que vem depois, como os comentários dos leitores, é texto de terceiros e fica de fora);
 * a página só é aceita se o período dela cobre hoje; uma busca por vez e o resultado fica guardado por NEWSWIRE_CACHE_HOURS no banco.
 */
import axios from 'axios';
import * as cheerio from 'cheerio';
import { logger } from '../../../../utils/logger.js';
import { LEITURA_GTABASE } from '../../../../utils/weekKey.js';
import { extractPeriod } from './parser.js';

export const GTABASE_URL = 'https://www.gtabase.com/gta-online/weekly-update-bonuses-discounts';

/** Só para os testes: troca a chamada HTTP (o padrão é o axios). */
export const gtabaseDeps = { get: (...args) => axios.get(...args) };

const clean = (s) => String(s ?? '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
const MAX_ITEMS = 60;

function parseBonuses($) {
  const byMult = new Map();
  $('li.field-entry.gta5-bonuses li.gta-bonuses').slice(0, MAX_ITEMS).each((_, el) => {
    const li = $(el);
    const name = clean(li.find('.item-info h3').first().text());
    const rp = clean(li.find('.bonus-multiplier.rp').first().text()).replace(/x$/i, '');
    const cash = clean(li.find('.bonus-multiplier.cash').first().text()).replace(/x$/i, '');
    if (!name || (!rp && !cash)) return;
    const mult = rp && cash && rp === cash ? rp : String(Math.max(Number(rp) || 0, Number(cash) || 0));
    const label = rp && cash && rp !== cash ? `${name} (GTA$ ${cash}x, RP ${rp}x)` : name;
    if (!byMult.has(mult)) byMult.set(mult, []);
    byMult.get(mult).push(label);
  });
  return [...byMult.entries()]
    .sort((a, b) => Number(b[0]) - Number(a[0]))
    .map(([multiplicador, atividades]) => ({ multiplicador, atividades }));
}

function parseDiscounts($) {
  const lines = [];
  const detail = [];
  $('li.field-entry.gta5-discounts li.gta-bonuses').slice(0, MAX_ITEMS).each((_, el) => {
    const li = $(el);
    const name = clean(li.find('.item-info h3').first().text());
    const pct = clean(li.find('.badge').first().text()).match(/(\d{1,3})\s*%/);
    if (!name || !pct) return;
    lines.push(`${name} (${pct[1]}%)`);
    const was = clean(li.find('.article-info s').first().text());
    const now = clean(li.find('.discounted-price').first().text()).replace(/^[-\d%\s]+/, '');
    detail.push(`${name} -${pct[1]}%${was && now ? ` (${was} -> ${now})` : ''}`);
  });
  return { lines, detail };
}

function parseShowrooms($) {
  let podium = null;
  let prizeRide = null;
  const groups = new Map();
  $('li.field-entry.showrooms-test-rides li.gta-bonuses').slice(0, MAX_ITEMS).each((_, el) => {
    const li = $(el);
    const type = clean(li.find('.item-type').first().text());
    const name = clean(li.find('.item-info h3').first().text());
    if (!name) return;
    if (li.find('.podium-vehicle').length) podium = name;
    else if (li.find('.prize-ride').length) prizeRide = name;
    else if (type) {
      if (!groups.has(type)) groups.set(type, []);
      groups.get(type).push(name);
    }
  });
  return { podium, prizeRide, lojas: [...groups.entries()].map(([titulo, itens]) => ({ titulo, itens })) };
}

/**
 * Lê o texto do artigo depois dos quadros de bônus, descontos e lojas, na ordem em que está: antes do primeiro título ficam a apresentação e os
 * presentes; "Weekly Challenge(s)" são os desafios; os outros títulos (alvos, roubos, corridas, Van de Armas...) viram listas.
 */
function parseExtras($) {
  const apresentacao = [];
  const presentes = [];
  const challenge = [];
  const extras = [];
  const quadros = $('ul.fields-container').has('li.field-entry.gta5-bonuses, li.field-entry.gta5-discounts, li.field-entry.showrooms-test-rides').last();
  const guardar = (texto, ehItem) => { (current ? current.itens : ehItem ? presentes : apresentacao).push(texto); };
  let current = null;
  let node = quadros.next();
  for (let guard = 0; node.length && guard < 60; guard += 1, node = node.next()) {
    const tag = (node.prop('tagName') || '').toLowerCase();
    if (tag === 'h2') break;
    if (tag === 'h3' || tag === 'h4') {
      const titulo = clean(node.text());
      current = /weekly\s+challenge/i.test(titulo) ? { titulo, itens: challenge } : { titulo, itens: [] };
      if (current.itens !== challenge) extras.push(current);
    } else if (tag === 'ul') {
      node.find('li').slice(0, 20).each((_, li) => { const t = clean($(li).text()); if (t) guardar(t, true); });
    } else if (tag === 'p') {
      const text = clean(node.text());
      if (!text) continue;
      if (/previous\s+GTA 5 Weekly Updates|visit our news section/i.test(text)) break; // rodapé da página
      guardar(text, false);
    }
  }
  return { apresentacao: apresentacao.join(' ').slice(0, 600), presentes: presentes.slice(0, 12), challenge: challenge.slice(0, 6), extras: extras.filter((e) => e.itens.length) };
}

// "December 17-22: ..." e "Dec 30-Jan 6: ...": os dias em que aquele item vale, num evento de várias semanas.
const COM_DATAS = /^([A-Za-z]{3,9})\.?\s+(\d{1,2})\s*[-\u2013\u2014]\s*(?:([A-Za-z]{3,9})\.?\s+)?(\d{1,2})\s*:\s*(.+)$/;
/** O item com os dias à parte: `{ fim, dias: '17/12 a 22/12', texto }`. Sem dias escritos, null. */
function itemComDatas(item, now) {
  const m = COM_DATAS.exec(item);
  if (!m) return null;
  const { inicio, fim } = extractPeriod(`${m[1]} ${m[2]} to ${m[3] ?? m[1]} ${m[4]}`, now);
  if (!inicio || !fim) return null;
  const diaMes = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  return { fim, dias: `${diaMes(inicio)} a ${diaMes(fim)}`, texto: m[5] };
}
/** Os itens que ainda valem (a troca da semana é por volta das 10:00 UTC do dia seguinte ao último). */
const queAindaValem = (itens, now) => itens.filter((i) => {
  const d = itemComDatas(i, now);
  return !d || now.getTime() <= Date.parse(`${d.fim}T23:59:59Z`) + 10 * 3_600_000;
});
/** Para a mensagem do Discord: "17/12 a 22/12: Win five..." no lugar de "December 17-22: Win five...". */
const comDiasEmNumeros = (item, now) => { const d = itemComDatas(item, now); return d ? `${d.dias}: ${d.texto}` : item; };

/** "Other Bonuses" traz bônus como texto ("2X GTA$: Street Dealers"): eles entram na lista de bônus; o que não é multiplicador fica onde estava. */
const BONUS_EM_TEXTO = /^(\d{1,2}(?:\.\d)?)\s*x\s+(GTA\$\s*(?:&|and)\s*RP|GTA\$|RP)\s*:\s*(.+)$/i;
function juntarBonusEmTexto(bonus, extras) {
  const todos = new Map(bonus.map((b) => [b.multiplicador, [...b.atividades]]));
  const restantes = extras.map((e) => {
    if (!/bonus/i.test(e.titulo)) return e;
    return { ...e, itens: e.itens.filter((item) => {
      const m = BONUS_EM_TEXTO.exec(item);
      if (!m) return true;
      const so = /&|and/i.test(m[2]) ? '' : /^rp$/i.test(m[2]) ? ' (só RP)' : ' (só GTA$)';
      const lista = todos.get(m[1]) ?? [];
      for (const nome of m[3].split(/\s*,\s*/)) if (nome && !lista.includes(nome)) lista.push(`${nome}${so}`);
      todos.set(m[1], lista);
      return false;
    }) };
  }).filter((e) => e.itens.length);
  return {
    bonus: [...todos.entries()].sort((a, b) => Number(b[0]) - Number(a[0])).map(([multiplicador, atividades]) => ({ multiplicador, atividades })),
    extras: restantes,
  };
}

/**
 * Lê o HTML da página e devolve o semanal no MESMO formato do post do Reddit (periodo, bonus, veiculos, descontos, gunVan,
 * gtaPlus, desafios, recompensas), mais `extras`, `evento` (só quando vai além desta semana) e o texto em inglês `fullText` para a análise da IA.
 * Devolve null se não achar o conteúdo.
 */
export function parseGtabaseHtml(html, { url = GTABASE_URL, now = new Date() } = {}) {
  if (!html || typeof html !== 'string') return null;
  const $ = cheerio.load(html);
  // Só o corpo do artigo; os comentários dos leitores (texto de terceiros) ficam de fora.
  $('#comments-section, .module.comments, #jlexcomment, script, style, template').remove();

  const bonusDosQuadros = parseBonuses($);
  const { lines: descontos, detail } = parseDiscounts($);
  const { podium, prizeRide, lojas } = parseShowrooms($);
  const lido = parseExtras($);
  const challenge = queAindaValem(lido.challenge, now);
  const { bonus, extras } = juntarBonusEmTexto(bonusDosQuadros, lido.extras.map((e) => ({ ...e, itens: queAindaValem(e.itens, now) })).filter((e) => e.itens.length));
  if (bonus.length === 0 && descontos.length === 0 && !podium && !prizeRide) return null;

  const title = clean($('h2.section-title .heading_text').first().text()) || clean($('title').first().text()).replace(/&nbsp;/g, ' ');
  const intro = clean($('article').first().text()).slice(0, 1500);
  const rangeText = (intro.match(/active\s+from\s+([A-Za-z]+\s+\d{1,2}(?:,?\s+\d{4})?)\s+to\s+([A-Za-z]+\s+\d{1,2}),?\s+(\d{4})/i) || []);
  const periodo = rangeText.length
    ? extractPeriod(`${rangeText[1]} to ${rangeText[2]} ${rangeText[3]}`, now)
    : extractPeriod(title, now);
  // O período é o da semana; o título traz o evento inteiro, que pode ir além dela.
  const doTitulo = extractPeriod(title, periodo.inicio ? new Date(`${periodo.inicio}T12:00:00Z`) : now);
  const evento = periodo.fim && doTitulo.fim && doTitulo.fim > periodo.fim ? doTitulo : null;

  const gunVanBlock = extras.find((e) => /gun\s*van/i.test(e.titulo));
  const gunVan = gunVanBlock ? gunVanBlock.itens : [];
  const gtaPlusItems = gunVan.filter((l) => /gta\s*\+/i.test(l));

  const text = [];
  text.push(`Source: GTABase weekly update page (${url})`);
  if (periodo.inicio) text.push(`Active from ${periodo.inicio} to ${periodo.fim ?? '?'}${evento ? ` (this week; the whole event runs until ${evento.fim}, and items with dates are valid only on those dates)` : ''}`);
  if (lido.apresentacao) text.push(`About: ${lido.apresentacao}`);
  if (lido.presentes.length) text.push(`Free items, login gifts and announcements: ${lido.presentes.join('; ')}`);
  for (const b of bonus) text.push(`${b.multiplicador}x GTA$ & RP: ${b.atividades.join(', ')}`);
  if (detail.length) text.push(`Discounts: ${detail.join('; ')}`);
  if (podium) text.push(`Podium Vehicle: ${podium}`);
  if (prizeRide) text.push(`LS Car Meet Prize Ride: ${prizeRide}`);
  for (const l of lojas) text.push(`${l.titulo}: ${l.itens.join(', ')}`);
  if (challenge.length) text.push(`Weekly Challenge: ${challenge.join('; ')}`);
  for (const e of extras) text.push(`${e.titulo}: ${e.itens.join('; ')}`);

  return {
    id: `gtabase-${periodo.inicio ?? 'sem-data'}`,
    url,
    title,
    source: 'gtabase',
    leitura: LEITURA_GTABASE,
    fullText: text.join('\n'),
    periodo,
    evento,
    bonus,
    desafios: challenge.map((d) => comDiasEmNumeros(d, now)),
    recompensas: lido.presentes,
    descontos,
    discounts: descontos,
    veiculos: { podium, prizeRide },
    gunVan,
    gtaPlus: gtaPlusItems.length ? { items: gtaPlusItems } : {},
    lojas,
    extras,
    atualizadoEm: new Date().toISOString(),
  };
}

/** O período da página cobre hoje (com 1 dia de folga)? Página que ainda mostra a semana passada não serve. */
export function isCurrentPeriod(periodo, now = new Date()) {
  if (!periodo?.fim) return true; // sem data não dá para negar; os outros testes (conteúdo) é que decidem
  const limit = new Date(`${periodo.fim}T23:59:59Z`).getTime() + 86_400_000;
  const start = periodo.inicio ? new Date(`${periodo.inicio}T00:00:00Z`).getTime() - 2 * 86_400_000 : -Infinity;
  const t = now.getTime();
  return t <= limit && t >= start;
}

/** Busca a página e devolve o semanal, ou null (erro de rede, página mudou ou ainda é a semana passada). Nunca lança. */
export async function fetchGtabaseWeekly({ now = new Date() } = {}) {
  try {
    const res = await gtabaseDeps.get(GTABASE_URL, {
      timeout: 15000,
      maxContentLength: 3_000_000,
      responseType: 'text',
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; YuiDiscordBot/1.0)', 'Accept-Language': 'en-US,en;q=0.8' },
    });
    const weekly = parseGtabaseHtml(res?.data, { now });
    if (!weekly) {
      logger.warn('[GTABase] Não achei bônus nem descontos na página (o layout pode ter mudado).');
      return null;
    }
    if (!isCurrentPeriod(weekly.periodo, now)) {
      logger.warn(`[GTABase] A página ainda mostra outro período (${weekly.periodo.inicio} a ${weekly.periodo.fim}); ignorando.`);
      return null;
    }
    logger.info(`[GTABase] Semanal lido: ${weekly.bonus.length} grupos de bônus, ${weekly.descontos.length} descontos, ${weekly.recompensas.length} presentes ou avisos, ${weekly.desafios.length} desafios, ${weekly.gunVan.length} linhas da Van de Armas, ${weekly.extras.length} outras listas.`);
    if (!weekly.desafios.length && !weekly.extras.length) logger.warn('[GTABase] Li os bônus e descontos, mas nenhum desafio nem Van de Armas: o layout da página pode ter mudado e o semanal pode sair incompleto.');
    return weekly;
  } catch (err) {
    logger.warn(`[GTABase] Falha ao buscar a página: ${String(err?.message ?? err).slice(0, 100)}`);
    return null;
  }
}
