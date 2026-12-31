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

section('G. a semana sem ele pedir (YUI_GOOGLE_SEMANA_SOZINHA)');
const Assunto = await imp('src/cerebro/dmAssunto.js');
const W = await imp('src/integrations/google/semanaSozinha.js');
/** Um instante de Cuiabá: domingo, 03/01/2027 + `d` dias. */
const dom = (h, min = 0, d = 0) => Date.UTC(2027, 0, 3 + d, h + 4, min);
const MINUTO = 60_000;
const DA_SEMANA = [
  { title: 'Enviar relatório', due: '2027-01-05T00:00:00.000Z', status: 'needsAction' },
  { title: 'Pagar o contador', due: '2027-01-07T00:00:00.000Z', status: 'needsAction' },
  { title: 'Estudar inglês', status: 'needsAction' },
];
let nEstado = 0;
/** O assunto na DM e o assistente do Google de verdade, contra o Google falso. `arquivo` repetido = o cérebro reiniciou. */
async function sozinha({ extra = {}, arquivo = path.join(tmp, `assunto${++nEstado}.json`), tarefas = DA_SEMANA, em = dom(17, 5), base = true } = {}) {
  const m = montar({ extra: { YUI_DM_ASSUNTO: 'ativo', YUI_GOOGLE_SEMANA_SOZINHA: 'ativo', YUI_SEM_CODIGO: 'ativo', ...extra } });
  const ctl = { fala: 0, entrega: async () => ({ sent: true }), pergunta: false };
  const dms = []; const historico = [];
  const servico = Assunto.criarDmAssunto({
    env: m.env, agora: () => relogio.t, ownerId: OWNER, enviar: async (texto, o) => { dms.push({ texto, ...o }); return ctl.entrega(texto, o); }, ia: async () => 'O Fulano abriu uma live agora, vai ver?',
    registrarNoHistorico: (t) => { historico.push(t); return true; }, atividade: () => ctl.fala, outraPergunta: () => ctl.pergunta, arquivo, arquivoPresenca: path.join(tmp, `presenca${nEstado}.json`), audit: () => {},
    semana: W.criarFonteDaSemana({ env: m.env, montar: (o) => m.assistente.montarSemanaSozinha(o) }),
  });
  Assunto.definirServicoDoAssunto(servico);
  estado.tarefas = tarefas;
  relogio.t = em;
  if (base) await servico.passada();
  const naDm = (text, x = {}) => { ctl.fala = relogio.t; return m.assistente.rotear({ text, userId: OWNER, isOwner: true, canal: 'cerebro@dm:1', privado: true, conversa: true, now: new Date(relogio.t), ...x }); };
  const passada = async () => (await servico.passada()).resultado;
  const disco = () => fs.readFileSync(arquivo, 'utf8');
  return { ...m, ctl, dms, historico, servico, naDm, passada, disco, arquivo };
}
const ctxDaDm = { role: 'OWNER', userId: OWNER, guildId: null };
const falaDirigida = { entry: 'fila', type: 'mention' };

await test('a chave: padrão off, só "ativo" liga, e só com o "organiza minha semana" ligado', () => {
  const liga = (x, e = {}) => cfg.semanaSozinhaLigada({ YUI_GOOGLE_ESCRITA: 'ativo', YUI_GOOGLE_SEMANA: 'ativo', YUI_GOOGLE_SEMANA_SOZINHA: x, ...e });
  for (const v of [undefined, '', 'off', 'true', '1', 'sim']) assert.equal(liga(v), false, String(v));
  assert.equal(liga(' Ativo '), true);
  assert.equal(liga('ativo', { YUI_GOOGLE_SEMANA: 'off' }), false);
  assert.equal(liga('ativo', { YUI_GOOGLE_ESCRITA: 'off' }), false);
});
await test('desligada: nada é lido, nada sai e o estado em disco não ganha campo nenhum', async () => {
  const m = await sozinha({ extra: { YUI_GOOGLE_SEMANA_SOZINHA: 'off' } });
  assert.equal(await m.passada(), 'nada');
  assert.equal(estado.pedidos.length, 0); assert.equal(m.dms.length, 0);
  assert.doesNotMatch(m.disco(), /semana/i);
  assert.equal(await m.assistente.montarSemanaSozinha({ hora: W.horaDeMontar({ agora: relogio.t, fuso: 'America/Cuiaba' }), agora: relogio.t }), null);
  assert.equal(estado.pedidos.length, 0);
});
await test('a hora: domingo das 17h às 21h ou, se não deu, segunda das 8h às 12h; sempre de segunda a domingo', () => {
  const h = (t) => W.horaDeMontar({ agora: t, fuso: 'America/Cuiaba' });
  for (const t of [dom(16, 59), dom(21), dom(7, 59, 1), dom(12, 0, 1), dom(18, 0, 2), dom(18, 0, -1)]) assert.equal(h(t), null, new Date(t).toISOString());
  for (const t of [dom(17), dom(20, 59), dom(8, 0, 1), dom(11, 59, 1)]) {
    assert.deepEqual({ ...h(t) }, { id: 'semana:2027-01-04', de: new Date(dom(0, 0, 1)), ate: new Date(dom(0, 0, 8)), valeAte: dom(0, 0, 2) }, new Date(t).toISOString());
  }
});
await test('no domingo à tarde a proposta sai uma vez, sem marcar nada; título só na mensagem', async () => {
  const m = await sozinha({ em: dom(16, 50) });
  assert.equal(await m.passada(), 'nada'); assert.equal(estado.pedidos.length, 0, 'antes da hora nem lê');
  relogio.t = dom(17, 5);
  assert.equal(await m.passada(), 'enviado');
  assert.equal(m.dms[0].texto, [
    'Montei a sua semana com horários livres para as suas tarefas. Ainda não marquei nada.', '',
    '**Sua semana** (seg., 04/01 a dom., 10/01, horário de Cuiabá)', '',
    'Posso marcar estes 3 horários na sua agenda do Google:',
    '1. **Enviar relatório** — seg., 04/01, 09:00–10:00 (vence em 05/01)',
    '2. **Pagar o contador** — ter., 05/01, 09:00–10:00 (vence em 07/01)',
    '3. **Estudar inglês** — qua., 06/01, 09:00–10:00', '',
    'Usei dias úteis, das 9h às 12h e das 14h às 18h, 1 hora por tarefa. Dá para pedir diferente: “organiza minha semana à noite, 30 minutos cada”.',
    'Responda **sim** para marcar todos, **só 1 e 3** para escolher, ou **não** para deixar como está. Se preferir ver depois, é só dizer “organiza minha semana”.',
    'Faço isso todo domingo. Se não quiser mais, diga “para de organizar minha semana sozinha”.',
  ].join('\n'));
  assert.ok(m.dms[0].quietoMs > 0, 'o bot confere se ele está conversando');
  assert.equal(posts(), 0); assert.equal(m.tickets('PENDING'), 0);
  assert.deepEqual(m.historico, [W.NO_HISTORICO]);
  for (const t of DA_SEMANA) { assert.ok(!m.disco().includes(t.title)); assert.ok(!m.historico.join().includes(t.title)); }
  for (const t of [dom(20, 30), dom(8, 30, 1)]) { relogio.t = t; assert.notEqual(await m.passada(), 'enviado'); }
  assert.equal(m.dms.length, 1);
  // na semana seguinte ela volta, sem repetir como parar
  estado.eventos.clear(); relogio.t = dom(17, 5, 7);
  assert.equal(await m.passada(), 'enviado'); assert.doesNotMatch(m.dms[1].texto, /para de organizar/);
});
await test('o "sim" horas depois, com o cérebro reiniciado no meio, lê tudo de novo e marca', async () => {
  const antes = await sozinha();
  assert.equal(await antes.passada(), 'enviado');
  const m = await sozinha({ arquivo: antes.arquivo, em: dom(8, 0, 1), base: false });
  estado.pedidos = [];
  const r = await m.naDm('sim');
  assert.equal(r.text, 'Pronto, marquei 3 na sua agenda:\n- seg., 04/01, 09:00: Enviar relatório\n- ter., 05/01, 09:00: Pagar o contador\n- qua., 06/01, 09:00: Estudar inglês');
  assert.equal(r.feito, true); assert.equal(posts(), 3);
  assert.ok(estado.pedidos.some((p) => /\/tasks$/.test(p.caminho)), 'leu as tarefas de novo');
  assert.equal(m.servico.semanaAberta(), null); assert.doesNotMatch(m.disco(), /"semana"/);
  assert.deepEqual(await m.naDm('sim'), { handled: false }, 'vale uma vez só'); assert.equal(posts(), 3);
});
await test('escolher, recusar, e a resposta que não dá para seguir com certeza (a proposta continua de pé)', async () => {
  for (const [fala, quais] of [['só 1 e 3', ['Enviar relatório', 'Estudar inglês']], ['menos a 2', ['Enviar relatório', 'Estudar inglês']], ['pode marcar', ['Enviar relatório', 'Pagar o contador', 'Estudar inglês']], ['não', []], ['cancela', []]]) {
    limpar(); const m = await sozinha(); await m.passada(); relogio.t += 3 * 60 * MINUTO;
    const r = await m.naDm(fala);
    assert.deepEqual(marcados().map(([t]) => t), quais, fala);
    if (!quais.length) assert.equal(r.text, 'Tudo bem, não mexi no Google.');
    assert.equal(m.servico.semanaAberta(), null, fala); assert.equal(m.tickets('PENDING'), 0, fala);
  }
  limpar(); const m = await sozinha(); await m.passada();
  for (const [fala, diz] of [['só a 5', /^Não tem o número 5 na lista/], ['a quinta', /^Não sei se/], ...['beleza', 'quero sim', 'fechou', '👍', '👍🏽', 'pode', 'confirma', 'Pode, por favor', 'pode fazer'].map((x) => [x, /^Ainda não marquei nada\. Responda/]), ['muda a 2', /não consigo mudar um item da lista/]]) {
    assert.match((await m.naDm(fala)).text, diz, fala); assert.ok(m.servico.semanaAberta(), fala); assert.equal(posts(), 0);
  }
  assert.match((await m.naDm('sim')).text, /^Pronto, marquei 3/);
});
await test('mudou a agenda ou as tarefas: nada é marcado e sai um plano novo, com o "sim" de sempre', async () => {
  const m = await sozinha(); await m.passada();
  semear('Dentista', new Date(dom(9, 0, 1)).toISOString(), new Date(dom(10, 0, 1)).toISOString());
  const r = await m.naDm('sim');
  assert.match(r.text, /^O plano mudou desde que eu montei a semana \(a agenda, as tarefas ou a hora\), então refiz e não marquei nada ainda\.\n\n\*\*Sua semana\*\*/);
  assert.match(r.text, /Vou marcar estes 3 horários[^]*Enviar relatório\*\* — seg\., 04\/01, 10:30–11:30/);
  assert.equal(posts(), 0); assert.equal(m.servico.semanaAberta(), null);
  assert.match((await m.naDm('sim')).text, /^Pronto, marquei 3[^]*10:30: Enviar relatório/); assert.equal(posts(), 3);
});
await test('o que ele escolheu continua igual: marca, mesmo que o resto tenha mudado', async () => {
  const m = await sozinha(); await m.passada();
  semear('Dentista', new Date(dom(9, 0, 3)).toISOString(), new Date(dom(10, 0, 3)).toISOString()); // no horário do item 3
  assert.match((await m.naDm('só a 1')).text, /^Pronto, marquei 1[^]*Enviar relatório/); assert.equal(posts(), 1);
});
await test('as tarefas sumiram (ele já fez): não marca nada e diz por quê', async () => {
  const m = await sozinha(); await m.passada();
  estado.tarefas = [];
  const r = await m.naDm('sim');
  assert.match(r.text, /^O plano mudou desde que eu montei a semana, então não marquei nada\.\n\n[^]*Não achei tarefa aberta/); assert.equal(posts(), 0);
  assert.deepEqual(await m.naDm('sim'), { handled: false });
});
await test('o Google fora do ar na hora do "sim": diz que não marcou', async () => {
  const m = await sozinha(); await m.passada(); estado.falharLeitura = 'agenda';
  const r = await m.naDm('sim');
  assert.match(r.text, /Não marquei nada\. Quando quiser tentar de novo, diga “organiza minha semana”\.$/); assert.equal(posts(), 0);
});
await test('outro assunto fecha a proposta: um "sim" depois não é dela', async () => {
  const m = await sozinha(); await m.passada();
  assert.deepEqual(await m.naDm('que horas são?'), { handled: false });
  assert.deepEqual(await m.naDm('sim'), { handled: false }); assert.equal(posts(), 0);
  // a conversa que segue ainda sabe do que ele está falando
  assert.deepEqual(m.assistente.trocas(OWNER, 'cerebro@dm:1').map((t) => [t.fala, t.resposta === m.dms[0].texto, t.feito]), [[W.FALA_DA_PROPOSTA, true, false]]);
  // a imagem sem texto não passa pela porta dos lembretes: quem fecha é a conversa
  limpar(); const b = await sozinha(); await b.passada();
  assert.deepEqual(Assunto.rotearDmAssunto({ ctx: { ...ctxDaDm, guildId: '9' }, call: { ...falaDirigida, mentionsBot: true }, texto: '' }, { env: b.env }), { handled: false });
  assert.ok(b.servico.semanaAberta(), 'no servidor não');
  assert.deepEqual(Assunto.rotearDmAssunto({ ctx: ctxDaDm, call: falaDirigida, texto: '' }, { env: b.env }), { handled: false });
  assert.equal(b.servico.semanaAberta(), null);
});
await test('só na DM: o app, o /yui e o servidor não respondem por ela, nem outra pessoa', async () => {
  const m = await sozinha(); await m.passada();
  for (const x of [{ conversa: false }, { canal: 'api@app1', conversa: false }, { privado: false }, { userId: OUTRO, isOwner: false }]) assert.deepEqual(await m.naDm('sim', x), { handled: false }, JSON.stringify(x));
  assert.equal(posts(), 0); assert.ok(m.servico.semanaAberta());
});
await test('a notícia que veio depois termina com pergunta: o "sim" passa a ser dela', async () => {
  const m = await sozinha(); await m.passada();
  relogio.t = dom(8, 30, 1);
  fs.writeFileSync(path.join(tmp, `presenca${nEstado}.json`), JSON.stringify({ versao: 1, lives: { 'yt:abcdefghijk': { fonte: 'youtube', rotulo: 'Fulano', desde: relogio.t } }, videos: {} }));
  assert.equal(await m.passada(), 'enviado'); assert.match(m.dms[1].texto, /Fulano/);
  assert.deepEqual(await m.naDm('sim'), { handled: false }); assert.equal(posts(), 0);
});
await test('a notícia que não saiu não fecha a proposta', async () => {
  const m = await sozinha(); await m.passada();
  relogio.t = dom(20, 30);
  fs.writeFileSync(path.join(tmp, `presenca${nEstado}.json`), JSON.stringify({ versao: 1, lives: { 'yt:abcdefghijk': { fonte: 'youtube', rotulo: 'Fulano', desde: relogio.t } }, videos: {} }));
  m.ctl.entrega = async () => { throw Object.assign(new Error('x'), { code: 'DONO_CONVERSANDO' }); };
  assert.equal(await m.passada(), 'dono-ativo'); assert.equal(m.dms.length, 2);
  assert.match((await m.naDm('sim')).text, /^Pronto, marquei 3/);
});
await test('proposta que não chegou, ou que talvez não tenha chegado, não espera "sim"', async () => {
  // o cérebro caiu durante o envio
  const a = await sozinha(); a.ctl.entrega = async () => { throw new Error('tempo esgotado'); };
  assert.equal(await a.passada(), 'a-confirmar');
  const b = await sozinha({ arquivo: a.arquivo, base: false });
  assert.equal(await b.passada(), 'envio-descartado'); assert.equal(b.servico.semanaAberta(), null);
  assert.deepEqual(await b.naDm('sim'), { handled: false }); assert.equal(posts(), 0);
  // o estado não pôde ser gravado: nada sai, nada fica aberto, e ela tenta de novo
  limpar(); const c = await sozinha(); const guardado = `${c.arquivo}.x`;
  fs.renameSync(c.arquivo, guardado); fs.mkdirSync(c.arquivo);
  assert.equal(await c.passada(), 'adiado'); assert.equal(c.dms.length, 0); assert.equal(c.servico.semanaAberta(), null);
  fs.rmdirSync(c.arquivo); fs.renameSync(guardado, c.arquivo); relogio.t += 10 * MINUTO;
  assert.equal(await c.passada(), 'enviado');
});
await test('o bot fora do ar por um tempo não perde a semana', async () => {
  const m = await sozinha(); m.ctl.entrega = async () => { throw Object.assign(new Error('x'), { code: 'DISCORD_OFFLINE' }); };
  for (let i = 0; i < 6; i += 1) { assert.equal(await m.passada(), 'adiado'); relogio.t += 10 * MINUTO; }
  m.ctl.entrega = async () => ({ sent: true }); assert.equal(await m.passada(), 'enviado');
});
await test('a notícia de entrega incerta também fica com o "sim", mesmo com reinício', async () => {
  const noticia = () => { relogio.t = dom(8, 30, 1); fs.writeFileSync(path.join(tmp, `presenca${nEstado}.json`), JSON.stringify({ versao: 1, lives: { 'yt:abcdefghijk': { fonte: 'youtube', rotulo: 'Fulano', desde: relogio.t } }, videos: {} })); };
  const m = await sozinha(); await m.passada(); noticia();
  m.ctl.entrega = async () => { assert.ok(JSON.parse(m.disco()).semana, 'durante o envio a proposta segue de pé'); fs.copyFileSync(m.arquivo, `${m.arquivo}.caiu`); throw new Error('tempo esgotado'); };
  assert.equal(await m.passada(), 'a-confirmar'); assert.equal(m.servico.semanaAberta(), null); assert.doesNotMatch(m.disco(), /"semana"/);
  const b = await sozinha({ arquivo: `${m.arquivo}.caiu`, em: dom(8, 40, 1), base: false }); // caiu com a notícia no caminho
  assert.equal(await b.passada(), 'envio-descartado'); assert.equal(b.servico.semanaAberta(), null);
});
await test('uma tarefa e duas tarefas: a lista e a pergunta combinam com a quantidade', async () => {
  const uma = await sozinha({ tarefas: DA_SEMANA.slice(0, 1) }); await uma.passada();
  assert.match(uma.dms[0].texto, /Posso marcar este horário na sua agenda do Google:\n\*\*Enviar relatório\*\* — [^]*\nResponda \*\*sim\*\* para marcar ou \*\*não\*\* para deixar como está\./);
  assert.match((await uma.naDm('quero')).text, /Responda \*\*sim\*\* ou \*\*não\*\*\./); assert.match((await uma.naDm('sim')).text, /marquei 1|Enviar relatório/); assert.equal(posts(), 1);
  limpar(); const duas = await sozinha({ tarefas: DA_SEMANA.slice(0, 2) }); await duas.passada();
  assert.match(duas.dms[0].texto, /\*\*só a 1\*\* para escolher/); assert.match((await duas.naDm('quero')).text, /\*\*só a 1\*\* ou \*\*não\*\*/);
});
await test('dois "sim" juntos marcam uma vez só', async () => {
  const m = await sozinha(); await m.passada();
  const r = await Promise.all([m.naDm('sim'), m.naDm('sim')]);
  assert.equal(r.filter((x) => x.handled).length, 1); assert.equal(posts(), 3);
});
await test('um pedido que só começa com "pode" não é resposta', async () => {
  const m = await sozinha(); await m.passada();
  assert.deepEqual(await m.naDm('pode me dizer que horas são?'), { handled: false }); assert.equal(m.servico.semanaAberta(), null);
});
await test('o "sim" minutos antes do primeiro horário ainda vale; depois dele, ela refaz', async () => {
  for (const [min, marca] of [[50, true], [61, false]]) {
    limpar(); const m = await sozinha(); await m.passada(); relogio.t = dom(8, min, 1);
    assert.match((await m.naDm('sim')).text, marca ? /^Pronto, marquei 3[^]*04\/01, 09:00/ : /^O plano mudou[^]*04\/01, 10:00/, String(min)); assert.equal(posts(), marca ? 3 : 0);
  }
});
await test('sobrou tarefa: a abertura não promete tudo', async () => {
  const m = await sozinha({ tarefas: Array.from({ length: 10 }, (_, i) => ({ title: `Tarefa ${i}`, status: 'needsAction' })) }); await m.passada();
  assert.match(m.dms[0].texto, /^Montei a sua semana com horários livres para as suas tarefas\.[^]*mais 3 tarefas/);
});
await test('vale até o fim da segunda-feira', async () => {
  const m = await sozinha(); await m.passada();
  relogio.t = dom(23, 59, 1); assert.ok(m.servico.semanaAberta());
  relogio.t = dom(0, 0, 2); assert.equal(m.servico.semanaAberta(), null);
  assert.deepEqual(await m.naDm('sim'), { handled: false }); assert.equal(posts(), 0);
});
await test('o domingo não deu: sai na segunda de manhã, com o que ainda cabe', async () => {
  const m = await sozinha({ em: dom(10, 5, 1) });
  assert.equal(await m.passada(), 'enviado');
  assert.match(m.dms[0].texto, /1\. \*\*Enviar relatório\*\* — seg\., 04\/01, 11:00–12:00/);
  assert.match((await m.naDm('sim')).text, /^Pronto, marquei 3/);
});
await test('sem nada a propor não há mensagem, e o Google é lido no máximo de hora em hora', async () => {
  const m = await sozinha({ tarefas: [] });
  const leituras = () => estado.pedidos.filter((p) => /\/tasks$/.test(p.caminho)).length;
  for (let i = 0; i < 6; i += 1) { assert.equal(await m.passada(), 'nada'); relogio.t += 10 * MINUTO; }
  assert.equal(leituras(), 1); assert.equal(m.dms.length, 0);
  estado.tarefas = DA_SEMANA; assert.equal(await m.passada(), 'enviado'); assert.equal(leituras(), 2);
  // o Google fora do ar também não vira mensagem
  limpar(); const b = await sozinha(); estado.falharLeitura = 'tarefas';
  assert.equal(await b.passada(), 'nada'); assert.equal(b.dms.length, 0);
});
await test('espera a vez: ele conversando, outra pergunta aberta, o intervalo e a pausa; o teto do dia não segura', async () => {
  const m = await sozinha();
  m.ctl.fala = relogio.t - 5 * MINUTO; assert.equal(await m.passada(), 'dono-ativo'); m.ctl.fala = 0; relogio.t += 40 * MINUTO;
  m.ctl.pergunta = true; assert.equal(await m.passada(), 'outra-pergunta'); m.ctl.pergunta = false;
  m.servico.pausarPessoal(); assert.equal(await m.passada(), 'nada'); m.servico.retomarPessoal();
  assert.equal(estado.pedidos.length, 0, 'nada foi lido enquanto esperava');
  // o bot viu que ele estava conversando: nada saiu, nada fica aberto, e sai depois
  m.ctl.entrega = async () => { throw Object.assign(new Error('x'), { code: 'DONO_CONVERSANDO' }); };
  assert.equal(await m.passada(), 'dono-ativo'); assert.equal(m.servico.semanaAberta(), null);
  m.ctl.entrega = async () => ({ sent: true }); relogio.t += 31 * MINUTO;
  assert.equal(await m.passada(), 'enviado'); assert.ok(m.servico.semanaAberta());
  // com o teto do dia já gasto
  const est = JSON.parse(m.disco());
  const arquivo = path.join(tmp, 'teto.json'); fs.writeFileSync(arquivo, JSON.stringify({ ...est, usados: [], atividadeEm: 0, hoje: 2, ultimoEm: dom(12), semana: undefined }));
  const b = await sozinha({ arquivo, base: false }); assert.equal(await b.passada(), 'enviado');
  fs.writeFileSync(arquivo, JSON.stringify({ ...est, usados: [], atividadeEm: 0, hoje: 1, ultimoEm: dom(16), semana: undefined }));
  const c = await sozinha({ arquivo, base: false }); assert.equal(await c.passada(), 'intervalo');
});
await test('para e volta pela conversa, e a pausa sobrevive ao reinício', async () => {
  const m = await sozinha();
  const diz = (texto, env = m.env, ctx = ctxDaDm) => Assunto.rotearDmAssunto({ ctx, call: falaDirigida, texto }, { env });
  for (const t of ['para de organizar minha semana sozinha', 'Não precisa mais organizar minha semana.', 'yui, não quero que você monte minha semana todo domingo', 'não organiza mais minha semana sozinha', 'por favor para de organizar minha semana', 'para de organizar minha semana sozinho', 'pode parar de organizar a semana', 'não quero mais que você organize minha semana', 'não, para de organizar minha semana']) {
    m.servico.retomarSemana(); assert.equal(diz(t).text, Assunto.TEXTO_SEMANA_PAUSEI, t); assert.match(m.disco(), /"semanaModo":\s*"pausada"/, t);
  }
  assert.equal(await m.passada(), 'nada'); assert.equal(m.dms.length, 0);
  const b = await sozinha({ arquivo: m.arquivo, base: false }); assert.equal(await b.passada(), 'nada');
  for (const t of ['pode organizar minha semana sozinha', 'organiza minha semana todo domingo', 'volta a montar minha semana', 'Pode voltar a organizar minha semana sozinha de novo']) {
    b.servico.pausarSemana(); assert.equal(diz(t).text, Assunto.TEXTO_SEMANA_VOLTEI, t); assert.doesNotMatch(b.disco(), /pausada/, t);
  }
  assert.equal(await b.passada(), 'enviado');
  // as pausas gerais param a semana também; se ele pede só a semana de volta, ela volta mesmo com o resto pausado, até a próxima pausa geral
  for (const [para, resto] of [['para de avisar da minha agenda', 'nada'], ['para de puxar assunto', 'pausado']]) {
    limpar(); const c = await sozinha({ extra: { YUI_DM_ASSUNTO_PESSOAL: 'ativo' } });
    const diz = (texto) => Assunto.rotearDmAssunto({ ctx: ctxDaDm, call: falaDirigida, texto }, { env: c.env });
    assert.ok(diz(para).handled, para); assert.equal(await c.passada(), resto, para); assert.equal(estado.pedidos.length, 0, para);
    diz('pode organizar minha semana sozinha'); diz(para); assert.equal(await c.passada(), resto, para);
    diz('pode organizar minha semana sozinha'); assert.equal(await c.passada(), 'enviado', para); relogio.t += 4 * 60 * MINUTO; assert.notEqual(await c.passada(), 'enviado', para);
  }
  // o "não" antes da vírgula corrige, não manda parar
  for (const t of ['Não, organiza minha semana', 'yui, não: monta minha semana', 'não. planeja minha semana']) assert.deepEqual(diz(t), { handled: false }, t);
  // o pedido de sempre não é nenhum dos dois; de outra pessoa, nada; desligada, ela diz que está desligada
  for (const t of ['organiza minha semana', 'pode organizar minha semana', 'organiza minha semana de novo', 'não organiza a semana da equipe', 'para de organizar minha agenda']) assert.deepEqual(diz(t), { handled: false }, t);
  assert.deepEqual(diz('para de organizar minha semana sozinha', m.env, { ...ctxDaDm, role: 'USER' }), { handled: false });
  for (const chave of ['YUI_GOOGLE_SEMANA_SOZINHA', 'YUI_GOOGLE_SEMANA']) for (const x of ['pode organizar minha semana sozinha', 'para de organizar minha semana sozinha']) assert.deepEqual(diz(x, { ...m.env, [chave]: 'off' }), { handled: false }, chave);
  assert.equal(diz('pode organizar minha semana sozinha', { ...m.env, YUI_DM_ASSUNTO: 'off' }).text, Assunto.TEXTO_SEMANA_DESLIGADA);
});
await test('uma semana cheia cabe numa mensagem do Discord', async () => {
  const longa = (i) => ({ title: `Tarefa ${i} ${'com um nome bem comprido '.repeat(5)}`.slice(0, 98), due: `2027-01-0${4 + (i % 5)}T00:00:00.000Z`, status: 'needsAction' });
  const m = await sozinha({ tarefas: Array.from({ length: 12 }, (_, i) => longa(i)) });
  for (let i = 0; i < 3; i += 1) { semear(`Compromisso A${i} ${'x'.repeat(70)}`, new Date(dom(10, 0, 1 + i)).toISOString(), new Date(dom(11, 0, 1 + i)).toISOString()); semear(`Compromisso B${i} ${'y'.repeat(70)}`, new Date(dom(10, 30, 1 + i)).toISOString(), new Date(dom(12, 0, 1 + i)).toISOString()); }
  assert.equal(await m.passada(), 'enviado');
  assert.ok(m.dms[0].texto.length <= 2000, String(m.dms[0].texto.length)); assert.match(m.dms[0].texto, /7\. /); assert.match(m.dms[0].texto, /Responda \*\*sim\*\*/);
});
await test('o estado estragado em disco não abre proposta nenhuma', async () => {
  const bom = { id: 'semana:2027-01-04', em: dom(17, 5), de: '2027-01-04T04:00:00.000Z', ate: '2027-01-11T04:00:00.000Z', valeAte: dom(0, 0, 2), itens: ['0123456789abcdef0123'] };
  for (const [semana, abre] of [[bom, true], [{ ...bom, itens: [] }, false], [{ ...bom, itens: ['x'] }, false], [{ ...bom, de: 'ontem' }, false], [{ ...bom, valeAte: '1' }, false], [{ ...bom, em: null }, false], ['x', false], [null, false]]) {
    const arquivo = path.join(tmp, 'estragado.json'); fs.writeFileSync(arquivo, JSON.stringify({ versao: 1, base: true, semana }));
    const m = await sozinha({ arquivo, base: false }); assert.equal(Boolean(m.servico.semanaAberta()), abre, JSON.stringify(semana));
  }
});
Assunto.definirServicoDoAssunto(null);

section('F. o que nunca acontece');
await test('nenhum PATCH nem DELETE em tudo o que foi feito', () => {
  assert.ok(todosOsPedidos.includes('POST'));
  assert.deepEqual(todosOsPedidos.filter((x) => !['GET', 'POST'].includes(x)), []);
});

srv.closeAllConnections(); srv.close();
servidor.closeAllConnections(); servidor.close();
console.log(`\n${passed} ok, ${failures.length} falha(s)`);
process.exit(failures.length ? 1 : 0);
