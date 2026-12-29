/**
 * "Amanhã" escrito ontem é hoje. A IA do resumo repete a palavra como está, e o dono leria o dia errado: aqui, "hoje", "amanhã" e "ontem"
 * de uma mensagem passam a valer para quem lê hoje, com a data ao lado. Regra pura, só de calendário.
 */
const DIA_MS = 86_400_000;
const CHAVE = /^(\d{4})-(\d\d)-(\d\d)$/;
const PALAVRA = new RegExp(`(?<![\\p{L}\\p{N}])(?:${[
  '(?<depois>(?:depois|dps) (?:de|d) (?:amanh[ãa]|amnh))',
  '(?<!dia de )(?<amanha>amanh[ãa]|amnh)', // "o dia de amanhã" é o futuro
  '(?<ateHoje>at[ée] (?:hoje|hj))',
  '(?<!dias de )(?<hoje>hoje|hj)(?! em dia(?!\\p{L}))',
  '(?<anteontem>ant[ei][ -]?ontem|antes (?:de|d) ontem)',
  '(?<!(?:pr[ao]|para|nasci) )(?<ontem>ontem)', // "preciso disso pra ontem" é pressa
].join('|')})(?![\\p{L}\\p{N}])`, 'giu');
const DISTANCIA = { depois: 2, amanha: 1, ateHoje: 0, hoje: 0, anteontem: -2, ontem: -1 };
// link, arquivo, @ e #: o pedaço inteiro fica como está ("blz.amanhã eu vou" não é link)
const NAO_E_FALA = /:\/\/|^www\.|^[@#]|\.(?:com|net|org|br|io|app|dev|pdf|docx?|xlsx?|pptx?|txt|csv|zip|jpe?g|png|gif|mp[34]|ogg|opus)(?![\p{L}\p{N}])/iu;
const TITULO = /(?: d[oa] |^d[oa] |Jornal )$/; // "Museu do Amanhã", "Jornal Hoje"

const emDias = (chave) => {
  const m = CHAVE.exec(String(chave ?? ''));
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DIA_MS : null;
};
const diaEMes = (dias) => new Date(dias * DIA_MS).toISOString().slice(5, 10).split('-').reverse().join('/');

function pedacoEm(texto, onde) {
  const fim = texto.indexOf(' ', onde);
  return texto.slice(texto.lastIndexOf(' ', onde) + 1, fim < 0 ? undefined : fim);
}

/**
 * `dia` (o da mensagem) e `hoje` são chaves AAAA-MM-DD do mesmo fuso; sem elas o texto volta como está. `madrugada` é a mensagem de quem ainda
 * não dormiu: o "amanhã" dela é o dia que já está clareando.
 */
export function datasDeHoje(texto, dia, hoje, { madrugada = false } = {}) {
  const da = emDias(dia);
  const agora = emDias(hoje);
  if (da === null || agora === null || (da === agora && !madrugada)) return texto;
  return texto.replace(PALAVRA, (palavra, ...resto) => {
    const grupos = resto.at(-1);
    const onde = resto.at(-3);
    if (NAO_E_FALA.test(pedacoEm(texto, onde)) || (/^\p{Lu}\p{Ll}/u.test(palavra) && TITULO.test(texto.slice(Math.max(0, onde - 8), onde)))) return palavra;
    const qual = Object.keys(DISTANCIA).find((nome) => grupos[nome] !== undefined);
    const alvo = da + DISTANCIA[qual] - (madrugada && DISTANCIA[qual] > 0 ? 1 : 0);
    // "até hoje não me pagou" é até aquele dia: "até ontem" diria que hoje pagou
    if (qual === 'ateHoje') return `${palavra} (${diaEMes(alvo)})`;
    const nome = { '-1': 'ontem', 0: 'hoje', 1: 'amanhã' }[alvo - agora];
    return nome ? `${nome} (${diaEMes(alvo)})` : `dia ${diaEMes(alvo)}`;
  });
}
