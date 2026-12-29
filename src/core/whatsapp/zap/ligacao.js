/**
 * A ligação com o WhatsApp. A de verdade é a de conexao.js (só envia no nível `ativo`); `semLigacao()` não conecta nada e o dublê mora em tests/.
 *
 * O contrato NÃO tem "marcar como lida", "ficar online", "entrar em grupo" nem "publicar status", de propósito (o mesmo motivo de
 * ../adaptador.js): qualquer um mudaria o que os OUTROS veem do dono sem ele ter pedido, e o que não existe aqui não tem como ser chamado.
 */

/**
 * @typedef {object} Ligacao
 * @property {(p: { aoEvento: (ev: object | object[]) => void, aoAviso?: () => void, faltaTexto?: (chave: { conversa: string, id: string }) => boolean }) => Promise<void>} iniciar  `aoEvento` recebe um evento neutro (regras.js) ou uma lista deles; `faltaTexto` diz se a guarda ainda espera o texto deste áudio
 * @property {() => Promise<void>} parar
 * @property {() => { conectado: boolean, motivo?: string, final?: string }} estado  `final`: os 4 últimos dígitos do número do próprio dono
 * @property {(p: { destino: string, texto: string, chave: string }) => Promise<{ estado: 'entregue'|'enviado'|'falhou'|'incerto', motivo?: string }>} enviar
 * @property {() => Promise<{ fase: string }>} parear  começa o QR (ou retoma a sessão salva)
 * @property {() => { fase: string, lado?: number, bits?: string, final?: string }} qr  os pontos do QR, nunca o texto dele
 * @property {() => Promise<{ ok: boolean, noCelular: boolean }>} desconectar
 * @property {() => Promise<void>} esquecer  no "apagar": o que veio das mensagens sai; o pareamento fica
 * @property {() => string | null} avisoPendente  o código de uma parada de que o dono ainda não soube
 * @property {() => void} avisoEntregue
 */

/** @returns {Ligacao} */
export function semLigacao() {
  return Object.freeze({
    iniciar: async () => {},
    parar: async () => {},
    estado: () => ({ conectado: false, motivo: 'sem-conexao' }),
    enviar: async () => ({ estado: 'falhou', motivo: 'sem-conexao' }),
    parear: async () => ({ fase: 'sem-biblioteca' }),
    qr: () => ({ fase: 'sem-biblioteca' }),
    desconectar: async () => ({ ok: false, noCelular: false }),
    esquecer: async () => {},
    avisoPendente: () => null,
    avisoEntregue: () => {},
  });
}
