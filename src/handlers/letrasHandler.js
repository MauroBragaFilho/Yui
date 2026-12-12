// Porta de letras no Discord: "oi, pode pesquisar a letra da música X e me enviar aqui", "qual a letra de X", "letra de Artista - Música".
// O CÓDIGO reconhece a frase e busca no LRCLIB (src/core/letras/), antes do bloqueio de música da pré-rota de pesquisa e sem depender de o modelo escolher uma ferramenta.
//
// Onde entrega:
//  - DM (do dono ou de qualquer pessoa): a letra inteira, com o cabeçalho "Artista — Música (álbum)" e a fonte "Letra: LRCLIB" (o unifiedReply divide as respostas longas);
//  - canal de SERVIDOR (YUI_LETRAS_SERVIDOR, 12/12/2026): `canal` (padrão, pedido do Braga) = a letra inteira no próprio canal, do mesmo jeito que na DM (o unifiedReply
//    divide e não deixa @everyone, @here nem cargo); `dm` = o jeito de 30/11: a letra vai na DM de quem pediu e o canal só lê "Te mandei a letra na DM."; DM fechada = o canal
//    diz que não conseguiu mandar, sem publicar a letra. Instrumental, "não achei" e "fora do ar" não têm letra: respondem no próprio canal.
// Só pedido DIRETO à Yui, em texto (nada de voz, rádio, anexo, log de terceiros nem ferramentas desligadas). YUI_LETRAS=off desliga.
// Seguimento: logo depois de um pedido de letra, "e a X?" e "Artista - Música" também valem (a conversa é a pessoa + o servidor, ou a DM).
// A pergunta "qual artista?" e o link do Genius (quando o LRCLIB não tem a letra) também não são a letra: ficam no próprio canal; a resposta à pergunta
// ("2", "New Order") traz a letra, que no servidor segue o YUI_LETRAS_SERVIDOR como qualquer outra.
import { letrasLigado, letrasNoServidor, resolverPedidoDeLetra, letraNoLugarDaMusica, auditarPedidoDeLetra, chaveDaConversa, TEXTO_DM_ENVIADA, TEXTO_DM_FECHADA } from '../core/letras/servico.js';
import { splitForDiscord, DEFAULT_PART_BUDGET } from '../discord/longReply.js';

export const MAX_PARTES_NA_DM = 8;

/** Manda `texto` na DM de `alvo` (um User ou o autor da mensagem), em partes de até 2000 caracteres. true = tudo entregue. Nunca lança. */
export async function enviarNaDm(alvo, texto, { dividir = splitForDiscord } = {}) {
  try {
    if (!alvo || typeof alvo.send !== 'function') return false;
    const partes = dividir(texto, { max: DEFAULT_PART_BUDGET }).filter((p) => String(p).trim()).slice(0, MAX_PARTES_NA_DM);
    if (!partes.length) return false;
    for (const content of partes) await alvo.send({ content, allowedMentions: { parse: [] } });
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {{ text: string, guildId?: string|null, author?: object|null, ctx?: object, direct?: boolean, voice?: boolean, radioMode?: boolean, disableTools?: boolean,
 *           thirdPartyPrompt?: boolean, hasAttachment?: boolean }} entrada  `text`: SÓ a fala do próprio autor
 * @param {{ env?: object, cliente?: object, fetchImpl?: Function, genius?: object, geniusFetch?: Function, agora?: Function, dm?: Function, audit?: Function }} [deps]
 * @returns {Promise<{ handled: false } | { handled: true, text: string, tipo: string, canal: string, entrega?: string }>}
 */
export async function rotearLetraDoDiscord(entrada = {}, deps = {}) {
  return entregar(resolverPedidoDeLetra, entrada, deps);
}

/**
 * A IA escolheu a ferramenta de baixar música, mas a pessoa quer a letra (10/12/2026): a letra, com as mesmas regras de entrega. `handled: false` = baixa.
 * @param {object} entrada  a mesma de `rotearLetraDoDiscord`, mais `busca`: a música que a ferramenta ia baixar (texto ou função)
 */
export async function letraEmVezDaMusica(entrada = {}, deps = {}) {
  return entregar(letraNoLugarDaMusica, entrada, deps);
}

async function entregar(resolver, entrada, deps) {
  try {
    const env = deps.env ?? process.env;
    if (!letrasLigado(env)) return { handled: false };
    const emServidor = Boolean(entrada.guildId);
    const r = await resolver({
      texto: entrada.text, busca: entrada.busca, env, markdown: true,
      contexto: { direct: entrada.direct === true, voice: entrada.voice === true, radioMode: entrada.radioMode === true, disableTools: entrada.disableTools === true, thirdPartyPrompt: entrada.thirdPartyPrompt === true, hasAttachment: entrada.hasAttachment === true },
      conversa: chaveDaConversa('discord', entrada.ctx?.userId, entrada.guildId || 'dm'),
    }, { cliente: deps.cliente, fetchImpl: deps.fetchImpl, genius: deps.genius, geniusFetch: deps.geniusFetch, agora: deps.agora });
    if (!r.handled) return { handled: false };
    const canal = emServidor ? 'servidor' : 'dm';
    let text = r.texto;
    let entrega = 'canal';
    if (emServidor && r.tipo === 'letra' && letrasNoServidor(env) === 'dm') {
      // servidor com YUI_LETRAS_SERVIDOR=dm: a letra não é publicada no canal
      const enviar = deps.dm ?? ((t) => enviarNaDm(entrada.author, t));
      const ok = await enviar(r.texto);
      text = ok ? TEXTO_DM_ENVIADA : TEXTO_DM_FECHADA;
      entrega = ok ? 'dm' : 'dm-falhou';
    }
    auditarPedidoDeLetra(entrada.ctx ?? null, { resultado: r.tipo, canal, entrega, chars: r.chars, via: r.via }, deps.audit);
    return { handled: true, text, tipo: r.tipo, canal, entrega, via: r.via };
  } catch {
    return { handled: false };
  }
}
