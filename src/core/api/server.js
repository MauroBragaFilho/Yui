import http from 'http';
import crypto from 'crypto';
import { alertOwner } from '../alerts.js';
import { buildContext, isReadOnlyMode } from '../permissions.js';
import * as memory from '../memory/store.js';
import { ehCredencial, AVISO_CREDENCIAL } from '../memory/v2/politica.js';
import * as ai from '../ai/manager.js';
import { diagnosticoDosLimites } from '../ai/limitesTokens.js';
import { buildMemoryBlock, captureFromUserText, isMemoryEnabled } from '../discordAdapter.js';
import { audit } from '../audit.js';
import { runAgent, resolvePending } from '../agent/agent.js';
import { registerBuiltinTools, registerImageTool } from '../agent/tools.js';
import { logger } from '../../utils/logger.js';
import { loadPanelCredentials, createSessionStore, createLoginLimiter, createPairing, ownerUserId } from './auth.js';
import { createAdmin, TEXTO_PEDIDO_REPETIDO } from './admin.js';
import { criarResumoDaYui } from './resumoDaYui.js';
import { confirmacoesDoPainel, marcarSessao, sessaoDe } from './confirmacao.js';
import { guardRoute, actionForRoute } from '../security/routeGuard.js';
import { startLocalApprovalChannel, isLocalRequest as isLocalRequestBruto } from '../security/localChannel.js';
import { ehPedidoPublico, ipDoPedido, iniciarAcessoPublico, metaDoPedidoPublico } from './acessoPublico.js';
import { iniciarRedeDeCasa } from './redeDeCasa.js';

// Um pedido que veio pela porta pública (Funnel) NUNCA é local, mesmo sem X-Forwarded-For (a conexão vem do tailscaled, em 127.0.0.1).
const isLocalRequest = (req) => !ehPedidoPublico(req) && isLocalRequestBruto(req);
export { isLocalRequest as pedidoEhLocal }; // para os testes
import { getApprovalManager } from '../security/approvalManager.js';
import { criarAutorizadorDesktop } from '../orquestracao/desktopAutorizar.js';
import { aparelhosDoDesktop, erroDesktop, MENSAGENS as MENSAGENS_DESKTOP, PREFIXO_ACESSO } from '../desktop/aparelhos.js';
import { despacharRotaDesktop, ehRotaDesktopS2 } from '../desktop/rotas.js';
import { ehRotaDoPainel, resolverRotaDoPainel } from '../desktop/painelApi.js';
import { createBdsProxy, BdsProxyError, JSON_ROUTES as BDS_JSON_ROUTES, LINK_TTL_MS } from './bds.js';
import { perfilDoApp } from './perfilDoApp.js';
import { fioCompartilhado } from './historicoCompartilhado.js';
import { preRotaDoApp, preRotaDeImagem, preRotaDeLetra } from './preRotas.js';
import { imagensDoApp, FERRAMENTA_DE_IMAGEM } from '../imagemDoApp.js';
import { descartarContinuidade } from '../continuidade.js';
import { descartarAprendizado } from '../memory/aprendizado.js';
import { forgetUserContext } from '../context/contextStore.js';
import { apagarDoHistorico } from '../historico.js';
import { criarIdentidade } from './identidade.js';
import { emSombra } from '../orquestracao/fachada.js';
import { doPedidoDaApi } from '../orquestracao/adaptadores.js';
import { modoSyncOffline } from '../sync/syncOffline.js';

// Limite de mensagens ao Discord pedidas pelo painel; nada de número fixo na tela.
// O app deve ler estes valores em GET /v1/admin/limites (leve). O campo limits do /v1/admin/overview continua igual, só para apps antigos.
// Tentativas de Bearer inválido por origem antes de travar (adivinhação de token).
const AUTH_FAIL = { max: 20, windowMs: 10 * 60 * 1000 };
const DM_LIMIT = { max: 5, windowMs: 10 * 60 * 1000 };
/** Os números de limite que o app mostra. Uma fonte só, usada no /v1/admin/limites e no limits do /v1/admin/overview. */
const limitesDoApp = () => ({ dmMax: DM_LIMIT.max, dmWindowMinutes: DM_LIMIT.windowMs / 60000, fileLinkMinutes: Math.round(LINK_TTL_MS / 60000) });

/**
 * Yui API — interface HTTP do Yui Core para apps (mobile/desktop).
 *
 * Segurança:
 *  - Escuta em 127.0.0.1 por padrão. Para acesso remoto use o IP do Tailscale
 *    (YUI_API_HOST); nunca exponha à internet.
 *  - Toda rota (exceto /v1/health) exige `Authorization: Bearer <token>`.
 *  - Token → userId vem de YUI_API_TOKENS ("token=userId,token2=userId2").
 *    O papel (OWNER/MEMBER...) é resolvido pelo backend a partir do userId;
 *    o cliente não escolhe papel nem escopo de memória.
 *  - Corpo limitado, rate limit por token e comparação de token em tempo constante.
 *
 * Cada cliente da API é uma conversa 1:1 privada (equivale a uma DM), então o
 * dono usa a memória pessoal aqui.
 */

const MAX_BODY = 64 * 1024;
const MAX_MESSAGE = 4000;
// Dois baldes por usuário: rotas de IA (custam tokens) e todo o resto (painel, memória, status).
const RATE_LIMIT = { windowMs: 60_000, ai: 30, other: 240, painel: 240 }; // `painel`: a porta do app para o painel (/v1/desktop/painel/*), por aparelho, separado do resto
const AI_ROUTES = new Set(['POST /v1/chat', 'POST /v1/agent', 'POST /v1/agent/confirm']);
const MAX_HISTORY_TURNS = 10;
const IMAGEM_RE = /^\/v1\/imagem\/([A-Za-z0-9_-]{16,64})$/;

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();

export function parseTokens(raw = process.env.YUI_API_TOKENS) {
  const entries = [];
  for (const pair of String(raw || '').split(',')) {
    const i = pair.indexOf('=');
    if (i <= 0) continue;
    const token = pair.slice(0, i).trim();
    const userId = pair.slice(i + 1).trim();
    if (token.length >= 16 && userId) entries.push({ hash: sha(token), userId });
  }
  return entries;
}

function bearerOf(req) {
  const m = (req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : null;
}

/** Aceita token estático (YUI_API_TOKENS) ou sessão de login (usuário/senha). */
function authenticate(req, tokens, sessions) {
  const bearer = bearerOf(req);
  if (!bearer) return null;
  const given = sha(bearer);
  let found = null;
  for (const t of tokens) {
    // percorre todos para não vazar, pelo tempo, qual token existe
    if (crypto.timingSafeEqual(given, t.hash)) found = { userId: t.userId, via: 'token' };
  }
  if (found) return found;
  const s = sessions?.get(bearer);
  return s ? { userId: s.userId, via: 'session' } : null;
}

/** Origens web autorizadas (CORS), de YUI_API_CORS_ORIGINS="http://a,http://b". Vazio = CORS desligado. */
export function parseCorsOrigins(raw = process.env.YUI_API_CORS_ORIGINS) {
  return new Set(String(raw || '').split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean));
}

/** Aplica cabeçalhos CORS somente para origens da allowlist (nunca "*"). */
function applyCors(req, res, origins) {
  const origin = req.headers.origin;
  if (!origin || !origins.has(origin)) return false;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Range');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Max-Age', '600');
  return true;
}

function send(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(data);
}

// Teto do que se joga fora de um corpo recusado (413): sem isto, um cliente que
// envia sem parar prenderia a conexão até o requestTimeout.
const DRAIN_MAX_BYTES = 32 * 1024 * 1024;
const DRAIN_MAX_MS = 15_000;

/**
 * Descarta o resto de um corpo recusado SEM derrubar a conexão. Fechar o socket
 * com dados ainda a caminho faz o cliente receber ECONNRESET em vez do 413
 * (TG-32); lendo e jogando fora, o 413 chega e a conexão continua utilizável.
 * Devolve uma promessa que se resolve quando o corpo acabou de ser descartado
 * (ou quando o teto de bytes/tempo cortou a conexão).
 */
function drainBody(req) {
  return new Promise((resolve) => {
    let drained = 0;
    const finish = () => { clearTimeout(timer); resolve(); };
    const cut = () => { finish(); if (!req.complete) req.destroy(); }; // nunca derruba um socket já reaproveitado por outra requisição
    const timer = setTimeout(cut, DRAIN_MAX_MS);
    timer.unref();
    req.removeAllListeners('data');
    req.on('data', (c) => {
      drained += c.length;
      if (drained > DRAIN_MAX_BYTES) cut();
    });
    req.once('end', finish);
    req.once('close', finish);
    req.resume();
  });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let settled = false;
    const chunks = [];
    const fail = (err) => {
      if (settled) return;
      settled = true;
      chunks.length = 0;
      reject(err);
    };
    const tooLarge = () => {
      const err = Object.assign(new Error('Corpo muito grande'), { status: 413 });
      err.bodyDrained = drainBody(req); // o tratador de erro espera por isto quando a conexão vai fechar depois da resposta
      fail(err);
    };
    // Cliente que desistiu no meio do envio: não é erro nosso (nada de log de erro com pilha).
    const aborted = () => fail(Object.assign(new Error('Requisição abortada pelo cliente'), { status: 400, aborted: true }));

    req.on('error', (err) => (err?.message === 'aborted' || err?.code === 'ECONNRESET' ? aborted() : fail(err)));
    req.on('close', () => { if (!req.complete) aborted(); });
    if (Number(req.headers['content-length']) > MAX_BODY) return tooLarge(); // recusa sem ler nada
    req.on('data', (c) => {
      if (settled) return;
      size += c.length;
      if (size > MAX_BODY) return tooLarge();
      chunks.push(c);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(Object.assign(new Error('JSON inválido'), { status: 400 })); }
    });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {object} [options]
 * @param {Array}  [options.tokens]       tokens estáticos (YUI_API_TOKENS)
 * @param {Set}    [options.corsOrigins]  origens web permitidas
 * @param {object} [options.panel]        credenciais do painel (loadPanelCredentials)
 * @param {object} [options.sessions]     armazenamento de sessões
 * @param {object} [options.limiter]      limite de tentativas de login
 * @param {object} [options.admin]        funções de administração (createAdmin)
 * @param {object} [options.resumoDaYui]  serviço do resumo leve da Central (GET /v1/painel/resumo); sem ele, junta as leituras do `admin` (resumoDaYui.js)
 * @param {number} [options.loginDelayMs] atraso após uma falha de login (reduz força bruta)
 * @param {Function} [options.notify]     envia uma mensagem privada: (userId, texto) => Promise. Liga a "chave por DM".
 * @param {object} [options.pairing]      chave de uso único (createPairing)
 * @param {string} [options.ownerId]      para quem a chave é enviada (o dono)
 * @param {Function} [options.selecionarPerfil] seletor de perfil de IA do cérebro (etapa 10): ({ ponto, privada, texto, historicoChars }) => perfil | null.
 *                                        Sem ele (processo único, testes) o chat do app não passa perfil: a chamada de IA fica idêntica à de antes.
 */
export function createApiServer({
  tokens = parseTokens(),
  corsOrigins = parseCorsOrigins(),
  panel = loadPanelCredentials(),
  sessions = createSessionStore(),
  limiter = createLoginLimiter(),
  admin = createAdmin(),
  loginDelayMs = 400,
  notify = null,
  pairing = createPairing(),
  requestLimiter = createLoginLimiter({ max: 3, windowMs: 10 * 60 * 1000 }), // pedidos de chave (evita encher a DM)
  codeLimiter = createLoginLimiter({ max: 5, windowMs: 15 * 60 * 1000 }),    // chaves erradas
  ownerId = ownerUserId(),
  health = null, // () => objeto extra do /v1/health (ex.: estado do Discord); usado pelo supervisor
  bds = createBdsProxy(), // ponte para o BDS Server (o painel da Yui é a única porta de entrada para os arquivos)
  selecionarPerfil = null,
  lembretesMudaram = null,
  aoApagarMemoria = null, // (userId) => avisa o bot (processo separado) para descartar a proposta de continuidade da DM
  identidade = criarIdentidade({ arquivo: null }), // prova de identidade do servidor (GET /v1/identidade, assinatura Ed25519); o startApi liga com a chave do arquivo. Sem ela, a rota responde 404
  agora = () => Date.now(), // o relógio da auditoria das negadas (abaixo). Injetável para teste.
  desktop = criarAutorizadorDesktop(), // Yui Desktop (PoC): POST /v1/desktop/autorizar; chave YUI_DESKTOP (off = 404)
  aparelhos = null, // Yui Desktop v1 (aparelho e token, core/desktop/aparelhos.js). Sem ele, o serviço do processo (criado só quando uma rota do desktop é chamada)
  rotasDoDesktop = null, // Yui Desktop v1 (S2): async ({ req, res, url, route, ctx, send, readJson }) => boolean. Despacha o chat e as telas, já com o aparelho autenticado
  resumoDaYui = null,
  syncOffline = null, // Fase H: { aplicar(quem, acoes) } (dublê nos testes). Sem ele, com YUI_SYNC_OFFLINE=ativo, carrega o de produção na primeira chamada
} = {}) {
  const discordKeyEnabled = Boolean(notify && ownerId);
  // Painel v2, etapa 4: UMA leitura leve para a Central (as mesmas fontes que o painel já pedia, juntas, em paralelo, com prazo e 4 s de cache). Sem IA.
  const resumoSvc = resumoDaYui ?? criarResumoDaYui({
    agora,
    fontes: Object.fromEntries(['overview', 'gateway', 'diagnostico', 'planos', 'google', 'live', 'radio', 'tarefas'].map((k) => [k, (c) => admin[k]?.(c)])
      .concat([['lembretes', (c) => admin.reminders?.(c)]])),
  });
  const hits = new Map();       // userId -> [timestamps]
  // Auditoria das tentativas NEGADAS das rotas de escrita (correção C6), com freio de volume (achado na revisão da Liz, 27/11/2026): no máximo UMA linha
  // `admin.negado` por pessoa, ação e código a cada JANELA_DAS_NEGADAS_MS. As outras iguais nessa janela só são contadas, e a contagem sai na próxima
  // linha (`repetidas`). Sem isso, um token de membro faria até 240 linhas por minuto (o limite geral da API).
  const JANELA_DAS_NEGADAS_MS = 60_000;
  const negadasRecentes = new Map(); // pessoa|ação|código -> { ate, repetidas }
  function auditarNegadaComFreio(ctx, acao, status) {
    const t = agora();
    const chave = `${String(ctx?.userId ?? '')}|${acao}|${status}`;
    const anterior = negadasRecentes.get(chave);
    if (anterior && t < anterior.ate) { anterior.repetidas += 1; return; }
    try { audit('admin.negado', ctx, { acao, status, ...(anterior?.repetidas ? { repetidas: anterior.repetidas } : {}) }); } catch { /* a auditoria nunca muda a resposta */ }
    negadasRecentes.set(chave, { ate: t + JANELA_DAS_NEGADAS_MS, repetidas: 0 });
    if (negadasRecentes.size > 2000) for (const [k, v] of negadasRecentes) if (t >= v.ate && !v.repetidas) negadasRecentes.delete(k);
  }
  const histories = new Map();  // userId -> [{role, content}]

  /**
   * Pré-rotas por código do chat (preRotas.js): as do dono e, depois, a da imagem (lacunas do painel, item 11) e a da letra de música (YUI_LETRAS). A auditoria leva só o tipo e o tamanho.
   * `origin`: LOCAL_PC ou REMOTE (isLocalRequest), para o motor de políticas da imagem.
   */
  async function preRota(ctx, message, origin) {
    const pre = (await preRotaDoApp({ ctx, message, histories }, { aoMudar: lembretesMudaram, aoApagarMemoria }))
      ?? (await preRotaDeImagem({ ctx, message, origin }))
      ?? (await preRotaDeLetra({ ctx, message }));
    if (pre) audit('api.prerota', ctx, { kind: pre.kind, chars: message.length });
    return pre;
  }

  /** Campos da imagem do chat na resposta (o link curto e o aviso do limite por hora); vazio para as outras pré-rotas. */
  const camposDaImagem = (pre) => ({
    ...(pre?.imagem ? { tool: FERRAMENTA_DE_IMAGEM, imagem: pre.imagem } : {}),
    ...(pre?.limiteImagem ? { limiteImagem: pre.limiteImagem } : {}),
  });

  /** Escreve a resposta de um download/preview do BDS Server (Range incluído) e fecha a conexão com ele se o navegador desistir. */
  async function pipeBdsDownload(req, res, { caminho, inline }) {
    const abort = new AbortController();
    res.on('close', () => { if (!res.writableEnded) abort.abort(); });
    const d = await bds.openDownload({ caminho, inline, range: req.headers.range || '', abort });
    res.writeHead(d.status, d.headers);
    if (!d.stream) return res.end();
    d.stream.on('error', () => res.destroy());
    d.stream.pipe(res);
  }

  /** Rotas /v1/admin/bds/* (só o dono). Devolve true se tratou a requisição (a resposta já foi escrita). */
  async function bdsRoute(req, res, url, ctx) {
    const p = url.pathname;
    if (!p.startsWith('/v1/admin/bds/')) return false;
    if (ctx.role !== 'OWNER') { send(res, 403, { error: 'somente o dono' }); return true; }
    const sub = p.slice('/v1/admin/bds/'.length);
    const m = req.method;
    try {
      if (m === 'PUT' && sub === 'upload') {
        const abort = new AbortController();
        res.on('close', () => { if (!res.writableEnded) abort.abort(); });
        const out = await bds.upload({ caminho: url.searchParams.get('caminho'), req, abort });
        audit('admin.bds.upload', ctx, { bytes: out?.bytes ?? null });
        send(res, 200, out);
        return true;
      }
      if (m === 'POST' && sub === 'link') {
        const b = await readJson(req);
        const l = bds.mintLink({ caminho: b.caminho, inline: b.inline !== false });
        audit('admin.bds.link', ctx, { inline: b.inline !== false });
        send(res, 200, { url: l.path, expiresInSec: l.expiresInSec });
        return true;
      }
      const def = BDS_JSON_ROUTES[`${m} ${sub}`];
      if (!def) { send(res, 404, { error: 'rota não encontrada' }); return true; }
      const query = {};
      for (const k of def.query || []) query[k] = url.searchParams.get(k);
      let body;
      if (def.body) {
        const b = await readJson(req);
        body = {};
        for (const k of def.body) if (b[k] !== undefined) body[k] = b[k];
      }
      const out = await bds.json(m, def.sub, { query, body });
      if (m !== 'GET') audit(`admin.bds.${sub}`, ctx, {});
      send(res, 200, out);
    } catch (err) {
      if (err instanceof BdsProxyError) { if (!res.headersSent) send(res, err.status, { error: err.message }); else res.destroy(); return true; }
      throw err;
    }
    return true;
  }
  let dmHits = []; // mensagens ao Discord pedidas pelo painel (limite em DM_LIMIT)

  /** Rotas /v1/admin/* (só o dono). Retorna undefined se a rota não for de admin. */
  async function adminRoute(req, url, ctx) {
    const p = url.pathname;
    if (!p.startsWith('/v1/admin/')) return undefined;
    const m = req.method;
    let r;

    if (m === 'GET' && p === '/v1/admin/overview') return { ...(await admin.overview(ctx)), limits: limitesDoApp() };
    // Leve: só os limites, sem montar o resumo pesado do overview (o cartão "Testar Discord" só precisa disto).
    if (m === 'GET' && p === '/v1/admin/limites') { admin.exigirDono(ctx); return { limits: limitesDoApp() }; }
    if (m === 'GET' && p === '/v1/admin/guilds') return { guilds: await admin.guilds(ctx) };
    if (m === 'GET' && p === '/v1/admin/bans') return admin.bans(ctx);
    if (m === 'GET' && p === '/v1/admin/memory/users') return admin.memoryUsers(ctx);
    if (m === 'GET' && p === '/v1/admin/audit') return admin.audit(ctx, url.searchParams.get('limit'));
    if (m === 'GET' && p === '/v1/admin/tools') return admin.tools(ctx);
    if (m === 'GET' && p === '/v1/admin/gateway') return admin.gateway(ctx);
    // Etapa 8: o diagnóstico da aba do app (só leitura, só o dono; nada de conversa, pesquisa privada, ids nem segredos).
    if (m === 'GET' && p === '/v1/admin/diagnostico') return admin.diagnostico(ctx);
    if (m === 'GET' && p === '/v1/admin/integrations') return admin.integrations(ctx);
    if ((r = p.match(/^\/v1\/admin\/guilds\/(\d+)$/)) && m === 'GET') return admin.guildDetail(ctx, r[1]);
    // Configurações por servidor: ferramentas, Termos de Uso, persona e falas espontâneas por canal, menções.
    if (m === 'GET' && p === '/v1/admin/tos') return admin.tosTerms(ctx);
    if ((r = p.match(/^\/v1\/admin\/guilds\/(\d+)\/mcp-tools$/)) && m === 'GET') return admin.guildTools(ctx, r[1]);
    if ((r = p.match(/^\/v1\/admin\/guilds\/(\d+)\/mcp-tools\/reset$/)) && m === 'POST') return admin.resetGuildTools(ctx, r[1], await readJson(req));
    if ((r = p.match(/^\/v1\/admin\/guilds\/(\d+)\/mcp-tools\/([a-z0-9_]{1,64})$/)) && m === 'PUT') return admin.setGuildTool(ctx, r[1], r[2], await readJson(req));
    if ((r = p.match(/^\/v1\/admin\/guilds\/(\d+)\/tos$/))) {
      if (m === 'GET') return admin.guildTos(ctx, r[1]);
      if (m === 'POST') return admin.acceptGuildTos(ctx, r[1], await readJson(req));
      if (m === 'DELETE') return admin.revokeGuildTos(ctx, r[1], await readJson(req));
    }
    if ((r = p.match(/^\/v1\/admin\/guilds\/(\d+)\/channels\/(\d+)$/)) && m === 'GET') return admin.channelConfig(ctx, r[1], r[2]);
    if ((r = p.match(/^\/v1\/admin\/guilds\/(\d+)\/channels\/(\d+)\/persona$/))) {
      if (m === 'PUT') return admin.setPersona(ctx, r[1], r[2], await readJson(req));
      if (m === 'DELETE') return admin.resetPersona(ctx, r[1], r[2], await readJson(req));
    }
    if ((r = p.match(/^\/v1\/admin\/guilds\/(\d+)\/channels\/(\d+)\/espontaneo$/)) && m === 'PUT') return admin.setChatter(ctx, r[1], r[2], await readJson(req));
    if ((r = p.match(/^\/v1\/admin\/guilds\/(\d+)\/mentions$/)) && m === 'PUT') return admin.setMentions(ctx, r[1], await readJson(req));
    if (m === 'GET' && p === '/v1/admin/radio') return admin.radio(ctx);
    // Lacunas do painel, item 10: os canais de voz e de texto do servidor para iniciar o rádio (só leitura, fora do routeGuard) e as ações no mesmo POST
    // de sempre (no routeGuard como radio.play_control): start { voiceChannelId, textChannelId }, skip, play { query } e choose { opcao }.
    if ((r = p.match(/^\/v1\/admin\/radio\/(\d+)\/canais$/)) && m === 'GET') return admin.radioCanais(ctx, r[1]);
    if ((r = p.match(/^\/v1\/admin\/radio\/(\d+)$/)) && m === 'POST') {
      const body = await readJson(req);
      return admin.radioAction(ctx, r[1], body.action, body);
    }
    if (m === 'GET' && p === '/v1/admin/logs') {
      const sp = url.searchParams;
      return admin.logs(ctx, { kind: sp.get('kind'), date: sp.get('date'), level: sp.get('level'), q: sp.get('q'), limit: sp.get('limit') });
    }
    if ((r = p.match(/^\/v1\/admin\/guilds\/(\d+)\/channels$/)) && m === 'PUT') {
      const body = await readJson(req);
      return admin.setGuildChannel(ctx, r[1], body.type, body.channelId ?? null, body.confirm);
    }
    if ((r = p.match(/^\/v1\/admin\/guilds\/(\d+)\/youtube$/)) && m === 'POST') return admin.addYoutubeFollow(ctx, r[1], await readJson(req));
    if ((r = p.match(/^\/v1\/admin\/guilds\/(\d+)\/youtube\/([\w-]+)\/(\d+)$/)) && m === 'PUT') {
      const body = await readJson(req);
      return admin.setYoutubeLiveMode(ctx, r[1], r[2], r[3], body.liveMode);
    }
    if ((r = p.match(/^\/v1\/admin\/guilds\/(\d+)\/youtube\/([\w-]+)\/(\d+)$/)) && m === 'DELETE') return admin.removeYoutubeFollow(ctx, r[1], r[2], r[3]);
    if ((r = p.match(/^\/v1\/admin\/guilds\/(\d+)\/twitch$/)) && m === 'POST') return admin.addTwitchFollow(ctx, r[1], await readJson(req));
    if ((r = p.match(/^\/v1\/admin\/guilds\/(\d+)\/twitch\/(\w+)\/(\d+)$/)) && m === 'DELETE') return admin.removeTwitchFollow(ctx, r[1], r[2], r[3]);

    // Lembretes e relatório matinal
    if (m === 'GET' && p === '/v1/admin/reminders') return admin.reminders(ctx);
    if (m === 'POST' && p === '/v1/admin/reminders') return admin.addReminder(ctx, await readJson(req));
    if ((r = p.match(/^\/v1\/admin\/reminders\/(\d+)$/)) && m === 'DELETE') return admin.removeReminder(ctx, r[1]);
    if ((r = p.match(/^\/v1\/admin\/reminders\/(\d+)\/snooze$/)) && m === 'POST') return admin.snoozeReminder(ctx, r[1], await readJson(req));
    // Monitores de busca (etapa 16, só o dono): lista e cancelamento; sem YUI_MONITORES a lista diz "ligado: false"
    if (m === 'GET' && p === '/v1/admin/monitores') return admin.monitores(ctx);
    if ((r = p.match(/^\/v1\/admin\/monitores\/(\d+)$/)) && m === 'DELETE') return admin.removeMonitor(ctx, r[1]);
    // Lacunas do painel, entrega B (só leitura, só o dono; fora do routeGuard como as outras leituras): live do YouTube, autorização do Google, planos e avisos.
    if (m === 'GET' && p === '/v1/admin/live') return admin.live(ctx);
    if (m === 'GET' && p === '/v1/admin/google') return admin.google(ctx);
    if (m === 'GET' && p === '/v1/admin/canal') return admin.canal(ctx); // o canal do YouTube do dono (YUI_CANAL_YOUTUBE)
    if (m === 'GET' && p === '/v1/admin/planos') return admin.planos(ctx);
    // Fase E (YUI_TAREFAS): a lista dos objetivos e tarefas persistentes (só leitura) e pausar/retomar/cancelar (no routeGuard, como decidir um plano).
    if (m === 'GET' && p === '/v1/admin/tarefas') return admin.tarefas(ctx);
    if ((r = p.match(/^\/v1\/admin\/tarefas\/(objetivo|tarefa)\/(\d{1,7})\/(pausar|retomar|cancelar)$/)) && m === 'POST') return admin.acaoTarefa(ctx, r[1], r[2], r[3]);
    if (m === 'GET' && p === '/v1/admin/avisos') return admin.avisos(ctx);
    // Lacunas do painel, entrega E (só o dono, no routeGuard): aprovar ou recusar UM plano (a MESMA decidir() dos botões da DM; YUI_PLANOS_PAINEL) e entrar ou
    // sair da live do YouTube (o MESMO comando da conversa; YUI_YOUTUBE_LIVE).
    if ((r = p.match(/^\/v1\/admin\/planos\/([0-9a-f]{6,32})\/decisao$/)) && m === 'POST') return admin.decidirPlano(ctx, r[1], await readJson(req));
    if (m === 'POST' && p === '/v1/admin/live/entrar') return admin.entrarNaLive(ctx, await readJson(req));
    if (m === 'POST' && p === '/v1/admin/live/sair') return admin.sairDaLive(ctx);
    // Entrada automática por moderação (plano §13; só o dono): o registro de canais autorizados da live. As mesmas operações das frases da DM e do app.
    if (m === 'GET' && p === '/v1/admin/live/canais') return admin.canaisDaLive(ctx);
    if (m === 'POST' && p === '/v1/admin/live/canais') return admin.registrarCanalDaLive(ctx, await readJson(req));
    if ((r = p.match(/^\/v1\/admin\/live\/canais\/(amigo-[a-z2-9]{16})$/)) && m === 'GET') return admin.mostrarCanalDaLive(ctx, r[1]);
    if ((r = p.match(/^\/v1\/admin\/live\/canais\/(amigo-[a-z2-9]{16})\/revogar$/)) && m === 'POST') return admin.revogarCanalDaLive(ctx, r[1]);
    if ((r = p.match(/^\/v1\/admin\/live\/canais\/(amigo-[a-z2-9]{16})\/perfil$/)) && m === 'POST') return admin.perfilDoCanalDaLive(ctx, r[1], await readJson(req));
    if ((r = p.match(/^\/v1\/admin\/live\/canais\/(amigo-[a-z2-9]{16})$/)) && m === 'DELETE') return admin.apagarCanalDaLive(ctx, r[1]);
    // Lacunas do painel, entrega F, parte 2 (item 14; só o dono, no routeGuard como admin.google_reauth): reautorizar o Google pelo painel
    // (YUI_GOOGLE_REAUTORIZAR_PAINEL). O início devolve só o link; o retorno recebe { endereco } (o endereço colado) e grava o token só no servidor.
    // Correção C2: a chave de confirmação pela DM (aprovar plano e começar a reautorização do Google pedem; a chave chega só pela DM).
    if (m === 'POST' && p === '/v1/admin/confirmacao/pedir') return admin.pedirConfirmacao(ctx, await readJson(req));
    if (m === 'POST' && p === '/v1/admin/google/autorizar/inicio') return admin.googleReautorizarInicio(ctx, await readJson(req));
    if (m === 'POST' && p === '/v1/admin/google/autorizar/retorno') return admin.googleReautorizarRetorno(ctx, await readJson(req));
    // Lacunas do painel, entrega D (só o dono): GTA (lido no bot), listas pessoais, skills e continuidade (só leitura, fora do routeGuard como as outras leituras),
    // e o único apagar desta entrega, o de UM projeto ou decisão (no routeGuard, com confirm: true).
    if (m === 'GET' && p === '/v1/admin/gta') return admin.gta(ctx);
    // Entrega E, parte 2 (item 9 v2; só o dono, no routeGuard como admin.gta_republish): republicar o mais recente de um tipo num servidor, no canal configurado.
    if (m === 'POST' && p === '/v1/admin/gta/republicar') return admin.republicarGta(ctx, await readJson(req));
    if (m === 'GET' && p === '/v1/admin/listas') return admin.listas(ctx);
    if (m === 'GET' && p === '/v1/admin/skills') return admin.skills(ctx);
    if (m === 'GET' && p === '/v1/admin/continuidade') return admin.continuidade(ctx);
    // Fase F (YUI_MEMORIA_V2): a memória estendida do dono e os conflitos pendentes.
    if (m === 'GET' && p === '/v1/admin/memoria-v2') return admin.memoriaV2(ctx);
    if (m === 'GET' && p === '/v1/admin/memoria-v2/conflitos') return admin.memoriaV2Conflitos(ctx);
    if ((r = p.match(/^\/v1\/admin\/memoria-v2\/conflitos\/(\d{1,12})$/)) && m === 'POST') return admin.memoriaV2Resolver(ctx, r[1], await readJson(req));
    if ((r = p.match(/^\/v1\/admin\/memoria-v2\/(\d{1,12})$/)) && m === 'PUT') return admin.memoriaV2Corrigir(ctx, r[1], await readJson(req));
    if ((r = p.match(/^\/v1\/admin\/memoria-v2\/(\d{1,12})$/)) && m === 'DELETE') return admin.memoriaV2Apagar(ctx, r[1], await readJson(req));
    if ((r = p.match(/^\/v1\/admin\/continuidade\/(\d{1,12})$/)) && m === 'DELETE') return admin.removerContinuidade(ctx, r[1], await readJson(req));
    if (m === 'GET' && p === '/v1/admin/morning') return admin.morningPreview(ctx);
    if (m === 'POST' && p === '/v1/admin/morning/send') return admin.morningSend(ctx);

    // Configuração e chaves pelo painel (só o dono): lista fechada de ajustes; o segredo só entra, nunca sai.
    if (m === 'GET' && p === '/v1/admin/config') return admin.config(ctx);
    if (m === 'GET' && p === '/v1/admin/desktop/areas-livres') return admin.desktopAreasLivres(ctx);
    if ((r = p.match(/^\/v1\/admin\/config\/([A-Z0-9_]{3,80})$/)) && m === 'PUT') {
      const body = await readJson(req);
      return admin.configSet(ctx, r[1], body.valor, body.confirm, body.versao);
    }
    if ((r = p.match(/^\/v1\/admin\/config\/([A-Z0-9_]{3,80})$/)) && m === 'DELETE') {
      const body = (await readJson(req)) ?? {};
      return admin.configRemove(ctx, r[1], body.confirm, body.versao);
    }
    if (m === 'GET' && p === '/v1/admin/ai') return admin.ai(ctx);
    if (m === 'POST' && p === '/v1/admin/ai/keys') {
      const body = await readJson(req);
      return admin.aiAddKey(ctx, body.provider, body.key);
    }
    if ((r = p.match(/^\/v1\/admin\/ai\/keys\/([a-z0-9-]+)\/(\d+)$/)) && m === 'DELETE') return admin.aiRemoveKey(ctx, r[1], r[2]);
    if (m === 'PUT' && p === '/v1/admin/ai/cloudflare') {
      const body = await readJson(req);
      return admin.aiCloudflare(ctx, body.accountId);
    }
    if (m === 'PUT' && p === '/v1/admin/ai/ordem') return admin.aiOrdem(ctx, (await readJson(req)) ?? {});
    if ((r = p.match(/^\/v1\/admin\/ai\/providers\/([a-z0-9-]+)$/)) && m === 'POST') {
      const body = await readJson(req);
      return admin.aiSetEnabled(ctx, r[1], body.enabled);
    }
    if (m === 'POST' && p === '/v1/admin/ai/custom') return admin.aiAddCustom(ctx, await readJson(req));
    if ((r = p.match(/^\/v1\/admin\/ai\/custom\/([a-z0-9-]+)\/keys$/)) && m === 'POST') {
      const body = await readJson(req);
      return admin.aiAddCustomKey(ctx, r[1], body.key);
    }
    if ((r = p.match(/^\/v1\/admin\/ai\/custom\/([a-z0-9-]+)\/options$/)) && m === 'POST') return admin.aiCustomOptions(ctx, r[1], await readJson(req));
    if ((r = p.match(/^\/v1\/admin\/ai\/custom\/([a-z0-9-]+)$/)) && m === 'DELETE') return admin.aiRemoveCustom(ctx, r[1]);
    if ((r = p.match(/^\/v1\/admin\/ai\/test\/([a-z0-9-]+)$/)) && m === 'POST') return admin.aiTest(ctx, r[1]);
    if (m === 'POST' && p === '/v1/admin/gateway/reset') return admin.gatewayReset(ctx);

    if ((r = p.match(/^\/v1\/admin\/guilds\/(\d+)\/automod$/)) && m === 'POST') {
      const body = await readJson(req);
      return admin.setAutomod(ctx, r[1], body.mode);
    }
    if (m === 'POST' && p === '/v1/admin/bans') {
      const body = await readJson(req);
      return admin.addBan(ctx, body.type, body.id, body.reason);
    }
    if ((r = p.match(/^\/v1\/admin\/bans\/(user|guild|channel)\/(\d+)$/)) && m === 'DELETE') {
      return admin.removeBan(ctx, r[1], r[2]);
    }
    if ((r = p.match(/^\/v1\/admin\/memory\/users\/(\d+)$/))) {
      if (m === 'GET') return admin.memoryContent(ctx, r[1]);
      if (m === 'DELETE') return admin.memoryForgetUser(ctx, r[1]);
    }
    if ((r = p.match(/^\/v1\/admin\/memory\/users\/(\d+)\/(\d+)$/)) && m === 'DELETE') {
      return admin.memoryForget(ctx, r[1], r[2]);
    }
    if (m === 'POST' && p === '/v1/admin/restart') {
      const body = await readJson(req);
      return admin.restart(ctx, body.confirm === true);
    }
    // Etapa 13: PEDE a nova verificação da rota privada de IA (só o dono, só com `confirm: true`, auditada, com limite de repetição; nunca desbloqueia direto).
    if (m === 'POST' && p === '/v1/admin/ia/rota-privada/verificar') {
      const body = await readJson(req);
      return admin.verificarRotaPrivada(ctx, body.confirm === true);
    }
    if (m === 'POST' && p === '/v1/admin/discord/dm') {
      if (ctx.role !== 'OWNER') return { __status: 403, error: 'Apenas o dono pode usar o painel de administração.' };
      if (!notify || !ownerId) return { __status: 503, error: 'A Yui não está conectada ao Discord para enviar mensagens.' };
      const body = await readJson(req);
      const text = String(body.message ?? '').trim().slice(0, 1500) || 'Teste: esta mensagem foi pedida pelo painel da Yui.';
      const now = Date.now();
      dmHits = dmHits.filter((t) => now - t < DM_LIMIT.windowMs);
      if (dmHits.length >= DM_LIMIT.max) return { __status: 429, error: `Limite de ${DM_LIMIT.max} mensagens a cada ${DM_LIMIT.windowMs / 60000} minutos. Tente mais tarde.` };
      dmHits.push(now);
      try {
        await notify(ownerId, `📣 **Mensagem do painel da Yui**\n\n${text}`);
      } catch (err) {
        audit('admin.discord.dm.fail', ctx, { error: String(err?.message || err).slice(0, 120) });
        return { __status: 502, error: 'Não consegui enviar. Confira se a Yui pode te mandar DM (privacidade do Discord).' };
      }
      audit('admin.discord.dm', ctx, { length: text.length });
      return { ok: true };
    }
    return { __notFound: true };
  }

  const authFails = new Map(); // origem -> horários das tentativas inválidas
  const authFailKey = (req) => {
    const addr = String(req.socket?.remoteAddress ?? '?');
    const fwd = String(req.headers?.['x-forwarded-for'] ?? '').split(',').map((x) => x.trim()).filter(Boolean).pop() ?? ''; // o ÚLTIMO valor é o que o proxy confiável (tailscale serve) acrescentou; o primeiro o cliente forja
    if (ehPedidoPublico(req)) return `pub:${metaDoPedidoPublico(req)?.ip ?? ipDoPedido(req)}`; // porta pública: o IP que o tailscaled pôs (ele SUBSTITUI o X-Forwarded-For); sem ele, o balde "sem-ip". Nunca se mistura com a origem local
    return (addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1') && fwd ? `fwd:${fwd}` : addr; // atrás do tailscale serve a origem real vem no cabeçalho
  };
  const recentFails = (key) => { const now = Date.now(); const l = (authFails.get(key) || []).filter((x) => now - x < AUTH_FAIL.windowMs); authFails.set(key, l); return l; };
  const authBlocked = (key) => recentFails(key).length >= AUTH_FAIL.max;
  const recordAuthFail = (key) => { recentFails(key).push(Date.now()); if (authFails.size > 2000) for (const [k, l] of authFails) if (!l.length) authFails.delete(k); };

  function rateLimited(userId, bucket) {
    const now = Date.now();
    const key = `${userId}:${bucket}`;
    const list = (hits.get(key) || []).filter((t) => now - t < RATE_LIMIT.windowMs);
    list.push(now);
    hits.set(key, list);
    return list.length > RATE_LIMIT[bucket];
  }

  // ── Yui Desktop v1: aparelho e token (contrato DESKTOP_API_V1.md, seção 1) ──
  const apl = () => { aparelhos ??= aparelhosDoDesktop(); return aparelhos; };
  // C2 opção (c): YUI_DESKTOP_APARELHO_GUARDA (off | ativo; padrão off). Lida do ambiente a cada pedido; como a chave fica sempre no .env (nunca no cofre do painel), muda só ao reiniciar a Yui.
  const guardaPorAparelhoLigado = () => String(process.env.YUI_DESKTOP_APARELHO_GUARDA ?? 'off').trim().toLowerCase() === 'ativo';
  const erroDoDesktop = (res, status, code, extra = {}) => send(res, status, { error: { code, message: MENSAGENS_DESKTOP[code] ?? code }, ...extra });

  /**
   * Rotas /v1/desktop/* que NÃO são do guarda (autorizar, autorizacao) nem do dono (aparelhos): parear, token (a renovação), sair e as de chat/telas (S2).
   * Roda ANTES da autenticação comum: o token de aparelho (ydk_a_) nunca passa por ela. Sempre responde.
   */
  async function rotaDoAparelho(req, res, url, route, bruto) {
    const chave = authFailKey(req);
    const p = url.pathname;
    const local = isLocalRequest(req);
    const anonimo = () => buildContext({ platform: 'api', userId: 'desktop-anonimo', isDM: true });
    const barradaPelaPolitica = (ctx) => {
      const b = guardRoute({ ctx, method: req.method, pathname: p, local });
      if (!b) return false;
      send(res, b.status, { error: { code: 'politica-negada', message: String(b.body?.error ?? 'Não permitido pela política de segurança.') } });
      return true;
    };
    const corpo = async () => {
      try { return { ok: true, valor: await readJson(req) }; } catch (err) {
        send(res, err?.status === 413 ? 413 : 400, erroDesktop(400, 'entrada-invalida', MENSAGENS_DESKTOP['entrada-invalida']).body);
        return { ok: false };
      }
    };
    const responder = (r) => {
      if (r.falhou) recordAuthFail(chave);
      if (r.retryAfter) res.setHeader('Retry-After', String(r.retryAfter));
      send(res, r.status, r.body);
    };

    // Pareamento: sem autenticação, com freio por origem (5 por hora, dentro do serviço).
    if (route === 'POST /v1/desktop/parear') {
      if (barradaPelaPolitica(anonimo())) return;
      if (!/^application\/json\s*(?:;|$)/i.test(String(req.headers['content-type'] ?? ''))) return erroDoDesktop(res, 415, 'entrada-invalida'); // sem Content-Type JSON uma página web dispararia o pedido sem preflight
      const c = await corpo();
      if (c.ok) responder(await apl().pedirPareamento({ corpo: c.valor, origem: chave, via: ehPedidoPublico(req) ? 'publico' : null, chaveImpressao: metaDoPedidoPublico(req)?.impressao ?? null }));
      return;
    }
    const idDoPedido = /^GET \/v1\/desktop\/parear\/([^/]{1,64})$/.exec(route)?.[1] ?? null;
    if (idDoPedido) {
      if (authBlocked(chave)) return erroDoDesktop(res, 429, 'muitas-requisicoes');
      return responder(apl().consultarPareamento({ id: idDoPedido, segredo: String(req.headers['x-yui-segredo'] ?? '') }));
    }
    // Renovação: o token de renovação é a credencial (gira a cada uso; reuso revoga o aparelho).
    if (route === 'POST /v1/desktop/token') {
      if (authBlocked(chave)) return erroDoDesktop(res, 429, 'muitas-requisicoes');
      if (barradaPelaPolitica(anonimo())) return;
      const c = await corpo();
      if (c.ok) responder(await apl().renovar({ renovacao: c.valor?.renovacao }));
      return;
    }
    // Daqui para a frente a rota exige o token de ACESSO do aparelho.
    if (authBlocked(chave)) return erroDoDesktop(res, 429, 'muitas-requisicoes');
    if (!bruto) { recordAuthFail(chave); return erroDoDesktop(res, 401, 'aparelho-nao-autorizado'); }
    if (!bruto.startsWith(PREFIXO_ACESSO)) { auditarNegadaComFreio({ userId: 'desktop-aparelho' }, 'desktop.escopo', 403); return erroDoDesktop(res, 403, 'escopo-negado'); }
    const auth = apl().autenticarAparelho(req);
    if (!auth.ok) { recordAuthFail(chave); return erroDoDesktop(res, 401, 'aparelho-nao-autorizado'); }
    const dono = buildContext({ platform: 'desktop', userId: auth.principal.userId, isDM: true });
    if (dono.role !== 'OWNER') return erroDoDesktop(res, 401, 'aparelho-nao-autorizado');
    // O ctx do aparelho: o dono, com canal e principal definidos AQUI pelo servidor (nada do corpo decide quem é a pessoa nem o canal).
    // `plataformaDoAparelho` (android, ios, windows...): vem do cadastro do aparelho; só serve para marcar a origem das conversas (desktop ou celular)
    const ctx = Object.freeze({ ...dono, principal: Object.freeze({ ...auth.principal }), canal: 'desktop:owner', plataformaDoAparelho: String(auth.aparelho?.plataforma ?? '').slice(0, 20), ...(ehPedidoPublico(req) ? { via: 'publico' } : {}) });
    const doPainel = ehRotaDoPainel(p);
    if (doPainel ? rateLimited(`desktop-painel:${auth.principal.aparelhoId}`, 'painel') : rateLimited(`desktop:${auth.principal.aparelhoId}`, 'other')) return erroDoDesktop(res, 429, 'muitas-requisicoes');
    if (barradaPelaPolitica(ctx)) return;

    // Fase D0: a porta do app para o painel. Lista FECHADA (core/desktop/painelApi.js); a rota original executa de verdade, pelo MESMO despacho (atender), com o ctx do dono.
    if (doPainel) {
      const r = resolverRotaDoPainel(req.method, req.url);
      if (!r.ok) return erroDoDesktop(res, r.status, r.codigo);
      res.on('finish', () => { try { audit('desktop.painel', ctx, { metodo: req.method, rota: r.padrao, status: res.statusCode, ...(ctx.via ? { via: ctx.via } : {}) }); } catch { /* a auditoria nunca muda a resposta */ } });
      req.url = `${r.caminho}${r.busca}`; // o despacho abaixo lê o caminho de req.url (o original, /v1/<resto>)
      // A sessão da confirmação pela DM é o APARELHO (o token de acesso gira a cada 15 min; a chave pedida num token ainda vale no seguinte).
      marcarSessao(ctx, `desktop-aparelho:${auth.principal.aparelhoId}`);
      return await atender(req, res, { ctx, session: { userId: ctx.userId, via: 'aparelho' } });
    }

    if (route === 'POST /v1/desktop/sair') {
      apl().sair(auth.principal.aparelhoId);
      return send(res, 200, { ok: true });
    }
    // S2: despachar as rotas de chat e telas aqui (já autenticado com token de aparelho; `ctx.principal` e `ctx.canal` vêm do servidor).
    // Devolva true se tratou (a resposta já foi escrita). `send(res, status, corpo)` e `readJson(req)` seguem no escopo; erros no formato { error: { code, message } }.
    if (rotasDoDesktop) { if (await rotasDoDesktop({ req, res, url, route, ctx, send, readJson })) return; }
    else if (ehRotaDesktopS2(p) && await despacharRotaDesktop({ route, req, res, url, ctx, deps: { admin, selecionarPerfil, ligado: () => desktop.ligado(), limiteDeIA: (c) => rateLimited(c.userId, 'ai') } })) return;
    return erroDoDesktop(res, 404, 'rota-nao-encontrada');
  }

  /**
   * O despacho de TODA rota. `reentrada` ({ ctx, session }) só vem da porta do painel do app (/v1/desktop/painel/*): o aparelho já foi autenticado (ctx do dono) e o
   * pedido já foi reescrito para a rota original (`req.url`); aí o CORS, a autenticação e o limite geral não rodam de novo, e todo o resto (guarda de rotas, políticas,
   * confirmações, handlers, auditoria) é exatamente o da rota original.
   */
  const atender = async (req, res, reentrada = null) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const route = `${req.method} ${url.pathname}`;

      // CORS (apps web). A pré-verificação OPTIONS não leva token, então é
      // respondida antes da autenticação; origens fora da allowlist não recebem cabeçalhos.
      const corsOk = reentrada ? true : applyCors(req, res, corsOrigins);
      if (!reentrada && req.method === 'OPTIONS') {
        res.writeHead(corsOk ? 204 : 403);
        return res.end();
      }

      if (route === 'GET /v1/health') {
        let extra = {};
        try { extra = typeof health === 'function' ? (health() || {}) : {}; } catch { extra = {}; }
        // avisosDeConfiguracao (segunda revisão da Liz, §12): erros de configuração dos limites de tokens (ex.: AI_MAX_TOKENS inválido), só o
        // nome da variável, o problema e o que vale no lugar. O padrão que vale não esconde o erro.
        let avisosDeConfiguracao = [];
        try { avisosDeConfiguracao = diagnosticoDosLimites(); } catch { avisosDeConfiguracao = []; }
        return send(res, 200, { ok: true, memory: isMemoryEnabled(), readOnly: isReadOnlyMode(), backends: ai.listBackends(), uptimeSeconds: Math.round(process.uptime()), avisosDeConfiguracao, ...extra });
      }

      // ── Prova de identidade do servidor (pública, sem token): assina o desafio do app com a chave privada Ed25519 do servidor (identidade.js) ──
      if (url.pathname === '/v1/identidade') {
        const r = identidade.responder({ method: req.method, searchParams: url.searchParams, origem: authFailKey(req) });
        if (r.retryAfter) res.setHeader('Retry-After', String(r.retryAfter));
        return send(res, r.status, r.body);
      }

      // ── Link curto de vídeo/áudio/foto do BDS Server: o próprio código do link é a credencial (10 min, um só caminho) ──
      if (req.method === 'GET' && url.pathname.startsWith('/v1/bds/get/')) {
        const link = bds.resolveLink(url.pathname.slice('/v1/bds/get/'.length));
        if (!link) return send(res, 404, { error: 'link expirado ou inválido' });
        try { await pipeBdsDownload(req, res, link); } catch (err) {
          if (err instanceof BdsProxyError) { if (!res.headersSent) send(res, err.status, { error: err.message }); else res.destroy(); return; }
          throw err;
        }
        return;
      }

      // ── Link curto da imagem do chat (lacunas do painel, item 11): o mesmo molde do link do BDS, o código é a credencial e vale o mesmo prazo curto ──
      // Os bytes ficam na memória do processo (src/core/imagemDoApp.js); nenhum caminho de arquivo do servidor entra no link nem na resposta.
      const img = req.method === 'GET' ? url.pathname.match(IMAGEM_RE) : null;
      if (img || (req.method === 'GET' && url.pathname.startsWith('/v1/imagem/'))) {
        const achada = img ? imagensDoApp().resolver(img[1]) : null;
        if (!achada) return send(res, 404, { error: 'link expirado ou inválido' });
        res.writeHead(200, {
          'Content-Type': achada.tipo,
          'Content-Length': achada.buffer.length,
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
          'Content-Disposition': 'inline; filename="imagem-yui"',
        });
        return res.end(achada.buffer);
      }

      // ── A página do QR code do WhatsApp: o código do link é a credencial (5 min, só na RAM). Com YUI_WHATSAPP off a rota não existe ──
      // O caminho leva o código: não vai para log nem para auditoria. Pela porta pública não passa.
      if (req.method === 'GET' && url.pathname.startsWith('/v1/whatsapp/qr/') && !ehPedidoPublico(req)
        && ['leitura', 'ativo'].includes(String(process.env.YUI_WHATSAPP ?? '').trim().toLowerCase())) {
        const porta = (await import('../whatsapp/porta.js')).portaDoWhatsApp();
        if (porta?.responderQr) {
          const pagina = await porta.responderQr(url.pathname.slice('/v1/whatsapp/qr/'.length));
          res.writeHead(pagina.status, {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            'Referrer-Policy': 'no-referrer',
            'X-Frame-Options': 'DENY',
            'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
          });
          return res.end(pagina.corpo);
        }
      }

      // ── Login por usuário e senha (públicas) ──
      if (route === 'GET /v1/auth/status') {
        return send(res, 200, { passwordLogin: panel.enabled, discordKey: discordKeyEnabled });
      }

      // ── Chave de uso único enviada por DM no Discord (só para o dono) ──
      if (route === 'POST /v1/auth/discord/request') {
        if (!discordKeyEnabled) return send(res, 503, { error: 'O envio de chave pelo Discord não está disponível neste servidor.' });
        const wait = requestLimiter.lockedForSeconds();
        if (wait > 0) {
          res.setHeader('Retry-After', String(wait));
          return send(res, 429, { error: `Muitos pedidos de chave. Tente de novo em ${Math.ceil(wait / 60)} min.`, retryAfter: wait });
        }
        requestLimiter.fail(); // todo pedido conta, mesmo os que dão certo
        const issued = pairing.issue();
        const minutes = Math.max(1, Math.round(issued.expiresInSeconds / 60));
        const text = [
          '🔐 **Chave de acesso da Yui**',
          '',
          `\`${issued.code}\``,
          '',
          `Digite no app para entrar. Vale por **${minutes} minutos** e só pode ser usada **uma vez**.`,
          'Se não foi você que pediu, ignore esta mensagem: sem a chave ninguém entra.',
        ].join('\n');
        try {
          await notify(ownerId, text);
        } catch (err) {
          pairing.revoke(); // não deixa uma chave que o dono nunca recebeu
          audit('auth.discord.request.fail', null, { error: String(err?.message || err).slice(0, 120) });
          return send(res, 502, { error: 'Não consegui enviar a mensagem no Discord. Confira se a Yui pode te mandar DM.' });
        }
        audit('auth.discord.request', null, {});
        // A chave NUNCA volta na resposta: só chega pelo Discord.
        return send(res, 200, { ok: true, expiresInSeconds: issued.expiresInSeconds });
      }

      if (route === 'POST /v1/auth/discord/verify') {
        if (!discordKeyEnabled) return send(res, 503, { error: 'O envio de chave pelo Discord não está disponível neste servidor.' });
        const wait = codeLimiter.lockedForSeconds();
        if (wait > 0) {
          res.setHeader('Retry-After', String(wait));
          return send(res, 429, { error: `Muitas tentativas. Tente de novo em ${Math.ceil(wait / 60)} min.`, retryAfter: wait });
        }
        const body = await readJson(req);
        if (!pairing.verify(String(body.code ?? '').slice(0, 64))) {
          codeLimiter.fail();
          if (codeLimiter.lockedForSeconds() > 0) alertOwner('lock-key', 'Chaves por DM bloqueadas', 'Muitas chaves erradas seguidas. A verificação ficou travada por 15 minutos. Se não foi você, fique atento.', { level: 'error' });
          audit('auth.discord.verify.fail', null, { failures: codeLimiter.count() });
          await sleep(loginDelayMs);
          return send(res, 401, { error: 'Chave inválida ou expirada. Peça outra.' });
        }
        codeLimiter.reset();
        const sess = sessions.create(ownerId);
        audit('auth.discord.verify.ok', { userId: ownerId, platform: 'api' }, {});
        return send(res, 200, { token: sess.token, expiresAt: sess.expiresAt, userId: ownerId });
      }

      if (route === 'POST /v1/auth/login') {
        if (!panel.enabled) return send(res, 503, { error: 'Login por senha não está configurado neste servidor.' });
        const wait = limiter.lockedForSeconds();
        if (wait > 0) {
          res.setHeader('Retry-After', String(wait));
          return send(res, 429, { error: `Muitas tentativas. Tente de novo em ${Math.ceil(wait / 60)} min.`, retryAfter: wait });
        }
        const body = await readJson(req);
        const user = String(body.user ?? '').slice(0, 200);
        const password = String(body.password ?? '').slice(0, 200);
        if (!panel.check(user, password)) {
          limiter.fail();
          audit('auth.login.fail', null, { failures: limiter.count() });
          if (limiter.lockedForSeconds() > 0) alertOwner('lock-login', 'Login do painel bloqueado', 'Houve várias tentativas de senha erradas seguidas. O login ficou travado por 15 minutos. Se não foi você, vale trocar a senha.', { level: 'error' });
          await sleep(loginDelayMs);
          return send(res, 401, { error: 'Usuário ou senha inválidos.' });
        }
        limiter.reset();
        const s = sessions.create(panel.userId);
        audit('auth.login.ok', { userId: panel.userId, platform: 'api' }, {});
        return send(res, 200, { token: s.token, expiresAt: s.expiresAt, userId: panel.userId });
      }

      // Yui Desktop v1: tudo em /v1/desktop/* só existe com YUI_DESKTOP=ativo (404 antes mesmo da autenticação). O token de APARELHO (ydk_a_) só vale
      // em /v1/desktop/* (menos autorizar e autorizacao, que seguem com o token do guarda, e aparelhos, que é do dono): fora disso, 403 escopo-negado.
      const ehDoDesktop = url.pathname.startsWith('/v1/desktop/');
      const ehDoGuarda = route === 'POST /v1/desktop/autorizar' || url.pathname.startsWith('/v1/desktop/autorizacao/');
      const ehDoDono = /^\/v1\/desktop\/aparelhos(\/[^/]{1,64})?$/.test(url.pathname);
      const bearerBruto = bearerOf(req);
      const idDaAutorizacao = /^GET \/v1\/desktop\/autorizacao\/([0-9a-f-]{36})$/i.exec(route)?.[1] ?? null;
      let session; let ctx;
      if (reentrada) ({ ctx, session } = reentrada);
      else {
        // Porta pública: o guarda (autorizar, autorizacao) e o dono (aparelhos) usam o token da API e NÃO existem por ela.
        if (ehPedidoPublico(req) && (ehDoGuarda || ehDoDono || !ehDoDesktop)) return send(res, 404, { error: { code: 'rota-inexistente' } });
        if (ehDoDesktop && !desktop.ligado()) return ehDoGuarda ? send(res, 404, { error: 'rota não encontrada' }) : erroDoDesktop(res, 404, 'desktop-desligado');
        // C2 opção (c): com YUI_DESKTOP_APARELHO_GUARDA=ativo, o token de ACESSO do aparelho (ydk_a_) vale também nas duas rotas do guarda (autorizar e autorizacao/<id>).
        // Desligada (padrão), nada muda: o token de aparelho no guarda segue 403 escopo-negado. Só o de acesso entra aqui (o de renovação, ydk_r_, cai na autenticação comum e dá 401).
        const guardaPorAparelho = ehDoGuarda && bearerBruto?.startsWith(PREFIXO_ACESSO) && guardaPorAparelhoLigado();
        if (bearerBruto?.startsWith(PREFIXO_ACESSO) && (!ehDoDesktop || ehDoDono || (ehDoGuarda && !guardaPorAparelho))) {
          auditarNegadaComFreio({ userId: 'desktop-aparelho' }, 'desktop.escopo', 403);
          return erroDoDesktop(res, 403, 'escopo-negado');
        }
        if (ehDoDesktop && !ehDoGuarda && !ehDoDono) return await rotaDoAparelho(req, res, url, route, bearerBruto);

        // Yui Desktop (PoC): desligado (YUI_DESKTOP=off, padrão), a rota nem existe (404), antes mesmo da autenticação.
        if ((route === 'POST /v1/desktop/autorizar' || idDaAutorizacao || route.startsWith('GET /v1/desktop/autorizacao/')) && !desktop.ligado()) return send(res, 404, { error: 'rota não encontrada' });

        // Freio contra adivinhação de token: muitas tentativas inválidas da mesma origem travam a origem por um tempo.
        const failKey = authFailKey(req);
        if (authBlocked(failKey)) return send(res, 429, { error: 'muitas tentativas inválidas; aguarde alguns minutos' });
        if (guardaPorAparelho) {
          // O mesmo caminho do aparelho (autenticarAparelho): token inválido, vencido ou de aparelho revogado = 401 e conta no freio; principal que não é o dono = 401.
          const auth = apl().autenticarAparelho(req);
          if (!auth.ok) { recordAuthFail(failKey); return send(res, 401, { error: 'não autorizado' }); }
          const dono = buildContext({ platform: 'desktop', userId: auth.principal.userId, isDM: true });
          if (dono.role !== 'OWNER') { recordAuthFail(failKey); return send(res, 401, { error: 'não autorizado' }); }
          // O ctx montado como no rotaDoAparelho: quem é a pessoa, o aparelho e o canal vêm do servidor (nada do corpo decide).
          ctx = Object.freeze({ ...dono, principal: Object.freeze({ ...auth.principal }), canal: 'desktop:owner', plataformaDoAparelho: String(auth.aparelho?.plataforma ?? '').slice(0, 20) });
          session = { userId: ctx.userId, via: 'aparelho' };
          // Limite por aparelho, num balde só do guarda (a consulta do "ask" é repetida e não pode roubar a cota do chat do app).
          if (rateLimited(`desktop-guarda:${auth.principal.aparelhoId}`, 'other')) return send(res, 429, { error: 'muitas requisições' });
          // A sessão é o APARELHO (o token de acesso gira a cada 15 min; o aparelhoId é o mesmo).
          marcarSessao(ctx, `desktop-aparelho:${auth.principal.aparelhoId}`);
        } else {
          session = authenticate(req, tokens, sessions);
          if (!session) { recordAuthFail(failKey); return send(res, 401, { error: 'não autorizado' }); }
          if (rateLimited(session.userId, AI_ROUTES.has(route) ? 'ai' : 'other')) return send(res, 429, { error: 'muitas requisições' });

          ctx = buildContext({ platform: 'api', userId: session.userId, isDM: true });
          if (ctx.role === 'BLOCKED') return send(res, 403, { error: 'acesso negado' });
          // Correção C2: a sessão deste pedido (só um resumo do Bearer), para a chave de confirmação pela DM valer só na sessão que a pediu.
          marcarSessao(ctx, bearerOf(req));
        }
      }

      // Motor de políticas nas rotas que mudam estado: em observe só registra; em enforce nega/exige aprovação local.
      const blocked = guardRoute({ ctx, method: req.method, pathname: url.pathname, local: isLocalRequest(req) });
      if (blocked) return send(res, blocked.status, blocked.body);
      // B2.6: o mesmo RequestContext da fachada única, em SOMBRA (YUI_FACHADA; padrão off = nada é chamado). Agendado fora da resposta; nunca executa.
      emSombra(() => doPedidoDaApi(ctx, { method: req.method, pathname: url.pathname, local: isLocalRequest(req), cliente: req.headers['x-yui-cliente'] }));

      if (route === 'POST /v1/auth/logout') {
        try { confirmacoesDoPainel().esquecerSessao(sessaoDe(ctx)); } catch { /* sair nunca falha por causa das chaves */ }
        const revoked = session.via === 'session' ? sessions.revoke(bearerOf(req)) : false;
        audit('auth.logout', ctx, { revoked });
        return send(res, 200, { ok: true, revoked });
      }

      // Yui Desktop (PoC): o PI pede, a Yui decide (allow | ask | deny). Só o dono; qualquer falha = deny. Nada é executado aqui.
      if (route === 'POST /v1/desktop/autorizar') {
        if (ctx.role !== 'OWNER') {
          auditarNegadaComFreio(ctx, 'desktop.autorizar', 403);
          return send(res, 403, { decisao: 'deny', motivo: 'só o dono usa o Yui Desktop' });
        }
        let body;
        try { body = await readJson(req); } catch { return send(res, 400, { decisao: 'deny', motivo: 'corpo inválido' }); }
        return send(res, 200, desktop.autorizar(ctx, body));
      }
      // Yui Desktop: o yui-guard consulta a autorização do "ask" (pendente | aprovada | negada | expirada | usada). Só o dono; não consome nada.
      if (idDaAutorizacao) {
        if (ctx.role !== 'OWNER') {
          auditarNegadaComFreio(ctx, 'desktop.autorizacao', 403);
          return send(res, 403, { estado: 'negada', motivo: 'só o dono usa o Yui Desktop' });
        }
        const e = desktop.consultarAutorizacao?.(ctx, idDaAutorizacao);
        return e ? send(res, 200, { id: e.id, estado: e.estado, expiraEm: e.expiraEm }) : send(res, 404, { estado: 'inexistente' });
      }

      // Yui Desktop v1: os aparelhos do dono (a sessão do painel ou o token estático do dono; o token de aparelho nem chega aqui).
      if (ehDoDono) {
        if (ctx.role !== 'OWNER') {
          auditarNegadaComFreio(ctx, 'desktop.aparelhos', 403);
          return erroDoDesktop(res, 403, 'escopo-negado');
        }
        if (route === 'GET /v1/desktop/aparelhos') return send(res, 200, apl().listar());
        const idDoAparelho = /^DELETE \/v1\/desktop\/aparelhos\/([^/]{1,64})$/.exec(route)?.[1] ?? null;
        if (idDoAparelho) {
          if (!apl().listar().some((a) => a.id === idDoAparelho)) return send(res, 404, { error: { code: 'aparelho-nao-encontrado', message: 'Não achei esse aparelho.' } });
          apl().revogar(idDoAparelho, 'dono');
          return send(res, 200, { ok: true, id: idDoAparelho });
        }
        return erroDoDesktop(res, 404, 'rota-nao-encontrada');
      }

      if (route === 'GET /v1/me') {
        return send(res, 200, { userId: ctx.userId, role: ctx.role, memoryScope: ctx.memoryScope, auth: session.via });
      }

      // Painel v2, etapa 4: o resumo leve da Central (só o dono; sem IA; a ação `painel.resumo` da matriz passa pelo routeGuard acima).
      if (route === 'GET /v1/painel/resumo') {
        if (ctx.role !== 'OWNER') {
          auditarNegadaComFreio(ctx, 'painel.resumo', 403);
          return send(res, 403, { error: 'somente o dono' });
        }
        return send(res, 200, await resumoSvc.resumo(ctx));
      }

      // ── Fase H: fila offline do app (YUI_SYNC_OFFLINE; padrão off = a rota não existe: 404) ──
      if (route === 'POST /v1/sync/acoes') {
        if (modoSyncOffline() !== 'ativo') return send(res, 404, { error: 'rota não encontrada', sync: 'desligado' });
        if (ctx.role !== 'OWNER') return send(res, 403, { error: 'só o dono' });
        const body = await readJson(req);
        const motor = syncOffline ?? (await import('../sync/syncOffline.js')).syncOfflinePadrao();
        try {
          const r = await motor.aplicar({ userId: ctx.userId, papel: ctx.role, cliente: req.headers['x-yui-cliente'] === 'desktop' ? 'desktop' : 'android' }, body?.acoes);
          audit('api.sync.acoes', ctx, { recebidas: Array.isArray(body?.acoes) ? body.acoes.length : 0, aplicadas: r.aplicadas.length, naoAplicadas: r.naoAplicadas.length });
          return send(res, 200, r);
        } catch (err) {
          if (err?.status) return send(res, err.status, { error: String(err.message) });
          throw err;
        }
      }

      // ── Arquivos do BDS Server pelo painel (só o dono; fluxo direto, sem limite de 64 KB do corpo JSON) ──
      if (await bdsRoute(req, res, url, ctx)) return;

      // ── Painel de administração (só o dono) ──
      // Correção C6 do parecer da Liz: a tentativa NEGADA de uma ação do painel que muda algo (as rotas do routeGuard) também vai para a auditoria, com a
      // ação e o código HTTP: nunca a mensagem, o corpo nem os argumentos. As concluídas já são auditadas por cada ação; os bloqueios da política, pelo routeGuard.
      const acaoDaRota = actionForRoute(req.method, url.pathname);
      const auditarNegada = (status) => {
        if (!acaoDaRota || !(status >= 400 && status < 500)) return;
        auditarNegadaComFreio(ctx, acaoDaRota, status);
      };
      let adminResult;
      try {
        adminResult = await adminRoute(req, url, ctx);
      } catch (err) {
        if (!(err?.status === 429 && err?.message === TEXTO_PEDIDO_REPETIDO)) auditarNegada(err?.status); // o freio de repetição já registrou o dele
        throw err;
      }
      if (adminResult !== undefined) {
        if (adminResult && adminResult.__notFound) return send(res, 404, { error: 'rota não encontrada' });
        if (adminResult && adminResult.__status) {
          auditarNegada(adminResult.__status);
          return send(res, adminResult.__status, { error: adminResult.error });
        }
        return send(res, 200, adminResult);
      }

      if (route === 'POST /v1/chat') {
        const body = await readJson(req);
        const message = String(body.message ?? '').trim();
        if (!message) return send(res, 400, { error: 'message obrigatória' });
        if (message.length > MAX_MESSAGE) return send(res, 400, { error: `message excede ${MAX_MESSAGE} caracteres` });

        // Pré-rotas por código (chaves próprias, desligadas por padrão): não entram no histórico, no fio nem na captura de memória.
        const pre = await preRota(ctx, message, isLocalRequest(req) ? 'LOCAL_PC' : 'REMOTE');
        if (pre) return send(res, 200, { type: 'reply', reply: pre.reply, memoryScope: ctx.memoryScope, ...camposDaImagem(pre) });

        // Fase 2: com a chave ligada, o dono conversa no app sobre o mesmo fio da DM (senão, o histórico em RAM de sempre).
        const fio = await fioCompartilhado(ctx);
        const history = fio ? fio.ler() : (histories.get(ctx.userId) || []);
        const memoryBlock = buildMemoryBlock(ctx, message);
        // Pesquisa na web do app (mesmo agente da fila; o app é conversa PRIVADA e vale o YUI_PRIVATE_SEARCH): ver chatTurn no AI Manager.
        // Perfil de IA (etapa 10): `{}` sem seletor ou sem perfil configurado (a chamada fica idêntica à de antes); com o perfil privado fechado a pessoa lê a mensagem curta.
        let turn;
        try {
          turn = await ai.chatTurn({ prompt: message, history: [...history], ctx, memoryBlock, text: message, ...perfilDoApp(selecionarPerfil, { ctx, texto: message, history }) });
        } catch (err) {
          if (err?.code !== 'PERFIL_FECHADO') throw err;
          audit('api.chat', ctx, { chars: message.length, perfilFechado: true });
          return send(res, 200, { reply: String(err.mensagemCurta ?? ''), memoryScope: ctx.memoryScope });
        }
        const reply = turn.text;

        // Resposta de pesquisa vai ao histórico em RAM como uma linha neutra (nunca o texto derivado da web).
        history.push({ role: 'user', content: message.slice(0, 500) }, { role: 'assistant', content: String(turn.historyLine ?? reply).slice(0, 800) });
        histories.set(ctx.userId, history.slice(-MAX_HISTORY_TURNS * 2));
        if (fio && !turn.researched) fio.gravar(message, reply); // turno que pesquisou nunca entra no fio
        captureFromUserText(ctx, message);
        audit('api.chat', ctx, { chars: message.length, ...(turn.researched ? { research: turn.kind } : {}) });
        return send(res, 200, { reply, memoryScope: ctx.memoryScope });
      }

      if (route === 'POST /v1/agent') {
        const body = await readJson(req);
        const message = String(body.message ?? '').trim();
        if (!message) return send(res, 400, { error: 'message obrigatória' });
        if (message.length > MAX_MESSAGE) return send(res, 400, { error: `message excede ${MAX_MESSAGE} caracteres` });

        // A imagem gerada pela pré-rota volta como resultado de ferramenta (o app mostra a imagem e o selo); o resto, como conversa.
        const pre = await preRota(ctx, message, isLocalRequest(req) ? 'LOCAL_PC' : 'REMOTE');
        if (pre) return send(res, 200, { type: pre.imagem ? 'tool_result' : 'reply', reply: pre.reply, ...camposDaImagem(pre) });

        // Fase 2: com a chave ligada, o dono conversa no app sobre o mesmo fio da DM (senão, o histórico em RAM de sempre).
        const fio = await fioCompartilhado(ctx);
        const history = fio ? fio.ler() : (histories.get(ctx.userId) || []);
        const memoryBlock = buildMemoryBlock(ctx, message);
        // É esta a rota que o app usa. Pesquisa na web (mesmo agente da fila, conversa PRIVADA): a pré-rota responde sem consultar o agente de
        // ferramentas; uma resposta de conversa que só PROMETE pesquisar passa pela guarda de promessa. Ação de ferramenta nunca é mexida.
        let out;
        let historyLine = null;
        let pesquisou = false;
        // Perfil de IA (etapa 10): o mesmo seletor do cérebro; `{}` sem seletor ou sem perfil configurado (nenhum campo novo na chamada de IA).
        const campoPerfil = perfilDoApp(selecionarPerfil, { ctx, texto: message, history });
        const routed = await ai.appResearchRoute({ ctx, text: message });
        if (routed.handled) {
          out = { type: 'reply', reply: routed.text };
          historyLine = routed.historyLine;
          pesquisou = true;
        } else {
          try {
            out = await runAgent(ctx, message, { history: [...history], memoryBlock, origin: isLocalRequest(req) ? 'LOCAL_PC' : 'REMOTE', ...campoPerfil });
          } catch (err) {
            // A rota privada fechada: nada foi enviado a nenhum provedor; a pessoa lê a mensagem curta (sem histórico, sem erro interno).
            if (err?.code !== 'PERFIL_FECHADO') throw err;
            audit('api.agent', ctx, { chars: message.length, perfilFechado: true });
            return send(res, 200, { type: 'reply', reply: String(err.mensagemCurta ?? '') });
          }
          if (out?.type === 'reply') {
            const reviewed = await ai.appReviewReply({ ctx, text: message, reply: out.reply, history: [...history], memoryBlock, ...campoPerfil });
            out = { ...out, reply: reviewed.text };
            historyLine = reviewed.historyLine;
            if (reviewed.researched) pesquisou = true;
          }
        }

        history.push({ role: 'user', content: message.slice(0, 500) }, { role: 'assistant', content: String(historyLine ?? out.reply).slice(0, 800) });
        histories.set(ctx.userId, history.slice(-MAX_HISTORY_TURNS * 2));
        // só conversa vai ao fio: ação de ferramenta, pedido de aprovação e turno que pesquisou ficam de fora
        if (fio && !pesquisou && out?.type === 'reply') fio.gravar(message, out.reply);
        captureFromUserText(ctx, message);
        return send(res, 200, out);
      }

      if (route === 'POST /v1/agent/confirm') {
        const body = await readJson(req);
        if (!body.id) return send(res, 400, { error: 'id obrigatório' });
        return send(res, 200, await resolvePending(ctx, body.id, body.approve !== false));
      }

      if (route === 'GET /v1/memory') {
        if (!isMemoryEnabled()) return send(res, 503, { error: 'memória desativada' });
        return send(res, 200, { scope: ctx.memoryScope, memories: memory.listMemories(ctx, { limit: 100 }), permanent: memory.isPermanent(), retentionDays: memory.isPermanent() ? null : Number(memory.retentionDays()) || null });
      }

      if (route === 'POST /v1/memory') {
        if (!isMemoryEnabled()) return send(res, 503, { error: 'memória desativada' });
        const body = await readJson(req);
        if (ehCredencial(body.content)) return send(res, 422, { error: AVISO_CREDENCIAL, code: 'credencial' });
        memory.remember(ctx, {
          type: body.type || 'note',
          content: body.content,
          tags: body.tags || [],
          importance: body.importance || 3,
          source: 'api',
          origem: 'dono_disse',
          pedidoExplicito: true,
        });
        return send(res, 201, { ok: true, scope: ctx.memoryScope });
      }

      const del = url.pathname.match(/^\/v1\/memory\/(\d+)$/);
      if (req.method === 'DELETE' && del) {
        if (!isMemoryEnabled()) return send(res, 503, { error: 'memória desativada' });
        return send(res, 200, { ok: memory.forget(ctx, Number(del[1])) });
      }

      if (route === 'DELETE /v1/memory') {
        // Com a memória desligada as lembranças não são tocadas (503), mas as falas recentes e o registro de uso saem mesmo assim.
        const ligada = isMemoryEnabled();
        const removed = ligada ? memory.forgetAll(ctx) : 0;
        // Apagar tudo vale também para as falas recentes: o histórico em RAM do app e o contexto por horas desta pessoa.
        histories.delete(ctx.userId);
        descartarContinuidade(ctx.userId);
        descartarAprendizado(ctx.userId);
        aoApagarMemoria?.(ctx.userId);
        await forgetUserContext(ctx.userId);
        // E as entradas desta pessoa no registro de uso (historico.txt).
        let historico = null;
        try { historico = await apagarDoHistorico(ctx.userId); } catch (err) { logger.warn(`[API] não consegui apagar o registro de uso: ${err.code || err.message}`); }
        if (!ligada) return send(res, 503, { error: 'memória desativada', historico });
        return send(res, 200, { removed, historico });
      }

      return send(res, 404, { error: 'rota não encontrada' });
    } catch (err) {
      if (err?.aborted) return; // o cliente fechou a conexão no meio do envio: não há a quem responder
      // Cliente que não reaproveita a conexão (HTTP/1.0 ou "Connection: close"): o servidor fecha o socket
      // logo depois da resposta, e fechar com o corpo ainda a caminho vira ECONNRESET. Então esse cliente só
      // recebe a resposta depois que o corpo foi descartado; com keep-alive a resposta sai já.
      if (err?.bodyDrained && !res.shouldKeepAlive) await err.bodyDrained;
      const status = err.status || 500;
      if (status === 500) logger.error(`[API] ${err.stack || err.message}`);
      return send(res, status, { error: status === 500 ? 'erro interno' : err.message });
    }
  };
  const server = http.createServer((req, res) => atender(req, res));

  server.requestTimeout = 120_000; // respostas de LLM podem demorar
  return server;
}

/** Sobe a API se YUI_API_ENABLED=true. Retorna o server ou null. */
export function startApi(client = null, overrides = {}) {
  if (String(process.env.YUI_API_ENABLED || 'false').toLowerCase() !== 'true') return null;
  const tokens = parseTokens();
  const panel = loadPanelCredentials();
  if (!tokens.length && !panel.enabled) {
    logger.warn('[API] YUI_API_ENABLED=true mas não há acesso configurado: defina YUI_API_TOKENS (token com 16+ caracteres) e/ou o login do painel (YUI_PANEL_USER + YUI_PANEL_PASSWORD_HASH).');
    return null;
  }
  if (!panel.enabled && panel.reasons.length) {
    logger.warn(`[API] Login do painel NÃO ativado: ${panel.reasons.join('; ')}.`);
  }
  for (const w of panel.warnings) logger.warn(`[API] ${w}`);

  const registered = registerBuiltinTools();
  // A imagem do chat do app (lacunas do painel, item 11) fica registrada sempre, mas só aparece com YUI_APP_IMAGEM=true e o gerador registrado (core/imagemDoApp.js).
  registered.push(...registerImageTool());
  if (registered.length) logger.info(`[Agent] Ferramentas registradas: ${registered.join(', ')}`);

  const host = process.env.YUI_API_HOST || '127.0.0.1';
  const port = parseInt(process.env.YUI_API_PORT || '3939', 10);
  if (panel.enabled && !['127.0.0.1', '::1', 'localhost'].includes(host)) {
    logger.warn(`[API] O login por senha está ativo e a API escuta em ${host} (sem HTTPS próprio). Use HTTPS (tailscale serve) para a senha não trafegar em texto.`);
  }

  // Prova de identidade do servidor: só liga se o arquivo da chave privada Ed25519 existir (scripts/gerar-identidade-yui.mjs). O aviso nunca traz a chave.
  const identidade = overrides.identidade ?? criarIdentidade();
  if (identidade.aviso) logger.warn(`[API] ${identidade.aviso}`);

  const hours = Number(process.env.YUI_PANEL_SESSION_HOURS) > 0 ? Number(process.env.YUI_PANEL_SESSION_HOURS) : 12;
  const server = createApiServer({
    tokens,
    panel,
    sessions: createSessionStore({ ttlMs: hours * 60 * 60 * 1000 }),
    // `servidor`: a ponte das configurações por servidor, que só o processo do bot passa (src/index.js).
    admin: overrides.admin ?? createAdmin({ client, servidor: overrides.servidor ?? null }),
    // Chave por DM: usa o próprio bot do Discord para falar com o dono em privado (fora de qualquer servidor).
    notify: overrides.notify ?? (client ? async (userId, text) => (await client.users.fetch(userId)).send(text) : null),
    // O supervisor lê o estado do Discord aqui: API de pé com o Discord fora por muito tempo é motivo para religar.
    // O cérebro separado (src/cerebro.js) passa o dele: sem cliente do Discord neste processo.
    health: overrides.health ?? (() => ({ discord: { online: client?.isReady?.() ?? null } })),
    // Etapa 10: o cérebro passa o seletor de perfil de IA dele (o app usa o MESMO seletor determinístico). Sem ele, o chat do app não passa perfil.
    selecionarPerfil: overrides.selecionarPerfil ?? null,
    // pedido de lembrete pelo app que mexe na entrega (reenviar/descartar): o cérebro dispara uma passada na hora
    lembretesMudaram: overrides.lembretesMudaram ?? null,
    aoApagarMemoria: overrides.aoApagarMemoria ?? null,
    identidade,
  });
  // Acesso fora do Tailscale (Funnel): a porta pública só existe com YUI_ACESSO_PUBLICO=ativo; fecha junto com este servidor.
  server.acessoPublico = iniciarAcessoPublico({ apiServer: server, ...(overrides.acessoPublico ?? {}) });
  // A porta da rede de casa (o Yui Desktop fala por ela antes do Tailscale): só existe com YUI_REDE_DE_CASA=ativo; fecha junto com este servidor.
  server.redeDeCasa = iniciarRedeDeCasa({ apiServer: server, ...(overrides.redeDeCasa ?? {}) });
  server.listen(port, host, () =>
    logger.info(`[API] Yui API ouvindo em http://${host}:${port} (${tokens.length} token(s); login por senha ${panel.enabled ? 'ATIVO' : 'desativado'}; prova de identidade ${identidade.ativa ? 'ATIVA' : 'desligada'})`)
  );
  server.on('error', (err) => logger.error(`[API] Falha ao iniciar: ${err.message}`));

  // Canal LOCAL de aprovação crítica (127.0.0.1:3940 + segredo em secrets/approval-channel.json). Ações críticas do agente (com YUI_POLICY_MODE=enforce,
  // ex.: commands.run) só se aprovam por aqui (node scripts/yui-aprovar.mjs), nunca pela API principal. A aba Código saiu (seus restos foram removidos em
  // 27/11/2026), mas a chave que abre o canal continua a mesma, YUI_DEV_ENABLED=true, para nada mudar em quem já usa: desligada, o canal não abre.
  if (String(process.env.YUI_DEV_ENABLED || 'false').toLowerCase() === 'true' && String(process.env.YUI_APPROVAL_CHANNEL || 'true').toLowerCase() !== 'false' && overrides.approvalChannel !== false) {
    startLocalApprovalChannel({ manager: getApprovalManager() })
      .then((channel) => {
        server.on('close', () => { channel.close(); });
        logger.info(`[Aprovação] Canal local em 127.0.0.1:${channel.port} (segredo em ${channel.file}${channel.restricted ? '' : '; NÃO consegui restringir a permissão do arquivo'}).`);
      })
      .catch((err) => logger.warn(`[Aprovação] Canal local indisponível (${err.message}): ações críticas do agente não poderão ser aprovadas.`));
  }
  return server;
}
