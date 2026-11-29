// A CAMADA OBRIGATÓRIA da live dos amigos (docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA1.md §5). PURA e determinística.
//
// Roda no serviço (no cérebro, ou no processo único) ANTES do motor de políticas, em toda operação, e não depende do modo do motor
// (observe, enforce ou off): o motor só pode deixar a decisão mais restritiva, nunca transformar uma negação desta camada em autorização.
// O interruptor geral (YUI_LIVE_AMIGOS) é conferido CONFORME A AÇÃO: desligado, ele nega autorizar, mas nunca impede listar, revogar ou apagar.
import { RE_CANAL_ID, RE_CODIGO, RE_DISCORD_ID } from './frases.js';
import { consentimentoVigente, perfilValido } from './perfil.js';

export const ACOES = Object.freeze({
  listar: 'live_amigos.listar',
  autorizar: 'live_amigos.autorizar',
  revogar: 'live_amigos.revogar',
  apagar_meus_dados: 'live_amigos.apagar_meus_dados',
  // Etapa 2: consentimento e perfil. Todas só do PRÓPRIO amigo, sobre o PRÓPRIO vínculo.
  consentir: 'live_amigos.consentir',
  retirar_consentimento: 'live_amigos.retirar_consentimento',
  ver_perfil: 'live_amigos.ver_perfil',
  mudar_perfil: 'live_amigos.mudar_perfil',
  // Revisão da Liz: direitos do titular (acesso e informação, do PRÓPRIO vínculo) e o PORTÃO do processamento (só a camada decide; o motor não entra, para não gravar uma linha por mensagem).
  acessar_dados: 'live_amigos.acessar_dados',
  informar: 'live_amigos.informar',
  processar: 'live_amigos.processar',
});

export const MOTIVOS = Object.freeze(['nao-e-o-dono', 'sem-vinculo', 'vinculo-de-outro', 'ja-vinculado', 'desligado', 'formato-invalido', 'acao-desconhecida', 'limite', 'indisponivel',
  'sem-consentimento', 'ja-consentiu', 'politica-nao-publicada', 'perfil-invalido', 'politica-indisponivel', 'canal-diferente']);

/**
 * O vínculo tem um aceite que VALE AGORA (versão e provedor do texto atual, data válida, dentro da validade) e NÃO está suspenso? Condição dinâmica:
 * quem chama confere no momento de cada decisão, com o relógio de agora. Qualquer forma torta, ausente, antiga ou vencida vale como "não consentiu".
 */
export function consentimentoVale(v, politica, agora = Date.now()) {
  return consentimentoDetalhe(v, politica, agora).ok;
}
/** O mesmo, com o código curto do motivo (para a auditoria): sem-aceite, versao-antiga, provedor-mudou, data-invalida, vencido, suspenso, sem-politica. */
export function consentimentoDetalhe(v, politica, agora = Date.now()) {
  if (!politica) return { ok: false, motivo: 'sem-politica' };
  if (v?.estado === 'suspenso') return { ok: false, motivo: 'suspenso' };
  return consentimentoVigente(v?.consentimento, politica, agora);
}

/** Estados em que um vínculo ainda "ocupa" a pessoa e o canal (unicidade) e ainda existe no arquivo. */
const OCUPA = new Set(['ativo', 'suspenso', 'encerrando']);

/** O vínculo ATIVO de quem pede (e só dele), fora de qualquer encerramento em andamento. */
const proprio = (lista, userId, bloqueados, { suspenso = true } = {}) => {
  const v = lista.find((x) => x.discordId === String(userId));
  return v && (v.estado === 'ativo' || (suspenso && v.estado === 'suspenso')) && !bloqueados.has(v.codigo) ? v : null;
};
const nega = (motivo) => ({ ok: false, motivo });
const OK = Object.freeze({ ok: true, motivo: null });

/**
 * @param {string} acao uma das chaves de ACOES (listar, autorizar, revogar, apagar_meus_dados)
 * @param {{ ehDono: boolean, userId: string, alvo?: { discordId?: string, canalId?: string, codigo?: string }, vinculos: Array<object>, interruptor: boolean, bloqueados?: Set<string> }} c
 * @returns {{ ok: boolean, motivo: string|null }}
 */
export function conferirLiveAmigos(acao, { ehDono = false, userId = '', alvo = {}, vinculos = [], interruptor = false, bloqueados = new Set(), politica = null, agora = Date.now() } = {}) {
  const lista = Array.isArray(vinculos) ? vinculos : [];
  switch (acao) {
    case 'listar':
      return ehDono ? OK : nega('nao-e-o-dono');
    case 'autorizar': {
      if (!ehDono) return nega('nao-e-o-dono');
      if (!interruptor) return nega('desligado');
      if (!RE_DISCORD_ID.test(String(alvo?.discordId ?? '')) || !RE_CANAL_ID.test(String(alvo?.canalId ?? ''))) return nega('formato-invalido');
      const ocupado = lista.some((v) => OCUPA.has(v.estado) && (v.discordId === alvo.discordId || v.canalId === alvo.canalId));
      return ocupado ? nega('ja-vinculado') : OK;
    }
    case 'revogar': {
      if (!ehDono) return nega('nao-e-o-dono');
      const codigo = String(alvo?.codigo ?? '');
      if (!RE_CODIGO.test(codigo)) return nega('formato-invalido');
      const v = lista.find((x) => x.codigo === codigo);
      if (!v || !['ativo', 'suspenso'].includes(v.estado) || bloqueados.has(codigo)) return nega('sem-vinculo');
      return OK;
    }
    case 'apagar_meus_dados': {
      // Só sobre o PRÓPRIO vínculo: o alvo é sempre quem pede, nunca um ID vindo do texto.
      const v = proprio(lista, userId, bloqueados);
      if (!v) return nega('sem-vinculo');
      if (alvo?.codigo && alvo.codigo !== v.codigo) return nega('vinculo-de-outro');
      return OK;
    }
    // ── Etapa 2: nenhuma destas vale para o dono "em nome" de um amigo. O alvo é SEMPRE quem pede (userId), nunca um ID vindo do texto. ──
    case 'consentir': {
      const v = proprio(lista, userId, bloqueados);
      if (!v) return nega('sem-vinculo');
      if (!interruptor) return nega('desligado');
      if (!politica) return nega('politica-nao-publicada'); // sem a política publicada, o consentimento não vai para ninguém
      if (alvo?.codigo && alvo.codigo !== v.codigo) return nega('vinculo-de-outro');
      return consentimentoVale(v, politica, agora) ? nega('ja-consentiu') : OK;
    }
    case 'retirar_consentimento': {
      // Como revogar e apagar: o interruptor e a política NUNCA impedem de tirar um consentimento.
      const v = proprio(lista, userId, bloqueados);
      if (!v) return nega('sem-vinculo');
      if (alvo?.codigo && alvo.codigo !== v.codigo) return nega('vinculo-de-outro');
      return v.consentimento && v.estado === 'ativo' ? OK : nega('sem-consentimento');
    }
    case 'ver_perfil':
    case 'mudar_perfil': {
      const v = proprio(lista, userId, bloqueados);
      if (!v) return nega('sem-vinculo');
      if (!interruptor) return nega('desligado');
      if (!politica) return nega('politica-nao-publicada');
      if (alvo?.codigo && alvo.codigo !== v.codigo) return nega('vinculo-de-outro');
      const dc = consentimentoDetalhe(v, politica, agora);
      if (!dc.ok) return { ...nega('sem-consentimento'), detalhe: dc.motivo };
      if (acao === 'mudar_perfil' && !perfilValido(alvo?.perfil)) return nega('perfil-invalido');
      return OK;
    }
    // ── Direitos do titular: ver o que está guardado e ler como os dados são tratados. Sempre do PRÓPRIO vínculo; o interruptor nunca impede o acesso. ──
    case 'acessar_dados': {
      const v = proprio(lista, userId, bloqueados);
      if (!v) return nega('sem-vinculo');
      if (alvo?.codigo && alvo.codigo !== v.codigo) return nega('vinculo-de-outro');
      return OK;
    }
    case 'informar': {
      const v = proprio(lista, userId, bloqueados);
      if (!v) return nega('sem-vinculo');
      if (!politica) return nega('politica-nao-publicada');
      return OK;
    }
    // ── O PORTÃO DO PROCESSAMENTO (revisão da Liz): nada do chat sai para o provedor de IA sem passar aqui, NA HORA de cada processamento. ──
    case 'processar': {
      if (!interruptor) return nega('desligado');
      if (!politica) return nega('politica-nao-publicada'); // inclui "provedor não informado"
      const v = lista.find((x) => x.codigo === String(alvo?.codigo ?? ''));
      if (!v || !['ativo', 'suspenso'].includes(v.estado) || bloqueados.has(v.codigo)) return nega('sem-vinculo'); // "encerrando" e revogado não existem mais
      if (alvo?.canalId !== v.canalId) return nega('canal-diferente');
      const dc = consentimentoDetalhe(v, politica, agora);
      return dc.ok ? OK : { ...nega('sem-consentimento'), detalhe: dc.motivo };
    }
    default:
      return nega('acao-desconhecida');
  }
}
