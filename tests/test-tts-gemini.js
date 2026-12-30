// Testes da VOZ COM A CHAVE PAGA (YUI_TTS_GEMINI, desligada): a mesma Leda direto no Google, com teto próprio, e a volta para o OmniRoute quando ela falha.
// Nada chama o Google: o fetch é falso, a chave é inventada e o arquivo do gasto é temporário.
// Execução: npm run test:ttsgemini
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

for (const k of Object.keys(process.env)) if (/^(YUI_TTS|YUI_GEMINI|GEMINI|YUI_GATEWAY|AZURE_SPEECH)/.test(k)) delete process.env[k];
const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-voz-paga-'));
const ARQ = path.join(pasta, 'gasto.json');
process.env.YUI_GEMINI_GASTO_FILE = ARQ;
process.env.YUI_FUSO = 'America/Cuiaba';

const { createGeminiProvider } = await import('../src/services/tts/providers/gemini.js');
const { createOmnirouteProvider } = await import('../src/services/tts/providers/omniroute.js');
const { createEngine } = await import('../src/services/tts/engine.js');
const { getTtsConfig, KNOWN_PROVIDERS, GEMINI_TTS_MODELS } = await import('../src/services/tts/config.js');
const { CHAVES_DA_VOZ, initTts, getTtsStatus, shutdownTts } = await import('../src/services/tts/index.js');
const { criarGastoPago, custoDoPedido, esquecerGastoParaTeste, tetoDaVoz } = await import('../src/gateway/gastoPago.js');
const { CATALOGO } = await import('../src/core/painelConfig.js');
const F = await import('../src/core/audio/falarTexto.js');
const { configDaVoz, linhasDasIas, linhasDoGasto } = await import('../src/core/autoconhecimento/ias.js');
const { CAPACIDADES } = await import('../src/core/autoconhecimento/ficha.js');

let passed = 0;
const test = async (nome, fn) => { limpar(); await fn(); passed += 1; console.log(`  ✔ ${nome}`); };
const limpar = () => { fs.rmSync(ARQ, { force: true }); esquecerGastoParaTeste(); F.esquecerProvedorDaFala(); };

const PAGA = 'paga_falsa_0123456789';
const FRASE = 'Prontinho, já deixei tudo anotado aqui.';
const env = (extra = {}) => ({ YUI_TTS_GEMINI: 'true', YUI_GEMINI_PAGO: 'true', GEMINI_PAID_API_KEYS: PAGA, YUI_GEMINI_GASTO_FILE: ARQ, YUI_FUSO: 'America/Cuiaba', ...extra });
const gastoDe = (e = env()) => criarGastoPago({ env: e }).resumo();

/** Um som de verdade (senoide) de `ms` milissegundos, PCM 24 kHz mono. */
const som = (ms, v = 8000) => { const b = Buffer.alloc(ms * 48); for (let i = 0; i < b.length / 2; i += 1) b.writeInt16LE(Math.round(v * Math.sin(i / 8)), i * 2); return b; };
const evento = (o) => `event: ${o.event_type}\ndata: ${JSON.stringify(o)}\n\n`;
const audio = (pcm) => evento({ event_type: 'step.delta', index: 0, delta: { type: 'audio', data: pcm.toString('base64') } });
const USO = { total_input_tokens: 11, total_output_tokens: 64, total_tokens: 75 };
const fim = (uso = USO) => `${evento({ event_type: 'interaction.completed', interaction: { status: 'completed', usage: uso } })}event: done\ndata: [DONE]\n\n`;
/** Resposta em fluxo, cortada em pedaços de `corte` bytes (no meio das linhas de propósito). */
const fluxo = (texto, { corte = 700, depois = null } = {}) => {
  const b = Buffer.from(texto);
  let i = 0;
  return new Response(new ReadableStream({
    async pull(c) {
      if (i < b.length) { c.enqueue(new Uint8Array(b.subarray(i, i + corte))); i += corte; return; }
      if (depois) await depois(c); else c.close();
    },
  }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
};
const PCM = Buffer.concat([som(200), som(400)]);
const BOA = () => fluxo(evento({ event_type: 'interaction.created', interaction: { status: 'in_progress' } }) + audio(PCM.subarray(0, 9600)) + audio(PCM.subarray(9600)) + fim());

function montar({ responder = BOA, e = env(), ...resto } = {}) {
  const chamadas = [];
  const linhas = [];
  const logger = Object.fromEntries(['info', 'warn', 'error', 'debug'].map((n) => [n, (m) => linhas.push(String(m))]));
  const fetchImpl = async (url, init) => { chamadas.push({ url: String(url), init, corpo: JSON.parse(init.body) }); return responder(chamadas.length, init); };
  return { p: createGeminiProvider({ config: getTtsConfig(e), env: e, logger, fetchImpl, ...resto }), chamadas, linhas, e, logger };
}
const codigo = async (promessa) => { try { await promessa; return 'ok'; } catch (err) { assert.ok(!String(err.message).includes(PAGA)); return err.code; } };

console.log('A. Configuração');
await test('desligada por padrão: nada muda na ordem das vozes; ligada, vai na frente e o caminho de hoje fica de reserva', () => {
  assert.equal(getTtsConfig({}).gemini, false);
  assert.deepEqual(getTtsConfig({ YUI_TTS_OMNIROUTE: 'true', YUI_TTS_CLOUD: 'true' }).providers, ['omniroute', 'edge', 'sapi']);
  assert.deepEqual(getTtsConfig(env({ YUI_TTS_OMNIROUTE: 'true', YUI_TTS_CLOUD: 'true' })).providers, ['gemini', 'omniroute', 'edge', 'sapi']);
  assert.deepEqual(getTtsConfig(env()).providers, ['gemini', 'sapi']);
  assert.ok(KNOWN_PROVIDERS.includes('gemini'));
});
await test('modelo: só os dois do Google, e qualquer outra coisa vira o Flash; a voz e a regra do texto sensível são as do OmniRoute', () => {
  for (const [v, m] of [[undefined, 'gemini-3.8-flash-tts'], ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-lite-tts'], ['google/gemini-3.8-flash-tts', 'gemini-3.8-flash-tts'], ['outro"modelo', 'gemini-3.8-flash-tts']]) assert.equal(getTtsConfig(env({ YUI_TTS_GEMINI_MODELO: v })).geminiModel, m);
  const c = getTtsConfig(env({ YUI_TTS_OMNIROUTE_VOZ: 'Kore', YUI_TTS_OMNIROUTE_SENSIVEL: 'true' }));
  assert.deepEqual([c.geminiVoice, c.geminiSensitive, getTtsConfig(env()).geminiSensitive], ['Kore', true, false]);
});
await test('no painel: desligada, com teto de 5 dólares, e ligar religa a voz sem reiniciar a Yui', () => {
  const de = (chave) => CATALOGO.find((c) => c.chave === chave);
  assert.deepEqual([de('YUI_TTS_GEMINI').padrao, de('YUI_TTS_GEMINI_TETO').padrao, de('YUI_TTS_GEMINI_MODELO').opcoes], ['false', '5', [...GEMINI_TTS_MODELS]]);
  for (const k of ['YUI_TTS_GEMINI', 'YUI_TTS_GEMINI_MODELO']) { assert.equal(de(k).reinicio, false); assert.ok(CHAVES_DA_VOZ.includes(k) && F.CHAVES_DA_FALA_DO_APP.includes(k), k); }
});

console.log('B. O pedido e o áudio');
await test('manda só o texto, em fluxo e sem guardar no Google, com a chave só no cabeçalho; junta o áudio cortado em pedaços', async () => {
  const { p, chamadas, linhas } = montar();
  const r = await p.synth(FRASE, { sensitive: false });
  assert.deepEqual([r.sampleRate, r.channels], [24000, 1]);
  assert.ok(r.pcm.equals(PCM), 'o áudio inteiro, na ordem, sem um byte a mais');
  const { url, init, corpo } = chamadas[0];
  assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
  assert.deepEqual([init.headers['x-goog-api-key'], init.redirect], [PAGA, 'error']);
  assert.deepEqual(corpo, { model: 'gemini-3.8-flash-tts', stream: true, store: false, input: [{ type: 'user_input', content: [{ type: 'text', text: FRASE }] }], response_format: { type: 'audio' }, generation_config: { speech_config: [{ voice: 'Leda' }] } });
  assert.match(linhas.join('\n'), /\[TTS\] Gemini: caracteres=39 ms_primeiro=\d+ ms_total=\d+/);
  assert.ok(!linhas.join('\n').includes('anotado') && !linhas.join('\n').includes(PAGA));
});
await test('fala sensível: nem o tamanho do texto vai ao log', async () => {
  const { p, linhas } = montar();
  await p.synth(FRASE);
  assert.match(linhas.join('\n'), /caracteres=- /);
});
await test('o texto é limpo como no OmniRoute (Markdown, emoji, link), e as marcas de voz do Gemini ficam', async () => {
  const { p, chamadas } = montar();
  await p.synth('**Oi!** 😀 veja https://exemplo.com <laugh> `tchau`', { sensitive: false });
  assert.equal(chamadas[0].corpo.input[0].content[0].text, 'Oi! veja <laugh> tchau');
});
await test('se um dia o fluxo vier com cabeçalho WAV, o som sai sem ele', async () => {
  const { encodeWav } = await import('../src/services/tts/audio.js');
  const { p } = montar({ responder: () => fluxo(audio(encodeWav({ pcm: PCM, sampleRate: 24000, channels: 1 })) + fim()) });
  assert.ok((await p.synth(FRASE)).pcm.equals(PCM));
});
await test('segredo, texto vazio e frase longa demais nunca saem do computador nem gastam', async () => {
  const { p, chamadas } = montar();
  assert.equal(await codigo(p.synth('A chave é sk-SEGREDO-PLANTADO-9f8e7d6c5b4a39281706, guarda.')), 'GEMINI_SECRET');
  assert.equal(await codigo(p.synth('😀 ``` ```')), 'GEMINI_EMPTY');
  assert.equal(await codigo(p.synth('palavra '.repeat(80))), 'GEMINI_TOO_LONG');
  assert.deepEqual([chamadas.length, gastoDe().falas], [0, 0]);
});

console.log('C. Falhas');
await test('cada erro do Google vira um código, sem gastar e sem levar a mensagem dele ao log', async () => {
  for (const [status, esperado] of [[400, 'GEMINI_HTTP'], [401, 'GEMINI_AUTH'], [402, 'GEMINI_SALDO'], [403, 'GEMINI_AUTH'], [429, 'GEMINI_RATE'], [500, 'GEMINI_HTTP']]) {
    const { p, linhas } = montar({ responder: () => new Response(`{"error":{"message":"detalhe interno ${PAGA}"}}`, { status }) });
    assert.equal(await codigo(p.synth(FRASE)), esperado);
    assert.match(linhas.join('\n'), new RegExp(`codigo=${esperado} status=${status}`));
    assert.ok(!linhas.join('\n').includes('detalhe'));
  }
  const { p } = montar({ responder: () => { throw new TypeError('fetch failed'); } });
  assert.equal(await codigo(p.synth(FRASE)), 'GEMINI_NETWORK');
  assert.equal(gastoDe().falas, 0);
});
await test('frase pela metade não é tocada: fluxo que acaba antes do fim, erro no meio e conexão que cai; o que saiu entra na conta', async () => {
  const casos = [
    ['GEMINI_INCOMPLETE', () => fluxo(audio(PCM))],
    ['GEMINI_STREAM', () => fluxo(audio(PCM) + evento({ event_type: 'error', error: { code: 'gateway_timeout', message: 'x' } }))],
    ['GEMINI_NETWORK', () => fluxo(audio(PCM), { depois: async (c) => c.error(new Error('caiu')) })],
  ];
  for (const [i, [esperado, responder]] of casos.entries()) {
    assert.equal(await codigo(montar({ responder }).p.synth(FRASE)), esperado);
    assert.equal(gastoDe().falas, i + 1);
  }
});
await test('o Google avisa que terminou, mas falhou ou parou antes: também é frase pela metade', async () => {
  for (const status of ['failed', 'incomplete', 'cancelled']) assert.equal(await codigo(montar({ responder: () => fluxo(audio(PCM) + evento({ event_type: 'interaction.completed', interaction: { status, usage: USO } })) }).p.synth(FRASE)), 'GEMINI_INCOMPLETE', status);
  assert.equal(gastoDe().falas, 3);
});
await test('a última linha sem quebra também é lida; recibo sem números conta como uma fala cheia, nunca como zero', async () => {
  for (const interaction of [{ status: 'completed' }, { status: 'completed', usage: {} }]) {
    limpar();
    const r = await montar({ responder: () => fluxo(audio(PCM) + `data: ${JSON.stringify({ event_type: 'interaction.completed', interaction })}`) }).p.synth(FRASE);
    assert.ok(r.pcm.equals(PCM));
    assert.ok(gastoDe().usdVoz > custoDoPedido({ modelo: 'gemini-3.8-flash-tts', uso: { completion_tokens: USO.total_output_tokens } }), 'erra para cima');
  }
});
await test('sem áudio e áudio mudo são falha', async () => {
  assert.equal(await codigo(montar({ responder: () => fluxo(fim()) }).p.synth(FRASE)), 'GEMINI_EMPTY');
  assert.equal(await codigo(montar({ responder: () => fluxo(audio(Buffer.alloc(9600)) + fim()) }).p.synth(FRASE)), 'GEMINI_SILENT');
});
// (o prazo do Node não segura o processo de pé: o temporizador daqui segura)
const pendurada = (init) => new Promise((_ok, erro) => { const t = setTimeout(() => {}, 5000); init.signal.addEventListener('abort', () => { clearTimeout(t); erro(new DOMException('aborted', 'AbortError')); }, { once: true }); });
await test('prazo estourado e interrupção: param o pedido na hora e contam como uma fala cheia', async () => {
  const lento = montar({ responder: (_n, init) => pendurada(init) });
  assert.equal(await codigo(lento.p.synth(FRASE, { timeoutMs: 60 })), 'GEMINI_TIMEOUT');
  const ctl = new AbortController();
  const outra = montar({ responder: (_n, init) => pendurada(init) });
  const p = codigo(outra.p.synth(FRASE, { signal: ctl.signal }));
  setTimeout(() => ctl.abort(), 20);
  assert.equal(await p, 'ABORTED');
  assert.equal(outra.linhas.length, 0, 'interromper não é falha: nada no log');
  const g = gastoDe();
  assert.equal(g.falas, 2);
  assert.ok(g.usdVoz > 2 * custoDoPedido({ modelo: 'gemini-3.8-flash-tts', uso: { prompt_tokens: USO.total_input_tokens, completion_tokens: USO.total_output_tokens } }), 'a conta erra para cima');
  assert.equal(await codigo(outra.p.synth(FRASE, { signal: ctl.signal })), 'ABORTED');
  assert.deepEqual([outra.chamadas.length, gastoDe().falas], [1, 2], 'já interrompida: nem sai');
});

console.log('D. O dinheiro');
await test('o preço é o do áudio, não o do texto: um minuto de fala sai por US$ 0,027 no Flash e US$ 0,018 no Flash-Lite', () => {
  const minuto = { prompt_tokens: 0, completion_tokens: 1500 };
  assert.equal(custoDoPedido({ modelo: 'gemini-3.8-flash-tts', uso: minuto }), 0.027);
  assert.equal(custoDoPedido({ modelo: 'gemini-3.8-flash-lite-tts', uso: minuto }), 0.018);
  assert.equal(custoDoPedido({ modelo: 'gemini-flash-lite-latest', uso: minuto }), 0.00375, 'as conversas seguem com o preço delas');
});
await test('cada fala entra na conta do mês e na da voz, pelos números que o Google manda', async () => {
  await montar().p.synth(FRASE);
  const g = gastoDe();
  assert.deepEqual([g.pedidos, g.falas, g.conversas, g.imagens], [1, 1, 0, 0]);
  assert.equal(g.usd, 0.001163);
  assert.equal(g.usdVoz, g.usd);
  criarGastoPago({ env: env() }).registrar({ modelo: 'gemini-flash-latest', uso: { prompt_tokens: 1e6 } });
  assert.deepEqual([gastoDe().usd, gastoDe().usdVoz], [1.501163, 0.001163]);
});
await test('no teto da voz, só a voz para; no teto do mês, tudo para', async () => {
  const e = env({ YUI_TTS_GEMINI_TETO: '1' });
  const { p, chamadas } = montar({ e });
  assert.equal(p.gate.enabled(), true);
  criarGastoPago({ env: e }).registrar({ modelo: 'gemini-3.8-flash-tts', uso: { completion_tokens: 60_000 }, origem: 'voz' });
  assert.equal(p.gate.enabled(), false);
  assert.equal(await codigo(p.synth(FRASE)), 'GEMINI_TETO');
  assert.deepEqual([criarGastoPago({ env: e }).pode(), criarGastoPago({ env: e }).pode('voz')], [true, false], 'as conversas seguem');
  assert.equal(chamadas.length, 0);
  limpar();
  criarGastoPago({ env: e }).registrar({ modelo: 'gemini-flash-latest', uso: { prompt_tokens: 7e6 } });
  assert.equal(p.gate.enabled(), false, 'as conversas gastaram o mês');
});
await test('o teto da voz: 5 sem nada escrito; 0 não gasta; o que não é número vale 1', () => {
  for (const [v, n] of [[undefined, 5], ['', 5], ['3', 3], ['0', 0], ['2,90', 2], ['muito', 1], ['900', 100]]) assert.equal(tetoDaVoz({ YUI_TTS_GEMINI_TETO: v }), n, String(v));
});
await test('uma conta gravada antes da voz existir continua valendo', () => {
  const mes = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Cuiaba', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);
  fs.writeFileSync(ARQ, JSON.stringify({ version: 1, mes, usd: 2.5, pedidos: 9, conversas: 8, imagens: 1 }));
  const g = gastoDe();
  assert.deepEqual([g.usd, g.usdVoz, g.falas, g.conversas], [2.5, 0, 0, 8]);
});

console.log('E. A porta e a reserva');
await test('a porta só abre com as duas chaves ligadas, a chave cadastrada e o provedor ativo; texto sensível só com a exceção', () => {
  assert.equal(montar().p.gate.enabled(), true);
  for (const extra of [{ YUI_TTS_GEMINI: 'false' }, { YUI_GEMINI_PAGO: 'false' }, { GEMINI_PAID_API_KEYS: '' }, { YUI_GATEWAY_DISABLE: 'gemini-pago' }, { YUI_TTS_GEMINI_TETO: '0' }, { YUI_GEMINI_PAGO_TETO: '0' }]) assert.equal(montar({ e: env(extra) }).p.gate.enabled(), false, JSON.stringify(extra));
  assert.equal(montar().p.gate.allowsSensitive(), false);
  assert.equal(montar({ e: env({ YUI_TTS_OMNIROUTE_SENSIVEL: 'true' }) }).p.gate.allowsSensitive(), true);
});
/** Um provedor falso que fala, ou falha quando `cai()` diz. */
const falso = (name, { voz, cai = () => false, local = false } = {}) => { const p = { name, local, voz, n: 0, gate: local ? undefined : { enabled: () => true, allowsSensitive: () => true }, probe: async () => ({ ok: true, detail: '' }), synth: async () => { p.n += 1; if (cai()) throw Object.assign(new Error('x'), { code: 'CAIU' }); return { pcm: som(200), sampleRate: 24000, channels: 1 }; } }; return p; };
const motor = (providers) => createEngine({ providers, config: { ...getTtsConfig({}), providers: providers.map((p) => p.name) }, env: {} });
await test('falhou na 1ª frase: o OmniRoute fala; ele não volta para a chave paga no meio da resposta', async () => {
  const [g, o, s] = [falso('gemini', { voz: 'v', cai: () => g.n === 1 }), falso('omniroute', { voz: 'v' }), falso('sapi', { local: true })];
  const m = motor([g, o, s]);
  const sticky = {};
  for (let i = 0; i < 3; i += 1) assert.equal((await m.synthesize('Oi.', { sensitive: false, sticky })).provider, 'omniroute');
  assert.equal(g.n, 1);
});
await test('caiu no meio da resposta: a mesma voz continua pelo OmniRoute, em vez de a Yui se calar; voz diferente não assume', async () => {
  let caiu = false;
  const [g, o, s] = [falso('gemini', { voz: 'v', cai: () => caiu }), falso('omniroute', { voz: 'v' }), falso('sapi', { local: true })];
  const m = motor([g, o, s]);
  const sticky = {};
  assert.equal((await m.synthesize('Um.', { sensitive: false, sticky })).provider, 'gemini');
  caiu = true;
  assert.equal((await m.synthesize('Dois.', { sensitive: false, sticky })).provider, 'omniroute');
  assert.equal((await m.synthesize('Três.', { sensitive: false, sticky })).provider, 'omniroute');
  assert.deepEqual([g.n, o.n, s.n], [2, 2, 0]);
  const [g2, o2, s2] = [falso('gemini', { voz: 'v', cai: () => g2.n > 1 }), falso('omniroute', { voz: 'outra' }), falso('sapi', { local: true })];
  const m2 = motor([g2, o2, s2]);
  const sticky2 = {};
  await m2.synthesize('Um.', { sensitive: false, sticky: sticky2 });
  assert.equal(await m2.synthesize('Dois.', { sensitive: false, sticky: sticky2 }), null);
  assert.deepEqual([o2.n, s2.n], [0, 0]);
});
await test('Google travado na 1ª frase: desiste em 6 s e sobra prazo para o OmniRoute falar com a mesma voz', async () => {
  let t = 1_000_000;
  const prazos = {};
  const g = { ...falso('gemini', { voz: 'v' }), synth: async (_x, o) => { prazos.gemini = o.timeoutMs; t += o.timeoutMs; throw Object.assign(new Error('x'), { code: 'GEMINI_TIMEOUT' }); } };
  const o = falso('omniroute', { voz: 'v' });
  const falar = o.synth;
  o.synth = async (x, op) => { prazos.omniroute = op.timeoutMs; return falar(x, op); };
  const m = createEngine({ providers: [g, o, falso('sapi', { local: true })], config: { ...getTtsConfig({}), providers: ['gemini', 'omniroute', 'sapi'] }, env: {}, now: () => t });
  assert.equal((await m.synthesize('Oi.', { sensitive: false, sticky: {} })).provider, 'omniroute');
  assert.equal(prazos.gemini, 6000);
  assert.ok(prazos.omniroute >= 7000, `sobrou ${prazos.omniroute}`);
});
await test('limite do Google com a espera ligada: a frase seguinte nem tenta a chave paga', async () => {
  const [g, o] = [falso('gemini', { voz: 'v' }), falso('omniroute', { voz: 'v' })];
  g.synth = async () => { g.n += 1; throw Object.assign(new Error('x'), { code: 'GEMINI_RATE' }); };
  const m = createEngine({ providers: [g, o], config: { ...getTtsConfig({ YUI_TTS_ESPERA_429_S: '60' }), providers: ['gemini', 'omniroute'] }, env: {} });
  for (let i = 0; i < 3; i += 1) assert.equal((await m.synthesize('Oi.', { sensitive: false, sticky: {} })).provider, 'omniroute');
  assert.equal(g.n, 1);
});
await test('a porta fechou no meio (teto): a mesma voz continua', async () => {
  let aberta = true;
  const [g, o] = [falso('gemini', { voz: 'v' }), falso('omniroute', { voz: 'v' })];
  g.gate.enabled = () => aberta;
  const m = motor([g, o]);
  const sticky = {};
  await m.synthesize('Um.', { sensitive: false, sticky });
  aberta = false;
  assert.equal((await m.synthesize('Dois.', { sensitive: false, sticky })).provider, 'omniroute');
});
await test('os dois provedores de verdade dizem ter a mesma voz, e só com a mesma configuração de voz', () => {
  const de = (e) => [createGeminiProvider({ config: getTtsConfig(e), env: e }).voz, createOmnirouteProvider({ config: getTtsConfig(e), env: e }).voz];
  assert.deepEqual(de(env()), ['gemini:Leda', 'gemini:Leda']);
  assert.equal(de(env({ YUI_TTS_OMNIROUTE_MODELO: 'openai/tts-1' }))[1], undefined, 'outro modelo não é a mesma voz');
});
await test('o serviço de voz sobe com ela na frente e mostra isso no log, sem a chave', async () => {
  const linhas = [];
  const logger = Object.fromEntries(['info', 'warn', 'error', 'debug'].map((n) => [n, (m) => linhas.push(String(m))]));
  const manager = { warmup: async () => true, dispose: () => true, disposeAll() {}, getStatus: () => ({ count: 0, guilds: [] }), interrupt: () => false };
  await initTts({ client: null, deps: { isOpusAvailable: () => true }, overrides: { env: env({ YUI_TTS_OMNIROUTE: 'true', YUI_TTS_PROVIDERS: 'gemini,omniroute' }), manager, logger } });
  try {
    assert.deepEqual(getTtsStatus().engine.chain, ['gemini', 'omniroute']);
    assert.match(linhas.join('\n'), /gemini=ligado \(gemini-3\.8-flash-tts\)/);
    assert.ok(!linhas.join('\n').includes(PAGA) && !JSON.stringify(getTtsStatus()).includes(PAGA));
  } finally { await shutdownTts(); }
  linhas.length = 0;
  await initTts({ client: null, deps: { isOpusAvailable: () => true }, overrides: { env: env({ YUI_TTS_OMNIROUTE: 'true', YUI_TTS_PROVIDERS: 'omniroute' }), manager, logger } });
  try {
    assert.match(linhas.join('\n'), /"gemini" não está em YUI_TTS_PROVIDERS/, 'a lista escrita à mão vale, e o log avisa');
    assert.doesNotMatch(linhas.join('\n'), /gemini=ligado/);
  } finally { await shutdownTts(); }
});

console.log('F. A fala do Desktop e do celular');
const GATEWAY = JSON.stringify([{ id: 'omniroute', label: 'OmniRoute', baseUrl: 'http://127.0.0.1:20128/v1', apiKeyEnv: 'OMNI_KEY', models: ['free-stack'], anonymous: true }]);
const envApp = (extra = {}) => env({ YUI_TTS_OMNIROUTE: 'true', YUI_GATEWAY_CUSTOM: GATEWAY, OMNI_KEY: 'sk-omni-falsa-0123456789', ...extra });
const doApp = [];
async function noApp(e, { google = BOA } = {}) {
  const { encodeWav } = await import('../src/services/tts/audio.js');
  const idas = [];
  F.esquecerProvedorDaFala();
  F.falaDeps.fetch = async (url) => { const direto = String(url).includes('googleapis'); idas.push(direto ? 'google' : 'omniroute'); return direto ? google() : new Response(encodeWav({ pcm: som(500), sampleRate: 24000, channels: 1 }), { status: 200, headers: { 'content-type': 'audio/wav' } }); };
  try { return { r: await F.falarTexto(FRASE, { env: e, logger: { info: (m) => doApp.push(m), warn: (m) => doApp.push(m) } }), idas }; } finally { F.falaDeps.fetch = null; }
}
await test('ligada, a fala vai direto ao Google; se ele falhar, o OmniRoute assume', async () => {
  const a = await noApp(envApp());
  assert.deepEqual([a.r.ok, a.r.provedor, a.idas, a.r.segundos], [true, 'Gemini (Leda)', ['google'], 0.6]);
  assert.match(doApp.join('\n'), /Gemini: caracteres=- /, 'no app toda fala é tratada como sensível');
  const b = await noApp(envApp(), { google: () => new Response('', { status: 429 }) });
  assert.deepEqual([b.r.ok, b.r.provedor, b.idas], [true, 'OmniRoute (Leda)', ['google', 'omniroute']]);
});
await test('desligada, sem chave, no teto ou fora da lista escrita à mão, nada muda: só o OmniRoute é chamado', async () => {
  for (const extra of [{ YUI_TTS_GEMINI: 'false' }, { YUI_GEMINI_PAGO: 'false' }, { GEMINI_PAID_API_KEYS: '' }, { YUI_TTS_GEMINI_TETO: '0' }, { YUI_TTS_PROVIDERS: 'omniroute,sapi' }]) assert.deepEqual((await noApp(envApp(extra))).idas, ['omniroute'], JSON.stringify(extra));
});
await test('só com a chave paga (OmniRoute desligado) também fala, e a falha dela vira motivo', async () => {
  assert.equal((await noApp(envApp({ YUI_TTS_OMNIROUTE: 'false' }))).r.ok, true);
  assert.deepEqual((await noApp(envApp({ YUI_TTS_OMNIROUTE: 'false' }), { google: () => new Response('', { status: 429 }) })).r, { ok: false, reason: 'limite' });
  assert.deepEqual((await noApp(envApp({ YUI_TTS_OMNIROUTE: 'false', YUI_TTS_GEMINI_TETO: '0' }))).r, { ok: false, reason: 'desligada' });
});

console.log('G. O que ela sabe sobre isso');
await test('perguntada, ela diz por onde fala agora e quanto a voz gastou', async () => {
  const voz = async (e) => linhasDasIas({ env: e, tts: await configDaVoz(e) }).find((l) => l.startsWith('- Voz'));
  assert.match(await voz(envApp()), /direto no Google com a chave paga, modelo gemini-3\.8-flash-tts, voz Leda; reserva: OmniRoute/);
  assert.match(await voz(envApp({ YUI_TTS_GEMINI_TETO: '0' })), /pelo OmniRoute, modelo google\/gemini-3\.8-flash-tts/, 'no teto, fala do caminho que vale');
  for (const extra of [{ YUI_TTS_GEMINI: 'false' }, { YUI_TTS_PROVIDERS: 'omniroute,sapi' }]) assert.match(await voz(envApp(extra)), /pelo OmniRoute/);
  await montar().p.synth(FRASE);
  assert.match(linhasDoGasto(env())[0], /1 pedido \(0 de conversa, 0 de imagem e 1 de voz, que gastou US\$ 0,00 do teto dela, de US\$ 5,00\)/);
});
await test('a ficha só conta a voz mais rápida quando ela vale mesmo: ligada, com a chave cadastrada e na frente da ordem', () => {
  const voz = CAPACIDADES.find((c) => c.id === 'voz');
  for (const extra of [{}, { YUI_TTS_PROVIDERS: 'gemini,omniroute' }]) assert.match(voz.faz(env(extra)), /mais depressa pela chave paga do dono, até o teto/);
  for (const extra of [{ YUI_TTS_GEMINI: 'false' }, { YUI_GEMINI_PAGO: 'false' }, { GEMINI_PAID_API_KEYS: '' }, { YUI_GATEWAY_DISABLE: 'gemini-pago' }, { YUI_TTS_PROVIDERS: 'omniroute,sapi' }]) assert.doesNotMatch(voz.faz(env(extra)), /chave paga/);
});

fs.rmSync(pasta, { recursive: true, force: true });
console.log(`\n${passed} testes ok`);
