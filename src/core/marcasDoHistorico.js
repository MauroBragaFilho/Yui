// Marcas na PRIMEIRA linha de mensagens da própria Yui que nunca voltam a um provedor de IA. Quem monta o contexto da conversa a partir do
// histórico do Discord (src/events/messageCreate.js) pula a mensagem inteira. A marca é uma linha "-#" (texto pequeno no Discord).
// Uso: segredos mostrados ao dono uma única vez (ex.: a chave do acesso público pela DM, src/core/api/acessoPublicoDm.js).
export const MARCA_SEGREDO = '-# segredo (não entra nas conversas com a IA)';
export const ehMensagemSecreta = (conteudo) => String(conteudo ?? '').startsWith(MARCA_SEGREDO);

// WhatsApp: o que a Yui responde sobre ele (e o pedido que veio antes) não volta a provedor nenhum de IA. Vale mesmo com YUI_WHATSAPP
// desligada, porque uma conversa antiga pode ter sobrado.
const TEXTO_WHATSAPP = 'WhatsApp · fora das conversas com a IA';
export const MARCA_WHATSAPP_DISCORD = `-# ${TEXTO_WHATSAPP}`;
export const MARCA_WHATSAPP_APP = `*${TEXTO_WHATSAPP}*`;
const RESPOSTA_FORA = '[resposta sobre o WhatsApp, fora desta conversa]';
const PEDIDO_FORA = '[pedido sobre o WhatsApp]';

/** Começa por uma das marcas (antes dela só espaço e a menção que o Discord possa pôr). */
export const ehRespostaDoWhatsApp = (conteudo) => {
  const t = String(conteudo ?? '').replace(/^\s*(?:<@!?\d+>[\s,]*)*/, '');
  return t.startsWith(MARCA_WHATSAPP_DISCORD) || t.startsWith(MARCA_WHATSAPP_APP);
};

const textoDoConteudo = (c) => (Array.isArray(c) ? c.map((p) => (typeof p === 'string' ? p : p?.text ?? '')).join('') : String(c ?? ''));

/**
 * As mensagens de uma conversa (formato OpenAI) sem o que é do WhatsApp: a resposta marcada e a fala do usuário logo antes dela viram um
 * aviso neutro. A última fala do usuário (a de agora) nunca é tocada. Sem marca nenhuma, devolve o MESMO array.
 */
export function semWhatsApp(messages) {
  if (!Array.isArray(messages)) return messages;
  let ultima = messages.length - 1;
  while (ultima >= 0 && messages[ultima]?.role !== 'user') ultima--;
  let saida = null;
  const trocar = (i, content) => {
    saida ??= messages.slice();
    saida[i] = { ...messages[i], content };
  };
  for (let i = 0; i < messages.length; i++) {
    if (messages[i]?.role !== 'assistant' || !ehRespostaDoWhatsApp(textoDoConteudo(messages[i].content))) continue;
    trocar(i, RESPOSTA_FORA);
    let j = i - 1;
    while (j >= 0 && ['system', 'developer', 'tool'].includes(messages[j]?.role)) j--;
    if (j >= 0 && j !== ultima && messages[j]?.role === 'user') trocar(j, PEDIDO_FORA);
  }
  return saida ?? messages;
}
