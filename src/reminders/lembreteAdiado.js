// O LEMBRETE MUITO ADIADO, COM AÇÃO (YUI_DM_ASSUNTO_AGIR, padrão off): em vez de só avisar que ele já foi adiado várias vezes, a Yui propõe passar para outro dia ou cancelar e faz
// o que o dono responder na DM. Tudo por código, sem IA.
//   montarLembreteAdiado({ id, store, agora, fuso })   -> { texto, historico, guardar } | null   (quem manda a DM e guarda a proposta é src/cerebro/dmAssunto.js)
//   responderLembreteAdiado({ texto, store, agora })   -> { texto, mexeu? } | null              (null = era outro assunto: a proposta cai e a conversa segue)
// Com YUI_DM_ASSUNTO_SOZINHA, e só se ele liberou, ela passa para o próximo dia útil sem perguntar: montarLembreteAdiado devolve também `sozinha`, e desfazerLembrete volta atrás.
// A resposta pode vir horas depois, com o lembrete já avisado, adiado de novo ou cancelado: o disco guarda só a assinatura de cada opção e a resposta confere o lembrete de agora.
import crypto from 'node:crypto';
import { partesNoFuso, instanteNoFuso, inicioDoDia, somarDias, chaveDoDia, fusoDoDono } from '../core/fuso.js';
import { guardaDaProposta, ehAvisoDeLembrete } from '../core/avisos/propostaAberta.js';
import { limparFala, lerResposta, semEnfeites } from '../core/avisos/resposta.js';
import { ANTECEDENCIA_SOZINHA_MS, NO_HISTORICO_DO_FEITO, assinaturaDoLugar, depoisDaResposta, fazSozinhaLigada, seNaoEra } from '../core/avisos/fazerSozinha.js';
import { limparDeTerceiros } from '../core/presencaViva/texto.js';
import { ehFeriado } from '../integrations/google/semana.js';
import { describeWhen, parseWhen } from './when.js';
import { ReminderError } from './store.js';

/** A hora proposta no novo dia. */
const HORA = 9;
const TEXTO_MAX = 60;

const nomeDo = (r) => { const t = limparDeTerceiros(r.text, TEXTO_MAX).replace(/[*_~]/g, ' ').replace(/\s+/g, ' ').trim(); return `${r.id}${t ? ` (${t})` : ''}`; };
const numeroDo = (id) => Number(String(id).split(':')[2]);
const assinatura = (r, o) => crypto.createHash('sha256').update(JSON.stringify(['lembrete', r.id, r.text, Date.parse(r.at), o.tipo, o.em ?? null])).digest('hex').slice(0, 20);

/** O próximo dia útil (segunda a sexta, sem feriado nacional), às 9h. */
function proximoDiaUtil(agora, fuso) {
  const p = partesNoFuso(agora, fuso);
  const chave = (n) => { const d = somarDias(p, n); return chaveDoDia(inicioDoDia(d.ano, d.mes, d.dia, fuso), fuso); };
  let n = 1;
  while ([0, 6].includes((p.semana + n) % 7) || ehFeriado(chave(n))) n += 1;
  const d = somarDias(p, n);
  return instanteNoFuso(d.ano, d.mes, d.dia, HORA, 0, fuso).getTime();
}

/** Ainda avisa hoje: passar para o próximo dia útil ou cancelar. Já está em outro dia: só cancelar (o dia ele mesmo escolheu). */
function opcoesDo(r, agora, fuso) {
  const hoje = chaveDoDia(Date.parse(r.at), fuso) === chaveDoDia(agora, fuso);
  return [...(hoje ? [{ tipo: 'passar', em: proximoDiaUtil(agora, fuso) }] : []), { tipo: 'cancelar' }];
}

const pergunta = (n) => (n > 1
  ? 'Responda **1** ou **2**, diga outro dia e hora, ou **não** para deixar como está.'
  : 'Responda **sim** para eu cancelar, diga outro dia e hora, ou **não** para deixar como está.');

export function montarLembreteAdiado({ id, store, agora, fuso = fusoDoDono(), env = process.env }) {
  const r = store.get(numeroDo(id));
  if (!r || r.userId || r.repeat) return null;
  const opcoes = opcoesDo(r, agora, fuso);
  const quando = (t) => describeWhen(new Date(t), new Date(agora), fuso);
  const comeco = `Você já adiou o lembrete ${nomeDo(r)} ${r.adiamentos} vezes, e agora ele avisa ${quando(r.at)}.`;
  const texto = opcoes.length > 1
    ? [comeco, 'Posso resolver isso:', `1. Passar para ${quando(opcoes[0].em)}`, '2. Cancelar', pergunta(2)].join('\n')
    : [`${comeco} Se não precisa mais dele, eu cancelo.`, pergunta(1)].join('\n');
  const p = partesNoFuso(agora, fuso); const d = somarDias(p, 2);
  const de = inicioDoDia(p.ano, p.mes, p.dia, fuso); const ate = inicioDoDia(d.ano, d.mes, d.dia, fuso);
  return {
    texto,
    historico: `Avisei o dono de um lembrete que ele adiou várias vezes (o número ${r.id}) e propus passar para outro dia ou cancelar. Os detalhes ficaram só naquela mensagem e nada foi mudado ainda.`,
    guardar: { id, em: agora, de: de.toISOString(), ate: ate.toISOString(), valeAte: ate.getTime(), itens: opcoes.map((o) => assinatura(r, o)) },
    ...(opcoes.length > 1 && Date.parse(r.at) >= agora + ANTECEDENCIA_SOZINHA_MS && fazSozinhaLigada(env) ? { sozinha: passarSemPerguntar({ r, para: opcoes[0].em, comeco, quando, store }) } : {}),
  };
}

// ───────────────────────────── sem perguntar, quando ele já liberou ─────────────────────────────
const noLugar = (r, x) => Boolean(r) && assinaturaDoLugar(r.text, Date.parse(r.at)) === x.s;
/** `itens`: o que o disco guarda; `fazer` e `contar`: como no Google (assistenteEscrita.js). Quem decide se pode é o assunto na DM. */
function passarSemPerguntar({ r, para, comeco, quando, store }) {
  const itens = [{ n: r.id, s: assinaturaDoLugar(r.text, para), de: Date.parse(r.at), para }];
  return {
    tipo: 'lembrete', itens,
    async fazer() {
      const agoraE = store.get(r.id);
      if (!agoraE || agoraE.at !== r.at || agoraE.text !== r.text) return ['nao'];
      try { return [store.reschedule(r.id, new Date(para), { contar: false }) ? 'feito' : 'nao']; } catch { return ['nao']; }
    },
    contar: () => ({ texto: [comeco.replace(/, e agora ele avisa /, ', e ele ia avisar '), `Como você me liberou, já passei para ${quando(para)}.`, seNaoEra('mudar')].join('\n'), historico: NO_HISTORICO_DO_FEITO }),
  };
}

/** O que ela começou a mudar e foi interrompida: ficou no novo dia? Uma resposta por item. */
export const conferirLembrete = ({ itens, store }) => itens.map((x) => noLugar(store.get(x.n), x));

/** "Desfaz": o lembrete volta para o dia e a hora de antes, se continua como ela deixou e se o horário ainda não passou. */
export function desfazerLembrete({ feito, store, agora, fuso = fusoDoDono() }) {
  const [x] = feito.itens;
  const r = store.get(x.n);
  if (!noLugar(r, x)) return { texto: `O lembrete ${x.n} já não está como eu deixei, então não mexi nele.`, resolvido: true };
  const quando = (t) => describeWhen(new Date(t), new Date(agora), fuso);
  if (x.de <= agora) return { texto: `O horário de antes já passou, então o lembrete ${nomeDo(r)} continua para ${quando(r.at)}. Se quiser outro, diga “adia o lembrete ${x.n} para amanhã às 9h”.`, resolvido: true };
  const volta = store.reschedule(x.n, new Date(x.de), { contar: false });
  if (!volta) return { texto: 'Não consegui mudar o lembrete agora. Ele ficou como estava.', resolvido: false };
  return { texto: `Pronto, desfiz. O lembrete ${nomeDo(volta)} volta a avisar **${quando(volta.at)}**.`, resolvido: true, mexeu: true };
}

// ───────────────────────────── a resposta ─────────────────────────────
const PASSAR = 'passa|passe|passar|adia|adie|adiar|muda|mude|mudar|joga|empurra';
const CANCELA = 'cancela|cancele|cancelar|apaga|apague|apagar|tira|tire|tirar|remove|remova|remover|exclui|exclua|excluir|deleta|delete|deletar';
const ELE = '(?:ele|isso|esse|o lembrete|esse lembrete)';
const CANCELAR = new RegExp(`^(?:(?:sim|entao|pode|quero) )*(?:(?:a )?(?:opcao )?de )?(?:${CANCELA})(?: ${ELE})?(?: logo| de vez)?$`);
const NAO_CANCELA = new RegExp(`^nao (?:precisa |pode )?(?:${CANCELA})(?: ${ELE})?$`); // "não, cancela" e "não cancela" chegam iguais aqui
const NAO_PRECISA_MAIS = /^(?:nao )?(?:eu )?(?:ja )?nao (?:preciso|precisa) mais(?: (?:dele|disso|desse|desse lembrete))?$/;
const ESQUECE = /^esquece(?:r)? (?:d?(?:ele|isso|esse|o|esse lembrete|o lembrete))$/; // do lembrete ou da pergunta?
const JA_FIZ = /^(?:eu )?ja (?:foi(?: feito)?|fiz|resolvi|terminei|liguei|paguei|mandei|enviei|entreguei|marquei|falei)(?: (?:isso|ele|essa|esse))?$/;
const PASSA_SEM_DIA = new RegExp(`^(?:(?:sim|entao|pode|quero) )*(?:${PASSAR})(?: ${ELE})?$`);
/** "2, pode cancelar", "cancela a opção 2": a opção e o verbo têm de combinar. */
const OPCAO_E_VERBO = new RegExp(`^(?:(?:a|o) )?(?:opcao )?(\\d{1,2}) (?:pode )?(${PASSAR}|${CANCELA})(?: ${ELE})?$`);
const VERBO_E_OPCAO = new RegExp(`^(?:(?:sim|entao|pode) )*(${PASSAR}|${CANCELA}) (?:(?:a|o) )?(?:opcao |numero )?(\\d{1,4})$`);
/** O que vem antes do dia em "passa para sexta às 10h", "então deixa ele pra amanhã", "hoje não, amanhã". */
const ANTES_DO_DIA = new RegExp(`^(?:(?:sim|entao|ok|hoje nao|agora nao|nao|melhor|pode ser|pode|quero|prefiro|da (?:para|pra)|tem como|consegue) )*(?:(?:${PASSAR}|troca|troque|trocar|coloca|coloque|colocar|bota|botar|deixa|deixe|deixar|marca|marque|marcar|ser|me lembra|me avisa) )?(?:${ELE} )?(?:(?:para|pra|pro)s? )?(?:(?:a|o) (?=proxim))?`);
const PEDE_PERGUNTANDO = /^(?:pode|da (?:para|pra)|tem como|consegue) /; // "pode ser amanhã às 10h?" é um pedido; "amanhã?" é uma dúvida
const SO_DURACAO = /^(?:\d{1,3} ?(?:min|minutos?)|meia hora|\d{1,2} dias?)$/;
const DURACAO_CURTA = /min|hora/;
/** "adia 10 min" é um pedido; "5 min" sozinho costuma ser "espera um pouco". */
const PEDE_DURACAO = new RegExp(`(?:^| )(?:${PASSAR}|para|pra|pras|pro|mais)(?: |$)`);
const SO_HORAS = /^(?:(1[0-2]|[1-9]|uma|duas|tres) ?(?:hrs?|hs|horas?)|([1-6]) ?h)$/; // "2 horas": daqui a 2 horas ou às 2?
const MADRUGADA_DITA = /12 (?:h |horas )?da noite|(?:^| )(?:manha|madrugada|cedo|meia noite|daqui|dentro|em (?:\d|uma?|meia|duas|tres))(?: |$)|(?:^| )0?0(?:h|:)/;
const DIA_E_NUMERO = /^((?:depois de )?amanha|hoje) (\d{1,2})$/; // "amanhã 7"
const SEMANA_E_NUMERO = /^(segunda|terca|quarta|quinta|sexta|sabado|domingo) (\d{1,2})$/; // "sexta 13": a hora ou o dia do mês?
const SEM_O_DIA = /^(?:(?:daqui a pouco|mais tarde|mais pra frente|depois|outro dia|outra hora|(?:a|de|da|pela|hoje de|hoje a) (?:tarde|noite|manha)|hoje|(?:na |a )?semana que vem|(?:na )?outra semana)(?: |$))+$/;
const EXEMPLO = 'Diga o dia e a hora, por exemplo “amanhã às 15h”.';

let perguntouSe = null; // { id, em }: outro lembrete avisou no meio e ela já perguntou de qual ele fala (só na memória do processo)

/**
 * A resposta do dono à proposta aberta. `store`: a visão dele sobre os lembretes (scopedReminderStore).
 * Da conferência de que a proposta está aberta até fechar() nada espera: dois "1" juntos não fazem duas vezes.
 */
export function responderLembreteAdiado({ texto, store, agora, fuso = fusoDoDono(), env = process.env }) {
  const guarda = guardaDaProposta();
  const aberta = guarda?.aberta();
  if (!aberta || !ehAvisoDeLembrete(aberta.id)) return null;
  const n = aberta.itens.length;
  const id = numeroDo(aberta.id);
  const fala = limparFala(texto);
  const deNovo = (comeco) => ({ texto: `${comeco} ${pergunta(n)}` }); // a proposta continua aberta
  const qual = lerOpcao(fala, n, id);
  if (qual?.invalido !== undefined) return deNovo(`Não tem a opção ${qual.invalido}.`);
  if (qual?.semDia) return { texto: `Ainda não mexi no lembrete. ${EXEMPLO}` };
  if (qual?.jaFez) return { texto: 'Boa! Se não precisa mais do lembrete, responda **cancela** que eu tiro da lista. Por enquanto não mexi nele.' };
  if (qual?.vaga) return deNovo('Ainda não mexi no lembrete.');
  const dia = qual ? null : lerNovoDia(fala, agora, fuso);
  if (dia?.pergunta) return { texto: `Ainda não mexi no lembrete: ${dia.pergunta}` };
  if (dia?.passou || (dia && dia.em <= agora)) return deNovo('Esse horário já passou, então não mexi no lembrete.');
  // "em 1 hora" logo depois de outro lembrete avisar pode ser sobre o outro; "1" e "2" só podem ser desta pergunta
  if ((dia || (qual && qual.tipo !== 'nao' && !qual.numerada)) && store.outroAvisou?.(id, Math.max(aberta.em, perguntouSe?.id === aberta.id ? perguntouSe.em : 0))) {
    const r = store.get(id) ?? store.avisado(id);
    if (r) {
      perguntouSe = { id: aberta.id, em: agora };
      return { texto: `Outro lembrete avisou depois da minha pergunta, então ainda não mexi em nada. Você fala do lembrete ${nomeDo(r)}? Se for dele, responda de novo. Se for do outro, diga o número, como “adia o lembrete 7 para daqui a 1 hora”.` };
    }
  }
  guarda.fechar(); // vale uma vez só
  if (!qual && !dia) return null;
  const comoEuFaria = qual?.tipo === 'passar'; // passar para o dia que ela propôs: só isto conta para ela fazer sozinha
  if (!comoEuFaria) depoisDaResposta('lembrete', false, env);
  if (qual?.tipo === 'nao') return { texto: `Tudo bem, deixei o lembrete ${id} como está.` };
  try {
    const r = fazer({ id, aberta, tipo: dia ? 'passar' : qual.tipo, em: dia?.em ?? null, store, agora, fuso });
    return comoEuFaria && r.mexeu ? { ...r, texto: `${r.texto}${depoisDaResposta('lembrete', true, env)}` } : r;
  } catch (err) {
    if (err instanceof ReminderError) return { texto: `Não consegui mexer no lembrete: ${err.message}` };
    return { texto: 'Não consegui mexer no lembrete agora. Ele ficou como estava.' };
  }
}

/** { tipo: 'passar' | 'cancelar' | 'nao', numerada? } | { invalido } | { vaga: true } | { semDia: true } | null (não é nenhuma das opções). */
function lerOpcao(fala, n, id) {
  const t = semEnfeites(fala.replace(/\?/g, ' ').replace(/\s+/g, ' ').trim());
  const pergunta = fala.includes('?');
  if (/(?:^| )lembrete (?:numero )?\d/.test(t)) return null; // "cancela o lembrete 7" já diz qual: é com o caminho de sempre
  if (JA_FIZ.test(t)) return { jaFez: true };
  if (NAO_CANCELA.test(t) || ESQUECE.test(t)) return { vaga: true };
  if (CANCELAR.test(t) || NAO_PRECISA_MAIS.test(t)) return pergunta ? { vaga: true } : { tipo: 'cancelar' };
  if (n === 1 && PASSA_SEM_DIA.test(t)) return { semDia: true };
  const a = OPCAO_E_VERBO.exec(t); const b = a ? null : VERBO_E_OPCAO.exec(t);
  if (a || b) {
    const numero = Number(a ? a[1] : b[2]);
    const cancela = new RegExp(`^(?:${CANCELA})$`).test(a ? a[2] : b[1]);
    const tipo = cancela ? 'cancelar' : 'passar';
    if (!pergunta && (!cancela || /^cancel/.test(a ? a[2] : b[1])) && ((numero === id && id > n) || (numero <= n && tipoDa(numero, n) === tipo))) return n === 1 && !cancela ? { semDia: true } : { tipo, numerada: true };
    return { vaga: true };
  }
  const r = lerResposta(fala, { n, verbo: n > 1 ? PASSAR : CANCELA, segundaEhDia: true });
  if (!r || r.vaga || r.invalido !== undefined) return r;
  if (r.nao) return { tipo: 'nao' };
  if (r.numero) return { tipo: tipoDa(r.numero, n), numerada: true };
  if (r.verbo) return { tipo: tipoDa(1, n) };
  return r.sim && n === 1 ? { tipo: 'cancelar' } : { vaga: true }; // "sim" e "os dois" não dizem qual
}
/** O que a opção `numero` faz: com uma só, cancelar; com duas, 1 passa e 2 cancela. */
const tipoDa = (numero, n) => (n > 1 && numero === 1 ? 'passar' : 'cancelar');

/** "sexta às 10h", "passa para amanhã de tarde": só quando a fala inteira é o novo dia. { em } | { pergunta } | { passou: true } | null. */
function lerNovoDia(fala, agora, fuso) {
  const dito = semEnfeites(fala.replace(/\?/g, ' ').replace(/\s+/g, ' ').trim());
  let resto = dito.replace(ANTES_DO_DIA, '').trim();
  if (!resto || resto.length > 60 || /^ate /.test(resto)) return null; // "até amanhã" é despedida
  const horas = SO_HORAS.exec(resto);
  if (horas) {
    const h = { uma: 1, duas: 2, tres: 3 }[horas[1]] ?? Number(horas[1] ?? horas[2]);
    const tempo = `daqui a ${h} ${h === 1 ? 'hora' : 'horas'}`;
    return { pergunta: `é ${tempo} ou ${h === 1 ? 'à' : 'às'} ${h}h? Diga, por exemplo, “${tempo}” ou “amanhã às 15h”.` };
  }
  if (SEM_O_DIA.test(resto)) return { pergunta: `falta a hora certa. ${EXEMPLO}` };
  resto = resto.replace(DIA_E_NUMERO, '$1 as $2');
  const semana = SEMANA_E_NUMERO.exec(resto);
  if (semana && Number(semana[2]) <= 31) {
    const dia = { terca: 'terça', sabado: 'sábado' }[semana[1]] ?? semana[1]; const x = Number(semana[2]);
    return { pergunta: x > 0 && x < 24 ? `é ${dia} às ${x}h ou no dia ${x}? Diga, por exemplo, “${dia} às ${x}h” ou “dia ${x} às 9h”.` : `falta a hora certa. ${EXEMPLO}` };
  }
  if (SO_DURACAO.test(resto)) {
    resto = `daqui a ${resto}`;
    if (DURACAO_CURTA.test(resto) && !PEDE_DURACAO.test(dito)) return { pergunta: `quer que ele avise ${resto}? Se for isso, diga “${resto}”.` };
  }
  const w = parseWhen(resto, new Date(agora), { fuso });
  if (w.reason === 'dia-vago') return { pergunta: `falta o dia. ${w.pergunta}` };
  if (w.reason === 'passado') return w.text !== undefined && !String(w.text).trim() ? { passou: true } : null;
  if (!w.ok || w.repeat || String(w.text ?? '').trim()) return null;
  if (fala.includes('?') && !PEDE_PERGUNTANDO.test(dito)) return { pergunta: `quer que eu passe para ${describeWhen(new Date(w.at), new Date(agora), fuso)}? Se for isso, mande o dia e a hora sem a interrogação.` };
  const em = new Date(w.at).getTime();
  const hora = partesNoFuso(em, fuso).hora;
  if (w.hasTime && hora < 6 && !MADRUGADA_DITA.test(resto)) return { pergunta: `${hora === 1 ? 'à' : 'às'} ${hora}h da madrugada ou da tarde? Diga, por exemplo, “amanhã às ${hora + 12}h”.` };
  return { em };
}

function fazer({ id, aberta, tipo, em, store, agora, fuso }) {
  const naLista = store.get(id);
  const r = naLista ?? store.avisado(id); // ele pode ter avisado enquanto a proposta esperava: ainda dá para passar para outro dia
  if (!r) return { texto: `O lembrete ${id} já não está na sua lista, então não mexi em nada.` };
  if (tipo === 'cancelar') {
    if (!naLista) return { texto: `O lembrete ${nomeDo(r)} já avisou e saiu da sua lista, então não há o que cancelar.` };
    if (!aberta.itens.includes(assinatura(r, { tipo }))) return { texto: `O lembrete ${nomeDo(r)} mudou desde que eu perguntei, então não cancelei. Se ainda quiser, diga “cancela o lembrete ${id}”.` };
    if (!store.remove(id)) return { texto: 'Não consegui cancelar o lembrete agora. Ele ficou como estava.' };
    return { texto: `Pronto, cancelei o lembrete ${nomeDo(r)}.`, mexeu: true };
  }
  // a data dita por ele vale para o lembrete de agora; a que eu propus, só se ele continua o mesmo
  let novo = em;
  if (novo === null) {
    novo = proximoDiaUtil(aberta.em, fuso);
    if (!aberta.itens.includes(assinatura(r, { tipo, em: novo }))) return { texto: `O lembrete ${nomeDo(r)} mudou desde que eu perguntei, então não mexi nele. Se quiser outro dia, diga “adia o lembrete ${id} para segunda às 9h”.` };
    if (novo <= agora) return { texto: `Esse horário já passou, então não mexi no lembrete. Diga outro dia, por exemplo “adia o lembrete ${id} para amanhã às 9h”.` };
  }
  const feito = store.reschedule(id, new Date(novo), { contar: false }); // o novo dia foi uma decisão dele, não mais um adiamento
  if (!feito) return { texto: 'Não consegui mudar o lembrete agora. Ele ficou como estava.' };
  return { texto: `Pronto! O lembrete ${nomeDo(feito)} vai avisar **${describeWhen(new Date(feito.at), new Date(agora), fuso)}**.`, mexeu: true };
}
