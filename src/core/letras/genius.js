// O Genius (https://genius.com) como AJUDA das letras, pela API oficial e o token gratuito do cliente (GENIUS_ACCESS_TOKEN, criado em genius.com/api-clients).
//
// A API do Genius NÃO entrega o texto da letra: só título, artista, popularidade (visitas) e o link da página. Copiar a letra da página do site é proibido
// pelos termos do Genius e a Yui não faz. Para que ele serve aqui (pedido do Braga, 04/12/2026):
//  - quando a pessoa dá só o título ("True Faith"), decidir pelo artista mais visto ou, sem vencedor claro, perguntar "qual artista?";
//  - corrigir o nome antes de buscar a letra no LRCLIB;
//  - quando o LRCLIB não tem a letra, mandar o link da página do Genius.
//
// Regras:
//  - o token vai SÓ no cabeçalho Authorization e nunca entra em log, auditoria nem erro; o único dado que sai é o texto da busca;
//  - token ausente (ou com formato inválido) = Genius desligado: a Yui segue só com o LRCLIB. Lido a cada uso (o painel troca sem reiniciar);
//  - prazo de 6 s; erro, prazo, 401/403 e resposta estranha = sem ajuda (nunca derruba o pedido); cache em memória de 24 h só das listas achadas;
//  - só links https://genius.com/... saem para a conversa.
import { normalizar, USER_AGENT } from './lrclib.js';

export const GENIUS_BASE = 'https://api.genius.com';
export const PRAZO_MS = 6000;
export const CACHE_MAX = 100;
export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const BUSCA_MAX_CHARS = 120;
export const OPCOES_MAX = 5;
/** O mais visto com VANTAGEM_CLARA vezes as visitas do segundo: não há dúvida, a Yui não pergunta. */
export const VANTAGEM_CLARA = 5;
const HITS_MAX = 10;

/** O token do Genius (GENIUS_ACCESS_TOKEN) ou '' quando não há um válido. */
export function tokenDoGenius(env = process.env) {
  const v = String(env?.GENIUS_ACCESS_TOKEN ?? '').trim();
  return /^[A-Za-z0-9_-]{20,200}$/.test(v) ? v : '';
}
export const geniusLigado = (env = process.env) => Boolean(tokenDoGenius(env));

const umaLinha = (s, max) => String(s ?? '').replace(/[\p{Cc}\p{Cf}`*_~|<>@]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
/** Só https://genius.com/... (sem usuário, senha nem outra porta); qualquer outra coisa vira ''. */
export function linkDoGenius(u) {
  try {
    const url = new URL(String(u ?? ''));
    if (url.protocol !== 'https:' || url.hostname !== 'genius.com' || url.username || url.password || url.port) return '';
    return url.href;
  } catch {
    return '';
  }
}

// as mesmas regras de comparação do LRCLIB: sem acento, sem o que vem entre parênteses no título, sem artigo nem "feat"
const SEM_PESO = new Set(['a', 'o', 'as', 'os', 'de', 'da', 'do', 'the', 'feat', 'ft', 'featuring', 'com', 'e', 'and', 'ao', 'um', 'uma', 'by']);
// "letter" e "letters" contam como a mesma palavra (só o "s" final de palavra com mais de 3 letras)
const raiz = (t) => (t.length > 3 && t.endsWith('s') ? t.slice(0, -1) : t);
const tokens = (s) => normalizar(s).split(' ').filter(Boolean).map(raiz);
const uteis = (ts) => { const u = ts.filter((t) => !SEM_PESO.has(t)); return u.length ? u : ts; };
const tokensDoTitulo = (s) => uteis(tokens(String(s ?? '').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')));
const chaveDoArtista = (s) => uteis(tokens(s)).join(' ');
const TRADUCAO = /\b(?:traducao|translation|traduccion|traduzione|ubersetzung|romanized|romanizacao)\b/;

/** Os dois nomes são do mesmo artista (sem acento, maiúsculas, artigo nem "feat")? */
export function mesmoArtista(a, b) {
  const x = chaveDoArtista(a);
  return Boolean(x) && x === chaveDoArtista(b);
}

/**
 * Os resultados do GET /search como uma lista limpa de músicas (só os de tipo "song", com título e artista).
 * @returns {Array<{ titulo: string, artista: string, url: string, views: number }>}
 */
export function musicasDoGenius(corpo) {
  const hits = Array.isArray(corpo?.response?.hits) ? corpo.response.hits : [];
  const out = [];
  for (const h of hits.slice(0, HITS_MAX)) {
    if (!h || h.type !== 'song' || !h.result || typeof h.result !== 'object') continue;
    const r = h.result;
    const titulo = umaLinha(r.title, 160);
    const artista = umaLinha(r.primary_artist?.name ?? r.artist_names, 120);
    if (!titulo || !artista) continue;
    // as páginas de tradução do próprio Genius ("Genius Brasil Traduções", "Numb (Tradução em Português)") não são outra versão da música
    if (/^genius\b/i.test(artista) || TRADUCAO.test(normalizar(titulo))) continue;
    const views = Number(r.stats?.pageviews);
    out.push({ titulo, artista, url: linkDoGenius(r.url), views: Number.isFinite(views) && views > 0 ? views : 0 });
  }
  return out;
}

/**
 * O que o Genius diz do pedido:
 *  - `titulo`: o pedido é SÓ o título de músicas do Genius. Com um artista, ou um com VANTAGEM_CLARA nas visitas: `escolhida`; sem vencedor: `duvida` e as
 *    `opcoes` (até 5, da mais vista para a menos vista; empate: a ordem do Genius);
 *  - `musica`: o pedido traz o título e o artista de uma música (em qualquer ordem, com ou sem "do"/"-"): `escolhida`;
 *  - `nenhum`: nada bate com certeza (a Yui segue só com o LRCLIB e não manda link de palpite).
 */
export function lerPedidoNoGenius(musicas, pedido) {
  const lista = Array.isArray(musicas) ? musicas : [];
  const q = uteis(tokens(pedido));
  if (!q.length || !lista.length) return { tipo: 'nenhum' };
  const mesmoTitulo = lista.filter((m) => { const t = tokensDoTitulo(m.titulo); return t.length === q.length && q.every((x) => t.includes(x)); });
  if (mesmoTitulo.length) {
    const porArtista = [];
    const vistos = new Set();
    for (const m of mesmoTitulo) {
      const k = chaveDoArtista(m.artista);
      if (vistos.has(k)) continue;
      vistos.add(k);
      porArtista.push(m);
    }
    const ordem = porArtista.map((m, i) => ({ m, i })).sort((a, b) => b.m.views - a.m.views || a.i - b.i).map((x) => x.m);
    if (ordem.length === 1) return { tipo: 'titulo', escolhida: ordem[0], opcoes: ordem, duvida: false };
    const [p, s] = ordem;
    if (p.views > 0 && p.views >= VANTAGEM_CLARA * s.views) return { tipo: 'titulo', escolhida: p, opcoes: ordem.slice(0, OPCOES_MAX), duvida: false };
    return { tipo: 'titulo', escolhida: null, opcoes: ordem.slice(0, OPCOES_MAX), duvida: true };
  }
  // o título inteiro está no pedido e o que sobra é do artista; com mais de uma, vence a que tem o nome INTEIRO do artista no pedido
  const batem = lista.filter((m) => {
    const t = tokensDoTitulo(m.titulo);
    if (!t.length || !t.every((x) => q.includes(x))) return false;
    const resto = q.filter((x) => !t.includes(x));
    const artista = uteis(tokens(m.artista));
    return resto.length > 0 && resto.every((x) => artista.includes(x));
  });
  const inteiro = batem.find((m) => uteis(tokens(m.artista)).every((x) => q.includes(x)));
  return inteiro || batem[0] ? { tipo: 'musica', escolhida: inteiro ?? batem[0] } : { tipo: 'nenhum' };
}

/**
 * O cliente da API do Genius, com cache próprio. O token é lido de `env` a cada busca.
 * @param {{ fetchImpl?: typeof fetch, agora?: () => number, base?: string, prazoMs?: number }} [o]
 */
export function criarClienteGenius({ fetchImpl = null, agora = () => Date.now(), base = GENIUS_BASE, prazoMs = PRAZO_MS } = {}) {
  const cache = new Map(); // chave -> { em, musicas }
  const f = () => fetchImpl ?? globalThis.fetch;
  return {
    /**
     * As músicas do Genius para o texto livre do pedido.
     * @returns {Promise<{ ok: true, musicas: Array<{ titulo: string, artista: string, url: string, views: number }> } | { ok: false, motivo: 'sem-chave'|'nao-achei'|'chave-recusada'|'indisponivel' }>}
     */
    async buscar(texto, { env = process.env } = {}) {
      const token = tokenDoGenius(env);
      if (!token) return { ok: false, motivo: 'sem-chave' };
      const q = String(texto ?? '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, BUSCA_MAX_CHARS);
      const chave = normalizar(q);
      if (!chave) return { ok: false, motivo: 'nao-achei' };
      const c = cache.get(chave);
      if (c && agora() - c.em <= CACHE_TTL_MS) return { ok: true, musicas: c.musicas.map((m) => ({ ...m })) };
      if (c) cache.delete(chave);
      const ctl = new AbortController();
      let timer;
      const prazo = new Promise((_, rej) => { timer = setTimeout(() => { ctl.abort(); rej(Object.assign(new Error('prazo'), { code: 'PRAZO' })); }, prazoMs); });
      try {
        const res = await Promise.race([
          f()(`${base}/search?q=${encodeURIComponent(q)}`, { method: 'GET', headers: { Authorization: `Bearer ${token}`, 'User-Agent': USER_AGENT, Accept: 'application/json' }, signal: ctl.signal }),
          prazo,
        ]);
        if (!res || typeof res.status !== 'number') return { ok: false, motivo: 'indisponivel' };
        if (res.status === 401 || res.status === 403) return { ok: false, motivo: 'chave-recusada' };
        if (!res.ok) return { ok: false, motivo: 'indisponivel' };
        const corpo = await Promise.race([res.json(), prazo]);
        const musicas = musicasDoGenius(corpo);
        if (!musicas.length) return { ok: false, motivo: 'nao-achei' };
        cache.delete(chave);
        cache.set(chave, { em: agora(), musicas });
        while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
        return { ok: true, musicas: musicas.map((m) => ({ ...m })) };
      } catch {
        return { ok: false, motivo: 'indisponivel' };
      } finally {
        clearTimeout(timer);
      }
    },
    /** Só para teste e diagnóstico. */
    tamanhoDoCache: () => cache.size,
  };
}

let padrao = null;
/** O cliente do processo. `geniusFetch` só nos testes (separado do `fetchImpl` do LRCLIB). */
export function clienteGeniusDoProcesso(deps = null) {
  if (deps?.genius) return deps.genius;
  if (deps?.geniusFetch) return criarClienteGenius({ fetchImpl: deps.geniusFetch, agora: deps.agora });
  padrao ??= criarClienteGenius();
  return padrao;
}
/** Só para teste. */
export const esquecerClienteGeniusDoProcesso = () => { padrao = null; };
