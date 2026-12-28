// Painel v2, etapa 4: o resumo LEVE da Central (GET /v1/painel/resumo) e o módulo puro src/core/api/resumoDaYui.js.
// Sem IA, sem rede de fora, num processo só. Execução: npm run test:painelresumo
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-resumo-'));
process.env.DATABASE_DIR = tmp;
process.env.YUI_AUDIT_FILE = path.join(tmp, 'audit.jsonl');
process.env.YUI_OWNER_ID = '111';
delete process.env.AI_BASE_URL;
delete process.env.AI_BACKEND;
delete process.env.YUI_POLICY_MODE;

const { criarResumoDaYui, montarResumo, FONTES_DO_RESUMO } = await import('../src/core/api/resumoDaYui.js');
const { createApiServer, parseTokens } = await import('../src/core/api/server.js');
const { actionForRoute } = await import('../src/core/security/routeGuard.js');
const { createAdmin, ehRotina } = await import('../src/core/api/admin.js');
const { MATRIX } = await import('../src/core/security/permissionMatrix.js');

let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log(`  ✔ ${name}`); };
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

const AGORA = Date.parse('2026-11-29T15:00:00Z');
const fontesBoas = () => ({
  overview: async () => ({ uptimeSeconds: 100, memoryMB: 250, discord: { online: true, tag: 'Yui#0001', guilds: 3 }, bans: { users: 1, guilds: 0, channels: 0 }, memoryUsers: 2, ownerName: 'Braga', host: { platform: 'win32', ramTotalMB: 4000, ramFreeMB: 1500 }, activity: [{ ts: '2026-11-29T14:00:00Z', event: 'api.agent', role: 'OWNER', platform: 'api', conteudo: 'SEGREDO' }], interactions: { series: [], total: 4, since: '2026-11-28T00:00:00Z' }, problems: { loginFail: 0, toolError: 0, toolDenied: 0, alertFail: 0 }, flags: { readOnly: true, memoryEnabled: true, pcToolsEnabled: false }, token: 'NAO-VAZAR' }),
  gateway: async () => ({ providers: [{ targets: [{ available: true }] }, { targets: [{ available: false }] }] }),
  diagnostico: async () => ({ estado: 'atencao', motivos: [{ codigo: 'x', texto: 'Algo pede atenção.' }], bancos: { comAlerta: ['memoria'] }, erros: { reconexoesDoDiscord24h: 2 }, segredo: 'NAO-VAZAR' }),
  planos: async () => ({ ligado: true, painel: true, planos: [{ id: 'aaaaaa', estado: 'aguardando', criadoEm: '2026-11-29T10:00:00Z', passos: [{ args: { texto: 'privado' } }] }, { id: 'bbbbbb', estado: 'concluido', criadoEm: '2026-11-28T10:00:00Z' }] }),
  google: async () => ({ ligado: true, conectado: true, precisaAutorizar: false }),
  live: async () => ({ ligado: false, ativo: false }),
  radio: async () => ({ sessions: [{ guildName: 'Casa', voiceChannel: 'Geral', connected: true, status: 'playing', current: { title: 'Faixa' } }] }),
  lembretes: async () => ({ reminders: [{ id: 2, text: 'depois', at: '2026-11-30T09:00:00Z' }, { id: 1, text: 'antes', at: '2026-11-29T18:00:00Z' }, { id: 3, text: 'atrasado', at: '2026-11-29T08:00:00Z' }] }),
  tarefas: async () => ({ ligado: true, objetivos: [{ tarefas: [{ estado: 'executando' }, { estado: 'aguardando_aprovacao' }, { estado: 'bloqueada' }, { estado: 'concluida' }, { estado: 'pausada' }] }] }),
});

await test('o módulo é puro: sem disco, rede nem ambiente (só recebe as fontes e o relógio)', () => {
  const src = fs.readFileSync(path.join(raiz, 'src/core/api/resumoDaYui.js'), 'utf8');
  assert.ok(!/from\s+['"](fs|node:fs|net|http|https|child_process|node:child_process)['"]/.test(src), 'sem import de fs/rede');
  assert.ok(!/process\.env|require\(|fetch\(|readFile|writeFile/.test(src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')), 'sem env, fetch nem leitura de arquivo');
});

await test('junta as 9 fontes num formato fixo, só com fatos e contagens', async () => {
  const svc = criarResumoDaYui({ fontes: fontesBoas(), agora: () => AGORA });
  const r = await svc.resumo({ userId: '111' });
  assert.equal(r.versao, 1);
  assert.equal(r.fontesLidas, FONTES_DO_RESUMO.length);
  assert.deepEqual(Object.keys(r.fontes).sort(), [...FONTES_DO_RESUMO].sort());
  assert.ok(Object.values(r.fontes).every(Boolean));
  assert.equal(r.overview.discord.online, true);
  assert.deepEqual(r.ia, { total: 2, ativos: 1 });
  assert.equal(r.planos.aguardando, 1);
  assert.equal(r.planos.maisAntigoEm, '2026-11-29T10:00:00.000Z');
  assert.deepEqual(r.tarefas, { ligado: true, objetivos: 1, aguardandoAprovacao: 1, ativas: 1, paradas: 1 });
  assert.equal(r.lembretes.total, 3);
  assert.equal(r.lembretes.atrasados, 1);
  assert.deepEqual(r.lembretes.proximos.map((x) => x.id), [1, 2], 'os próximos, do mais perto ao mais longe, sem os atrasados');
  assert.equal(r.radio.sessoes[0].current.title, 'Faixa');
  assert.deepEqual(r.diagnostico.bancosComAlerta, ['memoria']);
});

await test('nada de segredo, token nem texto de plano: campos fora da lista fechada não passam', async () => {
  const svc = criarResumoDaYui({ fontes: fontesBoas(), agora: () => AGORA });
  const texto = JSON.stringify(await svc.resumo({}));
  for (const proibido of ['NAO-VAZAR', 'SEGREDO', 'privado', 'conteudo']) assert.ok(!texto.includes(proibido), proibido);
});

await test('fonte que falha ou demora vira null, o resto responde, e o resumo diz quais não leu', async () => {
  const fontes = fontesBoas();
  fontes.gateway = async () => { throw new Error('quebrou com SEGREDO'); };
  fontes.live = () => new Promise(() => {}); // nunca responde
  delete fontes.radio;
  const svc = criarResumoDaYui({ fontes, agora: () => AGORA, timeoutMs: 40 });
  const t0 = Date.now();
  const r = await svc.resumo({});
  assert.ok(Date.now() - t0 < 300, `leve: ${Date.now() - t0} ms`);
  assert.equal(r.fontes.gateway, false);
  assert.equal(r.fontes.live, false);
  assert.equal(r.fontes.radio, false);
  assert.equal(r.ia, null);
  assert.equal(r.live, null);
  assert.equal(r.radio, null);
  assert.equal(r.fontesLidas, 6);
  assert.ok(r.overview && r.planos, 'as fontes boas seguem');
  assert.ok(!JSON.stringify(r).includes('SEGREDO'), 'a mensagem do erro não vaza');
});

await test('as fontes rodam em PARALELO (o tempo é o da mais lenta, não a soma) e dentro de 300 ms', async () => {
  const lenta = (v) => async () => { await espera(60); return v; };
  const fontes = Object.fromEntries(FONTES_DO_RESUMO.map((k) => [k, lenta({})]));
  const svc = criarResumoDaYui({ fontes, agora: () => AGORA });
  const t0 = Date.now();
  await svc.resumo({});
  const ms = Date.now() - t0;
  assert.ok(ms < 300, `9 fontes de 60 ms levaram ${ms} ms (em fila seriam 540)`);
});

await test('cache de 4 s: pedidos seguidos não leem de novo; pedidos juntos dividem a mesma leitura; depois do prazo lê outra vez', async () => {
  let t = AGORA;
  let leituras = 0;
  const fontes = { overview: async () => { leituras += 1; await espera(10); return { discord: { online: true } }; } };
  const svc = criarResumoDaYui({ fontes, agora: () => t, cacheMs: 4000 });
  await Promise.all([svc.resumo({}), svc.resumo({}), svc.resumo({})]);
  assert.equal(leituras, 1, 'três pedidos juntos, uma leitura');
  t += 3000;
  await svc.resumo({});
  assert.equal(leituras, 1, 'dentro de 4 s: do cache');
  t += 1500;
  await svc.resumo({});
  assert.equal(leituras, 2, 'passou de 4 s: lê de novo');
  svc.limparCache();
  await svc.resumo({});
  assert.equal(leituras, 3);
});

await test('sem nenhuma fonte o resumo continua válido (tudo sem leitura, nada inventado)', () => {
  const r = montarResumo({}, AGORA);
  assert.equal(r.fontesLidas, 0);
  for (const k of ['overview', 'ia', 'diagnostico', 'google', 'live', 'radio', 'planos', 'tarefas', 'lembretes']) assert.equal(r[k], null, k);
});

await test('motor de políticas: a rota tem a ação painel.resumo e a matriz dá AUTO só ao dono (fora do dono, DENY)', () => {
  assert.equal(actionForRoute('GET', '/v1/painel/resumo'), 'painel.resumo');
  const linha = MATRIX.get('painel.resumo');
  assert.ok(linha, 'linha na permissionMatrix');
  assert.equal(linha.modifies, false);
  const d = linha.decisions;
  for (const col of ['OWNER_LOCAL', 'OWNER_REMOTE', 'OWNER_DM']) assert.equal(d[col], 'AUTO', col);
  for (const col of ['ADMIN_GUILD', 'MEMBER']) assert.equal(d[col], 'DENY', col);
});

// ── pela API de verdade: dono recebe, membro leva 403, sem token 401, e o corpo bate com o formato ──
const OWNER = 'owner-token-0123456789';
const MEMBER = 'member-token-0123456789';
const fakeAdmin = {
  overview: async () => (await fontesBoas().overview()),
  gateway: async () => (await fontesBoas().gateway()),
};
const server = createApiServer({ tokens: parseTokens(`${OWNER}=111,${MEMBER}=222`), admin: fakeAdmin });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const chamar = async (rota, token) => {
  const res = await fetch(base + rota, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  return { status: res.status, json: await res.json().catch(() => null) };
};

await test('GET /v1/painel/resumo: o dono recebe (< 300 ms, sem IA), o membro leva 403 e sem token 401', async () => {
  const t0 = Date.now();
  const dono = await chamar('/v1/painel/resumo', OWNER);
  assert.equal(dono.status, 200);
  assert.ok(Date.now() - t0 < 300, `levou ${Date.now() - t0} ms`);
  assert.equal(dono.json.versao, 1);
  assert.equal(dono.json.fontes.overview, true);
  assert.equal(dono.json.fontes.gateway, true);
  assert.equal(dono.json.fontes.lembretes, false, 'fonte que o admin injetado não tem: sem leitura, não erro');
  assert.equal(dono.json.overview.discord.guilds, 3);
  const membro = await chamar('/v1/painel/resumo', MEMBER);
  assert.equal(membro.status, 403);
  assert.deepEqual(membro.json, { error: 'somente o dono' });
  assert.equal((await chamar('/v1/painel/resumo')).status, 401);
});

await test('o servidor registra a negada do membro na auditoria (sem conteúdo)', () => {
  const linhas = fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const negada = linhas.find((l) => l.event === 'admin.negado' && l.acao === 'painel.resumo');
  assert.ok(negada, 'admin.negado com a ação painel.resumo');
  assert.equal(negada.status, 403);
});

await test('atividade recente: só a rotina sai; negação, erro, divergência e mudança aparecem', () => {
  const politica = (o = {}) => ({ event: 'policy.evaluate', decision: 'AUTO', legacy: 'AUTO', diverges: null, ...o });
  assert.equal(ehRotina(politica()), true);
  assert.equal(ehRotina(politica({ effective: 'AUTO', legacy: null })), true);
  for (const e of [politica({ decision: 'ASK' }), politica({ decision: 'CRITICAL' }), politica({ decision: 'DENY' }), politica({ diverges: 'motor mais restritivo' }), politica({ diverges: 'motor mais permissivo' }), politica({ effective: 'DENY' }), politica({ error: 'x' })]) assert.equal(ehRotina(e), false, JSON.stringify(e));
  const painel = (o = {}) => ({ event: 'desktop.painel', metodo: 'GET', status: 200, ...o });
  assert.equal(ehRotina(painel()), true);
  for (const e of [painel({ status: 403 }), painel({ status: 404 }), painel({ status: 500 }), painel({ metodo: 'POST' }), painel({ metodo: 'PUT' }), painel({ metodo: 'DELETE' })]) assert.equal(ehRotina(e), false, JSON.stringify(e));
  for (const event of ['desktop.resumo', 'desktop.aprovacoes', 'memory.admin.list']) {
    assert.equal(ehRotina({ event }), true, event);
    for (const extra of [{ metodo: 'POST' }, { metodo: 'DELETE' }, { status: 500 }, { error: 'falhou' }]) assert.equal(ehRotina({ event, ...extra }), false, `${event} ${JSON.stringify(extra)}`);
  }
  for (const event of ['admin.negado', 'auth.login.fail', 'agent.tool.denied', 'memory.admin.forget', 'api.agent', 'admin.config.set', '']) assert.equal(ehRotina({ event }), false, event);
  assert.equal(ehRotina(null), false);
});

await test('atividade recente na Central: olha além das 8 últimas linhas, tira a rotina e manda no máximo 8 úteis', async () => {
  const auditFile = path.join(tmp, 'atividade.jsonl');
  const admin = createAdmin({ auditFile, deps: { getBans: () => ({}), hostStats: () => ({}), interactions: () => ({ series: [], total: 0 }) } });
  const atividade = async (linhas) => {
    fs.writeFileSync(auditFile, linhas.map((e) => JSON.stringify(e)).join('\n') + '\n');
    return (await admin.overview({ role: 'OWNER', userId: '111', platform: 'api' })).activity;
  };
  const util = (i) => ({ ts: `2026-11-29T10:00:${String(i).padStart(2, '0')}Z`, event: 'admin.config.set', role: 'OWNER', platform: 'api', chave: 'NAO-VAZAR' });
  const rotina = Array.from({ length: 20 }, () => ({ ts: '2026-11-29T11:00:00Z', event: 'desktop.painel', metodo: 'GET', status: 200 }));
  assert.deepEqual(await atividade([util(0), ...rotina]), [{ ts: util(0).ts, event: 'admin.config.set', role: 'OWNER', platform: 'api' }]);
  const muitas = await atividade([...Array.from({ length: 12 }, (_, i) => util(i)), ...rotina]);
  assert.deepEqual(muitas.map((e) => e.ts).sort(), Array.from({ length: 8 }, (_, i) => util(i + 4).ts));
});

await test('o resumo foi registrado nas suítes (package.json, run-ci e README_TESTES)', () => {
  assert.equal(JSON.parse(fs.readFileSync(path.join(raiz, 'package.json'), 'utf8')).scripts['test:painelresumo'], 'node tests/test-painel-resumo.js');
  assert.match(fs.readFileSync(path.join(raiz, 'scripts', 'run-ci.mjs'), 'utf8'), /'test:painelresumo'/);
  assert.match(fs.readFileSync(path.join(raiz, 'README_TESTES.md'), 'utf8'), /\| `test:painelresumo` \|/);
});

// fecha as conexões e ESPERA o servidor fechar antes de sair (process.exit com o fechamento pela metade derruba o Node no Windows: libuv async.c)
server.closeAllConnections?.();
await new Promise((r) => server.close(() => r()));
try { (await import('../src/database/db.js')).closeAllDatabases(); } catch { /* sem banco aberto */ }
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} testes do resumo da Yui passaram.`);
process.exitCode = 0;
