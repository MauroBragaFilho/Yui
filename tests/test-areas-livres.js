// A PASTA SEGURA do Yui Desktop (src/core/orquestracao/areasLivres.js, o cofre do painel e desktopAutorizar.areasLivres): as áreas livres onde o agente do app mexe sem perguntar.
//  A. o validador puro: aceita pasta de projeto; recusa raiz, pasta pessoal e acima, AppData, Windows/Program Files, a pasta da Yui, o fork, segredos/banco e rede; várias de uma vez; dedup;
//  B. pasta que não existe é mantida e avisada; atalho/junção que aponta para lugar recusado é recusado (só onde dá para criar sem administrador);
//  C. o cofre: salvar com entrada recusada falha com mensagem em português; o valor salvo vai normalizado; vazio volta ao .env;
//  D. o uso: areasLivres(env) descarta em silêncio o que foi recusado (.env editado à mão) e o comportamento de antes para área válida segue igual;
//  E. a rota do app (GET /v1/admin/desktop/areas-livres): só o dono, com `areas`, `inexistentes` e `padrao`.
// Só pastas temporárias; nada do computador do dono é alterado. Execução: npm run test:areaslivres   (node tests/test-areas-livres.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-areas-livres-'));
// Pasta de trabalho FORA do AppData (a temporária do Windows fica nele e seria recusada): dentro da árvore do teste, com a "raiz da Yui" falsa.
const base = fs.mkdtempSync(path.join(process.cwd(), '.tmp-areas-livres-'));
const ARQ = path.join(tmp, 'secrets', 'painel-config.json');
Object.assign(process.env, {
  DATABASE_DIR: path.join(tmp, 'db'), YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: '111', YUI_MEMORY_ENABLED: 'false', YUI_ALERTS: 'false', LOG_LEVEL: 'error',
  YUI_PAINEL_CONFIG_FILE: ARQ, YUI_POLICY_MODE: 'observe', YUI_PAINEL_CONFIG_DPAPI: 'false',
});
delete process.env.YUI_PAINEL_CONFIG_EDIT;
fs.mkdirSync(path.join(tmp, 'db'), { recursive: true });
const fim = () => { fs.rmSync(tmp, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true }); };
process.on('exit', fim);

const { conferirAreas, mensagemDeRecusa } = await import('../src/core/orquestracao/areasLivres.js');
const dk = await import('../src/core/orquestracao/desktopAutorizar.js');
const cfg = await import('../src/core/painelConfig.js');
const { createApiServer, parseTokens } = await import('../src/core/api/server.js');
const CHAVE = 'YUI_DESKTOP_AREAS_LIVRES';
delete process.env[CHAVE];

let passed = 0;
const failures = [];
const test = async (name, fn) => {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (err) { failures.push(name); console.log(`  FALHA ${name}\n        ${String(err?.stack ?? err).split('\n').slice(0, 6).join('\n        ')}`); }
};
const section = (t) => console.log(`\n${t}`);

// A Yui falsa, o fork e a casa fictícia: o teste não depende da máquina.
const YUI = 'E:/Yui-teste'; const CASA = 'C:/Users/dono';
const env = { USERPROFILE: CASA, YUI_DESKTOP_BLOQUEADOS: '' };
const conferir = (valor, extra = {}) => conferirAreas(valor, { env, raiz: YUI, existe: () => false, ...extra });
const recusa = (caminho) => { const r = conferir(caminho); assert.equal(r.ok, false, `deveria recusar ${caminho}`); assert.equal(r.aceitas.length, 0); return r.recusadas[0].motivo; };

section('A. O validador');
await test('aceita uma pasta de projetos normal e normaliza as barras', () => {
  const r = conferir('D:\\Projetos\\');
  assert.deepEqual(r, { ok: true, aceitas: ['D:/Projetos'], recusadas: [], inexistentes: ['D:/Projetos'] });
  assert.deepEqual(conferir('/home/dono/projetos').aceitas, ['/home/dono/projetos']);
});
await test('recusa a raiz de uma unidade', () => {
  for (const p of ['D:\\', 'D:/', '/']) assert.match(recusa(p), /raiz/, p);
});
await test('recusa a pasta pessoal e as que ficam acima dela', () => {
  for (const p of [CASA, 'C:/Users', 'C:/Users/outro']) assert.match(recusa(p), /pessoal/, p);
  assert.equal(conferir(`${CASA}/Projetos`).ok, true); // dentro da pasta pessoal pode
});
await test('recusa o AppData', () => {
  for (const p of [`${CASA}/AppData`, `${CASA}/AppData/Roaming/Algo`, 'D:/Outro/AppData/Local']) assert.match(recusa(p), /AppData/, p);
});
await test('recusa Windows, Program Files e ProgramData', () => {
  for (const p of ['C:\\Windows', 'C:/Windows/System32', 'C:/Program Files', 'C:/Program Files (x86)/Algo', 'C:/ProgramData/x']) assert.match(recusa(p), /sistema/, p);
});
await test('recusa a pasta da Yui (em uso, produção e extras), por dentro e por igualdade, mas aceita a que a contém', () => {
  for (const p of [YUI, `${YUI}/src`, 'C:/Yui', 'C:/Yui/docs', 'D:/Yui-neon']) assert.match(recusa(p), /Yui/, p);
  const extra = conferirAreas('G:/Bloq/sub', { env: { ...env, YUI_DESKTOP_BLOQUEADOS: 'G:/Bloq' }, raiz: YUI, existe: () => false }); // pasta extra de YUI_DESKTOP_BLOQUEADOS
  assert.equal(extra.ok, false); assert.match(extra.recusadas[0].motivo, /Yui/);
  assert.equal(conferir('E:/').ok, false); // a raiz da unidade da Yui
  assert.equal(conferirAreas('D:/Projetos', { env, raiz: 'D:/Projetos/Yui', existe: () => false }).ok, true); // D:/Projetos contém a pasta da Yui: vale
});
await test('recusa o fork do Yui Desktop e o que fica dentro dele', () => {
  for (const p of ['D:/Projetos/Yui Desktop', 'D:/Projetos/Yui Desktop/src']) assert.match(recusa(p), /Yui Desktop/, p);
});
await test('recusa secrets e database da Yui', () => {
  for (const p of [`${YUI}/secrets`, `${YUI}/database/x`]) assert.match(recusa(p), /segredos|banco|própria Yui/, p);
  assert.match(recusa(`${YUI}/secrets`), /segredos/);
});
await test('recusa caminho de rede (UNC), com barras de qualquer lado', () => {
  for (const p of ['\\\\servidor\\pasta', '//servidor/pasta', '\\\\?\\UNC\\servidor\\pasta']) assert.match(recusa(p), /rede/, p);
});
await test('recusa o que não é caminho completo', () => {
  for (const p of ['Projetos', './x', '../x', 'D:Projetos', 'D:/a:b']) assert.match(recusa(p), /caminho completo/, p);
});
await test('várias pastas: aceita as boas, recusa as ruins com o motivo, tira repetidas e espaços', () => {
  const r = conferir(' D:/Projetos ; d:/projetos/ ; C:/Windows ;; E:/Trabalho;//srv/x ');
  assert.equal(r.ok, false);
  assert.deepEqual(r.aceitas, ['D:/Projetos', 'E:/Trabalho']);
  assert.deepEqual(r.recusadas.map((x) => x.caminho), ['C:/Windows', '//srv/x']);
  assert.match(mensagemDeRecusa(r.recusadas), /"C:\/Windows" é pasta do sistema; "\/\/srv\/x" é um caminho de rede/);
  assert.deepEqual(conferir('').aceitas, []);
  assert.equal(conferir('').ok, true);
});

section('B. Pasta inexistente e atalho');
await test('pasta que não existe aqui é mantida e avisada; a que existe não é', () => {
  const real = path.join(base, 'projetos'); fs.mkdirSync(real);
  const r = conferirAreas(`${real};D:/So-No-Outro-PC`, { env, raiz: YUI });
  assert.equal(r.ok, true);
  assert.equal(r.aceitas.length, 2);
  assert.deepEqual(r.inexistentes, ['D:/So-No-Outro-PC']);
});
await test('atalho/junção dentro de uma pasta aceita que aponta para lugar recusado é recusado', (t) => {
  const yui = path.join(base, 'yui-falsa'); const projetos = path.join(base, 'ok'); fs.mkdirSync(yui); fs.mkdirSync(projetos);
  const ponte = path.join(projetos, 'ponte');
  try { fs.symlinkSync(yui, ponte, 'junction'); } catch (e) { console.log(`        (sem permissão para criar atalho aqui: ${e.code}; ignorado)`); return; }
  const r = conferirAreas(ponte, { env, raiz: yui });
  assert.equal(r.ok, false);
  assert.match(r.recusadas[0].motivo, /atalho ou junção/);
  assert.match(r.recusadas[0].motivo, /Yui/);
  assert.equal(conferirAreas(projetos, { env, raiz: yui }).ok, true); // a pasta aceita em si continua boa
  // uma junção para uma pasta comum continua valendo
  const comum = path.join(base, 'comum'); fs.mkdirSync(comum);
  const ponte2 = path.join(projetos, 'ponte2'); fs.symlinkSync(comum, ponte2, 'junction');
  assert.equal(conferirAreas(ponte2, { env, raiz: yui }).ok, true);
});

section('C. O cofre');
const limpar = () => { cfg.esquecerParaTeste(); fs.rmSync(path.join(tmp, 'secrets'), { recursive: true, force: true }); delete process.env[CHAVE]; };
await test('a chave está no catálogo: texto, vale na hora, valor vazio por padrão', () => {
  const c = cfg.CATALOGO.find((x) => x.chave === CHAVE);
  assert.ok(c); assert.equal(c.tipo, 'texto'); assert.equal(c.reinicio, false); assert.equal(c.padrao, '');
});
await test('salvar com entrada recusada falha com a mensagem em português e nada é gravado', () => {
  limpar();
  assert.throws(() => cfg.definir(CHAVE, 'D:/Projetos;C:/Windows;D:/'), (e) => e.status === 400 && /não aceitei/.test(e.message) && /C:\/Windows" é pasta do sistema/.test(e.message) && /"D:\/" é a raiz/.test(e.message) && !/Projetos/.test(e.message));
  assert.equal(fs.existsSync(ARQ), false);
  assert.equal(process.env[CHAVE], undefined);
});
await test('salvar o que vale grava normalizado, sem repetir, e aplica na hora', () => {
  limpar();
  const r = cfg.definir(CHAVE, ' D:\\Projetos\\ ; d:/projetos ;E:/Trabalho/');
  assert.equal(r.reinicio, false);
  assert.equal(process.env[CHAVE], 'D:/Projetos;E:/Trabalho');
  assert.equal(cfg.descrever().itens.find((i) => i.chave === CHAVE).valor, 'D:/Projetos;E:/Trabalho');
});
await test('remover uma pasta é salvar a lista sem ela; remover o ajuste volta ao valor do .env', () => {
  limpar();
  process.env[CHAVE] = 'D:/DoEnv';
  cfg.esquecerParaTeste();
  cfg.definir(CHAVE, 'D:/Projetos;E:/Trabalho');
  cfg.definir(CHAVE, 'D:/Projetos');
  assert.equal(process.env[CHAVE], 'D:/Projetos');
  cfg.remover(CHAVE);
  assert.equal(process.env[CHAVE], 'D:/DoEnv');
  assert.equal(cfg.valorOriginal(CHAVE), 'D:/DoEnv');
});
await test('valor vazio é aceito pela validação (a tela usa remover para voltar ao .env)', () => {
  limpar();
  assert.equal(cfg.validarValor(cfg.CATALOGO.find((x) => x.chave === CHAVE), ''), '');
});

section('D. O uso (areasLivres)');
const usar = (valor, raiz = YUI) => dk.areasLivres({ ...env, YUI_DESKTOP_AREAS_LIVRES: valor }, raiz);
await test('um .env editado à mão perde só as entradas recusadas, em silêncio (minúsculas, como antes)', () => {
  const avisos = []; const antes = console.warn; console.warn = (m) => avisos.push(String(m));
  try {
    assert.deepEqual(usar('D:/;C:/Users;C:/Users/dono;C:/Windows;E:/Yui-teste/docs;D:/Projetos/Yui Desktop;\\\\srv\\x;; D:/Projetos '), ['d:/projetos']);
  } finally { console.warn = antes; }
  assert.equal(avisos.length, 1);
  assert.match(avisos[0], /7 área/);
  assert.ok(!/Windows|Users|srv/.test(avisos[0]), 'o log leva só a contagem, nunca o caminho');
});
await test('a área que contém a pasta da Yui continua valendo e o autorizador segue igual', () => {
  assert.deepEqual(usar('D:/Projetos', 'D:/Projetos/Yui'), ['d:/projetos']);
  const proj = dk.projetoDaSessao('D:/Projetos/Outro', { env: { ...env, YUI_DESKTOP_AREAS_LIVRES: 'D:/Projetos' }, raiz: 'D:/Projetos/Yui' });
  assert.equal(proj.emProjeto('d:/projetos/outro/x.js'), true);
  assert.equal(proj.emProjeto('d:/projetos/yui/src/x.js'), false);
});
await test('o valor do cofre e o do .env seguem a MESMA regra no uso', () => {
  limpar();
  fs.mkdirSync(path.dirname(ARQ), { recursive: true });
  fs.writeFileSync(ARQ, JSON.stringify({ version: 1, valores: { [CHAVE]: 'C:/Windows;D:/Projetos' }, alteradoEm: {} })); // arquivo adulterado
  cfg.aplicarPainelConfig(process.env);
  const avisos = []; const antes = console.warn; console.warn = (m) => avisos.push(m);
  try { assert.deepEqual(dk.areasLivres(process.env, YUI), ['d:/projetos']); } finally { console.warn = antes; limpar(); }
});

section('E. A rota do app');
const TOKENS = parseTokens('dono-token-0123456789=111,membro-token-0123456789=222');
const server = createApiServer({ tokens: TOKENS });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const porta = server.address().port;
const chamar = async (metodo, rota, { token = 'dono-token-0123456789', corpo } = {}) => {
  const res = await fetch(`http://127.0.0.1:${porta}${rota}`, { method: metodo, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined });
  return { status: res.status, json: await res.json().catch(() => null) };
};
await test('só o dono lê; a resposta traz areas, inexistentes, recusadas e padrao', async () => {
  limpar();
  assert.equal((await chamar('GET', '/v1/admin/desktop/areas-livres', { token: 'membro-token-0123456789' })).status, 403);
  process.env[CHAVE] = 'D:/DoEnv';
  cfg.esquecerParaTeste();
  assert.equal((await chamar('PUT', `/v1/admin/config/${CHAVE}`, { corpo: { valor: 'D:/Projetos;E:/Outro' } })).status, 200);
  const r = await chamar('GET', '/v1/admin/desktop/areas-livres');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.areas, ['D:/Projetos', 'E:/Outro']);
  assert.ok(Array.isArray(r.json.inexistentes));
  assert.deepEqual(r.json.padrao, ['D:/DoEnv']);
  assert.equal(r.json.origem, 'painel');
  const ruim = await chamar('PUT', `/v1/admin/config/${CHAVE}`, { corpo: { valor: 'C:/Windows' } });
  assert.equal(ruim.status, 400);
  assert.match(JSON.stringify(ruim.json), /pasta do sistema/);
  assert.equal((await chamar('DELETE', `/v1/admin/config/${CHAVE}`, { corpo: {} })).status, 200);
  assert.deepEqual((await chamar('GET', '/v1/admin/desktop/areas-livres')).json.areas, ['D:/DoEnv']);
});
await new Promise((r) => server.close(r));

console.log(`\n${passed} teste(s) passaram, ${failures.length} falharam.`);
if (failures.length) { console.log(failures.join('\n')); process.exit(1); }
