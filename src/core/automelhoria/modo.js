// FASE G (desenvolvimento isolado e autoaperfeiçoamento): a chave e os limites. Só leitura de ambiente; nada aqui abre arquivo, roda git ou liga timer.
//
// YUI_AUTOMELHORIA: off (PADRÃO: nada roda, nada é lido nem gravado) | propor (a Yui lê os próprios sinais e LISTA propostas de melhoria; nada é executado)
//                   | ativo (uma proposta APROVADA pelo dono vira um objetivo da Fase E e o trabalho roda numa ÁREA ISOLADA; o resultado é branch + diff +
//                   testes + relatório. Merge e deploy NUNCA são automáticos: classe 6/7, sempre com o OK explícito do dono).
// YUI_AUTOMELHORIA_DIR: pasta (absoluta) onde nascem os worktrees isolados. Vazio (PADRÃO) = nenhuma área é criada, mesmo em "ativo".
// YUI_AUTOMELHORIA_TEMPO_MAX_MIN: tempo máximo de uma melhoria (5 a 240 min; padrão 60).
// Os limites de recurso e a cota diária de IA são os da Fase E (YUI_TAREFAS_RAM_MIN_MB, YUI_TAREFAS_CPU_MAX, YUI_TAREFAS_COTA_IA_DIA); no máximo 1 melhoria por vez.
//
// Limitação do Windows Home (doc 02 §9): sem Windows Sandbox nem Hyper-V. O isolamento aqui é de CÓDIGO: worktree próprio, ambiente filtrado (sem segredos,
// sem .env, banco vazio na própria área), leitura/escrita só dentro da área e git só com subcomandos locais (sem push/merge). Rodar como usuário Windows sem
// privilégio exige criar essa conta à mão (e guardar a senha fora da Yui); enquanto ela não existir, o processo roda com o usuário do serviço.
// O Neon (PC do dono) é OPCIONAL e ainda não é usado por este código: o executor remoto (SSH/Tailscale, só com o Neon ocioso) é pendência.
import path from 'node:path';
import { limitesDeTarefas } from '../tarefas/modo.js';

export const MODOS_DE_AUTOMELHORIA = Object.freeze(['off', 'propor', 'ativo']);

export function modoAutomelhoria(env = process.env) {
  const m = String(env.YUI_AUTOMELHORIA ?? 'off').trim().toLowerCase();
  return MODOS_DE_AUTOMELHORIA.includes(m) ? m : 'off';
}

/** A pasta das áreas isoladas, ou null (desligada / não absoluta). */
export function diretorioDeTrabalho(env = process.env) {
  const d = String(env.YUI_AUTOMELHORIA_DIR ?? '').trim();
  if (!d || d.includes('\0') || !path.isAbsolute(d)) return null;
  return path.resolve(d);
}

export function limitesDeAutomelhoria(env = process.env) {
  const t = Number(String(env.YUI_AUTOMELHORIA_TEMPO_MAX_MIN ?? '').trim() || 60);
  const min = Number.isInteger(t) && t >= 5 && t <= 240 ? t : 60;
  const fe = limitesDeTarefas(env);
  return Object.freeze({ tempoMaxMs: min * 60_000, simultaneas: 1, ramLivreMinMB: fe.ramLivreMinMB, cpuMaxPct: fe.cpuMaxPct, cotaIaDia: fe.cotaIaDia });
}

export const AVALIACAO_MS = 6 * 3_600_000;
export const TIQUE_MS = 60_000;
