// A PORTA da live dos amigos: o bot fala com o serviço por aqui, sem saber onde ele roda.
//  - processo único: a porta é o próprio serviço (index.js);
//  - cérebro separado: no bot, a porta pede pelo canal (canalCerebro.js); no cérebro, o serviço é registrado para os "esquecer".
// O gancho dos "esquecer" (forgetAll e forgetUserContext) só age no processo onde o serviço mora; nos outros não faz nada.

let porta = null;
let servicoLocal = null;

import { liveAmigosAtiva } from './modo.js';
import { canalDoDono, entradaDoDonoLigada } from '../live/entradaAutoDono.js';

/** @param {{ comando: Function, botao: Function, mensagemEnviada: Function, gastoAvisador?: Function } | null} p */
export function definirPortaLiveAmigos(p) { porta = p ?? null; }
export function portaLiveAmigos() { return porta; }

// O orçamento de cota (E3.1): quem mora no cérebro (ou no processo único) registra aqui, e a live do dono anota o gasto dela por aqui. No bot separado não há orçamento (só a ponte do avisador).
let orcamentoLocal = null;
export function definirOrcamento(o) { orcamentoLocal = o ?? null; }
export function orcamentoDoProcesso() { return orcamentoLocal; }

/**
 * O AVISADOR de YouTube relata as unidades que gastou no ciclo (só um número). No processo único a porta é o serviço; no bot separado, o canal até o cérebro.
 * Só com YUI_LIVE_AMIGOS=true (sem ele não há orçamento a alimentar). Nunca lança. @returns {Promise<boolean>} true se o relato saiu
 */
export async function relatarGastoDoAvisador(unidades, env = process.env) {
  try {
    if (!liveAmigosAtiva(env) || !Number.isInteger(unidades) || unidades <= 0 || typeof porta?.gastoAvisador !== 'function') return false;
    await porta.gastoAvisador({ unidades });
    return true;
  } catch { return false; }
}

/**
 * O AVISADOR relata uma live de um canal interno (`live_started` ou `live_ended`; E3.2). No processo único a porta é o serviço; no bot separado, o canal até o cérebro. Só o necessário:
 * `{ tipo, canalId, videoId, chatId, emMs }` (nada de título, nome ou miniatura). Só com YUI_LIVE_AMIGOS=true e só para evento marcado como de amigo. Nunca lança.
 * @returns {Promise<boolean>} true se o relato saiu
 */
export async function relatarLiveEvento(evento, env = process.env) {
  try {
    if (!['live_started', 'live_ended'].includes(evento?.type) || typeof porta?.liveEvento !== 'function') return false;
    // Passa o evento de canal de amigo (com a máquina dos amigos viva: vínculo OU entrada automática) e o do canal do DONO (com YUI_LIVE_DONO_AUTO ligada). O serviço decide o que fazer.
    const doDono = entradaDoDonoLigada(env) && evento?.channelId === canalDoDono(env);
    if (!doDono && !(liveAmigosAtiva(env) && evento?.amigo === true)) return false;
    await porta.liveEvento({
      tipo: evento.type, canalId: String(evento.channelId ?? ''), videoId: String(evento.videoId ?? ''),
      chatId: typeof evento.activeLiveChatId === 'string' ? evento.activeLiveChatId : null, emMs: Date.now(),
    });
    return true;
  } catch { return false; }
}

/** O serviço que mora NESTE processo (cérebro ou processo único), para os "esquecer". */
export function definirServicoLiveAmigos(s) { servicoLocal = s ?? null; }
/** O serviço que mora neste processo (o app e o painel falam com ele; null onde ele não mora). */
export const servicoDaLiveAmigos = () => servicoLocal;

/** Chamado pelos "esquecer" da Yui: se a pessoa tem vínculo, ele é apagado pela mesma rotina do "apagar meus dados". Nunca lança. */
export function apagarVinculoDe(userId) {
  if (!servicoLocal || !userId) return;
  try {
    Promise.resolve(servicoLocal.apagarVinculoDe(String(userId))).catch(() => {});
  } catch { /* o esquecer nunca falha por causa do vínculo */ }
}
