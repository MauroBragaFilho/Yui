// FAZER SOZINHA O QUE ELE JÁ LIBEROU (YUI_DM_ASSUNTO_SOZINHA = off (padrão) | ativo). Só vale com o aviso com ação ligado (YUI_DM_ASSUNTO_AGIR): aqui o dono deixa um tipo de
// proposta de precisar do "sim". Um tipo por vez, e só estes três:
//   choque    mudar o compromisso que se cruza com outro, quando só um deles dá para mudar e cabe no mesmo dia
//   tarefas   marcar um horário para as tarefas que vencem hoje
//   lembrete  passar para o próximo dia útil o lembrete muito adiado (cancelar continua pedindo o "sim")
// COMO ELE LIBERA: dizendo ("pode resolver sozinha os choques de horário") ou respondendo à pergunta que ela faz depois de SIM_PARA_PERGUNTAR "sim" seguidos ao mesmo tipo.
// Ela sempre conta o que fez, "desfaz" volta atrás por um dia e "volta a perguntar antes" retira a permissão.
// Aqui ficam as frases, os textos e a conversa. Quem guarda a permissão e a última ação (só datas e assinaturas, nunca um título) é src/cerebro/dmAssunto.js; quem faz e desfaz
// é o assistente do Google (assistenteEscrita.js) ou o dos lembretes (lembreteAdiado.js). Sem rede, sem IA e sem log.
import crypto from 'node:crypto';
import { formatarDia, formatarHora } from '../../integrations/google/fuso.js';
import { avisosComAcaoLigados, guardaDaProposta, tipoDaPermissao } from './propostaAberta.js';
import { limparFala, lerResposta, semEnfeites } from './resposta.js';

export const fazSozinhaLigada = (env = process.env) => avisosComAcaoLigados(env) && String(env?.YUI_DM_ASSUNTO_SOZINHA ?? '').trim().toLowerCase() === 'ativo';

/** Quantos "sim" seguidos ao mesmo tipo até ela perguntar; depois de um "não" a essa pergunta, só volta a perguntar com bem mais. */
export const SIM_PARA_PERGUNTAR = 3;
export const SIM_DEPOIS_DO_NAO = 10;
/** Por quanto tempo a pergunta da permissão espera a resposta. */
export const PERMISSAO_VALE_MS = 30 * 60_000;
/** Por quanto tempo "desfaz" ainda volta atrás. */
export const DESFAZ_VALE_MS = 24 * 3_600_000;
/** O que já está mais perto que isto ela não muda sozinha: ele precisa de tempo para ver o aviso. */
export const ANTECEDENCIA_SOZINHA_MS = 2 * 3_600_000;

/** O que cada tipo faz: `faz` completa "eu posso..."; `quando` é a promessa inteira; `frase` é o que ele diz para liberar. */
const TIPO = Object.freeze({
  choque: {
    faz: 'mudar o compromisso que se cruza com outro', frase: 'pode resolver sozinha os choques de horário',
    quando: 'quando dois compromissos se cruzarem e só um deles der para mudar, eu passo esse para um horário livre do mesmo dia. Se houver dois para escolher, se for para outro dia ou se estiver em cima da hora, continuo perguntando',
  },
  tarefas: {
    faz: 'marcar um horário para as tarefas que vencem no dia', frase: 'pode marcar sozinha as tarefas que vencem hoje',
    quando: 'quando uma tarefa vencer no dia e continuar aberta no meio da tarde, eu marco um horário livre para ela na sua agenda do Google',
  },
  lembrete: {
    faz: 'passar para o próximo dia útil o lembrete adiado várias vezes', frase: 'pode passar sozinha os lembretes adiados',
    quando: 'quando você já tiver adiado um lembrete várias vezes e ele ainda for avisar no mesmo dia, eu passo para o próximo dia útil, às 9h. Cancelar, só com o seu “sim”',
  },
});
export const TIPOS = Object.freeze(Object.keys(TIPO));

/** O lugar que ela deu a alguma coisa (nome, começo em ms, duração em minutos), sem o nome legível: acha de novo o que ela marcou ou mudou, se continua como ela deixou. */
export const assinaturaDoLugar = (nome, para, min = 0) => crypto.createHash('sha256').update(JSON.stringify(['lugar', String(nome ?? '').replace(/\s+/g, ' ').trim().slice(0, 300), para, min])).digest('hex').slice(0, 20);

// ───────────────────────────── os textos ─────────────────────────────
/** O fim de todo aviso do que ela fez sozinha. */
export const seNaoEra = (verbo) => `Se não era para ${verbo}, diga **desfaz**.`;
export const perguntaDaPermissao = (tipo) => `Você já me disse “sim” várias vezes para isso. Quer que eu passe a ${TIPO[tipo].faz} sem perguntar? Eu sempre aviso o que fiz, e dá para desfazer. Responda **sim** ou **não**.`;
const COMO_PARAR = 'para eu voltar a perguntar, diga “volta a perguntar antes”';
const LIBEROU = (tipo) => `Combinado: ${TIPO[tipo].quando}. Eu sempre aviso o que fiz: se não era para mexer, diga “desfaz”; ${COMO_PARAR}.`;
const PAUSADO = 'Só que os avisos da sua agenda, tarefas e lembretes estão pausados, e sem eles eu não olho nada. Para voltar, diga “pode avisar da minha agenda de novo”.';
const lista = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} e ${xs[xs.length - 1]}`);
const um = (t, fuso) => `${formatarDia(t, fuso)}, às ${formatarHora(t, fuso)}`;

/** O que ela fez, sem nenhum nome (o disco não os guarda): para contar depois de um reinício e para perguntar "é isto que eu desfaço?". */
export function descreverFeito({ tipo, itens, incerto }, fuso) {
  const [x] = itens;
  if (incerto) {
    const oQue = tipo === 'choque' ? `mudar um compromisso que se cruzava com outro, de ${um(x.de, fuso)} para ${um(x.para, fuso)}`
      : tipo === 'lembrete' ? `passar o lembrete ${x.n} para ${um(x.para, fuso)}` : `marcar horário para as tarefas que venciam no dia (${lista(itens.map((i) => um(i.para, fuso)))})`;
    return `Tentei ${oQue}, mas não consegui confirmar se ficou. Confira ${tipo === 'lembrete' ? 'nos seus lembretes' : 'na sua agenda do Google'}.`;
  }
  if (tipo === 'choque') return `Mudei na sua agenda do Google um compromisso que se cruzava com outro: era ${um(x.de, fuso)}, e passou para ${um(x.para, fuso)}.`;
  if (tipo === 'lembrete') return `Passei o lembrete ${x.n}, que você já tinha adiado várias vezes, para ${um(x.para, fuso)}.`;
  return `Marquei na sua agenda do Google ${itens.length === 1 ? 'um horário para a tarefa que vencia no dia' : 'horários para as tarefas que venciam no dia'}: ${lista(itens.map((i) => um(i.para, fuso)))}.`;
}
/** O que a conversa vai lembrar: que ela fez, sem nenhum detalhe. */
export const NO_HISTORICO_DO_FEITO = 'Fiz sozinha uma coisa que o dono já tinha liberado (agenda, tarefas ou lembretes) e avisei. Os detalhes ficaram só naquela mensagem. Se ele disser “desfaz”, volta a ser como era.';
/** O mesmo aviso, quando o texto de verdade se perdeu num reinício. `desfaz` = ainda dá para voltar atrás. */
export const avisoDoFeito = (feito, fuso, { desfaz = true } = {}) => `${descreverFeito(feito, fuso)} ${feito.incerto ? 'Foi sem perguntar' : 'Fiz sozinha'}, como você me liberou.${desfaz ? ` ${seNaoEra('mexer')}` : ''}`;

function oQuePodeFazer(s, fuso, naDm) {
  const pode = TIPOS.filter((t) => s.pode(t)); const pergunto = TIPOS.filter((t) => !s.pode(t));
  const f = s.feito();
  return [
    pode.length ? `Sem perguntar antes, hoje eu posso ${lista(pode.map((t) => TIPO[t].faz))}. Sempre aviso o que fiz; ${COMO_PARAR}.` : 'Hoje eu sempre pergunto antes de mexer na sua agenda, nas tarefas e nos lembretes.',
    ...(pergunto.length ? [`${pode.length ? 'Ainda pergunto antes. ' : ''}Se quiser me liberar, diga:`, ...pergunto.map((t) => `- “${TIPO[t].frase}”`)] : []),
    ...(f ? [`A última coisa que eu fiz sozinha: ${descreverFeito(f, fuso)} Para voltar atrás, diga “desfaz”${naDm ? '' : ' na nossa DM do Discord'}.`] : []),
  ].join('\n');
}

// ───────────────────────────── as frases dele ─────────────────────────────
// Uma permissão fica valendo: na dúvida entre "pode, sempre" e um pedido de agora, não é permissão, e a mensagem segue como se a função não existisse.
const so = (...xs) => new RegExp(`(?:^| )(?:${xs.join('|')})(?: |$)`);
const SO = /(?:^| )(?:sozinha|sem (?:(?:eu|me|ter que|ter de|precisar) )*(?:perguntar|pedir|confirmar|consultar|mandar|autorizar|deixar)(?: (?:nada|antes|pra mim|para mim))?|sem (?:a )?minha (?:permissao|autorizacao|confirmacao)|por conta propria)(?= |$)/;
const SE_CRUZAM = '(?:compromissos?|horarios?|eventos?) (?:que (?:se )?|se )(?:cruz|bat|choc|conflit)\\w*';
const DA_AGENDA = '(?:(?:os?|as?|meus?|minhas?|dois|duas) )*(?:horarios?|agenda|calendario|compromissos?|eventos?|google|dia)';
/** Para liberar, "conflito" precisa dizer que é de horário (pode ser o do código); para retirar, basta a palavra. */
const CHOQUE = so('choques?', `conflitos? (?:de|d[oa]s?|n[oa]s?|entre) ${DA_AGENDA}`, SE_CRUZAM);
const CHOQUE_LARGO = so('choques?', 'conflitos?', SE_CRUZAM);
const CHOQUE_DE_OUTRA_COISA = new RegExp(`(?:^| )(?:choques?|conflitos?) (?:de|d[oa]s?|n[oa]s?|entre|com) (?!${DA_AGENDA}(?: |$))[a-z]`);
const TAREFAS = so('tarefas');
const LEMBRETE = so('lembretes?');
const OUTRO_ASSUNTO = so('semana', 'whatsapp', 'zap', 'mensage\\w+', 'e ?mails?', 'codigo', 'programa\\w*', 'arquivos?', 'musicas?', 'volume', 'luz', 'live', 'listas?', 'merge', 'git\\w*', 'branch\\w*', 'rebase', 'commits?', 'deploy', 'prs?', 'me lembr\\w+'); // "pode organizar minha semana sozinha" tem dono: dmAssunto.js
/** Aponta um caso só: um número, um dia, "esse choque", "o lembrete". */
const UM_CASO = so('\\d\\S*', 'hoje', 'amanha', 'ontem', 'agora', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado', 'domingo', 'meio dia', 'meia noite', 'd?n?ess[ea]', 'd?n?est[ea]', 'd?n?aquel[ea]', '(?:essas|estas|aquelas) tarefas', '(?:esses|estes|aqueles) (?:lembretes|conflitos)', '(?:o|um|do|no|meu|meus|minha|minhas|outro) (?:choque|conflito)');
/** O que parece um caso só, e não é. */
const GERAL = /(?:^| )(?:que (?:vencem?|sao (?:para|pra)) (?:hoje|no dia)|de hoje|do dia|(?:esse|este) tipo de|um choque|um conflito)(?= |$)/g;
/** "Pode deixar que eu resolvo": quem faz é ele. */
const ELE_FAZ = so('deix\\w* (?:que|comigo)', 'resolvo', 'marco', 'faco', 'mudo', 'passo', 'cuido', 'arrumo', 'ajeito', 'agendo', 'adio', 'mexo', 'remarco', 'vou');
/** O começo de um pedido de permissão: "pode", "te deixo", "quando tiver choque, pode", "os choques você pode". */
const DAQUI_EM_DIANTE = '(?:a partir de (?:agora|hoje)|daqui (?:para|pra) (?:frente|a frente)|de (?:agora|hoje) em diante|sempre)';
const PODE = `(?:(?:${DAQUI_EM_DIANTE}|sim|agora|entao) )*(?:(?:voce|vc) (?:ja )?)?(?:pode|podia|quero que (?:voce|vc)|(?:eu )?(?:te )?(?:deixo|autorizo|libero|permito)(?: (?:voce|vc))?(?: (?:a|para|pra))?|(?:ta|esta) liberada (?:para|pra|a))`;
const LIBERA = new RegExp(`^(?:(?:quando|sempre que|toda vez que|se) [a-z ]{3,60}? |(?:os|as|meus|minhas) (?:choques|conflitos|compromissos|tarefas|lembretes)[a-z ]{0,50}? )?${PODE} `);
/** O imperativo só vale como permissão com "daqui para a frente" ou "sempre" ("resolve os choques sozinha" pode ser um pedido de agora). */
const DE_AGORA_EM_DIANTE = new RegExp(`(?:^| )${DAQUI_EM_DIANTE}(?: |$)`);
const NAO_PRECISA = /^(?:(?:voce|vc) )?nao precisa (?:mais )?(?:me )?(?:perguntar|pedir|confirmar)(?: mais)?(?: antes)?(?: (?:de|para|pra|dos|das|nos|nas|sobre|quando) |$)/;
/** Os verbos do que dá para liberar em cada tipo: "pode passar as tarefas para amanhã" não é marcar horário. Criar, cancelar e apagar ficam de fora. */
const FAZER = { choque: so('(?:resolv|mud|arrum|ajeit|mex|pass|remarc|cuid)\\w*'), tarefas: so('(?:marc|agend|encaix|coloc|cuid)\\w*'), lembrete: so('(?:pass|adi|mud|remarc|mex|cuid|resolv|arrum|empurr)\\w*') };
const NAO_LIBERA = so('(?:cri|cancel|apag|exclu|delet|remov|desmarc|conclu|complet|finaliz)\\w*', 'nao', 'nunca', 'feit[ao]s?', 'pront[ao]s?'); // "marcar como concluída" não é marcar horário
const PERGUNTE = '(?:(?:perguntar|confirmar|consultar|pedir|pergunt[ae]|confirm[ae]|consult[ae]|peca|pede)(?: (?:(?:a|minha|por) )*(?:permissao|autorizacao|confirmacao))?)';
/** Depois do "perguntar": nada, ou o que é dela ("volta a perguntar pra sua mãe" não é com isto). */
const SO_ISSO = `(?: (?:sempre|antes|primeiro|de novo|pra mim|para mim))*(?:$| (?:de (?:mex|mud|marc|pass|faz|resolv|alter|agend|adi|qualquer)|(?:sobre|dos?|das?|nos?|nas?|quando) ))`;
const VOLTA = new RegExp(`^(?:(?:nao|agora|entao|${DAQUI_EM_DIANTE}) )*(?:(?:volta|volte|voltar|pode voltar|quero que (?:voce|vc) volte) a (?:me )?${PERGUNTE}${SO_ISSO}|(?:melhor )?(?:me )?(?:pergunt|consult)(?:[ae]|ar) (?:sempre )?(?:antes|primeiro)${SO_ISSO}|(?:prefiro|quero|gostaria|preciso) que (?:(?:voce|vc) )?(?:sempre )?(?:me )?(?:pergunte|peca|confirme|consulte)${SO_ISSO})`);
/** "Sobre os choques, me pergunta antes". */
const DE_QUAL = /^(?:sobre|para|pra|com|n[oa]s|quanto aos?) (?:(?:os|as) )?(?:choques|conflitos|tarefas|lembretes)(?: de (?:horario|agenda)| adiados| que vencem hoje)? (?=\S)/;
/** "Não faz mais nada sozinha": o "não" só vale com o verbo dito a ela ("não consigo fazer isso sozinho" é dele). */
const FACA = '(?:faz|faca|fica|fique|mexe|mexa|muda|mude|resolve|resolva|arruma|arrume|ajeita|ajeite|passa|passe|marca|marque|remarca|remarque|agenda|agende|adia|adie|decide|decida)';
const PARA = new RegExp(`^(?:(?:agora|entao|${DAQUI_EM_DIANTE}) )*(?:(?:para|pare|pode parar|chega)(?: com isso)? de |(?:(?:voce|vc) )?nao precisa mais (?=(?:fazer|resolver|mudar|marcar|passar|mexer) )|nao quero(?: mais)? que (?:voce|vc) |(?:(?:voce|vc) )?(?:nao|nunca) (?:mais )?(?:pode|e para|e pra) |(?:(?:voce|vc) )?(?:nao|nunca) (?:mais )?(?=${FACA} ))(?:mais )?[a-z]`);
const SEM_DIZER_O_QUE = new RegExp(`(?:^| )(?:${FACA}|fazer|agir|aja|decidir|mexer|mudar|marcar|remarcar|agendar|adiar|resolver)(?: (?:mais|nada|tudo|isso|na agenda|na minha agenda|as coisas|essas coisas|minhas coisas|nas minhas coisas))* (?:sozinha|sem |por conta)`);
/** Logo depois do aviso, "não faz mais isso" é sobre o que ela acabou de fazer. */
const NAO_FAZ_MAIS = /^(?:nao|nunca) (?:(?:faz|faca|mexe|mexa) mais (?:isso|nisso|n[oa]s? .+)|mais (?:faz|faca|mexe|mexa) (?:isso|nisso))$/;
/** "Tira a permissão", "cancela a permissão dos choques". */
const REVOGA = /^(?:(?:pode|quero) )?(?:tir|retir|remov|cancel|revog|deslig)\w* (?:(?:a|as|essa|essas|sua|suas|todas) )*(?:permiss(?:ao|oes)|autorizac(?:ao|oes)|liberac(?:ao|oes))(?: que (?:eu )?(?:te )?dei)?(?: (?=(?:de|do|dos|das|para|pra|sobre) )|$)/;
const LISTAR = /^(?:(?:me (?:diz|diga|fala)|quero saber) )?(?:o )?(?:que|q|oque|oq)(?: e que)? (?:(?:voce|vc) (?:ja )?(?:pode|podia|faz|consegue|tem permissao (?:para|pra))(?: (?:fazer|mexer|mudar))?(?: (?:ai|aqui))?(?= )|(?:eu )?(?:ja )?(?:te )?liberei(?: (?:para|pra) (?:voce|vc))?$|(?:voce|vc) (?:ja )?fez(?= ))/;
const LIBERADO = /^(?:quais|que) (?:sao )?(?:(?:as|suas|tuas) )*(?:permissoes|coisas)(?: (?:(?:que )?(?:voce|vc|eu) )?(?:ja )?(?:tem|te dei|te liberei|liberei|pode fazer sozinha))?$/;
const TUDO = so('tudo', 'as coisas', 'qualquer coisa', 'o que (?:quiser|precisar)', '(?:mexer|mudar) (?:em tudo )?(?:na|a) (?:minha )?agenda');

const tiposDitos = (t, choque = CHOQUE) => [...(choque.test(t) ? ['choque'] : []), ...(TAREFAS.test(t) ? ['tarefas'] : []), ...(LEMBRETE.test(t) ? ['lembrete'] : [])];
/** "O lembrete", no singular, só é o tipo quando ele fala do que já adiou. */
const umLembreteSo = (t) => /(?:^| )lembrete(?: |$)/.test(t) && !/(?:^| )(?:adiad|adiei|adiou|adiand|varias vezes|muitas vezes)/.test(t);

/**
 * Reconhece o que ele diz sobre a permissão. Pura.
 * @returns {null | { liberar: string[] } | { retirar: string[], solto?: true } | { listar: true }}  `liberar` vazio = ele não disse o quê; `retirar` vazio = tudo;
 *   `solto`: só é com isto se alguma coisa estiver liberada
 */
export function reconhecerPermissao(texto) {
  const fala = limparFala(texto);
  const pergunta = fala.includes('?');
  const t = semEnfeites(fala.replace(/[:/?]/g, ' ').replace(/\s+/g, ' ').trim());
  if (!t || t.length > 120 || OUTRO_ASSUNTO.test(t) || CHOQUE_DE_OUTRA_COISA.test(t)) return null;
  const sozinha = SO.test(t);
  if ((LIBERADO.test(t) && (/permissoes|liberei|sozinha/.test(t))) || (LISTAR.test(t) && (sozinha || /liberei/.test(t)))) return { listar: true };
  const ditos = tiposDitos(t, CHOQUE_LARGO);
  const retirar = ditos.length || !/(?:^| )(?:(?:a|na|minha) agenda|compromissos?|eventos?|horarios)(?: |$)/.test(t) ? ditos : ['choque', 'tarefas'];
  const pedido = ditos.length ? t.replace(DE_QUAL, '') : t;
  const volta = VOLTA.exec(pedido)?.[0];
  if (volta && / (?:sobre|d[oa]s?|n[oa]s?|quando) $/.test(volta) && !retirar.length) return null; // "me pergunte sobre história"
  if (volta) return pergunta ? { listar: true } : { retirar, ...(/^(?:volt|pode volt)/.test(pedido) ? {} : { solto: true }) };
  if (REVOGA.test(t)) return pergunta || !(retirar.length || sozinha || REVOGA.exec(t)[0] === t) ? null : { retirar, solto: true };
  if (sozinha && PARA.test(t)) return pergunta || !(retirar.length || SEM_DIZER_O_QUE.test(t)) ? null : { retirar, solto: true };
  // liberar: nunca um caso só, nem o que é ele quem vai fazer
  const tipos = tiposDitos(t);
  const naoPrecisa = NAO_PRECISA.test(t);
  const semOComeco = t.replace(DE_AGORA_EM_DIANTE, ' ').replace(/^(?:sim |agora |entao )+/, '');
  if (ELE_FAZ.test(t) || UM_CASO.test(semOComeco.replace(GERAL, ' ')) || umLembreteSo(t)) return null;
  if (naoPrecisa) return pergunta ? null : tipos.length ? { liberar: tipos } : /(?:perguntar|pedir|confirmar)(?: mais)?(?: antes)?$/.test(t) ? { liberar: [] } : null;
  if (!sozinha || NAO_LIBERA.test(t) || !(LIBERA.test(t) || (DE_AGORA_EM_DIANTE.test(t) && /^(?:resolv|mud|arrum|marqu?|agend|pass|adi)\w* /.test(semOComeco.trim())))) return null;
  const quais = tipos.filter((x) => FAZER[x].test(t));
  if (tipos.length ? !quais.length : !TUDO.test(t)) return null;
  return pergunta ? { listar: true } : { liberar: quais };
}

const DESFAZ = '(?:desfaz|desfaca|desfazer|reverte|reverta|reverter|volta atras|volte atras|voltar atras)';
const MEXIDO = '(?:isso|mexer|mudar|marcar|passar|fazer isso|ter (?:mexido|mudado|marcado|passado|feito isso))(?: (?:nada|nisso|isso))?';
const ANTES_DO_DESFAZ = `(?:nao era (?:pra|para) ${MEXIDO}|nao (?:gostei|precisava)|(?:ta|esta|ficou) errado|errou|nao|sim|pode|entao|quero|queria|preciso|precisa|melhor|ops|e (?:pra|para)|da (?:pra|para)|tem como|que (?:voce|vc)|que)`;
const PEDE_DESFAZ = new RegExp(`^(?:${ANTES_DO_DESFAZ} )*${DESFAZ}(?: (.+))?$`);
const NAO_ERA = new RegExp(`^(?:(?:nao|ops|mas) )*nao era (?:pra|para) ${MEXIDO}$`);
/** "Não desfaz", com o "não" colado no verbo: é para deixar como está. "Não, desfaz" é o contrário, e só a pontuação diz qual é (por isso lê o texto como ele escreveu). */
const NAO_DESFACA = /(?:^|[^a-z])(?:nao|nunca)\s+(?:(?:quero|queria|precisa|preciso|pode|e\s+(?:pra|para)|que|voce|vc)\s+)*(?:desfa[zc]|revert|volt[ae])/;
const comPontuacao = (texto) => String(texto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** "Cancela isso que você fez". */
const CANCELA_ISSO = /^(?:(?:nao|ops|pode) )*cancel[ae]r? (?:isso |tudo |a mudanca |a alteracao )?(?:o )?que (?:voce|vc) (?:fez|mudou|marcou|passou|mexeu)(?: sozinha)?$/;
const COMO_ERA = /^(?:(?:nao|pode|entao|quero|queria|ops) )*(?:volta|volte|voltar|deixa|deixe|deixar|bota|bote|coloca|coloque)(?: (.+?))? (?:(?:como|(?:do )?jeito que|(?:ao|o|no) que) (?:estava|era|tava)(?: antes)?|(?:horario|dia) (?:de antes|anterior|que (?:estava|era|tava)))$/;
const PALAVRAS = new Set('pra|para|pro|ao|mim|alteracao|alteracoes|remarcacao|marcacao|a|o|as|os|isso|isto|essa|esse|essas|esses|ela|ele|tudo|ai|mudanca|mudancas|ultima|ultimo|da|do|das|dos|na|no|que|voce|vc|fez|mudou|marcou|passou|mexeu|sozinha|agenda|minha|meu|meus|google|compromisso|compromissos|horario|horarios|evento|eventos|lembrete|tarefa|tarefas|agora|pouco|ha'.split('|'));
/** A coisa citada, e os tipos de ação em que ela entra. */
const COISA = [[/(?:^| )lembrete(?: |$)/, ['lembrete']], [/(?:^| )(?:tarefas?|horarios?)(?: |$)/, ['tarefas', 'choque']], [/(?:^| )(?:agenda|compromissos?|eventos?)(?: |$)/, ['choque', 'tarefas']]];

/**
 * "Desfaz", "volta como estava": 'certo' = disse que é do que ela fez sozinha; 'solto' = pode ser de outra coisa (mesmo citando o lembrete ou a agenda: ele pode ter acabado de criar outro);
 * 'fraco' = só vale logo depois do aviso ("não era pra mudar", "deixa como estava"); 'nao' = é para deixar como está ("não desfaz"); null = não é isso, ou é de outro tipo de ação.
 */
export function pedeParaDesfazer(texto, tipo) {
  const fala = limparFala(texto);
  const t = semEnfeites(fala.replace(/[:/?]/g, ' ').replace(/\s+/g, ' ').trim());
  if (!t || t.length > 120) return null;
  if (NAO_ERA.test(t)) return fala.includes('?') ? null : 'fraco';
  if (CANCELA_ISSO.test(t)) return /sozinha/.test(t) ? 'certo' : 'solto';
  const m = PEDE_DESFAZ.exec(t);
  const era = m ? null : COMO_ERA.exec(t);
  const resto = m ? m[1] ?? '' : era ? era[1] ?? '' : null;
  if (resto === null || !resto.split(' ').filter(Boolean).every((p) => PALAVRAS.has(p))) return null;
  const coisas = COISA.filter(([re]) => re.test(resto));
  if (coisas.length && !coisas.some(([, tipos]) => tipos.includes(tipo))) return null;
  if (NAO_DESFACA.test(comPontuacao(texto))) return 'nao';
  if (era && /^(?:nao |pode )*deix/.test(t)) return 'fraco';
  return /sozinha/.test(resto) && !fala.includes('?') ? 'certo' : 'solto';
}

const VERBO_DO_TIPO = { choque: 'passa|passe|passar|muda|mude|mudar|resolve|resolva|resolver|remarca|remarque|remarcar', tarefas: 'passa|passe|passar|marca|marque|marcar|agenda|agende|agendar', lembrete: 'passa|passe|passar|adia|adie|adiar|muda|mude|mudar' };
const AUTORIZO = /^(?:(?:sim|claro|eu) )*(?:positivo|autorizo|aceito|permito|libero|deixo|(?:ta |esta )?(?:liberado|liberada|autorizado|autorizada)|pode fazer direto|pode (?:ir|seguir) fazendo)$/;
const E_ISSO = /^(?:(?:sim|e|isso|essa|esse|exato|exatamente|isso ai|mesmo|mesma|positivo|claro)(?: |$))+$/;
/** A resposta à pergunta da permissão (com o `tipo`) ou a "é para desfazer isso?" (sem). "Ok" e "beleza" podem ser só o "entendi" do que ela acabou de fazer. */
function lerPermissao(texto, tipo = null) {
  const fala = limparFala(texto).replace(/ (?:sozinha|sem (?:me )?perguntar|sempre|daqui (?:pra|para) frente|a partir de agora)(?=\??$)/, '').replace(new RegExp(`^${DAQUI_EM_DIANTE} `), '');
  const t = semEnfeites(fala.replace(/\?/g, ' ').replace(/\s+/g, ' ').trim());
  if (tipo && (VOLTA.test(t) || /^(?:(?:nao|melhor|prefiro que|por enquanto|ainda nao|pode) )*(?:continu[ae]|continuar|segue|siga|melhor) (?:me )?pergunt(?:ando|ar)(?: antes)?$/.test(t))) return { nao: true };
  if (!fala.includes('?') && /^(?:(?:sim|claro) )*(?:pode(?: (?:ser|sim))?|quero(?: sim)?|claro(?: que sim)?|pode (?:passar a )?fazer(?: isso)?|faz isso|quero que faca)$/.test(t)) return { sim: true };
  if (!fala.includes('?') && (tipo ? AUTORIZO : E_ISSO).test(t)) return { sim: true };
  const r = lerResposta(fala, { n: 1, verbo: `faz|faca|fazer${tipo ? `|${VERBO_DO_TIPO[tipo]}` : ''}` });
  return !r ? null : r.nao ? { nao: true } : r.sim || r.verbo ? { sim: true } : { vaga: true };
}

// ───────────────────────────── a conversa ─────────────────────────────
/**
 * Depois da resposta dele a um aviso com ação: conta os "sim" seguidos e, quando já são muitos, devolve a pergunta da permissão (que fica aberta). '' = nada a acrescentar.
 * `sim`: aprovou exatamente o que ela faria sozinha.
 */
export function depoisDaResposta(tipo, sim, env = process.env) {
  if (!fazSozinhaLigada(env)) return '';
  return guardaDaProposta()?.sozinha?.contar(tipo, sim) ? `\n\n${perguntaDaPermissao(tipo)}` : '';
}

let perguntou = null; // o id do que ela acabou de perguntar se é para desfazer: vale só para a mensagem seguinte
export const limparFazerSozinhaParaTestes = () => { perguntou = null; };

/**
 * A mensagem do dono na conversa particular: a resposta à pergunta da permissão, "desfaz" e as frases de liberar, retirar e listar. null = não é com isto.
 * @param {{ texto: string, conversa: boolean, naDm: boolean, env?: object, fuso: string, desfazer: (feito: object) => Promise<{ texto: string, resolvido: boolean, restam?: object[], mexeu?: boolean }> }} p
 *   `conversa`: mensagem comum da DM (só ela responde à pergunta aberta); `naDm`: DM ou /yui na DM ("desfaz" no app pode ser sobre outra coisa)
 */
export async function rotearFazerSozinha({ texto, conversa, naDm, env = process.env, fuso, desfazer }) {
  const guarda = guardaDaProposta();
  const s = guarda?.sozinha;
  if (!s || !fazSozinhaLigada(env)) return null;
  const tipo = conversa ? tipoDaPermissao(guarda.aberta()?.id) : null;
  if (tipo) {
    const r = lerPermissao(texto, tipo);
    if (r?.vaga) return { texto: `É para eu passar a ${TIPO[tipo].faz} sem perguntar? Responda **sim** ou **não**.` }; // a pergunta continua aberta
    guarda.fechar();
    if (r?.sim) { s.liberar([tipo]); return { texto: comPausa(s, LIBEROU(tipo)) }; }
    if (r?.nao) { s.negar(tipo); return { texto: 'Tudo bem, continuo perguntando antes.' }; }
  }
  const esperava = perguntou; perguntou = null;
  const ultima = s.feito();
  if (ultima && !naDm) s.outraConversa();
  const f = naDm ? ultima : null;
  if (f) {
    const achou = pedeParaDesfazer(texto, f.tipo);
    const pediu = achou === 'nao' ? null : achou === 'fraco' ? (!f.passou && !guarda.aberta() ? 'solto' : null) : achou; // com uma proposta dela aberta, "deixa como estava" é o "não" a ela
    const confirmou = esperava === f.id ? lerPermissao(texto) : null; // ela acabou de perguntar se é isto
    if (confirmou?.nao) return { texto: 'Tudo bem, deixei como está.' };
    if (achou === 'nao' && (!f.passou || esperava === f.id)) return { texto: 'Tudo bem, deixei como está. Se era para voltar atrás, diga só **desfaz**.' };
    if (!f.passou && !guarda.aberta() && s.pode(f.tipo) && NAO_FAZ_MAIS.test(semEnfeites(limparFala(texto)))) {
      s.retirar([f.tipo]);
      return { texto: `Combinado, volto a perguntar antes de ${TIPO[f.tipo].faz}. O que eu já fiz continua como está: para voltar atrás, diga “desfaz”.` };
    }
    if (confirmou?.vaga || (pediu === 'solto' && f.passou && esperava !== f.id)) {
      perguntou = f.id;
      return { texto: `A última coisa que eu fiz sozinha foi esta: ${descreverFeito(f, fuso)} É para desfazer isso? Responda **desfaz** ou **não**.` };
    }
    if (pediu || confirmou?.sim) {
      const acao = s.pegarFeito(); // daqui até devolver, outro "desfaz" não acha nada: dois juntos não desfazem duas vezes
      let r = null;
      try { r = await desfazer(acao); } catch { r = { texto: 'Não consegui desfazer agora. Ficou como estava: peça de novo daqui a pouco.', resolvido: false }; }
      if (!r.resolvido) s.devolverFeito(r.restam ? { ...acao, itens: r.restam } : acao);
      return { texto: r.mexeu && s.pode(acao.tipo) ? `${r.texto}\nSe preferir que eu volte a perguntar, diga “volta a perguntar antes”.` : r.texto, mexeu: r.mexeu === true };
    }
    s.outraConversa();
  }
  const p = reconhecerPermissao(texto);
  if (!p) return null;
  if (p.listar) return { texto: oQuePodeFazer(s, fuso, naDm) };
  if (p.retirar) {
    const quais = (p.retirar.length ? p.retirar : TIPOS).filter((t) => s.pode(t));
    if (!quais.length && p.solto) return null;
    if (!quais.length) return { texto: 'Já é assim: eu pergunto antes de mexer nisso.' };
    s.retirar(quais);
    return { texto: `Combinado, volto a perguntar antes de ${lista(quais.map((t) => TIPO[t].faz))}.` };
  }
  if (!p.liberar.length) return { texto: `Eu libero uma coisa de cada vez. Diga qual:\n${TIPOS.filter((t) => !s.pode(t)).map((t) => `- “${TIPO[t].frase}”`).join('\n') || '- já está tudo liberado'}` };
  if (p.liberar.length > 1) return { texto: `Prefiro uma coisa de cada vez. Diga qual:\n${p.liberar.map((t) => `- “${TIPO[t].frase}”`).join('\n')}` };
  const [novo] = p.liberar;
  if (s.pode(novo)) return { texto: comPausa(s, `Isso já está liberado: ${TIPO[novo].quando}.`) };
  s.liberar([novo]);
  return { texto: comPausa(s, LIBEROU(novo)) };
}
const comPausa = (s, texto) => (s.pausado() ? `${texto}\n${PAUSADO}` : texto);
