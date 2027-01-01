// Pré-rotas por código do chat do app/painel (POST /v1/agent e POST /v1/chat), antes da pesquisa e da IA:
//  - continuidade (projetos e decisões), chave YUI_CONTINUIDADE: ver core/continuidade.js;
//  - listas, lembretes/resumo do dia e memória por conversa, chave YUI_APP_COMANDOS: as MESMAS funções da DM do Discord.
//  - comandos da live do YouTube, chave YUI_YOUTUBE_LIVE (adaptadores/youtube/pedido.js);
//  - imagem por conversa (preRotaDeImagem, abaixo), chave YUI_APP_IMAGEM: a Porta I do Discord; esta vale para quem a política permite, não só o dono.
//  - letra de música por conversa (preRotaDeLetra, abaixo), chave YUI_LETRAS (padrão ativo): "qual a letra de X" busca no LRCLIB pelo código; vale para qualquer pessoa autenticada.
// As chaves nascem desligadas e (menos a imagem) só valem para o DONO na memória pessoal. A resposta daqui não entra no histórico, no fio
// compartilhado nem na captura automática de memória; a auditoria leva só o tipo e o tamanho, nunca o texto.
import * as memoryStore from '../memory/store.js';
import { isMemoryEnabled } from '../discordAdapter.js';
import { audit as coreAudit } from '../audit.js';
import { apagarDoHistorico } from '../historico.js';
import { forgetUserContext } from '../context/contextStore.js';
import { rotearContinuidade, descartarContinuidade } from '../continuidade.js';
import { rotearAprendizado, descartarAprendizado } from '../memory/aprendizado.js';
import { routeLists, parseListRequest, appComandosLigado } from '../../handlers/listAssistant.js';
import { canalLigado, portaDoCanal } from '../../integrations/youtube/index.js';
import { detectMemoryIntent, runMemoryIntent, hasForgetAllPending, clearForgetAllPending } from '../../handlers/chatIntents.js';
import { routeReminders, parseReminderRequest, getReminderStore } from '../../reminders/assistant.js';
import { youtubeLigado } from '../../adaptadores/youtube/adaptador.js';
import { pedidoDeLive } from '../../adaptadores/youtube/pedido.js';
import { portaDaLive } from '../../adaptadores/youtube/porta.js';
import { reconhecerFraseDeCanal } from '../liveAmigos/canaisFrases.js';
import { rotearPresencaViva } from '../presencaViva/index.js';
import { servicoDaLiveAmigos } from '../liveAmigos/porta.js';
import { detectImageRequest, imagePreRouteEnabled, pickCreativePrompt } from '../../handlers/imageIntent.js';
import { preRouteDecision } from '../ai/searchIntent.js';
import { imagensDoApp } from '../imagemDoApp.js';
import { POLICY_STATES } from '../permissions.js';
import { logger as defaultLogger } from '../../utils/logger.js';
import { modoFaseD } from '../orquestracao/modoFaseD.js';
import { aparelhosDoDesktop } from '../desktop/aparelhos.js';
import { rotearResumoDoDesktop } from '../desktop/resumoDoDia.js';
import { rotearComentariosDeMidia } from '../desktop/midia.js';
import { rotearForaDoAr } from '../foraDoAr/conversa.js';
import { resolverPedidoDeLetra, auditarPedidoDeLetra, chaveDaConversa } from '../letras/servico.js';

export const FALHA_LEMBRETES = 'Não consegui mexer nos lembretes agora. Confira com "meus lembretes" e tente de novo daqui a pouco.';
export const FALHA_LISTAS = 'Não consegui mexer nas listas agora. Confira a lista e tente de novo daqui a pouco.';

const chaveDoApp = (userId) => `app:${userId}`; // a confirmação de "apagar tudo" do app não se mistura com a da DM

/**
 * @param {object} p  { ctx, message, histories }
 * @param {object} [deps]  injetáveis nos testes
 * @returns {Promise<null | { reply: string, kind: string }>}  null = segue o fluxo normal
 */
export async function preRotaDoApp({ ctx, message, histories }, {
  env = process.env, memory = memoryStore, reminderStore = getReminderStore, listStore = null, aoMudar = null, aoApagarMemoria = null,
  report = async (o) => (await import('../../reminders/service.js')).resumoDoDiaPedido(o), audit = coreAudit, logger = defaultLogger, faseD = null,
} = {}) {
  if (!ctx?.userId || ctx.role !== 'OWNER' || ctx.memoryScope !== 'personal') return null;
  const userId = String(ctx.userId);
  const falha = (kind, err, reply) => {
    logger.warn(`[API] pré-rota ${kind} falhou: ${String(err?.code ?? err?.name ?? 'erro').slice(0, 60)}`);
    return { kind, reply };
  };

  // A confirmação de "apagar tudo" vale só para a mensagem seguinte: qualquer outra (lista, lembrete, conversa com a IA) a descarta,
  // para um "sim" ou "quero" dito sobre outro assunto não apagar a memória.
  const apagarPendente = hasForgetAllPending(chaveDoApp(userId));
  clearForgetAllPending(chaveDoApp(userId));

  // Yui Desktop v1 (YUI_DESKTOP=ativo): "meus aparelhos do desktop" e "revoga o aparelho X". Só listar e revogar: APROVAR um pareamento ("sim 123456") nunca vale aqui, só pela DM.
  if (String(env.YUI_DESKTOP ?? 'off').trim().toLowerCase() === 'ativo') {
    try {
      const a = aparelhosDoDesktop().comando({ texto: message });
      if (a.handled) return { kind: 'desktop.aparelhos', reply: a.text };
    } catch (err) {
      return falha('desktop.aparelhos', err, 'Não consegui mexer nos aparelhos do desktop agora. Tente de novo daqui a pouco.');
    }
    // "o que você fez hoje no Desktop", "resumo do Desktop", "resumo do app": o resumo das últimas 24 h do registro do autorizador (a mesma função da DM das 21:00).
    const resumoDesk = rotearResumoDoDesktop({ text: message, isOwner: true }, { env });
    if (resumoDesk.handled) return { kind: 'desktop.resumo', reply: resumoDesk.text };
    // "para de comentar o que eu ouço/assisto", "pode comentar as músicas": liga e desliga os comentários da Yui sobre a música e o vídeo do momento (o app do Desktop).
    const midiaDesk = rotearComentariosDeMidia({ text: message, isOwner: true }, { env });
    if (midiaDesk.handled) return { kind: midiaDesk.kind, reply: midiaDesk.text };
  }
  // "você ficou fora do ar hoje?", "quando você caiu?" (YUI_FORA_DO_AR=ativo): o que o cérebro anotou; o modelo não sabe quando ela esteve desligada.
  const fora = rotearForaDoAr({ text: message, isOwner: true }, { env });
  if (fora.handled) return { kind: fora.kind, reply: fora.text };
  const cont = await rotearContinuidade({ text: message, ctx, interfaceId: 'app', memory, enabled: isMemoryEnabled(), env });
  if (cont.handled) {
    return { kind: `continuidade.${cont.kind}`, reply: cont.text };
  }
  // Aprendizado pelo chat (YUI_APRENDIZADO, Fase 2): "corrige: meu X é Y" e "lembra que meu X é Y"; a mesma memória da DM e do Desktop. Chave off: nada acontece.
  const apr = await rotearAprendizado({ text: message, ctx, interfaceId: 'app', memory, enabled: isMemoryEnabled(), env });
  if (apr.handled) {
    return { kind: `aprendizado.${apr.kind}`, reply: apr.text };
  }
  // Lista de canais do status da Yui (YUI_PRESENCA_VIVA): as MESMAS frases da DM, só o dono. Erro nunca cai na IA (o próprio módulo responde).
  const presenca = await rotearPresencaViva({ text: message, isOwner: true }, { env }).catch(() => ({ handled: false }));
  if (presenca.handled) return { kind: presenca.kind, reply: presenca.text };
  // Registro de canais autorizados da live (entrada automática por moderação, plano §13): as MESMAS frases da DM, só o dono. Erro nunca cai na IA (ela poderia fingir que registrou ou apagou).
  if (reconhecerFraseDeCanal(message)) {
    try {
      const servico = servicoDaLiveAmigos();
      const r = typeof servico?.comando === 'function' ? await servico.comando({ userId, texto: message, canal: 'app' }) : null;
      return { kind: 'live.canais', reply: r?.texto ?? 'O registro de canais da live está indisponível agora.' };
    } catch (err) {
      return falha('live.canais', err, 'Não consegui mexer no registro de canais da live agora.');
    }
  }
  // Comandos da live do YouTube (chave própria, YUI_YOUTUBE_LIVE). Erro nunca cai na IA (ela poderia fingir que entrou ou saiu).
  if (youtubeLigado(env) && pedidoDeLive(message)) {
    try {
      const live = portaDaLive() ? await portaDaLive().rotear({ userId, texto: message, canal: 'app' }) : { handled: true, text: 'A live está indisponível agora.' };
      if (live.handled) return { kind: 'live', reply: live.text };
    } catch (err) {
      return falha('live', err, 'Não consegui falar com o serviço da live agora.');
    }
  }
  // Fase D (YUI_FASE_D, padrão off): escrita com confirmação pela fachada da B2. Só o dono (já conferido acima); com a chave off nem carrega.
  if (modoFaseD(env) === 'ativo') {
    try {
      const fd = faseD ?? (await import('../orquestracao/acoesLocais.js')).faseDPadrao();
      const canal = ['android', 'desktop'].includes(ctx.platform) ? ctx.platform : 'panel';
      const d = await fd.processar({ userId, texto: message, canal, ehDono: true, origem: 'direct' });
      if (d?.handled) return { kind: 'faseD', reply: d.text };
    } catch (err) {
      logger.warn(`[API] Fase D falhou: ${String(err?.code ?? err?.name ?? 'erro').slice(0, 60)}`);
    }
  }
  // Fase E (YUI_TAREFAS, padrão off): comandos de objetivos (acompanha X, meus objetivos, pausa/cancela). Sem porta (off), nada acontece.
  if (['observar', 'ativo'].includes(String(env.YUI_TAREFAS ?? '').trim().toLowerCase())) {
    try {
      const porta = (await import('../tarefas/porta.js')).portaDeTarefas();
      const canal = ['android', 'desktop'].includes(ctx.platform) ? ctx.platform : 'panel';
      const t = porta ? await porta.processar({ userId, texto: message, canal, tipoDeCanal: 'private', ehDono: true }) : null;
      if (t?.handled) return { kind: 'tarefas', reply: t.text };
    } catch (err) {
      logger.warn(`[API] tarefas falharam: ${String(err?.code ?? err?.name ?? 'erro').slice(0, 60)}`);
    }
  }
  if (!appComandosLigado(env)) return null;

  // Mesma ordem da DM: listas, lembretes, memória. Erro em algo que ESCREVE não cai na IA (ela poderia fingir que fez).
  try {
    const listas = await routeLists({ text: message, userId, privado: ctx?.memoryScope === 'personal' }, { env, store: listStore });
    if (listas.handled) return { kind: 'listas', reply: listas.text };
  } catch (err) {
    if (parseListRequest(message)) return falha('listas', err, FALHA_LISTAS);
  }
  try {
    const lembretes = await routeReminders({ text: message, userId, canal: 'api', aparelho: ctx?.principal?.aparelhoId ?? ctx?.platform ?? null, privado: ctx?.memoryScope === 'personal' }, { store: reminderStore(), env, report, audit, aoMudar });
    if (lembretes.handled) return { kind: 'lembretes', reply: lembretes.text };
  } catch (err) {
    if (parseReminderRequest(message)) return falha('lembretes', err, FALHA_LEMBRETES);
  }
  // O canal do YouTube do dono (YUI_CANAL_YOUTUBE=ativo): só leitura. Uma falha aqui segue para a IA.
  if (canalLigado(env)) {
    const canal = await portaDoCanal(env).rotearNoApp({ ctx, texto: message }).catch(() => null);
    if (canal) return { kind: 'canal', reply: canal };
  }
  const intent = detectMemoryIntent(message, { direct: true, pendingForgetAll: apagarPendente });
  if (intent.kind !== 'none') {
    const run = await runMemoryIntent(intent, {
      userId, pendingKey: chaveDoApp(userId), platform: 'api', isDM: true, enabled: isMemoryEnabled(), memoryCtx: ctx, memory, audit,
      scopeLabel: '🔒 memória pessoal (permanente)',
      wipeContext: async (uid) => {
        histories?.delete(uid);
        descartarContinuidade(uid);
        descartarAprendizado(uid);
        aoApagarMemoria?.(uid);
        return (await forgetUserContext(uid)).turns;
      },
      wipeHistory: apagarDoHistorico,
    });
    if (run.handled) return { kind: `memoria.${intent.kind}`, reply: run.text };
  }
  return null;
}

/**
 * Pré-rota da IMAGEM (lacunas do painel, item 11; a Porta I do Discord, src/handlers/imageIntent.js): "gera uma imagem de um gato" e "desenha um dragão"
 * viram imagem pelo CÓDIGO, sem depender de o modelo lembrar da ferramenta. Só com a ferramenta disponível para esta pessoa (YUI_APP_IMAGEM=true, o gerador
 * registrado, a generate_image ligada no padrão global e o papel da política) e com YUI_IMAGE_PRE_ROUTE (padrão ligada). Pergunta de capacidade, negação,
 * edição, link e pedido explícito de PESQUISA nunca viram imagem (as mesmas regras do Discord). Se a política pede confirmação (ASK) ou aprovação
 * (CRITICAL), a pré-rota sai e o pedido segue para o agente, que sabe pedir a confirmação.
 * @returns {Promise<null | { kind: string, reply: string, imagem?: { url: string, alt: string, expiresInSec: number }, limiteImagem?: { minutos: number } }>}
 */
export async function preRotaDeImagem({ ctx, message, origin }, { env = process.env, imagens = imagensDoApp(), rnd = Math.random } = {}) {
  if (!ctx?.userId || !imagePreRouteEnabled(env) || !imagens.disponivel(ctx)) return null;
  const pedido = detectImageRequest(message, { direct: true });
  if (!pedido.explicit) return null;
  if (preRouteDecision(message, { direct: true }).explicit) return null;
  const r = await imagens.gerar({ ctx, prompt: pedido.vague ? pickCreativePrompt(rnd) : pedido.subject, via: 'prerota', origin });
  if (r.kind === 'imagem.negada' && (r.decisao === POLICY_STATES.ASK || r.decisao === POLICY_STATES.CRITICAL)) return null;
  return { kind: r.kind, reply: r.texto, ...(r.imagem ? { imagem: r.imagem } : {}), ...(r.limite ? { limiteImagem: { minutos: r.limite.minutos } } : {}) };
}

/**
 * Letra de música por conversa (a Porta de letras do Discord, no chat do app): "qual a letra de X", "me manda a letra da música X". O CÓDIGO reconhece a frase
 * (só a fala literal da pessoa) e busca no LRCLIB; devolve a letra inteira (o app é conversa privada), o "não achei" ou o "fora do ar". YUI_LETRAS=off desliga.
 * Nunca lança: qualquer falha segue o fluxo normal. A auditoria leva só o resultado e o tamanho, nunca a letra nem o nome da música.
 * @returns {Promise<null | { kind: string, reply: string }>}
 */
export async function preRotaDeLetra({ ctx, message }, { env = process.env, cliente = null, fetchImpl = null, genius = null, geniusFetch = null, agora = undefined, audit = undefined } = {}) {
  try {
    if (!ctx?.userId) return null;
    // seguimento ("e a X?" logo depois de um pedido de letra): a conversa do app é a pessoa
    const r = await resolverPedidoDeLetra({ texto: message, env, markdown: false, contexto: { direct: true }, conversa: chaveDaConversa('app', ctx.userId) }, { cliente, fetchImpl, genius, geniusFetch, agora });
    if (!r.handled) return null;
    auditarPedidoDeLetra(ctx, { resultado: r.tipo, canal: 'app', chars: r.chars, via: r.via }, audit);
    return { kind: `letra.${r.tipo}`, reply: r.texto };
  } catch {
    return null;
  }
}
