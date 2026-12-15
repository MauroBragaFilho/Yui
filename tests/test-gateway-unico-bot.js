// Gateway único, fases 1 e 2: o bot NUNCA usa a cadeia antiga de provedores (ela foi apagada), em QUALQUER modo (processo único ou separado). O texto (GTA semanal,
// /sauce, a síntese da pesquisa) vai pelo AI Manager (backend "gateway") e o rádio pelo Gateway em processo, com as ferramentas MCP do rádio como ferramentas nativas.
// Roda SEM rede, SEM Discord e SEM os bancos reais: axios, fetch, DNS e sockets viram dublês; o Gateway de verdade fala com um fetch falso (uma chave de mentira).
// Qualquer chamada de axios a um provedor derruba o teste. Execução: npm run test:gatewayunicobot
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import net from 'node:net';
import dns from 'node:dns';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-gwunico-'));
Object.assign(process.env, {
  DATABASE_DIR: tmp,
  YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'),
  YUI_OWNER_ID: '111',
  YUI_MEMORY_ENABLED: 'true',
  YUI_ALERTS: 'false',
  GROQ_API_KEY: 'gsk_chave_de_mentira_0001',
  LOG_LEVEL: 'error',
});
for (const k of ['GEMINI_API_KEY', 'GEMINI_API_KEYS', 'GROQ_API_KEYS', 'HF_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN', 'OPENROUTER_API_KEY',
  'LM_STUDIO_API_KEY', 'AI_API_KEY', 'AI_BASE_URL', 'AI_BACKEND', 'AI_MODEL', 'LOCAL_LLM_URL', 'YUI_REPLY_MAX_TOKENS', 'YUI_GATEWAY_DISABLE',
  'YUI_IA_LOCAL_PRIVADA', 'YUI_CEREBRO_EXTERNO']) delete process.env[k];
process.chdir(tmp);

// Nada sai da máquina; e toda chamada de axios (a cadeia antiga) é registrada.
const { default: axios } = await import('axios');
const axiosCalls = [];
axios.post = async (url) => {
  axiosCalls.push(String(url));
  throw new Error('offline (teste)');
};
axios.get = async (url) => { axiosCalls.push(String(url)); throw new Error('offline (teste)'); };
net.Socket.prototype.connect = function blocked() { throw new Error('rede bloqueada no teste'); };
dns.promises.lookup = async () => { const e = new Error('ENOTFOUND (teste)'); e.code = 'ENOTFOUND'; throw e; };
dns.lookup = (host, opts, cb) => { const e = new Error('ENOTFOUND (teste)'); e.code = 'ENOTFOUND'; (typeof opts === 'function' ? opts : cb)(e); };
await import('./helpers/guardaDeDados.mjs');

// O fetch falso do Gateway: guarda o corpo de cada pedido e responde com o que o cenário mandar.
const gwBodies = [];
let gwReply = null; // () => ({ status, json })
globalThis.fetch = async (url, init) => {
  if (!init || init.method !== 'POST') return new Response('{}', { status: 404 });
  gwBodies.push(JSON.parse(init.body));
  const r = gwReply ? gwReply() : { status: 500, json: { error: { message: 'sem resposta' } } };
  return new Response(JSON.stringify(r.json), { status: r.status, headers: { 'content-type': 'application/json' } });
};

const say = (s) => process.stdout.write(`${s}\n`);
let passed = 0;
const failures = [];
const test = async (name, fn) => {
  try { await fn(); passed++; say(`  ok   ${name}`); }
  catch (err) { failures.push(name); say(`  FALHA ${name}\n        ${String(err?.stack ?? err).split('\n').slice(0, 6).join('\n        ')}`); }
};
setInterval(() => {}, 1000);

const { default: config } = await import('../src/config/index.js');
config.saveHistory = false;
const { logger } = await import('../src/utils/logger.js');
const llm = await import('../src/handlers/llmHandler.js');
const { resetGateway } = await import('../src/gateway/index.js');
const { LIMITS_REACHED_TEXT } = await import('../src/core/ai/promptConversa.js');
console.log = console.warn = console.error = () => {};
const logLines = [];
for (const level of ['info', 'warn', 'error']) logger[level] = (...args) => { logLines.push(`${level}: ${args.map(String).join(' ')}`); };
const warned = () => logLines.some((l) => /cadeia antiga/.test(l));

const ok = (message) => ({ status: 200, json: { id: 'x', object: 'chat.completion', model: 'm', choices: [{ index: 0, message: { role: 'assistant', content: null, ...message }, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] } });
const reset = () => { gwBodies.length = 0; axiosCalls.length = 0; logLines.length = 0; resetGateway(); };
const RADIO_TOOLS = [{ type: 'function', function: { name: 'radio_play_music', description: 'toca', parameters: { type: 'object', properties: { query: { type: 'string' } } } } },
  { type: 'function', function: { name: 'radio_unknown_command', description: 'outro', parameters: { type: 'object', properties: {} } } }];
const RADIO_OPTS = { radioMode: true, radioMCPTools: RADIO_TOOLS, guildId: 'g-radio' };

say('\nModo separado (YUI_CEREBRO_EXTERNO=true)');
process.env.YUI_CEREBRO_EXTERNO = 'true';

await test('a) texto (tradução do GTA): vai ao Gateway com o prompt de conversa e sem histórico; devolve o texto; nenhuma chamada à cadeia antiga', async () => {
  reset();
  gwReply = () => ok({ content: 'Texto traduzido pelo Gateway.' });
  const out = await llm.generateResponse('Traduza: hello', null, { allowSearch: false, disableTools: true });
  assert.equal(out, 'Texto traduzido pelo Gateway.');
  assert.equal(axiosCalls.length, 0, `cadeia antiga chamada: ${axiosCalls}`);
  assert.equal(gwBodies.length, 1);
  const msgs = gwBodies[0].messages;
  assert.equal(msgs[0].role, 'system');
  assert.ok(msgs[0].content.length > 50, 'prompt de sistema da conversa');
  assert.ok(!/controlador automático do player/.test(msgs[0].content));
  assert.deepEqual(msgs.slice(1), [{ role: 'user', content: 'Traduza: hello' }], 'canal nulo: sem histórico');
  assert.equal(gwBodies[0].tools, undefined, 'texto não leva ferramentas');
  assert.ok(!warned());
});

await test('a2) texto com <think> no meio: a limpeza é a de sempre', async () => {
  reset();
  gwReply = () => ok({ content: '<think>raciocínio</think>Resposta limpa.' });
  assert.equal(await llm.generateResponse('oi', null, { allowSearch: false, disableTools: true, noHistory: true }), 'Resposta limpa.');
  assert.equal(axiosCalls.length, 0);
});

await test('b) rádio com tool_calls nativo: o texto é o JSON que o despachante lê (ferramenta e argumentos)', async () => {
  reset();
  gwReply = () => ok({ tool_calls: [{ id: 'c1', type: 'function', function: { name: 'radio_play_music', arguments: '{"query":"lofi"}' } }] });
  const out = await llm.generateResponse('toca lofi', null, RADIO_OPTS);
  const parsed = JSON.parse(out);
  assert.equal(parsed.tool, 'radio_play_music');
  assert.deepEqual(parsed.args, { query: 'lofi' });
  assert.equal(axiosCalls.length, 0);
  const body = gwBodies[0];
  assert.match(body.messages[0].content, /controlador automático do player de rádio/);
  assert.equal(body.tool_choice, 'auto');
  assert.deepEqual(body.tools.map((t) => t.function.name), ['radio_play_music', 'radio_unknown_command']);
  assert.ok(!warned());
});

await test('b2) rádio com generate_reply nativo: vira o texto (como a cadeia antiga)', async () => {
  reset();
  gwReply = () => ok({ tool_calls: [{ id: 'c1', type: 'function', function: { name: 'generate_reply', arguments: '{"content":"Tocando agora."}' } }] });
  assert.equal(await llm.generateResponse('oi', null, RADIO_OPTS), 'Tocando agora.');
});

await test('c) rádio com o JSON escrito no conteúdo: passa e o analisador do despachante lê', async () => {
  reset();
  const written = 'print(default_api.radio_play_music(query="rock"))';
  gwReply = () => ok({ content: written });
  const out = await llm.generateResponse('toca rock', null, RADIO_OPTS);
  assert.equal(out, llm.writtenToolCallToJson(written));
  assert.equal(JSON.parse(out).tool, 'radio_play_music');
  gwReply = () => ok({ content: '{"thought":"x","tool":"radio_next_track","args":{}}' });
  assert.equal(JSON.parse(await llm.generateResponse('pula', null, RADIO_OPTS)).tool, 'radio_next_track');
  assert.equal(axiosCalls.length, 0);
});

await test('d) falha do Gateway: texto fixo de limites, nenhuma chamada à cadeia antiga e SEM o aviso da cadeia antiga', async () => {
  reset();
  gwReply = () => ({ status: 400, json: { error: { message: 'recusado' } } });
  assert.equal(await llm.generateResponse('Traduza: x', null, { allowSearch: false, disableTools: true }), LIMITS_REACHED_TEXT);
  assert.equal(await llm.generateResponse('toca algo', null, RADIO_OPTS), LIMITS_REACHED_TEXT);
  assert.equal(axiosCalls.length, 0, `cadeia antiga chamada: ${axiosCalls}`);
  assert.ok(!warned(), 'a cadeia antiga não foi alcançada');
});

await test('d2) pesquisa com o cérebro fora: a síntese falha limpa pelo Gateway do bot, uma tentativa por chamada, sem cadeia antiga', async () => {
  reset();
  gwReply = () => ({ status: 400, json: { error: { message: 'recusado' } } });
  const out = await llm.generateResponse('pergunta + evidência', 'chan', { allowSearch: false, disableTools: true, noHistory: true, sensitive: true, deadlineAt: Date.now() + 30000 });
  assert.equal(out, LIMITS_REACHED_TEXT);
  assert.equal(axiosCalls.length, 0);
  assert.ok(gwBodies.length >= 1 && gwBodies.length <= 2, `tentativas do Gateway: ${gwBodies.length}`);
  // prazo já vencido: nem chama
  const before = gwBodies.length;
  assert.equal(await llm.generateResponse('x', 'chan', { allowSearch: false, disableTools: true, noHistory: true, deadlineAt: Date.now() - 1 }), LIMITS_REACHED_TEXT);
  assert.equal(gwBodies.length, before);
});

say('\nProcesso único (sem YUI_CEREBRO_EXTERNO): o mesmo caminho');
delete process.env.YUI_CEREBRO_EXTERNO;

await test('e) o processo único também fala com o Gateway (texto e rádio); nenhuma chamada de axios', async () => {
  reset();
  gwReply = () => ok({ content: 'Resposta do Gateway no processo único.' });
  const out = await llm.generateResponse('Traduza: hello', null, { allowSearch: false, disableTools: true });
  assert.equal(out, 'Resposta do Gateway no processo único.');
  assert.equal(gwBodies.length, 1, 'o Gateway em processo foi usado');
  assert.equal(axiosCalls.length, 0, `axios chamado: ${axiosCalls}`);
  gwReply = () => ok({ tool_calls: [{ id: 'c1', type: 'function', function: { name: 'radio_play_music', arguments: '{"query":"jazz"}' } }] });
  assert.equal(JSON.parse(await llm.generateResponse('toca jazz', null, RADIO_OPTS)).tool, 'radio_play_music');
  assert.ok(!warned());
});

await test('f) o AI Manager: o padrão é o "gateway"; AI_BACKEND=legacy-chain avisa e usa o "gateway"; o backend legacy-chain não existe', async () => {
  const ai = await import('../src/core/ai/manager.js');
  ai.initAiManager();
  assert.equal(ai.listBackends().find((b) => b.active)?.name, 'gateway');
  assert.ok(!ai.listBackends().some((b) => b.name === 'legacy-chain'));
  process.env.AI_BACKEND = 'legacy-chain';
  logLines.length = 0;
  ai.initAiManager();
  assert.equal(ai.listBackends().find((b) => b.active)?.name, 'gateway');
  assert.ok(logLines.some((l) => /legacy-chain.*aposentada/.test(l)), 'o aviso saiu');
  delete process.env.AI_BACKEND;
  ai.initAiManager();
});

await test('h) generateResponse em QUALQUER modo vai ao backend "gateway" do Manager e repassa a sensibilidade (conversa privada)', async () => {
  const ai = await import('../src/core/ai/manager.js');
  const vistos = [];
  ai.registerBackend({ name: 'gateway', local: false, async chat(args) { vistos.push(args); return 'resposta do gateway falso'; } });
  try {
    for (const separado of [false, true]) {
      if (separado) process.env.YUI_CEREBRO_EXTERNO = 'true'; else delete process.env.YUI_CEREBRO_EXTERNO;
      vistos.length = 0;
      assert.equal(await llm.generateResponse('oi', null, { allowSearch: false, disableTools: true, noHistory: true, sensitive: true }), 'resposta do gateway falso');
      assert.equal(vistos.length, 1);
      assert.equal(vistos[0].sensitive, true, 'sensível chega ao backend');
      vistos.length = 0;
      await llm.generateResponse('oi', null, { allowSearch: false, disableTools: true, noHistory: true });
      assert.ok(!vistos[0].sensitive, 'chamada pública não é sensível');
    }
  } finally { delete process.env.YUI_CEREBRO_EXTERNO; ai.initAiManager(); }
});

await test('g) não sobrou nenhuma função da cadeia antiga no llmHandler nem a chave YUI_GATEWAY_IN_CHAIN no código', async () => {
  const src = fs.readFileSync(new URL('../src/handlers/llmHandler.js', import.meta.url), 'utf8');
  for (const nome of ['tryLocal', 'tryGemini', 'tryGroq', 'tryHuggingFace', 'tryCloudflare', 'tryPollinations', 'tryKoboldHorde', 'tryGateway', 'avisarCadeiaAntigaEmModoSeparado']) {
    assert.ok(!new RegExp(`\\b${nome}\\b`).test(src), `${nome} ainda existe`);
  }
  const gw = fs.readFileSync(new URL('../src/gateway/index.js', import.meta.url), 'utf8');
  assert.ok(!/YUI_GATEWAY_IN_CHAIN/.test(gw));
});

say(`\n${passed} passaram, ${failures.length} falharam`);
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* pasta temporária */ }
process.exit(failures.length ? 1 : 0);
