// FASE E: ADAPTADOR plano (src/core/planos, YUI_PLANOS) -> objetivo. Só converte o formato; NÃO migra dados e NÃO muda o fluxo dos planos.
// Nada em produção chama isto com a chave YUI_TAREFAS desligada (nem com ela ligada, por enquanto: a migração é uma decisão do dono).
// O escopo do objetivo é exatamente o conjunto de ferramentas dos passos do plano (todas de leitura, classe 1); um plano não aprovado vira
// objetivo "aguardando aprovação" (precisa do "aprova objetivo N"), um aprovado já nasce pronto para retomar do primeiro passo não feito.
import { ESTADOS as E } from './store.js';

const ESTADOS_ENCERRADOS = new Set(['concluido', 'recusado', 'expirado', 'cancelado', 'falhou', 'apagado']);

/** @returns {null | object} a especificação para store.criarObjetivo, ou null se o plano já acabou ou é inválido. */
export function planoParaObjetivo(plano, { titulo = null } = {}) {
  if (!plano || typeof plano.id !== 'string' || !Array.isArray(plano.passos) || plano.passos.length === 0) return null;
  if (ESTADOS_ENCERRADOS.has(String(plano.estado))) return null;
  const passos = plano.passos.filter((s) => s && typeof s.ferramenta === 'string').map((s) => ({ toolId: s.ferramenta, params: s.args ?? {} }));
  if (passos.length !== plano.passos.length) return null;
  const aprovado = ['aprovado', 'executando'].includes(String(plano.estado));
  return {
    titulo: titulo ?? `Plano ${plano.id}`,
    dono: String(plano.userId),
    escopo: [...new Set(passos.map((p) => p.toolId))],
    canal: 'discord', tipoCanal: 'dm', origem: 'plano', ref: plano.id,
    estado: E.AGUARDANDO_APROVACAO,
    aprovado,
    feitos: plano.passos.map((s, i) => (s.estado === 'feito' ? i + 1 : null)).filter(Boolean),
    tarefas: [{ titulo: titulo ?? `Plano ${plano.id}`, passos }],
  };
}
