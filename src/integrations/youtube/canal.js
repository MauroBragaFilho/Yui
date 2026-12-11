// O CANAL DO YOUTUBE DO DONO, SÓ LEITURA (YUI_CANAL_YOUTUBE=ativo). Usa a chave da API que a Yui já tem (YOUTUBE_API_KEY) e só DADOS PÚBLICOS: números do canal e dos
// vídeos e os comentários publicados. Nada de navegador, senha ou cookie; nada é publicado, respondido nem alterado.
//
// Gasto: de 8 a 15 unidades da cota diária (10 mil) por leitura; a resposta vale 10 minutos e leituras ao mesmo tempo viram uma só.
// A API só dá o TOTAL de cada número. Para saber quanto cresceu, cada leitura deixa uma "foto" (números, sem nenhum texto) em canal-youtube.json, por no máximo
// 30 dias (as regras da API do YouTube não deixam guardar por mais tempo).
//
// O que a chave NÃO mostra: tempo de exibição, retenção, cliques na miniatura e origem do público. Isso exige uma autorização da conta do canal.
import fs from 'node:fs';
import path from 'node:path';
import { BASE_PADRAO, validarBaseUrl, mapearErroHttp } from '../../adaptadores/youtube/api.js';
import { canalDoDono } from '../../core/live/entradaAutoDono.js';
import { logger as loggerPadrao } from '../../utils/logger.js';

const HORA_MS = 3_600_000;
const DIA_MS = 24 * HORA_MS;
export const VALIDADE_MS = 10 * 60_000;
const ENTRE_FOTOS_MS = 3 * HORA_MS;
const GUARDAR_MS = 30 * DIA_MS;
const MAX_FOTOS = 70;
const MAX_PAGINAS_DE_VIDEOS = 10; // 500 vídeos
const MAX_PAGINAS_DE_COMENTARIOS = 3; // 300 conversas
const MAX_CONVERSAS_A_ABRIR = 5; // conversas longas, em que a resposta do canal pode não ter vindo junto
const CURTO_S = 180;

/** A função está ligada? Só "ativo" liga. */
export const canalLigado = (env = process.env) => String(env?.YUI_CANAL_YOUTUBE ?? '').trim().toLowerCase() === 'ativo';

/** As horas da leitura automática (YUI_CANAL_YOUTUBE_HORAS, no fuso do dono). Padrão 8 e 20; valor inválido volta ao padrão. */
export function horasDaLeitura(env = process.env) {
  const bruto = String(env?.YUI_CANAL_YOUTUBE_HORAS ?? '').trim();
  const horas = [...new Set(bruto.split(/[,;\s]+/).filter(Boolean).map(Number))];
  return horas.length && horas.length <= 4 && horas.every((h) => Number.isInteger(h) && h >= 0 && h <= 23) ? horas.sort((a, b) => a - b) : [8, 20];
}

export const arquivoDasFotos = (env = process.env) => path.join(env?.DATABASE_DIR || path.join(process.cwd(), 'database'), 'canal-youtube.json');

/** "PT1H2M3S" em segundos. */
export function segundosDaDuracao(iso) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(iso ?? ''));
  return m ? Number(m[1] ?? 0) * 86_400 + Number(m[2] ?? 0) * 3600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0) : 0;
}

const numero = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : 0; };

function lerVideo(v) {
  const s = segundosDaDuracao(v?.contentDetails?.duration);
  return {
    id: String(v.id), titulo: String(v?.snippet?.title ?? ''), publicado: String(v?.snippet?.publishedAt ?? ''), duracaoS: s,
    tipo: v?.liveStreamingDetails ? 'live' : s > 0 && s <= CURTO_S ? 'curto' : 'video',
    views: numero(v?.statistics?.viewCount), curtidas: numero(v?.statistics?.likeCount), comentarios: numero(v?.statistics?.commentCount),
  };
}

const doCanal = (c, canalId) => c?.snippet?.authorChannelId?.value === canalId;

function lerConversa(t, canalId) {
  const topo = t?.snippet?.topLevelComment;
  const s = topo?.snippet ?? {};
  const respostas = t?.replies?.comments ?? [];
  return {
    id: String(topo?.id ?? t?.id ?? ''), videoId: String(t?.snippet?.videoId ?? ''), autor: String(s.authorDisplayName ?? ''), texto: String(s.textOriginal ?? s.textDisplay ?? ''),
    em: String(s.publishedAt ?? ''), doDono: doCanal(topo, canalId), respondida: respostas.some((r) => doCanal(r, canalId)), faltamRespostas: numero(t?.snippet?.totalReplyCount) > respostas.length,
  };
}

/** @param {{ env?: object, fetchImpl?: typeof fetch, agora?: () => number, arquivo?: string, base?: string, log?: object, timeoutMs?: number }} [deps] */
export function criarCanal(deps = {}) {
  const env = deps.env ?? process.env;
  const agora = deps.agora ?? Date.now;
  const log = deps.log ?? loggerPadrao;
  const arquivo = deps.arquivo ?? arquivoDasFotos(env);
  const base = validarBaseUrl(deps.base ?? BASE_PADRAO);
  let ultima = null; // { em, dados }
  let emCurso = null;

  async function pedir(rota, consulta) {
    const url = new URL(`${base.base}/${rota}`);
    for (const [k, v] of Object.entries(consulta)) if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
    // a chave vai no cabeçalho: nunca no endereço (que aparece em erro e log)
    const res = await (deps.fetchImpl ?? globalThis.fetch)(url, { headers: { 'X-goog-api-key': String(env.YOUTUBE_API_KEY).trim() }, redirect: 'error', signal: AbortSignal.timeout(deps.timeoutMs ?? 15_000) });
    const corpo = await res.json().catch(() => null);
    if (!res.ok) throw mapearErroHttp(res.status, corpo);
    return corpo ?? {};
  }

  /** Os comentários publicados do canal (só leitura). Falha aqui não derruba a leitura dos números. */
  async function lerComentarios(canalId) {
    const conversas = [];
    let pagina = '';
    for (let i = 0; i < MAX_PAGINAS_DE_COMENTARIOS; i += 1) {
      const r = await pedir('commentThreads', { part: 'snippet,replies', allThreadsRelatedToChannelId: canalId, order: 'time', maxResults: 100, pageToken: pagina });
      for (const t of r.items ?? []) conversas.push(lerConversa(t, canalId));
      pagina = r.nextPageToken ?? '';
      if (!pagina) break;
    }
    // A conversa vem com no máximo 5 respostas: nas mais longas, confere se o canal já respondeu.
    for (const c of conversas.filter((x) => !x.doDono && !x.respondida && x.faltamRespostas).slice(0, MAX_CONVERSAS_A_ABRIR)) {
      try { c.respondida = ((await pedir('comments', { part: 'snippet', parentId: c.id, maxResults: 100 })).items ?? []).some((r) => doCanal(r, canalId)); } catch { /* fica como sem resposta */ }
    }
    return conversas;
  }

  async function ler() {
    const canalId = canalDoDono(env);
    const c = (await pedir('channels', { part: 'snippet,statistics,contentDetails', id: canalId })).items?.[0];
    const enviados = c?.contentDetails?.relatedPlaylists?.uploads;
    if (!c || !enviados) return { ok: false, motivo: 'canal-nao-achado' };
    const ids = [];
    let pagina = '';
    for (let i = 0; i < MAX_PAGINAS_DE_VIDEOS; i += 1) {
      const r = await pedir('playlistItems', { part: 'contentDetails', playlistId: enviados, maxResults: 50, pageToken: pagina });
      for (const x of r.items ?? []) if (x?.contentDetails?.videoId) ids.push(x.contentDetails.videoId);
      pagina = r.nextPageToken ?? '';
      if (!pagina) break;
    }
    const videos = [];
    for (let i = 0; i < ids.length; i += 50) {
      const r = await pedir('videos', { part: 'snippet,statistics,contentDetails,liveStreamingDetails', id: ids.slice(i, i + 50).join(',') });
      // live marcada ou no ar ainda não tem números que valham
      for (const v of r.items ?? []) if (v?.id && Number.isFinite(Date.parse(v?.snippet?.publishedAt)) && !['live', 'upcoming'].includes(v?.snippet?.liveBroadcastContent)) videos.push(lerVideo(v));
    }
    let conversas = null;
    try { conversas = await lerComentarios(canalId); } catch (err) { log.warn?.(`[Canal] os comentários não vieram (${String(err?.code ?? err?.name ?? 'erro').slice(0, 40)}).`); }
    return {
      ok: true,
      dados: {
        em: agora(),
        canal: { titulo: String(c.snippet?.title ?? ''), inscritos: c.statistics?.hiddenSubscriberCount ? null : numero(c.statistics?.subscriberCount), views: numero(c.statistics?.viewCount), videos: numero(c.statistics?.videoCount) },
        videos, conversas,
      },
    };
  }

  /** As fotos guardadas (só números), da mais velha para a mais nova. Arquivo ausente ou ilegível = nenhuma. */
  function fotos() {
    try {
      const j = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
      return j?.canal === canalDoDono(env) && Array.isArray(j.fotos) ? j.fotos.filter((f) => Number.isFinite(f?.em) && f.videos && typeof f.videos === 'object') : [];
    } catch { return []; }
  }

  function guardarFoto(dados) {
    try {
      const antes = fotos().filter((f) => f.em <= dados.em && dados.em - f.em < GUARDAR_MS);
      if (antes.length && dados.em - antes.at(-1).em < ENTRE_FOTOS_MS) return;
      const foto = { em: dados.em, inscritos: dados.canal.inscritos, views: dados.canal.views, videos: Object.fromEntries(dados.videos.map((v) => [v.id, v.views])) };
      fs.mkdirSync(path.dirname(arquivo), { recursive: true });
      fs.writeFileSync(`${arquivo}.tmp`, JSON.stringify({ versao: 1, canal: canalDoDono(env), fotos: [...antes, foto].slice(-MAX_FOTOS) }), 'utf8');
      fs.renameSync(`${arquivo}.tmp`, arquivo);
    } catch (err) { log.warn?.(`[Canal] a foto dos números não foi guardada (${String(err?.code ?? 'erro').slice(0, 40)}).`); }
  }

  /** Lê o canal (ou devolve a leitura dos últimos 10 minutos). Nunca lança. @returns {Promise<{ ok: true, dados: object } | { ok: false, motivo: string }>} */
  async function coletar() {
    if (!String(env.YOUTUBE_API_KEY ?? '').trim()) return { ok: false, motivo: 'sem-chave' };
    if (!canalDoDono(env)) return { ok: false, motivo: 'sem-canal' };
    if (!base.ok) return { ok: false, motivo: 'indisponivel' };
    if (ultima && agora() - ultima.em < VALIDADE_MS) return { ok: true, dados: ultima.dados };
    emCurso ??= (async () => {
      try {
        const r = await ler();
        if (r.ok) { ultima = { em: r.dados.em, dados: r.dados }; guardarFoto(r.dados); }
        return r;
      } catch (err) {
        const codigo = String(err?.code ?? err?.name ?? 'erro').slice(0, 40);
        log.warn?.(`[Canal] a leitura do canal no YouTube falhou (${codigo}).`);
        return { ok: false, motivo: codigo === 'COTA_ESGOTADA' ? 'cota' : codigo === 'NAO_AUTENTICADO' || codigo === 'SEM_PERMISSAO' ? 'chave-recusada' : 'indisponivel' };
      } finally { emCurso = null; }
    })();
    return emCurso;
  }

  /** Quanto cresceu desde a foto mais perto de `alvoMs` atrás (entre `minMs` e `maxMs`), ou null sem foto que sirva. */
  function crescimento(dados, { alvoMs, minMs, maxMs }) {
    const idade = (f) => dados.em - f.em;
    const ref = fotos().filter((f) => idade(f) >= minMs && idade(f) <= maxMs).sort((a, b) => Math.abs(idade(a) - alvoMs) - Math.abs(idade(b) - alvoMs))[0];
    if (!ref) return null;
    return {
      desde: ref.em, views: dados.canal.views - numero(ref.views), inscritos: dados.canal.inscritos === null || !Number.isFinite(ref.inscritos) ? null : dados.canal.inscritos - ref.inscritos,
      // vídeo que não estava na foto é novo: tudo o que ele tem veio depois dela
      videos: Object.fromEntries(dados.videos.map((v) => [v.id, v.views - numero(ref.videos[v.id])])),
    };
  }

  return {
    coletar,
    doDia: (dados) => crescimento(dados, { alvoMs: DIA_MS, minMs: 12 * HORA_MS, maxMs: 48 * HORA_MS }),
    daSemana: (dados) => crescimento(dados, { alvoMs: 7 * DIA_MS, minMs: 5 * DIA_MS, maxMs: 10 * DIA_MS }),
    fotos,
  };
}

/** Os comentários de outras pessoas que o canal ainda não respondeu, do mais novo para o mais antigo. `desdeMs`: só os mais novos que isso. */
export function semResposta(dados, { desdeMs = null } = {}) {
  return (dados.conversas ?? []).filter((c) => !c.doDono && !c.respondida && c.id && (desdeMs === null || Date.parse(c.em) >= desdeMs))
    .sort((a, b) => String(b.em).localeCompare(String(a.em)));
}
