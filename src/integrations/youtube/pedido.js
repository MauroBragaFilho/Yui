// O PEDIDO DO DONO SOBRE O PRÓPRIO CANAL DO YOUTUBE, reconhecido POR CÓDIGO (sem IA): "como tá meu canal?", "meus vídeos mais vistos", "tem comentário pra responder?",
// "sugere respostas pros comentários", "analisa meu canal". Na dúvida devolve null e a conversa segue: canal do Discord, link de vídeo de outra pessoa e pedido de tocar,
// baixar, criar ou mudar algo nunca são capturados.
//
//   classificarPedidoDoCanal(texto) -> null | { tipo: 'resumo'|'melhores'|'ultimos'|'comentarios'|'sugerir'|'analise', formato?: 'curto'|'live'|'video' }
//   classificarContinuacaoDoCanal(texto, ultimo, agora) -> idem, só nos 10 minutos depois de uma consulta ao canal ("e os comentários?", "sugere resposta pro 2")
const MAX_CHARS = 200;
export const VALIDADE_CONTINUACAO_MS = 10 * 60_000;

const CORTESIA = /^(?:(?:oi|ola|ei|opa|entao|ok|yui|por favor|pf|pfv|voce|vc|pode|poderia|consegue|da pra|tem como|me|eu|quero|queria|gostaria de|preciso)\s+)+/;
// verbos de outro assunto no começo do pedido ("abre meu canal", "baixa meu último vídeo", "toca minha última live", "me lembra de ver meu canal")
const OUTRO_VERBO = /^(?:que\s+)?(?:abr|toc[ao]|baix|download|cri[ae]|apag|delet|exclu|remov|edit|grav|post[ae]|public|envi|mand[ae]\s+(?:n|uma|um|msg|mensagem|isso)|renome|mud[ae]|troc|configur|inscrev|segu|silenci|mut[ae]|conect|entr[ae]|sai|lembr|agend|anot|coloc|adicion|bota|poe|marc|divulg|compartilh|traduz|transcrev|assist|lig[ao]|deslig)/;
const DISCORD = /\b(?:discord|servidor|canal de (?:voz|texto|audio)|chat de voz|call|twitch|telegram|whatsapp|canal (?:geral|de avisos))\b/;
const MEU_CANAL = /\b(?:meu|no meu|do meu|nosso) canal\b|\b(?:n?o|do) canal do (?:youtube|yt)\b|\bmeu (?:youtube|yt)\b/;
const MEU_VIDEO = /\b(?:meus?|minhas?)\s+(?:(?:ultim[oa]s?|melhor(?:es)?|pior(?:es)?|proprios?|nov[oa]s?|primeir[oa]s?|mais)\s+)*(?:videos?|shorts?|lives?|vods?|curtos)\b/;
const COMENTARIO = /\bcomentarios?\b/;
const SUGERIR = /\b(?:suger\w*|sugir\w*|sugest\w*|rascunh\w*|responde|responda|me ajuda a responder|ajuda a responder|o que (?:eu )?respond\w*|ideias? de respostas?)\b/;
const A_RESPONDER = /\b(?:responder|sem resposta|nao respondid\w*|pendentes?|nov[oa]s?|recentes?|ultimos)\b/;
const MELHORES = /\b(?:melhor(?:es)?|mais (?:vist\w*|views|visualiza\w*|curtid\w*|comentad\w*|assistid\w*)|top|ranking|bomb\w*|destaques?|campe\w*|performou|performaram|maior desempenho)\b/;
const ULTIMOS = /\bultim[oa]s?\b/;
const NUMEROS = /\b(?:como (?:ta|esta|vai|anda|foi|tem ido)|desempenho|numeros?|estatistic\w*|views?|visualiza\w*|inscrit\w*|resumo|relatorio|cresc\w*|status|novidades?)\b/;
const ANALISE = /\b(?:analis\w*|avali\w*|melhorar|dicas?|estrateg\w*|por ?que|porque|o que (?:eu )?(?:posso|poderia|devo|deveria|postar|fazer|funciona)|que tipo|qual (?:o )?(?:melhor )?(?:horario|dia)|compar\w*|conselhos?|opiniao|voce acha|vc acha|pior(?:es)?|menos vist\w*|caindo|caiu|funciona\w*)\b/;
const QUANTOS_MEUS = /\bquant[oa]s (?:inscritos|views|visualizacoes) (?:eu )?(?:ja )?(?:tenho|tive|ganhei|fiz|perdi)\b|\bmeus inscritos\b|\bminhas (?:views|visualizacoes)\b/;

function normalizar(texto) {
  return String(texto ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** A frase limpa, ou null quando não pode ser um pedido (vazia, longa, várias linhas, link, de outro assunto). */
function preparar(textoOriginal, max = MAX_CHARS) {
  const original = String(textoOriginal ?? '').replace(/^(?:<@!?\d{5,25}>[\s,:;-]*)+/, '').trim();
  if (!original || original.length > max || /[\r\n]/.test(original) || /[<>]|https?:|www\.|youtu\.?be/i.test(original.replace(/\byoutube\b/gi, ''))) return null;
  const n = normalizar(original).replace(/^yui\s+/, '');
  const semCortesia = n.replace(CORTESIA, '');
  if (!n || OUTRO_VERBO.test(semCortesia) || DISCORD.test(n)) return null;
  return n;
}

function formatoDe(n) {
  if (/\bshorts?\b|\bvideos? curtos?\b/.test(n)) return 'curto';
  if (/\blives?\b|\bvods?\b/.test(n)) return 'live';
  return null;
}

/** O assunto da frase, já sabendo que é do canal. */
function tipoDe(n) {
  if (COMENTARIO.test(n)) return SUGERIR.test(n) && !/\bpara responder\b|\bpra responder\b/.test(n.replace(SUGERIR, '')) ? 'sugerir' : 'comentarios';
  if (ANALISE.test(n) && !/\bultim[oa]\b/.test(n)) return 'analise';
  if (MELHORES.test(n)) return 'melhores';
  if (ULTIMOS.test(n)) return 'ultimos';
  return NUMEROS.test(n) || QUANTOS_MEUS.test(n) ? 'resumo' : null;
}

const montar = (tipo, n) => { const formato = formatoDe(n); return { tipo, ...(formato && (tipo === 'melhores' || tipo === 'ultimos') ? { formato } : {}) }; };

/** Reconhece o pedido (ou null). */
export function classificarPedidoDoCanal(textoOriginal) {
  const n = preparar(textoOriginal);
  if (!n) return null;
  if (COMENTARIO.test(n)) {
    // "comentário" sozinho é conversa: precisa do canal, dos vídeos ou de "responder"
    const doCanal = MEU_CANAL.test(n) || MEU_VIDEO.test(n) || /\b(?:youtube|yt|canal)\b/.test(n);
    const aResponder = /\b(?:para|pra) responder\b|\bsem resposta\b|\bnao respondid\w*\b/.test(n) || (SUGERIR.test(n) && /\brespost\w*\b|\brespond\w*\b/.test(n));
    if (!(doCanal && (A_RESPONDER.test(n) || SUGERIR.test(n) || /\b(?:tem|quais|mostra|lista|ver|veja|ve)\b/.test(n))) && !aResponder) return null;
    return montar(tipoDe(n), n);
  }
  // "o que tenho pra responder no meu canal?"
  if (MEU_CANAL.test(n) && /\bresponder\b/.test(n)) return { tipo: 'comentarios' };
  if (QUANTOS_MEUS.test(n)) return { tipo: 'resumo' };
  const video = MEU_VIDEO.test(n) || (MEU_CANAL.test(n) && /\b(?:videos?|shorts?|lives?)\b/.test(n));
  if (!video && !MEU_CANAL.test(n)) return null;
  const tipo = tipoDe(n);
  if (!tipo) return null;
  // "como foi minha última live?" e "meus vídeos mais vistos" falam dos vídeos; "como estão meus vídeos?" também vale como resumo
  return montar(tipo, n);
}

/** A continuação de uma consulta ao canal (só nos 10 minutos seguintes). `ultimo` = { tipo, em }. */
export function classificarContinuacaoDoCanal(textoOriginal, ultimo, agora = Date.now()) {
  const idade = agora - Number(ultimo?.em);
  if (!ultimo?.tipo || !Number.isFinite(idade) || idade < 0 || idade > VALIDADE_CONTINUACAO_MS) return null;
  const n = preparar(textoOriginal, 120);
  if (!n) return null;
  const deComentario = ultimo.tipo === 'comentarios' || ultimo.tipo === 'sugerir';
  // "sugere respostas", "sugere uma resposta pro 2", "e o comentário 3?"
  if (SUGERIR.test(n.replace(CORTESIA, '')) && (deComentario || COMENTARIO.test(n)) && /\brespost\w*|\brespond\w*|\bcomentario|\d|^(?:e )?(?:sugere|sugira)(?: ai)?$/.test(n)) return { tipo: 'sugerir' };
  if (!/^e\s/.test(n) && !/^por ?que\b/.test(n)) return null;
  if (COMENTARIO.test(n)) return { tipo: 'comentarios' };
  if (!/\b(?:videos?|shorts?|lives?|vods?|canal|views?|visualiza\w*|inscrit\w*|por ?que|porque|primeir[oa]|segund[oa]|terceir[oa]|pior|melhor)\b/.test(n)) return null;
  if (deComentario && /\b(?:primeir|segund|terceir)[oa]\b/.test(n)) return { tipo: 'sugerir' };
  const tipo = tipoDe(n);
  return montar(tipo === 'melhores' || tipo === 'ultimos' ? tipo : 'analise', n);
}
