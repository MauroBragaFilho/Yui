// Cliente das rotas de conversas do servidor (docs/fases/CONVERSAS_E_MOVEL.md, seção 2):
//   GET /v1/desktop/conversas?limite=N · GET/DELETE /v1/desktop/conversas/<id> · POST /v1/desktop/chat/completions com X-Yui-Conversa.
// Mesmo jeito do cliente copiado do Desktop: `fetch` injetável e toda falha vira resultado, nunca exceção.
import { erro, erroDaResposta, ok } from './gerado/erros.ts';
import type { YuiErroCodigo } from './tiposCompartilhados.ts';
import { cabecalhoDeLocal, validarAcao, type AcaoDaYui } from '../acoesLogic.ts';

/** Os códigos da Yui mais um só do celular: a conversa pedida não existe mais (404 `nao-encontrada`). */
export type CodigoMovel = YuiErroCodigo | 'conversa-nao-encontrada';
export type ErroMovel = { codigo: CodigoMovel; mensagem: string };
export type ResultadoMovel<T> = { ok: true; dados: T } | { ok: false; erro: ErroMovel };

export const MENSAGEM_CONVERSA_SUMIU = 'Esta conversa não existe mais no servidor';
export const PRAZO_CONVERSAS_MS = 15_000;
/** O servidor corta o chat em 110 s; o celular espera um pouco mais para ler a resposta de erro dele. */
export const PRAZO_CHAT_MS = 125_000;
/** O id aceito pelo servidor: 12 a 32 hexadecimais minúsculos. */
export const RE_ID_CONVERSA = /^[0-9a-f]{12,32}$/;

export type OrigemDaConversa = 'desktop' | 'celular';

export interface ConversaResumo {
  id: string;
  titulo: string;
  origem: OrigemDaConversa;
  criadaEm: string;
  atualizadaEm: string;
  mensagens: number;
  compactada: boolean;
}

export interface MensagemDaConversa {
  role: 'user' | 'assistant';
  texto: string;
  em: string;
  origem: OrigemDaConversa;
}

export interface ConversaAberta {
  id: string;
  titulo: string;
  origem: OrigemDaConversa;
  criadaEm: string;
  atualizadaEm: string;
  resumo: string | null;
  mensagens: MensagemDaConversa[];
}

export interface OpcoesDoClienteConversas {
  /** Origem da Yui, sem caminho (https://notebook.ts.net:3939). */
  base: string;
  fetch?: typeof fetch;
  prazoMs?: number;
  /** Prazo do chat (a resposta da IA demora mais que uma consulta). */
  prazoChatMs?: number;
}

export interface ClienteConversas {
  listar(acesso: string, limite?: number): Promise<ResultadoMovel<ConversaResumo[]>>;
  abrir(acesso: string, id: string): Promise<ResultadoMovel<ConversaAberta>>;
  apagar(acesso: string, id: string): Promise<ResultadoMovel<null>>;
  /**
   * Uma troca no chat: manda SÓ a fala nova (a conversa inteira é do servidor), sem `tools` e sem stream. Devolve o texto da Yui
   * e, quando o servidor pediu, a ação validada (abrir YouTube Music ou Waze). A posição, se vier, vai só neste pedido (X-Yui-Local).
   */
  enviar(acesso: string, id: string, texto: string, opcoes?: OpcoesDoEnvio): Promise<ResultadoMovel<RespostaDoChat>>;
}

export interface OpcoesDoEnvio {
  /** Posição em graus decimais, só para pedido de rota. Vira o cabeçalho X-Yui-Local com 3 casas. */
  posicao?: { lat: number; lon: number } | null;
}

export interface RespostaDoChat {
  texto: string;
  acao: AcaoDaYui | null;
}

const ehObjeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const ehTexto = (v: unknown): v is string => typeof v === 'string';
const origemDe = (v: unknown): OrigemDaConversa => (v === 'celular' ? 'celular' : 'desktop');
const tituloDe = (v: unknown): string => (ehTexto(v) && v.trim() ? v : 'Conversa sem título');

function lerResumo(v: unknown): ConversaResumo | null {
  if (!ehObjeto(v) || !ehTexto(v.id) || !RE_ID_CONVERSA.test(v.id)) return null;
  return {
    id: v.id,
    titulo: tituloDe(v.titulo),
    origem: origemDe(v.origem),
    criadaEm: ehTexto(v.criadaEm) ? v.criadaEm : '',
    atualizadaEm: ehTexto(v.atualizadaEm) ? v.atualizadaEm : '',
    mensagens: typeof v.mensagens === 'number' ? v.mensagens : 0,
    compactada: v.compactada === true,
  };
}

function lerAberta(v: unknown): ConversaAberta | null {
  if (!ehObjeto(v) || !ehTexto(v.id) || !Array.isArray(v.mensagens)) return null;
  const mensagens: MensagemDaConversa[] = [];
  for (const m of v.mensagens) {
    if (!ehObjeto(m) || (m.role !== 'user' && m.role !== 'assistant') || !ehTexto(m.texto)) continue;
    mensagens.push({ role: m.role, texto: m.texto, em: ehTexto(m.em) ? m.em : '', origem: origemDe(m.origem) });
  }
  return {
    id: v.id,
    titulo: tituloDe(v.titulo),
    origem: origemDe(v.origem),
    criadaEm: ehTexto(v.criadaEm) ? v.criadaEm : '',
    atualizadaEm: ehTexto(v.atualizadaEm) ? v.atualizadaEm : '',
    resumo: ehTexto(v.resumo) && v.resumo.trim() ? v.resumo : null,
    mensagens,
  };
}

export function criarClienteConversas(opcoes: OpcoesDoClienteConversas): ClienteConversas {
  const base = opcoes.base.replace(/\/+$/, '');
  const chamar = opcoes.fetch ?? ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args));
  const prazoMs = opcoes.prazoMs ?? PRAZO_CONVERSAS_MS;
  const prazoChatMs = opcoes.prazoChatMs ?? PRAZO_CHAT_MS;

  type Req = { metodo: 'GET' | 'POST' | 'DELETE'; caminho: string; acesso: string; corpo?: unknown; cabecalhos?: Record<string, string>; prazo?: number };

  async function pedir<T>(req: Req, converter: (corpo: unknown) => T | null, de404 = false): Promise<ResultadoMovel<T>> {
    const controle = new AbortController();
    const relogio = setTimeout(() => controle.abort(), req.prazo ?? prazoMs);
    try {
      const cabecalhos: Record<string, string> = { Accept: 'application/json', Authorization: `Bearer ${req.acesso}`, ...req.cabecalhos };
      if (req.corpo !== undefined) cabecalhos['Content-Type'] = 'application/json';
      const resposta = await chamar(`${base}${req.caminho}`, {
        method: req.metodo,
        headers: cabecalhos,
        body: req.corpo === undefined ? undefined : JSON.stringify(req.corpo),
        signal: controle.signal,
        redirect: 'error',
      });
      const texto = await resposta.text();
      let corpo: unknown = null;
      if (texto) {
        try { corpo = JSON.parse(texto); } catch { corpo = null; }
      }
      if (resposta.status < 200 || resposta.status >= 300) {
        // 404 de uma conversa: o servidor responde `nao-encontrada`. Qualquer outro 404 segue a regra comum.
        if (de404 && resposta.status === 404) {
          const codigo = ehObjeto(corpo) && ehObjeto(corpo.error) ? corpo.error.code : undefined;
          if (codigo === 'nao-encontrada' || codigo === 'nao-encontrado') {
            return { ok: false, erro: { codigo: 'conversa-nao-encontrada', mensagem: MENSAGEM_CONVERSA_SUMIU } };
          }
        }
        return { ok: false, erro: erroDaResposta(resposta.status, corpo) };
      }
      const dados = converter(corpo);
      return dados === null ? erro('yui-fora-do-ar', 'Resposta inesperada da Yui') : ok(dados);
    } catch (e) {
      const abortou = controle.signal.aborted || (e instanceof Error && e.name === 'AbortError');
      return erro(abortou ? 'tempo-esgotado' : 'yui-fora-do-ar');
    } finally {
      clearTimeout(relogio);
    }
  }

  const idNaRota = (id: string) => encodeURIComponent(id);

  return {
    listar: (acesso, limite = 50) => {
      const n = Math.min(200, Math.max(1, Math.floor(limite) || 50));
      return pedir({ metodo: 'GET', caminho: `/v1/desktop/conversas?limite=${n}`, acesso }, (c) => {
        if (!ehObjeto(c) || !Array.isArray(c.conversas)) return null;
        return c.conversas.map(lerResumo).filter((x): x is ConversaResumo => x !== null);
      });
    },

    abrir: (acesso, id) => pedir({ metodo: 'GET', caminho: `/v1/desktop/conversas/${idNaRota(id)}`, acesso }, lerAberta, true),

    apagar: async (acesso, id) => {
      const r = await pedir({ metodo: 'DELETE', caminho: `/v1/desktop/conversas/${idNaRota(id)}`, acesso }, () => true, true);
      return r.ok ? ok(null) : r;
    },

    enviar: async (acesso, id, texto, opcoes) => {
      const cabecalhos: Record<string, string> = { 'X-Yui-Conversa': id };
      const local = opcoes?.posicao ? cabecalhoDeLocal(opcoes.posicao.lat, opcoes.posicao.lon) : null;
      if (local) cabecalhos['X-Yui-Local'] = local;
      const r = await pedir<RespostaDoChat>(
        {
          metodo: 'POST',
          caminho: '/v1/desktop/chat/completions',
          acesso,
          cabecalhos,
          prazo: prazoChatMs,
          corpo: { model: 'yui', stream: false, messages: [{ role: 'user', content: texto }] },
        },
        (c) => {
          const escolha = ehObjeto(c) && Array.isArray(c.choices) ? c.choices[0] : null;
          const conteudo = ehObjeto(escolha) && ehObjeto(escolha.message) ? escolha.message.content : null;
          return ehTexto(conteudo) ? { texto: conteudo, acao: validarAcao(ehObjeto(c) ? c.yui_acao : null) } : null;
        },
      );
      if (r.ok && !r.dados.texto.trim()) return erro('inteligencia-indisponivel');
      return r;
    },
  };
}
