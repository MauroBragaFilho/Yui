// Yui Desktop, 05/12: a VOZ da Yui no app. O serviço do núcleo src/core/audio/falarTexto.js (o MESMO provedor da call: a Leda do Gemini TTS pelo
// OmniRoute, com a limpeza do texto, o filtro de segredos e o corte do manifesto C2PA) e a rota POST /v1/desktop/audio/fala (limites, 400, 422, 429,
// 503, auditoria sem o texto, fora da lista do Funnel). Só dublês: o fetch do provedor é falso (nada sai da máquina, nenhuma cota é gasta) e o
// armazenamento é temporário. Execução: npm run test:desktopfala   (node tests/test-desktop-fala.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-desktop-fala-'));
const DONO = '111111111111111111';
const CHAVE = 'sk-omni-fala-teste-0123456789abcdef';
const SEGREDO = 'sk-SEGREDO-PLANTADO-9f8e7d6c5b4a39281706';
const GATEWAY = JSON.stringify([{ id: 'omniroute', label: 'OmniRoute', baseUrl: 'http://127.0.0.1:20128/v1', apiKeyEnv: 'OMNI_FALA_KEY', models: ['free-stack'], anonymous: true }]);
Object.assign(process.env, {
  DATABASE_DIR: tmp, YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: DONO, YUI_TRUSTED_IDS: '', YUI_MEMORY_ENABLED: 'true', YUI_ALERTS: 'false',
  LOG_LEVEL: 'error', YUI_APPROVALS_FILE: '', YUI_FUSO: 'America/Cuiaba', YUI_DESKTOP: 'ativo', YUI_DESKTOP_LOG: path.join(tmp, 'desktop.jsonl'), YUI_HISTORICO_COMPARTILHADO: 'false',
  YUI_TTS_OMNIROUTE: 'true', YUI_GATEWAY_CUSTOM: GATEWAY, OMNI_FALA_KEY: CHAVE,
});
for (const k of ['YUI_POLICY_MODE', 'YUI_READ_ONLY', 'AI_BACKEND', 'AI_BASE_URL', 'YUI_TTS_OMNIROUTE_MODELO', 'YUI_TTS_OMNIROUTE_VOZ', 'YUI_TTS_OMNIROUTE_ESTILO',
  'YUI_TTS_OMNIROUTE_TETO_DIA', 'YUI_TTS_OMNIROUTE_SENSIVEL', 'YUI_GATEWAY_DISABLE']) delete process.env[k];

const F = await import('../src/core/audio/falarTexto.js');
const { MAX_TEXT_CHARS } = await import('../src/services/tts/providers/omniroute.js');
const { DEFAULT_OMNIROUTE_STYLE } = await import('../src/services/tts/config.js');
const { parseWav } = await import('../src/services/tts/audio.js');
const { initMemory } = await import('../src/core/index.js');
const { buildContext } = await import('../src/core/permissions.js');
const { despacharRotaDesktop, ehRotaDesktopS2 } = await import('../src/core/desktop/rotas.js');
const AP = await import('../src/core/api/acessoPublico.js');
await initMemory();

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`  ok   ${name}`); };

// ── o OmniRoute falso: um WAV de "voz" de 0,5 s com o manifesto C2PA colado no fim do data, como o Gemini manda ──
const u32 = (n, le = true) => { const b = Buffer.alloc(4); if (le) b.writeUInt32LE(n); else b.writeUInt32BE(n); return b; };
function c2pa(bytes = 7600) {
  const jumd = Buffer.concat([u32(25, false), Buffer.from('jumdc2pa'), Buffer.alloc(13)]);
  const fill = Buffer.alloc(bytes, 0x7f);
  const jumb = Buffer.concat([u32(8 + jumd.length + fill.length, false), Buffer.from('jumb'), jumd, fill]);
  return Buffer.concat([Buffer.from('C2PA'), u32(jumb.length), jumb, Buffer.alloc(jumb.length & 1)]);
}
const VOZ = Buffer.alloc(24000); // 0,5 s a 24 kHz mono
for (let i = 0; i < 12000; i++) VOZ.writeInt16LE(Math.round(8000 * Math.sin(i / 8)), i * 2);
function wav(pcm, sampleRate = 24000, canais = 1) {
  const cab = Buffer.alloc(44);
  cab.write('RIFF', 0, 'latin1'); cab.writeUInt32LE(36 + pcm.length, 4); cab.write('WAVE', 8, 'latin1'); cab.write('fmt ', 12, 'latin1');
  cab.writeUInt32LE(16, 16); cab.writeUInt16LE(1, 20); cab.writeUInt16LE(canais, 22); cab.writeUInt32LE(sampleRate, 24);
  cab.writeUInt32LE(sampleRate * canais * 2, 28); cab.writeUInt16LE(canais * 2, 32); cab.writeUInt16LE(16, 34); cab.write('data', 36, 'latin1'); cab.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([cab, pcm]);
}
const DO_GEMINI = wav(Buffer.concat([VOZ, c2pa()]));
const chamadas = [];
let responder = () => new Response(DO_GEMINI, { status: 200, headers: { 'content-type': 'audio/wav' } });
F.falaDeps.fetch = async (url, init) => { chamadas.push({ url: String(url), init, corpo: JSON.parse(init.body) }); return responder(); };
const comResposta = (fn) => { responder = fn; chamadas.length = 0; };
const OK = () => new Response(DO_GEMINI, { status: 200, headers: { 'content-type': 'audio/wav' } });

const linhas = [];
const loggerDoTeste = { info: (m) => linhas.push(String(m)), warn: (m) => linhas.push(String(m)), error: (m) => linhas.push(String(m)), debug: (m) => linhas.push(String(m)) };

// ───────────────────────── o serviço do núcleo ─────────────────────────
console.log('serviço do núcleo (falarTexto)');

await test('a voz é carregada só na hora do uso: nenhum import estático da pasta da voz (a subida da API continua sem TTS)', () => {
  const fonte = fs.readFileSync(new URL('../src/core/audio/falarTexto.js', import.meta.url), 'utf8');
  assert.doesNotMatch(fonte, /^\s*import\s[^(]/m, 'falarTexto.js não pode ter import estático');
  for (const m of ['providers/omniroute.js', 'tts/audio.js', 'tts/config.js']) assert.match(fonte, new RegExp(`import\\('\\.\\./\\.\\./services/${m.startsWith('providers') ? 'tts/' : ''}${m.replace('.', '\\.')}'\\)`));
  assert.equal(F.FALA_MAX_CHARS, MAX_TEXT_CHARS, 'o limite do app é o mesmo do provedor da voz');
});

await test('fala ok: o WAV sai SEM o manifesto C2PA, o pedido é o da call (Leda, estilo, wav) e a chave vai só no cabeçalho', async () => {
  comResposta(OK);
  const r = await F.falarTexto('**Oi**, dono! Veja [o site](https://exemplo.com/x) 🙂\n\n```js\nconsole.log(1)\n```\n- tudo certo.', { logger: loggerDoTeste });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.provedor, 'OmniRoute (Leda)');
  assert.equal(r.segundos, 0.5);
  assert.equal(r.wav.indexOf('C2PA', 0, 'latin1'), -1, 'o C2PA saiu do áudio');
  const lido = parseWav(r.wav);
  assert.deepEqual(lido.pcm, VOZ, 'o áudio é exatamente a voz, sem o ruído do fim');
  assert.equal(lido.sampleRate, 24000); assert.equal(lido.channels, 1);
  assert.equal(chamadas.length, 1);
  const c = chamadas[0];
  assert.equal(c.url, 'http://127.0.0.1:20128/v1/audio/speech');
  assert.equal(c.init.headers.Authorization ?? c.init.headers.authorization, `Bearer ${CHAVE}`);
  assert.equal(c.init.redirect, 'error');
  assert.deepEqual(Object.keys(c.corpo).sort(), ['input', 'model', 'response_format', 'voice']);
  assert.equal(c.corpo.model, 'google/gemini-3.8-flash-tts');
  assert.equal(c.corpo.voice, 'Leda');
  assert.equal(c.corpo.response_format, 'wav');
  assert.equal(c.corpo.input, `${DEFAULT_OMNIROUTE_STYLE}: Oi, dono! Veja o site tudo certo.`, 'sem Markdown, link, emoji nem bloco de código');
  assert.ok(!JSON.stringify(c.corpo).includes(CHAVE), 'a chave nunca vai no corpo');
});

await test('resposta longa: corta no último fim de frase que cabe em 500 caracteres', async () => {
  comResposta(OK);
  const frase = 'Esta é uma frase de teste com umas quarenta letras. ';
  const r = await F.falarTexto(frase.repeat(30));
  assert.equal(r.ok, true);
  const falado = chamadas[0].corpo.input.slice(DEFAULT_OMNIROUTE_STYLE.length + 2);
  assert.ok(falado.length <= 500 && falado.length > 400, String(falado.length));
  assert.ok(falado.endsWith('letras.'), 'termina em fim de frase');
});

await test('motivos sem chamar o Google: vazio, primeira frase longa demais, segredo, voz desligada e sem provedor', async () => {
  comResposta(OK);
  assert.deepEqual(await F.falarTexto('🙂 ** ``` ```'), { ok: false, reason: 'vazio' });
  assert.deepEqual(await F.falarTexto(''), { ok: false, reason: 'vazio' });
  assert.deepEqual(await F.falarTexto(null), { ok: false, reason: 'vazio' });
  assert.deepEqual(await F.falarTexto('palavra '.repeat(80)), { ok: false, reason: 'longo' }, 'sem fim de frase até 500 caracteres');
  assert.deepEqual(await F.falarTexto(`A chave é ${SEGREDO}, guarda.`), { ok: false, reason: 'segredo' });
  assert.equal(chamadas.length, 0, 'nenhum desses chegou ao OmniRoute');
  assert.deepEqual(await F.falarTexto('Oi.', { env: { ...process.env, YUI_TTS_OMNIROUTE: 'false' } }), { ok: false, reason: 'desligada' });
  assert.deepEqual(await F.falarTexto('Oi.', { env: { ...process.env, YUI_GATEWAY_CUSTOM: '[]' } }), { ok: false, reason: 'sem-config' });
  assert.equal(chamadas.length, 0);
  F.esquecerProvedorDaFala();
});

await test('falhas do OmniRoute viram motivo, nunca exceção: 429 = limite, 500, rede caída e WAV ruim = falhou', async () => {
  comResposta(() => new Response('{"error":"quota"}', { status: 429 }));
  assert.deepEqual(await F.falarTexto('Oi, tudo bem?'), { ok: false, reason: 'limite' });
  comResposta(() => new Response('erro', { status: 500 }));
  assert.deepEqual(await F.falarTexto('Oi, tudo bem?'), { ok: false, reason: 'falhou' });
  comResposta(() => { throw new TypeError('fetch failed'); });
  assert.deepEqual(await F.falarTexto('Oi, tudo bem?'), { ok: false, reason: 'falhou' });
  comResposta(() => new Response(Buffer.from('RIFFxxxxWAVElixo'), { status: 200, headers: { 'content-type': 'audio/wav' } }));
  assert.deepEqual(await F.falarTexto('Oi, tudo bem?'), { ok: false, reason: 'falhou' });
  // Só WAV: um MP3 não abre o ffmpeg do bot no núcleo (o getFfmpeg injetado recusa)
  comResposta(() => new Response(Buffer.concat([Buffer.from('ID3'), Buffer.alloc(400, 1)]), { status: 200, headers: { 'content-type': 'audio/mpeg' } }));
  assert.deepEqual(await F.falarTexto('Oi, tudo bem?'), { ok: false, reason: 'falhou' });
});

await test('o log não leva o texto falado nem a chave', async () => {
  linhas.length = 0;
  F.esquecerProvedorDaFala();
  comResposta(OK);
  const r = await F.falarTexto('Frase secreta do dono que não pode ir ao log.', { logger: loggerDoTeste });
  assert.equal(r.ok, true);
  const tudo = linhas.join('\n');
  assert.ok(linhas.length > 0, 'o provedor registra a fala (só números)');
  assert.ok(!/secreta|dono que/.test(tudo), tudo);
  assert.ok(!tudo.includes(CHAVE));
  F.esquecerProvedorDaFala();
});

// ───────────────────────── a rota ─────────────────────────
console.log('rota POST /v1/desktop/audio/fala');

const ctxDe = (aparelhoId, userId = DONO) => ({ ...buildContext({ platform: 'api', userId, isDM: true }), principal: { tipo: 'aparelho', aparelhoId, userId }, canal: 'desktop:owner' });
const CTX_DONO = ctxDe('ap-fala-1');
const AGORA = new Date('2026-12-05T18:00:00Z');
const cfg = { ctx: CTX_DONO, deps: {} };
const srv = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  despacharRotaDesktop({ route: `${req.method} ${url.pathname}`, req, res, url, ctx: cfg.ctx, deps: { ligado: () => true, agora: () => AGORA, cache: { em: 0, valor: null }, servidor: null, montarMemoria: () => '', capturar: () => {}, ...cfg.deps } })
    .then((tratou) => { if (!tratou) { res.writeHead(418); res.end('{}'); } });
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
async function pedir(body, { bruto } = {}) {
  const res = await fetch(`${base}/v1/desktop/audio/fala`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: bruto ?? JSON.stringify(body) });
  const texto = await res.text();
  let json = null; try { json = JSON.parse(texto); } catch { /* vazio */ }
  return { status: res.status, json };
}
const usar = (deps) => { cfg.deps = deps; };
const auditoria = () => (fs.existsSync(process.env.YUI_AUDIT_FILE) ? fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8') : '');
const daFala = () => auditoria().split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l)).filter((l) => (l.action ?? l.evento ?? l.event) === 'desktop.fala');

await test('200: o WAV limpo em base64, formato e segundos; a auditoria leva números, nunca o texto', async () => {
  usar({});
  comResposta(OK);
  const r = await pedir({ texto: 'Dono, o lembrete do dentista ficou para amanhã às nove.' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.formato, 'wav');
  assert.equal(r.json.provedor, 'OmniRoute (Leda)');
  assert.equal(r.json.segundos, 0.5);
  const audio = Buffer.from(r.json.audio, 'base64');
  assert.equal(audio.toString('latin1', 0, 4), 'RIFF');
  assert.equal(audio.indexOf('C2PA', 0, 'latin1'), -1);
  assert.deepEqual(parseWav(audio).pcm, VOZ);
  const ult = daFala().at(-1);
  const dados = ult.details ?? ult.dados ?? ult.data ?? ult;
  assert.equal(dados.resultado, 'ok');
  assert.equal(dados.chars, 55);
  assert.equal(dados.bytes, audio.length);
  assert.ok(!auditoria().includes('dentista'), 'o texto não vai à auditoria');
});

await test('400: sem texto, texto que não é string e texto grande demais; nada chega à voz', async () => {
  let chamou = 0;
  usar({ falar: async () => { chamou += 1; return { ok: false, reason: 'falhou' }; } });
  for (const body of [{}, { texto: '' }, { texto: '   ' }, { texto: 42 }, { texto: 'x'.repeat(40_001) }]) {
    const r = await pedir(body);
    assert.equal(r.status, 400, JSON.stringify(body).slice(0, 40));
    assert.equal(r.json.error.code, 'entrada-invalida');
  }
  assert.equal((await pedir(null, { bruto: '{isso não é json' })).status, 400);
  assert.equal(chamou, 0);
});

await test('422 para o que não tem fala (vazio, longo, segredo) e 503 para a voz indisponível (desligada, sem provedor, cota, falha)', async () => {
  for (const reason of ['vazio', 'longo', 'segredo']) {
    usar({ falar: async () => ({ ok: false, reason }) });
    const r = await pedir({ texto: 'Oi.' });
    assert.equal(r.status, 422, reason);
    assert.equal(r.json.error.code, 'nada-a-falar');
    assert.equal(daFala().at(-1).details?.motivo ?? daFala().at(-1).motivo, reason);
  }
  for (const reason of ['desligada', 'sem-config', 'limite', 'falhou', undefined]) {
    usar({ falar: async () => ({ ok: false, reason }) });
    const r = await pedir({ texto: 'Oi.' });
    assert.equal(r.status, 503, String(reason));
    assert.equal(r.json.error.code, 'fala-indisponivel');
  }
  usar({ falar: async () => { throw new Error('boom'); } });
  assert.equal((await pedir({ texto: 'Oi.' })).status, 503, 'exceção do serviço vira 503, não 500');
});

await test('429: o limite próprio da fala (por aparelho) barra antes de ler o corpo e de chamar a voz', async () => {
  let chamou = 0;
  const vistos = [];
  usar({ limiteDeFala: (chave) => { vistos.push(chave); return true; }, falar: async () => { chamou += 1; return { ok: true, wav: Buffer.from('RIFF') }; } });
  const r = await pedir({ texto: 'Oi.' });
  assert.equal(r.status, 429);
  assert.equal(r.json.error.code, 'muitas-requisicoes');
  assert.deepEqual(vistos, ['ap-fala-1']);
  assert.equal(chamou, 0);
});

await test('a rota é do app (S2) e fica FORA da lista do Funnel: só pelo Tailscale', () => {
  assert.equal(ehRotaDesktopS2('/v1/desktop/audio/fala'), true);
  assert.equal(AP.rotaPublica('POST', '/v1/desktop/audio/fala'), false);
  assert.ok(!AP.ROTAS_PUBLICAS.some((r) => /audio/.test(r.padrao)));
});

srv.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} testes OK`);
