// O WhatsApp na DM do dono (YUI_WHATSAPP, padrão off). Só é carregado por import() dinâmico, atrás da chave (src/handlers/llmHandler.js).
// Aqui o bot só junta os FATOS da mensagem (de onde veio o texto e o que está logo antes dela na conversa) e passa à porta; quem decide é o cérebro
// (src/core/whatsapp/). Se o cérebro não responder, quem avisa é daqui: um pedido sobre o WhatsApp nunca segue para a IA, que poderia fingir que enviou.
import { classificarResposta, reconhecerPedidoDeWhatsApp } from '../core/whatsapp/pedido.js';
import { idDaPreviaNoTexto } from '../core/whatsapp/texto.js';
import { MARCA_WHATSAPP_DISCORD } from '../core/marcasDoHistorico.js';
import { estadoDoAudio, listaDeAnexos } from './audioDaMensagem.js';

const INCERTO = 'Não sei se a mensagem saiu. Confira no WhatsApp antes de pedir de novo; eu não repito sozinha.';
const INDISPONIVEL = 'O WhatsApp da Yui está indisponível agora. Não enviei nada.';

/** De onde veio a fala. Só 'digitado' confirma um envio; na dúvida, outra coisa. */
export function origemDaDm({ interaction, type, options, userId, directToYui }) {
  if (interaction?.reference?.type === 1 || interaction?.messageSnapshots?.size > 0) return 'encaminhado';
  const autor = interaction?.author;
  if (type !== 'mention' || !autor || autor.id !== userId || autor.bot || interaction?.webhookId || !directToYui) return 'outro';
  const audio = estadoDoAudio(interaction);
  // o áudio que virou a fala não conta como anexo; qualquer outro arquivo (ou figurinha) conta
  const anexos = listaDeAnexos(interaction?.attachments).filter((a) => !(audio?.ok && audio.comoFala && a === audio.att));
  if (options?.attachmentBlock || anexos.length || interaction?.stickers?.size > 0) return 'anexo';
  return audio?.comoFala ? 'audio' : 'digitado';
}

/** O que está LOGO ANTES desta mensagem: a respondida, quando é uma resposta; senão a anterior do canal, de qualquer autor. Só o que já está em memória. */
export function vistaDaDm({ interaction, botId }) {
  const cache = interaction?.channel?.messages?.cache;
  const ref = interaction?.reference;
  let antes = null;
  if (ref?.messageId && (ref.type ?? 0) === 0) antes = cache?.get?.(ref.messageId) ?? null;
  else if (cache && /^\d+$/.test(String(interaction?.id ?? ''))) {
    const atual = BigInt(interaction.id);
    let maior = 0n;
    for (const m of cache.values()) {
      if (!/^\d+$/.test(String(m?.id ?? ''))) continue;
      const id = BigInt(m.id);
      if (id < atual && id > maior) { maior = id; antes = m; }
    }
  }
  if (!antes) return { situacao: 'desconhecida' };
  const previa = botId && antes.author?.id === botId ? idDaPreviaNoTexto(antes.content) : null;
  return previa ? { situacao: 'previa', id: previa } : { situacao: 'outra' };
}

/** @returns {Promise<{handled: boolean, text?: string}>} Nunca lança. */
export async function rotearWhatsAppDaDm({ interaction, type, options = {}, userId, ownQuestion = '', directToYui = false, porta = null, botId = null, logger = null } = {}) {
  let vista = { situacao: 'desconhecida' };
  try {
    vista = vistaDaDm({ interaction, botId });
    if (!porta) throw new Error('sem-porta');
    const r = await porta.daDm({
      userId, texto: ownQuestion, channelId: interaction?.channelId ?? interaction?.channel?.id ?? null,
      origem: origemDaDm({ interaction, type, options, userId, directToYui }), vista, idem: interaction?.id,
    });
    if (r?.handled === false) return { handled: false };
    if (r?.handled !== true || typeof r.text !== 'string' || !r.text) throw new Error('resposta-estranha');
    return { handled: true, text: r.text };
  } catch (err) {
    // nunca a mensagem do erro: ela pode trazer o texto ou o número
    try { logger?.warn?.(`[WHATSAPP] sem resposta do serviço (${String(err?.code ?? err?.name ?? 'erro').slice(0, 40)}).`); } catch { /* o log nunca muda a resposta */ }
    if (vista.situacao === 'previa' && classificarResposta(ownQuestion) === 'sim') return { handled: true, text: `${MARCA_WHATSAPP_DISCORD}\n${INCERTO}` };
    if (reconhecerPedidoDeWhatsApp(ownQuestion)?.forte) return { handled: true, text: `${MARCA_WHATSAPP_DISCORD}\n${INDISPONIVEL}` };
    return { handled: false };
  }
}
