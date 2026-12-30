// "Organiza minha semana" da conversa ao Google (YUI_GOOGLE_SEMANA, padrão off), contra um Google FALSO em loopback aberto por este teste. O módulo puro
// (frases, plano e textos) é do test-google-semana.js; aqui: a chave, quem pode, o "sim" e a escolha, o que se escreve, as portas e o chat do Yui Desktop.
// Nada de rede de verdade: o fetch recusa qualquer endereço fora do loopback.
// Execução: npm run test:googlesemanaconversa   (node tests/test-google-semana-conversa.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CLIENT_ID, CLIENT_SECRET, REFRESH_TOKEN } from './helpers/googleFalso.js';

process.env.NODE_ENV = 'test';
const repoRoot = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-google-semana-'));
const OWNER = '111111111111111111';
const OUTRO = '222222222222222222';
for (const k of Object.keys(process.env)) if (/^(?:YUI_|AI_)/.test(k)) delete process.env[k];
Object.assign(process.env, {
  DATABASE_DIR: path.join(tmp, 'db'), YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: OWNER, YUI_MEMORY_ENABLED: 'false', YUI_ALERTS: 'false', LOG_LEVEL: 'error',
  YUI_FUSO: 'America/Cuiaba', YUI_FACHADA_LOG: path.join(tmp, 'fachada.jsonl'), YUI_DESKTOP_LOG: path.join(tmp, 'desktop.jsonl'), YUI_HISTORICO_COMPARTILHADO: 'false',
  YUI_REMINDERS_FILE: path.join(tmp, 'lembretes-padrao.json'),
});

const imp = (rel) => import(pathToFileURL(path.join(repoRoot, rel)).href);
const E = await imp('src/integrations/google/endpoints.js');
const cfg = await imp('src/integrations/google/config.js');
const arq = await imp('src/integrations/google/arquivoToken.js');
const { criarAutenticador } = await imp('src/integrations/google/auth.js');
const { listarEventos } = await imp('src/integrations/google/agenda.js');
const esc = await imp('src/integrations/google/escrita.js');
const ass = await imp('src/integrations/google/assistenteEscrita.js');
const { criarFachada } = await imp('src/core/orquestracao/fachada.js');
const { criarRegistroPadrao } = await imp('src/core/runtime/registro.js');
const { createApprovalManager } = await imp('src/core/security/approvalManager.js');
const { requestContextDoCore } = await imp('src/core/orquestracao/adaptadores.js');
const { routeReminders } = await imp('src/reminders/assistant.js');
const { createReminderStore } = await imp('src/reminders/store.js');
const { criarFaseD } = await imp('src/core/orquestracao/acoesLocais.js');
const { agendaGoogleRule } = await imp('src/core/ai/promptConversa.js');
const { initMemory } = await imp('src/core/index.js');
const { buildContext } = await imp('src/core/permissions.js');
const { despacharRotaDesktop, criarFioDoDesktop } = await imp('src/core/desktop/rotas.js');
await initMemory();

// ── O Google falso ──
const estado = { eventos: new Map(), tarefas: [], pedidos: [], seq: 0, posts: 0, falharPost: () => false, falharLeitura: null, aoPost: null };
const todosOsPedidos = [];
const servidor = http.createServer((req, res) => {
  let corpo = '';
  req.on('data', (c) => { corpo += c; });
  req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    estado.pedidos.push({ metodo: req.method, caminho: u.pathname, q: u.searchParams });
    todosOsPedidos.push(req.method);
    const json = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (u.pathname === '/token') return json(200, { access_token: 'tok-falso', expires_in: 3600 });
    if (/^\/calendar\/v3\/calendars\/[^/]+\/events$/.test(u.pathname) && req.method === 'POST') {
      estado.posts += 1; estado.aoPost?.();
      if (estado.falharPost(estado.posts)) return json(500, { error: 'backend' });
      const b = JSON.parse(corpo); const id = `ev${++estado.seq}`;
      const ev = { id, status: 'confirmed', summary: b.summary, start: b.start, end: b.end, htmlLink: `https://www.google.com/calendar/event?eid=${id}` };
      estado.eventos.set(id, ev); return json(200, ev);
    }
    if (/^\/calendar\/v3\/calendars\/[^/]+\/events$/.test(u.pathname) && req.method === 'GET') {
      if (estado.falharLeitura === 'agenda') return json(500, { error: 'backend' });
      const de = Date.parse(u.searchParams.get('timeMin')); const ate = Date.parse(u.searchParams.get('timeMax'));
      const quando = (e) => Date.parse(e.start.dateTime ?? `${e.start.date}T12:00:00Z`);
      const items = [...estado.eventos.values()].filter((e) => quando(e) >= de && quando(e) < ate).sort((a, b) => quando(a) - quando(b));
      return json(200, { items });
    }
    const um = /^\/calendar\/v3\/calendars\/[^/]+\/events\/([^/]+)$/.exec(u.pathname);
    if (um && req.method === 'GET') return estado.eventos.has(um[1]) ? json(200, estado.eventos.get(um[1])) : json(404, { error: 'not_found' });
    if (/^\/tasks\/v1\/lists\/[^/]+\/tasks$/.test(u.pathname) && req.method === 'GET') {
      if (estado.falharLeitura === 'tarefas') return json(500, { error: 'backend' });
      return json(200, { items: estado.tarefas });
    }
    return json(404, { error: 'rota' });
  });
});
await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${servidor.address().port}`;
const hosts = () => E.hostsDeBaseLocal(base);
const fetchImpl = (url, o) => { if (!String(url).startsWith(base)) throw new Error(`rede fora do loopback: ${url}`); return globalThis.fetch(url, o); };
const posts = () => estado.pedidos.filter((p) => p.metodo === 'POST' && p.caminho !== '/token').length;

// terça, 29/12/2026, 08:00 em Cuiabá (UTC-4)
const AGORA = new Date('2026-12-29T12:00:00Z');
const relogio = { t: AGORA.getTime() };
const TAREFAS = [
  { title: 'Enviar relatório', due: '2026-12-28T00:00:00.000Z', status: 'needsAction' },
  { title: 'Pagar o contador', due: '2026-12-31T00:00:00.000Z', status: 'needsAction' },
  { title: 'Estudar inglês', status: 'needsAction' },
];
const limpar = () => {
  Object.assign(estado, { pedidos: [], posts: 0, falharPost: () => false, falharLeitura: null, aoPost: null, tarefas: TAREFAS });
  estado.eventos.clear(); relogio.t = AGORA.getTime();
};
const semear = (titulo, inicio, fim, extra = {}) => { const id = `s${++estado.seq}`; estado.eventos.set(id, { id, status: 'confirmed', summary: titulo, start: { dateTime: inicio }, end: { dateTime: fim }, ...extra }); };

let passed = 0;
const failures = [];
const test = async (name, fn) => {
  try { limpar(); await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (err) {
    failures.push(name); console.log(`  FALHA ${name}\n        ${String(err?.stack ?? err).split('\n').slice(0, 8).join('\n        ')}`);
  }
};
const section = (t) => console.log(`\n${t}`);

const ESCRITA = [E.ESCOPOS_DE_ESCRITA.agenda, E.ESCOPOS_DE_ESCRITA.tarefas];
let nArq = 0;
function montar({ semana = 'ativo', escrita = 'ativo', escopos = ESCRITA, extra = {}, prazoDoLoteMs } = {}) {
  const arquivo = path.join(tmp, `token${++nArq}.json`);
  arq.gravarArquivoDeToken(arquivo, { client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: REFRESH_TOKEN, escopos }, { restringir: () => {} });
  const env = { YUI_GOOGLE: 'true', YUI_GOOGLE_SEM_ROTA_PRIVADA: 'true', YUI_GOOGLE_TOKEN_ARQUIVO: arquivo, YUI_FUSO: 'America/Cuiaba', ...(escrita ? { YUI_GOOGLE_ESCRITA: escrita } : {}), ...(semana ? { YUI_GOOGLE_SEMANA: semana } : {}), ...extra };
  const autenticador = criarAutenticador({ env, hosts, fetchImpl, alertar: async () => true, log: { warn() {} }, restringir: () => {} });
  const aprovacoes = createApprovalManager({ auditFn: () => {}, persistFile: null, env, now: () => relogio.t });
  const linhas = [];
  const fachada = criarFachada({ env, registro: criarRegistroPadrao(), aprovacoes, execucaoLiberada: true, executar: esc.executorDoGoogle({ autenticador, env, fetchImpl, hosts }), gravar: async (l) => { linhas.push(l); } });
  const contexto = (userId) => requestContextDoCore({ userId, role: 'OWNER', memoryScope: 'none' }, { canal: 'discord', authLevel: 'discord-session' });
  const assistente = ass.criarAssistenteDeEscrita({ env, fachada, aprovacoes, autenticador, contexto, fetchImpl, hosts, agora: () => relogio.t, ...(prazoDoLoteMs ? { prazoDoLoteMs } : {}) });
  const diz = (text, x = {}) => assistente.rotear({ text, userId: OWNER, isOwner: true, canal: 'discord-dm:1', privado: true, ...x });
  const tickets = (status) => aprovacoes.list({ status }).length;
  return { env, autenticador, aprovacoes, fachada, assistente, contexto, linhas, diz, tickets };
}
const marcados = () => [...estado.eventos.values()].filter((e) => e.id.startsWith('ev')).map((e) => [e.summary, e.start.dateTime]);

section('A. a chave');
await test('padrão off; só "ativo" liga, e só com a escrita ligada', () => {
  const liga = (x) => cfg.semanaLigada({ YUI_GOOGLE_ESCRITA: 'ativo', YUI_GOOGLE_SEMANA: x });
  for (const v of [undefined, '', 'off', 'true', '1', 'on', 'sim']) assert.equal(liga(v), false, String(v));
  assert.equal(liga(' Ativo '), true);
  assert.equal(cfg.semanaLigada({ YUI_GOOGLE_SEMANA: 'ativo' }), false);
});
await test('off: nada reconhece e nada é lido, em nenhuma das portas', async () => {
  for (const m of [montar({ semana: null }), montar({ semana: 'ligado' })]) {
    assert.deepEqual(await m.diz('organiza minha semana'), { handled: false });
    assert.deepEqual(await m.assistente.rotearSemana({ text: 'organiza minha semana', userId: OWNER, isOwner: true, privado: true }), { handled: false });
  }
  assert.deepEqual(await ass.routeSemanaGoogle({ text: 'organiza minha semana', userId: OWNER, isOwner: true, privado: true }, { env: {}, assistente: { rotearSemana: () => { throw new Error('não devia'); } } }), { handled: false });
  assert.equal(estado.pedidos.length, 0);
});
await test('a leitura da agenda só muda com paraPlanejar (bloqueia e ateDia)', async () => {
  const m = montar();
  semear('Foco', '2026-12-29T13:00:00Z', '2026-12-29T14:00:00Z', { eventType: 'focusTime' });
  estado.eventos.set('f', { id: 'f', summary: 'Feriado', start: { date: '2026-12-31' }, end: { date: '2027-01-01' } });
  const ler = async (paraPlanejar) => (await listarEventos({ autenticador: m.autenticador, env: m.env, fetchImpl, hosts, periodo: 'semana', agora: () => relogio.t, comDisponibilidade: true, ...(paraPlanejar ? { paraPlanejar } : {}) })).eventos;
  const sem = await ler(false); const com = await ler(true);
  assert.deepEqual(sem.map((e) => Object.keys(e).sort()), [['diaInteiro', 'fim', 'inicio', 'livre', 'local', 'titulo'], ['diaInteiro', 'fim', 'inicio', 'local', 'titulo']]);
  assert.equal(com[0].bloqueia, true);
  assert.equal(com[1].ateDia, '2027-01-01');
});

section('B. quem pode');
await test('fora da conversa particular: a frase curta, sem ler o Google', async () => {
  const m = montar();
  for (const privado of [false, undefined, 'true']) {
    const r = await m.assistente.rotear({ text: 'organiza minha semana', userId: OWNER, isOwner: true, canal: 'discord-guild:2', privado });
    assert.equal(r.text, 'Isso eu só faço na conversa particular. Me chama na DM.', String(privado));
  }
  assert.equal(estado.pedidos.length, 0);
  assert.equal(m.tickets('PENDING'), 0);
});
await test('só o dono: nem propõe nem confirma a proposta dele', async () => {
  const m = montar();
  for (const isOwner of [false, undefined]) {
    assert.deepEqual(await m.diz('organiza minha semana', { userId: OUTRO, isOwner }), { handled: false });
    assert.deepEqual(await m.assistente.rotearSemana({ text: 'organiza minha semana', userId: OUTRO, isOwner, privado: true }), { handled: false });
    assert.deepEqual(await ass.routeSemanaGoogle({ text: 'organiza minha semana', userId: OUTRO, isOwner, privado: true }, { env: m.env, assistente: m.assistente }), { handled: false });
  }
  assert.equal(estado.pedidos.length, 0);
  await m.diz('organiza minha semana');
  assert.deepEqual(await m.diz('sim', { isOwner: false }), { handled: false });
  assert.equal(posts(), 0);
});
await test('sem o escopo de escrita da agenda: diz para reconectar, sem ler', async () => {
  const m = montar({ escopos: [E.ESCOPOS.agenda, E.ESCOPOS.tarefas] });
  assert.equal((await m.diz('organiza minha semana')).text, 'A agenda do Google ainda não está liberada para eu escrever: é preciso reconectar a conta pelo painel.');
  assert.equal(estado.pedidos.length, 0);
});

section('C. a proposta e o "sim"');
await test('propõe 3 horários sem escrever nada; o "sim" cria, relê e responde curto', async () => {
  const m = montar();
  const r = await m.diz('organiza minha semana');
  assert.match(r.text, /^\*\*Sua semana\*\* \(ter\., 29\/12 a seg\., 04\/01, horário de Cuiabá\)/);
  assert.match(r.text, /Vou marcar estes 3 horários na sua agenda do Google:\n1\. \*\*Enviar relatório\*\* — ter\., 29\/12, 09:00–10:00 \(venceu em 28\/12\)\n2\. \*\*Pagar o contador\*\* — qua\., 30\/12, 09:00–10:00/);
  assert.match(r.text, /3\. \*\*Estudar inglês\*\* — qui\., 31\/12, 09:00–10:00\n\nFora do plano: sex\., 01\/01 \(feriado\)\.\nUsei dias úteis.*\nConfirma os 3\? Responda \*\*sim\*\* para marcar todos, \*\*só 1 e 3\*\* para escolher, ou \*\*não\*\* para cancelar \(vale por 10 minutos\)\.$/);
  assert.equal(posts(), 0, 'nada antes do sim');
  assert.equal(m.tickets('PENDING'), 3);
  const ok = await m.diz('sim');
  assert.equal(ok.text, 'Pronto, marquei 3 na sua agenda:\n- ter., 29/12, 09:00: Enviar relatório\n- qua., 30/12, 09:00: Pagar o contador\n- qui., 31/12, 09:00: Estudar inglês');
  assert.deepEqual(marcados(), [['Enviar relatório', '2026-12-29T13:00:00.000Z'], ['Pagar o contador', '2026-12-30T13:00:00.000Z'], ['Estudar inglês', '2026-12-31T13:00:00.000Z']]);
  assert.equal(estado.pedidos.filter((p) => p.metodo === 'GET' && /\/events\/ev/.test(p.caminho)).length, 3, 'releu cada um');
  const registros = `${JSON.stringify(m.linhas)}${fs.existsSync(process.env.YUI_AUDIT_FILE) ? fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8') : ''}`;
  assert.doesNotMatch(registros, /relatório|contador|inglês/i, 'título nenhum no log da fachada nem na auditoria');
});
await test('pedir de novo não repete o que já está na agenda', async () => {
  const m = montar();
  await m.diz('organiza minha semana'); await m.diz('sim');
  const r = await m.diz('organiza minha semana');
  assert.match(r.text, /As tarefas abertas já estão na agenda\./);
  assert.equal(m.assistente.pendente(OWNER), false);
  // nem pedindo outro período: o que foi marcado antes da janela também conta
  assert.match((await m.diz('organiza minha quinta')).text, /já estão na agenda/);
  assert.equal(posts(), 3);
});
await test('"só 1 e 3" e "menos a 2": cria só os escolhidos e recusa os outros tickets', async () => {
  for (const fala of ['só 1 e 3', 'menos a 2', 'sim, só a primeira e a terceira']) {
    limpar();
    const m = montar();
    await m.diz('organiza minha semana');
    const r = await m.diz(fala);
    assert.match(r.text, /^Pronto, marquei 2 na sua agenda:/, fala);
    assert.deepEqual(marcados().map((x) => x[0]), ['Enviar relatório', 'Estudar inglês'], fala);
    assert.equal(m.tickets('PENDING'), 0, fala);
    assert.equal(m.tickets('REJECTED'), 1, fala);
  }
});
await test('número errado pergunta de novo e a proposta continua', async () => {
  const m = montar();
  await m.diz('organiza minha semana');
  assert.equal((await m.diz('só 9')).text, 'Não tem o número 9 na lista. Responda **sim**, **só 1 e 3** ou **não**.');
  // "a quarta" pode ser o item ou o dia: pergunta, não marca nada e a proposta segue de pé
  assert.match((await m.diz('menos a quarta')).text, /^Não sei se “a quarta” é um número da lista ou o dia da semana, então não marquei nada\. Responda com os números, ou \*\*sim\*\*, \*\*só 1 e 3\*\* ou \*\*não\*\*\.$/);
  assert.equal(posts(), 0);
  assert.match((await m.diz('sim')).text, /marquei 3/);
});
await test('"sim, todos" marca; "ok" e "muda a 2" avisam que nada foi marcado e a proposta continua', async () => {
  const m = montar();
  await m.diz('organiza minha semana');
  assert.equal((await m.diz('ok')).text, 'Ainda não marquei nada. Responda **sim**, **só 1 e 3** ou **não**.');
  assert.equal((await m.diz('muda a 2 para 15h')).text, 'Ainda não marquei nada, e não consigo mudar um item da lista. Responda **sim**, **só 1 e 3** ou **não**.');
  assert.equal(posts(), 0);
  assert.match((await m.diz('Sim, todos!')).text, /marquei 3/);
  assert.equal(posts(), 3);
});
await test('"não", "menos 1, 2 e 3", outra fala e outro canal: nada é criado', async () => {
  for (const [fala, extra, resposta] of [['não', {}, 'Tudo bem, não mexi no Google.'], ['menos 1, 2 e 3', {}, 'Tudo bem, não mexi no Google.'], ['que horas são?', {}, null], ['sim', { canal: 'discord-guild:2', privado: false }, null]]) {
    limpar();
    const m = montar();
    await m.diz('organiza minha semana');
    const r = await m.diz(fala, extra);
    if (resposta) assert.equal(r.text, resposta, fala); else assert.deepEqual(r, { handled: false }, fala);
    assert.deepEqual(await m.diz('sim'), { handled: false }, `${fala}: o sim depois não vale`);
    assert.equal(posts(), 0, fala);
    assert.equal(m.tickets('PENDING'), 0, fala);
  }
});
await test('proposta vencida (10 minutos): o "sim" não cria nada', async () => {
  const m = montar();
  await m.diz('organiza minha semana');
  relogio.t += 10 * 60_000 + 1;
  assert.deepEqual(await m.diz('sim'), { handled: false });
  assert.equal(posts(), 0);
});
await test('falha do Google no meio do lote: diz o que ficou e o que não', async () => {
  const m = montar();
  await m.diz('organiza minha semana');
  estado.falharPost = (n) => n === 2;
  const r = await m.diz('sim');
  assert.match(r.text, /^Pronto, marquei 2 na sua agenda:\n- .*Enviar relatório\n- .*Estudar inglês\nNão criei "Pagar o contador": /);
  limpar();
  const n = montar();
  await n.diz('organiza minha semana');
  estado.falharPost = () => true;
  assert.doesNotMatch((await n.diz('sim')).text, /Pronto/);
});
await test('prazo do lote: não começa outro, recusa o que falta e diz quais', async () => {
  const m = montar();
  await m.diz('organiza minha semana');
  estado.aoPost = () => { relogio.t += 5_000; };
  const r = await m.diz('sim');
  assert.match(r.text, /^Pronto, marquei 2 na sua agenda:/);
  assert.match(r.text, /\nNão deu tempo de marcar: Estudar inglês\. Peça de novo que eu continuo\.$/);
  assert.equal(posts(), 2);
  assert.equal(m.tickets('PENDING'), 0);
});
await test('um defeito depois do "sim" diz que não sabe se marcou', async () => {
  const m = montar();
  await m.diz('organiza minha semana');
  m.fachada.conduzir = async () => { throw new Error('quebrou'); };
  assert.equal((await m.diz('sim')).text, 'Não sei se todos os horários foram marcados. Confira na agenda antes de pedir de novo.');
});
await test('leitura que falha: a frase do que falhou e nada proposto', async () => {
  const m = montar();
  for (const [o, frase] of [['agenda', /Não consegui ler a sua agenda/], ['tarefas', /Não consegui ler as suas tarefas/]]) {
    estado.falharLeitura = o;
    assert.match((await m.diz('organiza minha semana')).text, frase);
    assert.equal(m.assistente.pendente(OWNER), false);
  }
});
await test('compromissos demais na janela: pede um dia só', async () => {
  const m = montar();
  for (let i = 0; i < 260; i += 1) semear(`c${i}`, '2026-12-30T13:00:00Z', '2026-12-30T13:10:00Z');
  assert.match((await m.diz('organiza minha semana')).text, /compromissos demais/);
  assert.equal(m.tickets('PENDING'), 0);
});

section('D. as portas');
await test('routeReminders leva o `privado`; a proposta e o "sim" passam por ele', async () => {
  const m = montar();
  const store = createReminderStore({ file: path.join(tmp, 'lemb.json') });
  const ir = (text, privado) => routeReminders({ text, userId: OWNER, canal: 'cerebro', privado }, { store, env: m.env, now: new Date(relogio.t), isOwner: () => true, escritaGoogle: m.assistente });
  assert.match((await ir('organiza minha semana', false)).text, /conversa particular/);
  assert.match((await ir('organiza minha semana', true)).text, /Confirma os 3\?/);
  assert.match((await ir('só a 2', true)).text, /marquei 1/);
  assert.equal(store.list().length, 0);
});
await test('a Fase D deixa passar: a pergunta dela não engole o pedido da semana', async () => {
  const gravados = [];
  const adaptadores = { lembretes: () => ({ add: async (x) => { gravados.push(x); return { id: 1, text: x.text, at: x.at }; }, get: async () => ({ text: gravados[0]?.text }) }), listas: () => ({}), memoria: {} };
  for (const semana of ['ativo', null]) {
    gravados.length = 0;
    const env = { ...montar({ semana }).env, YUI_FASE_D: 'ativo' };
    const faseD = criarFaseD({ env, adaptadores, lembretesNoCerebro: () => false, agora: () => relogio.t });
    const ir = (texto) => faseD.processar({ userId: OWNER, texto, canal: 'discord', tipoDeCanal: 'dm', ehDono: true });
    assert.equal((await ir('me lembra amanhã às 9h')).pergunta, true);
    assert.equal((await ir('organiza minha semana')).handled, semana !== 'ativo');
    assert.equal(gravados.length, semana === 'ativo' ? 0 : 1);
  }
});
await test('o prompt só ensina o pedido com a semana ligada', () => {
  const sem = agendaGoogleRule({ YUI_GOOGLE_ESCRITA: 'ativo' });
  assert.doesNotMatch(sem, /organiza/);
  assert.equal(agendaGoogleRule({ YUI_GOOGLE_ESCRITA: 'ativo', YUI_GOOGLE_SEMANA: 'ativo' }), `${sem} Para organizar a semana, o dono pede "organiza minha semana": o sistema acha os horários livres, sugere um para cada tarefa aberta e só marca depois do "sim".`);
});

section('E. o chat do Yui Desktop e do celular');
const CTX = { ...buildContext({ platform: 'api', userId: OWNER, isDM: true }), principal: { tipo: 'aparelho', aparelhoId: 'ap-semana-1', userId: OWNER }, canal: 'desktop:owner' };
const rota = { ctx: CTX, deps: {} };
const srv = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  despacharRotaDesktop({ route: `${req.method} ${url.pathname}`, req, res, url, ctx: rota.ctx, deps: { ligado: () => true, cache: { em: 0, valor: null }, ...rota.deps } })
    .then((tratou) => { if (!tratou) { res.writeHead(418); res.end('{}'); } });
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const A = 'aaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbb';
const zap = { vistos: [], descartados: [], descartar: (id) => { zap.descartados.push(id); }, doApp: async (x) => { zap.vistos.push(x.texto); return { handled: false }; } };
function desktop(m, extra = {}) {
  zap.vistos.length = 0; zap.descartados.length = 0;
  rota.ctx = CTX;
  rota.deps = {
    env: { ...process.env, ...m.env, ...extra }, agora: () => new Date(relogio.t), semana: m.assistente, fio: criarFioDoDesktop(), montarMemoria: () => '', capturar: () => {}, whatsapp: zap,
    ai: { chatTurn: async () => ({ text: 'conversa comum' }) }, visao: async () => ({ texto: 'uma foto' }),
  };
}
async function chat(content, conversa = A) {
  const res = await fetch(`http://127.0.0.1:${srv.address().port}/v1/desktop/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Yui-Conversa': conversa }, body: JSON.stringify({ messages: [{ role: 'user', content }] }) });
  const json = await res.json();
  assert.equal(res.status, 200, JSON.stringify(json));
  return json.choices[0].message.content;
}
const IMAGEM = (t) => [{ type: 'text', text: t }, { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpr9QAAAABJRU5ErkJggg==' } }];

for (const plataforma of ['windows', 'android']) {
  await test(`${plataforma}: propõe, a outra conversa não confirma, a certa cria`, async () => {
    const m = montar();
    desktop(m);
    rota.ctx = { ...CTX, plataformaDoAparelho: plataforma };
    const r = await chat('organiza minha semana');
    assert.match(r, /Confirma os 3\?/);
    assert.match(r, / {2}\n2\. \*\*Pagar o contador/, 'quebra forte para o markdown');
    assert.equal(posts(), 0);
    assert.equal(await chat('sim', B), 'conversa comum');
    assert.equal(posts(), 0);
    assert.match(await chat('sim'), /marquei 3/);
    assert.equal(posts(), 3);
  });
}
await test('outra fala na mesma conversa descarta; imagem não pede e descarta a proposta', async () => {
  const m = montar();
  desktop(m);
  await chat('organiza minha semana');
  assert.equal(await chat('bom dia'), 'conversa comum');
  assert.equal(await chat('sim'), 'conversa comum');
  assert.equal(await chat(IMAGEM('organiza minha semana')), 'conversa comum');
  assert.equal(m.tickets('PENDING'), 0);
  await chat('organiza minha semana');
  await chat(IMAGEM('sim'));
  assert.equal(await chat('sim'), 'conversa comum');
  assert.equal(posts(), 0);
});
await test('o "sim" da semana é dela, antes do WhatsApp', async () => {
  const m = montar();
  desktop(m, { YUI_WHATSAPP: 'leitura' });
  await chat('organiza minha semana');
  assert.match(await chat('sim'), /marquei 3/);
  assert.deepEqual(zap.vistos, []);
  assert.deepEqual(zap.descartados, [OWNER, OWNER], 'uma mensagem do WhatsApp à espera cai: o próximo "sim" não é dela');
  await chat('bom dia');
  assert.equal(zap.descartados.length, 2, 'conversa comum não mexe no WhatsApp');
});
await test('quem não é o dono no próprio aparelho, e a chave off: conversa comum, sem ler o Google', async () => {
  const m = montar();
  desktop(m);
  rota.ctx = { ...CTX, principal: { tipo: 'aparelho', aparelhoId: 'ap-2', userId: OUTRO } };
  assert.equal(await chat('organiza minha semana'), 'conversa comum');
  desktop(montar({ semana: null }));
  assert.equal(await chat('organiza minha semana'), 'conversa comum');
  assert.equal(estado.pedidos.length, 0);
});
await test('um defeito na porta segue para a conversa normal', async () => {
  const m = montar();
  desktop(m);
  rota.deps.semana = { rotearSemana: async () => { throw new Error('quebrou'); } };
  assert.equal(await chat('organiza minha semana'), 'conversa comum');
});

section('F. o que nunca acontece');
await test('nenhum PATCH nem DELETE em tudo o que foi feito', () => {
  assert.ok(todosOsPedidos.includes('POST'));
  assert.deepEqual(todosOsPedidos.filter((x) => !['GET', 'POST'].includes(x)), []);
});

srv.closeAllConnections(); srv.close();
servidor.closeAllConnections(); servidor.close();
console.log(`\n${passed} ok, ${failures.length} falha(s)`);
process.exit(failures.length ? 1 : 0);
