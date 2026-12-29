/**
 * A entrada do programa do WhatsApp (o supervisor abre com a chave YUI_WHATSAPP ligada). Sem sessão salva nada conecta e a
 * biblioteca nem é carregada. Não carrega o .env nem o resto da Yui: o ambiente vem pronto, e reduzido, de quem abriu.
 */
import path from 'node:path';
import { criarChaveiro } from './chave.js';
import { criarConexao } from './conexao.js';
import { rodarPrograma } from './processo.js';
import { criarRegistro } from './registro.js';
import { NOME_DA_CHAVE_DA_SESSAO } from './sessao.js';

const nivel = String(process.env.YUI_WHATSAPP ?? '').trim().toLowerCase();
const pessoal = String(process.env.YUI_EDICAO ?? '').trim().toLowerCase() === 'pessoal';
if (pessoal || (nivel !== 'leitura' && nivel !== 'ativo')) process.exit(0);

const raiz = path.resolve(import.meta.dirname, '..', '..', '..', '..');
const pasta = path.join(raiz, 'secrets', 'whatsapp');
const arquivoDoRegistro = path.join(raiz, 'logs', 'zap.log');
rodarPrograma({
  pasta,
  arquivoDoRegistro,
  ligacao: criarConexao({
    pasta,
    podeEnviar: nivel === 'ativo',
    registro: criarRegistro({ arquivo: arquivoDoRegistro }),
    chaveiro: criarChaveiro({ arquivo: path.join(pasta, NOME_DA_CHAVE_DA_SESSAO) }), // chave própria: apagar as mensagens não desfaz o pareamento
  }),
});
