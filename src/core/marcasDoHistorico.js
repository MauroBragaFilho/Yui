// Marcas na PRIMEIRA linha de mensagens da própria Yui que nunca voltam a um provedor de IA. Quem monta o contexto da conversa a partir do
// histórico do Discord (src/events/messageCreate.js) pula a mensagem inteira. A marca é uma linha "-#" (texto pequeno no Discord).
// Uso: segredos mostrados ao dono uma única vez (ex.: a chave do acesso público pela DM, src/core/api/acessoPublicoDm.js).
export const MARCA_SEGREDO = '-# segredo (não entra nas conversas com a IA)';
export const ehMensagemSecreta = (conteudo) => String(conteudo ?? '').startsWith(MARCA_SEGREDO);
