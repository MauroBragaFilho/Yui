// WhatsApp, os áudios viram texto neste PC (YUI_WHATSAPP_AUDIO=local): o transcritor, a fila, de onde baixar, o texto na guarda, o pedido
// "transcreve o áudio da Ana" e a senha ditada. Placa, ffmpeg, Whisper e WhatsApp são de mentira; os contatos, inventados; nada vai à rede.
// Execução: npm run test:whatsappaudio   (node tests/test-whatsapp-audio.js)
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import * as real from '../zap-lib/index.js';
import { rodar, comCabecalho, temSom, limparTranscricao, criarTranscritor, PROGRAMA, MODELO, MAX_SEGUNDOS } from '../src/core/whatsapp/zap/transcritor.js';
import { criarFilaDeAudio } from '../src/core/whatsapp/zap/audio.js';
import { criarTradutor, MAX_BYTES_DO_AUDIO } from '../src/core/whatsapp/zap/traducao.js';
import { criarConexao } from '../src/core/whatsapp/zap/conexao.js';
import { abrirGuarda } from '../src/core/whatsapp/zap/guarda.js';
import { MAX_TEXTO_GUARDADO } from '../src/core/whatsapp/zap/regras.js';
import { criarLeitor, MAX_NA_DM } from '../src/core/whatsapp/leitor.js';
import { repartir, sistema, MAX_POR_AUDIO, MAX_POR_MENSAGEM } from '../src/core/whatsapp/resumoIa.js';
import { reconhecerPedidoDeWhatsApp } from '../src/core/whatsapp/pedido.js';
import { semSegredoNaConversa } from '../src/core/whatsapp/segredo.js';
import { ouveAudio } from '../src/core/whatsapp/modo.js';

const RAIZ = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-whatsapp-audio-'));
let naRede = 0;
globalThis.fetch = async () => { naRede += 1; throw new Error('sem rede no teste'); };
let passed = 0;
const failures = [];
const test = async (name, fn) => {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (err) {
    failures.push(name); console.log(`  FALHA ${name}\n        ${String(err?.stack ?? err).split('\n').slice(0, 10).join('\n        ')}`);
  }
};
const section = (t) => console.log(`\n${t}`);
const dormir = (ms) => new Promise((r) => { setTimeout(r, ms); });
async function ate(fn, oQue, prazoMs = 3000) {
  const fim = Date.now() + prazoMs;
  while (!fn()) {
    if (Date.now() > fim) throw new Error(`não aconteceu: ${oQue}`);
    await dormir(5);
  }
}

const FRASE = 'ZEBRA-LILAS-4471';
const MEU = '5500900000000:3@s.whatsapp.net';
const ANA = '5500900001234@s.whatsapp.net';
const BRUNO = '5500900005678@s.whatsapp.net';
const GRUPO = '5500900001234-1600000000@g.us';
let n = 0;
const novaPasta = () => { const p = path.join(tmp, `p${++n}`); fs.mkdirSync(p, { recursive: true }); return p; };

section('Rodar um programa');
/** Um processo de mentira (a CI barra os de verdade): `faz(filho)` diz o que ele faz depois de abrir. Sem `pid`, a prioridade não toca em ninguém. */
function processo(faz = () => {}) {
  const abertos = [];
  const abrir = (exe, args, opcoes) => {
    const filho = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stdin: new EventEmitter(), recebeu: undefined, mortes: 0, opcoes });
    filho.stdin.end = (dados) => { filho.recebeu = dados; };
    filho.kill = () => { filho.mortes += 1; setImmediate(() => filho.emit('close', null)); };
    abertos.push(filho);
    setImmediate(() => faz(filho));
    return filho;
  };
  return { abertos, rodar: (opcoes = {}) => rodar('programa.exe', ['-x'], { prazoMs: 5000, maxSaida: 1000, abrir, ...opcoes }) };
}
await test('entra e sai por pipe; código diferente de zero é "falhou"; programa que não existe, "nao-abriu"', async () => {
  const eco = processo((f) => { f.stdout.emit('data', f.recebeu.subarray(0, 2)); f.stdout.emit('data', f.recebeu.subarray(2)); f.emit('close', 0); });
  const r = await eco.rodar({ entrada: Buffer.from('olá') });
  assert.deepEqual([r.ok, r.saida.toString(), eco.abertos[0].mortes], [true, 'olá', 0]);
  assert.deepEqual([eco.abertos[0].opcoes.stdio, eco.abertos[0].opcoes.windowsHide, eco.abertos[0].opcoes.shell], [['pipe', 'pipe', 'ignore'], true, undefined]);
  // saiu sem ler a entrada toda: o erro do pipe não derruba nada
  assert.deepEqual(await processo((f) => { f.stdin.emit('error', new Error('EPIPE')); f.emit('close', 3); }).rodar({ entrada: Buffer.alloc(500_000) }), { ok: false, motivo: 'falhou' });
  assert.deepEqual(await processo((f) => { f.emit('error', new Error('ENOENT')); }).rodar(), { ok: false, motivo: 'nao-abriu' });
  assert.deepEqual(await processo().rodar({ abrir: () => { throw new Error('EPERM'); } }), { ok: false, motivo: 'nao-abriu' });
});
await test('prazo, saída grande demais e cancelar encerram o programa', async () => {
  const parado = processo();
  assert.deepEqual(await parado.rodar({ prazoMs: 30 }), { ok: false, motivo: 'prazo' });
  const falador = processo((f) => { f.stdout.emit('data', Buffer.alloc(600)); f.stdout.emit('data', Buffer.alloc(600)); });
  assert.deepEqual(await falador.rodar(), { ok: false, motivo: 'grande' });
  const c = new AbortController();
  setTimeout(() => c.abort(), 30);
  assert.deepEqual(await parado.rodar({ sinal: c.signal }), { ok: false, motivo: 'cancelado' });
  assert.deepEqual(await parado.rodar({ sinal: c.signal }), { ok: false, motivo: 'cancelado' });
  assert.equal(parado.abertos.length, 2, 'já cancelado: nem abre');
  assert.deepEqual([...parado.abertos, ...falador.abertos].map((f) => f.mortes), [1, 1, 1]);
});
await test('o programa não recebe nada da Yui nem do Node no ambiente', async () => {
  process.env.YUI_SEGREDO_DE_TESTE = FRASE;
  const p = processo((f) => f.emit('close', 0));
  await p.rodar();
  delete process.env.YUI_SEGREDO_DE_TESTE;
  const { env } = p.abertos[0].opcoes;
  assert.ok(Object.keys(env).length > 0);
  assert.deepEqual(Object.keys(env).filter((k) => /^(YUI_|NODE_)/i.test(k)), []);
  assert.ok(!JSON.stringify(env).includes(FRASE));
});

section('O som e o texto');
/** PCM de 16 kHz: um tom nos primeiros `comSom` segundos e silêncio até `total`. */
function pcm(comSom, total = comSom) {
  const b = Buffer.alloc(Math.round(total * 16_000) * 2);
  for (let i = 0; i < Math.round(comSom * 16_000); i += 1) b.writeInt16LE(Math.round(8000 * Math.sin(i / 8)), i * 2);
  return b;
}
await test('silêncio e um estalo não têm som; 0,4 s de voz já tem', () => {
  assert.equal(temSom(Buffer.alloc(0)), false);
  assert.equal(temSom(pcm(0, 5)), false);
  assert.equal(temSom(pcm(0.1, 5)), false);
  assert.equal(temSom(pcm(0.4, 5)), true);
});
await test('o cabeçalho do WAV diz o tamanho certo', () => {
  const som = pcm(1);
  const w = comCabecalho(som);
  assert.equal(w.length, 44 + som.length);
  assert.deepEqual([w.toString('latin1', 0, 4), w.readUInt32LE(4), w.toString('latin1', 8, 12), w.readUInt32LE(24), w.readUInt16LE(34), w.readUInt32LE(40)],
    ['RIFF', 36 + som.length, 'WAVE', 16_000, 16, som.length]);
});
await test('o texto sai numa linha, sem os tempos, sem barulho e sem frase em laço', () => {
  assert.equal(limparTranscricao('\r\n[00:00:00.000 --> 00:00:05.580]   Oi, Ana.\r\n[00:01:06.740 --> 00:01:11.520]   Chego às 8. [Música]\r\n'), 'Oi, Ana. Chego às 8.');
  const laco = Array.from({ length: 40 }, (_, i) => `[00:00:${String(i).padStart(2, '0')}.000 --> 00:00:${String(i).padStart(2, '0')}.900]   e aí ela falou`).join('\n');
  assert.equal(limparTranscricao(laco), 'e aí ela falou e aí ela falou e aí ela falou');
  assert.equal(limparTranscricao('Não. Não. Não.'), 'Não. Não. Não.');
});
await test('o que o Whisper inventa sobre ruído não vira fala; dentro de uma fala, fica', () => {
  for (const t of ['', ' ... ', '[Música]', 'E aí', 'Legendas pela comunidade Amara.org', 'Obrigado por assistir!', 'Obrigada por ver o vídeo.', 'Inscreva-se no canal', undefined]) assert.equal(limparTranscricao(t), '', String(t));
  for (const t of ['E aí, tudo bem?', 'Obrigado por assistir a minha apresentação ontem, foi muito importante para mim.', 'Obrigado por verificar isso pra mim.', 'Obrigada por ver meu carro ontem, viu?', 'Inscreva-se até sexta no concurso, tá?']) assert.equal(limparTranscricao(t), t);
});

section('O transcritor');
/** Os programas de mentira: cada um responde o que o teste mandar. */
function programas({ placa = '3900, 5', som = pcm(3), fala = '[00:00:00.000 --> 00:00:02.000]   Oi, Ana.' } = {}) {
  const usos = [];
  const executar = async (exe, args, opcoes) => {
    usos.push({ exe: path.basename(exe), args, opcoes });
    const r = exe === 'nvidia-smi' ? placa : path.basename(exe) === PROGRAMA ? fala : som;
    return typeof r === 'string' || Buffer.isBuffer(r) ? { ok: true, saida: Buffer.from(r) } : { ok: false, motivo: r.motivo };
  };
  const pasta = novaPasta();
  fs.writeFileSync(path.join(pasta, PROGRAMA), '');
  fs.writeFileSync(path.join(pasta, MODELO), '');
  return { usos, pasta, t: criarTranscritor({ pasta, env: {}, executar }) };
}
await test('pronto só com o programa e o modelo na pasta', () => {
  const { t, pasta } = programas();
  assert.equal(t.pronto(), true);
  fs.rmSync(path.join(pasta, MODELO));
  assert.equal(t.pronto(), false);
  for (const p of ['', undefined, path.join(tmp, 'nada')]) assert.equal(criarTranscritor({ pasta: p, env: {} }).pronto(), false);
});
await test('a placa: livre, ocupada por memória ou por uso, ou sem resposta', async () => {
  for (const [placa, quer] of [['3900, 5', 'sim'], ['1300, 69', 'sim'], ['1299, 0', 'ocupada'], ['3900, 70', 'ocupada'], ['Failed to initialize NVML', 'sem-placa'], [{ motivo: 'falhou' }, 'sem-placa']]) {
    assert.equal(await programas({ placa }).t.livre(), quer, JSON.stringify(placa));
  }
});
await test('ogg entra por pipe, só com opus, e o Whisper recebe o WAV sem escrever arquivo', async () => {
  const { t, usos } = programas();
  assert.deepEqual(await t.transcrever(Buffer.from('ogg')), { ok: true, texto: 'Oi, Ana.', segundos: 3, cortado: false });
  const [ff, wh] = usos;
  assert.equal(ff.opcoes.entrada.toString(), 'ogg');
  const antesDaEntrada = ff.args.slice(0, ff.args.indexOf('-i')).join(' ');
  assert.match(antesDaEntrada, /-protocol_whitelist pipe -f ogg -c:a opus$/);
  assert.deepEqual([ff.args[ff.args.indexOf('-i') + 1], ff.args.at(-1), ff.args[ff.args.indexOf('-t') + 1]], ['pipe:0', 'pipe:1', String(MAX_SEGUNDOS)]);
  assert.equal(wh.opcoes.entrada.toString('latin1', 0, 4), 'RIFF');
  assert.ok(wh.args.join(' ').includes('-f - -of nada -l pt'));
  assert.ok(!wh.args.some((a) => /^-(nt|o(txt|srt|vtt|csv|j|json|lrc|wts)|ojf|tr)$/.test(a)), 'sem os tempos perde a frase da emenda; com formato escreveria um arquivo');
});
await test('sem fala e formato torto são definitivos; o prazo não; o de 5 minutos sai cortado', async () => {
  const motivo = async (o) => (await programas(o).t.transcrever(Buffer.from('x'))).motivo;
  assert.equal(await motivo({ som: pcm(0, 3) }), 'sem-fala');
  assert.equal(await motivo({ fala: 'E aí' }), 'sem-fala');
  assert.equal(await motivo({ som: { motivo: 'falhou' } }), 'formato');
  assert.equal(await motivo({ som: { motivo: 'grande' } }), 'formato');
  for (const m of ['prazo', 'nao-abriu']) assert.equal(await motivo({ som: { motivo: m } }), m, 'sem o ffmpeg a culpa não é do áudio');
  assert.equal(await motivo({ fala: { motivo: 'prazo' } }), 'prazo');
  assert.equal((await programas({ som: pcm(1, MAX_SEGUNDOS) }).t.transcrever(Buffer.from('x'))).cortado, true);
});

section('A fila');
const audio = (id, quando = 1, conversa = ANA) => ({ conversa, id, quando });
/** A fila com transcritor e ganchos de mentira. `segurar`: a transcrição só termina quando o teste solta. */
function fila({ placa = () => 'sim', resultado = (id) => ({ ok: true, texto: `fala ${id}`, segundos: 3, cortado: false }), baixar, falta = () => true, pronto = true, segurar = false, tempos = {}, ...resto } = {}) {
  const c = { textos: [], anotado: [], baixados: [], soltar: null, juntos: 0, maximo: 0 };
  c.fila = criarFilaDeAudio({
    registro: { anotar: (codigo, numeros) => c.anotado.push([codigo, numeros]) },
    tempos: { falhaMs: 5, ocupadaMs: 15, folgaMs: 1, ...tempos },
    transcritor: {
      pronto: () => pronto,
      livre: async () => placa(),
      transcrever: async (bytes, { sinal }) => {
        c.juntos += 1;
        c.maximo = Math.max(c.maximo, c.juntos);
        if (segurar) await new Promise((r) => { c.soltar = r; sinal.addEventListener('abort', r, { once: true }); });
        else await dormir(1);
        c.juntos -= 1;
        return sinal.aborted ? { ok: false, motivo: 'cancelado' } : resultado(bytes.toString());
      },
    },
    ...resto,
  });
  c.ligar = () => c.fila.ligar({
    falta: (x) => falta(x), pronto: (ev) => c.textos.push(ev),
    baixar: async (fonte, sinal) => { c.baixados.push(fonte); return baixar ? baixar(fonte, sinal) : Buffer.from(fonte); },
  });
  c.codigos = () => c.anotado.map(([x]) => x);
  c.pedir = (...ids) => ids.forEach(([id, quando]) => c.fila.pedir(audio(id, quando), id));
  c.vazia = () => ate(() => c.fila.numeros().fila === 0 && c.juntos === 0, 'a fila esvaziar');
  c.ligar();
  return c;
}
await test('um por vez, o mais novo primeiro, e o texto volta como evento', async () => {
  const c = fila();
  c.pedir(['a', 1], ['c', 3], ['b', 2]);
  c.fila.pedir(audio('a', 1), 'a'); // repetido
  await c.vazia();
  assert.deepEqual(c.textos.map((e) => e.id), ['c', 'b', 'a']);
  assert.deepEqual(c.textos[0], { tipo: 'transcrita', conversa: ANA, id: 'c', texto: 'fala c', cortado: false });
  assert.equal(c.maximo, 1);
  assert.deepEqual(c.codigos(), ['audio-ligado', 'audio-transcrito', 'audio-transcrito', 'audio-transcrito']);
});
await test('o que a guarda não espera mais não é baixado', async () => {
  const c = fila({ falta: (x) => x.id !== 'apagado' });
  c.pedir(['apagado', 2], ['vale', 1]);
  await c.vazia();
  assert.deepEqual(c.baixados, ['vale']);
});
await test('placa ocupada: ninguém é baixado, avisa uma vez no registro e tenta de novo sozinha', async () => {
  let ocupada = true;
  const c = fila({ placa: () => (ocupada ? 'ocupada' : 'sim') });
  c.pedir(['a', 1]);
  await dormir(80);
  c.pedir(['b', 2]);
  assert.deepEqual([c.baixados, c.codigos()], [[], ['audio-ligado', 'audio-placa-ocupada']]);
  ocupada = false;
  await c.vazia();
  assert.deepEqual(c.textos.map((e) => e.id), ['b', 'a']);
});
await test('o áudio que esperava a placa é apagado: o próximo não fica preso', async () => {
  let ocupada = true;
  const apagados = new Set();
  const c = fila({ placa: () => (ocupada ? 'ocupada' : 'sim'), falta: (x) => !apagados.has(x.id) });
  c.pedir(['a', 1]);
  await ate(() => c.codigos().includes('audio-placa-ocupada'), 'ver a placa ocupada');
  apagados.add('a');
  await ate(() => c.fila.numeros().fila === 0, 'largar o apagado');
  ocupada = false;
  c.pedir(['b', 2]);
  await c.vazia();
  assert.deepEqual(c.textos.map((e) => e.id), ['b']);
});
await test('o que espera a rede não prende o que chega depois da placa ocupada', async () => {
  let placa = 'sim';
  const c = fila({ tempos: { falhaMs: 60_000 }, placa: () => placa, baixar: async (id) => { if (id === 'a') throw new Error('rede'); return Buffer.from(id); }, falta: (x) => x.id !== 'b' || placa === 'ocupada' });
  c.pedir(['a', 1]);
  await ate(() => c.baixados.length === 1, 'a falhar');
  placa = 'ocupada';
  c.pedir(['b', 2]);
  await ate(() => c.codigos().includes('audio-placa-ocupada'), 'ver a placa ocupada');
  placa = 'sim'; // e o b foi apagado
  await ate(() => c.fila.numeros().fila === 1, 'largar o b');
  c.pedir(['c', 3]);
  await ate(() => c.textos.length === 1, 'transcrever o c');
  assert.equal(c.textos[0].id, 'c');
  c.fila.esquecer();
});
await test('entre um áudio e outro há uma folga, mesmo se chega outro no meio: a placa ainda conta o uso do anterior', async () => {
  let solta = 0;
  const c = fila({ tempos: { folgaMs: 60, ocupadaMs: 60_000 }, placa: () => (performance.now() < solta ? 'ocupada' : 'sim'), resultado: (id) => { solta = performance.now() + 40; return { ok: true, texto: id, segundos: 1, cortado: false }; } });
  c.pedir(['a', 1]);
  await ate(() => c.textos.length === 1, 'o primeiro');
  c.pedir(['b', 2], ['c', 3]);
  await c.vazia();
  assert.deepEqual(c.textos.map((e) => e.id), ['a', 'c', 'b']);
  assert.ok(!c.codigos().includes('audio-placa-ocupada'));
});
await test('falha de rede repete, com limite; o que sumiu, o grande e o sem fala não repetem; um não segura os outros', async () => {
  const erros = { some: 'AUDIO_SUMIU', grande: 'AUDIO_GRANDE', rede: 'AUDIO_FALHOU' };
  const c = fila({
    baixar: async (id) => { if (erros[id]) throw Object.assign(new Error(FRASE), { code: erros[id] }); return Buffer.from(id); },
    resultado: (id) => (id === 'mudo' ? { ok: false, motivo: 'sem-fala' } : { ok: true, texto: 'oi', segundos: 1, cortado: false }),
  });
  c.pedir(['some', 5], ['grande', 4], ['rede', 3], ['mudo', 2], ['bom', 1]);
  await c.vazia();
  assert.deepEqual(c.textos.map((e) => e.id), ['bom']);
  assert.equal(c.baixados.filter((x) => x === 'rede').length, 5);
  for (const x of ['some', 'grande', 'mudo']) assert.equal(c.baixados.filter((y) => y === x).length, 1, x);
  assert.deepEqual(c.codigos().filter((x) => x !== 'audio-ligado').sort(), ['audio-grande', 'audio-rede', 'audio-sem-fala', 'audio-sumiu', 'audio-transcrito']);
  assert.ok(!JSON.stringify(c.anotado).includes(FRASE));
});
await test('fila cheia: sai o mais antigo', async () => {
  const c = fila({ max: 2, segurar: true });
  c.pedir(['a', 1]);
  await ate(() => c.soltar, 'o primeiro começar');
  c.pedir(['b', 2], ['c', 3]);
  assert.equal(c.fila.numeros().fila, 2);
  assert.ok(c.codigos().includes('audio-fila-cheia'));
  c.soltar();
  await ate(() => c.textos.length === 1, 'o em curso terminar');
  assert.equal(c.textos[0].id, 'a', 'o que está em curso não é o que sai');
  c.fila.esquecer();
});
await test('parar larga o que está em curso e retoma na próxima ligação; esquecer não deixa nada, mas o que chega depois vale', async () => {
  const c = fila({ segurar: true });
  c.pedir(['a', 1]);
  await ate(() => c.soltar, 'começar');
  c.fila.pausar();
  await dormir(20);
  assert.deepEqual([c.textos.length, c.fila.numeros().fila, c.juntos], [0, 1, 0]);
  c.pedir(['x', 9]); // parada: não aceita
  assert.equal(c.fila.numeros().fila, 1);
  c.soltar = null;
  c.ligar();
  await ate(() => c.soltar, 'recomeçar');
  c.fila.esquecer();
  await dormir(20);
  assert.deepEqual([c.textos.length, c.fila.numeros().fila], [0, 0]);
  c.soltar = null;
  c.pedir(['b', 2]);
  await ate(() => c.soltar, 'o novo começar');
  c.soltar();
  await c.vazia();
  assert.deepEqual(c.textos.map((e) => e.id), ['b']);
});
await test('sem o programa na pasta, avisa no registro e não aceita nada', async () => {
  const c = fila({ pronto: false });
  c.pedir(['a', 1]);
  await dormir(20);
  assert.deepEqual([c.codigos(), c.baixados, c.fila.numeros().fila], [['audio-sem-programa'], [], 0]);
});

section('De onde baixar');
const SEG = Math.floor(Date.now() / 1000) - 60;
const CHAVE_DA_MIDIA = crypto.randomBytes(32);
const voz = (extra = {}) => ({ ptt: true, mimetype: 'audio/ogg; codecs=opus', mediaKey: CHAVE_DA_MIDIA, directPath: '/v/t62/voz.enc', url: 'https://mmg.whatsapp.net/v/t62/voz.enc', fileLength: 9000, seconds: 3, ...extra });
const mensagem = (message, key = {}) => {
  const m = { key: { remoteJid: ANA, id: 'V1', fromMe: false, ...key }, message, messageTimestamp: SEG };
  const d = real.proto.WebMessageInfo.decode(real.proto.WebMessageInfo.encode(real.proto.WebMessageInfo.fromObject(m)).finish());
  Object.assign(d.key, m.key);
  return d;
};
const traduzir = (m, comAudio = true) => {
  const t = criarTradutor({ lib: real, meu: () => ({ id: MEU }), comAudio });
  const ev = t.mensagens({ messages: [m], type: 'notify' }).find((e) => e.tipo === 'mensagem');
  return { ev, fonte: ev ? t.fonteDoAudio(ev) : null };
};
await test('a mensagem de voz tem de onde baixar, e a chave dela não vai no evento', () => {
  const { ev, fonte } = traduzir(mensagem({ audioMessage: voz() }));
  assert.deepEqual([ev.midia, ev.texto, Buffer.from(fonte.mediaKey).equals(CHAVE_DA_MIDIA), fonte.directPath], ['audio', '', true, '/v/t62/voz.enc']);
  assert.ok(!Object.values(ev).some((v) => v instanceof Uint8Array));
  assert.ok(!JSON.stringify(ev).includes('voz.enc'));
});
await test('temporária também; com a transcrição desligada, nunca', () => {
  assert.ok(traduzir(mensagem({ ephemeralMessage: { message: { audioMessage: voz() } } })).fonte);
  assert.equal(traduzir(mensagem({ audioMessage: voz() }), false).fonte, null);
});
await test('o áudio que vem no histórico (de antes de conectar) não é baixado', () => {
  const t = criarTradutor({ lib: real, meu: () => ({ id: MEU }), comAudio: true });
  const evs = [...t.historico({ syncType: 3, messages: [mensagem({ audioMessage: voz() })], contacts: [], chats: [] })].flat(3).filter((e) => e?.tipo === 'mensagem');
  assert.equal(evs.length, 1);
  assert.deepEqual([evs[0].midia, t.fonteDoAudio(evs[0])], ['audio', null]);
});
await test('visualização única, música, grande demais, foto e campo torto: não', () => {
  for (const m of [{ viewOnceMessageV2Extension: { message: { audioMessage: voz() } } }, { audioMessage: voz({ viewOnce: true }) }]) assert.equal(traduzir(mensagem(m)).fonte, null);
  assert.equal(traduzir(mensagem({ audioMessage: voz({ ptt: false, mimetype: 'audio/mpeg' }) })).fonte, null);
  assert.equal(traduzir(mensagem({ audioMessage: voz({ fileLength: MAX_BYTES_DO_AUDIO + 1 }) })).fonte, null);
  assert.equal(traduzir(mensagem({ audioMessage: voz({ mediaKey: Buffer.alloc(16) }) })).fonte, null);
  assert.equal(traduzir(mensagem({ audioMessage: voz({ directPath: 'https://exemplo.invalid/x' }) })).fonte, null);
  assert.equal(traduzir(mensagem({ imageMessage: { mimetype: 'image/jpeg', mediaKey: CHAVE_DA_MIDIA, directPath: '/v/f.enc' } })).fonte, null);
});

section('A guarda');
const CHAVE = crypto.randomBytes(32);
const AGORA = Date.now();
const guardada = (id, extra = {}) => ({ tipo: 'mensagem', conversa: ANA, id, minha: false, autor: { id: ANA, nome: 'Ana Exemplo' }, quando: AGORA - 60_000, texto: null, midia: 'audio', ...extra });
const transcrita = (id, texto, extra = {}) => ({ tipo: 'transcrita', conversa: ANA, id, texto, cortado: false, ...extra });
await test('o texto entra na mensagem, uma vez só, cifrado', () => {
  const pasta = novaPasta();
  const g = abrirGuarda({ pasta, chave: CHAVE });
  g.aplicarVarios([guardada('a'), guardada('b', { quando: AGORA - 30_000 })]);
  assert.equal(g.faltaTexto({ conversa: ANA, id: 'a' }), true);
  g.aplicarVarios([transcrita('a', FRASE), transcrita('a', 'outro')]);
  assert.deepEqual(g.mensagens({ conversa: ANA }).map((m) => [m.id, m.texto, m.midia, m.cortado]), [['a', FRASE, 'audio', false], ['b', '', 'audio', false]]);
  assert.equal(g.faltaTexto({ conversa: ANA, id: 'a' }), false);
  g.fechar();
  for (const nome of fs.readdirSync(pasta)) assert.ok(!fs.readFileSync(path.join(pasta, nome)).includes(FRASE), nome);
});
await test('texto maior que o teto é cortado e marcado; apagada, desconhecida, vencida, de texto ou torta não mudam', () => {
  let t = AGORA;
  const g = abrirGuarda({ pasta: novaPasta(), chave: CHAVE, agora: () => t });
  g.aplicarVarios([guardada('longo'), guardada('some'), guardada('escrita', { texto: 'oi', midia: null }), guardada('foto', { midia: 'foto' })]);
  g.aplicar(transcrita('longo', 'a'.repeat(MAX_TEXTO_GUARDADO + 50)));
  g.aplicar({ tipo: 'apagada', conversa: ANA, id: 'some', por: ANA, admin: false });
  for (const ev of [transcrita('some', FRASE), transcrita('nunca', FRASE), transcrita('escrita', FRASE), transcrita('foto', FRASE), transcrita('longo', FRASE), transcrita('foto', 7)]) g.aplicar(ev);
  const vivas = Object.fromEntries(g.mensagens({ conversa: ANA }).map((m) => [m.id, m]));
  assert.deepEqual([Object.keys(vivas).sort(), vivas.escrita.texto, vivas.foto.texto, vivas.longo.texto.length <= MAX_TEXTO_GUARDADO, vivas.longo.cortado], [['escrita', 'foto', 'longo'], 'oi', '', true, true]);
  for (const id of ['some', 'nunca', 'escrita', 'foto', 'longo', '', null]) assert.equal(g.faltaTexto({ conversa: ANA, id }), false, String(id));
  g.aplicar(guardada('velho'));
  assert.equal(g.faltaTexto({ conversa: ANA, id: 'velho' }), true);
  t += 8 * 24 * 60 * 60_000;
  assert.equal(g.faltaTexto({ conversa: ANA, id: 'velho' }), false);
  g.fechar();
});

section('Da mensagem ao texto');
/** A conexão real com a biblioteca de mentira só no socket e no download; tradutor, fila e guarda de verdade. */
async function ponta({ download, comAudio = true, tempos = {} } = {}) {
  const ouvintes = new Map();
  const pedidos = [];
  const anotado = [];
  const socket = {
    ev: { on: (nome, f) => { ouvintes.set(nome, [...(ouvintes.get(nome) ?? []), f]); }, off: () => {}, emit: (nome, d) => { for (const f of ouvintes.get(nome) ?? []) f(d); return true; } },
    ws: new EventEmitter(), connect: async () => {}, destroy: async () => {}, logout: async () => {}, sendMessage: async () => { throw new Error('não envia'); },
  };
  const lib = { ...real, makeWASocket: () => socket, downloadContentFromMessage: async (...a) => { pedidos.push(a); return download(...a); } };
  const sessao = { creds: { me: { id: MEU }, account: {} }, keys: {}, salvar() {}, pareada: () => true, final: () => '0000', esquecerMensagens() {}, fechar() {} };
  const registro = { anotar: (codigo, x) => anotado.push([codigo, x]) };
  const guarda = abrirGuarda({ pasta: novaPasta(), chave: CHAVE });
  const audios = comAudio ? criarFilaDeAudio({
    registro, tempos: { falhaMs: 5, ocupadaMs: 10, folgaMs: 1 },
    transcritor: { pronto: () => true, livre: async () => 'sim', transcrever: async (bytes) => ({ ok: true, texto: `ouvi ${bytes.length} bytes`, segundos: 1, cortado: false }) },
  }) : null;
  const conexao = criarConexao({
    pasta: novaPasta(), registro, carregar: async () => lib, audio: audios, tempos,
    chaveiro: { existe: () => true, abrir: async () => Buffer.alloc(32), criar: async () => Buffer.alloc(32), apagar() {} },
    sessoes: { existeSessao: () => true, abrirSessao: () => sessao, apagarSessao() {} },
  });
  await conexao.iniciar({ aoEvento: (evs) => guarda.aplicarVarios(evs), aoAviso() {}, faltaTexto: (x) => guarda.faltaTexto(x) });
  await ate(() => ouvintes.has('messages.upsert'), 'a conexão ouvir');
  socket.ev.emit('connection.update', { connection: 'open' });
  return {
    pedidos, anotado, guarda, conexao, audios,
    chega: (m) => socket.ev.emit('messages.upsert', { messages: [m], type: 'notify' }),
    textos: () => guarda.mensagens({}).map((m) => m.texto),
    async fim() { await conexao.parar(); guarda.fechar(); },
  };
}
const corrente = (...pedacos) => Readable.from(pedacos);
await test('a mensagem de voz chega, é guardada, baixada e ganha o texto', async () => {
  const p = await ponta({ download: async () => corrente(Buffer.alloc(10), Buffer.alloc(5)) });
  p.chega(mensagem({ audioMessage: voz() }));
  await ate(() => p.textos()[0] === 'ouvi 15 bytes', 'o texto na guarda');
  const [fonte, tipo, opcoes] = p.pedidos[0];
  assert.deepEqual([p.pedidos.length, tipo, Buffer.from(fonte.mediaKey).equals(CHAVE_DA_MIDIA), opcoes.options.signal instanceof AbortSignal], [1, 'audio', true, true]);
  assert.ok(!/voz\.enc|55009|ouvi/.test(JSON.stringify(p.anotado)));
  await p.fim();
});
await test('sem a fila (chave desligada) nada é baixado e a mensagem continua "[áudio]"', async () => {
  const p = await ponta({ comAudio: false, download: async () => corrente(Buffer.alloc(1)) });
  p.chega(mensagem({ audioMessage: voz() }));
  await ate(() => p.textos().length === 1, 'guardar');
  await dormir(30);
  assert.deepEqual([p.pedidos.length, p.textos()], [0, ['']]);
  await p.fim();
});
await test('arquivo que sumiu ou não confere não repete; a queda repete; o erro da biblioteca não chega ao registro', async () => {
  const erroHttp = (statusCode) => Object.assign(new Error(`https://mmg.whatsapp.net/${FRASE}`), { output: { statusCode } });
  for (const [status, vezes, codigo] of [[410, 1, 'audio-sumiu'], [404, 1, 'audio-sumiu'], [400, 1, 'audio-sumiu'], [500, 5, 'audio-rede'], [undefined, 5, 'audio-rede']]) {
    const p = await ponta({ download: async () => { throw erroHttp(status); } });
    p.chega(mensagem({ audioMessage: voz() }));
    await ate(() => p.anotado.some(([c]) => c === codigo), `${codigo} com ${status}`);
    assert.equal(p.pedidos.length, vezes, String(status));
    assert.ok(!JSON.stringify(p.anotado).includes(FRASE));
    await p.fim();
  }
});
await test('o tamanho declarado mente: passa do teto baixando e para; a corrente parada cai no prazo', async () => {
  let lidos = 0;
  const p = await ponta({ download: async () => Readable.from((function* () { for (;;) { lidos += 1; yield Buffer.alloc(1024 * 1024); } }())) });
  p.chega(mensagem({ audioMessage: voz({ fileLength: 100 }) }));
  await ate(() => p.anotado.some(([c]) => c === 'audio-grande'), 'desistir do grande');
  assert.ok(lidos < 40, String(lidos));
  await p.fim();
  const q = await ponta({
    tempos: { audioMs: 20 },
    download: async (f, t, { options: { signal } }) => { const r = new Readable({ read() {} }); signal.addEventListener('abort', () => r.destroy(new Error('prazo'))); return r; },
  });
  q.chega(mensagem({ audioMessage: voz() }));
  await ate(() => q.anotado.some(([c]) => c === 'audio-rede'), 'desistir da parada');
  assert.equal(q.pedidos.length, 5);
  await q.fim();
});
await test('pela biblioteca real: o arquivo cifrado do WhatsApp é aberto com a chave da mensagem; adulterado, é recusado', async () => {
  const claro = crypto.randomBytes(5000);
  const { iv, cipherKey, macKey } = await real.getMediaKeys(CHAVE_DA_MIDIA, 'audio');
  const cifra = crypto.createCipheriv('aes-256-cbc', cipherKey, iv);
  const corpo = Buffer.concat([cifra.update(claro), cifra.final()]);
  const arquivo = Buffer.concat([corpo, crypto.createHmac('sha256', macKey).update(iv).update(corpo).digest().subarray(0, 10)]);
  const torto = Buffer.from(arquivo);
  torto[100] ^= 1;
  const antes = globalThis.fetch;
  try {
    for (const [bytes, codigo, texto] of [[arquivo, 'audio-transcrito', 'ouvi 5000 bytes'], [torto, 'audio-sumiu', '']]) {
      const enderecos = [];
      globalThis.fetch = async (url) => { enderecos.push(String(url)); return new Response(bytes); };
      const p = await ponta({ download: real.downloadContentFromMessage });
      // o endereço vem de quem mandou: o de fora do WhatsApp não é usado
      p.chega(mensagem({ audioMessage: voz({ url: 'https://exemplo.invalid/v/t62/voz.enc' }) }));
      await ate(() => p.anotado.some(([c]) => c === codigo), codigo);
      await ate(() => p.textos()[0] === texto, texto);
      assert.deepEqual(enderecos.map((u) => [new URL(u).protocol, new URL(u).hostname.endsWith('.whatsapp.net')]), [['https:', true]]);
      await p.fim();
    }
  } finally { globalThis.fetch = antes; }
});
await test('apagar tudo e desconectar esquecem os áudios que esperam', async () => {
  for (const acao of ['esquecer', 'desconectar']) {
    const p = await ponta({ download: (f, t, { options: { signal } }) => new Promise((_, recusar) => { signal.addEventListener('abort', () => recusar(new Error('x'))); }) });
    p.chega(mensagem({ audioMessage: voz() }));
    await ate(() => p.pedidos.length === 1, 'começar a baixar');
    await p.conexao[acao]();
    assert.equal(p.audios.numeros().fila, 0, acao);
    await p.fim();
  }
});

section('Ler e resumir');
const H = 60 * 60_000;
const contato = (id, nome) => ({ id, nome, nomePublico: null, numero: id.endsWith('@g.us') ? null : id.split('@')[0], lid: null, grupo: id.endsWith('@g.us'), participantes: 3 });
let serie = 0;
const recebida = (conversa, texto, haMs, extra = {}) => ({ conversa, id: `m${++serie}`, autor: conversa, autorNome: null, minha: false, quando: AGORA - haMs, texto, midia: 'audio', cortado: false, ...extra });
function leitor(mensagens, resumir = null, grupo = 'Vendas') {
  const adaptador = {
    estado: async () => ({ conectado: true }), contatos: async () => [contato(ANA, 'Ana Exemplo'), contato(BRUNO, 'Bruno Teste'), contato(GRUPO, grupo)],
    mensagens: async ({ conversa = null, desde = 0, ate: fim = Infinity }) => ({ mensagens: mensagens.filter((m) => (conversa === null || m.conversa === conversa) && m.quando >= desde && m.quando <= fim).sort((a, b) => a.quando - b.quando), mais: false }),
  };
  const ler = criarLeitor({ adaptador, resumir, agora: () => AGORA, env: {} });
  return (fala) => ler({ pedido: reconhecerPedidoDeWhatsApp(fala, { audio: true }), superficie: 'dm' });
}
await test('um áudio: só o último recebido, palavra por palavra e sem IA', async () => {
  const ler = leitor([recebida(ANA, 'o primeiro', 3 * H), recebida(ANA, 'o segundo', 2 * H), recebida(ANA, 'o meu', H, { minha: true }), recebida(ANA, 'só escrita', H / 2, { midia: null })],
    async () => { throw new Error('não chama a IA'); });
  const um = await ler('transcreve o áudio da Ana no zap');
  assert.match(um.texto, /Ana Exemplo: o segundo$/);
  assert.ok(!/o primeiro|o meu|só escrita/.test(um.texto));
  const varios = await ler('transcreve os áudios da Ana no zap');
  assert.match(varios.texto, /o primeiro\n.*o segundo$/);
});
await test('o que ainda não virou texto aparece assim; sem áudio nenhum, diz; pedido fraco sem áudio segue para a conversa', async () => {
  assert.match((await leitor([recebida(ANA, null, H)])('transcreve o áudio da Ana no zap')).texto, /\(áudio ainda sem texto\)$/);
  const sem = leitor([recebida(ANA, 'oi', H, { midia: null })]);
  assert.match((await sem('transcreve o áudio da Ana no zap')).texto, /Não há áudio de Ana Exemplo/);
  assert.notEqual((await sem('transcreve o áudio da Ana')).tratado, true);
});
await test('todos os áudios do zap: diz de quem e de qual grupo', async () => {
  const r = await leitor([recebida(ANA, 'da Ana', 2 * H), recebida(GRUPO, 'do grupo', H, { autor: BRUNO })])('transcreve os áudios do zap');
  assert.match(r.texto, /Ana Exemplo: da Ana\n/);
  assert.match(r.texto, /Bruno Teste \(grupo Vendas\): do grupo$/);
});
await test('o áudio longo é cortado para caber na DM, e avisa', async () => {
  const r = await leitor(Array.from({ length: 5 }, (_, i) => recebida(ANA, `${i} ${'palavra '.repeat(400)}`, (i + 1) * H)))('transcreve os áudios da Ana no zap');
  assert.ok(r.texto.length <= MAX_NA_DM, String(r.texto.length));
  assert.equal(r.texto.match(/Ana Exemplo: \d palavra/g).length, 5);
  assert.match(r.texto, /Não coube tudo aqui/);
  const nomeComprido = 'Pessoa de Nome Muito Comprido Para Caber Numa Linha Só De Texto';
  const doGrupo = await leitor(Array.from({ length: 5 }, (_, i) => recebida(GRUPO, `${i} ${'palavra '.repeat(400)}`, (i + 1) * H, { autor: '5500900008888@s.whatsapp.net', autorNome: nomeComprido })), null, nomeComprido)('transcreve os áudios do zap');
  assert.ok(doGrupo.texto.length <= MAX_NA_DM, String(doGrupo.texto.length));
  assert.equal(doGrupo.texto.match(/: \d palavra/g).length, 5, 'nome comprido não derruba o mais novo');
});
await test('áudio de uma pessoa dentro do grupo: só os dela; sem nenhum, diz de quem', async () => {
  const doBruno = Array.from({ length: 5 }, (_, i) => recebida(GRUPO, `do Bruno ${i}`, i * 60_000, { autor: BRUNO }));
  const ler = leitor([recebida(GRUPO, 'o antigo da Ana', 3 * H, { autor: ANA }), recebida(GRUPO, 'o da Ana', H, { autor: ANA }), ...doBruno]);
  const um = (await ler('transcreve o áudio da Ana no grupo Vendas')).texto;
  assert.match(um, /Ana Exemplo: o da Ana$/);
  assert.ok(!/Bruno|antigo/.test(um));
  assert.match((await ler('transcreve os áudios que a Ana mandou no grupo Vendas no zap')).texto, /o antigo da Ana\n.*o da Ana$/);
  assert.match((await ler('transcreve os áudios do grupo Vendas')).texto, /Bruno Teste: do Bruno 0$/);
  assert.match((await ler('o que a Carla disse no áudio do grupo Vendas?')).texto, /Não há áudio de "Carla" no grupo Vendas/);
});
await test('no resumo a fala transcrita vai marcada, com espaço maior que o da mensagem escrita', async () => {
  let vistas = null;
  const muitas = [recebida(ANA, 'fala '.repeat(300), H), ...Array.from({ length: 8 }, (_, i) => recebida(ANA, `linha ${i}`, H + i, { midia: null })), recebida(ANA, null, H * 2)];
  await leitor(muitas, async (c) => { vistas = c; return { ok: true, itens: [{ n: 1, resumo: 'ok', pedeResposta: false }], cortadas: [] }; })('resume as mensagens da Ana no zap');
  const falas = vistas[0].mensagens.filter((m) => m.texto.startsWith('[áudio]'));
  assert.deepEqual(falas.map((m) => Boolean(m.audio)), [false, true]);
  const linhas = repartir([{ nome: 'Ana', mensagens: [{ quem: 'Ana', quando: 'hoje', texto: 'x'.repeat(3000), audio: true }, { quem: 'Ana', quando: 'hoje', texto: 'y'.repeat(3000) }] }])[0].linhas;
  assert.deepEqual(linhas.map((l) => l.replace(/^.*: /, '').length), [MAX_POR_AUDIO, MAX_POR_MENSAGEM]);
  assert.match(sistema(1, true), /transcrição/);
  assert.ok(!/áudio/.test(sistema(1)), 'sem fala transcrita, o pedido à IA é o de sempre');
});

section('O pedido, a chave e a senha ditada');
await test('as frases de áudio, com a pessoa, o grupo e o período', () => {
  // [fala, alvo, grupo, audio, periodo, forte, de]
  const casos = [
    ['transcreve o áudio da Ana', 'Ana', false, 'um', null, false], ['transcreve os áudios da Ana no zap', 'Ana', false, 'varios', null, true],
    ['Yui, o que a Ana falou no áudio?', 'Ana', false, 'um', null, false], ['o que diz o último áudio do Bruno?', 'Bruno', false, 'um', null, false],
    ['me lê a mensagem de voz da minha mãe', 'mãe', false, 'um', null, false], ['transcreve o áudio que a Ana mandou', 'Ana', false, 'um', null, false],
    ['ouve os áudios do grupo Vendas de hoje', 'Vendas', true, 'varios', 'hoje', false], ['transcreve os áudios do zap', null, false, 'varios', null, true],
    ['resume os áudios da Ana no whatsapp', 'Ana', false, 'resumo', null, true], ['transcreve o áudio do zap da Ana', 'Ana', false, 'um', null, true],
    ['transcreve os áudios que chegaram hoje no zap', null, false, 'varios', 'hoje', true], ['transcreve o áudio que a Ana mandou no grupo Futebol', 'Futebol', true, 'um', null, false, 'Ana'],
    ['ouve o áudio da Ana no grupo da Família no zap', 'Família', true, 'um', null, true, 'Ana'], ['o que a Ana disse nos áudios do grupo da Família hoje?', 'Família', true, 'varios', 'hoje', false, 'Ana'],
    ['transcreve o áudio que ele mandou no grupo Futebol', 'Futebol', true, 'um', null, false], ['transcreve os áudios que mandaram no grupo Futebol', 'Futebol', true, 'varios', null, false],
    ['o que tem no áudio do grupo da família no zap', 'família', true, 'um', null, true], ['o que falaram nos áudios do grupo Família no zap?', 'Família', true, 'varios', null, true],
    ['transcreve o áudio da Ana que chegou no zap', 'Ana', false, 'um', null, true], ['o que diz o áudio que a Ana me mandou ontem?', 'Ana', false, 'um', 'ontem', false],
    ['ouve os meus áudios do zap', null, false, 'varios', null, true], ['transcreve todos os áudios do zap', null, false, 'varios', null, true],
    ['transcreve os áudios de hoje do zap', null, false, 'varios', 'hoje', true], ['transcreve aí o áudio da Ana no zap', 'Ana', false, 'um', null, true],
    ['transcreve o áudio de hoje da Ana no zap', 'Ana', false, 'um', 'hoje', true], ['o que falaram nos áudios do zap hoje?', null, false, 'varios', 'hoje', true],
    ['passa o áudio da Ana pra texto', 'Ana', false, 'um', null, false], ['passa pra texto os áudios do zap', null, false, 'varios', null, true],
    ['me lê o áudio da Ana em texto', 'Ana', false, 'um', null, false], ['o que diz o áudio da Ana no grupo Futebol?', 'Futebol', true, 'um', null, false, 'Ana'],
  ];
  for (const [fala, alvo, grupo, audioDoPedido, periodo, forte, de] of casos) {
    assert.deepEqual(reconhecerPedidoDeWhatsApp(fala, { audio: true }), { tipo: 'ler', forte, alvo, grupo, periodo, audio: audioDoPedido, ...(de ? { de } : {}) }, fala);
    assert.equal(reconhecerPedidoDeWhatsApp(fala, { audio: false }), null, `desligada: ${fala}`);
  }
  for (const fala of ['transcreve o áudio', 'transcreve esse áudio', 'ouve essa música', 'manda um áudio pra Ana', 'escuta o áudio que eu mandei', 'transcreve o áudio de ontem', 'transcreve o áudio que chegou', 'transcreve o áudio que mandei no zap', 'transcreve o áudio que te mandei no zap',
    'transcreve o áudio do vídeo que a Ana mandou no zap', 'transcreve o áudio que eu mandei no grupo Futebol', 'passa o áudio da Ana', 'passa o áudio da Ana pro Bruno']) assert.equal(reconhecerPedidoDeWhatsApp(fala, { audio: true })?.audio, undefined, fala);
});
await test('só "local", com o WhatsApp ligado, liga os áudios; sem dizer nada, vale a chave', () => {
  for (const [w, a, quer] of [['leitura', 'local', true], ['ativo', ' Local ', true], ['off', 'local', false], ['', 'local', false], ['leitura', 'off', false], ['leitura', 'ativo', false], ['leitura', undefined, false]]) {
    assert.equal(ouveAudio({ YUI_WHATSAPP: w, YUI_WHATSAPP_AUDIO: a }), quer, `${w} ${a}`);
  }
  const antes = [process.env.YUI_WHATSAPP, process.env.YUI_WHATSAPP_AUDIO];
  Object.assign(process.env, { YUI_WHATSAPP: 'leitura', YUI_WHATSAPP_AUDIO: 'local' });
  assert.equal(reconhecerPedidoDeWhatsApp('transcreve o áudio da Ana')?.audio, 'um');
  delete process.env.YUI_WHATSAPP_AUDIO;
  assert.equal(reconhecerPedidoDeWhatsApp('transcreve o áudio da Ana'), null);
  for (const [i, k] of ['YUI_WHATSAPP', 'YUI_WHATSAPP_AUDIO'].entries()) if (antes[i] === undefined) delete process.env[k]; else process.env[k] = antes[i];
});
await test('o programa só carrega a fila e o transcritor com a chave', () => {
  const codigo = fs.readFileSync(path.join(RAIZ, 'src/core/whatsapp/zap/index.js'), 'utf8').replaceAll('\r\n', '\n');
  assert.match(codigo, /YUI_WHATSAPP_AUDIO[^\n]*!== 'local'\) return null;\n[^\n]*import\('\.\/audio\.js'\)/);
  assert.ok(!/^import [^\n]*(audio|transcritor)\.js/m.test(codigo));
});
await test('a senha ditada some antes da IA; número comum fica', () => {
  const sai = (t) => semSegredoNaConversa([t])[0];
  assert.equal(sai('[áudio] A senha do portão é 1, 2, 3, 4. E o código que chegou foi 847291.'), '[áudio] A senha do portão é [oculto]. E o código que chegou foi [oculto].');
  assert.equal(sai('[áudio] anota aí a senha: um dois três quatro'), '[áudio] anota aí a senha: [oculto]');
  assert.equal(sai('[áudio] a senha é um, dois, três, quatro, cinco e seis'), '[áudio] a senha é [oculto]');
  assert.equal(sai('[áudio] meu CPF é um dois três quatro cinco seis sete oito nove zero um'), '[áudio] meu CPF é [oculto]');
  for (const t of ['[áudio] comprei 1, 2, 3, 4 e 5 itens', '[áudio] a senha tem quatro, cinco ou seis números', 'reunião às 10, 11 e 12 horas; depois mando a senha', 'esqueci a senha, te ligo dia 10, 11 e 12', 'cartão amarelo pro 9, 10 e 11', 'me passa a senha depois, treino 4, 5, 6 na quadra']) assert.equal(sai(t), t);
});
await test('nada foi à rede', () => { assert.equal(naRede, 0); });

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} testes ok, ${failures.length} falhas`);
process.exit(failures.length ? 1 : 0);
