// A MONTAGEM DE PRODUÇÃO da verificação de moderação (docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA3.md §13): liga o verificador (verificacaoModeracao.js) ao leitor em fluxo e à credencial da conta da Yui.
// Mora só no cérebro (ou no processo único): é onde estão a credencial do canal da Yui e o serviço. Os módulos pesados (gRPC, credencial) só são carregados quando uma live de canal do registro
// realmente começa com YUI_LIVE_ENTRADA_AUTO ligada. Só API documentada do YouTube (liveChatMessages.streamList). Nada de search.list, nada de endpoint não oficial.
// O token e o refresh token nunca saem da credencial; nada disto escreve no chat.
import { criarVerificadorDeModeracao } from './verificacaoModeracao.js';
import { modoDaEntradaAuto, prazoDaVerificacaoMs } from './modo.js';
import { criarRespondedorDeAmigo } from './respondedorDeAmigo.js';
import { avaliarRotaLiveAmigos, criarGroqLiveAmigos } from './groq.js';
import { politicaPublicada } from './perfil.js';

/**
 * @param {{ env?: object, logger?: object, orcamento?: object|null, registro: () => object, fetchImpl?: typeof fetch, fluxo?: object }} o
 * `fluxo`: opções do leitor em fluxo, só para teste (endereço, credenciais e carregador do gRPC falsos).
 */
export function criarEntradaAutoPadrao({ env = process.env, logger = console, orcamento = null, registro, fetchImpl = globalThis.fetch, fluxo = null, baseUrlDoYoutube = undefined, ...resto } = {}) {
  let obterTokenCache = null;
  const credencial = async () => {
    const [{ youtubeLigado }, { arquivoDaCredencial, lerCredencial, criarObterToken }, { hostsDoGoogle }] = await Promise.all([
      import('../../adaptadores/youtube/adaptador.js'), import('../live/credencial.js'), import('../../integrations/google/endpoints.js'),
    ]);
    return { youtubeLigado, arquivoDaCredencial, lerCredencial, criarObterToken, hostsDoGoogle };
  };
  /** O ID do canal da PRÓPRIA conta da Yui (a que lê o chat). Sem a live do YouTube ligada ou sem a autorização do canal dela: null (a verificação sai em silêncio). */
  const minhaConta = async () => {
    const c = await credencial();
    if (!c.youtubeLigado(env)) return null;
    const lida = c.lerCredencial(c.arquivoDaCredencial(env));
    return lida.ok ? lida.dados.canalId : null;
  };
  const criarLeitor = async ({ pausaMs }) => {
    const c = await credencial();
    const { criarLeitorEmFluxo } = await import('../live/fluxo.js');
    obterTokenCache ??= c.criarObterToken({ arquivo: c.arquivoDaCredencial(env), tokenUrl: c.hostsDoGoogle().token, fetchImpl });
    return criarLeitorEmFluxo({ obterToken: obterTokenCache, pausaMs, log: () => {}, ...(fluxo ?? {}) });
  };
  // E3.5 (só com `ligado`, e só depois de o verificador confirmar a marca): o respondedor. Sem a rota da Groq valendo, sem a política publicada ou sem orçamento, NÃO há respondedor
  // (nem apresentação): a Yui só verifica. Os módulos pesados só carregam quando uma sessão é confirmada.
  let groqCache = null;
  const criarResponder = (info) => {
    if (!orcamento || modoDaEntradaAuto(env) !== 'ligado' || !politicaPublicada(env)) return null;
    groqCache ??= criarGroqLiveAmigos({ env });
    if (!avaliarRotaLiveAmigos(env).ok) return null;
    const enviar = async ({ texto }) => {
      const { youtubeLigado } = await import('../../adaptadores/youtube/adaptador.js');
      const { arquivoDaCredencial, criarObterToken } = await import('../live/credencial.js');
      const { hostsDoGoogle } = await import('../../integrations/google/endpoints.js');
      const { criarClienteYoutube } = await import('../../adaptadores/youtube/api.js');
      obterTokenCache ??= criarObterToken({ arquivo: arquivoDaCredencial(env), tokenUrl: hostsDoGoogle().token, fetchImpl });
      return criarClienteYoutube({ ligado: youtubeLigado(env), obterToken: obterTokenCache, baseUrl: baseUrlDoYoutube, fetchImpl }).enviarMensagem({ liveChatId: info.chatId, texto });
    };
    return criarRespondedorDeAmigo({
      canal: { codigo: info.codigo, canalId: info.canalId, responsavel: info.responsavel }, perfil: info.perfil, minhaConta: info.minhaConta,
      groq: groqCache, cota: orcamento.cotaDoAmigo(info.codigo), enviar, portao: () => info.portao() && Boolean(politicaPublicada(env)), perder: info.perder, sair: info.sair,
    });
  };
  return criarVerificadorDeModeracao({
    registro, criarLeitor, minhaConta, orcamento, criarResponder, logger, modo: () => modoDaEntradaAuto(env), prazoMs: () => prazoDaVerificacaoMs(env), ...resto,
  });
}
