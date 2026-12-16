// O CONTROLADOR do rádio por voz (Modo Alexa): a IA só escolhe qual ferramenta do rádio chamar; quem executa é o bot. UMA fonte só para o prompt e
// para o pedido ao Gateway, nos dois modos: no processo único o bot o faz com o Gateway dele; com o cérebro separado, o cérebro (chat.radio).
// As ferramentas são as do src/music/radioMCPTools.json (só dados). Nada aqui importa o Discord.
import fs from 'node:fs';

/** Quanto o controlador pode demorar com o cérebro separado (quem falou está esperando a música). */
export const PRAZO_DO_RADIO_MS = 45_000;

export const RADIO_CONTROLLER_PROMPT = "Você é o controlador automático do player de rádio de música (Modo Alexa).\n" +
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

const ARQUIVO_DAS_FERRAMENTAS = new URL('../../music/radioMCPTools.json', import.meta.url);
let ferramentas = null;
/** As ferramentas do rádio (lidas uma vez). */
export function ferramentasDoRadio() {
    ferramentas ??= JSON.parse(fs.readFileSync(ARQUIVO_DAS_FERRAMENTAS, 'utf8'));
    return ferramentas;
}

/** O pedido do rádio ao Gateway, com as ferramentas nativas. Devolve a resposta do Gateway como ela vem. */
export function pedirAoControlador(gateway, { pedido, historico = [], tools = ferramentasDoRadio(), maxTokens, temperature, sensitive = false }) {
    const paraApi = sanitizeToolsForApi(tools);
    return gateway.chat({
        model: 'auto',
        messages: [{ role: 'system', content: RADIO_CONTROLLER_PROMPT }, ...historico, { role: 'user', content: pedido }],
        max_tokens: maxTokens,
        temperature,
        ...(paraApi ? { tools: paraApi, tool_choice: 'auto' } : {}),
    }, { sensitive });
}
