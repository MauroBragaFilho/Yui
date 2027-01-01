// Prompt de sistema da conversa do Discord (etapa 5, docs/arquitetura/ETAPA3_DONOS_E_CONTRATO.md §8): as partes PURAS que o bot (processo único,
// handlers/llmHandler.js generateResponse e buildToolsDefinition) e o cérebro (chat.turn, src/cerebro/conversa.js) montam do MESMO jeito.
//
// Por que aqui: com o cérebro separado (YUI_CEREBRO_EXTERNO=true) quem monta o prompt da conversa é o cérebro (persona, memória, histórico e a
// oferta de ferramentas são decisões dele); no processo único continua sendo o llmHandler. Os dois chamam estas funções, então o texto que
// chega ao modelo é o mesmo nos dois modos (persona única). UMA FONTE SÓ (etapa 6, pedido da Liz): o generateResponse do llmHandler não tem
// mais cópia nenhuma do texto; ele chama buildConversationSystemPrompt com os dados do Discord. Os textos foram MOVIDOS do llmHandler sem
// nenhuma mudança (conferido byte a byte pelo retrato do que o processo único manda ao provedor, em 19 situações, antes e depois; e
// tests/test-chat-turn-unidade.js compara o prompt do bot e o do cérebro para a mesma situação).
//
// O que vem do Discord (configuração do canal, que é do bot: prompt do servidor, persona e humor do canal, estado do rádio, ferramentas
// ligadas no servidor) chega como DADO de entrada. Nada aqui importa o bot nem o discord.js (tests/test-core-import-graph.js).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import legacyConfig from '../../config/index.js';
import { applyPersona, applyVoicePersona, publicPersonaText } from '../persona.js';
import { isOwnerId } from '../permissions.js';
import { NEVER_PROMISE_RULE, TOOLS_INTRO_LINE, TOOLS_SEARCH_DECISION, SEARCH_WEB_EXTRA_EXAMPLES } from './llmSafety.js';
import { lerChavesVoz } from '../politicaAudiencia.js';
import { readResearchConfig, privateSearchAllowed } from './researchAgent.js';
import { semCodigoLigado } from '../orquestracao/semCodigo.js';
import { semanaLigada } from '../../integrations/google/config.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const MCP_TOOLS_FILE = path.join(here, '../../data/mcp_tools.json');

// A regra "toda resposta é FINAL" do [REGRAS] sem citar nenhuma ferramenta: chamadas com as ferramentas fechadas (voz, /yui, a síntese da pesquisa, pesquisa desligada)
// não podem ter "search_web" no prompt de sistema (a IA entenderia que a oferece). Com a ferramenta disponível vale a NEVER_PROMISE_RULE completa, do llmSafety.
export const NEVER_PROMISE_RULE_NO_TOOLS = 'Toda resposta tem de ser FINAL: nunca diga que vai pesquisar, verificar ou voltar depois ("vou pesquisar", "um segundo", "já volto"), porque você não consegue mandar nada depois. Responda com o que sabe ou diga que não sabe.';

/** Resposta quando TODOS os provedores de IA falharam (o contexto por horas a reconhece como erro da IA: contextStore.isErrorReply). */
export const LIMITS_REACHED_TEXT = '⚠️ Tive um erro ao processar seu pedido: nenhuma das IAs que eu uso respondeu agora (pode ser limite de uso ou serviço fora do ar). Tenta de novo daqui a alguns minutos.';

/**
 * Bloco [MODO RÁDIO] do servidor (a música que toca na call). '' sem rádio tocando, pausada ou carregando. Nunca lança.
 * @param {object|null} radioSession  a sessão do rádio do servidor (music/radioDatabase.js getSession), que é do bot
 */
export function radioPromptBlock(radioSession) {
    try {
        if (radioSession && (radioSession.status === 'PLAYING' || radioSession.status === 'PAUSED' || radioSession.status === 'BUFFERING') && radioSession.currentTrack) {
            const track = radioSession.currentTrack;
            const statusStr = radioSession.status === 'PAUSED' ? 'pausada' : radioSession.status === 'BUFFERING' ? 'carregando' : 'tocando';
            const posStr = radioSession.currentIndex >= 0 ? `#${radioSession.currentIndex + 1}` : '';
            const totalStr = Array.isArray(radioSession.playlist) ? `${radioSession.playlist.length}` : '0';
            let musicInfo = `\n[MODO RÁDIO / MÚSICA ATUAL NO SERVIDOR]:\n- Você está conectada na chamada de voz deste servidor com o Modo Rádio ativo.\n- Status da reprodução: ${statusStr}.\n- Faixa atual (${posStr} de ${totalStr}): "${track.title}" — Artista: "${track.artist}"`;
            if (track.album) musicInfo += ` (Álbum: "${track.album}")`;
            if (Array.isArray(radioSession.playlist) && radioSession.playlist.length > 1) {
                const nextIdx = radioSession.currentIndex + 1;
                if (nextIdx < radioSession.playlist.length) {
                    const nextTrack = radioSession.playlist[nextIdx];
                    musicInfo += `.\n- Próxima música da fila: "${nextTrack.title}" — Artista: "${nextTrack.artist}"`;
                }
            }
            musicInfo += `.\n[INSTRUÇÕES SOBRE O MODO RÁDIO NO CHAT]:\n1) Se o usuário perguntar o que está tocando, qual música é essa, quem está cantando ou sobre a playlist atual, responda informando os dados acima de forma natural.\n2) Se o usuário pedir no chat para você controlar o rádio (ex: pular música, pausar, passar para a próxima, parar) ou adicionar/tocar uma música nova no rádio, informe a ele que para controlar ou adicionar músicas no rádio ele deve usar os botões do menu do Modo Rádio (o painel de embed) ou o comando de voz na call.`;
            return musicInfo;
        }
    } catch (_) { /* rádio com dado estranho: sem o bloco */ }
    return '';
}

/**
 * Bloco de override do canal (persona e humor definidos pelo /yui-persona do canal, que é configuração do bot). '' sem nada definido.
 * @param {string|{instruction?: string, mood?: string}|null} settings  o que o bot guarda para o canal (channel_settings.json)
 */
export function channelPersonaBlock(settings) {
    const channelPersona = (typeof settings === 'string') ? settings : settings?.instruction;
    const channelMood = settings?.mood;
    if (!channelPersona && !channelMood) return '';
    let overrideMsg = `\n\n====================================================================================\n[⚠️ ALERTA IMPORTANTE DO SISTEMA: DEFINIÇÕES DO CANAL]\n`;
    if (channelPersona) {
        overrideMsg += `MESCLE SUA PERSONALIDADE DANDO PRIORIDADE A ESSA NOVA PERSONALIDADE/INSTRUÇÃO:
>>> ${channelPersona} <<<
VOCÊ DEVE ADERIR A ESSA NOVA PERSONA ACIMA DE TUDO.\n`;
    }
    if (channelMood) {
        overrideMsg += `\nESTADO EMOCIONAL/HUMOR ATUAL (MUDE SUA FORMA DE FALAR DE ACORDO):
>>> ${channelMood} <<<\n`;
    }
    overrideMsg += `====================================================================================\n`;
    return overrideMsg;
}

/**
 * Com a escrita no Google ligada (YUI_GOOGLE_ESCRITA=ativo), a Yui CRIA eventos na agenda do dono, mas só pelo CÓDIGO (pedido reconhecido + texto do anúncio + "sim"):
 * a conversa comum não pode dizer "não consigo inserir eventos" (caso de 29/11) nem fingir que criou. Desligada, a regra não existe e nada muda.
 * Caso de 30/12: ela escrevia a própria confirmação ("Confirma? Responda sim") e prometia que "o sistema vai mandar"; o "sim" não tinha efeito. Com YUI_SEM_CODIGO, criar é na hora.
 */
export function agendaGoogleRule(env = process.env) {
    if (String(env?.YUI_GOOGLE_ESCRITA ?? '').trim().toLowerCase() !== 'ativo') return '';
    const alterar = String(env?.YUI_GOOGLE_ALTERAR ?? '').trim().toLowerCase() === 'ativo'
        ? " O dono também pode pedir direto \"muda o evento X para 15h\", \"pinta o evento X de verde\", \"cancela o evento X\" e \"apaga a tarefa X\": o sistema acha o item e faz; mudar horário, cancelar e apagar ele mostra antes e só faz depois da confirmação" + (semCodigoLigado(env) ? "" : " (cancelar e apagar pedem \"sim\" com um código)") + ". NUNCA diga que só consegue criar, nem afirme que mudou, cancelou ou apagou algo por conta própria: quem faz é o sistema."
        : '';
    const semFingir = " NUNCA escreva você mesma a confirmação (\"Confirma? Responda sim\") nem prometa que o sistema vai mandar uma: se a confirmação do sistema não apareceu na conversa, nada foi feito e o \"sim\" não tem efeito.";
    const semana = semanaLigada(env) ? " Para organizar a semana, o dono pede \"organiza minha semana\": o sistema acha os horários livres, sugere um para cada tarefa aberta e só marca depois do \"sim\"." : '';
    if (semCodigoLigado(env)) return "\n[AGENDA DO GOOGLE]: Você CONSEGUE criar eventos na agenda do Google do dono (e tarefas): com o dia e a hora ditos (\"coloca na agenda dentista amanhã às 10h\"), o sistema cria na hora. Falta o dia ou a hora? Pergunte só isso. Se for um anúncio, peça que ele cole o TEXTO (você não abre links nem posts): o sistema mostra o que leu e só cria depois do \"sim\". NUNCA diga que não consegue inserir eventos nem afirme que criou um evento por conta própria: quem cria é o sistema. Compromisso, evento e qualquer pedido de agenda ou calendário vão para a AGENDA (ela avisa no celular dele); lembrete é só quando ele pede lembrete ou aviso." + semFingir + alterar + semana;
    return "\n[AGENDA DO GOOGLE]: Você CONSEGUE criar eventos na agenda do Google do dono (e tarefas), mas só pelo sistema, com confirmação: se ele pedir \"adiciona esse evento no meu calendário\", peça que cole o TEXTO do anúncio (você não abre links nem posts) com data, horário e local, ou diga o dia e a hora; o sistema monta o evento, mostra título, data, horário e local e só cria depois do \"sim\". NUNCA diga que não consegue inserir eventos nem afirme que criou um evento por conta própria: quem cria é o sistema, depois do \"sim\". Compromisso, evento e qualquer pedido de agenda ou calendário vão para a AGENDA (ela avisa no celular dele); lembrete é só quando ele pede lembrete ou aviso." + semFingir + alterar + semana;
}

const nivelDoZap = (env) => {
    const v = String(env?.YUI_WHATSAPP ?? '').trim().toLowerCase();
    return v === 'leitura' || v === 'ativo' ? v : '';
};

/**
 * Com o WhatsApp ligado (YUI_WHATSAPP), a conversa comum não pode fingir que leu ou enviou: quem faz é o código. Desligado, a regra não existe e nada muda.
 * Texto neutro, sem ensinar a pedir: vai também no prompt de servidor e de call, onde pode não ser o dono.
 */
export function whatsappRule(env = process.env) {
    if (!nivelDoZap(env)) return '';
    return "\n[WHATSAPP]: Quem lê e envia mensagens de WhatsApp é o sistema, só para o dono e só em conversa particular; você não faz isso por conta própria. NUNCA diga que enviou, vai enviar ou leu uma mensagem de WhatsApp.";
}

/** Só para a conversa particular do dono quando a fala dele cita o WhatsApp e o código não a reconheceu: como pedir, sem negar acesso nem inventar. '' fora disso. */
export function comoPedirWhatsApp(texto, env = process.env) {
    const nivel = nivelDoZap(env);
    if (!nivel) return '';
    const fala = String(texto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (!/(?<![a-z0-9])(?:whats ?app|whatsap|whats|zap ?zap|zap|wpp)(?![a-z0-9])/.test(fala)) return '';
    return "\n\n[WHATSAPP DO DONO]: O sistema lê e resume o WhatsApp do dono quando ele pede de um jeito que reconhece: \"o que chegou no zap?\", \"resume a conversa com NOME no zap\", \"resume o grupo NOME no zap\" ou \"mais do zap\". Se a fala dele chegou até você, nada foi lido nem enviado agora. Nunca diga que você não tem acesso ao WhatsApp nem invente o que chegou; se ele queria ler, sugira uma dessas frases. "
        + (nivel === 'ativo' ? "Para enviar: \"manda no WhatsApp para NOME: TEXTO\", com prévia e o \"sim\" dele." : "Enviar está desligado.");
}

/**
 * A regra de ferramentas de um pedido de VOZ. Não mora em persona/yui-voz.md porque muda a cada turno: com o dono sozinho na call a lista da voz abre (YUI_VOZ_TOOLS), e a
 * persona mandando "não use ferramentas por voz" anulava a lista; com outra pessoa na call continua tudo fechado, e aí ela precisa dizer que isso é só pelo chat de texto.
 */
export const VOZ_COM_FERRAMENTAS = 'as ferramentas listadas mais abaixo VALEM por voz nesta conversa. Se pedirem algo que uma delas faz, chame a ferramenta no formato explicado lá, em vez de dizer que só faz pelo chat (as regras de fala do modo voz são para o que você diz, não para a chamada). Se pedirem algo que nenhuma delas faz, diga em uma frase que isso é só pelo chat de texto.';
export const VOZ_SEM_FERRAMENTAS = 'não use ferramentas nem comandos nesta conversa por voz: se pedirem algo assim (baixar, buscar, gerar imagem, entrar ou sair da call), diga em uma frase que isso você faz só pelo chat de texto.';
/** `abertas`: true = há ferramentas neste passo; false = nenhuma; null = não tocar no assunto (o passo que só refaz uma resposta). */
export const regraDeFerramentasDaVoz = (abertas, env = process.env) => (abertas === null ? ''
    // na voz unificada ela sai da call pela marca [SAIR], logo abaixo
    : `\n[FERRAMENTAS POR VOZ]: ${abertas === true ? VOZ_COM_FERRAMENTAS : lerChavesVoz(env).unificada ? VOZ_SEM_FERRAMENTAS.replace('entrar ou sair da call', 'entrar em outra call') : VOZ_SEM_FERRAMENTAS}`);

/**
 * O que fazer com a resposta que não cabe na fala. Também muda com a chave: na voz de sempre o texto inteiro já vai ao chat; na voz unificada (YUI_VOZ_UNIFICADA) ela só
 * fala, e o que é para ler ou a saída da chamada ela pede com uma marca, que o código cumpre (handlers/entregaFalada.js).
 */
export const VOZ_LONGA = 'se a resposta seria longa (lista, código, passo a passo, link), dê só o essencial em uma frase e diga que o resto está no chat.';
export const VOZ_MARCAS = 'conteúdo longo (lista, código, passo a passo, plano, receita, link): diga só o essencial em uma frase e termine com a marca [ESCREVER]. O sistema tira a marca da fala e manda o conteúdo completo por escrito para a pessoa. Sem a marca nada é mandado: nunca diga que algo está ou vai estar no chat sem ela, e não a use em conversa comum. Se a pessoa pedir para você sair da chamada ou desligar, ou se despedir para ir embora, despeça-se em uma frase curta e termine com a marca [SAIR]. Só a marca desliga: sem ela você continua na chamada, então nunca diga que está saindo ou encerrando sem ela. [ESCREVER] e [SAIR] não são ferramentas: valem sempre.';
export const regraDoEscritoNaVoz = (env = process.env) => `\n[POR ESCRITO]: ${lerChavesVoz(env).unificada ? VOZ_MARCAS : VOZ_LONGA}`;

/**
 * O prompt de sistema da conversa, SEM a definição de ferramentas (que depende do provedor: ver toolsDefinitionText).
 * A ordem é a de sempre: base (prompt do servidor ou o padrão) + identidade pública + imagem + anti-repetição; a persona do contexto (troca só o
 * bloco de identidade); o ambiente; o rádio; as regras; o override do canal; o conhecimento de jogos (utils/knowledgeBase.js: público, vai nos dois
 * prompts); a memória (só no prompt "com memória": provedor anônimo nunca a recebe); por último o bloco de voz (a memória é texto de terceiros e não
 * pode diluir as regras de fala).
 * @returns {{ withMemory: string, withoutMemory: string }}
 */
export function buildConversationSystemPrompt({
    serverPrompt = null, persona = undefined, guildName = null, channelName = null, radioBlock = '', noToolRule = false,
    channelSettings = null, memoryBlock = '', voice = false, voiceTools = false, config = legacyConfig, conhecimento = '',
} = {}) {
    let baseSystemPrompt = (serverPrompt || config.systemPrompt || config.ai?.systemPrompt || "") + "\n[IDENTIDADE — REGRA DE PRIORIDADE MÁXIMA]: " + publicPersonaText() + "\n[IMAGEM/VISÃO]: Você cria imagens novas com generate_image (pedido vago: invente um prompt criativo). Não enxerga nem edita imagens enviadas.\n[ANTI-REPETIÇÃO]: Não repita frases entre mensagens seguidas.";
    // Personalidade por contexto (Yui Core): só há override para o dono em DM/canal
    // privado e para o app; no Discord público segue a persona original.
    baseSystemPrompt = applyPersona(baseSystemPrompt, persona);
    if (config.sendEnvironmentInfo && (guildName || channelName)) {
        baseSystemPrompt += `\n[CONTEXTO DO AMBIENTE]: Você está conversando no servidor Discord "${guildName || 'DM'}" no canal/chat "#${channelName || 'Chat'}".`;
    }
    if (radioBlock) baseSystemPrompt += radioBlock;
    baseSystemPrompt += "\n[REGRAS]: Você não tem acesso a cargos, membros, logs nem regras do servidor (diga que não sabe). Pelo Discord você NÃO mexe em arquivos, pastas nem programas do computador do dono (criar, editar, apagar, mover, rodar comandos): se pedirem, diga que isso só pelo app Yui Desktop (ou pelo app do celular) e oriente a abrir o app, sem prometer nem fingir que fez. Código aberto: https://github.com/MauroBragaFilho/Yui (cite se pedirem). Se o histórico tiver 'erro da ia', a resposta anterior falhou: peça desculpas rápido e pergunte de novo. " + (noToolRule ? NEVER_PROMISE_RULE_NO_TOOLS : NEVER_PROMISE_RULE) + "\n[RESPOSTAS LONGAS E LIMITES]: Se pedirem uma lista ou um texto longo, escreva COMPLETO, sem se limitar ao \"curto\": o sistema divide em várias mensagens sozinho. NUNCA escreva \"Parte N de M\" nem peça para o usuário mandar um ponto ou um \"continua\" para você seguir. Você não envia DM, não agenda avisos nem guarda nada por conta própria (listas salvas só o sistema faz, quando a pessoa pede «anota na lista X: itens»); não prometa isso (nada de \"te aviso depois\", \"anotei\", \"te mando mais tarde\"). Se a pessoa mandar o conteúdo na própria mensagem (lista, texto), trabalhe com ele agora e entregue o resultado na resposta: não recuse nem prometa guardar. Nunca invente link de download: sem fonte confirmada, diga que não consegue confirmar o link." + agendaGoogleRule() + whatsappRule();
    baseSystemPrompt += channelPersonaBlock(channelSettings);
    if (conhecimento) baseSystemPrompt += `\n${conhecimento}`;
    // A memória (pessoal ou não) só vai para provedores identificados, nunca para os anônimos.
    let withoutMemory = baseSystemPrompt;
    if (memoryBlock) {
        baseSystemPrompt += memoryBlock;
    }
    // Voz: antes do bloco de fala, se as ferramentas valem ou não NESTE turno (a persona de voz não fala mais disso).
    const regraDaVoz = voice === true ? regraDeFerramentasDaVoz(voiceTools) + regraDoEscritoNaVoz() : '';
    baseSystemPrompt += regraDaVoz;
    withoutMemory += regraDaVoz;
    // Voz: o bloco [MODO VOZ] é o ÚLTIMO do prompt de sistema (depois do override do canal e da memória, que é texto de terceiros e
    // não pode diluir as regras de fala). Vale para os dois prompts: com e sem memória (provedores anônimos).
    if (voice === true) {
        baseSystemPrompt = applyVoicePersona(baseSystemPrompt);
        withoutMemory = applyVoicePersona(withoutMemory);
    }
    return { withMemory: baseSystemPrompt, withoutMemory };
}

// A pesquisa na web é OFERECIDA ao modelo nesta conversa? Em conversa sensível (DM, canal privado do dono, app) só quando o YUI_PRIVATE_SEARCH libera este usuário;
// senão a ferramenta seria recusada na hora e o modelo prometeria pesquisar (C7). Nunca lança.
// Conversa espontânea (`chatter`: a Yui entrando sozinha no canal) nunca pesquisa nem gasta a cota de quem só falou: a ferramenta nem é oferecida (só com o agente ligado;
// com YUI_RESEARCH_ENABLED=false vale o ramo antigo, que não distinguia). Com o agente desligado o privado também sempre recusa, então a ferramenta não é oferecida lá.
export function searchOfferedFor({ sensitive = false, userId = null, chatter = false } = {}) {
    try {
        const cfg = readResearchConfig();
        if (chatter === true && cfg.enabled) return false;
        if (sensitive !== true) return true;
        return cfg.enabled && privateSearchAllowed(cfg.privateSearch, { isOwner: isOwnerId(userId) });
    } catch (_) { return sensitive !== true; }
}

/**
 * Texto da definição de ferramentas (o formato JSON que os provedores sem ferramentas nativas seguem).
 * @param {Array<object>} activeTools  as ferramentas oferecidas (objetos do mcp_tools.json), já filtradas
 * @param {string[]} disabled          os nomes que NÃO estão disponíveis (os exemplos deles saem)
 */
export function toolsDefinitionText(activeTools, disabled) {
    let toolList = '';
    let exampleList = '';
    let idx = 1;
    for (const t of activeTools) {
        const f = t.function;
        if (!f.textual_triggers) continue;
        toolList += `\n${idx}. **${f.name}**: ${f.description}\n`;
        toolList += `   - ${f.textual_triggers}\n`;
        toolList += `   - Args: ${f.textual_args}\n`;
        idx++;
    }
    const examplesMap = {
        download_audio:  'User: "Baixe pra mim https://youtu.be/..."\nResponse: { "thought": "User quer baixar audio.", "tool": "download_audio", "args": { "url": "https://youtu.be/..." } }',
        download_video:  'User: "Baixa esse vídeo https://www.instagram.com/reel/..."\nResponse: { "thought": "User quer baixar vídeo.", "tool": "download_video", "args": { "url": "https://www.instagram.com/reel/..." } }',
        search_game:     'User: "Arruma o torrent do GTA V"\nResponse: { "thought": "User quer jogo GTA V.", "tool": "search_game", "args": { "game_name": "Grand Theft Auto V" } }',
        search_web:      'User: "Pesquise sobre Hytale"\nResponse: { "thought": "User quer info externa (Web).", "tool": "search_web", "args": { "query": "Hytale game information news" } }\n' + SEARCH_WEB_EXTRA_EXAMPLES,
        show_bot_menu:   'User: "Yui, abra o menu interativo de ajuda por favor"\nResponse: { "thought": "User pediu explicitamente para abrir o menu visual de ajuda.", "tool": "show_bot_menu", "args": { "context": "geral" } }',
        generate_image:  'User: "gera uma imagem de um gato spacial"\nResponse: { "thought": "User quer uma imagem gerada por IA.", "tool": "generate_image", "args": { "prompt": "a space cat floating in galaxy, cinematic, detailed fur, neon lights", "negative_prompt": "nsfw, nude, explicit, gore, violence, blood, adult content, 18+, pornographic, sexual, disturbing, hentai, r18" } }',
        check_steam:     'User: "Elden Ring ta em promo na steam?"\nResponse: { "thought": "User quer saber preço de Elden Ring.", "tool": "check_steam", "args": { "game": "Elden Ring" } }',
        check_game_info: 'User: "qual a nota de Elden Ring?"\nResponse: { "thought": "User quer info geral do jogo.", "tool": "check_game_info", "args": { "game": "Elden Ring" } }\nUser: "quanto tempo pra zerar Baldur\u0027s Gate 3?"\nResponse: { "thought": "User quer tempo de jogo.", "tool": "check_game_info", "args": { "game": "Baldur\u0027s Gate 3" } }',
        check_pc_compatibility: 'User: "meu pc com rtx 3060 e 16gb roda cyberpunk?"\nResponse: { "thought": "User quer saber se roda.", "tool": "check_pc_compatibility", "args": { "game": "Cyberpunk 2077", "gpu": "RTX 3060", "ram": "16 GB" } }\nUser: "requisitos de GTA VI"\nResponse: { "thought": "User quer requisitos do jogo.", "tool": "check_pc_compatibility", "args": { "game": "GTA VI" } }',
        convert_currency:'User: "quanto ta 50 dolares em reais?"\nResponse: { "thought": "User quer converter 50 USD para BRL.", "tool": "convert_currency", "args": { "amount": 50, "from": "USD", "to": "BRL" } }',
        get_current_music:'User: "Yui, baixe a musica do meu status"\nResponse: { "thought": "User quer baixar música tocando no seu status.", "tool": "get_current_music", "args": { "download": true } }\nUser: "oq eu to escutando no status"\nResponse: { "thought": "User quer saber música do seu status.", "tool": "get_current_music", "args": { "download": true } }',
    };
    for (const [name, example] of Object.entries(examplesMap)) {
        if (!disabled.includes(name)) exampleList += `\n${example}\n`;
    }
    // Pesquisa ligada no servidor: a introdução cita a web e a 3ª regra manda chamar search_web NA HORA (nunca "vou pesquisar"). Desligada: nada disso entra.
    const searchOn = !disabled.includes('search_web');
    const introLine = searchOn ? TOOLS_INTRO_LINE : 'Use-as quando o usuário pedir para baixar algo ou buscar um jogo.';
    const searchDecisionLine = searchOn ? `\n${TOOLS_SEARCH_DECISION}` : '';
    return `\n--- FERRAMENTAS DISPONÍVEIS ---\nVocê tem acesso às seguintes ferramentas para executar ações reais.\n${introLine}\n${toolList}\n--- INSTRUÇÃO DE PENSAMENTO E DECISÃO ---\nAntes de responder, ANALISE:\n1. O usuário quer apenas conversar ou uma informação que você já sabe? -> Responda apenas com texto (Sem JSON).\n2. O usuário quer uma AÇÃO ESPECÍFICA (Download, Busca Web)? -> Responda com JSON.${searchDecisionLine}\n\nFORMATO PARA USO DE FERRAMENTA (JSON):\n{\n  "thought": "Pensamento ultra-curto (1 a 3 palavras para economizar tokens, ex: 'baixar audio')",\n  "tool": "nome_da_ferramenta",\n  "args": { ...argumentos... }\n}\n\nEXEMPLOS:${exampleList}\nUser: "Como você está?"\nResponse: Estou bem, e você?\n\n---------------------------------------\n`;
}

/**
 * A definição de ferramentas em versão CURTA, para um modelo pequeno com contexto de 4096 tokens (a rota privada com IA local, core/ai/localPrivada.js): o nome, a primeira frase da
 * descrição e os argumentos de cada ferramenta, mais a regra de quando chamar. O formato da chamada é o MESMO da definição completa (um JSON { thought, tool, args } em texto), então o
 * despachante da fila o lê igual. Só entra a ferramenta que a definição completa também ofereceria.
 * @param {Array<object>} activeTools  as ferramentas oferecidas (objetos do mcp_tools.json), já filtradas
 * @param {string[]} disabled          os nomes que NÃO estão disponíveis
 */
export function toolsCompactText(activeTools, disabled = []) {
    const linhas = [];
    for (const t of activeTools) {
        const f = t?.function;
        if (!f?.name || !f.textual_triggers) continue;
        const frase = String(f.description ?? '').split(/(?<=[.!?])\s/)[0].replace(/\s+/g, ' ').trim().slice(0, 110);
        linhas.push(`- ${f.name}: ${frase} | Args: ${String(f.textual_args ?? '').replace(/\s+/g, ' ').slice(0, 200)}`);
    }
    const searchOn = !disabled.includes('search_web');
    return `\n--- FERRAMENTAS (versão curta) ---\nConversa comum, ou algo que você já sabe: responda só com texto, sem JSON.\nPedido de uma AÇÃO desta lista: responda SOMENTE com o JSON { "thought": "motivo curto", "tool": "nome", "args": { ... } } e nada mais; nunca prometa a ação em texto.\n${searchOn ? 'Pediu para pesquisar na web ou ver novidades: chame search_web na hora.\n' : ''}${linhas.join('\n')}\n`;
}

/** As ferramentas do mcp_tools.json (código versionado, só leitura). [] se não der para ler. */
export function loadMcpTools(file = MCP_TOOLS_FILE) {
    try {
        const list = JSON.parse(fs.readFileSync(file, 'utf8'));
        return Array.isArray(list) ? list : [];
    } catch (_) {
        return [];
    }
}

/**
 * A definição de ferramentas a partir dos NOMES que o bot diz estarem ligados no servidor (configuração dele: interruptores do
 * /yui-ferramentas, AutoMod, lista de exceções) e das regras do CÉREBRO para a oferta da pesquisa (conversa privada, espontânea).
 * Mesma saída do buildToolsDefinition do bot para a mesma situação (conferido no teste).
 * @param {{ allTools: object[], active: string[], disabled: string[], offerSearch: boolean }} p
 */
export function toolsDefinitionFromNames({ allTools, active, disabled, offerSearch, compact = false }) {
    const activeSet = new Set(active);
    const off = offerSearch ? [...disabled] : [...disabled, 'search_web'];
    const list = allTools.filter((t) => activeSet.has(t?.function?.name) && !off.includes(t.function.name));
    return compact === true ? toolsCompactText(list, off) : toolsDefinitionText(list, off);
}
