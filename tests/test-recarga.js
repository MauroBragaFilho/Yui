// Ajustes do painel que valem SEM reiniciar: o cérebro avisa o bot (sem valores) e o bot relê o cofre. Dublês, sem rede, cofre temporário.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-recarga-'));
const ARQ = path.join(DIR, 'painel-config.json');
process.env.YUI_PAINEL_CONFIG_FILE = ARQ;
process.env.YUI_PAINEL_CONFIG_DPAPI = 'false';

const cfg = await import('../src/core/painelConfig.js');
const lists = await import('../src/handlers/listAssistant.js');
const { startBotChannel, applyPanelSettingsChange } = await import('../src/discord/canalCerebro.js');
const { createCerebroAdmin } = await import('../src/cerebro/painel.js');

let ok = 0;
let falhas = 0;
async function test(nome, fn) {
  fs.rmSync(ARQ, { force: true });
  cfg.esquecerParaTeste();
  cfg.usarProtetorParaTeste(null);
  try { await fn(); ok += 1; console.log(`  ok  ${nome}`); }
  catch (e) { falhas += 1; console.error(`  FALHOU  ${nome}\n${e.stack}`); }
}
const gravar = (valores) => fs.writeFileSync(ARQ, JSON.stringify({ version: 1, valores, alteradoEm: {} }));
const mudo = { info() {}, warn() {}, error() {}, debug() {} };

await test('a lista das chaves que valem na hora é fechada; privacidade de voz pede reinício', () => {
  const vivas = cfg.CATALOGO.filter((c) => !c.reinicio).map((c) => c.chave).sort();
  // item 2 das lacunas do painel (26/11/2026): + YUI_AUTOMOD_AI_BAN, YUI_LISTS_ENABLED, YUI_MEMORY_ENABLED, YUI_REMINDERS_ENABLED, YUI_RESEARCH_ENABLED e YUI_VISION (lidas a cada uso nos dois processos)
  // item 6 (26/11/2026): + a configuração da IA do painel do Discord (YUI_IA_*: lida a cada uso SÓ pelo bot) e os getters de src/config/index.js (YUI_AUTOMOD_PADRAO,
  // YUI_AUTOMOD_MODO_PADRAO, YUI_CANAL_APELACOES, YUI_SALVAR_HISTORICO, YUI_MUSICA_MANTER_CARTAO); os leitores são conferidos em tests/test-painel-ia-discord.js
  const IA = ['YUI_IA_CONTEXTO_DO_SERVIDOR', 'YUI_IA_GEMINI_MAX_TOKENS', 'YUI_IA_GEMINI_TEMPERATURA', 'YUI_IA_GEMINI_TIMEOUT_MS', 'YUI_IA_HF_MAX_TOKENS', 'YUI_IA_HF_TEMPERATURA', 'YUI_IA_HF_TIMEOUT_MS',
    'YUI_IA_LMSTUDIO_MAX_TOKENS', 'YUI_IA_LMSTUDIO_TEMPERATURA', 'YUI_IA_LMSTUDIO_TIMEOUT_MS', 'YUI_IA_MOSTRAR_MODELO',
    'YUI_IA_MOSTRAR_MODELO_PENSANDO', 'YUI_IA_POLLINATIONS_MAX_TOKENS', 'YUI_IA_POLLINATIONS_TIMEOUT_MS', 'YUI_IA_RETENTATIVAS'];
  // recarga sem reinício, etapa 2 (12/12/2026): 5 já eram lidas a cada uso (grupo a) e 54 são religadas só na parte que as usa (grupo b, src/core/recargaAoVivo.js);
  // cada parte é conferida em tests/test-recarga-modulos.js
  const ETAPA2 = [
    'BRAVE_API_KEY', 'TAVILY_API_KEY', 'YUI_FACHADA', 'YUI_APRENDIZADO', 'YUI_LACO_DM', 'YOUTUBE_INTERVAL_MINUTES', 'TWITCH_INTERVAL_MINUTES', 'GTA_WEEKLY_ENABLED',
    'NEWSWIRE_ENABLED', 'YUI_MORNING_REPORT', 'YUI_MORNING_REPORT_HOUR', 'YUI_HEALTH_REPORT', 'YUI_FUSO', 'YTDLP_AUTO_UPDATE', 'YTDLP_UPDATE_HOUR', 'YUI_TTS_ENABLED',
    'YUI_TTS_GEMINI', 'YUI_TTS_GEMINI_MODELO', 'YUI_TTS_GEMINI_TETO', 'YUI_TTS_OMNIROUTE', 'YUI_TTS_CLOUD', 'YUI_TTS_OMNIROUTE_KEEPALIVE_MINUTES', 'YUI_TTS_ESPERA_429_S', 'YUI_TTS_OMNIROUTE_ESTILO', 'YUI_TTS_OMNIROUTE_MODELO', 'YUI_TTS_OMNIROUTE_VOZ', 'YUI_TTS_OMNIROUTE_TETO_DIA',
    'YUI_TTS_OMNIROUTE_TIMEOUT_MS', 'YUI_TTS_AZURE_VOICE', 'YUI_TTS_EDGE_VOICE', 'YUI_TTS_SAPI_RATE', 'YUI_TTS_MAX_CHARS', 'YUI_TTS_MAX_SENTENCES', 'YUI_TTS_MAX_SENTENCE_CHARS', 'YUI_TTS_MAX_SECONDS',
    'YUI_TTS_USER_GAP_SECONDS', 'YUI_TTS_USER_PER_MIN', 'YUI_TTS_GUILD_PER_MIN', 'YUI_TTS_GLOBAL_PER_MIN', 'YUI_TTS_BARGE_IN', 'YUI_TTS_BARGE_IN_MS', 'AZURE_SPEECH_KEY', 'AZURE_SPEECH_REGION',
    'YUI_ALERTS_COOLDOWN_MINUTES', 'YUI_ALERTAS_EVENTOS', 'YUI_ALERTAS_EVENTOS_MS', 'YUI_ALERTA_DISCO_GB', 'YUI_ALERTA_RAM_MB', 'YUI_ALERTA_RAM_MIN', 'YUI_ALERTA_INTERNET_ALVO', 'YUI_MONITORES_MS',
    'GEMINI_MODEL', 'GEMINI_MODEL_FALLBACK', 'GROQ_MODEL', 'HF_MODEL', 'LOCAL_LLM_MODEL', 'NVIDIA_API_KEY', 'YOUTUBE_API_KEY',
    'TWITCH_CLIENT_SECRET', 'REQUIRE_TOS', 'YUI_CONTEXT_ENABLED',
  ];
  assert.deepEqual(vivas, [...['REDDIT_FETCH_MODE', 'YUI_ALERTS', 'YUI_AUTOMOD_AI_BAN', 'YUI_AVISOS_FILTRO', 'YUI_AVISOS_POR_DIA', 'YUI_CLIMA', 'YUI_CLIMA_CIDADE_PADRAO', 'YUI_CONTEXT_MAX_CHARS', 'YUI_CONTEXT_MAX_TURNS',
    'YUI_CONTEXT_TTL_HOURS', 'YUI_CONTINUIDADE', 'YUI_DL_MAX_CONCURRENT', 'YUI_DL_MAX_FILESIZE_MB', 'YUI_DL_MAX_MINUTES', 'YUI_DL_TIMEOUT_SECONDS', 'YUI_FASE_D', 'YUI_GOOGLE_ESCRITA', 'YUI_GOOGLE_ALTERAR', 'YUI_GOOGLE_APP_PUBLICADO', 'YUI_GOOGLE', 'YUI_HISTORICO_COMPARTILHADO', 'YUI_HISTORICO_DIAS', 'YUI_DESKTOP_AREAS_LIVRES',
    // pasta segura do Yui Desktop (12/12/2026): YUI_DESKTOP_AREAS_LIVRES é lida a cada pedido do app (areasLivres em desktopAutorizar.js); conferida em tests/test-areas-livres.js
    // live dos amigos, etapa 1 (28/11/2026): YUI_LIVE_AMIGOS é lida a cada pedido pelo serviço (no cérebro ou no processo único); conferida em tests/test-live-amigos.js
    'YUI_IA_REFAZER_RECUSA', 'YUI_IMAGE_PER_HOUR', 'YUI_INTERPRETADOR', 'YUI_LISTS_ENABLED', 'YUI_LIVE_AMIGOS', 'YUI_LIVE_AMIGOS_LIVE',
    // entrada na live do dono (01/12/2026): YUI_LIVE_DONO_AUTO e YUI_LIVE_DONO_CANAL_ID são lidas a cada evento do avisador (process.env); conferidas em tests/test-live-dono-auto.js
    'YUI_LIVE_DONO_AUTO', 'YUI_LIVE_DONO_CANAL_ID', 'YUI_LIVE_ENTRADA_AUTO', 'YUI_LIVE_ENTRADA_AUTO_PRAZO_MS', 'YUI_MEMORY_ENABLED', 'YUI_LETRAS', 'YUI_MONITORES_RESERVA', 'YUI_PESQUISA_POR_INTENCAO', 'YUI_REMINDERS_ENABLED', 'YUI_RESEARCH_ENABLED',
    // entrega E (27/11/2026, item 3 v2): YUI_PLANOS_PAINEL é lida a cada pedido só pela API do painel (o bot nunca a lê); conferida em tests/test-painel-acoes.js
    'YUI_PLANOS_PAINEL',
    // Fase E (28/11/2026): os limites das tarefas persistentes são lidos a cada tique pelo orquestrador (cérebro); conferidos em tests/test-tarefas.js
    'YUI_TAREFAS_COTA_IA_DIA', 'YUI_TAREFAS_CPU_MAX', 'YUI_TAREFAS_ENTREGA', 'YUI_TAREFAS_RAM_MIN_MB', 'YUI_TAREFAS_SIMULTANEAS',
    // entrega F (27/11/2026, item 11): YUI_APP_IMAGEM é lida a cada pedido só pela API (a pré-rota e a ferramenta de imagem do chat); conferida em tests/test-imagem-app.js
    'YUI_APP_IMAGEM',
    // artes melhores (27/12/2026): YUI_ARTES é lida a cada pedido de imagem só pelo bot (artesLigadas em src/handlers/artes.js); conferida em tests/test-artes.js
    'YUI_ARTES',
    // entrega F parte 2 (27/11/2026, item 14): YUI_GOOGLE_REAUTORIZAR_PAINEL é lida a cada pedido só pela API (as rotas de reautorizar o Google); conferida em tests/test-painel-google.js
    'YUI_GOOGLE_REAUTORIZAR_PAINEL',
    // Fase H (28/11/2026): YUI_SYNC_OFFLINE é lida a cada pedido só pela API (POST /v1/sync/acoes); conferida em tests/test-sync-offline.js
    'YUI_SYNC_OFFLINE',
    // leitura do chat da live em fluxo (28/11/2026): YUI_YOUTUBE_LEITURA é lida a cada entrada na live, só pelo serviço da live (cérebro); conferida em tests/test-youtube-fluxo.js
    // Fase F (28/11/2026): YUI_MEMORIA_V2, YUI_AVISOS_AGRUPAR e YUI_AVISOS_RESUMO_MIN são lidas a cada uso; conferidas em tests/test-memoria-v2.js e tests/test-avisos-agrupar.js
    'YUI_MEMORIA_V2', 'YUI_AVISOS_AGRUPAR', 'YUI_AVISOS_RESUMO_MIN',
    // ponte de conversa (Fase 2, bloco 4): YUI_PONTE_DE_CONVERSA é lida a cada uso (cérebro e processo único); conferida em tests/test-ponte-de-conversa.js
    'YUI_PONTE_DE_CONVERSA',
    // porta da rede de casa (12/12/2026): YUI_REDE_DE_CASA é lida a cada 15 s pelo vigia de src/core/api/redeDeCasa.js (cérebro, onde a API roda); conferida em tests/test-rede-de-casa.js
    'YUI_REDE_DE_CASA',
    // estado ao vivo no Yui Desktop (13/12/2026): YUI_DESKTOP_ESTADO_VIVO é lida a cada pedido de GET /v1/desktop/estado, a cada batida do fluxo e a cada atividade rastreada (só o cérebro); conferida em tests/test-desktop-estado-vivo.js
    'YUI_DESKTOP_ESTADO_VIVO',
    // acabamento da voz (13/12/2026): YUI_VOZ_DSP é lida a cada fala (bot, no pcmFor de src/services/tts/index.js, e núcleo, em core/audio/falarTexto.js); conferida em tests/test-tts-dsp.js
    'YUI_VOZ_DSP',
    'YUI_SILENCIO', 'YUI_SKILLS', 'YUI_UPLOAD_LIMIT_MB', 'YUI_VISION', 'YUI_VOZ_REENTRAR', 'YUI_YOUTUBE_LEITURA', 'YUI_YT_LIVE_AUTO_EDIT_MIN',
    // letras (04/12/2026): GENIUS_ACCESS_TOKEN é lida a cada pedido de letra pelo src/core/letras/genius.js (bot e cérebro); conferida em tests/test-letras.js
    'GENIUS_ACCESS_TOKEN',
    // ações para o celular (S8, 21/12/2026): TOMTOM_API_KEY é lida a cada pedido de rota pelo src/core/celular/tomtom.js (só o cérebro); conferida em tests/test-celular-apps.js
    'YUI_CELULAR_FERRAMENTAS', // lida a cada pedido do chat do celular (ferramentasNoCelular em desktop/rotas.js); conferida em tests/test-celular-ferramentas.js
    'TOMTOM_API_KEY', 'YUI_CELULAR_APPS', 'YUI_CELULAR_ROTAS_POR_HORA', // as duas chaves do celular são lidas a cada pedido (d.env em desktop/rotas.js e rotasPorHora)
    // letras num canal de servidor (12/12/2026): YUI_LETRAS_SERVIDOR é lida a cada pedido de letra pela porta do Discord (bot); conferida em tests/test-letras.js
    'YUI_LETRAS_SERVIDOR',
    // chave paga do Gemini (30/12/2026): YUI_GEMINI_PAGO refaz o roteador do Gateway (CHAVES_DO_GATEWAY) e é lida a cada imagem; o teto é lido a cada pedido; conferidas em tests/test-gemini-pago.js
    'YUI_GEMINI_PAGO', 'YUI_GEMINI_PAGO_TETO'], ...IA,
    'YUI_AUTOMOD_MODO_PADRAO', 'YUI_AUTOMOD_PADRAO', 'YUI_CANAL_APELACOES', 'YUI_MUSICA_MANTER_CARTAO', 'YUI_SALVAR_HISTORICO', ...ETAPA2].sort());
  assert.ok(cfg.CATALOGO.filter((c) => c.chave.startsWith('YUI_VOZ_') && c.chave !== 'YUI_VOZ_REENTRAR' && c.chave !== 'YUI_VOZ_DSP').every((c) => c.reinicio));
  for (const chave of ['YUI_CONTEXT_TTL_HOURS', 'YUI_CONTEXT_MAX_CHARS', 'YUI_CONTEXT_MAX_TURNS']) assert.match(cfg.CATALOGO.find((c) => c.chave === chave).descricao, /apaga de vez/);
});

// (até 12/12/2026 o exemplo de chave que pede reinício era YUI_FUSO; com a recarga sem reinício, etapa 2, ele vale na hora e o exemplo passou a YUI_VOZ_PRAZO_S)
await test('o bot atualiza só as chaves ao vivo; remover devolve o original do .env', () => {
  const env = { YUI_CLIMA_CIDADE_PADRAO: 'do-env', YUI_VOZ_PRAZO_S: '20' };
  gravar({ YUI_CLIMA_CIDADE_PADRAO: 'na-subida' });
  cfg.aplicarPainelConfig(env);
  gravar({ YUI_CLIMA_CIDADE_PADRAO: 'nova', YUI_VOZ_PRAZO_S: '45', YUI_VOZ_UNIFICADA: 'true', YUI_APP_COMANDOS: 'true', YUI_ALERTS: 'false' });
  assert.deepEqual(cfg.recarregarAoVivo(env).sort(), ['YUI_ALERTS', 'YUI_CLIMA_CIDADE_PADRAO']);
  assert.deepEqual(env, { YUI_CLIMA_CIDADE_PADRAO: 'nova', YUI_VOZ_PRAZO_S: '20', YUI_ALERTS: 'false' });
  gravar({});
  cfg.recarregarAoVivo(env);
  assert.deepEqual(env, { YUI_CLIMA_CIDADE_PADRAO: 'do-env', YUI_VOZ_PRAZO_S: '20' });
});

await test('chave que pede reinício, removida do painel, continua no bot até reiniciar', () => {
  const env = { YUI_VOZ_PRAZO_S: '20' };
  gravar({ YUI_VOZ_PRAZO_S: '45' });
  cfg.aplicarPainelConfig(env);
  gravar({});
  assert.deepEqual(cfg.recarregarAoVivo(env), []);
  assert.equal(env.YUI_VOZ_PRAZO_S, '45');
});

await test('cofre ilegível: não mexe em nada', () => {
  const env = {};
  gravar({ YUI_CLIMA: 'false' });
  cfg.aplicarPainelConfig(env);
  fs.writeFileSync(ARQ, '{quebrado');
  assert.equal(cfg.recarregarAoVivo(env), null);
  assert.deepEqual(env, { YUI_CLIMA: 'false' });
  const avisos = [];
  assert.equal(applyPanelSettingsChange({ info() {}, warn: (m) => avisos.push(m) }, { env }), null);
  assert.equal(avisos.length, 1);
  assert.doesNotMatch(avisos[0], /false|quebrado/);
});

await test('com o cofre protegido, abre uma vez por mudança (reconexão sem mudança não abre)', () => {
  let aberturas = 0;
  cfg.usarProtetorParaTeste({ rotulo: 'falso', proteger: (s) => Buffer.from(s).toString('base64'), abrir: (s) => { aberturas += 1; return Buffer.from(s, 'base64').toString(); } });
  const dono = { YUI_PAINEL_CONFIG_DPAPI: 'true' };
  const bot = {};
  cfg.definir('YUI_CLIMA', 'false', dono);
  aberturas = 0;
  cfg.recarregarAoVivo(bot);
  cfg.recarregarAoVivo(bot);
  assert.equal(aberturas, 1);
  assert.equal(bot.YUI_CLIMA, 'false');
});

await test('cofre que não abre: o mesmo arquivo só é tentado de novo depois da espera', () => {
  let aberturas = 0;
  let quebrado = true;
  cfg.usarProtetorParaTeste({ rotulo: 'falso', proteger: (s) => s, abrir: (s) => { aberturas += 1; if (quebrado) throw new Error('dpapi'); return s; } });
  fs.writeFileSync(ARQ, JSON.stringify({ version: 2, dados: JSON.stringify({ valores: { YUI_CLIMA: 'false' } }) }));
  const env = {};
  let t = 1000;
  const agora = () => t;
  for (let i = 0; i < 3; i += 1) assert.equal(cfg.recarregarAoVivo(env, { agora }), null);
  assert.equal(aberturas, 1);
  quebrado = false;
  t += cfg.ESPERA_FALHA_MS;
  assert.deepEqual(cfg.recarregarAoVivo(env, { agora }), ['YUI_CLIMA']);
  assert.equal(aberturas, 2);
});

await test('cérebro dono das listas: o bot pede a ele mesmo com a chave antiga', async () => {
  const eventos = new Map();
  const pedidos = [];
  const canal = { handle() {}, on: (n, fn) => eventos.set(n, fn), onState() {}, request: async (m) => { pedidos.push(m); return { handled: true, text: 'do cérebro' }; } };
  startBotChannel({ getClient: () => null, logger: mudo, connect: () => canal, idemFile: null });
  eventos.get('listas.dono')({ cerebro: true });
  const r = await lists.routeLists({ text: 'mostra minhas listas', userId: '123456789' }, { env: { YUI_APP_COMANDOS: 'false' } });
  assert.equal(r.text, 'do cérebro');
  assert.deepEqual(pedidos, ['lists.route']);
  lists.setListsRemote(null);
});

await test('YUI_APP_COMANDOS não muda em execução (um só escritor de listas); a tela mostra o salvo', () => {
  const env = { YUI_APP_COMANDOS: 'false' };
  const r = cfg.definir('YUI_APP_COMANDOS', 'true', env);
  assert.equal(r.reinicio, true);
  assert.equal(env.YUI_APP_COMANDOS, 'false');
  assert.equal(cfg.descrever(env).itens.find((i) => i.chave === 'YUI_APP_COMANDOS').valor, 'true');
  cfg.aplicarPainelConfig(env); // a subida seguinte
  assert.equal(env.YUI_APP_COMANDOS, 'true');
  cfg.remover('YUI_APP_COMANDOS', env);
  assert.equal(env.YUI_APP_COMANDOS, 'true');
  assert.equal(cfg.descrever(env).itens.find((i) => i.chave === 'YUI_APP_COMANDOS').valor, 'false');
});

await test('o bot relê no aviso do cérebro e ao (re)conectar', () => {
  const eventos = new Map();
  let aoEstado = null;
  const canal = { handle() {}, on: (n, fn) => eventos.set(n, fn), onState: (fn) => { aoEstado = fn; }, request: async () => ({}) };
  delete process.env.YUI_CLIMA_CIDADE_PADRAO;
  startBotChannel({ getClient: () => null, logger: mudo, connect: () => canal, idemFile: null });
  gravar({ YUI_CLIMA_CIDADE_PADRAO: 'pelo-aviso' });
  eventos.get('painel.settingsChanged')({});
  assert.equal(process.env.YUI_CLIMA_CIDADE_PADRAO, 'pelo-aviso');
  gravar({ YUI_CLIMA_CIDADE_PADRAO: 'pela-reconexao' });
  aoEstado({ state: 'disconnected' });
  assert.equal(process.env.YUI_CLIMA_CIDADE_PADRAO, 'pelo-aviso');
  aoEstado({ state: 'open' });
  assert.equal(process.env.YUI_CLIMA_CIDADE_PADRAO, 'pela-reconexao');
  gravar({});
  eventos.get('painel.settingsChanged')({});
  assert.equal(process.env.YUI_CLIMA_CIDADE_PADRAO, undefined);
});

await test('o cérebro avisa sem valores depois de salvar e remover; botConectado diz a verdade; falha não avisa', async () => {
  const emitidos = [];
  let conectado = 1;
  const channel = { request: async () => ({}), isConnected: () => conectado > 0, emit: (...a) => { emitidos.push(a); return conectado; } };
  const base = {
    configSet: async (_c, chave) => ({ ok: true, chave, reinicio: chave === 'YUI_VOZ_PRAZO_S' }),
    configRemove: async () => { throw new Error('recusado'); },
  };
  const admin = createCerebroAdmin({ channel, base });
  assert.equal((await admin.configSet({}, 'YUI_CLIMA', 'valor-que-nao-vai')).botConectado, true);
  assert.deepEqual(emitidos, [['painel.settingsChanged', {}, { role: 'bot' }]]);
  conectado = 0;
  assert.equal((await admin.configSet({}, 'YUI_CLIMA', 'false')).botConectado, false);
  assert.equal('botConectado' in (await admin.configSet({}, 'YUI_VOZ_PRAZO_S', '45')), false);
  const antes = emitidos.length;
  await assert.rejects(admin.configRemove({}, 'YUI_CLIMA'));
  assert.equal(emitidos.length, antes);
  conectado = 1;
  const outro = createCerebroAdmin({ channel, base: { configRemove: async () => ({ ok: true, chave: 'YUI_CLIMA', reinicio: false }) } });
  assert.equal((await outro.configRemove({}, 'YUI_CLIMA')).botConectado, true);
});

fs.rmSync(DIR, { recursive: true, force: true });
console.log(`\n${ok} ok, ${falhas} falha(s)`);
process.exit(falhas ? 1 : 0);
