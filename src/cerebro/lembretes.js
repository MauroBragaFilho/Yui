// Lembretes, relatório matinal e limpeza da memória no YuiCerebro (etapa 3, docs/arquitetura/ETAPA3_DONOS_E_CONTRATO.md §2).
//
// O cérebro é o dono do lembretes.json (e das listas que o relatório lê). O aviso sai pelo canal: o cérebro pede ao bot a ação
// `discord.dm.send`. Regras da entrega pelo canal:
//  - bot DESCONECTADO (ou o Discord dele fora): a passada nem começa. O lembrete fica pendente SEM contar tentativa (nada de
//    desistir do lembrete de outra pessoa porque o bot ficou fora uma hora) e sai assim que o bot volta: a conexão do bot
//    dispara uma passada na hora;
//  - cada aviso leva a chave de idempotência `lembrete:<id>:<horário>`: se a resposta do bot se perder (queda no meio, prazo
//    estourado) e o cérebro tentar de novo, o bot devolve a resposta guardada em vez de mandar a DM duas vezes. A chave fica
//    em disco no bot (etapa 4, core/channel/idemPersistente.js): nem um REINÍCIO do bot no meio do envio repete o aviso;
//  - estados explícitos da entrega (pendente, enviando, enviado, incerto) no lembretes.json: veja cerebro/entregaLembretes.js.
//    "Enviando" sem resposta = a próxima passada RECONCILIA (nonce do Discord e histórico da DM) antes de mandar; se não der,
//    o aviso fica "incerto", visível, até o dono decidir (reenviar ou descartar). Nunca duplica sozinho, nunca some calado;
//  - o lembrete que repete ganha um horário novo depois de avisado, logo uma chave nova.
// Com YUI_FORA_DO_AR=ativo (core/foraDoAr/servico.js), cada tarefa de hora marcada anota quando rodou e, se cair num período fora do ar, é refeita na volta.
// A passada vale a cada YUI_CEREBRO_LEMBRETES_MS (padrão 60 s; os testes usam menos) e passa pelo motor de políticas
// (reminders.tick, como no agendador do bot).
import cron from 'node-cron';
import { audit } from '../core/audit.js';
import { observarAviso } from '../core/avisos/observar.js';
import { filtroDoProcesso } from '../core/avisos/fila.js';
import { jobAllowed, guardedJob } from '../core/security/jobGuard.js';
import { purgeExpired } from '../core/memory/store.js';
import { healthReportSchedule, sendHealthReport } from '../core/healthReport.js';
import { getReminderStore } from '../reminders/assistant.js';
import { entregarLembretesDevidos, resumoIncertos } from './entregaLembretes.js';
import { createMorningComposer } from '../reminders/service.js';
import { morningSchedule, sendMorningReport, shouldCatchUp, CHAVES_DA_AGENDA_DO_DIA } from '../reminders/morning.js';
import { leituraAutomatica } from '../integrations/youtube/index.js';
import { horarioDoResumoDoDesktop, enviarResumoDoDia } from '../core/desktop/resumoDoDia.js';
import { desktopLigado } from '../core/orquestracao/desktopAutorizar.js';
import { agendarLaboratorio } from '../core/laboratorio/agenda.js';
import { registrarRecarga } from '../core/recargaAoVivo.js';
import { ateAHora, porHoras } from '../core/foraDoAr/servico.js';

export const DEFAULT_TICK_MS = 60_000;
const MIN_TICK_MS = 200;

/** Chave de idempotência de UM aviso (o mesmo lembrete na mesma ocorrência = a mesma chave). */
export function reminderIdemKey(r) {
  return `lembrete:${r.id}:${r.at}`;
}

function tickFromEnv(env) {
  const n = Number(String(env.YUI_CEREBRO_LEMBRETES_MS ?? '').trim());
  return Number.isFinite(n) && n >= MIN_TICK_MS ? Math.round(n) : DEFAULT_TICK_MS;
}

function dmTimeoutFromEnv(env) {
  const n = Number(String(env.YUI_CEREBRO_DM_TIMEOUT_MS ?? '').trim());
  return Number.isFinite(n) && n >= 200 ? Math.round(n) : 30_000;
}

/**
 * Liga os lembretes ao canal.
 * @param {{ channel: {request: Function, isConnected: Function}, logger: object, ownerId: string|null, env?: object,
 *           store?: () => object, tickMs?: number, dmTimeoutMs?: number, schedule?: Function, foraDoAr?: object|null }} options
 * @returns {{ tick: (reason?: string) => Promise<object>, stop: () => void, status: () => object }}
 */
export function startCerebroReminders({
  channel, logger, ownerId = null, env = process.env, store = getReminderStore,
  tickMs = tickFromEnv(env), dmTimeoutMs = dmTimeoutFromEnv(env), schedule = cron.schedule, avisos = filtroDoProcesso(), foraDoAr = null,
} = {}) {
  let busy = false;
  let botDiscordOnline = null; // última leitura do bot (null = ainda não sabe)
  let relatorioIncerto = null; // última DM do relatório com entrega incerta (visível na saúde)
  const counters = { ticks: 0, skippedOffline: 0, fired: 0, failed: 0, incertos: 0, reconciliados: 0 };
  const tasks = [];

  /**
   * Agenda uma tarefa de hora marcada em `lista`. Com o serviço de "fora do ar", ela também anota que rodou e fica registrada para ser refeita se a hora passar com a Yui fora.
   * `perdida`: { rotulo, horas, minuto?, prazo, precisa?, comDiscord? } (core/foraDoAr/servico.js)
   */
  function marcar(lista, nome, expr, fn, { timezone }, perdida) {
    const protegida = guardedJob(nome, fn);
    if (!foraDoAr || !perdida) { lista.push(schedule(expr, protegida, { timezone })); return; }
    lista.push(schedule(expr, () => { foraDoAr.feita(nome); return protegida(); }, { timezone }));
    lista.push({ stop: foraDoAr.registrar({ nome, timezone, rodar: protegida, ...perdida }) });
  }

  /**
   * Pede UMA mensagem privada ao bot e devolve a resposta dele ({ sent, repetido?, reconciliado?, incerto?, motivo? }).
   * Lança o erro do canal ou do bot (quem chama decide o estado). `reconciliar`: o cérebro não sabe se a tentativa anterior
   * saiu, então o bot procura a mensagem antes de mandar (nunca reenvia às cegas).
   */
  async function pedirDm(userId, text, { idem, motivo, reconciliar = false, desde = null }) {
    if (!userId) throw Object.assign(new Error('Sem destinatário.'), { code: 'BAD_PARAMS' });
    try {
      return await channel.request('bot', 'discord.dm.send', { userId: String(userId), text: String(text ?? ''), motivo, ...(reconciliar ? { reconciliar: true, desde } : {}) }, { idem, timeoutMs: dmTimeoutMs });
    } catch (err) {
      logger.warn?.(`[Lembretes] o bot não entregou a DM (${err?.code || 'erro'}); fica para a próxima passada${reconciliar ? ' (reconciliando antes de mandar)' : ''}.`);
      throw err;
    }
  }

  /** Relatório matinal (e outras DMs do dono sem estado próprio): true se saiu. Incerto fica visível (log, auditoria, saúde). */
  async function sendDm(userId, text, { idem, motivo }) {
    try {
      const r = await pedirDm(userId, text, { idem, motivo });
      if (r?.incerto) {
        counters.incertos += 1;
        relatorioIncerto = { motivo, em: new Date().toISOString(), detalhe: String(r.motivo ?? '').slice(0, 120) };
        logger.warn?.(`[Lembretes] DM (${motivo}) com entrega INCERTA: ${r.motivo ?? 'reconciliação impossível'}. Não reenvio às cegas.`);
        try { audit('channel.dm_incerta', null, { motivo, chave: String(idem ?? '').slice(0, 128) }); } catch { /* */ }
        return false;
      }
      return r?.sent === true || r?.repetido === true;
    } catch {
      return false;
    }
  }

  async function readBotDiscord() {
    try {
      const st = await channel.request('bot', 'discord.status', {}, { timeoutMs: 5_000 });
      botDiscordOnline = st?.online === true;
    } catch {
      botDiscordOnline = false;
    }
    return botDiscordOnline;
  }

  async function tick(reason = 'agenda') {
    if (busy) return { skipped: 'ocupado' };
    if (!jobAllowed('reminders.tick')) return { skipped: 'política' };
    if (!channel.isConnected('bot')) { counters.skippedOffline += 1; return { skipped: 'bot desconectado' }; }
    busy = true;
    try {
      counters.ticks += 1;
      if (!(await readBotDiscord())) { counters.skippedOffline += 1; return { skipped: 'Discord do bot fora' }; }
      const r = await entregarLembretesDevidos({
        store: store(),
        audit,
        logger,
        enviar: (text, rem, { chave, reconciliar, desde }) => pedirDm(rem?.userId || ownerId, text, { idem: chave, motivo: 'lembrete', reconciliar, desde }),
      });
      counters.fired += r.enviados;
      counters.failed += r.adiados;
      counters.reconciliados += r.reconciliados;
      if (r.enviados || r.adiados || r.aConfirmar) {
        logger.info?.(`[Lembretes] ${r.enviados} aviso(s) enviado(s) pelo bot${r.reconciliados ? ` (${r.reconciliados} pela reconciliação)` : ''}${r.adiados ? `, ${r.adiados} adiado(s) para a próxima passada` : ''}${r.aConfirmar ? `, ${r.aConfirmar} a confirmar` : ''} (${reason}).`);
      }
      return { fired: r.enviados, failed: r.adiados, ...r };
    } catch (err) {
      logger.warn?.(`[Lembretes] Falha na passada: ${String(err?.message ?? err).slice(0, 120)}`);
      return { error: true };
    } finally {
      busy = false;
    }
  }

  const timer = setInterval(() => { tick().catch(() => {}); }, tickMs);
  timer.unref?.();
  logger.info?.(`[Lembretes] No cérebro: conferência a cada ${tickMs >= 1000 ? `${Math.round(tickMs / 1000)} s` : `${tickMs} ms`}; aviso pelo bot (canal).`);

  // A AGENDA DO DIA (recarga sem reinício, etapa 2): as tarefas diárias com hora marcada no fuso do dono. Ficam numa lista própria para o painel
  // poder religá-las (YUI_MORNING_REPORT, YUI_MORNING_REPORT_HOUR, YUI_HEALTH_REPORT, YUI_FUSO) sem mexer na passada dos lembretes nem na limpeza das 05:30 UTC.
  const healthClient = { isReady: () => botDiscordOnline === true };
  const diarias = [];
  function montarAgendaDoDia() {
    // Relatório matinal (ou só o de saúde, se o matinal estiver desligado): a mensagem ao dono também vai pelo bot.
    const morning = morningSchedule(env);
    if (morning) {
      const compose = createMorningComposer({ client: healthClient, env });
      const idemDoDia = () => `matinal:${new Date().toISOString().slice(0, 10)}`;
      // Avisos na hora certa (modo ligar): o filtro guarda a retomada do resumo, compõe na hora de enviar e repete se não sair.
      avisos?.definirResumo(async (secao) => {
        if (!channel.isConnected('bot') || !(await readBotDiscord())) return { ok: false };
        let resposta = null;
        const r = await sendMorningReport({
          compose,
          send: async (text) => {
            try { resposta = await pedirDm(ownerId, `${text}${secao}`, { idem: idemDoDia(), motivo: 'relatorio' }); } catch { return false; }
            return resposta?.sent === true || resposta?.repetido === true;
          },
        });
        if (resposta?.incerto) {
          counters.incertos += 1;
          relatorioIncerto = { motivo: 'relatorio', em: new Date().toISOString(), detalhe: String(resposta.motivo ?? '').slice(0, 120) };
          logger.warn?.('[Matinal] entrega INCERTA do resumo da manhã: não reenvio às cegas.');
          return { ok: false, incerto: true };
        }
        return { ok: r.ok, secaoConfirmada: r.ok && !resposta?.repetido && !resposta?.reconciliado };
      });
      const mandar = () => (avisos?.agendarResumo() ? avisos.passada() : sendMorningReport({
        send: (text) => sendDm(ownerId, text, { idem: idemDoDia(), motivo: 'relatorio' }),
        compose,
      }).then((r) => {
        if (!r.ok) logger.warn?.('[Matinal] A DM do relatório não saiu (bot ou Discord fora?).');
        else { logger.info?.('[Matinal] Relatório da manhã enviado.'); observarAviso({ chave: 'matinal', env }); }
        return r.ok;
      })
        .catch((err) => { logger.warn?.(`[Matinal] Falha: ${err.message}`); return false; }));
      // a hora marcada, a retomada da subida e a de quem ficou fora do ar podem se encontrar: é um relatório só
      let mandando = null;
      const run = () => { mandando ??= Promise.resolve(mandar()).finally(() => { mandando = null; }); return mandando; };
      marcar(diarias, 'reminders.morning', morning.cron, run, morning, {
        rotulo: 'o relatório da manhã', horas: [morning.hour], prazo: ateAHora(12, morning.timezone), precisa: () => shouldCatchUp(new Date(), morning), comDiscord: true,
      });
      const catchUp = setTimeout(() => { if (shouldCatchUp(new Date(), morning)) run().then((ok) => { if (ok === true || (ok !== false && !shouldCatchUp(new Date(), morning))) foraDoAr?.recuperada('reminders.morning'); }, () => {}); }, 3 * 60 * 1000);
      catchUp.unref?.();
      diarias.push({ stop: () => clearTimeout(catchUp) });
    } else {
      const health = healthReportSchedule(env);
      if (health) {
        marcar(diarias, 'reminders.health', health.cron, () => {
          sendHealthReport({ client: healthClient }).catch((err) => logger.warn?.(`[Saúde] Relatório falhou: ${err.message}`));
          return true;
        }, health, { rotulo: 'o relatório de saúde', horas: [health.hour], prazo: porHoras(4), comDiscord: true });
      }
    }

    // O canal do YouTube do dono (YUI_CANAL_YOUTUBE=ativo): a leitura dos números, para medir o crescimento (não manda nada).
    const canal = leituraAutomatica(env);
    if (canal) {
      marcar(diarias, 'canal.leitura', canal.cron, () => Promise.resolve(canal.rodar()).then((r) => r?.ok === true), canal, { rotulo: 'a leitura dos números do canal', horas: canal.horas, prazo: porHoras(6) });
      logger.info?.(`[Lembretes] Canal do YouTube: leitura às ${canal.horas.join('h e ')}h (${canal.timezone}).`);
    }

    // Resumo do dia do Desktop (YUI_DESKTOP=ativo; 21:00 por padrão): o mesmo do reminders/service.js, que o bot separado não agenda. Dia sem atividade não manda nada.
    const resumoDesktop = desktopLigado(env) ? horarioDoResumoDoDesktop(env) : null;
    if (resumoDesktop) {
      marcar(diarias, 'desktop.resumo', resumoDesktop.cron, () => enviarResumoDoDia({
        env,
        enviar: (text) => sendDm(ownerId, text, { idem: `desktop-resumo:${new Date().toISOString().slice(0, 10)}`, motivo: 'relatorio' }),
      })
        .then((r) => { if (r.motivo === 'dm-nao-saiu') logger.warn?.('[Desktop] A DM do resumo do dia não saiu (bot ou Discord fora?).'); return r.enviado || (r.motivo === 'sem-atividade' ? null : false); })
        .catch((err) => { logger.warn?.(`[Desktop] Resumo do dia falhou: ${String(err?.code ?? err?.name ?? 'erro').slice(0, 60)}`); return false; }), resumoDesktop,
      { rotulo: 'o resumo do Desktop', horas: [resumoDesktop.hour], minuto: resumoDesktop.minute, prazo: ateAHora(24, resumoDesktop.timezone), comDiscord: true });
      logger.info?.(`[Lembretes] Resumo do dia do Desktop às ${String(resumoDesktop.hour).padStart(2, '0')}:${String(resumoDesktop.minute).padStart(2, '0')} (${resumoDesktop.timezone}).`);
    }

    // Laboratório da Yui (YUI_LAB=ativo): o ciclo de análise, o resumo da manhã e o aviso de cópia nova. Com o cérebro separado o bot não agenda nada disso (reminders/service.js só roda no processo único):
    // o ciclo precisa da IA, da fila do worker e do estado, que são daqui, e a DM sai pelo bot (alerts, discord.dm.send).
    agendarLaboratorio({ env, logger, agendar: (nome, expr, fn, { perdida, ...opcoes } = {}) => (perdida ? marcar(diarias, nome, expr, fn, opcoes, perdida) : diarias.push(schedule(expr, guardedJob(nome, fn), opcoes))) });
    if (!morning) avisos?.definirResumo?.(null); // sem o resumo da manhã, o filtro não guarda nem manda um (como na subida com ele desligado)
  }
  montarAgendaDoDia();
  const pararAgendaDoDia = () => { for (const t of diarias.splice(0)) { try { t?.stop?.(); } catch { /* */ } } };
  const tirarRecarga = registrarRecarga('agenda-do-dia', CHAVES_DA_AGENDA_DO_DIA, () => {
    pararAgendaDoDia();
    logger.info?.('[Lembretes] Ajuste do painel mudou: religando a agenda do dia (resumo da manhã ou de saúde, fuso e horários).');
    montarAgendaDoDia();
  });

  // Limpeza diária da memória temporária expirada: roda no dono dos bancos de memória (o bot separado não a agenda).
  marcar(tasks, 'scheduler.memory_purge', '30 5 * * *', () => {
    try {
      const removed = purgeExpired();
      logger.info?.(`[Memória] ${removed} lembrança(s) expirada(s) removida(s).`);
      return removed > 0 || null; // nada vencido (ou memória permanente): não há o que contar
    } catch (err) {
      logger.error?.(`[Memória] Erro ao limpar memória expirada: ${err.message}`);
      return false;
    }
  }, { timezone: 'UTC' }, { rotulo: 'a limpeza da memória', horas: [5], minuto: 30, prazo: porHoras(23) });

  return {
    tick,
    status: () => {
      let entrega = null;
      try { entrega = resumoIncertos(store().list()); } catch { entrega = null; }
      return { ...counters, tickMs, botDiscordOnline, entrega, relatorioIncerto };
    },
    stop() {
      clearInterval(timer);
      tirarRecarga();
      pararAgendaDoDia();
      for (const t of tasks) { try { t?.stop?.(); } catch { /* */ } }
    },
  };
}
