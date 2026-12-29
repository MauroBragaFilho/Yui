// O bot do Discord como ADAPTADOR do cérebro separado (etapa 3, docs/arquitetura/ETAPA3_DONOS_E_CONTRATO.md §1 e §4).
// Só roda com YUI_CEREBRO_EXTERNO=true (src/index.js). Sem a chave, nada daqui é carregado.
//
// 1. Conecta no canal local do cérebro (papel `bot`; reconecta sozinho, o segredo vem do arquivo restrito).
// 2. Liga as fachadas para o cérebro (dono da memória, dos arquivos de contexto e do lembretes.json):
//    - memória (core/memory/facade.js): memory.* pelo canal;
//    - contexto por horas: só o apagar (context.forgetUser e context.forgetGuild);
//    - lembretes por conversa: reminders.route e reminders.list;
//    - listas por conversa (só com YUI_APP_COMANDOS=true): lists.route;
//    - o painel de configuração do Discord (/yui-criador bot_config e /yui-config_ia) grava no cofre do painel: painel.config.discord;
//    - a CONVERSA (etapa 5, discord/turnoCerebro.js): cada pedido da fila do llmHandler e cada /yui viram um turno do cérebro (chat.turn e
//      chat.commit); o cérebro é o dono do contexto por horas e do histórico.
//    Cérebro fora: a memória responde "indisponível agora" e a conversa responde "a Yui está indisponível agora" (sem prender a fila).
// 3. Atende as AÇÕES que o cérebro pede ao Discord:
//    - discord.dm.send: mensagem privada (lembretes, relatório matinal, avisos ao dono, chave do painel). Só o motivo
//      'lembrete' pode ir para alguém que não é o dono (os lembretes de outras pessoas); o resto vai só ao dono. Com a
//      chave de idempotência do pedido, a DM sai NO MÁXIMO UMA VEZ, mesmo se o bot reiniciar no meio do envio: as chaves
//      ficam em <DATABASE_DIR>/idempotencia-bot.json (core/channel/idemPersistente.js, etapa 4);
//    - discord.status: Discord ligado, servidores e banimentos (para o painel e a passada dos lembretes);
//    - guild.list, guild.get, guild.setChannel e panel.admin (telas do painel que dependem do bot), executadas pelo
//      createAdmin daqui (com o cliente do Discord e os bancos do bot). Quem pede tem de ser o dono (conferido de novo aqui);
//    - imagem.gerar: só a GERAÇÃO da imagem do Chat do app (a regra e a política são do cérebro; src/core/imagemDoApp.js);
//    - imagem.cota: o limite por hora da imagem do app, contado AQUI, na mesma memória do Discord (correção C4: um limite só por pessoa).
import path from 'node:path';
import crypto from 'node:crypto';
import { connectChannel } from '../core/channel/client.js';
import { ChannelError } from '../core/channel/protocol.js';
import { createPersistentIdemStore, efeitoUnico } from '../core/channel/idemPersistente.js';
import { setMemoryRemote } from '../core/memory/facade.js';
import { setContextRemote } from '../core/context/contextStore.js';
import { setRemindersRemote } from '../reminders/assistant.js';
import { descartarContinuidade } from '../core/continuidade.js';
import { descartarAprendizado } from '../core/memory/aprendizado.js';
import { setListsRemote, setListasNoCerebro } from '../handlers/listAssistant.js';
import { setChatRemote } from './turnoCerebro.js';
import { buildContext, isOwnerId, ROLES } from '../core/permissions.js';
import { splitForDiscord } from '../core/alerts.js';
import { redact } from '../core/api/panelLogs.js';
import { createAdmin, AdminError } from '../core/api/admin.js';
import { ownerUserId } from '../core/api/auth.js';
import { carregarServidorDoBot } from './painelServidor.js';
import { planosLigados } from '../core/planos/pedido.js';
import { youtubeLigado } from '../adaptadores/youtube/adaptador.js';
import { definirPortaDaLive } from '../adaptadores/youtube/porta.js';
import { definirPortaDePlanos } from '../core/planos/porta.js';
import { definirPortaDeTarefas } from '../core/tarefas/porta.js';
import { modoTarefas } from '../core/tarefas/modo.js';
import { definirPortaLiveAmigos } from '../core/liveAmigos/porta.js';
import { applyAiSettings } from '../core/aiSettings.js';
import { ultimaAtividadeDoDono } from '../core/atividadeDoDono.js';
import { recarregarAoVivo } from '../core/painelConfig.js';
import { definirCofreRemoto } from './cofreRemoto.js';
import { getGateway, reordenarGateway, resetGateway } from '../gateway/index.js';
import { logger as defaultLogger } from '../utils/logger.js';

export const BOT_CAPABILITIES = Object.freeze(['discord.dm', 'discord.status', 'guild.admin', 'panel.admin']);
/** As telas do painel que o cérebro pode pedir por panel.admin (a mesma lista do src/cerebro/painel.js). */
export const BOT_PANEL_ACTIONS = Object.freeze(['setAutomod', 'bans', 'addBan', 'removeBan', 'addYoutubeFollow', 'setYoutubeLiveMode', 'removeYoutubeFollow', 'addTwitchFollow', 'removeTwitchFollow', 'radio', 'radioAction', 'integrations', 'guildTools', 'setGuildTool', 'resetGuildTools', 'tosTerms', 'guildTos', 'acceptGuildTos', 'revokeGuildTos', 'channelConfig', 'setPersona', 'resetPersona', 'setChatter', 'setMentions', 'avisosObservados', 'gta', 'republicarGta', 'radioCanais']);
const DM_MOTIVOS = new Set(['lembrete', 'relatorio', 'alerta', 'painel', 'plano']);
const MAX_DM_CHARS = 8000;
const ID_RE = /^\d{5,25}$/;

const coded = (code, message) => new ChannelError(code, message);

/** Erro do createAdmin -> erro do canal com o status HTTP no código (o cérebro devolve o mesmo status ao painel). */
function adminFailure(err) {
  if (err instanceof AdminError || Number.isInteger(err?.status)) return coded(`ADMIN_${err.status}`, String(err.message ?? 'Erro.'));
  return err;
}

/** Contexto do dono para as telas do painel (o cérebro já conferiu; o bot confere de novo com as regras dele). */
function ownerContext(params) {
  const userId = String(params?.userId ?? '');
  if (!ID_RE.test(userId)) throw coded('FORBIDDEN', 'Pedido do painel sem o dono.');
  const ctx = buildContext({ platform: 'api', userId, isDM: true });
  if (ctx.role !== ROLES.OWNER) throw coded('FORBIDDEN', 'Apenas o dono pode usar o painel de administração.');
  return ctx;
}

// ── Reconciliação das DMs (etapa 4, depois da revisão da Liz) ──
// Nonce estável por chave de idempotência (no máximo 25 caracteres, o limite do Discord): a mesma chave manda sempre a mesma
// nonce, e com `enforceNonce` o Discord devolve a mensagem que já existe (do mesmo autor, por alguns minutos) em vez de criar
// outra. Uma nonce por parte (a mesma nonce na parte 2 devolveria a parte 1).
export function nonceDaChave(idem, parte = 0) {
  return `y${crypto.createHash('sha256').update(`${idem}#${parte}`).digest('base64url').slice(0, 24)}`;
}
/** Marcador discreto no fim de cada parte (`-# ref <marca>`), para achar a mensagem no histórico da DM fora da janela da nonce. */
export function marcaDaChave(idem) {
  return crypto.createHash('sha256').update(`marca:${idem}`).digest('hex').slice(0, 10);
}
/** Janela em que a nonce do Discord é confiável para deduplicar (conservadora; o Discord fala em "alguns minutos"). */
export function nonceJanelaMs(env = process.env) {
  const raw = String(env.YUI_DM_NONCE_JANELA_MS ?? '').trim();
  const n = Number(raw);
  return raw && Number.isFinite(n) && n >= 0 ? Math.round(n) : 60_000;
}
/** Erro que prova que nada saiu: a PRIMEIRA parte recusada pelo próprio Discord (erro com status HTTP, ex.: DM fechada). */
function dmNadaSaiu(err) {
  return err?.partesEnviadas === 0 && Number.isInteger(err?.status);
}
/** Folga para o relógio do computador e o do Discord não baterem: a leitura só "alcança" o envio com essa margem antes dele. */
export const HISTORICO_FOLGA_MS = 2 * 60_000;
/**
 * Procura no histórico recente da DM as mensagens do PRÓPRIO bot com o marcador. Devolve:
 *  - { achou: Set(índices das partes), cobre, lidas }: leu o histórico. `cobre` diz se a leitura ALCANÇA o horário do envio (a
 *    DM inteira coube na leitura, ou a mensagem mais antiga lida é anterior a `desdeMs` com folga). Só com `cobre` a ausência
 *    do marcador prova que a mensagem não saiu (revisão da Liz: ausência de evidência não é prova de que não saiu);
 *  - { impossivel: motivo }: não deu para ler (sem permissão, Discord fora...).
 */
export async function procurarNoHistorico(client, user, marca, { limite = 100, desdeMs = NaN, folgaMs = HISTORICO_FOLGA_MS } = {}) {
  try {
    const dm = user.dmChannel ?? (await user.createDM());
    const msgs = await dm.messages.fetch({ limit: limite });
    const eu = client?.user?.id ?? null;
    const re = new RegExp(`-# ref ${marca}(?: · (\\d+)/\\d+)?\\s*$`);
    const achou = new Set();
    let maisAntiga = Infinity;
    for (const m of msgs.values()) {
      const ts = Number(m.createdTimestamp);
      if (Number.isFinite(ts) && ts < maisAntiga) maisAntiga = ts;
      if (eu && m.author?.id !== eu) continue;
      const mm = re.exec(String(m.content ?? ''));
      if (mm) achou.add(mm[1] ? Number(mm[1]) - 1 : 0);
    }
    const leuTudo = msgs.size < limite; // a DM inteira coube na leitura
    const alcanca = Number.isFinite(desdeMs) && maisAntiga <= desdeMs - folgaMs;
    return { achou, cobre: leuTudo || alcanca, lidas: msgs.size };
  } catch (err) {
    return { impossivel: `histórico da DM indisponível (${err?.code ?? err?.status ?? 'erro'})` };
  }
}

/** Arquivo da idempotência persistente do bot (dono: o bot; fica com os dados dele em DATABASE_DIR). */
export function botIdemFile(env = process.env) {
  return path.join(env.DATABASE_DIR || path.join(process.cwd(), 'database'), 'idempotencia-bot.json');
}

/**
 * Registra as ações do bot num cliente do canal. Separado de startBotChannel para os testes.
 * @param {{handle: Function}} channel
 * @param {{ getClient: () => import('discord.js').Client|null, admin?: object, getBans?: () => Promise<object>,
 *           idemStore?: ReturnType<typeof createPersistentIdemStore>|null, logger?: object }} deps
 *   idemStore: idempotência persistente das DMs (sem ela, só o cache em memória do canal, como na etapa 3)
 */
export function registerBotActions(channel, { getClient, admin = null, getBans = async () => (await import('../handlers/banHandler.js')).getBans(), idemStore = null, logger = defaultLogger } = {}) {
  let cachedAdmin = admin;
  const adminFor = () => {
    if (cachedAdmin) return cachedAdmin;
    const client = getClient();
    if (!client) throw coded('DISCORD_OFFLINE', 'O cliente do Discord ainda não foi criado.');
    cachedAdmin = createAdmin({ client, servidor: carregarServidorDoBot, processo: 'bot' }); // 'bot': as Integrações daqui não montam o Google nem a live (o cérebro acrescenta)
    return cachedAdmin;
  };
  const run = async (fn) => { try { return await fn(); } catch (err) { throw adminFailure(err); } };

  channel.handle('discord.dm.send', async (p, meta) => {
    const userId = String(p?.userId ?? '');
    const motivo = String(p?.motivo ?? '');
    const text = String(p?.text ?? '');
    if (!ID_RE.test(userId)) throw coded('BAD_PARAMS', 'Destinatário inválido.');
    if (!DM_MOTIVOS.has(motivo)) throw coded('BAD_PARAMS', 'Motivo da mensagem desconhecido.');
    if (motivo !== 'lembrete' && !isOwnerId(userId) && userId !== ownerUserId()) throw coded('FORBIDDEN', 'Só lembretes podem ir para quem não é o dono.');
    if (!text.trim() || text.length > MAX_DM_CHARS) throw coded('BAD_PARAMS', 'Mensagem vazia ou grande demais.');
    // `quietoMs`: pergunta que espera um "sim" solto só sai se o dono está quieto há esse tempo AQUI. O cérebro não vê o que o bot resolve sozinho (apagar uma
    // lista pede "sim" e vale 10 min): sem isto, o "sim" dele à pergunta nova confirmaria a outra coisa.
    const quietoMs = Number(p?.quietoMs);
    if (quietoMs > 0 && Date.now() - ultimaAtividadeDoDono() < quietoMs) throw coded('DONO_CONVERSANDO', 'O dono falou há pouco; nada saiu.');
    // Idempotência persistente: a mesma chave (ex.: lembrete:<id>:<horário>) nunca manda a DM duas vezes às cegas, nem
    // depois de um reinício do bot. Chave já feita = devolve a resposta guardada. Chave que ficou "enviando" (o bot caiu
    // entre mandar e confirmar) ou pedido com `reconciliar` (o cérebro não sabe se saiu) = RECONCILIA antes de mandar.
    const key = idemStore && meta?.idem ? `discord.dm.send:${meta.idem}` : null;
    const prev = key ? idemStore.consultar(key) : { estado: 'novo' };
    if (prev.estado === 'feito') return { ...(prev.resultado && typeof prev.resultado === 'object' ? prev.resultado : { sent: true }), repetido: true };
    const reconciliar = prev.estado === 'incerto' || p?.reconciliar === true;
    const desdeMs = prev.estado === 'incerto' ? Date.parse(prev.desde) : Date.parse(String(p?.desde ?? ''));
    const client = getClient();
    if (!client?.isReady?.()) throw coded('DISCORD_OFFLINE', 'O bot não está conectado ao Discord agora.');
    const user = await client.users.fetch(userId);
    // Lembretes e relatório: mascarados como no processo único (sendOwnerMessage/sendUserMessage). Os avisos já chegam
    // mascarados (alertas) e a mensagem do painel e a chave de acesso vão como estão, também como no processo único.
    // Com a chave: cada parte vai com uma `nonce` estável (derivada da chave) e `enforceNonce` (o Discord devolve a mensagem
    // que já existe em vez de criar outra, por alguns minutos); lembretes e relatório levam um marcador discreto
    // (`-# ref <marca>`) para a reconciliação achar a mensagem no histórico da DM depois dessa janela.
    const corpo = motivo === 'lembrete' || motivo === 'relatorio' ? redact(text, process.env) : text;
    const marca = meta?.idem && (motivo === 'lembrete' || motivo === 'relatorio') ? marcaDaChave(meta.idem) : null;
    const brutas = splitForDiscord(corpo);
    const parts = marca ? brutas.map((part, i) => `${part}\n-# ref ${marca}${brutas.length > 1 ? ` · ${i + 1}/${brutas.length}` : ''}`) : brutas;
    const enviarParte = (i) => user.send(meta?.idem ? { content: parts[i], nonce: nonceDaChave(meta.idem, i), enforceNonce: true } : parts[i]);

    if (!reconciliar) {
      try {
        return await efeitoUnico(idemStore, key, async () => {
          let sent = 0;
          try {
            for (let i = 0; i < parts.length; i += 1) { await enviarParte(i); sent += 1; }
          } catch (err) {
            if (err && typeof err === 'object') err.partesEnviadas = sent;
            throw err;
          }
          return { sent: true, parts: parts.length };
        }, { nadaSaiu: dmNadaSaiu });
      } catch (err) {
        // Nada saiu com certeza: o cérebro pode voltar o lembrete a "pendente". Qualquer outro erro: a entrega fica a confirmar.
        if (dmNadaSaiu(err)) throw coded('DM_NAO_SAIU', `O Discord recusou a mensagem (${err?.status ?? 'erro'}); nada saiu.`);
        throw err;
      }
    }

    // ── Reconciliação: nunca reenviar às cegas ──
    const achado = marca ? await procurarNoHistorico(client, user, marca, { desdeMs }) : { impossivel: 'sem marcador para procurar' };
    let faltam;
    let via;
    let impossivel = achado.impossivel ?? null;
    if (!impossivel) {
      faltam = parts.map((_, i) => i).filter((i) => !achado.achou.has(i));
      // Ausência de evidência só prova "não saiu" quando a leitura alcança o envio (`cobre`). Exceção segura: as partes saem em
      // ordem, então uma parte que falta DEPOIS de uma parte achada é mais nova que ela e estaria na leitura.
      const menorAchada = achado.achou.size ? Math.min(...achado.achou) : Infinity;
      if (!achado.cobre && faltam.some((i) => i < menorAchada)) {
        impossivel = `o histórico lido (${achado.lidas} mensagens) não alcança o horário do envio`;
      } else {
        via = faltam.length === 0 ? 'historico' : (achado.achou.size ? 'historico-parcial' : 'nao-saiu');
      }
    }
    if (impossivel) {
      const dentroDaJanela = Number.isFinite(desdeMs) && Date.now() - desdeMs < nonceJanelaMs();
      if (!dentroDaJanela || !meta?.idem) {
        logger.warn?.(`[Cérebro] DM a confirmar (motivo ${motivo}): ${impossivel}; fora da janela da nonce. Fica INCERTA para o dono decidir (nada é reenviado às cegas).`);
        return { sent: null, incerto: true, motivo: impossivel };
      }
      // Dentro da janela: a mesma nonce com enforceNonce faz o Discord devolver a mensagem que já existe, sem criar outra.
      faltam = parts.map((_, i) => i);
      via = 'nonce';
    }
    if (key) idemStore.iniciar(key, Number.isFinite(desdeMs) ? desdeMs : null);
    for (const i of faltam) await enviarParte(i); // erro aqui: a chave continua "enviando" e a próxima tentativa reconcilia de novo
    const resultado = { sent: true, parts: parts.length };
    if (key) { try { idemStore.concluir(key, resultado); } catch { /* na memória já está feita */ } }
    logger.info?.(`[Cérebro] DM reconciliada (motivo ${motivo}, ${via}): ${faltam.length} parte(s) enviada(s) agora de ${parts.length}.`);
    return { ...resultado, reconciliado: via, reenviadas: faltam.length };
  });

  // A DM com os botões de um plano (YUI_PLANOS): só para o dono; os botões são montados aqui.
  if (planosLigados(process.env)) {
    channel.handle('discord.plano.send', async (p, meta) => {
      const userId = String(p?.userId ?? '');
      if (!ID_RE.test(userId) || (!isOwnerId(userId) && userId !== ownerUserId())) throw coded('FORBIDDEN', 'Planos só para o dono.');
      const client = getClient();
      if (!client?.isReady?.()) throw coded('DISCORD_OFFLINE', 'O bot não está conectado ao Discord agora.');
      const { mensagemDoPlano } = await import('./planosDiscord.js');
      const mensagem = mensagemDoPlano({ texto: p?.texto, id: p?.id, versao: p?.versao, hash: p?.hash, auto: p?.auto === true });
      const user = await client.users.fetch(userId);
      await user.send(meta?.idem ? { ...mensagem, nonce: nonceDaChave(meta.idem), enforceNonce: true } : mensagem);
      return { sent: true };
    });
  }

  // Live dos amigos (etapa 1): o cérebro pede ao bot só a saída. O aviso a quem não é o dono é SÓ o texto fixo da revogação (conferido em acoesDoDiscord);
  // a limpeza só edita ou apaga mensagens da própria Yui numa DM. Resposta: só o resultado e um motivo codificado (nunca conteúdo nem IDs).
  channel.handle('liveamigos.avisar', async (p) => {
    const { acoesDoDiscord } = await import('./liveAmigosDiscord.js');
    try { return { enviado: await acoesDoDiscord(getClient).avisar({ userId: p?.userId ?? null, dono: p?.dono === true, texto: String(p?.texto ?? ''), chave: String(p?.chave ?? '') }) }; } catch (err) {
      if (err?.code === 'FORBIDDEN') throw coded('FORBIDDEN', 'Aviso recusado.');
      throw coded('DM_FALHOU', 'O aviso não saiu.');
    }
  });
  channel.handle('liveamigos.limparDm', async (p) => {
    const { acoesDoDiscord } = await import('./liveAmigosDiscord.js');
    return acoesDoDiscord(getClient).limparDm({ messageId: String(p?.messageId ?? ''), channelId: String(p?.channelId ?? ''), acao: p?.acao === 'apagar' ? 'apagar' : 'editar', texto: p?.texto ?? undefined });
  });

  channel.handle('discord.status', async () => {
    const client = getClient();
    const online = Boolean(client?.isReady?.());
    let bans = null;
    try {
      const b = (await getBans()) || {};
      bans = { users: Object.keys(b.users || {}).length, guilds: Object.keys(b.guilds || {}).length, channels: Object.keys(b.channels || {}).length };
    } catch { bans = null; }
    return { online, tag: online ? client.user?.tag ?? null : null, guilds: online ? client.guilds?.cache?.size ?? 0 : 0, bans };
  });

  // Imagem no Chat do app (lacunas do painel, item 11): o cérebro decide (chave, política, filtro, limite por hora) e pede SÓ a geração; o gerador mora
  // aqui (src/handlers/imagemParaApp.js). A imagem volta por um arquivo de nome aleatório na pasta de entrega (o quadro do canal tem 1 MB), nunca no quadro.
  channel.handle('imagem.gerar', async (p) => {
    const prompt = typeof p?.prompt === 'string' ? p.prompt.trim() : '';
    if (!prompt || prompt.length > 400) throw coded('BAD_PARAMS', 'Pedido de imagem vazio ou grande demais.');
    const { entregarImagemAoCerebro } = await import('../handlers/imagemParaApp.js');
    return (await entregarImagemAoCerebro({ prompt })) ?? { falhou: true };
  }, { timeoutMs: 100_000 });

  // O limite por hora da imagem do app (correção C4 do parecer da Liz): a MESMA takeImageQuota e a MESMA memória do despachante do Discord, então
  // Discord e app somam no mesmo limite. Quem é o dono e qual é o limite são decididos aqui, pelas regras do Discord; do cérebro vem só o ID.
  channel.handle('imagem.cota', async (p) => {
    const userId = typeof p?.userId === 'string' ? p.userId : '';
    if (!ID_RE.test(userId)) throw coded('BAD_PARAMS', 'Quem pediu a imagem não veio no pedido.');
    const { takeImageQuota, imageLimitPerHour } = await import('../handlers/imageIntent.js');
    const q = takeImageQuota(userId, { isOwner: isOwnerId(userId) || userId === ownerUserId(), limit: imageLimitPerHour() });
    return q.ok ? { ok: true } : { ok: false, retryAfterMs: Math.max(0, Math.round(Number(q.retryAfterMs) || 0)) };
  });

  channel.handle('guild.list', async (p) => run(() => adminFor().guilds(ownerContext(p))));
  channel.handle('guild.get', async (p) => run(() => adminFor().guildDetail(ownerContext(p), String(p?.guildId ?? ''))));
  channel.handle('guild.setChannel', async (p) => run(() => adminFor().setGuildChannel(ownerContext(p), String(p?.guildId ?? ''), p?.type, p?.channelId ?? null, p?.confirm)));
  channel.handle('panel.admin', async (p) => {
    const action = String(p?.action ?? '');
    if (!BOT_PANEL_ACTIONS.includes(action)) throw coded('METHOD_NOT_ALLOWED', 'Tela do painel desconhecida.');
    const args = Array.isArray(p?.args) ? p.args.slice(0, 6) : [];
    return run(() => adminFor()[action](ownerContext(p), ...args));
  });
}

/**
 * Sobe o adaptador: conecta no canal, liga as fachadas e registra as ações. Devolve o cliente do canal.
 * @param {{ getClient: () => import('discord.js').Client|null, logger?: object, connect?: Function }} options
 */
export function startBotChannel({ getClient, logger = defaultLogger, connect = connectChannel, idemFile = botIdemFile() } = {}) {
  const channel = connect({ role: 'bot', capabilities: [...BOT_CAPABILITIES], logger });
  const idemStore = idemFile ? createPersistentIdemStore({ file: idemFile, logger }) : null;
  if (idemStore?.size) logger.info?.(`[Cérebro] Idempotência persistente: ${idemStore.size} chave(s) recente(s) carregada(s) de ${path.basename(idemStore.file)}.`);
  registerBotActions(channel, { getClient, idemStore, logger });
  setMemoryRemote(channel);
  const effect = (method) => `${method}:${process.pid}:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`;
  setContextRemote({
    forgetUser: (userId) => channel.request('context.forgetUser', { userId }, { idem: effect('context.forgetUser') }),
    forgetGuild: (guildId) => channel.request('context.forgetGuild', { guildId }, { idem: effect('context.forgetGuild') }),
  });
  setRemindersRemote({
    route: (params) => channel.request('reminders.route', params, { idem: effect('reminders.route') }),
    list: (params) => channel.request('reminders.list', params),
  });
  setListsRemote({ route: (params) => channel.request('lists.route', params, { idem: effect('lists.route') }) });
  // O painel de configuração do Discord grava no cofre do painel, que é do cérebro (lacunas do painel, item 6): sem o canal, ele recusa (nunca grava aqui).
  definirCofreRemoto((corpo) => channel.request('painel.config.discord', corpo, { idem: effect('painel.config.discord'), timeoutMs: 15_000 }));
  // A conversa do Discord pelo cérebro (etapa 5): o llmHandler passa a montar turnos (chat.turn/chat.commit) em vez de chamar a IA daqui.
  setChatRemote(channel, { logger });
  if (planosLigados(process.env)) {
    definirPortaDePlanos({
      rotear: ({ userId, texto, idem, digitado }) => channel.request('planos.pedir', { userId, texto, digitado: digitado === true }, { idem: idem ? `planos.pedir:${idem}` : effect('planos.pedir'), timeoutMs: 125_000 }),
      decidir: (p) => channel.request('planos.decidir', p, { idem: effect('planos.decidir') }),
    });
  }
  // Fase E (YUI_TAREFAS): os comandos de objetivos moram no cérebro; o bot só encaminha (off = sem porta, nada muda).
  if (modoTarefas(process.env) !== 'off') {
    definirPortaDeTarefas({ processar: ({ userId, texto }) => channel.request('tarefas.comando', { userId, texto }, { idem: effect('tarefas.comando'), timeoutMs: 35_000 }) });
  }
  if (youtubeLigado(process.env)) {
    definirPortaDaLive({ rotear: ({ userId, texto, idem }) => channel.request('youtube.comando', { userId, texto }, { idem: idem ? `youtube.comando:${idem}` : effect('youtube.comando'), timeoutMs: 65_000 }) });
  }
  // Yui Desktop: a resposta do dono a um pedido de aprovação do Desktop vai ao cérebro (onde mora a Yui API e o approvalManager).
  if (String(process.env.YUI_DESKTOP ?? 'off').trim().toLowerCase() === 'ativo') {
    import('../core/orquestracao/desktopAprovacao.js').then(({ definirPortaDoDesktop }) => definirPortaDoDesktop({
      responder: ({ userId, texto, canal, idem }) => channel.request('desktop.resposta', { userId, texto, canal }, { idem: idem ? `desktop.resposta:${idem}` : effect('desktop.resposta'), timeoutMs: 10_000 }),
    })).catch(() => { /* sem porta: a aprovação do Desktop só expira */ });
  }
  // Live dos amigos (etapa 1): o serviço mora no cérebro; o bot só encaminha (sempre, mesmo com YUI_LIVE_AMIGOS desligado: revogar e apagar nunca param).
  // WhatsApp (YUI_WHATSAPP, padrão off): o serviço mora no cérebro. Import dinâmico: com a chave desligada nada de src/core/whatsapp/ carrega.
  if (['leitura', 'ativo'].includes(String(process.env.YUI_WHATSAPP ?? '').trim().toLowerCase())) {
    import('../core/whatsapp/porta.js').then(({ definirPortaDoWhatsApp }) => definirPortaDoWhatsApp({
      daDm: ({ userId, texto, channelId, origem, vista, idem }) => channel.request('whatsapp.comando', { userId, texto, channelId, origem, vista }, { idem: idem ? `whatsapp.comando:${idem}` : effect('whatsapp.comando'), timeoutMs: 45_000 }),
    })).catch((err) => logger.warn(`[Canal] o WhatsApp não ligou no bot (${String(err?.code ?? err?.name ?? 'erro').slice(0, 40)}).`));
  }
  definirPortaLiveAmigos({
    comando: ({ userId, texto, idem }) => channel.request('liveamigos.comando', { userId, texto }, { idem: idem ? `liveamigos.comando:${idem}` : effect('liveamigos.comando'), timeoutMs: 30_000 }),
    botao: ({ userId, customId, idem }) => channel.request('liveamigos.botao', { userId, customId }, { idem: idem ? `liveamigos.botao:${idem}` : effect('liveamigos.botao'), timeoutMs: 30_000 }),
    mensagemEnviada: (p) => channel.request('liveamigos.mensagem', p, { idem: effect('liveamigos.mensagem'), timeoutMs: 15_000 }),
    // E3.1: o avisador de YouTube (neste processo) relata ao cérebro só um número: as unidades de cota que o ciclo gastou.
    gastoAvisador: ({ unidades }) => channel.request('liveamigos.gastoAvisador', { unidades: Number(unidades) }, { idem: effect('liveamigos.gastoAvisador'), timeoutMs: 10_000 }),
    // E3.2: o avisador relata ao cérebro o início e o fim da live de um canal interno (só IDs públicos e a hora).
    liveEvento: (p) => channel.request('liveamigos.liveEvento', { tipo: p.tipo, canalId: p.canalId, videoId: p.videoId, chatId: p.chatId ?? null, emMs: Number(p.emMs) || 0 }, { idem: effect('liveamigos.liveEvento'), timeoutMs: 10_000 }),
  });
  // E3.2: os canais internos do avisador (só IDs de canal dos amigos, só na memória deste processo): o cérebro manda a lista quando muda; quando a conexão volta, o bot pede de novo.
  channel.handle('liveamigos.canais', async (p) => {
    const { definirCanaisInternos } = await import('../core/liveAmigos/canaisInternos.js');
    return { quantidade: definirCanaisInternos(Array.isArray(p?.canais) ? p.canais.slice(0, 50) : []) };
  });
  // A conferência na hora (D7) de UM canal interno: o mesmo código do avisador, só para esse canal (2 unidades). O motor só confere canais que estão na lista interna.
  channel.handle('liveamigos.verificarCanal', async (p) => {
    const { youtubeEngine } = await import('../engines/youtube/index.js');
    return youtubeEngine.verificarCanal(String(p?.canalId ?? ''));
  }, { timeoutMs: 25_000 });
  // A conferência do ID do canal do DONO no YouTube (entrada automática na live dele): existe e é exatamente esse ID? 1 unidade; só o ID, o nome público do canal e o resultado.
  channel.handle('liveamigos.conferirCanalDoDono', async (p) => {
    const { conferirCanalPorId } = await import('../handlers/youtubeApiHandler.js');
    return conferirCanalPorId(String(p?.canalId ?? ''));
  }, { timeoutMs: 20_000 });
  // A descrição pública de UM canal (prova de propriedade do canal de um amigo: o código fica na descrição). 1 unidade; só o ID respondido e a descrição.
  channel.handle('liveamigos.lerDescricaoDoCanal', async (p) => {
    const { lerDescricaoDoCanal } = await import('../handlers/youtubeApiHandler.js');
    return lerDescricaoDoCanal(String(p?.canalId ?? ''));
  }, { timeoutMs: 20_000 });
  // A lista dos canais que o monitor de YouTube acompanha (só nome e ID públicos), para o dono registrar um canal da live pelo NOME ("autoriza o canal <nome> na live").
  channel.handle('liveamigos.canaisDoMonitor', async () => {
    const { youtubeRepository } = await import('../database/repositories/youtubeRepo.js');
    return { canais: youtubeRepository.getAllTrackedChannels().slice(0, 200).map((c) => ({ canalId: String(c.youtube_channel_id ?? ''), nome: String(c.channel_name ?? '').slice(0, 80) })) };
  }, { timeoutMs: 15_000 });
  channel.onState(({ state }) => {
    if (state !== 'open') return;
    logger.info('[Cérebro] Bot ligado ao cérebro: conversa, memória, lembretes e pesquisa pelo canal.');
    channel.request('liveamigos.canaisPedir', {}, { timeoutMs: 10_000 }).catch(() => { /* o cérebro entrega a lista de novo na próxima rodada */ });
    applyPanelSettingsChange(logger); // o painel pode ter mudado um ajuste enquanto o bot estava fora
  });
  // O painel (no cérebro) mudou as chaves/provedores de IA ou zerou os descansos: a cadeia de IA do bot acompanha.
  // "Apagar tudo" feito no cérebro (app): a proposta de continuidade da DM vive na memória deste processo.
  channel.on('continuidade.descartar', (p) => { if (p?.userId) { descartarContinuidade(String(p.userId)); descartarAprendizado(String(p.userId)); } });
  channel.on('ai.settingsChanged', (payload) => { applyAiSettingsChange(payload, logger); });
  // Quem grava as listas: se o cérebro subiu com YUI_APP_COMANDOS, o bot pede a ele mesmo com a chave dele ainda antiga.
  channel.on('listas.dono', (p) => { setListasNoCerebro(p?.cerebro === true); });
  // O painel salvou ou removeu um ajuste: o aviso não traz valores; o bot relê o cofre.
  channel.on('painel.settingsChanged', () => { applyPanelSettingsChange(logger); });
  return channel;
}

/**
 * Atualiza neste processo os ajustes do painel que valem sem reiniciar. Com a DPAPI a abertura do cofre bloqueia o bot (execFileSync):
 * `recarregarAoVivo` só abre quando o arquivo mudou (uma vez por mudança; uma falha repetida espera alguns minutos). O log leva só os nomes.
 */
export function applyPanelSettingsChange(logger = defaultLogger, { recarregar = recarregarAoVivo, env = process.env } = {}) {
  const mudaram = recarregar(env);
  if (mudaram === null) {
    logger.warn?.('[Cérebro] Não consegui ler o cofre do painel: o bot segue com os ajustes anteriores.');
    return null;
  }
  if (mudaram.length) logger.info?.(`[Cérebro] Ajustes do painel aplicados sem reiniciar: ${mudaram.join(', ')}.`);
  return mudaram;
}

/** Relê as chaves de IA (secrets/ai-providers.json + .env) e refaz o Gateway deste processo; 'descanso' só zera os descansos e 'ordem' só reordena. */
export function applyAiSettingsChange(payload, logger = defaultLogger, { apply = applyAiSettings, gateway = { getGateway, resetGateway, reordenarGateway }, env = process.env } = {}) {
  // Só as variáveis de IA (chaves, provedores, Gateway): na reconexão o Gateway só é refeito se algo mudou (não perde os descansos à toa).
  const snapshot = () => JSON.stringify(Object.entries(env).filter(([k]) => /KEY|TOKEN|GATEWAY|CLOUDFLARE|^AI_/.test(k)).sort());
  try {
    if (payload?.tipo === 'descanso') {
      gateway.getGateway().reset();
      logger.info?.('[Cérebro] Descansos dos provedores de IA zerados pelo painel.');
      return true;
    }
    const before = snapshot();
    apply();
    if (payload?.tipo === 'ordem') {
      gateway.reordenarGateway();
      logger.info?.('[Cérebro] Ordem das IAs relida (mudança feita no app).');
      return true;
    }
    if (payload?.tipo === 'reconexao' && snapshot() === before) return false;
    gateway.resetGateway();
    logger.info?.('[Cérebro] Chaves e provedores de IA relidos (mudança feita no painel).');
    return true;
  } catch (err) {
    logger.warn?.(`[Cérebro] Não consegui aplicar a mudança de IA do painel: ${String(err?.message ?? err).slice(0, 120)}`);
    return false;
  }
}
