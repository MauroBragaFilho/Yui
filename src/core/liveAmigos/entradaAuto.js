// A MONTAGEM DE PRODUÇÃO da verificação de moderação (docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA3.md §13): liga o verificador (verificacaoModeracao.js) ao leitor em fluxo e à credencial da conta da Yui.
// Mora só no cérebro (ou no processo único): é onde estão a credencial do canal da Yui e o serviço. Os módulos pesados (gRPC, credencial) só são carregados quando uma live de canal do registro
// realmente começa com YUI_LIVE_ENTRADA_AUTO ligada. Só API documentada do YouTube (liveChatMessages.streamList). Nada de search.list, nada de endpoint não oficial.
// O token e o refresh token nunca saem da credencial; nada disto escreve no chat.
import { criarVerificadorDeModeracao } from './verificacaoModeracao.js';
import { modoDaEntradaAuto, prazoDaVerificacaoMs } from './modo.js';
import { criarRespondedorDeAmigo, LEMBRETE } from './respondedorDeAmigo.js';
import { FRASE_DE_ENTRADA } from './fraseDeEntrada.js';
import { avaliarRotaLiveAmigos, criarGroqLiveAmigos } from './groq.js';
import { politicaPublicada } from './perfil.js';
import { verificarPoliticaNoAr } from './politicaUrl.js';

/** O limite de uma mensagem no chat do YouTube. */
const LIMITE_DO_CHAT = 200;
const AVISO_DA_IA_EXTERNA = 'Mensagens que me chamam são processadas por uma IA externa.';
/**
 * O AVISO NO CHAT que a política (seção 2) e a avaliação de legítimo interesse (salvaguarda 1) prometem: na entrada e a cada 60 min a Yui diz que é IA, que as mensagens
 * podem ser processadas por uma IA externa e onde está a política. As duas frases fixas (a de entrada e o lembrete) ganham, no envio, esse aviso e o endereço da política
 * configurada (sem "https://"); nada mais muda nelas e nenhuma outra mensagem é tocada. Passou do limite do chat: fica só o endereço; sem política: a frase fica como está
 * (sem política conferida nem há frase). @param {string} texto @param {object} env @returns {string}
 */
export function comAvisoDePrivacidade(texto, env = process.env) {
  if (texto !== FRASE_DE_ENTRADA && texto !== LEMBRETE) return texto;
  const p = politicaPublicada(env);
  if (!p) return texto;
  const endereco = `Privacidade: ${String(p.url).replace(/^https?:\/\//, '').replace(/\/$/, '')}`;
  const completo = `${texto} ${AVISO_DA_IA_EXTERNA} ${endereco}`;
  if (completo.length <= LIMITE_DO_CHAT) return completo;
  const curto = `${texto} ${endereco}`;
  return curto.length <= LIMITE_DO_CHAT ? curto : texto;
}

/**
 * A POLÍTICA NO AR, CONFERIDA (condição B2 da Liz, 01/12/2026): não basta o endereço configurado; a página tem de responder num destino seguro e SEM marcador de rascunho
 * ("[CONTATO A DEFINIR...]" etc., politicaUrl.js). Devolve uma função SÍNCRONA (o verificador e o respondedor perguntam a cada passo): a conferência roda em segundo plano e fica
 * guardada (10 min se passou, 1 min se não); enquanto não há resultado deste endereço, vale "não" (falha fechada). Sem política conferida não há frase de entrada nem respondedor.
 * @param {{ env?: object, verificarPolitica: (url: string) => Promise<{ ok: boolean, motivo?: string|null }>, logger?: object, agora?: () => number }} o
 */
export function criarConferenciaDaPolitica({ env = process.env, verificarPolitica, logger = console, agora = Date.now }) {
  let cache = { url: null, ok: false, ate: 0 };
  let conferindo = null;
  const conferida = () => {
    const p = politicaPublicada(env);
    if (!p) return false;
    if (!conferindo && (cache.url !== p.url || cache.ate <= agora())) {
      conferindo = Promise.resolve().then(() => verificarPolitica(p.url)).then((r) => {
        const ok = r?.ok === true;
        if (!ok && (cache.url !== p.url || cache.ok)) logger.warn?.(`[LiveAmigos] a política no ar não passou na conferência (${String(r?.motivo ?? 'indisponivel').replace(/[^a-z0-9-]/gi, '').slice(0, 40)}): sem frase de entrada nem resposta.`);
        cache = { url: p.url, ok, ate: agora() + (ok ? 10 * 60_000 : 60_000) };
      }, () => { cache = { url: p.url, ok: false, ate: agora() + 60_000 }; }).finally(() => { conferindo = null; });
    }
    return cache.url === p.url && cache.ok === true;
  };
  /** Espera a conferência em andamento (para os testes). */
  conferida.aguardar = async () => { while (conferindo) await conferindo; };
  return conferida;
}

/**
 * @param {{ env?: object, logger?: object, orcamento?: object|null, registro: () => object, fetchImpl?: typeof fetch, fluxo?: object }} o
 * `fluxo`: opções do leitor em fluxo, só para teste (endereço, credenciais e carregador do gRPC falsos). `verificarPolitica`: a conferência da página da política (teste injeta).
 */
export function criarEntradaAutoPadrao({
  env = process.env, logger = console, orcamento = null, registro, fetchImpl = globalThis.fetch, fluxo = null, baseUrlDoYoutube = undefined,
  verificarPolitica = (url) => verificarPoliticaNoAr(url, { fetchFn: fetchImpl }), ...resto
} = {}) {
  let obterTokenCache = null;
  const politicaConferida = criarConferenciaDaPolitica({ env, verificarPolitica, logger });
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
  /** Escreve no chat da live (só com a live do YouTube ligada e a credencial da Yui). Devolve { id }. */
  const enviarNoChat = async ({ chatId, texto }) => {
    const { youtubeLigado } = await import('../../adaptadores/youtube/adaptador.js');
    const { arquivoDaCredencial, criarObterToken } = await import('../live/credencial.js');
    const { hostsDoGoogle } = await import('../../integrations/google/endpoints.js');
    const { criarClienteYoutube } = await import('../../adaptadores/youtube/api.js');
    obterTokenCache ??= criarObterToken({ arquivo: arquivoDaCredencial(env), tokenUrl: hostsDoGoogle().token, fetchImpl });
    return criarClienteYoutube({ ligado: youtubeLigado(env), obterToken: obterTokenCache, baseUrl: baseUrlDoYoutube, fetchImpl }).enviarMensagem({ liveChatId: chatId, texto });
  };
  // A FRASE FIXA DE ENTRADA (decisão da Liz, 01/12/2026): nos modos `observar` e `ligado` a Yui escreve UMA vez a frase fixa (sem IA) e a confirmação de moderadora vem dela voltando COM a marca.
  // Como a Yui passa a escrever, exige o mesmo que o respondedor: política publicada e orçamento. Sem isso NÃO há frase e a verificação segue só passiva (como antes).
  const enviarFrase = ({ chatId, texto }) => enviarNoChat({ chatId, texto: comAvisoDePrivacidade(texto, env) });
  const podeMandarAFrase = () => Boolean(orcamento) && politicaConferida();
  // E3.5 (só com `ligado`, e só depois de o verificador confirmar a marca): o respondedor. Sem a rota da Groq valendo, sem a política publicada ou sem orçamento, NÃO há respondedor
  // (nem apresentação): a Yui só verifica. Os módulos pesados só carregam quando uma sessão é confirmada.
  let groqCache = null;
  const criarResponder = (info) => {
    if (!orcamento || modoDaEntradaAuto(env) !== 'ligado' || !politicaConferida()) return null;
    groqCache ??= criarGroqLiveAmigos({ env });
    const rota = avaliarRotaLiveAmigos(env);
    // rota fechada (ex.: sem o atestado de retenção zero, `zdr-nao-confirmada`): ela só verifica; o motivo (código) vai ao log para o dono saber por que não responde
    if (!rota.ok) { logger.warn?.(`[LiveAmigos] sem resposta nesta live: rota da Groq fechada (${String(rota.motivo ?? 'outro').replace(/[^a-z0-9-]/gi, '').slice(0, 40)}).`); return null; }
    return criarRespondedorDeAmigo({
      canal: { codigo: info.codigo, canalId: info.canalId, responsavel: info.responsavel }, perfil: info.perfil, minhaConta: info.minhaConta,
      groq: groqCache, cota: orcamento.cotaDoAmigo(info.codigo), enviar: ({ texto }) => enviarNoChat({ chatId: info.chatId, texto: comAvisoDePrivacidade(texto, env) }),
      portao: () => info.portao() && politicaConferida(), portaoDeBatida: () => info.portaoDeBatida() && politicaConferida(),
      vigente: info.vigente, validadeMs: info.validadeMs, aoBater: info.aoBater, jaApresentada: info.apresentada === true, perder: info.perder, sair: info.sair,
    });
  };
  return criarVerificadorDeModeracao({
    env, registro, criarLeitor, minhaConta, orcamento, criarResponder, logger, enviarFrase, fraseDisponivel: podeMandarAFrase, modo: () => modoDaEntradaAuto(env), prazoMs: () => prazoDaVerificacaoMs(env), ...resto,
  });
}
