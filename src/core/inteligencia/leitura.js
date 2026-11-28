// DECISÃO DAS LEITURAS PELO INTERPRETADOR (Fase C, YUI_INTERPRETADOR=ativo; docs/inteligencia/06): contas puras, sem rede, sem IA e sem efeito.
// Só LEITURA (classe 1). Escrita (lembrete.criar, lista.adicionar, memoria.lembrar, plano.pedir), conversa e pesquisa NUNCA são executadas aqui: viram "fluxo-atual".
//
//   confiança >= 0,8 e não ambígua, intenção de leitura  -> executar
//   confiança >= 0,5 (ou ambígua) em intenção de leitura -> perguntar (uma pergunta curta)
//   qualquer outro caso                                   -> fluxo-atual (as pré-rotas por código continuam como reserva)
import { resolverPeriodo } from './periodo.js';

export const INTENCOES_LEITURA = Object.freeze([
  'agenda.consultar', 'agenda.livre', 'tarefas.consultar', 'lembrete.consultar', 'lista.consultar', 'memoria.consultar', 'clima.consultar',
]);
export const LIMIAR_EXECUTAR = 0.8;
export const LIMIAR_PERGUNTAR = 0.5;
// Limiares recomendados pela Liz (B2.9): >= 0,90 executa; 0,80-0,89 pede confirmação; 0,50-0,79 esclarece; < 0,50 fluxo atual.
// Atrás de YUI_INTERPRETADOR_LIMIARES=liz (padrão "v1" = os limiares acima, comportamento de hoje). Só vale com YUI_INTERPRETADOR=ativo.
export const LIMIARES = Object.freeze({
  v1: Object.freeze({ executar: 0.8, confirmar: 0.8, perguntar: 0.5 }),
  liz: Object.freeze({ executar: 0.9, confirmar: 0.8, perguntar: 0.5 }),
});
export function limiaresAtivos(env = process.env) {
  return String(env.YUI_INTERPRETADOR_LIMIARES ?? '').trim().toLowerCase() === 'liz' ? LIMIARES.liz : LIMIARES.v1;
}
export const ACOES = Object.freeze(['executou-leitura', 'perguntou', 'fluxo-atual']);

const FAMILIA = (i) => (i === 'agenda.consultar' || i === 'agenda.livre' ? 'agenda' : i);

export const ehLeitura = (intencao) => INTENCOES_LEITURA.includes(intencao);

/** Valor curto e seguro (uma linha, sem marcas de menção ou de código) vindo de uma entidade. */
export function textoSeguro(v, max = 60) {
  return String(v ?? '').replace(/[\r\n\t]+/g, ' ').replace(/[<>@`*_~|\\[\]{}]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Completa as entidades que faltam com as do assunto em curso (RF-02/RF-10): só dentro da mesma família ("e na quinta?" herda a agenda). */
export function completarComAssunto(resultado, assunto) {
  const ents = { ...(resultado?.entidades ?? {}) };
  if (!assunto?.tipo || !resultado || FAMILIA(assunto.tipo) !== FAMILIA(resultado.intencao)) return ents;
  for (const [k, v] of Object.entries(assunto.entidades ?? {})) if (!(k in ents) || ents[k] === '' || ents[k] == null) ents[k] = v;
  // a entidade nova de DATA substitui a antiga mesmo com outra chave ("e na quinta?" depois de "hoje"): se a mensagem trouxe algum dado de data, o do assunto sai
  const chaveData = /data|periodo|per[ií]odo|quando|dia|semana|hora|turno|parte|mes|mês/i;
  const trouxeData = Object.keys(resultado.entidades ?? {}).some((k) => chaveData.test(k) && resultado.entidades[k] !== '' && resultado.entidades[k] != null);
  if (trouxeData) for (const k of Object.keys(assunto.entidades ?? {})) if (chaveData.test(k) && !(k in (resultado.entidades ?? {}))) delete ents[k];
  return ents;
}

function nomeDaLista(ents) {
  const bruto = ents.lista ?? ents.nome_lista ?? ents.nome ?? ents.item ?? '';
  return textoSeguro(bruto, 60);
}
function cidadeDe(ents) {
  const bruto = ents.cidade ?? ents.local ?? ents.lugar ?? '';
  return textoSeguro(String(bruto).replace(/[^\p{L}\s'-]/gu, ' '), 60);
}

/** A pergunta curta da confiança média (RF-03/RF-04): uma só, objetiva, sobre a leitura. */
export function perguntaDeConfirmacao(intencao, ents, { agora = Date.now(), fuso } = {}) {
  const per = (intencao === 'agenda.consultar' || intencao === 'agenda.livre' || intencao === 'tarefas.consultar') && fuso ? resolverPeriodo(ents, { agora, fuso }) : null;
  const quando = per?.explicito ? ` de ${per.rotulo}` : (intencao === 'agenda.consultar' ? ' de hoje' : '');
  switch (intencao) {
    case 'agenda.consultar': return `Você quer ver a sua agenda${quando}?`;
    case 'agenda.livre': return `Você quer saber os seus horários livres${per?.explicito ? ` em ${per.rotulo}` : ''}?`;
    case 'tarefas.consultar': return `Você quer ver as suas tarefas${per?.explicito ? ` de ${per.rotulo}` : ''}?`;
    case 'lembrete.consultar': return 'Você quer ver os seus lembretes?';
    case 'lista.consultar': { const n = nomeDaLista(ents); return n ? `Você quer ver a sua lista ${n}?` : 'Você quer ver as suas listas?'; }
    case 'memoria.consultar': return 'Você quer ver o que eu lembro sobre você?';
    case 'clima.consultar': { const c = cidadeDe(ents); return c ? `Você quer saber a previsão do tempo em ${c}?` : 'Você quer saber a previsão do tempo?'; }
    default: return null;
  }
}

/**
 * @param {null | { intencao: string, entidades: object, confianca: number, ambigua: boolean }} resultado  a saída validada do interpretador
 * @param {null | { tipo: string, entidades?: object }} assunto  o assunto em curso
 * @returns {{ acao: 'executar'|'perguntar'|'fluxo-atual', motivo: string, intencao: string|null, entidades: object, pergunta?: string }}
 */
export function decidirLeitura(resultado, assunto = null, { agora = Date.now(), fuso, env = process.env } = {}) {
  const L = limiaresAtivos(env);
  const fluxo = (motivo, intencao = null, entidades = {}) => ({ acao: 'fluxo-atual', motivo, intencao, entidades });
  if (!resultado) return fluxo('sem-resultado');
  if (!ehLeitura(resultado.intencao)) return fluxo('nao-e-leitura', resultado.intencao);
  const c = resultado.confianca;
  if (!(c >= L.perguntar)) return fluxo('baixa-confianca', resultado.intencao);
  const entidades = completarComAssunto(resultado, assunto);
  if (c >= L.executar && resultado.ambigua !== true) return { acao: 'executar', motivo: 'confianca-alta', intencao: resultado.intencao, entidades };
  const pergunta = perguntaDeConfirmacao(resultado.intencao, entidades, { agora, fuso });
  // v1: toda a faixa média é "confianca-media". liz: 0,80-0,89 = confirmação; 0,50-0,79 = esclarecimento (mesma pergunta curta, motivo distinto).
  const media = L === LIMIARES.liz ? (c >= L.confirmar ? 'confirmacao' : 'esclarecimento') : 'confianca-media';
  return pergunta ? { acao: 'perguntar', motivo: resultado.ambigua ? 'ambigua' : media, intencao: resultado.intencao, entidades, pergunta } : fluxo('sem-pergunta', resultado.intencao);
}

/** O que o código diz ao Google (agenda/tarefas): o tipo e as entidades; o período é resolvido no fuso do Google dentro da integração. */
export function pedidoDoGoogle(decisao) {
  if (decisao.intencao === 'agenda.consultar') return { tipo: 'agenda', entidades: decisao.entidades, livre: false };
  if (decisao.intencao === 'agenda.livre') return { tipo: 'agenda', entidades: decisao.entidades, livre: true };
  if (decisao.intencao === 'tarefas.consultar') return { tipo: 'tarefas', entidades: decisao.entidades, livre: false };
  return null;
}

/** O texto canônico de "ver a lista" ou "ver as listas" para o MESMO caminho das listas (routeLists). Nome limpo; vazio = todas as listas. */
export function textoDeConsultaDeLista(ents) {
  const n = nomeDaLista(ents);
  return n ? `mostra a lista ${n}` : 'minhas listas';
}

/** O texto canônico de "ver os lembretes" para o MESMO caminho dos lembretes (routeReminders): hoje, amanhã ou todos. */
export function textoDeConsultaDeLembretes(ents, { agora = Date.now(), fuso } = {}) {
  const per = fuso ? resolverPeriodo(ents, { agora, fuso }) : null;
  if (per?.explicito && per.rotulo === 'hoje') return 'meus lembretes de hoje';
  if (per?.explicito && per.rotulo === 'amanhã') return 'meus lembretes de amanhã';
  return 'meus lembretes';
}

/** O texto canônico do clima para o MESMO detector das pré-rotas (detectarPedidoDeClima). */
export function textoDeConsultaDeClima(ents) {
  const c = cidadeDe(ents);
  const q = textoSeguro(ents.quando ?? ents.data ?? ents.periodo ?? '', 20);
  const quando = /^(?:hoje|amanh[ãa]|agora)$/i.test(q) ? ` ${q}` : '';
  return `como está o clima${c ? ` em ${c}` : ''}${quando}?`;
}
