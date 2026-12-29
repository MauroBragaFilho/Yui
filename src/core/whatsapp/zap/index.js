/**
 * A entrada do programa do WhatsApp (o supervisor abre com a chave YUI_WHATSAPP ligada). Nesta etapa nada conecta: a ligação é
 * `semLigacao()`. Não carrega o .env nem o resto da Yui: o ambiente vem pronto, e reduzido, de quem abriu.
 */
import path from 'node:path';
import { semLigacao } from './ligacao.js';
import { rodarPrograma } from './processo.js';

const nivel = String(process.env.YUI_WHATSAPP ?? '').trim().toLowerCase();
const pessoal = String(process.env.YUI_EDICAO ?? '').trim().toLowerCase() === 'pessoal';
if (pessoal || (nivel !== 'leitura' && nivel !== 'ativo')) process.exit(0);

const raiz = path.resolve(import.meta.dirname, '..', '..', '..', '..');
rodarPrograma({
  pasta: path.join(raiz, 'secrets', 'whatsapp'),
  arquivoDoRegistro: path.join(raiz, 'logs', 'zap.log'),
  ligacao: semLigacao(),
});
