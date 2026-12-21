// Letras de música pelo LRCLIB (YUI_LETRAS): o cliente (escolha do melhor resultado, prazo, cache, User-Agent), o reconhecimento do pedido por CÓDIGO, a porta do Discord
// (DM inteira; servidor no próprio canal por padrão ou, com YUI_LETRAS_SERVIDOR=dm, na DM com o aviso no canal; DM fechada), a pré-rota do chat do app e a
// ferramenta yui_letra_buscar do Yui Desktop.
// Só dublês: o LRCLIB é falso (fetch injetado, nada de rede) e TODAS as letras abaixo são inventadas para o teste (nunca letra de música real).
// Execução: npm run test:letras   (node tests/test-letras.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import dns from 'node:dns';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-letras-'));
const DONO = '111111111111111111';
Object.assign(process.env, {
  DATABASE_DIR: tmp, YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: DONO, YUI_TRUSTED_IDS: '', YUI_ALERTS: 'false', LOG_LEVEL: 'error',
  YUI_APPROVALS_FILE: '', YUI_REMINDERS_FILE: path.join(tmp, 'lembretes.json'), YUI_GOOGLE_TOKEN_ARQUIVO: path.join(tmp, 'sem-token.json'),
  YUI_SERVER_TOOLS_FILE: path.join(tmp, 'server_tools.json'), YUI_MEMORY_ENABLED: 'false', YUI_GATEWAY_IN_CHAIN: 'false', REDDIT_FETCH_MODE: 'off',
  YUI_SEARCH_BUDGET_FILE: path.join(tmp, 'search-budget.json'), YUI_SEARCH_PROVIDERS: 'searxng', SEARXNG_URL: 'http://searx.invalid/', YUI_QUEUE_MAX_PER_USER: '20',
});
for (const k of ['GEMINI_API_KEY', 'GEMINI_API_KEYS', 'GROQ_API_KEY', 'GROQ_API_KEYS', 'HF_TOKEN', 'AI_API_KEY', 'AI_BASE_URL', 'LOCAL_LLM_URL', 'YUI_CEREBRO_EXTERNO', 'YUI_PRIVATE_CHANNEL_IDS', 'YUI_IMAGE_PRE_ROUTE', 'YUI_BDS_URL',
  'YUI_LETRAS', 'YUI_LETRAS_SERVIDOR', 'GENIUS_ACCESS_TOKEN', 'YUI_POLICY_MODE', 'YUI_READ_ONLY', 'YUI_DESKTOP_FERRAMENTAS_SERVIDOR', 'YUI_GOOGLE', 'YUI_GOOGLE_ESCRITA']) delete process.env[k];

const L = await import('../src/core/letras/lrclib.js');
const { detectarPedidoDeLetra, detectarPedidoDaLetraInteira } = await import('../src/core/letras/pedido.js');
const SV = await import('../src/core/letras/servico.js');
const { rotearLetraDoDiscord, enviarNaDm, letraInteiraDoTurno } = await import('../src/handlers/letrasHandler.js');
const { preRotaDeLetra } = await import('../src/core/api/preRotas.js');
const S = await import('../src/core/desktop/ferramentasServidor.js');
const { buildContext } = await import('../src/core/permissions.js');

let passed = 0;
const say = (t) => process.stdout.write(`${t}\n`);
const test = async (name, fn) => { await fn(); passed += 1; say(`  ok   ${name}`); };

// ── as letras FALSAS (inventadas) ──
const LETRA_A = 'linha um da letra de teste\nlinha dois da letra de teste\n\nlinha quatro da letra de teste';
const LETRA_B = 'verso um da outra letra inventada\nverso dois da outra letra inventada';
const item = (o) => ({ id: 1, trackName: 'Letters to You', artistName: 'Finch', albumName: 'Say Hello to Sunshine', duration: 20, instrumental: false, plainLyrics: LETRA_A, syncedLyrics: '[00:01.00] tempo que nunca deve aparecer', ...o });

/** O LRCLIB falso: guarda as chamadas (URL, método, cabeçalhos) e responde o que o cenário manda. */
function lrclibFalso({ resultados = [], status = 200, falha = null, pendurar = false, corpoInvalido = false } = {}) {
  const chamadas = [];
  const estado = { resultados, status, falha, pendurar, corpoInvalido };
  const fetchImpl = async (url, init = {}) => {
    chamadas.push({ url: String(url), method: init.method, headers: init.headers ?? {} });
    if (estado.falha === 'rede') throw new TypeError('fetch failed');
    if (estado.pendurar) return new Promise((_, rej) => init.signal?.addEventListener('abort', () => rej(Object.assign(new Error('abortado'), { name: 'AbortError' }))));
    if (estado.corpoInvalido) return new Response('<html>nao e json</html>', { status: 200 });
    return new Response(JSON.stringify(estado.resultados), { status: estado.status, headers: { 'content-type': 'application/json' } });
  };
  return { fetchImpl, chamadas, estado };
}

say('1. O cliente do LRCLIB');

await test('manda GET /api/search?q= com o User-Agent da Yui (sem e-mail) e nada além do texto da busca', async () => {
  const f = lrclibFalso({ resultados: [item({})] });
  const c = L.criarClienteLrclib({ fetchImpl: f.fetchImpl });
  const r = await c.buscar("Finch - Letter's to You");
  assert.equal(r.ok, true);
  assert.equal(f.chamadas.length, 1);
  assert.equal(f.chamadas[0].method, 'GET');
  const u = new URL(f.chamadas[0].url);
  assert.equal(u.origin, 'https://lrclib.net');
  assert.equal(u.pathname, '/api/search');
  assert.equal(u.searchParams.get('q'), "Finch - Letter's to You");
  assert.equal([...u.searchParams.keys()].join(','), 'q');
  assert.equal(f.chamadas[0].headers['User-Agent'], L.USER_AGENT);
  assert.match(L.USER_AGENT, /^Yui\/1\.0 \(assistente pessoal; \+https:\/\/github\.com\/MauroBragaFilho\)$/);
  assert.ok(!/@/.test(L.USER_AGENT), 'sem e-mail no User-Agent');
  assert.deepEqual(Object.keys(f.chamadas[0].headers).sort(), ['Accept', 'User-Agent']);
});

await test('devolve artista, música, álbum e SÓ o plainLyrics (nunca os tempos do LRC)', async () => {
  const c = L.criarClienteLrclib({ fetchImpl: lrclibFalso({ resultados: [item({})] }).fetchImpl });
  const r = await c.buscar('Finch - Letters to You');
  assert.deepEqual(Object.keys(r).sort(), ['album', 'artista', 'instrumental', 'letra', 'musica', 'ok']);
  assert.equal(r.artista, 'Finch');
  assert.equal(r.musica, 'Letters to You');
  assert.equal(r.album, 'Say Hello to Sunshine');
  assert.equal(r.instrumental, false);
  assert.equal(r.letra, LETRA_A);
  assert.ok(!r.letra.includes('[00:'), 'sem tempos');
});

await test('escolhe o melhor resultado: artista e título que batem, preferindo o que tem plainLyrics', () => {
  const sem = item({ id: 1, plainLyrics: null });
  const vazio = item({ id: 2, plainLyrics: '   ' });
  const bom = item({ id: 3, albumName: 'Disco Qualquer' });
  const vivo = item({ id: 4, trackName: 'Letters to You (Live)', plainLyrics: LETRA_B });
  const outroArtista = item({ id: 5, artistName: 'Banda Qualquer', trackName: 'Letters to You', plainLyrics: LETRA_B });
  const titulo = item({ id: 6, trackName: 'Letter', plainLyrics: LETRA_B });
  assert.equal(L.escolherMelhor([sem, vazio, bom, vivo, outroArtista, titulo], "Finch - Letter's to You").id, 3);
  // o parêntese (Live, Remastered) não conta como parte do título pedido
  assert.equal(L.escolherMelhor([vivo], 'Finch - Letters to You').id, 4);
  // o artista escrito tem de bater com o do resultado
  assert.equal(L.escolherMelhor([bom], 'Outro Artista - Letters to You'), null);
  assert.equal(L.escolherMelhor([bom, outroArtista], 'Banda Qualquer - Letters to You').id, 5);
  // só o título, sem artista: vale o primeiro com letra
  assert.equal(L.escolherMelhor([sem, bom, outroArtista], 'Letters to You').id, 3);
  // o título pedido é maior que o do resultado ("Letter" não serve para "Letters to You")
  assert.equal(L.escolherMelhor([titulo], 'Letters to You'), null);
  assert.equal(L.escolherMelhor([], 'qualquer coisa'), null);
  assert.equal(L.escolherMelhor(null, 'qualquer coisa'), null);
  assert.equal(L.escolherMelhor([sem, vazio], 'Finch - Letters to You'), null, 'bate, mas sem letra e sem ser instrumental: nada a mostrar');
});

await test('plainLyrics vazio com outro resultado que tem letra: usa o que tem letra', async () => {
  const f = lrclibFalso({ resultados: [item({ id: 1, plainLyrics: '' }), item({ id: 2, plainLyrics: LETRA_B, albumName: 'Outro' })] });
  const r = await L.criarClienteLrclib({ fetchImpl: f.fetchImpl }).buscar('Finch - Letters to You');
  assert.equal(r.ok, true);
  assert.equal(r.letra, LETRA_B);
  assert.equal(r.album, 'Outro');
});

await test('instrumental: devolve instrumental=true e nenhuma letra; com versão que tem letra, a letra vence', async () => {
  const f = lrclibFalso({ resultados: [item({ instrumental: true, plainLyrics: null })] });
  const r = await L.criarClienteLrclib({ fetchImpl: f.fetchImpl }).buscar('Finch - Letters to You');
  assert.equal(r.ok, true);
  assert.equal(r.instrumental, true);
  assert.equal(r.letra, '');
  const f2 = lrclibFalso({ resultados: [item({ id: 1, instrumental: true, plainLyrics: null }), item({ id: 2 })] });
  const r2 = await L.criarClienteLrclib({ fetchImpl: f2.fetchImpl }).buscar('Finch - Letters to You');
  assert.equal(r2.instrumental, false);
  assert.equal(r2.letra, LETRA_A);
});

await test('não achei: lista vazia, 404 e resultados que não são a música', async () => {
  for (const f of [lrclibFalso({ resultados: [] }), lrclibFalso({ status: 404 }), lrclibFalso({ resultados: [item({ trackName: 'Outra Coisa', artistName: 'Alguém' })] })]) {
    const r = await L.criarClienteLrclib({ fetchImpl: f.fetchImpl }).buscar('Finch - Letters to You');
    assert.deepEqual(r, { ok: false, motivo: 'nao-achei' });
  }
  assert.deepEqual(await L.criarClienteLrclib({ fetchImpl: lrclibFalso().fetchImpl }).buscar('   '), { ok: false, motivo: 'nao-achei' });
});

await test('fora do ar: rede caída, 500, 429, corpo que não é JSON e resposta que não é lista = indisponivel', async () => {
  for (const f of [lrclibFalso({ falha: 'rede' }), lrclibFalso({ status: 500 }), lrclibFalso({ status: 429 }), lrclibFalso({ status: 520 }), lrclibFalso({ corpoInvalido: true }), lrclibFalso({ resultados: { erro: 'x' } })]) {
    const r = await L.criarClienteLrclib({ fetchImpl: f.fetchImpl }).buscar('Finch - Letters to You');
    assert.deepEqual(r, { ok: false, motivo: 'indisponivel' });
  }
});

await test('prazo: o pedido pendurado é cortado e vira indisponivel (padrão de 8 s)', async () => {
  assert.equal(L.PRAZO_MS, 8000);
  const f = lrclibFalso({ pendurar: true });
  const c = L.criarClienteLrclib({ fetchImpl: f.fetchImpl, prazoMs: 60 });
  const t0 = Date.now();
  const r = await c.buscar('Finch - Letters to You');
  assert.deepEqual(r, { ok: false, motivo: 'indisponivel' });
  assert.ok(Date.now() - t0 < 2000);
});

await test('cache: a segunda busca da mesma música não chama a rede; vale por 24 h; limite de 100 músicas', async () => {
  let t = 1_000_000;
  const f = lrclibFalso({ resultados: [item({})] });
  const c = L.criarClienteLrclib({ fetchImpl: f.fetchImpl, agora: () => t });
  const a = await c.buscar("Finch - Letter's to You");
  const b = await c.buscar("finch - LETTERS to you");
  assert.deepEqual(a, b);
  assert.equal(f.chamadas.length, 1, 'a escrita diferente (maiúsculas, apóstrofo) cai na mesma chave');
  t += L.CACHE_TTL_MS - 1000;
  await c.buscar('Finch - Letters to You');
  assert.equal(f.chamadas.length, 1);
  t += 2000;
  await c.buscar('Finch - Letters to You');
  assert.equal(f.chamadas.length, 2, 'depois de 24 h busca de novo');
  // o limite: 130 músicas diferentes, só as 100 mais recentes ficam
  const eco = async (url) => { const q = new URL(url).searchParams.get('q'); return new Response(JSON.stringify([item({ artistName: 'Banda', trackName: q.replace('Banda - ', '') })]), { status: 200 }); };
  const c3 = L.criarClienteLrclib({ fetchImpl: eco });
  for (let i = 0; i < 130; i += 1) assert.equal((await c3.buscar(`Banda - Faixa n${i}`)).ok, true);
  assert.equal(c3.tamanhoDoCache().achadas, L.CACHE_MAX);
});

await test('cache: o "não achei" fica por 1 h; o "fora do ar" nunca é guardado', async () => {
  let t = 5_000_000;
  const f = lrclibFalso({ resultados: [] });
  const c = L.criarClienteLrclib({ fetchImpl: f.fetchImpl, agora: () => t });
  assert.equal((await c.buscar('Banda Inexistente - Faixa Nenhuma')).motivo, 'nao-achei');
  assert.equal((await c.buscar('Banda Inexistente - Faixa Nenhuma')).motivo, 'nao-achei');
  assert.equal(f.chamadas.length, 1);
  t += L.NAO_ACHEI_TTL_MS + 1000;
  await c.buscar('Banda Inexistente - Faixa Nenhuma');
  assert.equal(f.chamadas.length, 2, 'passou 1 h: tenta de novo');
  const g = lrclibFalso({ falha: 'rede' });
  const c2 = L.criarClienteLrclib({ fetchImpl: g.fetchImpl });
  await c2.buscar('Finch - Letters to You');
  g.estado.falha = null; g.estado.resultados = [item({})];
  const r = await c2.buscar('Finch - Letters to You');
  assert.equal(r.ok, true, 'o erro de rede não ficou guardado');
  assert.equal(g.chamadas.length, 2);
});

say('2. O pedido reconhecido por código');

await test('as frases do dono viram pedido de letra, com o texto da busca só da fala literal', () => {
  const d = (t) => detectarPedidoDeLetra(t, { direct: true });
  const casos = [
    ['oi, pode pesquisar a letra da música "Finch - Letter\'s to You" e me enviar aqui no discord', "Finch - Letter's to You"],
    ["oi, pode pesquisar a letra da música Finch - Letter's to You e me enviar aqui no discord", "Finch - Letter's to You"],
    ['letra da música Banda Teste - Faixa de Teste', 'Banda Teste - Faixa de Teste'],
    ['me manda a letra de Faixa de Teste', 'Faixa de Teste'],
    ['qual a letra de Faixa de Teste?', 'Faixa de Teste'],
    ['Qual é a letra da música Faixa de Teste', 'Faixa de Teste'],
    ['pesquisa a letra da música Faixa de Teste', 'Faixa de Teste'],
    ['letra de Banda Teste - Faixa de Teste', 'Banda Teste - Faixa de Teste'],
    ['yui, por favor, me envia a letra completa de Faixa de Teste aqui no chat', 'Faixa de Teste'],
    ['<@123456789012345678> letra da música Eu Estou Aqui', 'Eu Estou Aqui'],
    ['tem a letra da música Faixa de Teste pra mim?', 'Faixa de Teste'],
    ['letras da canção Faixa de Teste por favor', 'Faixa de Teste'],
    ['yui me mostra a letra de Não Vou Me Adaptar', 'Não Vou Me Adaptar'],
  ];
  for (const [frase, busca] of casos) {
    const r = d(frase);
    assert.equal(r.letra, true, frase);
    assert.equal(r.busca, busca, frase);
  }
});

await test('"toca X", "coloca X no rádio", "qual música está tocando" e as conversas sobre letra NÃO viram pedido de letra', () => {
  const d = (t, ctx = { direct: true }) => detectarPedidoDeLetra(t, ctx).letra;
  for (const t of [
    'toca a música Faixa de Teste', 'toca Faixa de Teste', 'coloca Faixa de Teste no rádio', 'yui toca lofi', 'qual música está tocando', 'passa essa música', 'pausa o som',
    'essa letra é muito boa', 'a banda mudou a letra de Faixa de Teste', 'não quero a letra de Faixa de Teste', 'como eu acho a letra de uma música?',
    'o que significa a letra de Faixa de Teste', 'explica a letra de Faixa de Teste', 'traduz a letra de Faixa de Teste', 'letra de Faixa de Teste e me explica o que significa',
    'me manda a letra dessa música', 'letra da música', 'letra de música', 'qual a letra do que está tocando?', 'letra de https://exemplo.invalid/musica',
    'oi', '', 'pesquisa o preço do dólar', 'baixa a música Faixa de Teste',
  ]) assert.equal(d(t), false, t);
  const frase = 'me manda a letra de Faixa de Teste';
  for (const ctx of [{}, { direct: false }, { direct: true, voice: true }, { direct: true, radioMode: true }, { direct: true, disableTools: true }, { direct: true, thirdPartyPrompt: true }, { direct: true, hasAttachment: true }]) assert.equal(d(frase, ctx), false, JSON.stringify(ctx));
  assert.equal(d(`${'a'.repeat(400)} letra de Faixa de Teste`), false);
  assert.equal(d('letra de Faixa\nde\nTeste\nem\nvárias linhas'), false);
});

await test('a pré-rota de pesquisa na web continua barrando música como sempre (a letra é decidida ANTES, em outra porta)', async () => {
  const { preRouteDecision } = await import('../src/core/ai/searchIntent.js');
  const r = preRouteDecision("oi, pode pesquisar a letra da música Finch - Letter's to You e me enviar aqui no discord", { direct: true });
  assert.equal(r.explicit, false);
  assert.equal(r.reason, 'music_game');
});

say('3. A porta do Discord');

const entrada = (extra = {}) => ({ text: 'me manda a letra de Banda Teste - Faixa de Teste', direct: true, guildId: null, author: null, ctx: { userId: '222222222222222222', role: 'MEMBER', platform: 'discord' }, ...extra });
const ITEM_TESTE = item({ trackName: 'Faixa de Teste', artistName: 'Banda Teste', albumName: 'Disco de Teste' });
const auditorias = [];
const auditar = (evento, ctx, dados) => auditorias.push({ evento, ctx, dados });

await test('DM (do dono e de outras pessoas): a letra inteira com "Artista — Música (álbum)" e "Letra: LRCLIB"', async () => {
  for (const userId of [DONO, '222222222222222222']) {
    const f = lrclibFalso({ resultados: [ITEM_TESTE] });
    const r = await rotearLetraDoDiscord(entrada({ ctx: { userId, role: userId === DONO ? 'OWNER' : 'MEMBER' } }), { fetchImpl: f.fetchImpl, audit: auditar, dm: async () => { throw new Error('na DM não manda DM'); } });
    assert.equal(r.handled, true);
    assert.equal(r.tipo, 'letra');
    assert.equal(r.canal, 'dm');
    assert.ok(r.text.startsWith('**Banda Teste — Faixa de Teste** (Disco de Teste)\n\n'), r.text);
    assert.ok(r.text.includes(LETRA_A));
    assert.ok(r.text.trimEnd().endsWith('Letra: LRCLIB'));
    assert.ok(!r.text.includes('[00:'));
  }
});

await test('a DM de letra longa vai pelo mecanismo de respostas longas (o texto inteiro segue para o unifiedReply)', async () => {
  const longa = Array.from({ length: 600 }, (_, i) => `linha ${i + 1} da letra de teste bem comprida para passar de duas mil letras`).join('\n');
  const f = lrclibFalso({ resultados: [item({ trackName: 'Faixa de Teste', artistName: 'Banda Teste', plainLyrics: longa })] });
  const r = await rotearLetraDoDiscord(entrada(), { fetchImpl: f.fetchImpl, audit: auditar });
  assert.equal(r.handled, true);
  assert.ok(r.text.length > 2000, 'passa do limite de uma mensagem: quem divide é o unifiedReply (longReply.js)');
  assert.ok(r.text.length < 20000 + 400);
  assert.ok(r.text.includes('[...]'), 'o teto de 12000 caracteres da letra avisa o corte');
  const { splitForDiscord } = await import('../src/discord/longReply.js');
  assert.ok(splitForDiscord(r.text).every((p) => p.length <= 2000));
});

await test('servidor (padrão YUI_LETRAS_SERVIDOR=canal): a letra inteira no próprio canal, nada na DM; valor desconhecido também fica no canal', async () => {
  for (const env of [{}, { YUI_LETRAS_SERVIDOR: 'canal' }, { YUI_LETRAS_SERVIDOR: ' CANAL ' }, { YUI_LETRAS_SERVIDOR: 'qualquer' }]) {
    const autor = { send: async () => { throw new Error('no canal a letra não vai na DM'); } };
    const f = lrclibFalso({ resultados: [ITEM_TESTE] });
    const r = await rotearLetraDoDiscord(entrada({ guildId: '333333333333333333', author: autor }), { env, fetchImpl: f.fetchImpl, audit: auditar, dm: async () => { throw new Error('no canal não manda DM'); } });
    assert.equal(r.handled, true);
    assert.equal(r.tipo, 'letra');
    assert.equal(r.canal, 'servidor');
    assert.equal(r.entrega, 'canal');
    assert.ok(r.text.startsWith('**Banda Teste — Faixa de Teste** (Disco de Teste)\n\n'), r.text);
    assert.ok(r.text.includes(LETRA_A));
    assert.ok(r.text.trimEnd().endsWith('Letra: LRCLIB'));
  }
  assert.equal(SV.letrasNoServidor({}), 'canal');
  assert.equal(SV.letrasNoServidor({ YUI_LETRAS_SERVIDOR: ' DM ' }), 'dm');
  assert.equal(SV.letrasNoServidor({ YUI_LETRAS_SERVIDOR: 'off' }), 'canal');
});

await test('servidor com YUI_LETRAS_SERVIDOR=dm: a letra NÃO vai ao canal; vai na DM de quem pediu e o canal responde "Te mandei a letra na DM."', async () => {
  const enviadas = [];
  const autor = { send: async (m) => { enviadas.push(m); return {}; } };
  const f = lrclibFalso({ resultados: [ITEM_TESTE] });
  const r = await rotearLetraDoDiscord(entrada({ guildId: '333333333333333333', author: autor }), { env: { YUI_LETRAS_SERVIDOR: 'dm' }, fetchImpl: f.fetchImpl, audit: auditar });
  assert.equal(r.handled, true);
  assert.equal(r.text, 'Te mandei a letra na DM.');
  assert.equal(r.canal, 'servidor');
  assert.equal(r.entrega, 'dm');
  assert.ok(!r.text.includes('linha um'), 'nada da letra no canal');
  assert.ok(enviadas.length >= 1);
  const todo = enviadas.map((m) => m.content).join('\n');
  assert.ok(todo.includes('linha um da letra de teste'));
  assert.ok(todo.includes('Banda Teste — Faixa de Teste'));
  assert.ok(enviadas.every((m) => m.content.length <= 2000));
  assert.deepEqual(enviadas[0].allowedMentions, { parse: [] });
});

await test('servidor com YUI_LETRAS_SERVIDOR=dm e a DM fechada: o canal diz que não conseguiu mandar na DM, sem publicar a letra', async () => {
  const autor = { send: async () => { throw Object.assign(new Error('Cannot send messages to this user'), { code: 50007 }); } };
  const f = lrclibFalso({ resultados: [ITEM_TESTE] });
  const r = await rotearLetraDoDiscord(entrada({ guildId: '333333333333333333', author: autor }), { env: { YUI_LETRAS_SERVIDOR: 'dm' }, fetchImpl: f.fetchImpl, audit: auditar });
  assert.equal(r.handled, true);
  assert.equal(r.entrega, 'dm-falhou');
  assert.match(r.text, /Não consegui te mandar a letra na DM/);
  assert.ok(!r.text.includes('linha um') && !r.text.includes('Banda Teste'), 'nenhuma parte da letra no canal');
  const semAutor = await rotearLetraDoDiscord(entrada({ guildId: '333333333333333333', author: null }), { env: { YUI_LETRAS_SERVIDOR: 'dm' }, fetchImpl: f.fetchImpl, audit: auditar });
  assert.match(semAutor.text, /Não consegui te mandar a letra na DM/);
});

await test('enviarNaDm: parte em mensagens de até 2000, até 8, e devolve false se falhar no meio', async () => {
  const enviadas = [];
  const longo = Array.from({ length: 300 }, (_, i) => `linha ${i} de teste`).join('\n');
  assert.equal(await enviarNaDm({ send: async (m) => { enviadas.push(m); } }, longo), true);
  assert.ok(enviadas.length >= 2 && enviadas.length <= 8);
  let n = 0;
  assert.equal(await enviarNaDm({ send: async () => { n += 1; if (n === 2) throw new Error('caiu'); } }, longo), false);
  assert.equal(await enviarNaDm(null, 'x'), false);
  assert.equal(await enviarNaDm({ send: async () => {} }, ''), false);
});

await test('instrumental, não achei e fora do ar: frases curtas, no próprio canal (também no servidor), sem letra', async () => {
  const autor = { send: async () => { throw new Error('não devia mandar DM sem letra'); } };
  const inst = await rotearLetraDoDiscord(entrada({ guildId: '333333333333333333', author: autor }), { fetchImpl: lrclibFalso({ resultados: [item({ trackName: 'Faixa de Teste', artistName: 'Banda Teste', instrumental: true, plainLyrics: null })] }).fetchImpl, audit: auditar });
  assert.equal(inst.tipo, 'instrumental');
  assert.match(inst.text, /instrumental/);
  const nao = await rotearLetraDoDiscord(entrada({ guildId: '333333333333333333', author: autor }), { fetchImpl: lrclibFalso({ resultados: [] }).fetchImpl, audit: auditar });
  assert.equal(nao.tipo, 'nao-achei');
  assert.match(nao.text, /LRCLIB/);
  assert.match(nao.text, /Artista - Música/);
  const fora = await rotearLetraDoDiscord(entrada({ author: autor }), { fetchImpl: lrclibFalso({ falha: 'rede' }).fetchImpl, audit: auditar });
  assert.equal(fora.tipo, 'indisponivel');
  assert.match(fora.text, /não respondeu/);
  assert.ok(fora.text.length < 120);
});

await test('interruptor YUI_LETRAS=off: nada é tratado (a frase segue o caminho de antes) e a rede nem é tocada', async () => {
  const f = lrclibFalso({ resultados: [ITEM_TESTE] });
  for (const v of ['off', 'OFF', 'false']) {
    const r = await rotearLetraDoDiscord(entrada(), { env: { YUI_LETRAS: v }, fetchImpl: f.fetchImpl, audit: auditar });
    assert.equal(r.handled, false, v);
  }
  assert.equal(f.chamadas.length, 0);
  assert.equal(SV.letrasLigado({}), true);
  assert.equal(SV.letrasLigado({ YUI_LETRAS: 'ativo' }), true);
  assert.equal(SV.letrasLigado({ YUI_LETRAS: 'qualquer coisa' }), true);
  assert.equal(SV.letrasLigado({ YUI_LETRAS: 'off' }), false);
  const ligada = await rotearLetraDoDiscord(entrada(), { env: { YUI_LETRAS: 'ativo' }, fetchImpl: f.fetchImpl, audit: auditar });
  assert.equal(ligada.handled, true);
});

await test('só pedido direto em texto: voz, rádio, anexo, terceiros e conversa espontânea não passam; frase sem "letra" não passa', async () => {
  const f = lrclibFalso({ resultados: [ITEM_TESTE] });
  for (const extra of [{ direct: false }, { voice: true }, { radioMode: true }, { disableTools: true }, { thirdPartyPrompt: true }, { hasAttachment: true }, { text: 'toca a música Faixa de Teste' }, { text: 'coloca Faixa de Teste no rádio' }, { text: 'qual música está tocando' }]) {
    const r = await rotearLetraDoDiscord(entrada(extra), { fetchImpl: f.fetchImpl, audit: auditar });
    assert.equal(r.handled, false, JSON.stringify(extra));
  }
  assert.equal(f.chamadas.length, 0);
});

await test('a auditoria leva só o resultado, o canal, a entrega e o tamanho: nunca a letra nem o nome da música', async () => {
  const antes = auditorias.length;
  const f = lrclibFalso({ resultados: [ITEM_TESTE] });
  await rotearLetraDoDiscord(entrada({ guildId: '333333333333333333', author: { send: async () => ({}) } }), { env: { YUI_LETRAS_SERVIDOR: 'dm' }, fetchImpl: f.fetchImpl, audit: auditar });
  await rotearLetraDoDiscord(entrada({ guildId: '333333333333333333', author: { send: async () => ({}) } }), { fetchImpl: f.fetchImpl, audit: auditar });
  assert.deepEqual(auditorias.slice(antes + 1).map((x) => [x.dados.canal, x.dados.entrega]), [['servidor', 'canal']]);
  const a = auditorias[antes];
  assert.equal(a.evento, 'letra.pedido');
  assert.deepEqual(Object.keys(a.dados).sort(), ['canal', 'chars', 'entrega', 'resultado']);
  assert.deepEqual([a.dados.resultado, a.dados.canal, a.dados.entrega], ['letra', 'servidor', 'dm']);
  const texto = JSON.stringify(auditorias);
  for (const proibido of ['linha um', 'Banda Teste', 'Faixa de Teste', 'LRCLIB', 'Disco de Teste']) assert.ok(!texto.includes(proibido), proibido);
});

say('4. O chat do app');

await test('a pré-rota do app devolve a letra inteira (texto simples) e audita sem conteúdo', async () => {
  const antes = auditorias.length;
  const f = lrclibFalso({ resultados: [ITEM_TESTE] });
  const ctx = { userId: DONO, role: 'OWNER', memoryScope: 'personal', platform: 'api' };
  const r = await preRotaDeLetra({ ctx, message: 'qual a letra de Banda Teste - Faixa de Teste?' }, { fetchImpl: f.fetchImpl, audit: auditar });
  assert.equal(r.kind, 'letra.letra');
  assert.ok(r.reply.startsWith('Banda Teste — Faixa de Teste (Disco de Teste)\n\n'), r.reply);
  assert.ok(!r.reply.includes('**'), 'o app mostra o texto cru: sem marcação do Discord');
  assert.ok(r.reply.includes(LETRA_A));
  assert.ok(r.reply.trimEnd().endsWith('Letra: LRCLIB'));
  assert.deepEqual(auditorias[antes].dados.canal, 'app');
  assert.ok(!JSON.stringify(auditorias[antes]).includes('linha um'));
  assert.equal(await preRotaDeLetra({ ctx, message: 'toca a música Faixa de Teste' }, { fetchImpl: f.fetchImpl, audit: auditar }), null);
  assert.equal(await preRotaDeLetra({ ctx, message: 'qual a letra de Banda Teste - Faixa de Teste?' }, { env: { YUI_LETRAS: 'off' }, fetchImpl: f.fetchImpl, audit: auditar }), null);
  assert.equal(await preRotaDeLetra({ ctx: null, message: 'qual a letra de Faixa de Teste?' }, { fetchImpl: f.fetchImpl }), null);
  const nao = await preRotaDeLetra({ ctx, message: 'qual a letra de Banda Teste - Faixa de Teste?' }, { fetchImpl: lrclibFalso({ resultados: [] }).fetchImpl, audit: auditar });
  assert.equal(nao.kind, 'letra.nao-achei');
  const fora = await preRotaDeLetra({ ctx, message: 'qual a letra de Banda Teste - Faixa de Teste?' }, { fetchImpl: lrclibFalso({ status: 503 }).fetchImpl, audit: auditar });
  assert.equal(fora.kind, 'letra.indisponivel');
});

say('5. A ferramenta yui_letra_buscar do Yui Desktop');

const CTX = { ...buildContext({ platform: 'api', userId: DONO, isDM: true }), principal: { tipo: 'aparelho', aparelhoId: 'ap-letras-1', userId: DONO }, canal: 'desktop:owner' };
function servidorComLetras(fetchImpl, env = {}) {
  return S.criarFerramentasDoServidor({
    env: { ...process.env, ...env },
    deps: { letras: { fetchImpl }, memoriaLigada: () => false, auditoriaDaLetra: auditar, imagens: { disponivel: () => false, gerar: async () => ({ texto: 'x' }) }, aprovacoes: () => { throw new Error('leitura nunca pede aprovação'); } },
  });
}

await test('a ferramenta aparece com a descrição que manda usar ela em vez de abrir sites de letras, e some com YUI_LETRAS=off', () => {
  const sv = servidorComLetras(lrclibFalso().fetchImpl);
  const t = sv.listar(CTX).find((x) => x.function.name === 'yui_letra_buscar');
  assert.ok(t, 'yui_letra_buscar na lista');
  assert.match(t.function.description, /^Roda na Yui \(no servidor\), NÃO no PC do dono\./);
  assert.match(t.function.description, /em vez de abrir sites de letras/);
  assert.match(t.function.description, /Genius/);
  assert.match(t.function.description, /Se o dono não disse o artista, NÃO invente/);
  assert.match(t.function.description, /perguntar ao dono qual ele quer/);
  assert.deepEqual(Object.keys(t.function.parameters.properties).sort(), ['artista', 'busca', 'musica', 'palpite']);
  assert.deepEqual(t.function.parameters.required, ['busca']);
  const off = servidorComLetras(lrclibFalso().fetchImpl, { YUI_LETRAS: 'off' });
  assert.ok(!off.listar(CTX).some((x) => x.function.name === 'yui_letra_buscar'));
  assert.ok(sv.nomes().includes('yui_letra_buscar'));
});

await test('executa sem aprovação (só leitura): devolve a letra com a fonte; "artista" + "musica" montam a busca; instrumental, não achei e fora do ar', async () => {
  const antes = auditorias.length;
  const f = lrclibFalso({ resultados: [ITEM_TESTE] });
  const sv = servidorComLetras(f.fetchImpl);
  const oferecidas = new Set(sv.nomes());
  const r = await sv.executar({ ctx: CTX, nome: 'yui_letra_buscar', argumentos: { busca: 'Banda Teste - Faixa de Teste' }, oferecidas });
  assert.equal(r.decisao, 'allow');
  assert.equal(r.executou, true);
  assert.ok(r.conteudo.includes(LETRA_A));
  assert.ok(r.conteudo.includes('Banda Teste — Faixa de Teste (Disco de Teste)'));
  assert.ok(r.conteudo.trimEnd().endsWith('Letra: LRCLIB'));
  assert.equal(new URL(f.chamadas[0].url).searchParams.get('q'), 'Banda Teste - Faixa de Teste');
  const r2 = await sv.executar({ ctx: CTX, nome: 'yui_letra_buscar', argumentos: { busca: 'qualquer', artista: 'Banda Teste', musica: 'Faixa de Teste' }, oferecidas });
  assert.equal(r2.decisao, 'allow');
  assert.equal(new URL(f.chamadas.at(-1).url).searchParams.get('q'), 'Banda Teste - Faixa de Teste');
  const inst = await servidorComLetras(lrclibFalso({ resultados: [item({ trackName: 'Faixa de Teste', artistName: 'Banda Teste', instrumental: true, plainLyrics: null })] }).fetchImpl).executar({ ctx: CTX, nome: 'yui_letra_buscar', argumentos: { busca: 'Banda Teste - Faixa de Teste' }, oferecidas });
  assert.match(inst.conteudo, /instrumental/);
  const nao = await servidorComLetras(lrclibFalso({ resultados: [] }).fetchImpl).executar({ ctx: CTX, nome: 'yui_letra_buscar', argumentos: { busca: 'Banda Teste - Faixa de Teste' }, oferecidas });
  assert.match(nao.conteudo, /Não achei essa letra no LRCLIB/);
  const fora = await servidorComLetras(lrclibFalso({ falha: 'rede' }).fetchImpl).executar({ ctx: CTX, nome: 'yui_letra_buscar', argumentos: { busca: 'Banda Teste - Faixa de Teste' }, oferecidas });
  assert.match(fora.conteudo, /não respondeu/);
  const semBusca = await sv.executar({ ctx: CTX, nome: 'yui_letra_buscar', argumentos: {}, oferecidas });
  assert.equal(semBusca.decisao, 'argumentos');
  const naoOferecida = await sv.executar({ ctx: CTX, nome: 'yui_letra_buscar', argumentos: { busca: 'x y' }, oferecidas: new Set() });
  assert.equal(naoOferecida.decisao, 'desconhecida');
  const registros = auditorias.slice(antes).filter((a) => a.evento === 'letra.pedido');
  assert.ok(registros.length >= 5);
  assert.ok(registros.every((a) => a.dados.canal === 'desktop'));
  assert.ok(!JSON.stringify(registros).includes('linha um'));
});

await test('só o dono usa a ferramenta (a mesma política das outras yui_*)', async () => {
  const sv = servidorComLetras(lrclibFalso({ resultados: [ITEM_TESTE] }).fetchImpl);
  const membro = { ...CTX, role: 'MEMBER' };
  const r = await sv.executar({ ctx: membro, nome: 'yui_letra_buscar', argumentos: { busca: 'Banda Teste - Faixa de Teste' }, oferecidas: new Set(sv.nomes()) });
  assert.equal(r.decisao, 'deny');
  assert.ok(!r.conteudo.includes('linha um'));
});

say('6. Contrato do código');

await test('o módulo de letras não usa chave, e-mail nem a letra nos registros; o interruptor está no catálogo do painel com o padrão ativo', async () => {
  const fonte = ['src/core/letras/lrclib.js', 'src/core/letras/pedido.js', 'src/core/letras/servico.js', 'src/handlers/letrasHandler.js'].map((f) => fs.readFileSync(path.resolve(import.meta.dirname, '..', f), 'utf8')).join('\n');
  assert.ok(!/api[_-]?key|authorization|bearer/i.test(fonte), 'sem chave nenhuma');
  assert.ok(!/logger\./.test(fonte), 'nada de log com a letra');
  const { CATALOGO } = await import('../src/core/painelConfig.js');
  const c = CATALOGO.find((i) => i.chave === 'YUI_LETRAS');
  assert.ok(c);
  assert.equal(c.padrao, 'ativo');
  assert.deepEqual(c.opcoes, ['ativo', 'off']);
  assert.equal(c.reinicio, false);
  const s = CATALOGO.find((i) => i.chave === 'YUI_LETRAS_SERVIDOR');
  assert.ok(s);
  assert.equal(s.padrao, 'canal');
  assert.deepEqual(s.opcoes, ['canal', 'dm']);
  assert.equal(s.reinicio, false);
});

say('7. A fila de verdade do llmHandler (Porta de letras: DM, servidor e o caso do dono)');

// Nada sai da máquina: só o LRCLIB falso (pelo fetch global, que o cliente do processo usa quando ninguém injeta outro).
process.chdir(tmp);
const { default: axios } = await import('axios');
axios.post = async () => { throw new Error('offline (teste)'); };
axios.get = async () => { throw new Error('offline (teste)'); };
axios.request = async () => { throw new Error('offline (teste)'); };
net.Socket.prototype.connect = function bloqueado() { throw new Error('rede bloqueada no teste'); };
dns.promises.lookup = async () => { const e = new Error('ENOTFOUND (teste)'); e.code = 'ENOTFOUND'; throw e; };
dns.lookup = (host, opts, cb) => { const e = new Error('ENOTFOUND (teste)'); e.code = 'ENOTFOUND'; (typeof opts === 'function' ? opts : cb)(e); };
const lrclibDaFila = lrclibFalso({ resultados: [ITEM_TESTE] });
globalThis.fetch = async (url, init) => {
  if (String(url).startsWith('https://lrclib.net/')) return lrclibDaFila.fetchImpl(url, init);
  throw new Error('fetch bloqueado no teste');
};
const { default: config } = await import('../src/config/index.js');
config.saveHistory = false;
const { logger } = await import('../src/utils/logger.js');
for (const nivel of ['info', 'warn', 'error', 'debug']) logger[nivel] = () => {};
const llm = await import('../src/handlers/llmHandler.js');
// Gateway único (fase 2): o texto sai pelo AI Manager (backend "gateway"). O dublê repassa o pedido ao axios.post falso do teste (o provedor local e, em ordem, os da nuvem).
const aiManager = await import('../src/core/ai/manager.js');
const { instalarGatewayFalsoViaAxios } = await import('./helpers/gatewayFalsoViaAxios.js');
instalarGatewayFalsoViaAxios({ axios, urls: [config.localLlmUrl, config.hfApiUrl, config.groqApiUrl, config.geminiUrl], manager: aiManager });
const { esquecerClienteDoProcesso } = await import('../src/core/letras/lrclib.js');
console.log = console.warn = console.error = () => {}; // o llmHandler é falante: o resultado sai por say()

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (pred, ms = 30_000) => { const t0 = Date.now(); while (Date.now() - t0 < ms && !pred()) await sleep(20); return pred(); };
let seq = 0;
function mencao({ userId = '222222222222222222', guildId = null, content, dmFechada = false }) {
  const outs = [];
  const dms = [];
  const channelId = `chan-${++seq}`;
  const replyMsg = { id: `proc-${seq}`, async edit(p) { outs.push(p); return replyMsg; }, async delete() { return undefined; } };
  const msg = {
    id: `msg-${seq}`, content: `<@999> ${content}`, channelId, guildId, guild: guildId ? { id: guildId, name: 'Servidor Teste' } : null,
    author: { id: userId, tag: `u${userId}#0001`, username: `u${seq}`, bot: false, async send(p) { if (dmFechada) throw Object.assign(new Error('DM fechada'), { code: 50007 }); dms.push(p); return { id: 'dm' }; } },
    client: { user: { id: '999' } },
    mentions: { has: () => true, everyone: false, repliedUser: null, users: new Map() },
    channel: { id: channelId, name: 'geral', type: guildId ? 0 : 1, send: async (p) => { outs.push(p); return { id: 'sent' }; }, sendTyping: async () => {} },
    async reply(p) { outs.push(p); return replyMsg; },
    outs, dms,
  };
  return msg;
}
const textoDe = (p) => (typeof p === 'string' ? p : typeof p?.content === 'string' ? p.content : '');
const finais = (m) => m.outs.map(textoDe).filter((t) => t && !/Processando|Sua solicitação está na fila/.test(t));
async function falar(texto, opts = {}) {
  esquecerClienteDoProcesso();
  lrclibDaFila.chamadas.length = 0;
  const m = mencao({ content: texto, ...opts });
  await llm.addToQueue(texto, m, 'mention', { allowSearch: false, guildId: opts.guildId ?? undefined, searchPrompt: texto });
  const ok = await waitFor(() => finais(m).length > 0);
  assert.ok(ok, 'a fila não respondeu');
  await sleep(150);
  return m;
}
const FRASE_DO_DONO = 'oi, pode pesquisar a letra da música "Finch - Letter\'s to You" e me enviar aqui no discord';

await test('o caso do dono: na DM, a frase que antes recebia PRIVATE_SEARCH_NEEDS_EXPLICIT agora devolve a letra inteira (sem chamar IA nem pesquisa)', async () => {
  lrclibDaFila.estado.resultados = [item({})];
  const m = await falar(FRASE_DO_DONO, { userId: DONO });
  const t = finais(m).join('\n');
  assert.ok(t.includes('**Finch — Letters to You** (Say Hello to Sunshine)'), t.slice(0, 200));
  assert.ok(t.includes('linha um da letra de teste'));
  assert.ok(t.includes('Letra: LRCLIB'));
  assert.ok(!/PRIVATE_SEARCH|pesquis(a|ar) na web|explícit/i.test(t));
  assert.equal(lrclibDaFila.chamadas.length, 1);
  assert.equal(new URL(lrclibDaFila.chamadas[0].url).searchParams.get('q'), "Finch - Letter's to You");
  assert.equal(lrclibDaFila.chamadas[0].headers['User-Agent'], L.USER_AGENT);
});
await test('DM de outra pessoa: também a letra inteira', async () => {
  lrclibDaFila.estado.resultados = [ITEM_TESTE];
  const m = await falar('qual a letra de Banda Teste - Faixa de Teste?', { userId: '222222222222222222' });
  const t = finais(m).join('\n');
  assert.ok(t.includes('**Banda Teste — Faixa de Teste** (Disco de Teste)') && t.includes('linha dois da letra de teste') && t.includes('Letra: LRCLIB'), t.slice(0, 200));
  assert.equal(m.dms.length, 0, 'na DM a resposta é a própria conversa');
});
await test('canal de servidor (padrão): a letra inteira aparece no próprio canal, sem DM e sem @everyone, @here nem cargo', async () => {
  const m = await falar('yui, me manda a letra de Banda Teste - Faixa de Teste', { guildId: '700000000000000002' });
  const t = finais(m).join('\n');
  assert.ok(t.includes('**Banda Teste — Faixa de Teste** (Disco de Teste)') && t.includes('linha um da letra de teste') && t.includes('Letra: LRCLIB'), t.slice(0, 200));
  assert.ok(!t.includes('Te mandei a letra na DM'));
  assert.equal(m.dms.length, 0, 'nada vai na DM');
  const comLetra = m.outs.filter((x) => typeof x === 'object' && x && /linha um/.test(textoDe(x)));
  assert.ok(comLetra.length >= 1);
  for (const p of comLetra) assert.ok(p.allowedMentions && !(p.allowedMentions.parse ?? []).some((k) => k === 'everyone' || k === 'roles'), 'sem @everyone, @here nem cargo');
});
await test('canal de servidor com YUI_LETRAS_SERVIDOR=dm: a letra NÃO aparece no canal; chega na DM e o canal diz "Te mandei a letra na DM."', async () => {
  process.env.YUI_LETRAS_SERVIDOR = 'dm';
  try {
    const m = await falar('yui, me manda a letra de Banda Teste - Faixa de Teste', { guildId: '700000000000000002' });
    assert.deepEqual(finais(m), ['Te mandei a letra na DM.']);
    assert.ok(!m.outs.map(textoDe).join('\n').includes('linha um'));
    assert.ok(m.dms.length >= 1);
    assert.ok(m.dms.map(textoDe).join('\n').includes('linha um da letra de teste'));
  } finally { delete process.env.YUI_LETRAS_SERVIDOR; }
});
await test('canal de servidor com YUI_LETRAS_SERVIDOR=dm e a DM fechada: o canal diz que não conseguiu, sem a letra', async () => {
  process.env.YUI_LETRAS_SERVIDOR = 'dm';
  try {
    const m = await falar('yui, me manda a letra de Banda Teste - Faixa de Teste', { guildId: '700000000000000002', dmFechada: true });
    assert.equal(finais(m).length, 1);
    assert.match(finais(m)[0], /Não consegui te mandar a letra na DM/);
    assert.ok(!m.outs.map(textoDe).join('\n').includes('linha um'));
  } finally { delete process.env.YUI_LETRAS_SERVIDOR; }
});
await test('"toca a música X", "coloca X no rádio" e "qual música está tocando" NÃO vão ao LRCLIB (seguem para onde iam)', async () => {
  for (const frase of ['yui toca a música Faixa de Teste', 'yui coloca Faixa de Teste no rádio', 'yui qual música está tocando']) {
    esquecerClienteDoProcesso();
    lrclibDaFila.chamadas.length = 0;
    const m = mencao({ content: frase, guildId: '700000000000000002' });
    await llm.addToQueue(frase, m, 'mention', { allowSearch: false, guildId: '700000000000000002', searchPrompt: frase });
    await waitFor(() => finais(m).length > 0, 8000);
    await sleep(100);
    assert.equal(lrclibDaFila.chamadas.length, 0, frase);
    assert.ok(!finais(m).join('\n').includes('Letra: LRCLIB'), frase);
  }
});
await test('YUI_LETRAS=off: a frase não vai ao LRCLIB e a Porta não responde', async () => {
  process.env.YUI_LETRAS = 'off';
  try {
    esquecerClienteDoProcesso();
    lrclibDaFila.chamadas.length = 0;
    const frase = 'me manda a letra de Banda Teste - Faixa de Teste';
    const m = mencao({ content: frase });
    await llm.addToQueue(frase, m, 'mention', { allowSearch: false, searchPrompt: frase });
    await waitFor(() => finais(m).length > 0, 15000);
    await sleep(100);
    assert.equal(lrclibDaFila.chamadas.length, 0);
    assert.ok(!finais(m).join('\n').includes('Letra: LRCLIB'));
  } finally { delete process.env.YUI_LETRAS; }
});

say('8. Seguimento, cumprimento esticado e o artista na frente (04/12/2026)');

const { detectarSeguimentoDeLetra, buscaAlternativa } = await import('../src/core/letras/pedido.js');

await test('cumprimento esticado ("oii", "olaaa", "oiee", "opaa") vale como o normal; palavra que não é pedido continua barrando', () => {
  const d = (t) => detectarPedidoDeLetra(t, { direct: true });
  for (const [frase, busca] of [
    ['oii, pode me passar a letra de Banda Teste - Faixa de Teste', 'Banda Teste - Faixa de Teste'],
    ['olaaa yui, letra de Faixa de Teste', 'Faixa de Teste'],
    ['oiee me manda a letra da música Faixa de Teste', 'Faixa de Teste'],
    ['opaa, qual a letra de Faixa de Teste?', 'Faixa de Teste'],
    ['eaee yui, traz a letra de Faixa de Teste', 'Faixa de Teste'],
  ]) {
    const r = d(frase);
    assert.equal(r.letra, true, frase);
    assert.equal(r.busca, busca, frase);
  }
  for (const frase of ['oii essa letra é muito boa', 'oiii mudaram a letra de Faixa de Teste', 'nãooo quero a letra de Faixa de Teste']) assert.equal(d(frase).letra, false, frase);
});

await test('a FORMA do seguimento: "e a X?", "e da X?", "Artista - Música" sozinho, com aspas e com "também"', () => {
  const s = (t) => detectarSeguimentoDeLetra(t, { direct: true });
  for (const [frase, busca] of [
    ['E a Faixa de Teste?', 'Faixa de Teste'],
    ['e a Banda Teste - Faixa de Teste ?', 'Banda Teste - Faixa de Teste'],
    ['Banda Teste - Faixa de Teste', 'Banda Teste - Faixa de Teste'],
    ['e da Banda Teste - Faixa de Teste?', 'Banda Teste - Faixa de Teste'],
    ['e "Faixa de Teste"?', 'Faixa de Teste'],
    ['e a Faixa de Teste também?', 'Faixa de Teste'],
    ['e Faixa de Teste por favor', 'Faixa de Teste'],
    ['O Grupo - Faixa de Teste', 'O Grupo - Faixa de Teste'],
    ['<@999> e a Faixa de Teste?', 'Faixa de Teste'],
  ]) {
    const r = s(frase);
    assert.equal(r.letra, true, frase);
    assert.equal(r.busca, busca, frase);
  }
});

await test('o que NÃO é seguimento: "e aí?", "e você?", "e a outra?", "e a tradução?", "e o clipe?", risada, outra frase, link e contexto errado', () => {
  const s = (t, ctx = { direct: true }) => detectarSeguimentoDeLetra(t, ctx).letra;
  for (const frase of [
    'e aí?', 'e ai, tudo bem?', 'e você?', 'e a outra?', 'e a tradução?', 'e o clipe?', 'e agora?', 'e o que significa?', 'e essa?', 'e a próxima?',
    'e a Faixa de Teste? gostei muito dela', 'kkkk', 'e kkkk', 'obrigado', 'valeu!', 'beleza', 'toca a música Faixa de Teste', 'qual música está tocando',
    `e a ${'palavra '.repeat(30)}`, 'e a https://exemplo.invalid/musica', 'e a letra traduzida?', 'e me explica a Faixa de Teste', '', 'e',
    'e a Faixa\nde Teste',
  ]) assert.equal(s(frase), false, frase);
  for (const ctx of [{}, { direct: false }, { direct: true, voice: true }, { direct: true, radioMode: true }, { direct: true, disableTools: true }, { direct: true, thirdPartyPrompt: true }, { direct: true, hasAttachment: true }]) {
    assert.equal(s('e a Faixa de Teste?', ctx), false, JSON.stringify(ctx));
  }
});

await test('buscaAlternativa: "Música do Artista" vira "Artista - Música" no ÚLTIMO do/da/de; com separador ou sem ligação, null', () => {
  assert.equal(buscaAlternativa('letter to you do finch'), 'finch - letter to you');
  assert.equal(buscaAlternativa('Faixa de Teste do Banda Teste'), 'Banda Teste - Faixa de Teste');
  assert.equal(buscaAlternativa('Validation de Yun Li'), 'Yun Li - Validation');
  assert.equal(buscaAlternativa('Banda Teste - Faixa de Teste'), null);
  assert.equal(buscaAlternativa('Faixa'), null);
  assert.equal(buscaAlternativa(''), null);
  assert.equal(buscaAlternativa('x do y'), null);
});

/** LRCLIB falso que responde pelo texto da busca: `achaSe(q)` decide se devolve o item. */
function lrclibPorBusca(achaSe, resultado = ITEM_TESTE) {
  const buscas = [];
  const fetchImpl = async (url) => {
    const q = new URL(String(url)).searchParams.get('q');
    buscas.push(q);
    return new Response(JSON.stringify(achaSe(q) ? [resultado] : []), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { fetchImpl, buscas };
}

await test('seguimento no serviço: só depois de um pedido de letra da MESMA conversa, até 10 min, e outra fala direta encerra', async () => {
  SV.esquecerSeguimentos();
  let agora = 1_000_000;
  const relogio = () => agora;
  const f = lrclibPorBusca(() => true);
  const pedir = (texto, conversa = 'discord:777:dm') => SV.resolverPedidoDeLetra({ texto, env: {}, conversa }, { fetchImpl: f.fetchImpl, agora: relogio });
  // sem conversa, ou sem pedido antes: "e a X?" não é nada
  assert.equal((await SV.resolverPedidoDeLetra({ texto: 'e a Faixa de Teste?', env: {} }, { fetchImpl: f.fetchImpl, agora: relogio })).handled, false);
  assert.equal((await pedir('e a Faixa de Teste?')).handled, false);
  assert.equal(f.buscas.length, 0);
  // pedido -> seguimento -> seguimento (a corrente continua)
  const p1 = await pedir('me manda a letra de Banda Teste - Faixa de Teste');
  assert.deepEqual([p1.handled, p1.tipo, p1.via], [true, 'letra', 'pedido']);
  agora += 60_000;
  const p2 = await pedir('E a Faixa de Teste?');
  assert.deepEqual([p2.handled, p2.tipo, p2.via], [true, 'letra', 'seguimento']);
  assert.equal(f.buscas.at(-1), 'Faixa de Teste');
  agora += 9 * 60_000;
  const p3 = await pedir('Banda Teste - Faixa de Teste');
  assert.deepEqual([p3.handled, p3.via], [true, 'seguimento']);
  // outra conversa (outra pessoa, ou a mesma pessoa num servidor) não herda
  assert.equal((await pedir('e a Faixa de Teste?', 'discord:888:dm')).handled, false);
  assert.equal((await pedir('e a Faixa de Teste?', 'discord:777:555')).handled, false);
  // passou de 10 min: acabou
  agora += 10 * 60_000 + 1;
  assert.equal((await pedir('e a Faixa de Teste?')).handled, false);
  // outra fala direta no meio encerra
  await pedir('me manda a letra de Banda Teste - Faixa de Teste');
  assert.equal((await pedir('e aí, tudo bem?')).handled, false);
  assert.equal((await pedir('e a Faixa de Teste?')).handled, false);
  // o "não achei" também abre o seguimento ("Tenta escrever Artista - Música" -> a pessoa escreve "Artista - Música")
  const nada = lrclibPorBusca(() => false);
  const n1 = await SV.resolverPedidoDeLetra({ texto: 'pode me passar a letra da Faixa Inexistente?', env: {}, conversa: 'discord:999:dm' }, { fetchImpl: nada.fetchImpl, agora: relogio });
  assert.equal(n1.tipo, 'nao-achei');
  const n2 = await SV.resolverPedidoDeLetra({ texto: 'Banda Teste - Faixa de Teste', env: {}, conversa: 'discord:999:dm' }, { fetchImpl: f.fetchImpl, agora: relogio });
  assert.deepEqual([n2.handled, n2.tipo, n2.via], [true, 'letra', 'seguimento']);
  // YUI_LETRAS=off desliga o seguimento junto
  assert.equal((await SV.resolverPedidoDeLetra({ texto: 'e a Faixa de Teste?', env: { YUI_LETRAS: 'off' }, conversa: 'discord:999:dm' }, { fetchImpl: f.fetchImpl, agora: relogio })).handled, false);
});

await test('"não achei" de "Música do Artista": 2ª busca com o artista na frente; com o separador ou achando de primeira, uma busca só', async () => {
  SV.esquecerSeguimentos();
  const f = lrclibPorBusca((q) => q.includes(' - '));
  const r = await SV.resolverPedidoDeLetra({ texto: 'traz a letra de Faixa de Teste do Banda Teste', env: {} }, { fetchImpl: f.fetchImpl });
  assert.equal(r.tipo, 'letra');
  assert.deepEqual(f.buscas, ['Faixa de Teste do Banda Teste', 'Banda Teste - Faixa de Teste']);
  const g = lrclibPorBusca(() => false);
  const nao = await SV.resolverPedidoDeLetra({ texto: 'letra de Banda Teste - Faixa de Teste', env: {} }, { fetchImpl: g.fetchImpl });
  assert.equal(nao.tipo, 'nao-achei');
  assert.equal(g.buscas.length, 1);
  const h = lrclibPorBusca(() => true);
  await SV.resolverPedidoDeLetra({ texto: 'traz a letra de Faixa de Teste do Banda Teste', env: {} }, { fetchImpl: h.fetchImpl });
  assert.equal(h.buscas.length, 1);
  const fora = await SV.resolverPedidoDeLetra({ texto: 'traz a letra de Faixa de Teste do Banda Teste', env: {} }, { fetchImpl: lrclibFalso({ status: 503 }).fetchImpl });
  assert.equal(fora.tipo, 'indisponivel', 'fora do ar não tenta a 2ª busca');
});

await test('Discord: o seguimento entra na auditoria só como via "seguimento", sem o nome da música; o pedido comum não muda o registro', async () => {
  SV.esquecerSeguimentos();
  const regs = [];
  const aud = (evento, ctx, dados) => regs.push({ evento, dados });
  const f = lrclibPorBusca(() => true);
  const base = { direct: true, guildId: null, author: null, ctx: { userId: '555555555555555555', role: 'MEMBER', platform: 'discord' } };
  const r1 = await rotearLetraDoDiscord({ ...base, text: 'me manda a letra de Banda Teste - Faixa de Teste' }, { fetchImpl: f.fetchImpl, audit: aud });
  const r2 = await rotearLetraDoDiscord({ ...base, text: 'e a Faixa de Teste?' }, { fetchImpl: f.fetchImpl, audit: aud });
  assert.deepEqual([r1.handled, r1.via, r2.handled, r2.via], [true, 'pedido', true, 'seguimento']);
  assert.ok(r2.text.includes('linha um da letra de teste'));
  assert.deepEqual(Object.keys(regs[0].dados).sort(), ['canal', 'chars', 'entrega', 'resultado']);
  assert.deepEqual(Object.keys(regs[1].dados).sort(), ['canal', 'chars', 'entrega', 'resultado', 'via']);
  assert.equal(regs[1].dados.via, 'seguimento');
  assert.ok(!JSON.stringify(regs).includes('Faixa de Teste'));
  // sem pessoa no contexto não há conversa: nada de seguimento
  const semPessoa = await rotearLetraDoDiscord({ ...base, ctx: null, text: 'e a Faixa de Teste?' }, { fetchImpl: f.fetchImpl, audit: aud });
  assert.equal(semPessoa.handled, false);
});

await test('app: "e a X?" logo depois de um pedido de letra também devolve a letra', async () => {
  SV.esquecerSeguimentos();
  const f = lrclibPorBusca(() => true);
  const ctx = { userId: DONO, role: 'OWNER', memoryScope: 'personal', platform: 'api' };
  assert.equal(await preRotaDeLetra({ ctx, message: 'e a Faixa de Teste?' }, { fetchImpl: f.fetchImpl, audit: auditar }), null);
  assert.equal((await preRotaDeLetra({ ctx, message: 'qual a letra de Banda Teste - Faixa de Teste?' }, { fetchImpl: f.fetchImpl, audit: auditar })).kind, 'letra.letra');
  const r = await preRotaDeLetra({ ctx, message: 'e a Faixa de Teste?' }, { fetchImpl: f.fetchImpl, audit: auditar });
  assert.equal(r.kind, 'letra.letra');
  assert.equal(auditorias.at(-1).dados.via, 'seguimento');
});

await test('o caso do dono de 04/12 pela fila do Discord: pedido, "e a X?" com a letra inteira, "e aí, tudo bem?" encerra e o "e a X?" seguinte volta para a conversa', async () => {
  SV.esquecerSeguimentos();
  const U = '444444444444444444';
  lrclibDaFila.estado.resultados = [ITEM_TESTE];
  const m1 = await falar('me manda a letra de Banda Teste - Faixa de Teste', { userId: U });
  assert.ok(finais(m1).join('\n').includes('linha um da letra de teste'));
  const m2 = await falar('e a Faixa de Teste?', { userId: U });
  const t2 = finais(m2).join('\n');
  assert.ok(t2.includes('**Banda Teste — Faixa de Teste**') && t2.includes('linha um da letra de teste') && t2.includes('Letra: LRCLIB'), t2.slice(0, 200));
  assert.equal(new URL(lrclibDaFila.chamadas[0].url).searchParams.get('q'), 'Faixa de Teste');
  const m3 = await falar('e aí, tudo bem?', { userId: U });
  assert.equal(lrclibDaFila.chamadas.length, 0);
  assert.ok(!finais(m3).join('\n').includes('Letra: LRCLIB'));
  const m4 = await falar('e a Faixa de Teste?', { userId: U });
  assert.equal(lrclibDaFila.chamadas.length, 0, 'o seguimento acabou: a fala volta para a conversa');
  assert.ok(!finais(m4).join('\n').includes('Letra: LRCLIB'));
});

say('9. Genius, a pergunta "qual artista?" e a chave no Desktop (04/12/2026)');

const G = await import('../src/core/letras/genius.js');
const { escolherOpcao, respostaComoArtista, temArtistaNaBusca } = await import('../src/core/letras/pedido.js');
const TOKEN_TESTE = 'tokenDeTesteDoGenius_0123456789abcdef';
const hit = (titulo, artista, views, slug = `${artista} ${titulo}`) => ({
  type: 'song', result: { title: titulo, primary_artist: { name: artista }, url: `https://genius.com/${slug.replace(/[^A-Za-z0-9]+/g, '-')}-lyrics`, stats: { pageviews: views } },
});
/** O Genius falso: guarda as chamadas e responde os hits do cenário (`porBusca(q)` decide pela busca). */
function geniusFalso({ hits = [], status = 200, falha = null, porBusca = null } = {}) {
  const chamadas = [];
  const fetchImpl = async (url, init = {}) => {
    chamadas.push({ url: String(url), method: init.method, headers: init.headers ?? {} });
    if (falha === 'rede') throw new TypeError('fetch failed');
    const lista = porBusca ? porBusca(new URL(String(url)).searchParams.get('q')) : hits;
    return new Response(JSON.stringify({ meta: { status }, response: { hits: lista } }), { status, headers: { 'content-type': 'application/json' } });
  };
  return { fetchImpl, chamadas };
}
/** LRCLIB falso que responde uma LISTA pelo texto da busca. */
function lrclibPor(fn) {
  const buscas = [];
  const fetchImpl = async (url) => {
    const q = new URL(String(url)).searchParams.get('q');
    buscas.push(q);
    return new Response(JSON.stringify(fn(q) ?? []), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { fetchImpl, buscas };
}
const FAIXA_A = item({ id: 11, trackName: 'Faixa de Teste', artistName: 'Banda Teste', albumName: 'Disco A' });
const FAIXA_B = item({ id: 12, trackName: 'Faixa de Teste', artistName: 'Outra Banda', albumName: 'Disco B', plainLyrics: LETRA_B });
const FAIXA_C = item({ id: 13, trackName: 'Faixa de Teste (Ao Vivo)', artistName: 'Terceira Banda', albumName: 'Disco C', plainLyrics: LETRA_B });
const DUAS_BANDAS = (q) => (q === 'Faixa de Teste' ? [FAIXA_A, FAIXA_B, FAIXA_A, FAIXA_B, FAIXA_A, FAIXA_B] : q.startsWith('Outra Banda') ? [FAIXA_A, FAIXA_B] : q.startsWith('Banda Teste') ? [FAIXA_B, FAIXA_A] : []);

await test('cliente do Genius: GET /search?q= com o token SÓ no cabeçalho Authorization; sem token (ou inválido) nem vai à rede; 401, 500, rede e prazo viram motivo, nunca erro', async () => {
  const env = { GENIUS_ACCESS_TOKEN: TOKEN_TESTE };
  const f = geniusFalso({ hits: [hit('Faixa de Teste', 'Banda Teste', 900)] });
  const c = G.criarClienteGenius({ fetchImpl: f.fetchImpl });
  const r = await c.buscar('Faixa de Teste', { env });
  assert.deepEqual(r, { ok: true, musicas: [{ titulo: 'Faixa de Teste', artista: 'Banda Teste', url: 'https://genius.com/Banda-Teste-Faixa-de-Teste-lyrics', views: 900 }] });
  const u = new URL(f.chamadas[0].url);
  assert.equal(`${u.origin}${u.pathname}`, 'https://api.genius.com/search');
  assert.equal([...u.searchParams.keys()].join(','), 'q');
  assert.equal(u.searchParams.get('q'), 'Faixa de Teste');
  assert.equal(f.chamadas[0].method, 'GET');
  assert.equal(f.chamadas[0].headers.Authorization, `Bearer ${TOKEN_TESTE}`);
  assert.ok(!f.chamadas[0].url.includes(TOKEN_TESTE), 'o token nunca vai na URL');
  assert.ok(!JSON.stringify(r).includes(TOKEN_TESTE));
  for (const semToken of [{}, { GENIUS_ACCESS_TOKEN: '' }, { GENIUS_ACCESS_TOKEN: 'curto' }, { GENIUS_ACCESS_TOKEN: 'tem espaço no meio do token 123456' }]) {
    assert.deepEqual(await c.buscar('Outra Faixa', { env: semToken }), { ok: false, motivo: 'sem-chave' });
    assert.equal(G.geniusLigado(semToken), false);
  }
  assert.equal(f.chamadas.length, 1, 'sem token, nada sai da máquina');
  assert.equal(G.geniusLigado(env), true);
  const motivo = async (falso) => (await G.criarClienteGenius({ fetchImpl: falso.fetchImpl }).buscar('Faixa Qualquer', { env })).motivo;
  assert.equal(await motivo(geniusFalso({ status: 401 })), 'chave-recusada');
  assert.equal(await motivo(geniusFalso({ status: 403 })), 'chave-recusada');
  assert.equal(await motivo(geniusFalso({ status: 500 })), 'indisponivel');
  assert.equal(await motivo(geniusFalso({ falha: 'rede' })), 'indisponivel');
  assert.equal(await motivo(geniusFalso({ hits: [] })), 'nao-achei');
  const pendurado = G.criarClienteGenius({ fetchImpl: (url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new Error('abortado')))), prazoMs: 30 });
  assert.deepEqual(await pendurado.buscar('Faixa Qualquer', { env }), { ok: false, motivo: 'indisponivel' });
  assert.equal(G.PRAZO_MS, 6000);
});

await test('cliente do Genius: cache de 24 h só das listas achadas (o "não achei" não fica guardado)', async () => {
  const env = { GENIUS_ACCESS_TOKEN: TOKEN_TESTE };
  let agora = 0;
  const f = geniusFalso({ hits: [hit('Faixa de Teste', 'Banda Teste', 10)] });
  const c = G.criarClienteGenius({ fetchImpl: f.fetchImpl, agora: () => agora });
  await c.buscar('Faixa de Teste', { env });
  await c.buscar('faixa  de   TESTE', { env });
  assert.equal(f.chamadas.length, 1);
  agora += G.CACHE_TTL_MS + 1;
  await c.buscar('Faixa de Teste', { env });
  assert.equal(f.chamadas.length, 2);
  const vazio = geniusFalso({ hits: [] });
  const c2 = G.criarClienteGenius({ fetchImpl: vazio.fetchImpl });
  await c2.buscar('Nada Aqui', { env });
  await c2.buscar('Nada Aqui', { env });
  assert.equal(vazio.chamadas.length, 2);
});

await test('as músicas do Genius: só "song" com título e artista; as páginas de tradução do próprio Genius ficam de fora; só link https://genius.com', () => {
  const m = G.musicasDoGenius({ response: { hits: [
    hit('Faixa de Teste', 'Banda Teste', 50),
    { type: 'artist', result: { name: 'Banda Teste' } },
    hit('Faixa de Teste (Tradução em Português)', 'Genius Brasil Traduções', 999),
    hit('Faixa de Teste (English Translation)', 'Genius English Translations', 999),
    { type: 'song', result: { title: 'Faixa de Teste', primary_artist: { name: 'Banda Falsa' }, url: 'https://genius.com.golpe.example/x', stats: {} } },
    { type: 'song', result: { title: '', primary_artist: { name: 'Sem Título' } } },
  ] } });
  assert.deepEqual(m.map((x) => x.artista), ['Banda Teste', 'Banda Falsa']);
  assert.deepEqual([m[1].url, m[1].views], ['', 0], 'link de outro site vira vazio');
  assert.deepEqual(G.musicasDoGenius(null), []);
  for (const u of ['http://genius.com/x', 'https://user:senha@genius.com/x', 'https://genius.com:8443/x', 'https://api.genius.com/x', 'javascript:alert(1)', '']) assert.equal(G.linkDoGenius(u), '', u);
  assert.equal(G.linkDoGenius('https://genius.com/Banda-teste-faixa-lyrics'), 'https://genius.com/Banda-teste-faixa-lyrics');
});

await test('o que o Genius diz do pedido: um artista ou um bem mais visto (5x) decide; sem vencedor, dúvida com até 5 opções da mais vista para a menos; título e artista em qualquer ordem', () => {
  const lista = (...hits) => G.musicasDoGenius({ response: { hits } });
  let l = G.lerPedidoNoGenius(lista(hit('Faixa de Teste', 'Banda Teste', 10), hit('Outra Faixa', 'Outra Banda', 999)), 'Faixa de Teste');
  assert.deepEqual([l.tipo, l.duvida, l.escolhida.artista], ['titulo', false, 'Banda Teste']);
  const claro = lista(hit('Faixa de Teste', 'Outra Banda', 100), hit('Faixa de Teste', 'Banda Teste', 500));
  l = G.lerPedidoNoGenius(claro, 'faixa de teste');
  assert.deepEqual([l.duvida, l.escolhida.artista], [false, 'Banda Teste']);
  l = G.lerPedidoNoGenius(lista(hit('Faixa de Teste', 'Outra Banda', 101), hit('Faixa de Teste', 'Banda Teste', 500)), 'Faixa de Teste');
  assert.deepEqual([l.duvida, l.escolhida, l.opcoes.map((o) => o.artista)], [true, null, ['Banda Teste', 'Outra Banda']], 'menos de 5x: dúvida');
  const seis = ['Alfa', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'].map((x, i) => hit('Faixa de Teste', `Banda ${x}`, 100 + i * 10));
  l = G.lerPedidoNoGenius(lista(...seis, hit('Faixa de Teste', 'BANDA ALFA', 1)), 'Faixa de Teste');
  assert.equal(l.duvida, true);
  assert.deepEqual(l.opcoes.map((o) => o.artista), ['Banda Foxtrot', 'Banda Echo', 'Banda Delta', 'Banda Charlie', 'Banda Bravo']);
  for (const p of ['Faixa de Teste Banda Teste', 'Banda Teste Faixa de Teste', 'Faixa de Teste do Banda Teste', 'Banda Teste - Faixa de Teste']) {
    l = G.lerPedidoNoGenius(claro, p);
    assert.deepEqual([l.tipo, l.escolhida?.artista], ['musica', 'Banda Teste'], p);
  }
  assert.deepEqual([G.lerPedidoNoGenius(claro, 'faixa de teste outra banda').escolhida?.artista], ['Outra Banda']);
  assert.deepEqual(G.lerPedidoNoGenius(claro, 'Faixa Desconhecida'), { tipo: 'nenhum' }, 'sem link de palpite');
  assert.deepEqual(G.lerPedidoNoGenius([], 'Faixa de Teste'), { tipo: 'nenhum' });
  assert.ok(G.mesmoArtista('BANDA TESTE', 'Banda Teste') && G.mesmoArtista('The Banda Teste', 'Banda Teste') && !G.mesmoArtista('Outra Banda', 'Banda Teste') && !G.mesmoArtista('', ''));
});

await test('a resposta à pergunta: número, ordinal, nome (inteiro ou parte única) e "a do X"; nada de escolha ambígua, fora da lista ou fora de contexto; artista fora da lista só com cara de nome', () => {
  const o = [{ artista: 'Banda Teste' }, { artista: 'Outra Banda' }, { artista: 'Grupo Alfa' }];
  for (const [t, a] of [['2', 'Outra Banda'], ['o 3', 'Grupo Alfa'], ['3º', 'Grupo Alfa'], ['opção 1', 'Banda Teste'], ['a primeira', 'Banda Teste'], ['última', 'Grupo Alfa'],
    ['a do grupo alfa', 'Grupo Alfa'], ['alfa', 'Grupo Alfa'], ['Outra Banda', 'Outra Banda'], ['pode ser a do Banda Teste', 'Banda Teste'], ['<@999> 2', 'Outra Banda']]) {
    assert.equal(escolherOpcao(t, o)?.artista, a, t);
  }
  for (const t of ['banda', '4', '0', 'nenhuma', 'quinta', '', 'https://genius.com/x', 'a do Grupo Beta', 'linha um\nlinha dois']) assert.equal(escolherOpcao(t, o), null, t);
  assert.equal(escolherOpcao('2', o, { direct: false }), null);
  assert.equal(escolherOpcao('2', o, { direct: true, voice: true }), null);
  assert.equal(escolherOpcao('2', []), null);
  for (const [t, a] of [['a do Grupo Beta', 'Grupo Beta'], ['O Grupo', 'O Grupo'], ['do Coletivo Teste', 'Coletivo Teste'], ['é a do Banda Nova', 'Banda Nova']]) assert.equal(respostaComoArtista(t), a, t);
  for (const t of ['nenhum', 'deixa pra lá', 'obrigado!', 'a original', 'kkkkk', 'qual a diferença?', 'uma frase longa demais que não é nome de artista nenhum aqui', 'x']) assert.equal(respostaComoArtista(t), null, t);
  assert.equal(respostaComoArtista('Grupo Beta', { direct: false }), null);
  assert.deepEqual(['Faixa de Teste', 'Faixa de Teste do Banda Teste', 'Banda Teste - Faixa de Teste'].map(temArtistaNaBusca), [false, false, true], 'só o separador é certeza ("Garota de Ipanema" tem "de")');
});

await test('opcoesDeArtista: um por artista, só o título exato e com letra, sem "Various Artists" nem " - Topic", do que mais aparece para o que menos; o cliente vai à rede uma vez e o buscar seguinte usa a mesma lista', async () => {
  const lista = [
    FAIXA_B, FAIXA_A, FAIXA_A,
    item({ trackName: 'Faixa de Teste', artistName: 'Banda Teste - Topic' }),
    item({ trackName: 'Faixa de Teste', artistName: 'Various Artists' }),
    item({ trackName: 'Faixa de Teste Remix Estendido', artistName: 'Grupo Alfa' }),
    item({ trackName: 'Faixa de Teste', artistName: 'Grupo Sem Letra', plainLyrics: '', syncedLyrics: '' }),
    item({ trackName: 'Faixa de Teste', artistName: 'Grupo Instrumental', instrumental: true, plainLyrics: '', syncedLyrics: '' }),
    FAIXA_C,
  ];
  assert.deepEqual(L.opcoesDeArtista(lista, 'Faixa de Teste').map((x) => [x.artista, x.n]), [['Banda Teste', 3], ['Outra Banda', 1], ['Terceira Banda', 1]]);
  assert.deepEqual(L.opcoesDeArtista(lista, 'Banda Teste - Faixa de Teste'), [], 'com o artista no pedido não há o que perguntar');
  const f = lrclibPor(() => lista);
  const c = L.criarClienteLrclib({ fetchImpl: f.fetchImpl });
  assert.equal((await c.opcoes('Faixa de Teste')).ok, true);
  assert.equal((await c.buscar('Faixa de Teste')).ok, true);
  assert.equal(f.buscas.length, 1);
  assert.deepEqual(await L.criarClienteLrclib({ fetchImpl: lrclibFalso({ status: 500 }).fetchImpl }).opcoes('Faixa de Teste'), { ok: false, motivo: 'indisponivel' });
});

await test('sem o Genius: o título de mais de um artista (2 ou mais versões cada, nenhum dominante) vira a pergunta; "2", "a segunda" e o nome escolhem; a letra vem do LRCLIB', async () => {
  SV.esquecerSeguimentos();
  const f = lrclibPor(DUAS_BANDAS);
  const pedir = (texto) => SV.resolverPedidoDeLetra({ texto, env: {}, conversa: 'discord:321:dm' }, { fetchImpl: f.fetchImpl, agora: () => 5_000_000 });
  const p = await pedir('me manda a letra de Faixa de Teste');
  assert.deepEqual([p.handled, p.tipo, p.via, p.chars], [true, 'pergunta', 'pedido', 0]);
  assert.equal(p.texto, 'Achei "Faixa de Teste" de mais de um artista. Qual você quer?\n1. Banda Teste\n2. Outra Banda\nMe responde com o número ou o nome do artista. Se não for nenhum desses, manda "Artista - Música".');
  assert.deepEqual(f.buscas, ['Faixa de Teste'], 'uma ida ao LRCLIB para a pergunta');
  const r = await pedir('2');
  assert.deepEqual([r.tipo, r.via], ['letra', 'escolha']);
  assert.ok(r.texto.startsWith('**Outra Banda — Faixa de Teste**') && r.texto.includes('verso um da outra letra inventada'));
  assert.equal(f.buscas.at(-1), 'Outra Banda - Faixa de Teste');
  assert.equal((await pedir('2')).handled, false, 'a pergunta vale uma vez');
  for (const [resposta, artista] of [['a segunda', 'Outra Banda'], ['o 1', 'Banda Teste'], ['a do Outra Banda', 'Outra Banda'], ['banda teste', 'Banda Teste'], ['última', 'Outra Banda']]) {
    assert.equal((await pedir('letra de Faixa de Teste')).tipo, 'pergunta');
    const e = await pedir(resposta);
    assert.deepEqual([e.tipo, e.via], ['letra', 'escolha'], resposta);
    assert.ok(e.texto.startsWith(`**${artista} — Faixa de Teste**`), resposta);
  }
});

await test('sem o Genius e sem dúvida clara não há pergunta (um domina com 3+ versões e 3x o segundo; ou menos de 2 artistas com 3+ versões); sem conversa ou com o artista no pedido, a Yui nunca pergunta', async () => {
  SV.esquecerSeguimentos();
  const caso = async (lista, conversa = 'app:77') => {
    const f = lrclibPor((q) => (q === 'Faixa de Teste' ? lista : q === 'Banda Teste - Faixa de Teste' ? [FAIXA_A] : []));
    const r = await SV.resolverPedidoDeLetra({ texto: 'letra de Faixa de Teste', env: {}, conversa }, { fetchImpl: f.fetchImpl });
    return [r.tipo, f.buscas];
  };
  const vezes = (x, n) => Array.from({ length: n }, () => x);
  assert.deepEqual(await caso([...vezes(FAIXA_A, 6), ...vezes(FAIXA_B, 2)]), ['letra', ['Faixa de Teste', 'Banda Teste - Faixa de Teste']], '6 contra 2: domina');
  assert.deepEqual(await caso([FAIXA_B, ...vezes(FAIXA_A, 3)]), ['letra', ['Faixa de Teste', 'Banda Teste - Faixa de Teste']], '3 contra 1: domina');
  assert.deepEqual(await caso([...vezes(FAIXA_A, 3), ...vezes(FAIXA_B, 2)]), ['letra', ['Faixa de Teste']], '3 contra 2: nem domina nem há 2 com 3+ versões: a busca de sempre, com a mesma lista (sem 2ª ida)');
  assert.deepEqual(await caso([FAIXA_A, FAIXA_B, FAIXA_A, FAIXA_B]), ['letra', ['Faixa de Teste']], '2 versões cada (covers): a busca de sempre');
  assert.deepEqual(await caso([FAIXA_A, FAIXA_B]), ['letra', ['Faixa de Teste']], 'uma versão cada: a busca de sempre');
  assert.deepEqual(await caso([...vezes(FAIXA_A, 3), ...vezes(FAIXA_B, 3)], null), ['letra', ['Faixa de Teste']], 'sem conversa não há para onde a resposta voltar');
  const f = lrclibPor(DUAS_BANDAS);
  const r = await SV.resolverPedidoDeLetra({ texto: 'letra de Faixa de Teste do Banda Teste', env: {}, conversa: 'app:78' }, { fetchImpl: f.fetchImpl });
  assert.ok(r.texto.startsWith('**Banda Teste — Faixa de Teste**'), 'com o artista no pedido: nada de pergunta');
  assert.deepEqual(f.buscas, ['Faixa de Teste do Banda Teste', 'Banda Teste - Faixa de Teste'], 'a lista das opções serve de 1ª busca; a 2ª é a com o artista na frente');
  const g = lrclibPor(DUAS_BANDAS);
  await SV.resolverPedidoDeLetra({ texto: 'letra de Banda Teste - Faixa de Teste', env: {}, conversa: 'app:79' }, { fetchImpl: g.fetchImpl });
  assert.deepEqual(g.buscas, ['Banda Teste - Faixa de Teste'], 'com o separador: uma busca só');
});

await test('a resposta fora da lista ("a do Terceira Banda") busca "Artista - Música"; outra fala, um pedido novo, 10 min ou contexto errado encerram a pergunta', async () => {
  SV.esquecerSeguimentos();
  let agora = 9_000_000;
  const f = lrclibPor((q) => (q === 'Faixa de Teste' ? [FAIXA_A, FAIXA_B, FAIXA_A, FAIXA_B, FAIXA_A, FAIXA_B] : [FAIXA_C, FAIXA_A]));
  const pedir = (texto, contexto = { direct: true }) => SV.resolverPedidoDeLetra({ texto, env: {}, conversa: 'app:42', contexto }, { fetchImpl: f.fetchImpl, agora: () => agora });
  assert.equal((await pedir('letra de Faixa de Teste')).tipo, 'pergunta');
  const fora = await pedir('a do Terceira Banda');
  assert.deepEqual([fora.tipo, fora.via], ['letra', 'escolha']);
  assert.equal(f.buscas.at(-1), 'Terceira Banda - Faixa de Teste');
  await pedir('letra de Faixa de Teste');
  assert.equal((await pedir('obrigado!')).handled, false);
  assert.equal((await pedir('2')).handled, false, 'a conversa no meio encerrou a pergunta');
  await pedir('letra de Faixa de Teste');
  const novo = await pedir('letra de Terceira Banda - Faixa de Teste');
  assert.deepEqual([novo.tipo, novo.via], ['letra', 'pedido'], 'um pedido novo com "letra" vence a pergunta');
  await pedir('letra de Faixa de Teste');
  agora += SV.PERGUNTA_MS + 1;
  assert.equal((await pedir('1')).handled, false, 'passou de 10 min');
  await pedir('letra de Faixa de Teste');
  assert.equal((await pedir('1', { direct: false })).handled, false, 'fala que não é com a Yui não responde');
  assert.equal((await pedir('1')).handled, false, '...e encerra a pergunta');
});

await test('com o Genius: o título de mais de um artista vira a pergunta na ordem do Genius (mais visto primeiro); um bem mais visto decide sozinho; título e artista corrigem a busca', async () => {
  SV.esquecerSeguimentos();
  const env = { GENIUS_ACCESS_TOKEN: TOKEN_TESTE };
  const lr = lrclibPor(DUAS_BANDAS);
  const gen = geniusFalso({ porBusca: () => [hit('Faixa de Teste', 'Banda Teste', 200), hit('Faixa de Teste', 'Outra Banda', 300)] });
  const pedir = (texto) => SV.resolverPedidoDeLetra({ texto, env, conversa: 'discord:654:dm' }, { fetchImpl: lr.fetchImpl, geniusFetch: gen.fetchImpl });
  const p = await pedir('qual a letra de Faixa de Teste?');
  assert.equal(p.tipo, 'pergunta');
  assert.match(p.texto, /\n1\. Outra Banda\n2\. Banda Teste\n/);
  assert.deepEqual(lr.buscas, [], 'a pergunta pelo Genius nem vai ao LRCLIB');
  assert.equal(new URL(gen.chamadas[0].url).searchParams.get('q'), 'Faixa de Teste');
  const r = await pedir('Banda Teste');
  assert.deepEqual([r.tipo, r.via], ['letra', 'escolha']);
  assert.ok(r.texto.startsWith('**Banda Teste — Faixa de Teste**'));
  assert.deepEqual(lr.buscas, ['Banda Teste - Faixa de Teste']);
  const claro = geniusFalso({ porBusca: () => [hit('Faixa de Teste', 'Banda Teste', 100), hit('Faixa de Teste', 'Outra Banda', 500)] });
  const lr2 = lrclibPor(DUAS_BANDAS);
  const d = await SV.resolverPedidoDeLetra({ texto: 'letra de Faixa de Teste', env, conversa: 'discord:655:dm' }, { fetchImpl: lr2.fetchImpl, geniusFetch: claro.fetchImpl });
  assert.ok(d.texto.startsWith('**Outra Banda — Faixa de Teste**'));
  assert.deepEqual(lr2.buscas, ['Outra Banda - Faixa de Teste'], '5x as visitas: sem pergunta');
  const lr3 = lrclibPor((q) => (q === 'Outra Banda - Faixa de Teste' ? [FAIXA_B] : []));
  const m = await SV.resolverPedidoDeLetra({ texto: 'letra de faixa de teste outra banda', env }, { fetchImpl: lr3.fetchImpl, geniusFetch: claro.fetchImpl });
  assert.equal(m.tipo, 'letra');
  assert.deepEqual(lr3.buscas, ['Outra Banda - Faixa de Teste'], 'os nomes do Genius vão para o LRCLIB');
  const semConversa = await SV.resolverPedidoDeLetra({ texto: 'letra de Faixa de Teste', env }, { fetchImpl: lrclibPor(DUAS_BANDAS).fetchImpl, geniusFetch: gen.fetchImpl });
  assert.ok(semConversa.texto.startsWith('**Outra Banda — Faixa de Teste**'), 'sem conversa: o mais visto, sem pergunta');
  assert.ok(![p, r, d, m, semConversa].some((x) => JSON.stringify(x).includes(TOKEN_TESTE)));
});

await test('com o Genius: o LRCLIB sem a letra vira o link da página do Genius (só com a música identificada); sem certeza, o "não achei" de sempre; Genius fora do ar não atrapalha', async () => {
  SV.esquecerSeguimentos();
  const env = { GENIUS_ACCESS_TOKEN: TOKEN_TESTE };
  const nada = lrclibPor(() => []);
  const gen = geniusFalso({ porBusca: () => [hit('Faixa de Teste', 'Banda Teste', 100)] });
  const r = await SV.resolverPedidoDeLetra({ texto: 'letra de Faixa de Teste', env, conversa: 'discord:700:dm' }, { fetchImpl: nada.fetchImpl, geniusFetch: gen.fetchImpl });
  assert.deepEqual([r.handled, r.tipo, r.chars], [true, 'link', 0]);
  assert.equal(r.texto, 'Não achei a letra no LRCLIB, mas ela está no Genius: <https://genius.com/Banda-Teste-Faixa-de-Teste-lyrics>');
  const app = await SV.resolverPedidoDeLetra({ texto: 'letra de Faixa de Teste', env, markdown: false }, { fetchImpl: nada.fetchImpl, geniusFetch: gen.fetchImpl });
  assert.equal(app.texto, 'Não achei a letra no LRCLIB, mas ela está no Genius: https://genius.com/Banda-Teste-Faixa-de-Teste-lyrics');
  const outro = geniusFalso({ porBusca: () => [hit('Outra Faixa Qualquer', 'Banda Teste', 100)] });
  assert.equal((await SV.resolverPedidoDeLetra({ texto: 'letra de Faixa de Teste', env }, { fetchImpl: nada.fetchImpl, geniusFetch: outro.fetchImpl })).tipo, 'nao-achei', 'sem certeza, sem link');
  const soOutro = lrclibPor((q) => (q === 'Faixa de Teste' ? [FAIXA_B] : []));
  const x = await SV.resolverPedidoDeLetra({ texto: 'letra de Faixa de Teste', env }, { fetchImpl: soOutro.fetchImpl, geniusFetch: gen.fetchImpl });
  assert.equal(x.tipo, 'link', 'o LRCLIB só tem a de OUTRO artista: o link, nunca a letra do outro');
  assert.ok(!x.texto.includes('verso um'));
  const mesmo = lrclibPor((q) => (q === 'Faixa de Teste' ? [item({ trackName: 'Faixa de Teste', artistName: 'BANDA TESTE', albumName: 'Disco A' })] : []));
  assert.equal((await SV.resolverPedidoDeLetra({ texto: 'letra de Faixa de Teste', env }, { fetchImpl: mesmo.fetchImpl, geniusFetch: gen.fetchImpl })).tipo, 'letra', 'o mesmo artista escrito de outro jeito vale');
  for (const g of [geniusFalso({ status: 401 }), geniusFalso({ status: 500 }), geniusFalso({ falha: 'rede' })]) {
    const y = await SV.resolverPedidoDeLetra({ texto: 'letra de Banda Teste - Faixa de Teste', env }, { fetchImpl: lrclibPor(() => [FAIXA_A]).fetchImpl, geniusFetch: g.fetchImpl });
    assert.equal(y.tipo, 'letra');
  }
});

await test('Discord: a pergunta e o link ficam no canal do servidor (não são a letra); a resposta traz a letra (pela DM com YUI_LETRAS_SERVIDOR=dm); a auditoria leva "pergunta" e a via "escolha", sem nomes', async () => {
  SV.esquecerSeguimentos();
  const regs = [];
  const dms = [];
  const f = lrclibPor(DUAS_BANDAS);
  const base = { direct: true, guildId: '808080808080808080', author: null, ctx: { userId: '565656565656565656', role: 'MEMBER', platform: 'discord' } };
  const deps = { env: { YUI_LETRAS_SERVIDOR: 'dm' }, fetchImpl: f.fetchImpl, audit: (evento, ctx, dados) => regs.push({ evento, dados }), dm: async (t) => { dms.push(t); return true; } };
  const q = await rotearLetraDoDiscord({ ...base, text: 'letra de Faixa de Teste' }, deps);
  assert.deepEqual([q.handled, q.tipo, q.entrega], [true, 'pergunta', 'canal']);
  assert.ok(q.text.includes('1. Banda Teste') && q.text.includes('2. Outra Banda'));
  assert.equal(dms.length, 0);
  const e = await rotearLetraDoDiscord({ ...base, text: '2' }, deps);
  assert.deepEqual([e.tipo, e.entrega, e.via, e.text], ['letra', 'dm', 'escolha', SV.TEXTO_DM_ENVIADA]);
  assert.ok(dms[0].includes('verso um da outra letra inventada'));
  assert.deepEqual(regs.map((x) => [x.evento, x.dados.resultado, x.dados.via ?? null]), [['letra.pedido', 'pergunta', null], ['letra.pedido', 'letra', 'escolha']]);
  assert.ok(!JSON.stringify(regs).includes('Banda') && !JSON.stringify(regs).includes('Faixa'), 'nem artista nem música na auditoria');
  const l = await rotearLetraDoDiscord({ ...base, text: 'letra de Faixa Sem Letra' },
    { ...deps, fetchImpl: lrclibPor(() => []).fetchImpl, env: { GENIUS_ACCESS_TOKEN: TOKEN_TESTE }, geniusFetch: geniusFalso({ hits: [hit('Faixa Sem Letra', 'Banda Teste', 10)] }).fetchImpl });
  assert.deepEqual([l.tipo, l.entrega], ['link', 'canal']);
  assert.ok(l.text.includes('<https://genius.com/'));
  assert.equal(dms.length, 1);
});

await test('app: a pergunta e a escolha funcionam do mesmo jeito (texto simples)', async () => {
  SV.esquecerSeguimentos();
  const f = lrclibPor(DUAS_BANDAS);
  const ctx = { userId: DONO, role: 'OWNER', memoryScope: 'personal', platform: 'api' };
  const p = await preRotaDeLetra({ ctx, message: 'qual a letra de Faixa de Teste?' }, { fetchImpl: f.fetchImpl, audit: auditar });
  assert.equal(p.kind, 'letra.pergunta');
  assert.ok(p.reply.includes('\n2. Outra Banda\n'));
  const r = await preRotaDeLetra({ ctx, message: 'a segunda' }, { fetchImpl: f.fetchImpl, audit: auditar });
  assert.equal(r.kind, 'letra.letra');
  assert.ok(r.reply.startsWith('Outra Banda — Faixa de Teste'));
  assert.equal(auditorias.at(-1).dados.via, 'escolha');
});

await test('a chave do Genius no catálogo do painel (Desktop > Administração > Configuração > Chaves): segredo, sem reiniciar; o token só no cabeçalho e nunca em log', async () => {
  const { CATALOGO, validarValor } = await import('../src/core/painelConfig.js');
  const c = CATALOGO.find((i) => i.chave === 'GENIUS_ACCESS_TOKEN');
  assert.ok(c);
  assert.deepEqual([c.tipo, c.secreto, c.grupo, c.reinicio], ['segredo', true, 'Chaves', false]);
  assert.match(c.descricao, /genius\.com\/api-clients/);
  assert.equal(validarValor(c, TOKEN_TESTE), TOKEN_TESTE);
  const fonte = (f) => fs.readFileSync(path.resolve(import.meta.dirname, '..', f), 'utf8');
  const genius = fonte('src/core/letras/genius.js');
  assert.ok(!/logger\.|console\./.test(genius), 'nada de log no cliente do Genius');
  assert.equal((genius.match(/Bearer \$\{token\}/g) ?? []).length, 1, 'o token só no cabeçalho Authorization');
  assert.ok(!/GENIUS_ACCESS_TOKEN/.test(fonte('src/core/letras/servico.js').replace(/^\s*\/\/.*$/gm, '')), 'só o genius.js lê o token');
});

await test('pela fila do Discord: no servidor, a pergunta aparece no canal e o "2" traz a letra no canal (ou na DM, com YUI_LETRAS_SERVIDOR=dm)', async () => {
  SV.esquecerSeguimentos();
  const U = '434343434343434343';
  const GUILD = '909090909090909090';
  lrclibDaFila.estado.resultados = [FAIXA_A, FAIXA_B, FAIXA_A, FAIXA_B, FAIXA_A, FAIXA_B];
  const m1 = await falar('me manda a letra de Faixa de Teste', { userId: U, guildId: GUILD });
  const t1 = finais(m1).join('\n');
  assert.ok(t1.includes('Qual você quer?') && t1.includes('2. Outra Banda'), t1.slice(0, 200));
  assert.equal(m1.dms.length, 0);
  // a escolha traz a letra no próprio canal (padrão)
  const m2 = await falar('2', { userId: U, guildId: GUILD });
  assert.ok(finais(m2).join('\n').includes('verso um da outra letra inventada'), finais(m2).join('\n').slice(0, 200));
  assert.equal(m2.dms.length, 0);
  // com YUI_LETRAS_SERVIDOR=dm, o jeito de 30/11: a escolha manda a letra na DM
  process.env.YUI_LETRAS_SERVIDOR = 'dm';
  try {
    SV.esquecerSeguimentos();
    const m3 = await falar('me manda a letra de Faixa de Teste', { userId: U, guildId: GUILD });
    assert.ok(finais(m3).join('\n').includes('2. Outra Banda'), finais(m3).join('\n').slice(0, 200));
    const m4 = await falar('2', { userId: U, guildId: GUILD });
    assert.ok(finais(m4).join('\n').includes(SV.TEXTO_DM_ENVIADA), finais(m4).join('\n').slice(0, 200));
    assert.ok(m4.dms.map(textoDe).join('\n').includes('verso um da outra letra inventada'));
  } finally { delete process.env.YUI_LETRAS_SERVIDOR; }
  // o dono na DM (o caminho com mais portas antes da de letras: listas, lembretes, Desktop): a pergunta e a escolha chegam do mesmo jeito
  const d1 = await falar('me manda a letra de Faixa de Teste', { userId: DONO });
  assert.ok(finais(d1).join('\n').includes('2. Outra Banda'), finais(d1).join('\n').slice(0, 200));
  const d2 = await falar('a segunda', { userId: DONO });
  const td2 = finais(d2).join('\n');
  assert.ok(td2.includes('**Outra Banda — Faixa de Teste**') && td2.includes('verso um da outra letra inventada'), td2.slice(0, 200));
});

await test('quebrasDoMarkdown (chat do Desktop): cada linha continua uma linha; começo de linha nunca vira lista, título, citação ou código; o negrito e o link < > ficam', () => {
  assert.equal(SV.quebrasDoMarkdown('**Banda — Faixa** (Disco)\n\nlinha um\nlinha dois\n\nLetra: LRCLIB'), '**Banda — Faixa** (Disco)\n\nlinha um  \nlinha dois\n\nLetra: LRCLIB');
  assert.equal(SV.quebrasDoMarkdown('Qual você quer?\n1. Banda Um\n2) Banda Dois\nMe responde'), 'Qual você quer?  \n1\\. Banda Um  \n2\\) Banda Dois  \nMe responde');
  for (const [de, para] of [['- verso', '\\- verso'], ['* verso', '\\* verso'], ['+ verso', '\\+ verso'], ['# verso', '\\# verso'], ['> verso', '\\> verso'], ['```', '\\```'],
    ['---', '\\---'], ['===', '\\==='], ['    recuado', 'recuado'], ['**negrito**', '**negrito**'], ['-sem espaço', '-sem espaço'], ['#tag', '#tag'], ['10 anos', '10 anos']]) {
    assert.equal(SV.quebrasDoMarkdown(de), para, de);
  }
  assert.equal(SV.quebrasDoMarkdown('a\r\nb'), 'a  \nb');
  const link = 'Não achei a letra no LRCLIB, mas ela está no Genius: <https://genius.com/Banda-Teste-Faixa-de-Teste-lyrics>';
  assert.equal(SV.quebrasDoMarkdown(link), link);
});

/** A ferramenta do Desktop com o LRCLIB e o Genius falsos (sem `geniusFetch`, o Genius nem é montado). */
function servidorComGenius(lrFetch, geniusFetch, env = {}) {
  return S.criarFerramentasDoServidor({
    env: { ...process.env, ...env },
    deps: {
      letras: { fetchImpl: lrFetch, ...(geniusFetch ? { geniusFetch } : {}) }, memoriaLigada: () => false, auditoriaDaLetra: auditar,
      imagens: { disponivel: () => false, gerar: async () => ({ texto: 'x' }) }, aprovacoes: () => { throw new Error('leitura nunca pede aprovação'); },
    },
  });
}
const naFerramenta = (sv, argumentos) => sv.executar({ ctx: CTX, nome: 'yui_letra_buscar', argumentos, oferecidas: new Set(sv.nomes()) });

await test('Desktop (yui_letra_buscar) com o Genius: o título de mais de um artista volta como a pergunta para a IA do chat, sem letra; a nova chamada com artista e música traz a letra', async () => {
  const env = { GENIUS_ACCESS_TOKEN: TOKEN_TESTE };
  const lr = lrclibPor(DUAS_BANDAS);
  const gen = geniusFalso({ porBusca: () => [hit('Faixa de Teste', 'Banda Teste', 200), hit('Faixa de Teste', 'Outra Banda', 300)] });
  const sv = servidorComGenius(lr.fetchImpl, gen.fetchImpl, env);
  const antes = auditorias.length;
  const p = await naFerramenta(sv, { busca: 'Faixa de Teste' });
  assert.deepEqual([p.decisao, p.executou], ['allow', true]);
  assert.ok(p.conteudo.startsWith('Achei "Faixa de Teste" de mais de um artista:\n1. Outra Banda\n2. Banda Teste\nPergunte ao dono qual ele quer'), p.conteudo.slice(0, 200));
  assert.match(p.conteudo, /chame esta ferramenta de novo com "artista" e "musica" preenchidos\.$/);
  assert.ok(!p.conteudo.includes(LETRA_A) && !p.conteudo.includes('verso um'), 'nada de letra na pergunta');
  assert.deepEqual(lr.buscas, [], 'a pergunta pelo Genius nem vai ao LRCLIB');
  const r = await naFerramenta(sv, { busca: 'Faixa de Teste', artista: 'Banda Teste', musica: 'Faixa de Teste' });
  assert.ok(r.conteudo.startsWith('Banda Teste — Faixa de Teste (Disco A)') && r.conteudo.includes(LETRA_A), r.conteudo.slice(0, 200));
  assert.ok(r.conteudo.trimEnd().endsWith('Letra: LRCLIB'));
  assert.deepEqual(lr.buscas, ['Banda Teste - Faixa de Teste']);
  const regs = auditorias.slice(antes).filter((a) => a.evento === 'letra.pedido');
  assert.deepEqual(regs.map((a) => [a.dados.resultado, a.dados.canal]), [['pergunta', 'desktop'], ['letra', 'desktop']]);
  assert.ok(!JSON.stringify(regs).includes('Banda') && !JSON.stringify(regs).includes('Faixa'), 'nem artista nem música na auditoria');
  assert.ok(![p, r].some((x) => JSON.stringify(x).includes(TOKEN_TESTE)));
});

await test('Desktop com o Genius: um bem mais visto decide sozinho; a frase inteira "letra de X" vira só o título; o LRCLIB sem a letra vira o link do Genius (sem < >)', async () => {
  const env = { GENIUS_ACCESS_TOKEN: TOKEN_TESTE };
  const claro = geniusFalso({ porBusca: () => [hit('Faixa de Teste', 'Banda Teste', 100), hit('Faixa de Teste', 'Outra Banda', 500)] });
  const lr = lrclibPor(DUAS_BANDAS);
  const d = await naFerramenta(servidorComGenius(lr.fetchImpl, claro.fetchImpl, env), { busca: 'letra de Faixa de Teste' });
  assert.ok(d.conteudo.startsWith('Outra Banda — Faixa de Teste'), d.conteudo.slice(0, 120));
  assert.equal(new URL(claro.chamadas[0].url).searchParams.get('q'), 'Faixa de Teste', '"letra de" fica de fora da busca');
  assert.deepEqual(lr.buscas, ['Outra Banda - Faixa de Teste'], '5x as visitas: sem pergunta');
  const nada = lrclibPor(() => []);
  const um = geniusFalso({ porBusca: () => [hit('Faixa de Teste', 'Banda Teste', 100)] });
  const antes = auditorias.length;
  const l = await naFerramenta(servidorComGenius(nada.fetchImpl, um.fetchImpl, env), { busca: 'Faixa de Teste' });
  assert.ok(l.conteudo.includes('Não achei a letra no LRCLIB, mas ela está no Genius: https://genius.com/Banda-Teste-Faixa-de-Teste-lyrics'), l.conteudo);
  assert.ok(!l.conteudo.includes('<https://'));
  assert.equal(auditorias.slice(antes).find((a) => a.evento === 'letra.pedido')?.dados.resultado, 'link');
  const semCerteza = geniusFalso({ porBusca: () => [hit('Outra Faixa Qualquer', 'Banda Teste', 100)] });
  assert.match((await naFerramenta(servidorComGenius(nada.fetchImpl, semCerteza.fetchImpl, env), { busca: 'Faixa de Teste' })).conteudo, /Não achei essa letra no LRCLIB/, 'sem certeza, sem link');
});

await test('Desktop sem o Genius: a dúvida clara do LRCLIB também vira a pergunta para a IA; o Genius fora do ar (401, 500, rede) não atrapalha a busca', async () => {
  const lr = lrclibPor(DUAS_BANDAS);
  const p = await naFerramenta(servidorComGenius(lr.fetchImpl, null), { busca: 'Faixa de Teste' });
  assert.ok(p.conteudo.startsWith('Achei "Faixa de Teste" de mais de um artista:\n1. Banda Teste\n2. Outra Banda\n'), p.conteudo.slice(0, 200));
  assert.deepEqual(lr.buscas, ['Faixa de Teste']);
  const env = { GENIUS_ACCESS_TOKEN: TOKEN_TESTE };
  for (const g of [geniusFalso({ status: 401 }), geniusFalso({ status: 500 }), geniusFalso({ falha: 'rede' })]) {
    const y = await naFerramenta(servidorComGenius(lrclibPor(() => [FAIXA_A]).fetchImpl, g.fetchImpl, env), { busca: 'Banda Teste - Faixa de Teste' });
    assert.ok(y.conteudo.startsWith('Banda Teste — Faixa de Teste'), y.conteudo.slice(0, 120));
  }
});

await test('Desktop: o palpite de artista da IA só vale quando o Genius não decide, e só se o LRCLIB tiver a música DESSE artista; "artista" + "musica" ignoram o palpite', async () => {
  // sem o Genius: o palpite certo vence a lista ruidosa do LRCLIB (sem pergunta)
  const lr = lrclibPor(DUAS_BANDAS);
  const a = await naFerramenta(servidorComGenius(lr.fetchImpl, null), { busca: 'Faixa de Teste', palpite: 'Outra Banda' });
  assert.ok(a.conteudo.startsWith('Outra Banda — Faixa de Teste'), a.conteudo.slice(0, 120));
  assert.deepEqual(lr.buscas, ['Outra Banda - Faixa de Teste']);
  // palpite que o LRCLIB não confirma: segue o caminho de sempre (aqui, a pergunta)
  const lr2 = lrclibPor(DUAS_BANDAS);
  const b = await naFerramenta(servidorComGenius(lr2.fetchImpl, null), { busca: 'Faixa de Teste', palpite: 'Banda Inexistente' });
  assert.ok(b.conteudo.startsWith('Achei "Faixa de Teste" de mais de um artista:'), b.conteudo.slice(0, 120));
  assert.deepEqual(lr2.buscas, ['Banda Inexistente - Faixa de Teste', 'Faixa de Teste']);
  const env = { GENIUS_ACCESS_TOKEN: TOKEN_TESTE };
  // com o Genius em dúvida: a pergunta, mesmo com palpite (a dúvida é do dono decidir)
  const lr3 = lrclibPor(DUAS_BANDAS);
  const duvida = geniusFalso({ porBusca: () => [hit('Faixa de Teste', 'Banda Teste', 200), hit('Faixa de Teste', 'Outra Banda', 300)] });
  const c = await naFerramenta(servidorComGenius(lr3.fetchImpl, duvida.fetchImpl, env), { busca: 'Faixa de Teste', palpite: 'Banda Teste' });
  assert.ok(c.conteudo.startsWith('Achei "Faixa de Teste" de mais de um artista:\n1. Outra Banda'), c.conteudo.slice(0, 120));
  assert.deepEqual(lr3.buscas, []);
  // com o Genius decidindo: vale o do Genius, não o palpite
  const lr4 = lrclibPor(DUAS_BANDAS);
  const claro = geniusFalso({ porBusca: () => [hit('Faixa de Teste', 'Banda Teste', 100), hit('Faixa de Teste', 'Outra Banda', 500)] });
  const d = await naFerramenta(servidorComGenius(lr4.fetchImpl, claro.fetchImpl, env), { busca: 'Faixa de Teste', palpite: 'Banda Teste' });
  assert.ok(d.conteudo.startsWith('Outra Banda — Faixa de Teste'), d.conteudo.slice(0, 120));
  assert.deepEqual(lr4.buscas, ['Outra Banda - Faixa de Teste']);
  // artista e música do dono: busca exata, sem palpite
  const lr5 = lrclibPor(DUAS_BANDAS);
  await naFerramenta(servidorComGenius(lr5.fetchImpl, null), { busca: 'x', artista: 'Banda Teste', musica: 'Faixa de Teste', palpite: 'Outra Banda' });
  assert.deepEqual(lr5.buscas, ['Banda Teste - Faixa de Teste']);
});

say('10. A letra que virava MP3 (10/12/2026): a IA escolhe baixar a música, mas a pessoa pediu a letra');

const P13 = await import('../src/core/letras/pedido.js');
const { letraEmVezDaMusica } = await import('../src/handlers/letrasHandler.js');

await test('a fala quer a LETRA: "letra" ou "lyrics"; "sem letra", "com letra", letra do alfabeto e "a música e a letra" não contam', () => {
  for (const s of ['acho linda a letra de Faixa de Teste, manda ela', 'baixa a letra da música Faixa de Teste', 'me vê a letra dessa música', 'quero as LETRAS do disco', 'yui, lyrics pls']) assert.equal(P13.querALetra(s), true, s);
  for (const s of ['baixa a música Faixa de Teste', 'Faixa de Teste sem letra', 'não quero a letra, quero a música', 'baixa a Faixa de Teste com letra', 'aquela que tem a letra triste', 'a primeira letra do nome',
    'baixa a música Faixa de Teste e me manda a letra', 'manda o mp3 e a letra', '', null]) assert.equal(P13.querALetra(s), false, String(s));
});
await test('a fala pede o ÁUDIO com todas as letras', () => {
  for (const s of ['baixa aí', 'quero a música Faixa de Teste', 'manda o mp3', 'toca Faixa de Teste', 'me manda essa música']) assert.equal(P13.pedeOAudio(s), true, s);
  for (const s of ['Faixa de Teste da Banda Teste', 'é da Banda Teste', 'tenta de novo']) assert.equal(P13.pedeOAudio(s), false, s);
});
await test('a busca da ferramenta sai sem a palavra "letra"', () => {
  for (const [de, para] of [['letra Faixa de Teste Banda Teste', 'Faixa de Teste Banda Teste'], ['a letra da música Faixa de Teste', 'Faixa de Teste'], ['Faixa de Teste lyrics', 'Faixa de Teste'],
    ['Banda Teste - Faixa de Teste', 'Banda Teste - Faixa de Teste'], ['essa música', ''], ['', ''], [undefined, '']]) assert.equal(P13.buscaSemALetra(de), para, String(de));
});
await test('mais jeitos de pedir a letra são reconhecidos antes da IA', () => {
  for (const [frase, busca] of [['baixa a letra da música Faixa de Teste', 'Faixa de Teste'], ['pega a letra de Faixa de Teste', 'Faixa de Teste'], ['procura pela letra de Faixa de Teste', 'Faixa de Teste'],
    ['letra: Faixa de Teste', 'Faixa de Teste'], ['letra "Faixa de Teste"', 'Faixa de Teste'], ['manda a letra Banda Teste - Faixa de Teste', 'Banda Teste - Faixa de Teste']]) {
    const r = P13.detectarPedidoDeLetra(frase, { direct: true });
    assert.equal(r.letra, true, frase); assert.equal(r.busca, busca, frase);
  }
  for (const s of ['letra maiúscula', 'escreve com letra bonita', 'baixa a música Faixa de Teste', 'não manda a letra de Faixa de Teste']) assert.equal(P13.detectarPedidoDeLetra(s, { direct: true }).letra, false, s);
});
await test('letraEmVezDaMusica: pedido de letra vira a letra; pedido de música segue para o download; depois de um "não achei", a fala seguinte também é letra (até SEM_LETRA_MS)', async () => {
  SV.esquecerSeguimentos();
  let agora = 1_000_000;
  const aud = [];
  const com = (resultados) => ({ fetchImpl: lrclibFalso({ resultados }).fetchImpl, agora: () => agora, audit: (...a) => aud.push(a) });
  const base = { guildId: null, ctx: { userId: DONO, role: 'OWNER' }, direct: true };
  const a = await letraEmVezDaMusica({ ...base, text: 'acho linda a letra de Faixa de Teste, manda ela', busca: 'Banda Teste - Faixa de Teste' }, com([ITEM_TESTE]));
  assert.equal(a.tipo, 'letra'); assert.ok(a.text.includes('linha um da letra de teste'));
  assert.equal(aud.at(-1)[2].via, 'musica');
  let chamou = 0;
  const musica = await letraEmVezDaMusica({ ...base, text: 'me arruma Faixa de Teste', busca: () => { chamou += 1; return 'x'; } }, com([ITEM_TESTE]));
  assert.deepEqual([musica.handled, chamou], [false, 0], 'a letra chegou: a fala seguinte, sem "letra", não é mais letra');
  const nao = await rotearLetraDoDiscord({ ...base, text: 'letra de Faixa Que Não Existe' }, com([]));
  assert.equal(nao.tipo, 'nao-achei');
  agora += 60_000;
  assert.equal((await letraEmVezDaMusica({ ...base, text: 'baixa Faixa de Teste', busca: 'Banda Teste - Faixa de Teste' }, com([ITEM_TESTE]))).handled, false, 'pediu o áudio: baixa');
  const b = await letraEmVezDaMusica({ ...base, text: 'Faixa de Teste da Banda Teste', busca: 'Banda Teste - Faixa de Teste' }, com([ITEM_TESTE]));
  assert.equal(b.tipo, 'letra');
  await rotearLetraDoDiscord({ ...base, text: 'letra de Faixa Que Não Existe' }, com([]));
  agora += SV.SEM_LETRA_MS + 1;
  assert.equal((await letraEmVezDaMusica({ ...base, text: 'Faixa de Teste da Banda Teste', busca: 'x y' }, com([ITEM_TESTE]))).handled, false, 'passou do prazo');
  const outra = await letraEmVezDaMusica({ ...base, ctx: { userId: '333', role: 'MEMBER' }, text: 'Faixa de Teste', busca: 'x y' }, com([ITEM_TESTE]));
  assert.equal(outra.handled, false, 'o "não achei" de uma pessoa não vale para outra');
});
await test('letraEmVezDaMusica: sem a música pergunta qual é; no servidor a letra vai no canal (padrão) ou na DM (YUI_LETRAS_SERVIDOR=dm); voz, rádio e YUI_LETRAS=off seguem para o download', async () => {
  SV.esquecerSeguimentos();
  const f = lrclibFalso({ resultados: [ITEM_TESTE] });
  const base = { guildId: null, ctx: { userId: DONO, role: 'OWNER' }, direct: true, text: 'me vê a letra dessa música', busca: 'Banda Teste - Faixa de Teste' };
  const sem = await letraEmVezDaMusica({ ...base, busca: async () => '' }, { fetchImpl: f.fetchImpl, audit: () => {} });
  assert.equal(sem.text, SV.TEXTO_QUAL_MUSICA);
  assert.equal(f.chamadas.length, 0);
  const dm = [];
  const serv = await letraEmVezDaMusica({ ...base, guildId: '700000000000000002' }, { env: { YUI_LETRAS_SERVIDOR: 'dm' }, fetchImpl: f.fetchImpl, audit: () => {}, dm: async (x) => { dm.push(x); return true; } });
  assert.equal(serv.text, SV.TEXTO_DM_ENVIADA);
  assert.ok(dm[0].includes('linha um da letra de teste'));
  const noCanal = await letraEmVezDaMusica({ ...base, guildId: '700000000000000002' }, { fetchImpl: f.fetchImpl, audit: () => {}, dm: async () => { throw new Error('no canal não manda DM'); } });
  assert.equal(noCanal.entrega, 'canal');
  assert.ok(noCanal.text.includes('linha um da letra de teste') && noCanal.text.trimEnd().endsWith('Letra: LRCLIB'));
  for (const extra of [{ voice: true }, { radioMode: true }, { direct: false }]) assert.equal((await letraEmVezDaMusica({ ...base, ...extra }, { fetchImpl: f.fetchImpl, audit: () => {} })).handled, false);
  assert.equal((await letraEmVezDaMusica(base, { env: { YUI_LETRAS: 'off' }, fetchImpl: f.fetchImpl, audit: () => {} })).handled, false);
});

await test('letra pela metade: entre as versões da MESMA música vale a da maioria; no empate, a maior; curta demais para a duração, a maior', () => {
  const de = (n) => 'verso inventado de teste\n'.repeat(n).trim();
  const v = (n, o = {}) => item({ plainLyrics: de(n), duration: 100, ...o });
  const linhas = (r) => r.plainLyrics.split('\n').length;
  const pedido = 'Finch - Letters to You';
  assert.equal(linhas(L.escolherMelhor([v(20), v(30), v(31), v(20), v(30)], pedido)), 30, 'a maioria concorda (30, 31, 30); a primeira dela');
  assert.equal(linhas(L.escolherMelhor([v(20), v(30)], pedido)), 30, 'uma de cada: a maior');
  assert.equal(linhas(L.escolherMelhor([v(30), v(30), v(90)], pedido)), 30, 'uma versão enorme sozinha não vence a maioria');
  assert.equal(linhas(L.escolherMelhor([v(5), v(5), v(30)], pedido)), 30, 'a maioria é curta demais para 100 s: a maior');
  assert.equal(linhas(L.escolherMelhor([v(20), v(30, { trackName: 'Letters to You (Live)' }), v(30, { trackName: 'Finch - Letters to You' })], pedido)), 30, 'parênteses e o artista no título não separam as versões');
  assert.equal(L.escolherMelhor([v(20), v(30, { artistName: 'Outra Finch' }), v(30, { artistName: 'Outra Finch' })], pedido).artistName, 'Finch', 'a versão de outro artista não entra na conta');
});
await test('letra curta demais: 2ª busca por artista e título; achou a inteira, usa; não achou, avisa; a 2ª busca fora do ar não atrapalha', async () => {
  const curta = item({ id: 7, plainLyrics: 'verso curto de teste', duration: 200 });
  const inteira = item({ id: 8, plainLyrics: 'verso inventado de teste\n'.repeat(30).trim(), duration: 200 });
  const cenario = (segunda) => {
    const urls = [];
    return { urls, fetchImpl: async (url) => { urls.push(new URL(url)); if (urls.length > 1 && !segunda) throw new TypeError('fetch failed'); return new Response(JSON.stringify(urls.length > 1 ? segunda : [curta]), { status: 200 }); } };
  };
  const a = cenario([curta, inteira]);
  const ra = await L.criarClienteLrclib({ fetchImpl: a.fetchImpl }).buscar('Finch - Letters to You');
  assert.equal(ra.letra.split('\n').length, 30); assert.equal(ra.incompleta, undefined);
  assert.equal(a.urls.length, 2);
  assert.deepEqual([a.urls[1].searchParams.get('artist_name'), a.urls[1].searchParams.get('track_name')], ['Finch', 'Letters to You']);
  for (const c of [cenario([curta]), cenario([]), cenario(null)]) {
    const r = await L.criarClienteLrclib({ fetchImpl: c.fetchImpl }).buscar('Finch - Letters to You');
    assert.deepEqual([r.ok, r.letra, r.incompleta], [true, 'verso curto de teste', true]);
    assert.ok(SV.montarMensagemDaLetra(r).includes(SV.TEXTO_INCOMPLETA));
  }
  assert.ok(!SV.montarMensagemDaLetra(ra).includes(SV.TEXTO_INCOMPLETA));
  const sem = lrclibFalso({ resultados: [item({ plainLyrics: 'verso curto de teste', duration: undefined })] });
  assert.equal((await L.criarClienteLrclib({ fetchImpl: sem.fetchImpl }).buscar('Finch - Letters to You')).incompleta, undefined);
  assert.equal(sem.chamadas.length, 1, 'sem duração não dá para desconfiar');
});

say('Letra inteira da música da conversa (21/12/2026)');

await test('detector: frases naturais que valem (como, cumprimento antes, rótulo "dessa música:", aspas)', () => {
  const d = (t) => detectarPedidoDeLetra(t, { direct: true });
  assert.equal(d('tem como você me mandar a letra de Finch - Letters to You?').busca, 'Finch - Letters to You');
  assert.equal(d('como é a letra de Faixa de Teste?').busca, 'Faixa de Teste');
  assert.equal(d('olá Yui, tudo bem? me manda a letra de Faixa de Teste').busca, 'Faixa de Teste');
  assert.equal(d('Oi!! Tudo bem; quero a letra de Faixa de Teste').busca, 'Faixa de Teste');
  assert.equal(d('pode mandar a letra dessa música: Banda Teste - Faixa de Teste').busca, 'Banda Teste - Faixa de Teste');
  assert.equal(d('letra da música: Faixa de Teste').busca, 'Faixa de Teste');
  assert.equal(d('me manda a letra desta canção "Faixa de Teste"').busca, 'Faixa de Teste');
  assert.equal(d('letra da música Faixa de Teste').busca, 'Faixa de Teste');
  assert.equal(d('letra da música Banda Teste - Faixa de Teste').busca, 'Banda Teste - Faixa de Teste');
  assert.equal(d('a letra da música: Faixa Ação - Último Dia').busca, 'Faixa Ação - Último Dia', 'com acento: as posições batem');
});
await test('detector: o que NÃO é pedido de letra com música', () => {
  const d = (t) => detectarPedidoDeLetra(t, { direct: true });
  for (const t of [
    'tudo bem, a letra de Faixa de Teste é linda', 'o que significa a letra de Faixa de Teste?', 'explica a letra de Faixa de Teste', 'traduz a letra de Faixa de Teste',
    'não gosto da letra de Faixa de Teste', 'mudaram a letra de Faixa de Teste?', 'não quero a letra de Faixa de Teste', 'a letra dessa música', 'a letra dessa música que está tocando',
    'me manda a letra dessa música', 'letra desta canção', 'tudo bem? essa letra de Faixa de Teste é linda',
  ]) assert.equal(d(t).letra, false, t);
});
await test('detector: "como" e rótulo "música" não transformam comentário sobre a letra em pedido (21/12/2026)', () => {
  const d = (t) => detectarPedidoDeLetra(t, { direct: true });
  for (const t of [
    'como a letra de Creep termina?', 'como a letra de Creep é linda!', 'como a letra de Creep me faz sentir', 'como a letra de Creep foi escrita?',
    'como é a letra de Creep, fala de quê?', 'a letra dessa música é linda - sério', 'a letra desta canção foi escrita - sério',
  ]) assert.equal(d(t).letra, false, t);
  assert.equal(d('como é a letra de Creep?').busca, 'Creep');
  assert.equal(d('tem como me mandar a letra de Creep?').busca, 'Creep');
});
await test('detectarPedidoDaLetraInteira: as frases que valem', () => {
  const i = (t, ctx = { direct: true }) => detectarPedidoDaLetraInteira(t, ctx);
  for (const t of [
    'manda a letra toda', 'quero a letra inteira', 'não, eu quero a letra inteira', 'manda a letra completa dela', 'me passa a letra dessa música', 'manda a letra',
    'pode mandar a letra completa por favor', 'e a letra?', 'olá Yui, tudo bem? manda a letra toda', 'me manda a letra completinha pra mim aqui no chat', 'oii, queria a letra inteira da música',
  ]) assert.deepEqual([i(t).letra, i(t).motivo], [true, 'letra-inteira'], t);
  // "dessa música" / "da música" é demonstrativo (a que está tocando vem antes da anotada); "dela", "toda" e "e a letra?" não
  for (const t of ['me passa a letra dessa música', 'qual a letra dessa música?', 'oii, queria a letra inteira da música', 'manda a letra toda desta canção']) assert.equal(i(t).demonstrativo, true, t);
  for (const t of ['manda a letra toda', 'manda a letra completa dela', 'e a letra?', 'não, eu quero a letra inteira']) assert.equal(i(t).demonstrativo, false, t);
});
await test('detectarPedidoDaLetraInteira: o que não vale (análise, "não quero", mais coisa, contexto, tamanho, link)', () => {
  const i = (t, ctx = { direct: true }) => detectarPedidoDaLetraInteira(t, ctx);
  for (const t of [
    'a letra toda traduzida', 'a letra é triste', 'explica a letra toda', 'o que significa a letra?', 'traduz a letra inteira', 'resume a letra', 'não quero a letra', 'não gosto da letra',
    'mudaram a letra?', 'e a letra', 'a letra', 'tudo bem, manda a letra toda', 'manda a letra de Faixa de Teste', 'letra da música: Faixa de Teste', 'não manda a letra toda',
    'manda a letra toda\ne o resto', `manda a letra toda ${'x'.repeat(140)}`, 'manda a letra toda https://exemplo.invalid/x', '',
  ]) assert.equal(i(t).letra, false, t);
  for (const ctx of [{}, { direct: true, voice: true }, { direct: true, radioMode: true }, { direct: true, disableTools: true }, { direct: true, thirdPartyPrompt: true }, { direct: true, hasAttachment: true }]) {
    assert.equal(i('manda a letra toda', ctx).letra, false, JSON.stringify(ctx));
  }
});

await test('serviço: "manda a letra toda" usa a música do pedido anterior (janela de 10 min, só a mesma conversa); sem música, handled false', async () => {
  SV.esquecerSeguimentos();
  let agora = 5_000_000;
  const f = lrclibPorBusca(() => true);
  const dep = { fetchImpl: f.fetchImpl, agora: () => agora };
  const pedir = (texto, conversa = 'discord:777:dm') => SV.resolverPedidoDeLetra({ texto, env: {}, conversa }, dep);
  const sem = await pedir('manda a letra toda');
  assert.deepEqual([sem.handled, sem.motivo], [false, 'letra-inteira-sem-musica']);
  assert.equal(f.buscas.length, 0);
  const p1 = await pedir('me manda a letra de Faixa de Teste');
  assert.equal(p1.tipo, 'letra');
  agora += 8 * 60_000; // passou do seguimento e ainda vale a música (a janela é contada desde a entrega)
  const p2 = await pedir('não, eu quero a letra inteira');
  assert.deepEqual([p2.handled, p2.tipo, p2.via], [true, 'letra', 'seguimento']);
  assert.equal(f.buscas.at(-1), 'Banda Teste - Faixa de Teste', 'a música anotada é a do resultado do LRCLIB');
  assert.ok(p2.texto.includes(LETRA_A));
  // outra conversa não vê a música
  assert.equal((await pedir('manda a letra toda', 'discord:888:dm')).motivo, 'letra-inteira-sem-musica');
  assert.equal((await pedir('manda a letra toda', 'discord:777:555')).motivo, 'letra-inteira-sem-musica');
  // sem a chave da conversa, nada
  assert.equal((await SV.resolverPedidoDeLetra({ texto: 'manda a letra toda', env: {} }, dep)).motivo, 'letra-inteira-sem-musica');
  // a janela vence
  agora += 10 * 60_000 + 1;
  assert.equal((await pedir('manda a letra toda')).motivo, 'letra-inteira-sem-musica');
  // YUI_LETRAS=off
  assert.equal((await SV.resolverPedidoDeLetra({ texto: 'manda a letra toda', env: { YUI_LETRAS: 'off' }, conversa: 'discord:777:dm' }, dep)).handled, false);
});
await test('serviço: notarMusicaDaConversa (ignora vazio, apara, corta) e letraDaMusicaDoTurno (via conversa, anota, nunca lança, respeita YUI_LETRAS)', async () => {
  SV.esquecerSeguimentos();
  let agora = 9_000_000;
  const f = lrclibPorBusca(() => true);
  const dep = { fetchImpl: f.fetchImpl, agora: () => agora };
  SV.notarMusicaDaConversa('discord:1:dm', '   ', agora);
  assert.equal((await SV.resolverPedidoDeLetra({ texto: 'manda a letra toda', env: {}, conversa: 'discord:1:dm' }, dep)).handled, false);
  SV.notarMusicaDaConversa('discord:1:dm', `  Faixa de Teste ${'z'.repeat(300)}`, agora);
  await SV.resolverPedidoDeLetra({ texto: 'manda a letra toda', env: {}, conversa: 'discord:1:dm' }, dep);
  assert.equal(f.buscas.at(-1).length, 120);
  assert.ok(f.buscas.at(-1).startsWith('Faixa de Teste z'));
  const t = await SV.letraDaMusicaDoTurno({ busca: 'Faixa de Teste', env: {}, conversa: 'discord:2:dm' }, dep);
  assert.deepEqual([t.handled, t.tipo, t.via], [true, 'letra', 'conversa']);
  assert.ok(t.texto.includes(LETRA_A));
  const depois = await SV.resolverPedidoDeLetra({ texto: 'e a letra?', env: {}, conversa: 'discord:2:dm' }, dep);
  assert.deepEqual([depois.handled, depois.via], [true, 'seguimento'], 'a música do turno ficou anotada');
  assert.deepEqual(await SV.letraDaMusicaDoTurno({ busca: 'x', env: { YUI_LETRAS: 'off' } }, dep), { handled: false, motivo: 'desligado' });
  assert.equal((await SV.letraDaMusicaDoTurno({ busca: '  ', env: {} }, dep)).handled, false);
  const caiu = await SV.letraDaMusicaDoTurno({ busca: 'Faixa de Teste', env: {} }, { fetchImpl: async () => { throw new Error('boom'); }, agora: () => agora });
  assert.ok(caiu.handled === true && ['indisponivel', 'nao-achei'].includes(caiu.tipo) && caiu.via === 'conversa', JSON.stringify(caiu));
});
await test('Discord: letraInteiraDoTurno com a música do turno, sem ela, servidor com YUI_LETRAS_SERVIDOR=dm e auditoria com via "conversa" (sem o nome da música)', async () => {
  SV.esquecerSeguimentos();
  const turno = { bloco: 'x', resultado: 'letra', busca: 'Banda Teste - Faixa de Teste' };
  // sem pedido de letra inteira: nada (mas a música do turno fica anotada)
  const f0 = lrclibFalso({ resultados: [ITEM_TESTE] });
  assert.equal((await letraInteiraDoTurno(entrada({ text: 'gostei dessa música' }), turno, { fetchImpl: f0.fetchImpl })).handled, false);
  assert.equal(f0.chamadas.length, 0);
  const anotada = await rotearLetraDoDiscord(entrada({ text: 'manda a letra toda' }), { fetchImpl: f0.fetchImpl });
  assert.equal(anotada.handled, true, 'a porta por código já usa a música anotada pelo turno');
  assert.equal(anotada.via, 'seguimento');
  // com a busca do turno, na DM
  SV.esquecerSeguimentos();
  const aud = [];
  const f1 = lrclibFalso({ resultados: [ITEM_TESTE] });
  const r = await letraInteiraDoTurno(entrada({ text: 'manda a letra toda' }), { ...turno, resultado: 'verso' }, { fetchImpl: f1.fetchImpl, audit: (e, c, d) => aud.push({ e, d }) });
  assert.deepEqual([r.handled, r.tipo, r.canal, r.entrega, r.via], [true, 'letra', 'dm', 'canal', 'conversa']);
  assert.ok(r.text.includes(LETRA_A) && r.text.trimEnd().endsWith('Letra: LRCLIB'));
  assert.equal(aud.length, 1);
  assert.deepEqual(aud[0].d, { resultado: 'letra', canal: 'dm', entrega: 'canal', via: 'conversa', chars: LETRA_A.length });
  assert.ok(!JSON.stringify(aud).includes('Faixa de Teste') && !JSON.stringify(aud).includes('linha um'));
  // sem busca do turno: pergunta qual música (e audita sem nome)
  SV.esquecerSeguimentos();
  const aud2 = [];
  const f2 = lrclibFalso({ resultados: [ITEM_TESTE] });
  const q = await letraInteiraDoTurno(entrada({ text: 'não, eu quero a letra inteira' }), { bloco: '', resultado: 'fora-do-assunto' }, { fetchImpl: f2.fetchImpl, audit: (e, c, d) => aud2.push(d) });
  assert.deepEqual([q.handled, q.tipo, q.text, q.canal], [true, 'qual-musica', SV.TEXTO_QUAL_MUSICA, 'dm']);
  assert.equal(f2.chamadas.length, 0);
  assert.deepEqual(aud2, [{ resultado: 'qual-musica', canal: 'dm', entrega: 'canal', chars: 0 }]);
  // fala que não é pedido de letra inteira, voz e YUI_LETRAS=off: não trata
  for (const e of [entrada({ text: 'oi, tudo bem?' }), entrada({ text: 'manda a letra toda', voice: true }), entrada({ text: 'manda a letra toda', direct: false })]) {
    assert.equal((await letraInteiraDoTurno(e, turno, { fetchImpl: f2.fetchImpl })).handled, false);
  }
  assert.equal((await letraInteiraDoTurno(entrada({ text: 'manda a letra toda' }), turno, { fetchImpl: f2.fetchImpl, env: { YUI_LETRAS: 'off' } })).handled, false);
  // servidor com YUI_LETRAS_SERVIDOR=dm: a letra vai na DM e o canal só avisa
  SV.esquecerSeguimentos();
  const enviadas = [];
  const f3 = lrclibFalso({ resultados: [ITEM_TESTE] });
  const s = await letraInteiraDoTurno(entrada({ text: 'manda a letra toda', guildId: '555' }), turno, { fetchImpl: f3.fetchImpl, env: { YUI_LETRAS_SERVIDOR: 'dm' }, dm: async (t) => { enviadas.push(t); return true; }, audit: () => {} });
  assert.deepEqual([s.handled, s.canal, s.entrega, s.text], [true, 'servidor', 'dm', SV.TEXTO_DM_ENVIADA]);
  assert.equal(enviadas.length, 1);
  assert.ok(enviadas[0].includes(LETRA_A));
  // servidor, padrão: no próprio canal
  SV.esquecerSeguimentos();
  const c = await letraInteiraDoTurno(entrada({ text: 'manda a letra toda', guildId: '555' }), turno, { fetchImpl: f3.fetchImpl, audit: () => {} });
  assert.ok(c.text.includes(LETRA_A) && c.entrega === 'canal');
});

await test('"dessa música" (21/12/2026): a porta por código não usa a anotada; o turno decide (tocando ou citada) e a anotada fica de reserva', async () => {
  SV.esquecerSeguimentos();
  let agora = 20_000_000;
  const f = lrclibPorBusca(() => true);
  const dep = { fetchImpl: f.fetchImpl, agora: () => agora };
  const conversa = SV.chaveDaConversa('discord', entrada({ text: 'x' }).ctx.userId, 'dm');
  assert.equal((await SV.resolverPedidoDeLetra({ texto: 'me manda a letra de Faixa de Teste', env: {}, conversa }, dep)).tipo, 'letra');
  const buscasAntes = f.buscas.length;
  // a porta por código deixa para o turno
  const porta = await SV.resolverPedidoDeLetra({ texto: 'qual a letra dessa música?', env: {}, conversa }, dep);
  assert.deepEqual([porta.handled, porta.motivo], [false, 'letra-inteira-do-turno']);
  assert.equal(f.buscas.length, buscasAntes, 'nada buscado na porta');
  // o turno achou outra música (a que está tocando): ela vence a anotada
  const tocando = await letraInteiraDoTurno(entrada({ text: 'qual a letra dessa música?' }), { bloco: 'x', resultado: 'letra', busca: 'Banda Tocando - Faixa Tocando' }, { ...dep, audit: () => {} });
  assert.equal(tocando.handled, true);
  assert.equal(f.buscas.at(-1), 'Banda Tocando - Faixa Tocando');
  // sem música no turno: a anotada da conversa (agora a que estava tocando, anotada acima) é a reserva
  const antesDaReserva = f.buscas.length;
  const reserva = await letraInteiraDoTurno(entrada({ text: 'me passa a letra dessa música' }), { bloco: '', resultado: 'fora-do-assunto' }, { ...dep, audit: () => {} });
  assert.deepEqual([reserva.handled, reserva.via], [true, 'conversa']);
  assert.equal(f.buscas.length, antesDaReserva + 1, 'buscou a anotada');
  assert.equal(f.buscas.at(-1), 'Banda Tocando - Faixa Tocando', 'a anotada é a música do turno anterior');
  // a janela venceu e nada no turno: pergunta qual
  agora += 10 * 60_000 + 1;
  const qual = await letraInteiraDoTurno(entrada({ text: 'me passa a letra dessa música' }), { bloco: '', resultado: 'fora-do-assunto' }, { ...dep, audit: () => {} });
  assert.deepEqual([qual.handled, qual.tipo], [true, 'qual-musica']);
  SV.esquecerSeguimentos();
});

await test('segunda revisão (21/12/2026): frase antes da letra só com verbo de pedir, artigo fora da busca, tradução e "fala de quê" na IA, a música depois do "pra mim"', () => {
  const p = (t) => { const r = detectarPedidoDeLetra(t, { direct: true }); return r.letra ? r.busca : null; };
  const i = (t) => detectarPedidoDaLetraInteira(t, { direct: true });
  // comentário depois de outra frase: conversa (no main já era)
  for (const t of ['nossa! a letra de Creep é a melhor', 'hoje cedo ouvi. a letra de Creep é boa', 'tudo bem? a letra de Creep é triste né', 'olá Yui, tudo bem? a letra de Creep fala sobre o quê?', 'oi! a letra de Creep é linda demais']) {
    assert.equal(p(t), null, t);
    assert.equal(i(t).letra, false, t);
  }
  // o pedido de verdade depois do cumprimento continua valendo
  assert.equal(p('olá Yui, tudo bem? me manda a letra de Creep'), 'Creep');
  assert.equal(p('oi! tudo bem? Pode me mandar a letra de \'Creep\'?'), 'Creep');
  // o artigo depois de "música" sai da busca (como no main)
  assert.equal(p('letra da musica de Radiohead - Creep'), 'Radiohead - Creep');
  assert.equal(p('me manda a letra da música do Legião Urbana - Pais e Filhos'), 'Legião Urbana - Pais e Filhos');
  assert.equal(p('manda a letra da música da Anitta - Envolver'), 'Anitta - Envolver');
  // tradução, significado e "fala de quê" ficam com a IA
  for (const t of ['tem como você me mandar a letra de Creep e a tradução?', 'oi, tem como me mandar a letra de Creep; e a tradução', 'me fala a letra de Creep e o que ela significa', 'como é a letra de Creep e o que significa', 'como é a letra de Creep? fala de quê']) {
    assert.equal(p(t), null, t);
  }
  // o jeito de vir não entra na busca
  assert.equal(p('tem como a letra de Creep vir inteira?'), 'Creep');
  assert.equal(p('tem como a letra de Creep ser mais curta'), 'Creep');
  // "não," com pontuação é correção; "não manda" é negação
  assert.equal(p('não, manda a letra de Creep'), 'Creep');
  assert.equal(p('não, eu quero a letra inteira de Creep'), 'Creep');
  assert.equal(p('nao manda a letra de Creep'), null);
  assert.equal(p('não quero a letra de Creep'), null);
  // a música depois do "pra mim" não vira "a da conversa"
  for (const t of ['manda a letra pra mim de Creep', 'manda a letra por favor de Creep']) assert.equal(i(t).letra, false, t);
  // "aí" no fim e "nossa! a letra toda"
  assert.deepEqual([i('pode mandar a letra dessa música aí?').letra, i('pode mandar a letra dessa música aí?').demonstrativo], [true, true]);
  assert.equal(i('manda a letra aí').letra, true);
  assert.equal(i('nossa! a letra toda').letra, false);
});

await test('segunda revisão (21/12/2026): a música do turno SEM letra no LRCLIB responde "não achei" (não pergunta qual) e não fica anotada', async () => {
  SV.esquecerSeguimentos();
  const vazio = lrclibFalso({ resultados: [] });
  const r = await letraInteiraDoTurno(entrada({ text: 'manda a letra toda' }), { bloco: 'x', resultado: 'sem-letra', busca: 'Banda Sem - Faixa Sem' }, { fetchImpl: vazio.fetchImpl, audit: () => {} });
  assert.equal(r.handled, true);
  assert.notEqual(r.tipo, 'qual-musica');
  assert.equal(vazio.chamadas.length > 0, true, 'buscou a música do turno');
  const depois = await letraInteiraDoTurno(entrada({ text: 'manda a letra toda' }), { bloco: '', resultado: 'fora-do-assunto' }, { fetchImpl: vazio.fetchImpl, audit: () => {} });
  assert.deepEqual([depois.handled, depois.tipo], [true, 'qual-musica'], 'a sem letra não ficou anotada');
  // "fora-do-assunto" com busca (não acontece hoje) não conta como a música do turno
  SV.esquecerSeguimentos();
  const fora = await letraInteiraDoTurno(entrada({ text: 'manda a letra toda' }), { bloco: '', resultado: 'fora-do-assunto', busca: 'Banda X - Faixa X' }, { fetchImpl: vazio.fetchImpl, audit: () => {} });
  assert.equal(fora.tipo, 'qual-musica');
  SV.esquecerSeguimentos();
});

// a fila de verdade, com a IA falsa que escolhe a ferramenta de música
const ferramentaDaIa = { tool: 'search_and_download_music', args: { query: 'Banda Teste - Faixa de Teste' } };
let pedidosDaIa = 0;
axios.post = async () => { pedidosDaIa += 1; return { status: 200, headers: {}, data: { model: 'falso', choices: [{ message: { role: 'assistant', content: JSON.stringify({ thought: 'x', ...ferramentaDaIa }) }, finish_reason: 'stop' }] } }; };
process.env.GROQ_API_KEY = 'gsk_chave_falsa_so_para_o_teste_1234567890';
async function falarComIa(texto) {
  SV.esquecerSeguimentos(); esquecerClienteDoProcesso();
  lrclibDaFila.chamadas.length = 0; pedidosDaIa = 0;
  lrclibDaFila.estado.resultados = [ITEM_TESTE];
  const m = mencao({ content: texto, userId: DONO });
  await llm.addToQueue(texto, m, 'mention', { allowSearch: false, searchPrompt: texto });
  await waitFor(() => finais(m).length > 0, 15_000);
  await sleep(150);
  return m;
}
await test('na fila de verdade: a IA escolhe baixar a música e a resposta é a letra (nada é baixado)', async () => {
  const m = await falarComIa('acho linda a letra de Faixa de Teste, manda ela');
  assert.ok(pedidosDaIa >= 1, 'a IA falsa foi chamada');
  const tudo = finais(m).join('\n');
  assert.ok(tudo.includes('linha um da letra de teste') && tudo.includes('Letra: LRCLIB'), tudo.slice(0, 300));
  assert.ok(!m.outs.some((o) => o?.files?.length || JSON.stringify(o?.embeds ?? '').includes('Buscando Música')));
});
await test('na fila de verdade: pedido de MÚSICA continua indo para o download, sem passar pelo LRCLIB', async () => {
  const m = await falarComIa('baixa Faixa de Teste da Banda Teste');
  assert.ok(pedidosDaIa >= 1, 'a IA falsa foi chamada');
  assert.equal(lrclibDaFila.chamadas.length, 0);
  assert.ok(!finais(m).join('\n').includes('Letra: LRCLIB'));
});
delete process.env.GROQ_API_KEY;

say(`\n${passed} testes OK`);
