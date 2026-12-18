import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { redact } from './api/panelLogs.js';
import { audit } from './audit.js';
import { modoDoFiltro, observarAviso } from './avisos/observar.js';
import { CLASSES, classeDaChave, criticoDeChaveFixa } from './avisos/regras.js';
import { jobAllowed } from './security/jobGuard.js';

/**
 * Avisos automáticos para o dono, por mensagem privada no Discord, quando algo
 * dá errado (IA fora do ar, erro grave, provedor sem crédito, tentativas de
 * login, Discord que caiu...).
 *
 * Proteções contra enxurrada: cada tipo de aviso tem um intervalo mínimo
 * (padrão 30 min) e há um teto por hora (10). O texto passa pelo filtro
 * que mascara chaves e senhas. Falha ao avisar nunca derruba a Yui.
 *
 * O teto nunca esconde um aviso grave (18/12/2026). São três contas separadas:
 *  - crítico de chave fixa (backup, cofre, auditoria, travas do login): sem teto, só o intervalo do próprio aviso;
 *  - crítico de final variável ("crash:<causa>") ou desconhecido: teto próprio de 10 por hora;
 *  - o resto (importante, informativo, resumo): teto de 10 por hora.
 *
 * Liga/desliga: YUI_ALERTS=false. Intervalo: YUI_ALERTS_COOLDOWN_MINUTES.
 *
 * Observação: o intervalo é "consumido" ANTES do envio (veja `last.set` em alert()).
 * Se a DM falhar (DM bloqueada, Discord fora do ar), aquele aviso não é repetido até o
 * intervalo passar. Isso é proposital: evita martelar o Discord quando ele está instável.
 *
 * Erros graves do processo (uncaughtException / unhandledRejection): a chave do aviso vem
 * da CAUSA-RAIZ (crashAlertKey), igual para exceção e rejeição, para que uma mesma causa
 * gere uma única DM. O corpo traz a primeira linha da pilha que está em `src/` da Yui
 * (formatCrashDetail), porque o corte da pilha escondia de onde o erro partiu.
 */

const HOUR = 60 * 60 * 1000;
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** Texto legível de qualquer coisa lançada/rejeitada (Error, string, objeto, undefined). */
export function describeReason(reason) {
  if (reason instanceof Error) return reason.stack || reason.message || String(reason);
  if (typeof reason === 'string') return reason;
  try {
    const json = JSON.stringify(reason);
    return json === undefined ? String(reason) : json;
  } catch {
    return String(reason);
  }
}

/**
 * Causa-raiz normalizada: primeira linha da mensagem, sem o prefixo "Error: " (que pode
 * vir repetido, como nas mensagens que juntam vários erros) e com espaços compactados.
 */
export function crashCause(reason) {
  const raw = reason instanceof Error ? reason.message || reason.name : typeof reason === 'string' ? reason : describeReason(reason);
  const firstLine = String(raw ?? '').split(/\r?\n/).find((l) => l.trim()) || '';
  const cause = firstLine.trim().replace(/^(?:Error:\s*)+/, '').replace(/\s+/g, ' ').slice(0, 80).trim();
  return cause || 'sem mensagem';
}

/** Chave do cooldown de erro grave: a mesma causa dá a mesma chave, seja exceção ou rejeição. */
export function crashAlertKey(reason) {
  return `crash:${crashCause(reason)}`;
}

/** Normaliza um caminho para comparar (barras normais, sem file:///). */
function normalizePath(p) {
  let out = String(p).replace(/^file:\/\/\/?/i, '');
  try { out = decodeURIComponent(out); } catch { /* mantém */ }
  return out.replace(/\\/g, '/');
}

/**
 * Primeiro frame da pilha que esteja no código da Yui (`<raiz>/src/...`, fora de node_modules).
 * @returns {string|null} ex.: "src/handlers/voiceHandler.js:229:25"
 */
export function firstProjectFrame(stack, { root = PROJECT_ROOT } = {}) {
  const rootNorm = normalizePath(root).replace(/\/+$/, '').toLowerCase();
  for (const line of String(stack ?? '').split(/\r?\n/)) {
    const m = /^\s*at\s+(?:.*?\s\()?(.+?):(\d+):(\d+)\)?\s*$/.exec(line);
    if (!m) continue;
    const file = normalizePath(m[1]);
    const lower = file.toLowerCase();
    if (lower.includes('/node_modules/') || !lower.startsWith(`${rootNorm}/src/`)) continue;
    return `${file.slice(rootNorm.length + 1)}:${m[2]}:${m[3]}`;
  }
  return null;
}

/**
 * Corpo da DM de erro grave: origem em `src/` (se houver) + as primeiras linhas da pilha.
 * @param {*} reason o que foi lançado/rejeitado
 * @param {{ maxLines?: number, root?: string }} [o]
 */
export function formatCrashDetail(reason, { maxLines = 4, root = PROJECT_ROOT } = {}) {
  const text = describeReason(reason);
  const head = text.split('\n').slice(0, maxLines).join('\n');
  const origin = firstProjectFrame(reason instanceof Error ? reason.stack : text, { root });
  return origin ? `Origem na Yui: ${origin}\n${head}` : head;
}
/**
 * Falhas de rede conhecidas que nascem dentro do pacote `ws` numa conexão que a biblioteca do
 * Discord já descartou (veja src/discord/gatewayGuard.js). Não são defeito da Yui: ela reconecta
 * sozinha. Só contam se a pilha passa pelo pacote `ws` e por nenhuma linha de `src/` da Yui.
 * Nesses casos o erro vai para o log como aviso e não vira DM de "Erro grave".
 */
const HARMLESS_WS_MESSAGES = [
  /^Opening handshake has timed out$/,
  /^WebSocket was closed before the connection was established$/,
];

export function isHarmlessNetworkCrash(reason, { root = PROJECT_ROOT } = {}) {
  if (!(reason instanceof Error)) return false;
  const message = String(reason.message ?? '').trim();
  if (!HARMLESS_WS_MESSAGES.some((re) => re.test(message))) return false;
  const stack = String(reason.stack ?? '');
  if (!/[\\/]node_modules[\\/]ws[\\/]/i.test(stack)) return false;
  return firstProjectFrame(stack, { root }) === null;
}

/**
 * Interação do Discord que já não aceita resposta: passou do prazo de 3 s para a primeira resposta (10062, "Unknown interaction")
 * ou já foi respondida (40060). Não é defeito do código: o comando chegou atrasado (computador ou rede lentos). Vai para o log como
 * aviso, com a origem, e não vira DM de "Erro grave" (o /yui já trata o caso e avisa quem pediu: src/discord/commands/ask.js).
 */
export const CODIGOS_DE_INTERACAO_VENCIDA = Object.freeze([10062, 40060]);

export function isExpiredInteractionError(reason) {
  if (!(reason instanceof Error)) return false;
  if (!CODIGOS_DE_INTERACAO_VENCIDA.includes(Number(reason.code))) return false;
  return /DiscordAPIError/.test(`${reason.name ?? ''} ${reason.constructor?.name ?? ''} ${reason.stack ?? ''}`);
}

const ICON = { info: 'ℹ️', warn: '⚠️', error: '🚨' };

export function createAlerter({ notify = null, ownerId = null, env = process.env, now = () => Date.now(), maxPerHour = 10, filtro = null, agrupador = null } = {}) {
  const last = new Map(); // chave -> quando foi avisado
  const contas = { comum: [], grave: [] }; // horários dos avisos da última hora, por conta (o crítico de chave fixa não entra em nenhuma)
  // Lido a cada aviso (recarga sem reinício, etapa 2): o painel muda YUI_ALERTS_COOLDOWN_MINUTES e vale no próximo aviso, nos dois processos.
  const defaultCooldown = () => Math.max(1, Number(env.YUI_ALERTS_COOLDOWN_MINUTES) || 30) * 60 * 1000;

  const enabled = () => String(env.YUI_ALERTS ?? 'true').toLowerCase() !== 'false' && Boolean(notify && ownerId);

  /**
   * @returns {Promise<boolean|'adiado'>} true se a mensagem foi enviada; 'adiado' (só com YUI_AVISOS_FILTRO=ligar) se ficou guardada na fila para depois.
   */
  async function alert(key, title, detail = '', { level = 'warn', cooldownMinutes = null, confirmado = false, ocorrencia = '' } = {}) {
    if (!enabled()) return false;
    if (!jobAllowed('alerts.send')) return false; // motor de políticas (jobGuard)
    const t = now();
    const wait = cooldownMinutes ? cooldownMinutes * 60 * 1000 : defaultCooldown();
    if (t - (last.get(key) ?? -Infinity) < wait) return false;
    const critico = classeDaChave(key) === CLASSES.CRITICO;
    const conta = criticoDeChaveFixa(key) ? null : critico ? 'grave' : 'comum';
    if (conta) {
      contas[conta] = contas[conta].filter((x) => t - x < HOUR);
      if (contas[conta].length >= maxPerHour) return false;
    }
    // Cooldown consumido antes do envio: uma DM que falha também "queima" o intervalo (proposital, veja o topo).
    last.set(key, t);
    if (conta) contas[conta].push(t);

    const body = redact(String(detail ?? ''), env).replace(/\s+\n/g, '\n').trim().slice(0, 500);
    const text = [`${ICON[level] ?? ICON.warn} **Yui: ${title}**`, body ? `\n${body}` : '']
      .filter(Boolean)
      .join('\n');
    // Avisos na hora certa (modo ligar): o crítico não consulta ninguém; qualquer falha do filtro vale "enviar".
    const filtrar = filtro && modoDoFiltro(env) === 'ligar' && !critico;
    const consultar = async (extra) => {
      try { return (await filtro.filtrar({ chave: key, texto: text, confirmado, ocorrencia, ...extra }))?.acao; } catch { return 'enviar'; }
    };
    const guardado = () => {
      const i = conta ? contas[conta].indexOf(t) : -1;
      if (i >= 0) contas[conta].splice(i, 1); // o que ficou na fila não gasta o teto por hora
      audit('alert.adiado', null, { key });
      return 'adiado';
    };
    // Fase F (YUI_AVISOS_AGRUPAR=ativo): rotina vai para o resumo periódico; exceção segue o caminho de sempre. Erro = segue.
    if (agrupador) {
      let r = null;
      try { r = agrupador.receber({ chave: key, texto: text, nivel: level }); } catch { r = null; }
      if (r?.acao === 'agrupado') return guardado();
    }
    if (filtrar) {
      const acao = await consultar();
      if (acao === 'adiado') return guardado();
      if (acao === 'enviado') return true; // já saiu pela fila (só para quem pede confirmação)
    }
    try {
      await notify(ownerId, text);
      audit('alert.sent', null, { key });
      observarAviso({ chave: key, env, agora: t }); // só registra (YUI_AVISOS_FILTRO=observar); nunca lança
      return true;
    } catch (err) {
      audit('alert.fail', null, { key, error: String(err?.message ?? err).slice(0, 100) });
      if (filtrar && (await consultar({ falhou: true })) === 'adiado') return guardado();
      return false;
    }
  }

  return { alert, enabled };
}

// ── Instância do processo (configurada na inicialização) ──
let current = createAlerter();

let owner = { notify: null, ownerId: null };

export function configureAlerts(options) {
  current = createAlerter(options);
  owner = { notify: options?.notify ?? null, ownerId: options?.ownerId ?? null };
  return current;
}

/** Quebra um texto em pedaços de até `max` caracteres, preferindo cortar em quebra de linha. */
export function splitForDiscord(text, max = 1900) {
  const out = [];
  let rest = String(text ?? '');
  while (rest.length > max) {
    let cut = rest.lastIndexOf(String.fromCharCode(10), max);
    if (cut < max * 0.5) cut = rest.lastIndexOf(' ', max);
    if (cut < max * 0.5) cut = max;
    out.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) out.push(rest);
  return out;
}

/**
 * Manda uma mensagem privada ao dono (lembretes e relatório matinal). Sem cooldown e sem filtro de tamanho: quem chama
 * decide o conteúdo. Devolve true se TODAS as partes saíram; false (sem lançar erro) se o Discord não está pronto ou falhou.
 */
export async function sendOwnerMessage(text) {
  if (!owner.notify || !owner.ownerId) return false;
  try {
    for (const part of splitForDiscord(redact(String(text ?? ''), process.env))) await owner.notify(owner.ownerId, part);
    return true;
  } catch (err) {
    audit('alert.fail', null, { key: 'owner-dm', error: String(err?.message ?? err).slice(0, 100) });
    return false;
  }
}

/** Manda uma mensagem privada a UMA pessoa (lembretes dela). Mesmo contrato do sendOwnerMessage: true se tudo saiu; false (sem lançar) se não deu (DM fechada, Discord fora). */
export async function sendUserMessage(userId, text) {
  if (!owner.notify || !/^\d{5,25}$/.test(String(userId ?? ''))) return false;
  try {
    for (const part of splitForDiscord(redact(String(text ?? ''), process.env))) await owner.notify(String(userId), part);
    return true;
  } catch (err) {
    audit('alert.fail', null, { key: 'user-dm', error: String(err?.message ?? err).slice(0, 100) });
    return false;
  }
}

/** Avisa o dono (sem esperar e sem nunca lançar erro). */
export function alertOwner(key, title, detail = '', options = {}) {
  current.alert(key, title, detail, options).catch(() => {});
}

/**
 * Como `alertOwner`, mas devolve a Promise: `true` SÓ se a mensagem foi de fato enviada (`false` = desligado, no intervalo, no teto por hora ou a DM falhou;
 * 'adiado' = guardada pelo filtro, ainda não saiu: repetir depois devolve `true` quando tiver saído). Nunca lança.
 * Para quem precisa saber se o aviso chegou (o aviso de autorização expirada do Google repete até a entrega ser confirmada). Atenção: o intervalo do `key` é consumido
 * antes do envio (veja o topo), então quem repete deve usar um `cooldownMinutes` menor que o seu próprio intervalo de repetição.
 */
export function alertOwnerConfirmado(key, title, detail = '', options = {}) {
  return current.alert(key, title, detail, { ...options, confirmado: true }).catch(() => false);
}

export function alertsEnabled() {
  return current.enabled();
}

/** Esperas entre as tentativas de avisarAteEntregar: 1, 2, 4, 8 e depois a cada 10 min, por até 24 horas. */
const REPETIR_MIN_MS = 60_000;
const REPETIR_MAX_MS = 10 * 60_000;
const REPETIR_TOTAL_MS = 24 * HOUR;

/**
 * Para o aviso que não pode se perder numa DM que falhou (o cofre que não abriu na subida do cérebro, quando o bot ainda nem subiu; o banco que parou de gravar): repete até a
 * mensagem sair, por até 24 horas. Com os avisos desligados não faz nada. Nunca lança e não segura o processo aberto.
 * @returns {() => void} para de tentar
 */
export function avisarAteEntregar(key, title, detail = '', options = {}, { agendar = setTimeout, agora = Date.now } = {}) {
  const inicio = agora();
  let espera = REPETIR_MIN_MS;
  let parado = false;
  let timer = null;
  const tentar = async () => {
    if (parado || !alertsEnabled()) return;
    // O intervalo do aviso é consumido mesmo quando a DM falha: aqui ele é menor que a espera entre as tentativas, senão a repetição seria barrada por ele.
    const r = await alertOwnerConfirmado(key, title, detail, { ...options, cooldownMinutes: 0.5 });
    if (parado || r === true || r === 'adiado' || agora() - inicio >= REPETIR_TOTAL_MS) return;
    timer = agendar(tentar, espera);
    timer?.unref?.();
    espera = Math.min(REPETIR_MAX_MS, espera * 2);
  };
  tentar();
  return () => { parado = true; if (timer) clearTimeout(timer); };
}
