// YUI_LACO_DM (padrão off): a conversa da DM do dono com as ferramentas (`cerebro/lacoDaDm.js`). A chave mora aqui porque os roteadores também a consultam, sem depender do cérebro:
// ligada, a frase que o código não leu por inteiro vai para a conversa; desligada, sai a proposta de sempre.
const LIGADA = new Set(['on', '1', 'true', 'sim', 'ativo']);
/** Lida a cada uso. Padrão off; qualquer outro valor = off. */
export const lacoDaDmLigado = (env = process.env) => LIGADA.has(String(env?.YUI_LACO_DM ?? '').trim().toLowerCase());
