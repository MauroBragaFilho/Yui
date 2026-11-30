// Gerado de packages/yui-api do Yui Desktop por scripts/sincronizar-cliente-movel.mjs — não edite aqui.
// Formas das respostas de /v1/desktop/* que o cliente entrega ao app (docs/DESKTOP_API_V1.md).
// Os tipos de tela (YuiResumo, YuiLembrete, ...) vêm de @pi-desktop/shared (yui-ponte.ts).

export interface EntradaPareamento {
  aparelho: string;
  plataforma: string;
  /** sha256 em hexadecimal de um segredo de 32 bytes que só o app conhece. */
  segredoHash: string;
}

export interface PedidoPareamento {
  pedidoId: string;
  /** 6 dígitos. */
  codigo: string;
  expiraEmSegundos: number;
}

/** Credenciais entregues UMA vez (aprovação) ou a cada renovação. Vivem só no processo principal. */
export interface CredenciaisDeAparelho {
  acesso: string;
  acessoExpiraEm: string;
  renovacao: string;
  renovacaoExpiraEm: string;
}

export type EstadoDoPedido =
  | { estado: "pendente" }
  | ({ estado: "aprovado"; aparelhoId: string } & CredenciaisDeAparelho);

export interface ModeloDaYui {
  id: string;
  object: string;
  owned_by: string;
}
