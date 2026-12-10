// FASE G (autoavaliação): a chave. Só leitura de ambiente; nada aqui abre arquivo, roda git ou liga timer.
//
// YUI_AUTOMELHORIA: off (PADRÃO: nada roda, nada é lido nem gravado) | propor (a Yui lê os próprios sinais e LISTA propostas de melhoria; nada é executado).
// O antigo modo "ativo" (área isolada + branch + testes) foi retirado na poda da Fase 1: ninguém fornecia o trabalhador que altera o código, então ele só preparava
// uma área vazia e rodava a CI inteira à toa. Quem ainda tiver YUI_AUTOMELHORIA=ativo no .env cai no modo "propor" (com um aviso no log do cérebro).
export const MODOS_DE_AUTOMELHORIA = Object.freeze(['off', 'propor']);

/** O valor bruto da chave (minúsculo, sem espaços); vazio = "off". */
const pedido = (env) => String(env?.YUI_AUTOMELHORIA ?? 'off').trim().toLowerCase();

/** off (padrão; valor desconhecido = off) | propor. O "ativo" antigo vale como "propor". */
export function modoAutomelhoria(env = process.env) {
  const m = pedido(env);
  if (m === 'ativo') return 'propor';
  return MODOS_DE_AUTOMELHORIA.includes(m) ? m : 'off';
}

/** A chave ainda pede o modo "ativo" que não existe mais? (quem cria o serviço avisa no log) */
export function pediuModoAtivoAposentado(env = process.env) {
  return pedido(env) === 'ativo';
}

export const AVALIACAO_MS = 6 * 3_600_000;
