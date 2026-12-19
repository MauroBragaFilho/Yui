// GTABase como fonte do semanal: leitor do HTML (fixture salva em 2026-11-12), validação de período e busca com HTTP trocado.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseGtabaseHtml, isCurrentPeriod, fetchGtabaseWeekly, gtabaseDeps, GTABASE_URL } from '../src/engines/gtao/systems/weekly/gtabase.js';
import { buildWeeklyCombinedEmbeds } from '../src/engines/gtao/weeklyAnalysis.js';
import { weeklyRepository } from '../src/database/repositories/weeklyRepo.js';
import { extractPeriod } from '../src/engines/gtao/systems/weekly/parser.js';
import { LEITURA_GTABASE, leituraAntiga } from '../src/utils/weekKey.js';
import { buildWeeklyAnalysisPrompt } from '../src/core/ai/promptSemanal.js';

const html = fs.readFileSync(new URL('./fixtures/gtabase-weekly-2026-11-12.html', import.meta.url), 'utf8');
const w = parseGtabaseHtml(html);

assert.ok(w, 'leu a página');
assert.equal(w.source, 'gtabase');
assert.equal(w.id, 'gtabase-2026-11-12');
assert.deepEqual(w.periodo, { inicio: '2026-11-12', fim: '2026-11-18' }, 'período da semana (12 a 18), não o do evento (até 2 de dezembro)');
assert.deepEqual(w.bonus.map((b) => b.multiplicador), ['4', '3', '2'], 'bônus do maior para o menor');
assert.ok(w.bonus[0].atividades.includes('Freemode Challenges'));
assert.ok(w.bonus[1].atividades.includes('Stunt Races'));
assert.ok(w.bonus[2].atividades.includes("Ron's Missions"), 'apóstrofo vem sem &#039;');
assert.equal(w.descontos.length, 10);
assert.ok(w.descontos.includes('Castigator (30%)'), 'formato que o embed do Reddit entende: Nome (30%)');
assert.deepEqual(w.veiculos, { podium: 'Everon', prizeRide: 'Powersurge' });
assert.deepEqual(w.desafios, ['Win two Stunt Races to get GTA$100,000']);
assert.equal(w.gunVan.length, 4);
assert.ok(w.gunVan.includes('Free: Baseball Bat & Knife'));
assert.equal(w.gtaPlus.items.length, 2, 'itens da Van de Armas marcados GTA+');
assert.ok(w.extras.some((e) => /Kortz/.test(e.titulo)) && w.extras.some((e) => /Salvage/.test(e.titulo)));
assert.ok(w.fullText.includes('Castigator -30% ($1,650,000 -> $1,155,000)'), 'o texto para a IA traz os preços');
assert.ok(!/Aegon|comment/i.test(JSON.stringify(w)), 'os comentários dos leitores ficam de fora');
assert.deepEqual(w.evento, { inicio: '2026-11-12', fim: '2026-12-02' }, 'o evento inteiro vai à parte do período da semana');
assert.deepEqual(w.recompensas, [], 'semana sem presentes anunciados');
console.log('ok leitor do HTML');

// ── evento de três semanas (Natal, página de 17/12/2026): "Weekly Challenges" no plural, presentes antes dele, "Other Bonuses" e itens com datas.
// Com o título exato no singular, a Yui parava ali e o semanal saía sem presentes, desafios e Van de Armas.
const htmlNatal = fs.readFileSync(new URL('./fixtures/gtabase-weekly-2026-12-17.html', import.meta.url), 'utf8');
const em = (dia) => new Date(`${dia}T15:00:00Z`);
const natal = parseGtabaseHtml(htmlNatal, { now: em('2026-12-17') });
{
  assert.deepEqual(natal.periodo, { inicio: '2026-12-17', fim: '2026-12-23' });
  assert.deepEqual(natal.evento, { inicio: '2026-12-17', fim: '2027-01-06' }, 'o evento atravessa o ano');
  assert.equal(natal.desafios.length, 3);
  assert.equal(natal.desafios[0], '17/12 a 22/12: Win five Adversary Modes to get GTA$200,000', 'o desafio de agora vem primeiro, com os dias');
  assert.equal(natal.desafios[2], '30/12 a 06/01: Complete 10 Pizza Deliveries to get GTA$200,000');
  assert.ok(natal.recompensas.length === 3 && /Free MonstroCiti/.test(natal.recompensas[0]) && /Log in to receive/.test(natal.recompensas[1]), 'os presentes');
  assert.deepEqual(natal.gunVan[1], 'Free: Candy Cane, Snowball Launcher & Firework Launcher');
  assert.equal(natal.gtaPlus.items.length, 1);
  const mult = Object.fromEntries(natal.bonus.map((b) => [b.multiplicador, b.atividades]));
  assert.deepEqual(Object.keys(mult).sort(), ['2', '3', '5']);
  assert.ok(mult['3'].includes('Entourage') && mult['3'].includes('Snowball Deathmatches'), 'o bônus escrito como texto entra no grupo dele');
  assert.deepEqual(mult['2'], ['Cocaine Sell Missions', 'Street Dealers (só GTA$)']);
  assert.ok(!natal.extras.some((e) => /Other Bonuses/.test(e.titulo)), 'e não aparece duas vezes');
  assert.deepEqual(natal.extras.map((e) => e.titulo), ['Kortz Center Heist Primary Targets', 'Salvage Yard Robberies', 'Premium Race & Trials', 'GUN VAN Primary Discounts']);
  for (const parte of ['Free MonstroCiti', 'Firework Rockets', 'Win five Adversary Modes', 'Snowball Launcher', 'Autarch', 'whole event runs until 2027-01-06', 'Tulip M-100 -30% ($894,800 -> $626,360)']) {
    assert.ok(natal.fullText.includes(parte), `a IA recebe: ${parte}`);
  }
  assert.ok(!/You can visit our news|Remove Ads/i.test(natal.fullText), 'o rodapé da página fica de fora');

  // semana seguinte, com a mesma página: o que passou sai
  const depois = parseGtabaseHtml(htmlNatal, { now: em('2026-12-24') });
  assert.deepEqual(depois.desafios.map((d) => d.slice(0, 13)), ['23/12 a 29/12', '30/12 a 06/01']);
  assert.ok(!depois.fullText.includes('Adversary Modes') && !depois.fullText.includes('Until Death') && depois.fullText.includes('Hare Oneself Think'));
  assert.equal(parseGtabaseHtml(htmlNatal, { now: new Date('2026-12-23T08:00:00Z') }).desafios.length, 3, 'na madrugada da troca o desafio do dia 22 ainda vale');
  assert.deepEqual(parseGtabaseHtml(htmlNatal, { now: em('2027-01-02') }).desafios, ['30/12 a 06/01: Complete 10 Pizza Deliveries to get GTA$200,000'], 'em janeiro as datas continuam no ano certo');

  // título que mude de novo: os desafios viram uma lista comum, sem sumir com o resto
  const outroTitulo = parseGtabaseHtml(htmlNatal.replace('>Weekly Challenges</span></h3>', '>Event Tasks</span></h3>'), { now: em('2026-12-17') });
  assert.ok(outroTitulo.extras.some((e) => e.titulo === 'Event Tasks' && e.itens.length === 3) && outroTitulo.gunVan.length === 3);

  const texto = JSON.stringify(buildWeeklyCombinedEmbeds(natal, null).map((p) => p.toJSON()));
  for (const parte of ['17/12/2026 — 23/12/2026 (o evento vai até 06/01/2027)', 'Vença cinco Adversary Modes para ganhar GTA$200,000', 'Candy Cane', 'Tulip M-100 — 30% de desconto', 'Snowball Deathmatches']) {
    assert.ok(texto.includes(parte), `a mensagem mostra: ${parte}`);
  }
  const pedido = buildWeeklyAnalysisPrompt(natal, null);
  assert.ok(pedido.includes('5x é 5x') && pedido.includes('não são lançamentos') && pedido.includes('Free MonstroCiti'), 'as regras e os presentes vão no pedido');
  console.log('ok evento de várias semanas');
}

// ── a virada do ano ("December 31 to January 6, 2027" virava 31/12/2027 e a página era recusada)
{
  const jan = new Date('2027-01-01T12:00:00Z');
  const virada = { inicio: '2026-12-31', fim: '2027-01-06' };
  assert.deepEqual(extractPeriod('December 31 to January 6 2027', jan), virada);
  assert.deepEqual(extractPeriod('December 31, 2026 to January 6', jan), virada);
  assert.deepEqual(extractPeriod('December 31 to January 6', jan), virada, 'sem ano: o mais perto de hoje');
  assert.deepEqual(extractPeriod('December 31 to January 6', em('2026-12-31')), virada);
  assert.deepEqual(extractPeriod('December 17 to December 22', jan), { inicio: '2026-12-17', fim: '2026-12-22' }, 'sem ano, lido em janeiro: é o dezembro que passou');
  assert.deepEqual(extractPeriod('January 7 to January 13', em('2026-12-31')), { inicio: '2027-01-07', fim: '2027-01-13' }, 'e em dezembro, o janeiro que vem');
  assert.deepEqual(extractPeriod('November 12 to November 18 2026', jan), { inicio: '2026-11-12', fim: '2026-11-18' }, 'período normal não muda');
  const pagina = htmlNatal.replace('from December 17 to December 23, 2026', 'from December 31 to January 6, 2027');
  const w31 = parseGtabaseHtml(pagina, { now: jan });
  assert.deepEqual(w31.periodo, virada, 'a página da semana do ano-novo');
  assert.equal(isCurrentPeriod(w31.periodo, jan), true, 'e ela é aceita');
  console.log('ok virada do ano');
}

// ── a cópia guardada por uma leitura mais velha é refeita na hora
assert.equal(natal.leitura, LEITURA_GTABASE);
assert.equal(leituraAntiga(natal), false);
assert.equal(leituraAntiga({ source: 'gtabase' }), true, 'guardada antes desta marca');
assert.equal(leituraAntiga({ source: 'reddit' }), false);
assert.equal(leituraAntiga(null), false);

// mesmo formato do Reddit: o /gta-semanal monta as páginas (resumo, bônus, descontos, Van de Armas)
const pages = buildWeeklyCombinedEmbeds(w, null).map((p) => p.toJSON());
assert.ok(pages.length >= 3, `várias páginas, não só uma (veio ${pages.length})`);
const todo = JSON.stringify(pages);
assert.ok(todo.includes('Everon') && todo.includes('Castigator'), 'pódio e descontos aparecem');
assert.ok(todo.includes('GTABase'), 'o rodapé cita a fonte');
console.log('ok páginas do /gta-semanal:', pages.length);

// o registro é um semanal válido para o banco
assert.equal(weeklyRepository.isValidWeekly(w), true);

// período
assert.equal(isCurrentPeriod(w.periodo, new Date('2026-11-12T12:00:00Z')), true);
assert.equal(isCurrentPeriod(w.periodo, new Date('2026-11-19T10:00:00Z')), true, '1 dia de folga');
assert.equal(isCurrentPeriod(w.periodo, new Date('2026-11-25T12:00:00Z')), false, 'semana velha');
assert.equal(isCurrentPeriod({ inicio: null, fim: null }, new Date()), true);

// página sem o conteúdo, vazia, ou lixo: devolve null, nunca lança
assert.equal(parseGtabaseHtml('<html><body><p>oi</p></body></html>'), null);
assert.equal(parseGtabaseHtml(''), null);
assert.equal(parseGtabaseHtml(null), null);

// busca: HTTP trocado
const original = gtabaseDeps.get;
let chamadas = 0;
gtabaseDeps.get = async (url) => { chamadas++; assert.equal(url, GTABASE_URL); return { data: html }; };
let got = await fetchGtabaseWeekly({ now: new Date('2026-11-13T10:00:00Z') });
assert.equal(got?.id, 'gtabase-2026-11-12');
assert.equal(chamadas, 1);
got = await fetchGtabaseWeekly({ now: new Date('2026-12-20T10:00:00Z') });
assert.equal(got, null, 'página velha demais não vale');
gtabaseDeps.get = async () => { throw new Error('ECONNRESET'); };
assert.equal(await fetchGtabaseWeekly(), null, 'erro de rede vira null');
gtabaseDeps.get = async () => ({ data: '<html>layout novo</html>' });
assert.equal(await fetchGtabaseWeekly({ now: new Date('2026-11-13T10:00:00Z') }), null, 'layout que mudou vira null');
gtabaseDeps.get = original;

// ── ciclo agendado: reserva do Reddit ──
{
  const os = await import('node:os');
  const path = await import('node:path');
  const { weeklyService, readCache, writeCache } = await import('../src/engines/gtao/systems/weekly/service.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-gtabase-'));
  const cacheFile = path.join(dir, 'cache.json');
  const published = [];
  const onNew = async (weekly) => { published.push(weekly.id); };
  const fetchLatest = async () => w;

  let r = await weeklyService.checkFallbackSource({ onNew, fetchLatest, cacheFile, weekKey: '2026-W46' });
  assert.deepEqual([r.status, r.id], ['published', 'gtabase-2026-11-12'], 'sem nada publicado na semana: publica');
  assert.deepEqual(published, ['gtabase-2026-11-12']);
  const c = readCache(cacheFile);
  assert.deepEqual([c.postId, c.weekKey, c.periodoInicio, c.periodoFim], ['gtabase-2026-11-12', '2026-W46', '2026-11-12', w.periodo.fim], 'grava o estado, com o fim do período');
  // na semana seguinte a fonte repete o evento com o fim esticado: não publica, só anota o fim novo, sem mexer na hora da publicação
  r = await weeklyService.checkFallbackSource({ onNew, fetchLatest: async () => ({ ...w, periodo: { ...w.periodo, fim: '2026-12-02' } }), cacheFile, weekKey: '2026-W47' });
  assert.equal(r.status, 'already-processed');
  assert.deepEqual([readCache(cacheFile).periodoFim, readCache(cacheFile).updatedAt, published.length], ['2026-12-02', c.updatedAt, 1]);

  r = await weeklyService.checkFallbackSource({ onNew, fetchLatest, cacheFile, weekKey: '2026-W46' });
  assert.equal(r.status, 'already-published-this-week', 'não repete na mesma semana');
  assert.equal(published.length, 1);

  // o Reddit já publicou esta semana (id diferente, mesmo início de período): a reserva NÃO publica de novo
  writeCache({ postId: 'abc123', weekKey: '2026-W45', periodoInicio: '2026-11-12' }, cacheFile);
  r = await weeklyService.checkFallbackSource({ onNew, fetchLatest, cacheFile, weekKey: '2026-W46' });
  assert.equal(r.status, 'already-published-this-week', 'mesmo período já publicado pelo Reddit');
  assert.equal(published.length, 1);

  // semana nova (período novo): publica
  writeCache({ postId: 'abc123', weekKey: '2026-W45', periodoInicio: '2026-11-05' }, cacheFile);
  r = await weeklyService.checkFallbackSource({ onNew, fetchLatest, cacheFile, weekKey: '2026-W46' });
  assert.equal(r.status, 'published');
  assert.equal(published.length, 2);

  // sem dado: none; falha ao publicar: não grava o cache e tenta de novo depois; erro inesperado: não lança
  writeCache({ postId: 'x', weekKey: '2026-W40', periodoInicio: null }, cacheFile);
  assert.equal((await weeklyService.checkFallbackSource({ onNew, fetchLatest: async () => null, cacheFile, weekKey: '2026-W46' })).status, 'none');
  r = await weeklyService.checkFallbackSource({ onNew: async () => { throw new Error('Discord fora'); }, fetchLatest, cacheFile, weekKey: '2026-W46' });
  assert.equal(r.status, 'publish-error');
  assert.equal(readCache(cacheFile).postId, 'x', 'falha ao publicar não marca como processado');
  r = await weeklyService.checkFallbackSource({ onNew, fetchLatest: async () => { throw new Error('boom'); }, cacheFile, weekKey: '2026-W46' });
  assert.equal(r.status, 'error');

  // a semana virou na quinta e 24 h depois nada saiu: uma DM ao dono por semana, com a causa; em dia, evento longo ou semana já publicada não avisa
  const { viradaDaSemana, semanalAtrasado, textoDoAtraso } = await import('../src/engines/gtao/systems/weekly/atraso.js');
  const t = (s) => Date.parse(s);
  assert.deepEqual(['2026-12-17T09:59:00Z', '2026-12-17T10:00:00Z', '2026-12-20T00:00:00Z', '2026-12-24T09:00:00Z'].map((s) => new Date(viradaDaSemana(t(s))).toISOString()),
    ['2026-12-10T10:00:00.000Z', '2026-12-17T10:00:00.000Z', '2026-12-17T10:00:00.000Z', '2026-12-17T10:00:00.000Z']);
  const passada = { updatedAt: '2026-12-10T12:00:00.000Z' };
  const sexta = t('2026-12-18T12:00:00Z');
  assert.deepEqual(semanalAtrasado({ agora: sexta, cache: passada, status: 'none' }), { semana: '2026-12-17', horas: 26 });
  assert.equal(semanalAtrasado({ agora: t('2026-12-18T09:00:00Z'), cache: passada, status: 'none' }), null, 'ainda dentro das 24 h');
  assert.equal(semanalAtrasado({ agora: sexta, cache: { updatedAt: '2026-12-17T00:55:00.000Z' }, status: 'error' }), null, 'saiu na noite de quarta: é a semana nova');
  assert.equal(semanalAtrasado({ agora: sexta, cache: passada, status: 'already-processed' }), null, 'evento de duas semanas: a fonte respondeu e o período ainda vale');
  assert.equal(semanalAtrasado({ agora: sexta, cache: passada, status: 'already-published-this-week' }), null);
  const longo = { updatedAt: '2026-12-17T12:00:00.000Z', periodoFim: '2027-01-06' };
  for (const dia of ['2026-12-25', '2027-01-01']) assert.equal(semanalAtrasado({ agora: t(`${dia}T12:00:00Z`), cache: longo, status: 'error' }), null, 'a fonte caiu no meio de um evento de três semanas');
  assert.equal(semanalAtrasado({ agora: t('2027-01-08T12:00:00Z'), cache: longo, status: 'error' }).semana, '2027-01-07', 'o evento acabou: volta a avisar');
  assert.ok(semanalAtrasado({ agora: sexta, cache: {}, status: 'error' }), 'cache vazio ou estragado também avisa');
  assert.ok(!/—/.test(['none', 'error', 'publish-error'].map(textoDoAtraso).join('')));
  const dms = [];
  const alerta = (...a) => { dms.push(a); };
  writeCache({ postId: 'x', weekKey: '2026-W50', periodoInicio: '2026-12-10' }, cacheFile);
  fs.writeFileSync(cacheFile, JSON.stringify({ ...readCache(cacheFile), updatedAt: passada.updatedAt }));
  assert.equal(weeklyService.avisarSeAtrasou({ status: 'none' }, { alert: alerta, cacheFile, agora: sexta }), true);
  assert.equal(weeklyService.avisarSeAtrasou({ status: 'error' }, { alert: alerta, cacheFile, agora: sexta + 3_600_000 }), false, 'uma vez por semana, mesmo depois de reiniciar');
  assert.equal(dms.length, 1);
  assert.match(dms[0][2], /GTABase ainda mostra a semana passada/);
  assert.equal(readCache(cacheFile).updatedAt, passada.updatedAt, 'a marca não mexe na hora da última publicação');
  assert.equal(weeklyService.avisarSeAtrasou({ status: 'none' }, { alert: alerta, cacheFile, agora: sexta + 7 * 86_400_000 }), true, 'na semana seguinte avisa de novo');
  assert.equal(weeklyService.avisarSeAtrasou({ status: 'none' }, { alert: () => { throw new Error('fora'); }, cacheFile, agora: sexta + 14 * 86_400_000 }), false, 'nunca derruba o ciclo');
  writeCache({ postId: 'x', weekKey: '2026-W40', periodoInicio: null }, cacheFile);

  // Reddit DEPOIS do GTABase: o post do mesmo período não gera segunda mensagem, só atualiza o estado
  const { samePeriod } = await import('../src/engines/gtao/systems/weekly/service.js');
  assert.equal(samePeriod('2026-11-12', '2026-11-12'), true);
  assert.equal(samePeriod('2026-11-12', '2026-11-13'), true, '1 dia de diferença ainda é o mesmo evento');
  assert.equal(samePeriod('2026-11-12', '2026-11-19'), false);
  assert.equal(samePeriod(null, '2026-11-12'), false);
  const selftext = ['**Weekly Bonuses and Discounts (November 12th to November 18th, 2026)**', '', '## 2X GTA$ & RP', '- Contact Missions', '', '## Discounts', '- Castigator - 30% off', '', '## Podium Vehicle', '- Everon'].join(String.fromCharCode(10));
  const redditPost = { id: 'r123', title: 'Weekly Bonuses and Discounts', selftext, url: 'https://reddit.com/x', createdUtc: 1 };
  const reddit = [];
  writeCache({ postId: 'gtabase-2026-11-12', weekKey: '2026-W46', periodoInicio: '2026-11-12' }, cacheFile);
  r = await weeklyService.checkForUpdates({ onNew: async (x) => { reddit.push(x.id); }, fetchLatest: async () => redditPost, cacheFile });
  assert.equal(r.status, 'already-published-this-week', 'o GTABase já publicou este período');
  assert.equal(reddit.length, 0, 'nenhuma segunda mensagem');
  assert.equal(readCache(cacheFile).postId, 'r123', 'marca o post como visto (não reprocessa a cada ciclo)');
  assert.equal(readCache(cacheFile).periodoInicio, '2026-11-12');

  // período NOVO do Reddit (semana seguinte) depois do GTABase: publica normal
  writeCache({ postId: 'gtabase-2026-11-05', weekKey: '2026-W45', periodoInicio: '2026-11-05' }, cacheFile);
  r = await weeklyService.checkForUpdates({ onNew: async (x) => { reddit.push(x.id); }, fetchLatest: async () => redditPost, cacheFile });
  assert.equal(r.status, 'published', 'período diferente do que o GTABase publicou: o Reddit publica');
  assert.deepEqual(reddit, ['r123']);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('ok reserva do ciclo agendado');
}

console.log('test-gtabase OK');
process.exit(0);
