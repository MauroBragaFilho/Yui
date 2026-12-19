// O SEMANAL ATRASADO: a semana do GTA Online vira na quinta; se 24 h depois nada saiu, o dono fica sabendo (uma vez por semana). PURO: só datas e o que a fonte respondeu.
//
// O Reddit bloqueia a Yui, então tudo vem do GTABase. Se a página mudar ou sair do ar, o ciclo só anotava no registro e o semanal simplesmente não aparecia.
// Evento longo (a Rockstar repete a semana): a fonte responde com o MESMO evento, ainda valendo; não é atraso e não avisa. Se a fonte cair no meio dele, vale o fim do período publicado.

const HORA_MS = 3_600_000;
export const VIRADA_DO_GTA = Object.freeze({ diaDaSemana: 4, horaUtc: 10 }); // quinta, 10:00 UTC
export const ESPERA_ATE_AVISAR_MS = 24 * HORA_MS;
/** O GTABase costuma publicar na noite de quarta: o que saiu até 36 h antes da virada já é a semana nova. */
export const ADIANTAMENTO_MS = 36 * HORA_MS;
const FONTE_EM_DIA = new Set(['published', 'already-processed', 'already-published-this-week']);

/** A última quinta, 10:00 UTC, que já passou (ms). */
export function viradaDaSemana(agora) {
  const d = new Date(agora);
  const alvo = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() - VIRADA_DO_GTA.diaDaSemana + 7) % 7), VIRADA_DO_GTA.horaUtc);
  return alvo <= agora ? alvo : alvo - 7 * 24 * HORA_MS;
}

/**
 * @param {{ agora?: number, cache?: { updatedAt?: string | null, periodoFim?: string | null, atrasoAvisado?: string | null }, status?: string }} p `status`: o que a última consulta à fonte devolveu
 * @returns {{ semana: string, horas: number } | null} null = não há o que avisar
 */
export function semanalAtrasado({ agora = Date.now(), cache = {}, status = 'error' } = {}) {
  const virada = viradaDaSemana(agora);
  if (agora - virada < ESPERA_ATE_AVISAR_MS || FONTE_EM_DIA.has(status)) return null;
  const saiu = Date.parse(cache?.updatedAt ?? '');
  if (Number.isFinite(saiu) && saiu >= virada - ADIANTAMENTO_MS) return null;
  const semana = new Date(virada).toISOString().slice(0, 10);
  if (cache?.periodoFim > semana) return null; // o que saiu vale até depois desta quinta
  if (cache?.atrasoAvisado === semana) return null;
  return { semana, horas: Math.floor((agora - virada) / HORA_MS) };
}

/** O texto da DM. `status` é palavra fixa do próprio código. */
export function textoDoAtraso(status) {
  const porque = status === 'publish-error' ? 'eu achei os dados, mas não consegui publicar no canal' : status === 'none' ? 'o GTABase ainda mostra a semana passada, ou a página mudou' : 'não consegui ler o GTABase';
  return `A semana do GTA Online virou há mais de um dia e o semanal ainda não saiu: ${porque}. Continuo tentando de hora em hora e publico assim que der.`;
}
