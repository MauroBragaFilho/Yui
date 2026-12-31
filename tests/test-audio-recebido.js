// Áudio recebido (03/12): o sttService com o formato real (nome, contentType e mimeType certos; Wit.ai e Gemini só nos formatos que aceitam; prazo da Groq
// proporcional ao tamanho; sem mimeType tudo igual a antes, que é o caso da call de voz e do rádio). Desde 05/12 o áudio RECEBIDO (Discord e app) não passa
// mais por aqui: é o serviço do núcleo src/core/audio/transcreverAudio.js, só a Groq (npm run test:transcreveraudio).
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
delete process.env.WIT_AI_KEY; delete process.env.OPENAI_STT_KEY; delete process.env.WHISPER_LOCAL_URL; delete process.env.GEMINI_MODEL_FALLBACK;
delete process.env.GEMINI_API_KEYS;

const { default: axios } = await import('axios');
const stt = await import('../src/services/sttService.js');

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

// O Google desligou o gemini-1.5-flash em 29/09/2025 e a reserva caía nele: aqui o Google falso responde 404 a modelo aposentado, como o de verdade.
await test('Gemini: a reserva nunca pede um modelo aposentado (sem GEMINI_MODEL_FALLBACK, ou com um nome velho, vai o Flash-Lite atual); um modelo em uso é respeitado', async () => {
  const modeloPedido = (c) => /\/models\/([^/:]+):generateContent$/.exec(c.url)?.[1];
  const casos = [
    [undefined, 'gemini-flash-lite-latest'], ['', 'gemini-flash-lite-latest'],
    ['gemini-1.5-flash', 'gemini-flash-lite-latest'], ['gemini-2.0-flash', 'gemini-flash-lite-latest'],
    ['gemini-2.5-flash', 'gemini-flash-lite-latest'], ['gemini-2.5-flash-lite', 'gemini-flash-lite-latest'],
    ['gemini-flash-latest', 'gemini-flash-latest'],
  ];
  try {
    for (const [escolhido, esperado] of casos) {
      if (escolhido === undefined) delete process.env.GEMINI_MODEL_FALLBACK; else process.env.GEMINI_MODEL_FALLBACK = escolhido;
      const chamadas = axiosFalso((c) => {
        if (!c.host.includes('generativelanguage')) throw erroHttp(500); // a Groq e o Wit.ai caíram
        if (/^gemini-(?:1\.|2\.0-|2\.5-flash)/.test(modeloPedido(c))) throw erroHttp(404);
        return { data: { candidates: [{ content: { parts: [{ text: 'veio do gemini' }] } }] } };
      });
      const r = await stt.transcribeAudioDetalhado(BUF); // sem mimeType: o caminho da call de voz e do rádio
      assert.equal(r.text, 'veio do gemini', String(escolhido)); assert.match(r.provider, /Gemini/);
      assert.deepEqual(chamadas.map((c) => c.host), ['api.groq.com', 'api.wit.ai', 'generativelanguage.googleapis.com']);
      assert.equal(modeloPedido(chamadas[2]), esperado, String(escolhido));
    }
  } finally {
    delete process.env.GEMINI_MODEL_FALLBACK;
  }
});

// Até 31/12/2026 a transcrição só lia GEMINI_API_KEY, uma chave só: as cadastradas pelo app (GEMINI_API_KEYS) nunca eram usadas.
const CHAVES = ['GEMINI_API_KEYS', 'GEMINI_API_KEY', 'GEMINI_PAID_API_KEYS', 'YUI_GEMINI_PAGO'];
async function comChaves(valores, responder) {
  const antes = Object.fromEntries(CHAVES.map((k) => [k, process.env[k]]));
  for (const k of CHAVES) if (valores[k] === undefined) delete process.env[k]; else process.env[k] = valores[k];
  const usadas = [];
  const chamadas = axiosFalso((c) => {
    if (!c.host.includes('generativelanguage')) throw erroHttp(500);
    usadas.push(c.cfg.headers['x-goog-api-key']);
    const s = responder(usadas.length);
    if (s !== 200) throw typeof s === 'number' ? erroHttp(s) : s;
    return { data: { candidates: [{ content: { parts: [{ text: 'veio do gemini' }] } }] } };
  });
  try { return { r: await stt.transcribeAudioDetalhado(BUF), usadas, chamadas }; } finally {
    for (const k of CHAVES) if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k];
  }
}
const [K1, K2, K3] = ['gem_app_um_123456789', 'gem_app_dois_123456789', 'gem_env_123456789'];

await test('Gemini: valem as chaves do app (GEMINI_API_KEYS) e as do .env, uma por vez e sem repetir; exemplo esquecido não é chave', async () => {
  assert.deepEqual((await comChaves({ GEMINI_API_KEYS: K1 }, () => 200)).usadas, [K1], 'só a do app: antes, nenhuma chamada saía');
  assert.deepEqual((await comChaves({ GEMINI_API_KEY: K3 }, () => 200)).usadas, [K3], 'só a do .env: como sempre');
  assert.deepEqual((await comChaves({ GEMINI_API_KEY: `${K1},${K2}` }, () => 200)).usadas, [K1], 'duas na mesma variável não vão juntas no cabeçalho');
  const tudo = await comChaves({ GEMINI_API_KEYS: `${K1}, ${K2},${K3}`, GEMINI_API_KEY: K3 }, (n) => (n < 3 ? 429 : 200));
  assert.deepEqual([tudo.usadas, tudo.r.text], [[K1, K2, K3], 'veio do gemini']);
  assert.deepEqual((await comChaves({ GEMINI_API_KEYS: `${K1},${K3}`, GEMINI_API_KEY: K3 }, () => 429)).usadas, [K1, K3], 'a repetida só é tentada uma vez');
  const exemplo = await comChaves({ GEMINI_API_KEY: 'suas_chave_gemini' }, () => 200);
  assert.deepEqual(exemplo.usadas, []);
});

await test('Gemini: chave recusada (400, 401, 403) ou no limite (429) passa para a próxima; fora do ar ou sem resposta não insiste com as outras', async () => {
  for (const s of [400, 401, 403, 429]) assert.deepEqual((await comChaves({ GEMINI_API_KEYS: `${K1},${K2}` }, (n) => (n === 1 ? s : 200))).usadas, [K1, K2], String(s));
  for (const s of [500, 503, new Error('timeout of 12000ms exceeded')]) {
    const { usadas, chamadas } = await comChaves({ GEMINI_API_KEYS: `${K1},${K2}` }, () => s);
    assert.deepEqual(usadas, [K1], String(s));
    assert.equal(chamadas.at(-1).host, '127.0.0.1:9', 'segue para os outros serviços');
  }
});

await test('Gemini: se uma chave estava no limite e a outra era inválida, quem chama fica sabendo do limite', async () => {
  const { r, usadas } = await comChaves({ GEMINI_API_KEYS: `${K1},${K2}` }, (n) => (n === 1 ? 429 : 400));
  assert.deepEqual([usadas, r.text.isRateLimit], [[K1, K2], true]);
});

await test('Gemini: a chave paga nunca é usada na transcrição, nem ligada e sozinha', async () => {
  const paga = { GEMINI_PAID_API_KEYS: 'gem_paga_123456789', YUI_GEMINI_PAGO: 'true' };
  assert.deepEqual((await comChaves(paga, () => 200)).usadas, []);
  assert.deepEqual((await comChaves({ ...paga, GEMINI_API_KEYS: K1 }, () => 429)).usadas, [K1]);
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

console.log(`\ntest-audio-recebido OK (${passed} testes)`);
process.exit(0);
