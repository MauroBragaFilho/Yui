// Grafo de imports do Core (etapa 1 do cérebro único, docs/relatorios/ANALISE_COMPARATIVA_CEREBRO_YUI.md §3 e §6.1).
// Execução: npm run test:importgraph
//
// O núcleo do cérebro (src/core, menos a API) e o Gateway NÃO podem alcançar o Discord, a voz (TTS/STT), o rádio,
// os motores nem os handlers do bot, nem na subida (imports estáticos) nem na hora do uso (imports dinâmicos).
// A API (src/core/api) ainda tem rotas do painel que dependem do bot: elas ficam numa lista FECHADA de dívidas
// conhecidas, que só pode diminuir (aresta nova falha; aresta que sumiu também falha, para a lista não mentir).
import assert from 'assert';
import fs from 'fs';
import path from 'path';

const root = path.resolve(import.meta.dirname, '..');
const rel = (f) => path.relative(root, f).replaceAll('\\', '/');
let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log(`  ✔ ${name}`); };

// ── O que é "do bot" ──────────────────────────────────────────────────────────────────────────
const FORBIDDEN_PACKAGES = ['discord.js', '@discordjs/voice', '@discordjs/opus', '@discordjs/ws', '@discordjs/rest', 'prism-media', 'opusscript', 'msedge-tts', 'puppeteer', '@gradio/client', 'baileys', '@whiskeysockets/baileys'];
const FORBIDDEN_DIRS = ['src/discord/', 'src/events/', 'src/music/', 'src/services/tts/', 'src/engines/', 'src/handlers/', 'src/scheduler/', 'src/commands/'];
const FORBIDDEN_FILES = ['src/services/sttService.js', 'src/index.js'];
// Módulos dentro das pastas do bot que são PUROS (sem Discord, sem voz): o Core pode usar. Cada um é conferido abaixo.
const PURE_EXCEPTIONS = {
  'src/handlers/currencyHandler.js': 'cotação de moeda (só axios)',
  'src/services/tts/reasons.js': 'textos dos motivos da voz desligada, sem imports',
  'src/handlers/listStore.js': 'listas pessoais do dono (só fs e path), usado pelo relatório matinal dos lembretes',
  'src/handlers/listAssistant.js': 'listas por conversa (só o listStore), usado pelo cérebro e pelo chat do app',
  'src/handlers/chatIntents.js': 'memória por conversa, sem imports, usada pelo chat do app',
  'src/handlers/imageIntent.js': 'pedido de imagem por conversa, filtro de conteúdo e limite por hora, sem imports, usado pela imagem do chat do app (core/imagemDoApp.js)',
  'src/services/tts/providers/omniroute.js': 'a voz Leda pelo OmniRoute (só crypto, child_process do ffmpeg e os puros abaixo), usada pela fala do app (core/audio/falarTexto.js)',
  'src/services/tts/providers/gemini.js': 'a mesma Leda direto no Google com a chave paga (fetch, os puros abaixo e o src/gateway), usada pela fala do app',
  'src/services/tts/audio.js': 'leitor e escritor de WAV com o corte do C2PA (só node:stream), usado pela fala do app',
  'src/services/tts/secretGuard.js': 'filtro de segredos da voz (só o policy.js e o mascarador do painel), usado pela fala do app',
  'src/services/tts/policy.js': 'política da voz (só fs e o config.js), puxada pelo secretGuard',
  'src/services/tts/config.js': 'configuração da voz lida do ambiente, sem imports, usada pela fala do app',
  'src/services/tts/dsp.js': 'acabamento da voz com o FFmpeg (só node:child_process; o caminho do ffmpeg vem de quem chama), usado pela fala do app',
};

// Imports dinâmicos de uma exceção pura que NUNCA rodam no cérebro porque quem a usa injeta a dependência (conferido abaixo).
// O percurso não segue estas arestas. Só pode diminuir.
const INJECTED_DYNAMIC_EDGES = {
  'src/services/tts/providers/omniroute.js -> src/utils/binaries.js': 'o ffmpeg do MP3; a fala do app (core/audio/falarTexto.js) injeta o getFfmpeg e só aceita WAV',
};

// Dívidas conhecidas da API: rotas do painel que ainda carregam código do bot NA HORA DO USO (a aresta pode estar no
// caminho, não só no arquivo da rota). Saem quando as rotas virarem ações do adaptador do Discord (etapa 3). Só pode diminuir.
const KNOWN_API_DEBT = [
  'src/services/deezerMusicService.js -> src/discord/embedLimits.js', // integrations.js (estado do Deezer) -> clampText -> discord.js
  'src/core/api/admin.js -> src/handlers/banHandler.js',
  'src/core/api/admin.js -> src/handlers/tosHandler.js',
  'src/core/api/admin.js -> src/handlers/youtubeApiHandler.js',
  'src/core/api/admin.js -> src/handlers/twitchApiHandler.js',
  'src/core/api/radioAdmin.js -> src/music/radioDatabase.js',
  'src/core/api/radioAdmin.js -> src/music/radioAudioPlayer.js',
  'src/core/api/radioAdmin.js -> src/music/radioManager.js',
  'src/core/api/radioAdmin.js -> pacote @discordjs/voice',
  'src/core/api/integrations.js -> src/services/tts/index.js',
];

// ── Leitura do grafo ──────────────────────────────────────────────────────────────────────────
const STATIC_RE = /(?:^|\n)[ \t]*(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|(?:^|\n)[ \t]*import\s*['"]([^'"]+)['"]/g;
const DYN_LITERAL_RE = /\bimport\(\s*(['"`])([^'"`$]+)\1\s*\)/g;
const DYN_ANY_RE = /\bimport\(/g;
const REQUIRE_RE = /\brequire\(\s*['"`]|\bcreateRequire\(/g;
const BUILTINS = new Set(['fs', 'path', 'url', 'crypto', 'http', 'https', 'os', 'child_process', 'events', 'stream', 'util', 'zlib', 'net', 'tls', 'dns', 'readline', 'worker_threads', 'buffer', 'timers', 'assert', 'querystring', 'process', 'module', 'v8', 'perf_hooks', 'string_decoder', 'dgram', 'cluster', 'async_hooks', 'timers/promises', 'fs/promises', 'stream/promises', 'dns/promises']);

/**
 * Tira os comentários de um código JS sem confundir `/*` e `//` que estão DENTRO de comentário de linha, string, template literal ou
 * expressão regular. (O corte antigo, por regex, tomava o "/*" de um comentário como "// rota /v1/desktop/painel/*" pelo começo de um
 * bloco e apagava código de verdade até o próximo fecho de bloco: os imports apagados sumiam do grafo, 05/12.)
 * Lê caractere a caractere. Um "/" abre expressão regular quando vem no começo, depois de pontuação de operador ou de palavra como
 * return/typeof; depois de nome, número, ")" ou "]" é divisão. Cada comentário vira um espaço (o de bloco guarda as quebras de linha),
 * para os imports continuarem no começo da linha.
 */
const PALAVRAS_ANTES_DE_REGEX = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'instanceof', 'yield', 'await']);
function stripComments(src) {
  const n = src.length;
  const partes = [];
  let ultimo = ''; // último caractere significativo (fora de espaço e de comentário)
  let palavra = ''; // o nome logo antes, se o último pedaço foi um nome (para return /re/ e afins)
  let anterior = ''; // o último caractere escrito, espaço inclusive (um nome só continua se estiver grudado)
  let chaves = 0;
  const templates = []; // um item por ${ } aberto dentro de template literal: a profundidade de chaves quando ele abriu
  const escrever = (texto, { nome = false } = {}) => {
    partes.push(texto);
    const fim = texto.trimEnd();
    if (fim) ultimo = fim.at(-1);
    if (!nome) palavra = fim ? '' : palavra;
    anterior = texto.at(-1);
  };
  // texto de template literal a partir de j (logo depois da crase ou do "}" que fecha um ${ }): até a crase de fechar ou o próximo ${
  const textoDoTemplate = (j) => {
    while (j < n) {
      if (src[j] === '\\') { j += 2; continue; }
      if (src[j] === '`') return { fim: j + 1, abriu: false };
      if (src[j] === '$' && src[j + 1] === '{') return { fim: j + 2, abriu: true };
      j++;
    }
    return { fim: n, abriu: false };
  };
  const regexPodeComecar = () => ultimo === '' || '(,=:[!&|?{};+-*%<>~^'.includes(ultimo) || (palavra !== '' && PALAVRAS_ANTES_DE_REGEX.has(palavra));
  let i = 0;
  if (src.startsWith('#!')) { const j = src.indexOf('\n'); i = j < 0 ? n : j; partes.push(src.slice(0, i)); }
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') { // comentário de linha: até a quebra de linha (que fica)
      let j = i + 2;
      while (j < n && src[j] !== '\n' && src[j] !== '\r') j++;
      escrever(' '); i = j; continue;
    }
    if (c === '/' && d === '*') { // comentário de bloco: só as quebras de linha ficam
      const fecho = src.indexOf('*/', i + 2);
      const j = fecho < 0 ? n : fecho + 2;
      escrever((src.slice(i, j).match(/\r?\n/g) ?? []).join('') || ' '); i = j; continue;
    }
    if (c === '\'' || c === '"') { // string: até a mesma aspa sem barra antes (nunca passa da linha)
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      escrever(src.slice(i, j + 1)); i = j + 1; continue;
    }
    if (c === '`') {
      const t = textoDoTemplate(i + 1);
      if (t.abriu) templates.push(chaves);
      escrever(src.slice(i, t.fim)); i = t.fim; continue;
    }
    if (c === '}' && templates.length && templates.at(-1) === chaves) { // fecha o ${ } e volta ao texto do template
      templates.pop();
      const t = textoDoTemplate(i + 1);
      if (t.abriu) templates.push(chaves);
      escrever(src.slice(i, t.fim)); i = t.fim; continue;
    }
    if (c === '/' && regexPodeComecar()) { // expressão regular: até a "/" de fechar fora de [ ], mais as flags
      let j = i + 1;
      let classe = false;
      while (j < n && src[j] !== '\n') {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === '[') classe = true;
        else if (src[j] === ']') classe = false;
        else if (src[j] === '/' && !classe) break;
        j++;
      }
      j++;
      while (j < n && /[a-z]/i.test(src[j])) j++;
      escrever(src.slice(i, j)); i = j; continue;
    }
    if (c === '{') chaves++;
    else if (c === '}') chaves--;
    const ehNome = /[\w$]/.test(c);
    if (ehNome) palavra = /[\w$]/.test(anterior) ? palavra + c : c;
    escrever(c, { nome: ehNome });
    i++;
  }
  return partes.join('');
}
const pkgOf = (spec) => {
  if (spec.startsWith('node:') || BUILTINS.has(spec)) return null;
  const parts = spec.split('/');
  return spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
};
function resolveRel(from, spec) {
  const base = path.resolve(path.dirname(from), spec);
  for (const c of [base, `${base}.js`, `${base}.mjs`, path.join(base, 'index.js')]) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return null;
}
const cache = new Map();
function edgesOf(file) {
  if (cache.has(file)) return cache.get(file);
  const src = stripComments(fs.readFileSync(file, 'utf8'));
  const out = { edges: [], opaque: [] }; // opaque = import() não literal ou require (não dá para saber o alvo)
  const add = (spec, dynamic) => {
    if (spec.startsWith('.')) {
      const r = resolveRel(file, spec);
      if (r) out.edges.push({ to: rel(r), file: r, dynamic });
      else out.edges.push({ to: `?${spec}`, file: null, dynamic });
    } else {
      const p = pkgOf(spec);
      if (p) out.edges.push({ to: `pacote ${p}`, pkg: p, file: null, dynamic });
    }
  };
  for (const m of src.matchAll(STATIC_RE)) add(m[1] || m[2], false);
  let literal = 0;
  for (const m of src.matchAll(DYN_LITERAL_RE)) { add(m[2], true); literal++; }
  const anyDyn = [...src.matchAll(DYN_ANY_RE)].length;
  if (anyDyn > literal) out.opaque.push(`${anyDyn - literal} import() com alvo não literal`);
  if ([...src.matchAll(REQUIRE_RE)].length) out.opaque.push('require()/createRequire');
  cache.set(file, out);
  return out;
}
// A biblioteca do WhatsApp mora à parte (zap-lib/). Ninguém a alcança, com UMA exceção: o import() do programa do WhatsApp,
// que só roda com sessão salva ou pedido de conexão. A aresta não é seguida.
const ZAP_LIB = 'zap-lib/index.js';
const QUEM_CARREGA_A_ZAP_LIB = 'src/core/whatsapp/zap/conexao.js';
const excecaoDaZapLib = (de, e) => e.to === ZAP_LIB && e.dynamic && de === QUEM_CARREGA_A_ZAP_LIB;
const forbiddenReason = (edge) => {
  if (edge.to === ZAP_LIB) return 'biblioteca do WhatsApp';
  if (edge.pkg) return FORBIDDEN_PACKAGES.includes(edge.pkg) ? `pacote do bot (${edge.pkg})` : null;
  if (!edge.file) return null;
  if (Object.hasOwn(PURE_EXCEPTIONS, edge.to)) return null;
  if (FORBIDDEN_FILES.includes(edge.to)) return 'arquivo do bot';
  const dir = FORBIDDEN_DIRS.find((d) => edge.to.startsWith(d));
  return dir ? `pasta do bot (${dir})` : null;
};

/** Percorre a partir das entradas, seguindo estáticos e dinâmicos. Para nas violações (não entra nelas). */
function walk(entries, { followDynamic = true, stopAt = () => false } = {}) {
  const seen = new Set();
  const queue = entries.map((e) => path.resolve(root, e));
  const violations = [];
  const opaque = [];
  while (queue.length) {
    const f = queue.shift();
    if (seen.has(f)) continue;
    seen.add(f);
    const { edges, opaque: op } = edgesOf(f);
    for (const o of op) opaque.push(`${rel(f)}: ${o}`);
    for (const e of edges) {
      if (e.dynamic && !followDynamic) continue;
      if (e.dynamic && Object.hasOwn(INJECTED_DYNAMIC_EDGES, `${rel(f)} -> ${e.to}`)) continue;
      if (excecaoDaZapLib(rel(f), e)) continue;
      const why = forbiddenReason(e);
      if (why) { violations.push({ from: rel(f), to: e.to, dynamic: e.dynamic, why }); continue; }
      if (e.file && !stopAt(e.to)) queue.push(e.file);
    }
  }
  return { files: [...seen].map(rel), violations, opaque };
}
const listJs = (dir) => fs.readdirSync(path.join(root, dir), { recursive: true })
  .map((f) => `${dir}/${String(f).replaceAll('\\', '/')}`)
  .filter((f) => f.endsWith('.js') || f.endsWith('.mjs'));
const show = (vs) => vs.map((v) => `${v.from} -> ${v.to} (${v.dynamic ? 'dinâmico' : 'estático'}: ${v.why})`).join('\n    ');

// Núcleo do cérebro: todo src/core menos a API (que tem a lista de dívidas) + o Gateway.
const CORE_ENTRIES = [...listJs('src/core').filter((f) => !f.startsWith('src/core/api/')), ...listJs('src/gateway')];
const API_ENTRIES = listJs('src/core/api');

await test('o WhatsApp só entra por import() dinâmico: fora dele, nenhum arquivo de src/ importa core/whatsapp/ nem whatsappDaDm de forma estática', () => {
  const dele = (f) => f.startsWith('src/core/whatsapp/') || f === 'src/discord/whatsappDaDm.js'; // a versão pessoal é empacotada sem essa pasta
  const achados = [];
  for (const f of listJs('src').filter((x) => !dele(x))) {
    for (const e of edgesOf(path.join(root, f)).edges) if (!e.dynamic && dele(String(e.to))) achados.push(`${f} -> ${e.to}`);
  }
  assert.deepEqual(achados, []);
});

await test('a biblioteca do WhatsApp só entra por UM import() do programa do WhatsApp; qualquer outro caminho é violação', () => {
  const quemCita = listJs('src').filter((f) => edgesOf(path.join(root, f)).edges.some((e) => e.to === ZAP_LIB));
  assert.deepEqual(quemCita, [QUEM_CARREGA_A_ZAP_LIB]);
  assert.deepEqual(edgesOf(path.join(root, QUEM_CARREGA_A_ZAP_LIB)).edges.filter((e) => e.to === ZAP_LIB).map((e) => e.dynamic), [true]);
  // caso negativo: o mesmo import() noutro arquivo, um estático e o pacote direto são pegos
  const tmp = path.join(root, 'tests', '.tmp-import-graph-zap.js');
  fs.writeFileSync(tmp, "import * as a from '../zap-lib/index.js';\nconst b = await import('../zap-lib/index.js');\nconst c = await import('baileys');\n");
  try {
    cache.delete(tmp);
    const vistas = walk([tmp]).violations.map((v) => `${v.to} ${v.dynamic}`);
    assert.deepEqual(vistas, [`${ZAP_LIB} false`, `${ZAP_LIB} true`, 'pacote baileys true']);
  } finally { fs.rmSync(tmp, { force: true }); cache.delete(tmp); }
});

console.log('Núcleo do cérebro (src/core sem a API, e o Gateway)');
await test('nenhum import estático alcança Discord, voz, rádio, motores ou handlers do bot', () => {
  const r = walk(CORE_ENTRIES, { followDynamic: false });
  assert.deepEqual(r.violations, [], `\n    ${show(r.violations)}`);
});
await test('nem os imports dinâmicos (na hora do uso): a pesquisa sem a ponte usa o adaptador do Core', () => {
  const r = walk(CORE_ENTRIES, { followDynamic: true });
  assert.deepEqual(r.violations, [], `\n    ${show(r.violations)}`);
  assert.ok(r.files.length > 40, `poucos arquivos percorridos (${r.files.length}): o leitor de imports quebrou?`);
});
await test('nenhum import() com alvo não literal nem require() no núcleo (não dariam para conferir)', () => {
  const r = walk(CORE_ENTRIES, { followDynamic: true, stopAt: (to) => to.startsWith('src/core/api/') });
  assert.deepEqual(r.opaque, []);
});
await test('o manager não cita mais o llmHandler (as ferramentas de pesquisa do bot vêm da ponte)', () => {
  const src = stripComments(fs.readFileSync(path.join(root, 'src/core/ai/manager.js'), 'utf8'));
  assert.doesNotMatch(src, /handlers\/llmHandler/);
});

console.log('API (src/core/api)');
await test('a subida da API (só imports estáticos) não carrega Discord nem voz: o TTS saiu da subida', () => {
  const r = walk(API_ENTRIES, { followDynamic: false });
  assert.deepEqual(r.violations, [], `\n    ${show(r.violations)}`);
  assert.ok(!r.files.some((f) => f.startsWith('src/services/tts/') && f !== 'src/services/tts/reasons.js'), 'algum arquivo do TTS entrou na subida da API');
});
await test('na hora do uso, só as dívidas conhecidas do painel (lista fechada, só diminui)', () => {
  const r = walk(API_ENTRIES, { followDynamic: true });
  const found = [...new Set(r.violations.map((v) => `${v.from} -> ${v.to}`))].sort();
  const novas = found.filter((e) => !KNOWN_API_DEBT.includes(e));
  const sumiram = KNOWN_API_DEBT.filter((e) => !found.includes(e));
  assert.deepEqual(novas, [], `aresta NOVA da API para o bot:\n    ${novas.join('\n    ')}`);
  assert.deepEqual(sumiram, [], `aresta que não existe mais (tire de KNOWN_API_DEBT):\n    ${sumiram.join('\n    ')}`);
  // Que nenhuma delas sobe junto com a API já é conferido no teste anterior (caminho só com imports estáticos).
});

// Etapa 3: a ENTRADA do processo do cérebro (src/cerebro.js e src/cerebro/). Ela sobe a API (que ainda tem as dívidas
// conhecidas acima, na hora do uso); no cérebro essas telas viram pedidos ao bot pelo canal e as dependências do painel são
// injetadas (src/cerebro/painel.js), então os imports dinâmicos das dívidas nunca rodam lá. Fora da API, nada do bot.
const CEREBRO_ENTRIES = ['src/cerebro.js', ...listJs('src/cerebro')];
console.log('Entrada do cérebro (src/cerebro.js)');
await test('a subida do cérebro (só imports estáticos) não carrega Discord, voz, rádio, motores nem handlers do bot', () => {
  const r = walk(CEREBRO_ENTRIES, { followDynamic: false });
  assert.deepEqual(r.violations, [], `\n    ${show(r.violations)}`);
  assert.ok(r.files.includes('src/core/api/server.js') && r.files.includes('src/core/channel/server.js'), 'o cérebro sobe a API e o canal');
});
await test('nem na hora do uso (imports dinâmicos), fora da API; e nenhum import() não literal nem require()', () => {
  const r = walk(CEREBRO_ENTRIES, { followDynamic: true, stopAt: (to) => to.startsWith('src/core/api/') });
  assert.deepEqual(r.violations, [], `\n    ${show(r.violations)}`);
  assert.deepEqual(r.opaque, []);
  assert.ok(!r.files.some((f) => f === 'src/index.js' || f.startsWith('src/discord/')), 'o cérebro não pode chegar ao bot');
});
await test('passando pela API, só as dívidas conhecidas, e o painel do cérebro troca essas telas por pedidos ao bot', () => {
  const r = walk(CEREBRO_ENTRIES, { followDynamic: true });
  const found = [...new Set(r.violations.map((v) => `${v.from} -> ${v.to}`))];
  assert.deepEqual(found.filter((e) => !KNOWN_API_DEBT.includes(e)), [], 'aresta do cérebro para o bot fora das dívidas conhecidas da API');
  assert.ok(r.violations.every((v) => v.from.startsWith('src/core/api/') || v.from === 'src/services/deezerMusicService.js'), show(r.violations));
  const painel = stripComments(fs.readFileSync(path.join(root, 'src/cerebro/painel.js'), 'utf8'));
  // (etapa 10: o createAdmin do cérebro também recebe o `reinicio`, o pedido ao supervisor; as dependências do painel continuam injetadas)
  assert.match(painel, /createAdmin\(\{ client: null, deps: CEREBRO_ADMIN_DEPS(?:,[^}]*)?\}\)/, 'o cérebro injeta as dependências do painel (nada do bot carregado)');
  for (const tela of ['guilds', 'guildDetail', 'setGuildChannel', 'setAutomod', 'bans', 'addBan', 'removeBan', 'addYoutubeFollow', 'removeYoutubeFollow', 'addTwitchFollow', 'removeTwitchFollow', 'radio', 'radioAction', 'integrations']) {
    assert.match(painel, new RegExp(`\\b${tela}\\b`), `a tela ${tela} precisa ir ao bot pelo canal`);
  }
  const entry = stripComments(fs.readFileSync(path.join(root, 'src/cerebro.js'), 'utf8'));
  assert.doesNotMatch(entry, /setLegacyBridge/, 'o cérebro não instala a ponte do bot');
});

console.log('Módulos movidos e exceções');
await test('pesquisa e llmSafety moram no Core; os caminhos antigos só reexportam', () => {
  for (const name of ['researchAgent', 'searchIntent', 'llmSafety']) {
    assert.ok(fs.existsSync(path.join(root, `src/core/ai/${name}.js`)), `${name} não está em src/core/ai`);
    const shim = stripComments(fs.readFileSync(path.join(root, `src/handlers/${name}.js`), 'utf8')).trim();
    assert.equal(shim, `export * from '../core/ai/${name}.js';`, `src/handlers/${name}.js deveria só reexportar`);
  }
  // Etapa 3: os buscadores e o leitor de páginas (searchManager) também. Ele tem export default ({ smartSearch }), que o `export *` não leva.
  // O caminho antigo continua em CRLF (o test-research-fixes confere o fim de linha dele).
  assert.ok(fs.existsSync(path.join(root, 'src/core/ai/searchManager.js')), 'searchManager não está em src/core/ai');
  const smShim = stripComments(fs.readFileSync(path.join(root, 'src/handlers/searchManager.js'), 'utf8')).trim().replace(/\r\n/g, '\n');
  assert.equal(smShim, "export * from '../core/ai/searchManager.js';\nexport { default } from '../core/ai/searchManager.js';", 'src/handlers/searchManager.js deveria só reexportar');
});
await test('as palavras proibidas moram no Core sem imports; o banHandler só reexporta a mesma lista (sem cópia)', () => {
  assert.deepEqual(edgesOf(path.join(root, 'src/core/forbiddenKeywords.js')).edges, [], 'core/forbiddenKeywords.js não pode ter imports');
  const ban = stripComments(fs.readFileSync(path.join(root, 'src/handlers/banHandler.js'), 'utf8'));
  assert.match(ban, /import \{ forbiddenKeywords \} from '\.\.\/core\/forbiddenKeywords\.js';/);
  assert.doesNotMatch(ban, /const forbiddenKeywords\s*=/, 'o banHandler não pode ter uma cópia da lista');
});
await test('as exceções "puras" não importam nada do bot', () => {
  for (const f of Object.keys(PURE_EXCEPTIONS)) {
    const r = walk([f], { followDynamic: true });
    assert.deepEqual(r.violations, [], `${f}:\n    ${show(r.violations)}`);
  }
  assert.deepEqual(edgesOf(path.join(root, 'src/services/tts/reasons.js')).edges, [], 'reasons.js não pode ter imports');
});
await test('as arestas dinâmicas puladas existem e a dependência é injetada por quem usa (a fala do app não carrega o ffmpeg do bot)', () => {
  for (const aresta of Object.keys(INJECTED_DYNAMIC_EDGES)) {
    const [de, para] = aresta.split(' -> ');
    assert.ok(Object.hasOwn(PURE_EXCEPTIONS, de), `${de} não é exceção pura`);
    assert.ok(edgesOf(path.join(root, de)).edges.some((e) => e.dynamic && e.to === para), `a aresta ${aresta} não existe mais (tire de INJECTED_DYNAMIC_EDGES)`);
  }
  // Quem usa o provedor da voz no núcleo: só a fala do app, e ela injeta o getFfmpeg.
  const usam = CORE_ENTRIES.filter((f) => edgesOf(path.join(root, f)).edges.some((e) => e.to === 'src/services/tts/providers/omniroute.js'));
  assert.deepEqual(usam, ['src/core/audio/falarTexto.js']);
  const fala = stripComments(fs.readFileSync(path.join(root, 'src/core/audio/falarTexto.js'), 'utf8'));
  assert.match(fala, /createOmnirouteProvider\(\{[^}]*getFfmpeg: semFfmpeg[^}]*\}\)/);
  assert.match(fala, /const semFfmpeg = \(\) => \{ throw /);
});
await test('o leitor de imports enxerga estático, dinâmico literal e não literal (autoteste)', () => {
  const tmp = path.join(root, 'tests', '.tmp-import-graph.js');
  fs.writeFileSync(tmp, "import a from './x.js';\nimport {\n  b,\n} from 'discord.js';\nconst c = await import('../src/music/radioManager.js');\nconst d = await import(nome);\n// import e from 'puppeteer';\n");
  try {
    cache.delete(tmp);
    const { edges, opaque } = edgesOf(tmp);
    assert.ok(edges.some((e) => e.pkg === 'discord.js' && !e.dynamic), 'import estático em várias linhas');
    assert.ok(edges.some((e) => e.to === 'src/music/radioManager.js' && e.dynamic), 'import dinâmico literal');
    assert.ok(!edges.some((e) => e.pkg === 'puppeteer'), 'comentário não conta');
    assert.equal(opaque.length, 1, 'import() não literal');
  } finally { fs.rmSync(tmp, { force: true }); cache.delete(tmp); }
});
await test('"/*" e "//" dentro de comentário de linha, string, template ou regex não escondem imports; os comentados de verdade não contam (05/12)', () => {
  const tmp = path.join(root, 'tests', '.tmp-import-graph-comentarios.js');
  fs.writeFileSync(tmp, [
    '// rota /v1/desktop/painel/* (o comentário que escondia os imports do rotas.js)',
    "import a from 'discord.js';",
    "const s = '/* não é comentário';",
    "import b from '../src/discord/client.js';",
    "const u = 'https://exemplo.test/caminho';",
    'const t = `texto /* ${ \'*/\' } ${ `${\'/*\'}` } // nada`;',
    "import c from '../src/handlers/llmHandler.js';",
    'const r = /\\/*["\'`]/g;',
    "import d from '../src/music/radioManager.js';",
    'const q = total / 2 /* divisão seguida de comentário */;',
    '/* bloco de verdade',
    "import e from 'puppeteer';",
    '*/',
    "const ok = 1; // import f from 'msedge-tts';",
  ].join('\n'));
  try {
    cache.delete(tmp);
    const vistos = edgesOf(tmp).edges.map((e) => e.pkg ?? e.to);
    for (const esperado of ['discord.js', 'src/discord/client.js', 'src/handlers/llmHandler.js', 'src/music/radioManager.js']) assert.ok(vistos.includes(esperado), `${esperado} sumiu (vistos: ${vistos.join(', ')})`);
    assert.ok(!vistos.includes('puppeteer') && !vistos.includes('msedge-tts'), `import comentado contou: ${vistos.join(', ')}`);
  } finally { fs.rmSync(tmp, { force: true }); cache.delete(tmp); }
  // o leitor não come código: sem os comentários as linhas continuam as mesmas e strings, template e regex ficam intactos
  const amostra = "const a = '//x'; /* um\ndois */ const b = `/*${1}*/`; // fim\nconst c = /[/*]/.test(a) ? 1 : total / 2;";
  assert.equal(stripComments(amostra), "const a = '//x'; \n const b = `/*${1}*/`;  \nconst c = /[/*]/.test(a) ? 1 : total / 2;");
});

console.log('Cérebro sem o bot (Core pronto para o Gateway) e com a ponte (como o bot roda hoje)');
const ai = await import('../src/core/ai/manager.js');
const researchCfg = () => ({ enabled: true, guard: 'on', preRoute: true, privateSearch: 'owner', totalDeadlineMs: 5000 });
const ownerCtx = { userId: 'dono', role: 'OWNER', memoryScope: 'personal', platform: 'api' };
const ASK_WEB = 'pesquise na internet o preço da placa de vídeo RTX 5090';
await test('sem a ponte: o backend "gateway" é o padrão e o legacy-chain não existe mais (a cadeia antiga foi aposentada)', async () => {
  assert.equal(ai.hasLegacyBridge(), false);
  const names = ai.listBackends().map((b) => b.name);
  assert.ok(names.includes('gateway') && !names.includes('legacy-chain'), `backends: ${names.join(', ')}`);
  if (!String(process.env.AI_BACKEND || '').trim()) assert.equal(ai.listBackends().find((b) => b.active)?.name, 'gateway', 'o padrão é o gateway');
  assert.throws(() => ai.setActiveBackend('legacy-chain'), /desconhecido/);
});
await test('sem a ponte: a pesquisa explícita do app vai ao adaptador do Core (síntese pelo backend do cérebro) e o turno segue pelo cérebro', async () => {
  // Sem rede: buscador e leitor de páginas são dublês injetados no adaptador do Core (deps.research).
  const searched = [];
  const research = {
    search: async (q, o) => { searched.push({ q, private: o?.private }); return { provider: 'dublê', errors: [], results: [
      { title: 'Preço da RTX 5090 no Brasil', url: 'https://loja.exemplo.test/hardware/rtx-5090-preco', snippet: 'A placa de vídeo RTX 5090 custa por volta de R$ 15 mil no Brasil.' },
      { title: 'RTX 5090: preço da placa de vídeo', url: 'https://noticias.exemplo.test/placas/rtx-5090', snippet: 'O preço da placa de vídeo RTX 5090 caiu nas lojas brasileiras.' },
    ] }; },
    readPage: async () => null,
  };
  const synth = [];
  ai.registerBackend({ name: 'cerebro-falso', local: false, async chat(a) { synth.push(a); return 'Resposta do cérebro.'; } }, { activate: true });
  const cfg = () => ({ ...researchCfg(), totalDeadlineMs: 60_000 });
  const routed = await ai.appResearchRoute({ ctx: ownerCtx, text: ASK_WEB }, { config: cfg, research });
  assert.equal(routed.handled, true);
  assert.equal(routed.kind, 'answer', routed.text);
  assert.ok(routed.text.startsWith('Resposta do cérebro.'), routed.text);
  assert.equal(searched.length, 1);
  assert.equal(searched[0].private, true, 'o app é conversa privada');
  assert.equal(synth.length, 1, 'uma síntese, pelo backend ativo do cérebro');
  assert.deepEqual([synth[0].history, synth[0].memoryBlock, synth[0].sensitive], [[], '', true]);
  const out = await ai.chatTurn({ prompt: 'me conta uma curiosidade sobre gatos', ctx: ownerCtx }, { config: cfg, research });
  assert.equal(out.text, 'Resposta do cérebro.');
  assert.equal(searched.length, 1, 'conversa sem pedido de pesquisa não pesquisa');
});
await test('com a ponte: a pesquisa do app chega ao runResearchFor do bot com as mesmas opções de antes (a conversa não passa mais pela ponte)', async () => {
  const calls = [];
  ai.setLegacyBridge(async () => ({
    generateResponse: async () => { throw new Error('a conversa não passa mais pela ponte'); },
    runResearchFor: async (o) => { calls.push({ pesquisa: o.question, sensitive: o.sensitive, isOwner: o.isOwner }); return { kind: 'answer', text: 'achei na web', private: true, historyLine: 'pesquisa feita' }; },
    isToolDisabled: () => false,
  }));
  try {
    assert.equal(ai.hasLegacyBridge(), true);
    const routed = await ai.appResearchRoute({ ctx: ownerCtx, text: ASK_WEB }, { config: researchCfg });
    assert.equal(routed.handled, true);
    assert.equal(routed.text, 'achei na web');
    assert.deepEqual(calls[0], { pesquisa: ASK_WEB, sensitive: true, isOwner: true });
  } finally {
    ai.setLegacyBridge(null);
  }
});
await test('o bot instala a ponte na subida (src/index.js), apontando para o llmHandler', () => {
  const src = fs.readFileSync(path.join(root, 'src/index.js'), 'utf8');
  assert.match(src, /setLegacyBridge\(\(\) => import\('\.\/handlers\/llmHandler\.js'\)\);/);
});

console.log(`\n${passed} testes OK`);
process.exit(0);
