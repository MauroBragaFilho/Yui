// Conexão do celular com a Yui (M0), com fetch falso e relógio falso (sem rede, sem esperar de verdade):
// pareamento, token, renovação com tolerância e espera crescente, 401, restauração do cofre e "desconectar".
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { bytesParaHex, criarConexaoMovel, hexParaBytes, lerCredencial, limparNomeDoAparelho } from '../movel/conexaoLogic.ts';

const BASE = 'https://notebook.ts.net:3939';
const resp = (status, corpo) => ({ status, text: async () => (corpo === undefined ? '' : JSON.stringify(corpo)) });
const erroCorpo = (code) => ({ error: { code, message: 'x' } });

const sha256Hex = async (bytes) => crypto.createHash('sha256').update(Buffer.from(bytes)).digest('hex');
const aleatorio = (n) => new Uint8Array(n).map((_, i) => (i * 7 + 3) % 256);

function credenciais(n, agora, acessoMs = 15 * 60_000) {
  return {
    acesso: `ydk_a_acesso${n}`, acessoExpiraEm: new Date(agora + acessoMs).toISOString(),
    renovacao: `ydk_r_renov${n}`, renovacaoExpiraEm: new Date(agora + 30 * 86_400_000).toISOString(),
  };
}

function cofreFalso(inicial = null) {
  const c = { guardado: inicial, salvou: 0, apagou: 0 };
  c.carregar = async () => c.guardado;
  c.salvar = async (v) => { c.guardado = structuredClone(v); c.salvou += 1; return true; };
  c.apagar = async () => { c.guardado = null; c.apagou += 1; };
  return c;
}

/** Monta a conexão com relógio manual, agenda manual e uma "Yui" falsa que responde pelo roteiro. */
function montar({ rota, cofre = cofreFalso(), base = { ok: true, base: BASE }, servidorAceito = () => true } = {}) {
  const relogio = { t: Date.parse('2026-11-30T12:00:00.000Z') };
  const chamadas = [];
  const agenda = [];
  const f = async (url, init) => {
    const caminho = url.replace(BASE, '');
    const reg = { metodo: init.method, caminho, headers: init.headers, corpo: init.body ? JSON.parse(init.body) : undefined };
    chamadas.push(reg);
    return rota(reg, relogio.t);
  };
  const conexao = criarConexaoMovel({
    resolverBase: () => base, servidorAceito, cofre, fetch: f, agora: () => relogio.t,
    aleatorio, sha256Hex, dormir: async () => { relogio.t += 2000; }, intervaloDeConsultaMs: 2000,
    agendar: (fn, ms) => { const item = { fn, ms }; agenda.push(item); return () => { item.cancelada = true; }; },
  });
  return { conexao, cofre, chamadas, agenda, relogio };
}

const aguardar = (conexao, pred) => new Promise((resolver) => {
  if (pred(conexao.estado())) return resolver(conexao.estado());
  const parar = conexao.aoMudar((e) => { if (pred(e)) { parar(); resolver(e); } });
});

test('limparNomeDoAparelho e conversão hex', () => {
  assert.equal(limparNomeDoAparelho('  Meu\n celular\t ', 'x'), 'Meu celular');
  assert.equal(limparNomeDoAparelho('   ', 'Celular'), 'Celular');
  assert.equal(limparNomeDoAparelho('a'.repeat(100), 'x').length, 60);
  assert.equal(bytesParaHex(new Uint8Array([0, 15, 255])), '000fff');
  assert.deepEqual([...hexParaBytes('000fff')], [0, 15, 255]);
});

test('pareamento: manda plataforma android e o sha256 dos BYTES do segredo; mostra o código; aprova; guarda só a renovação no cofre', async () => {
  let consultas = 0;
  const { conexao, cofre, chamadas } = montar({
    rota: (req, agora) => {
      if (req.caminho === '/v1/desktop/parear') return resp(200, { pedidoId: 'p1', codigo: '123-456', expiraEmSegundos: 300 });
      if (req.caminho === '/v1/desktop/parear/p1') {
        consultas += 1;
        return consultas < 3 ? resp(202, { estado: 'pendente', code: 'pareamento-pendente' }) : resp(200, { estado: 'aprovado', aparelhoId: 'ap1', ...credenciais(1, agora) });
      }
      return resp(404, erroCorpo('rota-nao-encontrada'));
    },
  });
  const r = await conexao.conectar('  Meu A51 ');
  assert.equal(r.ok, true);
  assert.equal(r.dados.codigo, '123-456');
  assert.deepEqual(conexao.estado().estado, 'pareando');
  assert.equal(conexao.estado().codigo, '123-456');

  const conectado = await aguardar(conexao, (e) => e.estado === 'conectado');
  assert.deepEqual(conectado, { estado: 'conectado', aparelho: 'Meu A51', aparelhoId: 'ap1', servidor: BASE });
  assert.equal(JSON.stringify(conectado).includes('ydk_'), false, 'o estado público não leva token');

  const pedido = chamadas[0];
  assert.equal(pedido.metodo, 'POST');
  assert.equal(pedido.corpo.aparelho, 'Meu A51');
  assert.equal(pedido.corpo.plataforma, 'android');
  assert.match(pedido.corpo.segredoHash, /^[0-9a-f]{64}$/);
  const consulta = chamadas[1];
  assert.equal(consulta.metodo, 'GET');
  assert.match(consulta.headers['X-Yui-Segredo'], /^[0-9a-f]{64}$/);
  // o servidor confere sha256(bytes do segredo) == segredoHash
  assert.equal(crypto.createHash('sha256').update(Buffer.from(consulta.headers['X-Yui-Segredo'], 'hex')).digest('hex'), pedido.corpo.segredoHash);

  assert.equal(cofre.guardado.renovacao, 'ydk_r_renov1');
  assert.equal(cofre.guardado.servidor, BASE);
  assert.equal('acesso' in cofre.guardado, false, 'o token de acesso nunca vai ao cofre');
});

test('pareamento recusado, expirado e erro do pedido viram estado erro com frase em português', async () => {
  const caso = async (status, code) => {
    const { conexao } = montar({
      rota: (req) => (req.caminho === '/v1/desktop/parear' ? resp(200, { pedidoId: 'p', codigo: '111-222', expiraEmSegundos: 300 }) : resp(status, erroCorpo(code))),
    });
    await conexao.conectar('X');
    return aguardar(conexao, (e) => e.estado === 'erro');
  };
  assert.equal((await caso(403, 'pareamento-negado')).erro.mensagem, 'O pareamento foi recusado');
  assert.equal((await caso(410, 'pareamento-expirado')).erro.codigo, 'pareamento-expirado');
});

test('pareamento: o código vence sem resposta e a espera acaba em pareamento-expirado', async () => {
  const { conexao } = montar({
    rota: (req) => (req.caminho === '/v1/desktop/parear' ? resp(200, { pedidoId: 'p', codigo: '1', expiraEmSegundos: 10 }) : resp(202, { estado: 'pendente' })),
  });
  await conexao.conectar('X');
  const e = await aguardar(conexao, (s) => s.estado === 'erro');
  assert.equal(e.erro.codigo, 'pareamento-expirado');
});

test('pareamento: DM que não saiu (503) e Yui fora do ar viram erro; cancelar volta ao início', async () => {
  const a = montar({ rota: () => resp(503, erroCorpo('aviso-indisponivel')) });
  const r = await a.conexao.conectar('X');
  assert.equal(r.ok, false);
  assert.equal(a.conexao.estado().estado, 'erro');

  const b = montar({ rota: (req) => (req.caminho === '/v1/desktop/parear' ? resp(200, { pedidoId: 'p', codigo: '1', expiraEmSegundos: 300 }) : resp(202, {})) });
  await b.conexao.conectar('X');
  b.conexao.cancelarPareamento();
  assert.deepEqual(b.conexao.estado(), { estado: 'nao-conectado' });
});

test('sem https válido no build: falha fechada, sem chamar a rede', async () => {
  const { conexao, chamadas } = montar({ base: { ok: false, motivo: 'Abra o Tailscale no celular e tente de novo' }, rota: () => resp(500) });
  const r = await conexao.conectar('X');
  assert.equal(r.ok, false);
  assert.equal(r.erro.mensagem, 'Abra o Tailscale no celular e tente de novo');
  assert.equal(chamadas.length, 0);
  assert.equal(conexao.estado().estado, 'erro');
});

async function conectada(extra = {}) {
  const cred = { versao: 1, renovacao: 'ydk_r_renov0', renovacaoExpiraEm: '2026-12-30T00:00:00.000Z', aparelhoId: 'ap1', aparelho: 'Meu A51', servidor: BASE };
  const m = montar({ cofre: cofreFalso(cred), ...extra });
  await m.conexao.restaurar();
  return m;
}

test('restaurar: reabre a credencial do cofre, renova o acesso e agenda a próxima renovação antes de vencer', async () => {
  let n = 0;
  const m = await conectada({ rota: (req, agora) => (req.caminho === '/v1/desktop/token' ? resp(200, credenciais(++n, agora)) : resp(404, erroCorpo('x'))) });
  assert.equal(m.conexao.estado().estado, 'conectado');
  const acesso = await m.conexao.obterAcesso();
  assert.deepEqual(acesso, { ok: true, dados: 'ydk_a_acesso1' });
  assert.equal(m.chamadas.filter((c) => c.caminho === '/v1/desktop/token').length, 1, 'uma renovação só, mesmo com duas chamadas em voo');
  assert.equal(m.chamadas[0].corpo.renovacao, 'ydk_r_renov0');
  assert.equal(m.cofre.guardado.renovacao, 'ydk_r_renov1', 'a renovação nova é gravada na hora');
  const agendada = m.agenda.filter((a) => !a.cancelada).at(-1);
  assert.equal(agendada.ms, 15 * 60_000 - 60_000, 'renova 60 s antes de vencer');
  // acesso ainda válido: não renova de novo
  await m.conexao.obterAcesso();
  assert.equal(m.chamadas.length, 1);
});

test('restaurar: credencial de OUTRO servidor é ignorada', async () => {
  const cred = { versao: 1, renovacao: 'ydk_r_x', renovacaoExpiraEm: 'z', aparelhoId: 'a', aparelho: 'n', servidor: 'https://outra.ts.net' };
  const m = montar({ cofre: cofreFalso(cred), servidorAceito: (s) => s === BASE, rota: () => resp(500) });
  await m.conexao.restaurar();
  assert.equal(m.conexao.estado().estado, 'nao-conectado');
  assert.equal(m.chamadas.length, 0);
});

test('renovação com a rede fora: NÃO apaga a credencial, reusa a MESMA renovação e a espera cresce até o teto', async () => {
  let falhar = true;
  const m = await conectada({ rota: (req, agora) => { if (falhar) throw new TypeError('rede'); return resp(200, credenciais(9, agora)); } });
  assert.equal((await m.conexao.obterAcesso()).erro.codigo, 'yui-fora-do-ar');
  assert.equal(m.cofre.apagou, 0);
  const esperas = [];
  const ultima = () => m.agenda.filter((a) => !a.cancelada).at(-1);
  esperas.push(ultima().ms);
  for (let i = 0; i < 4; i++) { ultima().fn(); await new Promise((r) => setImmediate(r)); esperas.push(ultima().ms); }
  assert.deepEqual(esperas, [5000, 10000, 20000, 30000, 30000]);
  assert.ok(m.chamadas.every((c) => c.corpo.renovacao === 'ydk_r_renov0'), 'sempre a mesma renovação');
  falhar = false;
  ultima().fn();
  await new Promise((r) => setImmediate(r));
  assert.equal(m.cofre.guardado.renovacao, 'ydk_r_renov9');
});

test('renovação reutilizada ou aparelho revogado: apaga a credencial e volta a nao-conectado', async () => {
  for (const code of ['renovacao-reutilizada', 'aparelho-nao-autorizado']) {
    const m = await conectada({ rota: () => resp(401, erroCorpo(code)) });
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(m.conexao.estado(), { estado: 'nao-conectado' });
    assert.equal(m.cofre.guardado, null);
    assert.equal(m.conexao.estaConectado(), false);
  }
});

test('chamar: em um 401 renova UMA vez e repete; se negar de novo, o aparelho foi revogado', async () => {
  let acessosValidos = new Set(['ydk_a_acesso2']);
  let n = 0;
  const m = await conectada({ rota: (req, agora) => (req.caminho === '/v1/desktop/token' ? resp(200, credenciais(++n, agora)) : resp(404, erroCorpo('x'))) });
  const ok = await m.conexao.chamar(async (acesso) => (acessosValidos.has(acesso) ? { ok: true, dados: acesso } : { ok: false, erro: { codigo: 'aparelho-nao-autorizado', mensagem: 'x' } }));
  assert.deepEqual(ok, { ok: true, dados: 'ydk_a_acesso2' });
  assert.equal(n, 2, 'o primeiro acesso foi recusado e a conexão renovou uma vez');

  acessosValidos = new Set();
  const negado = await m.conexao.chamar(async () => ({ ok: false, erro: { codigo: 'aparelho-nao-autorizado', mensagem: 'x' } }));
  assert.equal(negado.ok, false);
  assert.deepEqual(m.conexao.estado(), { estado: 'nao-conectado' });
  assert.equal(m.cofre.guardado, null);
});

test('chamar sem conexão devolve nao-conectado; erros de outro tipo não derrubam a sessão', async () => {
  const m = montar({ rota: () => resp(500) });
  assert.equal((await m.conexao.chamar(async () => ({ ok: true, dados: 1 }))).erro.codigo, 'nao-conectado');
  let n = 0;
  const c = await conectada({ rota: (req, agora) => resp(200, credenciais(++n, agora)) });
  const r = await c.conexao.chamar(async () => ({ ok: false, erro: { codigo: 'conversa-nao-encontrada', mensagem: 'sumiu' } }));
  assert.equal(r.erro.codigo, 'conversa-nao-encontrada');
  assert.equal(c.conexao.estado().estado, 'conectado');
});

test('desconectar: avisa a Yui (POST /sair), apaga o cofre e volta ao início; sem rede NÃO apaga', async () => {
  let n = 0;
  const m = await conectada({ rota: (req, agora) => (req.caminho === '/v1/desktop/sair' ? resp(200, { ok: true }) : resp(200, credenciais(++n, agora))) });
  const r = await m.conexao.desconectar();
  assert.equal(r.ok, true);
  assert.ok(m.chamadas.some((c) => c.caminho === '/v1/desktop/sair' && c.headers.Authorization === 'Bearer ydk_a_acesso1'));
  assert.deepEqual(m.conexao.estado(), { estado: 'nao-conectado' });
  assert.equal(m.cofre.guardado, null);

  let n2 = 0;
  const m2 = await conectada({ rota: (req, agora) => { if (req.caminho === '/v1/desktop/sair') throw new TypeError('rede'); return resp(200, credenciais(++n2, agora)); } });
  const r2 = await m2.conexao.desconectar();
  assert.equal(r2.ok, false);
  assert.equal(m2.conexao.estado().estado, 'conectado', 'sem rede continua conectado para tentar de novo');
  assert.notEqual(m2.cofre.guardado, null);
});

test('chamarCliente: usa o cliente copiado do Desktop (resumo) com o acesso e a base da sessão', async () => {
  let n = 0;
  const resumo = { yui: { estado: 'ok', frase: 'Tudo certo', versao: '1', noArDesde: null }, alertas: [], pendencias: { autorizacoesDesktop: 0, planos: 0 }, proximosLembretes: [], guarda: { decisoesHoje: 0, negadasHoje: 0 } };
  const m = await conectada({ rota: (req, agora) => (req.caminho === '/v1/desktop/resumo' ? resp(200, resumo) : resp(200, credenciais(++n, agora))) });
  const r = await m.conexao.chamarCliente((c, acesso) => c.resumo(acesso));
  assert.equal(r.ok, true);
  assert.equal(r.dados.yui.frase, 'Tudo certo');
  assert.equal(m.chamadas.at(-1).headers.Authorization, 'Bearer ydk_a_acesso1');
});

test('lerCredencial: só aceita o formato completo', () => {
  const ok = { versao: 1, renovacao: 'r', renovacaoExpiraEm: 'e', aparelhoId: 'a', aparelho: 'n', servidor: 's' };
  assert.deepEqual(lerCredencial(JSON.stringify(ok)), ok);
  assert.equal(lerCredencial('lixo'), null);
  assert.equal(lerCredencial(JSON.stringify({ ...ok, versao: 2 })), null);
  assert.equal(lerCredencial(JSON.stringify({ ...ok, renovacao: '' })), null);
  assert.equal(lerCredencial(JSON.stringify({ ...ok, servidor: undefined })), null);
});
