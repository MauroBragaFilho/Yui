import assert from 'node:assert/strict';
process.env.GROQ_API_KEY = 'gsk_test_key_123456789';
process.env.GEMINI_API_KEYS = 'gem_test_key_123456789';
const { describeImages, describeImageDataUrls, validateImageDataUrls, isDiscordCdn, pickImageAttachments, visionDeps, imageMimeOf } = await import('../src/services/vision.js');
const { applyVisionToAttachments, describeAttachments } = await import('../src/events/messageCreate.js');

const att = (name, contentType, size = 1000, url = 'https://cdn.discordapp.com/attachments/1/2/' + name) => ({ name, contentType, size, url });

// seleção
assert.equal(imageMimeOf(att('a.PNG', '')), 'image/png');
assert.equal(imageMimeOf(att('a.txt', 'text/plain')), '');
const p = pickImageAttachments([att('a.png', 'image/png'), att('b.jpg', 'image/jpeg', 99e6), att('c.png', 'image/png', 10, 'https://evil.com/c.png'), att('d.txt', 'text/plain')]);
assert.equal(p.images.length, 1); assert.equal(p.skipped.size, 1); assert.equal(p.skipped.host, 1);

// Groq ok
const calls = [];
visionDeps.fetch = async (url, opts) => {
  calls.push(url);
  if (url.startsWith('https://cdn.discordapp.com')) return { ok: true, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer };
  if (url.includes('groq')) {
    const body = JSON.parse(opts.body);
    assert.match(body.model, /qwen/);
    assert.equal(body.messages[1].content[1].type, 'image_url');
    return { ok: true, json: async () => ({ choices: [{ message: { content: 'Um gato preto.' } }] }) };
  }
  throw new Error('inesperado');
};
let r = await describeImages([att('a.png', 'image/png')], 'o que é isso?', { env: { ...process.env, YUI_VISION_FIRST: 'groq' } });
assert.deepEqual([r.ok, r.provider, r.text], [true, 'groq', 'Um gato preto.']);

// Gemini é o primeiro por padrão; se cair (429), vai para o Groq
visionDeps.fetch = async (url) => {
  if (url.startsWith('https://cdn.discordapp.com')) return { ok: true, arrayBuffer: async () => new Uint8Array([1]).buffer };
  if (url.includes('generativelanguage')) return { ok: false, status: 429 };
  if (url.includes('groq')) return { ok: true, json: async () => ({ choices: [{ message: { content: 'Cachorro.' } }] }) };
  return { ok: true, json: async () => ({ choices: [{ message: { content: 'Cachorro.' } }] }) };
};
r = await describeImages([att('a.png', 'image/png')], '');
assert.equal(r.provider, 'groq');

// sem imagem / desligado
assert.equal((await describeImages([att('a.txt', 'text/plain')])).reason, 'none');
assert.equal((await describeImages([att('a.png', 'image/png')], '', { env: { YUI_VISION: 'false' } })).reason, 'disabled');

// bloco no prompt marca imagem como lida
const d = describeAttachments([att('a.png', 'image/png')]);
d.items.forEach((i) => { i.status = 'skipped'; });
const block = applyVisionToAttachments(d, { ok: true, text: 'Um gato.', count: 1 });
assert.match(block, /Um gato\./); assert.equal(d.items[0].status, 'read');
assert.equal(applyVisionToAttachments(d, { ok: false }), '');
// imagens em data URL (o chat do app Desktop): mesmo laço de provedores, sem baixar nada
const png = (n = 8) => `data:image/png;base64,${Buffer.alloc(n, 1).toString('base64')}`;
let baixou = false;
visionDeps.fetch = async (url, opts) => {
  if (url.startsWith('https://cdn.discordapp.com')) baixou = true;
  if (url.includes('generativelanguage')) {
    const body = JSON.parse(opts.body);
    assert.equal(body.messages[1].content.filter((p) => p.type === 'image_url').length, 2);
    assert.match(body.messages[1].content[1].image_url.url, /^data:image\/png;base64,/);
    return { ok: true, json: async () => ({ choices: [{ message: { content: 'Duas figuras.' } }] }) };
  }
  throw new Error('inesperado');
};
r = await describeImageDataUrls([png(), png(16)], 'o que são?');
assert.deepEqual([r.ok, r.provider, r.text, r.count], [true, 'gemini', 'Duas figuras.', 2]); assert.equal(baixou, false);
// a ordem dos provedores é a mesma de describeImages (YUI_VISION_FIRST=groq inverte)
const ordem = [];
visionDeps.fetch = async (url) => { ordem.push(url.includes('groq') ? 'groq' : 'gemini'); return { ok: true, json: async () => ({ choices: [{ message: { content: 'x' } }] }) }; };
await describeImageDataUrls([png()], '', { env: { ...process.env, YUI_VISION_FIRST: 'groq' } });
assert.equal(ordem[0], 'groq');
// validação: tipo, base64, tamanho decodificado e quantidade; nunca lança
for (const ruim of ['data:image/svg+xml;base64,AAAA', 'data:text/plain;base64,AAAA', 'data:image/png;base64,@@@@', 'data:image/png;base64,AAA', 'data:image/png;base64,', 'data:image/png,abc', 'https://x.com/a.png', '', null, 42, {}]) {
  const v = await describeImageDataUrls([ruim], '');
  assert.equal(v.ok, false, String(ruim)); assert.equal(v.reason, 'invalid', String(ruim));
}
assert.equal((await describeImageDataUrls([], '')).reason, 'none'); assert.equal((await describeImageDataUrls('x', '')).reason, 'none');
assert.equal((await describeImageDataUrls([png(), png(), png(), png()], '')).reason, 'too-many');
assert.equal((await describeImageDataUrls([png(), png(), png(), png()], '', { env: { ...process.env, YUI_VISION_MAX_IMAGES: '5' } })).ok, true);
const quase = `data:image/jpeg;base64,${Buffer.alloc(4 * 1024 * 1024, 1).toString('base64')}`;
const grande = `data:image/jpeg;base64,${Buffer.alloc(4 * 1024 * 1024 + 1, 1).toString('base64')}`;
assert.equal((await describeImageDataUrls([quase], '')).ok, true, 'exatamente 4 MB passa');
assert.equal((await describeImageDataUrls([grande], '')).reason, 'size');
assert.equal((await describeImageDataUrls([grande], '', { env: { ...process.env, YUI_VISION_MAX_MB: '5' } })).ok, true, 'YUI_VISION_MAX_MB');
assert.equal(validateImageDataUrls([png(), 'data:image/webp;base64,AAAA', 'data:image/gif;base64,AAAA']).urls.length, 3);
assert.equal((await describeImageDataUrls([png()], '', { env: { YUI_VISION: 'false' } })).reason, 'disabled');
// sem provedor / todos falham: nunca lança
visionDeps.fetch = async () => ({ ok: false, status: 500 });
assert.equal((await describeImageDataUrls([png()], '')).reason, 'failed');
visionDeps.fetch = async () => { throw new Error('rede'); };
assert.equal((await describeImageDataUrls([png()], '')).ok, false);
// o CDN do Discord (exportado para o áudio reaproveitar)
assert.equal(isDiscordCdn('https://cdn.discordapp.com/a/b.png'), true); assert.equal(isDiscordCdn('https://media.discordapp.net/a'), true);
for (const x of ['http://cdn.discordapp.com/a', 'https://evil.com/a', 'https://cdn.discordapp.com.evil.com/a', 'https://u:p@cdn.discordapp.com/a', 'https://cdn.discordapp.com:8443/a', 'não é url']) assert.equal(isDiscordCdn(x), false, x);

// imagem de outra mensagem (respondida/encaminhada): o bloco diz de onde veio, vem cercado e NÃO marca anexo nenhum como lido
{
  const anexos = { items: [{ name: 'foto.png', ext: 'png', status: 'skipped', reason: 'type' }] };
  const v = { ok: true, text: 'Um gato.', count: 1 };
  for (const [origem, rotulo] of [['respondida', 'da mensagem respondida'], ['encaminhada', 'da mensagem encaminhada']]) {
    const bloco = applyVisionToAttachments(anexos, v, { origem });
    assert.ok(bloco.startsWith('Descrição da(s) 1 imagem(ns) ' + rotulo + ', feita por um modelo de visão'), bloco);
    assert.ok(bloco.includes('Um gato.') && bloco.includes('['), 'conteúdo cercado');
    assert.equal(anexos.items[0].status, 'skipped');
  }
  assert.ok(applyVisionToAttachments(anexos, v).includes('imagem(ns) anexada(s)'), 'padrão: imagem da própria mensagem');
  assert.equal(anexos.items[0].status, 'read');
  assert.equal(applyVisionToAttachments(anexos, { ok: false, reason: 'failed' }, { origem: 'respondida' }), '');
}
// pickImageAttachments aceita a coleção (Map) de uma mensagem encaminhada e respeita o limite de imagens
assert.equal(pickImageAttachments(new Map([['1', att('a.png', 'image/png')], ['2', att('b.png', 'image/png')]]), { maxImages: 1 }).images.length, 1);

console.log('test-vision OK'); process.exit(0);
