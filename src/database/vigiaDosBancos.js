// Vigia dos bancos (18/12/2026): dois problemas que antes ficavam só no log, com o processo dizendo "estou bem".
//
//  1. TRAVA PERDIDA: o banco foi fechado sem gravar (src/database/db.js, onOwnerLockLost). Sem reiniciar, o cérebro segue no ar sem memória. A saúde passa a responder
//     "não estou bem" (saudeDosBancos) e o supervisor religa SÓ este processo depois de 3 respostas seguidas (~45 s); o aviso ao dono sai antes.
//  2. GRAVAÇÃO QUE FALHA (disco cheio, antivírus): o banco está certo na memória e só o arquivo ficou para trás. Aqui reiniciar PERDERIA o que mudou, então a saúde
//     continua boa: a vigia tenta gravar de novo sozinha, avisa o dono se não conseguir e avisa quando voltar.
//
// Serve ao cérebro e ao bot: não pode alcançar o Discord. Nos avisos e no log vão só nomes de bancos.
import { logger as loggerPadrao } from '../utils/logger.js';
import { avisarAteEntregar } from '../core/alerts.js';
import { databaseProblems, retryFailedSave } from './db.js';

export const INTERVALO_MS = 10_000;
const ESPERA_MIN_MS = 10_000;
const ESPERA_MAX_MS = 5 * 60_000;
const PARTES = Object.freeze({ cerebro: 'no cérebro', bot: 'no bot do Discord', unico: 'na Yui' });

/** O pedaço da resposta de saúde que fala dos bancos: vazio se nenhum fechou; senão, o pedido para o supervisor religar este processo. */
export function saudeDosBancos({ problemas = databaseProblems } = {}) {
  const { fechados, semGravar } = problemas();
  return { bancos: { fechados: fechados.length, semGravar: semGravar.length }, ...(fechados.length ? { ok: false, religar: 'banco-fechado' } : {}) };
}

/**
 * Liga a vigia. Uma por processo, depois de configureAlerts().
 * @returns {{ passada: () => void, parar: () => void }}
 */
export function iniciarVigiaDosBancos({
  papel = 'unico', logger = loggerPadrao, alertar = avisarAteEntregar, problemas = databaseProblems, regravar = retryFailedSave, agora = Date.now, intervaloMs = INTERVALO_MS,
} = {}) {
  const parte = PARTES[papel] ?? PARTES.unico;
  const avisados = new Set(); // bancos fechados já avisados
  const gravando = new Map(); // banco -> { tentarEm, espera }
  let avisoDeGravacao = null; // quem para o aviso, enquanto há um em aberto

  function passada() {
    const { fechados, semGravar } = problemas();
    const novos = fechados.filter((n) => !avisados.has(n));
    if (novos.length) {
      for (const n of novos) avisados.add(n);
      const separado = papel === 'cerebro' || papel === 'bot';
      alertar('banco-fechado', 'Perdi o acesso a um banco de dados',
        `A trava de ${novos.join(', ')} se perdeu ${parte}, e o banco foi fechado para não estragar os dados. ${separado ? 'Vou reiniciar esta parte sozinha em menos de um minuto.' : 'Reinicie a Yui para ele voltar.'}`,
        { level: 'error' });
    }

    const t = agora();
    for (const n of semGravar) {
      const g = gravando.get(n) ?? { tentarEm: t, espera: ESPERA_MIN_MS };
      gravando.set(n, g);
      if (t < g.tentarEm) continue;
      if (regravar(n)) continue;
      g.tentarEm = t + g.espera;
      g.espera = Math.min(ESPERA_MAX_MS, g.espera * 2);
    }
    const seguem = problemas().semGravar;
    const voltaram = [...gravando.keys()].filter((n) => !seguem.includes(n));
    for (const n of voltaram) gravando.delete(n);
    if (voltaram.length) logger.warn(`[Database] voltou a gravar em disco: ${voltaram.join(', ')}.`);
    if (seguem.length && !avisoDeGravacao) {
      avisoDeGravacao = alertar('banco-gravacao', 'Não estou conseguindo gravar em disco',
        `Bancos ${parte}: ${seguem.join(', ')}. O que mudou está só na memória: não reinicie a Yui nem desligue o PC agora. Veja se o disco está cheio ou se o antivírus está segurando a pasta. Continuo tentando e aviso quando voltar.`,
        { level: 'error' }) ?? (() => {});
    } else if (!seguem.length && avisoDeGravacao) {
      avisoDeGravacao(); // a DM que ainda não tinha saído não precisa mais sair
      avisoDeGravacao = null;
      alertar('banco-gravacao-voltou', 'Voltei a gravar em disco', `Os bancos ${parte} estão gravados. Já pode reiniciar a Yui ou desligar o PC.`, { level: 'info' });
    }
  }

  const timer = setInterval(() => {
    try { passada(); } catch (err) { logger.warn(`[Database] a vigia dos bancos falhou numa passada: ${String(err?.code ?? err?.message ?? 'erro').slice(0, 80)}`); }
  }, intervaloMs);
  timer.unref?.();
  return { passada, parar: () => clearInterval(timer) };
}
