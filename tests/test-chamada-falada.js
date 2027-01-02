// Chamada de voz falada (YUI_VOZ_UNIFICADA): ela sai quando pedem falando, não repete por escrito o que falou, e o que ela diz que mandou por escrito vai de verdade.
// Sem rede, sem Discord e sem IA: o cérebro é um dublê, a fala é a de verdade com a fila trocada por um dublê, bancos e logs numa pasta temporária.
// Execução: node tests/test-chamada-falada.js   (script: test:chamadafalada)
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import dns from 'node:dns';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const fileUrl = (rel) => pathToFileURL(path.join(repoRoot, rel)).href;
const source = (rel) => fs.readFileSync(path.join(repoRoot, rel), 'utf8').replace(/\r\n/g, '\n');

// ── Ambiente isolado ──
const OWNER = '111111111111';
const GUEST = '222222222222';
const GUILD = '900000000000001';
const VC = '900000000000002';
const TC = '900000000000003';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-chamadafalada-'));
Object.assign(process.env, {
  DATABASE_DIR: tmp,
  YUI_OWNER_ID: OWNER,
  YUI_MEMORY_ENABLED: 'false',
  YUI_ALERTS: 'false',
  YUI_GATEWAY_IN_CHAIN: 'false',
  YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'),
  LOG_LEVEL: 'error',
});
for (const k of ['YUI_VOICE_TOOLS', 'YUI_VOZ_UNIFICADA', 'YUI_VOZ_GOOGLE', 'YUI_VOZ_TOOLS', 'YUI_VOZ_PRAZO_S', 'YUI_TTS_ENABLED', 'GEMINI_API_KEY', 'GROQ_API_KEY',
  'HF_TOKEN', 'AI_API_KEY', 'AI_BASE_URL', 'LOCAL_LLM_URL']) delete process.env[k];
process.chdir(tmp);
globalThis.fetch = async () => { throw new Error('rede bloqueada no teste'); };
net.Socket.prototype.connect = function blocked() { throw new Error('rede bloqueada no teste'); };
dns.promises.lookup = async () => { const e = new Error('ENOTFOUND (teste)'); e.code = 'ENOTFOUND'; throw e; };
dns.lookup = (host, opts, cb) => { const e = new Error('ENOTFOUND (teste)'); e.code = 'ENOTFOUND'; (typeof opts === 'function' ? opts : cb)(e); };
const { default: axios } = await import('axios');
const netCalls = [];
axios.get = async (url) => { netCalls.push(String(url)); throw new Error('offline (teste)'); };
axios.post = async (url) => { netCalls.push(String(url)); throw new Error('offline (teste)'); };

let passed = 0;
let failed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok  ${name}`); } catch (err) { failed += 1; failures.push(name); console.log(`  FALHA  ${name}\n      ${err?.stack || err}`); }
}
const section = (t) => console.log(`\n${t}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 8000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(15); } return fn(); }
/** Liga/desliga a chave no processo (o llmHandler e o matchesTrigger leem process.env). */
async function comChave(valor, fn, extra = {}) {
  const antes = { ...process.env };
  if (valor === null) delete process.env.YUI_VOZ_UNIFICADA; else process.env.YUI_VOZ_UNIFICADA = valor;
  Object.assign(process.env, extra);
  try { return await fn(); } finally {
    for (const k of ['YUI_VOZ_UNIFICADA', ...Object.keys(extra)]) { if (k in antes) process.env[k] = antes[k]; else delete process.env[k]; }
  }
}

// ── Módulos ──
const aud = await import(fileUrl('src/handlers/audienciaVoz.js'));
const voice = await import(fileUrl('src/handlers/voiceHandler.js'));
const llm = await import(fileUrl('src/handlers/llmHandler.js'));
const turno = await import(fileUrl('src/discord/turnoCerebro.js'));
const tts = await import(fileUrl('src/services/tts/index.js'));
const { createFakeProvider } = await import(fileUrl('src/services/tts/providers/fake.js'));
const regras = await import(fileUrl('src/handlers/chamadaFalada.js'));
const entrega = await import(fileUrl('src/handlers/entregaFalada.js'));

// TTS de verdade com provedor falso: só para provar que a fala NÃO sai quando não deve.
const spoken = [];
let terminaFala = null; // o que fazer com a fala que entrou na fila (null = ela nunca acaba)
await tts.initTts({
  deps: { isEnabled: () => true, isBanned: () => false, isBot: () => false, isRadioActive: () => false, isAiCallActive: () => true, isUserInSameVoice: () => true,
    canSpeakInChannel: () => true, containsForbidden: () => false, matchesTrigger: () => false, resolveName: () => null, isOpusAvailable: () => true },
  overrides: {
    providers: [createFakeProvider({ name: 'fake' })],
    manager: { enqueue(g, job) { spoken.push(job); terminaFala?.(job); return { ok: true }; }, interrupt: () => false, dispose: () => false, disposeAll() {}, isSpeaking: () => false, overlapsSpeech: () => false,
      noteHumanSpeaking() {}, warmup() {}, getStatus: () => ({ count: 0, guilds: [] }) },
    config: { userGapSeconds: 0, userPerMin: 60, guildPerMin: 120, globalPerMin: 240, guildSecondsPer10Min: 1200 },
    logger: { info() {}, warn() {}, error() {}, debug() {} },
  },
});

// ── Dublês de Discord ──
const member = (id, { bot = false, selfMute = false, selfDeaf = false } = {}) => ({ id, user: { id, bot, username: `u${id}`, tag: `u${id}#1` }, voice: { selfMute, selfDeaf, serverMute: false } });
function mundo(membros, { noCache = false } = {}) {
  const map = new Map(membros.map((m) => [m.id, m]));
  const canal = { log: [], dms: [], dmFalha: false };
  const textChannel = {
    id: TC, name: 'geral', guild: { id: GUILD, name: 'Servidor' },
    send: async (p) => {
      const content = typeof p === 'string' ? p : (p?.content ?? '');
      canal.log.push({ kind: 'send', content, embeds: p?.embeds });
      const msg = { id: `m${canal.log.length}`, channel: textChannel, async edit(e) { canal.log.push({ kind: 'edit', content: e?.content ?? '', embeds: e?.embeds }); return msg; }, async delete() { canal.log.push({ kind: 'delete' }); } };
      return msg;
    },
  };
  const voiceChannel = { id: VC, guild: { id: GUILD }, members: map };
  const client = {
    channels: { cache: { get: (id) => (id === VC ? (noCache ? undefined : voiceChannel) : id === TC ? textChannel : undefined) } },
    guilds: { cache: { get: () => ({ members: { cache: map } }) } },
    users: { fetch: async (id) => ({ send: async (p) => { if (canal.dmFalha) throw new Error('DMs fechadas'); canal.dms.push({ id, content: p?.content ?? '', embeds: p?.embeds }); return { id: `dm${canal.dms.length}` }; } }) },
  };
  const state = { guildId: GUILD, voiceChannelId: VC, textChannelId: TC };
  const textoDoCanal = () => canal.log.map((l) => l.content ?? '').join('\n');
  return { map, client, state, canal, voiceChannel, textoDoCanal };
}

// ═══════════════════════════════════════════════════════════════════════
section('A. Regras puras: sair');
const todas = (lista, fn, esperado, nome) => { for (const s of lista) assert.equal(fn(s), esperado, `${nome}: "${s}"`); };
await test('pedido para sair com o lugar dito vale para qualquer pessoa da chamada', () => {
  todas(['sai da call', 'pode sair da chamada', 'Pode sair da chamada, por favor.', 'encerra a chamada', 'Encerre a call agora.', 'você pode sair da chamada?', 'pode sair da call já', 'desliga a chamada',
    'sai da chamada aí', 'ok, pode encerrar a ligação', 'tá bom, pode sair da chamada então', 'não, pode sair da chamada', 'quero que você saia da chamada', 'sai do canal de voz', 'pode desconectar da chamada',
    'finaliza a chamada', 'obrigado, pode sair da chamada', 'vaza da call', 'desconecta do canal', 'fecha a call', 'você pode se retirar da chamada?', 'encerra a conversa', 'Sai da call, por favor, obrigado.'],
  (s) => regras.pedidoDeSaida(s, { sozinho: false }), true, 'sai');
  todas(['não sai da chamada', 'não precisa sair da chamada', 'como eu saio da chamada?', 'quando a reunião acabar, sai da chamada', 'daqui a 10 minutos sai da chamada', 'você consegue sair da chamada sozinha?',
    'quem saiu da chamada?', 'ele pode sair da chamada?', 'desliga a luz', 'encerra o assunto', 'tchau', 'até mais', 'pode desligar', 'desliga', 'fecha a porta da sala', 'termina a conversa do whatsapp',
    'sai do canal do youtube', 'não encerra a chamada', 'se eu dormir, sai da chamada', 'fecha a conversa do navegador', 'manda o Pedro sair da chamada'],
  (s) => regras.pedidoDeSaida(s, { sozinho: false }), false, 'não sai');
});
await test('a sós com ela, a despedida e "pode desligar" bastam; o resto continua conversa', () => {
  todas(['tchau', 'até mais', 'pode desligar', 'pode ir embora', 'desliga', 'sai', 'valeu, até amanhã', 'boa noite, até amanhã', 'vou dormir, tchau', 'Era só isso, pode desligar.', 'beleza, falou, até mais', 'pode encerrar', 'fui'],
    (s) => regras.pedidoDeSaida(s, { sozinho: true }), true, 'a sós');
  todas(['desliga a tomada', 'boa noite', 'obrigado', 'valeu', 'vou sair para comprar pão, me lembra de levar a chave', 'tchau é uma palavra de que língua?', 'até amanhã eu preciso do relatório',
    'pode sair o resultado hoje?', 'sai mais barato?', 'sai que horas o jogo?'], (s) => regras.pedidoDeSaida(s, { sozinho: true }), false, 'a sós, conversa');
  assert.equal(regras.pedidoDeSaida('desliga', { sozinho: true, comNome: false }), false, 'o verbo seco sem o nome pode ser com outra pessoa da casa');
});
await test('sem o nome: "tchau" solto só vale depois de ela se despedir ou oferecer sair; "sim" só responde à oferta', () => {
  const sem = (t, falado, soReacao) => regras.pedidoDeSaidaSemNome(t, { falado, soReacao });
  assert.equal(sem('Tchau.', 'Agora são três da tarde.', true), false, 'é o que o STT inventa em cima de ruído');
  assert.equal(sem('Tchau.', 'Até mais! Qualquer coisa é só chamar.', true), true);
  assert.equal(sem('pode sair da chamada', 'Agora são três da tarde.', false), true, 'pedido claro vale sempre');
  assert.equal(sem('sim', 'Quer que eu desligue a chamada?', true), true);
  assert.equal(sem('sim', 'Quer que eu toque outra?', true), false);
  assert.equal(regras.aceitouSair('não', 'Quer que eu desligue a chamada?'), false);
});
await test('"sim" a uma pergunta sobre outra coisa não a tira da chamada, nem "tchau" depois de uma fala que só parece despedida', () => {
  for (const [falado, t] of [['Quer que eu encerre a lista por aqui?', 'Pode sim.'], ['Você quer sair pra caminhar ou prefere uma série?', 'Quero.'],
    ['Quer que eu explique como desligar o computador pelo atalho?', 'Quero sim.'], ['Quer saber quando o jogo vai sair?', 'Sim.']]) assert.equal(regras.aceitouSair(t, falado), false, falado);
  for (const [falado, t] of [['Posso desligar a chamada?', 'Pode sim.'], ['Quer que eu saia?', 'Sim.'], ['Quer que eu encerre a chamada agora?', 'Pode.']]) assert.equal(regras.aceitouSair(t, falado), true, falado);
  for (const falado of ['Boa noite! Como foi o seu dia?', 'Para desligar o computador, clique em iniciar.', 'O filme encerra a trilogia muito bem.', 'Em japonês, tchau é sayonara.', 'O jogo chega até mais ou menos o fim do ano.']) {
    assert.equal(regras.pedidoDeSaidaSemNome('Tchau.', { falado, soReacao: true }), false, falado);
  }
});
await test('"pode encerrar" depois de ela perguntar de outra coisa fica para a IA; a marca dela vale, a regra por código não', () => {
  for (const [falado, t] of [['Quer que eu encerre o cronômetro?', 'pode encerrar'], ['A lista tem três itens. Posso finalizar?', 'pode finalizar'], ['Já montei o treino. Posso encerrar?', 'sim'],
    ['O cachorro está latindo, posso deixar ele sair?', 'pode sair'], ['O alarme tocou. Quer que eu desligue?', 'pode desligar']]) {
    assert.equal(regras.pedidoDeSaidaSemNome(t, { falado, soReacao: t === 'sim' }), false, falado);
    assert.equal(regras.pedidoDeSaida(t, { sozinho: true, falado }), false, `com o nome: ${falado}`);
  }
  assert.equal(regras.provaDeSaida('Quero.', { falado: 'Quer que eu tente desligar agora?' }), true, 'a IA tem a conversa inteira: a marca dela vale');
  assert.equal(regras.pedidoDeSaidaSemNome('pode sair da chamada', { falado: 'Quer mais alguma coisa?' }), true);
  assert.equal(regras.pedidoDeSaidaSemNome('não, tchau', { falado: 'Quer mais alguma coisa?' }), true);
});
await test('falar de sair não é pedir: pergunta não prova nada, e a explicação dela não vira despedida', () => {
  todas(['como aviso meu chefe que vou sair mais cedo?', 'como se diz estou saindo em inglês?', 'a que horas eu tenho que sair pro aeroporto?', 'como desligo o computador pelo teclado?'],
    (s) => regras.provaDeSaida(s, { sozinho: true }), false, 'pergunta');
  todas(['Pode dizer assim: hoje vou sair mais cedo, tudo bem.', 'Eu vou sair umas três horas antes.', 'Aperta vou desligar, e dá Enter.', 'Você pode falar estou saindo agora.'], regras.afirmaSaida, false, 'explicação');
  todas(['que dia é a prova? depois pode sair da chamada', 'quero que caia fora da chamada', 'pode cair fora da call'], (s) => regras.provaDeSaida(s, {}), true, 'pediu');
});
await test('a marca [SAIR] da IA só vale com prova na fala da pessoa', () => {
  assert.equal(regras.provaDeSaida('acho que já deu, pode desligar isso aí', {}), true);
  assert.equal(regras.provaDeSaida('vou dormir agora, amanhã a gente continua', { sozinho: true }), true);
  assert.equal(regras.provaDeSaida('vou dormir agora, amanhã a gente continua', { sozinho: false }), false, 'com mais gente a despedida de um não a tira da chamada');
  assert.equal(regras.provaDeSaida('que horas são?', { sozinho: true }), false);
  for (const t of ['já pode ir', 'pode ir descansar', 'pode se retirar']) assert.equal(regras.provaDeSaida(t, {}), true, t);
  assert.equal(regras.provaDeSaida('não desliga não', { sozinho: true }), false);
});
await test('ela disse que está saindo? (e a frase é tirada quando ninguém pediu)', () => {
  todas(['Até logo, vou encerrar por aqui. Qualquer coisa é só chamar', 'Pronto, encerrando a chamada agora. Até mais!', 'Estou saindo da chamada.', 'Saí da chamada.', 'Vou desligar. Tchau!'], regras.afirmaSaida, true, 'afirma');
  todas(['Quer que eu tente desligar agora?', 'Não vou sair da chamada.', 'Ela saiu da chamada.', 'O filme está saindo do cinema.', 'Vou desligar a luz.', 'Estou encerrando o relatório.', 'Vou sair do tema.'], regras.afirmaSaida, false, 'não afirma');
  assert.equal(regras.semAfirmarSaida('Pronto, encerrando a chamada agora. São três horas.'), 'São três horas.');
  assert.equal(regras.semAfirmarSaida('Vou desligar.'), regras.FALA_CONTINUO);
});
await test('sairDepoisDeFalar: sai uma vez só, pelo fim da fala, pela recusa do TTS ou pelo prazo', async () => {
  const roda = async (falar, extra = {}) => { const saidas = []; const r = await regras.sairDepoisDeFalar({ falar, sair: async (ouviu) => { saidas.push(ouviu); return true; }, esperaMs: 40, ...extra }); await sleep(60); return { r, saidas }; };
  assert.deepEqual(await roda((fim) => { setTimeout(() => { fim({ reason: 'done', sentencesPlayed: 1 }); fim({ reason: 'done', sentencesPlayed: 1 }); }, 5); return { ok: true }; }), { r: true, saidas: [true] });
  assert.deepEqual((await roda(() => ({ ok: false }))).saidas, [false], 'o TTS recusou: sai e avisa por escrito');
  assert.deepEqual((await roda(() => { throw new Error('x'); })).saidas, [false]);
  assert.deepEqual((await roda(() => ({ ok: true }))).saidas, [true], 'o fim nunca chegou: sai pelo prazo');
  assert.deepEqual((await roda((fim) => { fim({ reason: 'synth-failed', sentencesPlayed: 0 }); return { ok: true }; })).saidas, [false], 'ninguém ouviu a despedida');
});

section('B. Regras puras: por escrito');
await test('promessa de mandar por escrito (e o que só parece)', () => {
  todas(['O plano está no chat para você conferir.', 'Desculpa, confundi as coisas. O plano está lá no chat do Discord.', 'O resto está no chat.', 'Te mandei os detalhes por escrito.', 'Vou escrever no chat pra você.',
    'Pronto, tá no seu privado.', 'Já tá lá no chat.', 'Segue no chat.', 'Vai chegar na sua DM.', 'Não se preocupa, vou mandar no chat.', 'Deixei tudo na sua DM.', 'Dá uma olhada no chat que eu coloquei lá.', 'Mandei por mensagem.', 'Te mando no privado.'], regras.prometeuEscrever, true, 'promessa');
  todas(['Isso eu só faço pelo chat de texto.', 'Me pergunta na DM que eu confiro.', 'Não consigo mandar por escrito.', 'Quer que eu mande por escrito?', 'Você mandou isso no chat ontem.', 'Agora são três da tarde.',
    'Seu amigo tá no Discord.', 'Isso está no texto da lei.', 'Mandei a mensagem pra Maria no privado.', 'Enviei o convite pro grupo, está no chat.', 'Mandei um e-mail pro João e mandei o resumo no chat.', 'Se quiser, eu te mando por escrito.', 'O jogo está no canal quatro.', 'Ele fica no canal da Globo.', 'O canal do Nilo fica no Egito.'], regras.prometeuEscrever, false, 'não é promessa');
});
await test('a pessoa pediu por escrito', () => {
  todas(['joga no chat', 'anota isso na minha DM', 'não precisa falar, manda no chat', 'quero que você me mande por escrito', 'pode mandar pra mim no privado?', 'me manda no chat', 'escreve isso na minha DM', 'quero o plano por escrito', 'manda por escrito', 'me passa a receita por mensagem', 'coloca a lista no chat'], regras.pediuPorEscrito, true, 'pediu');
  todas(['como bota bot no discord', 'quero entrar no discord', 'quero terminar com ela por mensagem', 'preciso responder o cliente por mensagem', 'ele manda mensagem no privado, o que eu faço?', 'não manda no chat', 'o que eu escrevi no chat?', 'manda uma mensagem para a Ana', 'que horas são?', 'manda no chat do pessoal da faculdade um oi', 'manda mensagem no whatsapp pra ele'], regras.pediuPorEscrito, false, 'não pediu');
});
await test('marcas: lidas, tiradas da fala e do texto', () => {
  assert.deepEqual(regras.lerResposta('Montei um plano de três dias. [ESCREVER]'), { fala: 'Montei um plano de três dias.', escrito: '', pedeEscrito: true, sair: false });
  assert.deepEqual(regras.lerResposta('Até mais! **[sair]**'), { fala: 'Até mais!', escrito: '', pedeEscrito: false, sair: true });
  const junto = regras.lerResposta('Montei. [ESCREVER]\n- a\n- b\n-# 🔎 Search');
  assert.equal(junto.fala, 'Montei.');
  assert.equal(junto.escrito, '- a\n- b');
  assert.equal(regras.lerResposta('Sem marca nenhuma.  Igual.').fala, 'Sem marca nenhuma.  Igual.', 'sem marca o texto não é tocado');
  assert.equal(regras.semMarcas('Montei. [ESCREVER]\n- a\n- b [SAIR]'), 'Montei.\n\n- a\n- b');
  assert.deepEqual(regras.limparEscrito(' NADA. '), { texto: '', nada: true });
  assert.deepEqual(regras.limparEscrito(''), { texto: '', nada: false });
  assert.deepEqual(regras.limparEscrito('O plano está no chat.'), { texto: '', nada: false }, 'outra promessa não é o conteúdo');
  assert.equal(regras.limparEscrito('1. Acordar\n2. Café [ESCREVER]').texto, '1. Acordar\n2. Café');
});
await test('o fim da fala: quem calou ela de propósito não recebe o texto; quem ficou sem ouvir recebe', () => {
  const p = regras.precisaEscrever;
  assert.equal(p({ reason: 'done', sentencesPlayed: 2, sentencesTotal: 2 }), false);
  assert.equal(p({ reason: 'done', sentencesPlayed: 1, sentencesTotal: 2 }), true);
  assert.equal(p({ reason: 'done', sentencesPlayed: 2, sentencesTotal: 2, cortou: true }), true);
  assert.equal(p({ reason: 'synth-failed', sentencesPlayed: 0, sentencesTotal: 2 }), true);
  for (const r of ['barge-in', 'user-stop', 'disposed', 'radio-active']) assert.equal(p({ reason: r, sentencesPlayed: 0, sentencesTotal: 2 }), false, r);
  assert.equal(p({ reason: 'synth-failed' }, { naCall: false }), false, 'saiu da chamada');
});

section('C. O nome no fim da frase');
await test('"que horas são, Yui?" é pedido falado; falar DELA não é', async () => {
  await comChave('true', () => {
    const le = (t) => voice.parseVoiceTranscriptUnificado(t);
    assert.deepEqual([le('Que horas são, Yui?').prompt, le('Que horas são, Yui?').speakable], ['Que horas são?', true]);
    assert.equal(le('Pode sair da chamada, Yui.').prompt, 'Pode sair da chamada');
    assert.equal(le('Eu estava falando da Yui.').speakable, false);
    assert.equal(le('Você já conhece a Yui?').prompt, 'Olá Yui', 'como antes');
    assert.equal(le('Yui.').prompt, 'Olá Yui', 'só o nome, como antes');
    assert.equal(le('Yui, que horas são?').prompt, 'que horas são?', 'o nome na frente, como antes');
  });
});

// ═══════════════════════════════════════════════════════════════════════
section('D. Entrega falada (com dublês)');
function bancada({ privado = true, recusa = null, modo = 'full', gera = '', podeSair = true, sozinho = true, falado = '', naCall = true, transcript = 'oi', passa = true, falar: falarDaqui = null } = {}) {
  const r = { falas: [], dms: [], canal: [], fixas: [], base: [], gerados: [], saidas: [], soltas: 0, fim: null };
  const audCtl = { nivel: () => (privado ? 'privado' : 'publico'), audienciaOk: () => true, portaoDoEnvio: async (avisar) => { if (!passa) await avisar(aud.FRASE_MUDOU_CALL); return passa; },
    enviarPrivado: async (p) => { r.dms.push(p.content); return { id: `dm${r.dms.length}` }; } };
  const falar = (p) => { if (falarDaqui) return falarDaqui(p); if (recusa) return { ok: false, reason: recusa }; r.falas.push(p); return { ok: true, mode: modo }; };
  const base = async (...a) => { r.base.push(a); base.lastDelivery = { ok: true, mode: 'single' }; return { id: 'b' }; };
  const e = entrega.criarEntregaFalada({ guildId: GUILD, userId: OWNER, audCtl, base, falar, soltar: () => { r.soltas += 1; }, transcript, requestedAt: 1,
    interaction: { replyFixo: (t) => { r.fixas.push(t); }, channel: { send: async (p) => { r.canal.push(p.content); return { id: 'c' }; } } },
    gerar: async (p) => { r.gerados.push(p); return gera; },
    chamada: { falado, naCall: () => naCall, sozinho: () => sozinho, podeSair: () => podeSair, sair: (f) => new Promise((ok) => { const res = f(() => ok()); r.saidas.push(res.ok); if (!res.ok) ok(); }) } });
  r.ditas = () => r.falas.map((f) => f.text);
  return { e, r };
}
const escritos = (r) => [...r.dms, ...r.canal, ...r.fixas];
await test('resposta comum: falada uma vez e nada por escrito; o histórico fica com a fala', async () => {
  const { e, r } = bancada();
  const d = await e.responder('São três da tarde.');
  assert.deepEqual(r.ditas(), ['São três da tarde.']);
  assert.equal(r.falas[0].semPlateia, true, 'a sós: nada de anti-papagaio');
  r.falas[0].aoTerminar({ reason: 'done', sentencesPlayed: 1, sentencesTotal: 1 });
  await sleep(5);
  assert.deepEqual(escritos(r), []);
  assert.equal(d.registro, 'São três da tarde.');
  assert.ok(d.mensagem);
  assert.equal(e.reply.lastDelivery.ok, true);
  assert.equal(r.gerados.length, 0, 'nenhuma chamada a mais à IA');
});
await test('a fala falhou no meio: o texto vai por escrito uma vez só; quem interrompeu não recebe', async () => {
  const a = bancada();
  await a.e.responder('São três da tarde.');
  a.r.falas[0].aoTerminar({ reason: 'synth-failed', sentencesPlayed: 0, sentencesTotal: 1 });
  a.r.falas[0].aoTerminar({ reason: 'synth-failed', sentencesPlayed: 0, sentencesTotal: 1 });
  await sleep(5);
  assert.deepEqual(a.r.dms, ['São três da tarde.']);
  const b = bancada();
  await b.e.responder('São três da tarde.');
  b.r.falas[0].aoTerminar({ reason: 'barge-in', sentencesPlayed: 0, sentencesTotal: 1 });
  await sleep(5);
  assert.deepEqual(escritos(b.r), []);
});
await test('recusada pelo TTS ou longa demais para falar: por escrito, na DM (privado) ou no canal com a menção (público)', async () => {
  const a = bancada({ recusa: 'rate-user-gap' });
  await a.e.responder('São três da tarde.');
  assert.deepEqual([a.r.dms, a.r.canal], [['São três da tarde.'], []]);
  // repetia a pessoa: ela não fala isso, mas não fica muda: diz onde a resposta está (uma vez, e só se foi mesmo)
  for (const [privado, aviso] of [[true, regras.FALA_MANDEI_PRIVADO], [false, regras.FALA_MANDEI_CANAL]]) {
    const ditas = [];
    const c = bancada({ privado, falar: (p) => { if (p.text === 'O Pedro chegou.') return { ok: false, reason: 'echo-of-input' }; ditas.push(p.text); return { ok: true, mode: 'full' }; } });
    await c.e.responder('O Pedro chegou.');
    assert.deepEqual([c.r.dms.length + c.r.canal.length, ditas], [1, [aviso]]);
  }
  const b = bancada({ privado: false, modo: 'truncated' });
  await b.e.responder('Uma resposta bem comprida.');
  assert.notEqual(b.r.falas[0].semPlateia, true, 'com mais gente a proteção vale');
  assert.deepEqual([b.r.dms, b.r.canal], [[], [`<@${OWNER}> Uma resposta bem comprida.`]]);
});
await test('ela marcou [ESCREVER]: o conteúdo é pedido à IA e mandado de verdade; a marca não é falada nem escrita', async () => {
  const { e, r } = bancada({ gera: '1. Aquecer\n2. Correr 20 minutos', transcript: 'monta um plano de treino' });
  const d = await e.responder('Montei um treino leve de dois passos. [ESCREVER]');
  assert.deepEqual(r.ditas(), ['Montei um treino leve de dois passos.']);
  assert.deepEqual(r.dms, ['1. Aquecer\n2. Correr 20 minutos']);
  assert.deepEqual(r.gerados, [{ pedido: 'monta um plano de treino', fala: 'Montei um treino leve de dois passos.' }]);
  assert.equal(d.registro, 'Montei um treino leve de dois passos.\n\n1. Aquecer\n2. Correr 20 minutos');
});
await test('ela prometeu sem a marca ("o plano está no chat"): também é cumprido; a IA falhou: aviso honesto', async () => {
  const a = bancada({ privado: false, gera: '- segunda: estudar' });
  await a.e.responder('Pronto, o plano está no chat para você conferir.');
  assert.deepEqual(a.r.canal, [`<@${OWNER}> - segunda: estudar`]);
  const b = bancada({ gera: '' });
  await b.e.responder('Pronto, o plano está no chat para você conferir.');
  assert.deepEqual(b.r.dms, [regras.TEXTO_NAO_ESCREVI]);
  const c = bancada({ gera: 'NADA' });
  await c.e.responder('Mandei por mensagem.');
  assert.deepEqual(escritos(c.r), [], 'só parecia promessa: nada a escrever');
});
await test('a pessoa pediu por escrito: o conteúdo vai, mesmo que ela não marque; se a resposta já é o conteúdo, vai ela mesma', async () => {
  const a = bancada({ gera: 'Farinha, ovos e leite.', transcript: 'me manda a receita no chat' });
  await a.e.responder('Claro!');
  assert.deepEqual(a.r.dms, ['Farinha, ovos e leite.']);
  const lista = 'Os ingredientes:\n- farinha\n- ovos';
  const b = bancada({ modo: 'pointer', transcript: 'me manda a receita no chat' });
  await b.e.responder(lista);
  assert.deepEqual([b.r.dms, b.r.gerados.length], [[lista], 0], 'uma vez só e sem outra chamada à IA');
});
await test('introdução comprida com a promessa: o conteúdo é pedido mesmo assim, com a marca ou só com a frase', async () => {
  const intro = `${'Pensei em três blocos para o seu dia, com uma pausa no meio e o mais pesado de manhã. '.repeat(3)}`;
  for (const fim of ['[ESCREVER]', 'O passo a passo completo eu te mando no chat.']) {
    const { e, r } = bancada({ gera: '1. Estudar\n2. Descansar', transcript: 'organiza o meu dia' });
    await e.responder(`${intro}${fim}`);
    assert.equal(r.gerados.length, 1, fim);
    assert.deepEqual(r.dms, ['1. Estudar\n2. Descansar'], fim);
  }
});
await test('o aviso "eu disse que ia te mandar" só sai quando ela disse; quem pediu por escrito recebe a própria resposta', async () => {
  const fala = 'Para colocar um bot no Discord, crie o aplicativo no portal e convide pelo link.';
  const a = bancada({ gera: 'NADA', transcript: 'como bota bot no discord' });
  await a.e.responder(fala);
  assert.deepEqual([a.r.gerados.length, escritos(a.r)], [0, []], 'perguntar sobre o Discord não é pedir por escrito');
  for (const gera of ['NADA', '']) {
    const b = bancada({ gera, transcript: 'escreve no chat como bota bot no discord' });
    await b.e.responder(fala);
    assert.deepEqual(b.r.dms, [fala]);
  }
});
await test('sair com uma lista na resposta: a lista vai por escrito, porque ela não volta para escrever', async () => {
  const lista = 'Os horários:\n- oito\n- dez\n- meio-dia';
  const { e, r } = bancada({ transcript: 'me fala os horários e pode desligar' });
  await e.responder(`${lista} [SAIR]`);
  assert.deepEqual([r.dms, r.saidas], [[lista], [true]]);
});
await test('a resposta depois do "só um instante" não é recusada pelo intervalo entre falas; o que sobrar é anunciado como "por escrito"', async () => {
  const { e, r } = bancada();
  await e.reply(null, [], [], [{ t: 1 }]);
  const antes = r.soltas;
  await e.reply('O jogo está cinquenta reais.');
  assert.equal(r.soltas, antes + 1);
  assert.equal(r.falas.at(-1).porEscrito, true);
});
await test('sair com conteúdo na resposta: o que não coube ou não foi falado vai por escrito; só a despedida, não', async () => {
  const prova = 'A prova é no dia doze de março, às oito. Boa sorte e até amanhã!';
  const pedido = 'que dia é a prova? depois pode sair da chamada';
  const a = bancada({ modo: 'truncated', transcript: pedido });
  await a.e.responder(`${prova} [SAIR]`);
  assert.deepEqual([a.r.dms, a.r.saidas], [[prova], [true]]);
  const b = bancada({ recusa: 'rate-user-min', transcript: pedido });
  await b.e.responder(`${prova} [SAIR]`);
  assert.deepEqual([b.r.dms, b.r.saidas], [[prova], [false]]);
  const c = bancada({ recusa: 'rate-user-min', transcript: 'era isso, vou dormir' });
  await c.e.responder('Boa noite, descansa! Até amanhã! [SAIR]');
  assert.deepEqual([escritos(c.r), c.r.saidas], [[], [false]]);
});
await test('a explicação que fala em sair não a tira da chamada nem perde a frase; a despedida sem a marca, com todas as letras, tira', async () => {
  const explica = 'Diga que precisa resolver um assunto. Ou seja, estou saindo.';
  const a = bancada({ transcript: 'preciso sair mais cedo do trabalho, me ajuda com a desculpa' });
  await a.e.responder(explica);
  assert.deepEqual([a.r.ditas(), a.r.saidas], [[explica], []]);
  const b = bancada({ transcript: 'era isso por hoje, vou dormir' });
  await b.e.responder('Boa noite! Vou encerrar por aqui.');
  assert.deepEqual(b.r.saidas, [true]);
});
await test('a mesma resposta nunca vai escrita duas vezes, e resposta sem palavra nenhuma não vira "mandei no chat"', async () => {
  const fala = 'O treino começa às sete da noite.';
  const a = bancada({ recusa: 'rate-user-min', gera: 'NADA', transcript: 'me fala o horário e manda no chat' });
  const d = await a.e.responder(fala);
  assert.deepEqual([a.r.dms, d.registro], [[fala], fala]);
  const b = bancada({ gera: 'NADA', transcript: 'me fala o horário e manda no chat' });
  assert.equal((await b.e.responder(fala)).registro, fala);
  assert.deepEqual(b.r.dms, [fala]);
  const c = bancada({ transcript: 'gostei muito' });
  await c.e.responder('😊');
  assert.deepEqual([c.r.ditas(), escritos(c.r)], [[regras.FALA_SEM_PALAVRAS], []]);
});
await test('[SAIR] com prova: despede-se e sai; sem prova: a frase some; ferramenta desligada: diz que está desligado', async () => {
  const a = bancada({ transcript: 'era isso, vou dormir' });
  await a.e.responder('Boa noite, descansa! [SAIR]');
  assert.deepEqual([a.r.ditas(), a.r.saidas], [['Boa noite, descansa!'], [true]]);
  assert.deepEqual(escritos(a.r), []);
  const b = bancada({ transcript: 'que horas são?' });
  await b.e.responder('São três horas. Vou encerrar a chamada. [SAIR]');
  assert.deepEqual([b.r.ditas(), b.r.saidas], [['São três horas.'], []]);
  const c = bancada({ transcript: 'era isso, vou dormir', podeSair: false });
  await c.e.responder('Boa noite! [SAIR]');
  assert.deepEqual([c.r.ditas(), c.r.saidas], [[regras.FALA_SAIDA_DESLIGADA], []]);
  const d = bancada({ transcript: 'acho que pode desligar isso' });
  await d.e.responder('Certo, encerrando a chamada agora. Até mais!');
  assert.deepEqual(d.r.saidas, [true], 'ela disse que saía e a pessoa pediu: sai, mesmo sem a marca');
  const e = bancada({ transcript: 'era isso, vou dormir' });
  await e.e.responder('[SAIR]');
  assert.deepEqual(e.r.ditas(), [regras.FALA_TCHAU], 'só a marca: despedida fixa');
});
await test('ferramentas: cartão de "baixando" vira uma frase; arquivo vai por escrito com um aviso; texto é falado; a call mudou = só a frase fixa', async () => {
  const { e, r } = bancada();
  assert.ok(await e.reply(null, [], [], [{ t: 1 }]));
  await e.reply(null, [], [], [{ t: 2 }]);
  await e.reply('✅ Música', ['arquivo']);
  await e.reply('🧠 **Processando...**');
  assert.deepEqual(r.ditas(), [regras.FALA_UM_INSTANTE, regras.FALA_MANDEI_PRIVADO]);
  assert.equal(r.base.length, 1, 'só o arquivo foi ao caminho escrito');
  const t = bancada();
  await t.e.reply('Não achei essa música.');
  assert.deepEqual([t.r.ditas(), escritos(t.r)], [['Não achei essa música.'], []]);
  const m = bancada({ passa: false });
  assert.equal(await m.e.reply('resultado privado'), null);
  assert.deepEqual([m.r.ditas(), escritos(m.r)], [[aud.FRASE_MUDOU_CALL], []]);
  assert.equal(m.e.reply.lastDelivery.ok, false);
});
await test('avisarFalando: a frase fixa é falada; recusada ou falhou, escrita uma vez; com aoTerminar quem chama cuida', async () => {
  const escrito = [];
  const base = { guildId: GUILD, userId: OWNER, frase: 'Oi.', escrever: (t) => escrito.push(t) };
  let fim;
  assert.equal(entrega.avisarFalando({ ...base, falar: (p) => { fim = p.aoTerminar; return { ok: true }; } }), true);
  fim({ reason: 'done', sentencesPlayed: 1, sentencesTotal: 1 });
  await sleep(5);
  assert.deepEqual(escrito, []);
  fim({ reason: 'synth-failed', sentencesPlayed: 0, sentencesTotal: 1 });
  await sleep(5);
  assert.deepEqual(escrito, ['Oi.']);
  assert.equal(entrega.avisarFalando({ ...base, falar: () => ({ ok: false }) }), false);
  await sleep(5);
  assert.equal(escrito.length, 2);
  assert.equal(entrega.avisarFalando({ ...base, falar: () => ({ ok: false }), aoTerminar: () => {} }), false);
  await sleep(5);
  assert.equal(escrito.length, 2);
});

await test('vaiPorEscrito: a marca, a promessa de escrever ou o pedido da pessoa; frase de espera e conversa não', () => {
  for (const [resposta, pedido] of [['Vou escrever a lista e já te mando. [ESCREVER]', 'faz uma lista'], ['Te mando a receita no chat.', 'me passa a receita'], ['Vou ver isso pra você.', 'me manda o plano no chat'],
    ['Montei o plano. [ESCREVER]\n1. Ler\n2. Treinar\n3. Revisar', 'monta um plano']]) assert.equal(regras.vaiPorEscrito(resposta, pedido), true, resposta);
  for (const [resposta, pedido] of [['Claro, vou ver isso pra você.', 'qual o maior planeta?'], ['Um segundo, já te respondo!', 'que horas são?'], ['Oi!', ''], ['', ''], [null, undefined], ['Até mais! [SAIR]', 'pode sair']]) assert.equal(regras.vaiPorEscrito(resposta, pedido), false, String(resposta));
});

// ═══════════════════════════════════════════════════════════════════════
section('E. Ponta a ponta: a voz da pessoa, a fila do llmHandler e o cérebro dublê');
const { VOICE_REFUSAL } = await import(fileUrl('src/core/ai/searchIntent.js'));
const pedidos = [];
let cerebro = async () => ({ text: 'ok', model: 'm', failed: false });
turno.setChatRemote({
  connected: true, on: () => () => {}, onState: () => () => {}, ready: async () => ({}),
  request: async (method, params) => { pedidos.push({ method, params }); return cerebro(method, params); },
}, { logger: { info() {}, warn() {}, error() {}, debug() {} } });
const turnos = () => pedidos.filter((p) => p.method === 'chat.turn');
const commits = () => pedidos.filter((p) => p.method === 'chat.commit');
const privadoDe = (params) => ({ nivel: 'privado', invalidada: false, motivo: null, turnoId: params.call.audiencia.turnoId });
/** Uma fala da pessoa: devolve o que ela falou, o que foi escrito e por onde saiu. */
async function diz(w, texto, { ferramentaLivre = true, falado = '', conversa = null, espera = true } = {}) {
  const antes = spoken.length;
  const saidas = [];
  const lat = [];
  const io = {
    checkBan: () => null, hasActiveSession: () => false, ttsEnabled: () => true, getAllMcpTools: () => [{ function: { name: 'voice_tts' } }], isToolDisabled: (_g, nome) => nome === 'leave_voice_call' && !ferramentaLivre,
    addToQueue: llm.addToQueue, limiter: voice.createVoiceLimiter({ now: () => 0 }), ultimaFala: () => (falado ? { userId: OWNER, texto: falado } : null), conversa,
    leaveVoiceCall: async (g, canal) => { saidas.push({ g, aviso: canal !== null }); return true; },
    audienciaDeps: { registrar: () => {}, log: { info: (l) => lat.push(l), warn() {} } },
  };
  await voice.processVoiceTranscription(OWNER, texto, w.state, w.client, { ...io, falanteDoReceiver: true });
  if (espera) assert.ok(await waitFor(() => saidas.length > 0 || lat.some((l) => l.startsWith('[VOZ-LAT]')), 10000), 'o turno não terminou');
  await sleep(120);
  return { ditas: spoken.slice(antes).map((j) => j.texto), saidas };
}
const limpar = async () => { pedidos.length = 0; await sleep(1100); };
terminaFala = (job) => setTimeout(() => job.onFinish?.({ reason: 'done', sentencesPlayed: job.count, sentencesTotal: job.count, durationMs: 1 }), 5);
await comChave('true', async () => {
  await test('"pode sair da chamada, Yui": despede-se falando e sai, sem IA e sem nada no chat', async () => {
    const w = mundo([member(OWNER), member(GUEST)]);
    const r = await diz(w, 'Pode sair da chamada, Yui.');
    assert.deepEqual(r.ditas, [regras.FALA_TCHAU]);
    assert.deepEqual(r.saidas, [{ g: GUILD, aviso: false }]);
    assert.equal(turnos().length, 0);
    assert.deepEqual([w.canal.log, w.canal.dms], [[], []]);
    assert.equal(w.state.saindo, false);
  });
  await test('"tchau, Yui" a sós sai; com mais gente é conversa; ferramenta desligada não sai', async () => {
    const r = await diz(mundo([member(OWNER)]), 'Tchau, Yui!');
    assert.equal(r.saidas.length, 1);
    await limpar();
    cerebro = async (m) => (m === 'chat.turn' ? { text: 'Tchau pra você!', model: 'm', failed: false } : { ok: true });
    const c = await diz(mundo([member(OWNER), member(GUEST)]), 'Tchau, Yui!');
    assert.deepEqual([c.saidas, turnos().length], [[], 1]);
    await limpar();
    const d = await diz(mundo([member(OWNER)]), 'Yui, pode sair da chamada', { ferramentaLivre: false });
    assert.deepEqual(d.saidas, []);
  });
  await test('na conversa que continua sem o nome: "sim" à oferta dela sai; "Tchau." solto depois de outra coisa não', async () => {
    const conversa = (falado) => ({ tipo: 'seguida', semNome: true, falado, duracaoMs: 900 });
    const a = await diz(mundo([member(OWNER)]), 'Pode sair da chamada.', { conversa: conversa('São três horas.') });
    assert.equal(a.saidas.length, 1);
    const b = await diz(mundo([member(OWNER)]), 'Tchau.', { conversa: conversa('São três horas.'), espera: false });
    assert.deepEqual([b.saidas, b.ditas], [[], []]);
    const c = await diz(mundo([member(OWNER)]), 'Tchau.', { conversa: conversa('Até mais! Qualquer coisa é só chamar.') });
    assert.equal(c.saidas.length, 1);
  });
  await test('a IA se despede com [SAIR] quando a pessoa encerra de outro jeito: fala e sai; nada no chat', async () => {
    await limpar();
    cerebro = async (m, p) => (m === 'chat.turn' ? { text: 'Descansa bem! [SAIR]', model: 'm', failed: false, audiencia: privadoDe(p) } : { ok: true });
    const w = mundo([member(OWNER)]);
    const r = await diz(w, 'Yui, por hoje deu, vou dormir que amanhã acordo cedo');
    assert.deepEqual(r.ditas, ['Descansa bem!']);
    assert.ok(await waitFor(() => r.saidas.length === 1, 3000));
    assert.deepEqual([w.canal.log, w.canal.dms], [[], []]);
  });
  await test('o plano prometido chega: ela fala a frase, o cérebro escreve no mesmo turno e vai por DM; o histórico leva os dois, sem a marca', async () => {
    await limpar();
    cerebro = async (m, p) => {
      if (m !== 'chat.turn') return { ok: true };
      const segundo = turnos().length === 2;
      return { text: segundo ? '1. Ler o edital\n2. Separar os dias' : 'Montei um plano de dois passos. [ESCREVER]', model: 'm', failed: false, audiencia: privadoDe(p) };
    };
    const w = mundo([member(OWNER)]);
    const r = await diz(w, 'Yui, monta um plano de estudo pra mim');
    assert.deepEqual(r.ditas, ['Montei um plano de dois passos.']);
    assert.deepEqual(w.canal.dms.map((d) => d.content), ['1. Ler o edital\n2. Separar os dias']);
    assert.deepEqual(w.canal.log, [], 'nada no canal do servidor');
    assert.equal(turnos().length, 2);
    assert.match(turnos()[1].params.prompt, /monta um plano de estudo/);
    assert.notEqual(turnos()[1].params.options.voicePersona, true, 'o conteúdo não leva as regras de fala curta');
    assert.ok(await waitFor(() => commits().length === 1, 3000));
    const c = JSON.stringify(commits()[0].params);
    assert.ok(c.includes('Ler o edital') && c.includes('Montei um plano'), 'os dois no histórico');
    assert.ok(!c.includes('[ESCREVER]'));
  });
  await test('com mais gente na chamada, frase parecida não a tira: "sai vídeo novo no canal hoje?", nem o pedido ao amigo de nome parecido', async () => {
    for (const [texto, sai] of [['Sai vídeo novo no canal hoje, Yui?', 0], ['Ricardo, pode sair da chamada?', 0], ['Yui, sai da call que a gente vai jogar', 1]]) {
      await limpar();
      cerebro = async (m) => (m === 'chat.turn' ? { text: 'Entendi.', model: 'm', failed: false } : { ok: true });
      const r = await diz(mundo([member(OWNER), member(GUEST)]), texto);
      assert.equal(r.saidas.length, sai, texto);
    }
  });
  await test('o que foi dito a sós continua particular no histórico, mesmo que alguém entre enquanto ela escreve o prometido', async () => {
    await limpar();
    const w = mundo([member(OWNER)]);
    cerebro = async (m, p) => {
      if (m !== 'chat.turn') return { ok: true };
      if (turnos().length === 1) return { text: 'Separei a sua semana. [ESCREVER]', model: 'm', failed: false, audiencia: privadoDe(p) };
      w.map.set(GUEST, member(GUEST));
      return { text: '1. Médico na terça', model: 'm', failed: false, audiencia: privadoDe(p) };
    };
    await diz(w, 'Yui, organiza a minha semana pra mim');
    assert.deepEqual([w.canal.log, w.canal.dms.map((d) => d.content)], [[], ['1. Médico na terça']], 'só na mensagem privada');
  });
  await test('resposta que só promete: ela avisa, tenta de novo com a pergunta da pessoa e fala a resposta; nada de desculpas', async () => {
    for (const membros of [[member(OWNER)], [member(OWNER), member(GUEST)]]) {
      await limpar();
      const sozinho = membros.length === 1;
      cerebro = async (m, p) => (m !== 'chat.turn' ? { ok: true }
        : { text: turnos().length === 1 ? 'Claro, vou ver isso pra você.' : 'É Júpiter, disparado.', model: 'm', failed: false, ...(sozinho ? { audiencia: privadoDe(p) } : {}) });
      const w = mundo(membros);
      const r = await diz(w, 'Yui, qual é o maior planeta do sistema solar?');
      assert.deepEqual(r.ditas, [regras.FALA_UM_INSTANTE, 'É Júpiter, disparado.']);
      assert.deepEqual([w.canal.log, w.canal.dms], [[], []]);
      assert.equal(turnos().length, 2, 'uma tentativa a mais, só');
      const [um, dois] = turnos().map((t) => t.params);
      assert.match(dois.prompt, /maior planeta do sistema solar.*Responda AGORA/s);
      assert.equal(dois.options.voicePersona, true, 'a segunda tentativa também é para ser falada');
      assert.equal(dois.options.noTools, true);
      assert.ok(dois.options.deadlineAt <= um.options.deadlineAt, 'dentro do prazo do turno');
      assert.ok(await waitFor(() => commits().length === 1, 3000));
      const c = JSON.stringify(commits()[0].params);
      assert.ok(c.includes('Júpiter') && !c.includes('vou ver isso') && !c.includes('Responda AGORA'), 'no histórico fica a resposta');
    }
  });
  await test('se a segunda tentativa também só promete, aí sim o aviso, uma vez', async () => {
    await limpar();
    cerebro = async (m) => (m === 'chat.turn' ? { text: 'Claro, vou ver isso pra você.', model: 'm', failed: false } : { ok: true });
    const r = await diz(mundo([member(OWNER), member(GUEST)]), 'Yui, qual é o maior planeta do sistema solar?');
    assert.equal(turnos().length, 2);
    assert.equal(r.ditas.length, 2);
    assert.match(r.ditas[1], /^Desculpe, tive um erro/);
  });
  await test('a pergunta conta mesmo sem o nome dela no pedido: "só um instante" duas vezes seguidas vira o aviso, nunca a promessa vazia', async () => {
    await limpar();
    cerebro = async (m) => (m === 'chat.turn' ? { text: 'Só um instante que eu já te conto!', model: 'm', failed: false } : { ok: true });
    const r = await diz(mundo([member(OWNER), member(GUEST)]), 'Yui, qual é o maior planeta do sistema solar?');
    assert.equal(turnos().length, 2);
    assert.match(r.ditas.at(-1), /^Desculpe, tive um erro/);
  });
  await test('resposta com conteúdo que fecha com uma oferta é falada inteira, sem segunda tentativa', async () => {
    await limpar();
    const texto = 'Você tem dentista às quinze horas. Posso verificar o resto da semana?';
    cerebro = async (m, p) => (m === 'chat.turn' ? { text: texto, model: 'm', failed: false, audiencia: privadoDe(p) } : { ok: true });
    const r = await diz(mundo([member(OWNER)]), 'Yui, o que eu tenho amanhã?');
    assert.deepEqual([r.ditas, turnos().length], [[texto], 1]);
  });
  await test('"vou escrever a lista e já te mando" com a marca não é promessa vazia: ela fala e a lista chega, sem segunda tentativa nem desculpas', async () => {
    await limpar();
    cerebro = async (m, p) => (m !== 'chat.turn' ? { ok: true }
      : { text: turnos().length === 1 ? 'Vou escrever a lista e já te mando. [ESCREVER]' : '1. Arroz\n2. Feijão', model: 'm', failed: false, audiencia: privadoDe(p) });
    const w = mundo([member(OWNER)]);
    const r = await diz(w, 'Yui, faz uma lista de compras básica');
    assert.deepEqual(r.ditas, ['Vou escrever a lista e já te mando.']);
    assert.deepEqual(w.canal.dms.map((d) => d.content), ['1. Arroz\n2. Feijão']);
    assert.ok(!/Responda AGORA/.test(turnos()[1].params.prompt));
  });
  await test('papo sem pergunta: "só um instante que eu já te conto" é fala dela e sai como veio; pedido de pesquisa na web continua com a recusa honesta', async () => {
    await limpar();
    cerebro = async (m) => (m === 'chat.turn' ? { text: 'Só um instante que eu já te conto!', model: 'm', failed: false } : { ok: true });
    const a = await diz(mundo([member(OWNER), member(GUEST)]), 'Yui, vou pegar uma água.');
    assert.deepEqual([a.ditas, turnos().length], [['Só um instante que eu já te conto!'], 1]);
    await limpar();
    const b = await diz(mundo([member(OWNER), member(GUEST)]), 'Yui, pesquisa na internet o preço do PS5 hoje.');
    assert.deepEqual([b.ditas, turnos().length], [[VOICE_REFUSAL], 1]);
  });
  await test('na chamada com mais gente a resposta é falada e o canal não recebe nada', async () => {
    await limpar();
    cerebro = async (m) => (m === 'chat.turn' ? { text: 'A capital é Camberra.', model: 'm', failed: false } : { ok: true });
    const w = mundo([member(OWNER), member(GUEST)]);
    const r = await diz(w, 'Yui, qual a capital da Austrália?');
    assert.deepEqual([r.ditas, w.canal.log, w.canal.dms], [['A capital é Camberra.'], [], []]);
  });
});
// ── Lembrete pedido FALANDO: a conferência da data (a mesma da DM) vale na chamada ──
await comChave('true', async () => {
  const { getReminderStore } = await import(fileUrl('src/reminders/assistant.js'));
  const { fusoDoDono, partesNoFuso, somarDias, instanteNoFuso } = await import(fileUrl('src/core/fuso.js'));
  const fz = fusoDoDono();
  const diaDaqui = (n) => { const d = somarDias(partesNoFuso(new Date(), fz), n); const z = (x) => String(x).padStart(2, '0'); return { ...d, txt: `${z(d.dia)}/${z(d.mes)}/${d.ano}` }; };
  const instante = (d, h) => instanteNoFuso(d.ano, d.mes, d.dia, h, 0, fz).toISOString();
  const feira = diaDaqui(10); const vespera = diaDaqui(9);
  const PEDIDO = 'Yui, me lembra um dia antes da feira às sete da noite de separar o dinheiro.';
  const ferramenta = (args) => JSON.stringify({ tool: 'criar_lembrete', args });
  const certo = { quando: `${vespera.txt} às 19h`, texto: 'separar o dinheiro', referencia: `${feira.txt} 14h`, relacao: '1 dia antes' };
  const gravados = () => getReminderStore().list().map((r) => [r.text, r.at]);
  const zera = async () => { for (const r of getReminderStore().list()) getReminderStore().remove(r.id); await limpar(); };
  const responde = (...textos) => { cerebro = async (m, p) => (m !== 'chat.turn' ? { ok: true } : { text: textos[Math.min(turnos().length, textos.length) - 1], model: 'm', failed: false, audiencia: privadoDe(p) }); };
  const seguida = (falado) => ({ conversa: { tipo: 'seguida', semNome: true, falado, duracaoMs: 900 } });

  await test('lembrete falado "um dia antes da feira": a IA manda o dia da própria feira e ela pergunta em vez de gravar errado; o "sim" falado grava a conta do código', async () => {
    await zera();
    responde(ferramenta({ ...certo, quando: `${feira.txt} às 19h` }));
    const w = mundo([member(OWNER)]);
    const a = await diz(w, PEDIDO);
    assert.equal(a.ditas.length, 1);
    assert.match(a.ditas[0], /^Para confirmar: o evento é em .* às catorze horas\? Então o lembrete fica em .* às dezenove horas, confirma\?$/, 'dita por extenso');
    assert.deepEqual(gravados(), [], 'nada gravado antes do sim');
    assert.ok(await waitFor(() => commits().length === 1, 3000));
    assert.match(String(commits()[0].params.contextLine), /^Para confirmar: o evento é em .*confirma\? \(Ainda não gravei\. Um "sim" aqui é gravado pelo sistema/, 'a IA sabe o que foi perguntado, e que o "sim" não é com ela');
    await limpar();
    const b = await diz(w, 'Sim, pode criar.', seguida(a.ditas[0]));
    assert.deepEqual(gravados(), [['separar o dinheiro', instante(vespera, 19)]]);
    assert.match(b.ditas[0], /^Anotado! Vou te lembrar/);
    assert.equal(turnos().length, 0, 'o "sim" é do código, não da IA');
    assert.deepEqual([w.canal.log, w.canal.dms], [[], []], 'a resposta é falada, nada no canal');
    await limpar();
    responde('Pois não?');
    await diz(w, 'Yui, sim.');
    assert.equal(gravados().length, 1, 'repetir o sim não cria outro');
  });
  await test('sem a data do evento ela pergunta, a pergunta fica na conversa e a resposta seguinte grava certo', async () => {
    await zera();
    responde(ferramenta({ quando: `${feira.txt} às 19h`, texto: 'separar o dinheiro' }), ferramenta(certo));
    const w = mundo([member(OWNER)]);
    const a = await diz(w, PEDIDO);
    assert.match(a.ditas[0], /^Qual é a data do evento/);
    assert.deepEqual(gravados(), []);
    assert.ok(await waitFor(() => commits().length === 1, 3000));
    assert.match(String(commits()[0].params.contextLine), /^Qual é a data do evento/);
    const b = await diz(w, `É dia ${feira.dia}, às duas da tarde.`, seguida(a.ditas[0]));
    assert.match(b.ditas[0], /^Anotado!/);
    assert.deepEqual(gravados(), [['separar o dinheiro', instante(vespera, 19)]]);
    assert.ok(await waitFor(() => commits().length === 2, 3000));
    assert.ok(!commits()[1].params.contextLine, 'o lembrete gravado não entra na conversa: "não, às 20h" viraria um segundo igual');
  });
  await test('a conta da IA bate, ou o pedido tem dia e hora: grava na hora, como antes', async () => {
    await zera();
    responde(ferramenta(certo));
    assert.match((await diz(mundo([member(OWNER)]), PEDIDO)).ditas[0], /^Anotado!/);
    assert.deepEqual(gravados(), [['separar o dinheiro', instante(vespera, 19)]]);
    await zera();
    responde(ferramenta({ quando: 'amanhã às 9h', texto: 'pagar a conta' }));
    assert.match((await diz(mundo([member(OWNER)]), 'Yui, me lembra amanhã às nove de pagar a conta.')).ditas[0], /^Anotado!/);
    assert.deepEqual(gravados(), [['pagar a conta', instante(diaDaqui(1), 9)]]);
  });
  await test('"não" não grava; outra fala solta a pergunta e segue para a IA; se alguém entrou na chamada, o "sim" não grava nem conta o que era', async () => {
    const errado = ferramenta({ ...certo, quando: `${feira.txt} às 19h` });
    await zera();
    responde(errado, 'São três horas.', 'Sim o quê?');
    const w = mundo([member(OWNER)]);
    const a = await diz(w, PEDIDO);
    await limpar();
    assert.deepEqual((await diz(w, 'Não, obrigado.', seguida(a.ditas[0]))).ditas, ['Okei, não criei o lembrete.']);
    assert.deepEqual([gravados(), turnos().length], [[], 0]);
    await limpar();
    await diz(w, PEDIDO);
    await diz(w, 'Yui, que horas são?');
    await diz(w, 'Yui, sim.');
    assert.deepEqual([gravados(), turnos().length], [[], 3], 'a pergunta do lembrete já tinha sido solta');
    await limpar();
    await diz(w, PEDIDO);
    w.map.set(GUEST, member(GUEST));
    await limpar();
    const c = await diz(w, 'Yui, sim.');
    assert.deepEqual([c.ditas, gravados(), turnos().length], [[aud.FRASE_MUDOU_CALL], [], 0]);
    assert.ok(!JSON.stringify(w.canal).includes('dinheiro'));
    w.map.delete(GUEST);
    assert.match((await diz(w, 'Yui, sim, pode gravar, obrigado.')).ditas[0], /^Anotado!/, 'a sós de novo, a pergunta ainda vale');
    assert.deepEqual([gravados(), turnos().length], [[['separar o dinheiro', instante(vespera, 19)]], 0]);
  });
  await test('"não, às oito da noite" à confirmação vai para a IA com a pergunta inteira, e grava um lembrete só, na hora nova', async () => {
    await zera();
    responde(ferramenta({ ...certo, quando: `${feira.txt} às 19h` }), ferramenta({ ...certo, quando: `${vespera.txt} às 20h` }));
    const w = mundo([member(OWNER)]);
    const a = await diz(w, PEDIDO);
    assert.match((await diz(w, 'Não, às oito da noite.', seguida(a.ditas[0]))).ditas[0], /^Anotado!/);
    assert.deepEqual(gravados(), [['separar o dinheiro', instante(vespera, 20)]]);
  });
  await test('"não, às oito da noite" logo depois do "Anotado!": o código muda aquele lembrete, sem IA e sem criar um segundo', async () => {
    await zera();
    responde(ferramenta({ quando: 'amanhã às 19h', texto: 'pagar a conta' }));
    const w = mundo([member(OWNER)]); const dia = diaDaqui(1);
    const a = await diz(w, 'Yui, me lembra amanhã às sete da noite de pagar a conta.');
    assert.match(a.ditas[0], /^Anotado!/);
    await limpar();
    const b = await diz(w, 'Não, às oito da noite.', seguida(a.ditas[0]));
    assert.equal(b.ditas.length, 1);
    assert.match(b.ditas[0], /^Corrigido! O lembrete .?pagar a conta.? agora avisa amanhã .* às vinte horas\. Não criei outro\.$/, 'dita por extenso e sem o número do lembrete');
    assert.deepEqual([gravados(), turnos().length, commits().length], [[['pagar a conta', instante(dia, 20)]], 0, 0], 'um lembrete só, sem IA e sem nada na conversa');
    assert.deepEqual([w.canal.log, w.canal.dms], [[], []], 'a resposta é falada, nada no canal');
    // de novo, com o nome e sem pontuação
    assert.match((await diz(w, 'Yui não é às nove da noite')).ditas[0], /^Corrigido!/);
    assert.deepEqual([gravados(), turnos().length], [[['pagar a conta', instante(dia, 21)]], 0]);
  });
  await test('"não era pra amanhã": ela pergunta para quando, e a resposta curta muda o mesmo lembrete; outro assunto solta a pergunta e vai para a IA', async () => {
    await zera();
    responde(ferramenta({ quando: 'amanhã às 19h', texto: 'pagar a conta' }));
    const w = mundo([member(OWNER)]); const depois = diaDaqui(3);
    const a = await diz(w, 'Yui, me lembra amanhã às sete da noite de pagar a conta.');
    await limpar();
    const b = await diz(w, 'Não era pra ser amanhã.', seguida(a.ditas[0]));
    assert.match(b.ditas[0], /^Para quando, então\?/);
    assert.ok(await waitFor(() => commits().length === 1, 3000));
    assert.match(String(commits()[0].params.contextLine), /^Para quando, então\?/, 'a IA sabe o que foi perguntado');
    const c = await diz(w, `Dia ${depois.dia}, às oito da noite.`, seguida(b.ditas[0]));
    assert.match(c.ditas[0], /^Corrigido!/);
    assert.deepEqual([gravados(), turnos().length], [[['pagar a conta', instante(depois, 20)]], 0]);
    assert.match((await diz(w, `Não era pro dia ${depois.dia}.`, seguida(c.ditas[0]))).ditas[0], /^Para quando, então\?/);
    await limpar();
    responde('São três horas.');
    assert.deepEqual((await diz(w, 'Yui, que horas são?')).ditas, ['São três horas.']);
    assert.deepEqual(gravados(), [['pagar a conta', instante(depois, 20)]]);
  });
  await test('conversa que começa com "não" não mexe no lembrete, nem o "não, às oito" que responde a outra coisa que ela disse', async () => {
    await zera();
    responde(ferramenta({ quando: 'amanhã às 19h', texto: 'pagar a conta' }), 'Boa sorte no jogo!', 'O jogo é às sete.', 'Ah, às oito então.');
    const w = mundo([member(OWNER)]); const certo19 = [['pagar a conta', instante(diaDaqui(1), 19)]];
    const a = await diz(w, 'Yui, me lembra amanhã às sete da noite de pagar a conta.');
    const b = await diz(w, 'Não, às oito da noite eu tenho jogo.', seguida(a.ditas[0]));
    assert.deepEqual([b.ditas, gravados()], [['Boa sorte no jogo!'], certo19]);
    const c = await diz(w, 'Yui, que horas é o jogo?');
    const d = await diz(w, 'Não, às oito.', seguida(c.ditas[0]));
    assert.deepEqual([d.ditas, gravados(), turnos().length], [['Ah, às oito então.'], certo19, 4]);
  });
  await test('se alguém entrou na chamada, a correção não muda nada nem conta o que era', async () => {
    await zera();
    responde(ferramenta({ quando: 'amanhã às 19h', texto: 'separar o dinheiro' }));
    const w = mundo([member(OWNER)]); const antes = [['separar o dinheiro', instante(diaDaqui(1), 19)]];
    await diz(w, 'Yui, me lembra amanhã às sete da noite de separar o dinheiro.');
    w.map.set(GUEST, member(GUEST));
    await limpar();
    assert.deepEqual((await diz(w, 'Yui, não, às oito da noite.')).ditas, [aud.FRASE_MUDOU_CALL]);
    assert.deepEqual([gravados(), turnos().length], [antes, 0]);
    assert.ok(!JSON.stringify(w.canal).includes('dinheiro'));
    w.map.delete(GUEST);
    assert.match((await diz(w, 'Yui, não, às oito da noite.')).ditas[0], /^Corrigido!/, 'a sós de novo, ainda vale');
    assert.deepEqual(gravados(), [['separar o dinheiro', instante(diaDaqui(1), 20)]]);
  });
  await test('a hora certa dita de um jeito que só a IA entende: ela ia criar outro igual, e o código muda o que existe; pedido de outro lembrete cria', async () => {
    await zera();
    responde(ferramenta({ quando: 'amanhã às 19h', texto: 'pagar a conta' }), ferramenta({ quando: 'amanhã às 20h', texto: 'pagar a conta' }), ferramenta({ quando: 'amanhã às 21h', texto: 'pagar a conta' }));
    const w = mundo([member(OWNER)]); const dia = diaDaqui(1);
    const a = await diz(w, 'Yui, me lembra amanhã às sete da noite de pagar a conta.');
    const b = await diz(w, 'Às vinte horas fica melhor pra mim.', seguida(a.ditas[0]));
    assert.match(b.ditas[0], /^Corrigido!/);
    assert.deepEqual(gravados(), [['pagar a conta', instante(dia, 20)]]);
    assert.match((await diz(w, 'Yui, me lembra também às nove da noite de pagar a conta.')).ditas[0], /^Anotado!/);
    assert.deepEqual(gravados().length, 2);
  });
  await test('"quais são os meus lembretes?" com mais gente na chamada: a frase fixa, sem IA; com o dono a sós a lista é lida', async () => {
    await zera();
    getReminderStore().add({ text: 'segredo do dono', at: new Date(Date.now() + 86_400_000).toISOString(), userId: null });
    responde(JSON.stringify({ tool: 'listar_lembretes', args: {} }));
    const w = mundo([member(OWNER), member(GUEST)]);
    assert.deepEqual((await diz(w, 'Yui, quais são os meus lembretes?')).ditas, [aud.FRASE_LEMBRETE_NA_CALL]);
    assert.equal(turnos().length, 0);
    assert.ok(!JSON.stringify(w.canal).includes('segredo'));
    cerebro = async (m) => (m === 'chat.turn' ? { text: 'O lembrete só avisa, e o alarme toca.', model: 'm', failed: false } : { ok: true });
    assert.deepEqual((await diz(w, 'Yui, qual a diferença entre lembrete e alarme?')).ditas, ['O lembrete só avisa, e o alarme toca.'], 'conversa com a palavra lembrete segue para a IA');
    responde(JSON.stringify({ tool: 'listar_lembretes', args: {} }));
    await limpar();
    const so = mundo([member(OWNER)]);
    const b = await diz(so, 'Yui, quais são os meus lembretes?');
    assert.equal(turnos().length, 1);
    assert.match([...b.ditas, ...so.canal.dms.map((d) => d.content)].join('\n'), /segredo do dono/);
    assert.ok(!b.ditas.includes(aud.FRASE_LEMBRETE_NA_CALL));
    await zera();
  });
}, { YUI_VOZ_TOOLS: 'true', YUI_VOICE_TOOLS: 'true' });
await test('chave DESLIGADA: a saída é a de antes (sem despedida falada) e o canal recebe o aviso', async () => {
  await comChave(null, async () => {
    const w = mundo([member(OWNER)]);
    const r = await diz(w, 'Yui, sai da call');
    assert.deepEqual([r.ditas, r.saidas], [[], [{ g: GUILD, aviso: true }]]);
  });
});

section('F. Persona e instruções');
await test('a instrução das marcas só entra com a voz unificada; desligada, a regra de sempre (o texto inteiro já vai ao chat)', async () => {
  const p = await import(fileUrl('src/core/ai/promptConversa.js'));
  const ligada = { YUI_VOZ_UNIFICADA: 'true' };
  assert.match(p.regraDoEscritoNaVoz(ligada), /\[ESCREVER\].*\[SAIR\]/s);
  assert.ok(!/resto está no chat/.test(p.regraDoEscritoNaVoz(ligada)));
  assert.match(p.regraDoEscritoNaVoz({}), /diga que o resto está no chat/);
  assert.ok(!/\[(?:ESCREVER|SAIR)\]/.test(p.regraDoEscritoNaVoz({})));
  assert.match(p.regraDeFerramentasDaVoz(false, {}), /entrar ou sair da call/);
  assert.ok(!/sair da call/.test(p.regraDeFerramentasDaVoz(false, ligada)), 'sair é pela marca: não pode dizer que é só pelo chat');
  for (const [chave, tem] of [['true', true], [null, false]]) {
    await comChave(chave, () => {
      const falado = p.buildConversationSystemPrompt({ voice: true });
      const escrito = p.buildConversationSystemPrompt({ voice: false });
      for (const t of [falado.withMemory, falado.withoutMemory]) assert.equal(/\[SAIR\]/.test(t), tem, `chave ${chave}`);
      assert.ok(!/\[POR ESCRITO\]/.test(escrito.withMemory), 'fora da voz nada muda');
    });
  }
  for (const t of [source('persona/yui-voz.md'), source('src/core/persona.js')]) assert.ok(!/resto está no chat|\[SAIR\]/.test(t), 'a persona é a mesma com a chave ligada ou desligada');
});
await test('fontes: as regras são puras e a entrega não importa o llmHandler nem o voiceHandler; nada de texto em log', () => {
  const puro = source('src/handlers/chamadaFalada.js');
  assert.deepEqual(puro.match(/^import .*$/gm), ["import { foldText } from '../services/tts/policy.js';"]);
  const ent = source('src/handlers/entregaFalada.js');
  assert.ok(!/from '\.\/(llmHandler|voiceHandler)\.js'/.test(ent));
  for (const t of [puro, ent]) assert.ok(!/console\.|logger/.test(t));
  assert.equal((ent.match(/log\?\.\w+/g) ?? []).length, 1);
  assert.match(source('src/handlers/llmHandler.js'), /audCtl\?\.foiPrivado === true && rest\.length >= 3/, 'a ocultação do histórico olha o que o turno FOI, não o nível de agora');
});

turno.setChatRemote(null);
console.log(`\n${passed} teste(s) ok, ${failed} falha(s).`);
if (failed) { console.log(`Falharam: ${failures.join(' | ')}`); process.exitCode = 1; }
setTimeout(() => process.exit(process.exitCode ?? 0), 50).unref?.();
