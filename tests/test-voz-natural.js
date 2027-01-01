// Conversa por voz mais natural (Bloco 6): conversa seguida sem repetir "Yui" (YUI_VOZ_SEGUIDA), interrupção aproveitada (YUI_VOZ_INTERRUPCAO),
// 1ª frase adiantada (YUI_VOZ_ADIANTAR) e silêncio que fecha a fala (YUI_VOZ_SILENCIO_MS). Tudo desligado por padrão.
// Sem rede, sem Discord e sem IA: transcrição, fila da IA, provedor de voz e gerenciador de saída são dublês.
// Execução: node tests/test-voz-natural.js   (npm run test:voznatural)
import assert from 'node:assert/strict';
import dns from 'node:dns';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fileUrl = (rel) => pathToFileURL(path.join(repoRoot, rel)).href;
const source = (rel) => fs.readFileSync(path.join(repoRoot, rel), 'utf8').replace(/\r\n/g, '\n');

const DONO = '111111111111';
const OUTRO = '222222222222';
const GUILD = '900000000000001';
const VC = '900000000000002';
const TC = '900000000000003';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-voznatural-'));
for (const k of Object.keys(process.env)) if (/^YUI_(VOZ|VOICE|TTS)_/.test(k)) delete process.env[k];
for (const k of ['GEMINI_API_KEY', 'GROQ_API_KEY', 'HF_TOKEN', 'AI_API_KEY', 'AI_BASE_URL', 'LOCAL_LLM_URL']) delete process.env[k];
Object.assign(process.env, { DATABASE_DIR: tmp, YUI_OWNER_ID: DONO, YUI_MEMORY_ENABLED: 'false', YUI_ALERTS: 'false', YUI_GATEWAY_IN_CHAIN: 'false',
  YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), LOG_LEVEL: 'error' });
process.chdir(tmp);
globalThis.fetch = async () => { throw new Error('rede bloqueada no teste'); };
net.Socket.prototype.connect = function blocked() { throw new Error('rede bloqueada no teste'); };
dns.promises.lookup = async () => { throw Object.assign(new Error('ENOTFOUND (teste)'), { code: 'ENOTFOUND' }); };
dns.lookup = (host, opts, cb) => { (typeof opts === 'function' ? opts : cb)(Object.assign(new Error('ENOTFOUND (teste)'), { code: 'ENOTFOUND' })); };

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok  ${name}`); } catch (err) { failed += 1; console.log(`  FALHA  ${name}\n      ${String(err?.stack || err).split('\n').slice(0, 8).join('\n      ')}`); }
}
const section = (t) => console.log(`\n${t}`);
const escaped = [];
process.on('unhandledRejection', (e) => escaped.push(`unhandledRejection: ${e?.code || e?.name || e}`));
const flush = async (n = 8) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r)); };

const c = await import(fileUrl('src/handlers/conversaSeguida.js'));
const voice = await import(fileUrl('src/handlers/voiceHandler.js'));
const tts = await import(fileUrl('src/services/tts/index.js'));
const { createFakeProvider } = await import(fileUrl('src/services/tts/providers/fake.js'));

const SEGUIDA = { seguidaMs: 10_000, interrupcao: false, silencioMs: 1200 };
const INTERRUPCAO = { seguidaMs: 0, interrupcao: true, silencioMs: 1200 };
const FALADO = 'A capital da Austrália é Camberra. Ela foi escolhida para resolver a disputa entre Sydney e Melbourne.';
const ultima = (extra = {}) => ({ userId: DONO, inicio: 10_000, fim: 16_000, motivo: 'done', texto: FALADO, ...extra });

// ─────────────────────────────────────────────────────────────────
section('A. Regras puras (conversaSeguida.js)');

await test('chaves: tudo nasce desligado; `ativo` = 10 s; número de 3 a 30; silêncio de 500 a 3000, padrão 1200', () => {
  assert.deepEqual(c.lerChavesConversa({}), { seguidaMs: 0, interrupcao: false, silencioMs: 1200 });
  assert.deepEqual(c.lerChavesConversa({ YUI_VOZ_SEGUIDA: 'ativo', YUI_VOZ_INTERRUPCAO: 'ativo', YUI_VOZ_SILENCIO_MS: '900' }), { seguidaMs: 10_000, interrupcao: true, silencioMs: 900 });
  for (const [v, ms] of [['3', 3000], ['30', 30_000], ['2', 0], ['31', 0], ['off', 0], ['', 0], ['-5', 0], ['1e1', 0], ['dez', 0]]) {
    assert.equal(c.lerChavesConversa({ YUI_VOZ_SEGUIDA: v }).seguidaMs, ms, `YUI_VOZ_SEGUIDA=${v}`);
  }
  for (const [v, ms] of [['100', 500], ['9999', 3000], ['0', 1200], ['abc', 1200], ['-1', 1200], ['700', 700]]) {
    assert.equal(c.lerChavesConversa({ YUI_VOZ_SILENCIO_MS: v }).silencioMs, ms, `YUI_VOZ_SILENCIO_MS=${v}`);
  }
});

await test('janela: vale do finzinho da fala dela até 10 s depois; antes e depois disso, não', () => {
  const em = (inicio, extra = {}) => c.avaliarTrecho({ chaves: SEGUIDA, ultima: ultima(), userId: DONO, inicio, fim: inicio + 1500, humanos: 1, sobrepoe: false, ...extra });
  assert.equal(em(17_000).tipo, 'seguida');
  assert.equal(em(17_000).semNome, true);
  assert.equal(em(26_000).tipo, 'seguida', 'limite da janela');
  assert.equal(em(26_001), null, 'passou a janela');
  assert.equal(em(14_500).tipo, 'seguida', 'começou a falar no finzinho dela');
  assert.equal(em(14_499), null, 'começou no meio da fala dela: eco ou conversa por cima');
  assert.equal(em(16_200, { sobrepoe: true }).conferirEco, true, 'dentro da margem do anti-eco: o texto decide');
  assert.equal(em(19_000).conferirEco, false, 'fora da margem não há eco possível');
});

await test('janela: só para quem ela respondeu e só a sós (contagem desconhecida = não está a sós)', () => {
  const base = { chaves: SEGUIDA, ultima: ultima(), userId: DONO, inicio: 17_000, fim: 18_500, humanos: 1, sobrepoe: false };
  assert.ok(c.avaliarTrecho(base));
  for (const troca of [{ userId: OUTRO }, { humanos: 2 }, { humanos: null }, { humanos: 0 }, { ultima: null }, { chaves: { ...SEGUIDA, seguidaMs: 0 } }, { inicio: NaN }, { userId: '' }]) {
    assert.equal(c.avaliarTrecho({ ...base, ...troca }), null, JSON.stringify(troca));
  }
});

await test('janela: calada a pedido, por rádio, por troca de público ou por saída da call não continua a conversa', () => {
  for (const motivo of ['user-stop', 'radio', 'not-allowed', 'disposed', 'watchdog', 'error', 'guild-disabled']) {
    assert.equal(c.avaliarTrecho({ chaves: SEGUIDA, ultima: ultima({ motivo }), userId: DONO, inicio: 17_000, fim: 18_000, humanos: 1, sobrepoe: false }), null, motivo);
  }
  assert.ok(c.avaliarTrecho({ chaves: SEGUIDA, ultima: ultima({ motivo: 'barge-in' }), userId: DONO, inicio: 17_000, fim: 18_000, humanos: 1, sobrepoe: false }), 'depois de interromper a conversa continua');
});

await test('interrupção: só o trecho que a calou; com mais gente na call ele é transcrito mas segue precisando do "Yui"', () => {
  const base = { chaves: INTERRUPCAO, ultima: ultima({ motivo: 'barge-in' }), userId: DONO, inicio: 15_000, fim: 18_000, humanos: 1, sobrepoe: true };
  assert.deepEqual(c.avaliarTrecho(base), { tipo: 'interrupcao', semNome: true, conferirEco: true, falado: FALADO });
  assert.equal(c.avaliarTrecho({ ...base, humanos: 3 }).semNome, false);
  assert.equal(c.avaliarTrecho({ ...base, humanos: null }).semNome, false);
  assert.equal(c.avaliarTrecho({ ...base, ultima: ultima({ motivo: 'done' }) }), null, 'ela não foi interrompida: "aham" por cima continua descartado');
  assert.equal(c.avaliarTrecho({ ...base, userId: OUTRO }), null);
  assert.equal(c.avaliarTrecho({ ...base, inicio: 16_001 }), null, 'começou depois do corte (sem a chave da conversa seguida)');
  assert.equal(c.avaliarTrecho({ ...base, inicio: 11_000, fim: 12_000 }), null, 'trecho antigo, que acabou bem antes do corte');
  assert.equal(c.avaliarTrecho({ ...base, chaves: SEGUIDA, inicio: 11_000 }), null, 'sem a chave da interrupção');
});

await test('eco: a voz dela voltando é reconhecida mesmo com erro do STT; fala da pessoa sobre o mesmo assunto não é', () => {
  for (const t of ['a capital da Austrália é Camberra', 'A capital da Áustria é Camberra, ela foi escolhida para resolver a disputa', 'entre Sydney e Melbourne', 'e Melbourne']) {
    assert.equal(c.pareceEco(t, FALADO), true, t);
  }
  for (const t of ['não', 'sim', 'e a capital da Nova Zelândia?', 'quanta gente mora lá hoje?', 'espera, eu quis dizer a Áustria', 'por que não escolheram Sydney logo de uma vez?', '']) {
    assert.equal(c.pareceEco(t, FALADO), false, t);
  }
  assert.equal(c.pareceEco('qualquer coisa', ''), false);
  assert.equal(c.pareceEco(null, undefined), false);
});

await test('reação não é pedido ("aham", "obrigado" inventado pelo STT); "sim", "não", "quê?" e "isso" são', () => {
  for (const t of ['Aham.', 'ah tá, entendi', 'Obrigado.', 'muito obrigado', 'Tchau, tchau.', 'Beleza, valeu!', 'Hmm']) assert.equal(c.soReacao(t), true, t);
  for (const t of ['sim', 'não', 'quê?', 'isso', 'pode', 'legal, e amanhã?', 'de quê?', '...', '']) assert.equal(c.soReacao(t), false, t);
  assert.equal(c.terminouPerguntando('Quer que eu pesquise?'), true);
  assert.equal(c.terminouPerguntando(FALADO), false);
});

await test('ela perguntou: "ok" e "beleza, obrigado" respondem; "obrigado", "tchau" e "hum" sozinhos não (o STT os inventa no ruído e ela conversaria sozinha)', () => {
  const pergunta = 'Camberra é a capital. Quer saber mais sobre ela?';
  const plano = (texto, falado = pergunta) => c.planoDaConversa(texto, { matched: false }, { tipo: 'seguida', semNome: true, conferirEco: false, falado }, { comandoDe: voice.parseVoiceCommand });
  for (const t of ['Ok.', 'Aham', 'Beleza, obrigado!', 'Tá bom', 'sim', 'não, obrigado']) assert.equal(plano(t).matched, true, t);
  for (const t of ['Obrigado.', 'Muito obrigado.', 'Tchau, tchau.', 'Valeu!', 'Hmm']) assert.deepEqual(plano(t), { matched: false, motivo: 'reacao' }, t);
  assert.deepEqual(plano('Ok.', FALADO), { matched: false, motivo: 'reacao' }, 'sem pergunta, "ok" é só reação');
});

await test('plano: com "Yui" abrindo a frase nada muda; sem o nome a transcrição inteira vira o pedido', () => {
  const comandoDe = voice.parseVoiceCommand;
  const conversa = { tipo: 'seguida', semNome: true, conferirEco: false, falado: FALADO };
  const comNome = voice.parseVoiceTranscriptUnificado('Yui, que horas são?');
  assert.equal(c.planoDaConversa('Yui, que horas são?', comNome, conversa, { comandoDe }), comNome);
  assert.deepEqual(c.planoDaConversa(' E a da Nova Zelândia? ', { matched: false }, conversa, { comandoDe }),
    { matched: true, prompt: 'E a da Nova Zelândia?', command: 'none', speakable: true, semNome: true });
  const meio = voice.parseVoiceTranscriptUnificado('mas me diz o que a Yui acha disso');
  assert.equal(c.planoDaConversa('mas me diz o que a Yui acha disso', meio, conversa, { comandoDe }).prompt, 'mas me diz o que a Yui acha disso', 'nome no meio: a frase inteira');
  assert.equal(c.planoDaConversa('chega, obrigado', { matched: false }, conversa, { comandoDe }).command, 'stop');
  assert.deepEqual(c.planoDaConversa('aham', { matched: false }, conversa, { comandoDe }), { matched: false, motivo: 'reacao' });
  assert.equal(c.planoDaConversa('beleza', { matched: false }, { ...conversa, falado: 'Quer que eu pesquise?' }, { comandoDe }).prompt, 'beleza', 'resposta a uma pergunta dela');
  assert.deepEqual(c.planoDaConversa('...', { matched: false }, conversa, { comandoDe }), { matched: false, motivo: 'curto' });
  assert.deepEqual(c.planoDaConversa('e aí', { matched: false }, conversa, { comandoDe, duracaoMs: 120 }), { matched: false, motivo: 'curto' });
  assert.deepEqual(c.planoDaConversa('a capital da Austrália é Camberra', { matched: false }, { ...conversa, conferirEco: true }, { comandoDe }), { matched: false, motivo: 'eco' });
  assert.deepEqual(c.planoDaConversa('e amanhã, chove?', { matched: false }, { ...conversa, tipo: 'interrupcao', semNome: false }, { comandoDe }), { matched: false }, 'com mais gente na call: precisa do nome');
  const eco = 'é Camberra Yui, para';
  const corte = c.planoDaConversa(eco, voice.parseVoiceTranscriptUnificado('a capital da Austrália é Camberra Yui, para'), { ...conversa, tipo: 'interrupcao', conferirEco: true }, { comandoDe });
  assert.equal(corte.command, 'stop');
  assert.equal(corte.speakable, true, 'o eco antes do nome não tira a ordem');
  assert.equal(c.planoDaConversa('x', comNome, null), comNome);
});

// ─────────────────────────────────────────────────────────────────
section('B. Da fala captada ao pedido (voiceHandler)');

const membro = (id, bot = false) => [id, { id, user: { id, bot, username: `u${id}`, tag: `u${id}#1` }, voice: { selfMute: false, serverMute: false } }];
function loudPcm(ms = 800) {
  const b = Buffer.alloc(ms * 192);
  for (let i = 0; i + 1 < b.length; i += 2) b.writeInt16LE(i % 4 === 0 ? 3000 : -3000, i);
  return b;
}
const LIGADAS = { YUI_VOZ_UNIFICADA: 'true', YUI_VOZ_SEGUIDA: 'ativo', YUI_VOZ_INTERRUPCAO: 'ativo' };

/** Uma call com a captura REAL e o processamento REAL; a transcrição, a última fala dela e a fila da IA são dublês. */
function chamada({ env = LIGADAS, membros = [DONO], fala = ultima(), sobrepoe = false, texto = 'E a da Nova Zelândia?', agora = 19_700, modoVoz = true, real = false } = {}) {
  const sent = [];
  const textChannel = { id: TC, name: 'geral', guild: { id: GUILD, name: 'S' }, send: async (p) => { sent.push(typeof p === 'string' ? p : p?.content); return { id: 'm1' }; } };
  const canais = new Map([[VC, { id: VC, guild: { id: GUILD }, members: new Map([...membros.map((m) => membro(m)), membro('333333333333', true)]) }], [TC, textChannel]]);
  const client = { channels: { cache: canais }, guilds: { cache: new Map() }, users: { fetch: async () => ({ send: async () => ({ id: 'dm1' }) }) } };
  const w = { stt: 0, pedidos: [], paradas: [], esquecidas: 0, sent, fala, clock: { t: 0 }, agora };
  const limiter = voice.createVoiceLimiter({ now: () => w.clock.t });
  const processIo = {
    checkBan: () => null, hasActiveSession: () => false, limiter,
    ttsEnabled: () => modoVoz, getAllMcpTools: () => [{ function: { name: 'voice_tts' } }], isToolDisabled: () => false,
    interruptSpeech: (g, r) => { w.paradas.push(r); return false; },
    // `real`: a janela, o eco e a última fala vêm do serviço de voz de verdade (parte D).
    ...(real ? {} : { esquecerUltimaFala: () => { w.esquecidas += 1; w.fala = null; return true; } }),
    addToQueue: async (prompt, msg, type, options) => { w.pedidos.push({ prompt, msg, type, options }); options?.audienciaCtl?.finalizar?.(); },
  };
  w.falar = (userId, inicio, t = texto, ms = 800) => voice.handleCapturedAudio(userId, loudPcm(ms), { guildId: GUILD, voiceChannelId: VC, textChannelId: TC }, client, inicio, {
    env, now: () => w.agora,
    ...(real ? {} : { overlapsSpeech: () => sobrepoe, ultimaFala: () => w.fala }),
    transcribeAudio: async () => { w.stt += 1; return t; },
    // `extra` é o que a captura REAL mandou (com a voz unificada desligada, nada); os dublês entram por baixo.
    processVoiceTranscription: (u, txt, st, cl, extra = {}) => voice.processVoiceTranscription(u, txt, st, cl, { env, ...processIo, ...extra }),
  });
  return w;
}

await test('a próxima fala vale sem "Yui": vira pedido FALADO e dirigido a ela, com a frase inteira, e gasta a janela', async () => {
  const w = chamada();
  await w.falar(DONO, 17_500);
  assert.equal(w.pedidos.length, 1);
  const { prompt, type, options } = w.pedidos[0];
  assert.equal(prompt, 'E a da Nova Zelândia?');
  assert.equal(type, 'mention');
  assert.equal(options.voice, true);
  assert.equal(options.voiceSpeak, undefined, 'a resposta é falada');
  assert.equal(options.voiceTranscript, 'E a da Nova Zelândia?');
  assert.equal(options.audiencia.dirigida, true);
  assert.equal(options.audiencia.humanosNaCall, 1);
  assert.equal(options.disableTools, true, 'a proteção das ferramentas por voz é a mesma');
  assert.equal(w.esquecidas, 1);
  w.clock.t += 10_000;
  await w.falar(DONO, 18_000, 'e o Brasil?');
  assert.equal(w.pedidos.length, 1, 'a janela vale para uma fala; a próxima abre quando ela responder');
});

await test('desligada (o padrão): sem "Yui" nada acontece, o trecho que cruza a voz dela nem é transcrito e a última fala nem é consultada', async () => {
  for (const env of [{ YUI_VOZ_UNIFICADA: 'true' }, { ...LIGADAS, YUI_VOZ_UNIFICADA: 'false' }, {}]) {
    const a = chamada({ env });
    await a.falar(DONO, 17_500);
    assert.equal(a.stt, 1, 'fora do eco a transcrição é a de sempre');
    assert.equal(a.pedidos.length, 0);
    const b = chamada({ env, sobrepoe: true, fala: ultima({ motivo: 'barge-in' }) });
    await b.falar(DONO, 15_000);
    assert.equal(b.stt, 0, 'cruzou a fala dela: descartado antes do STT, como sempre');
    const so = chamada({ env, texto: 'Yui, que horas são?' });
    await so.falar(DONO, 17_500);
    assert.equal(so.pedidos.length, 1);
    assert.equal(so.pedidos[0].prompt, 'que horas são?');
    assert.equal(so.esquecidas, 0);
  }
});

await test('com outra pessoa na call, para outra pessoa ou fora do tempo: volta a precisar do "Yui"', async () => {
  const acompanhado = chamada({ membros: [DONO, OUTRO] });
  await acompanhado.falar(DONO, 17_500);
  assert.equal(acompanhado.pedidos.length, 0);
  const outra = chamada({ membros: [OUTRO] });
  await outra.falar(OUTRO, 17_500);
  assert.equal(outra.pedidos.length, 0, 'ela tinha respondido a outra pessoa');
  const tarde = chamada({ agora: 40_000 });
  await tarde.falar(DONO, 38_000);
  assert.equal(tarde.pedidos.length, 0);
});

await test('responder rápido (dentro da margem do anti-eco) não se perde mais; o eco dela continua fora', async () => {
  const rapido = chamada({ sobrepoe: true, agora: 19_000 });
  await rapido.falar(DONO, 16_300, 'e quem escolheu?');
  assert.equal(rapido.pedidos.length, 1);
  const eco = chamada({ sobrepoe: true, agora: 19_000 });
  await eco.falar(DONO, 16_100, 'entre Sydney e Melbourne');
  assert.equal(eco.stt, 1);
  assert.equal(eco.pedidos.length, 0);
  assert.equal(eco.esquecidas, 0, 'o eco não gasta a janela');
});

await test('interrupção: o que a pessoa disse por cima vira pedido; "para" só cala e encerra a conversa; só o eco não vira nada', async () => {
  const corte = () => chamada({ sobrepoe: true, fala: ultima({ motivo: 'barge-in' }), agora: 18_200 });
  const a = corte();
  await a.falar(DONO, 14_900, 'Não, eu quis dizer a Áustria.');
  assert.equal(a.pedidos[0]?.prompt, 'Não, eu quis dizer a Áustria.');
  const b = corte();
  await b.falar(DONO, 14_900, 'Para, já entendi.');
  assert.equal(b.pedidos.length, 0);
  assert.deepEqual(b.paradas, ['user-stop']);
  assert.equal(b.fala, null, 'depois de "para" a próxima fala volta a precisar do nome');
  const d = corte();
  await d.falar(DONO, 14_900, 'A capital da Austrália é Camberra, ela foi escolhida');
  assert.equal(d.stt, 1);
  assert.equal(d.pedidos.length, 0);
});

await test('interrupção com mais gente na call: só com "Yui"', async () => {
  const base = { membros: [DONO, OUTRO], sobrepoe: true, fala: ultima({ motivo: 'barge-in' }), agora: 18_200 };
  const sem = chamada(base);
  await sem.falar(DONO, 14_900, 'gente, vamos jogar?');
  assert.equal(sem.stt, 1);
  assert.equal(sem.pedidos.length, 0);
  const com = chamada(base);
  await com.falar(DONO, 14_900, 'Yui, e a da Áustria?');
  assert.equal(com.pedidos[0]?.prompt, 'e a da Áustria?');
});

await test('reação, ruído e clique na janela não viram pedido nem gastam a janela; alucinação conhecida do STT continua filtrada', async () => {
  for (const [texto, ms] of [['Aham.', 800], ['Obrigado.', 800], ['...', 800], ['e aí', 150], ['Legendas pela comunidade Amara.org', 800]]) {
    const w = chamada({ texto });
    await w.falar(DONO, 17_500, texto, ms);
    assert.equal(w.pedidos.length, 0, texto);
    assert.ok(w.fala, 'a janela continua aberta');
  }
});

await test('a fala desligada no servidor no meio da conversa: sem o nome, nada', async () => {
  const w = chamada({ modoVoz: false });
  await w.falar(DONO, 17_500);
  assert.equal(w.pedidos.length, 0);
});

await test('limites: na conversa o intervalo entre pedidos é de 2 s; fora dela seguem os 6 s; um pedido por vez sempre', () => {
  let t = 0;
  const lim = voice.createVoiceLimiter({ now: () => t });
  const a = lim.tryAccept('g', 'u');
  a.release();
  t = 2100;
  assert.equal(lim.tryAccept('g', 'u').reason, 'debounce');
  const b = lim.tryAccept('g', 'u', 'ai', { intervaloMs: c.INTERVALO_NA_CONVERSA_MS });
  assert.equal(b.ok, true);
  t = 4300;
  assert.equal(lim.tryAccept('g', 'u', 'ai', { intervaloMs: c.INTERVALO_NA_CONVERSA_MS }).reason, 'user-pending');
});

await test('silêncio que fecha a fala: a captura e o anti-eco usam o MESMO valor, do ambiente', async () => {
  assert.equal(voice.CAPTURE_END_SILENCE_MS, 1200);
  assert.equal(voice.silencioDaCaptura({}), 1200);
  assert.equal(voice.silencioDaCaptura({ YUI_VOZ_SILENCIO_MS: '800' }), 800);
  const src = source('src/handlers/voiceHandler.js');
  assert.ok(src.includes('duration: silencioDaCaptura()'));
  const fins = [];
  for (const env of [{}, { YUI_VOZ_SILENCIO_MS: '800' }]) {
    await voice.handleCapturedAudio(DONO, loudPcm(), { guildId: GUILD, voiceChannelId: VC, textChannelId: TC }, { channels: { cache: new Map() } }, 5000,
      { env, now: () => 10_000, overlapsSpeech: (g, a, b) => { fins.push(b); return true; } });
  }
  assert.deepEqual(fins, [8800, 9200]);
});

await test('a mensagem de entrada avisa da conversa seguida só quando ela está valendo', () => {
  const com = voice.buildJoinMessage('Sala', true, LIGADAS);
  assert.match(com, /a sós comigo.*10 segundos.*sem repetir "Yui"/);
  for (const env of [{}, { YUI_VOZ_SEGUIDA: 'ativo' }, { YUI_VOZ_UNIFICADA: 'true' }]) assert.ok(!/a sós comigo/.test(voice.buildJoinMessage('Sala', true, env)));
  assert.ok(!/a sós comigo/.test(voice.buildJoinMessage('Sala', false, LIGADAS)), 'sem a fala ligada não há janela');
});

// ─────────────────────────────────────────────────────────────────
section('C. 1ª frase adiantada (YUI_VOZ_ADIANTAR)');

const deps = {
  isEnabled: () => true, isBanned: () => false, isBot: () => false, isRadioActive: () => false, isAiCallActive: () => true, isUserInSameVoice: () => true,
  canSpeakInChannel: () => true, containsForbidden: () => false, matchesTrigger: () => false, resolveName: () => null, isOpusAvailable: () => true,
};
/** O serviço de voz REAL com o provedor falso e uma fila que só registra. */
async function servico({ ligada = true, ocupada = false, depsExtra = {}, env = {}, aceitar = true } = {}) {
  await tts.shutdownTts();
  const s = { jobs: [], sinteses: [], logs: [], ocupada, timers: [] };
  const base = createFakeProvider({ name: 'fake' });
  const provedor = { ...base, synth: async (texto, o) => { s.sinteses.push({ texto, signal: o?.signal }); if (s.segurar) await s.segurar; if (s.falhar) throw Object.assign(new Error('x'), { code: 'HTTP_500' }); return base.synth(texto, o); } };
  const manager = {
    enqueue: (g, job) => { s.jobs.push(job); return aceitar ? { ok: true } : { ok: false, reason: 'queue-full' }; },
    algumaFalaEmCurso: () => s.ocupada, getStatus: () => ({ count: 0, guilds: [] }), disposeAll() {}, dispose: () => true, interrupt: () => false, isSpeaking: () => false,
    overlapsSpeech: () => false, noteHumanSpeaking() {}, warmup() {},
  };
  const logger = { info: (m) => s.logs.push(String(m)), warn: (m) => s.logs.push(String(m)), error: (m) => s.logs.push(String(m)), debug() {} };
  const timers = { setTimeout: (fn, ms) => { const h = { fn, ms, unref() {} }; s.timers.push(h); return h; }, clearTimeout: (h) => { s.timers = s.timers.filter((x) => x !== h); } };
  const r = await tts.initTts({ deps: { ...deps, ...depsExtra }, overrides: { providers: [provedor], manager, logger, timers,
    env: { YUI_TTS_ENABLED: 'true', YUI_TTS_USER_GAP_SECONDS: '0', ...(ligada ? { YUI_VOZ_ADIANTAR: 'ativo' } : {}), ...env } } });
  assert.equal(r.enabled, true);
  return s;
}
let n = 0;
const FRASE_1 = 'Hoje faz bastante sol em Cuiabá e a máxima chega perto dos trinta e oito graus.';
const FRASE_2 = 'Amanhã o tempo vira e deve chover forte do começo da tarde até a noite.';
/** Os prazos das adiantadas (o motor usa o mesmo relógio falso para os prazos dele). */
const prazos = (s) => s.timers.filter((h) => h.ms === 20_000);
const pedido = (extra = {}) => ({ guildId: 'g1', userId: `u${n}`, text: `${FRASE_1} ${FRASE_2}`, transcript: 'como está o tempo', sensitive: false, requestedAt: Date.now(), fromVoice: true, ...extra });

await test('a 1ª frase já sai pronta quando o texto é entregue: uma síntese só, sem tocar nada antes da hora', async () => {
  n += 1;
  const s = await servico();
  const p = pedido();
  assert.deepEqual(tts.adiantarFala(p), { ok: true, reason: 'adiantada' });
  await flush();
  assert.deepEqual(s.sinteses.map((x) => x.texto), [FRASE_1], 'só a 1ª frase');
  assert.equal(s.jobs.length, 0, 'adiantar nunca põe nada na fila de fala');
  const r = tts.speakVoiceReply(p);
  assert.equal(r.ok, true, r.reason);
  assert.equal(s.jobs.length, 1);
  assert.equal(s.jobs[0].texto, `${FRASE_1} ${FRASE_2}`);
  const sinal = new AbortController().signal;
  const pcm = await s.jobs[0].synth(0, sinal);
  assert.ok(Buffer.isBuffer(pcm) && pcm.length > 0);
  assert.equal(s.sinteses.length, 1, 'a 1ª frase não é gerada de novo');
  await s.jobs[0].synth(1, sinal);
  assert.equal(s.sinteses[1].texto, FRASE_2);
  s.jobs[0].onFinish({ reason: 'done', sentencesPlayed: 2, sentencesTotal: 2, firstSoundAt: Date.now() });
  assert.match(s.logs.at(-1), /motivo=done adiantada=\d+ms$/, 'o log mostra o ganho, sem texto');
  assert.equal(prazos(s).length, 0, 'o prazo da adiantada é desarmado');
});

await test('desligada (o padrão) não faz nada; a fala segue igual e o log não muda', async () => {
  n += 1;
  const s = await servico({ ligada: false });
  const p = pedido();
  assert.deepEqual(tts.adiantarFala(p), { ok: false, reason: 'desligado' });
  await flush();
  assert.equal(s.sinteses.length, 0);
  assert.equal(tts.speakVoiceReply(p).ok, true);
  await s.jobs[0].synth(0, new AbortController().signal);
  s.jobs[0].onFinish({ reason: 'done', sentencesPlayed: 1, sentencesTotal: 2, firstSoundAt: Date.now() });
  assert.ok(!/adiantada/.test(s.logs.join('\n')));
});

await test('a entrega falhou (ninguém chamou a fala): o áudio é jogado fora no prazo e a síntese é cancelada', async () => {
  n += 1;
  const s = await servico();
  let soltar;
  s.segurar = new Promise((r) => { soltar = r; });
  tts.adiantarFala(pedido());
  await flush();
  assert.equal(s.sinteses[0].signal.aborted, false);
  assert.equal(prazos(s).length, 1);
  prazos(s)[0].fn();
  assert.equal(s.sinteses[0].signal.aborted, true);
  soltar();
  await flush();
  assert.equal(s.jobs.length, 0);
});

await test('texto, público ou portão diferente na hora de falar: a adiantada não é usada', async () => {
  n += 1;
  const s = await servico();
  tts.adiantarFala(pedido());
  await flush();
  assert.equal(tts.speakVoiceReply(pedido({ text: 'Mudei de ideia: hoje chove.' })).ok, true);
  await s.jobs[0].synth(0, new AbortController().signal);
  assert.equal(s.sinteses[1].texto, 'Mudei de ideia: hoje chove.');
  // Mesmo número de frases, uma palavra trocada: também não serve.
  n += 1;
  const s3 = await servico();
  tts.adiantarFala(pedido());
  await flush();
  const trocada = FRASE_2.replace('chover', 'nevar');
  assert.equal(tts.speakVoiceReply(pedido({ text: `${FRASE_1} ${trocada}` })).ok, true);
  assert.equal(s3.jobs[0].texto, `${FRASE_1} ${trocada}`);
  await s3.jobs[0].synth(0, new AbortController().signal);
  await s3.jobs[0].synth(1, new AbortController().signal);
  assert.deepEqual(s3.sinteses.map((x) => x.texto), [FRASE_1, FRASE_1, trocada], 'gera tudo de novo, do texto entregue');
  n += 1;
  let naCall = true;
  const s2 = await servico({ depsExtra: { isUserInSameVoice: () => naCall } });
  let soltar;
  s2.segurar = new Promise((r) => { soltar = r; });
  tts.adiantarFala(pedido());
  await flush();
  naCall = false; // saiu da call enquanto o texto era entregue
  assert.equal(tts.speakVoiceReply(pedido()).reason, 'user-not-in-call');
  assert.equal(s2.sinteses[0].signal.aborted, true);
  assert.equal(s2.jobs.length, 0);
  soltar();
  await flush();
});

await test('turno privado: o portão de audiência que vale é o da hora de falar, frase a frase', async () => {
  n += 1;
  const s = await servico();
  tts.adiantarFala(pedido());
  await flush();
  let sozinho = true;
  assert.equal(tts.speakVoiceReply(pedido({ audienciaOk: () => sozinho })).ok, true);
  assert.equal(s.sinteses.length, 1, 'a adiantada foi aproveitada');
  assert.equal(s.jobs[0].canSpeak(0), true);
  sozinho = false;
  assert.equal(s.jobs[0].canSpeak(0), false, 'alguém entrou: o áudio já pronto não toca');
});

await test('interromper a fala cancela também a síntese que tinha sido adiantada; fila cheia idem', async () => {
  n += 1;
  const s = await servico();
  let soltar;
  s.segurar = new Promise((r) => { soltar = r; });
  tts.adiantarFala(pedido());
  await flush();
  tts.speakVoiceReply(pedido());
  const ctl = new AbortController();
  const espera = s.jobs[0].synth(0, ctl.signal).catch((e) => e?.code || e?.name);
  ctl.abort();
  assert.equal(s.sinteses[0].signal.aborted, true);
  soltar();
  await espera;
  n += 1;
  const cheia = await servico({ aceitar: false });
  cheia.segurar = new Promise((r) => { soltar = r; });
  tts.adiantarFala(pedido());
  await flush();
  assert.equal(tts.speakVoiceReply(pedido()).reason, 'queue-full');
  assert.equal(cheia.sinteses[0].signal.aborted, true);
  soltar();
  await flush();
});

await test('não adianta com outra fala em curso, com o pedido recusado nem com a voz desligada; nunca lança', async () => {
  n += 1;
  const s = await servico({ ocupada: true });
  assert.equal(tts.adiantarFala(pedido()).reason, 'fala-em-curso');
  s.ocupada = false;
  assert.equal(tts.adiantarFala(pedido({ sensitive: true })).reason, 'sensitive');
  assert.equal(tts.adiantarFala(pedido({ fromVoice: false })).reason, 'not-voice');
  assert.equal(tts.adiantarFala(pedido({ transcript: '' })).reason, 'no-transcript');
  assert.equal(tts.adiantarFala(null).ok, false);
  await flush();
  assert.equal(s.sinteses.length, 0);
  assert.ok(!s.logs.some((l) => /Sem fala/.test(l)), 'recusar o adiantamento não polui o log (a fala de verdade registra)');
  await tts.shutdownTts();
  assert.equal(tts.adiantarFala(pedido()).reason, 'tts-off');
  assert.equal(tts.ultimaFala('g1'), null);
  assert.equal(tts.esquecerUltimaFala('g1'), false);
});

await test('a síntese adiantada falhou: a resposta fica só no texto, como hoje, sem rejeição solta', async () => {
  n += 1;
  const s = await servico();
  s.falhar = true;
  tts.adiantarFala(pedido());
  await flush();
  assert.equal(tts.speakVoiceReply(pedido()).ok, true);
  assert.equal(await s.jobs[0].synth(0, new AbortController().signal), null);
});

await test('desligar a voz joga fora o que estava adiantado', async () => {
  n += 1;
  const s = await servico();
  let soltar;
  s.segurar = new Promise((r) => { soltar = r; });
  tts.adiantarFala(pedido());
  await flush();
  await tts.shutdownTts();
  assert.equal(s.sinteses[0].signal.aborted, true);
  assert.equal(prazos(s).length, 0);
  soltar();
  await flush();
});

await test('fontes: no llmHandler a síntese só é adiantada DEPOIS da última porta e ANTES da entrega; a fala segue presa à entrega confirmada', () => {
  const src = source('src/handlers/llmHandler.js');
  const entrega = src.indexOf('} else sentMessage = await unifiedReply(processedResponse);');
  const adianta = src.indexOf('if (voiceSpeak && !falada) adiantarFala({');
  const porta = src.lastIndexOf('if (await portaDeEntregaVoz()) return;', entrega);
  const gancho = src.indexOf('if (voiceSpeak && !falada && delivery.ok && sentMessage) {');
  assert.ok(porta > 0 && adianta > porta && entrega > adianta && gancho > entrega);
  assert.equal((src.match(/adiantarFala\(/g) || []).length, 1);
  for (const rel of ['src/handlers/conversaSeguida.js']) {
    const puro = source(rel);
    assert.deepEqual(puro.match(/from '[^']+'/g), ["from '../services/tts/policy.js'"], 'regras puras: só a normalização de texto');
    assert.ok(!/Date\.now|performance|console\.|logger/.test(puro));
  }
});

// ─────────────────────────────────────────────────────────────────
section('D. De ponta a ponta: a fala dela pelo gerenciador de verdade, a da pessoa pela captura de verdade');

await test('ela responde, a pessoa continua sem o nome, interrompe com outro pedido e encerra com "chega"; o eco dela nunca vira pedido', async () => {
  let agora = 1_000_000;
  let timers = [];
  const relogio = { setTimeout: (fn, ms) => { const h = { fn, em: agora + ms, unref() {} }; timers.push(h); return h; }, clearTimeout: (h) => { timers = timers.filter((x) => x !== h); } };
  const passar = async (ms) => {
    const alvo = agora + ms;
    for (;;) {
      const t = timers.filter((x) => x.em <= alvo).sort((x, y) => x.em - y.em)[0];
      if (!t) break;
      timers = timers.filter((x) => x !== t);
      agora = Math.max(agora, t.em);
      t.fn();
      await flush();
    }
    agora = alvo;
    await flush();
  };
  const player = Object.assign(new EventEmitter(), { state: { status: 'idle' },
    play(resource) { const antes = player.state; player.state = { status: 'playing', resource }; player.emit('playing', antes, player.state); },
    stop() { const antes = player.state; if (antes.status === 'idle') return false; player.state = { status: 'idle' }; player.emit('idle', antes, player.state); return true; } });
  const conn = Object.assign(new EventEmitter(), { state: { status: 'ready', networking: { state: {} } }, subscribe(p) { conn.state.subscription = { player: p, unsubscribe() {} }; return conn.state.subscription; } });
  const quieto = { info() {}, warn() {}, error() {}, debug() {} };
  const { createSpeakerManager } = await import(fileUrl('src/services/tts/output.js'));
  const manager = createSpeakerManager({
    getConnection: () => conn, createPlayer: () => player, createResource: (readable) => ({ readable, playStream: new EventEmitter() }), entersState: async () => {},
    voiceLib: { AudioPlayerStatus: { Idle: 'idle', Buffering: 'buffering', Playing: 'playing', AutoPaused: 'autopaused', Paused: 'paused' },
      VoiceConnectionStatus: { Ready: 'ready', Disconnected: 'disconnected', Destroyed: 'destroyed', Signalling: 'signalling', Connecting: 'connecting' },
      StreamType: { Raw: 'raw' }, NoSubscriberBehavior: { Pause: 'pause' } },
    logger: quieto, config: { queueMax: 3, staleSeconds: 30, maxSeconds: 25, bargeIn: true, bargeInMs: 800, echoGuardMs: 1500 }, now: () => agora, timers: relogio,
    readableFromPcm: (pcm) => ({ pcm, destroy() {} }),
  });
  await tts.shutdownTts();
  const r = await tts.initTts({ deps, overrides: { providers: [createFakeProvider({ name: 'fake' })], manager, logger: quieto, now: () => agora, timers: relogio, env: { YUI_TTS_ENABLED: 'true' } } }); // com os limites de fala de verdade (6 s entre falas da mesma pessoa)
  assert.equal(r.enabled, true);
  const responder = async (texto) => {
    const s = tts.speakVoiceReply({ guildId: GUILD, userId: DONO, text: texto, transcript: 'um pedido qualquer', sensitive: false, requestedAt: agora, fromVoice: true });
    assert.equal(s.ok, true, s.reason);
    await flush(20);
    assert.equal(player.state.status, 'playing');
  };
  const w = chamada({ real: true });
  const falar = async (inicio, texto) => { w.agora = agora; w.clock.t = agora; await w.falar(DONO, inicio, texto); w.pedidos.at(-1)?.msg?.reply('🧠 **Processando...**'); };

  // 1. Ela responde até o fim; a pessoa emenda 0,4 s depois, sem dizer "Yui".
  await responder('A capital da Austrália é Camberra, escolhida para resolver a disputa entre Sydney e Melbourne.');
  assert.equal(tts.ultimaFala(GUILD), null, 'ainda falando');
  await passar(4000);
  for (let i = 0; i < 5 && player.state.status === 'playing'; i += 1) { player.stop(); await flush(20); } // as frases acabam, uma a uma
  assert.equal(tts.ultimaFala(GUILD)?.motivo, 'done');
  let comeco = agora + 400;
  await passar(400 + 1500 + 1200);
  await falar(comeco, 'E a da Nova Zelândia?');
  assert.equal(w.pedidos.length, 1);
  assert.equal(w.pedidos[0].prompt, 'E a da Nova Zelândia?');
  assert.equal(tts.ultimaFala(GUILD), null, 'a janela foi gasta');

  // 2. Ela responde e a pessoa a interrompe falando por cima.
  await passar(8000);
  await responder('A capital da Nova Zelândia é Wellington, que fica na ponta sul da Ilha Norte e é a sede do governo.');
  await passar(2000);
  comeco = agora;
  tts.noteHumanSpeaking(GUILD, DONO, true);
  await passar(1800);
  tts.noteHumanSpeaking(GUILD, DONO, false);
  assert.equal(player.state.status, 'idle', 'ela se calou');
  assert.equal(tts.ultimaFala(GUILD).motivo, 'barge-in');
  await passar(1200);
  await falar(comeco, 'Não, eu perguntei do Brasil.');
  assert.equal(w.pedidos.length, 2);
  assert.equal(w.pedidos[1].prompt, 'Não, eu perguntei do Brasil.');

  // 3. Com alto-falante: o "por cima" era o eco da voz dela. Nada acontece, e a janela continua; "chega" a encerra.
  // Só 5,5 s depois de a fala cortada começar: a resposta a quem interrompeu é FALADA, sem esperar o intervalo entre falas.
  await passar(500);
  await responder('A capital do Brasil é Brasília, inaugurada em mil novecentos e sessenta por Juscelino Kubitschek.');
  await passar(500);
  comeco = agora;
  tts.noteHumanSpeaking(GUILD, DONO, true);
  await passar(1500);
  tts.noteHumanSpeaking(GUILD, DONO, false);
  await passar(1200);
  await falar(comeco, 'a capital do Brasil é Brasília, inaugurada em');
  assert.equal(w.pedidos.length, 2, 'eco');
  assert.ok(tts.ultimaFala(GUILD));
  comeco = agora + 500;
  await passar(2000);
  await falar(comeco, 'Chega, obrigado.');
  assert.deepEqual(w.paradas, ['user-stop']);
  assert.equal(tts.ultimaFala(GUILD), null);
  comeco = agora + 300;
  await passar(2000);
  await falar(comeco, 'e o Chile?');
  assert.equal(w.pedidos.length, 2, 'conversa encerrada: volta a precisar do nome');
});

await test('nenhuma rejeição escapou', async () => {
  await flush();
  assert.deepEqual(escaped, []);
});

await tts.shutdownTts();
console.log(`\n${passed} passaram, ${failed} falharam.`);
process.chdir(os.tmpdir());
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temporário do sistema */ }
process.exit(failed ? 1 : 0);
