import { logger } from '../utils/logger.js';
import { loadProviders, loadCombos } from './providers.js';
import { createRouter } from './router.js';
import { criarGastoPago } from './gastoPago.js';
import { lerOrdem } from './ordem.js';
import { createGatewayServer, parseGatewayKeys } from './server.js';
import { registrarRecarga } from '../core/recargaAoVivo.js';

/**
 * Yui Gateway — servidor de IA próprio (estilo OmniRoute).
 *
 * Dois usos, o mesmo roteador:
 *  1. EM PROCESSO: o AI Manager (backend "gateway") e o rádio chamam o roteador direto
 *     (sem HTTP, sem chave). É o caminho único de IA da Yui (a cadeia antiga foi aposentada).
 *  2. SERVIDOR HTTP compatível com OpenAI para outros apps (YUI_GATEWAY_ENABLED=true):
 *     escuta em 127.0.0.1:20130 e exige chave (YUI_GATEWAY_KEYS).
 */

let singleton = null;
let singletonEnv = process.env;

function build() {
  const { providers, warnings } = loadProviders(singletonEnv);
  const { combos, errors } = loadCombos(singletonEnv);
  for (const w of [...warnings, ...errors]) logger.warn(`[Gateway] ${w}`);
  const ordem = lerOrdem(singletonEnv.YUI_GATEWAY_ORDEM);
  const router = createRouter({ providers, combos, ordem, gasto: criarGastoPago({ env: singletonEnv }) });
  logger.info(`[Gateway] ${providers.length} provedor(es) ativo(s): ${providers.map((p) => p.id).join(', ') || 'nenhum'}`);
  if (ordem.length) logger.info(`[Gateway] Ordem escolhida pelo dono: ${router.status().fila.join(', ') || 'nenhum'}`);
  return router;
}

/**
 * Fachada estável: quem guardou a referência (servidor HTTP, cadeia de IA) continua
 * usando o roteador atual depois de uma recarga (chaves/provedores trocados no painel).
 */
const facade = new Proxy({}, {
  get: (_t, prop) => (...args) => {
    singleton ??= build();
    return singleton[prop](...args);
  },
});

/** Roteador único do processo, criado sob demanda a partir do .env. */
export function getGateway(env = process.env) {
  if (!singleton) singletonEnv = env;
  singleton ??= build();
  return facade;
}

/** Descarta o roteador (testes e recarga de configuração): o próximo uso lê o ambiente de novo. */
export function resetGateway() {
  singleton = null;
}

/** Aplica a ordem do ambiente ao roteador que já está no ar, sem perder descansos nem contadores (sem roteador, o próximo uso já nasce com ela). */
export function reordenarGateway(env = process.env) {
  singleton?.reordenar(lerOrdem(env.YUI_GATEWAY_ORDEM));
}

/** As chaves do painel que mudam os provedores do Gateway. Ao mudar (recarga sem reinício), o roteador é refeito no próximo uso com o valor novo. */
export const CHAVES_DO_GATEWAY = Object.freeze(['GEMINI_MODEL', 'GEMINI_MODEL_FALLBACK', 'GROQ_MODEL', 'HF_MODEL', 'NVIDIA_API_KEY', 'YUI_GEMINI_PAGO']);
registrarRecarga('gateway-ia', CHAVES_DO_GATEWAY, () => { resetGateway(); });

/** O gateway tem ao menos um provedor com chave? (os alertas de provedor parado e o painel usam). */
export function gatewayHasTargets(env = process.env) {
  return getGateway(env).hasTargets();
}

/** Sobe o servidor HTTP se YUI_GATEWAY_ENABLED=true e houver chave. */
export function startGatewayServer(env = process.env) {
  if (String(env.YUI_GATEWAY_ENABLED ?? 'false').toLowerCase() !== 'true') return null;
  const keys = parseGatewayKeys(env.YUI_GATEWAY_KEYS);
  if (!keys.length) {
    logger.warn('[Gateway] YUI_GATEWAY_ENABLED=true mas YUI_GATEWAY_KEYS está vazio (chave com 16+ caracteres). Servidor HTTP não iniciado.');
    return null;
  }
  const router = getGateway(env);
  if (!router.hasTargets()) {
    logger.warn('[Gateway] Nenhum provedor configurado (chaves no .env). Servidor HTTP não iniciado.');
    return null;
  }
  const host = env.YUI_GATEWAY_HOST || '127.0.0.1';
  const port = parseInt(env.YUI_GATEWAY_PORT || '20130', 10);
  const server = createGatewayServer({ router, keys });
  server.listen(port, host, () => logger.info(`[Gateway] Servidor de IA em http://${host}:${port}/v1 (${keys.length} chave(s))`));
  server.on('error', (err) => logger.error(`[Gateway] Falha ao iniciar: ${err.message}`));
  return server;
}
