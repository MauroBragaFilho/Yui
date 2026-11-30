// Acesso fora do Tailscale pelo Funnel: a porta pública (src/core/api/acessoPublico.js, acessoPublicoDm.js e os ganchos do server.js e do aparelhos.js).
// Contrato: docs/fases/ACESSO_PUBLICO_FUNNEL.md, seções 1, 2 e 4. Servidor real em 127.0.0.1, porta livre; banco e auditoria em pasta temporária; DM e relógio são dublês.
// Nada de Discord, Funnel, Tailscale nem rede externa. Execução: npm run test:acessopublico
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const raiz = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-acesso-publico-'));
process.env.DATABASE_DIR = tmp;
process.env.YUI_AUDIT_FILE = path.join(tmp, 'audit.jsonl');
process.env.YUI_OWNER_ID = '111';
process.env.YUI_MEMORY_ENABLED = 'false';
process.env.LOG_LEVEL = 'error';
process.env.YUI_READ_ONLY = 'false';
for (const k of ['AI_BASE_URL', 'AI_BACKEND', 'YUI_ACESSO_PUBLICO', 'YUI_ACESSO_PUBLICO_PORTA', 'YUI_POLICY_MODE']) delete process.env[k];
process.chdir(tmp);
process.on('exit', () => { try { process.chdir(raiz); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); } catch { /* inofensivo */ } });

const { createApiServer, parseTokens, pedidoEhLocal } = await import('../src/core/api/server.js');
const AP = await import('../src/core/api/acessoPublico.js');
const { criarRespostaAcessoPublico, AVISO_DA_CHAVE } = await import('../src/core/api/acessoPublicoDm.js');
const dk = await import('../src/core/orquestracao/desktopAutorizar.js');
const { criarAparelhos } = await import('../src/core/desktop/aparelhos.js');
const { createApprovalManager } = await import('../src/core/security/approvalManager.js');
// Rota só dos testes (o hook rotasDoDesktop responde a ela): entra na tabela pública SÓ aqui; a tabela de produção (AP.ROTAS_PUBLICAS) não a tem.
const ECO = AP.criarRotaPublica('GET', '/v1/desktop/eco');
const ROTAS_DO_TESTE = [...AP.ROTAS_PUBLICAS, ECO];

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`  ok   ${name}`); };

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
let T = Date.parse('2026-11-30T12:00:00Z');
const MIN = 60_000;
const IP_A = '203.0.113.7';
const IP_B = '198.51.100.9';
const linhasDaAuditoria = () => (fs.existsSync(process.env.YUI_AUDIT_FILE) ? fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8').split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l)) : []);

// Tudo o que for escrito no terminal durante o teste (para provar que a chave nunca vai para log).
let saida = '';
for (const canal of [process.stdout, process.stderr]) {
  const original = canal.write.bind(canal);
  canal.write = (chunk, ...resto) => { saida += String(chunk); return original(chunk, ...resto); };
}

/** Sobe a API (dublês) e a porta pública (chave em arquivo próprio, relógio e freio dublês). */
async function abrir({ ligado = true, nome = crypto.randomBytes(3).toString('hex'), teto = undefined } = {}) {
  const dms = [];
  const vistos = []; // o que o despacho do desktop enxergou
  const avisos = []; // os avisos da porta pública ao dono (rede nova, IP bloqueado)
  const aprov = createApprovalManager({ now: () => T, auditFn: () => {}, persistFile: null });
  const chave = AP.criarChaveDoAcessoPublico({ arquivo: path.join(tmp, `chave-${nome}.json`), agora: () => T });
  const janela = AP.criarJanelaDePareamento({ agora: () => T });
  const apl = criarAparelhos({ arquivo: path.join(tmp, `ap-${nome}.json`), agora: () => T, avisar: async (t) => { dms.push(t); }, aprovacoes: () => aprov, dono: () => '111', janela, impressaoAtual: () => chave.impressao() });
  const desktop = dk.criarAutorizadorDesktop({ env: ligado ? { YUI_DESKTOP: 'ativo' } : {}, raiz: 'D:/Projetos/Yui', gravar: () => {} });
  const hook = async ({ req, res, ctx, send, route }) => {
    if (route !== 'GET /v1/desktop/eco') return false;
    vistos.push({ cabecalho: req.headers['x-yui-chave-app'], bruto: req.rawHeaders.map((h) => String(h).toLowerCase()), publico: AP.ehPedidoPublico(req), local: pedidoEhLocal(req), via: ctx.via ?? null, canal: ctx.canal });
    send(res, 200, { ok: true });
    return true;
  };
  const api = createApiServer({ tokens: parseTokens('token-do-dono-0123456789=111'), desktop, aparelhos: apl, rotasDoDesktop: hook, ownerId: '111' });
  await new Promise((r) => api.listen(0, '127.0.0.1', r));
  const freio = AP.criarFreioPublico({ agora: () => T, ...(teto ? { teto } : {}) });
  const env = { YUI_ACESSO_PUBLICO: ligado ? 'ativo' : 'off', YUI_ACESSO_PUBLICO_PORTA: '0' };
  const logs = [];
  const pub = AP.iniciarAcessoPublico({ apiServer: api, env, chave, freio, janela, rotas: ROTAS_DO_TESTE, avisar: async (t) => { avisos.push(t); }, agora: () => T, logger: { info: (m) => logs.push(m), error: (m) => logs.push(m), warn: (m) => logs.push(m) } });
  if (pub && !pub.listening) await new Promise((r) => pub.once('listening', r));
  const portaPub = pub ? pub.address().port : null;
  const baseApi = `http://127.0.0.1:${api.address().port}`;
  /** Pedido cru à porta pública (deixa mandar caminho sem normalização). */
  const bruto = (metodo, caminho, { chave: ch, ip = IP_A, corpo, cab = {} } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: portaPub, method: metodo, path: caminho, headers: { ...(ch !== undefined ? { 'X-Yui-Chave-App': ch } : {}), ...(ip ? { 'X-Forwarded-For': ip } : {}), ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...cab } }, (res) => {
      let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => { let json = null; try { json = JSON.parse(t); } catch { /* */ } resolve({ status: res.statusCode, json, cab: res.headers }); });
    });
    req.on('error', reject);
    if (corpo !== undefined) req.write(JSON.stringify(corpo));
    req.end();
  });
  const parear = async (caminhoDe, nomeDoAparelho = 'Celular do Braga') => {
    janela.abrir(); // o pareamento pela internet só existe com a janela aberta (o dono abre pela DM)
    const segredo = crypto.randomBytes(32).toString('hex');
    const r = await caminhoDe('POST', '/v1/desktop/parear', { aparelho: nomeDoAparelho, plataforma: 'android', segredoHash: sha(Buffer.from(segredo, 'hex')) });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const ok = apl.responder({ texto: `sim ${r.json.codigo.replace('-', '')}`, canal: 'discord_dm', ehDono: true });
    assert.equal(ok.handled, true);
    return { segredo, pedidoId: r.json.pedidoId };
  };
  const fechar = async () => { api.closeAllConnections?.(); await new Promise((r) => api.close(r)); if (pub?.listening) await new Promise((r) => pub.close(r)); };
  return { api, pub, portaPub, baseApi, chave, freio, janela, avisos, bruto, parear, dms, vistos, apl, logs, fechar };
}
/** Passou pela chave e pelo freio: quem respondeu foi o despacho da API (sem token de aparelho, 401 aparelho-nao-autorizado). */
const passou = (r) => r.status === 401 && r.json?.error?.code === 'aparelho-nao-autorizado';
const publicoComChave = (s, chave, ip = IP_A) => (metodo, caminho, corpo, cab = {}) => s.bruto(metodo, caminho, { chave, ip, corpo, cab });

// ── 1. desligado ──
await test('desligado (padrão e "off"): a porta pública não existe', async () => {
  const s = await abrir({ ligado: false });
  assert.equal(s.pub, null);
  assert.equal(s.api.acessoPublico, undefined);
  for (const env of [{}, { YUI_ACESSO_PUBLICO: 'off' }, { YUI_ACESSO_PUBLICO: 'false' }, { YUI_ACESSO_PUBLICO: '' }]) assert.equal(AP.iniciarAcessoPublico({ apiServer: s.api, env }), null);
  assert.equal(AP.acessoPublicoLigado({}), false);
  assert.equal(AP.acessoPublicoLigado({ YUI_ACESSO_PUBLICO: 'ativo' }), true);
  assert.equal(AP.portaDoAcessoPublico({}), 3945);
  assert.equal(AP.portaDoAcessoPublico({ YUI_ACESSO_PUBLICO_PORTA: '4950' }), 4950);
  assert.equal(AP.portaDoAcessoPublico({ YUI_ACESSO_PUBLICO_PORTA: 'abc' }), 3945);
  await s.fechar();
});

// ── 2. ligado, só em 127.0.0.1 ──
const s = await abrir();
await test('ligado: escuta SÓ em 127.0.0.1 e a API de sempre segue em outra porta', async () => {
  assert.equal(s.pub.address().address, '127.0.0.1');
  assert.notEqual(s.pub.address().port, s.api.address().port);
  assert.ok(s.logs.some((l) => l.includes('Acesso público LIGADO')));
  assert.equal(AP.estadoDoAcessoPublico().escutando, true);
});

// ── 3. sem chave guardada, sem cabeçalho, chave errada ──
await test('sem chave guardada: 503 acesso-publico-sem-chave', async () => {
  const r = await s.bruto('GET', '/v1/desktop/eco', { chave: 'qualquer', ip: '192.0.2.50' });
  assert.equal(r.status, 503);
  assert.equal(r.json.error.code, 'acesso-publico-sem-chave');
});

const { chave: CHAVE } = s.chave.gerar();
await test('a chave é guardada só como hash (arquivo restrito, formato do contrato)', () => {
  const arq = fs.readdirSync(tmp).find((f) => f.startsWith('chave-') && f.endsWith('.json'));
  const texto = fs.readFileSync(path.join(tmp, arq), 'utf8');
  const j = JSON.parse(texto);
  assert.deepEqual(Object.keys(j).sort(), ['criadaEm', 'hash', 'impressao', 'redes', 'sal']);
  assert.equal(j.hash, sha(CHAVE));
  assert.equal(j.impressao, sha(CHAVE).slice(0, 8), 'a impressão digital (8 primeiros hex do sha256), nunca o começo da chave');
  assert.ok(!('prefixo' in j));
  assert.ok(!texto.includes(CHAVE.slice(0, 6)), 'nem o começo da chave');
  assert.ok(!texto.includes(CHAVE), 'a chave em texto nunca vai para o arquivo');
  assert.match(CHAVE, /^[A-Za-z0-9_-]{43}$/);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(tmp, arq)).mode & 0o777, 0o600);
});

await test('sem cabeçalho ou com chave errada: 401 chave-app-invalida (tudo antes da rota)', async () => {
  const a = await s.bruto('GET', '/v1/desktop/eco', { ip: '192.0.2.10' });
  assert.equal(a.status, 401); assert.equal(a.json.error.code, 'chave-app-invalida');
  const b = await s.bruto('GET', '/v1/desktop/eco', { chave: 'errada', ip: '192.0.2.10' });
  assert.equal(b.status, 401);
  const c = await s.bruto('GET', '/v1/desktop/eco', { chave: CHAVE.slice(0, -1), ip: '192.0.2.10' });
  assert.equal(c.status, 401, 'prefixo da chave não vale');
  const d = await s.bruto('GET', '/v1/desktop/eco', { chave: 'x'.repeat(5000), ip: '192.0.2.10' });
  assert.equal(d.status, 401);
  assert.equal(AP.criarChaveDoAcessoPublico({ arquivo: path.join(tmp, 'nao-existe.json') }).conferir(CHAVE), 'sem-chave');
});

// ── 4. freio por IP ──
await test('10 erros dão 429 por 1 h ao IP (mesmo com a chave certa); outro IP não é afetado; o bloqueio acaba depois de 1 h', async () => {
  const ruim = '192.0.2.77';
  for (let i = 0; i < 9; i += 1) assert.equal((await s.bruto('GET', '/v1/desktop/eco', { chave: `errada-${i}`, ip: ruim })).status, 401);
  assert.equal((await s.bruto('GET', '/v1/desktop/eco', { chave: 'errada-9', ip: ruim })).status, 401, 'o 10º erro ainda responde 401');
  const bloq = await s.bruto('GET', '/v1/desktop/eco', { chave: CHAVE, ip: ruim });
  assert.equal(bloq.status, 429, 'bloqueado: nem olha a chave');
  assert.equal(bloq.cab['retry-after'], '3600');
  assert.ok(passou(await s.bruto('GET', '/v1/desktop/eco', { chave: CHAVE, ip: IP_B })), 'outro IP segue');
  T += 59 * MIN;
  assert.equal((await s.bruto('GET', '/v1/desktop/eco', { chave: CHAVE, ip: ruim })).status, 429);
  T += 2 * MIN;
  assert.ok(passou(await s.bruto('GET', '/v1/desktop/eco', { chave: CHAVE, ip: ruim })), 'passada 1 h, volta');
});

await test('o IP é o ÚNICO valor de X-Forwarded-For (o tailscaled substitui); sem o cabeçalho, inválido ou com vários valores, o balde é "sem-ip"', async () => {
  const alvo = '192.0.2.88';
  for (let i = 0; i < 10; i += 1) await s.bruto('GET', '/v1/desktop/eco', { chave: 'ruim', ip: alvo });
  assert.equal((await s.bruto('GET', '/v1/desktop/eco', { chave: CHAVE, ip: alvo })).status, 429);
  assert.ok(passou(await s.bruto('GET', '/v1/desktop/eco', { chave: CHAVE, ip: '192.0.2.89' })), 'outro IP');
  assert.equal(AP.ipDoPedido({ headers: {} }), 'sem-ip');
  assert.equal(AP.ipDoPedido({ headers: { 'x-forwarded-for': '1.1.1.1, 2.2.2.2' } }), 'sem-ip', 'vários valores nunca vêm do tailscaled');
  assert.equal(AP.ipDoPedido({ headers: { 'x-forwarded-for': 'não é ip' } }), 'sem-ip');
  assert.equal(AP.ipDoPedido({ headers: { 'x-forwarded-for': '2001:DB8::1' } }), '2001:db8::1');
  assert.equal(AP.redeDoIp('189.40.12.9'), '189.40');
  assert.equal(AP.redeDoIp('::ffff:189.40.12.9'), '189.40');
  assert.equal(AP.redeDoIp('2001:db8:aaaa:1::7'), '2001:0db8');
  assert.equal(AP.redeMascarada('189.40.12.9'), '189.40.x.x');
  assert.equal(AP.redeMascarada('2001:db8:aaaa:1::7'), '2001:db8:x');
});

await test('teto geral: acima de 300 pedidos por minuto, 429 (e a janela passa)', async () => {
  const t = await abrir({ teto: 5, nome: 'teto' });
  t.chave.gerar();
  const codigos = [];
  for (let i = 0; i < 7; i += 1) codigos.push((await t.bruto('GET', '/v1/desktop/eco', { chave: 'x', ip: `192.0.2.${100 + i}` })).status);
  assert.deepEqual(codigos, [401, 401, 401, 401, 401, 429, 429]);
  assert.equal(AP.TETO_POR_MINUTO, 300);
  T += 61_000;
  assert.equal((await t.bruto('GET', '/v1/desktop/eco', { chave: 'x', ip: '192.0.2.120' })).status, 401);
  await t.fechar();
});

// ── 5. só /v1/desktop/ ──
await test('fora de /v1/desktop/: 404 rota-inexistente, sem detalhe (mesmo com a chave certa)', async () => {
  for (const caminho of ['/v1/admin/overview', '/v1/health', '/', '/v1/desktop', '/v1/desktopx/eco', '/v1/desktop/../admin/overview', '/v1/desktop/%2e%2e/admin', '/v1/desktop//eco', '/v1/desktop/..%2fadmin', 'http://x/v1/health', '/v1/desktop/autorizar', '/v1/desktop/autorizacao/abc', '/v1/desktop/aparelhos', '/v1/desktop/aparelhos/abc']) {
    const r = await s.bruto(caminho === '/v1/desktop/autorizar' ? 'POST' : 'GET', caminho, { chave: CHAVE, ip: '192.0.2.31', corpo: caminho === '/v1/desktop/autorizar' ? {} : undefined });
    assert.equal(r.status, 404, caminho);
    assert.deepEqual(r.json, { error: { code: 'rota-inexistente' } }, caminho);
  }
  // sem a chave também é 404 (o caminho vem antes da chave e não conta como erro de chave)
  assert.equal((await s.bruto('GET', '/v1/health', { ip: '192.0.2.32' })).status, 404);
  for (let i = 0; i < 12; i += 1) await s.bruto('GET', '/v1/health', { ip: '192.0.2.33' });
  assert.ok(passou(await s.bruto('GET', '/v1/desktop/eco', { chave: CHAVE, ip: '192.0.2.33' })), 'caminho fora não conta no freio da chave');
});

// ── 6. com a chave certa ──
let par;
await test('com a chave certa: o pareamento passa, o texto da DM diz "(pela internet, fora do Tailscale)" e a auditoria leva via publico', async () => {
  const pub = publicoComChave(s, CHAVE, IP_A);
  par = await s.parear(async (m, c, corpo) => pub(m, c, corpo));
  assert.equal(s.dms.length, 1);
  assert.ok(s.dms[0].includes('(pela internet, fora do Tailscale)'), s.dms[0]);
  assert.ok(s.dms[0].includes('Origem: 203.0.x.x'), 'pela internet a DM leva só a rede mascarada');
  assert.ok(!s.dms[0].includes(IP_A), 'nunca o IP inteiro');
  const pedido = linhasDaAuditoria().filter((l) => l.event === 'desktop.parear.pedido' && l.resultado === 'ok');
  assert.equal(pedido.at(-1).via, 'publico');
});
await test('o mesmo pareamento pela porta de sempre NÃO leva o texto da internet nem via', async () => {
  const privado = async (m, c, corpo) => { const r = await fetch(`${s.baseApi}${c}`, { method: m, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }); return { status: r.status, json: await r.json() }; };
  const antes = s.dms.length;
  await s.parear(privado, 'Notebook');
  assert.equal(s.dms.length, antes + 1);
  assert.ok(!s.dms.at(-1).includes('pela internet'), s.dms.at(-1));
  assert.equal(linhasDaAuditoria().filter((l) => l.event === 'desktop.parear.pedido' && l.resultado === 'ok').at(-1).via, undefined);
});

let acesso;
await test('o aparelho recebe o token pelo público e a rota com token de aparelho funciona; sem token = 401 do despacho', async () => {
  const g = await s.bruto('GET', `/v1/desktop/parear/${par.pedidoId}`, { chave: CHAVE, ip: IP_A, cab: { 'X-Yui-Segredo': par.segredo } });
  assert.equal(g.status, 200);
  acesso = g.json.acesso;
  assert.match(acesso, /^ydk_a_/);
  const sem = await s.bruto('GET', '/v1/desktop/eco', { chave: CHAVE, ip: IP_A });
  assert.equal(sem.status, 401);
  assert.equal(sem.json.error.code, 'aparelho-nao-autorizado');
  const ok = await s.bruto('GET', '/v1/desktop/eco', { chave: CHAVE, ip: IP_A, cab: { Authorization: `Bearer ${acesso}` } });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.json, { ok: true });
});

await test('o despacho vê o pedido como PÚBLICO e REMOTO (nunca local), com via publico; o cabeçalho da chave não chega', async () => {
  const v = s.vistos.at(-1);
  assert.equal(v.publico, true);
  assert.equal(v.local, false, 'a conexão vem de 127.0.0.1, mas o pedido público nunca é local');
  assert.equal(v.via, 'publico');
  assert.equal(v.canal, 'desktop:owner');
  assert.equal(v.cabecalho, undefined, 'req.headers sem a chave');
  assert.ok(!v.bruto.includes('x-yui-chave-app'), 'req.rawHeaders sem a chave');
  // a mesma rota pela porta de sempre: local, sem via (o despacho é o mesmo, a marca é que muda)
  const r = await fetch(`${s.baseApi}/v1/desktop/eco`, { headers: { Authorization: `Bearer ${acesso}`, 'X-Yui-Chave-App': 'forjada' } });
  assert.equal(r.status, 200);
  const l = s.vistos.at(-1);
  assert.equal(l.publico, false);
  assert.equal(l.local, true);
  assert.equal(l.via, null);
  assert.equal(l.cabecalho, 'forjada', 'na porta de sempre o cabeçalho nem é lido (e nunca vira "público")');
});

await test('quem escreve "x-forwarded-for" ou "via" na porta de sempre não ganha a marca de público; no público sem X-Forwarded-For o pedido também é remoto', async () => {
  await fetch(`${s.baseApi}/v1/desktop/eco`, { headers: { Authorization: `Bearer ${acesso}`, 'X-Yui-Via': 'publico', Via: 'publico' } });
  assert.equal(s.vistos.at(-1).via, null);
  const semFwd = await s.bruto('GET', '/v1/desktop/eco', { chave: CHAVE, ip: null, cab: { Authorization: `Bearer ${acesso}` } });
  assert.equal(semFwd.status, 200);
  assert.equal(s.vistos.at(-1).local, false);
  assert.equal(s.vistos.at(-1).via, 'publico');
});

await test('o token do guarda e as rotas do dono (autorizar, aparelhos) não existem pela porta pública, nem com a chave', async () => {
  const r = await s.bruto('GET', '/v1/desktop/aparelhos', { chave: CHAVE, ip: IP_A, cab: { Authorization: 'Bearer token-do-dono-0123456789' } });
  assert.equal(r.status, 404);
  assert.equal(AP.ehPedidoPublico({}), false, 'um pedido qualquer não está marcado');
});

// ── 7. auditoria e vazamento ──
await test('auditoria acesso.publico: só resultado e hash do IP; recusas no máximo 1 linha por IP por minuto; ok não é auditado', async () => {
  const linhas = linhasDaAuditoria().filter((l) => l.event === 'acesso.publico');
  assert.ok(linhas.length > 0);
  const resultados = new Set(linhas.map((l) => l.resultado));
  for (const r of ['chave-invalida', 'sem-chave', 'bloqueado', 'caminho-fora', 'limite']) assert.ok(resultados.has(r), `faltou ${r}: ${[...resultados]}`);
  assert.ok(!resultados.has('ok'));
  for (const l of linhas) {
    assert.deepEqual(Object.keys(l).filter((k) => !['seq', 'prev_hash', 'ts', 'event', 'userId', 'role', 'platform', 'channelKind', 'hash', 'hmac'].includes(k)).sort(), ['ip', 'resultado']);
    assert.match(l.ip, /^[0-9a-f]{10}$/);
  }
  const ips = new Set(linhas.map((l) => l.ip));
  assert.ok(!linhas.some((l) => JSON.stringify(l).includes(IP_A)), 'nunca o IP em claro');
  assert.ok(ips.size > 1);
  // 1 por IP por minuto: 20 recusas do mesmo IP no mesmo minuto = 1 linha
  const antes = linhasDaAuditoria().filter((l) => l.event === 'acesso.publico').length;
  for (let i = 0; i < 20; i += 1) await s.bruto('GET', '/v1/health', { ip: '192.0.2.200' });
  assert.equal(linhasDaAuditoria().filter((l) => l.event === 'acesso.publico').length, antes + 1);
  T += 61_000;
  await s.bruto('GET', '/v1/health', { ip: '192.0.2.200' });
  assert.equal(linhasDaAuditoria().filter((l) => l.event === 'acesso.publico').length, antes + 2, 'um minuto depois, outra linha');
});

await test('a chave em texto (e as tentativas erradas) nunca vão para log, auditoria nem arquivo', async () => {
  const tudoDaAuditoria = fs.existsSync(process.env.YUI_AUDIT_FILE) ? fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8') : '';
  assert.ok(!tudoDaAuditoria.includes(CHAVE));
  assert.ok(!tudoDaAuditoria.includes('errada-3'));
  assert.ok(!saida.includes(CHAVE));
  assert.ok(!s.logs.join('\n').includes(CHAVE));
  for (const f of fs.readdirSync(tmp)) if (f.endsWith('.json') && fs.statSync(path.join(tmp, f)).isFile()) assert.ok(!fs.readFileSync(path.join(tmp, f), 'utf8').includes(CHAVE), f);
});

// ── 8. DM do dono ──
await test('DM do dono: gera (a chave aparece uma vez, com o aviso), com confirmação para trocar; a nova invalida a antiga', async () => {
  const chave = AP.criarChaveDoAcessoPublico({ arquivo: path.join(tmp, 'chave-dm.json'), agora: () => T });
  let t = T;
  const dm = criarRespostaAcessoPublico({ chave, env: { YUI_ACESSO_PUBLICO: 'ativo' }, agora: () => t });
  const dono = (texto) => dm.responder({ texto, canal: 'discord_dm', ehDono: true });
  const g = dono('Gera a chave do acesso público');
  assert.equal(g.handled, true);
  const k1 = /`([A-Za-z0-9_-]{43})`/.exec(g.text)?.[1];
  assert.ok(k1, g.text);
  assert.ok(g.text.includes(AVISO_DA_CHAVE));
  // a mensagem com a chave leva a marca de segredo na 1ª linha: o contexto montado do histórico do Discord pula ela (nunca vai a provedor de IA)
  const { ehMensagemSecreta } = await import('../src/core/marcasDoHistorico.js');
  assert.equal(ehMensagemSecreta(g.text), true);
  const fonteDoEvento = fs.readFileSync(new URL('../src/events/messageCreate.js', import.meta.url), 'utf8');
  assert.equal((fonteDoEvento.match(/ehMensagemSecreta\(msg\.content\)/g) ?? []).length, 2, 'os dois lugares que montam o contexto do Discord pulam a mensagem secreta');
  assert.equal(chave.conferir(k1), 'ok');
  for (const variacao of ['cria a chave do acesso público', 'me gera uma nova chave do acesso público', 'nova chave do acesso publico']) assert.equal(dono(variacao).handled, true, variacao);
  // a partir daqui já existe: pede confirmação e NÃO troca
  const k2de = chave.info();
  const pergunta = dono('gera a chave do acesso público');
  assert.equal(pergunta.handled, true);
  assert.ok(pergunta.text.includes('sim, trocar'));
  assert.ok(!/[A-Za-z0-9_-]{43}/.test(pergunta.text));
  assert.deepEqual(chave.info(), k2de, 'sem confirmação a chave não muda');
  const trocou = dono('sim, trocar');
  assert.equal(trocou.handled, true);
  const k2 = /`([A-Za-z0-9_-]{43})`/.exec(trocou.text)?.[1];
  assert.ok(k2 && k2 !== k1);
  assert.equal(chave.conferir(k1), 'invalida', 'a antiga deixa de valer');
  assert.equal(chave.conferir(k2), 'ok');
  assert.equal(dono('sim, trocar').handled, false, 'a confirmação vale uma vez');
  // a confirmação vence em 2 minutos
  dono('gera a chave do acesso público');
  t += 3 * MIN;
  assert.equal(dono('sim, trocar').handled, false);
  assert.equal(chave.conferir(k2), 'ok');
  // status (nunca mostra a chave)
  const st = dono('status do acesso público');
  assert.equal(st.handled, true);
  assert.ok(st.text.includes(`impressão ${sha(k2).slice(0, 8)}`) && st.text.includes('Recusas na última hora:') && st.text.includes('Porta'), st.text);
  assert.ok(!st.text.includes(k2.slice(0, 6)), 'o começo da chave nunca aparece');
  assert.ok(!st.text.includes(k2));
  // revoga
  const rv = dono('revoga a chave do acesso público');
  assert.equal(rv.handled, true);
  assert.equal(chave.existe(), false);
  assert.equal(chave.conferir(k2), 'sem-chave');
  assert.equal(dono('revoga a chave do acesso público').text, 'Não há chave do acesso público guardada.');
  assert.ok(dono('status do acesso público').text.includes('nenhuma guardada'));
});

await test('DM do dono: outra pessoa, fora da DM e outras frases não são reconhecidas', async () => {
  const chave = AP.criarChaveDoAcessoPublico({ arquivo: path.join(tmp, 'chave-dm2.json'), agora: () => T });
  const dm = criarRespostaAcessoPublico({ chave, env: {}, agora: () => T });
  for (const frase of ['gera a chave do acesso público', 'revoga a chave do acesso público', 'status do acesso público', 'sim, trocar']) {
    assert.equal(dm.responder({ texto: frase, canal: 'discord_dm', ehDono: false }).handled, false, `outra pessoa: ${frase}`);
    for (const canal of ['app', 'discord_canal', 'api', undefined]) assert.equal(dm.responder({ texto: frase, canal, ehDono: true }).handled, false, `fora da DM (${canal}): ${frase}`);
  }
  for (const frase of ['bom dia', 'gera uma chave', 'o acesso público está ligado?', 'revoga o aparelho celular', 'meus aparelhos do desktop', 'chave do acesso público']) assert.equal(dm.responder({ texto: frase, canal: 'discord_dm', ehDono: true }).handled, false, frase);
  assert.equal(chave.existe(), false, 'nada foi gerado');
  assert.equal(dm.responder({ texto: 'status do acesso público', canal: 'discord_dm', ehDono: true }).text.includes('desligado'), true);
});

await test('a DM encaixa no gancho das respostas do dono (o mesmo dos aparelhos do desktop)', async () => {
  const { criarAprovacoesDoDesktop } = await import('../src/core/orquestracao/desktopAprovacao.js');
  const am = createApprovalManager({ now: () => T, auditFn: () => {}, persistFile: null });
  const ap = criarAprovacoesDoDesktop({ aprovacoes: () => am, agora: () => T });
  const chave = AP.criarChaveDoAcessoPublico({ arquivo: path.join(tmp, 'chave-dm3.json'), agora: () => T });
  ap.registrarResposta(criarRespostaAcessoPublico({ chave, env: {}, agora: () => T }).responder);
  const r = ap.responder({ texto: 'gera a chave do acesso público', canal: 'discord_dm', ehDono: true });
  assert.equal(r.handled, true);
  assert.equal(chave.existe(), true);
  assert.equal(ap.responder({ texto: 'gera a chave do acesso público', canal: 'discord_dm', ehDono: false }).handled, false);
});

await test('com a chave trocada pela DM, a antiga para de valer na porta e a nova vale; revogada, tudo é 503', async () => {
  const dm = criarRespostaAcessoPublico({ chave: s.chave, env: { YUI_ACESSO_PUBLICO: 'ativo' }, agora: () => T });
  const dono = (texto) => dm.responder({ texto, canal: 'discord_dm', ehDono: true });
  dono('gera a chave do acesso público');
  const nova = /`([A-Za-z0-9_-]{43})`/.exec(dono('sim, trocar').text)?.[1];
  assert.ok(nova);
  const ip = '192.0.2.150';
  assert.equal((await s.bruto('GET', '/v1/desktop/eco', { chave: CHAVE, ip, cab: { Authorization: `Bearer ${acesso}` } })).status, 401, 'a chave antiga não vale mais');
  assert.equal((await s.bruto('GET', '/v1/desktop/eco', { chave: nova, ip: '192.0.2.151', cab: { Authorization: `Bearer ${acesso}` } })).status, 200);
  dono('revoga a chave do acesso público');
  const r = await s.bruto('GET', '/v1/desktop/eco', { chave: nova, ip: '192.0.2.152' });
  assert.equal(r.status, 503);
  assert.ok(!saida.includes(nova), 'a chave nova também nunca vai para o terminal');
});

// ── 9. desligamento ──
await test('o desligamento da API fecha a porta pública junto', async () => {
  const porta = s.portaPub;
  assert.equal(s.pub.listening, true);
  s.api.closeAllConnections?.();
  await new Promise((r) => s.api.close(r));
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(s.pub.listening, false);
  assert.equal(AP.estadoDoAcessoPublico().escutando, false);
  await assert.rejects(() => new Promise((resolve, reject) => { const c = http.get({ host: '127.0.0.1', port: porta, path: '/v1/desktop/eco' }, resolve); c.on('error', reject); }), /ECONNREFUSED/);
});

await test('startApi liga a porta pública só com YUI_ACESSO_PUBLICO=ativo e a fecha com o servidor', async () => {
  const { startApi } = await import('../src/core/api/server.js');
  const base = { YUI_API_ENABLED: 'true', YUI_API_TOKENS: 'token-do-dono-0123456789=111', YUI_API_PORT: '0' };
  const guardado = Object.fromEntries(Object.keys({ ...base, YUI_ACESSO_PUBLICO: 1, YUI_ACESSO_PUBLICO_PORTA: 1 }).map((k) => [k, process.env[k]]));
  const identidade = { aviso: null, ativa: false, responder: () => ({ status: 404, body: {} }) };
  const stub = { admin: {}, identidade, approvalChannel: false };
  try {
    Object.assign(process.env, base);
    const desligado = startApi(null, stub);
    assert.ok(desligado);
    assert.equal(desligado.acessoPublico, null);
    await new Promise((r) => desligado.close(r));
    Object.assign(process.env, { YUI_ACESSO_PUBLICO: 'ativo', YUI_ACESSO_PUBLICO_PORTA: '0' });
    const ligado = startApi(null, stub);
    assert.ok(ligado.acessoPublico);
    if (!ligado.acessoPublico.listening) await new Promise((r) => ligado.acessoPublico.once('listening', r));
    assert.equal(ligado.acessoPublico.address().address, '127.0.0.1');
    ligado.closeAllConnections?.();
    await new Promise((r) => ligado.close(r));
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(ligado.acessoPublico.listening, false);
  } finally {
    for (const [k, v] of Object.entries(guardado)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

console.log(`\n${passed} testes passaram.`);
