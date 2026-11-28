// B2.2: ferramentas do Agent (src/core/agent/tools.js). Só metadados; o executor continua sendo o runAgent. Inventário B2.2 §1.
import { ferr, C } from './_ajuda.js';

const AG = { origem: 'agent' };
const BDS_SEM_MATRIZ = 'o nome bds.* não está em ACTION_ALIASES: o motor não avalia (vale só checkToolAccess)';

export const FERRAMENTAS_DO_AGENT = [
  ferr({ ...AG, id: 'system.info', desc: 'Estado do computador: SO, CPU, memória, disco e uptime.', risco: 1, params: 'section:string=all|cpu|memory|disk|uptime', aberto: true, matriz: 'system.info', central: true, dados: 'public' }),
  ferr({ ...AG, id: 'commands.list', desc: 'Lista os comandos cadastrados pelo dono (YUI_COMMANDS).', risco: 1, matriz: 'commands.list', central: true }),
  ferr({ ...AG, id: 'commands.run', desc: 'Executa um comando do computador pelo nome cadastrado, sem argumentos livres e sem shell.', risco: 6, op: 'execute', rev: 'u', idem: false, params: 'name:string!/50', matriz: 'commands.run', central: true, conf: 'critical', canais: ['desktop'], efeitos: ['executa processo do computador (executável e argumentos fixos do .env)'], timeout: 25_000 }),
  ferr({ ...AG, id: 'projects.open', desc: 'Abre uma pasta de projeto cadastrada no editor ou explorador.', risco: 2, op: 'execute', rev: 'r', idem: true, params: 'name:string!/50', matriz: 'projects.open', central: true, efeitos: ['abre pasta no editor'] }),
  ferr({ ...AG, id: 'apps.open', desc: 'Inicia um programa cadastrado no .env.', risco: 3, op: 'execute', rev: 'c', idem: false, params: 'name:string!/50', matriz: 'apps.open', central: true, conf: 'ask', efeitos: ['inicia programa'] }),
  ferr({ ...AG, id: 'files.search', desc: 'Procura arquivos pelo nome dentro das pastas permitidas (YUI_FILE_ROOTS).', risco: 1, params: 'query:string!/80', matriz: 'files.search', central: true }),
  ferr({ ...AG, id: 'bds.buscar', desc: 'Procura arquivos e pastas pelo nome na biblioteca (servidor de arquivos).', risco: 1, params: 'query:string!/80', canais: C.APP, lacuna: BDS_SEM_MATRIZ }),
  ferr({ ...AG, id: 'bds.listar', desc: 'Lista o conteúdo de uma pasta da biblioteca.', risco: 1, params: 'pasta:string!/20', canais: C.APP, lacuna: BDS_SEM_MATRIZ }),
  ferr({ ...AG, id: 'bds.recentes', desc: 'Últimos arquivos que chegaram na biblioteca.', risco: 1, aberto: true, canais: C.APP, lacuna: BDS_SEM_MATRIZ }),
  ferr({ ...AG, id: 'bds.status', desc: 'Estado do servidor de arquivos e espaço livre.', risco: 1, aberto: true, canais: C.APP, lacuna: BDS_SEM_MATRIZ }),
  ferr({
    ...AG, id: 'imagem.gerar', desc: 'Gera uma imagem nova a partir de uma descrição em texto.', risco: 2, op: 'create', rev: 'n', idem: false, params: 'prompt:string!/1500', aberto: true, matriz: 'chat.generate_image', central: true,
    dono: false, papeis: ['owner', 'trusted', 'member'], canais: C.APP, efeitos: ['provedor externo de imagem recebe o texto'], timeout: 65_000,
  }),
  ferr({
    ...AG, id: 'mcp.ponte', desc: 'Ponte MCP do Agent (registerMcpTools): executaria ferramentas de servidores MCP externos. Código morto, sem chamador; fica DESLIGADA.', risco: 6, op: 'execute', rev: 'u', idem: false,
    params: 'argumento:string/500', aberto: true, conf: 'critical', canais: C.PAINEL, ligada: false, efeitos: ['ferramenta de servidor MCP externo'], lacuna: 'registerMcpTools não tem chamador; se for ligada sem matriz, nasce fora do mapa',
  }),
  ferr({ ...AG, id: 'skills.use', desc: 'Segunda chamada de IA, sem ferramentas, com as instruções de uma skill do dono. Só texto.', risco: 1, params: 'skill:string!/60', matriz: 'skills.use', central: false, canais: ['discord', ...C.APP], lacuna: 'o ramo de skills do runAgent não chama gate (só audit)' }),
];
