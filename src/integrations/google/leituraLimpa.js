// A LEITURA DO PEDIDO FOI LIMPA? (YUI_SEM_CODIGO na conversa particular do dono: criar evento e tarefa sem o "sim")
// Enquanto toda criação esperava o "sim", uma frase mal lida ("quarta que vem" lida como hoje, "dentista... ou melhor não") parava na proposta. Criando na hora, ela iria direto para a
// agenda. A regra é ao contrário de uma lista de proibições: só cria na hora se CADA palavra da frase foi entendida. O nome tem de ser um pedaço inteiro do que ele escreveu, e o que
// sobra fora do nome só pode ser o próprio pedido ("coloca na agenda"), a data, a hora ou uma gentileza. Funções puras, sem rede.
//
//   padronizar(texto)      -> os jeitos comuns de dizer data e hora no formato que o leitor entende ("sex 10h", "9 e meia", "todo mês dia 10", "20h às 22h")
//   leituraDuvidosa(...)   -> null: tudo entendido, cria na hora;
//                             'conversa': sobrou algo (desistência, condição, "isso aí", "semana que vem", dois pedidos, uma hora que não entrou): quem resolve é a conversa, com ferramentas;
//                             'mostrar': a leitura faz sentido, mas merece um olhar antes (a data foi parar no mês seguinte, a hora não foi dita): vale a proposta com o "sim"
import { normChars } from '../../reminders/when.js';
import { diasDaRepeticao } from '../../reminders/diasDaSemana.js';
import { partesDe, tirarComeco, tirarFim, trocarIntervalos } from '../../reminders/intervalo.js';
import { partesNoFuso, chaveDoDia, somarDias } from '../../core/fuso.js';
import { PALAVRA_DE_COR } from './cor.js';

const DIA_MS = 86_400_000;
const SEMANA = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
const DIAS = SEMANA.join('|');
const MES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const MESES = MES.join('|');
const NUM = 'uma?|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|catorze|quatorze|quinze|dezesseis|dezessete|dezoito|dezenove|vinte|trinta|quarenta|cinquenta|sessenta|primeiro';

// ── os jeitos de dizer ──
/** Troca pelo texto sem acento (mesmas posições do original), para a troca valer com e sem acento. */
function trocar(texto, re, por) {
  const n = normChars(texto);
  let s = ''; let fim = 0;
  for (const m of n.matchAll(re)) { const novo = por(m); if (novo === null) continue; s += texto.slice(fim, m.index) + novo; fim = m.index + m[0].length; }
  return s + texto.slice(fim);
}
const COMPLETO = { seg: 'segunda', ter: 'terça', qua: 'quarta', qui: 'quinta', sex: 'sexta', sab: 'sábado', dom: 'domingo' };
const ABREV = 'seg|ter|qua|qui|sex|sab|dom';
const MINUTOS = { quinze: '15', vinte: '20', trinta: '30', quarenta: '40', meia: '30' };
const POR_EXTENSO = { uma: 1, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11 };
const h2 = (h) => (/[h:]/.test(h) ? h.replace(':', 'h') : `${h}h`);
const HORA_COM_MARCA = '\\d{1,2}(?:h\\d{2}|h|:\\d{2})';
const JEITOS = [
  [/\bhj\b/g, () => 'hoje'],
  [/\bq vem\b/g, () => 'que vem'], [/\bfds\b/g, () => 'fim de semana'], [/(?<=\b\d{1,2}(?:h|h\d{2}|:\d{2})) (?:em ponto|sem falta)\b/g, () => ''],
  // "dentista essa sexta", "nesta quinta" (a Nessa de "ligar pra Nessa sexta" é uma pessoa)
  [new RegExp(`(?<!\\b(?:d?a|pra|para|com|pela|e)\\s)\\bn(?:ess|est)[ea] (?=(?:${DIAS})\\b)|\\b(?:ess|est)[ea] (?=(?:${DIAS})\\b)`, 'g'), () => ''],
  // "1º de janeiro", "dia 1º", "15 de jan"
  [/\bdia 1[ºo°](?![a-z])/g, () => 'dia 1'], [new RegExp(`\\b1[ºo°] (?=(?:de )?(?:${MESES})\\b)`, 'g'), () => '1 '],
  [/\b(\d{1,2})[ºo°]? de (jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)\b\.?/g, (m) => `${m[1]} de ${MES.find((x) => x.startsWith(m[2]))}`],
  // "seg, qua e sex", "seg a sex", "toda seg e qua"
  [new RegExp(`\\b(?:${ABREV})(?:(?:\\s*,\\s*|\\s+(?:e|a|ate)\\s+|\\s+)(?:${ABREV}|${DIAS})\\b)+`, 'g'), (m) => m[0].replace(new RegExp(`\\b(${ABREV})\\b`, 'g'), (d) => COMPLETO[d])],
  [new RegExp(`(?<=\\btoda )(${ABREV})\\b`, 'g'), (m) => COMPLETO[m[1]]],
  // "dentista sex 10h", "sab às 15h", "pagar o cartão sex" ("vai ter às 10h" é o verbo; "com o Dom às 20h", uma pessoa)
  [/\b(seg|qua|qui|sex|sab|(?<!\b(?:o|a|n[oa]|d[oa]|com|pr[oa]|ao|para|de|que|vai|vou|vamos|quero|preciso|pode|poder|deve|ira)\s)(?:ter|dom))\b\.?(?=,?\s+(?:(?:as|das|pelas|la pelas)\s+)?\d{1,2}(?:\s?h|:\d)|,?\s+(?:as|das|pelas) \d{1,2}\b)/g, (m) => COMPLETO[m[1]]],
  [/\b(seg|qua|qui|sex|sab)\b\.?(?=\s*$)/g, (m) => COMPLETO[m[1]]],
  // repetição
  [new RegExp(`(?<!\\b(?:dois|duas|tres|quatro|\\d|os|as|aos|nos|nas|(?:proxim|ultim|primeir)[ao]s)\\s)\\b(${DIAS})s(?=,?\\s+(?:as )?\\d)`, 'g'), (m) => `toda ${m[1]}`], // "academia sábados 9h"
  [new RegExp(`\\bcada (${DIAS})s?(?:[- ]feiras?)?\\b`, 'g'), (m) => `toda ${m[1]}`],
  [new RegExp(`\\b(?:tod[oa]s (?:as|os)|as|aos|nas|nos) (${DIAS})s(?:[- ]feiras?)?\\b`, 'g'), (m) => `toda ${m[1]}`],
  [new RegExp(`\\btoda semana,? (?:na |no |as |aos? |a |de )?(${DIAS})s?(?:[- ]feiras?)?\\b`, 'g'), (m) => `toda ${m[1]}`],
  [new RegExp(`\\btoda semana,? (?=toda (?:${DIAS})\\b)`, 'g'), () => ''],
  [/\btodo mes,? (?:no |todo )?dia (\d{1,2})\b(?!\s?(?:h|:))/g, (m) => `todo dia ${m[1]}`],
  [/\b(?:no |todo )?dia (\d{1,2}),? (?:de )?(?:todo|cada) mes\b/g, (m) => `todo dia ${m[1]}`],
  [/\btodo dia (?=\d{1,2}(?:\s?h|:\d))/g, () => 'todos os dias às '],
  // "cria um evento amanhã 10h chamado Dentista", "cria uma tarefa chamada pagar a luz" ("chamada com o Pedro" é o nome)
  [/\b(?:evento|compromisso)\b[^:\n]*?\bchamado (?=\S)(?!(?:com|de|d[ao]s?|para|pra|no|na|em|sobre)\b)/g, (m) => m[0].replace(/chamado $/, '')],
  [/\btarefa chamada (?=\S)(?!(?:com|de|d[ao]s?|para|pra|no|na|em|sobre)\b)/g, () => 'tarefa '],
];
/** Só fora das tarefas ("estudar 2 horas e meia" é o nome). */
const JEITOS_DE_HORA = [
  [new RegExp(`\\bas (${Object.keys(POR_EXTENSO).join('|')})(?: horas?)?(?=\\s*(?:$|[,.;!?])| e meia\\b| da (?:manha|tarde|noite|madrugada)\\b)`, 'g'), (m) => `às ${POR_EXTENSO[m[1]]}h`],
  [/\bmeio[- ]?dia e meia\b/g, () => '12h30'],
  [/\b(\d{1,2})\s?h(\d{2})\s?min\w*\b/g, (m) => `${m[1]}h${m[2]}`],
  [/\b(\d{1,2}):(\d{2})\s?(?:hrs?|hs?|horas)\b/g, (m) => `${m[1]}h${m[2]}`],
  [/\b(\d{1,2})\s?(?:hrs|hs)\b/g, (m) => `${m[1]}h`],
  [/(?<!\b(?:por|durante|de|em|a|daqui|mais|dura|duracao)\s)\b(\d{1,2})\s?(?:h|horas?)? e meia\b/g, (m) => `${m[1]}h30`],
  [/\b(as|das|pelas) (\d{1,2})\s?(?:h|horas?)? e (quinze|vinte|trinta|quarenta|15|20|30|40|45)\b(?: min\w*)?/g, (m) => `${m[1] === 'as' ? 'às' : m[1]} ${m[2]}h${MINUTOS[m[3]] ?? m[3]}`],
  [/\bdas (\d{1,2}(?:h\d{2}|h|:\d{2})?) (?:ao|ate o|ate) meio[- ]?dia\b/g, (m) => `das ${h2(m[1])} às 12h`],
  // "quinta 20h às 22h", "9h-11h", "amanhã 9 às 11h", "sexta de 10 a 12" ("dia 5 às 9h" é o dia 5)
  [new RegExp(`(?<!\\b(?:das?|de|ate|as|dia)\\s|[\\d/:])\\b(${HORA_COM_MARCA})\\s?(?:as|ate as|ate|a|-|–)\\s?(${HORA_COM_MARCA}|\\d{1,2}(?=\\s*(?:$|[,.;])))(?![\\d/])`, 'g'), (m) => `das ${h2(m[1])} às ${h2(m[2])}`],
  [new RegExp(`(?<=\\b(?:hoje|amanha)\\s)(\\d{1,2}) (?:as|ate as|ate|a) (${HORA_COM_MARCA})`, 'g'), (m) => `das ${h2(m[1])} às ${h2(m[2])}`],
  [new RegExp(`(?<=\\b(?:hoje|amanha|${DIAS}|feira|dia \\d{1,2}|/\\d{1,2}),?\\s)de (\\d{1,2}) a (\\d{1,2})(?=\\s*(?:$|[,.;]))`, 'g'), (m) => `das ${m[1]}h às ${m[2]}h`],
];
/** O texto com os jeitos comuns de dizer data e hora escritos do jeito que o leitor de datas entende. Repetir não muda nada. */
export function padronizar(texto) {
  let t = String(texto ?? '').normalize('NFC');
  const deTarefa = /\btarefas?\b/.test(normChars(t));
  for (const [re, por] of deTarefa ? JEITOS : [...JEITOS, ...JEITOS_DE_HORA]) t = trocar(t, re, por);
  return t;
}

// ── o que pode sobrar fora do nome ──
const FORA_DO_NOME = new RegExp(`^(?:${[
  // o pedido
  'adicion(?:a|e|ar)|acrescent(?:a|e|ar)|cri(?:a|e|ar)|coloc(?:a|ar)|coloque|anot(?:a|e|ar)|poe|ponha|por|bot(?:a|e|ar)|inclu(?:i|a|ir)|registr(?:a|e|ar)|marc(?:a|ar)|marque|agend(?:a|e|ar)|salv(?:a|e|ar)|ins(?:ere|ira|erir)|lanc(?:a|e|ar)|jog(?:a|ar)|jogue|program(?:a|e|ar)|add|faz|faca|fazer',
  'agenda|calendario|calendar|google|gmail|celular|telefone|tarefas?|listas?|eventos?|compromissos?|agendamento|novo|nova|mais|seguinte|minhas?|meus?|nossa|nosso|nas?|nos?|em|ao|a|o|as|os|uma?|de|d[ao]s?|e|para|pra|pro|com|sem',
  // a gentileza
  'yui|oi|ola|ei|opa|entao|ok|okay|beleza|blz|favor|gentileza|pfvr?|pf|ja|tambem|voce|vc|tu|poderia|podia|pode|consegue|conseguiria|daria|tem|como|eu|quero|queria|preciso|gostaria|me|mim|ser|obrigad[oa]|valeu|vlw|ta|bom|boa|viu|k{3,}|rs+|ai|la|aqui|tenho|terei|vou|ter|marquei|vai',
  // a data e a hora
  `hoje|amanha|depois|(?:${DIAS})s?(?:-feiras?)?|feiras?|${MESES}|dias?|semanas?|mes|ano|tod[oa]s?|cada|uteis|util|santo|diariamente|proxim[oa]|vem|manha|tarde|noite|madrugada|cedo|cedinho|bem|logo|ate|horas?|horario|data|h|hs|hrs?|min\\w*|meio|meia|meio-?dia|meia-?noite|daqui|dentro|un?s|umas|pelas?|volta|prazo|vence|vencimento|limite|maximo|${NUM}`,
  '\\d{1,4}|\\d{1,2}h(?:\\d{2})?|\\d{1,2}:\\d{2}|\\d{1,3}min|\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?',
].join('|')})$`);
const LIGACAO = /^(?:de|d[ao]s?|nas?|nos?|em|ao?|os?|as|e|com|para|pra|pro|por|pf)$/;
// "reunião amanhã às 10h COM O PEDRO", "dentista sexta às 9h NO CENTRO": o resto do nome depois da data. "na outra", "na verdade", "no fim do mês" não são nome.
const CONTINUA_O_NOME = /^(?:com|sobre|nas?|nos?|em|d[aeo]s?|para|pra|pro|ao)$/;
const NAO_CONTINUA = /^(?:outr[oa]s?|verdade|real|moral|proxim[oa]|semana|fim|final|comeco|inicio|meio|mes|ano|maximo|minimo|manha|tarde|noite|madrugada|vespera|natal|reveillon|carnaval|pascoa|feriado|mesm[oa]|qual|quando|que|se|minimo|antecedencia|aviso|lembrete|repeticao)$/;

const RE_PALAVRA = /[a-z0-9]+(?:[-:/][a-z0-9]+)*/g;
const palavras = (s) => normChars(String(s ?? '')).match(RE_PALAVRA) ?? [];
function acharTrecho(texto, nome, livre, desde = 0) {
  for (let i = desde; i + nome.length <= texto.length; i += 1) if (nome.every((p, k) => texto[i + k] === p && livre(i + k))) return i;
  return -1;
}
/** Marca em `dono` (null = fora de qualquer nome) as palavras do nome. false = o nome não é um pedaço do que foi dito. */
function marcarNome(texto, nome, dono, quem, { emDois }) {
  if (!nome.length) return false;
  const livre = (i) => dono[i] === null;
  const marcar = (i, n) => { for (let k = i; k < i + n; k += 1) dono[k] = quem; };
  const inteiro = acharTrecho(texto, nome, livre);
  if (inteiro >= 0) { marcar(inteiro, nome.length); return true; }
  if (!emDois) return false;
  for (let c = 1; c < nome.length; c += 1) {
    if (!CONTINUA_O_NOME.test(nome[c]) || c + 1 >= nome.length || NAO_CONTINUA.test(nome[c + 1]) || /^\d/.test(nome[c + 1]) || (/^(?:[oa]s?|uma?)$/.test(nome[c + 1]) && NAO_CONTINUA.test(nome[c + 2] ?? 'que'))) continue;
    const a = acharTrecho(texto, nome.slice(0, c), livre);
    const b = a < 0 ? -1 : acharTrecho(texto, nome.slice(c), livre, a + c);
    if (b >= 0) { marcar(a, c); marcar(b, nome.length - c); return true; }
  }
  return false;
}

// ── o que não pode haver no pedido nem no nome ──
// "coloca na agenda dentista amanhã às 10h... mentira, deixa pra lá", "dia 20, digo, 22"
const RE_DESISTE = /\b(?:esquece|esqueca|mentira|melhor nao|perai|pera|quem sabe|sera que|pensando bem|alias|desisti|ignora|ignore|brincadeira|brinks|sqn|so que nao|digo|quer dizer|na verdade|corrigindo|ops|errei|(?:ja|nao) (?:paguei|fiz|fui|comprei|mandei)|so depois que|seria (?:bom|legal|otimo|uma boa|melhor))\b|\bdeixa (?:para|pra) la\b|\bdeixa(?: quieto)?\s*[.!]*$|\bespera(?: ai)?\s*[.!]*$/;
// "se o João confirmar, coloca ...": numa tarefa, dentro do nome, é o próprio nome ("ver se o pacote chegou")
const RE_CONDICIONA = /\b(?:talvez|acho que|caso|se|quando)\b|\bnao\b(?!\s+(?:esquecer|perder|faltar|deixar|atrasar)\b)/;
// o nome é uma referência à conversa ("cria uma tarefa disso aí", "com o que eu falei") ou nem é um nome ("cria uma tarefa é fácil")
const RE_REFERENCIA = /^(?:q|eu|como|sobre|tenho|isso|isto|disso|disto|nisso|aquilo|daquilo|igual|e|eh|o que|oque|que nem|d?ess[ea]s?|dest[ea]s?|d?aquel[ea]s?|com isso|sobre isso|tudo isso|com o que|pr[oa] que|pelo que|a gente|quando|se|caso|[oa] mesm[oa]|mesm[oa])\b|\bcomo (?:concluid|cancelad|feit|resolvid|pront)[oa]s?\b|\b(?:isso|disso) ai\b/;
// dias que o leitor de datas ainda não entende (ele fica com hoje, ou com o dia desta semana)
const RE_DIA_SEM_LEITURA = new RegExp(`\\b(?:semana que vem|proxima semana|outra semana|semana seguinte|(?:fim|final) d[ea] semana|mes que vem|proximo mes|(?:fim|final|comeco|inicio|meio) d[eo] (?:mes|ano)|ano que vem|proximo ano|feriado)\\b|\\bdaqui(?: a)? (?:\\d+|${NUM}) (?:mes|meses|anos?|${DIAS})s?\\b|\\bam(?:n|h)[a-z]{0,4}\\b|\\bamanh(?:[^a\\s\\d][a-z]?)?\\b|\\bhje\\b|\\b(?:${MESES}),? dia \\d`);
const RE_QUE_VEM = new RegExp(`\\b(?:${DIAS})(?:[\\s-]*feira)? que vem\\b|\\bproxim[oa] (?:${DIAS})\\b`);
// sobras de horário dentro do nome do evento: "Reunião das 10h", "Almoço e meia", "Reunião às três", "Reunião por 2 horas", "Reunião 9", "Dentista a partir"
const RE_HORA_NO_NOME = new RegExp(`\\b\\d{1,2}\\s?h(?:\\d{2})?\\b|\\b\\d{1,2}:\\d{2}\\b|\\b\\d{1,2}-\\d{1,2}\\b|\\b\\d{1,3}\\s?(?:min|minutos?|horas?|hrs?|hs)\\b|\\be (?:meia|\\d{2})\\b|\\bduracao\\b|\\bate\\b|\\bas (?:${NUM})\\b|\\b(?:\\d{1,2}|${NUM})$|\\b(?:entre|das|as|umas|daqui|por|por volta|la pelas|antes|depois|a partir|agora|matina|cedo|ess[ea]|est[ea]|outr[oa]|proxim[oa])$|(?<!\\bcafe )\\bda (?:manha|tarde|noite|madrugada)$`);
// o que não é nome de evento: outra pergunta ou outro pedido junto, "de novo", "que foi adiado" (pode já existir na agenda), "de cada mês"
const RE_NAO_E_NOME = /\b(?:o que|qual|quais|cade)\b|\be me\b|\bde novo$|\bque (?:mudou|foi|era|estava)\b|\bsem ser\b|\b[oa] outr[oa]\b|\bcada (?:dia|semana|mes|ano)\b/;
// "dentista na cor verde amanhã às 10h": a cor dita no meio ficou no nome (no fim da frase, ela já saiu: cor.js)
const RE_COR_NO_NOME = new RegExp(`\\b(?:na|com a|de) cor\\b|\\bem ${PALAVRA_DE_COR}$`);
const COMANDO = '(?:cancel[ae]|desmarca|desmarque|apag(?:a|ue)|exclu[ia]|remov[ae]|mud[ae]|alter[ae]|remarca|remarque|reagend[ae]|adi[ae]|antecip[ae]|tir[ae]|cri[ae]|coloca|coloque|marca|marque|adicion[ae]|bot[ae]|poe|ponha|anot[ae]|avis[ae]|mand[ae]|lembr[ae]|convid[ae]|confirm[ae]|lig(?:a|ue)|conclu[ia])';
const RE_COMANDO_NO_COMECO = new RegExp(`^${COMANDO}\\b`);
const RE_COMANDO_NO_MEIO = new RegExp(`(?:\\be|[,;.!])\\s+(?:(?:depois|tambem|ja|ai|me)\\s+)*${COMANDO}\\b|\\b(?:outra|nova) tarefa\\b|\\b(?:outro|novo) (?:evento|compromisso)\\b`);
const RE_SEMANA_ESTRANHA = new RegExp(`\\b(?:${DIAS})\\s+(?:\\d{1,2}\\b(?!\\s?(?:h|:|e meia\\b))|(?:feria|fiera|fera|feia|fira)\\b)`);
// um dia que ficou no nome: "Dentista sexta", "Dentista dia vinte", "Pagar o boleto até quinze de janeiro", "Remédio todo". "a segunda via do boleto" é ordem.
const RE_DIA_NO_NOME = new RegExp(`\\b(?:hoje|amanha|(?:${DIAS})(?!\\s+(?:vez|vezes|via|parte|opcao|etapa|fase|temporada|rodada|tentativa|edicao|mao|guerra|pessoa|parcela|prestacao|mensalidade|dose|metade|versao)\\b))\\b|\\bdia (?:\\d{1,2}|${NUM})\\b|\\b\\d{1,2}/\\d{1,2}\\b|\\b(?:\\d{1,2}|${NUM}) (?:de )?(?:${MESES})\\b|\\bate (?:o |a )?(?:dia|fim|final|${NUM}|${MESES}|natal|ano novo|carnaval|pascoa)\\b|\\bantes d[aeo] (?:natal|ano novo|reveillon|carnaval|pascoa|feriado|ferias|${MESES})\\b|\\b(?:tod[oa]s?|cada)(?:$| (?:os |as )?(?:dias?|semanas?|mes|manhas?|tardes?|noites?)\\b)`);
// um prazo que o Google Tarefas não recebeu e ficou no nome: "pagar o boleto no natal", "... essa semana", "... daqui uns dias"
const RE_PRAZO_NO_FIM = /\b(?:(?:n[ao]|depois d[ao]|ate [oa]?) ?(?:natal|reveillon|vespera|carnaval|pascoa|ano novo)|n?ess[ea] (?:semana|mes|ano)|n?est[ea] (?:semana|mes|ano)|semana passada|(?:nos )?proximos dias|daqui uns dias|mais tarde|agora)$/;
// dois pedidos no nome da tarefa, ou a tarefa é de outra pessoa: "... e me cobra", "não, pro Pedro: ..."
const RE_OUTRO_RECADO = /\be me [a-z]+\b|^nao[,.:]|\bagenda d[aeo]s?\b|\be (?:mostra|lista|ve) (?:as |os |a |o )?minhas?\b|\be outr[oa]\s*(?::|pr[ao]\b|para\b|de\b)/;
const QUANTOS = { duas: 2, dois: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10 };
/** "cria duas tarefas: X e Y" lida como uma só */
const contaNaoBate = (t, n) => { const m = /\b(\d{1,2}|duas|dois|tres|quatro|cinco|seis|sete|oito|nove|dez) (?:novas? |novos? )?(?:tarefas|eventos|compromissos)\b/.exec(t); return Boolean(m) && (QUANTOS[m[1]] ?? Number(m[1])) !== n; };
// a palavra que ligava o nome ao dia ficou no nome: "revisar a proposta antes" (de sexta), "pagar o cartão lá pelo" (dia 10)
const RE_PONTA_DE_PRAZO = /\b(?:antes|depois|a partir|perto|la pel[oa]|desde|por volta|entre)$/;
// "levar o lixo, lavar a louça, tudo para amanhã": um prazo para todas, não uma tarefa "Tudo"
const RE_TODAS_JUNTAS = /(?:^|[-,;(]\s*)(?:tudo|amb[oa]s|tod[oa]s(?: elas| eles)?|(?:as|os) (?:duas|dois|tres|quatro))$/;
// uma repetição que a leitura não pega: "reunião quinzenal", "academia 3x por semana", "niver todo ano"
const RE_REPETE_NO_NOME = /\b(?:tod[oa]s? (?:ano|anos|os anos|\w+ dia util)|\d ?(?:x|vez(?:es)?) (?:por|na|no) (?:semana|mes|dia)|dia sim|(?:quinzenal|semanal|mensal|anual|bimestral)(?:mente)?|diari[oa](?:mente)?)\b/;
const RE_DE_TANTO_EM_TANTO = new RegExp(`\\bde (\\d{1,3}|${NUM}) em \\1\\b|\\ba cada\\b`);
const RE_DIA_DITO = new RegExp(`\\b(?:hoje|amanha|${DIAS}|diariamente|dia \\d{1,2}|\\d{1,2} (?:de )?(?:${MESES})|\\d{1,2}/\\d{1,2}|tod[oa]s? (?:os |as )?dias?|(?:daqui(?: a)?|em|dentro de) (?:\\d{1,3}|${NUM}) (?:dias?|semanas?))\\b`);
const RE_FESTA = /\b(?:natal|reveillon|vespera|carnaval|pascoa|ano novo)\b/;
const RE_TEMPO_RELATIVO = new RegExp(`\\b(?:daqui(?: a)?|em|dentro de)\\s+(?:uns |umas )?(?:\\d{1,3}|${NUM}|meia)\\s?(?:h|hs|horas?|min\\w*)\\b(?: e meia\\b)?`, 'g');
const RE_MES_DITO = new RegExp(`\\b(?:${MESES})\\b|\\b\\d{1,2}/\\d{1,2}\\b`);
const RE_ANO_DITO = /\b20\d{2}\b|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/;
const RE_REPETE_DITO = /\b(?:tod[oa]s?|cada|diariamente)\b/;

const RE_LEMBRA_DATA = new RegExp(`[\\dºª°]|\\b(?:${MESES}|jan|fev|abr|jun|jul|ago|dom|ter|semanas?|mes|meses|anos?|comeco|inicio|fim|final|proxim\\w*|feriado|dia|dias|natal|vespera)\\b`);
/** Distância de edição até 2 (o bastante para "amanhaa", "segnda", "quita"). */
function quase(a, b) {
  if (Math.abs(a.length - b.length) > 2) return false;
  let linha = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const nova = [i];
    for (let j = 1; j <= b.length; j += 1) nova[j] = Math.min(linha[j] + 1, nova[j - 1] + 1, linha[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    linha = nova;
  }
  return linha[b.length] <= (b.length >= 6 ? 2 : 1);
}
const lembraData = (nome) => RE_LEMBRA_DATA.test(nome) || palavras(nome).some((p) => p.length >= 4 && ['amanha', ...SEMANA].some((d) => quase(p, d)));

/** As horas ditas na frase: [{ h, m }], m null quando não foi dito ("às 14h"). */
function horasDitas(norm) {
  const t = norm.replace(RE_TEMPO_RELATIVO, ' ');
  const achadas = [];
  for (const m of t.matchAll(/\b(\d{1,2})(?:\s?(?:hs?|horas?|hrs?)(?:\s?(\d{2})\b)?|:(\d{2}))(?![a-z\d])/g)) achadas.push({ h: Number(m[1]), m: m[2] ?? m[3] ? Number(m[2] ?? m[3]) : null });
  for (const m of t.matchAll(/\b(?:as|ate as|pelas|umas)\s+(\d{1,2})\b(?!\s?(?:h|:|\/|\d))/g)) achadas.push({ h: Number(m[1]), m: null });
  for (const m of t.matchAll(/\b(\d{1,2}) da (?:manha|tarde|noite|madrugada)\b/g)) achadas.push({ h: Number(m[1]), m: null });
  if (/\bmeio[- ]?dia\b/.test(t)) achadas.push({ h: 12, m: null });
  if (/\bmeia[- ]?noite\b/.test(t)) achadas.push({ h: 0, m: null });
  return achadas;
}

/** O que cada item lido marca no calendário: { chave, semana, dia, mes, repete }. */
function marcaDe(i, fuso) {
  if (i.inicio instanceof Date) { const p = partesNoFuso(i.inicio, fuso); return { chave: chaveDoDia(i.inicio, fuso), semana: p.semana, dia: p.dia, mes: p.mes, repete: i.repete ?? null }; }
  if (!i.prazo) return null;
  const [ano, mes, dia] = i.prazo.split('-').map(Number);
  return { chave: i.prazo, semana: new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay(), dia, mes, repete: null };
}
/** O intervalo ("a cada 2 semanas") vira a repetição simples, e o começo e o fim ("a partir de sexta", "até 15/01", "só esse mês") saem: as conferências são sobre os dias e a hora. null = o fim lido não é o dito. */
function semIntervaloNemFim(t, itens) {
  const todas = itens.filter((i) => i.repete).map((i) => i.repete); const [r] = todas;
  if (!r) return t;
  if (todas.some((x) => Boolean(x.until) !== Boolean(r.until) || (x.every ?? 1) !== (r.every ?? 1))) return null; // "academia toda segunda 7h e natação toda terça 19h até março": o fim é dos dois?
  let n = tirarComeco(trocarIntervalos(t, () => r.kind !== 'daily').n);
  if (r.until) {
    const f = tirarFim(n); n = f.n;
    if (!f.achou || f.dias.some((d) => d !== partesDe(r.until).dia)) return null;
  }
  return n.replace(/\s+/g, ' ').trim();
}
/** Todo dia dito fora do nome ("amanhã", "sexta", "dia 10", "20/12") é o dia de algum item lido? */
function diasBatem(t, marcas, agora, fuso) {
  const p = partesNoFuso(agora, fuso);
  const daqui = (n) => { const d = somarDias(p, n); return `${d.ano}-${String(d.mes).padStart(2, '0')}-${String(d.dia).padStart(2, '0')}`; };
  const algum = (f) => marcas.some(f);
  let r = t;
  if (/\bdepois de amanha\b/.test(r)) { if (!algum((m) => m.chave === daqui(2))) return false; r = r.replace(/\bdepois de amanha\b/g, ' '); }
  if (/\bamanha\b/.test(r) && !algum((m) => m.chave === daqui(1))) return false;
  if (/\bhoje\b/.test(r) && !algum((m) => m.chave === daqui(0))) return false;
  if (RE_REPETE_DITO.test(r) && !algum((m) => m.repete)) return false;
  if (!algum((m) => m.repete?.kind === 'weekdays')) for (const m of r.matchAll(new RegExp(`\\b(${DIAS})s?\\b`, 'g'))) if (!algum((x) => (x.repete?.kind === 'weekly' ? diasDaRepeticao(x.repete) : [x.semana]).includes(SEMANA.indexOf(m[1])))) return false;
  for (const m of r.matchAll(/\bdia (\d{1,2})\b(?!\s?(?:h|:))/g)) if (!algum((x) => (x.repete?.kind === 'monthly' ? x.repete.day : x.dia) === Number(m[1]))) return false;
  for (const m of r.matchAll(new RegExp(`\\b(\\d{1,2}) de (${MESES})\\b`, 'g'))) if (!algum((x) => x.dia === Number(m[1]) && x.mes === MES.indexOf(m[2]) + 1)) return false;
  for (const m of r.matchAll(/\b(\d{1,2})\/(\d{1,2})\b/g)) if (!algum((x) => x.dia === Number(m[1]) && x.mes === Number(m[2]))) return false;
  return true;
}

/**
 * @param {{ texto: string, itens: Array<{ titulo: string, inicio?: Date, prazo?: string|null, duracaoMin?: number, repete?: object }>, agora: Date, fuso: string, resposta?: boolean }} p
 *   tarefa: traz `prazo` ("aaaa-mm-dd" ou null); evento: traz `inicio`, ou só o título quando falta o horário
 *   `resposta`: o texto é a resposta ao "qual é o dia e o horário?" (o nome já foi conferido no pedido)
 *   `diaSabido`: o dia já tinha sido dito antes desta resposta
 * @returns {null | 'conversa' | 'mostrar'}
 */
export function leituraDuvidosa({ texto, itens, agora, fuso, resposta = false, diaSabido = false }) {
  const claro = padronizar(texto);
  const t = semIntervaloNemFim(normChars(claro.replace(/\s*\n\s*/g, ' ; ')).replace(/\s+/g, ' ').trim(), itens);
  if (t === null) return 'conversa';
  const nomes = itens.map((i) => normChars(String(i.titulo ?? '')).replace(/\s+/g, ' ').trim());
  const eTarefa = itens.map((i) => 'prazo' in i);
  const ditas = palavras(t);
  const dono = ditas.map(() => null);
  let condicao = t;
  if (!resposta) {
    for (const n of itens.keys()) {
      const nome = palavras(nomes[n]);
      // o mesmo compromisso em dois dias ("toda segunda e quarta") tem o nome dito uma vez só
      if (nomes.indexOf(nomes[n]) === n && !marcarNome(ditas, nome, dono, n, { emDois: !eTarefa[n] })) return 'conversa';
      if (nome.every((p) => FORA_DO_NOME.test(p))) return 'conversa'; // "cria uma tarefa sem prazo", "cria uma tarefa para amanhã": falta o nome
      if (RE_REFERENCIA.test(nomes[n]) || RE_COMANDO_NO_MEIO.test(nomes[n]) || RE_DIA_NO_NOME.test(nomes[n])) return 'conversa';
      if (!eTarefa[n] && (RE_HORA_NO_NOME.test(nomes[n]) || RE_NAO_E_NOME.test(nomes[n]) || RE_COR_NO_NOME.test(nomes[n]) || RE_COMANDO_NO_COMECO.test(nomes[n]))) return 'conversa';
      if (RE_OUTRO_RECADO.test(nomes[n]) || RE_PONTA_DE_PRAZO.test(nomes[n]) || RE_TODAS_JUNTAS.test(nomes[n]) || (eTarefa[n] && RE_PRAZO_NO_FIM.test(nomes[n])) || (!eTarefa[n] && /\b(?:seg|qua|qui|sex|sab)\b|^(?:as|ate|das) \d|\bem diante$/.test(nomes[n]))) return 'conversa';
      if (/,[^,]+\?\s*$/.test(t) && /,[^,]+$/.test(nomes[n]) && t.replace(/[\s?!.]+$/, '').endsWith(nomes[n].split(',').pop().trim())) return 'conversa'; // "dentista sexta às 10h, dá conflito?"
      if (eTarefa[n]) condicao = condicao.replace(nomes[n].split(/[,;.!?]/)[0], ' ');
    }
    const fora = ditas.map((p, i) => ({ p, i })).filter(({ i }) => dono[i] === null);
    // "que" só em "sexta que vem", "que vence dia 5" e "preciso que"
    const cabe = ({ p, i }) => (p === 'que' ? /^(?:vem|vence)$/.test(ditas[i + 1] ?? '') || /^(?:preciso|quero|queria|gostaria|tenho|tem)$/.test(ditas[i - 1] ?? '') : /^(?:ess|est)[ea]s?$/.test(p) ? /^(?:tarefas?|eventos?|compromissos?)$/.test(ditas[i + 1] ?? '') : p === 'isso' || p === 'isto' ? /^(?:na|no|em)$/.test(ditas[i + 1] ?? '') : FORA_DO_NOME.test(p));
    if (!fora.every(cabe)) return 'conversa';
    // "pagar o MEI e o DAS", "reunião no bloco A": uma ponta do nome que o leitor tomou por ligação
    const fim = ditas.slice(dono.findLastIndex((d) => d !== null) + 1);
    if (fim.length && fim.every((p) => LIGACAO.test(p))) return 'conversa';
  }
  if (!resposta && contaNaoBate(t, itens.length)) return 'conversa';
  if (RE_DESISTE.test(t) || RE_CONDICIONA.test(condicao) || RE_DIA_SEM_LEITURA.test(t) || RE_DE_TANTO_EM_TANTO.test(t)) return 'conversa';
  // a frase sem os nomes: só o pedido, a data e a hora
  const semNomes = resposta ? t : (() => { const so = [...t.matchAll(RE_PALAVRA)]; let s = ''; let ate = 0; so.forEach((m, k) => { if (dono[k] !== null) { s += `${t.slice(ate, m.index)}`; ate = m.index + m[0].length; } }); return (s + t.slice(ate)).replace(/\s+/g, ' ').trim(); })();
  const marcas = itens.map((i) => marcaDe(i, fuso)).filter(Boolean);
  const eventos = itens.filter((i) => i.inicio instanceof Date);
  const semDataLida = itens.every((i, n) => !eTarefa[n] && !(i.inicio instanceof Date)); // ainda falta o horário: nada a comparar
  if (!semDataLida && !diasBatem(semNomes, marcas, agora, fuso)) return 'conversa';
  const horas = horasDitas(semNomes);
  // "ler os capítulos 3 a 5", "correr 5 km em 30 min": numa tarefa, o número fora do nome tem de ser do dia ou da hora
  if (!resposta && eTarefa.every(Boolean)) {
    if (/\b(?:em|daqui(?: a)?|dentro de) \w+ (?:min\w*|horas?|h)\b/.test(semNomes)) return 'conversa';
    const resto = semNomes.replace(/\b(?:dia|as|das|pelas|em|daqui|daqui a|dentro de) \d{1,3}\b/g, ' ').replace(new RegExp(`\\b\\d{1,2} (?:de )?(?:${MESES})\\b`, 'g'), ' ').replace(/\b\d{1,2}(?:\/\d{1,2}(?:\/\d{2,4})?|\s?h(?:\d{2})?|:\d{2}| horas?| da (?:manha|tarde|noite))\b|\b20\d{2}\b|\b\d{1,2}[.)]/g, ' ').replace(/\b\d{1,2} (?:novas? |novos? )?tarefas\b/g, ' ');
    if (/\d/.test(resto)) return 'conversa';
  }
  if (eventos.length) {
    // "às 12 da noite" não é meio-dia; "20h 15 anos da Bia" não é 20:15; "10h de Brasília" é outro fuso
    if (/\b12\s?(?:h|horas)? da (?:noite|madrugada)\b|\b\d{1,2}\s?h \d{2} (?!min|horas|d[aeo]s? |n[oa]s? |com |e |hoje|amanha)[a-z]|(?:\dh?|\bhoras?|\bhorario) de brasilia\b/.test(t)) return 'conversa';
    if (eventos.some((e) => e.repete) && !eventos.every((e) => e.repete)) return 'conversa'; // "remédio 8h e 20h todo dia"
    if (/\bentre\s+(?:as\s+)?\d/.test(t) || RE_SEMANA_ESTRANHA.test(t)) return 'conversa';
    if (nomes.some((n) => RE_FESTA.test(n)) && !new RegExp(`\\b(?:hoje|amanha|${DIAS}|dia \\d|\\d{1,2} de|\\d{1,2}/\\d)`).test(semNomes)) return 'conversa'; // "ceia no natal às 20h"
    // "dentista amanhã às 3" não é de madrugada
    if (eventos.some((e) => { const { hora } = partesNoFuso(e.inicio, fuso); return hora >= 1 && hora <= 5; }) && !/\b(?:madrugada|manha|cedo)\b|\b0\d(?::|h)/.test(t)) return 'conversa';
    const hoje = chaveDoDia(agora, fuso);
    if (RE_QUE_VEM.test(t) && marcas.some((m) => m.chave === hoje)) return 'conversa';
    // toda hora dita tem de ser o começo ou o fim de algum evento lido
    const marcos = eventos.flatMap((e) => [e.inicio, ...(e.duracaoMin ? [new Date(e.inicio.getTime() + e.duracaoMin * 60_000)] : [])]).map((d) => { const p = partesNoFuso(d, fuso); return { h: p.hora, m: p.minuto }; });
    const bate = (x) => marcos.some((k) => (k.h === x.h % 24 || k.h === (x.h + 12) % 24) && (x.m === null ? k.m === 0 || !horas.some((y) => y.h === x.h && y.m === k.m) : x.m === k.m));
    if (!horas.every(bate)) return 'conversa';
    if (/\d\s?(?:h|horas?)? e meia\b|\bmeio[- ]dia e meia\b/.test(t) && !marcos.some((k) => k.m === 30)) return 'conversa';
    const relativo = Boolean(semNomes.match(RE_TEMPO_RELATIVO));
    if (!horas.length && !relativo) return 'mostrar'; // "sexta de manhã" virou 08:00: a hora é um palpite
    // nenhum dia dito: vale hoje ("podcast às 19h"), menos quando o nome guarda algo que lembra uma data ("dentista 2ª 10h", "dentista amanhaa 10h")
    if (!diaSabido && !relativo && !RE_DIA_DITO.test(semNomes) && (resposta || nomes.some(lembraData))) return 'mostrar';
    if (nomes.some((n) => RE_REPETE_NO_NOME.test(n)) || itens.some((i) => i.palpite)) return 'mostrar'; // "reunião dia 10 às 9h sobre o filtro a cada 3 meses": o intervalo pode ser do nome
  }
  if (/\bmeia[- ]?noite\b/.test(t)) return 'mostrar'; // "sábado à meia-noite": o começo ou o fim do sábado?
  // "dia 16" dito no próprio dia 16 vira o mês que vem; "o extrato de 12/12" vira prazo do ano que vem
  for (const i of itens) {
    const quando = i.inicio instanceof Date ? i.inicio.getTime() : i.prazo ? Date.parse(`${i.prazo}T12:00:00Z`) : null;
    if (quando === null || i.repete) continue;
    const dias = (quando - agora.getTime()) / DIA_MS;
    if ((dias > 27 && !RE_MES_DITO.test(t) && !/\bdaqui\b|\bem \d+ (?:dias|semanas)\b/.test(t)) || (dias > 300 && !RE_ANO_DITO.test(t))) return 'mostrar';
  }
  return null;
}

/** A hora dita num pedido de tarefa ("pagar o cartão amanhã às 10h"): o Google Tarefas só guarda o dia. null = nenhuma. */
export function horaDita(texto, titulos = []) {
  let t = normChars(padronizar(texto));
  for (const n of titulos) t = t.replace(normChars(n), ' ');
  const [x] = horasDitas(t);
  return x ? `${String(x.h).padStart(2, '0')}:${String(x.m ?? 0).padStart(2, '0')}` : null;
}

const RE_ENCHIMENTO = /^(?:(?:as|a|o|e|eh|pode(?: ser)?|por favor|pfv|pf|vai ser|fica|sera|marca|coloca|bota|poe|la|pelas|umas|isso|entao|hm+|ah|sim|ok|beleza|blz|no|na|em|dia|de|da|do|para|pra|obrigad[oa]|valeu|yui)(?:[\s,.!]+|$))*$/;
/** A resposta ao "qual é o dia e o horário?" trouxe só o dia e a hora? (`sobra`: o que o leitor de datas não usou) */
export const soQuando = (sobra) => RE_ENCHIMENTO.test(normChars(String(sobra ?? '')).replace(/[?!.,;:]+/g, ' ').replace(/\s+/g, ' ').trim());
