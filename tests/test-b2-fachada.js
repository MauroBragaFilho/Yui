// B2.3 + B2.6: a FACHADA ÚNICA (src/core/orquestracao/fachada.js) e os ADAPTADORES dos pontos de entrada (src/core/orquestracao/adaptadores.js).
// Sem rede, sem Discord, sem IA: interpretador, executor, gravador e agendador são dublês.
//  1. os 3 canais (chat.turn do bot pelo canal, API do app/painel, método do canal) montam o MESMO RequestContext, válido pelo contrato;
//  2. off (padrão) não chama nada; 3. sombra não executa e não atrasa (só agenda); ativo sem a B2.4 também não executa;
//  4. registro da decisão sem texto bruto (só hash), proporcional à classe; 5. ferramenta fora do registro = negada pela fachada;
//  6. idempotência (mesma chave = mesma resposta, sem decidir de novo); 7. os pontos de entrada chamam a fachada só em sombra.
// Execução: npm run test:b2fachada   (node tests/test-b2-fachada.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const repoRoot = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-b2-fachada-'));
Object.assign(process.env, {
  DATABASE_DIR: path.join(tmp, 'db'), YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: '111111111111111111', YUI_TRUSTED_IDS: '', YUI_PRIVATE_CHANNEL_IDS: '',
  YUI_MEMORY_ENABLED: 'false', YUI_ALERTS: 'false', LOG_LEVEL: 'error', YUI_POLICY_MODE: 'observe', YUI_READ_ONLY: 'false',
});
delete process.env.YUI_FACHADA;
fs.mkdirSync(path.join(tmp, 'db'), { recursive: true });

const imp = (rel) => import(pathToFileURL(path.join(repoRoot, rel)).href);
const { criarFachada, modoDaFachada, emSombra, hashCurto } = await imp('src/core/orquestracao/fachada.js');
const { doTurnoDoChat, doPedidoDaApi, doPedidoDoCanal, ferramentaDaRota, canalDoCliente } = await imp('src/core/orquestracao/adaptadores.js');
const { validarRequestContext } = await imp('src/core/runtime/contratos.js');
const { buildContext } = await imp('src/core/permissions.js');
const { createPolicyEngine } = await imp('src/core/security/policyEngine.js');

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (err) { failures.push(name); console.log(`  FALHA ${name}\n       ${err?.message ?? err}`); }
}
const section = (t) => console.log(`\n${t}`);
const DONO = '111111111111111111';
const OUTRO = '222222222222222222';
const engine = createPolicyEngine({ env: {}, auditFn: () => {}, readOnly: () => false });

/** Uma fachada com dublês: conta chamadas e guarda as linhas registradas. */
function dubles({ env = { YUI_FACHADA: 'sombra' }, interpretar, ...resto } = {}) {
  const c = { interpretar: 0, executar: 0, agendar: 0, linhas: [], tarefas: [] };
  const f = criarFachada({
    env, engine,
    interpretar: interpretar ? (...a) => { c.interpretar += 1; return interpretar(...a); } : (e) => { c.interpretar += 1; return e.intencao ? { status: 'classified', intents: [{ id: e.intencao.id, entities: {}, confidence: 1, missing: [], source: 'rule' }], ambiguous: false, reasons: [], parserVersion: 't' } : { status: 'abstain', intents: [], ambiguous: false, reasons: [], parserVersion: 't' }; },
    executar: async () => { c.executar += 1; return { ok: true }; },
    gravar: async (l) => { c.linhas.push(l); },
    agendar: (fn) => { c.agendar += 1; c.tarefas.push(fn); },
    ...resto,
  });
  const rodarAgendadas = async () => { while (c.tarefas.length) c.tarefas.shift()(); await new Promise((r) => setTimeout(r, 20)); };
  return { f, c, rodarAgendadas };
}

const turno = (userId, { guildId = null, voz = false } = {}) => ({
  turnId: '1234567890123', call: { voiceItem: voz, thirdParty: false },
  ctx: buildContext({ platform: 'discord', userId, guildId, channelId: guildId ? '333333333333333333' : null, isDM: !guildId }),
});

section('1. O mesmo RequestContext pelos 3 canais');
await test('chat.turn (bot pelo canal), API do painel/app e método do canal montam contextos válidos e com a mesma forma', () => {
  const a = doTurnoDoChat(turno(DONO), { meta: { role: 'bot', idem: 'chat.turn:1:1' }, prompt: 'oi', step: 1 }).ctx;
  const b = doPedidoDaApi(buildContext({ platform: 'api', userId: DONO, isDM: true }), { method: 'POST', pathname: '/v1/admin/restart', local: false, cliente: 'android' }).ctx;
  const c = doPedidoDoCanal(buildContext({ platform: 'discord', userId: DONO, isDM: true }), { meta: { role: 'pc', requestId: 'r1' }, metodo: 'pc.status' }).ctx;
  for (const ctx of [a, b, c]) assert.deepEqual(validarRequestContext(ctx), { ok: true, erros: [] });
  const forma = (x) => Object.keys(x).sort().join(',');
  assert.equal(forma(a), forma(b)); assert.equal(forma(b), forma(c));
  assert.deepEqual([a.channel.type, b.channel.type, c.channel.type], ['discord', 'android', 'desktop']);
  assert.deepEqual([a.principal.type, b.principal.type, c.principal.type], ['owner', 'owner', 'owner']);
  assert.equal(a.principal.authLevel, 'discord-session'); assert.equal(b.principal.authLevel, 'bearer'); assert.equal(c.principal.authLevel, 'local-secret');
  assert.equal(a.timezone, 'America/Cuiaba');
});
await test('o papel vem do backend: membro num servidor é member com escopo público; voz vira origem voice', () => {
  const { ctx } = doTurnoDoChat(turno(OUTRO, { guildId: '444444444444444444', voz: true }), { meta: { role: 'bot' }, prompt: 'x' });
  assert.equal(ctx.principal.type, 'member'); assert.equal(ctx.memoryScope, 'public'); assert.equal(ctx.channel.kind, 'public'); assert.equal(ctx.origin.type, 'voice');
});
await test('rotas da API viram ferramentas do registro; leitura abstém; cliente desconhecido é o painel', () => {
  assert.equal(ferramentaDaRota('POST', '/v1/admin/restart'), 'api.reiniciar');
  assert.equal(ferramentaDaRota('DELETE', '/v1/admin/bans/123'), 'api.bans');
  assert.equal(ferramentaDaRota('GET', '/v1/me'), null);
  assert.match(ferramentaDaRota('POST', '/v1/nao/existe'), /^api\.desconhecida/);
  assert.equal(canalDoCliente('qualquer'), 'panel'); assert.equal(canalDoCliente('Desktop'), 'desktop');
});

section('2. off (padrão) não chama nada');
await test('sem a chave o modo é off; chave inválida também é off', () => {
  assert.equal(modoDaFachada({}), 'off'); assert.equal(modoDaFachada({ YUI_FACHADA: 'ligado' }), 'off'); assert.equal(modoDaFachada({ YUI_FACHADA: ' Sombra ' }), 'sombra');
});
await test('em off a sombra não agenda, não monta o contexto, não interpreta e não registra', async () => {
  const { f, c } = dubles({ env: {} });
  let montou = 0;
  assert.equal(f.sombra(() => { montou += 1; return null; }), false);
  assert.equal(emSombra(() => { montou += 1; }, {}), false);
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual([montou, c.agendar, c.interpretar, c.linhas.length, c.executar], [0, 0, 0, 0, 0]);
});

section('3. Sombra não executa nem atrasa');
await test('sombra volta na hora (só agenda); a decisão roda depois e NUNCA executa, mesmo permitida', async () => {
  const { f, c, rodarAgendadas } = dubles();
  let montou = 0;
  const ctx = doPedidoDaApi(buildContext({ platform: 'api', userId: DONO, isDM: true }), { method: 'POST', pathname: '/v1/admin/gateway/reset', local: true }).ctx;
  const t0 = process.hrtime.bigint();
  assert.equal(f.sombra(() => { montou += 1; return { ctx, entrada: { intencao: { id: 'api.gateway_reset' } } }; }), true);
  assert.ok(Number(process.hrtime.bigint() - t0) / 1e6 < 50, 'a sombra não pode atrasar a resposta');
  assert.equal(montou, 0, 'nada é montado no caminho da resposta');
  await rodarAgendadas();
  assert.equal(montou, 1); assert.equal(c.linhas.length, 1);
  assert.equal(c.linhas[0].decisao, 'allow'); assert.equal(c.linhas[0].executaria, true); assert.equal(c.linhas[0].executou, false); assert.equal(c.linhas[0].modo, 'sombra');
  assert.equal(c.executar, 0);
});
await test('ativo sem a B2.4 (execucaoLiberada falsa) também não executa', async () => {
  const { f, c } = dubles({ env: { YUI_FACHADA: 'ativo' } });
  const ctx = doPedidoDaApi(buildContext({ platform: 'api', userId: DONO, isDM: true }), { method: 'POST', pathname: '/v1/admin/gateway/reset', local: true }).ctx;
  const r = await f.conduzir(ctx, { intencao: { id: 'api.gateway_reset' } });
  assert.equal(r.decisao, 'allow'); assert.equal(r.executou, false); assert.equal(c.executar, 0);
});
await test('a sombra engole erro do montador e do interpretador (nunca lança)', async () => {
  const { f, c, rodarAgendadas } = dubles({ interpretar: () => { throw new Error('boom'); } });
  assert.equal(f.sombra(() => { throw new Error('x'); }), true);
  const ctx = doTurnoDoChat(turno(DONO), { meta: { role: 'bot' }, prompt: 'oi' }).ctx;
  f.sombra(() => ({ ctx, entrada: { texto: 'oi' } }));
  await rodarAgendadas();
  assert.equal(c.linhas.length, 1); assert.equal(c.linhas[0].decisao, 'deny'); assert.equal(c.executar, 0);
});

section('4. Registro da decisão');
await test('a linha leva hash do texto e da pessoa, nunca o texto nem o id', async () => {
  const { f, c } = dubles();
  const { ctx, entrada } = doTurnoDoChat(turno(DONO), { meta: { role: 'bot' }, prompt: 'segredo do dono 12345', step: 1 });
  await f.conduzir(ctx, entrada);
  const json = JSON.stringify(c.linhas[0]);
  assert.ok(!json.includes('segredo do dono')); assert.ok(!json.includes(DONO));
  assert.equal(c.linhas[0].textoHash, hashCurto('segredo do dono 12345')); assert.equal(c.linhas[0].principalHash, hashCurto(DONO));
  assert.equal(c.linhas[0].interpretacao, 'abstain'); assert.equal(c.linhas[0].canal, 'discord'); assert.equal(c.linhas[0].ponto, 'chat.turn');
});
await test('registro proporcional: classe alta leva hash dos parâmetros e a aprovação exigida; classe baixa só o resumo', async () => {
  const { f, c } = dubles();
  const base = buildContext({ platform: 'api', userId: DONO, isDM: true });
  await f.conduzir(doPedidoDaApi(base, { method: 'POST', pathname: '/v1/admin/restart', local: true, requestId: 'a' }).ctx, { intencao: { id: 'api.reiniciar' }, params: {} });
  await f.conduzir(doPedidoDaApi(base, { method: 'POST', pathname: '/v1/admin/gateway/reset', local: true, requestId: 'b' }).ctx, { intencao: { id: 'api.gateway_reset' } });
  assert.equal(c.linhas[0].riskClass, 7); assert.ok('paramsHash' in c.linhas[0]); assert.ok(c.linhas[0].decisao === 'confirm' || c.linhas[0].decisao === 'deny');
  assert.ok(!('paramsHash' in c.linhas[1]));
});
await test('o gravador em arquivo escreve logs/fachada.jsonl (caminho de YUI_FACHADA_LOG), uma linha JSON por decisão', async () => {
  const arquivo = path.join(tmp, 'logs', 'fachada.jsonl');
  const f = criarFachada({ env: { YUI_FACHADA: 'sombra', YUI_FACHADA_LOG: arquivo }, engine });
  f.sombra(() => doTurnoDoChat(turno(DONO), { meta: { role: 'bot' }, prompt: 'texto que não pode aparecer' }));
  for (let i = 0; i < 100 && !(fs.existsSync(arquivo) && fs.readFileSync(arquivo, 'utf8').endsWith('\n')); i += 1) await new Promise((r) => setTimeout(r, 10));
  const conteudo = fs.readFileSync(arquivo, 'utf8');
  assert.equal(conteudo.trim().split('\n').length, 1); assert.ok(!conteudo.includes('texto que não pode'));
  assert.equal(JSON.parse(conteudo).modo, 'sombra');
});

section('5. Segurança pela fachada');
await test('ferramenta fora do registro é negada (default-deny)', async () => {
  const { f, c } = dubles();
  const ctx = doPedidoDaApi(buildContext({ platform: 'api', userId: DONO, isDM: true }), { method: 'POST', pathname: '/v1/nao/existe', local: true }).ctx;
  const r = await f.conduzir(ctx, doPedidoDaApi(buildContext({ platform: 'api', userId: DONO, isDM: true }), { method: 'POST', pathname: '/v1/nao/existe' }).entrada);
  assert.equal(r.decisao, 'deny'); assert.match(r.motivo, /fora do registro/); assert.equal(c.executar, 0);
});
await test('papel, canal, parâmetros e contexto inválido são negados; ação crítica pede aprovação no PC', async () => {
  const { f } = dubles();
  const membro = doPedidoDaApi(buildContext({ platform: 'api', userId: OUTRO, isDM: true }), { method: 'POST', pathname: '/v1/admin/restart' }).ctx;
  assert.equal((await f.conduzir(membro, { intencao: { id: 'api.reiniciar' } })).decisao, 'deny');
  const donoApp = doPedidoDaApi(buildContext({ platform: 'api', userId: DONO, isDM: true }), { method: 'POST', pathname: '/v1/admin/restart', cliente: 'android', requestId: 'c' }).ctx;
  assert.match((await f.conduzir(donoApp, { intencao: { id: 'api.reiniciar' } })).motivo, /canal android/);
  const donoPc = doPedidoDaApi(buildContext({ platform: 'api', userId: DONO, isDM: true }), { method: 'POST', pathname: '/v1/admin/radio/1', local: true, requestId: 'd' }).ctx;
  assert.match((await f.conduzir(donoPc, { intencao: { id: 'api.radio' }, params: { inventado: 1 } })).motivo, /parâmetros inválidos/);
  assert.match((await f.conduzir({ requestId: 'x' }, {})).motivo, /contexto inválido/);
  const ia = await f.conduzir({ ...donoPc, requestId: 'e' }, { intencao: { id: 'api.ia_config' } });
  assert.equal(ia.decisao, 'confirm'); assert.equal(ia.aprovacao.level, 'CRITICAL'); assert.equal(ia.aprovacao.allowedApprovalOrigin, 'LOCAL_PC');
});

section('6. Idempotência');
await test('a mesma chave devolve a mesma resposta sem interpretar nem registrar de novo; outra pessoa com a mesma chave decide à parte', async () => {
  const { f, c } = dubles();
  const { ctx, entrada } = doTurnoDoChat(turno(DONO), { meta: { role: 'bot', idem: 'chat.turn:9:1' }, prompt: 'oi' });
  const r1 = await f.conduzir(ctx, entrada);
  const r2 = await f.conduzir(ctx, entrada);
  assert.equal(r1.replay, false); assert.equal(r2.replay, true); assert.equal(r2.decisao, r1.decisao);
  assert.equal(c.interpretar, 1); assert.equal(c.linhas.length, 1);
  const outro = doTurnoDoChat(turno(OUTRO), { meta: { role: 'bot', idem: 'chat.turn:9:1' }, prompt: 'oi' });
  assert.equal((await f.conduzir(outro.ctx, outro.entrada)).replay, false);
  assert.equal(c.interpretar, 2);
});

section('7. Pontos de entrada (B2.6)');
await test('cérebro chat.turn e API chamam a fachada só por emSombra (nada no caminho da resposta)', () => {
  const conversa = fs.readFileSync(path.join(repoRoot, 'src', 'cerebro', 'conversa.js'), 'utf8');
  const api = fs.readFileSync(path.join(repoRoot, 'src', 'core', 'api', 'server.js'), 'utf8');
  assert.match(conversa, /emSombra\(\(\) => doTurnoDoChat\(/);
  assert.match(api, /emSombra\(\(\) => doPedidoDaApi\(/);
  for (const fonte of [conversa, api]) assert.ok(!/\bconduzir\(/.test(fonte), 'ponto de entrada não pode esperar a fachada');
});

console.log(`\n${passed} verificações ok${failures.length ? `, ${failures.length} FALHARAM:\n - ${failures.join('\n - ')}` : ''}`);
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(failures.length ? 1 : 0);
