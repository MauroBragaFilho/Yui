// Letras de música pelo LRCLIB (YUI_LETRAS): o cliente (escolha do melhor resultado, prazo, cache, User-Agent), o reconhecimento do pedido por CÓDIGO, a porta do Discord
// (DM inteira; servidor manda na DM e responde no canal; DM fechada), a pré-rota do chat do app e a ferramenta yui_letra_buscar do Yui Desktop.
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
  'YUI_LETRAS', 'YUI_POLICY_MODE', 'YUI_READ_ONLY', 'YUI_DESKTOP_FERRAMENTAS_SERVIDOR', 'YUI_GOOGLE', 'YUI_GOOGLE_ESCRITA']) delete process.env[k];

const L = await import('../src/core/letras/lrclib.js');
const { detectarPedidoDeLetra } = await import('../src/core/letras/pedido.js');
const SV = await import('../src/core/letras/servico.js');
const { rotearLetraDoDiscord, enviarNaDm } = await import('../src/handlers/letrasHandler.js');
const { preRotaDeLetra } = await import('../src/core/api/preRotas.js');
const S = await import('../src/core/desktop/ferramentasServidor.js');
const { buildContext } = await import('../src/core/permissions.js');

let passed = 0;
const say = (t) => process.stdout.write(`${t}\n`);
const test = async (name, fn) => { await fn(); passed += 1; say(`  ok   ${name}`); };

// ── as letras FALSAS (inventadas) ──
const LETRA_A = 'linha um da letra de teste\nlinha dois da letra de teste\n\nlinha quatro da letra de teste';
const LETRA_B = 'verso um da outra letra inventada\nverso dois da outra letra inventada';
const item = (o) => ({ id: 1, trackName: 'Letters to You', artistName: 'Finch', albumName: 'Say Hello to Sunshine', duration: 200, instrumental: false, plainLyrics: LETRA_A, syncedLyrics: '[00:01.00] tempo que nunca deve aparecer', ...o });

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

await test('servidor: a letra NÃO vai ao canal; vai na DM de quem pediu e o canal responde "Te mandei a letra na DM."', async () => {
  const enviadas = [];
  const autor = { send: async (m) => { enviadas.push(m); return {}; } };
  const f = lrclibFalso({ resultados: [ITEM_TESTE] });
  const r = await rotearLetraDoDiscord(entrada({ guildId: '333333333333333333', author: autor }), { fetchImpl: f.fetchImpl, audit: auditar });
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

await test('servidor com DM fechada: o canal diz que não conseguiu mandar na DM, sem publicar a letra', async () => {
  const autor = { send: async () => { throw Object.assign(new Error('Cannot send messages to this user'), { code: 50007 }); } };
  const f = lrclibFalso({ resultados: [ITEM_TESTE] });
  const r = await rotearLetraDoDiscord(entrada({ guildId: '333333333333333333', author: autor }), { fetchImpl: f.fetchImpl, audit: auditar });
  assert.equal(r.handled, true);
  assert.equal(r.entrega, 'dm-falhou');
  assert.match(r.text, /Não consegui te mandar a letra na DM/);
  assert.ok(!r.text.includes('linha um') && !r.text.includes('Banda Teste'), 'nenhuma parte da letra no canal');
  const semAutor = await rotearLetraDoDiscord(entrada({ guildId: '333333333333333333', author: null }), { fetchImpl: f.fetchImpl, audit: auditar });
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
  await rotearLetraDoDiscord(entrada({ guildId: '333333333333333333', author: { send: async () => ({}) } }), { fetchImpl: f.fetchImpl, audit: auditar });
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
  assert.deepEqual(Object.keys(t.function.parameters.properties).sort(), ['artista', 'busca', 'musica']);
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
await test('canal de servidor: a letra NÃO aparece no canal; chega na DM e o canal diz "Te mandei a letra na DM."', async () => {
  const m = await falar('yui, me manda a letra de Banda Teste - Faixa de Teste', { guildId: '700000000000000002' });
  assert.deepEqual(finais(m), ['Te mandei a letra na DM.']);
  assert.ok(!m.outs.map(textoDe).join('\n').includes('linha um'));
  assert.ok(m.dms.length >= 1);
  assert.ok(m.dms.map(textoDe).join('\n').includes('linha um da letra de teste'));
});
await test('canal de servidor com a DM fechada: o canal diz que não conseguiu, sem a letra', async () => {
  const m = await falar('yui, me manda a letra de Banda Teste - Faixa de Teste', { guildId: '700000000000000002', dmFechada: true });
  assert.equal(finais(m).length, 1);
  assert.match(finais(m)[0], /Não consegui te mandar a letra na DM/);
  assert.ok(!m.outs.map(textoDe).join('\n').includes('linha um'));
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

say(`\n${passed} testes OK`);
