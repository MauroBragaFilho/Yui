import { SlashCommandBuilder } from 'discord.js';
import { setGlobalContext } from '../setGlobalContext.js';
import { isGtaTopic } from '../../core/ai/temaGta.js';
import { config } from '../../config/index.js';
import { recordInteraction } from '../../core/interactionStats.js';
import { gtaoRepository } from '../../database/repositories/gtaoRepo.js';
import { getCurrentWeekKey } from '../../utils/weekKey.js';
import { buscarConhecimento, tirarCodigos } from '../../utils/knowledgeBase.js';
import { generateResponse, runResearchFor, isToolDisabled, stripThinking, isSystemReply, createAskTurnForCerebro, withCerebroModelFooter } from '../../handlers/llmHandler.js';
import { isRemoteTurn, isCerebroUnavailable, CEREBRO_UNAVAILABLE_TEXT } from '../turnoCerebro.js';
import { contextFromDiscord } from '../../core/discordAdapter.js';
import { isOwnerId } from '../../core/permissions.js';
import { buildWebContextPrompt } from '../../handlers/llmSafety.js';
// Pesquisa na web: o /yui e o +yui usam o MESMO agente da fila (Porta A: pré-rota; Portas C e D: promessa vazia e guarda final).
import { routeExplicitResearch, reviewResearchReply } from '../../core/ai/manager.js';
// Sem o dono da cota por hora ou sem o registro em disco a busca NÃO sai: a Yui avisa, com o texto único, que a pesquisa está temporariamente indisponível.
import { comAvisoDeIndisponivel } from '../../search/indisponivel.js';
// Lista de mods (Minecraft): o CÓDIGO procura cada nome no Modrinth (a IA não inventa link). Fora da fila, como o resto do /yui.
import { routeModList } from '../../handlers/modListResolver.js';
import { routeLists } from '../../handlers/listAssistant.js';
import { routeReminders, parseReminderRequest } from '../../reminders/assistant.js';
import { recusaDeLembrete } from '../../handlers/ferramentaDesligada.js';
import { SAFE_ALLOWED_MENTIONS } from '../mentions.js';
import { sendLongReply, parseMaxParts, formatDeliveryLog, createProgressReporter } from '../longReply.js';
import {
  resolveContextTarget,
  initContextStore,
  runWithContext,
  recordContextExchange,
  isErrorReply,
  isUnsafeForContext,
  ERROR_MARKER,
} from '../../core/context/contextStore.js';
import { logger } from '../../utils/logger.js';
import { isExpiredInteractionError } from '../../core/alerts.js';
import { contarInteracaoVencida } from '../interacaoVencida.js';
// A busca dos veículos e armas citados (GTACars + dump DurtyFree) mora em src/services/gta/vehicles/contextoDeVeiculos.js desde 02/12/2026: o MESMO código
// do /yui serve todos os chats (o chat comum inventava o preço de um carro).
import { analisarContextoGta } from '../../services/gta/vehicles/contextoDeVeiculos.js';

function buildGtaDataContext() {
  const parts = [];

  const daily = gtaoRepository.getLatestDaily()?.data;
  if (daily) {
    const gv = daily.gunVan;
    const dealers = daily.streetDealers?.dealers;
    const tt = daily.timeTrials;

    parts.push(`DADOS DE HOJE (${daily.date || 'data desconhecida'}):`);
    if (gv) {
      const armas = (gv.weapons || []).map((w) => w.name).join(', ');
      parts.push(`- Van de Armas: ${gv.locationName} | Itens em destaque: ${armas || 'N/A'}`);
    }
    if (dealers?.length) {
      const listaDealers = dealers.map((d) => `${d.locationName} (premium: ${d.premiumProduct})`).join('; ');
      parts.push(`- Comerciantes: ${listaDealers}`);
    }
    if (daily.collectibles?.shipwreck) {
      parts.push(`- Naufrágio (Shipwreck): ${daily.collectibles.shipwreck.locationName}`);
    }
    if (tt) {
      parts.push(
        `- Desafios Contra o Relógio: RC Bandito em ${tt.rcBandito?.locationName}; Junk Energy Bike em ${tt.junkEnergyBike?.locationName}`
      );
    }
  }

  // Só semanal VÁLIDO (um artigo de notícia gravado como semanal não entra); se for de outra semana, a IA recebe o aviso.
  const weeklyRow = gtaoRepository.getLatestValidWeekly?.() ?? gtaoRepository.getLatestWeekly();
  if (weeklyRow?.data) {
    const outraSemana = weeklyRow.event_week && weeklyRow.event_week !== getCurrentWeekKey();
    parts.push(outraSemana
      ? `\nDADOS DO SEMANAL (ATENÇÃO: são da semana ${weeklyRow.event_week}, NÃO desta semana; avise o usuário que podem estar desatualizados):\n${JSON.stringify(weeklyRow.data)}`
      : `\nDADOS DA SEMANA ATUAL:\n${JSON.stringify(weeklyRow.data)}`);
  }

  return parts.length > 0 ? parts.join('\n') : null;
}

/**
 * Extrai palavras (e bigramas) relevantes da pergunta do usuário e busca
 * correspondências no dump de veículos e armas do jogo. Isso permite que
 * a IA responda com dados técnicos reais (classe, fabricante, categoria,
 * etc) em vez de "chutar" com conhecimento genérico de treinamento.
 */
export function buildVehicleWeaponContext(pergunta) {
  return analisarContextoGta(pergunta).data;
}

/** { data, strong }: os veículos/armas citados (o formato do /yui). @see src/services/gta/vehicles/contextoDeVeiculos.js */
export { analisarContextoGta };

// Assuntos de GTA Online: só nesses casos injetamos os dados do jogo e o conhecimento
// de GTA no prompt (em conversa sobre outros jogos eles só gastariam tokens e puxariam o tema).
// A detecção mora em src/core/ai/temaGta.js (o cérebro usa a mesma, sem importar este comando do Discord).
export { isGtaTopic };

/**
 * Monta SÓ o contexto extra da pergunta. A personalidade já é aplicada pelo llmHandler
 * (persona/yui-publica.md); repeti-la aqui duplicaria os tokens. AI_SYSTEM_PROMPT, se
 * definido no .env, entra como texto extra no início.
 */
export function buildSystemPrompt(pergunta, opcoes = {}) {
  return montarContextoDaPergunta(pergunta, opcoes).texto;
}

/**
 * O contexto extra da pergunta ({ texto }) e os trechos dos guias que foram nele ({ trechos }): códigos [K1] que o modelo escreva saem da resposta
 * (tirarCodigos). `chave`: a conversa, para "e no solo?" continuar no jogo da pergunta anterior.
 */
export function montarContextoDaPergunta(pergunta, { chave = null } = {}) {
  const sections = [];
  if (config.ai.systemPrompt) sections.push(config.ai.systemPrompt);

  const { data: vehicleWeaponData, strong: vehicleStrong } = analisarContextoGta(pergunta);
  const gtaTopic = isGtaTopic(pergunta);
  // O contexto de GTA (conhecimento do jogo) liga com palavra de GTA na pergunta ou com um veículo citado pelo nome inteiro (2+ palavras). Os dados do dia e do
  // semanal só ligam com palavra de GTA: um veículo, sozinho, nunca basta para trazer o semanal para uma conversa que não é sobre o jogo.
  const gta = gtaTopic || vehicleStrong;

  if (gtaTopic) {
    const gtaData = buildGtaDataContext();
    if (gtaData) {
      sections.push(
        `Dados REAIS e atuais do GTA Online (use para Van de Armas, Comerciantes, Contra o Relógio, bônus da semana etc.; não invente localização diferente):\n${gtaData}`
      );
    }
  }

  if (vehicleWeaponData) {
    sections.push(
      `Dados técnicos de veículos/armas (GTACars e dump do jogo). Não invente números que não estejam aqui; se parecer estranho ou faltar, avise que é aproximado:\n${vehicleWeaponData}`
    );
  }

  // Conhecimento de jogos (utils/knowledgeBase.js): só os trechos dos guias que respondem, do jogo da pergunta. Quando o /yui já decidiu que o assunto é GTA
  // (palavra de GTA ou veículo citado pelo nome inteiro), o "gta" ajuda a reconhecer o jogo; veículo de uma palavra só não basta.
  const conhecimento = buscarConhecimento(pergunta, { pastas: null, contextoJogo: gta ? 'gta' : '', chave });
  if (conhecimento.bloco) sections.push(conhecimento.bloco);

  return { texto: sections.join('\n\n'), trechos: conhecimento.trechos };
}

/**
 * Conversa sensível = a mesma regra do chat por menção: o dono em DM ou em canal privado
 * (escopo de memória "personal"). Nela a Yui não usa provedores anônimos e só pesquisa na web se o
 * YUI_PRIVATE_SEARCH liberar (e, então, só em pedido explícito e com as proteções do modo privado).
 * Na dúvida (erro ao montar o contexto), trata como sensível.
 */
export function isSensitiveInteraction(interaction) {
  try {
    const ctx = contextFromDiscord({
      userId: interaction?.user?.id,
      guildId: interaction?.guildId ?? null,
      channelId: interaction?.channelId ?? null,
    });
    return ctx.memoryScope === 'personal';
  } catch {
    return true;
  }
}

/**
 * Conversa PRIVADA para a PESQUISA na web: a sensível (dono em DM ou canal privado) e também a DM de QUALQUER pessoa (decisão do dono: "DM e app para todos, com as
 * proteções"). Aqui o YUI_PRIVATE_SEARCH decide se pesquisa e valem as proteções do modo privado (pedido explícito, consulta literal, síntese sem provedor anônimo,
 * nada gravado). Só a pesquisa usa isto: a cadeia de provedores e a memória seguem o isSensitiveInteraction. Na dúvida, privada.
 */
export function isPrivateResearchInteraction(interaction) {
  try {
    return isSensitiveInteraction(interaction) || !interaction?.guildId;
  } catch {
    return true;
  }
}

// ---------------------------------------------------------------------------------------------
// Limites da pergunta e uma resposta por vez por pessoa (TG-10, TG-13, TG-14, D2)
// ---------------------------------------------------------------------------------------------

const DEFAULT_ASK_MAX_CHARS = 4000;
const ASK_STALE_MS = 10 * 60 * 1000; // um registro "em andamento" mais velho que isto é tratado como esquecido
const NOTICE_EVERY_MS = 30 * 1000; // no prefixo, o aviso de recusa sai no máximo 1 vez a cada 30 s por pessoa

/** Máximo de caracteres da pergunta: YUI_ASK_MAX_CHARS (padrão 4000, faixa 100 a 20000). */
export function askMaxChars(env = process.env) {
  const n = Number.parseInt(String(env?.YUI_ASK_MAX_CHARS ?? ''), 10);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_ASK_MAX_CHARS;
  return Math.min(Math.max(n, 100), 20000);
}

/**
 * Valida a pergunta ANTES de qualquer trabalho. Vazia ou grande demais é recusada com uma frase que diz o que fazer
 * (texto grande: mandar como mensagem normal mencionando a Yui, com um anexo .txt ou .md, que ela lê).
 */
export function checkAskText(pergunta, { max = askMaxChars(), prefix = config.discord.prefix, viaPrefix = false } = {}) {
  const text = String(pergunta ?? '');
  if (!text.trim()) {
    const message = viaPrefix
      ? `Faltou a pergunta. Use \`${prefix} perguntar <sua pergunta>\`.`
      : 'Escreva a sua pergunta no campo "mensagem".';
    return { ok: false, reason: 'empty', size: 0, max, message };
  }
  const size = Array.from(text).length;
  if (size > max) {
    return {
      ok: false,
      reason: 'too-long',
      size,
      max,
      message: `Texto grande demais (${size} caracteres). O máximo aqui é ${max}. Mande o texto como uma mensagem normal me mencionando e anexe um arquivo .txt ou .md, que eu leio.`,
    };
  }
  return { ok: true, reason: '', size, max, message: '' };
}

const activeAsks = new Map(); // quem pergunta -> { at, token }
const lastNotice = new Map(); // quem pergunta -> instante do último aviso de recusa (só no prefixo)
let askToken = 0;

/** Identifica quem pergunta: o /yui traz `user`; o adaptador do prefixo (+yui perguntar) traz `authorId`. */
export function askerKey(interaction) {
  const id = interaction?.user?.id ?? interaction?.authorId ?? null;
  return id ? String(id) : null;
}

/**
 * Reserva a vaga de "uma resposta por vez" da pessoa. Devolve o recibo (para liberar) ou null se ela já tem um /yui
 * em andamento. Sem identificar quem pergunta não há como limitar: segue sem vaga.
 */
export function tryAcquireAsk(key, now = Date.now()) {
  if (!key) return { token: 0 };
  const current = activeAsks.get(key);
  if (current && now - current.at < ASK_STALE_MS) return null;
  const slot = { at: now, token: ++askToken };
  activeAsks.set(key, slot);
  return slot;
}

/** Libera a vaga (só se ainda for a mesma reserva: uma vaga esquecida e reassumida não é solta por engano). */
export function releaseAsk(key, slot) {
  if (!key || !slot) return;
  if (activeAsks.get(key)?.token === slot.token) activeAsks.delete(key);
}

function shouldNotice(key, now = Date.now()) {
  if (!key) return true;
  const last = lastNotice.get(key);
  if (last !== undefined && now - last < NOTICE_EVERY_MS) return false;
  lastNotice.set(key, now);
  if (lastNotice.size > 500) {
    for (const [k, t] of lastNotice) if (now - t >= NOTICE_EVERY_MS) lastNotice.delete(k);
  }
  return true;
}

/**
 * Responde a recusa antes do deferReply: efêmera no /yui (só quem pediu vê) e sem menções. No prefixo a resposta é uma
 * mensagem normal, então o aviso é limitado a 1 por 30 s por pessoa (o resto só vai para o log).
 */
async function refuseAsk(interaction, content, { asker, always }) {
  if (!always && !shouldNotice(asker)) return null;
  try {
    return await interaction.reply({ content, ephemeral: true, allowedMentions: { parse: [] } });
  } catch (err) {
    logger.warn(`[Ask] Não consegui avisar a recusa: ${String(err?.message ?? err).slice(0, 120)}`);
    return null;
  }
}

/** Recado quando o Discord cancela o /yui por atraso (a interação venceu antes da Yui conseguir responder). */
export const TEXTO_INTERACAO_VENCIDA = 'Seu /yui chegou até mim depois do prazo do Discord, e ele cancelou a resposta. Pode mandar de novo?';

/** Quanto tempo (ms) o comando levou desde que a pessoa o mandou; null sem o horário. */
export function idadeDaInteracao(interaction, agora = Date.now()) {
  const criado = Number(interaction?.createdTimestamp);
  return Number.isFinite(criado) && criado > 0 ? Math.max(0, agora - criado) : null;
}

/**
 * O /yui venceu antes do deferReply: registra o aviso (sem o texto da pergunta) e manda um recado curto por mensagem comum no mesmo
 * canal (numa DM, a própria DM). Resposta privada pedida num servidor não ganha recado público: fica só o aviso no log. Nunca lança.
 */
export async function avisarInteracaoVencida(interaction, { ephemeral = false, code = null, agora = Date.now() } = {}) {
  const idade = idadeDaInteracao(interaction, agora);
  const n = contarInteracaoVencida(agora);
  logger.warn(`[Ask] O Discord cancelou o /yui (${code ?? 'interação vencida'}): o comando chegou aqui ${idade === null ? 'sem horário' : `${idade} ms`} depois de enviado (o prazo é 3000 ms). Contagem: ${n.hora} nesta hora, ${n.dia} hoje (UTC).`);
  if (ephemeral && interaction?.guildId) return null;
  const userId = interaction?.user?.id;
  try {
    if (interaction?.guildId && interaction.channel?.send) {
      return await interaction.channel.send({ content: userId ? `<@${userId}> ${TEXTO_INTERACAO_VENCIDA}` : TEXTO_INTERACAO_VENCIDA, allowedMentions: { users: userId ? [userId] : [] } });
    }
    const dm = interaction?.channel?.send ? interaction.channel : interaction?.user;
    return dm?.send ? await dm.send({ content: TEXTO_INTERACAO_VENCIDA, allowedMentions: { parse: [] } }) : null;
  } catch (err) {
    logger.warn(`[Ask] Não consegui mandar o recado da interação vencida: ${String(err?.message ?? err).slice(0, 120)}`);
    return null;
  }
}

export const askCommand = {
  data: setGlobalContext(
    new SlashCommandBuilder()
      .setName('yui')
      .setDescription('Converse com a Yui — sua amiga gamer e companheira de jogo.')
      .addStringOption((option) =>
        option
          .setName('mensagem')
          .setDescription('Sua pergunta ou pedido para a Yui.')
          .setRequired(true)
      )
      .addStringOption((option) =>
        option
          .setName('visibilidade')
          .setDescription('Resposta pública ou privada? (Padrão: Pública)')
          .setRequired(false)
          .addChoices(
            { name: 'Público', value: 'public' },
            { name: 'Privado', value: 'private' }
          )
      )
  ),

  async execute(interaction) {
    const pergunta = interaction.options.getString('mensagem');
    const visibility = interaction.options.getString('visibilidade');

    // Em DM e servidor, o padrão é público (salvo no chat).
    // Só fica privado (ephemeral) quando o usuário escolhe "Privado".
    const ephemeral = visibility === 'private';

    // O prefixo (+yui perguntar) passa por um adaptador de mensagem, sem isChatInputCommand: lá a recusa é uma mensagem normal.
    const isSlash = typeof interaction.isChatInputCommand === 'function';
    const asker = askerKey(interaction);

    // Antes do deferReply e de qualquer trabalho: pergunta vazia ou grande demais é recusada com a orientação (D2).
    const check = checkAskText(pergunta, { viaPrefix: !isSlash });
    if (!check.ok) {
      logger.info(`[Ask] Pergunta recusada (${check.reason}${check.size ? `, ${check.size} caracteres` : ''}).`);
      return refuseAsk(interaction, check.message, { asker, always: isSlash });
    }

    // Uma resposta por vez por pessoa: o /yui não passa pela fila da IA e cada pedido gasta CPU e cota de provedor.
    const slot = tryAcquireAsk(asker);
    if (!slot) {
      logger.info('[Ask] Pedido recusado: a pessoa já tem um /yui em andamento.');
      return refuseAsk(interaction, 'Espere a resposta anterior terminar antes de mandar outra pergunta.', { asker, always: isSlash });
    }

    try {
      await interaction.deferReply({ ephemeral });
    } catch (deferError) {
      releaseAsk(asker, slot);
      // O comando chegou depois dos 3 s do Discord (10062) ou já tinha resposta (40060): a interação morreu e nada mais pode ser
      // respondido nela. Não é defeito: vira aviso no log (com quanto tempo o comando levou para chegar aqui) e um recado a quem pediu.
      if (isExpiredInteractionError(deferError)) return avisarInteracaoVencida(interaction, { ephemeral, code: deferError.code });
      throw deferError;
    }

    let progress = null; // progresso da pesquisa na mensagem "Processando..." (createProgressReporter)
    let remoteTurn = null; // cérebro separado (etapa 5): o turno do cérebro desta pergunta
    try {
      const startedAt = Date.now();
      let meta = {};
      const { texto: ctx, trechos: trechosDoGuia } = montarContextoDaPergunta(pergunta, { chave: `discord:${interaction.channelId ?? 'dm'}:${interaction.user?.id ?? ''}` });
      // Contexto por horas (desligado por padrão; ver src/core/context/contextStore.js): o /yui lê o fio de QUEM pergunta e,
      // numa resposta pública entregue e sem busca na web, grava a troca. A resposta privada (efêmera) só lê.
      let contextTarget = null;
      // Cérebro separado (etapa 5): a pergunta vira um turno do cérebro (o contexto por horas e o histórico são dele); sem a chave, null.
      remoteTurn = createAskTurnForCerebro({ interaction, question: pergunta, record: !ephemeral });
      if (remoteTurn) contextTarget = remoteTurn;
      else try {
        const target = resolveContextTarget({
          userId: interaction.user?.id,
          channelId: interaction.channelId,
          guildId: interaction.guildId,
          personal: isSensitiveInteraction(interaction),
          record: !ephemeral,
          userText: pergunta,
        });
        if (target.active) {
          await initContextStore();
          contextTarget = target;
        }
      } catch (contextError) {
        logger.warn(`[Ask] Contexto por horas indisponível, seguindo sem ele: ${String(contextError?.message ?? contextError).slice(0, 100)}`);
      }
      // Pesquisa na web (agente de pesquisa, o MESMO da fila): quem pergunta (SÓ a fala dela, nunca `ctx`), onde e se a conversa é privada.
      // O /yui nunca tem ferramentas, e a busca automática do generateResponse não roda em conversa privada: por isso, só aí, um pedido
      // EXPLÍCITO sem promessa também é pesquisado pelo código (searchIfExplicit). O progresso reaproveita a mensagem "Processando...".
      const sensitive = isSensitiveInteraction(interaction);
      const privateChat = isPrivateResearchInteraction(interaction); // a sensível + a DM de qualquer pessoa: só para a PESQUISA
      progress = createProgressReporter((text) => interaction.editReply({ content: text, allowedMentions: { parse: [] } }), { logger });
      const entry = {
        text: pergunta, sensitive: privateChat, isOwner: isOwnerId(interaction.user?.id), userId: interaction.user?.id ?? null,
        guildId: interaction.guildId ?? null, channelId: interaction.channelId ?? null, searchIfExplicit: privateChat, progress: progress.show,
      };
      const deps = { llm: { runResearchFor, isToolDisabled } };

      let resposta;
      let researchHandled = false; // o agente respondeu: a troca não vai ao contexto por horas (resultado derivado da web)
      // Porta M (lista de mods): 5+ linhas de nomes + "mods" + pedido de link/download/lista => o código resolve no Modrinth, sem consultar o modelo.
      // YUI_MODLIST_ENABLED=false desliga; conversa normal devolve { handled: false } na hora (mesmo contrato da Porta A, researched: true).
      // Porta L (listas pessoais: "anota na lista X: ...", "mostra a lista X"): o código executa; a lista é dado pessoal e não vai ao contexto.
      const listRouted = await routeLists(entry);
      // Porta T (lembretes do dono: "me lembra amanhã às 9h de ...", "meus lembretes", "resumo do dia"): o código interpreta o horário e grava; só o dono.
      // Lembretes desligados NESTE servidor (painel ou /yui-ferramentas): a mesma recusa da conversa, sem gravar nada (DM igual).
      const remOff = listRouted.handled ? null : recusaDeLembrete({ guildId: entry.guildId, text: pergunta, isToolDisabled, interpretar: parseReminderRequest });
      const remRouted = listRouted.handled ? listRouted : remOff ? { handled: true, text: remOff, researched: true }
        // a agenda do Google só entra no "o que tenho pra hoje?" quando só o dono vê a resposta (privada, ou na DM com a Yui; nunca na DM de terceiros)
        : await routeReminders({ ...entry, privado: sensitive && (ephemeral || interaction.context === 1) }, { report: async (o) => (await import('../../reminders/service.js')).resumoDoDiaPedido(o) });
      const modRouted = remRouted.handled ? remRouted : await routeModList(entry, deps);
      // Cérebro separado (etapa 6): depois das pré-rotas do bot (listas, lembretes, mods), o /yui INTEIRO vai ao cérebro num pedido só (chat.yui):
      // a Porta A, a resposta com a busca automática, as Portas C e D e a nova resposta com a mesma web. O bot fica com a interface (o
      // progresso nesta mensagem e a entrega). Sem a chave, o caminho de sempre, logo abaixo.
      const remoteYui = !modRouted.handled && remoteTurn ? await remoteTurn.yui({ pergunta, contexto: ctx }, { progress: progress.show }) : null;
      // Porta A (só com YUI_RESEARCH_PRE_ROUTE=true): pedido explícito e estrito pesquisa por código, sem consultar o modelo.
      const routed = modRouted.handled || remoteYui ? modRouted : await routeExplicitResearch(entry, deps);
      if (remoteYui) {
        // códigos [K1] que o modelo escreva saem da resposta (antes do rodapé do modelo)
        resposta = remoteYui.researched ? remoteYui.text : withCerebroModelFooter(tirarCodigos(remoteYui.text, trechosDoGuia), interaction.channelId, remoteYui.failed ? null : remoteYui.model);
        researchHandled = remoteYui.researched === true;
        meta = { provider: 'cerebro', model: remoteYui.model, finishReason: 'n/d', continuations: 0, usedSearch: remoteYui.usedSearch === true };
        recordInteraction();
      } else if (routed.handled) {
        resposta = routed.text;
        researchHandled = routed.researched === true;
      } else {
        resposta = await runWithContext(contextTarget, () => generateResponse(
          (ctx ? `${ctx}\n\nPergunta do usuário: ${pergunta}` : pergunta),
          interaction.channelId,
          {
            guildId: interaction.guildId,
            // A busca automática (otimizador antigo) não roda em conversa privada (a pesquisa privada é do agente: pedido explícito, consulta literal).
            allowSearch: !privateChat,
            // O gatilho de busca olha SÓ a pergunta (o prompt também carrega a base de conhecimento, que tem
            // palavras como "search" e abria a busca em toda pergunta).
            searchPrompt: pergunta,
            // O /yui só devolve texto: nunca executa ferramenta. Sem tools a resposta não vira JSON cru e um
            // texto da web com instruções não tem ferramenta para acionar (o generateResponse também as desliga
            // quando a busca foi usada).
            disableTools: true,
            userId: interaction.user?.id,
            sensitive: isSensitiveInteraction(interaction),
            onMeta: (m) => { meta = m; },
          }
        ));
        recordInteraction();
        // Portas C e D: se o modelo só PROMETEU pesquisar ("Vou pesquisar isso!") isso vira pesquisa de verdade, recusa honesta ou a resposta final;
        // o que ainda for só promessa nunca chega à pessoa. Resposta com a busca automática já feita (meta.usedSearch) não pesquisa de novo.
        const reviewed = await reviewResearchReply({
          ...entry, reply: resposta, usedSearch: meta.usedSearch === true,
          // a busca automática JÁ foi tentada e falhou: o agente não pesquisa de novo (3 buscas num pedido), só diz o motivo; JSON de ferramenta cru nunca é resposta
          searchFailure: meta.searchFailure || '', searchRetryAfterMs: meta.searchRetryAfterMs || 0, rejectToolJson: true,
          // a busca automática trouxe a web, mas a síntese só prometeu: nova resposta COM a mesma web (os links já achados não se perdem)
          regenerateWithWeb: async (retryPrompt) => {
            if (!meta.webContext) return '';
            const again = await runWithContext(contextTarget, () => generateResponse(
              buildWebContextPrompt({ context: meta.webContext, userPrompt: ctx ? `${ctx}\n\n${retryPrompt}` : retryPrompt }),
              interaction.channelId,
              { guildId: interaction.guildId, allowSearch: false, disableTools: true, userId: interaction.user?.id, sensitive }
            ));
            const clean = stripThinking(String(again ?? '')).trim();
            return clean && !isSystemReply(clean) ? clean : '';
          },
          regenerate: async (retryPrompt) => {
            const again = await runWithContext(contextTarget, () => generateResponse(
              (ctx ? `${ctx}\n\n${retryPrompt}` : retryPrompt),
              interaction.channelId,
              { guildId: interaction.guildId, allowSearch: false, disableTools: true, userId: interaction.user?.id, sensitive }
            ));
            const clean = stripThinking(String(again ?? '')).trim();
            return clean && !isSystemReply(clean) ? clean : '';
          },
        }, deps);
        resposta = reviewed.text;
        researchHandled = reviewed.researched === true;
        // códigos [K1] que o modelo escreva saem da resposta (a resposta da pesquisa na web não usa os guias)
        if (!researchHandled) resposta = tirarCodigos(resposta, trechosDoGuia);
        // A busca automática NÃO saiu (pesquisa indisponível): a resposta segue com o que a Yui sabe e leva o aviso único, uma vez só.
        if (meta.searchFailure === 'unavailable') resposta = comAvisoDeIndisponivel(resposta);
      }
      // Nenhuma edição de progresso pode sobrescrever a resposta final.
      await progress.settle();

      // Nada de corte seco em 1900: o divisor entrega a resposta INTEIRA (várias mensagens ou, se for enorme,
      // uma introdução + o texto completo em anexo). Resposta efêmera ("Privado") nunca vai para o canal.
      // Nada de @everyone/@here/cargos: texto vindo da web pode levar o modelo a escrevê-los.
      const delivery = await sendLongReply({
        kind: 'slash',
        interaction,
        text: resposta,
        allowedMentions: SAFE_ALLOWED_MENTIONS,
        maxParts: parseMaxParts(),
        logger,
      });
      logger.info(formatDeliveryLog({
        chars: String(resposta ?? '').length,
        parts: delivery.parts,
        sentParts: delivery.sentParts,
        mode: delivery.mode,
        ok: delivery.ok,
        channelKind: interaction.guildId ? 'servidor' : 'DM',
        doDono: !interaction.guildId && isOwnerId(interaction.user?.id),
        durationMs: Date.now() - startedAt,
        deliveryMs: delivery.durationMs,
        provider: meta.provider,
        model: meta.model,
        finishReason: meta.finishReason,
        continuations: meta.continuations ?? 0,
        partial: delivery.partial === true,
        retried: delivery.retried ?? 0,
      }));
      // Só depois da entrega confirmada. Resposta com busca na web (a automática ou a do agente de pesquisa) ou com marcador de ferramenta não vai para o contexto.
      if (contextTarget?.record && delivery.ok && meta.usedSearch !== true && !researchHandled && !/^-# .*🔎/m.test(String(resposta ?? '')) && !isUnsafeForContext(resposta)) {
        const assistantText = isErrorReply(resposta) ? ERROR_MARKER : String(resposta ?? '');
        if (isRemoteTurn(contextTarget)) contextTarget.noteContext(assistantText); // vai ao cérebro no fim do turno (chat.commit)
        else recordContextExchange(contextTarget, { userText: pergunta, assistantText });
      }
      // Entrega PARCIAL (as partes 2+ não saíram, mas a parte 1 já avisa disso): não é erro. Lançar aqui trocaria a parte 1 (e o aviso) por "❌ Não consigo te responder".
      if (!delivery.ok && !delivery.partial) throw new Error('entrega da resposta falhou');
      return delivery.message;
    } catch (error) {
      progress?.close();
      // Detalhe técnico só no log; o usuário recebe uma frase curta.
      logger.error(`[Ask] Falha ao responder o /yui: ${String(error?.message ?? error).slice(0, 200)}`);
      const cerebroFora = isCerebroUnavailable(error); // cérebro separado fora do ar: o aviso diz isso, e nada vai ao contexto
      if (cerebroFora) remoteTurn?.discard();
      try {
        return await interaction.editReply({
          content: cerebroFora ? CEREBRO_UNAVAILABLE_TEXT : '❌ Não consigo te responder agora. Tente de novo em instantes.',
          allowedMentions: SAFE_ALLOWED_MENTIONS,
        });
      } catch (replyError) {
        logger.error(`[Ask] Também não consegui avisar o erro: ${String(replyError?.message ?? replyError).slice(0, 120)}`);
        return null;
      }
    } finally {
      releaseAsk(asker, slot);
      if (remoteTurn) remoteTurn.finish().catch(() => {}); // cérebro separado: o fim do turno (nunca lança)
    }
  },
};
