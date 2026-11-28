// FASE D: as ferramentas de escrita local com confirmação (classes 2 e 3). Só metadados, no mesmo formato do catálogo da B2.
// Ficam FORA do CATALOGO padrão (o registro da B2 não muda): quem as registra é a Fase D (orquestracao/acoesLocais.js), atrás de YUI_FASE_D.
import { ferr } from './_ajuda.js';

export const CANAIS_DA_FASE_D = Object.freeze(['discord', 'panel', 'android', 'desktop']);
const D = { origem: 'agent', dono: true, canais: [...CANAIS_DA_FASE_D], central: true, op: 'create', rev: 'r', idem: false };
export const FERRAMENTAS_DA_FASE_D = Object.freeze([
  ferr({ ...D, id: 'lembrete.criar', desc: 'Fase D: cria um lembrete do dono (desfazível por 10 min).', risco: 2, params: 'texto:string!/300,quando:string!/40,repete:string/300', efeitos: ['lembrete gravado'] }),
  ferr({ ...D, id: 'lembrete.alterar', desc: 'Fase D: muda o horário de um lembrete do dono.', risco: 2, op: 'update', params: 'id:integer!,quando:string!/40', efeitos: ['horário do lembrete alterado'] }),
  ferr({ ...D, id: 'lembrete.cancelar', desc: 'Fase D: cancela um lembrete do dono (desfazível por 10 min).', risco: 2, op: 'delete', params: 'id:integer!', efeitos: ['lembrete apagado'] }),
  ferr({ ...D, id: 'lembrete.cancelar_todos', desc: 'Fase D: apaga todos os lembretes do dono (em massa: confirmação vinculada).', risco: 3, op: 'delete', rev: 'i', conf: 'ask', efeitos: ['lembretes apagados em massa'] }),
  ferr({ ...D, id: 'lista.adicionar', desc: 'Fase D: anota itens numa lista do dono (desfazível por 10 min).', risco: 2, params: 'lista:string!/60,itens:array!', efeitos: ['itens gravados na lista'] }),
  ferr({ ...D, id: 'lista.remover', desc: 'Fase D: tira um item de uma lista do dono (desfazível por 10 min).', risco: 2, op: 'delete', params: 'lista:string!/60,item:string!/200', efeitos: ['item apagado da lista'] }),
  ferr({ ...D, id: 'lista.limpar', desc: 'Fase D: esvazia uma lista do dono (em massa: confirmação vinculada).', risco: 3, op: 'delete', rev: 'i', conf: 'ask', params: 'lista:string!/60', efeitos: ['itens apagados em massa'] }),
  ferr({ ...D, id: 'lista.apagar', desc: 'Fase D: apaga uma lista inteira do dono (confirmação vinculada).', risco: 3, op: 'delete', rev: 'i', conf: 'ask', params: 'lista:string!/60', efeitos: ['lista apagada'] }),
  ferr({ ...D, id: 'memoria.lembrar', desc: 'Fase D: guarda uma nota na memória pessoal do dono (desfazível por 10 min).', risco: 2, params: 'texto:string!/500', efeitos: ['nota gravada na memória'] }),
  ferr({ ...D, id: 'memoria.esquecer', desc: 'Fase D: apaga uma nota da memória pessoal do dono (desfazível por 10 min).', risco: 2, op: 'delete', params: 'id:integer!', efeitos: ['nota apagada da memória'] }),
  ferr({ ...D, id: 'memoria.esquecer_tudo', desc: 'Fase D: apaga toda a memória pessoal do dono (retenção: confirmação vinculada).', risco: 3, op: 'delete', rev: 'i', conf: 'ask', efeitos: ['memória pessoal apagada'] }),
]);
