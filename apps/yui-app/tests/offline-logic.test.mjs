// Fase H: cache offline cifrado e fila de ações offline (sem React e sem rede). Execução: npm test (dentro de apps/yui-app)
import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto, randomUUID, randomBytes } from 'node:crypto';
import { createClient } from '../src/api/client.ts';
import {
  OFFLINE_PADRAO, MAX_MEMORIAS, MAX_FILA, CACHE_VALIDADE_MS, KEY_CACHE, KEY_CHAVE_SEGURA, PRECISA_CONEXAO,
  classeOffline, enfileirar, parseFila, separarVencidas, aplicarResposta, enviarFila, resumoPendencias, INDISPONIVEL_OFFLINE,
  montarCache, lerCache, obterChave, criarCifradorAesGcm, salvarCacheCifrado, carregarCacheCifrado, apagarCache, parseOfflineLigado,
} from '../src/offlineLogic.ts';

const T0 = Date.parse('2026-11-28T12:00:00Z');
const deps = (t = T0) => ({ agora: () => t, uuid: () => randomUUID() });
const memArm = () => { const m = new Map(); return { m, getItem: async (k) => m.get(k) ?? null, setItem: async (k, v) => { m.set(k, v); }, removeItem: async (k) => { m.delete(k); } }; };
const memSeguro = () => { const m = new Map(); return { m, getItemAsync: async (k) => m.get(k) ?? null, setItemAsync: async (k, v) => { m.set(k, v); }, deleteItemAsync: async (k) => { m.delete(k); } }; };
/** Dublê de cifra: reversível e marcado (prova que o texto gravado não é o JSON puro). */
const cifraDuble = () => ({ cifrar: async (t) => `D:${Buffer.from(t).toString('base64')}`, decifrar: async (e) => { if (!e.startsWith('D:')) throw new Error('x'); return Buffer.from(e.slice(2), 'base64').toString(); } });

test('offline: desligado por padrão; só "1" liga', () => {
  assert.equal(OFFLINE_PADRAO, false); assert.equal(parseOfflineLigado(null), false); assert.equal(parseOfflineLigado('true'), false); assert.equal(parseOfflineLigado('1'), true);
});

test('fila: classes 1/2 entram com uuid e carimbo; classe 3+ e desconhecidas NUNCA (precisa de conexão)', () => {
  const r = enfileirar([], { toolId: 'lembrete.criar', params: { texto: 'x', quando: '2026-11-29T10:00:00Z' } }, deps());
  assert.equal(r.ok, true); assert.match(r.acao.id, /^[0-9a-f-]{36}$/); assert.equal(r.acao.criadaEm, T0); assert.equal(r.fila.length, 1);
  for (const t of ['lembrete.cancelar_todos', 'lista.limpar', 'lista.apagar', 'memoria.esquecer_tudo', 'discord.banir', 'chat']) {
    const n = enfileirar(r.fila, { toolId: t }, deps());
    assert.equal(n.ok, false, t); assert.equal(n.motivo, PRECISA_CONEXAO); assert.equal(n.fila.length, 1); assert.equal(classeOffline(t), null);
  }
});

test('fila: ids únicos, teto MAX_FILA e uuid inválido recusado', () => {
  let f = [];
  for (let i = 0; i < MAX_FILA; i++) f = enfileirar(f, { toolId: 'memoria.lembrar', params: { texto: `n${i}` } }, deps()).fila;
  assert.equal(new Set(f.map((a) => a.id)).size, MAX_FILA);
  assert.equal(enfileirar(f, { toolId: 'memoria.lembrar', params: { texto: 'a' } }, deps()).ok, false);
  assert.equal(enfileirar([], { toolId: 'memoria.lembrar' }, { agora: () => T0, uuid: () => '123' }).ok, false);
});

test('fila: parse descarta malformadas e classe 3; vencidas (>7 dias) viram recusa local', () => {
  const boa = enfileirar([], { toolId: 'lista.adicionar', params: { lista: 'm', itens: ['a'] } }, deps(T0 - 8 * 86400000)).acao;
  const raw = JSON.stringify([boa, { id: randomUUID(), toolId: 'lista.apagar', params: {}, criadaEm: T0 }, { id: 'x' }, null]);
  const f = parseFila(raw); assert.equal(f.length, 1);
  assert.deepEqual(parseFila('lixo'), []); assert.deepEqual(parseFila(null), []);
  const s = separarVencidas(f, T0); assert.equal(s.fila.length, 0); assert.match(s.vencidas[0].motivo, /expirada/);
});

test('sincronização: tira da fila o que o servidor respondeu e devolve as recusas (idempotência: falha de rede mantém a fila)', async () => {
  let f = [];
  for (const t of ['lembrete.criar', 'lembrete.cancelar', 'memoria.lembrar']) f = enfileirar(f, { toolId: t, params: {} }, deps()).fila;
  const enviados = [];
  const r = await enviarFila(f, async (acoes) => { enviados.push(acoes); return { aplicadas: [{ id: acoes[0].id, toolId: acoes[0].toolId }], naoAplicadas: [{ id: acoes[1].id, toolId: acoes[1].toolId, motivo: 'conflito: Não achei o lembrete 3.', tipo: 'conflito' }] }; });
  assert.equal(r.estado, 'enviado'); assert.equal(r.aplicadas, 1); assert.equal(r.recusas.length, 1); assert.deepEqual(r.fila.map((a) => a.toolId), ['memoria.lembrar']);
  assert.deepEqual(enviados[0].map((a) => a.id), f.map((a) => a.id), 'manda na ordem, com os mesmos ids');
  const semRede = await enviarFila(f, async () => { throw Object.assign(new Error('x'), { status: 0 }); });
  assert.equal(semRede.estado, 'sem-conexao'); assert.equal(semRede.fila, f);
  const desligado = await enviarFila(f, async () => { throw Object.assign(new Error('x'), { status: 404 }); });
  assert.equal(desligado.estado, 'desligado'); assert.equal(desligado.fila.length, 3);
  assert.equal((await enviarFila([], async () => { throw new Error('não chama'); })).estado, 'vazio');
});

test('replay: reenviar a mesma fila depois de perder a resposta não muda nada no app (o servidor responde replay)', () => {
  const f = enfileirar([], { toolId: 'memoria.lembrar', params: { texto: 'a' } }, deps()).fila;
  const r = aplicarResposta(f, { aplicadas: [{ id: f[0].id, toolId: 'memoria.lembrar', replay: true }], naoAplicadas: [] });
  assert.equal(r.fila.length, 0); assert.equal(r.recusas.length, 0);
});

test('RF-25: indicação do que falta sincronizar e do que não foi aplicado; lista do que não funciona offline', () => {
  assert.equal(resumoPendencias([], []), null);
  const f = enfileirar([], { toolId: 'lista.adicionar', params: {} }, deps()).fila;
  const r = resumoPendencias(f, [{ id: 'x', toolId: 'lembrete.cancelar', motivo: 'conflito: já cancelado', tipo: 'conflito' }]);
  assert.match(r.titulo, /1 ação\(ões\) ainda não sincronizada/); assert.match(r.titulo, /1 não aplicada/);
  assert.ok(r.linhas.some((l) => /Aguardando envio: Anotar na lista/.test(l))); assert.ok(r.linhas.some((l) => /Não aplicado: Cancelar lembrete \(conflito: já cancelado\)/.test(l)));
  assert.ok(INDISPONIVEL_OFFLINE.length >= 2);
});

test('cache: últimas 50 memórias (mais novas), teto de tamanho e expiração', () => {
  const memorias = Array.from({ length: 80 }, (_, i) => ({ id: i, content: `m${i}`, createdAt: i }));
  const c = montarCache({ assunto: 'viagem', lembretes: [{ id: 1, text: 'x', at: 'a' }], memorias }, T0);
  assert.equal(c.memorias.length, MAX_MEMORIAS); assert.equal(c.memorias[0].id, 79); assert.equal(c.expiraEm, T0 + CACHE_VALIDADE_MS);
  const grande = montarCache({ memorias: Array.from({ length: 50 }, (_, i) => ({ content: 'x'.repeat(1500), createdAt: i })) }, T0, 10_000);
  assert.ok(new TextEncoder().encode(JSON.stringify(grande)).length <= 10_000); assert.ok(grande.memorias.length < 50);
  assert.ok(lerCache(JSON.stringify(c), T0 + 1000)); assert.equal(lerCache(JSON.stringify(c), T0 + CACHE_VALIDADE_MS + 1), null); assert.equal(lerCache('{', T0), null);
});

test('cifra (dublê): o que vai para o armazenamento não é o JSON puro; vencido/adulterado é apagado', async () => {
  const arm = memArm(); const cif = cifraDuble();
  const c = montarCache({ assunto: 'segredo do dono', memorias: [{ content: 'nota' }] }, T0);
  assert.equal(await salvarCacheCifrado(arm, cif, c), true);
  assert.ok(!arm.m.get(KEY_CACHE).includes('segredo'));
  assert.equal((await carregarCacheCifrado(arm, cif, T0)).assunto, 'segredo do dono');
  assert.equal(await carregarCacheCifrado(arm, cif, T0 + CACHE_VALIDADE_MS + 1), null); assert.equal(arm.m.has(KEY_CACHE), false, 'vencido apagado');
  arm.m.set(KEY_CACHE, 'adulterado'); assert.equal(await carregarCacheCifrado(arm, cif, T0), null); assert.equal(arm.m.has(KEY_CACHE), false);
});

test('sem cifra ou sem armazenamento seguro: NÃO grava o cache', async () => {
  const arm = memArm();
  assert.equal(await salvarCacheCifrado(arm, null, montarCache({}, T0)), false); assert.equal(arm.m.size, 0);
  assert.equal(await obterChave(null, (n) => randomBytes(n)), null);
  assert.equal(criarCifradorAesGcm(new Uint8Array(32), {}), null);
});

test('chave no armazenamento seguro: criada uma vez e reaproveitada; desligar apaga cache e chave', async () => {
  const seg = memSeguro(); const arm = memArm();
  const k1 = await obterChave(seg, (n) => new Uint8Array(randomBytes(n))); const k2 = await obterChave(seg, () => { throw new Error('não deveria gerar'); });
  assert.equal(k1.length, 32); assert.deepEqual(k2, k1); assert.ok(seg.m.has(KEY_CHAVE_SEGURA));
  arm.m.set(KEY_CACHE, 'x'); await apagarCache(arm, seg); assert.equal(arm.m.size, 0); assert.equal(seg.m.size, 0);
});

test('AES-GCM (WebCrypto): ida e volta; outra chave não abre; envelope adulterado falha', async () => {
  const k = new Uint8Array(randomBytes(32));
  const c = criarCifradorAesGcm(k, webcrypto);
  const e = await c.cifrar('olá, Yui'); assert.match(e, /^v1\./); assert.ok(!e.includes('Yui'));
  assert.equal(await c.decifrar(e), 'olá, Yui');
  assert.notEqual(await c.cifrar('olá, Yui'), e, 'iv novo a cada vez');
  await assert.rejects(criarCifradorAesGcm(new Uint8Array(randomBytes(32)), webcrypto).decifrar(e));
  const p = e.split('.'); await assert.rejects(c.decifrar(`${p[0]}.${p[1]}.${p[2].slice(0, -4)}AAAA`));
});

test('cliente: syncAcoes faz POST /v1/sync/acoes com a fila', async () => {
  const chamadas = [];
  const client = createClient({ baseUrl: 'http://x:3939', token: 't', fetchImpl: async (url, init) => { chamadas.push({ url, init }); return new Response(JSON.stringify({ aplicadas: [], naoAplicadas: [] }), { status: 200 }); } });
  const f = enfileirar([], { toolId: 'memoria.lembrar', params: { texto: 'a' } }, deps()).fila;
  const r = await client.syncAcoes(f);
  assert.deepEqual(r, { aplicadas: [], naoAplicadas: [] });
  assert.equal(chamadas[0].url, 'http://x:3939/v1/sync/acoes'); assert.equal(chamadas[0].init.method, 'POST'); assert.equal(JSON.parse(chamadas[0].init.body).acoes[0].id, f[0].id);
  const off = createClient({ baseUrl: 'http://x:3939', token: 't', fetchImpl: async () => new Response('{"error":"rota não encontrada"}', { status: 404 }) });
  const env = await enviarFila(f, (a) => off.syncAcoes(a)); assert.equal(env.estado, 'desligado');
});
