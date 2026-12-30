// Testes da CHAVE PAGA DO GEMINI (YUI_GEMINI_PAGO, desligada): separada das gratuitas, de reserva, com a conta do gasto e o teto do mês.
// Nada chama provedor real: a rede é falsa, as chaves são inventadas e os arquivos (ajustes e gasto) são temporários.
// Execução: npm run test:geminipago
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';

for (const k of ['GROQ_API_KEY', 'GROQ_API_KEYS', 'GROQ_MODEL', 'GROQ_API_URL', 'GEMINI_API_KEY', 'GEMINI_API_KEYS', 'GEMINI_PAID_API_KEY', 'GEMINI_PAID_API_KEYS', 'GEMINI_MODEL', 'GEMINI_MODEL_FALLBACK', 'GEMINI_URL', 'GEMINI_VISION_MODEL',
  'HF_TOKEN', 'OPENROUTER_API_KEY', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'TOGETHER_API_KEY', 'NVIDIA_API_KEY', 'NVIDIA_API_KEYS', 'YUI_GATEWAY_DISABLE', 'YUI_GATEWAY_PRIORITY', 'YUI_GATEWAY_ORDEM', 'YUI_GATEWAY_CUSTOM',
  'YUI_GATEWAY_COMBOS', 'YUI_GEMINI_PAGO', 'YUI_GEMINI_PAGO_TETO', 'YUI_VISION', 'YUI_VISION_FIRST', 'YUI_FUSO', 'AI_MODEL', 'AI_BACKEND', 'YUI_PANEL_AI_EDIT', 'YUI_CEREBRO_MAX_TOKENS', 'YUI_REPLY_MAX_TOKENS']) delete process.env[k];
const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-pago-'));
process.env.YUI_AI_SETTINGS_FILE = path.join(pasta, 'ai-providers.json');
process.env.YUI_GEMINI_GASTO_FILE = path.join(pasta, 'gasto.json');
const GRATIS = 'gratis_falsa_0123456789';
const PAGA = 'paga_falsa_0123456789';
process.env.GEMINI_API_KEY = GRATIS;
process.env.GROQ_API_KEY = 'gsk_falsa_0123456789';

const { loadProviders, loadCombos, chavesPagasDoGemini, estadoDaChavePaga, GEMINI_PAGO } = await import('../src/gateway/providers.js');
const { createRouter, MAX_TENTATIVAS } = await import('../src/gateway/router.js');
const { criarGastoPago, custoDoPedido, tetoDoMes, emDolar, esquecerGastoParaTeste, TETO_PADRAO_USD } = await import('../src/gateway/gastoPago.js');
const gw = await import('../src/gateway/index.js');
const S = await import('../src/core/aiSettings.js');
const { visionDeps, describeImageDataUrls } = await import('../src/services/vision.js');
const { limiteDoProvedor } = await import('../src/core/ai/limitesTokens.js');
const { CATALOGO, validarValor } = await import('../src/core/painelConfig.js');
const { detectarPerguntaSobreEla } = await import('../src/core/autoconhecimento/pedido.js');
const { linhasDasIas, linhasDoGasto } = await import('../src/core/autoconhecimento/ias.js');
const { montarRetrato } = await import('../src/core/autoconhecimento/retrato.js');
const { montarDiagnostico } = await import('../src/core/diagnostico.js');
const ai = await import('../src/core/ai/manager.js');
const { blocoSobreEla } = await import('../src/core/autoconhecimento/index.js');
const { explainAiFailure } = await import('../src/core/api/admin.js');

let passed = 0;
const test = async (nome, fn) => { await fn(); passed += 1; console.log(`  ✔ ${nome}`); };
const erroDe = (fn) => { try { fn(); } catch (e) { return e; } return null; };
const pedido = { model: 'auto', messages: [{ role: 'user', content: 'oi' }] };

const ARQ = process.env.YUI_GEMINI_GASTO_FILE;
const limparGasto = () => { fs.rmSync(ARQ, { force: true }); esquecerGastoParaTeste(); };
const JANEIRO = Date.UTC(2027, 0, 15, 15);
/** Rede falsa pela CHAVE do cabeçalho (o endereço do Gemini é o mesmo nas duas): 'gratis', 'paga' ou o host. */
function rede(respostas = {}, uso = { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100 }) {
  const chamadas = [];
  const fetchImpl = async (url, init) => {
    const chave = String(init.headers.Authorization ?? '').replace('Bearer ', '');
    const quem = chave.startsWith(PAGA) ? 'paga' : chave.startsWith('gratis') ? 'gratis' : new URL(url).hostname.split('.').at(-2);
    const { model } = JSON.parse(init.body);
    chamadas.push(`${quem}/${model}`);
    const r = respostas[quem] ?? 429;
    if (typeof r === 'number') return new Response(JSON.stringify({ error: { message: 'erro falso' } }), { status: r });
    return new Response(JSON.stringify({ model, choices: [{ message: { role: 'assistant', content: r }, finish_reason: 'stop' }], ...(uso ? { usage: uso } : {}) }), { status: 200 });
  };
  return { fetchImpl, chamadas };
}
const envPago = (extra = {}) => ({ GROQ_API_KEY: 'gsk_falsa_0123456789', GEMINI_API_KEY: GRATIS, GEMINI_PAID_API_KEYS: PAGA, YUI_GEMINI_PAGO: 'true', YUI_GATEWAY_DISABLE: 'pollinations', YUI_GEMINI_GASTO_FILE: ARQ, ...extra });
const roteador = (env, r, agora = () => JANEIRO) => createRouter({ providers: loadProviders(env).providers, combos: loadCombos(env).combos, fetchImpl: r.fetchImpl, gasto: criarGastoPago({ env, agora }), now: agora });

console.log('\n── Desligada: nada muda ──');
await test('sem a chave YUI_GEMINI_PAGO, a chave paga cadastrada não existe para ninguém', () => {
  for (const v of [undefined, '', 'false', 'ativo', '1']) assert.deepEqual(chavesPagasDoGemini(envPago({ YUI_GEMINI_PAGO: v })), [], String(v));
  assert.deepEqual(loadProviders(envPago({ YUI_GEMINI_PAGO: 'false' })).providers.map((p) => p.id), ['groq', 'gemini']);
  assert.deepEqual(loadProviders(envPago({ GEMINI_PAID_API_KEYS: '' })).providers.map((p) => p.id), ['groq', 'gemini'], 'ligada sem chave também não');
});
await test('no catálogo: nasce desligada, vale na hora, teto de 1 a 100 dólares', () => {
  const c = CATALOGO.find((i) => i.chave === 'YUI_GEMINI_PAGO');
  const t = CATALOGO.find((i) => i.chave === 'YUI_GEMINI_PAGO_TETO');
  assert.deepEqual([c.tipo, c.padrao, c.reinicio, c.grupo], ['bool', 'false', false, 'Inteligência']);
  assert.deepEqual([t.tipo, t.padrao, t.reinicio, t.min, t.max], ['int', String(TETO_PADRAO_USD), false, 1, 100]);
  for (const ruim of ['0', '101', 'x']) assert.throws(() => validarValor(t, ruim));
  assert.ok(gw.CHAVES_DO_GATEWAY.includes('YUI_GEMINI_PAGO'), 'ligar refaz o roteador sem reiniciar');
});

console.log('\n── Separada das gratuitas ──');
await test('é um provedor à parte, e nenhuma chave se mistura', () => {
  const { providers } = loadProviders(envPago());
  assert.deepEqual(providers.map((p) => p.id), ['groq', 'gemini', GEMINI_PAGO]);
  const [gratis, paga] = [providers[1], providers[2]];
  assert.deepEqual(gratis.keys, [GRATIS]);
  assert.deepEqual(paga.keys, [PAGA]);
  assert.deepEqual(paga.models, gratis.models);
  assert.equal(paga.endpoint, gratis.endpoint);
  assert.equal(paga.pago, true);
  assert.ok(!gratis.pago && !paga.anonymous && !paga.semPrivado, 'pode receber conversa pessoal');
  assert.equal(limiteDoProvedor(GEMINI_PAGO, { env: {} }).limite, limiteDoProvedor('gemini', { env: {} }).limite, 'a resposta tem o mesmo tamanho da do Gemini gratuito');
});
await test('sem ordem escolhida, fica depois de TODAS as outras; a ordem do dono a adianta', async () => {
  limparGasto();
  const env = envPago({ HF_TOKEN: 'hf_falsa_0123456789', OPENROUTER_API_KEY: 'or_falsa_0123456789', YUI_GATEWAY_DISABLE: '', YUI_GATEWAY_CUSTOM: JSON.stringify([{ id: 'meu', baseUrl: 'http://127.0.0.1:9/v1', models: ['m1'], priority: 45 }]) });
  assert.equal(loadProviders(env).providers.at(-1).id, GEMINI_PAGO);
  const r = rede({ huggingface: 'oi pela gratuita', paga: 'não devia' });
  assert.equal((await roteador(env, r).chat(pedido, { sensitive: true, pago: true })).x_gateway.provider, 'huggingface');
  assert.ok(!r.chamadas.some((c) => c.startsWith('paga')));
  assert.equal(loadProviders({ ...env, YUI_GATEWAY_PRIORITY: GEMINI_PAGO }).providers[0].id, GEMINI_PAGO);
});
await test('a chave pode vir no nome do singular, e o estado diz por que ela não vale', () => {
  assert.deepEqual(chavesPagasDoGemini({ YUI_GEMINI_PAGO: 'true', GEMINI_PAID_API_KEY: PAGA }), [PAGA]);
  const estados = [envPago(), envPago({ YUI_GEMINI_PAGO: 'false' }), envPago({ GEMINI_PAID_API_KEYS: '' }), envPago({ YUI_GATEWAY_DISABLE: GEMINI_PAGO })].map(estadoDaChavePaga);
  assert.deepEqual(estados, ['ligada', 'desligada', 'sem-chave', 'provedor-desligado']);
});
await test('desligar o provedor na tela tira a chave paga das conversas e das imagens', () => {
  const env = envPago({ YUI_GATEWAY_DISABLE: 'pollinations, Gemini-Pago' });
  assert.deepEqual(chavesPagasDoGemini(env), []);
  assert.ok(!loadProviders(env).providers.some((p) => p.id === GEMINI_PAGO));
});
await test('a tela não aceita a mesma chave nos dois lugares, e diz de onde tirar', () => {
  S.applyAiSettings();
  const e1 = erroDe(() => S.addKey(GEMINI_PAGO, GRATIS));
  assert.equal(e1.status, 409);
  assert.match(e1.message, /já está em "Google Gemini"/);
  S.addKey(GEMINI_PAGO, PAGA);
  const e2 = erroDe(() => S.addKey('gemini', PAGA));
  assert.equal(e2.status, 409);
  assert.match(e2.message, /chave paga/);
  assert.equal(process.env.GEMINI_PAID_API_KEYS, PAGA);
  assert.equal(process.env.GEMINI_API_KEY, GRATIS);
  assert.ok(!String(process.env.GEMINI_API_KEYS ?? '').includes(PAGA), 'a paga nunca vai para a lista das gratuitas');
});
await test('na tela: o rótulo diz se vale e quanto gastou; a chave nunca volta', () => {
  limparGasto();
  const cartao = () => S.describeAi().providers.find((p) => p.id === GEMINI_PAGO);
  assert.match(cartao().label, /desligada nas Configurações/);
  process.env.YUI_GEMINI_PAGO = 'true';
  assert.equal(cartao().label, 'Google Gemini (chave paga): US$ 0,00 de US$ 10,00 no mês');
  assert.equal(cartao().panelKeys.length, 1);
  assert.match(S.describeAi({ env: { ...process.env, YUI_GEMINI_PAGO_TETO: '3' } }).providers.find((p) => p.id === GEMINI_PAGO).label, /de US\$ 3,00/);
  assert.ok(!JSON.stringify(S.describeAi()).includes(PAGA));
  const fila = S.describeAi().filas.find((f) => f.id === 'conversa').itens.filter((i) => i.provedor === GEMINI_PAGO);
  assert.equal(fila.length, 2, 'aparece na Ordem das IAs');
  assert.ok(fila.every((i) => i.ativo && i.privado));
  S.setOrdem('conversa', [fila[0].id]);
  assert.equal(S.describeAi().filas.find((f) => f.id === 'conversa').itens[0].id, fila[0].id, 'dá para pôr em primeiro');
  S.setOrdem('conversa', null);
  S.removeKey(GEMINI_PAGO, 0);
  assert.equal(cartao().label, 'Google Gemini (chave paga)', 'sem chave, só o nome');
  delete process.env.YUI_GEMINI_PAGO;
});

console.log('\n── Quem usa ──');
await test('a conversa (pago: true) tenta as gratuitas antes e só então a paga', async () => {
  limparGasto();
  const r = rede({ paga: 'oi pela paga' });
  const out = await roteador(envPago(), r).chat(pedido, { sensitive: true, pago: true });
  assert.equal(out.x_gateway.provider, GEMINI_PAGO);
  assert.ok(r.chamadas.indexOf('paga/gemini-flash-lite-latest') === r.chamadas.length - 1 && r.chamadas.some((c) => c.startsWith('gratis/')));
  const g = rede({ gratis: 'oi de graça', paga: 'não devia' });
  assert.equal((await roteador(envPago(), g).chat(pedido, { pago: true })).x_gateway.provider, 'gemini');
  assert.ok(!g.chamadas.some((c) => c.startsWith('paga')), 'com a gratuita de pé, nada é gasto');
});
await test('quem não pede a paga nunca a gasta: auto, smart e fast do Desktop, das tarefas e do laboratório', async () => {
  for (const model of ['auto', 'smart', 'fast']) {
    const r = rede({ paga: 'não devia' });
    await assert.rejects(roteador(envPago(), r).chat({ ...pedido, model }, { sensitive: true }));
    assert.ok(r.chamadas.length && !r.chamadas.some((c) => c.startsWith('paga')), model);
  }
  // só há modelos "smart" gratuitos: o "fast" cai neles, nunca na paga
  const semRapido = rede({ paga: 'não devia' });
  await assert.rejects(roteador(envPago({ GROQ_API_KEY: '', GEMINI_API_KEY: '', HF_TOKEN: 'hf_falsa_0123456789' }), semRapido).chat({ ...pedido, model: 'fast' }));
  assert.deepEqual(semRapido.chamadas.map((c) => c.split('/')[0]), ['huggingface']);
  const so = roteador(envPago({ GROQ_API_KEY: '', GEMINI_API_KEY: '' }), rede({ paga: 'não devia' }));
  await assert.rejects(so.chat(pedido), (e) => e.status === 503, 'só há a paga e ela não foi pedida: falta provedor');
  assert.throws(() => so.resolve('não-existe'), (e) => e.status === 404);
});
await test('citada pelo nome (o botão Testar e uma lista que o dono escreveu), ela atende; em fluxo, nunca', async () => {
  limparGasto();
  const r = rede({ paga: 'ok' });
  const rt = roteador(envPago(), r);
  assert.equal((await rt.chat({ ...pedido, model: GEMINI_PAGO })).x_gateway.provider, GEMINI_PAGO);
  assert.equal((await rt.chat({ ...pedido, model: `${GEMINI_PAGO}/gemini-flash-latest` })).x_gateway.model, 'gemini-flash-latest');
  const comCombo = roteador(envPago({ YUI_GATEWAY_COMBOS: JSON.stringify({ meu: [`${GEMINI_PAGO}/gemini-flash-latest`] }) }), r);
  assert.equal((await comCombo.chat({ ...pedido, model: 'meu' })).x_gateway.provider, GEMINI_PAGO);
  r.chamadas.length = 0;
  await assert.rejects(rt.chatStream({ ...pedido, model: GEMINI_PAGO }, { pago: true }));
  await assert.rejects(rt.chatStream(pedido, { pago: true }));
  assert.ok(!r.chamadas.some((c) => c.startsWith('paga')), 'sem a conta dos tokens não há como respeitar o teto');
});
await test('é alcançada mesmo quando as gratuitas gastam todas as tentativas, e ganha só UMA a mais', async () => {
  limparGasto();
  const muitas = Array.from({ length: 6 }, (_, i) => `gratis_${i}_0123456789`).join(',');
  const r = rede({ paga: 'cheguei' });
  const out = await roteador(envPago({ GEMINI_API_KEY: '', GEMINI_API_KEYS: muitas }), r).chat(pedido, { pago: true });
  assert.equal(out.x_gateway.provider, GEMINI_PAGO);
  assert.equal(r.chamadas.length, MAX_TENTATIVAS + 1);
  const ruim = rede({});
  await assert.rejects(roteador(envPago({ GEMINI_API_KEY: '', GEMINI_API_KEYS: muitas, GEMINI_PAID_API_KEYS: `${PAGA},${PAGA}_2` }), ruim).chat(pedido, { pago: true }));
  assert.equal(ruim.chamadas.length, MAX_TENTATIVAS + 1, 'a paga também falhou: para por aí');
  const semPaga = rede({});
  await assert.rejects(roteador(envPago({ YUI_GEMINI_PAGO: 'false', GEMINI_API_KEY: '', GEMINI_API_KEYS: muitas }), semPaga).chat(pedido, { pago: true }));
  assert.equal(semPaga.chamadas.length, MAX_TENTATIVAS, 'sem ela, o máximo é o de sempre');
});
await test('a conversa de verdade (AI Manager) pede a paga; a chave não aparece no erro nem na resposta', async () => {
  limparGasto();
  const antes = globalThis.fetch;
  const r = rede({ paga: 'resposta da paga' });
  globalThis.fetch = r.fetchImpl;
  Object.assign(process.env, { YUI_GEMINI_PAGO: 'true', GEMINI_PAID_API_KEYS: PAGA, YUI_GATEWAY_DISABLE: 'pollinations' });
  gw.resetGateway();
  try {
    ai.initAiManager();
    assert.equal(await ai.chat({ prompt: 'oi', system: 'teste', history: [], ctx: { memoryScope: 'personal' }, memoryBlock: '', sensitive: true }), 'resposta da paga');
    assert.equal(criarGastoPago().resumo().conversas, 1);
    // a iniciativa, os comentários soltos, as tarefas de fundo e o chat público da live (isolatedChat) não gastam; a pesquisa pede
    gw.resetGateway();
    const isolada = { prompt: 'oi', system: 'teste', ctx: { memoryScope: 'personal' }, sensitive: true };
    await assert.rejects(ai.isolatedChat(isolada));
    assert.equal(criarGastoPago().resumo().conversas, 1);
    gw.resetGateway();
    assert.equal(await ai.isolatedChat({ ...isolada, pago: true }), 'resposta da paga');
    // a conversa espontânea num servidor (ninguém a chamou) também não
    gw.resetGateway();
    await assert.rejects(ai.chat({ prompt: 'oi', system: 'teste', history: [], ctx: { memoryScope: 'personal' }, memoryBlock: '', sensitive: true, pago: false }));
    assert.equal(criarGastoPago().resumo().conversas, 2);
    assert.match(fs.readFileSync(new URL('../src/handlers/llmHandler.js', import.meta.url), 'utf8'), /options\.chatter === true \|\| options\.isInternalComment === true \? \{ pago: false \}/);
    for (const arq of ['cerebro/pesquisa.js', 'cerebro/conversa.js']) assert.match(fs.readFileSync(new URL(`../src/${arq}`, import.meta.url), 'utf8'), /ai\.isolatedChat\([^\n]*pago: true/, arq);
    for (const arq of ['core/live/ponte.js', 'cerebro/comentario.js', 'cerebro/dmAssuntoLigacoes.js', 'cerebro/sugestaoDeLembrancaLigacoes.js', 'cerebro/tarefas.js']) assert.ok(!/pago: true/.test(fs.readFileSync(new URL(`../src/${arq}`, import.meta.url), 'utf8')), arq);
    assert.ok(!JSON.stringify(gw.getGateway().status()).includes(PAGA));
  } finally {
    globalThis.fetch = antes;
    for (const k of ['YUI_GEMINI_PAGO', 'GEMINI_PAID_API_KEYS', 'YUI_GATEWAY_DISABLE']) delete process.env[k];
    gw.resetGateway();
  }
});

/** A mensagem do botão Testar com este ambiente. */
async function explicar(extra) {
  Object.assign(process.env, extra);
  gw.resetGateway();
  try { return await explainAiFailure(new Error('x'), GEMINI_PAGO, {}); }
  finally { for (const k of Object.keys(extra)) delete process.env[k]; gw.resetGateway(); }
}

console.log('\n── A conta e o teto ──');
await test('carregar a conta do gasto (ou a voz que a usa) não carrega o registrador de logs, que cria a pasta de logs: ele só entra quando há um aviso', () => {
  const raiz = path.resolve(import.meta.dirname, '..', 'src');
  const vistos = new Set();
  const seguir = (arquivo) => {
    if (vistos.has(arquivo)) return;
    vistos.add(arquivo);
    for (const [, alvo] of fs.readFileSync(arquivo, 'utf8').matchAll(/^(?:import|export)\b[^;]*?from '(\.[^']+)'/gm)) seguir(path.resolve(path.dirname(arquivo), alvo));
  };
  seguir(path.join(raiz, 'services', 'tts', 'providers', 'gemini.js'));
  assert.ok(vistos.has(path.join(raiz, 'gateway', 'gastoPago.js')) && vistos.has(path.join(raiz, 'core', 'channel', 'idemPersistente.js')), 'a busca seguiu os arquivos');
  assert.ok(!vistos.has(path.join(raiz, 'utils', 'logger.js')));
});
await test('o preço por modelo, com o raciocínio contado como saída e o desconhecido no mais caro', () => {
  const perto = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} x ${b}`);
  perto(custoDoPedido({ modelo: 'gemini-flash-lite-latest', uso: { prompt_tokens: 1e6, completion_tokens: 0 } }), 0.30);
  perto(custoDoPedido({ modelo: 'gemini-3.5-flash-lite', uso: { prompt_tokens: 0, completion_tokens: 1e6 } }), 2.50);
  perto(custoDoPedido({ modelo: 'gemini-flash-latest', uso: { prompt_tokens: 1e6, completion_tokens: 1e6 } }), 9);
  perto(custoDoPedido({ modelo: 'modelo-novo', uso: { prompt_tokens: 1e6, completion_tokens: 1e6 } }), 24);
  perto(custoDoPedido({ modelo: 'gemini-flash-lite-latest', uso: { prompt_tokens: 1000, completion_tokens: 10, total_tokens: 3000 } }), (1000 * 0.3 + 2000 * 2.5) / 1e6);
  assert.ok(custoDoPedido({ modelo: 'gemini-flash-latest', uso: null, caracteres: { entrada: 30000, saida: 300 } }) > 0.015, 'sem usage, conta pelo texto');
  for (const uso of [null, {}, { prompt_tokens: 'x', completion_tokens: -5 }]) assert.equal(custoDoPedido({ modelo: 'gemini-flash-latest', uso }), 0);
});
await test('o teto: vazio é 10; escrito à mão, nunca fica acima do que o dono escreveu', () => {
  for (const [v, n] of [[undefined, 10], ['', 10], ['15', 15], ['0', 0], ['-3', 0], ['2.50', 2], ['5,99', 5], ['101', 100], ['muito', 1]]) assert.equal(tetoDoMes({ YUI_GEMINI_PAGO_TETO: v }), n, String(v));
  limparGasto();
  assert.equal(criarGastoPago({ env: envPago({ YUI_GEMINI_PAGO_TETO: '0' }) }).pode(), false);
  assert.equal(emDolar(0.4231), 'US$ 0,42');
});
await test('soma no arquivo, só números, e sobrevive ao reinício', async () => {
  limparGasto();
  const r = rede({ paga: 'segredo da resposta' });
  await roteador(envPago(), r).chat({ model: GEMINI_PAGO, messages: [{ role: 'user', content: 'segredo do pedido' }] });
  const texto = fs.readFileSync(ARQ, 'utf8');
  assert.deepEqual(Object.keys(JSON.parse(texto)).sort(), ['conversas', 'falas', 'imagens', 'mes', 'pedidos', 'usd', 'usdVoz', 'version']);
  assert.ok(!/segredo|falsa/.test(texto));
  esquecerGastoParaTeste();
  const g = criarGastoPago({ env: envPago(), agora: () => JANEIRO });
  assert.equal(g.resumo().pedidos, 1);
  assert.ok(Math.abs(g.resumo().usd - (1000 * 0.3 + 100 * 2.5) / 1e6) < 1e-9);
  // outro processo somou no meio: o registro relê antes de gravar
  const outro = JSON.parse(texto);
  fs.writeFileSync(ARQ, JSON.stringify({ ...outro, usd: 3, pedidos: 9 }));
  g.registrar({ modelo: 'gemini-flash-lite-latest', uso: { prompt_tokens: 1e6 } });
  assert.deepEqual([g.resumo().pedidos, g.resumo().usd], [10, 3.3]);
  // e de novo, agora com este processo já tendo a conta dele na memória
  fs.writeFileSync(ARQ, JSON.stringify({ ...outro, usd: 5, pedidos: 20 }));
  g.registrar({ modelo: 'gemini-flash-lite-latest', uso: { prompt_tokens: 1e6 } });
  assert.deepEqual([g.resumo().pedidos, g.resumo().usd], [21, 5.3]);
  // o outro processo alcançou o teto: este para
  fs.writeFileSync(ARQ, JSON.stringify({ ...outro, usd: 12, pedidos: 30 }));
  assert.deepEqual([g.pode(), g.resumo().usd], [false, 12]);
});
await test('o teto alcançado no meio do pedido impede a tentativa paga seguinte', async () => {
  limparGasto();
  const env = envPago({ YUI_GEMINI_PAGO_TETO: '1' });
  const r = rede({ paga: '' }, { prompt_tokens: 1e7 });
  await assert.rejects(roteador(env, r).chat({ ...pedido, model: GEMINI_PAGO }));
  assert.equal(r.chamadas.length, 1);
});
await test('sem usage na resposta, o pedido entra na conta pelo tamanho do texto', async () => {
  limparGasto();
  await roteador(envPago(), rede({ paga: 'uma resposta' }, null)).chat({ ...pedido, model: GEMINI_PAGO });
  const g = criarGastoPago({ env: envPago(), agora: () => JANEIRO }).resumo();
  assert.equal(g.pedidos, 1);
  assert.ok(g.usd > 0);
});
await test('nenhuma livre e a paga no teto: a espera informada é a das gratuitas, não 1 segundo', async () => {
  limparGasto();
  const env = envPago({ YUI_GEMINI_PAGO_TETO: '0' });
  const rt = createRouter({ providers: loadProviders(env).providers, gasto: criarGastoPago({ env, agora: () => JANEIRO }), now: () => JANEIRO, fetchImpl: async () => new Response('{}', { status: 429, headers: { 'retry-after': '600' } }) });
  await assert.rejects(rt.chat(pedido, { pago: true }));
  await assert.rejects(rt.chat(pedido, { pago: true }), (e) => e.status === 503 && e.retryAfter >= 500);
  assert.match(await explicar({ YUI_GEMINI_PAGO: 'true', GEMINI_PAID_API_KEYS: PAGA, YUI_GEMINI_PAGO_TETO: '0' }), /teto do mês/);
  assert.match(await explicar({ YUI_GEMINI_PAGO: 'false', GEMINI_PAID_API_KEYS: PAGA }), /ligue "Chave paga do Gemini"/);
  assert.match(await explicar({ YUI_GEMINI_PAGO: 'true' }), /Falta a chave/);
});
await test('no teto, a paga descansa e o resto segue; o mês vira e ela volta, no fuso do dono', async () => {
  limparGasto();
  const env = envPago({ YUI_GEMINI_PAGO_TETO: '2', YUI_FUSO: 'America/Cuiaba' });
  let hora = Date.UTC(2027, 1, 1, 2); // 31/01, 22:00 em Cuiabá
  const g = criarGastoPago({ env, agora: () => hora });
  g.registrar({ modelo: 'gemini-flash-latest', uso: { prompt_tokens: 0, completion_tokens: 300_000 } });
  assert.deepEqual([g.resumo().mes, g.resumo().usd, g.pode()], ['2027-01', 2.25, false]);
  const r = rede({ paga: 'não devia' });
  const rt = roteador(env, r, () => hora);
  await assert.rejects(rt.chat(pedido, { pago: true }));
  await assert.rejects(rt.chat({ ...pedido, model: GEMINI_PAGO }), (e) => e.status === 503);
  assert.ok(!r.chamadas.some((c) => c.startsWith('paga')));
  assert.equal(rt.status().providers.find((p) => p.id === GEMINI_PAGO).noTeto, true);
  hora += 3 * 3600_000; // 01/02, 01:00
  assert.deepEqual([g.pode(), g.resumo().usd], [true, 0]);
});
await test('resposta vazia também é cobrada; erro do Google não', async () => {
  limparGasto();
  const vazia = roteador(envPago(), rede({ paga: '' }));
  await assert.rejects(vazia.chat({ ...pedido, model: `${GEMINI_PAGO}/gemini-flash-latest` }));
  assert.equal(criarGastoPago({ env: envPago(), agora: () => JANEIRO }).resumo().pedidos, 1);
  await assert.rejects(roteador(envPago(), rede({ paga: 402 })).chat({ ...pedido, model: GEMINI_PAGO }));
  assert.equal(criarGastoPago({ env: envPago(), agora: () => JANEIRO }).resumo().pedidos, 1);
});
await test('cortado pelo prazo: pode ter sido cobrado, então conta como uma resposta cheia', async () => {
  limparGasto();
  const env = envPago();
  const conta = () => criarGastoPago({ env, agora: () => JANEIRO }).resumo();
  const lento = (url, init) => new Promise((_ok, falha) => { init.signal.addEventListener('abort', () => falha(new DOMException('x', 'AbortError'))); });
  const rt = createRouter({ providers: loadProviders(env).providers, fetchImpl: lento, gasto: criarGastoPago({ env, agora: () => JANEIRO }), attemptTimeoutMs: 1000 });
  await assert.rejects(rt.chat({ ...pedido, model: `${GEMINI_PAGO}/gemini-flash-lite-latest`, max_tokens: 4000 }));
  assert.equal(conta().pedidos, 1);
  assert.ok(conta().usd >= 0.01, 'a saída cheia');
  limparGasto();
  await assert.rejects(rt.chat({ ...pedido, model: 'gemini/gemini-flash-lite-latest' }));
  assert.equal(conta().pedidos, 0, 'a gratuita não entra na conta');
  // o 200 chegou e o corpo foi cortado no meio
  const meio = async (url, init) => ({ ok: true, status: 200, headers: new Headers(), text: () => lento(url, init) });
  const rt2 = createRouter({ providers: loadProviders(env).providers, fetchImpl: meio, gasto: criarGastoPago({ env, agora: () => JANEIRO }), attemptTimeoutMs: 1000 });
  await assert.rejects(rt2.chat({ ...pedido, model: `${GEMINI_PAGO}/gemini-flash-lite-latest`, max_tokens: 4000 }));
  assert.equal(conta().pedidos, 1);
});
await test('disco quebrado: a resposta sai e o teto continua valendo pela memória', async () => {
  limparGasto();
  fs.writeFileSync(path.join(pasta, 'bloqueio'), 'um arquivo no lugar da pasta');
  const env = envPago({ YUI_GEMINI_GASTO_FILE: path.join(pasta, 'bloqueio', 'impossivel.json'), YUI_GEMINI_PAGO_TETO: '1' });
  const rt = roteador(env, rede({ paga: 'saiu' }, { prompt_tokens: 4e6 }));
  assert.equal((await rt.chat({ ...pedido, model: GEMINI_PAGO })).choices[0].message.content, 'saiu');
  assert.equal(criarGastoPago({ env, agora: () => JANEIRO }).pode(), false);
});

await test('conta ilegível: a paga para (sem a conta não há teto) e o arquivo não é recomeçado por cima', () => {
  limparGasto();
  fs.writeFileSync(ARQ, 'isto não é json');
  const g = criarGastoPago({ env: envPago(), agora: () => JANEIRO });
  assert.equal(g.pode(), false);
  g.registrar({ modelo: 'x', uso: { prompt_tokens: 10 } });
  assert.equal(fs.readFileSync(ARQ, 'utf8'), 'isto não é json');
  assert.match(linhasDoGasto(envPago())[0], /parada/);
  limparGasto();
  assert.equal(g.pode(), true, 'apagou o arquivo: a conta recomeça');
});

console.log('\n── Imagens ──');
const PNG = `data:image/png;base64,${Buffer.from('imagem falsa').toString('base64')}`;
await test('a visão usa a paga por último, conta como imagem e para no teto', async () => {
  limparGasto();
  const r = rede({ paga: 'um gato' }, { prompt_tokens: 1000, completion_tokens: 100 });
  const antes = visionDeps.fetch;
  visionDeps.fetch = r.fetchImpl;
  Object.assign(process.env, { GEMINI_PAID_API_KEYS: PAGA });
  try {
    assert.equal((await describeImageDataUrls([PNG], 'o que é?', { env: envPago({ YUI_GEMINI_PAGO: 'false' }) })).ok, false, 'desligada, as gratuitas falham e acabou');
    assert.ok(!r.chamadas.some((c) => c.startsWith('paga')));
    r.chamadas.length = 0;
    const out = await describeImageDataUrls([PNG], 'o que é?', { env: envPago() });
    assert.deepEqual([out.ok, out.provider, out.text], [true, GEMINI_PAGO, 'um gato']);
    assert.deepEqual(r.chamadas.map((c) => c.split('/')[0]), ['gratis', 'groq', 'paga']);
    const g = criarGastoPago({ env: envPago() });
    assert.deepEqual([g.resumo().imagens, g.resumo().conversas], [1, 0]);
    visionDeps.fetch = async (url, init) => { if (init.headers.Authorization.includes(PAGA)) throw new DOMException('x', 'TimeoutError'); return r.fetchImpl(url, init); };
    assert.equal((await describeImageDataUrls([PNG], '', { env: envPago() })).ok, false);
    assert.equal(g.resumo().imagens, 2, 'cortada pelo prazo também conta');
    visionDeps.fetch = rede({ paga: '' }).fetchImpl;
    assert.equal((await describeImageDataUrls([PNG], '', { env: envPago() })).ok, false);
    assert.equal(g.resumo().imagens, 3, 'resposta vazia também conta');
    visionDeps.fetch = r.fetchImpl;
    g.registrar({ modelo: 'x', uso: { completion_tokens: 1e6 } });
    r.chamadas.length = 0;
    assert.equal((await describeImageDataUrls([PNG], '', { env: envPago() })).ok, false);
    assert.ok(!r.chamadas.some((c) => c.startsWith('paga')));
  } finally { visionDeps.fetch = antes; delete process.env.GEMINI_PAID_API_KEYS; }
});

console.log('\n── Pela conversa e no diagnóstico ──');
await test('"quanto já gastei do gemini?" é uma pergunta sobre ela; gasto da vida dele não é', () => {
  for (const f of ['quanto já gastei do gemini?', 'Yui, quanto você já gastou da chave paga?', 'quanto falta pro teto do gemini?', 'qual é o gasto do gemini esse mês?', 'a chave paga está ligada?', 'quanto ainda tem de crédito do google?',
    'qual o gasto do gemini?', 'qual o teto do gemini?', 'já bateu o teto do gemini?', 'qual o saldo da chave paga?', 'quanto você está gastando na chave paga?', 'quais os gastos do gemini este mês?', 'o gemini já chegou no teto?', 'você está usando a chave paga?', 'como estão os gastos da api do google?']) {
    assert.equal(detectarPerguntaSobreEla(f)?.tipo, 'gasto', f);
  }
  for (const f of ['quanto gastei no mercado?', 'quanto custa o gemini?', 'quanto sobrou do salário?', 'quanto custa a api do google maps?', 'a chave está ligada?', 'qual o gasto da casa?', 'quanto gastei no google ads?',
    'o gemini está funcionando?', 'o gemini tá ligado?', 'a chave do google está ativa?', 'qual o teto do cartão?', 'bateu o teto da casa?', 'você usa o gemini?', 'qual o saldo da minha conta?', 'a api paga da empresa está ligada?']) {
    assert.notEqual(detectarPerguntaSobreEla(f)?.tipo, 'gasto', f);
  }
});
await test('a resposta traz o gasto, o teto e o aviso de que o saldo de verdade é do Google', () => {
  limparGasto();
  const env = envPago();
  criarGastoPago({ env }).registrar({ modelo: 'gemini-flash-lite-latest', uso: { prompt_tokens: 4e6 } });
  const t = montarRetrato({ tipo: 'gasto', assunto: '' }, { env });
  assert.match(t, /paga do Gemini: ligada\. Neste mês: US\$ 1,20 de um teto de US\$ 10,00, em 1 pedido \(1 de conversa e 0 de imagem\)/);
  assert.match(t, /AI Studio/);
  assert.ok(!t.includes(PAGA));
  assert.match(linhasDoGasto(envPago({ YUI_GEMINI_PAGO: 'false' }))[0], /paga do Gemini: desligada\./);
  assert.match(linhasDoGasto(envPago({ GEMINI_PAID_API_KEYS: '' }))[0], /sem chave cadastrada/);
  assert.match(linhasDoGasto(envPago({ YUI_GATEWAY_DISABLE: GEMINI_PAGO }))[0], /provedor desligado/);
  assert.match(linhasDoGasto(envPago({ YUI_GEMINI_PAGO_TETO: '1' }))[0], /no teto/);
  assert.ok(linhasDasIas({ env }).some((l) => /Chave paga do Gemini: ligada\. Neste mês: US\$/.test(l)));
  assert.ok(linhasDasIas({ env }).some((l) => /Ver imagem.*por último, o Gemini com a chave paga/.test(l)));
  assert.ok(!linhasDasIas({ env: envPago({ YUI_GEMINI_PAGO: 'false' }) }).some((l) => /paga/.test(l)));
});
await test('"quais IAs você usa?" mostra a paga na fila das conversas; só o dono, em conversa privada, recebe o gasto', async () => {
  Object.assign(process.env, { YUI_GEMINI_PAGO: 'true', GEMINI_PAID_API_KEYS: PAGA, YUI_AUTOCONHECIMENTO: 'ativo' });
  gw.resetGateway();
  try {
    const dono = { role: 'OWNER', memoryScope: 'personal' };
    const fala = (ctx, texto) => blocoSobreEla({ ctx, texto, porta: 'teste' });
    const conversas = (await fala(dono, 'quais IAs você usa?')).split('\n').find((l) => /conversa/i.test(l) && /Groq/.test(l));
    assert.match(conversas, /Google Gemini com a chave paga/);
    assert.match(await fala(dono, 'quanto já gastei do gemini?'), /US\$/);
    for (const ctx of [{ role: 'USER', memoryScope: 'personal' }, { role: 'OWNER', memoryScope: 'personal', guildId: '1' }, { role: 'OWNER', memoryScope: 'guild' }]) assert.equal(await fala(ctx, 'quanto já gastei do gemini?'), '');
  } finally { for (const k of ['YUI_GEMINI_PAGO', 'GEMINI_PAID_API_KEYS', 'YUI_AUTOCONHECIMENTO']) delete process.env[k]; gw.resetGateway(); }
});
await test('o diagnóstico mostra a paga como mais um provedor, sem segredo', () => {
  const st = roteador(envPago(), rede({})).status();
  const d = montarDiagnostico({ fontes: { gateway: () => ({ status: st, algumDisponivel: true }) }, env: {} });
  assert.ok(d.ia.provedores.some((p) => p.id === GEMINI_PAGO));
  assert.ok(!JSON.stringify(d).includes(PAGA));
});

fs.rmSync(pasta, { recursive: true, force: true });
console.log(`\n${passed} testes ok`);
