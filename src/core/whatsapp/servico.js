/**
 * O WhatsApp dentro do cérebro: monta o assistente, confere QUEM pede e põe a marca na resposta. Só é carregado por import() atrás da chave.
 *
 * A ferramenta de envio vive num registro PRÓPRIO: fora do catálogo central, nenhum modelo a enxerga nem pode pedi-la.
 */
import { buildContext } from '../permissions.js';
import { criarRegistro } from '../runtime/registro.js';
import { ferr } from '../runtime/ferramentas/_ajuda.js';
import { criarFachada } from '../orquestracao/fachada.js';
import { requestContextDoCore } from '../orquestracao/adaptadores.js';
import { getApprovalManager } from '../security/approvalManager.js';
import { MARCA_WHATSAPP_DISCORD, MARCA_WHATSAPP_APP } from '../marcasDoHistorico.js';
import { whatsappLigado, podeWhatsApp } from './modo.js';
import { semConexao } from './adaptador.js';
import { criarAssistenteDoWhatsApp, criarExecutorDeEnvio, fraseDoEstado, TEXTOS } from './assistente.js';
import { criarLeitor } from './leitor.js';
import { criarResumidor } from './resumoIa.js';
import { criarTelaDoWhatsApp } from './tela.js';
import { criarPaginaDoQr } from './paginaDoQr.js';
import { reconhecerPedidoDeWhatsApp, classificarResposta } from './pedido.js';

const INDISPONIVEL = 'O WhatsApp da Yui está indisponível agora. Não enviei nada.';

// `origin` é uma lista fechada no validador (toolDefinition.js) e não tem "whatsapp": vai como 'api' (serviço de fora falado pelo servidor).
export const FERRAMENTA_DE_ENVIO = Object.freeze(ferr({
  origem: 'api', id: 'whatsapp.enviar', desc: 'Envia uma mensagem de texto pelo WhatsApp do dono.', risco: 4, conf: 'ask', central: true, matriz: 'whatsapp.send',
  op: 'create', rev: 'i', dados: 'personal', timeout: 30_000, idem: false, params: 'destino:string!/200, texto:string!/1500, previa:string!/64',
  efeitos: ['manda uma mensagem no WhatsApp do dono'],
}));

/**
 * null com a chave off; senão { daDm(p), doApp(p), descartar(userId), responderQr(codigo), tela }.
 * `fachada`, quando vem de fora, já traz o executor dela. `resumir` troca o resumidor (nos testes: nada de IA de verdade).
 */
export function iniciarWhatsApp({ env = process.env, logger = null, adaptador = semConexao(), agora = Date.now, aprovacoes = null, fachada = null, limites = null, descartarOutras = null, prazoDoEnvioMs = undefined, resumir = null } = {}) {
  if (!whatsappLigado(env)) return null;
  const tickets = aprovacoes ?? getApprovalManager();
  let porta = fachada;
  if (!porta) {
    const registro = criarRegistro();
    registro.registrar(FERRAMENTA_DE_ENVIO);
    porta = criarFachada({ env, registro, aprovacoes: tickets, execucaoLiberada: true, executar: criarExecutorDeEnvio({ adaptador, prazoMs: prazoDoEnvioMs }), agora });
  }
  const contexto = (userId, superficie) => requestContextDoCore(
    { userId, role: 'OWNER', memoryScope: 'personal', channelKind: 'dm' },
    { canal: { dm: 'discord', celular: 'android' }[superficie] ?? 'desktop', authLevel: superficie === 'dm' ? 'discord-session' : 'bearer', agora },
  );
  const pagina = criarPaginaDoQr({ adaptador, agora });
  const leitor = criarLeitor({ adaptador, resumir: resumir ?? criarResumidor({ env }), agora, env, fraseDoEstado });
  const assistente = criarAssistenteDoWhatsApp({ env, adaptador, fachada: porta, aprovacoes: tickets, contexto, pagina, agora, logger, limites, leitor });

  async function tratar(pedido, marca) {
    // lido antes: se algo quebrar, é o que diz como responder
    const eraSim = pedido.vista?.situacao === 'previa' && classificarResposta(pedido.texto) === 'sim';
    let r;
    try {
      r = await assistente.rotear(pedido);
    } catch (e) {
      try { logger?.warn?.(`whatsapp: falha ${/^[A-Za-z0-9_]{1,30}$/.test(String(e?.code ?? '')) ? e.code : 'ERRO'}`); } catch { /* */ }
      if (eraSim) r = { handled: true, kind: 'incerta', text: TEXTOS.incertoSemNome };
      else if (reconhecerPedidoDeWhatsApp(pedido.texto)?.forte) r = { handled: true, kind: 'aviso', text: INDISPONIVEL };
      else r = { handled: false };
    }
    if (!r.handled) return { handled: false };
    // as outras perguntas que esperam um "sim" caem: o próximo "sim" é desta conversa
    try { await descartarOutras?.(pedido.userId); } catch { /* */ }
    return { handled: true, kind: r.kind, text: `${marca}\n${r.text}` };
  }

  return {
    /** DM do Discord. `ehDono` é calculado pelo cérebro, nunca pelo bot. */
    async daDm({ userId, texto, channelId, origem, vista, ehDono } = {}) {
      if (ehDono !== true || !userId || !channelId) return { handled: false };
      const ctx = buildContext({ platform: 'discord', userId, isDM: true });
      if (!podeWhatsApp({ ctx, superficie: 'dm' }, env)) return { handled: false };
      return tratar({ userId: String(userId), texto, superficie: 'dm', conversa: `discord-dm:${channelId}`, origem, vista }, MARCA_WHATSAPP_DISCORD);
    },
    /** Desktop e celular: o ctx é o que o servidor montou para o aparelho pareado. */
    async doApp({ ctx, texto, conversa, superficie, origem, vista, endereco } = {}) {
      if (superficie !== 'desktop' && superficie !== 'celular') return { handled: false };
      if (!conversa || !podeWhatsApp({ ctx, superficie }, env)) return { handled: false };
      return tratar({ userId: String(ctx.userId), texto, superficie, conversa, origem, vista, endereco }, MARCA_WHATSAPP_APP);
    },
    descartar: (userId) => assistente.descartar(userId),
    /** As rotas da tela do Yui Desktop (quem pode é conferido nelas). */
    tela: criarTelaDoWhatsApp({ adaptador, env }),
    /** A página do QR, para a rota pública da API: o código do link é a credencial. */
    responderQr: (codigo) => pagina.responder(codigo),
  };
}
