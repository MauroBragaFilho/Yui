// Interface MemoryStore (B2.7, contrato C.6 de docs/inteligencia/B2_1_Auditoria_e_Contratos.md).
// ABSTRAÇÃO, não migração: este arquivo só DOCUMENTA a interface e valida adaptadores. Quem chama hoje continua falando com
// src/core/memory/store.js (e via facade.js); o adaptador atual (adaptadores/sqljs.js) é uma camada fina POR CIMA dele.
// Detalhes, mapa de persistência e plano de migração: docs/inteligencia/B2_7_MemoryStore.md.

/**
 * @typedef {'personal'|'public'} MemoryScopeName  personal = memória permanente do dono (banco memory-personal);
 *                                                 public = memória de terceiros (banco memory-discord, retenção por inatividade).
 * @typedef {'fact'|'preference'|'project'|'decision'|'summary'|'note'} MemoryType
 *
 * @typedef {Object} Principal  Contexto JÁ resolvido pelo backend (permissions.buildContext). O chamador nunca escolhe o escopo.
 * @property {string} userId
 * @property {string} role
 * @property {string} memoryScope  MEMORY_SCOPES.PERSONAL | PUBLIC | NONE
 * @property {string} [platform]
 *
 * @typedef {Object} MemoryRecord
 * @property {number} id
 * @property {string} user_id
 * @property {MemoryType} type
 * @property {string} content
 * @property {string} tags
 * @property {string} source
 * @property {number} importance 1..5
 * @property {number} created_at  epoch ms
 * @property {number} updated_at  epoch ms
 * @property {number|null} expires_at  epoch ms; null = nunca expira (dono, ou MEMORY_RETENTION_DAYS=0)
 *
 * @typedef {Object} StoreHealth
 * @property {boolean} ok
 * @property {'sqljs'|'native'|null} engine  motor do banco ('native' = node:sqlite com WAL)
 * @property {Record<string, {open:boolean, engine:string|null, sizes:{db:number,wal:number,shm:number}}>} dbs  por escopo
 *
 * @typedef {Object} MemoryStore
 * @property {string} engine  'sqljs' | 'native'
 * @property {() => Promise<void>} init  abre os bancos (idempotente).
 * @property {(p: Principal, rec: {type?: MemoryType, content: string, tags?: string[], source?: string, importance?: number}) => {id: number|null, deduplicated: boolean}} put
 *     grava (idempotente por texto normalizado; renova prazo). Terceiros ganham expires_at; o dono, null.
 * @property {(p: Principal, id: number) => (MemoryRecord|null)} get  uma memória do PRÓPRIO usuário (de outro usuário = null; expirada de terceiro = null).
 * @property {(p: Principal, q?: {query?: string, limit?: number, type?: MemoryType|null}) => Array<MemoryRecord & {score: number}>} query
 *     busca por relevância (tokens, importância, recência). Nunca devolve expiradas de terceiros nem de outro usuário.
 * @property {(p: Principal, o?: {limit?: number}) => MemoryRecord[]} list  mais recentes primeiro.
 * @property {() => number} expire  remove memórias de terceiros vencidas e usuários inativos (0 se retenção permanente). Devolve quantas.
 * @property {(p: Principal, id: number) => boolean} delete  apaga UMA memória do próprio usuário.
 * @property {(p: Principal) => number} deleteAll  direito de exclusão: apaga tudo do próprio usuário (e efeitos colaterais do store.js: planos, vínculo da live).
 * @property {<T>(scope: MemoryScopeName, fn: () => T) => T} transaction  uma transação por banco (uma regravação no sql.js; BEGIN/COMMIT no nativo). Síncrona: o db.js é síncrono.
 * @property {() => StoreHealth} health  saúde por escopo, sem tocar nos dados.
 * @property {() => object[]} stats  contagens e tempos de leitura/gravação por banco (databaseStats do db.js; nunca SQL nem parâmetros).
 * @property {() => number} close  fecha os bancos (sql.js grava antes; nativo faz checkpoint). Devolve quantos fechou.
 *
 * NÃO coberto aqui de propósito (continua onde está): administração do dono (adminList*, adminForget*), backup (backup.js),
 * `update(id, patch)` e os campos novos do contrato C.6 (provenance, confidence, sensitivity, consent): dependem de esquema novo
 * (doc 04) e portanto de migração, que esta etapa não faz.
 */

/** Nomes das operações que todo adaptador precisa ter. */
export const OPERACOES = Object.freeze(['init', 'put', 'get', 'query', 'list', 'expire', 'delete', 'deleteAll', 'transaction', 'health', 'stats', 'close']);

/** Confere que o objeto cumpre a interface (formato, não comportamento: o comportamento é do teste de contrato). */
export function validarAdaptador(adaptador) {
  const faltando = OPERACOES.filter((op) => typeof adaptador?.[op] !== 'function');
  if (faltando.length) throw new Error(`Adaptador MemoryStore incompleto, faltam: ${faltando.join(', ')}`);
  if (typeof adaptador.engine !== 'string') throw new Error('Adaptador MemoryStore sem "engine".');
  return adaptador;
}
