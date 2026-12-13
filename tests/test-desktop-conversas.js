// Yui Desktop e app do celular: as CONVERSAS por conversa no servidor e a compactação automática (src/core/desktop/conversas.js e rotas.js; contrato: docs/fases/CONVERSAS_E_MOVEL.md).
// Só dublês: IA e resumidor falsos (nunca provedor real), relógio falso, armazenamento temporário, sem Discord e sem rede (só 127.0.0.1 deste teste).
// Execução: npm run test:desktopconversas   (node tests/test-desktop-conversas.js)
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-desktop-conversas-'));
const DONO = '111111111111111111';
Object.assign(process.env, {
  DATABASE_DIR: tmp, YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: DONO, YUI_TRUSTED_IDS: '', YUI_MEMORY_ENABLED: 'false', YUI_ALERTS: 'false',
  LOG_LEVEL: 'error', YUI_APPROVALS_FILE: '', YUI_FUSO: 'America/Cuiaba', YUI_DESKTOP: 'ativo', YUI_DESKTOP_LOG: path.join(tmp, 'desktop.jsonl'), YUI_HISTORICO_COMPARTILHADO: 'false',
  YUI_DESKTOP_CONTEXTO_TOKENS: '42667', // 30% = 12800 tokens (51200 bytes); 40% = 17067; trecho recente 10% = 4266 tokens (17064 bytes)
});
for (const k of ['YUI_POLICY_MODE', 'YUI_READ_ONLY', 'AI_BACKEND', 'AI_BASE_URL', 'YUI_CUMPRIMENTO_HORAS', 'YUI_DESKTOP_CONVERSAS_DIAS']) delete process.env[k];

const { buildContext } = await import('../src/core/permissions.js');
const ai = await import('../src/core/ai/manager.js');
const { despacharRotaDesktop, criarFioDoDesktop, ehRotaDesktopS2, lerIdDoCabecalho, lerTarefaDoPedido } = await import('../src/core/desktop/rotas.js');
const K = await import('../src/core/desktop/conversas.js');
const { criarMemoriaDoTurno, chaveDoTurno } = await import('../src/core/desktop/ferramentasServidor.js');
const { criarLimitador } = await import('../src/core/desktop/agente.js');
const { esquecerDoDesktop } = await import('../src/core/desktop/gancho.js');
const { hashDaSessao } = await import('../src/core/cumprimento.js');
const { criarAparelhos, nomeDoApp } = await import('../src/core/desktop/aparelhos.js');
const { createApprovalManager } = await import('../src/core/security/approvalManager.js');
const { actionForRoute } = await import('../src/core/security/routeGuard.js');
const { MATRIX } = await import('../src/core/security/permissionMatrix.js');
const { createApiServer, parseTokens } = await import('../src/core/api/server.js');
const { criarAutorizadorDesktop } = await import('../src/core/orquestracao/desktopAutorizar.js');

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`  ok   ${name}`); };

const rel = { t: Date.parse('2026-11-30T15:00:00Z') };
const pastaConv = path.join(tmp, 'desktop-conversas');
const store = K.criarConversas({ pasta: pastaConv, agora: () => rel.t });
const CTX = { ...buildContext({ platform: 'api', userId: DONO, isDM: true }), principal: { tipo: 'aparelho', aparelhoId: 'ap-conv-1', userId: DONO }, canal: 'desktop:owner' };
assert.equal(CTX.memoryScope, 'personal');
const cfg = { ctx: CTX, deps: {} };
const srv = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  despacharRotaDesktop({ route: `${req.method} ${url.pathname}`, req, res, url, ctx: cfg.ctx, deps: { ligado: () => true, agora: () => new Date(rel.t), cache: { em: 0, valor: null }, conversas: store, servidor: null, montarMemoria: () => '', capturar: () => {}, ...cfg.deps } })
    .then((tratou) => { if (!tratou) { res.writeHead(418); res.end('{}'); } });
});
srv.keepAliveTimeout = 120_000; // os testes de disco demoram mais que o padrão de 5 s e o fetch reaproveita a conexão
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
async function pedir(method, rota, { body, headers = {} } = {}) {
  const res = await fetch(base + rota, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const texto = await res.text();
  let json = null; try { json = JSON.parse(texto); } catch { /* SSE */ }
  return { status: res.status, json, texto };
}
const chat = (body, headers = {}) => pedir('POST', '/v1/desktop/chat/completions', { body, headers });
const U = (t) => ({ role: 'user', content: t });
const idN = (n) => n.toString(16).padStart(12, '0');
const ID_A = 'a1b2c3d4e5f6a1b2c3d4e5f6'; const ID_B = 'b1b2c3d4e5f6a1b2c3d4e5f6'; const ID_C = 'c1b2c3d4e5f6a1b2c3d4e5f6';
const auditoria = (evento) => (fs.existsSync(process.env.YUI_AUDIT_FILE) ? fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8').split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l)) : [])
  .filter((x) => (x.event ?? x.evento) === evento);
function iaFalsa(texto = 'ola') {
  const chamadas = [];
  return { chamadas, chatTurn: async (a) => { chamadas.push(a); return { text: typeof texto === 'function' ? texto(a) : texto, researched: false }; } };
}
function modeloFalso(fn) {
  const chamadas = [];
  const f = async (a) => { chamadas.push(a); const m = await fn(a, chamadas.length); return { message: m, usage: null }; };
  f.chamadas = chamadas;
  return f;
}
const texto = (t) => ({ role: 'assistant', content: t });
const FERR = [{ type: 'function', function: { name: 'Read', parameters: { type: 'object', properties: {} } } }, { type: 'function', function: { name: 'Write', parameters: { type: 'object', properties: {} } } }];
const chamada = (nome, id) => ({ id, type: 'function', function: { name: nome, arguments: '{}' } });
/** Semeia `n` turnos de 7900 bytes (fala 3000 + resposta 4900) direto no armazenamento. */
function semear(id, n, { de = 1, origem = 'desktop' } = {}) {
  for (let i = de; i < de + n; i += 1) {
    rel.t += 1000;
    store.anexarTurno(id, { origem, fala: `F${i} `.padEnd(3000, 'f'), resposta: `R${i} `.padEnd(4900, 'r') });
  }
}
const limpar = () => { store.apagarTodas(); };
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

console.log('Escolha da conversa');

await test('precedência: X-Yui-Conversa > prompt_cache_key > fio antigo; id inválido = 400 (e a origem programa ignora o cabeçalho)', async () => {
  limpar();
  const ia = iaFalsa();
  cfg.deps = { ai: ia, fio: criarFioDoDesktop() };
  // cabeçalho vence a chave
  let r = await chat({ messages: [U('oi')], prompt_cache_key: 'sessao-x' }, { 'X-Yui-Conversa': ID_A });
  assert.equal(r.status, 200, r.texto);
  assert.ok(fs.existsSync(path.join(pastaConv, `${ID_A}.json`)));
  assert.ok(!fs.existsSync(path.join(pastaConv, `${hashDaSessao('sessao-x')}.json`)), 'a chave não vale quando há cabeçalho');
  // sem cabeçalho: o hash do prompt_cache_key
  r = await chat({ messages: [U('oi')], prompt_cache_key: 'sessao-x' });
  assert.equal(r.status, 200);
  assert.ok(fs.existsSync(path.join(pastaConv, `${hashDaSessao('sessao-x')}.json`)));
  assert.equal(hashDaSessao('sessao-x').length, 12);
  // 400
  for (const ruim of ['ABCDEF123456', 'abc', 'g'.repeat(12), 'a'.repeat(33), '../../etc/passwd', '']) {
    const x = await chat({ messages: [U('oi')] }, { 'X-Yui-Conversa': ruim });
    assert.equal(x.status, 400, `"${ruim}"`); assert.equal(x.json.error.code, 'entrada-invalida');
  }
  assert.equal((await pedir('GET', '/v1/desktop/conversas', { headers: { 'X-Yui-Conversa': 'x' } })).status, 200, 'o cabeçalho só vale no chat');
  assert.equal(lerIdDoCabecalho({}), null); assert.equal(lerIdDoCabecalho({ 'x-yui-conversa': ` ${ID_A} ` }), ID_A);
  // origem programa: nunca conversa, e o cabeçalho (mesmo ruim) é ignorado
  const antes = fs.readdirSync(pastaConv).length;
  r = await chat({ messages: [U('oi')], prompt_cache_key: 'sessao-y' }, { 'X-Yui-Origem': 'programa', 'X-Yui-Programa': 'Teste', 'X-Yui-Conversa': ID_B });
  assert.equal(r.status, 200);
  r = await chat({ messages: [U('oi')] }, { 'X-Yui-Origem': 'programa', 'X-Yui-Conversa': 'INVALIDO' });
  assert.equal(r.status, 200, 'o programa ignora o cabeçalho');
  assert.equal(fs.readdirSync(pastaConv).length, antes, 'a origem programa não grava conversa');
  assert.ok(!fs.existsSync(path.join(pastaConv, `${ID_B}.json`)));
});

await test('sem id nenhum: o fio antigo desktop:owner continua igual (500 e 800 caracteres) e nenhuma conversa nasce', async () => {
  limpar();
  const fio = criarFioDoDesktop();
  const ia = iaFalsa('r'.repeat(900));
  cfg.deps = { ai: ia, fio };
  const r = await chat({ messages: [U('f'.repeat(1000))] });
  assert.equal(r.status, 200);
  const l = fio.ler();
  assert.equal(l.length, 2); assert.equal(l[0].content.length, 500); assert.equal(l[1].content.length, 800);
  assert.equal(fs.existsSync(pastaConv) ? fs.readdirSync(pastaConv).length : 0, 0);
  await chat({ messages: [U('segunda')] });
  assert.equal(ia.chamadas.at(-1).history.length, 2, 'o fio antigo alimenta a próxima');
});

await test('isolamento: cada conversa tem o próprio histórico; o fio antigo não recebe nada', async () => {
  limpar();
  const fio = criarFioDoDesktop();
  const ia = iaFalsa((a) => `resp:${a.prompt}`);
  cfg.deps = { ai: ia, fio };
  await chat({ messages: [U('segredo da A')] }, { 'X-Yui-Conversa': ID_A });
  await chat({ messages: [U('assunto da B')] }, { 'X-Yui-Conversa': ID_B });
  await chat({ messages: [U('de novo A')] }, { 'X-Yui-Conversa': ID_A });
  const hA = ia.chamadas[2].history.map((m) => m.content);
  assert.deepEqual(hA, ['segredo da A', 'resp:segredo da A']);
  assert.ok(!JSON.stringify(ia.chamadas[2]).includes('assunto da B'));
  assert.deepEqual(ia.chamadas[1].history, [], 'a B começa vazia');
  assert.equal(fio.ler().length, 0);
});

console.log('O que a conversa guarda');

await test('texto INTEIRO: fala de 3900 caracteres e resposta de 6000 voltam inteiras pela rota de abrir; título de 60 caracteres numa linha; a trilha não sai', async () => {
  limpar();
  const fala = `Titulo   com\nquebra ${'x'.repeat(3880)}`.slice(0, 3900);
  const resposta = `início ${'y'.repeat(5990)} fim`;
  cfg.deps = { ai: iaFalsa(resposta), fio: criarFioDoDesktop() };
  assert.equal((await chat({ messages: [U(fala)] }, { 'X-Yui-Conversa': ID_A })).status, 200);
  const r = await pedir('GET', `/v1/desktop/conversas/${ID_A}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.mensagens.length, 2);
  assert.equal(r.json.mensagens[0].texto, fala.trim());
  assert.equal(r.json.mensagens[1].texto, resposta);
  assert.equal(r.json.titulo, 'Titulo com quebra xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'.slice(0, 60));
  assert.ok(r.json.titulo.length <= 60 && !r.json.titulo.includes('\n'));
  assert.deepEqual(Object.keys(r.json.mensagens[0]).sort(), ['em', 'origem', 'role', 'texto']);
  // acima do limite da fala (16 mil no chat sem ferramentas): 400 e nada guardado
  assert.equal((await chat({ messages: [U('z'.repeat(16_001))] }, { 'X-Yui-Conversa': ID_B })).status, 400);
  assert.ok(!fs.existsSync(path.join(pastaConv, `${ID_B}.json`)));
});

await test('modo agente: a trilha de ferramentas (cauda do app + pares yui_*) é guardada com cada resultado cortado em 8 KB e volta ao prompt do turno seguinte', async () => {
  limpar();
  const modelo = modeloFalso(() => texto('Pronto, escrevi o arquivo.'));
  const memoria = criarMemoriaDoTurno();
  const fala = 'veja a agenda e escreva o arquivo';
  memoria.gravar(chaveDoTurno({ aparelho: 'ap-conv-1', sessao: ID_A, fala }), [
    { role: 'assistant', content: null, tool_calls: [chamada('yui_agenda_ler', 'yui_call_1')] }, { role: 'tool', tool_call_id: 'yui_call_1', content: 'Reunião com o contador' },
  ]);
  cfg.deps = { modeloAgente: modelo, memoriaDoTurno: memoria, fio: criarFioDoDesktop() };
  const grande = 'G'.repeat(20_000);
  const cauda = [{ role: 'assistant', content: null, tool_calls: [chamada('Read', 'app_1')] }, { role: 'tool', tool_call_id: 'app_1', content: grande }];
  const r = await chat({ messages: [U(fala), ...cauda], tools: FERR }, { 'X-Yui-Conversa': ID_A });
  assert.equal(r.status, 200, r.texto);
  assert.equal(r.json.choices[0].message.content, 'Pronto, escrevi o arquivo.');
  const c = store.obter(ID_A);
  assert.deepEqual(c.mensagens.map((m) => m.role), ['user', 'assistant', 'tool', 'assistant', 'tool', 'assistant']);
  assert.equal(c.mensagens[1].tool_calls[0].function.name, 'yui_agenda_ler');
  assert.equal(c.mensagens[2].content, 'Reunião com o contador');
  assert.equal(c.mensagens[3].tool_calls[0].id, 'app_1');
  const lido = c.mensagens[4].content;
  assert.ok(Buffer.byteLength(lido) <= 8 * 1024 + 16 && lido.endsWith('[cortado]'), `cortado em 8 KB: ${lido.length}`);
  assert.ok(lido.startsWith('GGGG'));
  assert.equal(c.mensagens[5].content, 'Pronto, escrevi o arquivo.');
  // a rota de abrir não mostra a trilha
  const v = await pedir('GET', `/v1/desktop/conversas/${ID_A}`);
  assert.deepEqual(v.json.mensagens.map((m) => m.role), ['user', 'assistant']);
  // o turno seguinte leva a trilha ao modelo (depois do system) e a nova fala por último
  await chat({ messages: [U('e agora?')], tools: FERR }, { 'X-Yui-Conversa': ID_A });
  const m = modelo.chamadas.at(-1).messages;
  assert.equal(m[0].role, 'system');
  assert.deepEqual(m.slice(1).map((x) => x.role), ['user', 'assistant', 'tool', 'assistant', 'tool', 'assistant', 'user']);
  assert.equal(m.at(-1).content, 'e agora?');
  assert.ok(m[5].content.endsWith('[cortado]'));
  // resultado/argumento enorme na trilha: argumentos viram JSON curto e válido
  const longo = { role: 'assistant', content: null, tool_calls: [{ id: 'app_9', type: 'function', function: { name: 'Write', arguments: JSON.stringify({ conteudo: 'W'.repeat(30_000) }) } }] };
  store.anexarTurno(ID_B, { fala: 'x', trilha: [longo, { role: 'tool', tool_call_id: 'app_9', content: 'ok' }], resposta: 'feito' });
  const args = store.obter(ID_B).mensagens[1].tool_calls[0].function.arguments;
  assert.ok(args.length < 3000); assert.doesNotThrow(() => JSON.parse(args));
});

await test('leituras antigas no prompt: as recentes inteiras até RESULTADOS_INTEIROS_NO_PROMPT (a última sempre), as antigas com o começo e o aviso; curtas ficam iguais; o arquivo gravado não muda (13/12)', () => {
  const id = 'c0ffee000000aa01';
  const conteudo = (k) => `ARQUIVO-${k} `.padEnd(8000, String(k % 10));
  const lote = (k, content) => [{ role: 'assistant', content: null, tool_calls: [{ id: `lab_${k}`, type: 'function', function: { name: 'yui_lab_ler', arguments: JSON.stringify({ caminho: `f${k}.js` }) } }] }, { role: 'tool', tool_call_id: `lab_${k}`, content }];
  const trilha = [...lote(0, 'curto')];
  for (let k = 1; k <= 10; k += 1) trilha.push(...lote(k, conteudo(k)));
  store.anexarTurno(id, { fala: 'analisa o projeto', trilha, resposta: 'análise pronta' });
  const m = store.mensagensParaOPrompt(store.obter(id));
  const resultados = m.filter((x) => x.role === 'tool');
  assert.equal(resultados.length, 11);
  assert.deepEqual(resultados.map((x) => x.tool_call_id), Array.from({ length: 11 }, (_, k) => `lab_${k}`), 'cada resultado com o id da sua chamada');
  assert.equal(m.filter((x) => x.role === 'assistant' && x.tool_calls?.length).length, 11, 'as chamadas (o que ela leu) vão todas');
  assert.equal(resultados[0].content, 'curto', 'o curto fica igual');
  for (let k = 1; k <= 6; k += 1) assert.equal(resultados[k].content, `${conteudo(k).slice(0, K.INICIO_DO_RESULTADO_ANTIGO)}…\n${K.AVISO_DO_RESULTADO_ANTIGO}`, `o ${k} (antigo) vai encurtado`);
  for (let k = 7; k <= 10; k += 1) assert.equal(resultados[k].content, conteudo(k), `o ${k} (recente) vai inteiro`);
  assert.equal(K.RESULTADOS_INTEIROS_NO_PROMPT, 32_000);
  assert.ok(resultados.reduce((n, x) => n + x.content.length, 0) < 36_000, 'antes iam ~80 mil caracteres');
  assert.equal(m.find((x) => x.role === 'user').content, 'analisa o projeto'); assert.equal(m.at(-1).content, 'análise pronta');
  // o arquivo gravado continua completo
  const salva = JSON.parse(fs.readFileSync(path.join(pastaConv, `${id}.json`), 'utf8'));
  assert.deepEqual(salva.mensagens.filter((x) => x.role === 'tool').map((x) => x.content.length), [5, ...Array(10).fill(8000)]);
  // orçamento zero: só a última vai inteira
  const zero = store.mensagensParaOPrompt(store.obter(id), { inteiros: 0 }).filter((x) => x.role === 'tool');
  assert.equal(zero.at(-1).content, conteudo(10)); assert.ok(zero[9].content.endsWith(K.AVISO_DO_RESULTADO_ANTIGO)); assert.equal(zero[0].content, 'curto');
  // o corte não parte emoji; o que não é texto fica igual
  const comEmoji = K.encurtarResultadoAntigo(`${'a'.repeat(K.INICIO_DO_RESULTADO_ANTIGO - 1)}😀${'x'.repeat(1000)}`);
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(comEmoji)); assert.ok(comEmoji.endsWith(K.AVISO_DO_RESULTADO_ANTIGO));
  assert.equal(K.encurtarResultadoAntigo(null), null);
  store.apagar(id);
});

await test('turno NÃO terminado (resposta com tool_calls do app) não grava nada; o texto final grava uma vez; erro amigável nunca entra', async () => {
  limpar();
  let n = 0;
  const modelo = modeloFalso(() => { n += 1; return n === 1 ? { role: 'assistant', content: null, tool_calls: [chamada('Read', 'app_1')] } : n === 2 || n === 3 ? { role: 'assistant', content: null, tool_calls: [{ id: 'x', type: 'function', function: { name: 'Read', arguments: '{quebrado' } }] } : texto('terminei'); });
  cfg.deps = { modeloAgente: modelo, fio: criarFioDoDesktop() };
  let r = await chat({ messages: [U('leia')], tools: FERR }, { 'X-Yui-Conversa': ID_A });
  assert.equal(r.json.choices[0].finish_reason, 'tool_calls');
  assert.ok(!fs.existsSync(path.join(pastaConv, `${ID_A}.json`)), 'turno em andamento: nada gravado');
  // arguments inválidos duas vezes: o texto de erro amigável, que nunca entra na conversa
  r = await chat({ messages: [U('leia')], tools: FERR }, { 'X-Yui-Conversa': ID_B });
  assert.equal(r.status, 200);
  assert.ok(!fs.existsSync(path.join(pastaConv, `${ID_B}.json`)), 'o erro amigável não é guardado');
  const cauda = [{ role: 'assistant', content: null, tool_calls: [chamada('Read', 'app_1')] }, { role: 'tool', tool_call_id: 'app_1', content: 'dados' }];
  r = await chat({ messages: [U('leia'), ...cauda], tools: FERR }, { 'X-Yui-Conversa': ID_A });
  assert.equal(r.json.choices[0].message.content, 'terminei');
  assert.equal(store.obter(ID_A).mensagens.filter((m) => m.role === 'user').length, 1, 'gravou uma vez');
});

console.log('Compactação');

await test('estimativa (bytes UTF-8 / 4), trecho recente sem cortar turno (mínimo o último) e parâmetros das chaves', () => {
  assert.equal(K.estimarTokensDaConversa({ resumo: null, mensagens: [{ role: 'user', content: 'a'.repeat(8) }] }), 2);
  assert.equal(K.estimarTokensDaConversa({ resumo: 'é', mensagens: [{ role: 'user', content: 'é' }] }), 1, 'bytes, não caracteres: 2 + 2 bytes = 1 token');
  assert.equal(K.estimarTokensDaConversa({ mensagens: [{ role: 'user', content: 'abc' }] }), 1);
  const m = (r, n) => ({ role: r, content: 'x'.repeat(n) });
  // 3 turnos de 400 + 400; orçamento 1000 tokens => trecho recente de 250 tokens = 1000 bytes: cabe 1 turno de 800 e não 2
  const msgs = [m('user', 400), m('assistant', 400), m('user', 400), m('assistant', 400), m('user', 400), m('assistant', 400)];
  const d = K.dividirConversa(msgs, 1000);
  assert.equal(d.recentes.length, 2); assert.equal(d.antigas.length, 4); assert.equal(d.turnosAntigos, 2);
  assert.equal(d.recentes[0].role, 'user', 'nunca começa no meio de um turno');
  // um último turno maior que o alvo: fica inteiro (no mínimo o último turno)
  const gigante = [m('user', 100), m('assistant', 100), m('user', 9000), { role: 'assistant', content: null, tool_calls: [chamada('Read', 'c')] }, { role: 'tool', tool_call_id: 'c', content: 'r'.repeat(9000) }, m('assistant', 10)];
  const g = K.dividirConversa(gigante, 1000);
  assert.equal(g.recentes.length, 4); assert.equal(g.antigas.length, 2);
  assert.deepEqual(K.dividirConversa([], 1000), { antigas: [], recentes: [], turnosAntigos: 0 });
  // chaves
  assert.equal(K.orcamentoDeContexto({}), 128000); assert.equal(K.orcamentoDeContexto({ YUI_DESKTOP_CONTEXTO_TOKENS: '16000' }), 16000); assert.equal(K.orcamentoDeContexto({ YUI_DESKTOP_CONTEXTO_TOKENS: '2000000' }), 2000000);
  for (const ruim of ['15999', '2000001', 'x', '', '-5']) assert.equal(K.orcamentoDeContexto({ YUI_DESKTOP_CONTEXTO_TOKENS: ruim }), 128000, ruim);
  assert.equal(K.diasDeRetencao({}), 30); assert.equal(K.diasDeRetencao({ YUI_DESKTOP_CONVERSAS_DIAS: '1' }), 1); assert.equal(K.diasDeRetencao({ YUI_DESKTOP_CONVERSAS_DIAS: '365' }), 365);
  for (const ruim of ['0', '366', 'x', '']) assert.equal(K.diasDeRetencao({ YUI_DESKTOP_CONVERSAS_DIAS: ruim }), 30, ruim);
});

await test('automática: acima de 30% compacta DEPOIS de enviar a resposta, em segundo plano; trecho recente intacto; o resumo anterior entra no novo', async () => {
  limpar();
  semear(ID_A, 7); // 55300 bytes = 13825 tokens, acima de 30% (12800) e abaixo de 40% (17067)
  const antes = structuredClone(store.obter(ID_A).mensagens);
  let liberar; const portao = new Promise((r) => { liberar = r; });
  const pedidos = [];
  cfg.deps = { ai: iaFalsa('ok'), fio: criarFioDoDesktop(), resumir: async (p) => { pedidos.push(p); await portao; return `RESUMO-${pedidos.length}`; } };
  const r = await chat({ messages: [U('oitava')] }, { 'X-Yui-Conversa': ID_A });
  assert.equal(r.status, 200, 'a resposta saiu sem esperar o resumo');
  assert.equal(r.json.choices[0].message.content, 'ok');
  assert.equal(pedidos.length, 1);
  assert.equal(store.obter(ID_A).resumo, null, 'ainda não compactou: o modelo do resumo está esperando');
  assert.equal(store.obter(ID_A).mensagens.length, 16);
  // pedido ao resumidor: sistema próprio, em português, sem persona; usuário traz as mensagens antigas
  assert.equal(pedidos[0].sistema, K.SISTEMA_DO_RESUMO);
  assert.match(pedidos[0].sistema, /Objetivo e pedidos do Braga/); assert.match(pedidos[0].sistema, /Arquivos e pastas lidos/); assert.match(pedidos[0].sistema, /Preferências/);
  assert.match(pedidos[0].usuario, /F1 f+/); assert.ok(!pedidos[0].usuario.includes('F8'), 'o trecho recente não é resumido');
  liberar();
  await store.aguardar(ID_A);
  const c = store.obter(ID_A);
  assert.equal(c.resumo, 'RESUMO-1'); assert.equal(c.compactacoes, 1);
  // 3 turnos recentes (6 e 7 de 7900 bytes + a oitava) cabem em 10% (17064 bytes); os 5 mais antigos viraram resumo
  assert.deepEqual(c.mensagens.slice(0, 4), antes.slice(10, 14), 'o trecho recente ficou inteiro e igual');
  assert.equal(c.mensagens.length, 6); assert.equal(c.mensagens.at(-2).content, 'oitava');
  assert.ok(store.tokens(c) < 0.3 * 42667);
  // a auditoria não leva conteúdo
  const a = auditoria('desktop.conversa').filter((x) => JSON.stringify(x).includes('compactar')).at(-1);
  assert.ok(a, 'auditou'); const s = JSON.stringify(a);
  assert.match(s, /"modo":"auto"/); assert.match(s, /"resultado":"ok"/); assert.ok(s.includes(ID_A));
  assert.ok(!s.includes('RESUMO-1') && !s.includes('oitava'));
  // a segunda compactação leva o resumo anterior para o novo
  semear(ID_A, 6, { de: 9 });
  const pedidos2 = [];
  const r2 = await store.compactar(ID_A, { orcamento: 42667, prazoMs: 5000, resumir: async (p) => { pedidos2.push(p); return 'RESUMO-NOVO'; } });
  assert.equal(r2.resultado, 'ok');
  assert.match(pedidos2[0].usuario, /RESUMO ANTERIOR[\s\S]*RESUMO-1/);
  assert.equal(store.obter(ID_A).resumo, 'RESUMO-NOVO'); assert.equal(store.obter(ID_A).compactacoes, 2);
});

await test('abaixo de 30% não compacta; o resumo vai ao prompt como system curto logo depois do system principal (agente) e no bloco da memória (chat sem ferramentas)', async () => {
  limpar();
  semear(ID_A, 2);
  const pedidos = [];
  cfg.deps = { ai: iaFalsa(), fio: criarFioDoDesktop(), resumir: async (p) => { pedidos.push(p); return 'x'; } };
  await chat({ messages: [U('mais uma')] }, { 'X-Yui-Conversa': ID_A });
  await store.aguardar(ID_A);
  assert.equal(pedidos.length, 0);
  // com resumo guardado
  const c = store.obter(ID_A);
  fs.writeFileSync(path.join(pastaConv, `${ID_A}.json`), JSON.stringify({ ...c, resumo: 'O Braga quer organizar a agenda.', compactacoes: 1 }));
  const ia = iaFalsa();
  cfg.deps = { ai: ia, fio: criarFioDoDesktop() };
  await chat({ messages: [U('continua')] }, { 'X-Yui-Conversa': ID_A });
  assert.match(ia.chamadas[0].memoryBlock, /Resumo do início desta conversa \(compactado\): O Braga quer organizar a agenda\./);
  const modelo = modeloFalso(() => texto('certo'));
  cfg.deps = { modeloAgente: modelo, fio: criarFioDoDesktop() };
  await chat({ messages: [U('e no agente?')], tools: FERR }, { 'X-Yui-Conversa': ID_A });
  const m = modelo.chamadas[0].messages;
  assert.equal(m[0].role, 'system'); assert.ok(m[0].content.length > 200, 'o system principal');
  assert.deepEqual(m[1], { role: 'system', content: 'Resumo do início desta conversa (compactado): O Braga quer organizar a agenda.' });
  assert.equal(m[2].role, 'user');
  assert.equal(m.at(-1).content, 'e no agente?');
});

await test('corte de reserva: resumir que falha, vem vazio ou estoura o prazo; sem resumidor; mantém o resumo anterior e conta as mensagens removidas', async () => {
  limpar();
  const orc = 42667;
  for (const [nome, resumir] of [['lança', async () => { throw new Error('modelo caiu'); }], ['vazio', async () => '   '], ['sem resumidor', null], ['prazo', () => new Promise(() => {})]]) {
    limpar();
    semear(ID_A, 6);
    const c0 = store.obter(ID_A);
    fs.writeFileSync(path.join(pastaConv, `${ID_A}.json`), JSON.stringify({ ...c0, resumo: 'RESUMO-VELHO' }));
    const recentes = K.dividirConversa(c0.mensagens, orc).recentes;
    const r = await store.compactar(ID_A, { orcamento: orc, prazoMs: 80, ...(resumir ? { resumir } : {}) });
    assert.equal(r.resultado, 'reserva', nome);
    const c = store.obter(ID_A);
    assert.equal(c.resumo, 'RESUMO-VELHO\n[8 mensagens antigas foram removidas sem resumo]', nome);
    assert.deepEqual(c.mensagens, recentes, nome);
    assert.equal(c.compactacoes, 1);
  }
  // perfil fechado (rota privada fechada), pela rota manual: o resumidor padrão chama o modelo com o perfil; PERFIL_FECHADO = reserva
  limpar();
  semear(ID_A, 6);
  const modelo = modeloFalso(() => { throw Object.assign(new Error('fechado'), { code: 'PERFIL_FECHADO', mensagemCurta: 'rota privada fechada' }); });
  cfg.deps = { modeloAgente: modelo, selecionarPerfil: () => 'privado', fio: criarFioDoDesktop() };
  const r = await chat({ messages: [U('resuma')] }, { 'X-Yui-Conversa': ID_A, 'X-Yui-Tarefa': 'compactar' });
  assert.equal(r.status, 200, r.texto);
  assert.match(r.json.choices[0].message.content, /\[8 mensagens antigas foram removidas sem resumo\]/);
  assert.equal(modelo.chamadas.length, 1);
  const a = modelo.chamadas[0];
  assert.equal(a.perfil, 'privado'); assert.deepEqual(a.tools, []); assert.equal(a.toolChoice, 'none');
  assert.equal(a.messages[0].content, K.SISTEMA_DO_RESUMO); assert.ok(!/Yui, a persona|Você é a Yui/.test(a.messages[0].content), 'sem a persona');
  const auds = auditoria('desktop.conversa').filter((x) => JSON.stringify(x).includes('"manual"')).at(-1);
  assert.match(JSON.stringify(auds), /"resultado":"reserva"/);
});

await test('o resumidor padrão usa o modelo da rota do chat (saída até 4096) e o resultado vira o resumo', async () => {
  limpar();
  semear(ID_A, 6);
  const modelo = modeloFalso(() => texto('RESUMO DO MODELO'));
  cfg.deps = { modeloAgente: modelo, fio: criarFioDoDesktop() };
  const r = await chat({ messages: [U('x')] }, { 'X-Yui-Conversa': ID_A, 'X-Yui-Tarefa': 'compactar' });
  assert.equal(r.json.choices[0].message.content, 'RESUMO DO MODELO');
  assert.equal(store.obter(ID_A).resumo, 'RESUMO DO MODELO');
  assert.equal(K.SAIDA_DO_RESUMO_TOKENS, 4096);
});

await test('single-flight: duas compactações da mesma conversa dividem uma só; turno gravado durante o resumo é mantido; conversa apagada durante o resumo não volta', async () => {
  limpar();
  semear(ID_A, 6);
  let chamadas = 0; let liberar; const portao = new Promise((r) => { liberar = r; });
  const resumir = async () => { chamadas += 1; await portao; return 'R'; };
  const p1 = store.compactar(ID_A, { orcamento: 42667, resumir });
  const p2 = store.compactar(ID_A, { orcamento: 42667, resumir });
  assert.strictEqual(p1, p2);
  rel.t += 1000; store.anexarTurno(ID_A, { fala: 'chegou durante', resposta: 'ok durante' }); // outro pedido grava enquanto resume
  liberar();
  assert.equal((await p1).resultado, 'ok'); assert.equal(chamadas, 1);
  const c = store.obter(ID_A);
  assert.equal(c.resumo, 'R'); assert.equal(c.mensagens.at(-2).content, 'chegou durante');
  // apagada no meio
  limpar();
  semear(ID_B, 6);
  let lib2; const portao2 = new Promise((r) => { lib2 = r; });
  const p3 = store.compactar(ID_B, { orcamento: 42667, resumir: async () => { await portao2; return 'R2'; } });
  assert.equal(store.apagar(ID_B), true);
  lib2();
  assert.equal((await p3).resultado, 'nada');
  assert.equal(store.obter(ID_B), null, 'não ressuscita');
  assert.ok(!fs.existsSync(path.join(pastaConv, `${ID_B}.json`)));
  // mesmas chamadas em conversas diferentes não se bloqueiam
  semear(ID_A, 6, { de: 20 }); semear(ID_C, 6);
  const [a, b] = await Promise.all([store.compactar(ID_A, { orcamento: 42667, resumir: async () => 'a' }), store.compactar(ID_C, { orcamento: 42667, resumir: async () => 'c' })]);
  assert.equal(a.resultado, 'ok'); assert.equal(b.resultado, 'ok');
});

await test('no começo de um turno NOVO acima de 40% compacta ANTES de responder (com o prazo do chat); continuação não', async () => {
  limpar();
  semear(ID_A, 9); // 71100 bytes = 17775 tokens > 17067
  const ordem = [];
  const ia = { chatTurn: async (a) => { ordem.push('chat'); return { text: `viu ${a.history.length}` }; } };
  cfg.deps = { ai: ia, fio: criarFioDoDesktop(), resumir: async () => { ordem.push('resumo'); return 'RESUMO-PRE'; } };
  const r = await chat({ messages: [U('mais uma')] }, { 'X-Yui-Conversa': ID_A });
  assert.equal(r.status, 200);
  assert.deepEqual(ordem.slice(0, 2), ['resumo', 'chat']);
  assert.match(r.json.choices[0].message.content, /^viu 4$/, 'a IA já viu a conversa compactada (2 turnos recentes)');
  await store.aguardar(ID_A);
  assert.equal(store.obter(ID_A).resumo, 'RESUMO-PRE');
  // continuação do agente (cauda) não compacta no começo
  limpar();
  semear(ID_A, 9);
  let n = 0;
  const modelo = modeloFalso(() => texto('fim'));
  cfg.deps = { modeloAgente: modelo, fio: criarFioDoDesktop(), resumir: async () => { n += 1; return 'RESUMO-X'; } };
  const cauda = [{ role: 'assistant', content: null, tool_calls: [chamada('Read', 'app_1')] }, { role: 'tool', tool_call_id: 'app_1', content: 'dados' }];
  const antes = modelo.chamadas.length;
  const r2 = await chat({ messages: [U('leia'), ...cauda], tools: FERR }, { 'X-Yui-Conversa': ID_A });
  assert.equal(r2.status, 200);
  assert.equal(modelo.chamadas.length, antes + 1);
  assert.equal(modelo.chamadas.at(-1).messages.filter((m) => m.role === 'user').length, 10, 'na continuação a conversa inteira seguiu (sem compactar antes)');
  await store.aguardar(ID_A); // depois do texto final, em segundo plano, sim
  assert.equal(n, 1);
});

console.log('Compactação manual (X-Yui-Tarefa: compactar)');

await test('manual: responde o resumo no formato OpenAI (sem e com stream), não grava fala nem resposta, passa do limite de 4000 da fala e não captura memória', async () => {
  limpar();
  semear(ID_A, 6);
  const tamanhoAntes = store.obter(ID_A).mensagens.length;
  let capturas = 0; let pedido;
  cfg.deps = { ai: iaFalsa('NÃO DEVE SER CHAMADA'), fio: criarFioDoDesktop(), capturar: () => { capturas += 1; }, resumir: async (p) => { pedido = p; return 'RESUMO-MANUAL'; } };
  const pedidoDoApp = { messages: [U(`Resuma esta conversa. ${'p'.repeat(6000)}`)], prompt_cache_key: 'sessao-do-pi' };
  let r = await chat({ ...pedidoDoApp }, { 'X-Yui-Conversa': ID_A, 'X-Yui-Tarefa': 'compactar' });
  assert.equal(r.status, 200, r.texto);
  assert.equal(r.json.object, 'chat.completion'); assert.equal(r.json.choices[0].message.role, 'assistant'); assert.equal(r.json.choices[0].message.content, 'RESUMO-MANUAL');
  assert.equal(r.json.choices[0].finish_reason, 'stop'); assert.ok(r.json.usage.total_tokens > 0);
  assert.ok(!pedido.usuario.includes('p'.repeat(100)) || !pedido.usuario.includes('Resuma esta conversa'), 'o pedido de resumo do app é ignorado');
  const c = store.obter(ID_A);
  assert.equal(c.resumo, 'RESUMO-MANUAL'); assert.equal(c.mensagens.length, tamanhoAntes - 8);
  assert.ok(!JSON.stringify(c).includes('Resuma esta conversa'), 'a fala do pedido não é gravada');
  assert.equal(capturas, 0);
  // com stream: SSE com o texto e [DONE]
  semear(ID_A, 5, { de: 30 });
  cfg.deps.resumir = async () => 'RESUMO-STREAM';
  r = await chat({ ...pedidoDoApp, stream: true }, { 'X-Yui-Conversa': ID_A, 'X-Yui-Tarefa': 'compactar' });
  assert.equal(r.status, 200); assert.match(r.texto, /RESUMO-STREAM/); assert.match(r.texto, /data: \[DONE\]/); assert.match(r.texto, /"finish_reason":"stop"/);
  // sem nada a compactar: devolve o resumo atual; conversa pequena sem resumo e id desconhecido: a frase fixa
  r = await chat({ ...pedidoDoApp }, { 'X-Yui-Conversa': ID_A, 'X-Yui-Tarefa': 'compactar' });
  assert.equal(r.json.choices[0].message.content, 'RESUMO-STREAM', 'recente só: devolve o resumo atual');
  limpar(); semear(ID_B, 2);
  r = await chat({ ...pedidoDoApp }, { 'X-Yui-Conversa': ID_B, 'X-Yui-Tarefa': 'compactar' });
  assert.equal(r.json.choices[0].message.content, K.TEXTO_NADA_PARA_COMPACTAR);
  r = await chat({ ...pedidoDoApp }, { 'X-Yui-Conversa': ID_C, 'X-Yui-Tarefa': 'compactar' });
  assert.equal(r.json.choices[0].message.content, 'Nada para resumir ainda: o pedido original continua valendo; comece por ele.');
  assert.ok(!fs.existsSync(path.join(pastaConv, `${ID_C}.json`)), 'compactar não cria conversa');
  // por prompt_cache_key (o id da sessão do PI)
  limpar(); semear(hashDaSessao('sessao-do-pi'), 6);
  cfg.deps.resumir = async () => 'RESUMO-DA-CHAVE';
  r = await chat({ ...pedidoDoApp }, { 'X-Yui-Tarefa': 'compactar' });
  assert.equal(r.json.choices[0].message.content, 'RESUMO-DA-CHAVE');
});

await test('manual: valor de cabeçalho inválido = 400; não vale na origem programa; conta no limite de continuação (429); auditoria sem conteúdo', async () => {
  limpar();
  semear(ID_A, 6);
  cfg.deps = { ai: iaFalsa(), fio: criarFioDoDesktop(), resumir: async () => 'SEGREDO-DO-RESUMO' };
  for (const ruim of ['resumir', 'COMPACTAR-JA', '', 'apagar']) {
    const r = await chat({ messages: [U('x')] }, { 'X-Yui-Conversa': ID_A, 'X-Yui-Tarefa': ruim });
    assert.equal(r.status, 400, `"${ruim}"`); assert.equal(r.json.error.code, 'entrada-invalida');
  }
  assert.equal(lerTarefaDoPedido({}), null); assert.equal(lerTarefaDoPedido({ 'x-yui-tarefa': ' Compactar ' }), 'compactar');
  assert.equal(store.obter(ID_A).resumo, null, 'nada compactou nos 400');
  assert.equal((await chat({ messages: [U('x')] }, { 'X-Yui-Origem': 'programa', 'X-Yui-Tarefa': 'compactar' })).status, 400);
  // limite: o mesmo das continuações (aqui 2)
  cfg.deps.limiteDeContinuacao = criarLimitador({ max: 2, janelaMs: 60_000 });
  const h = { 'X-Yui-Conversa': ID_A, 'X-Yui-Tarefa': 'compactar' };
  assert.equal((await chat({ messages: [U('x')] }, h)).status, 200);
  assert.equal((await chat({ messages: [U('x')] }, h)).status, 200);
  const r = await chat({ messages: [U('x')] }, h);
  assert.equal(r.status, 429); assert.equal(r.json.error.code, 'muitas-requisicoes');
  assert.ok(!JSON.stringify(auditoria('desktop.conversa')).includes('SEGREDO-DO-RESUMO'));
});

console.log('Rotas de conversas');

await test('listar, abrir, apagar e 404; validações de limite e de id; rota desligada e não-dono', async () => {
  limpar();
  const ia = iaFalsa('resposta');
  cfg.deps = { ai: ia, fio: criarFioDoDesktop() };
  assert.deepEqual((await pedir('GET', '/v1/desktop/conversas')).json, { conversas: [] });
  await chat({ messages: [U('primeira conversa')] }, { 'X-Yui-Conversa': ID_A });
  rel.t += 60_000;
  await chat({ messages: [U('segunda conversa')] }, { 'X-Yui-Conversa': ID_B });
  await chat({ messages: [U('segunda de novo')] }, { 'X-Yui-Conversa': ID_B });
  let r = await pedir('GET', '/v1/desktop/conversas?limite=50');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.conversas.map((c) => c.id), [ID_B, ID_A], 'a mais nova primeiro');
  assert.deepEqual(Object.keys(r.json.conversas[0]).sort(), ['arquivada', 'atualizadaEm', 'compactada', 'criadaEm', 'fixada', 'id', 'mensagens', 'origem', 'projeto', 'tipo', 'titulo']);
  assert.equal(r.json.conversas[0].fixada, false); assert.equal(r.json.conversas[0].arquivada, false); assert.equal(r.json.conversas[0].tipo, 'geral'); assert.equal(r.json.conversas[0].projeto, null);
  assert.equal(r.json.conversas[0].mensagens, 4); assert.equal(r.json.conversas[0].compactada, false); assert.equal(r.json.conversas[0].origem, 'desktop');
  assert.equal(r.json.conversas[0].titulo, 'segunda conversa');
  assert.equal(r.json.conversas[0].atualizadaEm, new Date(rel.t).toISOString());
  assert.equal((await pedir('GET', '/v1/desktop/conversas?limite=1')).json.conversas.length, 1);
  for (const ruim of ['0', '201', 'abc', '-1', '1.5']) assert.equal((await pedir('GET', `/v1/desktop/conversas?limite=${ruim}`)).status, 400, ruim);
  assert.equal((await pedir('GET', '/v1/desktop/conversas?limite=200')).status, 200);
  // abrir
  r = await pedir('GET', `/v1/desktop/conversas/${ID_B}`);
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json).sort(), ['arquivada', 'atualizadaEm', 'criadaEm', 'fixada', 'id', 'mensagens', 'origem', 'projeto', 'resumo', 'tipo', 'titulo']);
  assert.deepEqual(r.json.mensagens.map((m) => [m.role, m.texto]), [['user', 'segunda conversa'], ['assistant', 'resposta'], ['user', 'segunda de novo'], ['assistant', 'resposta']]);
  assert.equal(r.json.resumo, null);
  // 404 e id inválido
  r = await pedir('GET', `/v1/desktop/conversas/${ID_C}`);
  assert.equal(r.status, 404); assert.equal(r.json.error.code, 'nao-encontrada');
  assert.equal((await pedir('GET', '/v1/desktop/conversas/XYZ')).status, 400);
  assert.equal((await pedir('DELETE', '/v1/desktop/conversas/XYZ')).status, 400);
  // apagar
  assert.deepEqual((await pedir('DELETE', `/v1/desktop/conversas/${ID_A}`)).json, { ok: true });
  assert.equal((await pedir('DELETE', `/v1/desktop/conversas/${ID_A}`)).status, 404);
  assert.equal((await pedir('GET', `/v1/desktop/conversas/${ID_A}`)).status, 404);
  assert.ok(!fs.existsSync(path.join(pastaConv, `${ID_A}.json`)));
  assert.equal((await pedir('POST', '/v1/desktop/conversas')).status, 404, 'POST não existe');
  assert.equal((await pedir('PATCH', `/v1/desktop/conversas/${ID_B}`, { body: { titulo: 'x' } })).status, 404, 'PATCH não existe');
  // auditoria: criar, abrir, apagar, sem conteúdo
  const todas = JSON.stringify(auditoria('desktop.conversa'));
  assert.match(todas, /"acao":"criar"/); assert.match(todas, /"acao":"apagar"/); assert.match(todas, /"acao":"abrir"/);
  assert.ok(!todas.includes('segunda conversa') && !todas.includes('resposta'));
  // desligado e não-dono
  cfg.deps.ligado = () => false;
  assert.equal((await pedir('GET', '/v1/desktop/conversas')).json.error.code, 'desktop-desligado');
  cfg.deps.ligado = () => true;
  cfg.ctx = { ...buildContext({ platform: 'api', userId: '222222222222222222', isDM: true }), principal: { tipo: 'aparelho', aparelhoId: 'ap-x', userId: '222222222222222222' } };
  assert.equal((await pedir('GET', '/v1/desktop/conversas')).status, 403);
  cfg.ctx = CTX;
  assert.equal(ehRotaDesktopS2('/v1/desktop/conversas'), true); assert.equal(ehRotaDesktopS2('/v1/desktop/conversas/abc'), true);
});

await test('políticas: cada rota mapeia para uma ação da matriz (listar e abrir = leitura; apagar e alterar = como a memória)', () => {
  assert.equal(actionForRoute('GET', '/v1/desktop/conversas'), 'desktop.conversas.listar');
  assert.equal(actionForRoute('GET', `/v1/desktop/conversas/${ID_A}`), 'desktop.conversas.listar');
  assert.equal(actionForRoute('DELETE', `/v1/desktop/conversas/${ID_A}`), 'desktop.conversas.apagar');
  assert.equal(actionForRoute('PUT', `/v1/desktop/conversas/${ID_A}`), 'desktop.conversas.alterar');
  assert.equal(actionForRoute('PATCH', `/v1/desktop/conversas/${ID_A}`), null, 'PATCH sem ação');
  assert.equal(actionForRoute('PUT', '/v1/desktop/conversas'), null);
  for (const a of ['desktop.conversas.listar', 'desktop.conversas.apagar', 'desktop.conversas.alterar']) {
    const l = MATRIX.get(a);
    assert.ok(l, a); assert.equal(l.modifies, false); assert.equal(l.decisions.OWNER_REMOTE, 'AUTO'); assert.equal(l.decisions.MEMBER, 'DENY');
  }
  assert.deepEqual(MATRIX.get('desktop.conversas.apagar').decisions, MATRIX.get('desktop.memoria.apagar').decisions);
  assert.deepEqual(MATRIX.get('desktop.conversas.alterar').decisions, MATRIX.get('desktop.conversas.apagar').decisions);
  assert.deepEqual(MATRIX.get('desktop.conversas.listar').decisions, MATRIX.get('desktop.memoria.listar').decisions);
});

console.log('Organizar as conversas (renomear, fixar, arquivar, projeto, busca)');

const DIA = 86_400_000;
const ID_D = 'd1b2c3d4e5f6a1b2c3d4e5f6';
const outraPasta = (nome, extra = {}) => K.criarConversas({ pasta: path.join(tmp, nome), agora: () => rel.t, ...extra });
const pasta = { pasta: 'D:/Projetos/Yui', pc: 'PC-do-Braga' };
const lerJson = (dir, id) => JSON.parse(fs.readFileSync(path.join(dir, `${id}.json`), 'utf8'));

await test('arquivo antigo sem os campos novos: ganha os padrões na lista, na abertura e no PUT', async () => {
  limpar();
  semear(ID_A, 1);
  const bruto = lerJson(pastaConv, ID_A);
  for (const k of ['fixada', 'arquivada', 'tipo', 'projeto']) assert.ok(!(k in bruto), `${k} não é gravado sozinho`);
  const item = store.listar()[0];
  assert.deepEqual([item.fixada, item.arquivada, item.tipo, item.projeto], [false, false, 'geral', null]);
  const v = K.visaoDaConversa(store.obter(ID_A));
  assert.deepEqual([v.fixada, v.arquivada, v.tipo, v.projeto], [false, false, 'geral', null]);
  assert.equal(K.ehProtegida(store.obter(ID_A)), false);
  // valores soltos no arquivo (lixo) também caem no padrão
  assert.deepEqual(K.organizacaoDe({ fixada: 'sim', arquivada: 1, tipo: 'outro', projeto: { pasta: 'x', pc: 'y' } }), { fixada: false, arquivada: false, tipo: 'geral', projeto: null });
  const r = await pedir('PUT', `/v1/desktop/conversas/${ID_A}`, { body: { fixada: true } });
  assert.equal(r.status, 200); assert.equal(r.json.fixada, true); assert.equal(r.json.tipo, 'geral'); assert.equal(r.json.projeto, null);
});

await test('renomear: o título manual sobrevive a turnos novos, não mexe em atualizadaEm e é normalizado (espaços); o automático só nasce com o título vazio', async () => {
  limpar();
  semear(ID_A, 1);
  const antes = store.obter(ID_A).atualizadaEm;
  rel.t += 5000;
  let r = await pedir('PUT', `/v1/desktop/conversas/${ID_A}`, { body: { titulo: '  Meu   plano \n de estudo  ' } });
  assert.equal(r.status, 200); assert.equal(r.json.titulo, 'Meu plano de estudo');
  assert.equal(store.obter(ID_A).atualizadaEm, antes, 'renomear não renova');
  rel.t += 1000; store.anexarTurno(ID_A, { fala: 'outra fala qualquer', resposta: 'r' });
  assert.equal(store.obter(ID_A).titulo, 'Meu plano de estudo');
  // compactação também não mexe no título
  semear(ID_A, 6, { de: 30 });
  assert.equal((await store.compactar(ID_A, { orcamento: 42667, resumir: async () => 'R' })).resultado, 'ok');
  assert.equal(store.obter(ID_A).titulo, 'Meu plano de estudo');
  // título com 60 caracteres vale
  assert.equal((await pedir('PUT', `/v1/desktop/conversas/${ID_A}`, { body: { titulo: 'ç'.repeat(60) } })).status, 200);
});

await test('protegidas (fixada e de projeto) passam 40 dias parada; a normal vence; arquivada normal vence, arquivada fixada não', () => {
  const dir = path.join(tmp, 'prot'); fs.rmSync(dir, { recursive: true, force: true });
  const s = K.criarConversas({ pasta: dir, agora: () => rel.t });
  for (const id of [idN(1), idN(2), idN(3), idN(4), idN(5)]) s.anexarTurno(id, { fala: id, resposta: 'r' });
  s.alterar(idN(2), { fixada: true });
  s.alterar(idN(3), { tipo: 'projeto', projeto: pasta });
  s.alterar(idN(4), { arquivada: true });
  s.alterar(idN(5), { arquivada: true, fixada: true });
  rel.t += 40 * DIA;
  assert.equal(s.obter(idN(1)), null, 'a normal venceu');
  assert.ok(s.obter(idN(2))); assert.ok(s.obter(idN(3))); assert.ok(s.obter(idN(5)));
  assert.equal(s.obter(idN(4)), null, 'arquivada sem proteção vence normalmente');
  assert.equal(s.limpar(), 0);
  assert.deepEqual(s.listar().map((c) => c.id).sort(), [idN(2), idN(3)]);
});

await test('soltar a fixada ou voltar o projeto a geral dá 30 dias novos (atualizadaEm = agora); fixar, arquivar e renomear não mexem', () => {
  const s = outraPasta('perde');
  rel.t += 1000; s.anexarTurno(idN(1), { fala: 'a', resposta: 'r' });
  rel.t += 1000; s.anexarTurno(idN(2), { fala: 'b', resposta: 'r' });
  const t0 = s.obter(idN(1)).atualizadaEm;
  rel.t += 2 * DIA;
  s.alterar(idN(1), { fixada: true }); s.alterar(idN(1), { arquivada: true }); s.alterar(idN(1), { titulo: 'novo' });
  assert.equal(s.obter(idN(1)).atualizadaEm, t0);
  s.alterar(idN(2), { tipo: 'projeto', projeto: pasta });
  assert.equal(s.obter(idN(2)).atualizadaEm, t0 + 1000);
  rel.t += 60 * DIA; // 62 dias sem uso
  assert.ok(s.obter(idN(1)) && s.obter(idN(2)));
  s.alterar(idN(1), { fixada: false });
  assert.equal(s.obter(idN(1)).atualizadaEm, rel.t, 'soltou: 30 dias novos');
  s.alterar(idN(2), { tipo: 'geral' });
  const g = s.obter(idN(2)); assert.equal(g.atualizadaEm, rel.t); assert.equal(g.projeto, null); assert.equal(g.tipo, 'geral');
  rel.t += 29 * DIA; assert.ok(s.obter(idN(1)) && s.obter(idN(2)));
  rel.t += 2 * DIA; assert.equal(s.obter(idN(1)), null); assert.equal(s.obter(idN(2)), null);
  // soltar uma fixada que também é de projeto NÃO tira a proteção (continua projeto)
  const s2 = outraPasta('perde2');
  s2.anexarTurno(idN(7), { fala: 'a', resposta: 'r' });
  s2.alterar(idN(7), { fixada: true, tipo: 'projeto', projeto: pasta });
  const t1 = s2.obter(idN(7)).atualizadaEm; rel.t += 5 * DIA;
  s2.alterar(idN(7), { fixada: false });
  assert.equal(s2.obter(idN(7)).atualizadaEm, t1, 'ainda protegida: nada de renovar');
});

await test('aparar (limite de 200) nunca apaga fixada nem de projeto: sai a normal mais antiga', () => {
  const dir = path.join(tmp, 'apara'); fs.rmSync(dir, { recursive: true, force: true });
  let u = Date.parse('2026-12-01T12:00:00Z');
  const s = K.criarConversas({ pasta: dir, agora: () => u });
  for (let i = 1; i <= 200; i += 1) { u += 1000; s.anexarTurno(idN(i), { fala: `c${i}`, resposta: 'r' }); }
  s.alterar(idN(1), { fixada: true }); s.alterar(idN(2), { tipo: 'projeto', projeto: pasta });
  u += 1000; s.anexarTurno(idN(201), { fala: 'nova', resposta: 'r' });
  const ids = fs.readdirSync(dir).filter((n) => n.endsWith('.json'));
  assert.equal(ids.length, K.MAX_CONVERSAS);
  assert.ok(ids.includes(`${idN(1)}.json`) && ids.includes(`${idN(2)}.json`), 'as protegidas ficam');
  assert.ok(!ids.includes(`${idN(3)}.json`), 'saiu a normal mais antiga');
  assert.ok(ids.includes(`${idN(201)}.json`));
});

await test('MAX_PROTEGIDAS = 50: a 51ª (fixar ou projeto) é 409 limite-de-fixadas; trocar de fixada para projeto não conta duas vezes; soltar abre vaga', async () => {
  limpar();
  assert.equal(K.MAX_PROTEGIDAS, 50);
  for (let i = 1; i <= 52; i += 1) { rel.t += 10; store.anexarTurno(idN(i), { fala: `c${i}`, resposta: 'r' }); }
  for (let i = 1; i <= 25; i += 1) store.alterar(idN(i), { fixada: true });
  for (let i = 26; i <= 50; i += 1) store.alterar(idN(i), { tipo: 'projeto', projeto: pasta });
  let r = await pedir('PUT', `/v1/desktop/conversas/${idN(51)}`, { body: { fixada: true } });
  assert.equal(r.status, 409); assert.equal(r.json.error.code, 'limite-de-fixadas'); assert.match(r.json.error.message, /50/);
  r = await pedir('PUT', `/v1/desktop/conversas/${idN(51)}`, { body: { tipo: 'projeto', projeto: pasta } });
  assert.equal(r.status, 409);
  assert.equal(store.obter(idN(51)).fixada, undefined, 'nada gravado');
  assert.throws(() => store.alterar(idN(51), { fixada: true }), (e) => e instanceof K.ErroDeConversa && e.code === 'limite-de-fixadas');
  // quem já é protegida pode mudar de forma (fixada -> projeto) e ser editada sem bater no limite
  assert.equal((await pedir('PUT', `/v1/desktop/conversas/${idN(1)}`, { body: { tipo: 'projeto', projeto: pasta } })).status, 200);
  assert.equal((await pedir('PUT', `/v1/desktop/conversas/${idN(2)}`, { body: { titulo: 'ok' } })).status, 200);
  // soltar uma abre vaga
  assert.equal((await pedir('PUT', `/v1/desktop/conversas/${idN(3)}`, { body: { fixada: false } })).status, 200);
  assert.equal((await pedir('PUT', `/v1/desktop/conversas/${idN(51)}`, { body: { fixada: true } })).status, 200);
  assert.equal((await pedir('PUT', `/v1/desktop/conversas/${idN(52)}`, { body: { fixada: true } })).status, 409);
});

await test('arquivadas: fora da lista padrão; ?arquivadas=1 lista SÓ as arquivadas; valor inválido = 400; desarquivar volta', async () => {
  limpar();
  for (const [id, f] of [[ID_A, 'a'], [ID_B, 'b'], [ID_C, 'c']]) { rel.t += 1000; store.anexarTurno(id, { fala: f, resposta: 'r' }); }
  assert.equal((await pedir('PUT', `/v1/desktop/conversas/${ID_B}`, { body: { arquivada: true } })).json.arquivada, true);
  assert.deepEqual((await pedir('GET', '/v1/desktop/conversas')).json.conversas.map((c) => c.id), [ID_C, ID_A]);
  assert.deepEqual((await pedir('GET', '/v1/desktop/conversas?arquivadas=1')).json.conversas.map((c) => c.id), [ID_B]);
  assert.deepEqual((await pedir('GET', '/v1/desktop/conversas?arquivadas=0')).json.conversas.map((c) => c.id), [ID_C, ID_A]);
  for (const ruim of ['2', 'sim', 'true', '']) assert.equal((await pedir('GET', `/v1/desktop/conversas?arquivadas=${ruim}`)).status, 400, ruim);
  assert.equal((await pedir('GET', `/v1/desktop/conversas/${ID_B}`)).status, 200, 'abrir uma arquivada continua valendo');
  await pedir('PUT', `/v1/desktop/conversas/${ID_B}`, { body: { arquivada: false } });
  assert.deepEqual((await pedir('GET', '/v1/desktop/conversas?arquivadas=1')).json.conversas, []);
  assert.equal((await pedir('GET', '/v1/desktop/conversas')).json.conversas.length, 3);
});

await test('ordem: fixadas primeiro (a mais nova antes), depois as outras mais novas primeiro; limite continua valendo', async () => {
  limpar();
  for (let i = 1; i <= 5; i += 1) { rel.t += 1000; store.anexarTurno(idN(i), { fala: `c${i}`, resposta: 'r' }); }
  await pedir('PUT', `/v1/desktop/conversas/${idN(1)}`, { body: { fixada: true } });
  await pedir('PUT', `/v1/desktop/conversas/${idN(3)}`, { body: { fixada: true } });
  assert.deepEqual((await pedir('GET', '/v1/desktop/conversas')).json.conversas.map((c) => c.id), [idN(3), idN(1), idN(5), idN(4), idN(2)]);
  assert.deepEqual((await pedir('GET', '/v1/desktop/conversas?limite=3')).json.conversas.map((c) => c.id), [idN(3), idN(1), idN(5)]);
  // projeto não sobe na lista (só a fixada sobe)
  await pedir('PUT', `/v1/desktop/conversas/${idN(2)}`, { body: { tipo: 'projeto', projeto: pasta } });
  assert.deepEqual((await pedir('GET', '/v1/desktop/conversas')).json.conversas.map((c) => c.id), [idN(3), idN(1), idN(5), idN(4), idN(2)]);
});

await test('busca: título e texto de falas e respostas, sem acento nem maiúsculas; não acha resultado nem chamada de ferramenta; combina com arquivadas e limite; 2 a 100 caracteres', async () => {
  limpar();
  rel.t += 1000; store.anexarTurno(ID_A, { fala: 'Receita de PÃO caseiro', resposta: 'Use farinha e fermento.' });
  rel.t += 1000; store.anexarTurno(ID_B, { fala: 'oi', resposta: 'A reunião de AMANHÃ é às nove.' });
  rel.t += 1000; store.anexarTurno(ID_C, {
    fala: 'abra o arquivo', resposta: 'pronto',
    trilha: [{ role: 'assistant', content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'Read', arguments: '{"path":"zzcaminhosecreto"}' } }] }, { role: 'tool', tool_call_id: 't1', content: 'zzconteudolido' }],
  });
  const ids = async (q, extra = '') => (await pedir('GET', `/v1/desktop/conversas?q=${encodeURIComponent(q)}${extra}`)).json.conversas.map((c) => c.id);
  assert.deepEqual(await ids('pao'), [ID_A], 'sem acento, no título');
  assert.deepEqual(await ids('FARINHA'), [ID_A], 'sem maiúsculas, na resposta');
  assert.deepEqual(await ids('reuniao de amanha'), [ID_B]);
  assert.deepEqual(await ids('reunião'), [ID_B], 'com acento na busca');
  assert.deepEqual(await ids('  fermento  '), [ID_A], 'o trim vale');
  assert.deepEqual(await ids('zzconteudolido'), [], 'resultado de ferramenta não conta');
  assert.deepEqual(await ids('zzcaminhosecreto'), [], 'chamada de ferramenta não conta');
  assert.deepEqual(await ids('pronto'), [ID_C]);
  // combina com limite e arquivadas
  assert.deepEqual(await ids('re'), [ID_B, ID_A]);
  assert.deepEqual(await ids('re', '&limite=1'), [ID_B]);
  await pedir('PUT', `/v1/desktop/conversas/${ID_A}`, { body: { arquivada: true } });
  assert.deepEqual(await ids('pao'), []);
  assert.deepEqual(await ids('pao', '&arquivadas=1'), [ID_A]);
  assert.deepEqual(await ids('re'), [ID_B], 'a arquivada fica de fora da busca padrão');
  // tamanhos
  for (const ruim of ['a', ' a ', '', '   ', 'x'.repeat(101)]) assert.equal((await pedir('GET', `/v1/desktop/conversas?q=${encodeURIComponent(ruim)}`)).status, 400, JSON.stringify(ruim));
  assert.equal((await pedir('GET', `/v1/desktop/conversas?q=${'x'.repeat(100)}`)).status, 200);
  assert.equal((await pedir('GET', '/v1/desktop/conversas?q=ab')).status, 200);
});

await test('PUT: validações (chave desconhecida, corpo vazio, título vazio ou de 61, tipos errados, projeto incompleto ou com geral), id inválido e 404', async () => {
  limpar();
  semear(ID_A, 1);
  const put = (body, id = ID_A) => pedir('PUT', `/v1/desktop/conversas/${id}`, { body });
  const ruim = async (body, rotulo) => { const r = await put(body); assert.equal(r.status, 400, `${rotulo}: ${JSON.stringify(r.json)}`); assert.equal(r.json.error.code, 'entrada-invalida'); };
  await ruim({ titulo: 'x', desconhecido: 1 }, 'chave desconhecida');
  await ruim({ origem: 'celular' }, 'só desconhecida');
  await ruim({ id: ID_B }, 'id no corpo');
  await ruim({}, 'corpo vazio');
  await ruim({ titulo: '' }, 'título vazio');
  await ruim({ titulo: '   \t ' }, 'título só espaços');
  await ruim({ titulo: 'a'.repeat(61) }, 'título de 61');
  await ruim({ titulo: 12 }, 'título número');
  await ruim({ fixada: 'sim' }, 'fixada texto');
  await ruim({ fixada: 1 }, 'fixada número');
  await ruim({ arquivada: null }, 'arquivada nula');
  await ruim({ tipo: 'outro' }, 'tipo inválido');
  await ruim({ tipo: 'projeto' }, 'projeto sem projeto');
  await ruim({ tipo: 'projeto', projeto: { pc: 'PC' } }, 'sem pasta');
  await ruim({ tipo: 'projeto', projeto: { pasta: 'D:/x' } }, 'sem pc');
  await ruim({ tipo: 'projeto', projeto: { pasta: '', pc: 'PC' } }, 'pasta vazia');
  await ruim({ tipo: 'projeto', projeto: { pasta: 'a'.repeat(261), pc: 'PC' } }, 'pasta de 261');
  await ruim({ tipo: 'projeto', projeto: { pasta: 'D:/a\u0000b', pc: 'PC' } }, 'pasta com controle');
  await ruim({ tipo: 'projeto', projeto: { pasta: 'D:/a\nb', pc: 'PC' } }, 'pasta com quebra de linha');
  await ruim({ tipo: 'projeto', projeto: { pasta: 'D:/x', pc: 'a'.repeat(65) } }, 'pc de 65');
  await ruim({ tipo: 'projeto', projeto: { pasta: 'D:/x', pc: 'PC/ruim' } }, 'pc com barra');
  await ruim({ tipo: 'projeto', projeto: { pasta: 'D:/x', pc: '' } }, 'pc vazio');
  await ruim({ tipo: 'projeto', projeto: { pasta: 'D:/x', pc: 'PC', extra: 1 } }, 'chave a mais no projeto');
  await ruim({ tipo: 'projeto', projeto: 'D:/x' }, 'projeto texto');
  await ruim({ tipo: 'projeto', projeto: null }, 'projeto nulo');
  await ruim({ projeto: pasta }, 'projeto numa conversa geral gravada');
  await ruim({ tipo: 'geral', projeto: pasta }, 'projeto com tipo geral enviado');
  assert.equal(JSON.stringify(Object.keys(lerJson(pastaConv, ID_A))).includes('projeto'), false, 'nada foi gravado');
  const corpoRuim = await fetch(`${base}/v1/desktop/conversas/${ID_A}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{nao e json' });
  assert.equal(corpoRuim.status, 400);
  assert.equal((await put({ titulo: 'x' }, 'XYZ')).status, 400, 'id inválido');
  const nao = await put({ titulo: 'x' }, ID_C);
  assert.equal(nao.status, 404); assert.equal(nao.json.error.code, 'nao-encontrada');
  // projeto válido, depois só trocar a pasta (tipo já gravado), depois projeto + geral do projeto gravado = 400
  let r = await put({ tipo: 'projeto', projeto: { pasta: 'D:\\Projetos\\Yui Novo', pc: 'PC do Braga 2.0_a-b' } });
  assert.equal(r.status, 200); assert.equal(r.json.tipo, 'projeto'); assert.deepEqual(r.json.projeto, { pasta: 'D:\\Projetos\\Yui Novo', pc: 'PC do Braga 2.0_a-b' });
  r = await put({ projeto: { pasta: 'E:/outra', pc: 'Neon' } });
  assert.equal(r.status, 200); assert.deepEqual(r.json.projeto, { pasta: 'E:/outra', pc: 'Neon' });
  await ruim({ tipo: 'geral', projeto: pasta }, 'geral com projeto de novo');
  r = await put({ tipo: 'geral' });
  assert.equal(r.status, 200); assert.equal(r.json.projeto, null); assert.equal(r.json.tipo, 'geral');
  assert.equal(lerJson(pastaConv, ID_A).projeto, null);
  // a resposta é o item da lista e abrir mostra os mesmos campos
  r = await put({ fixada: true, arquivada: true, titulo: 'Tudo junto' });
  assert.deepEqual(Object.keys(r.json).sort(), ['arquivada', 'atualizadaEm', 'compactada', 'criadaEm', 'fixada', 'id', 'mensagens', 'origem', 'projeto', 'tipo', 'titulo']);
  const aberta = (await pedir('GET', `/v1/desktop/conversas/${ID_A}`)).json;
  assert.deepEqual([aberta.titulo, aberta.fixada, aberta.arquivada, aberta.tipo, aberta.projeto], ['Tudo junto', true, true, 'geral', null]);
  // corpo grande demais
  assert.equal((await put({ titulo: 'x'.repeat(9000) })).status, 413);
});

await test('compactação preserva os campos novos, inclusive uma mudança feita DURANTE o resumo', async () => {
  limpar();
  semear(ID_A, 6);
  store.alterar(ID_A, { fixada: true, titulo: 'Meu projeto', tipo: 'projeto', projeto: pasta });
  let liberar; const portao = new Promise((r) => { liberar = r; });
  const p = store.compactar(ID_A, { orcamento: 42667, resumir: async () => { await portao; return 'R'; } });
  await esperar(5);
  store.alterar(ID_A, { arquivada: true, titulo: 'Renomeada no meio', fixada: false });
  liberar();
  assert.equal((await p).resultado, 'ok');
  const c = store.obter(ID_A);
  assert.equal(c.resumo, 'R'); assert.ok(c.compactacoes >= 1);
  assert.deepEqual([c.titulo, c.fixada, c.arquivada, c.tipo, c.projeto], ['Renomeada no meio', false, true, 'projeto', pasta]);
  // compactação sem mudança no meio
  limpar(); semear(ID_B, 6);
  store.alterar(ID_B, { fixada: true, arquivada: true });
  assert.equal((await store.compactar(ID_B, { orcamento: 42667, resumir: async () => 'R2' })).resultado, 'ok');
  const b = store.obter(ID_B); assert.deepEqual([b.fixada, b.arquivada, b.tipo], [true, true, 'geral']);
});

await test('auditoria do PUT e da busca: só o id, os NOMES dos campos que mudaram e o tamanho da busca; nunca o título, a pasta nem o texto buscado', async () => {
  limpar();
  fs.rmSync(process.env.YUI_AUDIT_FILE, { force: true });
  semear(ID_A, 1);
  const segredoTitulo = 'TituloSecretoXyz'; const segredoPasta = 'C:/PastaSecretaXyz'; const segredoBusca = 'buscasecretaxyz';
  await pedir('PUT', `/v1/desktop/conversas/${ID_A}`, { body: { titulo: segredoTitulo, fixada: true, tipo: 'projeto', projeto: { pasta: segredoPasta, pc: 'PcSecretoXyz' } } });
  await pedir('PUT', `/v1/desktop/conversas/${ID_A}`, { body: { titulo: segredoTitulo } }); // sem mudança: campos vazios
  await pedir('GET', `/v1/desktop/conversas?q=${segredoBusca}`);
  await pedir('GET', `/v1/desktop/conversas?q=${segredoTitulo.toLowerCase()}&arquivadas=1`);
  await pedir('GET', '/v1/desktop/conversas');
  const linhas = auditoria('desktop.conversa');
  const alt = linhas.filter((l) => l.acao === 'alterar');
  assert.equal(alt.length, 2);
  assert.equal(alt[0].id, ID_A); assert.deepEqual([...alt[0].campos].sort(), ['fixada', 'projeto', 'tipo', 'titulo']); assert.deepEqual(alt[1].campos, []);
  const busca = linhas.filter((l) => l.acao === 'buscar');
  assert.equal(busca.length, 2); assert.equal(busca[0].itens, 0); assert.equal(busca[0].tamanho, segredoBusca.length);
  assert.equal(busca[1].itens, 0); assert.equal(busca[1].tamanho, segredoTitulo.length);
  assert.equal(linhas.filter((l) => l.acao === 'listar').length, 1);
  const bruto = fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8');
  for (const s of [segredoTitulo, segredoTitulo.toLowerCase(), segredoPasta, 'PastaSecretaXyz', 'PcSecretoXyz', segredoBusca]) assert.ok(!bruto.includes(s), s);
});

await test('segurança do PUT: guarda, matriz e porta pública (PUT entra na lista positiva; PATCH e rotas parecidas não)', async () => {
  const AP = await import('../src/core/api/acessoPublico.js');
  assert.equal(AP.rotaPublica('PUT', `/v1/desktop/conversas/${ID_A}`), true);
  for (const [m, c] of [['PATCH', `/v1/desktop/conversas/${ID_A}`], ['PUT', '/v1/desktop/conversas'], ['PUT', '/v1/desktop/conversas/XYZ'], ['PUT', `/v1/desktop/conversas/${ID_A}/x`], ['POST', `/v1/desktop/conversas/${ID_A}`]]) assert.equal(AP.rotaPublica(m, c), false, `${m} ${c}`);
  assert.ok(AP.ROTAS_PUBLICAS.some((r) => r.metodo === 'PUT' && r.padrao === '/v1/desktop/conversas/:id'));
  assert.ok(!AP.ROTAS_PUBLICAS.some((r) => r.metodo === 'PATCH'));
  assert.equal(actionForRoute('PUT', `/v1/desktop/conversas/${ID_A}`), 'desktop.conversas.alterar');
  assert.ok(MATRIX.get('desktop.conversas.alterar'));
});

await test('o dono não-dono e o desligado também valem no PUT', async () => {
  limpar(); semear(ID_A, 1);
  cfg.deps = { ...cfg.deps, ligado: () => false };
  assert.equal((await pedir('PUT', `/v1/desktop/conversas/${ID_A}`, { body: { fixada: true } })).json.error.code, 'desktop-desligado');
  cfg.deps = { ...cfg.deps, ligado: () => true };
  cfg.ctx = { ...buildContext({ platform: 'api', userId: '222222222222222222', isDM: true }), principal: { tipo: 'aparelho', aparelhoId: 'ap-x', userId: '222222222222222222' } };
  assert.equal((await pedir('PUT', `/v1/desktop/conversas/${ID_A}`, { body: { fixada: true } })).status, 403);
  cfg.ctx = CTX;
  assert.equal(store.obter(ID_A).fixada, undefined);
});

console.log('Armazenamento');

await test('recarrega do disco (outra instância), gravação atômica sem sobras .tmp, arquivo com permissão do dono', async () => {
  limpar();
  const ia = iaFalsa('guardada');
  cfg.deps = { ai: ia, fio: criarFioDoDesktop() };
  await chat({ messages: [U('lembra de mim?')] }, { 'X-Yui-Conversa': ID_A });
  const outra = K.criarConversas({ pasta: pastaConv, agora: () => rel.t });
  const c = outra.obter(ID_A);
  assert.equal(c.titulo, 'lembra de mim?'); assert.equal(c.mensagens.length, 2); assert.equal(c.compactacoes, 0); assert.equal(c.resumo, null); assert.equal(c.origem, 'desktop');
  assert.deepEqual(Object.keys(c).sort(), ['atualizadaEm', 'compactacoes', 'criadaEm', 'id', 'mensagens', 'origem', 'resumo', 'titulo']);
  assert.deepEqual(Object.keys(c.mensagens[0]).sort(), ['content', 'em', 'origem', 'role']);
  assert.deepEqual(fs.readdirSync(pastaConv).filter((n) => n.endsWith('.tmp')), []);
  // arquivo ilegível ou de outro id: ignorado, não derruba
  fs.writeFileSync(path.join(pastaConv, `${ID_B}.json`), '{quebrado');
  fs.writeFileSync(path.join(pastaConv, `${ID_C}.json`), JSON.stringify({ id: ID_A, mensagens: [] }));
  assert.equal(outra.obter(ID_B), null); assert.equal(outra.obter(ID_C), null);
  assert.deepEqual(outra.listar().map((x) => x.id), [ID_A]);
  assert.equal(outra.obter('../../x'), null);
  // com resumidor nunca configurado a conversa continua com o mesmo conteúdo
  const r = await pedir('GET', `/v1/desktop/conversas/${ID_A}`);
  assert.equal(r.json.mensagens[1].texto, 'guardada');
});

await test('retenção (YUI_DESKTOP_CONVERSAS_DIAS) e limite de 200 conversas (a de atualizadaEm mais antiga sai)', () => {
  const pasta = path.join(tmp, 'ret');
  let t = Date.parse('2026-11-01T12:00:00Z');
  const s = K.criarConversas({ pasta, agora: () => t, env: { YUI_DESKTOP_CONVERSAS_DIAS: '2' } });
  s.anexarTurno(idN(1), { fala: 'velha', resposta: 'r' });
  t += 36 * 3_600_000; // 1,5 dia: ainda vale
  s.anexarTurno(idN(2), { fala: 'nova', resposta: 'r' });
  assert.deepEqual(s.listar().map((c) => c.id).sort(), [idN(1), idN(2)]);
  t += 36 * 3_600_000; // a velha tem 3 dias sem uso; a nova, 1,5
  assert.equal(s.obter(idN(1)), null, 'vencida: não abre');
  assert.deepEqual(s.listar().map((c) => c.id), [idN(2)]);
  assert.ok(!fs.existsSync(path.join(pasta, `${idN(1)}.json`)), 'e o arquivo foi apagado');
  // usar a conversa renova o prazo
  t += 36 * 3_600_000; s.anexarTurno(idN(2), { fala: 'volta', resposta: 'r' });
  t += 36 * 3_600_000; assert.ok(s.obter(idN(2)));
  assert.equal(s.limpar(), 0);
  t += 3 * 86_400_000; assert.equal(s.limpar(), 1);
  // padrão de 30 dias
  const p30 = K.criarConversas({ pasta: path.join(tmp, 'ret30'), agora: () => t });
  p30.anexarTurno(idN(5), { fala: 'a', resposta: 'b' });
  t += 29 * 86_400_000; assert.ok(p30.obter(idN(5)));
  t += 2 * 86_400_000; assert.equal(p30.obter(idN(5)), null);
  // limite de 200
  const pl = path.join(tmp, 'lim');
  let u = Date.parse('2026-11-10T12:00:00Z');
  const sl = K.criarConversas({ pasta: pl, agora: () => u });
  for (let i = 1; i <= 201; i += 1) { u += 1000; sl.anexarTurno(idN(i), { fala: `c${i}`, resposta: 'r' }); }
  const ids = fs.readdirSync(pl).filter((n) => n.endsWith('.json'));
  assert.equal(ids.length, K.MAX_CONVERSAS); assert.equal(K.MAX_CONVERSAS, 200);
  assert.ok(!ids.includes(`${idN(1)}.json`), 'a mais antiga saiu'); assert.ok(ids.includes(`${idN(201)}.json`), 'a que acabou de entrar fica');
  assert.equal(sl.listar({ limite: 500 }).length, 200);
});

await test('arquivo de no máximo 4 MB: passando, cortam-se os turnos mais antigos inteiros e o resumo ganha a linha neutra', () => {
  const pasta = path.join(tmp, 'grande');
  const s = K.criarConversas({ pasta, agora: () => rel.t });
  for (let i = 1; i <= 6; i += 1) { rel.t += 1000; s.anexarTurno(idN(1), { fala: `turno ${i}`, resposta: `${i}`.repeat(1_000_000) }); }
  const bytes = fs.statSync(path.join(pasta, `${idN(1)}.json`)).size;
  assert.ok(bytes <= K.MAX_ARQUIVO_BYTES, `${bytes}`);
  const c = s.obter(idN(1));
  assert.equal(c.mensagens[0].role, 'user', 'não começa no meio de um turno');
  assert.ok(c.mensagens.length < 12); assert.ok(c.resumo.includes('[parte antiga cortada]'));
  assert.equal(c.mensagens.at(-1).content[0], '6', 'o turno novo está lá');
  assert.equal(K.cortarTexto('é'.repeat(100), 21).endsWith('[cortado]'), true);
  assert.equal(K.cortarTexto('curto', 100), 'curto');
});

await test('"esquecer tudo" do dono apaga todas as conversas (e o de outra pessoa não)', () => {
  limpar();
  semear(ID_A, 1); semear(ID_B, 1);
  assert.equal(fs.readdirSync(pastaConv).length, 2);
  esquecerDoDesktop('999999999999999999');
  assert.equal(fs.readdirSync(pastaConv).length, 2, 'outra pessoa: nada');
  esquecerDoDesktop(DONO);
  assert.equal(fs.readdirSync(pastaConv).length, 0);
  assert.equal(store.obter(ID_A), null);
  assert.equal(store.apagarTodas(), 0);
});

console.log('Cumprimento, celular e pareamento');

await test('cumprimento por conversa: conversa vazia cumprimenta; a seguinte não; 3 h depois sim; outra conversa começa com saudação', async () => {
  limpar();
  const ia = iaFalsa();
  cfg.deps = { ai: ia, fio: criarFioDoDesktop() };
  const SEM = /continue a conversa direto, sem cumprimentar/i;
  const com = () => !SEM.test(ia.chamadas.at(-1).memoryBlock);
  const f = (t, id) => chat({ messages: [U(t)] }, { 'X-Yui-Conversa': id });
  await f('oi', ID_A); assert.ok(com(), 'vazia');
  rel.t += 60_000; await f('segue', ID_A); assert.ok(!com());
  rel.t += 60_000; await f('outra', ID_B); assert.ok(com(), 'outra conversa, vazia');
  rel.t += 60_000; await f('volta na A', ID_A); assert.ok(!com(), 'a A não esfriou');
  rel.t += (2 * 60 + 59) * 60_000; await f('2h59', ID_A); assert.ok(!com());
  rel.t += 3 * 3_600_000; await f('3h', ID_A); assert.ok(com());
  // modo agente: a conversa vazia cumprimenta no system; a continuação nunca
  const modelo = modeloFalso(() => texto('ok'));
  cfg.deps = { modeloAgente: modelo, fio: criarFioDoDesktop() };
  await chat({ messages: [U('leia')], tools: FERR }, { 'X-Yui-Conversa': ID_C });
  assert.ok(!SEM.test(modelo.chamadas[0].messages[0].content), 'agente: abertura');
  rel.t += 1000; await chat({ messages: [U('depois')], tools: FERR }, { 'X-Yui-Conversa': ID_C });
  assert.match(modelo.chamadas[1].messages[0].content, SEM);
});

await test('a origem da conversa vem da plataforma do aparelho: android/ios = celular; o resto = desktop', async () => {
  limpar();
  cfg.deps = { ai: iaFalsa(), fio: criarFioDoDesktop() };
  cfg.ctx = { ...CTX, plataformaDoAparelho: 'android' };
  await chat({ messages: [U('do celular')] }, { 'X-Yui-Conversa': ID_A });
  cfg.ctx = { ...CTX, plataformaDoAparelho: 'ios' };
  await chat({ messages: [U('do iphone')] }, { 'X-Yui-Conversa': ID_B });
  cfg.ctx = { ...CTX, plataformaDoAparelho: 'windows' };
  await chat({ messages: [U('do pc')] }, { 'X-Yui-Conversa': ID_C });
  cfg.ctx = CTX;
  assert.equal(store.obter(ID_A).origem, 'celular'); assert.equal(store.obter(ID_B).origem, 'celular'); assert.equal(store.obter(ID_C).origem, 'desktop');
  assert.equal(store.obter(ID_A).mensagens[0].origem, 'celular');
  const lista = (await pedir('GET', '/v1/desktop/conversas')).json.conversas;
  assert.equal(lista.length, 3, 'a lista mostra as do Desktop e as do celular');
  // a celular continua no Desktop: a conversa é uma só e a mensagem leva a origem de quem escreveu
  await chat({ messages: [U('agora no pc')] }, { 'X-Yui-Conversa': ID_A });
  const c = store.obter(ID_A);
  assert.equal(c.origem, 'celular'); assert.deepEqual(c.mensagens.filter((m) => m.role === 'user').map((m) => m.origem), ['celular', 'desktop']);
});

await test('pareamento: o texto da DM e as respostas dizem "app da Yui no celular" para android/ios e "Yui Desktop" para o resto; "meus aparelhos" mostra os dois tipos', async () => {
  assert.equal(nomeDoApp('android'), 'app da Yui no celular'); assert.equal(nomeDoApp('ios'), 'app da Yui no celular'); assert.equal(nomeDoApp('IOS'), 'app da Yui no celular');
  assert.equal(nomeDoApp('windows'), 'Yui Desktop'); assert.equal(nomeDoApp(undefined), 'Yui Desktop');
  const T = Date.parse('2026-11-30T12:00:00Z');
  const dms = [];
  const aprov = createApprovalManager({ now: () => T, auditFn: () => {}, persistFile: null });
  const apl = criarAparelhos({ arquivo: path.join(tmp, 'ap-conv.json'), agora: () => T, avisar: async (t) => { dms.push(t); }, aprovacoes: () => aprov, dono: () => DONO });
  const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
  const parear = async (nome, plataforma, ip) => {
    const segredo = crypto.randomBytes(32);
    const r = await apl.pedirPareamento({ corpo: { aparelho: nome, plataforma, segredoHash: sha(segredo) }, origem: ip });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return { codigo: r.body.codigo.replace('-', ''), id: r.body.pedidoId, segredo: segredo.toString('hex') };
  };
  const entregar = (x) => assert.equal(apl.consultarPareamento({ id: x.id, segredo: x.segredo }).status, 200);
  const codA = await parear('Galaxy A51', 'android', '10.0.0.1');
  assert.match(dms.at(-1), /app da Yui no celular/); assert.ok(!/Yui Desktop/.test(dms.at(-1)), dms.at(-1)); assert.match(dms.at(-1), /plataforma: android/);
  const okA = apl.responder({ texto: `sim ${codA.codigo}`, canal: 'discord_dm', ehDono: true });
  assert.match(okA.text, /vai entrar no app da Yui no celular/); assert.ok(!/Yui Desktop/.test(okA.text));
  entregar(codA);
  const codI = await parear('iPhone', 'ios', '10.0.0.2');
  assert.match(dms.at(-1), /app da Yui no celular/);
  const negI = apl.responder({ texto: `não ${codI.codigo}`, canal: 'discord_dm', ehDono: true });
  assert.match(negI.text, /Conexão recusada/);
  const codW = await parear('PC do Braga', 'windows', '10.0.0.3');
  assert.match(dms.at(-1), /quer se conectar ao Yui Desktop/); assert.ok(!/celular/.test(dms.at(-1)));
  assert.match(apl.responder({ texto: `sim ${codW.codigo}`, canal: 'discord_dm', ehDono: true }).text, /vai entrar no Yui Desktop/);
  entregar(codW);
  const lista = apl.responder({ texto: 'meus aparelhos do desktop', canal: 'discord_dm', ehDono: true });
  assert.match(lista.text, /Galaxy A51/); assert.match(lista.text, /PC do Braga/); assert.match(lista.text, /android/); assert.match(lista.text, /windows/);
});

await test('de ponta a ponta pelo servidor real: o celular pareado (android) conversa com X-Yui-Conversa, lista e apaga; a conversa nasce como "celular"', async () => {
  limpar();
  ai.registerBackend({ name: 'falso-celular', local: false, async chat() { return 'resposta para o celular'; } }, { activate: true });
  const T = Date.now();
  const aprov = createApprovalManager({ now: () => T, auditFn: () => {}, persistFile: null });
  const apl = criarAparelhos({ arquivo: path.join(tmp, 'ap-e2e.json'), avisar: async () => {}, aprovacoes: () => aprov, dono: () => DONO });
  const server = createApiServer({ tokens: parseTokens(`token-do-dono-0123456789=${DONO}`), desktop: criarAutorizadorDesktop({ env: { YUI_DESKTOP: 'ativo' }, gravar: () => {} }), aparelhos: apl, ownerId: DONO });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const b = `http://127.0.0.1:${server.address().port}`;
    const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
    const segredo = crypto.randomBytes(32);
    const p = await (await fetch(`${b}/v1/desktop/parear`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aparelho: 'Galaxy A51', plataforma: 'android', segredoHash: sha(segredo) }) })).json();
    assert.equal(apl.responder({ texto: `sim ${p.codigo.replace('-', '')}`, canal: 'discord_dm', ehDono: true }).handled, true);
    const tk = await (await fetch(`${b}/v1/desktop/parear/${p.pedidoId}`, { headers: { 'X-Yui-Segredo': segredo.toString('hex') } })).json();
    const auth = { Authorization: `Bearer ${tk.acesso ?? tk.accessToken ?? tk.token}` };
    assert.ok(auth.Authorization.length > 20, JSON.stringify(Object.keys(tk)));
    let r = await fetch(`${b}/v1/desktop/chat/completions`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json', 'X-Yui-Conversa': ID_A }, body: JSON.stringify({ messages: [U('me conte uma curiosidade sobre o mar')] }) });
    const corpo = await r.json();
    assert.equal(r.status, 200, JSON.stringify(corpo));
    r = await fetch(`${b}/v1/desktop/conversas`, { headers: auth });
    const lista = await r.json();
    assert.equal(r.status, 200); assert.equal(lista.conversas.length, 1); assert.equal(lista.conversas[0].id, ID_A); assert.equal(lista.conversas[0].origem, 'celular');
    r = await fetch(`${b}/v1/desktop/conversas/${ID_A}`, { headers: auth });
    assert.equal((await r.json()).mensagens.length, 2);
    // organizar pelo servidor real: PUT chega à rota (CORS libera PUT, não PATCH) e a busca funciona
    r = await fetch(`${b}/v1/desktop/conversas/${ID_A}`, { method: 'PUT', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ titulo: 'Curiosidades do mar', fixada: true }) });
    const alterada = await r.json();
    assert.equal(r.status, 200, JSON.stringify(alterada)); assert.equal(alterada.titulo, 'Curiosidades do mar'); assert.equal(alterada.fixada, true);
    r = await fetch(`${b}/v1/desktop/conversas?q=CURIOSIDADES`, { headers: auth });
    assert.equal((await r.json()).conversas.length, 1);
    r = await fetch(`${b}/v1/desktop/conversas/${ID_A}`, { method: 'PATCH', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ titulo: 'x' }) });
    assert.ok(r.status >= 400 && r.status < 500, `PATCH: ${r.status}`);
    r = await fetch(`${b}/v1/desktop/conversas/${ID_A}`, { method: 'DELETE', headers: auth });
    assert.equal(r.status, 200);
    r = await fetch(`${b}/v1/desktop/chat/completions`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json', 'X-Yui-Conversa': 'INVALIDO' }, body: JSON.stringify({ messages: [U('oi')] }) });
    assert.equal(r.status, 400);
  } finally { await new Promise((r) => server.close(r)); }
});

srv.close();
console.log(`\n${passed} testes OK`);
try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); } catch { /* inofensivo */ }
process.exit(0);
