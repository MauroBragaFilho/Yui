// FASE E: os dois caminhos de aviso das tarefas persistentes no cérebro (impedimento e novidade) passando pelo filtro de avisos (YUI_AVISOS_FILTRO).
// De madrugada (YUI_SILENCIO) a novidade espera a próxima rodada mesmo com o filtro desligado: ninguém acorda com preço de jogo.
// Moram aqui, e não inline no cerebro.js, para o teste de integração exercitar o mesmo código de produção.
// Impedimento (Importante) e novidade (Informativo) passam pelo filtro de avisos; com YUI_AVISOS_FILTRO=off é a DM direta de sempre.
// A novidade nunca é guardada na fila (o texto não vai ao disco): se o silêncio ou o teto segura, volta como 'adiado' e a próxima rodada tenta de novo.

import { emSilencio, lerSilencio } from '../avisos/regras.js';
import { fusoDoDono } from '../fuso.js';

/**
 * @param {{ avisos: object, dmThroughBot: Function, observarAviso: Function, env?: object, agora?: Function }} deps
 * @returns {{ avisarTarefa: Function, entregarTarefa: Function }}
 */
export function criarAvisosDasTarefas({ avisos, dmThroughBot, observarAviso, env = process.env, agora = () => Date.now() }) {
  const avisarTarefa = async (dono, texto, { chave = 'tarefa:impedimento' } = {}) => {
    const r = await avisos.filtrar({ chave, texto });
    if (r?.acao === 'adiado') return;
    try { await dmThroughBot(dono, texto, 'alerta'); } catch (err) { if ((await avisos.filtrar({ chave, texto, falhou: true }))?.acao === 'adiado') return; throw err; }
    observarAviso({ chave });
  };
  const entregarTarefa = async (dono, texto, { chave = 'tarefa:achado' } = {}) => {
    if (emSilencio(agora(), lerSilencio(env.YUI_SILENCIO), fusoDoDono(env)) || !avisos.podeSair(chave)) return 'adiado';
    await dmThroughBot(dono, texto, 'alerta');
    avisos.registrarEnvio(chave);
    observarAviso({ chave });
    return 'enviado';
  };
  return { avisarTarefa, entregarTarefa };
}
