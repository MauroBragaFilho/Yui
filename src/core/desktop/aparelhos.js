// YUI DESKTOP v1, parte S1: APARELHO E TOKEN (contrato: Yui Desktop/docs/DESKTOP_API_V1.md, seção 1; parecer da Liz de 29/11/2026).
//
// O QUE ESTE MÓDULO FAZ
//  - Pareamento (POST /v1/desktop/parear, GET /v1/desktop/parear/<id>): o app pede, a Yui manda um código de 6 dígitos ao dono pela DM e o dono
//    responde "sim 123456" (ou "não 123456"). A aprovação usa o approvalManager (a mesma família do "sim K7QD" do desktopAprovacao.js).
//  - Tokens de DISPOSITIVO (nunca o token do guarda): acesso `ydk_a_...` (15 min) e renovação `ydk_r_...` (30 dias, GIRA a cada uso).
//    Renovação já usada de novo = a família (o aparelho) é revogada, auditoria e DM ao dono. Só o sha256 vai para o disco.
//    EXCEÇÃO (resposta perdida, ex.: o cérebro reiniciou no meio da renovação): a renovação ANTIGA, imediatamente anterior, reapresentada dentro de
//    YUI_DESKTOP_RENOVACAO_TOLERANCIA_S (padrão 900 s; 0 desliga) e com o par sucessor NUNCA usado, não revoga: o par sucessor deixa de valer e sai um par
//    novo (auditoria desktop.token.renovacao_repetida). Fora da janela, com o par novo já usado, ou com renovação mais velha = reuso de verdade.
//  - Aparelhos: listar e revogar (API do dono, e pela DM: "meus aparelhos do desktop" / "revoga o aparelho <nome ou id>"), sair (o próprio aparelho).
//
// CONTRATO COM O server.js E COM A FRENTE S2 (chat e telas)
//  - server.js chama `autenticarAparelho(req)` nas rotas /v1/desktop/* (menos parear, token, aparelhos e autorizar). Devolve
//      { ok: true, principal: { tipo: 'aparelho', aparelhoId, userId }, aparelho: { id, nome, plataforma } }
//    ou { ok: false, motivo: 'sem-token' | 'invalido' }.
//  - O ctx da requisição fica assim (montado no server.js; congelado):
//      { ...buildContext({ platform: 'desktop', userId: <dono>, isDM: true }), principal: { tipo: 'aparelho', aparelhoId, userId: <dono> }, canal: 'desktop:owner' }
//    O `canal` e o `userId` vêm SEMPRE do servidor, nunca do corpo. Quem despacha as rotas de chat e telas lê `ctx.principal` e `ctx.canal`.
//  - Tokens de aparelho NÃO valem fora de /v1/desktop/* (403 escopo-negado, no server.js).
//
// SEGURANÇA
//  - Tokens: crypto.randomBytes(32), prefixo fixo; guardados SÓ como sha256 em <DATABASE_DIR>/desktop-aparelhos.json (gravação atômica: tmp + rename).
//  - Nenhum token, segredo ou hash de token entra na auditoria; a auditoria leva só o evento, o aparelho (id) e o resultado.
//  - O segredo do pareamento (X-Yui-Segredo) é conferido em tempo constante; pedido desconhecido e segredo errado têm a MESMA resposta.
//  - Aprovar o pareamento só vale pela DM do dono (canal 'discord_dm'): o chat do app NÃO aprova (a aprovação sai do canal que o aparelho controla).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { audit as auditoriaPadrao } from '../audit.js';
import { getApprovalManager, LEVELS, STATUS } from '../security/approvalManager.js';
import { getPolicyEngine } from '../security/policyEngine.js';
import { ORIGINS } from '../security/permissionMatrix.js';
import { ROLES, POLICY_STATES } from '../permissions.js';
import { aprovacoesDoDesktop, CANAL_DA_APROVACAO, RE_APROVA, RE_NEGA } from '../orquestracao/desktopAprovacao.js';
import { respostaDoAcessoPublico } from '../api/acessoPublicoDm.js';
import { chaveDoProcesso, janelaDoProcesso, MENSAGEM_PAREAMENTO_EM_USO, MENSAGEM_PAREAMENTO_FECHADO, redeMascarada } from '../api/acessoPublico.js';

export const PREFIXO_ACESSO = 'ydk_a_';
export const PREFIXO_RENOVACAO = 'ydk_r_';
export const ACESSO_MS = 15 * 60 * 1000;
export const RENOVACAO_MS = 30 * 24 * 60 * 60 * 1000;
export const PAREAMENTO_MS = 5 * 60 * 1000;
export const PAREAMENTOS_POR_HORA = 5;
export const PAREAMENTOS_POR_HORA_GLOBAL = 10; // teto independente da origem
export const PAREAMENTOS_PENDENTES_MAX = 3;
const HORA_MS = 60 * 60 * 1000;
const REVOGADO_GUARDADO_MS = 30 * 24 * 60 * 60 * 1000; // o aparelho revogado continua na lista por 30 dias
const USO_GRAVA_A_CADA_MS = 60 * 1000; // "último uso" só vai ao disco a cada minuto
const ACAO_PAREAMENTO = 'desktop-pareamento';
export const RENOVACAO_TOLERANCIA_S_PADRAO = 900; // resposta perdida na renovação: a antiga reapresentada nesse prazo (com o par novo NUNCA usado) não é roubo. Era 120 s:
// em 01/12 uma renovação levou 13 s durante uma publicação, o app desistiu (prazo de 15 s), tentou de novo 4 min depois e o aparelho foi revogado à toa.

const RE_ACESSO = /^ydk_a_[A-Za-z0-9_-]{43}$/;
const RE_RENOVACAO = /^ydk_r_[A-Za-z0-9_-]{43}$/;
const RE_HASH = /^[0-9a-f]{64}$/;
const RE_PLATAFORMA = /^[a-z0-9._-]{1,20}$/;
/** Como os textos da DM chamam o app: "app da Yui no celular" para android/ios (M0 do app mobile), "Yui Desktop" para o resto. */
export const nomeDoApp = (plataforma) => (['android', 'ios'].includes(String(plataforma ?? '').toLowerCase()) ? 'app da Yui no celular' : 'Yui Desktop');

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const iguais = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const novoToken = (prefixo) => `${prefixo}${crypto.randomBytes(32).toString('base64url')}`;

/** Resposta de erro no formato do contrato. */
export const erroDesktop = (status, code, message, extra = {}) => ({ status, body: { error: { code, message } }, ...extra });

export const MENSAGENS = {
  'aparelho-nao-autorizado': 'Aparelho não autorizado. Conecte o aparelho de novo.',
  'escopo-negado': 'Este token não vale para esta rota.',
  'desktop-desligado': 'O Yui Desktop está desligado neste servidor.',
  'pareamento-negado': 'O pedido de conexão foi recusado.',
  'pareamento-expirado': 'O pedido de conexão expirou. Peça de novo.',
  'renovacao-reutilizada': 'Esta renovação já foi usada. O aparelho foi desconectado por segurança; conecte de novo.',
  'muitas-requisicoes': 'Muitas tentativas. Tente de novo mais tarde.',
  'entrada-invalida': 'Pedido inválido.',
};

/** Nome do aparelho seguro para a DM: só letras, números, espaço e . _ ' + - (sem markdown nem menções). */
export function nomeDoAparelho(bruto) {
  if (typeof bruto !== 'string' || bruto.length > 60) return null;
  const n = bruto.normalize('NFC').replace(/\s+/g, ' ').replace(/[^\p{L}\p{N} ._'+-]/gu, '').replace(/\.+(?=\p{L})/gu, ' ').replace(/ {2,}/g, ' ').trim(); // ponto seguido de letra viraria link (a.com): vira espaço
  return n || null;
}

const codigoBonito = (c) => `${c.slice(0, 3)}-${c.slice(3)}`;
const iso = (ms) => new Date(ms).toISOString();

/**
 * @param {object} [deps]  tudo injetável (os testes usam dublês)
 *   arquivo   caminho do JSON (padrão <DATABASE_DIR>/desktop-aparelhos.json)
 *   agora     () => ms
 *   avisar    (texto) => Promise<boolean|void>: DM ao dono (padrão: o aviso do desktopAprovacao)
 *   aprovacoes () => approvalManager
 *   dono      () => userId do dono (padrão: YUI_OWNER_ID)
 *   audit     (evento, ctx, dados)
 *   motor     () => policyEngine
 *   janela    a janela do pareamento público (padrão: a do processo)
 *   impressaoAtual  () => impressão digital da chave do acesso público atual (padrão: a do processo)
 */
export function criarAparelhos({
  arquivo = null, env = process.env, agora = () => Date.now(), avisar = null, aprovacoes = null, dono = null, audit = auditoriaPadrao, motor = null, janela = null, impressaoAtual = null,
} = {}) {
  const janelaPublica = () => janela ?? janelaDoProcesso(); // a janela do pareamento pela internet: fecha no primeiro pareamento concluído pelo público
  const impressaoDaChave = () => (impressaoAtual ? impressaoAtual() : chaveDoProcesso().impressao());
  const caminho = () => arquivo ?? path.join(env.DATABASE_DIR || path.join(process.cwd(), 'database'), 'desktop-aparelhos.json');
  const am = () => aprovacoes?.() ?? getApprovalManager();
  const donoId = () => String((dono ? dono() : env.YUI_OWNER_ID) ?? '');
  const pedidos = new Map(); // pedidoId -> pedido do pareamento (só na memória: vale 5 min)
  const porCodigo = new Map(); // código ativo -> pedidoId
  const pedidosPorOrigem = new Map(); // origem -> horários dos pedidos
  let pedidosGlobais = []; // horários de todos os pedidos, de qualquer origem
  let ultimaGravacaoDeUso = 0;

  // ── Armazenamento (só hashes) ──
  let dados = { versao: 1, aparelhos: {}, acessos: {}, renovacoes: {} };
  try {
    const lido = JSON.parse(fs.readFileSync(caminho(), 'utf8'));
    if (lido && typeof lido === 'object' && lido.aparelhos && lido.acessos && lido.renovacoes) dados = lido;
  } catch { /* sem arquivo (ou ilegível): começa vazio, o que NEGA tudo (falha fechada) */ }

  function gravar() {
    const alvo = caminho();
    fs.mkdirSync(path.dirname(alvo), { recursive: true });
    const tmp = `${alvo}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(dados), { mode: 0o600 });
    fs.renameSync(tmp, alvo);
  }
  function limpar() {
    const t = agora();
    for (const [h, a] of Object.entries(dados.acessos)) if (t >= a.expiraEm) delete dados.acessos[h];
    for (const [h, r] of Object.entries(dados.renovacoes)) if (t >= r.expiraEm) delete dados.renovacoes[h];
    for (const [id, a] of Object.entries(dados.aparelhos)) if (a.revogadoEm && t - a.revogadoEm > REVOGADO_GUARDADO_MS) delete dados.aparelhos[id];
  }
  const auditar = (evento, dadosDoEvento = {}) => { try { audit(evento, { userId: donoId(), platform: 'desktop' }, dadosDoEvento); } catch { /* a auditoria nunca muda a resposta */ } };
  const avisarDono = async (texto) => {
    if (avisar) return avisar(texto);
    return aprovacoesDoDesktop().avisarDono(texto);
  };

  /** Janela (ms) em que a renovação antiga reapresentada vale como "resposta perdida". YUI_DESKTOP_RENOVACAO_TOLERANCIA_S: padrão 900; 0 desliga. */
  const toleranciaMs = () => {
    const bruto = env.YUI_DESKTOP_RENOVACAO_TOLERANCIA_S;
    if (bruto === undefined || String(bruto).trim() === '') return RENOVACAO_TOLERANCIA_S_PADRAO * 1000;
    const n = Number(bruto);
    return Number.isFinite(n) && n >= 0 ? Math.min(n, 3600) * 1000 : RENOVACAO_TOLERANCIA_S_PADRAO * 1000;
  };

  function emitirTokens(aparelho) {
    const t = agora();
    const acesso = novoToken(PREFIXO_ACESSO);
    const renovacao = novoToken(PREFIXO_RENOVACAO);
    dados.acessos[sha256(acesso)] = { aparelhoId: aparelho.id, expiraEm: t + ACESSO_MS, usado: false };
    dados.renovacoes[sha256(renovacao)] = { aparelhoId: aparelho.id, expiraEm: t + RENOVACAO_MS, usadaEm: null, sucessora: null, sucessoraAcesso: null };
    aparelho.ultimoUsoEm = t;
    return { acesso, acessoExpiraEm: iso(t + ACESSO_MS), renovacao, renovacaoExpiraEm: iso(t + RENOVACAO_MS) };
  }

  function revogarAparelho(aparelho, motivo) {
    const t = agora();
    aparelho.revogadoEm = t;
    aparelho.motivo = motivo;
    for (const [h, a] of Object.entries(dados.acessos)) if (a.aparelhoId === aparelho.id) delete dados.acessos[h];
    for (const [h, r] of Object.entries(dados.renovacoes)) if (r.aparelhoId === aparelho.id) delete dados.renovacoes[h];
    gravar();
  }

  // ── Pareamento ──
  const pendentes = () => { const t = agora(); let n = 0; for (const [id, p] of pedidos) if (!p.entregue && t < p.expiraEm && porCodigo.get(p.codigo) === id) n += 1; return n; };
  function freioDeOrigem(origem) {
    const t = agora();
    pedidosGlobais = pedidosGlobais.filter((x) => t - x < HORA_MS);
    if (pedidosGlobais.length >= PAREAMENTOS_POR_HORA_GLOBAL) return Math.max(1, Math.ceil((HORA_MS - (t - pedidosGlobais[0])) / 1000));
    if (pendentes() >= PAREAMENTOS_PENDENTES_MAX) return 60;
    const lista = (pedidosPorOrigem.get(origem) ?? []).filter((x) => t - x < HORA_MS);
    if (lista.length >= PAREAMENTOS_POR_HORA) { pedidosPorOrigem.set(origem, lista); return Math.max(1, Math.ceil((HORA_MS - (t - lista[0])) / 1000)); }
    lista.push(t);
    pedidosGlobais.push(t);
    pedidosPorOrigem.set(origem, lista);
    if (pedidosPorOrigem.size > 2000) for (const [k, l] of pedidosPorOrigem) if (!l.some((x) => t - x < HORA_MS)) pedidosPorOrigem.delete(k);
    return 0;
  }
  function novoCodigo() {
    for (let i = 0; i < 20; i += 1) {
      const c = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
      if (!porCodigo.has(c)) return c;
    }
    return null;
  }
  function limparPedidos() {
    const t = agora();
    for (const [id, p] of pedidos) {
      if (t >= p.expiraEm + 60_000) { pedidos.delete(id); if (porCodigo.get(p.codigo) === id) porCodigo.delete(p.codigo); }
      else if (t >= p.expiraEm && porCodigo.get(p.codigo) === id) porCodigo.delete(p.codigo);
    }
  }

  /** POST /v1/desktop/parear. @returns {{ status, body, retryAfter? }} */
  async function pedirPareamento({ corpo, origem = '?', via = null, chaveImpressao = null } = {}) {
    limparPedidos();
    const c = corpo && typeof corpo === 'object' && !Array.isArray(corpo) ? corpo : {};
    const nome = nomeDoAparelho(c.aparelho);
    const plataforma = typeof c.plataforma === 'string' ? c.plataforma.trim().toLowerCase() : '';
    const segredoHash = typeof c.segredoHash === 'string' ? c.segredoHash.trim().toLowerCase() : '';
    if (!nome || !RE_PLATAFORMA.test(plataforma) || !RE_HASH.test(segredoHash)) return erroDesktop(400, 'entrada-invalida', 'Informe o nome do aparelho (até 60 caracteres), a plataforma e o segredoHash (sha256 em hex).');
    const espera = freioDeOrigem(String(origem));
    if (espera > 0) { auditar('desktop.parear.freio', {}); return erroDesktop(429, 'muitas-requisicoes', MENSAGENS['muitas-requisicoes'], { retryAfter: espera }); }
    const codigo = novoCodigo();
    if (!codigo) return erroDesktop(503, 'muitas-requisicoes', MENSAGENS['muitas-requisicoes']);
    const id = crypto.randomUUID();
    const t = agora();
    const ip0 = String(origem).replace(/^(?:fwd|pub):/, '').replace(/[^0-9a-zA-Z.:%-]/g, '').slice(0, 60) || 'desconhecida';
    // Pela internet a janela vale para UM pareamento: conferir e reservar é SÍNCRONO (nenhum await entre os dois), então dois pedidos simultâneos nunca passam juntos.
    if (via === 'publico') {
      const r = janelaPublica().reservar(id, t + PAREAMENTO_MS);
      if (r === 'fechada') { auditar('desktop.parear.pedido', { resultado: 'janela-fechada', via }); return erroDesktop(403, 'pareamento-publico-fechado', MENSAGEM_PAREAMENTO_FECHADO); }
      if (r === 'em-uso') { auditar('desktop.parear.pedido', { resultado: 'janela-em-uso', via }); return erroDesktop(409, 'pareamento-publico-em-uso', MENSAGEM_PAREAMENTO_EM_USO); }
    }
    const liberarReserva = () => { if (via === 'publico') janelaPublica().liberar(id); };
    let ticket;
    try {
      ticket = am().request({
        action: ACAO_PAREAMENTO, params: { pedidoId: id }, level: LEVELS.ASK, maxUses: 1, ttlMs: PAREAMENTO_MS, requester: { userId: 'desktop-pareamento', role: ROLES.GUEST },
        origin: ORIGINS.REMOTE, sessionId: `desktop-pareamento:${id}`, canonicalTarget: id, summary: `Desktop: parear o aparelho ${nome}`,
      });
    } catch { liberarReserva(); return erroDesktop(503, 'muitas-requisicoes', MENSAGENS['muitas-requisicoes']); }
    const pedido = { id, ticketId: ticket.id, codigo, nome, plataforma, segredoHash, criadoEm: t, expiraEm: t + PAREAMENTO_MS, entregue: false, ...(via === 'publico' ? { via, chaveImpressao: chaveImpressao ? String(chaveImpressao) : null, rede: redeMascarada(ip0) } : {}) };
    pedidos.set(id, pedido);
    porCodigo.set(codigo, id);
    const ip = via === 'publico' ? redeMascarada(ip0) : ip0; // pela internet o aviso leva só a rede (189.40.x.x), nunca o IP inteiro
    const outros = pendentes() - 1;
    const texto = `O aparelho **${nome}** quer se conectar ao ${nomeDoApp(plataforma)}. Origem: ${ip}${via === 'publico' ? ' (pela internet, fora do Tailscale)' : ''} · plataforma: ${plataforma}. Código: ${codigoBonito(codigo)}. Se foi você, responda **sim ${codigo}** em até 5 minutos. Se não foi, ignore.${outros > 0 ? `
⚠️ Há ${outros + 1} pedidos de pareamento pendentes: confira o código no app antes de aprovar.` : ''}`;
    let avisado = false;
    try { avisado = (await Promise.race([Promise.resolve(avisarDono(texto)), new Promise((r) => setTimeout(() => r(false), 8000).unref?.())])) !== false; } catch { avisado = false; }
    if (!avisado) {
      liberarReserva();
      pedidos.delete(id); porCodigo.delete(codigo);
      try { am().decide(ticket.id, { approve: false, approverId: 'dono', approverRole: ROLES.OWNER, approverOrigin: ORIGINS.REMOTE }); } catch { /* */ }
      auditar('desktop.parear.pedido', { resultado: 'sem-aviso' });
      return erroDesktop(503, 'aviso-indisponivel', 'Não consegui avisar o dono pela DM agora. Tente de novo daqui a pouco.');
    }
    auditar('desktop.parear.pedido', { resultado: 'ok', pedidoId: id, ...(via ? { via } : {}) });
    return { status: 200, body: { pedidoId: id, codigo: codigoBonito(codigo), expiraEmSegundos: Math.round(PAREAMENTO_MS / 1000) } };
  }

  /** O sha256 confere com o segredoHash? Aceita o hash dos bytes do segredo (hex decodificado) ou do texto hex (o contrato diz "sha256 hex do segredo"). Tempo constante. */
  function segredoConfere(segredo, hashEsperado) {
    if (typeof segredo !== 'string' || !/^[0-9a-fA-F]{64}$/.test(segredo)) return false;
    const a = iguais(sha256(Buffer.from(segredo, 'hex')), hashEsperado);
    const b = iguais(sha256(segredo.toLowerCase()), hashEsperado);
    return a || b;
  }
  const negadoGenerico = () => erroDesktop(401, 'aparelho-nao-autorizado', MENSAGENS['aparelho-nao-autorizado'], { falhou: true });

  /** GET /v1/desktop/parear/<id> com X-Yui-Segredo. @returns {{ status, body, falhou? }} */
  function consultarPareamento({ id, segredo } = {}) {
    limparPedidos();
    const p = pedidos.get(String(id ?? ''));
    if (!p || !segredoConfere(segredo, p.segredoHash)) return negadoGenerico();
    if (p.entregue) return erroDesktop(410, 'pareamento-expirado', MENSAGENS['pareamento-expirado']);
    const t = agora();
    const ticket = am().get(p.ticketId);
    const status = ticket?.status;
    if (status === STATUS.REJECTED) return erroDesktop(403, 'pareamento-negado', MENSAGENS['pareamento-negado']);
    if (status === STATUS.EXPIRED || (status === STATUS.PENDING && t >= p.expiraEm)) return erroDesktop(410, 'pareamento-expirado', MENSAGENS['pareamento-expirado']);
    if (status === STATUS.PENDING) return { status: 202, body: { estado: 'pendente', code: 'pareamento-pendente' } };
    if (status !== STATUS.APPROVED || t >= p.expiraEm + PAREAMENTO_MS) return erroDesktop(410, 'pareamento-expirado', MENSAGENS['pareamento-expirado']);
    // Pedido feito pela internet: só vale com a MESMA chave do acesso público (se foi trocada ou revogada no meio, o pedido morre).
    if (p.via === 'publico' && (!p.chaveImpressao || p.chaveImpressao !== impressaoDaChave())) { janelaPublica().liberar(p.id); return erroDesktop(410, 'pareamento-expirado', MENSAGENS['pareamento-expirado']); }
    // ...e só enquanto a reserva da janela for dele (fechar a janela pela DM ou revogar a chave cancela a reserva e, com ela, este pedido).
    if (p.via === 'publico' && !janelaPublica().reservadaPara(p.id)) return erroDesktop(410, 'pareamento-expirado', MENSAGENS['pareamento-expirado']);
    // Aprovado: cria o aparelho e entrega os tokens UMA vez (o pedido vira 410).
    const consumo = am().consume(p.ticketId, { action: ACAO_PAREAMENTO, params: { pedidoId: p.id } });
    if (!consumo.ok) return erroDesktop(410, 'pareamento-expirado', MENSAGENS['pareamento-expirado']);
    p.entregue = true;
    porCodigo.delete(p.codigo);
    limpar();
    let aparelhoId;
    do { aparelhoId = crypto.randomBytes(4).toString('hex'); } while (dados.aparelhos[aparelhoId]);
    const aparelho = { id: aparelhoId, nome: p.nome, plataforma: p.plataforma, userId: donoId(), criadoEm: t, ultimoUsoEm: t, revogadoEm: null, ...(p.via === 'publico' ? { chavePublica: p.chaveImpressao } : {}) };
    dados.aparelhos[aparelhoId] = aparelho;
    const tokens = emitirTokens(aparelho);
    gravar();
    auditar('desktop.parear.entregue', { aparelhoId, resultado: 'ok', ...(p.via === 'publico' ? { via: 'publico' } : {}) });
    if (p.via === 'publico') {
      janelaPublica().fechar(); // a janela vale para UM pareamento
      Promise.resolve().then(() => avisarDono(`Acesso público: o aparelho **${aparelho.nome}** foi PAREADO pela internet (rede ${p.rede ?? 'sem-ip'}) às ${new Date(t).toISOString().slice(11, 16)} UTC. A janela do pareamento público foi fechada. Se não foi você: "revoga o aparelho ${aparelho.nome}".`)).catch(() => {});
    }
    return { status: 200, body: { estado: 'aprovado', aparelhoId, ...tokens } };
  }

  /** O dono respondeu na DM ao código de 6 dígitos. @returns {{ handled, text?, decisao? }} */
  function decidirPareamento({ codigo, aprova }) {
    limparPedidos();
    const id = porCodigo.get(codigo);
    const p = id ? pedidos.get(id) : null;
    if (!p || p.entregue || agora() >= p.expiraEm) return { handled: false }; // código desconhecido: segue a conversa normal
    try {
      am().decide(p.ticketId, { approve: aprova, approverId: 'dono', approverRole: ROLES.OWNER, approverOrigin: ORIGINS.DISCORD_DM });
    } catch { return { handled: true, decisao: 'negada', text: 'O pedido de conexão já não vale (expirou ou foi decidido). Nada foi aprovado.' }; }
    porCodigo.delete(codigo);
    if (!aprova && p.via === 'publico') janelaPublica().liberar(p.id); // recusado na DM: a janela volta a aceitar um pedido (até o fim dos 10 minutos)
    auditar(aprova ? 'desktop.parear.aprovado' : 'desktop.parear.negado', { pedidoId: p.id });
    return aprova
      ? { handled: true, decisao: 'aprovada', text: `Conexão aprovada: o aparelho **${p.nome}** vai entrar no ${nomeDoApp(p.plataforma)}. Para desconectar depois: "revoga o aparelho ${p.nome}".` }
      : { handled: true, decisao: 'negada', text: `Conexão recusada: o aparelho **${p.nome}** não vai entrar.` };
  }

  // ── Renovação e acesso ──
  /** POST /v1/desktop/token. @returns {{ status, body, falhou? }} */
  async function renovar({ renovacao } = {}) {
    limpar();
    if (typeof renovacao !== 'string' || !RE_RENOVACAO.test(renovacao)) return erroDesktop(400, 'entrada-invalida', MENSAGENS['entrada-invalida'], { falhou: true });
    const h = sha256(renovacao);
    const r = dados.renovacoes[h];
    const aparelho = r ? dados.aparelhos[r.aparelhoId] : null;
    if (!r || !aparelho || aparelho.revogadoEm || agora() >= r.expiraEm) return negadoGenerico();
    let repetida = false; // resposta perdida: a antiga reapresentada dentro da janela, com o par novo nunca usado
    if (r.usadaEm) {
      const tol = toleranciaMs();
      const suc = r.sucessora ? dados.renovacoes[r.sucessora] : null;
      const sucAcesso = r.sucessoraAcesso ? dados.acessos[r.sucessoraAcesso] : null;
      repetida = tol > 0 && agora() - r.usadaEm <= tol && Boolean(suc) && suc.aparelhoId === aparelho.id && !suc.usadaEm && !(sucAcesso && sucAcesso.usado);
    }
    if (r.usadaEm && !repetida) {
      // Reuso: a renovação antiga voltou. A família inteira cai, o fato é auditado e o dono é avisado.
      revogarAparelho(aparelho, 'renovacao-reutilizada');
      auditar('desktop.token.reutilizado', { aparelhoId: aparelho.id, resultado: 'familia-revogada' });
      Promise.resolve().then(() => avisarDono(`⚠️ A renovação do aparelho **${aparelho.nome}** do ${nomeDoApp(aparelho.plataforma)} foi usada DE NOVO depois de já ter sido trocada. Por segurança, desconectei o aparelho. Se não foi você, o token pode ter vazado: confira seus aparelhos ("meus aparelhos do desktop") e só conecte de novo o que for seu.`)).catch(() => {});
      return erroDesktop(401, 'renovacao-reutilizada', MENSAGENS['renovacao-reutilizada'], { falhou: true });
    }
    if (repetida) delete dados.renovacoes[r.sucessora]; // o par sucessor nunca usado deixa de valer (a resposta dele se perdeu)
    else r.usadaEm = agora();
    for (const [hh, ac] of Object.entries(dados.acessos)) if (ac.aparelhoId === aparelho.id) delete dados.acessos[hh]; // o acesso novo passa a ser o único válido
    const tokens = emitirTokens(aparelho);
    r.sucessora = sha256(tokens.renovacao); // só hashes: a anterior aponta para a sucessora; usadaEm é a hora do giro
    r.sucessoraAcesso = sha256(tokens.acesso);
    gravar();
    auditar(repetida ? 'desktop.token.renovacao_repetida' : 'desktop.token.renovado', { aparelhoId: aparelho.id, resultado: 'ok' });
    return { status: 200, body: tokens };
  }

  /** Autentica o Bearer ydk_a_ de uma requisição. Nunca lança. */
  function autenticarAparelho(req) {
    try {
      const m = String(req?.headers?.authorization ?? '').match(/^Bearer\s+(.+)$/i);
      const token = m ? m[1].trim() : '';
      if (!token) return { ok: false, motivo: 'sem-token' };
      if (!RE_ACESSO.test(token)) return { ok: false, motivo: 'invalido' };
      const a = dados.acessos[sha256(token)];
      const aparelho = a ? dados.aparelhos[a.aparelhoId] : null;
      const t = agora();
      if (!a || !aparelho || aparelho.revogadoEm || t >= a.expiraEm || String(aparelho.userId) !== donoId() || !donoId()) return { ok: false, motivo: 'invalido' };
      aparelho.ultimoUsoEm = t;
      if (!a.usado) { a.usado = true; try { gravar(); } catch { /* */ } } // o par novo foi de fato usado: a renovação antiga não é mais "resposta perdida"
      if (t - ultimaGravacaoDeUso > USO_GRAVA_A_CADA_MS) { ultimaGravacaoDeUso = t; try { gravar(); } catch { /* */ } }
      return { ok: true, principal: { tipo: 'aparelho', aparelhoId: aparelho.id, userId: aparelho.userId }, aparelho: { id: aparelho.id, nome: aparelho.nome, plataforma: aparelho.plataforma } };
    } catch { return { ok: false, motivo: 'invalido' }; }
  }

  // ── Aparelhos ──
  function listar() {
    limpar();
    return Object.values(dados.aparelhos)
      .sort((a, b) => a.criadoEm - b.criadoEm)
      .map((a) => ({ id: a.id, nome: a.nome, plataforma: a.plataforma, criadoEm: iso(a.criadoEm), ultimoUsoEm: a.ultimoUsoEm ? iso(a.ultimoUsoEm) : null, revogado: Boolean(a.revogadoEm) }));
  }
  /** Revoga por id exato. @returns {boolean} true se existia e estava ativo. */
  function revogar(id, motivo = 'dono') {
    const a = dados.aparelhos[String(id ?? '')];
    if (!a || a.revogadoEm) return false;
    revogarAparelho(a, motivo);
    auditar('desktop.aparelho.revogado', { aparelhoId: a.id, resultado: motivo });
    return true;
  }
  /** Revoga os aparelhos pareados PELO PÚBLICO com a chave de impressão `impressao` (troca ou revogação da chave). @returns {string[]} os nomes dos revogados */
  function revogarPorChave(impressao, motivo = 'chave-do-acesso-publico') {
    const alvo = String(impressao ?? '');
    if (!alvo) return [];
    const nomes = [];
    for (const a of Object.values(dados.aparelhos)) {
      if (a.revogadoEm || a.chavePublica !== alvo) continue;
      revogarAparelho(a, motivo);
      auditar('desktop.aparelho.revogado', { aparelhoId: a.id, resultado: motivo });
      nomes.push(a.nome);
    }
    return nomes;
  }
  /** O aparelho sai (POST /v1/desktop/sair). */
  function sair(aparelhoId) { return revogar(aparelhoId, 'sair'); }

  // ── Conversa (DM do dono e chat do app): "meus aparelhos do desktop" e "revoga o aparelho X" ──
  const RE_LISTAR = /^(?:(?:me )?(?:mostra|mostre|lista|liste|listar|ver|quais sao)\s+)?(?:os )?(?:meus )?aparelhos (?:do|de) desktop[?.! ]*$/;
  const RE_REVOGAR = /^(?:revoga|revogar|revogue|desconecta|desconectar|desconecte|remove|remova)(?: o)? aparelho(?: do desktop)? (.{1,80}?)[.! ]*$/;
  const permitido = (acao, origem) => {
    try {
      const ctx = { userId: donoId(), role: ROLES.OWNER, platform: origem === ORIGINS.DISCORD_DM ? 'discord' : 'api', channelKind: 'private', memoryScope: 'personal' };
      return (motor ? motor() : getPolicyEngine()).gate({ action: acao, ctx, origin: origem, legacy: 'allow', target: 'desktop.aparelhos' }).decision !== POLICY_STATES.DENY;
    } catch { return false; }
  };
  const linha = (a) => `• **${a.nome}** (${a.plataforma}) — id \`${a.id}\`, conectado em ${a.criadoEm.slice(0, 10)}${a.ultimoUsoEm ? `, último uso ${a.ultimoUsoEm.slice(0, 16).replace('T', ' ')} UTC` : ''}${a.revogado ? ' — REVOGADO' : ''}`;

  /** Só listar e revogar (vale na DM e no chat do app; o dono já foi conferido por quem chama). @returns {{ handled, text? }} */
  function comando({ texto, origem = ORIGINS.REMOTE } = {}) {
    const t = norm(texto).slice(0, 200);
    if (RE_LISTAR.test(t)) {
      if (!permitido('desktop.aparelhos_listar', origem)) return { handled: true, text: 'A política de segurança não permite listar os aparelhos agora.' };
      const l = listar().filter((a) => !a.revogado);
      const titulo = l.some((a) => nomeDoApp(a.plataforma) !== 'Yui Desktop') ? 'Aparelhos da Yui conectados (Desktop e celular)' : 'Aparelhos do Yui Desktop conectados';
      return { handled: true, text: l.length ? `${titulo}:\n${l.map(linha).join('\n')}\nPara desconectar um: "revoga o aparelho <nome ou id>".` : 'Nenhum aparelho da Yui (Desktop ou celular) está conectado.' };
    }
    const m = RE_REVOGAR.exec(t);
    if (!m) return { handled: false };
    if (!permitido('desktop.aparelhos_revogar', origem)) return { handled: true, text: 'A política de segurança não permite revogar aparelhos agora.' };
    const alvo = m[1].trim();
    const ativos = listar().filter((a) => !a.revogado);
    let achados = ativos.filter((a) => a.id === alvo);
    if (!achados.length) achados = ativos.filter((a) => norm(a.nome) === alvo);
    if (!achados.length) achados = ativos.filter((a) => a.id.startsWith(alvo) && alvo.length >= 4);
    if (!achados.length) achados = ativos.filter((a) => norm(a.nome).includes(alvo));
    if (!achados.length) return { handled: true, text: `Não achei um aparelho conectado chamado "${alvo.slice(0, 40)}". Diga "meus aparelhos do desktop" para ver a lista.` };
    if (achados.length > 1) return { handled: true, text: `Mais de um aparelho combina com "${alvo.slice(0, 40)}". Use o id:\n${achados.map(linha).join('\n')}` };
    revogar(achados[0].id, 'dono');
    return { handled: true, text: `Aparelho **${achados[0].nome}** desconectado. O token dele não vale mais.` };
  }

  /** O gancho do desktopAprovacao.responder: só do dono, na DM. Aprovar o pareamento ("sim 123456") só existe aqui. */
  function responder({ texto, canal, ehDono = false } = {}) {
    if (!ehDono || canal !== CANAL_DA_APROVACAO) return { handled: false };
    const t = norm(texto).slice(0, 200);
    const m = /^(.+?)[\s,:-]+(\d{3})[- ]?(\d{3})[\s.!]*$/.exec(t);
    if (m) {
      const codigo = `${m[2]}${m[3]}`;
      const palavra = m[1].trim();
      const aprova = RE_APROVA.test(palavra);
      if (!aprova && !RE_NEGA.test(palavra) && !porCodigo.has(codigo)) return { handled: false };
      const r = decidirPareamento({ codigo, aprova });
      if (r.handled && !aprova && !RE_NEGA.test(palavra)) return { handled: true, decisao: 'negada', text: 'Não entendi como aprovação, então NEGUEI a conexão do aparelho. Para aprovar, responda só "sim" + o código.' };
      return r;
    }
    return comando({ texto, origem: ORIGINS.DISCORD_DM });
  }

  return { pedirPareamento, consultarPareamento, renovar, autenticarAparelho, sair, listar, revogar, revogarPorChave, comando, responder, decidirPareamento };
}

let compartilhado = null;
/** O serviço único do processo que serve a Yui API; liga o gancho "sim 123456" / "meus aparelhos" ao responder da DM. */
export function aparelhosDoDesktop() {
  compartilhado ??= criarAparelhos();
  try { aprovacoesDoDesktop().registrarResposta(compartilhado.responder); aprovacoesDoDesktop().registrarResposta(respostaDoAcessoPublico().responder); respostaDoAcessoPublico().ligar({ revogarPorChave: (imp, motivo) => compartilhado.revogarPorChave(imp, motivo) }); } catch { /* sem aprovações: só a API funciona */ }
  return compartilhado;
}
export function resetAparelhosParaTestes() { compartilhado = null; }
