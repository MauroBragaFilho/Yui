// Yui Desktop, fase D0 (30/11/2026): a PORTA DO APP para o painel, /v1/desktop/painel/<resto> (src/core/desktop/painelApi.js + a reentrada no despacho do server.js).
// Servidor de verdade em porta efêmera, aparelho pareado de verdade (token ydk_a_), BDS de mentira em HTTP, DM e relógio dublês, sem rede de fora.
// O que se confere: o token de aparelho executa a MESMA rota do painel (leitura e escrita com confirmação pela DM); sem token / outro escopo = recusado; fora da lista = 404;
// /auth, /agent, /sync e /desktop ficam fora; "../" e codificação = 400; a política continua valendo; upload e download do BDS em fluxo e com cabeçalhos; limite de taxa
// próprio; auditoria só com método e padrão; e toda chamada do cliente do painel (apps/yui-app/src/api/client.ts) está na lista.
// Execução: npm run test:desktoppainel   (node tests/test-desktop-painel.js)
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

process.env.NODE_ENV = 'test';
const repoRoot = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-desktop-painel-'));
const OWNER = '111111111111111111';
const T_OWNER = 'token-do-dono-0123456789abcdef';
const T_MEMBER = 'token-do-membro-0123456789abcdef';
const AUDIT = path.join(tmp, 'audit.jsonl');
Object.assign(process.env, {
  DATABASE_DIR: path.join(tmp, 'db'), YUI_AUDIT_FILE: AUDIT, YUI_OWNER_ID: OWNER, OWNER_ID: OWNER, OWNER_IDS: '', YUI_MEMORY_ENABLED: 'false', YUI_ALERTS: 'false',
  LOG_LEVEL: 'error', YUI_POLICY_MODE: 'observe', YUI_PAINEL_CONFIG_FILE: path.join(tmp, 'secrets', 'painel-config.json'), YUI_PAINEL_CONFIG_DPAPI: 'false',
  YUI_LOG_DIR: path.join(tmp, 'logs'), YUI_PLANOS: 'true', YUI_PLANOS_PAINEL: 'true', YUI_DESKTOP: 'ativo', YUI_READ_ONLY: 'false',
});
for (const k of ['YUI_CEREBRO_EXTERNO', 'YUI_API_TOKENS', 'AI_BASE_URL', 'AI_BACKEND']) delete process.env[k];
fs.mkdirSync(path.join(tmp, 'db'), { recursive: true });
process.chdir(tmp);
process.on('exit', () => { try { process.chdir(repoRoot); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); } catch { /* inofensivo */ } });

const imp = (rel) => import(pathToFileURL(path.join(repoRoot, rel)).href);
const C = await imp('src/core/api/confirmacao.js');
const { createAdmin } = await imp('src/core/api/admin.js');
const { createApiServer, parseTokens } = await imp('src/core/api/server.js');
const { createBdsProxy } = await imp('src/core/api/bds.js');
const { criarAparelhos } = await imp('src/core/desktop/aparelhos.js');
const { LISTA_DO_PAINEL, resolverRotaDoPainel, ehRotaDoPainel, PREFIXO_PAINEL } = await imp('src/core/desktop/painelApi.js');
const dk = await imp('src/core/orquestracao/desktopAutorizar.js');
const { createApprovalManager } = await imp('src/core/security/approvalManager.js');
const { logger } = await imp('src/utils/logger.js');
for (const level of ['info', 'warn', 'error', 'debug']) logger[level] = () => {};

let passed = 0;
const failures = [];
const test = async (name, fn) => {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (err) {
    failures.push(name);
    console.log(`  FALHA ${name}\n        ${String(err?.stack ?? err).split('\n').slice(0, 7).join('\n        ')}`);
  }
};
const section = (t) => console.log(`\n${t}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const codigoDe = (texto) => (/`(\d{3}-\d{3})`/.exec(String(texto ?? '')) ?? [])[1] ?? null;
const linhasDaAuditoria = () => (fs.existsSync(AUDIT) ? fs.readFileSync(AUDIT, 'utf8').split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l)) : []);

// ───────── BDS de mentira ─────────
const FILE = Buffer.from('0123456789'.repeat(100)); // 1000 bytes
const vistosNoBds = [];
const fake = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const rec = { method: req.method, route: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers, bytes: 0 };
  vistosNoBds.push(rec);
  const json = (s, o) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (url.pathname === '/api/files/upload' && req.method === 'PUT') {
    for await (const c of req) rec.bytes += c.length;
    return json(200, { ok: true, caminho: url.searchParams.get('caminho'), bytes: rec.bytes });
  }
  for await (const c of req) rec.bytes += c.length;
  if (url.pathname === '/api/files/download') {
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
    if (range) {
      const a = Number(range[1]); const b = range[2] ? Number(range[2]) : FILE.length - 1;
      res.writeHead(206, { 'Content-Type': 'video/mp4', 'Content-Length': b - a + 1, 'Content-Range': `bytes ${a}-${b}/${FILE.length}`, 'Accept-Ranges': 'bytes', 'Set-Cookie': 'segredo=1' });
      return res.end(FILE.subarray(a, b + 1));
    }
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': FILE.length, 'Accept-Ranges': 'bytes' });
    return res.end(FILE);
  }
  if (url.pathname === '/api/files/list') return json(200, { caminho: url.searchParams.get('caminho'), itens: [{ nome: 'Filmes', tipo: 'pasta' }] });
  return json(200, { ok: true });
});
await new Promise((r) => fake.listen(0, '127.0.0.1', r));
const bds = createBdsProxy({ readConfig: () => ({ enabled: true, url: `http://127.0.0.1:${fake.address().port}`, key: '', timeoutMs: 8000 }) });

// ───────── servidor, aparelhos e painel ─────────
let T = Date.parse('2026-11-30T12:00:00Z');
const dms = [];
const decisoes = [];
const servicoDosPlanos = { decidir: async (p) => { decisoes.push(p); return { ok: true, final: true, text: p.aprovar ? 'Aprovado.' : 'Plano recusado.' }; } };
const admin = createAdmin({ client: null, planos: servicoDosPlanos, enviarDmAoDono: async (t) => { dms.push(t); return true; }, deps: { integrationData: async () => ({}), getBans: () => ({ users: {}, guilds: {}, channels: {} }) } });
let chamadasDoOverview = 0; // conta quantas vezes o overview pesado foi montado
const overviewOriginal = admin.overview.bind(admin);
admin.overview = (...a) => { chamadasDoOverview += 1; return overviewOriginal(...a); };
const aprov = createApprovalManager({ now: () => T, auditFn: () => {}, persistFile: null });
const avisosDoPareamento = [];
const apl = criarAparelhos({ arquivo: path.join(tmp, 'aparelhos.json'), agora: () => T, avisar: async (t) => { avisosDoPareamento.push(t); }, aprovacoes: () => aprov, dono: () => OWNER });
const desktop = dk.criarAutorizadorDesktop({ env: { YUI_DESKTOP: 'ativo' }, raiz: 'D:/Projetos/Yui', gravar: () => {} });
const chamadasDoHook = [];
const rotasDoDesktop = async ({ route, res, send }) => { chamadasDoHook.push(route); if (route === 'GET /v1/desktop/resumo') { send(res, 200, { ok: true }); return true; } return false; };
const srv = createApiServer({ tokens: parseTokens(`${T_OWNER}=${OWNER},${T_MEMBER}=222222222222222222`), admin, bds, aparelhos: apl, desktop, rotasDoDesktop, ownerId: OWNER });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const PORTA = srv.address().port;
const base = `http://127.0.0.1:${PORTA}`;
process.on('exit', () => { try { srv.close(); fake.close(); } catch { /* */ } });

async function chamar(metodo, rota, { token = null, corpo, bruto, cab = {} } = {}) {
  const res = await fetch(base + rota, {
    method: metodo,
    headers: { ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...cab },
    body: bruto ?? (corpo !== undefined ? JSON.stringify(corpo) : undefined),
  });
  const buf = Buffer.from(await res.arrayBuffer());
  const texto = buf.toString('utf8');
  let json = null; try { json = JSON.parse(texto); } catch { /* binário */ }
  return { status: res.status, json, texto, buf, cab: res.headers };
}
/** Pedido com o caminho EXATAMENTE como escrito (o fetch normaliza "../" e o %2e; aqui não). */
function chamarCru(metodo, caminho, token) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORTA, method: metodo, path: caminho, headers: token ? { Authorization: `Bearer ${token}` } : {} }, (res) => {
      const partes = []; res.on('data', (c) => partes.push(c));
      res.on('end', () => { const texto = Buffer.concat(partes).toString('utf8'); let json = null; try { json = JSON.parse(texto); } catch { /* */ } resolve({ status: res.statusCode, json, texto }); });
    });
    req.on('error', reject); req.end();
  });
}
async function parear(nome) {
  const segredo = crypto.randomBytes(32).toString('hex');
  const r = await chamar('POST', '/v1/desktop/parear', { corpo: { aparelho: nome, plataforma: 'windows', segredoHash: sha(Buffer.from(segredo, 'hex')) } });
  assert.equal(r.status, 200, r.texto);
  const resp = apl.responder({ texto: `sim ${r.json.codigo.replace('-', '')}`, canal: 'discord_dm', ehDono: true });
  assert.equal(resp.handled, true);
  const g = await chamar('GET', `/v1/desktop/parear/${r.json.pedidoId}`, { cab: { 'X-Yui-Segredo': segredo } });
  assert.equal(g.status, 200, g.texto);
  return g.json; // { aparelhoId, acesso, renovacao, ... }
}
const mode = (m, readOnly) => { process.env.YUI_POLICY_MODE = m; process.env.YUI_READ_ONLY = String(readOnly); };
const P = '/v1/desktop/painel';

try {
  const ap1 = await parear('PC do Braga');
  const A1 = ap1.acesso;

  section('A. A lista fechada (src/core/desktop/painelApi.js)');
  await test('a lista tem itens únicos (método + padrão + regex), nada de /auth, /agent, /sync nem /desktop, e o prefixo é reconhecido só com a barra', () => {
    assert.ok(LISTA_DO_PAINEL.length >= 90, `itens: ${LISTA_DO_PAINEL.length}`);
    const chaves = LISTA_DO_PAINEL.map((x) => `${x.metodo} ${x.re.source}`);
    assert.equal(new Set(chaves).size, chaves.length, 'sem item repetido');
    for (const x of LISTA_DO_PAINEL) {
      assert.ok(['GET', 'POST', 'PUT', 'DELETE'].includes(x.metodo));
      assert.ok(x.padrao.startsWith('/') && !/^\/(auth|agent|sync|desktop|chat)(\/|$)/.test(x.padrao), x.padrao);
      assert.ok(!/\$\{|\d{6,}/.test(x.padrao), `o padrão não leva id: ${x.padrao}`);
    }
    assert.equal(ehRotaDoPainel(PREFIXO_PAINEL), true);
    assert.equal(ehRotaDoPainel(`${PREFIXO_PAINEL}/admin/overview`), true);
    assert.equal(ehRotaDoPainel('/v1/desktop/painelx/admin'), false);
    assert.equal(ehRotaDoPainel('/v1/desktop/resumo'), false);
  });
  await test('toda chamada do cliente do painel (client.ts) está na lista, com o método certo; /auth, /agent e /sync (e o chat) NÃO', () => {
    const fonte = fs.readFileSync(path.join(repoRoot, 'apps/yui-app/src/api/client.ts'), 'utf8');
    const achadas = [];
    for (const m of fonte.matchAll(/request(?:<[^\n]*?>)?\(\s*'(GET|POST|PUT|DELETE)',\s*([`'])(\/v1\/[^`']*)\2/g)) achadas.push({ metodo: m[1], caminho: m[3] });
    for (const m of fonte.matchAll(/xhr\.open\('(PUT)', `\$\{baseUrl\}(\/v1\/[^`$]*)/g)) achadas.push({ metodo: m[1], caminho: m[2] });
    assert.ok(achadas.length >= 90, `chamadas lidas do client.ts: ${achadas.length}`);
    const amostras = ['123456789012345678', 'user', 'tarefa', 'pausar', 'a1b2c3d4e5f6', 'name-x', 'YUI_FUSO', '7'];
    const resolve = (metodo, caminhoComPlaceholders) => {
      let c = caminhoComPlaceholders.split('?')[0].replace(/(?<=[a-z])\$\{.*$/, ''); // `logs${qs...}`: o fim é só a query
      const n = (c.match(/\$\{[^}]*\}/g) ?? []).length;
      const combos = n === 0 ? [[]] : n === 1 ? amostras.map((a) => [a]) : n === 2 ? amostras.flatMap((a) => amostras.map((b) => [a, b])) : amostras.flatMap((a) => amostras.flatMap((b) => amostras.map((d) => [a, b, d])));
      return combos.some((vals) => { let i = 0; const real = c.replace(/\$\{[^}]*\}/g, () => vals[i++]); return resolverRotaDoPainel(metodo, `${P}${real.slice('/v1'.length)}`).ok; });
    };
    const fora = [];
    for (const { metodo, caminho } of achadas) {
      const proibida = /^\/v1\/(auth|agent|sync)(\/|$)/.test(caminho);
      const dentro = resolve(metodo, caminho);
      if (proibida && dentro) fora.push(`NA LISTA (não devia): ${metodo} ${caminho}`);
      if (!proibida && !dentro) fora.push(`FALTA: ${metodo} ${caminho}`);
    }
    assert.deepEqual(fora, []);
    // as rotas novas dos canais autorizados da live (ainda não estão no client.ts)
    const amigo = 'amigo-abcdefghjkmnpqrs';
    for (const [m, r] of [['GET', '/admin/live/canais'], ['POST', '/admin/live/canais'], ['GET', `/admin/live/canais/${amigo}`], ['POST', `/admin/live/canais/${amigo}/revogar`], ['POST', `/admin/live/canais/${amigo}/perfil`], ['DELETE', `/admin/live/canais/${amigo}`]]) {
      assert.equal(resolverRotaDoPainel(m, `${P}${r}`).ok, true, `${m} ${r}`);
    }
  });
  await test('o caminho vira /v1/<resto> e a query segue intacta; o padrão não leva o id nem a query', () => {
    const r = resolverRotaDoPainel('GET', `${P}/admin/guilds/123456789012345678/mcp-tools?x=1`);
    assert.deepEqual([r.ok, r.caminho, r.padrao, r.busca], [true, '/v1/admin/guilds/123456789012345678/mcp-tools', '/admin/guilds/:guildId/mcp-tools', '?x=1']);
    assert.equal(resolverRotaDoPainel('get', `${P}/health`).ok, true, 'método em minúsculas');
  });

  section('B. Autenticação: só o token de ACESSO do aparelho, sempre o dono');
  await test('o token de aparelho lê o painel (admin/overview) com a MESMA resposta da rota original; o resumo e o /me também', async () => {
    const porta = await chamar('GET', `${P}/admin/overview`, { token: A1 });
    assert.equal(porta.status, 200, porta.texto);
    const original = await chamar('GET', '/v1/admin/overview', { token: T_OWNER });
    assert.equal(original.status, 200);
    assert.deepEqual(Object.keys(porta.json).sort(), Object.keys(original.json).sort());
    assert.equal(porta.json.limits.dmMax, original.json.limits.dmMax);
    const me = await chamar('GET', `${P}/me`, { token: A1 });
    assert.deepEqual([me.status, me.json.userId, me.json.role, me.json.auth], [200, OWNER, 'OWNER', 'aparelho']);
    assert.equal((await chamar('GET', `${P}/health`, { token: A1 })).json.ok, true);
    const resumo = await chamar('GET', `${P}/painel/resumo`, { token: A1 });
    assert.equal(resumo.status, 200, resumo.texto);
    assert.ok(resumo.json.versao);
  });
  await test('GET admin/limites: leve, só os 3 números iguais ao limits do overview, sem montar o overview; mesma porta e mesma autenticação do overview; não é pública', async () => {
    const original = await chamar('GET', '/v1/admin/overview', { token: T_OWNER });
    assert.equal(original.status, 200);
    const antes = chamadasDoOverview;
    const leve = await chamar('GET', '/v1/admin/limites', { token: T_OWNER });
    const porta = await chamar('GET', `${P}/admin/limites`, { token: A1 });
    for (const r of [leve, porta]) {
      assert.equal(r.status, 200, r.texto);
      assert.deepEqual(Object.keys(r.json), ['limits']);
      assert.deepEqual(Object.keys(r.json.limits).sort(), ['dmMax', 'dmWindowMinutes', 'fileLinkMinutes']);
      assert.deepEqual(r.json.limits, original.json.limits);
      assert.ok(Object.values(r.json.limits).every((n) => Number.isFinite(n) && n > 0));
    }
    assert.equal(chamadasDoOverview, antes, 'o admin.overview não pode ser chamado pela rota leve');
    // a mesma recusa do overview: sem token 401, membro 403, token do painel na porta do app 403
    assert.equal((await chamar('GET', '/v1/admin/limites')).status, 401);
    assert.equal((await chamar('GET', '/v1/admin/limites', { token: T_MEMBER })).status, 403);
    const sem = await chamar('GET', `${P}/admin/limites`);
    assert.deepEqual([sem.status, sem.json.error.code], [401, 'aparelho-nao-autorizado']);
    const painel = await chamar('GET', `${P}/admin/limites`, { token: T_OWNER });
    assert.deepEqual([painel.status, painel.json.error.code], [403, 'escopo-negado']);
    assert.deepEqual([(await chamar('GET', '/v1/admin/limites', { token: A1 })).status], [403]);
    // só leitura: outros métodos não passam pela porta; e a política (routeGuard) trata como o overview, sem ação própria
    assert.equal((await chamar('POST', `${P}/admin/limites`, { token: A1, corpo: {} })).status, 404);
    assert.equal(resolverRotaDoPainel('GET', `${P}/admin/limites`).padrao, '/admin/limites');
    const { actionForRoute } = await imp('src/core/security/routeGuard.js');
    assert.equal(actionForRoute('GET', '/v1/admin/limites'), actionForRoute('GET', '/v1/admin/overview'));
  });
  await test('sem token = 401; token ydk_a_ inválido = 401; sessão/token do painel e token de renovação = 403 escopo-negado (como em toda /v1/desktop/*)', async () => {
    const sem = await chamar('GET', `${P}/admin/overview`);
    assert.deepEqual([sem.status, sem.json.error.code], [401, 'aparelho-nao-autorizado']);
    const falso = await chamar('GET', `${P}/admin/overview`, { token: `ydk_a_${'A'.repeat(43)}` });
    assert.deepEqual([falso.status, falso.json.error.code], [401, 'aparelho-nao-autorizado']);
    for (const t of [T_OWNER, T_MEMBER, ap1.renovacao]) {
      const r = await chamar('GET', `${P}/admin/overview`, { token: t });
      assert.deepEqual([r.status, r.json.error.code], [403, 'escopo-negado'], t.slice(0, 8));
    }
    // e o token de aparelho continua só em /v1/desktop/*: nada de /v1/admin/* direto
    const direto = await chamar('GET', '/v1/admin/overview', { token: A1 });
    assert.deepEqual([direto.status, direto.json.error.code], [403, 'escopo-negado']);
  });
  await test('aparelho revogado perde a porta na hora (401); o painel original segue com a sessão dele', async () => {
    const extra = await parear('PC de teste');
    assert.equal((await chamar('GET', `${P}/health`, { token: extra.acesso })).status, 200);
    apl.revogar(extra.aparelhoId, 'dono');
    assert.equal((await chamar('GET', `${P}/health`, { token: extra.acesso })).status, 401);
    assert.equal((await chamar('GET', '/v1/admin/overview', { token: T_OWNER })).status, 200);
  });

  section('C. Fora da lista e caminhos estranhos');
  await test('fora da lista = 404 rota-nao-encontrada no formato do Desktop: /auth/*, /agent*, /sync/*, /desktop/*, /chat e rotas do admin que o painel não usa', async () => {
    const casos = [
      ['POST', '/auth/login'], ['GET', '/auth/status'], ['POST', '/auth/logout'], ['POST', '/auth/discord/request'], ['POST', '/auth/discord/verify'],
      ['POST', '/agent'], ['POST', '/agent/confirm'], ['POST', '/sync/acoes'], ['POST', '/chat'],
      ['GET', '/desktop/resumo'], ['POST', '/desktop/sair'], ['GET', '/desktop/painel/admin/overview'], ['GET', '/desktop/aparelhos'], ['POST', '/desktop/parear'],
      ['POST', '/admin/ia/rota-privada/verificar'], ['GET', '/admin/memoria-v2'], ['PUT', '/admin/memoria-v2/1'], ['GET', '/admin/nao-existe'],
      ['DELETE', '/admin/overview'], ['POST', '/admin/overview'], ['GET', '/admin/restart'], ['GET', '/'], ['GET', '/admin'], ['GET', '/admin/bds/upload'], ['POST', '/admin/bds/get/x'],
    ];
    for (const [m, r] of casos) {
      const x = await chamar(m, `${P}${r}`, { token: A1, ...(m === 'POST' || m === 'PUT' ? { corpo: {} } : {}) });
      assert.deepEqual([x.status, x.json?.error?.code], [404, 'rota-nao-encontrada'], `${m} ${r} -> ${x.status} ${x.texto.slice(0, 80)}`);
    }
    for (const m of ['GET', 'POST']) {
      const x = await chamar(m, P, { token: A1 });
      assert.deepEqual([x.status, x.json?.error?.code], [404, 'rota-nao-encontrada'], `prefixo sozinho ${m}`);
    }
  });
  await test('"../", "%2e%2e", "%2f", "//", barra invertida e caractere de controle no caminho = 400 entrada-invalida (e nada chega ao painel)', async () => {
    const antes = linhasDaAuditoria().filter((e) => e.event === 'desktop.painel').length;
    for (const c of [`${P}/admin/../admin/overview`,`${P}/admin/%2e%2e/overview`, `${P}/admin%2foverview`, `${P}//admin/overview`, `${P}/admin\\overview`,
      `${P}/admin/./overview`, `${P}/admin/overview%00`, `${P}/%61dmin/overview`, `${P}/admin/overview%0d%0a`]) {
      const x = await chamarCru('GET', c, A1);
      assert.deepEqual([x.status, x.json?.error?.code], [400, 'entrada-invalida'], c);
    }
    // o ".." que sobe para fora do prefixo é resolvido pelo próprio `new URL` e cai na rota desktop comum (que não existe)
    for (const c of [`${P}/../admin/overview`, `${P}/../../admin/overview`]) {
      const x = await chamarCru('GET', c, A1);
      assert.ok([400, 403, 404].includes(x.status) && x.json?.error?.code, `${c} -> ${x.status}`); // 403 = o "../../" virou /v1/admin/*, onde o token de aparelho nunca vale
    }
    await sleep(60);
    assert.equal(linhasDaAuditoria().filter((e) => e.event === 'desktop.painel').length, antes, 'recusa não gera linha de auditoria da porta');
  });

  section('D. Escrita com confirmação pela DM e a política: nada de atalho');
  await test('aprovar plano pela porta: sem chave = 428; pedir a chave pela porta (a DM leva; a resposta nunca) e aprovar com ela passa UMA vez; a chave do painel (outra sessão) não serve na porta e vice-versa', async () => {
    C.definirConfirmacoesParaTestes(C.criarConfirmacoes());
    const plano = { id: 'a1b2c3d4e5f6', versao: 1, hash: 'abcdef0123456789' };
    const aprovar = (token, chave, viaPorta = true) => chamar('POST', `${viaPorta ? P : '/v1'}/admin/planos/${plano.id}/decisao`, { token, corpo: { versao: 1, hash: plano.hash, aprovar: true, ...(chave ? { confirmacao: chave } : {}) } });
    const antes = decisoes.length;
    const sem = await aprovar(A1);
    assert.equal(sem.status, 428, sem.texto);
    assert.equal(decisoes.length, antes);
    const pedido = await chamar('POST', `${P}/admin/confirmacao/pedir`, { token: A1, corpo: { acao: 'plano.aprovar', plano } });
    assert.deepEqual([pedido.status, pedido.json], [200, { ok: true, acao: 'plano.aprovar', expiraEmSegundos: 300 }]);
    const chave = codigoDe(dms.at(-1));
    assert.ok(chave, dms.at(-1));
    assert.ok(!pedido.texto.includes(chave), 'a chave só chega pela DM');
    // a mesma chave pedida pela porta não vale na sessão do painel (token estático do dono)
    assert.equal((await aprovar(T_OWNER, chave, false)).status, 422);
    const ok = await aprovar(A1, chave);
    assert.deepEqual([ok.status, ok.json.texto], [200, 'Aprovado.'], ok.texto);
    assert.equal(decisoes.length, antes + 1);
    assert.equal((await aprovar(A1, chave)).status, 422, 'a chave vale uma vez');
    // e o contrário: a chave pedida pelo painel não serve na porta
    await chamar('POST', '/v1/admin/confirmacao/pedir', { token: T_OWNER, corpo: { acao: 'plano.aprovar', plano } });
    const doPainel = codigoDe(dms.at(-1));
    assert.equal((await aprovar(A1, doPainel)).status, 422);
    assert.equal(decisoes.length, antes + 1);
  });
  await test('a chave pedida num token de acesso vale no token seguinte do MESMO aparelho (a sessão da confirmação é o aparelho, não o token que gira)', async () => {
    C.definirConfirmacoesParaTestes(C.criarConfirmacoes());
    const plano = { id: 'b1b2c3d4e5f6', versao: 1, hash: 'abcdef0123456789' };
    await chamar('POST', `${P}/admin/confirmacao/pedir`, { token: A1, corpo: { acao: 'plano.aprovar', plano } });
    const chave = codigoDe(dms.at(-1));
    T += 20 * 60_000; // o token de acesso (15 min) venceu
    assert.equal((await chamar('GET', `${P}/health`, { token: A1 })).status, 401, 'o acesso antigo venceu');
    const r = await chamar('POST', '/v1/desktop/token', { corpo: { renovacao: ap1.renovacao } });
    assert.equal(r.status, 200, r.texto);
    ap1.renovacao = r.json.renovacao; ap1.acesso = r.json.acesso;
    const antes = decisoes.length;
    const ok = await chamar('POST', `${P}/admin/planos/${plano.id}/decisao`, { token: ap1.acesso, corpo: { versao: 1, hash: plano.hash, aprovar: true, confirmacao: chave } });
    assert.equal(ok.status, 200, ok.texto);
    assert.equal(decisoes.length, antes + 1);
  });
  await test('a política vale pela porta como na rota original: somente leitura nega (403 com `policy`), crítico pelo app pede o computador; observe não muda nada', async () => {
    const A = ap1.acesso;
    const bloqueada = (r) => r.status === 403 && Boolean(r.json?.policy);
    mode('enforce', true);
    for (const [m, r] of [['POST', '/admin/bans'], ['POST', '/admin/bds/delete'], ['POST', '/admin/bds/purge']]) {
      const porta = await chamar(m, `${P}${r}`, { token: A, corpo: {} });
      const original = await chamar(m, `/v1${r}`, { token: T_OWNER, corpo: {} });
      assert.ok(bloqueada(porta), `${m} ${r} pela porta -> ${porta.status} ${porta.texto}`);
      assert.deepEqual(porta.json.policy, original.json.policy);
    }
    assert.equal(bloqueada(await chamar('GET', `${P}/admin/overview`, { token: A })), false, 'leitura continua');
    mode('enforce', false);
    const remoto = await chamar('POST', `${P}/admin/bds/purge`, { token: A, corpo: {}, cab: { 'X-Forwarded-For': '100.64.0.9' } });
    assert.ok(bloqueada(remoto) && remoto.json.requiresLocalApproval === true, `purge remoto -> ${remoto.status} ${remoto.texto}`);
    const antesDoBds = vistosNoBds.length;
    mode('observe', false);
    const livre = await chamar('POST', `${P}/admin/bds/mkdir`, { token: A, corpo: { caminho: 'C:\\BDS\\Nova' } });
    assert.equal(livre.status, 200, livre.texto);
    assert.equal(vistosNoBds.length, antesDoBds + 1, 'em observe passa e chega ao BDS; as bloqueadas acima nunca chegaram');
    assert.ok(linhasDaAuditoria().some((e) => e.event === 'policy.route_blocked' && e.platform === 'desktop'), 'o bloqueio fica na auditoria com a plataforma desktop');
  });
  await test('rota de escrita que o handler recusa por papel/entrada continua recusando (corpo inválido = 400; JSON grande demais = 413)', async () => {
    const ruim = await chamar('POST', `${P}/admin/bans`, { token: ap1.acesso, bruto: '{nao-json', cab: { 'Content-Type': 'application/json' } });
    assert.equal(ruim.status, 400, ruim.texto);
    const grande = await chamar('POST', `${P}/admin/bans`, { token: ap1.acesso, corpo: { reason: 'x'.repeat(70_000) } });
    assert.equal(grande.status, 413, grande.texto);
  });

  section('E. Arquivos do BDS: corpos grandes, fluxo e cabeçalhos');
  await test('upload em fluxo (300 KB, acima dos 64 KB do JSON) chega inteiro ao BDS; o caminho vai na query; sem token = 401', async () => {
    const corpo = crypto.randomBytes(300 * 1024);
    const r = await chamar('PUT', `${P}/admin/bds/upload?caminho=${encodeURIComponent('C:\\BDS\\Filmes\\x.bin')}`, { token: ap1.acesso, bruto: corpo, cab: { 'Content-Type': 'application/octet-stream' } });
    assert.equal(r.status, 200, r.texto);
    assert.equal(r.json.bytes, corpo.length);
    const visto = vistosNoBds.filter((x) => x.route === '/api/files/upload').at(-1);
    assert.equal(visto.bytes, corpo.length);
    assert.equal(visto.query.caminho, 'C:\\BDS\\Filmes\\x.bin');
    const sem = await chamar('PUT', `${P}/admin/bds/upload?caminho=x`, { bruto: corpo });
    assert.equal(sem.status, 401);
  });
  await test('listar e buscar pela porta repassam ao BDS como a rota original; link curto + download binário com Range, com os cabeçalhos certos e sem o Set-Cookie do BDS', async () => {
    const l = await chamar('GET', `${P}/admin/bds/list?caminho=${encodeURIComponent('C:\\BDS\\Filmes')}`, { token: ap1.acesso });
    assert.deepEqual([l.status, l.json.itens[0].nome], [200, 'Filmes']);
    const link = await chamar('POST', `${P}/admin/bds/link`, { token: ap1.acesso, corpo: { caminho: 'C:\\BDS\\Filmes\\a.mp4', inline: true } });
    assert.equal(link.status, 200, link.texto);
    assert.match(link.json.url, /^\/v1\/bds\/get\/[A-Za-z0-9_-]{8,}$/);
    assert.equal(link.json.expiresInSec, 600);
    const rota = `${P}${link.json.url.slice('/v1'.length)}`; // o app troca o prefixo
    const inteiro = await chamar('GET', rota, { token: ap1.acesso });
    assert.equal(inteiro.status, 200);
    assert.deepEqual([inteiro.cab.get('content-type'), inteiro.cab.get('accept-ranges'), inteiro.buf.length], ['video/mp4', 'bytes', 1000]);
    assert.ok(inteiro.buf.equals(FILE), 'os bytes chegam idênticos');
    const parte = await chamar('GET', rota, { token: ap1.acesso, cab: { Range: 'bytes=10-19' } });
    assert.equal(parte.status, 206);
    assert.deepEqual([parte.cab.get('content-range'), parte.buf.toString()], ['bytes 10-19/1000', '0123456789']);
    assert.equal(parte.cab.get('set-cookie'), null, 'só os cabeçalhos da lista passam');
    // a porta exige o token mesmo para o link (o link, sozinho, também vale na rota pública original, como sempre)
    assert.equal((await chamar('GET', rota)).status, 401);
    assert.equal((await chamar('GET', `${P}/bds/get/codigo-que-nao-existe`, { token: ap1.acesso })).status, 404);
  });

  section('F. Limite de taxa próprio e auditoria');
  await test('240 por minuto por aparelho na porta do painel; o 241º = 429 muitas-requisicoes; o chat/telas do MESMO aparelho tem outro balde; outro aparelho não é afetado', async () => {
    const ap2 = await parear('Segundo PC');
    const ap3 = await parear('Terceiro PC');
    for (let i = 0; i < 240; i++) { const r = await chamar('GET', `${P}/health`, { token: ap2.acesso }); assert.equal(r.status, 200, `chamada ${i + 1}`); }
    const passou = await chamar('GET', `${P}/health`, { token: ap2.acesso });
    assert.deepEqual([passou.status, passou.json.error.code], [429, 'muitas-requisicoes']);
    const outraRota = await chamar('GET', `${P}/admin/overview`, { token: ap2.acesso });
    assert.equal(outraRota.status, 429, 'o balde é da porta, não da rota');
    const resumo = await chamar('GET', '/v1/desktop/resumo', { token: ap2.acesso });
    assert.equal(resumo.status, 200, 'o balde das telas é outro');
    assert.equal((await chamar('GET', `${P}/health`, { token: ap3.acesso })).status, 200, 'outro aparelho');
    assert.equal((await chamar('GET', `${P}/health`, { token: ap1.acesso })).status, 200, 'o primeiro aparelho também');
  });
  await test('auditoria `desktop.painel`: método, PADRÃO da rota e status; nunca o caminho cru com id, a query nem o corpo', async () => {
    const GUILD = '123456789012345678';
    const ALVO = '999888777666555444';
    await chamar('GET', `${P}/admin/guilds/${GUILD}?token=segredo-na-query&busca=conteudo-privado`, { token: ap1.acesso });
    await chamar('POST', `${P}/admin/bans`, { token: ap1.acesso, corpo: { type: 'user', id: ALVO, reason: 'corpo-secreto-do-pedido' } });
    await chamar('DELETE', `${P}/admin/reminders/424242427`, { token: ap1.acesso });
    await sleep(120);
    const linhas = linhasDaAuditoria().filter((e) => e.event === 'desktop.painel');
    assert.ok(linhas.length >= 3);
    const bruto = JSON.stringify(linhas);
    for (const proibido of [GUILD, ALVO, 'segredo-na-query', 'conteudo-privado', 'corpo-secreto-do-pedido', '424242427', 'ydk_a_', A1]) assert.ok(!bruto.includes(proibido), `a auditoria vazou: ${proibido}`);
    const guild = linhas.find((e) => e.rota === '/admin/guilds/:guildId');
    assert.ok(guild && guild.metodo === 'GET' && Number.isInteger(guild.status), JSON.stringify(guild));
    assert.ok(linhas.some((e) => e.metodo === 'POST' && e.rota === '/admin/bans'));
    assert.ok(linhas.some((e) => e.metodo === 'DELETE' && e.rota === '/admin/reminders/:id'));
    for (const e of linhas) assert.deepEqual(Object.keys(e).filter((k) => ['metodo', 'rota', 'status'].includes(k)).sort(), ['metodo', 'rota', 'status']);
    assert.ok(linhas.every((e) => e.platform === 'desktop' && e.role === 'OWNER'), 'o ctx é o do dono, plataforma desktop');
  });
  await test('o painel original segue igual: o token estático do dono usa /v1/admin/*; o membro continua sem acesso; /v1/auth/status e a saúde continuam públicos', async () => {
    assert.equal((await chamar('GET', '/v1/admin/overview', { token: T_OWNER })).status, 200);
    assert.equal((await chamar('GET', '/v1/admin/overview', { token: T_MEMBER })).status, 403);
    assert.equal((await chamar('GET', '/v1/admin/overview')).status, 401);
    assert.equal((await chamar('GET', '/v1/auth/status')).status, 200);
    assert.equal((await chamar('GET', '/v1/health')).status, 200);
    assert.equal((await chamar('GET', '/v1/me', { token: T_OWNER })).json.auth, 'token');
  });
} finally {
  console.log(`\n${passed} ok, ${failures.length} falha(s)`);
  if (failures.length) { console.log(failures.map((f) => ` - ${f}`).join('\n')); process.exitCode = 1; }
  setTimeout(() => process.exit(process.exitCode ?? 0), 50).unref();
}
