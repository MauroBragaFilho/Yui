// Tipos que o cliente copiado do Yui Desktop (gerado/) importava de @pi-desktop/shared (yui-ponte.ts).
// Copiados à mão, só o que o app do celular usa; se o contrato mudar no Desktop, atualize aqui junto.
export type YuiErroCodigo =
  | "desktop-desligado"
  | "aparelho-nao-autorizado"
  | "escopo-negado"
  | "pareamento-negado"
  | "pareamento-expirado"
  | "renovacao-reutilizada"
  | "muitas-requisicoes"
  | "inteligencia-indisponivel"
  | "tempo-esgotado"
  | "entrada-invalida"
  | "yui-fora-do-ar" // sem resposta da rede (Tailscale, notebook desligado)
  | "nao-conectado" // este aparelho ainda não foi pareado
  | "aviso-indisponivel" // a DM do pareamento não saiu
  | "aparelho-nao-encontrado"
  | "rota-nao-encontrada"
  | "politica-negada";

export type YuiResultado<T> = { ok: true; dados: T } | { ok: false; erro: { codigo: YuiErroCodigo; mensagem: string } };

export type YuiEstadoConexao =
  | { estado: "nao-conectado" }
  | { estado: "pareando"; codigo: string; aparelho: string; expiraEm: string }
  | { estado: "conectado"; aparelho: string; aparelhoId: string; servidor: string }
  | { estado: "erro"; erro: { codigo: YuiErroCodigo; mensagem: string } };

export type YuiEstadoGeral = "ok" | "aviso" | "problema" | "sem-leitura";

export interface YuiResumo {
  yui: { estado: YuiEstadoGeral; frase: string; versao: string; noArDesde: string | null };
  alertas: { nivel: "aviso" | "problema"; texto: string }[];
  pendencias: { autorizacoesDesktop: number; planos: number };
  proximosLembretes: YuiLembrete[];
  guarda: { decisoesHoje: number; negadasHoje: number };
}

export interface YuiAutorizacaoPendente { id: string; ferramenta: string; alvo: string; consequencia: string; pedidaEm: string; expiraEm: string }
export interface YuiPlanoPendente { id: string; titulo: string; resumo: string; pedidaEm: string }
export interface YuiAprovacoes { autorizacoes: YuiAutorizacaoPendente[]; planos: YuiPlanoPendente[] }

export interface YuiLembrete { id: number; texto: string; quando: string; quandoTexto: string; repete?: string | null }
export interface YuiMemoria { id: number | string; texto: string; criadaEm: string }
