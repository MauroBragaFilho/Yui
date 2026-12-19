// AVISOS PESSOAIS NA DM (YUI_DM_ASSUNTO_PESSOAL, padrão off; precisa de YUI_DM_ASSUNTO=ativo): o assunto na DM passa a olhar também a vida do DONO:
//  - dois compromissos no mesmo horário, hoje ou amanhã;
//  - tarefa que vence hoje e continua aberta no meio da tarde;
//  - lembrete que ele já adiou várias vezes.
//
// PRIVACIDADE: a frase é montada AQUI, por código. Título de compromisso, tarefa ou lembrete nunca vai para a IA por este caminho, nem para o log, a auditoria, o estado em disco ou o
// histórico da conversa (lá entra só `historico`, uma frase sem nenhum detalhe). A leitura do Google passa pelo portão de sempre (portao.js).
// SEM PERGUNTA DE SIM OU NÃO: nenhuma frase daqui termina pedindo "sim", para um "sim" solto do dono nunca valer para a coisa errada. Quando há algo a fazer, a frase diz o que escrever.
// SEM REPETIR: cada aviso tem um id estável (sem o texto), guardado nos usados do assunto. O mesmo conflito nunca volta; as tarefas do dia viram um aviso só;
// o lembrete volta só se for adiado mais algumas vezes. O relatório da manhã (que lista o dia) e o aviso de 15 minutos do Google ficam com eles: aqui só entra o que foge do normal.
// PURO: o relógio, o Google e os lembretes entram por parâmetro. Este módulo nunca importa nada do Discord.
import crypto from 'node:crypto';
import { partesNoFuso, fusoDoDono } from '../core/fuso.js';
import { limparDeTerceiros } from '../core/presencaViva/texto.js';
import { dataDeHoje, formatarHora, inicioDoDia, somarDias } from '../integrations/google/fuso.js';

/** A partir de que hora (do dono) um aviso pessoal pode sair, e até que hora. Antes das 9h quem fala é o relatório da manhã. */
export const HORA_DE = 9;
export const HORA_ATE = 21;
/** A tarefa do dia só vira aviso se continua aberta a esta hora. */
export const HORA_DAS_TAREFAS = 15;
/** Até esta hora, uma das mensagens do dia fica guardada para um aviso pessoal. */
export const HORA_DA_RESERVA = 18;
/** O conflito precisa estar a pelo menos isto de distância: mais perto, o aviso de 15 minutos do Google já resolve. */
export const ANTECEDENCIA_MS = 45 * 60_000;
export const SOBREPOSICAO_MINIMA_MS = 5 * 60_000;
/** Compromisso deste tamanho que contém o outro inteiro é um bloco do dia ("trabalho, 8h às 18h"), não um conflito. */
export const BLOCO_DO_DIA_MS = 4 * 3_600_000;
export const ADIAMENTOS_PARA_AVISAR = 3;
/** De quanto em quanto tempo o Google é consultado (e depois de uma falha). Antes de avisar, a leitura é refeita se tiver mais de LEITURA_FRESCA_MS. */
export const LEITURA_VALE_MS = 60 * 60_000;
export const ESPERA_DA_FALHA_MS = 30 * 60_000;
export const LEITURA_FRESCA_MS = 2 * 60_000;
const TITULO_MAX = 60;

export const avisosPessoaisLigados = (env = process.env) => String(env?.YUI_DM_ASSUNTO_PESSOAL ?? 'off').trim().toLowerCase() === 'ativo';

const resumo = (...partes) => crypto.createHash('sha256').update(JSON.stringify(partes)).digest('hex').slice(0, 20);
const titulo = (t) => limparDeTerceiros(t, TITULO_MAX).replace(/[*_~]/g, ' ').replace(/\s+/g, ' ').trim();
const entreAspas = (t, semNome) => { const x = titulo(t); return x ? `“${x}”` : semNome; };
const lista = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} e ${xs[xs.length - 1]}`);
const chave = (t) => titulo(t).toLowerCase();

// ───────────────────────────── os três fatos ─────────────────────────────
/** Dois compromissos com hora marcada que se cruzam, hoje ou amanhã. Devolve os avisos, do mais próximo ao mais distante. */
export function conflitosDaAgenda({ eventos = [], agora, fuso }) {
  const comHora = (Array.isArray(eventos) ? eventos : [])
    .filter((e) => e && !e.diaInteiro && e.fim && !e.livre && !e.semResposta)
    .map((e) => ({ titulo: e.titulo, serie: e.serie === true, ini: Date.parse(e.inicio), fim: Date.parse(e.fim) }))
    .filter((e) => Number.isFinite(e.ini) && Number.isFinite(e.fim) && e.fim > e.ini)
    .sort((a, b) => a.ini - b.ini || a.fim - b.fim);
  const bloco = (a, b) => a.fim - a.ini >= BLOCO_DO_DIA_MS && a.ini <= b.ini && a.fim >= b.fim;
  const p = partesNoFuso(agora, fuso);
  const viraODia = (n) => { const d = somarDias({ ano: p.ano, mes: p.mes, dia: p.dia }, n); return inicioDoDia(d.ano, d.mes, d.dia, fuso).getTime(); };
  const amanhaDe = viraODia(1);
  const amanhaAte = viraODia(2);
  const saida = [];
  for (let i = 0; i < comHora.length; i += 1) {
    for (let j = i + 1; j < comHora.length; j += 1) {
      const a = comHora[i]; const b = comHora[j];
      if (b.ini >= a.fim) break; // em ordem de início: daqui para a frente ninguém mais cruza com `a`
      const cruza = Math.min(a.fim, b.fim) - b.ini;
      if (cruza < SOBREPOSICAO_MINIMA_MS || b.ini < agora + ANTECEDENCIA_MS || b.ini >= amanhaAte) continue;
      if (bloco(a, b) || bloco(b, a)) continue;
      if (a.ini === b.ini && chave(a.titulo) === chave(b.titulo)) continue; // o mesmo compromisso duas vezes na agenda
      const dia = b.ini >= amanhaDe ? 'amanhã' : 'hoje';
      const A = entreAspas(a.titulo, 'um compromisso'); const B = entreAspas(b.titulo, 'outro compromisso');
      const texto = a.ini === b.ini
        ? `Olhei sua agenda e ${dia} tem dois compromissos às ${formatarHora(a.ini, fuso)}: ${A} e ${B}. Se não der para fazer os dois, vale mudar um deles.`
        : `Olhei sua agenda e ${dia} dois compromissos se cruzam: ${A}, das ${formatarHora(a.ini, fuso)} às ${formatarHora(a.fim, fuso)}, e ${B}, que começa às ${formatarHora(b.ini, fuso)}. Se não der para fazer os dois, vale mudar um deles.`;
      // dois compromissos que se repetem e sempre se cruzam: o dono já sabe, então a data fica fora do id e o aviso vem uma vez só
      const quando = a.serie && b.serie ? [a, b].flatMap((e) => [partesNoFuso(e.ini, fuso).semana, formatarHora(e.ini, fuso)]) : [a.ini, a.fim, b.ini, b.fim];
      saida.push({ id: `p:conflito:${resumo(quando, chave(a.titulo), chave(b.titulo))}`, tipo: 'conflito', em: b.ini, texto, historico: `Avisei o dono de um choque de horários na agenda dele (${dia}). Os detalhes ficaram só naquela mensagem.` });
    }
  }
  return saida.sort((x, y) => x.em - y.em);
}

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
 *   lerLembretes: () => object[], env?: object }} o
 * @returns {{ proximo: (p: { agora: number, usado: (id: string) => boolean }) => Promise<object|null>, reserva: (agora: number) => boolean }}
 */
export function criarAvisosPessoais({ lerGoogle = async () => null, lerLembretes = () => [], env = process.env } = {}) {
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

  return {
    /** O próximo aviso ainda não dado, já conferido com uma leitura nova (o que ele resolveu na última hora não vira aviso); senão null. */
    async proximo({ agora: t, usado }) {
      const h = hora(t);
      if (h < HORA_DE || h >= HORA_ATE) return null;
      const comTarefas = h >= HORA_DAS_TAREFAS;
      const primeiro = candidatos(await google(t, comTarefas, LEITURA_VALE_MS), t).find((a) => !usado(a.id)) ?? null;
      if (!primeiro || primeiro.tipo === 'lembrete' || serveAinda(t, comTarefas, LEITURA_FRESCA_MS)) return primeiro;
      const denovo = await google(t, comTarefas, LEITURA_FRESCA_MS);
      return denovo ? candidatos(denovo, t).find((a) => !usado(a.id)) ?? null : null;
    },
    /** Ainda vale guardar uma das mensagens de hoje para um aviso pessoal? */
    reserva: (t) => hora(t) < HORA_DA_RESERVA,
  };
}
