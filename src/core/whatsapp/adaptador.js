/**
 * O contrato de quem fala com o WhatsApp de verdade: a produção usa o programa separado (adaptadorDoZap.js) e o dublê mora em tests/.
 *
 * O contrato NÃO tem "marcar como lida", "ficar online", "entrar em grupo" nem "publicar status", de propósito: a Yui lê e, com o "sim" do
 * dono, manda texto. Qualquer uma dessas mudaria o que os OUTROS veem do dono sem ele ter pedido, e o que não existe aqui não tem como ser chamado.
 */

/**
 * @typedef {{ id: string, nome: string|null, nomePublico: string|null, numero: string|null, lid: string|null, grupo: boolean, participantes?: number }} Contato
 *
 * @typedef {object} AdaptadorDoWhatsApp
 * @property {() => Promise<{ conectado: boolean, motivo?: string, final?: string }>} estado  `final`: os 4 últimos dígitos do número do dono
 * @property {() => Promise<{ fase: string }>} parear  começa (ou retoma) a conexão
 * @property {() => Promise<{ fase: string, lado?: number, bits?: string, final?: string }>} qr  a matriz do QR code em 0 e 1, linha por linha
 * @property {() => Promise<{ ok: boolean, noCelular: boolean }>} desconectar  `noCelular`: o WhatsApp foi avisado e o aparelho saiu da lista
 * @property {() => Promise<Contato[]>} contatos
 * @property {(p: { conversa?: string|null, desde?: number, ate?: number, limite?: number }) => Promise<{ mensagens: object[], mais: boolean }>} mensagens
 *   as mais recentes do intervalo, em ordem de tempo: { conversa, id, autor, autorNome, minha, quando, texto, midia, cortado }. `mais`: há outras.
 * @property {(p: { destino: string, texto: string, chave: string }) => Promise<{ estado: 'entregue'|'enviado'|'falhou'|'incerto', motivo?: string }>} enviar
 *   `falhou` só com a CERTEZA de que não saiu; na dúvida é `incerto`. `chave` é a mesma para a mesma aprovação (para o adaptador não repetir).
 * @property {() => Promise<{ ok: boolean, mensagens: number, contatos?: number }>} apagarGuardado
 */

/** As fases (e motivos) que valem; o que vier fora disto é 'erro'. */
export const FASES = Object.freeze(['sem-pareamento', 'abrindo', 'qr', 'conectando', 'conectado', 'esperando', 'espere', 'venceu', 'desvinculado',
  'recusado', 'substituido', 'desatualizado', 'sessao-perdida', 'sem-biblioteca', 'sem-conexao', 'sem-programa', 'erro']);

export const finalValido = (v) => typeof v === 'string' && /^\d{4}$/.test(v);

/** A resposta do QR reconstruída campo a campo: a matriz só passa inteira e do tamanho certo. */
export function conferirQr(r) {
  const { lado, bits, final } = r ?? {};
  const matriz = Number.isInteger(lado) && lado >= 21 && lado <= 177 && typeof bits === 'string' && bits.length === lado * lado && /^[01]+$/.test(bits);
  return { fase: FASES.includes(r?.fase) ? r.fase : 'erro', ...(matriz ? { lado, bits } : {}), ...(finalValido(final) ? { final } : {}) };
}

/** Sem programa nenhum (testes e reserva). @returns {AdaptadorDoWhatsApp} */
export function semConexao() {
  return Object.freeze({
    estado: async () => ({ conectado: false, motivo: 'sem-conexao' }),
    parear: async () => ({ fase: 'sem-programa' }),
    qr: async () => ({ fase: 'sem-programa' }),
    desconectar: async () => ({ ok: false, noCelular: false }),
    contatos: async () => [],
    mensagens: async () => ({ mensagens: [], mais: false }),
    enviar: async () => ({ estado: 'falhou', motivo: 'sem-conexao' }),
    apagarGuardado: async () => ({ ok: true, mensagens: 0 }),
  });
}
