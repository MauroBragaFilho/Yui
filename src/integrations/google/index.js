// A PORTA DE ENTRADA da integração com o Google (etapa 15) para o resto da Yui: uma instância por conjunto de variáveis de ambiente (a do processo, ou a que o teste passar),
// criada só quando a chave YUI_GOOGLE está ligada. Com a chave desligada nada aqui toca o Google, o disco nem o log: devolve null e tudo segue como sempre.
import { googleLigado } from './config.js';
import { criarGoogle } from './google.js';

let instancias = new WeakMap();

/** A instância do Google para estas variáveis de ambiente (criada na primeira vez que a chave está ligada). */
export function googleDoProcesso(env = process.env, deps = {}) {
  let g = instancias.get(env);
  if (!g) { g = criarGoogle({ env, ...deps }); instancias.set(env, g); }
  return g;
}

/** Só para teste: esquece as instâncias (e o estado do autenticador de cada uma). */
export function reiniciarGoogleParaTeste() { instancias = new WeakMap(); }

/**
 * A pré-rota do cérebro (uma chamada só no passo da conversa). null = nada a fazer (chave desligada, pedido que não é do Google, não é o dono...).
 * @param {{ ctx: object, call?: object, texto: string, prompt: string, env?: object }} p
 * @returns {null | Promise<null | { resposta: string } | { prompt: string, opcoes: object, revisar: (t: string) => string, tipo: string }>}  null (sem Promise) com a chave desligada
 */
export function preRotaGoogle({ ctx, call = {}, texto, prompt, env = process.env, deps = {} }) {
  // Chave desligada: devolve null NA HORA (sem Promise, sem esperar um ciclo): o passo da conversa fica idêntico ao de antes.
  if (!googleLigado(env)) return null;
  return (async () => {
    try {
      return await googleDoProcesso(env, deps).rotear({ ctx, call, texto, prompt });
    } catch {
      return null; // um defeito aqui nunca derruba a conversa: segue como sempre
    }
  })();
}

/**
 * Fase C (YUI_INTERPRETADOR=ativo): a leitura de agenda/tarefas que o interpretador entendeu, pelo mesmo caminho da pré-rota. null = nada a fazer (chave desligada, não é o dono, etc.).
 * @param {{ ctx: object, call?: object, pedido: { tipo: 'agenda'|'tarefas', entidades: object, livre?: boolean }, prompt: string, env?: object }} p
 */
export function lerGooglePorPedido({ ctx, call = {}, pedido, prompt, env = process.env, deps = {} }) {
  if (!googleLigado(env)) return null;
  return (async () => {
    try {
      return await googleDoProcesso(env, deps).lerPorPedido({ ctx, call, pedido, prompt });
    } catch {
      return null;
    }
  })();
}

/** Os compromissos e tarefas para os avisos pessoais na DM, ou null (desligado, portão fechado, sem conexão ou falha: nenhum aviso). */
export async function dadosParaAvisosPessoais({ env = process.env, agora = Date.now(), comTarefas = false, deps = {} } = {}) {
  if (!googleLigado(env)) return null;
  try {
    return await googleDoProcesso(env, deps).dadosParaAvisos({ agora, comTarefas });
  } catch {
    return null;
  }
}

/** Os compromissos das últimas semanas, para a rotina do dono (src/cerebro/rotina.js). Nunca lança; null = desligado, portão fechado ou falha. */
export async function dadosParaRotina({ env = process.env, de, ate, deps = {} } = {}) {
  if (!googleLigado(env)) return null;
  try {
    return await googleDoProcesso(env, deps).dadosParaRotina({ de, ate });
  } catch {
    return null;
  }
}

/** As linhas do relatório matinal ("Agenda e tarefas de hoje") ou null (desligado, sem conexão ou falha: o relatório fica idêntico). */
export async function linhasDoRelatorioMatinal({ env = process.env, now = new Date(), deps = {} } = {}) {
  if (!googleLigado(env)) return null;
  try {
    return await googleDoProcesso(env, deps).linhasDoRelatorio(now);
  } catch {
    return null;
  }
}
