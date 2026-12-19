// O que a resposta de "apagar tudo" precisa dizer sobre as cópias de segurança: elas são cifradas, mas guardam o que existia antes do pedido. Num lugar só, para o comando, a conversa e o
// cérebro dizerem o mesmo. Limpar as antigas: `node scripts/backup-offsite.mjs --limpar-historico` (docs/content_pt/OPERACAO.md).
export const NOTA_DAS_COPIAS = '\n-# As cópias de segurança antigas (cifradas, só o dono da Yui tem a chave) ainda guardam o que existia antes; elas saem conforme as cópias antigas são limpas.';
