// Gerado de packages/yui-api do Yui Desktop por scripts/sincronizar-cliente-movel.mjs — não edite aqui.
// Apresentação de estados: cor fixa e rótulo por estado, código de pareamento e contagem regressiva.
import type { YuiEstadoGeral } from "../tiposCompartilhados.ts";

export interface ApresentacaoDeEstado {
  estado: YuiEstadoGeral;
  rotulo: string;
  /** Cor fixa por estado (não muda com o tema): o mesmo significado no painel web e no app. */
  cor: string;
  /** Nome da cor, para quem não mostra hexadecimal (leitor de tela, testes). */
  corNome: "verde" | "amarelo" | "vermelho" | "cinza";
}

export const ESTADOS_GERAIS: Readonly<Record<YuiEstadoGeral, ApresentacaoDeEstado>> = {
  ok: { estado: "ok", rotulo: "Tudo certo", cor: "#2e9e5b", corNome: "verde" },
  aviso: { estado: "aviso", rotulo: "Atenção", cor: "#d9a21b", corNome: "amarelo" },
  problema: { estado: "problema", rotulo: "Problema", cor: "#d64545", corNome: "vermelho" },
  "sem-leitura": { estado: "sem-leitura", rotulo: "Sem leitura", cor: "#8a8f98", corNome: "cinza" },
};

/** Estado desconhecido (servidor novo demais) vira "sem-leitura", nunca "ok". */
export function apresentarEstado(estado: unknown): ApresentacaoDeEstado {
  return typeof estado === "string" && Object.hasOwn(ESTADOS_GERAIS, estado)
    ? ESTADOS_GERAIS[estado as YuiEstadoGeral]
    : ESTADOS_GERAIS["sem-leitura"];
}

/** "123456" -> "123-456". Qualquer outra coisa volta como veio. */
export function formatarCodigo(codigo: string): string {
  return /^\d{6}$/.test(codigo) ? `${codigo.slice(0, 3)}-${codigo.slice(3)}` : codigo;
}

/** Só os dígitos, para montar a resposta que o dono manda na DM. */
export function somenteDigitos(codigo: string): string {
  return codigo.replace(/\D/g, "");
}

export function instrucaoDeResposta(codigo: string): string {
  return `Responda sim ${somenteDigitos(codigo)} na sua DM com a Yui no Discord`;
}

/** Segundos que faltam até `expiraEm` (ISO), nunca negativo; data inválida conta como já vencida. */
export function segundosRestantes(expiraEm: string, agora: number = Date.now()): number {
  const alvo = Date.parse(expiraEm);
  if (!Number.isFinite(alvo)) return 0;
  return Math.max(0, Math.ceil((alvo - agora) / 1000));
}

/** 299 -> "4:59". */
export function formatarContagem(segundos: number): string {
  const total = Math.max(0, Math.floor(segundos));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export const LIMITES = {
  aparelho: 60,
  lembreteTexto: 500,
  lembreteQuando: 200,
  busca: 200,
  adiarMinutosMax: 60 * 24 * 365,
} as const;

export type ValidacaoDeEntrada = { ok: true } | { ok: false; motivo: string };

export function validarNovoLembrete(texto: string, quando: string): ValidacaoDeEntrada {
  if (!texto.trim()) return { ok: false, motivo: "Escreva o que a Yui deve lembrar" };
  if (texto.length > LIMITES.lembreteTexto) return { ok: false, motivo: "Texto grande demais" };
  if (!quando.trim()) return { ok: false, motivo: "Diga quando, por exemplo: amanhã às 9h" };
  if (quando.length > LIMITES.lembreteQuando) return { ok: false, motivo: "Horário grande demais" };
  return { ok: true };
}

export function textoDeConfirmacao(acao: "recusar-aprovacao" | "apagar-lembrete" | "apagar-memoria" | "desconectar"): string {
  switch (acao) {
    case "recusar-aprovacao":
      return "Recusar este pedido? A ação do agente não vai acontecer.";
    case "apagar-lembrete":
      return "Apagar este lembrete?";
    case "apagar-memoria":
      return "Apagar esta lembrança da memória da Yui?";
    case "desconectar":
      return "Desconectar este aparelho da Yui? Para voltar, você pareia de novo.";
  }
}
