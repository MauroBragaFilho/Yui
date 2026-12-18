// AVISOS NA HORA CERTA + AGRUPADOS, JUNTOS (Fase 3 parte 3A e Fase F): o alerter de verdade (src/core/alerts.js) com o filtro `ligar` (fila.js) e o agrupador
// (agrupar.js) ligados ao mesmo tempo, horário silencioso 23-07 no fuso de Cuiabá. Arquivos temporários, relógio falso, envio gravado; sem rede, sem Discord.
//  9.  cada classe de aviso no meio da noite: o que sai na hora (crítico, hora marcada), o que o filtro guarda, o que vai para o resumo agrupado, e os contadores;
//  10. às 07:00 o resumo agrupado, a fila do filtro e o resumo da manhã saem sem se duplicar, com chaves de envio que não colidem.
// Execução: npm run test:avisos-integracao   (node tests/test-avisos-integracao.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { useIsolatedDatabaseDir, assertNotRealDatabaseDir } from './helpers/isolatedDatabaseDir.js';

const isolated = useIsolatedDatabaseDir('yui-avisos-integracao-');
const tmp = isolated.dir;
Object.assign(process.env, { DATABASE_DIR: tmp, YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), LOG_LEVEL: 'error' });
for (const k of ['YUI_AVISOS_FILTRO', 'YUI_AVISOS_AGRUPAR', 'YUI_AVISOS_POR_DIA', 'YUI_SILENCIO', 'YUI_ALERTS']) delete process.env[k];

const { config } = await import('../src/config/index.js');
assertNotRealDatabaseDir(path.resolve(config.database.dir));
const F = await import('../src/core/avisos/fila.js');
const { criarAgrupador } = await import('../src/core/avisos/agrupar.js');
const { createAlerter } = await import('../src/core/alerts.js');

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (err) { failures.push(name); console.log(`  FALHA ${name}\n       ${String(err?.stack ?? err).slice(0, 700)}`); }
}
const FUSO = 'America/Cuiaba'; // UTC-4
const em = (iso) => Date.parse(`${iso}-04:00`);
const MIN = 60_000;
const mudo = { info() {}, warn() {}, error() {} };
const DONO = '111111111111111111';
let n = 0;

/** Alerter + filtro + agrupador de verdade, tudo no mesmo relógio e na mesma pasta temporária (um conjunto de arquivos por cenário). */
function montar({ inicio = '2026-11-26T23:30:00', extra = {}, maxPerHour = 10 } = {}) {
  n += 1;
  const env = { YUI_AVISOS_FILTRO: 'ligar', YUI_AVISOS_AGRUPAR: 'ativo', YUI_SILENCIO: '23-07', YUI_FUSO: FUSO, YUI_ALERTS: 'true', ...extra };
  const relogio = { t: em(inicio) };
  const arquivoFila = path.join(tmp, `fila-${n}.json`);
  const arquivoAgrupados = path.join(tmp, `agrupados-${n}.json`);
  const filtro = F.criarFiltroDeAvisos({ env, file: arquivoFila, now: () => relogio.t, logger: mudo });
  const agrupador = criarAgrupador({ env, file: arquivoAgrupados, now: () => relogio.t, logger: mudo });
  const diretos = []; // o que o alerter mandou na hora (notify)
  const alerter = createAlerter({ ownerId: DONO, env, now: () => relogio.t, filtro, agrupador, maxPerHour, notify: async (_id, texto) => { diretos.push(texto); } });
  const saidas = []; // o que saiu pelo envio real da descarga, do resumo agrupado e do resumo da manhã
  const enviarFiltro = async (texto, o) => { saidas.push({ via: 'filtro', texto, idem: o?.idem }); return true; };
  const enviarAgrupado = async (texto) => { saidas.push({ via: 'agrupado', texto }); return true; };
  const lerJson = (f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null);
  return {
    env, relogio, filtro, agrupador, alerter, diretos, saidas, enviarFiltro, enviarAgrupado, arquivoFila, arquivoAgrupados,
    fila: () => lerJson(arquivoFila), agrupados: () => lerJson(arquivoAgrupados),
    alert: (chave, titulo, detalhe = '', o = {}) => alerter.alert(chave, titulo, detalhe, { cooldownMinutes: 1, ...o }),
  };
}

await test('9. no meio da noite: crítico e lembrete saem na hora; ai-down fica na fila do filtro; boot e youtube vão para o resumo agrupado; contadores intactos', async () => {
  const m = montar({ maxPerHour: 3 });
  assert.equal(await m.alert('boot', 'Estou no ar', 'A Yui iniciou.', { level: 'info' }), 'adiado');
  assert.equal(await m.alert('youtube', 'Vídeo novo', 'Canal X publicou.', { level: 'info' }), 'adiado');
  assert.equal(await m.alert('ai-down', 'A IA não respondeu', 'provedor fora', { level: 'error' }), 'adiado');
  assert.equal(await m.alert('lock-key', 'Chave errada', 'tentativa de login'), true);
  assert.equal(await m.alert('lembrete', 'Lembrete', 'beber água'), true);
  // o que saiu na hora: só o crítico e o lembrete (hora marcada)
  assert.equal(m.diretos.length, 2);
  assert.match(m.diretos[0], /Chave errada/);
  assert.match(m.diretos[1], /beber água/);
  // o resumo agrupado guardou só a rotina (boot e youtube); a fila do filtro só o importante
  const g = m.agrupados();
  assert.deepEqual(g.itens.map((i) => i.chave), ['boot', 'youtube']);
  const f = m.fila();
  assert.equal(f.itens.length, 1);
  assert.equal(f.itens[0].chave, 'ai-down');
  assert.equal(f.itens[0].motivo, 'silencio');
  assert.equal(f.itens[0].classe, 'importante');
  assert.ok(!JSON.stringify(f).includes('Estou no ar') && !JSON.stringify(f).includes('Vídeo novo'), 'a rotina não entra na fila do filtro');
  assert.ok(!JSON.stringify(g).includes('A IA não respondeu'), 'o importante não entra no resumo agrupado');
  // contadores: o teto do dia do filtro não gastou nada com o que ficou guardado
  assert.equal(f.uso.total, 0);
  // o teto por hora do alerter (3) não vale para o crítico de chave fixa: estes são o 3º e o 4º envio de verdade na hora, e saem
  assert.equal(await m.alert('lock-login', 'Login errado', 'x'), true);
  assert.equal(await m.alert('lock-confirmacao', 'Confirmação errada', 'x'), true, 'o crítico não para no teto por hora');
  assert.equal(m.diretos.length, 4);
  // e vale para o resto: o adiado devolveu a vaga e o crítico não gastou nenhuma, então cabem mais dois lembretes (3 na hora), e só então o teto segura
  for (const esperado of [true, true, false]) {
    m.relogio.t += 2 * MIN;
    assert.equal(await m.alert('lembrete', 'Lembrete', 'beber água'), esperado, 'o teto por hora conta só os avisos comuns');
  }
  assert.equal(m.diretos.length, 6);
  assert.equal(m.filtro.status().guardados, 1);
  assert.equal(m.agrupador.status().guardados, 2);
});

await test('10. às 07:00: resumo agrupado, fila do filtro e resumo da manhã saem sem duplicar nada e sem colidir chaves de envio', async () => {
  const m = montar({ inicio: '2026-11-26T20:00:00', extra: { YUI_AVISOS_POR_DIA: '1' } });
  // de dia, com teto 1: o 1º importante gasta o teto, o 2º ainda sai (acima do teto, 1x por assunto), o 3º do mesmo assunto fica guardado para o resumo da manhã
  assert.equal(await m.alert('ai-down', 'IA fora', 'A: primeiro'), true);
  m.relogio.t += 2 * MIN;
  assert.equal(await m.alert('ai-down', 'IA fora', 'B: segundo'), true);
  m.relogio.t += 2 * MIN;
  assert.equal(await m.alert('ai-down', 'IA fora', 'C: terceiro'), 'adiado');
  assert.equal(m.fila().itens.find((i) => /C: terceiro/.test(i.texto)).motivo, 'teto');
  assert.equal(m.diretos.length, 2);
  // de noite: rotina (inclusive o importante que não é "exceção", como evento:disco) vai para o agrupado; o importante que é exceção (reautorizar) vai para a fila (silêncio)
  m.relogio.t = em('2026-11-26T23:30:00');
  assert.equal(await m.alert('boot', 'Estou no ar', 'Iniciou.', { level: 'info' }), 'adiado');
  assert.equal(await m.alert('twitch', 'Live no ar', 'Canal Y.', { level: 'info' }), 'adiado');
  assert.equal(await m.alert('evento:disco', 'Disco cheio', 'D: 95%', { level: 'warn' }), 'adiado');
  assert.equal(await m.alert('google-reautorizar', 'Google pede login', 'autorização expirou', { level: 'warn' }), 'adiado');
  assert.deepEqual(m.fila().itens.map((i) => i.chave).sort(), ['ai-down', 'google-reautorizar']);
  assert.deepEqual(m.agrupados().itens.map((i) => i.chave), ['boot', 'twitch', 'evento:disco']);
  // o resumo da manhã (como o lembretes.js faz): o filtro cuida dele e leva a seção "Avisos de ontem"
  const matinais = [];
  m.filtro.definirResumo(async (secao) => { matinais.push(secao); m.saidas.push({ via: 'matinal', texto: `Bom dia${secao}` }); return { ok: true, secaoConfirmada: true }; });
  m.relogio.t = em('2026-11-27T06:00:00');
  assert.equal(m.filtro.agendarResumo(), true);
  await m.agrupador.passada({ enviar: m.enviarAgrupado });
  await m.filtro.passada({ enviar: m.enviarFiltro });
  assert.equal(m.saidas.length, 0, 'nada sai antes das 07:00');
  m.relogio.t = em('2026-11-27T07:00:00');
  const rg = await m.agrupador.passada({ enviar: m.enviarAgrupado });
  const rf = await m.filtro.passada({ enviar: m.enviarFiltro });
  assert.equal(rg.enviado, true);
  assert.equal(rf.resumo, 'enviado');
  const por = (via) => m.saidas.filter((s) => s.via === via);
  assert.equal(por('agrupado').length, 1);
  assert.match(por('agrupado')[0].texto, /Resumo das rotinas\*\* \(3 aviso\(s\)\)/);
  assert.match(por('agrupado')[0].texto, /Estou no ar/);
  assert.match(por('agrupado')[0].texto, /Disco cheio/);
  assert.match(por('agrupado')[0].texto, /Live no ar/);
  // o resumo da manhã leva a seção "Avisos de ontem" com o que o teto segurou (e só isso)
  assert.equal(por('matinal').length, 1);
  assert.match(matinais[0], /\*\*Avisos de ontem\*\*/);
  assert.match(matinais[0], /C: terceiro/);
  assert.ok(!/Estou no ar|Disco cheio|Google pede/.test(matinais[0]));
  // a fila do filtro soltou o importante da noite, sozinho
  assert.equal(por('filtro').length, 1);
  assert.match(por('filtro')[0].texto, /Google pede login/);
  assert.ok(!/Estou no ar|Live no ar|Disco cheio|C: terceiro/.test(por('filtro')[0].texto));
  // nada duplicado: cada texto saiu em exatamente uma mensagem (somando as diretas do dia)
  const tudo = [...m.diretos, ...m.saidas.map((s) => s.texto)].join('\n=====\n');
  for (const marca of ['A: primeiro', 'B: segundo', 'C: terceiro', 'Estou no ar', 'Live no ar', 'Disco cheio', 'Google pede login']) {
    assert.equal(tudo.split(marca).length - 1, 1, `"${marca}" saiu uma vez só`);
  }
  // chaves de envio: só o filtro leva idem (avisos:<lote>:<tentativa>); o agrupado não tem; as do filtro são únicas
  const idems = m.saidas.map((s) => s.idem).filter(Boolean);
  assert.equal(new Set(idems).size, idems.length);
  assert.ok(idems.every((i) => /^avisos:lote-[0-9a-f]{16}:0$/.test(i)));
  assert.equal(por('agrupado')[0].idem, undefined);
  // e as duas filas ficaram vazias
  assert.deepEqual(m.filtro.status(), { guardados: 0, resumoPendente: false });
  assert.equal(m.agrupador.status().guardados, 0);
  // uma passada a mais não manda nada de novo
  m.relogio.t += 5 * MIN;
  await m.agrupador.passada({ enviar: m.enviarAgrupado, forcar: true });
  await m.filtro.passada({ enviar: m.enviarFiltro });
  assert.equal(m.saidas.length, 3);
  assert.equal(m.diretos.length, 2);
});

isolated.cleanup();
console.log(`\n${passed} ok, ${failures.length} falha(s)`);
if (failures.length) { for (const f of failures) console.log(`  - ${f}`); process.exit(1); }
process.exit(0);
