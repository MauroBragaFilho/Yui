// Segredo de mensagem não vai à IA do resumo: o que parece senha, código de acesso, CPF ou cartão vira [oculto] antes de sair deste PC.
// É pela forma, não por certeza. Duas ideias: PERTO de "senha" ou "código", todo pedaço com cara de credencial (número de 4 dígitos ou mais, letra com número) some, escreva-se a frase como
// for; e o valor logo depois de ":", "=" ou "é" some mesmo sem número ("a senha é girassol"). Na dúvida esconde: o resumo só perde um número.
// Toda repetição tem limite: o texto é de outra pessoa e não pode travar a leitura.
const OCULTO = '[oculto]';
const ANTES = '(?<![\\p{L}\\p{N}])';
const DEPOIS = '(?![\\p{L}\\p{N}])';
const CODIGO_CERTO = 'c[oó]digos? (?:(?:de )?(?:verifica[cç][aã]o|acesso|seguran[cç]a|confirma[cç][aã]o|ativa[cç][aã]o|autentica[cç][aã]o|login)|do banco)';
const GATILHO = `${ANTES}(?:senhas?|password|passcode|pins?|tokens?|cvv|cvc|${CODIGO_CERTO})${DEPOIS}`;
// "código do pedido", "código postal", "código de barras": número que o resumo precisa contar
const CODIGO = `${ANTES}c[oó]digos?${DEPOIS}(?! (?:d[oae]s? )?(?:pedido|produto|pe[cç]a|barras?|rastreio|rastreamento|cliente|item|itens|nota|compra|curso|turma|processo|lei|fonte|postal|civil|penal|erro|artigo|loja|filial|servi[cç]o|material))`;
const DE_QUE = ' (?:d[oae]s?|n[oa]) (?:(?:meu|minha|seu|sua|teu|tua|nosso|nossa) )?[^\\s:=,;]{1,30}'; // "senha do meu wifi"
const QUAL = ` (?:nov[ao]s?|atual|provis[oó]ri[ao]|tempor[aá]ri[ao]|antig[ao]|cert[ao]|corret[ao]|aqui|agora|ess[ae]|est[ae]|é|eh|e|era|foi|ficou|virou|mudou|t[aá]|continua|pra|para)${DEPOIS}`;
const LIVRE = '(?:(?! e ) [\\p{L}\\p{N}-]{1,20}){0,8}?'; // "a senha que te falei ontem é ..."
const ENFEITE = '[*_~]{0,3}';
const MARCA = ` ?[:=]${ENFEITE}`;
const LIGA = `(?: ?[:=]| (?:é|eh|são)${DEPOIS})${ENFEITE}`;
const SEPARA = '(?:[ :=*_~>→–—-]|\\p{So}|\\uFE0F){1,8}';
const VALOR = '(["“\'‘][^"”\'’]{1,60}["”\'’]|\\d{1,4}(?:[ -]\\d{1,4}){1,7}(?![\\p{L}\\p{N}:/])|(?![:=*_~–—-]+(?: |$))(?:[^\\s,;]|[,;](?=\\S))+)';
const re = (fonte) => new RegExp(fonte, 'giu');

const COM_MARCA = re(`(${GATILHO}(?:${DE_QUE}|${QUAL}){0,4}?${ENFEITE}(?:${MARCA}){1,6} ?${ENFEITE})${VALOR}`);
const LONGE = re(`(${GATILHO}${LIVRE}${ENFEITE}(?:${LIGA}){1,6}(?:${QUAL}){0,2} ?${ENFEITE})${VALOR}`);
const FECHA_A_FRASE = re(`(${GATILHO}(?:${DE_QUE}|${QUAL}){0,3}? (?:é|eh) ${ENFEITE})${VALOR}`);
const SOLTO = re(`(${GATILHO}(?:${DE_QUE}|${QUAL}){0,4}${SEPARA})${VALOR}`);
const UM_CODIGO = re(`(${CODIGO}${LIVRE}${ENFEITE}(?:${LIGA}){1,6}(?:${QUAL}){0,2} ?${ENFEITE})${VALOR}`);
const CHEGOU_O_CODIGO = re(`(${ANTES}(?:chegou|recebi|manda|passa|segue) (?:(?:[oa]|um|seu|meu|teu) ){0,2}c[oó]digo )(\\d{4,8})(?![\\p{L}\\p{N}]|[.,:/-]\\d| d[oae]s? )`);
const NUMERO_ANTES = re(`(?<![\\p{L}\\p{N}.,/]|\\d-)(?:\\d{3}[ -]\\d{3}|\\d{4,8})(?= (?:(?:é|eh|e|como) (?:[oa]s? )?(?:(?:seu|sua|teu|tua|meu|minha|nosso|nossa) )?|de )(?:senha|c[oó]digo|pin|token)${DEPOIS})`);
// só na fala transcrita, que chega como "[áudio] texto": nela o segredo vem ditado, algarismo por algarismo: "a senha é 1, 2, 3, 4" ou "um, dois, três"
const ALGARISMO = '(?:\\d{1,4}|um|uma|dois|duas|tr[eê]s|quatro|cinco|seis|meia|sete|oito|nove|zero)';
const DITADO = re(`${ANTES}${ALGARISMO}(?:(?:, ?|\\. | e | |-)${ALGARISMO}){2,20}${DEPOIS}`);
const PEDE_SEGREDO = new RegExp(`(?:${GATILHO}|${CODIGO}|${ANTES}(?:cpf|cart[aã]o)${DEPOIS})`, 'iu');
const NUMERO_COLADO = /(\[oculto\]) \d{2,8}[#*!]?(?![\p{L}\p{N}]|[:/.,-]\d)/giu; // "a senha é: casa 1234"
const PEDACO = /\d{2,4}(?:[ -]\d{2,4}){1,3}(?![\p{L}\p{N}:/-])|[^\s,;()]+/gu;

const CPF = /(?<![\d.])\d{3}\.\d{3}\.\d{3}-\d{2}(?!\d)/g;
const CPF_NA_FALA = /(?<![\p{L}\p{N}])(cpf[^\d]{1,20})\d{3}[. ]?\d{3}[. ]?\d{3}[-. ]?\d{2}(?!\d)/giu;
const SO_CPF = /(?<!\d)\d{3}[. ]?\d{3}[. ]?\d{3}[-. ]?\d{2}(?!\d)/g;
const CARTAO = /(?<![\d-])(?<!\d )\d{4}([ -])\d{4}\1\d{4}\1\d{4}(?:\1\d{3,4})?(?![ -]?\d)/g;
const CARTAO_NA_FALA = /(?<![\p{L}\p{N}])(cart[aã]o[^\d]{1,20})(?:\d{13,19}|\d{4}[ -]\d{6}[ -]\d{5}(?:[ -]\d{3,4})?)(?!\d)/giu;
const CARTAO_CORRIDO = /(?<![\d.,-])[3-6]\d{12,18}(?!\d)/g;
const NAO_E_CARTAO = /(?:pedido|rastreio|nota|protocolo|chave|boleto|linha)[^\d]{0,12}$/i;

// o que claramente não é o segredo: palavra de ligação ou que descreve a senha, data, hora, dinheiro, número com milhar, endereço e link
const NAO_E = new RegExp(`^(?:${[
  '[oa]s?', 'uma?', 'd[eoa]', 'que', 'muit[oa]', 'mais', 'bem', 'bo[am]', 'n[aã]o', 'sim', 's[oó]', 'para', 'pra', 'com', 'sem', 'por', 'pel[oa]', 'em', 'n[oa]', 'e', 'ou', 'at[eé]', 'tipo', 'ess[ae]s?', 'est[ae]', 'isto', 'isso', 'aquel[ae]', '[oó]',
  'aqui', 'a[ií]', 'l[aá]', 'j[aá]', 'agora', 'hoje', 'ontem', 'amanh[aã]', 'depois', 'ainda', 'sempre', 'nunca', 'quando', 'como', 'qual', 'onde', 'quem', 'assim', 'se', 'eu', 'tu', 'voc[eê]s?', 'el[ea]s?', 'n[oó]s', 'me', 'te',
  'minha', 'meu', 'sua', 'seu', 'tua', 'teu', 'noss[ao]', 'del[ea]', 'outr[ao]', 'nov[ao]', 'mesm[ao]', 'igual', 'diferente', 'errad[ao]', 'cert[ao]', 'corret[ao]', 'frac[ao]', 'forte', 'f[aá]cil', 'dif[ií]cil', 'simples', 'segur[ao]', 'secret[ao]',
  'curt[ao]', 'long[ao]', 'grande', 'pequen[ao]', 'antig[ao]', 'velh[ao]', 'v[aá]lid[ao]', 'inv[aá]lid[ao]', 'obrigat[oó]ri[ao]', 'necess[aá]ri[ao]', 'opcional', 'pessoal', 'individual', '[uú]nic[ao]', 'intransfer[ií]vel', 'compartilhad[ao]', 'padr[aã]o',
  'nenhum[ao]?', 'nada', 'tudo', 'vou', 'vai', 't[aá]', 'est[aá]', 'foi', 'tem', 'pode', 'rua', 'r', 'av', 'avenida', 'travessa', 'pra[cç]a', 'rodovia', 'estrada',
  '\\d{4}-\\d\\d-\\d\\d', '\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?', '\\d{1,2}[:h]\\d{0,2}(?:min)?', 'R\\$.*', '\\d{1,3}(?:\\.\\d{3})+(?:,\\d+)?', '\\d+,\\d{2}', '\\[oculto\\].*', 'https?:.*', 'www\\..*',
].join('|')})$`, 'iu');
const MEDIDA = /^ ?(?:reais|real|mil|pessoas?|vezes|dias?|horas?|hs?|min(?:utos?)?|km|%|anos?|m[eê]s|meses|semanas?|itens|unidades?|caracteres|d[ií]gitos|n[uú]meros|letras)(?!\p{L})/iu;
const QUANTIDADE = /^\d{1,4}(?:x|kg|g|mil|km|m|min|cm|mm|ml|l|gb|mb|p|k|h|h\d\d|º|ª|°)$/iu;
const FIM_DA_FRASE = /^(?:$|[,;.!?)]| ?\p{So}| (?:t[aá]|ok|viu|blz|beleza|hein|e|mas|amor|por favor|pfv|k{2,}|(?:rs)+|(?:ha){2,})(?!\p{L}))/iu;
const TEM_OUTRO_NOME = /(?:(?:pedido|nota|apto|apartamento|sala|protocolo|cep|ramal|processo|rastreio|linha|r\$) ?|(?:rua|av\.?|avenida|travessa|pra[cç]a|rodovia|estrada) [^,\d]{1,30}, ?)[nº°.:#]{0,3} ?$/i;
const PONTAS = [/^[*_~("'“‘]{1,3}/, /[.!?):*_~"'”’]{1,9}$/];

const trocar = (vale) => (tudo, antes, valor, onde, texto) => {
  const cru = valor.replace(/[.!?):]{1,9}$/, '');
  const resto = `${valor.slice(cru.length)}${texto.slice(onde + tudo.length, onde + tudo.length + 20)}`;
  if (!cru || NAO_E.test(cru) || !vale(cru, resto)) return tudo;
  return `${antes}${OCULTO}${valor.slice(cru.length)}`;
};
const comNumero = (cru, resto) => cru.length >= 3 && /\d/.test(cru) && !MEDIDA.test(resto) && !QUANTIDADE.test(cru);
const fechaAFrase = (cru, resto) => comNumero(cru, resto) || /^["“'‘]/.test(cru) || FIM_DA_FRASE.test(resto);
const codigoMarcado = (cru, resto) => (cru.length >= 4 && comNumero(cru, resto)) || /^[A-Z0-9]{3,6}(?:-[A-Z0-9]{3,6})+$/.test(cru);

/** O pedaço tem cara de credencial? Ano, data, hora, dinheiro, telefone e quantidade não têm. */
function credencial(cru) {
  if (NAO_E.test(cru)) return false;
  if (/^\d{4,10}[#*]?$/.test(cru)) return !/^(?:19|20)\d\d$/.test(cru);
  if (/^\d+(?:[ -]\d+)+$/.test(cru)) return cru.replace(/\D/g, '').length >= 5 && cru.replace(/\D/g, '').length <= 8;
  return cru.length >= 4 && cru.length <= 60 && /\d/.test(cru) && /\p{L}/u.test(cru) && !QUANTIDADE.test(cru) && !/^[A-Z]{2}\d{9}[A-Z]{2}$/.test(cru) && /^[\p{L}\p{N}@#$%&!*._+-]+$/u.test(cru);
}
const seisDigitos = (cru) => /^(?:\d{6}|\d{3}[ -]\d{3})$/.test(cru);
const codigoCurto = (cru) => /^\d{4,8}$/.test(cru) || seisDigitos(cru);

/** Troca os pedaços com cara de segredo que `alcanca(onde)` diz estarem perto. */
const esconder = (t, alcanca, parece) => t.replace(PEDACO, (pedaco, onde) => {
  if (!/\d/.test(pedaco) || !alcanca(onde)) return pedaco;
  const ini = PONTAS[0].exec(pedaco)?.[0] ?? '';
  const cru = pedaco.slice(ini.length).replace(PONTAS[1], '');
  if (!cru || !parece(cru) || MEDIDA.test(t.slice(onde + pedaco.length, onde + pedaco.length + 20)) || TEM_OUTRO_NOME.test(t.slice(Math.max(0, onde - 50), onde))) return pedaco;
  return `${ini}${OCULTO}${pedaco.slice(ini.length + cru.length)}`;
});

function esconderPerto(t, gatilho, alcance, parece) {
  const fins = [...t.matchAll(gatilho)].map((m) => m.index + m[0].length);
  if (!fins.length) return t;
  let i = 0;
  return esconder(t, (onde) => {
    while (i + 1 < fins.length && fins[i + 1] <= onde) i++;
    return fins[i] <= onde && onde - fins[i] <= alcance;
  }, parece);
}

function valeOLuhn(numero) {
  let soma = 0;
  for (let i = 0; i < numero.length; i++) {
    let d = Number(numero[numero.length - 1 - i]);
    if (i % 2) { d *= 2; if (d > 9) d -= 9; }
    soma += d;
  }
  return soma % 10 === 0;
}

const PERTO_DE_SENHA = re(GATILHO);
const PERTO_DE_CODIGO = re(CODIGO);

/** O texto de uma mensagem (já numa linha só) sem o que parece segredo. */
export function semSegredo(texto) {
  const bruto = String(texto ?? '');
  let t = (bruto.startsWith('[áudio] ') ? bruto.replace(DITADO, (tudo, onde, inteiro) => (PEDE_SEGREDO.test(inteiro.slice(Math.max(0, onde - 60), onde)) && !MEDIDA.test(inteiro.slice(onde + tudo.length, onde + tudo.length + 20)) ? OCULTO : tudo)) : bruto)
    .replace(CPF, OCULTO).replace(CPF_NA_FALA, `$1${OCULTO}`)
    .replace(CARTAO, OCULTO).replace(CARTAO_NA_FALA, `$1${OCULTO}`)
    .replace(CARTAO_CORRIDO, (n, onde, tudo) => (valeOLuhn(n) && !NAO_E_CARTAO.test(tudo.slice(Math.max(0, onde - 30), onde)) ? OCULTO : n))
    .replace(COM_MARCA, trocar(() => true))
    .replace(LONGE, trocar(comNumero))
    .replace(FECHA_A_FRASE, trocar(fechaAFrase))
    .replace(SOLTO, trocar(comNumero))
    .replace(UM_CODIGO, trocar(codigoMarcado))
    .replace(CHEGOU_O_CODIGO, `$1${OCULTO}`)
    .replace(NUMERO_ANTES, OCULTO);
  t = esconderPerto(t, PERTO_DE_SENHA, 60, credencial);
  t = esconderPerto(t, PERTO_DE_CODIGO, 40, seisDigitos);
  return t.replace(NUMERO_COLADO, (tudo, antes, onde, inteiro) => (MEDIDA.test(inteiro.slice(onde + tudo.length, onde + tudo.length + 20)) ? tudo : antes));
}

const FALA_DE_SENHA = new RegExp(GATILHO, 'iu');
const FALA_DE_CODIGO = new RegExp(CODIGO, 'iu');
const FALA_DE_CPF = /(?<![\p{L}\p{N}])cpf(?![\p{L}\p{N}])/iu;
const PROMETE_O_VALOR = new RegExp(`${GATILHO}.{0,40}(?::| (?:é|eh|ess[ae]|est[ae]))\\s*$`, 'iu');
const SO_O_VALOR = new RegExp(`^${VALOR}$`, 'iu');
const CURTA = 60;

/** As mensagens de uma conversa, na ordem: também esconde a resposta curta que traz o valor depois de "qual a senha?", "a senha é" ou "chegou o código?". */
export function semSegredoNaConversa(textos) {
  const lista = textos.map((t) => String(t ?? ''));
  return lista.map((texto, i) => {
    const limpo = semSegredo(texto);
    if (limpo.length > CURTA || !i) return limpo;
    const antes = lista.slice(Math.max(0, i - 3), i).filter((t) => t.length < 2000);
    const sozinho = SO_O_VALOR.test(limpo) && !NAO_E.test(limpo.replace(/[.!?]{1,3}$/, ''));
    if (sozinho && PROMETE_O_VALOR.test(lista[i - 1].slice(-200))) return OCULTO;
    const deSenha = antes.some((t) => FALA_DE_SENHA.test(t));
    if (deSenha && sozinho && limpo.length >= 3 && /\d/.test(limpo)) return OCULTO;
    let t = limpo;
    if (deSenha) t = esconder(t, () => true, credencial);
    else if (antes.some((a) => FALA_DE_CODIGO.test(a))) t = esconder(t, () => true, codigoCurto);
    if (antes.some((a) => FALA_DE_CPF.test(a))) t = t.replace(SO_CPF, OCULTO);
    return t;
  });
}
