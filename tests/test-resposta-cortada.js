// RESPOSTA CORTADA pelo limite de tokens (finish_reason "length"): a Yui pede a continuação e emenda; se ainda faltar o fim, avisa.
//  A. a regra pura (core/ai/respostaCortada.js); B. o AI Manager com o Gateway de verdade e um provedor falso; C. o backend OpenAI-compatível; D. a rota por perfil.
// SEM rede (axios e fetch bloqueados), SEM bancos reais (pasta temporária), SEM IA de verdade. Execução: npm run test:respostacortada   (node tests/test-resposta-cortada.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const repoRoot = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-cortada-'));
for (const k of Object.keys(process.env)) if (/^(?:YUI_|AI_|GROQ_|GEMINI_|GOOGLE_|HF_|CLOUDFLARE_|OPENROUTER_|TOGETHER_|LM_STUDIO_|LOCAL_LLM)/.test(k)) delete process.env[k];
Object.assign(process.env, {
  DATABASE_DIR: path.join(tmp, 'db'), YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: '111111111111111111', YUI_MEMORY_ENABLED: 'false', YUI_ALERTS: 'false',
  YUI_CONTEXT_ENABLED: 'false', LOG_LEVEL: 'error', GROQ_API_KEY: 'gsk_chave_falsa_so_para_o_teste_1234567890', YUI_GATEWAY_DISABLE: 'pollinations', YUI_GATEWAY_PRIORITY: 'groq',
});
fs.mkdirSync(path.join(tmp, 'db'), { recursive: true });
process.chdir(tmp);

const imp = (rel) => import(pathToFileURL(path.join(repoRoot, rel)).href);
const { default: axios } = await import('axios');
let axiosHook = null;
axios.post = async (url, body, opts) => { if (axiosHook) return axiosHook(String(url), body, opts); throw new Error('offline (teste)'); };
axios.get = async () => { throw new Error('offline (teste)'); };
let fetchHook = null;
globalThis.fetch = async (u, init) => { if (fetchHook) return fetchHook(String(u), init); throw new Error(`fetch bloqueado no teste: ${String(u).slice(0, 40)}`); };
await import('./helpers/guardaDeDados.mjs');

const { logger } = await imp('src/utils/logger.js');
const logs = [];
for (const level of ['info', 'warn', 'error', 'debug']) logger[level] = (m) => { logs.push(String(m)); };

const cortada = await imp('src/core/ai/respostaCortada.js');
const longReply = await imp('src/discord/longReply.js');
const manager = await imp('src/core/ai/manager.js');
const gatewayIndex = await imp('src/gateway/index.js');
const { completarResposta, TRUNCATION_NOTICE, CONTINUE_INSTRUCTION, MAX_CONTINUATIONS } = cortada;

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (err) { failures.push(name); console.log(`  FALHA ${name}\n       ${String(err?.stack ?? err).slice(0, 700)}`); }
}
const section = (t) => console.log(`\n${t}`);
const COM_AVISO = (t) => `${t}\n\n${TRUNCATION_NOTICE}`;
const CTX = { userId: '222222222222222222', platform: 'discord', memoryScope: 'public' };

// ───────────────────────────────────────────────────────────
section('A. A regra: pede a continuação, emenda, e avisa só se ainda faltar o fim');
/** Um `pedir` que devolve as partes na ordem e guarda o que recebeu. */
function partes(...lista) {
  const vistas = [];
  const pedir = async (parcial, restanteMs) => { vistas.push({ parcial, restanteMs }); const p = lista.shift(); if (p instanceof Error) throw p; return p; };
  return { pedir, vistas };
}
await test('resposta inteira: volta como veio, sem nenhuma chamada a mais', async () => {
  const { pedir, vistas } = partes();
  assert.deepEqual(await completarResposta({ texto: ' tudo certo. ', cortada: false, pedir }), { texto: 'tudo certo.', cortada: false, continuacoes: 0 });
  assert.equal(vistas.length, 0);
});
await test('cortada e completada: a continuação recebe o que já foi escrito e a emenda não repete nem leva aviso', async () => {
  const { pedir, vistas } = partes({ texto: 'continuou no meio da frase e terminou.', cortada: false });
  const r = await completarResposta({ texto: 'Primeira parte que parou no meio da frase', cortada: true, pedir });
  assert.equal(vistas[0].parcial, 'Primeira parte que parou no meio da frase');
  assert.equal(r.cortada, false); assert.equal(r.continuacoes, 1);
  assert.ok(r.texto.startsWith('Primeira parte que parou no meio da frase') && r.texto.endsWith('e terminou.') && !r.texto.includes(TRUNCATION_NOTICE), r.texto);
  const repetida = await completarResposta({ texto: 'parou no meio da frase', cortada: true, pedir: partes({ texto: 'no meio da frase e terminou.', cortada: false }).pedir });
  assert.equal(repetida.texto, 'parou no meio da frase e terminou.');
});
await test(`continua cortada depois de ${MAX_CONTINUATIONS} pedidos: para e avisa (ou não avisa, quando o texto vai para o código)`, async () => {
  const tres = () => partes({ texto: 'dois', cortada: true }, { texto: 'três', cortada: true }, { texto: 'quatro', cortada: false });
  const a = tres();
  assert.deepEqual(await completarResposta({ texto: 'um', cortada: true, pedir: a.pedir }), { texto: COM_AVISO('um dois três'), cortada: true, continuacoes: 2 });
  assert.equal(a.vistas.length, MAX_CONTINUATIONS);
  assert.equal((await completarResposta({ texto: 'um', cortada: true, aviso: false, pedir: tres().pedir })).texto, 'um dois três');
});
await test('a continuação falha, vem vazia ou vem como chamada de ferramenta: fica a parte que existe, com o aviso; nunca lança', async () => {
  for (const ruim of [new Error('caiu'), { texto: '', cortada: false }, { texto: '   ', cortada: true }, { texto: '{"tool":"search_web","args":{}}', cortada: false }, null]) {
    const r = await completarResposta({ texto: 'só o começo', cortada: true, pedir: partes(ruim).pedir });
    assert.deepEqual(r, { texto: COM_AVISO('só o começo'), cortada: true, continuacoes: 0 }, JSON.stringify(ruim));
  }
});
await test('JSON de ferramenta pela metade e resposta só de raciocínio: ninguém continua nem põe aviso', async () => {
  const limpar = (t) => t.replace(/<think>[\s\S]*?(?:<\/think>|$)/g, '');
  for (const texto of ['{"tool":"generate_reply","args":{"content":"oi tu', '```json\n{"tool":"x"', '<think>pensando e nunca termin']) {
    const { pedir, vistas } = partes({ texto: 'x', cortada: false });
    assert.deepEqual(await completarResposta({ texto, cortada: true, pedir, limpar }), { texto, cortada: true, continuacoes: 0 });
    assert.equal(vistas.length, 0);
  }
});
await test('o raciocínio do modelo sai do rascunho e da continuação antes da emenda', async () => {
  const limpar = (t) => t.replace(/<think>[\s\S]*?(?:<\/think>|$)/g, '');
  const { pedir, vistas } = partes({ texto: '<think>hm</think>e o fim.', cortada: false });
  const r = await completarResposta({ texto: '<think>a</think>O começo', cortada: true, pedir, limpar });
  assert.equal(vistas[0].parcial, 'O começo'); assert.equal(r.texto, 'O começo e o fim.');
});
await test('prazo: vencido não pede nada; o tempo que resta vai à chamada e nunca passa do prazo de quem pediu', async () => {
  const vencido = partes({ texto: 'x', cortada: false });
  assert.equal((await completarResposta({ texto: 'começo', cortada: true, pedir: vencido.pedir, deadlineAt: 1000, agora: () => 999 })).texto, COM_AVISO('começo'));
  assert.equal(vencido.vistas.length, 0);
  const curto = partes({ texto: 'e o fim.', cortada: false });
  await completarResposta({ texto: 'começo', cortada: true, pedir: curto.pedir, deadlineAt: 6000, agora: () => 1000 });
  assert.equal(curto.vistas[0].restanteMs, 5000);
  const livre = partes({ texto: 'e o fim.', cortada: false });
  await completarResposta({ texto: 'começo', cortada: true, pedir: livre.pedir, agora: () => 1000 });
  assert.equal(livre.vistas[0].restanteMs, cortada.PRAZO_DA_CONTINUACAO_MS);
});
await test('texto já enorme (8000 caracteres) não cresce mais: só o aviso', async () => {
  const { pedir, vistas } = partes({ texto: 'mais', cortada: false });
  const r = await completarResposta({ texto: 'a'.repeat(8000), cortada: true, pedir });
  assert.equal(vistas.length, 0); assert.ok(r.texto.endsWith(TRUNCATION_NOTICE));
});
await test('a cadeia antiga (longReply) usa exatamente as mesmas peças', () => {
  for (const k of ['TRUNCATION_NOTICE', 'CONTINUE_INSTRUCTION', 'MAX_CONTINUATIONS', 'MAX_CONTINUED_CHARS', 'isTruncatedFinish', 'looksLikeToolJson', 'mergeContinuation']) assert.equal(longReply[k], cortada[k], k);
});

// ───────────────────────────────────────────────────────────
section('B. A conversa pelo Gateway (provedor falso)');
const ok = (content, finish = 'stop') => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ choices: [{ message: { content }, finish_reason: finish }] }) });
const fora = (status = 503) => ({ ok: false, status, headers: { get: () => null }, text: async () => 'fora' });
/** Roda `fn` com o Gateway ligado e as respostas na ordem; devolve os pedidos que o provedor recebeu. */
async function comGateway(respostas, fn, env = {}) {
  const pedidos = [];
  const fila = [...respostas];
  const antes = { ...process.env };
  Object.assign(process.env, env);
  fetchHook = async (url, init) => { pedidos.push({ host: new URL(url).hostname, ...JSON.parse(init.body) }); const r = fila.shift(); if (!r) throw new Error('chamada a mais'); return typeof r === 'function' ? r(url) : r; };
  logs.length = 0;
  try {
    gatewayIndex.resetGateway(); manager.initAiManager(); manager.setActiveBackend('gateway');
    await fn(pedidos);
  } finally {
    fetchHook = null;
    for (const k of Object.keys(process.env)) if (!(k in antes)) delete process.env[k];
    Object.assign(process.env, antes);
    gatewayIndex.resetGateway(); manager.initAiManager();
  }
  return pedidos;
}
const linhaDaIa = () => logs.filter((l) => l.startsWith('[AI] backend=gateway')).at(-1) ?? '';

await test('cortada: o segundo pedido leva a conversa, o rascunho e a instrução, com o mesmo modelo e o mesmo limite; a pessoa recebe o texto inteiro', async () => {
  await comGateway([ok('Era uma vez um gato que', 'length'), ok('virou rei. Fim.')], async (pedidos) => {
    const t = await manager.chat({ prompt: 'conta uma história', system: 'sys', history: [{ role: 'user', content: 'oi' }, { role: 'assistant', content: 'olá' }], ctx: CTX, tokensPorProvedor: true });
    assert.equal(t, 'Era uma vez um gato que virou rei. Fim.');
    assert.equal(pedidos.length, 2);
    assert.deepEqual(pedidos[1].messages, [...pedidos[0].messages, { role: 'assistant', content: 'Era uma vez um gato que' }, { role: 'user', content: CONTINUE_INSTRUCTION }]);
    assert.equal(pedidos[1].model, pedidos[0].model); assert.equal(pedidos[1].max_tokens, pedidos[0].max_tokens);
    assert.match(linhaDaIa(), / cortada=sim continuacoes=1 final=completa$/);
    assert.ok(!logs.some((l) => /gato|rei\. Fim/.test(l)), 'o log não leva o conteúdo');
  });
});
await test('inteira: uma chamada só, e o log de sempre', async () => {
  await comGateway([ok('Pronto.')], async (pedidos) => {
    assert.equal(await manager.chat({ prompt: 'oi', system: 'sys', ctx: CTX }), 'Pronto.');
    assert.equal(pedidos.length, 1); assert.doesNotMatch(linhaDaIa(), /cortada/);
  });
});
await test('nunca termina: três chamadas no máximo e o aviso no fim', async () => {
  await comGateway([ok('um', 'length'), ok('dois', 'length'), ok('três', 'length')], async (pedidos) => {
    assert.equal(await manager.chat({ prompt: 'oi', system: 'sys', ctx: CTX }), COM_AVISO('um dois três'));
    assert.equal(pedidos.length, 3); assert.match(linhaDaIa(), / cortada=sim continuacoes=2 final=incompleta$/);
  });
});
await test('a continuação falha: a pessoa recebe a parte que existe com o aviso (nunca erro)', async () => {
  await comGateway([ok('só o começo', 'length'), fora(), fora(), fora(), fora()], async () => {
    assert.equal(await manager.chat({ prompt: 'oi', system: 'sys', ctx: CTX }), COM_AVISO('só o começo'));
  });
});
await test('o provedor cai no meio: outro continua a mesma resposta', async () => {
  await comGateway([ok('metade da', 'length'), fora(), ok('resposta.')], async (pedidos) => {
    assert.equal(await manager.chat({ prompt: 'oi', system: 'sys', ctx: CTX }), 'metade da resposta.');
    assert.deepEqual(pedidos.map((p) => p.host.split('.').at(-2)), ['groq', 'groq', 'googleapis']);
  }, { GEMINI_API_KEY: 'AIzaChaveFalsaSoParaTeste1234567890' });
});
await test('conversa privada: a continuação também nunca vai a provedor anônimo', async () => {
  await comGateway([ok('metade', 'length'), fora(), fora(), fora(), fora()], async (pedidos) => {
    assert.equal(await manager.chat({ prompt: 'oi', system: 'sys', ctx: CTX, sensitive: true }), COM_AVISO('metade'));
    assert.ok(pedidos.length >= 2); assert.ok(pedidos.every((p) => /groq/.test(p.host)), JSON.stringify(pedidos.map((p) => p.host)));
  }, { YUI_GATEWAY_DISABLE: '', YUI_GATEWAY_PRIORITY: 'groq,pollinations' });
});
await test('voz (continuar: false): uma chamada, o texto como veio e nenhum aviso para ser lido em voz alta', async () => {
  await comGateway([ok('fala que parou', 'length')], async (pedidos) => {
    assert.equal(await manager.chat({ prompt: 'oi', system: 'sys', ctx: CTX, continuar: false }), 'fala que parou');
    assert.equal(pedidos.length, 1); assert.match(linhaDaIa(), / cortada=sim continuacoes=0 final=incompleta$/);
  });
});
await test('chamada isolada (comentário, live, otimizador): nada muda; só quem pede `continuar` (a pesquisa) recebe o resto, e nunca o aviso', async () => {
  await comGateway([ok('comentário cort', 'length')], async (pedidos) => {
    assert.equal(await manager.isolatedChat({ prompt: 'x', system: 'sys', ctx: CTX }), 'comentário cort'); assert.equal(pedidos.length, 1);
  });
  await comGateway([ok('um', 'length'), ok('dois', 'length'), ok('três', 'length')], async (pedidos) => {
    assert.equal(await manager.isolatedChat({ prompt: 'x', system: 'sys', ctx: CTX, continuar: true }), 'um dois três'); assert.equal(pedidos.length, 3);
  });
});
await test('resposta mínima pedida pela tarefa (o semanal do GTA): o limite sobe só nela, sem passar da capacidade do provedor nem do teto', async () => {
  const limite = async (tokensPorProvedor, env = {}) => (await comGateway([ok('{"a":"b"}')], () => manager.isolatedChat({ prompt: 'x', system: 'sys', ctx: CTX, tokensPorProvedor }), env))[0].max_tokens;
  assert.equal(await limite(true), 1024, 'sem o pedido: o limite da conversa, como sempre');
  assert.equal(await limite({ canal: {}, minimo: 3000 }), 3000);
  assert.equal(await limite({ canal: { groq: 512 }, minimo: 3000 }), 3000, 'o ajuste do painel para a conversa não corta o JSON da tarefa');
  assert.equal(await limite({ canal: { groq: 3500 }, minimo: 3000 }), 3500, 'é um mínimo: o limite maior do painel continua');
  assert.equal(await limite({ canal: {}, minimo: 3000 }, { YUI_MAX_TOKENS_TETO: '2048' }), 2048);
  for (const ruim of ['3000x', 10, 99_999, null]) assert.equal(await limite({ canal: {}, minimo: ruim }), 1024, String(ruim));
  const { limitePorProvedor } = await imp('src/core/ai/limitesTokens.js');
  assert.deepEqual(['groq', 'cloudflare', { id: 'meu', maxTokens: 700 }].map(limitePorProvedor({}, { minimo: 3000 })), [3000, 2048, 700]);
});
await test('resposta grande: a tentativa tem mais tempo e respeita o prazo da tarefa; recusada por tamanho (413), outro provedor responde', async () => {
  // o relógio que o roteador arma para a tentativa (o maior setTimeout da chamada)
  const prazo = async (extra) => {
    const original = globalThis.setTimeout;
    const esperas = [];
    globalThis.setTimeout = (fn, ms, ...r) => { esperas.push(Number(ms) || 0); return original(fn, ms, ...r); };
    try { await comGateway([ok('{"a":"b"}')], () => manager.isolatedChat({ prompt: 'x', system: 'sys', ctx: CTX, ...extra })); } finally { globalThis.setTimeout = original; }
    return Math.max(...esperas);
  };
  assert.equal(await prazo({ tokensPorProvedor: true, deadlineAt: Date.now() + 120_000 }), 25_000, 'a conversa: o prazo de sempre');
  assert.equal(await prazo({ tokensPorProvedor: { minimo: 3000 }, deadlineAt: Date.now() + 120_000 }), 45_000);
  const curto = await prazo({ tokensPorProvedor: { minimo: 3000 }, deadlineAt: Date.now() + 20_000 });
  assert.ok(curto > 15_000 && curto <= 20_000, `nunca passa do prazo da tarefa (${curto})`);
  const porHost = (url) => (/groq/.test(url) ? fora(413) : ok('{"a":"do outro"}'));
  await comGateway([porHost, porHost, porHost, porHost], async (pedidos) => {
    assert.equal(await manager.isolatedChat({ prompt: 'x', system: 'sys', ctx: CTX, tokensPorProvedor: { minimo: 3000 } }), '{"a":"do outro"}');
    assert.match(pedidos[0].host, /groq/); assert.match(pedidos.at(-1).host, /googleapis/);
  }, { GEMINI_API_KEY: 'AIzaChaveFalsaSoParaTeste1234567890' });
});
await test('chamada de ferramenta em JSON cortada: segue como antes (sem continuação e sem aviso no meio do JSON)', async () => {
  await comGateway([ok('{"tool":"search_web","args":{"query":"pre', 'length')], async (pedidos) => {
    assert.equal(await manager.chat({ prompt: 'x', system: 'sys', ctx: CTX }), '{"tool":"search_web","args":{"query":"pre'); assert.equal(pedidos.length, 1);
  });
});

// ───────────────────────────────────────────────────────────
section('C. O backend OpenAI-compatível');
await test('cortada: pede a continuação no mesmo endereço e emenda', async () => {
  const pedidos = [];
  const fila = [{ message: { content: 'a resposta parou' }, finish_reason: 'length' }, { message: { content: 'e depois terminou.' }, finish_reason: 'stop' }];
  Object.assign(process.env, { AI_BASE_URL: 'http://127.0.0.1:9/v1', AI_MODEL: 'modelo-x' });
  axiosHook = async (url, body, opts) => { pedidos.push({ url, body, timeout: opts.timeout }); return { data: { choices: [fila.shift()] } }; };
  try {
    manager.initAiManager(); manager.setActiveBackend('openai-compatible');
    assert.equal(await manager.chat({ prompt: 'oi', system: 'sys', ctx: CTX }), 'a resposta parou e depois terminou.');
    assert.equal(pedidos.length, 2); assert.equal(pedidos[0].url, pedidos[1].url); assert.equal(pedidos[1].body.messages.at(-1).content, CONTINUE_INSTRUCTION);
    assert.equal(pedidos[0].timeout, 90_000); assert.ok(pedidos[1].timeout <= cortada.PRAZO_DA_CONTINUACAO_MS);
  } finally {
    axiosHook = null; delete process.env.AI_BASE_URL; delete process.env.AI_MODEL; manager.initAiManager();
  }
});

// ───────────────────────────────────────────────────────────
section('D. A rota por perfil');
const PERFIL = { rapido: { modelo: 'combo-x', maxTokens: 256, privacidade: 'geral', provedor: 'omniroute' } };
const CADASTRO = [{ id: 'omniroute', label: 'OmniRoute (falso)', baseUrl: 'http://127.0.0.1:9/v1', apiKeyEnv: 'OMNI_CHAVE_TESTE', models: ['auto'], anonymous: true }];
const perfis = await imp('src/core/ai/perfis.js');
const comPerfil = (respostas, fn) => comGateway(respostas, async (pedidos) => { perfis.esquecerConfigDePerfisParaTeste(); await fn(pedidos); }, { YUI_IA_PERFIS: JSON.stringify(PERFIL), YUI_GATEWAY_CUSTOM: JSON.stringify(CADASTRO), OMNI_CHAVE_TESTE: 'chave-falsa-do-teste' });
await test('cortada: a continuação vai pelo mesmo perfil', async () => {
  await comPerfil([ok('o perfil parou', 'length'), ok('e terminou.')], async (pedidos) => {
    assert.equal(await manager.chat({ prompt: 'oi', system: 'sys', ctx: CTX, perfil: 'rapido' }), 'o perfil parou e terminou.');
    assert.deepEqual(pedidos.map((p) => p.model), ['combo-x', 'combo-x']); assert.equal(pedidos[1].messages.at(-1).content, CONTINUE_INSTRUCTION);
  });
});
await test('o perfil cai na continuação: fica a parte que existe com o aviso, sem passar para outra rota', async () => {
  await comPerfil([ok('o perfil parou', 'length'), fora()], async (pedidos) => {
    assert.equal(await manager.chat({ prompt: 'oi', system: 'sys', ctx: CTX, perfil: 'rapido' }), COM_AVISO('o perfil parou'));
    assert.ok(pedidos.every((p) => p.host === '127.0.0.1'));
  });
});

console.log(`\n${passed} ok, ${failures.length} falha(s)`);
for (const f of failures) console.log(`  - ${f}`);
process.chdir(repoRoot);
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ }
process.exit(failures.length ? 1 : 0);
