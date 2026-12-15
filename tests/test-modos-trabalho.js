// Modos de Trabalho (Frente 3), lado do servidor: src/core/modos/presets.js (validador), servico.js (estado, ordens, pré-rotas), ferramenta.js e as rotas /v1/desktop/modos*.
// Só dublês: sem rede (só 127.0.0.1 deste teste), sem Discord, aprovador em memória, auditoria e estado em pasta temporária.
// Execução: npm run test:modostrabalho   (node tests/test-modos-trabalho.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-modos-'));
const DONO = '111111111111111111';
Object.assign(process.env, { DATABASE_DIR: tmp, YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: DONO, YUI_APPROVALS_FILE: '', LOG_LEVEL: 'error', YUI_DESKTOP: 'ativo', YUI_ALERTS: 'false' });
delete process.env.YUI_POLICY_MODE;

const { validarPresets, caminhoValido, urlValida, resumoDoModo, YUI_ACOES_PERMITIDAS } = await import('../src/core/modos/presets.js');
const { criarModos, alvoDoPedido, ORDEM_MS, ONLINE_MS } = await import('../src/core/modos/servico.js');
const { definicoesDoModos } = await import('../src/core/modos/ferramenta.js');
const { criarFerramentasDoServidor } = await import('../src/core/desktop/ferramentasServidor.js');
const { despacharRotaDesktop } = await import('../src/core/desktop/rotas.js');
const { buildContext, POLICY_STATES } = await import('../src/core/permissions.js');
const { createApprovalManager } = await import('../src/core/security/approvalManager.js');
const { criarAprovacoesDoDesktop } = await import('../src/core/orquestracao/desktopAprovacao.js');
const { createPolicyEngine } = await import('../src/core/security/policyEngine.js');
const { ORIGINS, MATRIX } = await import('../src/core/security/permissionMatrix.js');
const { actionForRoute } = await import('../src/core/security/routeGuard.js');

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`  ok   ${name}`); };
const linhasDaAuditoria = () => (fs.existsSync(process.env.YUI_AUDIT_FILE) ? fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8').split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l)) : []);

const ON = { YUI_MODOS_TRABALHO: 'ativo', DATABASE_DIR: tmp };
const ARQ = (nome) => path.join(tmp, `modos-${nome}.json`);
const SEGREDO_CAMINHO = 'C:\\Users\\Braga\\Segredo Pessoal\\obs64.exe';
const SEGREDO_URL = 'https://studio.exemplo-secreto.com/painel?token=ABC123';
const preset = (maquina, extra = {}) => ({
  maquina,
  modos: {
    live: { rotulo: 'Modo live', exigeConfirmacao: false, acoes: [{ tipo: 'abrir_app', caminho: SEGREDO_CAMINHO }, { tipo: 'abrir_url', url: SEGREDO_URL }, { tipo: 'volume_sistema', valor: 40 }] },
    edicao: { rotulo: 'Edição', exigeConfirmacao: true, acoes: [{ tipo: 'abrir_app', caminho: 'C:\\Program Files\\Adobe\\Premiere.lnk' }] },
    ...extra,
  },
});

console.log('Validador de presets');
await test('um arquivo certo passa e o resumo guardado só tem id, rótulo, confirmação e tipos', () => {
  const v = validarPresets(preset('orion'));
  assert.equal(v.ok, true);
  assert.deepEqual(resumoDoModo(v.valor.modos[0]), { id: 'live', rotulo: 'Modo live', exigeConfirmacao: false, tipos: ['abrir_app', 'abrir_url', 'volume_sistema'] });
  assert.ok(!JSON.stringify(v.valor.modos.map(resumoDoModo)).includes('Segredo'));
});
await test('tipos proibidos, argumentos e campos desconhecidos são recusados', () => {
  const com = (acao) => validarPresets({ maquina: 'x', modos: { m: { rotulo: 'M', exigeConfirmacao: false, acoes: [acao] } } });
  for (const tipo of ['shell', 'fechar_processo', 'comando', 'powershell', 'abrir_pasta', '']) assert.equal(com({ tipo, comando: 'dir' }).ok, false, tipo);
  assert.equal(com({ tipo: 'abrir_app', caminho: 'C:\\a\\b.exe', argumentos: '--x' }).ok, false);
  assert.equal(com({ tipo: 'abrir_app', caminho: 'C:\\a\\b.exe --x' }).ok, false);
  assert.equal(com({ tipo: 'abrir_app', caminho: 'C:\\a\\b.exe /s' }).ok, false);
  assert.equal(com({ tipo: 'abrir_app', caminho: 'C:\\a\\b.exe & calc.exe' }).ok, false);
  assert.equal(com({ tipo: 'abrir_app', caminho: 'C:\\a\\b.bat' }).ok, false);
  assert.equal(com({ tipo: 'volume_sistema', valor: 40, extra: 1 }).ok, false);
  assert.equal(com({ tipo: 'abrir_app' }).ok, false);
  assert.equal(com('abrir_app').ok, false);
  assert.equal(com({ tipo: 'yui_acao', id: 'qualquer' }).ok, false);
  assert.equal(YUI_ACOES_PERMITIDAS.length, 0);
  assert.equal(validarPresets({ ...preset('x'), extra: 1 }).ok, false);
  assert.equal(validarPresets({ maquina: 'x', modos: { m: { rotulo: 'M', exigeConfirmacao: false, acoes: [{ tipo: 'volume_sistema', valor: 1 }], sobra: 1 } } }).ok, false);
});
await test('caminho: só absoluto do Windows, .exe ou .lnk, sem .., sem rede, sem relativo', () => {
  for (const ok of ['C:\\Program Files\\OBS\\obs64.exe', 'D:/Apps/x.lnk', 'c:\\a (x86)\\Ação\\b.EXE']) assert.equal(caminhoValido(ok), true, ok);
  for (const ruim of ['obs.exe', '.\\obs.exe', '..\\obs.exe', 'C:obs.exe', '\\\\servidor\\x\\a.exe', 'C:\\a\\..\\b.exe', 'C:\\a\\b.exe.txt', 'C:\\a\\b.exe ', 'C:\\a\\"b".exe', 'C:\\a\\b.exe\u0000', '/usr/bin/x.exe', 'C:\\a\\%APPDATA%\\b.exe', `C:\\${'a'.repeat(300)}.exe`, 'C:\\a\\\\b.exe', 42, null]) assert.equal(caminhoValido(ruim), false, String(ruim));
});
await test('url: só https://, sem http:, usuário e senha, javascript:, file: nem espaço', () => {
  assert.equal(urlValida('https://studio.youtube.com/channel/x?a=1'), true);
  for (const ruim of ['http://exemplo.com', 'HTTP://exemplo.com', 'javascript:alert(1)', 'file:///C:/x', 'ftp://exemplo.com', '//exemplo.com', 'exemplo.com', 'https://u:p@exemplo.com', 'https://exemplo.com/a b', 'https://', 'https:\\\\exemplo.com', `https://exemplo.com/${'a'.repeat(2100)}`, 5]) assert.equal(urlValida(ruim), false, String(ruim).slice(0, 40));
});
await test('volume: inteiro de 0 a 100 (não aceita 101, -1, 1.5 nem texto)', () => {
  const com = (valor) => validarPresets({ maquina: 'x', modos: { m: { rotulo: 'M', exigeConfirmacao: false, acoes: [{ tipo: 'volume_sistema', valor }] } } }).ok;
  assert.equal(com(0), true); assert.equal(com(100), true);
  for (const v of [101, -1, 1.5, '40', null, NaN, true]) assert.equal(com(v), false, String(v));
});
await test('limites: 20 modos, 10 ações, ids, rótulo de 60 e tamanho do arquivo', () => {
  const modo = (n = 1) => ({ rotulo: 'M', exigeConfirmacao: false, acoes: Array.from({ length: n }, () => ({ tipo: 'volume_sistema', valor: 1 })) });
  const com = (modos) => validarPresets({ maquina: 'x', modos }).ok;
  assert.equal(com(Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`m${i}`, modo()]))), true);
  assert.equal(com(Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`m${i}`, modo()]))), false);
  assert.equal(com({ m: modo(10) }), true); assert.equal(com({ m: modo(11) }), false); assert.equal(com({ m: modo(0) }), false);
  for (const id of ['Live', 'a b', 'a.b', 'x'.repeat(33), '', '__proto__', 'constructor', 'é']) assert.equal(com(JSON.parse(`{${JSON.stringify(id)}: ${JSON.stringify(modo())}}`)), false, id);
  assert.equal(com({ ok_1: modo() }), true);
  assert.equal(validarPresets({ maquina: 'x', modos: { m: { ...modo(), rotulo: 'a'.repeat(60) } } }).ok, true);
  assert.equal(validarPresets({ maquina: 'x', modos: { m: { ...modo(), rotulo: 'a'.repeat(61) } } }).ok, false);
  assert.equal(validarPresets({ maquina: 'x', modos: { m: { ...modo(), rotulo: 'a\nb' } } }).ok, false);
  assert.equal(validarPresets({ maquina: 'x', modos: { m: { ...modo(), exigeConfirmacao: 'sim' } } }).ok, false);
  const grande = { maquina: 'x', modos: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`m${i}`, { rotulo: 'M', exigeConfirmacao: false, acoes: Array.from({ length: 10 }, () => ({ tipo: 'abrir_url', url: `https://exemplo.com/${'a'.repeat(1900)}` })) }])) };
  assert.equal(validarPresets(grande).ok, false);
  for (const lixo of [null, [], 'x', 5, { maquina: 'x' }, { modos: {} }, { maquina: 'x', modos: [] }, { maquina: 'x', modos: {} }, { maquina: 'a b', modos: { m: modo() } }]) assert.equal(validarPresets(lixo).ok, false);
});
await test('os erros nunca repetem caminho, URL nem rótulo do arquivo', () => {
  const r = validarPresets({ maquina: 'x', modos: { m: { rotulo: `${'R'.repeat(70)}SEGREDO`, exigeConfirmacao: false, acoes: [{ tipo: 'abrir_app', caminho: `${SEGREDO_CAMINHO} --x` }, { tipo: 'abrir_url', url: 'http://segredo.com' }] } } });
  assert.equal(r.ok, false);
  const texto = JSON.stringify(r.erros).toLowerCase();
  assert.ok(!texto.includes('segredo'));
});

console.log('Serviço: declarar, presença, DM e chat');
// relógio e aparelhos falsos
let t = 1_800_000_000_000;
const agora = () => t;
const lista = [{ id: 'ap-orion', nome: 'Orion', plataforma: 'windows', revogado: false }, { id: 'ap-neon', nome: 'Neon', plataforma: 'windows', revogado: false }];
const avisos = [];
let seq = 0;
const aprov = criarAprovacoesDoDesktop({ aprovacoes: createApprovalManager({ auditFn: () => {}, persistFile: null, env: {} }), avisar: async (x) => { avisos.push(x); }, gerarCodigo: () => `Q${String(++seq).padStart(3, '0')}` });
const novo = (nome, extra = {}) => criarModos({ env: ON, arquivo: ARQ(nome), agora, aparelhos: () => lista, aprovacoes: () => aprov, dono: () => DONO, ...extra });
const ctxApp = (id) => ({ ...buildContext({ platform: 'desktop', userId: DONO, isDM: true }), principal: { tipo: 'aparelho', aparelhoId: id, userId: DONO }, canal: 'desktop:owner' });
const dm = (s, texto) => s.responderNaDm({ texto, canal: 'discord_dm', ehDono: true });

await test('declarar guarda só id, rótulo, confirmação e tipos (no disco também) e audita só números', () => {
  const s = novo('a');
  const r = s.declarar({ aparelhoId: 'ap-orion', corpo: preset('orion') });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.modos.map((m) => m.id), ['live', 'edicao']);
  const disco = fs.readFileSync(ARQ('a'), 'utf8');
  for (const proibido of ['Segredo', 'exemplo-secreto', 'ABC123', 'Premiere', '"caminho"', '"url"', '"valor"']) assert.ok(!disco.includes(proibido), proibido);
  assert.deepEqual(s.listar({ aparelhoId: 'ap-orion' }).body.modos[0].tipos, ['abrir_app', 'abrir_url', 'volume_sistema']);
  assert.deepEqual(s.listar({ aparelhoId: 'ap-neon' }).body.modos, []); // cada aparelho vê só os seus
  assert.equal(novo('a').listar({ aparelhoId: 'ap-orion' }).body.modos.length, 2); // sobrevive a um reinício
  const aud = linhasDaAuditoria().filter((l) => l.event === 'desktop.modos');
  assert.ok(aud.some((l) => l.acao === 'declarar' && l.modos === 2 && l.acoes === 4));
  const bruto = JSON.stringify(aud);
  for (const proibido of ['Segredo', 'exemplo-secreto', 'ABC123', 'Premiere', 'obs64']) assert.ok(!bruto.includes(proibido), proibido);
  const ruim = s.declarar({ aparelhoId: 'ap-orion', corpo: { maquina: 'orion', modos: { x: { rotulo: 'X', exigeConfirmacao: false, acoes: [{ tipo: 'shell', cmd: 'dir' }] } } } });
  assert.equal(ruim.status, 400);
  assert.equal(s.listar({ aparelhoId: 'ap-orion' }).body.modos.length, 2); // a declaração inválida não apaga a boa
});
await test('o alvo do pedido: "modo live", "ativa o modo edição", "entra no modo X por favor"; frases comuns não casam', () => {
  assert.equal(alvoDoPedido('modo live'), 'live');
  assert.equal(alvoDoPedido('Ativa o modo Edição'), 'edicao');
  assert.equal(alvoDoPedido('Yui, entra no modo live por favor'), 'live');
  assert.equal(alvoDoPedido('coloca a gente no modo de edição'), 'edicao');
  assert.equal(alvoDoPedido('como funciona o modo live?'), null);
  assert.equal(alvoDoPedido('qual o melhor modo de ligar a luz'), null);
  assert.equal(alvoDoPedido('oi tudo bem'), null);
});

// ── rotas HTTP (o despachante real, com o serviço injetado) ──
async function chamar(metodo, rota, { env, modos, body, ctx = ctxApp('ap-orion'), ai = null } = {}) {
  const srv = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    despacharRotaDesktop({ route: `${req.method} ${url.pathname}`, req, res, url, ctx, deps: { env, ligado: () => true, modos, cache: { em: 0, valor: null }, agora: () => new Date(t), ...(ai ? { ai } : {}), memoriaLigada: () => false, montarMemoria: async () => '' } }).then((x) => { if (!x) { res.writeHead(418); res.end('{}'); } });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}${rota}`, { method: metodo, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const texto = await r.text();
    let json = null; try { json = JSON.parse(texto); } catch { /* SSE */ }
    return { status: r.status, json, texto };
  } finally { srv.close(); }
}

await test('chave off: rotas 404 e nenhuma pré-rota reconhece nada (chat, DM e ferramenta)', async () => {
  const s = criarModos({ env: { DATABASE_DIR: tmp }, arquivo: ARQ('off'), agora, aparelhos: () => lista, aprovacoes: () => aprov, dono: () => DONO });
  s.declarar({ aparelhoId: 'ap-orion', corpo: preset('orion') }); // mesmo com dados guardados
  s.buscarOrdens({ aparelhoId: 'ap-orion' });
  assert.deepEqual(s.rotearNoChat({ ctx: ctxApp('ap-orion'), texto: 'modo live' }), { handled: false });
  assert.deepEqual(dm(s, 'modo live'), { handled: false });
  assert.equal(s.pedirPelaFerramenta({ ctx: ctxApp('ap-orion'), modo: 'live' }).handled, false);
  assert.equal(s._ordens().length, 0);
  const defs = definicoesDoModos({ env: { DATABASE_DIR: tmp }, deps: { modos: s } });
  assert.equal(defs[0].disponivel(), false);
  for (const [metodo, rota] of [['GET', '/v1/desktop/modos'], ['GET', '/v1/desktop/modos/ordens'], ['POST', '/v1/desktop/modos/declarar'], ['POST', '/v1/desktop/modos/resultado']]) {
    const r = await chamar(metodo, rota, { env: { DATABASE_DIR: tmp }, modos: s, body: metodo === 'POST' ? preset('orion') : undefined });
    assert.equal(r.status, 404, rota); assert.equal(r.json.error.code, 'modos-desligados');
  }
  // o chat do Desktop com a chave off segue para a IA de sempre (nenhuma ordem, nenhum yui_modo)
  const c = await chamar('POST', '/v1/desktop/chat/completions', { env: { DATABASE_DIR: tmp, YUI_DESKTOP: 'ativo' }, modos: { rotearNoChat: () => { throw new Error('não podia ser chamado'); } }, body: { model: 'yui', messages: [{ role: 'user', content: 'modo live' }] }, ai: { chatTurn: async () => ({ text: 'Oi.', researched: false }) } });
  assert.equal(c.status, 200); assert.equal(c.json.yui_modo, undefined);
});

await test('chat do Desktop: o alvo é o aparelho que pediu; a ordem vem na hora e não sai de novo no polling', () => {
  const s = novo('chat');
  s.declarar({ aparelhoId: 'ap-orion', corpo: preset('orion') });
  s.declarar({ aparelhoId: 'ap-neon', corpo: preset('neon') });
  const r = s.rotearNoChat({ ctx: ctxApp('ap-neon'), texto: 'ativa o modo live' });
  assert.equal(r.handled, true);
  assert.equal(r.ordem.aparelho, 'ap-neon'); assert.equal(r.ordem.modoId, 'live');
  assert.equal(Date.parse(r.ordem.expiraEm) - Date.parse(r.ordem.criadoEm), ORDEM_MS);
  assert.deepEqual(s.buscarOrdens({ aparelhoId: 'ap-neon' }).body.ordens, []); // já entregue no chat
  assert.deepEqual(s.buscarOrdens({ aparelhoId: 'ap-orion' }).body.ordens, []); // e nada para o outro PC
  assert.equal(s.rotearNoChat({ ctx: ctxApp('ap-neon'), texto: 'modo que não existe' }).handled, false);
  assert.equal(s.rotearNoChat({ ctx: { ...ctxApp('ap-neon'), role: 'MEMBER' }, texto: 'modo live' }).handled, false);
  const so = novo('chat2'); so.declarar({ aparelhoId: 'ap-orion', corpo: preset('orion') });
  const outro = so.rotearNoChat({ ctx: ctxApp('ap-neon'), texto: 'modo live' }); // o Neon não declarou nada: não decide por ele
  assert.equal(outro.handled, true); assert.equal(outro.ordem, undefined);
  assert.equal(so._ordens().length, 0);
});

await test('DM com 1 Desktop online com o modo: vai para ele; a ordem sai UMA vez no polling', () => {
  const s = novo('dm1');
  s.declarar({ aparelhoId: 'ap-orion', corpo: preset('orion') });
  s.declarar({ aparelhoId: 'ap-neon', corpo: { maquina: 'neon', modos: { escrita: { rotulo: 'Escrita', exigeConfirmacao: false, acoes: [{ tipo: 'volume_sistema', valor: 10 }] } } } });
  const r = dm(s, 'ativa o modo live');
  assert.equal(r.handled, true); assert.match(r.text, /Pedi ao PC orion/i);
  const a = s.buscarOrdens({ aparelhoId: 'ap-orion' }).body.ordens;
  assert.equal(a.length, 1); assert.equal(a[0].aparelho, 'ap-orion'); assert.equal(a[0].modoId, 'live');
  assert.deepEqual(s.buscarOrdens({ aparelhoId: 'ap-orion' }).body.ordens, []); // 2ª leitura: nada
  assert.deepEqual(s.buscarOrdens({ aparelhoId: 'ap-orion' }).body.ordens, []); // reconexão: nada
  assert.deepEqual(s.buscarOrdens({ aparelhoId: 'ap-neon' }).body.ordens, []);
});
await test('DM com 2 ou mais online com o mesmo modo: pergunta qual PC (não chuta) e a resposta curta resolve; "no neon" já decide', () => {
  const s = novo('dm2');
  s.declarar({ aparelhoId: 'ap-orion', corpo: preset('orion') });
  s.declarar({ aparelhoId: 'ap-neon', corpo: preset('neon') });
  const p = dm(s, 'modo live');
  assert.match(p.text, /Em qual PC/); assert.match(p.text, /orion/); assert.match(p.text, /neon/);
  assert.deepEqual(s.buscarOrdens({ aparelhoId: 'ap-orion' }).body.ordens, []);
  assert.deepEqual(s.buscarOrdens({ aparelhoId: 'ap-neon' }).body.ordens, []);
  assert.equal(dm(s, 'bom dia').handled, false); // outra conversa segue normal
  const r = dm(s, 'no neon');
  assert.match(r.text, /Pedi ao PC neon/);
  assert.equal(s.buscarOrdens({ aparelhoId: 'ap-neon' }).body.ordens.length, 1);
  assert.equal(s.buscarOrdens({ aparelhoId: 'ap-orion' }).body.ordens.length, 0);
  const d = dm(s, 'ativa o modo live no orion');
  assert.match(d.text, /Pedi ao PC orion/);
  assert.equal(s.buscarOrdens({ aparelhoId: 'ap-orion' }).body.ordens.length, 1);
  dm(s, 'modo live'); t += 3 * 60_000; // a pergunta vence
  assert.equal(dm(s, 'orion').handled, false);
});
await test('DM com 0 Desktops online: aviso explícito de que nenhum Desktop está disponível, sem ordem', () => {
  const s = novo('dm0');
  s.declarar({ aparelhoId: 'ap-orion', corpo: preset('orion') });
  t += ONLINE_MS + 1_000; // ninguém busca ordens há mais de 45 s
  const r = dm(s, 'ativa o modo live');
  assert.equal(r.handled, true); assert.match(r.text, /Nenhum Desktop está disponível agora/);
  assert.equal(s._ordens().length, 0);
  s.buscarOrdens({ aparelhoId: 'ap-orion' }); // voltou
  assert.match(dm(s, 'ativa o modo live').text, /Pedi ao PC orion/);
  const revogada = novo('dm0b', { aparelhos: () => lista.map((a) => ({ ...a, revogado: a.id === 'ap-orion' })) });
  revogada.declarar({ aparelhoId: 'ap-neon', corpo: preset('neon') });
  assert.equal(dm(revogada, 'modo live').handled, true);
  assert.equal(dm(novo('dmvazio'), 'modo live').handled, false); // ninguém declarou nada: segue a conversa
});
await test('só o dono, só pela DM: outro canal, não-dono e frase comum não pedem nada', () => {
  const s = novo('dmcanal');
  s.declarar({ aparelhoId: 'ap-orion', corpo: preset('orion') });
  assert.equal(s.responderNaDm({ texto: 'modo live', canal: 'discord_guild', ehDono: true }).handled, false);
  assert.equal(s.responderNaDm({ texto: 'modo live', canal: 'discord_dm', ehDono: false }).handled, false);
  assert.equal(dm(s, 'quero saber como funciona o modo live').handled, false);
  assert.equal(s._ordens().length, 0);
});

const ult = async () => { await new Promise((r) => setImmediate(r)); return avisos.at(-1); };
await test('confirmação: exigeConfirmacao só vira ordem depois do "sim CÓDIGO"; negado não vira; uso único', async () => {
  const s = novo('conf');
  s.declarar({ aparelhoId: 'ap-orion', corpo: preset('orion') });
  const ctx = ctxApp('ap-orion');
  const r = s.rotearNoChat({ ctx, texto: 'modo edição' });
  assert.equal(r.handled, true); assert.equal(r.ordem, undefined); assert.match(r.text, /confirmação/);
  assert.ok(!/Q\d{3}/.test(r.text)); // o código vai só pela DM
  assert.match((await ult()), /ATIVAR O MODO DE TRABALHO/); assert.match((await ult()), /Q\d{3}/);
  assert.ok(!(await ult()).includes('Premiere'));
  assert.equal(s._ordens().length, 0);
  assert.deepEqual(s.buscarOrdens({ aparelhoId: 'ap-orion' }).body.ordens, []); // sem aprovar, nada sai
  assert.match(s.rotearNoChat({ ctx, texto: 'modo edição' }).text, /Ainda aguardo/);
  const cod = /Q\d{3}/.exec(await ult())[0];
  assert.equal(aprov.responder({ texto: `sim ${cod}`, canal: 'discord_dm', ehDono: true }).decisao, 'aprovada');
  const o = s.buscarOrdens({ aparelhoId: 'ap-orion' }).body.ordens;
  assert.equal(o.length, 1); assert.equal(o[0].modoId, 'edicao');
  assert.deepEqual(s.buscarOrdens({ aparelhoId: 'ap-orion' }).body.ordens, []);
  // negado (passados os 2 minutos da ordem anterior)
  t += ORDEM_MS + 1_000; s.buscarOrdens({ aparelhoId: 'ap-orion' });
  s.rotearNoChat({ ctx, texto: 'modo edição' });
  const cod2 = /Q\d{3}/.exec(await ult())[0];
  assert.equal(aprov.responder({ texto: `não ${cod2}`, canal: 'discord_dm', ehDono: true }).decisao, 'negada');
  assert.deepEqual(s.buscarOrdens({ aparelhoId: 'ap-orion' }).body.ordens, []);
  assert.ok(linhasDaAuditoria().some((l) => l.acao === 'aprovacao_encerrada' && l.estado === 'negada'));
  t += 1_000;
  // pela DM com um só PC: o texto manda responder "sim CÓDIGO"
  const viaDm = dm(s, 'ativa o modo edição');
  assert.match(viaDm.text, /sim Q\d{3}/);
  const cod3 = /Q\d{3}/.exec(viaDm.text)[0];
  aprov.responder({ texto: `sim ${cod3}`, canal: 'discord_dm', ehDono: true });
  assert.equal(s.buscarOrdens({ aparelhoId: 'ap-orion' }).body.ordens.length, 1);
  assert.equal(aprov.responder({ texto: `sim ${cod3}`, canal: 'discord_dm', ehDono: true }).handled, false); // uso único: o código já foi usado
});
await test('sem como avisar a DM, a confirmação não vira ordem', () => {
  const sem = criarAprovacoesDoDesktop({ aprovacoes: createApprovalManager({ auditFn: () => {}, persistFile: null, env: {} }) });
  const s = novo('semdm', { aprovacoes: () => sem });
  s.declarar({ aparelhoId: 'ap-orion', corpo: preset('orion') });
  const r = s.rotearNoChat({ ctx: ctxApp('ap-orion'), texto: 'modo edição' });
  assert.match(r.text, /não ativei/); assert.equal(s._ordens().length, 0);
});

await test('a ordem nasce na APROVAÇÃO: aprovada 1 min 50 s depois do pedido, vale 2 minutos a partir dali (e não do pedido nem do polling)', async () => {
  const s = novo('nasce');
  s.declarar({ aparelhoId: 'ap-orion', corpo: preset('orion') });
  s.rotearNoChat({ ctx: ctxApp('ap-orion'), texto: 'modo edição' });
  const cod = /Q\d{3}/.exec(await ult())[0];
  t += 110_000; s.buscarOrdens({ aparelhoId: 'ap-orion' }); // 1 min 50 s depois: ainda sem aprovar, nada nasceu
  assert.equal(s._ordens().length, 0);
  const aprovadaEm = t;
  assert.equal(aprov.responder({ texto: `sim ${cod}`, canal: 'discord_dm', ehDono: true }).decisao, 'aprovada');
  t += 15_000; // o Desktop só busca 15 s depois do "sim"
  const o = s.buscarOrdens({ aparelhoId: 'ap-orion' }).body.ordens[0];
  assert.equal(Date.parse(o.criadoEm), aprovadaEm); // nasceu no "sim", não no pedido (110 s antes) nem no polling (15 s depois)
  assert.equal(Date.parse(o.expiraEm), aprovadaEm + ORDEM_MS);
  t = aprovadaEm + ORDEM_MS - 1_000; // 1 s antes do fim: ainda vale, e o resultado é aceito
  assert.equal(s.resultado({ aparelhoId: 'ap-orion', corpo: { ordemId: o.id, ok: true, executadas: 1 } }).status, 200);
  // aprovada e NÃO buscada: vence 2 min depois da aprovação, com a expiração na auditoria
  t += 5_000;
  s.rotearNoChat({ ctx: ctxApp('ap-orion'), texto: 'modo edição' });
  const cod2 = /Q\d{3}/.exec(await ult())[0];
  const aprovada2 = t; aprov.responder({ texto: `sim ${cod2}`, canal: 'discord_dm', ehDono: true });
  t = aprovada2 + ORDEM_MS + 1_000;
  assert.deepEqual(s.buscarOrdens({ aparelhoId: 'ap-orion' }).body.ordens, []);
  assert.equal(s._ordens().filter((x) => x.estado === 'expirada').length >= 1, true);
});
await test('a ordem expira em 2 minutos sem ser buscada: some do polling e a expiração vai para a auditoria', () => {
  const s = novo('exp');
  s.declarar({ aparelhoId: 'ap-orion', corpo: preset('orion') });
  dm(s, 'modo live');
  const id = s._ordens()[0].id;
  t += ORDEM_MS + 1;
  assert.deepEqual(s.buscarOrdens({ aparelhoId: 'ap-orion' }).body.ordens, []);
  assert.equal(s._ordens().find((o) => o.id === id).estado, 'expirada');
  const e = linhasDaAuditoria().filter((l) => l.acao === 'ordem_expirada' && l.ordem === id);
  assert.equal(e.length, 1);
  s.varrer(); assert.equal(linhasDaAuditoria().filter((l) => l.acao === 'ordem_expirada' && l.ordem === id).length, 1); // registra uma vez só
  assert.equal(s.resultado({ aparelhoId: 'ap-orion', corpo: { ordemId: id, ok: true, executadas: 1 } }).status, 410);
});

console.log('Resultado');
await test('resultado: só do próprio aparelho, da ordem entregue, dentro do prazo e uma vez; ordem de outro aparelho = como se não existisse', () => {
  const s = novo('res');
  s.declarar({ aparelhoId: 'ap-orion', corpo: preset('orion') });
  s.declarar({ aparelhoId: 'ap-neon', corpo: preset('neon') });
  dm(s, 'ativa o modo live no orion');
  const id = s._ordens()[0].id;
  assert.equal(s.resultado({ aparelhoId: 'ap-orion', corpo: { ordemId: id, ok: true, executadas: 3 } }).status, 409); // ainda não entregue
  s.buscarOrdens({ aparelhoId: 'ap-orion' });
  const alheio = s.resultado({ aparelhoId: 'ap-neon', corpo: { ordemId: id, ok: true, executadas: 3 } });
  const nenhuma = s.resultado({ aparelhoId: 'ap-neon', corpo: { ordemId: 'a'.repeat(32), ok: true, executadas: 3 } });
  assert.equal(alheio.status, 404); assert.deepEqual(alheio.body, nenhuma.body);
  assert.equal(s._ordens().find((o) => o.id === id).estado, 'entregue'); // o aparelho errado não conclui nada
  for (const corpo of [{}, { ordemId: 'x', ok: true, executadas: 1 }, { ordemId: id, ok: 'sim', executadas: 1 }, { ordemId: id, ok: true, executadas: 11 }, { ordemId: id, ok: true, executadas: 1.5 }, { ordemId: id, ok: true, executadas: 1, erro: 'C:\\Users\\Braga\\x.exe falhou' }, { ordemId: id, ok: true, executadas: 1, extra: 1 }]) assert.equal(s.resultado({ aparelhoId: 'ap-orion', corpo }).status, 400, JSON.stringify(corpo));
  assert.equal(s.resultado({ aparelhoId: 'ap-orion', corpo: { ordemId: id, ok: false, executadas: 1, erro: 'app-nao-achado' } }).status, 200);
  assert.equal(s.resultado({ aparelhoId: 'ap-orion', corpo: { ordemId: id, ok: true, executadas: 3 } }).status, 409); // uma vez só
  dm(s, 'ativa o modo live no orion'); const id2 = s._ordens().find((o) => o.estado === 'emitida').id;
  s.buscarOrdens({ aparelhoId: 'ap-orion' }); t += ORDEM_MS + 1;
  assert.equal(s.resultado({ aparelhoId: 'ap-orion', corpo: { ordemId: id2, ok: true, executadas: 3 } }).status, 410); // vencida
});
await test('a auditoria de tudo isto não tem caminho, URL, token nem texto de erro livre', () => {
  const bruto = JSON.stringify(linhasDaAuditoria().filter((l) => l.event === 'desktop.modos'));
  assert.ok(bruto.length > 200);
  for (const proibido of ['Segredo', 'exemplo-secreto', 'ABC123', 'Premiere', 'obs64', 'C:\\\\', 'https://', 'Braga']) assert.ok(!bruto.includes(proibido), proibido);
  assert.ok(linhasDaAuditoria().some((l) => l.acao === 'resultado' && l.erro === 'app-nao-achado'));
});

console.log('Política desktop.modos');
await test('desktop.modos: o dono na DM e o Desktop pareado passam; servidor, terceiros e contexto desconhecido são negados (falha fechada)', () => {
  const e = createPolicyEngine({ env: {}, readOnly: () => false, auditFn: () => {} });
  const d = (role, origin, guildAdmin = false) => e.evaluate({ action: 'desktop.modos', role, origin, guildAdmin }).decision;
  assert.equal(d('OWNER', ORIGINS.DISCORD_DM), POLICY_STATES.AUTO);
  assert.equal(d('OWNER', ORIGINS.REMOTE), POLICY_STATES.AUTO); // o Desktop pareado chega como remoto
  assert.equal(d('OWNER', ORIGINS.LOCAL_PC), POLICY_STATES.AUTO);
  assert.equal(d('OWNER', ORIGINS.DISCORD_GUILD, true), POLICY_STATES.DENY); // canal de servidor, mesmo dono administrador
  assert.equal(d('OWNER', ORIGINS.DISCORD_GUILD, false), POLICY_STATES.DENY);
  for (const role of ['MEMBER', 'TRUSTED', 'GUEST', 'BLOCKED', 'qualquer', undefined, null]) for (const origin of [ORIGINS.DISCORD_DM, ORIGINS.REMOTE, ORIGINS.LOCAL_PC, ORIGINS.DISCORD_GUILD]) assert.equal(d(role, origin), 'DENY', `${role}/${origin}`);
  assert.equal(d('OWNER', 'origem-desconhecida'), POLICY_STATES.DENY);
  assert.equal(d('OWNER', undefined), POLICY_STATES.DENY);
  assert.equal(e.evaluate({ action: 'desktop.modo_inventado', role: 'OWNER', origin: ORIGINS.DISCORD_DM }).decision, POLICY_STATES.DENY);
  assert.equal(MATRIX.get('desktop.modos').modifies, true);
  assert.equal(createPolicyEngine({ env: {}, readOnly: () => true, auditFn: () => {} }).evaluate({ action: 'desktop.modos', role: 'OWNER', origin: ORIGINS.DISCORD_DM }).decision, POLICY_STATES.DENY); // somente leitura
});
await test('as rotas /v1/desktop/modos* usam a ação desktop.modos (o guarda de rotas as avalia por ela)', () => {
  for (const [m, p] of [['GET', '/v1/desktop/modos'], ['GET', '/v1/desktop/modos/ordens'], ['POST', '/v1/desktop/modos/declarar'], ['POST', '/v1/desktop/modos/resultado']]) assert.equal(actionForRoute(m, p), 'desktop.modos', `${m} ${p}`);
  assert.equal(actionForRoute('DELETE', '/v1/desktop/modos'), null);
});
await test('a ferramenta da IA usa a ação desktop.modos', () => {
  assert.equal(definicoesDoModos({ env: ON, deps: { modos: novo('acao') } })[0].acao, 'desktop.modos');
});

console.log('Rotas HTTP e ferramenta da IA');
await test('rotas: declarar, listar, ordens e resultado pelo aparelho; o dono só; ordens e resultado de outro aparelho recusados', async () => {
  const s = novo('http');
  const orion = { env: ON, modos: s };
  assert.equal((await chamar('POST', '/v1/desktop/modos/declarar', { ...orion, body: preset('orion') })).status, 200);
  assert.equal((await chamar('POST', '/v1/desktop/modos/declarar', { ...orion, body: { maquina: 'x', modos: { m: { rotulo: 'M', exigeConfirmacao: false, acoes: [{ tipo: 'abrir_url', url: 'http://x.com' }] } } } })).status, 400);
  const l = await chamar('GET', '/v1/desktop/modos', orion);
  assert.equal(l.json.modos.length, 2); assert.ok(!l.texto.includes('Segredo'));
  assert.equal((await chamar('GET', '/v1/desktop/modos/declarar', orion)).status, 405);
  assert.equal((await chamar('POST', '/v1/desktop/modos/ordens', orion)).status, 405);
  assert.equal((await chamar('GET', '/v1/desktop/modos/outra', orion)).status, 404);
  assert.equal((await chamar('GET', '/v1/desktop/modos', { ...orion, ctx: { ...ctxApp('ap-orion'), role: 'MEMBER' } })).status, 403);
  dm(s, 'modo live');
  const o = await chamar('GET', '/v1/desktop/modos/ordens', orion);
  assert.equal(o.json.ordens.length, 1);
  assert.equal((await chamar('GET', '/v1/desktop/modos/ordens', orion)).json.ordens.length, 0);
  const id = o.json.ordens[0].id;
  assert.equal((await chamar('POST', '/v1/desktop/modos/resultado', { ...orion, ctx: ctxApp('ap-neon'), body: { ordemId: id, ok: true, executadas: 3 } })).status, 404);
  assert.equal((await chamar('POST', '/v1/desktop/modos/resultado', { ...orion, body: { ordemId: id, ok: true, executadas: 3 } })).status, 200);
});
await test('chat do Desktop pela rota: a ordem vem em yui_modo, no JSON e no SSE, sem chamar a IA', async () => {
  const s = novo('http2');
  s.declarar({ aparelhoId: 'ap-orion', corpo: preset('orion') });
  const ia = { chatTurn: async () => { throw new Error('a IA não devia ser chamada'); } };
  const env = { ...ON, YUI_DESKTOP: 'ativo' };
  const r = await chamar('POST', '/v1/desktop/chat/completions', { env, modos: s, ai: ia, body: { model: 'yui', messages: [{ role: 'user', content: 'ativa o modo live' }] } });
  assert.equal(r.status, 200); assert.equal(r.json.yui_modo.ordem.modoId, 'live'); assert.match(r.json.choices[0].message.content, /ativando/i);
  const sse = await chamar('POST', '/v1/desktop/chat/completions', { env, modos: s, ai: ia, body: { model: 'yui', stream: true, messages: [{ role: 'user', content: 'modo live' }] } });
  assert.match(sse.texto, /\[DONE\]/);
  assert.equal(s._ordens().filter((o) => o.estado === 'entregue').length, 1); // a 2ª pergunta bate na ordem que já está em andamento (sem ordem nova)
});
await test('ferramenta da IA: o esquema tem enum só com os ids declarados; id fora da lista é recusado e nada executa', async () => {
  const s = novo('ia');
  s.declarar({ aparelhoId: 'ap-orion', corpo: preset('orion') });
  s.declarar({ aparelhoId: 'ap-neon', corpo: preset('neon') });
  const f = criarFerramentasDoServidor({ env: ON, deps: { modosDeps: { modos: s }, aprovacoes: () => aprov } });
  assert.ok(f.nomes().includes('yui_modo_trabalho'));
  const ctx = ctxApp('ap-orion');
  const def = f.listar(ctx).find((x) => x.function.name === 'yui_modo_trabalho');
  assert.deepEqual([...def.function.parameters.properties.modo.enum].sort(), ['edicao', 'live']);
  assert.deepEqual([...def.function.parameters.properties.maquina.enum].sort(), ['neon', 'orion']);
  assert.equal(JSON.stringify(def).includes('Segredo'), false);
  const ofertadas = new Set(['yui_modo_trabalho']);
  const ruim = await f.executar({ ctx, nome: 'yui_modo_trabalho', argumentos: { modo: 'C:\\Windows\\cmd.exe' }, oferecidas: ofertadas });
  assert.match(ruim.conteudo, /não está declarado/); assert.equal(s._ordens().length, 0);
  const bom = await f.executar({ ctx, nome: 'yui_modo_trabalho', argumentos: { modo: 'live' }, oferecidas: ofertadas });
  assert.equal(bom.decisao, 'allow'); assert.equal(s._ordens().length, 1); assert.equal(s._ordens()[0].aparelho, 'ap-orion');
  const desligada = criarFerramentasDoServidor({ env: { DATABASE_DIR: tmp }, deps: { modosDeps: { modos: s }, aprovacoes: () => aprov } });
  assert.equal(desligada.listar(ctx).some((x) => x.function.name === 'yui_modo_trabalho'), false);
});
await test('o módulo de modos não importa nada do Discord', () => {
  for (const f of ['src/core/modos/presets.js', 'src/core/modos/servico.js', 'src/core/modos/ferramenta.js']) {
    const src = fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    assert.ok(!/from ['"][^'"]*(discord|handlers)[^'"]*['"]/.test(src), f);
  }
});

console.log(`\n${passed} testes passaram.`);
process.exit(0);
