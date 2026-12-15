// Testes do "Yui está digitando..." no lugar da mensagem "Processando..." nas menções (DM, menção, resposta).
// Parte A: discord/digitando.js sozinho, com relógio falso (começa na hora, repete a cada 8 s, teto de 60 s, renovar, parar, erros).
// Parte B: a fila de verdade do llmHandler com IA falsa: menção não cria mensagem provisória, chama sendTyping, a resposta é um reply novo,
// o timer sai no fim (sucesso e erro); comando de barra continua com a mensagem provisória e sem sendTyping.
// SEM Discord real, SEM rede e SEM os bancos reais (pasta temporária; axios/fetch/DNS/sockets são dublês).
// Execução: npm run test:digitando   (node tests/test-digitando.js)
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import net from 'node:net';
import dns from 'node:dns';
import { Readable } from 'node:stream';

// ── Ambiente isolado ──────────────────────────────────────────────────────────────────────────
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-digitando-'));
Object.assign(process.env, {
  DATABASE_DIR: tmp,
  YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'),
  YUI_OWNER_ID: '111',
  YUI_MEMORY_ENABLED: 'true',
  YUI_ALERTS: 'false',
  YUI_GATEWAY_IN_CHAIN: 'false',
  YUI_SEARCH_BUDGET_FILE: path.join(tmp, 'search-budget.json'),
  LOG_LEVEL: 'error',
});
for (const k of ['GEMINI_API_KEY', 'GEMINI_API_KEYS', 'GROQ_API_KEY', 'GROQ_API_KEYS', 'HF_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN',
  'LM_STUDIO_API_KEY', 'AI_API_KEY', 'AI_BASE_URL', 'LOCAL_LLM_URL', 'BRAVE_API_KEY', 'TAVILY_API_KEY', 'YUI_REPLY_MAX_TOKENS', 'YUI_REPLY_MAX_PARTS',
  'YUI_CONTEXT_ENABLED', 'YUI_CONTEXT_SCOPE', 'YUI_VOICE_TOOLS', 'YUI_QUEUE_MAX', 'YUI_QUEUE_MAX_PER_USER']) delete process.env[k];
process.chdir(tmp);

const { default: axios } = await import('axios');
let postHook = null;
axios.post = async (url, body) => {
  const fake = postHook ? await postHook(String(url), body) : undefined;
  if (fake !== undefined) return fake;
  throw new Error('offline (teste)');
};
axios.get = async () => { throw new Error('offline (teste)'); };
globalThis.fetch = async (url) => { throw new Error(`fetch bloqueado no teste: ${String(url).slice(0, 40)}`); };
net.Socket.prototype.connect = function blocked() { throw new Error('rede bloqueada no teste'); };
dns.promises.lookup = async () => { const e = new Error('ENOTFOUND (teste)'); e.code = 'ENOTFOUND'; throw e; };
dns.lookup = (host, opts, cb) => { const e = new Error('ENOTFOUND (teste)'); e.code = 'ENOTFOUND'; (typeof opts === 'function' ? opts : cb)(e); };

// ── Mini-runner ───────────────────────────────────────────────────────────────────────────────
const say = (s) => process.stdout.write(`${s}\n`);
let passed = 0;
const failures = [];
const test = async (name, fn) => {
  try { await fn(); passed++; say(`  ok   ${name}`); } catch (err) { failures.push(name); say(`  FALHA ${name}\n        ${String(err?.stack ?? err).split('\n').slice(0, 6).join('\n        ')}`); }
};
const section = (t) => say(`\n${t}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (pred, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < ms && !pred()) await sleep(20); return pred(); };

const { comecarADigitar } = await import('../src/discord/digitando.js');

try {
  // ═══════════════════════════════════════════════════════════════════════════════════════════
  section('A. comecarADigitar com relógio falso');
  // ═══════════════════════════════════════════════════════════════════════════════════════════
  function relogio() {
    const r = { t: 0, timers: new Map(), seq: 0, cleared: 0 };
    r.setInterval = (fn, ms) => { const id = { n: ++r.seq, unref() { id.unrefed = true; return id; } }; r.timers.set(id, { fn, ms }); return id; };
    r.clearInterval = (id) => { if (r.timers.delete(id)) r.cleared += 1; };
    r.now = () => r.t;
    // avança o relógio em passos de `ms` disparando os timers vivos
    r.avancar = (total, passo = 8000) => { for (let i = 0; i < total / passo; i++) { r.t += passo; for (const { fn } of [...r.timers.values()]) fn(); } };
    return r;
  }
  const canalContando = (extra = {}) => { const c = { chamadas: 0, async sendTyping() { c.chamadas += 1; }, ...extra }; return c; };

  await test('chama sendTyping na hora e agenda o intervalo de 8 s com unref', () => {
    const r = relogio(); const c = canalContando();
    const d = comecarADigitar(c, { setInterval: r.setInterval, clearInterval: r.clearInterval, now: r.now });
    assert.equal(c.chamadas, 1);
    assert.equal(d.ativo, true);
    assert.equal([...r.timers.values()][0].ms, 8000);
    assert.equal([...r.timers.keys()][0].unrefed, true);
    d.parar();
  });
  await test('renova a cada 8 s', () => {
    const r = relogio(); const c = canalContando();
    const d = comecarADigitar(c, { setInterval: r.setInterval, clearInterval: r.clearInterval, now: r.now });
    r.avancar(24000);
    assert.equal(c.chamadas, 4, 'na hora + 3 repetições (8, 16 e 24 s)');
    d.parar();
  });
  await test('para sozinho no teto de 60 s, sem renovar()', () => {
    const r = relogio(); const c = canalContando();
    const d = comecarADigitar(c, { setInterval: r.setInterval, clearInterval: r.clearInterval, now: r.now });
    r.avancar(120000);
    assert.equal(d.ativo, false);
    assert.equal(r.timers.size, 0, 'o timer foi limpo');
    assert.equal(c.chamadas, 1 + 7, 'repetiu até 56 s; em 64 s o teto já tinha passado');
  });
  await test('renovar() estende o teto e religa se tinha parado pelo teto; depois de parar() nunca religa', () => {
    const r = relogio(); const c = canalContando();
    const d = comecarADigitar(c, { setInterval: r.setInterval, clearInterval: r.clearInterval, now: r.now });
    r.avancar(48000);
    d.renovar();
    r.avancar(48000); // 96 s no total, mas só 48 s desde a renovação
    assert.equal(d.ativo, true, 'ainda digitando: o teto recomeçou');
    r.avancar(32000); // passa do teto desde a renovação
    assert.equal(d.ativo, false);
    const antes = c.chamadas;
    d.renovar();
    assert.equal(d.ativo, true, 'religou depois de parar pelo teto');
    assert.equal(c.chamadas, antes + 1, 'e digitou na hora');
    d.parar();
    d.renovar();
    assert.equal(d.ativo, false, 'depois de parar() nunca mais');
    assert.equal(r.timers.size, 0);
  });
  await test('parar() limpa o timer e é idempotente', () => {
    const r = relogio(); const c = canalContando();
    const d = comecarADigitar(c, { setInterval: r.setInterval, clearInterval: r.clearInterval, now: r.now });
    d.parar(); d.parar(); d.parar();
    assert.equal(r.cleared, 1, 'limpou uma vez só');
    assert.equal(r.timers.size, 0);
    r.avancar(16000);
    assert.equal(c.chamadas, 1, 'nada depois de parar');
  });
  await test('erro síncrono, rejeição e canal sem sendTyping nunca lançam', async () => {
    const r = relogio();
    const ruim = { sendTyping() { throw new Error('boom'); } };
    const rejeita = { sendTyping: () => Promise.reject(new Error('rejeitado')) };
    const d1 = comecarADigitar(ruim, { setInterval: r.setInterval, clearInterval: r.clearInterval, now: r.now });
    const d2 = comecarADigitar(rejeita, { setInterval: r.setInterval, clearInterval: r.clearInterval, now: r.now });
    r.avancar(16000);
    await sleep(20); // a rejeição é engolida (sem unhandledRejection)
    d1.parar(); d2.parar();
    for (const canal of [null, undefined, {}, { sendTyping: 'x' }]) {
      const d = comecarADigitar(canal, { setInterval: r.setInterval, clearInterval: r.clearInterval, now: r.now });
      assert.equal(d.ativo, false);
      d.renovar(); d.parar();
    }
    assert.equal(r.timers.size, 0, 'canal sem sendTyping não cria timer');
  });

  // ═══════════════════════════════════════════════════════════════════════════════════════════
  section('B. A fila do llmHandler (IA falsa)');
  // ═══════════════════════════════════════════════════════════════════════════════════════════
  const { default: config } = await import('../src/config/index.js');
  config.saveHistory = false;
  const { logger } = await import('../src/utils/logger.js');
  for (const level of ['info', 'warn', 'error']) logger[level] = () => {};
  const llm = await import('../src/handlers/llmHandler.js');
  // Gateway único (fase 2): o texto sai pelo AI Manager (backend "gateway"). O dublê repassa o pedido ao axios.post falso do teste (o provedor local e, em ordem, os da nuvem).
  const aiManager = await import('../src/core/ai/manager.js');
  const { instalarGatewayFalsoViaAxios } = await import('./helpers/gatewayFalsoViaAxios.js');
  instalarGatewayFalsoViaAxios({ axios, urls: [config.localLlmUrl, config.hfApiUrl, config.groqApiUrl, config.geminiUrl], manager: aiManager });
  console.log = console.warn = console.error = () => {};
  const URL_LOCAL = config.localLlmUrl;

  const sseOf = (text) => Readable.from([Buffer.from(`data: ${JSON.stringify({ model: 'modelo-falso', choices: [{ delta: { content: text }, finish_reason: null }] })}\n\n` +
    `data: ${JSON.stringify({ model: 'modelo-falso', choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`, 'utf8')]);
  const responder = (text) => { postHook = async (url) => (url === URL_LOCAL ? { data: sseOf(text) } : undefined); };

  // Os timers de "digitando" (8 s) do processo: criados e limpos (o resto dos timers do projeto não usa 8000).
  const criados = new Set();
  const limpos = new Set();
  const realSet = globalThis.setInterval;
  const realClear = globalThis.clearInterval;
  globalThis.setInterval = (fn, ms, ...rest) => { const t = realSet(fn, ms, ...rest); if (ms === 8000) criados.add(t); return t; };
  globalThis.clearInterval = (t) => { if (criados.has(t)) limpos.add(t); return realClear(t); };
  const vazados = () => [...criados].filter((t) => !limpos.has(t)).length;

  let seq = 0;
  const nextId = () => String(700000000000000000n + BigInt(++seq));
  function fakeMention({ userId = '222', channelId = '555555555555555701', guildId = 'g-dig', withTyping = true } = {}) {
    const typing = { chamadas: 0 };
    const respostas = [];
    const edicoes = [];
    const sends = [];
    const msg = {
      id: nextId(), createdTimestamp: Date.now() - 50, content: '<@999> oi', channelId, guildId, guild: guildId ? { id: guildId, name: 'Servidor Teste' } : null,
      author: { id: userId, tag: `u${userId}#0001`, bot: false }, client: { user: { id: '999' } },
      mentions: { has: () => true, everyone: false, repliedUser: null },
      channel: { id: channelId, name: 'geral', send: async (p) => { sends.push(p); return { id: nextId() }; }, ...(withTyping ? { sendTyping: async () => { typing.chamadas += 1; } } : {}) },
      respostas, edicoes, sends, typing,
      async reply(p) { respostas.push(p); return reply; },
    };
    const reply = { id: nextId(), channel: msg.channel, async edit(p) { edicoes.push(p); return reply; }, async delete() { return undefined; } };
    return msg;
  }
  const temTexto = (lista, re) => lista.some((p) => re.test(String(p?.content ?? '')));
  const provisoria = (m) => temTexto([...m.respostas, ...m.edicoes, ...m.sends], /Processando/);

  await test('menção: nenhuma mensagem "Processando...", sendTyping chamado e a resposta é um reply NOVO (sem edição)', async () => {
    responder('Oi! Tudo bem por aqui.');
    const m = fakeMention();
    await llm.addToQueue('oi', m, 'mention', { allowSearch: false, disableTools: true, guildId: m.guildId, searchPrompt: 'oi' });
    assert.ok(await waitFor(() => temTexto(m.respostas, /Tudo bem por aqui/)), 'a resposta não chegou como reply');
    await sleep(200);
    assert.ok(m.typing.chamadas >= 1, 'sendTyping foi chamado');
    assert.equal(provisoria(m), false, 'nenhuma mensagem provisória');
    assert.equal(m.edicoes.length, 0, 'nada foi editado');
    assert.equal(m.respostas.length, 1, 'uma resposta só');
    assert.equal(vazados(), 0, 'o timer do digitando foi limpo no fim');
    await sleep(1300); // a fila só libera o próximo item 1 s depois
  });
  await test('menção em canal sem sendTyping: responde normalmente (nada lança)', async () => {
    responder('Resposta sem indicador.');
    const m = fakeMention({ withTyping: false });
    await llm.addToQueue('oi', m, 'mention', { allowSearch: false, disableTools: true, guildId: m.guildId, searchPrompt: 'oi' });
    assert.ok(await waitFor(() => temTexto(m.respostas, /Resposta sem indicador/)));
    assert.equal(provisoria(m), false);
    await sleep(1300);
  });
  await test('menção com erro da IA: a mensagem de erro vem como reply novo e o timer também é limpo', async () => {
    postHook = null; // todos os provedores falham (offline)
    const m = fakeMention({ channelId: '555555555555555702' });
    await llm.addToQueue('vai falhar', m, 'mention', { allowSearch: false, disableTools: true, guildId: m.guildId, searchPrompt: 'vai falhar' });
    assert.ok(await waitFor(() => m.respostas.length >= 1, 40000), 'nenhuma resposta (nem a de erro)');
    await sleep(300);
    assert.equal(provisoria(m), false);
    assert.equal(m.edicoes.length, 0);
    assert.ok(m.typing.chamadas >= 1);
    assert.equal(vazados(), 0, 'timer limpo mesmo com erro');
    await sleep(1300);
  });
  await test('o "digitando" para assim que a resposta é entregue (nada de sendTyping depois dela)', async () => {
    responder('Resposta rápida.');
    const m = fakeMention({ channelId: '555555555555555703' });
    await llm.addToQueue('oi', m, 'mention', { allowSearch: false, disableTools: true, guildId: m.guildId, searchPrompt: 'oi' });
    assert.ok(await waitFor(() => temTexto(m.respostas, /Resposta rápida/)));
    const n = m.typing.chamadas;
    await sleep(400);
    assert.equal(m.typing.chamadas, n);
    await sleep(1300);
  });
  await test('comando de barra continua igual: mensagem provisória por editReply, resposta editada e SEM sendTyping', async () => {
    responder('Resposta do comando.');
    const typing = { chamadas: 0 };
    const replies = [];
    const channelId = '555555555555555704';
    const i = {
      id: nextId(), user: { id: '222', tag: 'u222#0001' }, channelId, guildId: 'g-dig', guild: { id: 'g-dig', name: 'Servidor Teste' },
      channel: { id: channelId, name: 'geral', send: async () => ({ id: nextId() }), sendTyping: async () => { typing.chamadas += 1; } },
      deferred: true, replied: false, ephemeral: false, createdTimestamp: Date.now(), client: { user: { id: '999' } },
      async deferReply() {}, async editReply(p) { replies.push(p); return { id: nextId(), channel: i.channel }; },
      async followUp(p) { replies.push(p); return { id: nextId(), channel: i.channel }; }, async reply(p) { replies.push(p); return { id: nextId(), channel: i.channel }; },
    };
    await llm.addToQueue('oi', i, 'slash', { allowSearch: false, disableTools: true, guildId: 'g-dig', searchPrompt: 'oi' });
    assert.ok(await waitFor(() => temTexto(replies, /Resposta do comando/)));
    assert.match(String(replies[0].content), /Processando/, 'o comando de barra continua com a mensagem provisória');
    assert.equal(typing.chamadas, 0, 'sem sendTyping no comando de barra');
    assert.equal(vazados(), 0);
    await sleep(1300);
  });
  await test('o código-fonte: só menção de texto digita (voz e rádio ficam de fora)', () => {
    const src = fs.readFileSync(new URL('../src/handlers/llmHandler.js', import.meta.url), 'utf8');
    assert.match(src, /const soDigita = type === 'mention' && !isVoice && options\.radioMode !== true;/);
    assert.match(src, /semMensagemDeProgresso: soDigita/);
  });

  globalThis.setInterval = realSet;
  globalThis.clearInterval = realClear;
} finally {
  say(`\n${passed} teste(s) ok, ${failures.length} falha(s).${failures.length ? ` Falharam: ${failures.join(' | ')}` : ''}`);
  try { process.chdir(path.dirname(tmp)); } catch { /* */ }
  try { const db = await import('../src/database/db.js'); db.closeAllDatabases?.(); } catch { /* */ }
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); } catch { /* */ }
}
process.exit(failures.length ? 1 : 0);
