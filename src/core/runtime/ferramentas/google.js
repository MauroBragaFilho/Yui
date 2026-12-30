// FASE 4: as ferramentas de ESCRITA do Google (Agenda e Tarefas; o Gmail NUNCA). Só metadados; os executores vivem em src/integrations/google/escrita.js
// e só rodam pela fachada (src/core/orquestracao/fachada.js) com a confirmação vinculada consumida (approvalManager: versão, hash dos parâmetros, uso único,
// TTL de 10 min das classes 3-4). Classe 4 (comunicação/ação externa, doc 03): confirmationPolicy "ask", só o dono. Desligadas pela chave
// YUI_GOOGLE_ESCRITA (padrão off): o executor recusa sem chamar o Google.
import { ferr } from './_ajuda.js';

const G = { origem: 'google', risco: 4, conf: 'ask', central: true, matriz: 'google.write', dados: 'personal', timeout: 30_000, idem: false };
const EVENTO = 'titulo:string!/300, inicio:string!/40, duracaoMin:integer, agenda:string/200, fuso:string/60, local:string/300';
const REPETE = ', repete:string/80, cor:string/10'; // a regra de repetição (RRULE) e a cor (1 a 11), só na criação

export const FERRAMENTAS_DO_GOOGLE = [
  ferr({ ...G, id: 'google.agenda.criar', desc: 'Cria um evento na Agenda do Google do dono (título, início, duração, agenda).', op: 'create', rev: 'c', params: EVENTO + REPETE, efeitos: ['cria um evento na conta Google do dono'] }),
  ferr({ ...G, id: 'google.agenda.alterar', desc: 'Altera um evento da Agenda do Google do dono.', op: 'update', rev: 'c', params: 'eventoId:string!/1024, titulo:string/300, inicio:string/40, duracaoMin:integer, agenda:string/200, fuso:string/60', efeitos: ['altera um evento na conta Google do dono'] }),
  ferr({ ...G, id: 'google.agenda.colorir', desc: 'Muda a cor de um evento da Agenda do Google do dono.', op: 'update', rev: 'r', params: 'eventoId:string!/1024, cor:string!/10, titulo:string/300, inicio:string/40, agenda:string/200', efeitos: ['muda a cor de um evento na conta Google do dono'] }),
  ferr({ ...G, id: 'google.agenda.cancelar', desc: 'Cancela (apaga) um evento da Agenda do Google do dono.', op: 'delete', rev: 'c', params: 'eventoId:string!/1024, agenda:string/200, titulo:string/300, inicio:string/40', efeitos: ['apaga um evento na conta Google do dono'] }),
  ferr({ ...G, id: 'google.tarefas.criar', desc: 'Cria uma tarefa no Google Tarefas do dono.', op: 'create', rev: 'c', params: 'titulo:string!/300, prazo:string/10, lista:string/200', efeitos: ['cria uma tarefa na conta Google do dono'] }),
  ferr({ ...G, id: 'google.tarefas.concluir', desc: 'Marca uma tarefa do Google Tarefas do dono como concluída.', op: 'update', rev: 'r', params: 'tarefaId:string!/1024, titulo:string/300, lista:string/200', efeitos: ['conclui uma tarefa na conta Google do dono'] }),
  ferr({ ...G, id: 'google.tarefas.alterar', desc: 'Altera o título ou o prazo de uma tarefa do Google Tarefas do dono.', op: 'update', rev: 'c', params: 'tarefaId:string!/1024, titulo:string/300, prazo:string/10, lista:string/200', efeitos: ['altera uma tarefa na conta Google do dono'] }),
  ferr({ ...G, id: 'google.tarefas.apagar', desc: 'Apaga uma tarefa do Google Tarefas do dono.', op: 'delete', rev: 'c', params: 'tarefaId:string!/1024, titulo:string/300, lista:string/200', efeitos: ['apaga uma tarefa na conta Google do dono'] }),
];
