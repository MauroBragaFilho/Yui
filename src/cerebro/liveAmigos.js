// A live dos amigos no cérebro (etapa 1): o serviço mora aqui; o bot encaminha a frase e o clique pelo canal e devolve só a saída.
// Os métodos só atendem a conexão autenticada do papel bot (o canal confere o segredo e o papel no aperto de mão).
// O serviço sobe SEMPRE (mesmo com YUI_LIVE_AMIGOS desligado): listar, revogar e "apagar meus dados" nunca param. Sem nenhum vínculo, não há arquivo.
import { criarServicoLiveAmigos } from '../core/liveAmigos/servico.js';
import { liveAmigosAtiva } from '../core/liveAmigos/modo.js';
import { definirOrcamento, definirServicoLiveAmigos } from '../core/liveAmigos/porta.js';
import { criarOrcamento } from '../core/liveAmigos/orcamento.js';
import { verificarPoliticaNoAr } from '../core/liveAmigos/politicaUrl.js';
import { criarEntradaAutoPadrao } from '../core/liveAmigos/entradaAuto.js';
import { isOwnerId } from '../core/permissions.js';
import { ownerUserId } from '../core/api/auth.js';

export const RETOMADA_MS = 10 * 60_000;
export const LIMPEZAS_MS = 60_000;

/**
 * @param {{ channel: object, logger?: object, env?: object, opcoes?: object, agendar?: boolean }} o
 */
export function registrarLiveAmigos({ channel, logger = console, env = process.env, opcoes = {}, agendar = true }) {
  const ehDono = (id) => isOwnerId(id) || (Boolean(ownerUserId(env)) && String(id) === String(ownerUserId(env)));
  // E3.1: o orçamento de cota do dia (só números; o dono e o avisador relatam o gasto). Sem YUI_LIVE_AMIGOS ligado, nada é anotado e o arquivo nem nasce.
  const orcamento = criarOrcamento({ env, logger, ativo: () => liveAmigosAtiva(env) });
  definirOrcamento(orcamento);
  const servico = criarServicoLiveAmigos({
    env, logger, ehDono, orcamento, verificarPolitica: (url) => verificarPoliticaNoAr(url),
    // E3.2: a lista dos canais internos vai ao avisador (que roda no bot); a conferência na hora também. Sem o bot conectado, devolvem falso e a lista é entregue na próxima rodada.
    publicarCanais: async (canais) => {
      if (!channel.isConnected('bot')) return false;
      await channel.request('bot', 'liveamigos.canais', { canais }, { timeoutMs: 15_000 });
      return true;
    },
    verificarCanal: async ({ canalId }) => {
      if (!channel.isConnected('bot')) return { ok: false, motivo: 'bot-desligado' };
      return channel.request('bot', 'liveamigos.verificarCanal', { canalId }, { timeoutMs: 25_000 });
    },
    // a conferência do ID do canal do dono no YouTube (a chave da API mora no bot); sem o bot, "sem resposta" e a entrada tenta de novo depois
    conferirCanalDoDono: async ({ canalId }) => {
      if (!channel.isConnected('bot')) return { ok: false, motivo: 'bot-desligado' };
      return channel.request('bot', 'liveamigos.conferirCanalDoDono', { canalId }, { timeoutMs: 20_000 });
    },
    // a prova de propriedade do canal de um amigo: lê a descrição pública do canal pelo bot (a chave mora lá); sem o bot, "sem resposta" e nada é verificado
    lerDescricaoDoCanal: async ({ canalId }) => {
      if (!channel.isConnected('bot')) return { ok: false, motivo: 'bot-desligado' };
      return channel.request('bot', 'liveamigos.lerDescricaoDoCanal', { canalId }, { timeoutMs: 20_000 });
    },
    // "autoriza o canal <nome> na live": a lista de canais do monitor de YouTube mora no bot (social-youtube.db); só nomes e IDs públicos de canal.
    listarCanaisDoMonitor: async () => {
      if (!channel.isConnected('bot')) return null;
      const r = await channel.request('bot', 'liveamigos.canaisDoMonitor', {}, { timeoutMs: 15_000 });
      return Array.isArray(r?.canais) ? r.canais : null;
    },
    avisar: async ({ userId, dono, texto, chave }) => {
      if (!channel.isConnected('bot')) return false;
      const r = await channel.request('bot', 'liveamigos.avisar', { userId, dono, texto, chave }, { idem: chave || undefined, timeoutMs: 30_000 });
      return r?.enviado === true;
    },
    limparDm: async (p) => {
      if (!channel.isConnected('bot')) return { feito: false, motivo: 'bot-desligado' };
      return channel.request('bot', 'liveamigos.limparDm', p, { timeoutMs: 30_000 });
    },
    ...opcoes,
  });
  channel.handle('liveamigos.comando', async (p) => servico.comando({ userId: String(p?.userId ?? ''), texto: String(p?.texto ?? '').slice(0, 400) }), { roles: ['bot'], timeoutMs: 25_000 });
  channel.handle('liveamigos.botao', async (p) => servico.botao({ userId: String(p?.userId ?? ''), customId: String(p?.customId ?? '').slice(0, 100) }), { roles: ['bot'], timeoutMs: 25_000 });
  channel.handle('liveamigos.mensagem', async (p) => servico.mensagemEnviada({
    ref: String(p?.ref ?? '').slice(0, 40), messageId: String(p?.messageId ?? '').slice(0, 25), channelId: String(p?.channelId ?? '').slice(0, 25),
    limpeza: p?.limpeza && typeof p.limpeza === 'object' ? { acao: p.limpeza.acao, emMs: Number(p.limpeza.emMs), texto: typeof p.limpeza.texto === 'string' ? p.limpeza.texto.slice(0, 200) : null } : null,
  }), { roles: ['bot'] });
  channel.handle('liveamigos.gastoAvisador', async (p) => servico.gastoAvisador({ unidades: Number(p?.unidades) }), { roles: ['bot'] });
  channel.handle('liveamigos.liveEvento', async (p) => servico.liveEvento({
    tipo: String(p?.tipo ?? '').slice(0, 20), canalId: String(p?.canalId ?? '').slice(0, 40), videoId: String(p?.videoId ?? '').slice(0, 20), chatId: p?.chatId == null ? null : String(p.chatId).slice(0, 220), emMs: Number(p?.emMs) || 0,
  }), { roles: ['bot'] });
  channel.handle('liveamigos.canaisPedir', async () => servico.sincronizarCanais({ forcar: true }), { roles: ['bot'] });
  definirServicoLiveAmigos(servico);
  // Entrada automática por moderação (plano §13): a verificação só é montada aqui; com YUI_LIVE_ENTRADA_AUTO desligada ela não faz nada.
  const entradaAuto = criarEntradaAutoPadrao({ env, logger, orcamento, registro: () => servico.registroDeCanais() });
  servico.definirEntradaAuto(entradaAuto);
  const timers = [];
  if (agendar) {
    const rodar = (nome, fn) => fn().catch((err) => logger.warn?.(`[LiveAmigos] ${nome} falhou (${String(err?.code ?? 'erro').slice(0, 40)})`));
    rodar('retomada', servico.retomar);
    timers.push(setInterval(() => rodar('retomada', servico.retomar), RETOMADA_MS));
    timers.push(setInterval(() => rodar('limpezas', servico.rodarLimpezas), LIMPEZAS_MS));
    for (const t of timers) t.unref?.();
  }
  return { servico, orcamento, entradaAuto, parar: () => { for (const t of timers) clearInterval(t); try { entradaAuto.parar(); } catch { /* */ } try { orcamento.fechar(); } catch { /* */ } definirOrcamento(null); definirServicoLiveAmigos(null); } };
}
