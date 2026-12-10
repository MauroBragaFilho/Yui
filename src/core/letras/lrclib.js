// Letras de música pelo LRCLIB (https://lrclib.net), a API pública e gratuita que o app Braga Music também usa. Sem chave nenhuma.
//
// Regras:
//  - o cliente se identifica (o LRCLIB recusa quem vem sem User-Agent próprio) e NUNCA manda e-mail, chave ou dado de quem pediu: só o texto da busca;
//  - a busca é por texto livre (GET /api/search?q=) e o CÓDIGO escolhe o melhor resultado: o artista e o título têm de bater com o pedido; entre os que batem,
//    vence o que tem letra em texto (plainLyrics). A letra com tempos (syncedLyrics, formato LRC) nunca é usada;
//  - o LRCLIB guarda várias versões da MESMA música, e algumas estão pela metade (10/12/2026: "Finch - Letters to You" tinha 4 de 644 caracteres e 17 de 908 a
//    951): vale a versão em que a maioria concorda (`versaoCompleta`). Letra curta demais para a duração: uma 2ª busca, pelo artista e título que o próprio
//    LRCLIB deu, atrás de mais versões; se continuar curta, a resposta leva `incompleta: true` e a Yui avisa;
//  - prazo de 8 s por busca; erro de rede, prazo, resposta que não é JSON e status 5xx/429 = "indisponivel" (nunca vai para o cache);
//  - cache em memória (só neste processo): até 100 músicas por 24 h e os "não achei" por 1 h;
//  - `fetch` injetável (os testes nunca chamam o LRCLIB de verdade).
// A letra é conteúdo de terceiros mostrado como DADO: nada daqui vira ordem para a Yui. Desde 02/12/2026 (pedido do Braga) ela também vai ao modelo de IA, mas só
// como dado cercado e com tamanho cortado: no chat do Yui Desktop, quando o dono fala da música que está tocando ou canta um verso dela, e no comentário solto
// sobre a música (src/core/desktop/letraDoOuvindo.js). O pedido de letra continua mostrando a letra pelo código, sem passar pela IA.

export const LRCLIB_BASE = 'https://lrclib.net';
export const USER_AGENT = 'Yui/1.0 (assistente pessoal; +https://github.com/MauroBragaFilho)';
export const PRAZO_MS = 8000;
export const CACHE_MAX = 100;
export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const NAO_ACHEI_TTL_MS = 60 * 60 * 1000;
export const NAO_ACHEI_MAX = 200;
export const BUSCA_MAX_CHARS = 120;
export const LETRA_MAX_CHARS = 12000;
const MAX_RESULTADOS = 50;
// menos letra que isto por segundo de música é sinal de letra pela metade (o comum vai de 2,5 a 10)
const CHARS_POR_SEGUNDO_MIN = 1.6;
const DURACAO_MIN_S = 60;

/** Sem acento, minúsculo, sem apóstrofo (Letter's = Letters) e só letras e números separados por espaço. */
export function normalizar(s) {
  return String(s ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’‘`´]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const tokens = (s) => normalizar(s).split(' ').filter(Boolean);
// "Letters to You (Remastered 2020)" e "Nome [Live]": o que vem entre parênteses ou colchetes não conta para saber se é a música pedida.
const tokensDoTitulo = (s) => tokens(String(s ?? '').replace(/\([^)]*\)|\[[^\]]*\]/g, ' '));
// Palavras que não decidem nada na comparação (artigos e "feat").
const SEM_PESO = new Set(['a', 'o', 'as', 'os', 'de', 'da', 'do', 'the', 'feat', 'ft', 'featuring', 'com', 'e', 'and', 'ao', 'um', 'uma']);
const uteis = (ts) => { const u = ts.filter((t) => !SEM_PESO.has(t)); return u.length ? u : ts; };

/** Quanto do conjunto `alvo` aparece em `fonte` (0 a 1). */
function cobertura(alvo, fonte) {
  if (!alvo.length) return 0;
  const f = new Set(fonte);
  let n = 0;
  for (const t of alvo) if (f.has(t)) n += 1;
  return n / alvo.length;
}

const temLetra = (r) => typeof r?.plainLyrics === 'string' && r.plainLyrics.trim().length > 0;

/**
 * Pontua um resultado do LRCLIB para o pedido (0 a 4). Mede (a) quanto do pedido aparece no artista + título + álbum, (b) quanto do TÍTULO do resultado está no
 * pedido e (c) quanto do artista. Sem o título dentro do pedido, não serve (evita a "Letter" quando se pediu "Letters to You").
 */
export function pontuar(r, pedido) {
  const q = uteis(tokens(pedido));
  const titulo = uteis(tokensDoTitulo(r?.trackName ?? r?.name));
  const artista = uteis(tokens(r?.artistName));
  const album = tokens(r?.albumName);
  if (!q.length || !titulo.length) return { pontos: 0, titulo: 0, cobertura: 0, extras: 0 };
  const tudo = [...titulo, ...artista, ...album];
  const cob = cobertura(q, tudo);
  const frTitulo = cobertura(titulo, q);
  const frArtista = artista.length ? cobertura(artista, q) : 0;
  // o que a pessoa escreveu além do título (o artista) tem de aparecer no artista ou no álbum do resultado: "Outro - Letters to You" não vira a música da Finch
  const sobras = q.filter((t) => !titulo.includes(t));
  const extras = sobras.length ? cobertura(sobras, [...artista, ...album]) : 1;
  return { pontos: cob * 2 + frTitulo + frArtista * 0.5 + (cob === 1 ? 0.5 : 0), titulo: frTitulo, cobertura: cob, extras };
}

/**
 * Escolhe o melhor resultado. Passa só quem tem (quase) o título inteiro no pedido e, se a pessoa escreveu o artista, ele bate com o do resultado; entre os que passam, vence quem tem
 * letra em texto, depois a maior pontuação (empate: o primeiro, na ordem do LRCLIB); entre as versões dessa mesma música, a completa (`versaoCompleta`). Sem letra em nenhum, um instrumental
 * que bate vale ("é instrumental"). Devolve null quando nada serve.
 */
export function escolherMelhor(resultados, pedido) {
  const lista = (Array.isArray(resultados) ? resultados : []).filter((r) => r && typeof r === 'object').slice(0, MAX_RESULTADOS);
  const candidatos = [];
  lista.forEach((r, i) => {
    const p = pontuar(r, pedido);
    if (p.titulo >= 0.75 && p.extras >= 0.5) candidatos.push({ r, p: p.pontos, i });
  });
  if (!candidatos.length) return null;
  const rank = (c) => (temLetra(c.r) && c.r.instrumental !== true ? 2 : (c.r.instrumental === true ? 1 : 0));
  candidatos.sort((a, b) => rank(b) - rank(a) || b.p - a.p || a.i - b.i);
  const melhor = candidatos[0];
  if (rank(melhor) === 0) return null; // bateu, mas sem letra e sem ser instrumental: não há o que mostrar
  if (rank(melhor) === 1) return melhor.r;
  const chave = chaveDaMusica(melhor.r);
  return versaoCompleta(candidatos.filter((c) => rank(c) === 2 && chaveDaMusica(c.r) === chave).map((c) => c.r));
}

/** A mesma música: artista e título sem o que está entre parênteses e sem o artista repetido no título ("Johnny Cash - Hurt" de Johnny Cash é "Hurt"). */
function chaveDaMusica(r) {
  const artista = uteis(tokens(semTopic(r?.artistName)));
  const titulo = uteis(tokensDoTitulo(r?.trackName ?? r?.name));
  const semArtista = titulo.filter((t) => !artista.includes(t));
  return `${artista.join(' ')}|${(semArtista.length ? semArtista : titulo).join(' ')}`;
}

/** A letra é curta demais para a duração da música? Sem duração confiável, não dá para saber (false). */
export function curtaDemais(r) {
  const s = Number(r?.duration);
  return temLetra(r) && r.instrumental !== true && s >= DURACAO_MIN_S && letraEmTexto(r).length / s < CHARS_POR_SEGUNDO_MIN;
}

/**
 * Entre as versões da MESMA música (na ordem de preferência), a que está completa: junta as de tamanho parecido (até 10% menores que a maior do grupo) e fica com
 * o grupo de mais versões (empate: o de letra maior). Se esse grupo é curto demais para a duração, fica com o de letra maior. Dentro do grupo, a primeira.
 */
export function versaoCompleta(versoes) {
  if (versoes.length < 2) return versoes[0] ?? null;
  const grupos = [];
  for (const v of versoes.map((r, i) => ({ r, i, tam: letraEmTexto(r).length })).sort((a, b) => b.tam - a.tam || a.i - b.i)) {
    const g = grupos.at(-1);
    if (g && v.tam >= g[0].tam * 0.9) g.push(v); else grupos.push([v]);
  }
  const primeira = (g) => g.reduce((a, b) => (b.i < a.i ? b : a)).r;
  const maioria = grupos.reduce((a, b) => (b.length > a.length ? b : a)); // grupos já vêm da letra maior para a menor: no empate fica a maior
  return curtaDemais(primeira(maioria)) ? primeira(grupos[0]) : primeira(maioria);
}

// "Various Artists" e afins não são um artista para oferecer na pergunta
const SEM_ARTISTA = new Set(['various artists', 'various', 'varios artistas', 'unknown artist', 'unknown', 'desconhecido']);
const semTopic = (s) => String(s ?? '').replace(/\s+-\s+topic\s*$/i, '');
const chaveDoArtista = (s) => uteis(tokens(semTopic(s))).join(' ');

/**
 * Os ARTISTAS que têm uma música com EXATAMENTE este título (e com letra), para quando o pedido é só o título ("True Faith"): a base da pergunta "qual artista?".
 * Um por artista (sem acento, "&" e "e", e o " - Topic" do YouTube contam como o mesmo nome), do que mais aparece no LRCLIB para o que menos aparece (empate: a
 * ordem do LRCLIB). Lista vazia quando o pedido traz mais que o título (o artista, por exemplo) ou nada bate.
 * @returns {Array<{ artista: string, titulo: string, n: number, i: number }>}
 */
export function opcoesDeArtista(resultados, pedido) {
  const q = uteis(tokens(pedido));
  if (!q.length) return [];
  const lista = (Array.isArray(resultados) ? resultados : []).filter((r) => r && typeof r === 'object').slice(0, MAX_RESULTADOS);
  const grupos = new Map();
  lista.forEach((r, i) => {
    if (!temLetra(r) || r.instrumental === true) return;
    const t = uteis(tokensDoTitulo(r.trackName ?? r.name));
    if (t.length !== q.length || !q.every((x) => t.includes(x))) return; // o mesmo título, nem mais nem menos
    const k = chaveDoArtista(r.artistName);
    if (!k || SEM_ARTISTA.has(k)) return;
    const g = grupos.get(k) ?? { artista: umaLinha(semTopic(r.artistName), 120), titulo: umaLinha(r.trackName ?? r.name, 160), n: 0, i };
    g.n += 1;
    grupos.set(k, g);
  });
  return [...grupos.values()].sort((a, b) => b.n - a.n || a.i - b.i);
}

const limpar = (s, max) => String(s ?? '').replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === '\n' ? '\n' : ' ')).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
const umaLinha = (s, max) => String(s ?? '').replace(/[\p{Cc}\p{Cf}`*_~|<>@]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** O texto da letra em linhas (sem os tempos do LRC, sem caracteres de controle), cortado no teto. */
export function letraEmTexto(r) {
  const texto = limpar(String(r?.plainLyrics ?? '').replace(/\r\n?/g, '\n'), LETRA_MAX_CHARS + 1);
  return texto.length > LETRA_MAX_CHARS ? `${texto.slice(0, LETRA_MAX_CHARS).replace(/\s+\S*$/, '')}\n[...]` : texto;
}

/**
 * O cliente do LRCLIB, com cache próprio.
 * @param {{ fetchImpl?: typeof fetch, agora?: () => number, base?: string, prazoMs?: number, cacheMax?: number, ttlMs?: number, naoAcheiTtlMs?: number }} [o]
 */
export function criarClienteLrclib({ fetchImpl = null, agora = () => Date.now(), base = LRCLIB_BASE, prazoMs = PRAZO_MS, cacheMax = CACHE_MAX, ttlMs = CACHE_TTL_MS, naoAcheiTtlMs = NAO_ACHEI_TTL_MS } = {}) {
  const achadas = new Map(); // chave -> { em, valor }
  const naoAchadas = new Map(); // chave -> { em }
  const f = () => fetchImpl ?? globalThis.fetch;
  const chaveDe = (q) => normalizar(q);

  function guardar(mapa, chave, valor, max) {
    mapa.delete(chave);
    mapa.set(chave, valor);
    while (mapa.size > max) mapa.delete(mapa.keys().next().value);
  }

  async function pedir(consulta) {
    const ctl = new AbortController();
    let timer;
    const prazo = new Promise((_, rej) => { timer = setTimeout(() => { ctl.abort(); rej(Object.assign(new Error('prazo'), { code: 'PRAZO' })); }, prazoMs); });
    try {
      const url = `${base}/api/search?${consulta}`;
      const res = await Promise.race([
        f()(url, { method: 'GET', headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }, signal: ctl.signal }),
        prazo,
      ]);
      if (!res || typeof res.status !== 'number') return { estado: 'indisponivel' };
      if (res.status === 404) return { estado: 'ok', dados: [] };
      if (!res.ok) return { estado: 'indisponivel' };
      const dados = await Promise.race([res.json(), prazo]);
      if (!Array.isArray(dados)) return { estado: 'indisponivel' };
      return { estado: 'ok', dados };
    } catch {
      return { estado: 'indisponivel' };
    } finally {
      clearTimeout(timer);
    }
  }

  const porTexto = (q) => pedir(`q=${encodeURIComponent(q)}`);

  /** A lista do LRCLIB; quando a letra escolhida é curta demais, com mais versões da mesma música (busca por artista e título). Nunca piora a lista. */
  async function comMaisVersoes(q, dados) {
    const melhor = escolherMelhor(dados, q);
    if (!melhor || !curtaDemais(melhor)) return dados;
    const artista = umaLinha(melhor.artistName, 120);
    const titulo = umaLinha(String(melhor.trackName ?? melhor.name ?? '').replace(/\([^)]*\)|\[[^\]]*\]/g, ' '), 160)
      .split(/\s[-–—]\s/).filter((p) => normalizar(p) && normalizar(p) !== normalizar(artista)).join(' ');
    if (!artista || !titulo) return dados;
    const r = await pedir(`track_name=${encodeURIComponent(titulo)}&artist_name=${encodeURIComponent(artista)}`);
    if (r.estado !== 'ok') return dados;
    const ids = new Set(dados.map((x) => x?.id));
    return [...dados, ...r.dados.filter((x) => x && !ids.has(x.id))];
  }

  /** A melhor música da lista do LRCLIB como resposta de `buscar`, guardada no cache (a letra, ou o "não achei"). */
  function concluir(chave, q, dados) {
    const melhor = escolherMelhor(dados, q);
    if (!melhor) { guardar(naoAchadas, chave, { em: agora() }, NAO_ACHEI_MAX); return { ok: false, motivo: 'nao-achei' }; }
    const instrumental = melhor.instrumental === true;
    const valor = {
      ok: true,
      artista: umaLinha(melhor.artistName, 120),
      musica: umaLinha(melhor.trackName ?? melhor.name, 160),
      album: umaLinha(melhor.albumName, 160),
      letra: instrumental ? '' : letraEmTexto(melhor),
      instrumental,
      ...(curtaDemais(melhor) ? { incompleta: true } : {}),
    };
    if (!valor.instrumental && !valor.letra) { guardar(naoAchadas, chave, { em: agora() }, NAO_ACHEI_MAX); return { ok: false, motivo: 'nao-achei' }; }
    guardar(achadas, chave, { em: agora(), valor }, cacheMax);
    return { ...valor };
  }

  return {
    /**
     * Busca a letra de UMA música pelo texto livre do pedido ("Finch - Letter's to You", "Letters to You").
     * @returns {Promise<{ ok: true, artista: string, musica: string, album: string, letra: string, instrumental: boolean, incompleta?: true } | { ok: false, motivo: 'nao-achei'|'indisponivel' }>}
     */
    async buscar(texto) {
      const q = String(texto ?? '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, BUSCA_MAX_CHARS);
      const chave = chaveDe(q);
      if (!chave) return { ok: false, motivo: 'nao-achei' };
      const t = agora();
      const a = achadas.get(chave);
      if (a && t - a.em <= ttlMs) return { ...a.valor };
      if (a) achadas.delete(chave);
      const n = naoAchadas.get(chave);
      if (n && t - n.em <= naoAcheiTtlMs) return { ok: false, motivo: 'nao-achei' };
      if (n) naoAchadas.delete(chave);

      const r = await porTexto(q);
      if (r.estado !== 'ok') return { ok: false, motivo: 'indisponivel' };
      return concluir(chave, q, await comMaisVersoes(q, r.dados));
    },
    /**
     * Os artistas que têm este título (`opcoesDeArtista`), para decidir se a Yui pergunta "qual artista?". Sempre vai à rede, uma vez: a mesma lista já
     * fica no cache como a resposta de `buscar(texto)` (o "sem dúvida, busca normal" seguinte não pede de novo).
     * @returns {Promise<{ ok: true, opcoes: Array<{ artista: string, titulo: string, n: number, i: number }> } | { ok: false, motivo: 'nao-achei'|'indisponivel' }>}
     */
    async opcoes(texto) {
      const q = String(texto ?? '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, BUSCA_MAX_CHARS);
      const chave = chaveDe(q);
      if (!chave) return { ok: false, motivo: 'nao-achei' };
      const r = await porTexto(q);
      if (r.estado !== 'ok') return { ok: false, motivo: 'indisponivel' };
      achadas.delete(chave);
      naoAchadas.delete(chave);
      concluir(chave, q, await comMaisVersoes(q, r.dados));
      return { ok: true, opcoes: opcoesDeArtista(r.dados, q) };
    },
    /** A letra que já está no cache (ou null), SEM ir à rede: para quem só quer usar a letra se ela já foi buscada. */
    doCache(texto) {
      const chave = chaveDe(String(texto ?? '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, BUSCA_MAX_CHARS));
      const a = chave ? achadas.get(chave) : null;
      return a && agora() - a.em <= ttlMs ? { ...a.valor } : null;
    },
    /** Só para teste e diagnóstico: quantas músicas e quantos "não achei" estão guardados. */
    tamanhoDoCache: () => ({ achadas: achadas.size, naoAchadas: naoAchadas.size }),
    limparCache() { achadas.clear(); naoAchadas.clear(); },
  };
}

let padrao = null;
/** O cliente do processo (cache compartilhado entre Discord, app e Desktop do MESMO processo). `fetchImpl` só nos testes. */
export function clienteLrclibDoProcesso(deps = null) {
  if (deps?.cliente) return deps.cliente;
  if (deps?.fetchImpl) return criarClienteLrclib({ fetchImpl: deps.fetchImpl, agora: deps.agora });
  padrao ??= criarClienteLrclib();
  return padrao;
}
/** Só para teste. */
export const esquecerClienteDoProcesso = () => { padrao = null; };
