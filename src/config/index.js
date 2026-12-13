import dotenv from 'dotenv';
import { currentGeminiModel, GEMINI_FAST, GEMINI_SMART } from '../utils/geminiModels.js';
import path from 'path';

dotenv.config();

/**
 * Campos lidos do ambiente A CADA USO (recarga sem reinício, etapa 2, 12/12/2026): o painel muda a chave e quem lê o campo já vê o valor novo,
 * sem reiniciar. Atribuir um valor (só os testes fazem isso) fixa esse valor neste processo, como nos getters do export padrão.
 */
function lidoNaHora(alvo, campos) {
  for (const [nome, ler] of Object.entries(campos)) {
    let fixado = false;
    let valor;
    Object.defineProperty(alvo, nome, { enumerable: true, configurable: true, get: () => (fixado ? valor : ler()), set: (v) => { fixado = true; valor = v; } });
  }
  return alvo;
}

export const config = {
  discord: {
    token: process.env.DISCORD_TOKEN || '',
    clientId: process.env.DISCORD_CLIENT_ID || '',
    guildId: process.env.DISCORD_GUILD_ID || '',
    // Prefixo para comandos por mensagem de texto (ex: "+yui diario").
    // Deixe vazio para desativar esse modo e usar só os Slash Commands (/yui-...).
    prefix: process.env.COMMAND_PREFIX ?? '+yui',
  },
  database: {
    // Pasta onde ficam os arquivos .db, um por domínio (ex: core.db,
    // newswire.db, gta-diario.db, gta-semanal.db). Cada jogo/domínio novo
    // adicionado no futuro ganha seu próprio arquivo dentro desta pasta,
    // sem misturar tabelas de jogos diferentes no mesmo banco.
    dir: process.env.DATABASE_DIR || './database',
  },
  environment: process.env.NODE_ENV || 'development',
  // Habilita/desabilita a verificação automática do Rockstar Newswire
  // no scheduler. Padrão: false (desativado). O motor continua disponível
  // para uso manual via /gta-semanal fonte:newswire. Lido na hora: o agendador religa só essa parte quando o painel muda.
  newswire: lidoNaHora({}, {
    enabled: () => process.env.NEWSWIRE_ENABLED === 'true',
    intervalMinutes: () => parseInt(process.env.NEWSWIRE_INTERVAL_MINUTES || '30', 10),
  }),
  ai: {
    // Compatível com qualquer endpoint no formato OpenAI /chat/completions:
    // LM Studio local (ex: http://localhost:1234/v1), OpenAI, OpenRouter, etc.
    baseUrl: process.env.AI_BASE_URL || '',
    apiKey: process.env.AI_API_KEY || '',
    model: process.env.AI_MODEL || '',
    maxTokens: parseInt(process.env.AI_MAX_TOKENS || '1500', 10),
    // Nome que a IA vai usar para se referir a si mesma e a "personalidade"
    // base dela. Pode ser customizado livremente aqui no .env, sem tocar
    // em código.
    botName: process.env.AI_BOT_NAME || 'Yui',
    systemPrompt: process.env.AI_SYSTEM_PROMPT || '',
    // Pasta onde você pode soltar arquivos .txt/.md com dicas, builds,
    // buffs/debuffs, etc. A Yui lê tudo automaticamente antes de responder.
    knowledgeDir: process.env.AI_KNOWLEDGE_DIR || './knowledge',
  },
  // A chave e o intervalo são lidos na hora (o painel muda sem reiniciar; o agendador religa só a tarefa do YouTube).
  // Polling interval em minutos para checagem de canais cadastrados
  youtube: lidoNaHora({}, {
    apiKey: () => process.env.YOUTUBE_API_KEY || '',
    intervalMinutes: () => parseInt(process.env.YOUTUBE_INTERVAL_MINUTES || '5', 10),
  }),
  // O segredo e o intervalo são lidos na hora (o token é pedido de novo quando o segredo muda: src/handlers/twitchApiHandler.js).
  // Polling interval em minutos para checagem de streamers (1-2 min recomendado)
  twitch: lidoNaHora({ clientId: process.env.TWITCH_CLIENT_ID || '' }, {
    clientSecret: () => process.env.TWITCH_CLIENT_SECRET || '',
    intervalMinutes: () => parseInt(process.env.TWITCH_INTERVAL_MINUTES || '2', 10),
  }),
  weekly: lidoNaHora({
    // Reserva do ciclo agendado: quando o Reddit não responde, publica o semanal do GTABase (GTA_WEEKLY_GTABASE=false desliga).
    gtabaseFallback: process.env.GTA_WEEKLY_GTABASE !== 'false',
    // Frequência de verificação em minutos (default: 30).
    intervalMinutes: parseInt(process.env.GTA_WEEKLY_INTERVAL_MINUTES || '30', 10),
    // User-Agent identificável exigido pelo Reddit.
    userAgent:
      process.env.REDDIT_USER_AGENT ||
      'nodejs:yui-gta-bot:1.0 (by /u/your_reddit_username)',
  }, {
    // Habilita/desabilita a busca semanal do r/gtaonline via Reddit (lido na hora: o agendador religa só o semanal).
    enabled: () => process.env.GTA_WEEKLY_ENABLED !== 'false',
  }),
};

// Ligado/desligado lido na hora (item 6 das lacunas do painel): só 'true' e 'false' contam; outro valor vale o padrão.
const lerLigado = (nome, padrao) => {
  const v = String(process.env[nome] ?? '').trim().toLowerCase();
  return v === 'true' ? true : v === 'false' ? false : padrao;
};
const AUTOMOD_MODOS = ['off', 'mcp', 'trigger', 'both'];
const fixados = new Map();
const fixadoOu = (nome, ler) => (fixados.has(nome) ? fixados.get(nome) : ler());

// Chaves lidas na hora (getters): o painel pode adicionar chaves sem reiniciar a Yui.
const keyList = (...names) => [...new Set(names.flatMap((n) => String(process.env[n] || '').split(',')).map((key) => key.trim()).filter(Boolean))];

// Compatibilidade com os módulos legados da Hikari, que usam configuração
// achatada e importação default.
export default {
  ...config,
  discordToken: config.discord.token,
  discordClientId: config.discord.clientId,
  prefix: config.discord.prefix,
  botName: config.ai.botName,
  ownerId: process.env.OWNER_ID || '',
  ownerIds: (process.env.OWNER_IDS || '').split(',').map((id) => id.trim()).filter(Boolean),
  // Recarga sem reinício, etapa 2 (12/12/2026): os Termos de Uso, os modelos e a chave do AI Horde passam a ser lidos a cada uso (o painel muda sem reiniciar;
  // o Gateway de IA é refeito à parte, em src/gateway/index.js). Atribuir fixa o valor neste processo (só os testes fazem isso).
  get requireTos() { return fixadoOu('requireTos', () => process.env.REQUIRE_TOS !== 'false'); },
  set requireTos(v) { fixados.set('requireTos', v); },
  // Lacunas do painel, item 6 (26/11/2026): estes eram fixos aqui e o painel do Discord só os mudava na memória (e no JSON antigo desta pasta, que nada lê).
  // Agora vêm do COFRE do painel (src/core/painelConfig.js; o Discord e o painel web gravam lá) e são lidos A CADA USO (getters). Sem a variável, o
  // padrão de sempre. Nomes YUI_* novos: os antigos (SAVE_HISTORY, DEFAULT_AUTOMOD...) nunca foram lidos e não voltam a valer de surpresa.
  // Atribuir (config.saveHistory = false) fixa o valor neste processo: só os testes fazem isso (para nunca escrever no historico.txt real).
  get saveHistory() { return fixadoOu('saveHistory', () => lerLigado('YUI_SALVAR_HISTORICO', true)); },
  set saveHistory(v) { fixados.set('saveHistory', v); },
  get defaultAutoMod() { return fixadoOu('defaultAutoMod', () => lerLigado('YUI_AUTOMOD_PADRAO', true)); },
  set defaultAutoMod(v) { fixados.set('defaultAutoMod', v); },
  get automodMode() { return fixadoOu('automodMode', () => { const m = String(process.env.YUI_AUTOMOD_MODO_PADRAO ?? '').trim().toLowerCase(); return AUTOMOD_MODOS.includes(m) ? m : 'both'; }); },
  set automodMode(v) { fixados.set('automodMode', v); },
  get sendEnvironmentInfo() { return fixadoOu('sendEnvironmentInfo', () => lerLigado('YUI_IA_CONTEXTO_DO_SERVIDOR', true)); },
  set sendEnvironmentInfo(v) { fixados.set('sendEnvironmentInfo', v); },
  get keepMusicEmbed() { return fixadoOu('keepMusicEmbed', () => lerLigado('YUI_MUSICA_MANTER_CARTAO', true)); },
  set keepMusicEmbed(v) { fixados.set('keepMusicEmbed', v); },
  get appealChannelId() { return fixadoOu('appealChannelId', () => { const id = String(process.env.YUI_CANAL_APELACOES ?? '').trim(); return /^\d{17,20}$/.test(id) ? id : ''; }); },
  set appealChannelId(v) { fixados.set('appealChannelId', v); },
  localLlmUrl: process.env.LOCAL_LLM_URL || process.env.AI_BASE_URL || 'http://localhost:1234/v1/chat/completions',
  get localLlmModel() { return fixadoOu('localLlmModel', () => process.env.LOCAL_LLM_MODEL || process.env.AI_MODEL || 'local-model'); },
  set localLlmModel(v) { fixados.set('localLlmModel', v); },
  lmStudioApiKey: process.env.LM_STUDIO_API_KEY || process.env.AI_API_KEY || '',
  geminiUrl: process.env.GEMINI_URL || 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
  get geminiModel() { return fixadoOu('geminiModel', () => currentGeminiModel(process.env.GEMINI_MODEL, GEMINI_FAST)); },
  set geminiModel(v) { fixados.set('geminiModel', v); },
  get geminiModelFallback() { return fixadoOu('geminiModelFallback', () => currentGeminiModel(process.env.GEMINI_MODEL_FALLBACK, GEMINI_SMART)); },
  set geminiModelFallback(v) { fixados.set('geminiModelFallback', v); },
  // Aceita GEMINI_API_KEYS (várias, para rotação) e GEMINI_API_KEY (uma ou várias), como na documentação.
  get geminiApiKeys() { return keyList('GEMINI_API_KEYS', 'GEMINI_API_KEY'); },
  hfApiUrl: process.env.HF_API_URL || 'https://router.huggingface.co/v1/chat/completions',
  get hfModel() { return fixadoOu('hfModel', () => process.env.HF_MODEL || 'Qwen/Qwen2.5-72B-Instruct'); },
  set hfModel(v) { fixados.set('hfModel', v); },
  get hfToken() { return process.env.HF_TOKEN || ''; },
  get groqApiKeys() { return keyList('GROQ_API_KEY'); },
  groqApiUrl: process.env.GROQ_API_URL || 'https://api.groq.com/openai/v1/chat/completions',
  get groqModel() { return fixadoOu('groqModel', () => process.env.GROQ_MODEL || 'openai/gpt-oss-120b'); },
  set groqModel(v) { fixados.set('groqModel', v); },
  hordeUrl: process.env.HORDE_URL || 'https://stablehorde.net/api/v2/generate/text/async',
  get hordeApiKey() { return fixadoOu('hordeApiKey', () => process.env.HORDE_API_KEY || '0000000000'); },
  set hordeApiKey(v) { fixados.set('hordeApiKey', v); },
  braveApiKey: process.env.BRAVE_API_KEY || '',
  get togetherApiKey() { return process.env.TOGETHER_API_KEY || ''; },
  // Aceita STABILITY_API_KEYS (várias) e STABILITY_API_KEY (uma ou várias).
  get stabilityApiKeys() { return keyList('STABILITY_API_KEYS', 'STABILITY_API_KEY'); },
  hordeImageApiKey: process.env.HORDE_IMAGE_API_KEY || '',
  get cloudflareAccountId() { return process.env.CLOUDFLARE_ACCOUNT_ID || ''; },
  get cloudflareApiToken() { return process.env.CLOUDFLARE_API_TOKEN || ''; },
  cloudflareModel: process.env.CLOUDFLARE_MODEL || '@cf/meta/llama-3.1-8b-instruct-fast',
  ytdlpCookiesPath: process.env.YTDLP_COOKIES_PATH || '',
  ytdlpExtraFlags: ['--ignore-config', '--js-runtimes', 'node', '--remote-components', 'ejs:github'],
  isOwner: (id) => id && (id === process.env.OWNER_ID || (process.env.OWNER_IDS || '').split(',').map((v) => v.trim()).includes(id)),
  // Usada pelo imageHandler: escolhe uma chave ao acaso (balanceamento de créditos entre várias chaves).
  getStabilityKey: () => {
    const keys = keyList('STABILITY_API_KEYS', 'STABILITY_API_KEY');
    return keys.length ? keys[Math.floor(Math.random() * keys.length)] : null;
  },
  isAutomodWhitelisted: (id) => id && (id === process.env.OWNER_ID || (process.env.OWNER_IDS || '').split(',').map((v) => v.trim()).includes(id)),
};
