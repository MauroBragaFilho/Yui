// TomTom para o celular (S8): achar o lugar perto de quem pediu e calcular o tempo de carro com o trânsito de agora.
// Só a conta gratuita da TomTom (TOMTOM_API_KEY, no painel). Sem imports de Discord e sem dependências além do fetch.
//
// Regras que os testes de tests/test-celular-apps.js seguram:
//  - nunca lança: toda falha vira { ok: false, motivo };
//  - prazo de 6 s por chamada e UMA tentativa (nada de repetir);
//  - a chave, a URL com a chave e as coordenadas nunca vão para log nem para mensagem de erro;
//  - a URL base só troca em NODE_ENV=test (como urlsDoClima em src/core/tools/clima.js); fora do teste é SEMPRE a TomTom.

export const PRAZO_TOMTOM_MS = 6000;
const TAMANHO_MAX_RESPOSTA = 262_144; // 256 KB: a resposta de uma rota é pequena
const BASE_PADRAO = 'https://api.tomtom.com';

/** Só em NODE_ENV=test: aponta a TomTom para um servidor local do teste (http://127.0.0.1:<porta>). Fora do teste, SEMPRE a TomTom. */
export function urlsDaTomTom(env = process.env) {
  const base = String(env.YUI_TESTE_TOMTOM_URL ?? '').trim();
  if (String(env.NODE_ENV ?? '').trim().toLowerCase() === 'test' && /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d{2,5}$/.test(base)) return { base };
  return { base: BASE_PADRAO };
}

/** A chave do painel: sem espaço nem caractere estranho. Inválida ou ausente = null (a Yui só abre o Waze). */
export function chaveDaTomTom(env = process.env) {
  const k = String(env.TOMTOM_API_KEY ?? '').trim();
  return /^[\w-]{16,128}$/.test(k) ? k : null;
}

const numero = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const coordenadaValida = (lat, lon) => numero(lat) !== null && numero(lon) !== null && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;

/** GET com prazo, uma tentativa, resposta limitada. Devolve o JSON ou null. Nunca lança nem loga. */
async function pegarJson(url, { fetchImpl, prazoMs }) {
  const controle = new AbortController();
  let timer;
  const esgotou = new Promise((resolve) => { timer = setTimeout(() => { try { controle.abort(); } catch { /* */ } resolve(null); }, prazoMs); });
  const trabalho = (async () => {
    const r = await fetchImpl(url, { method: 'GET', headers: { Accept: 'application/json' }, signal: controle.signal, redirect: 'error' });
    if (!r || !r.ok) return null;
    const texto = await r.text();
    if (typeof texto !== 'string' || texto.length > TAMANHO_MAX_RESPOSTA) return null;
    return JSON.parse(texto);
  })().catch(() => null);
  try { return await Promise.race([trabalho, esgotou]); } finally { clearTimeout(timer); }
}

/**
 * Acha o lugar perto da origem. { ok: true, nome, lat, lon } | { ok: false, motivo: 'nao_achou' | 'falha' }.
 * `origem`: { lat, lon } já validada (3 casas).
 */
export async function acharLugar({ destino, origem, chave, fetchImpl = globalThis.fetch, base = BASE_PADRAO, prazoMs = PRAZO_TOMTOM_MS }) {
  try {
    if (typeof fetchImpl !== 'function' || !chave) return { ok: false, motivo: 'falha' };
    const q = new URLSearchParams({ key: chave, countrySet: 'BR', lat: String(origem.lat), lon: String(origem.lon), radius: '50000', limit: '1', language: 'pt-BR' });
    const json = await pegarJson(`${base}/search/2/search/${encodeURIComponent(destino)}.json?${q}`, { fetchImpl, prazoMs });
    if (!json || typeof json !== 'object') return { ok: false, motivo: 'falha' };
    const r = Array.isArray(json.results) ? json.results[0] : null;
    if (!r) return { ok: false, motivo: 'nao_achou' };
    const lat = numero(r.position?.lat); const lon = numero(r.position?.lon);
    if (!coordenadaValida(lat, lon)) return { ok: false, motivo: 'nao_achou' };
    const nome = String(r.poi?.name ?? r.address?.freeformAddress ?? '');
    return { ok: true, nome, lat, lon };
  } catch { return { ok: false, motivo: 'falha' }; }
}

/** O tempo de carro com trânsito. { ok: true, segundos, metros, atrasoSegundos } | { ok: false }. */
export async function calcularTempo({ origem, destino, chave, fetchImpl = globalThis.fetch, base = BASE_PADRAO, prazoMs = PRAZO_TOMTOM_MS }) {
  try {
    if (typeof fetchImpl !== 'function' || !chave) return { ok: false };
    const q = new URLSearchParams({ key: chave, traffic: 'true', travelMode: 'car', departAt: 'now', routeType: 'fastest' });
    const json = await pegarJson(`${base}/routing/1/calculateRoute/${origem.lat},${origem.lon}:${destino.lat},${destino.lon}/json?${q}`, { fetchImpl, prazoMs });
    const s = Array.isArray(json?.routes) ? json.routes[0]?.summary : null;
    const segundos = numero(s?.travelTimeInSeconds); const metros = numero(s?.lengthInMeters);
    if (segundos === null || metros === null || segundos < 0 || metros < 0 || segundos > 7 * 86400) return { ok: false };
    const atraso = numero(s.trafficDelayInSeconds);
    return { ok: true, segundos, metros, atrasoSegundos: atraso !== null && atraso > 0 ? atraso : 0 };
  } catch { return { ok: false }; }
}
