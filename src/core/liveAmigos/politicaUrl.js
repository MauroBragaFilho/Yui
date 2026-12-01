// O ENDEREÇO DA POLÍTICA DE PRIVACIDADE da live dos amigos (revisão da Liz, 28/11/2026). Sem endereço seguro, o aceite nem é apresentado.
//
// urlSegura(): PURA. Só vale https://, com nome de site público: nada de localhost, *.local, *.localhost, *.internal, *.lan, nome sem ponto, usuário e
// senha no endereço, nem endereço IP (todos os IPs são recusados, o que inclui 127/8, 10/8, 172.16/12, 192.168/16, 169.254/16, ::1, fc00::/7 e fe80::/10).
// verificarPoliticaNoAr(): confere que a página responde, SEM seguir redirecionamento para destino inseguro (cada salto passa pela mesma urlSegura,
// no máximo 3 saltos) e que o nome do site não resolve para endereço local ou privado. Rede e DNS entram por parâmetro (os testes usam falsos).
import dns from 'node:dns';

const MAX_SALTOS = 3;
const TIMEOUT_MS = 5000;
const SUFIXOS_LOCAIS = ['.localhost', '.local', '.internal', '.lan', '.home.arpa', '.intranet', '.corp', '.private'];

// Marcadores de rascunho: a página no ar não pode ter pendência esquecida (parecer da Liz, 01/12/2026, condição B2). Maiúsculas de propósito (texto normal não casa).
const TEXTO_MAX = 500_000;
const MARCADORES_DE_RASCUNHO_RES = [
  /\[\s*(?:CONTATO|CONFERIR|DEFINIR|A DEFINIR|PREENCHER|PREENCHA|INSERIR|COMPLETAR|PENDENTE|TODO|TBD|RASCUNHO|EDITAR|NOME|E-?MAIL|DATA)\b/, // "[CONTATO A DEFINIR", mesmo sem fechar
  /\[[A-ZÀ-Ý][A-ZÀ-Ý0-9 _:./-]{4,80}\]/, // qualquer "[TEXTO EM MAIÚSCULAS]" de pendência
  /CONFERIR CONTRATO/i,
  /\bA DEFINIR\b/,
  /\b(?:TODO|TBD|FIXME|LOREM IPSUM)\b/,
  /\{\{[^}]{1,80}\}\}|<<[A-Z ]{3,40}>>/, // sobra de modelo
];
/** O texto da página ainda tem marcador de rascunho? Na dúvida (erro), diz que tem. Nunca lança. */
export function temMarcadorDeRascunho(texto) {
  try { const t = String(texto ?? ''); return MARCADORES_DE_RASCUNHO_RES.some((re) => re.test(t)); } catch { return true; }
}

/** O IP (v4 ou v6, em texto) é local, privado, reservado ou de loopback? Texto que não é IP também vale como "bloqueado" (falha fechada). */
export function ipBloqueado(ip) {
  const s = String(ip ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if ([a, b, Number(v4[3]), Number(v4[4])].some((n) => n > 255)) return true;
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  if (s.includes(':')) {
    const mapeado = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
    if (mapeado) return ipBloqueado(mapeado[1]);
    if (s === '::' || s === '::1') return true;
    const primeiro = Number.parseInt(s.split(':')[0] || '0', 16);
    if (!Number.isFinite(primeiro)) return true;
    return (primeiro & 0xfe00) === 0xfc00 || (primeiro & 0xffc0) === 0xfe80 || (primeiro & 0xff00) === 0xff00; // fc00::/7, fe80::/10, multicast
  }
  return true;
}

/** O endereço (texto) como URL segura, ou null. */
export function urlSegura(bruto) {
  const texto = String(bruto ?? '').trim();
  if (!texto || /\s/.test(texto) || texto.length > 300) return null;
  let u;
  try { u = new URL(texto); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || host.startsWith('[') || /^[\d.]+$/.test(host) || host.includes(':')) return null; // IP de qualquer tipo (URL já normaliza 2130706433 e 0x7f.1)
  if (!host.includes('.') || host === 'localhost') return null;
  if (SUFIXOS_LOCAIS.some((suf) => host.endsWith(suf))) return null;
  if (!/^[a-z0-9.-]+$/.test(host) && !/^[a-z0-9.-]*xn--[a-z0-9.-]+$/.test(host)) return null;
  return u;
}

/**
 * A política responde (2xx) num destino seguro? Nunca segue redirecionamento para destino inseguro.
 * @param {string} url
 * @param {{ fetchFn?: Function, resolver?: (host: string) => Promise<string[]>, timeoutMs?: number }} [o]
 * @returns {Promise<{ ok: boolean, motivo: string|null }>}  motivo (código curto): marcador-pendente (a página ainda tem texto de rascunho), url-insegura, dns-local, redirecionamento-inseguro, muitos-saltos, indisponivel, status
 */
export async function verificarPoliticaNoAr(url, { fetchFn = globalThis.fetch, resolver = null, timeoutMs = TIMEOUT_MS } = {}) {
  const resolverPadrao = async (host) => (await dns.promises.lookup(host, { all: true })).map((r) => r.address);
  const resolve = resolver ?? resolverPadrao;
  let atual = urlSegura(url);
  if (!atual) return { ok: false, motivo: 'url-insegura' };
  for (let salto = 0; salto <= MAX_SALTOS; salto++) {
    let enderecos;
    try { enderecos = await resolve(atual.hostname); } catch { return { ok: false, motivo: 'indisponivel' }; }
    if (!Array.isArray(enderecos) || !enderecos.length || enderecos.some(ipBloqueado)) return { ok: false, motivo: 'dns-local' };
    let r;
    try {
      r = await fetchFn(atual.href, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(timeoutMs), headers: { 'user-agent': 'yui-politica-check' } });
    } catch { return { ok: false, motivo: 'indisponivel' }; }
    const status = Number(r?.status);
    if (status >= 200 && status < 300) {
      // a página ainda pode ter marcador de rascunho ("[CONTATO A DEFINIR]"): lê o texto (limitado) e recusa. Resposta sem `text()` (dublê de teste) não traz conteúdo para conferir.
      if (typeof r?.text === 'function') {
        let texto;
        try { texto = String(await r.text()).slice(0, TEXTO_MAX); } catch { return { ok: false, motivo: 'indisponivel' }; }
        if (temMarcadorDeRascunho(texto)) return { ok: false, motivo: 'marcador-pendente' };
      } else { try { await r?.body?.cancel?.(); } catch { /* só o status importa */ } }
      return { ok: true, motivo: null };
    }
    try { await r?.body?.cancel?.(); } catch { /* só o status importa */ }
    if (status >= 300 && status < 400) {
      const destino = (() => { try { return urlSegura(new URL(String(r.headers?.get?.('location') ?? ''), atual).href); } catch { return null; } })();
      if (!destino) return { ok: false, motivo: 'redirecionamento-inseguro' };
      atual = destino;
      continue;
    }
    return { ok: false, motivo: 'status' };
  }
  return { ok: false, motivo: 'muitos-saltos' };
}
