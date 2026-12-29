// WhatsApp do dono, as PORTAS (etapa 1): DM do Discord, Desktop e celular, marca no histórico. Só dublês: porta falsa (ou o WhatsApp falso de
// tests/_whatsapp-falso.js), IA falsa, pasta temporária, sem Discord e sem rede (só 127.0.0.1 deste teste). Nada conecta no WhatsApp.
// Execução: npm run test:whatsappportas   (node tests/test-whatsapp-portas.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-zap-portas-'));
const DONO = '111111111111111111';
const BOT = '999999999999999999';
Object.assign(process.env, {
  DATABASE_DIR: tmp, YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: DONO, YUI_TRUSTED_IDS: '', YUI_MEMORY_ENABLED: 'true', YUI_ALERTS: 'false',
  LOG_LEVEL: 'error', YUI_APPROVALS_FILE: path.join(tmp, 'aprovacoes.json'), YUI_FACHADA_LOG: path.join(tmp, 'fachada.jsonl'), YUI_FUSO: 'America/Cuiaba',
  YUI_REMINDERS_FILE: path.join(tmp, 'lembretes.json'), YUI_DESKTOP: 'ativo', YUI_DESKTOP_LOG: path.join(tmp, 'desktop.jsonl'), YUI_HISTORICO_COMPARTILHADO: 'false',
  GROQ_API_KEY: 'gsk_teste_whatsapp_123456', YUI_VISION: 'off',
});
for (const k of ['YUI_WHATSAPP', 'YUI_EDICAO', 'YUI_POLICY_MODE', 'YUI_READ_ONLY', 'AI_BACKEND', 'AI_BASE_URL', 'YUI_FASE_D']) delete process.env[k];

const { initMemory } = await import('../src/core/index.js');
const { buildContext } = await import('../src/core/permissions.js');
const marcas = await import('../src/core/marcasDoHistorico.js');
const { montarPrevia, idDaPreviaNoTexto } = await import('../src/core/whatsapp/texto.js');
const { rotearWhatsAppDaDm, origemDaDm, vistaDaDm } = await import('../src/discord/whatsappDaDm.js');
const { despacharRotaDesktop, criarFioDoDesktop, falaAntesDaPergunta, semWhatsAppNoMaterial, CANAL_DESKTOP } = await import('../src/core/desktop/rotas.js');
const DA = await import('../src/discord/audioDaMensagem.js');
const TA = await import('../src/core/audio/transcreverAudio.js');
await initMemory();

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`  ok   ${name}`); };
const ler = (rel) => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');

const CONTATO = { id: 'c1', nome: 'Ana Exemplo', numero: '5500900001234', grupo: false };
const FRASE = 'ZEBRA-LILAS-4471';
const previa = (marca, texto = FRASE, id = 'K7Q2') => `${marca}\n${montarPrevia({ contato: CONTATO, texto, id, minutos: 5 })}`;
const PREVIA_DM = previa(marcas.MARCA_WHATSAPP_DISCORD);
const PREVIA_APP = previa(marcas.MARCA_WHATSAPP_APP);

// ───────────────────────── a DM ─────────────────────────
console.log('A DM do dono');

const msg = (id, content, autor = BOT) => ({ id: String(id), content, author: { id: autor, bot: autor === BOT } });
function mensagem({ id = 5000, cache = [], reference = null, attachments = [], snapshots = null, stickers = null, autor = DONO } = {}) {
  return {
    id: String(id), author: { id: autor, bot: false }, reference, attachments, channelId: 'dm-1', flags: { has: () => false },
    ...(snapshots ? { messageSnapshots: snapshots } : {}), ...(stickers ? { stickers } : {}),
    channel: { id: 'dm-1', messages: { cache: new Map(cache.map((m) => [m.id, m])) } },
  };
}
const origem = (interaction, o = {}) => origemDaDm({ interaction, type: 'mention', options: {}, userId: DONO, directToYui: true, ...o });
const vista = (interaction) => vistaDaDm({ interaction, botId: BOT });

await test('vista: a anterior do canal é a prévia (pelo id, não pela ordem do cache); mensagens depois desta não contam', async () => {
  const i = mensagem({ cache: [msg(4999, PREVIA_DM), msg(10, 'velha'), msg(5001, 'depois')] });
  assert.deepEqual(vista(i), { situacao: 'previa', id: 'K7Q2' });
  assert.equal(origem(i), 'digitado');
});

await test('vista: outra mensagem no meio (da Yui ou do próprio dono), prévia de outra pessoa e cache vazio', async () => {
  assert.deepEqual(vista(mensagem({ cache: [msg(4990, PREVIA_DM), msg(4999, 'Lembrete: beber água')] })), { situacao: 'outra' });
  assert.deepEqual(vista(mensagem({ cache: [msg(4990, PREVIA_DM), msg(4999, 'espera', DONO)] })), { situacao: 'outra' });
  assert.deepEqual(vista(mensagem({ cache: [msg(4999, PREVIA_DM, DONO)] })), { situacao: 'outra' }, 'só vale prévia escrita pela Yui');
  assert.deepEqual(vista(mensagem({ cache: [] })), { situacao: 'desconhecida' });
});

await test('vista: numa resposta vale a respondida (mesmo antiga, com outra no meio); respondida fora do cache = desconhecida', async () => {
  const cache = [msg(100, previa(marcas.MARCA_WHATSAPP_DISCORD, 'antiga', 'AB12')), msg(4999, PREVIA_DM)];
  assert.deepEqual(vista(mensagem({ cache, reference: { messageId: '100' } })), { situacao: 'previa', id: 'AB12' });
  assert.deepEqual(vista(mensagem({ cache, reference: { messageId: '100', type: 0 } })), { situacao: 'previa', id: 'AB12' });
  assert.deepEqual(vista(mensagem({ cache, reference: { messageId: '77' } })), { situacao: 'desconhecida' });
});

await test('origem: encaminhada, outro (comando, outro autor, fora de conversa direta), anexo (arquivo, bloco, figurinha) e digitado', async () => {
  assert.equal(origem(mensagem({ reference: { type: 1, messageId: '1' } })), 'encaminhado');
  assert.equal(origem(mensagem({ snapshots: new Map([['1', {}]]) })), 'encaminhado');
  assert.equal(origem(mensagem(), { type: 'slash' }), 'outro');
  assert.equal(origem(mensagem({ autor: '222' })), 'outro');
  assert.equal(origem({ ...mensagem(), webhookId: '1' }), 'outro');
  assert.equal(origem(mensagem(), { directToYui: false }), 'outro');
  assert.equal(origem(mensagem({ attachments: [{ name: 'foto.png', contentType: 'image/png' }] })), 'anexo');
  assert.equal(origem(mensagem(), { options: { attachmentBlock: 'x' } }), 'anexo');
  assert.equal(origem(mensagem({ stickers: new Map([['1', {}]]) })), 'anexo');
  assert.equal(origem(mensagem()), 'digitado');
});

await test('origem: a fala que veio de mensagem de voz é "audio" (também com a transcrição que falhou: nunca vira "digitado")', async () => {
  DA.audioDiscordDeps.fetch = async () => ({ ok: true, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(2000) });
  TA.transcricaoDeps.fetch = async () => new Response(JSON.stringify({ text: 'sim' }), { status: 200 });
  const voz = () => ({ name: 'voice-message.ogg', contentType: 'audio/ogg', size: 2000, url: 'https://cdn.discordapp.com/attachments/1/2/voice-message.ogg', waveform: 'AAAA', duration: 1 });
  const i = mensagem({ attachments: [voz()] });
  const r = await DA.transcreverAudioDaMensagem(i);
  assert.equal(r?.ok, true);
  assert.equal(origem(i), 'audio');
  TA.transcricaoDeps.fetch = async () => new Response('{}', { status: 500 });
  const falhou = mensagem({ attachments: [voz()] });
  await DA.transcreverAudioDaMensagem(falhou);
  assert.notEqual(origem(falhou), 'digitado');
});

function portaFalsa(responder = async () => ({ handled: true, text: 'resposta da porta' })) {
  const chamadas = [];
  return { chamadas, daDm: async (p) => { chamadas.push(p); return responder(p); }, doApp: async (p) => { chamadas.push(p); return responder(p); } };
}
const rotear = (interaction, ownQuestion, porta, o = {}) => rotearWhatsAppDaDm({ interaction, type: 'mention', options: {}, userId: DONO, ownQuestion, directToYui: true, porta, botId: BOT, ...o });

await test('a porta recebe só os fatos (texto, canal, origem, vista, id para não repetir) e a resposta dela volta sem mudar; handled false passa', async () => {
  const porta = portaFalsa();
  const r = await rotear(mensagem({ cache: [msg(4999, PREVIA_DM)] }), 'sim', porta);
  assert.deepEqual(r, { handled: true, text: 'resposta da porta' });
  assert.deepEqual(porta.chamadas, [{ userId: DONO, texto: 'sim', channelId: 'dm-1', origem: 'digitado', vista: { situacao: 'previa', id: 'K7Q2' }, idem: '5000' }]);
  assert.deepEqual(await rotear(mensagem(), 'oi', portaFalsa(async () => ({ handled: false }))), { handled: false });
});

await test('falha do canal no "sim" depois da prévia vira a frase do incerto; pedido forte vira "indisponível"; o resto segue o fluxo', async () => {
  const quebrada = portaFalsa(async () => { throw Object.assign(new Error(`timeout ${FRASE}`), { code: 'TIMEOUT' }); });
  const comPrevia = () => mensagem({ cache: [msg(4999, PREVIA_DM)] });
  const logs = [];
  for (const porta of [quebrada, null, portaFalsa(async () => undefined), portaFalsa(async () => ({ handled: true }))]) {
    const r = await rotear(comPrevia(), 'sim', porta, { logger: { warn: (m) => logs.push(m) } });
    assert.equal(r.handled, true, 'um "sim" de prévia nunca segue para a IA');
    assert.ok(r.text.startsWith(marcas.MARCA_WHATSAPP_DISCORD), r.text);
    assert.match(r.text, /Não sei se a mensagem saiu\. Confira no WhatsApp/);
  }
  assert.ok(logs.length > 0 && !logs.join('\n').includes(FRASE), 'o log não leva a mensagem do erro');
  const forte = await rotear(mensagem(), 'manda no whatsapp pra Ana que chego às 8', quebrada);
  assert.match(forte.text, /indisponível agora\. Não enviei nada\./);
  assert.ok(marcas.ehRespostaDoWhatsApp(forte.text));
  assert.deepEqual(await rotear(mensagem({ cache: [msg(4999, 'outra coisa')] }), 'sim', quebrada), { handled: false });
  assert.deepEqual(await rotear(mensagem(), 'que horas são?', quebrada), { handled: false });
});

// ───────────────────────── o histórico ─────────────────────────
console.log('O histórico do Discord');

await test('toLogEntries (resumos) pula a resposta marcada e o pedido a que ela respondeu', async () => {
  const { toLogEntries } = await import('../src/events/interactionCreate.js');
  const m = (id, content, autor, reference = null) => ({ id, content, author: { id: autor, username: autor, bot: autor === BOT }, reference, createdAt: new Date(0) });
  const saida = toLogEntries([m('1', 'bom dia', DONO), m('2', `manda no zap pra Ana: ${FRASE}`, DONO), m('3', PREVIA_DM, BOT, { messageId: '2' }), m('4', 'tudo certo', BOT)]);
  assert.deepEqual(saida.map((e) => e.content), ['bom dia', 'tudo certo']);
  // "processando" no texto da prévia não a esconde do resumo: é por ela que o pedido sai
  const { pickMessagesToSummarize } = await import('../src/handlers/chatIntents.js');
  const lista = [m('1', 'bom dia', DONO), m('5', 'Processando...', BOT), m('6', 'manda no zap pra Ana que o pagamento está processando', DONO),
    m('7', previa(marcas.MARCA_WHATSAPP_DISCORD, 'O pagamento está processando'), BOT, { messageId: '6' }), m('8', 'resume as últimas mensagens', DONO)];
  assert.deepEqual(toLogEntries(pickMessagesToSummarize(lista, { requesterId: DONO })).map((e) => e.content), ['bom dia']);
});

await test('messageCreate de verdade: o pedido que ainda espera na fila não vai no contexto da mensagem seguinte (e com a chave desligada nada muda)', async () => {
  globalThis.filaDoTeste = [];
  const stub = `data:text/javascript,${encodeURIComponent('export const addToQueue = (p) => { globalThis.filaDoTeste.push(p); }; export const getChannelSettings = () => null; export const getServerSettings = () => ({}); export const queueRefusalFor = () => null; export const refuseQueueRequest = () => {};')}`;
  const ganchos = registerHooks({ resolve: (s, c, next) => (s === '../handlers/llmHandler.js' && c.parentURL?.endsWith('/src/events/messageCreate.js') ? { url: stub, shortCircuit: true } : next(s, c)) });
  const { default: messageCreate } = await import('../src/events/messageCreate.js');
  ganchos.deregister();
  const client = { user: { id: BOT }, users: { cache: new Map() }, channels: { cache: new Map() }, guilds: { cache: new Map() } };
  const mapa = (l) => new Map(l.map((x) => [x.id, x]));
  const canal = [];
  const nova = (id, content, reference = null, autor = DONO) => ({
    id: String(id), content, reference, createdTimestamp: id, createdAt: new Date(), author: { id: autor, username: 'dono', tag: 'dono', bot: autor === BOT }, channelId: 'dm', guildId: null,
    attachments: new Map(), flags: { has: () => false }, mentions: { has: () => false, users: new Map(), roles: new Map(), channels: new Map() }, reply: async () => {},
    channel: { id: 'dm', sendTyping: async () => {}, messages: { cache: mapa(canal), fetch: async (o) => (typeof o === 'string' ? canal.find((x) => x.id === o) : mapa(canal.filter((x) => Number(x.id) < id).reverse().slice(0, o.limit))) } },
  });
  const pergunta = async (id) => { await messageCreate.execute(nova(id, 'e que horas são?'), client); return globalThis.filaDoTeste.pop(); };
  canal.push(nova(1000, 'bom dia, flor do dia'), nova(1001, `manda no zap pra Ana: ${FRASE}`), nova(1002, 'avisa a Ana que o exame deu positivo'));
  process.env.YUI_WHATSAPP = 'ativo';
  const ligada = await pergunta(1003);
  assert.ok(ligada.includes('flor do dia'), ligada);
  assert.ok(!ligada.includes(FRASE) && !ligada.includes('exame'), ligada);
  canal.push(nova(1004, 'Não conheço essa Ana.', { messageId: '1002' }, BOT)); // respondida pela IA: não era do WhatsApp e volta ao contexto
  assert.ok((await pergunta(1005)).includes('exame'));
  // o texto que responde "O que eu escrevo?" (e a correção depois da prévia) também espera na fila sem parecer um pedido
  canal.push(nova(1006, `${marcas.MARCA_WHATSAPP_DISCORD}\nO que eu escrevo para Ana Exemplo (final 1234)?`, null, BOT), nova(1007, 'a biópsia saiu'));
  assert.ok(!(await pergunta(1008)).includes('biópsia'));
  canal.push(nova(1009, `${marcas.MARCA_WHATSAPP_DISCORD}\nTudo bem, não enviei.`, null, BOT), nova(1010, 'me conta uma piada'));
  assert.ok((await pergunta(1011)).includes('piada'), 'depois de um aviso, a conversa é a de sempre');
  delete process.env.YUI_WHATSAPP;
  assert.ok((await pergunta(1012)).includes(FRASE), 'com a chave desligada, como hoje');
});

await test('messageCreate: os DOIS laços do histórico pulam a resposta marcada e a mensagem respondida', async () => {
  const src = ler('src/events/messageCreate.js');
  assert.match(src, /import \{[^}]*ehRespostaDoWhatsApp[^}]*\} from '\.\.\/core\/marcasDoHistorico\.js';/);
  assert.equal([...src.matchAll(/const doZap = idsDoWhatsApp\((?:sortedMessages|orderedRecent), client\.user\.id, await pedidoDeWhatsAppNaDm\(message\)\);/g)].length, 2);
  assert.match(src, /if \(doZap\.has\(msg\.id\)\) continue;/);
  assert.match(src, /if \(doZap\.has\(msg\.id\)\) return;/);
  assert.match(src, /function idsDoWhatsApp[\s\S]{0,500}ehRespostaDoWhatsApp\(m\.content\)[\s\S]{0,200}m\.reference\?\.messageId/);
});

await test('llmHandler: a Porta W vem antes da Continuidade e das outras confirmações, só para o dono na DM, atrás da chave e por import dinâmico', async () => {
  const src = ler('src/handlers/llmHandler.js');
  const w = src.indexOf('// Porta W (WhatsApp');
  const ordem = ['// Continuidade (YUI_CONTINUIDADE', '// Aprendizado (YUI_APRENDIZADO', '// Porta P (planos', '// Porta Y (live', '// Fase D (ações locais', '// Porta T (lembretes'].map((t) => src.indexOf(t));
  assert.ok(w > 0 && ordem.every((i) => i > w), `Porta W em ${w}; as outras em ${ordem}`);
  const porta = src.slice(w, src.indexOf('// Continuidade (YUI_CONTINUIDADE', w));
  assert.match(porta, /\['leitura', 'ativo'\]\.includes\(String\(process\.env\.YUI_WHATSAPP/);
  for (const re of [/!guildId && !options\.guildId && isOwnerId\(userId\)/, /!isVoice && interaction\?\.isVoice !== true/, /options\.radioMode !== true && options\.thirdPartyPrompt !== true/]) assert.match(porta, re);
  assert.doesNotMatch(porta.split('\n').find((l) => l.includes('YUI_WHATSAPP ||')), /ownQuestion|attachment/, 'passa também sem texto ou com anexo: a pendência tem de cair');
  assert.match(porta, /import\('\.\.\/discord\/whatsappDaDm\.js'\), import\('\.\.\/core\/whatsapp\/porta\.js'\)/);
  assert.match(porta, /descartarContinuidade\(userId, 'dm'\); descartarAprendizado\(userId, 'dm'\); clearForgetAllPending\(userId\);/);
  assert.match(porta, /faseDPadrao\(\)\.descartar\(userId\)/);
  assert.match(porta, /await unifiedReply\(zap\.text\);\s+return;/);
  assert.doesNotMatch(porta, /addToHistory|savePromptToHistory|recordContextTurn|captureFromUserText|registrarNaPonte/);
});

await test('cérebro e bot: a porta só liga com a chave, por import dinâmico; quem é o dono é decidido no cérebro', async () => {
  const cerebro = ler('src/cerebro.js');
  const i = cerebro.indexOf('// WhatsApp (YUI_WHATSAPP');
  const bloco = cerebro.slice(i, cerebro.indexOf('// Yui Desktop (YUI_DESKTOP', i));
  assert.match(bloco, /if \(zapLigado\(process\.env\)\) \{[\s\S]*await import\('\.\/core\/whatsapp\/servico\.js'\)/);
  assert.match(bloco, /channel\.handle\('whatsapp\.comando'[\s\S]*ehDono: isOwnerId\(userId\) \|\| userId === String\(ownerId\)[\s\S]*roles: \['bot'\], timeoutMs: 40_000/);
  assert.doesNotMatch(bloco, /ehDono: p/);
  assert.match(bloco, /descartarSugestaoPendente\(\)[\s\S]*descartarContinuidade\(userId, 'desktop'\); descartarAprendizado\(userId, 'desktop'\)[\s\S]*escritaLigada\(process\.env\)/);
  const bot = ler('src/discord/canalCerebro.js');
  assert.match(bot, /\['leitura', 'ativo'\]\.includes\(String\(process\.env\.YUI_WHATSAPP[\s\S]{0,120}import\('\.\.\/core\/whatsapp\/porta\.js'\)/);
  assert.match(bot, /channel\.request\('whatsapp\.comando'[^\n]*timeoutMs: 45_000/);
});

await test('Fase D: descartar(userId) recusa o ticket pendente e apaga a pergunta', async () => {
  const { criarFaseD } = await import('../src/core/orquestracao/acoesLocais.js');
  const decisoes = [];
  const faseD = criarFaseD({ env: { YUI_FASE_D: 'ativo' }, aprovacoes: { decide: (id, o) => decisoes.push([id, o.approve]) } });
  faseD._estado.pendentes.set(DONO, { tipo: 'confirmacao', ticketId: 't1', expira: Date.now() + 1000 });
  faseD.descartar(DONO);
  assert.deepEqual(decisoes, [['t1', false]]);
  assert.equal(faseD._estado.pendentes.size, 0);
});

await test('o laboratório trata o código do WhatsApp como sensível; as conversas do Desktop ficam fora do git', async () => {
  const { CAMINHOS_SENSIVEIS } = await import('../src/core/laboratorio/servico.js');
  assert.ok(CAMINHOS_SENSIVEIS.includes('src/core/whatsapp/') && CAMINHOS_SENSIVEIS.includes('src/discord/whatsappdadm.js'));
  assert.match(ler('.gitignore'), /^database\/desktop-conversas\/$/m);
});

// ───────────────────────── o Desktop e o celular ─────────────────────────
console.log('O Desktop e o celular');

const ctxDoDono = (plataforma = null) => ({ ...buildContext({ platform: 'api', userId: DONO, isDM: true }), principal: { tipo: 'aparelho', aparelhoId: 'ap-1', userId: DONO }, canal: 'desktop:owner', ...(plataforma ? { plataformaDoAparelho: plataforma } : {}) });
const cfg = { ctx: ctxDoDono(), deps: {} };
const srv = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  despacharRotaDesktop({ route: `${req.method} ${url.pathname}`, req, res, url, ctx: cfg.ctx, deps: { ligado: () => true, cache: { em: 0, valor: null }, ...cfg.deps } })
    .then((tratou) => { if (!tratou) { res.writeHead(418); res.end('{}'); } });
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
async function chat(body, headers = {}) {
  const res = await fetch(`${base}/v1/desktop/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const texto = await res.text();
  let json = null; try { json = JSON.parse(texto); } catch { /* */ }
  return { status: res.status, texto, resposta: json?.choices?.[0]?.message?.content ?? null };
}

/** Tudo que vai a algum modelo fica em `aoModelo`; o interpretador falso anota o que viu. */
function dubles(porta, extra = {}) {
  const aoModelo = [];
  const observadas = [];
  const anotar = (a) => { aoModelo.push(JSON.stringify(a, (k, v) => (k === 'ctx' || k === 'env' || typeof v === 'function' ? undefined : v))); };
  const fio = criarFioDoDesktop();
  return {
    aoModelo, observadas, fio,
    deps: {
      ai: { chatTurn: async (a) => { anotar(a); return { text: 'resposta da IA', researched: false }; }, isolatedChat: async (a) => { anotar(a); return 'título da IA'; } },
      modeloAgente: async (a) => { anotar(a); a.porModelo?.('m'); return { message: { role: 'assistant', content: 'resposta do modelo' }, usage: {} }; },
      yuiLocal: { conversar: async (a) => { anotar(a.messages); return { message: { role: 'assistant', content: 'resposta local' }, usage: {} }; } },
      observador: { iniciar: ({ fala }) => { observadas.push(fala); return null; } },
      fio, montarMemoria: () => '', capturar: () => {}, servidor: null, ...(porta ? { whatsapp: porta } : {}), ...extra,
    },
  };
}
const usar = (d, ctx = ctxDoDono()) => { cfg.deps = d.deps; cfg.ctx = ctx; };
const conversaGravada = (id) => fs.readFileSync(path.join(tmp, 'desktop-conversas', fs.readdirSync(path.join(tmp, 'desktop-conversas')).find((f) => f.startsWith(id))), 'utf8');
const u = (content) => ({ role: 'user', content });
const a = (content) => ({ role: 'assistant', content });
const HISTORICO = [u('bom dia'), a('oi'), u(`manda no zap pra Ana: ${FRASE}`), a(PREVIA_APP), u('sim'), a(`${marcas.MARCA_WHATSAPP_APP}\nEnviei para Ana Exemplo (final 1234). Já foi entregue.`)];
const semVazar = (textos, onde) => { for (const t of textos) for (const s of [FRASE, 'Ana Exemplo', 'final 1234', 'manda no zap']) assert.ok(!t.includes(s), `${s} foi parar em: ${onde}`); };
const TOOLS = [{ type: 'function', function: { name: 'Read', description: 'Lê', parameters: { type: 'object', properties: {} } } }];

await test('chave off: responde igual a hoje e a porta nunca é chamada', async () => {
  delete process.env.YUI_WHATSAPP;
  const porta = portaFalsa();
  const d = dubles(porta); usar(d);
  const r = await chat({ messages: [u('manda no whatsapp pra Ana que chego às 8')] });
  assert.equal(r.status, 200, r.texto);
  assert.equal(r.resposta, 'resposta da IA');
  assert.equal(porta.chamadas.length, 0);
  assert.equal(d.observadas.length, 1);
});

await test('chave ligada: responde pela porta, sem IA nem interpretador, e a conversa e o fio guardam só as linhas neutras', async () => {
  process.env.YUI_WHATSAPP = 'ativo';
  const porta = portaFalsa(async () => ({ handled: true, text: PREVIA_APP, kind: 'previa' }));
  const d = dubles(porta); usar(d);
  const r = await chat({ messages: [u(`manda no zap pra Ana: ${FRASE}`)] }, { 'x-yui-conversa': 'abababababab1111' });
  assert.equal(r.status, 200, r.texto);
  assert.ok(r.resposta.startsWith(marcas.MARCA_WHATSAPP_APP) && r.resposta.includes(`\`\`\`\n${FRASE}\n\`\`\``), r.resposta);
  assert.equal(idDaPreviaNoTexto(r.resposta), 'K7Q2', 'a resposta que o app devolve no histórico continua sendo reconhecida');
  assert.equal(porta.chamadas[0].conversa, 'app:ap-1:abababababab1111');
  assert.deepEqual([porta.chamadas[0].superficie, porta.chamadas[0].origem, porta.chamadas[0].vista], ['desktop', 'digitado', { situacao: 'desconhecida' }]);
  assert.equal(d.aoModelo.length, 0);
  assert.equal(d.observadas.length, 0, 'o interpretador não vê o pedido');
  const gravada = conversaGravada('abababababab1111');
  assert.ok(gravada.includes('[pedido sobre o WhatsApp]') && gravada.includes('[resposta sobre o WhatsApp, fora desta conversa]'));
  semVazar([gravada], 'conversa gravada');
  await chat({ messages: [u(`manda no zap pra Ana: ${FRASE}`)] });
  assert.deepEqual(d.fio.ler(CANAL_DESKTOP).map((m) => m.content), ['[pedido sobre o WhatsApp]', '[resposta sobre o WhatsApp, fora desta conversa]']);
});

await test('a regra do prompt (nunca fingir que enviou) só existe com a chave ligada', async () => {
  const { whatsappRule, buildConversationSystemPrompt } = await import('../src/core/ai/promptConversa.js');
  for (const v of [undefined, '', 'off', 'sim', '1']) assert.equal(whatsappRule({ YUI_WHATSAPP: v }), '');
  for (const v of ['leitura', 'ativo', ' ATIVO ']) assert.match(whatsappRule({ YUI_WHATSAPP: v }), /NUNCA diga que enviou, vai enviar ou leu/);
  const antes = process.env.YUI_WHATSAPP;
  try {
    delete process.env.YUI_WHATSAPP;
    assert.doesNotMatch(buildConversationSystemPrompt().withMemory, /\[WHATSAPP\]/);
    process.env.YUI_WHATSAPP = 'ativo';
    assert.match(buildConversationSystemPrompt().withMemory, /\[WHATSAPP\]/);
  } finally { if (antes === undefined) delete process.env.YUI_WHATSAPP; else process.env.YUI_WHATSAPP = antes; }
});

await test('a regra neutra não ensina a pedir: vai também no servidor e na call', async () => {
  const { whatsappRule } = await import('../src/core/ai/promptConversa.js');
  const r = whatsappRule({ YUI_WHATSAPP: 'ativo' });
  assert.match(r, /só para o dono e só em conversa particular/);
  assert.doesNotMatch(r, /para NOME|peça para repetir|no zap/);
});

await test('como pedir: só com a chave ligada e a fala citando o WhatsApp', async () => {
  const { comoPedirWhatsApp } = await import('../src/core/ai/promptConversa.js');
  const { reconhecerPedidoDeWhatsApp } = await import('../src/core/whatsapp/pedido.js');
  const lendo = { YUI_WHATSAPP: 'leitura' };
  const ativo = { YUI_WHATSAPP: ' Ativo ' };
  for (const v of [undefined, '', 'off', 'sim']) assert.equal(comoPedirWhatsApp('cadê meu zap', { YUI_WHATSAPP: v }), '');
  for (const f of ['você tem acesso ao meu WhatsApp?', 'e o Whats', 'queria saber do zapzap', 'olha o wpp aí', 'ZAP?']) assert.match(comoPedirWhatsApp(f, lendo), /^\n\n\[WHATSAPP DO DONO\]:/, f);
  for (const f of ['como uso o zapier?', 'que zapeada', 'bom dia', '', null, undefined]) assert.equal(comoPedirWhatsApp(f, ativo), '', String(f));
  for (const env of [lendo, ativo]) {
    const bloco = comoPedirWhatsApp('meu zap', env);
    assert.ok(bloco.length <= 700, String(bloco.length));
    assert.match(bloco, /nada foi lido nem enviado agora/);
    assert.match(bloco, /Nunca diga que você não tem acesso ao WhatsApp/);
    // o que o bloco sugere o código tem de reconhecer
    for (const [, frase] of bloco.matchAll(/"([^"]+)"/g)) if (/zap/.test(frase)) assert.equal(reconhecerPedidoDeWhatsApp(frase.replace('NOME', 'Ana'))?.tipo, 'ler', frase);
  }
  assert.match(comoPedirWhatsApp('meu zap', lendo), /Enviar está desligado/);
  assert.doesNotMatch(comoPedirWhatsApp('meu zap', lendo), /manda no WhatsApp para/);
  assert.match(comoPedirWhatsApp('meu zap', ativo), /manda no WhatsApp para NOME: TEXTO/);
  const antes = process.env.YUI_WHATSAPP;
  try {
    process.env.YUI_WHATSAPP = 'leitura';
    assert.ok(comoPedirWhatsApp('meu zap'), 'sem o env, vale o do processo');
  } finally { if (antes === undefined) delete process.env.YUI_WHATSAPP; else process.env.YUI_WHATSAPP = antes; }
});

await test('a vista no app (ignorando tool): prévia, outra mensagem no meio, e o celular', async () => {
  const porta = portaFalsa();
  usar(dubles(porta), ctxDoDono('android'));
  await chat({ messages: [u('x'), a(PREVIA_APP), { role: 'tool', content: 'r', tool_call_id: '1' }, u('sim')] });
  await chat({ messages: [u('x'), a(PREVIA_APP), u('espera'), a('tá'), u('sim')] });
  await chat({ messages: [u('x'), a(PREVIA_APP), u('espera'), u('sim')] });
  await chat({ messages: [u('sim')] });
  assert.deepEqual(porta.chamadas.map((c) => c.vista), [{ situacao: 'previa', id: 'K7Q2' }, { situacao: 'outra' }, { situacao: 'outra' }, { situacao: 'outra' }], 'sem o id da conversa, sem histórico não vale');
  await chat({ messages: [u('sim')] }, { 'x-yui-conversa': 'abababababab1112' });
  assert.deepEqual(porta.chamadas.at(-1).vista, { situacao: 'desconhecida' }, 'com o id, a conversa já foi conferida');
  assert.equal(porta.chamadas[0].superficie, 'celular');
});

await test('sem serviço ou com o serviço quebrado: "sim" de prévia e pedido forte nunca vão à IA; o resto segue', async () => {
  const quebrada = portaFalsa(async () => { throw new Error(FRASE); });
  const d = dubles(quebrada); usar(d);
  assert.match((await chat({ messages: [u('x'), a(PREVIA_APP), u('sim')] })).resposta, /Não sei se a mensagem saiu/);
  assert.match((await chat({ messages: [u('manda no whatsapp pra Ana que chego')] })).resposta, /indisponível agora/);
  assert.equal(d.aoModelo.length, 0);
  assert.equal((await chat({ messages: [u('que dia é hoje?')] })).resposta, 'resposta da IA');
});

await test('o que é do WhatsApp sai antes de ir à programadora, ao programa, à Yui local e ao chat de sempre (mesmo com a chave off)', async () => {
  delete process.env.YUI_WHATSAPP;
  const mensagens = [...HISTORICO, u('continua o código')];
  for (const [nome, corpo, headers] of [
    ['yui-programador', { model: 'yui-programador', tools: TOOLS, messages: mensagens }, {}],
    ['programa', { messages: mensagens }, { 'x-yui-origem': 'programa', 'x-yui-programa': 'editor' }],
    ['yui local', { model: 'yui-local-32k', messages: mensagens }, {}],
    ['agente', { tools: TOOLS, messages: mensagens }, {}],
    ['chat', { messages: mensagens }, {}],
  ]) {
    const d = dubles(null); usar(d);
    const r = await chat(corpo, headers);
    assert.equal(r.status, 200, `${nome}: ${r.texto}`);
    assert.ok(d.aoModelo.length > 0, nome);
    semVazar(d.aoModelo, nome);
  }
});

await test('com a chave ligada, origem programa, continuação, retomada e subagente nunca chegam à porta', async () => {
  process.env.YUI_WHATSAPP = 'ativo';
  const porta = portaFalsa();
  const pedido = 'manda no whatsapp pra Ana que chego';
  const chamada = { id: 'c1', type: 'function', function: { name: 'Read', arguments: '{}' } };
  for (const [corpo, headers] of [
    [{ messages: [u(pedido)] }, { 'x-yui-origem': 'programa' }],
    [{ tools: TOOLS, messages: [u(pedido), { role: 'assistant', content: null, tool_calls: [chamada] }, { role: 'tool', tool_call_id: 'c1', content: 'ok' }] }, {}],
    [{ messages: [u(pedido), a('feito'), u('This harness-generated checkpoint\n<summary>x</summary>')] }, {}],
    [{ model: 'yui-programador', tools: TOOLS, messages: [u(pedido)] }, {}],
  ]) {
    usar(dubles(porta));
    const r = await chat(corpo, headers);
    assert.equal(r.status, 200, r.texto);
  }
  assert.equal(porta.chamadas.length, 0);
});

await test('compactar da programadora, título e sugestão do app não levam o WhatsApp à IA', async () => {
  const material = `<conversation>\n[User]: bom dia\n\n[Assistant]: oi\n\n[User]: manda no zap pra Ana: ${FRASE}\n\n[Assistant]: ${PREVIA_APP}\n\n[User]: corrija o login\n</conversation>\n\nUse this EXACT format:\n## Goal`;
  const limpo = semWhatsAppNoMaterial(material);
  semVazar([limpo], 'material');
  assert.ok(limpo.includes('[User]: bom dia') && limpo.includes('[User]: corrija o login') && limpo.includes('## Goal'), limpo);
  const c = dubles(null); usar(c);
  assert.equal((await chat({ model: 'yui-programador', messages: [u(material)] }, { 'x-yui-tarefa': 'compactar' })).status, 200);
  assert.equal(c.aoModelo.length, 1);
  semVazar(c.aoModelo, 'compactar');
  const t = dubles(null); usar(t);
  const titulo = await chat({ messages: [u(`Title character budget: 60\n\nUser prompt:\nmanda no zap pra Ana: ${FRASE}\n\nAssistant response (if available):\n${PREVIA_APP}`)] });
  assert.equal(titulo.resposta, 'WhatsApp');
  const s = dubles(null); usar(s);
  const sugestao = await chat({ prompt_cache_key: 'plugin-complete:1', messages: [{ role: 'system', content: 'sugira' }, u(material)] });
  assert.equal(sugestao.resposta, '');
  assert.equal(t.aoModelo.length + s.aoModelo.length, 0);
});

await test('só CITAR a frase da marca não apaga nada: resumo, título e sugestão seguem como hoje', async () => {
  delete process.env.YUI_WHATSAPP;
  const citacao = `A constante vale "${marcas.MARCA_WHATSAPP_APP.slice(1, -1)}". Decidimos renomear a função.`;
  const material = `<conversation>\n[User]: abra o arquivo das marcas\n\n[Assistant]: ${citacao}\n</conversation>`;
  assert.equal(semWhatsAppNoMaterial(material), material);
  const d = dubles(null); usar(d);
  assert.equal((await chat({ messages: [u(`Title character budget: 60\n\nUser prompt:\nabra o arquivo\n\nAssistant response (if available):\n${citacao}`)] })).resposta, 'título da IA');
  assert.equal((await chat({ prompt_cache_key: 'plugin-complete:2', messages: [{ role: 'system', content: 'sugira' }, u(`User: abra o arquivo\nAssistant: ${citacao}`)] })).resposta, 'título da IA');
  const s = dubles(null); usar(s);
  assert.equal((await chat({ prompt_cache_key: 'plugin-complete:3', messages: [{ role: 'system', content: 'sugira' }, u(`User: manda no zap pra Ana\nAssistant: ${PREVIA_APP}`)] })).resposta, '');
  assert.equal(s.aoModelo.length, 0);
});

await test('conversa citada na fala: o trecho com WhatsApp sai inteiro, também da fala de agora; o que vem antes e depois fica', () => {
  const bloco = (linhas) => `<session_reference name="conversa" session="s1">\nReferenced conversation "x" (s1). 2 messages shown in order, newest last.\n\n${linhas}\n</session_reference>`;
  const comZap = bloco(`user: resume meu zap\nassistant: o trecho termina com </session_reference> mesmo\nassistant: ${marcas.MARCA_WHATSAPP_APP}\nBruno Teste: ${FRASE}`);
  const semZap = bloco('user: abra o arquivo\nassistant: aberto');
  const [texto, partes] = marcas.semWhatsApp([
    { role: 'user', content: `continua daquela conversa\n\n${semZap}\n\n${comZap}\n\n<file_lines>auth.js</file_lines>` },
    { role: 'user', content: [{ type: 'text', text: 'e esta' }, { type: 'text', text: comZap }] },
  ]).map((m) => JSON.stringify(m.content));
  for (const t of [texto, partes]) assert.doesNotMatch(t, new RegExp(`${FRASE}|Bruno|resume meu zap`));
  for (const fica of [/^"continua daquela conversa/, /abra o arquivo/, /auth\.js/]) assert.match(texto, fica);
  // o material da compactação é uma fala só, com a conversa inteira dentro
  const [material] = marcas.semWhatsApp([{ role: 'user', content: `<conversation>\n[User]: olha\n\n${comZap}\n\n[Assistant]: li o auth.js\n\n[User]: e esta\n\n${comZap}\n</conversation>\n\nFormato: 1. objetivo` }]).map((m) => m.content);
  assert.doesNotMatch(material, new RegExp(FRASE));
  assert.match(material, /li o auth\.js[\s\S]*<\/conversation>\n\nFormato: 1\. objetivo$/);
  assert.match(partes, /e esta/);
  const comum = [{ role: 'user', content: `continua\n\n${semZap}` }];
  assert.equal(marcas.semWhatsApp(comum), comum);
});

await test('a voz do app não leva a resposta do WhatsApp ao serviço de fala; as outras respostas seguem como hoje', async () => {
  const falados = [];
  usar({ deps: { limiteDeFala: () => false, falar: async (t) => { falados.push(t); return { ok: true, wav: Buffer.from('RIFF'), segundos: 1, provedor: 'x' }; } } });
  const falar = (texto) => fetch(`${base}/v1/desktop/audio/fala`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ texto }) });
  const muda = await falar(PREVIA_APP);
  assert.equal(muda.status, 422);
  assert.match(await muda.text(), /nada-a-falar/);
  // o app do celular tira a formatação antes de pedir a voz
  const { tirarMarcas } = await import('../apps/yui-app/movel/markdownLogic.ts');
  const semFormato = tirarMarcas(PREVIA_APP, { semCodigo: true }).trim();
  assert.ok(!semFormato.startsWith('*'));
  assert.equal((await falar(semFormato)).status, 422);
  assert.equal((await falar('Bom dia!')).status, 200);
  assert.deepEqual(falados, ['Bom dia!']);
});

await test('o que veio do WhatsApp nunca conta como dito pelo dono', async () => {
  const mensagens = [u('quem falou?'), a(`${marcas.MARCA_WHATSAPP_APP}\nQual deles?`), u('o segundo')];
  assert.equal(falaAntesDaPergunta(mensagens), null);
  assert.equal(falaAntesDaPergunta(marcas.semWhatsApp(mensagens)), null);
});

// ───────────────────────── de ponta a ponta: o serviço de verdade e o WhatsApp falso ─────────────────────────
console.log('De ponta a ponta no Desktop');

await test('pedido, prévia, "sim", envio; a conversa gravada, os logs e as aprovações não levam o conteúdo', async () => {
  process.env.YUI_WHATSAPP = 'ativo';
  const { iniciarWhatsApp } = await import('../src/core/whatsapp/servico.js');
  const { criarWhatsAppFalso } = await import('./_whatsapp-falso.js');
  const falso = criarWhatsAppFalso({ contatos: [{ ...CONTATO, nomePublico: null, lid: null }] });
  const logs = [];
  const logger = { info: (...x) => logs.push(x.join(' ')), warn: (...x) => logs.push(x.join(' ')), error: (...x) => logs.push(x.join(' ')), debug: (...x) => logs.push(x.join(' ')) };
  const servico = iniciarWhatsApp({ env: process.env, logger, adaptador: falso.adaptador });
  const d = dubles(servico); usar(d);
  const cabecalho = { 'x-yui-conversa': 'abababababab2222' };
  const pedido = `manda no whatsapp pra Ana Exemplo: ${FRASE}`;
  const primeira = await chat({ messages: [u(pedido)] }, cabecalho);
  assert.ok(idDaPreviaNoTexto(primeira.resposta), primeira.resposta);
  assert.equal(falso.enviados.length, 0, 'nada sai sem o "sim"');
  const segunda = await chat({ messages: [u(pedido), a(primeira.resposta), u('sim')] }, cabecalho);
  assert.match(segunda.resposta, /Enviei para Ana Exemplo \(final 1234\)/);
  assert.equal(falso.enviados.length, 1);
  assert.equal(falso.enviados[0].texto, FRASE);
  assert.equal(falso.enviados[0].destino, 'c1');
  assert.equal(d.aoModelo.length, 0);
  const arquivos = [process.env.YUI_APPROVALS_FILE, process.env.YUI_FACHADA_LOG, process.env.YUI_AUDIT_FILE].filter((f) => fs.existsSync(f)).map((f) => fs.readFileSync(f, 'utf8'));
  assert.ok(arquivos.length >= 2, 'os arquivos conferidos existem mesmo');
  semVazar([conversaGravada('abababababab2222'), logs.join('\n'), ...arquivos], 'disco ou log');
  assert.deepEqual(falso.proibidas, []);
});

await test('ler pelo Desktop, celular e DM: a frase da mensagem guardada fica só na resposta, em nada que se guarda ou vai a modelo', async () => {
  const { iniciarWhatsApp } = await import('../src/core/whatsapp/servico.js');
  const { criarWhatsAppFalso } = await import('./_whatsapp-falso.js');
  const { toLogEntries } = await import('../src/events/interactionCreate.js');
  const guardadas = (quantas, texto) => Array.from({ length: quantas }, (_, i) => ({
    conversa: 'c1', id: `r${i}`, autor: 'c1', autorNome: null, minha: false, quando: Date.now() - 60_000 + i, texto, midia: null, cortado: false,
  }));
  const logs = [];
  const logger = Object.fromEntries(['info', 'warn', 'error', 'debug'].map((n) => [n, (...x) => logs.push(x.join(' '))]));
  const originais = {};
  for (const n of ['log', 'info', 'warn', 'error']) { originais[n] = console[n]; console[n] = (...x) => logs.push(x.join(' ')); }
  const guardado = [];
  const aosModelos = [];
  let conversa = 0;
  try {
    // poucas mensagens vão como são; muitas, resumidas: nas duas a frase aparece na resposta
    for (const [quantas, texto] of [[2, FRASE], [9, 'assunto']]) {
      const falso = criarWhatsAppFalso({ contatos: [{ ...CONTATO, nomePublico: null, lid: null }], mensagens: guardadas(quantas, texto) });
      const resumir = async (c) => ({ ok: true, itens: c.map((x) => ({ n: x.n, resumo: `falou de ${FRASE}`, pedeResposta: false })) });
      const servico = iniciarWhatsApp({ env: process.env, logger, adaptador: falso.adaptador, resumir });
      for (const plataforma of [null, 'android']) {
        const id = `cdcdcdcdcdcd${String(++conversa).padStart(4, '0')}`;
        const cabecalho = { 'x-yui-conversa': id };
        const d = dubles(servico, { capturar: (...x) => guardado.push(JSON.stringify(x, (k, v) => (k === 'ctx' || k === 'env' ? undefined : v))) });
        usar(d, ctxDoDono(plataforma));
        const lida = await chat({ messages: [u('o que a Ana Exemplo disse?')] }, cabecalho);
        assert.ok(lida.resposta.startsWith(marcas.MARCA_WHATSAPP_APP) && lida.resposta.includes(FRASE), lida.resposta);
        assert.equal(d.aoModelo.length + d.observadas.length, 0);
        const historico = [u('o que a Ana Exemplo disse?'), a(lida.resposta)];
        assert.equal((await chat({ messages: [...historico, u('que dia é hoje?')] }, cabecalho)).resposta, 'resposta da IA');
        await chat({ messages: [{ role: 'system', content: 'sugira' }, u(`User: oi\nAssistant: ${lida.resposta}`)], prompt_cache_key: `plugin-complete:${id}` });
        await chat({ messages: [u(`Title character budget: 60\n\nUser prompt:\noi\n\nAssistant response (if available):\n${lida.resposta}`)] });
        const material = semWhatsAppNoMaterial(`<conversation>\n[User]: o que a Ana Exemplo disse?\n\n[Assistant]: ${lida.resposta}\n\n[User]: siga\n</conversation>`);
        aosModelos.push(...d.aoModelo);
        guardado.push(material, conversaGravada(id), JSON.stringify(d.fio.ler(CANAL_DESKTOP)));
      }
      const porta = { daDm: (p) => servico.daDm({ ...p, ehDono: true }) };
      const lida = await rotear(mensagem({ id: 7000 + quantas }), 'o que a Ana Exemplo disse?', porta, { logger });
      assert.ok(lida.text.startsWith(marcas.MARCA_WHATSAPP_DISCORD) && lida.text.includes(FRASE), lida.text);
      assert.ok(lida.text.length < 1900, 'uma mensagem só: uma segunda parte sairia sem a marca');
      const m = (id, content, autor, reference = null) => ({ id, content, author: { id: autor, username: autor, bot: autor === BOT }, reference, createdAt: new Date(0) });
      guardado.push(JSON.stringify(toLogEntries([m('1', 'o que a Ana Exemplo disse?', DONO), m('2', lida.text, BOT, { messageId: '1' })]).map((e) => e.content)));
      assert.deepEqual(falso.proibidas, []);
    }
  } finally { Object.assign(console, originais); }
  for (const f of [process.env.YUI_APPROVALS_FILE, process.env.YUI_FACHADA_LOG, process.env.YUI_AUDIT_FILE, process.env.YUI_DESKTOP_LOG]) if (fs.existsSync(f)) guardado.push(fs.readFileSync(f, 'utf8'));
  for (const [onde, textos] of [['pedido a um modelo', aosModelos], ['disco, memória ou histórico', guardado], ['log', logs]]) {
    for (const t of textos) assert.ok(!t.includes(FRASE), `a frase foi parar em: ${onde}`);
  }
  assert.ok(aosModelos.length >= 4 && logs.some((l) => l.includes('whatsapp: leitura')), 'as conferências têm o que conferir');
});

await test('pela DM, com o serviço de verdade: a prévia dela é reconhecida no "sim" seguinte e o envio sai uma vez só', async () => {
  const { iniciarWhatsApp } = await import('../src/core/whatsapp/servico.js');
  const { criarWhatsAppFalso } = await import('./_whatsapp-falso.js');
  const falso = criarWhatsAppFalso();
  const servico = iniciarWhatsApp({ env: process.env, adaptador: falso.adaptador });
  const porta = { daDm: (p) => servico.daDm({ ...p, ehDono: true }) }; // o cérebro é quem calcula ehDono
  const primeira = await rotear(mensagem({ id: 6000 }), `manda no whatsapp pra Ana Exemplo: ${FRASE}`, porta);
  assert.ok(primeira.text.startsWith(marcas.MARCA_WHATSAPP_DISCORD) && idDaPreviaNoTexto(primeira.text), primeira.text);
  const cache = [msg(6001, primeira.text)];
  assert.match((await rotear(mensagem({ id: 6002, cache }), 'sim', porta)).text, /Enviei para Ana Exemplo \(final 1234\)/);
  assert.match((await rotear(mensagem({ id: 6004, cache: [...cache, msg(6003, 'Enviei')], reference: { messageId: '6001' } }), 'sim', porta)).text, /já foi enviada/);
  assert.equal(falso.enviados.length, 1);
  assert.equal(falso.enviados[0].texto, FRASE);
  assert.deepEqual(falso.proibidas, []);
});

await new Promise((r) => srv.close(r));
console.log(`\n${passed} testes OK`);
process.exit(0);
