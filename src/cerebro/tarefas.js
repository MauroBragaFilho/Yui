// As TAREFAS de texto e o RÁDIO por voz no CÉREBRO: o que ainda usava a IA do bot com o cérebro separado passa a sair daqui.
//
//  chat.tarefa (cérebro <- bot, só o papel bot): { tipo, dados, channel, turn?, ctx?, call? } -> { text, model, failed, recusado? }. Os tipos e os textos
//    estão em core/ai/promptTarefas.js (o semanal do GTA, o /sauce e as frases do status): o bot manda só dados, nunca texto livre para a IA.
//  chat.radio  (cérebro <- bot, só o papel bot): { pedido, historico, maxTokens, temperature, sensitive } -> { escolha }. A IA só ESCOLHE a ferramenta do
//    rádio (core/ai/radioIa.js); quem executa é o bot, com as guardas dele.
//
// Garantias (as mesmas do chat.comentario): chamada isolada, sem memória, sem busca, nada gravado e fora da fila da conversa; a tarefa de uma pessoa tem o
// contexto REMONTADO aqui (bloqueada não recebe nada; conversa privada nunca vai a provedor anônimo). O log só leva o tipo e códigos, nunca o texto.
import * as defaultAi from '../core/ai/manager.js';
import { buildConversationSystemPrompt } from '../core/ai/promptConversa.js';
import { stripThinking } from '../core/ai/limpezaResposta.js';
import { TAREFAS, promptDaTarefa, dadosDaTarefa, prazoDaTarefaMs } from '../core/ai/promptTarefas.js';
import { pedirAoControlador, PRAZO_DO_RADIO_MS } from '../core/ai/radioIa.js';
import { ChannelError } from '../core/channel/protocol.js';
import { logger as defaultLogger } from '../utils/logger.js';
import { turnFactsFromWire, channelFactsFromWire, pedidoDeLimiteDoCanal } from './conversa.js';

/** Quantas tarefas podem rodar ao mesmo tempo (acima disso, sai sem a IA: cada chamador tem o seu plano B). */
export const TAREFAS_MAX = 6;

/** Tudo injetável para teste. @param {{ ai?: object, gateway?: object, env?: object, logger?: object }} [deps] */
export function createTaskBrain(deps = {}) {
  const ai = deps.ai ?? defaultAi;
  const env = deps.env ?? process.env;
  const logger = deps.logger ?? defaultLogger;
  let ativas = 0;
  const counters = { pedidos: 0, respondidos: 0, semTexto: 0, falhasIa: 0, recusadosOcupado: 0, recusadosBloqueado: 0, radio: 0, falhasRadio: 0, porTipo: {} };

  async function tarefa(p, meta = {}) {
    const tipo = String(p?.tipo ?? '');
    let dados;
    try { dados = dadosDaTarefa(tipo, p?.dados); } catch (err) { throw new ChannelError('BAD_PARAMS', String(err?.message ?? 'Tarefa inválida.')); }
    const regra = TAREFAS[tipo];
    const f = regra.pessoa ? turnFactsFromWire(p, meta) : null; // lança BAD_PARAMS sem os fatos da interação
    const channel = channelFactsFromWire(p.channel);
    counters.pedidos += 1;
    counters.porTipo[tipo] = (counters.porTipo[tipo] ?? 0) + 1;
    if (f?.ctx.role === 'BLOCKED') { counters.recusadosBloqueado += 1; return { text: '', model: null, failed: false, recusado: 'bloqueado' }; }
    if (ativas >= TAREFAS_MAX) {
      counters.recusadosOcupado += 1;
      logger.warn?.(`[Tarefa] ${ativas} tarefa(s) já rodando: ${tipo} sai sem a IA.`);
      return { text: '', model: null, failed: true, recusado: 'ocupado' };
    }
    const sensitive = f !== null && (f.ctx.memoryScope === 'personal' || !f.ctx.guildId);
    const system = buildConversationSystemPrompt({ serverPrompt: channel.serverPrompt, radioBlock: channel.radioBlock, channelSettings: channel.channelSettings, noToolRule: true }).withMemory;
    const doCanal = pedidoDeLimiteDoCanal(channel);
    const tokensPorProvedor = regra.saida ? { canal: doCanal.canal ?? {}, minimo: regra.saida } : doCanal;
    ativas += 1;
    try {
      const raw = await ai.isolatedChat({
        prompt: promptDaTarefa(tipo, dados), system, ctx: f?.ctx ?? null, sensitive, tokensPorProvedor,
        deadlineAt: Date.now() + prazoDaTarefaMs(tipo), continuar: regra.continuar,
      });
      const text = stripThinking(String(raw ?? '')).trim();
      if (text) counters.respondidos += 1; else counters.semTexto += 1;
      const backend = (ai.listBackends?.() ?? []).find((b) => b.active)?.name ?? 'cérebro';
      return { text, model: `cérebro (${backend})`, failed: false };
    } catch (err) {
      counters.falhasIa += 1;
      logger.warn?.(`[Tarefa] a IA não respondeu (${tipo}): ${String(err?.code ?? err?.message ?? 'erro').slice(0, 60)}.`);
      return { text: '', model: null, failed: true };
    } finally {
      ativas -= 1;
    }
  }

  async function radio(p) {
    const pedido = typeof p?.pedido === 'string' ? p.pedido.trim().slice(0, 2000) : '';
    if (!pedido) throw new ChannelError('BAD_PARAMS', 'O pedido ao rádio veio vazio.');
    const historico = (Array.isArray(p.historico) ? p.historico : []).slice(-10)
      .filter((h) => (h?.role === 'user' || h?.role === 'assistant') && typeof h.content === 'string')
      .map((h) => ({ role: h.role, content: h.content.slice(0, 1000) }));
    const maxTokens = Number.isInteger(p.maxTokens) ? Math.min(8192, Math.max(64, p.maxTokens)) : 1024;
    const temperature = Number.isFinite(p.temperature) ? Math.min(2, Math.max(0, p.temperature)) : 0.7;
    counters.radio += 1;
    try {
      const gateway = deps.gateway ?? (await import('../gateway/index.js')).getGateway(env);
      const r = await pedirAoControlador(gateway, { pedido, historico, maxTokens, temperature, sensitive: p.sensitive === true });
      const c = r?.choices?.[0];
      const chamada = c?.message?.tool_calls?.[0]?.function;
      return {
        escolha: {
          finish_reason: typeof c?.finish_reason === 'string' ? c.finish_reason : null,
          message: {
            content: typeof c?.message?.content === 'string' ? c.message.content.slice(0, 8000) : null,
            ...(chamada ? { tool_calls: [{ type: 'function', function: { name: String(chamada.name ?? ''), arguments: String(chamada.arguments ?? '{}') } }] } : {}),
          },
        },
      };
    } catch (err) {
      counters.falhasRadio += 1;
      logger.warn?.(`[Rádio] a IA não escolheu a ação (${String(err?.code ?? err?.message ?? 'erro').slice(0, 60)}).`);
      throw new ChannelError('IA_INDISPONIVEL', 'A IA não respondeu ao pedido do rádio.');
    }
  }

  return { tarefa, radio, stats: () => ({ ...counters, porTipo: { ...counters.porTipo }, ativas, max: TAREFAS_MAX }) };
}

/** Registra chat.tarefa e chat.radio no servidor do canal (só o papel bot). */
export function registerTaskMethods(server, deps = {}) {
  const brain = deps.brain ?? createTaskBrain(deps);
  server.handle('chat.tarefa', (p, meta) => brain.tarefa(p, meta), { roles: ['bot'], timeoutMs: prazoDaTarefaMs() + 5_000 });
  server.handle('chat.radio', (p) => brain.radio(p), { roles: ['bot'], timeoutMs: PRAZO_DO_RADIO_MS + 5_000 });
  return { methods: ['chat.tarefa', 'chat.radio'], brain };
}
