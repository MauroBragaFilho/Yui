// A Yui num PC da casa ("Yui no Orion", modelos yui-local-*): src/core/desktop/yuiLocal.js e a rota do chat do Desktop. O LM Studio é um servidor falso em 127.0.0.1;
// nunca a rede, nunca um provedor de IA. Armazenamento temporário, sem Discord.
// Execução: npm run test:desktoplocal   (node tests/test-desktop-yui-local.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-desktop-local-'));
const DONO = '111111111111111111';
Object.assign(process.env, {
  DATABASE_DIR: tmp, YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: DONO, YUI_TRUSTED_IDS: '', YUI_MEMORY_ENABLED: 'true', YUI_ALERTS: 'false',
  LOG_LEVEL: 'error', YUI_APPROVALS_FILE: '', YUI_FUSO: 'America/Cuiaba', YUI_DESKTOP: 'ativo', YUI_DESKTOP_LOG: path.join(tmp, 'desktop.jsonl'), YUI_HISTORICO_COMPARTILHADO: 'false',
  YUI_REMINDERS_FILE: path.join(tmp, 'lembretes.json'), YUI_GOOGLE_TOKEN_ARQUIVO: path.join(tmp, 'sem-token.json'),
});
for (const k of ['YUI_POLICY_MODE', 'YUI_READ_ONLY', 'AI_PRIVATE_LOCAL_ONLY', 'YUI_DESKTOP_AGENTE_MODELO', 'YUI_DESKTOP_AGENTE_SYSTEM_KB', 'YUI_DESKTOP_LOCAL', 'YUI_DESKTOP_LOCAL_URL', 'YUI_DESKTOP_LOCAL_MODELO',
  'YUI_DESKTOP_LOCAL_TOKEN', 'YUI_DESKTOP_LOCAL_NOME', 'YUI_DESKTOP_LOCAL_OCIOSO_MIN', 'YUI_GOOGLE', 'YUI_LAB']) delete process.env[k];

const { initMemory } = await import('../src/core/index.js');
const { buildContext } = await import('../src/core/permissions.js');
const { despacharRotaDesktop, criarFioDoDesktop } = await import('../src/core/desktop/rotas.js');
const { criarConversas } = await import('../src/core/desktop/conversas.js');
const { hashDaSessao } = await import('../src/core/cumprimento.js');
const { criarMemoriaDoTurno } = await import('../src/core/desktop/ferramentasServidor.js');
const L = await import('../src/core/desktop/yuiLocal.js');
await initMemory();

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`  ok   ${name}`); };
const AGORA = new Date('2026-12-17T15:00:00Z');
const CTX = { ...buildContext({ platform: 'api', userId: DONO, isDM: true }), principal: { tipo: 'aparelho', aparelhoId: 'ap-local-1', userId: DONO }, canal: 'desktop:owner' };
const MODELO = L.MODELO_LOCAL_PADRAO;

// ── o LM Studio falso ──
const U = (t) => ({ role: 'user', content: t });
const texto = (content) => ({ choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 900, completion_tokens: 12, total_tokens: 912 } });
const chamando = (name, args = {}) => ({ choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: 'x1', type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 900, completion_tokens: 12, total_tokens: 912 } });
const lm = {};
function zerar(extra = {}) {
  Object.assign(lm, {
    pedidos: [], chats: [], seq: 0, emCurso: 0, maximo: 0, senha: null, carga: null, atraso: 0,
    modelos: [{ type: 'llm', key: MODELO, loaded_instances: [] }, { type: 'llm', key: 'outro/modelo', loaded_instances: [] }], responder: () => texto('Oi!'), ...extra,
  });
}
zerar();
const carregadas = () => lm.modelos.flatMap((m) => m.loaded_instances.map((i) => [m.key, i.config.context_length]));
const srvLm = http.createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c;
  const corpo = b ? JSON.parse(b) : null;
  const manda = (s, j) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(typeof j === 'string' ? j : JSON.stringify(j)); };
  lm.pedidos.push({ rota: `${req.method} ${req.url}`, corpo, auth: req.headers.authorization ?? null });
  if (lm.senha && req.headers.authorization !== `Bearer ${lm.senha}`) return manda(401, { error: 'unauthorized' });
  if (req.url === '/api/v1/models') return manda(200, { models: lm.modelos });
  if (req.url === '/api/v1/models/unload') { for (const m of lm.modelos) m.loaded_instances = m.loaded_instances.filter((i) => i.id !== corpo.instance_id); return manda(200, { instance_id: corpo.instance_id }); }
  if (req.url === '/api/v1/models/load') {
    if (lm.carga) return manda(lm.carga, { error: { message: 'failed to allocate' } });
    lm.seq += 1; const id = `inst-${lm.seq}`;
    lm.modelos.find((m) => m.key === corpo.model).loaded_instances.push({ id, config: { context_length: corpo.context_length } });
    return manda(200, { instance_id: id, load_config: { context_length: corpo.context_length } });
  }
  lm.chats.push(corpo); lm.emCurso += 1; lm.maximo = Math.max(lm.maximo, lm.emCurso);
  if (lm.atraso) await new Promise((r) => setTimeout(r, lm.atraso));
  lm.emCurso -= 1;
  const r = lm.responder(corpo, lm.chats.length);
  return r?.erro ? manda(r.erro, r.corpo ?? {}) : manda(200, r);
});
await new Promise((r) => srvLm.listen(0, '127.0.0.1', r));
const URL_LM = `http://127.0.0.1:${srvLm.address().port}`;
const ENV = (extra = {}) => ({ ...process.env, YUI_DESKTOP_LOCAL: 'ativo', YUI_DESKTOP_LOCAL_URL: URL_LM, ...extra });

// ── a rota ──
const cfg = { deps: {} };
const srv = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  despacharRotaDesktop({ route: `${req.method} ${url.pathname}`, req, res, url, ctx: CTX, deps: { ligado: () => true, agora: () => AGORA, cache: { em: 0, valor: null }, ...cfg.deps } })
    .then((tratou) => { if (!tratou) { res.writeHead(418); res.end('{}'); } });
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
async function chat(body, headers = {}) {
  const res = await fetch(`${base}/v1/desktop/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const t = await res.text();
  let json = null; try { json = JSON.parse(t); } catch { /* SSE */ }
  return { status: res.status, json, texto: t, fala: json?.choices?.[0]?.message?.content, calls: json?.choices?.[0]?.message?.tool_calls };
}
const nuvem = { usada: 0 };
const naoNuvem = async () => { nuvem.usada += 1; throw new Error('a nuvem não devia ser chamada'); };
const F = (name, description = 'Faz algo.', properties = { path: { type: 'string' } }) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties } } });
const APP = [F('Read'), F('Edit'), F('Bash'), F('Task'), F('Skill')];
function servidorFalso(nomes = ['yui_memoria_buscar', 'yui_lembretes_criar', 'yui_lembretes_listar']) {
  const executadas = [];
  return { executadas, listar: (_c, doApp) => nomes.filter((n) => !doApp.has(n)).map((n) => F(n, 'Ferramenta da Yui.', { texto: { type: 'string' } })), executar: async (p) => { executadas.push([p.nome, p.argumentos]); return { conteudo: `FEITO-${p.nome}`, decisao: 'allow', executou: true }; } };
}
let memoria = 'MEMORIA-UM: a gata se chama Pipoca';
let pastaSeq = 0;
function usar(deps = {}) {
  pastaSeq += 1;
  const conversas = criarConversas({ env: { ...process.env, DATABASE_DIR: path.join(tmp, `c${pastaSeq}`) }, agora: () => AGORA.getTime() });
  cfg.deps = { env: ENV(), ai: { chatTurn: naoNuvem }, modeloAgente: naoNuvem, persona: () => 'PERSONA-DA-YUI\n\nHoje é quinta-feira, 11:00 (Cuiabá).', montarMemoria: () => memoria, capturar: () => {}, fio: criarFioDoDesktop(), conversas, servidor: servidorFalso(), yuiLocal: L.criarYuiLocal(), contextoLocal: criarMemoriaDoTurno(), ...deps };
  return conversas;
}
const linhas = () => fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8').split('\n').filter((l) => l.includes('"desktop.chat"')).map((l) => JSON.parse(l));
// a conversa é guardada pelo resumo do id do app: procurar pelo nome solto nunca acha nada, e "não gravou" passaria sempre
const ID_DA_CONVERSA = hashDaSessao('conversa-local-1');
const pedido = (extra = {}) => ({ model: 'yui-local-32k', prompt_cache_key: 'conversa-local-1', messages: [{ role: 'system', content: 'CONTEXTO-DO-APP pasta C:/proj' }, U('qual o nome da minha gata?')], tools: APP, ...extra });

console.log('A Yui num PC da casa (yui-local-*)');

await test('configuração: desligada por padrão; só endereço da rede do dono; modelo, nome e tempo parado com padrão', () => {
  assert.equal(L.configDoLocal({}).ligada, false); assert.deepEqual(L.modelosLocais({}), []);
  for (const YUI_DESKTOP_LOCAL of ['', 'off', 'true', 'sim']) assert.equal(L.configDoLocal(ENV({ YUI_DESKTOP_LOCAL })).ligada, false);
  for (const u of ['', 'http://exemplo.com:4321', 'http://8.8.8.8:4321', 'ftp://192.168.0.5', 'http://u:s@192.168.0.5:4321']) assert.equal(L.configDoLocal(ENV({ YUI_DESKTOP_LOCAL_URL: u })).motivo, 'url-invalida', u);
  const c = L.configDoLocal(ENV({ YUI_DESKTOP_LOCAL_URL: 'http://192.168.0.5:4321/v1/', YUI_DESKTOP_LOCAL_MODELO: 'a b', YUI_DESKTOP_LOCAL_NOME: 'Meu <PC>' }));
  assert.equal(c.origem, 'http://192.168.0.5:4321'); assert.equal(c.modelo, MODELO); assert.equal(c.nome, 'Meu PC'); assert.equal(c.ociosoMs, 900_000);
  assert.equal(L.configDoLocal(ENV({ YUI_DESKTOP_LOCAL_OCIOSO_MIN: '0' })).ociosoMs, 0);
  assert.deepEqual(L.modelosLocais(ENV()).map((m) => [m.id, m.name]), [['yui-local-16k', 'Yui no Orion (16 mil)'], ['yui-local-32k', 'Yui no Orion (32 mil)'], ['yui-local-64k', 'Yui no Orion (64 mil)']]);
});

await test('GET /v1/desktop/models: os três só aparecem com a chave ligada', async () => {
  const ler = async () => (await (await fetch(`${base}/v1/desktop/models`)).json()).data.map((m) => m.id);
  usar(); assert.deepEqual(await ler(), ['yui', 'yui-programador', 'yui-local-16k', 'yui-local-32k', 'yui-local-64k']);
  usar({ env: { ...process.env } }); assert.deepEqual(await ler(), ['yui', 'yui-programador']);
});

await test('o caminho inteiro: confere o modelo, carrega com o contexto pedido, responde com a persona e a memória, grava a conversa e não toca na nuvem', async () => {
  zerar({ senha: 'chave-de-teste', responder: () => texto('A Pipoca!') });
  const conversas = usar({ env: ENV({ YUI_DESKTOP_LOCAL_TOKEN: 'chave-de-teste' }) });
  const r = await chat(pedido());
  assert.equal(r.status, 200, r.texto); assert.equal(r.fala, 'A Pipoca!'); assert.equal(r.json.model, 'yui-local-32k'); assert.equal(r.json.usage.prompt_tokens, 900);
  assert.deepEqual(lm.pedidos.map((p) => p.rota), ['GET /api/v1/models', 'POST /api/v1/models/load', 'POST /v1/chat/completions']);
  assert.ok(lm.pedidos.every((p) => p.auth === 'Bearer chave-de-teste'));
  assert.deepEqual(lm.pedidos[1].corpo, { model: MODELO, context_length: 32_768, flash_attention: true, echo_load_config: true });
  const c = lm.chats[0];
  assert.equal(c.model, 'inst-1'); assert.equal(c.reasoning_effort, 'none'); assert.ok(c.max_tokens >= 256 && c.max_tokens <= 2048);
  const [sistema, fala] = [c.messages[0].content, c.messages.at(-1).content];
  assert.match(sistema, /^PERSONA-DA-YUI/); assert.match(sistema, /MODO AGENTE: YUI DESKTOP/); assert.match(sistema, /CONTEXTO-DO-APP/);
  assert.ok(!/MEMORIA-UM|Hoje é|11:00/.test(sistema), 'o que muda fica fora do sistema');
  assert.match(fala, /^\[Contexto da Yui[\s\S]*Hoje é quinta-feira[\s\S]*MEMORIA-UM[\s\S]*\[Fim do contexto\]\n\nqual o nome da minha gata\?$/);
  assert.deepEqual(c.tools.map((t) => t.function.name), ['Read', 'Edit', 'Bash', 'yui_memoria_buscar', 'yui_lembretes_criar', 'yui_lembretes_listar'], 'sem Task nem Skill');
  // o segundo pedido usa o modelo já carregado e o MESMO sistema; a conversa guardada não leva o bloco de contexto
  memoria = 'MEMORIA-DOIS'; await chat(pedido({ messages: [U('e o que ela come?')] }));
  assert.equal(lm.pedidos.filter((p) => p.rota.endsWith('/load')).length, 1);
  assert.deepEqual(lm.chats[1].messages.slice(1, -1).map((m) => m.content), ['qual o nome da minha gata?', 'A Pipoca!']);
  assert.match(lm.chats[1].messages.at(-1).content, /MEMORIA-DOIS/);
  assert.ok(!JSON.stringify(conversas.listar?.() ?? '').includes('Contexto da Yui'));
  assert.match(JSON.stringify(conversas.obter(ID_DA_CONVERSA)), /A Pipoca!/, 'a resposta boa fica na conversa');
  const l = linhas().at(-1); const dado = l.data ?? l;
  assert.equal(dado.local, 'yui-local-32k'); assert.ok(!JSON.stringify(l).includes('Pipoca'));
  assert.equal(nuvem.usada, 0); memoria = 'MEMORIA-UM: a gata se chama Pipoca';
});

await test('trocar o contexto: tira o mesmo modelo com outro tamanho antes de carregar; o modelo que o dono carregou de outro tipo fica', async () => {
  zerar(); lm.modelos[1].loaded_instances.push({ id: 'do-dono', config: { context_length: 4096 } });
  usar();
  await chat(pedido()); await chat(pedido({ model: 'yui-local-64k' })); await chat(pedido({ model: 'YUI-LOCAL-16K' }));
  assert.deepEqual(lm.pedidos.filter((p) => p.rota.endsWith('/load')).map((p) => p.corpo.context_length), [32_768, 65_536, 16_384]);
  assert.deepEqual(lm.pedidos.filter((p) => p.rota.endsWith('/unload')).map((p) => p.corpo.instance_id), ['inst-1', 'inst-2']);
  assert.deepEqual(carregadas(), [[MODELO, 16_384], ['outro/modelo', 4096]]);
});

await test('16 mil é só conversa: sem ferramentas nem contexto do app, com as da Yui; sem "tools" no pedido também responde o PC, nunca a nuvem', async () => {
  zerar(); usar();
  await chat(pedido({ model: 'yui-local-16k' }));
  const c = lm.chats[0];
  assert.deepEqual(c.tools.map((t) => t.function.name), ['yui_memoria_buscar', 'yui_lembretes_criar', 'yui_lembretes_listar']);
  assert.ok(!/CONTEXTO-DO-APP|MODO AGENTE/.test(c.messages[0].content)); assert.match(c.messages[0].content, /CONVERSA NO YUI DESKTOP/); assert.match(c.messages[0].content, /PERSONA-DA-YUI/);
  for (const tools of [undefined, []]) { const r = await chat(pedido({ tools })); assert.equal(r.status, 200, r.texto); assert.equal(r.fala, 'Oi!'); }
  assert.equal(nuvem.usada, 0);
});

await test('nunca vira um "yui" comum: chave desligada responde a frase; tamanho desconhecido ou origem "programa" é 400; a "yui" e a Programadora seguem no caminho delas', async () => {
  zerar(); const conversas = usar({ env: { ...process.env } });
  const r = await chat(pedido()); assert.equal(r.status, 200); assert.match(r.fala, /desligada no servidor/); assert.equal(lm.pedidos.length, 0);
  assert.equal(conversas.obter(ID_DA_CONVERSA), null);
  usar(); assert.equal((await chat(pedido({ model: 'yui-local-99k' }))).status, 400);
  assert.equal((await chat(pedido(), { 'X-Yui-Origem': 'programa', 'X-Yui-Programa': 'x' })).status, 400);
  assert.equal(nuvem.usada, 0);
  const vistos = [];
  usar({ modeloAgente: async (a) => { vistos.push(a); return { message: { role: 'assistant', content: 'ok' }, usage: null }; } });
  for (const model of ['yui', 'yui-programador']) assert.equal((await chat(pedido({ model }))).json.model, model);
  assert.equal(vistos.length, 2); assert.match(vistos[0].messages[0].content, /MEMORIA-UM/); assert.equal(vistos[0].messages.at(-1).content, 'qual o nome da minha gata?'); assert.equal(lm.pedidos.length, 0);
});

await test('falhas em frases claras, sem gravar e sem nuvem: PC fora, chave recusada, modelo ausente (nada é enviado), sem memória na placa, resposta estranha', async () => {
  const casos = [
    [{}, { YUI_DESKTOP_LOCAL_URL: 'http://127.0.0.1:1' }, /O Orion não respondeu agora/, 'fora'],
    [{ senha: 'outra' }, {}, /recusou a chave de acesso/, 'sem-acesso'],
    [{ modelos: [{ key: 'outro/modelo', loaded_instances: [] }] }, {}, /não está baixado/, 'sem-modelo'],
    [{ carga: 500 }, {}, /não conseguiu carregar o modelo com 32 mil de contexto/, 'carga'],
    [{ responder: () => ({ erro: 500, corpo: { error: 'boom' } }) }, {}, /não consegui ler/, 'resposta'],
    [{ responder: () => '<html>' }, {}, /não consegui ler/, 'resposta'],
  ];
  for (const [doLm, env, frase, motivo] of casos) {
    zerar(doLm); const conversas = usar({ env: ENV(env) });
    const r = await chat(pedido());
    assert.equal(r.status, 200, r.texto); assert.match(r.fala, frase); assert.equal(conversas.obter(ID_DA_CONVERSA), null, motivo);
    assert.equal((linhas().at(-1).data ?? linhas().at(-1)).falhaDoLocal, motivo);
    if (['sem-acesso', 'sem-modelo', 'carga'].includes(motivo)) assert.equal(lm.chats.length, 0, 'nenhum texto foi enviado');
  }
  assert.equal(nuvem.usada, 0);
});

await test('o PC falha NO MEIO da tarefa: a frase avisa, a trilha fica na conversa e o "continua" segue sem ler de novo; a nuvem nunca entra', async () => {
  let fora = false;
  zerar({ responder: (_c, n) => (fora ? { erro: 500, corpo: { error: 'boom' } } : n === 1 ? chamando('Read', { path: 'a.js' }) : texto('Segui de onde parei.')) });
  const conversas = usar();
  const r1 = await chat(pedido()); assert.equal(r1.calls[0].function.name, 'Read');
  fora = true;
  const comResultado = [...pedido().messages, { role: 'assistant', content: null, tool_calls: r1.calls }, { role: 'tool', tool_call_id: r1.calls[0].id, content: 'CONTEUDO-DO-A-JS' }];
  const r2 = await chat(pedido({ messages: comResultado }));
  assert.equal(r2.status, 200, r2.texto); assert.match(r2.fala, /não consegui ler/); assert.ok(r2.fala.endsWith(L.FICOU_GUARDADO));
  assert.equal((linhas().at(-1).data ?? linhas().at(-1)).falhaDoLocal, 'resposta');
  assert.match(JSON.stringify(conversas.obter(ID_DA_CONVERSA)), /CONTEUDO-DO-A-JS/);
  fora = false;
  const r3 = await chat(pedido({ messages: [...comResultado, { role: 'assistant', content: r2.fala }, U('continua')] }));
  assert.equal(r3.fala, 'Segui de onde parei.'); assert.match(JSON.stringify(lm.chats.at(-1).messages), /CONTEUDO-DO-A-JS/);
  assert.equal(nuvem.usada, 0);
});

await test('o PC falha depois de a Yui já ter usado uma ferramenta dela no mesmo pedido: o que ela leu também fica', async () => {
  zerar({ responder: (_c, n) => (n === 1 ? chamando('yui_memoria_buscar', { texto: 'gata' }) : { erro: 500, corpo: { error: 'boom' } }) });
  const servidor = servidorFalso(); const conversas = usar({ servidor });
  const r = await chat(pedido());
  assert.equal(servidor.executadas.length, 1); assert.ok(r.fala.endsWith(L.FICOU_GUARDADO)); assert.match(JSON.stringify(conversas.obter(ID_DA_CONVERSA)), /FEITO-yui_memoria_buscar/);
  assert.equal(nuvem.usada, 0);
});

await test('texto maior que o contexto: corta do mais antigo, sempre com o pedido; se o modelo ainda recusar, tenta uma vez menor e depois avisa', async () => {
  zerar({ responder: (_c, n) => (n === 1 ? { erro: 400, corpo: { error: 'The number of tokens exceeds the context length' } } : texto('Coube.')) });
  usar();
  const lote = (i) => [{ role: 'assistant', content: null, tool_calls: [{ id: `l${i}`, type: 'function', function: { name: 'Read', arguments: '{}' } }] }, { role: 'tool', tool_call_id: `l${i}`, content: `ARQ-${i}-`.padEnd(30_000, 'x') }];
  const grande = pedido({ messages: [U('PEDIDO-DE-AGORA'), ...[1, 2, 3, 4, 5].flatMap(lote)] });
  const r = await chat(grande); assert.equal(r.fala, 'Coube.');
  const tam = (c) => c.messages.reduce((n, m) => n + String(m.content ?? '').length, 0);
  assert.ok(tam(lm.chats[0]) <= L.charsDoLocal(L.TAMANHOS_LOCAIS['yui-local-32k'])); assert.ok(tam(lm.chats[1]) < tam(lm.chats[0]));
  for (const c of lm.chats) { assert.ok(c.messages.some((m) => String(m.content).endsWith('PEDIDO-DE-AGORA'))); assert.match(c.messages.at(-1).content, /^ARQ-5-/); }
  zerar({ responder: () => ({ erro: 400, corpo: { error: 'context length exceeded' } }) }); usar();
  assert.match((await chat(grande)).fala, /não coube nos 32 mil/); assert.equal(lm.chats.length, 2);
});

await test('ferramentas enxutas: descrições curtas antes de tirar alguma; tipos, enum e obrigatórios intactos; as mais úteis ficam', () => {
  const g = (name) => ({ type: 'function', function: { name, description: 'd'.repeat(4000), parameters: { type: 'object', $schema: 'x', properties: { description: { type: 'string', description: 'e'.repeat(500) }, modo: { type: 'string', enum: ['a', 'b'], description: 'f'.repeat(500) }, itens: { type: 'array', items: { anyOf: [{ type: 'string' }, { type: 'object', properties: { op: { const: 'x' } }, required: ['op'] }] } } }, required: ['modo'] } } });
  const lista = ['Zeta', 'Read', 'Task', 'Edit', 'mcp_x'].map(g);
  const cabe = L.enxugarFerramentas(lista, 6000);
  assert.deepEqual(cabe.map((t) => t.function.name), ['Zeta', 'Read', 'Edit', 'mcp_x']); assert.ok(JSON.stringify(cabe).length <= 6000);
  const p = cabe[1].function.parameters;
  assert.deepEqual(Object.keys(p.properties), ['description', 'modo', 'itens']); assert.deepEqual(p.properties.modo.enum, ['a', 'b']); assert.deepEqual(p.required, ['modo']); assert.deepEqual(p.properties.itens, lista[1].function.parameters.properties.itens);
  assert.deepEqual(L.enxugarFerramentas(lista, 1200).map((t) => t.function.name), ['Read', 'Edit']);
  assert.deepEqual(L.enxugarFerramentas(lista, 0), []); assert.equal(L.enxugarFerramentas([F('Read')], 9999)[0].function.description, 'Faz algo.');
});

await test('a chamada escrita como texto vira chamada: a da Yui executa no servidor, a do app volta ao app; só linha inteira, ferramenta oferecida e valores legíveis', async () => {
  zerar({ responder: (_c, n) => texto(n === 1 ? 'yui_lembretes_criar(texto="regar as plantas", quando=\'amanhã às 9h\')' : n === 2 ? 'Vou ver.\n```\nRead(path="C:/a.js")\n```' : 'ok') });
  const servidor = servidorFalso(); usar({ servidor });
  const r = await chat(pedido({ messages: [U('me lembra de regar as plantas')] }));
  assert.deepEqual(servidor.executadas, [['yui_lembretes_criar', '{"texto":"regar as plantas","quando":"amanhã às 9h"}']]);
  assert.equal(r.calls[0].function.name, 'Read'); assert.equal(r.calls[0].function.arguments, '{"path":"C:/a.js"}'); assert.equal(r.fala, 'Vou ver.');
  const nomes = new Set(['Read', 'yui_x']);
  for (const t of ['use Read(path) para ler', 'Read(path=C:/a)', 'Bash(command="dir")', 'Read("a.js")', 'texto comum (com parênteses)']) assert.equal(L.chamadasNoTexto(t, nomes), null, t);
  assert.deepEqual(JSON.parse(L.chamadasNoTexto('yui_x({"a":[1]})', nomes).calls[0].function.arguments), { a: [1] });
  assert.deepEqual(JSON.parse(L.chamadasNoTexto('`yui_x(t=\'diz "oi"\', n=-2, b=True)`', nomes).calls[0].function.arguments), { t: 'diz "oi"', n: -2, b: true });
});

await test('"lembrete criado" sem criar: uma nova chamada com o aviso; se insistir, a frase honesta; conversa comum e turno com ferramenta não passam por isso', async () => {
  const MENTIRA = 'Amanhã às 9h, lembrete criado! 🌱';
  zerar({ responder: (_c, n) => (n === 1 ? texto(MENTIRA) : n === 2 ? chamando('yui_lembretes_criar', { texto: 'regar' }) : texto('Pronto, lembrete criado.')) });
  const servidor = servidorFalso(); usar({ servidor });
  const P = pedido({ messages: [U('me lembra de regar as plantas amanhã às 9h')] });
  assert.equal((await chat(P)).fala, 'Pronto, lembrete criado.'); assert.equal(servidor.executadas.length, 1); assert.match(lm.chats[1].messages.at(-1).content, /nada foi feito/);
  zerar({ responder: () => texto(MENTIRA) }); usar();
  assert.equal((await chat(P)).fala, L.TEXTO_NAO_FIZ); assert.equal(lm.chats.length, 2);
  zerar({ responder: () => texto('No fim, o arquivo foi salvo pelo herói.') }); usar();
  assert.match((await chat(pedido({ messages: [U('conta uma história')] }))).fala, /herói/); assert.equal(lm.chats.length, 1);
  // "anota que ..." é gravado pelo código no fim do turno: "anotei" é verdade e não ganha o aviso
  zerar({ responder: () => texto('Anotei!') }); const guardadas = []; usar({ capturar: (_ctx, t) => { guardadas.push(t); } });
  assert.equal((await chat(pedido({ messages: [U('anota que eu gosto de café')] }))).fala, 'Anotei!'); assert.equal(lm.chats.length, 1); assert.deepEqual(guardadas, ['anota que eu gosto de café']);
  for (const t of ['Guardei na memória.', 'Tarefa concluída!', 'Evento marcado na agenda.', 'Pronto, anotei!', 'Criei o evento.', 'Já está agendado.', 'Lembrete adiado para as 10h']) assert.ok(L.afirmaQueFez(t), t);
  for (const t of ['Quer que eu crie um lembrete?', 'Não criei nada.', 'Ainda não há lembretes criados.', 'Vou criar o lembrete.', 'O projeto é horta.']) assert.ok(!L.afirmaQueFez(t), t);
  for (const t of ['me avisa às 10h', 'sim', 'pode criar', 'apaga isso']) assert.ok(L.pedeAcao(t), t);
  for (const t of ['quem é você?', 'conta uma história', 'como foi seu dia?']) assert.ok(!L.pedeAcao(t), t);
});

await test('resposta vazia depois da ferramenta: uma nova chamada com o aviso; vazia de novo, a frase que evita o pedido repetido; sem ferramenta, a frase de falha', async () => {
  const P = pedido({ messages: [U('me lembra de regar as plantas amanhã às 9h')] });
  zerar({ responder: (_c, n) => (n === 1 ? chamando('yui_lembretes_criar', { texto: 'regar' }) : texto(n === 2 ? ' ' : 'Lembrete criado.')) });
  const servidor = servidorFalso(); usar({ servidor });
  assert.equal((await chat(P)).fala, 'Lembrete criado.'); assert.equal(lm.chats.length, 3); assert.match(lm.chats[2].messages.at(-1).content, /veio vazia/); assert.equal(servidor.executadas.length, 1);
  zerar({ responder: (_c, n) => (n === 1 ? chamando('yui_lembretes_criar', { texto: 'regar' }) : texto('')) }); usar();
  const r = await chat(P); assert.equal(r.status, 200); assert.equal(r.fala, L.TEXTO_SEM_FALA); assert.equal(lm.chats.length, 3);
  zerar({ responder: () => texto('') }); usar();
  assert.match((await chat(P)).fala, /não consegui ler/); assert.equal(lm.chats.length, 2);
});

await test('imagem: frase clara, sem descrever na nuvem, sem gravar e sem chamar o PC', async () => {
  zerar(); let vista = 0; const conversas = usar({ visao: async () => { vista += 1; return { text: 'um gato' }; }, env: ENV({ YUI_VISION_ENABLED: 'true' }) });
  for (const t of ['o que é isso?', '']) {
    const r = await chat(pedido({ messages: [{ role: 'user', content: [{ type: 'text', text: t }, { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } }] }] }));
    assert.equal(r.status, 200, r.texto); assert.match(r.fala, /não vejo imagens/); assert.equal(r.json.model, 'yui-local-32k');
  }
  assert.equal(vista, 0); assert.equal(lm.pedidos.length, 0); assert.equal(nuvem.usada, 0); assert.equal(conversas.obter(ID_DA_CONVERSA), null);
});

await test('pedido de um plugin do app (sugestão, "melhorar texto"): só o modelo do PC, com a instrução do plugin, sem persona, memória, conversa nem nuvem', async () => {
  const doPlugin = (extra = {}) => pedido({ prompt_cache_key: 'plugin-complete:afd6a50a-ac4c-451c-8308-b86c009f6ffd', messages: [{ role: 'system', content: 'INSTRUCAO-DO-PLUGIN' }, U('User: oi\nAssistant: olá')], tools: undefined, ...extra });
  zerar({ responder: () => texto('Mostra a gata') }); const antes = nuvem.usada; const capturas = []; const criadas = [];
  const conversas = usar({ ai: { chatTurn: naoNuvem, isolatedChat: naoNuvem }, capturar: (_c, t) => { capturas.push(t); } });
  const anexar = conversas.anexarTurno; conversas.anexarTurno = (...a) => { criadas.push(a); return anexar(...a); };
  const r = await chat(doPlugin());
  assert.equal(r.fala, 'Mostra a gata'); assert.equal(r.json.model, 'yui-local-32k');
  assert.deepEqual(lm.chats.map((c) => c.messages), [[{ role: 'system', content: 'INSTRUCAO-DO-PLUGIN' }, { role: 'user', content: 'User: oi\nAssistant: olá' }]]);
  assert.equal('tools' in lm.chats[0], false);
  assert.deepEqual([capturas, criadas], [[], []]);
  // vazio é uma resposta válida ("nada a sugerir"): uma chamada só, e nada da Yui no lugar
  zerar({ responder: () => texto('') }); assert.equal((await chat(doPlugin())).fala, ''); assert.equal(lm.chats.length, 1);
  // cortada pelo tamanho: o aviso para a pessoa não entra no texto que o plugin vai usar
  zerar({ responder: () => ({ choices: [{ message: { role: 'assistant', content: 'Era uma vez' }, finish_reason: 'length' }] }) }); assert.equal((await chat(doPlugin())).fala, 'Era uma vez');
  // PC fora: erro com a frase, nunca a frase como se fosse a sugestão
  zerar({ modelos: [] }); const falhou = await chat(doPlugin());
  assert.equal(falhou.status, 503); assert.match(falhou.texto, /não está baixado no LM Studio/);
  assert.equal(nuvem.usada, antes);
});

await test('o interpretador (que fala com a nuvem) não vê a mensagem da Yui local; no "yui" comum segue igual', async () => {
  zerar(); const vistos = []; const observador = { iniciar: (x) => { vistos.push(x); return null; } };
  usar({ observador, modeloAgente: async () => ({ message: { role: 'assistant', content: 'ok' }, usage: null }) });
  await chat(pedido()); assert.equal(vistos.length, 0);
  await chat(pedido({ model: 'yui', prompt_cache_key: 'outra-conversa' })); assert.equal(vistos.length, 1);
});

await test('continuação do turno repete o mesmo bloco de contexto (o PC não relê tudo), mesmo com a memória mudando no meio', async () => {
  zerar({ responder: (_c, n) => (n === 1 ? chamando('Read', { path: 'a.js' }) : texto('É o a.js.')) }); usar();
  const r = await chat(pedido());
  memoria = 'MEMORIA-NOVA';
  await chat(pedido({ messages: [...pedido().messages, { role: 'assistant', content: null, tool_calls: r.calls }, { role: 'tool', tool_call_id: r.calls[0].id, content: 'ARQUIVO' }] }));
  const [a, b] = lm.chats.map((c) => c.messages);
  assert.deepEqual(b.slice(0, a.length), a); assert.equal(b.at(-1).content, 'ARQUIVO'); memoria = 'MEMORIA-UM: a gata se chama Pipoca';
});

await test('um pedido por vez, e o modelo parado é descarregado depois do tempo: só o que a Yui carregou', async () => {
  zerar({ atraso: 40 });
  const relogios = []; const novo = () => L.criarYuiLocal({ agendar: (fn, ms) => { const r = { fn, ms, vivo: true }; relogios.push(r); return r; }, cancelar: (r) => { r.vivo = false; } });
  const yuiLocal = novo(); usar({ yuiLocal });
  const rs = await Promise.all([chat(pedido()), chat(pedido({ model: 'yui-local-64k', prompt_cache_key: 'outra' }))]);
  assert.ok(rs.every((r) => r.fala === 'Oi!')); assert.equal(lm.maximo, 1);
  assert.deepEqual(relogios.map((r) => r.vivo), [false, true]); assert.equal(relogios[1].ms, 900_000);
  relogios[1].fn(); for (let i = 0; i < 50 && carregadas().length; i += 1) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(carregadas(), []);
  // carregado pelo dono com o mesmo tamanho: usa e nunca descarrega; com 0, nunca descarrega sozinha
  zerar(); lm.modelos[0].loaded_instances.push({ id: 'do-dono', config: { context_length: 32_768 } }); relogios.length = 0; usar({ yuiLocal: novo() });
  await chat(pedido()); assert.equal(lm.chats[0].model, 'do-dono'); assert.equal(relogios.length, 0);
  zerar(); usar({ yuiLocal: novo(), env: ENV({ YUI_DESKTOP_LOCAL_OCIOSO_MIN: '0' }) }); await chat(pedido()); assert.equal(relogios.length, 0);
});

await test('a resposta cortada pelo tamanho avisa; a saída pedida cabe no tempo que resta', async () => {
  zerar({ responder: () => ({ choices: [{ message: { role: 'assistant', content: 'Era uma vez' }, finish_reason: 'length' }] }) }); usar();
  assert.match((await chat(pedido({ messages: [U('conta uma história longa')] }))).fala, /^Era uma vez…[\s\S]*"continua"/);
  const t = L.TAMANHOS_LOCAIS['yui-local-64k'];
  assert.equal(L.saidaNoTempo(t, 10_000, Infinity), 3072); assert.equal(L.saidaNoTempo(t, 10_000, 20_000), 256); assert.ok(L.saidaNoTempo(t, 190_000, 165_000) < 1400);
});

srv.close(); srvLm.close(); srv.closeAllConnections?.(); srvLm.closeAllConnections?.();
console.log(`\n${passed} testes OK`);
process.exit(0);
