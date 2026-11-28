// FASE E (autonomia contínua): a chave e os limites. Só leitura de ambiente; nada aqui abre banco ou liga timer.
//
// YUI_TAREFAS: off (PADRÃO: nada roda, o banco tarefas.db nem é aberto) | observar (o orquestrador decide e REGISTRA o que faria pela fachada em
// modo sombra; nenhum passo executa e nenhum estado muda) | ativo (executa os passos aprovados, sempre pela fachada da B2).
// Limites (doc 02 §7; alteráveis só pelo dono, no painel): RAM livre mínima, CPU máxima, cota diária de chamadas de IA de fundo, tarefas simultâneas.

export const MODOS_DE_TAREFAS = Object.freeze(['off', 'observar', 'ativo']);

export function modoTarefas(env = process.env) {
  const m = String(env.YUI_TAREFAS ?? 'off').trim().toLowerCase();
  return MODOS_DE_TAREFAS.includes(m) ? m : 'off';
}

const inteiro = (v, padrao, min, max) => {
  const t = String(v ?? '').trim();
  if (!t) return padrao;
  const n = Number(t);
  return Number.isInteger(n) && n >= min && n <= max ? n : padrao;
};

/** Limites de recursos e de execução (valores fora da faixa = padrão). Custo de nuvem é sempre 0: este módulo nunca liga provedor pago. */
export function limitesDeTarefas(env = process.env) {
  return Object.freeze({
    ramLivreMinMB: inteiro(env.YUI_TAREFAS_RAM_MIN_MB, 400, 100, 4096),
    cpuMaxPct: inteiro(env.YUI_TAREFAS_CPU_MAX, 85, 10, 100),
    cotaIaDia: inteiro(env.YUI_TAREFAS_COTA_IA_DIA, 200, 0, 5000),
    simultaneas: inteiro(env.YUI_TAREFAS_SIMULTANEAS, 1, 1, 3),
    custoNuvem: 0,
  });
}

export const TIQUE_MS = 60_000;
