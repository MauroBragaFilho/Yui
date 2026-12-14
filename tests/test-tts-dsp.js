// Acabamento da voz (YUI_VOZ_DSP): src/services/tts/dsp.js, o caminho da call (initTts -> speakVoiceReply -> pcmFor), a fala do Yui Desktop (falarTexto) e o script de amostras.
// 100% offline: o FFmpeg é um dublê injetado por `spawn`. A exceção é o teste opcional com o FFmpeg de verdade (só se FFMPEG_PATH existir ou o `ffmpeg` do PATH rodar;
// senão imprime "pulado" e passa), com uma senoide gerada em memória.
// Execução: node tests/test-tts-dsp.js
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dsp = await import(new URL('../src/services/tts/dsp.js', import.meta.url));
const { VALORES_DSP, PERFIS_DSP, PRAZO_DSP_MS, perfilDsp, aplicarDsp, criarAvisoDoDsp, criarAvisoDeValorInvalido } = dsp;
const tts = await import(new URL('../src/services/tts/index.js', import.meta.url));
const { initTts, speakVoiceReply, shutdownTts } = tts;
const { createFakeProvider } = await import(new URL('../src/services/tts/providers/fake.js', import.meta.url));
const { FIXED_PHRASES } = await import(new URL('../src/services/tts/segment.js', import.meta.url));
const { encodeWav, parseWav } = await import(new URL('../src/services/tts/audio.js', import.meta.url));
const { falarTexto, falaDeps, esquecerProvedorDaFala } = await import(new URL('../src/core/audio/falarTexto.js', import.meta.url));
const amostra = await import(new URL('../scripts/amostra-voz-dsp.mjs', import.meta.url));

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`  FALHA  ${name}\n      ${String(err?.stack || err).split('\n').slice(0, 6).join('\n      ')}`);
  }
}

const escaped = [];
process.on('uncaughtException', (e) => escaped.push(`uncaughtException: ${e?.code || e?.name}`));
process.on('unhandledRejection', (e) => escaped.push(`unhandledRejection: ${e?.code || e?.name || e}`));

// ── Dublês ────────────────────────────────────────────────────────────

/** Áudio de entrada: `n` amostras s16le (rampa simples). */
function audioDe(n = 2400, { sampleRate = 24000, channels = 1 } = {}) {
  const pcm = Buffer.alloc(n * channels * 2);
  for (let i = 0; i < n * channels; i += 1) pcm.writeInt16LE(((i * 37) % 20000) - 10000, i * 2);
  return { pcm, sampleRate, channels };
}

/** Processo falso. `modo` decide o que ele faz depois de receber a entrada. `saida` (Buffer) é a resposta do modo 'ok'. */
function spawnFalso(modo = 'ok', { saida = null, codigo = 0 } = {}) {
  const estado = { chamadas: [], filhos: [] };
  const spawn = (cmd, args, opts) => {
    if (modo === 'lanca-enoent') throw Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' });
    if (modo === 'lanca') throw new Error('falhou ao criar');
    const filho = new EventEmitter();
    filho.stdout = new EventEmitter();
    filho.stderr = new EventEmitter();
    filho.killed = false;
    filho.kill = () => { filho.killed = true; return true; };
    filho.entrada = null;
    filho.stdin = Object.assign(new EventEmitter(), {
      end(buf) {
        filho.entrada = buf;
        setImmediate(() => {
          if (filho.killed) return;
          if (modo === 'nunca') return;
          if (modo === 'erro') { filho.emit('error', Object.assign(new Error('x'), { code: 'EACCES' })); return; }
          if (modo === 'erro-enoent') { filho.emit('error', Object.assign(new Error('x'), { code: 'ENOENT' })); return; }
          if (modo === 'epipe') filho.stdin.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }));
          filho.stderr.emit('data', Buffer.from('SEGREDO-DO-STDERR'));
          let out = saida;
          if (modo === 'vazio') out = Buffer.alloc(0);
          else if (modo === 'metade') out = buf.subarray(0, buf.length / 2);
          else if (modo === 'enorme') out = Buffer.alloc(buf.length * 5 + 2);
          else if (modo === 'desalinhado') out = Buffer.concat([buf, Buffer.alloc(1)]);
          else if (!out) { out = Buffer.from(buf); for (let i = 0; i + 1 < out.length; i += 2) out.writeInt16LE(Math.trunc(out.readInt16LE(i) / 2), i); }
          if (out.length) filho.stdout.emit('data', out);
          filho.emit('close', modo === 'sai-1' ? 1 : codigo);
        });
      },
    });
    estado.chamadas.push({ cmd, args, opts });
    estado.filhos.push(filho);
    return filho;
  };
  return Object.assign(spawn, estado);
}

const FF = 'ffmpeg-falso';

// ── perfilDsp e as constantes ─────────────────────────────────────────

await test('perfilDsp: os 3 valores, normalização, ausente e vazio', () => {
  assert.equal(perfilDsp({ YUI_VOZ_DSP: 'desligado' }), 'desligado');
  assert.equal(perfilDsp({ YUI_VOZ_DSP: 'claro' }), 'claro');
  assert.equal(perfilDsp({ YUI_VOZ_DSP: 'suave' }), 'suave');
  assert.equal(perfilDsp({ YUI_VOZ_DSP: ' CLARO ' }), 'claro');
  assert.equal(perfilDsp({ YUI_VOZ_DSP: 'Suave' }), 'suave');
  assert.equal(perfilDsp({}), 'desligado');
  assert.equal(perfilDsp({ YUI_VOZ_DSP: '' }), 'desligado');
  assert.equal(perfilDsp({ YUI_VOZ_DSP: '   ' }), 'desligado');
  assert.equal(perfilDsp(undefined), 'desligado');
  assert.equal(perfilDsp(null), 'desligado');
});

await test('perfilDsp: valor desconhecido ou com cara de filtro vira desligado', () => {
  for (const v of ['alto', 'claro;rm', '-af x', 'claro,volume=10', 'constructor', '__proto__', 'toString']) assert.equal(perfilDsp({ YUI_VOZ_DSP: v }), 'desligado', v);
  assert.equal(perfilDsp({ YUI_VOZ_DSP: 5 }), 'desligado');
});

await test('PERFIS_DSP e VALORES_DSP: textos exatos do dono e objetos congelados', () => {
  assert.equal(PERFIS_DSP.claro, 'highpass=f=85,equalizer=f=2800:t=q:w=1.2:g=2.0,acompressor=threshold=-18dB:ratio=2.5:attack=10:release=120:makeup=5dB,alimiter=limit=-1.5dB:level=disabled');
  assert.equal(PERFIS_DSP.suave, 'highpass=f=85,lowpass=f=9500,acompressor=threshold=-20dB:ratio=2.0:attack=12:release=150:makeup=5dB,alimiter=limit=-1.5dB:level=disabled');
  assert.deepEqual(Object.keys(PERFIS_DSP), ['claro', 'suave']);
  assert.deepEqual([...VALORES_DSP], ['desligado', 'claro', 'suave']);
  assert.ok(Object.isFrozen(VALORES_DSP) && Object.isFrozen(PERFIS_DSP));
  assert.equal(PRAZO_DSP_MS, 3000);
});

// ── aplicarDsp ────────────────────────────────────────────────────────

await test('desligado e perfil desconhecido: o mesmo objeto, sem spawn', async () => {
  const sp = spawnFalso();
  const a = audioDe();
  for (const perfil of ['desligado', 'alto', undefined, '', 'constructor', '__proto__']) {
    const r = await aplicarDsp(a, { perfil, ffmpegPath: FF, spawn: sp });
    assert.equal(r.audio, a);
    assert.equal(r.aplicado, false);
    assert.equal(r.motivo, null);
  }
  assert.equal(sp.chamadas.length, 0);
});

await test('com spawn falso: argumentos exatos, shell false, filtro do perfil, saída devolvida', async () => {
  for (const perfil of ['claro', 'suave']) {
    const sp = spawnFalso();
    const a = audioDe(2400, { sampleRate: 24000, channels: 1 });
    const r = await aplicarDsp(a, { perfil, ffmpegPath: FF, spawn: sp });
    assert.equal(r.aplicado, true);
    assert.equal(r.motivo, null);
    assert.notEqual(r.audio, a);
    assert.equal(r.audio.sampleRate, 24000);
    assert.equal(r.audio.channels, 1);
    assert.equal(r.audio.pcm.length, a.pcm.length);
    assert.equal(sp.chamadas.length, 1);
    const c = sp.chamadas[0];
    assert.equal(c.cmd, FF);
    assert.deepEqual(c.args, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-f', 's16le', '-ar', '24000', '-ac', '1', '-i', 'pipe:0',
      '-af', PERFIS_DSP[perfil], '-f', 's16le', '-ar', '24000', '-ac', '1', 'pipe:1']);
    assert.equal(c.opts.shell, false);
    assert.equal(c.opts.windowsHide, true);
    assert.deepEqual(c.opts.stdio, ['pipe', 'pipe', 'pipe']);
    assert.ok(sp.filhos[0].entrada.equals(a.pcm), 'o PCM inteiro foi à entrada do processo');
  }
});

await test('estéreo e outra taxa vão nos argumentos (-ar e -ac)', async () => {
  const sp = spawnFalso();
  const r = await aplicarDsp(audioDe(1000, { sampleRate: 48000, channels: 2 }), { perfil: 'suave', ffmpegPath: FF, spawn: sp });
  assert.equal(r.aplicado, true);
  const a = sp.chamadas[0].args;
  assert.deepEqual([a[a.indexOf('-ar') + 1], a[a.indexOf('-ac') + 1]], ['48000', '2']);
});

await test('o EPIPE da entrada é ignorado: o código de saída decide', async () => {
  const r = await aplicarDsp(audioDe(), { perfil: 'claro', ffmpegPath: FF, spawn: spawnFalso('epipe') });
  assert.equal(r.aplicado, true);
});

await test('fallback sem ffmpegPath: sem-ffmpeg e sem spawn', async () => {
  const sp = spawnFalso();
  const a = audioDe();
  for (const ffmpegPath of [undefined, null, '']) {
    const r = await aplicarDsp(a, { perfil: 'claro', ffmpegPath, spawn: sp });
    assert.deepEqual([r.audio === a, r.aplicado, r.motivo], [true, false, 'sem-ffmpeg']);
  }
  assert.equal(sp.chamadas.length, 0);
});

await test('fallback: spawn lança ENOENT = sem-ffmpeg; outro erro = falhou; evento error idem', async () => {
  const a = audioDe();
  const caso = async (modo) => { const r = await aplicarDsp(a, { perfil: 'claro', ffmpegPath: FF, spawn: spawnFalso(modo) }); assert.equal(r.audio, a); assert.equal(r.aplicado, false); return r.motivo; };
  assert.equal(await caso('lanca-enoent'), 'sem-ffmpeg');
  assert.equal(await caso('lanca'), 'falhou');
  assert.equal(await caso('erro'), 'falhou');
  assert.equal(await caso('erro-enoent'), 'sem-ffmpeg');
});

await test('fallback: saída com código 1 = falhou', async () => {
  const a = audioDe();
  const r = await aplicarDsp(a, { perfil: 'suave', ffmpegPath: FF, spawn: spawnFalso('sai-1') });
  assert.deepEqual([r.audio === a, r.aplicado, r.motivo], [true, false, 'falhou']);
});

await test('fallback: processo que nunca termina = tempo, e o filho é morto', async () => {
  const a = audioDe();
  const sp = spawnFalso('nunca');
  const r = await aplicarDsp(a, { perfil: 'claro', ffmpegPath: FF, spawn: sp, timeoutMs: 30 });
  assert.deepEqual([r.audio === a, r.aplicado, r.motivo], [true, false, 'tempo']);
  assert.equal(sp.filhos[0].killed, true);
});

await test('fallback: saída vazia, metade do tamanho, grande demais ou desalinhada = saida', async () => {
  const a = audioDe();
  for (const modo of ['vazio', 'metade', 'enorme', 'desalinhado']) {
    const sp = spawnFalso(modo);
    const r = await aplicarDsp(a, { perfil: 'claro', ffmpegPath: FF, spawn: sp });
    assert.deepEqual([modo, r.audio === a, r.aplicado, r.motivo], [modo, true, false, 'saida']);
    if (modo === 'enorme') assert.equal(sp.filhos[0].killed, true, 'passou do teto de 4x: o filho é morto');
  }
});

await test('a saída dentro de 5% do tamanho é aceita; fora, não', async () => {
  const a = audioDe(2000);
  const perto = await aplicarDsp(a, { perfil: 'claro', ffmpegPath: FF, spawn: spawnFalso('ok', { saida: Buffer.alloc(a.pcm.length - 100) }) });
  assert.equal(perto.aplicado, true);
  const longe = await aplicarDsp(a, { perfil: 'claro', ffmpegPath: FF, spawn: spawnFalso('ok', { saida: Buffer.alloc(a.pcm.length - 400) }) });
  assert.deepEqual([longe.aplicado, longe.motivo], [false, 'saida']);
});

await test('fallback: entrada inválida = entrada, sem spawn', async () => {
  const sp = spawnFalso();
  const ruins = [
    null, undefined, {}, { pcm: Buffer.alloc(0), sampleRate: 24000, channels: 1 }, { pcm: 'texto', sampleRate: 24000, channels: 1 },
    { pcm: Buffer.alloc(3), sampleRate: 24000, channels: 1 }, { pcm: Buffer.alloc(6), sampleRate: 24000, channels: 2 },
    { pcm: Buffer.alloc(8), sampleRate: 7999, channels: 1 }, { pcm: Buffer.alloc(8), sampleRate: 192001, channels: 1 },
    { pcm: Buffer.alloc(8), sampleRate: 24000.5, channels: 1 }, { pcm: Buffer.alloc(8), sampleRate: 24000, channels: 3 },
    { pcm: Buffer.alloc(8), sampleRate: '24000', channels: 1 },
  ];
  for (const a of ruins) {
    const r = await aplicarDsp(a, { perfil: 'claro', ffmpegPath: FF, spawn: sp });
    assert.deepEqual([r.audio === a, r.aplicado, r.motivo], [true, false, 'entrada']);
  }
  assert.equal(sp.chamadas.length, 0);
});

await test('cancelamento antes de começar: rejeita com AbortError e não cria processo', async () => {
  const sp = spawnFalso();
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(aplicarDsp(audioDe(), { perfil: 'claro', ffmpegPath: FF, spawn: sp, signal: ac.signal }), (e) => e.name === 'AbortError');
  assert.equal(sp.chamadas.length, 0);
});

await test('cancelamento durante a execução: rejeita com AbortError e mata o filho', async () => {
  const sp = spawnFalso('nunca');
  const ac = new AbortController();
  const p = aplicarDsp(audioDe(), { perfil: 'suave', ffmpegPath: FF, spawn: sp, signal: ac.signal, timeoutMs: 5000 });
  await new Promise((r) => setImmediate(r));
  ac.abort();
  await assert.rejects(p, (e) => e.name === 'AbortError' && e.code === 'ABORTED');
  assert.equal(sp.filhos[0].killed, true);
});

await test('a saída de erro do FFmpeg nunca aparece no resultado', async () => {
  const r = await aplicarDsp(audioDe(), { perfil: 'claro', ffmpegPath: FF, spawn: spawnFalso('sai-1') });
  assert.ok(!JSON.stringify(r.motivo).includes('SEGREDO'));
});

// ── O aviso com limite ────────────────────────────────────────────────

await test('aviso: um por motivo por intervalo (relógio falso), só palavras fixas', () => {
  const logs = [];
  let agora = 1_000_000;
  const avisar = criarAvisoDoDsp({ logger: { warn: (m) => logs.push(m) }, now: () => agora, intervaloMs: 60_000 });
  assert.equal(avisar('claro', 'tempo'), true);
  assert.equal(avisar('claro', 'tempo'), false);
  assert.equal(avisar('suave', 'tempo'), false);
  assert.equal(avisar('claro', 'sem-ffmpeg'), true);
  agora += 59_000;
  assert.equal(avisar('claro', 'tempo'), false);
  agora += 2_000;
  assert.equal(avisar('claro', 'tempo'), true);
  assert.equal(logs.length, 3);
  assert.equal(logs[0], '[TTS] Acabamento da voz (claro) não aplicado (tempo): segue o áudio original.');
  // um motivo com cara de texto ou de saída do processo é reduzido a palavras seguras
  assert.equal(avisar('claro', 'Olá, Fulano! C:\\segredo\\arquivo.wav'), true);
  assert.equal(logs[logs.length - 1], '[TTS] Acabamento da voz (claro) não aplicado (falhou): segue o áudio original.');
  assert.ok(!logs.join('\n').includes('--'));
});

await test('aviso de valor inválido: uma vez por valor, no máximo 20 caracteres limpos', () => {
  const logs = [];
  const avisar = criarAvisoDeValorInvalido({ logger: { warn: (m) => logs.push(m) } });
  assert.equal(avisar({ YUI_VOZ_DSP: 'claro' }), false);
  assert.equal(avisar({}), false);
  assert.equal(avisar({ YUI_VOZ_DSP: 'alto' }), true);
  assert.equal(avisar({ YUI_VOZ_DSP: 'ALTO' }), false);
  assert.equal(avisar({ YUI_VOZ_DSP: 'x;rm -rf /*' + 'a'.repeat(50) }), true);
  assert.equal(logs.length, 2);
  assert.ok(!/[;*\/ ]{2,}/.test(logs[1].split('"')[1]));
  assert.ok(logs[1].split('"')[1].length <= 20);
});

// ── O caminho da call: initTts -> speakVoiceReply -> pcmFor ───────────

const deps = {
  isEnabled: () => true, isBanned: () => false, isBot: () => false, isRadioActive: () => false, isAiCallActive: () => true, isUserInSameVoice: () => true,
  canSpeakInChannel: () => true, containsForbidden: () => false, matchesTrigger: () => false, resolveName: () => 'Fulano', isOpusAvailable: () => true,
};
function filaFalsa() {
  const jobs = [];
  return {
    jobs,
    enqueue: (guildId, job) => { jobs.push({ guildId, job }); return { ok: true }; },
    getStatus: () => ({ count: 0, guilds: [] }), disposeAll() {}, dispose() { return true; }, interrupt() { return false; }, isSpeaking() { return false; },
    overlapsSpeech() { return false; }, noteHumanSpeaking() {}, warmup() {},
  };
}
let seq = 0;
const pedido = (texto) => ({ guildId: 'g1', userId: `u${seq += 1}`, text: texto, transcript: 'oi yui', sensitive: false, requestedAt: Date.now(), fromVoice: true });

/** Sobe a voz com o provedor falso (24 kHz) e um aplicador de DSP falso que registra o que recebeu. */
async function subir({ env = {}, dspAplicar, ffmpegPath = FF, spawn } = {}) {
  await shutdownTts();
  const fila = filaFalsa();
  const logs = [];
  const logger = { info: (m) => logs.push(['info', String(m)]), warn: (m) => logs.push(['warn', String(m)]), error: (m) => logs.push(['error', String(m)]), debug() {} };
  const provedor = createFakeProvider({ name: 'fake', sampleRate: 24000 });
  const envCompleto = { YUI_TTS_ENABLED: 'true', YUI_TTS_USER_GAP_SECONDS: '0', YUI_TTS_USER_PER_MIN: '600', YUI_TTS_GUILD_PER_MIN: '600', YUI_TTS_GLOBAL_PER_MIN: '600', ...env };
  const r = await initTts({ deps, overrides: { env: envCompleto, providers: [provedor], manager: fila, logger, dspAplicar, ffmpegPath, spawn } });
  assert.equal(r.enabled, true, JSON.stringify(r));
  return { fila, logs, provedor, env: envCompleto };
}
const sintetizar = async (m, texto = 'Oi, tudo bem? Hoje faz sol.') => {
  const n = m.fila.jobs.length;
  const r = speakVoiceReply(pedido(texto));
  assert.equal(r.ok, true, r.reason);
  const { job } = m.fila.jobs[n];
  return job.synth(0, new AbortController().signal);
};

await test('call: com YUI_VOZ_DSP=claro o DSP roda na taxa nativa, antes do PCM do Discord, com o FFmpeg e o perfil certos', async () => {
  const vistos = [];
  const dspAplicar = async (audio, o) => { vistos.push({ audio, o }); return { audio: { ...audio, pcm: Buffer.from(audio.pcm) }, aplicado: true, motivo: null }; };
  const m = await subir({ env: { YUI_VOZ_DSP: 'claro' }, dspAplicar });
  const pcm = await sintetizar(m);
  assert.ok(Buffer.isBuffer(pcm) && pcm.length > 0 && pcm.length % 3840 === 0, 'PCM do Discord (48 kHz estéreo, quadros de 20 ms)');
  assert.equal(vistos.length, 1);
  assert.equal(vistos[0].audio.sampleRate, 24000, 'o DSP vê a taxa nativa do provedor, não a do Discord');
  assert.equal(vistos[0].audio.channels, 1);
  assert.equal(vistos[0].o.perfil, 'claro');
  assert.equal(vistos[0].o.ffmpegPath, FF);
  await shutdownTts();
});

await test('call: o perfil é lido do ambiente a cada fala (vale sem reiniciar); desligado nunca chama o DSP', async () => {
  const perfis = [];
  const dspAplicar = async (audio, o) => { perfis.push(o.perfil); return { audio, aplicado: false, motivo: null }; };
  const m = await subir({ env: {}, dspAplicar });
  await sintetizar(m);
  assert.deepEqual(perfis, []);
  m.env.YUI_VOZ_DSP = 'suave';
  await sintetizar(m);
  m.env.YUI_VOZ_DSP = 'invalido';
  await sintetizar(m);
  m.env.YUI_VOZ_DSP = 'claro';
  await sintetizar(m);
  assert.deepEqual(perfis, ['suave', 'claro']);
  assert.equal(m.logs.filter(([, l]) => /YUI_VOZ_DSP com valor desconhecido/.test(l)).length, 1);
  await shutdownTts();
});

await test('call: DSP que falha (motivo, exceção) ainda fala o áudio original e avisa uma vez', async () => {
  for (const dspAplicar of [
    async (audio) => ({ audio, aplicado: false, motivo: 'tempo' }),
    async () => { throw new Error('quebrou com texto SEGREDO-DO-TEXTO'); },
  ]) {
    const m = await subir({ env: { YUI_VOZ_DSP: 'suave' }, dspAplicar });
    const pcm = await sintetizar(m);
    await sintetizar(m, 'Outra frase qualquer para falar agora.');
    const avisos = m.logs.filter(([n, l]) => n === 'warn' && /Acabamento da voz/.test(l));
    const ref = await subir({ env: {} }); // a voz é uma só por processo: o cru vem depois, da instância nova
    const cru = await sintetizar(ref);
    assert.ok(pcm.equals(cru), 'sem acabamento aplicado, o PCM é o mesmo do desligado');
    assert.equal(avisos.length, 1, 'um aviso por motivo no intervalo');
    assert.ok(!avisos[0][1].includes('SEGREDO'));
    await shutdownTts();
  }
});

await test('call: o DSP aplicado muda o áudio que toca; o FFmpeg de FFMPEG_PATH do ambiente é usado quando não há um injetado', async () => {
  const sp = spawnFalso('ok');
  const m = await subir({ env: { YUI_VOZ_DSP: 'claro', FFMPEG_PATH: 'C:\\falso\\ffmpeg.exe' }, ffmpegPath: null, spawn: sp });
  const pcm = await sintetizar(m);
  const ref = await subir({ env: {} });
  const cru = await sintetizar(ref);
  assert.equal(sp.chamadas.length, 1);
  assert.equal(sp.chamadas[0].cmd, 'C:\\falso\\ffmpeg.exe');
  assert.ok(!pcm.equals(cru), 'o spawn falso reduz o volume pela metade: o PCM do Discord é outro');
  await shutdownTts();
});

await test('call: a chave do cache das frases fixas inclui o perfil (trocar o acabamento nunca repete o áudio antigo)', async () => {
  const dspAplicar = async (audio) => ({ audio: { ...audio, pcm: Buffer.from(audio.pcm) }, aplicado: true, motivo: null });
  const m = await subir({ env: {}, dspAplicar });
  const fixa = '```js\nconsole.log(1)\n```';
  const antes = () => m.provedor.stats.synth;
  const [a1, a2] = [await sintetizar(m, fixa), await sintetizar(m, fixa)];
  assert.equal(antes(), 1, 'a 2ª fala fixa veio do cache');
  assert.ok(a1.equals(a2));
  m.env.YUI_VOZ_DSP = 'claro';
  await sintetizar(m, fixa);
  assert.equal(antes(), 2, 'com outro perfil o cache não vale');
  await sintetizar(m, fixa);
  assert.equal(antes(), 2, 'o perfil novo tem a sua entrada');
  m.env.YUI_VOZ_DSP = 'desligado';
  await sintetizar(m, fixa);
  assert.equal(antes(), 2, 'voltar ao perfil antigo reaproveita a entrada dele');
  m.env.YUI_VOZ_DSP = 'suave';
  await sintetizar(m, fixa);
  assert.equal(antes(), 3);
  assert.ok(FIXED_PHRASES.details);
  await shutdownTts();
});

await test('call: cancelar durante o DSP propaga o cancelamento (nada toca)', async () => {
  const dspAplicar = async (audio, { signal }) => {
    await new Promise((r) => setImmediate(r));
    if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError', code: 'ABORTED' });
    return { audio, aplicado: false, motivo: null };
  };
  const m = await subir({ env: { YUI_VOZ_DSP: 'claro' }, dspAplicar });
  const n = m.fila.jobs.length;
  assert.equal(speakVoiceReply(pedido('Oi, tudo bem? Hoje faz sol.')).ok, true);
  const ac = new AbortController();
  const p = m.fila.jobs[n].job.synth(0, ac.signal);
  ac.abort();
  await assert.rejects(p);
  await shutdownTts();
});

// ── A fala do Yui Desktop ─────────────────────────────────────────────

const carregarOriginal = falaDeps.carregar;
async function comFalaFalsa({ env, spawn }, fn) {
  const chamadasDsp = [];
  const audioCru = audioDe(2400);
  const provedor = { async synth() { return audioCru; } };
  const original = falaDeps.carregar;
  falaDeps.carregar = async () => {
    const real = await carregarOriginal();
    return {
      ...real,
      getTtsConfig: () => ({ omniroute: true }),
      createOmnirouteProvider: () => provedor,
      aplicarDsp: (audio, o) => { chamadasDsp.push(o); return real.aplicarDsp(audio, o); },
    };
  };
  falaDeps.spawn = spawn ?? null;
  esquecerProvedorDaFala();
  try { return await fn({ chamadasDsp, audioCru }); } finally { falaDeps.carregar = original; falaDeps.spawn = null; esquecerProvedorDaFala(); }
}
const logger0 = () => { const warns = []; return { warns, info() {}, error() {}, debug() {}, warn: (m) => warns.push(String(m)) }; };

await test('desktop: o perfil é aplicado entre a síntese e o WAV, com o FFmpeg de FFMPEG_PATH', async () => {
  const sp = spawnFalso('ok');
  await comFalaFalsa({ env: null, spawn: sp }, async ({ chamadasDsp, audioCru }) => {
    const r = await falarTexto('Olá, tudo bem?', { env: { YUI_VOZ_DSP: 'claro', FFMPEG_PATH: FF }, logger: logger0() });
    assert.equal(r.ok, true);
    assert.equal(chamadasDsp.length, 1);
    assert.equal(chamadasDsp[0].perfil, 'claro');
    assert.equal(chamadasDsp[0].ffmpegPath, FF);
    assert.equal(sp.chamadas.length, 1);
    const wav = parseWav(r.wav);
    assert.equal(wav.sampleRate, 24000);
    assert.ok(!wav.pcm.equals(audioCru.pcm), 'o WAV leva o áudio com acabamento (o spawn falso baixa o volume)');
    assert.equal(r.segundos, Math.round((wav.pcm.length / (24000 * 2)) * 10) / 10);
    assert.deepEqual(Object.keys(r).sort(), ['ok', 'provedor', 'segundos', 'wav']);
  });
});

await test('desktop: sem FFMPEG_PATH ou com o DSP falhando, devolve ok:true com o WAV cru e avisa', async () => {
  for (const [env, spawn] of [
    [{ YUI_VOZ_DSP: 'suave' }, spawnFalso('ok')],
    [{ YUI_VOZ_DSP: 'suave', FFMPEG_PATH: FF }, spawnFalso('sai-1')],
    [{ YUI_VOZ_DSP: 'suave', FFMPEG_PATH: FF }, spawnFalso('lanca')],
  ]) {
    await comFalaFalsa({ env, spawn }, async ({ audioCru }) => {
      const log = logger0();
      const r = await falarTexto('Olá, tudo bem?', { env, logger: log });
      assert.equal(r.ok, true);
      assert.ok(r.wav.equals(encodeWav(audioCru)), 'o WAV é o do áudio cru');
      assert.equal(log.warns.length, 1);
      assert.match(log.warns[0], /Acabamento da voz \(suave\) não aplicado \((sem-ffmpeg|falhou)\)/);
      if (!env.FFMPEG_PATH) assert.equal(spawn.chamadas.length, 0);
    });
  }
});

await test('desktop: desligado (ou ausente) nunca cria processo e devolve o WAV cru', async () => {
  for (const env of [{}, { YUI_VOZ_DSP: 'desligado', FFMPEG_PATH: FF }, { YUI_VOZ_DSP: 'valor-ruim', FFMPEG_PATH: FF }]) {
    const sp = spawnFalso('ok');
    await comFalaFalsa({ env, spawn: sp }, async ({ chamadasDsp, audioCru }) => {
      const r = await falarTexto('Olá, tudo bem?', { env, logger: logger0() });
      assert.equal(r.ok, true);
      assert.ok(r.wav.equals(encodeWav(audioCru)));
      assert.equal(sp.chamadas.length, 0);
      assert.equal(chamadasDsp.length, 0);
    });
  }
});

// ── O script de amostras ──────────────────────────────────────────────

await test('script de amostras: grava cru, claro e suave (spawn falso, pasta temporária) e avisa o fallback', async () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'dsp-amostra-'));
  try {
    const entrada = path.join(pasta, 'entrada.wav');
    const a = audioDe(2400);
    fs.writeFileSync(entrada, encodeWav(a));
    const saida = path.join(pasta, 'saida');
    const sp = spawnFalso('ok');
    const r = await amostra.gerarAmostras({ entrada, pasta: saida, ffmpegPath: FF, spawn: sp });
    assert.equal(r.todosAplicados, true);
    assert.deepEqual(r.resultados.map((x) => [x.perfil, x.aplicado]), [['cru', true], ['claro', true], ['suave', true]]);
    assert.deepEqual(fs.readdirSync(saida).sort(), ['claro.wav', 'cru.wav', 'suave.wav']);
    assert.ok(parseWav(fs.readFileSync(path.join(saida, 'cru.wav'))).pcm.equals(a.pcm));
    assert.ok(!parseWav(fs.readFileSync(path.join(saida, 'claro.wav'))).pcm.equals(a.pcm));
    assert.deepEqual(sp.chamadas.map((c) => c.args[c.args.indexOf('-af') + 1]), [PERFIS_DSP.claro, PERFIS_DSP.suave]);
    // sem FFmpeg: os três arquivos existem (os filtrados com o áudio original) e o resultado diz o motivo
    const sem = await amostra.gerarAmostras({ entrada, pasta: path.join(pasta, 'sem'), ffmpegPath: null });
    assert.equal(sem.todosAplicados, false);
    assert.deepEqual(sem.resultados.map((x) => x.motivo), [null, 'sem-ffmpeg', 'sem-ffmpeg']);
    assert.equal(fs.readdirSync(path.join(pasta, 'sem')).length, 3);
    assert.match(amostra.pastaPadrao(new Date(2026, 11, 13)), /logs[\\/]amostras-voz[\\/]dsp-2026-12-13$/);
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
});

await test('script de amostras: importar não executa nada (guarda de módulo principal)', () => {
  assert.equal(typeof amostra.gerarAmostras, 'function');
  assert.equal(typeof amostra.pastaPadrao, 'function');
});

// ── FFmpeg de verdade (opcional, só a pedido) ─────────────────────────

// Só roda com YUI_TESTE_FFMPEG_REAL=1 E FFMPEG_PATH apontando para um arquivo que existe: nunca procura o ffmpeg no PATH nem abre processo sem o pedido.
// No CI cada suíte roda sob o bloqueio de integração externa (tests/helpers/bloqueioExterno.mjs), que barra QUALQUER processo e reprova a suíte
// pela tentativa (foi o que aconteceu com a procura no PATH na primeira versão). Para rodar na máquina:
//   $env:YUI_TESTE_FFMPEG_REAL='1'; $env:FFMPEG_PATH='C:\...\ffmpeg.exe'; node tests/test-tts-dsp.js
function acharFfmpeg() {
  if (String(process.env.YUI_TESTE_FFMPEG_REAL ?? '').trim() !== '1') return null;
  const caminho = String(process.env.FFMPEG_PATH ?? '').trim();
  return caminho && fs.existsSync(caminho) ? caminho : null;
}
const pico = (pcm) => { let p = 0; for (let i = 0; i + 1 < pcm.length; i += 2) p = Math.max(p, Math.abs(pcm.readInt16LE(i))); return p; };

await test('FFmpeg de verdade (opcional): os dois perfis mantêm o tamanho, mudam o áudio e baixam o pico', async () => {
  const ffmpeg = acharFfmpeg();
  if (!ffmpeg) { console.log('      pulado: só roda com YUI_TESTE_FFMPEG_REAL=1 e FFMPEG_PATH de um arquivo que existe'); return; }
  const taxa = 24000;
  const n = taxa; // 1 s
  const pcm = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i += 1) pcm.writeInt16LE(Math.round(0.9 * 32767 * Math.sin((2 * Math.PI * 440 * i) / taxa)), i * 2);
  const entrada = { pcm, sampleRate: taxa, channels: 1 };
  const picoIn = pico(pcm);
  for (const perfil of ['claro', 'suave']) {
    const t0 = Date.now();
    const r = await aplicarDsp(entrada, { perfil, ffmpegPath: ffmpeg });
    const ms = Date.now() - t0;
    assert.equal(r.aplicado, true, `${perfil}: ${r.motivo}`);
    assert.ok(Math.abs(r.audio.pcm.length - pcm.length) / pcm.length <= 0.05, `${perfil}: tamanho`);
    assert.ok(!r.audio.pcm.equals(pcm), `${perfil}: o áudio mudou`);
    const picoOut = pico(r.audio.pcm);
    // Medido em 13/12/2026 (FFmpeg 9.0.2 do Windows, senoide de 440 Hz a 0,9 do fundo de escala, pico de entrada 29.490): claro e suave 27.571, em ~70 ms cada.
    // Com a compensação (makeup=5dB) o sinal passa do teto e o limitador sem auto-nível (level=disabled) segura o pico em -1,5 dBFS (27.570): a faixa
    // pega esse teto com uma folga pequena (um limitador com auto-nível iria a 0 dBFS, 32.767, e falharia aqui).
    assert.ok(picoOut < picoIn, `${perfil}: pico ${picoOut} deveria ser menor que ${picoIn}`);
    assert.ok(picoOut >= 26000 && picoOut <= 28000, `${perfil}: pico ${picoOut} fora da faixa medida`);
    console.log(`      ${perfil}: pico ${picoIn} -> ${picoOut}, ${ms} ms`);
  }
});

// ── Fim ───────────────────────────────────────────────────────────────

await shutdownTts();
await new Promise((r) => setImmediate(r));
if (escaped.length) { failed += 1; console.log(`  FALHA  rejeição/exceção solta: ${escaped.join(' | ')}`); }
console.log(`\n${passed} ok, ${failed} falha(s)`);
process.exit(failed ? 1 : 0);
