// Gerado de packages/yui-api do Yui Desktop por scripts/sincronizar-cliente-movel.mjs — não edite aqui.
// Códigos de erro da Yui e as frases em português para a tela e para o chat.
// A tela escolhe o texto pelo CÓDIGO: o que o servidor escreve em `message` nunca é a fonte (só `entrada-invalida` o aproveita,
// porque a pergunta do leitor de datas vem de lá).
import type { YuiErroCodigo, YuiResultado } from "../tiposCompartilhados.ts";

export const CODIGOS_DE_ERRO: readonly YuiErroCodigo[] = [
  "desktop-desligado",
  "aparelho-nao-autorizado",
  "escopo-negado",
  "pareamento-negado",
  "pareamento-expirado",
  "renovacao-reutilizada",
  "muitas-requisicoes",
  "inteligencia-indisponivel",
  "tempo-esgotado",
  "entrada-invalida",
  "yui-fora-do-ar",
  "nao-conectado",
  "aviso-indisponivel",
  "aparelho-nao-encontrado",
  "rota-nao-encontrada",
  "politica-negada",
];

/** Frase por causa. As seis do chat (Yui fora do ar, não autorizado, sem resposta, tempo, muitas mensagens, conectar) são estas mesmas. */
export const MENSAGENS_DE_ERRO: Readonly<Record<YuiErroCodigo, string>> = {
  "desktop-desligado": "O Yui Desktop está desligado na Yui",
  "aparelho-nao-autorizado": "Este aparelho não está autorizado (conecte de novo)",
  "escopo-negado": "Este aparelho não tem permissão para isso",
  "pareamento-negado": "O pareamento foi recusado",
  "pareamento-expirado": "O código expirou, tente conectar de novo",
  "renovacao-reutilizada": "Por segurança, este aparelho foi desconectado (conecte de novo)",
  "muitas-requisicoes": "Muitas mensagens seguidas",
  "inteligencia-indisponivel": "A Yui não conseguiu responder agora",
  "tempo-esgotado": "Tempo esgotado",
  "entrada-invalida": "A Yui não entendeu o pedido",
  "yui-fora-do-ar": "Yui fora do ar",
  "nao-conectado": "Conecte o app à Yui",
  "aviso-indisponivel": "A Yui não conseguiu enviar o aviso na sua DM do Discord",
  "aparelho-nao-encontrado": "A Yui não conhece este aparelho (conecte de novo)",
  "rota-nao-encontrada": "Esta versão da Yui não tem essa função",
  "politica-negada": "A política da Yui não permite isso",
};

export function ehCodigoDeErro(valor: unknown): valor is YuiErroCodigo {
  return typeof valor === "string" && (CODIGOS_DE_ERRO as readonly string[]).includes(valor);
}

export function mensagemDoErro(codigo: YuiErroCodigo): string {
  return MENSAGENS_DE_ERRO[codigo];
}

export function detalheDoErro(codigo: YuiErroCodigo, mensagem?: string): { codigo: YuiErroCodigo; mensagem: string } {
  return { codigo, mensagem: mensagem ?? mensagemDoErro(codigo) };
}

export function erro<T = never>(codigo: YuiErroCodigo, mensagem?: string): YuiResultado<T> {
  return { ok: false, erro: detalheDoErro(codigo, mensagem) };
}

export function ok<T>(dados: T): YuiResultado<T> {
  return { ok: true, dados };
}

/** Quando o servidor responde sem um código que conhecemos, o status HTTP decide. */
export function codigoPorStatus(status: number): YuiErroCodigo {
  if (status === 400) return "entrada-invalida";
  if (status === 401) return "aparelho-nao-autorizado";
  if (status === 403) return "escopo-negado";
  if (status === 404) return "desktop-desligado";
  if (status === 410) return "pareamento-expirado";
  if (status === 429) return "muitas-requisicoes";
  if (status === 503) return "inteligencia-indisponivel";
  if (status === 504 || status === 408) return "tempo-esgotado";
  return "yui-fora-do-ar";
}

/** Lê `{ error: { code, message } }` de um corpo já decodificado e devolve o erro de tela. */
export function erroDaResposta(status: number, corpo: unknown): { codigo: YuiErroCodigo; mensagem: string } {
  const bruto = corpo && typeof corpo === "object" ? (corpo as { error?: unknown }).error : undefined;
  const codigoServidor =
    bruto && typeof bruto === "object" ? (bruto as { code?: unknown }).code : undefined;
  const codigo = ehCodigoDeErro(codigoServidor) ? codigoServidor : codigoPorStatus(status);
  const textoServidor =
    bruto && typeof bruto === "object" ? (bruto as { message?: unknown }).message : undefined;
  const mensagem =
    codigo === "entrada-invalida" && typeof textoServidor === "string" && textoServidor.trim()
      ? textoServidor.trim().slice(0, 300)
      : mensagemDoErro(codigo);
  return { codigo, mensagem };
}

/** Erros que significam "esta credencial acabou": o app apaga o que guardou e volta a "não conectado". */
export function erroDeCredencialPerdida(codigo: YuiErroCodigo): boolean {
  return codigo === "renovacao-reutilizada" || codigo === "aparelho-nao-autorizado" || codigo === "aparelho-nao-encontrado";
}
