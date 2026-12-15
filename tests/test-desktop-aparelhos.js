// Testes do YUI DESKTOP v1, parte S1: APARELHO E TOKEN (src/core/desktop/aparelhos.js + ganchos do server.js). Contrato: DESKTOP_API_V1.md, seção 1.
// Servidor em 127.0.0.1:porta aleatória, DM e relógio são dublês, banco/auditoria em pasta temporária. Nada de Discord, Yui ou Google reais. Execução: npm run test:desktopaparelhos
import assert from 'assert';
import crypto from 'crypto';
import fs from 'fs';
import nodeHttp from 'http';
import os from 'os';
import path from 'path';

const raiz = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-aparelhos-'));
process.env.DATABASE_DIR = tmp;
process.env.YUI_AUDIT_FILE = path.join(tmp, 'audit.jsonl');
process.env.YUI_OWNER_ID = '111';
process.env.YUI_MEMORY_ENABLED = 'false';
process.env.LOG_LEVEL = 'error';
process.env.YUI_READ_ONLY = 'false';
delete process.env.AI_BASE_URL;
delete process.env.AI_BACKEND;
process.chdir(tmp);
process.on('exit', () => { try { process.chdir(raiz); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); } catch { /* inofensivo */ } });

const { createApiServer, parseTokens } = await import('../src/core/api/server.js');
const dk = await import('../src/core/orquestracao/desktopAutorizar.js');
const { criarAparelhos, nomeDoAparelho } = await import('../src/core/desktop/aparelhos.js');
const { criarAprovacoesDoDesktop } = await import('../src/core/orquestracao/desktopAprovacao.js');
const { createApprovalManager } = await import('../src/core/security/approvalManager.js');
const { createPolicyEngine } = await import('../src/core/security/policyEngine.js');
const { MATRIX } = await import('../src/core/security/permissionMatrix.js');

let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log(`  ✔ ${name}`); };

const DONO = 'token-do-dono-0123456789';
const MEMBRO = 'token-do-membro-0123456789';
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
let T = Date.parse('2026-11-29T12:00:00Z');
const MIN = 60_000;

async function abrir({ ligado = true, hook = null, nomeArquivo = `ap-${crypto.randomBytes(3).toString('hex')}.json`, guarda = false } = {}) {
  const dms = [];
  const arquivo = path.join(tmp, nomeArquivo);
  const aprov = createApprovalManager({ now: () => T, auditFn: () => {}, persistFile: null });
  const apl = criarAparelhos({ arquivo, agora: () => T, avisar: async (t) => { dms.push(t); }, aprovacoes: () => aprov, dono: () => '111' });
  // guarda: o autorizador com aprovações próprias (DM de mentira, código fixo) e a auditoria capturada em `linhas` (testes do guarda por aparelho)
  const linhas = [];
  const avisos = [];
  const ap = guarda ? criarAprovacoesDoDesktop({ aprovacoes: aprov, avisar: async (t) => { avisos.push(t); }, agora: () => T, gerarCodigo: () => 'K7QD' }) : null;
  const desktop = dk.criarAutorizadorDesktop({ env: ligado ? { YUI_DESKTOP: 'ativo' } : {}, raiz: 'D:/Projetos/Yui', gravar: (l) => { linhas.push(l); }, ...(ap ? { aprovacoes: ap } : {}) });
  const server = createApiServer({ tokens: parseTokens(`${DONO}=111,${MEMBRO}=222`), desktop, aparelhos: apl, rotasDoDesktop: hook, ownerId: '111' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const http = async (metodo, rota, { token = null, corpo, cab = {}, bruto } = {}) => {
    const res = await fetch(`${base}${rota}`, {
      method: metodo,
      headers: { ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...cab },
      body: bruto ?? (corpo !== undefined ? JSON.stringify(corpo) : undefined),
    });
    return { status: res.status, json: await res.json().catch(() => null), cab: res.headers };
  };
  // Pareia um aparelho inteiro: devolve { segredo, pedidoId, tokens }.
  const parear = async (nome = 'PC do Braga') => {
    const segredo = crypto.randomBytes(32).toString('hex');
    const r = await http('POST', '/v1/desktop/parear', { corpo: { aparelho: nome, plataforma: 'windows', segredoHash: sha(Buffer.from(segredo, 'hex')) } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const codigo = r.json.codigo.replace('-', '');
    const resp = apl.responder({ texto: `sim ${codigo}`, canal: 'discord_dm', ehDono: true });
    assert.equal(resp.handled, true);
    const g = await http('GET', `/v1/desktop/parear/${r.json.pedidoId}`, { cab: { 'X-Yui-Segredo': segredo } });
    assert.equal(g.status, 200, JSON.stringify(g.json));
    return { segredo, pedidoId: r.json.pedidoId, codigo, tokens: g.json };
  };
  return { http, apl, dms, arquivo, parear, aprov, server, base, linhas, avisos, ap, fechar: () => new Promise((r) => server.close(r)) };
}

console.log('Yui Desktop v1: aparelho e token');

await test('matriz: as linhas novas existem, sem `modifies` (o somente leitura não trava o dono)', () => {
  for (const a of ['desktop.parear', 'desktop.renovar', 'desktop.sair', 'desktop.aparelhos_listar', 'desktop.aparelhos_revogar']) {
    const linha = MATRIX.get(a);
    assert.ok(linha, a);
    assert.equal(linha.modifies, false, a);
  }
  const motor = createPolicyEngine({ env: { YUI_POLICY_MODE: 'enforce' }, readOnly: () => true, auditFn: () => {} });
  assert.equal(motor.evaluate({ action: 'desktop.sair', role: 'OWNER', origin: 'REMOTE' }).decision, 'AUTO');
  assert.equal(motor.evaluate({ action: 'desktop.aparelhos_revogar', role: 'OWNER', origin: 'DISCORD_DM' }).decision, 'AUTO');
  assert.equal(motor.evaluate({ action: 'desktop.aparelhos_listar', role: 'MEMBER', origin: 'REMOTE' }).decision, 'DENY', 'só o dono lista');
  assert.equal(motor.evaluate({ action: 'desktop.sair', role: 'MEMBER', origin: 'REMOTE' }).decision, 'DENY', 'só o dono usa o desktop');
});

await test('nome do aparelho: sem markdown, menção nem quebra de linha (vai na DM)', () => {
  assert.equal(nomeDoAparelho('PC **do** @everyone\n`x`'), 'PC do everyone x');
  assert.equal(nomeDoAparelho('a'.repeat(61)), null);
  assert.equal(nomeDoAparelho('***'), null);
  assert.equal(nomeDoAparelho(42), null);
});

const s = await abrir();
let par;

await test('pareamento feliz: pedido, DM com o código, "sim CÓDIGO", tokens entregues UMA vez', async () => {
  const segredo = crypto.randomBytes(32).toString('hex');
  const r = await s.http('POST', '/v1/desktop/parear', { corpo: { aparelho: 'PC do Braga', plataforma: 'windows', segredoHash: sha(Buffer.from(segredo, 'hex')) } });
  assert.equal(r.status, 200);
  assert.match(r.json.pedidoId, /^[0-9a-f-]{36}$/);
  assert.match(r.json.codigo, /^\d{3}-\d{3}$/);
  assert.equal(r.json.expiraEmSegundos, 300);
  const codigo = r.json.codigo.replace('-', '');
  assert.equal(s.dms.length, 1);
  assert.ok(s.dms[0].includes('**PC do Braga**') && s.dms[0].includes(r.json.codigo) && s.dms[0].includes(`**sim ${codigo}**`) && s.dms[0].includes('5 minutos'), s.dms[0]);
  const url = `/v1/desktop/parear/${r.json.pedidoId}`;
  const pendente = await s.http('GET', url, { cab: { 'X-Yui-Segredo': segredo } });
  assert.equal(pendente.status, 202);
  assert.equal(pendente.json.estado, 'pendente');
  // "sim" sem o código, ou de outro canal/pessoa, não aprova
  assert.equal(s.apl.responder({ texto: 'sim', canal: 'discord_dm', ehDono: true }).handled, false);
  assert.equal(s.apl.responder({ texto: `sim ${codigo}`, canal: 'discord_dm', ehDono: false }).handled, false);
  assert.equal(s.apl.responder({ texto: `sim ${codigo}`, canal: 'app', ehDono: true }).handled, false, 'o chat do app não aprova o pareamento');
  assert.equal((await s.http('GET', url, { cab: { 'X-Yui-Segredo': segredo } })).status, 202);
  // código de outro pedido não aprova este
  assert.equal(s.apl.responder({ texto: 'sim 000000', canal: 'discord_dm', ehDono: true }).handled, false);
  const ok = s.apl.responder({ texto: `Sim ${r.json.codigo}`, canal: 'discord_dm', ehDono: true });
  assert.equal(ok.handled, true);
  assert.equal(ok.decisao, 'aprovada');
  const g = await s.http('GET', url, { cab: { 'X-Yui-Segredo': segredo } });
  assert.equal(g.status, 200);
  assert.equal(g.json.estado, 'aprovado');
  assert.match(g.json.aparelhoId, /^[0-9a-f]{8}$/);
  assert.match(g.json.acesso, /^ydk_a_[A-Za-z0-9_-]{43}$/);
  assert.match(g.json.renovacao, /^ydk_r_[A-Za-z0-9_-]{43}$/);
  assert.equal(new Date(g.json.acessoExpiraEm).getTime(), T + 15 * MIN);
  assert.equal(new Date(g.json.renovacaoExpiraEm).getTime(), T + 30 * 24 * 60 * MIN);
  par = { segredo, ...g.json };
  const outra = await s.http('GET', url, { cab: { 'X-Yui-Segredo': segredo } });
  assert.equal(outra.status, 410, 'os tokens saem UMA vez');
  assert.equal(outra.json.error.code, 'pareamento-expirado');
  assert.ok(!JSON.stringify(outra.json).includes('ydk_'));
});

await test('pareamento: segredo errado, ausente e pedido desconhecido têm a MESMA resposta (401)', async () => {
  const segredo = crypto.randomBytes(32).toString('hex');
  const r = await s.http('POST', '/v1/desktop/parear', { corpo: { aparelho: 'Outro', plataforma: 'windows', segredoHash: sha(Buffer.from(segredo, 'hex')) } });
  const url = `/v1/desktop/parear/${r.json.pedidoId}`;
  const errado = await s.http('GET', url, { cab: { 'X-Yui-Segredo': crypto.randomBytes(32).toString('hex') } });
  const ausente = await s.http('GET', url);
  const lixo = await s.http('GET', url, { cab: { 'X-Yui-Segredo': 'xyz' } });
  const desconhecido = await s.http('GET', `/v1/desktop/parear/${crypto.randomUUID()}`, { cab: { 'X-Yui-Segredo': segredo } });
  for (const x of [errado, ausente, lixo, desconhecido]) {
    assert.equal(x.status, 401);
    assert.equal(x.json.error.code, 'aparelho-nao-autorizado');
  }
  // o sha256 do texto hex também confere (o contrato diz "sha256 hex do segredo")
  const seg2 = crypto.randomBytes(32).toString('hex');
  const r2 = await s.http('POST', '/v1/desktop/parear', { corpo: { aparelho: 'Texto', plataforma: 'windows', segredoHash: sha(seg2) } });
  assert.equal((await s.http('GET', `/v1/desktop/parear/${r2.json.pedidoId}`, { cab: { 'X-Yui-Segredo': seg2 } })).status, 202);
});

await test('pareamento: o dono recusa ("não CÓDIGO") e o pedido vira 403 pareamento-negado', async () => {
  const x = await abrir();
  const segredo = crypto.randomBytes(32).toString('hex');
  const r = await x.http('POST', '/v1/desktop/parear', { corpo: { aparelho: 'Intruso', plataforma: 'windows', segredoHash: sha(Buffer.from(segredo, 'hex')) } });
  const resp = x.apl.responder({ texto: `não ${r.json.codigo}`, canal: 'discord_dm', ehDono: true });
  assert.equal(resp.decisao, 'negada');
  const g = await x.http('GET', `/v1/desktop/parear/${r.json.pedidoId}`, { cab: { 'X-Yui-Segredo': segredo } });
  assert.equal(g.status, 403);
  assert.equal(g.json.error.code, 'pareamento-negado');
  // palavra ambígua com o código NEGA (como o "ok K7QD" do desktopAprovacao)
  const r2 = await x.http('POST', '/v1/desktop/parear', { corpo: { aparelho: 'Dois', plataforma: 'windows', segredoHash: sha('b'.repeat(64)) } });
  assert.equal(x.apl.responder({ texto: `ok ${r2.json.codigo}`, canal: 'discord_dm', ehDono: true }).decisao, 'negada');
  await x.fechar();
});

await test('pareamento: passou de 5 minutos = 410 pareamento-expirado (e o "sim" tardio não aprova)', async () => {
  const x = await abrir();
  const segredo = crypto.randomBytes(32).toString('hex');
  const r = await x.http('POST', '/v1/desktop/parear', { corpo: { aparelho: 'Lento', plataforma: 'windows', segredoHash: sha(Buffer.from(segredo, 'hex')) } });
  T += 5 * MIN + 1000;
  const g = await x.http('GET', `/v1/desktop/parear/${r.json.pedidoId}`, { cab: { 'X-Yui-Segredo': segredo } });
  assert.equal(g.status, 410);
  assert.equal(g.json.error.code, 'pareamento-expirado');
  assert.equal(x.apl.responder({ texto: `sim ${r.json.codigo}`, canal: 'discord_dm', ehDono: true }).handled, false);
  assert.equal(x.apl.listar().length, 0);
  await x.fechar();
});

await test('pareamento: entrada inválida = 400 entrada-invalida; sem DM não cria pedido (503)', async () => {
  const x = await abrir();
  const bom = { aparelho: 'PC', plataforma: 'windows', segredoHash: sha('a') };
  for (const mau of [{}, { ...bom, aparelho: '' }, { ...bom, aparelho: 'x'.repeat(61) }, { ...bom, plataforma: 'Win dows!' }, { ...bom, segredoHash: 'curto' }, { ...bom, segredoHash: 'Z'.repeat(64) }]) {
    const r = await x.http('POST', '/v1/desktop/parear', { corpo: mau });
    assert.equal(r.status, 400, JSON.stringify(mau));
    assert.equal(r.json.error.code, 'entrada-invalida');
  }
  assert.equal(x.dms.length, 0);
  await x.fechar();
  const semDm = criarAparelhos({ arquivo: path.join(tmp, 'sem-dm.json'), agora: () => T, avisar: async () => { throw new Error('sem DM'); }, aprovacoes: () => createApprovalManager({ now: () => T, auditFn: () => {}, persistFile: null }), dono: () => '111' });
  const r = await semDm.pedirPareamento({ corpo: bom, origem: 'x' });
  assert.equal(r.status, 503);
  assert.equal(r.body.error.code, 'aviso-indisponivel');
});

await test('pareamento: freio por origem, 5 por hora (o 6º = 429 muitas-requisicoes com Retry-After)', async () => {
  const x = await abrir();
  const corpo = (i) => ({ aparelho: `PC ${i}`, plataforma: 'windows', segredoHash: sha(`seg${i}`) });
  for (let i = 0; i < 5; i += 1) {
    const ok = await x.http('POST', '/v1/desktop/parear', { corpo: corpo(i) });
    assert.equal(ok.status, 200);
    x.apl.responder({ texto: `não ${ok.json.codigo}`, canal: 'discord_dm', ehDono: true }); // recusa para liberar a vaga de pendente (teto de 3 ao mesmo tempo)
  }
  const r = await x.http('POST', '/v1/desktop/parear', { corpo: corpo(6) });
  assert.equal(r.status, 429);
  assert.equal(r.json.error.code, 'muitas-requisicoes');
  assert.ok(Number(r.cab.get('retry-after')) > 0);
  assert.equal(x.dms.length, 5, 'o pedido barrado não manda DM');
  T += 61 * MIN;
  assert.equal((await x.http('POST', '/v1/desktop/parear', { corpo: corpo(7) })).status, 200, 'passada a hora, volta');
  await x.fechar();
});

await test('acesso: o token do aparelho autentica em /v1/desktop/*, o ctx traz principal e canal do SERVIDOR (e o corpo não muda nada)', async () => {
  const visto = [];
  const x = await abrir({ hook: async ({ ctx, res, send, route, readJson, req }) => {
    if (route !== 'POST /v1/desktop/eco') return false;
    const corpo = await readJson(req);
    visto.push({ ctx, corpo });
    send(res, 200, { ok: true });
    return true;
  } });
  const p = await x.parear();
  const r = await x.http('POST', '/v1/desktop/eco', { token: p.tokens.acesso, corpo: { userId: '999', canal: 'discord', principal: { tipo: 'x' } } });
  assert.equal(r.status, 200);
  assert.equal(visto.length, 1);
  const { ctx } = visto[0];
  assert.deepEqual({ ...ctx.principal }, { tipo: 'aparelho', aparelhoId: p.tokens.aparelhoId, userId: '111' });
  assert.equal(ctx.canal, 'desktop:owner');
  assert.equal(ctx.userId, '111');
  assert.equal(ctx.role, 'OWNER');
  assert.ok(Object.isFrozen(ctx));
  // rota do desktop sem tratador: 404 no formato do contrato, só depois de autenticar
  const naoAchou = await x.http('GET', '/v1/desktop/nada', { token: p.tokens.acesso });
  assert.equal(naoAchou.status, 404);
  assert.equal(naoAchou.json.error.code, 'rota-nao-encontrada');
  // sem token = 401; com o token do dono (não de aparelho) = 403 escopo-negado
  const sem = await x.http('POST', '/v1/desktop/eco', { corpo: {} });
  assert.equal(sem.status, 401);
  assert.equal(sem.json.error.code, 'aparelho-nao-autorizado');
  const dono = await x.http('POST', '/v1/desktop/eco', { token: DONO, corpo: {} });
  assert.equal(dono.status, 403);
  assert.equal(dono.json.error.code, 'escopo-negado');
  const falso = await x.http('POST', '/v1/desktop/eco', { token: `ydk_a_${'A'.repeat(43)}`, corpo: {} });
  assert.equal(falso.status, 401);
  assert.equal(visto.length, 1);
  await x.fechar();
});

await test('escopo: o token de aparelho em rota FORA do desktop = 403 escopo-negado (inclusive autorizar, autorizacao e aparelhos)', async () => {
  for (const [m, rota] of [['GET', '/v1/me'], ['GET', '/v1/admin/overview'], ['POST', '/v1/chat'], ['POST', '/v1/agent'], ['GET', '/v1/health/x'], ['POST', '/v1/desktop/autorizar'], ['GET', `/v1/desktop/autorizacao/${crypto.randomUUID()}`], ['GET', '/v1/desktop/aparelhos'], ['DELETE', `/v1/desktop/aparelhos/${par.aparelhoId}`], ['POST', '/v1/auth/logout']]) {
    const r = await s.http(m, rota, { token: par.acesso, corpo: m === 'POST' ? {} : undefined });
    assert.equal(r.status, 403, `${m} ${rota}`);
    assert.equal(r.json.error.code, 'escopo-negado', `${m} ${rota}`);
  }
  // o token de renovação nunca autentica rota nenhuma
  assert.equal((await s.http('GET', '/v1/me', { token: par.renovacao })).status, 401);
  assert.equal((await s.http('POST', '/v1/desktop/sair', { token: par.renovacao, corpo: {} })).status, 403);
  // e o token do dono segue funcionando onde sempre funcionou
  assert.equal((await s.http('GET', '/v1/me', { token: DONO })).status, 200);
});

await test('renovação: gira a cada uso (a antiga deixa de valer; a nova acesso funciona)', async () => {
  T += 5 * MIN;
  const r = await s.http('POST', '/v1/desktop/token', { corpo: { renovacao: par.renovacao } });
  assert.equal(r.status, 200);
  assert.match(r.json.acesso, /^ydk_a_/);
  assert.match(r.json.renovacao, /^ydk_r_/);
  assert.notEqual(r.json.renovacao, par.renovacao);
  assert.notEqual(r.json.acesso, par.acesso);
  assert.equal(new Date(r.json.acessoExpiraEm).getTime(), T + 15 * MIN);
  assert.equal((await s.http('GET', '/v1/desktop/nada', { token: r.json.acesso })).status, 404, 'o novo acesso autentica (404 = passou da autenticação)');
  par.velha = par.renovacao;
  par.acessoVelho = par.acesso;
  Object.assign(par, r.json);
  // a renovação gira de novo, em cadeia
  const r2 = await s.http('POST', '/v1/desktop/token', { corpo: { renovacao: par.renovacao } });
  assert.equal(r2.status, 200);
  par.penultima = par.renovacao;
  Object.assign(par, r2.json);
});

await test('renovação: entrada inválida (400) e renovação desconhecida (401), sem tocar no aparelho', async () => {
  assert.equal((await s.http('POST', '/v1/desktop/token', { corpo: {} })).status, 400);
  assert.equal((await s.http('POST', '/v1/desktop/token', { corpo: { renovacao: 'ydk_r_curto' } })).status, 400);
  const r = await s.http('POST', '/v1/desktop/token', { corpo: { renovacao: `ydk_r_${'B'.repeat(43)}` } });
  assert.equal(r.status, 401);
  assert.equal(r.json.error.code, 'aparelho-nao-autorizado');
  assert.equal((await s.http('POST', '/v1/desktop/token', { corpo: { renovacao: par.acesso } })).status, 400, 'o token de acesso não renova');
  assert.equal(s.apl.listar().find((a) => a.id === par.aparelhoId).revogado, false);
});

await test('renovação REUTILIZADA: 401 renovacao-reutilizada, a família cai, o dono é avisado e há auditoria', async () => {
  const antes = s.dms.length;
  const r = await s.http('POST', '/v1/desktop/token', { corpo: { renovacao: par.velha } });
  assert.equal(r.status, 401);
  assert.equal(r.json.error.code, 'renovacao-reutilizada');
  await new Promise((ok) => setTimeout(ok, 30));
  assert.equal(s.dms.length, antes + 1);
  assert.ok(s.dms.at(-1).includes('PC do Braga') && /DE NOVO/.test(s.dms.at(-1)));
  // a renovação atual (a legítima) e o acesso atual também caíram
  const legit = await s.http('POST', '/v1/desktop/token', { corpo: { renovacao: par.renovacao } });
  assert.equal(legit.status, 401);
  assert.equal(legit.json.error.code, 'aparelho-nao-autorizado');
  assert.equal((await s.http('GET', '/v1/desktop/nada', { token: par.acesso })).status, 401);
  assert.equal(s.apl.listar().find((a) => a.id === par.aparelhoId).revogado, true);
  assert.ok(fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8').includes('desktop.token.reutilizado'));
});

await test('acesso vencido (15 min) = 401; renovação ainda dentro dos 30 dias renova; vencida (30 dias) = 401', async () => {
  const x = await abrir();
  const p = await x.parear('Notebook');
  assert.equal((await x.http('GET', '/v1/desktop/nada', { token: p.tokens.acesso })).status, 404);
  T += 15 * MIN + 1000;
  const vencido = await x.http('GET', '/v1/desktop/nada', { token: p.tokens.acesso });
  assert.equal(vencido.status, 401);
  assert.equal(vencido.json.error.code, 'aparelho-nao-autorizado');
  const r = await x.http('POST', '/v1/desktop/token', { corpo: { renovacao: p.tokens.renovacao } });
  assert.equal(r.status, 200);
  assert.equal((await x.http('GET', '/v1/desktop/nada', { token: r.json.acesso })).status, 404);
  T += 30 * 24 * 60 * MIN + 1000;
  const longe = await x.http('POST', '/v1/desktop/token', { corpo: { renovacao: r.json.renovacao } });
  assert.equal(longe.status, 401);
  assert.equal(longe.json.error.code, 'aparelho-nao-autorizado');
  await x.fechar();
});

await test('sair: o aparelho se revoga (o token cai na hora) e continua na lista como revogado', async () => {
  const x = await abrir();
  const p = await x.parear('Para sair');
  assert.equal((await x.http('POST', '/v1/desktop/sair', { token: p.tokens.acesso, corpo: {} })).status, 200);
  assert.equal((await x.http('POST', '/v1/desktop/sair', { token: p.tokens.acesso, corpo: {} })).status, 401);
  assert.equal((await x.http('POST', '/v1/desktop/token', { corpo: { renovacao: p.tokens.renovacao } })).status, 401);
  const lista = await x.http('GET', '/v1/desktop/aparelhos', { token: DONO });
  assert.equal(lista.json.find((a) => a.id === p.tokens.aparelhoId).revogado, true);
  await x.fechar();
});

await test('aparelhos pela API: o dono lista e revoga; membro, sem token e token de aparelho não', async () => {
  const x = await abrir();
  const a = await x.parear('Desktop A');
  T += 1000; // a lista sai pela data de criação: no mesmo instante a ordem dependeria do id sorteado
  const b = await x.parear('Desktop B');
  const lista = await x.http('GET', '/v1/desktop/aparelhos', { token: DONO });
  assert.equal(lista.status, 200);
  assert.ok(Array.isArray(lista.json));
  assert.equal(lista.json.length, 2);
  for (const ap of lista.json) assert.deepEqual(Object.keys(ap).sort(), ['criadoEm', 'id', 'nome', 'plataforma', 'revogado', 'ultimoUsoEm']);
  assert.deepEqual(lista.json.map((v) => v.nome), ['Desktop A', 'Desktop B']);
  assert.equal((await x.http('GET', '/v1/desktop/aparelhos', { token: MEMBRO })).status, 403);
  assert.equal((await x.http('GET', '/v1/desktop/aparelhos')).status, 401);
  assert.equal((await x.http('DELETE', `/v1/desktop/aparelhos/${a.tokens.aparelhoId}`, { token: MEMBRO })).status, 403);
  assert.equal((await x.http('DELETE', `/v1/desktop/aparelhos/${a.tokens.aparelhoId}`, { token: b.tokens.acesso })).status, 403, 'aparelho não revoga aparelho pela API do dono');
  assert.equal((await x.http('DELETE', '/v1/desktop/aparelhos/naoexiste', { token: DONO })).status, 404);
  const r = await x.http('DELETE', `/v1/desktop/aparelhos/${a.tokens.aparelhoId}`, { token: DONO });
  assert.equal(r.status, 200);
  assert.equal((await x.http('GET', '/v1/desktop/nada', { token: a.tokens.acesso })).status, 401, 'aparelho revogado = 401, imediato');
  assert.equal((await x.http('GET', '/v1/desktop/nada', { token: b.tokens.acesso })).status, 404, 'o outro segue valendo');
  assert.equal((await x.http('POST', '/v1/desktop/token', { corpo: { renovacao: a.tokens.renovacao } })).status, 401);
  await x.fechar();
});

await test('aparelhos pela DM do dono: "meus aparelhos do desktop" lista e "revoga o aparelho <nome ou id>" revoga', async () => {
  const x = await abrir();
  const a = await x.parear('Notebook Sala');
  const b = await x.parear('Notebook Quarto');
  const dm = (texto, extra = {}) => x.apl.responder({ texto, canal: 'discord_dm', ehDono: true, ...extra });
  const l = dm('meus aparelhos do desktop');
  assert.equal(l.handled, true);
  assert.ok(l.text.includes('Notebook Sala') && l.text.includes('Notebook Quarto') && l.text.includes(a.tokens.aparelhoId));
  assert.equal(dm('Meus aparelhos do desktop?').handled, true);
  // só o dono, só na DM
  assert.equal(dm('meus aparelhos do desktop', { ehDono: false }).handled, false);
  assert.equal(dm('meus aparelhos do desktop', { canal: 'guild' }).handled, false);
  // conversa comum não é comando
  assert.equal(dm('quais aparelhos você recomenda para desenhar?').handled, false);
  // nome ambíguo pede o id
  const amb = dm('revoga o aparelho notebook');
  assert.equal(amb.handled, true);
  assert.ok(/Mais de um/.test(amb.text) && amb.text.includes(a.tokens.aparelhoId) && amb.text.includes(b.tokens.aparelhoId));
  assert.equal(x.apl.listar().filter((v) => !v.revogado).length, 2, 'ambíguo não revoga nada');
  const porNome = dm('revoga o aparelho Notebook Sala');
  assert.ok(/desconectado/.test(porNome.text));
  assert.equal((await x.http('GET', '/v1/desktop/nada', { token: a.tokens.acesso })).status, 401);
  const porId = dm(`revoga o aparelho ${b.tokens.aparelhoId}`);
  assert.ok(/desconectado/.test(porId.text));
  assert.equal((await x.http('GET', '/v1/desktop/nada', { token: b.tokens.acesso })).status, 401);
  assert.ok(/Nenhum aparelho/.test(dm('meus aparelhos do desktop').text));
  assert.ok(/Não achei/.test(dm('revoga o aparelho fantasma').text));
  // o mesmo gancho pelo responder da aprovação do Desktop (o que o bot chama)
  const ap = criarAprovacoesDoDesktop({ aprovacoes: createApprovalManager({ now: () => T, auditFn: () => {}, persistFile: null }) });
  ap.registrarResposta(x.apl.responder);
  assert.equal(ap.responder({ texto: 'meus aparelhos do desktop', canal: 'discord_dm', ehDono: true }).handled, true);
  assert.equal(ap.responder({ texto: 'bom dia', canal: 'discord_dm', ehDono: true }).handled, false);
  await x.fechar();
});

await test('DM: o pareamento também se aprova pelo responder da aprovação do Desktop ("sim 123456"), sem atrapalhar o "sim K7QD" dele', async () => {
  const x = await abrir();
  const ap = criarAprovacoesDoDesktop({ aprovacoes: createApprovalManager({ now: () => T, auditFn: () => {}, persistFile: null }) });
  ap.registrarResposta(x.apl.responder);
  const segredo = crypto.randomBytes(32).toString('hex');
  const r = await x.http('POST', '/v1/desktop/parear', { corpo: { aparelho: 'Via DM', plataforma: 'windows', segredoHash: sha(Buffer.from(segredo, 'hex')) } });
  const resp = ap.responder({ texto: `sim ${r.json.codigo}`, canal: 'discord_dm', ehDono: true });
  assert.equal(resp.decisao, 'aprovada');
  assert.equal((await x.http('GET', `/v1/desktop/parear/${r.json.pedidoId}`, { cab: { 'X-Yui-Segredo': segredo } })).status, 200);
  assert.equal(ap.responder({ texto: 'sim K7QD', canal: 'discord_dm', ehDono: true }).handled, false);
  await x.fechar();
});

await test('YUI_DESKTOP off: tudo em /v1/desktop/* é 404 desktop-desligado, antes de autenticar', async () => {
  const x = await abrir({ ligado: false });
  for (const [m, rota] of [['POST', '/v1/desktop/parear'], ['GET', `/v1/desktop/parear/${crypto.randomUUID()}`], ['POST', '/v1/desktop/token'], ['POST', '/v1/desktop/sair'], ['GET', '/v1/desktop/aparelhos'], ['DELETE', '/v1/desktop/aparelhos/abc'], ['GET', '/v1/desktop/resumo']]) {
    for (const token of [null, DONO, MEMBRO]) {
      const r = await x.http(m, rota, { token, corpo: m === 'POST' ? {} : undefined });
      assert.equal(r.status, 404, `${m} ${rota}`);
      assert.equal(r.json.error.code, 'desktop-desligado');
    }
  }
  assert.equal(x.dms.length, 0);
  assert.equal(fs.existsSync(x.arquivo), false);
  await x.fechar();
});

await test('política em enforce + somente leitura: parear, renovar, sair, listar e revogar continuam funcionando para o dono', async () => {
  const antes = { m: process.env.YUI_POLICY_MODE, r: process.env.YUI_READ_ONLY };
  process.env.YUI_POLICY_MODE = 'enforce';
  process.env.YUI_READ_ONLY = 'true';
  try {
    const x = await abrir();
    const p = await x.parear('Somente leitura');
    assert.equal((await x.http('GET', '/v1/desktop/aparelhos', { token: DONO })).status, 200);
    const r = await x.http('POST', '/v1/desktop/token', { corpo: { renovacao: p.tokens.renovacao } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal((await x.http('POST', '/v1/desktop/sair', { token: r.json.acesso, corpo: {} })).status, 200);
    const q = await x.parear('Segundo');
    assert.equal((await x.http('DELETE', `/v1/desktop/aparelhos/${q.tokens.aparelhoId}`, { token: DONO })).status, 200);
    assert.equal((await x.http('GET', '/v1/desktop/aparelhos', { token: MEMBRO })).status, 403);
    await x.fechar();
  } finally {
    for (const [k, v] of [['YUI_POLICY_MODE', antes.m], ['YUI_READ_ONLY', antes.r]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

await test('disco e auditoria: só hashes (nenhum token, segredo ou renovação em claro)', async () => {
  const x = await abrir();
  const p = await x.parear('Cofre');
  const r = await x.http('POST', '/v1/desktop/token', { corpo: { renovacao: p.tokens.renovacao } });
  await x.http('POST', '/v1/desktop/token', { corpo: { renovacao: p.tokens.renovacao } }); // reuso
  const arquivo = fs.readFileSync(x.arquivo, 'utf8');
  const auditoria = fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8');
  const todos = [p.tokens.acesso, p.tokens.renovacao, r.json.acesso, r.json.renovacao, p.segredo];
  for (const t of todos) {
    assert.ok(!arquivo.includes(t), 'token em claro no arquivo');
    assert.ok(!auditoria.includes(t), 'token em claro na auditoria');
  }
  // o arquivo é o esperado: hashes sha256 de 64 hex (do disco, ainda do aparelho antes do reuso, já revogado)
  const j = JSON.parse(arquivo);
  assert.ok(Object.keys(j.aparelhos).includes(p.tokens.aparelhoId));
  assert.ok(!arquivo.includes('ydk_'), 'nem o prefixo dos tokens');
  assert.ok(auditoria.includes('desktop.parear.entregue') && auditoria.includes('desktop.token.renovado'));
  assert.ok(!auditoria.includes('segredoHash'));
  // arquivo e hashes: depois de uma renovação normal (sem reuso) os hashes dos tokens vigentes estão lá
  const y = await abrir();
  const q = await y.parear('Hashes');
  const a = JSON.parse(fs.readFileSync(y.arquivo, 'utf8'));
  assert.ok(a.acessos[sha(q.tokens.acesso)], 'hash do acesso');
  assert.ok(a.renovacoes[sha(q.tokens.renovacao)], 'hash da renovação');
  assert.ok(!fs.readdirSync(tmp).some((f) => f.endsWith('.tmp')), 'gravação atômica não deixa .tmp');
  await x.fechar(); await y.fechar();
});

await test('persistência: o serviço lê o arquivo de novo (o aparelho sobrevive a um reinício; arquivo ilegível nega tudo)', async () => {
  const x = await abrir();
  const p = await x.parear('Persistente');
  const depois = criarAparelhos({ arquivo: x.arquivo, agora: () => T, avisar: async () => {}, aprovacoes: () => x.aprov, dono: () => '111' });
  const auth = depois.autenticarAparelho({ headers: { authorization: `Bearer ${p.tokens.acesso}` } });
  assert.equal(auth.ok, true);
  assert.deepEqual(auth.principal, { tipo: 'aparelho', aparelhoId: p.tokens.aparelhoId, userId: '111' });
  fs.writeFileSync(x.arquivo, '{ isto não é json');
  const quebrado = criarAparelhos({ arquivo: x.arquivo, agora: () => T, avisar: async () => {}, aprovacoes: () => x.aprov, dono: () => '111' });
  assert.equal(quebrado.autenticarAparelho({ headers: { authorization: `Bearer ${p.tokens.acesso}` } }).ok, false);
  // e se o dono mudou, o aparelho antigo não vale
  const outroDono = criarAparelhos({ arquivo: path.join(tmp, 'x2.json'), agora: () => T, avisar: async () => {}, aprovacoes: () => x.aprov, dono: () => '' });
  assert.equal(outroDono.autenticarAparelho({ headers: {} }).ok, false);
  await x.fechar();
});

await test('origem: com o proxy local vale o ÚLTIMO valor do X-Forwarded-For (o primeiro o cliente forja); a DM diz origem e plataforma', async () => {
  const x = await abrir();
  const corpo = (i) => ({ aparelho: `PC ${i}`, plataforma: 'windows', segredoHash: sha(`orig${i}`) });
  const r = await x.http('POST', '/v1/desktop/parear', { corpo: corpo(0), cab: { 'X-Forwarded-For': '6.6.6.6, 100.64.0.7' } });
  assert.equal(r.status, 200);
  assert.match(x.dms.at(-1), /Origem: 100\.64\.0\.7 · plataforma: windows/);
  assert.ok(!x.dms.at(-1).includes('6.6.6.6'));
  x.apl.responder({ texto: `não ${r.json.codigo}`, canal: 'discord_dm', ehDono: true });
  // forjar o primeiro valor não escapa do freio por origem (5 por hora)
  for (let i = 1; i < 5; i += 1) {
    const ok = await x.http('POST', '/v1/desktop/parear', { corpo: corpo(i), cab: { 'X-Forwarded-For': `10.0.0.${i}, 100.64.0.7` } });
    assert.equal(ok.status, 200);
    x.apl.responder({ texto: `não ${ok.json.codigo}`, canal: 'discord_dm', ehDono: true });
  }
  assert.equal((await x.http('POST', '/v1/desktop/parear', { corpo: corpo(9), cab: { 'X-Forwarded-For': '10.0.0.99, 100.64.0.7' } })).status, 429);
  await x.fechar();
});

await test('pareamento: teto GLOBAL (10 por hora, qualquer origem) e no máximo 3 pendentes ao mesmo tempo', async () => {
  const x = await abrir();
  const corpo = (i) => ({ aparelho: `PC ${i}`, plataforma: 'windows', segredoHash: sha(`glob${i}`) });
  const pedir = (i) => x.apl.pedirPareamento({ corpo: corpo(i), origem: `fwd:9.9.9.${i}` });
  const nega = (r) => x.apl.responder({ texto: `não ${r.body.codigo.replace('-', '')}`, canal: 'discord_dm', ehDono: true });
  const pend = [];
  for (let i = 0; i < 3; i += 1) { const r = await pedir(i); assert.equal(r.status, 200); pend.push(r); }
  assert.match(x.dms.at(-1), /3 pedidos de pareamento pendentes: confira o código no app antes de aprovar/);
  assert.ok(!/pendentes/.test(x.dms[0]), 'o primeiro pedido não tem aviso de pendentes');
  const quarto = await pedir(3);
  assert.equal(quarto.status, 429, 'o 4º pendente, de outra origem, é barrado');
  assert.equal(quarto.body.error.code, 'muitas-requisicoes');
  for (const r of pend) nega(r);
  for (let i = 3; i < 10; i += 1) { const r = await pedir(i); assert.equal(r.status, 200, `pedido ${i}`); nega(r); }
  const onze = await pedir(10);
  assert.equal(onze.status, 429, 'o 11º na hora, de origem nova, é barrado pelo teto global');
  assert.ok(onze.retryAfter > 0);
  T += 61 * MIN;
  assert.equal((await pedir(11)).status, 200, 'passada a hora, volta');
  await x.fechar();
});

await test('pareamento: exige Content-Type application/json (415 entrada-invalida, sem criar pedido nem DM)', async () => {
  const x = await abrir();
  const corpo = JSON.stringify({ aparelho: 'Web', plataforma: 'windows', segredoHash: sha('web') });
  for (const tipo of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data']) {
    const r = await x.http('POST', '/v1/desktop/parear', { cab: { 'Content-Type': tipo }, bruto: corpo });
    assert.equal(r.status, 415, tipo);
    assert.equal(r.json.error.code, 'entrada-invalida');
  }
  assert.equal(x.dms.length, 0);
  const ok = await x.http('POST', '/v1/desktop/parear', { cab: { 'Content-Type': 'application/json; charset=utf-8' }, bruto: corpo });
  assert.equal(ok.status, 200, 'application/json com charset passa');
  await x.fechar();
});

await test('DM de pareamento: o nome do aparelho não forma link (ponto seguido de letra vira espaço)', () => {
  assert.equal(nomeDoAparelho('evil.com'), 'evil com');
  assert.equal(nomeDoAparelho('PC.do.Braga'), 'PC do Braga');
  assert.equal(nomeDoAparelho('a..b.c'), 'a b c');
  assert.equal(nomeDoAparelho('Notebook v1.2'), 'Notebook v1.2', 'ponto entre números fica');
  assert.equal(nomeDoAparelho('Casa.'), 'Casa.');
  assert.ok(!/\.\p{L}/u.test(nomeDoAparelho('x.y.z.example.org')));
});

await test('renovação: apaga os tokens de ACESSO anteriores do aparelho (só o acesso novo vale)', async () => {
  const x = await abrir();
  const p = await x.parear('Giro');
  assert.equal((await x.http('GET', '/v1/desktop/nada', { token: p.tokens.acesso })).status, 404);
  T += MIN;
  const r = await x.http('POST', '/v1/desktop/token', { corpo: { renovacao: p.tokens.renovacao } });
  assert.equal(r.status, 200);
  assert.equal((await x.http('GET', '/v1/desktop/nada', { token: p.tokens.acesso })).status, 401, 'o acesso anterior (ainda dentro dos 15 min) deixou de valer');
  assert.equal((await x.http('GET', '/v1/desktop/nada', { token: r.json.acesso })).status, 404, 'o novo vale');
  const arq = JSON.parse(fs.readFileSync(x.arquivo, 'utf8'));
  assert.equal(Object.values(arq.acessos).filter((a) => a.aparelhoId === p.tokens.aparelhoId).length, 1, 'um acesso só por aparelho');
  await x.fechar();
});

// ── Resposta perdida na renovação (30/11: o cérebro reiniciou no meio do giro) ──
const renovarCom = (x, renovacao) => x.http('POST', '/v1/desktop/token', { corpo: { renovacao } });
const pareado = async (x) => (await x.parear('Perdida')).tokens;
const auditado = (ev) => fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8').includes(ev);

await test('resposta perdida: a antiga reapresentada dentro da janela NÃO revoga, gira de novo e o par novo funciona', async () => {
  const x = await abrir();
  const p = await pareado(x);
  T += MIN;
  const r1 = await renovarCom(x, p.renovacao);
  assert.equal(r1.status, 200); // a resposta se perde: o app nunca viu r1
  T += 1000;
  const r2 = await renovarCom(x, p.renovacao);
  assert.equal(r2.status, 200, JSON.stringify(r2.json));
  assert.notEqual(r2.json.renovacao, r1.json.renovacao);
  assert.equal(x.apl.listar().find((a) => a.id === p.aparelhoId).revogado, false);
  assert.equal((await x.http('GET', '/v1/desktop/nada', { token: r2.json.acesso })).status, 404, 'o par novo funciona');
  assert.equal((await renovarCom(x, r2.json.renovacao)).status, 200, 'e renova de novo');
  assert.ok(auditado('desktop.token.renovacao_repetida'));
  const disco = fs.readFileSync(x.arquivo, 'utf8');
  for (const tk of [p.renovacao, r1.json.renovacao, r2.json.renovacao, r2.json.acesso]) assert.ok(!disco.includes(tk), 'sem token cru no disco');
  await x.fechar();
});

await test('resposta perdida: o par sucessor nunca usado deixa de valer', async () => {
  const x = await abrir();
  const p = await pareado(x);
  T += MIN;
  const r1 = await renovarCom(x, p.renovacao);
  T += 1000;
  assert.equal((await renovarCom(x, p.renovacao)).status, 200);
  assert.equal((await x.http('GET', '/v1/desktop/nada', { token: r1.json.acesso })).status, 401, 'o acesso do par perdido caiu');
  const r = await renovarCom(x, r1.json.renovacao);
  assert.equal(r.status, 401, 'a renovação do par perdido também');
  await x.fechar();
});

await test('caso real de 01/12: a antiga reapresentada 263 s depois, com o par novo NUNCA usado, é resposta perdida (não revoga)', async () => {
  const x = await abrir();
  const p = await pareado(x);
  T += MIN;
  assert.equal((await renovarCom(x, p.renovacao)).status, 200); // a resposta "se perdeu": o app nunca usou o par novo
  T += 263_000;
  const r = await renovarCom(x, p.renovacao);
  assert.equal(r.status, 200, 'dentro da janela padrão de 900 s e sem uso do par novo: sai um par novo');
  assert.equal(x.apl.listar().find((a) => a.id === p.aparelhoId).revogado, false);
  await x.fechar();
});

await test('antiga reapresentada FORA da janela revoga (reuso de verdade)', async () => {
  const x = await abrir();
  const p = await pareado(x);
  T += MIN;
  assert.equal((await renovarCom(x, p.renovacao)).status, 200);
  T += 901_000; // 1 s depois da janela padrão (RENOVACAO_TOLERANCIA_S_PADRAO = 900)
  const r = await renovarCom(x, p.renovacao);
  assert.equal(r.status, 401);
  assert.equal(r.json.error.code, 'renovacao-reutilizada');
  assert.equal(x.apl.listar().find((a) => a.id === p.aparelhoId).revogado, true);
  await x.fechar();
});

await test('sucessora com o ACESSO já usado + antiga reapresentada = revoga', async () => {
  const x = await abrir();
  const p = await pareado(x);
  T += MIN;
  const r1 = await renovarCom(x, p.renovacao);
  assert.equal((await x.http('GET', '/v1/desktop/nada', { token: r1.json.acesso })).status, 404);
  T += 1000;
  assert.equal((await renovarCom(x, p.renovacao)).json.error.code, 'renovacao-reutilizada');
  assert.equal(x.apl.listar().find((a) => a.id === p.aparelhoId).revogado, true);
  await x.fechar();
});

await test('sucessora com a RENOVAÇÃO já usada + antiga reapresentada = revoga', async () => {
  const x = await abrir();
  const p = await pareado(x);
  T += MIN;
  const r1 = await renovarCom(x, p.renovacao);
  assert.equal((await renovarCom(x, r1.json.renovacao)).status, 200);
  T += 1000;
  assert.equal((await renovarCom(x, p.renovacao)).json.error.code, 'renovacao-reutilizada');
  assert.equal(x.apl.listar().find((a) => a.id === p.aparelhoId).revogado, true);
  await x.fechar();
});

await test('renovação mais velha que a imediatamente anterior revoga, mesmo dentro da janela', async () => {
  const x = await abrir();
  const p = await pareado(x);
  T += 1000;
  const r1 = await renovarCom(x, p.renovacao);
  T += 1000;
  assert.equal((await renovarCom(x, r1.json.renovacao)).status, 200); // A -> B -> C: A é a mais velha
  T += 1000;
  assert.equal((await renovarCom(x, p.renovacao)).json.error.code, 'renovacao-reutilizada');
  await x.fechar();
});

await test('duas reapresentações seguidas: a 2ª, depois do par gerado pela 1ª ter sido usado, revoga', async () => {
  const x = await abrir();
  const p = await pareado(x);
  T += MIN;
  assert.equal((await renovarCom(x, p.renovacao)).status, 200);
  T += 1000;
  const r2 = await renovarCom(x, p.renovacao);
  assert.equal(r2.status, 200);
  assert.equal((await x.http('GET', '/v1/desktop/nada', { token: r2.json.acesso })).status, 404, 'o par da 1ª reapresentação foi usado');
  T += 1000;
  assert.equal((await renovarCom(x, p.renovacao)).json.error.code, 'renovacao-reutilizada');
  assert.equal(x.apl.listar().find((a) => a.id === p.aparelhoId).revogado, true);
  await x.fechar();
});

await test('YUI_DESKTOP_RENOVACAO_TOLERANCIA_S=0 desliga a tolerância; valor próprio muda a janela', async () => {
  const mk = (tol) => {
    const arquivo = path.join(tmp, `tol-${crypto.randomBytes(3).toString('hex')}.json`);
    const aprov = createApprovalManager({ now: () => T, auditFn: () => {}, persistFile: null });
    return criarAparelhos({ arquivo, env: { YUI_OWNER_ID: '111', YUI_DESKTOP_RENOVACAO_TOLERANCIA_S: tol }, agora: () => T, avisar: async () => {}, aprovacoes: () => aprov, dono: () => '111' });
  };
  const emitir = async (apl) => {
    const segredo = crypto.randomBytes(32).toString('hex');
    const r = await apl.pedirPareamento({ corpo: { aparelho: 'X', plataforma: 'windows', segredoHash: sha(Buffer.from(segredo, 'hex')) }, origem: 'o' });
    apl.responder({ texto: `sim ${r.body.codigo.replace('-', '')}`, canal: 'discord_dm', ehDono: true });
    return apl.consultarPareamento({ id: r.body.pedidoId, segredo }).body;
  };
  const a0 = mk('0'); const t0 = await emitir(a0);
  assert.equal((await a0.renovar({ renovacao: t0.renovacao })).status, 200);
  T += 1000;
  assert.equal((await a0.renovar({ renovacao: t0.renovacao })).status, 401, 'com 0 a tolerância está desligada');
  const a5 = mk('5'); const t5 = await emitir(a5);
  assert.equal((await a5.renovar({ renovacao: t5.renovacao })).status, 200);
  T += 4000;
  assert.equal((await a5.renovar({ renovacao: t5.renovacao })).status, 200, 'dentro de 5 s');
  T += 6000;
  assert.equal((await a5.renovar({ renovacao: t5.renovacao })).status, 401, 'fora de 5 s');
});

// ═══ C2 opção (c): o guarda do Yui Desktop com o token do aparelho (YUI_DESKTOP_APARELHO_GUARDA) ═══
console.log('Yui Desktop: guarda com o token do aparelho');
const { marcarPedidoPublico } = await import('../src/core/api/acessoPublico.js');
const CHAVE_GUARDA = 'YUI_DESKTOP_APARELHO_GUARDA';
const comGuarda = async (valor, fn) => {
  const antes = process.env[CHAVE_GUARDA];
  if (valor === undefined) delete process.env[CHAVE_GUARDA]; else process.env[CHAVE_GUARDA] = valor;
  try { await fn(); } finally { if (antes === undefined) delete process.env[CHAVE_GUARDA]; else process.env[CHAVE_GUARDA] = antes; }
};
const PROJ = 'D:\\Projetos\\Teste PoC';
const pedidoLeitura = { sessao: 'sessao-guarda', ferramenta: 'Read', parametros: { file_path: 'a.txt' }, cwd: PROJ, origem: 'pi' };
const pedidoFora = { sessao: 'sessao-guarda', ferramenta: 'Write', parametros: { file_path: 'E:/fora/novo.txt', content: 'oi' }, cwd: PROJ, origem: 'pi' };
const consultar = (x, token, id) => x.http('GET', `/v1/desktop/autorizacao/${id}`, { token });
const renovar = async (x, renovacao) => { const r = await x.http('POST', '/v1/desktop/token', { corpo: { renovacao } }); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };

await test('guarda por aparelho DESLIGADA (ausente, off ou valor estranho): o token de aparelho no guarda segue 403 escopo-negado; o do dono segue valendo', async () => {
  for (const valor of [undefined, 'off', 'sim', '']) {
    await comGuarda(valor, async () => {
      const x = await abrir({ guarda: true });
      const p = (await x.parear()).tokens;
      const a = await x.http('POST', '/v1/desktop/autorizar', { token: p.acesso, corpo: pedidoLeitura });
      assert.equal(a.status, 403, String(valor));
      assert.equal(a.json.error.code, 'escopo-negado');
      const c = await consultar(x, p.acesso, crypto.randomUUID());
      assert.equal(c.status, 403);
      assert.equal(c.json.error.code, 'escopo-negado');
      const d = await x.http('POST', '/v1/desktop/autorizar', { token: DONO, corpo: pedidoLeitura });
      assert.equal(d.status, 200);
      assert.equal(d.json.decisao, 'allow');
      assert.equal(x.linhas.length, 1, 'só o pedido do dono foi decidido');
      assert.equal(x.linhas[0].via, undefined);
      await x.fechar();
    });
  }
});

await test('guarda por aparelho LIGADA: autorizar e consultar o "ask" com o token do aparelho; o token gira e a mesma autorização segue legível; a auditoria diz que veio pelo aparelho', async () => {
  await comGuarda('ativo', async () => {
    const x = await abrir({ guarda: true });
    const par = await x.parear();
    const p = par.tokens;
    const ler = await x.http('POST', '/v1/desktop/autorizar', { token: p.acesso, corpo: pedidoLeitura });
    assert.equal(ler.status, 200);
    assert.equal(ler.json.decisao, 'allow');
    const ask = await x.http('POST', '/v1/desktop/autorizar', { token: p.acesso, corpo: pedidoFora });
    assert.equal(ask.status, 200);
    assert.equal(ask.json.decisao, 'ask');
    assert.match(ask.json.aprovacaoId, /^[0-9a-f-]{36}$/);
    const id = ask.json.aprovacaoId;
    assert.equal((await consultar(x, p.acesso, id)).json.estado, 'pendente');
    // o dono aprova pela DM; o app renova o token (ele gira a cada 15 min) e o aparelho é o mesmo
    assert.equal(x.ap.responder({ texto: 'sim K7QD', canal: 'discord_dm', ehDono: true }).decisao, 'aprovada');
    T += 5 * MIN;
    const novo = await renovar(x, p.renovacao);
    assert.notEqual(novo.acesso, p.acesso);
    const c = await consultar(x, novo.acesso, id);
    assert.equal(c.status, 200);
    assert.equal(c.json.estado, 'aprovada');
    // o mesmo pedido, com a aprovação, vira allow UMA vez (o fluxo de sempre; sem atalho)
    const ok = await x.http('POST', '/v1/desktop/autorizar', { token: novo.acesso, corpo: { ...pedidoFora, aprovacaoId: id } });
    assert.equal(ok.json.decisao, 'allow');
    assert.equal((await consultar(x, novo.acesso, id)).json.estado, 'usada');
    assert.equal((await x.http('POST', '/v1/desktop/autorizar', { token: novo.acesso, corpo: { ...pedidoFora, aprovacaoId: id } })).json.decisao, 'deny', 'reuso');
    // a política do guarda continua a mesma: o dono é quem decide
    assert.equal((await x.http('POST', '/v1/desktop/autorizar', { token: novo.acesso, corpo: { origem: 'pi' } })).json.decisao, 'deny');
    // auditoria do guarda: via aparelho + id do aparelho, nunca o token
    const doAparelho = x.linhas.filter((l) => l.via === 'aparelho');
    assert.ok(doAparelho.length >= 5, String(doAparelho.length));
    assert.ok(doAparelho.every((l) => l.aparelhoId === p.aparelhoId));
    const texto = JSON.stringify(x.linhas);
    assert.ok(!texto.includes(p.acesso) && !texto.includes(novo.acesso) && !texto.includes(p.renovacao));
    // o ctx vem do servidor: o corpo não muda quem é a pessoa nem o canal
    assert.equal(x.linhas.every((l) => l.papel === 'OWNER'), true);
    await x.fechar();
  });
});

await test('guarda por aparelho LIGADA: o pedido do ask e a consulta funcionam também com o token do dono (a reserva), sem a marca de aparelho', async () => {
  await comGuarda('ativo', async () => {
    const x = await abrir({ guarda: true });
    const ask = await x.http('POST', '/v1/desktop/autorizar', { token: DONO, corpo: pedidoFora });
    assert.equal(ask.json.decisao, 'ask');
    assert.equal((await consultar(x, DONO, ask.json.aprovacaoId)).json.estado, 'pendente');
    assert.equal(x.linhas.at(-1).via, undefined);
    // membro: o mesmo "só o dono" de sempre
    const m = await x.http('POST', '/v1/desktop/autorizar', { token: MEMBRO, corpo: pedidoLeitura });
    assert.equal(m.status, 403);
    await x.fechar();
  });
});

await test('guarda por aparelho LIGADA: aparelho revogado, token vencido, token inventado e ydk_r_ (renovação) = 401; sem token = 401', async () => {
  await comGuarda('ativo', async () => {
    const x = await abrir({ guarda: true });
    const par = await x.parear('Aparelho A');
    const p = par.tokens;
    assert.equal((await x.http('POST', '/v1/desktop/autorizar', { token: p.renovacao, corpo: pedidoLeitura })).status, 401, 'ydk_r_ nunca vale');
    assert.equal((await consultar(x, p.renovacao, crypto.randomUUID())).status, 401);
    assert.equal((await x.http('POST', '/v1/desktop/autorizar', { token: `ydk_a_${'A'.repeat(43)}`, corpo: pedidoLeitura })).status, 401);
    assert.equal((await x.http('POST', '/v1/desktop/autorizar', { corpo: pedidoLeitura })).status, 401);
    assert.equal((await x.http('POST', '/v1/desktop/autorizar', { token: p.acesso, corpo: pedidoLeitura })).status, 200);
    // revogado pelo dono: o mesmo token passa a dar 401 nas duas rotas
    x.apl.revogar(p.aparelhoId, 'dono');
    assert.equal((await x.http('POST', '/v1/desktop/autorizar', { token: p.acesso, corpo: pedidoLeitura })).status, 401);
    assert.equal((await consultar(x, p.acesso, crypto.randomUUID())).status, 401);
    // vencido (15 min)
    const par2 = await x.parear('Aparelho B');
    T += 16 * MIN;
    assert.equal((await x.http('POST', '/v1/desktop/autorizar', { token: par2.tokens.acesso, corpo: pedidoLeitura })).status, 401);
    await x.fechar();
  });
});

await test('guarda por aparelho LIGADA: a rota do dono (/v1/desktop/aparelhos) segue recusando o token de aparelho; a porta pública segue 404 nas rotas do guarda', async () => {
  await comGuarda('ativo', async () => {
    const x = await abrir({ guarda: true });
    const p = (await x.parear()).tokens;
    for (const [m, rota] of [['GET', '/v1/desktop/aparelhos'], ['DELETE', `/v1/desktop/aparelhos/${p.aparelhoId}`]]) {
      const r = await x.http(m, rota, { token: p.acesso });
      assert.equal(r.status, 403, `${m} ${rota}`);
      assert.equal(r.json.error.code, 'escopo-negado');
    }
    assert.equal(x.apl.listar().find((a) => a.id === p.aparelhoId)?.revogado, false, 'nada foi revogado');
    assert.equal((await x.http('GET', '/v1/desktop/aparelhos', { token: DONO })).status, 200, 'o dono continua listando');
    // fora do desktop o token de aparelho continua 403
    assert.equal((await x.http('GET', '/v1/me', { token: p.acesso })).status, 403);
    // porta pública: o mesmo servidor, com o pedido marcado como público pelo módulo da porta pública
    const pub = nodeHttp.createServer((req, res) => { marcarPedidoPublico(req, { ip: '203.0.113.7' }); x.server.emit('request', req, res); });
    await new Promise((r) => pub.listen(0, '127.0.0.1', r));
    const urlPub = `http://127.0.0.1:${pub.address().port}`;
    for (const [m, rota, corpo] of [['POST', '/v1/desktop/autorizar', pedidoLeitura], ['GET', `/v1/desktop/autorizacao/${crypto.randomUUID()}`, undefined]]) {
      for (const token of [p.acesso, DONO]) {
        const r = await fetch(`${urlPub}${rota}`, { method: m, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined });
        assert.equal(r.status, 404, `${m} ${rota}`);
      }
    }
    pub.closeAllConnections?.();
    await new Promise((r) => pub.close(r));
    await x.fechar();
  });
});

await test('guarda por aparelho LIGADA: freio de tentativas inválidas (20 em 10 min travam a origem, como no token do dono) e limite de pedidos por aparelho', async () => {
  await comGuarda('ativo', async () => {
    const x = await abrir({ guarda: true });
    const p = (await x.parear('Freio')).tokens;
    for (let i = 0; i < 20; i++) assert.equal((await x.http('POST', '/v1/desktop/autorizar', { token: `ydk_a_${String(i).padStart(43, 'B')}`, corpo: pedidoLeitura })).status, 401);
    const travado = await x.http('POST', '/v1/desktop/autorizar', { token: p.acesso, corpo: pedidoLeitura });
    assert.equal(travado.status, 429, 'o freio vale até para o token certo');
    await x.fechar();
    // limite por aparelho: 240 por minuto, num balde só do guarda; o outro aparelho não é afetado
    const y = await abrir({ guarda: true });
    const a = (await y.parear('Aparelho A')).tokens;
    const b = (await y.parear('Aparelho B')).tokens;
    let ultimo = 0;
    for (let i = 0; i < 240; i++) ultimo = (await consultar(y, a.acesso, crypto.randomUUID())).status;
    assert.equal(ultimo, 404, 'até 240 passam (consulta de id que não existe = 404 do contrato)');
    assert.equal((await consultar(y, a.acesso, crypto.randomUUID())).status, 429);
    assert.equal((await consultar(y, b.acesso, crypto.randomUUID())).status, 404, 'o outro aparelho tem a própria cota');
    await y.fechar();
  });
});

await s.fechar();
console.log(`\n${passed} testes passaram.`);
