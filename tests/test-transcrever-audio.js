// Serviço de transcrição do núcleo (05/12): src/core/audio/transcreverAudio.js, transcreverAudio(bytes, nomeDoArquivo) pela Groq (whisper-large-v3-turbo),
// sem Discord, sem disco e sem provedor de reserva. A Groq é FALSA (transcricaoDeps.fetch trocado): nenhum teste usa a rede, e as chaves são de mentira.
// Execução: npm run test:transcreveraudio   (node tests/test-transcrever-audio.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.LOG_LEVEL = 'error';
const here = path.dirname(fileURLToPath(import.meta.url));
const T = await import('../src/core/audio/transcreverAudio.js');
const { logger } = await import('../src/utils/logger.js');

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`  ok   ${name}`); };

const CHAVE1 = 'gsk_teste_chave_um_123456';
const CHAVE2 = 'gsk_teste_chave_dois_654321';
const ENV = { GROQ_API_KEY: `${CHAVE1}, ${CHAVE2}` };
const BUF = Buffer.from('audio-de-mentira');

/** A Groq falsa: `responder(chamada, n)` devolve um Response (ou lança). Devolve as chamadas anotadas, com os campos do formulário. */
function groqFalsa(responder) {
  const chamadas = [];
  T.transcricaoDeps.fetch = async (url, init) => {
    const arquivo = init.body.get('file');
    const c = {
      url, metodo: init.method, autorizacao: init.headers?.Authorization, redirect: init.redirect, signal: init.signal,
      modelo: init.body.get('model'), idioma: init.body.get('language'), formatoDaResposta: init.body.get('response_format'),
      nome: arquivo?.name, tipo: arquivo?.type, bytes: Buffer.from(await arquivo.arrayBuffer()),
    };
    chamadas.push(c);
    return responder(c, chamadas.length);
  };
  return chamadas;
}
const json = (status, corpo) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });
const texto = (t) => () => json(200, { text: t, x_groq: { id: 'req_1' } });

console.log('Desacoplado');

await test('o serviço não importa Discord, disco, sttService nem nada além do logger (é do núcleo e o áudio fica só na memória)', async () => {
  const src = fs.readFileSync(path.join(here, '..', 'src/core/audio/transcreverAudio.js'), 'utf8');
  const imports = [...src.matchAll(/^\s*import\s[^'"]*?from\s*['"]([^'"]+)['"]/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ['../../utils/logger.js']);
  assert.ok(!/\bimport\(/.test(src) && !/\brequire\(/.test(src), 'sem import dinâmico nem require');
  assert.ok(!/writeFile|createWriteStream|tmpdir|mkdtemp/.test(src), 'nada de arquivo temporário');
});

console.log('Formatos e ajustes');

await test('formatos aceitos são os da Groq (AAC puro fica de fora), com o mime de cada um', async () => {
  assert.deepEqual(Object.keys(T.FORMATOS_DE_AUDIO).sort(), ['flac', 'm4a', 'mp3', 'mp4', 'ogg', 'opus', 'wav', 'webm']);
  assert.equal(T.FORMATOS_DE_AUDIO.mp3, 'audio/mpeg'); assert.equal(T.FORMATOS_DE_AUDIO.m4a, 'audio/mp4'); assert.equal(T.FORMATOS_DE_AUDIO.opus, 'audio/ogg');
  assert.equal(T.formatoDeAudio('OGG'), 'ogg'); assert.equal(T.formatoDeAudio('.mp3'), 'mp3'); assert.equal(T.formatoDeAudio('audio/mpeg'), 'mp3');
  assert.equal(T.formatoDeAudio('audio/x-m4a'), 'm4a'); assert.equal(T.formatoDeAudio('audio/ogg; codecs=opus'), 'ogg');
  for (const v of ['aac', 'audio/aac', 'exe', '', null, undefined, 'toString', 'constructor']) assert.equal(T.formatoDeAudio(v), '', String(v));
});

await test('formatoDoNome: pela extensão do nome (.ogg, .mp3, .wav, .m4a...); sem extensão aceita o formato ou o mime; o resto é recusado', async () => {
  const casos = [['voice-message.ogg', 'ogg'], ['Gravação 05-12.M4A', 'm4a'], ['reuniao.mp3', 'mp3'], ['nota.wav', 'wav'], ['clip.webm', 'webm'], ['x.opus', 'opus'],
    ['mp3', 'mp3'], ['audio/mpeg', 'mp3'], ['musica.aac', ''], ['foto.png', ''], ['semextensao', ''], ['arquivo.tar.gz', ''], ['', ''], [null, ''], ['toString', '']];
  for (const [nome, esperado] of casos) assert.equal(T.formatoDoNome(nome), esperado, String(nome));
});

await test('ajustes do .env: YUI_AUDIO=false desliga; YUI_AUDIO_MAX_MB (padrão 10, de 1 a 24)', async () => {
  assert.equal(T.audioSettings({}).enabled, true); assert.equal(T.audioSettings({}).maxMb, 10);
  for (const v of ['false', 'off', '0', 'não', 'NAO']) assert.equal(T.audioSettings({ YUI_AUDIO: v }).enabled, false, v);
  assert.equal(T.audioSettings({ YUI_AUDIO_MAX_MB: '99' }).maxMb, 24); assert.equal(T.audioSettings({ YUI_AUDIO_MAX_MB: '0' }).maxMb, 10);
  assert.equal(T.audioSettings({ YUI_AUDIO_MAX_MB: 'abc' }).maxMb, 10); assert.equal(T.audioSettings({ YUI_AUDIO_MAX_MB: '3' }).maxBytes, 3 * 1024 * 1024);
});

await test('chaves da Groq: várias em GROQ_API_KEY separadas por vírgula; as de exemplo do .env_example e as curtas ficam de fora', async () => {
  assert.deepEqual(T.chavesDaGroq(ENV), [CHAVE1, CHAVE2]);
  assert.deepEqual(T.chavesDaGroq({ GROQ_API_KEY: 'sua_chave_groq_aqui' }), []);
  assert.deepEqual(T.chavesDaGroq({ GROQ_API_KEY: `curta, ,${CHAVE2},your_key_123456789` }), [CHAVE2]);
  assert.deepEqual(T.chavesDaGroq({}), []);
});

await test('prazo de cada chamada proporcional ao tamanho: 10 s mais 5 s por MB, no máximo 60 s', async () => {
  assert.equal(T.prazoDaTranscricaoMs(10 * 1024), 10_000);
  assert.equal(T.prazoDaTranscricaoMs(3 * 1024 * 1024), 25_000);
  assert.equal(T.prazoDaTranscricaoMs(20 * 1024 * 1024), 60_000);
});

console.log('Chamada à Groq');

await test('o pedido: POST na Groq com whisper-large-v3-turbo, pt, json, chave no cabeçalho, sem redirecionamento, com prazo; o nome original nunca sai', async () => {
  const chamadas = groqFalsa(texto('  bom dia, Yui  '));
  const r = await T.transcreverAudio(BUF, 'Gravação secreta do Braga.m4a', { env: ENV });
  assert.deepEqual(r, { ok: true, texto: 'bom dia, Yui', provedor: 'Groq (Chave 1)' });
  assert.equal(chamadas.length, 1);
  const [c] = chamadas;
  assert.equal(c.url, 'https://api.groq.com/openai/v1/audio/transcriptions'); assert.equal(c.metodo, 'POST');
  assert.equal(c.autorizacao, `Bearer ${CHAVE1}`); assert.equal(c.redirect, 'error'); assert.ok(c.signal instanceof AbortSignal);
  assert.equal(c.modelo, 'whisper-large-v3-turbo'); assert.equal(c.idioma, 'pt'); assert.equal(c.formatoDaResposta, 'json');
  assert.equal(c.nome, 'audio.m4a', 'para a Groq vai só "audio.<formato>"'); assert.equal(c.tipo, 'audio/mp4');
  assert.ok(c.bytes.equals(BUF), 'os bytes chegam inteiros');
});

await test('aceita Buffer, Uint8Array (mesmo um pedaço de outro buffer) e ArrayBuffer', async () => {
  const chamadas = groqFalsa(texto('ok'));
  const grande = Buffer.from('xxaudio-de-mentirayy');
  for (const b of [BUF, new Uint8Array(BUF), new Uint8Array(grande.buffer, grande.byteOffset + 2, BUF.length), BUF.buffer.slice(BUF.byteOffset, BUF.byteOffset + BUF.length)]) {
    assert.equal((await T.transcreverAudio(b, 'a.ogg', { env: ENV })).ok, true);
  }
  assert.equal(chamadas.length, 4);
  assert.ok(chamadas.every((c) => c.bytes.equals(BUF) && c.nome === 'audio.ogg' && c.tipo === 'audio/ogg'));
});

await test('várias chaves: limite (429) ou chave recusada (401) passa para a próxima; o provedor diz qual chave respondeu', async () => {
  let chamadas = groqFalsa((c, n) => (n === 1 ? json(429, { error: { code: 'rate_limit_exceeded' } }) : json(200, { text: 'veio da segunda' })));
  assert.deepEqual(await T.transcreverAudio(BUF, 'a.mp3', { env: ENV }), { ok: true, texto: 'veio da segunda', provedor: 'Groq (Chave 2)' });
  assert.deepEqual(chamadas.map((c) => c.autorizacao), [`Bearer ${CHAVE1}`, `Bearer ${CHAVE2}`]);
  chamadas = groqFalsa((c, n) => (n === 1 ? json(401, { error: {} }) : json(200, { text: 'ok' })));
  assert.equal((await T.transcreverAudio(BUF, 'a.mp3', { env: ENV })).provedor, 'Groq (Chave 2)');
});

await test('falhas: todas no limite = limite; queda, rede, prazo, JSON ruim ou sem texto = falhou (depois de tentar todas as chaves)', async () => {
  let chamadas = groqFalsa(() => json(429, {}));
  assert.deepEqual(await T.transcreverAudio(BUF, 'a.ogg', { env: ENV }), { ok: false, reason: 'limite' });
  assert.equal(chamadas.length, 2);
  groqFalsa((c, n) => (n === 1 ? json(429, {}) : json(503, {})));
  assert.deepEqual(await T.transcreverAudio(BUF, 'a.ogg', { env: ENV }), { ok: false, reason: 'falhou' });
  const falhas = [
    () => { throw new TypeError('fetch failed'); },
    () => { throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }); },
    () => new Response('<html>não é json</html>', { status: 200 }),
    () => json(200, { sem: 'texto' }),
    () => json(200, { text: 42 }),
  ];
  for (const f of falhas) {
    chamadas = groqFalsa(f);
    assert.deepEqual(await T.transcreverAudio(BUF, 'a.ogg', { env: ENV }), { ok: false, reason: 'falhou' }, String(f));
    assert.equal(chamadas.length, 2, 'tentou as duas chaves');
  }
});

await test('a Groq respondeu sem texto (áudio sem fala) = sem-fala, sem gastar a outra chave', async () => {
  const chamadas = groqFalsa(texto('   '));
  assert.deepEqual(await T.transcreverAudio(BUF, 'a.wav', { env: ENV }), { ok: false, reason: 'sem-fala' });
  assert.equal(chamadas.length, 1);
});

await test('o que não chega à Groq: desligado, formato fora da lista, vazio, não é bytes, grande demais, sem GROQ_API_KEY', async () => {
  const chamadas = groqFalsa(texto('não era para chamar'));
  const casos = [
    [BUF, 'a.ogg', { ...ENV, YUI_AUDIO: 'false' }, 'disabled'],
    [BUF, 'a.aac', ENV, 'formato'], [BUF, 'foto.png', ENV, 'formato'], [BUF, '', ENV, 'formato'],
    [Buffer.alloc(0), 'a.ogg', ENV, 'vazio'], ['não é buffer', 'a.ogg', ENV, 'vazio'], [null, 'a.ogg', ENV, 'vazio'], [[1, 2, 3], 'a.ogg', ENV, 'vazio'],
    [Buffer.alloc(1024 * 1024 + 1), 'a.ogg', { ...ENV, YUI_AUDIO_MAX_MB: '1' }, 'grande'],
    [BUF, 'a.ogg', {}, 'sem-chave'], [BUF, 'a.ogg', { GROQ_API_KEY: 'sua_chave_groq_aqui' }, 'sem-chave'],
  ];
  for (const [b, nome, env, reason] of casos) assert.deepEqual(await T.transcreverAudio(b, nome, { env }), { ok: false, reason }, `${nome} ${reason}`);
  assert.equal(chamadas.length, 0);
});

await test('nunca lança: fetch que explode na hora, env que explode ao ler', async () => {
  T.transcricaoDeps.fetch = () => { throw new Error('boom'); };
  assert.deepEqual(await T.transcreverAudio(BUF, 'a.ogg', { env: ENV }), { ok: false, reason: 'falhou' });
  const envRuim = { get YUI_AUDIO() { throw new Error('env quebrado'); } };
  assert.deepEqual(await T.transcreverAudio(BUF, 'a.ogg', { env: envRuim }), { ok: false, reason: 'falhou' });
});

await test('o log leva só chave usada, bytes, formato e contagem de caracteres: NUNCA o texto nem a chave', async () => {
  const linhas = [];
  const velhos = { info: logger.info, warn: logger.warn, error: logger.error };
  logger.info = (m) => linhas.push(String(m)); logger.warn = (m) => linhas.push(String(m)); logger.error = (m) => linhas.push(String(m));
  try {
    groqFalsa((c, n) => (n === 1 ? json(500, { error: { message: `chave ${CHAVE1} SEGREDO-FALADO` } }) : json(200, { text: 'SEGREDO-FALADO-NO-AUDIO' })));
    await T.transcreverAudio(BUF, 'a.ogg', { env: ENV });
    groqFalsa(texto(''));
    await T.transcreverAudio(BUF, 'a.ogg', { env: ENV });
    await T.transcreverAudio(BUF, 'a.ogg', { env: {} });
  } finally { Object.assign(logger, velhos); }
  assert.ok(linhas.length >= 4, linhas.join('\n'));
  assert.ok(linhas.every((l) => !l.includes('SEGREDO') && !l.includes(CHAVE1) && !l.includes(CHAVE2) && !l.includes('gsk_')), linhas.join('\n'));
  assert.ok(linhas.some((l) => /Groq \(Chave 2\)/.test(l) && /bytes=16/.test(l) && /chars=23/.test(l)), linhas.join('\n'));
  assert.ok(linhas.some((l) => /Falha na Groq \(Chave 1\) \(HTTP 500/.test(l)), linhas.join('\n'));
});

console.log(`\ntest-transcrever-audio OK (${passed} testes)`);
process.exit(0);
