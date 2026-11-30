/**
 * Resumo LEVE da Yui para a Central do painel (painel v2, etapa 4): GET /v1/painel/resumo.
 *
 * Em vez de o painel fazer 7 consultas a cada 30 segundos, uma só chamada junta o que já existe, SEM IA e sem trabalho novo:
 * overview, gateway, diagnóstico, planos, Google, live, rádio, lembretes e tarefas. Cada fonte é lida em paralelo, com limite de tempo
 * (`timeoutMs`) e falha isolada: o que não respondeu vira `null` e entra em `fontes` como false (o painel mostra "sem leitura", nunca um
 * verde inventado). O resultado fica 4 s em cache (o painel pede a cada 30 s; várias abas não multiplicam a leitura).
 *
 * Módulo PURO: não lê disco, rede nem variável de ambiente. As fontes chegam de fora (`fontes`), o relógio também (`agora`), e por isso
 * dá para testar sem servidor. Só o dono usa (o servidor confere o papel e o motor de políticas decide pela ação `painel.resumo`).
 *
 * O que sai é só FATO e CONTAGEM (nada de texto de conversa, nome de quem escreveu, argumento de plano nem segredo): as frases da Central
 * ("Estou bem", "Preciso de você") são montadas pelo painel a partir daqui (apps/yui-app/src/centralLogic.ts).
 */

export const FONTES_DO_RESUMO = Object.freeze(['overview', 'gateway', 'diagnostico', 'planos', 'google', 'live', 'radio', 'lembretes', 'tarefas']);

const PADRAO = Object.freeze({ timeoutMs: 250, cacheMs: 4000 });

/** Lê uma fonte com limite de tempo; qualquer falha (erro, recusa ou demora) vira `null`. */
async function lerComPrazo(fn, ctx, timeoutMs) {
  let timer;
  try {
    const prazo = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('prazo')), timeoutMs); });
    return await Promise.race([Promise.resolve().then(() => fn(ctx)), prazo]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const inteiro = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.floor(Number(v)) : 0);
const lista = (v) => (Array.isArray(v) ? v : []);
const iso = (v) => { const t = Date.parse(v); return Number.isNaN(t) ? null : new Date(t).toISOString(); };

/** Estados de plano que esperam uma decisão do dono. */
const PLANO_ESPERA_DECISAO = new Set(['aguardando']);
/** Estados de tarefa: esperando o aval do dono, parada com problema, e rodando ou na fila (pausada pelo dono não conta). */
const TAREFA_ESPERA_DONO = new Set(['proposta', 'aguardando_aprovacao']);
const TAREFA_PARADA = new Set(['bloqueada', 'falhou']);
const TAREFA_ATIVA = new Set(['pronta', 'executando', 'verificando', 'aguardando_dependencia']);

/**
 * Junta as leituras no formato do resumo. `lidas` tem uma chave por fonte (null = não respondeu).
 * Só números, palavras fixas e os campos que cada vista já entrega ao painel.
 */
export function montarResumo(lidas = {}, agora = Date.now()) {
  const L = lidas || {};
  const fontes = Object.fromEntries(FONTES_DO_RESUMO.map((k) => [k, L[k] != null]));

  const ov = L.overview;
  const overview = ov ? {
    uptimeSeconds: inteiro(ov.uptimeSeconds),
    memoryMB: inteiro(ov.memoryMB),
    discord: { online: ov.discord?.online === true, tag: typeof ov.discord?.tag === 'string' ? ov.discord.tag.slice(0, 40) : null, guilds: inteiro(ov.discord?.guilds) },
    bans: { users: inteiro(ov.bans?.users), guilds: inteiro(ov.bans?.guilds), channels: inteiro(ov.bans?.channels) },
    memoryUsers: ov.memoryUsers === null || ov.memoryUsers === undefined ? null : inteiro(ov.memoryUsers),
    ownerName: typeof ov.ownerName === 'string' ? ov.ownerName.slice(0, 40) : null,
    host: ov.host ?? null,
    activity: lista(ov.activity).slice(0, 8).map((e) => ({ ts: iso(e?.ts), event: String(e?.event ?? '').slice(0, 80), role: e?.role ?? null, platform: e?.platform ?? null })),
    interactions: ov.interactions ?? null,
    problems: ov.problems ?? null,
    retention: ov.retention ? { ownerPermanent: ov.retention.ownerPermanent === true, othersPermanent: ov.retention.othersPermanent === true, othersDays: Number.isFinite(Number(ov.retention.othersDays)) ? inteiro(ov.retention.othersDays) : null } : null,
    flags: ov.flags ? { readOnly: ov.flags.readOnly === true, memoryEnabled: ov.flags.memoryEnabled === true, pcToolsEnabled: ov.flags.pcToolsEnabled === true } : null,
    cerebro: ov.cerebro ? { botConectado: ov.cerebro.botConectado === true } : null,
  } : null;

  const gw = L.gateway;
  const provedores = gw ? lista(gw.providers) : null;
  const ia = provedores ? {
    total: provedores.length,
    ativos: provedores.filter((p) => lista(p?.targets).some((t) => t?.available)).length,
  } : null;

  const dg = L.diagnostico;
  const diagnostico = dg ? {
    estado: ['ok', 'atencao', 'problema'].includes(dg.estado) ? dg.estado : null,
    motivos: lista(dg.motivos).slice(0, 20).map((m) => ({ codigo: String(m?.codigo ?? '').slice(0, 60), texto: String(m?.texto ?? '').slice(0, 200) })),
    bancosComAlerta: lista(dg.bancos?.comAlerta).slice(0, 10).map((n) => String(n).slice(0, 40)),
    reconexoesDoDiscord24h: Number.isFinite(Number(dg.erros?.reconexoesDoDiscord24h)) ? inteiro(dg.erros.reconexoesDoDiscord24h) : null,
    reconexoesPicoUmaHora: Number.isFinite(Number(dg.erros?.reconexoesPicoUmaHora)) ? inteiro(dg.erros.reconexoesPicoUmaHora) : null,
  } : null;

  const pl = L.planos;
  const planosEmEspera = pl ? lista(pl.planos).filter((p) => PLANO_ESPERA_DECISAO.has(p?.estado)) : null;
  const planos = pl ? {
    ligado: pl.ligado === true,
    painel: pl.painel === true,
    aguardando: planosEmEspera.length,
    maisAntigoEm: planosEmEspera.map((p) => iso(p.criadoEm)).filter(Boolean).sort()[0] ?? null,
  } : null;

  const tf = L.tarefas;
  const tarefasTodas = tf ? lista(tf.objetivos).flatMap((o) => lista(o?.tarefas)) : null;
  const tarefas = tf ? {
    ligado: tf.ligado === true,
    objetivos: lista(tf.objetivos).length,
    aguardandoAprovacao: tarefasTodas.filter((t) => TAREFA_ESPERA_DONO.has(t?.estado)).length,
    ativas: tarefasTodas.filter((t) => TAREFA_ATIVA.has(t?.estado)).length,
    paradas: tarefasTodas.filter((t) => TAREFA_PARADA.has(t?.estado)).length,
  } : null;

  const lm = L.lembretes;
  const futuros = lm ? lista(lm.reminders).map((r) => ({ id: inteiro(r?.id), text: String(r?.text ?? '').slice(0, 120), at: iso(r?.at) })).filter((r) => r.at) : null;
  const lembretes = lm ? {
    total: lista(lm.reminders).length,
    atrasados: futuros.filter((r) => Date.parse(r.at) < agora).length,
    proximos: futuros.filter((r) => Date.parse(r.at) >= agora).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(0, 3),
  } : null;

  const rd = L.radio;
  const radio = rd ? {
    sessoes: lista(rd.sessions).slice(0, 10).map((s) => ({
      guildName: s?.guildName == null ? null : String(s.guildName).slice(0, 60),
      voiceChannel: s?.voiceChannel == null ? null : String(s.voiceChannel).slice(0, 60),
      connected: s?.connected === true,
      status: typeof s?.status === 'string' ? s.status.slice(0, 20) : null,
      current: s?.current?.title ? { title: String(s.current.title).slice(0, 80) } : null,
    })),
  } : null;

  return {
    versao: 1,
    geradoEm: new Date(agora).toISOString(),
    fontes,
    // quantas fontes responderam: o painel diz "leitura parcial" quando faltou alguma
    fontesLidas: Object.values(fontes).filter(Boolean).length,
    overview,
    ia,
    diagnostico,
    google: L.google ?? null,
    live: L.live ?? null,
    radio,
    planos,
    tarefas,
    lembretes,
  };
}

/**
 * Cria o serviço do resumo. `fontes` = { overview(ctx), gateway(ctx), ... } (as mesmas leituras que o painel já tinha, uma por chave de
 * FONTES_DO_RESUMO; fonte ausente = sem leitura). `agora` devolve o relógio em ms (para teste).
 */
export function criarResumoDaYui({ fontes = {}, agora = Date.now, timeoutMs = PADRAO.timeoutMs, cacheMs = PADRAO.cacheMs } = {}) {
  let guardado = null; // { em, valor }
  let voando = null; // a leitura em andamento (pedidos juntos dividem a mesma)

  async function ler(ctx) {
    const entradas = await Promise.all(FONTES_DO_RESUMO.map(async (k) => {
      const fn = fontes[k];
      return [k, typeof fn === 'function' ? await lerComPrazo(fn, ctx, timeoutMs) : null];
    }));
    return montarResumo(Object.fromEntries(entradas), agora());
  }

  return {
    async resumo(ctx) {
      const t = agora();
      if (guardado && t - guardado.em < cacheMs) return guardado.valor;
      if (!voando) {
        voando = ler(ctx).then((valor) => { guardado = { em: agora(), valor }; return valor; }).finally(() => { voando = null; });
      }
      return voando;
    },
    limparCache() { guardado = null; },
  };
}
