// Yui Desktop, modo agente: as ferramentas da PRÓPRIA Yui no servidor (yui_*) junto das do app (src/core/desktop/ferramentasServidor.js, rotas.js e agente.js).
// Só dublês: o modelo é falso (nunca provedor de IA, Google ou YouTube de verdade), armazenamento temporário, sem Discord e sem rede (só 127.0.0.1 deste teste).
// Execução: npm run test:desktopservidor   (node tests/test-desktop-servidor.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-desktop-servidor-'));
const DONO = '111111111111111111';
Object.assign(process.env, {
  DATABASE_DIR: tmp, YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: DONO, YUI_TRUSTED_IDS: '', YUI_MEMORY_ENABLED: 'true', YUI_ALERTS: 'false',
  LOG_LEVEL: 'error', YUI_APPROVALS_FILE: '', YUI_FUSO: 'America/Cuiaba', YUI_DESKTOP: 'ativo', YUI_DESKTOP_LOG: path.join(tmp, 'desktop.jsonl'), YUI_HISTORICO_COMPARTILHADO: 'false',
  YUI_REMINDERS_FILE: path.join(tmp, 'lembretes-padrao.json'), YUI_GOOGLE_TOKEN_ARQUIVO: path.join(tmp, 'sem-token.json'),
});
for (const k of ['YUI_POLICY_MODE', 'YUI_READ_ONLY', 'AI_BACKEND', 'AI_BASE_URL', 'YUI_IA_PERFIS', 'YUI_IA_PERFIS_ARQUIVO', 'AI_PRIVATE_LOCAL_ONLY', 'YUI_DESKTOP_AGENTE_MODELO', 'YUI_DESKTOP_AGENTE_CONTEXTO_CHARS',
  'YUI_DESKTOP_FERRAMENTAS_SERVIDOR', 'YUI_GOOGLE', 'YUI_GOOGLE_ESCRITA', 'YUI_TOOLS_PC_ENABLED']) delete process.env[k];

const { initMemory } = await import('../src/core/index.js');
const { buildContext } = await import('../src/core/permissions.js');
const { despacharRotaDesktop, criarFioDoDesktop } = await import('../src/core/desktop/rotas.js');
const S = await import('../src/core/desktop/ferramentasServidor.js');
const { createReminderStore } = await import('../src/reminders/store.js');
const { createApprovalManager } = await import('../src/core/security/approvalManager.js');
const { criarAprovacoesDoDesktop } = await import('../src/core/orquestracao/desktopAprovacao.js');
const { ESCOPOS_DE_ESCRITA } = await import('../src/integrations/google/endpoints.js');
const { createPolicyEngine } = await import('../src/core/security/policyEngine.js');
await initMemory();

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`  ok   ${name}`); };

const AGORA = new Date('2026-11-30T15:00:00Z'); // 11:00 em Cuiabá
const CTX = { ...buildContext({ platform: 'api', userId: DONO, isDM: true }), principal: { tipo: 'aparelho', aparelhoId: 'ap-servidor-1', userId: DONO }, canal: 'desktop:owner' };
assert.equal(CTX.memoryScope, 'personal');
assert.equal(CTX.role, 'OWNER');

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
  const texto = await res.text();
  let json = null; try { json = JSON.parse(texto); } catch { /* SSE */ }
  return { status: res.status, json, texto };
}
const linhasDaAuditoria = () => (fs.existsSync(process.env.YUI_AUDIT_FILE) ? fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8').split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l)) : []);

const FERR = [
  { type: 'function', function: { name: 'Read', description: 'Lê um arquivo', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } },
  { type: 'function', function: { name: 'Bash', parameters: { type: 'object', properties: { command: { type: 'string' } } } } },
];
const chamada = (name, args = {}, id = 'call_x') => ({ id, type: 'function', function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) } });
const U = (t) => ({ role: 'user', content: t });
const nomesDe = (tools) => tools.map((t) => t.function.name);
const yuiDe = (tools) => nomesDe(tools).filter((n) => n.startsWith('yui_'));

/** O modelo falso: guarda cada chamada e devolve o que `responder(a, n)` mandar (uma mensagem do assistant). */
function modeloFalso(responder) {
  const chamadas = [];
  const fn = async (a) => {
    chamadas.push({ ...a, messages: structuredClone(a.messages) });
    return { message: responder(a, chamadas.length), usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } };
  };
  fn.chamadas = chamadas;
  return fn;
}
const texto = (content) => ({ role: 'assistant', content });
const comChamadas = (...calls) => ({ role: 'assistant', content: null, tool_calls: calls });
const resultadosDeFerramenta = (messages) => messages.filter((m) => m.role === 'tool').map((m) => m.content);

// ── dublês do servidor ──
const amDoDesktop = createApprovalManager({ auditFn: () => {}, persistFile: null, env: {} });
const avisos = [];
let seq = 0;
const aprov = criarAprovacoesDoDesktop({ aprovacoes: amDoDesktop, avisar: async (t) => { avisos.push(t); }, gerarCodigo: () => { seq += 1; return 'Q' + String(seq).padStart(3, '0'); } });
const codigoDoUltimoAviso = () => /sim (Q[0-9]{3})/.exec(avisos.at(-1))[1];
const lembretes = createReminderStore({ file: path.join(tmp, 'lembretes.json'), now: () => AGORA.getTime() });
const ENV_G = { ...process.env, YUI_GOOGLE: 'true', YUI_GOOGLE_ESCRITA: 'ativo', YUI_GOOGLE_SEM_ROTA_PRIVADA: 'true' };
const autenticador = { estado: () => ({ ligado: true, arquivo: 'ok', escopos: [ESCOPOS_DE_ESCRITA.agenda, ESCOPOS_DE_ESCRITA.tarefas] }) };
const execGoogle = []; // o que o executor falso recebeu
const executorGoogle = async (def, params) => { execGoogle.push({ id: def.id, params }); return { ok: true, id: 'ev1', link: 'https://calendar.google.com/evento/ev1', verificado: true }; };
const chamadasDoPlano = [];
function planoFalso(extra = {}) {
  const f = (name, action, params, run, extras = {}) => [name, { name, action, access: 'read', params, preparar: (a) => a, disponivel: () => true, run, ...extras }];
  return new Map([
    f('agenda', 'plan.agenda_read', { periodo: { type: 'string', required: true, max: 10, enum: ['hoje', 'amanha', 'semana'] } }, async (a) => { chamadasDoPlano.push(['agenda', a]); return '• 2026-12-01 09:00: Reunião com o contador\n• 2026-12-03 15:30: Dentista'; }),
    f('tarefas', 'plan.tasks_read', { periodo: { type: 'string', required: true, max: 10, enum: ['hoje', 'amanha', 'semana', 'todas'] } }, async () => '• Pagar o boleto (2026-12-02)'),
    f('listas', 'plan.lists_read', { lista: { type: 'string', max: 60 } }, async () => 'Nenhuma lista salva.'),
    f('pesquisa', 'plan.web_search', { consulta: { type: 'string', required: true, max: 120 } }, async (a) => { chamadasDoPlano.push(['pesquisa', a]); return extra.pesquisaGrande ? 'x'.repeat(100 * 1024) : '• Resultado <https://exemplo.test/a>'; }),
    f('biblioteca_buscar', 'bds.read', { nome: { type: 'string', required: true, max: 80 } }, async () => '1 arquivo: filme.mkv'),
    f('biblioteca_listar', 'bds.read', { pasta: { type: 'string', required: true, max: 20 } }, async () => 'filme.mkv'),
    f('biblioteca_recentes', 'bds.read', {}, async () => 'filme.mkv'),
    f('biblioteca_estado', 'bds.read', {}, async () => 'no ar, 500 GB livres'),
  ]);
}
function novoServidor(extra = {}, env = ENV_G) {
  return S.criarFerramentasDoServidor({
    env,
    deps: {
      plano: planoFalso(extra.plano), lembretes: { store: lembretes }, memoria: { recall: async () => [{ type: 'note', content: 'gosta de café sem açúcar' }] }, memoriaLigada: () => true,
      agora: () => AGORA, aprovacoes: () => aprov, google: { autenticador }, executorGoogle, procurarTarefa: async () => ({ ok: true, tarefa: { id: 'tarefa1', titulo: 'Pagar o boleto' }, varias: false }),
      imagens: { disponivel: () => false, gerar: async () => ({ texto: 'x' }) }, ...extra.deps,
    },
  });
}
const usar = (deps) => { S.esquecerAprovacoesPendentesDoServidor(); avisos.length = 0; cfg.deps = { montarMemoria: () => '', capturar: () => {}, fio: criarFioDoDesktop(), ...deps }; };
const iaQueNaoDeveSerChamada = { chatTurn: async () => { throw new Error('o chat sem ferramentas não devia ser chamado'); } };

console.log('Ferramentas da Yui no servidor (yui_*) no chat do Desktop');

await test('a lista: as yui_* do servidor entram junto das do app, com descrição curta dizendo que rodam na Yui; as que agem sobre um computador NUNCA entram', async () => {
  const modelo = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modelo, servidor: novoServidor() });
  const r = await chat({ messages: [U('oi')], tools: FERR });
  assert.equal(r.status, 200);
  const vistas = modelo.chamadas[0].tools;
  assert.deepEqual(nomesDe(vistas).filter((n) => !n.startsWith('yui_')), ['Read', 'Bash']);
  assert.deepEqual(yuiDe(vistas).sort(), [
    'yui_agenda_ler', 'yui_bds_buscar', 'yui_bds_listar', 'yui_bds_recentes', 'yui_bds_status', 'yui_google_agenda_criar', 'yui_google_tarefas_concluir', 'yui_google_tarefas_criar',
    'yui_lembretes_adiar', 'yui_lembretes_apagar', 'yui_lembretes_criar', 'yui_lembretes_listar', 'yui_letra_buscar', 'yui_listas_ler', 'yui_memoria_buscar', 'yui_pesquisa_web', 'yui_tarefas_ler',
  ]);
  for (const t of vistas.filter((x) => x.function.name.startsWith('yui_'))) {
    assert.match(t.function.description, /^Roda na Yui \(no servidor\), NÃO no PC do dono\./);
    assert.equal(t.function.parameters.type, 'object');
  }
  // nada do notebook, nada do Discord, nada de Gmail, nada que o app já faz
  const proibido = /command|project|apps|files|system|download|music|radio|voice|moder|gmail|bash|read|glob|shell|notebook/i;
  for (const n of yuiDe(vistas)) assert.doesNotMatch(n, proibido, n);
  const lista = JSON.stringify(vistas.filter((x) => x.function.name.startsWith('yui_')).map((x) => x.function.name));
  for (const f of S.FICAM_DE_FORA) assert.ok(!lista.includes(`yui_${f}`), f);
  assert.equal(r.json.choices[0].message.content, 'ok');
});

await test('com a conta Google desligada, sem memória ou sem imagem, só as que valem aparecem (escrita do Google nunca sem YUI_GOOGLE_ESCRITA)', async () => {
  const sem = novoServidor({ deps: { memoriaLigada: () => false } }, { ...process.env });
  const nomes = nomesDe(sem.listar(CTX));
  assert.ok(nomes.includes('yui_lembretes_criar') && nomes.includes('yui_pesquisa_web') && nomes.includes('yui_bds_status'));
  for (const n of ['yui_google_agenda_criar', 'yui_google_tarefas_criar', 'yui_google_tarefas_concluir', 'yui_memoria_buscar', 'yui_imagem_gerar']) assert.ok(!nomes.includes(n), n);
  const soLeitura = novoServidor({}, { ...process.env, YUI_GOOGLE: 'true', YUI_GOOGLE_ESCRITA: 'off' });
  assert.ok(!nomesDe(soLeitura.listar(CTX)).some((n) => n.startsWith('yui_google_')));
  const imagens = { disponivel: () => true, gerar: async () => ({ texto: 'Pronto.', imagem: { url: '/v1/imagem/abcdefghijklmnop1234', alt: 'x' } }) };
  // desligada por padrão: o chat do Desktop ainda não mostra imagem
  assert.ok(!nomesDe(novoServidor({ deps: { imagens } }).listar(CTX)).includes('yui_imagem_gerar'));
  const comImagem = novoServidor({ deps: { imagens } }, { ...ENV_G, YUI_DESKTOP_IMAGEM: 'ativo' });
  assert.ok(nomesDe(comImagem.listar(CTX)).includes('yui_imagem_gerar'));
  const e = await comImagem.executar({ ctx: CTX, nome: 'yui_imagem_gerar', argumentos: { prompt: 'um gato' }, oferecidas: new Set(['yui_imagem_gerar']) });
  assert.equal(e.decisao, 'allow'); assert.match(e.conteudo, /ainda não a mostra/);
});

await test('pergunta de agenda: o modelo chama yui_agenda_ler, o servidor executa e o modelo responde em TEXTO; o app recebe só o texto', async () => {
  chamadasDoPlano.length = 0;
  const modelo = modeloFalso((a, n) => (n === 1 ? comChamadas(chamada('yui_agenda_ler', { periodo: 'semana' }, 'srv_1')) : texto('Você tem reunião com o contador na terça às 9h e dentista na quinta.')));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modelo, servidor: novoServidor() });
  const r = await chat({ messages: [U('como está a minha agenda essa semana?')], tools: FERR });
  assert.equal(r.status, 200);
  assert.equal(r.json.choices[0].finish_reason, 'stop');
  assert.match(r.json.choices[0].message.content, /reunião com o contador/);
  assert.ok(!r.json.choices[0].message.tool_calls);
  assert.equal(modelo.chamadas.length, 2);
  assert.deepEqual(chamadasDoPlano, [['agenda', { periodo: 'semana' }]]);
  // o 2º pedido ao modelo leva a chamada yui_* e o resultado dela (que o app nunca viu)
  const m2 = modelo.chamadas[1].messages;
  const ass = m2.find((m) => m.role === 'assistant' && m.tool_calls);
  assert.equal(ass.tool_calls[0].function.name, 'yui_agenda_ler');
  assert.match(resultadosDeFerramenta(m2)[0], /Reunião com o contador/);
  assert.notEqual(ass.tool_calls[0].id, 'srv_1', 'o id é do servidor (nunca colide com os do app)');
  // o system tem os dois tipos de ferramenta e a data de agora; não tem mais a frase "não existem nesta tela"
  const sys = m2[0].content;
  assert.match(sys, /DOIS tipos de ferramenta/); assert.match(sys, /nunca diga que não tem acesso/); assert.match(sys, /segunda-feira, 30 de novembro de 2026/);
  assert.doesNotMatch(sys, /NÃO existem nesta tela/);
  assert.match(sys, /Nunca descreva, resuma ou analise um arquivo/, 'a regra de honestidade fica');
});

await test('pergunta de agenda em SSE (stream): a mesma coisa; o app só recebe o texto final', async () => {
  const modelo = modeloFalso((a, n) => (n === 1 ? comChamadas(chamada('yui_agenda_ler', { periodo: 'hoje' })) : texto('Hoje você está livre.')));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modelo, servidor: novoServidor() });
  const r = await chat({ messages: [U('e hoje?')], tools: FERR, stream: true });
  assert.equal(r.status, 200);
  assert.match(r.texto, /Hoje você está livre/); assert.ok(!r.texto.includes('yui_agenda_ler')); assert.ok(r.texto.trim().endsWith('data: [DONE]'));
});

await test('resposta MISTURADA (yui_* + do app): o servidor executa só as yui_*, chama o modelo de novo, e o app recebe só as chamadas do APP', async () => {
  const modelo = modeloFalso((a, n) => (n === 1 ? comChamadas(chamada('Read', { path: 'a.md' }, 'app_1'), chamada('yui_lembretes_listar', {}, 'srv_1'))
    : comChamadas(chamada('Read', { path: 'a.md' }, 'app_2'))));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modelo, servidor: novoServidor() });
  const r = await chat({ messages: [U('veja meus lembretes e leia a.md')], tools: FERR });
  assert.equal(r.status, 200);
  assert.equal(r.json.choices[0].finish_reason, 'tool_calls');
  assert.deepEqual(r.json.choices[0].message.tool_calls.map((c) => c.function.name), ['Read']);
  assert.equal(modelo.chamadas.length, 2);
  const m2 = modelo.chamadas[1].messages;
  assert.equal(resultadosDeFerramenta(m2).length, 1, 'só o resultado da yui_*; a Read do app nunca foi executada pelo servidor');
  assert.ok(!m2.some((m) => m.tool_calls?.some((c) => c.function.name === 'Read')), 'a chamada do app não foi para o histórico do laço');
});

await test('continuação: os pares yui_* do turno voltam ANTES da cauda do app (melhor esforço), por aparelho + prompt_cache_key + fala; texto final fecha o turno', async () => {
  const modelo = modeloFalso((a, n) => {
    if (n === 1) return comChamadas(chamada('yui_agenda_ler', { periodo: 'semana' }));
    if (n === 2) return comChamadas(chamada('Write', {}, 'app_w'));
    return texto('Criei o agenda.md com os seus compromissos.');
  });
  const FERR_W = [...FERR, { type: 'function', function: { name: 'Write', parameters: { type: 'object', properties: {} } } }];
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modelo, servidor: novoServidor() });
  const fala = 'veja minha agenda e crie agenda.md';
  const r1 = await chat({ messages: [U(fala)], tools: FERR_W, prompt_cache_key: 'sessao-1' });
  assert.equal(r1.json.choices[0].finish_reason, 'tool_calls');
  assert.deepEqual(r1.json.choices[0].message.tool_calls.map((c) => c.function.name), ['Write']);
  const cont = [U(fala), { role: 'assistant', content: null, tool_calls: [chamada('Write', {}, 'app_w')] }, { role: 'tool', tool_call_id: 'app_w', content: 'arquivo criado' }];
  const r2 = await chat({ messages: cont, tools: FERR_W, prompt_cache_key: 'sessao-1' });
  assert.match(r2.json.choices[0].message.content, /agenda\.md/);
  const m3 = modelo.chamadas[2].messages;
  const i = m3.findIndex((m) => m.role === 'assistant' && m.tool_calls?.[0].function.name === 'yui_agenda_ler');
  const j = m3.findIndex((m) => m.role === 'assistant' && m.tool_calls?.[0].function.name === 'Write');
  assert.ok(i > 0 && j > i, 'o par yui_* vem antes da cauda do app');
  assert.match(m3[i + 1].content, /Reunião com o contador/);
  // depois do texto final o turno fecha: repetir a continuação não traz mais o par
  const r3 = await chat({ messages: cont, tools: FERR_W, prompt_cache_key: 'sessao-1' });
  assert.equal(r3.status, 200);
  // o par aparece UMA vez só: o do histórico guardado da conversa (a trilha do turno terminado), nunca de novo como par pendente do turno
  assert.equal(modelo.chamadas[3].messages.filter((m) => m.tool_calls?.[0]?.function.name === 'yui_agenda_ler').length, 1);
});

await test('continuação sem o cache (reinício) ou de OUTRO aparelho/sessão/fala: segue sem os pares, sem erro', async () => {
  const modelo = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modelo, servidor: novoServidor() });
  const cont = [U('x'), { role: 'assistant', content: null, tool_calls: [chamada('Read', {}, 'app_r')] }, { role: 'tool', tool_call_id: 'app_r', content: 'conteúdo' }];
  const r = await chat({ messages: cont, tools: FERR, prompt_cache_key: 'sessao-que-nao-existe' });
  assert.equal(r.status, 200);
  assert.ok(!modelo.chamadas[0].messages.some((m) => m.tool_calls?.[0]?.function.name?.startsWith('yui_')));
  const mem = S.criarMemoriaDoTurno({ ttlMs: 1000, maxBytes: 600, maxTurnos: 2, agora: () => relogio });
  let relogio = 0;
  const par = (n) => [{ role: 'assistant', content: null, tool_calls: [{ id: `c${n}`, type: 'function', function: { name: 'yui_x', arguments: '{}' } }] }, { role: 'tool', tool_call_id: `c${n}`, content: 'r'.repeat(200) }];
  mem.gravar('k', [...par(1), ...par(2), ...par(3)]);
  const lido = mem.ler('k');
  assert.ok(lido.length > 0 && lido.length < 6, 'corta os lotes mais antigos, nunca um tool solto no começo');
  assert.equal(lido[0].role, 'assistant');
  relogio = 5000; assert.deepEqual(mem.ler('k'), [], 'TTL vencido');
  relogio = 0; mem.gravar('a', par(1)); mem.gravar('b', par(2)); mem.gravar('c', par(3));
  assert.equal(mem.tamanho(), 2); assert.deepEqual(mem.ler('a'), []);
  assert.notEqual(S.chaveDoTurno({ aparelho: 'a', sessao: 's', fala: 'f' }), S.chaveDoTurno({ aparelho: 'b', sessao: 's', fala: 'f' }));
  assert.notEqual(S.chaveDoTurno({ aparelho: 'a', sessao: 's', fala: 'f' }), S.chaveDoTurno({ aparelho: 'a', sessao: 's', fala: 'g' }));
});

await test('lembretes: criar, listar, adiar e apagar pelo modelo (o mesmo armazenamento e a mesma leitura de datas das telas)', async () => {
  const sv = novoServidor();
  const of = new Set(sv.nomes());
  const x = (nome, argumentos) => sv.executar({ ctx: CTX, nome, argumentos, oferecidas: of });
  const criado = await x('yui_lembretes_criar', { texto: 'ligar para o contador', quando: 'amanhã às 9h' });
  assert.equal(criado.decisao, 'allow'); assert.equal(criado.executou, true); assert.match(criado.conteudo, /Lembrete criado: #\d+ ligar para o contador/);
  const id = Number(/#(\d+)/.exec(criado.conteudo)[1]);
  assert.equal(lembretes.list().filter((r) => r.text === 'ligar para o contador' && !r.userId).length, 1);
  assert.match((await x('yui_lembretes_listar', {})).conteudo, /ligar para o contador/);
  assert.match((await x('yui_lembretes_adiar', { id, minutos: 60 })).conteudo, /adiado/); assert.equal(lembretes.get(id).repeat, null);
  await x('yui_lembretes_adiar', { id, quando: 'toda terça e quinta às 19h' }); assert.deepEqual(lembretes.get(id).repeat, { kind: 'weekly', weekday: 2, dias: [2, 4], hour: 19, minute: 0 });
  await x('yui_lembretes_adiar', { id, quando: 'toda semana às 20h' }); assert.deepEqual(lembretes.get(id).repeat, { kind: 'weekly', weekday: 2, dias: [2, 4], hour: 20, minute: 0 }); // sem dizer o dia, ficam os dele
  await x('yui_lembretes_adiar', { id, quando: 'a cada 15 dias às 20h' }); assert.deepEqual([lembretes.get(id).repeat.every, lembretes.get(id).repeat.dias], [2, [2, 4]]); // vira "a cada 2 semanas", nos dias dele
  assert.match((await x('yui_lembretes_apagar', { id })).conteudo, /apagado/);
  assert.equal((await x('yui_lembretes_apagar', { id })).decisao, 'erro');
  const ruim = await x('yui_lembretes_criar', { texto: 'x', quando: 'quando der' });
  assert.equal(ruim.decisao, 'erro'); assert.equal(ruim.executou, false);
  const semArg = await x('yui_lembretes_criar', { texto: 'só texto' });
  assert.equal(semArg.decisao, 'argumentos'); assert.match(semArg.conteudo, /Falta o argumento "quando"/);
  assert.equal((await x('yui_lembretes_criar', '{quebrado')).decisao, 'argumentos');
  // lembrete de OUTRA pessoa nunca aparece nem se apaga
  const alheio = lembretes.add({ text: 'de outra pessoa', at: new Date(AGORA.getTime() + 3_600_000), userId: '222222222222222222' });
  assert.ok(!(await x('yui_lembretes_listar', {})).conteudo.includes('de outra pessoa'));
  assert.equal((await x('yui_lembretes_apagar', { id: alheio.id })).decisao, 'erro');
});

await test('memória e pesquisa: a memória pessoal do dono (só lê) e a pesquisa do plano; o resultado é cortado em 64 KB com o marcador', async () => {
  const sv = novoServidor({ plano: { pesquisaGrande: true } });
  const of = new Set(sv.nomes());
  const m = await sv.executar({ ctx: CTX, nome: 'yui_memoria_buscar', argumentos: { busca: 'café' }, oferecidas: of });
  assert.match(m.conteudo, /\[note\] gosta de café/);
  const p = await sv.executar({ ctx: CTX, nome: 'yui_pesquisa_web', argumentos: { consulta: 'preço do PS5' }, oferecidas: of });
  assert.equal(p.decisao, 'allow'); assert.ok(Buffer.byteLength(p.conteudo) <= 64 * 1024 + 16); assert.ok(p.conteudo.endsWith('[cortado]'));
  const naoDono = await sv.executar({ ctx: { ...CTX, role: 'MEMBER', memoryScope: 'public' }, nome: 'yui_lembretes_listar', argumentos: {}, oferecidas: of });
  assert.equal(naoDono.decisao, 'deny'); assert.equal(naoDono.executou, false);
  const bds = await sv.executar({ ctx: CTX, nome: 'yui_bds_status', argumentos: {}, oferecidas: of });
  assert.match(bds.conteudo, /no ar/);
});

await test('confirm: escrever no Google abre a MESMA aprovação do Desktop (DM "sim CÓDIGO"), não executa antes, e só roda UMA vez depois do sim, na repetição da MESMA chamada', async () => {
  execGoogle.length = 0;
  const modelo = modeloFalso((a, n) => {
    const args = { titulo: 'Reunião com o Rafa', inicio: '2026-12-02 15:00', duracao_min: 45 };
    if (n === 1) return comChamadas(chamada('yui_google_agenda_criar', args));
    if (n === 2) return texto('Pedi a sua aprovação na DM.');
    if (n === 3) return comChamadas(chamada('yui_google_agenda_criar', args));
    if (n === 4) return texto('Pronto, criei.');
    if (n === 5) return comChamadas(chamada('yui_google_agenda_criar', args));
    return texto('fim');
  });
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modelo, servidor: novoServidor() });
  const r1 = await chat({ messages: [U('põe uma reunião com o Rafa na agenda dia 2 às 15h')], tools: FERR });
  assert.equal(r1.json.choices[0].message.content, 'Pedi a sua aprovação na DM.');
  assert.equal(execGoogle.length, 0, 'nada executado antes da aprovação');
  assert.match(resultadosDeFerramenta(modelo.chamadas[1].messages)[0], /Aguardando a aprovação do dono.*sim Q[0-9]{3}/s);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(avisos.length, 1);
  assert.match(avisos[0], /Desktop quer CRIAR NA AGENDA DO GOOGLE o evento "Reunião com o Rafa" em .*sim Q[0-9]{3}/);
  assert.ok(!avisos[0].includes('yui_google'), 'o aviso é texto para o dono, sem nome interno');
  assert.equal(aprov.pendentes().length, 1);
  assert.equal(aprov.pendentes()[0].toolId, 'yui.google.agenda.criar');
  // repete ANTES do sim: ainda aguardando (não abre outro pedido nem executa)
  const r2 = await chat({ messages: [U('aprovei')], tools: FERR });
  assert.match(resultadosDeFerramenta(modelo.chamadas[3].messages)[0], /Ainda aguardando o dono aprovar na DM \(código Q[0-9]{3}\)/);
  assert.equal(execGoogle.length, 0); assert.equal(avisos.length, 1);
  void r2;
  // o dono responde na DM, o pedido do Desktop é consumido uma vez
  const dm = aprov.responder({ texto: `sim ${codigoDoUltimoAviso()}`, canal: 'discord_dm', ehDono: true });
  assert.equal(dm.decisao, 'aprovada');
  const modelo2 = modeloFalso((a, n) => (n === 1 ? comChamadas(chamada('yui_google_agenda_criar', { titulo: 'Reunião com o Rafa', inicio: '2026-12-02 15:00', duracao_min: 45 })) : texto('Pronto, criei.')));
  cfg.deps.modeloAgente = modelo2;
  const r3 = await chat({ messages: [U('pode criar')], tools: FERR });
  assert.equal(r3.json.choices[0].message.content, 'Pronto, criei.');
  assert.equal(execGoogle.length, 1);
  assert.equal(execGoogle[0].id, 'google.agenda.criar');
  assert.equal(execGoogle[0].params.titulo, 'Reunião com o Rafa'); assert.equal(execGoogle[0].params.duracaoMin, 45);
  assert.equal(execGoogle[0].params.inicio, '2026-12-02T19:00:00.000Z', '15:00 em Cuiabá (UTC-4)');
  assert.match(resultadosDeFerramenta(modelo2.chamadas[1].messages)[0], /Feito no Google: https:\/\/calendar\.google\.com\/evento\/ev1/);
  // uso único: a mesma chamada de novo pede NOVA aprovação (e não executa)
  const modelo3 = modeloFalso((a, n) => (n === 1 ? comChamadas(chamada('yui_google_agenda_criar', { titulo: 'Reunião com o Rafa', inicio: '2026-12-02 15:00', duracao_min: 45 })) : texto('de novo')));
  cfg.deps.modeloAgente = modelo3;
  await chat({ messages: [U('de novo')], tools: FERR });
  assert.equal(execGoogle.length, 1, 'aprovação de uso único');
  assert.match(resultadosDeFerramenta(modelo3.chamadas[1].messages)[0], /Aguardando a aprovação do dono/);
});

await test('criar na agenda já com a cor: a cor vai no pedido; a que o Google não tem volta ao modelo, e a padrão é não dizer cor', async () => {
  execGoogle.length = 0; const sv = novoServidor(); const of = new Set(sv.nomes());
  const cria = (cor) => sv.executar({ ctx: CTX, nome: 'yui_google_agenda_criar', argumentos: { titulo: `Ensaio ${cor}`, inicio: '2026-12-05 19:00', cor }, oferecidas: of, sessao: 's' });
  const ruim = await cria('marrom'); assert.notEqual(ruim.decisao, 'confirm'); assert.match(ruim.conteudo, /não tem a cor pedida/);
  for (const [cor, id] of [['verde', '10'], ['padrão', undefined]]) {
    const r = await cria(cor); assert.equal(r.decisao, 'confirm', r.conteudo); assert.equal(avisos.at(-1).includes('cor'), id !== undefined, avisos.at(-1));
    assert.equal(aprov.responder({ texto: `sim ${codigoDoUltimoAviso()}`, canal: 'discord_dm', ehDono: true }).decisao, 'aprovada');
    await cria(cor); assert.equal(execGoogle.at(-1)?.params?.cor, id, JSON.stringify(execGoogle.at(-1)));
  }
  execGoogle.length = 0;
});
await test('confirm: o dono NEGA ("não CÓDIGO") = o resultado diz que foi negado e nada executa; mudar um campo da chamada = pedido novo (a aprovação é vinculada)', async () => {
  execGoogle.length = 0;
  const sv = novoServidor();
  const of = new Set(sv.nomes());
  const base = { titulo: 'Dentista', inicio: '2026-12-04 10:00' };
  const a = await sv.executar({ ctx: CTX, nome: 'yui_google_agenda_criar', argumentos: base, oferecidas: of, sessao: 's' });
  assert.equal(a.decisao, 'confirm');
  assert.equal(aprov.responder({ texto: `não ${codigoDoUltimoAviso()}`, canal: 'discord_dm', ehDono: true }).decisao, 'negada');
  const b = await sv.executar({ ctx: CTX, nome: 'yui_google_agenda_criar', argumentos: base, oferecidas: of });
  assert.equal(b.decisao, 'deny'); assert.match(b.conteudo, /NEGOU/);
  // aprovada para UMA chamada, mas repetida com outro horário: não vale
  const c = await sv.executar({ ctx: CTX, nome: 'yui_google_agenda_criar', argumentos: { ...base, inicio: '2026-12-04 11:00' }, oferecidas: of });
  assert.equal(c.decisao, 'confirm');
  assert.equal(aprov.responder({ texto: `sim ${codigoDoUltimoAviso()}`, canal: 'discord_dm', ehDono: true }).decisao, 'aprovada');
  const d = await sv.executar({ ctx: CTX, nome: 'yui_google_agenda_criar', argumentos: { ...base, inicio: '2026-12-04 12:00' }, oferecidas: of });
  assert.equal(d.decisao, 'confirm', 'outra chamada = outro pedido');
  assert.equal(execGoogle.length, 0);
  // data no passado e formato errado não abrem pedido
  assert.equal((await sv.executar({ ctx: CTX, nome: 'yui_google_agenda_criar', argumentos: { titulo: 'x', inicio: '2020-01-01 10:00' }, oferecidas: of })).decisao, 'erro');
  assert.equal((await sv.executar({ ctx: CTX, nome: 'yui_google_agenda_criar', argumentos: { titulo: 'x', inicio: 'amanhã' }, oferecidas: of })).decisao, 'erro');
  // tarefas: concluir resolve o título e pede aprovação com o título real
  const t = await sv.executar({ ctx: CTX, nome: 'yui_google_tarefas_concluir', argumentos: { titulo: 'boleto' }, oferecidas: of });
  assert.equal(t.decisao, 'confirm');
});

await test('deny e crítico pela política: viram resultado de ferramenta explicando (nunca executam); allow vale quando o motor libera', async () => {
  const engineDeny = { gate: () => ({ decision: 'DENY', enforced: true, verdict: { reason: 'a matriz nega esta ação para este papel/origem' } }) };
  const sv = novoServidor({ deps: { engine: engineDeny } });
  const of = new Set(sv.nomes());
  const r = await sv.executar({ ctx: CTX, nome: 'yui_lembretes_criar', argumentos: { texto: 'x', quando: 'amanhã às 9h' }, oferecidas: of });
  assert.equal(r.decisao, 'deny'); assert.match(r.conteudo, /Negado pela política da Yui: a matriz nega/); assert.equal(r.executou, false);
  const crit = novoServidor({ deps: { engine: { gate: () => ({ decision: 'CRITICAL', verdict: {} }) } } });
  const c = await crit.executar({ ctx: CTX, nome: 'yui_lembretes_listar', argumentos: {}, oferecidas: new Set(crit.nomes()) });
  assert.equal(c.decisao, 'deny'); assert.match(c.conteudo, /ação crítica: só pode ser aprovada no computador da Yui/);
  // o motor real em modo enforce e somente leitura nega o que ele nega; sem enforce, vale o legado (a política da DM)
  const enforce = novoServidor({ deps: { engine: createPolicyEngine({ env: { YUI_POLICY_MODE: 'enforce', POLICY_PLAN_AUTONOMY: 'DENY' }, auditFn: () => {} }) } });
  const ag = await enforce.executar({ ctx: CTX, nome: 'yui_agenda_ler', argumentos: { periodo: 'hoje' }, oferecidas: new Set(enforce.nomes()) });
  assert.equal(ag.decisao, 'deny');
  const ok = await novoServidor({ deps: { engine: createPolicyEngine({ env: { YUI_POLICY_MODE: 'enforce' }, auditFn: () => {} }) } }).executar({ ctx: CTX, nome: 'yui_agenda_ler', argumentos: { periodo: 'hoje' }, oferecidas: new Set(['yui_agenda_ler']) });
  assert.equal(ok.decisao, 'allow');
});

await test('chamada yui_* de ferramenta NÃO oferecida (ou inexistente): resultado de erro, nunca execução; o laço segue e o app só vê o texto', async () => {
  execGoogle.length = 0;
  const semGoogle = novoServidor({}, { ...process.env });
  const modelo = modeloFalso((a, n) => (n === 1 ? comChamadas(chamada('yui_google_agenda_criar', { titulo: 'x', inicio: '2030-01-01 10:00' }, 'a'), chamada('yui_apagar_tudo', {}, 'b'), chamada('yui_commands_run', { name: 'x' }, 'c'))
    : texto('Não consegui.')));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modelo, servidor: semGoogle });
  const r = await chat({ messages: [U('faz isso')], tools: FERR });
  assert.equal(r.json.choices[0].message.content, 'Não consegui.');
  const res = resultadosDeFerramenta(modelo.chamadas[1].messages);
  assert.equal(res.length, 3);
  for (const x of res) assert.match(x, /não está disponível nesta conversa\. Nada foi executado/);
  assert.equal(execGoogle.length, 0);
  assert.equal(avisos.length, 0);
});

await test('colisão de nomes: se o app oferece um nome yui_*, o do app vence (a do servidor sai e a chamada vai ao APP)', async () => {
  const sv = novoServidor();
  const colide = { type: 'function', function: { name: 'yui_agenda_ler', parameters: { type: 'object', properties: {} } } };
  assert.ok(!nomesDe(sv.listar(CTX, new Set(['yui_agenda_ler']))).includes('yui_agenda_ler'));
  chamadasDoPlano.length = 0;
  const modelo = modeloFalso(() => comChamadas(chamada('yui_agenda_ler', {}, 'app_y')));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modelo, servidor: sv });
  const r = await chat({ messages: [U('x')], tools: [...FERR, colide] });
  assert.equal(r.json.choices[0].finish_reason, 'tool_calls');
  assert.equal(r.json.choices[0].message.tool_calls[0].function.name, 'yui_agenda_ler');
  assert.equal(modelo.chamadas.length, 1, 'o servidor não executou');
  assert.equal(nomesDe(modelo.chamadas[0].tools).filter((n) => n === 'yui_agenda_ler').length, 1);
  assert.deepEqual(chamadasDoPlano, []);
});

await test('até 20 voltas por requisição: depois delas, uma última chamada SÓ com as ferramentas do app', async () => {
  const modelo = modeloFalso((a, n) => (yuiDe(a.tools).length ? comChamadas(chamada('yui_lembretes_listar', {})) : texto('Parei de consultar e respondo com o que tenho.')));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modelo, servidor: novoServidor() });
  const r = await chat({ messages: [U('lembretes?')], tools: FERR });
  assert.equal(r.json.choices[0].message.content, 'Parei de consultar e respondo com o que tenho.');
  assert.equal(modelo.chamadas.length, 21);
  assert.equal(yuiDe(modelo.chamadas[20].tools).length, 0);
  assert.equal(S.MAX_VOLTAS_DO_SERVIDOR, 20);
  assert.match(modelo.chamadas[20].messages.at(-1).content, /Você já usou 20 ferramentas da Yui neste pedido/);
  // mais de 8 chamadas yui_* numa volta: as extras voltam como erro
  const muitas = modeloFalso((a, n) => (n === 1 ? comChamadas(...Array.from({ length: 10 }, (_, i) => chamada('yui_lembretes_listar', {}, `m${i}`))) : texto('ok')));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: muitas, servidor: novoServidor() });
  await chat({ messages: [U('muitas')], tools: FERR });
  const res = resultadosDeFerramenta(muitas.chamadas[1].messages);
  assert.equal(res.length, 10); assert.equal(res.filter((x) => /no máximo 8 chamadas/.test(x)).length, 2);
});

await test('origem "programa", modo sem tools e tool_choice "none": SEM as ferramentas do servidor (nem listadas, nem executadas)', async () => {
  let listou = 0;
  const espiao = { ...novoServidor(), listar: () => { listou += 1; return []; }, executar: async () => { throw new Error('não devia executar'); } };
  const ia = { chatTurn: async () => ({ text: 'Oi, dono.' }) };
  const modelo = modeloFalso(() => texto('ok'));
  usar({ ai: ia, modeloAgente: modelo, servidor: espiao });
  const sem = await chat({ messages: [U('oi')] });
  assert.equal(sem.json.choices[0].message.content, 'Oi, dono.');
  const prog = await chat({ messages: [U('oi')], tools: FERR }, { 'X-Yui-Origem': 'programa', 'X-Yui-Programa': 'meu-script' });
  assert.equal(prog.json.choices[0].message.content, 'Oi, dono.');
  assert.equal(modelo.chamadas.length, 0); assert.equal(listou, 0);
  const real = novoServidor();
  const m2 = modeloFalso(() => texto('sem ferramentas'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m2, servidor: real });
  const none = await chat({ messages: [U('oi')], tools: FERR, tool_choice: 'none' });
  assert.equal(none.status, 200);
  assert.equal(yuiDe(m2.chamadas[0].tools).length, 0);
  assert.match(m2.chamadas[0].messages[0].content, /NÃO existem nesta tela/, 'sem yui_* no pedido, a regra antiga fica');
});

await test('padrão: sem `servidor` injetado as yui_* ficam LIGADAS; YUI_DESKTOP_FERRAMENTAS_SERVIDOR=off e servidor:null as desligam', async () => {
  const modelo = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modelo, servidor: undefined, lembretes: { store: lembretes }, aprovacoes: aprov });
  await chat({ messages: [U('oi')], tools: FERR });
  assert.ok(yuiDe(modelo.chamadas[0].tools).includes('yui_lembretes_criar'));
  for (const k of ['commands_run', 'commands_list', 'projects_open', 'apps_open', 'files_search', 'system_info']) assert.ok(!yuiDe(modelo.chamadas[0].tools).includes(`yui_${k}`));
  const m2 = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m2, servidor: undefined, env: { ...process.env, YUI_DESKTOP_FERRAMENTAS_SERVIDOR: 'off' } });
  await chat({ messages: [U('oi')], tools: FERR });
  assert.deepEqual(nomesDe(m2.chamadas[0].tools), ['Read', 'Bash']);
  const m3 = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m3, servidor: null });
  await chat({ messages: [U('oi')], tools: FERR });
  assert.deepEqual(nomesDe(m3.chamadas[0].tools), ['Read', 'Bash']);
});

await test('auditoria desktop.chat: nomes yui_* executados e as decisões; NUNCA argumentos nem conteúdo (nem resultado de ferramenta)', async () => {
  const SEGREDO = 'SEGREDO-ARG-4471'; const NO_RESULTADO = 'Dentista';
  const antes = linhasDaAuditoria().length;
  const modelo = modeloFalso((a, n) => (n === 1 ? comChamadas(chamada('yui_lembretes_criar', { texto: SEGREDO, quando: 'amanhã às 10h' }), chamada('yui_agenda_ler', { periodo: 'semana' })) : texto('Feito.')));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modelo, servidor: novoServidor() });
  await chat({ messages: [U('cria o lembrete e vê a agenda')], tools: FERR });
  const novas = linhasDaAuditoria().slice(antes);
  const chatLinha = novas.find((l) => l.event === 'desktop.chat' && l.resultado === 'ok' && l.yui);
  assert.ok(chatLinha, JSON.stringify(novas.map((l) => l.event)));
  assert.deepEqual(chatLinha.yui, ['yui_lembretes_criar', 'yui_agenda_ler']);
  assert.deepEqual(chatLinha.yuiDecisoes, ['allow', 'allow']);
  assert.equal(chatLinha.yuiVoltas, 1); assert.equal(chatLinha.modo, 'agente');
  const porFerramenta = novas.filter((l) => l.event === 'desktop.ferramenta_servidor');
  assert.deepEqual(porFerramenta.map((l) => [l.ferramenta, l.decisao, l.executou]), [['yui_lembretes_criar', 'allow', true], ['yui_agenda_ler', 'allow', true]]);
  const bruto = JSON.stringify(novas);
  assert.ok(!bruto.includes(SEGREDO), 'argumento nunca na auditoria'); assert.ok(!bruto.includes(NO_RESULTADO), 'resultado nunca na auditoria');
  assert.ok(!bruto.includes('cria o lembrete e vê a agenda'), 'a fala nunca na auditoria');
});

await test('segurança: nenhum código das yui_* age sobre o computador, importa o Discord ou o autorizador de arquivos; no Discord, só a DM do dono (YUI_LACO_DM), com a lista fechada de nomes', async () => {
  const fonte = fs.readFileSync(path.join(raiz, 'src/core/desktop/ferramentasServidor.js'), 'utf8');
  const imports = [...fonte.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
  for (const i of imports) assert.doesNotMatch(i, /discord|handlers\/|child_process|dev\/terminal|agent\/tools|desktopAutorizar/, i);
  assert.doesNotMatch(fonte, /spawn[(]|execSync|child_process/);
  const rotas = fs.readFileSync(path.join(raiz, 'src/core/desktop/rotas.js'), 'utf8');
  assert.match(rotas, /servidor: deps\.servidor !== undefined/);
  // o código do Discord nunca importa o servidor das ferramentas do Desktop; no cérebro, só o laço da DM do dono (Fase 1, 10/12)
  const varrer = (dir, achados = []) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules') varrer(p, achados); } else if (/\.(js|mjs|ts)$/.test(e.name) && /ferramentasServidor\.js'/.test(fs.readFileSync(p, 'utf8'))) achados.push(path.relative(raiz, p).replace(/\\/g, '/'));
  } return achados; };
  // o ciclo do laboratório (src/core/laboratorio/ciclo.js, L3) é o único outro: importa por import() dinâmico, oferece SÓ as yui_lab_* (filtradas por nome) e roda no servidor, nunca no chat do Discord
  assert.deepEqual(varrer(path.join(raiz, 'src')).sort(), ['src/cerebro/lacoDaDm.js', 'src/core/desktop/rotas.js', 'src/core/laboratorio/ciclo.js']);
  // o laço da DM (src/cerebro/lacoDaDm.js): desligado por padrão, por import() dinâmico, oferece SÓ os nomes da lista fechada (nunca laboratório, imagem, pesquisa nem nada do computador)
  const dm = await import('../src/cerebro/lacoDaDm.js');
  const fonteDm = fs.readFileSync(path.join(raiz, 'src/cerebro/lacoDaDm.js'), 'utf8');
  assert.equal(dm.lacoDaDmLigado({}), false);
  for (const n of dm.FERRAMENTAS_DA_DM) assert.match(n, /^yui_(?:agenda|tarefas|listas|memoria|bds|lembretes|google_agenda|google_tarefas)_[a-z]+$/, n);
  assert.match(fonteDm, /filter\(\(t\) => permitidas\.has\(t\.function\.name\)\)/);
  assert.match(fonteDm, /toolsApp: \[\]/, 'nenhuma ferramenta do app (arquivos e comandos do computador)');
  for (const m of fonteDm.matchAll(/(?:from|import\() ?'([^']+)'/g)) assert.doesNotMatch(m[1], /handlers\/|src\/discord|child_process|dev\/terminal|agent\/tools|desktopAutorizar/, m[1]);
  const ciclo = fs.readFileSync(path.join(raiz, 'src/core/laboratorio/ciclo.js'), 'utf8');
  assert.match(ciclo, /filter\(\(t\) => permitida\(t\.function\.name\)\)/);
  assert.match(ciclo, /String\(nome\)\.startsWith\('yui_lab_'\)/, 'o ciclo normal só oferece yui_lab_*; o modo somenteAnalise restringe ainda mais');
});

await test('argumentos: tipos, enum, tamanho e extras (chaves a mais são ignoradas; tipo errado e obrigatório ausente viram erro curto para o modelo)', async () => {
  const props = { n: { type: 'integer', minimum: 1, maximum: 10 }, t: { type: 'string', maxLength: 5, enum: ['aa', 'bb'] }, s: { type: 'string', maxLength: 4 } };
  assert.deepEqual(S.lerArgumentos(props, ['t'], '{"t":"AA","n":"3","extra":1}'), { t: 'aa', n: 3 });
  assert.throws(() => S.lerArgumentos(props, ['t'], {}), /Falta o argumento "t"/);
  assert.throws(() => S.lerArgumentos(props, [], { n: 11 }), /grande demais/);
  assert.throws(() => S.lerArgumentos(props, [], { n: 1.5 }), /inteiro/);
  assert.throws(() => S.lerArgumentos(props, [], { s: 5 }), /texto/);
  assert.throws(() => S.lerArgumentos(props, [], { s: 'longo demais' }), /longo demais/);
  assert.throws(() => S.lerArgumentos(props, [], { t: 'cc' }), /precisa ser um de/);
  assert.throws(() => S.lerArgumentos(props, [], '[1]'), /objeto/);
  assert.deepEqual(S.lerArgumentos({}, [], undefined), {});
});

await test('pedido de ferramenta com JSON inválido: a 2ª tentativa leva o MOTIVO (dividir o arquivo grande), e não o mesmo pedido de novo', async () => {
  const { normalizarMensagemDoModelo } = await import('../src/core/desktop/agente.js');
  const recebidas = [];
  let n = 0;
  const chamar = async (msgs) => {
    recebidas.push(msgs);
    n += 1;
    if (n === 1) return { message: { content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'Write', arguments: '{"path":"a.js","content":"corta' } }] }, usage: null };
    return { message: { content: '', tool_calls: [{ id: 'c2', type: 'function', function: { name: 'Write', arguments: '{"path":"a.js","content":"parte 1"}' } }] }, usage: null };
  };
  const toolsApp = [{ type: 'function', function: { name: 'Write', parameters: { type: 'object' } } }];
  const r = await S.executarLaco({ chamar, normalizar: normalizarMensagemDoModelo, mensagens: [{ role: 'system', content: 's' }, { role: 'user', content: 'cria o arquivo' }], toolsApp, nomesApp: new Set(['Write']), toolsServidor: [], executar: async () => ({}) });
  assert.equal(r.norm.tipo, 'tool_calls');
  assert.equal(recebidas.length, 2);
  assert.equal(recebidas[0].length, 2, 'a 1ª chamada não leva aviso');
  assert.deepEqual(recebidas[1].at(-1), { role: 'user', content: S.AVISO_DE_FERRAMENTA_INVALIDA });
  assert.match(S.AVISO_DE_FERRAMENTA_INVALIDA, /partes menores/);
});

const toolsW = [{ type: 'function', function: { name: 'Write', parameters: { type: 'object' } } }, { type: 'function', function: { name: 'Read', parameters: { type: 'object' } } }];
const msgsW = [{ role: 'system', content: 's' }, { role: 'user', content: 'pode fazer a Fase 1' }];
const cortado = (modelo) => ({ message: { content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'Write', arguments: '{"path":"a.js","content":"SEGREDO-DO-ARQUIVO corta' } }] }, usage: null, modelo });
const certo = (modelo) => ({ message: { content: '', tool_calls: [{ id: 'c2', type: 'function', function: { name: 'Write', arguments: '{"path":"a.js","content":"parte 1"}' } }] }, usage: null, modelo });

await test('JSON inválido com dois modelos: a 2ª chamada evita o 1º (opcao.evitar), leva o aviso e recupera; o diagnóstico traz o nome e nunca os argumentos', async () => {
  const { normalizarMensagemDoModelo } = await import('../src/core/desktop/agente.js');
  const chamadas = [];
  const chamar = async (msgs, ferr, opcoes) => { chamadas.push({ msgs, opcoes }); return chamadas.length === 1 ? cortado('freellmapi/auto') : certo('groq/gpt-oss'); };
  const r = await S.executarLaco({ chamar, normalizar: normalizarMensagemDoModelo, mensagens: msgsW, toolsApp: toolsW, nomesApp: new Set(['Write', 'Read']), toolsServidor: [], executar: async () => ({}) });
  assert.equal(r.norm.tipo, 'tool_calls');
  assert.equal(chamadas[0].opcoes, undefined);
  assert.deepEqual(chamadas[1].opcoes, { evitar: 'freellmapi/auto' });
  assert.deepEqual(chamadas[1].msgs.at(-1), { role: 'user', content: S.AVISO_DE_FERRAMENTA_INVALIDA });
  assert.deepEqual(r.diagnostico, { falha: 'json-invalido', nomes: ['Write'], modelo: 'freellmapi/auto', recuperouCom: 'groq/gpt-oss' });
  assert.ok(!JSON.stringify(r.diagnostico).includes('SEGREDO-DO-ARQUIVO'));
});

await test('JSON inválido com um modelo só (ou todos evitados): repete no mesmo, sem erro', async () => {
  const A = await import('../src/core/desktop/agente.js');
  const pedidos = [];
  const gateway = { hasTargets: () => true, chat: async (req) => { pedidos.push(req.model); return { choices: [{ message: { content: 'ok' } }], x_gateway: { provider: 'p' } }; } };
  const env = { YUI_DESKTOP_AGENTE_MODELO: 'freellmapi/auto' };
  const args = { messages: msgsW, tools: toolsW, ctx: { memoryScope: 'personal' }, env, gateway };
  const r1 = await A.chamarModeloComFerramentas({ ...args, evitar: 'freellmapi/auto' });
  assert.equal(r1.modelo, 'freellmapi/auto');
  const dois = { ...args, env: { YUI_DESKTOP_AGENTE_MODELO: 'm1,m2' } };
  assert.equal((await A.chamarModeloComFerramentas(dois)).modelo, 'm1');
  assert.equal((await A.chamarModeloComFerramentas({ ...dois, evitar: 'm1' })).modelo, 'm2');
  assert.equal((await A.chamarModeloComFerramentas({ ...dois, evitar: 'm2' })).modelo, 'm1');
  // o evitado fica como último recurso: se o outro falha, volta a ele
  const gw2 = { hasTargets: () => true, chat: async (req) => { if (req.model === 'm2') throw new Error('caiu'); return { choices: [{ message: { content: 'ok' } }] }; } };
  assert.equal((await A.chamarModeloComFerramentas({ ...dois, gateway: gw2, evitar: 'm1' })).modelo, 'm1');
  assert.deepEqual(pedidos, ['freellmapi/auto', 'm1', 'm2', 'm1']);
  // pelo laço: o mesmo modelo responde de novo sem erro
  let n = 0;
  const chamar = async () => { n += 1; return n === 1 ? cortado('so') : certo('so'); };
  const r = await S.executarLaco({ chamar, normalizar: A.normalizarMensagemDoModelo, mensagens: msgsW, toolsApp: toolsW, nomesApp: new Set(['Write', 'Read']), toolsServidor: [], executar: async () => ({}) });
  assert.equal(r.norm.tipo, 'tool_calls'); assert.equal(r.diagnostico.recuperouCom, 'so');
});

await test('ferramenta inexistente (nenhuma): tenta de novo UMA vez, com outro modelo e o aviso que lista as ferramentas oferecidas e a ToolSearch; recupera', async () => {
  const { normalizarMensagemDoModelo } = await import('../src/core/desktop/agente.js');
  const inventada = { message: { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'Task<x>!', arguments: '{"prompt":"SEGREDO-DO-ARQUIVO"}' } }, { id: 'c2', type: 'function', function: { name: 'x'.repeat(100), arguments: '{}' } }] }, usage: null, modelo: 'freellmapi/auto' };
  const chamadas = [];
  const chamar = async (msgs, ferr, opcoes) => { chamadas.push({ msgs, opcoes }); return chamadas.length === 1 ? inventada : certo('groq/gpt-oss'); };
  const r = await S.executarLaco({ chamar, normalizar: normalizarMensagemDoModelo, mensagens: msgsW, toolsApp: toolsW, nomesApp: new Set(['Write', 'Read']), toolsServidor: [], executar: async () => ({}) });
  assert.equal(r.norm.tipo, 'tool_calls');
  assert.equal(chamadas.length, 2);
  assert.deepEqual(chamadas[1].opcoes, { evitar: 'freellmapi/auto' });
  const aviso = chamadas[1].msgs.at(-1).content;
  assert.match(aviso, /não existem nesta conversa/); assert.match(aviso, /Write, Read/); assert.match(aviso, /ToolSearch/); assert.match(aviso, /Task/);
  assert.ok(!aviso.includes('SEGREDO-DO-ARQUIVO') && !aviso.includes('<') && !aviso.includes('!'));
  assert.ok(!aviso.includes('x'.repeat(61)), 'nome inventado cortado em 60');
  assert.equal(r.diagnostico.falha, 'ferramenta-inexistente'); assert.equal(r.diagnostico.recuperouCom, 'groq/gpt-oss');
  assert.deepEqual(r.diagnostico.nomes, ['Taskx', 'x'.repeat(60)]);
  // a lista oferecida vai até 40 nomes
  const muitas = Array.from({ length: 55 }, (_, i) => `f${i}`);
  const txt = S.AVISO_DE_FERRAMENTA_INEXISTENTE({ inventados: ['zzz'], oferecidas: muitas });
  assert.match(txt, /f39/); assert.ok(!txt.includes('f40,') && !/f40\b/.test(txt)); assert.match(txt, /e mais 15/);
  // nenhuma de novo: devolve nenhuma (sem 3ª tentativa)
  let k = 0;
  const r2 = await S.executarLaco({ chamar: async () => { k += 1; return inventada; }, normalizar: normalizarMensagemDoModelo, mensagens: msgsW, toolsApp: toolsW, nomesApp: new Set(['Write', 'Read']), toolsServidor: [], executar: async () => ({}) });
  assert.equal(k, 2); assert.equal(r2.norm.tipo, 'nenhuma'); assert.equal(r2.diagnostico.recuperouCom, null);
});


const respTexto = (c, usage = null) => ({ message: { role: 'assistant', content: c }, usage, modelo: 'm1' });
const respCall = (texto, usage = null) => ({ message: { role: 'assistant', content: texto, tool_calls: [{ id: 'c7', type: 'function', function: { name: 'Write', arguments: '{"path":"a.js","content":"x"}' } }] }, usage, modelo: 'm1' });

await test('cutucada: texto anunciado, 2ª chamada com aviso e ferramenta; vai ao app com o texto juntado, mesmo modelo (sem evitar) e o uso da última chamada (não a soma)', async () => {
  const { normalizarMensagemDoModelo } = await import('../src/core/desktop/agente.js');
  const chamadas = [];
  const chamar = async (msgs, ferr, opcoes) => { chamadas.push({ msgs, opcoes }); return chamadas.length === 1 ? respTexto('Agora vou atualizar o preload.js.', { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 }) : respCall('', { prompt_tokens: 20, completion_tokens: 3, total_tokens: 23 }); };
  const r = await S.executarLaco({ chamar, normalizar: normalizarMensagemDoModelo, mensagens: msgsW, toolsApp: toolsW, nomesApp: new Set(['Write', 'Read']), toolsServidor: [], executar: async () => ({}) });
  assert.equal(chamadas.length, 2);
  assert.equal(chamadas[1].opcoes, undefined, 'sem evitar');
  assert.deepEqual(chamadas[1].msgs.slice(-2), [{ role: 'assistant', content: 'Agora vou atualizar o preload.js.' }, { role: 'user', content: S.AVISO_DE_ACAO_ANUNCIADA }]);
  assert.match(S.AVISO_DE_ACAO_ANUNCIADA, /ENCERRA a sua vez/);
  assert.equal(r.norm.tipo, 'tool_calls'); assert.equal(r.norm.texto, 'Agora vou atualizar o preload.js.');
  assert.equal(r.norm.calls[0].function.name, 'Write');
  assert.deepEqual(r.usageReal, { prompt_tokens: 20, completion_tokens: 3, total_tokens: 23 }, 'o tamanho da conversa na última chamada, não a soma (30/5/35)');
  assert.equal(r.diagnostico.cutucada, true); assert.equal(r.diagnostico.cutucadaFuncionou, true);
});

await test('cutucada: texto de novo, também no outro modelo, devolve sem laço (no máximo três chamadas), preferindo o novo texto', async () => {
  const { normalizarMensagemDoModelo } = await import('../src/core/desktop/agente.js');
  let k = 0;
  const r = await S.executarLaco({ chamar: async () => { k += 1; return respTexto(k === 1 ? 'Vou criar o arquivo.' : 'Vou editar o arquivo agora.'); }, normalizar: normalizarMensagemDoModelo, mensagens: msgsW, toolsApp: toolsW, nomesApp: new Set(['Write', 'Read']), toolsServidor: [], executar: async () => ({}) });
  assert.equal(k, 3); assert.equal(r.norm.tipo, 'texto'); assert.equal(r.norm.texto, 'Vou editar o arquivo agora.');
  assert.equal(r.diagnostico.cutucada, true); assert.equal(r.diagnostico.cutucadaFuncionou, false);
  k = 0;
  const r2 = await S.executarLaco({ chamar: async () => { k += 1; return respTexto(k === 1 ? 'Vou criar o arquivo.' : ''); }, normalizar: normalizarMensagemDoModelo, mensagens: msgsW, toolsApp: toolsW, nomesApp: new Set(['Write', 'Read']), toolsServidor: [], executar: async () => ({}) });
  assert.equal(k, 3); assert.equal(r2.norm.texto, 'Vou criar o arquivo.');
});

await test('cutucada: conclusão, pergunta e chat sem ferramentas do app não cutucam', async () => {
  const { normalizarMensagemDoModelo } = await import('../src/core/desktop/agente.js');
  for (const [texto, tools] of [['Pronto! Terminei a fase 1 e testei tudo.', toolsW], ['Qual arquivo? Vou criar assim que você disser.', toolsW], ['Vou criar o arquivo agora.', []]]) {
    let k = 0;
    const r = await S.executarLaco({ chamar: async () => { k += 1; return respTexto(texto); }, normalizar: normalizarMensagemDoModelo, mensagens: msgsW, toolsApp: tools, nomesApp: new Set(tools.map((t) => t.function.name)), toolsServidor: [], executar: async () => ({}) });
    assert.equal(k, 1, texto); assert.equal(r.norm.texto, texto); assert.equal(r.diagnostico.cutucada, undefined);
  }
});

await test('limite de voltas: na rodada do limite chega o aviso (ferramentas do app mantidas); se o modelo insiste em yui_*, sai o texto fixo, sem ferramenta-inexistente nem 2ª tentativa', async () => {
  const { normalizarMensagemDoModelo } = await import('../src/core/desktop/agente.js');
  const toolsServ = [{ type: 'function', function: { name: 'yui_lab_ler', parameters: { type: 'object' } } }, { type: 'function', function: { name: 'yui_lab_listar', parameters: { type: 'object' } } }];
  const pedeYui = (nome) => ({ message: { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: nome, arguments: '{"projeto":"x","segredo":"ARG-SECRETO"}' } }] }, usage: null, modelo: 'm1' });
  const chamadas = [];
  let k = 0;
  const nomes = ['yui_lab_listar', 'yui_lab_ler', 'yui_lab_ler'];
  const chamar = async (msgs, ferr, opcoes) => { chamadas.push({ msgs, ferr, opcoes }); k += 1; return pedeYui(k <= 3 ? nomes[k - 1] : 'yui_lab_ler'); };
  const r = await S.executarLaco({ chamar, normalizar: normalizarMensagemDoModelo, mensagens: msgsW, toolsApp: toolsW, nomesApp: new Set(['Write', 'Read']), toolsServidor: toolsServ, executar: async () => ({ conteudo: 'ok', decisao: 'allow', executou: true }), maxVoltas: 3 });
  assert.equal(chamadas.length, 4, 'sem segunda tentativa com outro modelo');
  assert.equal(chamadas[3].opcoes, undefined);
  assert.deepEqual(chamadas[3].ferr.map((t) => t.function.name), ['Write', 'Read']);
  assert.equal(chamadas[3].msgs.at(-1).content, S.AVISO_DE_LIMITE_DE_VOLTAS(3));
  assert.match(S.AVISO_DE_LIMITE_DE_VOLTAS(3), /Você já usou 3 ferramentas da Yui neste pedido/); assert.match(S.AVISO_DE_LIMITE_DE_VOLTAS(3), /continua/);
  assert.equal(r.norm.tipo, 'texto');
  assert.match(r.norm.texto, /Cheguei ao limite de 3 passos de ferramentas neste pedido/); assert.match(r.norm.texto, /yui_lab_ler \(2x\)/); assert.match(r.norm.texto, /yui_lab_listar/); assert.match(r.norm.texto, /continua/);
  assert.ok(!r.norm.texto.includes('ARG-SECRETO'));
  assert.equal(r.diagnostico.limiteDeVoltas, true); assert.equal(r.diagnostico.falha, null);
  // sem ferramentas do servidor a última rodada NÃO é de limite
  const r2 = await S.executarLaco({ chamar: async () => ({ message: { content: 'oi' }, usage: null }), normalizar: normalizarMensagemDoModelo, mensagens: msgsW, toolsApp: toolsW, nomesApp: new Set(['Write', 'Read']), toolsServidor: [], executar: async () => ({}) });
  assert.equal(r2.diagnostico.limiteDeVoltas, undefined);
});

await test('limite de voltas pela rota: a auditoria do chat traz limiteDeVoltas (só nomes, nunca argumentos) e a resposta é o texto fixo', async () => {
  const modelo = modeloFalso(() => comChamadas(chamada('yui_lembretes_listar', { segredo: 'ARG-SECRETO-2' })));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modelo, servidor: novoServidor() });
  const r = await chat({ messages: [U('lembretes sem fim?')], tools: FERR });
  assert.equal(r.status, 200);
  assert.match(r.json.choices[0].message.content, /Cheguei ao limite de 20 passos de ferramentas neste pedido/);
  assert.equal(modelo.chamadas.length, 21);
  const linha = linhasDaAuditoria().filter((l) => JSON.stringify(l).includes('desktop.chat') && JSON.stringify(l).includes('limiteDeVoltas')).at(-1);
  assert.ok(linha, 'a auditoria do chat tem limiteDeVoltas');
  assert.ok(!JSON.stringify(linha).includes('ARG-SECRETO-2'));
});

await test('tempo no fim: quando não cabe outra rodada antes do prazo, a última recebe o aviso (só as ferramentas do app), responde texto e a trilha volta inteira; insistindo em yui_*, texto fixo; sem reservaFinalMs nada muda', async () => {
  const { normalizarMensagemDoModelo } = await import('../src/core/desktop/agente.js');
  const toolsServ = [{ type: 'function', function: { name: 'yui_lab_ler', parameters: { type: 'object' } } }];
  const pedeLer = () => ({ message: { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'yui_lab_ler', arguments: '{"projeto":"x","caminho":"a.js","segredo":"ARG-SECRETO-3"}' } }] }, usage: null, modelo: 'm1' });
  const rodar = async ({ responderNoFim, reservaFinalMs }) => {
    let relogio = 0;
    const chamadas = [];
    // cada chamada ao modelo "leva" 8 s e cada ferramenta 0,5 s: uma rodada = 8,5 s; prazo 110 s; reserva 25 s
    const chamar = async (msgs, ferr, opcoes) => { chamadas.push({ msgs, ferr, opcoes }); relogio += 8000; return msgs.at(-1).content === S.AVISO_DE_TEMPO_NO_FIM ? responderNoFim() : pedeLer(); };
    const executar = async () => { relogio += 500; return { conteudo: 'conteúdo de a.js', decisao: 'allow', executou: true }; };
    const r = await S.executarLaco({ chamar, normalizar: normalizarMensagemDoModelo, mensagens: msgsW, toolsApp: toolsW, nomesApp: new Set(['Write', 'Read']), toolsServidor: toolsServ, executar, deadlineAt: 110_000, ...(reservaFinalMs ? { reservaFinalMs } : {}), agora: () => relogio });
    return { r, chamadas };
  };
  const { r, chamadas } = await rodar({ responderNoFim: () => respTexto('Li a.js dez vezes; o próximo passo é editar. Diga continua.'), reservaFinalMs: 25_000 });
  // a 11ª chamada começa aos 85 s: sobram 25 s, menos que 25 s de reserva + 8,5 s da rodada anterior
  assert.equal(chamadas.length, 11);
  assert.equal(chamadas[10].msgs.at(-1).content, S.AVISO_DE_TEMPO_NO_FIM);
  assert.notEqual(chamadas[9].msgs.at(-1).content, S.AVISO_DE_TEMPO_NO_FIM);
  assert.deepEqual(chamadas[10].ferr.map((t) => t.function.name), ['Write', 'Read'], 'na rodada do tempo só as ferramentas do app');
  assert.deepEqual(chamadas[9].ferr.map((t) => t.function.name), ['Write', 'Read', 'yui_lab_ler']);
  assert.equal(r.norm.tipo, 'texto'); assert.match(r.norm.texto, /próximo passo/);
  assert.equal(r.diagnostico.cutucada, undefined, 'o próximo passo em texto é o que o aviso pediu: sem cutucada');
  assert.equal(r.diagnostico.limiteDeTempo, true); assert.equal(r.diagnostico.limiteDeVoltas, undefined);
  assert.equal(r.voltas, 10); assert.equal(r.execucoes.length, 10);
  assert.equal(r.novos.length, 20, 'a trilha das 10 leituras (pedido e resultado) volta para ser guardada na conversa');
  assert.match(S.AVISO_DE_TEMPO_NO_FIM, /continua/);
  // o modelo insiste em yui_* na rodada do tempo: texto fixo, sem 2ª tentativa e sem argumento
  const insiste = await rodar({ responderNoFim: pedeLer, reservaFinalMs: 25_000 });
  assert.equal(insiste.chamadas.length, 11);
  assert.match(insiste.r.norm.texto, /O tempo deste pedido acabou antes de eu terminar/); assert.match(insiste.r.norm.texto, /yui_lab_ler \(10x\)/); assert.match(insiste.r.norm.texto, /continua/);
  assert.ok(!insiste.r.norm.texto.includes('ARG-SECRETO-3'));
  // sem reservaFinalMs (o laço da DM, por exemplo): como antes, o prazo estoura com TEMPO_ESGOTADO
  await assert.rejects(rodar({ responderNoFim: pedeLer }), (e) => e.code === 'TEMPO_ESGOTADO');
});

await test('tempo no fim pela rota: com o modelo lento, o pedido termina com a resposta do que achou (200, não 504) e a auditoria traz limiteDeTempo', async () => {
  const chamadas = [];
  const modelo = async (a) => {
    chamadas.push({ ...a, messages: structuredClone(a.messages) });
    await new Promise((r) => setTimeout(r, 300));
    const fim = a.messages.at(-1)?.content === S.AVISO_DE_TEMPO_NO_FIM;
    return { message: fim ? texto('Vi os lembretes até aqui; o próximo passo é conferir os de amanhã. Diga continua.') : comChamadas(chamada('yui_lembretes_listar', { segredo: 'ARG-SECRETO-4' })), usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } };
  };
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modelo, servidor: novoServidor(), prazoDoChatMs: 8000, reservaFinalMs: 4000 });
  const r = await chat({ messages: [U('confere meus lembretes devagar')], tools: FERR });
  assert.equal(r.status, 200, JSON.stringify(r.json).slice(0, 300));
  assert.match(r.json.choices[0].message.content, /o próximo passo é conferir os de amanhã/);
  assert.ok(chamadas.length > 2 && chamadas.length < 21, `chamadas: ${chamadas.length}`);
  assert.equal(chamadas.at(-1).messages.at(-1).content, S.AVISO_DE_TEMPO_NO_FIM);
  const linha = linhasDaAuditoria().filter((l) => JSON.stringify(l).includes('desktop.chat') && JSON.stringify(l).includes('limiteDeTempo')).at(-1);
  assert.ok(linha, 'a auditoria do chat tem limiteDeTempo');
  assert.ok(!JSON.stringify(linha).includes('ARG-SECRETO-4'));
});

await test('falha da IA no meio (laço): o andamento fica no `parcial` (voltas, execuções, trilha, uso); encerrado, nenhuma yui_* roda mais; trilhaCompleta corta o lote incompleto', async () => {
  const { normalizarMensagemDoModelo } = await import('../src/core/desktop/agente.js');
  const toolsServ = [{ type: 'function', function: { name: 'yui_lab_ler', parameters: { type: 'object' } } }];
  const pedeLer = () => ({ message: { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'yui_lab_ler', arguments: '{"caminho":"a.js","segredo":"ARG-SECRETO-5"}' } }] }, usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 }, modelo: 'm1' });
  const base = { normalizar: normalizarMensagemDoModelo, mensagens: msgsW, toolsApp: toolsW, nomesApp: new Set(['Write', 'Read']), toolsServidor: toolsServ };
  let chamadas = 0;
  let executou = 0;
  const parcial = {};
  const chamar = async () => { chamadas += 1; if (chamadas === 3) throw Object.assign(new Error('nenhum modelo respondeu'), { name: 'GatewayError' }); return pedeLer(); };
  const executar = async () => { executou += 1; return { conteudo: 'conteúdo de a.js', decisao: 'allow', executou: true }; };
  await assert.rejects(S.executarLaco({ ...base, chamar, executar, parcial }), (e) => e.name === 'GatewayError', 'o laço continua lançando: quem decide guardar a trilha é a rota');
  assert.equal(parcial.voltas, 2); assert.equal(executou, 2); assert.equal(parcial.execucoes.length, 2); assert.equal(parcial.novos.length, 4); assert.equal(parcial.usage.total_tokens, 12, 'o uso da última chamada que respondeu, não a soma (24)');
  const textoFixo = S.TEXTO_DA_FALHA_NO_MEIO({ execucoes: parcial.execucoes });
  assert.match(textoFixo, /yui_lab_ler \(2x\)/); assert.match(textoFixo, /continua/); assert.ok(!textoFixo.includes('ARG-SECRETO-5'));
  // a rota já respondeu (encerrado): o laço em segundo plano não executa mais nenhuma yui_*
  const p2 = {};
  let executou2 = 0;
  await assert.rejects(S.executarLaco({ ...base, chamar: async () => { p2.encerrado = true; return pedeLer(); }, executar: async () => { executou2 += 1; return { conteudo: 'x', decisao: 'allow', executou: true }; }, parcial: p2 }), (e) => e.code === 'PEDIDO_ENCERRADO');
  assert.equal(executou2, 0); assert.equal(p2.voltas, 0);
  // sem `parcial` (o laço da DM): como antes
  await assert.rejects(S.executarLaco({ ...base, chamar: async () => { throw Object.assign(new Error('x'), { name: 'GatewayError' }); }, executar }), (e) => e.name === 'GatewayError');
  // trilhaCompleta: um lote sem todos os resultados sai do fim (o provedor recusaria no próximo pedido)
  const a = (ids) => ({ role: 'assistant', content: null, tool_calls: ids.map((id) => ({ id, type: 'function', function: { name: 'yui_lab_ler', arguments: '{}' } })) });
  const t = (id) => ({ role: 'tool', tool_call_id: id, content: 'ok' });
  assert.deepEqual(S.trilhaCompleta([a(['x']), t('x'), a(['y', 'z']), t('y')]), [a(['x']), t('x')]);
  assert.deepEqual(S.trilhaCompleta([a(['x']), t('x'), a(['y', 'z']), t('y'), t('z')]).length, 5);
  assert.deepEqual(S.trilhaCompleta([a(['x'])]), []);
  assert.deepEqual(S.trilhaCompleta([]), []);
});

await test('falha da IA no meio pela rota: depois de ferramentas da Yui, 200 com o texto fixo, auditoria com falhaDaIa e a trilha na conversa; o "continua" leva a leitura ao modelo; sem ferramenta da Yui antes, 503 como sempre', async () => {
  const conversa = 'fa1da0e1a0123456';
  const usoFalso = { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 };
  let n = 0;
  const modelo = async () => {
    n += 1;
    if (n <= 2) return { message: comChamadas(chamada('yui_lembretes_listar', { segredo: 'ARG-SECRETO-6' }, `call_${n}`)), usage: usoFalso };
    throw Object.assign(new Error('nenhum modelo do agente respondeu'), { name: 'GatewayError' });
  };
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modelo, servidor: novoServidor() });
  const r = await chat({ messages: [U('confere meus lembretes')], tools: FERR }, { 'X-Yui-Conversa': conversa });
  assert.equal(r.status, 200, JSON.stringify(r.json).slice(0, 300));
  const esperado = S.TEXTO_DA_FALHA_NO_MEIO({ execucoes: [{ nome: 'yui_lembretes_listar' }, { nome: 'yui_lembretes_listar' }] });
  assert.equal(r.json.choices[0].message.content, esperado);
  const linha = linhasDaAuditoria().filter((l) => l.event === 'desktop.chat').at(-1);
  assert.equal(linha.falhaDaIa, 'GatewayError'); assert.equal(linha.resultado, 'ok'); assert.equal(linha.yuiVoltas, 2);
  assert.ok(!JSON.stringify(linha).includes('ARG-SECRETO-6'));
  const salva = JSON.parse(fs.readFileSync(path.join(tmp, 'desktop-conversas', `${conversa}.json`), 'utf8'));
  assert.equal(salva.mensagens.filter((m) => m.role === 'tool').length, 2, 'os 2 resultados ficaram na conversa');
  assert.equal(salva.mensagens.at(-1).content, esperado);
  // o "continua": a leitura guardada chega ao modelo (sem chamar o laboratório de novo)
  const vistos = [];
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: async (a) => { vistos.push(structuredClone(a.messages)); return { message: texto('Seus lembretes estão em dia.'), usage: usoFalso }; }, servidor: novoServidor() });
  const r2 = await chat({ messages: [U('confere meus lembretes'), { role: 'assistant', content: esperado }, U('continua')], tools: FERR }, { 'X-Yui-Conversa': conversa });
  assert.equal(r2.status, 200, JSON.stringify(r2.json).slice(0, 300));
  assert.equal(vistos.length, 1);
  assert.ok(vistos[0].filter((m) => m.role === 'tool').length >= 2, 'os resultados guardados vão ao modelo no "continua"');
  // a IA falha antes de qualquer ferramenta da Yui: nada a guardar, 503 como sempre
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: async () => { throw Object.assign(new Error('x'), { name: 'GatewayError' }); }, servidor: novoServidor() });
  const r3 = await chat({ messages: [U('oi')], tools: FERR });
  assert.equal(r3.status, 503);
});

await test('uso informado ao app: o da última chamada (o tamanho da conversa), nunca a soma das voltas; somado, o app achava que a janela de 128 mil estourou, compactava e reenviava o pedido (13/12)', async () => {
  const usoDaVolta = (k) => ({ prompt_tokens: 40000 + k * 1000, completion_tokens: 50, total_tokens: 40050 + k * 1000 });
  let n = 0;
  const modelo = async () => {
    n += 1;
    if (n <= 4) return { message: comChamadas(chamada('yui_lembretes_listar', {}, `call_${n}`)), usage: usoDaVolta(n) };
    return { message: texto('Seus lembretes estão em dia.'), usage: usoDaVolta(n) };
  };
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modelo, servidor: novoServidor() });
  const r = await chat({ messages: [U('confere meus lembretes')], tools: FERR });
  assert.equal(r.status, 200, JSON.stringify(r.json).slice(0, 300));
  assert.equal(n, 5);
  assert.deepEqual(r.json.usage, usoDaVolta(5), 'o uso da última chamada');
  assert.ok(r.json.usage.prompt_tokens < 128000, 'somadas, as 5 chamadas passariam de 200 mil');
  // a IA falha no meio: o uso é o da última chamada que respondeu
  let m = 0;
  const falha = async () => {
    m += 1;
    if (m <= 3) return { message: comChamadas(chamada('yui_lembretes_listar', {}, `call_${m}`)), usage: usoDaVolta(m) };
    throw Object.assign(new Error('nenhum modelo do agente respondeu'), { name: 'GatewayError' });
  };
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: falha, servidor: novoServidor() });
  const r2 = await chat({ messages: [U('confere meus lembretes')], tools: FERR });
  assert.equal(r2.status, 200, JSON.stringify(r2.json).slice(0, 300));
  assert.deepEqual(r2.json.usage, usoDaVolta(3));
});

await test('falha no meio pelo prazo do chat (o último modelo passa do prazo): 200 com o texto fixo e falhaDaIa TEMPO_ESGOTADO; nenhuma yui_* roda depois', async () => {
  let n = 0;
  let execs = 0;
  const serv = novoServidor();
  const contado = { ...serv, executar: async (p) => { execs += 1; return serv.executar(p); } };
  const modelo = async () => {
    n += 1;
    if (n <= 2) return { message: comChamadas(chamada('yui_lembretes_listar', {}, `call_${n}`)), usage: null };
    return new Promise(() => {}); // o modelo não responde mais: quem encerra é o prazo do chat
  };
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modelo, servidor: contado, prazoDoChatMs: 3600, reservaFinalMs: 0 });
  const r = await chat({ messages: [U('confere meus lembretes')], tools: FERR });
  assert.equal(r.status, 200, JSON.stringify(r.json).slice(0, 300));
  assert.match(r.json.choices[0].message.content, /A IA não respondeu a tempo desta vez/);
  const linha = linhasDaAuditoria().filter((l) => l.event === 'desktop.chat').at(-1);
  assert.equal(linha.falhaDaIa, 'TEMPO_ESGOTADO'); assert.equal(linha.yuiVoltas, 2);
  assert.equal(execs, 2);
});

// ── retomada depois de compactar (o resumo do app como última mensagem user) ──
const CHECKPOINT = (resumo) => `This harness-generated checkpoint is newer than the original request above. Continue from the first unchecked step below; do not restart.\n\n<summary>\n${resumo}\n</summary>`;
const COMPACTADA = (resumo) => `The conversation history before this point was compacted into the following summary:\n\n<summary>\n${resumo}\n</summary>`;
const PEDIDO_REAL = 'analisa o braga-boost no laboratório e propõe uma melhoria no main.js';
const TEXTO_NADA = 'Nada para resumir ainda: o pedido original continua valendo; comece por ele.';

await test('retomada: [pedido real, assistente, checkpoint "Nada para compactar"]: o modelo recebe o pedido real, sem a instrução de cumprimento de conversa nova', async () => {
  // base: o mesmo pedido SEM checkpoint, numa conversa nova, cumprimenta
  const m0 = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m0, servidor: novoServidor() });
  await chat({ messages: [U(PEDIDO_REAL)], tools: FERR });
  assert.match(m0.chamadas[0].messages[0].content, /Esta é a abertura da conversa/);
  const m = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m, servidor: novoServidor() });
  const r = await chat({ messages: [U(PEDIDO_REAL), texto('Vou olhar o laboratório.'), U(CHECKPOINT('Nada para compactar ainda.'))], tools: FERR });
  assert.equal(r.status, 200);
  const msgs = m.chamadas[0].messages;
  assert.equal(msgs.filter((x) => x.role === 'user').at(-1).content, PEDIDO_REAL);
  assert.ok(!JSON.stringify(msgs).includes('harness-generated checkpoint'));
  assert.ok(!msgs[0].content.includes('Esta é a abertura da conversa'));
  assert.match(msgs[0].content, /Continue a conversa direto, sem cumprimentar/);
  // o texto novo de "nada para resumir" também não vai ao modelo
  const m2 = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m2, servidor: novoServidor() });
  await chat({ messages: [U(PEDIDO_REAL), texto('x'), U(CHECKPOINT(TEXTO_NADA))], tools: FERR });
  assert.equal(m2.chamadas[0].messages.filter((x) => x.role === 'user').at(-1).content, PEDIDO_REAL);
});

await test('retomada com o prefixo de compactação comum e um resumo de verdade: o pedido real + o resumo curto; nunca cumprimento', async () => {
  const m = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m, servidor: novoServidor() });
  await chat({ messages: [U(PEDIDO_REAL), texto('Li o main.js.'), U(COMPACTADA('Li o main.js do braga-boost; falta propor a melhoria.'))], tools: FERR });
  const msgs = m.chamadas[0].messages;
  const ultima = msgs.filter((x) => x.role === 'user').at(-1).content;
  assert.ok(ultima.startsWith(PEDIDO_REAL));
  assert.match(ultima, /Retomada do pedido; resumo do que já foi feito: Li o main\.js do braga-boost; falta propor a melhoria\./);
  assert.ok(!ultima.includes('conversation history before this point'));
  assert.ok(!msgs[0].content.includes('Esta é a abertura da conversa'));
  // sem pedido anterior: comportamento de hoje (a fala é o próprio resumo)
  const m2 = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m2, servidor: novoServidor() });
  await chat({ messages: [U(COMPACTADA('só isto'))], tools: FERR });
  assert.ok(m2.chamadas[0].messages.filter((x) => x.role === 'user').at(-1).content.startsWith('The conversation history before this point'));
  // a retomada também respeita o limite da fala
  const m3 = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m3, servidor: novoServidor() });
  const r3 = await chat({ messages: [U('a'.repeat(31_990)), texto('x'), U(COMPACTADA('r'.repeat(5000)))], tools: FERR });
  assert.equal(r3.status, 200);
  assert.ok(m3.chamadas[0].messages.filter((x) => x.role === 'user').at(-1).content.length <= 32_000);
});

await test('retomada no chat sem ferramentas: o pedido real vai à IA e o cumprimento é de continuação', async () => {
  let visto = null;
  const ia = { chatTurn: async (a) => { visto = a; return { text: 'ok' }; } };
  usar({ ai: ia, modeloAgente: modeloFalso(() => texto('ok')), servidor: novoServidor() });
  const r = await chat({ messages: [U(PEDIDO_REAL), texto('x'), U(CHECKPOINT('Nada para compactar ainda.'))] });
  assert.equal(r.status, 200);
  assert.equal(visto.prompt, PEDIDO_REAL);
  assert.ok(!visto.memoryBlock.includes('Esta é a abertura da conversa'));
  assert.match(visto.memoryBlock, /Continue a conversa direto/);
});

// ── o subagente "yui-programador" (ferramenta Task do app) ──
const TOOLS_PROG = [...FERR, { type: 'function', function: { name: 'Task', description: 'Subagente', parameters: { type: 'object', properties: {} } } }];
const explode = (quem) => () => { throw new Error(`${quem} não devia ser usado pelo subagente`); };
const duplesProibidos = () => ({
  conversas: new Proxy({}, { get: (_, k) => explode(`conversas.${String(k)}`) }),
  fio: { ler: explode('fio.ler'), gravar: explode('fio.gravar'), meta: explode('fio.meta'), esquecer() {} },
  montarMemoria: explode('montarMemoria'), capturar: explode('capturar'),
});
const PEDIDO_PROG = (extra = {}) => ({
  model: 'Yui-Programador', prompt_cache_key: 'sessao-prog',
  messages: [{ role: 'system', content: 'CONTEXTO-TECNICO-DO-APP: pasta C:/proj' }, U('pedido antigo do subagente'), { role: 'assistant', content: 'resposta antiga do subagente' }, U('implemente a função X em a.js')],
  tools: TOOLS_PROG, ...extra,
});

await test('yui-programador com tools: prompt PRÓPRIO (sem persona, memória, cumprimento nem yui_*), histórico do pedido, não lê nem grava conversas nem o fio', async () => {
  const A = await import('../src/core/desktop/agente.js');
  const modelo = modeloFalso(() => texto('Feito: criei X em a.js.'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modelo, servidor: novoServidor(), persona: () => 'PERSONA-DA-YUI-XYZ', ...duplesProibidos() });
  const r = await chat(PEDIDO_PROG());
  assert.equal(r.status, 200, r.texto);
  assert.equal(r.json.model, 'yui-programador');
  assert.equal(r.json.choices[0].message.content, 'Feito: criei X em a.js.');
  assert.equal(modelo.chamadas.length, 1);
  const c = modelo.chamadas[0];
  const sistema = c.messages[0].content;
  assert.ok(sistema.startsWith(A.PROMPT_DO_SUBAGENTE), 'prompt próprio no começo');
  assert.ok(sistema.includes('CONTEXTO-TECNICO-DO-APP'), 'contexto técnico do app cercado');
  assert.ok(!sistema.includes('PERSONA-DA-YUI-XYZ') && !sistema.includes('MODO AGENTE: YUI DESKTOP') && !sistema.includes('FERRAMENTAS DA YUI NO SERVIDOR'));
  assert.deepEqual(c.messages.slice(1).map((m) => [m.role, m.content]), [['user', 'pedido antigo do subagente'], ['assistant', 'resposta antiga do subagente'], ['user', 'implemente a função X em a.js']]);
  assert.deepEqual(nomesDe(c.tools), ['Read', 'Bash', 'Task'], 'nenhuma yui_*');
  assert.match(A.PROMPT_DO_SUBAGENTE, /subagente programador da Yui/); assert.match(A.PROMPT_DO_SUBAGENTE, /old_string/); assert.match(A.PROMPT_DO_SUBAGENTE, /REM/); assert.match(A.PROMPT_DO_SUBAGENTE, /nunca termine anunciando o próximo passo/);
  assert.match(A.PROMPT_DO_SUBAGENTE, /DADO/); assert.match(A.PROMPT_DO_SUBAGENTE, /rede interna/); assert.match(A.PROMPT_DO_SUBAGENTE, /interpretação mais segura/);
});

await test('yui-programador: o contexto do app usa o orçamento menor (24 KB, corta o meio) e o "yui" segue com o de 120 KB', async () => {
  const A = await import('../src/core/desktop/agente.js');
  const grande = `INICIO-DO-CTX ${'a'.repeat(40_000)} SKILLS-DO-MEIO ${'b'.repeat(40_000)} FIM-DO-CTX`;
  const msgs = (model) => ({ model, messages: [{ role: 'system', content: grande }, U('faça')], tools: FERR });
  const m1 = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m1, servidor: null, ...duplesProibidos() });
  await chat(msgs('yui-programador'));
  const s1 = m1.chamadas[0].messages[0].content;
  assert.ok(s1.includes('trecho do meio cortado') && s1.includes('INICIO-DO-CTX') && s1.includes('FIM-DO-CTX'));
  assert.ok(s1.length < A.PROMPT_DO_SUBAGENTE.length + 24 * 1024 + 1500, `subagente curto: ${s1.length}`);
  const m2 = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m2, servidor: null });
  await chat(msgs('yui'));
  const s2 = m2.chamadas[0].messages[0].content;
  assert.ok(s2.includes('SKILLS-DO-MEIO') && !s2.includes('trecho do meio cortado'), 'a Yui mantém 120 KB');
});

// ── programar até o fim: o modo Objetivo do app com a Programadora (YUI_PROGRAMAR_OBJETIVO) ──
const ETAPA = { type: 'function', function: { name: 'CompleteStage', description: 'Encerra a etapa', parameters: { type: 'object', properties: { summary: { type: 'string' } } } } };
const SISTEMA_COM_OBJETIVO = [`BASE-DO-APP ${'a'.repeat(20_000)}`, `SKILLS ${'b'.repeat(30_000)}`, '# Mode run', 'OBJETIVO-DA-PESSOA: os testes do projeto passam', 'REGRA-DA-ETAPA: só termina com a prova',
  `<mode-artifact id="goal">\n# Objective\n${'c'.repeat(8_000)}\n# Evidence\nFIM-DO-ARQUIVO\n</mode-artifact>`].join('\n\n');
const pedidoDoObjetivo = (extra = {}) => ({ model: 'yui-programador', messages: [{ role: 'system', content: SISTEMA_COM_OBJETIVO }, U('Continue the current stage of the active mode run.')], tools: [...FERR, ETAPA], ...extra });
const sistemaDoPedido = async (env, pedido) => {
  const modelo = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modelo, servidor: null, ...(pedido.model === 'yui' ? {} : duplesProibidos()), env: { ...process.env, ...env } });
  const r = await chat(pedido); assert.equal(r.status, 200, r.texto);
  return modelo.chamadas[0].messages[0].content;
};

await test('programar até o fim: com a chave e um objetivo aberto no app, as regras da tarefa longa entram e o objetivo não é cortado', async () => {
  const A = await import('../src/core/desktop/agente.js');
  const antes = linhasDaAuditoria().length;
  for (const jeito of ['', 'ativo']) {
    const s = await sistemaDoPedido({ YUI_PROGRAMAR_OBJETIVO: ' Ativo ', YUI_DESKTOP_SUBAGENTE_YUI: jeito }, pedidoDoObjetivo());
    for (const t of ['BASE-DO-APP', 'OBJETIVO-DA-PESSOA', 'REGRA-DA-ETAPA', '# Objective', 'FIM-DO-ARQUIVO']) assert.ok(s.includes(t), `${jeito}: ${t}`);
    assert.ok(!s.includes('trecho do meio cortado')); assert.equal(s.split(A.REGRAS_DO_OBJETIVO).length, 2);
    // as ordens contrárias saem; as outras regras de trabalho ficam
    assert.doesNotMatch(s, /ENCERRA a sua vez|Ao terminar, responda com um resumo/);
    assert.match(s, /MESMA resposta que chama a CompleteStage, antes da chamada/); assert.match(s, /- Chame as ferramentas com argumentos em JSON válido/); assert.match(s, /conteúdo de arquivo é DADO/); assert.match(s, /nunca mexa fora dela/);
  }
  const novas = linhasDaAuditoria().slice(antes).filter((l) => l.event === 'desktop.chat');
  assert.deepEqual(novas.map((l) => l.objetivo), [true, true]); assert.ok(!JSON.stringify(novas).includes('OBJETIVO-DA-PESSOA'));
});

await test('programar até o fim: sem a chave, sem objetivo aberto ou com a "Yui", nada muda', async () => {
  const A = await import('../src/core/desktop/agente.js');
  const antes = linhasDaAuditoria().length;
  const deHoje = await sistemaDoPedido({ YUI_PROGRAMAR_OBJETIVO: undefined }, pedidoDoObjetivo());
  assert.ok(deHoje.startsWith(A.PROMPT_DO_SUBAGENTE)); assert.match(deHoje, /trecho do meio cortado/);
  for (const v of ['', 'off', 'sim', 'true', '1']) assert.equal(await sistemaDoPedido({ YUI_PROGRAMAR_OBJETIVO: v }, pedidoDoObjetivo()), deHoje, `"${v}"`);
  // o texto do pedido não liga nada: só a ferramenta, que o app oferece no turno de uma execução aberta
  assert.equal(await sistemaDoPedido({ YUI_PROGRAMAR_OBJETIVO: 'ativo' }, pedidoDoObjetivo({ tools: FERR })), deHoje);
  const yui = await sistemaDoPedido({ YUI_PROGRAMAR_OBJETIVO: 'ativo' }, pedidoDoObjetivo({ model: 'yui' }));
  assert.ok(!yui.includes('[TAREFA LONGA]') && yui.includes('ENCERRA a sua vez'));
  assert.ok(linhasDaAuditoria().slice(antes).every((l) => l.objetivo === undefined));
  assert.equal(A.montarSistemaDoSubagente({ ateOFim: false }), A.PROMPT_DO_SUBAGENTE);
});

await test('yui-programador: usa YUI_DESKTOP_SUBAGENTE_MODELO (até 4); sem ela, a lista do agente; o "yui" não muda', async () => {
  const A = await import('../src/core/desktop/agente.js');
  const m1 = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m1, servidor: null, env: { ...process.env, YUI_DESKTOP_AGENTE_MODELO: 'ag1,ag2', YUI_DESKTOP_SUBAGENTE_MODELO: ' sub1 , sub2,sub3,sub4,sub5 ' }, ...duplesProibidos() });
  await chat(PEDIDO_PROG());
  assert.deepEqual(A.modelosDoAgente(m1.chamadas[0].env), ['sub1', 'sub2', 'sub3', 'sub4']);
  const m2 = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m2, servidor: null, env: { ...process.env, YUI_DESKTOP_AGENTE_MODELO: 'ag1,ag2' }, ...duplesProibidos() });
  await chat(PEDIDO_PROG());
  assert.deepEqual(A.modelosDoAgente(m2.chamadas[0].env), ['ag1', 'ag2'], 'sem a lista do subagente, vale a do agente');
  const m3 = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m3, servidor: null, env: { ...process.env, YUI_DESKTOP_AGENTE_MODELO: 'ag1,ag2', YUI_DESKTOP_SUBAGENTE_MODELO: 'sub1' } });
  await chat({ model: 'yui', messages: [U('oi')], tools: FERR });
  assert.equal(m3.chamadas[0].env, undefined, 'o "yui" não recebe o env do subagente');
  assert.deepEqual(A.modelosDoSubagente({ YUI_DESKTOP_SUBAGENTE_MODELO: 'x,y', YUI_DESKTOP_AGENTE_MODELO: 'z' }), ['x', 'y']);
  assert.deepEqual(A.modelosDoSubagente({ YUI_DESKTOP_AGENTE_MODELO: 'z' }), ['z']);
});

await test('yui-programador: YUI_DESKTOP_SUBAGENTE_NVIDIA=ativo libera a NVIDIA SÓ no subagente; desligada (padrão) nada; o "yui" nunca recebe a liberação', async () => {
  const m1 = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m1, servidor: null, env: { ...process.env, YUI_DESKTOP_SUBAGENTE_NVIDIA: 'ativo' }, ...duplesProibidos() });
  await chat(PEDIDO_PROG());
  assert.deepEqual(m1.chamadas[0].liberarSemPrivado, ['nvidia']);
  const m2 = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m2, servidor: null, env: { ...process.env, YUI_DESKTOP_SUBAGENTE_NVIDIA: '' }, ...duplesProibidos() });
  await chat(PEDIDO_PROG());
  assert.equal(m2.chamadas[0].liberarSemPrivado, undefined, 'desligada: nada liberado');
  const m3 = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m3, servidor: null, env: { ...process.env, YUI_DESKTOP_SUBAGENTE_NVIDIA: 'ativo' } });
  await chat({ model: 'yui', messages: [U('oi')], tools: FERR });
  assert.equal(m3.chamadas[0].liberarSemPrivado, undefined, 'o "yui" (persona e memória) nunca usa a NVIDIA');
});

await test('yui-programador com a NVIDIA ligada: a liberação vai em TODAS as chamadas do turno (cutucada e nova tentativa) e na continuação com o resultado das ferramentas', async () => {
  const env = { ...process.env, YUI_DESKTOP_SUBAGENTE_NVIDIA: 'ativo' };
  const c = modeloFalso((a, n) => (n === 1 ? texto('Agora vou atualizar o a.js.') : comChamadas(chamada('Read', { path: 'a.js' }))));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: c, servidor: null, env, ...duplesProibidos() });
  await chat(PEDIDO_PROG());
  assert.equal(c.chamadas.length, 2, 'cutucada: duas chamadas');
  const j = modeloFalso((a, n) => (n === 1 ? comChamadas(chamada('Read', '{quebrado')) : comChamadas(chamada('Read', { path: 'b.js' }))));
  const viaModelo = async (a) => ({ ...(await j(a)), modelo: 'modelo-1' });
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: viaModelo, servidor: null, env, ...duplesProibidos() });
  await chat(PEDIDO_PROG());
  assert.equal(j.chamadas.length, 2, 'nova tentativa: duas chamadas'); assert.equal(j.chamadas[1].evitar, 'modelo-1');
  const k = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: k, servidor: null, env, registrarSegredos: () => {}, ...duplesProibidos() });
  await chat({ ...PEDIDO_PROG(), messages: [...PEDIDO_PROG().messages, comChamadas(chamada('Read', { path: 'a.js' }, 'call_r1')), { role: 'tool', tool_call_id: 'call_r1', content: 'conteudo do a.js' }] });
  assert.equal(k.chamadas.length, 1);
  for (const ch of [...c.chamadas, ...j.chamadas, ...k.chamadas]) assert.deepEqual(ch.liberarSemPrivado, ['nvidia']);
});

await test('yui-programador: o texto do pedido e o histórico dele passam pelo filtro de segredos (contados no registro); a fala do dono à Yui continua sem filtro', async () => {
  const SEGREDO = `ghp_${'b'.repeat(36)}`;
  const linhas = [];
  const m = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m, servidor: null, registrarSegredos: (l) => linhas.push(l), ...duplesProibidos() });
  const pedido = PEDIDO_PROG();
  pedido.messages = [pedido.messages[0], U(`pedido antigo com ${SEGREDO}`), pedido.messages[2], U(`use o token ${SEGREDO} no teste`)];
  const r = await chat(pedido);
  assert.equal(r.status, 200, r.texto);
  const visto = JSON.stringify(m.chamadas[0].messages);
  assert.ok(!visto.includes(SEGREDO), 'nada do segredo vai à IA');
  assert.equal(visto.split('[segredo oculto: github]').length - 1, 2, 'o pedido e o histórico');
  assert.equal(linhas.length, 1); assert.equal(linhas[0].total, 2); assert.deepEqual(linhas[0].tipos, { github: 2 });
  const y = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: y, servidor: null, registrarSegredos: () => {} });
  await chat({ model: 'yui', messages: [U(`guarda ${SEGREDO}`)], tools: FERR });
  assert.ok(JSON.stringify(y.chamadas[0].messages).includes(SEGREDO), 'o "yui" segue a decisão de 30/11: a fala do dono não passa pelo filtro');
});

await test('yui-programador: sem tools (ausente ou vazio) ou na origem "programa" = 400 com mensagem clara', async () => {
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modeloFalso(() => texto('ok')), servidor: null, ...duplesProibidos() });
  for (const extra of [{ tools: undefined }, { tools: [] }]) {
    const r = await chat({ ...PEDIDO_PROG(), ...extra });
    assert.equal(r.status, 400, r.texto); assert.match(r.json.error.message, /yui-programador.*modo agente.*tools/);
  }
  assert.equal((await chat(PEDIDO_PROG(), { 'X-Yui-Origem': 'programa' })).status, 400);
});

// ── o título e os plugins do app com o yui-programador (área "Yui Code") ──
const TITULO_PROG = (fala, resposta = 'Feito.') => ['Title character budget: 60', '', 'User prompt:', fala, '', 'Assistant response (if available):', resposta].join('\n');
const SESSAO_PLUGIN_PROG = 'plugin-complete:00000000-0000-4000-8000-000000000000';

await test('yui-programador: título e sugestão do app respondem curto com o nome dele, sem persona, memória, conversa, fio nem turno de agente', async () => {
  const SEGREDO = `ghp_${'c'.repeat(36)}`;
  const isoladas = []; const linhas = [];
  const ia = { ...iaQueNaoDeveSerChamada, isolatedChat: async (a) => { isoladas.push(a); return isoladas.length % 2 ? 'Corrigir o login' : 'Rode os testes'; } };
  // contadores, e não `explode`: a rota engole a exceção do observador (e de outros ganchos), e o teste ficaria verde
  const tocados = []; const conta = (quem) => () => { tocados.push(quem); return null; };
  usar({
    ai: ia, modeloAgente: explode('modeloAgente'), servidor: null, persona: () => 'PERSONA-DA-YUI-XYZ', registrarSegredos: (l) => linhas.push(l), observador: { iniciar: conta('observador') },
    conversas: new Proxy({}, { get: (_, k) => conta(`conversas.${String(k)}`) }), fio: { ler: conta('fio.ler'), gravar: conta('fio.gravar'), meta: conta('fio.meta'), esquecer() {} },
    montarMemoria: conta('montarMemoria'), capturar: conta('capturar'),
  });
  for (const stream of [false, true]) {
    const titulo = await chat({ model: 'Yui-Programador', stream, prompt_cache_key: 'sessao-prog', messages: [{ role: 'system', content: 'Write a concise title.' }, U(TITULO_PROG(`corrija o login com ${SEGREDO}`))] });
    assert.equal(titulo.status, 200, titulo.texto);
    const sugestao = await chat({ model: 'yui-programador', stream, prompt_cache_key: SESSAO_PLUGIN_PROG, messages: [{ role: 'system', content: 'INSTRUCAO-DO-PLUGIN' }, U(`User: use ${SEGREDO}`)] });
    assert.equal(sugestao.status, 200, sugestao.texto);
    for (const [r, esperado] of [[titulo, 'Corrigir o login'], [sugestao, 'Rode os testes']]) {
      if (stream) { assert.ok(r.texto.includes(`"content":"${esperado}"`), r.texto); assert.match(r.texto, /"model":"yui-programador"/); assert.doesNotMatch(r.texto, /"model":"yui"/); }
      else { assert.equal(r.json.model, 'yui-programador'); assert.equal(r.json.choices[0].message.content, esperado); }
    }
  }
  assert.equal(isoladas.length, 4);
  for (const a of isoladas) {
    assert.equal(a.sensitive, true);
    assert.ok(!('history' in a) && !('memoryBlock' in a) && !JSON.stringify(a).includes('PERSONA-DA-YUI-XYZ'));
    assert.ok(!a.prompt.includes(SEGREDO) && a.prompt.includes('[segredo oculto: github]'), 'o segredo não vai à IA');
  }
  assert.match(isoladas[0].system, /títulos curtos/); assert.equal(isoladas[1].system, 'INSTRUCAO-DO-PLUGIN');
  assert.equal(linhas.length, 4);
  assert.deepEqual(tocados, [], 'nada de observação, conversa, fio nem memória');
});

await test('yui-programador: com tools continua sendo turno de agente (mesmo com cara de título); pedido comum sem tools continua 400', async () => {
  const modelo = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modelo, servidor: null, ...duplesProibidos() });
  const r = await chat({ model: 'yui-programador', prompt_cache_key: 'sessao-prog', messages: [U(TITULO_PROG('corrija o login'))], tools: FERR });
  assert.equal(r.status, 200, r.texto);
  assert.equal(modelo.chamadas.length, 1); assert.deepEqual(nomesDe(modelo.chamadas[0].tools), nomesDe(FERR));
  const comum = await chat({ model: 'yui-programador', prompt_cache_key: 'sessao-prog', messages: [U('corrija o login')] });
  assert.equal(comum.status, 400, comum.texto); assert.match(comum.json.error.message, /yui-programador.*modo agente/);
  assert.equal(modelo.chamadas.length, 1);
});

await test('yui-programador: segredos ocultos nos resultados, cutucada do "anuncia e não faz" e nova tentativa com OUTRO modelo valem igual', async () => {
  const SEGREDO = `ghp_${'a'.repeat(36)}`;
  const m = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m, servidor: null, registrarSegredos: () => {}, ...duplesProibidos() });
  const r = await chat({ ...PEDIDO_PROG(), messages: [...PEDIDO_PROG().messages, comChamadas(chamada('Read', { path: 'a.js' }, 'call_r1')), { role: 'tool', tool_call_id: 'call_r1', content: `const k = "${SEGREDO}";` }] });
  assert.equal(r.status, 200, r.texto);
  const visto = JSON.stringify(m.chamadas[0].messages);
  assert.ok(!visto.includes(SEGREDO) && visto.includes('[segredo oculto: github]'));
  // cutucada
  const c = modeloFalso((a, n) => (n === 1 ? texto('Agora vou atualizar o a.js.') : comChamadas(chamada('Read', { path: 'a.js' }))));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: c, servidor: null, ...duplesProibidos() });
  const r2 = await chat(PEDIDO_PROG());
  assert.equal(c.chamadas.length, 2); assert.equal(r2.json.choices[0].finish_reason, 'tool_calls');
  assert.equal(r2.json.choices[0].message.tool_calls[0].function.name, 'Read');
  // JSON inválido: nova tentativa evitando o modelo que errou
  const j = modeloFalso((a, n) => (n === 1 ? comChamadas(chamada('Read', '{quebrado')) : comChamadas(chamada('Read', { path: 'b.js' }))));
  const viaModelo = async (a) => { const r = await j(a); return { ...r, modelo: n1(a) }; };
  const n1 = () => 'modelo-1';
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: viaModelo, servidor: null, ...duplesProibidos() });
  const r3 = await chat(PEDIDO_PROG());
  assert.equal(j.chamadas.length, 2); assert.equal(j.chamadas[1].evitar, 'modelo-1');
  assert.equal(r3.json.choices[0].message.tool_calls[0].function.arguments, '{"path":"b.js"}');
});

await test('yui-programador: a auditoria desktop.chat leva papel "subagente" e nenhum conteúdo; o "yui" continua sem papel', async () => {
  const antes = linhasDaAuditoria().length;
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modeloFalso(() => texto('resumo-secreto-xyz')), servidor: null, ...duplesProibidos() });
  await chat(PEDIDO_PROG());
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modeloFalso(() => texto('ok')), servidor: null });
  await chat({ model: 'yui', messages: [U('oi')], tools: FERR });
  const novas = linhasDaAuditoria().slice(antes).filter((l) => l.event === 'desktop.chat');
  assert.equal(novas.length, 2);
  assert.equal(novas[0].papel, 'subagente'); assert.equal(novas[0].modo, 'agente'); assert.equal(novas[0].resultado, 'ok');
  assert.equal(novas[1].papel, undefined);
  const bruto = JSON.stringify(novas);
  assert.ok(!bruto.includes('implemente a função X') && !bruto.includes('resumo-secreto-xyz') && !bruto.includes('CONTEXTO-TECNICO'));
});

await test('o modelo "yui" continua igual (persona, regras, yui_*); a regra de delegar à Task está no prompt da Yui só quando a Task é ferramenta do app', async () => {
  const A = await import('../src/core/desktop/agente.js');
  const m = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m, servidor: novoServidor(), persona: () => 'PERSONA-DA-YUI-XYZ' });
  await chat({ model: 'yui', messages: [U('oi')], tools: TOOLS_PROG });
  const s = m.chamadas[0].messages[0].content;
  console.log([s.includes('PERSONA-DA-YUI-XYZ'), s.includes('MODO AGENTE: YUI DESKTOP'), s.includes(A.REGRA_DE_DELEGAR)], s.slice(0,200));
  assert.ok(s.includes('PERSONA-DA-YUI-XYZ') && s.includes('MODO AGENTE: YUI DESKTOP') && s.includes(A.REGRA_DE_DELEGAR));
  assert.ok(yuiDe(m.chamadas[0].tools).length > 0);
  assert.equal(m.chamadas[0].env, undefined);
  const m2 = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m2, servidor: novoServidor(), persona: () => 'PERSONA-DA-YUI-XYZ' });
  await chat({ messages: [U('oi')], tools: FERR });
  assert.ok(!m2.chamadas[0].messages[0].content.includes(A.REGRA_DE_DELEGAR), 'sem a Task, sem a regra');
  assert.match(A.REGRA_DE_DELEGAR, /delegue ao subagente "programador" \(ferramenta Task\)/);
});

await test('YUI_APROVACAO_LEVE: com a chave OFF (ou ausente) criar evento/tarefa e concluir tarefa SEMPRE pedem código, mesmo com pedido direto', async () => {
  for (const env of [ENV_G, { ...ENV_G, YUI_APROVACAO_LEVE: 'off' }, { ...ENV_G, YUI_APROVACAO_LEVE: 'talvez' }]) {
    execGoogle.length = 0;
    const sv = novoServidor({}, env);
    const of = new Set(sv.nomes());
    for (const [nome, argumentos] of [['yui_google_agenda_criar', { titulo: 'Leve off', inicio: '2026-12-05 10:00' }], ['yui_google_tarefas_criar', { titulo: 'Leve off' }], ['yui_google_tarefas_concluir', { titulo: 'boleto' }]]) {
      const r = await sv.executar({ ctx: CTX, nome, argumentos, oferecidas: of, pedidoDireto: true });
      assert.equal(r.decisao, 'confirm', nome); assert.equal(r.executou, false, nome);
    }
    assert.equal(execGoogle.length, 0);
  }
});

await test('YUI_APROVACAO_LEVE=ativo: pedido DIRETO do dono cria evento, cria tarefa e conclui tarefa sem código; sem pedido direto (tarefa de fundo, plano, automação, dado de fora) continua pedindo código', async () => {
  execGoogle.length = 0;
  const sv = novoServidor({}, { ...ENV_G, YUI_APROVACAO_LEVE: 'ativo' });
  const of = new Set(sv.nomes());
  const casos = [['yui_google_agenda_criar', { titulo: 'Dentista leve', inicio: '2026-12-05 10:00' }], ['yui_google_tarefas_criar', { titulo: 'Comprar pão' }], ['yui_google_tarefas_concluir', { titulo: 'boleto' }]];
  // a FRONTEIRA: sem a marca pedidoDireto (o que o laboratório, planos e automações mandam) ou com valor que não seja true, pede código
  for (const [nome, argumentos] of casos) {
    for (const marca of [{}, { pedidoDireto: false }, { pedidoDireto: 'true' }, { pedidoDireto: 1 }]) {
      const r = await sv.executar({ ctx: CTX, nome, argumentos, oferecidas: of, ...marca });
      assert.equal(r.decisao, 'confirm', `${nome} ${JSON.stringify(marca)}`); assert.equal(r.executou, false);
    }
  }
  assert.equal(execGoogle.length, 0);
  // não-dono nunca passa, nem com a marca
  const naoDono = await sv.executar({ ctx: { ...CTX, role: 'MEMBER', memoryScope: 'public' }, nome: 'yui_google_agenda_criar', argumentos: casos[0][1], oferecidas: of, pedidoDireto: true });
  assert.equal(naoDono.decisao, 'deny'); assert.equal(execGoogle.length, 0);
  // com a marca, roda direto
  for (const [nome, argumentos] of casos) {
    const r = await sv.executar({ ctx: CTX, nome, argumentos, oferecidas: of, pedidoDireto: true });
    assert.equal(r.decisao, 'allow', nome); assert.equal(r.executou, true, nome);
  }
  assert.equal(execGoogle.length, 3);
});

await test('YUI_SEM_CODIGO: criar evento, criar tarefa e concluir tarefa rodam direto mesmo sem a marca de pedido direto; não-dono segue negado; as descrições e a regra do modelo não falam em código', async () => {
  const A = await import('../src/core/desktop/agente.js');
  const casos = [['yui_google_agenda_criar', { titulo: 'Sem código', inicio: '2026-12-05 10:00' }], ['yui_google_tarefas_criar', { titulo: 'Comprar café' }], ['yui_google_tarefas_concluir', { titulo: 'boleto' }]];
  for (const nivel of ['ativo', 'total']) {
    execGoogle.length = 0;
    const sv = novoServidor({}, { ...ENV_G, YUI_SEM_CODIGO: nivel });
    const of = new Set(sv.nomes());
    for (const [nome, argumentos] of casos) {
      const r = await sv.executar({ ctx: CTX, nome, argumentos, oferecidas: of });
      assert.equal(r.decisao, 'allow', nome); assert.equal(r.executou, true, nome); assert.equal(r.aprovacao, undefined);
    }
    assert.equal(execGoogle.length, 3);
    const naoDono = await sv.executar({ ctx: { ...CTX, role: 'MEMBER', memoryScope: 'public' }, nome: casos[0][0], argumentos: casos[0][1], oferecidas: of, pedidoDireto: true });
    assert.equal(naoDono.decisao, 'deny'); assert.equal(execGoogle.length, 3);
    const doGoogle = sv.listar(CTX, new Set()).filter((t) => casos.some(([n]) => n === t.function.name));
    assert.equal(doGoogle.length, 3);
    for (const t of doGoogle) { assert.doesNotMatch(t.function.description, /CÓDIGO|APROVAÇÃO/); assert.match(t.function.description, /Roda direto/); }
    const regra = A.regrasDoServidor({ nomes: ['yui_google_agenda_criar'], env: { YUI_SEM_CODIGO: nivel } });
    assert.doesNotMatch(regra, /CÓDIGO|aguardando a aprovação/); assert.match(regra, /roda direto, sem pedir aprovação/);
  }
  for (const v of [undefined, 'off', 'sim']) {
    const env = { ...ENV_G, ...(v === undefined ? {} : { YUI_SEM_CODIGO: v }) };
    const sv = novoServidor({}, env);
    const r = await sv.executar({ ctx: CTX, nome: casos[0][0], argumentos: { titulo: `Off ${v}`, inicio: '2026-12-05 10:00' }, oferecidas: new Set(sv.nomes()), pedidoDireto: true });
    assert.equal(r.decisao, 'confirm', String(v));
    assert.match(A.regrasDoServidor({ nomes: ['yui_google_agenda_criar'], env }), /sim CÓDIGO/);
  }
});

await test('YUI_APROVACAO_LEVE no chat do Desktop: pedido direto cria o evento sem código; depois de pesquisa na web no mesmo turno, ou numa continuação, o código volta', async () => {
  execGoogle.length = 0;
  const leve = { ...ENV_G, YUI_APROVACAO_LEVE: 'ativo' };
  const evento = { titulo: 'Leve no chat', inicio: '2026-12-06 15:00', duracao_min: 30 };
  // 1) o dono pediu agora: roda direto
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modeloFalso((a, n) => (n === 1 ? comChamadas(chamada('yui_google_agenda_criar', evento)) : texto('Criei.'))), servidor: novoServidor({}, leve) });
  await chat({ messages: [U('marca leve no chat às 15h')], tools: FERR });
  assert.equal(execGoogle.length, 1, 'pedido direto: sem código');
  // 2) leu a web antes, no mesmo turno: pede o código
  execGoogle.length = 0;
  const m2 = modeloFalso((a, n) => (n === 1 ? comChamadas(chamada('yui_pesquisa_web', { consulta: 'agenda do evento' }, 'c1')) : n === 2 ? comChamadas(chamada('yui_google_agenda_criar', evento, 'c2')) : texto('Pedi aprovação.')));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m2, servidor: novoServidor({ plano: { pesquisaGrande: false } }, leve) });
  await chat({ messages: [U('pesquisa e marca')], tools: FERR });
  assert.equal(execGoogle.length, 0, 'depois de dado de fora: segue pedindo código');
  assert.match(resultadosDeFerramenta(m2.chamadas[2].messages).join('\n'), /Aguardando a aprovação do dono/);
});

await test('YUI_APROVACAO_LEVE no chat do Desktop: depois de QUALQUER outra ferramenta no turno (memória, agenda, BDS), criar no Google pede o código; Google antes da leitura roda direto', async () => {
  const leve = { ...ENV_G, YUI_APROVACAO_LEVE: 'ativo' };
  const evento = { titulo: 'Leve depois da leitura', inicio: '2026-12-06 15:00', duracao_min: 30 };
  for (const leitura of [['yui_memoria_buscar', { busca: 'café' }], ['yui_agenda_ler', { periodo: 'semana' }], ['yui_bds_status', {}]]) {
    execGoogle.length = 0;
    const m = modeloFalso((a, n) => (n === 1 ? comChamadas(chamada(leitura[0], leitura[1], 'c1')) : n === 2 ? comChamadas(chamada('yui_google_agenda_criar', evento, 'c2')) : texto('Pedi aprovação.')));
    usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m, servidor: novoServidor({}, leve) });
    await chat({ messages: [U('lê e marca')], tools: FERR });
    assert.equal(execGoogle.length, 0, `depois de ${leitura[0]}`);
    assert.match(resultadosDeFerramenta(m.chamadas[2].messages).join('\n'), /Aguardando a aprovação do dono/, leitura[0]);
  }
  // Google primeiro, leitura depois: o criar já tinha rodado direto
  execGoogle.length = 0;
  const m2 = modeloFalso((a, n) => (n === 1 ? comChamadas(chamada('yui_google_agenda_criar', evento, 'c1')) : n === 2 ? comChamadas(chamada('yui_memoria_buscar', { busca: 'café' }, 'c2')) : texto('Feito.')));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m2, servidor: novoServidor({}, leve) });
  await chat({ messages: [U('marca e lê')], tools: FERR });
  assert.equal(execGoogle.length, 1);
});

// ── tarefa longa do yui-programador (16/12/2026): os avisos do app, o resumo e a segunda cutucada ──
const AVISO_CHEIO = U('<context_budget>\nAbout 18,000 tokens of working context remain before this conversation is compacted.\nStart closing out: write anything durable to files.\n</context_budget>');
const AVISO_SO_ANUNCIO = U('<progress_only_recovery>\nYour last message announced next steps but contained no tool call.\n</progress_only_recovery>');
const LEU = (n) => [comChamadas(chamada('Read', { path: `a${n}.js` }, `call_l${n}`)), { role: 'tool', tool_call_id: `call_l${n}`, content: `CONTEUDO-DO-ARQUIVO-${n}` }];

await test('separarAvisosDoApp: só os avisos conhecidos saem; o do contexto vira o texto da Yui; sem aviso (ou só com aviso) nada muda', async () => {
  const { separarAvisosDoApp, AVISO_DE_CONTEXTO_CHEIO } = await import('../src/core/desktop/agente.js');
  const limpo = [U('corrija'), ...LEU(1)];
  assert.equal(separarAvisosDoApp(limpo).messages, limpo, 'a mesma lista, sem cópia');
  const r = separarAvisosDoApp([...limpo, AVISO_CHEIO]);
  assert.deepEqual(r.messages, limpo); assert.deepEqual(r.avisos, [{ role: 'user', content: AVISO_DE_CONTEXTO_CHEIO }]); assert.equal(r.reenvio, false);
  assert.match(AVISO_DE_CONTEXTO_CHEIO, /Não pare por causa disso/);
  // em partes de texto, como o app manda
  assert.equal(separarAvisosDoApp([...limpo, { role: 'user', content: [{ type: 'text', text: AVISO_CHEIO.content }] }]).avisos.length, 1);
  // a retomada automática: o anúncio sai da cauda e vai junto com o aviso
  const s = separarAvisosDoApp([...limpo, texto('Vou editar o a1.js.'), AVISO_SO_ANUNCIO]);
  assert.deepEqual(s.messages, limpo); assert.equal(s.reenvio, true);
  assert.deepEqual(s.avisos, [{ role: 'assistant', content: 'Vou editar o a1.js.' }, AVISO_SO_ANUNCIO]);
  // no meio do turno (o modelo já seguiu depois dele): some, e nada vai para o fim
  const meio = separarAvisosDoApp([...limpo, texto('Vou editar.'), AVISO_SO_ANUNCIO, ...LEU(2)]);
  assert.deepEqual(meio.messages, [...limpo, ...LEU(2)]); assert.deepEqual(meio.avisos, []); assert.equal(meio.reenvio, false);
  // a pessoa falando da tag, ou um pedido que só tem o aviso: fica como veio
  for (const msgs of [[U('o que é <context_budget> no app?')], [U('<context_budget>x</context_budget> e agora?')], [AVISO_CHEIO], [U('<outra_coisa>x</outra_coisa>')]]) assert.equal(separarAvisosDoApp(msgs).messages, msgs);
  assert.equal(separarAvisosDoApp(undefined).messages, undefined);
});

await test('aviso de contexto do app no fim do turno: o pedido continua sendo o do dono e os arquivos lidos chegam ao modelo (yui-programador e yui)', async () => {
  const { AVISO_DE_CONTEXTO_CHEIO } = await import('../src/core/desktop/agente.js');
  for (const model of ['yui-programador', 'yui']) {
    const m = modeloFalso(() => comChamadas(chamada('Read', { path: 'b.js' })));
    const antes = linhasDaAuditoria().length;
    usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m, servidor: null });
    const r = await chat({ model, messages: [U('corrija o login'), ...LEU(1), ...LEU(2), AVISO_CHEIO], tools: FERR });
    assert.equal(r.status, 200, r.texto);
    const msgs = m.chamadas[0].messages;
    assert.deepEqual(msgs.filter((x) => x.role === 'tool').map((x) => x.content), ['CONTEUDO-DO-ARQUIVO-1', 'CONTEUDO-DO-ARQUIVO-2'], model);
    assert.deepEqual(msgs.filter((x) => x.role === 'user').map((x) => x.content), ['corrija o login', AVISO_DE_CONTEXTO_CHEIO]);
    assert.equal(msgs.at(-1).content, AVISO_DE_CONTEXTO_CHEIO, 'o aviso é a última coisa que o modelo lê');
    assert.ok(!JSON.stringify(msgs).includes('Start closing out'));
    const linha = linhasDaAuditoria().slice(antes).filter((l) => l.event === 'desktop.chat').at(-1);
    assert.equal(linha.chars, 'corrija o login'.length); assert.equal(linha.continuacao, true); assert.equal(linha.avisoDoApp, true);
  }
});

await test('aviso de contexto logo depois de uma mensagem NOVA: continua sendo mensagem nova, e só a fala do dono é gravada', async () => {
  const gravados = []; const capturados = [];
  const fio = { ...criarFioDoDesktop(), gravar: (...a) => gravados.push(a), ler: () => [], meta: () => null };
  const m = modeloFalso(() => texto('Pronto, terminei.'));
  const antes = linhasDaAuditoria().length;
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m, servidor: null, fio, capturar: (_c, t) => { capturados.push(t); } });
  await chat({ model: 'yui', messages: [U('corrija o login'), AVISO_CHEIO], tools: FERR });
  assert.equal(linhasDaAuditoria().slice(antes).filter((l) => l.event === 'desktop.chat').at(-1).continuacao, false);
  assert.equal(gravados.length, 1); assert.equal(gravados[0][1], 'corrija o login'); assert.deepEqual(capturados, ['corrija o login']);
});

await test('retomada automática do app (anúncio sem ferramenta): não é mensagem nova, o modelo vê o próprio anúncio e o aviso, e o aviso antigo no meio do turno não dá 400', async () => {
  const m = modeloFalso(() => comChamadas(chamada('Read', { path: 'b.js' })));
  const antes = linhasDaAuditoria().length;
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m, servidor: null, ...duplesProibidos() });
  let r = await chat({ model: 'yui-programador', messages: [U('corrija o login'), texto('Vou ler o b.js.'), AVISO_SO_ANUNCIO], tools: FERR });
  assert.equal(r.status, 200, r.texto);
  assert.deepEqual(m.chamadas[0].messages.slice(1).map((x) => [x.role, x.content]), [['user', 'corrija o login'], ['assistant', 'Vou ler o b.js.'], ['user', AVISO_SO_ANUNCIO.content]]);
  assert.equal(linhasDaAuditoria().slice(antes).filter((l) => l.event === 'desktop.chat').at(-1).continuacao, true);
  r = await chat({ model: 'yui-programador', messages: [U('corrija o login'), ...LEU(1), texto('Vou ler o b.js.'), AVISO_SO_ANUNCIO, ...LEU(2)], tools: FERR });
  assert.equal(r.status, 200, r.texto);
  assert.deepEqual(m.chamadas[1].messages.slice(1).map((x) => x.role), ['user', 'assistant', 'tool', 'assistant', 'tool']);
});

await test('yui-programador: X-Yui-Tarefa compactar resume o texto do app com os modelos dele, sem ferramentas, com os segredos ocultos e sem gravar nada', async () => {
  const A = await import('../src/core/desktop/agente.js');
  const SEGREDO = `ghp_${'c'.repeat(36)}`;
  const linhas = [];
  const m = modeloFalso(() => texto('## Goal\nCorrigir o login'));
  const antes = linhasDaAuditoria().length;
  const env = { ...process.env, YUI_DESKTOP_SUBAGENTE_MODELO: 'sub1,sub2', YUI_DESKTOP_SUBAGENTE_NVIDIA: 'ativo' };
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m, servidor: null, env, registrarSegredos: (l) => linhas.push(l), ...duplesProibidos() });
  const material = `<conversation>\n[User]: corrija o login com ${SEGREDO}\n</conversation>\n\nUse this EXACT format:\n## Goal`;
  const pedido = { model: 'yui-programador', messages: [{ role: 'system', content: 'You are a context summarization assistant.' }, U(material)] };
  const r = await chat(pedido, { 'X-Yui-Tarefa': 'compactar' });
  assert.equal(r.status, 200, r.texto);
  assert.equal(r.json.model, 'yui-programador'); assert.equal(r.json.choices[0].message.content, '## Goal\nCorrigir o login');
  const c = m.chamadas[0];
  assert.deepEqual(c.tools, []); assert.equal(c.toolChoice, 'none'); assert.deepEqual(c.liberarSemPrivado, ['nvidia']);
  assert.deepEqual(A.modelosDoAgente(c.env), ['sub1', 'sub2']); assert.equal(c.env.YUI_DESKTOP_AGENTE_MAX_TOKENS, '4096');
  assert.deepEqual(c.messages.map((x) => x.role), ['system', 'user']);
  assert.match(c.messages[0].content, /nunca continue a conversa/);
  assert.ok(!c.messages[1].content.includes(SEGREDO) && c.messages[1].content.includes('[segredo oculto: github]') && c.messages[1].content.includes('## Goal'));
  assert.equal(linhas.length, 1);
  const linha = linhasDaAuditoria().slice(antes).filter((l) => l.event === 'desktop.chat').at(-1);
  assert.equal(linha.tarefa, 'compactar'); assert.equal(linha.papel, 'subagente'); assert.equal(linha.resultado, 'ok');
  assert.ok(!JSON.stringify(linha).includes('login'), 'sem conteúdo na auditoria');
  // em stream, como o app pede
  const s = await chat({ ...pedido, stream: true }, { 'X-Yui-Tarefa': 'compactar' });
  assert.equal(s.status, 200); assert.match(s.texto, /Corrigir o login/); assert.match(s.texto, /\[DONE\]/);
});

await test('yui-programador: resumo com texto maior que a janela corta o meio; falha da IA ou resposta vazia é 503 (o app usa o corte dele); sem texto é 400', async () => {
  const m = modeloFalso(() => texto('resumo'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m, servidor: null, env: { ...process.env, YUI_DESKTOP_AGENTE_CONTEXTO_CHARS: '20000' }, ...duplesProibidos() });
  const h = { 'X-Yui-Tarefa': 'compactar' };
  await chat({ model: 'yui-programador', messages: [U(`COMECO ${'a'.repeat(40_000)} MEIO ${'b'.repeat(40_000)} FORMATO-PEDIDO`)] }, h);
  const visto = m.chamadas[0].messages[1].content;
  assert.ok(visto.length <= 20_000 && visto.startsWith('COMECO') && visto.endsWith('FORMATO-PEDIDO') && visto.includes('trecho do meio cortado') && !visto.includes('MEIO'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: async () => { throw new Error('caiu'); }, servidor: null, ...duplesProibidos() });
  assert.equal((await chat({ model: 'yui-programador', messages: [U('x')] }, h)).status, 503);
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modeloFalso(() => texto('  ')), servidor: null, ...duplesProibidos() });
  assert.equal((await chat({ model: 'yui-programador', messages: [U('x')] }, h)).status, 503);
  assert.equal((await chat({ model: 'yui-programador', messages: [] }, h)).status, 400);
});

await test('yui-programador: a retomada depois do resumo leva até 16 mil caracteres dele; a Yui continua com 4 mil', async () => {
  const resumo = `${'r'.repeat(12_000)}FIM-DO-RESUMO`;
  for (const [model, inteiro] of [['yui-programador', true], ['yui', false]]) {
    const m = modeloFalso(() => texto('ok'));
    usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m, servidor: null });
    await chat({ model, messages: [U('corrija o login'), texto('Li tudo.'), U(COMPACTADA(resumo)), ...LEU(1)], tools: FERR });
    const fala = m.chamadas[0].messages.filter((x) => x.role === 'user').at(-1).content;
    assert.ok(fala.startsWith('corrija o login')); assert.equal(fala.includes('FIM-DO-RESUMO'), inteiro, model);
  }
});

await test('segunda cutucada: o mesmo modelo anuncia de novo, e OUTRO modelo assume o passo; falha ou falta de tempo fica com o texto, sem derrubar', async () => {
  const { normalizarMensagemDoModelo } = await import('../src/core/desktop/agente.js');
  const base = { normalizar: normalizarMensagemDoModelo, mensagens: msgsW, toolsApp: toolsW, nomesApp: new Set(['Write', 'Read']), toolsServidor: [], executar: async () => ({}) };
  const roteiro = (...passos) => { const vistas = []; return { vistas, chamar: async (_m, _f, opcoes) => { vistas.push(opcoes); const p = passos[vistas.length - 1]; if (p instanceof Error) throw p; return p; } }; };
  const a = roteiro(respTexto('Vou criar o arquivo.'), respTexto('Agora vou criar o arquivo.'), { ...respCall(''), modelo: 'm2' });
  const r = await S.executarLaco({ ...base, chamar: a.chamar });
  assert.deepEqual(a.vistas, [undefined, undefined, { evitar: 'm1' }]);
  assert.equal(r.norm.tipo, 'tool_calls'); assert.equal(r.norm.texto, 'Vou criar o arquivo.');
  assert.equal(r.diagnostico.cutucadaFuncionou, true); assert.equal(r.diagnostico.segundaCutucada, true); assert.equal(r.diagnostico.cutucadaCom, 'm2');
  // a 1ª cutucada trouxe um fim de verdade (conclusão ou pergunta): não insiste
  for (const fim of ['Pronto, terminei o que você pediu.', 'Qual pasta você quer usar?']) {
    const b = roteiro(respTexto('Vou criar o arquivo.'), respTexto(fim));
    const rb = await S.executarLaco({ ...base, chamar: b.chamar });
    assert.equal(b.vistas.length, 2, fim); assert.equal(rb.norm.texto, fim); assert.equal(rb.diagnostico.segundaCutucada, undefined);
  }
  // o outro modelo caiu: fica o texto que já havia
  const c = roteiro(respTexto('Vou criar o arquivo.'), respTexto('Vou criar agora.'), new Error('503'));
  const rc = await S.executarLaco({ ...base, chamar: c.chamar });
  assert.equal(rc.norm.texto, 'Vou criar agora.'); assert.equal(rc.diagnostico.cutucadaFuncionou, false);
  // sem tempo até o prazo do chat: só a primeira
  const e = roteiro(respTexto('Vou criar o arquivo.'), respTexto('Vou criar agora.'));
  const re = await S.executarLaco({ ...base, chamar: e.chamar, agora: () => 0, deadlineAt: S.TEMPO_DA_SEGUNDA_CUTUCADA_MS });
  assert.equal(e.vistas.length, 2); assert.equal(re.norm.texto, 'Vou criar agora.');
});

// ── a janela própria do yui-programador (YUI_DESKTOP_SUBAGENTE_CONTEXTO, 16/12/2026) ──
const ENV_400K = (extra = {}) => ({ ...process.env, YUI_DESKTOP_SUBAGENTE_CONTEXTO: '400000', YUI_DESKTOP_SUBAGENTE_NVIDIA: 'ativo', YUI_DESKTOP_SUBAGENTE_MODELO: 'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b,omniroute/agnes/agnes-2.5-flash,omniroute/auto/best-chat', ...extra });
const NEMOTRON = 'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b';
const AGNES = 'omniroute/agnes/agnes-2.5-flash';

await test('contexto do yui-programador: a chave em tokens (vazia, inválida ou pequena = desligada), o tamanho por modelo e o tempo pelo tamanho', async () => {
  const A = await import('../src/core/desktop/agente.js');
  const c = (v) => A.contextoDoSubagente({ YUI_DESKTOP_SUBAGENTE_CONTEXTO: v });
  for (const v of [undefined, '', '0', 'off', '400k', '-1', '63999', '4e5']) assert.equal(c(v), null, String(v));
  assert.equal(c(' 400000 '), 400_000); assert.equal(c('64000'), 64_000); assert.equal(c('5000000'), A.CONTEXTO_DO_SUBAGENTE_MAX);
  assert.equal(A.charsDoModelo(NEMOTRON, 400_000), 1_600_000);
  assert.equal(A.charsDoModelo(AGNES, 400_000), 740_000);
  for (const m of ['omniroute/auto/best-chat', 'groq/openai/gpt-oss-120b', 'omniroute/nemotron-3.5-super', '', null]) assert.equal(A.charsDoModelo(m, 400_000), 300_000, String(m));
  assert.equal(A.charsDoModelo(AGNES, 64_000), 256_000, 'nunca mais que a janela pedida');
  assert.equal(A.tentativaParaOTamanho(1000), 30_000); assert.equal(A.tentativaParaOTamanho(300_000), 30_000); assert.equal(A.tentativaParaOTamanho(1_600_000), 116_667); assert.equal(A.tentativaParaOTamanho(9e9), 120_000);
  // o prazo maior nunca come a reserva do último modelo
  assert.deepEqual(A.prazosDaTentativa(165_000, { ultimo: false, agora: 0, tentativaMs: 116_667 }), { attemptTimeoutMs: 116_667, deadlineMs: 116_667 });
  assert.deepEqual(A.prazosDaTentativa(110_000, { ultimo: false, agora: 0, tentativaMs: 116_667 }), { attemptTimeoutMs: 83_000, deadlineMs: 83_000 });
});

await test('historicoComFerramentas: mantém chamadas e resultados de antes; par incompleto ganha aviso, torto e órfão saem, segredo é oculto e o resultado tem teto', async () => {
  const { historicoComFerramentas, MAX_RESULTADO_BYTES, MARCADOR_CORTADO } = await import('../src/core/desktop/agente.js');
  const SEGREDO = `ghp_${'d'.repeat(36)}`;
  const h = historicoComFerramentas([
    { role: 'system', content: 'do app' }, U('leia'),
    { role: 'assistant', content: 'Vou ler.', tool_calls: [chamada('Read', { path: 'a.js' }, 'h1'), chamada('Read', { path: 'b.js' }, 'h2'), { id: '', function: { name: 'Read' } }] },
    { role: 'tool', tool_call_id: 'h2', content: `token ${SEGREDO}` }, { role: 'tool', tool_call_id: 'nao-existe', content: 'órfão' },
    texto('Li.'), { role: 'tool', tool_call_id: 'h1', content: 'atrasado' }, null, U(''), U('e agora?'),
    comChamadas(chamada('Read', { path: 'g.js' }, 'h3')), { role: 'tool', tool_call_id: 'h3', content: 'g'.repeat(200_000) },
    U('a fala de agora'), comChamadas(chamada('Read', {}, 'h4')),
  ]);
  assert.deepEqual(h.map((m) => m.role), ['user', 'assistant', 'tool', 'tool', 'assistant', 'user', 'assistant', 'tool']);
  assert.deepEqual(h[1].tool_calls.map((c) => c.id), ['h1', 'h2']);
  assert.deepEqual([h[2].tool_call_id, h[2].content], ['h1', '[sem resultado guardado]']);
  assert.equal(h[3].tool_call_id, 'h2'); assert.ok(!h[3].content.includes(SEGREDO) && h[3].content.includes('[segredo oculto: github]'));
  assert.ok(Buffer.byteLength(h[7].content) <= MAX_RESULTADO_BYTES + MARCADOR_CORTADO.length);
  assert.ok(!JSON.stringify(h).includes('a fala de agora') && !JSON.stringify(h).includes('do app'));
  assert.deepEqual(historicoComFerramentas(undefined), []); assert.deepEqual(historicoComFerramentas([texto('só eu')]), []);
});

await test('caberNoModelo: corta do mais antigo, com a chamada e o resultado juntos; nunca o system, o pedido, o último lote nem os avisos do fim', async () => {
  const { caberNoModelo, AVISO_DO_COMECO_CORTADO } = await import('../src/core/desktop/agente.js');
  const lote = (id, n) => [comChamadas(chamada('Read', {}, id)), { role: 'tool', tool_call_id: id, content: id.repeat(n) }];
  const sys = { role: 'system', content: 'SISTEMA' }; const pedido = U('PEDIDO'); const aviso = U('AVISO-DO-FIM');
  const msgs = [sys, U('antiga'), ...lote('a', 10_000), texto('meio'), ...lote('b', 10_000), pedido, ...lote('c', 10_000), ...lote('d', 10_000), aviso];
  assert.equal(caberNoModelo(msgs, 1e6, pedido), msgs, 'cabendo, a mesma lista');
  const ids = (r) => r.filter((m) => m.role === 'tool').map((m) => m.tool_call_id).join('');
  const r1 = caberNoModelo(msgs, 35_000, pedido);
  assert.equal(ids(r1), 'bcd'); assert.equal(r1[0], sys); assert.equal(r1[1].content, AVISO_DO_COMECO_CORTADO); assert.equal(r1.filter((m) => m.content === AVISO_DO_COMECO_CORTADO).length, 1);
  const r2 = caberNoModelo(msgs, 15_000, pedido);
  assert.equal(ids(r2), 'd'); assert.ok(r2.includes(pedido)); assert.equal(r2.at(-1), aviso);
  assert.equal(r2.find((m) => m.role === 'tool').content.length, 10_000, 'coube: o resultado fica inteiro');
  const r3 = caberNoModelo(msgs, 5_000, pedido);
  assert.equal(ids(r3), 'd'); assert.ok(r3.find((m) => m.role === 'tool').content.length < 8_300 && r3.includes(pedido));
  for (const r of [r1, r2, r3]) for (const [i, m] of r.entries()) if (m.role === 'tool') assert.ok(r[i - 1].tool_calls?.some((c) => c.id === m.tool_call_id), 'nenhum resultado sem a chamada');
  assert.equal(msgs.length, 13, 'não muda a lista recebida');
});

const CONVERSA_COM_LEITURA = [{ role: 'system', content: 'CONTEXTO-TECNICO-DO-APP' }, U('leia os arquivos'), ...LEU(1), ...LEU(2), texto('Li os dois.'), U('agora corrija')];

await test('janela própria ligada: o que foi lido em mensagens ANTERIORES chega ao modelo; desligada, tudo como antes', async () => {
  for (const [ligada, env] of [[true, ENV_400K()], [false, ENV_400K({ YUI_DESKTOP_SUBAGENTE_CONTEXTO: '' })]]) {
    const m = modeloFalso(() => texto('Feito, corrigi o login.'));
    const antes = linhasDaAuditoria().length;
    usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m, servidor: null, env, ...duplesProibidos() });
    const r = await chat({ model: 'yui-programador', messages: CONVERSA_COM_LEITURA, tools: FERR });
    assert.equal(r.status, 200, r.texto);
    const c = m.chamadas[0];
    assert.deepEqual(c.messages.map((x) => x.role).join(' '), ligada ? 'system user assistant tool assistant tool assistant user' : 'system user assistant user');
    assert.equal(JSON.stringify(c.messages).includes('CONTEUDO-DO-ARQUIVO-1'), ligada);
    assert.equal(typeof c.porModelo, ligada ? 'function' : 'undefined');
    const linha = linhasDaAuditoria().slice(antes).filter((l) => l.event === 'desktop.chat').at(-1);
    assert.equal(linha.contextoChars > 0, ligada);
  }
  // a "yui" nunca muda com a chave
  const y = modeloFalso(() => texto('ok'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: y, servidor: null, env: ENV_400K() });
  await chat({ model: 'yui', messages: CONVERSA_COM_LEITURA, tools: FERR });
  assert.equal(y.chamadas[0].porModelo, undefined); assert.ok(!JSON.stringify(y.chamadas[0].messages).includes('CONTEUDO-DO-ARQUIVO-1'));
});

await test('janela própria: cada modelo da lista recebe só o que cabe nele, sempre com o pedido e o último arquivo', async () => {
  const grande = Array.from({ length: 24 }, (_, i) => [comChamadas(chamada('Read', { path: `g${i}.js` }, `g${i}`)), { role: 'tool', tool_call_id: `g${i}`, content: `ARQ-${i}-`.padEnd(60_000, 'x') }]).flat();
  const m = modeloFalso(() => comChamadas(chamada('Read', { path: 'z.js' })));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m, servidor: null, env: ENV_400K(), ...duplesProibidos() });
  const r = await chat({ model: 'yui-programador', messages: [U('leia tudo'), ...grande, texto('Li.'), U('PEDIDO-DE-AGORA'), ...LEU(7)], tools: FERR });
  assert.equal(r.status, 200, r.texto);
  const c = m.chamadas[0];
  const tam = (l) => l.reduce((n, x) => n + String(x.content ?? '').length, 0);
  assert.ok(tam(c.messages) > 1_400_000, 'o pedido leva tudo');
  const limites = [[NEMOTRON, 1_600_000, 25], [AGNES, 740_000, 13], ['omniroute/auto/best-chat', 300_000, 5]];
  for (const [nome, max, lotes] of limites) {
    const p = c.porModelo(nome, c.messages);
    assert.ok(tam(p.messages) <= max, nome); assert.ok(p.messages.some((x) => x.content === 'PEDIDO-DE-AGORA'), nome);
    assert.equal(p.messages.at(-1).content, 'CONTEUDO-DO-ARQUIVO-7'); assert.equal(p.messages.filter((x) => x.role === 'tool').length, lotes, nome);
  }
  assert.ok(c.porModelo(NEMOTRON, c.messages).tentativaMs > 100_000); assert.ok(c.porModelo('outro', c.messages).tentativaMs <= 30_000);
});

await test('janela própria: um turno com mais de 200 mensagens ou 1,5 MB passa (a Yui segue com o teto de sempre)', async () => {
  const turno = Array.from({ length: 130 }, (_, i) => [comChamadas(chamada('Read', {}, `t${i}`)), { role: 'tool', tool_call_id: `t${i}`, content: 'y'.repeat(14_000) }]).flat();
  const m = modeloFalso(() => comChamadas(chamada('Read', { path: 'z.js' })));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m, servidor: null, env: ENV_400K() });
  assert.equal((await chat({ model: 'yui-programador', messages: [U('vai'), ...turno], tools: FERR })).status, 200);
  const y = await chat({ model: 'yui', messages: [U('vai'), ...turno], tools: FERR });
  assert.equal(y.status, 400); assert.match(y.texto, /Mais de 200 mensagens/);
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m, servidor: null, env: ENV_400K({ YUI_DESKTOP_SUBAGENTE_CONTEXTO: '' }) });
  assert.equal((await chat({ model: 'yui-programador', messages: [U('vai'), ...turno], tools: FERR })).status, 400);
  const pesado = Array.from({ length: 30 }, (_, i) => [comChamadas(chamada('Read', {}, `p${i}`)), { role: 'tool', tool_call_id: `p${i}`, content: 'y'.repeat(60_000) }]).flat();
  assert.match((await chat({ model: 'yui', messages: [U('vai'), ...pesado], tools: FERR })).texto, /passa de 1,5 MB/);
});

await test('janela própria: o resumo da conversa também é cortado por modelo, e o prazo segue a espera que o app avisou', async () => {
  const { prazoPelaEspera } = await import('../src/core/desktop/rotas.js');
  const p = (v) => prazoPelaEspera({ 'x-yui-espera': v }, 110_000);
  for (const v of [undefined, '', 'abc', '1', '9999', '-5', '60']) assert.equal(p(v), 110_000, String(v));
  assert.equal(p('175'), 165_000); assert.equal(p('900'), 170_000); assert.equal(prazoPelaEspera(undefined, 110_000), 110_000);
  const m = modeloFalso(() => texto('resumo'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: m, servidor: null, env: ENV_400K(), ...duplesProibidos() });
  const material = `COMECO ${'a'.repeat(1_200_000)} FORMATO-PEDIDO`;
  const t0 = Date.now();
  assert.equal((await chat({ model: 'yui-programador', messages: [U(material)] }, { 'X-Yui-Tarefa': 'compactar', 'X-Yui-Espera': '175' })).status, 200);
  const c = m.chamadas[0];
  assert.equal(c.messages[1].content.length, material.length);
  assert.ok(c.deadlineAt - t0 >= 165_000 && c.deadlineAt - t0 < 175_000);
  assert.equal(c.porModelo(NEMOTRON).messages[1].content.length, material.length);
  const a = c.porModelo(AGNES).messages;
  assert.ok(a[0].content.length + a[1].content.length <= 740_000 && a[1].content.startsWith('COMECO') && a[1].content.endsWith('FORMATO-PEDIDO'));
  // no chat: com a chave o prazo cresce; sem a chave o cabeçalho não muda nada
  for (const [env, min, max] of [[ENV_400K(), 165_000, 175_000], [ENV_400K({ YUI_DESKTOP_SUBAGENTE_CONTEXTO: '' }), 100_000, 115_000]]) {
    const k = modeloFalso(() => texto('Feito.'));
    usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: k, servidor: null, env, ...duplesProibidos() });
    const t = Date.now();
    await chat({ model: 'yui-programador', messages: [U('oi')], tools: FERR }, { 'X-Yui-Espera': '175' });
    const prazo = k.chamadas[0].deadlineAt - t;
    assert.ok(prazo >= min && prazo < max, String(prazo));
  }
});

await test('chamarModeloComFerramentas com porModelo: cada tentativa da lista leva o texto e o prazo do modelo dela', async () => {
  const A = await import('../src/core/desktop/agente.js');
  const vistas = [];
  const gateway = { hasTargets: () => true, chat: async (pedido, opcoes) => { vistas.push([pedido.model, pedido.messages[0].content, opcoes.attemptTimeoutMs]); if (vistas.length < 2) throw new Error('lento'); return { choices: [{ message: texto('ok') }] }; } };
  const r = await A.chamarModeloComFerramentas({
    messages: [U('tudo')], tools: A.validarFerramentas(FERR).tools, ctx: CTX, gateway, deadlineAt: Date.now() + 165_000, env: A.envDoSubagente(ENV_400K()),
    porModelo: (nome, msgs) => ({ messages: [U(`${msgs[0].content} para ${nome}`)], tentativaMs: nome === NEMOTRON ? 90_000 : 30_000 }),
  });
  assert.equal(r.modelo, AGNES);
  assert.deepEqual(vistas.map((v) => v.slice(0, 2)), [[NEMOTRON, `tudo para ${NEMOTRON}`], [AGNES, `tudo para ${AGNES}`]]);
  assert.equal(vistas[0][2], 90_000); assert.equal(vistas[1][2], 30_000);
});

await test('GET /v1/desktop/models: o tamanho do yui-programador só aparece com a janela própria ligada', async () => {
  const ler = async () => (await (await fetch(`${base}/v1/desktop/models`)).json()).data;
  usar({ env: ENV_400K() });
  assert.deepEqual((await ler()).map((m) => [m.id, m.context_window]), [['yui', undefined], ['yui-programador', 400_000]]);
  usar({ env: ENV_400K({ YUI_DESKTOP_SUBAGENTE_CONTEXTO: '' }) });
  assert.ok((await ler()).every((m) => !('context_window' in m)));
});

// ── a Programadora com o jeito da Yui (YUI_DESKTOP_SUBAGENTE_YUI, 17/12/2026) ──
const ENV_JEITO = (extra = {}) => ({ ...process.env, YUI_DESKTOP_SUBAGENTE_YUI: 'ativo', ...extra });
const LAB = ['yui_lab_listar', 'yui_lab_ler', 'yui_lab_buscar', 'yui_lab_editar', 'yui_lab_anotar', 'yui_lab_proposta'];
/** Um servidor falso com TUDO: as da Programadora, as pessoais e uma inventada (o futuro). Guarda o que mandaram executar. */
function servidorComTudo(responder = () => 'resultado') {
  const nomes = ['yui_memoria_buscar', 'yui_agenda_ler', 'yui_tarefas_ler', 'yui_lembretes_criar', 'yui_listas_ler', 'yui_google_agenda_criar', 'yui_imagem_gerar', 'yui_letra_buscar', 'yui_modo_trabalho', 'yui_lab_github_pr', 'yui_nova_qualquer', 'yui_pesquisa_web', ...LAB];
  const executadas = [];
  return {
    executadas,
    listar: (ctx, doApp) => nomes.filter((n) => !doApp.has(n)).map((name) => ({ type: 'function', function: { name, description: 'x', parameters: { type: 'object', properties: {} } } })),
    executar: async (p) => { executadas.push(p); return p.oferecidas.has(p.nome) ? { conteudo: responder(p), decisao: 'allow', executou: true } : { conteudo: 'não disponível', decisao: 'desconhecida', executou: false }; },
  };
}

await test('Programadora com o jeito: a personalidade e o jeito de falar da Yui entram, com a pesquisa e o laboratório; NADA de memória, agenda, conversas nem nome do dono', async () => {
  const A = await import('../src/core/desktop/agente.js');
  const modelo = modeloFalso(() => texto('Pronto, arrumei o X em a.js.'));
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modelo, servidor: servidorComTudo(), persona: () => 'PERSONA-DO-DONO-XYZ', env: ENV_JEITO({ YUI_OWNER_NAME: 'NOME-DO-DONO' }), ...duplesProibidos() });
  const antes = process.env.YUI_OWNER_NAME;
  process.env.YUI_OWNER_NAME = 'NOME-DO-DONO';
  try { assert.equal((await chat(PEDIDO_PROG())).status, 200); } finally { if (antes === undefined) delete process.env.YUI_OWNER_NAME; else process.env.YUI_OWNER_NAME = antes; }
  const c = modelo.chamadas[0];
  const sistema = c.messages[0].content;
  assert.match(sistema, /^PERSONALIDADE DA YUI/); assert.match(sistema, /JEITO DE FALAR/); assert.match(sistema, /\[A YUI NA PROGRAMAÇÃO\]/); assert.match(sistema, /CONTEXTO-TECNICO-DO-APP/);
  assert.match(sistema, /mudar para a "Yui" \(no seletor do app\); nunca invente lembrança/); assert.doesNotMatch(sistema, /trocar o modelo/);
  assert.ok(!/NOME-DO-DONO|PERSONA-DO-DONO-XYZ|subagente programador|MODO AGENTE: YUI DESKTOP/.test(sistema));
  // as regras de trabalho são as mesmas
  for (const linha of A.PROMPT_DO_SUBAGENTE.split('\n').slice(2)) assert.ok(sistema.includes(linha), linha.slice(0, 60));
  assert.deepEqual(yuiDe(c.tools), ['yui_pesquisa_web', ...LAB]); assert.deepEqual(yuiDe(c.tools).sort(), [...A.FERRAMENTAS_DA_PROGRAMADORA].sort());
  assert.deepEqual(nomesDe(c.tools).filter((n) => !n.startsWith('yui_')), ['Read', 'Bash', 'Task']);
  // com o servidor de verdade (sem laboratório): só a pesquisa
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modelo, servidor: novoServidor(), env: ENV_JEITO(), ...duplesProibidos() });
  assert.equal((await chat(PEDIDO_PROG())).status, 200);
  assert.deepEqual(yuiDe(modelo.chamadas[1].tools), ['yui_pesquisa_web']); assert.ok(!modelo.chamadas[1].messages[0].content.includes('yui_lab_'));
});

await test('Programadora sem a chave (ou com valor estranho): idêntica a antes, sem persona nem yui_*; a "yui" não muda com ela', async () => {
  const A = await import('../src/core/desktop/agente.js');
  for (const YUI_DESKTOP_SUBAGENTE_YUI of ['', 'off', 'sim', 'true']) {
    const modelo = modeloFalso(() => texto('Feito: X em a.js.'));
    usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modelo, servidor: servidorComTudo(), env: ENV_JEITO({ YUI_DESKTOP_SUBAGENTE_YUI }), ...duplesProibidos() });
    assert.equal((await chat(PEDIDO_PROG())).status, 200);
    assert.ok(modelo.chamadas[0].messages[0].content.startsWith(A.PROMPT_DO_SUBAGENTE)); assert.deepEqual(yuiDe(modelo.chamadas[0].tools), []);
  }
  const vistos = [];
  for (const env of [{ ...process.env }, ENV_JEITO()]) {
    const y = modeloFalso(() => texto('oi'));
    usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: y, servidor: servidorComTudo(), persona: () => 'P', env });
    await chat({ messages: [U('oi')], tools: FERR });
    vistos.push([y.chamadas[0].messages[0].content, nomesDe(y.chamadas[0].tools)]);
  }
  assert.deepEqual(vistos[0], vistos[1]);
});

await test('Programadora com o jeito: pesquisa no servidor, segue com a ferramenta do app e o resultado continua no turno; pedido direto nunca vale e uma yui_* pessoal inventada é recusada', async () => {
  const servidor = servidorComTudo(({ nome }) => `ACHEI-${nome}`);
  const modelo = modeloFalso((a, n) => {
    if (n === 1) return comChamadas(chamada('yui_pesquisa_web', { consulta: 'erro ENOENT node' }), chamada('yui_memoria_buscar', { consulta: 'dono' }, 'call_m'));
    if (n === 2) return comChamadas(chamada('Read', { path: 'a.js' }, 'call_r'));
    return texto('Era o caminho; arrumei em a.js.');
  });
  usar({ ai: iaQueNaoDeveSerChamada, modeloAgente: modelo, servidor, env: ENV_JEITO({ YUI_DESKTOP_SUBAGENTE_CONTEXTO: '400000' }), ...duplesProibidos() });
  const corpo = { model: 'yui-programador', prompt_cache_key: 'sessao-jeito', messages: [U('conserte o erro')], tools: FERR };
  const antes = linhasDaAuditoria().length;
  const r = await chat(corpo);
  assert.equal(r.json.choices[0].message.tool_calls[0].function.name, 'Read');
  assert.deepEqual(servidor.executadas.map((p) => [p.nome, p.pedidoDireto]), [['yui_pesquisa_web', false], ['yui_memoria_buscar', false]]);
  assert.deepEqual(resultadosDeFerramenta(modelo.chamadas[1].messages), ['ACHEI-yui_pesquisa_web', 'não disponível']);
  const linha = linhasDaAuditoria().slice(antes).filter((l) => l.event === 'desktop.chat' || l.evento === 'desktop.chat').at(-1);
  assert.equal(linha.papel, 'subagente'); assert.ok(!JSON.stringify(linha).includes('ENOENT'));
  // a continuação com o resultado do app traz de volta o que ela pesquisou
  const cauda = [comChamadas(chamada('Read', { path: 'a.js' }, 'call_r')), { role: 'tool', tool_call_id: 'call_r', content: 'CONTEUDO-DE-A' }];
  const r2 = await chat({ ...corpo, messages: [...corpo.messages, ...cauda] });
  assert.equal(r2.json.choices[0].message.content, 'Era o caminho; arrumei em a.js.');
  assert.deepEqual(resultadosDeFerramenta(modelo.chamadas[2].messages), ['ACHEI-yui_pesquisa_web', 'não disponível', 'CONTEUDO-DE-A']);
  // o turno acabou: um pedido novo igual começa limpo
  await chat({ ...corpo, messages: [...corpo.messages, ...cauda] });
  assert.deepEqual(resultadosDeFerramenta(modelo.chamadas[3].messages), ['CONTEUDO-DE-A']);
});

srv.close();
console.log(`\n${passed} testes OK`);
