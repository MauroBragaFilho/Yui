// YUI_SEM_CODIGO (28/12/2026, pedido do Braga): corta o "sim CÓDIGO" do trabalho do dono. Fica só no .env (não aparece no painel) e é lida a cada uso.
//   off (PADRÃO; qualquer outro valor também) = tudo como antes.
//   ativo = a guarda do Yui Desktop não pede mais aprovação, criar e concluir no Google roda direto, e cancelar evento ou apagar tarefa pela DM pede só "sim", na mesma conversa.
//           Continua pedindo o código o que não tem volta: formatar disco, mexer com pagamento e apagar uma pasta ampla (unidade inteira, pasta pessoal).
//   total = nem esses três pedem código. Apagar uma pasta que CONTÉM a Yui, o app ou a pasta pessoal passa a ser negado, porque ninguém mais confirmaria.
// Não muda: o que já é negado de forma fixa (senhas, .env, sistema, pasta da Yui, app, rede da casa, API de segurança), o login de aparelho novo,
// o acesso público e a confirmação que o dono marca em cada modo de trabalho.
const NIVEIS = new Set(['ativo', 'total']);
export function nivelSemCodigo(env = process.env) {
  const v = String(env?.YUI_SEM_CODIGO ?? 'off').trim().toLowerCase();
  return NIVEIS.has(v) ? v : 'off';
}
export const semCodigoLigado = (env = process.env) => nivelSemCodigo(env) !== 'off';
