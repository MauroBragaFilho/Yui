// Fazer sozinha o que o dono já liberou (YUI_DM_ASSUNTO_SOZINHA, padrão off): da permissão dita na conversa à mudança feita sem perguntar, contada na DM e desfeita com "desfaz".
// Assunto na DM, avisos pessoais, assistente do Google, lembretes e a rota da DM são os de verdade, contra um Google FALSO em loopback aberto por este teste.
// Nada de rede de verdade: o fetch recusa qualquer endereço fora do loopback.
// Execução: npm run test:fazersozinha   (node tests/test-fazer-sozinha.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CLIENT_ID, CLIENT_SECRET, REFRESH_TOKEN } from './helpers/googleFalso.js';

process.env.NODE_ENV = 'test';
const repoRoot = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-sozinha-'));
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
const F = await imp('src/core/avisos/fazerSozinha.js');
const Assunto = await imp('src/cerebro/dmAssunto.js');
const P = await imp('src/cerebro/avisosPessoais.js');
const L = await imp('src/reminders/lembreteAdiado.js');
const { criarFachada } = await imp('src/core/orquestracao/fachada.js');
const { criarRegistroPadrao } = await imp('src/core/runtime/registro.js');
const { createApprovalManager } = await imp('src/core/security/approvalManager.js');
const { requestContextDoCore } = await imp('src/core/orquestracao/adaptadores.js');
const { routeReminders, limparCorrecoesParaTestes, limparDiasParaTestes } = await imp('src/reminders/assistant.js');
const { createReminderStore } = await imp('src/reminders/store.js');

// ── O Google falso ──
const estado = { eventos: new Map(), tarefas: [], pedidos: [], seq: 0, falharLeitura: false, falharEscrita: false, depoisDeEscrever: null };
const servidor = http.createServer((req, res) => {
  let corpo = '';
  req.on('data', (c) => { corpo += c; });
  req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    const json = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(obj === null ? '' : JSON.stringify(obj)); };
    if (u.pathname === '/token') return json(200, { access_token: 'tok-falso', expires_in: 3600 });
    const b = corpo ? JSON.parse(corpo) : null;
    estado.pedidos.push({ metodo: req.method, caminho: u.pathname, corpo: b });
    if (req.method !== 'GET' && (estado.falharEscrita === true || (estado.falharEscrita && estado.falharEscrita === b?.summary))) return json(500, { error: 'backend' });
    if (req.method === 'GET' && estado.falharLeitura) return json(500, { error: 'backend' });
    const escrevi = (status, obj) => { const f = estado.depoisDeEscrever; estado.depoisDeEscrever = null; f?.(); return json(status, obj); };
    if (/^\/calendar\/v3\/calendars\/[^/]+\/events$/.test(u.pathname)) {
      if (req.method === 'POST') {
        const id = `ev${++estado.seq}`;
        const ev = { id, status: 'confirmed', summary: b.summary, start: b.start, end: b.end, htmlLink: `https://www.google.com/calendar/event?eid=${id}` };
        estado.eventos.set(id, ev); return escrevi(200, ev);
      }
      const de = Date.parse(u.searchParams.get('timeMin')); const ate = Date.parse(u.searchParams.get('timeMax'));
      const ini = (e) => Date.parse(e.start.dateTime); const fim = (e) => Date.parse(e.end.dateTime); // como o Google: timeMin compara com o FIM do evento
      return json(200, { items: [...estado.eventos.values()].filter((e) => fim(e) > de && ini(e) < ate).sort((x, y) => ini(x) - ini(y)) });
    }
    const um = /^\/calendar\/v3\/calendars\/[^/]+\/events\/([^/]+)$/.exec(u.pathname);
    if (um) {
      if (!estado.eventos.has(um[1])) return json(404, { error: 'not_found' });
      if (req.method === 'DELETE' && estado.falharApagar === um[1]) return json(500, { error: 'backend' });
      if (req.method === 'DELETE') { estado.eventos.delete(um[1]); return escrevi(204, null); }
      if (req.method === 'PATCH') { estado.eventos.set(um[1], { ...estado.eventos.get(um[1]), ...b }); return escrevi(200, estado.eventos.get(um[1])); }
      return json(200, estado.eventos.get(um[1]));
    }
    if (/^\/tasks\/v1\/lists\/[^/]+\/tasks$/.test(u.pathname)) return json(200, { items: estado.tarefas });
    return json(404, { error: 'not_found' });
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
const HORA = 3_600_000;
const relogio = { t: ter(9) };
const semear = (titulo, ini, fim, extra = {}) => { const id = `s${++estado.seq}`; estado.eventos.set(id, { id, status: 'confirmed', summary: titulo, start: { dateTime: iso(ini) }, end: { dateTime: iso(fim) }, ...extra }); return id; };
const horaDe = (id) => { const e = estado.eventos.get(id); return [Date.parse(e.start.dateTime), Date.parse(e.end.dateTime)]; };
const SERIE = { recurringEventId: 'serie1' };
/** "Dentista" (10h às 11h) e "Reunião" (10h30 às 12h, que se repete: só o dentista dá para mudar) se cruzam no dia `d`. */
const cruzar = ({ b = SERIE, d = 1 } = {}) => [semear('Dentista', ter(10, 0, d), ter(11, 0, d)), semear('Reunião', ter(10, 30, d), ter(12, 0, d), b)];
const tarefa = (titulo, dia = '2027-01-05') => estado.tarefas.push({ id: `t${++estado.seq}`, title: titulo, status: 'needsAction', due: `${dia}T00:00:00.000Z` });

const limpar = () => {
  Object.assign(estado, { pedidos: [], falharLeitura: false, falharEscrita: false, falharApagar: null, depoisDeEscrever: null, tarefas: [] }); estado.eventos.clear(); relogio.t = ter(9);
  limparCorrecoesParaTestes(); limparDiasParaTestes(); F.limparFazerSozinhaParaTestes(); Assunto.definirServicoDoAssunto(null);
};
let passed = 0;
const failures = [];
const test = async (name, fn) => {
  try { limpar(); await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (err) {
    failures.push(name); console.log(`  FALHA ${name}\n        ${String(err?.stack ?? err).split('\n').slice(0, 8).join('\n        ')}`);
  }
};
const section = (t) => console.log(`\n${t}`);

const LIGADO = { YUI_DM_ASSUNTO: 'ativo', YUI_DM_ASSUNTO_PESSOAL: 'ativo', YUI_DM_ASSUNTO_AGIR: 'ativo', YUI_DM_ASSUNTO_SOZINHA: 'ativo', YUI_GOOGLE_ALTERAR: 'ativo' };
const FORA = (code) => async () => { throw Object.assign(new Error('fora'), { code }); };
let n = 0;
/** O cérebro inteiro desta função, com o Google falso. `arquivo` e `lembretes` repetidos = ele reiniciou no meio. */
async function montar({ extra = {}, arquivo = path.join(tmp, `assunto${++n}.json`), lembretes = null, liberados = [] } = {}) {
  const token = path.join(tmp, `token${++n}.json`);
  arq.gravarArquivoDeToken(token, { client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: REFRESH_TOKEN, escopos: [E.ESCOPOS_DE_ESCRITA.agenda, E.ESCOPOS_DE_ESCRITA.tarefas] }, { restringir: () => {} });
  const env = { YUI_GOOGLE: 'true', YUI_GOOGLE_SEM_ROTA_PRIVADA: 'true', YUI_GOOGLE_TOKEN_ARQUIVO: token, YUI_FUSO: 'America/Cuiaba', YUI_GOOGLE_ESCRITA: 'ativo', YUI_SEM_CODIGO: 'ativo', ...LIGADO, ...extra };
  const autenticador = criarAutenticador({ env, hosts, fetchImpl, alertar: async () => true, log: { warn() {} }, restringir: () => {} });
  const aprovados = [];
  const aprovacoes = createApprovalManager({ auditFn: (e, _c, d) => { if (e === 'policy.approved') aprovados.push(d.approverOrigin); }, persistFile: null, env, now: () => relogio.t });
  const fachada = criarFachada({ env, registro: criarRegistroPadrao(), aprovacoes, execucaoLiberada: true, executar: esc.executorDoGoogle({ autenticador, env, fetchImpl, hosts }), gravar: async () => {} });
  const contexto = (userId) => requestContextDoCore({ userId, role: 'OWNER', memoryScope: 'none' }, { canal: 'discord', authLevel: 'discord-session' });
  const assistente = ass.criarAssistenteDeEscrita({ env, fachada, aprovacoes, autenticador, contexto, fetchImpl, hosts, agora: () => relogio.t });
  const store = lembretes ?? createReminderStore({ file: path.join(tmp, `lembretes${++n}.json`), now: () => relogio.t });
  const ctl = { fala: 0, entrega: async () => ({ sent: true }), conectado: true };
  const dms = []; const historico = []; const auditoria = []; const envios = [];
  const servico = Assunto.criarDmAssunto({
    env, agora: () => relogio.t, ownerId: OWNER, enviar: async (texto, o) => { envios.push(o); const r = await ctl.entrega(texto, o); dms.push(texto); return r; }, conectado: () => ctl.conectado, ia: async () => null,
    registrarNoHistorico: (t) => { historico.push(t); return true; }, atividade: () => ctl.fala, outraPergunta: () => false, arquivo, arquivoPresenca: path.join(tmp, `presenca${n}.json`), audit: (...a) => auditoria.push(a),
    pessoal: P.criarAvisosPessoais({
      env, lerLembretes: () => store.list(), lerGoogle: ({ agora, comTarefas }) => dadosParaAvisosPessoais({ env, agora, comTarefas, deps: { autenticador, fetchImpl: desviar } }),
      montarAcao: (aviso, { agora }) => (aviso.id.startsWith('p:lembrete:') ? L.montarLembreteAdiado({ id: aviso.id, store, agora, fuso: 'America/Cuiaba', env }) : assistente.montarAviso(aviso, { agora, dono: OWNER })),
      conferirFeito: async (feito) => (feito.tipo === 'lembrete' ? L.conferirLembrete({ itens: feito.itens, store }) : assistente.conferirFeito(feito)),
    }),
  });
  Assunto.definirServicoDoAssunto(servico);
  const passada = async () => (await servico.passada()).resultado;
  /** A mensagem comum do dono na DM, pelo caminho de verdade. */
  const diz = (text, x = {}) => { ctl.fala = relogio.t; return routeReminders({ text, userId: OWNER, privado: true, conversa: true, ...x }, { store, env, now: new Date(relogio.t), isOwner: (id) => id === OWNER, escritaGoogle: assistente }); };
  if (!fs.existsSync(arquivo)) { relogio.t -= 12 * HORA; await servico.passada(); relogio.t += 12 * HORA; } // a linha de base, antes do dia começar
  if (liberados.length) servico.sozinha.liberar(liberados);
  estado.pedidos = [];
  return { env, assistente, servico, passada, diz, ctl, dms, envios, historico, auditoria, aprovados, store, arquivo, disco: () => fs.readFileSync(arquivo, 'utf8'), aberta: () => servico.semanaAberta(), feito: () => JSON.parse(fs.readFileSync(arquivo, 'utf8')).feito ?? null };
}
const PERGUNTA = /Quer que eu passe a .+ sem perguntar\?/;
/** Um lembrete já adiado três vezes, que avisa às `h` de hoje. */
const adiado = (m, h = 18) => { const r = m.store.add({ text: 'ligar para o banco', at: iso(ter(h)) }); for (let i = 0; i < 3; i += 1) m.store.reschedule(r.id, iso(ter(h) + (i + 1) * 1000)); m.store.reschedule(r.id, iso(ter(h)), { contar: false }); return r.id; };

section('A. a chave');
await test('padrão off; só "ativo" liga, e só com as três chaves de que depende', () => {
  for (const v of [undefined, '', 'off', 'true', '1', 'sim']) assert.equal(F.fazSozinhaLigada({ ...LIGADO, YUI_DM_ASSUNTO_SOZINHA: v }), false, String(v));
  assert.equal(F.fazSozinhaLigada({ ...LIGADO, YUI_DM_ASSUNTO_SOZINHA: ' Ativo ' }), true);
  for (const k of ['YUI_DM_ASSUNTO', 'YUI_DM_ASSUNTO_PESSOAL', 'YUI_DM_ASSUNTO_AGIR']) assert.equal(F.fazSozinhaLigada({ ...LIGADO, [k]: 'off' }), false, k);
});
await test('desligada: pergunta como sempre, mesmo com a permissão guardada; "sim" não conta e as frases não são dela', async () => {
  const m = await montar({ extra: { YUI_DM_ASSUNTO_SOZINHA: 'off' } });
  m.servico.sozinha.liberar(['choque']); cruzar();
  assert.equal(await m.passada(), 'enviado');
  assert.match(m.dms[0], /Responda \*\*sim\*\*/); assert.deepEqual(escritas(), []);
  for (const fala of ['o que você pode fazer sozinha?', 'pode resolver sozinha os choques de horário', 'volta a perguntar antes', 'desfaz']) assert.equal((await m.diz(fala)).handled, false, fala);
});
await test('desligada e nunca usada: o estado em disco é o de sempre', async () => {
  const m = await montar({ extra: { YUI_DM_ASSUNTO_SOZINHA: 'off' } }); cruzar();
  await m.passada(); await m.diz('sim');
  const d = JSON.parse(m.disco());
  assert.equal('sozinha' in d, false); assert.equal('feito' in d, false); assert.deepEqual(escritas(), ['PATCH']);
});

section('B. as frases');
await test('liberar', () => {
  const casos = {
    choque: ['pode resolver sozinha os choques de horário', 'Yui, pode mudar os compromissos que se cruzam sem perguntar', 'a partir de agora você pode arrumar os conflitos de agenda sozinha', 'pode resolver os conflitos entre meus compromissos sozinha', 'pode resolver os choques sem eu mandar', 'quando dois compromissos se cruzarem, pode resolver sozinha', 'quero que você resolva os choques de horário sozinha', 'não precisa perguntar antes de mudar os choques de horário', 'pode resolver os choques sem me perguntar, por favor', 'te deixo resolver os choques de horário sozinha', 'quando tiver choque de horário pode resolver sozinha', 'os choques de horário você pode resolver sozinha', 'daqui pra frente resolve os choques sozinha', 'pode resolver esse tipo de choque sem perguntar'],
    tarefas: ['pode marcar sozinha as tarefas que vencem hoje', 'pode marcar horário para as tarefas do dia sem perguntar', 'você pode agendar minhas tarefas sozinha', 'as tarefas vc pode marcar sozinha', 'pode marcar as tarefas de hoje sozinha'],
    lembrete: ['pode passar sozinha os lembretes adiados', 'pode adiar sem perguntar o lembrete que eu já adiei várias vezes', 'não precisa me perguntar sobre os lembretes adiados', 'pode passar os lembretes que eu já adiei sem perguntar'],
  };
  for (const [tipo, falas] of Object.entries(casos)) for (const f of falas) assert.deepEqual(F.reconhecerPermissao(f), { liberar: [tipo] }, f);
  for (const f of ['pode fazer tudo sozinha', 'pode mexer na minha agenda sozinha', 'não precisa perguntar antes']) assert.deepEqual(F.reconhecerPermissao(f), { liberar: [] }, f);
});
await test('voltar a perguntar', () => {
  for (const f of ['volta a perguntar antes', 'para de fazer as coisas sozinha', 'não faz mais nada sozinha', 'não quero que você faça isso sozinha', 'pergunta antes', 'quero que você volte a me perguntar', 'você não pode fazer isso sozinha', 'vc não pode mais mexer na agenda sem perguntar', 'chega de mexer na agenda sozinha',
    'quero que você sempre me pergunte', 'prefiro que me pergunte antes', 'nunca faça nada sem me perguntar', 'pare de agir sozinha', 'não agenda nada sem me perguntar', 'cancela a permissão', 'tira todas as permissões que eu te dei',
    'de agora em diante pergunta antes', 'a partir de agora me pergunta antes', 'daqui pra frente pergunta antes', 'volta a pedir permissão', 'volta a pedir confirmação', 'volte a pedir minha confirmação', 'me consulta antes', 'melhor perguntar antes', 'não precisa mais fazer sozinha', 'para com isso de fazer sozinha',
    'não faz nada sem eu mandar', 'não faz mais nada sem minha permissão', 'para de remarcar sozinha', 'para de mudar meus compromissos sozinha', 'não muda mais meus compromissos sozinha', 'tira a permissão de mudar a agenda']) {
    assert.deepEqual(F.reconhecerPermissao(f)?.retirar, /agenda sozinha|(?:na|a) agenda|meus compromissos/.test(f) ? ['choque', 'tarefas'] : [], f);
  }
  for (const [f, tipos] of [['volta a perguntar antes de mudar a agenda', ['choque', 'tarefas']], ['para de resolver os choques de horário sozinha', ['choque']], ['não mexe nos lembretes sem perguntar', ['lembrete']], ['cancela a permissão de resolver os choques', ['choque']], ['tira a permissão dos lembretes', ['lembrete']], ['sobre os choques, me pergunta antes', ['choque']], ['nos lembretes volta a perguntar', ['lembrete']], ['para de arrumar os conflitos sozinha', ['choque']]]) assert.deepEqual(F.reconhecerPermissao(f).retirar, tipos, f);
});
await test('perguntar o que ela pode', () => {
  for (const f of ['o que você pode fazer sozinha?', 'o que você faz sozinha', 'o que eu já te liberei?', 'quais permissões você tem?', 'o que você fez sozinha?', 'você pode resolver os choques sozinha?', 'quais são suas permissões?', 'oq vc faz sozinha']) assert.deepEqual(F.reconhecerPermissao(f), { listar: true }, f);
});
await test('o que não é com isto', () => {
  for (const f of ['pode organizar minha semana sozinha', 'para de organizar minha semana sozinha', 'pode cancelar os lembretes sozinha', 'pode criar tarefas sozinha', 'não pode apagar os compromissos sozinha?', 'pode ir', 'pode', 'sim', 'tô sozinha em casa',
    'pode marcar dentista amanhã às 10h', 'minha mãe foi sozinha ao médico', 'a tarefa 2 pode ficar para amanhã', 'pode mandar mensagem sozinha no whatsapp', 'vou fazer as tarefas sozinho', 'lembra de perguntar antes de comprar', 'não consigo fazer isso sozinho', 'não vou sozinho', 'não faço isso sozinho', 'não sei fazer as tarefas sozinho', 'não quero fazer isso sozinho',
    'quero ficar sozinho', 'não deixa ela sozinha', 'você pode tocar música?', 'o que você pode fazer?', 'quero fazer sozinho', 'pode adiar o lembrete 7 para amanhã',
    // um caso só, ou um pedido de agora
    'pode adiar o lembrete 3 pra amanhã sem perguntar', 'pode marcar o lembrete sem confirmar', 'pode resolver esse choque sozinha', 'pode resolver os conflitos do merge sozinha', 'pode passar as tarefas pra amanhã sem perguntar', 'pode passar as tarefas sem perguntar', 'resolve os choques sozinha',
    'pode me lembrar de fazer tudo sozinho amanhã às 10h', 'pode marcar na agenda estudar sozinho tudo amanhã 15h', 'pode fazer isso sozinha', 'pode adiar o lembrete sem perguntar', 'pode marcar essas tarefas sozinha',
    'pode resolver os conflitos do ramo sozinha', 'pode resolver os conflitos de dependência sozinha', 'pode resolver os conflitos do package.json sozinha', 'pode resolver os conflitos sozinha', 'para de resolver os conflitos do ramo sozinha',
    'pode marcar as tarefas como concluídas sozinha', 'pode marcar as tarefas como feitas sem perguntar', 'pode marcar as tarefas atrasadas como concluídas sem me perguntar',
    // quem faz é ele
    'pode deixar que eu resolvo as tarefas sozinho', 'pode deixar que eu resolvo os choques sozinha', 'pode ir que eu marco as tarefas sozinha', 'pode deixar as tarefas comigo, faço sozinha',
    // perguntar outra coisa, ou a outra pessoa
    'volta a perguntar pra minha mãe', 'pergunta antes se ele quer', 'quero que você me pergunte sobre história do Brasil', 'quero que você me pergunte as capitais', 'cancela a permissão do João no Drive']) assert.equal(F.reconhecerPermissao(f), null, f);
});
await test('"desfaz": certo, solto ou de outra coisa', () => {
  for (const f of ['desfaz', 'Desfaz isso', 'não, desfaz', 'desfaz por favor', 'volta como estava', 'pode desfazer', 'volta isso para como estava', 'volta atrás', 'não era pra mexer, desfaz', 'não gostei, desfaz',
    'volta pra como estava', 'volta para como era', 'volta ao que era antes', 'volta pro jeito que estava', 'volta pro horário de antes', 'queria desfazer', 'preciso desfazer', 'ops, desfaz', 'desfaz pra mim', 'pode desfazer pra mim?', 'desfaz a alteração', 'desfaz a remarcação', 'cancela isso que você fez', 'é pra desfazer',
    'desfaz a mudança da agenda', 'desfaz o último compromisso', 'desfaz esse evento', 'volta o compromisso como estava', 'desfaz o que você mudou']) assert.equal(F.pedeParaDesfazer(f, 'choque'), 'solto', f);
  for (const f of ['desfaz o que você fez sozinha', 'desfaz a mudança que você fez sozinha na agenda']) assert.equal(F.pedeParaDesfazer(f, 'choque'), 'certo', f);
  for (const f of ['não desfaz', 'nao desfaz', 'não quero desfazer', 'não, não desfaz', 'nao desfaça isso', 'não precisa desfazer', 'não é pra desfazer', 'não volta atrás', 'não quero que desfaça']) assert.equal(F.pedeParaDesfazer(f, 'choque'), 'nao', f);
  for (const f of ['não, desfaz', 'Não. Desfaz isso', 'não! volta atrás']) assert.equal(F.pedeParaDesfazer(f, 'choque'), 'solto', f);
  for (const f of ['não era pra mudar', 'não, não era pra mudar', 'não era pra mexer nisso', 'deixa como era', 'não, deixa como estava']) assert.equal(F.pedeParaDesfazer(f, 'choque'), 'fraco', f);
  for (const f of ['desfaz o lembrete', 'desfaz o último lembrete']) assert.equal(F.pedeParaDesfazer(f, 'lembrete'), 'solto', f);
  for (const [f, tipo] of [['desfaz o lembrete', 'choque'], ['desfaz a mudança da agenda', 'lembrete'], ['desfaz o commit', 'choque'], ['desfaz a playlist', 'choque'], ['como desfaz um nó?', 'choque'], ['deixa a luz como estava', 'choque'], ['cancela o dentista', 'choque'], ['cancela', 'choque'], ['não desfaz o laço', 'choque'], ['volta', 'choque'], ['não', 'choque'], ['deixa como está', 'choque']]) assert.equal(F.pedeParaDesfazer(f, tipo), null, f);
});
await test('nenhuma frase demora: textos longos e repetidos', () => {
  for (const pedaco of ['pode ', 'nao ', 'sim ', 'para de fazer ', 'volta a perguntar ', 'o que voce ', 'sozinha sem perguntar ', 'desfaz ', 'deixa como ', 'quando ', 'sempre ', 'os choques ', 'sem eu me ter que ', 'nao era pra mexer ', 'a partir de agora ', 'volta atras ', 'sobre os choques ', 'conflitos de ', 'nao quero que voce ', 'que ', 'permissao ', 'e pra ', 'para com isso de ', 'minha confirmacao ']) {
    const t = performance.now();
    for (const tam of [20, 120, 2000]) { F.reconhecerPermissao(pedaco.repeat(tam)); F.pedeParaDesfazer(pedaco.repeat(tam), 'choque'); }
    assert.ok(performance.now() - t < 200, pedaco);
  }
});

section('C. o choque de horários');
await test('liberado: muda, conta tudo na DM e não pergunta nada', async () => {
  const m = await montar({ liberados: ['choque'] }); const [dentista, reuniao] = cruzar();
  assert.equal(await m.passada(), 'enviado');
  assert.deepEqual(escritas(), ['PATCH']);
  assert.deepEqual(horaDe(dentista), [ter(9, 0, 1), ter(10, 0, 1)]); assert.deepEqual(horaDe(reuniao), [ter(10, 30, 1), ter(12, 0, 1)]);
  assert.deepEqual(m.dms, [[
    'Olhei sua agenda e amanhã dois compromissos se cruzam: “Dentista”, das 10:00 às 11:00, e “Reunião”, que começa às 10:30.', 'Como você me liberou, já mudei este para um horário livre:',
    '**Dentista** — qua., 06/01, 10:00–11:00 → 09:00–10:00', 'Se não era para mudar, diga **desfaz**.'].join('\n')]);
  assert.equal(m.aberta(), null); assert.deepEqual(m.aprovados, ['PERMISSAO_DO_DONO']);
  assert.equal(m.feito().fase, 'contado');
});
await test('o nome do compromisso não vai para o disco, o histórico nem a auditoria', async () => {
  const m = await montar({ liberados: ['choque'] }); cruzar(); await m.passada();
  for (const t of [m.disco(), JSON.stringify(m.historico), JSON.stringify(m.auditoria)]) assert.doesNotMatch(t, /Dentista|Reuni/);
  assert.equal(m.historico.length, 1); assert.match(m.historico[0], /Fiz sozinha/);
});
await test('"desfaz" volta para o horário de antes, uma vez só', async () => {
  const m = await montar({ liberados: ['choque'] }); const [dentista] = cruzar(); await m.passada(); estado.pedidos = [];
  relogio.t += HORA;
  const r = await m.diz('desfaz');
  assert.match(r.text, /^Pronto, desfiz\./); assert.match(r.text, /volta a perguntar antes/);
  assert.deepEqual(escritas(), ['PATCH']); assert.deepEqual(horaDe(dentista), [ter(10, 0, 1), ter(11, 0, 1)]); assert.equal(m.feito(), null);
  assert.equal((await m.diz('desfaz')).handled, false);
  relogio.t += 4 * HORA; await m.passada(); assert.deepEqual(escritas(), ['PATCH'], 'o mesmo choque não é mexido de novo'); assert.equal(m.dms.length, 1);
});
await test('dois "desfaz" juntos desfazem uma vez', async () => {
  const m = await montar({ liberados: ['choque'] }); cruzar(); await m.passada(); estado.pedidos = [];
  const r = await Promise.all([m.diz('desfaz'), m.diz('desfaz')]);
  assert.deepEqual(escritas(), ['PATCH']); assert.equal(r.filter((x) => x.handled).length, 1);
});
await test('sem a permissão, com duas opções, para outro dia ou em cima da hora: pergunta', async () => {
  const pergunta = async (o, prepara) => { limpar(); const m = await montar(o); prepara(m); await m.passada(); assert.deepEqual(escritas(), []); assert.match(m.dms[0], /Responda/); assert.ok(m.aberta()); };
  await pergunta({ liberados: ['tarefas', 'lembrete'] }, () => cruzar());
  await pergunta({ liberados: ['choque'] }, () => cruzar({ b: {} }));
  await pergunta({ liberados: ['choque'] }, () => { cruzar(); semear('Viagem', ter(6, 0, 1), ter(10, 0, 1), SERIE); semear('Curso', ter(12, 0, 1), ter(21, 0, 1), SERIE); });
  await pergunta({ liberados: ['choque'] }, () => cruzar({ d: 0 })); // são 9h, e o dentista é às 10h
});
await test('o Google recusou: nada mudou, e vira a proposta de sempre', async () => {
  const m = await montar({ liberados: ['choque'] }); const [dentista] = cruzar(); estado.falharEscrita = true;
  assert.equal(await m.passada(), 'enviado');
  assert.match(m.dms[0], /Responda \*\*sim\*\*/); assert.ok(m.aberta()); assert.equal(m.feito(), null); assert.deepEqual(horaDe(dentista), [ter(10, 0, 1), ter(11, 0, 1)]);
  estado.falharEscrita = false; await m.diz('sim'); assert.deepEqual(horaDe(dentista), [ter(9, 0, 1), ter(10, 0, 1)]);
});
await test('mudou e o Google não deixou conferir: diz que não sabe, e "desfaz" ainda vale depois', async () => {
  const m = await montar({ liberados: ['choque'] }); const [dentista] = cruzar(); estado.depoisDeEscrever = () => { estado.falharLeitura = true; };
  await m.passada();
  assert.match(m.dms[0], /tentei mudar este para um horário livre, mas o Google não confirmou/); assert.doesNotMatch(m.dms[0], /já mudei/);
  assert.match((await m.diz('desfaz')).text, /Ainda não desfiz nada/);
  estado.falharLeitura = false;
  assert.match((await m.diz('desfaz')).text, /^Pronto, desfiz/); assert.deepEqual(horaDe(dentista), [ter(10, 0, 1), ter(11, 0, 1)]);
});
await test('sem o bot conectado ela não faz; quando ele volta, faz e conta', async () => {
  const m = await montar({ liberados: ['choque'] }); cruzar(); m.ctl.conectado = false;
  assert.equal(await m.passada(), 'adiado'); assert.deepEqual(escritas(), []); assert.equal(m.feito(), null);
  m.ctl.conectado = true; relogio.t += 10 * 60_000;
  assert.equal(await m.passada(), 'enviado'); assert.deepEqual(escritas(), ['PATCH']);
});
await test('a DM não saiu: tenta de novo até contar, sem fazer outra vez, mesmo com os avisos pausados', async () => {
  const m = await montar({ liberados: ['choque'] }); cruzar(); m.ctl.entrega = FORA('DISCORD_OFFLINE');
  assert.equal(await m.passada(), 'adiado'); assert.deepEqual(escritas(), ['PATCH']); assert.equal(m.feito().fase, 'contar');
  m.servico.pausar(); m.servico.pausarPessoal(); m.ctl.entrega = async () => ({ sent: true }); relogio.t += 10 * 60_000;
  assert.equal(await m.passada(), 'enviado');
  assert.match(m.dms[0], /já mudei este/); assert.deepEqual(escritas(), ['PATCH']); assert.equal(m.feito().fase, 'contado');
  assert.ok(m.envios.every((o) => o.quietoMs === 0), 'não pergunta nada: não espera ele parar de falar');
  relogio.t += 10 * 60_000; assert.equal(await m.passada(), 'pausado');
});
await test('o cérebro reiniciou antes de contar: conta sem os nomes, e "desfaz" funciona', async () => {
  const m = await montar({ liberados: ['choque'] }); const [dentista] = cruzar(); m.ctl.entrega = FORA('DISCORD_OFFLINE'); await m.passada();
  const m2 = await montar({ arquivo: m.arquivo }); relogio.t += 10 * 60_000;
  assert.equal(await m2.passada(), 'enviado');
  assert.equal(m2.dms[0], 'Mudei na sua agenda do Google um compromisso que se cruzava com outro: era qua., 06/01, às 10:00, e passou para qua., 06/01, às 09:00. Fiz sozinha, como você me liberou. Se não era para mexer, diga **desfaz**.');
  await m2.diz('desfaz'); assert.deepEqual(horaDe(dentista), [ter(10, 0, 1), ter(11, 0, 1)]);
});
for (const [nome, mudou] of [['tinha mudado: conta', true], ['não tinha mudado: não conta nada, e faz', false]]) {
  await test(`o cérebro caiu no meio da mudança e ${nome}`, async () => {
    const m = await montar({ liberados: ['choque'] }); const [dentista] = cruzar(); await m.passada();
    const d = JSON.parse(m.disco()); d.feito.fase = 'fazendo'; d.hoje = 0; d.pessoalHoje = 0; d.ultimoEm = 0; fs.writeFileSync(m.arquivo, JSON.stringify(d)); // como estava no instante da queda
    if (!mudou) Object.assign(estado.eventos.get(dentista), { start: { dateTime: iso(ter(10, 0, 1)) }, end: { dateTime: iso(ter(11, 0, 1)) } });
    const m2 = await montar({ arquivo: m.arquivo }); estado.falharLeitura = true;
    assert.equal(await m2.passada(), 'nada'); assert.deepEqual(m2.dms, []); assert.equal(m2.feito().fase, 'fazendo');
    estado.falharLeitura = false; estado.pedidos = [];
    if (mudou) { assert.equal(await m2.passada(), 'enviado'); assert.match(m2.dms[0], /Fiz sozinha, como você me liberou/); assert.deepEqual(escritas(), []); return; }
    assert.equal(await m2.passada(), 'nao-fez'); assert.deepEqual(m2.dms, []);
    relogio.t += 40 * 60_000; assert.equal(await m2.passada(), 'enviado'); assert.match(m2.dms[0], /já mudei este/); assert.deepEqual(escritas(), ['PATCH']); // a leitura que falhou só é refeita em meia hora
  });
}
/** Reinicia o cérebro como se ele tivesse caído no meio da mudança. */
async function caiuNoMeio(m, extra = {}) {
  const d = JSON.parse(m.disco()); d.feito.fase = 'fazendo'; d.hoje = 0; d.pessoalHoje = 0; d.ultimoEm = 0; fs.writeFileSync(m.arquivo, JSON.stringify(d));
  return montar({ arquivo: m.arquivo, lembretes: m.store, extra });
}
await test('sem conseguir conferir, os outros avisos seguem, nada mais é feito sozinha, e no dia seguinte ela conta que não sabe', async () => {
  const m = await montar({ liberados: ['choque', 'lembrete'] }); cruzar(); await m.passada(); const m2 = await caiuNoMeio(m); const id = adiado(m2); estado.falharLeitura = true;
  assert.equal(await m2.passada(), 'enviado'); assert.match(m2.dms[0], /lembrete[\s\S]*Responda \*\*1\*\*/); assert.equal(Date.parse(m2.store.get(id).at), ter(18)); assert.equal(m2.feito().fase, 'fazendo');
  relogio.t += 25 * HORA; assert.equal(await m2.passada(), 'enviado');
  assert.equal(m2.dms[1], 'Tentei mudar um compromisso que se cruzava com outro, de qua., 06/01, às 10:00 para qua., 06/01, às 09:00, mas não consegui confirmar se ficou. Confira na sua agenda do Google. Foi sem perguntar, como você me liberou.');
});
await test('dois dias sem o bot: quando ele volta ela conta, sem prometer o "desfaz" que já venceu', async () => {
  const m = await montar({ liberados: ['lembrete'] }); adiado(m); m.ctl.entrega = FORA('DISCORD_OFFLINE'); await m.passada();
  for (let i = 0; i < 6; i += 1) { relogio.t += 4 * HORA; await m.passada(); }
  m.ctl.entrega = async () => ({ sent: true }); relogio.t = ter(12, 0, 2); assert.equal(await m.passada(), 'enviado');
  assert.match(m.dms[0], /^Passei o lembrete \d+.+Fiz sozinha, como você me liberou\.$/); assert.doesNotMatch(m.dms[0], /desfaz/);
});
await test('a chave desligada antes de contar: conta mesmo assim, sem oferecer o "desfaz"', async () => {
  const m = await montar({ liberados: ['choque'] }); cruzar(); m.ctl.entrega = FORA('DISCORD_OFFLINE'); await m.passada();
  const m2 = await montar({ arquivo: m.arquivo, extra: { YUI_DM_ASSUNTO_SOZINHA: 'off' } }); assert.equal(await m2.passada(), 'enviado'); assert.match(m2.dms[0], /^Mudei na sua agenda/); assert.doesNotMatch(m2.dms[0], /desfaz/);
});
await test('a resposta do bot não veio e o cérebro reiniciou: o mesmo aviso não gasta duas vagas do dia', async () => {
  const m = await montar({ liberados: ['choque'] }); cruzar(); m.ctl.entrega = FORA('TIMEOUT'); assert.equal(await m.passada(), 'a-confirmar');
  const m2 = await montar({ arquivo: m.arquivo }); assert.equal(await m2.passada(), 'envio-descartado'); assert.equal(await m2.passada(), 'enviado');
  const d = JSON.parse(m2.disco()); assert.deepEqual([d.hoje, d.pessoalHoje], [1, 1]);
});
await test('ele falou ou pausou os avisos enquanto ela lia o Google: nada muda', async () => {
  for (const noMeio of [(m) => { m.ctl.fala = relogio.t; }, (m) => m.servico.pausarPessoal(), (m) => m.servico.pausar()]) {
    limpar(); const m = await montar({ liberados: ['choque'] }); const ids = cruzar(); const p = m.servico.passada(); noMeio(m);
    assert.match((await p).resultado, /^(?:dono-ativo|pausado)$/); assert.deepEqual(escritas(), []); assert.deepEqual(m.dms, []); assert.deepEqual(horaDe(ids[0]), [ter(10, 0, 1), ter(11, 0, 1)]);
  }
});
await test('com a pergunta "qual deles?" esperando o número, ela não mexe em nada, e o número ainda vale', async () => {
  const m = await montar({ liberados: ['choque'] }); cruzar(); semear('Academia', ter(18), ter(19)); semear('Academia', ter(18, 0, 2), ter(19, 0, 2));
  assert.match((await m.diz('cancela o evento academia')).text, /Responda/); m.ctl.fala = 0; estado.pedidos = [];
  await m.passada(); assert.deepEqual(escritas(), []); assert.equal((await m.diz('1')).handled, true);
});
await test('ele mexeu no compromisso depois: "desfaz" não toca nele', async () => {
  for (const troca of [{ summary: 'Dentista (novo)' }, { start: { dateTime: iso(ter(15, 0, 1)) }, end: { dateTime: iso(ter(16, 0, 1)) } }, { status: 'cancelled' }]) {
    limpar(); const m = await montar({ liberados: ['choque'] }); const [dentista] = cruzar(); await m.passada(); estado.pedidos = [];
    Object.assign(estado.eventos.get(dentista), troca);
    assert.match((await m.diz('desfaz')).text, /já não está como eu deixei/); assert.deepEqual(escritas(), []); assert.equal((await m.diz('desfaz')).handled, false);
  }
});
await test('o horário de antes já passou, ou passou um dia: não volta atrás', async () => {
  const m = await montar({ liberados: ['choque'] }); semear('Dentista', ter(14), ter(15)); semear('Reunião', ter(14, 30), ter(16), SERIE); await m.passada(); estado.pedidos = [];
  assert.match(m.dms[0], /já mudei este/);
  relogio.t = ter(14, 10); assert.match((await m.diz('desfaz')).text, /O horário de antes já passou/); assert.deepEqual(escritas(), []);
  limpar(); const m2 = await montar({ liberados: ['choque'] }); cruzar(); await m2.passada(); estado.pedidos = [];
  relogio.t += 24 * HORA + 1; assert.equal((await m2.diz('desfaz')).handled, false); assert.deepEqual(escritas(), []);
});

await test('enquanto ele não sabe o que ela fez, um "desfaz" solto não desfaz: ela conta e pergunta', async () => {
  const m = await montar({ liberados: ['choque'] }); const [dentista] = cruzar(); m.ctl.entrega = FORA('DISCORD_OFFLINE'); await m.passada(); estado.pedidos = [];
  assert.match((await m.diz('desfaz')).text, /^A última coisa que eu fiz sozinha foi esta: .+É para desfazer isso\?/); assert.deepEqual(escritas(), []);
  assert.match((await m.diz('sim')).text, /^Pronto, desfiz/); assert.deepEqual(horaDe(dentista), [ter(10, 0, 1), ter(11, 0, 1)]);
  m.ctl.entrega = async () => ({ sent: true }); m.ctl.fala = 0; relogio.t += HORA; await m.passada(); assert.deepEqual(m.dms, [], 'já desfeito: não há o que contar');
});

section('D. as tarefas de hoje');
await test('liberado: marca todas, conta e "desfaz" tira da agenda só o que ela marcou', async () => {
  const m = await montar({ liberados: ['tarefas'] }); relogio.t = ter(15, 5); tarefa('Pagar o boleto'); tarefa('Enviar o relatório'); const outro = semear('Academia', ter(20), ter(21));
  assert.equal(await m.passada(), 'enviado');
  assert.deepEqual(escritas(), ['POST', 'POST']);
  assert.match(m.dms[0], /^Estas tarefas vencem hoje e continuavam abertas no Google Tarefas\.\nComo você me liberou, já marquei estes horários na sua agenda do Google:\n- .*Pagar o boleto.*\n- .*Enviar o relatório.*\nSe não era para marcar, diga \*\*desfaz\*\*\.$/);
  assert.doesNotMatch(m.disco(), /boleto|relat/); assert.equal(m.aberta(), null);
  estado.pedidos = [];
  assert.match((await m.diz('desfaz')).text, /^Pronto, desfiz/);
  assert.deepEqual(escritas(), ['DELETE', 'DELETE']); assert.deepEqual([...estado.eventos.keys()], [outro]);
});
await test('uma delas falhou: diz qual, e "desfaz" mexe só na que foi marcada', async () => {
  const m = await montar({ liberados: ['tarefas'] }); relogio.t = ter(15, 5); tarefa('Pagar o boleto'); tarefa('Enviar o relatório'); estado.falharEscrita = 'Enviar o relatório';
  await m.passada();
  assert.match(m.dms[0], /já marquei este horário na sua agenda do Google:\n- .*Pagar o boleto.*\nNão consegui marcar:\n- .*Enviar o relatório/); assert.equal(m.feito().itens.length, 1);
  estado.falharEscrita = false; await m.diz('desfaz'); assert.equal(estado.eventos.size, 0);
});
await test('ele mudou uma das que ela marcou: "desfaz" tira a outra e diz que não mexeu nesta', async () => {
  const m = await montar({ liberados: ['tarefas'] }); relogio.t = ter(15, 5); tarefa('Pagar o boleto'); tarefa('Enviar o relatório'); await m.passada();
  const uma = [...estado.eventos.values()].find((e) => /relat/.test(e.summary)); Object.assign(uma, { start: { dateTime: iso(ter(19, 0, 1)) }, end: { dateTime: iso(ter(19, 30, 1)) } });
  assert.match((await m.diz('desfaz')).text, /^Pronto, desfiz o que dava\.\n[\s\S]*boleto[\s\S]*\nUm horário que eu marquei já não estava como eu deixei, então não mexi nele\.\n/); assert.deepEqual([...estado.eventos.keys()], [uma.id]);
});
await test('o Google falhou em uma ao desfazer: diz que foi só uma parte, e o segundo "desfaz" termina sem inventar', async () => {
  const m = await montar({ liberados: ['tarefas'] }); relogio.t = ter(15, 5); tarefa('Pagar o boleto'); tarefa('Enviar o relatório'); await m.passada();
  estado.falharApagar = [...estado.eventos.keys()][1];
  assert.match((await m.diz('desfaz')).text, /^Desfiz só uma parte\.\n/); assert.equal(estado.eventos.size, 1); assert.equal(m.feito().itens.length, 1);
  estado.falharApagar = null; const r = await m.diz('desfaz'); assert.match(r.text, /^Pronto, desfiz\.\n/); assert.doesNotMatch(r.text, /já não estava/); assert.equal(estado.eventos.size, 0);
});
await test('um título muito comprido também é achado para desfazer', async () => {
  const m = await montar({ liberados: ['tarefas'] }); relogio.t = ter(15, 5); tarefa(`Revisar   ${'o texto '.repeat(60)}`);
  await m.passada(); assert.equal(estado.eventos.size, 1); await m.diz('desfaz'); assert.equal(estado.eventos.size, 0);
});

section('E. o lembrete muito adiado');
await test('liberado: passa para o próximo dia útil, conta, e "desfaz" volta', async () => {
  const m = await montar({ liberados: ['lembrete'] }); const id = adiado(m);
  assert.equal(await m.passada(), 'enviado');
  assert.equal(Date.parse(m.store.get(id).at), ter(9, 0, 1)); assert.equal(m.store.get(id).adiamentos, 3);
  assert.match(m.dms[0], /^Você já adiou o lembrete \d+ \(ligar para o banco\) 3 vezes, e ele ia avisar .*\nComo você me liberou, já passei para .*\nSe não era para mudar, diga \*\*desfaz\*\*\.$/); assert.doesNotMatch(m.disco(), /banco/);
  relogio.t += HORA;
  assert.match((await m.diz('desfaz')).text, /^Pronto, desfiz\. O lembrete/); assert.equal(Date.parse(m.store.get(id).at), ter(18));
});
await test('"desfaz" depois da hora antiga, ou com o lembrete mudado, não mexe', async () => {
  const m = await montar({ liberados: ['lembrete'] }); const id = adiado(m); await m.passada(); relogio.t = ter(18, 30);
  assert.match((await m.diz('desfaz')).text, /O horário de antes já passou/); assert.equal(Date.parse(m.store.get(id).at), ter(9, 0, 1));
  limpar(); const m2 = await montar({ liberados: ['lembrete'] }); const id2 = adiado(m2); await m2.passada(); m2.store.reschedule(id2, iso(ter(20, 0, 2)));
  assert.match((await m2.diz('desfaz')).text, /já não está como eu deixei/); assert.equal(Date.parse(m2.store.get(id2).at), ter(20, 0, 2));
});
await test('só dá para cancelar, ou falta pouco para avisar: pergunta', async () => {
  const m = await montar({ liberados: ['lembrete'] }); const r = m.store.add({ text: 'ligar', at: iso(ter(9, 0, 3)) }); for (let i = 1; i < 4; i += 1) m.store.reschedule(r.id, iso(ter(9, i, 3)));
  await m.passada(); assert.match(m.dms[0], /Responda \*\*sim\*\* para eu cancelar/); assert.ok(m.store.get(r.id));
  limpar(); const m2 = await montar({ liberados: ['lembrete'] }); const id = adiado(m2, 10); await m2.passada(); assert.match(m2.dms[0], /Responda \*\*1\*\*/); assert.equal(Date.parse(m2.store.get(id).at), ter(10));
});

section('F. os "sim" seguidos e a pergunta da permissão');
/** Um choque novo por dia, respondido com `fala`. */
async function choqueDoDia(m, d, fala, o = {}) { relogio.t = ter(9, 0, d); cruzar({ d: d + 1, ...o }); await m.passada(); relogio.t += 5 * 60_000; return m.diz(fala); }
await test('no terceiro "sim" seguido ela pergunta; "pode" libera, e da vez seguinte já faz', async () => {
  const m = await montar();
  assert.doesNotMatch((await choqueDoDia(m, 0, 'sim')).text, PERGUNTA); assert.doesNotMatch((await choqueDoDia(m, 1, 'sim')).text, PERGUNTA);
  const r = await choqueDoDia(m, 2, 'sim');
  assert.match(r.text, /^Feito: remarquei "Dentista"/); assert.match(r.text, PERGUNTA);
  assert.equal(m.servico.sozinha.pode('choque'), false);
  assert.match((await m.diz('pode')).text, /^Combinado: quando dois compromissos se cruzarem/); assert.equal(m.servico.sozinha.pode('choque'), true);
  relogio.t = ter(9, 0, 3); cruzar({ d: 4 }); estado.pedidos = []; await m.passada();
  assert.deepEqual(escritas(), ['PATCH']); assert.match(m.dms.at(-1), /já mudei este/);
});
await test('um "não" no meio recomeça a conta; com duas opções não conta', async () => {
  const m = await montar();
  await choqueDoDia(m, 0, 'sim'); await choqueDoDia(m, 1, 'sim'); await choqueDoDia(m, 2, 'não');
  assert.doesNotMatch((await choqueDoDia(m, 3, 'sim')).text, PERGUNTA); assert.doesNotMatch((await choqueDoDia(m, 4, '1', { b: {} })).text, PERGUNTA);
  assert.doesNotMatch((await choqueDoDia(m, 5, 'sim')).text, PERGUNTA); assert.match((await choqueDoDia(m, 6, 'sim')).text, PERGUNTA);
});
const ateAPergunta = async () => { const m = await montar(); m.servico.sozinha.contar('choque', true); m.servico.sozinha.contar('choque', true); assert.match((await choqueDoDia(m, 0, 'sim')).text, PERGUNTA); return m; };
await test('"não" fica lembrado: só volta a perguntar depois de bem mais "sim"', async () => {
  const m = await ateAPergunta();
  assert.equal((await m.diz('não')).text, 'Tudo bem, continuo perguntando antes.'); assert.equal(m.aberta(), null);
  for (let i = 1; i < F.SIM_DEPOIS_DO_NAO; i += 1) assert.equal(m.servico.sozinha.contar('choque', true), false, String(i));
  assert.equal(m.servico.sozinha.contar('choque', true), true);
});
await test('"ok" e "beleza" não liberam: ela pergunta de novo; outro assunto fecha a pergunta', async () => {
  const m = await ateAPergunta();
  for (const fala of ['ok', 'beleza', '👍', 'sim?']) { assert.match((await m.diz(fala)).text, /É para eu passar a .+\? Responda \*\*sim\*\* ou \*\*não\*\*/, fala); assert.equal(m.servico.sozinha.pode('choque'), false, fala); }
  assert.equal((await m.diz('que horas são?')).handled, false); assert.equal(m.aberta(), null);
  assert.equal((await m.diz('sim')).handled, false); assert.equal(m.servico.sozinha.pode('choque'), false);
});
await test('a pergunta vale meia hora, e um /yui no meio a fecha', async () => {
  const m = await ateAPergunta(); relogio.t += F.PERMISSAO_VALE_MS + 1; await m.diz('sim'); assert.equal(m.servico.sozinha.pode('choque'), false);
  limpar(); const m2 = await ateAPergunta(); await m2.diz('que dia é hoje?', { conversa: false }); await m2.diz('sim'); assert.equal(m2.servico.sozinha.pode('choque'), false);
});
await test('tarefas: todas conta, só uma recomeça; lembrete: "1" conta, outro dia recomeça', async () => {
  const conta = (m, tipo) => JSON.parse(m.disco()).sozinha?.[tipo]?.sim ?? 0;
  const m = await montar(); relogio.t = ter(15, 5); tarefa('A conta'); tarefa('O relatório'); await m.passada(); await m.diz('sim'); assert.equal(conta(m, 'tarefas'), 1);
  limpar(); const m2 = await montar(); m2.servico.sozinha.contar('tarefas', true); relogio.t = ter(15, 5); tarefa('A conta'); tarefa('O relatório'); await m2.passada(); await m2.diz('só a 1'); assert.equal(conta(m2, 'tarefas'), 0);
  limpar(); const m3 = await montar(); adiado(m3); await m3.passada(); await m3.diz('1'); assert.equal(conta(m3, 'lembrete'), 1);
  limpar(); const m4 = await montar(); m4.servico.sozinha.contar('lembrete', true); adiado(m4); await m4.passada(); await m4.diz('sexta às 10h'); assert.equal(conta(m4, 'lembrete'), 0);
});

section('G. a conversa');
await test('liberar, listar e voltar a perguntar; a permissão sobrevive a um reinício', async () => {
  const m = await montar();
  assert.match((await m.diz('o que você pode fazer sozinha?')).text, /^Hoje eu sempre pergunto antes/);
  assert.match((await m.diz('pode resolver sozinha os choques de horário')).text, /^Combinado: quando dois compromissos/);
  const m2 = await montar({ arquivo: m.arquivo });
  const lista = (await m2.diz('o que você pode fazer sozinha?')).text;
  assert.match(lista, /^Sem perguntar antes, hoje eu posso mudar o compromisso que se cruza com outro\./); assert.match(lista, /“pode marcar sozinha as tarefas que vencem hoje”/); assert.doesNotMatch(lista, /“pode resolver sozinha os choques/);
  assert.match((await m2.diz('pode resolver sozinha os choques de horário')).text, /já está liberado/);
  assert.match((await m2.diz('volta a perguntar antes')).text, /^Combinado, volto a perguntar antes de mudar o compromisso/); assert.equal(m2.servico.sozinha.pode('choque'), false);
  assert.match((await m2.diz('volta a perguntar antes')).text, /^Já é assim/);
});
await test('as frases que ela ensina funcionam, e uma coisa de cada vez', async () => {
  const m = await montar();
  const r = (await m.diz('pode fazer tudo sozinha')).text; assert.match(r, /uma coisa de cada vez/);
  const frases = [...r.matchAll(/^- “(.+)”$/gm)].map((x) => x[1]); assert.equal(frases.length, 3);
  for (const f of frases) assert.match((await m.diz(f)).text, /^Combinado/, f);
  assert.deepEqual(F.TIPOS.map((t) => m.servico.sozinha.pode(t)), [true, true, true]);
  assert.match((await m.diz('pode resolver os choques e marcar as tarefas sozinha')).text, /uma coisa de cada vez/);
});
await test('com os avisos pausados, ela diz que a permissão ainda não faz nada', async () => {
  const m = await montar(); m.servico.pausarPessoal();
  assert.match((await m.diz('pode passar sozinha os lembretes adiados')).text, /estão pausados/);
});
await test('"desfaz" depois de outra conversa: diz o que seria e espera a confirmação', async () => {
  for (const [fala, desfez] of [['desfaz', true], ['sim', true], ['não', false], ['que horas são?', false], ['é', true], ['é isso', true], ['isso mesmo', true], ['essa mesma', true], ['é pra desfazer', true], ['não desfaz', false], ['não, deixa', false]]) {
    limpar(); const m = await montar({ liberados: ['choque'] }); cruzar(); await m.passada(); estado.pedidos = [];
    await m.diz('bom dia'); const r = await m.diz('desfaz');
    assert.match(r.text, /^A última coisa que eu fiz sozinha foi esta: Mudei .+É para desfazer isso\?/); assert.deepEqual(escritas(), []);
    await m.diz(fala); assert.deepEqual(escritas(), desfez ? ['PATCH'] : [], fala);
  }
});
await test('"desfaz o que você fez sozinha" vai direto, mesmo depois de outra conversa', async () => {
  const m = await montar({ liberados: ['choque'] }); cruzar(); await m.passada(); estado.pedidos = [];
  await m.diz('bom dia'); assert.match((await m.diz('desfaz o que você fez sozinha')).text, /^Pronto, desfiz/); assert.deepEqual(escritas(), ['PATCH']);
});
await test('"desfaz o último lembrete", depois de criar outro: pergunta antes, e não mexe no antigo', async () => {
  const m = await montar({ liberados: ['lembrete'] }); const id = adiado(m); await m.passada();
  assert.match((await m.diz('me lembra amanhã às 10h de regar as plantas')).text, /regar/);
  assert.match((await m.diz('desfaz o último lembrete')).text, /É para desfazer isso\?/); assert.equal(Date.parse(m.store.get(id).at), ter(9, 0, 1));
});
await test('uma proposta nova depois do aviso: "deixa como estava" é o "não" a ela, e "desfaz" pergunta', async () => {
  const novo = async () => { limpar(); const m = await montar({ liberados: ['lembrete'] }); const id = adiado(m); await m.passada(); relogio.t += 4 * HORA; cruzar(); assert.equal(await m.passada(), 'enviado'); assert.match(m.dms[1], /Responda \*\*sim\*\*/); return { m, id }; };
  for (const fala of ['não, deixa como estava', 'deixa como estava']) {
    const { m, id } = await novo();
    assert.equal((await m.diz(fala)).text, 'Tudo bem, deixei a agenda como está.', fala); assert.equal(m.aberta(), null); assert.equal(Date.parse(m.store.get(id).at), ter(9, 0, 1)); assert.deepEqual(escritas(), []);
  }
  const { m, id } = await novo(); assert.match((await m.diz('desfaz')).text, /É para desfazer isso\?/); assert.equal(Date.parse(m.store.get(id).at), ter(9, 0, 1));
});
await test('"não era pra mudar" logo depois do aviso desfaz; depois de outra conversa, segue como conversa', async () => {
  const m = await montar({ liberados: ['choque'] }); const [dentista] = cruzar(); await m.passada(); estado.pedidos = [];
  assert.match((await m.diz('não era pra mudar')).text, /^Pronto, desfiz/); assert.deepEqual(horaDe(dentista), [ter(10, 0, 1), ter(11, 0, 1)]);
  limpar(); const m2 = await montar({ liberados: ['choque'] }); cruzar(); await m2.passada(); estado.pedidos = [];
  await m2.diz('bom dia'); assert.equal((await m2.diz('não era pra mudar')).handled, false); assert.deepEqual(escritas(), []);
});
await test('à pergunta da permissão, repetir o verbo dela também vale, e "continua perguntando" é não', async () => {
  for (const [fala, sim] of [['pode mudar', true], ['muda sozinha', true], ['sim, sem perguntar', true], ['pode resolver', true], ['pode sim', true], ['não, continua perguntando', false], ['melhor perguntar antes', false], ['prefiro que me pergunte', false], ['não', false],
    ['pode passar', true], ['positivo', true], ['autorizo', true], ['tá liberado', true], ['a partir de agora pode', true], ['pode fazer direto', true]]) {
    limpar(); const m = await ateAPergunta(); const r = await m.diz(fala);
    assert.equal(r.handled, true, fala); assert.equal(m.servico.sozinha.pode('choque'), sim, fala); assert.equal(m.aberta(), null, fala);
  }
});
await test('"não desfaz" deixa como está, e "não faz mais isso" logo depois do aviso retira só aquilo', async () => {
  const m = await montar({ liberados: ['choque', 'lembrete'] }); cruzar(); await m.passada(); estado.pedidos = [];
  for (const fala of ['não desfaz', 'não quero desfazer', 'nao desfaça isso']) assert.match((await m.diz(fala)).text, /^Tudo bem, deixei como está\./, fala);
  assert.deepEqual(escritas(), []); assert.match((await m.diz('não faz mais isso')).text, /^Combinado, volto a perguntar antes de mudar o compromisso .+ diga “desfaz”\.$/);
  assert.deepEqual(F.TIPOS.map((t) => m.servico.sozinha.pode(t)), [false, false, true]); assert.match((await m.diz('desfaz')).text, /^Pronto, desfiz/);
  await m.diz('bom dia'); assert.equal((await m.diz('não faz mais isso')).handled, false);
});
await test('sem nada liberado, "não faz nada sozinha" e "quero que sempre me pergunte" seguem como conversa', async () => {
  const m = await montar();
  for (const fala of ['não faz nada sozinha', 'quero que você sempre me pergunte']) assert.equal((await m.diz(fala)).handled, false, fala);
});
await test('no app, a lista diz onde o "desfaz" funciona, e o que ele pede no app também conta como outra conversa', async () => {
  const m = await montar({ liberados: ['choque'] }); cruzar(); await m.passada(); estado.pedidos = [];
  assert.match((await m.diz('o que você pode fazer sozinha?', { canal: 'api', conversa: false })).text, /diga “desfaz” na nossa DM do Discord\.$/);
  assert.match((await m.diz('desfaz')).text, /É para desfazer isso\?/); assert.deepEqual(escritas(), []);
});
await test('outra pessoa e servidor não mexem; no app dá para liberar, mas não para desfazer', async () => {
  const m = await montar({ liberados: ['choque'] }); cruzar(); await m.passada(); estado.pedidos = [];
  for (const x of [{ userId: OUTRO }, { privado: false }, { guildId: '333333333333333333' }, { canal: 'api', conversa: false }]) {
    await m.diz('desfaz', x); if (x.canal !== 'api') { await m.diz('volta a perguntar antes', x); await m.diz('pode marcar sozinha as tarefas que vencem hoje', x); }
  }
  assert.deepEqual(escritas(), []); assert.equal(m.servico.sozinha.pode('choque'), true); assert.equal(m.servico.sozinha.pode('tarefas'), false);
  assert.match((await m.diz('pode marcar sozinha as tarefas que vencem hoje', { canal: 'api', conversa: false })).text, /^Combinado/);
});
await test('um estado estragado em disco vira nenhuma permissão e nada para desfazer', async () => {
  const m = await montar({ liberados: ['choque'] }); cruzar(); await m.passada();
  const d = JSON.parse(m.disco());
  for (const ruim of [{ sozinha: { choque: { pode: 'sim' }, outro: { pode: true } }, feito: { ...d.feito, tipo: 'outro' } }, { sozinha: [], feito: { ...d.feito, itens: [{ s: 'x' }] } }, { sozinha: null, feito: 'x' }]) {
    fs.writeFileSync(m.arquivo, JSON.stringify({ ...d, ...ruim })); const m2 = await montar({ arquivo: m.arquivo });
    assert.equal(m2.servico.sozinha.pode('choque'), false); assert.equal(m2.servico.sozinha.feito(), null);
  }
});

servidor.close();
Assunto.definirServicoDoAssunto(null);
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} testes do fazer sozinha: ${failures.length ? `${failures.length} falha(s): ${failures.join('; ')}` : 'ok'}`);
process.exit(failures.length ? 1 : 0);
