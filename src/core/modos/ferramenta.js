// MODOS DE TRABALHO: a ferramenta da IA (yui_modo_trabalho), usada só quando a pré-rota por código não decide.
// A IA escolhe um id entre os modos JÁ DECLARADOS (enum montado na hora). Nunca escreve caminho, comando nem argumento.
import { modosLigado, modosDoDesktop } from './servico.js';

/** @returns {object[]} as definições (formato de src/core/desktop/ferramentasServidor.js) */
export function definicoesDoModos({ env = process.env, deps = {} } = {}) {
  const servico = () => deps.modos ?? modosDoDesktop();
  return [{
    id: 'modo_trabalho',
    descricao: 'Ativa um MODO DE TRABALHO já cadastrado pelo dono (um conjunto de apps, sites e volume que o Yui Desktop do PC dele abre). Só escolha o "modo" da lista; nunca invente modo, caminho nem comando. Use só quando o dono pedir para entrar ou ativar um modo. Se o modo pedir confirmação, avise que a aprovação vem pela DM ("sim CÓDIGO").',
    props: { modo: { type: 'string', maxLength: 32, description: 'o id do modo' }, maquina: { type: 'string', maxLength: 32, description: 'nome do PC, só se o dono disse qual' } },
    required: ['modo'],
    acao: 'desktop.resumo', legado: 'allow', escreve: true,
    disponivel: () => { try { return modosLigado(env) && servico().idsDeclarados().length > 0; } catch { return false; } },
    /** O esquema que vai ao modelo: "modo" vira um enum com os ids declarados agora (e "maquina", com os nomes dos PCs). */
    propsDinamicas: () => {
      const s = servico();
      const maquinas = s.maquinasDeclaradas();
      return { modo: { type: 'string', enum: s.idsDeclarados(), description: 'o id do modo' }, ...(maquinas.length > 1 ? { maquina: { type: 'string', enum: maquinas, description: 'nome do PC, só se o dono disse qual' } } : {}) };
    },
    async executar({ modo, maquina }, ctx) {
      const r = servico().pedirPelaFerramenta({ ctx, modo, maquina });
      return String(r.text ?? 'Pronto.');
    },
  }];
}
