// FASE E: o serviço das tarefas persistentes no CÉREBRO. Com YUI_TAREFAS=off (padrão) `iniciarTarefas` devolve null sem abrir o banco nem ligar timer.
// Ligado: abre tarefas.db (WAL), retoma o que ficou no meio, liga o tique de 60 s (unref: nunca segura o processo) e expõe os comandos do dono.
// O Runtime.execute daqui só conhece as ferramentas de LEITURA dos planos (src/core/planos/ferramentas.js); qualquer outra ferramenta não tem executor
// (o passo falha com diagnóstico), e mesmo essas só chegam aqui depois da Security da fachada.
import { criarFachada } from '../orquestracao/fachada.js';
import { registroDasTarefas } from '../orquestracao/registroDasTarefas.js';
import { abrirStoreDeTarefas, fecharStoreDeTarefas } from './store.js';
import { criarOrquestrador } from './orquestrador.js';
import { criarComandos } from './comandos.js';
import { modoTarefas, TIQUE_MS } from './modo.js';

/** Runtime.execute das tarefas: ferramentas de leitura dos planos. Erro vira { ok: false, code } (a verificação RF-12 recusa). */
export function executorDeLeitura({ env = process.env, ferramentas = null } = {}) {
  let cache = ferramentas;
  return async (def, params) => {
    cache ??= (await import('../planos/ferramentas.js')).criarFerramentasDePlano({ env });
    const f = cache.get(def.id);
    if (!f) return { ok: false, code: 'SEM_EXECUTOR' };
    if (typeof f.disponivel === 'function' && !f.disponivel()) return { ok: false, code: 'INDISPONIVEL' };
    const args = typeof f.preparar === 'function' ? f.preparar(params) : params;
    if (!args) return { ok: false, code: 'PARAMS' };
    try { return String(await f.run(args) ?? ''); } catch (err) { return { ok: false, code: String(err?.code ?? 'FORA').slice(0, 40) }; }
  };
}

/**
 * @returns {Promise<null | { comandos, orquestrador, store, tique, parar }>}
 */
export async function iniciarTarefas({ env = process.env, logger = null, avisar = async () => {}, entregar = undefined, ehDono = () => false, executar = null, medir = undefined, agora = () => Date.now(), timer = true } = {}) {
  if (modoTarefas(env) === 'off') return null;
  const store = await abrirStoreDeTarefas({ agora });
  const registro = registroDasTarefas();
  const fachada = criarFachada({ env, registro, executar: executar ?? executorDeLeitura({ env }), execucaoLiberada: true, agora });
  const orquestrador = criarOrquestrador({ store, fachada, registro, env, agora, ehDono, avisar, ...(entregar ? { entregar } : {}), logger, ...(medir ? { medir } : {}) });
  const retomadas = orquestrador.retomar();
  if (retomadas) logger?.info?.(`[Tarefas] ${retomadas} tarefa(s) retomada(s) do último passo verificado.`);
  const comandos = criarComandos({ store, registro, modo: () => modoTarefas(env) });
  let intervalo = null;
  let tiqueAtual = null;
  const tique = () => {
    const p = orquestrador.tique().catch((err) => { logger?.warn?.(`[Tarefas] tique falhou (${String(err?.code ?? err?.message ?? 'erro').slice(0, 60)})`); return null; });
    tiqueAtual = p; p.finally(() => { if (tiqueAtual === p) tiqueAtual = null; });
    return p;
  };
  if (timer) { intervalo = setInterval(tique, TIQUE_MS); intervalo.unref?.(); }
  logger?.info?.(`[Tarefas] ligadas (modo ${modoTarefas(env)}).`);
  return {
    store, orquestrador, comandos, tique,
    /** Para o timer e espera o tique em andamento antes de fechar o banco. */
    async parar() { if (intervalo) clearInterval(intervalo); intervalo = null; if (tiqueAtual) await tiqueAtual; try { fecharStoreDeTarefas(); } catch { /* */ } },
  };
}
