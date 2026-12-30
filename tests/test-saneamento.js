// SANEAMENTO: defeitos de conversa achados em revisão, cada um preso por um teste com a frase que falhava.
//  resposta cortada (rótulo de raciocínio e aspas); "minhas tarefas" e "o que tenho pra hoje?" no Google; objetivos que só são anotados; senha na memória;
//  "amanhã de manhã", "segunda parcela" e "adia para 15h"; "das 14 às 16" na agenda; pergunta no meio de outra pergunta.
// Sem rede, sem Discord, sem IA: pasta temporária, relógio fixo. Execução: npm run test:saneamento   (node tests/test-saneamento.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const repoRoot = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-saneamento-'));
const DONO = '111111111111111111';
const OUTRO = '222222222222222222';
for (const k of Object.keys(process.env)) if (/^(?:YUI_|AI_|GROQ_|GEMINI_|GOOGLE_)/.test(k)) delete process.env[k];
Object.assign(process.env, {
  DATABASE_DIR: path.join(tmp, 'db'), YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_REMINDERS_FILE: path.join(tmp, 'lembretes.json'), YUI_FACHADA_LOG: path.join(tmp, 'fachada.jsonl'),
  YUI_OWNER_ID: DONO, YUI_MEMORY_ENABLED: 'true', YUI_ALERTS: 'false', LOG_LEVEL: 'error', YUI_FUSO: 'America/Cuiaba',
});
fs.mkdirSync(path.join(tmp, 'db'), { recursive: true });

const imp = (rel) => import(pathToFileURL(path.join(repoRoot, rel)).href);
const { stripThinking } = await imp('src/core/ai/limpezaResposta.js');
const { parseWhen } = await imp('src/reminders/when.js');
const { parseReminderRequest, routeReminders } = await imp('src/reminders/assistant.js');
const { createReminderStore } = await imp('src/reminders/store.js');
const { createMorningComposer } = await imp('src/reminders/service.js');
const { lerPedidoDeAgenda, separarFaixa } = await imp('src/integrations/google/pedidoDeAgenda.js');
const { classificarPedido } = await imp('src/integrations/google/intencao.js');
const { criarComandos, reconhecerComando } = await imp('src/core/tarefas/comandos.js');
const { abrirStoreDeTarefas, fecharStoreDeTarefas } = await imp('src/core/tarefas/store.js');
const { iniciarTarefas } = await imp('src/core/tarefas/servico.js');
const { definirPortaDeTarefas } = await imp('src/core/tarefas/porta.js');
const { registroPadrao } = await imp('src/core/runtime/registro.js');
const { parseListRequest } = await imp('src/handlers/listAssistant.js');
const { preRotaDoApp } = await imp('src/core/api/preRotas.js');
const { criarFaseD } = await imp('src/core/orquestracao/acoesLocais.js');
const { createApprovalManager } = await imp('src/core/security/approvalManager.js');
const { ehCredencial, AVISO_CREDENCIAL } = await imp('src/core/memory/v2/politica.js');
const { initMemory, memory } = await imp('src/core/index.js');
const { buildContext } = await imp('src/core/permissions.js');
const adapter = await imp('src/core/discordAdapter.js');

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (err) { failures.push(name); console.log(`  FALHA ${name}\n       ${String(err?.stack ?? err).slice(0, 700)}`); }
}
const section = (t) => console.log(`\n${t}`);
/** Uma hora do dia 10/12/2026 (quinta) no relógio do dono (Cuiabá, UTC-4). */
const em = (hora, dia = 10) => new Date(Date.UTC(2026, 11, dia, hora + 4));
const iso = (dia, hora, min = 0) => new Date(Date.UTC(2026, 11, dia, hora + 4, min)).toISOString();
const lido = (frase, agora = em(6)) => { const r = parseReminderRequest(frase, agora); return { acao: r?.action, texto: r?.text, at: r?.at instanceof Date ? r.at.toISOString() : r?.at }; };

// ─────────────────────────────────────────────────────────────────────────────────────────────
section('1. Resposta que saía cortada');
await test('palavra que só COMEÇA como um rótulo de raciocínio não corta a resposta (planta, pensamentos, planejamento)', () => {
  for (const t of [
    'Planta de sol precisa de luz.\nRega dia sim, dia não.', 'Planejamento da semana:\n- segunda: treino\n- terça: descanso', 'Planos para hoje:\n1. café\n2. código',
    'Pensamentos positivos ajudam.\nMas terapia ajuda mais.', 'Pensamento do dia: vai dar certo.\nSempre dá.', 'Raciocínio lógico se treina.\nComeça por charadas.', 'Thoughtful significa atencioso.\nEntendeu?', 'Plano B: pizza.\nPlano A era salada.',
  ]) assert.equal(stripThinking(t), t);
});
await test('"Planejamento: ..." é resposta; só é raciocínio quando vem um "Resposta: ..." depois', () => {
  const t = 'Planejamento: segunda treino\nterça descanso';
  assert.equal(stripThinking(t), t);
  assert.equal(stripThinking('Planejamento: usar a tabela\nResposta: segunda treino'), 'segunda treino');
});
await test('o rótulo de verdade (palavra inteira e dois-pontos) continua saindo', () => {
  assert.equal(stripThinking('Pensamento: deixa eu ver\nOi, tudo bem?'), 'Oi, tudo bem?');
  assert.equal(stripThinking('**Raciocínio:** somar\nResposta: 4'), '4');
  assert.equal(stripThinking('(thinking): hmm\nOi!'), 'Oi!');
  assert.equal(stripThinking('Thinking process: soma\nSão 4.'), 'São 4.');
});
await test('aspas no começo só saem quando envolvem a resposta inteira', () => {
  for (const t of ['"Duna" é um filme ótimo.', '"Oi" e "tchau"', "'Sultan' é o meu carro", '"Duna" é bom, mas "Alien" é melhor, e "Matrix"']) assert.equal(stripThinking(t), t);
  assert.equal(stripThinking('"Oi, tudo bem?"'), 'Oi, tudo bem?');
  assert.equal(stripThinking('"""Oi, tudo bem?"""'), 'Oi, tudo bem?');
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
section('2. Datas: "amanhã de manhã", "segunda parcela" e o dia explícito');
await test('"amanhã de manhã às 8h" é amanhã, mesmo dito às 6h', () => {
  for (const h of [6, 16, 23]) assert.deepEqual(lido('me lembra amanhã de manhã às 8h de ligar', em(h)), { acao: 'add', texto: 'ligar', at: iso(11, 8) }, `${h}h`);
  assert.deepEqual(lido('me lembra depois de amanhã de manhã às 9h30 de ligar'), { acao: 'add', texto: 'ligar', at: iso(12, 9, 30) });
});
await test('"amanhã cedo" e "amanhã de manhã" sem hora: 8h', () => {
  for (const f of ['amanhã cedo', 'amanhã bem cedo', 'amanhã de manhã', 'amanhã pela manhã', 'amanhã de manhã cedo']) assert.deepEqual(lido(`me lembra ${f} de ligar`), { acao: 'add', texto: 'ligar', at: iso(11, 8) }, f);
  assert.deepEqual(lido('me lembra sábado cedo de correr'), { acao: 'add', texto: 'correr', at: iso(12, 8) });
});
await test('"hoje à noite às 8h" é 20h; "amanhã à tarde às 3h" é 15h', () => {
  assert.equal(lido('me lembra hoje à noite às 8h de ver o jogo').at, iso(10, 20));
  assert.equal(lido('me lembra amanhã à tarde às 3h de ligar').at, iso(11, 15));
});
await test('"segunda parcela dia 20": vale o dia 20, e o texto fica inteiro', () => {
  assert.deepEqual(lido('me lembra de pagar a segunda parcela dia 20 às 10h'), { acao: 'add', texto: 'pagar a segunda parcela', at: iso(20, 10) });
  assert.deepEqual(lido('me lembra dia 20 às 10h de pagar a segunda parcela'), { acao: 'add', texto: 'pagar a segunda parcela', at: iso(20, 10) });
  // nome que não está na lista: a data explícita vale do mesmo jeito
  assert.deepEqual(lido('me lembra de pagar a segunda conta do carro dia 20'), { acao: 'add', texto: 'pagar a segunda conta do carro', at: iso(20, 9) });
});
await test('"segunda vez", "segunda opção", "quarta parcela" não são dia da semana', () => {
  for (const x of ['segunda vez', 'segunda opção', 'quarta parcela', 'segunda via', 'sexta temporada']) assert.equal(lido(`me lembra da ${x} às 10h`).at, iso(10, 10), x);
  assert.equal(lido('me lembra segunda-feira às 8h da segunda parcela').at, iso(14, 8), '"segunda-feira" é sempre o dia');
  assert.equal(lido('me lembra segunda às 8h da segunda parcela').at, iso(14, 8));
});
await test('data dentro do assunto não rouba o dia: "sexta às 9h de pagar o boleto 10/12"', () => {
  assert.deepEqual(lido('me lembra sexta às 9h de pagar o boleto 10/12'), { acao: 'add', texto: 'pagar o boleto 10/12', at: iso(11, 9) });
  assert.deepEqual(lido('me lembra sexta de pagar o boleto do dia 20'), { acao: 'add', texto: 'pagar o boleto do dia 20', at: iso(11, 9) });
});
await test('"sexta dia 18 às 10h": a data vale e o dia da semana não sobra no texto; se não bate, pergunta', () => {
  assert.deepEqual(lido('me lembra sexta dia 18 às 10h de ir'), { acao: 'add', texto: 'ir', at: iso(18, 10) });
  assert.deepEqual(lido('me lembra sexta, 18/12, às 10h de ir'), { acao: 'add', texto: 'ir', at: iso(18, 10) });
  const w = parseWhen('sexta dia 20 às 10h', em(6));
  assert.equal(w.ok, false); assert.equal(w.reason, 'conflito');
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
section('3. "adia o lembrete 2 para 15h"');
const loja = (nome) => createReminderStore({ file: path.join(tmp, `${nome}.json`) });
const adia = async (frase, { agora = em(10), marcado = iso(10, 11) } = {}) => {
  const store = loja(`adia-${Math.random().toString(36).slice(2)}`);
  store.add({ text: 'pagar', at: new Date(marcado), now: em(1) });
  const r = await routeReminders({ text: `adia o lembrete 1 ${frase}`, userId: DONO, canal: 'teste' }, { store, now: agora, env: {}, isOwner: () => true });
  assert.equal(r.handled, true);
  return store.get(1).at;
};
await test('"para 15h", "pra 15h30", "até 18h", "para 15 horas" e "para 15" são o relógio', async () => {
  assert.equal(await adia('para 15h'), iso(10, 15));
  assert.equal(await adia('pra 15h30'), iso(10, 15, 30));
  assert.equal(await adia('até 18h'), iso(10, 18));
  assert.equal(await adia('para 15 horas'), iso(10, 15));
  assert.equal(await adia('para 15'), iso(10, 15));
  assert.equal(await adia('para 3 da tarde'), iso(10, 15));
});
await test('"por 30 minutos", "mais 1 hora", "para 30 minutos" e "pra 2 horas" continuam sendo duração', async () => {
  assert.equal(await adia('por 30 minutos'), iso(10, 10, 30));
  assert.equal(await adia('mais 1 hora'), iso(10, 11));
  assert.equal(await adia('para 30 minutos'), iso(10, 10, 30));
  assert.equal(await adia('pra 2 horas'), iso(10, 12));
  assert.equal(await adia('para 2 dias'), iso(12, 10));
});
await test('só a hora de um lembrete de outro dia: fica no dia dele (adiar nunca adianta)', async () => {
  assert.equal(await adia('para 15h', { marcado: iso(12, 9) }), iso(12, 15));
  assert.equal(await adia('para amanhã às 9h', { marcado: iso(12, 9) }), iso(11, 9), 'com o dia dito, vale o dito');
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
section('4. "das 14 às 16" na agenda');
await test('sem "h": começa às 14h, dura 2 h e o título sai limpo', () => {
  const r = lerPedidoDeAgenda('marca reunião sexta das 14 às 16 na agenda', em(6));
  assert.deepEqual(r.itens.map((i) => [i.text, i.at.toISOString(), i.duracaoMin]), [['reunião', iso(11, 14), 120]]);
  const t = lerPedidoDeAgenda('coloca na agenda aula sexta das 2 às 4 da tarde', em(6));
  assert.deepEqual(t.itens.map((i) => [i.text, i.at.toISOString(), i.duracaoMin]), [['aula', iso(11, 14), 120]]);
});
await test('o que já funcionava: com "h", com minutos; e número que não é horário fica quieto', () => {
  assert.deepEqual(separarFaixa('reunião das 14h às 16h'), { texto: 'reunião às 14:00', duracaoMin: 120 });
  assert.deepEqual(separarFaixa('reunião das 14:30 às 16'), { texto: 'reunião às 14:30', duracaoMin: 90 });
  for (const t of ['almoço com de 2 a 3 pessoas', 'viagem de 14 às 16 de dezembro', 'viagem do dia 14 ao 16']) assert.deepEqual(separarFaixa(t), { texto: t, duracaoMin: null }, t);
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
section('5. "minhas tarefas" e "o que tenho pra hoje?" chegam ao Google');
await test('a ordem de verdade do bot: objetivos, depois listas, depois lembretes (e o Google no cérebro)', () => {
  const fonte = fs.readFileSync(path.join(repoRoot, 'src/handlers/llmHandler.js'), 'utf8');
  const pos = ['portaDeTarefas()', 'await routeLists(', 'await routeReminders('].map((x) => fonte.indexOf(x));
  assert.ok(pos.every((p) => p > 0) && pos[0] < pos[1] && pos[1] < pos[2], `ordem: ${pos}`);
  assert.match(fonte, /privado: coreCtx\.memoryScope === 'personal', conversa: true \}, \{ report:/, 'o resumo do dia sabe se a conversa é privada, e a dúvida de um pedido tem a conversa para resolver');
});
await test('"minhas tarefas" e "mostra as tarefas" passam pelos objetivos, pelas listas e pelos lembretes e são do Google', () => {
  for (const t of ['minhas tarefas', 'Minhas tarefas?', 'mostra as tarefas', 'lista as tarefas', 'lista tarefas']) {
    assert.equal(reconhecerComando(t), null, `objetivos: ${t}`);
    assert.equal(parseListRequest(t), null, `listas: ${t}`);
    assert.equal(parseReminderRequest(t, em(6)), null, `lembretes: ${t}`);
    assert.equal(classificarPedido(t)?.tipo, 'tarefas', `google: ${t}`);
  }
  for (const t of ['meus objetivos', 'minhas tarefas de fundo', 'lista tarefas de fundo']) assert.deepEqual(reconhecerComando(t), { tipo: 'listar' }, t);
});
await test('no app, com YUI_TAREFAS=observar e sem nenhum objetivo: "minhas tarefas" segue em frente (nada de "Você não tem objetivos")', async () => {
  const store = await abrirStoreDeTarefas({ agora: () => em(6).getTime() });
  definirPortaDeTarefas(criarComandos({ store, registro: registroPadrao(), modo: () => 'observar' }));
  try {
    const ctx = buildContext({ platform: 'android', userId: DONO, isDM: true });
    const env = { ...process.env, YUI_TAREFAS: 'observar', YUI_APP_COMANDOS: 'true' };
    const deps = { env, reminderStore: () => loja('app'), report: async (o) => `RESUMO ${JSON.stringify(o)}` };
    assert.equal(await preRotaDoApp({ ctx, message: 'minhas tarefas', histories: new Map() }, deps), null);
    const objetivos = await preRotaDoApp({ ctx, message: 'meus objetivos', histories: new Map() }, deps);
    assert.equal(objetivos.reply, 'Você não tem objetivos.');
    for (const t of ['o que tenho pra hoje?', 'agenda de hoje', 'resumo do dia']) assert.deepEqual(await preRotaDoApp({ ctx, message: t, histories: new Map() }, deps), { kind: 'lembretes', reply: 'RESUMO {"privado":true}' }, t);
  } finally { definirPortaDeTarefas(null); fecharStoreDeTarefas(); }
});
await test('o resumo só sabe da agenda na conversa privada do dono; num canal, não; e de outra pessoa nem existe', async () => {
  const pedidos = [];
  const deps = { store: loja('resumo'), env: {}, now: em(6), isOwner: (id) => id === DONO, report: async (o) => { pedidos.push(o); return 'RESUMO'; } };
  for (const [privado, userId] of [[true, DONO], [false, DONO], [undefined, DONO], [true, OUTRO]]) await routeReminders({ text: 'o que tenho pra hoje?', userId, privado }, deps);
  assert.deepEqual(pedidos, [{ privado: true }, { privado: false }, { privado: false }]);
});
await test('o Google não respondeu: o resumo PEDIDO diz isso; o automático e o do canal ficam como sempre', async () => {
  const env = { ...process.env, YUI_GOOGLE: 'true', YUI_GOOGLE_TOKEN_ARQUIVO: path.join(tmp, 'nao-existe.json') };
  const compose = createMorningComposer({ env });
  assert.match(await compose(em(6), { dm: true, sobPedido: true }), /Agenda e tarefas de hoje\*\*\nNão consegui ler a sua agenda/);
  for (const o of [{ dm: true }, { dm: false, sobPedido: true }, {}]) assert.ok(!(await compose(em(6), o)).includes('Agenda e tarefas'), JSON.stringify(o));
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
section('6. Objetivos em YUI_TAREFAS=observar: sem promessa');
await test('criar, aprovar, retomar e listar dizem que só anotou; ninguém lê "Vou seguir"', async () => {
  const s = await iniciarTarefas({ env: { ...process.env, YUI_TAREFAS: 'observar' }, timer: false, ehDono: (id) => id === DONO });
  try {
    const diz = async (texto) => (await s.comandos.processar({ userId: DONO, texto, ehDono: true })).text;
    const criado = await diz('acompanha a biblioteca');
    const id = Number(/objetivo (\d+)/i.exec(criado)[1]);
    const falas = [criado, await diz(`aprova objetivo ${id}`), (await diz(`pausa objetivo ${id}`), await diz(`retoma objetivo ${id}`)), await diz('meus objetivos')];
    for (const f of falas) { assert.match(f, /só anoto/, f); assert.doesNotMatch(f, /Vou seguir|Para começar/, f); }
  } finally { await s.parar(); }
});
await test('com YUI_TAREFAS=ativo a fala é a de sempre', async () => {
  const s = await iniciarTarefas({ env: { ...process.env, YUI_TAREFAS: 'ativo' }, timer: false, ehDono: (id) => id === DONO });
  try {
    const diz = async (texto) => (await s.comandos.processar({ userId: DONO, texto, ehDono: true })).text;
    const criado = await diz('acompanha a biblioteca');
    assert.match(criado, /Para começar, responda: aprova objetivo \d+/);
    const aprovado = await diz(`aprova objetivo ${/Objetivo (\d+)/.exec(criado)[1]}`);
    assert.match(aprovado, /Vou seguir só com/); assert.doesNotMatch(aprovado, /só anoto/);
  } finally { await s.parar(); }
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
section('7. Senha, código e chave não entram na memória');
const SEGREDOS = ['a senha do wifi é batata123', 'meu token é ghp_abcdefgh12345678', 'o pin do cofre é 4321', 'meu cartão é 4111 1111 1111 1111'];
const COMUNS = ['eu gosto de Sultan RS', 'meu aniversário é em março'];
await initMemory();
const dm = buildContext({ platform: 'discord', userId: DONO, isDM: true });
const guardadas = async () => (await memory.listMemories(dm, { limit: 100 })).map((m) => m.content);
await test('menção, canal e emoji do Discord (números compridos) não são tomados por cartão', () => {
  for (const t of ['o <@123456789012345678> gosta de pizza', 'canal <#123456789012345678>', 'usa <:yui:123456789012345678>']) assert.equal(ehCredencial(t), false, t);
  for (const t of SEGREDOS) assert.equal(ehCredencial(t), true, t);
});
await test('conversa ("lembra que ..."): segredo não é capturado; o resto é', async () => {
  for (const t of SEGREDOS) assert.equal(await adapter.captureFromUserText(dm, `lembra que ${t}`), 0, t);
  assert.deepEqual(await guardadas(), []);
  assert.equal(await adapter.captureFromUserText(dm, `lembra que ${COMUNS[0]}`), 1);
  assert.equal((await guardadas()).length, 1);
});
await test('"guarda na memória ..." (ações com confirmação): recusa e diz por quê', async () => {
  const gravados = [];
  const adapt = { lembretes: () => ({}), listas: () => ({}), memoria: { listar: async () => gravados.map((content, i) => ({ id: i + 1, content })), lembrar: async (u, t) => { gravados.push(t); } } };
  const d = criarFaseD({ env: { YUI_FASE_D: 'ativo' }, adaptadores: adapt, aprovacoes: createApprovalManager({ auditFn: () => {}, persistFile: null, env: {} }), gravar: async () => {} });
  const diz = (texto) => d.processar({ userId: DONO, texto, canal: 'discord', tipoDeCanal: 'dm', ehDono: true, origem: 'direct' });
  for (const t of SEGREDOS) assert.equal((await diz(`guarda na memória: ${t}`)).text, AVISO_CREDENCIAL, t);
  assert.deepEqual(gravados, []);
  await diz(`guarda na memória: ${COMUNS[1]}`);
  assert.equal(gravados.length, 1);
});
await test('/yui-memoria lembrar: recusa e diz por quê', async () => {
  const { memoriaCommand: comando } = await imp('src/discord/commands/memoria.js');
  const diz = async (texto) => {
    const saidas = [];
    const it = {
      user: { id: DONO, username: 'dono' }, guildId: null, channelId: '333333333333333333', inGuild: () => false, replied: false, deferred: false, client: { user: { id: '9' } },
      options: { getSubcommand: () => 'lembrar', getString: () => texto, getInteger: () => null, getBoolean: () => null },
      reply: async (p) => { saidas.push(p); it.replied = true; }, editReply: async (p) => { saidas.push(p); }, followUp: async (p) => { saidas.push(p); }, deferReply: async () => { it.deferred = true; },
    };
    await comando.execute(it);
    return saidas.map((p) => p?.content ?? p).join(' ');
  };
  const antes = (await guardadas()).length;
  for (const t of SEGREDOS) assert.ok((await diz(t)).includes(AVISO_CREDENCIAL), t);
  assert.equal((await guardadas()).length, antes);
  assert.match(await diz('prefiro café sem açúcar'), /Guardei/);
  assert.equal((await guardadas()).length, antes + 1);
});
await test('POST /v1/memory (app): 422 com o motivo, e nada gravado', async () => {
  const { createApiServer, parseTokens } = await imp('src/core/api/server.js');
  const token = 'token-de-teste-0123456789';
  const server = createApiServer({ tokens: parseTokens(`${token}=${DONO}`) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const post = async (content) => {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/v1/memory`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ content }) });
      return { status: res.status, json: await res.json() };
    };
    const antes = (await guardadas()).length;
    for (const t of SEGREDOS) { const r = await post(t); assert.equal(r.status, 422, t); assert.equal(r.json.error, AVISO_CREDENCIAL); }
    assert.equal((await guardadas()).length, antes);
    assert.equal((await post('torce para o time da cidade')).status, 201);
  } finally { server.closeAllConnections?.(); await new Promise((r) => server.close(r)); }
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
section('8. Pergunta no meio de outra pergunta');
await test('"Quando?" pendente e a pessoa pergunta outra coisa (sem "?"): a pendência cai e a conversa segue', async () => {
  const adapt = { lembretes: () => ({ add: () => { throw new Error('não era para criar'); } }), listas: () => ({}), memoria: {} };
  for (const t of ['qual a capital da França', 'me explica buraco negro', 'quem descobriu o Brasil']) {
    const d = criarFaseD({ env: { YUI_FASE_D: 'ativo' }, adaptadores: adapt, aprovacoes: createApprovalManager({ auditFn: () => {}, persistFile: null, env: {} }), gravar: async () => {} });
    const diz = (texto) => d.processar({ userId: DONO, texto, canal: 'discord', tipoDeCanal: 'dm', ehDono: true, origem: 'direct' });
    assert.equal((await diz('me lembra de pagar a conta')).text, 'Quando?');
    assert.equal((await diz(t)).handled, false, t);
  }
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
section('9. Agendador: reset diário atrasado e avisos do YouTube que falharam');
const sch = await imp('src/scheduler/scheduler.js');
await test('reset diário: bot fora às 06:00 UTC publica UMA vez na subida; antes da hora, já publicado e segunda tentativa não fazem nada', async () => {
  sch.limparDiarioAtrasadoParaTestes();
  const chamadas = [];
  const base = { client: {}, guildas: () => [{ guild_id: 'A', daily_channel_id: 'c1' }, { guild_id: 'B', daily_channel_id: null }], snapshot: () => null, coletar: async () => { chamadas.push('coletou'); return { date: '2026-12-10' }; }, publicar: async (c, d) => { chamadas.push(`publicou ${d.date}`); return 1; }, log: { info() {} } };
  assert.deepEqual(await sch.recuperarDiarioAtrasado({ ...base, agora: new Date('2026-12-10T05:59:00Z'), jaPublicado: () => false }), { acao: 'nada', motivo: 'antes-da-hora' });
  assert.deepEqual(await sch.recuperarDiarioAtrasado({ ...base, agora: new Date('2026-12-10T08:00:00Z'), jaPublicado: () => true }), { acao: 'nada', motivo: 'ja-publicado' });
  assert.deepEqual(chamadas, []);
  assert.deepEqual(await sch.recuperarDiarioAtrasado({ ...base, agora: new Date('2026-12-10T08:00:00Z'), jaPublicado: () => false }), { acao: 'publicado', publicados: 1 });
  assert.deepEqual(chamadas, ['coletou', 'publicou 2026-12-10']);
  assert.deepEqual(await sch.recuperarDiarioAtrasado({ ...base, agora: new Date('2026-12-10T09:00:00Z'), jaPublicado: () => false }), { acao: 'nada', motivo: 'ja-tentado' }, 'uma vez por processo');
  assert.equal(chamadas.length, 2);
  sch.limparDiarioAtrasadoParaTestes();
});
await test('YouTube: aviso que não saiu volta na passada seguinte, no máximo 3 tentativas; o que saiu não repete e uma falha não derruba os outros', async () => {
  sch.limparFilaYoutubeParaTestes();
  const log = { warn() {} }; const tentativas = {};
  const evento = (id) => ({ videoId: id, type: 'video', channelId: 'UC1' });
  let sempreFalha = true;
  const saiu = new Set(); const falta = (e) => !saiu.has(e.videoId);
  const publicar = async (c, e) => { tentativas[e.videoId] = (tentativas[e.videoId] ?? 0) + 1; if (e.videoId === 'ruim') { if (sempreFalha) throw new Error('canal sumiu'); } saiu.add(e.videoId); return 1; };
  await sch.publicarEventosDoYoutube({}, [evento('ruim'), evento('bom')], { publicar, falta, log });
  assert.equal(tentativas.bom, 1); assert.equal(tentativas.ruim, 1); assert.equal(sch.tamanhoDaFilaYoutube(), 1);
  await sch.publicarEventosDoYoutube({}, [], { publicar, falta, log });
  assert.equal(tentativas.bom, 1, 'o que saiu não é tentado de novo'); assert.equal(tentativas.ruim, 2);
  await sch.publicarEventosDoYoutube({}, [], { publicar, falta, log });
  assert.equal(tentativas.ruim, 3); assert.equal(sch.tamanhoDaFilaYoutube(), 0, 'desistiu depois de 3');
  await sch.publicarEventosDoYoutube({}, [], { publicar, falta, log });
  assert.equal(tentativas.ruim, 3, 'sem repetição infinita');
  // volta a funcionar na 2ª tentativa
  sempreFalha = true; await sch.publicarEventosDoYoutube({}, [evento('ruim')], { publicar, falta, log }); sempreFalha = false;
  await sch.publicarEventosDoYoutube({}, [], { publicar, falta, log });
  assert.equal(sch.tamanhoDaFilaYoutube(), 0); assert.equal(tentativas.ruim, 5);
  // o publicador devolveu 0 porque ninguém quer ou já recebeu: não é falha, não repete
  sch.limparFilaYoutubeParaTestes();
  await sch.publicarEventosDoYoutube({}, [evento('zero')], { publicar: async () => 0, falta: () => false, log });
  assert.equal(sch.tamanhoDaFilaYoutube(), 0);
  // o que falta publicar: só vídeo e short, só de quem quer receber e ainda não recebeu
  const inscricoes = () => [{ guild_id: 'A', notify_videos: 1, notify_shorts: 0 }];
  assert.equal(sch.faltaPublicarYoutube(evento('v'), { inscricoes, jaPublicado: () => false }), true);
  assert.equal(sch.faltaPublicarYoutube(evento('v'), { inscricoes, jaPublicado: () => true }), false);
  assert.equal(sch.faltaPublicarYoutube({ ...evento('v'), type: 'short' }, { inscricoes, jaPublicado: () => false }), false);
  assert.equal(sch.faltaPublicarYoutube({ ...evento('v'), type: 'live_started' }, { inscricoes, jaPublicado: () => false }), false);
  sch.limparFilaYoutubeParaTestes();
});

console.log(`\n${passed} ok, ${failures.length} falha(s)`);
for (const f of failures) console.log(`  - ${f}`);
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ }
process.exit(failures.length ? 1 : 0);
