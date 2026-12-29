// WhatsApp, a tela do Yui Desktop (/v1/desktop/whatsapp): o formato exato que o app espera, quem pode e a chave desligada.
// Só dublês: o WhatsApp falso de tests/_whatsapp-falso.js, servidor só em 127.0.0.1 e pasta temporária. Nada conecta no WhatsApp.
// Execução: node tests/test-whatsapp-tela.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-zap-tela-'));
const DONO = '111111111111111111';
Object.assign(process.env, {
  NODE_ENV: 'test', DATABASE_DIR: tmp, YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: DONO, YUI_TRUSTED_IDS: '', YUI_MEMORY_ENABLED: 'true', YUI_ALERTS: 'false', LOG_LEVEL: 'debug',
  YUI_APPROVALS_FILE: path.join(tmp, 'aprovacoes.json'), YUI_FACHADA_LOG: path.join(tmp, 'fachada.jsonl'), YUI_DESKTOP: 'ativo', YUI_DESKTOP_LOG: path.join(tmp, 'desktop.jsonl'),
  YUI_HISTORICO_COMPARTILHADO: 'false', YUI_VISION: 'off',
});
for (const k of ['YUI_WHATSAPP', 'YUI_EDICAO', 'YUI_POLICY_MODE', 'YUI_READ_ONLY', 'AI_BACKEND', 'AI_BASE_URL', 'YUI_FASE_D']) delete process.env[k];

// tudo o que for resolvido da pasta do WhatsApp fica anotado: com a chave off nada dela pode ser carregado
const carregados = [];
registerHooks({ resolve: (s, c, next) => { const r = next(s, c); if (r.url.includes('/core/whatsapp/')) carregados.push(r.url); return r; } });

const { createApiServer, parseTokens } = await import('../src/core/api/server.js');
const { ROTAS_PUBLICAS, rotaPublica } = await import('../src/core/api/acessoPublico.js');
const { PREFIXO_ACESSO } = await import('../src/core/desktop/aparelhos.js');

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`  ok   ${name}`); };

// o aparelho pareado de mentira: a plataforma vem de um cabeçalho do próprio teste
const aparelhos = {
  autenticarAparelho: (req) => ({ ok: true, principal: { tipo: 'aparelho', aparelhoId: 'ap-tela-1', userId: DONO }, aparelho: { plataforma: req.headers['x-teste-plataforma'] ?? 'windows' } }),
};
const server = createApiServer({ tokens: parseTokens(`token-do-dono-123456=${DONO}`), aparelhos });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const api = `http://127.0.0.1:${server.address().port}`;

async function pedir(metodo, rota, { plataforma, semToken = false } = {}) {
  const res = await fetch(api + rota, { method: metodo, headers: { ...(semToken ? {} : { Authorization: `Bearer ${PREFIXO_ACESSO}teste` }), ...(plataforma ? { 'x-teste-plataforma': plataforma } : {}) } });
  const cabecalhos = Object.fromEntries(res.headers);
  delete cabecalhos.date;
  const corpo = await res.text();
  return { status: res.status, cabecalhos, corpo, json: JSON.parse(corpo) };
}

const ROTAS = [
  ['GET', '/v1/desktop/whatsapp'],
  ['POST', '/v1/desktop/whatsapp/conectar'],
  ['GET', '/v1/desktop/whatsapp/qr'],
  ['POST', '/v1/desktop/whatsapp/desconectar'],
  ['POST', '/v1/desktop/whatsapp/apagar'],
];

async function comoDesconhecida(opcoes) {
  for (const [metodo, rota] of ROTAS) {
    const r = await pedir(metodo, rota, opcoes);
    const nada = await pedir(metodo, rota.replace('whatsapp', 'nada-disso'), opcoes);
    assert.deepEqual(r, nada, `${metodo} ${rota}`);
  }
}

console.log('Chave desligada');
await test('as cinco rotas respondem byte a byte como uma desconhecida e nada do WhatsApp é carregado', async () => {
  for (const v of [undefined, 'off', 'sim']) {
    if (v === undefined) delete process.env.YUI_WHATSAPP; else process.env.YUI_WHATSAPP = v;
    await comoDesconhecida();
    await comoDesconhecida({ plataforma: 'android' });
  }
  // poucos pedidos sem token: muitos travam a origem (429)
  assert.deepEqual(await pedir('GET', '/v1/desktop/whatsapp', { semToken: true }), await pedir('GET', '/v1/desktop/nada-disso', { semToken: true }));
  assert.equal((await pedir('GET', '/v1/desktop/whatsapp')).status, 404);
  assert.deepEqual(carregados, []);
});

await test('versão pessoal com a chave ligada: também é rota desconhecida e nada é carregado', async () => {
  Object.assign(process.env, { YUI_WHATSAPP: 'ativo', YUI_EDICAO: 'pessoal' });
  await comoDesconhecida();
  delete process.env.YUI_EDICAO;
  assert.deepEqual(carregados, []);
});

const { definirPortaDoWhatsApp } = await import('../src/core/whatsapp/porta.js');
const { criarTelaDoWhatsApp } = await import('../src/core/whatsapp/tela.js');
const { FASES } = await import('../src/core/whatsapp/adaptador.js');
const { TEXTOS, fraseDoEstado } = await import('../src/core/whatsapp/assistente.js');
const { criarWhatsAppFalso } = await import('./_whatsapp-falso.js');

const BITS = '10'.repeat(220) + '1';
const montar = (opcoes = {}, env = { YUI_WHATSAPP: 'ativo' }) => {
  const f = criarWhatsAppFalso(opcoes);
  const tela = criarTelaDoWhatsApp({ adaptador: f.adaptador, env });
  definirPortaDoWhatsApp({ tela });
  return { f, tela };
};
const auditoria = () => (fs.existsSync(process.env.YUI_AUDIT_FILE) ? fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8') : '');

console.log('Quem pode');
await test('sem o serviço no ar: 503 com código fixo', async () => {
  process.env.YUI_WHATSAPP = 'ativo';
  definirPortaDoWhatsApp(null);
  const r = await pedir('GET', '/v1/desktop/whatsapp');
  assert.equal(r.status, 503);
  assert.equal(r.json.error.code, 'whatsapp-indisponivel');
});

await test('celular: 403 nas cinco rotas, e o WhatsApp nem é chamado', async () => {
  process.env.YUI_WHATSAPP = 'leitura';
  const { f } = montar();
  for (const plataforma of ['android', 'ios']) {
    for (const [metodo, rota] of ROTAS) {
      const r = await pedir(metodo, rota, { plataforma });
      assert.equal(r.status, 403, `${metodo} ${rota}`);
      assert.equal(r.json.error.code, 'escopo-negado');
    }
  }
  assert.deepEqual(f.chamadas, []);
});

await test('quem decide é podeWhatsApp: um ctx sem o canal do dono é 403, mesmo com papel de dono', async () => {
  const { despacharRotaDesktop } = await import('../src/core/desktop/rotas.js');
  const { buildContext } = await import('../src/core/permissions.js');
  const { f, tela } = montar();
  const ctx = { ...buildContext({ platform: 'desktop', userId: DONO, isDM: true }), principal: { tipo: 'aparelho', aparelhoId: 'ap-tela-1', userId: DONO } };
  let status = null;
  const res = { writeHead: (n) => { status = n; }, end: () => {} };
  const rota = '/v1/desktop/whatsapp';
  await despacharRotaDesktop({ route: `GET ${rota}`, req: { method: 'GET' }, res, url: new URL(`http://x${rota}`), ctx, deps: { ligado: () => true, whatsapp: { tela } } });
  assert.equal(status, 403);
  assert.deepEqual(f.chamadas, []);
});

await test('sem token: 401; método ou caminho que não existe: 404 rota-inexistente', async () => {
  const { f } = montar();
  assert.equal((await pedir('POST', '/v1/desktop/whatsapp/apagar', { semToken: true })).status, 401);
  for (const [metodo, rota] of [['POST', '/v1/desktop/whatsapp'], ['GET', '/v1/desktop/whatsapp/conectar'], ['POST', '/v1/desktop/whatsapp/qr'], ['GET', '/v1/desktop/whatsapp/outra'], ['POST', '/v1/desktop/whatsapp/constructor']]) {
    const r = await pedir(metodo, rota);
    assert.equal(r.status, 404, `${metodo} ${rota}`);
    assert.equal(r.json.error.code, 'rota-inexistente');
  }
  assert.deepEqual(f.chamadas, []);
});

await test('as três ações passam pelo motor de políticas como do dono no aparelho; as consultas, não', async () => {
  const { actionForRoute } = await import('../src/core/security/routeGuard.js');
  const { MATRIX } = await import('../src/core/security/permissionMatrix.js');
  assert.deepEqual(ROTAS.map(([m, r]) => actionForRoute(m, r)), [null, 'desktop.whatsapp', null, 'desktop.whatsapp', 'desktop.whatsapp']);
  const { decisions, modifies } = MATRIX.get('desktop.whatsapp');
  assert.equal(modifies, false, 'o somente leitura do computador não impede o dono de desconectar ou apagar');
  assert.deepEqual(Object.keys(decisions).filter((p) => decisions[p] !== 'DENY').sort(), ['OWNER_LOCAL', 'OWNER_REMOTE']);
});
await test('nenhuma delas entra na porta pública', () => {
  for (const [metodo, rota] of ROTAS) assert.equal(rotaPublica(metodo, rota, ROTAS_PUBLICAS), false);
});

console.log('O contrato com o app');
await test('GET estado: exatamente { nivel, conectado, motivo, final, frase }, sem cache', async () => {
  process.env.YUI_WHATSAPP = 'ativo';
  montar({ conectado: true, final: '1234' });
  const r = await pedir('GET', '/v1/desktop/whatsapp');
  assert.equal(r.status, 200);
  assert.equal(r.cabecalhos['cache-control'], 'no-store');
  assert.deepEqual(r.json, { nivel: 'ativo', conectado: true, motivo: null, final: '1234', frase: 'O WhatsApp está conectado (número com final 1234).' });
  montar({ conectado: false, motivoDoEstado: 'sem-pareamento' }, { YUI_WHATSAPP: 'leitura' });
  assert.deepEqual((await pedir('GET', '/v1/desktop/whatsapp')).json, { nivel: 'leitura', conectado: false, motivo: 'sem-pareamento', final: null, frase: 'O WhatsApp não está conectado.' });
  montar({ conectado: false, motivoDoEstado: 'Texto de fora 99', final: '12345' });
  assert.deepEqual((await pedir('GET', '/v1/desktop/whatsapp')).json, { nivel: 'ativo', conectado: false, motivo: 'erro', final: null, frase: 'O WhatsApp não está conectado.' });
});

await test('POST conectar: { fase, frase }; já conectado não pareia de novo', async () => {
  const { f } = montar({ conectado: false, fase: 'abrindo' });
  const r = await pedir('POST', '/v1/desktop/whatsapp/conectar');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { fase: 'abrindo', frase: 'Preparando o QR code.' });
  assert.deepEqual(f.chamadas, ['estado', 'parear']);
  const ja = montar({ conectado: true, final: '1234' });
  assert.deepEqual((await pedir('POST', '/v1/desktop/whatsapp/conectar')).json, { fase: 'conectado', frase: 'O WhatsApp já está conectado (número com final 1234).' });
  assert.deepEqual(ja.f.chamadas, ['estado']);
  montar({ conectado: false, fase: 'inventada' });
  assert.deepEqual((await pedir('POST', '/v1/desktop/whatsapp/conectar')).json, { fase: 'erro', frase: TEXTOS.naoConectei });
  montar({ conectado: false, fase: 'espere' });
  assert.deepEqual((await pedir('POST', '/v1/desktop/whatsapp/conectar')).json, { fase: 'espere', frase: TEXTOS.espere });
});

await test('GET qr: a matriz só sai na fase qr; fora dela nem lado nem bits', async () => {
  montar({ qr: { fase: 'qr', lado: 21, bits: BITS } });
  assert.deepEqual((await pedir('GET', '/v1/desktop/whatsapp/qr')).json, { fase: 'qr', lado: 21, bits: BITS, frase: 'Leia o QR code com o celular.' });
  for (const fase of FASES.filter((x) => x !== 'qr')) {
    montar({ qr: { fase, lado: 21, bits: BITS } });
    const { json } = await pedir('GET', '/v1/desktop/whatsapp/qr');
    assert.deepEqual(Object.keys(json), ['fase', 'frase'], fase);
    if (fase === 'conectando') assert.equal(json.frase, 'Conectando ao WhatsApp...', 'vale também para quem só está reconectando, sem código');
  }
  montar({ qr: { fase: 'qr', lado: 21, bits: '101' } });
  assert.deepEqual((await pedir('GET', '/v1/desktop/whatsapp/qr')).json, { fase: 'qr', frase: 'Preparando o QR code.' });
  montar({ qr: { fase: 'conectado', final: '1234' } });
  assert.deepEqual((await pedir('GET', '/v1/desktop/whatsapp/qr')).json, { fase: 'conectado', final: '1234', frase: 'O WhatsApp está conectado (número com final 1234).' });
});

await test('POST desconectar: { ok, noCelular, frase }, com a mesma regra do assistente para quem não tem aparelho', async () => {
  const ver = async (opcoes) => { montar(opcoes); return (await pedir('POST', '/v1/desktop/whatsapp/desconectar')).json; };
  const ok = await ver({ conectado: true });
  assert.deepEqual(ok, { ok: true, noCelular: true, frase: ok.frase });
  assert.match(ok.frase, /^Desconectei o WhatsApp e parei de ler\./);
  const semAviso = { ok: true, noCelular: false };
  assert.deepEqual(await ver({ conectado: true, desconexao: semAviso }), { ok: true, noCelular: false, frase: TEXTOS.esqueci });
  for (const motivoDoEstado of ['sem-pareamento', 'venceu', 'desvinculado', 'abrindo', 'qr']) {
    assert.deepEqual(await ver({ conectado: false, motivoDoEstado, desconexao: semAviso }), { ok: true, noCelular: true, frase: TEXTOS.desconectado }, motivoDoEstado);
  }
  assert.deepEqual(await ver({ desconexao: { ok: false, noCelular: false } }), { ok: false, noCelular: false, frase: TEXTOS.naoDesconectei });
});

await test('POST apagar: { ok, frase }', async () => {
  montar({ guardadas: 3 });
  assert.deepEqual((await pedir('POST', '/v1/desktop/whatsapp/apagar')).json, { ok: true, frase: TEXTOS.apaguei });
  montar({ guardadas: 0 });
  assert.deepEqual((await pedir('POST', '/v1/desktop/whatsapp/apagar')).json, { ok: true, frase: TEXTOS.nadaGuardado });
  definirPortaDoWhatsApp({ tela: criarTelaDoWhatsApp({ adaptador: { apagarGuardado: async () => { throw new Error('x'); } }, env: {} }) });
  assert.deepEqual((await pedir('POST', '/v1/desktop/whatsapp/apagar')).json, { ok: false, frase: TEXTOS.naoApaguei });
});

await test('nenhuma frase da tela manda pedir por conversa', async () => {
  const PEDIDO = /peça|Yui Desktop|"/i;
  for (const fase of FASES) {
    const { tela } = montar({ conectado: false, motivoDoEstado: fase, fase, qr: { fase }, desconexao: { ok: true, noCelular: fase === 'erro' } });
    for (const r of [await tela.estado(), await tela.conectar(), await tela.qr(), await tela.desconectar(), await tela.apagar()]) assert.doesNotMatch(r.frase, PEDIDO, `${fase}: ${r.frase}`);
  }
  // o que a conversa diz continua como era (é o que prova que a troca é necessária)
  for (const motivo of ['sem-pareamento', 'venceu', 'desvinculado', 'sessao-perdida']) assert.match(fraseDoEstado({ motivo }), PEDIDO);
});

await test('consultas não são auditadas; as ações são, sem bits nem final, e nada disso vai para o log', async () => {
  const saida = [];
  const originais = [process.stdout.write, process.stderr.write];
  const metodos = ['log', 'info', 'warn', 'error', 'debug'];
  const doConsole = metodos.map((m) => console[m]);
  for (const s of [process.stdout, process.stderr]) s.write = (pedaco) => { saida.push(String(pedaco)); return true; };
  for (const m of metodos) console[m] = (...a) => { saida.push(a.map(String).join(' ')); };
  fs.writeFileSync(process.env.YUI_AUDIT_FILE, '');
  let depoisDasConsultas;
  try {
    montar({ conectado: false, final: '7788', qr: { fase: 'qr', lado: 21, bits: BITS, final: '7788' } });
    for (let i = 0; i < 3; i += 1) { await pedir('GET', '/v1/desktop/whatsapp/qr'); await pedir('GET', '/v1/desktop/whatsapp'); }
    depoisDasConsultas = auditoria();
    for (const [metodo, rota] of ROTAS.filter(([m]) => m === 'POST')) await pedir(metodo, rota);
  } finally {
    [process.stdout.write, process.stderr.write] = originais;
    metodos.forEach((m, i) => { console[m] = doConsole[i]; });
  }
  assert.doesNotMatch(depoisDasConsultas, /desktop\.whatsapp/);
  const linhas = auditoria().split('\n').filter((l) => l && JSON.parse(l).event === 'desktop.whatsapp');
  assert.equal(linhas.length, 3);
  for (const acao of ['conectar', 'desconectar', 'apagar']) assert.ok(linhas.some((l) => l.includes(`"${acao}"`)), acao);
  for (const texto of [auditoria(), saida.join('\n')]) {
    assert.ok(!texto.includes(BITS), 'bits');
    assert.doesNotMatch(texto, /com final|"final"/);
  }
});

server.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} testes ok`);
process.exit(0);
