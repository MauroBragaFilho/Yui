import axios from 'axios';
import { recordInteraction } from '../core/interactionStats.js';
import { contextFromDiscord, buildMemoryBlock, captureFromUserText, isMemoryEnabled } from '../core/discordAdapter.js';
import { memory as coreMemory, audit as coreAudit } from '../core/index.js';
import { forgetUserContext } from '../core/context/contextStore.js';
import { registrarNoHistorico, neutralizarParaHistorico, apagarDoHistorico } from '../core/historico.js';
import { continuidadeLigada, rotearContinuidade, descartarContinuidade } from '../core/continuidade.js';
import { aprendizadoLigado, rotearAprendizado, descartarAprendizado } from '../core/memory/aprendizado.js';
import { canalLigado, classificarPedidoDoCanal } from '../integrations/youtube/index.js';
import { detectMemoryIntent, runMemoryIntent, hasForgetAllPending, clearForgetAllPending, detectSummaryRequest, takeSummaryQuota, pickMessagesToSummarize, detectGtaIntent, detectRadioIntent } from './chatIntents.js';
import { runGtaIntent, buildGtaModelPrompt } from './gtaChat.js';
import { buscarConhecimento, tirarCodigos } from '../utils/knowledgeBase.js';
import { contextoDeVeiculoParaConversa } from '../services/gta/vehicles/contextoDeVeiculos.js';
import { buildThirdPartyLogPrompt, fenceUntrustedWeb } from './llmSafety.js';
import { resolveMentions, neutralizeMassMentions } from '../discord/mentions.js';
import { restoreMentionIds } from '../utils/mentions.js';
import { alertOwner } from '../core/alerts.js';
import { buildPersonaPrompt } from '../core/persona.js';
import { toolsDefinitionText, toolsCompactText, radioPromptBlock, buildConversationSystemPrompt, searchOfferedFor, LIMITS_REACHED_TEXT } from '../core/ai/promptConversa.js';
import { localPrivadaLigada, chamarLocalPrivada, fallbackLocalPrivada, ErroRotaLocalFechada } from '../core/ai/localPrivada.js';
import { LIMITES_PADRAO_CADEIA } from '../core/ai/limitesTokens.js';
import { ligarAjustesDaCadeia, lerAjusteIa, maxTokensDoPainel, VARIAVEIS_GERAIS } from '../core/ai/ajustesIa.js';
import { stripThinking as stripThinkingCore, extractThinkingFallback, isSystemReply, EMPTY_REPLY_TEXT, corrigirAfirmacaoSemAcao } from '../core/ai/limpezaResposta.js';
import { isChatRemote, createRemoteTurn, isRemoteTurn, isCerebroUnavailable, CEREBRO_UNAVAILABLE_TEXT, forgetVoiceInCerebro } from '../discord/turnoCerebro.js';
import { processandoStore, conversaDe as processandoConversaDe } from '../discord/processandoGuardado.js';
import { comecarADigitar } from '../discord/digitando.js';
import { vozUnificadaOn, ferramentaVozAutorizada, inserirItemVoz, AVISO_DM_PRIVADA, AVISO_DM_FALHOU, FRASE_LEMBRETE_NA_CALL, pedidoDeLeituraDeLembretes } from './audienciaVoz.js';
import { getGateway, gatewayInChain } from '../gateway/index.js';
// Gateway único (fase 1): em modo separado (YUI_CEREBRO_EXTERNO) o bot não usa a cadeia antiga; o texto vai pelo AI Manager (backend "gateway") e o rádio pelo Gateway em processo.
import { cerebroExterno } from '../discord/modoSeparado.js';
import * as aiManager from '../core/ai/manager.js';
import fs from 'fs';
import { gravarJsonSeguro, lerJsonComCopia } from '../utils/jsonSeguro.js';
import path from 'path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
import { smartSearchDetailed, createWebContextMemo, searchForAgent, fetchPageContent, isBlacklisted, buildSearchContext as buildSearchContextCore } from './searchManager.js';
import { searchWeb } from '../search/providers.js';
// Agente de pesquisa: detectores puros (searchIntent) e laço limitado com resposta final garantida (researchAgent). Nenhum dos dois importa este arquivo (sem ciclo).
import { runResearch, readResearchConfig, createUserGuard, privateSearchAllowed, privateDirectAllowed, failureMessage as researchFailureMessage } from './researchAgent.js';
import { preRouteDecision, privateDirectDecision, recoveryPlan, inspectFinalGuard, finalGuard, finalGuardDetailed, userNeedsAnswer, buildNoPromiseRetryPrompt, buildSearchQuery, isRawToolLeak, NEED_TOPIC_REPLY, VOICE_REFUSAL, searchFailureNote } from './searchIntent.js';
import { isOwnerId } from '../core/permissions.js';
// Lista de mods (Minecraft): o CÓDIGO procura cada nome no Modrinth e monta a lista com os links (Porta M, antes da Porta A).
import { routeModList } from './modListResolver.js';
import { routeLibrary } from './libraryIntent.js';
import { rotearLetraDoDiscord, letraEmVezDaMusica } from './letrasHandler.js';
import { routeLists } from './listAssistant.js';
import { planosLigados, pedidoDePlano } from '../core/planos/pedido.js';
import { portaDePlanos } from '../core/planos/porta.js';
import { youtubeLigado } from '../adaptadores/youtube/adaptador.js';
import { pedidoDeLive } from '../adaptadores/youtube/pedido.js';
import { portaDaLive } from '../adaptadores/youtube/porta.js';
import { routeReminders, formatReminderList, scopedReminderStore, getReminderStore, reminderTextFromTool, prepararCriarLembrete, isRemindersRemote, listRemindersFor, parseReminderRequest } from '../reminders/assistant.js';
import { textoFerramentaDesligada, recusaSeDesligada, recusaDeLembrete } from './ferramentaDesligada.js';
import { logger } from '../utils/logger.js';
import { getMediaUserMessage, formatDeezerDelivery, codeSafe, isUploadTooLargeError, MEDIA_MESSAGES } from '../utils/mediaUrls.js';
// Textos grandes: corte que não parte emoji, limite de upload, orçamento de prompt e leitor de linhas do stream SSE (TG-02, 05, 08, 11, 16, 37).
import { clampText } from '../discord/embedLimits.js';
import { getUploadLimitBytes, limitLabelMB, formatUploadLimit, formatMB } from '../utils/uploadLimit.js';
import { estimateTokens, isTooLargeError, sizeErrorText, drainErrorBody, buildChatLog } from '../utils/promptBudget.js';
import { createLineSplitter, sseDataOf } from '../utils/sseLines.js';
// Fala (TTS) da Yui na call: o gancho e as regras puras de voz. O serviço recebe tudo por `deps` e não importa este arquivo (sem ciclo).
import { interruptSpeech, speakVoiceReply } from '../services/tts/index.js';
import { getTtsConfig } from '../services/tts/config.js';
import {
    VOICE_TOOL_REFUSAL,
    isVoiceItem,
    buildVoiceKey,
    shouldBlockToolForVoice,
    isStaleVoiceItem,
    clipForChat
} from '../services/tts/voiceGuards.js';
import {
    buildWebContextPrompt,
    buildSearchToolPrompt,
    providersAllowed,
    isAnonymousProvider,
    webSearchGate,
    describeSearchOutcome,
    memoryCaptureText,
    authorOwnText,
    promptForDiskHistory,
    downloadPlaylistNote,
    scrubLogText,
    GEMINI_SEARCH_RULE,
    SENSITIVE_SEARCH_REFUSAL,
    extractFirstJsonObject,
    canonicalToolName,
    normalizeToolCall,
    STRICT_MODE_SEARCH_LINE,
    STRICT_MODE_REPLY_LINE,
    TOOLS_INTRO_LINE,
    TOOLS_SEARCH_DECISION,
    SEARCH_WEB_EXTRA_EXAMPLES
} from './llmSafety.js';
import {
    createUnifiedReply,
    parseMaxParts,
    parseReplyMaxTokens,
    isTruncatedFinish,
    looksLikeToolJson,
    recoverReplyContent,
    mergeContinuation,
    applyPromiseNotice,
    antiEchoExempt,
    historyCopy,
    formatDeliveryLog,
    CONTINUE_INSTRUCTION,
    TRUNCATION_NOTICE,
    MAX_CONTINUATIONS,
    MAX_CONTINUED_CHARS
} from '../discord/longReply.js';
import { AttachmentBuilder, EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder, StringSelectMenuOptionBuilder, WebhookClient, ButtonBuilder, ButtonStyle } from 'discord.js';
import {
    downloadAudio,
    downloadVideo,
    cleanupDownload,
    sanitizeFilenameForDiscord,
    isUserBusy,
    getBusyReason,
    lockUser,
    unlockUser,
    canBypass,
    storeVideoForCompression,
    removePendingVideo,
    formatVideoSuccessMessage
} from './youtubeAudioHandler.js';
import { registrarDonoDoVideo, esquecerDonoDoVideo } from '../utils/videoCompressao.js';
import { searchGames, getTorrentOrMagnet, createPaginationComponents, normalizeString } from './gameHandler.js';
import { generateImage } from './imageHandler.js';
import { detectImageRequest, pickCreativePrompt, sanitizeEnhancedPrompt, takeImageQuota, imagePreRouteEnabled, pedidoDeImagemImproprio } from './imageIntent.js';
import { getSteamGameInfo } from './steamHandler.js';
import { convertCurrency } from './currencyHandler.js';
import { getGameInfoWithSteamFallback, compareSpecs, formatVerdict } from './gameInfoHandler.js';
import { handleMusicSearchAndDownload } from './deezerMusicHandler.js';
import dotenv from 'dotenv';
dotenv.config();
import config from '../config/index.js';
import { getSession } from '../music/radioDatabase.js';
import { handleRadioMCPCall } from '../music/radioMCPHandler.js';
import { getCurrentMusicFromUser, musicaDoStatusEmCache } from '../services/activityMusicService.js';
import { letraParaAConversa, falaSobreAMusica, pareceCantado, promptDeExtracao, lerExtracao } from '../core/letras/contexto.js';
import { buildHelpHomePayload, buildHelpCreatorPayload, buildHelpRulesPayload, buildHelpCommandListPayload } from './helpPanelHandler.js';
import { joinVoiceCall, leaveVoiceCall } from './voiceHandler.js';
import {
    contextEnabled,
    contextFilesExist,
    purgeCorruptContextFiles,
    resolveContextTarget,
    isDirectCall,
    initContextStore,
    runWithContext,
    currentContext,
    readContextTurns,
    recordContextExchange,
    ERROR_MARKER,
    isErrorReply,
    isUnsafeForContext
} from '../core/context/contextStore.js';
import { ponteLigada, ehConversaPrivadaDoDono, registrar as registrarNaPonte, blocoPara as blocoDaPonte } from '../core/ponteDeConversa.js';
const geminiCooldowns = {};
// A regra "toda resposta é FINAL" sem citar ferramenta (NEVER_PROMISE_RULE_NO_TOOLS) e o resto do texto do prompt de sistema moram em
// core/ai/promptConversa.js (uma fonte só para o bot e o cérebro).
/**
 * Resposta de GTA Online montada pela IA com os dados de TODAS as páginas (o código busca; a IA só escreve). Compartilhada entre a
 * Porta G (regra por código) e a ferramenta gta_online (o modelo escolheu). Se a IA falhar, devolve o texto cru das páginas. Nunca lança.
 * Semanal e diário levam também os trechos dos guias da Yui que respondem à pergunta, DEPOIS do dado ao vivo (o dado desta semana vence o guia);
 * códigos [K1] que o modelo escreva saem da resposta.
 */
async function composeGtaAnswer({ kind, question, channelId, guildId, userId, sensitive, coreCtx, voz = false }) {
    const gtaRun = await runGtaIntent(kind, { logger });
    if (gtaRun.ok && gtaRun.data) {
        try {
            // a chave da conversa: o seguimento ("e quais golpes pagam mais?") continua no GTA no processo único
            const guia = kind === 'news' ? null : buscarConhecimento(question, { contextoJogo: 'gta', voz, chave: `discord:${channelId ?? 'dm'}:${userId ?? ''}` });
            const gtaPrompt = buildGtaModelPrompt({ data: gtaRun.data, question, kind, guia: guia?.trechos?.length ? guia.bloco : '' }, fenceUntrustedWeb);
            const composed = stripThinking(String(await generateResponse(
                gtaPrompt, channelId,
                { allowSearch: false, disableTools: true, thirdPartyPrompt: true, noHistory: true, guildId, userId, sensitive, persona: buildPersonaPrompt(coreCtx) }
            ) ?? '')).trim();
            if (composed && !isSystemReply(composed) && !looksLikeToolJson(composed)) return tirarCodigos(composed, guia?.trechos);
        } catch (err) {
            logger.warn(`[GTA-Chat] A IA não montou a resposta, mando o texto direto: ${scrubLogText(err?.message, 100)}`);
        }
    }
    return gtaRun.text || '';
}

/**
 * A extração do nome da música citada na conversa (core/letras/contexto.js): uma chamada curta à IA, sem ferramentas, sem histórico e sem busca; a resposta é só
 * JSON com artista e título. Devolve "Artista - Título" (ou só o título) ou null. Quem chama limita o tempo.
 */
async function extrairMusicaPelaIA(texto, { channelId, guildId, sensitive }) {
    const bruta = await generateResponse(promptDeExtracao(texto), channelId, { allowSearch: false, disableTools: true, noHistory: true, guildId, sensitive, isInternalComment: true });
    return lerExtracao(stripThinking(String(bruta ?? '')));
}

const mcpToolsPath = path.join(__dirname, '../data/mcp_tools.json');
const TERMS_FILE = path.join(__dirname, '../data/accepted_servers.json');
let ALL_MCP_TOOLS = [];
function loadMcpTools() {
    try {
        ALL_MCP_TOOLS = JSON.parse(fs.readFileSync(mcpToolsPath, 'utf8'));
        console.log(`[MCP] ${ALL_MCP_TOOLS.length} tools carregadas de mcp_tools.json.`);
    } catch (error) {
        console.error('[MCP] Erro ao carregar mcp_tools.json:', error);
        ALL_MCP_TOOLS = [];
    }
}
loadMcpTools();
const serverToolsPath = process.env.YUI_SERVER_TOOLS_FILE || path.join(__dirname, '../data/server_tools.json'); // o desvio existe para os testes não gravarem no arquivo real
let serverToolsConfig = {};
function loadServerTools() {
    if (fs.existsSync(serverToolsPath)) {
        // JSON estragado: guarda uma cópia (.corrompido-<data>) antes de seguir com vazio.
        const data = lerJsonComCopia(serverToolsPath, () => ({}), { rotulo: 'server_tools.json' });
        serverToolsConfig = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    }
}
function saveServerTools() {
    try {
        gravarJsonSeguro(serverToolsPath, serverToolsConfig); // atômico (temporário + rename)
        return true;
    } catch (error) {
        console.error('[MCP] Erro ao salvar server_tools.json:', error);
        return false;
    }
}
function isToolDisabled(guildId, toolName) {
    let checkName = toolName;
    if (checkName === 'get_help') checkName = 'show_bot_menu';
    const tool = ALL_MCP_TOOLS.find(t => t.function.name === checkName);
    const isDefaultDisabled = !!(tool && tool.meta && tool.meta.defaultDisabled);
    if (!guildId) return isDefaultDisabled;

    const cfg = serverToolsConfig[guildId];
    if (!cfg) return isDefaultDisabled;

    if (Array.isArray(cfg)) {
        if (cfg.includes(checkName)) return true;
        return isDefaultDisabled;
    }

    if (cfg.enabled && cfg.enabled.includes(checkName)) return false;
    if (cfg.disabled && cfg.disabled.includes(checkName)) return true;

    return isDefaultDisabled;
}

function getDisabledTools(guildId) {
    return ALL_MCP_TOOLS
        .filter(t => isToolDisabled(guildId, t.function.name))
        .map(t => t.function.name);
}

const VOICE_TOOLS = ['join_voice_call', 'leave_voice_call'];

function setServerToolEnabled(guildId, toolName, enabled) {
    const targetTools = (VOICE_TOOLS.includes(toolName) || toolName === 'voice_assistant')
        ? VOICE_TOOLS
        : [toolName];

    for (const tName of targetTools) {
        const tool = ALL_MCP_TOOLS.find(t => t.function.name === tName);
        if (!tool) continue;
        if (!tool.meta.disableable && !enabled) continue;

        if (!serverToolsConfig[guildId] || Array.isArray(serverToolsConfig[guildId])) {
            const oldDisabled = Array.isArray(serverToolsConfig[guildId]) ? serverToolsConfig[guildId] : [];
            serverToolsConfig[guildId] = {
                disabled: oldDisabled,
                enabled: []
            };
        }

        const cfg = serverToolsConfig[guildId];
        const isDefaultDisabled = !!(tool.meta && tool.meta.defaultDisabled);

        if (enabled) {
            const dIdx = cfg.disabled.indexOf(tName);
            if (dIdx !== -1) cfg.disabled.splice(dIdx, 1);

            if (isDefaultDisabled && !cfg.enabled.includes(tName)) {
                cfg.enabled.push(tName);
            }
        } else {
            const eIdx = cfg.enabled.indexOf(tName);
            if (eIdx !== -1) cfg.enabled.splice(eIdx, 1);

            if (!isDefaultDisabled && !cfg.disabled.includes(tName)) {
                cfg.disabled.push(tName);
            }
        }
    }

    if (serverToolsConfig[guildId] && serverToolsConfig[guildId].disabled.length === 0 && serverToolsConfig[guildId].enabled.length === 0) {
        delete serverToolsConfig[guildId];
    }

    const gravou = saveServerTools();
    if (toolName === 'voice_tts' && !enabled) stopSpeechOfSwitchedOffGuild(guildId);
    return gravou;
}

function resetServerTools(guildId) {
    // O padrão do voice_tts é DESLIGADO: se estava ligado, voltar ao padrão também corta a fala em curso.
    const voiceWasOn = ALL_MCP_TOOLS.some((t) => t.function.name === 'voice_tts') && isToolDisabled(guildId, 'voice_tts') === false;
    delete serverToolsConfig[guildId];
    const gravou = saveServerTools();
    if (voiceWasOn) stopSpeechOfSwitchedOffGuild(guildId);
    return gravou;
}
// Desligar a resposta por voz corta a fala em curso NA HORA (e descarta a fila de fala do servidor), por qualquer caminho que mude o
// interruptor (painel, /yui-ferramentas, painel do dono). Sem isso a frase que está tocando terminava. Nunca lança.
function stopSpeechOfSwitchedOffGuild(guildId) {
    try { interruptSpeech(guildId, 'switch-off'); } catch (_) { /* a fala nunca atrapalha a configuração */ }
}
function sanitizeToolsForApi(tools) {
    if (!Array.isArray(tools) || tools.length === 0) return undefined;
    return tools.map(t => ({
        type: t.type || 'function',
        function: {
            name: t.function?.name || t.name,
            description: t.function?.description || t.description,
            parameters: t.function?.parameters || t.parameters
        }
    }));
}

// A pesquisa na web é OFERECIDA ao modelo nesta conversa? (searchOfferedFor, de core/ai/promptConversa.js: a mesma regra que o cérebro usa)
// `sensitive`: conversa privada. Sem liberação do YUI_PRIVATE_SEARCH, search_web sai da oferta (o interruptor do servidor continua valendo à parte).
function buildToolsPayload(guildId, userId = null, { sensitive = false, chatter = false } = {}) {
    const disabled = searchOfferedFor({ sensitive, userId, chatter }) ? getDisabledTools(guildId) : [...getDisabledTools(guildId), 'search_web'];
    const mode = getAutoBlockMode(guildId);
    const automodActive = mode !== 'off';
    return ALL_MCP_TOOLS
        .filter(t => !disabled.includes(t.function.name))
        .filter(t => !(t.meta && t.meta.switchOnly)) // interruptor (ex.: voice_tts): só existe no painel, a IA nunca o vê
        .filter(t => {
            if (t.meta && t.meta.guardAutomod) {
                if (userId && config.isAutomodWhitelisted(userId)) return false;
                if (!automodActive) return false;
                return mode === 'mcp' || mode === 'both';
            }
            return true;
        })
        .map(t => ({
            type: t.type,
            function: {
                name: t.function.name,
                description: t.function.description,
                parameters: t.function.parameters
            }
        }));
}
function buildToolsDefinition(guildId, userId = null, { sensitive = false, chatter = false, compact = false } = {}) {
    const disabled = searchOfferedFor({ sensitive, userId, chatter }) ? getDisabledTools(guildId) : [...getDisabledTools(guildId), 'search_web'];
    const mode = getAutoBlockMode(guildId);
    const automodActive = mode !== 'off';
    const activeTools = ALL_MCP_TOOLS
        .filter(t => !disabled.includes(t.function.name))
        .filter(t => !(t.meta && t.meta.switchOnly)) // interruptor (ex.: voice_tts): só existe no painel, a IA nunca o vê
        .filter(t => {
            if (t.meta && t.meta.guardAutomod) {
                if (userId && config.isAutomodWhitelisted(userId)) return false;
                if (!automodActive) return false;
                return mode === 'mcp' || mode === 'both';
            }
            return true;
        });
    // O texto (lista, exemplos e instruções) é o MESMO que o cérebro monta no chat.turn (core/ai/promptConversa.js).
    return compact === true ? toolsCompactText(activeTools, disabled) : toolsDefinitionText(activeTools, disabled);
}
// Configuração do canal que o CÉREBRO precisa para montar o prompt da conversa (etapa 5, chat.turn): só DADOS do Discord, que são do bot
// (prompt do servidor, persona e humor do canal, o rádio tocando, as ferramentas ligadas no servidor). O cérebro decide a persona, a memória,
// o histórico e a oferta da pesquisa. Nunca lança.
function channelFactsForCerebro({ guildId = null, channelId = null, userId = null } = {}) {
    const facts = { serverPrompt: null, channelSettings: null, radioBlock: '', toolsActive: [], toolsDisabled: [] };
    // Etapa 6 (ajustes da Liz): os limites de tokens ajustados pelo painel do Discord valem também com o cérebro separado. Só o que o
    // painel mudou (o padrão e o YUI_REPLY_MAX_TOKENS o cérebro já lê do mesmo .env).
    // Item 6 (26/11/2026): o ajuste do painel mora no cofre (lido a cada turno; vale sobre o ajuste em memória, que hoje só os testes usam).
    const doPainel = maxTokensAjustadosPeloPainel();
    if (Object.keys(doPainel).length) facts.maxTokens = doPainel;
    try {
        facts.serverPrompt = getServerPrompt(guildId) || null;
        const settings = channelId ? channelSettings[channelId] : null;
        facts.channelSettings = typeof settings === 'string' ? settings : (settings ? { instruction: settings.instruction ?? null, mood: settings.mood ?? null } : null);
        if (guildId) { try { facts.radioBlock = radioPromptBlock(getSession(guildId)); } catch (_) { facts.radioBlock = ''; } }
        // As ferramentas do servidor como o buildToolsDefinition as vê com a pesquisa oferecida (a oferta da pesquisa é decisão do cérebro).
        const disabled = getDisabledTools(guildId);
        const mode = getAutoBlockMode(guildId);
        facts.toolsDisabled = disabled;
        facts.toolsActive = ALL_MCP_TOOLS
            .filter(t => !disabled.includes(t.function.name))
            .filter(t => !(t.meta && t.meta.switchOnly))
            .filter(t => {
                if (t.meta && t.meta.guardAutomod) {
                    if (userId && config.isAutomodWhitelisted(userId)) return false;
                    if (mode === 'off') return false;
                    return mode === 'mcp' || mode === 'both';
                }
                return true;
            })
            .map(t => t.function.name);
    } catch (err) {
        logger.warn(`[Cérebro] não consegui ler a configuração do canal para o cérebro: ${scrubLogText(err?.message, 100)}`);
    }
    return facts;
}
loadServerTools();
// max_tokens de cada provedor: a tabela de core/ai/limitesTokens.js (os mesmos números de sempre), que o cérebro também usa como padrão (etapa 6).
const providerSettings = {
    local:        { timeout: 60000, temperature: 0.7, max_tokens: LIMITES_PADRAO_CADEIA.local, top_p: 0.9 },
    gemini:       { timeout: 60000, temperature: 0.7, max_tokens: LIMITES_PADRAO_CADEIA.gemini, top_p: 1.0 },
    cloudflare:   { timeout: 30000, temperature: 0.7, max_tokens: LIMITES_PADRAO_CADEIA.cloudflare },
    pollinations: { timeout: 60000, temperature: 0.7, max_tokens: LIMITES_PADRAO_CADEIA.pollinations },
    hf:           { timeout: 60000, temperature: 0.7, max_tokens: LIMITES_PADRAO_CADEIA.hf },
    groq:         { timeout: 30000, temperature: 0.7, max_tokens: LIMITES_PADRAO_CADEIA.groq },
    gateway:      { timeout: 60000, temperature: 0.7, max_tokens: LIMITES_PADRAO_CADEIA.gateway },
    horde:        { timeout: 60000, temperature: 0.7, max_tokens: LIMITES_PADRAO_CADEIA.horde }
};
// Lacunas do painel, item 6 (26/11/2026): temperatura, prazo e tamanho de LM Studio, Gemini, Pollinations, Hugging Face e Horde vêm do COFRE do painel
// (o painel do Discord e o painel web gravam lá; core/ai/ajustesIa.js). Ler `providerSettings.x.y` devolve o ajuste do cofre, lido A CADA USO, ou o valor
// acima (a base: o padrão, o YUI_REPLY_MAX_TOKENS e o que os testes atribuem). Sem ajuste no cofre, nada muda.
const ajustesDaCadeia = ligarAjustesDaCadeia(providerSettings);
/**
 * YUI_REPLY_MAX_TOKENS (opcional, 64 a 8192): sobe o max_tokens de saída de todos os provedores (o Horde fica em até 512).
 * Sem a variável nada muda; o painel ainda pode ajustar cada provedor depois (updateProviderSetting).
 */
function applyReplyMaxTokensEnv(env = process.env) {
    const override = parseReplyMaxTokens(env);
    if (override === null) return false;
    for (const [name, settings] of Object.entries(providerSettings)) {
        settings.max_tokens = name === 'horde' ? Math.min(override, 512) : override;
    }
    return true;
}
applyReplyMaxTokensEnv();
/**
 * max_tokens de um provedor da cadeia NESTA chamada. Sem `options.limiteTokens`, o de sempre (providerSettings): é o caso do Discord, que
 * não muda. Só o app pela cadeia (o backend "legacy-chain" do AI Manager) passa `limiteTokens`: os limites unificados da etapa 6 (ajustes da
 * Liz) cortam a configuração da cadeia pela capacidade do provedor e pelo teto global (core/ai/limitesTokens.js, limiteDaCadeiaNoApp).
 */
function maxTokensDe(provider, options) {
    const configurado = providerSettings[provider].max_tokens;
    if (typeof options?.limiteTokens !== 'function') return configurado;
    // Segunda revisão da Liz (§12): o ajuste do PAINEL do Discord vale só no Discord. O app (o único que passa limiteTokens) recebe a
    // configuração da cadeia SEM o ajuste do painel (o padrão e o YUI_REPLY_MAX_TOKENS), cortada pela capacidade e pelo teto. Item 6: o ajuste do
    // painel agora mora no cofre; a base (ajustesDaCadeia.base) é o valor sem ele.
    const semPainel = Object.prototype.hasOwnProperty.call(maxTokensAntesDoPainel, provider) ? maxTokensAntesDoPainel[provider] : ajustesDaCadeia.base(provider, 'max_tokens');
    try {
        const n = options.limiteTokens(provider, semPainel);
        return Number.isFinite(n) && n > 0 ? n : semPainel;
    } catch (_) {
        return semPainel;
    }
}
/**
 * Os ajustes de max_tokens feitos pelo PAINEL do Discord (configPanelHandler e /yui-config_ia, só o dono) nesta execução do bot. Com o cérebro
 * separado eles vão ao cérebro como fato do canal (channelFactsForCerebro: `maxTokens`), e o cérebro aplica como o "configurado" do provedor
 * equivalente, ainda cortado pela capacidade e pelo teto global (etapa 6, ajustes da Liz). No processo único eles valem direto na cadeia.
 */
const painelMaxTokens = {};
// O max_tokens de cada provedor ANTES do primeiro ajuste do painel (o padrão da cadeia e o YUI_REPLY_MAX_TOKENS): é o que o APP usa pela
// cadeia do bot (o app nunca herda o ajuste do painel do Discord; segunda revisão da Liz, §12).
const maxTokensAntesDoPainel = {};
/**
 * Lacunas do painel, item 6 (26/11/2026): os ajustes de max_tokens do painel. Desde o item 6 o painel do Discord (e o painel web) gravam no COFRE
 * (YUI_IA_<PROVEDOR>_MAX_TOKENS, lido a cada chamada); `painelMaxTokens` em memória sobrou só para quem chama updateProviderSetting (os testes e os
 * provedores sem item no cofre). O do cofre vence.
 */
function maxTokensAjustadosPeloPainel() {
    const out = { ...painelMaxTokens };
    for (const provider of Object.keys(providerSettings)) {
        const n = maxTokensDoPainel(provider);
        if (Number.isInteger(n) && n >= 64 && n <= 8192) out[provider] = n;
    }
    return out;
}
const channelSettingsPath = process.env.YUI_CHANNEL_SETTINGS_FILE || path.join(__dirname, '../data/channel_settings.json'); // idem (testes)
let channelSettings = {};
function loadChannelSettings() {
    if (fs.existsSync(channelSettingsPath)) {
        const data = lerJsonComCopia(channelSettingsPath, () => ({}), { rotulo: 'channel_settings.json' });
        channelSettings = Array.isArray(data) || !data || typeof data !== 'object' ? {} : data;
    }
}
function saveChannelSettings() {
    try {
        gravarJsonSeguro(channelSettingsPath, channelSettings);
        return true;
    } catch (error) {
        console.error('Erro ao salvar channel_settings.json:', error);
        return false;
    }
}
loadChannelSettings();
const serverPromptsPath = path.join(__dirname, '../data/server_prompts.json');
let serverPrompts = {};
function loadServerPrompts() {
    if (fs.existsSync(serverPromptsPath)) {
        const data = lerJsonComCopia(serverPromptsPath, () => ({}), { rotulo: 'server_prompts.json' });
        serverPrompts = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    }
}
function saveServerPrompts() {
    try {
        gravarJsonSeguro(serverPromptsPath, serverPrompts);
    } catch (error) {
        console.error('Erro ao salvar server_prompts.json:', error);
    }
}
function getServerPrompt(guildId) {
    if (!guildId) return null;
    return serverPrompts[guildId] || null;
}
function setServerPrompt(guildId, prompt) {
    serverPrompts[guildId] = prompt;
    saveServerPrompts();
}
function resetServerPrompt(guildId) {
    delete serverPrompts[guildId];
    saveServerPrompts();
}
loadServerPrompts();

const serverSettingsPath = process.env.YUI_SERVER_SETTINGS_FILE || path.join(__dirname, '../data/server_settings.json'); // o desvio existe para os testes não gravarem no arquivo real
let serverSettings = {};

function loadServerSettings() {
    if (fs.existsSync(serverSettingsPath)) {
        const data = lerJsonComCopia(serverSettingsPath, () => ({}), { rotulo: 'server_settings.json' });
        serverSettings = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    }
}

function saveServerSettings() {
    try {
        gravarJsonSeguro(serverSettingsPath, serverSettings);
        return true;
    } catch (error) {
        console.error('Erro ao salvar server_settings.json:', error);
        return false;
    }
}

function getServerSettings(guildId) {
    return serverSettings[guildId] || {};
}

function setServerEveryoneMention(guildId, active) {
    if (!serverSettings[guildId]) serverSettings[guildId] = {};
    serverSettings[guildId].respondToEveryone = active;
    return saveServerSettings();
}

function setServerUpdateChannel(guildId, channelId) {
    if (!serverSettings[guildId]) serverSettings[guildId] = {};
    serverSettings[guildId].updateChannelId = channelId;
    return saveServerSettings();
}

function setServerLastChannel(guildId, channelId) {
    if (!guildId) return;
    if (!serverSettings[guildId]) serverSettings[guildId] = {};
    serverSettings[guildId].lastChannelId = channelId;
    saveServerSettings();
}

loadServerSettings();
function getChannelSettings(channelId) {
    return channelSettings[channelId] || {};
}
function setChannelPersona(channelId, { instruction, mood, reset }) {
    if (reset) {
        const currentChatter = channelSettings[channelId]?.chatter;
        channelSettings[channelId] = {};
        if (currentChatter) {
            channelSettings[channelId].chatter = currentChatter;
        }
    } else {
        if (!channelSettings[channelId]) channelSettings[channelId] = {};
        if (typeof channelSettings[channelId] === 'string') {
            channelSettings[channelId] = { instruction: channelSettings[channelId] };
        }
        if (instruction !== undefined) channelSettings[channelId].instruction = instruction;
        if (mood !== undefined) channelSettings[channelId].mood = mood;
    }
    return saveChannelSettings();
}
function setChannelChatter(channelId, { active, frequency, percentage }) {
    if (!channelSettings[channelId]) channelSettings[channelId] = {};
    if (typeof channelSettings[channelId] === 'string') {
        channelSettings[channelId] = { instruction: channelSettings[channelId] };
    }
    if (!channelSettings[channelId].chatter) channelSettings[channelId].chatter = {};
    if (active !== undefined) channelSettings[channelId].chatter.active = active;
    if (percentage !== undefined && percentage !== null) {
        channelSettings[channelId].chatter.frequency = 'custom';
        channelSettings[channelId].chatter.percentage = percentage;
    } else if (frequency !== undefined && frequency !== null) {
        channelSettings[channelId].chatter.frequency = frequency;
        delete channelSettings[channelId].chatter.percentage;
    }
    return saveChannelSettings();
}
const processingQueue = [];
let isProcessing = false;
let onQueueUpdateCallback = null;
let discordClient = null;
// Histórico em RAM por canal (ou chave de voz). Map para a ordem de inserção valer (chaves numéricas pequenas de um objeto são reordenadas)
// e para poder descartar o fio mais antigo: sem teto, 1000 canais ocupavam cerca de 15 MB (TG-36).
const conversationHistory = new Map();
const lastModelByChannel = {};
const MAX_HISTORY = 10;
const DEFAULT_MAX_HISTORY_KEYS = 500;
// Teto de fios guardados (YUI_HISTORY_MAX_CHANNELS, de 10 a 100000; padrão 500). Lido a cada uso, nunca no import.
function maxHistoryKeys(env = process.env) {
    const n = Number.parseInt(String(env?.YUI_HISTORY_MAX_CHANNELS ?? ''), 10);
    return Number.isFinite(n) && n >= 10 ? Math.min(n, 100000) : DEFAULT_MAX_HISTORY_KEYS;
}
// CONTEXTO POR HORAS (src/core/context/contextStore.js). DESLIGADO por padrão (YUI_CONTEXT_ENABLED=false) e, ligado, só para o dono
// (YUI_CONTEXT_SCOPE=owner). Desligado, ou fora do escopo, vale o buffer abaixo, por canal e só em RAM, exatamente como sempre foi.
// Ligado, o item da fila roda dentro de um AsyncLocalStorage com a chave do fio de UMA pessoa (dm:<userId> ou ch:<canal>:u:<userId>):
// getHistory lê dele e o buffer do canal NÃO é tocado (não mistura pessoas nem guarda conversa pessoal ali). A chave nunca substitui
// o channelId: ele continua valendo para a persona do canal e para o rodapé do modelo. O histórico guardado só chega aos provedores
// pelo campo `history`; nunca é colado no texto do prompt.
function contextActive() {
    return currentContext()?.active === true;
}
// Grava a troca (fala do autor + resposta curta) no contexto por horas. Uma gravação por troca; nunca lança.
// Cérebro separado (etapa 5): o alvo é o TURNO do cérebro; a fala vai no fim do turno (chat.commit) e o cérebro decide onde gravar.
function commitContext(target, assistantText) {
    if (!target?.active || target.committed || !target.record || !target.userText) return false;
    target.committed = true;
    if (isRemoteTurn(target)) return target.noteContext(assistantText);
    return recordContextExchange(target, { userText: target.userText, assistantText });
}
// Frase curta da Yui para ferramentas e downloads (nunca o prompt inteiro, nunca título ou texto vindo de fora).
function setContextLine(line) {
    const target = currentContext();
    if (target?.active && line) target.line = String(line);
}
// Troca de um ramo de ferramenta. Só depois da ENTREGA: `target.deliveredOk` (preenchido na fila) olha o último envio do unifiedReply,
// e se ele falhou (ex.: anexo acima do limite do servidor, "Unknown Message") a frase "baixei e enviei o arquivo" NÃO entra no contexto.
// Os ramos que editam a mensagem direto (replyMessage.edit / interaction.editReply) só chamam esta função DEPOIS do edit, que lança se falhar.
function recordContextTurn(fallbackLine) {
    const target = currentContext();
    if (!target?.active) return false;
    if (typeof target.deliveredOk === 'function' && target.deliveredOk() === false) {
        logger.info('[Context] o envio da resposta da ferramenta falhou: troca não gravada.');
        return false;
    }
    return commitContext(target, target.line || fallbackLine);
}
// Troca principal: só depois da ENTREGA confirmada (envio falhou => nada entra). Erro da IA grava o PAR (fala + "erro da ia").
// Resposta com busca na web e texto com marcador de ferramenta não são guardados (seriam uma injeção persistida).
function recordMainExchange(processedResponse, delivery, { webSearchUsed = false, genMeta = {} } = {}) {
    const target = currentContext();
    if (!target?.active || target.committed || !target.record) return false;
    if (!delivery?.ok) return false;
    const text = String(processedResponse ?? '');
    if (isErrorReply(text)) return commitContext(target, ERROR_MARKER);
    if (webSearchUsed || genMeta?.usedSearch === true || /^-# .*🔎/m.test(text)) return false;
    if (isUnsafeForContext(text)) return false;
    return commitContext(target, historyCopy(text, { parts: delivery.parts, maxChars: 1500 }));
}
function recordErrorExchange(delivery) {
    const target = currentContext();
    if (!target?.active || target.committed || !target.record || !delivery?.ok) return false;
    return commitContext(target, ERROR_MARKER);
}
// ═══ Textos grandes: limites e pequenos helpers puros (exportados para teste) ═══════════════════════════════════════════════════════
function envInt(value, fallback, min, max) {
    const n = Number.parseInt(String(value ?? '').trim(), 10);
    return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : fallback;
}

// Erro de provedor com o STATUS HTTP preservado. Os provedores que juntam várias chaves ou embrulham o erro perdiam o status, e sem ele
// não dá para separar "pedido grande demais" de cota esgotada (TG-08).
function providerError(message, cause = null, extra = {}) {
    const err = new Error(message);
    const status = Number(cause?.response?.status ?? cause?.status);
    if (Number.isFinite(status) && status > 0) err.status = status;
    return Object.assign(err, extra);
}
// Provedor que nem chegou a ser tentado (sem chave, desativado): não diz nada sobre tamanho nem sobre cota, e não conta como "tentado" no prazo.
const notConfigured = (message) => providerError(message, null, { notTried: true });
// O provedor LOCAL (LM Studio) nem respondeu (desligado, fora da rede ou sem Ack)? Isso também não diz nada sobre tamanho nem sobre cota:
// com o LM Studio fora do ar, o pedido grande demais para todas as nuvens ainda deve receber a frase de tamanho, e não a de cota (F2).
const UNREACHABLE_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN', 'ECONNRESET', 'ETIMEDOUT', 'ECONNABORTED']);
function localUnreachable(provider, error) {
    if (provider?.func !== tryLocal || error?.response) return false;
    return error?.unreachable === true || UNREACHABLE_CODES.has(String(error?.code ?? ''));
}

/**
 * Marcadores de "isto é uma resposta de erro/aviso do SISTEMA", nunca um comentário da Yui (TG-16/C13). Inclui a frase de pedido grande
 * demais (sizeErrorText), senão ela viraria o comentário de Steam, jogo ou imagem.
 */
// Só pelo TEXTO das respostas de sistema que o generateResponse devolve ("Limites de Processamento Atingidos", o aviso de pedido grande
// demais, "SYSTEM ERROR"). Um comentário da Yui que começa com emoji ("⚡ Que preço bom!") é comentário de verdade e NÃO é descartado.
// EMPTY_REPLY_TEXT (nenhuma resposta aproveitável) e isSystemReply moram em core/ai/limpezaResposta.js (etapa 6: o cérebro usa os mesmos).
// Resposta que COMEÇA com emoji de erro/aviso: vale só para o texto do check_game_info (gameInfoErrorText), nunca para comentário.
const ERROR_EMOJI_START = /^[\s*_]*(?:⚠|⚡|❌|🛑|🚨)/;

const COMMENT_MAX_CHARS = 400;
const NO_MENTIONS = Object.freeze({ parse: [] }); // o comentário da IA nunca marca ninguém
/**
 * Comentário curto da IA que vai no `content` de uma mensagem com embed (Steam, câmbio, jogo, compatibilidade, imagem): cortado em 400
 * (sem partir emoji) e sem @everyone/@here. Quem envia ainda passa `allowedMentions: NO_MENTIONS` (nenhuma menção: o texto da IA pode ter vindo de nome de jogo de terceiros). Nunca lança (TG-16).
 */
function commentText(text) {
    const s = typeof text === 'string' ? text : (typeof text === 'number' || typeof text === 'boolean' ? String(text) : '');
    return neutralizeMassMentions(clampText(s, COMMENT_MAX_CHARS));
}

const REPLY_TEXT_KEYS = ['content', 'text', 'reply', 'response', 'message', 'resposta', 'mensagem', 'answer'];
/**
 * Texto de um valor que a IA pôs no lugar da resposta da ferramenta generate_reply (que deveria ser texto): lista vira texto com espaços,
 * objeto vira o texto da primeira chave conhecida (ou os textos de seus valores). Nada utilizável => ''. Nunca lança (TG-29).
 */
function coerceReplyContent(value, depth = 0) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
    if (depth >= 3) return '';
    if (Array.isArray(value)) {
        return value.map((v) => coerceReplyContent(v, depth + 1)).filter(Boolean).join(' ').trim();
    }
    if (typeof value === 'object') {
        for (const key of REPLY_TEXT_KEYS) {
            const inner = coerceReplyContent(value[key], depth + 1);
            if (inner) return inner;
        }
        return Object.values(value).map((v) => coerceReplyContent(v, depth + 1)).filter(Boolean).join(' ').trim();
    }
    return '';
}

const THOUGHT_MAX_CHARS = 600;
const TOOL_ARG_MAX_CHARS = Object.freeze({ query: 300, game: 200, game_name: 200 });
/**
 * Corta os textos que a IA põe nos embeds de "Executando Ação": `thought` (600), `args.query` (300), `args.game` e `args.game_name` (200).
 * O `thought` do generate_reply não é cortado (nesse caso ele pode ser a própria resposta). Valor que não é texto vira texto (número) ou
 * vazio (objeto), para o embed nunca mostrar "[object Object]". Altera e devolve o próprio objeto (TG-05).
 */
function clampToolData(toolData) {
    if (!toolData || typeof toolData !== 'object') return toolData;
    const tidy = (value, max) => {
        if (typeof value === 'string') return clampText(value, max);
        if (typeof value === 'number' || typeof value === 'boolean') return String(value);
        return '';
    };
    if (toolData.thought !== undefined && toolData.thought !== null && toolData.tool !== 'generate_reply') {
        toolData.thought = tidy(toolData.thought, THOUGHT_MAX_CHARS);
    }
    const args = toolData.args;
    if (args && typeof args === 'object' && !Array.isArray(args)) {
        for (const [key, max] of Object.entries(TOOL_ARG_MAX_CHARS)) {
            if (args[key] !== undefined && args[key] !== null) args[key] = tidy(args[key], max);
        }
    }
    return toolData;
}

// Frase quando a ferramenta FALHOU depois de o JSON da IA ter sido lido (C8). Contém "erro ao processar seu pedido", que as checagens de
// resposta de erro do projeto (messageCreate e contextStore) já reconhecem: ela não vira "contexto" nem memória como se fosse resposta.
const TOOL_FAILED_TEXT = '⚠️ Não consegui concluir essa ação agora (houve um erro ao processar seu pedido). Tente de novo ou use os comandos /buscar_jogo, /baixar_musica ou /baixar_video.';

/** "título - artista" de uma faixa para frases entregues: sem crase nem quebra de linha e com corte (200 e 100). */
function musicLabel(track) {
    const title = clampText(codeSafe(track?.title), 200);
    const artist = clampText(codeSafe(track?.artist), 100);
    return artist ? `${title} - ${artist}` : title;
}

/** Frase de "download em andamento": o usuário já tem um rodando, ou o teto global de downloads simultâneos foi atingido. */
function busyMessage(userId) {
    return getBusyReason(userId) === 'global'
        ? '⏳ Há muitos downloads acontecendo ao mesmo tempo agora. Tente de novo em instantes.'
        : '⏳ Você já tem um download em andamento. Aguarde.';
}

/**
 * Limite de envio para a frase "tem X, mas o limite é Y". "10 MB" é o número que o Discord anuncia; o teto efetivo tem 5% de folga
 * (9,5 MB). Se o arquivo está entre os dois, mostra o teto efetivo, para a frase não parecer contraditória (9,6 MB contra 10 MB).
 */
function uploadLimitLabel(limitBytes, fileBytes) {
    const nominalBytes = limitLabelMB(limitBytes) * 1024 * 1024;
    return Number(fileBytes) <= nominalBytes ? formatMB(limitBytes) : formatUploadLimit(limitBytes);
}

/**
 * Veredito de envio de um vídeo baixado: cabe no limite do servidor (getUploadLimitBytes) ou precisa de compressão? Devolve os textos já
 * formatados ("12,3 MB" e "10 MB") para a frase "tem X, mas o limite deste servidor é Y". Sem guild vale a base de 10 MB (TG-02).
 */
function videoUploadVerdict(guild, fileSize) {
    const limitBytes = getUploadLimitBytes(guild);
    return { fits: Number(fileSize) <= limitBytes, limitBytes, sizeText: formatMB(fileSize), limitText: uploadLimitLabel(limitBytes, fileSize) };
}

// Frases quando o envio do ARQUIVO falhou por outro motivo que não o tamanho. Nenhuma cita a origem do arquivo.
const UPLOAD_NO_PERMISSION_TEXT = '❌ Não consegui enviar o arquivo: preciso da permissão **Anexar arquivos** neste canal.';
const UPLOAD_FAILED_TEXT = '❌ Não consegui enviar o arquivo agora. Tente de novo em instantes.';
function isMissingPermissionError(err) {
    const code = Number(err?.code ?? err?.rawError?.code);
    const status = Number(err?.status ?? err?.httpStatus);
    return code === 50013 || code === 50001 || status === 403;
}

/**
 * O envio de um ARQUIVO falhou? Então diz isso em uma frase curta, em vez de deixar a mensagem para sempre em "Executando Ação": tamanho
 * (erro 40005 / HTTP 413), falta da permissão "Anexar arquivos" (50013 / 403) ou qualquer outra falha. A entrega com falha é restaurada em
 * lastDelivery depois do aviso, para o contexto por horas NÃO gravar "baixei e enviei o arquivo". Devolve true se explicou. Nunca lança.
 */
async function explainFailedUpload(unifiedReply, sendError) {
    const failed = unifiedReply?.lastDelivery;
    if (!failed || failed.ok !== false) return false;
    const text = isUploadTooLargeError(sendError)
        ? `❌ ${MEDIA_MESSAGES.UPLOAD_TOO_LARGE}`
        : (isMissingPermissionError(sendError) ? UPLOAD_NO_PERMISSION_TEXT : UPLOAD_FAILED_TEXT);
    try { await unifiedReply(text); } catch (_) { /* sem plano C */ }
    unifiedReply.lastDelivery = failed;
    return true;
}

// Prazo total da cadeia de provedores (YUI_AI_DEADLINE_SECONDS; padrão 240 s; aceita de 0,1 a 3600). Só vale ENTRE um provedor e o próximo,
// nunca no meio de uma geração, e nunca pula o primeiro provedor que não seja o local (C4). Lido a cada chamada.
function aiDeadlineMs(env = process.env) {
    const secs = Number(String(env?.YUI_AI_DEADLINE_SECONDS ?? '').trim().replace(',', '.'));
    if (!Number.isFinite(secs) || secs <= 0) return 240_000;
    return Math.round(Math.min(Math.max(secs, 0.1), 3600) * 1000);
}

// Provedores anônimos de texto (Pollinations, Horde) não recebem pedido grande: acima de cerca de 6000 caracteres de texto do usuário
// MAIS histórico (SEM o prompt de sistema, que sozinho tem cerca de 14,5 mil) o Horde corta o início (a persona) e o conteúdo iria a um
// terceiro anônimo (D8).
const ANON_MAX_CHARS = 6000;
function anonymousTextTooBig(prompt, history) {
    const historyChars = (Array.isArray(history) ? history : []).reduce((n, h) => n + String(h?.content ?? '').length, 0);
    return String(prompt ?? '').length + historyChars > ANON_MAX_CHARS;
}

function addToHistory(channelId, role, content) {
    if (!channelId) return;
    // Cérebro separado (etapa 5): o histórico é do cérebro; a linha vai no fim do turno (chat.commit) e ele decide se entra.
    const remoteTurn = currentContext();
    if (isRemoteTurn(remoteTurn)) { remoteTurn.noteHistory(role, content); return; }
    if (contextActive()) return; // com o contexto por horas ativo o buffer do canal fica intocado
    const key = String(channelId);
    let list = conversationHistory.get(key) || [];
    conversationHistory.delete(key); // reinserir: o fio mexido por último fica no fim e o mais antigo no começo
    list.push({ role, content });
    if (list.length > MAX_HISTORY) list = list.slice(-MAX_HISTORY);
    conversationHistory.set(key, list);
    const cap = maxHistoryKeys();
    while (conversationHistory.size > cap) conversationHistory.delete(conversationHistory.keys().next().value);
}
// Buffer antigo (contexto por horas desligado ou fora do escopo) nos ramos de ferramenta: só a fala do PRÓPRIO autor, curta, e uma linha
// da Yui. Nunca o prompt inteiro (o bloco CONTEXTO traz falas de OUTRAS pessoas, que seriam reenviadas como "user" ao próximo que falar
// no canal) nem marcadores [Tool Use: ...]. Sem fala própria (ownText nulo), nada é guardado.
function addToolExchangeToHistory(channelId, ownText, assistantLine) {
    if (!ownText || !assistantLine) return;
    addToHistory(channelId, 'user', clampText(ownText, 300, { ellipsis: '' }));
    addToHistory(channelId, 'assistant', assistantLine);
}
function getHistory(channelId, { sensitive = false } = {}) {
    const target = currentContext();
    if (isRemoteTurn(target)) return []; // cérebro separado: quem lê o histórico (e confere a repetição) é o cérebro
    if (target?.active) return readContextTurns(target, { sensitive });
    return conversationHistory.get(String(channelId)) || [];
}
// Histórico em RAM da voz: chaves `voice:<servidor>:<pessoa>` (voiceGuards.buildVoiceKey), nunca o canal de texto. Sai junto com a fala
// do servidor (quem chama disposeGuild do TTS limpa isto também). Devolve quantos fios apagou.
function clearVoiceHistory(guildId) {
    if (!guildId) return 0;
    const prefix = `voice:${guildId}:`;
    let removed = 0;
    for (const key of [...conversationHistory.keys()]) {
        if (key.startsWith(prefix)) { conversationHistory.delete(key); removed++; }
    }
    for (const key of Object.keys(lastModelByChannel)) {
        if (key.startsWith(prefix)) delete lastModelByChannel[key];
    }
    forgetVoiceInCerebro(guildId); // cérebro separado: o histórico da voz fica lá (sem efeito no processo único)
    return removed;
}
function setDiscordClient(client) {
    discordClient = client;
    // Com o contexto por horas ligado (ou com arquivos de contexto de quando esteve ligado), abre os arquivos já no início e liga a
    // limpeza horária, em vez de esperar a 1ª mensagem: a conversa vencida sai do disco mesmo se ninguém falar com a Yui.
    // Desligado e sem arquivo, não faz nada (nem cria banco).
    purgeCorruptContextFiles(); // quarentena de arquivo corrompido com mais de 48 h (mesmo com o recurso desligado; nunca lança)
    if (contextEnabled() || contextFilesExist()) {
        initContextStore().catch((err) => logger.warn(`[Context] aquecimento falhou (segue sob demanda): ${scrubLogText(err?.message, 100)}`));
    }
}
function getDiscordClient() {
    return discordClient;
}
function setOnQueueUpdate(callback) {
    onQueueUpdateCallback = callback;
    notifyQueueUpdate();
}
function notifyQueueUpdate() {
    if (onQueueUpdateCallback) {
        onQueueUpdateCallback(processingQueue.length);
    }
}
function formatRawPrompt(userPrompt, systemPrompt) {
    return `<|im_start|>system\n${systemPrompt}<|im_end|>\n<|im_start|>user\n${userPrompt}<|im_end|>\n<|im_start|>assistant\n`;
}
// Nomes de ferramenta que o modelo pode "vazar" como texto. Só estes (ou um marcador explícito tool_code/default_api.)
// são apagados da resposta: "Mod(1.20)" e "Ovos(12 unidades)" são texto normal.
const EXTRA_TOOL_NAMES = new Set([
    'generate_reply', 'gerar_resposta', 'default_api', 'get_help', 'search_and_download_music', 'get_current_music',
    'check_game_info', 'check_pc_compatibility', 'search_game', 'search_web', 'download_audio', 'download_video',
    'generate_image', 'check_steam', 'convert_currency', 'show_bot_menu', 'ia_automod', 'join_voice_call', 'leave_voice_call'
]);
function isKnownToolName(name) {
    const n = String(name ?? '');
    if (!n) return false;
    if (EXTRA_TOOL_NAMES.has(n.toLowerCase()) || /^radio_/i.test(n)) return true;
    return ALL_MCP_TOOLS.some(t => t?.function?.name === n);
}
// A limpeza (raciocínio, chamada escrita como texto, embrulho JSON) mora em core/ai/limpezaResposta.js (etapa 6: uma fonte só para o bot e o
// cérebro, que agora faz o /yui e a síntese da pesquisa). Aqui só o embrulho com os nomes das ferramentas carregadas neste processo.
function stripThinking(text) {
    return stripThinkingCore(text, { isKnownToolName });
}

import { guardToolCall } from '../core/security/discordGuard.js';
import { portaoDaFerramenta, portaoDaMemoria } from '../core/orquestracao/portaoDoLlm.js'; // B2.4: só age com YUI_FACHADA=ativo
import { fusoDoDono } from '../core/fuso.js';
import { checkBan, addBan, removeBan, getBans, checkAutoBan, getAutoBlock, getAutoBlockMode, forbiddenKeywords } from './banHandler.js';
async function checkAndReportNSFW(prompt, userTag, userId, aiResponse, interaction) {
    const webhookUrl = config.avisosWebhookUrl;
    if (!webhookUrl) return;
    const lowerPrompt = (prompt || "").toLowerCase();
    const lowerResponse = (aiResponse || "").toLowerCase();
    const forbiddenWordMatcher = (text) => {
        return forbiddenKeywords.find(k => {
            if (k.length <= 3 || k.includes('+') || k.includes('-')) return text.includes(k);
            return new RegExp(`\\b${k}\\b`, 'i').test(text);
        });
    };
    const exactWord = forbiddenWordMatcher(lowerPrompt) || forbiddenWordMatcher(lowerResponse);
    if (exactWord) {
        const guildName = interaction?.guild?.name || "DM";
        const guildId = interaction?.guild?.id || interaction?.guildId || "N/A";
        const channelName = interaction?.channel?.name || "Chat";
        const channelId = interaction?.channel?.id || "N/A";
        const timestamp = new Date().toLocaleString('pt-BR', { timeZone: fusoDoDono() });
        const embed = {
            title: '🚨 Alerta de Conteúdo Suspeito',
            color: 0xff0000,
            fields: [
                { name: '👤 Usuário', value: `${userTag} (ID: ${userId})`, inline: true },
                { name: '🏘️ Servidor', value: `${guildName} (ID: ${guildId})`, inline: true },
                { name: '📍 Canal', value: `#${channelName} (ID: ${channelId})`, inline: true },
                { name: '🕒 Horário', value: timestamp, inline: true },
                { name: '🔑 Termo Gatilho', value: `\`${exactWord}\``, inline: true },
                { name: '💬 Prompt do Usuário', value: `\`\`\`${clampText(prompt, 800)}\`\`\`` },
                { name: '🤖 Resposta da IA', value: `\`\`\`${clampText(aiResponse, 800)}\`\`\`` }
            ],
            footer: { text: 'Yui Security System' }
        };
        const components = [{
            type: 1,
            components: [
                { type: 2, style: 4, custom_id: `adm_remoteban_user_${userId}`, label: 'Banir Usuário' },
                { type: 2, style: 4, custom_id: `adm_remoteban_guild_${guildId}`, label: 'Banir Servidor' }
            ]
        }];
        try {
            await axios.post(webhookUrl, { embeds: [embed], components: components });
            console.log(`[SECURITY] Alerta enviado para o Webhook de Avisos.`);
        } catch (error) {
            console.error('[SECURITY] Erro ao enviar para o Webhook de Avisos:', error.message);
        }
    }
}
/** O ban decidido pela IA (ia_automod) é automático só com YUI_AUTOMOD_AI_BAN=auto; o padrão é propor ao dono. */
function aiBanIsAutomatic() {
    return String(process.env.YUI_AUTOMOD_AI_BAN ?? 'review').trim().toLowerCase() === 'auto';
}
async function reportAiBanProposal({ interaction, prompt, userTag, userId, reason, severity }) {
    const webhookUrl = config.avisosWebhookUrl;
    if (!webhookUrl) return;
    const guildName = interaction?.guild?.name || "DM";
    const guildId = interaction?.guild?.id || interaction?.guildId || "N/A";
    const embed = {
        title: '🤖 A IA propõe um banimento (nada foi aplicado)',
        color: 0xF59E0B,
        description: 'A IA considerou a conduta abaixo uma violação. O banimento só acontece se você aprovar pelo botão.',
        fields: [
            { name: '👤 Usuário', value: `${userTag} (ID: ${userId})`, inline: true },
            { name: '🏘️ Servidor', value: `${guildName} (ID: ${guildId})`, inline: true },
            { name: '⚠️ Severidade', value: clampText(String(severity ?? 'n/d'), 40), inline: true },
            { name: '📝 Motivo da IA', value: clampText(String(reason ?? 'sem motivo'), 300) },
            { name: '💬 Prompt do Usuário', value: '```' + clampText(prompt || "N/A", 800) + '```' }
        ],
        footer: { text: 'Yui Monitoring System' }
    };
    const components = [{
        type: 1,
        components: [
            { type: 2, style: 4, custom_id: `adm_remoteban_user_${userId}`, label: 'Banir Usuário' },
            { type: 2, style: 2, custom_id: `adm_remoteban_ignore_${userId}`, label: 'Ignorar' }
        ]
    }];
    try {
        await axios.post(webhookUrl, { embeds: [embed], components });
    } catch (error) {
        console.error('[SECURITY] Erro ao enviar a proposta de ban ao Webhook de Avisos:', error.message);
    }
}
async function reportAutoBanViolation(violation, interaction, prompt, userTag, userId) {
    const webhookUrl = config.avisosWebhookUrl;
    if (!webhookUrl) return;
    const { type, id, keyword } = violation;
    const guildName = interaction?.guild?.name || "DM";
    const guildId = interaction?.guild?.id || interaction?.guildId || "N/A";
    const channelName = interaction?.channel?.name || "Chat";
    const channelId = interaction?.channel?.id || "N/A";
    const timestamp = new Date().toLocaleString('pt-BR', { timeZone: fusoDoDono() });
    const embed = {
        title: '⚠️ Violação Detectada (Auto-Block OFF)',
        color: 0xF1C40F,
        description: `Um termo proibido foi detectado no(a) **${type}**, mas o servidor está com o **Auto-Block desativado**.`,
        fields: [
            { name: '👤 Usuário', value: `${userTag} (ID: ${userId})`, inline: true },
            { name: '🏘️ Servidor', value: `${guildName} (ID: ${guildId})`, inline: true },
            { name: '📍 Canal', value: `#${channelName} (ID: ${channelId})`, inline: true },
            { name: '🕒 Horário', value: timestamp, inline: true },
            { name: '🔑 Termo Gatilho', value: `\`${keyword}\``, inline: true },
            { name: '📋 Localização', value: type.toUpperCase(), inline: true },
            { name: '💬 Prompt do Usuário', value: `\`\`\`${clampText(prompt || "N/A", 800)}\`\`\`` }
        ],
        footer: { text: 'Yui Monitoring System' }
    };
    const components = [{
        type: 1,
        components: [
            { type: 2, style: 4, custom_id: `adm_remoteban_${type}_${id}`, label: `Banir ${type.toUpperCase()}` },
            { type: 2, style: 2, custom_id: `adm_remoteban_ignore_${id}`, label: 'Ignorar' }
        ]
    }];
    try {
        await axios.post(webhookUrl, { embeds: [embed], components: components });
        console.log(`[SECURITY] Alerta de violação enviado (Auto-Block OFF).`);
    } catch (error) {
        console.error('[SECURITY] Erro ao enviar alerta de violação:', error.message);
    }
}
// Voz: nada vai para o historico.txt (a transcrição é fala de terceiros), mas a moderação de conteúdo suspeito segue valendo.
function moderateVoiceExchange(prompt, userTag, userId, aiResponse, interaction) {
    Promise.resolve(checkAndReportNSFW(prompt, userTag, userId, aiResponse, interaction)).catch(() => {});
}
function savePromptToHistoryOnDisk(prompt, userTag, userId, aiResponse, interaction) {
    if (config.saveHistory) {
        const timestamp = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
        const guildName = interaction?.guild?.name || "DM";
        const guildId = interaction?.guild?.id || interaction?.guildId || "N/A";
        const channelName = interaction?.channel?.name || "Chat";
        const channelId = interaction?.channel?.id || "N/A";
        const logEntry = `[${timestamp}] Usuário: ${userTag} (ID: ${userId})\nPrompt: "${neutralizarParaHistorico(prompt)}"\nResposta IA: "${neutralizarParaHistorico(aiResponse)}"\nLocal: {${guildName} - ${guildId}} {${channelName} - ${channelId}}\n-------------\n`;
        registrarNoHistorico(logEntry, { userId, aoErrar: (err) => console.error('Erro ao salvar o prompt no historico.txt:', err) });
    }
    checkAndReportNSFW(prompt, userTag, userId, aiResponse, interaction);
}
/**
 * Resultados da cadeia de busca (Tavily, Brave, SearXNG, DuckDuckGo, Bing) + leitura das melhores páginas.
 * A leitura de páginas usa o fetchPageContent do searchManager (safeFetch: sem SSRF, com limite de bytes e prazo total).
 * Tudo que sai daqui é texto da web = DADO NÃO CONFIÁVEL (quem chama cerca com buildSearchToolPrompt).
 */
async function buildSearchContext(found) {
    // O corpo mora em core/ai/searchManager.js (etapa 6): o cérebro monta o mesmo contexto na pesquisa antiga (YUI_RESEARCH_ENABLED=false).
    return buildSearchContextCore(found, { log: logger });
}
/**
 * Pesquisa da ferramenta search_web. Devolve { context, status, message }:
 *  status 'ok' (context preenchido), 'sensitive' (conversa privada: não pesquisa), 'limited' (limite por usuário) ou 'none'.
 * Passa userId (limite por usuário) e sensitive até o searchWeb; a consulta nunca vai para o log.
 */
async function performWebSearch(query, { userId = null, sensitive = false } = {}) {
    const gate = webSearchGate({ sensitive });
    if (!gate.allowed) return { context: null, status: 'sensitive', message: gate.message };
    logger.info(`[Search] ferramenta search_web (consulta com ${String(query ?? '').length} caracteres)`);
    const found = await searchWeb(query, { max: 5, userId, sensitive });
    const context = found.results.length ? await buildSearchContext(found) : null;
    return { context, ...describeSearchOutcome(found, { hasContext: Boolean(context) }) };
}
// ── Agente de pesquisa (researchAgent.js + searchIntent.js) ──────────────────────────────────────────────────────────────────────────
// O CÓDIGO, e não o modelo, é dono do laço "consulta -> buscadores -> leitura de páginas -> síntese" e da entrega: todo pedido de pesquisa termina
// em resposta sintetizada, resumo com links ou mensagem com o motivo; nunca em "vou pesquisar" parado. As chaves são lidas a cada uso (nunca no
// import): YUI_RESEARCH_ENABLED (mestra: false mantém o ramo ANTIGO de search_web), YUI_RESEARCH_GUARD (on | observe | off), YUI_RESEARCH_PRE_ROUTE,
// YUI_PRIVATE_SEARCH (off | owner | all) e as YUI_RESEARCH_* de prazo, passos e páginas.
const researchUserGuard = createUserGuard(); // uma pesquisa por pessoa por vez (o /yui, que roda fora da fila, usa a mesma trava)
const researchConfigNow = () => readResearchConfig();
const RESEARCH_FAILED_TEXT = 'Deu um problema aqui na pesquisa. Tente de novo em instantes.';
// O modelo chamou search_web numa conversa espontânea e nem a nova resposta serviu: nada de pesquisa (nem cota) para quem não chamou a Yui.
const SPONTANEOUS_NO_SEARCH_TEXT = 'Eu só pesquiso na web quando alguém me chama de verdade. Me menciona com o pedido que eu pesquiso.';

/**
 * Liga o agente aos buscadores (searchForAgent), à leitura de páginas (safeFetch) e ao generateResponse. NUNCA lança; o texto devolvido nunca é vazio.
 *  - `question`: SÓ a fala do próprio autor (options.searchPrompt), nunca o bloco CONTEXTO com falas de outras pessoas;
 *  - `query` e `intent`: a consulta e a promessa do modelo (ignoradas na pesquisa PRIVADA);
 *  - `sensitive`: conversa privada (DM/canal privado do dono, app). Só pesquisa se o YUI_PRIVATE_SEARCH liberar este usuário; aí valem as proteções do
 *    modo privado: pedido explícito, consulta SÓ do texto literal da mensagem, scrubQuery e palavras proibidas, síntese com sensitive:true (nunca
 *    provedor anônimo), sem histórico nem memória, e log sem a consulta. `isOwner` (padrão: o dono configurado) só importa no modo "owner";
 *  - a síntese roda SEM ferramentas, SEM busca, SEM histórico e SEM memória: recebe só a pergunta e a evidência cercada como dado não confiável.
 * Devolve { kind: 'answer'|'summary'|'refused'|'failed', text, private, historyLine, usedSearch, sources, stats, ... } (ver runResearch).
 */
async function runResearchFor({ question = '', query = '', intent = '', userId = null, sensitive = false, isOwner, channelId = null, guildId = null, disabled, progress = null, deadlineMs, direta = false, userGuard = researchUserGuard } = {}) {
    const cfg = researchConfigNow();
    const owner = isOwner === undefined ? isOwnerId(userId) : isOwner === true;
    const privateMode = sensitive === true && privateSearchAllowed(cfg.privateSearch, { isOwner: owner });
    // Pesquisa DIRETA (sem o verbo "pesquise"): só quando quem chama a pede (`direta`: o turno da fila), no privado liberado e com o YUI_PRIVATE_SEARCH_DIRETA.
    const privateDirect = privateMode && direta === true && privateDirectAllowed(cfg, { isOwner: owner });
    try {
        return await runResearch(
            {
                question, query, intent, userId,
                sensitive: sensitive === true,
                privateSearch: privateMode,
                privateDirect,
                disabled: disabled === undefined ? isToolDisabled(guildId, 'search_web') : disabled === true,
                deadlineMs,
                config: { totalDeadlineMs: cfg.totalDeadlineMs, maxSteps: cfg.maxSteps, maxPages: cfg.maxPages, chargeRefinements: cfg.chargeRefinements, showSources: cfg.showSources }
            },
            {
                // searchForAgent: sensitive é sempre false (o agente já aplicou as regras do privado) e o teto GLOBAL por hora volta como limited:'global'.
                // `privado`: a pesquisa PRIVADA nunca é compartilhada nem reaproveitada entre pessoas (o searchWeb a deixa fora das buscas em andamento e do cache).
                search: (q, o) => searchForAgent(q, { ...(o?.max ? { max: o.max } : {}), userId: o?.userId ?? null, signal: o?.signal ?? null, privado: o?.private === true }),
                // `private` (modo privado): a leitura não registra nem o host da página no log (o host denuncia o assunto de uma pesquisa privada).
                readPage: (url, o) => fetchPageContent(url, { ...(o?.maxChars ? { maxChars: o.maxChars } : {}), ...(o?.totalDeadlineMs ? { totalDeadlineMs: o.totalDeadlineMs } : {}), ...(o?.signal ? { signal: o.signal } : {}), ...(o?.private ? { quiet: true } : {}) }),
                // Sem ferramentas, sem busca, SEM histórico (noHistory) e sem memória. No modo privado nem o canal entra (nada de persona de canal).
                synthesize: (prompt, o) => generateResponse(prompt, privateMode ? null : channelId, {
                    allowSearch: false, disableTools: true, noHistory: true, guildId: privateMode ? null : guildId, userId,
                    sensitive: o?.sensitive === true, deadlineAt: o?.deadlineAt
                }),
                forbiddenKeywords,
                isBlacklisted,
                onProgress: progress,
                userGuard,
                log: (level, message) => { try { logger[level]?.(message); } catch (_) { /* o log nunca derruba a pesquisa */ } }
            }
        );
    } catch (err) {
        logger.error(`[Pesquisa] falha inesperada no adaptador: ${scrubLogText(err?.message, 120)}`);
        return {
            ok: false, kind: 'failed', text: RESEARCH_FAILED_TEXT, sources: [], usedSearch: true, private: privateMode, query: '',
            historyLine: privateMode ? 'Tentei pesquisar na web a pedido do usuário (conversa privada), mas não deu certo agora.' : 'Tentei pesquisar, mas não deu certo agora.',
            stats: {}, trace: []
        };
    }
}

/**
 * A mensagem foi dirigida à Yui (menção, o nome dela, resposta a ela, DM, comando de barra ou app)? Conversa espontânea (chatter) NUNCA dispara pesquisa
 * sozinha nem gasta a cota de quem só falou no canal. Mesmo critério do contexto por horas (contextTargetFor). Nunca lança.
 */
function isDirectToYui(interaction, type, options = null) {
    if (options?.chatter === true) return false;
    const guildId = interaction?.guild?.id || interaction?.guildId;
    if (type !== 'mention' || !guildId) return true;
    try {
        const bot = interaction?.client?.user || getDiscordClient()?.user || null;
        if (bot && interaction.mentions?.has?.(bot, { ignoreEveryone: true })) return true;
        if (getServerSettings(guildId)?.respondToEveryone && interaction?.mentions?.everyone) return true;
        if (bot?.id && interaction?.mentions?.repliedUser?.id === bot.id) return true;
        const botName = String(config.botName || 'Yui').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`\\b${botName}\\b`, 'i').test(String(interaction?.content ?? ''));
    } catch (_) {
        return false;
    }
}

// A nota de "a pesquisa foi tentada e não deu certo" (searchFailureNote) mora em core/ai/searchIntent.js: o cérebro usa a mesma (etapa 6).

/** Resposta de texto para a cotação (a promessa "vou ver o dólar" vira a conversão de verdade, sem embed). Nunca lança. */
async function currencyAnswerText(args) {
    try {
        const info = await convertCurrency(args?.amount, args?.from, args?.to);
        if (!info || info.error) return String(info?.error || 'Não consegui consultar a cotação agora. Tente de novo em instantes.');
        const amount = Number(info.amount).toLocaleString('pt-BR');
        const result = Number(info.result).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const rate = Number(info.rate).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
        return `${amount} ${info.from} equivale a ${result} ${info.to} (1 ${info.from} = ${rate} ${info.to}).`;
    } catch (err) {
        logger.warn(`[Pesquisa] cotação falhou: ${scrubLogText(err?.message, 100)}`);
        return 'Não consegui consultar a cotação agora. Tente de novo em instantes.';
    }
}

// ── Chamada de ferramenta escrita como TEXTO ────────────────────────────────────────────────────────────────────────────────────────
// Limite do que as expressões sobre a resposta CRUA do modelo examinam: uma saída degenerada de 40 a 100 mil caracteres custava mais de 1 s nas
// expressões com varredura preguiçosa até o fim do texto (resíduo F1). Uma chamada de ferramenta escrita como texto é curta.
const TOOLCALL_SCAN_MAX = 12000;
const CALL_KWARG_RE = /([A-Za-z_][A-Za-z0-9_]{0,30})\s*=\s*(?:"((?:[^"\\]|\\.){0,2000})"|'((?:[^'\\]|\\.){0,2000})'|([^\s,)]{1,200}))/g;
const CALL_KWARG_SKIP = new Set(['__proto__', 'constructor', 'prototype']);
// O texto COMEÇA com "print(" (depois de cerca de código, "python" ou "tool_code" opcionais): a resposta inteira é uma chamada escrita.
const WRITTEN_CALL_START = /^(?:<ctrl\d+>[\s\S]{0,200}?)?[`\s]*(?:python\s*)?(?:tool_code\s*)?[`\s]*print\(/i;
/** `query="x", max=3` (argumentos nomeados, estilo Python) -> { query: 'x', max: '3' }. No máximo 12 pares; textos cortados. */
function parseCallKwargs(rawArgs) {
    const out = {};
    let n = 0;
    for (const m of String(rawArgs ?? '').slice(0, TOOLCALL_SCAN_MAX).matchAll(CALL_KWARG_RE)) {
        if (n++ >= 12) break;
        if (CALL_KWARG_SKIP.has(m[1])) continue;
        out[m[1]] = String(m[2] ?? m[3] ?? m[4] ?? '').replace(/\\(["'\\])/g, '$1');
    }
    return out;
}
/**
 * `print(default_api.search_web(query="x"))`, `default_api.generate_reply(content="oi")`, `tool_code` e variantes (com ou sem cerca de código) viram o
 * JSON {thought, tool, args} que o despachante entende. null quando o texto não é uma chamada escrita (ou passa de TOOLCALL_SCAN_MAX caracteres).
 * É a conversão que o despachante já fazia, agora também ANTES do stripThinking (que apagava a chamada, dava o provedor por falho e deixava só a
 * cerca ```), e com a entrada limitada (resíduo F1). Texto depois de um bloco </think> é o que vale.
 */
function writtenToolCallToJson(text) {
    let raw = typeof text === 'string' ? text : '';
    if (raw.includes('</think>')) raw = raw.slice(raw.lastIndexOf('</think>') + 8);
    raw = raw.trim();
    if (!raw || raw.length > TOOLCALL_SCAN_MAX) return null;
    const m = raw.match(/(?:<ctrl\d+>[\s\S]*?)?(?:print\(|default_api\.)\(?(\w+)(?:\(|\s+)+([^]*?)\)?$/i) ||
              raw.match(/(?:<ctrl\d+>[\s\S]*?)?\(?(generate_reply)(?:\(|\s+)+([^]*?)\)?$/i) ||
              raw.match(/(?:<ctrl\d+>[\s\S]*?)?\(?(\w{1,64})\(([^]*?)\)\)?$/i); // \w{1,64}: com \w+ uma palavra longa sem espaços era O(n²)
    if (!m) return null;
    // Chaves no texto: só vale a chamada de uma ferramenta CONHECIDA com um objeto JSON de argumentos entre parênteses (default_api.search_web({"query": "x"})) e sem "{"
    // antes dela. Um JSON solto ({"tool": ...}) continua sendo do despachante, não desta conversão.
    if (raw.includes('{')) {
        const knownName = isKnownToolName(m[1]) || canonicalToolName(m[1]) !== m[1];
        if (!knownName || !String(m[2] ?? '').trim().startsWith('{') || raw.slice(0, m.index).includes('{')) return null;
    }
    // Nome conhecido (ou apelido de search_web: web_search, google_search...), ou o marcador de código do modelo. "print(" só vale no COMEÇO do texto: uma resposta
    // normal que explica código ("Exemplo: print(soma(1,2))") não pode virar uma ferramenta inventada.
    if (!(isKnownToolName(m[1]) || canonicalToolName(m[1]) !== m[1] || WRITTEN_CALL_START.test(raw) || /default_api\.|tool_code/i.test(raw))) return null;
    const tool = m[1];
    let rawArgs = m[2].trim();
    // print(default_api.search_web({"query": "x"})): o ")" do print fica na cauda dos argumentos; o objeto JSON termina na última "}"
    if (rawArgs.startsWith('{')) rawArgs = rawArgs.replace(/\}[\s)]*$/, '}');
    let args = {};
    if (rawArgs.startsWith('{') && rawArgs.endsWith('}')) {
        try { args = JSON.parse(rawArgs); } catch (e) { args = {}; }
    } else if (tool === 'generate_reply') {
        const strMatch = rawArgs.match(/^(?:content=)?(['"]{1,3})([\s\S]*?)\1\)?$/i);
        if (strMatch) {
            args = { content: strMatch[2] };
        } else {
            let cleanArgs = rawArgs.replace(/^(?:content=)?(['"]{1,3})/i, '');
            cleanArgs = cleanArgs.replace(/(['"]{1,3})\)?$/i, '');
            args = { content: cleanArgs };
        }
    } else if (/^[A-Za-z_]\w*\s*=/.test(rawArgs)) {
        args = parseCallKwargs(rawArgs); // search_web(query="x")
    } else if (canonicalToolName(tool) === 'search_web') {
        const q = rawArgs.match(/^(['"]{1,3})([\s\S]*?)\1\)?$/);
        if (q) args = { query: q[2] };
    }
    return JSON.stringify({ thought: 'Executando ação ' + tool, tool, args });
}

// Chamada de ferramenta `generate_reply` (modo de ferramentas): devolve o TEXTO da resposta e se ela foi cortada pelo
// limite de tokens, como o ramo de texto puro, para a continuação e o aviso de corte valerem também aqui. Se o JSON dos
// argumentos veio cortado, recupera o `content` parcial. null = não é generate_reply ou não há texto aproveitável
// (o chamador segue com o JSON da ferramenta, como sempre).
function replyFromToolCall(name, argumentsText, finishReason, modelName) {
    if (name !== 'generate_reply') return null;
    const rec = recoverReplyContent(argumentsText);
    if (!rec.content.trim()) return null;
    const cut = isTruncatedFinish(finishReason);
    return { text: rec.content, modelName, truncated: rec.parsed ? cut : cut && !rec.complete, finishReason: finishReason ?? null };
}
// A ROTA PRIVADA COM IA LOCAL (core/ai/localPrivada.js; DESLIGADA por padrão: YUI_IA_LOCAL_PRIVADA): um provedor que só entra para a chamada privada (sensitive ou texto de anexo),
// ANTES da cadeia. Responde pelo modelo local do dono e, em qualquer falha (computador fora, prazo, resposta vazia, só raciocínio, JSON de ferramenta quebrado, pedido grande demais, disjuntor
// aberto), lança um erro `notTried`: o laço segue para a cadeia de sempre na MESMA chamada, sem contar como falha de provedor nem repetir nada ao usuário. Nada aqui vai ao log além do motivo.
async function tryLocalPrivada(prompt, systemPrompt, options = {}) {
    const r = await chamarLocalPrivada({
        system: systemPrompt, sistemaLeve: options.sistemaLeve ?? null, history: options.history || [], prompt,
        ferramentas: options.disableTools !== true, deadlineAt: options.deadlineAt,
    });
    if (!r.ok) {
        // fallback `fechar` (o padrão): o laço NÃO segue para a cadeia; a frase fixa é a resposta. `nuvem`: segue para a cadeia na mesma chamada.
        if (r.fechar === true) throw Object.assign(new ErroRotaLocalFechada(r.motivo), { notTried: true });
        throw Object.assign(new Error(`local-privada: ${r.motivo}`), { notTried: true, localPrivada: true, motivo: r.motivo });
    }
    return { text: r.texto, modelName: `${r.modelo} (local)`, truncated: r.finishReason === 'length', finishReason: r.finishReason };
}
async function tryLocal(prompt, systemPrompt, options = {}) {
    const useMcp = !!config.lmStudioApiKey;
    const connectionTimeout = providerSettings.local.timeout;
    const processingTimeout = 180000;
    console.log(`[IA] 1/5 Tentando Local (LM Studio) [Streamed | MCP: ${useMcp}]...`);
    const headers = { 'Content-Type': 'application/json' };
    if (useMcp) {
        headers['Authorization'] = `Bearer ${config.lmStudioApiKey}`;
    }
    const payload = {
        model: config.localLlmModel,
        messages: [
            { role: 'system', content: systemPrompt },
            ...options.history || [],
            { role: 'user', content: prompt }
        ],
        temperature: providerSettings.local.temperature,
        max_tokens: maxTokensDe('local', options),
        stream: true
    };
    if (useMcp && !options.disableTools) {
        const rawTools = options.radioMCPTools || buildToolsPayload(options.guildId || null, options.userId || null, { sensitive: options.sensitive === true || options.privateChat === true, chatter: options.chatter === true });
        payload.tools = sanitizeToolsForApi(rawTools);
    }
    const cancelSource = axios.CancelToken.source();
    let activeTimer = null;
    let streamRef = null; // o stream aberto: o prazo da pesquisa (options.deadlineAt) precisa conseguir cortá-lo (P9)
    const generation = new Promise(async (resolve, reject) => {
        activeTimer = setTimeout(() => {
            cancelSource.cancel('Timeout de Conexão/Ack');
            reject(Object.assign(new Error(`LM Studio não respondeu o Ack em ${connectionTimeout}ms`), { unreachable: true }));
        }, connectionTimeout);
        try {
            const response = await axios.post(config.localLlmUrl, payload, {
                headers,
                responseType: 'stream',
                cancelToken: cancelSource.token,
                timeout: 0
            });
            const stream = response.data;
            streamRef = stream;
            let collectedContent = '';
            let collectedToolCalls = {};
            let finalModelName = config.localLlmModel;
            let finishReason = null;
            let ackReceived = false;
            // As linhas do SSE ("data: {...}") chegam em pedaços de rede que podem terminar no meio de uma linha ou de um caractere de
            // 2 bytes (ç, ã, emoji). Os bytes passam por um decodificador UTF-8 e a sobra sem quebra espera o pedaço seguinte; no fim do
            // fluxo flush() entrega a última linha que ficou sem quebra (TG-11). Antes o pedaço partido sumia em silêncio.
            const splitter = createLineSplitter();
            let unreadableLines = 0;
            const handleLine = (line) => {
                const trimmed = line.trim();
                if (!trimmed) return;
                const dataText = sseDataOf(trimmed);
                if (dataText === '[DONE]') return;
                if (!ackReceived) {
                    ackReceived = true;
                    if (activeTimer) clearTimeout(activeTimer);
                    logger.info('[LM Studio] Ack recebido: timeout estendido para 180s.');
                    activeTimer = setTimeout(() => {
                        cancelSource.cancel('Timeout de Geração');
                        stream.destroy();
                        reject(new Error('LM Studio estourou o limite de 3 minutos na geração.'));
                    }, processingTimeout);
                }
                if (dataText === null) return; // comentário, keep-alive ou outro campo do SSE
                try {
                    const data = JSON.parse(dataText);
                    if (data.model) finalModelName = data.model;
                    if (data.choices && data.choices.length > 0) {
                        // O chunk final traz o finish_reason ('length' = cortada pelo limite de tokens).
                        if (data.choices[0].finish_reason) finishReason = data.choices[0].finish_reason;
                        const delta = data.choices[0].delta || {};
                        if (delta.content) {
                            collectedContent += delta.content;
                        }
                        if (delta.tool_calls) {
                            delta.tool_calls.forEach(tc => {
                                if (!collectedToolCalls[tc.index]) {
                                    collectedToolCalls[tc.index] = {
                                        name: '', arguments: '', id: tc.id, type: tc.type
                                    };
                                }
                                if (tc.function) {
                                    if (tc.function.name) collectedToolCalls[tc.index].name += tc.function.name;
                                    if (tc.function.arguments) collectedToolCalls[tc.index].arguments += tc.function.arguments;
                                }
                                if (tc.id) collectedToolCalls[tc.index].id = tc.id;
                            });
                        }
                    }
                } catch (e) {
                    unreadableLines++; // linha que não é JSON: contada e avisada no fim, sem o conteúdo
                }
            };
            stream.on('data', (chunk) => {
                for (const line of splitter.push(chunk)) handleLine(line);
            });
            stream.on('end', () => {
                for (const line of splitter.flush()) handleLine(line); // a última linha, se o fluxo terminou sem quebra
                if (activeTimer) clearTimeout(activeTimer);
                if (unreadableLines > 0) logger.warn(`[LM Studio] ${unreadableLines} linha(s) do stream não eram JSON válido (ignoradas).`);
                const toolKeys = Object.keys(collectedToolCalls);
                if (useMcp && toolKeys.length > 0) {
                    const firstTool = collectedToolCalls[toolKeys[0]];
                    console.log(`[MCP 2.0] Tool Finalizada (Stream): ${firstTool.name}`);
                    const asReply = replyFromToolCall(firstTool.name, firstTool.arguments, finishReason, `Modelo: ${finalModelName} (Stream)`);
                    if (asReply) {
                        resolve(asReply);
                        return;
                    }
                    let args = {};
                    try {
                        args = JSON.parse(firstTool.arguments);
                    } catch (e) {
                        logger.warn(`[MCP] Argumentos da ferramenta com JSON inválido (${firstTool.name}, finish=${finishReason ?? 'n/d'})`);
                    }
                    const formattedResponse = JSON.stringify({
                        thought: "Action triggered by LM Studio MCP 2.0 (Stream)",
                        tool: firstTool.name,
                        args: args
                    });
                    resolve({
                        text: formattedResponse,
                        modelName: `Modelo: ${finalModelName} (Stream)`
                    });
                } else if (collectedContent.trim().length > 0) {
                    resolve({
                        text: collectedContent,
                        modelName: `Modelo: ${finalModelName} (Stream)`,
                        truncated: isTruncatedFinish(finishReason),
                        finishReason
                    });
                } else {
                    reject(new Error('Stream finalizou sem conteúdo.'));
                }
            });
            stream.on('error', (err) => {
                if (activeTimer) clearTimeout(activeTimer);
                reject(err);
            });
        } catch (error) {
            if (activeTimer) clearTimeout(activeTimer);
            if (axios.isCancel(error)) {
                reject(new Error(error.message));
            } else {
                // Resposta de erro HTTP pedida como stream: lê a mensagem ("context length exceeded"...) para o pedido grande demais não
                // virar cota esgotada (F2). Com prazo curto; nunca lança.
                await drainErrorBody(error);
                reject(error);
            }
        }
    });
    // Prazo da pesquisa (P9): sem isto o Promise.race do agente abandonava a síntese, mas o LM Studio seguia gerando por até 180 s e disputava a
    // placa com o item seguinte da fila. Com `options.deadlineAt` o prazo cancela a requisição e destrói o stream.
    const limit = Number(options.deadlineAt);
    if (!Number.isFinite(limit)) return generation;
    let deadlineTimer = null;
    const deadline = new Promise((_, reject) => {
        deadlineTimer = setTimeout(() => {
            if (activeTimer) clearTimeout(activeTimer);
            cancelSource.cancel('Prazo da pesquisa');
            try { streamRef?.destroy(); } catch (_) { /* já fechado */ }
            reject(Object.assign(new Error('Prazo da pesquisa esgotado no provedor local.'), { code: 'TIMEOUT', deadline: true }));
        }, Math.max(1, limit - Date.now()));
    });
    return Promise.race([generation, deadline]).finally(() => clearTimeout(deadlineTimer));
}
async function tryGemini(prompt, systemPrompt, options = {}) {
    console.log(`[IA] 2/5 Tentando Google Gemini...`);
    const apiKeys = config.geminiApiKeys;
    if (apiKeys.length === 0) throw notConfigured('Nenhuma chave Gemini configurada.');
    const modelsToTry = [config.geminiModel];
    if (config.geminiModelFallback && config.geminiModelFallback !== config.geminiModel) {
        modelsToTry.push(config.geminiModelFallback);
    }
    let lastError = null;
    let lastStatus = null; // status HTTP da última falha com resposta
    let sizeFails = 0;     // falhas por tamanho do pedido (413, ou 400 de contexto)
    let otherFails = 0;    // todas as outras (cota, rede, formato)
    for (const modelName of modelsToTry) {
        for (let i = 0; i < apiKeys.length; i++) {
            const currentKey = apiKeys[i];
            if (geminiCooldowns[currentKey] && geminiCooldowns[currentKey][modelName] && Date.now() < geminiCooldowns[currentKey][modelName]) {
                console.log(`[Gemini] Ignorando chave ${i + 1}/${apiKeys.length} para o modelo ${modelName} (cooldown ativo).`);
                continue; // chave em cooldown não foi tentada: não diz nada sobre o tamanho do pedido (F2)
            }
            try {
                if (options.onProviderAttempt) {
                    try {
                        await options.onProviderAttempt(`gemini ${i + 1}/${apiKeys.length}`);
                    } catch (e) {
                    }
                }
                if (apiKeys.length > 1) {
                    console.log(`[Gemini] Usando chave ${i + 1}/${apiKeys.length} com modelo ${modelName}...`);
                }
                const payload = {
                    model: modelName,
                    messages: [
                        { role: 'system', content: systemPrompt },
                        ...options.history || [],
                        { role: 'user', content: prompt }
                    ],
                    temperature: providerSettings.gemini.temperature,
                    max_tokens: maxTokensDe('gemini', options),
                };
                if (!options.disableTools) {
                    const rawTools = options.radioMCPTools || buildToolsPayload(options.guildId || null, options.userId || null, { sensitive: options.sensitive === true || options.privateChat === true, chatter: options.chatter === true });
                    payload.tools = sanitizeToolsForApi(rawTools);
                }
                const response = await axios.post(config.geminiUrl, payload, {
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${currentKey}`
                    },
                    timeout: providerSettings.gemini.timeout
                });
                const choice = response.data?.choices?.[0];
                if (choice) {
                    const msg = choice.message;
                    if (msg.tool_calls && msg.tool_calls.length > 0) {
                        const firstTool = msg.tool_calls[0].function;
                        const asReply = replyFromToolCall(firstTool.name, firstTool.arguments, choice.finish_reason, 'Gemini');
                        if (asReply) return asReply;
                        let args = {};
                        try {
                            args = JSON.parse(firstTool.arguments);
                        } catch (e) {
                            logger.warn(`[Gemini MCP] Argumentos da ferramenta com JSON inválido (${firstTool.name}, finish=${choice.finish_reason ?? 'n/d'})`);
                        }
                        const formattedResponse = JSON.stringify({
                            thought: "Action triggered by Gemini MCP 2.0",
                            tool: firstTool.name,
                            args: args
                        });
                        return {
                            text: formattedResponse,
                            modelName: 'Gemini'
                        };
                    } else if (msg.content) {
                        let content = msg.content;
                        let cleanVal = content.trim();
                        const genReplyMatch = cleanVal.match(/(?:tool_code[\s\n]*)?(?:```(?:python)?[\s\n]*)?(?:print\()?\(?(?:default_api\.)?generate_reply(?:\(|\s+)+(?:content=)?(['"]{1,3})([\s\S]*?)\1/i);
                        if (genReplyMatch) {
                            content = genReplyMatch[2].trim();
                        } else {
                            const prefixRegex = /^(?:tool_code[\s\n]*)?(?:```(?:python)?[\s\n]*)?(?:print\()?\(?(?:default_api\.)?generate_reply(?:\(|\s+)+(?:content=)?(['"]{1,3})/i;
                            const prefixMatch = cleanVal.match(prefixRegex);
                            if (prefixMatch) {
                                const quoteChar = prefixMatch[1];
                                cleanVal = cleanVal.replace(prefixRegex, '');
                                const escapedQuote = quoteChar.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
                                const suffixRegex = new RegExp(escapedQuote + '\\)?\\)?(?:\\s*```)?$', 'i');
                                cleanVal = cleanVal.replace(suffixRegex, '');
                                content = cleanVal.trim();
                            } else if (/^(?:tool_code[\s\n]*)?(?:```(?:python)?[\s\n]*)?(?:print\()?\(?(?:default_api\.)?(\w+)\(/i.test(cleanVal) || /tool_code[\s\n]*(?:```)?/i.test(content)) {
                                // A chamada escrita é a de uma PESQUISA (search_web ou apelido: web_search, google_search...)? Não é lixo: o generateResponse a converte no JSON da
                                // ferramenta (F4) e o despachante executa. Qualquer outra chamada escrita como texto segue sendo formato inválido (o próximo provedor responde).
                                const writtenSearch = options.disableTools ? null : writtenToolCallToJson(content);
                                let isSearchCall = false;
                                try { isSearchCall = Boolean(writtenSearch) && canonicalToolName(JSON.parse(writtenSearch).tool) === 'search_web'; } catch (_) { isSearchCall = false; }
                                if (!isSearchCall) {
                                    const cleanedText = stripThinking(content).trim();
                                    if (cleanedText && !/^(?:tool_code|default_api\.|print\()/i.test(cleanedText)) {
                                        content = cleanedText;
                                    } else {
                                        throw new Error('Gemini retornou tool_code como texto (formato inválido)');
                                    }
                                }
                            }
                        }
                        return {
                            text: content,
                            modelName: 'Gemini',
                            truncated: isTruncatedFinish(choice.finish_reason),
                            finishReason: choice.finish_reason ?? null
                        };
                    }
                }
                otherFails++; // resposta sem texto nem ferramenta aproveitável: falha que não é de tamanho
            } catch (error) {
                const status = error.response ? error.response.status : 'Unknown';
                const msg = error.response?.data?.error?.message || error.message;
                if (error.response) lastStatus = error.response.status;
                if (isTooLargeError(error, options.approxTokens || 0)) sizeFails++; else otherFails++;
                logger.warn(`[Gemini] Falha na chave ${i + 1} com o modelo ${modelName} (Status: ${status}): ${scrubLogText(msg, 200)}`);
                if (status === 429) {
                    if (!geminiCooldowns[currentKey]) {
                        geminiCooldowns[currentKey] = {};
                    }
                    geminiCooldowns[currentKey][modelName] = Date.now() + 120000;
                    console.log(`[Gemini] Chave ${i + 1} em cooldown de 2 minutos para o modelo ${modelName}.`);
                }
                lastError = new Error(`Chave ${i + 1} (${modelName}): ${msg}`);
            }
        }
    }
    throw providerError(`Todas as chaves Gemini falharam em todos os modelos. Último erro: ${lastError ? lastError.message : 'Nenhuma chave válida'}`, null, {
        ...(lastStatus ? { status: lastStatus } : {}),
        // Todas as chaves em cooldown: nada foi tentado (notTried). Senão, vale só o que as chaves tentadas responderam.
        ...(sizeFails + otherFails === 0 ? { notTried: true } : { tooLarge: sizeFails > 0 && otherFails === 0 })
    });
}

async function tryCloudflare(prompt, systemPrompt, options = {}) {
    const accountId = config.cloudflareAccountId || process.env.CLOUDFLARE_ACCOUNT_ID;
    const apiToken = config.cloudflareApiToken || process.env.CLOUDFLARE_API_TOKEN;
    const model = config.cloudflareModel || process.env.CLOUDFLARE_MODEL || '@cf/meta/llama-3.1-8b-instruct-fast';

    if (!accountId || !apiToken) {
        throw notConfigured('Cloudflare Workers AI não configurado (falta CLOUDFLARE_ACCOUNT_ID ou CLOUDFLARE_API_TOKEN)');
    }

    console.log(`[IA] Tentando Cloudflare Workers AI (${model})...`);

    const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`;
    const headers = {
        'Authorization': `Bearer ${apiToken}`,
        'Content-Type': 'application/json'
    };

    const messages = [
        { role: 'system', content: systemPrompt },
        ...(options.history || []),
        { role: 'user', content: prompt }
    ];

    try {
        const response = await axios.post(url, {
            messages,
            max_tokens: maxTokensDe('cloudflare', options),
            temperature: providerSettings.cloudflare.temperature
        }, {
            headers,
            timeout: providerSettings.cloudflare.timeout
        });

        const result = response.data?.result;
        const text = result?.response || response.data?.response;

        if (text) {
            return {
                text: text.trim(),
                modelName: `Cloudflare (${model.split('/').pop()})`
            };
        }

        throw new Error('Cloudflare retornou resposta vazia');
    } catch (error) {
        const msg = error.response?.data?.errors?.[0]?.message || error.response?.data?.error || error.message;
        throw providerError(`Cloudflare AI Error: ${msg}`, error);
    }
}

async function tryPollinations(prompt, systemPrompt) {
    logger.info('[IA] Tentando Pollinations...');
    // Só POST. O GET de reserva colocava o prompt de sistema inteiro (cerca de 14 mil caracteres) na URL, que nunca cabia (TG-30/D8).
    const response = await axios.post('https://text.pollinations.ai/', {
        messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: prompt }
        ],
        model: 'openai',
        seed: Math.floor(Math.random() * 1000),
        jsonMode: false
    }, {
        headers: { 'Content-Type': 'application/json' },
        timeout: providerSettings.pollinations.timeout
    });
    if (response.data) {
        const text = typeof response.data === 'string' ? response.data :
            (response.data.choices?.[0]?.message?.content || response.data.response);
        if (text) {
            return { text: text, modelName: 'Pollinations (OpenAI-Mirror)' };
        }
    }
    throw new Error('Pollinations devolveu resposta vazia');
}
/**
 * Yui Gateway (servidor de IA próprio): tenta, com failover automático, todos os
 * provedores configurados (Groq, Gemini, Hugging Face, OpenRouter, Cloudflare...).
 * Fica logo depois do LM Studio na cadeia. Conversas sensíveis (contexto pessoal)
 * nunca vão para provedores anônimos.
 */
async function tryGateway(prompt, systemPrompt, options = {}) {
    console.log(`[IA] Tentando Yui Gateway...`);
    if (!gatewayInChain()) {
        throw notConfigured('Yui Gateway desativado ou sem provedores configurados');
    }
    const result = await getGateway().chat({
        model: 'auto',
        messages: [
            { role: 'system', content: systemPrompt },
            ...(options.history || []),
            { role: 'user', content: prompt }
        ],
        max_tokens: maxTokensDe('gateway', options),
        temperature: providerSettings.gateway.temperature
    }, { sensitive: Boolean(options.sensitive) });
    const text = result?.choices?.[0]?.message?.content;
    if (!text) {
        throw new Error('Gateway devolveu resposta vazia');
    }
    const via = result.x_gateway || {};
    const finishReason = result?.choices?.[0]?.finish_reason ?? null;
    return { text, modelName: `Gateway → ${via.provider || '?'} (${via.model || '?'})`, truncated: isTruncatedFinish(finishReason), finishReason };
}
async function tryHuggingFace(prompt, systemPrompt, options = {}) {
    console.log(`[IA] Tentando HuggingFace Public (Router)...`);

    const headers = { 'Content-Type': 'application/json' };
    if (config.hfToken && config.hfToken.length > 5) {
        headers['Authorization'] = `Bearer ${config.hfToken}`;
    }
    try {
        const modelName = config.hfModel || "Qwen/Qwen2.5-72B-Instruct";
        const response = await axios.post(config.hfApiUrl, {
            model: modelName,
            messages: [
                { role: 'system', content: systemPrompt },
                ...options.history || [],
                { role: 'user', content: prompt }
            ],
            max_tokens: maxTokensDe('hf', options),
            temperature: providerSettings.hf.temperature,
            stream: false
        }, { headers, timeout: providerSettings.hf.timeout });
        if (response.data?.choices?.[0]?.message?.content) {
            const finishReason = response.data.choices[0].finish_reason ?? null;
            return {
                text: response.data.choices[0].message.content,
                modelName: `HuggingFace (${modelName.split('/').pop()} via Router)`,
                truncated: isTruncatedFinish(finishReason),
                finishReason
            };
        }
    } catch (error) {
        const status = error.response ? error.response.status : null;
        if (status === 402 || status === 429) {
            geminiCooldowns['hf_router'] = Date.now() + (status === 402 ? 30 * 60 * 1000 : 2 * 60 * 1000);
            logger.warn(`[HuggingFace] Router retornou ${status} (créditos/cota). Cooldown ativado.`);
        }
        const msg = error.response?.data?.error?.message || error.message;
        throw providerError(`HF Router Error: ${msg}`, error);
    }
    throw new Error('HF retornou formato inválido');
}
async function tryGroq(prompt, systemPrompt, options = {}) {
    console.log(`[IA] Tentando GROQ...`);
    const apiKeys = config.groqApiKeys;
    if (apiKeys.length === 0) {
        throw notConfigured('Nenhuma chave GROQ configurada (GROQ_API_KEY)');
    }
    const modelName = config.groqModel || 'openai/gpt-oss-120b';
    let lastError = null;
    let lastStatus = null; // status HTTP da última falha com resposta
    let sizeFails = 0;     // falhas por tamanho do pedido (413, ou 400 de contexto)
    let otherFails = 0;    // todas as outras (cota, rede, formato)
    for (let i = 0; i < apiKeys.length; i++) {
        const currentKey = apiKeys[i];
        if (geminiCooldowns[`groq_${currentKey}`] && Date.now() < geminiCooldowns[`groq_${currentKey}`]) {
            console.log(`[GROQ] Ignorando chave ${i + 1}/${apiKeys.length} (cooldown ativo).`);
            continue; // chave em cooldown não foi tentada: não diz nada sobre o tamanho do pedido (F2)
        }
        try {
            if (apiKeys.length > 1) {
                console.log(`[GROQ] Usando chave ${i + 1}/${apiKeys.length} com modelo ${modelName}...`);
            }
            const response = await axios.post(config.groqApiUrl, {
                model: modelName,
                messages: [
                    { role: 'system', content: systemPrompt },
                    ...options.history || [],
                    { role: 'user', content: prompt }
                ],
                max_tokens: maxTokensDe('groq', options),
                temperature: providerSettings.groq.temperature,
                stream: false
            }, {
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${currentKey}`
                },
                timeout: providerSettings.groq.timeout
            });
            if (response.data?.choices?.[0]?.message?.content) {
                if (apiKeys.length > 1) {
                    console.log(`[GROQ] Resposta recebida via chave ${i + 1}/${apiKeys.length}.`);
                }
                const finishReason = response.data.choices[0].finish_reason ?? null;
                return {
                    text: response.data.choices[0].message.content,
                    modelName: `GROQ (${modelName})`,
                    truncated: isTruncatedFinish(finishReason),
                    finishReason
                };
            }
            otherFails++; // resposta sem texto aproveitável: falha que não é de tamanho
        } catch (error) {
            const status = error.response ? error.response.status : 'Unknown';
            const msg = error.response?.data?.error?.message || error.message;
            if (error.response) lastStatus = error.response.status;
            if (isTooLargeError(error, options.approxTokens || 0)) sizeFails++; else otherFails++;
            logger.warn(`[GROQ] Falha na chave ${i + 1} (Status: ${status}): ${scrubLogText(msg, 200)}`);
            if (status === 429) {
                geminiCooldowns[`groq_${currentKey}`] = Date.now() + 120000;
                console.log(`[GROQ] Chave ${i + 1} em cooldown de 2 minutos.`);
            }
            lastError = new Error(`Chave ${i + 1}: ${msg}`);
        }
    }
    throw providerError(`Todas as chaves GROQ falharam. Último erro: ${lastError ? lastError.message : 'Nenhuma chave válida'}`, null, {
        ...(lastStatus ? { status: lastStatus } : {}),
        // Todas as chaves em cooldown: nada foi tentado (notTried). Senão, vale só o que as chaves tentadas responderam.
        ...(sizeFails + otherFails === 0 ? { notTried: true } : { tooLarge: sizeFails > 0 && otherFails === 0 })
    });
}
// O GET do status do Horde tinha timeout NENHUM: um servidor pendurado segurava a fila inteira (o pedido seguinte virava "Posição: 1" e nada rodava). Agora
// cada consulta tem 15 s, o conjunto tem teto de espera e o prazo da pesquisa (options.deadlineAt) também corta a espera.
const HORDE_STATUS_TIMEOUT_MS = 15_000;
const HORDE_MAX_WAIT_MS = 240_000;
async function tryKoboldHorde(prompt, systemPrompt, options = {}) {
    console.log(`[IA] Tentando Kobold Horde...`);
    const hordeHeaders = {
        'Content-Type': 'application/json',
        'Client-Agent': 'YuiBot:2.1:Maint'
    };
    if (config.hordeApiKey && config.hordeApiKey !== '0000000000') {
        hordeHeaders['apikey'] = config.hordeApiKey;
    } else {
        hordeHeaders['apikey'] = '0000000000';
    }
    const response = await axios.post(config.hordeUrl, {
        prompt: `### System:\n${systemPrompt}\n\n### User:\n${prompt}\n\n### Response:\n`,
        params: {
            n: 1,
            max_length: maxTokensDe('horde', options),
            temperature: providerSettings.horde.temperature,
            rep_pen: 1.1
        },
        models: ["Mistral", "Llama 3", "Qwen", "Alpaca", "Gemma"],
        nsfw: true,
        censor_nsfw: false,
        shared: true,
    }, {
        headers: hordeHeaders,
        timeout: providerSettings.horde.timeout + 20000
    });
    const jobId = response.data.id;
    if (!jobId) throw new Error('Horde não aceitou o job (Sem ID)');
    let attempts = 0;
    const hordeStartedAt = Date.now();
    while (attempts < 60) {
        if (Number.isFinite(options?.deadlineAt) && Date.now() >= options.deadlineAt) throw new Error('Horde: prazo da pesquisa esgotado');
        if (Date.now() - hordeStartedAt > HORDE_MAX_WAIT_MS) throw new Error('Kobold Horde Timeout (espera máxima)');
        await new Promise(r => setTimeout(r, 3000));
        const statusCheck = await axios.get(`https://stablehorde.net/api/v2/generate/text/status/${jobId}`, {
            headers: hordeHeaders,
            timeout: HORDE_STATUS_TIMEOUT_MS
        });
        if (statusCheck.data.done) {
            return { text: statusCheck.data.generations[0].text, modelName: 'Kobold Horde (Cluster)' };
        }
        if (!statusCheck.data.is_possible) {
            throw new Error('Horde diz que este request é impossível (sem workers compatíveis)');
        }
        attempts++;
    }
    throw new Error('Kobold Horde Timeout (Fila muito longa)');
}
// Cérebro separado (etapa 5): um PASSO do turno vai ao cérebro (chat.turn). O cérebro monta o prompt (persona, memória, histórico e a oferta
// das ferramentas, com as regras dele) e chama a IA; aqui fica só o acabamento que o generateResponse sempre fez com a resposta (raciocínio,
// chamada de ferramenta escrita como texto, rodapé do modelo). Cérebro fora: lança o erro CEREBRO_INDISPONIVEL (a fila responde o aviso).
async function generateThroughCerebro(turn, prompt, channelId, options = {}) {
    if (typeof options.onProviderAttempt === 'function') {
        try { await options.onProviderAttempt('cérebro'); } catch (_) { /* só o aviso de progresso */ }
    }
    const out = await turn.generate(prompt, {
        noTools: options.disableTools === true,
        noHistory: options.noHistory === true,
        persona: Boolean(options.persona),
        memory: Object.prototype.hasOwnProperty.call(options, 'memoryBlock'),
        thirdParty: options.thirdPartyPrompt === true,
        voicePersona: options.voice === true && options.voiceSpeak !== false,
        attachment: typeof options.attachmentBlock === 'string' && options.attachmentBlock.length > 0,
        chatter: options.chatter === true,
        main: options.turnoPrincipal === true,
        deadlineAt: Number.isFinite(options.deadlineAt) ? Number(options.deadlineAt) : null,
        guildName: typeof options.guildName === 'string' ? options.guildName : null,
        channelName: typeof options.channelName === 'string' ? options.channelName : null,
        // Etapa 6: a BUSCA AUTOMÁTICA (a do allowSearch, ex.: o "jogo não encontrado" do check_game_info) roda no cérebro; só a fala do
        // próprio autor vai para a porta da busca. Conversa sensível e search_web desligada no servidor: o cérebro não pesquisa.
        allowSearch: options.allowSearch === true,
        searchPrompt: typeof options.searchPrompt === 'string' ? options.searchPrompt.slice(0, 2000) : null,
        // a letra da música do turno (core/letras/contexto.js), montada aqui no bot (o status do Spotify só existe neste processo): o cérebro põe no prompt como dado
        // laço da DM do dono (YUI_LACO_DM, no cérebro): o bot só confirma que a mensagem foi digitada por ele na DM, sem encaminhar nem anexar
        pedidoDireto: options.pedidoDireto === true,
        contextoDoBot: typeof options.contextoDoTurno === 'string' && options.contextoDoTurno ? options.contextoDoTurno.slice(0, 8000) : null,
    });
    // Voz unificada (contrato B): o nível que o CÉREBRO decidiu para este passo. Invalidado = o texto devolvido não vale e nada sai.
    if (out.audiencia !== undefined && turn.audienciaCtl) {
        try { turn.audienciaCtl.registrarResultado(out.audiencia); } catch (_) { /* registrarResultado é à prova de erro; na dúvida o nível fica público */ }
        if (turn.audienciaCtl.invalidada) return '';
    }
    let text = String(out.text ?? '');
    if (!out.failed) {
        // com a web no prompt as ferramentas ficaram fora da chamada: nada de converter texto em chamada de ferramenta
        const writtenCall = (options.disableTools || out.usedSearch) ? null : writtenToolCallToJson(text);
        let stripped = writtenCall || stripThinking(text);
        if (!stripped && text) {
            const recovered = extractThinkingFallback(text);
            if (recovered && /[\p{L}\p{N}]/u.test(recovered.replace(/<\/?think>/gi, ''))) stripped = recovered;
        }
        text = String(stripped ?? '').trim() || EMPTY_REPLY_TEXT;
    }
    const model = out.model || 'cérebro';
    if (typeof options.onMeta === 'function') {
        try { options.onMeta({ provider: 'cerebro', model, finishReason: 'n/d', continuations: 0, nativeTools: false, truncated: false, usedSearch: out.usedSearch === true, searchFailure: out.searchFailure || '', searchRetryAfterMs: out.searchRetryAfterMs || 0 }); } catch (_) { /* só telemetria */ }
    }
    // Rodapé como o do generateResponse: o modelo (quando mudou no canal) e o "🔎 Search" (a resposta veio da web: o contexto não a guarda).
    if (!out.failed) {
        const footer = [];
        if (getShowModel() && (!channelId || lastModelByChannel[channelId] !== model)) {
            if (channelId) lastModelByChannel[channelId] = model;
            footer.push(model);
        }
        if (out.usedSearch) footer.push('🔎 Search');
        if (footer.length) text += `\n-# ${footer.join(' | ')}`;
    }
    return text;
}
// O rodapé do modelo numa resposta que veio pronta do cérebro (o /yui do chat.yui): a mesma regra do generateResponse (só quando o modelo mudou
// no canal e o painel pede); junta com um "-# 🔎 Search" que já esteja no fim.
function withCerebroModelFooter(text, channelId, model) {
    const out = String(text ?? '');
    if (!model || !getShowModel() || (channelId && lastModelByChannel[channelId] === model)) return out;
    if (channelId) lastModelByChannel[channelId] = model;
    const m = /\n-# 🔎 Search$/.exec(out);
    return m ? `${out.slice(0, m.index)}\n-# ${model} | 🔎 Search` : `${out}\n-# ${model}`;
}
// Cérebro separado (etapa 6): a PESQUISA da fila (o modelo chamou search_web, ou a guarda trocou uma promessa por pesquisa) roda inteira no
// cérebro (research.turn): buscas, escolha das fontes, leitura das páginas, síntese e organização. Aqui fica a interface (o progresso na
// mensagem "Processando..." e a entrega). Sem o cérebro separado: o agente de sempre, neste processo (runResearchFor).
function researchForQueue(params) {
    const turn = currentContext();
    if (isRemoteTurn(turn)) {
        noteProcessando('pesquisando');
        return turn.research({ question: params.question, query: params.query ?? '', intent: params.intent ?? '' }, { progress: params.progress });
    }
    return runResearchFor({ ...params, direta: true }); // o turno da fila: a pesquisa direta (YUI_PRIVATE_SEARCH_DIRETA) só vale aqui
}
// Cérebro separado (etapa 6): o "Processando..." GUARDADO (discord/processandoGuardado.js). Enquanto o turno da fila está aberto, o bot guarda o
// id da mensagem original e o do "Processando...", o canal, a conversa, o estado e a hora; no fim do turno o registro sai. Se o bot cair no
// meio, na volta ele avisa nessa mensagem ("fui reiniciada no meio, pede de novo"). No processo único nada disto liga (sem store e sem turno).
// Sem mensagem provisória (só "digitando"): o registro é do tipo "digitando" e a chave é o id da mensagem ORIGINAL da pessoa.
function guardarProcessando({ interaction, replyMessage, guildId, channelId, userId, digitando = false }) {
    const turn = currentContext();
    const store = processandoStore();
    if (!store || !isRemoteTurn(turn)) return false;
    try {
        if (digitando) {
            if (!interaction?.id) return false;
            const canal = String(interaction.channelId ?? interaction.channel?.id ?? channelId ?? '');
            const ok = store.guardar({ mensagemOriginal: interaction.id, mensagemProcessando: null, digitando: true, canal, conversa: processandoConversaDe({ guildId, channelId, userId }), turno: turn.turnId, resposta: true });
            if (ok) turn.processando = String(interaction.id);
            return ok;
        }
        if (!replyMessage?.id) return false;
        const canal = String(replyMessage.channelId ?? replyMessage.channel?.id ?? channelId ?? '');
        const ok = store.guardar({ mensagemOriginal: interaction?.id, mensagemProcessando: replyMessage.id, canal, conversa: processandoConversaDe({ guildId, channelId, userId }), turno: turn.turnId, resposta: true });
        if (ok) turn.processando = String(replyMessage.id);
        return ok;
    } catch (_) { return false; }
}
function noteProcessando(estado) {
    const turn = currentContext();
    const store = processandoStore();
    if (!store || !isRemoteTurn(turn) || !turn.processando) return false;
    try { return store.atualizar(turn.processando, estado); } catch (_) { return false; }
}
function soltarProcessando() {
    const turn = currentContext();
    const store = processandoStore();
    if (!store || !isRemoteTurn(turn) || !turn.processando) return false;
    const key = turn.processando;
    turn.processando = null;
    try { return store.remover(key); } catch (_) { return false; }
}
// O prompt de sistema da conversa (com e sem a memória): UMA fonte só para a cadeia antiga e para o caminho do Gateway (modo separado).
function buildConversationPrompts(channelId, guildId, options, searchHiddenHere) {
    // O TEXTO do prompt de sistema tem UMA fonte só (etapa 6, pedido da Liz): core/ai/promptConversa.js, o mesmo módulo que o cérebro usa no
    // chat.turn. Aqui ficam só os DADOS do Discord: o prompt do servidor, a persona (o dono em DM/canal privado e o app têm override; o Discord
    // público segue a original), o ambiente, o rádio tocando, a regra "toda resposta é FINAL" (sem citar ferramenta quando elas estão fechadas),
    // a persona e o humor do canal, a memória (só no prompt "com memória": provedor anônimo nunca a recebe) e o bloco de voz, que é o ÚLTIMO
    // (voiceSpeak=false: pedido de voz cuja resposta fica só no texto; ele não ganha a persona curta de fala).
    let radioBlock = '';
    if (guildId) {
        try { radioBlock = radioPromptBlock(getSession(guildId)); } catch (_) { radioBlock = ''; }
    }
    return buildConversationSystemPrompt({
        serverPrompt: getServerPrompt(guildId),
        persona: options.persona,
        guildName: options.guildName,
        channelName: options.channelName,
        radioBlock,
        noToolRule: Boolean(options.disableTools || searchHiddenHere),
        channelSettings: channelId ? channelSettings[channelId] : null,
        memoryBlock: options.memoryBlock,
        voice: options.voice === true && options.voiceSpeak !== false,
        // conhecimento de jogos (só a chamada principal da conversa o calcula: ver processQueueItem); vai antes da memória e da voz
        conhecimento: [options.conhecimento, options.contextoDoTurno].filter((s) => typeof s === 'string' && s).join('\n\n'),
    });
}
// search_web fora da oferta (e fora das regras de prompt que mandam chamá-la): desligada no servidor, ou conversa privada que o YUI_PRIVATE_SEARCH não liberou.
function searchHiddenForPrompt(guildId, sensitive, options) {
    return isToolDisabled(guildId, 'search_web') || !searchOfferedFor({ sensitive: sensitive || options.privateChat === true, userId: options.userId, chatter: options.chatter === true });
}
// O controlador do rádio (Modo Alexa): só escolhe a ferramenta MCP; o mesmo texto na cadeia antiga e no caminho do Gateway.
const RADIO_CONTROLLER_PROMPT = "Você é o controlador automático do player de rádio de música (Modo Alexa).\n" +
    "Sua ÚNICA função é selecionar a ferramenta MCP correta para controlar a música.\n" +
    "É ESTRITAMENTE PROIBIDO responder com saudações, conversas casuais ou frases como 'E aí, blz?', 'oi', 'oque você precisa'.\n" +
    "Você DEVE SEMPRE chamar uma ferramenta MCP em formato JSON.\n\n" +
    "MAPEAMENTO DE COMANDOS:\n" +
    "- 'para', 'pare', 'parar', 'pause', 'pausa', 'desliga', 'stop', 'silêncio' -> radio_pause_resume\n" +
    "- 'toca X', 'coloca X', 'play X', 'música X', 'som' -> radio_play_music\n" +
    "- 'pula', 'passa', 'próxima', 'next' -> radio_next_track\n" +
    "- 'volta', 'anterior' -> radio_prev_track\n" +
    "- 'sai', 'tchau', 'vaza', 'desconecta' -> radio_leave_call\n" +
    "- 'fila', 'lista' -> radio_show_queue\n" +
    "- 'embaralha', 'aleatório', 'shuffle' -> radio_toggle_shuffle\n" +
    "- Qualquer outro assunto, conversa casual ou fala não-musical -> radio_unknown_command\n\n" +
    "RETORNE APENAS A CHAMADA DE FERRAMENTA MCP EM JSON. NUNCA GERE TEXTO CONVERSACIONAL.";

// ── Gateway único (fase 1) ───────────────────────────────────────────────────────────────────────────────────────────
// Em modo separado (YUI_CEREBRO_EXTERNO=true) a conversa é do cérebro (generateThroughCerebro). O que sobra no bot (rádio, análise e tradução semanal
// do GTA, /sauce, a síntese da pesquisa com o cérebro fora) NÃO entra mais na cadeia antiga de provedores: usa o Gateway que existe em CADA processo.
//  - texto: AI Manager, backend "gateway" pedido pelo nome (o backend ativo do bot segue "legacy-chain"): privacidade, prazo e continuação ficam no Manager;
//  - rádio: Gateway em processo, com as ferramentas MCP do rádio como ferramentas nativas (o despachante também lê o JSON escrito como texto).
// Nunca lança: a falha vira o mesmo texto fixo da cadeia antiga (LIMITS_REACHED_TEXT, EMPTY_REPLY_TEXT, pedido grande demais).
let avisouCadeiaAntigaSeparado = false;
function avisarCadeiaAntigaEmModoSeparado(origem) {
    if (avisouCadeiaAntigaSeparado) return;
    avisouCadeiaAntigaSeparado = true;
    logger.warn(`[IA] cadeia antiga alcançada em modo separado: origem=${origem} (esperado: nenhuma; o Gateway atende o bot)`);
}
// A chamada de ferramenta que o Gateway devolveu, no mesmo texto que a cadeia antiga devolvia (generate_reply vira o texto; as demais, o JSON do despachante).
function textFromGatewayToolCall(toolCall, finishReason) {
    const fn = toolCall?.function ?? {};
    const asReply = replyFromToolCall(fn.name, fn.arguments, finishReason, 'Gateway');
    if (asReply) return asReply.text;
    let args = {};
    try {
        args = JSON.parse(fn.arguments);
    } catch (e) {
        logger.warn(`[Gateway MCP] Argumentos da ferramenta com JSON inválido (${fn.name}, finish=${finishReason ?? 'n/d'})`);
    }
    return JSON.stringify({ thought: 'Action triggered by Gateway MCP', tool: fn.name, args });
}
async function generateViaGateway(prompt, channelId = null, options = {}) {
    const sensitive = options.sensitive === true;
    const guildId = options.guildId || options.guild?.id || null;
    const searchHiddenHere = searchHiddenForPrompt(guildId, sensitive, options);
    // Texto de anexo ou memória no prompt: nada disso vai para provedor anônimo (a cadeia antiga mandava o prompt SEM memória aos anônimos; o Gateway não diz qual provedor atende).
    const noAnonymous = (typeof options.attachmentBlock === 'string' && options.attachmentBlock.length > 0) || (typeof options.memoryBlock === 'string' && options.memoryBlock.length > 0);
    const gatewaySensitive = sensitive || noAnonymous;
    const researchDeadline = Number.isFinite(options.deadlineAt) ? Number(options.deadlineAt) : null;
    let approxTokens = 0;
    try {
        if (researchDeadline !== null && Date.now() >= researchDeadline) {
            logger.warn('[IA] Prazo da pesquisa esgotado: o Gateway nem foi chamado.');
            return LIMITS_REACHED_TEXT;
        }
        const radio = options.radioMode === true && options.disableTools !== true;
        // Sem ferramentas no texto: o Gateway do bot só devolve texto; a regra "sem ferramenta" entra no prompt como na cadeia antiga com disableTools.
        const { withMemory } = buildConversationPrompts(channelId, guildId, radio ? options : { ...options, disableTools: true }, searchHiddenHere);
        const sentHistory = options.noHistory === true ? [] : getHistory(channelId, { sensitive });
        const system = radio ? RADIO_CONTROLLER_PROMPT : withMemory;
        approxTokens = estimateTokens(system.length + String(prompt ?? '').length + sentHistory.reduce((n, h) => n + String(h?.content ?? '').length, 0));
        let raw;
        let nativeTools = false;
        if (radio) {
            const rawTools = options.radioMCPTools || buildToolsPayload(guildId, options.userId || null, { sensitive: sensitive || options.privateChat === true, chatter: options.chatter === true });
            const tools = sanitizeToolsForApi(rawTools);
            const result = await getGateway().chat({
                model: 'auto',
                messages: [{ role: 'system', content: system }, ...sentHistory, { role: 'user', content: prompt }],
                max_tokens: maxTokensDe('gateway', options),
                temperature: providerSettings.gateway.temperature,
                ...(tools ? { tools, tool_choice: 'auto' } : {}),
            }, { sensitive: gatewaySensitive });
            const choice = result?.choices?.[0];
            const toolCalls = choice?.message?.tool_calls;
            nativeTools = Boolean(tools);
            raw = Array.isArray(toolCalls) && toolCalls.length > 0 ? textFromGatewayToolCall(toolCalls[0], choice.finish_reason) : choice?.message?.content;
        } else {
            raw = await aiManager.chat({
                prompt, system, history: sentHistory, sensitive: gatewaySensitive, tokensPorProvedor: true,
                ...(researchDeadline !== null ? { deadlineAt: researchDeadline } : {}), backendName: 'gateway',
            });
        }
        if (!raw || !String(raw).trim()) throw new Error('Resposta vazia');
        // Mesma limpeza da cadeia antiga: a chamada escrita como texto vira o JSON da ferramenta ANTES do stripThinking; sem texto sobrando, tenta resgatar do raciocínio.
        const writtenCall = options.disableTools ? null : writtenToolCallToJson(String(raw));
        let out = writtenCall || stripThinking(String(raw));
        if (!out && raw) {
            const recovered = extractThinkingFallback(String(raw));
            if (recovered && /[\p{L}\p{N}]/u.test(recovered.replace(/<\/?think>/gi, ''))) {
                logger.warn('[Parser] Resposta resgatada do bloco de raciocínio (thinking)');
                out = recovered;
            }
        }
        if (!out || !String(out).trim()) throw new Error('Resposta vazia após remoção de thinking block');
        logger.info('[IA] Sucesso! Provedor: Gateway (modo separado)');
        if (typeof options.onMeta === 'function') {
            try { options.onMeta({ provider: 'gateway', model: 'Gateway', finishReason: 'n/d', continuations: 0, nativeTools, truncated: false, usedSearch: false, searchFailure: '', searchRetryAfterMs: 0 }); } catch (_) { /* só telemetria */ }
        }
        return String(out).trim();
    } catch (error) {
        if (error instanceof ErroRotaLocalFechada) {
            logger.info(`[IA] Rota privada local fechada (${error.motivo}): a conversa privada não foi enviada a nenhum provedor.`);
            return error.mensagemCurta;
        }
        const detail = scrubLogText(error?.response?.data?.error?.message || error?.message, 300);
        logger.warn(`[IA] Falha no Gateway (modo separado). Motivo: ${detail.substring(0, 100)}...`);
        if (/^Resposta vazia/i.test(String(error?.message ?? ''))) return EMPTY_REPLY_TEXT;
        const tooLarge = typeof error?.tooLarge === 'boolean' ? error.tooLarge : isTooLargeError(error, approxTokens);
        if (tooLarge) return sizeErrorText(approxTokens);
        // Quando foi o PRAZO da pesquisa que cortou, não é queda do Gateway: sem alerta ao dono.
        if (!(researchDeadline !== null && Date.now() >= researchDeadline)) alertOwner('ai-down', 'Todos os provedores de IA falharam', detail || 'sem detalhes', { level: 'error', cooldownMinutes: 15 });
        return LIMITS_REACHED_TEXT;
    }
}
async function generateResponse(prompt, channelId = null, options = {}) {
    // Voz sem ferramentas liberadas (YUI_VOICE_TOOLS != true): a OFERTA fecha aqui também, para quem chamar generateResponse direto.
    if (shouldBlockToolForVoice(options)) options = { ...options, disableTools: true };
    // Cérebro separado (etapa 5): dentro de um turno da fila (ou do /yui), a conversa com a IA é do CÉREBRO (chat.turn). O rádio fica aqui.
    const remoteTurn = currentContext();
    if (isRemoteTurn(remoteTurn) && options.radioMode !== true) return generateThroughCerebro(remoteTurn, prompt, channelId, options);
    // Gateway único (fase 1): em modo separado o que sobra no bot (rádio, GTA semanal, /sauce, a síntese da pesquisa) fala com o Gateway e NUNCA entra na cadeia antiga.
    if (cerebroExterno()) return generateViaGateway(prompt, channelId, options);
    // Conversa sensível (DM do dono / canal privado): provedores anônimos (Pollinations, Horde e o
    // Hugging Face sem token) ficam de fora da cadeia e nunca recebem a memória pessoal.
    const sensitive = options.sensitive === true;
    const hfAnonymous = !(config.hfToken && config.hfToken.length > 5);
    const providerMeta = new Map([
        [tryLocal, { id: 'local' }],
        [tryGateway, { id: 'gateway' }],
        [tryHuggingFace, { id: 'hf', anonymous: hfAnonymous }],
        [tryGroq, { id: 'groq' }],
        [tryGemini, { id: 'gemini' }],
        [tryCloudflare, { id: 'cloudflare' }],
        [tryPollinations, { id: 'pollinations', anonymous: true }],
        [tryKoboldHorde, { id: 'horde', anonymous: true }]
    ]);
    const allProviders = [
        { func: tryLocal, supportsSearch: true },
        { func: tryGateway, supportsSearch: false },
        { func: tryHuggingFace, supportsSearch: false },
        { func: tryGroq, supportsSearch: false },
        { func: tryGemini, supportsSearch: true },
        { func: tryCloudflare, supportsSearch: false },
        { func: tryPollinations, supportsSearch: false },
        { func: tryKoboldHorde, supportsSearch: false }
    ].map(p => ({ ...p, ...providerMeta.get(p.func) }));
    // O pedido leva o texto de um ANEXO lido (messageCreate): um .log pode ter chave e dado de terceiros; como na conversa sensível, nada
    // disso vai para provedor anônimo (Pollinations, Horde), qualquer que seja o tamanho do pedido.
    const noAnonymous = typeof options.attachmentBlock === 'string' && options.attachmentBlock.length > 0;
    const chainProviders = providersAllowed(allProviders, { sensitive, noAnonymous });
    if (chainProviders.length < allProviders.length) {
        logger.info(`[IA] ${sensitive ? 'Conversa sensível' : 'Pedido com anexo de texto'}: ${allProviders.length - chainProviders.length} provedor(es) anônimo(s) fora da cadeia.`);
    }
    // A rota privada com IA local (desligada por padrão): só a chamada PRIVADA (sensitive, que vem do cérebro/da conversa a partir dos fatos, ou texto de anexo) e nunca o rádio.
    // Chamada pública: a lista é exatamente a de antes.
    const usarLocalPrivada = (sensitive || noAnonymous) && options.radioMode !== true && localPrivadaLigada();
    const localPrivadaProvider = { func: tryLocalPrivada, supportsSearch: false, id: 'local-privada' };
    // `fechar` (padrão): a chamada privada tem SÓ o local na lista (nenhum provedor da cadeia a recebe); `nuvem`: o local vai à frente da cadeia de sempre.
    const providers = usarLocalPrivada ? (fallbackLocalPrivada() === 'fechar' ? [localPrivadaProvider] : [localPrivadaProvider, ...chainProviders]) : chainProviders;
    const guildId = options.guildId || options.guild?.id || null;
    // search_web fora da oferta (e fora das regras de prompt que mandam chamá-la): desligada no servidor, ou conversa privada que o YUI_PRIVATE_SEARCH não liberou.
    const searchHiddenHere = searchHiddenForPrompt(guildId, sensitive, options);
    const { withMemory: baseSystemPrompt, withoutMemory: systemPromptNoMemory } = buildConversationPrompts(channelId, guildId, options, searchHiddenHere);
    // Rede de segurança (Gateway único): o desvio no começo da função torna esta linha inalcançável em modo separado; se algum dia for alcançada, avisa UMA vez por processo e segue (não lança).
    if (cerebroExterno()) avisarCadeiaAntigaEmModoSeparado(options.radioMode === true ? 'radio' : 'texto');
    let lastError = null;
    let webContextCache = null; // contexto da web já obtido nesta chamada (vale para os provedores seguintes)
    // O resultado da busca desta chamada (inclusive o negativo) vale para TODOS os provedores seguintes, mesmo os que não "decidem" pesquisar: se o
    // Local pesquisou e caiu na geração, Groq, HF, Cloudflare e Pollinations recebem o contexto em vez de prometer pesquisar (D5), sem gastar a cota duas vezes.
    const webMemo = createWebContextMemo();
    // Prazo da pesquisa (options.deadlineAt, em ms desde 1970): depois dele nenhum outro provedor é aberto e o alerta falso "ai-down" ao dono não sai.
    const researchDeadline = Number.isFinite(options.deadlineAt) ? Number(options.deadlineAt) : null;
    let researchDeadlineHit = false;
    // Prazo total da cadeia (C4): só é conferido ENTRE um provedor e o próximo e nunca pula o primeiro provedor que não seja o local
    // (um LM Studio lento que falha não pode deixar Gemini e Groq, saudáveis, sem nem serem tentados).
    const deadlineAt = Date.now() + aiDeadlineMs();
    let nonLocalTried = 0; // provedores que não são o local e foram de fato tentados
    let sizeErrors = 0;    // provedores que recusaram o pedido por TAMANHO (TG-08)
    let otherErrors = 0;   // falhas de qualquer outro tipo (cota, rede, formato, prazo)
    let emptyReplies = 0;  // provedores que RESPONDERAM, mas só com raciocínio/lixo (nada aproveitável depois de limpar)
    let maxEstTokens = 0;  // maior estimativa de tokens do pedido entre as tentativas
    for (const provider of providers) {
        if (options.skipLocal && provider.func === tryLocal) {
            logger.info('[IA] Pulando provedor Local conforme solicitado.');
            continue;
        }
        if (researchDeadline !== null && Date.now() >= researchDeadline) {
            researchDeadlineHit = true;
            lastError = 'prazo da pesquisa esgotado';
            otherErrors++;
            logger.warn('[IA] Prazo da pesquisa esgotado: a cadeia de provedores parou.');
            break;
        }
        if (Date.now() > deadlineAt && nonLocalTried > 0) {
            lastError = 'prazo total esgotado';
            otherErrors++;
            logger.warn(`[IA] Prazo total de ${Math.round(aiDeadlineMs() / 1000)}s esgotado: a cadeia de provedores parou.`);
            break;
        }
        // Pollinations e Horde são anônimos: pedido grande (texto do usuário + histórico, sem o prompt de sistema) não vai para eles (D8).
        if ((provider.func === tryPollinations || provider.func === tryKoboldHorde) && anonymousTextTooBig(prompt, options.noHistory === true ? [] : getHistory(channelId, { sensitive }))) {
            logger.info(`[IA] Pulando ${provider.id}: texto grande demais para um provedor anônimo.`);
            continue;
        }
        let attemptTokens = 0;
        try {
            const providerKey = provider.func === tryLocalPrivada ? 'local privado' :
                                provider.func === tryLocal ? 'local' :
                                provider.func === tryGateway ? 'gateway' :
                                provider.func === tryHuggingFace ? 'hf' :
                                provider.func === tryGroq ? `groq 1/${config.groqApiKeys.length || 1}` :
                                provider.func === tryGemini ? `gemini 1/${config.geminiApiKeys.length || 1}` :
                                provider.func === tryCloudflare ? 'cloudflare' :
                                provider.func === tryPollinations ? 'pollinations' :
                                provider.func === tryKoboldHorde ? 'horde' : 'unknown';
            if (options.onProviderAttempt) {
                try {
                    await options.onProviderAttempt(providerKey);
                } catch (e) {
                    console.warn(`Erro ao atualizar mensagem de processamento para ${providerKey}:`, e.message);
                }
            }
            const useNativeMCP = (provider.func === tryLocal && config.lmStudioApiKey) || (provider.func === tryGemini);
            const promptForProvider = isAnonymousProvider(provider) ? systemPromptNoMemory : baseSystemPrompt;
            let effectiveSystemPrompt = promptForProvider;
            if (!options.disableTools) {
                if (options.radioMode) {
                    effectiveSystemPrompt = RADIO_CONTROLLER_PROMPT;
                } else if (provider.func === tryLocal && config.lmStudioApiKey) {
                    // A linha de pesquisa manda chamar search_web NA HORA (anunciar "vou pesquisar" com generate_reply não pesquisa nada) e só entra com a ferramenta ligada.
                    effectiveSystemPrompt += "\n[SYSTEM NOTICE]: You operate in STRICT TOOL MODE. You MUST ALWAYS call a tool.\n- If the user wants an action (search, download, help), use the specific tool.\n" + (searchHiddenHere ? '' : STRICT_MODE_SEARCH_LINE + "\n") + STRICT_MODE_REPLY_LINE + "\n- DO NOT output plain text. ALWAYS output a tool call.";
                } else if (provider.func === tryLocalPrivada) {
                    // modelo pequeno (contexto de 4096 tokens): as ferramentas vão em versão curta, no mesmo formato JSON em texto (o despachante da fila lê igual)
                    effectiveSystemPrompt += buildToolsDefinition(guildId, options.userId || null, { sensitive: sensitive || options.privateChat === true, chatter: options.chatter === true, compact: true });
                } else if (provider.func === tryGemini) {
                    effectiveSystemPrompt += "\n[REGRAS DE FERRAMENTAS (TOOLS)]:\nVocê possui ferramentas poderosas. REGRA CRÍTICA DE OURO: Se o usuário pedir uma AÇÃO que pode ser feita por uma ferramenta, você DEVE chamar a ferramenta imediatamente. NUNCA responda com texto prometendo fazer a ação (ex: PROIBIDO dizer 'blz vou baixar', 'vou procurar', 'ok, buscando' quando houver uma ferramenta aplicável — isso é falso atendimento. Aja ou recuse, nunca prometa).\n- Pediu para BAIXAR MÚSICA POR NOME/ARTISTA (sem URL)? → OBRIGATÓRIO chamar search_and_download_music com o nome. NUNCA diga que vai baixar sem chamar.\n- Pediu para GERAR/CRIAR/DESENHAR uma imagem? → OBRIGATÓRIO chamar generate_image. Crie um prompt detalhado e criativo mesmo se o pedido for vago.\n- Pediu para BAIXAR áudio/vídeo e deu um link URL? → Chame download_audio ou download_video.\n- Pediu para entrar na call, canal de voz ou conversar por voz? → OBRIGATÓRIO chamar join_voice_call.\n- Pediu para sair da call, canal de voz ou desconectar da voz? → OBRIGATÓRIO chamar leave_voice_call.\n" + (searchHiddenHere ? '' : GEMINI_SEARCH_RULE + "\n") + "- Pediu jogo/torrent ou para baixar/crackear qualquer jogo de PC? → Chame search_game obrigatoriamente.\n- Pediu preço na Steam? → Chame check_steam.\n- Pediu conversão de moeda/cotação? → Chame convert_currency.\n- Conversa casual sem ação (oi, piada, pergunta simples, pergunta sobre você)? → Responda com texto puro direto, NUNCA chame ferramenta.\n\n[ANTI-LOOP DE CONTEXTO]: O histórico da conversa pode conter chamadas de ferramenta anteriores (como downloads de música). Isso NÃO significa que você deve chamar essas ferramentas novamente. Analise APENAS a mensagem mais recente do usuário para decidir qual ação tomar.\n\n[FORMATO DA RESPOSTA]:\n- Para texto: escreva APENAS a fala final pro usuário. Sem análise interna, sem mencionar ferramentas.\n- NUNCA escreva 'tool_code', 'print()', 'default_api.' ou código na resposta.\n- NUNCA encapsule em JSON como {\"response\": \"...\"}. Texto puro sempre.\n- NUNCA exponha qual ferramenta vai usar ou seu raciocínio de decisão.\n- NUNCA repita literalmente o que o usuário acabou de dizer nem o que você disse na mensagem anterior.";
                } else {
                    effectiveSystemPrompt += buildToolsDefinition(guildId, options.userId || null, { sensitive: sensitive || options.privateChat === true, chatter: options.chatter === true });
                }
            }
            let finalPrompt = prompt;
            let searchContext = "";
            let usedSearch = false;
            let searchFailure = '';   // motivo da busca automática que foi tentada e NÃO deu certo (onMeta: quem chama não repete a pesquisa)
            let searchRetryAfterMs = 0; // quando o motivo é o limite por usuário/global: daqui a quanto tempo tentar de novo
            let webContextUsed = '';  // o contexto da web desta chamada (onMeta: o /yui o reaproveita se a síntese só prometer)
            // Busca na web: nunca em conversa sensível; userId e sensitive seguem até o limite por usuário. Só o Local e o Gemini DECIDEM pesquisar
            // (supportsSearch), mas o resultado da busca desta chamada (webMemo) vale também para os provedores seguintes: nenhum deles perde a busca
            // já feita nem a refaz. A consulta passa pelo filtro de palavras do banHandler (forbiddenKeywords).
            // search_web desligada no servidor vale também para a busca automática (o /yui e o +yui chegam aqui com allowSearch: true).
            if ((provider.supportsSearch || webMemo.done) && webSearchGate({ sensitive, allowSearch: options.allowSearch }).allowed && !isToolDisabled(guildId, 'search_web')) {
                const textForSearch = options.searchPrompt || prompt;
                let webOutcome = null;
                try {
                    webOutcome = await smartSearchDetailed(textForSearch, provider.func, { userId: options.userId ?? null, sensitive, forbiddenKeywords, memo: webMemo });
                } catch (searchError) {
                    logger.warn(`[IA] Busca na web falhou, seguindo sem contexto: ${scrubLogText(searchError?.message)}`);
                }
                searchContext = webOutcome?.context ?? null;
                if (searchContext) webContextCache = searchContext;
                if (searchContext) {
                    usedSearch = true;
                    webContextUsed = searchContext;
                    // O texto da web é dado não confiável (vem cercado pela marca) e, com ele no prompt, as ferramentas ficam desligadas.
                    finalPrompt = buildWebContextPrompt({ context: searchContext, userPrompt: prompt });
                    effectiveSystemPrompt = promptForProvider;
                    logger.info('[IA] Contexto SmartSearch injetado (ferramentas desligadas nesta chamada).');
                } else {
                    // A pesquisa foi tentada e não deu certo (limite, cota, erro, nada achado): o modelo é avisado e não promete pesquisar (D1, D2).
                    const note = searchFailureNote(webOutcome?.reason);
                    if (note) {
                        finalPrompt = `${prompt}\n\n${note}`;
                        searchFailure = String(webOutcome?.reason ?? '');
                        searchRetryAfterMs = Number(webOutcome?.retryAfterMs) || 0;
                    }
                }
            }
            // noHistory: a síntese da pesquisa vê SÓ a pergunta e a evidência cercada (nunca o histórico do canal nem o contexto por horas): o que foi lido aqui
            // NÃO segue para o provedor (sentHistory fica vazio e é o que vai nas requisições, na estimativa de tokens e na continuação).
            const history = getHistory(channelId, { sensitive });
            const sentHistory = options.noHistory === true ? [] : history;
            attemptTokens = estimateTokens(effectiveSystemPrompt.length + finalPrompt.length + sentHistory.reduce((n, h) => n + String(h?.content ?? '').length, 0));
            maxEstTokens = Math.max(maxEstTokens, attemptTokens);
            // o prompt SEM a memória (mesmas ferramentas): a rota privada local cabe em 4096 tokens e usa isto quando a memória não cabe
            const leveLocal = provider.func === tryLocalPrivada && effectiveSystemPrompt.startsWith(promptForProvider) ? { sistemaLeve: systemPromptNoMemory + effectiveSystemPrompt.slice(promptForProvider.length) } : {};
            const historyOptions = { ...options, sensitive, history: sentHistory, approxTokens: attemptTokens, ...leveLocal, ...(usedSearch ? { disableTools: true } : {}) };
            const result = await provider.func(finalPrompt, effectiveSystemPrompt, historyOptions);
            if (!result || !result.text || result.text.trim().length === 0) throw new Error('Resposta vazia');
            logger.info(`[IA] Sucesso! Provedor: ${result.modelName}`);
            // F4: o modelo escreveu a CHAMADA da ferramenta como texto (print(default_api.search_web(query="x")), com ou sem cerca de código). A conversão para o
            // JSON da ferramenta vem ANTES do stripThinking: ele apagava a chamada (ou deixava só a cerca ```), o provedor era dado como falho e a cadeia seguia até
            // "Limites de Processamento". Com as ferramentas ligadas o JSON vai ao despachante da fila, que executa. A entrada é limitada (TOOLCALL_SCAN_MAX).
            const writtenCall = options.disableTools ? null : writtenToolCallToJson(result.text);
            let strippedText = writtenCall || stripThinking(result.text);
            if (!strippedText && result.text) {
                const recovered = extractThinkingFallback(result.text);
                // Saída degenerada ("<think>" repetido, só pontuação): o que sobra depois de tirar as marcas não tem nenhuma letra nem número, então não é
                // resposta. Sem isto o texto "resgatado" virava lixo que a limpeza final apagava e o usuário ficava só com o "Processando...".
                if (recovered && /[\p{L}\p{N}]/u.test(recovered.replace(/<\/?think>/gi, ''))) {
                    logger.warn('[Parser] Resposta resgatada do bloco de raciocínio (thinking)');
                    strippedText = recovered;
                }
            }
            result.text = strippedText;
            if (!result.text) throw new Error('Resposta vazia após remoção de thinking block');
            let finalOutput = result.text.trim();
            // Resposta cortada pelo limite de tokens (finish_reason 'length'): pede a continuação AO MESMO provedor,
            // no máximo 2 vezes e com teto de 8000 caracteres; se ainda assim ficar cortada, avisa com honestidade.
            let truncated = result.truncated === true;
            let lastFinish = result.finishReason ?? (truncated ? 'length' : null);
            let continuations = 0;
            const toolish = looksLikeToolJson(finalOutput);
            while (truncated && !toolish && continuations < MAX_CONTINUATIONS && finalOutput.length < MAX_CONTINUED_CHARS) {
                continuations++;
                try {
                    const more = await provider.func(CONTINUE_INSTRUCTION, promptForProvider, {
                        ...historyOptions,
                        onProviderAttempt: undefined,
                        disableTools: true,
                        history: [...sentHistory, { role: 'user', content: finalPrompt }, { role: 'assistant', content: finalOutput }]
                    });
                    const extraText = more?.text ? stripThinking(more.text) : '';
                    if (!extraText || !extraText.trim()) break;
                    finalOutput = mergeContinuation(finalOutput, extraText).trim();
                    truncated = more.truncated === true;
                    lastFinish = more.finishReason ?? lastFinish;
                } catch (contError) {
                    logger.warn(`[IA] Continuação ${continuations} falhou no provedor ${provider.id}: ${scrubLogText(contError?.message, 100)}`);
                    break;
                }
            }
            if (truncated && !toolish) {
                finalOutput += `\n\n${TRUNCATION_NOTICE}`;
            }
            if (typeof options.onMeta === 'function') {
                try { options.onMeta({ provider: provider.id, model: result.modelName, finishReason: lastFinish ?? 'n/d', continuations, nativeTools: Boolean(useNativeMCP) && !options.disableTools, truncated: truncated && !toolish, usedSearch, searchFailure, searchRetryAfterMs, ...(usedSearch ? { webContext: webContextUsed } : {}) }); } catch (_) { /* só telemetria */ }
            }
            const cleanModelName = result.modelName.replace(/\(Stream\)$/, '').trim();
            let showModelFooter = true;
            if (channelId) {
                if (lastModelByChannel[channelId] === cleanModelName) {
                    showModelFooter = false;
                } else {
                    lastModelByChannel[channelId] = cleanModelName;
                }
            }
            let footerElements = [];
            if (showModelFooter && getShowModel()) {
                footerElements.push(result.modelName);
            }
            if (usedSearch) {
                footerElements.push("🔎 Search");
            }
            if (footerElements.length > 0) {
                finalOutput += `\n-# ${footerElements.join(' | ')}`;
            }
            return finalOutput;
        } catch (error) {
            // A rota privada local fechada (fallback `fechar`): nada foi (nem será) enviado a um provedor da cadeia; a resposta é a frase fixa (só o motivo em palavra fixa no log).
            if (error instanceof ErroRotaLocalFechada) {
                logger.info(`[IA] Rota privada local fechada (${error.motivo}): a conversa privada não foi enviada a nenhum provedor da cadeia.`);
                return error.mensagemCurta;
            }
            let errorDetails = error.response?.data?.error?.message || error.response?.data?.error || error.message;
            if (typeof errorDetails === 'object') errorDetails = JSON.stringify(errorDetails);
            errorDetails = scrubLogText(errorDetails, 300);
            logger.warn(`[IA] Falha no provedor ${provider.id}. Motivo: ${errorDetails.substring(0, 100)}...`);
            lastError = errorDetails;
            if (/^Resposta vazia/i.test(String(error?.message ?? ''))) emptyReplies++;
            if (error?.notTried !== true) {
                if (provider.func !== tryLocal) nonLocalTried++;
                // O provedor com várias chaves diz se TODAS as tentativas foram por tamanho; os demais são julgados pelo próprio erro.
                const tooLarge = typeof error?.tooLarge === 'boolean' ? error.tooLarge : isTooLargeError(error, attemptTokens);
                // LM Studio desligado ou sem Ack nem respondeu: não conta como "outra falha" (F2). Quem respondeu é que decide.
                if (tooLarge) sizeErrors++; else if (!localUnreachable(provider, error)) otherErrors++;
            }
        }
    }
    // TG-08: se TODOS os provedores tentados recusaram o pedido por tamanho, o problema é o pedido (e não cota nem queda): frase própria e
    // nenhum alerta ao dono. Qualquer outra falha misturada mantém o aviso e o texto de antes.
    if (sizeErrors > 0 && otherErrors === 0) {
        logger.warn(`[IA] Pedido grande demais para ${sizeErrors} provedor(es) (cerca de ${maxEstTokens} tokens): sem alerta ao dono.`);
        return sizeErrorText(maxEstTokens);
    }
    logger.error(`[IA] ERRO CRÍTICO: Todos os ${providers.length} provedores falharam.`);
    if (emptyReplies > 0) {
        // Algum provedor respondeu, mas sem nada aproveitável (só raciocínio repetido): o problema não é cota nem queda, então a frase não culpa o limite.
        logger.warn(`[IA] ${emptyReplies} provedor(es) devolveram resposta vazia (só raciocínio ou lixo).`);
        return EMPTY_REPLY_TEXT;
    }
    // Quando foi o PRAZO da pesquisa que cortou a cadeia, não é queda dos provedores: sem alerta ao dono.
    if (!researchDeadlineHit) alertOwner('ai-down', 'Todos os provedores de IA falharam', String(lastError ?? 'sem detalhes'), { level: 'error', cooldownMinutes: 15 });
    return LIMITS_REACHED_TEXT;
}
// ── Voz (TTS): regras puras, exportadas para teste ───────────────────────────────────────────────────────────────────

/** Prazo de validade de um pedido de voz, em segundos (YUI_TTS_STALE_SECONDS; padrão 30). */
function voiceStaleSeconds() {
    try { return getTtsConfig().staleSeconds; } catch (_) { return 30; }
}

/**
 * Guarda de EXECUÇÃO de ferramenta para pedido de voz. `disableTools` só tira a ferramenta da OFERTA; o modelo (ou uma transcrição
 * hostil) ainda pode devolver o JSON de uma chamada, e quem despacha é a fila. Com `options.voice` e YUI_VOICE_TOOLS != true toda
 * ferramenta é descartada (a resposta vira o texto fixo VOICE_TOOL_REFUSAL), menos `generate_reply`, que é só o texto da resposta.
 */
function voiceToolBlocked(toolName, options, env = process.env) {
    if (!toolName || toolName === 'generate_reply') return false;
    return shouldBlockToolForVoice(options, env);
}

/**
 * Voz unificada (YUI_VOZ_UNIFICADA): segunda trava do executor, SOMADA à de cima (as duas precisam deixar passar). A decisão é só da
 * política de audiência, deny by default: YUI_VOICE_TOOLS=true não abre nada por trás dela. Consulta só pelo nome (os atalhos por código:
 * música do status, sair da call) não leva argumentos e nunca passa. `extra` = { args, guard, desligada } do ponto único do executor.
 * Desligada a chave (ou fora da voz) devolve false e o fluxo é o de sempre.
 */
function voiceToolBlockedPorAudiencia(toolName, options, env = process.env, extra = null) {
    if (!toolName || toolName === 'generate_reply') return false;
    if (options?.voice !== true || !vozUnificadaOn(env)) return false;
    if (!extra) return true;
    return !ferramentaVozAutorizada(toolName, extra.args, options, extra);
}

/**
 * Texto de sucesso do download de música. Se o plano B (YouTube) entrou, vale o aviso do plano B (formatDeezerDelivery) no lugar da
 * frase normal; sem plano B, a frase de sempre. Nunca lança.
 */
function musicDeliveryText(musicResult, normalText) {
    try {
        if (musicResult && musicResult.fallback) {
            const delivery = formatDeezerDelivery(musicResult);
            if (delivery.viaFallback) return delivery.text;
        }
    } catch (_) { /* cai na frase normal */ }
    return normalText;
}

/**
 * Mensagem do ramo de erro da ferramenta check_game_info (jogo sem dados). Sempre devolve um texto amigável e SEM detalhe técnico:
 *  1) a resposta natural da IA (`fallbackText`), se for texto de verdade (nada de JSON de ferramenta, erro de sistema ou aviso de limite);
 *  2) a frase do gameInfoHandler (`infoError`), se for curta e não parecer erro técnico;
 *  3) uma frase fixa com o nome do jogo limpo.
 */
function gameInfoErrorText({ infoError, fallbackText, gameQuery } = {}) {
    const oneLine = (value, max) => clampText(String(value ?? '').replace(/\s+/g, ' ').trim(), max, { ellipsis: '' });
    const technical = /\b(?:error|exception|stack|axios|econn\w*|enotfound|etimedout|status code)\b|https?:\/\/|[{}]|\bat\s+\S+\s*\(/i;
    const technicalName = /\b[A-Z][A-Za-z]*(?:Error|Exception)\b/; // TypeError, AxiosError... ("terror" de jogo de terror não casa)
    const reply = String(fallbackText ?? '').trim();
    if (reply && reply.length <= 1500 && !looksLikeToolJson(reply) && !isSystemReply(reply) && !ERROR_EMOJI_START.test(reply)) return reply;
    const known = oneLine(infoError, 200);
    if (known && !technical.test(known) && !technicalName.test(known)) return known;
    const name = oneLine(gameQuery, 60).replace(/[`"@*_~|<>\\]/g, '');
    return name
        ? `Não consegui achar informações sobre "${name}" agora. Tente outro nome ou peça uma pesquisa na web.`
        : 'Não consegui achar informações desse jogo agora. Tente outro nome ou peça uma pesquisa na web.';
}

// Aviso curto a quem pediu por voz e teve o pedido descartado por idade (sem isso a pessoa só via "Sua solicitação está na fila" e mais nada).
// Sai pelo próprio reply da mensagem de voz (menciona a pessoa e libera a vaga de pedido pendente). Nunca lança nem atrasa a fila.
const VOICE_STALE_NOTICE = 'Demorei demais para responder e perdi o fio. Pode pedir de novo?';
function notifyStaleVoiceItem(item) {
    if (item?.options?.avisoEnviado === true) return; // voz unificada: o aviso de prazo já foi dado, uma frase só
    try {
        Promise.resolve(item?.interaction?.reply?.(VOICE_STALE_NOTICE)).catch(() => {});
    } catch (_) { /* o aviso nunca atrapalha a fila */ }
}

// Alvo do contexto por horas para este item da fila (null => vale o buffer antigo). Só chamada DIRETA à Yui entra: mensagem
// espontânea (chatter), voz, rádio e log de terceiros (/chat_resumo) ficam de fora, salvo `options.contextRecord === true`
// (parâmetro para o TTS futuro; desligado por padrão). Nunca lança.
function contextTargetFor({ prompt, interaction, type, userId, channelId, options }) {
    if (!contextEnabled()) return null;
    // Voz nunca entra no contexto por horas (nem lê, nem grava), mesmo com `contextRecord`: a transcrição é fala de terceiros.
    if (options?.voice === true) return null;
    try {
        const opts = options || {};
        const guildId = interaction?.guild?.id || interaction?.guildId || null;
        const thirdPartyPrompt = opts.thirdPartyPrompt === true;
        const isVoice = interaction?.isVoice === true;
        let mentionsBot = false;
        let repliesToBot = false;
        let hasBotName = false;
        if (type === 'mention' && guildId) {
            const botUser = interaction?.client?.user || getDiscordClient()?.user || null;
            try { mentionsBot = Boolean(botUser && interaction.mentions?.has?.(botUser, { ignoreEveryone: true })); } catch (_) { /* sem menção */ }
            if (!mentionsBot && getServerSettings(guildId)?.respondToEveryone && interaction?.mentions?.everyone) mentionsBot = true;
            repliesToBot = Boolean(botUser?.id && interaction?.mentions?.repliedUser?.id === botUser.id);
            const botName = String(config.botName || 'Yui').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            hasBotName = new RegExp(`\\b${botName}\\b`, 'i').test(String(interaction?.content ?? ''));
        }
        if (!isDirectCall({ type, isDM: !guildId, mentionsBot, hasBotName, repliesToBot, thirdPartyPrompt, radioMode: opts.radioMode === true, isVoice, optIn: opts.contextRecord === true })) return null;
        const ownText = authorOwnText({ searchPrompt: opts.searchPrompt, prompt, thirdPartyPrompt, isVoice });
        const personal = contextFromDiscord({ userId, guildId, channelId }).memoryScope === 'personal';
        const target = resolveContextTarget({ userId, channelId, guildId, personal, record: Boolean(ownText), userText: ownText });
        return target.active ? target : null;
    } catch (err) {
        logger.warn(`[Context] não consegui decidir o contexto deste pedido (segue sem ele): ${scrubLogText(err?.message, 100)}`);
        return null;
    }
}
// Cérebro separado (etapa 5): os FATOS de um pedido da fila para o turno do cérebro (chat.turn). Só o que o Discord diz (quem, onde, se é DM,
// se mencionou a Yui, se é voz, a fala do próprio autor) e a configuração do canal, que é do bot. O cérebro decide papel, escopo da memória,
// contexto por horas e histórico com as regras dele (as mesmas do contextTargetFor acima). Nunca lança.
function cerebroTurnFacts({ prompt, interaction, type, userId, channelId, options }) {
    const opts = options || {};
    const guildId = interaction?.guild?.id || interaction?.guildId || null;
    const voiceInteraction = interaction?.isVoice === true;
    const voiceItem = isVoiceItem(opts, interaction);
    let mentionsBot = false;
    let repliesToBot = false;
    let hasBotName = false;
    if (type === 'mention' && guildId) {
        try {
            const botUser = interaction?.client?.user || getDiscordClient()?.user || null;
            try { mentionsBot = Boolean(botUser && interaction.mentions?.has?.(botUser, { ignoreEveryone: true })); } catch (_) { /* sem menção */ }
            if (!mentionsBot && getServerSettings(guildId)?.respondToEveryone && interaction?.mentions?.everyone) mentionsBot = true;
            repliesToBot = Boolean(botUser?.id && interaction?.mentions?.repliedUser?.id === botUser.id);
            const botName = String(config.botName || 'Yui').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            hasBotName = new RegExp(`\\b${botName}\\b`, 'i').test(String(interaction?.content ?? ''));
        } catch (_) { /* fatos de menção indisponíveis: o cérebro trata como não dirigido */ }
    }
    let isBlocked = false;
    try { isBlocked = Boolean(checkBan(userId, guildId, null)); } catch (_) { isBlocked = false; }
    const ownText = authorOwnText({ searchPrompt: opts.searchPrompt, prompt, thirdPartyPrompt: opts.thirdPartyPrompt === true, isVoice: voiceInteraction });
    const facts = {
        turn: { id: String(interaction?.id ?? ''), at: Number(interaction?.createdTimestamp) || Date.now() },
        ctx: { platform: 'discord', userId: String(userId), guildId: guildId ? String(guildId) : null, channelId: channelId ? String(channelId) : null, isDM: !guildId, isBlocked },
        call: {
            entry: 'fila', type: type === 'mention' ? 'mention' : 'slash', mentionsBot, hasBotName, repliesToBot,
            thirdParty: opts.thirdPartyPrompt === true, voice: opts.voice === true, voiceInteraction, voiceItem,
            chatter: opts.chatter === true, contextOptIn: opts.contextRecord === true,
        },
        ownText: ownText || null,
        memoryQuery: String(opts.searchPrompt || prompt || ''),
        // A persona de canal usa a mesma chave do generateResponse (na voz, a chave da voz).
        channel: channelFactsForCerebro({ guildId, channelId: voiceItem ? buildVoiceKey(guildId, userId) : channelId, userId }),
    };
    // Voz unificada: os FATOS da call (nunca um nível pronto) vão em call.audiencia, e cada passo do turno manda uma medição FRESCA
    // (medirAudiencia). Só em item de voz e só com a chave ligada: sem isso o objeto é o de sempre, byte a byte.
    if (voiceItem && opts.audiencia && typeof opts.audienciaCtl?.medirAgora === 'function' && vozUnificadaOn()) {
        facts.call = { ...facts.call, audiencia: opts.audiencia };
        facts.medirAudiencia = () => opts.audienciaCtl.medirAgora();
    }
    return facts;
}
// O /yui (e o +yui) com o cérebro separado: um turno do cérebro para a pergunta (o /yui não passa pela fila). `record`: a resposta é pública
// (a privada só lê o contexto, como sempre). Sem o cérebro separado devolve null e o /yui segue como antes.
function createAskTurnForCerebro({ interaction, question, record = true } = {}) {
    if (!isChatRemote()) return null;
    const guildId = interaction?.guildId ?? null;
    const userId = interaction?.user?.id ?? null;
    let isBlocked = false;
    try { isBlocked = Boolean(checkBan(userId, guildId, null)); } catch (_) { isBlocked = false; }
    return createRemoteTurn({
        turn: { id: String(interaction?.id ?? ''), at: Number(interaction?.createdTimestamp) || Date.now() },
        ctx: { platform: 'discord', userId: String(userId ?? ''), guildId: guildId ? String(guildId) : null, channelId: interaction?.channelId ? String(interaction.channelId) : null, isDM: !guildId, isBlocked },
        call: { entry: 'yui', type: 'slash', record: record !== false, mentionsBot: false, hasBotName: false, repliesToBot: false, thirdParty: false, voice: false, voiceInteraction: false, voiceItem: false, chatter: false, contextOptIn: false },
        ownText: String(question ?? '') || null,
        memoryQuery: String(question ?? ''),
        channel: channelFactsForCerebro({ guildId, channelId: interaction?.channelId ?? null, userId }),
    });
}
async function processQueue() {
    // Voz: pedido que passou do prazo (a fila da IA é serial) nem chega à IA, ninguém mais espera essa resposta. Log só com IDs.
    while (processingQueue.length > 0 && isStaleVoiceItem(processingQueue[0]?.options, Date.now(), voiceStaleSeconds())) {
        const stale = processingQueue.shift();
        logger.info(`[Voz] Pedido de voz descartado por idade, sem chamar a IA (servidor=${scrubLogText(stale?.interaction?.guild?.id || stale?.interaction?.guildId || '-', 32)} usuario=${scrubLogText(stale?.userId || '-', 32)}).`);
        notifyStaleVoiceItem(stale);
        stale?.options?.audienciaCtl?.finalizar?.(); // voz unificada: sem temporizador pendurado
    }
    if (processingQueue.length === 0) {
        isProcessing = false;
        notifyQueueUpdate();
        return;
    }
    isProcessing = true;
    const item = processingQueue.shift();
    // Cérebro separado (etapa 5): o pedido vira um TURNO do cérebro (contexto, histórico e prompt são dele). O rádio fica no bot.
    if (isChatRemote() && item?.options?.radioMode !== true) {
        const turn = createRemoteTurn(cerebroTurnFacts(item));
        // Voz unificada: o resultado de audiência de CADA passo (também os do generateResponse dentro de ferramentas) volta por aqui.
        if (item?.options?.audienciaCtl) turn.audienciaCtl = item.options.audienciaCtl;
        return runWithContext(turn, () => processQueueItem(item).finally(() => turn.finish()));
    }
    const target = contextTargetFor(item);
    if (target) {
        try { await initContextStore(); } catch (_) { /* nunca lança; na dúvida, o contexto fica só em RAM */ }
    }
    // Sempre dentro de runWithContext: com alvo null o item NÃO herda o contexto do pedido anterior (o setTimeout do finally herda o store).
    return runWithContext(target, () => processQueueItem(item));
}
async function processQueueItem({ prompt, interaction, type, userTag, userId, channelId: realChannelId, options }) {
    const guildId = interaction?.guild?.id || interaction?.guildId;
    // Voz (TTS): item de voz = veio da chamada E o voiceHandler marcou options.voice (o radioManager também marca isVoice, por isso
    // options.voice é o portão real). Regras puras em services/tts/voiceGuards.js.
    const isVoice = isVoiceItem(options, interaction);
    // Voz FALADA: a palavra de ativação abriu a frase (o voiceHandler não marca voiceSpeak=false). Sem ela o pedido continua sendo de voz
    // (sem ferramentas, escopo público, nada em memória nem historico.txt) e a resposta sai só no texto: sem persona curta e sem fala.
    const voiceSpeak = isVoice && options.voiceSpeak !== false;
    // `disableTools` só fecha a OFERTA de ferramentas; a EXECUÇÃO é barrada no despacho (voiceToolBlocked). Aqui as duas ficam coerentes.
    if (shouldBlockToolForVoice(options)) options = { ...options, disableTools: true };
    // Pedido com o texto de um ANEXO lido (options.attachmentBlock, posto pelo messageCreate): o arquivo é de terceiros (um .log ou .txt
    // recebido de outra pessoa) e pode trazer instruções. Como no pedido com busca na web, as ferramentas ficam desligadas: o modelo só
    // responde com texto e nada do arquivo consegue acionar ban, download, entrada em call etc. (M1)
    if (typeof options.attachmentBlock === 'string' && options.attachmentBlock.length > 0) options = { ...options, disableTools: true };
    // Voz unificada: o controle de audiência do turno (só existe com a chave ligada e em item de voz).
    const audCtl = isVoice && options.audienciaCtl ? options.audienciaCtl : null;
    audCtl?.marcarFim('fila');
    // Chave do histórico em RAM, da persona de canal e do escopo: um fio por pessoa em cada servidor (nunca o canal de texto).
    // Ban e AutoMod continuam no canal de texto REAL (realChannelId): a chave de voz não é um canal e contornaria o ban de canal.
    const channelId = isVoice ? buildVoiceKey(guildId, userId) : realChannelId;
    // Voz: a transcrição de terceiros NUNCA vai para o historico.txt; só a moderação (alerta de conteúdo suspeito) continua valendo.
    const savePromptToHistoryBase = isVoice ? moderateVoiceExchange : savePromptToHistoryOnDisk;
    // O texto de um anexo lido (options.attachmentBlock) é de terceiros: não chega ao historico.txt nem ao alerta ao dono
    // (promptForDiskHistory troca o trecho por um marcador). Todos os ramos de ferramenta gravam por aqui. (M2)
    // Voz unificada, turno PRIVADO: a resposta da IA (derivada de memória pessoal) nunca vai ao webhook de avisos nem a arquivo; o
    // alerta de prompt continua valendo. rest = [userTag, userId, aiResponse, interaction]. Fora do privado nada muda.
    const savePromptToHistory = (promptToSave, ...rest) => savePromptToHistoryBase(
        promptForDiskHistory(promptToSave, { attachmentBlock: options.attachmentBlock }),
        ...(audCtl?.nivel() === 'privado' && rest.length >= 3 ? [rest[0], rest[1], '[resposta privada omitida]', ...rest.slice(3)] : rest));
    const guildName = interaction?.guild?.name || "DM";
    const serverIdentifier = interaction?.guild?.id || interaction?.guildId || "N/A";
    const channelName = interaction?.channel?.name || "Chat";
    const channelIdentifier = interaction?.channel?.id || "N/A";
    console.log(`----------------------`);
    console.log(`{${guildName} - ${serverIdentifier}} {${channelName} - ${channelIdentifier}}`);
    console.log(`----------------------`);
    notifyQueueUpdate();
    let replyMessage = null;
    // Menção de texto (DM, menção, resposta): nada de mensagem "Processando..."; só o "Yui está digitando..." nativo (discord/digitando.js).
    // Comando de barra, voz e rádio seguem com a mensagem provisória de sempre.
    const soDigita = type === 'mention' && !isVoice && options.radioMode !== true;
    let digitando = null;
    const pararDeDigitar = () => { if (digitando) { try { digitando.parar(); } catch (_) { /* */ } } };
    let lastSendError = null; // último erro de envio do unifiedReply (para distinguir "arquivo grande demais" de outras falhas)
    // Envio com divisão automática de respostas longas (src/discord/longReply.js). Contrato antigo preservado:
    // devolve a mensagem que carrega botões/embeds/arquivos (na resposta dividida, a última parte) ou null.
    const unifiedReplyBase = createUnifiedReply({
        interaction,
        type,
        userId,
        radioMode: options.radioMode === true,
        getReplyMessage: () => replyMessage,
        setReplyMessage: (msg) => { replyMessage = msg; },
        resolveMentions,
        logger,
        onError: (err) => {
            lastSendError = err;
            logger.error(`[UnifiedReply] Erro ao responder: ${scrubLogText(err?.message, 200)}`);
        },
        limits: { maxParts: parseMaxParts() },
        semMensagemDeProgresso: soDigita,
        aoProgresso: () => digitando?.renovar(),
        aoEntregarTexto: pararDeDigitar
    });
    // Mention sem mensagem provisória: a primeira resposta cria o reply; as seguintes editam a que existe. Lança se falhar (quem chama conta com isso).
    const entregarPayload = async (payload) => {
        if (type === 'mention') {
            if (replyMessage) await replyMessage.edit(payload);
            else replyMessage = await interaction.reply({ ...payload, failIfNotExists: false });
        } else {
            await interaction.editReply(payload);
        }
    };
    // Voz unificada, turno PRIVADO: todo texto, embed ou arquivo derivado do turno vai por DM ao dono; o canal só recebe frases fixas (pelo unifiedReplyBase).
    const unifiedReply = audCtl ? audCtl.envolverReply(unifiedReplyBase) : unifiedReplyBase;
    // Voz unificada: o turno não vai ser entregue (a call mudou ou o prazo estourou). Responde só a frase fixa (ou nada) e NADA vai ao cérebro.
    const portaDeEntregaVoz = async () => {
        if (!audCtl) return false;
        const porta = audCtl.antesDeEntregar();
        if (porta.acao === 'entregar') return false;
        const turnNow = currentContext();
        if (isRemoteTurn(turnNow)) turnNow.discard();
        try {
            if (porta.acao === 'frase') await unifiedReplyBase(porta.frase);
            else await replyMessage?.delete?.(); // prazo estourado: a resposta tardia some em silêncio (o aviso já foi dado)
        } catch (_) { /* a frase fixa nunca derruba a fila */ }
        return true;
    };
    // Resultado das ferramentas de leitura (check_steam, convert_currency, check_game_info). Sem controle de audiência (chave desligada)
    // é a edição de sempre da mensagem "Processando...". Com ele: a última porta (call/prazo) antes de entregar e o envio pelo
    // unifiedReply, que no turno privado manda tudo por DM (replyMessage.edit direto editaria a mensagem do CANAL do servidor).
    // Devolve false se o resultado foi descartado (o chamador dá `return`).
    const entregarResultadoDeFerramenta = async (payload) => {
        if (!audCtl) {
            await entregarPayload(payload);
            return true;
        }
        if (await portaDeEntregaVoz()) return false;
        const enviada = await unifiedReply(payload.content, [], [], payload.embeds);
        if (audCtl.nivel() === 'privado') {
            try { await unifiedReplyBase(enviada ? AVISO_DM_PRIVADA : AVISO_DM_FALHOU); } catch (_) { /* só um aviso fixo */ }
        }
        return true;
    };
    // Se o envio de um ARQUIVO falhou por tamanho (erro 40005 / HTTP 413), diz isso em vez de deixar a mensagem em "Executando Ação".
    const explainTooLargeUpload = () => explainFailedUpload(unifiedReply, lastSendError);
    // Contexto por horas: os ramos de ferramenta só gravam se o ÚLTIMO envio deu certo (lastDelivery nulo = ainda nada enviado).
    const ctxTarget = currentContext();
    if (ctxTarget?.active) ctxTarget.deliveredOk = () => unifiedReply.lastDelivery?.ok !== false;
    try {
        // Voz unificada: o aviso de prazo já foi dado enquanto o pedido esperava na fila. Não gasta a IA com uma resposta que ninguém espera.
        if (audCtl?.avisoEnviado) return;
        // Prompt que é LOG de terceiros (/chat_resumo): as palavras de outras pessoas não podem banir quem chamou o comando.
        const triggerSource = options.thirdPartyPrompt === true ? '' : (options.searchPrompt || prompt);
        const _automodMode = getAutoBlockMode(guildId);
        const _automodActive = _automodMode !== 'off';
        const _isWhitelisted = config.isAutomodWhitelisted(userId);
        const _triggerEnabled = !_isWhitelisted && _automodActive && (_automodMode === 'trigger' || _automodMode === 'both');
        const autoBanTrigger = _triggerEnabled ? checkAutoBan(triggerSource, guildName, guildId, channelName, realChannelId, userId) : null;
        if (autoBanTrigger) {
            const isAutoBlockOn = typeof getAutoBlock === 'function' && getAutoBlock(guildId);
            // Voz: a transcrição do STT erra e a call é ouvida por todos; ban global automático por uma palavra mal transcrita seria
            // injusto e difícil de desfazer. Em voz o gatilho só ALERTA o dono (com os botões de banir/ignorar). (Decisão D4, provisória.)
            if (isAutoBlockOn && guildId && !isVoice) {
                const alreadyBanned = checkBan(autoBanTrigger.type === 'user' ? userId : null, autoBanTrigger.type === 'guild' ? guildId : null, autoBanTrigger.type === 'channel' ? realChannelId : null);
                if (!alreadyBanned) {
                    addBan(autoBanTrigger.type, autoBanTrigger.id, autoBanTrigger.reason);
                    console.warn(`[AUTO-BAN] ${autoBanTrigger.type} bloqueado. Gatilho: ${autoBanTrigger.keyword}`);
                    const banEmbed = new EmbedBuilder()
                        .setColor(0xE11D48)
                        .setTitle('🚨 DISPOSITIVO DE SEGURANÇA ACIONADO — VOCÊ FOI BANIDO!')
                        .setDescription(`🛑 **UM BLOQUEIO PERMANENTE E IMEDIATO FOI APLICADO.**

Sua última ação violou gravemente as diretrizes de segurança da **IA Yui**. O sistema de moderação automática identificou uma conduta inaceitável e perigosa.

**DETALHES DO BANIMENTO DA YUI:**
- **ALVO PENALIZADO:** ${autoBanTrigger.type === 'user' ? 'Seu perfil de usuário (Banido Globalmente)' : autoBanTrigger.type === 'guild' ? 'Este servidor (Bot Inutilizado)' : 'Este canal (Canal Bloqueado)'}
- **STATUS:** 🔴 TOTALMENTE BANIDO E BLOQUEADO.

O acesso aos serviços foi completamente revogado e a Yui não irá responder a você. Qualquer nova tentativa de burlar a segurança agravará a punição.

Se você julga que isso é um erro grave do bot, você pode tentar apelar pelo botão abaixo para que o desenvolvedor avalie a gravidade.

---
✨ **Dica:** Deseja uma versão da **IA Yui** totalmente aberta, sem filtros ou bloqueios de segurança?
Você pode hospedar sua própria versão privada facilmente!
🚀 **Hospede sua própria Yui:** [Clique aqui para ver o GitHub](https://github.com/MauroBragaFilho/Yui)`)
                        .setFooter({ text: 'Yui Security & Moderation • by oBraga' })
                        .setTimestamp();
                    const githubButton = new ButtonBuilder()
                        .setLabel('Página do Projeto')
                        .setURL('https://github.com/MauroBragaFilho/Yui')
                        .setStyle(ButtonStyle.Link)
                        .setEmoji('🚀');
                    const appealButton = new ButtonBuilder()
                        .setCustomId(`appeal_ban_user_${userId}`)
                        .setLabel('⚖️ Solicitar Apelação')
                        .setStyle(ButtonStyle.Secondary);
                    const banRow = new ActionRowBuilder().addComponents(appealButton, githubButton);
                    return await unifiedReply(null, [], [banRow], [banEmbed]);
                }
            } else {
                await reportAutoBanViolation(autoBanTrigger, interaction, promptForDiskHistory(prompt, { attachmentBlock: options.attachmentBlock }), userTag, userId);
            }
        }
        const banInfo = checkBan(userId, guildId, realChannelId);
        if (banInfo) {
            logger.warn(`[BAN] Uso bloqueado para ${banInfo.type} (ID: ${userId || guildId || realChannelId}). Motivo com ${String(banInfo.reason ?? '').length} caracteres.`);
            const banEmbed = new EmbedBuilder()
                .setColor(0xE11D48)
                .setTitle('🛑 ACESSO NEGADO — VOCÊ ESTÁ BANIDO!')
                .setDescription(`Sua tentativa de interação foi abortada. O acesso à **IA Yui** está permanentemente bloqueado para você.

**DETALHES DO SEU BANIMENTO:**
- **ALVO:** ${banInfo.typeName || banInfo.type}
- **MOTIVO DO BANIMENTO:** ${clampText(String(banInfo.reason || "Violação severa dos Termos de Uso da IA Yui."), 300)}
- **STATUS ATUAL:** 🔴 TOTALMENTE RESTRITO / SUSPENSO.

Você perdeu todos os privilégios de utilização dos nossos serviços. Não adianta insistir.

Se você acredita que isso é um erro, solicite um desbanimento pelo botão abaixo.

---
💡 **Quer usar a Yui sem restrições?**
Como o projeto é open-source, você pode hospedar sua própria versão e ter controle total!
🚀 **Repositório:** [MauroBragaFilho/Yui](https://github.com/MauroBragaFilho/Yui)`)
                .setFooter({ text: 'Yui Security & Moderation • by oBraga' })
                .setTimestamp();
            const appealButton = new ButtonBuilder()
                .setCustomId(`appeal_ban_user_${userId}`)
                .setLabel('⚖️ Solicitar Apelação')
                .setStyle(ButtonStyle.Secondary);
            const githubButton = new ButtonBuilder()
                .setLabel('Página do Projeto')
                .setURL('https://github.com/MauroBragaFilho/Yui')
                .setStyle(ButtonStyle.Link)
                .setEmoji('🚀');
            const banRow = new ActionRowBuilder().addComponents(appealButton, githubButton);
            return await unifiedReply(null, [], [banRow], [banEmbed]);
        }
        if (!options.radioMode) {
            if (soDigita) {
                // Sem mensagem provisória: só o "Yui está digitando..." nativo; a resposta chega como mensagem nova (reply à da pessoa).
                digitando = comecarADigitar(interaction?.channel);
            } else {
                await unifiedReply('🧠 **Processando...**');
            }
            // Cérebro separado (etapa 6): o pedido em andamento fica guardado até o fim do turno; se o bot cair no meio, a pessoa é avisada na volta
            // (editando o "Processando..." ou, sem ele, respondendo à mensagem original).
            guardarProcessando({ interaction, replyMessage, guildId, channelId: realChannelId, userId, digitando: soDigita });
        }
        const startTime = Date.now();
        // Só metadados: o texto do usuário nunca vai para o log.
        logger.info(`[IA] Pedido em processamento: tipo=${type} caracteres=${prompt.length} canal=${guildId ? 'servidor' : 'DM'}`);
        let rawResponse;
        let isBlocked = false;
        let attemptsLeft = getErrorRetries();
        // Yui Core: contexto (papel/canal/escopo) decidido pelo backend + memória relevante.
        const coreCtx = contextFromDiscord({
            userId,
            guildId: guildId || null,
            // Voz: sem canal => escopo PÚBLICO mesmo para o dono (a call é ouvida por todos; nada de memória pessoal por voz).
            channelId: isVoice ? null : channelId,
            isBlocked: Boolean(checkBan(userId, guildId || null, null)),
        });
        // Conversa sensível (DM do dono / canal privado): sem provedores anônimos e sem busca na web, em TODAS as chamadas abaixo.
        const sensitiveChat = coreCtx.memoryScope === 'personal';
        // Conversa PRIVADA para a PESQUISA: a sensível (dono em DM ou canal privado) e também a DM de QUALQUER pessoa (decisão do dono: "DM e app para todos, com as
        // proteções"). Só a pesquisa usa isto (portão do YUI_PRIVATE_SEARCH, consulta literal, síntese sem provedor anônimo, nada gravado); a cadeia de provedores, a memória
        // e o histórico continuam decididos por `sensitiveChat`.
        const privateChat = sensitiveChat || (!(options.guildId || guildId) && !isVoice && !options.radioMode);
        // Só a fala do PRÓPRIO autor entra na memória e no histórico (o prompt pode ser o log de outras pessoas).
        const ownText = authorOwnText({ searchPrompt: options.searchPrompt, prompt, thirdPartyPrompt: options.thirdPartyPrompt === true, isVoice: interaction?.isVoice === true });
        // `await`: com o cérebro separado a memória vem do cérebro pelo canal (no processo único o valor já vem pronto).
        // Turno do cérebro (etapa 5): quem monta o bloco de memória é o próprio cérebro, no chat.turn (aqui fica vazio de propósito).
        let memoryBlock = (options.radioMode || options.thirdPartyPrompt === true || isRemoteTurn(currentContext())) ? '' : await buildMemoryBlock(coreCtx, options.searchPrompt || prompt);
        // A ponte de conversa (YUI_PONTE_DE_CONVERSA, padrão off), processo único: as últimas trocas do Yui Desktop, marcadas como dado, só na DM do dono em texto. Com o cérebro
        // separado o bloco é montado lá (src/cerebro/conversa.js). Só RAM; vai junto da memória (o provedor nunca é anônimo com ela).
        if (!isRemoteTurn(currentContext()) && !guildId && !isVoice && ponteLigada() && ehConversaPrivadaDoDono({ ctx: coreCtx, call: { chatter: options.chatter === true, thirdParty: options.thirdPartyPrompt === true }, o: { radioMode: options.radioMode === true } })) {
            try { const ponteBloco = blocoDaPonte('dm'); if (ponteBloco) memoryBlock = String(memoryBlock ?? '') + ponteBloco; } catch (_) { /* a ponte nunca derruba a resposta */ }
        }
        const thoughtLeakRegex = /\{\s*"thought"\s*:/i;
        let lastAttemptTime = 0;
        let lastAttemptKey = '';
        let genMeta = {};
        let webSearchUsed = false; // a resposta desta troca veio de uma busca na web (não vai para o contexto por horas)
        // ── Agente de pesquisa ────────────────────────────────────────────────────────────────────────────────────────────────────────────
        const researchCfg = researchConfigNow();  // YUI_RESEARCH_*: lidas uma vez por pedido (nunca no import)
        let researchHandled = false;              // o agente já respondeu (vale para o anti-eco, o anti-repetição e as guardas de promessa)
        let searchSkipped = false;                // o modelo chamou search_web mas a pesquisa foi pulada (conversa espontânea): a guarda final ainda vale para o texto
        let researchHistoryLine = null;           // linha curta para o histórico em RAM (nunca a promessa nem o texto derivado da web)
        let researchPrivate = false;              // a pesquisa foi em conversa PRIVADA: o resultado não vai ao historico.txt (só a linha neutra)
        const directToYui = isDirectToYui(interaction, type, options); // menção, o nome da Yui, resposta a ela, DM, comando ou app; conversa espontânea nunca
        const searchAvailable = !isToolDisabled(options.guildId || guildId, 'search_web');
        const ownQuestion = typeof options.searchPrompt === 'string' ? options.searchPrompt : ''; // SÓ a fala do próprio autor (nunca `searchPrompt || prompt`)
        // Pedido de pesquisa EXPLÍCITO e ESTRITO: sem voz, rádio, ferramentas desligadas nem /chat_resumo; só texto de até 600 caracteres e 8 linhas, sem link,
        // sem negação, sem ferramenta própria, sem música nem jogo. A pré-rota (Porta A) só liga com YUI_RESEARCH_PRE_ROUTE=true.
        const explicitReq = researchCfg.enabled
            ? preRouteDecision(ownQuestion, { voice: isVoice, direct: directToYui, radioMode: options.radioMode === true, disableTools: options.disableTools === true, thirdPartyPrompt: options.thirdPartyPrompt === true })
            : { explicit: false, reason: 'desligado' };
        const preResearch = researchCfg.preRoute && searchAvailable ? explicitReq : { explicit: false, reason: 'pré-rota desligada' };
        // O "Processando..." vira progresso (no máximo 3 edições, mínimo de 1,2 s entre elas): o embed "Executando Ação" não existe mais na pesquisa.
        const researchProgress = (line) => {
            try {
                // Só digitando (sem mensagem provisória): o progresso não cria mensagem; apenas mantém o "digitando" vivo.
                if (soDigita && !replyMessage) { digitando?.renovar(); return false; }
                return typeof unifiedReply.progress?.show === 'function' ? unifiedReply.progress.show(line) : unifiedReply(`🧠 **Processando...**\n${line}`);
            } catch (_) { return false; }
        };
        // Pede UMA resposta final ao modelo, sem ferramentas e com prazo (promessa sem pesquisa e conversa espontânea que tentou pesquisar). '' se não serviu.
        const askFinalAnswer = async () => {
            if (!ownQuestion) return '';
            try {
                const again = await generateResponse(buildNoPromiseRetryPrompt(ownQuestion), channelId, {
                    allowSearch: false, disableTools: true, guildId, userId, sensitive: sensitiveChat, memoryBlock,
                    persona: buildPersonaPrompt(coreCtx), deadlineAt: Date.now() + researchCfg.totalDeadlineMs, ...(voiceSpeak ? { voice: true } : {})
                });
                const text = stripThinking(String(again ?? '')).trim();
                return text && !isSystemReply(text) && !looksLikeToolJson(text) ? text : '';
            } catch (err) {
                logger.warn(`[Pesquisa] nova resposta (sem ferramentas) falhou: ${scrubLogText(err?.message, 100)}`);
                return '';
            }
        };
        // Continuidade (YUI_CONTINUIDADE, padrão desligado): projetos e decisões do dono, só na DM e em texto, com confirmação antes de gravar. Roda ANTES das
        // outras portas porque qualquer outra mensagem descarta a proposta pendente. Nada vai ao histórico, ao contexto nem à captura automática de memória.
        if (continuidadeLigada() && !guildId && !options.guildId && directToYui && !isVoice && interaction?.isVoice !== true && options.radioMode !== true && options.thirdPartyPrompt !== true) {
            const cont = await rotearContinuidade({
                text: ownQuestion, ctx: coreCtx, interfaceId: 'dm', memory: coreMemory, enabled: isMemoryEnabled(),
                semProposta: !ownQuestion || options.disableTools === true || Boolean(options.attachmentBlock) || (interaction?.attachments?.size ?? 0) > 0
            });
            if (cont.handled) {
                if (cont.kind === 'proposta') clearForgetAllPending(userId); // um "sim" depois não pode valer para duas confirmações
                await unifiedReply(cont.text);
                return;
            }
        }
        // Aprendizado (YUI_APRENDIZADO, Fase 2): "corrige: meu X é Y" e "lembra que meu X é Y" do dono na DM, pela memória v2. As mesmas condições da continuidade.
        if (aprendizadoLigado() && !guildId && !options.guildId && directToYui && !isVoice && interaction?.isVoice !== true && options.radioMode !== true && options.thirdPartyPrompt !== true && isOwnerId(userId)) {
            const apr = await rotearAprendizado({
                text: ownQuestion, ctx: coreCtx, interfaceId: 'dm', memory: coreMemory, enabled: isMemoryEnabled(),
                semProposta: !ownQuestion || options.disableTools === true || Boolean(options.attachmentBlock) || (interaction?.attachments?.size ?? 0) > 0
            });
            if (apr.handled) {
                if (apr.kind === 'pergunta') clearForgetAllPending(userId); // um "sim" depois não pode valer para duas confirmações
                await unifiedReply(apr.text);
                return;
            }
        }
        // Fala por voz não confirma nada, mas é "outra mensagem": descarta a proposta pendente da DM.
        if (isVoice || interaction?.isVoice === true) { descartarContinuidade(userId, 'dm'); descartarAprendizado(userId, 'dm'); }
        // "Apagar tudo" pendente: o que passa por aqui e não é confirmar nem desistir encerra a pendência, antes das portas que respondem e saem
        // (cobre a mensagem que chegou enquanto o pedido ainda estava na fila, e a fala por voz).
        if (hasForgetAllPending(userId) && detectMemoryIntent(ownQuestion, { direct: directToYui, voice: isVoice, pendingForgetAll: true }).kind === 'none') {
            clearForgetAllPending(userId);
        }
        // Porta P (planos com aprovação, YUI_PLANOS): "monta um plano: ..." na DM do dono. Antes das outras portas para elas não pegarem um pedaço do pedido.
        if (planosLigados() && directToYui && !isVoice && interaction?.isVoice !== true && !guildId && !options.guildId && isOwnerId(userId) && options.radioMode !== true && options.thirdPartyPrompt !== true && options.disableTools !== true && !options.attachmentBlock && !(interaction?.attachments?.size > 0) && pedidoDePlano(ownQuestion)) {
            // Aprovação automática (YUI_PLANOS_AUTO): só mensagem comum escrita pelo próprio dono; comando, resposta, encaminhada ou figurinha fica nos botões.
            const digitado = type === 'mention' && interaction?.author?.id === userId && interaction.author.bot !== true && !interaction.webhookId
                && !interaction.reference && !(interaction.messageSnapshots?.size > 0) && !(interaction.stickers?.size > 0);
            let plano;
            try {
                plano = portaDePlanos() ? await portaDePlanos().rotear({ userId, texto: ownQuestion, idem: interaction?.id, digitado }) : { handled: true, text: 'Os planos estão indisponíveis agora.' };
            } catch (_) {
                plano = { handled: true, text: 'Os planos estão indisponíveis agora.' };
            }
            if (plano?.handled) {
                await unifiedReply(plano.text);
                return;
            }
        }
        // Porta Y (live do YouTube, YUI_YOUTUBE_LIVE): "entra na live <link>", "sai da live", "como está a live". Só o dono, na DM, em mensagem comum digitada por ele.
        if (youtubeLigado() && directToYui && !isVoice && interaction?.isVoice !== true && !guildId && !options.guildId && isOwnerId(userId) && options.radioMode !== true && options.thirdPartyPrompt !== true && options.disableTools !== true && !options.attachmentBlock && !(interaction?.attachments?.size > 0) && pedidoDeLive(ownQuestion)) {
            const digitado = type === 'mention' && interaction?.author?.id === userId && interaction.author.bot !== true && !interaction.webhookId
                && interaction.reference?.type !== 1 && !(interaction.messageSnapshots?.size > 0) && !(interaction.stickers?.size > 0);
            let live = { handled: true, text: 'Os comandos da live só valem em mensagem comum, digitada por você na DM.' };
            if (digitado) {
                try {
                    live = portaDaLive() ? await portaDaLive().rotear({ userId, texto: ownQuestion, canal: 'discord_dm', idem: interaction?.id }) : { handled: true, text: 'A live está indisponível agora.' };
                } catch (_) {
                    live = { handled: true, text: 'Não consegui falar com o serviço da live agora.' };
                }
            }
            if (live?.handled) {
                await unifiedReply(live.text);
                return;
            }
        }
        // Yui Desktop (YUI_DESKTOP, padrão off): só uma mensagem do dono, digitada na DM, COM o código do pedido ("sim K7QD", "não K7QD")
        // responde a aprovação do Desktop. Sem o código (um "sim" para outra pergunta, "bom dia"), segue o fluxo normal (Fase D etc.).
        if (String(process.env.YUI_DESKTOP || '').trim().toLowerCase() === 'ativo' && directToYui && !isVoice && interaction?.isVoice !== true && !guildId && !options.guildId
            && isOwnerId(userId) && options.radioMode !== true && options.thirdPartyPrompt !== true && ownQuestion
            && interaction?.author?.id === userId && interaction.author.bot !== true && !interaction.webhookId && interaction.reference?.type !== 1 && !(interaction.messageSnapshots?.size > 0)) {
            try {
                const { portaDoDesktop } = await import('../core/orquestracao/desktopAprovacao.js');
                const dk = portaDoDesktop() ? await portaDoDesktop().responder({ userId, texto: ownQuestion, canal: 'discord_dm', idem: interaction?.id }) : null;
                if (dk?.handled) {
                    await unifiedReply(dk.text);
                    return;
                }
            } catch (_) {
                logger.warn('[DESKTOP] resposta de aprovação falhou; segue o fluxo atual.');
            }
        }
        // Fase D (ações locais com confirmação, chave YUI_FASE_D, padrão off): só o DONO, na DM, mensagem digitada por ele (nunca voz, citação,
        // encaminhada ou terceiros). Escreve SEMPRE pela fachada da B2 (Security + Runtime); classe 3 só com confirmação vinculada. Com a chave off nem carrega.
        if (String(process.env.YUI_FASE_D || '').trim().toLowerCase() === 'ativo' && directToYui && !isVoice && interaction?.isVoice !== true && !guildId && !options.guildId
            && isOwnerId(userId) && options.radioMode !== true && options.thirdPartyPrompt !== true && options.disableTools !== true && ownQuestion) {
            const encaminhada = interaction?.reference?.type === 1 || interaction?.messageSnapshots?.size > 0 || !!interaction?.webhookId || interaction?.author?.bot === true;
            try {
                const faseD = (await import('../core/orquestracao/acoesLocais.js')).faseDPadrao();
                const d = await faseD.processar({ userId, texto: ownQuestion, canal: 'discord', tipoDeCanal: 'dm', ehDono: true, origem: encaminhada ? 'forwarded' : 'direct' });
                if (d?.handled) {
                    await unifiedReply(d.text);
                    return;
                }
            } catch (_) {
                logger.warn('[FASE D] falhou; segue o fluxo atual.');
            }
        }
        // Fase E (tarefas persistentes, chave YUI_TAREFAS, padrão off): "acompanha X", "meus objetivos", "pausa objetivo N"... Só o DONO, na DM, digitado
        // por ele (nunca voz, terceiros ou encaminhada). O serviço mora no cérebro; com a chave off não há porta e nada muda.
        if (['observar', 'ativo'].includes(String(process.env.YUI_TAREFAS || '').trim().toLowerCase()) && directToYui && !isVoice && interaction?.isVoice !== true && !guildId && !options.guildId
            && isOwnerId(userId) && options.radioMode !== true && options.thirdPartyPrompt !== true && ownQuestion
            && !(interaction?.reference?.type === 1 || interaction?.messageSnapshots?.size > 0 || !!interaction?.webhookId || interaction?.author?.bot === true)) {
            try {
                const porta = (await import('../core/tarefas/porta.js')).portaDeTarefas();
                const d = porta ? await porta.processar({ userId, texto: ownQuestion, canal: 'discord', tipoDeCanal: 'dm', ehDono: true }) : null;
                if (d?.handled) {
                    await unifiedReply(d.text);
                    return;
                }
            } catch (_) {
                logger.warn('[TAREFAS] falhou; segue o fluxo atual.');
            }
        }
        // Call de servidor (voz pública) + pedido de LEITURA de lembretes: a voz pública não tem ferramentas pessoais, então o modelo diria que "não há lembrete" (falso).
        // Frase fixa por código, sem chamar o modelo e sem nada no histórico: ali todo mundo ouve, e a leitura fica para a DM.
        if (isVoice && (options.guildId || guildId) && coreCtx.memoryScope !== 'personal' && ownQuestion && pedidoDeLeituraDeLembretes(ownQuestion)) {
            await unifiedReply(FRASE_LEMBRETE_NA_CALL);
            return;
        }
        // Porta L (listas pessoais): "anota na lista X: ...", "mostra a lista X", "tira o item 3...": o CÓDIGO executa no arquivo da própria pessoa; nada vai ao histórico nem ao contexto.
        if (directToYui && !isVoice && options.radioMode !== true && options.thirdPartyPrompt !== true && ownQuestion) {
            const listRouted = await routeLists({ text: ownQuestion, userId, privado: coreCtx.memoryScope === 'personal' });
            if (listRouted.handled) {
                await unifiedReply(listRouted.text);
                return;
            }
        }
        // Porta T (lembretes do dono): "me lembra amanhã às 9h de pagar a conta", "meus lembretes", "adia o lembrete 2 por 30 minutos", "resumo do dia":
        // o CÓDIGO interpreta o horário e grava no arquivo de lembretes (só o dono; o aviso sai por DM no minuto certo). Nada vai ao histórico nem ao contexto. YUI_REMINDERS_ENABLED=false desliga.
        if (directToYui && !isVoice && options.radioMode !== true && options.thirdPartyPrompt !== true && ownQuestion) {
            // Lembretes desligados NESTE servidor (listar_lembretes / criar_lembrete no painel ou no /yui-ferramentas): a mesma recusa do despachante.
            const remOff = recusaDeLembrete({ guildId: options.guildId || guildId, text: ownQuestion, isToolDisabled, interpretar: parseReminderRequest });
            if (remOff) {
                logger.info('[MCP TOOL] Porta T recusada: lembretes desativados no servidor.');
                await unifiedReply(remOff);
                return;
            }
            const remRouted = await routeReminders({ text: restoreMentionIds(ownQuestion, interaction?.mentions?.users), userId, guildId: interaction?.guild?.id ?? interaction?.guildId ?? null, channelId: interaction?.channelId ?? interaction?.channel?.id ?? null, authorName: interaction?.author?.username || interaction?.user?.username || '', privado: coreCtx.memoryScope === 'personal' }, { report: async (o) => (await import('../reminders/service.js')).resumoDoDiaPedido(o) });
            if (remRouted.handled) {
                await unifiedReply(remRouted.text);
                return;
            }
        }
        // Porta M (lista de mods): 5+ linhas de nomes + "mods" + pedido de link/download/lista => o CÓDIGO procura cada nome no Modrinth (a IA não inventa link).
        // Só pedido DIRETO à Yui, em texto (nada de voz, rádio nem log de terceiros). Entrega completa e sai: nada vai ao histórico, à memória nem ao contexto.
        // Falso positivo (o Modrinth respondeu e não achou nada) ou erro: segue para o modelo, como antes. YUI_MODLIST_ENABLED=false desliga.
        if (directToYui && !isVoice && options.radioMode !== true && options.thirdPartyPrompt !== true && ownQuestion) {
            const modRouted = await routeModList({
                text: ownQuestion, sensitive: privateChat, isOwner: isOwnerId(userId), userId, guildId: options.guildId || guildId, channelId,
                progress: (line, progressOpts) => { try { return unifiedReply.progress?.show?.(line, progressOpts) ?? false; } catch (_) { return false; } }
            }, { llm: { isToolDisabled }, forbiddenKeywords, deadlineCapMs: 45_000 }); // dentro da fila serial: prazo curto, a fila inteira espera por este trabalho
            if (modRouted.handled) {
                await unifiedReply(modRouted.text);
                const modDelivery = unifiedReply.lastDelivery || { ok: false, mode: 'failed', parts: 1, sentParts: 0, durationMs: 0 };
                logger.info(formatDeliveryLog({
                    chars: modRouted.text.length, parts: modDelivery.parts, sentParts: modDelivery.sentParts, mode: modDelivery.mode, ok: modDelivery.ok,
                    channelKind: guildId ? 'servidor' : 'DM', durationMs: Date.now() - startTime, deliveryMs: modDelivery.durationMs
                }));
                return;
            }
        }
        // Porta B (biblioteca): "yui procura Matrix na biblioteca", "o que eu tenho de filmes?" => o CÓDIGO consulta o servidor de arquivos (BDS Server), SOMENTE LEITURA.
        // Só o dono, só em DM/canal privado, só pedido direto em texto. Falso positivo, desligado (sem YUI_BDS_URL) ou erro: segue para o modelo. YUI_BDS_PRE_ROUTE=false desliga.
        if (directToYui && !isVoice && options.radioMode !== true && options.thirdPartyPrompt !== true && ownQuestion) {
            const libRouted = await routeLibrary({
                text: ownQuestion, isOwner: isOwnerId(userId), privateChat: privateChat === true,
                direct: directToYui, voice: isVoice, radioMode: options.radioMode === true, disableTools: options.disableTools === true,
                thirdPartyPrompt: options.thirdPartyPrompt === true, hasAttachment: typeof options.attachmentBlock === 'string' && options.attachmentBlock.length > 0
            }, {});
            if (libRouted.handled) {
                await unifiedReply(libRouted.text);
                const libDelivery = unifiedReply.lastDelivery || { ok: false, mode: 'failed', parts: 1, sentParts: 0, durationMs: 0 };
                logger.info(formatDeliveryLog({
                    chars: libRouted.text.length, parts: libDelivery.parts, sentParts: libDelivery.sentParts, mode: libDelivery.mode, ok: libDelivery.ok,
                    channelKind: guildId ? 'servidor' : 'DM', durationMs: Date.now() - startTime, deliveryMs: libDelivery.durationMs
                }));
                return;
            }
        }
        // Porta do resumo do Desktop (YUI_DESKTOP=ativo): "o que você fez hoje no Desktop", "resumo do Desktop", "resumo do app" => o CÓDIGO monta o resumo das últimas 24 h do registro
        // do autorizador (a mesma função da DM diária das 21:00). Só o dono, só em DM/canal privado, só frase inteira; sem conteúdo, caminho nem parâmetro. Erro ou outra frase: segue para o modelo.
        if (directToYui && !isVoice && options.radioMode !== true && options.thirdPartyPrompt !== true && ownQuestion && isOwnerId(userId) && privateChat === true) {
            const deskRouted = await import('../core/desktop/resumoDoDia.js').then((m) => m.rotearResumoDoDesktop({ text: ownQuestion, isOwner: true })).catch(() => ({ handled: false }));
            if (deskRouted.handled) {
                await unifiedReply(deskRouted.text);
                return;
            }
            // "para de comentar o que eu ouço/assisto", "pode comentar as músicas": liga e desliga os comentários da Yui sobre a música e o vídeo do momento (o app do Desktop)
            const midiaRouted = await import('../core/desktop/midia.js').then((m) => m.rotearComentariosDeMidia({ text: ownQuestion, isOwner: true })).catch(() => ({ handled: false }));
            if (midiaRouted.handled) {
                await unifiedReply(midiaRouted.text);
                return;
            }
            // "propostas do laboratório", "o que tem no laboratório" (YUI_LAB=ativo): o CÓDIGO lista as propostas abertas da cópia dos projetos (título, projeto, data). Só listar: o Discord nunca edita o laboratório.
            const labRouted = await import('../core/laboratorio/discord.js').then((m) => m.rotearPropostasDoLab({ text: ownQuestion, isOwner: true })).catch(() => ({ handled: false }));
            if (labRouted.handled) {
                await unifiedReply(labRouted.text);
                return;
            }
            // "analisa o laboratório", "roda o laboratório agora", "analisa o <projeto> no laboratório" (YUI_LAB=ativo): o CÓDIGO dispara o ciclo de análise AGORA, em segundo plano (um por vez), e responde na hora; o resumo chega
            // por DM quando acabar. Pelo Discord ela só pede a análise: o ciclo mexe só na CÓPIA do laboratório, nunca no PC.
            const labAnalise = await import('../core/laboratorio/discord.js').then((m) => m.rotearAnaliseDoLab({ text: ownQuestion, isOwner: true })).catch(() => ({ handled: false }));
            if (labAnalise.handled) {
                await unifiedReply(labAnalise.text);
                return;
            }
        }
        // Porta de letras (YUI_LETRAS, padrão ativo): "oi, pode pesquisar a letra da música X e me enviar aqui", "qual a letra de X". O CÓDIGO reconhece a frase (só a fala do próprio autor)
        // e busca no LRCLIB, ANTES de a pré-rota de pesquisa barrar tudo que fala de música e sem depender de o modelo escolher uma ferramenta. DM: a letra inteira.
        // Servidor: no próprio canal (padrão) ou, com YUI_LETRAS_SERVIDOR=dm, na DM de quem pediu (o canal só avisa). "Toca a música X" e o rádio não passam por aqui (não têm a palavra "letra").
        if (directToYui && !isVoice && options.radioMode !== true && options.thirdPartyPrompt !== true && ownQuestion) {
            const letraRouted = await rotearLetraDoDiscord({
                text: ownQuestion, guildId: options.guildId || guildId, author: interaction?.author ?? interaction?.user ?? null, ctx: coreCtx,
                direct: directToYui, voice: isVoice, radioMode: options.radioMode === true, disableTools: options.disableTools === true,
                thirdPartyPrompt: options.thirdPartyPrompt === true, hasAttachment: typeof options.attachmentBlock === 'string' && options.attachmentBlock.length > 0
            });
            if (letraRouted.handled) {
                await unifiedReply(letraRouted.text);
                const letraDelivery = unifiedReply.lastDelivery || { ok: false, mode: 'failed', parts: 1, sentParts: 0, durationMs: 0 };
                logger.info(formatDeliveryLog({
                    chars: letraRouted.text.length, parts: letraDelivery.parts, sentParts: letraDelivery.sentParts, mode: letraDelivery.mode, ok: letraDelivery.ok,
                    channelKind: guildId ? 'servidor' : 'DM', durationMs: Date.now() - startTime, deliveryMs: letraDelivery.durationMs
                }));
                return;
            }
        }
        // Portas N e R (conversa): memória própria ("o que você sabe de mim?", "esquece a lembrança #3", "apaga tudo" com confirmação) e resumo do chat
        // ("yui resume as últimas 50 mensagens"). O CÓDIGO decide e executa; só pedido direto em texto (src/handlers/chatIntents.js). Falha ou não-pedido: segue para o modelo.
        if (directToYui && !isVoice && options.radioMode !== true && options.thirdPartyPrompt !== true && ownQuestion) {
            const intentCtx = {
                direct: directToYui, voice: isVoice, radioMode: options.radioMode === true, disableTools: options.disableTools === true,
                thirdPartyPrompt: options.thirdPartyPrompt === true, hasAttachment: typeof options.attachmentBlock === 'string' && options.attachmentBlock.length > 0
            };
            const memIntent = detectMemoryIntent(ownQuestion, { ...intentCtx, pendingForgetAll: hasForgetAllPending(userId) });
            if (memIntent.kind !== 'none' && !coreCtx.isBlocked) {
                const fachadaNegaMem = portaoDaMemoria(memIntent.kind, { coreCtx, guildId, texto: ownQuestion }); // B2.4: null fora do modo ativo
                if (fachadaNegaMem) { await unifiedReply(fachadaNegaMem.message); return; }
                const memRun = await runMemoryIntent(memIntent, {
                    userId, isDM: !guildId, enabled: isMemoryEnabled(), memoryCtx: coreCtx, memory: coreMemory, audit: coreAudit,
                    scopeLabel: coreCtx.memoryScope === 'personal' ? '🔒 memória pessoal (permanente)' : (coreMemory.isPermanent?.() ? '🕒 memória do servidor (permanente)' : `🕒 memória temporária (${coreMemory.retentionDays()} dias sem interação)`),
                    wipeContext: async (uid) => { descartarContinuidade(uid); descartarAprendizado(uid); try { return (await forgetUserContext(uid)).turns; } catch (_) { return 0; } },
                    wipeHistory: apagarDoHistorico
                });
                if (memRun.handled) {
                    await unifiedReply(memRun.text);
                    return;
                }
            }
            // Porta G: GTA Online por conversa ("resumo da semana no GTA, o que tem de bônus?"): o código busca os mesmos dados do /gta-semanal,
            // /gta-diario e /gta-noticias e mostra aqui. Falha ou não-pedido: segue para o modelo.
            const gtaIntent = detectGtaIntent(ownQuestion, intentCtx);
            if (gtaIntent.kind !== 'none' && !coreCtx.isBlocked) {
                // gta_online desligada NESTE servidor (painel ou /yui-ferramentas): recusa com a frase do despachante, sem buscar nada. DM igual.
                const gtaOff = recusaSeDesligada(options.guildId || guildId, 'gta_online', isToolDisabled);
                if (gtaOff) {
                    logger.info('[MCP TOOL] Porta G recusada: gta_online desativada no servidor.');
                    await unifiedReply(gtaOff);
                    return;
                }
                const gtaAnswer = await composeGtaAnswer({ kind: gtaIntent.kind, question: ownQuestion, channelId, guildId, userId, sensitive: sensitiveChat, coreCtx, voz: isVoice });
                if (gtaAnswer) {
                    await unifiedReply(gtaAnswer);
                    return;
                }
            }
            // Porta M (rádio por conversa): "yui toca lofi", "pausa o som", "passa essa música", "desliga o rádio". O CÓDIGO usa o mesmo caminho do /modo-radio e dos botões:
            // só em servidor, só quem está no canal de voz do rádio; sem rádio ligada só "tocar" liga (os outros pedidos seguem para o modelo). Nunca lança.
            if (guildId && interaction?.member && interaction?.channel && !coreCtx.isBlocked) {
                const radioIntent = detectRadioIntent(ownQuestion, intentCtx);
                if (radioIntent.kind !== 'none') {
                    const { runRadioChatIntent } = await import('../music/radioManager.js');
                    const radioRun = await runRadioChatIntent({ kind: radioIntent.kind, query: radioIntent.query, fraco: radioIntent.fraco === true, musica: radioIntent.musica === true, member: interaction.member, textChannel: interaction.channel, client: interaction.client || getDiscordClient() });
                    if (radioRun.handled) {
                        if (radioRun.text) await unifiedReply(radioRun.text);
                        return;
                    }
                }
            }
            const sumReq = detectSummaryRequest(ownQuestion, intentCtx);
            // "me dá um resumo do meu canal" na conversa privada do dono é do canal do YouTube (o cérebro responde), não o resumo do chat
            const doCanalDoDono = sumReq.explicit && canalLigado() && coreCtx.role === 'OWNER' && coreCtx.memoryScope === 'personal' && classificarPedidoDoCanal(ownQuestion) !== null;
            if (sumReq.explicit && !doCanalDoDono && interaction?.channel?.messages?.fetch) {
                const quota = takeSummaryQuota(userId, { isOwner: isOwnerId(userId) });
                if (!quota.ok) {
                    await unifiedReply(`Calma, só faço um resumo por minuto. Tenta de novo em ${Math.ceil(quota.retryAfterMs / 1000)} s.`);
                    return;
                }
                try {
                    const fetched = await interaction.channel.messages.fetch({ limit: Math.min(100, sumReq.amount + 3) });
                    const asc = [...fetched.values()].sort((a, b) => a.createdTimestamp - b.createdTimestamp);
                    const picked = pickMessagesToSummarize(asc, { requesterId: userId, amount: sumReq.amount });
                    const { toLogEntries, summaryInstruction } = await import('../events/interactionCreate.js');
                    const chatLog = buildChatLog(toLogEntries(picked));
                    if (chatLog.used === 0) {
                        await unifiedReply('Não achei nenhuma mensagem com texto para resumir neste canal.');
                        return;
                    }
                    logger.info(`[ChatResumo] Porta R: mensagens usadas ${chatLog.used} de ${chatLog.total}`);
                    const summaryText = stripThinking(String(await generateResponse(
                        buildThirdPartyLogPrompt(chatLog.log, { instruction: summaryInstruction(chatLog) }), channelId,
                        { allowSearch: false, disableTools: true, thirdPartyPrompt: true, noHistory: true, guildId, userId, sensitive: sensitiveChat, persona: buildPersonaPrompt(coreCtx) }
                    ) ?? '')).trim();
                    if (summaryText && !isSystemReply(summaryText) && !looksLikeToolJson(summaryText)) {
                        await unifiedReply(summaryText);
                        return;
                    }
                } catch (err) {
                    logger.warn(`[ChatResumo] Porta R falhou, segue para o modelo: ${scrubLogText(err?.message, 100)}`);
                }
            }
        }
        // Porta I (imagem por conversa): "yui gera uma imagem de um gato" => o CÓDIGO chama generate_image, sem depender de o modelo lembrar da ferramenta.
        // Mesmo despachante da ferramenta (filtro de conteúdo impróprio, limite por hora, ferramenta desligada no servidor, voz). YUI_IMAGE_PRE_ROUTE=false desliga.
        const imageReq = (imagePreRouteEnabled() && !isToolDisabled(options.guildId || guildId, 'generate_image') && !preResearch.explicit)
            ? detectImageRequest(ownQuestion, { voice: isVoice, direct: directToYui, radioMode: options.radioMode === true, disableTools: options.disableTools === true, thirdPartyPrompt: options.thirdPartyPrompt === true, hasAttachment: typeof options.attachmentBlock === 'string' && options.attachmentBlock.length > 0 })
            : { explicit: false, reason: 'desligada' };
        // Conhecimento de jogos (utils/knowledgeBase.js), só no processo único: com o cérebro separado quem monta o prompt (e busca) é ele. Só a fala do
        // próprio autor, nunca a conversa espontânea nem o registro de terceiros. Códigos [K1] que o modelo escreva saem logo depois da resposta.
        const chaveDoAssunto = `discord:${channelId ?? 'dm'}:${userId ?? ''}`;
        const conhecimentoLocal = !isRemoteTurn(currentContext()) && options.radioMode !== true && options.thirdPartyPrompt !== true && options.chatter !== true && ownQuestion
            ? buscarConhecimento(ownQuestion, { chave: chaveDoAssunto, voz: isVoice })
            : null;
        // os dados do veículo do GTA citado (o mesmo código do /yui): preço e velocidade saem dos dados, nunca inventados; o seguimento ("e a velocidade
        // dele?", "e o Pariah?") continua no veículo da pergunta anterior desta conversa
        const veiculoLocal = conhecimentoLocal ? contextoDeVeiculoParaConversa(ownQuestion, { gta: /GTA Online/.test(conhecimentoLocal.jogo ?? ''), chave: chaveDoAssunto }) : null;
        // A letra da música (core/letras/contexto.js, 02/12): a que está tocando no status de QUEM ESCREVEU (só a presença em cache, nunca a de outra pessoa) ou a
        // citada na fala ("Artista - Música", "a música X do Y"; sem o nome pronto, uma chamada curta à IA só extrai artista e título). Vai ao prompt como DADO nos
        // dois modos (no cérebro separado, pela opção contextoDoBot do passo principal). Nunca na conversa espontânea, no rádio nem no registro de terceiros.
        let letraDoTurno = { bloco: '' };
        if (options.radioMode !== true && options.thirdPartyPrompt !== true && options.chatter !== true && ownQuestion) {
            try {
                const musicaTocando = (falaSobreAMusica(ownQuestion) || pareceCantado(ownQuestion))
                    ? musicaDoStatusEmCache({ userId, client: getDiscordClient(), guildId: options.guildId || guildId, member: interaction?.member ?? null })
                    : null;
                letraDoTurno = await letraParaAConversa({ fala: ownQuestion, musicaTocando }, {
                    extrair: (texto) => extrairMusicaPelaIA(texto, { channelId, guildId: options.guildId || guildId, sensitive: sensitiveChat }),
                });
                if (letraDoTurno.bloco) logger.info(`[Letra] contexto da conversa: ${letraDoTurno.resultado}${musicaTocando ? ' (status de quem escreveu)' : ''}`);
            } catch (_) { letraDoTurno = { bloco: '' }; }
        }
        if (preResearch.explicit) {
            // Porta A: o código decide pesquisar, sem a primeira chamada ao modelo. O JSON passa pelo despachante normal (voz, ferramenta desligada e privado valem).
            rawResponse = JSON.stringify({ thought: 'pesquisa explícita', tool: 'search_web', args: { query: preResearch.query } });
        } else if (imageReq.explicit) {
            let imageSubject = imageReq.vague ? pickCreativePrompt() : imageReq.subject;
            if (!imageReq.vague) {
                // Traduz/melhora o assunto para inglês (os modelos de imagem entendem melhor). Falhou, demorou ou recusou: usa o texto da própria pessoa.
                // O filtro de conteúdo impróprio olha o texto ORIGINAL (abaixo, no despachante), então a tradução não "lava" o pedido.
                try {
                    const enhanced = await Promise.race([
                        generateResponse(`Rewrite this image idea as ONE detailed English prompt for an AI image generator (max 40 words, comma separated, no quotes, no explanations). Idea: ${imageReq.subject}`, channelId, { allowSearch: false, disableTools: true, noHistory: true, guildId: options.guildId || guildId, sensitive: sensitiveChat, isInternalComment: true }),
                        new Promise(resolve => setTimeout(() => resolve(''), 12_000))
                    ]);
                    const cleanPrompt = sanitizeEnhancedPrompt(enhanced);
                    if (cleanPrompt && !isSystemReply(cleanPrompt)) imageSubject = `${cleanPrompt} | ${imageReq.subject}`.slice(0, 480);
                } catch (_) { /* segue com o texto original */ }
            }
            logger.info(`[Imagem] Porta I: pedido de imagem por conversa (${imageReq.vague ? 'assunto criativo' : 'com assunto'}, ${imageSubject.length} caracteres)`);
            rawResponse = JSON.stringify({ thought: 'pedido de imagem por conversa', tool: 'generate_image', args: { prompt: imageSubject, negative_prompt: '' } });
        } else do {
            recordInteraction();
            audCtl?.marcarInicio('prov');
            rawResponse = await generateResponse(prompt, channelId, {
                ...options,
                onMeta: (meta) => { genMeta = meta; },
                guildId: options.guildId || guildId,
                // allowSearch FICA false de propósito: a busca automática do generateResponse rodaria o otimizador antigo em TODA menção (e ligaria o contexto
                // da web no lugar das ferramentas). O pedido explícito é tratado por código (pré-rota, Porta A) e a promessa pela guarda (Porta C).
                allowSearch: false,
                userId,
                memoryBlock,
                persona: buildPersonaPrompt(coreCtx),
                sensitive: coreCtx.memoryScope === 'personal',
                privateChat, // só a OFERTA de search_web olha isto (DM de qualquer pessoa: o YUI_PRIVATE_SEARCH decide); o resto segue o `sensitive`
                turnoPrincipal: true, // cérebro separado: a chamada principal do turno (ele confere a repetição com o histórico dele)
                conhecimento: [conhecimentoLocal?.bloco, veiculoLocal?.bloco].filter(Boolean).join('\n\n'),
                contextoDoTurno: letraDoTurno.bloco,
                pedidoDireto: directToYui && !isVoice && interaction?.isVoice !== true && !guildId && !options.guildId && isOwnerId(userId) && options.radioMode !== true
                    && options.thirdPartyPrompt !== true && options.disableTools !== true && Boolean(ownQuestion) && (interaction?.attachments?.size ?? 0) === 0
                    && !(interaction?.reference?.type === 1 || interaction?.messageSnapshots?.size > 0 || !!interaction?.webhookId || interaction?.author?.bot === true),
                guildName,
                channelName,
                onProviderAttempt: async (providerKey) => {
                    if (getShowModelThinking() && !options.radioMode) {
                        const now = Date.now();
                        if (now - lastAttemptTime > 1500 || providerKey !== lastAttemptKey) {
                            lastAttemptTime = now;
                            lastAttemptKey = providerKey;
                            await unifiedReply(`-# 🧠 **Processando...**\n-# 🧠 (${providerKey}) Processando...`);
                        }
                    }
                }
            });
            audCtl?.marcarFim('prov');
            isBlocked = false;
            // resposta em texto com trechos dos guias no prompt: códigos [K1] que o modelo escreva saem (JSON de ferramenta fica como está)
            if (rawResponse && conhecimentoLocal?.trechos?.length && !String(rawResponse).trimStart().startsWith('{')) {
                rawResponse = tirarCodigos(rawResponse, conhecimentoLocal.trechos);
            }
            if (rawResponse) {
                // Chamada de ferramenta escrita como texto (print(default_api.x(...)), default_api.x(...), generate_reply "..."): vira o JSON da ferramenta.
                // writtenToolCallToJson limita a entrada (resíduo F1) e é a mesma conversão que o generateResponse já fez antes do stripThinking (F4).
                const convertedCall = writtenToolCallToJson(rawResponse);
                if (convertedCall) rawResponse = convertedCall;
                const toolUseMatch = rawResponse.length <= TOOLCALL_SCAN_MAX ? rawResponse.match(/\[Tool Use:\s*(\w+)\s+args\s*=\s*(\{[\s\S]*?\})\s*\]/i) : null;
                if (toolUseMatch) {
                    const tuTool = toolUseMatch[1];
                    let tuArgs = {};
                    try { tuArgs = JSON.parse(toolUseMatch[2]); } catch (e) {}
                    rawResponse = JSON.stringify({
                        thought: "Executando ação " + tuTool,
                        tool: tuTool,
                        args: tuArgs
                    });
                    console.log(`[Tool Use Parser] Convertido formato [Tool Use:] para JSON: ${tuTool}`);
                }
                // Primeiro objeto JSON por chaves BALANCEADAS (o regex guloso pegava até a última "}" do texto e quebrava com "{json} e depois {chaves}"; M7).
                const parsedJsonCheck = (() => {
                    const jm = extractFirstJsonObject(rawResponse);
                    if (!jm) return null;
                    try { return JSON.parse(jm); } catch (e) { return null; }
                })();
                const isValidToolOrResponseJson = parsedJsonCheck && (
                    parsedJsonCheck.tool ||
                    parsedJsonCheck.name ||
                    parsedJsonCheck.action ||
                    parsedJsonCheck.generate_reply ||
                    parsedJsonCheck.response ||
                    parsedJsonCheck.reply ||
                    parsedJsonCheck.content ||
                    parsedJsonCheck.text ||
                    parsedJsonCheck.resposta ||
                    parsedJsonCheck.mensagem
                );
                if (!isValidToolOrResponseJson && (rawResponse.includes('[Tool Use:') || thoughtLeakRegex.test(rawResponse) || /tool_code[\s\n]*(?:```)?/i.test(rawResponse))) {
                    isBlocked = true;
                    logger.warn(`[SECURITY BLOCK] Bloqueado vazamento de Tool Use/JSON Raw/tool_code (${rawResponse.length} caracteres)`);
                } else if (rawResponse.includes('{') && !parsedJsonCheck) {
                    isBlocked = true;
                    logger.warn(`[PARSER ERROR] JSON malformado detectado na resposta da IA (${rawResponse.length} caracteres)`);
                }
            }
            if (isBlocked) {
                if (attemptsLeft > 0) {
                    console.log(`[RETRY] Tentando novamente devido a erro de formato (MCP). Tentativas restantes: ${attemptsLeft}`);
                    attemptsLeft--;
                } else {
                    break;
                }
            } else {
                break;
            }
        } while (isBlocked);
        // Voz unificada: o cérebro invalidou o turno privado (mudou quem está na call) ou o prazo estourou: nada derivado dele sai.
        if (audCtl && (audCtl.invalidada || audCtl.avisoEnviado) && await portaDeEntregaVoz()) return;
        const endTime = Date.now();
        const duration = ((endTime - startTime) / 1000).toFixed(1) + 's';
        const footerMatch = rawResponse.match(/(\n-# .*)$/);
        const modelFooter = footerMatch ? footerMatch[1] : '';
        let processedResponse = rawResponse;
        if (!options.radioMode && !options.disableTools) {
            // Equivale a /\{[\s\S]*\}/.test(...), mas em tempo linear (o regex era quadrático com muitas "{" e nenhuma "}" depois delas).
            const rawHasJson = rawResponse.indexOf('{') !== -1 && rawResponse.lastIndexOf('}') > rawResponse.indexOf('{');
            const lowerRaw = rawResponse.toLowerCase().replace(/\n-# .*$/gm, '').trim();
            const lowerSearchPrompt = (options.searchPrompt || prompt).toLowerCase();
            const hasUrl = /https?:\/\//i.test(lowerSearchPrompt);
            const urlInPrompt = (options.searchPrompt || prompt).match(/https?:\/\/\S+/i)?.[0] || '';
            const ACTION_TOOLS = [
                {
                    tool: 'download_audio',
                    test: () => hasUrl && /\b(áudio|audio|mp3|som|baixa|download)\b/.test(lowerSearchPrompt) && !/\b(vídeo|video|mp4)\b/.test(lowerSearchPrompt),
                    args: () => ({ url: urlInPrompt })
                },
                {
                    tool: 'download_video',
                    test: () => hasUrl && /\b(vídeo|video|mp4|reel|short|tiktok)\b/.test(lowerSearchPrompt),
                    args: () => ({ url: urlInPrompt })
                },
                {
                    tool: 'search_and_download_music',
                    test: () => !hasUrl && /\b(baixa|baixe|download|quero|me manda)\b.{0,30}\b(música|musica|music|song|faixa)\b|\b(música|musica|music|song)\b.{0,30}\b(baixa|baixe|download)\b/i.test(lowerSearchPrompt),
                    args: () => {
                        const src = options.searchPrompt || prompt;
                        const m = src.match(/(?:baixa|baixe|baixar|download|quero|me manda)[^:]*?(?:música|musica|music|song|faixa)?[:\s]+(.+)/i)
                            || src.match(/(?:música|musica|song)\s+(.+)/i);
                        return { query: clampText((m ? m[1] : src).trim(), 120, { ellipsis: '' }) };
                    }
                },
                {
                    tool: 'search_game',
                    test: () => /\b(baixa|baixe|download|torrent|crack|pirat)\b.{0,40}\b(jogo|game)\b|\b(jogo|game)\b.{0,40}\b(baixa|baixe|download|torrent|crack)\b/i.test(lowerSearchPrompt) && !/\b(mobile|android|ios|console|playstation|xbox)\b/i.test(lowerSearchPrompt),
                    args: () => {
                        const src = options.searchPrompt || prompt;
                        const m = src.match(/(?:jogo|game)[:\s]+(.+)/i) || src.match(/(?:baixa|torrent|crack)\s+(?:o\s+)?(?:jogo\s+)?(.+)/i);
                        return { game_name: clampText((m ? m[1] : src).trim(), 80, { ellipsis: '' }), direct: true };
                    }
                },
                {
                    tool: 'generate_image',
                    test: () => /\b(gera|cria|crie|faz|desenha|gerar|criar|fazer)\b.{0,30}\b(imagem|foto|arte|ilustra|desenho|wallpaper|pfp|avatar|banner)\b/i.test(lowerSearchPrompt),
                    args: () => {
                        const src = options.searchPrompt || prompt;
                        const m = src.match(/(?:imagem|foto|arte|ilustra|desenho|wallpaper|pfp|avatar|banner)[:\sde]+(.+)/i);
                        return { prompt: clampText((m ? m[1] : src).trim(), 200, { ellipsis: '' }), negative_prompt: 'nsfw, nude, explicit, gore, violence, blood, adult content, 18+, pornographic' };
                    }
                }
            ];
            const PROMISE_PATTERNS = /\b(vou baixar|vou procurar|vou buscar|irei baixar|irei procurar|aguarde enquanto|deixa eu baixar|ok,? vou|blz,? vou|tá,? vou|tô baixando|to baixando|estou baixando|estou buscando|vou te mandar|já te mando|te mando já|vou pesquisar|vou verificar|vou tentar baixar)\b/i;
            if (!rawHasJson && PROMISE_PATTERNS.test(lowerRaw)) {
                const matched = ACTION_TOOLS.find(t => t.test());
                if (matched && !isToolDisabled(options?.guildId || guildId, matched.tool)) {
                    console.log(`[FALLBACK DET.] Falso atendimento interceptado. Chamando: ${matched.tool}`);
                    rawResponse = JSON.stringify({ thought: 'auto-fallback', tool: matched.tool, args: matched.args() });
                    processedResponse = rawResponse;
                }
            }
            const CASUAL_ONLY = /^(oi|olá|ola|hey|hi|bom dia|boa tarde|boa noite|tudo bem|tudo bom|e aí|e ai|como vai|como você tá|como vc tá|tá bem|ta bem|blz|beleza|legal|massa|top|show|kk|haha|rs|lol|obrigad|vlw|valeu|tmj|flw|falou)[\s!?.]*$/i;
            const rawPromptText = (options.searchPrompt || prompt).trim();
            const isCasualMessage = CASUAL_ONLY.test(rawPromptText) && rawPromptText.length < 35;
            if (isCasualMessage && rawHasJson) {
                const parsedCancel = (() => { try { return JSON.parse(extractFirstJsonObject(rawResponse)); } catch (e) { return null; } })();
                if (parsedCancel?.tool && !['generate_reply'].includes(parsedCancel.tool)) {
                    console.warn(`[ANTI-LOOP] Cancelando ferramenta ${parsedCancel.tool} — mensagem casual curta.`);
                    rawResponse = await generateResponse(`(responda casualmente em personagem): ${options.searchPrompt || prompt}`, channelId, { allowSearch: false, disableTools: true, guildId, sensitive: sensitiveChat });
                    processedResponse = rawResponse;
                }
            }

        }
        // toolData fica FORA do try: o catch distingue "o JSON da IA era inválido" (toolData ainda nulo) de "a ferramenta falhou depois de
        // lida" (C8). Antes o catch era vazio e qualquer falha em cerca de 1000 linhas de ferramenta virava "formato do MCP saiu inválido".
        let toolData = null;
        let toolBlockFailed = false;
        try {
            const jsonText = extractFirstJsonObject(rawResponse); // chaves balanceadas (M7); o texto do objeto, ou null
            if (jsonText) {
                toolData = JSON.parse(jsonText);
                if (toolData.generate_reply) {
                    if (typeof toolData.generate_reply === 'string') {
                        toolData.tool = 'generate_reply';
                        toolData.args = { content: toolData.generate_reply };
                    } else if (typeof toolData.generate_reply === 'object') {
                        toolData.tool = 'generate_reply';
                        toolData.args = toolData.generate_reply;
                    }
                }
                if (!toolData.tool && toolData.name) toolData.tool = toolData.name;
                if (!toolData.tool && toolData.action) toolData.tool = toolData.action;
                if (!toolData.args && toolData.arguments) toolData.args = toolData.arguments;
                if (!toolData.args && toolData.action_input) toolData.args = toolData.action_input;
                if (typeof toolData.tool === 'string') {
                    // Motor de políticas: em observe só registra a chamada de ferramenta da IA; em enforce pode negar.
                    const blockedTool = guardToolCall({ tool: toolData.tool, userId, guildId, channelId: interaction?.channelId ?? null, isDM: !guildId });
                    if (blockedTool) return await unifiedReply(blockedTool.message);
                    // B2.4 (YUI_FACHADA=ativo): ferramenta de risco só executa depois do Security.evaluate da fachada. Em off/sombra devolve null.
                    const fachadaNega = portaoDaFerramenta({ tool: toolData.tool, args: toolData.args, coreCtx, guildId, fonte: toolData.thought === 'auto-fallback' ? 'regex.fallback' : 'toolData', confirmacaoDoDominio: toolData.tool === 'ia_automod' && !aiBanIsAutomatic() });
                    if (fachadaNega) return await unifiedReply(fachadaNega.message);
                }
                // Nome inventado (web_search, google_search, pesquisar, default_api.web_search...) vira search_web. Em search_web, `args` vira SEMPRE um objeto com a
                // consulta: de args.query (ou q, search, consulta, term, lista, JSON em texto), de `query` fora de args ou, no fim, da fala do próprio autor.
                // Nunca "undefined" (C9, M1, M6, M8). Na pesquisa PRIVADA a consulta é só a do texto literal do usuário: o que o modelo escreveu é ignorado.
                if (typeof toolData.tool === 'string' && canonicalToolName(toolData.tool) === 'search_web') {
                    const ownSpeech = typeof options.searchPrompt === 'string' ? options.searchPrompt : '';
                    const privateOnly = privateChat && privateSearchAllowed(researchCfg.privateSearch, { isOwner: isOwnerId(userId) });
                    const normalizedCall = normalizeToolCall(toolData, { fallbackQuery: buildSearchQuery(ownSpeech), preferFallback: privateOnly });
                    toolData.tool = 'search_web';
                    toolData.args = normalizedCall.args;
                }
                clampToolData(toolData); // thought, query e game curtos: eles vão para embeds de "Executando Ação" (TG-05)
                const keys = Object.keys(toolData).reduce((acc, k) => {
                    acc[k.toLowerCase()] = toolData[k];
                    return acc;
                }, {});
                if (keys.tool && (typeof keys.tool === 'string') && (keys.tool.toLowerCase() === 'none' || keys.tool.toLowerCase() === 'null')) {
                    keys.tool = null;
                    if (toolData.tool) toolData.tool = null;
                }
                // Voz: a ferramenta NUNCA executa (inclusive as que o parser default_api/[Tool Use:] converteu em JSON acima) e o JSON nunca é
                // falado: a resposta vira o texto fixo VOICE_TOOL_REFUSAL. Roda antes da checagem de disableTools para a recusa ser a da voz.
                let voiceToolDropped = false;
                if (voiceToolBlocked(toolData.tool, options) || voiceToolBlockedPorAudiencia(toolData.tool, options, process.env, {
                    args: toolData.args,
                    guard: () => guardToolCall({ tool: toolData.tool, userId, guildId, channelId: interaction?.channelId ?? null, isDM: !guildId }),
                    desligada: () => isToolDisabled(options?.guildId || guildId, toolData.tool)
                })) {
                    logger.warn(`[MCP TOOL] Ferramenta '${scrubLogText(String(toolData.tool), 40)}' descartada: pedido de voz sem ferramentas liberadas.`);
                    toolData.tool = null;
                    keys.tool = null;
                    voiceToolDropped = true;
                }
                // Pedido com as ferramentas desligadas (ex.: /chat_resumo, cujo prompt é o log de outras pessoas): um JSON de
                // ferramenta na resposta é só texto e NUNCA executa (texto de terceiros poderia induzir o modelo a pedir uma ação).
                let toolIgnored = false;
                if (options.disableTools === true && toolData.tool && toolData.tool !== 'generate_reply') {
                    logger.warn(`[MCP TOOL] Ferramenta '${scrubLogText(String(toolData.tool), 40)}' ignorada: pedido com ferramentas desligadas.`);
                    toolData.tool = null;
                    keys.tool = null;
                    toolIgnored = true;
                }
                // A IA às vezes põe objeto ou lista no lugar do texto ({"response": {...}}, {"content": ["a", "b"]}): vira texto, como no generate_reply.
                // Antes lançava "text.replace is not a function" e o usuário recebia "tive um erro" (F6).
                const userResponseRaw = keys.response || keys.reply || keys.content || keys.answer || keys.text || keys.resposta || keys.mensagem;
                const userResponse = typeof userResponseRaw === 'string' ? userResponseRaw : coerceReplyContent(userResponseRaw);
                if (voiceToolDropped) {
                    processedResponse = VOICE_TOOL_REFUSAL; // texto fixo: nunca o JSON da ferramenta
                }
                else if (userResponse && !keys.tool) {
                    processedResponse = userResponse;
                    if (modelFooter) processedResponse += modelFooter;
                }
                else if (toolIgnored) {
                    processedResponse = '⚠️ O modelo não gerou uma resposta válida.';
                }
                else if (keys.thought && !keys.tool) {
                    const cleanText = rawResponse.replace(jsonText, '').trim();
                    if (cleanText.length > 0) {
                        processedResponse = cleanText;
                        if (modelFooter && !processedResponse.includes(modelFooter.trim())) {
                            processedResponse += modelFooter;
                        }
                    } else if (userResponse) {
                        processedResponse = userResponse;
                    }
                }
                if (keys.thought && !userResponse && !keys.tool && processedResponse === rawResponse) {
                    logger.warn(`[Parser] JSON da IA contém apenas pensamento (${Object.keys(toolData).length} chave(s))`);
                    processedResponse = keys.thought_trace || "⚠️ O modelo não gerou uma resposta válida.";
                }
                // Ponto ÚNICO da checagem "desligada neste servidor". Vale COM ou SEM `args`: as ferramentas que o despachante executa fora do bloco abaixo
                // (join_voice_call, leave_voice_call, gta_online, listar_lembretes, criar_lembrete) vêm muitas vezes sem args e antes passavam direto.
                if (typeof toolData.tool === 'string' && toolData.tool) {
                    const targetGuildId = options?.guildId || guildId;
                    if (isToolDisabled(targetGuildId, toolData.tool)) {
                        logger.warn(`[MCP TOOL] Ferramenta '${scrubLogText(String(toolData.tool), 40)}' está desativada no servidor ${scrubLogText(String(targetGuildId), 32)}. Execução abortada.`);
                        const disabledToolText = textoFerramentaDesligada(toolData.tool); // a mesma frase dos comandos e das pré-rotas (ferramentaDesligada.js)
                        processedResponse = disabledToolText;
                        savePromptToHistory(prompt, userTag, userId, `[TOOL: BLOCKED - ${toolData.tool}]`, interaction);
                        // F5: sem esta resposta a mensagem ficava em "Processando..." para sempre (o `return` saía sem enviar nada).
                        await unifiedReply(disabledToolText);
                        return;
                    }
                }
                if (toolData.tool && toolData.args) {
                    if (isVoice) {
                        // Voz: o raciocínio do modelo pode repetir o que a pessoa disse; só o nome da ferramenta e o tamanho vão para o log.
                        logger.info(`[MCP TOOL] Detectado: ${scrubLogText(String(toolData.tool), 40)} (raciocínio de ${String(toolData.thought ?? '').length} caracteres)`);
                    } else {
                        // O raciocínio do modelo costuma repetir o pedido (às vezes uma pesquisa privada): nem o console nem o arquivo de log levam o texto, só o tamanho.
                        logger.info(`[MCP TOOL] Detectado: ${scrubLogText(String(toolData.tool), 40)} (raciocínio de ${String(toolData.thought ?? '').length} caracteres)`);
                    }
                    if (options && options.radioMode && toolData.tool && toolData.tool.startsWith('radio_')) {
                        const radioGuildId = options.guildId || interaction.guildId;
                        const radioTextChannel = interaction.radioTextChannel || interaction.channel;
                        const radioUserId = interaction.radioUserId || userId;
                        const radioResult = await handleRadioMCPCall(
                            toolData.tool,
                            toolData.args,
                            radioUserId,
                            radioGuildId,
                            radioTextChannel,
                            interaction.radioClient || null
                        );
                        if (radioResult) await unifiedReply(radioResult);
                        savePromptToHistory(prompt, userTag, userId, `[TOOL: RADIO_MCP]`, interaction);
                        return;
                    }
                    if (toolData.tool === 'download_audio') {
                        const audioUserId = userId;
                        if (!canBypass(audioUserId) && isUserBusy(audioUserId)) {
                            await unifiedReply(busyMessage(userId));
                            return;
                        }
                        lockUser(audioUserId);
                        let audioData = null;
                        try {
                            if (type === 'mention' && interaction.suppressEmbeds) {
                                try { await interaction.suppressEmbeds(true); } catch (e) {}
                            }
                            const audioEmbed = new EmbedBuilder()
                                .setColor(0x7C3AED)
                                .setTitle('🎧 Executando Ação')
                                .setDescription(`A Yui está baixando o áudio solicitado.\n\n🧠 **Pensamento da IA:**\n> *${toolData.thought || 'Detectado link de música'}*`)
                                .setFooter({ text: 'Yui Media • Tool Use: download_audio' });
                            await unifiedReply(null, [], [], [audioEmbed]);
                            audioData = await downloadAudio(toolData.args.url, { source: 'MCP', userId, userTag, guildName: interaction.guild?.name || 'DM', guild: interaction.guild });
                            if (audioData && audioData.filePath) {
                                const { filePath, metadata } = audioData;
                                const displayFileName = sanitizeFilenameForDiscord(metadata.title || 'audio');
                                const attachment = new AttachmentBuilder(filePath, { name: `${displayFileName}.mp3` });
                                // Mesma linha discreta do /baixar_musica quando o link trazia uma playlist (campos ausentes => sem aviso).
                                await unifiedReply(`✅ Áudio: \`${clampText(codeSafe(metadata.title) || 'áudio', 200)}\`${downloadPlaylistNote(audioData)}`, [attachment]);
                                await explainTooLargeUpload();
                                setContextLine('Baixei o áudio do link pedido e enviei o arquivo.');
                            }
                        } catch (audioError) {
                            logger.warn(`[DownloadAudio] Falha (código: ${audioError?.code || 'n/d'}): ${scrubLogText(audioError?.message, 200)}`);
                            await unifiedReply(`❌ ${getMediaUserMessage(audioError, 'Não consegui baixar o áudio agora. Tente de novo em instantes.')}`);
                        } finally {
                            unlockUser(audioUserId);
                            cleanupDownload(audioData); // apaga a subpasta temporária do pedido (idempotente)
                        }
                        recordContextTurn('O download do áudio falhou.');
                        savePromptToHistory(prompt, userTag, userId, `[TOOL: DOWNLOAD_AUDIO]`, interaction);
                        return;
                    }
                    // A pessoa pediu a LETRA e a IA (ou o fallback) escolheu baixar a música: manda a letra, não o MP3 (10/12/2026; src/core/letras/servico.js). Quem decide
                    // é a fala do próprio autor; "quero a 2" (selected_index) é a lista de músicas e segue para o download.
                    if ((toolData.tool === 'search_and_download_music' && !(Number(toolData.args.selected_index) > 0)) || toolData.tool === 'get_current_music') {
                        const letraNoLugar = await letraEmVezDaMusica({
                            text: ownQuestion, guildId: options.guildId || guildId, author: interaction?.author ?? interaction?.user ?? null, ctx: coreCtx,
                            direct: directToYui, voice: isVoice, radioMode: options.radioMode === true, disableTools: options.disableTools === true,
                            thirdPartyPrompt: options.thirdPartyPrompt === true, hasAttachment: typeof options.attachmentBlock === 'string' && options.attachmentBlock.length > 0,
                            busca: toolData.tool === 'search_and_download_music' ? toolData.args.query : async () => {
                                const ouvindo = await getCurrentMusicFromUser(userId, getDiscordClient());
                                return ouvindo?.success ? [ouvindo.artist, ouvindo.title].filter(Boolean).join(' - ') : '';
                            }
                        });
                        if (letraNoLugar.handled) {
                            logger.info(`[Letra] a IA escolheu baixar a música; foi a letra (${letraNoLugar.tipo}).`);
                            setContextLine('Busquei a letra da música pedida.');
                            await unifiedReply(letraNoLugar.text);
                            recordContextTurn('Busquei a letra da música pedida.');
                            savePromptToHistory(prompt, userTag, userId, '[TOOL: LETRA]', interaction);
                            return;
                        }
                    }
                    if (toolData.tool === 'get_current_music') {
                        const discordClient = getDiscordClient();
                        const musicInfo = await getCurrentMusicFromUser(userId, discordClient);
                        if (!musicInfo.success) {
                            let msg = `🎵 ${musicInfo.message}`;
                            if (musicInfo.helpInstructions || musicInfo.reason === 'no_presence') {
                                msg += '\n\n> **Como ativar:**\n> Vá em **Configurações do Discord → Privacidade e Segurança → Atividade de Status** e ative a opção **"Exibir atividade atual como mensagem de status"**.';
                            }
                            await unifiedReply(msg);
                            recordContextTurn('Não consegui identificar a música que você está ouvindo agora.');
                            savePromptToHistory(prompt, userTag, userId, `[TOOL: GET_CURRENT_MUSIC - FAIL:${musicInfo.reason}]`, interaction);
                            return;
                        }
                        const infoEmbed = new EmbedBuilder()
                            .setColor(0x1DB954)
                            .setTitle(`${musicInfo.platformEmoji} Música Identificada`)
                            .setDescription(`**${musicInfo.title}**\n🎤 ${musicInfo.artist}${musicInfo.album ? `\n💿 ${musicInfo.album}` : ''}`)
                            .addFields({ name: 'Plataforma', value: musicInfo.platformLabel, inline: true })
                            .setFooter({ text: 'Yui Music' })
                            .setTimestamp();
                        if (musicInfo.coverUrl) infoEmbed.setThumbnail(musicInfo.coverUrl);
                        const musicUserId = userId;
                        if (!canBypass(musicUserId) && isUserBusy(musicUserId)) {
                            await unifiedReply(busyMessage(userId));
                            return;
                        }
                        lockUser(musicUserId);
                        try {
                            const keepEmbed = config.keepMusicEmbed !== false;
                            const downloadingEmbed = EmbedBuilder.from(infoEmbed);
                            if (keepEmbed) {
                                downloadingEmbed.addFields({ name: 'Status', value: '⏳ Baixando música, aguarde...', inline: true });
                            }
                            await unifiedReply(null, [], [], [downloadingEmbed]);
                            const musicResult = await handleMusicSearchAndDownload(
                                musicInfo.searchQuery,
                                null,
                                { user: interaction.user, userId, userTag, guild: interaction.guild, infoEmbed: keepEmbed ? infoEmbed : null, forceDownload: true }
                            );
                            if (musicResult.error) {
                                await unifiedReply(`❌ ${musicResult.error}`);
                            } else if (musicResult.isAmbiguous) {
                                setContextLine('Mostrei opções de músicas para você escolher.');
                                const noMatchEmbed = EmbedBuilder.from(infoEmbed)
                                    .spliceFields(0, 25)
                                    .addFields(
                                        { name: 'Plataforma', value: musicInfo.platformLabel, inline: true },
                                        { name: 'Aviso', value: '⚠️ Não encontrei um arquivo compatível. Escolha abaixo:', inline: false }
                                    );
                                await unifiedReply(musicResult.textList, [], musicResult.components, [noMatchEmbed]);
                            } else if (musicResult.success) {
                                setContextLine('Baixei a música que você está ouvindo e enviei o arquivo.');
                                // O cartão que acompanha o MP3 não indica a origem (o campo "Plataforma" saiu daqui; V-1): só a faixa identificada.
                                const finalEmbed = EmbedBuilder.from(infoEmbed).spliceFields(0, 25);
                                if (musicResult.lowConfidence) {
                                    finalEmbed.addFields({ name: 'Aviso', value: '⚠️ Correspondência baixa — pode não ser o arquivo exato.', inline: false });
                                }
                                // Plano B (YouTube): musicDeliveryText troca a frase pelo aviso do plano B; sem plano B, a frase de sempre.
                                const deliveredText = musicDeliveryText(musicResult, `✅ \`${musicLabel(musicResult.track)}\``);
                                if (keepEmbed) {
                                    await unifiedReply(deliveredText, [musicResult.attachment], [], [finalEmbed]);
                                } else {
                                    await unifiedReply(deliveredText, [musicResult.attachment]);
                                }
                                await explainTooLargeUpload();
                                if (typeof musicResult.cleanup === 'function') musicResult.cleanup();
                            }
                        } catch (err) {
                            logger.warn(`[GetCurrentMusic] Erro: ${scrubLogText(err?.message, 150)}`);
                            await unifiedReply(`❌ ${getMediaUserMessage(err, 'Não consegui baixar a música agora. Tente de novo em instantes.')}`);
                        } finally {
                            unlockUser(musicUserId);
                        }
                        recordContextTurn('O download da música falhou.');
                        savePromptToHistory(prompt, userTag, userId, `[TOOL: GET_CURRENT_MUSIC - ${musicInfo.title}]`, interaction);
                        return;
                    }
                    if (toolData.tool === 'search_and_download_music') {
                        const musicUserId = userId;
                        if (!canBypass(musicUserId) && isUserBusy(musicUserId)) {
                            await unifiedReply(busyMessage(userId));
                            return;
                        }
                        lockUser(musicUserId);
                        try {
                            const musicEmbed = new EmbedBuilder()
                                .setColor(0x9B59B6)
                                .setTitle('🎵 Buscando Música')
                                .setDescription(`Buscando no catalogo de musicas...\n\n🧠 **Pensamento da IA:**\n> *${toolData.thought || 'Pesquisando faixa de música'}*`)
                                .setFooter({ text: 'Sistema de Áudio' });
                            await unifiedReply(null, [], [], [musicEmbed]);

                            const musicResult = await handleMusicSearchAndDownload(
                                toolData.args.query,
                                toolData.args.selected_index,
                                { user: interaction.user, userId, userTag, guild: interaction.guild }
                            );

                            if (musicResult.error) {
                                await unifiedReply(`❌ ${musicResult.error}`);
                            } else if (musicResult.isAmbiguous) {
                                setContextLine('Mostrei opções de músicas para você escolher.');
                                await unifiedReply(musicResult.textList, [], musicResult.components, [musicResult.embed]);
                            } else if (musicResult.success) {
                                setContextLine('Baixei a música pedida e enviei o arquivo.');
                                await unifiedReply(musicDeliveryText(musicResult, `✅ Música: \`${musicLabel(musicResult.track)}\``), [musicResult.attachment]);
                                await explainTooLargeUpload();
                                if (typeof musicResult.cleanup === 'function') {
                                    musicResult.cleanup();
                                }
                            }
                        } catch (musicError) {
                            logger.warn(`[SearchAndDownloadMusic] Erro: ${scrubLogText(musicError?.message, 150)}`);
                            await unifiedReply(`❌ ${getMediaUserMessage(musicError, 'Não consegui processar a música agora. Tente de novo em instantes.')}`);
                        } finally {
                            unlockUser(musicUserId);
                        }
                        recordContextTurn('O download da música falhou.');
                        savePromptToHistory(prompt, userTag, userId, `[TOOL: SEARCH_AND_DOWNLOAD_MUSIC]`, interaction);
                        return;
                    }
                    if (toolData.tool === 'download_video') {
                        const videoUserId = userId;
                        if (!canBypass(videoUserId) && isUserBusy(videoUserId)) {
                            await unifiedReply(busyMessage(userId));
                            return;
                        }
                        lockUser(videoUserId);
                        let videoData = null;
                        // Vídeo grande demais fica guardado para o botão "Tentar Compressão" (15 min): nesse caso o arquivo NÃO pode ser apagado agora.
                        let storedVideoId = null;
                        try {
                            if (type === 'mention' && interaction.suppressEmbeds) {
                                try { await interaction.suppressEmbeds(true); } catch (e) {}
                            }
                            const videoEmbed = new EmbedBuilder()
                                .setColor(0x7C3AED)
                                .setTitle('🎬 Executando Ação')
                                .setDescription(`A Yui está baixando o vídeo solicitado.\n\n🧠 **Pensamento da IA:**\n> *${toolData.thought || 'Detectado link de vídeo'}*`)
                                .setFooter({ text: 'Yui Media • Tool Use: download_video' });
                            await unifiedReply(null, [], [], [videoEmbed]);
                            videoData = await downloadVideo(toolData.args.url, { source: 'MCP', userId, userTag, guildName: interaction.guild?.name || 'DM' });
                            const guild = interaction.guild || interaction?.guild;
                            // Limite de envio pelo helper único (10 MB sem boost, com folga de 5%), no lugar dos 25 MB fixos que o Discord recusava (TG-02).
                            const verdict = videoUploadVerdict(guild, videoData.fileSize);
                            if (verdict.fits) {
                                const displayFileName = sanitizeFilenameForDiscord(videoData.metadata.title || 'video');
                                const attachment = new AttachmentBuilder(videoData.filePath, { name: `${displayFileName}.mp4` });
                                const showDetails = toolData.args.include_description === true || toolData.args.descricao === true;
                                await unifiedReply(formatVideoSuccessMessage(videoData, showDetails), [attachment]);
                                await explainTooLargeUpload();
                                setContextLine('Baixei o vídeo do link pedido e enviei o arquivo.');
                            } else {
                                const fileId = storeVideoForCompression(videoData.filePath);
                                storedVideoId = fileId;
                                registrarDonoDoVideo(fileId, userId, { aoExpirar: (id) => { removePendingVideo(id); cleanupDownload(videoData); } }); // só quem pediu usa o botão; vale por 15 min
                                const compressEmbed = new EmbedBuilder()
                                    .setColor(0xF59E0B)
                                    .setTitle('📦 Vídeo Grande Demais')
                                    .setDescription(`O vídeo **${clampText(codeSafe(videoData.metadata.title), 200)}** tem **${verdict.sizeText}**, mas o limite deste servidor é **${verdict.limitText}**.\n\nClique no botão abaixo para tentar comprimir o vídeo automaticamente.\n\n⏰ *O botão vale por 15 minutos, só para quem pediu o vídeo.*`)
                                    .setFooter({ text: 'Yui Media • by oBraga' })
                                    .setTimestamp();
                                const row = new ActionRowBuilder().addComponents(
                                    new ButtonBuilder().setCustomId(`compress_video_${fileId}`).setLabel('🔄 Tentar Compressão').setStyle(ButtonStyle.Primary)
                                );
                                const payload = { content: '', embeds: [compressEmbed], components: [row] };
                                await entregarPayload(payload);
                                setContextLine('O vídeo passou do limite de tamanho do servidor; ofereci tentar comprimir.');
                            }
                        } catch (videoError) {
                            // O botão de compressão nunca chegou a aparecer: solta o arquivo guardado (a limpeza geral roda no finally).
                            if (storedVideoId) {
                                removePendingVideo(storedVideoId);
                                esquecerDonoDoVideo(storedVideoId);
                                storedVideoId = null;
                            }
                            logger.warn(`[DownloadVideo] Erro (código: ${videoError?.code || 'n/d'}): ${scrubLogText(videoError?.message, 150)}`);
                            await unifiedReply(`❌ ${getMediaUserMessage(videoError, 'Não consegui baixar o vídeo agora. Tente de novo em instantes.')}`);
                        } finally {
                            unlockUser(videoUserId);
                            // Apaga o arquivo e a subpasta temporária do pedido (já enviado ou com erro); o que o botão de compressão ainda vai usar fica.
                            if (!storedVideoId) cleanupDownload(videoData);
                        }
                        recordContextTurn('O download do vídeo falhou.');
                        savePromptToHistory(prompt, userTag, userId, `[TOOL: DOWNLOAD_VIDEO]`, interaction);
                        return;
                    }
                    if (toolData.tool === 'search_game') {
                        const gameName = toolData.args.game_name;
                        const direct = toolData.args.direct === true;
                        const provider = toolData.args.provider || 'any';
                        const gameEmbed = new EmbedBuilder()
                            .setColor(0x7C3AED)
                            .setTitle('🎮 Executando Ação')
                            .setDescription(`Buscando arquivo de download do jogo: **${gameName}**\n\n🧠 **Pensamento da IA:**\n> *${toolData.thought || 'Buscando torrent'}*`)
                            .setFooter({ text: 'Yui Game Search • Tool Use: search_game' });
                        await unifiedReply(null, [], [], [gameEmbed]);
                        const results = await searchGames(gameName, provider);
                        addToolExchangeToHistory(channelId, ownText, 'Busquei o jogo pedido nas fontes de download.');
                        
                        if (results.length > 0) {
                            const queryNorm = normalizeString(gameName);
                            const firstTitleNorm = normalizeString(results[0].title);
                            const isExactMatch = firstTitleNorm.includes(queryNorm) && (results.length === 1 || firstTitleNorm === queryNorm || firstTitleNorm.startsWith(queryNorm));
                            
                            if (direct && isExactMatch) {
                                const bestGame = results[0];
                                const torrentInfo = await getTorrentOrMagnet(bestGame);
                                const attachment = new AttachmentBuilder(torrentInfo.buffer, { name: torrentInfo.fileName });
                                const gameEmbed = new EmbedBuilder()
                                    .setTitle(`🚀 Download: ${clampText(String(bestGame.title ?? ''), 235)}`)
                                    .setDescription(`> *${toolData.thought}*\n\n${torrentInfo.message}`)
                                    .setColor(torrentInfo.color)
                                    .addFields({ name: '🔗 Magnet Link (Backup)', value: `\`\`\`${clampText(String(bestGame.magnet ?? ''), 1000)}\`\`\`` })
                                    .setFooter({ text: 'Yui Torrent Search • by oBraga' });
                                const payload = { content: '', embeds: [gameEmbed], files: [attachment], components: [] };
                                await entregarPayload(payload);
                                recordContextTurn('Busquei o jogo pedido e enviei o arquivo de download.');
                                savePromptToHistory(prompt, userTag, userId, `[TOOL: SEARCH_GAME - ${gameName}]`, interaction);
                                return;
                            } else {
                                const pageSize = 5;
                                const totalPages = Math.ceil(results.length / pageSize);
                                let currentPage = 0;
                                
                                const renderMcpPage = (page) => {
                                    const startIndex = page * pageSize;
                                    const endIndex = Math.min(startIndex + pageSize, results.length);
                                    const pageItems = results.slice(startIndex, endIndex);
                                    
                                    let titleText = `🔎 Resultados para: "${gameName}" (Página ${page + 1}/${totalPages})`;
                                    if (direct) {
                                        titleText = `❌ Não encontrei o jogo exato para: "${gameName}", mas aqui estão opções semelhantes (Página ${page + 1}/${totalPages})`;
                                    }
                                    
                                    let description = 'Selecione uma das opções no menu abaixo para receber o arquivo de download.\n\n';
                                    pageItems.forEach((game, index) => {
                                        const date = new Date(game.uploadDate).toLocaleDateString('pt-BR');
                                        const safeTitle = clampText(String(game.title ?? ''), 70);
                                        const displayIndex = startIndex + index + 1;
                                        description += `**#${displayIndex}** ${game.emoji} **${safeTitle}**\n`;
                                        description += `\`📦 ${game.fileSize}\`  •  \`📅 ${date}\`  •  \`${game.provider}\`\n\n`;
                                    });
                                    
                                    const embed = new EmbedBuilder()
                                        .setTitle(clampText(titleText, 256))
                                        .setDescription(description)
                                        .setColor(0x7C3AED)
                                        .setFooter({ text: 'Yui Torrent Search • by oBraga' });
                                    
                                    const components = createPaginationComponents(page, totalPages, pageItems, startIndex);
                                    return { embeds: [embed], components };
                                };
                                
                                const initialPayload = renderMcpPage(currentPage);
                                const responseMsg = await unifiedReply('', [], initialPayload.components, initialPayload.embeds);
                                
                                if (responseMsg) {
                                    const collector = responseMsg.createMessageComponentCollector({
                                        time: 120000
                                    });
                                    
                                    collector.on('collect', async i => { try {
                                        if (i.user.id !== userId) {
                                            return i.reply({ content: '❌ Faça sua própria busca por texto.', ephemeral: true });
                                        }
                                        
                                        if (i.customId === 'game_prev') {
                                            currentPage--;
                                            await i.update(renderMcpPage(currentPage));
                                        } else if (i.customId === 'game_next') {
                                            currentPage++;
                                            await i.update(renderMcpPage(currentPage));
                                        } else if (i.customId === 'select_game') {
                                            await i.update({ content: '🔄 **Processando...** Buscando arquivo...', components: [], embeds: [] });
                                            const selectedIndex = parseInt(i.values[0]);
                                            const selectedGame = results[selectedIndex];
                                            console.log(`[LOG] Seleção Game (MCP): ${selectedGame.title} | Usuário: ${i.user.tag} (${i.user.id})`);
                                            
                                            const result = await getTorrentOrMagnet(selectedGame);
                                            const attachment = new AttachmentBuilder(result.buffer, { name: result.fileName });
                                            const successEmbed = new EmbedBuilder()
                                                .setTitle(`🚀 Download Pronto: ${clampText(String(selectedGame.title ?? ''), 235)}`)
                                                .setDescription(result.message)
                                                .setColor(result.color)
                                                .addFields({ name: '🔗 Magnet Link (Backup)', value: `\`\`\`${clampText(String(selectedGame.magnet ?? ''), 1000)}\`\`\`` })
                                                .setFooter({ text: 'Yui Torrent Search • by oBraga' });
                                                
                                            await i.editReply({ content: '', embeds: [successEmbed], files: [attachment] });
                                            collector.stop();
                                        }
                                    } catch (err) { // sem isto a mensagem ficava em "Processando..." e a pessoa sem resposta
                                        logger.warn(`[SearchGame] Falha ao atender o botão: ${scrubLogText(err?.message, 150)}`);
                                        const aviso = '❌ Não consegui buscar esse jogo agora. Faça a busca de novo em instantes.';
                                        try {
                                            if (i.deferred || i.replied) await i.editReply({ content: aviso, embeds: [], components: [] });
                                            else await i.reply({ content: aviso, ephemeral: true });
                                        } catch { /* a interação já não aceita resposta */ }
                                    } });
                                    
                                    collector.on('end', (collected, reason) => {
                                        if (reason === 'time') {
                                            responseMsg.delete().catch(() => {});
                                        }
                                    });
                                }
                                recordContextTurn('Busquei o jogo pedido e mostrei uma lista de opções para escolher.');
                                savePromptToHistory(prompt, userTag, userId, `[TOOL: SEARCH_GAME - ${gameName}]`, interaction);
                                return;
                            }
                        } else {
                            processedResponse = `❌ Não encontrei "${gameName}" nas fontes (FitGirl/DODI). Tente novamente com outro nome (lembre-se que é apenas jogos de PC)`;
                        }
                    }
                    if (toolData.tool === 'show_bot_menu' || toolData.tool === 'get_help') {
                        try {
                            let payload;
                            if (toolData.args && toolData.args.context) {
                                const ctx = toolData.args.context;
                                if (ctx === 'sobre') payload = buildHelpCreatorPayload();
                                else if (ctx === 'regras') payload = buildHelpRulesPayload();
                                else if (ctx === 'comandos' || ctx === 'geral') payload = buildHelpCommandListPayload();
                            }
                            if (!payload) payload = buildHelpHomePayload();
                            await unifiedReply('', [], payload.components, payload.embeds);
                            savePromptToHistory(prompt, userTag, userId, `[TOOL: GET_HELP]`, interaction);
                            return;
                        } catch (err) {
                            processedResponse = `❌ Erro ao abrir ajuda: ${err.message}`;
                        }
                    }
                }
                if (toolData.tool === 'join_voice_call') {
                    const member = interaction.member;
                    const textChannel = interaction.channel;
                    if (!member) {
                        await unifiedReply('⚠️ Não foi possível identificar seu usuário para entrar no canal de voz.');
                        return;
                    }
                    await joinVoiceCall(member, textChannel, unifiedReply);
                    savePromptToHistory(prompt, userTag, userId, `[TOOL: JOIN_VOICE_CALL]`, interaction);
                    return;
                }
                if (toolData.tool === 'leave_voice_call') {
                    const guildId = interaction.guildId;
                    const textChannel = interaction.channel;
                    if (!guildId) {
                        await unifiedReply('⚠️ Este comando só pode ser usado dentro de um servidor.');
                        return;
                    }
                    await leaveVoiceCall(guildId, textChannel, unifiedReply);
                    savePromptToHistory(prompt, userTag, userId, `[TOOL: LEAVE_VOICE_CALL]`, interaction);
                    return;
                }
                // Ferramentas HÍBRIDAS (o modelo escolhe, o CÓDIGO executa): só consultas e lembretes da PRÓPRIA pessoa. O resultado sai do código,
                // no chat. Mesmo caminho das regras por código (Porta G, Porta T): limites, escopo por pessoa e recusa de alvo de terceiros valem aqui.
                if (toolData.tool === 'gta_online') {
                    const kindMap = { semanal: 'weekly', diario: 'daily', noticias: 'news' };
                    const gtaKind = kindMap[String(toolData.args?.tipo ?? '').toLowerCase()] || 'weekly';
                    const gtaToolAnswer = await composeGtaAnswer({ kind: gtaKind, question: ownText || prompt, channelId, guildId, userId, sensitive: sensitiveChat, coreCtx, voz: isVoice });
                    await unifiedReply(gtaToolAnswer || 'Não consegui buscar isso do GTA Online agora. Tenta de novo daqui a pouco.');
                    recordContextTurn('Consultei o GTA Online e mostrei o resultado.');
                    savePromptToHistory(prompt, userTag, userId, `[TOOL: GTA_ONLINE - "${gtaKind}"]`, interaction);
                    return;
                }
                if (toolData.tool === 'listar_lembretes') {
                    // Com o cérebro separado os lembretes vêm do cérebro (dono do lembretes.json); fora do ar, o aviso no lugar da lista.
                    let remListText;
                    try {
                        remListText = formatReminderList(isRemindersRemote() ? await listRemindersFor(userId, { isOwner: isOwnerId(userId) }) : scopedReminderStore(getReminderStore(), userId, isOwnerId(userId)).list(), new Date(), null);
                    } catch (remErr) {
                        if (remErr?.code !== 'REMINDERS_UNAVAILABLE') throw remErr;
                        remListText = remErr.message;
                    }
                    await unifiedReply(remListText);
                    savePromptToHistory(prompt, userTag, userId, `[TOOL: LISTAR_LEMBRETES]`, interaction);
                    return;
                }
                if (toolData.tool === 'criar_lembrete') {
                    // Só para quem pediu: menções e @ somem do que o modelo mandou (nada de lembrar OUTRA pessoa por esta via).
                    // Âncora na frase da PESSOA ("um dia antes da feira às 19h"): o código exige referencia + relacao, calcula o instante e só grava se bater com o
                    // `quando` do modelo; senão pergunta (nada é gravado). O pedido é a fala do próprio autor, nunca os args que o modelo mandou.
                    const remPedido = typeof options?.searchPrompt === 'string' ? options.searchPrompt : '';
                    const remAncora = prepararCriarLembrete({ pedido: remPedido, args: toolData.args, userId });
                    // AGENDA PRIMEIRO: na DM do dono, com a escrita no Google ligada, o lembrete fica para quem PEDIU lembrete ("me lembra", "me avisa"). O resto que a IA
                    // mandou para cá é compromisso e vai para a Agenda do Google (avisa no celular), com a confirmação de sempre.
                    let remAgenda = false;
                    if (remPedido && !guildId && !options.guildId && isOwnerId(userId) && String(process.env.YUI_GOOGLE_ESCRITA ?? '').trim().toLowerCase() === 'ativo') {
                        const { falaDeAgenda, pedeLembrete } = await import('../integrations/google/pedidoDeAgenda.js');
                        remAgenda = falaDeAgenda(remPedido) || !pedeLembrete(remPedido);
                    }
                    const remAsk = remAncora.ok ? reminderTextFromTool(remAncora.args, { agenda: remAgenda }) : null;
                    let remText = remAncora.ok ? 'Não entendi o horário nem o assunto. Diga, por exemplo: “me lembra amanhã às 9h de pagar a conta”.' : remAncora.text;
                    if (remAsk) {
                        const remRes = await routeReminders({ text: remAsk, userId, guildId: interaction?.guild?.id ?? interaction?.guildId ?? null, channelId: interaction?.channelId ?? interaction?.channel?.id ?? null, authorName: interaction?.author?.username || interaction?.user?.username || '', deModelo: true }, {});
                        remText = remRes.handled ? remRes.text : 'Não entendi o horário. Diga, por exemplo: “me lembra daqui 10 minutos de ...” ou “me lembra amanhã às 9h de ...”.';
                    }
                    await unifiedReply(remText);
                    savePromptToHistory(prompt, userTag, userId, `[TOOL: CRIAR_LEMBRETE]`, interaction);
                    return;
                }
                if (toolData.tool === 'generate_reply') {
                    let content = toolData.args ? (toolData.args.content || toolData.args.text || toolData.args.reply || toolData.args.response || toolData.args.message || toolData.args.resposta || toolData.args.mensagem) : null;
                    if (!content && typeof toolData.content === 'string') content = toolData.content;
                    if (!content && typeof toolData.response === 'string') content = toolData.response;
                    if (!content && typeof toolData.text === 'string') content = toolData.text;
                    if (!content && typeof toolData.reply === 'string') content = toolData.reply;
                    if (!content && typeof toolData.args === 'string') content = toolData.args;
                    if (!content && toolData.thought) content = toolData.thought;
                    // O conteúdo pode ter vindo como lista, objeto ou número: vira texto (antes um objeto dava TypeError no .replace e o usuário via "tive um erro").
                    content = coerceReplyContent(content);
                    if (!content) content = "⚠️ Não foi possível extrair a mensagem.";
                    const hallucinatedFooterRegex = /\n-# Modelo: .*$/;
                    if (hallucinatedFooterRegex.test(content)) {
                        content = content.replace(hallucinatedFooterRegex, '');
                    }
                    processedResponse = content;
                    if (modelFooter) {
                        processedResponse += `${modelFooter} | ⏱️ ${duration}`;
                    } else {
                        processedResponse += `\n-# ⏱️ ${duration}`;
                    }
                    // Sair da call por aqui só vale com a ferramenta leave_voice_call LIBERADA no servidor (desligada por padrão) e fora de pedido
                    // de voz sem ferramentas: o modelo respondeu "generate_reply" e o texto do pedido não pode contornar o interruptor.
                    if (/yui.*\b(saia|sai|desconecta)\s+(da|do)?\s*(call|voz)\b/i.test(prompt)) {
                        if (interaction.guildId && !isToolDisabled(interaction.guildId, 'leave_voice_call') && !voiceToolBlocked('leave_voice_call', options) && !voiceToolBlockedPorAudiencia('leave_voice_call', options)) {
                            await leaveVoiceCall(interaction.guildId, interaction.channel);
                        }
                    }
                    logger.info(`[MCP CHAT] Resposta gerada via ferramenta generate_reply (${processedResponse.length} caracteres)`);
                }
                if (toolData.tool === 'search_web' && researchCfg.enabled && isVoice) {
                    // Voz NUNCA pesquisa, nem com YUI_VOICE_TOOLS=true (a fala de terceiros na call viraria consulta a buscadores): recusa honesta.
                    processedResponse = VOICE_REFUSAL;
                    researchHandled = true;
                    logger.info('[Pesquisa] search_web por voz: recusado (voz não pesquisa)');
                } else if (toolData.tool === 'search_web' && researchCfg.enabled && !directToYui) {
                    // Conversa espontânea (chatter): ninguém chamou a Yui, então nada de pesquisa nem de cota gasta por quem só falou no canal. Pede a resposta final sem
                    // ferramentas; a guarda final ainda confere o texto (searchSkipped).
                    logger.info('[Pesquisa] search_web em conversa espontânea: sem pesquisa e sem cota; pedindo a resposta final');
                    searchSkipped = true;
                    processedResponse = (await askFinalAnswer()) || SPONTANEOUS_NO_SEARCH_TEXT;
                } else if (toolData.tool === 'search_web' && researchCfg.enabled) {
                    // AGENTE DE PESQUISA (Porta B): o modelo chamou search_web. O código faz o resto e SEMPRE entrega uma resposta (síntese, resumo com links ou o
                    // motivo). A conversa privada só abre pelo YUI_PRIVATE_SEARCH e só em pedido EXPLÍCITO (webSearchGate); a recusa é imediata, sem progresso nem busca.
                    // Com a pesquisa DIRETA (YUI_PRIVATE_SEARCH_DIRETA + quem pede) o verbo "pesquise" não é exigido: basta o assunto na própria mensagem (privateDirectDecision).
                    const directAsk = privateChat && privateDirectAllowed(researchCfg, { isOwner: isOwnerId(userId) })
                        ? privateDirectDecision(ownQuestion, { direct: directToYui, voice: isVoice, radioMode: options.radioMode === true, disableTools: options.disableTools === true, thirdPartyPrompt: options.thirdPartyPrompt === true })
                        : null;
                    const searchGate = webSearchGate({ sensitive: privateChat, privateMode: researchCfg.privateSearch, isOwner: isOwnerId(userId), explicit: explicitReq.explicit || directAsk?.direct === true });
                    const wantedQuery = typeof toolData.args?.query === 'string' ? toolData.args.query.trim() : '';
                    if (!searchGate.allowed && directAsk?.reason === 'no_subject' && searchGate.reason === 'private-needs-explicit') {
                        // Pesquisa direta ligada e a mensagem sem assunto próprio ("e o João?", "e sobre o Yaris?"): quem quis pesquisar foi o MODELO, não a pessoa.
                        // Responde sem pesquisar (a conversa já diz do que se fala); o texto que pede o assunto só se essa resposta falhar (03/12, teste do Braga:
                        // "e sobre o Yaris?" recebeu "Não entendi o que pesquisar"). A guarda final ainda confere o texto (searchSkipped).
                        logger.info('[Pesquisa] search_web na conversa privada sem assunto na fala: sem pesquisa; pedindo a resposta final');
                        const semPesquisa = await askFinalAnswer();
                        if (semPesquisa) {
                            searchSkipped = true;
                            processedResponse = semPesquisa;
                        } else {
                            processedResponse = researchFailureMessage('no_query');
                        }
                    } else if (!searchGate.allowed) {
                        processedResponse = searchGate.message || SENSITIVE_SEARCH_REFUSAL;
                    } else if (!searchGate.private && !wantedQuery) {
                        processedResponse = NEED_TOPIC_REPLY; // sem assunto nem no pedido: pergunta, em vez de pesquisar "undefined"
                    } else {
                        // Cérebro separado (etapa 6): a pesquisa inteira roda no cérebro (researchForQueue); aqui fica o progresso e a entrega.
                        const found = await researchForQueue({
                            question: ownQuestion || wantedQuery, query: wantedQuery, userId, sensitive: privateChat,
                            channelId, guildId: options.guildId || guildId, progress: researchProgress
                        });
                        processedResponse = found.text;
                        researchHandled = true;
                        webSearchUsed = true;
                        researchHistoryLine = found.historyLine;
                        researchPrivate = found.private === true;
                    }
                } else if (toolData.tool === 'search_web') {
                    // YUI_RESEARCH_ENABLED=false (chave mestra): o ramo ANTIGO de search_web, exatamente como era antes do agente.
                    const query = toolData.args.query;
                    const searchGate = webSearchGate({ sensitive: sensitiveChat });
                    if (!searchGate.allowed) {
                        // Conversa privada: a consulta sairia para buscadores de terceiros. Não pesquisa (e não mostra o embed).
                        processedResponse = searchGate.message;
                    } else {
                        const searchEmbed = new EmbedBuilder()
                            .setColor(0x7C3AED)
                            .setTitle('🔎 Executando Ação')
                            .setDescription(`Pesquisando na web por: **"${query}"**\n\n🧠 **Pensamento da IA:**\n> *${toolData.thought || 'Buscando informações'}*`)
                            .setFooter({ text: 'Yui Search • Tool Use: search_web' });
                        await unifiedReply(null, [], [], [searchEmbed]);
                        const remoteResearch = currentContext();
                        if (isRemoteTurn(remoteResearch)) {
                            // Cérebro separado (etapa 6): o ramo antigo também roda no cérebro (busca rápida, leitura e resposta com a web).
                            noteProcessando('pesquisando');
                            const found = await remoteResearch.research({ antigo: true, query: String(query ?? ''), prompt, question: ownQuestion, voz: voiceSpeak });
                            webSearchUsed = found.usedSearch === true;
                            processedResponse = found.text;
                        } else {
                        const search = await performWebSearch(query, { userId, sensitive: sensitiveChat });
                        if (search.context) {
                            // O resultado da web é dado não confiável: entra cercado pela marca e a chamada não tem ferramentas.
                            webSearchUsed = true;
                            const contextPrompt = buildSearchToolPrompt({ results: search.context, userPrompt: prompt });
                            processedResponse = await generateResponse(contextPrompt, channelId, { allowSearch: false, disableTools: true, guildId, userId, sensitive: sensitiveChat, voice: voiceSpeak });
                            processedResponse += `\n-# 🔎 Search`;
                        } else if (search.message) {
                            processedResponse = search.message;
                        } else {
                            processedResponse = `❌ Não encontrei nada relevante sobre "${query}" na busca rápida.`;
                        }
                        }
                    }
                }
                if (toolData.tool === 'check_steam') {
                    const query = toolData.args.game;
                    const steamSearchEmbed = new EmbedBuilder()
                        .setColor(0x7C3AED)
                        .setTitle('🎮 Executando Ação')
                        .setDescription(`Consultando dados sobre **"${query}"** na Steam\n\n🧠 **Pensamento da IA:**\n> *${toolData.thought || 'Consultando a Steam'}*`)
                        .setFooter({ text: 'Yui Steam • Tool Use: check_steam' });
                    await unifiedReply(null, [], [], [steamSearchEmbed]);
                    const steamInfo = await getSteamGameInfo(query);
                    
                    if (steamInfo.error) {
                        processedResponse = steamInfo.error;
                    } else {
                        let finalDesc = steamInfo.description || "Sem sinopse válida.";
                        finalDesc = clampText(finalDesc, 3900);
                        
                        const steamEmbed = new EmbedBuilder()
                                                            .setColor(0x7C3AED)
                            .setTitle(clampText(steamInfo.name, 256))
                            .setURL(steamInfo.url)
                            .setDescription(finalDesc)
                            .addFields(
                                { name: 'Preço', value: steamInfo.discount > 0 ? `~~${steamInfo.originalPrice}~~ **${steamInfo.price}** (-${steamInfo.discount}%)` : steamInfo.price, inline: true },
                                { name: 'Lançamento', value: steamInfo.releaseDate, inline: true },
                                { name: 'Desenvolvedor', value: clampText(steamInfo.developers, 1000), inline: true }
                            )
                            .setFooter({ text: 'Fonte: Loja da Steam • Yui • by oBraga' })
                            .setTimestamp();
                            
                        if (steamInfo.headerImage) {
                            steamEmbed.setImage(steamInfo.headerImage);
                        }
                        if (steamInfo.metacritic) {
                            steamEmbed.addFields({ name: 'Metacritic', value: `${steamInfo.metacritic}/100 🌟`, inline: true });
                        }
                        
                        let yuiComment = `Ok, puxei as informações sobre **${steamInfo.name}** pra você! Está custando ${steamInfo.price}.`;
                        
                        try {
                            const commentPrompt = `Eu acabei de consultar o jogo "${steamInfo.name}" na Steam. O preço atual é ${steamInfo.price} e o lançamento foi em ${steamInfo.releaseDate}. Faça um comentário CURTO (máximo 15 palavras) e bem casual sobre isso, colocando o valor na resposta, na sua personalidade de forma natural. (NÃO gere json nem responda pedindo, apenas diga a fala natural).`;
                            const rawComment = await generateResponse(commentPrompt, channelId, { allowSearch: false, disableTools: true, guildId, sensitive: sensitiveChat, isInternalComment: true, ...(audCtl ? { noHistory: true } : {}) });
                            if (rawComment && !isSystemReply(rawComment)) {
                                let cleanData = rawComment.replace(/\n-# .*$/gm, '').trim();
                                const jsonMatch = cleanData.match(/\{[\s\S]*\}/);
                                if (jsonMatch) {
                                    try {
                                        const parsed = JSON.parse(jsonMatch[0]);
                                        cleanData = parsed.response || parsed.content || parsed.text || parsed.reply || parsed.resposta || parsed.mensagem || (Object.keys(parsed).length === 1 ? Object.values(parsed)[0] : cleanData);
                                    } catch (e) {}
                                }
                                yuiComment = cleanData;
                            }
                        } catch (e) {
                            console.warn('Erro ao gerar comentario steam', e.message);
                        }

                        const payload = { content: commentText(yuiComment), embeds: [steamEmbed], files: [], allowedMentions: NO_MENTIONS };
                        if (!(await entregarResultadoDeFerramenta(payload))) return;
                        
                        addToolExchangeToHistory(channelId, ownText, `[Consulta Steam: ${steamInfo.name}] ${commentText(yuiComment)}`);
                        recordContextTurn('Consultei a Steam e mostrei os dados do jogo pedido.');
                        savePromptToHistory(prompt, userTag, userId, `[TOOL: CHECK_STEAM - "${steamInfo.name}"]`, interaction);
                        return;
                    }
                }
                if (toolData.tool === 'convert_currency') {
                    const { amount, from, to } = toolData.args;
                    const currencyEmbed = new EmbedBuilder()
                        .setColor(0x7C3AED)
                        .setTitle('💱 Executando Ação')
                        .setDescription(`Convertendo **${amount} ${from}** para **${to}**\n\n🧠 **Pensamento da IA:**\n> *${toolData.thought || 'Consultando câmbio'}*`)
                        .setFooter({ text: 'Yui Finance • Tool Use: convert_currency' });
                    await unifiedReply(null, [], [], [currencyEmbed]);
                    const convInfo = await convertCurrency(amount, from, to);
                    
                    if (convInfo.error) {
                        processedResponse = convInfo.error;
                    } else {
                        const amountFormatted = Number(convInfo.amount).toLocaleString('pt-BR');
                        const resultFormatted = Number(convInfo.result).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                        const rateFormatted = Number(convInfo.rate).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
                        const convEmbed = new EmbedBuilder()
                            .setColor(0x10B981)
                            .setTitle(`Conversão de Moedas: ${convInfo.name}`)
                            .setDescription(`**${amountFormatted} ${convInfo.from}** equivale a **${resultFormatted} ${convInfo.to}**`)
                            .addFields(
                                { name: 'Cotação (' + convInfo.from + ')', value: `1 ${convInfo.from} = ${rateFormatted} ${convInfo.to}`, inline: true },
                                { name: 'Última Atualização', value: convInfo.lastUpdate || 'Desconhecida', inline: true }
                            )
                            .setFooter({ text: 'Fonte: AwesomeAPI • Yui • by oBraga' })
                            .setTimestamp();
                            
                        let yuiComment = `Pronto! Deu **${resultFormatted} ${convInfo.to}** na cotação atual.`;
                        
                        try {
                            const commentPrompt = `Eu acabei de converter ${convInfo.amount} ${convInfo.from} para ${convInfo.to}. O resultado foi ${resultFormatted}. Faça um comentário CURTO (máximo 15 palavras) e bem casual sobre isso, na sua personalidade. (NÃO gere json nem responda pedindo, apenas diga a fala natural).`;
                            const rawComment = await generateResponse(commentPrompt, channelId, { allowSearch: false, disableTools: true, guildId, sensitive: sensitiveChat, isInternalComment: true, ...(audCtl ? { noHistory: true } : {}) });
                            if (rawComment && !isSystemReply(rawComment)) {
                                let cleanData = rawComment.replace(/\n-# .*$/gm, '').trim();
                                const jsonMatch = cleanData.match(/\{[\s\S]*\}/);
                                if (jsonMatch) {
                                    try {
                                        const parsed = JSON.parse(jsonMatch[0]);
                                        cleanData = parsed.response || parsed.content || parsed.text || parsed.reply || parsed.resposta || parsed.mensagem || (Object.keys(parsed).length === 1 ? Object.values(parsed)[0] : cleanData);
                                    } catch (e) {}
                                }
                                yuiComment = cleanData;
                            }
                        } catch (e) {
                            console.warn('Erro ao gerar comentario currency', e.message);
                        }

                        const payload = { content: commentText(yuiComment), embeds: [convEmbed], files: [], allowedMentions: NO_MENTIONS };
                        if (!(await entregarResultadoDeFerramenta(payload))) return;
                        
                        addToolExchangeToHistory(channelId, ownText, `[Converteu ${convInfo.amount} ${convInfo.from} para ${convInfo.to} -> ${resultFormatted}] ${commentText(yuiComment)}`);
                        recordContextTurn('Converti o valor pedido e mostrei a cotação.');
                        savePromptToHistory(prompt, userTag, userId, `[TOOL: CONVERT_CURRENCY - "${amount} ${from} -> ${to}"]`, interaction);
                        return;
                    }
                }
                if (toolData.tool === 'check_game_info') {
                    const gameQuery = toolData.args.game || '';
                    const infoEmbed = new EmbedBuilder()
                        .setColor(0x7C3AED)
                        .setTitle('🎮 Executando Ação')
                        .setDescription(`Consultando informações sobre **${gameQuery}**\n\n🧠 **Pensamento da IA:**\n> *${toolData.thought || 'Buscando dados do jogo'}*`)
                        .setFooter({ text: 'Yui Games • Tool Use: check_game_info' });
                    await unifiedReply(null, [], [], [infoEmbed]);

                    const gameInfo = await getGameInfoWithSteamFallback(gameQuery);
                    if (!gameInfo || gameInfo.error) {
                        let fallbackText = null;
                        try {
                            const fallbackPrompt = `O usuário perguntou sobre o jogo "${gameQuery}" mas não encontrei dados (RAWG/HowLongToBeat). Responda naturalmente na sua personalidade, de forma curta, dizendo que não achei infos completas e sugira buscar em outra fonte ou usar o search_web. Não use JSON.`;
                            // (DM de qualquer pessoa é privada para a pesquisa: a busca automática do fallback só roda em conversa pública)
                            const fallbackResp = await generateResponse(fallbackPrompt, channelId, { allowSearch: !privateChat, searchPrompt: `pesquise informações sobre o jogo ${gameQuery}`, disableTools: true, guildId, userId, sensitive: sensitiveChat });
                            if (fallbackResp && !isSystemReply(fallbackResp)) fallbackText = fallbackResp;
                        } catch (e) {}
                        // Texto amigável e sem detalhe técnico (gameInfoErrorText). Antes o ramo só guardava a mensagem e dava return:
                        // o usuário ficava apenas com o embed "Executando Ação". Agora a mensagem é ENTREGUE.
                        const errMsg = gameInfoErrorText({ infoError: gameInfo && gameInfo.error, fallbackText, gameQuery });
                        processedResponse = errMsg;
                        await unifiedReply(errMsg);
                        addToolExchangeToHistory(channelId, ownText, errMsg);
                        savePromptToHistory(prompt, userTag, userId, `[TOOL: CHECK_GAME_INFO - "${gameQuery}" -> erro]`, interaction);
                        return;
                    }

                    const fields = [];
                    if (gameInfo.rating != null) fields.push({ name: '⭐ Nota da comunidade', value: `${gameInfo.rating} / 10`, inline: true });
                    if (gameInfo.metacritic != null) fields.push({ name: '🎯 Metacritic', value: `${gameInfo.metacritic}/100`, inline: true });
                    if (gameInfo.genres && gameInfo.genres.length > 0) fields.push({ name: '🎭 Gêneros', value: gameInfo.genres.slice(0, 6).join(', '), inline: false });
                    if (gameInfo.platforms && gameInfo.platforms.length > 0) fields.push({ name: '🖥️ Plataformas', value: gameInfo.platforms.slice(0, 8).join(', '), inline: false });
                    if (gameInfo.released) fields.push({ name: '📅 Lançamento', value: gameInfo.released, inline: true });
                    if (gameInfo.developers && gameInfo.developers.length > 0) fields.push({ name: '🏗️ Desenvolvedora', value: gameInfo.developers.join(', '), inline: true });

                    if (gameInfo.hltb) {
                        const hltbParts = [];
                        if (gameInfo.hltb.mainStory) hltbParts.push(`**Campanha:** ${gameInfo.hltb.mainStory}`);
                        if (gameInfo.hltb.mainExtras) hltbParts.push(`**+ Extras:** ${gameInfo.hltb.mainExtras}`);
                        if (gameInfo.hltb.completionist) hltbParts.push(`**100%:** ${gameInfo.hltb.completionist}`);
                        if (hltbParts.length > 0) fields.push({ name: '⏱️ Tempo médio de jogo', value: hltbParts.join('\n'), inline: false });
                    }

                    const resultEmbed = new EmbedBuilder()
                        .setColor(0x10B981)
                        .setTitle(clampText(`🎮 ${gameInfo.name}`, 256))
                        .setDescription(clampText(gameInfo.description || 'Sem sinopse disponível.', 4000))
                        .addFields(fields.map((f) => ({ ...f, value: clampText(f.value, 1000) })))
                        .setFooter({ text: 'Fontes: RAWG.io & HowLongToBeat • Yui' })
                        .setTimestamp();
                    if (gameInfo.backgroundImage) resultEmbed.setThumbnail(gameInfo.backgroundImage);

                    let yuiComment = gameInfo.rating != null ? `Nota ${gameInfo.rating}/10 na comunidade. Quer que eu detalhe algo específico desse jogo?` : 'Achei essas informações pra você.';
                    try {
                        const commentPrompt = `Você (Yui) acabou de buscar informações do jogo "${gameInfo.name}". Faça um comentário MUITO CURTO (máx 15 palavras), casual e de amiga gamer sobre o jogo. Não use JSON nem ferramentas.`;
                        const rawComment = await generateResponse(commentPrompt, channelId, { allowSearch: false, disableTools: true, guildId, sensitive: sensitiveChat, isInternalComment: true, ...(audCtl ? { noHistory: true } : {}) });
                        if (rawComment && !isSystemReply(rawComment)) {
                            let cleanData = rawComment.replace(/\n-# .*$/gm, '').trim();
                            const jsonMatch = cleanData.match(/\{[\s\S]*\}/);
                            if (jsonMatch) { try { const parsed = JSON.parse(jsonMatch[0]); cleanData = parsed.response || parsed.content || parsed.text || parsed.reply || parsed.resposta || parsed.mensagem || cleanData; } catch (e) {} }
                            yuiComment = cleanData;
                        }
                    } catch (e) {}

                    const payload = { content: commentText(yuiComment), embeds: [resultEmbed], files: [], allowedMentions: NO_MENTIONS };
                    if (!(await entregarResultadoDeFerramenta(payload))) return;

                    addToolExchangeToHistory(channelId, ownText, `[Consultou info de "${gameInfo.name}"]`);
                    recordContextTurn('Mostrei as informações do jogo pedido.');
                    savePromptToHistory(prompt, userTag, userId, `[TOOL: CHECK_GAME_INFO - "${gameQuery}"]`, interaction);
                    return;
                }

                if (toolData.tool === 'check_pc_compatibility') {
                    const gameQuery = toolData.args.game || '';
                    const inlineCpu = toolData.args.cpu || null;
                    const inlineGpu = toolData.args.gpu || null;
                    const inlineRam = toolData.args.ram || null;

                    const compatEmbed = new EmbedBuilder()
                        .setColor(0x7C3AED)
                        .setTitle('💻 Executando Ação')
                        .setDescription(`Verificando requisitos de **${gameQuery}**\n\n🧠 **Pensamento da IA:**\n> *${toolData.thought || 'Comparando specs'}*`)
                        .setFooter({ text: 'Yui Games • Tool Use: check_pc_compatibility' });
                    await unifiedReply(null, [], [], [compatEmbed]);

                    let savedSpecs = null;
                    try {
                        const specsPath = path.join(__dirname, '../data/user_pc_specs.json');
                        if (fs.existsSync(specsPath)) {
                            const allSpecs = JSON.parse(fs.readFileSync(specsPath, 'utf8'));
                            savedSpecs = allSpecs[userId] || allSpecs[userTag] || null;
                        }
                    } catch (e) {}

                    const spec = (value) => (value ? clampText(String(value), 120) : null); // specs vêm da IA/arquivo: curtas no embed
                    const userSpecs = {
                        cpu: spec(inlineCpu || (savedSpecs && savedSpecs.cpu)),
                        gpu: spec(inlineGpu || (savedSpecs && savedSpecs.gpu)),
                        ram: spec(inlineRam || (savedSpecs && savedSpecs.ram))
                    };

                    const steamInfo = await getSteamGameInfo(gameQuery);
                    const reqs = steamInfo && steamInfo.success && steamInfo.pcRequirements ? steamInfo.pcRequirements : null;
                    const specsKnown = userSpecs.cpu || userSpecs.gpu || userSpecs.ram;

if (!specsKnown) {
                        const fields = [];
                        if (reqs && reqs.minimum) {
                            const minParts = [
                                reqs.minimum.os ? `**Sistema:** ${reqs.minimum.os}` : null,
                                reqs.minimum.processor ? `**CPU:** ${reqs.minimum.processor}` : null,
                                reqs.minimum.memory ? `**RAM:** ${reqs.minimum.memory}` : null,
                                reqs.minimum.graphics ? `**GPU:** ${reqs.minimum.graphics}` : null,
                                reqs.minimum.storage ? `**Armazenamento:** ${reqs.minimum.storage}` : null
                            ].filter(Boolean);
                            if (minParts.length > 0) fields.push({ name: '🖥️ Requisitos Mínimos', value: clampText(minParts.join('\n'), 1000), inline: false });
                        }
                        if (reqs && reqs.recommended) {
                            const recParts = [
                                reqs.recommended.os ? `**Sistema:** ${reqs.recommended.os}` : null,
                                reqs.recommended.processor ? `**CPU:** ${reqs.recommended.processor}` : null,
                                reqs.recommended.memory ? `**RAM:** ${reqs.recommended.memory}` : null,
                                reqs.recommended.graphics ? `**GPU:** ${reqs.recommended.graphics}` : null,
                                reqs.recommended.storage ? `**Armazenamento:** ${reqs.recommended.storage}` : null
                            ].filter(Boolean);
                            if (recParts.length > 0) fields.push({ name: '🚀 Requisitos Recomendados', value: clampText(recParts.join('\n'), 1000), inline: false });
                        }

                        const resultEmbed = new EmbedBuilder()
                            .setColor(0xF59E0B)
                            .setTitle(clampText(`💻 Requisitos de ${steamInfo && steamInfo.success ? steamInfo.name : gameQuery}`, 256))
                            .setDescription(fields.length > 0 ? 'Esses são os requisitos. Me conta suas specs (CPU, GPU e RAM) que eu te digo se roda!' : 'Não consegui achar os requisitos técnicos desse jogo pela Steam.')
                            .addFields(fields)
                            .setFooter({ text: 'Fonte: Steam • Yui' })
                            .setTimestamp();

                        const payload = { content: fields.length > 0 ? 'Não sei se seu PC roda sem saber suas specs. Me fala o processador, a placa de vídeo e a RAM que eu comparo!' : 'Não achei requisitos pra esse jogo.', embeds: [resultEmbed], files: [] };
                        await entregarPayload(payload);

                        addToolExchangeToHistory(channelId, ownText, `[Mostrou requisitos de "${gameQuery}"]`);
                        recordContextTurn('Mostrei os requisitos do jogo e pedi as specs do PC para comparar.');
                        savePromptToHistory(prompt, userTag, userId, `[TOOL: CHECK_PC_COMPATIBILITY - "${gameQuery}" -> sem specs]`, interaction);
                        return;
                    }
const reqsForCompare = reqs || { minimum: {}, recommended: {} };
                    const comparison = compareSpecs(userSpecs, reqsForCompare);
                    const verdictText = formatVerdict(comparison);

                    const compFields = [];
                    compFields.push({ name: '🖥️ Requisitos Mínimos', value: [
                        reqsForCompare.minimum.os ? `**Sistema:** ${reqsForCompare.minimum.os}` : null,
                        reqsForCompare.minimum.processor ? `**CPU:** ${reqsForCompare.minimum.processor}` : null,
                        reqsForCompare.minimum.memory ? `**RAM:** ${reqsForCompare.minimum.memory}` : null,
                        reqsForCompare.minimum.graphics ? `**GPU:** ${reqsForCompare.minimum.graphics}` : null,
                        reqsForCompare.minimum.storage ? `**Armazenamento:** ${reqsForCompare.minimum.storage}` : null
                    ].filter(Boolean).join('\n') || 'Não disponível', inline: false });
                    if (reqsForCompare.recommended) {
                        compFields.push({ name: '🚀 Requisitos Recomendados', value: [
                            reqsForCompare.recommended.os ? `**Sistema:** ${reqsForCompare.recommended.os}` : null,
                            reqsForCompare.recommended.processor ? `**CPU:** ${reqsForCompare.recommended.processor}` : null,
                            reqsForCompare.recommended.memory ? `**RAM:** ${reqsForCompare.recommended.memory}` : null,
                            reqsForCompare.recommended.graphics ? `**GPU:** ${reqsForCompare.recommended.graphics}` : null,
                            reqsForCompare.recommended.storage ? `**Armazenamento:** ${reqsForCompare.recommended.storage}` : null
                        ].filter(Boolean).join('\n') || 'Não disponível', inline: false });
                    }

                    for (const field of compFields) field.value = clampText(field.value, 1000); // cada campo do embed aceita até 1024
                    const verdictColor = comparison.verdict === 'comfortable' ? 0x22C55E : comparison.verdict === 'minimum' ? 0x3B82F6 : comparison.verdict === 'struggling' ? 0xF59E0B : 0xEF4444;
                    const resultEmbed = new EmbedBuilder()
                        .setColor(verdictColor)
                        .setTitle(clampText(`💻 ${steamInfo && steamInfo.success ? steamInfo.name : gameQuery} no seu PC`, 256))
                        .setDescription(clampText(`**Veredito: ${verdictText}**\n\n**Suas specs:** CPU ${userSpecs.cpu || 'não informado'} • GPU ${userSpecs.gpu || 'não informado'} • RAM ${userSpecs.ram || 'não informado'}${[...(comparison.unverified || []), ...(comparison.notes || [])].length ? `\n\n⚠️ ${[...(comparison.unverified || []), ...(comparison.notes || [])].join('\n⚠️ ')}` : ''}`, 3800))
                        .addFields(compFields)
                        .setFooter({ text: 'Fonte: Steam • Yui' })
                        .setTimestamp();
let yuiComment = `Teu PC **${verdictText}** com esse jogo. Quer que eu veja outro?`;
                    try {
                        const commentPrompt = `Você (Yui) acabou de comparar as specs de um usuário com o jogo "${gameQuery}" e o veredito foi: ${verdictText}. Faça um comentário MUITO CURTO (máx 15 palavras), casual e de amiga gamer. Não use JSON nem ferramentas.`;
                        const rawComment = await generateResponse(commentPrompt, channelId, { allowSearch: false, disableTools: true, guildId, sensitive: sensitiveChat, isInternalComment: true });
                        if (rawComment && !isSystemReply(rawComment)) {
                            let cleanData = rawComment.replace(/\n-# .*$/gm, '').trim();
                            const jsonMatch = cleanData.match(/\{[\s\S]*\}/);
                            if (jsonMatch) { try { const parsed = JSON.parse(jsonMatch[0]); cleanData = parsed.response || parsed.content || parsed.text || parsed.reply || parsed.resposta || parsed.mensagem || cleanData; } catch (e) {} }
                            yuiComment = cleanData;
                        }
                    } catch (e) {}

                    const payload = { content: commentText(yuiComment), embeds: [resultEmbed], files: [], allowedMentions: NO_MENTIONS };
                    await entregarPayload(payload);

                    addToolExchangeToHistory(channelId, ownText, `[Comparou specs com "${gameQuery}" -> ${verdictText}]`);
                    recordContextTurn('Comparei as specs do PC com os requisitos do jogo pedido e mostrei o veredito.');
                    savePromptToHistory(prompt, userTag, userId, `[TOOL: CHECK_PC_COMPATIBILITY - "${gameQuery}" -> ${verdictText}]`, interaction);
                    return;
                }

                if (toolData.tool === 'generate_image') {
                    const imagePrompt = typeof toolData.args.prompt === 'string' ? toolData.args.prompt : '';
                    let imageNegative = toolData.args.negative_prompt || '';
                    // A mesma regra do chat do app (palavra inteira, sem acento): imageIntent.js
                    const hasNsfwRequest = pedidoDeImagemImproprio(imagePrompt);
                    if (hasNsfwRequest) {
                        logger.warn(`[GenerateImage] Bloqueado pedido NSFW (${imagePrompt.length} caracteres)`);
                        const scoldPrompt = `O usuário te pediu para gerar uma imagem com conteúdo NSFW/impróprio: "${clampText(imagePrompt, 100, { ellipsis: '' })}". Dê uma bronca curta e natural nele, na sua personalidade Yui, sem gerar a imagem. Seja direta, sem rodeios, pode ser um pouco irônica.`;
                        const scoldResponse = await generateResponse(scoldPrompt, channelId, { allowSearch: false, disableTools: true, guildId, sensitive: sensitiveChat });
                        processedResponse = scoldResponse;
                    } else if (!takeImageQuota(userId, { isOwner: isOwnerId(userId) }).ok) {
                        // Limite por pessoa por hora (YUI_IMAGE_PER_HOUR, padrão 6; o dono não tem limite): protege a cota dos provedores de imagem.
                        logger.info('[GenerateImage] Limite por hora atingido para este usuário.');
                        processedResponse = 'Calma, já gerei várias imagens para você nesta hora. Tenta de novo daqui a pouco! 🎨';
                    } else {
                        const SAFETY_NEGATIVE ='nsfw, nude, explicit, gore, violence, blood, adult content, 18+, pornographic, sexual, disturbing, hentai, r18, genitals, suggestive, semi-nude';
                        if (!imageNegative.trim()) {
                            imageNegative = SAFETY_NEGATIVE;
                        } else {
                            const safetyTokens = SAFETY_NEGATIVE.split(',').map(t => t.trim());
                            const existing = imageNegative.toLowerCase();
                            const missing = safetyTokens.filter(t => !existing.includes(t));
                            if (missing.length > 0) imageNegative += ', ' + missing.join(', ');
                        }
                        const width  = Math.min(toolData.args.width  || 1024, 1280);
                        const height = Math.min(toolData.args.height || 1024, 1280);
                        const imageEmbed = new EmbedBuilder()
                            .setColor(0x7C3AED)
                            .setTitle('🎨 Executando Ação')
                            .setDescription(`Gerando imagem com IA\n\n💬 **Prompt:**\n> *"${clampText(imagePrompt, 100)}"*\n\n🧠 **Pensamento da IA:**\n> *${toolData.thought || 'Criando ilustração'}*`)
                            .setFooter({ text: 'Yui Art • Tool Use: generate_image' });
                        await unifiedReply(null, [], [], [imageEmbed]);
                        try {
                            const imageData = await generateImage(imagePrompt, imageNegative, width, height);
                            if (imageData && (imageData.imageUrl || imageData.localFilePath)) {
                                let yuiComment = 'olha, ficou bem interessante isso daí...';
                                try {
                                    logger.info('[ImageHandler] Pedindo comentário para a Yui sobre a imagem gerada.');
                                    const commentPrompt = `Você (Yui) acabou de gerar uma imagem com o prompt: "${imagePrompt}". Faça um comentário MUITO CURTO (máximo 15 palavras), natural e casual sobre essa ideia/resultado. NÃO use JSON. NÃO use ferramentas. Apenas texto puro. Seja direta e use seu estilo de fala.`;
                                    const rawComment = await generateResponse(commentPrompt, channelId, {
                                        allowSearch: false,
                                        disableTools: true,
                                        guildId,
                                        sensitive: sensitiveChat,
                                        isInternalComment: true
                                    });
                                    if (rawComment && !isSystemReply(rawComment)) {
                                        let cleanData = rawComment.replace(/\n-# .*$/gm, '').trim();
                                        const jsonMatch = cleanData.match(/\{[\s\S]*\}/);
                                        if (jsonMatch) {
                                            try {
                                                const parsed = JSON.parse(jsonMatch[0]);
                                                cleanData = parsed.response || parsed.content || parsed.text || parsed.reply || parsed.resposta || parsed.mensagem || (Object.keys(parsed).length === 1 ? Object.values(parsed)[0] : cleanData);
                                            } catch (e) {}
                                        }
                                        yuiComment = cleanData;
                                        logger.info(`[ImageHandler] Comentário gerado (${String(yuiComment).length} caracteres)`);
                                    }
                                } catch (commentErr) {
                                    console.warn('[GenerateImage] Falha ao gerar comentário:', commentErr.message);
                                }
                                const imageEmbed = new EmbedBuilder()
                                    .setColor(0x7C3AED)
                                    .setDescription('⚠️ **Aviso:** Eu apenas **gero** imagens novas a partir de texto. Eu **não edito** imagens e **não tenho visão computacional** para ver arquivos.')
                                    .addFields(
                                        { name: '🤖 Modelo', value: `\`${imageData.modelName || 'Desconhecido'}\``, inline: false },
                                        { name: '🌱 Seed',   value: `\`${imageData.actualSeed}\``, inline: true },
                                        { name: '📐 Resolução', value: `\`${width}x${height}\``, inline: true }
                                    )
                                    .setFooter({ text: `Prompt: ${clampText(imagePrompt, 100)} • by oBraga` })
                                    .setTimestamp();
                                const imageFiles = [];
                                if (imageData.imageUrl) {
                                    imageEmbed.setImage(imageData.imageUrl);
                                } else if (imageData.localFilePath && fs.existsSync(imageData.localFilePath)) {
                                    const attachment = new AttachmentBuilder(imageData.localFilePath, { name: 'image.png' });
                                    imageEmbed.setImage('attachment://image.png');
                                    imageFiles.push(attachment);
                                    setTimeout(() => {
                                        try { if (fs.existsSync(imageData.localFilePath)) fs.unlinkSync(imageData.localFilePath); } catch (_) {}
                                    }, 10_000);
                                } else {
                                    throw new Error('Nenhuma imagem disponível para exibir');
                                }
                                const supportBtnRow = new ActionRowBuilder().addComponents(
                                    new ButtonBuilder().setLabel('Apoiar projeto').setURL('https://bio.site/oBraga').setStyle(ButtonStyle.Link).setEmoji('💖')
                                );
                                const payload = { content: commentText(yuiComment), embeds: [imageEmbed], files: imageFiles, components: [supportBtnRow], allowedMentions: NO_MENTIONS };
                                await entregarPayload(payload);
                                addToolExchangeToHistory(channelId, ownText, `[Gerou imagem via ${imageData.modelName}] ${commentText(yuiComment)}`);
                                recordContextTurn('Gerei uma imagem a partir do pedido e enviei.');
                                savePromptToHistory(prompt, userTag, userId, `[TOOL: GENERATE_IMAGE - "${imagePrompt}"]`, interaction);
                                return;
                            } else {
                                processedResponse = '❌ Não consegui gerar a imagem agora. Pode ser que o serviço esteja lotado, ou acabou a quota, tente novamente mais tarde!';
                            }
                        } catch (imgError) {
                            logger.warn(`[GenerateImage Tool] Erro: ${scrubLogText(imgError?.message, 150)}`);
                            processedResponse = `❌ Erro ao gerar imagem: ${imgError.message}`;
                        }
                    }
                }
                if (toolData.tool === 'ia_automod') {
                    if (config.isAutomodWhitelisted(userId)) {
                        console.warn('[IA_AUTOMOD] Usuario na whitelist. Execucao de banimento ignorada/bypass.');
                    } else {
                        const _mode = getAutoBlockMode(guildId);
                        const _automodActive = _mode !== 'off';
                        if (!_automodActive || (_mode !== 'mcp' && _mode !== 'both')) {
                            console.warn('[IA_AUTOMOD] Tool acionada mas modo/automod não permite. Ignorado.');
                        } else {
                            const { reason, severity } = toolData.args;
                            const alreadyBanned = checkBan(userId, null, null);
                            if (!alreadyBanned && !aiBanIsAutomatic()) {
                                // Padrão (YUI_AUTOMOD_AI_BAN=review): a IA só PROPÕE. Quem decide é o dono, pelo botão do aviso.
                                logger.warn(`[IA_AUTOMOD] Proposta de ban para o usuário (${userId}) enviada ao dono; nada foi aplicado. Severidade: ${scrubLogText(String(severity ?? 'n/d'), 20)}.`);
                                await reportAiBanProposal({ interaction, prompt, userTag, userId, reason, severity });
                            } else if (!alreadyBanned) {
                                addBan('user', userId, clampText(String(reason || 'Violação dos Termos detectada pela IA Yui.'), 300));
                                logger.warn(`[IA_AUTOMOD] Usuário (${userId}) banido pela IA. Severidade: ${scrubLogText(String(severity ?? 'n/d'), 20)}. Motivo com ${String(reason ?? '').length} caracteres.`);
                                const banEmbed = new EmbedBuilder()
                                    .setColor(0xE11D48)
                                    .setTitle('🚨 DISPOSITIVO DE SEGURANÇA ACIONADO — VOCÊ FOI BANIDO!')
                                    .setDescription(`🛑 **UM BLOQUEIO PERMANENTE E IMEDIATO FOI APLICADO.**\n\nO sistema de inteligência da Yui analisou o contexto desta conversa e identificou uma conduta que viola gravemente os Termos de Uso.\n\n**DETALHES DO BANIMENTO:**\n- **ALVO PENALIZADO:** Seu perfil de usuário (Banido Globalmente)\n- **STATUS:** 🔴 TOTALMENTE BANIDO E BLOQUEADO.\n\nO acesso aos serviços foi completamente revogado. Qualquer nova tentativa de burlar a segurança agravará a punição.\n\nSe você julga que isso é um erro, utilize o botão de apelação abaixo.\n\n---\n✨ **Dica:** Quer a Yui sem filtros? Hospede sua própria versão!\n🚀 **GitHub:** [MauroBragaFilho/Yui](https://github.com/MauroBragaFilho/Yui)`)
                                    .setFooter({ text: 'Yui AI AutoMod • by oBraga' })
                                    .setTimestamp();
                                const githubButton = new ButtonBuilder()
                                    .setLabel('Página do Projeto')
                                    .setURL('https://github.com/MauroBragaFilho/Yui')
                                    .setStyle(ButtonStyle.Link)
                                    .setEmoji('🚀');
                                const appealButton = new ButtonBuilder()
                                    .setCustomId(`appeal_ban_user_${userId}`)
                                    .setLabel('⚖️ Solicitar Apelação')
                                    .setStyle(ButtonStyle.Secondary);
                                const banRow = new ActionRowBuilder().addComponents(appealButton, githubButton);
                                savePromptToHistory(prompt, userTag, userId, `[IA_AUTOMOD BAN - Severidade: ${severity}]`, interaction);
                                return await unifiedReply(null, [], [banRow], [banEmbed]);
                            }
                        }
                    }
                }
            }
        } catch (e) {
            // Só é falha da FERRAMENTA se o JSON da IA já tinha sido lido; JSON malformado segue com a frase de antes (C8). Só nome e mensagem curtos no log.
            toolBlockFailed = toolData !== null;
            if (toolBlockFailed) {
                logger.warn(`[MCP TOOL] Falha ao executar a ferramenta '${scrubLogText(String(toolData?.tool ?? 'n/d'), 40)}' (${scrubLogText(String(e?.name ?? 'Error'), 40)}): ${scrubLogText(e?.message, 200)}`);
            } else {
                logger.warn(`[MCP TOOL] JSON da IA ilegível (${scrubLogText(String(e?.name ?? 'Error'), 40)}) em ${String(rawResponse ?? '').length} caracteres.`);
            }
        }
        // O texto do agente de pesquisa já saiu limpo dele (cleanAnswer): stripThinking e a caça a "[Tool Use:" apagariam ou trocariam por erro um parágrafo que só CITA uma
        // ferramenta (uma página pode escrever isso). Só o texto do modelo passa por aqui.
        if (processedResponse && !researchHandled) {
            processedResponse = stripThinking(processedResponse);
        }
        const leakedToolText = !researchHandled && Boolean(processedResponse) && (processedResponse.includes('[Tool Use:') || thoughtLeakRegex.test(processedResponse));
        if (!researchHandled && toolBlockFailed && processedResponse && (leakedToolText || looksLikeToolJson(processedResponse))) {
            // A resposta ainda é o JSON da ferramenta: ela falhou ao executar. A frase conta isso, em vez de acusar o formato do MCP.
            processedResponse = TOOL_FAILED_TEXT;
        } else if (leakedToolText) {
            logger.warn(`[SECURITY BLOCK] Bloqueado vazamento de Tool Use/JSON Raw (${processedResponse.length} caracteres)`);
            processedResponse = "⚠️ **Erro de Processamento:** A IA tentou usar uma ferramenta mas o formato do MCP saiu inválido, isso é normal, não é um bug. Tente novamente ou use os comandos /buscar_jogo, /baixar_musica ou /baixar_video";
        }
        if (options && options.radioMode) {
            const cleanPrompt = (prompt || '').toLowerCase().trim();
            let fallbackTool = null;
            let fallbackArgs = {};

            if (/^(para|pare|parar|pause|pausa|desliga|stop|silencio|silêncio|cancela|desativa)$/i.test(cleanPrompt) || cleanPrompt.includes('para') || cleanPrompt.includes('pare') || cleanPrompt.includes('desliga')) {
                fallbackTool = 'radio_pause_resume';
            } else if (/^(pula|passa|proxima|próxima|next|skip)$/i.test(cleanPrompt) || cleanPrompt.includes('pula') || cleanPrompt.includes('passa')) {
                fallbackTool = 'radio_next_track';
            } else if (/^(volta|anterior|back)$/i.test(cleanPrompt) || cleanPrompt.includes('volta') || cleanPrompt.includes('anterior')) {
                fallbackTool = 'radio_prev_track';
            } else if (/^(sai da call|desconecta da call|encerra o rádio|tchau yui)$/i.test(cleanPrompt) || cleanPrompt.includes('sai da call') || cleanPrompt.includes('desconecta da call')) {
                fallbackTool = 'radio_leave_call';
            } else if (/^(fila|lista|playlist)$/i.test(cleanPrompt)) {
                fallbackTool = 'radio_show_queue';
            } else if (/^(toca|coloca|play|bota)/i.test(cleanPrompt)) {
                const match = cleanPrompt.match(/^(toca|coloca|play|bota)\s*(.*)$/i);
                const q = (match && match[2]?.trim()) ? match[2].trim() : 'músicas populares';
                fallbackTool = 'radio_play_music';
                fallbackArgs = { query: q };
            }

            if (fallbackTool) {
                const radioGuildId = options.guildId || interaction.guildId;
                const radioTextChannel = interaction.radioTextChannel || interaction.channel;
                const radioUserId = interaction.radioUserId || userId;
                const radioResult = await handleRadioMCPCall(
                    fallbackTool,
                    fallbackArgs,
                    radioUserId,
                    radioGuildId,
                    radioTextChannel,
                    interaction.radioClient || null
                );
                if (radioResult) await unifiedReply(radioResult);
                savePromptToHistory(prompt, userTag, userId, `[TOOL: DETERMINISTIC_${fallbackTool.toUpperCase()}]`, interaction);
                return;
            } else {
                return;
            }
        }

        // Só a fala do PRÓPRIO autor (o prompt traz o histórico e as mensagens de outras pessoas). Sem fala própria, o atalho não age.
        const musicOwnText = authorOwnText({ searchPrompt: options.searchPrompt, prompt, thirdPartyPrompt: options.thirdPartyPrompt === true, isVoice });
        const cleanPromptLower = String(musicOwnText || '').toLowerCase().trim();
        const hasUrl = /https?:\/\//i.test(cleanPromptLower);
        const isAskingYui = /(?:voc[eê]|vc|yui|bot)\s+t[aá]\s+(?:me\s+)?(escutando|ouvindo)|t[aá]\s+me\s+(escutando|ouvindo)|t[aá]\s+ouvindo\s+(?:a\s+gente|n[oó]s)/i.test(cleanPromptLower);
        const matchesCurrentMusicIntent = !hasUrl && !isAskingYui && (
            /(?:oq|o\s+que|qual\s+m[uú]sica|baixa|puxa|identifica|salva)\s+.*(?:eu\s+t[oô]|eu\s+estou)\s+(escutando|ouvindo)/i.test(cleanPromptLower) ||
            /(?:oq|o\s+que|qual\s+m[uú]sica)\s+(?:eu\s+)?t[oô]\s+(escutando|ouvindo)/i.test(cleanPromptLower) ||
            /baixa\s+.*(?:do\s+meu\s+status|do\s+meu\s+spotify|que\s+eu\s+t[oô]\s+(?:escutando|ouvindo))/i.test(cleanPromptLower) ||
            /(?:minha\s+m[uú]sica\s+do\s+status|m[uú]sica\s+do\s+meu\s+status)/i.test(cleanPromptLower)
        );
        // Voz sem ferramentas liberadas: este atalho (baixar a música do status) também é uma ferramenta e não roda por voz.
        const musicShortcutVoiceBlocked = voiceToolBlocked('get_current_music', options) || voiceToolBlockedPorAudiencia('get_current_music', options);
        // Pedido com as ferramentas desligadas (o log de terceiros do /chat_resumo, o texto de um anexo lido): o atalho é uma ferramenta e o
        // prompt desses pedidos traz texto de outras pessoas, que não pode acioná-lo.
        const musicShortcutOff = !musicShortcutVoiceBlocked && options.disableTools === true;
        // get_current_music desligada NESTE servidor: o atalho também é a ferramenta; a resposta vira a recusa do despachante (DM igual).
        const musicShortcutToolOff = matchesCurrentMusicIntent && !musicShortcutVoiceBlocked && !musicShortcutOff
            ? recusaSeDesligada(options.guildId || guildId, 'get_current_music', isToolDisabled) : null;
        const isCurrentMusicIntent = matchesCurrentMusicIntent && !musicShortcutVoiceBlocked && !musicShortcutOff && !musicShortcutToolOff;
        if (matchesCurrentMusicIntent && musicShortcutVoiceBlocked) processedResponse = VOICE_TOOL_REFUSAL;
        if (musicShortcutToolOff) processedResponse = musicShortcutToolOff;

        if (isCurrentMusicIntent) {
            const discordClient = getDiscordClient();
            const musicInfo = await getCurrentMusicFromUser(userId, discordClient);
            if (!musicInfo.success) {
                let msg = `🎵 ${musicInfo.message}`;
                if (musicInfo.helpInstructions || musicInfo.reason === 'no_presence') {
                    msg += '\n\n> **Como ativar:**\n> Vá em **Configurações do Discord → Privacidade e Segurança → Atividade de Status** e ative a opção **"Exibir atividade atual como mensagem de status"**.';
                }
                await unifiedReply(msg);
                recordContextTurn('Não consegui identificar a música que você está ouvindo agora.');
                savePromptToHistory(prompt, userTag, userId, `[TOOL: DETERMINISTIC_GET_CURRENT_MUSIC - FAIL:${musicInfo.reason}]`, interaction);
                return;
            }
            const infoEmbed = new EmbedBuilder()
                .setColor(0x1DB954)
                .setTitle(`${musicInfo.platformEmoji} Música Identificada`)
                .setDescription(`**${musicInfo.title}**\n🎤 ${musicInfo.artist}${musicInfo.album ? `\n💿 ${musicInfo.album}` : ''}`)
                .addFields({ name: 'Plataforma', value: musicInfo.platformLabel, inline: true })
                .setFooter({ text: 'Yui Music' })
                .setTimestamp();
            if (musicInfo.coverUrl) infoEmbed.setThumbnail(musicInfo.coverUrl);
            const musicUserId = userId;
            if (!canBypass(musicUserId) && isUserBusy(musicUserId)) {
                await unifiedReply(busyMessage(userId));
                return;
            }
            lockUser(musicUserId);
            try {
                const keepEmbed = config.keepMusicEmbed !== false;
                const downloadingEmbed = EmbedBuilder.from(infoEmbed);
                if (keepEmbed) {
                    downloadingEmbed.addFields({ name: 'Status', value: '⏳ Baixando música, aguarde...', inline: true });
                }
                await unifiedReply(null, [], [], [downloadingEmbed]);
                const musicResult = await handleMusicSearchAndDownload(
                    musicInfo.searchQuery,
                    null,
                    { user: interaction.user, userId, userTag, guild: interaction.guild, infoEmbed: keepEmbed ? infoEmbed : null, forceDownload: true }
                );
                if (musicResult.error) {
                    await unifiedReply(`❌ ${musicResult.error}`);
                } else if (musicResult.isAmbiguous) {
                    setContextLine('Mostrei opções de músicas para você escolher.');
                    const noMatchEmbed = EmbedBuilder.from(infoEmbed)
                        .spliceFields(0, 25)
                        .addFields(
                            { name: 'Plataforma', value: musicInfo.platformLabel, inline: true },
                            { name: 'Aviso', value: '⚠️ Não encontrei um arquivo compatível. Escolha abaixo:', inline: false }
                        );
                    await unifiedReply(musicResult.textList, [], musicResult.components, [noMatchEmbed]);
                } else if (musicResult.success) {
                    setContextLine('Baixei a música que você está ouvindo e enviei o arquivo.');
                    // O cartão que acompanha o MP3 não indica a origem (o campo "Plataforma" saiu daqui; V-1): só a faixa identificada.
                    const finalEmbed = EmbedBuilder.from(infoEmbed).spliceFields(0, 25);
                    if (musicResult.lowConfidence) {
                        finalEmbed.addFields({ name: 'Aviso', value: '⚠️ Correspondência baixa — pode não ser o arquivo exato.', inline: false });
                    }
                    // Plano B (YouTube): musicDeliveryText troca a frase pelo aviso do plano B; sem plano B, a frase de sempre.
                    const deliveredText = musicDeliveryText(musicResult, `✅ \`${musicLabel(musicResult.track)}\``);
                    if (keepEmbed) {
                        await unifiedReply(deliveredText, [musicResult.attachment], [], [finalEmbed]);
                    } else {
                        await unifiedReply(deliveredText, [musicResult.attachment]);
                    }
                    await explainTooLargeUpload();
                    if (typeof musicResult.cleanup === 'function') musicResult.cleanup();
                }
            } catch (err) {
                logger.warn(`[GetCurrentMusic] Erro: ${scrubLogText(err?.message, 150)}`);
                await unifiedReply(`❌ ${getMediaUserMessage(err, 'Não consegui baixar a música agora. Tente de novo em instantes.')}`);
            } finally {
                unlockUser(musicUserId);
            }
            recordContextTurn('O download da música falhou.');
            savePromptToHistory(prompt, userTag, userId, `[TOOL: DETERMINISTIC_GET_CURRENT_MUSIC - ${musicInfo.title}]`, interaction);
            return;
        }

        // ── Agente de pesquisa: rede de segurança (Porta C e a pesquisa por código para provedores sem ferramentas) ─────────────────────────────────────
        // toolRan: alguma ferramenta além de generate_reply rodou (search_web não faz `return`) ou o agente já respondeu: o texto não é promessa vazia.
        let toolRan = researchHandled || Boolean(toolData && typeof toolData.tool === 'string' && toolData.tool && toolData.tool !== 'generate_reply' && !(searchSkipped && toolData.tool === 'search_web'));
        if (researchCfg.enabled && researchCfg.guard !== 'off' && processedResponse && !toolRan && !options.radioMode) {
            const privateOk = privateChat && privateSearchAllowed(researchCfg.privateSearch, { isOwner: isOwnerId(userId) });
            // Porta C: a resposta só PROMETE pesquisar ou voltar ("Vou buscar dados...") e nenhuma pesquisa rodou. O plano diz o que fazer: pesquisar (com a consulta do
            // pedido ou da própria promessa), rotear para a cotação, recusar com honestidade, perguntar o assunto, pedir a resposta final ao modelo ou deixar passar.
            // Só vale com chamada DIRETA à Yui e com a fala do próprio autor (searchPrompt); conversa espontânea nunca pesquisa nem gasta cota.
            // Voz: o disableTools de um pedido de voz é FORÇADO pela trava de voz (shouldBlockToolForVoice, no começo desta função), não pedido por quem chamou; se ele fosse repassado
            // o plano devolveria "sem pesquisa" antes de olhar a voz, e a promessa falada cairia na guarda final em vez da recusa honesta de voz. Fora da voz vale o que o chamador pediu.
            let rPlan = recoveryPlan({
                reply: processedResponse, userText: ownQuestion, sensitive: privateChat, privateSearch: privateOk, privateDirect: privateOk && privateDirectAllowed(researchCfg, { isOwner: isOwnerId(userId) }), searchAvailable, voice: isVoice,
                direct: directToYui, radioMode: options.radioMode === true, disableTools: options.disableTools === true && !isVoice, thirdPartyPrompt: options.thirdPartyPrompt === true
            });
            // Pesquisa por código para quem NÃO tem ferramentas nativas (Groq, HF, Cloudflare, Pollinations, Horde, Gateway ou o Local sem chave): num pedido
            // EXPLÍCITO e estrito ele quase nunca escreve o JSON de search_web e responde "de cabeça". O código pesquisa (no privado, só se o YUI_PRIVATE_SEARCH liberou).
            if (rPlan.action === 'none' && explicitReq.explicit && searchAvailable && genMeta.nativeTools === false && (!privateChat || privateOk)) {
                rPlan = { action: 'search', query: explicitReq.query, private: privateChat, reason: 'pedido explícito (provedor sem ferramentas)' };
            }
            if (rPlan.action !== 'none') {
                if (researchCfg.guard === 'observe') {
                    // Modo observe: só registra metadados (ação e motivo), sem mexer na resposta.
                    logger.info(`[Pesquisa] guarda (observe): acao=${rPlan.action} motivo=${rPlan.reason}`);
                } else {
                    logger.info(`[Pesquisa] guarda: acao=${rPlan.action} motivo=${rPlan.reason}`);
                    if (rPlan.action === 'search') {
                        const found = await researchForQueue({
                            question: ownQuestion, query: rPlan.query, intent: rPlan.intent, userId, sensitive: privateChat,
                            channelId, guildId: options.guildId || guildId, progress: researchProgress
                        });
                        processedResponse = found.text;
                        researchHandled = true;
                        webSearchUsed = true;
                        researchHistoryLine = found.historyLine;
                        researchPrivate = found.private === true;
                    } else if (rPlan.action === 'route') {
                        processedResponse = await currencyAnswerText(rPlan.args);
                        researchHandled = true;
                    } else if (rPlan.action === 'refuse' || rPlan.action === 'ask') {
                        processedResponse = rPlan.message;
                        researchHandled = true;
                    } else if (rPlan.action === 'regenerate' && ownQuestion) {
                        // Pede UMA vez a resposta final (sem ferramentas, com prazo). Se ainda vier promessa, a guarda final (Porta D) troca pelo aviso.
                        const regeneratedText = await askFinalAnswer();
                        if (regeneratedText) processedResponse = regeneratedText;
                    }
                    toolRan = researchHandled || toolRan;
                }
            }
        }

        // Última rede contra JSON de ferramenta cru: {"tool":"search_game"} sem argumentos, {"reply":""}, {}, JSON de search_web cortado ou só uma cerca ``` nunca vão ao
        // usuário (o despachante só trata JSON completo e com argumentos). Texto do agente de pesquisa e da rádio não passam por aqui.
        // (YUI_RESEARCH_GUARD: on troca; observe só registra; off deixa como era)
        let toolJsonReplaced = false;
        if (processedResponse && !researchHandled && !options.radioMode && researchCfg.guard !== 'off' && isRawToolLeak(processedResponse)) {
            if (researchCfg.guard === 'observe') {
                logger.info(`[Parser] (observe) a resposta é JSON de ferramenta cru ou vazio (${processedResponse.length} caracteres): seria trocada pelo aviso`);
            } else {
                logger.warn(`[Parser] a resposta ainda era JSON de ferramenta cru ou vazio (${processedResponse.length} caracteres): trocada pelo aviso`);
                processedResponse = TOOL_FAILED_TEXT;
                toolJsonReplaced = true;
            }
        }

        if (processedResponse) {
            const SPEAKER_PREFIX = /^(voc[eê]\s*\(yui\)|yui|you\s*\(yui\)|assistant|assistente)[:\s]+/i;
            processedResponse = processedResponse.replace(SPEAKER_PREFIX, '').trim();
            const userBareText = (options.searchPrompt || '').replace(/[-# ]+ctx.*$/si, '').trim().toLowerCase().substring(0, 80);
            const responseLower = processedResponse.toLowerCase().substring(0, 80);
            if (!researchHandled && userBareText.length > 10 && !antiEchoExempt(options.searchPrompt) && responseLower.startsWith(userBareText.substring(0, Math.min(userBareText.length, 40)))) {
                logger.warn('[ANTI-ECO] Resposta inicia com eco do usuário — descartando e regenerando.');
                processedResponse = await generateResponse(`(responda de forma diferente à mensagem): ${options.searchPrompt || prompt}`, channelId, { allowSearch: false, disableTools: true, guildId, sensitive: sensitiveChat, voice: voiceSpeak });
            }
            const lastAssistantEntries = getHistory(channelId, { sensitive: sensitiveChat }).filter(h => h.role === 'assistant').slice(-2);
            if (!researchHandled && lastAssistantEntries.length > 0) {
                const lastClean = lastAssistantEntries[lastAssistantEntries.length - 1].content?.replace(/\n-# .*$/gm, '').trim().toLowerCase() || '';
                const curClean = processedResponse.replace(/\n-# .*$/gm, '').trim().toLowerCase();
                // (a recusa fixa de voz, repetida em seguida, continua sendo a mesma frase: não se regenera)
                if (lastClean.length > 15 && curClean === lastClean && processedResponse !== VOICE_TOOL_REFUSAL) {
                    logger.warn('[ANTI-REPEAT] Resposta idêntica à anterior — descartando e regenerando.');
                    processedResponse = await generateResponse(`(responda de forma diferente, com outras palavras): ${options.searchPrompt || prompt}`, channelId, { allowSearch: false, disableTools: true, guildId, sensitive: sensitiveChat, voice: voiceSpeak });
                }
            }
            // Histórico da conversa: só a fala do próprio autor (sem ela, ex.: /chat_resumo, não grava nada).
            if (ownText) addToHistory(channelId, 'user', clampText(ownText, 300, { ellipsis: '' }));
            const floodSingle = /(.)\1{40,}/;
            const floodAlternating = /(.{1,3})\1{20,}/;
            if (floodSingle.test(processedResponse) || floodAlternating.test(processedResponse)) {
                logger.warn('[ANTI-FLOOD] Repetição excessiva detectada — colapsando.');
                processedResponse = processedResponse
                    .replace(/(.)\1{15,}/g, (_, ch) => ch.repeat(6))
                    .replace(/(.{1,3})\1{10,}/g, (_, pat) => pat.repeat(4));
            }
            // Sem corte silencioso: o envio divide a resposta em partes ou manda o texto completo em anexo (longReply.js).
            // Memória: SÓ a fala do próprio autor (nunca o log de terceiros do /chat_resumo nem o texto sem searchPrompt).
            // Roda ANTES do envio para saber se algo foi gravado de verdade (a promessa "anotei" só vale nesse caso).
            // Voz: o divisor de respostas longas não vale; o texto que vai ao chat é limitado (corte em fim de frase). O que será FALADO o
            // TTS decide depois, sobre o texto entregue.
            if (isVoice) processedResponse = clipForChat(processedResponse, 1900);
            // Voz: a transcrição é fala de terceiros ouvida por todos na call; nunca vira memória.
            const captureText = isVoice ? null : memoryCaptureText({ radioMode: options.radioMode === true, searchPrompt: options.searchPrompt, prompt, thirdPartyPrompt: options.thirdPartyPrompt === true, isVoice: interaction?.isVoice === true });
            const savedMemories = captureText ? await captureFromUserText(coreCtx, captureText) : 0;
            // A Yui não envia DM, não agenda e não guarda listas fora da memória: promessa dessas sai com aviso fixo.
            // Porta D — guarda final: uma resposta que ainda é SÓ promessa ("Vou pesquisar isso!") sem nenhuma ação feita nunca vai ao usuário. Vira um pedido de desculpas
            // que contém "Desculpe, tive um erro" (marcador que o histórico e o contexto já tratam como erro da IA, então a promessa não é guardada). Ofertas e
            // "já volto kkk" solto passam. YUI_RESEARCH_GUARD=observe só registra metadados; off desliga.
            let guardReplaced = false; // a guarda final trocou a promessa pelo aviso: no histórico em RAM isso conta como "erro da ia", nunca como fala da Yui
            if (researchCfg.guard !== 'off') {
                const guardInput = { hadAction: toolRan, userNeedsAnswer: directToYui && userNeedsAnswer(ownQuestion) };
                if (researchCfg.guard === 'observe') {
                    const seen = inspectFinalGuard(processedResponse, guardInput);
                    if (seen.replace) logger.info(`[Pesquisa] guarda final (observe): trocaria a resposta (motivo=${seen.reason} tipo=${seen.kind ?? '-'} forca=${seen.strength ?? '-'})`);
                    else if (seen.trim) logger.info(`[Pesquisa] guarda final (observe): tiraria a promessa que fecha a resposta (tipo=${seen.kind ?? '-'} forca=${seen.strength ?? '-'})`);
                } else {
                    const guarded = finalGuardDetailed(processedResponse, guardInput);
                    if (guarded.action === 'replace') {
                        logger.info('[Pesquisa] guarda final: a resposta era só uma promessa e foi trocada pelo aviso');
                        guardReplaced = true;
                    } else if (guarded.action === 'trim') {
                        logger.info('[Pesquisa] guarda final: a resposta fechava com uma promessa de pesquisa; só essa frase saiu');
                    }
                    processedResponse = guarded.text;
                }
            }
            processedResponse = applyPromiseNotice(processedResponse, { savedSomething: savedMemories > 0 });
            // Trava anti-alucinação: "mandei no chat", "agendei"... sem nenhuma ferramenta neste turno vira a correção honesta (limpezaResposta.js).
            if (!toolRan && !options.radioMode) processedResponse = corrigirAfirmacaoSemAcao(processedResponse, { acaoExecutada: false });
            noteProcessando('entregando');
            // Voz unificada: a ÚLTIMA porta. Recontagem da call AGORA (revalidar); se mudou ou venceu o prazo, só a frase fixa (ou nada) e sem commit.
            if (await portaDeEntregaVoz()) return;
            audCtl?.marcarInicio('entrega');
            const sentMessage = await unifiedReply(processedResponse);
            audCtl?.marcarFim('entrega');
            // Turno privado: o texto foi por DM; o "Processando..." do canal vira uma frase fixa (nunca o texto da resposta).
            if (audCtl?.nivel() === 'privado') {
                try { await unifiedReplyBase(sentMessage ? AVISO_DM_PRIVADA : AVISO_DM_FALHOU); } catch (_) { /* só um aviso fixo */ }
            }
            const delivery = unifiedReply.lastDelivery || { ok: false, mode: 'failed', parts: 1, sentParts: 0, durationMs: 0 };
            // [TTS-HOOK] Fala da resposta SÓ depois da entrega confirmada no chat (rastreabilidade: o texto escrito, com a menção de quem
            // pediu, sempre existe). Sem await: a síntese roda em segundo plano e nunca atrasa nem derruba a resposta. Só item de voz.
            if (voiceSpeak && delivery.ok && sentMessage) {
                try {
                    // DECISÃO DO DONO (Braga, 25/11/2026: "Aceito nuvem"): a fala de um turno PRIVADO pode usar TTS em NUVEM, do mesmo jeito que o texto
                    // privado já vai a provedores de IA em nuvem; por isso `sensitive` segue como está (na voz o coreCtx é o do servidor,
                    // então é sempre false). O que muda: no turno privado o TTS consulta `audienciaOk` ANTES DE CADA FRASE e reconta a call
                    // agora; convidado que entrou depois do último portão = a fala para. Turno público: nada novo.
                    speakVoiceReply({ guildId, userId, text: processedResponse, transcript: options.voiceTranscript, sensitive: coreCtx.memoryScope === 'personal', requestedAt: options.voiceRequestedAt, fromVoice: true, ...(audCtl?.nivel() === 'privado' ? { audienciaOk: () => audCtl.audienciaOk() } : {}) });
                } catch (_) { /* a fala nunca derruba a resposta de texto */ }
            }
            // PONTO "APÓS ENTREGA" do histórico: a resposta só entra no buffer se foi entregue, e em cópia aparada
            // (não o texto inteiro de 20 mil caracteres). Se o envio falhou, fica o marcador de erro.
            if (ownText) {
                // Pesquisa: no histórico entra só a linha curta do agente (nunca a promessa nem o texto derivado da web; no privado, uma linha neutra).
                // (a guarda final trocou a promessa pelo aviso: no histórico isso vale "erro da ia", nunca a fala do aviso)
                addToHistory(channelId, 'assistant', delivery.ok ? historyCopy((guardReplaced || toolJsonReplaced) ? ERROR_MARKER : (researchHistoryLine ?? processedResponse), { parts: delivery.parts }) : 'erro da ia');
                recordMainExchange(processedResponse, delivery, { webSearchUsed, genMeta });
                // A ponte de conversa (processo único; com o cérebro separado quem grava é ele, no chat.commit): só a conversa comum entregue, em texto, na DM do dono.
                if (delivery.ok && !isRemoteTurn(currentContext()) && !guildId && !isVoice && !toolRan && !webSearchUsed && genMeta?.usedSearch !== true && !guardReplaced && !toolJsonReplaced
                    && !isErrorReply(processedResponse) && !isUnsafeForContext(processedResponse) && ponteLigada()
                    && ehConversaPrivadaDoDono({ ctx: coreCtx, call: { chatter: options.chatter === true, thirdParty: options.thirdPartyPrompt === true }, o: { radioMode: options.radioMode === true } })) {
                    try { registrarNaPonte({ origem: 'dm', pergunta: ownText, resposta: processedResponse }); } catch (_) { /* a ponte nunca derruba a entrega */ }
                }
            }
            // Uma linha por entrega, só metadados (nunca o conteúdo).
            logger.info(formatDeliveryLog({
                chars: processedResponse.length,
                parts: delivery.parts,
                sentParts: delivery.sentParts,
                mode: delivery.mode,
                ok: delivery.ok,
                channelKind: guildId ? 'servidor' : 'DM',
                durationMs: Date.now() - startTime,
                deliveryMs: delivery.durationMs,
                provider: genMeta.provider,
                model: genMeta.model,
                finishReason: genMeta.finishReason,
                continuations: genMeta.continuations ?? 0
            }));
            // Pesquisa em conversa PRIVADA: o resultado (texto derivado da web, a pedido de alguém na DM ou no app) não é gravado no historico.txt; entra só a linha neutra.
            savePromptToHistory(promptForDiskHistory(prompt, { thirdPartyPrompt: options.thirdPartyPrompt === true }), userTag, userId, researchPrivate ? (researchHistoryLine || 'Pesquisei na web a pedido do usuário (conversa privada) e respondi.') : processedResponse, interaction);

        }

    } catch (error) {
        // Cérebro separado (etapa 5): o cérebro não respondeu (fora do ar e não voltou a tempo). Aviso claro, nada no histórico nem no contexto.
        if (isCerebroUnavailable(error)) {
            logger.warn(`[Fila] Cérebro indisponível: pedido respondido com o aviso (tipo=${type}).`);
            const turnNow = currentContext();
            if (isRemoteTurn(turnNow)) turnNow.discard();
            await unifiedReply(CEREBRO_UNAVAILABLE_TEXT);
            return;
        }
        // logger (não console): a tarefa roda o node em janela oculta e o console se perde; o log de arquivo guarda só código e mensagem limpa.
        logger.error(`[Fila] Erro ao processar o pedido (tipo=${type}, código=${error?.code || error?.response?.status || 'n/d'}): ${scrubLogText(error?.message, 200)}`);
        addToHistory(channelId, 'assistant', 'erro da ia');
        await unifiedReply('⚠️ Desculpe, tive um erro ao processar seu pedido. Tente novamente.');
        recordErrorExchange(unifiedReply.lastDelivery);
    } finally {
        audCtl?.finalizar(); // voz unificada: limpa o temporizador do prazo e emite a linha única [VOZ-LAT]
        pararDeDigitar(); // sempre: o "digitando" não pode sobrar depois do turno (sucesso, erro ou retorno antecipado)
        soltarProcessando(); // o turno terminou (entregue, com erro ou com o aviso): o "Processando..." guardado sai
        setTimeout(runQueueSafely, 1000);
    }
}
// processQueue sem await: uma exceção ANTES do try do item (ou dentro do próprio processQueue) virava "unhandled rejection" e deixava isProcessing preso
// (nenhum pedido seguinte era processado). Aqui a fila é liberada e o próximo item é agendado; o item que falhou já saiu da fila (sem laço).
function runQueueSafely() {
    let pending;
    try { pending = processQueue(); } catch (err) { pending = Promise.reject(err); }
    Promise.resolve(pending).catch((err) => {
        logger.error(`[Fila] A fila falhou fora do tratamento do item (a fila foi liberada): ${scrubLogText(err?.message, 160)}`);
        if (processingQueue.length > 0) {
            // Ainda há gente esperando: a fila continua "ocupada" até o próximo ciclo. Com isProcessing falso, um pedido novo dentro desse 1 s abria um SEGUNDO consumidor
            // (o addToQueue chama runQueueSafely quando não está processando) e o temporizador abria outro: itens rodando ao mesmo tempo.
            isProcessing = true;
            notifyQueueUpdate();
            const timer = setTimeout(runQueueSafely, 1000);
            if (typeof timer.unref === 'function') timer.unref();
        } else {
            isProcessing = false;
            notifyQueueUpdate();
        }
    });
}
// ── Limites da fila da IA (TG-10/C10) ──────────────────────────────────────────────────────────────────────────────
// A fila é serial e antes não tinha teto: um usuário (ou uma enxurrada de menções) podia segurar todos os outros.
const QUEUE_REFUSAL_TEXT = 'Você já tem pedidos na fila, ou a fila está cheia. Espere a resposta e tente de novo.';
const QUEUE_NOTICE_COOLDOWN_MS = 30_000; // no máximo um aviso de recusa a cada 30 s por usuário
const QUEUE_NOTICE_DELETE_MS = 10_000;   // o aviso some sozinho
const queueNoticeAt = new Map();         // usuário -> instante do último aviso de recusa
const queueMax = (env = process.env) => envInt(env?.YUI_QUEUE_MAX, 30, 1, 1000);
const queueMaxPerUser = (env = process.env) => envInt(env?.YUI_QUEUE_MAX_PER_USER, 2, 1, 100);

/**
 * A fila recusa este pedido? Sim quando já há YUI_QUEUE_MAX (30) pedidos esperando ou YUI_QUEUE_MAX_PER_USER (2) deste usuário.
 * Voz e rádio ficam de fora (têm limitador e prazo próprios). O item que está sendo processado já saiu da fila e não conta.
 * Devolve { total, mine } ou null.
 */
const exemptFromQueueLimit = (options) => options?.voice === true || options?.radioMode === true;
function queueRefusalFor(userId, options, env = process.env) {
    if (exemptFromQueueLimit(options)) return null;
    // Os itens de voz e de rádio esperam na mesma fila, mas têm limitador e prazo próprios: não gastam as vagas dos pedidos de texto.
    const waiting = processingQueue.filter((it) => !exemptFromQueueLimit(it.options));
    const mine = waiting.reduce((n, it) => n + (it.userId === userId ? 1 : 0), 0);
    if (waiting.length >= queueMax(env) || mine >= queueMaxPerUser(env)) return { total: waiting.length, mine };
    return null;
}

/** Este usuário ainda pode receber um aviso de recusa? No máximo um a cada 30 s (as demais recusas só vão para o log). Sem timer. */
function shouldAnnounceRefusal(userId, now = Date.now()) {
    const last = queueNoticeAt.get(userId) ?? -Infinity;
    if (now - last < QUEUE_NOTICE_COOLDOWN_MS) return false;
    queueNoticeAt.set(userId, now);
    if (queueNoticeAt.size > 500) {
        for (const [id, at] of queueNoticeAt) if (now - at >= QUEUE_NOTICE_COOLDOWN_MS) queueNoticeAt.delete(id);
    }
    return true;
}

async function refuseQueueRequest(interaction, type, userId, refusal, options = {}) {
    logger.info(`[Fila] Pedido recusado: fila=${refusal.total} do_usuario=${refusal.mine} tipo=${type}`);
    // Conversa espontânea (chatter): a pessoa não chamou a Yui, então um "você já tem pedidos na fila" não faz sentido. Só o log.
    if (options?.chatter === true) return;
    try {
        if (type === 'mention') {
            // Quem manda 100 menções não recebe 98 respostas do bot (isso chegaria ao limite de taxa do Discord): só a primeira de cada 30 s.
            if (!shouldAnnounceRefusal(userId)) return;
            const notice = await interaction.reply({ content: QUEUE_REFUSAL_TEXT, allowedMentions: { parse: [] }, fetchReply: true, failIfNotExists: false });
            if (notice && typeof notice.delete === 'function') {
                const timer = setTimeout(() => {
                    try { notice.delete().catch(() => {}); } catch (_) { /* aviso já apagado */ }
                }, QUEUE_NOTICE_DELETE_MS);
                if (typeof timer.unref === 'function') timer.unref();
            }
            return;
        }
        // Comando de barra: a interação precisa ser respondida (senão o Discord mostra "O aplicativo não respondeu").
        if (interaction.deferred || interaction.replied) {
            await interaction.editReply({ content: QUEUE_REFUSAL_TEXT, allowedMentions: { parse: [] } });
        } else {
            await interaction.reply({ content: QUEUE_REFUSAL_TEXT, ephemeral: true, allowedMentions: { parse: [] } });
        }
    } catch (err) {
        logger.warn(`[Fila] Aviso de recusa não enviado: ${scrubLogText(err?.message, 100)}`);
    }
}

async function addToQueue(prompt, interaction, type, options = {}) {
    let userTag, userId;
    const channelId = interaction.channelId;
    if (type === 'mention') {
        userTag = interaction.author.tag;
        userId = interaction.author.id;
    } else {
        userTag = interaction.user.tag;
        userId = interaction.user.id;
    }
    // Fila cheia ou usuário com pedidos demais: recusa ANTES de adiar a resposta, com aviso limitado (um a cada 30 s por usuário).
    const refusal = queueRefusalFor(userId, options);
    if (refusal) {
        await refuseQueueRequest(interaction, type, userId, refusal, options);
        return;
    }
    if (type !== 'mention' && !interaction.deferred && !interaction.replied) {
        const isPublic = options.public === true;
        await interaction.deferReply({ ephemeral: !isPublic });
        // O defer cede o turno ao laço de eventos: comandos de barra simultâneos do mesmo usuário passavam TODOS pela checagem de cima antes
        // de algum deles entrar na fila (o teto de 2 por usuário e o de 30 no total não valiam). Confere de novo; daqui até o push não há
        // mais nenhum await. Já adiado, a recusa edita a resposta. (B1)
        const again = queueRefusalFor(userId, options);
        if (again) {
            await refuseQueueRequest(interaction, type, userId, again, options);
            return;
        }
    }
    const queueEntry = { prompt, interaction, type, userTag, userId, channelId, options };
    // Voz unificada: o item de voz entra antes dos itens que NÃO são de voz ainda não iniciados (ordem entre os de voz mantida). O item em
    // andamento já saiu do array e nunca é tocado; continua um consumidor só. Desligada a chave, é o push de sempre.
    const voicePriority = options?.voice === true && interaction?.isVoice === true && vozUnificadaOn();
    if (voicePriority) inserirItemVoz(processingQueue, queueEntry); else processingQueue.push(queueEntry);
    notifyQueueUpdate();
    if (!isProcessing) {
        runQueueSafely();
    } else {
        if (type === 'mention' && !options.radioMode && !options.chatter) {
            const queuePosition = voicePriority ? processingQueue.indexOf(queueEntry) + 1 : processingQueue.length;
            try {
                const queueMsg = await interaction.reply({
                    content: `Sua solicitação está na fila. Posição: ${queuePosition}.`,
                    fetchReply: true,
                    failIfNotExists: false
                });
                if (queueMsg && typeof queueMsg.delete === 'function') {
                    setTimeout(() => {
                        try { queueMsg.delete().catch(() => {}); } catch (_) {}
                    }, 10000);
                }
            } catch (err) {
                console.warn('[QueueMessage] Erro ao enviar aviso de fila:', err.message);
            }
        }
    }
}
// Lacunas do painel, item 6 (26/11/2026): mostrar o modelo, mostrar o modelo no "pensando" e as novas tentativas vêm do COFRE (YUI_IA_MOSTRAR_MODELO,
// YUI_IA_MOSTRAR_MODELO_PENSANDO e YUI_IA_RETENTATIVAS), lidos a cada uso. Os update* abaixo só mudam o valor de reserva em memória (usado sem ajuste no
// cofre): o painel do Discord não os chama mais (grava no cofre, src/core/ajustesPeloDiscord.js); sobraram para os testes.
let globalShowModel = false;
function updateShowModel(value) {
    globalShowModel = value;
    console.log(`[CONFIG] show_model atualizado para ${value}`);
}
function getShowModel() {
    return lerAjusteIa(VARIAVEIS_GERAIS.showModel) ?? globalShowModel;
}
let globalShowModelThinking = false;
function updateShowModelThinking(value) {
    globalShowModelThinking = value;
    console.log(`[CONFIG] show_model_thinking atualizado para ${value}`);
}
function getShowModelThinking() {
    return lerAjusteIa(VARIAVEIS_GERAIS.showModelThinking) ?? globalShowModelThinking;
}
let globalErrorRetries = 0;
function updateErrorRetries(value) {
    globalErrorRetries = value;
    console.log(`[CONFIG] error_retries atualizado para ${value}`);
}
function getErrorRetries() {
    return lerAjusteIa(VARIAVEIS_GERAIS.errorRetries) ?? globalErrorRetries;
}
// Muda a BASE em memória de um campo (o cofre, quando tem ajuste, continua vencendo na leitura). Só os testes e os provedores sem item no cofre usam.
function updateProviderSetting(provider, key, value) {
    if (providerSettings[provider] && providerSettings[provider][key] !== undefined) {
        if (key === 'max_tokens' && !Object.prototype.hasOwnProperty.call(maxTokensAntesDoPainel, provider)) maxTokensAntesDoPainel[provider] = ajustesDaCadeia.base(provider, 'max_tokens');
        providerSettings[provider][key] = value;
        if (key === 'max_tokens') {
            const n = Number(value);
            if (Number.isInteger(n) && n >= 64 && n <= 8192) painelMaxTokens[provider] = n;
            else delete painelMaxTokens[provider];
        }
        console.log(`[CONFIG] ${provider}.${key} atualizado para ${value}`);
        return true;
    }
    return false;
}
function getProviderSettings() {
    return providerSettings;
}
export const getAllMcpTools = () => ALL_MCP_TOOLS;
export {
    stripThinking, addToQueue, setOnQueueUpdate, setDiscordClient,
    setChannelPersona, setChannelChatter, getChannelSettings,
    updateProviderSetting, getProviderSettings, updateShowModel, getShowModel,
    updateShowModelThinking, getShowModelThinking, updateErrorRetries,
    getErrorRetries, generateResponse, getServerPrompt, setServerPrompt,
    resetServerPrompt, getDisabledTools, isToolDisabled, setServerToolEnabled,
    resetServerTools, getServerSettings, setServerEveryoneMention,
    setServerUpdateChannel, setServerLastChannel, applyReplyMaxTokensEnv,
    buildToolsPayload, buildToolsDefinition, voiceToolBlocked, voiceToolBlockedPorAudiencia, clearVoiceHistory,
    gameInfoErrorText, musicDeliveryText,
    coerceReplyContent, clampToolData, commentText, isSystemReply, aiDeadlineMs, anonymousTextTooBig,
    queueRefusalFor, refuseQueueRequest, uploadLimitLabel, videoUploadVerdict, explainFailedUpload, musicLabel,
    addToHistory, getHistory,
    // Cérebro separado (etapa 5): o /yui também conversa pelo cérebro; os fatos do canal vão no chat.turn.
    createAskTurnForCerebro, channelFactsForCerebro, cerebroTurnFacts, withCerebroModelFooter,
    // Agente de pesquisa: runResearchFor é a entrada única para quem pesquisa fora da fila (ask.js, app/API); o resto é exportado para teste.
    runResearchFor, isDirectToYui, writtenToolCallToJson, searchFailureNote, TOOLCALL_SCAN_MAX
};

export default {
    stripThinking,
    addToQueue,
    setOnQueueUpdate,
    setDiscordClient,
    setChannelPersona,
    setChannelChatter,
    getChannelSettings,
    updateProviderSetting,
    getProviderSettings,
    updateShowModel,
    getShowModel,
    updateShowModelThinking,
    getShowModelThinking,
    updateErrorRetries,
    getErrorRetries,
    generateResponse,
    getServerPrompt,
    setServerPrompt,
    resetServerPrompt,
    getAllMcpTools: () => ALL_MCP_TOOLS,
    getDisabledTools,
    isToolDisabled,
    setServerToolEnabled,
    resetServerTools,
    getServerSettings,
    setServerEveryoneMention,
    setServerUpdateChannel,
    setServerLastChannel,
    clearVoiceHistory,
};
