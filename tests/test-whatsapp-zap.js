// WhatsApp, o programa separado (zap): o registro sem texto, a guarda em laço, os métodos do canal e nada de conteúdo fora da guarda.
// O canal é o de verdade (neste processo) e o programa roda num processo filho com ligação e proteção de mentira (tests/_zap-falso.js),
// aberto sob o bloqueio de integração externa e encerrado só pelo handle. Contatos inventados, tudo em pasta temporária. Sem rede, sem WhatsApp e sem IA.
// Execução: npm run test:whatsappzap   (node tests/test-whatsapp-zap.js)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { criarRegistro, codigoDoErro } from '../src/core/whatsapp/zap/registro.js';
import { semLigacao } from '../src/core/whatsapp/zap/ligacao.js';
import { criarProcessoDoZap } from '../src/core/whatsapp/zap/processo.js';
import { peloZap } from '../src/core/whatsapp/adaptadorDoZap.js';
import { startChannelServer } from '../src/core/channel/server.js';
import { acquireOwnerLock } from '../src/database/ownerLock.js';
import { NOME_DA_CHAVE_DA_SESSAO } from '../src/core/whatsapp/zap/sessao.js';
import { criarBloqueioTemporario } from './helpers/bloqueioExternoTeste.js';

const RAIZ = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-whatsapp-zap-'));
let passed = 0;
const failures = [];
let testeAtual = '';
const test = async (name, fn) => {
  testeAtual = name;
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (err) {
    failures.push(name); console.log(`  FALHA ${name}\n        ${String(err?.stack ?? err).split('\n').slice(0, 8).join('\n        ')}`);
  } finally {
    await encerrarTudo();
  }
};
const section = (t) => console.log(`\n${t}`);
const dormir = (ms) => new Promise((r) => { setTimeout(r, ms); });
async function ate(fn, oQue, prazoMs = 10_000) {
  const fim = Date.now() + prazoMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > fim) throw new Error(`não aconteceu: ${oQue}`);
    await dormir(40);
  }
}

const ANA = '5500900001234@s.whatsapp.net';
const BRUNO = '5500900005678@s.whatsapp.net';
let n = 0;
const bloqueio = criarBloqueioTemporario({ teste: 'test:whatsappzap' }); // o programa não sai do loopback nem abre outro programa

const vivos = new Set();
const servidores = new Set();
const noMesmoProcesso = new Set();
async function encerrarTudo() {
  for (const p of [...noMesmoProcesso]) { noMesmoProcesso.delete(p); await p.parar(); }
  for (const f of [...vivos]) await f.parar().catch(() => {});
  for (const s of [...servidores]) { servidores.delete(s); await s.close(); }
}

/** Um cenário: a pasta, o canal de verdade e o jeito de abrir o programa nele. */
async function cenario() {
  const raiz = path.join(tmp, `c${++n}`);
  fs.mkdirSync(raiz, { recursive: true });
  const logsDoCanal = [];
  const anota = (t) => logsDoCanal.push(String(t));
  const segredo = path.join(raiz, 'canal.json');
  const canal = await startChannelServer({
    roles: ['bot', 'zap'], port: 0, secretFile: segredo, restrictFile: () => {}, requestTimeoutMs: 20_000,
    logger: { debug: anota, info: anota, warn: anota, error: anota },
  });
  servidores.add(canal);
  bloqueio.portaDoTeste(canal.port);
  const pasta = path.join(raiz, 'secrets', 'whatsapp');
  const arquivoDoRegistro = path.join(raiz, 'logs', 'zap.log');
  const c = {
    raiz, pasta, canal, logsDoCanal,
    banco: path.join(pasta, 'guarda.db'),
    chave: path.join(pasta, 'guarda.chave'),
    registro: () => (fs.existsSync(arquivoDoRegistro) ? fs.readFileSync(arquivoDoRegistro, 'utf8') : ''),
    marcar: (nome) => fs.writeFileSync(path.join(raiz, nome), ''),
    desmarcar: (nome) => fs.rmSync(path.join(raiz, nome), { force: true }),
    pedir: (metodo, params = {}) => canal.request('zap', metodo, params),
    estado: () => canal.request('zap', 'zap.estado', {}),
    quando: (cond, oQue) => ate(async () => {
      if (!canal.isConnected('zap')) return null;
      const e = await c.pedir('zap.estado');
      return cond(e) ? e : null;
    }, oQue),
    async subir({ entrada = 'tests/_zap-falso.js', env = {} } = {}) {
      const filho = spawn(process.execPath, [...bloqueio.argv, path.join(RAIZ, entrada)], {
        cwd: raiz, // o que o logger do canal criar cai aqui
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        env: {
          ...process.env, NODE_ENV: 'test', YUI_WHATSAPP: 'leitura', YUI_EDICAO: '', YUI_CHANNEL_SECRET_FILE: segredo,
          YUI_DB_OWNER_HEARTBEAT_MS: '100', YUI_DB_OWNER_STALE_MS: '5000', YUI_TESTE_PASTA: raiz, ...bloqueio.env('zap'), ...env,
        },
      });
      const f = { filho, saida: '', erros: '', msgs: [], saiu: null };
      filho.stdout.on('data', (d) => { f.saida += d; });
      filho.stderr.on('data', (d) => { f.erros += d; });
      filho.on('message', (m) => f.msgs.push(m));
      const fim = new Promise((resolve) => filho.on('close', (code) => { f.saiu = code; vivos.delete(f); resolve(code); }));
      // com prazo: um filho que não sai pendurava a suíte sem dizer onde
      f.fim = async (prazoMs = 15_000) => {
        let prazo;
        try {
          return await Promise.race([fim, new Promise((_, recusar) => {
            prazo = setTimeout(() => {
              filho.kill(); // pelo handle, só o que este teste abriu
              recusar(new Error(`o programa não saiu em ${prazoMs} ms: ${testeAtual}`));
            }, prazoMs);
          })]);
        } finally {
          clearTimeout(prazo);
        }
      };
      f.mandar = (m) => filho.send(m);
      f.ligacoes = () => f.msgs.filter((m) => m.tipo === 'ligacao').map((m) => m.acao);
      let seq = 0;
      f.evento = async (ev, tipo = 'evento') => {
        const numero = ++seq;
        f.mandar({ tipo, ev, texto: ev?.texto, n: numero });
        await ate(() => f.msgs.some((m) => m.tipo === 'entregue' && m.n === numero), 'o evento ser entregue');
      };
      f.saude = async () => {
        const id = `s${++seq}`;
        f.mandar({ tipo: 'saude', id });
        return ate(() => f.msgs.find((m) => m.tipo === 'saude' && m.id === id), 'a resposta de saúde');
      };
      f.parar = async () => {
        if (f.saiu !== null) return f.saiu;
        if (filho.connected) filho.send({ tipo: 'desligar' });
        const prazo = setTimeout(() => filho.kill(), 8_000); // pelo handle, só o que este teste abriu
        const code = await fim;
        clearTimeout(prazo);
        return code;
      };
      vivos.add(f);
      return f;
    },
    async aberto(opcoes) {
      const f = await c.subir(opcoes);
      await c.quando((e) => e.guarda === 'aberta' && e.conectado, 'a guarda abrir e a ligação começar');
      return f;
    },
  };
  return c;
}

const msg = (id, extra = {}) => ({
  tipo: 'mensagem', conversa: ANA, id, minha: false, autor: { id: ANA, nome: 'Ana Exemplo' }, quando: Date.now() - 1000, texto: `oi ${id}`, ...extra,
});
const contatos = (lista) => ({ tipo: 'contatos', lista });
const comCodigo = (code) => (e) => e.code === code;

section('Registro');
await test('só código e números: nada de texto livre, e o erro vira código', () => {
  const arquivo = path.join(tmp, 'r1', 'logs', 'zap.log');
  const r = criarRegistro({ arquivo, agora: () => new Date(2026, 11, 28, 21, 0, 5).getTime() });
  r.anotar('guarda-aberta', { mensagens: 12 });
  r.anotar('Ana Exemplo disse oi', { nome: 'Ana Exemplo', 'Ana Exemplo': 1, mensagens: Infinity });
  r.anotar('evento-falhou', { erro: new TypeError('Ana Exemplo') });
  assert.equal(fs.readFileSync(arquivo, 'utf8'), '2026-12-28 21:00:05 guarda-aberta mensagens=12\n2026-12-28 21:00:05 codigo-invalido\n2026-12-28 21:00:05 evento-falhou erro=TypeError\n');
  assert.equal(codigoDoErro({ code: 'SQLITE_BUSY' }), 'SQLITE_BUSY');
  assert.equal(codigoDoErro({ code: 'Ana Exemplo', name: 'Bruno Teste' }), 'DESCONHECIDO');
  assert.equal(codigoDoErro(null), 'DESCONHECIDO');
});
await test('passou do tamanho fica a metade final, em linhas inteiras, e nunca lança', () => {
  const arquivo = path.join(tmp, 'r2', 'zap.log');
  const r = criarRegistro({ arquivo, maxBytes: 600 });
  for (let i = 0; i < 60; i += 1) r.anotar('volta', { i });
  const texto = fs.readFileSync(arquivo, 'utf8');
  assert.ok(texto.length <= 600, String(texto.length));
  assert.match(texto, / volta i=59\n$/);
  for (const linha of texto.trimEnd().split('\n')) assert.match(linha, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d volta i=\d+$/);
  assert.doesNotThrow(() => criarRegistro({ arquivo: tmp }).anotar('nada'));
});

section('Contrato');
await test('a ligação e o canal não têm marcar como lida, ficar online, grupo nem status', async () => {
  assert.deepEqual(Object.keys(semLigacao()).sort(), ['avisoEntregue', 'avisoPendente', 'desconectar', 'enviar', 'esquecer', 'estado', 'iniciar', 'parar', 'parear', 'qr']);
  assert.deepEqual(await semLigacao().parear(), { fase: 'sem-biblioteca' });
  assert.deepEqual(await semLigacao().enviar({}), { estado: 'falhou', motivo: 'sem-conexao' });
  assert.equal(semLigacao().estado().conectado, false);
  const metodos = [];
  const processo = criarProcessoDoZap({
    pasta: path.join(tmp, 'contrato'), registro: { anotar() {} }, ligacao: semLigacao(),
    chaveiro: { existe: () => false, criar: async () => { throw Object.assign(new Error('CHAVE_PROTECAO'), { code: 'CHAVE_PROTECAO' }); } },
    conectarCanal: (opcoes) => {
      assert.equal(opcoes.role, 'zap');
      assert.deepEqual(opcoes.logger, {});
      return { handle: (nome) => metodos.push(nome), onState: () => {}, close: async () => {}, connected: false };
    },
  });
  noMesmoProcesso.add(processo);
  processo.iniciar();
  await dormir(50);
  assert.deepEqual(metodos.sort(), ['zap.apagar', 'zap.contatos', 'zap.desconectar', 'zap.enviar', 'zap.estado', 'zap.mensagens', 'zap.parear', 'zap.qr']);
  assert.deepEqual(processo.saude(), { ok: true, pronto: true, canal: false, guarda: 'sem-chave', conectado: false, mensagens: 0 });
});
await test('o programa só importa o permitido: sem Discord, dotenv, config, memória, IA ou gateway; a biblioteca só no conexao.js', () => {
  const RE = /(?:^|\n)[ \t]*(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|(?:^|\n)[ \t]*import\s*['"]([^'"]+)['"]/g;
  const permitidos = new Set(['src/core/channel/client.js', 'src/core/channel/secret.js', 'src/core/channel/protocol.js', 'src/core/dpapi.js', 'src/database/ownerLock.js',
    'src/database/owners.js', 'src/operacao/filho.js', 'src/utils/logger.js', 'src/database/snapshot.js']);
  const pacotes = new Set(['ws', 'winston', 'winston-daily-rotate-file', 'fs', 'path']);
  const vistos = new Set();
  const andar = (rel) => {
    if (vistos.has(rel)) return;
    vistos.add(rel);
    assert.ok(rel.startsWith('src/core/whatsapp/zap/') || permitidos.has(rel), `o programa não pode carregar ${rel}`);
    const codigo = fs.readFileSync(path.join(RAIZ, rel), 'utf8');
    // import() só interessa no código do próprio programa (o snapshot.js traz um tipo em JSDoc)
    if (rel.startsWith('src/core/whatsapp/zap/')) {
      const dinamicos = [...codigo.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/\bimport\(['"`]([^'"`]*)/g)].map((m) => m[1]);
      // as exceções: a biblioteca, carregada só com sessão ou pedido de conexão, e os áudios, só com YUI_WHATSAPP_AUDIO=local
      const esperados = { 'src/core/whatsapp/zap/conexao.js': ['../../../../zap-lib/index.js'], 'src/core/whatsapp/zap/index.js': ['./audio.js', './transcritor.js'] };
      assert.deepEqual(dinamicos, esperados[rel] ?? [], `import() em ${rel}`);
      if (rel === 'src/core/whatsapp/zap/index.js') for (const d of dinamicos) andar(path.posix.join(path.posix.dirname(rel), d));
    }
    for (const m of codigo.matchAll(RE)) {
      const alvo = m[1] ?? m[2];
      if (alvo.startsWith('.')) andar(path.posix.join(path.posix.dirname(rel), alvo));
      else assert.ok(alvo.startsWith('node:') || pacotes.has(alvo), `${rel} importa ${alvo}`);
    }
  };
  andar('src/core/whatsapp/zap/index.js');
  for (const nome of ['guarda', 'conexao', 'sessao', 'traducao', 'ritmo', 'audio', 'transcritor']) assert.ok(vistos.has(`src/core/whatsapp/zap/${nome}.js`), `o grafo passa por ${nome}.js`);
});
await test('fora o envio confirmado, num lugar só, nenhum nome que mude o que os outros veem existe no código do WhatsApp', () => {
  const PROIBIDOS = /\b(readMessages|sendReceipt|sendPresenceUpdate|presenceSubscribe|chatModify|relayMessage|rejectCall|groupMetadata|groupFetchAllParticipating|fetchMessageHistory|fetchLatest\w*|requestPairingCode|onWhatsApp|getLIDForPN)\b/;
  const pasta = path.join(RAIZ, 'src', 'core', 'whatsapp');
  const arquivos = fs.readdirSync(pasta, { recursive: true }).filter((nome) => nome.endsWith('.js'));
  assert.ok(arquivos.length > 10);
  for (const nome of arquivos) assert.equal(PROIBIDOS.exec(fs.readFileSync(path.join(pasta, nome), 'utf8'))?.[0], undefined, nome);
  const envios = arquivos.flatMap((nome) => [...fs.readFileSync(path.join(pasta, nome), 'utf8').matchAll(/\bsendMessage\b/g)].map(() => nome.replaceAll('\\', '/')));
  assert.deepEqual(envios, ['zap/conexao.js']);
  // o logout desvincula o aparelho: uma chamada só, a do "desconectar" pedido pelo dono
  const chamadas = arquivos.flatMap((nome) => [...fs.readFileSync(path.join(pasta, nome), 'utf8').matchAll(/\.logout\(/g)].map(() => nome.replaceAll('\\', '/')));
  assert.deepEqual(chamadas, ['zap/conexao.js']);
});
await test('a sessão tem chave própria: apagar as mensagens não desfaz o pareamento, e desconectar não leva a das mensagens', () => {
  assert.equal(NOME_DA_CHAVE_DA_SESSAO, 'sessao.chave');
  const codigo = fs.readFileSync(path.join(RAIZ, 'src/core/whatsapp/zap/index.js'), 'utf8');
  assert.match(codigo, /criarConexao\(\{[\s\S]*chaveiro: criarChaveiro\(\{ arquivo: path\.join\(pasta, NOME_DA_CHAVE_DA_SESSAO\) \}\)/);
});
await test('com a chave desligada ou na edição pessoal o programa sai com 0 sem abrir nada', async () => {
  const c = await cenario();
  for (const env of [{ YUI_WHATSAPP: '' }, { YUI_WHATSAPP: 'off' }, { YUI_WHATSAPP: 'ativo', YUI_EDICAO: 'pessoal' }]) {
    const f = await c.subir({ entrada: 'src/core/whatsapp/zap/index.js', env });
    assert.equal(await f.fim(), 0);
  }
  assert.ok(!fs.existsSync(c.pasta));
  assert.equal(c.canal.isConnected('zap'), false);
});

section('O programa');
await test('sobe, abre a guarda, liga, responde estado, contatos em páginas, envio e saúde', async () => {
  const c = await cenario();
  const f = await c.aberto();
  assert.ok(f.msgs.some((m) => m.tipo === 'pronto' && m.papel === 'zap'));
  assert.deepEqual(await c.estado(), { conectado: true, motivo: 'de-mentira', guarda: 'aberta', mensagens: 0 });
  assert.ok(fs.existsSync(c.chave) && fs.existsSync(c.banco));
  await f.evento(msg('a'));
  await f.evento(contatos(Array.from({ length: 450 }, (_, i) => ({ id: `55009${String(i).padStart(8, '0')}@s.whatsapp.net`, nome: 'Bruno Teste' }))));
  const um = await c.pedir('zap.contatos', { depois: 0 });
  assert.equal(um.contatos.length, 400);
  assert.equal(um.total, 450);
  const dois = await c.pedir('zap.contatos', { depois: um.proximo });
  assert.equal(dois.contatos.length, 50);
  assert.equal(dois.proximo, null);
  assert.deepEqual(await c.pedir('zap.enviar', { destino: ANA, texto: 'oi', chave: 'ap:1' }), { estado: 'enviado' });
  assert.deepEqual(await c.pedir('zap.enviar', { destino: ANA, texto: 'ESTRANHO x', chave: 'ap:2' }), { estado: 'incerto' });
  assert.deepEqual(await c.pedir('zap.enviar', { destino: ANA, texto: 'LANCAR', chave: 'ap:3' }), { estado: 'incerto' });
  const antes = f.msgs.filter((m) => m.tipo === 'enviou').length;
  for (const torto of [{ destino: 'status@broadcast' }, { texto: '' }, { texto: 'x'.repeat(1501) }, { texto: 7 }, { chave: 'com espaço' }, { chave: '' }]) {
    assert.deepEqual(await c.pedir('zap.enviar', { destino: ANA, texto: 'oi', chave: 'ap:4', ...torto }), { estado: 'falhou', motivo: 'invalido' });
  }
  assert.equal(f.msgs.filter((m) => m.tipo === 'enviou').length, antes, 'pedido torto não chega à ligação');
  const s = await f.saude();
  assert.deepEqual([s.ok, s.pronto, s.canal, s.guarda, s.conectado, s.mensagens], [true, true, true, 'aberta', true, 1]);
  for (const metodo of ['zap.marcarLida', 'zap.online', 'zap.entrarNoGrupo', 'zap.status']) await assert.rejects(() => c.pedir(metodo), comCodigo('METHOD_NOT_FOUND'), metodo);
  assert.equal(await f.parar(), 0);
  assert.deepEqual(f.ligacoes(), ['iniciar', 'parar']);
  assert.ok(!fs.existsSync(path.join(c.pasta, 'guarda.owner')), 'soltou a trava');
  assert.match(c.registro(), /canal-ligado/);
});
await test('a varredura periódica tira do disco o que venceu', async () => {
  const c = await cenario();
  const f = await c.aberto();
  await f.evento(msg('t', { quando: Date.now(), somePorSegundos: 1 }));
  const linhas = () => {
    const db = new DatabaseSync(c.banco, { readOnly: true, timeout: 2000 });
    try { return db.prepare('SELECT COUNT(*) AS n FROM mensagens').get().n; } finally { db.close(); }
  };
  assert.equal(linhas(), 1);
  await ate(() => linhas() === 0, 'a vencida sair');
});
await test('evento que faz a guarda lançar não derruba o programa', async () => {
  const c = await cenario();
  const f = await c.aberto();
  await f.evento({ texto: 'qualquer' }, 'explosivo');
  await f.evento(msg('depois'));
  assert.equal((await c.estado()).mensagens, 1);
  assert.match(c.registro(), /evento-falhou erro=GUARDA_INDISPONIVEL/);
  assert.equal(f.saiu, null);
});
await test('proteção que não abre: fica no ar, não apaga nada e abre depois com o que havia', async () => {
  const c = await cenario();
  let f = await c.aberto();
  await f.evento(msg('a'));
  await f.evento(msg('b'));
  await f.parar();
  const antes = [fs.readFileSync(c.chave), fs.readFileSync(c.banco)];
  c.marcar('sem-protecao');
  f = await c.subir();
  await c.quando((e) => e.guarda === 'sem-chave', 'ficar sem chave');
  await dormir(400); // várias voltas do laço
  assert.deepEqual(await c.estado(), { conectado: false, motivo: 'sem-programa', guarda: 'sem-chave', mensagens: 0 }, 'sem a guarda não diz que falta parear');
  assert.equal((await f.saude()).ok, true);
  assert.deepEqual(f.ligacoes(), [], 'a ligação não começa sem a guarda');
  assert.deepEqual(await c.pedir('zap.enviar', { destino: ANA, texto: 'oi', chave: 'ap:1' }), { estado: 'falhou', motivo: 'sem-conexao' });
  await assert.rejects(() => c.pedir('zap.contatos', { depois: 0 }), comCodigo('GUARDA_FECHADA'));
  assert.deepEqual([fs.readFileSync(c.chave), fs.readFileSync(c.banco)], antes);
  assert.equal(c.registro().match(/guarda-sem-chave/g).length, 1, 'anota só quando muda');
  c.desmarcar('sem-protecao');
  await c.quando((e) => e.guarda === 'aberta' && e.mensagens === 2, 'abrir com as antigas');
  assert.doesNotMatch(c.registro(), /guarda-recriada/);
});
await test('trava ocupada: espera sem sair; trava perdida: para a ligação, fecha a guarda e volta', async () => {
  const c = await cenario();
  const outro = acquireOwnerLock(path.join(c.pasta, 'guarda'), { role: 'limpeza', heartbeatMs: 100, staleMs: 5000 });
  const f = await c.subir();
  await c.quando((e) => e.guarda === 'ocupada', 'ver a trava ocupada');
  await assert.rejects(() => c.pedir('zap.apagar'), comCodigo('GUARDA_OCUPADA'));
  assert.deepEqual(f.ligacoes(), []);
  assert.ok(!fs.existsSync(c.chave), 'sem a trava nem a chave é criada');
  outro.release();
  await c.quando((e) => e.guarda === 'aberta' && e.conectado, 'assumir quando solta');
  await f.evento(msg('a'));
  const trava = path.join(c.pasta, 'guarda.owner');
  const nossa = JSON.parse(fs.readFileSync(trava, 'utf8'));
  fs.writeFileSync(trava, JSON.stringify({ ...nossa, pid: process.pid, token: 'de-outro' }));
  await ate(() => f.ligacoes().includes('parar'), 'a ligação parar');
  await c.quando((e) => e.guarda === 'ocupada' && !e.conectado && e.mensagens === 0, 'a guarda fechar');
  fs.rmSync(trava);
  await c.quando((e) => e.guarda === 'aberta' && e.conectado && e.mensagens === 1, 'voltar');
  assert.match(c.registro(), /trava-perdida/);
  assert.deepEqual(f.ligacoes(), ['iniciar', 'parar', 'iniciar']);
});
await test('banco estragado e chave ilegível: recria', async () => {
  for (const [alvo, chaveMuda] of [['banco', false], ['chave', true]]) {
    const c = await cenario();
    let f = await c.aberto();
    await f.evento(msg('a'));
    await f.parar();
    const chaveAntes = fs.readFileSync(c.chave, 'utf8');
    fs.writeFileSync(c[alvo], 'isto não é um arquivo bom '.repeat(100));
    f = await c.aberto();
    assert.equal((await c.estado()).mensagens, 0, alvo);
    assert.match(c.registro(), /guarda-recriada/);
    assert.equal(fs.readFileSync(c.chave, 'utf8') !== chaveAntes, chaveMuda, alvo);
    await f.parar();
  }
});
await test('banco ocupado ou que não abre: não apaga', async () => {
  const c = await cenario();
  let f = await c.aberto();
  await f.evento(msg('a'));
  await f.parar();
  const chaveAntes = fs.readFileSync(c.chave, 'utf8');
  const dono = new DatabaseSync(c.banco);
  dono.exec('BEGIN EXCLUSIVE');
  f = await c.subir();
  await c.quando((e) => e.guarda === 'indisponivel', 'ver o banco ocupado');
  dono.exec('ROLLBACK');
  dono.close();
  await c.quando((e) => e.guarda === 'aberta' && e.mensagens === 1, 'abrir com a antiga');
  await f.parar();
  // um diretório no lugar do banco faz o papel de "sem permissão": não abre e não é estrago
  fs.rmSync(c.banco);
  fs.mkdirSync(c.banco);
  f = await c.subir();
  await c.quando((e) => e.guarda === 'indisponivel', 'ver que não abre');
  await dormir(300);
  assert.ok(fs.statSync(c.banco).isDirectory());
  assert.equal(fs.readFileSync(c.chave, 'utf8'), chaveAntes);
  assert.doesNotMatch(c.registro(), /guarda-recriada/);
  assert.deepEqual(f.ligacoes(), []);
});

section('Mensagens');
const RESPOSTA_MAX = 600_000;
const ANA_LID = '999000111222@lid';
const idsDe = (r) => r.mensagens.map((m) => m.id);
const bytesDe = (r) => Buffer.byteLength(JSON.stringify(r));

await test('pelo canal: as mais recentes do intervalo, `mais`, e o número acha o que veio pelo LID', async () => {
  const c = await cenario();
  const f = await c.aberto();
  const base = Date.now() - 60_000;
  await f.evento([1, 2, 3, 4, 5].map((i) => msg(`m${i}`, { quando: base + i })));
  await f.evento(msg('pelo-lid', { conversa: ANA_LID, autor: { id: ANA_LID, nome: null }, quando: base + 6 }));
  await f.evento(msg('do-bruno', { conversa: BRUNO, autor: { id: BRUNO, nome: 'Bruno Teste' }, quando: base + 7 }));
  assert.deepEqual(idsDe(await c.pedir('zap.mensagens', { conversa: ANA })), ['m1', 'm2', 'm3', 'm4', 'm5']);
  await f.evento(contatos([{ id: ANA, lid: ANA_LID }]));
  for (const conversa of [ANA, ANA_LID, ANA.replace('@', ':3@')]) {
    const r = await c.pedir('zap.mensagens', { conversa, limite: 2 });
    assert.deepEqual([idsDe(r), r.mais], [['m5', 'pelo-lid'], true], conversa);
  }
  const intervalo = await c.pedir('zap.mensagens', { desde: base + 2, ate: base + 5, limite: 3 });
  assert.deepEqual([idsDe(intervalo), intervalo.mais], [['m3', 'm4', 'm5'], true]);
  const justo = await c.pedir('zap.mensagens', { desde: base + 3, ate: base + 5, limite: 3 });
  assert.deepEqual([idsDe(justo), justo.mais], [['m3', 'm4', 'm5'], false], 'exatamente o limite não é `mais`');
  const tudo = await c.pedir('zap.mensagens');
  assert.deepEqual([tudo.mensagens.length, tudo.mais], [7, false]);
  assert.deepEqual(tudo.mensagens[5], { conversa: ANA, id: 'pelo-lid', autor: ANA, autorNome: null, minha: false, quando: base + 6, texto: 'oi pelo-lid', midia: null, cortado: false });
  await assert.rejects(() => c.pedir('zap.mensagens', { limite: 501 }), comCodigo('BAD_PARAMS'));
});
await test('o adaptador do cérebro entende o programa de verdade: o mesmo intervalo, com e sem os campos', async () => {
  const c = await cenario();
  const f = await c.aberto();
  const base = Date.now() - 60_000;
  await f.evento([1, 2, 3].map((i) => msg(`m${i}`, { quando: base + i })));
  const a = peloZap({ canal: c.canal });
  const bruto = await c.pedir('zap.mensagens', { conversa: ANA });
  assert.equal(bruto.mensagens.length, 3);
  assert.deepEqual(await a.mensagens({ conversa: ANA }), bruto);
  assert.deepEqual(await a.mensagens(), bruto);
  const duas = await a.mensagens({ conversa: ANA, desde: base, ate: Date.now(), limite: 2 });
  assert.deepEqual([idsDe(duas), duas.mais], [['m2', 'm3'], true]);
});
await test('com mensagens no limite de tamanho a resposta cabe em 600 KB e saem as mais antigas', async () => {
  const c = await cenario();
  const f = await c.aberto();
  const base = Date.now() - 60_000;
  // 4.000 caracteres é o máximo guardado; de 3 bytes cada, contar caracteres no lugar de bytes estouraria
  const cheia = (i) => msg(`g${String(i).padStart(2, '0')}`, { quando: base + i, texto: '€'.repeat(4000) });
  await f.evento(Array.from({ length: 60 }, (_, i) => cheia(i)));
  const r = await c.pedir('zap.mensagens', { conversa: ANA });
  assert.equal(r.mais, true);
  assert.ok(bytesDe(r) <= RESPOSTA_MAX, String(bytesDe(r)));
  assert.ok(bytesDe(r) + Buffer.byteLength(JSON.stringify(r.mensagens[0])) + 1 > RESPOSTA_MAX, 'não cortou mais do que precisava');
  assert.deepEqual(idsDe(r), Array.from({ length: r.mensagens.length }, (_, i) => cheia(60 - r.mensagens.length + i).id));
  assert.ok(r.mensagens.every((m) => m.texto.length === 4000 && !m.cortado));
  const poucas = await c.pedir('zap.mensagens', { limite: 10 });
  assert.deepEqual([idsDe(poucas)[0], idsDe(poucas).at(-1), poucas.mensagens.length, poucas.mais], ['g50', 'g59', 10, true]);
});
section('Apagar tudo');
await test('chave e banco novos, a antiga reentregue não volta, o que chega no meio entra, dois pedidos viram um', async () => {
  const c = await cenario();
  const f = await c.aberto();
  const antiga = msg('velha');
  await f.evento(antiga);
  await f.evento(contatos([{ id: BRUNO, nome: 'Bruno Teste' }]));
  const chaveAntes = fs.readFileSync(c.chave, 'utf8');
  c.marcar('protecao-lenta');
  const pedidos = Promise.all([c.pedir('zap.apagar'), c.pedir('zap.apagar')]);
  await dormir(200); // no meio do apagar (a chave nova demora)
  await f.evento(msg('no-meio', { quando: Date.now() }));
  const [um, dois] = await pedidos;
  assert.deepEqual(um, { ok: true, mensagens: 1, contatos: 1 });
  assert.deepEqual(dois, um);
  assert.equal(c.registro().match(/ apagado /g).length, 1);
  assert.notEqual(fs.readFileSync(c.chave, 'utf8'), chaveAntes);
  assert.equal((await c.estado()).mensagens, 1, 'o que chegou no meio entrou');
  await f.evento(antiga);
  await f.evento({ ...antiga, id: 'outra-velha' });
  assert.equal((await c.estado()).mensagens, 1, 'nada de antes volta');
  assert.equal((await c.pedir('zap.contatos', { depois: 0 })).total, 0);
  assert.deepEqual(f.ligacoes(), ['iniciar'], 'a ligação segue');
  await f.parar();
  await c.aberto();
  assert.equal((await c.estado()).mensagens, 1, 'a chave nova vale depois de reabrir');
});
await test('funciona sem a chave abrir; a marca vale na guarda que nascer depois', async () => {
  const c = await cenario();
  let f = await c.aberto();
  const antiga = msg('velha');
  await f.evento(antiga);
  await f.parar();
  c.marcar('sem-protecao');
  f = await c.subir();
  await c.quando((e) => e.guarda === 'sem-chave', 'ficar sem chave');
  assert.deepEqual(await c.pedir('zap.apagar'), { ok: true, mensagens: 1, contatos: 0 });
  assert.ok(!fs.existsSync(c.banco) && !fs.existsSync(c.chave));
  c.desmarcar('sem-protecao');
  await c.quando((e) => e.guarda === 'aberta' && e.conectado, 'abrir a nova');
  await f.evento(antiga);
  assert.equal((await c.estado()).mensagens, 0);
});

section('Fresta por fresta (o programa neste processo, com canal, trava, chave e ligação de mentira)');
const CHAVE = crypto.randomBytes(32);
const erroDeChave = () => Object.assign(new Error('CHAVE_PROTECAO'), { code: 'CHAVE_PROTECAO' });
async function emMemoria({ pasta = path.join(tmp, `m${++n}`), ligacao = {}, chaveiro = {}, tempos = {}, esperar = true } = {}) {
  const chave = path.join(pasta, 'guarda.chave');
  const x = { pasta, chave, metodos: {}, registro: [], aoEvento: null, envios: 0, iniciou: 0, parou: 0, perderTrava: null };
  const l = {
    iniciar: async ({ aoEvento }) => { x.iniciou += 1; x.aoEvento = aoEvento; },
    parar: async () => { x.parou += 1; },
    estado: () => ({ conectado: true }),
    enviar: async () => { x.envios += 1; return { estado: 'enviado' }; },
    ...ligacao,
  };
  x.p = criarProcessoDoZap({
    pasta, registro: { anotar: (codigo) => x.registro.push(codigo) }, ligacao: l,
    chaveiro: {
      existe: () => fs.existsSync(chave), abrir: async () => CHAVE, criar: async () => { fs.writeFileSync(chave, 'x'); return CHAVE; },
      apagar: () => fs.rmSync(chave, { force: true }), ...chaveiro,
    },
    conectarCanal: () => ({ handle: (nome, fn) => { x.metodos[nome] = fn; }, onState() {}, close: async () => {} }),
    trava: (_, { onLost }) => { const posse = { held: true, release() {} }; x.perderTrava = () => { posse.held = false; onLost(); }; return posse; },
    tempos: { esperas: [30], pararLigacaoMs: 100, ...tempos },
  });
  x.estado = () => x.metodos['zap.estado']();
  fs.mkdirSync(pasta, { recursive: true });
  noMesmoProcesso.add(x.p);
  x.p.iniciar();
  if (esperar) await ate(() => x.estado().guarda === 'aberta' && x.aoEvento, 'abrir');
  return x;
}
const contarNoDisco = (pasta) => {
  const db = new DatabaseSync(path.join(pasta, 'guarda.db'), { readOnly: true });
  try { return db.prepare('SELECT COUNT(*) AS n FROM mensagens').get().n; } finally { db.close(); }
};

await test('o histórico em bloco entra inteiro, e o motivo da ligação só passa se for um código', async () => {
  const x = await emMemoria({ ligacao: { estado: () => ({ conectado: false, motivo: 'Ana Exemplo 5500900001234' }) } });
  x.aoEvento([msg('a'), msg('b')]);
  assert.deepEqual(x.estado(), { conectado: false, guarda: 'aberta', mensagens: 2 });
});
await test('envio que lança é incerto e a ligação foi chamada uma vez só', async () => {
  let envios = 0;
  const x = await emMemoria({ ligacao: { enviar: async () => { envios += 1; throw new Error('caiu depois de mandar'); } } });
  assert.deepEqual(await x.metodos['zap.enviar']({ destino: ANA, texto: 'oi', chave: 'a:1' }), { estado: 'incerto' });
  assert.equal(envios, 1);
});
await test('erro passageiro ao abrir o banco não apaga a guarda; as vencidas saem já na abertura', async () => {
  const x = await emMemoria();
  x.aoEvento([msg('fica'), msg('vence')]);
  await x.p.parar();
  const banco = path.join(x.pasta, 'guarda.db');
  const db = new DatabaseSync(banco);
  db.exec('UPDATE mensagens SET vence = 1 WHERE rowid = 2');
  db.close();
  const antes = fs.readFileSync(banco);
  const y = await emMemoria({ pasta: x.pasta, chaveiro: { abrir: async () => Buffer.alloc(16) }, esperar: false }); // chave torta: o banco não abre, mas daria para apagar
  await ate(() => y.estado().guarda === 'indisponivel', 'ver que não abre');
  await dormir(100);
  await y.p.parar();
  assert.deepEqual(fs.readFileSync(banco), antes);
  await emMemoria({ pasta: x.pasta });
  assert.equal(contarNoDisco(x.pasta), 1);
});
await test('ligação que falha ao começar tenta de novo; a falha atrasada de uma antiga não mexe na que está de pé', async () => {
  let vezes = 0;
  let falharPrimeira;
  const x = await emMemoria({
    ligacao: {
      iniciar: () => { vezes += 1; if (vezes === 1) return Promise.reject(new Error('x')); if (vezes === 2) return new Promise((_, r) => { falharPrimeira = r; }); return Promise.resolve(); },
    },
    esperar: false,
  });
  await ate(() => vezes === 2, 'tentar de novo');
  x.perderTrava();
  await ate(() => vezes === 3, 'religar depois da trava');
  falharPrimeira(new Error('atrasada'));
  await dormir(150);
  assert.equal(vezes, 3, 'sem uma segunda ligação por cima');
  assert.deepEqual(await x.metodos['zap.enviar']({ destino: ANA, texto: 'oi', chave: 'a:1' }), { estado: 'enviado' });
});
await test('ligação que não responde à parada não impede a guarda de reabrir', async () => {
  const x = await emMemoria({ ligacao: { parar: () => new Promise(() => {}) } });
  x.perderTrava();
  assert.equal(x.estado().guarda, 'abrindo');
  await ate(() => x.estado().guarda === 'aberta' && x.iniciou === 2, 'reabrir e religar');
});
await test('parada no meio da criação da chave: nada abre nem liga depois', async () => {
  let soltar;
  const x = await emMemoria({ chaveiro: { criar: () => new Promise((r) => { soltar = r; }) }, esperar: false });
  await ate(() => soltar, 'pedir a chave');
  await x.p.parar();
  soltar(CHAVE);
  await dormir(100);
  assert.equal(x.iniciou, 0);
  assert.ok(!fs.existsSync(path.join(x.pasta, 'guarda.db')));
});
await test('apagar e sair antes de a guarda nova nascer: o apagado não volta pelo histórico na próxima subida', async () => {
  let falha = false;
  const x = await emMemoria({ chaveiro: { criar: async () => { if (falha) throw erroDeChave(); return CHAVE; } } });
  const velha = msg('velha');
  x.aoEvento(velha);
  fs.writeFileSync(`${x.chave}.tmp-abc`, 'sobra de uma criação interrompida');
  falha = true;
  assert.deepEqual(await x.metodos['zap.apagar'](), { ok: true, mensagens: 1, contatos: 0 });
  assert.equal(x.parou, 1, 'sem guarda, a ligação para (o que chegasse se perderia)');
  await x.p.parar();
  assert.deepEqual(fs.readdirSync(x.pasta), ['apagado-ate']);
  const y = await emMemoria({ pasta: x.pasta });
  y.aoEvento([velha, msg('nova', { quando: Date.now() })]);
  assert.equal(y.estado().mensagens, 1);
  assert.ok(!fs.existsSync(path.join(x.pasta, 'apagado-ate')));
});
await test('apagar que falha no meio avisa, e o que era para sair não volta', async () => {
  const pasta = path.join(tmp, `m${++n}`);
  const teimoso = path.join(pasta, 'guarda.db.zz'); // um diretório com o nome do banco faz a apagada dos arquivos lançar
  const x = await emMemoria({ pasta, chaveiro: { apagar: () => { fs.rmSync(path.join(pasta, 'guarda.chave'), { force: true }); fs.mkdirSync(teimoso, { recursive: true }); } } });
  const velha = msg('velha');
  x.aoEvento(velha);
  await assert.rejects(() => x.metodos['zap.apagar'](), comCodigo('APAGAR_FALHOU'));
  fs.rmdirSync(teimoso);
  await ate(() => x.estado().guarda === 'aberta', 'reabrir');
  x.aoEvento(velha);
  assert.equal(x.estado().mensagens, 0);
});

await test('sem limite vêm 500; parâmetro torto é BAD_PARAMS e guarda fechada é GUARDA_FECHADA', async () => {
  const x = await emMemoria();
  const base = Date.now() - 60_000;
  x.aoEvento(Array.from({ length: 501 }, (_, i) => msg(`n${i}`, { quando: base + i })));
  const pedir = x.metodos['zap.mensagens'];
  for (const p of [undefined, null, {}, { conversa: null, desde: null, ate: null, limite: null }, { limite: 500 }]) {
    const r = pedir(p);
    assert.deepEqual([r.mensagens.length, r.mensagens[0].id, r.mensagens.at(-1).id, r.mais], [500, 'n1', 'n500', true]);
  }
  for (const torto of [{ limite: 0 }, { limite: 501 }, { limite: 1.5 }, { limite: '10' }, { conversa: 'status@broadcast' }, { conversa: '' }, { conversa: 7 },
    { desde: '1' }, { desde: -1 }, { desde: NaN }, { ate: Infinity }, { ate: {} }]) {
    assert.throws(() => pedir(torto), comCodigo('BAD_PARAMS'), JSON.stringify(torto));
  }
  await x.p.parar();
  const fechada = await emMemoria({ chaveiro: { criar: async () => { throw erroDeChave(); } }, esperar: false });
  await ate(() => fechada.estado().guarda === 'sem-chave', 'sem chave');
  assert.throws(() => fechada.metodos['zap.mensagens']({}), comCodigo('GUARDA_FECHADA'));
});

section('Parear, QR, desconectar e o aviso');
const FASE_SEM_GUARDA = { fase: 'sem-conexao' };
await test('sem a guarda aberta não pareia nem desconecta; com ela, só passam campos conferidos', async () => {
  let chamadas = 0;
  let torto = { fase: 'Ana Exemplo 5500900001234', lado: 21, bits: '2'.repeat(441), final: '5500900001234', texto: 'segredo' };
  const ligacao = {
    parear: async () => { chamadas += 1; return torto; }, qr: () => torto, desconectar: async () => { chamadas += 1; return { ok: 'sim', noCelular: true, jid: ANA }; },
    estado: () => ({ conectado: true, final: torto.final }),
  };
  const fechada = await emMemoria({ ligacao, chaveiro: { criar: async () => { throw erroDeChave(); } }, esperar: false });
  await ate(() => fechada.estado().guarda === 'sem-chave', 'sem chave');
  assert.deepEqual(await fechada.metodos['zap.parear'](), FASE_SEM_GUARDA);
  assert.deepEqual(fechada.metodos['zap.qr'](), FASE_SEM_GUARDA);
  assert.deepEqual(await fechada.metodos['zap.desconectar'](), { ok: false, noCelular: false });
  assert.equal(chamadas, 0);
  await fechada.p.parar();

  const x = await emMemoria({ ligacao });
  assert.deepEqual(await x.metodos['zap.parear'](), { fase: 'erro' });
  assert.deepEqual(x.metodos['zap.qr'](), { fase: 'erro' });
  assert.deepEqual(await x.metodos['zap.desconectar'](), { ok: false, noCelular: true });
  assert.deepEqual(x.estado(), { conectado: true, guarda: 'aberta', mensagens: 0 });
  torto = { fase: 'qr', lado: 21, bits: '01'.repeat(220) + '1', texto: 'segredo' };
  assert.deepEqual(x.metodos['zap.qr'](), { fase: 'qr', lado: 21, bits: torto.bits });
  for (const ruim of [{ lado: 20, bits: '1'.repeat(400) }, { lado: 178, bits: '1'.repeat(178 * 178) }, { lado: 21, bits: '1'.repeat(440) }, { lado: '21', bits: torto.bits }]) {
    torto = { fase: 'qr', ...ruim };
    assert.deepEqual(x.metodos['zap.qr'](), { fase: 'qr' });
  }
  torto = { fase: 'conectado', final: '1234' };
  assert.deepEqual(x.metodos['zap.qr'](), { fase: 'conectado', final: '1234' });
  assert.equal(x.estado().final, '1234');
});
await test('o apagar pede à ligação que esqueça, e a falha disso não derruba o apagar', async () => {
  let esqueceu = 0;
  const x = await emMemoria({ ligacao: { esquecer: async () => { esqueceu += 1; throw new Error('5500900001234'); } } });
  assert.equal((await x.metodos['zap.apagar']()).ok, true);
  await ate(() => x.registro.includes('esquecer-falhou'), 'anotar');
  assert.equal(esqueceu, 1);
});
await test('o aviso vai ao cérebro quando o canal abre e fica pendente até ele confirmar', async () => {
  const c = await cenario();
  const pedidos = [];
  let responder = () => ({ ok: false });
  c.canal.handle('zap.aviso', (params) => { pedidos.push(params); return responder(); }, { roles: ['zap'] });
  c.marcar('aviso-pendente');
  const f = await c.aberto();
  await ate(() => pedidos.length >= 2, 'insistir enquanto não confirma');
  assert.ok(!f.msgs.some((m) => m.tipo === 'aviso-entregue'));
  responder = () => ({ ok: true });
  await ate(() => f.msgs.some((m) => m.tipo === 'aviso-entregue'), 'entregar');
  const quantos = pedidos.length;
  await dormir(300);
  assert.equal(pedidos.length, quantos, 'entregue uma vez só');
  assert.deepEqual(pedidos[0], { codigo: 'desvinculado' });
  f.mandar({ tipo: 'parou' });
  await ate(() => pedidos.length === quantos + 1, 'a parada nova avisa na hora');
  assert.deepEqual(pedidos.at(-1), { codigo: 'recusado' });
});
await test('parou por outro motivo enquanto o aviso ia: o segundo também é entregue', async () => {
  const c = await cenario();
  const pedidos = [];
  let f = null;
  c.canal.handle('zap.aviso', async ({ codigo }) => {
    pedidos.push(codigo);
    if (pedidos.length === 1) {
      await ate(() => f, 'o programa estar à mão');
      f.mandar({ tipo: 'parou' });
      await dormir(200); // a parada nova chega com o primeiro aviso ainda no ar
    }
    return { ok: true };
  }, { roles: ['zap'] });
  c.marcar('aviso-pendente');
  f = await c.aberto();
  await ate(() => pedidos.length === 2, 'avisar a segunda parada');
  assert.deepEqual(pedidos, ['desvinculado', 'recusado']);
});

await test('o limite de promessas soltas é por minuto: as de antes não somam', async () => {
  const c = await cenario();
  const f = await c.aberto();
  const anotadas = () => (c.registro().match(/promessa-solta/g) ?? []).length;
  f.mandar({ tipo: 'rejeitar', texto: 'x', vezes: 20 });
  await ate(() => anotadas() === 20, 'anotar as 20');
  f.mandar({ tipo: 'rejeitar', texto: 'x', salto: 61_000 });
  await ate(() => anotadas() === 21 || f.saiu !== null, 'a 21ª');
  await dormir(200);
  assert.equal(f.saiu, null);
});

section('Nada de conteúdo fora da guarda');
await test('texto, nome e número marcados não aparecem em disco, saída, saúde, erro nem log do canal', async () => {
  const TEXTO = 'ZEBRA-LILAS-4471 o segredo';
  const NOME = 'Quartzo Exemplo Marcado';
  const NUMERO = '5500900007777';
  const conversa = `${NUMERO}@s.whatsapp.net`;
  const tudo = `${TEXTO} | ${NOME} | ${NUMERO}`;
  const c = await cenario();
  const vistos = [];
  const procurar = (onde) => {
    const arquivos = fs.readdirSync(c.raiz, { recursive: true }).map((nome) => path.join(c.raiz, nome)).filter((p) => fs.statSync(p).isFile());
    const alvos = [...arquivos.map((p) => [path.relative(c.raiz, p), fs.readFileSync(p)]), ...onde.map(([nome, texto]) => [nome, Buffer.from(texto)])];
    for (const [nome, bytes] of alvos) {
      for (const p of [TEXTO, NOME, NUMERO]) {
        for (const codificacao of ['utf8', 'utf16le']) assert.ok(!bytes.includes(Buffer.from(p, codificacao)), `"${p}" (${codificacao}) apareceu em ${nome}`);
      }
    }
    return arquivos.map((p) => path.relative(c.raiz, p).replaceAll('\\', '/'));
  };
  const semMarca = async (metodo, params) => {
    try { vistos.push(JSON.stringify(await c.pedir(metodo, params))); } catch (err) { vistos.push(`${err.code} ${err.message} ${JSON.stringify(err)}`); }
  };
  const marcada = () => msg('m1', { conversa, autor: { id: conversa, nome: NOME }, texto: TEXTO });
  const processos = [];
  const subir = async () => { const f = await c.aberto(); processos.push(f); return f; };

  let f = await subir();
  await f.evento(marcada());
  await f.evento(contatos([{ id: conversa, nome: NOME, numero: NUMERO }]));
  await f.evento({ texto: tudo }, 'explosivo');
  assert.equal((await c.estado()).mensagens, 1, 'a marcada foi guardada mesmo');
  await semMarca('zap.enviar', { destino: conversa, texto: `LANCAR ${tudo}`, chave: 'ap:1' });
  await semMarca('zap.enviar', { destino: conversa, texto: `ESTRANHO ${tudo}`, chave: 'ap:2' });
  await semMarca('zap.enviar', { destino: tudo, texto: tudo, chave: tudo });
  await semMarca('zap.estado', {});
  assert.equal((await c.pedir('zap.mensagens', {})).mensagens[0].texto, TEXTO); // a resposta leva o texto; os logs, conferidos abaixo, não
  await semMarca('zap.mensagens', { conversa: tudo });
  vistos.push(JSON.stringify(await f.saude()));
  const nomes = procurar([]);
  assert.ok(nomes.includes('secrets/whatsapp/guarda.db') && nomes.includes('logs/zap.log'), nomes.join());
  f.mandar({ tipo: 'lancar', texto: tudo });
  assert.equal(await f.fim(), 1);

  f = await subir();
  f.mandar({ tipo: 'rejeitar', texto: tudo });
  await ate(() => c.registro().includes('promessa-solta'), 'anotar a promessa solta');
  await dormir(200);
  assert.equal(f.saiu, null, 'uma promessa solta não derruba o programa');
  f.mandar({ tipo: 'rejeitar', texto: tudo, vezes: 30 });
  assert.equal(await f.fim(), 1, 'uma enxurrada delas é erro grave');

  f = await subir();
  await semMarca('zap.apagar', {});
  await semMarca('zap.contatos', { depois: 0 });
  vistos.push(JSON.stringify(await f.saude()));
  await f.parar();

  assert.match(c.registro(), /erro-grave erro=TypeError/);
  assert.match(c.registro(), /erro-grave erro=Error/);
  assert.match(c.registro(), /promessa-solta erro=Error/);
  assert.match(c.registro(), /envio-falhou erro=Error/);
  procurar([
    ...processos.flatMap((p, i) => [[`saída ${i}`, p.saida], [`erro ${i}`, p.erros], [`mensagens ${i}`, JSON.stringify(p.msgs)]]),
    ['respostas e erros do canal', vistos.join('\n')],
    ['log do canal', c.logsDoCanal.join('\n')],
  ]);
  // fora o aviso do próprio Node sobre o node:sqlite, a saída de erro fica vazia
  for (const p of processos) assert.equal(p.erros.replace(/^.*(ExperimentalWarning|--trace-warnings).*$/gm, '').trim(), '');
});

await encerrarTudo();
await test('o bloqueio de integração externa não viu nenhuma tentativa', () => bloqueio.fechar('fim'));
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} testes ok, ${failures.length} falhas`);
process.exitCode = failures.length ? 1 : 0;
