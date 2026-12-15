// LEITURAS DE YOUTUBE DA PRESENÇA VIVA. Duas coisas, ambas só de dados públicos:
//  1. o FEED PÚBLICO do canal (https://www.youtube.com/feeds/videos.xml?channel_id=UC...): sem chave e sem cota;
//  2. o cliente da API de dados (a MESMA YOUTUBE_API_KEY que o canal do dono e os avisos de vídeo já usam): `videos.list` em lote (1 unidade para até 50 ids) para saber se um
//     vídeo é live, e `channels.list forHandle` (1 unidade) para trocar @handle por channel id. Sem chave, o cliente não existe e o motor trata tudo como "vídeo novo".
// Uma cota PRÓPRIA da presença (unidades por dia) limita o gasto, além da cota do projeto Google. Tudo injetável (fetch, relógio) para o teste, que nunca acessa a rede.
import { RE_CANAL_YOUTUBE } from './canais.js';
import { limparDeTerceiros } from './texto.js';

export const BASE_DA_API = 'https://www.googleapis.com/youtube/v3';
export const FEED_BASE = 'https://www.youtube.com/feeds/videos.xml';
export const COTA_PROPRIA_POR_DIA = 300;
const RESPOSTA_MAX = 600_000;

const entidades = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'" };
const desescapar = (s) => String(s ?? '').replace(/&(?:amp|lt|gt|quot|apos|#39);/g, (m) => entidades[m]);
const pegar = (bloco, tag) => { const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(bloco); return m ? desescapar(m[1]).trim() : ''; };

/**
 * Lê o XML do feed. Cada entrada: { videoId, titulo, publicadoEm (ms), link, autor, short }.
 * DECISÃO DE PROJETO: entradas cujo link tem /shorts/ NÃO viram acontecimento (Short é vídeo de 1 minuto, não vale o status), então saem já aqui (`short: true`).
 */
export function lerFeedXml(xml) {
  const texto = String(xml ?? '');
  if (texto.length > RESPOSTA_MAX) return [];
  const autorDoCanal = pegar(/<author>([\s\S]*?)<\/author>/.exec(texto)?.[1] ?? '', 'name');
  const saida = [];
  for (const m of texto.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1];
    const videoId = pegar(e, 'yt:videoId');
    if (!/^[\w-]{11}$/.test(videoId)) continue;
    const link = /<link[^>]*rel="alternate"[^>]*href="([^"]+)"/.exec(e)?.[1] ?? '';
    const publicadoEm = Date.parse(pegar(e, 'published'));
    saida.push({
      videoId, titulo: pegar(e, 'title'), publicadoEm: Number.isFinite(publicadoEm) ? publicadoEm : 0, link: desescapar(link),
      autor: pegar(/<author>([\s\S]*?)<\/author>/.exec(e)?.[1] ?? '', 'name') || autorDoCanal, short: /\/shorts\//i.test(link),
    });
  }
  return saida;
}

/** Lê o feed de um canal. Lança em erro de rede ou HTTP (o motor trata). */
export async function lerFeedDoCanal(canalId, { fetchImpl = globalThis.fetch, timeoutMs = 12_000 } = {}) {
  if (!RE_CANAL_YOUTUBE.test(String(canalId))) throw new Error('canal-invalido');
  if (typeof fetchImpl !== 'function') throw new Error('sem-fetch');
  const url = `${FEED_BASE}?channel_id=${encodeURIComponent(canalId)}`;
  const res = await fetchImpl(url, { headers: { accept: 'application/atom+xml,text/xml' }, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`feed-http-${res.status}`);
  return lerFeedXml(await res.text());
}

/**
 * O cliente da API de dados (só leitura, só dados públicos). Sem chave devolve null.
 * @returns {null | { videosLive(ids: string[]): Promise<Map<string, {estado: string, titulo: string}>>, canalPorHandle(handle: string): Promise<{id: string, titulo: string}|null>, canalPorId(id: string): Promise<{id: string, titulo: string}|null> }}
 */
export function criarClienteDeDados({ env = process.env, fetchImpl = globalThis.fetch, agora = Date.now, timeoutMs = 15_000 } = {}) {
  const chave = String(env?.YOUTUBE_API_KEY ?? '').trim();
  if (!chave || typeof fetchImpl !== 'function') return null;
  let dia = ''; let gasto = 0;
  const diaDe = () => new Date(agora()).toISOString().slice(0, 10);
  const gastar = (n) => {
    const hoje = diaDe();
    if (hoje !== dia) { dia = hoje; gasto = 0; }
    if (gasto + n > COTA_PROPRIA_POR_DIA) throw Object.assign(new Error('cota-da-presenca'), { code: 'COTA' });
    gasto += n;
  };
  async function pedir(rota, consulta) {
    const url = new URL(`${BASE_DA_API}/${rota}`);
    for (const [k, v] of Object.entries(consulta)) url.searchParams.set(k, String(v));
    // a chave vai no cabeçalho: nunca no endereço (que aparece em erro e log)
    const res = await fetchImpl(url, { headers: { 'X-goog-api-key': chave }, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`api-http-${res.status}`);
    const j = await res.json().catch(() => null);
    if (!j || typeof j !== 'object') throw new Error('api-resposta-invalida');
    return j;
  }
  const canalDe = (j) => {
    const item = Array.isArray(j.items) ? j.items[0] : null;
    return item && RE_CANAL_YOUTUBE.test(String(item.id)) ? { id: item.id, titulo: limparDeTerceiros(item.snippet?.title ?? '', 40) } : null;
  };
  return {
    async videosLive(ids) {
      const lista = [...new Set((ids ?? []).filter((i) => /^[\w-]{11}$/.test(String(i))))].slice(0, 50);
      const mapa = new Map();
      if (!lista.length) return mapa;
      gastar(1);
      const j = await pedir('videos', { part: 'snippet', id: lista.join(','), maxResults: 50 });
      for (const it of Array.isArray(j.items) ? j.items : []) {
        mapa.set(it.id, { estado: String(it.snippet?.liveBroadcastContent ?? 'none'), titulo: String(it.snippet?.title ?? '') });
      }
      return mapa;
    },
    async canalPorHandle(handle) {
      const h = String(handle ?? '').replace(/^@/, '');
      if (!/^[\w.-]{3,30}$/.test(h)) return null;
      gastar(1);
      return canalDe(await pedir('channels', { part: 'snippet', forHandle: `@${h}` }));
    },
    async canalPorId(id) {
      if (!RE_CANAL_YOUTUBE.test(String(id))) return null;
      gastar(1);
      return canalDe(await pedir('channels', { part: 'snippet', id }));
    },
  };
}

/**
 * Sem credencial: a página PÚBLICA do canal, só para ler o channelId (uma leitura, nada mais é extraído além do nome para o rótulo).
 * @returns {Promise<{ id: string, titulo: string } | null>}
 */
export async function canalPelaPaginaPublica(handle, { fetchImpl = globalThis.fetch, timeoutMs = 12_000 } = {}) {
  const h = String(handle ?? '').replace(/^@/, '');
  if (!/^[\w.-]{3,30}$/.test(h) || typeof fetchImpl !== 'function') return null;
  const res = await fetchImpl(`https://www.youtube.com/@${encodeURIComponent(h)}`, { headers: { 'accept-language': 'pt-BR,pt;q=0.9' }, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) return null;
  const html = (await res.text()).slice(0, 700_000);
  const id = /<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/.exec(html)?.[1]
    ?? /<meta itemprop="(?:identifier|channelId)" content="(UC[\w-]{22})"/.exec(html)?.[1]
    ?? /"channelId":"(UC[\w-]{22})"/.exec(html)?.[1];
  if (!id || !RE_CANAL_YOUTUBE.test(id)) return null;
  const titulo = limparDeTerceiros(desescapar(/<meta property="og:title" content="([^"]*)"/.exec(html)?.[1] ?? ''), 40);
  return { id, titulo };
}
