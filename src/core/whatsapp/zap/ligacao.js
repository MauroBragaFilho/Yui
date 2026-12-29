/**
 * A ligação com o WhatsApp. Nesta etapa nada conecta: o programa usa `semLigacao()` e o dublê mora em tests/.
 *
 * O contrato NÃO tem "marcar como lida", "ficar online", "entrar em grupo" nem "publicar status", de propósito (o mesmo motivo de
 * ../adaptador.js): qualquer um mudaria o que os OUTROS veem do dono sem ele ter pedido, e o que não existe aqui não tem como ser chamado.
 */

/**
 * @typedef {object} Ligacao
 * @property {(p: { aoEvento: (ev: object | object[]) => void }) => Promise<void>} iniciar  `aoEvento` recebe um evento neutro (regras.js) ou uma lista deles
 * @property {() => Promise<void>} parar
 * @property {() => { conectado: boolean, motivo?: string }} estado
 * @property {(p: { destino: string, texto: string, chave: string }) => Promise<{ estado: 'entregue'|'enviado'|'falhou'|'incerto', motivo?: string }>} enviar
 */

/** @returns {Ligacao} */
export function semLigacao() {
  return Object.freeze({
    iniciar: async () => {},
    parar: async () => {},
    estado: () => ({ conectado: false, motivo: 'sem-conexao' }),
    enviar: async () => ({ estado: 'falhou', motivo: 'sem-conexao' }),
  });
}
