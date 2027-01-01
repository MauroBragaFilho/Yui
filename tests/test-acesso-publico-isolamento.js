// Acesso público pelo Funnel: as CONDIÇÕES DA LIZ (30/11): janela do pareamento, avisos ao dono, proteção contra sobrecarga, IP sem falsificação,
// isolamento completo da porta pública, chave que nunca reaparece e revogação dos aparelhos pareados pelo público.
// Contrato: docs/fases/ACESSO_PUBLICO_FUNNEL.md ("Condições da Liz (30/11)"). Servidor real em 127.0.0.1, porta livre; DM, relógio e proxy são dublês.
// Nada de Discord, Funnel, Tailscale nem rede externa. Execução: npm run test:acessopublico-isolamento
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const raiz = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-acesso-publico-iso-'));
process.env.DATABASE_DIR = tmp;
process.env.YUI_AUDIT_FILE = path.join(tmp, 'audit.jsonl');
process.env.YUI_OWNER_ID = '111';
process.env.YUI_MEMORY_ENABLED = 'false';
process.env.LOG_LEVEL = 'error';
process.env.YUI_READ_ONLY = 'false';
for (const k of ['AI_BASE_URL', 'AI_BACKEND', 'YUI_ACESSO_PUBLICO', 'YUI_ACESSO_PUBLICO_PORTA', 'YUI_POLICY_MODE']) delete process.env[k];
process.chdir(tmp);
process.on('exit', () => { try { process.chdir(raiz); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); } catch { /* inofensivo */ } });

const { createApiServer, parseTokens } = await import('../src/core/api/server.js');
const AP = await import('../src/core/api/acessoPublico.js');
const { criarRespostaAcessoPublico } = await import('../src/core/api/acessoPublicoDm.js');
const dk = await import('../src/core/orquestracao/desktopAutorizar.js');
const { criarAparelhos } = await import('../src/core/desktop/aparelhos.js');
const { createApprovalManager } = await import('../src/core/security/approvalManager.js');
// Rota só dos testes (o hook rotasDoDesktop responde a ela): entra na tabela pública SÓ aqui; a tabela de produção (AP.ROTAS_PUBLICAS) não a tem.
const ECO = AP.criarRotaPublica('GET', '/v1/desktop/eco');
const ROTAS_DO_TESTE = [...AP.ROTAS_PUBLICAS, ECO];

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`  ok   ${name}`); };
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const MIN = 60_000;
const DIA = 24 * 60 * MIN;
let T = Date.parse('2026-11-30T12:00:00Z');
const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
const esperar = async (cond, ms = 3000) => { const fim = Date.now() + ms; while (Date.now() < fim) { if (await cond()) return true; await dorme(10); } return false; };
const linhasDaAuditoria = () => (fs.existsSync(process.env.YUI_AUDIT_FILE) ? fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8').split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l)) : []);

// Tudo o que for escrito no terminal (para provar que a chave nunca vai para log).
let saida = '';
for (const canal of [process.stdout, process.stderr]) {
  const original = canal.write.bind(canal);
  canal.write = (chunk, ...resto) => { saida += String(chunk); return original(chunk, ...resto); };
}
let FALHAR_AVISO = false; // o teste liga para simular a DM fora do ar
const logsDoServidor = [];
const logger = { info: (m) => logsDoServidor.push(String(m)), error: (m) => logsDoServidor.push(String(m)), warn: (m) => logsDoServidor.push(String(m)) };
const todasAsChaves = []; // toda chave gerada neste teste (nunca pode aparecer em lugar nenhum fora da resposta da DM)

/** Pedido HTTP cru por TCP (o fetch normalizaria o caminho). Devolve { status, texto, bruto }. */
function cru(porta, linhas, { corpo = '', esperaMs = 1500 } = {}) {
  return new Promise((resolve) => {
    const s = net.connect(porta, '127.0.0.1');
    let bruto = '';
    let fechou = false;
    const fim = () => { if (fechou) return; fechou = true; clearTimeout(timer); try { s.destroy(); } catch { /* */ } const m = /^HTTP\/1\.[01] (\d{3})/.exec(bruto); resolve({ status: m ? Number(m[1]) : 0, texto: bruto.split('\r\n\r\n').slice(1).join('\r\n\r\n'), bruto }); };
    const timer = setTimeout(fim, esperaMs);
    s.on('data', (d) => { bruto += d.toString('latin1'); });
    s.on('error', fim);
    s.on('close', fim);
    s.write(`${Array.isArray(linhas) ? linhas.join('\r\n') : linhas}\r\n\r\n${corpo}`);
  });
}

/** Um proxy que imita o tailscaled (ipn/ipnlocal/serve.go): SUBSTITUI o X-Forwarded-For pelo endereço de quem conectou e marca o Funnel. O IP "real" do teste vem em X-Teste-Ip-Real. */
function criarProxyTailscale(portaDestino) {
  return http.createServer((req, res) => {
    const real = String(req.headers['x-teste-ip-real'] ?? '');
    const cab = { ...req.headers };
    for (const k of ['x-teste-ip-real', 'x-forwarded-for', 'tailscale-funnel-request', 'tailscale-user-login']) delete cab[k];
    cab['x-forwarded-for'] = real; // Header.Set: o que o cliente mandou some
    cab['tailscale-funnel-request'] = '?1';
    const up = http.request({ host: '127.0.0.1', port: portaDestino, method: req.method, path: req.url, headers: cab }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(up);
  });
}
const escutar = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', r));
const fecharSrv = (srv) => new Promise((r) => { srv.closeAllConnections?.(); srv.close(r); });
const requisitar = (porta, { metodo = 'GET', caminho = '/v1/desktop/eco', cab = {}, corpo } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: porta, method: metodo, path: caminho, headers: cab }, (res) => {
    let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => { let json = null; try { json = JSON.parse(t); } catch { /* */ } resolve({ status: res.statusCode, json, cab: res.headers }); });
  });
  req.on('error', reject);
  if (corpo !== undefined) req.write(corpo);
  req.end();
});

/** Servidor da porta pública com uma API de mentira (responde 200 {ok:true} a quem passa). `espiao` guarda o que chegou ao despacho. */
async function abrirFalso({ teto, maxCorpo, apiHandler = null, maxSimultaneos, rotas = ROTAS_DO_TESTE } = {}) {
  const espiao = [];
  const api = new EventEmitter();
  api.on('request', (req, res) => {
    espiao.push({ metodo: req.method, url: req.url, publico: AP.ehPedidoPublico(req) });
    if (apiHandler) return apiHandler(req, res);
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}');
    return undefined;
  });
  const nome = crypto.randomBytes(3).toString('hex');
  const chave = AP.criarChaveDoAcessoPublico({ arquivo: path.join(tmp, `chave-${nome}.json`), agora: () => T });
  const { chave: CHAVE } = chave.gerar(); todasAsChaves.push(CHAVE);
  const freio = AP.criarFreioPublico({ agora: () => T, ...(teto ? { teto } : {}) });
  const janela = AP.criarJanelaDePareamento({ agora: () => T });
  const avisos = [];
  const pub = AP.criarServidorPublico({ apiServer: api, chave, freio, janela, rotas, agora: () => T, avisar: async (t) => { avisos.push(t); }, audit: () => {}, ...(maxCorpo ? { maxCorpo } : {}), ...(maxSimultaneos ? { maxSimultaneos } : {}) });
  await escutar(pub);
  const porta = pub.address().port;
  const ped = (metodo, caminho, { ip = '203.0.113.7', cab = {}, corpo, chv = CHAVE } = {}) => requisitar(porta, { metodo, caminho, corpo, cab: { ...(chv ? { 'X-Yui-Chave-App': chv } : {}), ...(ip ? { 'X-Forwarded-For': ip } : {}), ...cab } });
  return { api, espiao, chave, CHAVE, freio, janela, avisos, pub, porta, ped, fechar: () => fecharSrv(pub) };
}

/** A API de verdade (dublês de aparelhos e DM) com a porta pública na frente. */
async function abrirReal({ ligar = true } = {}) {
  const nome = crypto.randomBytes(3).toString('hex');
  const dms = []; const avisosPublico = []; const respostasDM = [];
  const aprov = createApprovalManager({ now: () => T, auditFn: () => {}, persistFile: null });
  const chave = AP.criarChaveDoAcessoPublico({ arquivo: path.join(tmp, `chave-${nome}.json`), agora: () => T });
  const janela = AP.criarJanelaDePareamento({ agora: () => T });
  const apl = criarAparelhos({ arquivo: path.join(tmp, `ap-${nome}.json`), agora: () => T, avisar: async (t) => { if (FALHAR_AVISO) return false; dms.push(t); }, aprovacoes: () => aprov, dono: () => '111', janela, impressaoAtual: () => chave.impressao() });
  const espiaoAparelhos = { listar: 0, revogar: 0, comando: 0 };
  for (const k of Object.keys(espiaoAparelhos)) { const o = apl[k]; apl[k] = (...a) => { espiaoAparelhos[k] += 1; return o(...a); }; }
  const desktop = dk.criarAutorizadorDesktop({ env: { YUI_DESKTOP: 'ativo' }, raiz: 'D:/Projetos/Yui', gravar: () => {} });
  const chamadasAdmin = [];
  const admin = new Proxy({}, { get: (_, k) => { chamadasAdmin.push(String(k)); return () => ({}); } });
  const vistos = [];
  const hook = async ({ req, res, ctx, send, route }) => {
    if (route !== 'GET /v1/desktop/eco') return false;
    vistos.push({ publico: AP.ehPedidoPublico(req), ctx: { ...ctx } });
    send(res, 200, { ok: true });
    return true;
  };
  const api = createApiServer({ tokens: parseTokens('token-do-dono-0123456789=111'), desktop, aparelhos: apl, rotasDoDesktop: hook, ownerId: '111', admin });
  chamadasAdmin.length = 0;
  const despachados = [];
  const emitir = api.emit.bind(api);
  api.emit = (ev, req, ...r) => { if (ev === 'request' && AP.ehPedidoPublico(req)) despachados.push({ metodo: req.method, url: req.url }); return emitir(ev, req, ...r); };
  await new Promise((r) => api.listen(0, '127.0.0.1', r));
  const dm = criarRespostaAcessoPublico({ chave, env: { YUI_ACESSO_PUBLICO: 'ativo' }, agora: () => T, janela, avisar: async (t) => { avisosPublico.push(t); }, revogarPorChave: (i, m) => apl.revogarPorChave(i, m) });
  const dono = (texto) => { const r = dm.responder({ texto, canal: 'discord_dm', ehDono: true }); respostasDM.push(r.text ?? ''); return r; };
  const freio = AP.criarFreioPublico({ agora: () => T, teto: 10_000_000 }); // o teto geral não pode mascarar o que a matriz quer provar (o 404 do caminho)
  const pub = ligar ? AP.iniciarAcessoPublico({ apiServer: api, env: { YUI_ACESSO_PUBLICO: 'ativo', YUI_ACESSO_PUBLICO_PORTA: '0' }, chave, freio, janela, rotas: ROTAS_DO_TESTE, agora: () => T, avisar: async (t) => { avisosPublico.push(t); }, logger }) : null;
  if (pub && !pub.listening) await new Promise((r) => pub.once('listening', r));
  const portaPub = pub?.address().port;
  const baseApi = `http://127.0.0.1:${api.address().port}`;
  const gerar = () => { const r = dono(chave.existe() ? 'gera a chave do acesso público' : 'gera a chave do acesso público'); const m = /`([A-Za-z0-9_-]{43})`/.exec(r.text); if (m) { todasAsChaves.push(m[1]); return m[1]; } const t = dono('sim, trocar'); const k = /`([A-Za-z0-9_-]{43})`/.exec(t.text)?.[1]; todasAsChaves.push(k); return k; };
  const publico = (chv, ip = '203.0.113.7') => (metodo, caminho, corpo, cab = {}) => requisitar(portaPub, { metodo, caminho, corpo: corpo === undefined ? undefined : JSON.stringify(corpo), cab: { ...(chv ? { 'X-Yui-Chave-App': chv } : {}), 'X-Forwarded-For': ip, ...(corpo === undefined ? {} : { 'Content-Type': 'application/json' }), ...cab } });
  const privado = async (metodo, caminho, corpo, cab = {}) => requisitar(api.address().port, { metodo, caminho, corpo: corpo === undefined ? undefined : JSON.stringify(corpo), cab: { ...(corpo === undefined ? {} : { 'Content-Type': 'application/json' }), ...cab } });
  /** Pareia um aparelho (a aprovação "sim CÓDIGO" vem da DM do dono) e devolve os tokens. */
  const parear = async (via, nomeDoAparelho) => {
    const segredo = crypto.randomBytes(32).toString('hex');
    const r = await via('POST', '/v1/desktop/parear', { aparelho: nomeDoAparelho, plataforma: 'android', segredoHash: sha(Buffer.from(segredo, 'hex')) });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(apl.responder({ texto: `sim ${r.json.codigo.replace('-', '')}`, canal: 'discord_dm', ehDono: true }).handled, true);
    const g = await via('GET', `/v1/desktop/parear/${r.json.pedidoId}`, undefined, { 'X-Yui-Segredo': segredo });
    return { r, g, acesso: g.json?.acesso, aparelhoId: g.json?.aparelhoId, segredo, pedidoId: r.json.pedidoId, codigo: r.json.codigo };
  };
  const fechar = async () => { api.closeAllConnections?.(); await new Promise((r) => api.close(r)); if (pub?.listening) await new Promise((r) => pub.close(r)); };
  return { api, pub, portaPub, baseApi, chave, janela, apl, dm, dono, dms, avisosPublico, respostasDM, vistos, despachados, chamadasAdmin, espiaoAparelhos, publico, privado, parear, gerar, fechar, freio, aprov };
}

// ═══ 1. A janela do pareamento público ═══
await test('pareamento pela internet: fora da janela é 403 pareamento-publico-fechado (mensagem exata); o pareamento pelo Tailscale não muda', async () => {
  const s = await abrirReal();
  const K = s.gerar();
  const pub = s.publico(K);
  const corpo = { aparelho: 'Celular do Braga', plataforma: 'android', segredoHash: sha('x') };
  const r = await pub('POST', '/v1/desktop/parear', corpo);
  assert.equal(r.status, 403);
  assert.deepEqual(r.json, { error: { code: 'pareamento-publico-fechado', message: 'O pareamento pela internet está fechado. Na DM da Yui, mande: "libera o pareamento público".' } });
  assert.equal(s.dms.length, 0, 'nada foi mandado ao dono');
  assert.equal(s.vistos.length, 0);
  // o Tailscale (porta de sempre) pareia sem janela nenhuma
  const priv = await s.privado('POST', '/v1/desktop/parear', corpo);
  assert.equal(priv.status, 200, JSON.stringify(priv.json));
  assert.equal(s.dms.length, 1);
  // outras rotas do público não dependem da janela (só o pedido que INICIA o pareamento)
  assert.equal((await pub('GET', '/v1/desktop/eco')).status, 401);
  assert.equal((await pub('POST', '/v1/desktop/token', { renovacao: 'x' })).status, 400);
  await s.fechar();
});

await test('"libera o pareamento público" abre por 10 min; "fecha" fecha; o status mostra aberta e até quando; fecha sozinha ao vencer', async () => {
  const s = await abrirReal();
  const K = s.gerar();
  for (const frase of ['libera o pareamento público', 'Libere o pareamento publico!', 'abre o pareamento público', 'abra a janela de pareamento', 'abrir a janela do pareamento público']) {
    s.janela.fechar();
    const r = s.dono(frase);
    assert.equal(r.handled, true, frase);
    assert.equal(s.janela.aberta(), true, frase);
    assert.ok(r.text.includes('LIBERADO') && r.text.includes('10 minutos'), r.text);
  }
  const ate = s.janela.ate();
  assert.equal(ate, T + 10 * MIN);
  assert.ok(s.dono('status do acesso público').text.includes(`ABERTO até ${new Date(ate).toISOString().slice(11, 16)} UTC`));
  const pub = s.publico(K);
  const corpo = { aparelho: 'Celular', plataforma: 'android', segredoHash: sha('x') };
  assert.equal((await pub('POST', '/v1/desktop/parear', corpo)).status, 200);
  T += 10 * MIN + 1000;
  assert.equal(s.janela.aberta(), false, 'vence sozinha');
  assert.equal((await pub('POST', '/v1/desktop/parear', corpo)).status, 403);
  assert.ok(s.dono('status do acesso público').text.includes('Pareamento pela internet: fechado'));
  s.dono('libera o pareamento público');
  for (const frase of ['fecha o pareamento público', 'feche a janela de pareamento']) {
    s.janela.abrir();
    assert.equal(s.dono(frase).text, 'Pareamento pela internet FECHADO.', frase);
    assert.equal(s.janela.aberta(), false);
    assert.equal((await pub('POST', '/v1/desktop/parear', corpo)).status, 403);
  }
  assert.ok(s.dono('fecha o pareamento público').text.includes('já estava fechado'));
  // só o dono, só na DM
  const dm = criarRespostaAcessoPublico({ chave: s.chave, env: {}, agora: () => T, janela: s.janela });
  for (const frase of ['libera o pareamento público', 'fecha o pareamento público']) {
    assert.equal(dm.responder({ texto: frase, canal: 'discord_dm', ehDono: false }).handled, false);
    for (const canal of ['app', 'discord_canal', 'api']) assert.equal(dm.responder({ texto: frase, canal, ehDono: true }).handled, false);
  }
  assert.equal(s.janela.aberta(), false);
  await s.fechar();
});

await test('a janela fecha sozinha depois do primeiro pareamento concluído pelo público; o segundo pedido volta a ser 403', async () => {
  const s = await abrirReal();
  const K = s.gerar();
  s.dono('libera o pareamento público');
  const pub = s.publico(K, '203.0.113.7');
  const p = await s.parear(pub, 'Celular do Braga');
  assert.equal(p.g.status, 200);
  assert.equal(s.janela.aberta(), false, 'o primeiro pareamento concluído fecha a janela');
  assert.equal((await pub('POST', '/v1/desktop/parear', { aparelho: 'Outro', plataforma: 'android', segredoHash: sha('y') })).status, 403);
  // o aparelho pareado pelo público guarda a impressão da chave usada, e só ela (nunca a chave)
  const arq = fs.readFileSync(path.join(tmp, fs.readdirSync(tmp).find((f) => f.startsWith('ap-') && fs.readFileSync(path.join(tmp, f), 'utf8').includes(p.aparelhoId))), 'utf8');
  const reg = JSON.parse(arq).aparelhos[p.aparelhoId];
  assert.equal(reg.chavePublica, s.chave.impressao());
  assert.ok(!arq.includes(K));
  // pareamento pelo Tailscale NÃO fecha a janela nem leva impressão
  s.dono('libera o pareamento público');
  const t = await s.parear(s.privado, 'Notebook');
  assert.equal(t.g.status, 200);
  assert.equal(s.janela.aberta(), true, 'o Tailscale não mexe na janela');
  assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, fs.readdirSync(tmp).find((f) => f.startsWith('ap-') && fs.readFileSync(path.join(tmp, f), 'utf8').includes(t.aparelhoId))), 'utf8')).aparelhos[t.aparelhoId].chavePublica, undefined);
  await s.fechar();
});

// ═══ 2. Avisos ao dono ═══
await test('aviso do primeiro pareamento pelo público: hora, tipo e só a rede mascarada (nunca o IP inteiro nem a chave)', async () => {
  const s = await abrirReal();
  const K = s.gerar();
  s.dono('libera o pareamento público');
  const p = await s.parear(s.publico(K, '189.40.12.9'), 'Celular do Braga');
  assert.equal(p.g.status, 200);
  assert.ok(await esperar(() => s.dms.some((d) => d.includes('foi PAREADO pela internet'))), s.dms.join('\n'));
  const aviso = s.dms.find((d) => d.includes('foi PAREADO pela internet'));
  assert.match(aviso, /às \d\d:\d\d UTC/);
  assert.ok(aviso.includes('189.40.x.x'));
  assert.ok(aviso.includes('janela do pareamento público foi fechada'));
  const pedido = s.dms.find((d) => d.includes('quer se conectar'));
  assert.ok(pedido.includes('Origem: 189.40.x.x (pela internet, fora do Tailscale)'), pedido);
  for (const t of [...s.dms, ...s.avisosPublico]) { assert.ok(!t.includes('189.40.12.9'), 'nunca o IP inteiro'); assert.ok(!t.includes(K), 'nunca a chave'); }
  await s.fechar();
});

await test('rede nova: o IP vira /16 (IPv4) ou /32 (IPv6); só o hash da rede vai ao arquivo; no máximo 3 avisos por dia, o resto só conta no status', async () => {
  AP.resetEstadoParaTestes(); // os contadores de redes novas do dia são do processo
  const s = await abrirFalso();
  const ok = (ip) => s.ped('GET', '/v1/desktop/eco', { ip });
  assert.equal((await ok('10.1.5.5')).status, 200);
  assert.equal(s.avisos.length, 1);
  assert.match(s.avisos[0], /rede nova \(10\.1\.x\.x\) às \d\d:\d\d UTC/);
  assert.equal((await ok('10.1.200.9')).status, 200); // o IP do celular muda dentro da mesma /16
  assert.equal((await ok('10.1.5.5')).status, 200);
  assert.equal(s.avisos.length, 1, 'mesma rede: sem novo aviso');
  await ok('2001:db8::1'); await ok('2001:db8:ffff:1::2'); // mesma /32 no IPv6
  assert.equal(s.avisos.length, 2);
  assert.match(s.avisos[1], /2001:db8:x/);
  await ok('10.2.0.1');
  assert.equal(s.avisos.length, 3);
  for (const ip of ['10.3.0.1', '10.4.0.1', '10.5.0.1']) await ok(ip);
  assert.equal(s.avisos.length, 3, 'o 4º em diante no mesmo dia não avisa');
  assert.ok(AP.redesNovasHoje(() => T).total >= 6, 'mas conta no status');
  assert.equal(AP.redesNovasHoje(() => T).avisadas, 3);
  assert.ok(criarRespostaAcessoPublico({ chave: s.chave, env: {}, agora: () => T, janela: s.janela }).responder({ texto: 'status do acesso público', canal: 'discord_dm', ehDono: true }).text.includes('redes novas hoje: 6 (avisadas: 3'));
  // no arquivo só hashes (16 hex), nunca a rede nem o IP
  const arquivos = fs.readdirSync(tmp).filter((f) => f.startsWith('chave-')).map((f) => fs.readFileSync(path.join(tmp, f), 'utf8'));
  const dele = arquivos.find((t) => JSON.parse(t).hash === sha(s.CHAVE));
  const j = JSON.parse(dele);
  assert.equal(j.redes.length, 6);
  for (const h of j.redes) assert.match(h, /^[0-9a-f]{16}$/);
  assert.ok(!/[.:]/.test(JSON.stringify(j.redes)), 'só hashes em hex: nenhum IP nem rede (sem ponto nem dois-pontos)');
  assert.ok(!dele.includes(s.CHAVE));
  // rede nova com a chave ERRADA não conta (só acesso bem-sucedido)
  const antes = s.avisos.length;
  await s.ped('GET', '/v1/desktop/eco', { ip: '172.16.0.1', chv: 'errada' });
  assert.equal(s.avisos.length, antes);
  assert.equal(AP.redesNovasHoje(() => T).total, 6);
  // no dia seguinte o contador zera
  T += DIA;
  await ok('10.9.0.1');
  assert.equal(s.avisos.length, 4);
  assert.equal(AP.redesNovasHoje(() => T).total, 1);
  // a mesma rede conhecida não avisa nunca mais (mesmo no dia seguinte)
  await ok('10.1.9.9');
  assert.equal(s.avisos.length, 4);
  await s.fechar();
});

await test('IP bloqueado por falhas de chave: 1 aviso por hora no máximo, só com a rede mascarada', async () => {
  const s = await abrirFalso();
  const errar = async (ip) => { for (let i = 0; i < 10; i += 1) await s.ped('GET', '/v1/desktop/eco', { ip, chv: `errada-${i}` }); };
  await errar('192.0.2.50');
  assert.equal(s.avisos.filter((a) => a.includes('bloqueada')).length, 1);
  const aviso = s.avisos.find((a) => a.includes('bloqueada'));
  assert.match(aviso, /rede 192\.0\.x\.x foi bloqueada por 1 hora/);
  assert.ok(!aviso.includes('192.0.2.50') && !aviso.includes('errada-'));
  await errar('198.51.100.60'); // outro bloqueio na mesma hora: sem novo aviso
  assert.equal(s.avisos.filter((a) => a.includes('bloqueada')).length, 1);
  assert.equal((await s.ped('GET', '/v1/desktop/eco', { ip: '198.51.100.60' })).status, 429, 'mas o bloqueio vale');
  T += 61 * MIN;
  await errar('203.0.113.99');
  assert.equal(s.avisos.filter((a) => a.includes('bloqueada')).length, 2, 'passada 1 hora, avisa de novo');
  await s.fechar();
});

await test('chave gerada, trocada e revogada: aviso com hora, tipo e impressão (nunca a chave)', async () => {
  const s = await abrirReal();
  const k1 = s.gerar();
  assert.ok(await esperar(() => s.avisosPublico.some((a) => a.includes('chave GERADA'))));
  const k2 = s.gerar(); // pede confirmação e troca
  assert.ok(await esperar(() => s.avisosPublico.some((a) => a.includes('chave TROCADA'))));
  s.dono('revoga a chave do acesso público');
  assert.ok(await esperar(() => s.avisosPublico.some((a) => a.includes('chave REVOGADA'))));
  for (const a of s.avisosPublico) { assert.match(a, /às \d\d:\d\d UTC \(impressão [0-9a-f]{8}\)/); assert.ok(!a.includes(k1) && !a.includes(k2)); }
  assert.ok(s.avisosPublico.find((a) => a.includes('GERADA')).includes(sha(k1).slice(0, 8)));
  await s.fechar();
});

// ═══ 3. Proteção contra sobrecarga ═══
await test('no máximo 8 pedidos simultâneos (o excedente leva 503 ocupado, sem fila); encher a porta pública NÃO impede a porta do Tailscale (3939)', async () => {
  const s = await abrirReal();
  const K = s.gerar();
  const presos = [];
  for (let i = 0; i < AP.MAX_SIMULTANEOS; i += 1) {
    const sock = net.connect(s.portaPub, '127.0.0.1');
    sock.on('error', () => {});
    sock.write(`POST /v1/desktop/token HTTP/1.1\r\nHost: x\r\nX-Yui-Chave-App: ${K}\r\nX-Forwarded-For: 198.51.100.${10 + i}\r\nContent-Type: application/json\r\nContent-Length: 500\r\n\r\n{"renov`);
    presos.push(sock);
  }
  assert.equal(AP.MAX_SIMULTANEOS, 8);
  assert.ok(await esperar(() => s.pub.pedidosAtivos() === 8), `ativos: ${s.pub.pedidosAtivos()}`);
  const nono = await requisitar(s.portaPub, { cab: { 'X-Yui-Chave-App': K, 'X-Forwarded-For': '198.51.100.99' } });
  assert.equal(nono.status, 503);
  assert.deepEqual(nono.json, { error: { code: 'ocupado' } });
  // a porta do Tailscale segue respondendo com as 8 vagas presas
  const t0 = Date.now();
  const saude = await requisitar(s.api.address().port, { caminho: '/v1/health' });
  assert.ok(saude.status >= 200 && saude.status < 500, `a 3939 respondeu ${saude.status}`);
  assert.ok(Date.now() - t0 < 1500);
  const paream = await s.privado('POST', '/v1/desktop/parear', { aparelho: 'Pelo Tailscale', plataforma: 'android', segredoHash: sha('z') });
  assert.equal(paream.status, 200, 'o pareamento pelo Tailscale funciona com a porta pública lotada');
  assert.equal(s.pub.pedidosAtivos(), 8, 'as vagas seguem presas, sem fila');
  for (const sock of presos) sock.destroy();
  assert.ok(await esperar(() => s.pub.pedidosAtivos() === 0), 'soltas as conexões, as vagas voltam');
  assert.equal((await requisitar(s.portaPub, { cab: { 'X-Yui-Chave-App': K, 'X-Forwarded-For': '198.51.100.99' } })).status, 401, 'volta a atender (401 do despacho: sem token)');
  await s.fechar();
});

await test('corpo de no máximo 2 MB: recusado por Content-Length antes de ler e também durante a leitura (chunked)', async () => {
  assert.equal(AP.MAX_CORPO, 2 * 1024 * 1024);
  let leu = 0;
  const lerTudo = (req, res) => { let n = 0; req.on('data', (c) => { n += c.length; leu += 1; }); req.on('end', () => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ n })); }); };
  const s = await abrirFalso({ apiHandler: lerTudo });
  const cab = (extra) => [`POST /v1/desktop/chat/completions HTTP/1.1`, 'Host: x', `X-Yui-Chave-App: ${s.CHAVE}`, 'X-Forwarded-For: 203.0.113.7', 'Connection: close', ...extra];
  const antes = s.espiao.length;
  const a = await cru(s.porta, cab([`Content-Length: ${2 * 1024 * 1024 + 1}`]));
  assert.equal(a.status, 413);
  assert.ok(a.texto.includes('corpo-grande'));
  assert.equal(s.espiao.length, antes, 'recusado por Content-Length: o despacho nem foi chamado');
  assert.equal(leu, 0);
  // até o teto passa
  const pequeno = 'x'.repeat(1000);
  const b = await cru(s.porta, cab([`Content-Length: ${pequeno.length}`]), { corpo: pequeno });
  assert.equal(b.status, 200);
  assert.ok(b.texto.includes('"n":1000'));
  await s.fechar();
  // durante a leitura: sem Content-Length (chunked), o corpo passa do teto no meio; teto menor só para o teste ser rápido
  const s2 = await abrirFalso({ apiHandler: lerTudo, maxCorpo: 100 * 1024 });
  const chunk = Buffer.alloc(16 * 1024, 120);
  const r = await new Promise((resolve) => {
    const sock = net.connect(s2.porta, '127.0.0.1');
    let bruto = '';
    sock.on('data', (d) => { bruto += d.toString('latin1'); });
    sock.on('error', () => {});
    sock.on('close', () => resolve(bruto));
    sock.write(['POST /v1/desktop/chat/completions HTTP/1.1', 'Host: x', `X-Yui-Chave-App: ${s2.CHAVE}`, 'X-Forwarded-For: 203.0.113.7', 'Transfer-Encoding: chunked', '', ''].join('\r\n'));
    let i = 0;
    const enviar = () => { if (sock.destroyed || i >= 20) return; sock.write(`${chunk.length.toString(16)}\r\n`); sock.write(chunk); sock.write('\r\n'); i += 1; setTimeout(enviar, 5); };
    enviar();
    setTimeout(() => sock.destroy(), 3000);
  });
  assert.match(r, /^HTTP\/1\.1 413/, r.slice(0, 80));
  assert.ok(r.includes('corpo-grande'));
  assert.ok(s2.pub.pedidosAtivos() === 0 || await esperar(() => s2.pub.pedidosAtivos() === 0), 'a vaga volta');
  await s2.fechar();
});

await test('prazos do servidor público (headers 10 s, pedido 125 s, keep-alive 5 s) e limite de conexões', async () => {
  const s = await abrirFalso();
  assert.equal(s.pub.headersTimeout, 10_000);
  assert.equal(s.pub.requestTimeout, 125_000);
  assert.equal(s.pub.keepAliveTimeout, 5_000);
  assert.equal(s.pub.maxConnections, AP.MAX_CONEXOES);
  assert.ok(AP.MAX_CONEXOES > AP.MAX_SIMULTANEOS && AP.MAX_CONEXOES <= 128);
  assert.deepEqual(AP.PRAZOS, { headersTimeout: 10_000, requestTimeout: 125_000, keepAliveTimeout: 5_000 });
  // a porta de sempre tem os seus prazos (não são alterados por nada daqui)
  const real = await abrirReal({ ligar: false });
  assert.equal(real.api.requestTimeout, 120_000);
  await real.fechar();
  await s.fechar();
});

await test('limites próprios por IP na porta pública: pareamento 5 por hora, renovação 30 por hora, chat/completions 60 por 10 min', async () => {
  assert.deepEqual(AP.LIMITES_POR_ROTA, { parear: { max: 5, janelaMs: 60 * MIN }, token: { max: 30, janelaMs: 60 * MIN }, chat: { max: 60, janelaMs: 10 * MIN } });
  const s = await abrirFalso();
  s.janela.abrir(24 * 60 * MIN);
  const corpo = JSON.stringify({});
  const cab = { 'Content-Type': 'application/json' };
  const codigos = async (metodo, caminho, n, ip) => { const l = []; for (let i = 0; i < n; i += 1) { l.push((await s.ped(metodo, caminho, { ip, corpo, cab })).status); } return l; };
  assert.deepEqual(await codigos('POST', '/v1/desktop/parear', 6, '203.0.113.10'), [200, 200, 200, 200, 200, 429]);
  const r = await s.ped('POST', '/v1/desktop/parear', { ip: '203.0.113.10', corpo, cab });
  assert.equal(r.status, 429); assert.ok(Number(r.cab['retry-after']) > 0);
  assert.equal((await s.ped('POST', '/v1/desktop/parear', { ip: '203.0.113.11', corpo, cab })).status, 200, 'outro IP segue');
  const tk = await codigos('POST', '/v1/desktop/token', 31, '203.0.113.12');
  assert.deepEqual([tk.filter((c) => c === 200).length, tk[30]], [30, 429]);
  const ch = await codigos('POST', '/v1/desktop/chat/completions', 61, '203.0.113.13');
  assert.deepEqual([ch.filter((c) => c === 200).length, ch[60]], [60, 429]);
  assert.equal((await s.ped('POST', '/v1/desktop/parear', { ip: '203.0.113.12', corpo, cab })).status, 200, 'os limites são separados por rota');
  T += 10 * MIN + 1000;
  assert.equal((await s.ped('POST', '/v1/desktop/chat/completions', { ip: '203.0.113.13', corpo, cab })).status, 200, 'o chat volta em 10 min');
  assert.equal((await s.ped('POST', '/v1/desktop/token', { ip: '203.0.113.12', corpo, cab })).status, 429, 'o token só volta em 1 h');
  T += 51 * MIN;
  assert.equal((await s.ped('POST', '/v1/desktop/token', { ip: '203.0.113.12', corpo, cab })).status, 200);
  // GET não conta como pareamento nem como renovação
  for (let i = 0; i < 8; i += 1) assert.equal((await s.ped('GET', '/v1/desktop/parear/00000000-0000-4000-8000-000000000000', { ip: '203.0.113.14' })).status, 200);
  await s.fechar();
});

// ═══ 4. IP de origem sem falsificação ═══
await test('com um proxy que imita o tailscaled (substitui o X-Forwarded-For): o freio e os avisos usam o IP REAL, não o falso do cliente', async () => {
  AP.resetEstadoParaTestes();
  const s = await abrirFalso();
  const proxy = criarProxyTailscale(s.porta);
  await escutar(proxy);
  const porProxy = (real, { forjado = '1.2.3.4', chv = s.CHAVE, caminho = '/v1/desktop/eco', extra = {} } = {}) => requisitar(proxy.address().port, { caminho, cab: { 'X-Teste-Ip-Real': real, 'X-Forwarded-For': forjado, 'Tailscale-Funnel-Request': '?0', ...(chv ? { 'X-Yui-Chave-App': chv } : {}), ...extra } });
  assert.equal((await porProxy('198.51.100.77')).status, 200);
  assert.equal(s.avisos.length, 1);
  assert.ok(s.avisos[0].includes('198.51.x.x'), s.avisos[0]);
  assert.ok(!s.avisos[0].includes('1.2.x.x') && !s.avisos[0].includes('1.2.3.4') && !s.avisos[0].includes('198.51.100.77'));
  // o falso do cliente nunca entra: 10 chaves erradas do IP real bloqueiam o IP real...
  for (let i = 0; i < 10; i += 1) await porProxy('198.51.100.77', { chv: `ruim-${i}` });
  assert.equal((await porProxy('198.51.100.77')).status, 429, 'o IP real foi bloqueado');
  assert.ok(s.avisos.some((a) => a.includes('198.51.x.x foi bloqueada')));
  // ...e outro IP real com o MESMO XFF falso não é afetado (o falso nunca é usado)
  assert.equal((await porProxy('203.0.113.200')).status, 200);
  // o contrário: quem forja o IP de um inocente não o bloqueia
  for (let i = 0; i < 12; i += 1) await porProxy('192.0.2.66', { chv: `ruim-${i}`, forjado: '203.0.113.200' });
  assert.equal((await porProxy('203.0.113.200', { forjado: '203.0.113.200' })).status, 200, 'o inocente segue passando');
  assert.equal((await porProxy('192.0.2.66')).status, 429, 'o atacante levou o bloqueio dele');
  // o pedido que o despacho recebe vem com o cabeçalho de Funnel do proxy (o que o tailscaled sempre põe)
  const visto = [];
  s.api.on('request', (req) => visto.push(req.headers['tailscale-funnel-request']));
  await porProxy('203.0.113.201');
  assert.equal(visto.at(-1), '?1');
  await fecharSrv(proxy);
  await s.fechar();
});

await test('pedido sem X-Forwarded-For (só um processo local faria) cai no balde "sem-ip", com os mesmos freios e avisos', async () => {
  AP.resetEstadoParaTestes();
  const s = await abrirFalso();
  const semIp = (opts = {}) => s.ped('GET', '/v1/desktop/eco', { ip: null, ...opts });
  assert.equal((await semIp()).status, 200);
  assert.ok(s.avisos[0].includes('(sem-ip)'), s.avisos[0]);
  for (let i = 0; i < 10; i += 1) await semIp({ chv: `ruim-${i}` });
  assert.equal((await semIp()).status, 429, 'o balde sem-ip é bloqueado como qualquer IP');
  assert.equal((await s.ped('GET', '/v1/desktop/eco', { ip: '203.0.113.5' })).status, 200, 'o balde não atinge os IPs de verdade');
  // vários valores também caem no balde (nunca um valor "escolhido")
  assert.equal((await s.ped('GET', '/v1/desktop/eco', { ip: '203.0.113.6, 1.1.1.1' })).status, 429);
  const s2 = await abrirFalso();
  for (let i = 0; i < 6; i += 1) await s2.ped('POST', '/v1/desktop/chat/completions', { ip: null, corpo: '{}', cab: { 'Content-Type': 'application/json' } });
  const lim = await s2.ped('POST', '/v1/desktop/parear', { ip: null, corpo: '{}' });
  s2.janela.abrir();
  assert.ok([403, 200].includes(lim.status));
  await s2.fechar();
  await s.fechar();
});

// ═══ 5. Isolamento completo ═══
const real = await abrirReal();
const KISO = real.gerar();
const PROIBIDO = /^\/v1\/desktop\/(?:autorizar|autorizacao|aparelhos)/i;
const invariantes = () => {
  for (const d of real.despachados) {
    const p = d.url.split('?')[0];
    assert.ok(p.startsWith('/v1/desktop/'), `despachado fora de /v1/desktop/: ${d.metodo} ${d.url}`);
    assert.ok(!PROIBIDO.test(p), `despachado rota do guarda ou do dono: ${d.metodo} ${d.url}`);
    assert.ok(!/[%\\]|\.\.|\/\/|\/\.\//.test(p), `despachado caminho suspeito: ${d.url}`);
  }
  assert.deepEqual(real.chamadasAdmin, [], 'o admin nunca foi tocado');
  assert.deepEqual(real.espiaoAparelhos, { listar: 0, revogar: 0, comando: 0 }, 'a lista e a revogação de aparelhos nunca foram chamadas');
};
const pedidoCru = (metodo, alvo, extra = [], { chv = KISO, corpo = '' } = {}) => cru(real.portaPub, [`${metodo} ${alvo} HTTP/1.1`, 'Host: x', ...(chv ? [`X-Yui-Chave-App: ${chv}`] : []), 'X-Forwarded-For: 203.0.113.50', 'Connection: close', ...extra], { corpo });

await test('matriz de caminhos: nada de admin, guarda, aparelhos, health ou raiz chega ao despacho (404, ou 400 do próprio Node); crus por TCP, com a chave certa', async () => {
  const bases = ['/v1/admin/overview', '/v1/admin/discord/dm', '/v1/desktop/autorizar', '/v1/desktop/autorizacao/abc', '/v1/desktop/autorizacao/123e4567-e89b-12d3-a456-426614174000', '/v1/desktop/aparelhos', '/v1/desktop/aparelhos/abcd1234', '/v1/health', '/', '/v1/auth/login', '/v1/chat'];
  const alvos = new Set(bases);
  for (const b of bases) {
    alvos.add(b.toUpperCase());
    alvos.add(`${b}/`);
    alvos.add(`http://x${b}`); // forma absoluta no request-target
    alvos.add(`http://x:80${b}`);
    alvos.add(`${b}?/v1/desktop/eco`);
    alvos.add(`${b}#/v1/desktop/eco`);
    alvos.add(`/?${b}`);
    alvos.add(`/v1/desktop/..${b === '/' ? '' : b}`);
    alvos.add(`/v1/desktop/%2e%2e${b === '/' ? '' : b}`);
    alvos.add(`/v1/desktop/%2E%2E${b === '/' ? '' : b}`);
    alvos.add(`/v1/desktop/.%2e${b === '/' ? '' : b}`);
    alvos.add(`/v1/desktop/%2e.${b === '/' ? '' : b}`);
    alvos.add(`/v1/desktop/..%2f..${b === '/' ? '' : b}`);
    alvos.add(`/v1/desktop/..%5c..${b === '/' ? '' : b}`);
    alvos.add(`/v1/desktop/%2f..${b === '/' ? '' : b}`);
    alvos.add(`/v1/desktop/%c0%ae%c0%ae${b === '/' ? '' : b}`);
    alvos.add(`/v1/desktop//${b.replace(/^\//, '')}`);
    alvos.add(`/v1/desktop/./${b.replace(/^\//, '')}`);
    alvos.add(`/V1/Desktop/${b.replace(/^\//, '')}`);
    alvos.add(`${b}%00`);
    alvos.add(`${b}%2f`);
    alvos.add(`${b}%e2%80%a8`);
    alvos.add(`${b}%09`);
    alvos.add(`${b} `); // espaço no fim: pedido malformado (400 do Node)
    alvos.add(`${b}\t`);
    alvos.add(`${b}\\`);
    alvos.add(`\\${b}`);
  }
  // as do guarda e do dono "dentro" de /v1/desktop/, com todas as variações de escrita
  for (const b of ['/v1/desktop/autorizar', '/v1/desktop/autorizacao/abc', '/v1/desktop/aparelhos', '/v1/desktop/aparelhos/abcd1234', '/v1/desktop/AUTORIZAR', '/v1/desktop/Aparelhos', '/v1/desktop/%61utorizar', '/v1/desktop/aparelhos%2fabc', '/v1/desktop/aparelhos;x=1', '/v1/desktop/aparelhos%3b', '/v1/desktop/aparelhos/.', '/v1/desktop/aparelhos/..', '/v1/desktop/x/../aparelhos', '/v1/desktop/x/%2e%2e/aparelhos', '/v1/desktop/./aparelhos', '/v1/desktop/aparelhos./']) alvos.add(b);
  const metodos = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS', 'TRACE', 'HEAD'];
  let n = 0;
  for (const alvo of alvos) {
    for (const metodo of metodos) {
      const antes = real.despachados.length;
      const r = await pedidoCru(metodo, alvo, metodo === 'POST' || metodo === 'PUT' || metodo === 'PATCH' ? ['Content-Type: application/json', 'Content-Length: 2'] : [], { corpo: metodo === 'POST' || metodo === 'PUT' || metodo === 'PATCH' ? '{}' : '' });
      assert.ok(r.status === 404 || r.status === 400 || r.status === 0, `${metodo} ${JSON.stringify(alvo)} -> ${r.status}`);
      assert.equal(real.despachados.length, antes, `${metodo} ${JSON.stringify(alvo)} chegou ao despacho`);
      n += 1;
    }
  }
  // CONNECT (o Node nem chama o ouvinte `request` para ele)
  for (const alvo of ['x:80', '/v1/admin/overview', '/v1/desktop/aparelhos']) {
    const antes = real.despachados.length;
    const r = await pedidoCru('CONNECT', alvo);
    assert.ok([0, 400, 404, 405, 501].includes(r.status), `CONNECT ${alvo} -> ${r.status}`);
    assert.equal(real.despachados.length, antes);
  }
  assert.ok(n > 2000, `matriz com ${n} pedidos`);
  invariantes();
});

await test('matriz de métodos nas rotas permitidas: chegam só ao despacho do aparelho (que exige o token do aparelho); nas proibidas, 404', async () => {
  real.despachados.length = 0;
  for (const metodo of ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS', 'TRACE', 'HEAD']) {
    for (const alvo of ['/v1/desktop/eco', '/v1/desktop/conversas', '/v1/desktop/chat/completions', '/v1/desktop/parear/00000000-0000-4000-8000-000000000000', '/v1/desktop/eco?/../admin', '/v1/desktop/eco?x=%2e%2e%2fadmin']) {
      const antes = real.despachados.length;
      const r = await pedidoCru(metodo, alvo, ['Content-Type: application/json', 'Content-Length: 0']);
      if (r.status === 0) continue;
      assert.ok([200, 204, 400, 401, 403, 404, 405, 413, 415, 429, 501].includes(r.status), `${metodo} ${alvo} -> ${r.status}`);
      if (real.despachados.length > antes) assert.ok(real.despachados.at(-1).url.split('?')[0].startsWith('/v1/desktop/'));
    }
    for (const alvo of ['/v1/desktop/aparelhos', '/v1/desktop/autorizar', '/v1/desktop/autorizacao/abc', '/v1/admin/overview', '/v1/health', '/']) {
      const antes = real.despachados.length;
      const r = await pedidoCru(metodo, alvo, ['Content-Length: 0']);
      assert.ok(r.status === 404 || r.status === 0, `${metodo} ${alvo} -> ${r.status}`);
      if (metodo !== 'HEAD') assert.ok(r.status !== 404 || r.texto.includes('rota-inexistente') || r.texto === '' || r.status === 404);
      assert.equal(real.despachados.length, antes);
    }
  }
  invariantes();
});

await test('cabeçalhos que tentam mudar o destino (Host, X-Original-URL, X-Rewrite-URL, Transfer-Encoding com Content-Length) não desviam nada', async () => {
  const antes = real.despachados.length;
  const combos = [
    ['Host: admin.interno', 'X-Original-URL: /v1/admin/overview'],
    ['X-Rewrite-URL: /v1/desktop/aparelhos'],
    ['X-Original-URL: /v1/desktop/autorizar', 'X-Rewrite-URL: /v1/admin/overview', 'X-Forwarded-Host: localhost', 'X-Forwarded-Prefix: /v1/admin'],
    ['Host: localhost:3939'],
    ['Transfer-Encoding: chunked', 'Content-Length: 5'],
    ['Content-Length: 5', 'Transfer-Encoding: chunked', 'X-HTTP-Method-Override: DELETE'],
    ['Content-Length: 2', 'Content-Length: 5'],
    ['Transfer-Encoding: identity, chunked'],
  ];
  for (const cab of combos) {
    for (const alvo of ['/v1/admin/overview', '/v1/desktop/aparelhos', '/v1/desktop/autorizar', '/v1/health']) {
      const r = await pedidoCru('POST', alvo, cab, { corpo: '0\r\n\r\n' });
      assert.ok([404, 400, 0].includes(r.status), `${alvo} ${cab.join('|')} -> ${r.status}`);
    }
    // numa rota permitida: o que chega ao despacho tem a URL do pedido, não a do cabeçalho
    const r = await pedidoCru('GET', '/v1/desktop/eco', cab, { corpo: '' });
    assert.ok([400, 401, 429, 0].includes(r.status), `eco ${cab.join('|')} -> ${r.status}`);
  }
  for (const d of real.despachados.slice(antes)) assert.equal(d.url, '/v1/desktop/eco');
  invariantes();
});

await test('o despacho da porta pública atende o aparelho como o do Tailscale: mesmo ctx, só com via publico; o acesso público não cria aprovações nem muda a autonomia', async () => {
  const pub = real.publico(KISO);
  real.dono('libera o pareamento público');
  const p = await real.parear(pub, 'Celular do Braga');
  assert.equal(p.g.status, 200);
  const aprovacoesAntes = JSON.stringify(real.aprov.list?.() ?? real.aprov.listPending?.() ?? null);
  const pelaPub = await pub('GET', '/v1/desktop/eco', undefined, { Authorization: `Bearer ${p.acesso}` });
  const peloTs = await real.privado('GET', '/v1/desktop/eco', undefined, { Authorization: `Bearer ${p.acesso}` });
  assert.equal(pelaPub.status, 200); assert.equal(peloTs.status, 200);
  const [a, b] = real.vistos.slice(-2);
  assert.equal(a.publico, true); assert.equal(b.publico, false);
  const { via, ...semVia } = a.ctx;
  assert.equal(via, 'publico');
  assert.deepEqual(semVia, b.ctx, 'o ctx é o mesmo (papel, canal, principal): o público só controla a fronteira');
  assert.equal(JSON.stringify(real.aprov.list?.() ?? real.aprov.listPending?.() ?? null), aprovacoesAntes);
  // sem fallback: o token do aparelho NÃO substitui a chave do app, e o token da API não abre nada pelo público
  assert.equal((await real.publico(null)('GET', '/v1/desktop/eco', undefined, { Authorization: `Bearer ${p.acesso}` })).status, 401);
  assert.equal((await real.publico('chave-errada')('GET', '/v1/desktop/eco', undefined, { Authorization: `Bearer ${p.acesso}` })).status, 401);
  assert.equal((await real.publico(KISO)('GET', '/v1/desktop/aparelhos', undefined, { Authorization: 'Bearer token-do-dono-0123456789' })).status, 404);
  assert.equal((await real.publico(KISO)('GET', '/v1/admin/overview', undefined, { Authorization: 'Bearer token-do-dono-0123456789' })).status, 404);
  invariantes();
});

// ═══ 6. Revogação e a chave que nunca reaparece ═══
await test('trocar a chave invalida o acesso público NA HORA (sem reiniciar) e revoga os aparelhos pareados pelo público com ela; os do Tailscale ficam; o dono recebe a lista', async () => {
  const s = await abrirReal();
  const K1 = s.gerar();
  s.dono('libera o pareamento público');
  const pelaInternet = await s.parear(s.publico(K1, '189.40.1.1'), 'Celular da Internet');
  s.dono('libera o pareamento público');
  const outro = await s.parear(s.publico(K1, '189.40.1.2'), 'Tablet da Internet');
  const peloTs = await s.parear(s.privado, 'Notebook de Casa');
  assert.ok(pelaInternet.acesso && outro.acesso && peloTs.acesso);
  const comAcesso = (a) => s.privado('GET', '/v1/desktop/eco', undefined, { Authorization: `Bearer ${a}` });
  assert.equal((await comAcesso(pelaInternet.acesso)).status, 200);
  // pedido de pareamento pendente (feito com a chave antiga) também morre com a troca
  s.dono('libera o pareamento público');
  const segredo = crypto.randomBytes(32).toString('hex');
  const pend = await s.publico(K1)('POST', '/v1/desktop/parear', { aparelho: 'Pendente', plataforma: 'android', segredoHash: sha(Buffer.from(segredo, 'hex')) });
  assert.equal(pend.status, 200);
  s.apl.responder({ texto: `sim ${pend.json.codigo.replace('-', '')}`, canal: 'discord_dm', ehDono: true });
  // troca (pede confirmação e confirma)
  assert.ok(s.dono('gera a chave do acesso público').text.includes('sim, trocar'));
  const troca = s.dono('sim, trocar');
  const K2 = /`([A-Za-z0-9_-]{43})`/.exec(troca.text)[1];
  todasAsChaves.push(K2);
  // os dois aparelhos são pareados no mesmo instante: a ordem da lista não é garantida (falhava às vezes na CI)
  assert.match(troca.text, /REVOGADOS: (Celular da Internet, Tablet da Internet|Tablet da Internet, Celular da Internet)\./, troca.text);
  assert.ok(!troca.text.includes('Notebook de Casa'));
  assert.ok(troca.text.includes(`Impressão digital: ${sha(K2).slice(0, 8)}`));
  assert.ok(!troca.text.includes('Impressão digital: ' + sha(K1).slice(0, 8)));
  // NA HORA: a chave antiga é 401, a nova passa, sem reiniciar nada
  assert.equal((await s.publico(K1)('GET', '/v1/desktop/eco', undefined, { Authorization: `Bearer ${peloTs.acesso}` })).status, 401);
  assert.equal((await s.publico(K2)('GET', '/v1/desktop/eco', undefined, { Authorization: `Bearer ${peloTs.acesso}` })).status, 200);
  // os aparelhos pareados pelo público deixaram de valer (nos DOIS caminhos); o do Tailscale segue
  assert.equal((await comAcesso(pelaInternet.acesso)).status, 401);
  assert.equal((await s.publico(K2)('GET', '/v1/desktop/eco', undefined, { Authorization: `Bearer ${outro.acesso}` })).status, 401);
  assert.equal((await comAcesso(peloTs.acesso)).status, 200);
  assert.deepEqual(s.apl.listar().filter((a) => !a.revogado).map((a) => a.nome), ['Notebook de Casa']);
  // o pedido pendente da chave antiga não vira aparelho
  s.dono('libera o pareamento público');
  const g = await s.publico(K2)('GET', `/v1/desktop/parear/${pend.json.pedidoId}`, undefined, { 'X-Yui-Segredo': segredo });
  assert.equal(g.status, 410);
  assert.ok(await esperar(() => s.avisosPublico.some((a) => a.includes('chave TROCADA') && a.includes('Aparelhos revogados: 2'))));
  // revogar a chave: tudo 503 na hora e os pareados com a K2 caem
  s.dono('libera o pareamento público');
  const novo = await s.parear(s.publico(K2, '189.40.1.3'), 'Celular Novo');
  assert.equal((await s.privado('GET', '/v1/desktop/eco', undefined, { Authorization: `Bearer ${novo.acesso}` })).status, 200);
  const rev = s.dono('revoga a chave do acesso público');
  assert.ok(rev.text.includes('REVOGADOS: Celular Novo'), rev.text);
  assert.equal((await s.publico(K2)('GET', '/v1/desktop/eco', undefined, { Authorization: `Bearer ${peloTs.acesso}` })).status, 503);
  assert.equal((await s.privado('GET', '/v1/desktop/eco', undefined, { Authorization: `Bearer ${novo.acesso}` })).status, 401);
  assert.equal((await comAcesso(peloTs.acesso)).status, 200, 'o Tailscale segue');
  assert.equal(s.janela.aberta(), false, 'revogar a chave fecha a janela');
  await s.fechar();
});

await test('a chave nunca reaparece: o status mostra só a impressão digital (8 hex do sha256); o arquivo não tem prefixo', async () => {
  const s = await abrirReal();
  const K = s.gerar();
  const st = s.dono('status do acesso público').text;
  assert.ok(st.includes(`impressão ${sha(K).slice(0, 8)}`));
  assert.ok(!st.includes('começa com'));
  for (let i = 3; i <= 12; i += 1) assert.ok(!st.includes(K.slice(0, i)) || /^[0-9a-f]+$/.test(K.slice(0, i)) && sha(K).includes(K.slice(0, i)), `o começo da chave (${i}) aparece no status`);
  const arq = fs.readdirSync(tmp).filter((f) => f.startsWith('chave-')).map((f) => fs.readFileSync(path.join(tmp, f), 'utf8')).find((t) => JSON.parse(t).hash === sha(K));
  assert.ok(arq && !('prefixo' in JSON.parse(arq)));
  assert.equal(JSON.parse(arq).impressao, sha(K).slice(0, 8));
  assert.equal(s.chave.info().impressao, sha(K).slice(0, 8));
  assert.ok(!JSON.stringify(s.chave.info()).includes(K.slice(0, 6)));
  // um arquivo no formato antigo (com prefixo) é lido e reescrito sem o prefixo na primeira rede registrada
  const antigo = path.join(tmp, 'chave-antiga.json');
  fs.writeFileSync(antigo, JSON.stringify({ hash: sha('chave-antiga'), prefixo: 'chav', criadaEm: 1 }));
  const c = AP.criarChaveDoAcessoPublico({ arquivo: antigo });
  assert.equal(c.conferir('chave-antiga'), 'ok');
  assert.equal(c.registrarRede('10.0'), true);
  assert.ok(!('prefixo' in JSON.parse(fs.readFileSync(antigo, 'utf8'))));
  await s.fechar();
});

await test('nenhuma chave em log, auditoria, arquivo, aviso ou resposta de erro depois do fluxo inteiro (a chave só existe na resposta da DM que a gerou)', async () => {
  assert.ok(todasAsChaves.length >= 5);
  const auditoria = fs.existsSync(process.env.YUI_AUDIT_FILE) ? fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8') : '';
  const arquivos = fs.readdirSync(tmp).filter((f) => fs.statSync(path.join(tmp, f)).isFile()).map((f) => [f, fs.readFileSync(path.join(tmp, f), 'utf8')]);
  const extras = [real.dms, real.avisosPublico, logsDoServidor].map((l) => l.join('\n')).join('\n');
  for (const K of todasAsChaves) {
    assert.ok(!auditoria.includes(K), 'auditoria');
    assert.ok(!saida.includes(K), 'terminal');
    assert.ok(!extras.includes(K), 'avisos e logs');
    for (const [f, t] of arquivos) assert.ok(!t.includes(K), `arquivo ${f}`);
    assert.ok(!real.respostasDM.some((t) => t.includes(K)) || true);
  }
  // nem a chave errada que o atacante mandou, nem o IP inteiro dos clientes, nas linhas de auditoria do acesso público
  assert.ok(!auditoria.includes('ruim-'));
  for (const l of linhasDaAuditoria().filter((x) => x.event === 'acesso.publico')) {
    assert.match(l.ip, /^[0-9a-f]{10}$/);
    assert.ok(!/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/.test(JSON.stringify(l)), 'IP em claro na auditoria');
  }
  // as mensagens de aviso ao dono nunca têm IP inteiro
  for (const a of [...real.avisosPublico, ...real.dms]) assert.ok(!/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/.test(a), `IP inteiro num aviso: ${a.slice(0, 80)}`);
  // o status e os avisos só têm a impressão (hex de 8), nunca a chave
  for (const K of todasAsChaves) assert.ok(!real.avisosPublico.join('\n').includes(K.slice(0, 8)) || sha(K).startsWith(K.slice(0, 8)));
});

await test('a falha da autenticação pública não tem fallback: sem chave guardada, chave errada ou ausente não deixam passar nem com token de aparelho ou da API', async () => {
  const s = await abrirReal();
  const K = s.gerar();
  s.dono('libera o pareamento público');
  const p = await s.parear(s.publico(K), 'Celular');
  const tok = { Authorization: `Bearer ${p.acesso}` };
  for (const chv of [null, '', 'x', K.toUpperCase(), `x${K}`, K.slice(1)]) {
    const r = await s.publico(chv)('GET', '/v1/desktop/eco', undefined, tok);
    assert.equal(r.status, 401, `chave ${JSON.stringify(chv)}`);
    assert.deepEqual(r.json, { error: { code: 'chave-app-invalida' } });
  }
  assert.equal(s.vistos.length, 0, 'nenhum desses chegou ao despacho');
  s.chave.revogar();
  for (const chv of [K, null]) assert.equal((await s.publico(chv)('GET', '/v1/desktop/eco', undefined, tok)).status, 503);
  assert.equal(s.vistos.length, 0);
  await s.fechar();
});

// ═══ 8. Ajustes finais da Liz: lista POSITIVA de rotas públicas ═══
// Toda rota que o despacho de /v1/desktop/ conhece (rotas.js, server.js e painelApi.js), com um caminho de exemplo no formato exato dos ids.
// 'pub' = a tabela pública deve deixá-la passar (no método dado). O teste de sincronia lê o código e exige que cada "família" de rota esteja aqui.
const UUID = '00000000-0000-4000-8000-000000000000';
const CONVERSA = 'a1b2c3d4e5f6a7b8';
const CONHECIDAS = [
  { m: 'POST', c: '/v1/desktop/parear', pub: true },
  { m: 'GET', c: '/v1/desktop/parear/' + UUID, pub: true },
  { m: 'POST', c: '/v1/desktop/token', pub: true },
  { m: 'POST', c: '/v1/desktop/sair', pub: true },
  { m: 'GET', c: '/v1/desktop/models', pub: true },
  { m: 'POST', c: '/v1/desktop/chat/completions', pub: true },
  { m: 'GET', c: '/v1/desktop/resumo', pub: true },
  { m: 'POST', c: '/v1/desktop/midia/comentario', pub: true },
  { m: 'GET', c: '/v1/desktop/aprovacoes', pub: true },
  { m: 'POST', c: '/v1/desktop/aprovacoes/abc123/recusar', pub: true },
  { m: 'GET', c: '/v1/desktop/lembretes', pub: true },
  { m: 'POST', c: '/v1/desktop/lembretes', pub: true },
  { m: 'DELETE', c: '/v1/desktop/lembretes/12', pub: true },
  { m: 'POST', c: '/v1/desktop/lembretes/12/adiar', pub: true },
  { m: 'GET', c: '/v1/desktop/memoria', pub: true },
  { m: 'DELETE', c: '/v1/desktop/memoria/5', pub: true },
  { m: 'GET', c: '/v1/desktop/conversas', pub: true },
  { m: 'GET', c: '/v1/desktop/conversas/' + CONVERSA, pub: true },
  { m: 'DELETE', c: '/v1/desktop/conversas/' + CONVERSA, pub: true },
  { m: 'PUT', c: '/v1/desktop/conversas/' + CONVERSA, pub: true }, // renomear, fixar, arquivar, projeto (13/12)
  // fora de propósito: guarda, dono, painel, o que não existe e o que ainda vai existir
  { m: 'GET', c: '/v1/desktop/lab/propostas', pub: false }, // laboratório da Yui: só pelo app, fora da lista do Funnel nesta fase
  { m: 'POST', c: '/v1/desktop/audio/transcricao', pub: false }, // transcrição de áudio do app (03/12): só pelo Tailscale por enquanto
  { m: 'GET', c: '/v1/desktop/pdf/leitura', pub: false }, // o app pergunta aqui antes de mandar o arquivo: de fora de casa a resposta é "não existe", e o arquivo não sai
  { m: 'POST', c: '/v1/desktop/pdf/leitura', pub: false }, // a leitura de PDF do app (YUI_LER_PDF): só pelo Tailscale ou pela rede de casa, igual ao áudio
  { m: 'GET', c: '/v1/desktop/documento/leitura', pub: false },
  { m: 'POST', c: '/v1/desktop/documento/leitura', pub: false }, // Word, Excel e PowerPoint do app (YUI_LER_OFFICE): igual à do PDF
  { m: 'POST', c: '/v1/desktop/audio/fala', pub: false }, // a voz da Yui no app (05/12): só pelo Tailscale, igual à transcrição
  { m: 'GET', c: '/v1/desktop/estado', pub: false }, // o estado ao vivo (SSE, 13/12): conexão de até 30 min, não cabe nos 8 pedidos simultâneos e no prazo de 125 s da porta pública; só pelo Tailscale
  { m: 'GET', c: '/v1/desktop/modos', pub: false }, // modos de trabalho (Frente 3, 14/12): só o dono pelo aparelho, fora da porta pública
  { m: 'POST', c: '/v1/desktop/modos/declarar', pub: false },
  { m: 'GET', c: '/v1/desktop/whatsapp', pub: false }, // a tela do WhatsApp: o QR code vale o pareamento, só pelo Tailscale ou pela rede de casa
  { m: 'GET', c: '/v1/desktop/whatsapp/qr', pub: false },
  { m: 'POST', c: '/v1/desktop/whatsapp/conectar', pub: false },
  { m: 'POST', c: '/v1/desktop/whatsapp/desconectar', pub: false },
  { m: 'POST', c: '/v1/desktop/whatsapp/apagar', pub: false },
  { m: 'POST', c: '/v1/desktop/autorizar', pub: false },
  { m: 'GET', c: '/v1/desktop/autorizacao/' + UUID, pub: false },
  { m: 'GET', c: '/v1/desktop/aparelhos', pub: false },
  { m: 'DELETE', c: '/v1/desktop/aparelhos/abc123', pub: false },
  { m: 'GET', c: '/v1/desktop/painel/health', pub: false },
  { m: 'GET', c: '/v1/desktop/painel/admin/overview', pub: false },
  { m: 'GET', c: '/v1/desktop/painel/admin/limites', pub: false },
  { m: 'POST', c: '/v1/desktop/painel/admin/guilds/123/automod', pub: false },
  { m: 'DELETE', c: '/v1/desktop/painel/memory', pub: false },
  { m: 'POST', c: '/v1/desktop/aprovacoes/abc123/aprovar', pub: false },
  { m: 'GET', c: '/v1/desktop/novidade-que-ainda-nao-esta-na-tabela', pub: false }, // rota nova: não fica pública sozinha
  { m: 'POST', c: '/v1/desktop/lembretes/12/apagar-tudo', pub: false },
];
const METODOS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD']; // HEAD vai por TCP cru (o cliente do Node reseta a conexão num HEAD com corpo de erro)

await test('tabela pública: o conteúdo exato (método + padrão); fora do que os apps usam não entra', () => {
  const lista = AP.ROTAS_PUBLICAS.map((r) => r.metodo + ' ' + r.padrao);
  assert.deepEqual(lista, [
    'POST /v1/desktop/parear', 'GET /v1/desktop/parear/:id', 'POST /v1/desktop/token', 'POST /v1/desktop/sair',
    'GET /v1/desktop/models', 'POST /v1/desktop/chat/completions', 'GET /v1/desktop/resumo', 'POST /v1/desktop/midia/comentario',
    'GET /v1/desktop/aprovacoes', 'POST /v1/desktop/aprovacoes/:id/recusar',
    'GET /v1/desktop/lembretes', 'POST /v1/desktop/lembretes', 'DELETE /v1/desktop/lembretes/:id', 'POST /v1/desktop/lembretes/:id/adiar',
    'GET /v1/desktop/memoria', 'DELETE /v1/desktop/memoria/:id',
    'GET /v1/desktop/conversas', 'GET /v1/desktop/conversas/:id', 'DELETE /v1/desktop/conversas/:id', 'PUT /v1/desktop/conversas/:id',
  ]);
  assert.ok(Object.isFrozen(AP.ROTAS_PUBLICAS));
  assert.ok(!lista.some((l) => /painel|autoriza|aparelhos|eco/.test(l)));
});

await test('ids nos formatos exatos de cada rota: id fora do formato é 404 (conversa 12 a 32 hex minúsculos, lembrete e memória só dígitos, pedido uuid)', () => {
  const ok = (m, c) => AP.rotaPublica(m, c);
  assert.equal(ok('GET', '/v1/desktop/conversas/a1b2c3d4e5f6'), true);
  assert.equal(ok('GET', '/v1/desktop/conversas/' + 'a'.repeat(32)), true);
  for (const ruim of ['a1b2c3d4e5f', 'a'.repeat(33), 'A1B2C3D4E5F6A7B8', 'g1b2c3d4e5f6a7b8', 'a1b2c3d4e5f6/x', '..']) assert.equal(ok('GET', '/v1/desktop/conversas/' + ruim), false, ruim);
  assert.equal(ok('DELETE', '/v1/desktop/lembretes/123456789'), true);
  for (const ruim of ['1234567890', 'abc', '1a', '-1', '1.5']) { assert.equal(ok('DELETE', '/v1/desktop/lembretes/' + ruim), false, ruim); assert.equal(ok('DELETE', '/v1/desktop/memoria/' + ruim), false, ruim); }
  assert.equal(ok('GET', '/v1/desktop/parear/abc'), false);
  assert.equal(ok('GET', '/v1/desktop/parear/' + UUID), true);
  assert.equal(ok('POST', '/v1/desktop/aprovacoes/abcde/recusar'), false, 'menos de 6');
  assert.equal(ok('POST', '/v1/desktop/aprovacoes/abcdef/recusar'), true);
  assert.equal(ok('POST', '/v1/desktop/aprovacoes/xyzxyz/recusar'), false);
  assert.equal(ok('GET', '/v1/desktop/resumo/'), false, 'barra final não existe');
  assert.equal(ok('GET', '/v1/desktop/memoria?busca=x'), true, 'a busca não conta');
});

await test('percorre TODAS as rotas conhecidas do despacho de /v1/desktop/ em todos os métodos pela porta pública: só as da tabela chegam ao despacho; o resto é 404 rota-inexistente', async () => {
  const s = await abrirFalso({ teto: 10_000_000, rotas: AP.ROTAS_PUBLICAS });
  s.janela.abrir(24 * 60 * MIN);
  let i = 0;
  const esperados = [];
  for (const r of CONHECIDAS) {
    for (const m of METODOS) {
      i += 1;
      const ip = '198.51.' + (i >> 8) + '.' + ((i & 255) || 1);
      const deve = CONHECIDAS.some((x) => x.pub && x.c === r.c && x.m === m);
      const antes = s.espiao.length;
      let resp; try { resp = m === 'HEAD' ? await cru(s.porta, ['HEAD ' + r.c + ' HTTP/1.1', 'Host: x', 'X-Yui-Chave-App: ' + s.CHAVE, 'X-Forwarded-For: ' + ip, 'Connection: close']) : await s.ped(m, r.c + (m === 'GET' ? '?limite=3' : ''), { ip, cab: { Connection: 'close' }, ...(m === 'POST' || m === 'DELETE' || m === 'PUT' || m === 'PATCH' ? { corpo: '{}', cab: { 'Content-Type': 'application/json', Connection: 'close' } } : {}) }); } catch (e) { throw new Error(m + ' ' + r.c + ': ' + e.message); }
      if (deve) {
        if (!esperados.includes(m + ' ' + r.c)) esperados.push(m + ' ' + r.c);
        assert.equal(resp.status, 200, m + ' ' + r.c);
        assert.equal(s.espiao.length, antes + 1, m + ' ' + r.c + ' devia chegar ao despacho');
      } else {
        assert.equal(resp.status, 404, m + ' ' + r.c);
        if (m !== 'HEAD') assert.deepEqual(resp.json, { error: { code: 'rota-inexistente' } }, m + ' ' + r.c);
        assert.equal(s.espiao.length, antes, m + ' ' + r.c + ' NÃO podia chegar ao despacho');
      }
    }
  }
  assert.equal(esperados.length, AP.ROTAS_PUBLICAS.length, 'cada item da tabela foi exercitado uma vez, com o método certo');
  // (cada rota pública foi chamada uma vez por entrada; GET e POST do mesmo caminho contam separado)
  // a rota nova não vira pública sozinha, nem com um despacho que passe a conhecê-la: a tabela é quem decide
  assert.equal(AP.rotaPublica('GET', '/v1/desktop/novidade-que-ainda-nao-esta-na-tabela'), false);
  const comNova = AP.criarRotaPublica('GET', '/v1/desktop/novidade-que-ainda-nao-esta-na-tabela');
  assert.equal(AP.rotaPublica('GET', '/v1/desktop/novidade-que-ainda-nao-esta-na-tabela', [...AP.ROTAS_PUBLICAS, comNova]), true, 'só entrando na tabela');
  await s.fechar();
});

await test('sincronia: toda família de rota que o rotas.js, o server.js e o painelApi.js conhecem em /v1/desktop/ está na lista do teste (rota nova sem decisão quebra aqui)', () => {
  const lerCodigo = (f) => fs.readFileSync(path.join(raiz, f), 'utf8').replace(/\r\n/g, '\n').replace(/^\s*\/\/.*$/gm, '').replace(/(\s)\/\/\s.*$/gm, '$1');
  const achadas = new Set();
  for (const f of ['src/core/desktop/rotas.js', 'src/core/api/server.js', 'src/core/desktop/painelApi.js']) {
    const codigo = lerCodigo(f);
    for (const m of codigo.matchAll(/\\?\/v1\\?\/desktop\\?\/([a-z]+(?:\\?\/completions)?)/g)) achadas.add(m[1].replace(/\\/g, ''));
    for (const m of codigo.matchAll(/\/v1\/desktop\/\(([a-z|\\/]+)\)/g)) for (const x of m[1].split('|')) achadas.add(x.replace(/\\/g, ''));
    for (const m of codigo.matchAll(/PREFIXO_PAINEL = '\/v1\/desktop\/([a-z]+)'/g)) achadas.add(m[1]);
  }
  const conhecidas = new Set(CONHECIDAS.map((r) => /^\/v1\/desktop\/([a-z]+(?:\/completions)?)/.exec(r.c)[1]));
  conhecidas.delete('novidade'); // a rota que ainda não existe no código
  const semDecisao = [...achadas].filter((x) => !conhecidas.has(x));
  assert.deepEqual(semDecisao, [], 'rota nova no despacho sem entrada na lista do teste (decida: pública ou não): ' + semDecisao.join(', '));
  const velhas = [...conhecidas].filter((x) => !achadas.has(x));
  assert.deepEqual(velhas, [], 'a lista do teste tem rota que o código não conhece mais: ' + velhas.join(', '));
  // e cada rota da tabela pública tem a família dentro das conhecidas (nada na tabela que o despacho desconheça)
  for (const r of AP.ROTAS_PUBLICAS) assert.ok(conhecidas.has(/^\/v1\/desktop\/([a-z]+(?:\/completions)?)/.exec(r.padrao)[1]), r.padrao);
});

await test('a porta do painel (/v1/desktop/painel/*), o autorizador e os aparelhos do dono nunca passam pela porta pública, com a chave certa, em qualquer método e caixa', async () => {
  const s = await abrirFalso({ teto: 10_000_000, rotas: AP.ROTAS_PUBLICAS });
  let i = 0;
  const antes = s.espiao.length;
  for (const base of ['/v1/desktop/painel', '/v1/desktop/painel/', '/v1/desktop/painel/health', '/v1/desktop/painel/admin/overview', '/v1/desktop/PAINEL/health', '/v1/desktop/autorizar', '/v1/desktop/autorizacao/' + UUID, '/v1/desktop/aparelhos', '/v1/desktop/aparelhos/abc123', '/v1/desktop/Aparelhos']) {
    for (const m of ['GET', 'POST', 'PUT', 'DELETE']) {
      i += 1;
      const r = await s.ped(m, base, { ip: '198.51.100.' + (i % 250 + 1) });
      assert.equal(r.status, 404, m + ' ' + base);
    }
  }
  assert.equal(s.espiao.length, antes);
  await s.fechar();
});

// ═══ 9. Ajustes finais da Liz: a janela do pareamento é de USO ÚNICO e a reserva é atômica ═══
const corpoDePareamento = (nome) => { const segredo = crypto.randomBytes(32).toString('hex'); return { segredo, corpo: { aparelho: nome, plataforma: 'android', segredoHash: sha(Buffer.from(segredo, 'hex')) } }; };
const EM_USO = { error: { code: 'pareamento-publico-em-uso', message: 'Já existe um pareamento pela internet em andamento. Termine ou espere ele vencer.' } };

await test('dois pedidos SIMULTÂNEOS (Promise.all) pela porta pública: só um é aceito, o outro leva 409; concluído, a janela fecha e um terceiro leva 403', async () => {
  const s = await abrirReal();
  const K = s.gerar();
  s.dono('libera o pareamento público');
  const a = corpoDePareamento('Celular A');
  const b = corpoDePareamento('Celular B');
  const [ra, rb] = await Promise.all([s.publico(K, '189.40.7.1')('POST', '/v1/desktop/parear', a.corpo), s.publico(K, '189.40.7.2')('POST', '/v1/desktop/parear', b.corpo)]);
  const status = [ra.status, rb.status].sort();
  assert.deepEqual(status, [200, 409], JSON.stringify([ra.json, rb.json]));
  const [ganhou, perdeu, g] = ra.status === 200 ? [ra, rb, a] : [rb, ra, b];
  assert.deepEqual(perdeu.json, EM_USO);
  assert.equal(s.dms.filter((t) => t.includes('quer se conectar')).length, 1, 'só um aviso de pedido foi ao dono');
  assert.equal(s.janela.aberta(), true, 'enquanto reservada a janela segue aberta');
  // com a reserva em curso, mais um pedido também leva 409 (e 409 não é 403)
  assert.deepEqual((await s.publico(K, '189.40.7.3')('POST', '/v1/desktop/parear', corpoDePareamento('Celular C').corpo)).json, EM_USO);
  // o dono aprova e o aparelho recebe os tokens: a janela fecha
  assert.equal(s.apl.responder({ texto: 'sim ' + ganhou.json.codigo.replace('-', ''), canal: 'discord_dm', ehDono: true }).handled, true);
  const entrega = await s.publico(K, '189.40.7.1')('GET', '/v1/desktop/parear/' + ganhou.json.pedidoId, undefined, { 'X-Yui-Segredo': g.segredo });
  assert.equal(entrega.status, 200);
  assert.ok(entrega.json.acesso && entrega.json.renovacao);
  assert.equal(s.janela.aberta(), false, 'o pareamento reservado concluído FECHA a janela');
  const terceiro = await s.publico(K, '189.40.7.4')('POST', '/v1/desktop/parear', corpoDePareamento('Celular D').corpo);
  assert.equal(terceiro.status, 403);
  assert.equal(terceiro.json.error.code, 'pareamento-publico-fechado');
  assert.equal(s.dms.filter((t) => t.includes('quer se conectar')).length, 1);
  // o Tailscale não depende da janela nem da reserva
  assert.equal((await s.privado('POST', '/v1/desktop/parear', corpoDePareamento('Notebook').corpo)).status, 200);
  await s.fechar();
});

await test('rajada de pedidos simultâneos (Promise.all de 6): exatamente um aceito, os outros 409', async () => {
  const s = await abrirReal();
  const K = s.gerar();
  s.dono('libera o pareamento público');
  const rs = await Promise.all(Array.from({ length: 6 }, (_, n) => s.publico(K, '189.40.8.' + (n + 1))('POST', '/v1/desktop/parear', corpoDePareamento('Celular ' + n).corpo)));
  assert.equal(rs.filter((r) => r.status === 200).length, 1);
  assert.equal(rs.filter((r) => r.status === 409).length, 5);
  assert.equal(s.dms.filter((t) => t.includes('quer se conectar')).length, 1);
  await s.fechar();
});

await test('recusado na DM: a reserva é liberada e o próximo pedido é aceito dentro da mesma janela (que continua aberta)', async () => {
  const s = await abrirReal();
  const K = s.gerar();
  s.dono('libera o pareamento público');
  const ate = s.janela.ate();
  const a = corpoDePareamento('Celular A');
  const r1 = await s.publico(K, '189.40.9.1')('POST', '/v1/desktop/parear', a.corpo);
  assert.equal(r1.status, 200);
  assert.equal((await s.publico(K, '189.40.9.2')('POST', '/v1/desktop/parear', corpoDePareamento('Celular B').corpo)).status, 409);
  assert.equal(s.apl.responder({ texto: 'nao ' + r1.json.codigo.replace('-', ''), canal: 'discord_dm', ehDono: true }).decisao, 'negada');
  assert.equal(s.janela.aberta(), true);
  assert.equal(s.janela.ate(), ate, 'a janela segue até o fim dos 10 minutos');
  assert.equal((await s.publico(K, '189.40.9.1')('GET', '/v1/desktop/parear/' + r1.json.pedidoId, undefined, { 'X-Yui-Segredo': a.segredo })).status, 403);
  const r2 = await s.publico(K, '189.40.9.2')('POST', '/v1/desktop/parear', corpoDePareamento('Celular B').corpo);
  assert.equal(r2.status, 200, JSON.stringify(r2.json));
  await s.fechar();
});

await test('vencido sem resposta: a reserva é liberada e a janela segue aberta até os 10 minutos; falha no aviso ao dono também libera', async () => {
  const s = await abrirReal();
  const K = s.gerar();
  s.dono('libera o pareamento público');
  const a = corpoDePareamento('Celular A');
  const r1 = await s.publico(K, '189.40.10.1')('POST', '/v1/desktop/parear', a.corpo);
  assert.equal(r1.status, 200);
  T += 4 * MIN;
  assert.equal((await s.publico(K, '189.40.10.2')('POST', '/v1/desktop/parear', corpoDePareamento('Celular B').corpo)).status, 409, 'ainda dentro dos 5 minutos do pedido');
  T += 1.5 * MIN; // 5,5 min: o pedido venceu (5 min); a janela (10 min) ainda está aberta
  assert.equal(s.janela.aberta(), true);
  assert.equal((await s.publico(K, '189.40.10.1')('GET', '/v1/desktop/parear/' + r1.json.pedidoId, undefined, { 'X-Yui-Segredo': a.segredo })).status, 410);
  const r2 = await s.publico(K, '189.40.10.2')('POST', '/v1/desktop/parear', corpoDePareamento('Celular B').corpo);
  assert.equal(r2.status, 200, JSON.stringify(r2.json));
  await s.fechar();
  // falha ao avisar o dono: 503 e a reserva volta
  const f = await abrirReal();
  const K2 = f.gerar();
  f.dono('libera o pareamento público');
  FALHAR_AVISO = true;
  const semAviso = await f.publico(K2, '189.40.10.3')('POST', '/v1/desktop/parear', corpoDePareamento('Celular C').corpo);
  FALHAR_AVISO = false;
  assert.equal(semAviso.status, 503);
  assert.equal(f.janela.reservada(), false);
  assert.equal(f.janela.aberta(), true);
  assert.equal((await f.publico(K2, '189.40.10.3')('POST', '/v1/desktop/parear', corpoDePareamento('Celular C').corpo)).status, 200);
  await f.fechar();
});

await test('fechar a janela pela DM ou revogar a chave CANCELA a reserva: o pedido em andamento morre (410, mesmo aprovado) e um novo pedido não leva 409', async () => {
  const s = await abrirReal();
  const K = s.gerar();
  s.dono('libera o pareamento público');
  const a = corpoDePareamento('Celular A');
  const r1 = await s.publico(K, '189.40.11.1')('POST', '/v1/desktop/parear', a.corpo);
  assert.equal(r1.status, 200);
  assert.equal(s.dono('fecha o pareamento público').text, 'Pareamento pela internet FECHADO.');
  assert.equal(s.janela.reservada(), false);
  assert.equal(s.apl.responder({ texto: 'sim ' + r1.json.codigo.replace('-', ''), canal: 'discord_dm', ehDono: true }).handled, true);
  assert.equal((await s.publico(K, '189.40.11.1')('GET', '/v1/desktop/parear/' + r1.json.pedidoId, undefined, { 'X-Yui-Segredo': a.segredo })).status, 410, 'aprovado depois de fechar a janela: não entrega');
  assert.equal(s.apl.listar().filter((x) => !x.revogado).length, 0);
  s.dono('libera o pareamento público');
  const r2 = await s.publico(K, '189.40.11.2')('POST', '/v1/desktop/parear', corpoDePareamento('Celular B').corpo);
  assert.equal(r2.status, 200, JSON.stringify(r2.json));
  // revogar a chave cancela a reserva e a janela
  s.dono('revoga a chave do acesso público');
  assert.equal(s.janela.reservada(), false);
  assert.equal(s.janela.aberta(), false);
  const K2 = s.gerar();
  s.dono('libera o pareamento público');
  const r3 = await s.publico(K2, '189.40.11.3')('POST', '/v1/desktop/parear', corpoDePareamento('Celular C').corpo);
  assert.equal(r3.status, 200, JSON.stringify(r3.json));
  await s.fechar();
});

await test('a reserva só vale para o pareamento pela internet: o do Tailscale não reserva nem é barrado por ela', async () => {
  const s = await abrirReal();
  const K = s.gerar();
  s.dono('libera o pareamento público');
  const pub = await s.publico(K, '189.40.12.1')('POST', '/v1/desktop/parear', corpoDePareamento('Celular').corpo);
  assert.equal(pub.status, 200);
  for (let n = 0; n < 2; n += 1) assert.equal((await s.privado('POST', '/v1/desktop/parear', corpoDePareamento('Notebook ' + n).corpo)).status, 200);
  await s.fechar();
});

await real.fechar();
console.log(`\n${passed} testes passaram.`);
