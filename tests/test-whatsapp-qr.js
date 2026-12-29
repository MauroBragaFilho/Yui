// WhatsApp, etapa 3: a página do QR code, a rota pública dela e o link que o Desktop recebe. Só dublês: o WhatsApp falso de
// tests/_whatsapp-falso.js, servidores só em 127.0.0.1 e pasta temporária. Nada conecta no WhatsApp.
// Execução: node tests/test-whatsapp-qr.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-zap-qr-'));
const DONO = '111111111111111111';
Object.assign(process.env, {
  NODE_ENV: 'test', DATABASE_DIR: tmp, YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: DONO, YUI_MEMORY_ENABLED: 'true', YUI_ALERTS: 'false', LOG_LEVEL: 'error',
  YUI_APPROVALS_FILE: path.join(tmp, 'aprovacoes.json'), YUI_FACHADA_LOG: path.join(tmp, 'fachada.jsonl'), YUI_DESKTOP: 'ativo', YUI_DESKTOP_LOG: path.join(tmp, 'desktop.jsonl'),
  YUI_HISTORICO_COMPARTILHADO: 'false', YUI_VISION: 'off',
});
for (const k of ['YUI_WHATSAPP', 'YUI_EDICAO', 'YUI_POLICY_MODE', 'YUI_READ_ONLY', 'AI_BACKEND', 'AI_BASE_URL', 'YUI_FASE_D']) delete process.env[k];

// tudo o que for resolvido da pasta do WhatsApp fica anotado: com a chave off a API não pode carregar nada dela
const carregados = [];
registerHooks({ resolve: (s, c, next) => { const r = next(s, c); if (r.url.includes('/core/whatsapp/')) carregados.push(r.url); return r; } });

const { createApiServer, parseTokens } = await import('../src/core/api/server.js');
const { marcarPedidoPublico } = await import('../src/core/api/acessoPublico.js');

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`  ok   ${name}`); };
const abertos = [];
async function ouvir(server) {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  abertos.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}
const api = await ouvir(createApiServer({ tokens: parseTokens('token-do-dono-123456=111111111111111111') }));
async function pegar(rota, opcoes) {
  const res = await fetch(api + rota, opcoes);
  const cabecalhos = Object.fromEntries(res.headers);
  delete cabecalhos.date;
  return { status: res.status, cabecalhos, corpo: await res.text() };
}

console.log('Chave desligada');
await test('a rota não existe: resposta igual à de qualquer caminho desconhecido e nada do WhatsApp é carregado', async () => {
  for (const v of [undefined, 'off', 'sim']) {
    if (v === undefined) delete process.env.YUI_WHATSAPP; else process.env.YUI_WHATSAPP = v;
    const qr = await pegar('/v1/whatsapp/qr/abc');
    assert.deepEqual(qr, await pegar('/v1/nada/disso/abc'));
    assert.equal(qr.status, 401);
  }
  assert.deepEqual(carregados, []);
});

const { definirPortaDoWhatsApp } = await import('../src/core/whatsapp/porta.js');
const { criarPaginaDoQr, VALIDADE_DA_PAGINA_MS } = await import('../src/core/whatsapp/paginaDoQr.js');
const { iniciarWhatsApp } = await import('../src/core/whatsapp/servico.js');
const { criarWhatsAppFalso } = await import('./_whatsapp-falso.js');

console.log('A página');
const relogio = { t: 1_000_000 };
function montar(qr) {
  const f = criarWhatsAppFalso({ conectado: false, ...(qr ? { qr } : {}) });
  const pagina = criarPaginaDoQr({ adaptador: f.adaptador, agora: () => relogio.t });
  return { f, pagina, ver: async () => pagina.responder(pagina.abrir()) };
}
const BITS = '10'.repeat(220) + '1';
const REFRESH = '<meta http-equiv="refresh" content="3">';

await test('com a matriz: um SVG preto no branco, com margem de 4 módulos, um path só, passos, sem script e recarregando', async () => {
  const bits = `111${'0'.repeat(18)}${'0'.repeat(21 * 19)}${'0'.repeat(20)}1`;
  const r = await montar({ fase: 'qr', lado: 21, bits }).ver();
  assert.equal(r.status, 200);
  assert.ok(r.corpo.includes(REFRESH));
  assert.match(r.corpo, /viewBox="0 0 29 29" width="320" height="320" shape-rendering="crispEdges"/);
  assert.match(r.corpo, /<rect width="29" height="29" fill="#fff"\/><path fill="#000" d="M4 4h3v1h-3zM24 24h1v1h-1z"\/>/);
  assert.equal(r.corpo.split('<path').length, 2);
  assert.match(r.corpo, /Aparelhos conectados &gt; Conectar um aparelho e aponte para este código\./);
  assert.doesNotMatch(r.corpo, /<script|—/);
});

await test('cada fase tem o seu texto; só abrindo, qr e conectando recarregam', async () => {
  const casos = {
    abrindo: /Preparando/, qr: /Preparando/, conectando: /Conectando/, conectado: /Pronto, conectado\. Pode fechar/, esperando: /tentando de novo/, espere: /Espere um pouco/,
    venceu: /O código venceu\. Peça de novo no Yui Desktop\./, desvinculado: /removido no celular/, recusado: /recusou a conexão/, substituido: /Outra conexão/,
    desatualizado: /precisa ser atualizada/, 'sessao-perdida': /se perdeu/, 'sem-biblioteca': /não está instalada/, 'sem-pareamento': /não está conectado/,
    'sem-conexao': /ainda está abrindo/, 'sem-programa': /não respondeu/, erro: /Não consegui conectar/,
  };
  const { FASES } = await import('../src/core/whatsapp/adaptador.js');
  assert.deepEqual(Object.keys(casos).sort(), [...FASES].sort(), 'toda fase tem de ter texto');
  for (const [fase, texto] of Object.entries(casos)) {
    const r = await montar({ fase }).ver();
    assert.equal(r.status, 200);
    assert.match(r.corpo, texto, fase);
    assert.ok(!r.corpo.includes('undefined') && !r.corpo.includes('<svg'), fase);
    assert.equal(r.corpo.includes(REFRESH), ['abrindo', 'qr', 'conectando'].includes(fase), fase);
  }
  assert.match((await montar({ fase: 'conectado', final: '1234' }).ver()).corpo, /Pronto, conectado ao número com final 1234\. Pode fechar esta página\./);
});

await test('nada do programa entra cru no HTML: fase, final, lado e bits tortos', async () => {
  const mau = '"><script>alert(1)</script>';
  for (const qr of [
    { fase: mau }, { fase: 'conectado', final: mau }, { fase: 'qr', lado: mau, bits: BITS }, { fase: 'qr', lado: 21, bits: mau }, { fase: 'qr', lado: 21, bits: `${mau}${BITS}`.slice(0, 441) },
    { fase: 'qr', lado: 21, bits: BITS.slice(1) }, { fase: 'constructor' }, { fase: '__proto__' },
  ]) {
    const r = await montar(qr).ver();
    assert.ok(!r.corpo.includes('<script') && !r.corpo.includes('alert(1)') && !r.corpo.includes('<svg') && !r.corpo.includes('undefined'), r.corpo);
  }
  const quebrada = criarPaginaDoQr({ adaptador: { qr: async () => { throw new Error(mau); } } });
  const r = await quebrada.responder(quebrada.abrir());
  assert.match(r.corpo, /não respondeu/);
  assert.ok(!r.corpo.includes('alert(1)'));
});

await test('o código: 24 bytes, o mesmo enquanto vale, 5 minutos contados do último pedido; errado ou vencido é 404 e nem pergunta o QR', async () => {
  const { f, pagina } = montar();
  assert.equal((await pagina.responder('')).status, 404, 'antes de alguém pedir');
  assert.equal((await pagina.responder('undefined')).status, 404);
  const codigo = pagina.abrir();
  assert.match(codigo, /^[A-Za-z0-9_-]{32}$/);
  relogio.t += VALIDADE_DA_PAGINA_MS - 1;
  assert.equal(pagina.abrir(), codigo);
  assert.equal((await pagina.responder(codigo)).status, 200);
  const antes = f.chamadas.length;
  const trocado = `${codigo.slice(0, -1)}${codigo.endsWith('A') ? 'B' : 'A'}`;
  for (const errado of ['', codigo.slice(1), `${codigo}A`, trocado, 'é'.repeat(32), `${codigo}/x`]) {
    const r = await pagina.responder(errado);
    assert.equal(r.status, 404, errado);
    assert.match(r.corpo, /não vale mais/);
    assert.ok(!r.corpo.includes(REFRESH) && !r.corpo.includes(codigo));
  }
  relogio.t += 1;
  assert.equal((await pagina.responder(codigo)).status, 200, 'o segundo pedido renovou o prazo');
  relogio.t += VALIDADE_DA_PAGINA_MS - 1;
  const depois = f.chamadas.length;
  assert.equal(depois, antes + 1, 'os códigos errados não perguntaram o QR');
  assert.equal((await pagina.responder(codigo)).status, 404, 'venceu');
  assert.equal(f.chamadas.length, depois);
  assert.notEqual(pagina.abrir(), codigo);
  assert.equal((await pagina.responder(codigo)).status, 404);
  assert.equal(VALIDADE_DA_PAGINA_MS, 5 * 60_000);
});

console.log('A rota');
const falso = criarWhatsAppFalso({ conectado: false, qr: { fase: 'qr', lado: 21, bits: BITS } });
const servico = iniciarWhatsApp({ env: { YUI_WHATSAPP: 'leitura' }, adaptador: falso.adaptador });
process.env.YUI_WHATSAPP = 'leitura';

await test('chave ligada sem a porta: como hoje', async () => {
  definirPortaDoWhatsApp(null);
  assert.deepEqual(await pegar('/v1/whatsapp/qr/abc'), await pegar('/v1/nada/disso/abc'));
});

// o pedido no Desktop de verdade (rotas.js), para o link sair com o endereço por onde o app chegou
const { initMemory } = await import('../src/core/index.js');
const { buildContext } = await import('../src/core/permissions.js');
const { despacharRotaDesktop, criarFioDoDesktop } = await import('../src/core/desktop/rotas.js');
await initMemory();
const ctxDoDono = (extra = {}) => ({ ...buildContext({ platform: 'api', userId: DONO, isDM: true }), principal: { tipo: 'aparelho', aparelhoId: 'ap-1', userId: DONO }, canal: 'desktop:owner', ...extra });
const cfg = { ctx: ctxDoDono(), deps: null };
const desktop = await ouvir(http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  despacharRotaDesktop({ route: `${req.method} ${url.pathname}`, req, res, url, ctx: cfg.ctx, deps: { ligado: () => true, cache: { em: 0, valor: null }, ...cfg.deps } })
    .then((tratou) => { if (!tratou) { res.writeHead(418); res.end('{}'); } });
}));
const fio = criarFioDoDesktop();
cfg.deps = {
  whatsapp: servico, fio, montarMemoria: () => '', capturar: () => {}, servidor: null, observador: { iniciar: () => null },
  ai: { chatTurn: async () => ({ text: 'resposta da IA', researched: false }) },
};
/** Pelo http cru: o fetch não deixa trocar o Host. */
function chat(headers = {}, texto = 'conecta o meu WhatsApp') {
  const corpo = JSON.stringify({ messages: [{ role: 'user', content: texto }] });
  return new Promise((resolve, reject) => {
    const req = http.request(`${desktop}/v1/desktop/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-yui-conversa': 'cdcdcdcdcdcd1111', ...headers } }, (res) => {
      let s = '';
      res.on('data', (d) => { s += d; });
      res.on('end', () => resolve(JSON.parse(s).choices[0].message.content));
    });
    req.on('error', reject);
    req.end(corpo);
  });
}
const linkDe = (r) => /\]\((https?:\/\/[^)]+)\)/.exec(r)?.[1] ?? null;

await test('o link usa o Host e o x-forwarded-proto do pedido; Host torto ou porta pública: sem link e sem parear', async () => {
  definirPortaDoWhatsApp(servico);
  assert.match(linkDe(await chat({ host: 'yui.exemplo.ts.net:8443', 'x-forwarded-proto': 'https' })), /^https:\/\/yui\.exemplo\.ts\.net:8443\/v1\/whatsapp\/qr\/[A-Za-z0-9_-]{32}$/);
  assert.match(linkDe(await chat({ host: 'yui.exemplo.ts.net' })), /^http:\/\/yui\.exemplo\.ts\.net\/v1\//);
  assert.match(linkDe(await chat({ host: 'yui.exemplo.ts.net', 'x-forwarded-proto': 'javascript' })), /^http:/);
  const antes = falso.chamadas.filter((c) => c === 'parear').length;
  for (const host of ['yui.exemplo.ts.net/x', 'a)(b', 'yui exemplo', 'x@yui.exemplo.ts.net', '[::1]:3939', 'a.b:123456']) {
    const r = await chat({ host });
    assert.match(r, /o link do QR code não abre/, host);
    assert.equal(linkDe(r), null, host);
  }
  cfg.ctx = ctxDoDono({ via: 'publico' });
  assert.equal(linkDe(await chat({ host: 'yui.exemplo.ts.net', 'x-forwarded-proto': 'https' })), null);
  cfg.ctx = ctxDoDono();
  assert.equal(falso.chamadas.filter((c) => c === 'parear').length, antes);
});

await test('o link abre a página com os cabeçalhos pedidos; a conversa guardada fica só com as linhas neutras', async () => {
  const link = linkDe(await chat({ host: new URL(api).host }));
  const rota = new URL(link).pathname;
  const r = await pegar(rota);
  assert.equal(r.status, 200);
  assert.match(r.corpo, /<svg/);
  assert.equal(r.cabecalhos['content-type'], 'text/html; charset=utf-8');
  assert.equal(r.cabecalhos['cache-control'], 'no-store');
  assert.equal(r.cabecalhos['x-content-type-options'], 'nosniff');
  assert.equal(r.cabecalhos['referrer-policy'], 'no-referrer');
  assert.equal(r.cabecalhos['x-frame-options'], 'DENY');
  assert.equal(r.cabecalhos['content-security-policy'], "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  const errado = await pegar(`/v1/whatsapp/qr/${'a'.repeat(32)}`);
  assert.equal(errado.status, 404);
  assert.match(errado.corpo, /não vale mais/);
  assert.equal(errado.cabecalhos['cache-control'], 'no-store');
  assert.equal((await pegar(rota, { method: 'POST' })).status, 401, 'só GET é público');

  const codigo = rota.split('/').at(-1);
  const pasta = path.join(tmp, 'desktop-conversas');
  const gravada = fs.readFileSync(path.join(pasta, fs.readdirSync(pasta).find((f) => f.startsWith('cdcdcdcdcdcd1111'))), 'utf8');
  assert.ok(gravada.includes('[resposta sobre o WhatsApp, fora desta conversa]'));
  const arquivos = [process.env.YUI_AUDIT_FILE, process.env.YUI_DESKTOP_LOG].filter((f) => fs.existsSync(f)).map((f) => fs.readFileSync(f, 'utf8'));
  for (const t of [gravada, JSON.stringify(fio.ler('desktop:owner')), ...arquivos]) assert.ok(!t.includes(codigo) && !t.includes('v1/whatsapp/qr'), 'o código do link foi parar em disco');
  assert.deepEqual(falso.proibidas, []);
});

await test('pela porta pública o link não abre, nem com o código certo, e o QR nem é perguntado', async () => {
  const servidor = createApiServer({ tokens: parseTokens('token-do-dono-123456=111111111111111111') });
  // é o que a porta pública faz: marca o pedido e entrega ao mesmo despacho da API
  const publica = await ouvir(http.createServer((req, res) => { marcarPedidoPublico(req); servidor.emit('request', req, res); }));
  const link = linkDe(await chat({ host: new URL(api).host }));
  const rota = new URL(link).pathname;
  const antes = falso.chamadas.filter((c) => c === 'qr').length;
  const fora = await fetch(publica + rota);
  const corpo = await fora.text();
  const desconhecido = await fetch(`${publica}/v1/nada/disso/abc`);
  assert.deepEqual([fora.status, corpo], [desconhecido.status, await desconhecido.text()]);
  assert.notEqual(fora.status, 200);
  assert.ok(!corpo.includes('<svg'));
  assert.equal(falso.chamadas.filter((c) => c === 'qr').length, antes);
  assert.equal((await pegar(rota)).status, 200, 'o mesmo link abre pela porta de sempre');
});

for (const s of abertos) { s.closeAllConnections?.(); await new Promise((r) => s.close(r)); }
console.log(`\n${passed} testes OK`);
process.exit(0);
