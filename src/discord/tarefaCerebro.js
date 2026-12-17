// As TAREFAS de texto da Yui (core/ai/promptTarefas.js), lado do BOT: a análise e a tradução do semanal do GTA, os comentários do /sauce e as frases do
// status. O mesmo molde do comentarioCerebro.js:
//  - processo único (sem YUI_CEREBRO_EXTERNO): EXATAMENTE como antes: o generateResponse do bot com o mesmo pedido e as mesmas opções;
//  - cérebro separado: um chat.tarefa com o tipo e só os DADOS; o cérebro monta o pedido, chama a IA dele e devolve o texto. O bot não usa IA própria.
// Cérebro fora, ocupado ou IA sem resposta: '' (cada chamador já tem o seu plano B: o glossário, o embed sozinho, a frase de reserva).
import { generateResponse, channelFactsForCerebro } from '../handlers/llmHandler.js';
import { isChatRemote, pedirTarefa } from './turnoCerebro.js';
import { fatosDoComentario } from './comentarioCerebro.js';
import { TAREFAS, promptDaTarefa, dadosDaTarefa } from '../core/ai/promptTarefas.js';
import { logger } from '../utils/logger.js';

const SEM_FERRAMENTAS = Object.freeze({ allowSearch: false, disableTools: true });
/** As opções de sempre de cada tarefa no generateResponse do bot (processo único). */
const OPCOES = Object.freeze({
  'sauce-duvida': Object.freeze({ ...SEM_FERRAMENTAS, skipLocal: true }),
  'sauce-comentario': Object.freeze({ ...SEM_FERRAMENTAS, skipLocal: true }),
  presenca: Object.freeze({ ...SEM_FERRAMENTAS, noHistory: true, sensitive: false, isInternalComment: true }),
});

/**
 * Uma tarefa de texto da Yui. `interaction`: só nas tarefas que nascem de um comando (/sauce); `channelId` e `guildId`: o ajuste do canal, se houver.
 * @returns {Promise<string>} o texto da IA ('' quando não houver)
 */
export async function tarefaDaYui(tipo, dados, { interaction = null, channelId = interaction?.channelId ?? null, guildId = null } = {}) {
  if (!isChatRemote()) return generateResponse(promptDaTarefa(tipo, dados), channelId, { ...(OPCOES[tipo] ?? SEM_FERRAMENTAS), ...(TAREFAS[tipo]?.saida ? { saidaMinima: TAREFAS[tipo].saida } : {}), ...(guildId ? { guildId } : {}) });
  let enxutos;
  try { enxutos = dadosDaTarefa(tipo, dados); } catch (err) {
    logger.warn(`[Tarefa] ${tipo}: dados que não servem (${err?.message ?? 'erro'}); sai sem a IA.`);
    return '';
  }
  const fatos = interaction ? fatosDoComentario(interaction) : { channel: channelFactsForCerebro({ guildId, channelId }) };
  const out = await pedirTarefa(tipo, enxutos, fatos);
  return out.failed ? '' : out.text;
}
