// O aviso com ação (YUI_DM_ASSUNTO_AGIR, padrão off): do aviso na DM à mudança no Google, depois da resposta do dono. Assunto na DM, avisos pessoais, assistente do Google e a rota
// dos lembretes são os de verdade, contra um Google FALSO em loopback aberto por este teste. O lembrete muito adiado é do test-lembrete-adiado.js.
// Nada de rede de verdade: o fetch recusa qualquer endereço fora do loopback.
// Execução: npm run test:avisocomacao   (node tests/test-aviso-com-acao.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CLIENT_ID, CLIENT_SECRET, REFRESH_TOKEN } from './helpers/googleFalso.js';

process.env.NODE_ENV = 'test';
const repoRoot = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-aviso-acao-'));
const OWNER = '111111111111111111';
const OUTRO = '222222222222222222';
for (const k of Object.keys(process.env)) if (/^(?:YUI_|AI_)/.test(k)) delete process.env[k];
Object.assign(process.env, {
  DATABASE_DIR: path.join(tmp, 'db'), YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: OWNER, YUI_MEMORY_ENABLED: 'false', YUI_ALERTS: 'false', LOG_LEVEL: 'error',
  YUI_FUSO: 'America/Cuiaba', YUI_FACHADA_LOG: path.join(tmp, 'fachada.jsonl'), YUI_HISTORICO_COMPARTILHADO: 'false', YUI_REMINDERS_FILE: path.join(tmp, 'lembretes-padrao.json'),
});

const imp = (rel) => import(pathToFileURL(path.join(repoRoot, rel)).href);
const E = await imp('src/integrations/google/endpoints.js');
const arq = await imp('src/integrations/google/arquivoToken.js');
const { criarAutenticador } = await imp('src/integrations/google/auth.js');
const { dadosParaAvisosPessoais } = await imp('src/integrations/google/index.js');
const esc = await imp('src/integrations/google/escrita.js');
const ass = await imp('src/integrations/google/assistenteEscrita.js');
const C = await imp('src/integrations/google/choque.js');
const W = await imp('src/integrations/google/semanaSozinha.js');
const Prop = await imp('src/core/avisos/propostaAberta.js');
const Assunto = await imp('src/cerebro/dmAssunto.js');
const P = await imp('src/cerebro/avisosPessoais.js');
const { criarFachada } = await imp('src/core/orquestracao/fachada.js');
const { criarRegistroPadrao } = await imp('src/core/runtime/registro.js');
const { createApprovalManager } = await imp('src/core/security/approvalManager.js');
const { requestContextDoCore } = await imp('src/core/orquestracao/adaptadores.js');
const { routeReminders, limparCorrecoesParaTestes, limparDiasParaTestes } = await imp('src/reminders/assistant.js');
const { createReminderStore } = await imp('src/reminders/store.js');

// ── O Google falso ──
const estado = { eventos: new Map(), tarefas: [], pedidos: [], seq: 0, falharLeitura: null, falharEscrita: false };
const servidor = http.createServer((req, res) => {
  let corpo = '';
  req.on('data', (c) => { corpo += c; });
  req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    const json = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (u.pathname === '/token') return json(200, { access_token: 'tok-falso', expires_in: 3600 });
    estado.pedidos.push({ metodo: req.method, caminho: u.pathname, corpo: corpo ? JSON.parse(corpo) : null });
    if (req.method !== 'GET' && estado.falharEscrita) return json(500, { error: 'backend' });
    if (/^\/calendar\/v3\/calendars\/[^/]+\/events$/.test(u.pathname) && req.method === 'POST') {
      const b = JSON.parse(corpo); const id = `ev${++estado.seq}`;
      const ev = { id, status: 'confirmed', summary: b.summary, start: b.start, end: b.end, htmlLink: `https://www.google.com/calendar/event?eid=${id}` };
      estado.eventos.set(id, ev); return json(200, ev);
    }
    if (/^\/calendar\/v3\/calendars\/[^/]+\/events$/.test(u.pathname) && req.method === 'GET') {
      if (estado.falharLeitura === 'agenda') return json(500, { error: 'backend' });
      const de = Date.parse(u.searchParams.get('timeMin')); const ate = Date.parse(u.searchParams.get('timeMax'));
      const ini = (e) => Date.parse(e.start.dateTime ?? `${e.start.date}T04:00:00Z`);
      const fim = (e) => Date.parse(e.end.dateTime ?? `${e.end.date}T04:00:00Z`); // como o Google: timeMin compara com o FIM do evento
      return json(200, { items: [...estado.eventos.values()].filter((e) => fim(e) > de && ini(e) < ate).sort((a, b) => ini(a) - ini(b)) });
    }
    const um = /^\/calendar\/v3\/calendars\/[^/]+\/events\/([^/]+)$/.exec(u.pathname);
    if (um) {
      if (!estado.eventos.has(um[1])) return json(404, { error: 'not_found' });
      if (req.method === 'PATCH') estado.eventos.set(um[1], { ...estado.eventos.get(um[1]), ...JSON.parse(corpo) });
      return json(200, estado.eventos.get(um[1]));
    }
    if (/^\/tasks\/v1\/lists\/[^/]+\/tasks$/.test(u.pathname)) return estado.falharLeitura === 'tarefas' ? json(500, { error: 'backend' }) : json(200, { items: estado.tarefas.filter((t) => t.status !== 'completed') });
    const tarefa = /^\/tasks\/v1\/lists\/[^/]+\/tasks\/([^/]+)$/.exec(u.pathname);
    const i = tarefa ? estado.tarefas.findIndex((x) => x.id === tarefa[1]) : -1;
    if (i < 0) return json(404, { error: 'not_found' });
    if (req.method === 'PATCH') estado.tarefas = estado.tarefas.map((x, j) => (j === i ? { ...x, ...JSON.parse(corpo) } : x));
    return json(200, estado.tarefas[i]);
  });
});
await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${servidor.address().port}`;
const hosts = () => E.hostsDeBaseLocal(base);
const fetchImpl = (url, o) => { if (!String(url).startsWith(base)) throw new Error(`rede fora do loopback: ${url}`); return globalThis.fetch(url, o); };
/** A leitura dos avisos pessoais não aceita outro endereço por parâmetro: o pedido ao Google é desviado inteiro para o falso. */
const desviar = (url, o) => { const u = new URL(url); return globalThis.fetch(`${base}${u.pathname}${u.search}`, o); };
const escritas = () => estado.pedidos.filter((p) => p.metodo !== 'GET').map((p) => p.metodo);

/** Um instante de Cuiabá (UTC-4): terça, 05/01/2027 + `d` dias. */
const ter = (h, min = 0, d = 0) => Date.UTC(2027, 0, 5 + d, h + 4, min);
const iso = (t) => new Date(t).toISOString();
const relogio = { t: ter(9) };
const semear = (titulo, ini, fim, extra = {}) => { const id = `s${++estado.seq}`; estado.eventos.set(id, { id, status: 'confirmed', summary: titulo, start: { dateTime: iso(ini) }, end: { dateTime: iso(fim) }, ...extra }); return id; };
const horaDe = (id) => { const e = estado.eventos.get(id); return [Date.parse(e.start.dateTime), Date.parse(e.end.dateTime)]; };
const limpar = () => {
  Object.assign(estado, { pedidos: [], falharLeitura: null, falharEscrita: false, tarefas: [] }); estado.eventos.clear(); relogio.t = ter(9);
  limparCorrecoesParaTestes(); limparDiasParaTestes(); Assunto.definirServicoDoAssunto(null);
};

let passed = 0;
const failures = [];
const test = async (name, fn) => {
  try { limpar(); await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (err) {
    failures.push(name); console.log(`  FALHA ${name}\n        ${String(err?.stack ?? err).split('\n').slice(0, 8).join('\n        ')}`);
  }
};
const section = (t) => console.log(`\n${t}`);

const LIGADO = { YUI_DM_ASSUNTO: 'ativo', YUI_DM_ASSUNTO_PESSOAL: 'ativo', YUI_DM_ASSUNTO_AGIR: 'ativo', YUI_GOOGLE_ALTERAR: 'ativo' };
let n = 0;
/** O cérebro inteiro desta função, com o Google falso. `arquivo` repetido = ele reiniciou no meio. */
async function montar({ extra = {}, escopos = [E.ESCOPOS_DE_ESCRITA.agenda, E.ESCOPOS_DE_ESCRITA.tarefas], arquivo = path.join(tmp, `assunto${++n}.json`) } = {}) {
  const token = path.join(tmp, `token${++n}.json`);
  arq.gravarArquivoDeToken(token, { client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: REFRESH_TOKEN, escopos }, { restringir: () => {} });
  const env = { YUI_GOOGLE: 'true', YUI_GOOGLE_SEM_ROTA_PRIVADA: 'true', YUI_GOOGLE_TOKEN_ARQUIVO: token, YUI_FUSO: 'America/Cuiaba', YUI_GOOGLE_ESCRITA: 'ativo', YUI_SEM_CODIGO: 'ativo', ...LIGADO, ...extra };
  const autenticador = criarAutenticador({ env, hosts, fetchImpl, alertar: async () => true, log: { warn() {} }, restringir: () => {} });
  const aprovacoes = createApprovalManager({ auditFn: () => {}, persistFile: null, env, now: () => relogio.t });
  const fachada = criarFachada({ env, registro: criarRegistroPadrao(), aprovacoes, execucaoLiberada: true, executar: esc.executorDoGoogle({ autenticador, env, fetchImpl, hosts }), gravar: async () => {} });
  const contexto = (userId) => requestContextDoCore({ userId, role: 'OWNER', memoryScope: 'none' }, { canal: 'discord', authLevel: 'discord-session' });
  const assistente = ass.criarAssistenteDeEscrita({ env, fachada, aprovacoes, autenticador, contexto, fetchImpl, hosts, agora: () => relogio.t });
  const lembretes = createReminderStore({ file: path.join(tmp, `lembretes${++n}.json`), now: () => relogio.t });
  const ctl = { fala: 0, entrega: async () => ({ sent: true }) };
  const dms = []; const historico = []; const auditoria = [];
  const servico = Assunto.criarDmAssunto({
    env, agora: () => relogio.t, ownerId: OWNER, enviar: async (texto, o) => { dms.push(texto); return ctl.entrega(texto, o); }, ia: async () => 'O Fulano abriu uma live agora, vai ver?',
    registrarNoHistorico: (t) => { historico.push(t); return true; }, atividade: () => ctl.fala, outraPergunta: () => false, arquivo, arquivoPresenca: path.join(tmp, `presenca${n}.json`), audit: (...a) => auditoria.push(a),
    pessoal: P.criarAvisosPessoais({
      env, lerLembretes: () => [], lerGoogle: ({ agora, comTarefas }) => dadosParaAvisosPessoais({ env, agora, comTarefas, deps: { autenticador, fetchImpl: desviar } }),
      montarAcao: (aviso, { agora }) => assistente.montarAviso(aviso, { agora }),
    }),
    semana: W.criarFonteDaSemana({ env, montar: (o) => assistente.montarSemanaSozinha(o) }),
  });
  Assunto.definirServicoDoAssunto(servico);
  const passada = async () => (await servico.passada()).resultado;
  /** A mensagem comum do dono na DM, pelo caminho de verdade (a rota dos lembretes leva ao assistente do Google). */
  const diz = (text, x = {}) => { ctl.fala = relogio.t; return routeReminders({ text, userId: OWNER, privado: true, conversa: true, ...x }, { store: lembretes, env, now: new Date(relogio.t), isOwner: (id) => id === OWNER, escritaGoogle: assistente }); };
  relogio.t -= 12 * 3_600_000; await servico.passada(); relogio.t += 12 * 3_600_000; // a linha de base, antes do dia começar (fora do horário dos avisos)
  estado.pedidos = [];
  return { env, assistente, servico, passada, diz, ctl, dms, historico, auditoria, lembretes, arquivo, disco: () => fs.readFileSync(arquivo, 'utf8'), aberta: () => servico.semanaAberta() };
}
/** "Dentista" (10h às 11h) e "Reunião" (10h30 às 12h) de amanhã se cruzam. */
const cruzar = ({ a = {}, b = {}, d = 1 } = {}) => [semear('Dentista', ter(10, 0, d), ter(11, 0, d), a), semear('Reunião', ter(10, 30, d), ter(12, 0, d), b)];
const SERIE = { recurringEventId: 'serie1' };

section('A. a chave');
await test('padrão off; só "ativo" liga, e só com as duas chaves de que depende', () => {
  for (const v of [undefined, '', 'off', 'true', '1', 'sim']) assert.equal(Prop.avisosComAcaoLigados({ ...LIGADO, YUI_DM_ASSUNTO_AGIR: v }), false, String(v));
  assert.equal(Prop.avisosComAcaoLigados({ ...LIGADO, YUI_DM_ASSUNTO_AGIR: ' Ativo ' }), true);
  for (const k of ['YUI_DM_ASSUNTO', 'YUI_DM_ASSUNTO_PESSOAL']) assert.equal(Prop.avisosComAcaoLigados({ ...LIGADO, [k]: 'off' }), false, k);
});
await test('desligada: o aviso de sempre, sem pergunta, e nada fica esperando', async () => {
  const m = await montar({ extra: { YUI_DM_ASSUNTO_AGIR: 'off' } }); cruzar();
  assert.equal(await m.passada(), 'enviado');
  assert.match(m.dms[0], /se cruzam/); assert.match(m.dms[0], /vale mudar um deles\.$/); assert.doesNotMatch(m.dms[0], /Responda/);
  assert.equal(m.aberta(), null); assert.equal(JSON.parse(m.disco()).semana ?? null, null);
  assert.equal((await m.diz('sim')).handled, false); assert.deepEqual(escritas(), []);
});

section('B. dois compromissos que se cruzam');
await test('duas opções: nada muda antes da resposta; "1" muda só aquele, para o horário proposto', async () => {
  const m = await montar(); const [dentista, reuniao] = cruzar();
  assert.equal(await m.passada(), 'enviado');
  assert.equal(m.dms[0], [
    'Olhei sua agenda e amanhã dois compromissos se cruzam: “Dentista”, das 10:00 às 11:00, e “Reunião”, que começa às 10:30.', 'Posso passar um dos dois para um horário livre:',
    '1. **Dentista** — qua., 06/01, 10:00–11:00 → 09:00–10:00', '2. **Reunião** — qua., 06/01, 10:30–12:00 → 11:30–13:00', 'Responda **1** ou **2** para eu mudar na sua agenda do Google, ou **não** para deixar como está.'].join('\n'));
  assert.deepEqual(escritas(), []);
  relogio.t = ter(13);
  const r = await m.diz('1');
  assert.equal(r.handled, true); assert.match(r.text, /Dentista/);
  assert.deepEqual(escritas(), ['PATCH']);
  assert.deepEqual(horaDe(dentista), [ter(9, 0, 1), ter(10, 0, 1)]); assert.deepEqual(horaDe(reuniao), [ter(10, 30, 1), ter(12, 0, 1)]);
  assert.equal(m.aberta(), null);
});

/** Manda o aviso do choque e confere que ele ficou esperando a resposta. */
async function proposto(o = {}, choque = {}) {
  const m = await montar(o); const ids = cruzar(choque);
  assert.equal(await m.passada(), 'enviado');
  assert.ok(m.aberta(), 'a proposta ficou aberta');
  estado.pedidos = [];
  return { m, ids };
}
const intactos = ([dentista, reuniao], d = 1) => { assert.deepEqual(horaDe(dentista), [ter(10, 0, d), ter(11, 0, d)]); assert.deepEqual(horaDe(reuniao), [ter(10, 30, d), ter(12, 0, d)]); };
const deSempre = (m) => { assert.match(m.dms[0], /vale mudar um deles\.$/); assert.doesNotMatch(m.dms[0], /Responda/); assert.equal(m.aberta(), null); };

await test('"2" muda só o segundo', async () => {
  const { m, ids: [dentista, reuniao] } = await proposto();
  assert.match((await m.diz('2')).text, /Reunião/);
  assert.deepEqual(escritas(), ['PATCH']);
  assert.deepEqual(horaDe(reuniao), [ter(11, 30, 1), ter(13, 0, 1)]); assert.deepEqual(horaDe(dentista), [ter(10, 0, 1), ter(11, 0, 1)]);
});
await test('"muda o 2" vale como a escolha', async () => {
  const { m, ids: [, reuniao] } = await proposto();
  await m.diz('muda o 2');
  assert.deepEqual(escritas(), ['PATCH']); assert.deepEqual(horaDe(reuniao), [ter(11, 30, 1), ter(13, 0, 1)]);
});
await test('"muda o 2 para as 18h" não é uma das escolhas: nada muda e a proposta fecha', async () => {
  const { m, ids } = await proposto();
  await m.diz('muda o 2 para as 18h');
  assert.deepEqual(escritas(), []); assert.equal(m.aberta(), null); intactos(ids);
});
await test('"não" deixa como está', async () => {
  const { m, ids } = await proposto();
  assert.match((await m.diz('não')).text, /deixei a agenda como está/);
  assert.deepEqual(escritas(), []); assert.equal(m.aberta(), null); intactos(ids);
});
await test('com duas opções, "sim", "pode" e "ok" perguntam qual e a proposta continua aberta', async () => {
  const { m, ids } = await proposto();
  for (const fala of ['sim', 'pode', 'ok']) {
    const r = await m.diz(fala);
    assert.equal(r.handled, true, fala); assert.match(r.text, /Responda \*\*1\*\* ou \*\*2\*\*/, fala);
    assert.deepEqual(escritas(), [], fala); assert.ok(m.aberta(), fala);
  }
  intactos(ids);
  await m.diz('1'); assert.deepEqual(escritas(), ['PATCH']);
});
await test('"1 e 2" não muda nada e pergunta de novo; "3" não existe', async () => {
  const { m, ids } = await proposto();
  assert.match((await m.diz('1 e 2')).text, /Mudar um só já resolve/);
  assert.match((await m.diz('3')).text, /Não tem o número 3/);
  assert.deepEqual(escritas(), []); assert.ok(m.aberta()); intactos(ids);
});
const OUTRA_PESSOA = { email: 'fulano@example.com', responseStatus: 'accepted' };
for (const [nome, b] of [
  ['uma série', SERIE],
  ['um convite de outra pessoa', { organizer: { self: false }, attendees: [{ self: true, responseStatus: 'accepted' }] }],
  ['um evento com outros convidados', { organizer: { self: true }, attendees: [{ self: true, responseStatus: 'accepted' }, OUTRA_PESSOA] }],
  ['uma reserva que o Gmail pôs', { eventType: 'fromGmail' }],
]) {
  await test(`o outro é ${nome}: uma opção só, e "sim" muda o que é só dele`, async () => {
    const { m, ids: [dentista, reuniao] } = await proposto({}, { b });
    assert.match(m.dms[0], /Posso passar este/); assert.match(m.dms[0], /Responda \*\*sim\*\*/); assert.doesNotMatch(m.dms[0], /\*\*Reunião\*\*/);
    await m.diz('sim');
    assert.deepEqual(escritas(), ['PATCH']);
    assert.deepEqual(horaDe(dentista), [ter(9, 0, 1), ter(10, 0, 1)]); assert.deepEqual(horaDe(reuniao), [ter(10, 30, 1), ter(12, 0, 1)]);
  });
}
await test('nenhum dos dois pode ser mudado: o aviso de sempre, sem pergunta', async () => {
  const m = await montar(); cruzar({ a: SERIE, b: { eventType: 'fromGmail' } });
  assert.equal(await m.passada(), 'enviado'); deSempre(m);
});
await test('com YUI_GOOGLE_ALTERAR desligada: o aviso de sempre', async () => {
  const m = await montar({ extra: { YUI_GOOGLE_ALTERAR: 'off' } }); cruzar();
  assert.equal(await m.passada(), 'enviado'); deSempre(m);
});
await test('sem a permissão de escrever na agenda: o aviso de sempre', async () => {
  const m = await montar({ escopos: [E.ESCOPOS_DE_ESCRITA.tarefas, 'https://www.googleapis.com/auth/calendar.readonly'] }); cruzar();
  assert.equal(await m.passada(), 'enviado'); deSempre(m);
});
await test('sem vaga no dia, vai para o dia seguinte e o texto diz a data', async () => {
  const m = await montar();
  cruzar();
  for (const [h, min, ate, ateMin] of [[7, 0, 10, 0], [12, 0, 15, 30], [15, 30, 19, 0], [19, 0, 21, 0]]) semear('Ocupado', ter(h, min, 1), ter(ate, ateMin, 1));
  assert.equal(await m.passada(), 'enviado');
  assert.match(m.dms[0], /\*\*Dentista\*\* — qua\., 06\/01, 10:00–11:00 → qui\., 07\/01, 10:00–11:00/);
});
const diaInteiro = (de, ate) => estado.eventos.set(`d${++estado.seq}`, { id: `d${estado.seq}`, status: 'confirmed', summary: 'Viagem', start: { date: de }, end: { date: ate } });
await test('pula o fim de semana', async () => {
  relogio.t = ter(9, 0, 2); const m = await montar();
  cruzar({ d: 3 });
  for (const [h, ate] of [[7, 10], [12, 15], [15, 18], [18, 21]]) semear('Ocupado', ter(h, 0, 3), ter(ate, 0, 3));
  assert.equal(await m.passada(), 'enviado');
  assert.match(m.dms[0], /sex\., 08\/01, 10:00–11:00 → seg\., 11\/01, 10:00–11:00/);
});
await test('pula o dia tomado por um evento de dia inteiro', async () => {
  const m = await montar();
  cruzar(); diaInteiro('2027-01-07', '2027-01-08');
  for (const [h, ate] of [[7, 10], [12, 15], [15, 18], [18, 21]]) semear('Ocupado', ter(h, 0, 1), ter(ate, 0, 1));
  assert.equal(await m.passada(), 'enviado');
  assert.match(m.dms[0], /→ sex\., 08\/01, 10:00–11:00/);
});
await test('respeita os 15 minutos de margem dos outros compromissos', async () => {
  const m = await montar(); cruzar(); semear('Academia', ter(8, 0, 1), ter(9, 0, 1));
  assert.equal(await m.passada(), 'enviado');
  assert.match(m.dms[0], /\*\*Dentista\*\* — qua\., 06\/01, 10:00–11:00 → 12:30–13:30/); // 09:00 encostaria na Academia
});
await test('um bloco de 8h às 18h que contém os dois não impede a proposta', async () => {
  const m = await montar(); cruzar(); semear('Trabalho', ter(8, 0, 1), ter(18, 0, 1));
  assert.equal(await m.passada(), 'enviado');
  assert.match(m.dms[0], /10:00–11:00 → 09:00–10:00/); assert.match(m.dms[0], /10:30–12:00 → 11:30–13:00/);
});
await test('o choque sumiu antes da resposta: diz isso e não escreve', async () => {
  const { m, ids: [, reuniao] } = await proposto();
  estado.eventos.delete(reuniao);
  assert.match((await m.diz('1')).text, /já não está na sua agenda/);
  assert.deepEqual(escritas(), []); assert.equal(m.aberta(), null);
});
await test('o horário proposto foi ocupado: não escreve, manda proposta nova e a resposta a ela vale', async () => {
  const { m, ids: [dentista] } = await proposto();
  semear('Academia', ter(9, 0, 1), ter(10, 0, 1));
  const r = await m.diz('1');
  assert.match(r.text, /refiz a proposta/); assert.match(r.text, /10:00–11:00 → 12:30–13:30/);
  assert.deepEqual(escritas(), []); assert.ok(m.aberta());
  await m.diz('1');
  assert.deepEqual(escritas(), ['PATCH']); assert.deepEqual(horaDe(dentista), [ter(12, 30, 1), ter(13, 30, 1)]);
});
await test('a proposta refeita ainda sabe o nome do compromisso que não dá para mudar', async () => {
  const m = await montar(); semear('Preparar reunião', ter(10, 0, 1), ter(11, 0, 1)); semear('Reunião', ter(10, 30, 1), ter(12, 0, 1), SERIE);
  assert.equal(await m.passada(), 'enviado'); semear('Academia', ter(9, 0, 1), ter(10, 0, 1)); estado.pedidos = [];
  assert.match((await m.diz('sim')).text, /refiz a proposta/);
  assert.match((await m.diz('muda a reunião')).text, /^Ainda não mexi em nada/); assert.deepEqual(escritas(), []); assert.ok(m.aberta());
  await m.diz('sim'); assert.deepEqual(escritas(), ['PATCH']);
});
await test('o choque mudou de hora e começa em menos de 45 minutos: a proposta refeita ainda pode ser aceita', async () => {
  const { m, ids: [dentista, reuniao] } = await proposto();
  Object.assign(estado.eventos.get(reuniao), { start: { dateTime: iso(ter(10, 0, 1)) }, end: { dateTime: iso(ter(11, 30, 1)) } });
  relogio.t = ter(9, 22, 1);
  const r = await m.diz('1'); assert.match(r.text, /A agenda mudou/); assert.deepEqual(escritas(), []);
  const r2 = await m.diz('1'); assert.doesNotMatch(r2.text, /A agenda mudou/); assert.deepEqual(escritas(), ['PATCH']);
  assert.notDeepEqual([horaDe(dentista), horaDe(reuniao)], [[ter(10, 0, 1), ter(11, 0, 1)], [ter(10, 0, 1), ter(11, 30, 1)]]);
});
await test('a proposta refeita no próprio dia diz "hoje", e não "amanhã"', async () => {
  const { m } = await proposto(); assert.match(m.dms[0], /amanhã dois compromissos/);
  relogio.t = ter(9, 20, 1); // o horário das 9h, proposto na véspera, já passou
  const r = await m.diz('1');
  assert.match(r.text, /refiz a proposta/); assert.match(r.text, /hoje dois compromissos/); assert.doesNotMatch(r.text, /amanhã/); assert.deepEqual(escritas(), []);
});
await test('o primeiro já começou: o "1" não serve mais, e o "2" da mesma mensagem ainda vale', async () => {
  const { m, ids: [, reuniao] } = await proposto();
  relogio.t = ter(10, 5, 1);
  assert.match((await m.diz('1')).text, /Ainda dá para mudar o outro: responda \*\*2\*\*/); assert.deepEqual(escritas(), []); assert.ok(m.aberta());
  await m.diz('2'); assert.deepEqual(escritas(), ['PATCH']); assert.deepEqual(horaDe(reuniao), [ter(11, 30, 1), ter(13, 0, 1)]);
});
await test('"com", "para" e outras palavras de ligação não são o nome do compromisso', async () => {
  for (const [a, fala] of [['Reunião com João', 'com'], ['Entrega para o cliente', 'para'], ['Almoço com uma amiga', 'com uma']]) {
    limpar(); const m = await montar(); semear(a, ter(10, 0, 1), ter(11, 0, 1)); semear('Dentista', ter(10, 30, 1), ter(12, 0, 1));
    assert.equal(await m.passada(), 'enviado'); estado.pedidos = [];
    await m.diz(fala); assert.deepEqual(escritas(), [], fala);
  }
});
await test('a leitura do Google falhou: não escreve, e a mesma resposta vale quando ele voltar', async () => {
  const { m, ids: [dentista, reuniao] } = await proposto();
  estado.falharLeitura = 'agenda';
  assert.match((await m.diz('1')).text, /Não mexi em nada, e a proposta continua valendo/);
  assert.deepEqual(escritas(), []); intactos([dentista, reuniao]); assert.ok(m.aberta());
  estado.falharLeitura = null;
  await m.diz('1'); assert.deepEqual(escritas(), ['PATCH']); assert.deepEqual(horaDe(dentista), [ter(9, 0, 1), ter(10, 0, 1)]);
});
await test('"tira o 2", "não quero o 1", "sem o 1" nunca mudam o outro: pergunta de novo', async () => {
  const { m, ids } = await proposto();
  for (const fala of ['tira o 2', 'não quero o 1', 'sem o 1', 'menos a 2', 'cancela o 2', 'não muda o 1', 'fica o 1', '1?', '1 ou 2', 'um', 'só um', 'muda um', 'segundo', 'tanto faz', 'pode mudar', 'muda']) {
    assert.match((await m.diz(fala)).text, /^Ainda não mexi em nada: qual dos dois eu mudo\?/, fala);
    assert.deepEqual(escritas(), [], fala); assert.ok(m.aberta(), fala);
  }
  intactos(ids);
});
await test('o jeito dele de escolher: pelo número, com gentileza ou pelo nome do compromisso', async () => {
  for (const fala of ['quero a 2', 'opção 2', 'pode ser o 2', 'vai de 2', '2️⃣', '2, por favor', 'o segundo', 'a reunião', 'muda a reunião', 'muda a da reunião']) {
    limpar(); const { m, ids: [dentista, reuniao] } = await proposto();
    await m.diz(fala);
    assert.deepEqual(escritas(), ['PATCH'], fala); assert.deepEqual(horaDe(reuniao), [ter(11, 30, 1), ter(13, 0, 1)], fala); assert.deepEqual(horaDe(dentista), [ter(10, 0, 1), ter(11, 0, 1)], fala);
  }
});
await test('o jeito dele de recusar', async () => {
  for (const fala of ['não, obrigado', 'melhor não', 'agora não', 'não muda', 'nn', 'não, deixa assim', 'deixa como está, obrigado', 'deixa pra lá', 'nenhum dos dois']) {
    limpar(); const { m, ids } = await proposto();
    assert.match((await m.diz(fala)).text, /deixei a agenda como está/, fala);
    assert.deepEqual(escritas(), [], fala); assert.equal(m.aberta(), null, fala); intactos(ids);
  }
});
await test('com uma opção só, "s" e "pode mudar" mudam; "manda bala" confere antes', async () => {
  for (const [fala, muda] of [['s', true], ['pode mudar', true], ['pode sim', true], ['manda bala', false], ['ok', false]]) {
    limpar(); const { m } = await proposto({}, { b: SERIE });
    const r = await m.diz(fala);
    assert.deepEqual(escritas(), muda ? ['PATCH'] : [], fala);
    if (!muda) { assert.match(r.text, /^Ainda não mexi em nada\./, fala); assert.ok(m.aberta(), fala); }
  }
});
await test('o horário proposto continua livre, mas abriu outro mais perto: vale o que ele aprovou', async () => {
  const m = await montar(); const [dentista] = cruzar(); const academia = semear('Academia', ter(8, 0, 1), ter(9, 0, 1));
  assert.equal(await m.passada(), 'enviado'); assert.match(m.dms[0], /10:00–11:00 → 12:30–13:30/); estado.pedidos = [];
  estado.eventos.delete(academia);
  await m.diz('1'); assert.deepEqual(escritas(), ['PATCH']); assert.deepEqual(horaDe(dentista), [ter(12, 30, 1), ter(13, 30, 1)]);
});
await test('um dos dois mudou de hora e ainda cruza: não diz que sumiu, mostra como ficou e espera a resposta', async () => {
  const { m, ids: [dentista, reuniao] } = await proposto();
  Object.assign(estado.eventos.get(reuniao), { start: { dateTime: iso(ter(10, 15, 1)) }, end: { dateTime: iso(ter(11, 45, 1)) } });
  const r = await m.diz('1');
  assert.match(r.text, /^A agenda mudou desde o meu aviso, então não mexi em nada/); assert.match(r.text, /que começa às 10:15/); assert.deepEqual(escritas(), []); assert.ok(m.aberta());
  await m.diz('1'); assert.deepEqual(escritas(), ['PATCH']); assert.deepEqual(horaDe(dentista), [ter(9, 0, 1), ter(10, 0, 1)]);
  relogio.t = ter(13); assert.notEqual(await m.passada(), 'enviado'); // o choque refeito já foi dito: não volta como aviso novo
});
await test('título só com emoji ou igual ao outro fora a etiqueta: muda o evento certo e o nome fica como era', async () => {
  for (const [a, b] of [['🏥', 'Reunião'], ['[Curso] Aula', '[Casa] Aula'], ['Aula 🎓', 'Aula 🏠']]) {
    limpar(); const m = await montar(); const ids = [semear(a, ter(10, 0, 1), ter(11, 0, 1)), semear(b, ter(10, 30, 1), ter(12, 0, 1))];
    assert.equal(await m.passada(), 'enviado'); estado.pedidos = [];
    await m.diz('1');
    assert.deepEqual(escritas(), ['PATCH'], a); assert.deepEqual(ids.map((id) => estado.eventos.get(id).summary), [a, b]);
    assert.deepEqual(horaDe(ids[0]), [ter(9, 0, 1), ter(10, 0, 1)], a); assert.deepEqual(horaDe(ids[1]), [ter(10, 30, 1), ter(12, 0, 1)], a);
  }
});
await test('o nome do compromisso que não dá para mudar nunca muda o outro', async () => {
  for (const [a, b, fala] of [['Preparar reunião', 'Reunião', 'muda a reunião'], ['Ligar para o dentista', 'Dentista', 'o dentista'], ['Aula de inglês', 'Aula', 'aula']]) {
    limpar(); const m = await montar(); const ids = [semear(a, ter(10, 0, 1), ter(11, 0, 1)), semear(b, ter(10, 30, 1), ter(12, 0, 1), SERIE)];
    assert.equal(await m.passada(), 'enviado'); estado.pedidos = [];
    assert.match((await m.diz(fala)).text, /^Ainda não mexi em nada\./, fala); assert.deepEqual(escritas(), [], fala); assert.ok(m.aberta(), fala);
    await m.diz(a); assert.deepEqual(escritas(), ['PATCH'], a); assert.deepEqual(horaDe(ids[0]), [ter(9, 0, 1), ter(10, 0, 1)], a);
  }
});
await test('mudou de hora e falta pouco: não diz que o choque sumiu', async () => {
  for (const [h, min] of [[9, 50], [10, 5]]) {
    limpar(); const { m, ids: [dentista] } = await proposto();
    Object.assign(estado.eventos.get(dentista), { start: { dateTime: iso(ter(10, 5, 1)) }, end: { dateTime: iso(ter(11, 5, 1)) } });
    relogio.t = ter(h, min, 1);
    const r = await m.diz('1');
    assert.doesNotMatch(r.text, /já não está na sua agenda/, `${h}:${min}`); assert.deepEqual(escritas(), []);
  }
});
await test('o que não tem nome não é oferecido', async () => {
  const m = await montar(); semear('', ter(10, 0, 1), ter(11, 0, 1)); semear('Reunião', ter(10, 30, 1), ter(12, 0, 1));
  assert.equal(await m.passada(), 'enviado');
  assert.match(m.dms[0], /Posso passar este/); assert.doesNotMatch(m.dms[0], /sem nome\*\*|sem título\)\*\*/);
});
await test('um voo ou convite longo não é lugar livre, e o horário novo não atravessa a borda de um bloco', () => {
  const fuso = 'America/Cuiaba';
  const ev = (titulo, ini, fim, extra = {}) => ({ titulo, inicio: iso(ini), fim: iso(fim), diaInteiro: false, ...extra });
  const novos = (bloco) => {
    const eventos = [ev('Dentista', ter(10, 0, 1), ter(11, 0, 1)), ev('Reunião', ter(10, 30, 1), ter(12, 0, 1)), bloco];
    const choque = C.conflitosDaAgenda({ eventos, agora: ter(9), fuso }).find((c) => c.par.every((e) => e.titulo !== bloco.titulo));
    return C.opcoesDoChoque({ par: choque.par, eventos, agora: ter(9), fuso }).map((o) => [o.novo, o.novo + o.fim - o.inicio]);
  };
  for (const x of [{ fixo: true }, { livre: true, bloqueia: true }]) for (const [ini, fim] of novos(ev('Voo', ter(8, 0, 1), ter(14, 0, 1), x))) assert.ok(ini >= ter(14, 15, 1) || fim <= ter(7, 45, 1), JSON.stringify(x));
  const curto = novos(ev('Trabalho', ter(9, 30, 1), ter(13, 30, 1))); assert.ok(curto.length);
  for (const [ini, fim] of curto) assert.ok((ini >= ter(9, 30, 1) && fim <= ter(13, 30, 1)) || ini >= ter(13, 45, 1) || fim <= ter(9, 15, 1));
});
await test('o título do convite de outra pessoa não vai para a conversa', async () => {
  const { m } = await proposto({}, { b: { organizer: { self: false }, attendees: [{ self: true, responseStatus: 'accepted' }] } });
  assert.match(m.dms[0], /Reunião/);
  assert.equal((await m.diz('e o que você acha disso tudo?', { channelId: '999', guildId: null })).handled, false);
  const trocas = ['cerebro@dm:999', 'discord-dm:999', 'desconhecido'].flatMap((c) => m.assistente.trocas(OWNER, c));
  assert.equal(trocas.length, 1); assert.match(trocas[0].resposta, /Dentista/); assert.doesNotMatch(trocas[0].resposta, /Reunião/);
});
await test('a escrita falhou: não diz que fez', async () => {
  const { m, ids } = await proposto();
  estado.falharEscrita = true;
  const r = await m.diz('1');
  assert.equal(r.handled, true); assert.match(r.text, /Não /); assert.doesNotMatch(r.text, /Feito|Pronto/); intactos(ids);
});
await test('duas respostas "1" ao mesmo tempo mudam uma vez só', async () => {
  const { m } = await proposto();
  await Promise.all([m.diz('1'), m.diz('1')]);
  assert.deepEqual(escritas(), ['PATCH']);
});
await test('outra fala fecha a proposta, e um "1" depois não faz nada', async () => {
  const { m, ids } = await proposto();
  assert.equal((await m.diz('bom dia')).handled, false); assert.equal(m.aberta(), null);
  assert.equal((await m.diz('1')).handled, false); assert.deepEqual(escritas(), []); intactos(ids);
});
await test('a proposta vale até a hora do choque', async () => {
  const { m, ids } = await proposto();
  relogio.t = ter(10, 30, 1);
  assert.equal(m.aberta(), null);
  assert.equal((await m.diz('1')).handled, false); assert.deepEqual(escritas(), []); intactos(ids);
});

section('C. a tarefa que vence hoje');
await test('propõe um horário ainda hoje e marca depois do "sim"', async () => {
  relogio.t = ter(16, 20); const m = await montar(); estado.tarefas = [{ id: 't1', title: 'Pagar o contador', due: '2027-01-05T00:00:00.000Z', status: 'needsAction' }];
  assert.equal(await m.passada(), 'enviado');
  assert.match(m.dms.at(-1), /Pagar o contador/); assert.deepEqual(escritas(), []);
  const r = await m.diz('sim'); assert.equal(r.handled, true);
  assert.deepEqual(escritas(), ['POST']);
});
const tarefa = (id, title, dia = '2027-01-05') => ({ id, title, due: `${dia}T00:00:00.000Z`, status: 'needsAction' });
/** Às 16:20, com as tarefas dadas: manda o aviso e devolve o cérebro. */
async function avisoDeTarefas(...tarefas) {
  relogio.t = ter(16, 20); const m = await montar(); estado.tarefas = tarefas;
  assert.equal(await m.passada(), 'enviado'); estado.pedidos = [];
  return m;
}
await test('"não": não marca nada', async () => {
  const m = await avisoDeTarefas(tarefa('t1', 'Pagar o contador'));
  assert.match((await m.diz('não')).text, /não mexi/);
  assert.deepEqual(escritas(), []); assert.equal(m.aberta(), null);
});
await test('"já fiz": conclui no Google Tarefas e não cria evento', async () => {
  const m = await avisoDeTarefas(tarefa('t1', 'Pagar o contador'));
  assert.equal((await m.diz('já fiz')).handled, true);
  assert.deepEqual(escritas(), ['PATCH']); assert.equal(estado.tarefas[0].status, 'completed'); assert.equal(estado.eventos.size, 0);
});
await test('o jeito dele de recusar e de aceitar; "pode" e "manda bala" conferem antes', async () => {
  for (const [fala, faz] of [['não, obrigado', 'fecha'], ['melhor não', 'fecha'], ['deixa como está, valeu', 'fecha'], ['marca aí', 'marca'], ['s', 'marca'], ['pode marcar', 'marca'], ['manda bala', 'espera'], ['pode', 'espera']]) {
    limpar(); const m = await avisoDeTarefas(tarefa('t1', 'Pagar o contador'));
    assert.equal((await m.diz(fala)).handled, true, fala);
    assert.deepEqual(escritas(), faz === 'marca' ? ['POST'] : [], fala); assert.equal(Boolean(m.aberta()), faz === 'espera', fala);
  }
});
await test('a leitura falhou na hora do "sim": não marca, não fala da semana e a resposta vale depois', async () => {
  const m = await avisoDeTarefas(tarefa('t1', 'Pagar o contador'));
  assert.doesNotMatch(m.dms.at(-1), /organiza minha semana/);
  estado.falharLeitura = 'tarefas';
  const r = await m.diz('sim');
  assert.match(r.text, /continua valendo/); assert.doesNotMatch(r.text, /organiza minha semana/); assert.deepEqual(escritas(), []); assert.ok(m.aberta());
  estado.falharLeitura = null;
  await m.diz('sim'); assert.deepEqual(escritas(), ['POST']);
});
await test('duas tarefas, "só a 1": marca uma', async () => {
  const m = await avisoDeTarefas(tarefa('t1', 'Pagar o contador'), tarefa('t2', 'Regar as plantas'));
  assert.match(m.dms.at(-1), /só a 1/);
  await m.diz('só a 1');
  assert.deepEqual(escritas(), ['POST']); assert.equal(estado.eventos.size, 1);
});
await test('sem vaga no resto de hoje, propõe amanhã e diz isso', async () => {
  relogio.t = ter(20, 40); const m = await montar(); estado.tarefas = [tarefa('t1', 'Pagar o contador')];
  assert.equal(await m.passada(), 'enviado');
  assert.match(m.dms[0], /qua\., 06\/01, 09:00–10:00 \(vence hoje, não achei vaga antes\)/); assert.deepEqual(escritas(), []);
});
await test('sem horário livre hoje nem amanhã: o aviso de sempre, sem pergunta', async () => {
  relogio.t = ter(16, 20); const m = await montar(); estado.tarefas = [tarefa('t1', 'Pagar o contador')];
  diaInteiro('2027-01-05', '2027-01-07');
  assert.equal(await m.passada(), 'enviado');
  assert.match(m.dms[0], /Pagar o contador/); assert.doesNotMatch(m.dms[0], /Responda/); assert.equal(m.aberta(), null);
});
await test('tarefa concluída antes da resposta: o "sim" não marca', async () => {
  const m = await avisoDeTarefas(tarefa('t1', 'Pagar o contador'));
  estado.tarefas[0].status = 'completed';
  assert.equal((await m.diz('sim')).handled, true);
  assert.deepEqual(escritas(), []);
});
await test('cumprimento e "agenda" sozinha não marcam nada: pergunta e espera', async () => {
  for (const fala of ['tudo ok', 'tudo beleza', 'tudo blz', 'oi, tudo ok', 'tudo valeu', 'agenda', 'agenda por favor']) for (const n of [1, 2]) {
    limpar(); const m = await avisoDeTarefas(...[tarefa('t1', 'Pagar o contador'), tarefa('t2', 'Regar as plantas')].slice(0, n));
    assert.match((await m.diz(fala)).text, /^Ainda não marquei nada/, `${fala} (${n})`); assert.deepEqual(escritas(), [], fala); assert.ok(m.aberta(), fala);
  }
  for (const fala of ['tudo', 'tudo, por favor', 'marca tudo', 'marca as duas', 'pode colocar todas', 'pode colocar', 'marca aí']) {
    limpar(); const m = await avisoDeTarefas(tarefa('t1', 'Pagar o contador'), tarefa('t2', 'Regar as plantas'));
    await m.diz(fala); assert.deepEqual(escritas(), ['POST', 'POST'], fala);
  }
});
await test('só entram as que vencem hoje', async () => {
  const m = await avisoDeTarefas(tarefa('t1', 'Pagar o contador'), tarefa('t2', 'Lavar o carro', '2027-01-04'), tarefa('t3', 'Regar as plantas', '2027-01-06'));
  assert.match(m.dms[0], /Pagar o contador/); assert.doesNotMatch(m.dms[0], /Lavar o carro|Regar as plantas/);
  await m.diz('sim'); assert.deepEqual(escritas(), ['POST']);
});

section('D. o estado e a privacidade');
await test('o cérebro reiniciou: a resposta ainda vale', async () => {
  const { m, ids: [dentista] } = await proposto();
  const pedidos = estado.pedidos;
  const m2 = await montar({ arquivo: m.arquivo });
  estado.pedidos = pedidos;
  assert.ok(m2.aberta()); await m2.diz('1');
  assert.deepEqual(escritas(), ['PATCH']); assert.deepEqual(horaDe(dentista), [ter(9, 0, 1), ter(10, 0, 1)]);
});
await test('nenhum título no estado em disco, na auditoria nem no histórico', async () => {
  const { m } = await proposto();
  const antes = m.disco();
  await m.diz('1');
  const arquivos = [process.env.YUI_AUDIT_FILE, process.env.YUI_FACHADA_LOG].filter((f) => fs.existsSync(f)).map((f) => fs.readFileSync(f, 'utf8'));
  const tudo = [antes, m.disco(), JSON.stringify(m.auditoria), JSON.stringify(m.historico), ...arquivos].join('\n');
  assert.ok(m.historico.length); assert.doesNotMatch(tudo, /Dentista|Reunião/);
  relogio.t = ter(16, 20); estado.eventos.clear();
  const t = await avisoDeTarefas(tarefa('t1', 'Pagar o contador'));
  assert.doesNotMatch([t.disco(), JSON.stringify(t.auditoria), JSON.stringify(t.historico)].join('\n'), /Pagar o contador/);
});
await test('outra pessoa, fora da DM ou fora da conversa não respondem à proposta', async () => {
  const { m, ids } = await proposto();
  for (const x of [{ userId: OUTRO }, { privado: false }]) {
    await m.diz('1', x);
    assert.deepEqual(escritas(), [], JSON.stringify(x)); assert.ok(m.aberta(), JSON.stringify(x));
  }
  await m.diz('1', { conversa: false }); assert.deepEqual(escritas(), []); assert.equal(m.aberta(), null); // um /yui na DM só derruba a proposta
  intactos(ids);
});
await test('com a proposta da semana aberta, o aviso sai sem pergunta e o "sim" continua sendo da semana', async () => {
  relogio.t = ter(9, 0, -1); // segunda de manhã
  const m = await montar({ extra: { YUI_GOOGLE_SEMANA: 'ativo', YUI_GOOGLE_SEMANA_SOZINHA: 'ativo' } });
  estado.tarefas = [tarefa('t1', 'Pagar o contador', '2027-01-08')];
  cruzar({ d: 0 }); semear('Ocupado', ter(9, 0, -1), ter(13, 0, -1)); // o choque é de terça; a tarefa cabe à tarde, ainda por vir na hora do "sim"
  assert.equal(await m.passada(), 'enviado'); assert.match(m.aberta().id, /^semana:/);
  relogio.t = ter(13, 0, -1);
  assert.equal(await m.passada(), 'enviado');
  assert.match(m.dms.at(-1), /se cruzam/); assert.doesNotMatch(m.dms.at(-1), /Responda/); assert.match(m.aberta().id, /^semana:/);
  estado.pedidos = [];
  await m.diz('sim'); assert.deepEqual(escritas(), ['POST']);
});
await test('um /yui na DM com outra pergunta derruba a proposta: a resposta é da pergunta nova', async () => {
  const { montarLembreteAdiado } = await imp('src/reminders/lembreteAdiado.js');
  const comLembrete = (m, at) => { // a proposta do lembrete muito adiado, aberta
    const l = m.lembretes.add({ text: 'pagar a luz', at: new Date(at) });
    for (let i = 0; i < 3; i += 1) m.lembretes.reschedule(l.id, new Date(at + i * 60_000));
    const p = montarLembreteAdiado({ id: `p:lembrete:${l.id}:1`, store: m.lembretes, agora: relogio.t });
    m.servico.reabrirSemana({ ...p.guardar, texto: p.texto }); assert.equal(m.aberta().id, `p:lembrete:${l.id}:1`);
    return l.id;
  };
  { // "sim" cancela o evento, não o lembrete
    const m = await montar(); const [dentista] = cruzar(); const id = comLembrete(m, ter(9, 0, 2));
    await m.diz('cancela o dentista de amanhã', { conversa: false }); estado.pedidos = []; // o /yui não traz `conversa`
    await m.diz('sim');
    assert.deepEqual(escritas(), ['DELETE']); assert.ok(estado.pedidos.some((x) => x.metodo === 'DELETE' && x.caminho.endsWith(dentista))); assert.ok(m.lembretes.get(id)); assert.equal(m.aberta(), null);
  }
  { // "cancela o lembrete regar" acha dois e pede o número: o "2" não é o "Cancelar" da proposta
    limpar(); const m = await montar();
    for (const text of ['regar a horta', 'regar as plantas']) m.lembretes.add({ text, at: new Date(ter(9, 0, 2)) });
    const id = comLembrete(m, ter(18));
    assert.match((await m.diz('cancela o lembrete regar', { conversa: false })).text, /número/);
    await m.diz('2'); assert.ok(m.lembretes.get(id));
  }
  for (const pedido of ['cancela o evento mercado', 'muda a cor do mercado', 'coloca na agenda ensaio amanhã']) { // com o choque e com as tarefas
    for (const abre of ['choque', 'tarefas']) {
      limpar(); const { m, ids } = abre === 'choque' ? await proposto() : { m: await avisoDeTarefas(tarefa('t1', 'Pagar o contador'), tarefa('t2', 'Regar as plantas')), ids: null };
      semear('Mercado', ter(15, 0, 2), ter(16, 0, 2)); semear('Mercado', ter(17, 0, 3), ter(18, 0, 3));
      await m.diz(pedido, { conversa: false }); assert.equal(m.aberta(), null, `${abre}: ${pedido}`);
      await m.diz('2');
      if (ids) intactos(ids);
      assert.ok(![...estado.eventos.values()].some((e) => /contador|plantas/.test(e.summary)), `${abre}: ${pedido}`);
    }
  }
});
await test('o que não é da DM (o app, um servidor) não derruba a proposta', async () => {
  for (const o of [{ conversa: false, canal: 'api' }, { conversa: false, guildId: '99999' }, { conversa: false, privado: false }]) {
    limpar(); const { m } = await proposto();
    await m.diz('cancela o evento mercado', o); assert.ok(m.aberta(), JSON.stringify(o));
  }
});
await test('desligar a chave no meio: a resposta não vale', async () => {
  const { m, ids } = await proposto();
  m.env.YUI_DM_ASSUNTO_AGIR = 'off';
  assert.equal((await m.diz('1')).handled, false); assert.deepEqual(escritas(), []); intactos(ids);
});
await test('"para de avisar da minha agenda" fecha a proposta', async () => {
  const { m, ids } = await proposto();
  m.servico.pausarPessoal();
  assert.equal(m.aberta(), null);
  assert.equal((await m.diz('1')).handled, false); assert.deepEqual(escritas(), []); intactos(ids);
});
await test('a DM que não saiu não deixa proposta esperando', async () => {
  const m = await montar(); const ids = cruzar();
  m.ctl.entrega = async () => { throw Object.assign(new Error('fora'), { code: 'DISCORD_OFFLINE' }); };
  assert.equal(await m.passada(), 'adiado');
  assert.equal(m.aberta(), null);
  assert.equal((await m.diz('1')).handled, false); assert.deepEqual(escritas(), []); intactos(ids);
});

//FIM

servidor.close();
Assunto.definirServicoDoAssunto(null);
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} testes do aviso com ação: ${failures.length ? `${failures.length} falha(s): ${failures.join('; ')}` : 'ok'}`);
process.exit(failures.length ? 1 : 0);
