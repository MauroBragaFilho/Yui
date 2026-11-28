// Fase F: avisos agrupados (YUI_AVISOS_AGRUPAR). Sem Discord: o envio é um dublê. npm run test:avisos-agrupar
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agrupar-'));
process.env.DATABASE_DIR = tmp;
process.env.YUI_AUDIT_FILE = path.join(tmp, 'audit.jsonl');

const { criarAgrupador, ehExcecao, intervaloMin } = await import('../src/core/avisos/agrupar.js');
const { createAlerter } = await import('../src/core/alerts.js');

let falhas = 0;
async function test(nome, fn) {
  try { await fn(); console.log(`ok - ${nome}`); } catch (err) { falhas += 1; console.error(`FALHOU - ${nome}\n`, err); }
}
const mudo = { info() {}, warn() {}, error() {} };
// 12:00 em São Paulo (UTC-3) = 15:00 UTC
const MEIO_DIA = Date.UTC(2026, 10, 28, 15, 0, 0);
const MEIA_NOITE = Date.UTC(2026, 10, 29, 3, 0, 0); // 00:00 em SP

await test('off (padrão): tudo sai na hora, nada é criado', async () => {
  const file = path.join(tmp, 'off.json');
  const env = { YUI_FUSO: 'America/Sao_Paulo' };
  const g = criarAgrupador({ env, file, now: () => MEIO_DIA, logger: mudo });
  assert.equal(g.receber({ chave: 'youtube', texto: 'vídeo novo' }).acao, 'enviar');
  const enviados = [];
  await g.passada({ enviar: async (t) => { enviados.push(t); return true; } });
  assert.equal(fs.existsSync(file), false);
  assert.equal(enviados.length, 0);
  // o alerter com agrupador e chave off envia como antes
  const dm = [];
  const a = createAlerter({ notify: async (_, t) => dm.push(t), ownerId: '1', env: { YUI_ALERTS: 'true' }, agrupador: g });
  assert.equal(await a.alert('youtube', 'Vídeo', 'x'), true);
  assert.equal(dm.length, 1);
});

await test('10 rotinas viram 1 resumo; falha sai na hora', async () => {
  const file = path.join(tmp, 'on.json');
  const env = { YUI_AVISOS_AGRUPAR: 'ativo', YUI_SILENCIO: '23-07', YUI_FUSO: 'America/Sao_Paulo', YUI_AVISOS_RESUMO_MIN: '60' };
  let t = MEIO_DIA;
  const g = criarAgrupador({ env, file, now: () => t, logger: mudo });
  const dm = [];
  let relogio = MEIO_DIA;
  const a = createAlerter({ notify: async (_, x) => dm.push(x), ownerId: '1', env: { ...env, YUI_ALERTS: 'true' }, agrupador: g, maxPerHour: 100, now: () => (relogio += 60_000) });
  for (let i = 0; i < 10; i += 1) assert.equal(await a.alert(i % 2 ? 'youtube' : 'twitch', `Vídeo ${i}`, `novo ${i}`, { cooldownMinutes: 0.5 }), 'adiado');
  assert.equal(dm.length, 0, 'nada saiu ainda');
  // falha / exceção sai na hora
  assert.equal(await a.alert('memory.backup.fail', 'Backup falhou', 'x'), true);
  assert.equal(await a.alert('weekly-publish', 'Erro', 'x', { level: 'error' }), true);
  assert.equal(dm.length, 2);
  assert.equal(ehExcecao('google-reautorizar'), true);
  assert.equal(ehExcecao('lembrete'), true);
  assert.equal(ehExcecao('boot'), false);
  // cedo demais: não sai
  const enviados = [];
  const enviar = async (x) => { enviados.push(x); return true; };
  assert.equal((await g.passada({ enviar })).motivo, 'cedo');
  t += 61 * 60_000;
  const r = await g.passada({ enviar });
  assert.equal(r.enviado, true);
  assert.equal(r.itens, 10);
  assert.equal(enviados.length, 1, 'uma mensagem só');
  assert.match(enviados[0], /Resumo das rotinas.*10/);
  assert.equal(g.status().guardados, 0);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).itens.length, 0);
});

await test('horário silencioso segura o resumo; envio que falhou não perde nada; sobrevive a reinício', async () => {
  const file = path.join(tmp, 'silencio.json');
  const env = { YUI_AVISOS_AGRUPAR: 'ativo', YUI_SILENCIO: '23-07', YUI_FUSO: 'America/Sao_Paulo' };
  let t = MEIA_NOITE;
  const g = criarAgrupador({ env, file, now: () => t, logger: mudo });
  assert.equal(g.receber({ chave: 'boot', texto: 'subiu' }).acao, 'agrupado');
  const enviados = [];
  assert.equal((await g.passada({ enviar: async (x) => { enviados.push(x); return true; }, forcar: true })).motivo, 'silencio');
  assert.equal(enviados.length, 0);
  t = MEIO_DIA + 86400000;
  assert.equal((await g.passada({ enviar: async () => false })).motivo, 'falhou');
  const g2 = criarAgrupador({ env, file, now: () => t, logger: mudo }); // "reinício"
  assert.equal(g2.status().guardados, 1);
  assert.equal((await g2.passada({ enviar: async (x) => { enviados.push(x); return true; } })).enviado, true);
  assert.equal(enviados.length, 1);
});

await test('resumo leva a pergunta dos conflitos (extras) e intervalo inválido volta ao padrão', async () => {
  const env = { YUI_AVISOS_AGRUPAR: 'ativo', YUI_SILENCIO: '0-0', YUI_FUSO: 'America/Sao_Paulo' };
  const g = criarAgrupador({ env, file: path.join(tmp, 'extras.json'), now: () => MEIO_DIA, logger: mudo, extras: () => 'Memória: conflito #1' });
  const enviados = [];
  await g.passada({ enviar: async (x) => { enviados.push(x); return true; }, forcar: true });
  assert.match(enviados[0], /conflito #1/);
  assert.equal(intervaloMin({ YUI_AVISOS_RESUMO_MIN: 'abc' }), 120);
  assert.equal(intervaloMin({ YUI_AVISOS_RESUMO_MIN: '30' }), 30);
});

fs.rmSync(tmp, { recursive: true, force: true });
if (falhas) { console.error(`${falhas} falha(s)`); process.exit(1); }
console.log('test-avisos-agrupar: tudo certo');
process.exit(0);
