// As LIGAÇÕES de verdade do assunto na DM (src/cerebro/dmAssunto.js): a IA do cérebro, o semanal do GTA e o histórico da DM do dono. Fica separado para o módulo do
// assunto ser testado sem nada disto (os testes injetam dublês). Só é carregado quando YUI_DM_ASSUNTO está ligada.
import * as defaultAi from '../core/ai/manager.js';
import { buildPersonaPrompt } from '../core/persona.js';
import { buildConversationSystemPrompt } from '../core/ai/promptConversa.js';
import { stripThinking } from '../core/ai/limpezaResposta.js';
import { resolveContextTarget, recordContextExchange, initContextStore } from '../core/context/contextStore.js';
import { contextFromWire } from './metodos.js';
import { MARCADOR_NO_HISTORICO } from './dmAssunto.js';
import { criarAvisosPessoais } from './avisosPessoais.js';
import { dadosParaAvisosPessoais } from '../integrations/google/index.js';
import { getReminderStore } from '../reminders/assistant.js';
import { ehAvisoDeLembrete } from '../core/avisos/propostaAberta.js';
import { criarFonteDaSemana } from '../integrations/google/semanaSozinha.js';

/**
 * @param {{ ownerId: string, env?: object, ai?: object, agora?: () => number }} o
 * @returns {{ ia: (prompt: string) => Promise<string>, registrarNoHistorico: (texto: string) => boolean, pessoal: object, semana: object }}
 * (O semanal do GTA NÃO vem daqui: o banco gta-semanal é do bot e o cérebro não o abre; o assunto lê a semana do estado da presença viva, que o bot grava.)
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

  /** A fala da Yui entra no contexto por horas da DM do dono (a mesma porta da conversa). Sem o contexto ligado, a resposta dele chega sem esta fala. */
  const registrarNoHistorico = (texto) => {
    const alvo = resolveContextTarget({ userId: String(ownerId), channelId: null, guildId: null, personal: true, record: true, userText: MARCADOR_NO_HISTORICO, env });
    if (!alvo.active) return false;
    try { initContextStore(); } catch { /* o contexto nunca derruba o assunto */ }
    const t = agora();
    return recordContextExchange(alvo, { userText: MARCADOR_NO_HISTORICO, assistantText: texto, userAt: t, assistantAt: t, source: 'assunto' }) === true;
  };

  /** Os avisos pessoais (YUI_DM_ASSUNTO_PESSOAL): nada é lido aqui; o assunto só os consulta com a chave ligada. O cérebro é o dono dos lembretes e quem já lê o Google. */
  const pessoal = criarAvisosPessoais({
    env,
    lerGoogle: ({ agora: t, comTarefas }) => dadosParaAvisosPessoais({ env, agora: t, comTarefas }),
    lerLembretes: () => getReminderStore().list(),
    // o aviso com ação (YUI_DM_ASSUNTO_AGIR): quem propõe é quem depois recebe a resposta
    montarAcao: async (aviso, { agora: t }) => (ehAvisoDeLembrete(aviso.id)
      ? (await import('../reminders/lembreteAdiado.js')).montarLembreteAdiado({ id: aviso.id, store: getReminderStore(), agora: t, env })
      : (await (await import('../integrations/google/assistenteEscrita.js')).assistenteDoProcesso(env)).montarAviso(aviso, { agora: t, dono: ownerId })),
    // o que ela fez sozinha e foi interrompida antes de contar (YUI_DM_ASSUNTO_SOZINHA)
    conferirFeito: async (feito) => (feito.tipo === 'lembrete'
      ? (await import('../reminders/lembreteAdiado.js')).conferirLembrete({ itens: feito.itens, store: getReminderStore() })
      : (await (await import('../integrations/google/assistenteEscrita.js')).assistenteDoProcesso(env)).conferirFeito(feito)),
  });

  /** A semana sem ele pedir (YUI_GOOGLE_SEMANA_SOZINHA): também só é consultada com a chave ligada. Quem lê o Google é o assistente que depois recebe o "sim". */
  const semana = criarFonteDaSemana({
    env,
    montar: async (o) => (await (await import('../integrations/google/assistenteEscrita.js')).assistenteDoProcesso(env)).montarSemanaSozinha(o),
  });

  return { ia, registrarNoHistorico, pessoal, semana };
}
