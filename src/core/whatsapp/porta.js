// A porta do WhatsApp no processo que recebe a conversa. No cérebro é o próprio serviço; no bot separado, o pedido ao cérebro pelo canal
// (whatsapp.comando). Sem porta (YUI_WHATSAPP=off), nada acontece. { daDm(p), doApp?(p), descartar?(userId) }
let porta = null;
export const definirPortaDoWhatsApp = (p) => { porta = p; };
export const portaDoWhatsApp = () => porta;
