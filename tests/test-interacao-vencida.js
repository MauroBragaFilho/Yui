// Interação vencida (10062/40060) em qualquer caminho: aviso com contagem, um recado por canal, nunca "Erro grave".
// Execução: npm run test:interacaovencida
import assert from 'assert';
import os from 'os';
import path from 'path';
import fs from 'fs';

process.env.YUI_AUDIT_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'yui-iv-')), 'audit.jsonl');
const m = await import('../src/discord/interacaoVencida.js');
const { isExpiredInteractionError } = await import('../src/core/alerts.js');

let passed = 0;
const test = async (name, fn) => { m.zerarInteracoesVencidas(); await fn(); passed++; console.log(`  ✔ ${name}`); };

class DiscordAPIError extends Error { constructor(msg, code) { super(msg); this.name = 'DiscordAPIError'; this.code = code; } }
const inter = (extra = {}) => { const sent = []; return { sent, commandName: 'baixar_video', user: { id: 'u1', send: async (x) => { sent.push(['dm', x]); } }, guildId: 'g1', channelId: 'c1', channel: { id: 'c1', send: async (x) => { sent.push(['canal', x]); } }, createdTimestamp: 1000, ...extra }; };

await test('10062 e 40060 são interação vencida; outros erros não', () => {
  assert.equal(isExpiredInteractionError(new DiscordAPIError('Unknown interaction', 10062)), true);
  assert.equal(isExpiredInteractionError(new DiscordAPIError('already acknowledged', 40060)), true);
  assert.equal(isExpiredInteractionError(new DiscordAPIError('Missing Access', 50001)), false);
  assert.equal(isExpiredInteractionError(new Error('x')), false);
});

await test('protegerInteracao: engole 10062, conta e manda um recado no canal', async () => {
  const i = inter();
  const r = await m.protegerInteracao(i, async () => { throw new DiscordAPIError('Unknown interaction', 10062); }, { agora: () => 5000 });
  assert.equal(r, null);
  assert.equal(i.sent.length, 1);
  assert.equal(i.sent[0][0], 'canal');
  assert.ok(i.sent[0][1].content.includes(m.TEXTO_VENCIDA_GERAL));
  assert.deepEqual(i.sent[0][1].allowedMentions, { users: ['u1'] });
  assert.equal(Object.values(m.resumoInteracoesVencidas().porDia)[0], 1);
});

await test('protegerInteracao: outros erros continuam subindo, sem recado nem contagem', async () => {
  const i = inter();
  await assert.rejects(() => m.protegerInteracao(i, async () => { throw new Error('bug'); }), /bug/);
  assert.equal(i.sent.length, 0);
  assert.deepEqual(m.resumoInteracoesVencidas().porDia, {});
});

await test('protegerInteracao: devolve o resultado quando não há erro', async () => {
  assert.equal(await m.protegerInteracao(inter(), async () => 42), 42);
});

await test('só um recado por canal a cada 5 min, mas todas são contadas', async () => {
  const i = inter();
  const f = async (t) => m.protegerInteracao(i, async () => { throw new DiscordAPIError('Unknown interaction', 10062); }, { agora: () => t });
  await f(10_000); await f(20_000); await f(30_000);
  assert.equal(i.sent.length, 1);
  assert.equal(Object.values(m.resumoInteracoesVencidas().porDia)[0], 3);
  await f(10_000 + m.INTERVALO_RECADO_MS + 1);
  assert.equal(i.sent.length, 2);
});

await test('canais diferentes recebem cada um o seu recado', async () => {
  const a = inter(); const b = inter({ channelId: 'c2' });
  for (const i of [a, b]) await m.protegerInteracao(i, async () => { throw new DiscordAPIError('Unknown interaction', 10062); }, { agora: () => 1 });
  assert.equal(a.sent.length + b.sent.length, 2);
});

await test('DM: recado vai pela própria DM; sem canal nem usuário não manda nada', async () => {
  const sent = [];
  const dm = { sent, user: { id: 'u9' }, channelId: 'd1', channel: { send: async (x) => { sent.push(x); } } };
  await m.recadoDeVencida(dm);
  assert.deepEqual(sent, [{ content: m.TEXTO_VENCIDA_GERAL, allowedMentions: { parse: [] } }]);
  assert.equal(await m.recadoDeVencida({}), null);
});

await test('recado que falha não lança', async () => {
  const i = inter({ channel: { id: 'c1', send: async () => { throw new Error('sem permissão'); } } });
  assert.equal(await m.recadoDeVencida(i), null);
});

await test('contagem por hora e por dia (UTC), com o atraso no log', () => {
  const t = Date.UTC(2026, 10, 30, 3, 10);
  assert.deepEqual(m.contarInteracaoVencida(t), { hora: 1, dia: 1 });
  assert.deepEqual(m.contarInteracaoVencida(t + 60_000), { hora: 2, dia: 2 });
  assert.deepEqual(m.contarInteracaoVencida(t + 3_600_000), { hora: 1, dia: 3 });
});

await test('fonte: execute do interactionCreate passa por protegerInteracao; o cérebro também ignora 10062', () => {
  const ic = fs.readFileSync(new URL('../src/events/interactionCreate.js', import.meta.url), 'utf8');
  assert.match(ic, /protegerInteracao\(interaction, \(\) => evento\.tratar\(interaction, client\)\)/);
  const ce = fs.readFileSync(new URL('../src/cerebro.js', import.meta.url), 'utf8');
  assert.equal((ce.match(/isExpiredInteractionError\(/g) || []).length, 2);
});

console.log(`\n${passed} testes ok`);
