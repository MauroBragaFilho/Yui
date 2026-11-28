// YUI DESKTOP (prova de conceito): as ferramentas do PI-Desktop (fork "Yui Desktop") que a Yui AUTORIZA antes de o PI executar. Só metadados.
// Quem consulta: src/core/orquestracao/desktopAutorizar.js (POST /v1/desktop/autorizar). A Yui não executa nada disto: decide allow/ask/deny e registra.
// Canal 'desktop', só o dono. Classes (doc 03): leitura = 1; escrita/edição = 3 (pergunta); mcp/plugin e subagente = 4 (pergunta); bash = 6 (o
// autorizador NEGA todo bash que não esteja na lista curta de inspeção, que vira desktop.bash_inspecao, classe 1).
import { ferr } from './_ajuda.js';

const D = { origem: 'desktop', canais: ['desktop'], central: true, dados: 'personal', timeout: 10_000, aberto: true };
const P = 'caminho:string/1000';

export const FERRAMENTAS_DO_DESKTOP = [
  ferr({ ...D, id: 'desktop.read', matriz: 'desktop.read', desc: 'Yui Desktop: leitura de arquivos e buscas (Read, Glob, Grep, ls) dentro de um projeto permitido.', risco: 1, op: 'read', params: P }),
  ferr({ ...D, id: 'desktop.bash_inspecao', matriz: 'desktop.bash_inspecao', desc: 'Yui Desktop: comando de terminal da lista curta de inspeção (git status/diff/log/branch, ls, dir, pwd), sem redirecionamento nem encadeamento.', risco: 1, op: 'read', params: 'comando:string!/300' }),
  ferr({ ...D, id: 'desktop.write', matriz: 'desktop.write', desc: 'Yui Desktop: cria ou sobrescreve um arquivo dentro de um projeto permitido.', risco: 3, op: 'create', rev: 'c', conf: 'ask', params: P, efeitos: ['grava um arquivo no projeto'] }),
  ferr({ ...D, id: 'desktop.edit', matriz: 'desktop.edit', desc: 'Yui Desktop: edita um arquivo dentro de um projeto permitido.', risco: 3, op: 'update', rev: 'c', conf: 'ask', params: P, efeitos: ['altera um arquivo no projeto'] }),
  ferr({ ...D, id: 'desktop.mcp', matriz: 'desktop.mcp', desc: 'Yui Desktop: ferramenta de servidor MCP ou de plugin do PI (risco médio fixo; a anotação do servidor nunca baixa o risco).', risco: 4, op: 'execute', rev: 'u', conf: 'ask', efeitos: ['efeito do servidor MCP ou do plugin'] }),
  ferr({ ...D, id: 'desktop.subagente', matriz: 'desktop.subagente', desc: 'Yui Desktop: subagente do PI (Task e afins); herda os limites da Yui e não cria permissões.', risco: 4, op: 'execute', rev: 'u', conf: 'ask', efeitos: ['inicia um subagente subordinado'] }),
  ferr({ ...D, id: 'desktop.bash', matriz: 'desktop.bash', desc: 'Yui Desktop: comando de terminal fora da lista de inspeção (escrever, instalar, apagar, rodar scripts). Começa negado.', risco: 6, op: 'execute', rev: 'u', conf: 'critical', params: 'comando:string!/2000', efeitos: ['executa um comando no computador'] }),
];
