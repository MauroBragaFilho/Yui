// FASE E: o registro da B2 que as tarefas persistentes (src/core/tarefas) usam. Fica junto da fachada: só ela e o runtime consultam o registro
// (regra de ouro da B2.3). Hoje é o registro padrão (catálogo inteiro); as tarefas só executam as ferramentas que a Security da fachada libera.
import { registroPadrao } from '../runtime/registro.js';

export const registroDasTarefas = () => registroPadrao();
