// WhatsApp, a conexão: o que se faz a cada fechamento, o teto de aberturas, o QR, o desconectar, a presença e o envio. NADA conecta: a
// biblioteca é de mentira (um socket que acusa qualquer chamada fora do permitido) ou é a real com o connect() trocado.
// Contatos inventados, tudo em pasta temporária. Sem rede, sem WhatsApp e sem IA.
// Execução: npm run test:whatsappconexao   (node tests/test-whatsapp-conexao.js)
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as real from '../zap-lib/index.js';
import { criarConexao } from '../src/core/whatsapp/zap/conexao.js';
import { classificarQueda, esperaDaVez, criarSituacao, ESPERAS, NOME_DA_LIGACAO } from '../src/core/whatsapp/zap/ritmo.js';
import { abrirSessao, existeSessao } from '../src/core/whatsapp/zap/sessao.js';
import { criarTradutor } from '../src/core/whatsapp/zap/traducao.js';
import { abrirGuarda } from '../src/core/whatsapp/zap/guarda.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-whatsapp-conexao-'));
let passed = 0;
const failures = [];
const vivas = new Set();
const test = async (name, fn) => {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (err) {
    failures.push(name); console.log(`  FALHA ${name}\n        ${String(err?.stack ?? err).split('\n').slice(0, 8).join('\n        ')}`);
  } finally {
    for (const c of vivas) { vivas.delete(c); await c.parar(); }
  }
};
const section = (t) => console.log(`\n${t}`);
const dormir = (ms) => new Promise((r) => { setTimeout(r, ms); });
async function ate(fn, oQue, prazoMs = 2000) {
  const fim = Date.now() + prazoMs;
  while (!fn()) {
    if (Date.now() > fim) throw new Error(`não aconteceu: ${oQue}`);
    await dormir(5);
  }
}
let n = 0;
const novaPasta = () => path.join(tmp, `p${++n}`);
const comCodigo = (code) => Object.assign(new Error(`5500900001234 ${code}`), { code });
const MEU = '5500900001234:3@s.whatsapp.net';

const PERMITIDO = new Set(['ev', 'connect', 'destroy', 'logout', 'ws', 'sendMessage']);
const proibidos = [];

/** A biblioteca de mentira: só o que a conexão usa. */
function libFalsa({ destruir, sair, conectar, enviar } = {}) {
  const sockets = [];
  let ids = 0;
  const lib = {
    generateMessageIDV2: () => `3EB0FALSO${++ids}`,
    Browsers: { windows: (nome) => ['Windows', nome, '10'] },
    qrcode: () => {
      let t = '';
      return { addData: (x) => { t = x; }, make() {}, getModuleCount: () => 21, isDark: (l, c) => (l + c + t.length) % 2 === 0 };
    },
    makeWASocket: (opcoes) => {
      const ouvintes = new Map();
      const s = { opcoes, conectou: 0, destruido: 0, saiu: 0, enviados: [] };
      s.ev = {
        on: (nome, f) => { if (!ouvintes.has(nome)) ouvintes.set(nome, []); ouvintes.get(nome).push(f); },
        emit: (nome, dado) => { for (const f of [...(ouvintes.get(nome) ?? [])]) f(dado); return true; },
        off: (nome, f) => { const l = ouvintes.get(nome) ?? []; if (l.includes(f)) l.splice(l.indexOf(f), 1); },
      };
      s.quantosOuvem = (nome) => (ouvintes.get(nome) ?? []).length;
      // como na biblioteca: assíncrona, resolve quando escreve, com a mensagem montada
      s.sendMessage = async (destino, conteudo, o) => {
        s.enviados.push({ destino, conteudo, opcoes: o });
        if (enviar) await enviar(s, destino, conteudo, o);
        return { key: { remoteJid: destino, id: o.messageId, fromMe: true }, message: { extendedTextMessage: { text: conteudo.text, montada: true } } };
      };
      s.connect = async () => { s.conectou += 1; if (conectar) await conectar(); };
      s.destroy = async () => { s.destruido += 1; if (destruir) await destruir(); };
      s.logout = async () => { s.saiu += 1; if (sair) await sair(s); };
      s.ws = new EventEmitter();
      s.abrir = () => s.ev.emit('connection.update', { connection: 'open' });
      s.cair = (statusCode) => s.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode }, message: '5500900001234' } } });
      sockets.push(s);
      return new Proxy(s, {
        get(alvo, prop) {
          if (PERMITIDO.has(prop)) return alvo[prop];
          proibidos.push(String(prop));
          throw new Error('uso proibido do socket');
        },
      });
    },
  };
  return { lib, sockets, ultimo: () => sockets.at(-1) };
}

/** Sessão e chave de mentira, em memória. */
function sessaoFalsa({ existe = false, pareada = true } = {}) {
  const d = { existe, pareada, erroAoAbrir: null, erroAoSalvar: false, chaveErro: null, aberta: 0, fechada: 0, salvou: 0, apagou: 0, esqueceu: 0, temChave: existe, creds: null };
  const chaveiro = {
    existe: () => d.temChave,
    abrir: async () => { if (d.chaveErro) throw comCodigo(d.chaveErro); return Buffer.alloc(32); },
    criar: async () => { if (d.temChave) throw comCodigo('CHAVE_JA_EXISTE'); d.temChave = true; return Buffer.alloc(32); },
    apagar: () => { d.temChave = false; },
  };
  const sessoes = {
    existeSessao: () => d.existe,
    abrirSessao: () => {
      if (d.erroAoAbrir) throw comCodigo(d.erroAoAbrir);
      if (!d.existe) { d.existe = true; d.pareada = false; }
      d.aberta += 1;
      d.creds = d.pareada ? { me: { id: MEU, name: 'Ana Exemplo' }, account: {} } : {};
      return {
        creds: d.creds, keys: {},
        salvar: () => { if (d.erroAoSalvar) throw comCodigo('SESSAO_INDISPONIVEL'); d.salvou += 1; },
        pareada: () => d.pareada, final: () => (d.pareada ? '1234' : null),
        esquecerMensagens: () => { d.esqueceu += 1; }, fechar: () => { d.fechada += 1; },
      };
    },
    apagarSessao: ({ chaveiro: c }) => { c.apagar(); d.existe = false; d.apagou += 1; },
  };
  return { d, chaveiro, sessoes };
}

const traducaoFalsa = {
  aceitarHistorico: () => true,
  ignorarJid: () => false,
  criarTradutor: ({ meu }) => new Proxy({}, {
    get: (_, metodo) => (dado) => {
      if (metodo === 'duracao') return dado?.startsWith('5500900007777') ? 86_400 : null;
      if (dado === 'explode') throw new Error('5500900001234');
      return Array.isArray(dado) ? dado : [{ metodo, dado, meu: meu() }];
    },
  }),
};

function cena({ sessao: opcoesDaSessao, falsa, tempos, pasta = novaPasta(), carregar, ...resto } = {}) {
  const f = falsa ?? libFalsa();
  const s = sessaoFalsa(opcoesDaSessao);
  const c = { pasta, ...f, d: s.d, carregou: 0, avisos: 0, eventos: [], anotado: [], esperas: [] };
  c.conexao = criarConexao({
    pasta,
    registro: { anotar: (codigo) => c.anotado.push(codigo) },
    chaveiro: s.chaveiro,
    carregar: carregar ?? (async () => { c.carregou += 1; return f.lib; }),
    tempos: { espera: (degrau) => { c.esperas.push(degrau); return 15; }, pararMs: 100, logoutMs: 60, ...tempos },
    sessoes: s.sessoes,
    traducao: traducaoFalsa,
    ...resto,
  });
  vivas.add(c.conexao);
  c.iniciar = () => c.conexao.iniciar({ aoEvento: (lista) => c.eventos.push(lista), aoAviso: () => { c.avisos += 1; } });
  c.motivo = () => c.conexao.estado().motivo;
  c.situacao = () => JSON.parse(fs.readFileSync(path.join(pasta, NOME_DA_LIGACAO), 'utf8'));
  return c;
}

/** Já com sessão pareada, conectada. */
async function conectada(opcoes = {}) {
  const c = cena({ sessao: { existe: true }, ...opcoes });
  await c.iniciar();
  await ate(() => c.sockets.length === 1, 'abrir o socket');
  c.ultimo().abrir();
  assert.deepEqual(c.conexao.estado(), { conectado: true, final: '1234' });
  return c;
}

section('Ritmo');
await test('cada código de fechamento: reabrir, esperar ou parar (o desconhecido para)', () => {
  assert.equal(classificarQueda(515).acao, 'reabrir');
  for (const s of [undefined, 408, 428, 500, 502, 503, 504]) assert.equal(classificarQueda(s).acao, 'esperar', String(s));
  for (const [s, codigo] of [[401, 'desvinculado'], [440, 'substituido'], [405, 'desatualizado'], [402, 'recusado'], [403, 'recusado'],
    [406, 'recusado'], [411, 'recusado'], [463, 'recusado'], [999, 'recusado'], [200, 'recusado'], ['428', 'recusado'], [null, 'recusado']]) {
    assert.deepEqual(classificarQueda(s), { acao: 'parar', codigo }, String(s));
  }
});
await test('a escada de esperas cresce, sorteia 20% e nunca passa de 72 min', () => {
  assert.equal(esperaDaVez(0, () => 0), 24_000);
  assert.equal(esperaDaVez(0, () => 1), 36_000);
  assert.equal(esperaDaVez(2, () => 0.5), ESPERAS[2]);
  assert.equal(esperaDaVez(99, () => 1), 72 * 60_000);
  assert.equal(esperaDaVez(99, () => 5), 72 * 60_000);
});
await test('a situação: parada e aviso sobrevivem; 10 aberturas por hora; hora no futuro não conta', () => {
  const arquivo = path.join(novaPasta(), NOME_DA_LIGACAO);
  let t = 10_000_000;
  const abrir = () => criarSituacao({ arquivo, agora: () => t });
  let s = abrir();
  assert.equal(s.parada(), null);
  s.parar('recusado');
  assert.equal(abrir().avisoPendente(), 'recusado');
  s.avisoEntregue();
  assert.equal(abrir().avisoPendente(), null);
  assert.equal(abrir().parada().codigo, 'recusado');
  s.retomar();
  assert.equal(abrir().parada(), null);
  for (let i = 0; i < 10; i += 1) { assert.equal(s.faltaParaAbrir(), 0, `abertura ${i}`); s.contarAbertura(); t += 1000; }
  assert.equal(s.faltaParaAbrir(), 3_600_000 - 10_000);
  assert.equal(abrir().faltaParaAbrir(), 3_600_000 - 10_000, 'o teto vale depois de reiniciar');
  t += 3_600_000 - 10_000;
  assert.equal(s.faltaParaAbrir(), 0);
  for (let i = 0; i < 10; i += 1) s.contarAbertura();
  assert.ok(s.faltaParaAbrir() > 0, 'o teto está cheio');
  t -= 7_200_000; // o relógio voltou: tudo o que está no futuro sai
  assert.equal(s.faltaParaAbrir(), 0);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(arquivo, 'utf8'))), ['v', 'parada', 'avisada', 'aberturas']);
  s.limpar();
  assert.ok(!fs.existsSync(arquivo));
});
await test('arquivo torto não vira parada e conta como 5 aberturas agora', () => {
  for (const torto of ['{', '[]', '{"v":2}', '{"v":1,"parada":{"codigo":"Ana Exemplo","em":1},"avisada":false,"aberturas":[]}', '{"v":1,"parada":null,"avisada":false,"aberturas":["x"]}']) {
    const arquivo = path.join(novaPasta(), NOME_DA_LIGACAO);
    fs.mkdirSync(path.dirname(arquivo), { recursive: true });
    fs.writeFileSync(arquivo, torto);
    const s = criarSituacao({ arquivo, agora: () => 1000 });
    assert.equal(s.parada(), null, torto);
    for (let i = 0; i < 5; i += 1) { assert.equal(s.faltaParaAbrir(), 0, torto); s.contarAbertura(); }
    assert.ok(s.faltaParaAbrir() > 0, torto);
  }
});

section('Subida');
await test('sem sessão: sem-pareamento e a biblioteca nem é carregada', async () => {
  const c = cena();
  await c.iniciar();
  await dormir(30);
  assert.deepEqual(c.conexao.estado(), { conectado: false, motivo: 'sem-pareamento' });
  assert.equal(c.carregou, 0);
  assert.equal(c.sockets.length, 0);
});
await test('as opções do socket: só leitura, sem reconexão própria, log mudo', async () => {
  const c = await conectada();
  const o = c.ultimo().opcoes;
  assert.deepEqual(
    [o.autoConnect, o.reconnect, o.markOnlineOnConnect, o.syncFullHistory, o.countryCode, o.browser],
    [false, false, false, false, 'BR', ['Windows', 'Yui', '10']],
  );
  assert.equal(o.shouldSyncHistoryMessage, traducaoFalsa.aceitarHistorico);
  assert.equal(o.shouldIgnoreJid, traducaoFalsa.ignorarJid);
  assert.equal(await o.getMessage(), undefined);
  assert.equal(o.logger.level, 'silent');
  assert.equal(o.logger.child({}), o.logger);
  assert.ok(!('version' in o), 'a versão é a embutida');
  assert.equal(c.ultimo().conectou, 1);
});
await test('sessão pela metade (saiu no meio do QR): apaga e fica sem-pareamento', async () => {
  const c = cena({ sessao: { existe: true, pareada: false } });
  await c.iniciar();
  await ate(() => c.d.apagou === 1, 'apagar');
  assert.equal(c.motivo(), 'sem-pareamento');
  assert.equal(c.sockets.length, 0);
  assert.equal(c.d.temChave, false);
});
await test('sessão que não abre de vez: sessao-perdida, avisa e NÃO apaga', async () => {
  for (const [onde, codigo] of [['erroAoAbrir', 'SESSAO_ILEGIVEL'], ['chaveErro', 'CHAVE_ILEGIVEL'], ['chaveErro', 'CHAVE_AUSENTE']]) {
    const c = cena({ sessao: { existe: true } });
    c.d[onde] = codigo;
    await c.iniciar();
    await ate(() => c.motivo() === 'sessao-perdida', codigo);
    assert.equal(c.avisos, 1, codigo);
    assert.equal(c.d.apagou, 0, codigo);
    assert.equal(c.conexao.avisoPendente(), 'sessao-perdida');
    assert.equal(c.sockets.length, 0);
  }
});
await test('falha passageira (proteção ou banco ocupado): espera e tenta de novo', async () => {
  for (const [onde, codigo] of [['chaveErro', 'CHAVE_PROTECAO'], ['erroAoAbrir', 'SESSAO_INDISPONIVEL']]) {
    const c = cena({ sessao: { existe: true } });
    c.d[onde] = codigo;
    await c.iniciar();
    await ate(() => c.esperas.length >= 2, codigo);
    assert.equal(c.motivo(), 'esperando');
    c.d[onde] = null;
    await ate(() => c.sockets.length === 1, `conectar depois de ${codigo}`);
    assert.equal(c.avisos, 0);
    assert.equal(c.d.apagou, 0);
  }
});
await test('biblioteca não instalada: sem-biblioteca, sem repetir', async () => {
  let vezes = 0;
  const c = cena({ sessao: { existe: true }, carregar: async () => { vezes += 1; throw comCodigo('ERR_MODULE_NOT_FOUND'); } });
  await c.iniciar();
  await dormir(80);
  assert.equal(c.motivo(), 'sem-biblioteca');
  assert.equal(vezes, 1);
  assert.deepEqual(await c.conexao.parear(), { fase: 'sem-biblioteca' });
  assert.equal(c.d.apagou, 0);
});

section('Quedas');
await test('códigos fatais: para de vez, avisa uma vez, não volta nem depois de reiniciar', async () => {
  for (const [status, motivo] of [[401, 'desvinculado'], [440, 'substituido'], [405, 'desatualizado'], [403, 'recusado'], [402, 'recusado'], [999, 'recusado']]) {
    const c = await conectada();
    c.ultimo().cair(status);
    assert.equal(c.motivo(), motivo, String(status));
    assert.equal(c.ultimo().destruido, 1, String(status));
    await dormir(60);
    assert.equal(c.sockets.length, 1, `${status}: não reabre`);
    assert.equal(c.avisos, 1, String(status));
    assert.equal(c.d.apagou, status === 401 ? 1 : 0, `${status}: só desvinculado apaga a sessão`);
    assert.equal(c.situacao().parada.codigo, motivo);
    assert.ok(!JSON.stringify(c.situacao()).includes('5500900001234'));
    await c.conexao.parar();
    const depois = cena({ pasta: c.pasta, sessao: { existe: status !== 401 } });
    await depois.iniciar();
    await dormir(20);
    assert.equal(depois.sockets.length, 0, `${status}: reiniciar não insiste`);
    assert.equal(depois.carregou, 0);
    assert.equal(depois.motivo(), status === 401 ? 'sem-pareamento' : motivo);
    assert.equal(depois.conexao.avisoPendente(), motivo, 'o aviso fica pendente até ser entregue');
    depois.conexao.avisoEntregue();
    assert.equal(depois.conexao.avisoPendente(), null);
  }
});
await test('conta restringida (reachoutTimeLock): parada recusado', async () => {
  const c = await conectada();
  c.ultimo().ev.emit('connection.update', { reachoutTimeLock: { isActive: false } });
  assert.equal(c.conexao.estado().conectado, true);
  c.ultimo().ev.emit('connection.update', { reachoutTimeLock: { isActive: true } });
  assert.equal(c.motivo(), 'recusado');
  assert.equal(c.ultimo().destruido, 1);
  await dormir(50);
  assert.equal(c.sockets.length, 1);
});
await test('queda passageira: espera crescente; 10 min aberta zera a escada', async () => {
  const c = await conectada({ tempos: { estavelMs: 30 } });
  for (let i = 1; i <= 2; i += 1) {
    c.ultimo().cair(428);
    assert.equal(c.motivo(), 'esperando');
    await ate(() => c.sockets.length === i + 1, 'reabrir');
  }
  assert.deepEqual(c.esperas, [0, 1]);
  c.ultimo().abrir();
  await dormir(60);
  c.ultimo().cair(408);
  assert.deepEqual(c.esperas, [0, 1, 0]);
  assert.equal(c.avisos, 0);
});
await test('a escada não zera antes de a conexão ficar estável', async () => {
  const c = await conectada({ tempos: { estavelMs: 60_000 } });
  c.ultimo().cair(428);
  await ate(() => c.sockets.length === 2, 'reabrir');
  c.ultimo().abrir();
  c.ultimo().cair(428);
  assert.deepEqual(c.esperas, [0, 1]);
});
await test('teto também na subida e no 515: quem reinicia em laço não abre a 11ª', async () => {
  const comAberturas = async (quantas) => {
    const pasta = novaPasta();
    fs.mkdirSync(pasta, { recursive: true });
    fs.writeFileSync(path.join(pasta, NOME_DA_LIGACAO), JSON.stringify({ v: 1, parada: null, avisada: false, aberturas: Array(quantas).fill(Date.now() - 1000) }));
    const c = cena({ pasta, sessao: { existe: true } });
    await c.iniciar();
    await ate(() => c.motivo() === 'esperando' || c.sockets.length === 1, 'decidir');
    return c;
  };
  const cheia = await comAberturas(10);
  assert.equal(cheia.sockets.length, 0);
  assert.equal(cheia.motivo(), 'esperando');

  const quase = await comAberturas(9);
  assert.equal(quase.sockets.length, 1);
  quase.ultimo().cair(515);
  assert.equal(quase.sockets.length, 1);
  assert.equal(quase.motivo(), 'esperando');
});
await test('515 reabre na hora, no máximo 3 seguidas', async () => {
  const c = await conectada();
  for (let i = 0; i < 3; i += 1) c.ultimo().cair(515);
  assert.equal(c.sockets.length, 4, 'na hora, sem relógio');
  assert.deepEqual(c.esperas, []);
  c.ultimo().cair(515);
  assert.equal(c.sockets.length, 4);
  assert.equal(c.motivo(), 'esperando');
  assert.ok(c.sockets.slice(0, -1).every((s) => s.destruido === 1));
});
await test('connect() que rejeita sem avisar do fechamento vira espera', async () => {
  let falhar = true;
  const c = cena({ sessao: { existe: true }, falsa: libFalsa({ conectar: async () => { if (falhar) throw new Error('5500900001234'); } }) });
  await c.iniciar();
  await ate(() => c.esperas.length >= 1, 'esperar');
  falhar = false;
  await ate(() => c.sockets.length >= 2, 'reabrir');
});
await test('teto: no máximo 10 aberturas por hora, e o pedido de parear responde "espere"', async () => {
  const c = await conectada({ tempos: { espera: () => 1 } });
  for (let i = 0; i < 20; i += 1) {
    const quantos = c.sockets.length;
    c.ultimo().cair(428);
    await dormir(8);
    if (c.sockets.length === quantos) break;
  }
  assert.equal(c.sockets.length, 10);
  assert.equal(c.motivo(), 'esperando');
  assert.deepEqual(await c.conexao.parear(), { fase: 'espere' });
  assert.equal(c.sockets.length, 10);
});

section('Eventos e gravação');
await test('eventos vão em lotes de até 500, em ordem e com folga; lançar não derruba; socket velho é ignorado', async () => {
  const c = await conectada();
  const velho = c.ultimo();
  const itens = Array.from({ length: 1201 }, (_, i) => ({ i }));
  velho.ev.emit('messaging-history.set', itens);
  velho.ev.emit('messages.upsert', 'explode');
  velho.ev.emit('messages.upsert', [{ i: 1201 }]);
  assert.equal(c.eventos.length, 0, 'entrega fora do ouvinte');
  await new Promise((r) => { setImmediate(r); });
  assert.equal(c.eventos.length, 1, 'um lote por volta');
  await ate(() => c.eventos.flat().length === 1202, 'entregar tudo');
  assert.deepEqual(c.eventos.map((l) => l.length), [500, 500, 202]);
  assert.deepEqual(c.eventos.flat().map((e) => e.i), [...Array(1202).keys()]);
  assert.ok(c.anotado.includes('evento-falhou'));
  velho.cair(428);
  await ate(() => c.sockets.length === 2, 'reabrir');
  velho.ev.emit('messages.upsert', [{ i: 'velho' }]);
  velho.cair(403);
  await dormir(20);
  assert.equal(c.eventos.flat().length, 1202);
  assert.equal(c.avisos, 0, 'o fechamento de um socket velho não para nada');
});
await test('cada evento da biblioteca vai para a função certa da tradução', async () => {
  const c = await conectada();
  const nomes = ['messaging-history.set', 'messages.upsert', 'messages.update', 'messages.delete', 'chats.upsert', 'chats.update', 'chats.delete',
    'contacts.upsert', 'contacts.update', 'groups.upsert', 'groups.update', 'lid-mapping.update'];
  for (const nome of nomes) c.ultimo().ev.emit(nome, { nome });
  await ate(() => c.eventos.flat().length === nomes.length, 'traduzir');
  assert.deepEqual(c.eventos.flat().map((e) => e.metodo), ['historico', 'mensagens', 'atualizacoes', 'apagadas', 'conversas', 'conversas',
    'conversasApagadas', 'contatos', 'contatos', 'grupos', 'grupos', 'par']);
  assert.deepEqual(c.eventos.flat()[0].meu, { id: MEU, lid: undefined });
});
await test('ao abrir, o par LID/número do próprio dono vai para a tradução', async () => {
  const c = cena({ sessao: { existe: true } });
  await c.iniciar();
  await ate(() => c.sockets.length === 1, 'abrir o socket');
  c.d.creds.me.lid = '111222333@lid';
  c.ultimo().abrir();
  await ate(() => c.eventos.flat().length === 1, 'emitir o par');
  assert.deepEqual([c.eventos[0][0].metodo, c.eventos[0][0].dado], ['par', { lid: '111222333@lid', pn: MEU }]);
});
await test('creds.update grava; gravação que falha fecha o socket e espera', async () => {
  const c = await conectada();
  c.ultimo().ev.emit('creds.update', {});
  assert.equal(c.d.salvou, 1);
  c.d.erroAoSalvar = true;
  const s = c.ultimo();
  s.ev.emit('creds.update', {});
  assert.equal(s.destruido, 1);
  assert.equal(c.motivo(), 'esperando');
  assert.ok(c.anotado.includes('sessao-nao-gravou'));
});
await test('o nome do dono entra nas creds ANTES do ouvinte da biblioteca (senão ele manda presença)', async () => {
  const c = await conectada();
  let visto = null;
  c.ultimo().ev.on('creds.update', () => { visto = c.d.creds.me.name; });
  c.ultimo().ev.emit('creds.update', { me: { id: MEU, name: 'Bruno Teste' } });
  assert.equal(visto, 'Bruno Teste');
});

section('QR');
await test('abrindo, qr, conectando, conectado: a matriz troca, o texto não sai e um pareamento por vez', async () => {
  const c = cena();
  await c.iniciar();
  const [um, dois] = await Promise.all([c.conexao.parear(), c.conexao.parear()]);
  assert.deepEqual([um, dois], [{ fase: 'abrindo' }, { fase: 'abrindo' }]);
  await ate(() => c.sockets.length === 1, 'abrir o socket');
  assert.deepEqual(c.conexao.qr(), { fase: 'abrindo' });
  assert.deepEqual(await c.conexao.parear(), { fase: 'abrindo' });
  const s = c.ultimo();
  s.ev.emit('connection.update', { qr: 'TEXTO-SECRETO-1' });
  const q = c.conexao.qr();
  assert.equal(q.fase, 'qr');
  assert.equal(q.lado, 21);
  assert.match(q.bits, /^[01]{441}$/);
  s.ev.emit('connection.update', { qr: 'TEXTO-SECRETO-22' });
  assert.notEqual(c.conexao.qr().bits, q.bits);
  assert.ok(!JSON.stringify([c.conexao.qr(), c.conexao.estado(), c.anotado]).includes('SECRETO'));
  c.d.pareada = true;
  s.ev.emit('connection.update', { isNewLogin: true, qr: undefined });
  assert.deepEqual(c.conexao.qr(), { fase: 'conectando' });
  s.cair(515);
  assert.equal(c.sockets.length, 2, 'o 515 reabre na hora');
  c.ultimo().abrir();
  assert.deepEqual(c.conexao.qr(), { fase: 'conectado', final: '1234' });
  assert.deepEqual(await c.conexao.parear(), { fase: 'conectado' });
  assert.equal(c.sockets.length, 2);
  assert.equal(c.avisos, 0);
});
await test('QR esgotado, erro ou prazo: venceu, apaga a sessão e nunca renova sozinho', async () => {
  for (const [nome, derrubar, fase] of [
    ['refs esgotadas', (c) => c.ultimo().cair(408), 'venceu'], ['erro', (c) => c.ultimo().cair(500), 'venceu'], ['prazo', () => {}, 'venceu'],
    ['515 sem parear', (c) => c.ultimo().cair(515), 'venceu'], ['401', (c) => c.ultimo().cair(401), 'venceu'],
    ['recusado', (c) => c.ultimo().cair(403), 'recusado'], ['velho', (c) => c.ultimo().cair(405), 'desatualizado'],
  ]) {
    const c = cena({ tempos: { pareamentoMs: nome === 'prazo' ? 40 : 5000 } });
    await c.iniciar();
    await c.conexao.parear();
    await ate(() => c.sockets.length === 1, 'abrir');
    c.ultimo().ev.emit('connection.update', { qr: 'x' });
    derrubar(c);
    await ate(() => c.motivo() === fase, `${nome}: ${fase}`);
    await dormir(40);
    assert.equal(c.sockets.length, 1, nome);
    assert.equal(c.ultimo().destruido, 1, nome);
    assert.equal(c.d.existe, false, nome);
    assert.equal(c.d.temChave, false, nome);
    assert.deepEqual(c.conexao.qr(), { fase }, nome);
    assert.equal(c.avisos, 0, nome);
    assert.deepEqual(await c.conexao.parear(), { fase: 'abrindo' }, `${nome}: o dono pede outro`);
  }
});
await test('com sessão boa parada ou esperando, parear reconecta já, sem QR', async () => {
  const parada = await conectada();
  parada.ultimo().cair(403);
  assert.deepEqual(await parada.conexao.parear(), { fase: 'conectando' });
  assert.equal(parada.sockets.length, 2);
  assert.equal(parada.d.apagou, 0);
  assert.equal(parada.situacao().parada, null);
  assert.equal(parada.conexao.avisoPendente(), null);

  const esperando = await conectada({ tempos: { espera: () => 60_000 } });
  esperando.ultimo().cair(428);
  assert.deepEqual(await esperando.conexao.parear(), { fase: 'conectando' });
  assert.equal(esperando.sockets.length, 2);
});
await test('sessão perdida: parear apaga e começa um QR novo', async () => {
  const c = cena({ sessao: { existe: true } });
  c.d.erroAoAbrir = 'SESSAO_ILEGIVEL';
  await c.iniciar();
  await ate(() => c.motivo() === 'sessao-perdida', 'perder');
  c.d.erroAoAbrir = null;
  assert.deepEqual(await c.conexao.parear(), { fase: 'abrindo' });
  await ate(() => c.sockets.length === 1, 'abrir');
  assert.equal(c.d.apagou, 1);
  c.ultimo().ev.emit('connection.update', { qr: 'x' });
  assert.equal(c.conexao.qr().fase, 'qr');
});

section('Desconectar e parar');
await test('desconectar: logout no celular, apaga sessão e situação, sem aviso', async () => {
  const falsa = libFalsa({ sair: async (s) => { s.cair(401); } }); // a biblioteca fecha com 401 dentro do logout
  const c = await conectada({ falsa });
  c.ultimo().ev.emit('messages.upsert', [{ i: 1 }]);
  assert.deepEqual(await c.conexao.desconectar(), { ok: true, noCelular: true });
  assert.equal(c.ultimo().saiu, 1);
  assert.equal(c.ultimo().destruido, 1);
  assert.equal(c.d.existe, false);
  assert.equal(c.d.temChave, false);
  assert.ok(!fs.existsSync(path.join(c.pasta, NOME_DA_LIGACAO)));
  assert.equal(c.motivo(), 'sem-pareamento');
  assert.equal(c.avisos, 0);
  await dormir(30);
  assert.equal(c.eventos.length, 0, 'o que estava na fila não é guardado');
});
await test('logout que trava ou falha: esquece deste lado e diz que o celular não soube', async () => {
  for (const sair of [() => new Promise(() => {}), async () => { throw new Error('5500900001234'); }]) {
    const c = await conectada({ falsa: libFalsa({ sair }) });
    const t = Date.now();
    assert.deepEqual(await c.conexao.desconectar(), { ok: true, noCelular: false });
    assert.ok(Date.now() - t < 1000);
    assert.equal(c.d.existe, false);
  }
});
await test('desconectar sem conexão: não chama logout e apaga', async () => {
  const c = await conectada({ tempos: { espera: () => 60_000 } });
  c.ultimo().cair(428);
  assert.deepEqual(await c.conexao.desconectar(), { ok: true, noCelular: false });
  assert.equal(c.ultimo().saiu, 0);
  assert.equal(c.d.existe, false);
  const vazia = cena();
  await vazia.iniciar();
  assert.deepEqual(await vazia.conexao.desconectar(), { ok: true, noCelular: false });
  assert.equal(vazia.carregou, 0);
});
await test('parar: entrega o que faltava, fecha a sessão, responde mesmo com destroy travado e não reabre', async () => {
  const c = await conectada({ falsa: libFalsa({ destruir: () => new Promise(() => {}) }) });
  c.ultimo().ev.emit('messages.upsert', [{ i: 1 }]);
  const t = Date.now();
  await c.conexao.parar();
  assert.ok(Date.now() - t < 1000);
  assert.equal(c.eventos.flat().length, 1);
  assert.equal(c.d.fechada, 1);
  assert.equal(c.d.apagou, 0);
  assert.equal(c.conexao.estado().conectado, false);
  await c.iniciar();
  await ate(() => c.sockets.length === 2, 'voltar depois de parar');
});
await test('parar: o que a biblioteca solta ao destruir é entregue e gravado, e a queda dele não conta', async () => {
  let recusar;
  const c = await conectada({ falsa: libFalsa({ conectar: () => new Promise((_, r) => { recusar = r; }) }) });
  const s = c.ultimo();
  let fechadaAoGravar = null;
  s.destroy = async () => { // como na biblioteca: fecha, rejeita o connect() pendente e descarrega o que segurava
    await dormir(5);
    s.ev.emit('messages.upsert', [{ i: 'no buffer' }]);
    s.ev.emit('creds.update', {});
    fechadaAoGravar = c.d.fechada;
    s.cair(428);
    recusar(new Error('5500900001234'));
    await dormir(5);
  };
  await c.conexao.parar();
  assert.deepEqual(c.eventos.flat(), [{ i: 'no buffer' }]);
  assert.deepEqual([c.d.salvou, fechadaAoGravar, c.d.fechada], [1, 0, 1], 'a sessão só fecha depois do destroy');
  assert.equal(c.motivo(), 'esperando');
  assert.deepEqual([c.esperas, c.avisos, c.sockets.length], [[], 0, 1]);
  s.ev.emit('messages.upsert', [{ i: 'depois' }]);
  await dormir(20);
  assert.equal(c.eventos.flat().length, 1, 'depois de parado o socket não vale mais');
});
await test('desconectar continua descartando o que a biblioteca solta ao destruir', async () => {
  const c = await conectada();
  const s = c.ultimo();
  s.destroy = async () => { s.ev.emit('messages.upsert', [{ i: 'no buffer' }]); };
  await c.conexao.desconectar();
  await dormir(20);
  assert.equal(c.eventos.length, 0);
});
await test('apagar tudo descarta a fila que ainda não foi entregue', async () => {
  const c = await conectada();
  c.ultimo().ev.emit('messages.upsert', [{ i: 1 }]);
  await c.conexao.esquecer();
  await dormir(20);
  assert.equal(c.eventos.length, 0);
});
await test('parar cancela a espera marcada', async () => {
  const c = await conectada();
  c.ultimo().cair(428);
  await c.conexao.parar();
  await dormir(60);
  assert.equal(c.sockets.length, 1);
});
await test('parar enquanto a chave ainda abre: nada conecta depois', async () => {
  let soltar;
  const c = cena({ sessao: { existe: true }, carregar: () => new Promise((r) => { soltar = r; }) });
  await c.iniciar();
  await c.conexao.parar();
  soltar(c.lib);
  await dormir(30);
  assert.equal(c.sockets.length, 0);
});
await test('esquecer apaga os segredos das mensagens, com a sessão aberta ou fechada; enviar é só leitura', async () => {
  const c = await conectada();
  await c.conexao.esquecer();
  assert.equal(c.d.esqueceu, 1);
  await c.conexao.parar();
  await c.conexao.esquecer();
  assert.equal(c.d.esqueceu, 2);
  assert.equal(c.d.fechada, 2);
  assert.deepEqual(await c.conexao.enviar({ destino: MEU, texto: 'oi', chave: 'a:1' }), { estado: 'falhou', motivo: 'so-leitura' });
  assert.equal(c.ultimo().saiu, 0);
});
section('Envio');
const ACEITE = 'CB:ack,class:message';
const ANA = '5500900005678@s.whatsapp.net';
const FAMILIA = '5500900001234-1600000000@g.us';
const idDe = (s, i = s.enviados.length - 1) => s.enviados[i].opcoes.messageId;
const aceitar = (s, extra = {}, i) => s.ws.emit(ACEITE, { tag: 'ack', attrs: { class: 'message', id: idDe(s, i), from: '999@lid', ...extra } });
const recibo = (s, status, extra = {}) => s.ev.emit('messages.update', [{ key: { remoteJid: ANA, id: idDe(s), fromMe: true, ...extra }, update: { status } }]);
const INCERTO = { estado: 'incerto' };
const ENVIADO = { estado: 'enviado' };
const ENTREGUE = { estado: 'entregue' };
const falha = (motivo) => ({ estado: 'falhou', motivo });

async function paraEnviar({ tempos, ...opcoes } = {}) {
  return conectada({ podeEnviar: true, tempos: { envioMs: 300, entregaMs: 40, ...tempos }, ...opcoes });
}
/** Começa um envio e espera a biblioteca ser chamada. */
async function comecar(c, destino = ANA, texto = 'oi') {
  const s = c.ultimo();
  const antes = s.enviados.length;
  let resposta = null;
  const promessa = c.conexao.enviar({ destino, texto, chave: 'a:1' }).then((r) => { resposta = r; return r; });
  await ate(() => s.enviados.length === antes + 1, 'chamar a biblioteca');
  return { s, promessa, pronta: () => resposta };
}
const semOuvintes = (s) => assert.deepEqual([s.ws.listenerCount(ACEITE), s.quantosOuvem('messages.update'), s.quantosOuvem('messages.upsert')], [0, 1, 1], 'os ouvintes do envio saem');

await test('só leitura, sem conexão e destino torto: nada é chamado', async () => {
  const leitura = await conectada();
  assert.deepEqual(await leitura.conexao.enviar({ destino: ANA, texto: 'oi' }), falha('so-leitura'));
  const c = await paraEnviar({ tempos: { espera: () => 60_000 } });
  for (const destino of [undefined, '', 'status@broadcast', '5500900005678', '5500900005678:2@s.whatsapp.net', 'ana@s.whatsapp.net', 'x@g.us', '1@newsletter', `${ANA} `]) {
    assert.deepEqual(await c.conexao.enviar({ destino, texto: 'oi' }), falha('recusado'), String(destino));
  }
  assert.deepEqual(c.ultimo().enviados, []);
  c.ultimo().cair(428);
  for (const destino of [ANA, 'torto']) assert.deepEqual(await c.conexao.enviar({ destino, texto: 'oi' }), falha('sem-conexao'), destino);
  const vazia = cena({ podeEnviar: true });
  await vazia.iniciar();
  assert.deepEqual(await vazia.conexao.enviar({ destino: ANA, texto: 'oi' }), falha('sem-conexao'));
  assert.deepEqual([...leitura.ultimo().enviados, ...c.ultimo().enviados], []);
});
await test('o que vai para a biblioteca: texto sem prévia de link, id próprio e a duração das temporárias', async () => {
  const c = await paraEnviar();
  for (const [destino, extra] of [[ANA, {}], ['5500900007777@s.whatsapp.net', { ephemeralExpiration: 86_400 }], ['111222333@lid', {}]]) {
    const e = await comecar(c, destino, 'veja https://exemplo.com');
    const { opcoes, ...resto } = e.s.enviados.at(-1);
    assert.deepEqual(resto, { destino, conteudo: { text: 'veja https://exemplo.com', linkPreview: null } });
    assert.match(opcoes.messageId, /^3EB0/);
    assert.deepEqual(opcoes, { messageId: opcoes.messageId, ...extra });
    aceitar(e.s);
    await e.promessa;
  }
});
await test('aceite cru antes e depois de a chamada resolver; grupo responde na hora, pessoa espera a entrega', async () => {
  const cedo = await paraEnviar({ falsa: libFalsa({ enviar: async (s) => { aceitar(s); await dormir(30); } }) });
  assert.deepEqual(await cedo.conexao.enviar({ destino: FAMILIA, texto: 'oi' }), ENVIADO);
  semOuvintes(cedo.ultimo());

  const c = await paraEnviar({ tempos: { envioMs: 5000, entregaMs: 80 } });
  const grupo = await comecar(c, FAMILIA);
  await dormir(20);
  assert.equal(grupo.pronta(), null, 'escrito no socket não é aceito pelo servidor');
  const t = Date.now();
  aceitar(grupo.s);
  assert.deepEqual(await grupo.promessa, ENVIADO);
  assert.ok(Date.now() - t < 60, 'grupo não espera entrega');

  const pessoa = await comecar(c);
  aceitar(pessoa.s);
  await dormir(30);
  assert.equal(pessoa.pronta(), null, 'espera a entrega');
  assert.deepEqual(await pessoa.promessa, ENVIADO);
  semOuvintes(pessoa.s);
});
await test('entrega e leitura, também antes do aceite; o recibo de outro aparelho do dono e o de outra mensagem não contam', async () => {
  const c = await paraEnviar({ tempos: { envioMs: 150 } });
  for (const status of [3, 4, 5]) {
    const e = await comecar(c);
    recibo(e.s, status);
    assert.deepEqual(await e.promessa, ENTREGUE, String(status));
    aceitar(e.s);
    semOuvintes(e.s);
  }
  const e = await comecar(c);
  recibo(e.s, 3, { fromMe: false });
  recibo(e.s, 3, { id: 'OUTRA' });
  e.s.ws.emit(ACEITE, { attrs: { id: 'OUTRA' } });
  e.s.ev.emit('messages.upsert', { messages: [{ key: { id: idDe(e.s), fromMe: true }, status: 1 }] }); // o eco, ainda pendente
  e.s.ev.emit('messages.upsert', { messages: [{ key: { id: idDe(e.s), fromMe: true }, status: 0 }] });
  assert.deepEqual(await e.promessa, INCERTO);
  const junto = await comecar(c);
  junto.s.ev.emit('messages.upsert', { messages: [{ key: { id: idDe(junto.s), fromMe: true }, status: 3 }] });
  assert.deepEqual(await junto.promessa, ENTREGUE);
});
await test('status 2 vale como enviado; status 0 e aceite com erro são recusa', async () => {
  const c = await paraEnviar();
  const dois = await comecar(c);
  recibo(dois.s, 2);
  assert.deepEqual(await dois.promessa, ENVIADO);
  const zero = await comecar(c);
  recibo(zero.s, 0);
  assert.deepEqual(await zero.promessa, falha('recusado'));
  for (const error of ['463', '479', '500']) {
    const e = await comecar(c);
    aceitar(e.s, { error });
    assert.deepEqual(await e.promessa, falha('recusado'), error);
    assert.equal(await e.s.opcoes.getMessage({ id: idDe(e.s) }), undefined, 'o recusado não é reenviado');
    semOuvintes(e.s);
  }
  const restrita = await comecar(c);
  aceitar(restrita.s, { error: '463' });
  restrita.s.ev.emit('connection.update', { reachoutTimeLock: { isActive: true } });
  assert.deepEqual(await restrita.promessa, falha('recusado'));
  assert.equal(c.motivo(), 'recusado');
});
await test('recusa depois do aceite (um reenvio que falhou) não desmente o envio', async () => {
  const c = await paraEnviar();
  for (const recusa of [(s) => aceitar(s, { error: '479' }), (s) => recibo(s, 0)]) {
    const e = await comecar(c);
    aceitar(e.s);
    recusa(e.s);
    assert.deepEqual(await e.promessa, ENVIADO);
  }
});
await test('silêncio: incerto no prazo, sem repetir', async () => {
  const c = await paraEnviar({ tempos: { envioMs: 120 } });
  const t = Date.now();
  const e = await comecar(c);
  assert.deepEqual(await e.promessa, INCERTO);
  assert.ok(Date.now() - t >= 100 && Date.now() - t < 1000);
  assert.equal(e.s.enviados.length, 1);
  semOuvintes(e.s);
  const preso = await paraEnviar({ tempos: { envioMs: 80 }, falsa: libFalsa({ enviar: () => new Promise(() => {}) }) });
  assert.deepEqual(await preso.conexao.enviar({ destino: ANA, texto: 'oi' }), INCERTO);
});
await test('erro depois de chamar é incerto, mesmo "conexão fechada"; erro antes de chamar é falha certa', async () => {
  for (const enviar of [
    async () => { throw Object.assign(new Error('Connection Closed 5500900001234'), { output: { statusCode: 428 } }); },
    async () => { await dormir(10); throw new Error('5500900001234'); },
  ]) {
    const c = await paraEnviar({ falsa: libFalsa({ enviar }), tempos: { envioMs: 5000 } });
    const t = Date.now();
    assert.deepEqual(await c.conexao.enviar({ destino: ANA, texto: 'oi' }), INCERTO);
    assert.ok(Date.now() - t < 1000, 'não espera o prazo');
    assert.equal(c.ultimo().enviados.length, 1, 'não repete');
    assert.ok(c.anotado.includes('envio-falhou'));
    semOuvintes(c.ultimo());
  }
  const falsa = libFalsa();
  falsa.lib.generateMessageIDV2 = () => { throw new Error('5500900001234'); };
  const c = await paraEnviar({ falsa });
  assert.deepEqual(await c.conexao.enviar({ destino: ANA, texto: 'oi' }), falha('erro'));
  assert.deepEqual(c.ultimo().enviados, []);
});
await test('um por vez: o segundo só sai quando o primeiro termina; sem tempo de confirmar, nem sai', async () => {
  const c = await paraEnviar({ tempos: { envioMs: 5000 } });
  const um = await comecar(c);
  const dois = c.conexao.enviar({ destino: FAMILIA, texto: 'dois' });
  await dormir(30);
  assert.equal(um.s.enviados.length, 1);
  aceitar(um.s);
  assert.deepEqual(await um.promessa, ENVIADO);
  await ate(() => um.s.enviados.length === 2, 'sair o segundo');
  aceitar(um.s);
  assert.deepEqual(await dois, ENVIADO);

  const lento = await paraEnviar({ tempos: { envioMs: 150 } });
  const primeiro = lento.conexao.enviar({ destino: ANA, texto: 'um' });
  const segundo = lento.conexao.enviar({ destino: ANA, texto: 'dois' });
  const t = Date.now();
  assert.deepEqual(await Promise.all([primeiro, segundo]), [INCERTO, falha('ocupado')]);
  assert.ok(Date.now() - t < 280, 'o prazo conta a espera na fila');
  assert.equal(lento.ultimo().enviados.length, 1);
});
await test('queda, desconectar e parar no meio: ninguém fica pendurado e o da fila não sai', async () => {
  for (const [nome, derrubar] of [
    ['queda', (c) => c.ultimo().cair(428)], ['desconectar', (c) => c.conexao.desconectar()], ['parar', (c) => c.conexao.parar()], ['parada de vez', (c) => c.ultimo().cair(403)],
  ]) {
    for (const aceito of [false, true]) {
      const c = await paraEnviar({ tempos: { envioMs: 5000, entregaMs: 5000, espera: () => 60_000 } });
      const um = await comecar(c);
      const dois = c.conexao.enviar({ destino: ANA, texto: 'dois' });
      if (aceito) aceitar(um.s);
      const t = Date.now();
      await derrubar(c);
      assert.deepEqual(await um.promessa, aceito ? ENVIADO : INCERTO, nome);
      assert.deepEqual(await dois, falha('sem-conexao'), nome);
      assert.ok(Date.now() - t < 1000, nome);
      assert.equal(um.s.enviados.length, 1, nome);
    }
  }
});
await test('getMessage: as 50 últimas enviadas por aqui; desconectar, esquecer e parar esvaziam', async () => {
  const falsa = libFalsa({ enviar: async (s) => { aceitar(s); } });
  const c = await paraEnviar({ falsa });
  const s = c.ultimo();
  const pedir = (i) => s.opcoes.getMessage({ remoteJid: '999@lid', fromMe: true, id: idDe(s, i) });
  for (let i = 0; i < 51; i += 1) assert.deepEqual(await c.conexao.enviar({ destino: FAMILIA, texto: `t${i}` }), ENVIADO);
  assert.equal(await pedir(0), undefined);
  assert.deepEqual(await pedir(1), { extendedTextMessage: { text: 't1', montada: true } });
  assert.deepEqual(await pedir(50), { extendedTextMessage: { text: 't50', montada: true } });
  assert.equal(await s.opcoes.getMessage({ id: 'DE-OUTRO' }), undefined);
  for (const [nome, limpar] of [['esquecer', (x) => x.conexao.esquecer()], ['parar', (x) => x.conexao.parar()], ['desconectar', (x) => x.conexao.desconectar()]]) {
    const x = await paraEnviar({ falsa: libFalsa({ enviar: async (y) => { aceitar(y); } }) });
    await x.conexao.enviar({ destino: FAMILIA, texto: 'oi' });
    const y = x.ultimo();
    assert.ok(await y.opcoes.getMessage({ id: idDe(y) }), nome);
    await limpar(x);
    assert.equal(await y.opcoes.getMessage({ id: idDe(y) }), undefined, nome);
  }
});
await test('antes de a chamada resolver, o pedido de reenvio já acha o texto', async () => {
  let visto = null;
  const c = await paraEnviar({ falsa: libFalsa({ enviar: async (s) => { visto = await s.opcoes.getMessage({ id: idDe(s) }); aceitar(s); } }) });
  await c.conexao.enviar({ destino: FAMILIA, texto: 'oi' });
  assert.deepEqual(visto, { extendedTextMessage: { text: 'oi' } });
});
await test('o envio existe uma vez só no código, e o programa só o libera no nível ativo', () => {
  const pasta = path.join(import.meta.dirname, '..', 'src', 'core', 'whatsapp');
  const achados = fs.readdirSync(pasta, { recursive: true }).filter((nome) => nome.endsWith('.js'))
    .flatMap((nome) => [...fs.readFileSync(path.join(pasta, nome), 'utf8').matchAll(/sendMessage\(/g)].map(() => nome.replaceAll('\\', '/')));
  assert.deepEqual(achados, ['zap/conexao.js']);
  assert.match(fs.readFileSync(path.join(pasta, 'zap', 'index.js'), 'utf8'), /podeEnviar: nivel === 'ativo',/);
});
await test('o socket nunca foi usado fora de ev, connect, destroy, logout, ws e o envio', () => assert.deepEqual(proibidos, []));

section('Com a biblioteca, a sessão e a tradução de verdade (sem conectar)');
const chave = crypto.randomBytes(32);
const chaveiroDeTeste = (pasta) => {
  const arquivo = path.join(pasta, 'sessao.chave');
  return {
    existe: () => fs.existsSync(arquivo), abrir: async () => chave,
    criar: async () => { fs.mkdirSync(pasta, { recursive: true }); fs.writeFileSync(arquivo, 'x'); return chave; },
    apagar: () => fs.rmSync(arquivo, { force: true }),
  };
};
function sessaoPareada() {
  const pasta = novaPasta();
  const s = abrirSessao({ pasta, chave, lib: real });
  s.creds.me = { id: MEU, name: 'Ana Exemplo' };
  s.creds.account = {};
  s.salvar();
  s.fechar();
  return pasta;
}
await test('ALARME: trocar o nome do dono no socket real não manda presença (sem o contorno, mandaria)', async () => {
  const linhas = [];
  const espiao = { level: 'silent', child: () => espiao };
  for (const nivel of ['trace', 'debug', 'info', 'warn', 'error']) espiao[nivel] = (_, msg) => linhas.push(String(msg));
  const trocar = async (sock) => {
    linhas.length = 0;
    sock.ev.emit('creds.update', { me: { id: MEU, name: 'Nome Novo' } });
    await dormir(30);
    return linhas.filter((m) => /updated pushName|presence/.test(m)).length;
  };
  let conexoes = 0;
  const semRede = (opcoes) => {
    const s = real.makeWASocket({ ...opcoes, logger: espiao });
    s.connect = async () => { conexoes += 1; };
    return s;
  };

  // o controle: sem o contorno a biblioteca tenta mandar a presença
  const creds = real.initAuthCreds();
  creds.me = { id: MEU, name: 'Antes' };
  const solto = semRede({ auth: { creds, keys: { get: async () => ({}), set: async () => {} } }, autoConnect: false, reconnect: false });
  assert.ok(await trocar(solto) > 0, 'a biblioteca mudou: este teste não prova mais nada');
  await solto.destroy();

  const pasta = sessaoPareada();
  let sock = null;
  const conexao = criarConexao({
    pasta, registro: { anotar() {} }, chaveiro: chaveiroDeTeste(pasta),
    carregar: async () => ({ ...real, makeWASocket: (o) => { sock = semRede(o); return sock; } }),
  });
  vivas.add(conexao);
  await conexao.iniciar({ aoEvento: () => {} });
  await ate(() => sock, 'criar o socket');
  assert.equal(await trocar(sock), 0);
  await conexao.parar();
  const s = abrirSessao({ pasta, chave, lib: real });
  assert.equal(s.creds.me.name, 'Nome Novo', 'o nome novo foi gravado');
  s.fechar();
  assert.equal(conexoes, 1, "só a conexão chama connect(), e uma vez");
});
await test('QR desenhado pela biblioteca do QR; mensagem chega traduzida; desconectar apaga o arquivo', async () => {
  const falsa = libFalsa();
  const lib = { ...real, ...falsa.lib, qrcode: real.qrcode };
  const pasta = novaPasta();
  const eventos = [];
  const conexao = criarConexao({ pasta, registro: { anotar() {} }, chaveiro: chaveiroDeTeste(pasta), carregar: async () => lib });
  vivas.add(conexao);
  await conexao.iniciar({ aoEvento: (l) => eventos.push(...l) });
  await conexao.parear();
  await ate(() => falsa.sockets.length === 1, 'abrir');
  const s = falsa.ultimo();
  s.ev.emit('connection.update', { qr: '2@ref-de-teste,chave,identidade,segredo' });
  const q = conexao.qr();
  assert.ok(q.lado >= 21 && q.bits.length === q.lado * q.lado);
  assert.equal(q.bits.slice(0, 7), '1111111', 'o canto de um QR de verdade');
  Object.assign(s.opcoes.auth.creds, { me: { id: MEU }, account: {} });
  s.ev.emit('creds.update', { me: { id: MEU } });
  s.ev.emit('connection.update', { isNewLogin: true });
  s.cair(515);
  falsa.ultimo().abrir();
  assert.deepEqual(conexao.estado(), { conectado: true, final: '1234' });
  falsa.ultimo().ev.emit('messages.upsert', {
    type: 'notify',
    messages: [{ key: { remoteJid: '5500900005678@s.whatsapp.net', id: 'ABC1', fromMe: false }, message: { conversation: 'oi' }, messageTimestamp: Math.floor(Date.now() / 1000), pushName: 'Bruno Teste' }],
  });
  await ate(() => eventos.some((e) => e.tipo === 'mensagem'), 'traduzir');
  assert.equal(eventos.find((e) => e.tipo === 'mensagem').texto, 'oi');
  assert.deepEqual(await conexao.desconectar(), { ok: true, noCelular: true });
  assert.ok(!existeSessao(pasta));
});

/** A conexão com a tradução de verdade e o buffer de eventos da biblioteca, que junta a edição na original antes de soltar. */
async function comBuffer(opcoesDaConexao = {}) {
  const falsa = libFalsa();
  let ev = null;
  const makeWASocket = (opcoes) => {
    const s = falsa.lib.makeWASocket(opcoes);
    ev = real.makeEventBuffer(opcoes.logger);
    falsa.ultimo().ev = ev;
    return s;
  };
  const pasta = sessaoPareada();
  const eventos = [];
  const conexao = criarConexao({ pasta, registro: { anotar() {} }, chaveiro: chaveiroDeTeste(pasta), carregar: async () => ({ ...real, ...falsa.lib, makeWASocket }), ...opcoesDaConexao });
  vivas.add(conexao);
  await conexao.iniciar({ aoEvento: (l) => eventos.push(...l) });
  await ate(() => ev, 'criar o socket');
  return { conexao, ev, eventos, socket: falsa.ultimo() };
}

const GRUPO = '5500900001234-1600000000@g.us';
const AUTORA = '5500900005678@s.whatsapp.net';
const OUTRO = '5500900009999@s.whatsapp.net';
const NOVO = 'me manda o pix';

/** Os três eventos da biblioteca para uma edição: o upsert da original já foi; vêm o do protocolo e o update por cima. */
function editar(ev, participant, quando) {
  const key = { remoteJid: GRUPO, participant, fromMe: false, id: 'E1' };
  const editedMessage = { conversation: NOVO };
  ev.emit('messages.upsert', { type: 'notify', messages: [{ key, messageTimestamp: quando, message: { protocolMessage: { type: 14, key: { id: 'M1' }, editedMessage } } }] });
  ev.emit('messages.update', [{ key: { ...key, id: 'M1' }, update: { message: { editedMessage: { message: editedMessage } }, messageTimestamp: quando } }]);
}

await test('edição no mesmo lote: outro participante não troca o texto e a temporária não perde o prazo', async () => {
  for (const [nome, chegada] of [['ao vivo', 'messages.upsert'], ['histórico', 'messaging-history.set']]) {
    for (const [quem, texto] of [[OUTRO, 'texto real'], [AUTORA, NOVO]]) {
      const c = await comBuffer();
      const quando = Math.floor(Date.now() / 1000) - 60;
      const original = {
        key: { remoteJid: GRUPO, participant: AUTORA, fromMe: false, id: 'M1' }, messageTimestamp: quando, pushName: 'Ana Exemplo',
        message: { ephemeralMessage: { message: { extendedTextMessage: { text: 'texto real', contextInfo: { expiration: 3600 } } } } },
      };
      c.ev.buffer();
      if (chegada === 'messages.upsert') c.ev.emit(chegada, { type: 'notify', messages: [original] });
      else c.ev.emit(chegada, { chats: [], contacts: [], messages: [original], syncType: 3 });
      editar(c.ev, quem, quando + 30);
      assert.ok(original.message.editedMessage, 'a biblioteca mudou: ela não escreve mais por cima da original');
      c.ev.flush();
      await ate(() => c.eventos.some((e) => e.tipo === 'mensagem') && c.eventos.some((e) => e.tipo === 'editada'), `traduzir (${nome})`);
      const m = c.eventos.find((e) => e.tipo === 'mensagem');
      assert.deepEqual([m.texto, m.quando, m.somePorSegundos], ['texto real', quando * 1000, 3600], nome);

      let relogio = Date.now();
      const guarda = abrirGuarda({ pasta: novaPasta(), chave, agora: () => relogio });
      guarda.aplicarVarios(c.eventos);
      assert.deepEqual(guarda.mensagens().map((x) => x.texto), [texto], `${nome}: ${quem === OUTRO ? 'de outra pessoa' : 'do autor'}`);
      relogio += 3_600_000;
      guarda.limpar();
      assert.deepEqual(guarda.mensagens(), [], `${nome}: venceu no prazo da original`);
      guarda.fechar();
      await c.conexao.parar();
    }
  }
});

await test('parar com o buffer da biblioteca cheio: o destroy descarrega e a mensagem chega', async () => {
  const c = await comBuffer();
  c.ev.buffer();
  c.ev.emit('messages.upsert', {
    type: 'notify',
    messages: [{ key: { remoteJid: AUTORA, id: 'M1', fromMe: false }, message: { conversation: 'oi' }, messageTimestamp: Math.floor(Date.now() / 1000) }],
  });
  assert.equal(c.eventos.length, 0);
  c.socket.destroy = async () => { c.ev.flush(); c.ev.destroy(); }; // a ordem do socket da biblioteca
  await c.conexao.parar();
  assert.equal(c.eventos.filter((e) => e.tipo === 'mensagem').length, 1);
});

await test('biblioteca real: linkPreview null não abre o link; id e duração das opções valem na mensagem montada', async () => {
  let buscas = 0;
  const opcoes = { getUrlInfo: async () => { buscas += 1; return undefined; } };
  await real.generateWAMessageContent({ text: 'veja https://exemplo.com' }, opcoes);
  assert.equal(buscas, 1, 'a biblioteca mudou: este teste não prova mais nada');
  await real.generateWAMessageContent({ text: 'veja https://exemplo.com', linkPreview: null }, opcoes);
  assert.equal(buscas, 1);
  const messageId = real.generateMessageIDV2(MEU);
  const m = await real.generateWAMessage(AUTORA, { text: 'oi', linkPreview: null }, { ...opcoes, userJid: MEU, messageId, ephemeralExpiration: 86_400 });
  assert.equal(m.key.id, messageId);
  assert.equal(m.message.extendedTextMessage.contextInfo.expiration, 86_400);
});

await test('biblioteca real, socket sem conectar: os ouvintes entram e saem, e a chamada de verdade termina em incerto', async () => {
  const pasta = sessaoPareada();
  let sock = null;
  const anotado = [];
  const conexao = criarConexao({
    pasta, podeEnviar: true, registro: { anotar: (c) => anotado.push(c) }, chaveiro: chaveiroDeTeste(pasta), tempos: { envioMs: 400 },
    carregar: async () => ({ ...real, makeWASocket: (o) => { sock = real.makeWASocket(o); sock.connect = async () => {}; return sock; } }),
  });
  vivas.add(conexao);
  await conexao.iniciar({ aoEvento: () => {} });
  await ate(() => sock, 'criar o socket');
  const daBiblioteca = sock.ws.listenerCount('CB:ack,class:message');
  assert.equal(daBiblioteca, 1, 'a biblioteca mudou o nome do aviso de aceite');
  sock.ev.emit('connection.update', { connection: 'open' });
  const daVerdade = sock.sendMessage;
  let naChamada = null;
  sock.sendMessage = (...a) => { naChamada = sock.ws.listenerCount('CB:ack,class:message'); return daVerdade(...a); };
  assert.deepEqual(await conexao.enviar({ destino: AUTORA, texto: 'oi' }), { estado: 'incerto' });
  assert.equal(naChamada, 2, 'o ouvinte existe antes de a mensagem sair');
  assert.equal(sock.ws.listenerCount('CB:ack,class:message'), daBiblioteca);
  assert.ok(anotado.includes('envio-falhou'), 'sem rede, a biblioteca rejeita');
});

await test('o eco do que sai por aqui entra na guarda como do dono, e o recibo juntado nele conta como entrega', async () => {
  for (const [destino, recibo] of [[AUTORA, true], [GRUPO, false]]) {
    const c = await comBuffer({ podeEnviar: true, tempos: { envioMs: 3000, entregaMs: 30 } });
    // como na biblioteca: monta, escreve e, na volta seguinte, emite o próprio envio pelo buffer
    c.socket.sendMessage = async (jid, conteudo, o) => {
      const m = await real.generateWAMessage(jid, conteudo, { ...o, userJid: MEU });
      process.nextTick(() => {
        c.ev.buffer();
        c.ev.emit('messages.upsert', { messages: [m], type: 'append' });
        if (recibo) c.ev.emit('messages.update', [{ key: { remoteJid: jid, id: o.messageId, fromMe: true }, update: { status: 3 } }]);
        c.ev.flush();
      });
      setTimeout(() => c.socket.ws.emit('CB:ack,class:message', { attrs: { id: o.messageId } }), 10);
      return m;
    };
    c.socket.abrir = () => c.ev.emit('connection.update', { connection: 'open' });
    c.socket.abrir();
    assert.deepEqual(await c.conexao.enviar({ destino, texto: 'saiu pela Yui' }), { estado: recibo ? 'entregue' : 'enviado' });
    await ate(() => c.eventos.some((e) => e.tipo === 'mensagem'), 'o eco chegar');
    const guarda = abrirGuarda({ pasta: novaPasta(), chave });
    guarda.aplicarVarios(c.eventos);
    assert.deepEqual(guarda.mensagens().map((m) => [m.conversa, m.autor, m.minha, m.texto]), [[destino, 'eu', true, 'saiu pela Yui']]);
    guarda.fechar();
    await c.conexao.parar();
  }
});

await test('a recusada não fica na guarda como enviada, chegue o eco antes ou depois da recusa', async () => {
  for (const ecoAntes of [true, false]) {
    const c = await comBuffer({ podeEnviar: true, tempos: { envioMs: 3000, entregaMs: 30 } });
    c.socket.sendMessage = async (jid, conteudo, o) => {
      const m = await real.generateWAMessage(jid, conteudo, { ...o, userJid: MEU });
      const eco = () => c.ev.emit('messages.upsert', { messages: [m], type: 'append' });
      const recusa = () => c.socket.ws.emit('CB:ack,class:message', { attrs: { id: o.messageId, error: '463' } });
      setTimeout(ecoAntes ? eco : recusa, 5);
      setTimeout(ecoAntes ? recusa : eco, 30);
      return m;
    };
    c.socket.abrir = () => c.ev.emit('connection.update', { connection: 'open' });
    c.socket.abrir();
    assert.deepEqual(await c.conexao.enviar({ destino: AUTORA, texto: 'não chegou' }), { estado: 'falhou', motivo: 'recusado' });
    await ate(() => ['mensagem', 'apagada'].every((t) => c.eventos.some((e) => e.tipo === t)), 'o eco e a retirada');
    const guarda = abrirGuarda({ pasta: novaPasta(), chave });
    guarda.aplicarVarios(c.eventos);
    assert.deepEqual(guarda.mensagens(), [], `eco antes: ${ecoAntes}`);
    guarda.fechar();
    await c.conexao.parar();
  }
});

await test('a duração das temporárias sai da tradução, pelo número ou pelo LID, e desligar vale para os dois', () => {
  const t = criarTradutor({ lib: real, meu: () => ({ id: MEU }) });
  assert.equal(t.duracao(AUTORA), null);
  t.par({ lid: '111222333@lid', pn: AUTORA });
  t.conversas([{ id: '111222333@lid', ephemeralExpiration: 604_800 }]);
  assert.deepEqual([t.duracao(AUTORA), t.duracao('111222333@lid'), t.duracao(OUTRO), t.duracao('torto')], [604_800, 604_800, null, null]);
  t.conversas([{ id: AUTORA, ephemeralExpiration: 0 }]);
  assert.deepEqual([t.duracao(AUTORA), t.duracao('111222333@lid')], [null, null]);
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} testes ok, ${failures.length} falhas`);
process.exit(failures.length ? 1 : 0); // a biblioteca real deixa consultas de 60 s esperando uma conexão que aqui não existe
