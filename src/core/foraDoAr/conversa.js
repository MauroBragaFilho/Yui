// FORA DO AR, a conversa: "você ficou fora do ar hoje?", "quando você caiu?", "por que você desligou?", "há quanto tempo você está no ar?". Quem responde é o CÓDIGO, com o que o
// serviço anotou (servico.js): o modelo não sabe quando a própria Yui esteve desligada, e chutaria. Só o dono, só com YUI_FORA_DO_AR=ativo e só a frase inteira: "você desligou a
// luz?" ou "caiu a internet" seguem para a conversa. Só lê o arquivo, então vale em qualquer processo.
import { fusoDoDono, inicioDoDia, partesNoFuso, somarDias } from '../fuso.js';
import { duracao, foraDoArLigado, HORA, horaCurta, lerForaDoAr, nomeDoDia, porque, quandoFoi } from './servico.js';

const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const EU = '(?:voce|vc|a yui|tu)';
const FORA = '(?:fora do ar|offline|off|desligada|caida|sem sinal)';
const SUMIU = '(?:caiu|saiu do ar|desligou|reiniciou|(?:ficou|esteve|estava|tava) (?:fora|' + FORA.slice(3) + ')';
const PARTE = '(?:noite|madrugada|manha|tarde)';
const DIA = `(?:(?:(?:hoje|ontem) )?(?:de|a|na|pela|durante a|n?ess[ae]|n?est[ae]) (?:ultima )?${PARTE}|(?:hoje|ontem)(?: (?:mais )?cedo)?|agora(?: ha)?(?: pouco)?|mais cedo|recentemente|alguma vez|outra vez|de ?novo|novamente`
  + '|(?:n?ess[ae]s?|n?est[ae]s?|n?os) (?:ultim[ao]s )?(?:semana|dias))';
const QUANDO = `(?: ${DIA}){0,2}`;
const NO_AR = '(?:no ar|ligada|de pe|online|acordada|rodando)';

const PERGUNTAS_FORA = [
  new RegExp(`^(?:${DIA} )?${EU} (?:chegou a )?${SUMIU}${QUANDO}$`),
  new RegExp(`^(?:${DIA} )?(?:ficou|esteve|estava|tava) ${FORA}${QUANDO}$`),
  new RegExp(`^${EU} (?:ficou|esteve|passou) (?:quanto|muito|algum) tempo (?:fora|${FORA})${QUANDO}$`),
  new RegExp(`^(?:por |durante )?quanto tempo (?:que )?(?:${EU} )?(?:ficou|esteve|passou) (?:fora|${FORA})${QUANDO}$`),
  new RegExp(`^(?:por ?que|pq|porque) (?:que |foi que )?(?:${EU} )?${SUMIU}${QUANDO}$`),
  new RegExp(`^(?:quando|que horas|a que horas) (?:foi )?(?:que )?(?:a ultima vez que )?(?:${EU} )?${SUMIU}${QUANDO}(?: pela ultima vez)?$`),
  new RegExp(`^qual foi a ultima vez que ${EU} ${SUMIU}$`),
  new RegExp(`^quantas vezes ${EU} ${SUMIU}${QUANDO}$`),
];
const PERGUNTAS_NO_AR = [
  new RegExp(`^(?:ha|faz|a|tem|desde) (?:quanto tempo|quando) (?:que )?(?:${EU} )?(?:esta|ta) ${NO_AR}$`),
  new RegExp(`^quanto tempo (?:faz que |tem que |que )?${EU} (?:esta|ta) ${NO_AR}$`),
  new RegExp(`^${EU} (?:esta|ta) ${NO_AR} (?:ha|faz|a|tem|desde) (?:quanto tempo|quando)$`),
];

const SUJEITO = new RegExp(`\\b${EU}\\b`);

/** De que dia, ou de que parte dele, a pergunta fala. */
function diaDaPergunta(t) {
  const ontem = /\bontem\b/.test(t);
  if (/\bmadrugada\b/.test(t)) return ontem ? 'ontem-madrugada' : 'madrugada';
  if (/\bnoite\b/.test(t)) return ontem ? 'ontem-noite' : 'noite';
  if (ontem) return 'ontem';
  return /\b(?:hoje|agora|cedo|manha|tarde)\b/.test(t) ? 'hoje' : null;
}

/**
 * Sem dizer de quem fala ("por que caiu?", "ficou fora do ar hoje?") a pergunta pode ser sobre o site ou a internet: só vale com "você" ou chamando a Yui pelo nome.
 * @returns {{ tipo: 'fora' | 'no-ar', dia: 'hoje' | 'ontem' | 'noite' | 'ontem-noite' | 'madrugada' | 'ontem-madrugada' | null } | null}
 */
export function pedeForaDoAr(texto) {
  let t = semAcento(texto).replace(/[?!.,;:"']+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t || t.length > 120) return null;
  const chamou = /^(?:(?:oi+|ola|ei|bom dia|boa tarde|boa noite) )?yui\b|\byui$/.test(t);
  for (let i = 0; i < 3; i += 1) t = t.replace(/^(?:yui|alice|oi+|ola|opa|e ai|bom dia|boa tarde|boa noite|por favor|pf|entao|ei|me (?:diz|fala|conta)(?: uma coisa)?|(?:voce |vc )?sabe (?:me )?dizer(?: se)?|(?:e )?verdade que) /, '');
  t = t.replace(/ (?:por favor|pf|yui|hein|ne|em)$/, '').trim();
  if (!chamou && !SUJEITO.test(t)) return null;
  if (PERGUNTAS_NO_AR.some((re) => re.test(t))) return { tipo: 'no-ar', dia: null };
  return PERGUNTAS_FORA.some((re) => re.test(t)) ? { tipo: 'fora', dia: diaDaPergunta(t) } : null;
}

/** A noite acaba aqui: o que começou depois já é da manhã. */
const AMANHECE = 6 * HORA;

/** De quando até quando a pergunta fala, e como dizer isso. Sem dia, os últimos sete. */
function janela(dia, agora, fuso) {
  const hoje = partesNoFuso(agora, fuso);
  const inicio = (n) => { const d = somarDias(hoje, n); return inicioDoDia(d.ano, d.mes, d.dia, fuso).getTime(); };
  if (dia === 'hoje') return { de: inicio(0), ate: agora, nome: 'Hoje' };
  if (dia === 'ontem') return { de: inicio(-1), ate: inicio(0), nome: 'Ontem' };
  if (dia === 'madrugada') return { de: inicio(0), ate: Math.min(agora, inicio(0) + AMANHECE), nome: 'Nessa madrugada' };
  if (dia === 'ontem-madrugada') return { de: inicio(-1), ate: inicio(-1) + AMANHECE, nome: 'Ontem de madrugada' };
  // "essa noite", dito de noite, é a que está correndo; dito de manhã, a que passou
  if (dia === 'noite' && hoje.hora >= 18) return { de: inicio(0) + 18 * HORA, ate: agora, nome: 'Essa noite' };
  if (dia) return { de: inicio(0) - 6 * HORA, ate: Math.min(agora, inicio(0) + AMANHECE), nome: dia === 'noite' ? 'Essa noite' : 'Ontem à noite' };
  return { de: agora - 7 * 24 * HORA, ate: agora, nome: 'Nos últimos sete dias' };
}

const frase = (p, agora, fuso) => `${quandoFoi(p, agora, fuso)}. Motivo: ${porque(p.motivo)}.`;
const maiuscula = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** A resposta, a partir do que foi anotado. Pura. */
export function respostaForaDoAr({ tipo, dia }, estado, { agora, fuso }) {
  if (!estado.desde) return 'Ainda não sei dizer: comecei a anotar isso agora há pouco.';
  const ultimo = estado.periodos.at(-1);
  if (tipo === 'no-ar') {
    const antes = ultimo ? ` O último tempo fora foi ${frase(ultimo, agora, fuso)}` : '';
    return `Estou no ar desde as ${horaCurta(estado.voltou, fuso)} de ${nomeDoDia(estado.voltou, agora, fuso)} (${duracao(agora - estado.voltou)}).${antes}`;
  }
  const j = janela(dia, agora, fuso);
  const nela = estado.periodos.filter((p) => p.ate > j.de && p.de < j.ate);
  const curtos = estado.curtos.filter((t) => t > j.de && t <= j.ate).length;
  const reinicios = curtos ? `${curtos} reinício${curtos > 1 ? 's' : ''} rápido${curtos > 1 ? 's' : ''}, de menos de dois minutos` : '';
  if (nela.length) {
    const mostrar = nela.slice(-4);
    const cabeca = nela.length === 1 ? `${j.nome} fiquei fora uma vez: ${frase(mostrar[0], agora, fuso)}` : [`${j.nome} fiquei fora ${nela.length} vezes${nela.length > 4 ? '. As últimas' : ''}:`, ...mostrar.map((p) => `- ${maiuscula(frase(p, agora, fuso))}`)].join('\n');
    return reinicios ? `${cabeca}${nela.length === 1 ? ' ' : '\n'}Fora isso, ${reinicios}.` : cabeca;
  }
  const desdeDepois = estado.desde > j.de ? ` Anoto isso desde as ${horaCurta(estado.desde, fuso)} de ${nomeDoDia(estado.desde, agora, fuso)}.` : '';
  const anterior = ultimo ? ` A última vez foi ${frase(ultimo, agora, fuso)}` : '';
  return `${j.nome} não fiquei fora do ar${reinicios ? `, só tive ${reinicios}` : ''}.${anterior}${desdeDepois}`;
}

/**
 * A pré-rota (só do dono, só com a chave ativa): { handled: true, text, kind } ou { handled: false }. Nunca lança.
 * @param {{ text: string, isOwner: boolean }} entrada
 */
export function rotearForaDoAr({ text, isOwner } = {}, { env = process.env, agora = Date.now(), ler = lerForaDoAr } = {}) {
  try {
    if (isOwner !== true || !foraDoArLigado(env)) return { handled: false };
    const pedido = pedeForaDoAr(text);
    if (!pedido) return { handled: false };
    return { handled: true, kind: 'fora-do-ar', text: respostaForaDoAr(pedido, ler(env), { agora, fuso: fusoDoDono(env) }) };
  } catch { return { handled: false }; }
}
