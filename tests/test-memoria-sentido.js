// LEMBRAR PELO SENTIDO: o modelo manda sinônimos na busca (yui_memoria_buscar) e a memória acha a lembrança dita com outras palavras.
//  A. a ordem das lembranças (src/core/memory/procura.js);
//  B. a memória de verdade: `recall` com `amplo`, e sem ele igual a antes; outro usuário, arquivada e vencida de fora;
//  C. a ferramenta, a instrução e o canal entre os processos.
// Só lembranças inventadas, banco temporário, sem IA e sem rede. Execução: npm run test:memoriasentido   (node tests/test-memoria-sentido.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { useIsolatedDatabaseDir } from './helpers/isolatedDatabaseDir.js';

useIsolatedDatabaseDir('yui-memoria-sentido-');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-memoria-sentido-'));
const DONO = '111111111111111111'; const OUTRO = '222222222222222222';
Object.assign(process.env, { NODE_ENV: 'test', YUI_OWNER_ID: DONO, YUI_TRUSTED_IDS: '', YUI_MEMORY_ENABLED: 'true', YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_ALERTS: 'false', LOG_LEVEL: 'error', DOTENV_CONFIG_PATH: path.join(tmp, 'sem.env') });
for (const k of ['YUI_MEMORIA_V2', 'YUI_APRENDIZADO', 'YUI_LEMBRANCAS_SEMPRE', 'YUI_CONTINUIDADE', 'YUI_POLICY_MODE', 'YUI_READ_ONLY', 'YUI_DB_NATIVE']) delete process.env[k];
let rede = 0; globalThis.fetch = async () => { rede += 1; throw new Error('rede proibida no teste'); };

const { procurar, parentesco } = await import('../src/core/memory/procura.js');
const store = await import('../src/core/memory/store.js');
const facade = await import('../src/core/memory/facade.js');
const { getDbWrapper } = await import('../src/database/db.js');
const { buildContext } = await import('../src/core/permissions.js');
const { criarFerramentasDoServidor } = await import('../src/core/desktop/ferramentasServidor.js');
const { regrasDoPedidoSolto } = await import('../src/cerebro/pedidoSolto.js');
const { registerCerebroMethods } = await import('../src/cerebro/metodos.js');
await store.initMemory();

let ok = 0;
const test = async (nome, fn) => { await fn(); ok += 1; console.log(`  ok  ${nome}`); };
const L = (...textos) => textos.map((content, i) => ({ id: i + 1, type: 'note', content, tags: '', importance: 2, updated_at: 1000 + i }));
const acha = (lista, busca, o) => procurar(lista, busca.split(' '), o).map((m) => m.id);

console.log('A. A ordem');
await test('palavra inteira, da mesma família e sem parentesco', () => {
  assert.equal(parentesco('seguro', 'seguro'), 1);
  for (const [a, b] of [['emprestado', 'emprestei'], ['vender', 'vendendo'], ['filha', 'filho'], ['medico', 'medica']]) assert.equal(parentesco(a, b), 0.6, `${a} ${b}`);
  for (const [a, b] of [['carro', 'carreira'], ['cria', 'criatividade'], ['sol', 'solto'], ['casa', 'causa'], ['2024', '2025'], ['abc1234', 'abc1235']]) assert.equal(parentesco(a, b), 0, `${a} ${b}`);
});
await test('o sinônimo acha, e a lembrança que combina mais vem primeiro', () => {
  const m = L('minha filha se chama Lia', 'o seguro do carro vence dia 9 de junho', 'meu carro é prata', 'a casa da praia tem um portão azul');
  assert.deepEqual(acha(m, 'pequena filha menina crianca'), [1]);
  assert.deepEqual(acha(m, 'carango carro veiculo protecao seguro apolice'), [2, 3]);
  assert.deepEqual(acha(m, 'bicicleta pedalar'), []);
});
await test('a palavra rara pesa mais que a comum', () => {
  const m = L('o carro tem seguro', 'o carro é prata', 'o carro tem rádio', 'o carro bebe muito', 'emprestei a furadeira para o vizinho');
  assert.equal(acha(m, 'carro furadeira')[0], 5);
});
await test('a mesma palavra duas vezes não conta em dobro; respeita o limite; nada para procurar é nada achado', () => {
  const m = L('gato gato gato', 'gato preto');
  assert.deepEqual(acha(m, 'gato gato preto'), [2, 1]); assert.equal(acha(m, 'gato', { limit: 1 }).length, 1); assert.deepEqual(acha(m, ''), []); assert.deepEqual(procurar([], ['gato']), []);
});
await test('entre iguais, a mais importante e depois a mais nova; acento, maiúscula e etiqueta valem', () => {
  const m = [{ id: 1, content: 'café forte', importance: 1, updated_at: 9 }, { id: 2, content: 'CAFÉ coado', importance: 3, updated_at: 1 }, { id: 3, content: 'bebida da manhã', tags: 'cafe', importance: 1, updated_at: 10 }];
  assert.deepEqual(acha(m, 'cafe'), [2, 3, 1]);
});

console.log('B. A memória');
const ctx = buildContext({ platform: 'discord', userId: DONO, isDM: true }); const publico = buildContext({ platform: 'discord', userId: OUTRO, isDM: true });
const por = (c, content, extra = {}) => store.remember(c, { type: 'note', content, importance: 2, ...extra });
const textos = (rows) => rows.map((r) => r.content);
por(ctx, 'minha filha se chama Lia'); por(ctx, 'emprestei a furadeira para o vizinho'); por(ctx, 'a criatividade vem de manhã'); por(publico, 'minha filha se chama Bia');
await test('com `amplo` acha pela família da palavra; sem ele, a busca de sempre', () => {
  assert.deepEqual(textos(store.recall(ctx, 'emprestado ferramenta', { amplo: true })), ['emprestei a furadeira para o vizinho']); assert.deepEqual(store.recall(ctx, 'emprestado ferramenta'), []);
  assert.deepEqual(textos(store.recall(ctx, 'cria filha', { amplo: true })), ['minha filha se chama Lia']); assert.equal(store.recall(ctx, 'cria filha').length, 2, 'sem `amplo`, "cria" ainda casa dentro de "criatividade"');
});
await test('cada um só acha o que é seu; a vencida e a arquivada ficam de fora', () => {
  assert.deepEqual(textos(store.recall(publico, 'filha menina', { amplo: true })), ['minha filha se chama Bia']);
  getDbWrapper('memory-discord').prepare('UPDATE memories SET expires_at = 1').run(); assert.deepEqual(store.recall(publico, 'filha menina', { amplo: true }), []);
  process.env.YUI_MEMORIA_V2 = 'ativo';
  try { getDbWrapper('memory-personal').prepare("UPDATE memories SET estado = 'arquivado' WHERE content LIKE 'emprestei%'").run(); assert.deepEqual(store.recall(ctx, 'emprestado', { amplo: true }), []); }
  finally { getDbWrapper('memory-personal').prepare("UPDATE memories SET estado = 'ativo'").run(); delete process.env.YUI_MEMORIA_V2; }
});
await test('o tipo e o limite valem; busca sem palavra útil cai na lista de sempre', () => {
  por(ctx, 'o projeto da horta usa um sensor', { type: 'project' });
  assert.deepEqual(textos(store.recall(ctx, 'horta filha', { amplo: true, type: 'project' })), ['o projeto da horta usa um sensor']); assert.equal(store.recall(ctx, 'horta filha vizinho', { amplo: true, limit: 2 }).length, 2);
  assert.deepEqual(textos(store.recall(ctx, 'a o', { amplo: true })), textos(store.recall(ctx, 'a o')));
});

console.log('C. A ferramenta e o canal');
await test('yui_memoria_buscar pede sinônimos e procura de forma ampla', async () => {
  const pedidos = []; const memoria = { recall: (c, busca, o) => { pedidos.push([busca, o]); return store.recall(c, busca, o); } };
  const sv = criarFerramentasDoServidor({ env: process.env, deps: { memoria, memoriaLigada: () => true } });
  const texto = JSON.stringify(sv.listar(ctx).find((x) => x.function.name === 'yui_memoria_buscar'));
  assert.match(texto, /sinônimos/); assert.match(texto, /pequena filha menina criança/); assert.match(texto, /mais UMA vez/);
  const r = await sv.executar({ ctx: { ...ctx, platform: 'desktop' }, nome: 'yui_memoria_buscar', argumentos: { busca: 'pequena filha menina criança' }, oferecidas: new Set(['yui_memoria_buscar']) });
  assert.match(r.conteudo, /minha filha se chama Lia/); assert.deepEqual(pedidos, [['pequena filha menina criança', { limit: 8, amplo: true }]]);
});
await test('a regra do pedido solto pede outras palavras', () => assert.match(regrasDoPedidoSolto(['yui_memoria_buscar']).join('\n'), /outras parecidas que ele pode ter usado ao contar/));
await test('com o cérebro separado, o `amplo` vai pelo canal só quando pedido, e só `true` vale', async () => {
  const idas = []; facade.setMemoryRemote({ request: async (m, p) => { idas.push([m, p]); return []; } });
  try { await facade.recall(ctx, 'filha', { amplo: true }); await facade.recall(ctx, 'filha'); } finally { facade.setMemoryRemote(null); }
  assert.equal(idas[0][1].amplo, true); assert.ok(!('amplo' in idas[1][1]));
  const visto = []; const rotas = {}; registerCerebroMethods({ handle: (m, fn) => { rotas[m] = fn; } }, { engine: { gate: () => ({ decision: 'ALLOW' }) }, store: { ...store, recall: (c, q, o) => { visto.push(o); return []; } } });
  for (const amplo of [true, 'true', 1, undefined]) await rotas['memory.recall']({ ctx: facade.wireContext(ctx), query: 'filha', amplo }, { role: 'bot' });
  assert.deepEqual(visto.map((o) => o.amplo), [true, false, false, false]);
});
await test('a auditoria conta os achados e nunca leva o texto', () => {
  const a = fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8'); assert.match(a, /memory\.read/); assert.ok(!/Lia|furadeira|horta/.test(a));
});
await test('nenhum teste tentou a rede', () => assert.equal(rede, 0));

console.log(`\n${ok} testes OK`);
process.exit(0);
