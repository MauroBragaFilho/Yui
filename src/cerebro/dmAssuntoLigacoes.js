// As LIGAÇÕES de verdade do assunto na DM (src/cerebro/dmAssunto.js): a IA do cérebro, o semanal do GTA e o histórico da DM do dono. Fica separado para o módulo do
// assunto ser testado sem nada disto (os testes injetam dublês). Só é carregado quando YUI_DM_ASSUNTO está ligada.
import * as defaultAi from '../core/ai/manager.js';
import { buildPersonaPrompt } from '../core/persona.js';
import { buildConversationSystemPrompt } from '../core/ai/promptConversa.js';
import { stripThinking } from '../core/ai/limpezaResposta.js';
import { resolveContextTarget, recordContextExchange, initContextStore } from '../core/context/contextStore.js';
import { contextFromWire } from './metodos.js';
import { MARCADOR_NO_HISTORICO } from './dmAssunto.js';

/**
 * @param {{ ownerId: string, env?: object, ai?: object, agora?: () => number }} o
 * @returns {{ ia: (prompt: string) => Promise<string>, lerSemanal: () => Promise<object|null>, registrarNoHistorico: (texto: string) => boolean }}
 */
export function ligacoesDoAssunto({ ownerId, env = process.env, ai = defaultAi, agora = () => Date.now() }) {
  // O contexto do dono em DM, remontado como a conversa remonta (papel e escopo pessoal vêm daqui, nunca de quem afirma).
  const ctxDoDono = () => contextFromWire({ platform: 'discord', userId: String(ownerId), guildId: null, channelId: null, isDM: true }, { role: 'bot' });

  /** A IA pelo caminho que o cérebro já usa para texto curto fora de conversa: chamada isolada (sem histórico, memória, ferramentas nem busca), persona única da Yui. */
  const ia = async (prompt) => {
    const ctx = ctxDoDono();
    const system = buildConversationSystemPrompt({ persona: buildPersonaPrompt(ctx) || undefined, noToolRule: true }).withoutMemory;
    // sensível: a persona é a do dono em DM; nunca vai a provedor anônimo
    const bruto = await ai.isolatedChat({ prompt, system, ctx, sensitive: true });
    return stripThinking(String(bruto ?? '')).trim();
  };

  /** O bônus da semana (só leitura do banco do semanal). Falha = sem assunto. */
  const lerSemanal = async () => {
    const { weeklyRepository } = await import('../database/repositories/weeklyRepo.js');
    return weeklyRepository.getLatestValidWeekly();
  };

  /** A fala da Yui entra no contexto por horas da DM do dono (a mesma porta da conversa). Sem o contexto ligado, a resposta dele chega sem esta fala. */
  const registrarNoHistorico = (texto) => {
    const alvo = resolveContextTarget({ userId: String(ownerId), channelId: null, guildId: null, personal: true, record: true, userText: MARCADOR_NO_HISTORICO, env });
    if (!alvo.active) return false;
    try { initContextStore(); } catch { /* o contexto nunca derruba o assunto */ }
    const t = agora();
    return recordContextExchange(alvo, { userText: MARCADOR_NO_HISTORICO, assistantText: texto, userAt: t, assistantAt: t, source: 'assunto' }) === true;
  };

  return { ia, lerSemanal, registrarNoHistorico };
}
