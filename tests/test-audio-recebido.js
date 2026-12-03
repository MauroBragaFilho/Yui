// Áudio recebido (03/12): o sttService com o formato real (nome, contentType e mimeType certos; Wit.ai e Gemini só nos formatos que aceitam; prazo da Groq
// proporcional ao tamanho; sem mimeType tudo igual a antes, que é o caso da call de voz e do rádio) e o módulo src/services/audioRecebido.js.
// Só dublês: o axios é trocado por um falso (nenhum provedor real, nenhuma rede) e as chaves são de mentira.
// Execução: npm run test:audiorecebido   (node tests/test-audio-recebido.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-audio-recebido-'));
process.chdir(tmp); // o dotenv do sttService procura o .env na pasta atual: aqui não há nenhum
Object.assign(process.env, {
  LOG_LEVEL: 'error', GROQ_API_KEY: 'gsk_test_key_123456789', WITAI_TOKEN: 'wit_test_token_123456789', GEMINI_API_KEY: 'gem_test_key_123456789',
  HF_TOKEN: 'hf_test_token_123456789', OPENAI_API_KEY: 'sk_test_key_123456789', LOCAL_STT_URL: 'http://127.0.0.1:9/stt',
});
delete process.env.WIT_AI_KEY; delete process.env.OPENAI_STT_KEY; delete process.env.WHISPER_LOCAL_URL;

const { default: axios } = await import('axios');
const stt = await import('../src/services/sttService.js');
const A = await import('../src/services/audioRecebido.js');
const { logger } = await import('../src/utils/logger.js');

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`  ok   ${name}`); };

/** Troca o axios.post por um falso: `responder(url, corpo, cfg)` devolve { data } ou lança { response: { status } }. Devolve as chamadas anotadas. */
function axiosFalso(responder) {
  const chamadas = [];
  axios.post = async (url, corpo, cfg) => {
    const c = { url, corpo, cfg, host: new URL(url).host };
    chamadas.push(c);
    return responder(c, chamadas.length);
  };
  return chamadas;
}
const erroHttp = (status) => Object.assign(new Error(`HTTP ${status}`), { response: { status, data: {} } });
const textoDoForm = (corpo) => corpo.getBuffer().toString('latin1');
const BUF = Buffer.from('audio-de-mentira');

console.log('sttService: o formato real');

await test('sem mimeType: tudo igual a antes (speech.wav, audio/wav, prazo de 10 s na Groq, Groq primeiro e Wit.ai em seguida)', async () => {
  const chamadas = axiosFalso((c) => { if (c.host.includes('groq')) throw erroHttp(500); return { data: '{"text":"oi do wit"}' }; });
  const r = await stt.transcribeAudio(BUF);
  assert.equal(r, 'oi do wit');
  assert.deepEqual(chamadas.map((c) => c.host), ['api.groq.com', 'api.wit.ai']);
  const g = textoDoForm(chamadas[0].corpo);
  assert.match(g, /filename="speech\.wav"/); assert.match(g, /Content-Type: audio\/wav/);
  assert.equal(chamadas[0].cfg.timeout, 10000);
  assert.equal(chamadas[1].cfg.headers['Content-Type'], 'audio/wav');
  // um buffer grande sem mimeType continua com os 10 s de sempre (a call de voz e o rádio não mudam)
  const grande = axiosFalso(() => ({ data: { text: 'ok' } }));
  await stt.transcribeAudio(Buffer.alloc(20 * 1024 * 1024), 'x.wav');
  assert.equal(grande[0].cfg.timeout, 10000);
});

await test('com mimeType webm: a Groq recebe audio.webm e audio/webm; o Wit.ai e o Gemini são pulados (não aceitam); o HuggingFace leva o content-type certo', async () => {
  const chamadas = axiosFalso((c) => { if (c.host.includes('groq')) throw erroHttp(500); return { data: { text: 'veio do hf' } }; });
  const r = await stt.transcribeAudio(BUF, 'audio.webm', { mimeType: 'audio/webm' });
  assert.equal(r, 'veio do hf');
  assert.deepEqual(chamadas.map((c) => c.host), ['api.groq.com', 'router.huggingface.co']);
  const g = textoDoForm(chamadas[0].corpo);
  assert.match(g, /filename="audio\.webm"/); assert.match(g, /Content-Type: audio\/webm/);
  assert.equal(chamadas[1].cfg.headers['Content-Type'], 'audio/webm');
});

await test('Wit.ai: mp3 vai como audio/mpeg3 e ogg como audio/ogg; m4a e flac pulam o Wit.ai', async () => {
  for (const [mime, esperado] of [['audio/mpeg', 'audio/mpeg3'], ['audio/ogg', 'audio/ogg']]) {
    const chamadas = axiosFalso((c) => { if (c.host.includes('groq')) throw erroHttp(500); return { data: '{"text":"wit"}' }; });
    assert.equal(await stt.transcribeAudio(BUF, 'audio.x', { mimeType: mime }), 'wit');
    assert.equal(chamadas[1].host, 'api.wit.ai'); assert.equal(chamadas[1].cfg.headers['Content-Type'], esperado);
  }
  for (const mime of ['audio/mp4', 'audio/flac', 'audio/aac']) {
    const chamadas = axiosFalso(() => { throw erroHttp(500); });
    await stt.transcribeAudio(BUF, 'audio.x', { mimeType: mime });
    assert.ok(!chamadas.some((c) => c.host === 'api.wit.ai'), mime);
  }
});

await test('Gemini: o mimeType certo no corpo (ogg e aac aceitos; aac também é pulado pela Groq, que não o aceita)', async () => {
  const chamadas = axiosFalso((c) => { if (c.host.includes('generativelanguage')) return { data: { candidates: [{ content: { parts: [{ text: 'veio do gemini' }] } }] } }; throw erroHttp(500); });
  assert.equal(await stt.transcribeAudio(BUF, 'audio.aac', { mimeType: 'audio/aac' }), 'veio do gemini');
  assert.ok(!chamadas.some((c) => c.host === 'api.groq.com'), 'a Groq não aceita aac puro');
  const g = chamadas.find((c) => c.host.includes('generativelanguage'));
  assert.equal(g.corpo.contents[0].parts[1].inlineData.mimeType, 'audio/aac');
  const c2 = axiosFalso((c) => { if (c.host.includes('generativelanguage')) return { data: { candidates: [{ content: { parts: [{ text: 'ogg ok' }] } }] } }; throw erroHttp(500); });
  await stt.transcribeAudio(BUF, 'audio.ogg', { mimeType: 'audio/ogg' });
  assert.equal(c2.find((c) => c.host.includes('generativelanguage')).corpo.contents[0].parts[1].inlineData.mimeType, 'audio/ogg');
});

await test('prazo da Groq proporcional ao tamanho (mínimo 10 s, máximo 60 s)', async () => {
  for (const [bytes, ms] of [[10 * 1024, 10000], [3 * 1024 * 1024, 25000], [20 * 1024 * 1024, 60000]]) {
    const chamadas = axiosFalso(() => ({ data: { text: 'ok' } }));
    await stt.transcribeAudio(Buffer.alloc(bytes), 'audio.ogg', { mimeType: 'audio/ogg' });
    assert.equal(chamadas[0].cfg.timeout, ms, `${bytes} bytes`);
  }
});

await test('transcribeAudioDetalhado: devolve o provedor, e "vazio" quando um provedor respondeu sem texto (áudio sem fala)', async () => {
  axiosFalso(() => ({ data: { text: 'texto' } }));
  const ok = await stt.transcribeAudioDetalhado(BUF, 'audio.ogg', { mimeType: 'audio/ogg' });
  assert.equal(ok.text, 'texto'); assert.match(ok.provider, /Groq/);
  axiosFalso(() => ({ data: { text: '' } }));
  const vazio = await stt.transcribeAudioDetalhado(BUF, 'audio.ogg', { mimeType: 'audio/ogg' });
  assert.equal(vazio.text, null); assert.equal(vazio.vazio, true);
  axiosFalso(() => { throw erroHttp(500); });
  const caiu = await stt.transcribeAudioDetalhado(BUF, 'audio.ogg', { mimeType: 'audio/ogg' });
  assert.equal(caiu.text, null); assert.equal(caiu.vazio, false);
  axiosFalso(() => { throw erroHttp(429); });
  const limite = await stt.transcribeAudio(BUF);
  assert.equal(limite.isRateLimit, true);
});

console.log('audioRecebido');

await test('os formatos aceitos e o mime de cada um; formato fora da lista é recusado', async () => {
  assert.deepEqual(Object.keys(A.FORMATOS_DE_AUDIO).sort(), ['aac', 'flac', 'm4a', 'mp3', 'mp4', 'ogg', 'opus', 'wav', 'webm']);
  assert.equal(A.FORMATOS_DE_AUDIO.mp3, 'audio/mpeg'); assert.equal(A.FORMATOS_DE_AUDIO.webm, 'audio/webm'); assert.equal(A.FORMATOS_DE_AUDIO.wav, 'audio/wav');
  assert.equal(A.formatoDeAudio('OGG'), 'ogg'); assert.equal(A.formatoDeAudio('.mp3'), 'mp3'); assert.equal(A.formatoDeAudio('audio/mpeg'), 'mp3');
  assert.equal(A.formatoDeAudio('exe'), ''); assert.equal(A.formatoDeAudio(''), ''); assert.equal(A.formatoDeAudio(null), '');
  assert.equal(A.formatoDeAudio('toString'), '', 'nada herdado do Object');
  assert.equal(A.formatoDoAnexo({ name: 'x.ogg', contentType: 'audio/ogg' }), 'ogg');
  assert.equal(A.formatoDoAnexo({ name: 'voice-message.ogg', contentType: '' }), 'ogg');
  assert.equal(A.formatoDoAnexo({ name: 'musica.mp3', contentType: 'application/octet-stream' }), 'mp3');
  assert.equal(A.formatoDoAnexo({ name: 'foto.png', contentType: 'image/png' }), '');
  assert.equal(A.formatoDoAnexo({ name: 'x.ogg', contentType: 'image/png' }), '');
});

await test('limites do .env: YUI_AUDIO_MAX_MB (padrão 10, de 1 a 24) e YUI_AUDIO=false', async () => {
  assert.equal(A.audioSettings({}).maxMb, 10);
  assert.equal(A.audioSettings({ YUI_AUDIO_MAX_MB: '99' }).maxMb, 24); assert.equal(A.audioSettings({ YUI_AUDIO_MAX_MB: '0' }).maxMb, 10);
  assert.equal(A.audioSettings({ YUI_AUDIO_MAX_MB: '3' }).maxBytes, 3 * 1024 * 1024);
  assert.equal(A.audioSettings({ YUI_AUDIO: 'false' }).enabled, false); assert.equal(A.audioSettings({}).enabled, true);
});

await test('transcreverAudioRecebido: valida, chama o transcritor com nome e mime certos e devolve { ok, texto, provedor } sem lançar', async () => {
  const anotadas = [];
  A.audioDeps.transcrever = async (buf, nome, op) => { anotadas.push({ n: buf.length, nome, op }); return { text: '  olá, Yui  ', provider: 'Groq (Chave 1)' }; };
  const r = await A.transcreverAudioRecebido(BUF, { formato: 'mp3' });
  assert.deepEqual(r, { ok: true, texto: 'olá, Yui', provedor: 'Groq (Chave 1)' });
  assert.deepEqual(anotadas[0], { n: BUF.length, nome: 'audio.mp3', op: { mimeType: 'audio/mpeg' } });
  await A.transcreverAudioRecebido(BUF, { formato: 'opus' });
  assert.deepEqual(anotadas[1].op, { mimeType: 'audio/ogg' }); assert.equal(anotadas[1].nome, 'audio.opus');
  assert.equal((await A.transcreverAudioRecebido(BUF, { formato: 'exe' })).reason, 'formato');
  assert.equal((await A.transcreverAudioRecebido(Buffer.alloc(0), { formato: 'ogg' })).reason, 'vazio');
  assert.equal((await A.transcreverAudioRecebido('não é buffer', { formato: 'ogg' })).reason, 'vazio');
  assert.equal((await A.transcreverAudioRecebido(Buffer.alloc(2 * 1024 * 1024), { formato: 'ogg', env: { YUI_AUDIO_MAX_MB: '1' } })).reason, 'grande');
  assert.equal((await A.transcreverAudioRecebido(BUF, { formato: 'ogg', env: { YUI_AUDIO: 'false' } })).reason, 'disabled');
  assert.equal(anotadas.length, 2, 'nada disso chegou ao transcritor');
});

await test('falhas: sem texto (com provedor que respondeu vazio) = sem-fala; limite dos provedores = limite; queda ou exceção = falhou; nunca lança', async () => {
  A.audioDeps.transcrever = async () => ({ text: null, provider: null, vazio: true });
  assert.equal((await A.transcreverAudioRecebido(BUF, { formato: 'ogg' })).reason, 'sem-fala');
  A.audioDeps.transcrever = async () => ({ text: null, provider: null, vazio: false });
  assert.equal((await A.transcreverAudioRecebido(BUF, { formato: 'ogg' })).reason, 'falhou');
  A.audioDeps.transcrever = async () => ({ text: { isRateLimit: true, status: 429 }, provider: null });
  assert.equal((await A.transcreverAudioRecebido(BUF, { formato: 'ogg' })).reason, 'limite');
  A.audioDeps.transcrever = async () => ({ text: '   ', provider: 'x' });
  assert.equal((await A.transcreverAudioRecebido(BUF, { formato: 'ogg' })).ok, false);
  A.audioDeps.transcrever = async () => { throw new Error('boom'); };
  assert.deepEqual(await A.transcreverAudioRecebido(BUF, { formato: 'ogg' }), { ok: false, reason: 'falhou' });
});

await test('o log leva só provedor, bytes e contagem de caracteres: NUNCA o texto transcrito', async () => {
  const linhas = [];
  const velhos = { info: logger.info, warn: logger.warn };
  logger.info = (m) => linhas.push(String(m)); logger.warn = (m) => linhas.push(String(m));
  try {
    A.audioDeps.transcrever = async () => ({ text: 'SEGREDO-FALADO-NO-AUDIO', provider: 'Groq (Chave 1)' });
    await A.transcreverAudioRecebido(BUF, { formato: 'ogg' });
    A.audioDeps.transcrever = async () => ({ text: null, provider: null, vazio: true });
    await A.transcreverAudioRecebido(BUF, { formato: 'ogg' });
  } finally { Object.assign(logger, velhos); }
  assert.ok(linhas.length >= 2);
  assert.ok(linhas.every((l) => !l.includes('SEGREDO')), linhas.join('\n'));
  assert.ok(linhas.some((l) => /Groq/.test(l) && /bytes=\d+/.test(l) && /chars=23/.test(l)), linhas.join('\n'));
});

console.log(`\ntest-audio-recebido OK (${passed} testes)`);
process.exit(0);
