// Laboratório da Yui: o que o agendador liga com YUI_LAB=ativo (o ciclo de análise de madrugada, o resumo da manhã e o aviso de cópia nova). Fica num módulo próprio porque
// DOIS lugares agendam: o processo único (reminders/service.js) e, com o cérebro separado (YUI_CEREBRO_EXTERNO=true), o cérebro (cerebro/lembretes.js), onde moram a IA, a fila do worker e o estado.
// Antes (10/12, auditoria) só o processo único agendava: com dois processos o bot não chama o serviço de lembretes e o cérebro não sabia do laboratório, então nada rodava de madrugada.
import { labLigado } from './servico.js';
import { cicloDoProcesso, horarioDoCiclo, horarioDoResumoDoCiclo } from './ciclo.js';
import { gestorDeCopiasDoProcesso, limpezaLigada } from './copias.js';
import { ateAHora, HORA } from '../foraDoAr/servico.js';
import { partesNoFuso } from '../fuso.js';

const hhmm = (h) => `${String(h.hour).padStart(2, '0')}:${String(h.minute).padStart(2, '0')}`;
/** A análise que se perdeu só é refeita por quatro horas e antes das sete: é trabalho pesado, não vai para o meio do dia. */
const deMadrugada = (timezone) => (o, t) => { const { hora } = partesNoFuso(t, timezone); return t - o < 4 * HORA && (hora < 7 || hora >= 22); };
const erroCurto = (err) => String(err?.code ?? err?.name ?? 'erro').slice(0, 60);

/**
 * Agenda o laboratório. Desligado (YUI_LAB != ativo): não agenda nada e devolve false.
 * @param {object} o
 * @param {object} [o.env]
 * @param {{ info?: Function, warn?: Function }} o.logger
 * @param {(nome: string, expr: string, fn: Function, opcoes?: { timezone?: string, perdida?: object }) => unknown} o.agendar  quem põe a tarefa no cron (já com a execução protegida);
 *   `perdida`: como refazer a que caiu num período fora do ar (core/foraDoAr/servico.js; só o cérebro usa)
 * @param {() => object} [o.ciclo]  (testes) o ciclo; padrão: o do processo
 * @param {() => object} [o.copias]  (testes) o gestor das cópias na hora; padrão: o do processo
 * @returns {boolean} true se agendou
 */
export function agendarLaboratorio({ env = process.env, logger, agendar, ciclo = () => cicloDoProcesso(env), copias = () => gestorDeCopiasDoProcesso(env) }) {
  if (!labLigado(env)) return false;
  const cicloLab = horarioDoCiclo(env);
  if (cicloLab) {
    agendar('laboratorio.ciclo', cicloLab.cron, () => ciclo().rodar({ origem: 'madrugada' })
      .then((r) => { logger.info?.(`[Laboratório] ciclo de madrugada: ${r.ok ? `analisou ${r.projeto}, ${r.propostas.length} proposta(s)${r.limite ? `, parou no limite de ${r.limite}` : ''}` : `não rodou (${r.motivo ?? r.erro ?? 'erro'})`}.`); return r.ok === true || null; })
      .catch((err) => { logger.warn?.(`[Laboratório] Ciclo falhou: ${erroCurto(err)}`); return false; }), {
      timezone: cicloLab.timezone, perdida: { rotulo: 'a análise do laboratório', horas: [cicloLab.hour], minuto: cicloLab.minute, prazo: deMadrugada(cicloLab.timezone) },
    });
    logger.info?.(`[Scheduler] Laboratório: ciclo de análise às ${hhmm(cicloLab)} (${cicloLab.timezone}).`);
    const resumoLab = horarioDoResumoDoCiclo(env);
    if (resumoLab) {
      agendar('laboratorio.resumo', resumoLab.cron, () => ciclo().enviarResumoDaManha()
        .then((r) => { if (r.motivo === 'dm-nao-saiu') logger.warn?.('[Laboratório] A DM do resumo da manhã não saiu (Discord fora?).'); return r.enviado || (r.motivo === 'dm-nao-saiu' ? false : null); })
        .catch((err) => { logger.warn?.(`[Laboratório] Resumo da manhã falhou: ${erroCurto(err)}`); return false; }), {
        timezone: resumoLab.timezone, perdida: { rotulo: 'o resumo do laboratório', horas: [resumoLab.hour], minuto: resumoLab.minute, prazo: ateAHora(12, resumoLab.timezone), comDiscord: true },
      });
      logger.info?.(`[Scheduler] Laboratório: resumo da manhã às ${hhmm(resumoLab)} (${resumoLab.timezone}).`);
    }
  }
  agendar('laboratorio.copias', '*/10 * * * *', () => ciclo().avisarCopiasNovas()
    .catch((err) => logger.warn?.(`[Laboratório] Aviso de cópia nova falhou: ${erroCurto(err)}`)));
  // a limpeza das cópias temporárias (cópia na hora): só com YUI_LAB_LIMPEZA=true (padrão false); de hora em hora, nunca com proposta aberta
  if (limpezaLigada(env)) {
    agendar('laboratorio.limpeza', '17 * * * *', () => copias().limpar()
      .then((r) => { if (r.removidas?.length) logger.info?.(`[Laboratório] limpeza: ${r.removidas.length} cópia(s) temporária(s) removida(s) por inatividade.`); })
      .catch((err) => logger.warn?.(`[Laboratório] Limpeza das cópias falhou: ${erroCurto(err)}`)));
    logger.info?.('[Scheduler] Laboratório: limpeza das cópias temporárias de hora em hora.');
  }
  return true;
}
