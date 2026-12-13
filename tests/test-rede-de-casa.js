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
for (const k of ['YUI_REDE_DE_CASA', 'YUI_REDE_DE_CASA_PORTA', 'YUI_REDE_DE_CASA_NOME', 'YUI_REDE_DE_CASA_CERT_DIR', 'YUI_DESKTOP']) delete process.env[k];
process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); } catch { /* inofensivo */ } });

const R = await import('../src/core/api/redeDeCasa.js');
const { pedidoEhLocal, startApi } = await import('../src/core/api/server.js');

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`  ok   ${name}`); };

const NOME = 'pc.exemplo.ts.net';
const A = certificadoDeTeste(NOME);
const B = certificadoDeTeste(NOME);
// os testes nunca olham a pasta de verdade (C:\ProgramData\YuiRedeDeCasa): a chave de pasta aponta para uma pasta vazia daqui
const SEM_ARQUIVOS = path.join(tmp, 'sem-certificado'); fs.mkdirSync(SEM_ARQUIVOS);
const LIGADA = { YUI_REDE_DE_CASA: 'ativo', YUI_DESKTOP: 'ativo', YUI_REDE_DE_CASA_CERT_DIR: SEM_ARQUIVOS };
/** Uma pasta de certificado nova, com os arquivos de `par` (ou sem eles). */
function pastaCom(par) {
  const d = fs.mkdtempSync(path.join(tmp, 'cert-'));
  if (par) { fs.writeFileSync(path.join(d, 'cert.pem'), par.cert); fs.writeFileSync(path.join(d, 'key.pem'), par.key); }
  return d;
}
const portaLivre = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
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
  const a = await apiFalsa(); const t = opcoes.tailscale ?? tailscaleFalso(); const logger = loggerFalso(); const agenda = []; const vigia = [];
  const rede = R.iniciarRedeDeCasa({ apiServer: a.api, env: opcoes.env ?? LIGADA, logger, executar: t.executar, enderecoPermitido: opcoes.enderecoPermitido ?? (() => true), host: '127.0.0.1', porta: opcoes.porta ?? 0,
    agendar: (fn, ms) => { agenda.push({ fn, ms }); return () => {}; }, agendarVigia: (fn, ms) => { vigia.push({ fn, ms }); return () => {}; } });
  if (rede) await rede.pronto;
  return { ...a, rede, tailscale: t, logger, agenda, vigia, porta: rede?.servidor()?.address()?.port ?? null, fechar: async () => { rede?.fechar(); await a.fechar(); } };
}

console.log('A chave');

await test('desligada por padrão, e só com o Yui Desktop ligado: sem porta e sem chamar o Tailscale', async () => {
  for (const env of [{}, { YUI_REDE_DE_CASA: 'ativo' }, { YUI_REDE_DE_CASA: 'off', YUI_DESKTOP: 'ativo' }, { YUI_REDE_DE_CASA: 'sim', YUI_DESKTOP: 'ativo' }]) {
    const s = await subir({ env });
    assert.equal(s.rede.servidor(), null); assert.equal(s.rede.ativa(), false); assert.equal(s.tailscale.pedidos.length, 0);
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
await test('sem servidor da API não há controlador', () => { assert.equal(R.iniciarRedeDeCasa({ env: LIGADA }), null); });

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

console.log('O certificado da pasta protegida');

const NOME_B = 'outro.exemplo.ts.net';
await test('cert.pem e key.pem da pasta: a porta abre, o nome vem do certificado e o tailscale nem é chamado', async () => {
  const s = await subir({ env: { ...LIGADA, YUI_REDE_DE_CASA_CERT_DIR: pastaCom(A) } });
  assert.equal(s.tailscale.pedidos.length, 0);
  assert.equal((await pedir(s.porta, '/v1/desktop/resumo')).status, 200);
  assert.match(s.logger.linhas.join('\n'), /LIGADA em https:\/\/pc\.exemplo\.ts\.net/);
  assert.equal(s.agenda.at(-1).ms, R.RELER_ARQUIVOS_MS); // vindo de arquivo, relê a cada 1 h
  await s.fechar();
});
await test('YUI_REDE_DE_CASA_NOME vale na frente do nome do certificado (certificado de outro nome é recusado)', async () => {
  const d = pastaCom(A);
  const c = await R.obterCertificado({ env: { YUI_REDE_DE_CASA_NOME: NOME, YUI_REDE_DE_CASA_CERT_DIR: d } });
  assert.equal(c.nome, NOME); assert.equal(c.origem, 'arquivos');
  await assert.rejects(R.obterCertificado({ env: { YUI_REDE_DE_CASA_NOME: NOME_B, YUI_REDE_DE_CASA_CERT_DIR: d } }), /certificado-de-outro-nome/);
  await assert.rejects(R.obterCertificado({ env: { YUI_REDE_DE_CASA_NOME: 'yui.com', YUI_REDE_DE_CASA_CERT_DIR: d } }), /nome-invalido/);
  assert.equal(R.nomeDoCertificado(A.cert), NOME); assert.equal(R.nomeDoCertificado('lixo'), null);
});
await test('chave de outro certificado, nome fora do .ts.net e certificado vencido: recusados, nada escuta e o tailscale não entra no lugar', async () => {
  const casos = [
    [{ cert: A.cert, key: B.key }, /chave-de-outro-certificado/],
    [certificadoDeTeste('pc.exemplo.com'), /certificado-sem-nome-ts-net/],
    [certificadoDeTeste(NOME, { dias: -2 }), /certificado-vencido/],
    [certificadoDeTeste(NOME, { dias: 0.5 }), /certificado-vencido/], // menos de 1 dia
    [{ cert: A.cert, key: '-----BEGIN PRIVATE KEY-----\r\nxxxx\r\n-----END PRIVATE KEY-----\r\n' }, /arquivo-invalido/],
    [{ cert: 'isto não é PEM', key: 'nem isto' }, /certificado-sem-nome-ts-net/],
  ];
  for (const [par, erro] of casos) {
    const s = await subir({ env: { ...LIGADA, YUI_REDE_DE_CASA_CERT_DIR: pastaCom(par) } });
    assert.equal(s.rede.servidor(), null); assert.equal(s.tailscale.pedidos.length, 0);
    assert.match(s.logger.linhas.join('\n'), erro); assert.match(s.logger.linhas.join('\n'), /certificado da pasta foi recusado/);
    assert.equal(s.agenda.at(-1).ms, R.TENTAR_DE_NOVO_MS);
    await s.fechar();
  }
});
await test('sem os dois arquivos: cai no caminho do tailscale; lerArquivo e pasta injetados também valem', async () => {
  for (const d of [SEM_ARQUIVOS, pastaCom(null)]) {
    const s = await subir({ env: { ...LIGADA, YUI_REDE_DE_CASA_CERT_DIR: d } });
    assert.equal(s.tailscale.pedidos.length, 2); assert.ok(s.rede.servidor());
    assert.equal(s.agenda.at(-1).ms, R.RENOVAR_A_CADA_MS);
    await s.fechar();
  }
  const so = pastaCom(null); fs.writeFileSync(path.join(so, 'cert.pem'), A.cert); // só um dos dois: não serve
  assert.equal((await R.obterCertificado({ env: {}, pasta: so, executar: tailscaleFalso().executar })).origem, 'tailscale');
  const lidos = [];
  const c = await R.obterCertificado({ env: {}, pasta: 'X:\\pasta-falsa', lerArquivo: (p) => { lidos.push(p); return p.endsWith('cert.pem') ? A.cert : A.key; } });
  assert.equal(c.origem, 'arquivos'); assert.deepEqual(lidos.map((p) => path.basename(p)), ['cert.pem', 'key.pem']);
  assert.equal(R.pastaDoCertificado({ YUI_REDE_DE_CASA_CERT_DIR: ' D:\\x ' }), 'D:\\x');
  assert.ok(R.pastaDoCertificado({}) === null || R.pastaDoCertificado({}) === R.PASTA_DO_CERTIFICADO);
});
await test('renovação: arquivos novos entram pela próxima conferência, sem derrubar a porta', async () => {
  const d = pastaCom(A);
  const s = await subir({ env: { ...LIGADA, YUI_REDE_DE_CASA_CERT_DIR: d } });
  assert.equal((await pedir(s.porta, '/v1/desktop/resumo', { ca: A.cert })).status, 200);
  fs.writeFileSync(path.join(d, 'cert.pem'), B.cert); fs.writeFileSync(path.join(d, 'key.pem'), B.key);
  await s.rede.conferir();
  assert.equal((await pedir(s.porta, '/v1/desktop/resumo', { ca: B.cert })).status, 200);
  await assert.rejects(pedir(s.porta, '/v1/desktop/resumo', { ca: A.cert }));
  // arquivo estragado na renovação: mantém o certificado atual
  fs.writeFileSync(path.join(d, 'key.pem'), A.key);
  await s.rede.conferir();
  assert.equal((await pedir(s.porta, '/v1/desktop/resumo', { ca: B.cert })).status, 200);
  await s.fechar();
});
await test('vence em menos de 14 dias: um aviso só, sem conteúdo; e nenhum log leva PEM', async () => {
  const perto = certificadoDeTeste(NOME, { dias: 5 });
  const s = await subir({ env: { ...LIGADA, YUI_REDE_DE_CASA_CERT_DIR: pastaCom(perto) } });
  assert.ok(s.rede.servidor());
  await s.rede.conferir(); await s.rede.conferir();
  const avisos = s.logger.linhas.filter((l) => /vence em menos de 14 dias/.test(l));
  assert.equal(avisos.length, 1);
  const tudo = s.logger.linhas.join('\n');
  assert.ok(!/BEGIN|PRIVATE|CERTIFICATE|MII/.test(tudo), 'nada de PEM no log');
  await s.fechar();
  const ruim = await subir({ env: { ...LIGADA, YUI_REDE_DE_CASA_CERT_DIR: pastaCom({ cert: A.cert, key: B.key }) } });
  assert.ok(!/BEGIN|PRIVATE|MII/.test(ruim.logger.linhas.join('\n')));
  await ruim.fechar();
});

console.log('A chave vale sem reiniciar');

/** O vigia à mão: o teste dispara a conferência quando quer. */
async function comVigia(envInicial, fn, extra = {}) {
  const a = await apiFalsa(); const t = tailscaleFalso(); const logger = loggerFalso(); const vigia = [];
  const env = { ...envInicial };
  const rede = R.iniciarRedeDeCasa({ apiServer: a.api, env, logger, executar: t.executar, enderecoPermitido: () => true, host: '127.0.0.1', agendar: () => () => {},
    agendarVigia: (fn2, ms) => { const e = { fn: fn2, ms }; vigia.push(e); return () => { e.cancelado = true; }; }, ...extra });
  const bater = async () => { const e = vigia.filter((v) => !v.cancelado).at(-1); e.fn(); await rede.pronto; };
  try { await fn({ env, rede, logger, bater, vigia, t, a }); } finally { rede.fechar(); await a.fechar(); }
}
await test('começa desligada (nada escuta, nada é chamado); ao ligar a chave a porta abre sem recriar a API; ao desligar fecha', async () => {
  const porta = await portaLivre();
  await comVigia({ ...LIGADA, YUI_REDE_DE_CASA: 'off', YUI_REDE_DE_CASA_PORTA: String(porta) }, async ({ env, rede, logger, bater, vigia, t }) => {
    assert.ok(rede); assert.equal(rede.servidor(), null); assert.equal(t.pedidos.length, 0); assert.equal(vigia.at(-1).ms, R.VIGIA_MS);
    await bater(); assert.equal(rede.servidor(), null); // nada mudou
    env.YUI_REDE_DE_CASA = 'ativo'; await bater();
    assert.ok(rede.servidor()); assert.equal(rede.servidor().address().port, porta);
    assert.equal((await pedir(porta, '/v1/desktop/resumo')).status, 200);
    env.YUI_REDE_DE_CASA = 'off'; await bater();
    assert.equal(rede.servidor(), null); await espera(20);
    await assert.rejects(pedir(porta, '/v1/desktop/resumo'));
    env.YUI_REDE_DE_CASA = 'ativo'; await bater(); // e liga de novo
    assert.equal((await pedir(porta, '/v1/desktop/resumo')).status, 200);
    const trocas = logger.linhas.filter((l) => /ligada pela chave|desligada pela chave/.test(l));
    assert.equal(trocas.length, 3); assert.ok(!/PRIVATE|BEGIN/.test(logger.linhas.join('\n')));
  });
});
await test('desligar com a conferência em andamento não deixa porta aberta', async () => {
  await comVigia({ ...LIGADA, YUI_REDE_DE_CASA: 'off', YUI_REDE_DE_CASA_PORTA: String(await portaLivre()) }, async ({ env, rede, bater }) => {
    env.YUI_REDE_DE_CASA = 'ativo';
    const e = bater(); env.YUI_REDE_DE_CASA = 'off'; // liga e já desliga antes de o certificado chegar
    await e; rede.vigiar(); await rede.pronto; await espera(20);
    assert.equal(rede.servidor(), null);
  });
});
await test('a porta da chave muda: fecha e reabre na nova', async () => {
  const p1 = await portaLivre(); const p2 = await portaLivre();
  await comVigia({ ...LIGADA, YUI_REDE_DE_CASA_PORTA: String(p1) }, async ({ env, rede, bater }) => {
    await rede.pronto; assert.equal(rede.servidor().address().port, p1);
    env.YUI_REDE_DE_CASA_PORTA = String(p2); await bater();
    assert.equal(rede.servidor().address().port, p2); await espera(20);
    await assert.rejects(pedir(p1, '/v1/desktop/resumo'));
    assert.equal((await pedir(p2, '/v1/desktop/resumo')).status, 200);
  });
});
await test('sem o Yui Desktop ligado a rede também desliga; fechar() para o vigia e a porta', async () => {
  await comVigia({ ...LIGADA, YUI_REDE_DE_CASA_PORTA: String(await portaLivre()) }, async ({ env, rede, bater, vigia }) => {
    await rede.pronto; assert.ok(rede.servidor());
    env.YUI_DESKTOP = 'off'; await bater(); assert.equal(rede.servidor(), null); assert.equal(rede.ativa(), false);
    env.YUI_DESKTOP = 'ativo'; await bater(); assert.ok(rede.servidor());
    rede.fechar();
    assert.equal(rede.servidor(), null); assert.ok(vigia.every((v) => v.cancelado), 'o vigia foi cancelado');
    env.YUI_REDE_DE_CASA = 'ativo'; rede.vigiar(); assert.equal(rede.servidor(), null); // fechado é fechado
  });
});
await test('o catálogo do painel: a chave vale na hora (sem reiniciar)', async () => {
  const { CATALOGO } = await import('../src/core/painelConfig.js');
  const c = CATALOGO.find((x) => x.chave === 'YUI_REDE_DE_CASA');
  assert.equal(c.reinicio, false); assert.match(c.descricao, /15 segundos/);
});

console.log(`\n${passed} testes OK.`);
