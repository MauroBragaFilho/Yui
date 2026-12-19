// Conversa por voz mais natural (Bloco 6): regras PURAS, sem Discord, sem rede e sem relógio próprio. Quem liga é o voiceHandler.
//
//  - Conversa seguida (YUI_VOZ_SEGUIDA): depois que a Yui responde FALANDO, a próxima fala da mesma pessoa vale sem "Yui" por alguns segundos.
//    Só vale para quem ela acabou de responder e só se essa pessoa estiver SOZINHA com ela na call.
//  - Interrupção aproveitada (YUI_VOZ_INTERRUPCAO): quem fez o pedido e falou por cima dela a ponto de calá-la não perde o que disse.
//  - Silêncio que fecha a fala (YUI_VOZ_SILENCIO_MS): quanto esperar calado antes de considerar que a pessoa terminou.
//
// Tudo nasce desligado e só vale com YUI_VOZ_UNIFICADA. Nada aqui manda áudio novo à nuvem fora do trecho da própria pessoa, e o texto da última
// fala da Yui (usado só para reconhecer o eco dela) fica em RAM, no gerenciador de fala, até a próxima fala ou a saída da call.

import { foldText } from '../services/tts/policy.js';

/** Silêncio padrão que fecha a captura de uma fala. */
export const SILENCIO_PADRAO_MS = 1200;
/** Duração padrão da janela quando a chave é só `ativo`. */
export const SEGUIDA_PADRAO_S = 10;
/** Começar a falar no finzinho da fala dela é troca de turno normal, não interrupção nem eco. */
export const FINAL_SOBREPOSTO_MS = 1500;
/** Trecho mais curto que isto, sem "Yui", é clique, tosse ou porta: não vira pedido. */
export const FALA_MINIMA_SEM_NOME_MS = 300;
/** Intervalo entre pedidos dentro da conversa (fora dela vale o de sempre, 6 s): a janela já só abre depois de uma resposta inteira. */
export const INTERVALO_NA_CONVERSA_MS = 2000;

const inteiro = (v) => {
    const s = String(v ?? '').trim();
    return /^\d{1,6}$/.test(s) ? Number(s) : null;
};
const ativo = (v) => ['ativo', 'true'].includes(String(v ?? '').trim().toLowerCase());

/**
 * As chaves da conversa por voz. `YUI_VOZ_SEGUIDA`: `ativo` (10 s) ou um número de segundos de 3 a 30; qualquer outra coisa = desligada.
 * `YUI_VOZ_SILENCIO_MS`: de 500 a 3000; vazio ou inválido = 1200.
 */
export function lerChavesConversa(env = process.env) {
    const s = inteiro(env?.YUI_VOZ_SEGUIDA);
    const segundos = ativo(env?.YUI_VOZ_SEGUIDA) ? SEGUIDA_PADRAO_S : (s !== null && s >= 3 && s <= 30 ? s : 0);
    const silencio = inteiro(env?.YUI_VOZ_SILENCIO_MS);
    return {
        seguidaMs: segundos * 1000,
        interrupcao: ativo(env?.YUI_VOZ_INTERRUPCAO),
        silencioMs: silencio === null || silencio === 0 ? SILENCIO_PADRAO_MS : Math.min(3000, Math.max(500, silencio))
    };
}

/** Como a última fala dela precisa ter acabado para a conversa continuar. Calada a pedido, por rádio ou por troca de público: não continua. */
const FINS_QUE_CONTINUAM = new Set(['done', 'barge-in', 'synth-failed', 'next-sentence-timeout']);

/**
 * O trecho captado faz parte da conversa com a Yui? Decidido ANTES da transcrição, só com tempos e com a contagem da call.
 * @param {{ chaves: ReturnType<typeof lerChavesConversa>, ultima: { userId: string, inicio: number, fim: number, motivo: string, texto: string } | null,
 *           userId: string, inicio: number, fim: number, humanos: number | null, sobrepoe: boolean }} p
 *   `ultima` = a última fala AUDÍVEL da Yui no servidor; `sobrepoe` = o anti-eco de sempre descartaria o trecho.
 * @returns {{ tipo: 'seguida' | 'interrupcao', semNome: boolean, conferirEco: boolean, falado: string } | null} null = vale a regra de sempre
 */
export function avaliarTrecho({ chaves, ultima, userId, inicio, fim, humanos, sobrepoe } = {}) {
    if (!chaves || !ultima || !userId || ultima.userId !== userId) return null;
    if (![inicio, fim, ultima.fim].every(Number.isFinite)) return null;
    const sozinho = humanos === 1; // null (call fora do cache) nunca conta como sozinho
    const falado = typeof ultima.texto === 'string' ? ultima.texto : '';
    // A pessoa falou por cima e a calou: o trecho começou antes do corte e foi pelo menos até ele. Com mais gente na call o trecho ainda é
    // transcrito, mas segue precisando do "Yui" (pode ser conversa com os outros).
    if (chaves.interrupcao && ultima.motivo === 'barge-in' && inicio <= ultima.fim && fim >= ultima.fim - chaves.silencioMs) {
        return { tipo: 'interrupcao', semNome: sozinho, conferirEco: true, falado };
    }
    if (chaves.seguidaMs > 0 && sozinho && FINS_QUE_CONTINUAM.has(ultima.motivo)
        && inicio >= ultima.fim - FINAL_SOBREPOSTO_MS && inicio <= ultima.fim + chaves.seguidaMs) {
        return { tipo: 'seguida', semNome: true, conferirEco: sobrepoe === true, falado };
    }
    return null;
}

const palavras = (texto) => foldText(String(texto ?? '')).split(/[^a-z0-9]+/).filter(Boolean).slice(0, 400);

/**
 * A transcrição é a própria voz da Yui voltando pelo microfone? Conta quantas palavras estão em sequências iguais às do que ela falou (o STT erra
 * uma palavra aqui e ali, então não precisa ser igual do começo ao fim). Uma palavra só ("não", "sim") nunca é eco.
 */
export function pareceEco(transcricao, falado) {
    const t = palavras(transcricao);
    const r = palavras(falado);
    if (t.length < 2 || r.length < 2) return false;
    const minimo = t.length <= 3 ? 2 : 3;
    let cobertas = 0;
    for (let i = 0; i < t.length;) {
        let melhor = 0;
        for (let j = 0; j < r.length; j += 1) {
            let n = 0;
            while (i + n < t.length && j + n < r.length && t[i + n] === r[j + n]) n += 1;
            if (n > melhor) melhor = n;
        }
        if (melhor >= minimo) { cobertas += melhor; i += melhor; } else i += 1;
    }
    if (cobertas / t.length >= 0.7) return true;
    if (t.length < 5) return false;
    const conjunto = new Set(r);
    return t.filter((p) => conjunto.has(p)).length / t.length >= 0.85;
}

// "aham", "valeu", "entendi": gente reagindo, não pedindo. Também pega o "Obrigado." e o "Tchau." que o STT inventa em cima de ruído.
// "sim", "não", "isso" e "pode" ficam de fora: são respostas.
const REACOES = new Set(['aham', 'aha', 'ahan', 'uhum', 'uhu', 'hum', 'hm', 'hmm', 'ah', 'oh', 'ta', 'ok', 'okay', 'certo', 'beleza', 'blz', 'valeu',
    'obrigado', 'obrigada', 'brigado', 'brigada', 'muito', 'entendi', 'legal', 'massa', 'show', 'bom', 'boa', 'bacana', 'perfeito', 'otimo', 'nossa',
    'caramba', 'eita', 'opa', 'tchau', 'ne']);

/** Só reação, sem pedido nenhum ("ah tá, entendi")? */
export function soReacao(texto) {
    const p = palavras(texto);
    return p.length > 0 && p.length <= 5 && p.every((x) => REACOES.has(x));
}

/** A fala dela terminou perguntando algo? Aí "ok" e "beleza" são resposta. */
export function terminouPerguntando(falado) {
    return String(falado ?? '').slice(-160).includes('?');
}

// Das reações, as que respondem a uma pergunta dela. "Obrigado", "tchau" e "hum" ficam de fora de propósito: são o que o STT mais inventa em cima
// de ruído, e aceitar um deles depois de "Quer saber mais?" faria a Yui conversar sozinha (cada resposta abre outra janela).
const CONFIRMACOES = new Set(['aham', 'aha', 'ahan', 'uhum', 'ta', 'ok', 'okay', 'certo', 'beleza', 'blz', 'legal', 'massa', 'show', 'bom', 'boa', 'bacana',
    'perfeito', 'otimo']);

/** Uma reação que serve de resposta à pergunta que ela acabou de fazer? */
export function respondeuPergunta(texto, falado) {
    return terminouPerguntando(falado) && palavras(texto).some((x) => CONFIRMACOES.has(x));
}

/**
 * Junta a leitura normal da transcrição (`plano`, a do "Yui") com a conversa em andamento.
 * @param {string} texto a transcrição inteira
 * @param {{ matched: boolean, prompt?: string, command?: string, speakable?: boolean }} plano
 * @param {ReturnType<typeof avaliarTrecho>} conversa
 * @param {{ comandoDe: (texto: string) => string, duracaoMs?: number }} o
 * @returns o plano a seguir; sem pedido, `{ matched: false, motivo }`
 */
export function planoDaConversa(texto, plano, conversa, { comandoDe, duracaoMs = Infinity } = {}) {
    if (!conversa) return plano;
    if (plano?.matched && plano.speakable) return plano; // abriu com "Yui": o caminho de sempre
    // A sós e falando por cima dela com "Yui" no meio: o que vem antes do nome costuma ser o eco da voz dela.
    if (plano?.matched && conversa.tipo === 'interrupcao' && conversa.semNome) return { ...plano, speakable: true };
    if (conversa.conferirEco && pareceEco(texto, conversa.falado)) return { matched: false, motivo: 'eco' };
    if (!conversa.semNome) return plano;
    const limpo = String(texto ?? '').trim();
    if (!/[\p{L}\p{N}]/u.test(limpo) || duracaoMs < FALA_MINIMA_SEM_NOME_MS) return { matched: false, motivo: 'curto' };
    if (soReacao(limpo) && !respondeuPergunta(limpo, conversa.falado)) return { matched: false, motivo: 'reacao' };
    return { matched: true, prompt: limpo, command: comandoDe(limpo), speakable: true, semNome: true };
}
