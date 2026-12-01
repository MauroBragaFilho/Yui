import cron from 'node-cron';
import { alertOwner } from '../core/alerts.js';
import { newswireEngine } from '../engines/newswire/index.js';
import { gtaoEngine } from '../engines/gtao/index.js';
import { youtubeEngine } from '../engines/youtube/index.js';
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

// Toda tarefa agendada passa pelo motor de políticas (jobGuard): em observe só registra, em enforce só roda se permitido.
const schedule = (name, expr, fn, options) => cron.schedule(expr, guardedJob(name, fn), options);

/** Converte "a cada N minutos" em cron válido (o passo de minutos só vai até 59). */
export function minutesToCron(minutes) {
  const n = Math.max(1, Math.floor(minutes));
  if (n < 60) return `*/${n} * * * *`;
  const hours = Math.min(24, Math.round(n / 60));
  return hours >= 24 ? '0 0 * * *' : `0 */${hours} * * *`;
}

/**
 * @param {import('discord.js').Client} client
 * @param {{ reminders?: boolean, memoryPurge?: boolean }} [options] com o cérebro separado (YUI_CEREBRO_EXTERNO=true) os
 *   lembretes, o relatório matinal e a limpeza da memória rodam NO CÉREBRO (dono do lembretes.json e dos bancos de memória):
 *   o bot passa `false` nos dois. O padrão (processo único) é tudo aqui, como sempre.
 */
export function startScheduler(client, { reminders = true, memoryPurge = true } = {}) {
  logger.info('[Scheduler] Inicializando agendador central de tarefas em UTC...');

  // 1-2. Newswire automático (notícias + checagem periódica)
  //      Desativado por padrão (NEWSWIRE_ENABLED=false). Ative no .env se
  //      quiser que o bot publique notícias do Newswire automaticamente.
  if (config.newswire.enabled) {
    // 1. Verificação suave inicial do Newswire (Catch-up com delay de 2 minutos após o bot subir)
    setTimeout(async () => {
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
    }, 2 * 60 * 1000);

    // 2. Verificação periódica do Rockstar Newswire (Default: a cada 30 minutos)
    const newswireCronExpr = minutesToCron(config.newswire.intervalMinutes);
    schedule('scheduler.newswire', newswireCronExpr, async () => {
      try {
        logger.info('[Scheduler] Disparando checagem agendada do Newswire...');
        const newArticles = await newswireEngine.checkLatestNews();
        if (newArticles.length > 0) {
          await discordPublisher.publishNews(client, newArticles);
        }
      } catch (err) {
        logger.error(`[Scheduler] Erro na tarefa do Newswire: ${err.message}`);
      }
    });
    logger.info(`[Scheduler] Agendamento do Newswire configurado para rodar a cada ${config.newswire.intervalMinutes} minutos.`);
  } else {
    logger.info('[Scheduler] Newswire automático desativado (NEWSWIRE_ENABLED=false). Disponível via /gta-semanal fonte:newswire.');
  }

  // 2.5 Limpeza diária da memória temporária expirada (Yui Core). Com o cérebro separado ela roda no cérebro.
  if (memoryPurge) {
    schedule('scheduler.memory_purge', '30 5 * * *', () => {
      try {
        const removed = memory.purgeExpired();
        logger.info(`[Scheduler] Memória temporária: ${removed} lembrança(s) expirada(s) removida(s).`);
      } catch (err) {
        logger.error(`[Scheduler] Erro ao limpar memória expirada: ${err.message}`);
        alertOwner('memory-purge', 'Falha ao limpar a memória temporária', err.message, { cooldownMinutes: 360 });
      }
    }, { timezone: 'UTC' });
  } else {
    logger.info('[Scheduler] Limpeza da memória: roda no cérebro (dono dos bancos de memória).');
  }

  // 3. Reset Diário do GTA Online às 06:00 UTC pontualmente
  schedule('scheduler.daily', '0 6 * * *', async () => {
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
  });
  logger.info('[Scheduler] Reset Diário do GTA Online agendado para 06:00 UTC.');

  // 4. Verificação de Atualização Semanal via Newswire (quarta e quinta, a cada hora entre 09:00 e 20:00 UTC)
  //    DESATIVADO por padrão. O Reddit (task 4.5) é a fonte primária agora.
  //    Ative com NEWSWIRE_ENABLED=true se quiser manter o Newswire como fallback automático.
  if (config.newswire.enabled) {
    schedule('scheduler.weekly_newswire', '0 9-20 * * 3,4', async () => {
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
    });
    logger.info('[Scheduler] Monitoramento semanal via Newswire (quartas e quintas) ativo.');
  } else {
    logger.info('[Scheduler] Newswire semanal desativado. Fonte primária: Reddit (task 4.5).');
  }

  // 4.5 Weekly do r/gtaonline (fonte Reddit) — polling configurável.
  //     Usa o scheduler central (node-cron) existente; NÃO cria um sistema
  //     paralelo de timers. Uma flag evita execuções simultâneas do mesmo
  //     ciclo (rate limit / processos duplicados).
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
      }
    } catch (err) {
      logger.error(`[Weekly] Falha no ciclo: ${err.message}`);
      alertOwner('weekly', 'Falha ao buscar o evento semanal', err.message, { cooldownMinutes: 180 });
    } finally {
      weeklyRunning = false;
    }
  };

  if (config.weekly.enabled && config.weekly.intervalMinutes > 0) {
    // Sincronização inicial com delay, para não competir com o Newswire no boot.
    setTimeout(() => {
      runWeeklyCheck().catch(() => null);
    }, 3 * 60 * 1000);

    const weeklyCronExpr = minutesToCron(config.weekly.intervalMinutes);
    schedule('scheduler.weekly', weeklyCronExpr, runWeeklyCheck);
    logger.info(
      `[Scheduler] Weekly Reddit configurado para rodar a cada ${config.weekly.intervalMinutes} minutos.`
    );
  } else {
    logger.warn(
      `[Scheduler] Weekly Reddit desativado (GTA_WEEKLY_ENABLED=false ou GTA_WEEKLY_INTERVAL_MINUTES=0).`
    );
  }



  // 5. Verificação periódica do YouTube (Default: a cada 5 minutos)
  if (config.youtube.intervalMinutes > 0) {
    let ultimoCicloRelatado = 0;
    const youtubeCronExpr = `*/${config.youtube.intervalMinutes} * * * *`;
    schedule('scheduler.youtube', youtubeCronExpr, async () => {
      try {
        logger.info('[Scheduler] Disparando checagem agendada do YouTube...');
        const events = await youtubeEngine.checkYoutubeChannels();
        // E3.1: o gasto de cota do ciclo vai para o orçamento da live dos amigos (só um número; só com YUI_LIVE_AMIGOS ligado). Nunca atrapalha os avisos.
        try {
          const med = youtubeEngine.medicao?.();
          if (med && med.seq !== ultimoCicloRelatado) { ultimoCicloRelatado = med.seq; void relatarGastoDoAvisador(med.unidades); }
        } catch { /* o relato nunca derruba o ciclo */ }
        if (events.length > 0) {
          logger.info(`[Scheduler] Publicando ${events.length} evento(s) do YouTube...`);
          for (const event of events) {
            // E3.2: o canal de um amigo da live (só na memória do avisador) não tem aviso em servidor; a live dele vai para o cérebro só como evento mínimo (nada de título ou nome).
            // (também o do canal do dono, com YUI_LIVE_DONO_AUTO: quem filtra é o relato, que não faz nada para os outros)
            if (event.amigo === true || event.type === 'live_started' || event.type === 'live_ended') void relatarLiveEvento(event);
            if (event.soInterno === true) continue;
            await discordPublisher.publishYoutubeEvent(client, event);
          }
        }
      } catch (err) {
        logger.error(`[Scheduler] Erro na tarefa do YouTube: ${err.message}`);
        alertOwner('youtube', 'Falha nos avisos do YouTube', err.message, { cooldownMinutes: 120 });
      }
    });
    logger.info(`[Scheduler] Monitoramento do YouTube configurado para rodar a cada ${config.youtube.intervalMinutes} minutos.`);
  } else {
    logger.warn('[Scheduler] YouTube monitoramento desativado (YOUTUBE_INTERVAL_MINUTES = 0).');
  }

  // 6. Verificação periódica da Twitch (Default: a cada 2 minutos)
  if (config.twitch.intervalMinutes > 0) {
    const twitchCronExpr = `*/${config.twitch.intervalMinutes} * * * *`;
    schedule('scheduler.twitch', twitchCronExpr, async () => {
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
    });
    logger.info(`[Scheduler] Monitoramento da Twitch configurado para rodar a cada ${config.twitch.intervalMinutes} minutos.`);
  } else {
    logger.warn('[Scheduler] Twitch monitoramento desativado (TWITCH_INTERVAL_MINUTES = 0).');
  }

  // 7. Lembretes (a cada minuto) e relatório matinal do dono (08:00; inclui a saúde da Yui). YUI_MORNING_REPORT=false volta ao relatório de saúde sozinho.
  //    Com o cérebro separado, o serviço de lembretes é do cérebro (o aviso chega ao bot pelo canal: discord.dm.send).
  if (reminders) startReminderService({ cron, client, logger });
  else logger.info('[Scheduler] Lembretes e relatório matinal: rodam no cérebro (o aviso chega pelo canal).');
}

export default { startScheduler };
