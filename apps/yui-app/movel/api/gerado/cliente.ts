// Gerado de packages/yui-api do Yui Desktop por scripts/sincronizar-cliente-movel.mjs — não edite aqui.
// Cliente das rotas /v1/desktop/* (docs/DESKTOP_API_V1.md). Sem segredo próprio: quem chama passa o token de acesso a cada
// chamada. `fetch` é injetável (testes, Electron `net.fetch`). Toda falha vira YuiResultado, nunca exceção.
import type {
  YuiAprovacoes,
  YuiLembrete,
  YuiMemoria,
  YuiResultado,
  YuiResumo,
} from "../tiposCompartilhados.ts";
import { erro, erroDaResposta, ok } from "./erros.ts";
import type {
  CredenciaisDeAparelho,
  EntradaPareamento,
  EstadoDoPedido,
  ModeloDaYui,
  PedidoPareamento,
} from "./tipos.ts";

export interface OpcoesDoCliente {
  /** Origem da Yui, sem caminho (ex.: https://notebook.ts.net:3939). */
  base: string;
  fetch?: typeof fetch;
  /** Prazo por chamada (ms). Padrão 15 s. */
  prazoMs?: number;
}

export const PRAZO_PADRAO_MS = 15_000;

interface Requisicao {
  metodo: "GET" | "POST" | "DELETE";
  caminho: string;
  acesso?: string;
  segredo?: string;
  corpo?: unknown;
}

type Envio = { ok: true; status: number; corpo: unknown } | { ok: false; erro: YuiResultado<never> };

export interface ClienteYui {
  parear(entrada: EntradaPareamento): Promise<YuiResultado<PedidoPareamento>>;
  consultarPareamento(pedidoId: string, segredo: string): Promise<YuiResultado<EstadoDoPedido>>;
  renovar(renovacao: string): Promise<YuiResultado<CredenciaisDeAparelho>>;
  sair(acesso: string): Promise<YuiResultado<null>>;
  resumo(acesso: string): Promise<YuiResultado<YuiResumo>>;
  aprovacoes: {
    listar(acesso: string): Promise<YuiResultado<YuiAprovacoes>>;
    recusar(acesso: string, id: string): Promise<YuiResultado<null>>;
  };
  lembretes: {
    listar(acesso: string): Promise<YuiResultado<YuiLembrete[]>>;
    criar(acesso: string, texto: string, quando: string): Promise<YuiResultado<YuiLembrete>>;
    adiar(acesso: string, id: number, opcao: { minutos?: number; quando?: string }): Promise<YuiResultado<YuiLembrete>>;
    apagar(acesso: string, id: number): Promise<YuiResultado<null>>;
  };
  memoria: {
    listar(acesso: string, busca?: string): Promise<YuiResultado<YuiMemoria[]>>;
    apagar(acesso: string, id: number | string): Promise<YuiResultado<null>>;
  };
  modelos(acesso: string): Promise<YuiResultado<ModeloDaYui[]>>;
  /** Chat sem streaming (o streaming passa direto pelo repassador do app). */
  chat(acesso: string, corpo: { model: string; messages: unknown[] }): Promise<YuiResultado<unknown>>;
}

function ehObjeto(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
const ehTexto = (v: unknown): v is string => typeof v === "string";

function lerCredenciais(v: unknown): CredenciaisDeAparelho | null {
  if (!ehObjeto(v)) return null;
  const { acesso, acessoExpiraEm, renovacao, renovacaoExpiraEm } = v;
  if (!ehTexto(acesso) || !ehTexto(acessoExpiraEm) || !ehTexto(renovacao) || !ehTexto(renovacaoExpiraEm)) return null;
  if (!acesso || !renovacao) return null;
  return { acesso, acessoExpiraEm, renovacao, renovacaoExpiraEm };
}

const RESPOSTA_INESPERADA = "Resposta inesperada da Yui";

export function criarClienteYui(opcoes: OpcoesDoCliente): ClienteYui {
  const base = opcoes.base.replace(/\/+$/, "");
  const chamar = opcoes.fetch ?? ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args));
  const prazoMs = opcoes.prazoMs ?? PRAZO_PADRAO_MS;

  async function enviar(req: Requisicao): Promise<Envio> {
    const controle = new AbortController();
    const relogio = setTimeout(() => controle.abort(), prazoMs);
    try {
      const cabecalhos: Record<string, string> = { Accept: "application/json" };
      if (req.corpo !== undefined) cabecalhos["Content-Type"] = "application/json";
      if (req.acesso) cabecalhos.Authorization = `Bearer ${req.acesso}`;
      if (req.segredo) cabecalhos["X-Yui-Segredo"] = req.segredo;
      const resposta = await chamar(`${base}${req.caminho}`, {
        method: req.metodo,
        headers: cabecalhos,
        body: req.corpo === undefined ? undefined : JSON.stringify(req.corpo),
        signal: controle.signal,
        redirect: "error",
      });
      const texto = await resposta.text();
      let corpo: unknown = null;
      if (texto) {
        try {
          corpo = JSON.parse(texto);
        } catch {
          corpo = null;
        }
      }
      return { ok: true, status: resposta.status, corpo };
    } catch (e) {
      const abortou = controle.signal.aborted || (e instanceof Error && e.name === "AbortError");
      return { ok: false, erro: erro(abortou ? "tempo-esgotado" : "yui-fora-do-ar") };
    } finally {
      clearTimeout(relogio);
    }
  }

  /** Chamada comum: 2xx devolve `converter(corpo)`; qualquer outro status vira o erro do código. */
  async function pedir<T>(req: Requisicao, converter: (corpo: unknown) => T | null): Promise<YuiResultado<T>> {
    const r = await enviar(req);
    if (!r.ok) return r.erro as YuiResultado<T>;
    if (r.status < 200 || r.status >= 300) return { ok: false, erro: erroDaResposta(r.status, r.corpo) };
    const dados = converter(r.corpo);
    return dados === null ? erro("yui-fora-do-ar", RESPOSTA_INESPERADA) : ok(dados);
  }

  /** Rotas que só confirmam: devolve `null` em caso de sucesso. */
  async function confirmar(req: Requisicao): Promise<YuiResultado<null>> {
    const r = await pedir(req, () => true);
    return r.ok ? ok(null) : r;
  }

  const idNaRota = (id: string | number) => encodeURIComponent(String(id));

  return {
    parear: (entrada) =>
      pedir({ metodo: "POST", caminho: "/v1/desktop/parear", corpo: entrada }, (c) => {
        if (!ehObjeto(c) || !ehTexto(c.pedidoId) || !ehTexto(c.codigo) || typeof c.expiraEmSegundos !== "number") return null;
        return { pedidoId: c.pedidoId, codigo: c.codigo, expiraEmSegundos: c.expiraEmSegundos };
      }),

    async consultarPareamento(pedidoId, segredo) {
      const r = await enviar({ metodo: "GET", caminho: `/v1/desktop/parear/${idNaRota(pedidoId)}`, segredo });
      if (!r.ok) return r.erro as YuiResultado<EstadoDoPedido>;
      const { status, corpo } = r;
      // 202 e o código "pareamento-pendente" significam o mesmo: o dono ainda não respondeu.
      if (status === 202) return ok({ estado: "pendente" });
      if (status >= 200 && status < 300) {
        if (!ehObjeto(corpo)) return erro("yui-fora-do-ar", RESPOSTA_INESPERADA);
        if (corpo.estado === "pendente") return ok({ estado: "pendente" });
        const credenciais = lerCredenciais(corpo);
        if (corpo.estado === "aprovado" && credenciais && ehTexto(corpo.aparelhoId) && corpo.aparelhoId) {
          return ok({ estado: "aprovado", aparelhoId: corpo.aparelhoId, ...credenciais });
        }
        return erro("yui-fora-do-ar", RESPOSTA_INESPERADA);
      }
      const bruto = ehObjeto(corpo) && ehObjeto(corpo.error) ? corpo.error.code : undefined;
      if (bruto === "pareamento-pendente") return ok({ estado: "pendente" });
      return { ok: false, erro: erroDaResposta(status, corpo) };
    },

    renovar: (renovacao) =>
      pedir({ metodo: "POST", caminho: "/v1/desktop/token", corpo: { renovacao } }, lerCredenciais),

    sair: (acesso) => confirmar({ metodo: "POST", caminho: "/v1/desktop/sair", acesso, corpo: {} }),

    resumo: (acesso) =>
      pedir({ metodo: "GET", caminho: "/v1/desktop/resumo", acesso }, (c) =>
        ehObjeto(c) && ehObjeto(c.yui) && Array.isArray(c.alertas) && ehObjeto(c.pendencias) && Array.isArray(c.proximosLembretes) && ehObjeto(c.guarda)
          ? (c as unknown as YuiResumo)
          : null,
      ),

    aprovacoes: {
      listar: (acesso) =>
        pedir({ metodo: "GET", caminho: "/v1/desktop/aprovacoes", acesso }, (c) =>
          ehObjeto(c) && Array.isArray(c.autorizacoes) && Array.isArray(c.planos) ? (c as unknown as YuiAprovacoes) : null,
        ),
      recusar: (acesso, id) =>
        confirmar({ metodo: "POST", caminho: `/v1/desktop/aprovacoes/${idNaRota(id)}/recusar`, acesso, corpo: {} }),
    },

    lembretes: {
      listar: (acesso) =>
        pedir({ metodo: "GET", caminho: "/v1/desktop/lembretes", acesso }, (c) => (Array.isArray(c) ? (c as YuiLembrete[]) : null)),
      criar: (acesso, texto, quando) =>
        pedir({ metodo: "POST", caminho: "/v1/desktop/lembretes", acesso, corpo: { texto, quando } }, (c) =>
          ehObjeto(c) && typeof c.id === "number" ? (c as unknown as YuiLembrete) : null,
        ),
      adiar: (acesso, id, opcao) =>
        pedir({ metodo: "POST", caminho: `/v1/desktop/lembretes/${idNaRota(id)}/adiar`, acesso, corpo: opcao }, (c) =>
          ehObjeto(c) && typeof c.id === "number" ? (c as unknown as YuiLembrete) : null,
        ),
      apagar: (acesso, id) => confirmar({ metodo: "DELETE", caminho: `/v1/desktop/lembretes/${idNaRota(id)}`, acesso }),
    },

    memoria: {
      listar: (acesso, busca) =>
        pedir(
          { metodo: "GET", caminho: `/v1/desktop/memoria${busca ? `?busca=${encodeURIComponent(busca)}` : ""}`, acesso },
          (c) => (Array.isArray(c) ? (c as YuiMemoria[]) : null),
        ),
      apagar: (acesso, id) => confirmar({ metodo: "DELETE", caminho: `/v1/desktop/memoria/${idNaRota(id)}`, acesso }),
    },

    modelos: (acesso) =>
      pedir({ metodo: "GET", caminho: "/v1/desktop/models", acesso }, (c) =>
        ehObjeto(c) && Array.isArray(c.data) ? (c.data as ModeloDaYui[]) : null,
      ),

    chat: (acesso, corpo) =>
      pedir({ metodo: "POST", caminho: "/v1/desktop/chat/completions", acesso, corpo: { ...corpo, stream: false } }, (c) =>
        ehObjeto(c) ? c : null,
      ),
  };
}
