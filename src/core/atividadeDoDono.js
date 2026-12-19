// A ÚLTIMA VEZ em que o dono falou com a Yui, em qualquer lugar que o processo do cérebro veja (DM e canais do Discord, voz, app e Yui Desktop).
// Só um número em RAM (nada vai a disco, a log nem à auditoria). Quem usa: o "assunto na DM" (src/cerebro/dmAssunto.js), para não puxar conversa
// quando o dono já está por perto. O processo do BOT anota a dele à parte (DM digitada e todo pedido que entra na fila): é ela que segura a pergunta da
// sugestão de lembrança (`quietoMs` em src/discord/canalCerebro.js). Sem dependências, para qualquer camada poder importar sem ciclo.
let ultima = 0;

/** Anota que o dono falou agora (ou no instante dado). Nunca recua o relógio. */
export function notarAtividadeDoDono(agora = Date.now()) {
  if (Number.isFinite(agora) && agora > ultima) ultima = agora;
}

/** O instante (ms) da última fala do dono vista por este processo, ou 0 se ainda não houve. */
export function ultimaAtividadeDoDono() {
  return ultima;
}

/** Só para teste. */
export function zerarAtividadeDoDono() {
  ultima = 0;
}
