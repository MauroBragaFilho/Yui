// Yui Desktop, S2: o MONTADOR PURO do GET /v1/desktop/resumo (sem rede, sem disco, sem IA; recebe as leituras já feitas).
// Reaproveita a MESMA lógica do Início e do Status do painel (apps/yui-app/src/overviewLogic.ts: buildAlerts e systemSummary; estado de 3 vias com cor
// fixa de estadoLogic.ts). O painel é TypeScript no app e o servidor não o importa, então a regra está PORTADA aqui; quem mexer num lado confere o outro
// (tests/test-desktop-rotas.js tem os casos de paridade). Nada aqui inventa número: leitura que falhou vira `null` e o estado fica 'sem-leitura'.
import { describeWhen } from '../../reminders/when.js';

export const ESTADOS = Object.freeze(['ok', 'aviso', 'problema', 'sem-leitura']);
/** Retomadas da conexão do Discord: aviso só em RAJADA (6+ numa hora ou 40+ em 24 h), a mesma regra do painel e do relatório (healthReport.js). */
export const RECONEXOES_PICO_HORA = 6;
export const RECONEXOES_DIA = 40;
const MAX_ALERTAS = 12;
const MAX_LEMBRETES = 5;

const MOTIVOS_JA_COBERTOS = new Set(['discord-fora', 'sem-provedor-de-ia']);
const MOTIVOS_PROBLEMA = new Set(['sem-provedor-de-ia', 'trava-perdida', 'rota-privada-bloqueada', 'ia-local-privada-url-invalida']);

/** Texto do servidor em uma linha, sem caracteres de controle e com tamanho limitado. */
function linha(valor, max) {
  if (typeof valor !== 'string') return '';
  const t = valor.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** O nível de RAM ou disco que o SERVIDOR já mede (host.alerta.nivelRam/nivelDisco): 'ok' | 'atencao' | 'critico' | outro = sem leitura. */
export function nivelDoServidor(nivel) {
  if (nivel === 'critico') return 'danger';
  if (nivel === 'atencao') return 'warn';
  if (nivel === 'ok') return 'ok';
  return 'unknown';
}

/** O pior dos dois níveis (RAM e disco); os dois sem leitura = sem leitura. */
export function piorNivel(a, b) {
  if (a === 'danger' || b === 'danger') return 'danger';
  if (a === 'warn' || b === 'warn') return 'warn';
  if (a === 'unknown' && b === 'unknown') return 'unknown';
  return 'ok';
}

/** A IA está disponível? Os provedores do gateway (GET /v1/admin/gateway): algum alvo disponível = true; sem leitura = null. */
export function iaDisponivel(gateway) {
  const provedores = Array.isArray(gateway?.providers) ? gateway.providers : null;
  if (!provedores) return null;
  const alvos = provedores.flatMap((p) => (Array.isArray(p?.targets) ? p.targets : []));
  return alvos.some((t) => t?.available === true);
}

/** Os avisos do diagnóstico (os mesmos motivos da aba Status), sem repetir o que o resumo já mede. */
export function alertasDoDiagnostico(d) {
  if (!d || typeof d !== 'object') return [];
  const out = [];
  const vistos = new Set();
  const bancos = (Array.isArray(d.bancos?.comAlerta) ? d.bancos.comAlerta : []).slice(0, 10).map((n) => linha(n, 40)).filter(Boolean);
  for (const m of Array.isArray(d.motivos) ? d.motivos.slice(0, 20) : []) {
    const codigo = typeof m?.codigo === 'string' ? m.codigo : '';
    if (!codigo || vistos.has(codigo) || MOTIVOS_JA_COBERTOS.has(codigo)) continue;
    vistos.add(codigo);
    const texto = codigo === 'banco-com-alerta' && bancos.length
      ? `${bancos.length === 1 ? 'Banco de dados com alerta' : 'Bancos de dados com alerta'}: ${bancos.join(', ')}.`
      : linha(m?.texto, 160) || codigo;
    out.push({ level: MOTIVOS_PROBLEMA.has(codigo) ? 'danger' : 'warn', text: texto });
  }
  const rec = Number.isFinite(d.erros?.reconexoesDoDiscord24h) ? Math.round(d.erros.reconexoesDoDiscord24h) : 0;
  const pico = Number.isFinite(d.erros?.reconexoesPicoUmaHora) ? Math.round(d.erros.reconexoesPicoUmaHora) : 0;
  if (pico >= RECONEXOES_PICO_HORA) out.push({ level: 'warn', text: `${pico} reconexões do Discord numa mesma hora (a rede da máquina da Yui pode estar instável).` });
  else if (rec >= RECONEXOES_DIA) out.push({ level: 'warn', text: `${rec} reconexões do Discord nas últimas 24 h (a rede da máquina da Yui pode estar instável).` });
  return out;
}

/** Menos de 2 dias para os 7 do modo Testando: o painel avisa (o mesmo número de contasLogic.ts: AVISO_DE_VENCIMENTO_MS). */
export const AVISO_DE_VENCIMENTO_MS = 2 * 86_400_000;

/** "em 1 dia e 3 h", "em 5 h", "em 40 min" (a mesma frase do painel). */
function faltam(ms) {
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 60) return `em ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `em ${h} h`;
  const d = Math.floor(h / 24);
  const r = h % 24;
  return `em ${d} dia${d === 1 ? '' : 's'}${r ? ` e ${r} h` : ''}`;
}

/**
 * Os avisos do Google (GET /v1/admin/google, a mesma leitura do painel), portados de alertasDoGoogle (apps/yui-app/src/contasLogic.ts).
 * Lista vazia = nada a avisar (desligado, sem leitura ou tudo certo).
 */
export function alertasDoGoogle(g, agora = new Date()) {
  if (!g || typeof g !== 'object' || g.ligado !== true) return [];
  if (g.motivoDeAutorizar === 'recusada') return [{ level: 'danger', text: 'O Google recusou a autorização guardada: a Agenda e as Tarefas pararam. Autorize de novo (scripts/google-autorizar.mjs).' }];
  if (g.motivoDeAutorizar === 'sem-arquivo') return [{ level: 'danger', text: 'O Google está ligado, mas falta a autorização (rode scripts/google-autorizar.mjs).' }];
  if (g.precisaAutorizar || !g.conectado) return [{ level: 'danger', text: 'O arquivo da autorização do Google não pôde ser lido: autorize de novo (scripts/google-autorizar.mjs).' }];
  const out = [];
  if (g.renovacaoFalhou) out.push({ level: 'warn', text: `A renovação do acesso ao Google falhou${g.ultimoErro?.codigo === 'rede' ? ' (rede)' : ''}. A Yui tenta de novo sozinha; se continuar, a Agenda para.` });
  const vence = Date.parse(String(g.venceEm ?? ''));
  if (!Number.isNaN(vence)) {
    const resta = vence - agora.getTime();
    const renovou = Date.parse(String(g.ultimaRenovacaoEm ?? ''));
    if (resta <= 0) {
      if (Number.isNaN(renovou) || renovou < vence) out.push({ level: 'danger', text: 'A autorização do Google passou dos 7 dias do modo Testando: se a Agenda parou, autorize de novo (scripts/google-autorizar.mjs).' });
    } else if (resta < AVISO_DE_VENCIMENTO_MS) {
      out.push({ level: 'warn', text: `A autorização do Google vence ${faltam(resta)} (modo Testando): renove com scripts/google-autorizar.mjs antes que a Agenda pare.` });
    }
  }
  return out;
}

/** Os alertas, com o que a API mediu (a mesma ordem do painel). `level` interno: 'warn' | 'danger'. */
export function montarAlertas({ discordOnline, aiOk, hostLevel, problemas = null, diagnostico = null, google = null, agora = new Date() }) {
  const out = [];
  if (!discordOnline) out.push({ level: 'danger', text: 'O Discord está desconectado.' });
  if (aiOk === false) out.push({ level: 'danger', text: 'Nenhum provedor de IA está disponível.' });
  if (hostLevel === 'danger') out.push({ level: 'danger', text: 'O computador está abaixo do limite de RAM ou de disco livre (o mesmo do alerta por DM).' });
  else if (hostLevel === 'warn') out.push({ level: 'warn', text: 'Atenção preventiva: o computador está perto do limite de RAM ou de disco livre (o alerta por DM ainda não saiu).' });
  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
  const n = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
  if (n(problemas?.loginFail)) out.push({ level: 'warn', text: `${plural(n(problemas.loginFail), 'tentativa de login recusada', 'tentativas de login recusadas')} nas últimas 24 h.` });
  if (n(problemas?.toolError)) out.push({ level: 'warn', text: `${plural(n(problemas.toolError), 'ferramenta com erro', 'ferramentas com erro')} nas últimas 24 h.` });
  if (n(problemas?.toolDenied)) out.push({ level: 'warn', text: `${plural(n(problemas.toolDenied), 'ferramenta negada', 'ferramentas negadas')} nas últimas 24 h.` });
  if (n(problemas?.alertFail)) out.push({ level: 'danger', text: `${plural(n(problemas.alertFail), 'aviso ao dono que não foi entregue', 'avisos ao dono que não foram entregues')} nas últimas 24 h.` });
  out.push(...alertasDoDiagnostico(diagnostico));
  out.push(...alertasDoGoogle(google, agora));
  return out;
}

/** A frase do topo (a mesma do painel): diz a verdade sobre o estado, sem prometer "tudo certo" quando não está. */
export function fraseDoEstado({ discordOnline, aiOk, hostLevel, alertas = [] }) {
  const problems = [];
  if (!discordOnline) problems.push('o Discord está desconectado');
  if (aiOk === false) problems.push('nenhum provedor de IA está disponível');
  if (hostLevel === 'danger') problems.push('o computador está abaixo do limite de RAM ou de disco livre');
  const perigos = alertas.filter((a) => a.level === 'danger').length;
  const avisos = alertas.length - perigos;
  if (problems.length === 0 && perigos === 0) {
    const watch = hostLevel === 'warn' ? ' O computador está perto do limite de RAM ou de disco livre (atenção preventiva, sem alerta por DM); vale ficar de olho.' : '';
    if (avisos > 0) return { estado: 'aviso', frase: `Estou funcionando, mas há ${avisos === 1 ? '1 aviso' : `${avisos} avisos`} nos alertas abaixo.${watch}` };
    const semLeitura = [aiOk === null || aiOk === undefined ? 'da IA' : '', hostLevel === 'unknown' ? 'da RAM e do disco' : ''].filter(Boolean);
    if (semLeitura.length > 0) return { estado: 'sem-leitura', frase: `Estou no ar, mas ainda sem leitura ${semLeitura.join(' e ')}; não dá para confirmar que está tudo operacional.` };
    return { estado: 'ok', frase: `Estou funcionando normalmente. Todos os sistemas principais estão operacionais.${watch}` };
  }
  if (problems.length === 0) return { estado: 'problema', frase: `Preciso de atenção: ${perigos === 1 ? 'há 1 problema' : `há ${perigos} problemas`} nos alertas abaixo.` };
  const juntos = problems.length === 1 ? problems[0] : `${problems.slice(0, -1).join(', ')} e ${problems[problems.length - 1]}`;
  return { estado: 'problema', frase: `Preciso de atenção: ${juntos}.` };
}

export const FRASE_SEM_LEITURA = 'Ainda sem leitura do estado da Yui; não dá para confirmar que está tudo operacional.';

const inteiro = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

/**
 * Monta o corpo do GET /v1/desktop/resumo. Tudo vem pronto de fora; nada aqui lê disco, rede ou IA.
 * @param {object} e
 * @param {object|null} e.overview     GET /v1/admin/overview (discord, host.alerta, problems, uptimeSeconds) ou null (sem leitura)
 * @param {object|null} e.gateway      GET /v1/admin/gateway ou null
 * @param {object|null} e.diagnostico  GET /v1/admin/diagnostico ou null
 * @param {object|null} e.google       GET /v1/admin/google (a vista do painel) ou null
 * @param {Array}       e.lembretes    lembretes do dono (do mais cedo ao mais tarde): { id, text, at }
 * @param {number}      e.autorizacoesDesktop  pedidos pendentes do autorizador do desktop
 * @param {number}      e.planos               planos aguardando a decisão do dono
 * @param {{decisoesHoje:number,negadasHoje:number}} e.guarda
 * @param {string|null} e.versao
 * @param {Date}        e.agora
 */
export function montarResumo({ overview = null, gateway = null, diagnostico = null, google = null, lembretes = [], autorizacoesDesktop = 0, planos = 0, guarda = null, versao = null, agora = new Date() } = {}) {
  const lido = overview && typeof overview === 'object';
  const discordOnline = lido ? overview.discord?.online === true : false;
  const aiOk = iaDisponivel(gateway);
  const hostLevel = lido ? piorNivel(nivelDoServidor(overview.host?.alerta?.nivelRam), nivelDoServidor(overview.host?.alerta?.nivelDisco)) : 'unknown';
  const alertasInternos = lido ? montarAlertas({ discordOnline, aiOk, hostLevel, problemas: overview.problems, diagnostico, google, agora }) : [];
  const { estado, frase } = lido ? fraseDoEstado({ discordOnline, aiOk, hostLevel, alertas: alertasInternos }) : { estado: 'sem-leitura', frase: FRASE_SEM_LEITURA };
  const subiuHa = lido && Number.isFinite(overview.uptimeSeconds) ? overview.uptimeSeconds : null;
  return {
    yui: {
      estado,
      frase,
      versao: typeof versao === 'string' && versao ? versao.slice(0, 12) : null,
      noArDesde: subiuHa === null ? null : new Date(agora.getTime() - subiuHa * 1000).toISOString(),
    },
    alertas: alertasInternos.slice(0, MAX_ALERTAS).map((a) => ({ nivel: a.level === 'danger' ? 'problema' : 'aviso', texto: a.text })),
    pendencias: { autorizacoesDesktop: inteiro(autorizacoesDesktop), planos: inteiro(planos) },
    proximosLembretes: (Array.isArray(lembretes) ? lembretes : []).slice(0, MAX_LEMBRETES).map((r) => ({
      id: r.id, texto: String(r.text ?? ''), quando: r.at, quandoTexto: describeWhen(new Date(r.at), agora),
    })),
    guarda: { decisoesHoje: inteiro(guarda?.decisoesHoje), negadasHoje: inteiro(guarda?.negadasHoje) },
  };
}

/**
 * Conta as decisões de HOJE no registro do autorizador (logs/desktop.jsonl: uma linha JSON por decisão, com `ts` e `decisao`).
 * `chaveDeHoje(date)` devolve o dia no fuso do dono; linhas ilegíveis ou de outro dia são ignoradas.
 */
export function contarDecisoesDeHoje(texto, { agora = new Date(), chaveDoDia } = {}) {
  const hoje = chaveDoDia(agora);
  let decisoes = 0; let negadas = 0;
  for (const l of String(texto ?? '').split('\n')) {
    if (!l.startsWith('{')) continue;
    let r;
    try { r = JSON.parse(l); } catch { continue; }
    const t = Date.parse(r?.ts);
    if (!Number.isFinite(t) || chaveDoDia(new Date(t)) !== hoje) continue;
    if (!['allow', 'ask', 'deny'].includes(r.decisao)) continue;
    decisoes += 1;
    if (r.decisao === 'deny') negadas += 1;
  }
  return { decisoesHoje: decisoes, negadasHoje: negadas };
}
