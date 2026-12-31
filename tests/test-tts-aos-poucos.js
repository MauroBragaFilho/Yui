// Testes da voz que toca ENQUANTO CHEGA (YUI_VOZ_AOS_POUCOS, desligada por padrão): só a 1ª frase, só com um provedor que entrega aos pedaços.
// Nada sai para a rede e nenhum programa é aberto: o provedor, o Google e o FFmpeg são falsos; o tocador e o codificador do Discord são os de verdade.
// Execução: npm run test:ttsaospoucos
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

for (const k of Object.keys(process.env)) if (/^(YUI_TTS|YUI_VOZ|YUI_GEMINI|GEMINI|YUI_GATEWAY|AZURE_SPEECH|FFMPEG_PATH)/.test(k)) delete process.env[k];
const { criarConversorAosPoucos, encodeWav, toDiscordPcm, pcmDurationMs } = await import('../src/services/tts/audio.js');
const { COMECA_COM_MS, criarSomAosPoucos, ehSomAosPoucos } = await import('../src/services/tts/aosPoucos.js');
const { abrirDsp } = await import('../src/services/tts/dsp.js');
const { createEngine } = await import('../src/services/tts/engine.js');
const { FIRST_SENTENCE_WAIT_MS, getTtsConfig } = await import('../src/services/tts/config.js');
const { createGeminiProvider } = await import('../src/services/tts/providers/gemini.js');
const { createSpeakerManager, OUTPUT_LIMITS } = await import('../src/services/tts/output.js');
const tts = await import('../src/services/tts/index.js');

let passed = 0;
const test = async (nome, fn) => { await fn(); passed += 1; console.log(`  ✔ ${nome}`); };
const respirar = (ms = 0) => new Promise((r) => setTimeout(r, ms));

// ── Sons ──
const TAXA = 24000;
/** PCM 24 kHz mono a partir de trechos [ms, volume 0..1]; o volume 0 é silêncio. O pico de quem tem volume 1 é o alvo do toDiscordPcm (0,85): ganho 1. */
const som = (...trechos) => {
  const partes = trechos.map(([ms, v]) => {
    const n = ms * 24;
    const b = Buffer.alloc(n * 2);
    for (let i = 0; i < n; i += 1) b.writeInt16LE(Math.round(0.85 * 32768 * v * Math.sin((i * Math.PI) / 40)), i * 2);
    return b;
  });
  return Buffer.concat(partes);
};
const cortar = (b, tamanhos) => { const r = []; for (let i = 0, k = 0; i < b.length; k += 1) { const n = tamanhos[k % tamanhos.length]; r.push(b.subarray(i, i + n)); i += n; } return r; };
const inteiro = (pcm) => toDiscordPcm({ pcm, sampleRate: TAXA, channels: 1 });
/** Iguais, com no máximo 1 de arredondamento em 32768. */
const iguais = (a, b, nome) => {
  assert.equal(a.length, b.length, `${nome}: tamanho`);
  let pior = 0;
  for (let i = 0; i < a.length; i += 2) pior = Math.max(pior, Math.abs(a.readInt16LE(i) - b.readInt16LE(i)));
  assert.ok(pior <= 1, `${nome}: diferença de ${pior}`);
};
const ler = async (s) => { const partes = []; for await (const p of s.readable()) partes.push(p); return Buffer.concat(partes); };
const NATURAL = som([90, 0], [300, 1], [40, 0.3], [250, 0], [500, 0.9], [60, 0.05], [700, 0]);
const CORTADA = som([10, 0], [900, 1]);

console.log('A. O mesmo som de sempre');
await test('convertido aos pedaços ou inteiro, o áudio sai igual: bordas aparadas, pausa do meio, descida final e quadro fechado', () => {
  const casos = { NATURAL, CORTADA, 'sem silêncio': som([600, 1]), 'curta': som([30, 0], [120, 1], [30, 0]), 'curtíssima': som([25, 1]), 'começo longo': som([800, 0], [400, 1], [90, 0]) };
  for (const [nome, pcm] of Object.entries(casos)) {
    for (const tamanhos of [[3504], [480], [1, 2, 3, 5], [9601, 37], [pcm.length]]) {
      const c = criarConversorAosPoucos();
      const saiu = [...cortar(pcm, tamanhos).map((p) => c.juntar(p)), c.fechar()];
      iguais(Buffer.concat(saiu), inteiro(pcm), `${nome} em ${tamanhos}`);
    }
  }
});
await test('retém só o que ainda pode mudar: o silêncio que pode ser o fim e os 70 ms da descida', () => {
  const c = criarConversorAosPoucos();
  const primeira = c.juntar(som([1000, 1]));
  assert.ok(pcmDurationMs(primeira) > 925 && pcmDurationMs(primeira) <= 930, `${pcmDurationMs(primeira)} ms`);
  assert.ok(pcmDurationMs(c.juntar(som([300, 0]))) < 1, 'silêncio: espera para saber se é pausa ou fim');
  assert.ok(pcmDurationMs(c.juntar(som([100, 1]))) > 390, 'era pausa: sai junto com o que veio depois');
});
await test('só silêncio não vira som, por mais longo que seja', () => {
  const c = criarConversorAosPoucos();
  for (let i = 0; i < 50; i += 1) assert.equal(c.juntar(som([100, 0.001])).length, 0);
  assert.equal(c.fechar().length, 0);
});

console.log('B. O som que ainda está chegando');
/** O FFmpeg falso: devolve o que entra com o sinal trocado (dá para ver que passou por ele), e segura `atraso` bytes até o fim. */
function ffmpegFalso({ atraso = 4000, morreEm = Infinity, codigo = 0, codigoDaMorte = 1, nuncaFecha = false } = {}) {
  const criados = [];
  const spawn = (cmd, args) => {
    const f = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), cmd, args, morto: false, preso: Buffer.alloc(0), entrou: 0 });
    const virar = (b) => { const o = Buffer.alloc(b.length); for (let i = 0; i + 1 < b.length; i += 2) o.writeInt16LE(Math.max(-32767, -b.readInt16LE(i)), i); return o; };
    f.stdin = Object.assign(new EventEmitter(), {
      write(b) {
        if (f.morto) return;
        f.entrou += b.length;
        f.preso = Buffer.concat([f.preso, b]);
        const n = Math.max(0, f.preso.length - atraso) & ~1;
        if (n) { const s = virar(f.preso.subarray(0, n)); f.preso = f.preso.subarray(n); setImmediate(() => f.stdout.emit('data', s)); }
        if (f.entrou >= morreEm) { f.morto = true; setImmediate(() => { f.stdin.emit('error', new Error('EPIPE')); f.emit('close', codigoDaMorte); }); }
      },
      end() { if (nuncaFecha || f.morto) return; setImmediate(() => { f.stdout.emit('data', virar(f.preso)); f.emit('close', codigo); }); },
    });
    f.kill = () => { f.morto = true; f.foiMorto = true; setImmediate(() => f.emit('close', null)); };
    criados.push(f);
    return f;
  };
  return { spawn, criados };
}
const virado = (b) => { const o = Buffer.alloc(b.length); for (let i = 0; i < b.length; i += 2) o.writeInt16LE(-b.readInt16LE(i), i); return o; };
const DSP = (ff) => ({ perfil: 'claro', ffmpegPath: 'ffmpeg-falso', spawn: ff.spawn });

await test(`avisa que dá para começar com ${COMECA_COM_MS} ms prontos, uma vez só, e o resto continua chegando a quem já está lendo`, async () => {
  let avisos = 0;
  const s = criarSomAosPoucos({ aoComecar: () => { avisos += 1; } });
  s.receber(som([300, 1]), 'gemini');
  assert.deepEqual([avisos, s.comecou], [0, false], '300 ms menos os 70 retidos ainda é pouco');
  s.receber(som([300, 1]), 'gemini');
  assert.deepEqual([avisos, s.comecou, s.provedor, ehSomAosPoucos(s)], [1, true, 'gemini', true]);
  const lido = ler(s);
  await respirar(5);
  s.receber(som([400, 1]), 'gemini');
  s.receber(som([400, 1]), 'outro'); // pedaço de outro provedor não entra na frase
  await s.concluir();
  const tudo = await lido;
  iguais(tudo, inteiro(Buffer.concat([som([300, 1]), som([300, 1]), som([400, 1])])), 'o que foi lido');
  assert.equal(avisos, 1);
  assert.equal(s.duracaoMs(), pcmDurationMs(tudo));
});
await test('com o acabamento, tudo passa pelo filtro, com os mesmos argumentos de sempre', async () => {
  const ff = ffmpegFalso();
  const s = criarSomAosPoucos({ acabamento: DSP(ff), aoComecar() {} });
  const lido = ler(s);
  for (const p of cortar(NATURAL, [3504])) { s.receber(p, 'gemini'); await respirar(); }
  await s.concluir();
  iguais(await lido, inteiro(virado(NATURAL)), 'filtrado');
  assert.deepEqual(ff.criados[0].args.slice(4, 14), ['-f', 's16le', '-ar', '24000', '-ac', '1', '-i', 'pipe:0', '-af', ff.criados[0].args[13]]);
  assert.match(ff.criados[0].args[13], /^highpass=f=85,equalizer/);
});
await test('o acabamento morreu no meio, travou no fim ou nem abriu: nada se perde nem se repete, o resto segue sem ele, com um aviso', async () => {
  for (const [nome, ff, motivo, caminho] of [
    ['morreu', ffmpegFalso({ morreEm: 20000 }), 'falhou'], ['saiu antes da hora dizendo que deu certo', ffmpegFalso({ morreEm: 20000, codigoDaMorte: 0 }), 'falhou'], ['código de erro', ffmpegFalso({ codigo: 3 }), 'falhou'], ['nem abriu', { spawn: () => { throw Object.assign(new Error('x'), { code: 'ENOENT' }); } }, 'sem-ffmpeg'],
    ['sem caminho', ffmpegFalso(), 'sem-ffmpeg', null],
  ]) {
    const avisos = [];
    const s = criarSomAosPoucos({ acabamento: { ...DSP(ff), ...(caminho === null ? { ffmpegPath: null } : {}) }, aoComecar() {}, avisar: (m) => avisos.push(m) });
    const lido = ler(s);
    for (const p of cortar(NATURAL, [3504])) { s.receber(p, 'gemini'); await respirar(); }
    await s.concluir();
    assert.equal((await lido).length, inteiro(NATURAL).length, nome);
    assert.deepEqual(avisos, [motivo], nome);
  }
  const saiu = [];
  const avisos = [];
  const d = abrirDsp({ ...DSP(ffmpegFalso({ nuncaFecha: true })), sampleRate: TAXA, channels: 1, aoSair: (b) => saiu.push(b), aoFalhar: (m) => avisos.push(m), timeoutMs: 30 });
  d.escrever(som([200, 1]));
  await d.fechar();
  assert.deepEqual(avisos, ['tempo']);
});
await test('trocar: o que tocou desce, há uma pausa e a frase da reserva vem inteira; descartar: acaba na hora e o FFmpeg é encerrado', async () => {
  const reserva = inteiro(CORTADA);
  const s = criarSomAosPoucos({ aoComecar() {} });
  s.receber(som([600, 1]), 'gemini');
  const lido = ler(s);
  s.trocar(reserva);
  const tudo = await lido;
  iguais(tudo.subarray(0, tudo.length - reserva.length - 200 * 192), inteiro(som([600, 1])), 'a parte que já tinha chegado');
  assert.ok(tudo.subarray(-reserva.length).equals(reserva));
  const ff = ffmpegFalso();
  const d = criarSomAosPoucos({ acabamento: DSP(ff), aoComecar() {} });
  d.receber(som([600, 1]), 'gemini');
  await respirar(2);
  const fim = ler(d);
  d.descartar();
  d.receber(som([600, 1]), 'gemini');
  await fim;
  assert.equal(ff.criados[0].foiMorto, true);
});

console.log('C. O provedor e o motor');
const evento = (o) => `data: ${JSON.stringify(o)}\n\n`;
const audio = (pcm) => evento({ event_type: 'step.delta', delta: { type: 'audio', data: pcm.toString('base64') } });
const FIM = evento({ event_type: 'interaction.completed', interaction: { status: 'completed', usage: { total_input_tokens: 1, total_output_tokens: 1, total_tokens: 2 } } });
const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-aos-poucos-'));
const google = (texto) => createGeminiProvider({
  config: getTtsConfig({ YUI_TTS_GEMINI: 'true' }), env: { YUI_GEMINI_PAGO: 'true', GEMINI_PAID_API_KEYS: 'paga_falsa_0123456789', YUI_GEMINI_GASTO_FILE: path.join(pasta, 'gasto.json') },
  fetchImpl: async () => new Response(texto, { status: 200 }),
});
await test('o Google entrega cada pedaço na ordem e, no fim, o áudio inteiro; com cabeçalho WAV, só o inteiro', async () => {
  const pedacos = [];
  const partes = cortar(CORTADA, [9600]);
  const r = await google(partes.map(audio).join('') + FIM).synth('Oi, tudo bem?', { sensitive: false, aoChegar: (b) => pedacos.push(b) });
  assert.equal(pedacos.length, partes.length);
  assert.ok(Buffer.concat(pedacos).equals(CORTADA) && r.pcm.equals(CORTADA));
  const wav = [];
  const w = await google(cortar(encodeWav({ pcm: CORTADA, sampleRate: TAXA, channels: 1 }), [9600]).map(audio).join('') + FIM).synth('Oi, tudo bem?', { sensitive: false, aoChegar: (b) => wav.push(b) });
  assert.deepEqual([wav.length, w.pcm.equals(CORTADA)], [0, true]);
});
await test('o motor só repassa de quem sabe entregar aos pedaços e enquanto a tentativa vale: pedaço atrasado some', async () => {
  const chegou = [];
  let tarde;
  const p = (name, extra) => ({ name, local: false, gate: { enabled: () => true, allowsSensitive: () => true }, probe: async () => ({ ok: true }), ...extra });
  const g = p('gemini', { aosPoucos: true, synth: async (_t, o) => { o.aoChegar(Buffer.from('um')); tarde = o.aoChegar; throw Object.assign(new Error('x'), { code: 'CAIU' }); } });
  let opcoesDoOutro;
  const o = p('omniroute', { synth: async (_t, op) => { opcoesDoOutro = op; tarde(Buffer.from('tarde')); return { pcm: CORTADA, sampleRate: TAXA, channels: 1 }; } });
  const m = createEngine({ providers: [g, o], config: { ...getTtsConfig({}), providers: ['gemini', 'omniroute'] }, env: {} });
  const r = await m.synthesize('Oi.', { sensitive: false, aoChegar: (b, nome) => chegou.push(`${nome}:${b}`) });
  assert.deepEqual([r.provider, chegou, 'aoChegar' in opcoesDoOutro], ['omniroute', ['gemini:um'], false]);
});

console.log('D. A resposta inteira');
const DEPS = {
  isEnabled: () => true, isBanned: () => false, isBot: () => false, isRadioActive: () => false, isAiCallActive: () => true, isUserInSameVoice: () => true,
  canSpeakInChannel: () => true, containsForbidden: () => false, matchesTrigger: () => false, resolveName: () => null, isOpusAvailable: () => true,
};
const F1 = 'Hoje faz bastante sol em Cuiabá e a máxima chega perto dos trinta e oito graus.';
const F2 = 'Amanhã o tempo vira e deve chover forte do começo da tarde até a noite.';
let n = 0;
/** O serviço de voz de verdade; o provedor "gemini" falso segue o `roteiro` do teste e a reserva fala inteira. */
async function servico({ roteiro, ligada = true, env = {}, reservaFala = true, ...ov }) {
  await tts.shutdownTts();
  n += 1;
  const s = { jobs: [], ditas: [], logs: [] };
  const porta = { enabled: () => true, allowsSensitive: () => true };
  const gemini = { name: 'gemini', local: false, voz: 'v', aosPoucos: true, gate: porta, probe: async () => ({ ok: true }), synth: async (texto, o) => { s.ditas.push(`gemini: ${texto}`); return roteiro(texto, o); } };
  const reserva = { name: 'omniroute', local: false, voz: 'v', gate: porta, probe: async () => ({ ok: true }), synth: async (texto) => { s.ditas.push(`reserva: ${texto}`); if (!reservaFala) throw Object.assign(new Error('x'), { code: 'CAIU' }); return { pcm: CORTADA, sampleRate: TAXA, channels: 1 }; } };
  const manager = {
    enqueue: (g, job) => { s.jobs.push(job); return { ok: true }; }, algumaFalaEmCurso: () => false, getStatus: () => ({ count: 0, guilds: [] }), disposeAll() {}, dispose: () => true,
    interrupt: () => false, isSpeaking: () => false, overlapsSpeech: () => false, noteHumanSpeaking() {}, warmup() {},
  };
  const logger = Object.fromEntries(['info', 'warn', 'error', 'debug'].map((k) => [k, (m) => s.logs.push(String(m))]));
  const r = await tts.initTts({ deps: DEPS, overrides: { providers: [gemini, reserva], manager, logger, ...ov, env: { YUI_TTS_ENABLED: 'true', YUI_TTS_PROVIDERS: 'gemini,omniroute', YUI_TTS_USER_GAP_SECONDS: '0', ...(ligada ? { YUI_VOZ_AOS_POUCOS: 'ativo' } : {}), ...env } } });
  assert.equal(r.enabled, true);
  return s;
}
const pedido = (extra = {}) => ({ guildId: 'g1', userId: `u${n}`, text: `${F1} ${F2}`, transcript: 'como está o tempo', sensitive: false, requestedAt: Date.now(), fromVoice: true, ...extra });
const falar = (s, extra) => { const r = tts.speakVoiceReply(pedido(extra)); assert.equal(r.ok, true, r.reason); return s.jobs.at(-1); };
/** Manda `pcm` em pedaços; `segurar` para no meio (depois de `antes` ms de som) até o teste soltar. */
const aosPedacos = ({ pcm = NATURAL, antes = 700, segurar = null, cair = false } = {}) => async (_texto, o) => {
  if (o.aoChegar) {
    o.aoChegar(pcm.subarray(0, antes * 48));
    if (segurar) await segurar;
    if (cair) throw Object.assign(new Error('x'), { code: 'GEMINI_STREAM' });
    o.aoChegar(pcm.subarray(antes * 48));
  }
  return { pcm, sampleRate: TAXA, channels: 1 };
};
const trava = () => { let soltar; const p = new Promise((r) => { soltar = r; }); return { p, soltar }; };
const fimDe = (job, extra = {}) => job.onFinish({ reason: 'done', sentencesPlayed: 2, sentencesTotal: 2, firstSoundAt: Date.now(), ...extra });

await test('desligada (o padrão): nada é pedido aos pedaços, a frase sai inteira como sempre e o log não muda', async () => {
  let pediu = null;
  for (const env of [{}, { YUI_VOZ_AOS_POUCOS: 'desligado' }, { YUI_VOZ_AOS_POUCOS: 'talvez' }]) {
    const s = await servico({ ligada: false, env, roteiro: async (_x, o) => { pediu = 'aoChegar' in o; return { pcm: NATURAL, sampleRate: TAXA, channels: 1 }; } });
    const job = falar(s);
    const pcm = await job.synth(0, new AbortController().signal);
    assert.deepEqual([pediu, pcm.equals(inteiro(NATURAL))], [false, true]);
    fimDe(job);
    assert.doesNotMatch(s.logs.join('\n'), /aos_poucos/);
  }
});
await test('ligada: a 1ª frase é entregue para tocar com o áudio ainda chegando; a 2ª espera ela terminar e vem inteira', async () => {
  const t = trava();
  const s = await servico({ roteiro: aosPedacos({ segurar: t.p }) });
  const job = falar(s);
  const sinal = new AbortController().signal;
  const [um, dois] = [job.synth(0, sinal), job.synth(1, sinal)];
  const som1 = await um;
  assert.ok(ehSomAosPoucos(som1), 'chegou para tocar antes do fim');
  await respirar(5);
  assert.deepEqual(s.ditas, [`gemini: ${F1}`], 'uma síntese por vez');
  const lido = ler(som1);
  t.soltar();
  iguais(await lido, inteiro(NATURAL), 'a 1ª frase');
  assert.ok((await dois).equals(inteiro(NATURAL)), 'a 2ª é o PCM pronto de sempre');
  fimDe(job);
  assert.match(s.logs.at(-1), /provedor=gemini .*motivo=done aos_poucos=sim$/);
});
await test('frase que chega inteira antes de dar para começar: o caminho de sempre, sem nada pela metade', async () => {
  const curta = som([20, 0], [200, 1], [30, 0]);
  const s = await servico({ roteiro: aosPedacos({ pcm: curta, antes: 100 }) });
  const job = falar(s);
  assert.ok((await job.synth(0, new AbortController().signal)).equals(inteiro(curta)));
  fimDe(job);
  assert.doesNotMatch(s.logs.at(-1), /aos_poucos/);
});
await test('o Google caiu antes de começar: só a reserva é ouvida', async () => {
  const s = await servico({ roteiro: aosPedacos({ antes: 200, cair: true }) });
  assert.ok((await falar(s).synth(0, new AbortController().signal)).equals(inteiro(CORTADA)));
  assert.deepEqual(s.ditas, [`gemini: ${F1}`, `reserva: ${F1}`]);
});
await test('o Google caiu com a frase no ar: ela recomeça inteira pela reserva na mesma fala, e a 2ª também sai', async () => {
  const s = await servico({ roteiro: aosPedacos({ cair: true }) });
  const job = falar(s);
  const sinal = new AbortController().signal;
  const tudo = await ler(await job.synth(0, sinal));
  assert.ok(tudo.subarray(-inteiro(CORTADA).length).equals(inteiro(CORTADA)));
  iguais(tudo.subarray(0, tudo.length - inteiro(CORTADA).length - 200 * 192), inteiro(NATURAL.subarray(0, 700 * 48)), 'o começo');
  assert.ok((await job.synth(1, sinal)).equals(inteiro(CORTADA)));
  assert.deepEqual(s.ditas, [`gemini: ${F1}`, `reserva: ${F1}`, `reserva: ${F2}`]);
});
await test('caiu com a frase no ar e a reserva também: o som termina e a resposta para ali, sem travar', async () => {
  const s = await servico({ reservaFala: false, roteiro: aosPedacos({ cair: true }) });
  const job = falar(s);
  const sinal = new AbortController().signal;
  const [um, dois] = [job.synth(0, sinal), job.synth(1, sinal)];
  iguais(await ler(await um), inteiro(NATURAL.subarray(0, 700 * 48)), 'o que chegou');
  assert.equal(await dois, null);
  assert.deepEqual(s.ditas, [`gemini: ${F1}`, `reserva: ${F1}`], 'a 2ª nem é pedida');
});
await test('interromper no meio encerra o som e o FFmpeg na hora, e a próxima frase não é gerada', async () => {
  const ff = ffmpegFalso();
  const ctl = new AbortController();
  const s = await servico({ env: { YUI_VOZ_DSP: 'claro' }, ffmpegPath: 'ffmpeg-falso', spawn: ff.spawn, roteiro: aosPedacos({ segurar: new Promise(() => {}) }) });
  const job = falar(s);
  const som1 = await job.synth(0, ctl.signal);
  const lido = ler(som1);
  ctl.abort();
  await lido;
  assert.equal(ff.criados[0].foiMorto, true);
  await assert.rejects(job.synth(1, ctl.signal), { code: 'ABORTED' });
  assert.equal(s.ditas.length, 1);
});
await test('o limite de tempo da resposta conta a 1ª frase inteira: a 2ª que estoura vira "o resto está no chat"', async () => {
  const longa = som([4000, 1]);
  const s = await servico({ env: { YUI_TTS_MAX_SECONDS: '5' }, roteiro: aosPedacos({ pcm: longa }) });
  const job = falar(s);
  const sinal = new AbortController().signal;
  await job.synth(0, sinal);
  await job.synth(1, sinal);
  assert.match(s.ditas.at(-1), /resto está no chat/i);
});
await test('com a 1ª frase adiantada (YUI_VOZ_ADIANTAR), o som já vem chegando e é aproveitado', async () => {
  const s = await servico({ env: { YUI_VOZ_ADIANTAR: 'ativo' }, roteiro: aosPedacos() });
  const p = pedido();
  assert.equal(tts.adiantarFala(p).ok, true);
  await respirar(5);
  assert.equal(tts.speakVoiceReply(p).ok, true);
  iguais(await ler(await s.jobs[0].synth(0, new AbortController().signal)), inteiro(NATURAL), 'desde o começo');
  assert.equal(s.ditas.length, 1, 'gerada uma vez só');
});
await test('texto com cara de segredo não vai aos pedaços nem à nuvem', async () => {
  const s = await servico({ roteiro: aosPedacos() });
  const r = tts.speakVoiceReply(pedido({ text: 'A chave é sk-SEGREDO-PLANTADO-9f8e7d6c5b4a39281706, guarda bem.' }));
  if (r.ok) assert.equal(await s.jobs[0].synth(0, new AbortController().signal), null);
  assert.deepEqual(s.ditas, []);
});
await tts.shutdownTts();

console.log('E. O tocador de verdade');
const require = createRequire(import.meta.url);
// O codificador do Discord procura um FFmpeg no computador antes do 1º uso; aqui nenhum programa pode ser aberto (e o PCM não precisa dele).
createRequire(require.resolve('@discordjs/voice'))('prism-media').FFmpeg.getInfo = () => { throw new Error('sem FFmpeg no teste'); };
/** Uma call falsa com o tocador e o codificador Opus de verdade; conta os pacotes com som e os de silêncio (som que faltou). */
async function tocarNaCall(sons) {
  const conn = Object.assign(new EventEmitter(), { state: { status: 'ready', subscription: undefined }, som: 0, silencio: 0 });
  conn.subscribe = (player) => { conn.state.subscription = player.subscribe(conn); return conn.state.subscription; };
  conn.prepareAudioPacket = (b) => { if (b.length <= 3) conn.silencio += 1; else conn.som += 1; };
  Object.assign(conn, { dispatchAudio: () => true, setSpeaking: () => true, onSubscriptionRemoved() {} });
  let player;
  const mgr = createSpeakerManager({
    getConnection: () => conn, logger: { info() {}, warn() {}, error() {}, debug() {} }, config: getTtsConfig({}),
    createPlayer: (o) => { player = require('@discordjs/voice').createAudioPlayer(o); return player; },
  });
  const fim = await new Promise((resolve) => {
    const guarda = setTimeout(() => resolve({ reason: 'tempo-esgotado' }), 15_000);
    mgr.enqueue('g1', { userId: 'u1', count: sons.length, requestedAt: Date.now(), synth: async (i) => sons[i], onFinish: (r) => { clearTimeout(guarda); resolve(r); } });
  });
  mgr.disposeAll();
  return { ...fim, conn, player };
}
await test('faltou som no meio por mais tempo do que o tocador tolera hoje: ele espera, termina a frase e toca a próxima', async () => {
  const s = criarSomAosPoucos({ aoComecar() {} });
  s.receber(som([500, 1]), 'gemini');
  setTimeout(() => { s.receber(som([400, 1]), 'gemini'); s.concluir(); }, 900);
  const r = await tocarNaCall([s, inteiro(som([200, 1]))]);
  assert.deepEqual([r.reason, r.sentencesPlayed], ['done', 2]);
  assert.ok(r.conn.silencio >= 10, `ficou sem som por ${r.conn.silencio * 20} ms, e esperou`);
  const esperados = (s.duracaoMs() + pcmDurationMs(inteiro(som([200, 1])))) / 20;
  const falta = esperados - r.conn.som; // (a cauda de silêncio das duas frases também vira pacote mudo)
  assert.ok(falta >= 0 && falta <= 8, `pacotes com som: ${r.conn.som} de ${esperados}`);
  assert.ok(r.spokenMs > 1200 && r.spokenMs < 3000, `${r.spokenMs} ms no ar`);
  assert.equal(r.player.behaviors.maxMissedFrames, OUTPUT_LIMITS.missedFrames, 'na frase pronta, a tolerância volta a ser a de sempre');
  assert.ok(OUTPUT_LIMITS.missedFramesAosPoucos * 20 > FIRST_SENTENCE_WAIT_MS, 'travou no ar e a reserva demorou: o tocador espera ao menos o que se espera pela 1ª frase');
});

fs.rmSync(pasta, { recursive: true, force: true });
console.log(`\n${passed} testes ok`);
