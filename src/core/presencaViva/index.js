// Porta pública da presença viva para os lugares onde o dono fala com a Yui (DM do Discord no processo único, cérebro separado, app). Nada daqui importa o Discord.
import { ROLES } from '../permissions.js';
import { rotearPresencaViva } from './frases.js';

export { rotearPresencaViva, reconhecerFraseDePresenca, lerEnderecoDoCanal } from './frases.js';
export { presencaVivaLigada, intervaloDeLeituraMs } from './chave.js';

/**
 * A mesma pré-rota no CÉREBRO (cérebro separado): só o dono, em qualquer lugar onde ele fale (DM ou servidor), nunca voz nem terceiros, só frase inteira.
 * ESCRITOR ÚNICO da lista: com o cérebro separado, quem grava a lista é o cérebro (o bot só lê); no processo único é o próprio bot, pela DM (llmHandler).
 * @returns {Promise<null | { resposta: string, kind: string }>}
 */
export async function preRotaDaPresencaNoCerebro({ ctx, call = {}, texto } = {}, { env = process.env, deps = {} } = {}) {
  if (!ctx || ctx.role !== ROLES.OWNER) return null;
  if (call.voice || call.voiceItem || call.voiceInteraction || call.thirdParty || call.chatter) return null;
  const r = await rotearPresencaViva({ text: texto, isOwner: true }, { env, ...deps });
  return r.handled ? { resposta: r.text, kind: r.kind } : null;
}
