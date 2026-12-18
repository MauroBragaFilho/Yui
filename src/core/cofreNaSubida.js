// O cofre de ajustes (secrets/painel-config.json) na SUBIDA: conta no log o que aconteceu e, se ele não abriu, avisa o dono até a mensagem sair.
// Nasceu da falha de 17/12/2026: o cérebro subiu sem abrir o cofre, o bot abriu, e por 22 horas cada um usou uma configuração, sem uma linha no log.
// As tentativas são de src/core/painelConfig.js (aplicarPainelConfigNaSubida, antes de tudo). Aqui já existem o log e o aviso. Usado pelo cérebro e pelo bot:
// não pode alcançar o Discord. Nada daqui mostra nome nem valor de ajuste.
import { logger as loggerPadrao } from '../utils/logger.js';
import { avisarAteEntregar } from './alerts.js';
import { estadoDoCofreNaSubida } from './painelConfig.js';

const PARTES = Object.freeze({ cerebro: 'O cérebro', bot: 'O bot do Discord', unico: 'A Yui' });
const MOTIVOS = Object.freeze({
  protecao: 'O Windows não abriu a proteção do arquivo (acontece com o computador ainda ligando)',
  leitura: 'O Windows não deixou ler o arquivo',
  conteudo: 'O arquivo está estragado (a cópia anterior fica ao lado dele, com o final .bak)',
});

/**
 * Chame uma vez por processo, depois de configureAlerts().
 * @param {{ papel: 'cerebro'|'bot'|'unico', estado?: object|null, logger?: object, alertar?: Function }} p
 * @returns {'ok'|'demorou'|'ausente'|'fechado'|'sem-dados'}
 */
export function relatarCofreNaSubida({ papel, estado = estadoDoCofreNaSubida(), logger = loggerPadrao, alertar = avisarAteEntregar } = {}) {
  if (!estado) return 'sem-dados';
  const segundos = Math.round(estado.ms / 1000);
  if (estado.situacao === 'ausente') return 'ausente'; // nunca se gravou nada pelo painel: vale o .env, como sempre
  if (estado.situacao === 'ok') {
    if (estado.tentativas > 1) {
      logger.warn(`[Cofre] os ajustes do painel só abriram na tentativa ${estado.tentativas} (${segundos} s): ${estado.aplicados} em uso.`);
      return 'demorou';
    }
    logger.info(`[Cofre] ajustes do painel em uso: ${estado.aplicados}.`);
    return 'ok';
  }
  const parte = PARTES[papel] ?? PARTES.unico;
  const motivo = MOTIVOS[estado.motivo] ?? 'Não sei o motivo';
  logger.error(`[Cofre] os ajustes do painel NÃO abriram (${estado.motivo ?? 'sem motivo'}; ${estado.tentativas} tentativa(s), ${segundos} s): este processo subiu só com o .env.`);
  alertar(
    'cofre-ajustes',
    'Os ajustes do painel não abriram',
    `${parte} subiu sem os ajustes que você mudou pelo painel e está usando só o .env. ${motivo}. ${estado.motivo === 'conteudo' ? 'Reiniciar não resolve: o arquivo precisa ser recuperado.' : 'Reinicie a Yui pelo aplicativo (Central) para ela tentar de novo.'}`,
    { level: 'error' },
  );
  return 'fechado';
}
