/**
 * Liga os lembretes e o relatório matinal ao agendador da Yui:
 *   - a cada minuto: avisa o dono (DM) dos lembretes que chegaram na hora;
 *   - todo dia (08:00 no fuso do dono, YUI_FUSO; padrão Brasília): relatório matinal, e se a Yui estava fora do ar nessa hora, assim que voltar (até 12h);
 *   - com YUI_MORNING_REPORT=false, só o relatório de saúde de antes (YUI_HEALTH_REPORT);
 *   - com YUI_LAB=ativo (laboratório da Yui): o ciclo de análise de madrugada em YUI_LAB_CICLO_HORA (padrão "off", desligado até a Liz aprovar), o resumo da manhã em YUI_LAB_RESUMO_HORA (padrão 08:00)
 *     e, a cada 10 minutos, o aviso de cópia nova no laboratório;
 *   - com YUI_DESKTOP=ativo: todo dia às 21:00 (YUI_DESKTOP_RESUMO_HORA; "off" desliga) o resumo do que o agente fez no Desktop, sem DM em dia sem atividade.
 */
import { sendOwnerMessage, sendUserMessage } from '../core/alerts.js';
import { audit } from '../core/audit.js';
import { observarAviso } from '../core/avisos/observar.js';
import { filtroDoProcesso } from '../core/avisos/fila.js';
import { guardedJob } from '../core/security/jobGuard.js';
import { ownerUserId } from '../core/api/auth.js';
import { buildHealthReport, collectHealth, sendHealthReport, healthReportSchedule } from '../core/healthReport.js';
import { createListStore } from '../handlers/listStore.js';
import { getReminderStore } from './assistant.js';
import { runDueReminders } from './runner.js';
import { composeMorningReport, morningSchedule, sendMorningReport, shouldCatchUp } from './morning.js';
import { googleLigado } from '../integrations/google/config.js';
import { linhasDoCanalNoRelatorio, leituraAutomatica } from '../integrations/youtube/index.js';
import { horarioDoResumoDoDesktop, enviarResumoDoDia } from '../core/desktop/resumoDoDia.js';
import { desktopLigado } from '../core/orquestracao/desktopAutorizar.js';
import { labLigado } from '../core/laboratorio/servico.js';
import { cicloDoProcesso, horarioDoCiclo, horarioDoResumoDoCiclo } from '../core/laboratorio/ciclo.js';

let lists = null;
const listStore = () => (lists ??= createListStore());

/** Função que monta o relatório do dia (usada pelo agendador e pelo "resumo do dia" no chat/painel). */
export function createMorningComposer({ client = null, env = process.env } = {}) {
  return (now = new Date(), { dm = false, sobPedido = false } = {}) => composeMorningReport({
    now,
    reminderStore: getReminderStore(),
    listStore: listStore(),
    ownerId: ownerUserId(env),
    health: () => buildHealthReport(collectHealth({ discordOnline: client?.isReady?.() ?? null })),
    // Agenda e tarefas do Google (etapa 15): só no relatório que vai por DM ao dono (sendMorningReport passa dm: true) e só com YUI_GOOGLE=true; sem a chave, ou sem
    // conexão, o relatório é idêntico ao de sempre. O "resumo do dia" pedido no chat só leva a agenda numa conversa privada do dono (dm: true); num canal, nunca.
    // Pedido pela pessoa (sobPedido) e o Google não respondeu: diz isso, em vez de parecer que o dia está vazio.
    google: dm === true && googleLigado(env) ? async (n) => {
      const linhas = await (await import('../integrations/google/index.js')).linhasDoRelatorioMatinal({ env, now: n });
      return linhas ?? (sobPedido ? ['Não consegui ler a sua agenda e as suas tarefas do Google agora.'] : null);
    } : null,
    // O canal do YouTube do dono (YUI_CANAL_YOUTUBE=ativo): só por DM; desligado ou sem dados, o relatório é idêntico ao de sempre.
    canal: dm === true ? () => linhasDoCanalNoRelatorio({ env }) : null,
  });
}

/** O "resumo do dia" / "o que tenho pra hoje?" pedido na conversa. `privado` = conversa só do dono (aí entram a agenda e as tarefas do Google). */
export const resumoDoDiaPedido = ({ privado = false } = {}, opcoes = {}) => createMorningComposer(opcoes)(new Date(), { dm: privado === true, sobPedido: true });

export function startReminderService({ cron, client = null, logger, env = process.env, avisos = filtroDoProcesso() } = {}) {
  const schedule = (name, expr, fn, options) => cron.schedule(expr, guardedJob(name, fn), options);
  // 1) lembretes: a cada minuto
  let busy = false;
  schedule('reminders.tick', '* * * * *', async () => {
    if (busy) return;
    busy = true;
    try {
      const r = await runDueReminders({ store: getReminderStore(), send: (text, r) => (r?.userId ? sendUserMessage(r.userId, text) : sendOwnerMessage(text)), audit });
      if (r.fired || r.failed) logger.info(`[Lembretes] ${r.fired} aviso(s) enviado(s)${r.failed ? `, ${r.failed} adiado(s) para o próximo minuto (DM não saiu)` : ''}.`);
    } catch (err) {
      logger.warn(`[Lembretes] Falha na passada: ${err.message}`);
    } finally { busy = false; }
  });
  logger.info('[Scheduler] Lembretes: conferência a cada minuto.');

  // 2) relatório matinal (ou só o de saúde, se o matinal estiver desligado)
  const morning = morningSchedule(env);
  if (morning) {
    const compose = createMorningComposer({ client, env });
    // Avisos na hora certa (modo ligar): o filtro guarda a retomada do resumo, compõe na hora de enviar e repete se não sair.
    avisos?.definirResumo(async (secao) => {
      const r = await sendMorningReport({ send: (text) => sendOwnerMessage(`${text}${secao}`), compose });
      return { ok: r.ok, secaoConfirmada: r.ok };
    });
    const run = () => (avisos?.agendarResumo() ? avisos.passada() : sendMorningReport({ send: sendOwnerMessage, compose })
      .then((r) => {
        if (!r.ok) logger.warn('[Matinal] A DM do relatório não saiu (Discord fora?).');
        else observarAviso({ chave: 'matinal', env });
      })
      .catch((err) => logger.warn(`[Matinal] Falha: ${err.message}`)));
    schedule('reminders.morning', morning.cron, run, { timezone: morning.timezone });
    // depois de uma queda ou reinício de manhã, manda assim que der (uma vez por dia)
    setTimeout(() => { if (shouldCatchUp(new Date(), morning)) run(); }, 3 * 60 * 1000);
    logger.info(`[Scheduler] Relatório matinal às ${String(morning.hour).padStart(2, '0')}:00 (${morning.timezone}).`);
  } else {
    const health = healthReportSchedule(env);
    if (health) {
      schedule('reminders.health', health.cron, () => {
        sendHealthReport({ client }).catch((err) => logger.warn(`[Scheduler] Relatório de saúde falhou: ${err.message}`));
      }, { timezone: health.timezone });
      logger.info(`[Scheduler] Relatório diário de saúde às ${String(health.hour).padStart(2, '0')}:00 (${health.timezone}).`);
    }
  }

  // o canal do YouTube do dono (YUI_CANAL_YOUTUBE=ativo): a leitura dos números, para medir o crescimento (não manda nada)
  const canal = leituraAutomatica(env);
  if (canal) {
    schedule('canal.leitura', canal.cron, () => canal.rodar(), { timezone: canal.timezone });
    logger.info(`[Scheduler] Canal do YouTube: leitura às ${canal.horas.join('h e ')}h (${canal.timezone}).`);
  }

  // 3) resumo do dia do Desktop (o que o agente fez no computador do dono; só com YUI_DESKTOP=ativo). O mesmo caminho da DM ao dono; dia sem atividade não manda nada.
  const resumoDesktop = desktopLigado(env) ? horarioDoResumoDoDesktop(env) : null;
  if (resumoDesktop) {
    schedule('desktop.resumo', resumoDesktop.cron, () => enviarResumoDoDia({ env, enviar: sendOwnerMessage })
      .then((r) => { if (r.motivo === 'dm-nao-saiu') logger.warn('[Desktop] A DM do resumo do dia não saiu (Discord fora?).'); })
      .catch((err) => logger.warn(`[Desktop] Resumo do dia falhou: ${String(err?.code ?? err?.name ?? 'erro').slice(0, 60)}`)), { timezone: resumoDesktop.timezone });
    logger.info(`[Scheduler] Resumo do dia do Desktop às ${String(resumoDesktop.hour).padStart(2, '0')}:${String(resumoDesktop.minute).padStart(2, '0')} (${resumoDesktop.timezone}).`);
  }
  // 4) laboratório da Yui (YUI_LAB=ativo; src/core/laboratorio/ciclo.js): o MESMO agendador e a MESMA execução protegida (guardedJob). O ciclo de madrugada só existe com YUI_LAB_CICLO_HORA
  // diferente de "off" (padrão off); o resumo da manhã só vai por DM se o ciclo rodou; o aviso de cópia nova confere o lab-manifesto.json a cada 10 minutos.
  if (labLigado(env)) {
    const cicloLab = horarioDoCiclo(env);
    if (cicloLab) {
      schedule('laboratorio.ciclo', cicloLab.cron, () => cicloDoProcesso(env).rodar({ origem: 'madrugada' })
        .then((r) => { logger.info(`[Laboratório] ciclo de madrugada: ${r.ok ? `analisou ${r.projeto}, ${r.propostas.length} proposta(s)${r.limite ? `, parou no limite de ${r.limite}` : ''}` : `não rodou (${r.motivo ?? r.erro ?? 'erro'})`}.`); })
        .catch((err) => logger.warn(`[Laboratório] Ciclo falhou: ${String(err?.code ?? err?.name ?? 'erro').slice(0, 60)}`)), { timezone: cicloLab.timezone });
      logger.info(`[Scheduler] Laboratório: ciclo de análise às ${String(cicloLab.hour).padStart(2, '0')}:${String(cicloLab.minute).padStart(2, '0')} (${cicloLab.timezone}).`);
      const resumoLab = horarioDoResumoDoCiclo(env);
      if (resumoLab) {
        schedule('laboratorio.resumo', resumoLab.cron, () => cicloDoProcesso(env).enviarResumoDaManha()
          .then((r) => { if (r.motivo === 'dm-nao-saiu') logger.warn('[Laboratório] A DM do resumo da manhã não saiu (Discord fora?).'); })
          .catch((err) => logger.warn(`[Laboratório] Resumo da manhã falhou: ${String(err?.code ?? err?.name ?? 'erro').slice(0, 60)}`)), { timezone: resumoLab.timezone });
        logger.info(`[Scheduler] Laboratório: resumo da manhã às ${String(resumoLab.hour).padStart(2, '0')}:${String(resumoLab.minute).padStart(2, '0')} (${resumoLab.timezone}).`);
      }
    }
    schedule('laboratorio.copias', '*/10 * * * *', () => cicloDoProcesso(env).avisarCopiasNovas()
      .catch((err) => logger.warn(`[Laboratório] Aviso de cópia nova falhou: ${String(err?.code ?? err?.name ?? 'erro').slice(0, 60)}`)));
  }
}
