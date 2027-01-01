import nodeCron from 'node-cron';
import { alertOwner } from '../core/alerts.js';
import { newswireEngine } from '../engines/newswire/index.js';
import { gtaoEngine } from '../engines/gtao/index.js';
import { youtubeEngine } from '../engines/youtube/index.js';
import { aoEventosDoYoutube } from '../core/presencaViva/youtubeGancho.js';
import { relatarGastoDoAvisador, relatarLiveEvento } from '../core/liveAmigos/porta.js';
import { twitchEngine } from '../engines/twitch/index.js';
import { discordPublisher } from '../discord/publisher.js';
import { config } from '../config/index.js';
import { logger } from '../utils/logger.js';
import { getCurrentWeekKey } from '../utils/weekKey.js';
import { weeklyService } from '../engines/gtao/systems/weekly/service.js';
import { memory } from '../core/index.js';
import { startReminderService } from '../reminders/service.js';
import { guardedJob } from '../core/security/jobGuard.js';
import { guildRepository } from '../database/repositories/guildRepo.js';
import { publicationRepository } from '../database/repositories/publicationRepo.js';
import { gtaoRepository } from '../database/repositories/gtaoRepo.js';
import { youtubeRepository } from '../database/repositories/youtubeRepo.js';
import { registrarRecarga } from '../core/recargaAoVivo.js';
import { foraDoArLigado, vigiarVolta } from '../core/foraDoAr/servico.js';

/** Converte "a cada N minutos" em cron válido (o passo de minutos só vai até 59). */
export function minutesToCron(minutes) {
  const n = Math.max(1, Math.floor(minutes));
  if (n < 60) return `*/${n} * * * *`;
  const hours = Math.min(24, Math.round(n / 60));
  return hours >= 24 ? '0 0 * * *' : `0 */${hours} * * *`;
}

// ── Reset diário atrasado ──
// O reset sai às 06:00 UTC (02:00 em Cuiabá). Se o bot estava fora nessa hora, na subida publica UMA vez o do dia (o que já saiu em cada servidor fica registrado
// no banco, e o publicador não repete). Uma vez por dia, para não insistir se um servidor falha sempre. Com YUI_FORA_DO_AR=ativo, também quando o computador volta de um sono.
export const HORA_DO_RESET_UTC = 6;
let diarioAtrasadoTentado = ''; // o dia (UTC) da última tentativa
export function limparDiarioAtrasadoParaTestes() { diarioAtrasadoTentado = ''; }
/** @returns {Promise<{ acao: 'nada' | 'publicado' | 'sem-dados', motivo?: string, publicados?: number }>} */
export async function recuperarDiarioAtrasado({
  client, agora = new Date(), guildas = () => guildRepository.getAll(), jaPublicado = (...a) => publicationRepository.isPublished(...a),
  snapshot = (dia) => gtaoRepository.getDaily(dia)?.data ?? null, coletar = () => gtaoEngine.collectDaily(), publicar = (c, d) => discordPublisher.publishDaily(c, d), log = logger,
} = {}) {
  const dia = agora.toISOString().split('T')[0];
  if (diarioAtrasadoTentado === dia) return { acao: 'nada', motivo: 'ja-tentado' };
  if (agora.getUTCHours() < HORA_DO_RESET_UTC) return { acao: 'nada', motivo: 'antes-da-hora' };
  const faltam = guildas().filter((g) => g.daily_channel_id && !jaPublicado('daily', dia, g.guild_id));
  if (faltam.length === 0) return { acao: 'nada', motivo: 'ja-publicado' };
  diarioAtrasadoTentado = dia;
  const dados = snapshot(dia) ?? await coletar();
  if (!dados) return { acao: 'sem-dados' };
  const publicados = await publicar(client, dados);
  log.info(`[Scheduler] Reset Diário atrasado (${dia}): ${publicados} publicação(ões).`);
  return { acao: 'publicado', publicados };
}

// ── Avisos do YouTube que não saíram ──
// O motor marca o vídeo como "visto" ao montar o evento, antes de publicar. Se o Discord falha, o aviso se perderia: então o evento fica numa fila em memória e
// é tentado de novo nas passadas seguintes (no máximo MAX_TENTATIVAS_YOUTUBE no total, para um canal que falha sempre não repetir para sempre).
// O publicador não repete o que já saiu em cada servidor, então tentar de novo é seguro.
export const MAX_TENTATIVAS_YOUTUBE = 3;
const filaYoutube = new Map(); // `${videoId}:${type}` -> { event, tentativas }
export function limparFilaYoutubeParaTestes() { filaYoutube.clear(); }
export function tamanhoDaFilaYoutube() { return filaYoutube.size; }
/** Algum servidor inscrito ainda não recebeu este vídeo? Live fica de fora: repetir o aviso fora de ordem (agendada depois de ao vivo) confunde mais do que ajuda. */
export function faltaPublicarYoutube(event, { inscricoes = (id) => youtubeRepository.getSubscriptionsByChannel(id), jaPublicado = (...a) => publicationRepository.isPublished(...a) } = {}) {
  if (event?.type !== 'video' && event?.type !== 'short') return false;
  const chave = event.type === 'video' ? 'notify_videos' : 'notify_shorts';
  return inscricoes(event.channelId).some((s) => s[chave] === 1 && !jaPublicado('youtube', `${event.videoId}:${event.type}`, s.guild_id));
}
export async function publicarEventosDoYoutube(client, events, { publicar = (c, e) => discordPublisher.publishYoutubeEvent(c, e), falta = faltaPublicarYoutube, log = logger, maxTentativas = MAX_TENTATIVAS_YOUTUBE } = {}) {
  const lote = [...filaYoutube.values()].map((x) => x.event);
  for (const e of events) if (!filaYoutube.has(`${e.videoId}:${e.type}`)) lote.push(e);
  for (const event of lote) {
    const chave = `${event.videoId}:${event.type}`;
    try { await publicar(client, event); } catch (err) { log.warn(`[Scheduler] Falha ao publicar o aviso do YouTube (${event.type}): ${err.message}`); }
    let pendente = false;
    try { pendente = falta(event); } catch { /* sem como saber: não insiste */ }
    if (!pendente) { filaYoutube.delete(chave); continue; }
    const tentativas = (filaYoutube.get(chave)?.tentativas ?? 0) + 1;
    if (tentativas >= maxTentativas) { filaYoutube.delete(chave); log.warn(`[Scheduler] Aviso do YouTube (${event.type}) sem publicar depois de ${tentativas} tentativas; desisto.`); } else filaYoutube.set(chave, { event, tentativas });
  }
}

/** As chaves do painel que o agendador do bot sabe religar sem reiniciar (recarga, etapa 2): cada uma religa só a própria tarefa. */
export const CHAVES_DO_AGENDADOR = Object.freeze({
  newswire: ['NEWSWIRE_ENABLED'],
  semanal: ['GTA_WEEKLY_ENABLED'],
  youtube: ['YOUTUBE_INTERVAL_MINUTES'],
  twitch: ['TWITCH_INTERVAL_MINUTES'],
});

/**
 * @param {import('discord.js').Client} client
 * @param {{ reminders?: boolean, memoryPurge?: boolean, cron?: { schedule: Function }, timers?: { setTimeout: Function, clearTimeout: Function, setInterval?: Function, clearInterval?: Function } }} [options] com o cérebro
 *   separado (YUI_CEREBRO_EXTERNO=true) os lembretes, o relatório matinal e a limpeza da memória rodam NO CÉREBRO (dono do lembretes.json e dos bancos de memória):
 *   o bot passa `false` nos dois. O padrão (processo único) é tudo aqui, como sempre. `cron` e `timers` só são trocados nos testes.
 * @returns {{ parar: () => void }} para tudo o que foi agendado aqui e tira os registros de recarga (testes e encerramento)
 */
export function startScheduler(client, { reminders = true, memoryPurge = true, cron = nodeCron, timers = { setTimeout, clearTimeout, setInterval, clearInterval } } = {}) {
  logger.info('[Scheduler] Inicializando agendador central de tarefas em UTC...');
  // Toda tarefa agendada passa pelo motor de políticas (jobGuard): em observe só registra, em enforce só roda se permitido.
  const schedule = (name, expr, fn, options) => cron.schedule(expr, guardedJob(name, fn), options);
  // Um temporizador de espera que nunca segura o processo e que a recarga consegue cancelar.
  const esperar = (fn, ms) => {
    const h = timers.setTimeout(fn, ms);
    h?.unref?.();
    return { stop: () => timers.clearTimeout(h) };
  };
  // As tarefas de cada parte que o painel pode mudar (recarga, etapa 2): parar uma parte não mexe nas outras.
  const tarefas = { newswire: [], semanal: [], youtube: [], twitch: [] };
  const pararParte = (parte) => { for (const t of tarefas[parte].splice(0)) { try { t?.stop?.(); } catch { /* já parada */ } } };
  const fixas = [];

  // 1-2. Newswire automático (notícias + checagem periódica)
  //      Desativado por padrão (NEWSWIRE_ENABLED=false). Ative no .env (ou no painel) se
  //      quiser que o bot publique notícias do Newswire automaticamente.
  const agendarNewswire = () => {
    if (!config.newswire.enabled) {
      logger.info('[Scheduler] Newswire automático desativado (NEWSWIRE_ENABLED=false). Disponível via /gta-semanal fonte:newswire.');
      logger.info('[Scheduler] Newswire semanal desativado. Fonte primária: Reddit (task 4.5).');
      return;
    }
    // 1. Verificação suave inicial do Newswire (Catch-up com delay de 2 minutos após o bot subir ou o painel ligar)
    tarefas.newswire.push(esperar(async () => {
      try {
        logger.info('[Scheduler] ⏳ Executando primeira checagem de sincronização do Newswire (delay inicial)...');
        const unpostedNews = await newswireEngine.checkLatestNews();
        if (unpostedNews.length > 0) {
          logger.info(`[Scheduler] Publicando ${unpostedNews.length} notícia(s) acumulada(s)...`);
          await discordPublisher.publishNews(client, unpostedNews);
        }
      } catch (err) {
        logger.warn(`[Scheduler] Falha na sincronização inicial do Newswire: ${err.message}`);
      }
    }, 2 * 60 * 1000));

    // 2. Verificação periódica do Rockstar Newswire (Default: a cada 30 minutos)
    const newswireCronExpr = minutesToCron(config.newswire.intervalMinutes);
    tarefas.newswire.push(schedule('scheduler.newswire', newswireCronExpr, async () => {
      try {
        logger.info('[Scheduler] Disparando checagem agendada do Newswire...');
        const newArticles = await newswireEngine.checkLatestNews();
        if (newArticles.length > 0) {
          await discordPublisher.publishNews(client, newArticles);
        }
      } catch (err) {
        logger.error(`[Scheduler] Erro na tarefa do Newswire: ${err.message}`);
      }
    }));
    logger.info(`[Scheduler] Agendamento do Newswire configurado para rodar a cada ${config.newswire.intervalMinutes} minutos.`);

    // 4. Verificação de Atualização Semanal via Newswire (quarta e quinta, a cada hora entre 09:00 e 20:00 UTC)
    //    DESATIVADO por padrão. O Reddit (task 4.5) é a fonte primária agora.
    //    Ative com NEWSWIRE_ENABLED=true se quiser manter o Newswire como fallback automático.
    tarefas.newswire.push(schedule('scheduler.weekly_newswire', '0 9-20 * * 3,4', async () => {
      try {
        logger.info('[Scheduler] Disparando checagem semanal via Newswire (quarta/quinta)...');
        const weeklyData = await gtaoEngine.collectWeekly({ source: 'newswire' });
        if (weeklyData) {
          const weekKey = getCurrentWeekKey();
          await discordPublisher.publishWeekly(client, weeklyData, weekKey);
        }
      } catch (err) {
        logger.error(`[Scheduler] Erro na tarefa Semanal (Newswire): ${err.message}`);
      }
    }, {
      timezone: 'UTC',
    }));
    logger.info('[Scheduler] Monitoramento semanal via Newswire (quartas e quintas) ativo.');
  };
  agendarNewswire();

  // 2.5 Limpeza diária da memória temporária expirada (Yui Core). Com o cérebro separado ela roda no cérebro.
  if (memoryPurge) {
    fixas.push(schedule('scheduler.memory_purge', '30 5 * * *', () => {
      try {
        const removed = memory.purgeExpired();
        logger.info(`[Scheduler] Memória temporária: ${removed} lembrança(s) expirada(s) removida(s).`);
      } catch (err) {
        logger.error(`[Scheduler] Erro ao limpar memória expirada: ${err.message}`);
        alertOwner('memory-purge', 'Falha ao limpar a memória temporária', err.message, { cooldownMinutes: 360 });
      }
    }, { timezone: 'UTC' }));
  } else {
    logger.info('[Scheduler] Limpeza da memória: roda no cérebro (dono dos bancos de memória).');
  }

  // 3. Reset Diário do GTA Online às 06:00 UTC pontualmente
  fixas.push(schedule('scheduler.daily', '0 6 * * *', async () => {
    try {
      logger.info('[Scheduler] ⏰ Disparando tarefa do Reset Diário do GTA Online (06:00 UTC)...');
      const dailyData = await gtaoEngine.collectDaily();
      if (dailyData) {
        await discordPublisher.publishDaily(client, dailyData);
      }
    } catch (err) {
      logger.error(`[Scheduler] Erro na tarefa de Reset Diário: ${err.message}`);
    }
  }, {
    timezone: 'UTC',
  }));
  logger.info('[Scheduler] Reset Diário do GTA Online agendado para 06:00 UTC.');
  // se o bot estava fora às 06:00 UTC, publica o do dia na subida (uma vez); sem o delay o Discord ainda nem conectou
  const conferirDiario = guardedJob('scheduler.daily', async () => {
    try { await recuperarDiarioAtrasado({ client }); } catch (err) { logger.warn(`[Scheduler] Reset Diário atrasado falhou: ${err.message}`); }
  });
  fixas.push(esperar(conferirDiario, 90 * 1000));
  // o computador dormiu às 06:00 UTC e este processo só ficou parado: a subida não acontece, então confere na volta (com o mesmo tempo para o Discord reconectar)
  if (foraDoArLigado()) {
    let espera = null;
    fixas.push(vigiarVolta({ relogio: timers, aoVoltar: () => { espera?.stop(); espera = esperar(conferirDiario, 90 * 1000); } }), { stop: () => espera?.stop() });
  }

  // 4.5 Weekly do r/gtaonline (fonte Reddit) — polling configurável.
  //     Usa o scheduler central (node-cron) existente; NÃO cria um sistema
  //     paralelo de timers. Uma flag evita execuções simultâneas do mesmo
  //     ciclo (rate limit / processos duplicados). A flag e a reserva ficam fora da parte religável: uma recarga no meio de um ciclo não abre outro.
  let weeklyRunning = false;
  let lastFallbackTry = 0; // a reserva (GTABase, site de terceiros) é consultada no máximo a cada 55 min
  const runWeeklyCheck = async () => {
    if (weeklyRunning) {
      logger.info('[Weekly] Ciclo anterior ainda em execução; ignorando novo ciclo.');
      return;
    }
    weeklyRunning = true;
    try {
      logger.info('[Weekly] Consultando Reddit (ciclo agendado)...');
      const result = await weeklyService.checkForUpdates({
        onNew: async (weekly) => {
          await discordPublisher.publishWeeklyReddit(client, weekly);
        },
      });
      if (result.status === 'published') {
        logger.info(`[Weekly] Weekly novo publicado (${result.id}).`);
      } else if (['error', 'none'].includes(result.status) && config.weekly.gtabaseFallback && Date.now() - lastFallbackTry > 55 * 60 * 1000) {
        // Reddit sem resposta (403, cooldown) ou sem post: tenta a reserva (GTABase) uma vez por hora, só se a semana ainda não saiu.
        lastFallbackTry = Date.now();
        const fallback = await weeklyService.checkFallbackSource({
          onNew: async (weekly) => { await discordPublisher.publishWeeklyReddit(client, weekly); },
        });
        if (fallback.status === 'published') logger.info(`[Weekly] Weekly novo publicado pela reserva (${fallback.id}).`);
        weeklyService.avisarSeAtrasou(fallback);
      }
    } catch (err) {
      logger.error(`[Weekly] Falha no ciclo: ${err.message}`);
      alertOwner('weekly', 'Falha ao buscar o evento semanal', err.message, { cooldownMinutes: 180 });
    } finally {
      weeklyRunning = false;
    }
  };

  const agendarSemanal = () => {
    if (config.weekly.enabled && config.weekly.intervalMinutes > 0) {
      // Sincronização inicial com delay, para não competir com o Newswire no boot.
      tarefas.semanal.push(esperar(() => {
        runWeeklyCheck().catch(() => null);
      }, 3 * 60 * 1000));

      const weeklyCronExpr = minutesToCron(config.weekly.intervalMinutes);
      tarefas.semanal.push(schedule('scheduler.weekly', weeklyCronExpr, runWeeklyCheck));
      logger.info(
        `[Scheduler] Weekly Reddit configurado para rodar a cada ${config.weekly.intervalMinutes} minutos.`
      );
    } else {
      logger.warn(
        `[Scheduler] Weekly Reddit desativado (GTA_WEEKLY_ENABLED=false ou GTA_WEEKLY_INTERVAL_MINUTES=0).`
      );
    }
  };
  agendarSemanal();

  // 5. Verificação periódica do YouTube (Default: a cada 5 minutos)
  let ultimoCicloRelatado = 0;
  const agendarYoutube = () => {
    if (config.youtube.intervalMinutes > 0) {
      const youtubeCronExpr = minutesToCron(config.youtube.intervalMinutes);
      tarefas.youtube.push(schedule('scheduler.youtube', youtubeCronExpr, async () => {
        try {
          logger.info('[Scheduler] Disparando checagem agendada do YouTube...');
          const events = await youtubeEngine.checkYoutubeChannels();
          // Presença viva (YUI_PRESENCA_VIVA): os eventos dos canais de servidor também alimentam o status do Discord, sem leitura nova. Chave desligada: não faz nada. Nunca atrapalha os avisos.
          try { aoEventosDoYoutube(events); } catch { /* a presença nunca derruba o ciclo */ }
          // E3.1: o gasto de cota do ciclo vai para o orçamento da live dos amigos (só um número; só com YUI_LIVE_AMIGOS ligado). Nunca atrapalha os avisos.
          try {
            const med = youtubeEngine.medicao?.();
            if (med && med.seq !== ultimoCicloRelatado) { ultimoCicloRelatado = med.seq; void relatarGastoDoAvisador(med.unidades); }
          } catch { /* o relato nunca derruba o ciclo */ }
          if (events.length > 0) logger.info(`[Scheduler] Publicando ${events.length} evento(s) do YouTube...`);
          for (const event of events) {
            // E3.2: o canal de um amigo da live (só na memória do avisador) não tem aviso em servidor; a live dele vai para o cérebro só como evento mínimo (nada de título ou nome).
            // (também o do canal do dono, com YUI_LIVE_DONO_AUTO: quem filtra é o relato, que não faz nada para os outros)
            if (event.amigo === true || event.type === 'live_started' || event.type === 'live_ended') void relatarLiveEvento(event);
          }
          // publica os novos e tenta de novo os que falharam antes (fila em memória, no máximo 3 tentativas cada)
          await publicarEventosDoYoutube(client, events.filter((event) => event.soInterno !== true));
        } catch (err) {
          logger.error(`[Scheduler] Erro na tarefa do YouTube: ${err.message}`);
          alertOwner('youtube', 'Falha nos avisos do YouTube', err.message, { cooldownMinutes: 120 });
        }
      }));
      logger.info(`[Scheduler] Monitoramento do YouTube configurado para rodar a cada ${config.youtube.intervalMinutes} minutos.`);
    } else {
      logger.warn('[Scheduler] YouTube monitoramento desativado (YOUTUBE_INTERVAL_MINUTES = 0).');
    }
  };
  agendarYoutube();

  // 6. Verificação periódica da Twitch (Default: a cada 2 minutos)
  const agendarTwitch = () => {
    if (config.twitch.intervalMinutes > 0) {
      const twitchCronExpr = minutesToCron(config.twitch.intervalMinutes);
      tarefas.twitch.push(schedule('scheduler.twitch', twitchCronExpr, async () => {
        try {
          logger.info('[Scheduler] Disparando checagem agendada da Twitch...');
          const events = await twitchEngine.checkTwitchStreamers();
          if (events.length > 0) {
            logger.info(`[Scheduler] Publicando ${events.length} evento(s) da Twitch...`);
            for (const event of events) {
              await discordPublisher.publishTwitchEvent(client, event);
            }
          }
        } catch (err) {
          logger.error(`[Scheduler] Erro na tarefa da Twitch: ${err.message}`);
          alertOwner('twitch', 'Falha nos avisos da Twitch', err.message, { cooldownMinutes: 120 });
        }
      }));
      logger.info(`[Scheduler] Monitoramento da Twitch configurado para rodar a cada ${config.twitch.intervalMinutes} minutos.`);
    } else {
      logger.warn('[Scheduler] Twitch monitoramento desativado (TWITCH_INTERVAL_MINUTES = 0).');
    }
  };
  agendarTwitch();

  // Recarga sem reinício (etapa 2): o painel mudou uma destas chaves e o bot recebeu o valor (recarregarAoVivo). Para só a tarefa daquela parte e agenda de
  // novo com o valor novo; as outras partes, o reset diário e os lembretes seguem como estavam.
  const religar = (parte, agendar) => () => {
    pararParte(parte);
    logger.info(`[Scheduler] Ajuste do painel mudou: religando só a parte "${parte}" do agendador.`);
    agendar();
  };
  const desregistrar = [
    registrarRecarga('agendador.newswire', CHAVES_DO_AGENDADOR.newswire, religar('newswire', agendarNewswire)),
    registrarRecarga('agendador.semanal', CHAVES_DO_AGENDADOR.semanal, religar('semanal', agendarSemanal)),
    registrarRecarga('agendador.youtube', CHAVES_DO_AGENDADOR.youtube, religar('youtube', agendarYoutube)),
    registrarRecarga('agendador.twitch', CHAVES_DO_AGENDADOR.twitch, religar('twitch', agendarTwitch)),
  ];

  // 7. Lembretes (a cada minuto) e relatório matinal do dono (08:00; inclui a saúde da Yui). YUI_MORNING_REPORT=false volta ao relatório de saúde sozinho.
  //    Com o cérebro separado, o serviço de lembretes é do cérebro (o aviso chega ao bot pelo canal: discord.dm.send).
  const lembretes = reminders ? startReminderService({ cron, client, logger }) : null;
  if (!reminders) logger.info('[Scheduler] Lembretes e relatório matinal: rodam no cérebro (o aviso chega pelo canal).');

  return {
    parar() {
      for (const d of desregistrar) d();
      for (const parte of Object.keys(tarefas)) pararParte(parte);
      for (const t of fixas.splice(0)) { try { t?.stop?.(); } catch { /* já parada */ } }
      try { lembretes?.parar?.(); } catch { /* */ }
    },
  };
}

export default { startScheduler };
