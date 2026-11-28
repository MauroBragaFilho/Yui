// B2.2: as 10 ferramentas fechadas dos planos (src/core/planos/ferramentas.js), todas de leitura. Só metadados. Inventário B2.2 §2.
import { ferr, C } from './_ajuda.js';

const PL = { origem: 'planos', risco: 1, central: true, canais: ['discord', 'panel'], timeout: 75_000 };

export const FERRAMENTAS_DOS_PLANOS = [
  ferr({ ...PL, id: 'biblioteca_buscar', desc: 'Procura arquivos pelo nome na biblioteca (filmes, séries, importações).', params: 'nome:string!/80', matriz: 'bds.read', efeitos: ['consulta o servidor de arquivos da rede de casa'] }),
  ferr({ ...PL, id: 'biblioteca_listar', desc: 'Lista uma pasta da biblioteca.', params: 'pasta:string!/20', matriz: 'bds.read', efeitos: ['consulta o servidor de arquivos da rede de casa'] }),
  ferr({ ...PL, id: 'biblioteca_recentes', desc: 'Últimos arquivos que chegaram na biblioteca.', matriz: 'bds.read', efeitos: ['consulta o servidor de arquivos da rede de casa'] }),
  ferr({ ...PL, id: 'biblioteca_estado', desc: 'Se o servidor de arquivos está no ar e o espaço livre.', matriz: 'bds.read', efeitos: ['consulta o servidor de arquivos da rede de casa'] }),
  ferr({ ...PL, id: 'agenda', desc: 'Compromissos da agenda do Google (hoje, amanhã ou semana).', params: 'periodo:string=hoje|amanha|semana', matriz: 'plan.agenda_read', efeitos: ['lê a conta Google'] }),
  ferr({ ...PL, id: 'tarefas', desc: 'Tarefas pendentes do Google (hoje, amanhã, semana ou todas).', params: 'periodo:string=hoje|amanha|semana|todas', matriz: 'plan.tasks_read', efeitos: ['lê a conta Google'] }),
  ferr({ ...PL, id: 'pesquisa', desc: 'Pesquisa na web; as palavras saem para o buscador. A aprovação é só pela DM.', params: 'consulta:string!/120', matriz: 'plan.web_search', canais: ['discord'], efeitos: ['as palavras da consulta saem para o buscador'], dados: 'sensitive' }),
  ferr({ ...PL, id: 'lembretes', desc: 'Lê os lembretes do dono.', matriz: 'plan.reminders_read' }),
  ferr({ ...PL, id: 'listas', desc: 'Lê uma das listas pessoais (sem o nome, só a lista de nomes).', params: 'lista:string/60', matriz: 'plan.lists_read' }),
  ferr({ ...PL, id: 'computador', desc: 'Estado do computador da Yui.', params: 'parte:string=all|cpu|memory|disk|uptime', matriz: 'system.info', canais: C.DONO_TODOS, dados: 'public' }),
];
