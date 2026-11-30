// Caminho até a Yui (acesso fora de casa, docs/fases/ACESSO_PUBLICO_FUNNEL.md, seção 3).
//  - EXPO_PUBLIC_YUI_SERVER_URLS em ordem: o 1º é o Tailscale; os seguintes são públicos (Funnel). Um endereço só = como sempre foi.
//  - Um `fetch` roteador fica na frente dos clientes (o código copiado do Desktop em api/gerado/ não muda): ele reescreve a origem do pedido
//    para o caminho que está valendo e acrescenta X-Yui-Chave-App SÓ quando o destino é o endereço público.
//  - Escolha: sonda o Tailscale com prazo curto (3 s); erro de rede ou prazo => usa o público, se houver chave; lembra o caminho por 5 min.
//  - A chave nunca vai para log nem para texto de erro; as mensagens deste arquivo são frases fixas.

export type CaminhoDaYui = 'tailscale' | 'publico';

export const CABECALHO_CHAVE_APP = 'X-Yui-Chave-App';
export const PRAZO_DA_SONDA_MS = 3_000;
export const MEMORIA_DO_CAMINHO_MS = 5 * 60_000;

export const MSG_CHAVE_INVALIDA = "A chave do acesso fora de casa está errada. Peça uma nova na DM da Yui: 'gera a chave do acesso público'.";
export const MSG_PUBLICO_DESLIGADO = 'O acesso fora de casa ainda não foi ligado.';
export const MSG_PAREAMENTO_FECHADO = 'O pareamento pela internet está fechado. Na DM da Yui, mande: "libera o pareamento público" e tente de novo em até 10 minutos.';
export const MSG_PUBLICO_OCUPADO = 'A Yui está atendendo muitos pedidos pela internet agora. Tente de novo em instantes.';
export const MSG_PAREAMENTO_EM_USO = 'Já existe um pareamento pela internet em andamento. Termine ou espere ele vencer.';
export const MSG_SEM_TAILSCALE_E_SEM_CHAVE = 'Abra o Tailscale ou cadastre a chave do acesso fora de casa.';

export const ROTULO_DO_CAMINHO: Readonly<Record<CaminhoDaYui, string>> = { tailscale: 'Tailscale', publico: 'Internet (Funnel)' };

/** Nomes dos itens do cofre: a chave NUNCA divide item com a credencial do aparelho. */
export const ITEM_DA_CREDENCIAL = 'yui.aparelho.v1';
export const ITEM_DA_CHAVE_PUBLICA = 'yui.acessoPublico.chave.v1';

export type Enderecos = { tailscale: string; publicos: string[] };

/** A lista (já validada, na ordem) vira: o 1º é o Tailscale, os demais são públicos. Lista vazia = null. */
export function separarEnderecos(lista: readonly string[]): Enderecos | null {
  if (lista.length === 0) return null;
  return { tailscale: lista[0], publicos: lista.slice(1) };
}

/** A chave digitada: sem espaços nas pontas, só caracteres que cabem em cabeçalho HTTP, tamanho razoável. */
export function limparChave(bruta: string | null | undefined): string | null {
  const t = String(bruta ?? '').trim();
  if (!t || t.length > 200 || !/^[\x21-\x7e]+$/.test(t)) return null;
  return t;
}

// ───────────────────────── cofre da chave ─────────────────────────

/** O mínimo do SecureStore (injetável nos testes). */
export interface ItemSeguro {
  ler(nome: string): Promise<string | null>;
  gravar(nome: string, valor: string): Promise<void>;
  apagar(nome: string): Promise<void>;
}

export interface CofreDaChave {
  /** A chave guardada (com cache em memória) ou null. */
  carregar(): Promise<string | null>;
  /** false = chave inválida ou o cofre recusou. */
  salvar(chave: string): Promise<boolean>;
  apagar(): Promise<void>;
}

export function criarCofreDaChave(item: ItemSeguro): CofreDaChave {
  let cache: string | null | undefined;
  return {
    async carregar() {
      if (cache !== undefined) return cache;
      try {
        cache = limparChave(await item.ler(ITEM_DA_CHAVE_PUBLICA));
      } catch {
        return null;
      }
      return cache;
    },
    async salvar(chave) {
      const limpa = limparChave(chave);
      if (!limpa) return false;
      try {
        await item.gravar(ITEM_DA_CHAVE_PUBLICA, limpa);
        cache = limpa;
        return true;
      } catch {
        return false;
      }
    },
    async apagar() {
      cache = null;
      try {
        await item.apagar(ITEM_DA_CHAVE_PUBLICA);
      } catch {
        // sem acesso ao cofre: a chave continua presa a este app
      }
    },
  };
}

// ───────────────────────── roteador ─────────────────────────

export type OpcoesDoRoteador = {
  /** Endereços https do build, na ordem (o 1º é o Tailscale). */
  enderecos: readonly string[];
  lerChave: () => Promise<string | null>;
  fetch?: typeof fetch;
  agora?: () => number;
  prazoDaSondaMs?: number;
  memoriaMs?: number;
  /** Agenda `fn` daqui a `ms`; devolve o cancelamento (relógio injetável nos testes). */
  temporizador?: (fn: () => void, ms: number) => () => void;
  log?: (nivel: 'info' | 'warn', mensagem: string, dados?: unknown) => void;
};

export type Roteador = {
  fetch: typeof fetch;
  /** Há um endereço público na lista do build? (senão o app age como sempre) */
  temPublico: boolean;
  /** O caminho que valeu por último (null antes do primeiro pedido). */
  caminhoAtual(): CaminhoDaYui | null;
  aoMudarCaminho(ouvinte: (caminho: CaminhoDaYui | null) => void): () => void;
  /** Esquece o caminho lembrado (a chave mudou, por exemplo): o próximo pedido escolhe de novo. */
  esquecer(): void;
};

type Sonda = 'ok' | 'rede' | 'prazo';

const respostaDeAviso = (mensagem: string): Response => {
  const texto = JSON.stringify({ error: { code: 'entrada-invalida', message: mensagem } });
  // Só `status` e `text()` são usados pelos clientes. `entrada-invalida` é o único código cuja mensagem do servidor chega à tela.
  return { status: 400, ok: false, text: async () => texto } as unknown as Response;
};

function codigoDoCorpo(texto: string): string | null {
  try {
    const v = JSON.parse(texto) as { error?: { code?: unknown } } | null;
    return typeof v?.error?.code === 'string' ? v.error.code : null;
  } catch {
    return null;
  }
}

function copiarCabecalhos(h: HeadersInit | undefined): Record<string, string> {
  const saida: Record<string, string> = {};
  if (!h) return saida;
  if (typeof Headers !== 'undefined' && h instanceof Headers) {
    h.forEach((v, k) => { saida[k] = v; });
  } else if (Array.isArray(h)) {
    for (const [k, v] of h) saida[k] = v;
  } else {
    Object.assign(saida, h);
  }
  return saida;
}

export function criarRoteador(opcoes: OpcoesDoRoteador): Roteador {
  const enderecos = separarEnderecos(opcoes.enderecos);
  const publico = enderecos?.publicos[0] ?? null;
  const base = opcoes.fetch ?? ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args));
  const agora = opcoes.agora ?? Date.now;
  const prazoMs = opcoes.prazoDaSondaMs ?? PRAZO_DA_SONDA_MS;
  const memoriaMs = opcoes.memoriaMs ?? MEMORIA_DO_CAMINHO_MS;
  const log = opcoes.log ?? (() => undefined);
  const temporizador = opcoes.temporizador ?? ((fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); });

  let ultimo: CaminhoDaYui | null = null;
  let lembrado: { caminho: CaminhoDaYui; ate: number } | null = null;
  let sondando: Promise<Sonda> | null = null;
  const ouvintes = new Set<(c: CaminhoDaYui | null) => void>();

  function lembrar(caminho: CaminhoDaYui): void {
    lembrado = { caminho, ate: agora() + memoriaMs };
    if (ultimo === caminho) return;
    ultimo = caminho;
    for (const o of [...ouvintes]) {
      try { o(caminho); } catch { /* ouvinte da tela não derruba o pedido */ }
    }
  }

  /** Alcançou o Tailscale? Qualquer resposta HTTP conta (até 401/404); erro de rede ou 3 s sem resposta, não. */
  function sondar(): Promise<Sonda> {
    if (sondando) return sondando;
    const controle = new AbortController();
    let cancelar: () => void = () => undefined;
    const prazo = new Promise<Sonda>((resolver) => { cancelar = temporizador(() => resolver('prazo'), prazoMs); });
    const alvo = base(`${enderecos!.tailscale}/`, { method: 'GET', signal: controle.signal, headers: { Accept: 'application/json' } })
      .then((): Sonda => 'ok', (): Sonda => 'rede');
    const p = Promise.race([alvo, prazo]).finally(() => {
      cancelar();
      controle.abort();
      sondando = null;
    });
    sondando = p;
    return p;
  }

  /** O caminho para este pedido, ou o aviso que explica por que não há. */
  async function escolher(chave: string | null): Promise<{ caminho: CaminhoDaYui } | { aviso: string }> {
    if (!publico) return { caminho: 'tailscale' };
    if (lembrado && agora() < lembrado.ate && (lembrado.caminho === 'tailscale' || chave)) return { caminho: lembrado.caminho };
    lembrado = null;
    const r = await sondar();
    if (r === 'ok') {
      lembrar('tailscale');
      return { caminho: 'tailscale' };
    }
    log('info', 'Tailscale não alcançado; avaliando o acesso fora de casa', { motivo: r, temChave: Boolean(chave) });
    if (!chave) return { aviso: MSG_SEM_TAILSCALE_E_SEM_CHAVE };
    lembrar('publico');
    return { caminho: 'publico' };
  }

  const rotear = async (entrada: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    const texto = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : (entrada as Request).url;
    let url: URL;
    try { url = new URL(texto); } catch { return base(entrada, init); }
    const conhecido = enderecos && (url.origin === enderecos.tailscale || enderecos.publicos.includes(url.origin));
    if (!enderecos || !conhecido) return base(entrada, init);

    const chave = publico ? await opcoes.lerChave() : null;
    const escolha = await escolher(chave);
    if ('aviso' in escolha) return respostaDeAviso(escolha.aviso);

    const origem = escolha.caminho === 'publico' ? publico! : enderecos.tailscale;
    const cabecalhos = copiarCabecalhos(init?.headers);
    for (const nome of Object.keys(cabecalhos)) if (nome.toLowerCase() === CABECALHO_CHAVE_APP.toLowerCase()) delete cabecalhos[nome];
    if (escolha.caminho === 'publico' && chave) cabecalhos[CABECALHO_CHAVE_APP] = chave;

    let resposta: Response;
    try {
      resposta = await base(`${origem}${url.pathname}${url.search}`, { ...init, headers: cabecalhos });
    } catch (e) {
      // Falha de rede (ou o prazo do chamador): o caminho lembrado pode ter piorado, então o próximo pedido escolhe de novo.
      lembrado = null;
      throw e;
    }

    if (escolha.caminho === 'publico' && (resposta.status === 401 || resposta.status === 403 || resposta.status === 409 || resposta.status === 503)) {
      const corpo = await resposta.text();
      const codigo = codigoDoCorpo(corpo);
      if (resposta.status === 401 && codigo === 'chave-app-invalida') return respostaDeAviso(MSG_CHAVE_INVALIDA);
      if (resposta.status === 503 && codigo === 'acesso-publico-sem-chave') return respostaDeAviso(MSG_PUBLICO_DESLIGADO);
      // condições da Liz (30/11): o pareamento pela internet só numa janela aberta pela DM; a porta pública tem vagas limitadas
      if (resposta.status === 403 && codigo === 'pareamento-publico-fechado') return respostaDeAviso(MSG_PAREAMENTO_FECHADO);
      if (resposta.status === 503 && codigo === 'ocupado') return respostaDeAviso(MSG_PUBLICO_OCUPADO);
      if (resposta.status === 409 && codigo === 'pareamento-publico-em-uso') return respostaDeAviso(MSG_PAREAMENTO_EM_USO);
      return { status: resposta.status, ok: false, text: async () => corpo } as unknown as Response;
    }
    return resposta;
  };

  return {
    fetch: rotear as typeof fetch,
    temPublico: publico !== null,
    caminhoAtual: () => ultimo,
    aoMudarCaminho(ouvinte) {
      ouvintes.add(ouvinte);
      return () => ouvintes.delete(ouvinte);
    },
    esquecer() {
      lembrado = null;
    },
  };
}
