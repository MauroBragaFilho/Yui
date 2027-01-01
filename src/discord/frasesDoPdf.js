/**
 * As frases sobre o PDF (ou o documento do Office) da conversa: quando a fala cita o arquivo, quando só continua o assunto e quando pede outra coisa. Por código, sem IA e sem dependência.
 *
 * Reler o arquivo desliga as ferramentas daquela resposta, então o erro caro é tomar "liga a luz?" ou "bota leite na lista" por pergunta sobre o documento.
 * Por isso a regra é fechada: sem um sinal claro do documento, a resposta é "não", e a pessoa ainda pode dizer "no PDF".
 */
/** A fala sem acento, em minúsculas, sem menções, com as abreviações mais comuns por extenso. */
export function normalizar(s) {
  return String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/<[@#][!&]?\d+>/g, ' ')
    .replace(/\bo ?q(?:ue)?\b|\boque\b/g, 'o que').replace(/\bq\b/g, 'que').replace(/\bqto\b/g, 'quanto').replace(/\bqdo\b/g, 'quando').replace(/\b(?:pfv|pfvr)\b/g, 'por favor').replace(/\btbm\b/g, 'tambem')
    .replace(/\s+/g, ' ').trim();
}

const DETERMINANTE = '(?:[oa]s?|[dn][oa]s?|ao|pel[oa]|(?:d|n)?ess[ea]s?|(?:d|n)?est[ea]s?|(?:d|n)?aquel[ea]s?|meus?|minhas?)';
const COISA = '(?:documento|arquivo|anexo|contrato|boleto|edital|apostila|relatorio|fatura|nota fiscal|laudo|curriculo|manual|artigo|extrato|proposta|orcamento|regulamento|holerite|contracheque|tcc)s?';
const NUMERO = '(?:\\d+|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez)';

const ABERTURA = '^(?:(?:yui|ei|oi|por favor|entao|agora|ok|certo|beleza|boa|show|e|ai|ja|me|mim|pode|poderia|consegue|voce|vc|quero que|queria que|tem como|da pra|da para)[\\s,!]+)*';
const PARA_ALGUEM = /\b(?:pro|pra|para [oa]|para|ao?)\s+(?!mim\b|eu\b|gente\b|nos\b|\w+r\b)[a-z]\w+/;

/** "Me manda um resumo", "faz uma lista com os prazos": o verbo é de ação, mas o que ela quer é ler. */
const FAZER_LEITURA = new RegExp(`${ABERTURA}(?:mand[ae]r?|ger[ae]r?|cri[ae]r?|fa[zc]a?|fazer|da|de|dar|mont[ae]r?) (?:(?:pra|para) mim |aqui |so )?(?:(?:um|uma|os?|as?) )?(?:\\w+ )?(?:resum|analise|explica|pontos|topicos|traducao|trecho|(?:lista|tabela|texto)(?: \\w+)? (?:com [oa]s?|d[oa]s?) )`);
const LUGAR_DE_VOZ = '(?:call|canal|chamada|voz|sala)';
const PEDE_ACAO = [
  new RegExp(`${ABERTURA}(?:lembr[ae]r?(?! (?:qual|quais|quant|quem|quando|onde|o que|se ))|agend[ae]r?|marc[ae]r?|marque|anot[ae]r?|toc[ae]r?|toque|ger[ae]r?|cri[ae]r?|fa[zc]a?|fazer|mont[ae]r?|convert\\w*|transform\\w*|baix[ae]r?|salv[ae]r?|envi[ae]r?|mand[ae]r?|apag[ae]r?|apague|delet[ae]r?|exclu[ia]r?|desenh[ae]r?|cancel[ae]r?|desmar\\w+|bot[ae]r?|coloc[ae]r?|coloque|poe|ponha|adicion[ae]r?|inclu[ia]r?|tir[ae]r?|remov[ae]r?|lig[ae]r?|ligue|deslig[ae]r?|desligue|acend[ae]r?|apagu?[ae]|aument[ae]r?|diminu[ia]r?|abaix[ae]r?|paus[ae]r?|pul[ae]r?|procur[ae]r?|busc[ae]r?|busque|ach[ae]r?|compr[ae]r?|avis[ae]r?|acord[ae]r?|cham[ae]r?|respond[ae]r?|vem|venha|col[ae]r?)\\b(?! ser\\b)`),
  new RegExp(`${ABERTURA}pesquis[ae]r?\\b(?! n(?:[oa]s?|ess[ea]|est[ea])\\b)`),
  new RegExp(`${ABERTURA}(?:entr[ae]r?|sa[ie]r?)\\b(?:.*\\b${LUGAR_DE_VOZ}\\b|(?: (?:dai|daqui|agora))?[\\s.!?]*$)`),
  /\bme lembr[ae]\b(?! (?:qual|quais|quant|quem|quando|onde|o que|se ))|\b(?:na|minha|pra|para a) agenda\b|\b(?:n[oa]s?|uma?|como) (?:lembretes?|tarefas?)\b|\b(?:n[oa]|minha) lista\b|\b(?:no|meu) calendario\b(?! d)/,
  /\b(?:pesquis|procur|busc|ach|olh|ve|veja|ver|confer)\w* (?:[\w,]+ ){0,5}?(?:(?:na|pela) (?:web|internet)|no google)\b/,
  /\b(?:fa[zc]|cri|ger|mont|vir|transform|pass|export|salv|mand|envi|convert)\w* (?:[\w,]+ ){0,5}?(?:um|outro|novo|em|pra|para) pdf\b/,
];
const quemLe = (t) => FAZER_LEITURA.test(t) && !PARA_ALGUEM.test(t) && !PEDE_ACAO[3].test(t);
/** A fala pede para ela FAZER algo (agendar, lembrar, tocar, mandar...), o que precisa das ferramentas? */
export function pedeAcao(texto) {
  const t = normalizar(texto);
  return !quemLe(t) && PEDE_ACAO.some((re) => re.test(t));
}

const LER = /\b(?:resum\w*|revis[ae]|explic\w*|ler|le|leia|leu|rele\w*|abre|mostr[ae]|(?<!\b(?:a|da|na|de|uma) )list[ae]|traduz\w*|analis[ae]|detalh\w*|compar[ae]|confer[ei]|confira|verifi\w*|extra[ia]\w*|diz|dizia|fala|falava|cit[ae]|menciona|consta|transcrev\w*|calcul[ae]|interpret[ae]|olha|ve|veja|pesquis[ae])\b/;
const INTERROGA = /\b(?:qual|quais|quant[oa]s?|quem|quando|onde|como|por ?que|o que|que|do que|tem|ha|existe)\b/;
const PERGUNTA = /\?|^(?:(?:yui|e|mas|entao|ok|certo|agora|boa|show|ai|por favor)[\s,]+)*(?:e (?:[oa]s?|[dn][oa]s?|se|sobre|quanto) |(?:qual|quais|quant|quem|quando|onde|como|por ?que|o que|do que|sobre o que|tem|ha|existe|cabe|posso|pode|preciso|(?:quero|queria|gostaria de) saber)\b)|\b(?:quando|quanto|quem|onde)[\s.!]*$/;
const pareceLeitura = (t) => LER.test(t) || INTERROGA.test(t) || PERGUNTA.test(t) || quemLe(t);

const PDF_CERTO = /\b(?:[oa]|[dn]o|ao|pelo|n?esse|n?este|d?esse|d?este|n?aquele|d?aquele|meu|seu) (?:(?:ultimo|mesmo|tal|primeiro|segundo) )?pdfs?\b/;
const CITA_DOCUMENTO = new RegExp(`\\b${DETERMINANTE} (?:\\w+ )?${COISA}\\b(?! ${NUMERO}\\b)`);
/** As partes de um documento. As do Office (aba, coluna, slide...) só contam quando o arquivo da conversa é dele: "tem aba aberta no navegador?" não é sobre o PDF. */
const partes = (office) => {
  const parte = `(?:${office ? 'slides?|abas?|colunas?|linhas?|' : ''}paginas?|pags?\\.?|pgs?\\.?|clausulas?|capitulos?|paragrafos?|artigos?|secao|secoes|itens|item|anexo)`;
  return {
    parte,
    cita: new RegExp(`\\b(?:${parte} ${NUMERO}|(?:primeir[oa]|segund[oa]|terceir[oa]|ultim[oa]|proxim[oa]) (?:pagina|clausula|paragrafo|capitulo|artigo|parte|item))\\b(?! d[aeo]s? (?!${COISA}\\b|${parte}\\b|pdf\\b))`),
    soEla: new RegExp(`^(?:yui[\\s,]+)?(?:[oa]s? |n[oa]s? )?${parte} ${NUMERO}\\b(?: d[eoa]s? (?:${COISA}|pdf))?[\\s.!]*$`), // "na pág. 2", "a cláusula 5 do contrato"
  };
};
const DO_PDF = partes(false);
const DO_OFFICE = partes(true);
/** Pergunta geral sobre PDF ou documentos, ou o arquivo só como lembrança: não é pedido de leitura. */
const GERAL = /\bcomo (?:eu |que eu |e que eu |que |e que )?(?:se )?(?:fa[cz]\w*|cri\w*|mont\w*|convert\w*|junt\w*|edit\w*|abr\w*|envi\w*|mand\w*|salv\w*|baix\w*|transform\w*|assin\w*)\b|\b(?:nao abre|nao abriu|deixa (?:pra|para) la|deixa quieto|leitor de|editar|esquec\w*)\b/;

/** O boleto do e-mail, o que ela tem de pagar, o documento perdido: a palavra é a mesma, o assunto não é o arquivo mandado. */
const FORA_DO_ARQUIVO = /\b(?:e-?mails?|gmail|whatsapp|zap)\b|\b(?:paguei|perdi) (?:[oa]s?|meus?|minhas?) (?:boleto|fatura|documento)s?\b|^(?:(?:eu|ainda|ja|nossa|hoje|yui)[\s,]+)*(?:preciso|tenho (?:que|de)|vou ter (?:que|de)) (?:pagar|mandar|enviar|renovar|tirar|levar|entregar|assinar|buscar|imprimir)\b(?!.*\?)|\b(?:tiro|tirar|pego|pegar|emito|emitir) (?:a |uma )?(?:segunda|2a?) via\b/;

/** A fala cita o arquivo? 'pdf' (a palavra) | 'documento' (contrato, página 3...: só vale com um arquivo recente na conversa) | ''. `office`: há um documento do Office na conversa. */
export function citaOPdf(texto, { office = false } = {}) {
  const { cita, soEla } = office ? DO_OFFICE : DO_PDF;
  const t = normalizar(texto);
  if (!t || GERAL.test(t) || pedeAcao(t)) return '';
  if (/\bpdfs?\b/.test(t)) return PDF_CERTO.test(t) || /\bpdfs?\b.*\b(?:ele|nele|dele|isso)\b/.test(t) || new RegExp(`${ABERTURA}(?:resum|le |leia |ler |explica|traduz|analis)\\w* ?pdf\\b`).test(t) ? 'pdf' : '';
  if (FORA_DO_ARQUIVO.test(t)) return '';
  return (CITA_DOCUMENTO.test(t) && pareceLeitura(t)) || (cita.test(t) && (pareceLeitura(t) || soEla.test(t))) ? 'documento' : '';
}

const NOMES_DO_OFFICE = [
  ['excel', 'planilhas?|csv|xlsx?', 'excel'],
  ['word', 'docx?', 'word'],
  ['powerpoint', 'apresentac(?:ao|oes)|slides|pptx?', 'power ?point'],
].map(([tipo, arquivo, programa]) => [tipo, new RegExp([
  `\\b${DETERMINANTE} (?:\\w+ )?(?:${arquivo})\\b`, // "na planilha", "dessa última apresentação"
  `\\b(?:o|(?:n|d)?ess[ea]|(?:n|d)?est[ea]|meu) (?:${programa})\\b`, `\\b(?:arquivo|documento|anexo) (?:d[oe] |em )?(?:${programa})\\b`, // "no Word" e "do Excel" são o programa
  `${ABERTURA}(?:resum|le |leia |ler |explica|traduz|analis)\\w* ?(?:${arquivo}|${programa})\\b`,
].join('|'))]);
const NA_NUVEM = /\b(?:google|drive|sheets|docs|onedrive|online)\b/;
/** A fala cita o arquivo pelo tipo, e quer ler? 'excel' ("na planilha") | 'word' | 'powerpoint' ("nos slides") | ''. */
export function citaOffice(texto) {
  const t = normalizar(texto);
  if (!t || GERAL.test(t) || pedeAcao(t) || NA_NUVEM.test(t) || FORA_DO_ARQUIVO.test(t) || !pareceLeitura(t)) return '';
  return NOMES_DO_OFFICE.find(([, re]) => re.test(t))?.[0] ?? '';
}

const OUTRO_ASSUNTO = /\b(?:agenda|compromissos?|lembretes?|tarefas?|reuniao|reunioes|whatsapp|zap|e-?mails?|music\w*|radio|playlist|clima|previsao do tempo|vai chover|como (?:ta|esta) o tempo|noticias?|steam|youtube|twitch|lives?|que horas|(?:que (?:dia|data)|data) (?:e|eh) hoje|de hoje|imagem|imagens|fotos?|dolar|euro|bitcoin|cotacao|filmes?|series?|jogos?|games?|animes?|episodios?|videos?|receitas?|(?<!\b(?:valor|total|contas?|gastos?|gastei) (?:d[ae]|com)(?: a)? )luz|lampada|tomadas?|compras|grupo|servidor|call)\b/;
/** O que só se pergunta de um documento. */
const SINAL_DO_PDF = /\b(?:valor(?:es)?|total|prazos?|multas?|venc\w*|datas?|assin(?:a|am|ou|ado|ada|atura|aturas|ar)|clausulas?|paginas?|paragrafos?|capitulos?|secao|secoes|itens|item|trechos?|textos?|pontos? principa\w*|principais|topicos?|conclus\w*|anexos?|detalhes?|resum(?:o|e|a|ir|ida)|escrit[oa]s?|consta|menciona|preve|previst[oa]s?|exig\w*|obrigac\w*|obrigatori\w*|cancelamento|cancelar|rescis\w*|rescindir|reajust\w*|juros|parcelas?|garantia|validade|vigencia|inscri\w*|requisitos?|contrata(?:nte|do|da|ntes)|locador\w*|locatari\w*|emit\w*|beneficiari\w*|responsave\w*|autor(?:es|a)?|titulo|se trata|fala (?:sobre|d[eoa]s?|algo)|diz (?:sobre|d[eoa]s?|ai|algo)|(?:que|ele|ela) (?:mais )?(?:ele |ela )?(?:diz|fala))\b/;
const SINAL_DO_OFFICE = new RegExp(`${SINAL_DO_PDF.source}|\\b(?:abas?|colunas?|celulas?|slides?)\\b`);
/** "Faz um resumo do meu dia": o resumo é de outra coisa, não do que foi lido. */
const deOutraCoisa = (parte, sinal) => new RegExp(`\\b(?:resum(?:o|ao|inho|ida)|analise|explicacao) (?:(?:rapid[oa]|curt[oa]|breve|geral) )?(?:sobre|d[aeo]s?) (?!(?:${DETERMINANTE} )?(?:${COISA}\\b|${parte}\\b|tudo\\b|isso\\b|parte\\b|${sinal.source}))`);
const OUTRA_COISA_PDF = deOutraCoisa(DO_PDF.parte, SINAL_DO_PDF);
const OUTRA_COISA_OFFICE = deOutraCoisa(DO_OFFICE.parte, SINAL_DO_OFFICE);
/** Só valem numa pergunta de verdade ("o que é isso?", não "isso mesmo"). */
const SINAL_FRACO = /\b(?:isso|d?isso|nisso|nele|nela|certeza|dura|essa parte|a parte|sobre o que)\b/;
const FALA_COM_ELA = /\b(?:voce|vc|contigo|me (?:fala|diz|conta) (?:de|sobre|uma?))\b/;
/** Pedidos que só fazem sentido sobre o que acabou de ser lido. */
const DE_NOVO = new RegExp(`${ABERTURA}(?:tent[ae]r? (?:de novo|outra vez|novamente|mais uma vez)|de novo|le(?:ia)? de novo|rele(?:ia)?|continu[ae]|resum(?:e|a|ir)(?: (?:em|tudo|melhor|mais|isso|pra mim|ai)\\b.*)?|(?:explic|detalh|traduz|transcrev|analis)\\w*(?: (?:melhor|mais|isso|tudo|essa parte|pra mim|ai|(?:pra|para|pro) \\w+)){0,2}|mais detalhes|conta mais)[\\s.!?]*$`);

/** Sem citar o arquivo, a fala parece continuar a conversa sobre ele? Só serve logo depois de uma resposta sobre ele. `office`: ele é um documento do Office. */
export function continuaOPdf(texto, { office = false } = {}) {
  const SINAL = office ? SINAL_DO_OFFICE : SINAL_DO_PDF;
  const t = normalizar(texto);
  if (!t || t.length > 200 || /\bpdfs?\b/.test(t) || GERAL.test(t) || pedeAcao(t) || OUTRO_ASSUNTO.test(t) || FALA_COM_ELA.test(t) || FORA_DO_ARQUIVO.test(t) || (office ? OUTRA_COISA_OFFICE : OUTRA_COISA_PDF).test(t)) return false;
  if (DE_NOVO.test(t) || quemLe(t)) return true;
  if (SINAL.test(t)) return PERGUNTA.test(t) || LER.test(t) || t.split(' ').length <= 3;
  return PERGUNTA.test(t) && (SINAL_FRACO.test(t) || /^e se (?!.*\b(?:te|gente|voce)\b)(?:eu|ele|ela|nao|a|o)\b|^e sobre \w/.test(t));
}

const TIPO_FALADO = [
  ['pdf', 'pdf'], ['excel', 'planilha|excel|csv|xlsx?|aba|coluna|celula'], ['word', 'word|docx?'], ['powerpoint', 'apresentacao|power ?point|pptx?|slide'],
].map(([tipo, nomes]) => [tipo, new RegExp(`\\b(?:${nomes})s?\\b`)]);
/** O tipo de arquivo de que a fala dá pista ("no word", "na aba 2", "esse slide"), para escolher entre os lembrados: 'pdf' | 'excel' | 'word' | 'powerpoint' | ''. */
export const pistaDoTipo = (texto) => { const t = normalizar(texto); return TIPO_FALADO.find(([, re]) => re.test(t))?.[0] ?? ''; };

const SEM_NOME = /^(?:pdf|documento|arquivo|anexo|planilha|apresentacao|word|excel|csv|slides?|copia|final|novo|nova)$/;
/** A fala usa uma palavra do nome do arquivo ("qual a multa do contrato?" e contrato-aluguel.docx)? Só serve para escolher entre os lembrados. */
export function citaONome(texto, nome) {
  const palavras = new Set(normalizar(texto).split(/[^a-z0-9]+/));
  return normalizar(String(nome ?? '').replace(/\.[a-z0-9]+$/i, '')).split(/[^a-z]+/).some((p) => p.length >= 4 && !SEM_NOME.test(p) && palavras.has(p));
}

const DO_TIPO = 'pdf|planilha|excel|csv|xlsx?|word|docx?|apresentacao|power ?point|pptx?|slides?';
const ESQUECE = new RegExp(`${ABERTURA}(?:esquec[ae]|esquecer|deixa (?:pra|para) la|larga) ${DETERMINANTE} (?:${DO_TIPO}|${COISA})(?:[\\s,]+(?:${DO_TIPO}|ai|de antes|anterior|agora|por favor|yui))*[\\s.!]*$`);
/** "Esquece esse PDF": o tipo citado, 'todos' ("esquece esse arquivo") ou ''. Só o pedido direto e sozinho: "não esquece do boleto" e "esqueci o documento em casa" são outra conversa. */
export const pedeParaEsquecer = (texto) => (ESQUECE.test(normalizar(texto)) ? pistaDoTipo(texto) || 'todos' : '');
