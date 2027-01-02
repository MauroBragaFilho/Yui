// A entrega de um turno FALADO na chamada (YUI_VOZ_UNIFICADA): o que ela fala não é repetido por escrito. Junta as regras puras (chamadaFalada.js) com as portas que o
// llmHandler e o voiceHandler passam (falar, escrever, medir a chamada, sair). Não importa nenhum dos dois: tudo entra por parâmetro, e é assim que os testes rodam.
//
// Vai por escrito só o que a fala não dá conta: a fala foi recusada ou falhou; a resposta era longa, com lista, código ou link; ela prometeu (ou a pessoa pediu) por escrito;
// ou há arquivo, botão ou cartão. Turno privado = mensagem privada do dono; público = o canal de texto.

import { SAFE_ALLOWED_MENTIONS } from '../discord/mentions.js';
import { splitForDiscord } from '../discord/longReply.js';
import { AVISO_DM_FALHOU } from './audienciaVoz.js';
import {
    FALA_MANDEI_CANAL, FALA_MANDEI_PRIVADO, FALA_SAIDA_DESLIGADA, FALA_SEM_PALAVRAS, FALA_TCHAU, FALA_UM_INSTANTE, TEXTO_NAO_ESCREVI,
    afirmaSaida, ehConteudo, encerrouAChamada, lerResposta, limparEscrito, pediuPorEscrito, precisaEscrever, prometeuEscrever, provaDeSaida, semAfirmarSaida, soDespedida, temLista
} from './chamadaFalada.js';

const NOOP = () => {};
/** Partes de uma mensagem escrita: no máximo 4, cada uma com folga para a menção. */
const PARTE = Object.freeze({ max: 1900, singleLimit: 1900 });
const MAX_PARTES = 4;
/** O anti-papagaio compara a fala com o pedido da pessoa; uma frase fixa do código nunca é eco dele. */
const PEDIDO_DA_FRASE_FIXA = 'frase fixa do código';
const tem = (lista) => Array.isArray(lista) && lista.length > 0;

/**
 * Frase FIXA (nunca derivada da conversa): falada; se não der, ou se a fala falhar sozinha, escrita por `escrever`. Com `aoTerminar` quem chama cuida do fim
 * e nada é escrito aqui. `soltar` tira o intervalo entre falas da mesma pessoa: um aviso curto não pode ser recusado por ela ter acabado de ouvir outra fala.
 * @returns {boolean} true = foi para a fala
 */
export function avisarFalando({ falar, escrever = NOOP, soltar = NOOP, guildId, userId, frase, aoTerminar = null, agora = Date.now }) {
    const anotar = () => { Promise.resolve().then(() => escrever(frase)).catch(NOOP); };
    let r = null;
    try {
        soltar(guildId, userId);
        r = falar({
            guildId, userId, text: frase, transcript: PEDIDO_DA_FRASE_FIXA, sensitive: false, requestedAt: agora(), fromVoice: true,
            aoTerminar: aoTerminar ?? ((info) => { if (precisaEscrever(info)) anotar(); })
        });
    } catch { r = null; }
    if (r?.ok === true) return true;
    if (!aoTerminar) anotar();
    return false;
}

/**
 * @param {object} p
 * @param {object} p.audCtl       controle de audiência do turno (criarControleAudiencia)
 * @param {object} p.interaction  a mensagem falsa da voz (buildVoiceMessage): `channel` é o canal de texto real e `replyFixo` escreve frase fixa nele
 * @param {Function} p.base       o unifiedReply do turno, já envolvido pela audiência: arquivos, botões e cartões continuam por ele
 * @param {Function} p.falar      speakVoiceReply
 * @param {Function} [p.soltar]   soltarIntervaloDaFala
 * @param {Function} [p.gerar]    async ({ pedido, fala }) => texto: pede à IA o conteúdo que ela prometeu por escrito ('' = não deu)
 * @param {object} p.chamada      { falado, naCall(), sozinho(), podeSair(), sair(falar) }, montado pelo voiceHandler
 */
export function criarEntregaFalada({
    guildId, userId, audCtl, interaction, base, falar, soltar = NOOP, gerar = null, chamada = {}, transcript, requestedAt, sensitive = false,
    resolver = (t) => t, agora = Date.now, log = null
}) {
    const seguro = (fn, padrao) => { try { return fn(); } catch { return padrao; } };
    const ehPrivado = () => audCtl.nivel() === 'privado';
    const naCall = () => seguro(() => chamada.naCall?.() !== false, false);
    const anotarEntrega = (ok, mode) => { reply.lastDelivery = { ok, mode: ok ? mode : 'failed', parts: 1, sentParts: ok ? 1 : 0, durationMs: 0 }; };
    let disseInstante = false;
    let disseOnde = false;

    const avisar = (frase, escrever = (t) => interaction.replyFixo?.(t)) => avisarFalando({ falar, escrever, soltar, guildId, userId, frase, agora });
    /** "Só um instante.", uma vez por turno e nunca por escrito: o que vem a seguir demora. */
    const umInstante = () => {
        if (!disseInstante) avisar(FALA_UM_INSTANTE, NOOP);
        disseInstante = true;
    };

    /** Manda por escrito. `privado` é o da hora da entrega: o que já podia ir à mensagem privada do dono continua indo para lá, nunca para o canal. */
    const escrever = async (texto, privado) => {
        const resolvido = await Promise.resolve(resolver(String(texto ?? ''))).catch(() => String(texto ?? ''));
        let ultima = null;
        for (const [i, parte] of splitForDiscord(resolvido, PARTE).slice(0, MAX_PARTES).entries()) {
            const enviada = privado
                ? await audCtl.enviarPrivado({ content: parte })
                : await Promise.resolve(interaction.channel?.send?.({ content: i === 0 ? `<@${userId}> ${parte}` : parte, allowedMentions: SAFE_ALLOWED_MENTIONS })).catch(() => null);
            if (!enviada) {
                if (privado) avisar(AVISO_DM_FALHOU);
                break;
            }
            ultima = enviada;
        }
        return ultima;
    };

    const dizer = (fala, { privado, aoTerminar }) => seguro(() => {
        soltar(guildId, userId); // o "só um instante" deste mesmo turno não pode fazer a resposta ser recusada pelo intervalo entre falas
        return falar({
            guildId, userId, text: fala, transcript, sensitive, requestedAt, fromVoice: true, aoTerminar, porEscrito: true,
            ...(privado ? { audienciaOk: () => audCtl.audienciaOk(), semPlateia: true } : {})
        });
    }, null) ?? { ok: false, reason: 'error' };

    /**
     * Fala; o que não couber na fala vai por escrito. `tambem` = a própria fala vai escrita de qualquer jeito (a pessoa pediu por escrito e a resposta já é o conteúdo);
     * `conteudo` = o que ela prometeu, buscado enquanto a fala toca; `sair` = desliga quando a fala acabar.
     */
    const falarOuEscrever = async (fala, { conteudo = null, tambem = false, sair = false } = {}) => {
        const privado = ehPrivado();
        let jaEscrita = sair && soDespedida(fala); // a despedida ninguém precisa por escrito
        const aoTerminar = (info) => {
            if (jaEscrita || !precisaEscrever(info, { naCall: naCall() })) return;
            jaEscrita = true;
            escrever(fala, privado).catch(NOOP);
        };
        let r;
        if (sair) {
            r = { ok: true, mode: 'full' };
            Promise.resolve(seguro(() => chamada.sair((fim) => { r = dizer(fala, { privado, aoTerminar: (info) => { aoTerminar(info); fim(info); } }); return r; }), null)).catch(NOOP);
        } else r = dizer(fala, { privado, aoTerminar });
        const falou = r.ok === true;
        const partes = [];
        if (!jaEscrita && (!falou || r.mode !== 'full' || tambem)) { jaEscrita = true; partes.push(fala); }
        const extra = conteudo ? await conteudo() : '';
        if (extra && !partes.includes(extra)) partes.push(extra);
        const mensagem = partes.length ? await escrever(partes.join('\n\n'), privado) : null;
        // Isto ela não pode falar (repetia a pessoa): em vez de ficar muda, diz onde a resposta está.
        if (!falou && mensagem && r.reason === 'echo-of-input') avisar(privado ? FALA_MANDEI_PRIVADO : FALA_MANDEI_CANAL, NOOP);
        anotarEntrega(falou || mensagem !== null, falou ? 'voz' : 'single');
        return { mensagem: mensagem ?? (falou ? { falada: true } : null), extra };
    };

    /** O conteúdo que vai por escrito: o que veio na própria resposta, ou um pedido a mais à IA. `prometeu` = ela disse que mandaria; senão foi a pessoa que pediu. */
    const conteudoPorEscrito = (lida, pedido, { prometeu, pediu }) => async () => {
        if (lida.escrito) return lida.escrito;
        const { texto, nada } = limparEscrito(typeof gerar === 'function' ? await Promise.resolve(gerar({ pedido, fala: lida.fala })).catch(() => '') : '');
        if (texto) return texto;
        // Não há nada além do que ela falou: quem pediu por escrito recebe a própria fala; sem pedido, a frase só parecia promessa.
        if (nada && !lida.pedeEscrito) return pediu ? lida.fala : '';
        if (!prometeu && lida.fala.length >= 40) return lida.fala;
        log?.warn?.('[VOICE] Ela prometeu por escrito e a IA não escreveu: foi o aviso honesto.');
        return TEXTO_NAO_ESCREVI;
    };

    /** A resposta da conversa. Devolve { mensagem, registro }: `registro` é o que fica no histórico (sem marca nenhuma, com o que foi por escrito). */
    const responder = async (texto) => {
        const pedido = String(transcript ?? '');
        const lida = lerResposta(texto);
        const pediu = pediuPorEscrito(pedido);
        const prometeu = lida.pedeEscrito || prometeuEscrever(lida.fala);
        const quer = pediu || prometeu;
        const afirmou = afirmaSaida(lida.fala);
        let sair = false;
        if (lida.sair || afirmou) {
            const contexto = { sozinho: seguro(() => chamada.sozinho?.() === true, false), falado: chamada.falado };
            const falouDeSair = provaDeSaida(pedido, contexto);
            // Sem a marca, só quando pediram a ela (ou se despediram e ela encerrou a chamada com todas as letras): explicar "diga que vou sair" não é sair.
            if (falouDeSair && (lida.sair || provaDeSaida(pedido, { ...contexto, dirigido: true }) || encerrouAChamada(lida.fala))) {
                sair = await Promise.resolve(seguro(() => chamada.podeSair?.(), false)).catch(() => false) === true;
                if (!sair) lida.fala = FALA_SAIDA_DESLIGADA;
            } else if (!falouDeSair && afirmou) lida.fala = semAfirmarSaida(lida.fala);
        }
        // A fala já É o que ia por escrito? Uma lista, sim. Um texto comprido só se ela não prometeu mais nada: senão é a introdução do que falta.
        const jaEhConteudo = temLista(lida.fala) || (!prometeu && ehConteudo(lida.fala));
        if (!/[\p{L}\p{N}]/u.test(lida.fala)) lida.fala = sair ? FALA_TCHAU : !(lida.escrito || quer) ? FALA_SEM_PALAVRAS : ehPrivado() ? FALA_MANDEI_PRIVADO : FALA_MANDEI_CANAL;
        const { mensagem, extra } = await falarOuEscrever(lida.fala, {
            // (quem sai depois de falar não volta para escrever o que não coube: vai por escrito já)
            sair, tambem: (quer || sair) && jaEhConteudo, conteudo: lida.escrito || (quer && !jaEhConteudo) ? conteudoPorEscrito(lida, pedido, { prometeu, pediu }) : null
        });
        return { mensagem, registro: [...new Set([lida.fala, extra])].filter(Boolean).join('\n\n') };
    };

    /** O RESULTADO de uma ferramenta: cartão, arquivo ou botão vai por escrito, uma vez, e ela diz onde olhar; só texto é falado. */
    const entregar = async ({ content = '', files = [], components = [], embeds = [] } = {}) => {
        if (!tem(files) && !tem(components) && !tem(embeds)) {
            // Uma ferramenta demora: a call é recontada antes de falar o resultado (os cartões e arquivos já passam por isto dentro do `base`).
            if (!await audCtl.portaoDoEnvio((frase) => avisar(frase))) { anotarEntrega(false); return null; }
            return (await falarOuEscrever(String(content ?? ''))).mensagem;
        }
        const mensagem = await base(content, files, components, embeds);
        reply.lastDelivery = base.lastDelivery ?? null;
        if (mensagem && !disseOnde) avisar(ehPrivado() ? FALA_MANDEI_PRIVADO : FALA_MANDEI_CANAL, NOOP);
        else if (!mensagem && ehPrivado()) avisar(AVISO_DM_FALHOU);
        disseOnde = true;
        return mensagem;
    };

    /** O mesmo contrato do unifiedReply, para todos os outros caminhos do turno (ferramentas, regras por código, erros). */
    const reply = async (content, files = [], components = [], embeds = []) => {
        if (tem(files) || tem(components)) return entregar({ content, files, components, embeds });
        if (tem(embeds)) { // só o cartão: é sempre o "baixando...", "buscando..."
            umInstante();
            return { falada: true };
        }
        const texto = typeof content === 'string' ? content : '';
        if (!texto.trim() || texto.includes('Processando...')) return null; // na chamada não há mensagem provisória
        return entregar({ content: texto });
    };
    reply.lastDelivery = null;
    Object.defineProperty(reply, 'progress', { get: () => base.progress });

    return { reply, responder, entregar, avisar, umInstante };
}
