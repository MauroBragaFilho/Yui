// A porta da Yui na rede de casa (src/core/api/redeDeCasa.js e o gancho do server.js): o Yui Desktop fala por ela antes do Tailscale.
// HTTPS de verdade, só em 127.0.0.1 e porta livre, com um certificado gerado na hora. Nada de Tailscale (o comando é um dublê), Discord nem rede externa.
// Execução: npm run test:rededecasa
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { certificadoDeTeste } from './helpers/certificadoDeTeste.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-rede-casa-'));
Object.assign(process.env, { DATABASE_DIR: tmp, YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: '111111111111111111', LOG_LEVEL: 'error', YUI_MEMORY_ENABLED: 'false' });
for (const k of ['YUI_REDE_DE_CASA', 'YUI_REDE_DE_CASA_PORTA', 'YUI_REDE_DE_CASA_NOME', 'YUI_DESKTOP']) delete process.env[k];
process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); } catch { /* inofensivo */ } });

const R = await import('../src/core/api/redeDeCasa.js');
const { pedidoEhLocal, startApi } = await import('../src/core/api/server.js');

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`  ok   ${name}`); };

const NOME = 'pc.exemplo.ts.net';
const A = certificadoDeTeste(NOME);
const B = certificadoDeTeste(NOME);
const LIGADA = { YUI_REDE_DE_CASA: 'ativo', YUI_DESKTOP: 'ativo' };
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

/** O `tailscale` falso: guarda o que pediram; `cert` devolve o certificado da vez. */
function tailscaleFalso({ atual = A, dns = `${NOME}.` } = {}) {
  const t = { pedidos: [], atual, dns };
  t.executar = async (args) => {
    t.pedidos.push(args);
    if (args[0] === 'status') return JSON.stringify({ Self: { DNSName: t.dns } });
    if (t.erro) throw new Error(t.erro);
    return `${t.atual.cert}${t.atual.key}`;
  };
  return t;
}
function loggerFalso() { const linhas = []; return { linhas, info: (l) => linhas.push(l), warn: (l) => linhas.push(l), error: (l) => linhas.push(l) }; }
/** A API falsa: responde o que recebeu. */
async function apiFalsa() {
  const vistos = [];
  const api = http.createServer((req, res) => {
    const partes = [];
    req.on('data', (c) => partes.push(c));
    req.on('end', () => { vistos.push({ metodo: req.method, url: req.url, corpo: Buffer.concat(partes).toString() }); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ url: req.url })); });
  });
  await new Promise((r) => api.listen(0, '127.0.0.1', r));
  return { api, vistos, fechar: () => new Promise((r) => { api.close(r); api.closeAllConnections(); }) };
}
/** Um pedido HTTPS ao IP local, conferindo o certificado pelo NOME (como o app faz). */
function pedir(porta, caminho, { metodo = 'GET', corpo = null, ca = A.cert, nome = NOME } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request({ host: '127.0.0.1', port: porta, path: caminho, method: metodo, servername: nome, ca, agent: false, headers: { Host: `${nome}:${porta}` } }, (res) => {
      const partes = []; res.on('data', (c) => partes.push(c)); res.on('end', () => resolve({ status: res.statusCode, corpo: Buffer.concat(partes).toString() }));
    });
    req.on('error', reject);
    req.end(corpo);
  });
}
async function subir(opcoes = {}) {
  const a = await apiFalsa(); const t = opcoes.tailscale ?? tailscaleFalso(); const logger = loggerFalso(); const agenda = [];
  const rede = R.iniciarRedeDeCasa({ apiServer: a.api, env: opcoes.env ?? LIGADA, logger, executar: t.executar, enderecoPermitido: opcoes.enderecoPermitido ?? (() => true), host: '127.0.0.1', porta: opcoes.porta ?? 0,
    agendar: (fn, ms) => { agenda.push({ fn, ms }); return () => {}; } });
  if (rede) await rede.pronto;
  return { ...a, rede, tailscale: t, logger, agenda, porta: rede?.servidor()?.address()?.port ?? null, fechar: async () => { rede?.fechar(); await a.fechar(); } };
}

console.log('A chave');

await test('desligada por padrão, e só com o Yui Desktop ligado: sem porta e sem chamar o Tailscale', async () => {
  for (const env of [{}, { YUI_REDE_DE_CASA: 'ativo' }, { YUI_REDE_DE_CASA: 'off', YUI_DESKTOP: 'ativo' }, { YUI_REDE_DE_CASA: 'sim', YUI_DESKTOP: 'ativo' }]) {
    const s = await subir({ env });
    assert.equal(s.rede, null); assert.equal(s.tailscale.pedidos.length, 0);
    await s.fechar();
  }
  assert.equal(R.redeDeCasaLigada({ YUI_REDE_DE_CASA: ' Ativo ', YUI_DESKTOP: 'ativo' }), true);
});
await test('a porta: 3943, ou a da chave se for válida', () => {
  assert.equal(R.portaDaRedeDeCasa({}), 3943);
  assert.equal(R.portaDaRedeDeCasa({ YUI_REDE_DE_CASA_PORTA: '4000' }), 4000);
  for (const v of ['80', '70000', 'abc', '-1', '3943.5']) assert.equal(R.portaDaRedeDeCasa({ YUI_REDE_DE_CASA_PORTA: v }), 3943, v);
});
await test('a API só sobe com a chave dela: sem YUI_API_ENABLED, nada disto existe', () => { delete process.env.YUI_API_ENABLED; assert.equal(startApi(null), null); });

console.log('Quem entra e o que atende');

await test('só endereços da rede de casa: nem loopback, nem Tailscale, nem Radmin, nem internet', () => {
  for (const ip of ['192.168.1.9', '10.0.0.4', '172.16.0.1', '172.31.255.254', '::ffff:192.168.1.9']) assert.equal(R.ehIpDeCasa(ip), true, ip);
  for (const ip of ['127.0.0.1', '::1', '100.64.0.9', '26.1.2.3', '172.15.0.1', '172.32.0.1', '8.8.8.8', '169.254.1.1', 'fe80::1', 'fdfd::1', '192.168.1', '', null, undefined, 'x']) assert.equal(R.ehIpDeCasa(ip), false, String(ip));
});
await test('um pedido da rede de casa nunca é "local"', () => {
  assert.equal(pedidoEhLocal({ socket: { remoteAddress: '192.168.1.9' }, headers: {} }), false);
  assert.equal(pedidoEhLocal({ socket: { remoteAddress: '::ffff:192.168.1.9' }, headers: {} }), false);
});
await test('só /v1/desktop/*, lido com a mesma URL da API (.. e barras não enganam)', () => {
  for (const u of ['/v1/desktop/resumo', '/v1/desktop/autorizar', '/v1/desktop/painel/admin/canal?x=1']) assert.equal(R.caminhoDoDesktop(u), true, u);
  for (const u of ['/', '/v1/health', '/v1/chat', '/v1/desktop', '/v1/desktop/../admin/status', '/v1/desktop/%2e%2e/health', '//v1/desktop/x', '', null]) assert.equal(R.caminhoDoDesktop(u), false, String(u));
});
await test('o pedido chega ao mesmo despacho da API, com corpo; o resto é 404 sem passar por ela', async () => {
  const s = await subir();
  const r = await pedir(s.porta, '/v1/desktop/chat/completions', { metodo: 'POST', corpo: '{"oi":1}' });
  assert.equal(r.status, 200); assert.deepEqual(s.vistos, [{ metodo: 'POST', url: '/v1/desktop/chat/completions', corpo: '{"oi":1}' }]);
  for (const u of ['/', '/v1/health', '/v1/admin/status', '/v1/desktop/../admin/status']) {
    const n = await pedir(s.porta, u);
    assert.equal(n.status, 404, u); assert.equal(JSON.parse(n.corpo).error.code, 'rota-inexistente');
  }
  assert.equal(s.vistos.length, 1);
  await s.fechar();
});
await test('quem não é da casa cai antes do TLS e a API não vê nada (o padrão recusa até o loopback)', async () => {
  const s = await subir({ enderecoPermitido: R.ehIpDeCasa });
  await assert.rejects(pedir(s.porta, '/v1/desktop/resumo'));
  assert.equal(s.vistos.length, 0);
  await s.fechar();
});
await test('HTTP sem TLS não passa', async () => {
  const s = await subir();
  const resposta = await new Promise((resolve) => {
    const c = net.connect(s.porta, '127.0.0.1', () => c.write('GET /v1/desktop/resumo HTTP/1.1\r\nHost: x\r\n\r\n'));
    let txt = ''; c.on('data', (d) => { txt += d.toString('latin1'); }); c.on('close', () => resolve(txt)); c.on('error', () => resolve(txt));
  });
  assert.ok(!resposta.includes('200 OK')); assert.equal(s.vistos.length, 0);
  await s.fechar();
});

console.log('O certificado');

await test('vem do Tailscale pela saída do comando (nada em disco), com o nome deste PC; o app confere o nome', async () => {
  const s = await subir();
  assert.deepEqual(s.tailscale.pedidos, [['status', '--json', '--peers=false'], ['cert', '--min-validity', '336h', '--cert-file', '-', '--key-file', '-', NOME]]);
  await assert.rejects(pedir(s.porta, '/v1/desktop/resumo', { nome: 'outro.exemplo.ts.net' }), /altnames|does not match|ERR_TLS/i);
  await assert.rejects(pedir(s.porta, '/v1/desktop/resumo', { ca: B.cert }), /certificate|signature/i);
  assert.ok(!s.logger.linhas.join('\n').includes('PRIVATE'), 'a chave nunca vai para o log');
  assert.match(s.logger.linhas.join('\n'), /Rede de casa LIGADA em https:\/\/pc\.exemplo\.ts\.net/);
  await s.fechar();
});
await test('o nome da chave vale na frente; nome que não é do Tailscale não serve', async () => {
  const t = tailscaleFalso();
  assert.equal(await R.nomeDoPc({ env: { YUI_REDE_DE_CASA_NOME: NOME }, executar: t.executar }), NOME); assert.equal(t.pedidos.length, 0);
  for (const n of ['yui.com', 'x.ts.net; calc', '--cert-file', '../x.ts.net']) assert.equal(await R.nomeDoPc({ env: { YUI_REDE_DE_CASA_NOME: n }, executar: t.executar }), null, n);
  assert.equal(await R.nomeDoPc({ env: {}, executar: async () => 'isto não é JSON' }), null);
});
await test('certificado de outro nome, chave de outro certificado ou resposta vazia: não serve', () => {
  assert.throws(() => R.lerCertificado('', NOME), /resposta-sem-certificado/);
  assert.throws(() => R.lerCertificado(A.cert, NOME), /resposta-sem-certificado/);
  assert.throws(() => R.lerCertificado(A.cert + A.key, 'outro.exemplo.ts.net'), /certificado-de-outro-nome/);
  assert.throws(() => R.lerCertificado(A.cert + B.key, NOME), /chave-de-outro-certificado/);
  assert.ok(R.lerCertificado(A.cert + A.key, NOME).ate > Date.now());
});
await test('sem certificado a porta não sobe, a API segue, o log avisa uma vez e ela tenta de novo em 10 min', async () => {
  const t = tailscaleFalso(); t.erro = 'saiu com 1';
  const s = await subir({ tailscale: t });
  assert.equal(s.rede.servidor(), null); assert.equal(s.agenda.at(-1).ms, R.TENTAR_DE_NOVO_MS);
  await s.rede.conferir();
  assert.equal(s.logger.linhas.length, 1); assert.match(s.logger.linhas[0], /sem o certificado do Tailscale \(saiu com 1\)/);
  t.erro = null;
  await s.rede.conferir();
  assert.ok(s.rede.servidor()); assert.equal(s.agenda.at(-1).ms, R.RENOVAR_A_CADA_MS);
  await s.fechar();
});
await test('certificado renovado entra sem derrubar a porta; falha na renovação mantém o atual', async () => {
  const s = await subir();
  s.tailscale.atual = B;
  await s.rede.conferir();
  assert.equal((await pedir(s.porta, '/v1/desktop/resumo', { ca: B.cert })).status, 200);
  s.tailscale.erro = 'tempo-esgotado';
  await s.rede.conferir();
  assert.equal((await pedir(s.porta, '/v1/desktop/resumo', { ca: B.cert })).status, 200);
  await s.fechar();
});

console.log('Vida');

await test('porta ocupada: avisa e não derruba nada', async () => {
  const ocupada = net.createServer(); await new Promise((r) => ocupada.listen(0, '127.0.0.1', r));
  const s = await subir({ porta: ocupada.address().port });
  assert.equal(s.rede.servidor(), null); assert.match(s.logger.linhas.join('\n'), /não subiu: EADDRINUSE/);
  await s.fechar(); await new Promise((r) => ocupada.close(r));
});
await test('fecha junto com a API', async () => {
  const s = await subir();
  await s.fechar(); await espera(20);
  await assert.rejects(pedir(s.porta, '/v1/desktop/resumo'));
  assert.equal(s.rede.servidor(), null);
});

console.log(`\n${passed} testes OK.`);
