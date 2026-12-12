// Laboratório da Yui: o que o agendador liga com YUI_LAB=ativo (o ciclo de análise de madrugada, o resumo da manhã e o aviso de cópia nova). Fica num módulo próprio porque
// DOIS lugares agendam: o processo único (reminders/service.js) e, com o cérebro separado (YUI_CEREBRO_EXTERNO=true), o cérebro (cerebro/lembretes.js), onde moram a IA, a fila do worker e o estado.
// Antes (10/12, auditoria) só o processo único agendava: com dois processos o bot não chama o serviço de lembretes e o cérebro não sabia do laboratório, então nada rodava de madrugada.
import { labLigado } from './servico.js';
import { cicloDoProcesso, horarioDoCiclo, horarioDoResumoDoCiclo } from './ciclo.js';

const hhmm = (h) => `${String(h.hour).padStart(2, '0')}:${String(h.minute).padStart(2, '0')}`;
const erroCurto = (err) => String(err?.code ?? err?.name ?? 'erro').slice(0, 60);

/**
 * Agenda o laboratório. Desligado (YUI_LAB != ativo): não agenda nada e devolve false.
 * @param {object} o
 * @param {object} [o.env]
 * @param {{ info?: Function, warn?: Function }} o.logger
 * @param {(nome: string, expr: string, fn: Function, opcoes?: { timezone?: string }) => unknown} o.agendar  quem põe a tarefa no cron (já com a execução protegida)
 * @param {() => object} [o.ciclo]  (testes) o ciclo; padrão: o do processo
 * @returns {boolean} true se agendou
 */
export function agendarLaboratorio({ env = process.env, logger, agendar, ciclo = () => cicloDoProcesso(env) }) {
  if (!labLigado(env)) return false;
  const cicloLab = horarioDoCiclo(env);
  if (cicloLab) {
    agendar('laboratorio.ciclo', cicloLab.cron, () => ciclo().rodar({ origem: 'madrugada' })
      .then((r) => { logger.info?.(`[Laboratório] ciclo de madrugada: ${r.ok ? `analisou ${r.projeto}, ${r.propostas.length} proposta(s)${r.limite ? `, parou no limite de ${r.limite}` : ''}` : `não rodou (${r.motivo ?? r.erro ?? 'erro'})`}.`); })
      .catch((err) => logger.warn?.(`[Laboratório] Ciclo falhou: ${erroCurto(err)}`)), { timezone: cicloLab.timezone });
    logger.info?.(`[Scheduler] Laboratório: ciclo de análise às ${hhmm(cicloLab)} (${cicloLab.timezone}).`);
    const resumoLab = horarioDoResumoDoCiclo(env);
    if (resumoLab) {
      agendar('laboratorio.resumo', resumoLab.cron, () => ciclo().enviarResumoDaManha()
        .then((r) => { if (r.motivo === 'dm-nao-saiu') logger.warn?.('[Laboratório] A DM do resumo da manhã não saiu (Discord fora?).'); })
        .catch((err) => logger.warn?.(`[Laboratório] Resumo da manhã falhou: ${erroCurto(err)}`)), { timezone: resumoLab.timezone });
      logger.info?.(`[Scheduler] Laboratório: resumo da manhã às ${hhmm(resumoLab)} (${resumoLab.timezone}).`);
    }
  }
  agendar('laboratorio.copias', '*/10 * * * *', () => ciclo().avisarCopiasNovas()
    .catch((err) => logger.warn?.(`[Laboratório] Aviso de cópia nova falhou: ${erroCurto(err)}`)));
  return true;
}
