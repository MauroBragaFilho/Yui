// Resposta CORTADA pelo limite de tokens do modelo (finish_reason "length"): pede a continuação e emenda; se ainda assim ficar cortada, avisa.
//
// A cadeia antiga (llmHandler.generateResponse) já fazia isso. As chamadas pelo AI Manager (Gateway, OpenAI-compatível e perfis) ignoravam o aviso do
// provedor e entregavam o texto parado no meio. Agora as duas usam as mesmas peças, daqui (src/discord/longReply.js as reexporta). Puro: sem rede, sem Discord.

export const TRUNCATION_NOTICE = '(resposta cortada pelo limite do modelo; peça para continuar)';
export const CONTINUE_INSTRUCTION = 'Continue exatamente de onde parou, sem repetir nada do que já escreveu e sem introdução. Se a última palavra ficou incompleta, recomece por ela. Termine a resposta.';
export const MAX_CONTINUATIONS = 2;
export const MAX_CONTINUED_CHARS = 8000;
/** O tempo somado de todas as continuações de uma resposta (a primeira chamada não conta). */
export const PRAZO_DA_CONTINUACAO_MS = 30_000;
/** Com menos que isto até o fim do prazo, nem pede: a resposta parcial sai com o aviso. */
const PRAZO_MINIMO_MS = 2000;

/** finish_reason de "acabou o orçamento de saída" (OpenAI: length; Gemini nativo: MAX_TOKENS). */
export function isTruncatedFinish(reason) {
    return /^(length|max_tokens|max_output_tokens)$/i.test(String(reason ?? '').trim());
}

/** O rascunho parece uma chamada de ferramenta em JSON? Então não se continua (não é texto para o usuário). */
export function looksLikeToolJson(text) {
    const t = String(text ?? '').trim();
    return t.startsWith('{') || /"tool"\s*:/.test(t) || /^tool_code/i.test(t);
}

/**
 * Junta o rascunho com a continuação, tirando a sobreposição da emenda (até 80 caracteres que o modelo repetiu).
 */
export function mergeContinuation(draft, continuation) {
    const a = String(draft ?? '').replace(/\s+$/, '');
    let b = String(continuation ?? '').replace(/^\s+/, '');
    if (!b) return a;
    if (!a) return b;
    const maxK = Math.min(80, a.length, b.length);
    for (let k = maxK; k >= 5; k--) {
        const piece = b.slice(0, k);
        const at = a.length - k;
        if (a.endsWith(piece) && (at === 0 || !/[\p{L}\p{N}]/u.test(a[at - 1]) || !/[\p{L}\p{N}]/u.test(piece[0]))) {
            return a + b.slice(k);
        }
    }
    if (/^[,.;:!?)\]}]/.test(b)) return a + b;
    if (/^(?:\d{1,3}[.)]|[-*•#>])\s/.test(b)) return `${a}\n${b}`;
    return `${a} ${b}`;
}

/** As mensagens do pedido de continuação: as da primeira chamada, o que o modelo já escreveu e a instrução de seguir dali. */
export function mensagensDaContinuacao(messages, parcial) {
    return [...messages, { role: 'assistant', content: parcial }, { role: 'user', content: CONTINUE_INSTRUCTION }];
}

/**
 * Completa uma resposta cortada: pede a continuação (no máximo MAX_CONTINUATIONS vezes, até MAX_CONTINUED_CHARS e dentro do prazo) e emenda.
 * Resposta inteira, JSON de ferramenta e resposta só de raciocínio voltam como vieram. Nunca lança: a continuação que falha deixa a parte que já existe.
 * @param {object} p
 * @param {string} p.texto
 * @param {boolean} p.cortada   o provedor disse que parou pelo limite
 * @param {(parcial: string, restanteMs: number) => Promise<{ texto: string, cortada: boolean }>} p.pedir  faz a chamada de continuação
 * @param {boolean} [p.aviso=true]   ainda cortada no fim: põe o aviso para a pessoa (false: o texto vai para o código, não para a pessoa)
 * @param {(texto: string) => string} [p.limpar]   tira o raciocínio do modelo antes de emendar
 * @param {number|null} [p.deadlineAt]   o prazo de quem pediu (ms desde 1970)
 * @returns {Promise<{ texto: string, cortada: boolean, continuacoes: number }>}  `cortada`: ainda ficou sem o fim
 */
export async function completarResposta({ texto, cortada, pedir, aviso = true, limpar = (t) => t, deadlineAt = null, prazoMs = PRAZO_DA_CONTINUACAO_MS, agora = Date.now } = {}) {
    const original = String(texto ?? '').trim();
    if (cortada !== true) return { texto: original, cortada: false, continuacoes: 0 };
    let out = String(limpar(original) ?? '').trim();
    if (!out || looksLikeToolJson(out)) return { texto: original, cortada: true, continuacoes: 0 };
    const prazo = Number(deadlineAt);
    const fim = Math.min(agora() + prazoMs, Number.isFinite(prazo) && prazo > 0 ? prazo : Infinity);
    let falta = true;
    let continuacoes = 0;
    while (falta && continuacoes < MAX_CONTINUATIONS && out.length < MAX_CONTINUED_CHARS && fim - agora() >= PRAZO_MINIMO_MS) {
        let mais;
        try { mais = await pedir(out, fim - agora()); } catch { break; }
        const extra = String(limpar(String(mais?.texto ?? '')) ?? '').trim();
        if (!extra || /"tool"\s*:/.test(extra)) break;
        continuacoes += 1;
        out = mergeContinuation(out, extra).trim();
        falta = mais.cortada === true;
    }
    if (falta && aviso) out += `\n\n${TRUNCATION_NOTICE}`;
    return { texto: out, cortada: falta, continuacoes };
}
