// Laboratório da Yui: o MODO do laboratório (YUI_LAB_MODO) e a checagem de disponibilidade do modo worker. Sem importar o serviço nem o git: só env, a configuração, o segredo e a fila.
//
// `worker`: o YuiBot não toca a raiz do laboratório; tudo passa pela fila (clienteWorker.js). `local`: o próprio YuiBot mexe nos arquivos (serviço local; só para testes e para o PC).
import path from 'node:path';
import * as F from './fila.js';
import { lerConfiguracao, pastasDaFila } from './workerConfig.js';

/** O modo sem a variável. */
export const MODO_PADRAO = 'local';

/** YUI_LAB_MODO: `worker` ou `local`; qualquer outro valor = `invalido` (laboratório indisponível). */
export function modoDoLab(env = process.env) {
  const bruto = env?.YUI_LAB_MODO;
  if (bruto === undefined || bruto === null || String(bruto).trim() === '') return MODO_PADRAO;
  const v = String(bruto).trim().toLowerCase();
  return v === 'worker' || v === 'local' ? v : 'invalido';
}

/**
 * O modo worker está inteiro? A configuração (YUI_LAB_WORKER_CONFIG, caminho absoluto), o segredo e as três pastas da fila têm de estar válidos; não olha a raiz do laboratório.
 * (A ACL das pastas da fila é conferida de forma assíncrona pelo cliente, antes de cada pedido.)
 * @returns {string|null} o motivo de estar indisponível, ou null
 */
export function motivoDoWorkerIndisponivel(env = process.env) {
  const arq = String(env?.YUI_LAB_WORKER_CONFIG ?? '').trim();
  if (!arq) return 'falta YUI_LAB_WORKER_CONFIG';
  if (!path.isAbsolute(arq)) return 'YUI_LAB_WORKER_CONFIG precisa ser um caminho absoluto';
  let cfg;
  try { cfg = lerConfiguracao(arq); } catch (err) { return `configuração do worker ausente ou inválida: ${String(err?.message ?? err).slice(0, 120)}`; }
  try { F.lerSegredo(cfg.segredo); } catch { return 'segredo da fila ausente ou inválido'; }
  const p = pastasDaFila(cfg);
  for (const pasta of [p.fila, p.pedidos, p.respostas]) {
    const m = F.conferirPastaDaFila(pasta);
    if (m) return `fila inválida: ${m}`;
  }
  return null;
}
