// Acesso fora do Tailscale pelo Tailscale Funnel (contrato: docs/fases/ACESSO_PUBLICO_FUNNEL.md, seções 1, 2 e 4).
//
// A "porta pública" é um servidor HTTP à parte, no mesmo processo da API, DESLIGADO por padrão (YUI_ACESSO_PUBLICO=off). Ligado, escuta SÓ em 127.0.0.1
// (quem conecta nela é o tailscaled, do Funnel) e só deixa passar /v1/desktop/* com a chave do app (X-Yui-Chave-App). Passando, o pedido segue para o
// MESMO despacho da API (o ouvinte `request` do servidor da API; nenhuma rota é duplicada), marcado como PÚBLICO.
//
// SEGURANÇA
//  - A marca "público" mora num WeakSet deste módulo (nunca num cabeçalho): quem fala com a porta de sempre não consegue forjá-la, e quem fala com a porta pública
//    não consegue tirá-la. O server.js trata o pedido marcado como REMOTO (nunca "local", mesmo sem X-Forwarded-For) e com via 'publico'.
//  - A chave é guardada só como SHA-256 (<DATABASE_DIR>/acesso-publico.json, gravação atômica, modo 0600) e conferida com timingSafeEqual.
//  - A chave em texto aparece UMA vez, na DM do dono, quando é gerada. Nunca vai para log nem auditoria.
//  - Autorizar, autorizacao e aparelhos (rotas do guarda e do dono, que usam o token da API) NÃO passam pela porta pública: 404.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { audit as auditoriaPadrao } from '../audit.js';
import { logger as loggerPadrao } from '../../utils/logger.js';

export const CABECALHO_DA_CHAVE = 'x-yui-chave-app';
export const PORTA_PADRAO = 3945;
export const FREIO = { falhasMax: 10, janelaMs: 15 * 60_000, bloqueioMs: 60 * 60_000 };
export const TETO_POR_MINUTO = 300;
const JANELA_DO_TETO_MS = 60_000;
const AUDITORIA_RECUSA_A_CADA_MS = 60_000;

// ── a marca de "pedido público" ──
const publicos = new WeakSet();
export const marcarPedidoPublico = (req) => { if (req && typeof req === 'object') publicos.add(req); };
export const ehPedidoPublico = (req) => Boolean(req && typeof req === 'object' && publicos.has(req));

export const acessoPublicoLigado = (env = process.env) => String(env.YUI_ACESSO_PUBLICO ?? 'off').trim().toLowerCase() === 'ativo';
export function portaDoAcessoPublico(env = process.env) {
  const bruto = String(env.YUI_ACESSO_PUBLICO_PORTA ?? '').trim();
  if (!bruto) return PORTA_PADRAO;
  const n = Number(bruto);
  return Number.isInteger(n) && n >= 0 && n <= 65535 ? n : PORTA_PADRAO;
}

const sha256 = (v) => crypto.createHash('sha256').update(String(v)).digest();
const iguais = (a, b) => a.length === b.length && crypto.timingSafeEqual(a, b);

// ── o estado do processo (o servidor e a DM do dono leem o mesmo) ──
const estado = { escutando: false, porta: null, recusas: [] };
export const estadoDoAcessoPublico = () => ({ escutando: estado.escutando, porta: estado.porta });
function registrarRecusa(agora) {
  const t = agora();
  estado.recusas.push(t);
  if (estado.recusas.length > 5000) estado.recusas.splice(0, estado.recusas.length - 5000);
}
export function recusasNaUltimaHora(agora = () => Date.now()) {
  const corte = agora() - 3_600_000;
  estado.recusas = estado.recusas.filter((t) => t >= corte);
  return estado.recusas.length;
}
export function resetEstadoParaTestes() { estado.escutando = false; estado.porta = null; estado.recusas = []; }

// ── a chave (só o hash) ──
export function criarChaveDoAcessoPublico({ env = process.env, arquivo = null, agora = () => Date.now() } = {}) {
  const caminho = () => arquivo ?? path.join(env.DATABASE_DIR || path.join(process.cwd(), 'database'), 'acesso-publico.json');
  function ler() {
    try {
      const j = JSON.parse(fs.readFileSync(caminho(), 'utf8'));
      if (j && typeof j.hash === 'string' && /^[0-9a-f]{64}$/.test(j.hash)) return { hash: j.hash, prefixo: String(j.prefixo ?? '').slice(0, 4), criadaEm: Number(j.criadaEm) || 0 };
    } catch { /* sem arquivo ou ilegível: sem chave (a porta recusa tudo) */ }
    return null;
  }
  return {
    existe: () => ler() !== null,
    /** O prefixo e a data, nunca a chave nem o hash. */
    info() { const c = ler(); return c ? { prefixo: c.prefixo, criadaEm: c.criadaEm } : null; },
    /** Gera uma chave nova (a antiga deixa de valer) e devolve o texto UMA vez. */
    gerar() {
      const chave = crypto.randomBytes(32).toString('base64url');
      const alvo = caminho();
      fs.mkdirSync(path.dirname(alvo), { recursive: true });
      const tmp = `${alvo}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ hash: sha256(chave).toString('hex'), prefixo: chave.slice(0, 4), criadaEm: agora() }), { mode: 0o600 });
      try { fs.chmodSync(tmp, 0o600); } catch { /* o Windows ignora */ }
      fs.renameSync(tmp, alvo);
      return { chave, prefixo: chave.slice(0, 4) };
    },
    revogar() {
      try { fs.unlinkSync(caminho()); return true; } catch { return false; }
    },
    /** @returns {'ok'|'sem-chave'|'invalida'} */
    conferir(candidata) {
      const c = ler();
      if (!c) return 'sem-chave';
      if (typeof candidata !== 'string' || !candidata || candidata.length > 256) return 'invalida';
      return iguais(sha256(candidata), Buffer.from(c.hash, 'hex')) ? 'ok' : 'invalida';
    },
  };
}

let chaveCompartilhada = null;
/** A chave do processo (arquivo em <DATABASE_DIR>); a DM do dono e o servidor público usam a mesma. */
export function chaveDoProcesso() { chaveCompartilhada ??= criarChaveDoAcessoPublico(); return chaveCompartilhada; }

// ── o freio por IP e o teto geral ──
export function criarFreioPublico({ agora = () => Date.now(), falhasMax = FREIO.falhasMax, janelaMs = FREIO.janelaMs, bloqueioMs = FREIO.bloqueioMs, teto = TETO_POR_MINUTO } = {}) {
  const falhas = new Map(); // ip -> horários
  const bloqueados = new Map(); // ip -> até
  let pedidos = [];
  const limpar = () => {
    const t = agora();
    if (falhas.size > 2000) for (const [ip, l] of falhas) if (!l.some((x) => t - x < janelaMs)) falhas.delete(ip);
    if (bloqueados.size > 2000) for (const [ip, ate] of bloqueados) if (t >= ate) bloqueados.delete(ip);
  };
  return {
    /** Conta o pedido no teto geral. @returns {boolean} true = passou do teto. */
    estourouTeto() {
      const t = agora();
      pedidos = pedidos.filter((x) => t - x < JANELA_DO_TETO_MS);
      pedidos.push(t);
      return pedidos.length > teto;
    },
    bloqueado(ip) {
      const ate = bloqueados.get(ip);
      if (!ate) return false;
      if (agora() >= ate) { bloqueados.delete(ip); falhas.delete(ip); return false; }
      return true;
    },
    falhou(ip) {
      const t = agora();
      const l = (falhas.get(ip) ?? []).filter((x) => t - x < janelaMs);
      l.push(t);
      falhas.set(ip, l);
      if (l.length >= falhasMax) bloqueados.set(ip, t + bloqueioMs);
      limpar();
    },
  };
}

/** O IP real: o ÚLTIMO valor de X-Forwarded-For (o que o tailscaled acrescentou); sem o cabeçalho, o endereço da conexão. */
export function ipDoPedido(req) {
  const fwd = String(req.headers?.['x-forwarded-for'] ?? '').split(',').map((x) => x.trim()).filter(Boolean).pop() ?? '';
  const ip = fwd || String(req.socket?.remoteAddress ?? '?');
  return ip.replace(/[^0-9a-zA-Z.:%-]/g, '').slice(0, 60) || '?';
}

const ROTAS_DE_FORA = /^\/v1\/desktop\/(?:autorizar|autorizacao(?:\/|$)|aparelhos(?:\/|$))/; // do guarda e do dono (token da API): nunca pela porta pública

/** O caminho cru (antes de qualquer normalização) é de um aparelho do desktop? Sem `..`, barra invertida nem escape de ponto, barra ou barra invertida. */
export function caminhoPermitido(rawUrl) {
  const bruto = String(rawUrl ?? '');
  if (!bruto.startsWith('/v1/desktop/')) return false;
  const semBusca = bruto.split('?')[0];
  if (/\.\.|\\|%2e|%2f|%5c|%00|\/\//i.test(semBusca)) return false;
  let pathname;
  try { pathname = new URL(bruto, 'http://x').pathname; } catch { return false; }
  return pathname === semBusca && pathname.startsWith('/v1/desktop/') && !ROTAS_DE_FORA.test(pathname);
}

/**
 * Cria (sem escutar) o servidor da porta pública. `apiServer` é o servidor da API: depois das checagens o pedido segue pelo ouvinte `request` dele
 * (o MESMO despacho), marcado como público.
 */
export function criarServidorPublico({ apiServer, chave = chaveDoProcesso(), freio = criarFreioPublico(), agora = () => Date.now(), audit = auditoriaPadrao } = {}) {
  const sal = crypto.randomBytes(16);
  const ultimaRecusaAuditada = new Map(); // ip (hash) -> hora
  const hashDoIp = (ip) => crypto.createHash('sha256').update(sal).update(ip).digest('hex').slice(0, 10);
  function auditarRecusa(resultado, ip) {
    registrarRecusa(agora);
    const h = hashDoIp(ip);
    const t = agora();
    if (t - (ultimaRecusaAuditada.get(h) ?? 0) < AUDITORIA_RECUSA_A_CADA_MS) return;
    ultimaRecusaAuditada.set(h, t);
    if (ultimaRecusaAuditada.size > 2000) for (const [k, v] of ultimaRecusaAuditada) if (t - v >= AUDITORIA_RECUSA_A_CADA_MS) ultimaRecusaAuditada.delete(k);
    try { audit('acesso.publico', { userId: null, platform: 'api' }, { resultado, ip: h }); } catch { /* a auditoria nunca muda a resposta */ }
  }
  const responder = (res, status, code, extra = {}) => {
    const corpo = JSON.stringify({ error: { code } });
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(corpo), 'Cache-Control': 'no-store', ...extra });
    res.end(corpo);
  };

  const servidor = http.createServer((req, res) => {
    try {
      const ip = ipDoPedido(req);
      if (freio.estourouTeto()) { auditarRecusa('limite', ip); return responder(res, 429, 'muitas-requisicoes', { 'Retry-After': '60' }); }
      if (freio.bloqueado(ip)) { auditarRecusa('bloqueado', ip); return responder(res, 429, 'muitas-requisicoes', { 'Retry-After': '3600' }); }
      if (!caminhoPermitido(req.url)) { auditarRecusa('caminho-fora', ip); return responder(res, 404, 'rota-inexistente'); }
      const candidata = req.headers[CABECALHO_DA_CHAVE];
      const r = chave.conferir(typeof candidata === 'string' ? candidata : undefined);
      if (r === 'sem-chave') { auditarRecusa('sem-chave', ip); return responder(res, 503, 'acesso-publico-sem-chave'); }
      if (r !== 'ok') { freio.falhou(ip); auditarRecusa('chave-invalida', ip); return responder(res, 401, 'chave-app-invalida'); }
      // Passou: a chave sai do pedido, o pedido ganha a marca de público e segue para o MESMO despacho da API.
      delete req.headers[CABECALHO_DA_CHAVE];
      for (let i = req.rawHeaders.length - 2; i >= 0; i -= 2) if (String(req.rawHeaders[i]).toLowerCase() === CABECALHO_DA_CHAVE) req.rawHeaders.splice(i, 2);
      marcarPedidoPublico(req);
      apiServer.emit('request', req, res);
    } catch {
      if (!res.headersSent) responder(res, 500, 'erro-interno'); else res.end();
    }
  });
  servidor.requestTimeout = 120_000;
  servidor.headersTimeout = 20_000;
  return servidor;
}

/**
 * Sobe a porta pública se YUI_ACESSO_PUBLICO=ativo (senão devolve null e a porta não existe). Escuta SÓ em 127.0.0.1. Fecha junto com o servidor da API.
 * @returns {import('node:http').Server|null}
 */
export function iniciarAcessoPublico({ apiServer, env = process.env, logger = loggerPadrao, ...resto } = {}) {
  if (!acessoPublicoLigado(env) || !apiServer) return null;
  const porta = portaDoAcessoPublico(env);
  const servidor = criarServidorPublico({ apiServer, ...resto });
  servidor.on('error', (err) => { estado.escutando = false; logger.error(`[API] A porta do acesso público não subiu: ${err.code ?? err.message}`); });
  servidor.listen(porta, '127.0.0.1', () => {
    estado.escutando = true;
    estado.porta = servidor.address().port;
    logger.info(`[API] Acesso público LIGADO em http://127.0.0.1:${estado.porta} (só /v1/desktop/*, com a chave do app; o Funnel do Tailscale é ligado à parte).`);
  });
  const fechar = () => { estado.escutando = false; try { servidor.close(); servidor.closeAllConnections?.(); } catch { /* já fechado */ } };
  apiServer.on('close', fechar);
  servidor.on('close', () => { estado.escutando = false; });
  return servidor;
}
