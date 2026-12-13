// Acesso fora do Tailscale pelo Tailscale Funnel (contrato: docs/fases/ACESSO_PUBLICO_FUNNEL.md, seções 1, 2 e 4 e "Condições da Liz (30/11)").
//
// A "porta pública" é um servidor HTTP à parte, no mesmo processo da API, DESLIGADO por padrão (YUI_ACESSO_PUBLICO=off). Ligado, escuta SÓ em 127.0.0.1
// (quem conecta nela é o tailscaled, do Funnel) e só deixa passar /v1/desktop/* com a chave do app (X-Yui-Chave-App). Passando, o pedido segue para o
// MESMO despacho da API (o ouvinte `request` do servidor da API; nenhuma rota é duplicada), marcado como PÚBLICO.
//
// SEGURANÇA
//  - A marca "público" mora num WeakMap deste módulo (nunca num cabeçalho): quem fala com a porta de sempre não consegue forjá-la, e quem fala com a porta pública
//    não consegue tirá-la. O server.js trata o pedido marcado como REMOTO (nunca "local", mesmo sem X-Forwarded-For) e com via 'publico'.
//  - A chave é guardada só como SHA-256 (<DATABASE_DIR>/acesso-publico.json, gravação atômica, modo 0600) e conferida com timingSafeEqual.
//    O que aparece para o dono é a IMPRESSÃO DIGITAL (8 primeiros hex do sha256 da chave), nunca o começo da chave.
//  - A chave em texto aparece UMA vez, na DM do dono, quando é gerada. Nunca vai para log, auditoria, métrica nem aviso.
//  - IP de origem: o tailscaled SUBSTITUI o X-Forwarded-For pelo endereço de quem conectou (Header.Set em ipn/ipnlocal/serve.go), então vale o único valor.
//    Cabeçalho ausente, inválido ou com mais de um valor (só um processo local faria isso) cai no balde "sem-ip", com os mesmos freios.
//  - LISTA POSITIVA: só as rotas da tabela ROTAS_PUBLICAS (método + caminho, com o formato exato dos ids) passam; todo o resto de /v1/desktop/* é 404, e uma rota
//    nova do desktop NÃO fica pública sozinha (precisa entrar na tabela). Autorizar, autorizacao, aparelhos e a porta do painel (painel/*) ficam de fora: 404.
//  - Sobrecarga: no máximo 8 pedidos ao mesmo tempo (o excedente leva 503, sem fila), corpo de até 2 MB, prazos curtos e limite de conexões. A porta
//    do Tailscale (3939) é outro servidor e não depende destes limites.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { audit as auditoriaPadrao } from '../audit.js';
import { logger as loggerPadrao } from '../../utils/logger.js';

export const CABECALHO_DA_CHAVE = 'x-yui-chave-app';
export const PORTA_PADRAO = 3945;
export const FREIO = { falhasMax: 10, janelaMs: 15 * 60_000, bloqueioMs: 60 * 60_000 };
export const TETO_POR_MINUTO = 300;
export const MAX_SIMULTANEOS = 8;
export const MAX_CORPO = 2 * 1024 * 1024;
export const MAX_CONEXOES = 64;
export const PRAZOS = { headersTimeout: 10_000, requestTimeout: 125_000, keepAliveTimeout: 5_000 };
/** Limites próprios da porta pública, por IP (além dos da API). */
export const LIMITES_POR_ROTA = {
  parear: { max: 5, janelaMs: 60 * 60_000 },
  token: { max: 30, janelaMs: 60 * 60_000 },
  chat: { max: 60, janelaMs: 10 * 60_000 },
};
export const JANELA_PAREAMENTO_MS = 10 * 60_000;
export const AVISOS = { redesNovasPorDia: 3, bloqueioPorHoraMs: 60 * 60_000 };
export const SEM_IP = 'sem-ip';
export const MENSAGEM_PAREAMENTO_FECHADO = 'O pareamento pela internet está fechado. Na DM da Yui, mande: "libera o pareamento público".';
export const MENSAGEM_PAREAMENTO_EM_USO = 'Já existe um pareamento pela internet em andamento. Termine ou espere ele vencer.';
const JANELA_DO_TETO_MS = 60_000;
const AUDITORIA_RECUSA_A_CADA_MS = 60_000;
const DIA_MS = 24 * 60 * 60_000;

// ── a marca de "pedido público" (e o que se sabe dele: IP, rede e impressão da chave que o liberou) ──
const publicos = new WeakMap();
export const marcarPedidoPublico = (req, meta = {}) => { if (req && typeof req === 'object') publicos.set(req, { ...meta }); };
export const ehPedidoPublico = (req) => Boolean(req && typeof req === 'object' && publicos.has(req));
/** { ip, rede, impressao } do pedido público (ou null). */
export const metaDoPedidoPublico = (req) => (req && typeof req === 'object' ? (publicos.get(req) ?? null) : null);

export const acessoPublicoLigado = (env = process.env) => String(env.YUI_ACESSO_PUBLICO ?? 'off').trim().toLowerCase() === 'ativo';
export function portaDoAcessoPublico(env = process.env) {
  const bruto = String(env.YUI_ACESSO_PUBLICO_PORTA ?? '').trim();
  if (!bruto) return PORTA_PADRAO;
  const n = Number(bruto);
  return Number.isInteger(n) && n >= 0 && n <= 65535 ? n : PORTA_PADRAO;
}

const sha256 = (v) => crypto.createHash('sha256').update(String(v)).digest();
const iguais = (a, b) => a.length === b.length && crypto.timingSafeEqual(a, b);
const horaUtc = (ms) => new Date(ms).toISOString().slice(11, 16);

// ── o estado do processo (o servidor e a DM do dono leem o mesmo) ──
const estado = { escutando: false, porta: null, recusas: [], redesNovas: { dia: 0, total: 0, avisadas: 0 } };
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
/** Redes novas vistas hoje (as que também foram avisadas ao dono e as que só contam no status). */
export function redesNovasHoje(agora = () => Date.now()) {
  const dia = Math.floor(agora() / DIA_MS);
  if (estado.redesNovas.dia !== dia) estado.redesNovas = { dia, total: 0, avisadas: 0 };
  return { total: estado.redesNovas.total, avisadas: estado.redesNovas.avisadas };
}
export function resetEstadoParaTestes() { estado.escutando = false; estado.porta = null; estado.recusas = []; estado.redesNovas = { dia: 0, total: 0, avisadas: 0 }; janelaCompartilhada = null; }

// ── a janela do pareamento público (só em memória: reiniciar o servidor fecha) ──
// A janela vale para UM pareamento: o primeiro pedido pelo público RESERVA a janela (conferir e marcar, síncrono, sem `await` no meio); enquanto a reserva
// existe, outro pedido leva 409. Concluído (tokens entregues) = a janela fecha; recusado, vencido ou falho = a reserva é liberada e a janela segue aberta.
export function criarJanelaDePareamento({ agora = () => Date.now() } = {}) {
  let ate = 0;
  let reserva = null; // { id, ate }
  const aberta = () => agora() < ate;
  const reservaViva = () => { if (reserva && agora() >= reserva.ate) reserva = null; return reserva; };
  return {
    aberta,
    ate: () => (aberta() ? ate : 0),
    /** Abre por `ms` (padrão 10 min). Não mexe numa reserva em andamento. @returns {number} o horário (ms) em que fecha */
    abrir(ms = JANELA_PAREAMENTO_MS) { ate = agora() + ms; return ate; },
    /** Fecha a janela e CANCELA a reserva. @returns {boolean} true se estava aberta */
    fechar() { const estava = aberta(); ate = 0; reserva = null; return estava; },
    /**
     * Reserva a janela para o pedido `id` até `ateMs`. SÍNCRONO (nenhum await entre conferir e marcar).
     * @returns {'ok'|'fechada'|'em-uso'}
     */
    reservar(id, ateMs) {
      if (!aberta()) return 'fechada';
      if (reservaViva()) return 'em-uso';
      reserva = { id: String(id), ate: Number(ateMs) };
      return 'ok';
    },
    /** Libera a reserva do pedido `id` (recusado, vencido ou falho). A janela continua como estava. */
    liberar(id) { if (reserva && reserva.id === String(id)) reserva = null; },
    /** Cancela a reserva (qualquer pedido). A janela continua como estava. */
    cancelarReserva() { reserva = null; },
    /** O pedido `id` ainda é o dono da reserva? */
    reservadaPara: (id) => { const r = reservaViva(); return Boolean(r && r.id === String(id)); },
    reservada: () => reservaViva() !== null,
  };
}
let janelaCompartilhada = null;
export function janelaDoProcesso() { janelaCompartilhada ??= criarJanelaDePareamento(); return janelaCompartilhada; }

// ── a chave (só o hash) e as redes conhecidas (só hashes) ──
export function criarChaveDoAcessoPublico({ env = process.env, arquivo = null, agora = () => Date.now() } = {}) {
  const caminho = () => arquivo ?? path.join(env.DATABASE_DIR || path.join(process.cwd(), 'database'), 'acesso-publico.json');
  function ler() {
    try {
      const j = JSON.parse(fs.readFileSync(caminho(), 'utf8'));
      if (j && typeof j.hash === 'string' && /^[0-9a-f]{64}$/.test(j.hash)) {
        return {
          hash: j.hash,
          criadaEm: Number(j.criadaEm) || 0,
          sal: typeof j.sal === 'string' && /^[0-9a-f]{32}$/.test(j.sal) ? j.sal : null,
          redes: Array.isArray(j.redes) ? j.redes.filter((r) => typeof r === 'string' && /^[0-9a-f]{16}$/.test(r)).slice(-200) : [],
        };
      }
    } catch { /* sem arquivo ou ilegível: sem chave (a porta recusa tudo) */ }
    return null;
  }
  function gravar({ hash, criadaEm, sal, redes }) {
    const alvo = caminho();
    fs.mkdirSync(path.dirname(alvo), { recursive: true });
    const tmp = `${alvo}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ hash, impressao: hash.slice(0, 8), criadaEm, sal, redes }), { mode: 0o600 });
    try { fs.chmodSync(tmp, 0o600); } catch { /* o Windows ignora */ }
    fs.renameSync(tmp, alvo);
  }
  return {
    existe: () => ler() !== null,
    /** A impressão digital da chave atual (8 primeiros hex do sha256), ou null. */
    impressao() { const c = ler(); return c ? c.hash.slice(0, 8) : null; },
    /** A impressão e a data, nunca a chave nem o hash inteiro. */
    info() { const c = ler(); return c ? { impressao: c.hash.slice(0, 8), criadaEm: c.criadaEm, redes: c.redes.length } : null; },
    /** Gera uma chave nova (a antiga deixa de valer; as redes conhecidas ficam) e devolve o texto UMA vez. */
    gerar() {
      const chave = crypto.randomBytes(32).toString('base64url');
      const antiga = ler();
      const hash = sha256(chave).toString('hex');
      gravar({ hash, criadaEm: agora(), sal: antiga?.sal ?? crypto.randomBytes(16).toString('hex'), redes: antiga?.redes ?? [] });
      return { chave, impressao: hash.slice(0, 8) };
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
    /** Guarda o hash da rede (nunca a rede). @returns {boolean} true se era NOVA. */
    registrarRede(rede) {
      const c = ler();
      if (!c) return false;
      const sal = c.sal ?? crypto.randomBytes(16).toString('hex');
      const h = crypto.createHash('sha256').update(sal).update(':').update(String(rede)).digest('hex').slice(0, 16);
      if (c.redes.includes(h)) { if (!c.sal) gravar({ ...c, sal }); return false; }
      const redes = [...c.redes, h].slice(-200);
      gravar({ ...c, sal, redes });
      return true;
    },
  };
}

let chaveCompartilhada = null;
/** A chave do processo (arquivo em <DATABASE_DIR>); a DM do dono e o servidor público usam a mesma. */
export function chaveDoProcesso() { chaveCompartilhada ??= criarChaveDoAcessoPublico(); return chaveCompartilhada; }

// ── o freio por IP, os limites por rota e o teto geral ──
export function criarFreioPublico({ agora = () => Date.now(), falhasMax = FREIO.falhasMax, janelaMs = FREIO.janelaMs, bloqueioMs = FREIO.bloqueioMs, teto = TETO_POR_MINUTO, limites = LIMITES_POR_ROTA } = {}) {
  const falhas = new Map(); // ip -> horários
  const bloqueados = new Map(); // ip -> até
  const porRota = new Map(); // `${rota}|${ip}` -> horários
  let pedidos = [];
  const limpar = () => {
    const t = agora();
    if (falhas.size > 2000) for (const [ip, l] of falhas) if (!l.some((x) => t - x < janelaMs)) falhas.delete(ip);
    if (bloqueados.size > 2000) for (const [ip, ate] of bloqueados) if (t >= ate) bloqueados.delete(ip);
    if (porRota.size > 4000) for (const [k, l] of porRota) { const lim = limites[k.split('|')[0]]; if (!lim || !l.some((x) => t - x < lim.janelaMs)) porRota.delete(k); }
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
    /** Conta uma chave errada. @returns {boolean} true se com esta falha o IP ACABOU de ser bloqueado. */
    falhou(ip) {
      const t = agora();
      const l = (falhas.get(ip) ?? []).filter((x) => t - x < janelaMs);
      l.push(t);
      falhas.set(ip, l);
      let novo = false;
      if (l.length >= falhasMax && !bloqueados.has(ip)) { bloqueados.set(ip, t + bloqueioMs); novo = true; }
      limpar();
      return novo;
    },
    /** Conta o pedido no limite da rota, por IP. @returns {number} 0 se passou, ou os segundos de espera. */
    limiteDaRota(rota, ip) {
      const lim = limites[rota];
      if (!lim) return 0;
      const t = agora();
      const k = `${rota}|${ip}`;
      const l = (porRota.get(k) ?? []).filter((x) => t - x < lim.janelaMs);
      if (l.length >= lim.max) { porRota.set(k, l); return Math.max(1, Math.ceil((lim.janelaMs - (t - l[0])) / 1000)); }
      l.push(t);
      porRota.set(k, l);
      limpar();
      return 0;
    },
  };
}

/**
 * O IP real de quem chegou pelo Funnel. Comprovado no código do Tailscale (ipn/ipnlocal/serve.go, addProxyForwardedHeaders):
 * o tailscaled faz `r.Out.Header.Set("X-Forwarded-For", <endereço de quem conectou>)`, ou seja, SUBSTITUI o que o cliente mandou. Então vale o ÚNICO valor.
 * Sem o cabeçalho, com valor que não seja um IP ou com mais de um valor (nada disso vem do tailscaled; só um processo local faria), o balde é "sem-ip".
 */
export function ipDoPedido(req) {
  const bruto = req.headers?.['x-forwarded-for'];
  if (typeof bruto !== 'string') return SEM_IP;
  const valor = bruto.trim().replace(/%[0-9a-zA-Z._-]+$/, ''); // sem a zona do IPv6
  return net.isIP(valor) ? valor.toLowerCase() : SEM_IP;
}

/** O grupo de rede do IP: /16 no IPv4 ("189.40") e /32 no IPv6 ("2001:0db8"); o IPv4 dentro de IPv6 vale como IPv4. */
export function redeDoIp(ip) {
  let v = String(ip ?? '');
  const mapeado = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(v);
  if (mapeado) v = mapeado[1];
  if (net.isIPv4(v)) return v.split('.').slice(0, 2).join('.');
  if (net.isIPv6(v)) {
    const [cabeca, cauda = null] = v.split('::');
    const g1 = cabeca ? cabeca.split(':') : [];
    const g2 = cauda === null ? [] : (cauda ? cauda.split(':') : []);
    const todos = cauda === null ? g1 : [...g1, ...Array(Math.max(0, 8 - g1.length - g2.length)).fill('0'), ...g2];
    return todos.slice(0, 2).map((g) => g.padStart(4, '0').toLowerCase()).join(':');
  }
  return SEM_IP;
}
/** Como a rede aparece nos avisos ao dono (nunca o IP inteiro): "189.40.x.x" ou "2001:db8:x". */
export function redeMascarada(ip) {
  const r = redeDoIp(ip);
  if (r === SEM_IP) return SEM_IP;
  return r.includes(':') ? `${r.split(':').map((g) => g.replace(/^0+(?=.)/, '')).join(':')}:x` : `${r}.x.x`;
}

/**
 * O caminho cru (antes de qualquer normalização) é de um aparelho do desktop? Lista BRANCA: só letras, números e . _ ~ - / no caminho, sem `//` nem
 * segmento "." ou "..", sem escapes (%), sem barra invertida, sem espaço, sem `#`; o que vier depois do `?` é só a busca. Fora disso, 404.
 */
const ROTAS_DE_FORA = /^\/v1\/desktop\/(?:autorizar|autorizacao|aparelhos|painel)/i; // do guarda e do dono (token da API) e a porta do painel (administrativa, só pelo Tailscale): nunca pela porta pública
export function caminhoPermitido(rawUrl) {
  const bruto = String(rawUrl ?? '');
  if (!bruto.startsWith('/v1/desktop/')) return false;
  const semBusca = bruto.split('?')[0];
  if (!/^\/v1\/desktop\/[A-Za-z0-9._~/-]*$/.test(semBusca)) return false;
  if (semBusca.includes('//') || semBusca.split('/').some((seg) => seg === '.' || seg === '..')) return false;
  let pathname;
  try { pathname = new URL(bruto, 'http://x').pathname; } catch { return false; }
  return pathname === semBusca && !ROTAS_DE_FORA.test(pathname);
}

/** Um item da tabela: método, regex do caminho (sem busca) e o padrão para a documentação. */
export const criarRotaPublica = (metodo, re, padrao = String(re)) => Object.freeze({ metodo, re: re instanceof RegExp ? re : new RegExp(`^${re}$`), padrao });
const RP = criarRotaPublica;
const ID_PEDIDO = '[0-9a-fA-F-]{36}'; // GET /parear/<id>: uuid do pedido (aparelhos.js: crypto.randomUUID)
const ID_APROVACAO = '[0-9a-fA-F-]{6,36}'; // rotas.js: /aprovacoes/<id>/recusar
const ID_NUM = '[0-9]{1,9}'; // rotas.js: ID_NUMERICO (lembretes e memória)
const ID_CONVERSA = '[0-9a-f]{12,32}'; // conversas.js: ID_CONVERSA_RE

/**
 * A LISTA POSITIVA da porta pública: só o que os apps (celular e Desktop) usam para conversar e para as telas leves. Método + caminho; fora da tabela
 * (rota ou método) a resposta é 404 rota-inexistente, sem detalhe. Rota nova em /v1/desktop/ NÃO fica pública sozinha: tem de entrar aqui.
 * Fora de propósito: painel/* (operações administrativas, só pelo Tailscale), autorizar, autorizacao e aparelhos*.
 */
export const ROTAS_PUBLICAS = Object.freeze([
  // pareamento, renovação e sair
  RP('POST', '/v1/desktop/parear', '/v1/desktop/parear'),
  RP('GET', `/v1/desktop/parear/${ID_PEDIDO}`, '/v1/desktop/parear/:id'),
  RP('POST', '/v1/desktop/token', '/v1/desktop/token'),
  RP('POST', '/v1/desktop/sair', '/v1/desktop/sair'),
  // conversar
  RP('GET', '/v1/desktop/models', '/v1/desktop/models'),
  RP('POST', '/v1/desktop/chat/completions', '/v1/desktop/chat/completions'),
  // telas leves
  RP('GET', '/v1/desktop/resumo', '/v1/desktop/resumo'),
  // ouvir e assistir junto: o comentário solto da Yui sobre a música ou o vídeo que o dono está curtindo (só o app usa)
  RP('POST', '/v1/desktop/midia/comentario', '/v1/desktop/midia/comentario'),
  RP('GET', '/v1/desktop/aprovacoes', '/v1/desktop/aprovacoes'),
  RP('POST', `/v1/desktop/aprovacoes/${ID_APROVACAO}/recusar`, '/v1/desktop/aprovacoes/:id/recusar'),
  RP('GET', '/v1/desktop/lembretes', '/v1/desktop/lembretes'),
  RP('POST', '/v1/desktop/lembretes', '/v1/desktop/lembretes'),
  RP('DELETE', `/v1/desktop/lembretes/${ID_NUM}`, '/v1/desktop/lembretes/:id'),
  RP('POST', `/v1/desktop/lembretes/${ID_NUM}/adiar`, '/v1/desktop/lembretes/:id/adiar'),
  RP('GET', '/v1/desktop/memoria', '/v1/desktop/memoria'),
  RP('DELETE', `/v1/desktop/memoria/${ID_NUM}`, '/v1/desktop/memoria/:id'),
  RP('GET', '/v1/desktop/conversas', '/v1/desktop/conversas'),
  RP('GET', `/v1/desktop/conversas/${ID_CONVERSA}`, '/v1/desktop/conversas/:id'),
  RP('DELETE', `/v1/desktop/conversas/${ID_CONVERSA}`, '/v1/desktop/conversas/:id'),
  RP('PUT', `/v1/desktop/conversas/${ID_CONVERSA}`, '/v1/desktop/conversas/:id'),
]);
/**
 * O método e o caminho cru estão na tabela? (`rawUrl` já passou por caminhoPermitido; a busca depois do ? não conta.) Método ou caminho fora = false, e a porta
 * responde 404 nos dois casos (escolha: 404 e não 405, para não dizer que o caminho existe).
 */
export function rotaPublica(metodo, rawUrl, tabela = ROTAS_PUBLICAS) {
  const p = String(rawUrl ?? '').split('?')[0];
  return tabela.some((r) => r.metodo === metodo && r.re.test(p));
}

/** A rota com limite próprio na porta pública (ou null). `rawUrl` já passou por caminhoPermitido. */
export function rotaComLimite(metodo, rawUrl) {
  if (metodo !== 'POST') return null;
  const p = String(rawUrl ?? '').split('?')[0].replace(/\/$/, '');
  if (p === '/v1/desktop/parear') return 'parear';
  if (p === '/v1/desktop/token') return 'token';
  if (p === '/v1/desktop/chat/completions') return 'chat';
  return null;
}
const ehPedidoDePareamento = (metodo, rawUrl) => rotaComLimite(metodo, rawUrl) === 'parear';

async function avisarPadrao(texto) {
  const { aprovacoesDoDesktop } = await import('../orquestracao/desktopAprovacao.js');
  return aprovacoesDoDesktop().avisarDono(texto);
}

/**
 * Cria (sem escutar) o servidor da porta pública. `apiServer` é o servidor da API: depois das checagens o pedido segue pelo ouvinte `request` dele
 * (o MESMO despacho), marcado como público.
 */
export function criarServidorPublico({
  apiServer, chave = chaveDoProcesso(), freio = criarFreioPublico(), agora = () => Date.now(), audit = auditoriaPadrao, avisar = avisarPadrao, janela = janelaDoProcesso(), rotas = ROTAS_PUBLICAS,
  maxSimultaneos = MAX_SIMULTANEOS, maxCorpo = MAX_CORPO, maxConexoes = MAX_CONEXOES,
} = {}) {
  const sal = crypto.randomBytes(16);
  const ultimaRecusaAuditada = new Map(); // ip (hash) -> hora
  const hashDoIp = (ip) => crypto.createHash('sha256').update(sal).update(ip).digest('hex').slice(0, 10);
  let ativos = 0;
  let ultimoAvisoDeBloqueio = -Infinity;
  const avisarSemFalhar = (texto) => { try { Promise.resolve(avisar(texto)).catch(() => {}); } catch { /* o aviso nunca muda a resposta */ } };
  function auditarRecusa(resultado, ip) {
    registrarRecusa(agora);
    const h = hashDoIp(ip);
    const t = agora();
    if (t - (ultimaRecusaAuditada.get(h) ?? 0) < AUDITORIA_RECUSA_A_CADA_MS) return;
    ultimaRecusaAuditada.set(h, t);
    if (ultimaRecusaAuditada.size > 2000) for (const [k, v] of ultimaRecusaAuditada) if (t - v >= AUDITORIA_RECUSA_A_CADA_MS) ultimaRecusaAuditada.delete(k);
    try { audit('acesso.publico', { userId: null, platform: 'api' }, { resultado, ip: h }); } catch { /* a auditoria nunca muda a resposta */ }
  }
  const responder = (res, status, code, extra = {}, message = null) => {
    const corpo = JSON.stringify({ error: message ? { code, message } : { code } });
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(corpo), 'Cache-Control': 'no-store', ...extra });
    res.end(corpo);
  };
  /** Rede nova (só depois de a chave ser aceita): guarda o hash; avisa o dono no máximo 3 vezes por dia, o resto só conta no status. */
  function conferirRede(ip) {
    const rede = redeDoIp(ip);
    let nova = false;
    try { nova = chave.registrarRede(rede); } catch { nova = false; }
    if (!nova) return;
    redesNovasHoje(agora);
    estado.redesNovas.total += 1;
    if (estado.redesNovas.avisadas >= AVISOS.redesNovasPorDia) return;
    estado.redesNovas.avisadas += 1;
    avisarSemFalhar(`Acesso público: primeiro acesso de uma rede nova (${redeMascarada(ip)}) às ${horaUtc(agora())} UTC. Se não foi você, diga "revoga a chave do acesso público".`);
  }
  /** Fecha a porta a um corpo maior que o teto: 413 e a conexão cai; o despacho que ainda espera o corpo não consegue mais escrever. */
  function estourouCorpo(req, res) {
    if (res.destroyed || res.writableEnded) return;
    const socket = req.socket;
    if (!res.headersSent) {
      const corpo = JSON.stringify({ error: { code: 'corpo-grande' } });
      res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(corpo), 'Cache-Control': 'no-store', Connection: 'close' });
      const fim = res.end.bind(res);
      res.writeHead = () => res; res.write = () => true; res.setHeader = () => res;
      res.end = () => res; // o despacho que ficou esperando o corpo não escreve de novo
      fim(corpo, () => { try { socket?.destroy(); } catch { /* */ } });
    } else {
      try { socket?.destroy(); } catch { /* */ }
    }
  }
  function vigiarCorpo(req, res) {
    let total = 0;
    const empurrar = req.push.bind(req);
    req.push = (chunk, codificacao) => {
      if (chunk) {
        total += chunk.length;
        if (total > maxCorpo) { estourouCorpo(req, res); return false; }
      }
      return empurrar(chunk, codificacao);
    };
  }

  const servidor = http.createServer((req, res) => {
    // 1. sobrecarga: vagas ocupadas = 503 na hora, sem fila (a porta do Tailscale é outro servidor e segue livre)
    if (ativos >= maxSimultaneos) return responder(res, 503, 'ocupado', { 'Retry-After': '5', Connection: 'close' });
    ativos += 1;
    let liberado = false;
    const liberar = () => { if (!liberado) { liberado = true; ativos -= 1; } };
    res.on('close', liberar);
    res.on('finish', liberar);
    try {
      const ip = ipDoPedido(req);
      const tamanho = req.headers['content-length'];
      if (tamanho !== undefined && Number(tamanho) > maxCorpo) { auditarRecusa('corpo-grande', ip); return responder(res, 413, 'corpo-grande', { Connection: 'close' }); }
      if (freio.estourouTeto()) { auditarRecusa('limite', ip); return responder(res, 429, 'muitas-requisicoes', { 'Retry-After': '60' }); }
      if (freio.bloqueado(ip)) { auditarRecusa('bloqueado', ip); return responder(res, 429, 'muitas-requisicoes', { 'Retry-After': '3600' }); }
      if (!caminhoPermitido(req.url) || !rotaPublica(req.method, req.url, rotas)) { auditarRecusa('caminho-fora', ip); return responder(res, 404, 'rota-inexistente'); }
      const candidata = req.headers[CABECALHO_DA_CHAVE];
      const r = chave.conferir(typeof candidata === 'string' ? candidata : undefined);
      if (r === 'sem-chave') { auditarRecusa('sem-chave', ip); return responder(res, 503, 'acesso-publico-sem-chave'); }
      if (r !== 'ok') {
        const bloqueouAgora = freio.falhou(ip);
        auditarRecusa('chave-invalida', ip);
        if (bloqueouAgora && agora() - ultimoAvisoDeBloqueio >= AVISOS.bloqueioPorHoraMs) {
          ultimoAvisoDeBloqueio = agora();
          avisarSemFalhar(`Acesso público: a rede ${redeMascarada(ip)} foi bloqueada por 1 hora depois de muitas chaves erradas (${horaUtc(agora())} UTC).`);
        }
        return responder(res, 401, 'chave-app-invalida');
      }
      // A chave está certa. Pareamento pela internet só com a janela aberta (o dono abre pela DM).
      if (ehPedidoDePareamento(req.method, req.url) && !janela.aberta()) {
        auditarRecusa('pareamento-fechado', ip);
        return responder(res, 403, 'pareamento-publico-fechado', {}, MENSAGEM_PAREAMENTO_FECHADO);
      }
      const rota = rotaComLimite(req.method, req.url);
      if (rota) {
        const espera = freio.limiteDaRota(rota, ip);
        if (espera > 0) { auditarRecusa('limite-rota', ip); return responder(res, 429, 'muitas-requisicoes', { 'Retry-After': String(espera) }); }
      }
      conferirRede(ip);
      // Passou: a chave sai do pedido, o pedido ganha a marca de público e segue para o MESMO despacho da API.
      delete req.headers[CABECALHO_DA_CHAVE];
      for (let i = req.rawHeaders.length - 2; i >= 0; i -= 2) if (String(req.rawHeaders[i]).toLowerCase() === CABECALHO_DA_CHAVE) req.rawHeaders.splice(i, 2);
      marcarPedidoPublico(req, { ip, rede: redeDoIp(ip), impressao: chave.impressao() });
      vigiarCorpo(req, res);
      apiServer.emit('request', req, res);
    } catch {
      if (!res.headersSent) responder(res, 500, 'erro-interno'); else res.end();
    }
  });
  servidor.headersTimeout = PRAZOS.headersTimeout;
  servidor.requestTimeout = PRAZOS.requestTimeout;
  servidor.keepAliveTimeout = PRAZOS.keepAliveTimeout;
  servidor.maxConnections = maxConexoes;
  servidor.pedidosAtivos = () => ativos;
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
