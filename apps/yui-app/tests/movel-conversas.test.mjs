// Cliente de conversas do celular, com fetch falso (sem rede): cabeçalho, corpo, erros 400/404 e leitura defensiva.
import test from 'node:test';
import assert from 'node:assert/strict';
import { criarClienteConversas, MENSAGEM_CONVERSA_SUMIU } from '../movel/api/conversasCliente.ts';

const ID = 'abcdef0123456789abcdef01';
const resp = (status, corpo) => ({ status, text: async () => (corpo === undefined ? '' : JSON.stringify(corpo)) });

function fetchFalso(responder) {
  const chamadas = [];
  const f = async (url, init) => { chamadas.push({ url, init }); return responder(url, init); };
  return { f, chamadas };
}

test('listar: GET com limite, Bearer e leitura das conversas (descarta item sem id válido)', async () => {
  const { f, chamadas } = fetchFalso(() => resp(200, { conversas: [
    { id: ID, titulo: 'Oi', origem: 'desktop', criadaEm: '2026-11-30T10:00:00.000Z', atualizadaEm: '2026-11-30T11:00:00.000Z', mensagens: 4, compactada: true },
    { id: 'curto', titulo: 'ruim' },
    { id: '0123456789ab', titulo: '  ', origem: 'qualquer', mensagens: 'x' },
  ] }));
  const c = criarClienteConversas({ base: 'https://yui.ts.net:3939/', fetch: f });
  const r = await c.listar('ydk_a_x', 50);
  assert.equal(r.ok, true);
  assert.equal(r.dados.length, 2);
  assert.equal(r.dados[0].origem, 'desktop');
  assert.equal(r.dados[0].compactada, true);
  assert.equal(r.dados[1].titulo, 'Conversa sem título');
  assert.equal(r.dados[1].origem, 'desktop', 'origem desconhecida cai em desktop');
  assert.equal(chamadas[0].url, 'https://yui.ts.net:3939/v1/desktop/conversas?limite=50');
  assert.equal(chamadas[0].init.method, 'GET');
  assert.equal(chamadas[0].init.headers.Authorization, 'Bearer ydk_a_x');
  assert.equal(chamadas[0].init.redirect, 'error');
});

test('listar: limite fora de 1 a 200 é ajustado', async () => {
  const { f, chamadas } = fetchFalso(() => resp(200, { conversas: [] }));
  const c = criarClienteConversas({ base: 'https://y.ts.net', fetch: f });
  await c.listar('t', 9999);
  await c.listar('t', 0);
  assert.match(chamadas[0].url, /limite=200$/);
  assert.match(chamadas[1].url, /limite=50$/);
});

test('abrir: devolve o resumo e só as falas com texto; 404 nao-encontrada vira conversa-nao-encontrada', async () => {
  const { f } = fetchFalso((url) => (url.endsWith(ID)
    ? resp(200, { id: ID, titulo: 'T', origem: 'celular', criadaEm: 'a', atualizadaEm: 'b', resumo: 'Resumo antigo', mensagens: [
      { role: 'user', texto: 'oi', em: 'x', origem: 'celular' },
      { role: 'assistant', texto: 'olá', em: 'y', origem: 'desktop' },
      { role: 'tool', texto: 'não deve entrar' },
      { role: 'user' },
    ] })
    : resp(404, { error: { code: 'nao-encontrada', message: 'Conversa não encontrada.' } })));
  const c = criarClienteConversas({ base: 'https://y.ts.net', fetch: f });
  const ok = await c.abrir('t', ID);
  assert.equal(ok.ok, true);
  assert.equal(ok.dados.resumo, 'Resumo antigo');
  assert.deepEqual(ok.dados.mensagens.map((m) => m.role), ['user', 'assistant']);
  assert.equal(ok.dados.mensagens[1].origem, 'desktop');
  const nao = await c.abrir('t', 'ffffffffffff');
  assert.equal(nao.ok, false);
  assert.equal(nao.erro.codigo, 'conversa-nao-encontrada');
  assert.equal(nao.erro.mensagem, MENSAGEM_CONVERSA_SUMIU);
});

test('apagar: DELETE; 404 vira conversa-nao-encontrada; 401 vira aparelho-nao-autorizado', async () => {
  const { f, chamadas } = fetchFalso((url) => {
    if (url.endsWith('/zzzzzzzzzzzz')) return resp(404, { error: { code: 'nao-encontrada', message: 'x' } });
    if (url.endsWith('/aaaaaaaaaaaa')) return resp(401, { error: { code: 'aparelho-nao-autorizado', message: 'x' } });
    return resp(200, { ok: true });
  });
  const c = criarClienteConversas({ base: 'https://y.ts.net', fetch: f });
  assert.deepEqual(await c.apagar('t', ID), { ok: true, dados: null });
  assert.equal(chamadas[0].init.method, 'DELETE');
  assert.equal((await c.apagar('t', 'zzzzzzzzzzzz')).erro.codigo, 'conversa-nao-encontrada');
  assert.equal((await c.apagar('t', 'aaaaaaaaaaaa')).erro.codigo, 'aparelho-nao-autorizado');
});

test('enviar: POST no chat com X-Yui-Conversa, stream false, SÓ a fala nova e SEM tools', async () => {
  const { f, chamadas } = fetchFalso(() => resp(200, { id: 'c', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: 'Oi, Braga!' }, finish_reason: 'stop' }] }));
  const c = criarClienteConversas({ base: 'https://y.ts.net:3939', fetch: f });
  const r = await c.enviar('ydk_a_tok', ID, 'oi yui');
  assert.deepEqual(r, { ok: true, dados: { texto: 'Oi, Braga!', acao: null } });
  assert.equal('X-Yui-Local' in chamadas[0].init.headers, false, 'sem posição, sem cabeçalho');
  const { url, init } = chamadas[0];
  assert.equal(url, 'https://y.ts.net:3939/v1/desktop/chat/completions');
  assert.equal(init.method, 'POST');
  assert.equal(init.headers['X-Yui-Conversa'], ID);
  assert.equal(init.headers.Authorization, 'Bearer ydk_a_tok');
  assert.equal(init.headers['Content-Type'], 'application/json');
  const corpo = JSON.parse(init.body);
  assert.equal(corpo.stream, false);
  assert.equal(corpo.model, 'yui');
  assert.equal('tools' in corpo, false, 'não manda tools');
  assert.deepEqual(corpo.messages, [{ role: 'user', content: 'oi yui' }]);
});

test('enviar: posição vira X-Yui-Local com 3 casas, só quando passada, e a posição não aparece no corpo', async () => {
  const { f, chamadas } = fetchFalso(() => resp(200, { choices: [{ message: { content: 'Uns 12 min.' } }] }));
  const c = criarClienteConversas({ base: 'https://y.ts.net', fetch: f });
  await c.enviar('t', ID, 'quanto tempo até o mercado', { posicao: { lat: -15.60123, lon: -56.09777 } });
  assert.equal(chamadas[0].init.headers['X-Yui-Local'], '-15.601,-56.098');
  assert.equal(chamadas[0].init.body.includes('15.60'), false, 'a posição não vai no corpo');
  await c.enviar('t', ID, 'oi', { posicao: { lat: 999, lon: 0 } });
  assert.equal('X-Yui-Local' in chamadas[1].init.headers, false, 'posição inválida é descartada');
  await c.enviar('t', ID, 'oi', { posicao: null });
  assert.equal('X-Yui-Local' in chamadas[2].init.headers, false);
});

test('enviar: yui_acao válida vem junto do texto; ação fora do contrato vira null e o texto segue', async () => {
  const boa = { tipo: 'abrir', app: 'waze', url: 'https://waze.com/ul?favorite=home&navigate=yes', rotulo: 'Abrir no Waze' };
  const ruim = { tipo: 'abrir', app: 'waze', url: 'http://waze.com/ul?favorite=home&navigate=yes', rotulo: 'Abrir no Waze' };
  const corpos = [
    { choices: [{ message: { content: 'Abrindo.' } }], yui_acao: boa },
    { choices: [{ message: { content: 'Abrindo.' } }], yui_acao: ruim },
  ];
  const { f } = fetchFalso(() => resp(200, corpos.shift()));
  const c = criarClienteConversas({ base: 'https://y.ts.net', fetch: f });
  assert.deepEqual((await c.enviar('t', ID, 'oi')).dados, { texto: 'Abrindo.', acao: boa });
  assert.deepEqual((await c.enviar('t', ID, 'oi')).dados, { texto: 'Abrindo.', acao: null });
});

test('enviar: 400 (id inválido ou fala grande) mostra a frase do servidor; 429 e 503 têm frase própria', async () => {
  const respostas = [
    resp(400, { error: { code: 'entrada-invalida', message: 'Id de conversa inválido em X-Yui-Conversa.' } }),
    resp(429, { error: { code: 'muitas-requisicoes', message: 'x' } }),
    resp(503, { error: { code: 'inteligencia-indisponivel', message: 'x' } }),
  ];
  const { f } = fetchFalso(() => respostas.shift());
  const c = criarClienteConversas({ base: 'https://y.ts.net', fetch: f });
  const a = await c.enviar('t', 'xx', 'oi');
  assert.equal(a.erro.codigo, 'entrada-invalida');
  assert.match(a.erro.mensagem, /Id de conversa inválido/);
  assert.equal((await c.enviar('t', ID, 'oi')).erro.mensagem, 'Muitas mensagens seguidas');
  assert.equal((await c.enviar('t', ID, 'oi')).erro.codigo, 'inteligencia-indisponivel');
});

test('enviar: resposta vazia ou fora do formato vira erro, nunca texto inventado', async () => {
  const corpos = [{ choices: [{ message: { content: '   ' } }] }, { choices: [] }, 'lixo'];
  const { f } = fetchFalso(() => resp(200, corpos.shift()));
  const c = criarClienteConversas({ base: 'https://y.ts.net', fetch: f });
  assert.equal((await c.enviar('t', ID, 'oi')).erro.codigo, 'inteligencia-indisponivel');
  assert.equal((await c.enviar('t', ID, 'oi')).ok, false);
  assert.equal((await c.enviar('t', ID, 'oi')).ok, false);
});

test('rede caída vira yui-fora-do-ar e o prazo estourado vira tempo-esgotado (sem exceção)', async () => {
  const c1 = criarClienteConversas({ base: 'https://y.ts.net', fetch: async () => { throw new TypeError('Network request failed'); } });
  assert.equal((await c1.listar('t')).erro.codigo, 'yui-fora-do-ar');
  const c2 = criarClienteConversas({
    base: 'https://y.ts.net', prazoMs: 20,
    fetch: (url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('abort'), { name: 'AbortError' })))),
  });
  assert.equal((await c2.listar('t')).erro.codigo, 'tempo-esgotado');
});
