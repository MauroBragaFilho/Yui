/**
 * O contrato de quem fala com o WhatsApp de verdade. Nesta etapa nada conecta: a produção usa `semConexao()` e o dublê mora em tests/.
 *
 * O contrato NÃO tem "marcar como lida", "ficar online", "entrar em grupo" nem "publicar status", de propósito: a Yui lê e, com o "sim" do
 * dono, manda texto. Qualquer uma dessas mudaria o que os OUTROS veem do dono sem ele ter pedido, e o que não existe aqui não tem como ser chamado.
 */

/**
 * @typedef {{ id: string, nome: string|null, nomePublico: string|null, numero: string|null, lid: string|null, grupo: boolean, participantes?: number }} Contato
 *
 * @typedef {object} AdaptadorDoWhatsApp
 * @property {() => Promise<{ conectado: boolean, motivo?: string }>} estado
 * @property {() => Promise<Contato[]>} contatos
 * @property {(p: { destino: string, texto: string, chave: string }) => Promise<{ estado: 'entregue'|'enviado'|'falhou'|'incerto', motivo?: string }>} enviar
 *   `falhou` só com a CERTEZA de que não saiu; na dúvida é `incerto`. `chave` é a mesma para a mesma aprovação (para o adaptador não repetir).
 * @property {() => Promise<{ ok: boolean, mensagens: number, contatos?: number }>} apagarGuardado
 */

/** O adaptador de produção desta etapa. @returns {AdaptadorDoWhatsApp} */
export function semConexao() {
  return Object.freeze({
    estado: async () => ({ conectado: false, motivo: 'sem-conexao' }),
    contatos: async () => [],
    enviar: async () => ({ estado: 'falhou', motivo: 'sem-conexao' }),
    apagarGuardado: async () => ({ ok: true, mensagens: 0 }),
  });
}
