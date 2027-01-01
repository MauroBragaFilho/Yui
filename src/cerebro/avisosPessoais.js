// AVISOS PESSOAIS NA DM (YUI_DM_ASSUNTO_PESSOAL, padrão off; precisa de YUI_DM_ASSUNTO=ativo): o assunto na DM passa a olhar também a vida do DONO:
//  - dois compromissos no mesmo horário, hoje ou amanhã;
//  - tarefa que vence hoje e continua aberta no meio da tarde;
//  - lembrete que ele já adiou várias vezes.
//
// PRIVACIDADE: a frase é montada AQUI, por código. Título de compromisso, tarefa ou lembrete nunca vai para a IA por este caminho, nem para o log, a auditoria, o estado em disco ou o
// histórico da conversa (lá entra só `historico`, uma frase sem nenhum detalhe). A leitura do Google passa pelo portão de sempre (portao.js).
// SEM PERGUNTA DE SIM OU NÃO: nenhuma frase daqui termina pedindo "sim", para um "sim" solto do dono nunca valer para a coisa errada. Quando há algo a fazer, a frase diz o que escrever.
// COM AÇÃO (YUI_DM_ASSUNTO_AGIR, padrão off): quem chama pede `agir` e o aviso troca de texto: traz o que ela pode fazer e a pergunta, e a proposta aberta fica guardada com o assunto na
// DM até a resposta (src/core/avisos/propostaAberta.js). Quem monta a ação entra por parâmetro (`montarAcao`); sem ação possível, sai a frase de sempre.
// SEM PERGUNTAR (YUI_DM_ASSUNTO_SOZINHA, padrão off): a ação que ela pode fazer sozinha vem também em `sozinha`; quem decide se ele já liberou é o assunto na DM (src/core/avisos/fazerSozinha.js).
// SEM REPETIR: cada aviso tem um id estável (sem o texto), guardado nos usados do assunto. O mesmo conflito nunca volta; as tarefas do dia viram um aviso só;
// o lembrete volta só se for adiado mais algumas vezes. O relatório da manhã (que lista o dia) e o aviso de 15 minutos do Google ficam com eles: aqui só entra o que foge do normal.
// PURO: o relógio, o Google e os lembretes entram por parâmetro. Este módulo nunca importa nada do Discord.
import { partesNoFuso, fusoDoDono } from '../core/fuso.js';
import { dataDeHoje } from '../integrations/google/fuso.js';
import { conflitosDaAgenda, entreAspas, tituloLimpo as titulo } from '../integrations/google/choque.js';
export { conflitosDaAgenda };

/** A partir de que hora (do dono) um aviso pessoal pode sair, e até que hora. Antes das 9h quem fala é o relatório da manhã. */
export const HORA_DE = 9;
export const HORA_ATE = 21;
/** A tarefa do dia só vira aviso se continua aberta a esta hora. */
export const HORA_DAS_TAREFAS = 15;
/** Até esta hora, uma das mensagens do dia fica guardada para um aviso pessoal. */
export const HORA_DA_RESERVA = 18;
export const ADIAMENTOS_PARA_AVISAR = 3;
/** De quanto em quanto tempo o Google é consultado (e depois de uma falha). Antes de avisar, a leitura é refeita se tiver mais de LEITURA_FRESCA_MS. */
export const LEITURA_VALE_MS = 60 * 60_000;
export const ESPERA_DA_FALHA_MS = 30 * 60_000;
export const LEITURA_FRESCA_MS = 2 * 60_000;

export const avisosPessoaisLigados = (env = process.env) => String(env?.YUI_DM_ASSUNTO_PESSOAL ?? 'off').trim().toLowerCase() === 'ativo';

const lista = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} e ${xs[xs.length - 1]}`);

// ───────────────────────────── os três fatos (o choque de horários mora em integrations/google/choque.js) ─────────────────────────────
/** As tarefas que vencem HOJE e continuam abertas depois das 15h: um aviso só por dia, com até três nomes. */
export function tarefasDeHoje({ tarefas = [], agora, fuso }) {
  if (partesNoFuso(agora, fuso).hora < HORA_DAS_TAREFAS) return [];
  const hoje = dataDeHoje(agora, fuso);
  const nomes = (Array.isArray(tarefas) ? tarefas : []).filter((t) => t?.vence === hoje).map((t) => entreAspas(t.titulo, 'uma tarefa sem nome'));
  if (!nomes.length) return [];
  const mostradas = nomes.slice(0, 3);
  const resto = nomes.length - mostradas.length;
  const texto = nomes.length === 1
    ? `A tarefa ${mostradas[0]} vence hoje e continua aberta. Se você já fez, é só marcar como concluída no Google Tarefas.`
    : `Você tem ${nomes.length} tarefas que vencem hoje e continuam abertas: ${resto ? `${mostradas.join(', ')} e mais ${resto}` : lista(mostradas)}. As que você já fez, é só marcar no Google Tarefas.`;
  return [{ id: `p:tarefas:${hoje}`, tipo: 'tarefas', em: agora, texto, historico: 'Avisei o dono de tarefas que vencem hoje e continuam abertas. Os detalhes ficaram só naquela mensagem.' }];
}

/** Lembrete do dono adiado três vezes ou mais (e de novo a cada três). */
export function lembretesAdiados({ lembretes = [] }) {
  return (Array.isArray(lembretes) ? lembretes : [])
    .filter((r) => r && !r.userId && !r.repeat && Number(r.adiamentos) >= ADIAMENTOS_PARA_AVISAR)
    .sort((a, b) => b.adiamentos - a.adiamentos || a.id - b.id)
    .map((r) => ({
      id: `p:lembrete:${r.id}:${Math.floor(r.adiamentos / ADIAMENTOS_PARA_AVISAR)}`, tipo: 'lembrete', em: Date.parse(r.at),
      texto: `Você já adiou o lembrete ${r.id}${titulo(r.text) ? ` (${titulo(r.text)})` : ''} ${r.adiamentos} vezes. Se não precisa mais dele, escreva “cancela o lembrete ${r.id}”. Se for para um dia melhor, “adia o lembrete ${r.id} para segunda às 9h”.`,
      historico: `Avisei o dono de um lembrete que ele adiou várias vezes (o número ${r.id}). Os detalhes ficaram só naquela mensagem.`,
    }));
}

// ───────────────────────────── o leitor ─────────────────────────────
/**
 * @param {{ lerGoogle: (p: { agora: number, comTarefas: boolean }) => Promise<{ fuso: string, eventos: object[]|null, tarefas: object[]|null }|null>,
 *   lerLembretes: () => object[], montarAcao?: (aviso: object, p: { agora: number }) => Promise<{ texto: string, historico: string, guardar: object, sozinha?: object }|null>,
 *   conferirFeito?: (feito: object) => Promise<boolean[]|null>, env?: object }} o
 * @returns {{ proximo: (p: { agora: number, usado: (id: string) => boolean, agir?: boolean }) => Promise<object|null>, reserva: (agora: number) => boolean }}
 */
export function criarAvisosPessoais({ lerGoogle = async () => null, lerLembretes = () => [], montarAcao = null, conferirFeito = async () => null, env = process.env } = {}) {
  let leitura = null; // { em, comTarefas, dados } só em RAM
  let esperarAte = 0;

  const hora = (t) => partesNoFuso(t, fusoDoDono(env)).hora;
  const serveAinda = (t, comTarefas, idade) => Boolean(leitura) && t - leitura.em < idade && t >= leitura.em && (leitura.comTarefas || !comTarefas);

  /** O Google, com a última leitura guardada por uma hora. Falhou = null, sem insistir por meia hora: a rodada só segue sem ele. */
  async function google(t, comTarefas, idade) {
    if (serveAinda(t, comTarefas, idade)) return leitura.dados;
    if (t < esperarAte) return null;
    let dados = null;
    try { dados = await lerGoogle({ agora: t, comTarefas }); } catch { dados = null; }
    if (!dados) { leitura = null; esperarAte = t + ESPERA_DA_FALHA_MS; return null; }
    leitura = { em: t, comTarefas, dados };
    return dados;
  }

  function candidatos(dados, t) {
    const saida = [];
    if (dados) {
      const fuso = dados.fuso || fusoDoDono(env);
      saida.push(...conflitosDaAgenda({ eventos: dados.eventos ?? [], agora: t, fuso }), ...tarefasDeHoje({ tarefas: dados.tarefas ?? [], agora: t, fuso }));
    }
    let lembretes = [];
    try { lembretes = lerLembretes() ?? []; } catch { lembretes = []; } // lembretes ilegíveis não derrubam os outros avisos
    saida.push(...lembretesAdiados({ lembretes }));
    return saida;
  }

  /** O próximo aviso ainda não dado, já conferido com uma leitura nova (o que ele resolveu na última hora não vira aviso); senão null. */
  async function escolher(t, usado) {
    const h = hora(t);
    if (h < HORA_DE || h >= HORA_ATE) return null;
    const comTarefas = h >= HORA_DAS_TAREFAS;
    const primeiro = candidatos(await google(t, comTarefas, LEITURA_VALE_MS), t).find((a) => !usado(a.id)) ?? null;
    if (!primeiro || primeiro.tipo === 'lembrete' || serveAinda(t, comTarefas, LEITURA_FRESCA_MS)) return primeiro;
    const denovo = await google(t, comTarefas, LEITURA_FRESCA_MS);
    return denovo ? candidatos(denovo, t).find((a) => !usado(a.id)) ?? null : null;
  }

  return {
    /** O próximo aviso. Com `agir`, ele traz a proposta (`guardar`) e a pergunta; sem nada a propor (ou com erro), é o aviso de sempre. */
    async proximo({ agora: t, usado, agir = false }) {
      const aviso = await escolher(t, usado);
      if (!aviso || !agir || !montarAcao) return aviso;
      let acao = null;
      try { acao = await montarAcao(aviso, { agora: t }); } catch { acao = null; }
      return acao ? { ...aviso, texto: acao.texto, historico: acao.historico, guardar: acao.guardar, ...(acao.sozinha ? { sozinha: acao.sozinha } : {}) } : aviso;
    },
    /** O que ela começou a fazer sozinha está lá? Uma resposta por item; null = não deu para conferir agora. */
    conferirFeito,
    /** Ainda vale guardar uma das mensagens de hoje para um aviso pessoal? */
    reserva: (t) => hora(t) < HORA_DA_RESERVA,
  };
}
