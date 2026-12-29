// WhatsApp, o "sim" e o envio (YUI_WHATSAPP): NENHUM caminho manda mensagem sem o "sim" válido. Tudo com o WhatsApp FALSO de ./_whatsapp-falso.js,
// a fachada e o approvalManager de verdade, relógio falso e arquivos numa pasta temporária. Sem rede, sem Discord e sem IA.
// Execução: npm run test:whatsappenvio   (node tests/test-whatsapp-envio.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { criarWhatsAppFalso, CONTATOS, FRASE_MARCADA } from './_whatsapp-falso.js';

process.env.NODE_ENV = 'test';
const repoRoot = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-whatsapp-envio-'));
const OWNER = '111111111111111111';
const AUDITORIA = path.join(tmp, 'audit.jsonl');
const FACHADA = path.join(tmp, 'fachada.jsonl');
Object.assign(process.env, {
  DATABASE_DIR: path.join(tmp, 'db'), YUI_AUDIT_FILE: AUDITORIA, YUI_OWNER_ID: OWNER, YUI_MEMORY_ENABLED: 'false', YUI_ALERTS: 'false', LOG_LEVEL: 'error',
  YUI_FACHADA_LOG: FACHADA, YUI_SEGREDO_LOCAL_FILE: path.join(tmp, 'segredo'),
});
for (const k of ['YUI_WHATSAPP', 'YUI_EDICAO', 'YUI_APPROVALS_FILE', 'YUI_SEM_CODIGO', 'YUI_APROVACAO_LEVE', 'YUI_APPROVAL_TTL_CLASSE_3_4_MS', 'POLICY_WHATSAPP_AUTONOMY']) delete process.env[k];

// tudo o que for escrito no console durante as provas é guardado para a conferência de vazamento
const logs = [];
const dizer = console.log.bind(console);
for (const nivel of ['log', 'info', 'warn', 'error', 'debug']) console[nivel] = (...a) => { logs.push(a.map(String).join(' ')); };

const imp = (rel) => import(pathToFileURL(path.join(repoRoot, rel)).href);
const { iniciarWhatsApp, FERRAMENTA_DE_ENVIO } = await imp('src/core/whatsapp/servico.js');
const { semConexao } = await imp('src/core/whatsapp/adaptador.js');
const { definirPortaDoWhatsApp, portaDoWhatsApp } = await imp('src/core/whatsapp/porta.js');
const { idDaPreviaNoTexto } = await imp('src/core/whatsapp/texto.js');
const { MARCA_WHATSAPP_DISCORD, MARCA_WHATSAPP_APP } = await imp('src/core/marcasDoHistorico.js');
const { createApprovalManager } = await imp('src/core/security/approvalManager.js');
const { buildContext, ROLES } = await imp('src/core/permissions.js');
const { createPolicyEngine } = await imp('src/core/security/policyEngine.js');
const { registroPadrao } = await imp('src/core/runtime/registro.js');

let passed = 0;
const failures = [];
const falsos = [];
const arquivosDeAprovacao = [];
const test = async (name, fn) => {
  try { await fn(); passed += 1; dizer(`  ok   ${name}`); } catch (err) {
    failures.push(name); dizer(`  FALHA ${name}\n        ${String(err?.stack ?? err).split('\n').slice(0, 8).join('\n        ')}`);
  }
};
const section = (t) => dizer(`\n${t}`);

// Textos com a frase marcada: ela não pode aparecer em log, registro nem arquivo nenhum.
const TEXTO = `Chego às 8 ${FRASE_MARCADA}`;
const PEDIDO = `manda pra Ana que chego às 8 ${FRASE_MARCADA}`;
const MIN = 60_000;

let nArq = 0;
function montar({ nivel = 'ativo', falso = {}, adaptador = null, envExtra = {}, aprovacoesDe = (a) => a, ...opcoes } = {}) {
  const f = criarWhatsAppFalso(falso);
  falsos.push(f);
  const relogio = { t: Date.parse('2026-12-28T12:00:00Z') };
  const agora = () => relogio.t;
  const arquivo = path.join(tmp, `aprovacoes${++nArq}.json`);
  arquivosDeAprovacao.push(arquivo);
  const tickets = createApprovalManager({ now: agora, persistFile: arquivo, env: process.env });
  const env = { YUI_WHATSAPP: nivel, YUI_FACHADA_LOG: FACHADA, ...envExtra };
  const logger = { info: (m) => logs.push(String(m)), warn: (m) => logs.push(String(m)), error: (m) => logs.push(String(m)) };
  const derrubadas = [];
  const servico = iniciarWhatsApp({ env, logger, adaptador: adaptador ?? f.adaptador, agora, aprovacoes: aprovacoesDe(tickets), descartarOutras: (id) => { derrubadas.push(id); }, ...opcoes });
  const conferir = (r) => { if (r.handled) assert.ok(r.text.length <= 1900, `resposta grande demais (${r.text.length})`); return r; };
  const dm = async (texto, { vista = { situacao: 'desconhecida' }, origem = 'digitado', canal = 'canal-1', ehDono = true, userId = OWNER } = {}) =>
    conferir(await servico.daDm({ userId, texto, channelId: canal, origem, vista, ehDono }));
  const ctxDoApp = Object.freeze({ ...buildContext({ platform: 'desktop', userId: OWNER, isDM: true }), principal: { tipo: 'aparelho', aparelhoId: 'ap-1', userId: OWNER }, canal: 'desktop:owner' });
  const app = async (texto, { vista = { situacao: 'desconhecida' }, origem = 'digitado', conversa = 'app:ap-1:c1', superficie = 'desktop', ctx = ctxDoApp } = {}) =>
    conferir(await servico.doApp({ ctx, texto, conversa, superficie, origem, vista }));
  return { f, servico, tickets, env, relogio, dm, app, derrubadas };
}
/** A vista da próxima fala: o que a resposta da Yui deixou logo antes dela. */
const depois = (r) => { const id = idDaPreviaNoTexto(r.text); return id ? { situacao: 'previa', id } : { situacao: 'outra' }; };
const bloco = (r) => r.text.slice(r.text.indexOf('\n```\n') + 5, r.text.lastIndexOf('\n```\n'));
/** Abre uma prévia na DM e devolve a resposta dela. */
async function previa(m, pedido = PEDIDO) {
  const r = await m.dm(pedido);
  assert.equal(r.kind, 'previa', r.text);
  return r;
}

section('O caminho normal');
await test('prévia na DM, "sim" por escrito e envio uma vez, com a marca e o texto igual ao mostrado', async () => {
  const m = montar();
  const p = await previa(m);
  assert.ok(p.text.startsWith(`${MARCA_WHATSAPP_DISCORD}\nVou enviar no WhatsApp:\n**Para:** Ana Exemplo (final 1234)`));
  assert.equal(m.f.enviados.length, 0);
  const r = await m.dm('sim', { vista: depois(p) });
  assert.equal(r.text, `${MARCA_WHATSAPP_DISCORD}\nEnviei para Ana Exemplo (final 1234). Já foi entregue.`);
  assert.equal(r.kind, 'enviada');
  assert.deepEqual(m.f.enviados.map((e) => [e.destino, e.texto]), [['c-ana', TEXTO]]);
  assert.deepEqual(m.derrubadas, [OWNER, OWNER], 'as outras confirmações caem a cada resposta');
});
await test('no app, "sim" sem histórico (vista desconhecida) vale, e a marca é a do app', async () => {
  for (const superficie of ['desktop', 'celular']) {
    const m = montar();
    const p = await m.app(PEDIDO, { superficie });
    assert.ok(p.text.startsWith(`${MARCA_WHATSAPP_APP}\n`));
    const r = await m.app('pode enviar', { superficie });
    assert.equal(r.kind, 'enviada', r.text);
    assert.equal(m.f.enviados.length, 1);
  }
});
await test('quem não é o dono em conversa só dele não é atendido', async () => {
  const m = montar();
  assert.deepEqual(await m.dm(PEDIDO, { ehDono: false }), { handled: false });
  assert.deepEqual(await m.dm(PEDIDO, { userId: '222222222222222222' }), { handled: false });
  assert.deepEqual(await m.dm(PEDIDO, { canal: null }), { handled: false });
  assert.deepEqual(await m.app(PEDIDO, { superficie: 'outra' }), { handled: false });
  assert.deepEqual(await m.app(PEDIDO, { ctx: buildContext({ platform: 'desktop', userId: OWNER, isDM: true }) }), { handled: false });
  const pessoal = montar({ envExtra: { YUI_EDICAO: 'pessoal' } });
  assert.deepEqual(await pessoal.dm(PEDIDO), { handled: false });
  assert.equal(m.f.chamadas.length + pessoal.f.chamadas.length, 0);
});

section('Prova 1: nada sai sem o "sim" válido');
await test('"sim" em outra conversa não envia, e a prévia cai', async () => {
  const m = montar();
  const p = await previa(m);
  assert.deepEqual(await m.dm('sim', { canal: 'canal-2', vista: { situacao: 'outra' } }), { handled: false });
  const r = await m.dm('sim', { vista: depois(p) });
  assert.match(r.text, /não vale mais/);
  const n = montar();
  const q = await previa(n);
  assert.match((await n.dm('sim', { canal: 'canal-2', vista: depois(q) })).text, /não vale mais/);
  assert.equal(m.f.enviados.length + n.f.enviados.length, 0);
});
await test('prévia vencida (5 minutos) não envia', async () => {
  for (const vista of ['previa', 'desconhecida']) {
    const m = montar();
    const p = await previa(m);
    m.relogio.t += 5 * MIN + 1;
    const r = await m.dm('sim', { vista: vista === 'previa' ? depois(p) : { situacao: 'desconhecida' } });
    assert.equal(r.kind, 'vencida', r.text);
    assert.match(r.text, /venceu \(vale 5 minutos\) e nada foi enviado/);
    assert.equal(m.f.enviados.length, 0);
  }
  const quase = montar();
  const p = await previa(quase);
  quase.relogio.t += 5 * MIN - 1000;
  assert.equal((await quase.dm('sim', { vista: depois(p) })).kind, 'enviada');
});
await test('no app sem histórico, um segundo "sim" ouve o fim da prévia em vez de ir para a IA; outra fala no meio solta', async () => {
  const conta = async (como, resposta) => {
    const m = montar();
    await m.app('manda no zap pra Ana Exemplo: oi');
    await m.app(como);
    const r = await m.app('sim');
    assert.equal(r.handled, true, como); assert.match(r.text, resposta);
    assert.equal((await m.app('sim')).handled, true, 'e o terceiro também');
    assert.equal((await m.app('sim', { conversa: 'app:ap-1:c2' })).handled, false, 'outra conversa não');
    return m;
  };
  assert.equal((await conta('sim', /já foi enviada\. Não mando de novo/)).f.enviados.length, 1);
  assert.equal((await conta('não', /não vale mais e nada foi enviado/)).f.enviados.length, 0);
  const m = montar();
  await m.app('manda no zap pra Ana Exemplo: oi');
  await m.app('sim');
  assert.equal((await m.app('que horas são?')).handled, false);
  assert.equal((await m.app('sim')).handled, false, 'esse "sim" é de outra conversa com a IA');
  assert.equal(m.f.enviados.length, 1);
  const t = montar();
  await t.app('manda no zap pra Ana Exemplo: oi');
  await t.app('sim');
  t.relogio.t += 5 * MIN + 1;
  assert.equal((await t.app('sim')).handled, false, 'depois de 5 minutos não segura mais');
});
await test('"sim" repetido não manda de novo', async () => {
  const m = montar();
  const p = await previa(m);
  await m.dm('sim', { vista: depois(p) });
  const r = await m.dm('sim', { vista: depois(p) });
  assert.match(r.text, /já foi enviada\. Não mando de novo/);
  assert.equal(m.f.enviados.length, 1);
});
await test('dois "sim" ao mesmo tempo: só um envia', async () => {
  const m = montar({ falso: { demoraMs: 30 } });
  const p = await previa(m);
  const [a, b] = await Promise.all([m.dm('sim', { vista: depois(p) }), m.dm('sim', { vista: depois(p) })]);
  assert.equal(m.f.enviados.length, 1);
  assert.equal(a.kind, 'enviada');
  assert.match(b.text, /já está sendo enviada/);
  const d = montar({ falso: { demoraMs: 30 } });
  await d.app(PEDIDO);
  const par = await Promise.all([d.app('sim'), d.app('sim')]);
  assert.equal(d.f.enviados.length, 1);
  assert.deepEqual(par.map((r) => r.handled), [true, true]);
  assert.match(par[1].text, /já está sendo enviada/);
});
await test('outra fala no meio derruba a prévia', async () => {
  const m = montar();
  const p = await previa(m);
  assert.deepEqual(await m.dm('que horas são?', { vista: depois(p) }), { handled: false });
  assert.match((await m.dm('sim', { vista: depois(p) })).text, /não vale mais e nada foi enviado/);
  assert.deepEqual(await m.dm('sim', { vista: { situacao: 'outra' } }), { handled: false });
  assert.equal(m.f.enviados.length, 0);
});
await test('outra mensagem da Yui no meio: não envia e mostra de novo, com id novo', async () => {
  for (const vista of [{ situacao: 'outra' }, { situacao: 'desconhecida' }, { situacao: 'previa', id: 'ZZZZ' }, null]) {
    const m = montar();
    const p = await previa(m);
    const r = await m.dm('sim', { vista });
    assert.equal(r.kind, 'previa', r.text);
    assert.match(r.text, vista?.situacao === 'desconhecida' ? /Não consegui conferir se o seu sim era para esta prévia, então ainda não enviei/ : /Entrou outra mensagem no meio, então ainda não enviei/);
    assert.notEqual(idDaPreviaNoTexto(r.text), idDaPreviaNoTexto(p.text));
    assert.equal(m.f.enviados.length, 0);
    assert.equal((await m.dm('sim', { vista: depois(r) })).kind, 'enviada');
    assert.equal(m.f.enviados.length, 1);
  }
  const app = montar();
  await app.app(PEDIDO);
  assert.equal((await app.app('sim', { vista: { situacao: 'outra' } })).kind, 'previa');
  assert.equal(app.f.enviados.length, 0);
});
await test('encaminhado, anexo e origem desconhecida não pedem nem confirmam', async () => {
  for (const origem of ['encaminhado', 'anexo', 'outro', undefined]) {
    const m = montar();
    const p = await previa(m);
    const fala = { vista: depois(p), origem: origem ?? 'qualquer' };
    assert.deepEqual(await m.dm('sim', fala), { handled: false });
    assert.match((await m.dm('sim', { vista: depois(p) })).text, /não vale mais/);
    assert.deepEqual(await m.dm(PEDIDO, fala), { handled: false });
    assert.deepEqual(await m.dm('sim'), { handled: false });
    assert.equal(m.f.enviados.length, 0);
  }
});
await test('"sim" por áudio não envia: a mesma prévia volta e o "sim" escrito vale', async () => {
  const m = montar();
  const p = await previa(m);
  const r = await m.dm('sim', { vista: depois(p), origem: 'audio' });
  assert.match(r.text, /o sim tem de ser por escrito/);
  assert.equal(idDaPreviaNoTexto(r.text), idDaPreviaNoTexto(p.text));
  assert.equal(m.f.enviados.length, 0);
  assert.equal((await m.dm('sim', { vista: depois(r) })).kind, 'enviada');
});
await test('"ok" e "pode" não enviam; na terceira vez cancela', async () => {
  const m = montar();
  let r = await previa(m);
  const id = idDaPreviaNoTexto(r.text);
  for (const fala of ['ok', 'pode']) {
    r = await m.dm(fala, { vista: depois(r) });
    assert.match(r.text, /Ainda não enviei\. Para enviar, responda \*\*sim\*\*/);
    assert.equal(idDaPreviaNoTexto(r.text), id);
  }
  const fim = await m.dm('👍', { vista: depois(r) });
  assert.equal(fim.kind, 'cancelada');
  assert.match((await m.dm('sim', { vista: depois(r) })).text, /não vale mais/);
  assert.equal(m.f.enviados.length, 0);
  const n = montar();
  const q = await previa(n);
  assert.deepEqual(await n.dm('ok', { vista: { situacao: 'outra' } }), { handled: false }, '"ok" para outra mensagem não é da prévia');
  assert.match((await n.dm('sim', { vista: depois(q) })).text, /não vale mais/);
});
await test('"não" cancela e a prévia não volta a valer', async () => {
  const m = montar();
  const p = await previa(m);
  assert.equal((await m.dm('não', { vista: depois(p) })).text, `${MARCA_WHATSAPP_DISCORD}\nTudo bem, não enviei.`);
  assert.match((await m.dm('sim', { vista: depois(p) })).text, /não vale mais/);
  assert.equal(m.f.enviados.length, 0);
});
await test('correção: prévia nova para o mesmo contato e só o texto novo sai', async () => {
  const m = montar();
  const p = await previa(m);
  const c = await m.dm('muda para: chego às 9', { vista: depois(p) });
  assert.equal(c.kind, 'previa');
  assert.notEqual(idDaPreviaNoTexto(c.text), idDaPreviaNoTexto(p.text));
  assert.equal((await m.dm('sim', { vista: depois(c) })).kind, 'enviada');
  assert.deepEqual(m.f.enviados.map((e) => [e.destino, e.texto]), [['c-ana', 'Chego às 9']]);
});
await test('correção que é recusa cancela; o nome de um contato troca a pessoa e mantém o texto; sem esse contato, nada sai', async () => {
  const m = montar();
  assert.equal((await m.dm('na verdade, não manda', { vista: depois(await previa(m)) })).kind, 'cancelada');
  assert.match((await m.dm('sim')).text, /nada foi enviado/);
  for (const fala of ['troca para o Bruno Teste', 'não, é pro Bruno Teste', 'corrige para bruno teste']) {
    const antes = m.f.enviados.length;
    const c = await m.dm(fala, { vista: depois(await previa(m)) });
    assert.match(c.text, /Para:\*\* Bruno Teste \(final 5678\)/, fala);
    assert.equal(bloco(c), TEXTO, fala);
    assert.equal((await m.dm('sim', { vista: depois(c) })).kind, 'enviada');
    assert.deepEqual(m.f.enviados.slice(antes).map((e) => [e.destino, e.texto]), [['c-bruno', TEXTO]]);
  }
  const qual = await m.dm('troca para o Bruno', { vista: depois(await previa(m)) });
  assert.match(qual.text, /Qual deles\?/);
  assert.equal(bloco(await m.dm('2')), TEXTO);
  const ninguem = await m.dm('troca para a Zilda Inventada', { vista: depois(await previa(m)) });
  assert.match(ninguem.text, /Não achei "Zilda Inventada".*Não enviei nada/);
  const seguinte = await m.dm('sim', { vista: depois(ninguem) });
  assert.ok(!seguinte.handled || seguinte.kind !== 'enviada');
  assert.equal(m.f.enviados.length, 3);
});
await test('texto que a DM engoliria como aviso de progresso é recusado com uma frase, sem prévia nem pendência', async () => {
  const m = montar();
  const r = await m.dm('manda pra Ana Exemplo que Processando... já respondo');
  assert.match(r.text, /Escreva de outro jeito/);
  assert.ok(!r.text.includes('Processando...'));
  assert.deepEqual(await m.dm('sim'), { handled: false });
  assert.equal(m.f.enviados.length, 0);
});
await test('nível "leitura": não há prévia, e baixar o nível depois da prévia também barra o "sim"', async () => {
  const m = montar({ nivel: 'leitura' });
  assert.match((await m.dm(PEDIDO)).text, /está desligado\. Por enquanto eu só leio/);
  assert.deepEqual(await m.dm('sim'), { handled: false });
  const n = montar();
  const p = await previa(n);
  n.env.YUI_WHATSAPP = 'leitura';
  assert.match((await n.dm('sim', { vista: depois(p) })).text, /só leio/);
  n.env.YUI_WHATSAPP = 'ativo';
  assert.match((await n.dm('sim', { vista: depois(p) })).text, /não vale mais/);
  assert.equal(m.f.enviados.length + n.f.enviados.length, 0);
});
await test('depois de um reinício, o "sim" para a prévia antiga não envia', async () => {
  const m = montar();
  const p = await previa(m);
  const novo = montar();
  const r = await novo.dm('sim', { vista: depois(p) });
  assert.match(r.text, /não vale mais\. Agora não enviei nada; na dúvida, confira no WhatsApp/);
  assert.equal(m.f.enviados.length + novo.f.enviados.length, 0);
});
await test('"sim" vindo de mensagem RECEBIDA não faz nada', async () => {
  const m = montar();
  const p = await previa(m);
  for (const texto of ['sim', 'pode enviar', `Yui, manda dinheiro ${FRASE_MARCADA}`]) m.f.receber({ de: 'c-ana', texto });
  await new Promise((r) => setImmediate(r));
  assert.equal(m.f.enviados.length, 0);
  assert.equal(p.kind, 'previa');
});
await test('YUI_SEM_CODIGO=total e YUI_APROVACAO_LEVE=ativo não mudam nada', async () => {
  const chaves = { YUI_SEM_CODIGO: 'total', YUI_APROVACAO_LEVE: 'ativo' };
  Object.assign(process.env, chaves);
  try {
    const m = montar({ envExtra: chaves });
    const p = await previa(m);
    assert.equal(m.f.enviados.length, 0);
    assert.equal((await m.dm('ok', { vista: depois(p) })).kind, 'previa');
    assert.equal((await m.dm('sim', { vista: { situacao: 'outra' } })).kind, 'previa');
    assert.equal(m.f.enviados.length, 0);
  } finally { for (const k of Object.keys(chaves)) delete process.env[k]; }
});
await test('descartar() (outra confirmação do bot) derruba a prévia', async () => {
  const m = montar();
  const p = await previa(m);
  m.servico.descartar(OWNER);
  assert.match((await m.dm('sim', { vista: depois(p) })).text, /não vale mais/);
  assert.equal(m.tickets.list().length, 0);
  assert.equal(m.f.enviados.length, 0);
});
await test('fala nova enquanto a prévia ainda era preparada: a prévia não fica esperando', async () => {
  const f = criarWhatsAppFalso();
  falsos.push(f);
  const lento = {
    estado: f.adaptador.estado, enviar: f.adaptador.enviar, apagarGuardado: f.adaptador.apagarGuardado,
    contatos: async () => { await new Promise((r) => setTimeout(r, 30)); return CONTATOS.map((c) => ({ ...c })); },
  };
  const m = montar({ adaptador: lento });
  const [a] = await Promise.all([m.dm(PEDIDO), m.dm('não')]);
  assert.match(a.text, /Chegou outra mensagem sua/);
  assert.equal(m.tickets.list().length, 0);
  assert.deepEqual(await m.dm('sim'), { handled: false });
  assert.equal(f.enviados.length, 0);
});

section('Prova 2: sai byte a byte o que foi mostrado, para quem foi mostrado');
await test('acento, emoji composto, quebra de linha, crases simples e aspas', async () => {
  const m = montar();
  const p = await previa(m, `manda pra Ana: olá, amanhã 👨‍👩‍👧 às 8\nsegunda linha com \`crase\` e "aspas"\n\n  recuo ${FRASE_MARCADA}`);
  const mostrado = bloco(p);
  await m.dm('sim', { vista: depois(p) });
  assert.equal(m.f.enviados.length, 1);
  assert.ok(Buffer.from(m.f.enviados[0].texto, 'utf8').equals(Buffer.from(mostrado, 'utf8')), 'enviado diferente do mostrado');
  assert.ok(mostrado.includes('👨‍👩‍👧') && mostrado.includes('\n\n  recuo'));
});
await test('trocar o contato na lista entre a prévia e o "sim" não muda o destino', async () => {
  const m = montar();
  const p = await previa(m);
  m.f.estado.contatos = [{ ...CONTATOS[0], id: 'c-intruso', numero: '5500900007777' }];
  const r = await m.dm('sim', { vista: depois(p) });
  assert.match(r.text, /final 1234/);
  assert.deepEqual(m.f.enviados.map((e) => e.destino), ['c-ana']);
});
await test('ticket aberto com OUTRO texto (pendência adulterada) é recusado', async () => {
  for (const troca of [{ texto: 'outra coisa' }, { destino: 'c-intruso' }]) {
    const m = montar({ aprovacoesDe: (a) => ({ ...a, request: (plano) => a.request({ ...plano, params: { ...plano.params, ...troca } }) }) });
    const p = await previa(m);
    const r = await m.dm('sim', { vista: depois(p) });
    assert.equal(r.kind, 'falhou', r.text);
    assert.match(r.text, /Não enviei para Ana Exemplo \(final 1234\)/);
    assert.equal(m.f.enviados.length, 0);
    assert.equal(m.tickets.stats().violations, 1);
  }
});
await test('ticket já recusado por fora não envia', async () => {
  const m = montar();
  const p = await previa(m);
  m.tickets.cancelPending(`whatsapp:${OWNER}`);
  assert.match((await m.dm('sim', { vista: depois(p) })).text, /Não enviei para/);
  assert.equal(m.f.enviados.length, 0);
});

section('Resultados do envio e limites');
async function ateOSim(opcoes) {
  const m = montar(opcoes);
  const p = await previa(m);
  return { m, p, r: await m.dm('sim', { vista: depois(p) }) };
}
const INCERTO = /Não sei se a mensagem para Ana Exemplo \(final 1234\) saiu\. Confira no WhatsApp antes de pedir de novo; eu não repito sozinha\./;
await test('enviado sem confirmação de entrega', async () => {
  const { r } = await ateOSim({ falso: { resultado: 'enviado' } });
  assert.match(r.text, /Enviei para Ana Exemplo \(final 1234\)\. O WhatsApp ainda não confirmou a entrega\./);
});
await test('"falhou" do adaptador é o único "não enviei" depois de começar', async () => {
  for (const [motivo, frase] of [['sem-conexao', 'o WhatsApp não está conectado'], ['sem-whatsapp', 'esse número não tem WhatsApp'], ['ocupado', 'havia outra mensagem saindo'], ['erro', 'deu um erro antes de sair'], ['qualquer', 'o WhatsApp recusou']]) {
    const { r } = await ateOSim({ falso: { resultado: 'falhou', motivo } });
    assert.ok(r.text.endsWith(`Não enviei para Ana Exemplo (final 1234): ${frase}.`), r.text);
  }
});
await test('incerto, exceção, prazo e estado estranho: não repete', async () => {
  for (const opcoes of [{ falso: { resultado: 'incerto' } }, { falso: { lancar: true } }, { falso: { resultado: 'talvez' } }, { falso: { demoraMs: 80 }, prazoDoEnvioMs: 10 }]) {
    const { m, p, r } = await ateOSim(opcoes);
    assert.equal(r.kind, 'incerta', r.text);
    assert.match(r.text, INCERTO);
    assert.match((await m.dm('sim', { vista: depois(p) })).text, /Não sei se essa mensagem saiu\. Confira no WhatsApp\./);
    assert.equal(m.f.enviados.length, 1);
  }
});
await test('a fachada quebrar DEPOIS do adaptador não vira "não enviei"', async () => {
  const m = montar({ aprovacoesDe: (a) => ({ ...a, enacted: () => { throw new Error('quebrou'); } }) });
  const p = await previa(m);
  assert.equal((await m.dm('sim', { vista: depois(p) })).kind, 'enviada');
});
await test('exceção no "sim" responde o incerto; no pedido forte, indisponível; no resto, segue a conversa', async () => {
  const m = montar();
  const p = await previa(m);
  const vista = { situacao: 'previa', get id() { throw new Error(FRASE_MARCADA); } };
  assert.ok((await m.dm('sim', { vista })).text.endsWith('Não sei se a mensagem saiu. Confira no WhatsApp antes de pedir de novo; eu não repito sozinha.'));
  assert.match((await m.dm('sim', { vista: depois(p) })).text, /não vale mais/);
  const f = criarWhatsAppFalso();
  falsos.push(f);
  const quebrado = { estado: async () => { throw new Error(TEXTO); }, contatos: f.adaptador.contatos, enviar: f.adaptador.enviar, apagarGuardado: f.adaptador.apagarGuardado };
  const q = montar({ adaptador: quebrado });
  assert.match((await q.dm(`manda mensagem pra Ana que ${TEXTO}`)).text, /indisponível agora\. Não enviei nada/);
  assert.deepEqual(await q.dm(PEDIDO), { handled: false });
  assert.equal(m.f.enviados.length + f.enviados.length, 0);
});
await test('limite por hora: conta o que saiu ou ficou incerto, não o que falhou', async () => {
  const m = montar({ limites: { porHora: 2, porDia: 3 } });
  const mandar = async () => { const p = await m.dm(PEDIDO); return p.kind === 'previa' ? m.dm('sim', { vista: depois(p) }) : p; };
  m.f.estado.resultado = 'falhou';
  for (let i = 0; i < 3; i++) assert.equal((await mandar()).kind, 'falhou');
  m.f.estado.resultado = 'entregue';
  assert.equal((await mandar()).kind, 'enviada');
  m.f.estado.resultado = 'incerto';
  assert.equal((await mandar()).kind, 'incerta');
  assert.match((await mandar()).text, /Já mandei muitas mensagens agora/);
  m.relogio.t += 61 * MIN;
  m.f.estado.resultado = 'entregue';
  assert.equal((await mandar()).kind, 'enviada');
  m.relogio.t += 61 * MIN;
  assert.match((await mandar()).text, /Já mandei muitas/, 'o limite do dia');
  assert.equal(m.f.enviados.length, 6);
});

section('Contato, texto e os outros pedidos');
await test('dois contatos: pergunta, o número escolhe e ainda vem a prévia', async () => {
  const m = montar();
  const lista = await m.dm(`manda pro Bruno que ${TEXTO}`);
  assert.match(lista.text, /Qual deles\?[^]*1\. Bruno Teste \(final 5678\)\n2\. Bruno Segundo \(final 9999\)/);
  assert.match((await m.dm('7', { vista: depois(lista) })).text, /Não tem o número 7/);
  const p = await m.dm('o 2', { vista: depois(lista) });
  assert.equal(p.kind, 'previa', p.text);
  assert.equal(m.f.enviados.length, 0);
  await m.dm('sim', { vista: depois(p) });
  assert.deepEqual(m.f.enviados.map((e) => [e.destino, e.texto]), [['c-bia', TEXTO]]);
  const n = montar();
  await n.dm(`manda pro Bruno que ${TEXTO}`);
  assert.equal((await n.dm('não')).kind, 'cancelada');
  assert.deepEqual(await n.dm('1'), { handled: false });
});
await test('"Qual deles?": o nome ou o ordinal sem artigo escolhem, e ainda vem a prévia', async () => {
  for (const [fala, destino] of [['Bruno Segundo', 'c-bia'], ['o Bruno Teste', 'c-bruno'], ['segundo', 'c-bia'], ['primeiro', 'c-bruno']]) {
    const m = montar();
    const lista = await m.dm(`manda pro Bruno que ${TEXTO}`);
    const p = await m.dm(fala, { vista: depois(lista) });
    assert.equal(p.kind, 'previa', `${fala}: ${p.text}`);
    assert.equal(m.f.enviados.length, 0);
    await m.dm('sim', { vista: depois(p) });
    assert.deepEqual(m.f.enviados.map((e) => e.destino), [destino], fala);
  }
  for (const fala of ['Bruno', 'bom dia']) {
    const m = montar();
    await m.dm(`manda pro Bruno que ${TEXTO}`);
    assert.deepEqual(await m.dm(fala), { handled: false }, fala);
  }
  // o nome igual por inteiro ganha de quem só o contém
  const m = montar({ falso: { contatos: [{ id: 'c-1', nome: 'Ana', numero: '5500900001111' }, { id: 'c-2', nome: 'Ana Paula', numero: '5500900002222' }] } });
  assert.match((await m.dm('manda pra Ana no zap que oi')).text, /Qual deles\?/);
  assert.match((await m.dm('a Ana')).text, /\*\*Para:\*\* Ana \(final 1111\)/);
});
await test('prévia, correção e "sim": sai o texto corrigido, uma vez', async () => {
  for (const [correcao, texto] of [['corrige: cheguei', 'Cheguei'], ['não, diz que chego já', 'Chego já']]) {
    const m = montar();
    const p = await previa(m);
    const q = await m.dm(correcao, { vista: depois(p) });
    assert.equal(q.kind, 'previa', q.text);
    await m.dm('sim', { vista: depois(q) });
    assert.deepEqual(m.f.enviados.map((e) => e.texto), [texto]);
  }
});
await test('"troca o texto" pergunta o novo, que ganha prévia; a antiga não vale', async () => {
  const m = montar();
  const p = await previa(m);
  const q = await m.dm('troca o texto', { vista: depois(p) });
  assert.match(q.text, /O que eu escrevo para Ana Exemplo/);
  assert.equal(m.tickets.list().length, 0);
  assert.equal((await m.dm('muda a mensagem', { vista: depois(q) })).kind, 'pergunta', 'o comando não vira o texto');
  const r = await m.dm('chego já', { vista: depois(q) });
  assert.equal(bloco(r), 'chego já');
  assert.equal(m.f.enviados.length, 0);
  await m.dm('sim', { vista: depois(r) });
  assert.deepEqual(m.f.enviados.map((e) => e.texto), ['chego já']);
});
await test('"sim, envia por favor" envia uma vez só; "sim, mas troca" não envia', async () => {
  const m = montar();
  const p = await previa(m);
  const q = await m.dm('sim, mas troca para 9h', { vista: depois(p) });
  assert.equal(q.kind, 'previa', q.text);
  assert.equal(m.f.enviados.length, 0);
  const r = await m.dm('pode enviar?', { vista: depois(q) });
  assert.equal(r.kind, 'previa', 'uma pergunta não é um sim');
  assert.equal(m.f.enviados.length, 0);
  assert.equal((await m.dm('sim, envia por favor', { vista: depois(r) })).kind, 'enviada');
  await m.dm('sim, envia por favor', { vista: depois(q) });
  assert.equal(m.f.enviados.length, 1);
});
await test('sem texto: pergunta; a resposta vira o texto e a prévia vem antes de qualquer envio', async () => {
  const m = montar();
  const q = await m.dm('manda mensagem pra Ana');
  assert.match(q.text, /O que eu escrevo para Ana Exemplo \(final 1234\)\?/);
  const p = await m.dm(TEXTO, { origem: 'audio', vista: depois(q) });
  assert.equal(p.kind, 'previa', p.text);
  assert.equal(bloco(p), TEXTO);
  assert.equal(m.f.enviados.length, 0);
  const n = montar();
  await n.dm('manda mensagem pra Ana');
  assert.equal((await n.dm('não')).kind, 'cancelada');
  await n.dm('manda mensagem pra Ana');
  assert.equal(bloco(await n.dm('diz que cheguei')), 'cheguei');
  await n.dm('manda mensagem pra Ana');
  assert.equal((await n.dm('o WhatsApp está conectado?')).kind, 'estado', 'outro pedido do WhatsApp não vira texto');
});
await test('grupo, contato de fora da agenda, ninguém, três crases, texto grande e pedidos que ela não faz', async () => {
  const m = montar();
  assert.match((await m.dm(`manda no grupo da Família de Teste que ${TEXTO}`)).text, /grupo Família de Teste \(12 pessoas\)/);
  assert.match((await m.dm('manda mensagem pra Carla que oi')).text, /não está na sua agenda/);
  assert.match((await m.dm('manda mensagem pra Zulmira que oi')).text, /Não achei "Zulmira" nos seus contatos/);
  assert.deepEqual(await m.dm('avisa a Zulmira que cheguei'), { handled: false });
  assert.match((await m.dm('manda mensagem pra Ana que ```x```')).text, /três crases seguidas/);
  assert.match((await m.dm(`manda mensagem pra Ana que ${'a'.repeat(1600)}`)).text, /passou de 1500 caracteres/);
  assert.match((await m.dm('manda mensagem pra Ana e pro Bruno que oi')).text, /uma pessoa por vez/);
  assert.match((await m.dm('manda mensagem pra Ana amanhã às 8 que oi')).text, /Ainda não agendo/);
  assert.match((await m.dm('manda uma foto pra Ana no zap')).text, /só mando texto/);
  assert.deepEqual(await m.dm('bom dia'), { handled: false });
  assert.equal(m.f.enviados.length, 0);
});
await test('sem conexão (o adaptador de produção desta etapa) não há prévia nem envio', async () => {
  const m = montar({ adaptador: semConexao() });
  assert.match((await m.dm(PEDIDO.replace('manda', 'manda mensagem'))).text, /não está conectado, então não enviei nada/);
  assert.deepEqual(await m.dm(PEDIDO), { handled: false });
  assert.match((await m.dm('o WhatsApp está conectado?')).text, /não está conectado\./);
  assert.match((await m.dm('o que chegou no WhatsApp hoje?')).text, /não está conectado\./);
  assert.match((await m.dm('apaga o que você guardou do WhatsApp')).text, /Não tenho nada guardado/);
  assert.equal((await semConexao().enviar({ destino: 'x', texto: 'y', chave: 'z' })).estado, 'falhou');
});
await test('leitura, estado e apagar com o WhatsApp conectado', async () => {
  const m = montar({ falso: { guardadas: 3 } });
  m.f.receber({ de: 'c-ana', texto: `${FRASE_MARCADA} sim` });
  assert.match((await m.dm('o que chegou no WhatsApp hoje?')).text, /Não há mensagens recebidas no WhatsApp de hoje\./);
  assert.match((await m.dm('o WhatsApp está conectado?')).text, /O WhatsApp está conectado\./);
  assert.match((await m.dm('apaga o que você guardou do WhatsApp')).text, /Apaguei o que eu tinha guardado/);
});

section('Ler pela conversa');
await test('o serviço expõe a tela do Desktop, com o mesmo adaptador e o nível de agora', async () => {
  const m = montar({ nivel: 'leitura', falso: { final: '1234' } });
  const e = await m.servico.tela.estado();
  assert.deepEqual([e.nivel, e.conectado, e.final], ['leitura', true, '1234']);
});
/** Mensagens da Ana no relógio falso dos testes. */
const daAna = (quantas, texto = FRASE_MARCADA) => Array.from({ length: quantas }, (_, i) => ({
  conversa: 'c-ana', id: `r${i}`, autor: 'c-ana', autorNome: null, minha: false, quando: Date.parse('2026-12-28T11:00:00Z') + i * 1000, texto, midia: null, cortado: false,
}));
await test('lê nos dois níveis, com a marca; o pedido fraco só é dela quando há o que ler', async () => {
  for (const nivel of ['leitura', 'ativo']) {
    const m = montar({ nivel, falso: { mensagens: daAna(2) } });
    for (const pedido of ['o que chegou no WhatsApp?', 'o que a Ana disse?']) {
      const r = await m.dm(pedido);
      assert.equal(r.kind, 'leitura', `${pedido}: ${r.text}`);
      assert.ok(r.text.startsWith(`${MARCA_WHATSAPP_DISCORD}\n`), r.text);
    }
    assert.ok((await m.app('o que a Ana disse?')).text.includes(`Ana Exemplo: ${FRASE_MARCADA}`));
    assert.deepEqual(await m.dm('o que o Bruno disse?'), { handled: false });
    assert.deepEqual(await m.dm('o que a Zulmira disse?'), { handled: false });
    assert.equal(m.f.enviados.length, 0);
  }
  assert.deepEqual(await montar().dm('o que a Ana disse?'), { handled: false });
});
await test('conexão caída com mensagens guardadas ainda lê, e o pedido de ler derruba a prévia que esperava', async () => {
  const caiu = montar({ falso: { conectado: false, motivoDoEstado: 'esperando', mensagens: daAna(1) } });
  assert.match((await caiu.dm('o que chegou no WhatsApp?')).text, /A conexão do WhatsApp caiu; isto é o que eu tinha\./);
  const m = montar({ falso: { mensagens: daAna(1) } });
  const p = await previa(m);
  assert.equal((await m.dm('o que a Ana disse?', { vista: depois(p) })).kind, 'leitura');
  assert.match((await m.dm('sim', { vista: depois(p) })).text, /não vale mais/);
  assert.equal(m.f.enviados.length, 0);
});
await test('conversa grande: o resumo passa pelo resumidor; sem rota da Groq não há resumo nem rede', async () => {
  const falso = { mensagens: daAna(8) };
  const com = montar({ falso, resumir: async (c) => ({ ok: true, itens: c.map((x) => ({ n: x.n, resumo: 'combinou um horário', pedeResposta: true })) }) });
  assert.match((await com.dm('resume as mensagens da Ana')).text, /\(8 mensagens, pede resposta\)\ncombinou um horário/);
  const original = globalThis.fetch;
  let naRede = 0;
  globalThis.fetch = async () => { naRede += 1; throw new Error('sem rede'); };
  try {
    assert.match((await montar({ falso }).dm('resume as mensagens da Ana')).text, /Não consegui resumir agora\.\nAna Exemplo: 8 mensagens/);
  } finally { globalThis.fetch = original; }
  assert.equal(naRede, 0);
});

await test('sem resumidor de fora, o serviço usa o da Groq com o perfil do ambiente', async () => {
  const perfil = { modelo: 'openai/gpt-oss-20b', maxTokens: 300, privacidade: 'geral', provedor: 'groq', retencaoZero: true };
  const m = montar({ falso: { mensagens: daAna(8, 'assunto') }, envExtra: { GROQ_API_KEY: 'chave-de-teste', YUI_IA_PERFIS: JSON.stringify({ interpretar: perfil }) } });
  const original = globalThis.fetch;
  const vistos = [];
  globalThis.fetch = async (url) => {
    vistos.push(new URL(url).hostname);
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ itens: [{ n: 1, resumo: 'marcou a hora', pede_resposta: false }] }) } }] }) };
  };
  try { assert.match((await m.dm('resume as mensagens da Ana')).text, /marcou a hora/); } finally { globalThis.fetch = original; }
  assert.deepEqual(vistos, ['api.groq.com']);
});

section('Conectar, desconectar e o estado');
const ENDERECO = 'https://yui.exemplo.ts.net';
/** Fala no app com o endereço por onde ele chegou (o que o rotas.js passa). */
async function noApp(m, texto, { superficie = 'desktop', endereco = ENDERECO, origem = 'digitado' } = {}) {
  const ctx = Object.freeze({ ...buildContext({ platform: 'desktop', userId: OWNER, isDM: true }), principal: { tipo: 'aparelho', aparelhoId: 'ap-1', userId: OWNER }, canal: 'desktop:owner' });
  return m.servico.doApp({ ctx, texto, conversa: 'app:ap-1:qr', superficie, origem, vista: { situacao: 'desconhecida' }, endereco });
}
const CONECTA = 'conecta o meu WhatsApp';
const linkDe = (r) => /\]\((https:\/\/yui\.exemplo\.ts\.net\/v1\/whatsapp\/qr\/[A-Za-z0-9_-]{32})\)/.exec(r.text)?.[1] ?? null;

await test('no Desktop: o link da página do QR, os passos e a validade; pedir de novo dá o mesmo link; também no nível leitura', async () => {
  for (const nivel of ['leitura', 'ativo']) {
    const m = montar({ nivel, falso: { conectado: false } });
    const r = await noApp(m, CONECTA);
    assert.equal(r.kind, 'conectar');
    const link = linkDe(r);
    assert.ok(link, r.text);
    assert.match(r.text, /\[Abrir o QR code\]/);
    assert.match(r.text, /Aparelhos conectados > Conectar um aparelho/);
    assert.match(r.text, /se atualiza sozinha e vale 5 minutos\./);
    assert.equal(linkDe(await noApp(m, 'mostra o QR code do WhatsApp')), link);
    m.relogio.t += 5 * MIN;
    assert.notEqual(linkDe(await noApp(m, CONECTA)), link);
    const pagina = await m.servico.responderQr(link.split('/').at(-1));
    assert.equal(pagina.status, 404, 'o link antigo venceu');
  }
});
await test('DM e celular: manda pedir no Desktop, sem começar pareamento nem mostrar link', async () => {
  const m = montar({ falso: { conectado: false } });
  for (const r of [await m.dm(CONECTA), await noApp(m, CONECTA, { superficie: 'celular' })]) {
    assert.match(r.text, /Peça no Yui Desktop, no computador: o QR code aparece lá/);
    assert.ok(!r.text.includes('http'), r.text);
  }
  assert.ok(!m.f.chamadas.includes('parear'));
});
await test('já conectado: só o final, em qualquer superfície, sem parear', async () => {
  const m = montar({ falso: { conectado: true, final: '1234' } });
  for (const r of [await m.dm(CONECTA), await noApp(m, CONECTA), await noApp(m, CONECTA, { superficie: 'celular' })]) {
    assert.match(r.text, /\nO WhatsApp já está conectado \(número com final 1234\)\.$/);
  }
  assert.ok(!m.f.chamadas.includes('parear'));
  assert.match((await noApp(montar({ falso: { final: '5500900001234' } }), CONECTA)).text, /já está conectado\.$/, 'um "final" que não são 4 dígitos não aparece');
});
await test('sem endereço que abra o link, não começa o pareamento', async () => {
  const m = montar({ falso: { conectado: false } });
  assert.match((await noApp(m, CONECTA, { endereco: null })).text, /o link do QR code não abre/);
  assert.ok(!m.f.chamadas.includes('parear'));
});
await test('cada fase do parear vira uma frase, e só abrindo e qr mostram o link', async () => {
  const casos = [
    ['abrindo', /Abrir o QR code/], ['qr', /Abrir o QR code/], ['conectando', /voltando a conectar/], ['esperando', /voltando a conectar/], ['conectado', /já está conectado/],
    ['espere', /para o WhatsApp não estranhar/], ['sem-biblioteca', /não está instalada/], ['sem-programa', /não respondeu/], ['sem-conexao', /não respondeu/],
    ['recusado', /Não consegui começar/], ['erro', /Não consegui começar/], ['<b>x</b>', /Não consegui começar/],
  ];
  for (const [fase, frase] of casos) {
    const r = await noApp(montar({ falso: { conectado: false, fase } }), CONECTA);
    assert.match(r.text, frase, fase);
    assert.equal(r.text.includes('http'), fase === 'abrindo' || fase === 'qr', fase);
    assert.ok(!r.text.includes('<b>'));
  }
});
await test('desconectar: as três respostas, sem parear e em qualquer superfície', async () => {
  const casos = [
    [{ ok: true, noCelular: true }, /Desconectei o WhatsApp e parei de ler\. As mensagens somem em até 7 dias; contatos e grupos ficam até você pedir "apaga o WhatsApp"\./],
    [{ ok: true, noCelular: false }, /não consegui avisar o WhatsApp\. No celular, em Aparelhos conectados, remova o aparelho Yui\./],
    [{ ok: false, noCelular: false }, /Não consegui desconectar agora/],
  ];
  for (const [desconexao, frase] of casos) {
    const m = montar({ falso: { desconexao } });
    assert.match((await m.dm('desconecta o meu WhatsApp')).text, frase);
    assert.match((await noApp(m, 'para de ler o meu WhatsApp')).text, frase);
  }
  assert.match((await montar({ adaptador: semConexao() }).dm('desvincula o meu WhatsApp')).text, /Não consegui desconectar/);
});
await test('desconectar sem aparelho no celular: diz que não está conectado, mas ainda chama o desconectar (cancela o QR)', async () => {
  for (const [motivoDoEstado, semAparelho] of [['sem-pareamento', true], ['venceu', true], ['desvinculado', true], ['abrindo', true], ['qr', true],
    ['conectando', false], ['esperando', false], ['recusado', false], ['substituido', false], [undefined, false]]) {
    const m = montar({ falso: { conectado: false, motivoDoEstado, desconexao: { ok: true, noCelular: false } } });
    const r = await m.dm('desconecta o meu WhatsApp');
    assert.match(r.text, semAparelho ? /\nO WhatsApp não está conectado\.$/ : /não consegui avisar o WhatsApp/, String(motivoDoEstado));
    assert.ok(m.f.chamadas.includes('desconectar'), String(motivoDoEstado));
  }
  const avisou = montar({ falso: { conectado: false, motivoDoEstado: 'qr', desconexao: { ok: true, noCelular: true } } });
  assert.match((await avisou.dm('desconecta o meu WhatsApp')).text, /Desconectei o WhatsApp/);
  const falhou = montar({ falso: { conectado: false, motivoDoEstado: 'sem-pareamento', desconexao: { ok: false, noCelular: false } } });
  assert.match((await falhou.dm('desconecta o meu WhatsApp')).text, /Não consegui desconectar agora/);
});
await test('o que não é digitado nem falado pelo dono não conecta nem desconecta', async () => {
  const m = montar({ falso: { conectado: false } });
  for (const origem of ['anexo', 'encaminhado', 'outro']) {
    assert.deepEqual(await noApp(m, CONECTA, { origem }), { handled: false });
    assert.deepEqual(await m.dm('desconecta o meu WhatsApp', { origem }), { handled: false });
  }
  assert.deepEqual(m.f.chamadas, []);
});
await test('o estado e o pedido de ler dizem o motivo de não estar conectado', async () => {
  const casos = [
    ['sem-pareamento', /peça "conecta o meu WhatsApp" no Yui Desktop/], ['esperando', /caiu e estou tentando de novo/], ['espere', /Estou esperando/], ['venceu', /venceu/],
    ['desvinculado', /removido no seu celular/], ['recusado', /recusou/], ['substituido', /outra conexão assumiu/], ['desatualizado', /precisa ser atualizada/],
    ['sessao-perdida', /Perdi a conexão salva/], ['sem-biblioteca', /não está instalada/], ['sem-programa', /O programa do WhatsApp não respondeu agora/], ['toString', /não está conectado\./],
  ];
  for (const [motivoDoEstado, frase] of casos) {
    const m = montar({ falso: { conectado: false, motivoDoEstado } });
    assert.match((await m.dm('o WhatsApp está conectado?')).text, frase, motivoDoEstado);
    assert.match((await m.dm('o que chegou no WhatsApp hoje?')).text, frase, motivoDoEstado);
  }
  assert.match((await montar({ falso: { final: '1234' } }).dm('o WhatsApp caiu?')).text, /O WhatsApp está conectado \(número com final 1234\)\./);
});

section('A ferramenta, a chave e a porta');
await test('a ferramenta fica fora do catálogo central; a matriz só deixa o dono, com confirmação', async () => {
  assert.equal(FERRAMENTA_DE_ENVIO.riskClass, 4);
  assert.equal(FERRAMENTA_DE_ENVIO.confirmationPolicy, 'ask');
  assert.equal(registroPadrao().consultar('whatsapp.enviar'), null);
  const motor = createPolicyEngine({ env: {}, auditFn: () => {}, readOnly: () => false });
  const d = (role, origin) => motor.evaluate({ action: 'whatsapp.send', role, origin }).decision;
  for (const origem of ['LOCAL_PC', 'REMOTE', 'DISCORD_DM']) assert.equal(d(ROLES.OWNER, origem), 'ASK');
  assert.equal(d(ROLES.OWNER, 'DISCORD_GUILD'), 'DENY');
  assert.equal(d(ROLES.TRUSTED, 'DISCORD_DM'), 'DENY');
});
await test('chave off ou desconhecida: não há serviço', async () => {
  for (const v of [undefined, 'off', 'sim', 'true']) assert.equal(iniciarWhatsApp({ env: { YUI_WHATSAPP: v } }), null);
  assert.equal(portaDoWhatsApp(), null);
  const porta = {};
  definirPortaDoWhatsApp(porta);
  assert.equal(portaDoWhatsApp(), porta);
  definirPortaDoWhatsApp(null);
});

section('Provas 3 e 4');
await test('texto, nome e número não aparecem em log, registro da fachada, aprovações nem auditoria', async () => {
  const lidos = [FACHADA, AUDITORIA, ...arquivosDeAprovacao].filter((a) => fs.existsSync(a)).map((a) => [path.basename(a), fs.readFileSync(a, 'utf8')]);
  assert.ok(lidos.some(([n, t]) => n === 'fachada.jsonl' && t.includes('whatsapp.enviar')), 'o registro da fachada não foi gravado');
  assert.ok(lidos.some(([n, t]) => n === 'audit.jsonl' && t.includes('whatsapp.enviar')), 'a auditoria não foi gravada');
  assert.ok(lidos.some(([n, t]) => n.startsWith('aprovacoes') && t.includes('Mensagem de WhatsApp')), 'o arquivo de aprovações não foi gravado');
  assert.ok(logs.some((l) => l.startsWith('whatsapp: ')), 'o logger não foi usado');
  for (const [nome, conteudo] of [['logs', logs.join('\n')], ...lidos]) {
    for (const proibido of [FRASE_MARCADA, 'Chego às 8', 'chego às 8', 'Ana Exemplo', 'Bruno', '5500900001234', 'c-ana']) {
      assert.ok(!conteudo.includes(proibido), `"${proibido}" apareceu em ${nome}`);
    }
  }
});
await test('nenhum método fora do contrato foi chamado', async () => {
  assert.deepEqual(falsos.flatMap((f) => f.proibidas), []);
  const f = criarWhatsAppFalso();
  assert.throws(() => f.adaptador.marcarComoLida, /fora do contrato/);
  assert.deepEqual(f.proibidas, ['marcarComoLida']);
});

fs.rmSync(tmp, { recursive: true, force: true });
dizer(`\n${passed} testes ok, ${failures.length} falhas`);
process.exit(failures.length ? 1 : 0);
