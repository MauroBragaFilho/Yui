// FASE E: a porta dos comandos de objetivos no processo que recebe a conversa. No cérebro é o próprio serviço; no bot separado, o pedido ao cérebro
// pelo canal (tarefas.comando). Sem porta (YUI_TAREFAS=off), nada acontece. { processar({ userId, texto, canal, tipoDeCanal, ehDono }) }
let porta = null;
export const definirPortaDeTarefas = (p) => { porta = p; };
export const portaDeTarefas = () => porta;
