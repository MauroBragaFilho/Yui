// A COR DO EVENTO DA AGENDA (30/12/2026): "muda a cor da live de amanhã para vermelho", na DM do dono.
// O caso: "você consegue alterar a cor do ...?" recebia "não consigo". A = a leitura da frase (cor.js, pura); B = o executor (só a cor vai no pedido, e relê); C = o assistente da escrita na DM.
// O Google é falso, em memória; nomes inventados. Sem Discord, sem IA, sem rede. A cor pedida pela conversa (o modelo chamando a ferramenta) está em test-agenda-conversa.js.
// Execução: npm run test:agendacor   (node tests/test-agenda-cor.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CLIENT_ID, CLIENT_SECRET, REFRESH_TOKEN } from './helpers/googleFalso.js';

const raiz = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-agenda-cor-'));
const DONO = '111111111111111111';
Object.assign(process.env, { NODE_ENV: 'test', DATABASE_DIR: path.join(tmp, 'db'), YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: DONO, YUI_TRUSTED_IDS: '', YUI_ALERTS: 'false', LOG_LEVEL: 'error', YUI_APPROVALS_FILE: '', YUI_FUSO: 'America/Cuiaba', YUI_FACHADA_LOG: path.join(tmp, 'fachada.jsonl') });
for (const k of ['YUI_LACO_DM', 'YUI_POLICY_MODE', 'YUI_READ_ONLY', 'YUI_GOOGLE', 'YUI_GOOGLE_ESCRITA', 'YUI_GOOGLE_ALTERAR', 'YUI_SEM_CODIGO', 'YUI_FACHADA']) delete process.env[k];
let redeTentada = 0;
globalThis.fetch = async () => { redeTentada += 1; throw new Error('fetch bloqueado no teste'); };

const imp = (rel) => import(`file:///${path.join(raiz, rel).replace(/\\/g, '/')}`);
const C = await imp('src/integrations/google/cor.js');
const G = await imp('src/integrations/google/endpoints.js');
const arq = await imp('src/integrations/google/arquivoToken.js');
const { criarAutenticador } = await imp('src/integrations/google/auth.js');
const esc = await imp('src/integrations/google/escrita.js');
const ass = await imp('src/integrations/google/assistenteEscrita.js');
const { criarFachada } = await imp('src/core/orquestracao/fachada.js');
const { criarRegistroPadrao } = await imp('src/core/runtime/registro.js');
const { createApprovalManager } = await imp('src/core/security/approvalManager.js');
const { requestContextDoCore } = await imp('src/core/orquestracao/adaptadores.js');

let passed = 0;
const falhas = [];
const test = async (nome, fn) => {
  try { await fn(); passed += 1; console.log(`  ok   ${nome}`); } catch (err) { falhas.push(nome); console.log(`  FALHA ${nome}\n        ${String(err?.stack ?? err).split('\n').slice(0, 9).join('\n        ')}`); }
};

// ── o Google em memória ──  quarta-feira, 16/12/2026, 09:00 em Cuiabá (UTC-4)
const INICIO = Date.parse('2026-12-16T13:00:00Z');
const base = 'http://127.0.0.1:9';
const hosts = () => G.hostsDeBaseLocal(base);
const json = (status, obj) => new Response(obj === null ? null : JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
const g = { eventos: new Map(), escritas: [], buscas: [], seq: 0, ignorarPatch: false, falharPatch: false, falharNo: null, semCorAoCriar: false, demoraMs: 0 };
async function fetchGoogle(url, o = {}) {
  const u = new URL(String(url));
  assert.equal(u.origin, base, 'só o Google falso');
  const metodo = String(o.method ?? 'GET').toUpperCase();
  if (u.pathname === '/token') return json(200, { access_token: 'tok-falso', expires_in: 3600 });
  const corpo = o.body ? JSON.parse(String(o.body)) : null;
  const id = u.pathname.split('/').map(decodeURIComponent)[6];
  if (metodo !== 'GET') g.escritas.push({ metodo, id: id ?? null, corpo });
  if (!id && metodo === 'POST') { const e = { id: `ev${++g.seq}`, status: 'confirmed', htmlLink: `https://calendar.google.com/evento/ev${g.seq}`, ...corpo }; if (g.semCorAoCriar) delete e.colorId; g.eventos.set(e.id, e); return json(200, e); }
  if (!id) {
    g.buscas.push(u.searchParams.get('fields') ?? '');
    const [de, ate] = ['timeMin', 'timeMax'].map((k) => Date.parse(u.searchParams.get(k) ?? ''));
    const em = (e) => Date.parse(e.start.dateTime ?? `${e.start.date}T04:00:00Z`);
    return json(200, { items: [...g.eventos.values()].filter((e) => e.status !== 'cancelled' && !e.recurrence && em(e) >= de && em(e) < ate) });
  }
  const e = g.eventos.get(id);
  if (!e) return json(404, { error: 'not_found' });
  if (metodo === 'DELETE') { e.status = 'cancelled'; return json(204, null); }
  if (metodo === 'PATCH') {
    relogio += g.demoraMs;
    if (g.falharPatch || g.falharNo === id) return json(500, { error: 'backend' });
    if (!g.ignorarPatch) { Object.assign(e, corpo); for (const k of Object.keys(e)) if (e[k] === null) delete e[k]; } // null apaga o campo, como no Google
  }
  return json(200, e);
}
const H = (dia, h, m = 0) => new Date(Date.UTC(2026, 11, dia, h + 4, m)).toISOString();
const por = (id, summary, dia, h, extra = {}) => g.eventos.set(id, { id, status: 'confirmed', summary, start: { dateTime: H(dia, h) }, end: { dateTime: H(dia, h + 1) }, htmlLink: `https://calendar.google.com/evento/${id}`, ...extra });
const cor = (id) => g.eventos.get(id).colorId ?? null;

let relogio = INICIO; let nToken = 0;
function montar({ alterar = 'ativo', semCodigo = 'ativo', laco = 'on' } = {}) {
  g.eventos.clear(); g.escritas.length = 0; g.buscas.length = 0; Object.assign(g, { ignorarPatch: false, falharPatch: false, falharNo: null, semCorAoCriar: false, demoraMs: 0 }); relogio = INICIO;
  const arquivo = path.join(tmp, `token${++nToken}.json`);
  arq.gravarArquivoDeToken(arquivo, { client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: REFRESH_TOKEN, escopos: Object.values(G.ESCOPOS_DE_ESCRITA) }, { restringir: () => {} });
  const env = { YUI_GOOGLE: 'true', YUI_GOOGLE_TOKEN_ARQUIVO: arquivo, YUI_GOOGLE_FUSO: 'America/Cuiaba', YUI_FUSO: 'America/Cuiaba', YUI_GOOGLE_ESCRITA: 'ativo', YUI_GOOGLE_ALTERAR: alterar, YUI_SEM_CODIGO: semCodigo, YUI_LACO_DM: laco };
  const autenticador = criarAutenticador({ env, hosts, fetchImpl: fetchGoogle, alertar: async () => true, log: { warn() {} }, restringir: () => {} });
  const aprovacoes = createApprovalManager({ auditFn: () => {}, persistFile: null, env });
  const executar = esc.executorDoGoogle({ autenticador, env, fetchImpl: fetchGoogle, hosts });
  const fachada = criarFachada({ env, registro: criarRegistroPadrao(), aprovacoes, execucaoLiberada: true, executar, gravar: async () => {} });
  const contexto = (userId) => requestContextDoCore({ userId, role: 'OWNER', memoryScope: 'none' }, { canal: 'discord', authLevel: 'discord-session' });
  const assistente = ass.criarAssistenteDeEscrita({ env, fachada, aprovacoes, autenticador, contexto, fetchImpl: fetchGoogle, hosts, gerarCodigo: () => 'K7QF', agora: () => relogio });
  /** Uma mensagem do dono na DM; a resposta vem sem o link do evento, que fecha cada "Feito". */
  const diz = async (text, { canal = 'discord-dm:7', privado = true, passa = 60_000, isOwner = true, conversa = true } = {}) => {
    relogio += passa;
    const r = await assistente.rotear({ text, userId: DONO, isOwner, canal, privado, conversa, now: new Date(relogio) });
    return r.text ? { ...r, text: r.text.replace(/ — https:\/\/calendar\.google\.com\/\S+/g, '') } : r;
  };
  return { diz, executar, fachada, contexto, env, assistente };
}

console.log('A. A leitura da frase');
await test('as 11 cores do Google, pelo nome comum e pelo nome do aplicativo; o que ele não tem é dito, e nada vira cor por acaso', () => {
  const esperado = { vermelho: '11', Vermelha: '11', tomate: '11', rosa: '4', pink: '4', flamingo: '4', laranja: '6', tangerina: '6', amarelo: '5', banana: '5', 'verde claro': '2', sálvia: '2', verde: '10', 'verde escuro': '10', manjericão: '10', azul: '7', 'azul claro': '7',
    pavão: '7', 'azul escuro': '9', 'azul marinho': '9', mirtilo: '9', lilás: '1', lavanda: '1', roxo: '3', uva: '3', cinza: '8', grafite: '8' };
  for (const [dita, id] of Object.entries(esperado)) assert.equal(C.lerCor(dita)?.id, id, dita);
  for (const t of ['pode ser verde claro', 'quero verde-claro mesmo', 'na cor verde claro, por favor']) assert.equal(C.lerCor(t)?.id, '2', t);
  for (const t of ['a cor padrão', 'a normal', 'padrão da agenda']) assert.equal(C.lerCor(t)?.id, 'padrao', t);
  for (const t of ['marrom', 'preto', 'branca', 'dourado']) assert.ok(C.lerCor(t)?.naoTem, t);
  for (const c of C.CORES) assert.equal(C.lerCor(`${c.nome} (${c.google})`)?.id, c.id, 'do jeito que ela mesma escreve');
  for (const t of ['', 'suco de laranja', 'laranja amanhã', 'sim', 'o azul da parede', '7', 'verde e azul']) assert.equal(C.lerCor(t), null, t);
  assert.deepEqual([...new Set(C.CORES.map((c) => Number(c.id)))].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  for (const c of C.CORES) { assert.equal(C.lerCor(c.nome)?.id, c.id); assert.equal(C.lerCor(c.google)?.id, c.id); assert.equal(C.corPeloId(c.id).nome, c.nome); }
});
await test('os pedidos de mudar a cor: o evento, a cor e o quanto a frase é certa', () => {
  const le = (t) => { const p = C.lerPedidoDeCor(t); return p && [p.alvo, p.cor ? p.cor.id ?? `sem ${p.cor.naoTem}` : null, p.certo, p.exato]; };
  for (const [t, esperado] of [
    ['você consegue alterar a cor do "gravar o podcast" ?', ['gravar o podcast', null, false, false]],
    ['muda a cor da live de amanhã para vermelho', ['live de amanhã', '11', false, false]],
    ['Muda a cor do evento Ensaio da Banda para azul escuro, por favor', ['Ensaio da Banda', '9', true, false]],
    ['pinta o evento Dentista de laranja', ['Dentista', '6', true, false]],
    ['coloca a cor vermelha no evento Dentista', ['Dentista', '11', true, false]],
    ['troca a cor do compromisso das 10h por cinza', ['das 10h', '8', true, false]],
    ['tira a cor do evento Live', ['Live', 'padrao', true, false]],
    ['volta a cor do ensaio para o normal', ['ensaio', 'padrao', false, false]],
    ['muda a cor dos eventos de live para verde', ['live', '10', true, false]],
    ['muda a cor da live de hoje para marrom', ['live de hoje', 'sem marrom', false, false]],
    ['deixa a live em amarelo', ['live', '5', false, true]],
    ['volta a cor do evento Dentista', ['Dentista', 'padrao', true, false]],
    ['troca a live pra vermelho', ['live', '11', false, true]],
    ['coloca vermelho na live', ['live', '11', false, true]],
    ['muda a Live para a cor vermelha', ['Live', '11', false, true]],
    ['a Live de hoje, deixa vermelha', ['Live de hoje', '11', false, true]],
    ['a live, pinta de vermelho', ['live', '11', false, true]],
    ['deixa o Ensaio laranja', ['Ensaio', '6', false, true]],
    ['muda a cor do aniversário da Rosa', ['aniversário da Rosa', null, false, false]],
    ['pinta de verde', ['', '10', false, false]],
    ['pinta ela de roxo', ['', '3', false, false]],
  ]) assert.deepEqual(le(t), esperado, t);
});
await test('o que não é cor de evento segue outro caminho', () => {
  for (const t of ['muda a cor do fundo para azul', 'muda a cor do cabelo dela para vermelho', 'deixa o texto em azul', 'muda a cor da lâmpada para vermelho', 'pinta a parede de branco', 'qual a cor da live?', 'muda a live para 20h', 'deixa mais claro', 'quais cores tem na agenda?', 'muda a cor',
    'coloca na agenda dentista amanhã às 10h em vermelho', 'muda a cor da live para verde e a do ensaio para azul', 'desenha uma casa azul', '', 'pinta',
    'passa a reunião pra Rosa', 'muda a reunião pra Rosa', 'deixa o presente da Rosa', 'destaca o trecho em amarelo', 'pinta meu retrato de azul', 'deixa a porta azul']) assert.equal(C.lerPedidoDeCor(t), null, t);
});
await test('os jeitos trocados: os que o código lê, os que só a conversa resolve (e chegam às ferramentas) e os que não são da agenda', () => {
  assert.deepEqual([C.lerPedidoDeCor('pinta de laranja o ensaio de hoje')].map((p) => [p.alvo, p.cor.id]), [['ensaio de hoje', '6']]);
  for (const t of ['muda a cor do ensaio e da academia para laranja', 'muda a cor da live para verde e a do ensaio para azul', 'deixa laranja o ensaio de hoje', 'bota roxo na live de sexta', 'põe o dentista em azul e a academia em verde', 'muda para vermelho a cor da live', 'pinta a live de hoje de verde', 'muda a cor da live para verde', 'muda a cor do evento foto de família para azul']) assert.equal(C.pedeCorDeEvento(t), true, t);
  for (const t of ['coloca uma música do Barão Vermelho hoje', 'bota Laranja Mecânica pra eu ver sexta', 'pinta um gato de azul', 'deixa a foto em preto', 'deixa a luz azul hoje', 'a parede ficou azul hoje', 'minha camisa é azul hoje', 'faz uma arte em vermelho para hoje', 'pinta de azul', 'oi',
    'mudei de ideia, quero pizza de banana hoje', 'deixa o arroz de molho em vinho hoje', 'deixa o suco de laranja pra hoje', 'pinta um quadro de azul amanhã', 'colorir o mapa de verde', 'coloca o Barão Vermelho', 'me diz a cor do mar', 'muda a cor da lâmpada para vermelho', 'muda a cor do cabelo dela para vermelho', 'pinta o sete hoje',
    'coloca vermelho na roleta', 'troca o sinal pra verde', 'muda o meu time pra azul', 'deixa a mesa verde', 'deixa o bife rosa', 'pinta o Pikachu de vermelho']) assert.equal(C.pedeCorDeEvento(t), false, t);
});
await test('a cor no fim do pedido de criar sai da frase; no meio, ou como parte do nome, a frase fica como veio', () => {
  for (const [t, sem, id] of [
    ['coloca na agenda ensaio amanhã às 19h na cor verde', 'coloca na agenda ensaio amanhã às 19h', '10'], ['cria evento Live amanhã 20h de azul escuro', 'cria evento Live amanhã 20h', '9'],
    ['coloca na agenda live sexta às 20h, cor roxa', 'coloca na agenda live sexta às 20h', '3'], ['coloca na agenda live sexta às 20h e pinta de rosa', 'coloca na agenda live sexta às 20h', '4'],
    ['coloca na agenda jantar às 20h com a cor banana, por favor', 'coloca na agenda jantar às 20h', '5'], ['coloca na agenda jantar amanhã às 7 da noite de verde', 'coloca na agenda jantar amanhã às 7 da noite', '10'],
    ['coloca na agenda prova às 9h dia 20 de março em azul', 'coloca na agenda prova às 9h dia 20 de março', '7'],
  ]) { const r = C.tirarCorDaCriacao(t); assert.deepEqual([r.texto, r.cor?.id], [sem, id], t); }
  for (const t of ['coloca na agenda feira de laranja amanhã às 10h', 'coloca na agenda comprar tinta na cor azul amanhã às 10h', 'coloca na agenda dentista amanhã às 10h', 'coloca na agenda dentista amanhã às 10h em marrom', 'coloca na agenda jantar às 20h com Rosa', 'coloca na agenda jantar às 20h, Rosa', 'coloca na agenda encontro amanhã às 19h no bar Noite em Azul', 'coloca na agenda dia 22 às 19h campanha de setembro de amarelo', 'coloca na agenda amanhã às 19h festa Uma Noite em Azul',
    'coloca na agenda:\nensaio amanhã às 19h de verde']) assert.deepEqual(C.tirarCorDaCriacao(t), { texto: t, cor: null }, t);
});

console.log('B. O executor: só a cor, e conferida');
await test('o PATCH leva só o colorId; "padrao" manda null; releu diferente, falha e item que não existe não viram "feito"', async () => {
  const m = montar(); por('e1', 'Dentista', 18, 10, { colorId: '9', location: 'Centro' });
  const colorir = (params) => m.executar({ id: 'google.agenda.colorir' }, params, { requestId: 'r1' }); // o formato de quem chama é a fachada
  let r = await colorir({ eventoId: 'e1', cor: '6' });
  assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual(g.escritas, [{ metodo: 'PATCH', id: 'e1', corpo: { colorId: '6' } }]);
  assert.deepEqual([g.eventos.get('e1').summary, g.eventos.get('e1').location, g.eventos.get('e1').start.dateTime], ['Dentista', 'Centro', H(18, 10)]);
  r = await colorir({ eventoId: 'e1', cor: 'padrao' });
  assert.equal(r.ok, true); assert.deepEqual(g.escritas.at(-1).corpo, { colorId: null }); assert.equal(cor('e1'), null);
  g.ignorarPatch = true; assert.equal((await colorir({ eventoId: 'e1', cor: '3' })).ok, false, 'o Google não gravou: nada de "feito"'); g.ignorarPatch = false;
  g.eventos.get('e1').status = 'cancelled'; assert.equal((await colorir({ eventoId: 'e1', cor: '3' })).ok, false);
  const antes = g.escritas.length;
  for (const p of [{ eventoId: 'e1', cor: '12' }, { eventoId: 'e1', cor: '0' }, { eventoId: 'e1', cor: 'azul' }, { eventoId: 'e1' }, { cor: '3' }, { eventoId: '../x', cor: '3' }]) assert.equal((await colorir(p)).ok, false, JSON.stringify(p));
  assert.equal(g.escritas.length, antes, 'parâmetro ruim não chega ao Google');
  g.semCorAoCriar = true; r = await m.diz('coloca na agenda ensaio amanhã às 19h na cor verde'); assert.ok(!/^Feito/.test(r.text), r.text); // criou, mas o Google largou a cor
});
await test('é uma escrita como as outras: classe 4, só o dono, com confirmação na fachada; a busca pede a cor ao Google', async () => {
  const m = montar(); const d = criarRegistroPadrao().consultar('google.agenda.colorir');
  assert.deepEqual([d.riskClass, d.confirmationPolicy, d.roles], [4, 'ask', ['owner']]);
  assert.equal(m.fachada.avaliar(m.contexto(DONO), { toolId: 'google.agenda.colorir', params: { eventoId: 'e1', cor: '6' } }).decision, 'confirm');
  const membro = requestContextDoCore({ userId: '222222222222222222', role: 'MEMBER' }, { canal: 'discord', authLevel: 'discord-session' });
  assert.equal(m.fachada.avaliar(membro, { toolId: 'google.agenda.colorir', params: { eventoId: 'e1', cor: '6' } }).decision, 'deny');
  por('e1', 'Dentista', 18, 10); await m.diz('pinta o evento Dentista de verde');
  assert.ok(g.buscas.length && g.buscas.every((f) => /\bcolorId\b/.test(f)));
});

console.log('C. Na DM');
await test('o caso: sem dizer a cor, ela acha o evento, pergunta qual e faz com a resposta curta', async () => {
  const m = montar(); por('e1', 'Gravar o podcast', 18, 10, { colorId: '9' });
  let r = await m.diz('você consegue alterar a cor do "gravar o podcast" ?');
  assert.equal(r.text, 'Que cor coloco em "Gravar o podcast"? Tem vermelho, rosa, laranja, amarelo, verde claro, verde, azul, azul escuro, lilás, roxo, cinza.'); assert.equal(g.escritas.length, 0);
  r = await m.diz('laranja');
  assert.equal(r.text, 'Feito: mudei a cor de "Gravar o podcast" (sexta-feira, 18 de dezembro de 2026 às 10:00) de azul escuro (Mirtilo) para laranja (Tangerina)'); assert.equal(cor('e1'), '6');
  // a cor que não existe: diz, mostra as que tem e continua esperando
  r = await m.diz('muda a cor do evento gravar o podcast para marrom'); assert.match(r.text, /^O Google Agenda não tem a cor marrom\. Que cor coloco em "Gravar o podcast"\? Tem vermelho/);
  r = await m.diz('dourado'); assert.match(r.text, /^O Google Agenda não tem a cor dourado\. Que cor/);
  r = await m.diz('verde'); assert.equal(cor('e1'), '10');
  // já está assim: não mexe
  const n = g.escritas.length; r = await m.diz('pinta o evento gravar o podcast de verde'); assert.match(r.text, /já está com a cor verde \(Manjericão\)\. Não mexi no Google\.$/); assert.equal(g.escritas.length, n);
  r = await m.diz('tira a cor do evento gravar o podcast'); assert.match(r.text, /de verde \(Manjericão\) para a cor padrão da agenda$/); assert.equal(cor('e1'), null);
});
await test('a pergunta da cor cai com outro assunto, com "não", em outro canal e depois de 10 minutos', async () => {
  const m = montar(); por('e1', 'Dentista', 18, 10);
  const pergunta = () => m.diz('muda a cor do evento Dentista');
  await pergunta(); assert.equal((await m.diz('não')).text, 'Tudo bem, não mexi no Google.'); assert.equal((await m.diz('laranja')).handled, false);
  await pergunta(); assert.equal((await m.diz('como está o tempo?')).handled, false); assert.equal((await m.diz('laranja')).handled, false);
  await pergunta(); assert.equal((await m.diz('laranja', { canal: 'discord-dm:8' })).handled, false);
  await pergunta(); assert.equal((await m.diz('laranja', { passa: 11 * 60_000 })).handled, false);
  assert.equal(g.escritas.length, 0);
});
await test('vários com o nome: mostra a lista; "todos" pinta todos, o número pinta um', async () => {
  const m = montar(); por('a1', 'Live do canal', 16, 19); por('a2', 'Live do canal', 17, 19); por('a3', 'Live extra', 19, 15);
  let r = await m.diz('muda a cor da live para vermelho');
  assert.match(r.text, /^Achei 3 eventos com "live"\. Qual deles\? Responda o número, \*\*todos\*\* \(ou não para desistir\):\n1\. /); assert.equal(g.escritas.length, 0);
  r = await m.diz('todos'); assert.equal((r.text.match(/^Feito: mudei a cor /gm) ?? []).length, 3, r.text); assert.deepEqual(['a1', 'a2', 'a3'].map(cor), ['11', '11', '11']);
  await m.diz('muda a cor da live para azul'); r = await m.diz('2'); assert.match(r.text, /^Feito: mudei a cor de "Live do canal" \(quinta-feira, 17/); assert.deepEqual(['a1', 'a2', 'a3'].map(cor), ['11', '7', '11']);
  // "todos" sem a cor dita: pergunta uma vez, para todos
  await m.diz('muda a cor da live'); r = await m.diz('todas'); assert.match(r.text, /^Que cor coloco nos 3 eventos\? Tem /); r = await m.diz('roxo'); assert.deepEqual(['a1', 'a2', 'a3'].map(cor), ['3', '3', '3']);
  assert.equal((await m.diz('pinta de verde')).handled, false, 'depois de vários, "pinta" não escolhe um deles'); assert.deepEqual(['a1', 'a2', 'a3'].map(cor), ['3', '3', '3']);
  // quem já estava com a cor é dito, e os outros mudam
  await m.diz('pinta o evento Live extra de verde'); await m.diz('muda a cor da live para verde'); r = await m.diz('todos');
  assert.match(r.text, /^"Live extra" \([^)]*\) já está com a cor verde \(Manjericão\)\. Não mexi no Google\.\nFeito: /); assert.equal((r.text.match(/^Feito: /gm) ?? []).length, 2);
});
await test('no "todos", o que falhou ou não deu tempo diz de qual dia é', async () => {
  const m = montar(); for (let i = 0; i < 6; i += 1) por(`a${i}`, 'Live do canal', 17 + i, 19);
  await m.diz('muda a cor da live para vermelho'); g.falharNo = 'a1'; let r = await m.diz('todos');
  assert.match(r.text, /^Não mudei a cor de "Live do canal" \(sexta-feira, 18 de dezembro de 2026 às 19:00\): /m); assert.equal((r.text.match(/^Feito: /gm) ?? []).length, 5);
  g.falharNo = null; g.demoraMs = 2_000; await m.diz('muda a cor da live para azul'); r = await m.diz('todos');
  assert.match(r.text, /^Não deu tempo de fazer: "Live do canal" \([^,]+, 21 de dezembro de 2026 às 19:00\), "Live do canal" \([^,]+, 22 de dezembro de 2026 às 19:00\)\. Peça de novo só esses\.$/m, r.text); assert.deepEqual(['a0', 'a3', 'a4', 'a5'].map(cor), ['7', '7', '11', '11']);
});
await test('"o evento de amanhã", sem nome, são os daquele dia: um só muda, vários viram a lista', async () => {
  const m = montar(); por('a1', 'Live do canal', 17, 19); por('a2', 'Vacina do gato', 17, 9); por('a3', 'Academia', 17, 8); por('a4', 'Ensaio', 16, 20);
  for (const t of ['pinta o de amanhã de verde', 'pinta o evento de amanhã de verde', 'muda a cor do evento de amanhã para verde']) {
    const r = await m.diz(t); assert.match(r.text, /^Achei 3 eventos no dia 17\/12\/2026\. Qual deles\? Responda o número, \*\*todos\*\*/, t); assert.equal(g.escritas.length, 0, t);
  }
  let r = await m.diz('2'); assert.match(r.text, /^Feito: mudei a cor de "Vacina do gato"/); assert.deepEqual(['a1', 'a2', 'a3'].map(cor), [null, '10', null]);
  r = await m.diz('muda a cor do evento de hoje para roxo'); assert.match(r.text, /^Feito: mudei a cor de "Ensaio"/); assert.equal(cor('a4'), '3');
  r = await m.diz('muda a cor do evento de sábado para roxo'); assert.equal(r.text, 'Não achei evento no dia 19/12/2026 na sua agenda do Google.');
  const n = g.escritas.length; for (const t of ['cancela o evento de amanhã', 'muda o evento de amanhã para as 15h']) { r = await m.diz(t); assert.match(r.text, /^Achei 3 eventos no dia 17\/12\/2026\. Qual deles\?/, t); } assert.equal(g.escritas.length, n);
});
await test('a cor que é do nome do evento não é a cor pedida: ela pergunta', async () => {
  const m = montar(); por('x1', 'Reunião Projeto Azul', 18, 15); por('x2', 'Aniversário da Rosa', 19, 16);
  let r = await m.diz('muda a cor da reunião Projeto Azul'); assert.match(r.text, /^Que cor coloco em "Reunião Projeto Azul"\?/); r = await m.diz('vermelho'); assert.match(r.text, /^Feito: /); assert.equal(cor('x1'), '11');
  for (const t of ['muda a cor do aniversário da rosa', 'muda a cor da rosa']) { r = await m.diz(t); assert.match(r.text, /^Que cor coloco em "Aniversário da Rosa"\?/, t); }
  assert.equal(cor('x2'), null);
  assert.equal((await m.diz('pinta a reunião projeto azul')).handled, false); assert.equal(cor('x1'), '11');
  r = await m.diz('pinta a reunião projeto azul de verde'); assert.match(r.text, /^Feito: mudei a cor de "Reunião Projeto Azul"/); assert.equal(cor('x1'), '10');
  por('x3', 'Dentista', 18, 10); r = await m.diz('muda a cor do dentista laranja'); assert.match(r.text, /para laranja \(Tangerina\)$/, 'sem evento "dentista laranja", a cor é a pedida');
});
await test('"todos" num pedido de cancelar não vale: ali é um de cada vez', async () => {
  const m = montar(); por('a1', 'Live do canal', 16, 19); por('a2', 'Live do canal', 17, 19);
  const r = await m.diz('cancela o evento live'); assert.ok(!r.text.includes('todos'), r.text);
  assert.equal((await m.diz('todos')).handled, false); await m.diz('sim'); assert.equal(g.escritas.length, 0); assert.ok([...g.eventos.values()].every((e) => e.status === 'confirmed'));
});
await test('o que se repete: sem dia, a série toda; com dia, só aquele. O de dia inteiro também muda', async () => {
  const m = montar();
  g.eventos.set('s1', { id: 's1', status: 'confirmed', summary: 'Academia', recurrence: ['RRULE:FREQ=DAILY'], start: { dateTime: H(17, 8) }, end: { dateTime: H(17, 9) } });
  por('s1_17', 'Academia', 17, 8, { recurringEventId: 's1' }); por('s1_18', 'Academia', 18, 8, { recurringEventId: 's1' });
  g.eventos.set('d1', { id: 'd1', status: 'confirmed', summary: 'Feriado', start: { date: '2026-12-20' }, end: { date: '2026-12-21' } });
  let r = await m.diz('pinta o evento Academia de cinza'); assert.equal(r.text, 'Feito: mudei a cor de "Academia" (todas as repetições) para cinza (Grafite)'); assert.deepEqual([cor('s1'), cor('s1_17')], ['8', null]);
  r = await m.diz('muda a cor da academia de amanhã para roxo'); assert.match(r.text, /17 de dezembro de 2026 às 08:00, só este dia\) para roxo \(Uva\)$/); assert.deepEqual([cor('s1'), cor('s1_17'), cor('s1_18')], ['8', '3', null]);
  r = await m.diz('pinta de amarelo'); assert.match(r.text, /só este dia\) de roxo \(Uva\) para amarelo \(Banana\)$/); assert.deepEqual([cor('s1'), cor('s1_17')], ['8', '5'], 'o "pinta" seguinte fica no mesmo dia');
  r = await m.diz('muda a cor do compromisso das 8h de amanhã para azul'); assert.match(r.text, /só este dia\)/); assert.equal(cor('s1'), '8');
  por('s1_16', 'Academia', 16, 21, { recurringEventId: 's1' }); r = await m.diz('muda a cor do compromisso das 21h para azul'); assert.match(r.text, /16 de dezembro de 2026 às 21:00, só este dia\)/, 'só a hora: é o de hoje, não a série'); assert.equal(cor('s1'), '8');
  g.eventos.delete('s1_17'); g.eventos.delete('s1_18'); por('s1_19', 'Academia com a Lia', 19, 8, { recurringEventId: 's1' }); r = await m.diz('pinta o evento Academia com a Lia de verde'); assert.match(r.text, /"Academia com a Lia" \([^)]*só este dia\)/, 'a repetição com nome próprio não vale pela série'); assert.deepEqual([cor('s1'), cor('s1_19')], ['8', '10']);
  r = await m.diz('pinta o evento Academia de rosa'); assert.match(r.text, /"Academia" \(todas as repetições\)/); assert.equal(cor('s1'), '4');
  g.eventos.delete('s1_16'); r = await m.diz('pinta o evento Academia com a Lia de roxo'); assert.match(r.text, /só este dia\)/, 'mesmo sendo a única à vista'); assert.deepEqual([cor('s1'), cor('s1_19')], ['4', '3']);
  r = await m.diz('pinta o evento Feriado de vermelho'); assert.equal(r.text, 'Feito: mudei a cor de "Feriado" (dia inteiro, 20/12/2026) para vermelho (Tomate)'); assert.equal(cor('d1'), '11');
});
await test('"pinta de verde" logo depois é o evento recém-mexido; uma mensagem no meio, outro canal ou a demora encerram', async () => {
  const m = montar();
  let r = await m.diz('coloca na agenda ensaio amanhã às 19h na cor verde'); assert.match(r.text, /^Feito: criei "Ensaio" na agenda: quinta-feira, 17 de dezembro de 2026 às 19:00, duração 1 h, cor verde \(Manjericão\)/); assert.equal(cor('ev' + g.seq), '10');
  const id = 'ev' + g.seq;
  r = await m.diz('pinta de azul'); assert.match(r.text, /de verde \(Manjericão\) para azul \(Pavão\)$/); assert.equal(cor(id), '7');
  await m.diz('valeu'); assert.equal((await m.diz('pinta de rosa')).handled, false); assert.equal(cor(id), '7');
  await m.diz('pinta o evento Ensaio de cinza'); assert.equal((await m.diz('pinta de rosa', { canal: 'discord-dm:8' })).handled, false);
  await m.diz('pinta o evento Ensaio de roxo'); assert.equal((await m.diz('pinta de rosa', { passa: 3 * 3_600_000 })).handled, false); assert.equal(cor(id), '3');
  // depois de remarcar com o "sim", o "pinta" é o evento remarcado
  await m.diz('muda o evento Ensaio para 20h'); assert.match((await m.diz('sim')).text, /^Feito: remarquei/); r = await m.diz('pinta ele de laranja'); assert.match(r.text, /às 20:00\) de roxo \(Uva\) para laranja \(Tangerina\)$/); assert.equal(cor(id), '6');
  // cancelado, ou descartado por outra parte da Yui (a mensagem que o WhatsApp atendeu): não há mais "o último"
  await m.diz('pinta o evento Ensaio de roxo'); m.assistente.descartar(DONO); assert.equal((await m.diz('pinta de rosa')).handled, false); assert.equal(cor(id), '3');
  await m.diz('cancela o evento Ensaio'); assert.match((await m.diz('sim')).text, /^Feito: cancelei/); assert.equal((await m.diz('pinta de azul')).handled, false);
  await m.diz('coloca na agenda yoga todo dia às 7h'); r = await m.diz('pinta de verde'); assert.match(r.text, /"Yoga" \(todas as repetições\) para verde/);
});
await test('criar de novo com uma cor o que já está lá: não repete o evento, só pinta', async () => {
  const m = montar(); por('e1', 'Ensaio', 17, 19);
  let r = await m.diz('coloca na agenda ensaio amanhã às 19h na cor verde'); assert.match(r.text, /^"Ensaio" já está na sua agenda \([^)]*\)\. Não criei outro\.\nFeito: mudei a cor de "Ensaio" \([^)]*\) para verde/); assert.equal(g.eventos.size, 1); assert.equal(cor('e1'), '10');
  r = await m.diz('pinta de azul'); assert.match(r.text, /^Feito: /); assert.equal(cor('e1'), '7');
  const n = montar({ alterar: '' }); por('e1', 'Ensaio', 17, 19); r = await n.diz('coloca na agenda ensaio amanhã às 19h na cor verde'); assert.match(r.text, /Não criei outro\. A cor dele ficou como estava\.$/); assert.equal(g.escritas.length, 0);
  // com parte do nome de outro evento, continua sendo um evento novo
  const o = montar(); por('a4', 'Vacina do gato', 17, 9); r = await o.diz('marca vacina amanhã às 9h em vermelho'); assert.match(r.text, /^Feito: criei "Vacina"/); assert.equal(cor('a4'), null);
});
await test('a cor na criação vale também quando falta a hora; no meio da frase, quem resolve é a conversa', async () => {
  const m = montar();
  let r = await m.diz('coloca na agenda reunião sexta de azul'); assert.equal(r.text, 'Que horas é "Reunião", dia 18/12/2026?');
  r = await m.diz('às 15h'); assert.match(r.text, /^Feito: criei "Reunião" na agenda: [^]*, cor azul \(Pavão\)/); assert.equal(cor('ev' + g.seq), '7');
  // falta o dia (no app, onde ela pergunta): a cor espera junto e não vira nome
  r = await m.diz('coloca na agenda dentista semana que vem às 10h na cor verde', { canal: 'api', conversa: false }); assert.match(r.text, /falta o dia/);
  r = await m.diz('terça', { canal: 'api', conversa: false }); assert.match(r.text, /^Feito: criei "Dentista" na agenda: terça-feira, 22 de dezembro de 2026 às 10:00, duração 1 h, cor verde/);
  const n = g.escritas.length;
  for (const t of ['coloca na agenda dentista na cor verde amanhã às 10h', 'coloca na agenda jantar amanhã às 20h e pinta o dentista de rosa']) { r = await m.diz(t); assert.deepEqual([r.handled, r.paraConversa], [false, true], t); }
  assert.equal(g.escritas.length, n);
  await m.diz('coloca na agenda feira de laranja amanhã às 10h'); assert.deepEqual([g.eventos.get('ev' + g.seq).summary.toLowerCase(), cor('ev' + g.seq)], ['feira de laranja', null], 'a laranja é do nome');
});
await test('frase solta: quem decide é a agenda. Sem evento com a palavra, é conversa; com ela no nome, mostra antes', async () => {
  const m = montar(); por('a4', 'Vacina do gato', 17, 9);
  for (const t of ['pinta um gato de azul', 'pinta o ga de azul', 'deixa a mesa verde', 'pinta o Pikachu de vermelho', 'coloca vermelho na roleta', 'troca o sinal pra verde', 'coloca o gato azul', 'muda a cor do fundo para azul', 'muda a cor do carro para azul']) assert.equal((await m.diz(t)).handled, false, t);
  assert.equal(g.escritas.length, 0);
  for (const t of ['pinta o gato de azul', 'deixa o gato em azul', 'troca o gato pra azul', 'coloca azul no gato']) { const p = await m.diz(t); assert.match(p.text, /^Vou mudar a cor deste evento [^]*\*\*Vacina do gato\*\*[^]*Confirma/, t); assert.equal((await m.diz('não')).text, 'Tudo bem, não mexi no Google.'); assert.equal(g.escritas.length, 0); }
  let r = await m.diz('muda a cor do gato para rosa'); assert.match(r.text, /^Vou mudar a cor deste evento na sua agenda do Google:\n\*\*Vacina do gato\*\* — [^\n]*: para rosa \(Flamingo\)\nConfirma\? Responda \*\*sim\*\*/); assert.equal(g.escritas.length, 0);
  assert.equal((await m.diz('não')).text, 'Tudo bem, não mexi no Google.'); assert.equal(g.escritas.length, 0);
  await m.diz('muda a cor do gato para rosa'); r = await m.diz('sim'); assert.match(r.text, /^Feito: mudei a cor de "Vacina do gato"/); assert.equal(cor('a4'), '4');
  r = await m.diz('pinta a vacina do gato de verde'); assert.match(r.text, /^Feito: /, 'com o nome inteiro, na hora');
  r = await m.diz('pinta a vacina de amanhã de roxo'); assert.match(r.text, /^Feito: mudei a cor de "Vacina do gato"/, 'com o dia, parte do nome basta'); assert.equal(cor('a4'), '3');
  r = await m.diz('muda a cor do evento Dentista de 10/12/2026 para azul'); assert.match(r.text, /^Essa data já passou/); assert.equal(ass.ehPedidoDeAlteracao('pinta o gato de azul'), false);
  por('f1', 'Filme', 18, 20); r = await m.diz('bota o filme azul'); assert.match(r.text, /^Vou mudar a cor deste evento [^]*Confirma/, 'até com o nome igual, sem "cor" nem "pinta" ela mostra antes'); assert.equal(cor('f1'), null);
  r = await m.diz('muda a cor do evento Inexistente para azul'); assert.match(r.text, /^Não achei evento com "Inexistente"/);
  r = await m.diz('muda a cor do compromisso das 9h de amanhã para cinza'); assert.match(r.text, /^Feito: mudei a cor de "Vacina do gato"/, 'pela hora'); assert.equal(cor('a4'), '8');
});
await test('o Google falhou ou não gravou: a resposta diz que não deu, sem "Feito"', async () => {
  const m = montar(); por('e1', 'Dentista', 18, 10);
  for (const chave of ['falharPatch', 'ignorarPatch']) { g[chave] = true; const r = await m.diz('pinta o evento Dentista de verde'); assert.ok(r.handled && !/^Feito/m.test(r.text) && /não/i.test(r.text), r.text); g[chave] = false; }
  assert.equal(cor('e1'), null);
});
await test('sem YUI_SEM_CODIGO e fora da DM, a cor pede o "sim"; sem YUI_GOOGLE_ALTERAR e para outra pessoa, nada muda', async () => {
  let m = montar({ semCodigo: '' }); por('e1', 'Dentista', 18, 10);
  let r = await m.diz('pinta o evento Dentista de verde'); assert.match(r.text, /^Vou mudar a cor/); assert.equal(g.escritas.length, 0); assert.match((await m.diz('sim')).text, /^Feito: mudei a cor/); assert.equal(cor('e1'), '10');
  // os outros três caminhos também esperam o "sim": o número, "todos" e a resposta com a cor
  for (const passos of [['muda a cor da live para verde', '1'], ['muda a cor da live para verde', 'todos'], ['muda a cor do evento Dentista', 'verde']]) {
    m = montar({ semCodigo: '' }); por('e1', 'Dentista', 18, 10); por('a1', 'Live do canal', 16, 19); por('a2', 'Live do canal', 17, 19);
    for (const t of passos) r = await m.diz(t);
    assert.match(r.text, /^Vou [^]*Confirma/, `${passos.join(' > ')}: ${r.text}`); assert.equal(g.escritas.length, 0); assert.match((await m.diz('sim')).text, /^Feito: mudei a cor/);
  }
  m = montar(); por('e1', 'Dentista', 18, 10); r = await m.diz('pinta o evento Dentista de verde', { privado: false, canal: 'canal:9' }); assert.ok(!/^Feito/.test(r.text ?? ''), r.text); assert.equal(g.escritas.length, 0);
  m = montar({ alterar: '' }); por('e1', 'Dentista', 18, 10); await m.diz('pinta o evento Dentista de verde'); await m.diz('sim'); assert.equal(g.escritas.length, 0);
  m = montar(); por('e1', 'Dentista', 18, 10); r = await m.diz('pinta o evento Dentista de verde', { isOwner: false }); assert.equal(r.handled, false); assert.equal(g.escritas.length, 0);
});
await test('nenhuma rede foi tentada', () => { assert.equal(redeTentada, 0); });

console.log(`\n${passed} testes OK${falhas.length ? `, ${falhas.length} falha(s): ${falhas.join(' | ')}` : ''}`);
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* o Windows pode segurar o arquivo */ }
process.exit(falhas.length ? 1 : 0);
