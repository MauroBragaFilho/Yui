// Reentrada automática na call (YUI_VOZ_REENTRAR): dublês de conexão, servidor e canal; sem Discord, sem rede, sem espera de verdade.
// Prova: chave desligada = como hoje; queda de rede com gente volta (tentativa 1 e 2); sem gente não volta; 4014, canal sumido,
// sem permissão e movida não voltam; 3 falhas; saída manual e inatividade cancelam; uma sequência por servidor.
// Execução: node tests/test-voz-reentrar.js
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-vozreentrar-'));
Object.assign(process.env, { DATABASE_DIR: tmp, LOG_LEVEL: 'error', YUI_ALERTS: 'false', YUI_MEMORY_ENABLED: 'false' });
delete process.env.YUI_VOZ_REENTRAR;
process.chdir(tmp);

const { VoiceConnectionDisconnectReason: R } = await import('@discordjs/voice');
const { PermissionFlagsBits } = await import('discord.js');
const M = await import(pathToFileURL(path.join(repoRoot, 'src/handlers/voiceReentrada.js')).href);
const H = await import(pathToFileURL(path.join(repoRoot, 'src/handlers/voiceHandler.js')).href);

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok  ${name}`); } catch (err) { failed += 1; console.log(`  FALHA  ${name}\n      ${err.stack || err.message}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const GUILD = '900000000000001';
const CANAL = '900000000000002';
const humano = { id: '1', user: { bot: false } };
const robo = { id: '2', user: { bot: true } };

/** Servidor falso: canal com membros, estado de voz da Yui e permissões. */
function servidor({ membros = [humano, robo], canalExiste = true, eleNoCanal = CANAL, conectar = true } = {}) {
  const perms = { has: (p) => (p === PermissionFlagsBits.Connect ? conectar : true) };
  const canal = { id: CANAL, members: new Map(membros.map((m, i) => [String(i), m])), permissionsFor: () => perms };
  return {
    id: GUILD,
    channels: { cache: { get: (id) => (canalExiste && id === CANAL ? canal : undefined) } },
    members: { me: { voice: { channelId: eleNoCanal } } },
    _canal: canal,
  };
}
const redeCaiu = { reason: R.WebSocketClose, closeCode: 1006 };

await test('a chave só liga com "ativo" (lida a cada uso)', () => {
  assert.equal(M.modoReentrar({}), 'off');
  assert.equal(M.modoReentrar({ YUI_VOZ_REENTRAR: 'off' }), 'off');
  assert.equal(M.modoReentrar({ YUI_VOZ_REENTRAR: 'sim' }), 'off');
  assert.equal(M.modoReentrar({ YUI_VOZ_REENTRAR: ' Ativo ' }), 'ativo');
});

await test('queda de rede com permissão, canal e a Yui ainda no canal: pode voltar', () => {
  for (const estado of [redeCaiu, { reason: R.AdapterUnavailable }, { reason: R.EndpointRemoved }]) {
    assert.equal(M.julgarQueda({ estado, guild: servidor(), canalId: CANAL }).voltar, true);
  }
});

await test('4014, saída manual, canal apagado, sem permissão, movida/tirada e falta de dados: não volta', () => {
  const nao = (args) => assert.equal(M.julgarQueda({ canalId: CANAL, ...args }).voltar, false);
  nao({ estado: { reason: R.WebSocketClose, closeCode: 4014 }, guild: servidor() });
  nao({ estado: { reason: R.WebSocketClose }, guild: servidor(), ultimaQuedaDoGateway: Date.now() });
  nao({ estado: { reason: R.WebSocketClose }, guild: servidor() });
  nao({ estado: { reason: R.Manual }, guild: servidor() });
  nao({ estado: { reason: 99 }, guild: servidor() });
  nao({ estado: redeCaiu, guild: servidor({ canalExiste: false }) });
  nao({ estado: redeCaiu, guild: servidor({ conectar: false }) });
  nao({ estado: redeCaiu, guild: servidor({ eleNoCanal: null }) });
  nao({ estado: redeCaiu, guild: servidor({ eleNoCanal: '777' }) });
  nao({ estado: redeCaiu, guild: null });
  nao({ estado: undefined, guild: servidor() });
});

const AGORA = 1_000_000_000;
const q4014 = { reason: R.WebSocketClose, closeCode: 4014 };
await test('4014 com problema do gateway há 10 s: volta, mesmo com a Yui sem canal no cache', () => {
  const j = M.julgarQueda({ estado: q4014, guild: servidor({ eleNoCanal: null }), canalId: CANAL, ultimaQuedaDoGateway: AGORA - 10000, agora: AGORA });
  assert.equal(j.voltar, true);
});
await test('4014 com problema do gateway há 120 s ou sem problema registrado: não volta', () => {
  assert.equal(M.julgarQueda({ estado: q4014, guild: servidor(), canalId: CANAL, ultimaQuedaDoGateway: AGORA - 120000, agora: AGORA }).voltar, false);
  assert.equal(M.julgarQueda({ estado: q4014, guild: servidor(), canalId: CANAL, agora: AGORA }).voltar, false);
});
await test('4014 com problema recente, mas canal apagado ou sem permissão: não volta', () => {
  const base = { estado: q4014, canalId: CANAL, ultimaQuedaDoGateway: AGORA - 1000, agora: AGORA };
  assert.equal(M.julgarQueda({ ...base, guild: servidor({ canalExiste: false, eleNoCanal: null }) }).voltar, false);
  assert.equal(M.julgarQueda({ ...base, guild: servidor({ conectar: false, eleNoCanal: null }) }).voltar, false);
});
await test('os eventos de shard do client registram só a hora', () => {
  const ouvintes = {};
  const client = { on: (ev, fn) => { ouvintes[ev] = fn; } };
  M.observarGateway(client); M.observarGateway(client);
  assert.deepEqual(Object.keys(ouvintes).sort(), [...M.EVENTOS_GATEWAY].sort());
  assert.equal(M.horaDoUltimoProblemaGateway(), 0);
  ouvintes.shardDisconnect({ code: 1006 }, 0);
  assert.ok(Date.now() - M.horaDoUltimoProblemaGateway() < 1000);
});

await test('humanoNoCanal ignora bots', () => {
  assert.equal(M.humanoNoCanal(servidor(), CANAL), humano);
  assert.equal(M.humanoNoCanal(servidor({ membros: [robo] }), CANAL), null);
  assert.equal(M.humanoNoCanal(servidor({ canalExiste: false }), CANAL), null);
});

const logs = [];
const lg = { info: (m) => logs.push(m), warn: (m) => logs.push(m) };
const novo = (esperas = [1, 1, 1]) => M.criarReentrada({ logger: lg, esperas });

await test('as esperas padrão crescem: 2 s, 5 s, 10 s', () => {
  assert.deepEqual(M.ESPERAS_PADRAO_MS, [2000, 5000, 10000]);
});

await test('volta na 1ª tentativa', async () => {
  const r = novo(); let n = 0;
  assert.equal(await r.rodar(GUILD, { temGente: () => true, entrar: async () => { n += 1; return true; } }), 'voltou');
  assert.equal(n, 1);
});

await test('volta na 2ª tentativa depois de uma falha', async () => {
  const r = novo(); let n = 0;
  assert.equal(await r.rodar(GUILD, { temGente: () => true, entrar: async () => { n += 1; return n === 2; } }), 'voltou');
  assert.equal(n, 2);
});

await test('sem gente na call: não tenta', async () => {
  const r = novo(); let n = 0;
  assert.equal(await r.rodar(GUILD, { temGente: () => false, entrar: async () => { n += 1; return true; } }), 'sem-gente');
  assert.equal(n, 0);
});

await test('a call esvazia no meio: para de tentar', async () => {
  const r = novo(); let n = 0; let gente = true;
  assert.equal(await r.rodar(GUILD, { temGente: () => gente, entrar: async () => { n += 1; gente = false; return false; } }), 'sem-gente');
  assert.equal(n, 1);
});

await test('3 falhas: para (nunca em laço) e libera o servidor', async () => {
  const r = novo(); let n = 0;
  assert.equal(await r.rodar(GUILD, { temGente: () => true, entrar: async () => { n += 1; return false; } }), 'falhou');
  assert.equal(n, 3);
  assert.equal(r.pendente(GUILD), null);
  assert.equal(await r.rodar(GUILD, { temGente: () => true, entrar: async () => true }), 'voltou');
});

await test('entrar() que lança conta como falha, sem escapar', async () => {
  const r = novo();
  assert.equal(await r.rodar(GUILD, { temGente: () => true, entrar: async () => { throw new Error('x'); } }), 'falhou');
});

await test('uma sequência por servidor: a segunda é ignorada; outro servidor segue livre', async () => {
  const r = novo([30, 30, 30]); let n = 0;
  const a = r.rodar(GUILD, { canalId: CANAL, temGente: () => true, entrar: async () => { n += 1; return true; } });
  assert.ok(r.pendente(GUILD));
  assert.equal(await r.rodar(GUILD, { temGente: () => true, entrar: async () => { n += 100; return true; } }), 'ja-em-andamento');
  assert.equal(await r.rodar('outro', { temGente: () => true, entrar: async () => true }), 'voltou');
  assert.equal(await a, 'voltou');
  assert.equal(n, 1);
});

await test('cancelar durante a espera: nenhuma tentativa e volta na hora', async () => {
  const r = novo([60000, 60000, 60000]); let n = 0;
  const p = r.rodar(GUILD, { temGente: () => true, entrar: async () => { n += 1; return true; } });
  const t0 = Date.now();
  assert.equal(r.cancelar(GUILD, 'teste'), true);
  assert.equal(await p, 'cancelada');
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(n, 0);
  assert.equal(r.cancelar(GUILD), false);
});

await test('cancelar no meio de uma tentativa que dá certo: resultado "cancelada"', async () => {
  const r = novo(); let solta;
  const p = r.rodar(GUILD, { temGente: () => true, entrar: () => new Promise((res) => { solta = res; }) });
  while (!solta) await sleep(2);
  r.cancelar(GUILD);
  solta(true);
  assert.equal(await p, 'cancelada');
});

await test('os registros levam só o id do servidor', () => {
  assert.ok(logs.length > 0);
  assert.ok(logs.every((l) => !/usuário|user|conteúdo/i.test(l)));
  assert.ok(logs.some((l) => l.includes(GUILD)));
});

// ── Ligação no voiceHandler (a saída manual e a inatividade cancelam) ──
const ctl = H.__reentradaParaTeste;

await test('"sai" manual cancela a reentrada pendente e responde a saída', async () => {
  const antes = ctl.esperas;
  assert.ok(Array.isArray(antes));
  const p = ctl.rodar(GUILD, { canalId: CANAL, temGente: () => true, entrar: async () => true });
  // a espera real é de 2 s: o cancelamento tem que acordá-la antes
  const respostas = [];
  const t0 = Date.now();
  assert.equal(await H.leaveVoiceCall(GUILD, null, async (m) => { respostas.push(m); }), true);
  assert.equal(await p, 'cancelada');
  assert.ok(Date.now() - t0 < 1500);
  assert.deepEqual(respostas, ['👋 Saí do canal de voz.']);
  assert.equal(ctl.pendente(GUILD), null);
});

await test('inatividade (todos saíram) cancela a reentrada pendente; com gente, não', async () => {
  const p = ctl.rodar(GUILD, { canalId: CANAL, temGente: () => true, entrar: async () => true });
  const comGente = { guild: servidor() };
  await H.handleVoiceStateUpdate(comGente, {});
  assert.ok(ctl.pendente(GUILD), 'com gente a reentrada continua');
  const vazio = { guild: servidor({ membros: [robo] }) };
  await H.handleVoiceStateUpdate(vazio, {});
  assert.equal(await p, 'cancelada');
  assert.equal(ctl.pendente(GUILD), null);
});

await test('sair sem sessão e sem reentrada continua dizendo que não está em call', async () => {
  const respostas = [];
  assert.equal(await H.leaveVoiceCall('999', null, async (m) => { respostas.push(m); }), false);
  assert.match(respostas[0], /Não estou em nenhum canal de voz/);
});

await test('fiação no voiceHandler: chave, julgamento, textos e mensagem sem menção', () => {
  const src = fs.readFileSync(path.join(repoRoot, 'src/handlers/voiceHandler.js'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(src, /modoReentrar\(\) === 'ativo'/);
  assert.match(src, /julgarQueda\(/);
  assert.match(src, /observarGateway\(member\.client\)/);
  assert.match(src, /ultimaQuedaDoGateway: horaDoUltimoProblemaGateway\(\)/);
  const mod = fs.readFileSync(path.join(repoRoot, 'src/handlers/voiceReentrada.js'), 'utf8');
  for (const ev of ['shardDisconnect', 'shardReconnecting', 'shardResume', 'shardError', 'invalidated']) assert.ok(mod.includes(`'${ev}'`), ev);
  assert.match(src, /Caí da call e voltei\./);
  assert.match(src, /tentei voltar 3 vezes/);
  assert.match(src, /allowedMentions: \{ parse: \[\] \}/);
  assert.match(src, /Fui removida do canal de voz\./, 'a mensagem de hoje continua');
  // o caminho de entrada é o mesmo de sempre, não uma cópia
  const i = src.indexOf('async function reentrarNaCall');
  assert.ok(src.slice(i, i + 900).includes('joinVoiceCall(membro'));
});

console.log(`\n${passed} testes OK${failed ? `, ${failed} FALHARAM` : ''}`);
process.exit(failed ? 1 : 0);
