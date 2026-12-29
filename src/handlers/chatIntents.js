// Funções de baixo risco acionadas por conversa (e não só por comando), decididas pelo CÓDIGO como a Porta I (imagem):
//   Porta N (memória própria): "o que você sabe de mim?", "esquece a lembrança #3", "esquece que eu gosto de X", "apaga tudo que sabe de mim" (com confirmação).
//   Porta R (resumo do chat):  "yui resume as últimas 50 mensagens", "faz um resumo da conversa".
// Módulo puro: sem Discord, sem rede, sem ler o .env no import. As dependências (memória, contexto) entram por parâmetro, para testar offline.
//
// Regras (docs/content_pt/CONVERSA_E_COMANDOS.md): só pedido DIRETO à Yui, em texto (nada de voz, rádio, anexo, log de terceiros nem ferramentas desligadas);
// pergunta sobre capacidade ("você consegue apagar...?"), negação e link não disparam; apagar TUDO exige confirmação em até 2 minutos;
// em canal público a lista de lembranças NÃO é exibida (só a contagem): o conteúdo só aparece na DM ou no comando efêmero.

import { NOTA_DAS_COPIAS } from '../core/memory/copiasAntigas.js';
import { ehRespostaDoWhatsApp } from '../core/marcasDoHistorico.js';

export const CHAT_INTENT_MAX_CHARS = 300;
const PENDING_MS = 2 * 60 * 1000;
const SUMMARY_COOLDOWN_MS = 60 * 1000;
export const SUMMARY_DEFAULT = 20;
export const SUMMARY_MIN = 5;
export const SUMMARY_MAX = 100;

function fold(text) {
    return String(text ?? '').normalize('NFC').normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/** Remove menção, o nome da Yui e vocativos do começo ("ei yui,", "@yui") e "por favor" do fim. */
function stripAddressing(text) {
    let t = String(text ?? '').replace(/<@!?\d+>/g, ' ').replace(/\s+/g, ' ').trim();
    t = t.replace(/^(?:e a[ií]|ei|oi|ol[aá]|opa|fala|salve)[\s,!.]+/i, '');
    t = t.replace(/^@?yui\b[\s,:!.-]*/i, '');
    t = t.replace(/^(?:por favor|pf|pfv|pls|please)[\s,:!.-]*/i, '');
    t = t.replace(/[\s,.!?]*\b(?:por favor|pf|pfv|pls|please)\b[\s,.!?]*$/i, '').trim();
    return t;
}

/** Porta de entrada comum: devolve o texto limpo ou '' quando o contexto nunca deve disparar. */
function gate(text, ctx = {}) {
    const { voice = false, direct = false, radioMode = false, disableTools = false, thirdPartyPrompt = false, hasAttachment = false } = ctx;
    if (typeof text !== 'string' || !text.trim()) return '';
    if (voice || radioMode || disableTools || thirdPartyPrompt || hasAttachment || !direct) return '';
    if (/\n[\s\S]*\n[\s\S]*\n/.test(text)) return '';
    const clean = stripAddressing(text);
    if (!clean || clean.length > CHAT_INTENT_MAX_CHARS) return '';
    if (/https?:\/\//i.test(clean)) return '';
    return clean;
}

// Pergunta de capacidade/ajuda e negação: nunca é ordem.
const NOT_AN_ORDER_RE = /\b(?:nao|nunca|como|consegue|sera que|por ?que|quando|onde|quanto tempo|da pra|ser capaz)\b/i;

// ── Porta N: memória ────────────────────────────────────────────────────────────────────────────────────────────
const VIEW_RES = [
    /\bo que (?:voce |vc |tu )?(?:sabe|lembra|guardou|tem guardado|anotou)\b[^.!?\n]{0,30}\b(?:de|sobre|a respeito de)\s+mim\b/i,
    /\b(?:mostra|mostre|ver|veja|lista|liste|me (?:mostra|mostre|fala|diz|lista))\b[^.!?\n]{0,25}\b(?:minhas? (?:memorias?|lembrancas?)|minha memoria)\b/i,
    /\bquais (?:sao )?(?:as )?minhas (?:memorias|lembrancas)\b/i
];
const FORGET_ID_RE = /\b(?:esquece|esqueca|apaga|apague|remove|remova|tira|tire|deleta|delete|exclui|exclua)\b[^.!?\n]{0,25}?\b(?:lembranca|memoria)\s*(?:numero\s*|no\s*|#)?(\d{1,7})\b/i;
const FORGET_ALL_RES = [
    /\b(?:apaga|apague|esquece|esqueca|limpa|limpe|deleta|delete|exclui|exclua|zera|zere)\b[^.!?\n]{0,20}?\b(?:tudo|toda|todas|todos)\b[^.!?\n]{0,30}?\b(?:sobre mim|de mim|minha memoria|minhas (?:memorias|lembrancas)|que (?:voce )?(?:sabe|lembra|guardou)|que tem (?:de mim|guardado))\b/i,
    /\b(?:apaga|apague|limpa|limpe|zera|zere|deleta|delete)\b\s+(?:toda\s+)?(?:a\s+)?minha\s+memoria\b/i
];
const FORGET_TEXT_RE = /^(?:esquece|esqueca)\s+que\s+(.{4,200})$/i;
const CONFIRM_RE = /^(?:sim|confirmo|confirma|pode|pode sim|pode apagar|apaga|apague|isso|isso mesmo|tenho certeza|quero)(?:[\s,.!]+(?:apagar|apaga|tudo|sim|confirmo|pode))*[\s.!]*$/i;
const CANCEL_RE = /^(?:nao|cancela|cancelar|cancele|deixa|deixa pra la|melhor nao|esquece|espera|para)\b/i;
const FILLER = new Set(['quando', 'sobre', 'esse', 'essa', 'isso', 'aquilo', 'falei', 'disse', 'tinha', 'para', 'pelo', 'pela', 'voce', 'mais', 'muito']);

/** Palavras (4+ letras, sem acento) do trecho que a pessoa quer esquecer. */
export function forgetTokens(text) {
    return [...new Set(fold(text).toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 4 && !FILLER.has(w)))];
}

/**
 * Pedido de memória por conversa.
 * @param {string} text
 * @param {object} ctx  direct/voice/radioMode/... e `pendingForgetAll` (há um "apagar tudo" aguardando confirmação desta pessoa)
 * @returns {{kind:'none'|'view'|'forget_id'|'forget_text'|'forget_all'|'confirm_forget_all'|'cancel_forget_all', id?:number, tokens?:string[], reason:string}}
 */
export function detectMemoryIntent(text, ctx = {}) {
    const clean = gate(text, ctx);
    if (!clean) return { kind: 'none', reason: 'contexto ou texto não serve' };
    const folded = fold(clean);
    const bare = folded.replace(/^[\s,.!?]+|[\s,.!?]+$/g, '');
    if (ctx.pendingForgetAll) {
        if (CONFIRM_RE.test(bare)) return { kind: 'confirm_forget_all', reason: 'confirmação' };
        if (CANCEL_RE.test(bare)) return { kind: 'cancel_forget_all', reason: 'cancelou' };
        return { kind: 'none', reason: 'outra conversa' }; // a confirmação pendente expira ao falar de outra coisa
    }
    if (NOT_AN_ORDER_RE.test(folded)) return { kind: 'none', reason: 'pergunta, negação ou como-fazer' };
    if (FORGET_ALL_RES.some(re => re.test(folded))) return { kind: 'forget_all', reason: 'apagar tudo' };
    const byId = folded.match(FORGET_ID_RE);
    if (byId) return { kind: 'forget_id', id: Number.parseInt(byId[1], 10), reason: 'por número' };
    if (VIEW_RES.some(re => re.test(folded))) return { kind: 'view', reason: 'ver a memória' };
    const byText = bare.match(FORGET_TEXT_RE);
    if (byText) {
        const tokens = forgetTokens(byText[1]);
        if (tokens.length > 0) return { kind: 'forget_text', tokens, reason: 'por texto' };
    }
    return { kind: 'none', reason: 'não é pedido de memória' };
}

// Confirmação pendente de "apagar tudo" (em RAM; some ao reiniciar, de propósito).
const pending = new Map(); // userId -> expiresAt
const confirmados = new Set(); // userId cujo "sim" já chegou e ainda está na fila
export function setForgetAllPending(userId, now = Date.now()) { confirmados.delete(String(userId)); pending.set(String(userId), now + PENDING_MS); }
export function hasForgetAllPending(userId, now = Date.now()) {
    const until = pending.get(String(userId));
    if (!until) return false;
    if (now > until) { clearForgetAllPending(userId); return false; }
    return true;
}
export function clearForgetAllPending(userId) { confirmados.delete(String(userId)); pending.delete(String(userId)); }

// Para a porta de entrada: só desistência inteira ("não", "deixa pra lá"); "não sei que filme ver" é outro assunto.
const SO_DESISTIR_RE = /^(?:nao|cancela|cancelar|cancele|deixa|deixa pra la|melhor nao|esquece|para)(?:[\s,.!]+(?:nao|apaga|apagar|cancela|deixa|obrigado|obrigada|pra la))*[\s.!]*$/i;
const RESPOSTA_MAX_CHARS = 60;

/**
 * Para a porta de entrada das mensagens: a confirmação de "apagar tudo" vale só para a MENSAGEM SEGUINTE. O que não for confirmar nem
 * desistir descarta a pendência, para um "sim" dito depois sobre outro assunto não apagar nada.
 * `dirigida: false` (canal de servidor, sem chamar a Yui) nunca confirma. Depois de um "sim" visto, a mensagem de trás não o desfaz na fila.
 */
export function observarParaApagarTudo(userId, text, { comAnexo = false, dirigida = true } = {}) {
    if (!hasForgetAllPending(userId) || confirmados.has(String(userId))) return;
    const bruto = String(text ?? '');
    const dito = bruto.length > 4 * RESPOSTA_MAX_CHARS ? '' : fold(stripAddressing(bruto)).replace(/^[\s,.!?]+|[\s,.!?]+$/g, '');
    const curta = !comAnexo && dirigida && dito !== '' && dito.length <= RESPOSTA_MAX_CHARS;
    if (curta && CONFIRM_RE.test(dito)) confirmados.add(String(userId));
    else if (!(curta && SO_DESISTIR_RE.test(dito))) clearForgetAllPending(userId);
}

// As entradas da pessoa no registro de uso (historico.txt) saem junto. A função vem de quem chama (este arquivo não tem imports).
async function apagarRegistroDeUso(wipeHistory, userId) {
    if (typeof wipeHistory !== 'function') return { removidas: 0, nota: '' };
    try {
        const removidas = await wipeHistory(userId);
        return { removidas, nota: `\n-# Registro de uso do bot (historico.txt): ${removidas} registro(s) seu(s) apagado(s).` };
    } catch (_) {
        return { removidas: 0, falhou: true, nota: '\n-# Não consegui apagar o seu registro de uso (historico.txt) agora. Peça de novo daqui a pouco.' };
    }
}
const LIST_BUDGET = 1800;
const LINE_MAX = 180;

function listLines(rows) {
    const lines = [];
    let used = 0;
    for (const r of rows) {
        const line = `**#${r.id}** · \`${r.type}\` — ${String(r.content).replace(/\s+/g, ' ').trim().slice(0, LINE_MAX)}`;
        if (used + line.length + 1 > LIST_BUDGET) break;
        lines.push(line);
        used += line.length + 1;
    }
    const hidden = rows.length - lines.length;
    return hidden > 0 ? `${lines.join('\n')}\n(+${hidden} lembrança(s) não exibida(s))` : lines.join('\n');
}

/**
 * Executa o pedido de memória. Nunca lança. `handled:false` => segue para o modelo (ex.: "esquece que ..." sem nenhuma lembrança parecida).
 * @param {object} intent  retorno de detectMemoryIntent
 * @param {object} deps    { userId, isDM, enabled, scopeLabel, memoryCtx, memory:{listMemories,forget,forgetAll}, wipeContext?, wipeHistory?, audit?, now? }
 *                         pendingKey? (chave da confirmação de "apagar tudo"; padrão userId) e platform? (da auditoria; padrão 'discord')
 *                         (as funções da memória podem devolver o valor ou uma promessa: com o cérebro separado elas pedem ao cérebro)
 */
export async function runMemoryIntent(intent, deps) {
    const { userId, isDM = false, enabled = false, scopeLabel = '', memoryCtx, memory, wipeContext, wipeHistory, audit, now = Date.now(), pendingKey = userId, platform = 'discord' } = deps;
    try {
        if (intent.kind === 'cancel_forget_all') {
            clearForgetAllPending(pendingKey);
            return { handled: true, text: 'Tudo bem, não apaguei nada. 🙂' };
        }
        if (intent.kind === 'confirm_forget_all') {
            clearForgetAllPending(pendingKey);
            const n = enabled ? await memory.forgetAll(memoryCtx) : 0;
            const removedContext = typeof wipeContext === 'function' ? await wipeContext(userId) : 0;
            const registro = await apagarRegistroDeUso(wipeHistory, userId);
            try { audit?.('memory.forgetAll.chat', { userId, platform }, { memories: n, contextTurns: removedContext }); } catch (_) { /* auditoria nunca derruba */ }
            if (!enabled && removedContext === 0 && registro.removidas === 0) return { handled: true, text: `🧠 O sistema de memória da Yui está desativado no momento.${registro.falhou ? registro.nota : ''}` };
            const extra = removedContext > 0 ? ` e ${removedContext} fala(s) do contexto das conversas recentes` : '';
            return { handled: true, text: `🗑️ Apaguei ${n} lembrança(s) da sua memória${extra}.${registro.nota}${NOTA_DAS_COPIAS}` };
        }
        if (!enabled) return { handled: true, text: '🧠 O sistema de memória da Yui está desativado no momento.' };

        if (intent.kind === 'forget_all') {
            setForgetAllPending(pendingKey, now);
            return { handled: true, text: '⚠️ Isso apaga **toda** a sua memória comigo (e as falas recentes guardadas como contexto), e não dá para desfazer.\nPara confirmar, responda **sim, apagar tudo** em até 2 minutos. Para desistir, é só dizer **não**.' };
        }
        if (intent.kind === 'view') {
            const rows = await memory.listMemories(memoryCtx, { limit: 25 });
            if (!rows.length) return { handled: true, text: 'Ainda não guardei nada sobre você. Diga algo como “lembra que eu gosto de Sultan RS” e eu anoto.' };
            if (!isDM) {
                return { handled: true, text: `Tenho ${rows.length} lembrança(s) sobre você. Aqui o canal é público, então não mostro o conteúdo: me chama no privado ou usa \`/yui-memoria ver\` (só você vê).` };
            }
            return { handled: true, text: `🧠 **O que eu lembro sobre você**\n${listLines(rows)}\n\n-# ${scopeLabel}\n-# Para apagar uma: “esquece a lembrança #número”. Para apagar tudo: “apaga tudo que você sabe de mim”.` };
        }
        if (intent.kind === 'forget_id') {
            const ok = await memory.forget(memoryCtx, intent.id);
            return { handled: true, text: ok ? `🗑️ Lembrança #${intent.id} apagada.` : `Não encontrei a lembrança #${intent.id} na sua memória.` };
        }
        if (intent.kind === 'forget_text') {
            const rows = await memory.listMemories(memoryCtx, { limit: 200 });
            const hits = rows.filter(r => { const c = fold(r.content).toLowerCase(); return intent.tokens.every(t => c.includes(t)); });
            if (hits.length === 0) return { handled: false, text: '' }; // pode ser só uma frase solta ("esquece que eu falei isso"): segue para o modelo
            if (hits.length === 1) {
                const ok = await memory.forget(memoryCtx, hits[0].id);
                return { handled: true, text: ok ? '🗑️ Pronto, esqueci essa lembrança.' : 'Não consegui apagar essa lembrança agora.' };
            }
            if (!isDM) return { handled: true, text: `Achei ${hits.length} lembranças parecidas. Diga qual com “esquece a lembrança #número” (os números estão em \`/yui-memoria ver\`).` };
            return { handled: true, text: `Achei ${hits.length} lembranças parecidas. Diga qual: “esquece a lembrança #número”.\n${listLines(hits.slice(0, 10))}` };
        }
        return { handled: false, text: '' };
    } catch (_) {
        return { handled: true, text: 'Não consegui mexer na sua memória agora. Tenta de novo daqui a pouco.' };
    }
}

// ── Porta R: resumo do chat ─────────────────────────────────────────────────────────────────────────────────────
const SUMMARY_VERB_RE = /\b(?:resume|resuma|resumir|resumo)\b/i;
const SUMMARY_TARGET_RE = /\b(?:conversa|chat|canal|mensagem|mensagens|papo|discussao)\b/i;
const WHAT_HAPPENED_RE = /\bo que (?:rolou|aconteceu|foi falado|falaram)\b[^.!?\n]{0,25}\b(?:aqui|no chat|no canal|na conversa)\b/i;

/** Pedido de resumo do canal por conversa. `amount` fica entre SUMMARY_MIN e SUMMARY_MAX (padrão 20, como o /chat_resumo). */
export function detectSummaryRequest(text, ctx = {}) {
    const clean = gate(text, ctx);
    if (!clean) return { explicit: false, reason: 'contexto ou texto não serve' };
    const folded = fold(clean);
    if (NOT_AN_ORDER_RE.test(folded)) return { explicit: false, reason: 'pergunta ou negação' };
    const asks = (SUMMARY_VERB_RE.test(folded) && SUMMARY_TARGET_RE.test(folded)) || WHAT_HAPPENED_RE.test(folded);
    if (!asks) return { explicit: false, reason: 'não pede resumo do chat' };
    const m = folded.match(/\b(\d{1,3})\s*(?:ultimas?\s*)?(?:mensagem|mensagens)\b/) || folded.match(/\bultimas?\s*(\d{1,3})\b/);
    const n = m ? Number.parseInt(m[1], 10) : SUMMARY_DEFAULT;
    return { explicit: true, amount: Math.max(SUMMARY_MIN, Math.min(SUMMARY_MAX, n)), reason: 'resumo do chat' };
}

const summaryHits = new Map(); // userId -> último pedido
/** 1 resumo por pessoa por minuto (cada um custa uma chamada de IA); o dono não tem limite. */
export function takeSummaryQuota(userId, { isOwner = false, now = Date.now() } = {}) {
    if (isOwner) return { ok: true };
    const key = String(userId ?? 'anon');
    const last = summaryHits.get(key);
    if (last !== undefined && now - last < SUMMARY_COOLDOWN_MS) return { ok: false, retryAfterMs: SUMMARY_COOLDOWN_MS - (now - last) };
    summaryHits.set(key, now);
    if (summaryHits.size > 5000) { for (const [k, v] of summaryHits) if (now - v > SUMMARY_COOLDOWN_MS) summaryHits.delete(k); }
    return { ok: true };
}

/**
 * Tira do log o que não é conversa: o próprio pedido de resumo (a última fala de quem pediu) e os "Processando..." da Yui.
 * @param {Array} messagesAsc mensagens em ordem cronológica
 */
export function pickMessagesToSummarize(messagesAsc, { requesterId, amount = SUMMARY_DEFAULT } = {}) {
    const list = (Array.isArray(messagesAsc) ? messagesAsc : []).filter(m => m && !(m.author?.bot && /processando/i.test(String(m.content ?? '')) && !ehRespostaDoWhatsApp(m.content))); // a do WhatsApp fica: é por ela que o toLogEntries tira o pedido
    for (let i = list.length - 1; i >= 0; i--) {
        const m = list[i];
        if (String(m.author?.id) === String(requesterId)) {
            const f = fold(m.content);
            if (/\bresum|o que (?:rolou|aconteceu|foi falado|falaram)\b/i.test(f)) list.splice(i, 1);
            break;
        }
    }
    return list.slice(-amount);
}

export function __resetChatIntentsForTests() { pending.clear(); summaryHits.clear(); }

// ── Porta G: GTA Online sob demanda (diário, semanal, notícias) ──────────────────────────────────────────────────
// Permite consultar os resets e novidades diretamente pela conversa ("o que tem no gta hoje?", "semanal do gta", "noticias do gta").
const GTA_CONTEXT_RE = /\b(?:gta|gtao|gta online|rockstar|newswire)\b/i;
const GTA_DAILY_RE = /\b(?:diario|hoje|gun van|carrinha de armamento|dealer|dealers|naufragio|reset de hoje|reset diario)\b/i;
const GTA_WEEKLY_RE = /\b(?:semanal|semana|descontos?|bonus|veiculo do podio|carro do podio|premio do evento|evento semanal|reset semanal)\b/i;
const GTA_NEWS_RE = /\b(?:noticia|noticias|novidade|novidades|artigo|artigos|newswire)\b/i;

/**
 * Detecta pedido sob demanda de GTA Online por conversa.
 * @param {string} text
 * @param {object} ctx
 * @returns {{kind:'none'|'daily'|'weekly'|'news', reason:string}}
 */
export function detectGtaIntent(text, ctx = {}) {
    const clean = gate(text, ctx);
    if (!clean) return { kind: 'none', reason: 'contexto ou texto não serve' };
    const folded = fold(clean);
    const GTA_NOT_ORDER = /\b(?:nao|nunca|como voce|consegue|sera que|por ?que|da pra|ser capaz)\b/i;
    if (GTA_NOT_ORDER.test(folded)) return { kind: 'none', reason: 'pergunta de capacidade ou negacao' };

    // Deve ter menção explícita a GTA/Rockstar/Newswire ou termos inconfundíveis como gun van
    const hasGtaMention = GTA_CONTEXT_RE.test(folded) || /\bgun van\b/i.test(folded);
    if (!hasGtaMention) return { kind: 'none', reason: 'sem contexto de gta' };

    // Classificação por especificidade
    if (GTA_DAILY_RE.test(folded)) {
        return { kind: 'daily', reason: 'reset diario do gta' };
    }
    if (GTA_WEEKLY_RE.test(folded)) {
        return { kind: 'weekly', reason: 'evento semanal do gta' };
    }
    if (GTA_NEWS_RE.test(folded)) {
        return { kind: 'news', reason: 'noticias da rockstar' };
    }

    // Se falou apenas "gta hoje" ou "gta agora"
    if (/\b(?:hoje|agora)\b/i.test(folded)) {
        return { kind: 'daily', reason: 'gta hoje' };
    }

    return { kind: 'none', reason: 'termo generico de gta' };
}


// ── Porta M: Modo Rádio por conversa ─────────────────────────────────────────────────────────────
// Permite ligar, pausar, passar música, ver o que está tocando e parar a rádio diretamente pelo chat.
const RADIO_KEYWORD_RE = /\b(?:radio|musica|som|playlist|toca|tocar|pausa|pausar|pula|skip|proxima musica)\b/i;

// Palavra que mostra que a frase é sobre música/rádio/call (a conversa comum não tem). Texto já sem acento.
const RADIO_MUSIC_WORD_RE = /\b(?:musica|musicas|som|radio|playlist|faixa|album|cancao|lofi)\b/i;
const RADIO_CALL_WORD_RE = /\b(?:call|canal de voz)\b/i;
// "toca aqui", "toca o barco": expressões, não pedido de música (o que vem depois do verbo).
const RADIO_IDIOM_RE = /^(?:(?:aqui|ai|ali|la|o barco|a vida|pra frente|para frente|em frente|a campainha|o bonde|o terror|o pau)(?:\s+(?:ai|ali|ja|agora|ne|ok|mesmo))?|n[eo]ss[ea]\s+(?:assunto|tema|ponto|topico)|n[eo]ste\s+(?:assunto|tema|ponto))$/i;
// Pedido "fraco" (bota/coloca/solta sem palavra de música): "bota fé", "coloca no grupo" são conversa.
const RADIO_WEAK_BAD_START_RE = /^(?:no|na|nos|nas|em|pra|para|a|o|os|as|um|uma|isso|isto|aquilo|ele|ela|eles|elas|ai|aqui|la|fe|mais|menos|ele|tudo|de|do|da|que|com|por)\b/i;
const RADIO_COURTESY_RE = /^(?:pode|poderia|podia|agora|entao|ai|vai|bora|vamos|ok|ei|oi|ola|mano|cara|e ai|me|voce pode|vc pode)(?=[\s,.!?:;-]|$)[\s,.!?:;-]*/i;

function radioStripCourtesy(folded) {
    let t = folded.trim();
    for (let i = 0; i < 6; i++) {
        const next = t.replace(RADIO_COURTESY_RE, '');
        if (next === t) break;
        t = next;
    }
    return t.trim();
}

/**
 * Detecta intenção de controle de rádio por conversa.
 * - "toca/tocar/reproduz X" é tocar (menos expressões como "toca aqui").
 * - "bota/coloca/solta X" só é tocar com palavra de música; sem ela devolve play com `fraco: true` (quem decide é o runRadioChatIntent).
 * - pausar/retomar só em frase curta que COMEÇA pelo controle, ou com palavra de música na frase.
 * `musica` diz se a frase tem palavra de música/rádio/call (controle de quem está fora da call só responde nesse caso).
 * @param {string} text
 * @param {object} ctx
 * @returns {{kind:'none'|'play'|'pause'|'resume'|'stop'|'next'|'info', query?:string, fraco?:boolean, musica?:boolean, reason:string}}
 */
export function detectRadioIntent(text, ctx = {}) {
    const clean = gate(text, { ...ctx, radioMode: false });
    if (!clean) return { kind: 'none', reason: 'contexto ou texto nao serve' };
    const folded = fold(clean);
    const RADIO_NOT_ORDER = /\b(?:nao|nunca|como voce|consegue|sera que|por ?que|da pra|ser capaz|gosto de|lembra que)\b/i;
    if (RADIO_NOT_ORDER.test(folded)) return { kind: 'none', reason: 'pergunta de capacidade ou negacao' };

    const core = radioStripCourtesy(folded.replace(/[.,!?:;\s]+$/, ''));
    const words = core.split(/\s+/).filter(Boolean).length;
    const short = words <= 4;
    const hasMusic = RADIO_MUSIC_WORD_RE.test(core);
    const musica = hasMusic || RADIO_CALL_WORD_RE.test(core);
    const out = (kind, reason, extra = {}) => ({ kind, reason, musica, ...extra });

    // 1) Frase que COMEÇA com verbo de tocar: o resto é o pedido (título), salvo quando o resto é um controle.
    const startPlay = core.match(/^(toca|tocar|toque|reproduz|reproduzir|reproduza|bota|botar|bote|coloca|colocar|coloque|solta|soltar|solte)\s+(.+)$/i);
    if (startPlay) {
        const verb = startPlay[1].toLowerCase();
        const rest = startPlay[2].trim();
        if (/^(?:a\s+|o\s+)?proxima(?:\s+(?:musica|faixa))?$/i.test(rest)) return out('next', 'proxima musica');
        if (/^(?:a\s+|o\s+|essa\s+)?(?:(?:musica|faixa)\s+)?anterior$/i.test(rest)) return out('none', 'musica anterior nao tem atalho por conversa');
        if (/^(?:o\s+som|a\s+musica|o\s+radio|a\s+radio)$/i.test(rest)) return out('resume', 'retomar radio');
        if (/^(?:uma imagem|um desenho|foto)\b/i.test(rest)) return out('none', 'pedido de imagem');
        if (RADIO_IDIOM_RE.test(rest)) return out('none', 'expressao comum, nao e pedido de musica');
        const query = rest.replace(/^(?:a\s+musica\s+|o\s+som\s+|musica\s+|radio\s+)/i, '').trim();
        if (query.length < 2 || query.length > 100) return out('none', 'pedido de musica sem nome');
        const strong = /^(?:toca|tocar|toque|reproduz|reproduzir|reproduza)$/.test(verb) || hasMusic;
        if (strong) return out('play', 'tocar musica', { query });
        if (RADIO_WEAK_BAD_START_RE.test(query)) return out('none', 'bota/coloca/solta sem musica e sem nome de faixa');
        return out('play', 'tocar musica (pedido fraco)', { query, fraco: true });
    }

    // 2) Controles: frase curta que começa pelo controle, ou frase com palavra de música.
    if (/^(?:pausa|pausar|pause|silencio)\b/i.test(core) ? short : (hasMusic && /\b(?:pausa|pausar|pause|silencio)\b/i.test(core))) {
        return out('pause', 'pausar radio');
    }
    if ((short && (/^(?:despausa|despausar|retoma|retomar)\b/i.test(core) || /^(?:continua|continue)(?:\s+(?:tocar|tocando|toca))?(?:\s+(?:a\s+)?(?:musica|som|radio))?$/i.test(core) || /^(?:volta|voltar) a tocar$/i.test(core)))
        || (hasMusic && /\b(?:despausa|despausar|retoma|retomar|continua|continue)\b/i.test(core))) {
        return out('resume', 'retomar radio');
    }
    if (/\b(?:para o radio|parar o radio|para a radio|desliga o radio|desliga a musica|para a musica|parar a musica|desconecta|sai da call)\b/i.test(folded)) {
        return out('stop', 'parar radio');
    }
    if (/\b(?:proxima|pula|pular|passa|passar|troca|trocar)\s+(?:(?:a|essa|esta|de|da|dessa)\s+)?(?:musica|faixa)\b/i.test(core)
        || /^(?:proxima|skip|pula|pular|passa essa|pula essa)$/i.test(core)) {
        return out('next', 'proxima musica');
    }
    if (/\b(?:que musica e essa|qual musica ta tocando|o que ta tocando|nome da musica)\b/i.test(folded)) {
        return out('info', 'info da musica atual');
    }

    // 3) "toca/tocar/reproduz X" no meio da frase continua sendo pedido de música (menos expressões).
    const playMatch = folded.match(/\b(?:toca|tocar|reproduz|reproduzir)\s+(?:a\s+musica\s+|o\s+som\s+|musica\s+|radio\s+)?(.{2,100})$/i);
    if (playMatch && playMatch[1]) {
        const query = playMatch[1].trim();
        if (!/^(?:uma imagem|um desenho|foto)\b/i.test(query) && !RADIO_IDIOM_RE.test(query)) {
            return out('play', 'tocar musica', { query });
        }
    }
    return out('none', 'sem intencao de radio clara');
}