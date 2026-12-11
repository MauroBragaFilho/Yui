// Interpretador do rádio por voz (modo DIRECT). Puro: sem rede, sem Discord.
// Regra: o COMEÇO da frase manda. "toca Para Elisa" é pedido de música (ADD) mesmo com "para" no título;
// as palavras de controle (pausa, para, pula...) só valem no começo da frase (depois da cortesia) ou em frase curta (até 4 palavras).

const COURTESY_RE = /^(?:por favor|por gentileza|pf|pfv|please|yui|yuin|ei|oi|olá|ola|ok|então|entao|agora|pode|poderia|podia|consegue|vai|vamos|bora|aí|ai|mano|cara|bro|velho|ó|olha|certo|beleza|e aí|e ai)(?=[\s,.!?:;-]|$)[\s,.!?:;-]*/i;
const PLAY_VERB_RE = /^(?:me\s+)?(?:toca|tocar|toque|bota|botar|bote|coloca|colocar|coloque|adiciona|adicionar|adicione|pesquisa|pesquisar|pesquise|reproduz|reproduzir|reproduza|solta|soltar|solte)\s+(.+)$/i;
const MAX_SHORT_WORDS = 4;

const PREVIOUS_REST_RE = /^(?:a\s+|o\s+|essa\s+)?(?:(?:música|musica|faixa)\s+)?anterior$/i;
const NEXT_REST_RE = /^(?:a\s+|o\s+)?(?:próxima|proxima|próximo|proximo)(?:\s+(?:música|musica|faixa))?$/i;
const RESUME_REST_RE = /^(?:o\s+som|a\s+música|a\s+musica|o\s+rádio|o\s+radio|a\s+rádio|a\s+radio|som|música|musica)$/i;

// Ordem importa (a primeira que casar vale), igual à lista antiga.
const CONTROLS = [
    ['PAUSE', /(?:pausa|pausar|pause|espera|silêncio|silencio|para um pouco|dá um tempo|da um tempo|hold|cala a boca|cala boca)/i],
    ['STOP', /(?:parar rádio|parar radio|parar|pare o rádio|pare o radio|pare a música|pare a musica|pare|para a música|para a musica|para|desliga a música|desliga a musica|desliga o rádio|desliga o radio|desliga|stop|cancela|fechar|encerrar)/i],
    ['LEAVE', /(?:sair da call|saia da call|sai da call|sair do canal|saia do canal|sai do canal|sair da cal|saia da cal|sai da cal|sai daqui|sair|saia|sai|vaza|vazar|desconectar|desconecta|tchau|até logo|ate logo)/i],
    ['NEXT', /(?:próxima música|proxima musica|próxima|proxima|passa essa|passa|passar|pula|skip|avançar|avancar|troca|muda música|muda musica|mudar música|mudar musica)/i],
    ['PREVIOUS', /(?:música anterior|musica anterior|voltar música|voltar musica|anterior|voltar)/i],
    ['SHUFFLE', /(?:embaralhar|modo aleatório|modo aleatorio|shuffle|misturar|ordem aleatória|ordem aleatoria|ativar aleatorio|ativar modo aleatorio|ativar shuffle)/i],
    ['LOOP', /(?:repetir música|repetir musica|modo de repetição|modo de repeticao|repetir|loop)/i],
    ['INFO', /(?:que música é essa|que musica e essa|qual o nome dessa música|qual o nome dessa musica|quem tá cantando|quem ta cantando|nome da música|nome da musica)/i],
    ['QUEUE', /(?:mostra a fila|ver fila|lista de músicas|lista de musicas|quais músicas tem|quais musicas tem|ver a lista|mostra a lista)/i],
    ['RESUME', /(?:voltar a tocar|volta a tocar|solta o som|solta a música|solta a musica|despausar|retomar|continua|tocar|play)/i]
];
const CONTROL_START_RES = CONTROLS.map(([type, re]) => [type, new RegExp(`^(?:${re.source})(?=[\\s,.!?:;]|$)`, 'i'), new RegExp(`\\b(?:${re.source})\\b`, 'i')]);

function stripCourtesy(text) {
    let t = text;
    for (let i = 0; i < 6; i++) {
        const next = t.replace(COURTESY_RE, '');
        if (next === t) break;
        t = next;
    }
    return t.trim();
}

function cleanQuery(rest) {
    let query = String(rest || '').trim();
    query = query.replace(/^(?:a\s+música\s+|a\s+musica\s+|o\s+som\s+de\s+|a\s+faixa\s+)/i, '');
    // Só enfeites no FIM da frase ("toca roxette por favor"); um "tipo" ou "mano" no meio do título fica.
    query = query.replace(/(?:[\s,]+(?:então|entao|cara|por favor|pf|pfv|aí|ai|mano|bro|velho))+[\s.!?]*$/i, '').trim();
    query = query.replace(/[.,!?:;]+$/, '').trim();
    return query;
}

function parseRadioIntent(text) {
    if (!text || typeof text !== 'string') return null;

    const lowered = text.toLowerCase().replace(/\s+/g, ' ').trim();
    const core = stripCourtesy(lowered);
    if (!core) return null;
    const coreNoPunct = core.replace(/[.,!?:;\s]+$/, '');

    // 1) Começa com verbo de tocar: o resto é o pedido (título), salvo quando o resto é um controle.
    const playMatch = coreNoPunct.match(PLAY_VERB_RE);
    if (playMatch) {
        const rest = playMatch[1].trim();
        if (PREVIOUS_REST_RE.test(rest)) return { type: 'PREVIOUS' };
        if (NEXT_REST_RE.test(rest)) return { type: 'NEXT' };
        if (RESUME_REST_RE.test(rest)) return { type: 'RESUME' };
        const query = cleanQuery(rest);
        if (query.length >= 2) return { type: 'ADD', query };
        return null;
    }

    // 2) Controles: no começo da frase, ou em frase curta (até 4 palavras).
    const words = coreNoPunct.split(' ').filter(Boolean).length;
    const isShort = words <= MAX_SHORT_WORDS;
    for (const [type, startRe, anywhereRe] of CONTROL_START_RES) {
        if (startRe.test(coreNoPunct) || (isShort && anywhereRe.test(coreNoPunct))) return { type };
    }

    const removeMatch = coreNoPunct.match(/(?:^|\b)(?:remover|tira|tirar|apagar|deletar)\s+(?:o\s+volume\s+|a\s+música\s+|a\s+faixa\s+|música\s+|faixa\s+|número\s+|numero\s+)?(\d+)\b/i);
    if (removeMatch) {
        return { type: 'REMOVE', position: parseInt(removeMatch[1], 10) };
    }

    return null;
}

export { parseRadioIntent };
export default { parseRadioIntent };
