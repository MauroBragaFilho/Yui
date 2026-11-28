// FASE H: sincronização da fila OFFLINE do app (doc 04 §7). Chave YUI_SYNC_OFFLINE: off (PADRÃO: a rota responde 404 e nada aqui é carregado) | ativo.
//
// O app guarda, sem conexão, só ações das classes 1 e 2 (escritas reversíveis: lembrete, lista, nota), cada uma com `id` (uuid) e carimbo de tempo.
// Ao reconectar, manda a fila para POST /v1/sync/acoes. Aqui cada ação:
//   - é validada (formato, idade máxima, ferramenta conhecida e de classe <= 2: classe 3+ NUNCA é aceita da fila offline);
//   - é aplicada NA ORDEM, SEMPRE pela fachada da B2 (Security.evaluate + Runtime.execute) com as ferramentas da Fase D;
//   - é idempotente pelo `id` (o idem da fachada + um registro das já processadas com prazo longo): reenviar a fila não duplica nada;
//   - o que conflita (lembrete já cancelado, item já tirado da lista, nota já apagada) é recusado e devolvido com o motivo.
// A resposta traz a lista do que NÃO foi aplicado e por quê (o app mostra isso).
import crypto from 'node:crypto';
import { criarFachada } from '../orquestracao/fachada.js';
import { createIdemCache } from '../channel/protocol.js';

export const MODOS_SYNC = Object.freeze(['off', 'ativo']);
export const MAX_ACOES_POR_ENVIO = 100;
export const IDADE_MAXIMA_MS = 7 * 24 * 60 * 60_000; // ação com mais de 7 dias na fila: expirada (o mundo mudou demais)
export const PRAZO_DO_REGISTRO_MS = 30 * 24 * 60 * 60_000; // por quanto tempo um id processado é lembrado (replay)
// Lista FIXA do que a fila offline aceita (além da classe <= 2): não depende do executor recusar o resto.
export const ACOES_OFFLINE = Object.freeze(['lembrete.criar', 'lembrete.alterar', 'lembrete.cancelar', 'lista.adicionar', 'lista.remover', 'memoria.lembrar', 'memoria.esquecer']);
const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** off (padrão; valor desconhecido = off) | ativo */
export function modoSyncOffline(env = process.env) {
  return String(env.YUI_SYNC_OFFLINE ?? 'off').trim().toLowerCase() === 'ativo' ? 'ativo' : 'off';
}

/** Registro em memória dos ids já processados (id do dono -> resultado), com prazo e teto. Injetável (o teste usa relógio falso). */
export function criarRegistroDeIds({ prazoMs = PRAZO_DO_REGISTRO_MS, max = 5000, agora = () => Date.now() } = {}) {
  const m = new Map();
  return {
    obter(chave) { const e = m.get(chave); if (!e) return null; if (agora() - e.at > prazoMs) { m.delete(chave); return null; } return e.valor; },
    guardar(chave, valor) { m.set(chave, { valor, at: agora() }); while (m.size > max) m.delete(m.keys().next().value); },
    tamanho: () => m.size,
  };
}

/**
 * @param {object} deps tudo injetável (os testes usam dublês): env, registro (o da Fase D), executar (Runtime.execute), adaptadores, fachada, gravar, agora, ids
 */
export function criarSyncOffline({ env = process.env, registro = null, executar = null, adaptadores = null, fachada = null, gravar = null, agora = () => Date.now(), ids = null } = {}) {
  let reg = registro;
  let fach = fachada;
  const vistos = ids ?? criarRegistroDeIds({ agora });
  const tentativas = new Map(); // chave -> nº de falhas temporárias (cada nova tentativa usa outra chave no idem da fachada)
  async function prontos() {
    if (!reg || !fach) {
      const D = await import('../orquestracao/acoesLocais.js');
      reg ??= D.criarRegistroDaFaseD();
      if (!fach) {
        const exec = executar ?? D.criarExecutor(adaptadores ?? (await D.adaptadoresDeProducao()));
        fach = criarFachada({ env, registro: reg, executar: exec, execucaoLiberada: true, agora, idem: createIdemCache({ max: 2000, ttlMs: 24 * 60 * 60_000, now: agora }), ...(gravar ? { gravar } : {}) });
      }
    }
    return { reg, fach };
  }

  function montarCtx(userId, cliente) {
    const t = new Date(agora()).toISOString();
    return {
      requestId: crypto.randomUUID(), correlationId: crypto.randomUUID(), receivedAt: t,
      principal: { id: String(userId), type: 'owner', authLevel: 'bearer' },
      channel: { type: cliente === 'desktop' ? 'desktop' : 'android', local: false },
      origin: { type: 'direct', trusted: true }, timezone: 'America/Cuiaba', locale: 'pt-BR', memoryScope: 'personal',
    };
  }

  /** Confere uma ação da fila. @returns {string|null} o motivo da recusa (null = ok) */
  function problema(a, r) {
    if (!a || typeof a !== 'object') return 'ação inválida';
    if (typeof a.id !== 'string' || !RE_UUID.test(a.id)) return 'id inválido (precisa ser uuid)';
    const t = typeof a.criadaEm === 'number' ? a.criadaEm : Date.parse(String(a.criadaEm ?? ''));
    if (!Number.isFinite(t)) return 'sem carimbo de tempo';
    if (t > agora() + 5 * 60_000) return 'carimbo de tempo no futuro';
    if (agora() - t > IDADE_MAXIMA_MS) return 'expirada (mais de 7 dias na fila)';
    const def = typeof a.toolId === 'string' ? r.consultar(a.toolId) : null;
    if (!def) return 'ação desconhecida';
    if (!(def.riskClass <= 2)) return 'precisa de conexão (classe 3 ou mais não entra na fila offline)';
    if (!ACOES_OFFLINE.includes(a.toolId)) return 'ação não aceita na fila offline';
    if (a.params !== undefined && (a.params === null || typeof a.params !== 'object' || Array.isArray(a.params))) return 'parâmetros inválidos';
    return null;
  }

  /**
   * Aplica a fila na ordem. Só o dono (quem chama já conferiu; aqui conferimos de novo).
   * @returns {Promise<{ aplicadas: Array<{id, toolId, replay}>, naoAplicadas: Array<{id, toolId, motivo, tipo}> }>}
   */
  async function aplicar({ userId, papel, cliente = 'android' } = {}, acoes = []) {
    if (papel !== 'OWNER') { const e = new Error('só o dono'); e.status = 403; throw e; }
    if (!Array.isArray(acoes)) { const e = new Error('acoes precisa ser uma lista'); e.status = 400; throw e; }
    if (acoes.length > MAX_ACOES_POR_ENVIO) { const e = new Error(`no máximo ${MAX_ACOES_POR_ENVIO} ações por envio`); e.status = 413; throw e; }
    const { reg: r, fach: f } = await prontos();
    const aplicadas = []; const naoAplicadas = [];
    const ordenadas = acoes.map((a, i) => ({ a, i, t: typeof a?.criadaEm === 'number' ? a.criadaEm : Date.parse(String(a?.criadaEm ?? '')) }))
      .sort((x, y) => { const vx = Number.isFinite(x.t), vy = Number.isFinite(y.t); if (vx !== vy) return vx ? -1 : 1; return (vx && x.t !== y.t) ? x.t - y.t : x.i - y.i; }); // inválidas (recusadas adiante) vão para o fim: ordem total
    const nesteEnvio = new Set();
    for (const { a } of ordenadas) {
      const id = typeof a?.id === 'string' ? a.id : null; const toolId = typeof a?.toolId === 'string' ? a.toolId : null;
      const recusar = (motivo, tipo) => naoAplicadas.push({ id, toolId, motivo, tipo });
      const p = problema(a, r);
      if (p) { recusar(p, p.startsWith('precisa de conexão') ? 'precisa-conexao' : 'invalida'); continue; }
      const chave = `${userId}\u0000${id}`;
      if (nesteEnvio.has(chave)) { recusar('id repetido no mesmo envio', 'duplicada'); continue; }
      nesteEnvio.add(chave);
      const anterior = vistos.obter(chave);
      if (anterior) { (anterior.aplicada ? aplicadas.push({ id, toolId, replay: true }) : naoAplicadas.push({ ...anterior.recusa, replay: true })); continue; }
      let res;
      try {
        res = await f.conduzir(montarCtx(userId, cliente), { intencao: { id: toolId, fonte: 'rule' }, params: a.params ?? {}, ponto: 'syncOffline', idempotencyKey: `sync:${id}${tentativas.get(chave) ? `#${tentativas.get(chave)}` : ""}` }, { modo: 'ativo' });
      } catch { res = { decisao: 'deny', motivo: 'falha interna', executou: false }; }
      if (res.executou && res.resultado?.ok !== false) {
        vistos.guardar(chave, { aplicada: true });
        aplicadas.push({ id, toolId, replay: res.replay === true });
        continue;
      }
      let recusa;
      if (res.executou && res.resultado?.temporaria === true) recusa = { id, toolId, motivo: 'falha temporária: tente de novo', tipo: 'tentar-de-novo' };
      else if (res.executou) recusa = { id, toolId, motivo: `conflito: ${String(res.resultado?.mensagem ?? 'o item mudou no servidor').slice(0, 200)}`, tipo: 'conflito' };
      else if (res.decisao === 'confirm') recusa = { id, toolId, motivo: 'precisa de conexão (pede confirmação)', tipo: 'precisa-conexao' };
      else recusa = { id, toolId, motivo: `recusada: ${String(res.motivo ?? 'negada').slice(0, 200)}`, tipo: 'recusada' };
      if (recusa.tipo === 'tentar-de-novo') { tentativas.set(chave, (tentativas.get(chave) ?? 0) + 1); if (tentativas.size > 5000) tentativas.delete(tentativas.keys().next().value); /* não guarda: o reenvio tenta de novo */ } else if (recusa.tipo !== 'recusada' || !String(res.motivo ?? '').includes('falha interna')) vistos.guardar(chave, { aplicada: false, recusa });
      naoAplicadas.push(recusa);
    }
    return { aplicadas, naoAplicadas };
  }

  return { aplicar, modo: () => modoSyncOffline(env) };
}

let padrao = null;
export function syncOfflinePadrao() { padrao ??= criarSyncOffline(); return padrao; }
export function resetSyncOfflineParaTestes() { padrao = null; }
