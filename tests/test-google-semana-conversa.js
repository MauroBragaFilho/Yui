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
const estado = { eventos: new Map(), tarefas: [], pedidos: [], seq: 0, posts: 0, falharPost: () => false, falharLeitura: null, aoPost: null, falharPatch: false };
const todosOsPedidos = []; const corposDePatch = [];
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
      const fim = (e) => (e.end?.dateTime ? Date.parse(e.end.dateTime) : quando(e) + 1); // como o Google: timeMin compara com o FIM do evento
      const items = [...estado.eventos.values()].filter((e) => fim(e) > de && quando(e) < ate).sort((a, b) => quando(a) - quando(b));
      return json(200, { items });
    }
    const um = /^\/calendar\/v3\/calendars\/[^/]+\/events\/([^/]+)$/.exec(u.pathname);
    if (um && req.method === 'GET') return estado.eventos.has(um[1]) ? json(200, estado.eventos.get(um[1])) : json(404, { error: 'not_found' });
    if (/^\/tasks\/v1\/lists\/[^/]+\/tasks$/.test(u.pathname) && req.method === 'GET') {
      if (estado.falharLeitura === 'tarefas') return json(500, { error: 'backend' });
      return json(200, { items: estado.tarefas });
    }
    const tarefa = /^\/tasks\/v1\/lists\/[^/]+\/tasks\/([^/]+)$/.exec(u.pathname);
    if (tarefa) {
      const i = estado.tarefas.findIndex((x) => x.id === tarefa[1]);
      if (i < 0) return json(404, { error: 'not_found' });
      if (req.method === 'PATCH') {
        corposDePatch.push(corpo);
        if (estado.falharPatch) return json(500, { error: 'backend' });
        estado.tarefas = estado.tarefas.map((x, j) => (j === i ? { ...x, ...JSON.parse(corpo) } : x)); // cópia: a lista dos testes não muda
      }
      return json(200, estado.tarefas[i]);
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
  Object.assign(estado, { pedidos: [], posts: 0, falharPost: () => false, falharLeitura: null, aoPost: null, falharPatch: false, tarefas: TAREFAS });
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
async function sozinha({ escopos, extra = {}, arquivo = path.join(tmp, `assunto${++nEstado}.json`), tarefas = DA_SEMANA, em = dom(17, 5), base = true } = {}) {
  const m = montar({ ...(escopos ? { escopos } : {}), extra: { YUI_DM_ASSUNTO: 'ativo', YUI_GOOGLE_SEMANA_SOZINHA: 'ativo', YUI_SEM_CODIGO: 'ativo', ...extra } });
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
  assert.match(r.text, /^O plano mudou desde que eu mandei a proposta \(a agenda, as tarefas ou a hora\), então refiz e não marquei nada ainda\.\n\n\*\*Sua semana\*\*/);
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
  assert.match(r.text, /^O plano mudou desde que eu mandei a proposta, então não marquei nada\.\n\n[^]*Não achei tarefa aberta/); assert.equal(posts(), 0);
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
await test('nenhum PATCH nem DELETE em tudo o que foi feito até aqui', () => {
  assert.ok(todosOsPedidos.includes('POST'));
  assert.deepEqual(todosOsPedidos.filter((x) => !['GET', 'POST'].includes(x)), []);
});

section('H. o que ficou para trás, à noite (a mesma chave)');
const { normChars } = await imp('src/reminders/when.js');
const { feitasDaLista, qualFeita } = await imp('src/integrations/google/semana.js');
const COM_ID = DA_SEMANA.map((x, i) => ({ ...x, id: `tarefa${i + 1}xyz` }));
const patches = () => estado.pedidos.filter((p) => p.metodo === 'PATCH').length;
const naAgenda = (titulo, h, d, dur = 60, extra) => semear(titulo, new Date(dom(h, 0, d)).toISOString(), new Date(dom(h, dur, d)).toISOString(), extra);
/** Terça, 05/01/2027, 19:05: `quais` tinham horário hoje e o horário passou. */
async function noite({ quais = ['Enviar relatório'], tarefas = COM_ID, em = dom(19, 5, 2), d = 2, ...x } = {}) {
  const m = await sozinha({ tarefas, em, ...x });
  quais.forEach((t, i) => naAgenda(t, 9 + i, d));
  return m;
}
const abertasNoGoogle = () => estado.tarefas.filter((t) => t.status !== 'completed').map((t) => t.title);

await test('a hora: de segunda a sábado das 19h às 21h; propõe de amanhã a 7 dias e vale até o fim de amanhã', () => {
  const h = (t, ultima) => W.horaDoQueFicou({ agora: t, fuso: 'America/Cuiaba', ultima });
  for (const t of [dom(18, 59, 2), dom(21, 0, 2), dom(19, 30), dom(19, 30, 7), dom(9, 0, 3)]) assert.equal(h(t), null, new Date(t).toISOString());
  for (const t of [dom(19, 0, 2), dom(20, 59, 2)]) assert.deepEqual({ ...h(t) }, { id: 'atras:2027-01-05', desde: new Date(dom(0, 0)), de: new Date(dom(0, 0, 3)), ate: new Date(dom(0, 0, 10)), valeAte: dom(0, 0, 4) });
  assert.ok(h(dom(19, 0, 1)) && h(dom(19, 0, 6)), 'segunda e sábado também');
  assert.equal(+h(dom(19, 0, 2), dom(19, 5, 1)).desde, dom(19, 5, 1), 'desde a última proposta'); assert.equal(+h(dom(19, 0, 5), dom(19, 5, 1)).desde, dom(0, 0, 3), 'no máximo desde anteontem');
});
await test('o horário passou e a tarefa continua aberta: propõe outro, sem marcar nada, uma vez no dia', async () => {
  const m = await noite({ em: dom(18, 40, 2), extra: { YUI_DM_ASSUNTO_INTERVALO_MIN: '10' } });
  assert.equal(await m.passada(), 'nada'); assert.equal(estado.pedidos.length, 0, 'antes da hora nem lê');
  relogio.t = dom(19, 5, 2); assert.equal(await m.passada(), 'enviado');
  assert.equal(m.dms[0].texto, [
    'O horário desta tarefa passou e ela continua aberta no Google Tarefas. Ainda não marquei nada.', '',
    'Posso marcar este novo horário na sua agenda do Google:', '**Enviar relatório** — qua., 06/01, 09:00–10:00 (vence hoje)', '',
    ...m.dms[0].texto.split('\n').slice(5, -3),
    'Responda **sim** para marcar ou **não** para deixar como está.', 'Se já fez, diga **já fiz** que eu concluo no Google Tarefas.',
    'Se não quiser estes avisos, diga “para de organizar minha semana sozinha”.',
  ].join('\n'));
  assert.equal(posts(), 0); assert.equal(patches(), 0);
  assert.deepEqual(m.historico, [W.NO_HISTORICO_PARA_TRAS]);
  assert.doesNotMatch(m.disco(), /relat|Enviar/i);
  assert.match((await m.naDm('não')).text, /não mexi no Google/); relogio.t = dom(20, 30, 2); m.ctl.fala = 0;
  assert.equal(await m.passada(), 'nada'); assert.equal(m.dms.length, 1);
  naAgenda('Enviar relatório', 10, 3); relogio.t = dom(19, 5, 3); // no outro dia passou de novo
  assert.equal(await m.passada(), 'enviado'); assert.doesNotMatch(m.dms[1].texto, /Se não quiser estes avisos/);
});
await test('não é para trás: ainda por vir, em andamento, de três dias atrás, de dia inteiro, cancelado, já concluída ou já com outro horário', async () => {
  const casos = {
    'por vir': () => naAgenda('Enviar relatório', 20, 2), 'em andamento': () => naAgenda('Enviar relatório', 19, 2), 'três dias atrás': () => naAgenda('Enviar relatório', 9, -1),
    'dia inteiro': () => estado.eventos.set('di', { id: 'di', status: 'confirmed', summary: 'Enviar relatório', start: { date: '2027-01-05' }, end: { date: '2027-01-06' } }),
    outra: () => naAgenda('Dentista', 9, 2), 'com outro horário': () => { naAgenda('Enviar relatório', 9, 2); naAgenda('Enviar relatório', 10, 4); },
    concluída: () => { naAgenda('Enviar relatório', 9, 2); estado.tarefas = COM_ID.slice(1); },
  };
  for (const [nome, preparar] of Object.entries(casos)) { limpar(); const m = await noite({ quais: [] }); preparar(); assert.equal(await m.passada(), 'nada', nome); assert.equal(m.dms.length, 0, nome); }
});
await test('desligada ou pausada: nada é lido e nada sai; e o Google fora do ar também não vira mensagem', async () => {
  const m = await noite({ extra: { YUI_GOOGLE_SEMANA_SOZINHA: 'off' } }); assert.equal(await m.passada(), 'nada'); assert.equal(estado.pedidos.length, 0);
  limpar(); const b = await noite(); b.servico.pausarSemana(); assert.equal(await b.passada(), 'nada'); assert.equal(estado.pedidos.length, 0);
  limpar(); const c = await noite(); estado.falharLeitura = 'agenda'; assert.equal(await c.passada(), 'nada'); estado.falharLeitura = null; relogio.t += 30 * MINUTO; assert.equal(await c.passada(), 'nada'); relogio.t += 31 * MINUTO; assert.equal(await c.passada(), 'enviado');
});
await test('o "sim" marca o novo horário, mesmo no dia seguinte e depois de um reinício', async () => {
  const m = await noite({ quais: ['Enviar relatório', 'Estudar inglês'] }); await m.passada();
  assert.match(m.dms[0].texto, /^O horário destas tarefas passou e elas continuam abertas/); assert.match(m.dms[0].texto, /Posso marcar estes novos horários na sua agenda do Google:\n1\. [^]*\n2\. /); assert.match(m.dms[0].texto, /\*\*já fiz a 1\*\* ou \*\*já fiz todas\*\*/);
  const b = await sozinha({ arquivo: m.arquivo, base: false, em: dom(7, 30, 3), tarefas: COM_ID });
  assert.match((await b.naDm('sim')).text, /^Pronto, marquei 2 na sua agenda:/); assert.equal(posts(), 2); assert.equal(patches(), 0);
  limpar(); const c = await noite(); await c.passada(); const tarde = await sozinha({ arquivo: c.arquivo, base: false, em: dom(0, 1, 4), tarefas: COM_ID });
  assert.equal((await tarde.naDm('sim')).handled, false, 'venceu no fim do dia seguinte'); assert.equal(posts(), 0);
});
await test('mudou desde o aviso: não marca, e a nova proposta só fala do que ficou para trás', async () => {
  const m = await noite(); await m.passada(); naAgenda('Reunião', 9, 3, 90);
  const r = await m.naDm('sim');
  assert.match(r.text, /^O plano mudou desde que eu mandei a proposta \([^)]*\), então refiz e não marquei nada ainda\.\n\nPosso marcar este novo horário na sua agenda do Google:\n\*\*Enviar relatório\*\*/);
  assert.doesNotMatch(r.text, /Pagar o contador|Estudar inglês|Sua semana/); assert.equal(posts(), 0);
  assert.match((await m.naDm('sim')).text, /marquei 1/); assert.equal(posts(), 1);
  limpar(); const b = await noite(); await b.passada(); estado.tarefas = COM_ID.slice(1);
  assert.equal((await b.naDm('sim')).text, 'O plano mudou desde que eu mandei a proposta, então não marquei nada.'); assert.equal(posts(), 0);
});
await test('"já fiz" conclui a tarefa no Google, sem marcar nada, e vale uma vez só', async () => {
  for (const fala of ['já fiz', 'Não, já fiz!', 'terminei hoje cedo', 'tá feito', 'já fiz o relatório', 'já fiz a 1']) {
    limpar(); const m = await noite(); await m.passada();
    const r = await m.naDm(fala);
    assert.match(r.text, /^Feito: concluí a tarefa "Enviar relatório"/, fala); assert.equal(patches(), 1, fala); assert.equal(posts(), 0, fala);
    assert.deepEqual(abertasNoGoogle(), ['Pagar o contador', 'Estudar inglês'], fala);
    assert.equal(m.servico.semanaAberta(), null); await m.naDm('já fiz'); await m.naDm('sim'); assert.equal(patches(), 1, fala); assert.equal(posts(), 0, fala);
  }
});
await test('duas mensagens "já fiz" juntas concluem uma vez só', async () => {
  const m = await noite(); await m.passada();
  const rs = await Promise.all([m.naDm('já fiz'), m.naDm('já fiz')]);
  assert.equal(patches(), 1); assert.equal(rs.filter((r) => /concluí/.test(r.text ?? '')).length, 1);
});
await test('com mais de uma: "já fiz" pergunta qual, "já fiz a 1" conclui e propõe de novo o que sobrou', async () => {
  const quais = ['Enviar relatório', 'Pagar o contador', 'Estudar inglês'];
  const m = await noite({ quais }); await m.passada();
  assert.match((await m.naDm('já fiz')).text, /Qual delas você já fez\?/); assert.match((await m.naDm('já fiz a 7')).text, /Não tem o número 7/); assert.equal(patches(), 0);
  let r = await m.naDm('já fiz a 1');
  assert.match(r.text, /^Feito: concluí a tarefa "Enviar relatório"[^\n]*\n\nPosso marcar estes novos horários na sua agenda do Google:\n1\. \*\*Pagar o contador\*\*[^]*2\. \*\*Estudar inglês\*\*/); assert.equal(patches(), 1); assert.equal(posts(), 0);
  assert.match((await m.naDm('terminei')).text, /Qual delas você já fez\?/);
  r = await m.naDm('já fiz a 2');
  assert.match(r.text, /^Feito: concluí a tarefa "Estudar inglês"[^\n]*\n\nE o que sobrou, posso marcar na sua agenda do Google:\n\*\*Pagar o contador\*\*/); assert.equal(patches(), 2);
  assert.match((await m.naDm('sim')).text, /marquei 1/); assert.equal(posts(), 1); assert.deepEqual(abertasNoGoogle(), ['Pagar o contador']);
  limpar(); const b = await noite({ quais }); await b.passada(); r = await b.naDm('já fiz todas');
  assert.equal((r.text.match(/Feito: concluí/g) ?? []).length, 3); assert.doesNotMatch(r.text, /Posso marcar/); assert.equal(patches(), 3);
  limpar(); const c = await noite({ quais }); await c.passada(); r = await c.naDm('já fiz a 1 e a 2'); assert.equal(patches(), 2); assert.match((await c.naDm('já fiz')).text, /concluí a tarefa "Estudar inglês"/); assert.equal(patches(), 3); assert.equal(posts(), 0);
});
await test('pelo nome: só a da lista; nome que não está nela é conversa', async () => {
  const m = await noite({ quais: ['Enviar relatório', 'Pagar o contador'] }); await m.passada();
  assert.match((await m.naDm('já terminei a do contador')).text, /concluí a tarefa "Pagar o contador"/); assert.equal(patches(), 1);
  limpar(); const b = await noite(); await b.passada();
  assert.equal((await b.naDm('acabei de jantar, me conta uma novidade')).handled, false); assert.equal(patches(), 0); assert.equal(b.servico.semanaAberta(), null);
  assert.equal(b.assistente.trocas(OWNER, 'cerebro@dm:1').length, 1, 'a conversa sabe do que ele pode estar falando');
  limpar(); const c = await noite({ quais: ['Comprar o jantar'], tarefas: [{ id: 'tarefa9xyz', title: 'Comprar o jantar', status: 'needsAction' }] }); await c.passada();
  await c.naDm('acabei de jantar'); assert.equal(patches(), 0, 'jantar não é comprar o jantar');
  limpar(); const d = await noite({ quais: ['Relatório um', 'Relatório dois'], tarefas: ['Relatório um', 'Relatório dois'].map((title, i) => ({ id: `tarefa${i}rel`, title, status: 'needsAction' })) }); await d.passada();
  assert.match((await d.naDm('já fiz o relatório')).text, /Não tenho certeza de qual você já fez: diga o número/); assert.equal(patches(), 0);
});
await test('nunca diz que concluiu sem concluir', async () => {
  const m = await noite(); await m.passada(); estado.falharPatch = true;
  let r = await m.naDm('já fiz'); assert.match(r.text, /^Não concluí a tarefa "Enviar relatório"/); assert.equal(r.feito, undefined); assert.equal(abertasNoGoogle().length, 3);
  limpar(); const b = await noite(); await b.passada(); estado.falharLeitura = 'tarefas'; assert.match((await b.naDm('já fiz')).text, /Não consegui ler as tarefas[^]*Não concluí nada/); assert.equal(patches(), 0);
  limpar(); const c = await noite(); await c.passada(); estado.tarefas = COM_ID.slice(1); assert.match((await c.naDm('já fiz')).text, /já não está aberta no Google Tarefas/); assert.equal(patches(), 0);
  limpar(); const d = await noite(); await d.passada(); estado.tarefas = [...COM_ID, { ...COM_ID[0], id: 'tarefa8xyz' }]; r = await d.naDm('já fiz'); assert.match(r.text, /Há mais de uma tarefa aberta com o nome/); assert.equal(patches(), 0);
});
await test('sem poder mexer nas tarefas, ela não oferece o "já fiz"; sem o pedido direto, confirma antes', async () => {
  const m = await noite({ escopos: [E.ESCOPOS_DE_ESCRITA.agenda, E.ESCOPOS.tarefas] }); assert.equal(await m.passada(), 'enviado');
  assert.doesNotMatch(m.dms[0].texto, /já fiz/); const r = await m.naDm('já fiz'); assert.doesNotMatch(r.text ?? '', /Feito/); assert.equal(patches(), 0);
  limpar(); const b = await noite({ extra: { YUI_SEM_CODIGO: 'off' } }); await b.passada();
  assert.match((await b.naDm('já fiz')).text, /Vou marcar como concluída no Google Tarefas:[^]*Confirma\?/); assert.equal(patches(), 0);
  assert.match((await b.naDm('sim')).text, /concluí a tarefa "Enviar relatório"/); assert.equal(patches(), 1);
});
await test('sem resposta, o aviso de ontem não segura o de hoje, e o que acabou depois do aviso entra no de amanhã', async () => {
  const m = await noite({ quais: ['Enviar relatório'] }); naAgenda('Estudar inglês', 19, 2); await m.passada(); assert.doesNotMatch(m.dms[0].texto, /Estudar inglês/, 'ainda em andamento às 19:05');
  naAgenda('Pagar o contador', 10, 3); relogio.t = dom(19, 5, 3); assert.equal(await m.passada(), 'enviado');
  assert.match(m.dms[1].texto, /\*\*Pagar o contador\*\*/); assert.match(m.dms[1].texto, /\*\*Estudar inglês\*\*/); assert.doesNotMatch(m.dms[1].texto, /Enviar relatório/, 'o que já foi proposto não volta sozinho');
  assert.match((await m.naDm('já fiz o inglês')).text, /concluí a tarefa "Estudar inglês"/); assert.equal(patches(), 1, 'a resposta vale para o aviso novo');
  relogio.t = dom(19, 5, 4); m.ctl.fala = 0; assert.equal(await m.passada(), 'nada');
});
await test('a segunda que ficou presa atrás da semana de domingo aparece na terça; a proposta que o Discord recusou não conta', async () => {
  const m = await sozinha({ tarefas: COM_ID }); assert.equal(await m.passada(), 'enviado');
  naAgenda('Enviar relatório', 9, 1); relogio.t = dom(19, 5, 1); assert.equal(await m.passada(), 'nada');
  relogio.t = dom(19, 5, 2); assert.equal(await m.passada(), 'enviado'); assert.match(m.dms[1].texto, /\*\*Enviar relatório\*\*/);
  limpar(); const b = await noite(); b.ctl.entrega = async () => { throw Object.assign(new Error('x'), { code: 'DONO_CONVERSANDO' }); }; assert.equal(await b.passada(), 'dono-ativo');
  assert.doesNotMatch(b.disco(), /proposta/); b.ctl.entrega = async () => ({ sent: true }); relogio.t = dom(20, 0, 2); assert.equal(await b.passada(), 'enviado'); assert.match(b.disco(), /"propostaEm"/);
});
await test('perguntar não é dizer que fez: nada é concluído e a proposta continua', async () => {
  const quais = ['Enviar relatório', 'Pagar o contador', 'Estudar inglês'];
  for (const t of ['já mandei o relatório', 'já fiz o relatório e fui jantar', 'já fiz o relatório?', 'fiz o relatório?', 'já fiz, né?', 'já fiz?', 'já fiz todas?', 'já paguei o contador?', 'já fiz o relatório?!']) {
    limpar(); const m = await noite({ quais }); await m.passada();
    assert.match((await m.naDm(t)).text, /^Ainda não mexi no Google\./, t); assert.equal(patches(), 0, t); assert.ok(m.servico.semanaAberta(), t);
    assert.match((await m.naDm('já fiz a 1')).text, /concluí a tarefa "Enviar relatório"/, t);
  }
  limpar(); const b = await noite(); await b.passada(); assert.match((await b.naDm('já fiz?')).text, /Se você já fez, diga \*\*já fiz\*\*/);
  assert.match((await b.naDm('sim')).text, /^Ainda não mexi/); assert.equal(patches() + posts(), 0, 'o "sim" aqui pode ser as duas coisas'); assert.match((await b.naDm('sim, marca')).text, /marquei 1/); assert.equal(posts(), 1); assert.equal(patches(), 0);
});
await test('depois de "qual delas você já fez?", o número sozinho é o que ele fez, nunca o que marcar', async () => {
  const quais = ['Enviar relatório', 'Pagar o contador', 'Estudar inglês'];
  for (const [t, titulo] of [['a 1', 'Enviar relatório'], ['só a 2', 'Pagar o contador'], ['a primeira', 'Enviar relatório'], ['a 3 eu já fiz', 'Estudar inglês'], ['a do contador', 'Pagar o contador'], ['só o relatório', 'Enviar relatório'], ['a dois', 'Pagar o contador']]) {
    limpar(); const m = await noite({ quais }); await m.passada(); await m.naDm('já fiz');
    assert.ok((await m.naDm(t)).text.startsWith(`Feito: concluí a tarefa "${titulo}"`), t); assert.equal(patches(), 1, t); assert.equal(posts(), 0, t);
  }
  limpar(); const b = await noite({ quais }); await b.passada(); await b.naDm('já fiz'); assert.match((await b.naDm('sim')).text, /Qual delas você já fez/); assert.match((await b.naDm('marca a 1')).text, /marquei 1/); assert.equal(patches(), 0);
  limpar(); const c = await noite({ quais }); await c.passada(); await c.naDm('já fiz'); assert.match((await c.naDm('não')).text, /não mexi no Google/); assert.equal(c.servico.semanaAberta(), null);
  limpar(); const d = await noite({ quais }); await d.passada(); await d.naDm('já fiz'); assert.equal((await d.naDm('que horas são')).handled, false); assert.equal(patches() + posts(), 0);
  // o mesmo no que sobrou, que já é uma lista pedida por ele
  limpar(); const e = await noite({ quais }); await e.passada(); await e.naDm('já fiz a 1'); await e.naDm('já fiz'); assert.match((await e.naDm('sim')).text, /Qual delas/); assert.match((await e.naDm('a 2')).text, /concluí a tarefa "Estudar inglês"/); assert.equal(posts(), 0);
  // sem a pergunta, "a 1" continua sendo o que marcar
  limpar(); const f = await noite({ quais }); await f.passada(); assert.match((await f.naDm('só a 1')).text, /marquei 1/); assert.equal(patches(), 0);
});
await test('o Google falhou ou o nome serve para duas: a proposta continua e dá para dizer de novo', async () => {
  for (const falha of [() => { estado.falharPatch = true; }, () => { estado.falharLeitura = 'tarefas'; }]) {
    limpar(); const m = await noite(); await m.passada(); falha(); await m.naDm('já fiz'); assert.equal(m.servico.semanaAberta()?.id, 'atras:2027-01-05');
    estado.falharPatch = false; estado.falharLeitura = null; assert.match((await m.naDm('já fiz')).text, /concluí a tarefa "Enviar relatório"/);
  }
  const quais = ['Relatório um', 'Relatório dois', 'Lavar o carro']; const tarefas = quais.map((title, i) => ({ id: `tarefa${i}rel`, title, status: 'needsAction' }));
  limpar(); const b = await noite({ quais, tarefas }); await b.passada(); assert.match((await b.naDm('já fiz o relatório')).text, /diga o número/); assert.match((await b.naDm('já fiz a 2')).text, /concluí a tarefa "Relatório dois"/);
  estado.falharPatch = true; const r = await b.naDm('já fiz a 1'); assert.match(r.text, /^Não concluí[^]*tentar de novo, diga \*\*já fiz a 1\*\*[^]*\*\*menos a 1\*\* marca só o que falta/); assert.equal(r.feito, undefined); estado.falharPatch = false;
  for (const t of ['sim', 'todas', 'só a 1']) { assert.match((await b.naDm(t)).text, /Você disse que já fez a 1: para eu concluir, diga \*\*já fiz a 1\*\*/, t); assert.equal(posts(), 0, t); } assert.match((await b.naDm('já fiz a 1')).text, /concluí a tarefa "Relatório um"/);
  // uma das duas falhou de vez: não propõe de novo a que ele disse que fez
  limpar(); const c = await noite({ quais, tarefas }); await c.passada(); estado.falharPatch = true; const x = await c.naDm('já fiz a 1 e a 2'); assert.doesNotMatch(x.text, /Posso marcar/); estado.falharPatch = false;
  // uma já não está aberta
  limpar(); const d = await noite({ quais, tarefas }); await d.passada(); estado.tarefas = tarefas.slice(1); const y = await d.naDm('já fiz todas'); assert.match(y.text, /^Uma delas já não está aberta/); assert.equal(patches(), 2);
});
await test('disse que fez e ela não concluiu: o "sim" não marca a que ele já fez', async () => {
  const quais = ['Enviar relatório', 'Pagar o contador', 'Estudar inglês'];
  for (const daNoite of [true, false]) for (const [falha, texto] of [[() => { estado.falharPatch = true; }, /Quando quiser tentar de novo, diga \*\*já fiz a 1\*\*/], [() => { estado.tarefas = COM_ID.slice(1); }, /(?:não está|Não achei)[^]*O resto da proposta/]]) {
    limpar(); const m = daNoite ? await noite({ quais }) : await sozinha({ tarefas: COM_ID, em: dom(9, 0, 2) }); if (daNoite) await m.passada(); else await m.naDm('organiza minha semana');
    falha(); assert.match((await m.naDm('já fiz a 1')).text, texto); estado.falharPatch = false;
    assert.match((await m.naDm('sim')).text, /Você disse que já fez a 1/); assert.equal(posts(), 0);
    let r = await m.naDm('menos a 1'); if (/^O plano mudou/.test(r.text)) { assert.doesNotMatch(r.text, /Enviar relatório/); assert.equal(posts(), 0); r = await m.naDm('sim'); }
    assert.match(r.text, /marquei 2/); assert.equal(posts(), 2); assert.ok(![...estado.eventos.values()].some((e) => e.id.startsWith('ev') && e.summary === 'Enviar relatório' && e.start.dateTime > new Date(relogio.t).toISOString()));
  }
  limpar(); const b = await noite(); await b.passada(); estado.falharPatch = true; assert.match((await b.naDm('já fiz')).text, /tentar de novo, diga \*\*já fiz\*\*\.$/); estado.falharPatch = false; assert.match((await b.naDm('sim')).text, /Você disse que já fez essa[^]*diga \*\*já fiz\*\*\.$/); assert.equal(posts(), 0); assert.match((await b.naDm('já fiz')).text, /concluí/);
});
await test('disse que fez todas, ou duas de três, e o Google falhou; ou nenhuma está mais aberta', async () => {
  const quais = ['Enviar relatório', 'Pagar o contador', 'Estudar inglês'];
  for (const daNoite of [true, false]) {
    const nova = async () => { limpar(); const m = daNoite ? await noite({ quais }) : await sozinha({ tarefas: COM_ID, em: dom(9, 0, 2) }); if (daNoite) await m.passada(); else await m.naDm('organiza minha semana'); return m; };
    let m = await nova(); estado.falharPatch = true; assert.match((await m.naDm('já fiz todas')).text, /diga \*\*já fiz todas\*\*\.$/); estado.falharPatch = false;
    assert.match((await m.naDm('sim')).text, /diga \*\*já fiz todas\*\*\.$/); assert.equal(posts(), 0); await m.naDm('já fiz todas'); assert.equal(patches() >= 3, true); assert.equal(posts(), 0);
    m = await nova(); estado.falharPatch = true; await m.naDm('já fiz a 1 e a 2'); estado.falharPatch = false; assert.match((await m.naDm('só a 1')).text, /Você disse que já fez a 1 e a 2/); assert.equal(posts(), 0);
    m = await nova(); estado.tarefas = []; assert.doesNotMatch((await m.naDm('já fiz todas')).text, /tentar de novo|continua valendo/); assert.ok(!/marquei/.test((await m.naDm('sim')).text ?? '')); assert.equal(posts(), 0);
  }
});
await test('"a 1 mais tarde", "a mãe já foi" e "o relatório de ontem" não dizem que fez: pergunta', async () => {
  for (const t of ['a 1 mais tarde', 'o contador mais tarde', 'a 2 à tarde', 'a 1 amanhã', 'a 2 às 15h']) {
    limpar(); const m = await noite({ quais: ['Enviar relatório', 'Pagar o contador'] }); await m.passada(); await m.naDm('já fiz'); assert.match((await m.naDm(t)).text, /^Ainda não mexi/, t); assert.equal(patches() + posts(), 0, t);
  }
  const tarefas = ['Ligar para a mãe', 'Pagar a conta de luz'].map((title, i) => ({ id: `tarefa${i}mae`, title, status: 'needsAction' }));
  for (const t of ['a mãe já foi', 'já paguei a conta de ontem']) { limpar(); const m = await noite({ quais: tarefas.map((x) => x.title), tarefas }); await m.passada(); assert.match((await m.naDm(t)).text, /diga o número|Qual delas/, t); assert.equal(patches(), 0, t); }
});
await test('o aviso que não chegou não esconde o que ficou para trás, mesmo se ele falou no meio', async () => {
  const m = await noite(); m.ctl.entrega = async () => { await m.naDm('oi, tudo bem?'); throw Object.assign(new Error('x'), { code: 'DONO_CONVERSANDO' }); }; assert.equal(await m.passada(), 'dono-ativo'); assert.doesNotMatch(m.disco(), /proposta/);
  m.ctl.entrega = async () => ({ sent: true }); m.ctl.fala = 0; relogio.t = dom(20, 30, 2); assert.equal(await m.passada(), 'enviado');
  limpar(); const b = await noite(); b.ctl.entrega = async () => { throw Object.assign(new Error('x'), { code: 'DONO_CONVERSANDO' }); }; assert.equal(await b.passada(), 'dono-ativo'); assert.ok(!/marquei/.test((await b.naDm('sim')).text ?? '')); assert.equal(posts(), 0); // não chegou: não há o que confirmar
});
await test('dois nomes que só mudam na etiqueta: conclui a da lista', async () => {
  const tarefas = ['[Casa] Limpar filtro', '[Escritório] Limpar filtro'].map((title, i) => ({ id: `tarefa${i}fil`, title, status: 'needsAction' }));
  const m = await noite({ quais: ['[Casa] Limpar filtro'], tarefas }); await m.passada(); assert.match((await m.naDm('já fiz')).text, /concluí a tarefa "\[Casa\] Limpar filtro"/); assert.deepEqual(abertasNoGoogle(), ['[Escritório] Limpar filtro']);
});
await test('o plano mudou só para uma das escolhidas: não marca nenhuma sem mostrar de novo', async () => {
  const m = await noite({ quais: ['Enviar relatório', 'Pagar o contador'] }); await m.passada(); estado.tarefas = COM_ID.filter((t) => t.title !== 'Pagar o contador');
  assert.match((await m.naDm('sim')).text, /^O plano mudou/); assert.equal(posts(), 0);
});
await test('com a semana de domingo ainda esperando resposta, a noite de segunda não a atropela; respondida, volta ao normal', async () => {
  const m = await sozinha({ tarefas: COM_ID }); assert.equal(await m.passada(), 'enviado');
  naAgenda('Enviar relatório', 9, 1); relogio.t = dom(19, 5, 1); assert.equal(await m.passada(), 'nada'); assert.ok(m.servico.semanaAberta());
  await m.naDm('não'); m.ctl.fala = 0; assert.equal(await m.passada(), 'enviado'); assert.match(m.dms[1].texto, /^O horário desta tarefa passou/); assert.match(m.dms[1].texto, /Se não quiser estes avisos/);
});
await test('na semana de domingo o "já fiz a 1" também conclui, e o resto da semana volta como proposta', async () => {
  const m = await sozinha({ tarefas: COM_ID }); await m.passada();
  const r = await m.naDm('já fiz a 1'); assert.match(r.text, /^Feito: concluí a tarefa "Enviar relatório"[^\n]*\n\n\*\*Sua semana\*\*/); assert.doesNotMatch(r.text.split('Sua semana')[1], /Enviar relatório/); assert.equal(patches(), 1);
  assert.match((await m.naDm('sim')).text, /marquei 2/); assert.equal(posts(), 2);
});
await test('no "organiza minha semana" pedido por ele, o "já fiz" só vale com a chave ligada', async () => {
  for (const [chave, n] of [['ativo', 1], ['off', 0]]) {
    limpar(); const m = await sozinha({ tarefas: COM_ID, em: dom(9, 0, 2), extra: { YUI_GOOGLE_SEMANA_SOZINHA: chave } });
    assert.match((await m.naDm('organiza minha semana')).text, /Vou marcar estes 3 horários/); const r = await m.naDm('já fiz a 1'); assert.equal(patches(), n, chave); assert.equal(r.handled, n === 1, chave);
  }
});
await test('o estado estragado em disco não abre a proposta do que ficou para trás', async () => {
  const bom = { id: 'atras:2027-01-05', em: dom(19, 5, 2), desde: '2027-01-05T04:00:00.000Z', de: '2027-01-06T04:00:00.000Z', ate: '2027-01-13T04:00:00.000Z', valeAte: dom(0, 0, 4), itens: ['0123456789abcdef0123'], tarefas: ['0123456789abcdef0123'] };
  for (const [semana, abre] of [[bom, true], [{ ...bom, desde: 'hoje' }, false], [{ ...bom, tarefas: ['x'] }, false], [{ ...bom, tarefas: [] }, false], [{ ...bom, tarefas: [bom.itens[0], bom.itens[0]] }, false]]) {
    const arquivo = path.join(tmp, 'estragado2.json'); fs.writeFileSync(arquivo, JSON.stringify({ versao: 1, base: true, semana }));
    const m = await sozinha({ arquivo, base: false, em: dom(20, 0, 2) }); assert.equal(Boolean(m.servico.semanaAberta()), abre, JSON.stringify(semana));
  }
});
await test('as frases do "já fiz"', () => {
  const l = (t, n) => feitasDaLista(normChars(t).trim(), n);
  for (const t of ['já fiz', 'fiz', 'Já fiz!', 'eu já fiz isso hoje', 'sim, já fiz ontem', 'não, já fiz', 'já está feito', 'acabei de fazer', 'concluí a tarefa', 'já terminei essa', 'já fiz, obrigado', 'já fiz sim', 'já fiz kkk', 'já fiz, viu', 'já fiz, tá?', 'já fiz ✅', 'já foi', 'essa eu já fiz', 'já fiz hoje cedo, valeu']) { assert.deepEqual(l(t, 1), { indices: [0] }, t); assert.deepEqual(l(t, 2), { duvida: true }, t); }
  for (const [t, n, r] of [['já fiz a 1 e a 3', 3, [0, 2]], ['já fiz todas menos a 2', 3, [0, 2]], ['terminei a primeira', 2, [0]], ['já fiz as duas', 2, [0, 1]], ['terminei tudo', 3, [0, 1, 2]], ['já fiz as três', 3, [0, 1, 2]], ['já fiz tudo isso aí', 2, [0, 1]], ['já fiz as duas primeiras', 3, [0, 1]], ['já fiz as 2 últimas', 3, [1, 2]], ['a 1 eu já fiz', 3, [0]], ['a 2 já foi', 3, [1]], ['só fiz a 2', 3, [1]], ['a primeira eu fiz', 3, [0]], ['todas eu já fiz', 2, [0, 1]], ['a 1 tá feita', 3, [0]], ['todas já foram feitas', 2, [0, 1]], ['tá tudo feito', 3, [0, 1, 2]], ['tudo feito', 2, [0, 1]], ['marca a 1 como feita', 3, [0]], ['pode marcar todas como concluídas', 2, [0, 1]], ['já fiz a um e a dois', 3, [0, 1]], ['já fiz ontem a 2', 3, [1]], ['conclui a 1', 3, [0]]]) assert.deepEqual(l(t, n), { indices: r }, t);
  for (const t of ['já fiz a 1, marca a 2', 'já fiz, marca a 2', 'já fiz a segunda', 'já fiz as duas', 'já fiz as cinco', 'já fiz quase tudo', 'já fiz metade', 'fiz 2', 'já fiz na segunda', 'já fiz semana passada', 'a 1 já fiz, marca a 2']) assert.deepEqual(l(t, 3), { duvida: true }, t);
  for (const t of ['já fiz o relatório hoje', 'já fiz o relatório, obrigado', 'o relatório eu já fiz', 'o relatório tá feito']) assert.deepEqual(l(t, 2), { nome: 'relatorio' }, t);
  for (const t of ['o relatório já foi', 'já fiz o relatório de hoje']) assert.deepEqual(l(t, 2), { nome: 'relatorio', duvida: true }, t);
  assert.deepEqual(l('já fiz o relatório?', 2), { nome: 'relatorio', pergunta: true }); assert.deepEqual(l('já paguei o contador', 2), { nome: 'contador', verbo: 'paguei', ja: true }); assert.deepEqual(l('já paguei', 2), { nome: '', verbo: 'paguei', ja: true });
  assert.deepEqual(l('já fiz a 5', 2), { invalido: 5 }); assert.deepEqual(l('já fiz o relatório', 2), { nome: 'relatorio' }); assert.deepEqual(l('fiz 2 horas de inglês', 1), { nome: '2 horas de ingles' });
  for (const t of ['não fiz', 'ainda não fiz', 'eu não fiz', 'fiz não', 'feito', 'já fizeram o gol', 'sim', 'fizemos', 'vou fazer', 'já', 'já resolvi ligar para o dentista', 'a 1 eu ainda não fiz', 'o que eu já fiz hoje', 'já foi ao mercado', 'paguei', 'vai ficar pronto', 'oi yui', 'já paguei o que devia']) assert.equal(l(t, 1), null, t);
});
await test('qual tarefa é: palavras inteiras e o verbo do título no passado', () => {
  const titulos = ['Pagar o boleto da internet', 'Ligar para o dentista', 'Enviar relatório [Trabalho]', 'Ler o capítulo 3', null, 'Fazer a mala', 'Começar o curso', 'Buscar o terno', 'Vender a bicicleta', 'Ir ao banco'];
  const q = (t) => qualFeita(feitasDaLista(normChars(t).trim(), 10), titulos).indices;
  for (const [t, r] of [['já fiz o relatório', [2]], ['já paguei a internet', [0]], ['resolvi ligar para o dentista', []], ['resolvi pagar o boleto da internet', []], ['já paguei o boleto', [0]], ['já paguei', [0]], ['paguei o boleto da internet', [0]], ['já liguei pro dentista', [1]], ['liguei para o dentista', [1]], ['já enviei o relatório', [2]], ['já li o capítulo 3', [3]], ['já comecei o curso', [6]], ['já busquei o terno', [7]], ['já vendi a bicicleta', [8]], ['já fiz a mala', [5]], ['comprei o relatório', []], ['já fiz o relatório e o boleto', [0, 2]], ['já enviei o relatório e paguei o boleto', [0, 2]], ['já li o capítulo 3, comecei o curso e vendi a bicicleta', [3, 6, 8]], ['já fiz inter', []], ['acabei de ligar para o dentista', [1]], ['acabei de falar com o dentista', []]]) assert.deepEqual(q(t), r, t);
  assert.deepEqual(qualFeita({ nome: 'internet' }, titulos), { indices: [0] }); assert.deepEqual(qualFeita({ nome: 'relatorio' }, ['Relatório', 'Enviar relatório']), { indices: [0] }, 'o nome igual vale mais'); assert.deepEqual(qualFeita({ nome: '...' }, titulos), { indices: [] });
  // na dúvida, pergunta: outro verbo, só parte do que ele disse, ou um nome que serve para duas
  for (const [t, r] of [['já mandei o relatório', [2]], ['já fiz o relatório e fui jantar', [2]], ['já paguei o boleto e a luz', [0]]]) assert.deepEqual(qualFeita(feitasDaLista(normChars(t).trim(), 10), titulos), { indices: r, duvida: true }, t);
  assert.deepEqual(qualFeita({ nome: 'relatorio' }, ['Relatório um', 'Relatório dois']), { indices: [0, 1], duvida: true });
});
Assunto.definirServicoDoAssunto(null);
await test('a única mudança em algo que já existia foi concluir tarefa', () => {
  assert.ok(todosOsPedidos.includes('PATCH')); assert.ok(!todosOsPedidos.includes('DELETE'));
  assert.deepEqual([...new Set(corposDePatch)], ['{"status":"completed"}']);
});

srv.closeAllConnections(); srv.close();
servidor.closeAllConnections(); servidor.close();
console.log(`\n${passed} ok, ${failures.length} falha(s)`);
process.exit(failures.length ? 1 : 0);
