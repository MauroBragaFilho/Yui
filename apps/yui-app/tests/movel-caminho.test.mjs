// Caminho até a Yui (Tailscale x Internet/Funnel), com fetch falso, relógio e temporizador falsos (sem rede, sem esperar de verdade).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CABECALHO_CHAVE_APP, ITEM_DA_CHAVE_PUBLICA, ITEM_DA_CREDENCIAL, MSG_CHAVE_INVALIDA, MSG_PUBLICO_DESLIGADO, MSG_PAREAMENTO_FECHADO, MSG_PUBLICO_OCUPADO, MSG_PAREAMENTO_EM_USO,
  MSG_SEM_TAILSCALE_E_SEM_CHAVE, ROTULO_DO_CAMINHO, criarCofreDaChave, criarRoteador, limparChave, separarEnderecos,
} from '../movel/caminhoLogic.ts';
import { enderecosDoBuild } from '../movel/enderecoLogic.ts';
import { criarClienteConversas } from '../movel/api/conversasCliente.ts';
import { criarConexaoMovel } from '../movel/conexaoLogic.ts';
import { textoDoErro } from '../movel/erroLogic.ts';

const TS = 'https://notebook-yui.taild52b5a.ts.net:3939';
const PUB = 'https://notebook-yui.taild52b5a.ts.net:8443';
const LISTA = `${TS},${PUB}`;
const CHAVE = 'chave-super-secreta-abc123_XYZ';

const resp = (status, corpo) => ({ status, text: async () => (corpo === undefined ? '' : JSON.stringify(corpo)) });
const erroCorpo = (code) => ({ error: { code, message: 'x' } });

/** Yui falsa: `destinos` diz, por origem, o que acontece (função que devolve resposta, ou 'rede', ou 'pendurado'). */
function montar({ chave = CHAVE, destinos = {}, lista = LISTA } = {}) {
  const t = { agora: 1_000_000, timers: [] };
  const chamadas = [];
  const f = async (url, init = {}) => {
    const u = new URL(url);
    const reg = { url, origem: u.origin, caminho: u.pathname + u.search, metodo: init.method, headers: { ...(init.headers ?? {}) }, signal: init.signal };
    chamadas.push(reg);
    const d = destinos[u.origin];
    const r = typeof d === 'function' ? d(reg) : d;
    if (r === 'rede') throw new TypeError('Network request failed');
    if (r === 'pendurado') return new Promise(() => undefined);
    return r ?? resp(200, { ok: true });
  };
  const logs = [];
  const roteador = criarRoteador({
    enderecos: enderecosDoBuild(lista),
    lerChave: async () => chave,
    fetch: f,
    agora: () => t.agora,
    temporizador: (fn, ms) => { const item = { fn, ms, cancelado: false }; t.timers.push(item); return () => { item.cancelado = true; }; },
    log: (n, m, d) => logs.push(JSON.stringify([n, m, d])),
  });
  const disparar = () => { for (const x of t.timers) if (!x.cancelado) { x.cancelado = true; x.fn(); } };
  return { roteador, chamadas, t, logs, disparar, f };
}
const get = (r, origem = TS, caminho = '/v1/desktop/resumo') => r.fetch(`${origem}${caminho}`, { method: 'GET', headers: { Authorization: 'Bearer ydk_a_x' } });
const aguardarSonda = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const sondas = (m) => m.chamadas.filter((c) => c.caminho === '/').length;

test('endereços: a ordem da lista manda; o 1º é o Tailscale e os seguintes são públicos', () => {
  assert.deepEqual(separarEnderecos(enderecosDoBuild(LISTA)), { tailscale: TS, publicos: [PUB] });
  assert.deepEqual(separarEnderecos(enderecosDoBuild(`${PUB},${TS}`)), { tailscale: PUB, publicos: [TS] }, 'a ordem é a do build, não o número da porta');
  assert.deepEqual(separarEnderecos([TS]), { tailscale: TS, publicos: [] });
  assert.equal(separarEnderecos([]), null);
  assert.equal(ROTULO_DO_CAMINHO.tailscale, 'Tailscale');
  assert.equal(ROTULO_DO_CAMINHO.publico, 'Internet (Funnel)');
});

test('Tailscale alcançado: pedido vai ao Tailscale, SEM o cabeçalho da chave', async () => {
  const m = montar();
  const r = await get(m.roteador);
  assert.equal(r.status, 200);
  const reais = m.chamadas.filter((c) => c.caminho !== '/');
  assert.equal(reais.length, 1);
  assert.equal(reais[0].origem, TS);
  assert.equal(reais[0].headers[CABECALHO_CHAVE_APP], undefined);
  assert.equal(m.chamadas.some((c) => c.headers[CABECALHO_CHAVE_APP] !== undefined), false, 'nem a sonda leva a chave');
  assert.equal(m.roteador.caminhoAtual(), 'tailscale');
});

test('cabeçalho que o chamador já tenha posto não vaza para o Tailscale', async () => {
  const m = montar();
  await m.roteador.fetch(`${TS}/v1/desktop/resumo`, { headers: { 'x-yui-chave-app': 'intruso', Authorization: 'Bearer a' } });
  const real = m.chamadas.find((c) => c.caminho === '/v1/desktop/resumo');
  assert.equal(Object.keys(real.headers).some((k) => k.toLowerCase() === 'x-yui-chave-app'), false);
  assert.equal(real.headers.Authorization, 'Bearer a');
});

test('Tailscale com erro de rede: usa o público com a chave no cabeçalho, mantendo caminho e demais cabeçalhos', async () => {
  const m = montar({ destinos: { [TS]: 'rede' } });
  const r = await get(m.roteador, TS, '/v1/desktop/conversas?limite=5');
  assert.equal(r.status, 200);
  const real = m.chamadas.at(-1);
  assert.equal(real.origem, PUB);
  assert.equal(real.caminho, '/v1/desktop/conversas?limite=5');
  assert.equal(real.headers[CABECALHO_CHAVE_APP], CHAVE);
  assert.equal(real.headers.Authorization, 'Bearer ydk_a_x');
  assert.equal(m.roteador.caminhoAtual(), 'publico');
});

test('Tailscale que não responde em 3 s (prazo): usa o público', async () => {
  const m = montar({ destinos: { [TS]: (c) => (c.caminho === '/' ? 'pendurado' : resp(200)), [PUB]: () => resp(200) } });
  const p = get(m.roteador);
  await aguardarSonda();
  assert.equal(m.t.timers.length, 1);
  assert.equal(m.t.timers[0].ms, 3000, 'prazo curto de conexão de 3 s');
  m.disparar();
  const r = await p;
  assert.equal(r.status, 200);
  assert.equal(m.chamadas[0].signal.aborted, true, 'a sonda pendurada é abortada');
  assert.equal(m.chamadas.at(-1).origem, PUB);
  assert.equal(m.chamadas.at(-1).headers[CABECALHO_CHAVE_APP], CHAVE);
});

test('qualquer resposta HTTP do Tailscale (até 404) conta como alcançado', async () => {
  const m = montar({ destinos: { [TS]: () => resp(404, erroCorpo('nada')) } });
  await get(m.roteador);
  assert.equal(m.roteador.caminhoAtual(), 'tailscale');
});

test('memória de 5 minutos: não sonda de novo dentro do prazo e sonda de novo depois', async () => {
  const m = montar({ destinos: { [TS]: 'rede' } });
  await get(m.roteador);
  assert.equal(sondas(m), 1);
  m.t.agora += 4 * 60_000 + 59_000;
  await get(m.roteador);
  await get(m.roteador);
  assert.equal(sondas(m), 1, 'dentro dos 5 min usa o caminho lembrado sem sondar');
  assert.equal(m.chamadas.filter((c) => c.origem === PUB).length, 3);
  m.t.agora += 2_000;
  await get(m.roteador);
  assert.equal(sondas(m), 2, 'passados 5 min sonda de novo');
});

test('quando o Tailscale volta, depois da memória o app volta para ele (sem chave no cabeçalho)', async () => {
  const destinos = { [TS]: 'rede' };
  const m = montar({ destinos });
  await get(m.roteador);
  assert.equal(m.roteador.caminhoAtual(), 'publico');
  delete destinos[TS];
  m.t.agora += 5 * 60_000 + 1;
  await get(m.roteador);
  assert.equal(m.roteador.caminhoAtual(), 'tailscale');
  assert.equal(m.chamadas.at(-1).origem, TS);
  assert.equal(m.chamadas.at(-1).headers[CABECALHO_CHAVE_APP], undefined);
});

test('falha de rede no pedido real esquece o caminho lembrado (o próximo pedido escolhe de novo)', async () => {
  const destinos = {};
  const m = montar({ destinos });
  await get(m.roteador);
  destinos[TS] = (c) => (c.caminho === '/' ? resp(200) : 'rede');
  await assert.rejects(get(m.roteador));
  const antes = sondas(m);
  destinos[TS] = 'rede';
  await get(m.roteador);
  assert.equal(sondas(m), antes + 1);
  assert.equal(m.chamadas.at(-1).origem, PUB);
});

test('sem chave não tenta o público: devolve a frase de abrir o Tailscale ou cadastrar a chave', async () => {
  const m = montar({ chave: null, destinos: { [TS]: 'rede' } });
  const lista = await criarClienteConversas({ base: TS, fetch: m.roteador.fetch }).listar('ydk_a_x');
  assert.equal(m.chamadas.some((c) => c.origem === PUB), false, 'nenhum pedido ao público');
  assert.equal(lista.ok, false);
  assert.equal(textoDoErro(lista.erro), MSG_SEM_TAILSCALE_E_SEM_CHAVE);
  assert.equal(MSG_SEM_TAILSCALE_E_SEM_CHAVE, 'Abra o Tailscale ou cadastre a chave do acesso fora de casa.');
  assert.equal(m.roteador.caminhoAtual(), null);
});

test('sem chave mas com Tailscale: tudo normal pelo Tailscale', async () => {
  const m = montar({ chave: null });
  const r = await get(m.roteador);
  assert.equal(r.status, 200);
  assert.equal(m.chamadas.at(-1).origem, TS);
});

test('401 chave-app-invalida no público vira a frase pedida (e não "aparelho não autorizado")', async () => {
  const m = montar({ destinos: { [TS]: 'rede', [PUB]: () => resp(401, erroCorpo('chave-app-invalida')) } });
  const r = await criarClienteConversas({ base: TS, fetch: m.roteador.fetch }).listar('ydk_a_x');
  assert.equal(r.ok, false);
  assert.notEqual(r.erro.codigo, 'aparelho-nao-autorizado');
  assert.equal(textoDoErro(r.erro), MSG_CHAVE_INVALIDA);
  assert.equal(MSG_CHAVE_INVALIDA, "A chave do acesso fora de casa está errada. Peça uma nova na DM da Yui: 'gera a chave do acesso público'.");
});

test('503 acesso-publico-sem-chave no público vira "ainda não foi ligado"', async () => {
  const m = montar({ destinos: { [TS]: 'rede', [PUB]: () => resp(503, erroCorpo('acesso-publico-sem-chave')) } });
  const r = await criarClienteConversas({ base: TS, fetch: m.roteador.fetch }).listar('ydk_a_x');
  assert.equal(textoDoErro(r.erro), MSG_PUBLICO_DESLIGADO);
  assert.equal(MSG_PUBLICO_DESLIGADO, 'O acesso fora de casa ainda não foi ligado.');
});

test('condições da Liz: 403 pareamento-publico-fechado e 503 ocupado no público viram frases claras', async () => {
  const fechado = montar({ destinos: { [TS]: 'rede', [PUB]: () => resp(403, erroCorpo('pareamento-publico-fechado')) } });
  const r1 = await criarClienteConversas({ base: TS, fetch: fechado.roteador.fetch }).listar('ydk_a_x');
  assert.equal(textoDoErro(r1.erro), MSG_PAREAMENTO_FECHADO);
  assert.match(MSG_PAREAMENTO_FECHADO, /libera o pareamento público/);
  const ocupado = montar({ destinos: { [TS]: 'rede', [PUB]: () => resp(503, erroCorpo('ocupado')) } });
  const r2 = await criarClienteConversas({ base: TS, fetch: ocupado.roteador.fetch }).listar('ydk_a_x');
  assert.equal(textoDoErro(r2.erro), MSG_PUBLICO_OCUPADO);
  const emUso = montar({ destinos: { [TS]: 'rede', [PUB]: () => resp(409, erroCorpo('pareamento-publico-em-uso')) } });
  const r3 = await criarClienteConversas({ base: TS, fetch: emUso.roteador.fetch }).listar('ydk_a_x');
  assert.equal(textoDoErro(r3.erro), MSG_PAREAMENTO_EM_USO);
});

test('outros 401 do público seguem como vieram (o token do aparelho vale nos dois caminhos)', async () => {
  const m = montar({ destinos: { [TS]: 'rede', [PUB]: () => resp(401, erroCorpo('aparelho-nao-autorizado')) } });
  const r = await criarClienteConversas({ base: TS, fetch: m.roteador.fetch }).listar('ydk_a_x');
  assert.equal(r.erro.codigo, 'aparelho-nao-autorizado');
});

test('um endereço só: comporta-se como hoje (sem sonda, sem cabeçalho, sem público)', async () => {
  const m = montar({ lista: TS });
  assert.equal(m.roteador.temPublico, false);
  await get(m.roteador);
  assert.equal(m.chamadas.length, 1);
  assert.equal(m.chamadas[0].caminho, '/v1/desktop/resumo');
  assert.equal(m.chamadas[0].headers[CABECALHO_CHAVE_APP], undefined);
});

test('endereços de fora da lista passam direto, sem chave', async () => {
  const m = montar();
  await m.roteador.fetch('https://outro.exemplo.com/x', { headers: {} });
  assert.equal(m.chamadas.length, 1);
  assert.equal(m.chamadas[0].url, 'https://outro.exemplo.com/x');
  assert.equal(m.chamadas[0].headers[CABECALHO_CHAVE_APP], undefined);
});

test('pedidos simultâneos dividem uma sonda só', async () => {
  const m = montar();
  await Promise.all([get(m.roteador), get(m.roteador), get(m.roteador)]);
  assert.equal(sondas(m), 1);
});

test('a chave nunca aparece em log nem em texto de erro', async () => {
  const cenarios = [
    { destinos: { [TS]: 'rede', [PUB]: () => resp(401, erroCorpo('chave-app-invalida')) } },
    { destinos: { [TS]: 'rede', [PUB]: () => resp(503, erroCorpo('acesso-publico-sem-chave')) } },
    { destinos: { [TS]: 'rede', [PUB]: 'rede' } },
    { destinos: { [TS]: 'rede' } },
  ];
  for (const c of cenarios) {
    const m = montar(c);
    const r = await criarClienteConversas({ base: TS, fetch: m.roteador.fetch }).listar('ydk_a_x');
    if (!r.ok) assert.equal(JSON.stringify(r.erro).includes(CHAVE), false);
    assert.equal(m.logs.join('\n').includes(CHAVE), false);
  }
  const sem = montar({ chave: null, destinos: { [TS]: 'rede' } });
  const r = await criarClienteConversas({ base: TS, fetch: sem.roteador.fetch }).listar('ydk_a_x');
  assert.equal(JSON.stringify(r).includes(CHAVE), false);
});

test('chave: limpeza e validação', () => {
  assert.equal(limparChave('  abc-DEF_123  '), 'abc-DEF_123');
  assert.equal(limparChave(''), null);
  assert.equal(limparChave('com espaço'), null);
  assert.equal(limparChave('açaí'), null);
  assert.equal(limparChave('a'.repeat(201)), null);
  assert.equal(limparChave(null), null);
});

test('cofre: a credencial do aparelho e a chave ficam em itens separados', async () => {
  assert.notEqual(ITEM_DA_CREDENCIAL, ITEM_DA_CHAVE_PUBLICA);
  assert.equal(ITEM_DA_CREDENCIAL, 'yui.aparelho.v1');
  const itens = new Map([[ITEM_DA_CREDENCIAL, '{"versao":1}']]);
  const cofre = criarCofreDaChave({
    ler: async (n) => itens.get(n) ?? null,
    gravar: async (n, v) => { itens.set(n, v); },
    apagar: async (n) => { itens.delete(n); },
  });
  assert.equal(await cofre.carregar(), null, 'não confunde a credencial com a chave');
  assert.equal(await cofre.salvar('  ' + CHAVE + ' '), true);
  assert.equal(itens.get(ITEM_DA_CHAVE_PUBLICA), CHAVE);
  assert.equal(itens.get(ITEM_DA_CREDENCIAL), '{"versao":1}', 'a credencial do aparelho não foi tocada');
  assert.equal(await cofre.carregar(), CHAVE);
  assert.equal(await cofre.salvar('chave ruim'), false);
  await cofre.apagar();
  assert.equal(itens.has(ITEM_DA_CHAVE_PUBLICA), false);
  assert.equal(itens.get(ITEM_DA_CREDENCIAL), '{"versao":1}', 'apagar a chave não apaga a credencial');
  assert.equal(await cofre.carregar(), null);
});

test('cofre: erro do SecureStore não derruba nada', async () => {
  const falha = async () => { throw new Error('x'); };
  const cofre = criarCofreDaChave({ ler: falha, gravar: falha, apagar: falha });
  assert.equal(await cofre.carregar(), null);
  assert.equal(await cofre.salvar(CHAVE), false);
  await cofre.apagar();
});

test('conexão pelo roteador: 401 de chave errada NÃO apaga a credencial do aparelho', async () => {
  const credencial = { versao: 1, renovacao: 'ydk_r_x', renovacaoExpiraEm: '2027-01-01T00:00:00.000Z', aparelhoId: 'a1', aparelho: 'Celular', servidor: TS };
  const cofre = { guardado: credencial, apagou: 0, carregar: async () => cofre.guardado, salvar: async (v) => { cofre.guardado = v; return true; }, apagar: async () => { cofre.apagou += 1; cofre.guardado = null; } };
  const m = montar({ destinos: { [TS]: 'rede', [PUB]: () => resp(401, erroCorpo('chave-app-invalida')) } });
  const conexao = criarConexaoMovel({
    resolverBase: () => ({ ok: true, base: TS }), servidorAceito: () => true, cofre, fetch: m.roteador.fetch,
    aleatorio: (n) => new Uint8Array(n), sha256Hex: async () => 'h', agendar: () => () => undefined,
  });
  await conexao.restaurar();
  const r = await conexao.chamar(async () => ({ ok: true, dados: 1 }));
  assert.equal(r.ok, false);
  assert.equal(textoDoErro(r.erro), MSG_CHAVE_INVALIDA);
  assert.equal(cofre.apagou, 0, 'a credencial continua guardada');
  assert.equal(conexao.estado().estado, 'conectado');
  conexao.encerrar();
});

test('conexão pelo roteador: o pareamento pode começar pelo público, com a chave', async () => {
  const m = montar({
    destinos: {
      [TS]: 'rede',
      [PUB]: (c) => (c.caminho === '/v1/desktop/pareamento' ? resp(200, { pedidoId: 'p1', codigo: '123456', expiraEmSegundos: 600 }) : resp(200, {})),
    },
  });
  const conexao = criarConexaoMovel({
    resolverBase: () => ({ ok: true, base: TS }), servidorAceito: () => true,
    cofre: { carregar: async () => null, salvar: async () => true, apagar: async () => undefined },
    fetch: m.roteador.fetch, aleatorio: (n) => new Uint8Array(n), sha256Hex: async () => 'h',
    dormir: () => new Promise(() => undefined),
  });
  await conexao.conectar('Meu celular');
  const noPublico = m.chamadas.filter((c) => c.origem === PUB);
  assert.ok(noPublico.length >= 1, 'o pedido de pareamento foi ao público');
  assert.equal(noPublico[0].headers[CABECALHO_CHAVE_APP], CHAVE);
  assert.equal(JSON.stringify(conexao.estado()).includes(CHAVE), false);
  conexao.encerrar();
});
