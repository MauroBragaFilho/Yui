// Mesmo adaptador, mas EXIGE que os bancos de memória abram no node:sqlite (WAL): falha no init se YUI_DB_NATIVE não incluir
// "memory-personal,memory-discord" (ou "*"). Nada é migrado por aqui: a escolha do motor continua sendo do db.js.
import { criarAdaptadorSqlJs } from './sqljs.js';

export function criarAdaptadorNodeSqlite() {
  return criarAdaptadorSqlJs({ nome: 'native', motorEsperado: 'native' });
}
