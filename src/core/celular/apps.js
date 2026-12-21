// AÇÕES PARA O CELULAR (S8): "toca X" abre o YouTube Music e "quanto tempo até X" abre o Waze, pelo app Android da Yui.
// Nada aqui executa algo no celular: o servidor só DETECTA o pedido por código, monta uma URL de uma lista fechada e a devolve no campo
// `yui_acao` da resposta do chat; quem abre é o app (Linking.openURL), que recusa qualquer URL fora da mesma lista.
//
// Os textos falados não prometem que algo abriu: quem abre é o app (e só se a opção estiver ligada e ele estiver em primeiro plano); a bolha tem o botão.
//
// Contrato (os dois lados seguem exatamente isto):
//  - URLs que este módulo monta (e só elas): music.youtube.com/watch?v=<ID de 11>, music.youtube.com/search?q=<texto>,
//    waze.com/ul?ll=<lat>,<lon>&navigate=yes, waze.com/ul?q=<texto>&navigate=yes e waze.com/ul?favorite=home|work&navigate=yes.
//    Só https, host exato, sem usuário, senha, porta nem fragmento, até 600 caracteres (`urlDaAcaoValida`).
//  - A posição (cabeçalho X-Yui-Local, "lat,lon" com até 3 casas) só é usada NAQUELE turno: nunca vai para log, auditoria, conversa, memória,
//    cache persistente nem mensagem de erro. O cache de rotas guarda só o resultado, com a origem arredondada a 2 casas, na RAM, por 5 minutos.
//  - YUI_CELULAR_APPS != ativo: nada é reconhecido (a chave é conferida por quem chama, src/core/desktop/rotas.js).
//
// Sem imports de Discord. A busca da música usa o yt-dlp (sem cota da API do YouTube; busca.js) e é injetável para teste.
import { acharLugar, calcularTempo, chaveDaTomTom, urlsDaTomTom, PRAZO_TOMTOM_MS } from './tomtom.js';

export const celularLigado = (env = process.env) => String(env.YUI_CELULAR_APPS ?? 'off').trim().toLowerCase() === 'ativo';

export const ROTAS_POR_HORA_PADRAO = 30;
/** Consultas à TomTom por hora (0 = sem limite). Valor inválido volta ao padrão. */
export function rotasPorHora(env = process.env) {
  const bruto = String(env.YUI_CELULAR_ROTAS_POR_HORA ?? '').trim();
  if (!/^\d{1,5}$/.test(bruto)) return ROTAS_POR_HORA_PADRAO;
  return Number.parseInt(bruto, 10);
}

const HORA_MS = 60 * 60 * 1000;
const CACHE_MUSICA_MS = HORA_MS;
const CACHE_ROTA_MS = 5 * 60 * 1000;
const CACHE_MAX = 200;
const PRAZO_MUSICA_MS = 15_000;
const MAX_TEXTO_URL = 200; // caracteres do texto que vai para a busca (antes de codificar)
const MAX_URL = 600;
const MAX_FALA = 300; // fala maior que isso não é um comando curto

// ─────────────────────────────────────────────────────────────────────────────────────────────
// Texto: normalização, limpeza e posição
// ─────────────────────────────────────────────────────────────────────────────────────────────

const CONTROLES = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e]/g;
const INVISIVEIS = /[\u00ad\u061c\u180e\u200b-\u200f\u2060-\u206f\ufeff\u{e0000}-\u{e007f}]/gu; // somem ("Le\u200bgião" vira "Legião")
const MARKDOWN = /[*_~`|>#[\]\\]/g;

/** Texto sem par substituto solto (o encodeURIComponent lançaria). */
const bemFormado = (s) => (typeof s.toWellFormed === 'function' ? s.toWellFormed() : s.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd'));

/** Minúsculas e sem acento, com o MESMO comprimento do texto de entrada (para recortar o original pelos mesmos índices). */
const normalizar = (s) => [...s].map((c) => { const b = [...c.normalize('NFD')][0] ?? c; return [...b.toLowerCase()][0] ?? b; }).join('');

/** Texto que a Yui FALA (sem markdown nem controle, aspas simples), cortado em `max` caracteres. Serve para título e nome de lugar (dados externos). */
export function limparParaFala(valor, max) {
  const t = bemFormado(String(valor ?? '')).replace(INVISIVEIS, '').replace(CONTROLES, ' ').replace(MARKDOWN, '').replace(/"/g, "'").replace(/\s+/g, ' ').trim();
  return [...t].slice(0, max).join('').trim();
}

/** Texto que vai para dentro de uma URL (antes de codificar): sem controle, uma linha só, até `max` caracteres. */
function limparParaUrl(valor, max = MAX_TEXTO_URL) {
  const t = bemFormado(String(valor ?? '')).replace(INVISIVEIS, '').replace(CONTROLES, ' ').replace(/\s+/g, ' ').trim();
  return [...t].slice(0, max).join('').trim();
}

const RE_COORD = /^(-?\d{1,3}(?:\.\d{1,6})?),(-?\d{1,3}(?:\.\d{1,6})?)$/;
const arredondar3 = (n) => { const r = Math.round(n * 1000) / 1000; return r === 0 ? 0 : r; };

/** "lat,lon" -> { lat, lon } com 3 casas, ou null (formato estrito, faixa conferida; inválido = como se não viesse). */
export function lerPosicao(valor) {
  if (typeof valor !== 'string') return null;
  const m = RE_COORD.exec(valor.trim());
  if (!m) return null;
  const lat = Number(m[1]); const lon = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { lat: arredondar3(lat), lon: arredondar3(lon) };
}

/** O cabeçalho X-Yui-Local da requisição (já em minúsculas pelo Node). Ausente, repetido ou inválido: null. */
export const lerPosicaoDoCabecalho = (headers) => lerPosicao(headers?.['x-yui-local']);

// ─────────────────────────────────────────────────────────────────────────────────────────────
// URLs permitidas (a lista fechada do contrato)
// ─────────────────────────────────────────────────────────────────────────────────────────────

const COD = "(?:[A-Za-z0-9\\-_.!~*'()]|%[0-9A-F]{2})+"; // o que o encodeURIComponent produz
const NUM = '-?\\d{1,3}(?:\\.\\d{1,6})?';
const RE_MUSICA_VIDEO = /^https:\/\/music\.youtube\.com\/watch\?v=[A-Za-z0-9_-]{11}$/;
const RE_MUSICA_BUSCA = new RegExp(`^https://music\\.youtube\\.com/search\\?q=(${COD})$`);
const RE_WAZE_LL = new RegExp(`^https://waze\\.com/ul\\?ll=(${NUM}),(${NUM})&navigate=yes$`);
const RE_WAZE_Q = new RegExp(`^https://waze\\.com/ul\\?q=(${COD})&navigate=yes$`);
const RE_WAZE_FAVORITO = /^https:\/\/waze\.com\/ul\?favorite=(?:home|work)&navigate=yes$/;
const RE_ID_YT = /^[A-Za-z0-9_-]{11}$/;

const textoDecodificadoValido = (codificado) => {
  try { const t = decodeURIComponent(codificado); return [...t].length <= MAX_TEXTO_URL; } catch { return false; }
};

/** A URL está na lista fechada do contrato? (o app confere a mesma coisa antes de abrir) */
export function urlDaAcaoValida(url) {
  if (typeof url !== 'string' || url.length > MAX_URL) return false;
  if (RE_MUSICA_VIDEO.test(url) || RE_WAZE_FAVORITO.test(url)) return true;
  let m = RE_MUSICA_BUSCA.exec(url) ?? RE_WAZE_Q.exec(url);
  if (m) return textoDecodificadoValido(m[1]);
  m = RE_WAZE_LL.exec(url);
  if (m) { const lat = Number(m[1]); const lon = Number(m[2]); return Math.abs(lat) <= 90 && Math.abs(lon) <= 180; }
  return false;
}

/** Monta a URL com o texto codificado, encurtando o texto até a URL caber em 600 caracteres. */
function urlComTexto(prefixo, sufixo, texto) {
  let chars = [...limparParaUrl(texto)];
  while (chars.length) {
    const url = `${prefixo}${encodeURIComponent(chars.join(''))}${sufixo}`;
    if (url.length <= MAX_URL) return url;
    chars = chars.slice(0, Math.max(0, chars.length - Math.max(1, Math.ceil(chars.length / 10))));
  }
  return null;
}

export const urlMusicaVideo = (id) => (typeof id === 'string' && RE_ID_YT.test(id) ? `https://music.youtube.com/watch?v=${id}` : null);
export const urlMusicaBusca = (texto) => urlComTexto('https://music.youtube.com/search?q=', '', texto);
export const urlWazeBusca = (texto) => urlComTexto('https://waze.com/ul?q=', '&navigate=yes', texto);
export const urlWazeFavorito = (qual) => (qual === 'home' || qual === 'work' ? `https://waze.com/ul?favorite=${qual}&navigate=yes` : null);
const coord = (n) => String(Number(Number(n).toFixed(6)) || 0);
export function urlWazeLugar(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return `https://waze.com/ul?ll=${coord(lat)},${coord(lon)}&navigate=yes`;
}

const ROTULO_MUSICA = 'Tocar no YouTube Music';
const ROTULO_WAZE = 'Abrir no Waze';
const acaoMusica = (url) => (urlDaAcaoValida(url) ? { tipo: 'abrir', app: 'youtube-music', url, rotulo: ROTULO_MUSICA } : null);
const acaoWaze = (url) => (urlDaAcaoValida(url) ? { tipo: 'abrir', app: 'waze', url, rotulo: ROTULO_WAZE } : null);

// ─────────────────────────────────────────────────────────────────────────────────────────────
// Detecção por código (função pura)
// ─────────────────────────────────────────────────────────────────────────────────────────────

// vocativo e saudação opcionais antes do pedido: "yui,", "ei yui", "oi yui", "por favor"
const RE_ABERTURA = /^(?:(?:oi|ola|ei|opa|fala|hey|eai|e ai|yui|por favor|pfv|bom dia|boa tarde|boa noite|entao|(?:vc|voce)\s+sabe|me\s+diz|me\s+fala)(?=[\s,!.:;-]|$)[\s,!.:;-]*)+/;

const MUSICA = [
  /^(?:toca|toque)\s+(?<x>.+)$/d,
  /^(?:quero|queria|gostaria de)\s+(?:ouvir|escutar)\s+(?<x>.+)$/d, // índice 1: "quero ouvir" (ver NAO_E_OUVIR)
  /^(?:coloca|coloque|colocar|poe|bota|botar)\s+(?<x>.+?)\s+(?:pra|para)\s+tocar$/d,
  /^(?:coloca|coloque|poe|bota)\s+(?<x>(?:a\s+|uma\s+|essa\s+)?musica\b.*)$/d,
];

// o que se tira do FIM do texto da música
const FIM_MUSICA = [
  /\s+(?:no|na|pelo)\s+(?:youtube\s+music|yt\s+music|ytmusic|youtube|yt)$/,
  /(?:^|\s+)(?:pra|para)\s+mim$/,
  /\s+(?:por\s+favor|pfv)$/,
  { re: /\s+(?:ai|ae|agora|ja|rapidinho)$/, minusculo: true }, // título costuma vir com maiúscula ("Sozinho Agora"): só sai se escrito em minúscula
  /\s+(?:pra|para)\s+tocar$/,
  /[\s.,!?;:"'“”…]+$/,
];
// e do COMEÇO
const INICIO_MUSICA = [
  { re: /^(?:ai|ae)\s+/, minusculo: true }, // "toca aí Legião"; "Ai Se Eu Te Pego" (maiúscula) é título
  /^(?:agora|la)\s+(?=(?:uma?|alguma?|a|essa|aquela|musica|cancao|faixa|do|da|no)\s)/, // "toca agora uma do Cazuza"; "Agora Eu Sei" é título
  /^no\s+(?:youtube\s+music|yt\s+music|ytmusic)\s+/,
  /^(?:uma|um|alguma|algum|aquela|aquele)\s+(?:(?:musica|cancao|faixa|coisa|som)\s+)?(?:do|da|de|dos|das)\s+/,
  /^(?:a|uma|essa|aquela)\s+(?:musica|cancao|faixa)\s+(?:(?:do|da|de|dos|das)\s+)?/,
  /^(?:musica|cancao|faixa)\s+(?:(?:do|da|de)\s+)?/,
  /^["'“”]+/,
];
const VAGO = /^(?:alguma\s+coisa|algo|alguma\s+musica|uma\s+musica|uma\s+cancao|um\s+som|qualquer\s+coisa|qualquer\s+musica|qualquer\s+uma|uma\s+qualquer|alguma|algum|uma|um|musica|musicas|a\s+musica|ai|ae|agora|uma\s+musica\s+(?:qualquer|ai)|(?:a|o)\s+que\s+voce\s+quiser|uma\s+(?:boa|legal)|alguma\s+boa|som|a\s+banda|uma\s+banda|a|o)$/;
// "toca muito bem (esse cara)", "toca bem demais", "toca muito": a frase toda é elogio de quem toca, não pedido. Só em minúscula: "Muito Estranho" é título,
// e "muito estranho do Dalto" ou "bem que se quis" seguem como música (depois da palavra vem outra coisa).
const ELOGIO_DE_QUEM_TOCA = /^(?:muito|bem|mal|demais)(?:\s+(?:muito|bem|mal|demais|mesmo|pra\s+caramba|pra\s+cacete))*(?:\s+(?:esse|essa|ele|ela|o|a)\b.*)?$/;
const NAO_E_MUSICA = [
  /^(?:no|na|nos|nas|em|com|pelo|pela)\s/, // "toca no assunto", "toca na ferida"
  /^(?:o|a|um|uma)\s+(?:campainha|telefone|celular|sino|buzina|sirene|alarme|interfone|porta|corneta|apito)\b/,
  /^(?:o\s+|a\s+)?(?:violao|guitarra|piano|bateria|flauta|violino|teclado|gaita|saxofone|ukulele|cavaquinho|sanfona|baixo|trompete|harpa|pandeiro|tambor|viola)$/,
  /^(?:(?:o|a)\s+)?(?:proxim[oa]|anterior|seguinte|outr[oa]|de\s+novo|novamente|mesm[oa]|essa\s+de\s+novo|mais\s+(?:alto|baixo|forte)|pausa|pula)\b/, // não há controle de mídia
];
// "quero ouvir sua opinião", "quero ouvir o que você acha", "quero escutar um podcast" não são música
const NAO_E_OUVIR = [
  /^(?:o\s+que|sua|suas|seu|seus|voce|vc|ele|ela|eles|elas|isso|aquilo|minha|meu|tua|teu|a\s+sua|o\s+seu|um\s+podcast|o\s+podcast|podcast|noticias?|as\s+noticias|radio|audio|audiolivro|audiobook|opiniao|resposta|explicacao|novidades?|lore|dicas?|conselhos?|historias?|fofocas?|curiosidades?|teorias?|spoilers?|resumo|relatorio)\b/,
  /\bvoce\b/,
];
// adjetivo de clima solto depois de "uma música": a palavra "música" fica na busca ("toca uma música animada")
const ADJETIVO_DE_MUSICA = /^(?:animad[ao]s?|trist[ea]s?|calm[ao]s?|bo[ao]s?|legais?|nov[ao]s?|antig[ao]s?|romantic[ao]s?|alegres?|lent[ao]s?|rapid[ao]s?|tranquil[ao]s?|relaxantes?|energetic[ao]s?|sertanej[ao]s?|gospel|religios[ao]s?|infantil|dancante|dancavel)$/;

// PRINCÍPIO: precisão acima de cobertura. Um pedido perdido (null) cai na conversa normal e é inofensivo; um disparo falso abre o
// YouTube Music sem ninguém pedir (ou sequestra a rádio do Discord). Na dúvida, null. Várias recusas abaixo valem SÓ se a palavra
// estiver em minúscula na fala original ("toca a rádio" é a rádio da Yui; "toca Rádio Pirata"/"toca Pausa" são títulos).

/** Alguma ocorrência de `re` em `n` começa em minúscula (ou dígito) na fala original `o` (mesmo comprimento)? Título com maiúscula passa. */
function casaMin(re, n, o) {
  const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  for (const m of n.matchAll(g)) if (m[0].length && /[\p{Ll}\d]/u.test(o[m.index] ?? '')) return true;
  return false;
}

// função da própria Yui ou coisa que não é música: "toca a rádio do discord", "toca a playlist", "toca o som no canal de voz"
const NAO_E_MUSICA_FUNCAO = /\b(?:radio|playlist|fila|discord|canal|call|voz|live|podcast|video|despertador|alarme)\b|^(?:(?:o|um)\s+)?som(?:\s+(?:no|na)\b.*)?$/;
// jogo e termo técnico em minúscula: "toca o heist", "toca o servidor", "toca o deploy", "toca isso" ("toca Jogo de Amor", com maiúscula, é título)
const NAO_E_MUSICA_TEC = /\b(?:gta|heist|cassino|mapa|jogo|jogos|game|servidor|server|painel|deploy|build|app|bot|link|site|api|backend|frontend|dashboard|webhook|endpoint|login|menu|pasta|terror)\b|^(?:isso|aquilo|esse|essa|este|esta)$/;
// a Yui e o Discord não são artistas, nem com maiúscula
const NAO_E_MUSICA_SEMPRE = /\b(?:yui|discord)\b/;
// expressões e advérbios no começo de "toca X" ("toca o barco", "toca ficha", "toca aqui", "toca devagar", "toca amanhã", "toca pra frente", "toca a mão nele")
const EXPRESSAO_DE_TOCAR = [
  /^(?:aqui|ali|la|ca|ficha|fogo|devagar|devagarinho|rapido|depressa|baixinho|alto|depois|amanha|hoje|ontem|sempre|nunca|cedo|tarde|mais\s+(?:tarde|cedo)|todo\s+dia|todos\s+os\s+dias|de\s+(?:graca|verdade|boa|manha|tarde|noite|leve|lado|frente|costas|cima|baixo)|por\s+(?:cima|baixo|dentro|fora)|pra\s+(?:la|ca|frente|tras|cima|baixo|casa|dentro|fora|tras)|pro\s+(?:lado|goleiro|alto)|pra\s+(?:caramba|cacete|caralho))\b/,
  /^(?:(?:quando|se|enquanto)\b|as\s+\d|\d|por\s+(?:\d+|uns|umas|alguns|algumas|mais|menos|meia|uma|um)\b)/,
  /^(?:o|a|os|as|esse|essa|esses|essas)\s+(?:barco|terror|bonde|vida|obra|negocio|servico|trampo|mao|bola|boiada|pau|dedo|perna|nariz|rosto|projeto|foda-se|pe|braco|cabeca|ferro|porta)(?:\s+(?:nele|nela|nisso|pra\s+frente|pro\s+lado|pra\s+tras))?$/,
  /^(?:por\s+favor\s+)?(?:(?:o|a)\s+)?(?:(?:meu|minha)\s+)?(?:celular|telefone)\b/,
];
// "quero ouvir X" / "coloca X pra tocar" EXIGEM sinal de música: nome próprio (maiúscula), "música/canção/faixa/álbum/banda/cantor(a)", "som do/da", "uma do/da ..."
const SINAL_DE_MUSICA = /\b(?:musica|musicas|cancao|faixa|album|banda|cantora?|cantor|som\s+d[oa]|hino|samba|pagode|sertanejo|forro|funk|rock|pop|rap|trap|mpb|jazz|blues|reggae|axe|gospel|louvor|lofi|lo-fi|eletronica|classica|instrumental|bossa\s+nova|piseiro|arrocha|brega|country|kpop|k-pop|metal|punk|hip\s+hop|techno|trance|soul|modao|moda\s+de\s+viola|artista)\b|\b(?:melhores|maiores\s+sucessos|sucessos|hits|mais\s+(?:tocadas?|ouvidas?|famosas?|conhecidas?)|disco|cd|single|remix|cover|versao(?:\s+(?:acustica|ao\s+vivo|original))?)\s+d[eoa]s?\s|\btop\s*\d+\b|^(?:uma|alguma|um|algum|aquela|aquele)\s+d[oa]s?\b/;
// Artigo, demonstrativo ou possessivo em minúscula logo depois de "toca"/"quero ouvir" ("toca o assalto", "toca o meu áudio", "toca a real", "quero ouvir a Liz"):
// sem sinal de música, é conversa. O artigo com maiúscula faz parte do título ("toca O Rappa", "toca Os Paralamas do Sucesso").
const DETERMINANTE = /^(?:o|a|os|as|um|uma|uns|umas|esse|essa|esses|essas|este|esta|estes|estas|aquele|aquela|aqueles|aquelas|meu|minha|meus|minhas|seu|sua|seus|suas|nosso|nossa|teu|tua)\s+\S/;
// edição de vídeo e volume: "coloca a música mais baixa", "a música de fundo", "a música da vinheta no Premiere", "toca a intro"
const NAO_E_MUSICA_EDICAO = /\b(?:premiere|vinheta|intro|trilha|volume|fundo|timeline|edicao|mudo)\b|^(?:(?:a|essa|uma)\s+)?musica\s+(?:mais|menos|alta|baixa|alto|baixo|baixinho)\b/;
// "toque" como substantivo ("toque de recolher", "toque do celular", "toque duas vezes") e pronome solto ("toca nele", "toca tudo")
const TOQUE_SUBSTANTIVO = /^(?:d[eoa]s?|\d|duas|dois|tres|uma\s+vez)\b/;
const PRONOME_SOLTO = /^(?:nele|nela|neles|nelas|nisso|nisto|naquilo|tudo|ele|ela|eles|elas)\b/;

/** Corta a fala (normalizada `n`, original `o`, mesmo comprimento) entre os índices; devolve o par. */
function recorteDoTexto(n, o, ini, fim) { return { n: n.slice(ini, fim), o: o.slice(ini, fim) }; }

function detectarMusica(n, o) {
  for (const re of MUSICA) {
    const m = re.exec(n);
    if (!m) continue;
    const [i0, i1] = m.indices.groups.x;
    const xcruN = n.slice(i0, i1); const xcruO = o.slice(i0, i1);
    if (NAO_E_MUSICA_SEMPRE.test(xcruN)) return null;
    if (casaMin(NAO_E_MUSICA_FUNCAO, xcruN, xcruO)) return null;
    if (casaMin(NAO_E_MUSICA_TEC, xcruN, xcruO)) return null;
    if (casaMin(NAO_E_MUSICA_EDICAO, xcruN, xcruO)) return null;
    if (re === MUSICA[0] && /^toque\b/.test(n) && casaMin(TOQUE_SUBSTANTIVO, xcruN, xcruO)) return null;
    if (re === MUSICA[0] && casaMin(PRONOME_SOLTO, xcruN, xcruO)) return null;
    if (re !== MUSICA[0] && re !== MUSICA[3] && !(SINAL_DE_MUSICA.test(xcruN) || /(?:^|\s)\p{Lu}/u.test(xcruO))) return null; // "quero ouvir"/"coloca ... pra tocar" sem sinal de música
    let ini = i0; let fim = i1;
    // tira do fim e do começo até estabilizar
    for (let volta = 0; volta < 8; volta += 1) {
      let mudou = false;
      for (const f of FIM_MUSICA) {
        const fre = f.re ?? f;
        const r = fre.exec(n.slice(ini, fim));
        if (!r) continue;
        if (f.minusculo && /^\s*[^\p{Ll}\s]/u.test(o.slice(ini + r.index, fim))) continue; // "Sozinho Agora": o "Agora" faz parte do título
        fim = r.index > 0 ? ini + r.index : ini; mudou = true;
      }
      if (VAGO.test(n.slice(ini, fim).trim())) return { tipo: 'musica_vaga' }; // "uma música qualquer" é vago antes de tirar o "uma música"
      for (const f of INICIO_MUSICA) {
        const r = (f.re ?? f).exec(n.slice(ini, fim));
        if (!r || !r[0].length) continue;
        if (f.minusculo && /^[^\p{Ll}]/u.test(o.slice(ini, fim))) continue; // título com maiúscula ("Ai Se Eu Te Pego") fica inteiro
        ini += r[0].length; mudou = true;
      }
      if (!mudou) break;
    }
    const limpo0 = n.slice(ini, fim).trim();
    const tirado = n.slice(i0, ini);
    const palavraMusica = /\b(?:musica|cancao|faixa)\b/.exec(tirado);
    if (palavraMusica && !/\b(?:do|da|de|dos|das)\s*$/.test(tirado) && ADJETIVO_DE_MUSICA.test(limpo0)) ini = i0 + palavraMusica.index;
    const { n: xn, o: xo } = recorteDoTexto(n, o, ini, fim);
    const limpo = xn.trim();
    if (!limpo || VAGO.test(limpo)) return { tipo: 'musica_vaga' };
    if (re !== MUSICA[3] && DETERMINANTE.test(limpo) && /^\p{Ll}/u.test(xo.trim()) && !SINAL_DE_MUSICA.test(xcruN)) return null; // "toca o assalto", "quero ouvir a Liz"
    if (NAO_E_MUSICA.some((r) => casaMin(r, xn, xo))) return null; // título com maiúscula ("No Woman No Cry", "Pausa") passa
    if (re === MUSICA[0] && EXPRESSAO_DE_TOCAR.some((r) => casaMin(r, xn, xo))) return null;
    if (ELOGIO_DE_QUEM_TOCA.test(limpo) && /^\p{Ll}/u.test(xo.trim())) return null;
    if (re === MUSICA[1] && NAO_E_OUVIR.some((r) => r.test(limpo))) return null;
    if (re !== MUSICA[0] && /^(?:o\s+|a\s+)?(?:despertador|alarme|radio|video|podcast|filme|live|playlist|fila|som)\b/.test(limpo) && /^\p{Ll}/u.test(xo.trim())) return null;
    if (!/[\p{L}\p{N}]/u.test(limpo) || limpo.length > 120 || limpo.split(/\s+/).length > 14) return null;
    const consulta = limparParaUrl(xo);
    return consulta ? { tipo: 'musica', consulta } : null;
  }
  return null;
}

const Q = '(?:quanto|qnt|qto|qnto)'; // "qnt", "qto" e "qnto" valem por "quanto"
const T = '(?:tempo|tmp)'; // "tmp" vale por "tempo"
const VERBO_TEMPO = '(?:eu\\s+)?(?:levo|leva|demora|vou\\s+levar|vai\\s+levar|vai\\s+demorar)';
// "de carro", "daqui" e "no waze" também no meio: "rota de carro pra Várzea Grande", "me leva daqui pro Shopping Pantanal", "rota no waze pra casa"
const MODO = '(?:(?:de\\s+carro|daqui|de\\s+moto|de\\s+uber|no\\s+waze|pelo\\s+waze)[\\s,]+)*';
// PRINCÍPIO: precisão acima de cobertura. Um pedido perdido (null) cai na conversa normal e é inofensivo; abrir o Waze sem ninguém pedir é ruim.
// Quem quer rota com certeza diz "de carro", "daqui", "pra chegar em" ou "no waze": isso sempre funciona.
// "Forte" é da FRASE inteira (ver FRASE_FORTE), não da regra. Nas frases fracas ("quanto tempo até X", "me leva pra X", "como chego em X",
// "rota pra X", "navega pra X", "quanto tempo leva pra X") o destino só vale se parecer lugar (ver pareceLugar): primeira palavra numa lista de
// lugares comuns, "casa da/do ...", nome próprio com maiúscula ou 2 a 4 palavras com alguma da lista. Lugar em minúscula de uma palavra fora da
// lista ("quanto tempo até cuiaba") vira null DE PROPÓSITO: quem quiser diz "de carro" ou escreve com maiúscula.
const ROTA = [
  { re: new RegExp('^' + Q + '\\s+(?:' + T + '\\s+(?:(?:eu\\s+)?(?:levo|leva|demora|da|vou\\s+levar|vai\\s+levar|vai\\s+demorar)\\s+)?|(?:eu\\s+)?(?:levo|leva|demora|vou\\s+levar|vai\\s+levar|vai\\s+demorar)\\s+)(?:pra|para|ate)\\s+chegar\\s+(?:em|no|na|ao|a|ate)\\s+(?<x>.+)$', 'd'), tempo: true },
  { re: new RegExp('^' + Q + '\\s+' + T + '\\s+(?:de\\s+carro\\s+daqui|daqui\\s+de\\s+carro|de\\s+carro|daqui)\\s+(?:ate|pra|pro|para)\\s+(?<x>.+)$', 'd'), tempo: true },
  // "quanto tempo leva pra ir ao mercado", "quanto tempo demora pra ir até a casa da minha mãe": frase fraca ("pra ir ao banheiro" não é viagem)
  { re: new RegExp('^' + Q + '\\s+(?:' + T + '\\s+)?(?:' + VERBO_TEMPO + '\\s+|da\\s+)?(?:pra|para)\\s+ir\\s+(?:de\\s+carro\\s+)?(?:ate|pra|pro|para|ao|a|no|na|em)\\s+(?<x>.+)$', 'd'), tempo: true },
  { re: new RegExp('^' + Q + '\\s+(?:' + T + '\\s+)?' + VERBO_TEMPO + '\\s+(?:de\\s+carro\\s+)?(?:daqui\\s+)?(?:ate|pra|pro|para)\\s+(?<x>.+)$', 'd'), tempo: true },
  { re: new RegExp('^' + Q + '\\s+' + T + '\\s+ate\\s+(?<x>.+)$', 'd'), tempo: true },
  { re: new RegExp('^me\\s+(?:leva|leve|levar)\\s+' + MODO + '(?:pra|pro|para|ate|ao|a|no|na)\\s+(?<x>.+)$', 'd') },
  { re: new RegExp('^como\\s+(?:eu\\s+)?chego\\s+' + MODO + '(?:em|no|na|ao|a)\\s+(?<x>.+)$', 'd') },
  { re: new RegExp('^rota\\s+' + MODO + '(?:pra|pro|para|ate)\\s+(?<x>.+)$', 'd') },
  { re: new RegExp('^(?:abre|abrir|abra)\\s+o\\s+waze\\s+' + MODO + '(?:pra|pro|para|ate|no|na|em|ao|a)\\s+(?<x>.+)$', 'd') },
  { re: new RegExp('^(?:navega|navegar|navegue)\\s+' + MODO + '(?:pra|pro|para|ate)\\s+(?<x>.+)$', 'd') },
  { re: /^(?:(?:no|pelo)\s+)?waze[\s,]+(?:me\s+(?:leva|leve)\s+)?(?:pra|pro|para|ate)\s+(?<x>.+)$/d }, // "waze pra casa", "no waze, me leva pro centro"
];
// a FRASE inteira é forte se diz que é viagem: "pra/para/até chegar", "de carro", "daqui", "dirigindo", "de moto", "de uber" ou "waze"
const FRASE_FORTE = /\b(?:(?:pra|para|ate)\s+chegar|de\s+carro|daqui|dirigindo|de\s+moto|de\s+uber|waze)\b/;
const FIM_DESTINO = [
  /\s+(?:de\s+carro|daqui|agora|no\s+waze|pelo\s+waze|(?:no|pelo)\s+(?:google\s+)?maps|hoje|amanha|por\s+favor|pfv|pra\s+mim|com\s+(?:o\s+)?transito|de\s+uber|de\s+moto|ai|ae|de\s+novo|outra\s+vez|mais\s+uma\s+vez)$/,
  /\s+(?:dia\s+\d{1,2}(?:\/\d{1,2})?|as\s+\d{1,2}(?:\s*h|:\d{2})?|(?:de|pela|a)\s+(?:manha|tarde|noite))$/, // a viagem é calculada para agora; a data no fim não entra no destino
  /[\s.,!?;:"'“”…]+$/,
];
const RE_CASA = /^(?:(?:a\s+)?minha\s+casa|casa|em\s+casa|(?:a\s+)?(?:minha\s+)?residencia)$/;
const RE_TRABALHO = /^(?:(?:o\s+)?meu\s+(?:trabalho|servico|emprego)|(?:o\s+)?trabalho|(?:o\s+)?servico)$/;
const DESTINO_VAGO = /^(?:la|ali|ai|aqui|aca|mim(?:\s.*)?|esse\s+lugar|algum\s+lugar|um\s+lugar|onde|la\s+perto|qualquer\s+lugar)$/;
// "quanto tempo até X" onde X é tempo ou data não é rota
const SEMPRE_NAO_ROTA = /\b(?:acabar|terminar|falta|faltam|abrir|fechar|comecar|carregar)\b/;
const RUA = /\b(?:rua|av|avenida|praca|travessa|alameda|rodovia|estrada|largo|shopping|hospital|aeroporto|rodoviaria|terminal|escola|loja|mercado|supermercado|posto|igreja)\b/;
const DATA_OU_HORA = new RegExp([
  '\\b(?:segunda|terca|quarta|quinta|sexta|sabado|domingo)(?:-feira)?\\b',
  '\\b(?:janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\\b',
  '\\b(?:natal|ano\\s+novo|reveillon|carnaval|pascoa|feriado|ferias|fim\\s+de\\s+semana|halloween|black\\s+friday|aniversario|formatura|copa|olimpiadas)\\b',
  '\\b(?:amanha|hoje|ontem|depois\\s+de\\s+amanha|semana\\s+que\\s+vem|proxima\\s+semana|mes\\s+que\\s+vem|ano\\s+que\\s+vem|proximo\\s+(?:mes|ano|domingo|sabado))\\b',
  '\\b\\d{1,2}\\s*(?:h|hs|horas?|min|minutos?|:\\d{2})\\b', '\\bas\\s+\\d{1,2}\\b', '\\b(?:meia[\\s-]noite|meio[\\s-]dia)\\b',
  '^(?:o\\s+|a\\s+)?(?:fim|final|inicio|comeco)\\b', '\\bdia\\s+\\d', '\\d{1,2}/\\d{1,2}', '^(?:o\\s+)?(?:ano\\s+)?20\\d\\d$',
].join('|'));

// Palavras que mostram que o destino é evento, jogo, tarefa, termo técnico ou conversa, e não um lugar. Vale SEMPRE: com maiúscula e até na frase forte.
// Só não vale se o destino COMEÇA com palavra de rua ("Rua do Boss").
const NAO_LUGAR = new RegExp('\\b(?:' + [
  // eventos, jogos e conversa (o que já existia)
  'lancamento', 'jogo', 'jogos', 'game', 'games', 'gta', 'minecraft', 'fortnite', 'roblox', 'fifa', 'skyrim', 'fallout', 'cyberpunk', 'witcher', 'zelda', 'nivel', 'fase', 'missao', 'servidor', 'live',
  'show', 'prova', 'reuniao', 'almoco', 'jantar', 'cafe', 'pedido', 'pix', 'final', 'partida', 'filme', 'episodio', 'temporada', 'capitulo', 'onibus', 'resultado', 'entrega', 'encomenda', 'pagamento', 'salario', 'download', 'video',
  'chegar', 'sair', 'voltar', 'cair', 'ele', 'ela', 'eles', 'elas', 'voce', 'eu', 'nos', 'isso', 'aquilo', 'disso', 'meu', 'minha', 'seu', 'sua', 'acordo',
  // jogo
  'cayo perico', 'los santos', 'liberty city', 'vice city', 'night city', 'novigrad', 'skellige', 'whiterun', 'solitude', 'heist', 'boss', 'mapa', 'area', 'base', 'templo', 'speedrun', 'farm', 'farmar', 'cassino', 'rank', 'ranking', 'ouro', 'prata', 'bronze', 'mestre', 'platina',
  // técnico
  'api', 'backend', 'front', 'frontend', 'app', 'bot', 'discord', 'yui', 'painel', 'webhook', 'login', 'home', 'menu', 'site', 'link', 'health', 'endpoint', 'dashboard', 'pasta', 'canal', 'youtube', 'google', 'github', 'instagram', 'repositorio',
  // abstrato
  'sucesso', 'fuga', 'topo', 'fim', 'frente', 'baixo', 'cima', 'ceu', 'conclusao', 'resposta', 'objetivo', 'meta', 'serio', 'loucura', 'embalo', 'brincadeira', 'mundo da lua', 'lado negro', 'mau caminho', 'inscritos', 'seguidores', 'milhao',
  // evento da Yui ou da vida
  'semanal', 'vencimento',
  // aparelho, sistema e pronome ("waze pra iphone", "waze pra todos", "abre o waze no Android")
  'iphone', 'ios', 'android', 'android auto', 'carplay', 'windows', 'mac', 'macbook', 'linux', 'ubuntu', 'pc', 'notebook', 'tablet', 'ipad', 'celular', 'telefone', 'smartphone', 'aparelho', 'smart tv', 'tv', 'alexa',
  'teste', 'waze', 'maps', 'google maps',
  // mais termos técnicos e de app ("quanto tempo daqui pro build", "navega pro Perfil", "me leva pro Notion")
  'deploy', 'build', 'staging', 'docker', 'kubernetes', 'react', 'commit', 'issue', 'tutorial', 'perfil', 'settings', 'configuracoes', 'lobby', 'chat', 'notion', 'gmail', 'whatsapp', 'telegram', 'reddit', 'twitch', 'steam', 'uber', 'banheiro', 'futuro', 'passado',
].join('|') + ')\\b');
const RUA_INICIO = /^(?:rua|av|avenida|praca|travessa|alameda|rodovia|estrada|largo)\b/;
// destino que COMEÇA com pronome ou pergunta ("waze pra todos", "waze pra que serve", "waze pra quem tem iphone"); no meio de um nome ("Bar Que Tal") vale
const PRONOME_INICIO = /^(?:todos|todas|todo\s+mundo|gente|a\s+gente|quem|que|qual|quando|como)\b/;
// lugares comuns: valem como primeira palavra (ou como uma das palavras de um destino de 2 a 4 palavras) numa frase fraca
const LUGARES_COMUNS = new Set([
  'rua', 'av', 'avenida', 'praca', 'travessa', 'alameda', 'rodovia', 'estrada', 'largo', 'shopping', 'hospital', 'aeroporto', 'rodoviaria', 'terminal', 'escola', 'loja', 'mercado', 'supermercado', 'posto', 'igreja',
  'centro', 'farmacia', 'padaria', 'faculdade', 'universidade', 'academia', 'banco', 'praia', 'parque', 'estadio', 'cinema', 'restaurante', 'clinica', 'upa', 'prefeitura', 'cartorio', 'correios', 'hotel',
  'condominio', 'bairro', 'cidade', 'sitio', 'chacara', 'fazenda', 'lago', 'arena', 'ufmt', 'unemat',
]);
// "casa da minha mae", "casa do meu pai", "casa da Maria" são destino (o favorito "casa" é só "casa"/"minha casa"); "casa de bola" não
const CASA_POSSE = /^casa\s+d[aeo]s?\s+(?:meu|minha|meus|minhas|seu|sua|nosso|nossa)\s+\S/;
const CASA_NOME = /^\S+\s+d[aeo]s?\s+\p{Lu}/u; // testada na fala original
// verbo no infinitivo ("zerar o jogo", "ser rico", "entender isso"): é ação, não lugar. Substantivos de lugar que parecem infinitivo ficam de fora.
const INFINITIVO = /^(?:ser|ter|vir|ver|dar|por|ir|\w{2,}(?:ar|er|ir|or))$/;
const NAO_INFINITIVO = new Set(['lugar', 'bar', 'mar', 'lar', 'setor', 'interior', 'exterior', 'corredor', 'polar', 'solar', 'altar', 'pomar']);
// Na pergunta de tempo, um verbo depois da primeira palavra mostra que é evento ("pro Windows atualizar", "pro PR ser aprovado", "pro Gemini responder").
// Só -ar/-er/-ir em minúscula (os nomes em -or, como "Governador" e "Trabalhador", ficam de fora) e sem os adjetivos e palavras de lugar comuns.
const VERBO_DE_EVENTO = /^(?:ser|ter|vir|ver|dar|ir|\w{2,}(?:ar|er|ir))$/;
const NAO_VERBO = new Set(['lugar', 'bar', 'mar', 'lar', 'altar', 'pomar', 'polar', 'solar', 'lunar', 'popular', 'militar', 'escolar', 'familiar', 'celular', 'nuclear', 'regular', 'particular', 'titular', 'auxiliar', 'similar', 'estelar', 'center', 'super', 'poker', 'burger', 'master', 'mister', 'power', 'tower', 'water', 'corner', 'river', 'beer', 'bier', 'elixir', 'nadir']);
function temVerboDeEvento(xn, xo) {
  const pn = xn.split(/\s+/); const po = xo.trim().split(/\s+/);
  if (pn.length !== po.length) return false;
  return pn.some((p, i) => i > 0 && VERBO_DE_EVENTO.test(p) && !NAO_VERBO.has(p) && !/^\p{Lu}/u.test(po[i]));
}

/**
 * O destino parece um lugar? Ordem: (a) vazio/vago/"mim" já saíram antes; (b) começa com dígito: não; (c) NAO_LUGAR: não; (d) primeira palavra no infinitivo: não;
 * (e) frase forte: sim; (f) frase fraca: só se a primeira palavra é lugar comum, é "casa d[aeo] ...", tem nome próprio com maiúscula ou tem 2 a 4 palavras com um lugar comum.
 */
function pareceLugar(xn, xo, forte) {
  const casa = CASA_POSSE.test(xn) || (/^casa\b/.test(xn) && CASA_NOME.test(xo));
  if (!casa) {
    if (/^\d/.test(xn) || PRONOME_INICIO.test(xn)) return false;
    if (!RUA_INICIO.test(xn) && NAO_LUGAR.test(xn)) return false;
    const primeira = xn.split(/\s+/)[0];
    if (INFINITIVO.test(primeira) && !NAO_INFINITIVO.has(primeira) && !/^\p{Lu}/u.test(xo)) return false;
  }
  if (forte || casa) return true;
  const palavras = xn.split(/\s+/);
  if (LUGARES_COMUNS.has(palavras[0])) return true;
  if (/(?:^|\s)\p{Lu}/u.test(xo)) return true; // nome próprio ("Cuiabá", "Casa da Maria")
  return palavras.length >= 2 && palavras.length <= 4 && palavras.some((p) => LUGARES_COMUNS.has(p));
}

function detectarRota(n, o) {
  const forte = FRASE_FORTE.test(n);
  for (const { re, tempo } of ROTA) {
    const m = re.exec(n);
    if (!m) continue;
    if (tempo && SEMPRE_NAO_ROTA.test(n)) return null;
    const [i0, i1] = m.indices.groups.x;
    let ini = i0; let fim = i1;
    for (let volta = 0; volta < 8; volta += 1) {
      let mudou = false;
      for (const f of FIM_DESTINO) { const r = f.exec(n.slice(ini, fim)); if (r) { fim = ini + r.index; mudou = true; } }
      const art = /^(?:(?:o|a|os|as|um|uma)\s+)+(?=\S)/.exec(n.slice(ini, fim));
      if (art) { ini += art[0].length; mudou = true; }
      if (!mudou) break;
    }
    const xn = n.slice(ini, fim).trim();
    const xo = o.slice(ini, fim);
    if (!xn) return null;
    if (RE_CASA.test(xn)) return { tipo: 'rota', favorito: 'home' };
    if (RE_TRABALHO.test(xn)) return { tipo: 'rota', favorito: 'work' };
    if (tempo && DATA_OU_HORA.test(xn) && !RUA.test(xn)) return null; // "quanto tempo ... sexta/natal/18h" é tempo de calendário
    if (tempo && temVerboDeEvento(xn, xo)) return null; // "quanto tempo leva pro Claude responder" é espera, não viagem
    if (/^(?:de\s+carro|daqui|agora|hoje|amanha|de\s+novo|por\s+favor|pfv|ai|ae|dia\s+\d.*|as\s+\d.*|(?:de|pela|a)\s+(?:manha|tarde|noite))$/.test(xn)) return null; // "rota de carro pra hoje"
    if (DESTINO_VAGO.test(xn) || !/[\p{L}\p{N}]/u.test(xn) || xn.length < 2 || xn.length > 150) return null;
    if (!pareceLugar(xn, xo, forte)) return null;
    const destino = limparParaUrl(xo);
    return destino ? { tipo: 'rota', destino } : null;
  }
  return null;
}

/**
 * A fala é um pedido para o celular? Só no COMEÇO da fala (depois de vocativo ou saudação opcional). Função pura.
 *  -> null | { tipo: 'musica', consulta } | { tipo: 'musica_vaga' } | { tipo: 'rota', destino } | { tipo: 'rota', favorito: 'home' | 'work' }
 */
export function detectarPedido(texto) {
  if (typeof texto !== 'string') return null; // o texto do chat é sempre string; objeto com toString que lança não derruba a rota
  const nfc = texto.normalize('NFC').replace(INVISIVEIS, '').replace(CONTROLES, ' ').replace(/\s+/g, ' ').trim();
  if (!nfc || nfc.length > MAX_FALA) return null;
  let n = normalizar(nfc);
  if (n.length !== nfc.length) return null; // nunca recortar com índices que não batem
  if (/\bletras?\b/.test(n) || /\bspotify\b/.test(n)) return null; // a letra tem a pré-rota própria; Spotify tem o dele
  const abertura = RE_ABERTURA.exec(n);
  const off = abertura ? abertura[0].length : 0;
  const o = nfc.slice(off);
  n = n.slice(off);
  if (!n) return null;
  return detectarMusica(n, o) ?? detectarRota(n, o);
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// O serviço (cache, cota, TomTom e a música)
// ─────────────────────────────────────────────────────────────────────────────────────────────

const comPrazo = (promessa, ms, valor) => {
  let timer;
  const esgotou = new Promise((resolve) => { timer = setTimeout(() => resolve(valor), ms); });
  return Promise.race([Promise.resolve(promessa).catch(() => valor), esgotou]).finally(() => clearTimeout(timer));
};

/** Busca no YouTube pelo yt-dlp (sem cota da API); carregada só quando preciso. O núcleo não importa src/music/ (ver busca.js). */
async function buscarMusicaPadrao(consulta) {
  const { buscarMusicaYtdlp } = await import('./busca.js');
  return buscarMusicaYtdlp(consulta);
}

const formatarKm = (metros) => { const km = metros / 1000; return String(km >= 100 ? Math.round(km) : Math.round(km * 10) / 10).replace('.', ','); };

/**
 * O serviço das ações. Tudo injetável para teste: `buscarMusica(consulta) -> [{ id, title }]`, `fetchImpl`, `agora`, `urls` da TomTom.
 * @returns {{ rotear: Function, estado: Function }}
 */
export function criarCelularApps({ buscarMusica = buscarMusicaPadrao, fetchImpl = undefined, agora = () => Date.now(), prazoMusicaMs = PRAZO_MUSICA_MS, prazoTomTomMs = PRAZO_TOMTOM_MS, urls = undefined } = {}) {
  const cacheMusica = new Map(); // texto normalizado -> { url, texto, resultado, em }
  const cacheRota = new Map(); // destino normalizado|origem a 2 casas -> { lugar, tempo, em }
  let consultas = []; // instantes das consultas à TomTom na última hora

  const guardar = (mapa, chave, valor) => { mapa.delete(chave); mapa.set(chave, valor); while (mapa.size > CACHE_MAX) mapa.delete(mapa.keys().next().value); };
  const vigente = (mapa, chave, ttl) => { const v = mapa.get(chave); if (!v) return null; if (agora() - v.em > ttl) { mapa.delete(chave); return null; } return v; };

  /** Falha fechada: qualquer dúvida na conta = sem consulta. */
  function consumirCota(env) {
    try {
      const limite = rotasPorHora(env);
      if (limite === 0) return true;
      const t = agora();
      consultas = consultas.filter((x) => t - x < HORA_MS);
      if (consultas.length >= limite) return false;
      consultas.push(t);
      return true;
    } catch { return false; }
  }

  async function tocar(consulta) {
    const chave = normalizar(consulta).replace(/\s+/g, ' ').trim();
    const guardado = vigente(cacheMusica, chave, CACHE_MUSICA_MS);
    if (guardado) return { handled: true, text: guardado.texto, acao: acaoMusica(guardado.url) ?? undefined, app: 'youtube-music', resultado: guardado.resultado, cache: true };
    let faixas = [];
    try { faixas = await comPrazo(Promise.resolve().then(() => buscarMusica(consulta)), prazoMusicaMs, []); } catch { faixas = []; }
    const faixa = (Array.isArray(faixas) ? faixas : []).find((f) => RE_ID_YT.test(String(f?.id ?? '')));
    if (faixa) {
      const titulo = limparParaFala(faixa.title, 100) || limparParaFala(consulta, 100);
      const url = urlMusicaVideo(faixa.id);
      const texto = `Achei "${titulo}" no YouTube Music.`;
      guardar(cacheMusica, chave, { url, texto, resultado: 'faixa', em: agora() });
      return { handled: true, text: texto, acao: acaoMusica(url) ?? undefined, app: 'youtube-music', resultado: 'faixa' };
    }
    const url = urlMusicaBusca(consulta);
    const texto = `Busca de "${limparParaFala(consulta, 100)}" no YouTube Music pronta.`;
    return { handled: true, text: texto, acao: url ? acaoMusica(url) ?? undefined : undefined, app: 'youtube-music', resultado: 'busca' };
  }

  async function rota(pedido, posicao, env) {
    const resp = (texto, url, resultado) => ({ handled: true, text: texto, acao: url ? acaoWaze(url) ?? undefined : undefined, app: 'waze', resultado });
    if (pedido.favorito) {
      return resp(pedido.favorito === 'home' ? 'Rota até a sua casa no Waze.' : 'Rota até o seu trabalho no Waze.', urlWazeFavorito(pedido.favorito), 'favorito');
    }
    const destino = limparParaUrl(pedido.destino);
    const falado = limparParaFala(destino, 120) || 'o destino';
    const porNome = urlWazeBusca(destino);
    const chave = chaveDaTomTom(env);
    if (!chave) return resp(`Rota até ${falado} no Waze. O tempo com trânsito aparece lá.`, porNome, 'sem-chave');
    const posicaoOk = posicao && Number.isFinite(posicao.lat) && Number.isFinite(posicao.lon) && Math.abs(posicao.lat) <= 90 && Math.abs(posicao.lon) <= 180;
    if (!posicaoOk) return resp(`Rota até ${falado} no Waze. Sem a sua localização por aqui, o tempo aparece lá.`, porNome, 'sem-posicao');
    const origem = { lat: posicao.lat, lon: posicao.lon };
    const chaveCache = `${normalizar(destino).replace(/\s+/g, ' ')}|${origem.lat.toFixed(2)},${origem.lon.toFixed(2)}`;
    let achado = vigente(cacheRota, chaveCache, CACHE_ROTA_MS);
    if (!achado) {
      if (!consumirCota(env)) return resp(`Já calculei muitas rotas na última hora. Rota até ${falado} no Waze; o tempo aparece lá.`, porNome, 'cota');
      const base = (urls ?? urlsDaTomTom(env)).base;
      const f = fetchImpl ?? globalThis.fetch;
      const lugar = await acharLugar({ destino, origem, chave, fetchImpl: f, base, prazoMs: prazoTomTomMs });
      if (!lugar.ok) return resp(`Não achei "${falado}" no mapa, então a rota no Waze busca por esse nome.`, porNome, 'nao-achou');
      const tempo = await calcularTempo({ origem, destino: lugar, chave, fetchImpl: f, base, prazoMs: prazoTomTomMs });
      achado = { lugar, tempo: tempo.ok ? tempo : null, em: agora() };
      if (tempo.ok) guardar(cacheRota, chaveCache, achado);
    }
    const nome = limparParaFala(achado.lugar.nome, 120) || falado;
    const url = urlWazeLugar(achado.lugar.lat, achado.lugar.lon) ?? porNome;
    if (!achado.tempo) return resp(`Rota até ${nome} no Waze. O tempo com trânsito aparece lá.`, url, 'sem-tempo');
    const minutos = Math.max(1, Math.round(achado.tempo.segundos / 60));
    const atraso = Math.round(achado.tempo.atrasoSegundos / 60);
    const extra = atraso >= 2 ? ` O trânsito está somando uns ${atraso} min.` : '';
    return resp(`Até ${nome}: uns ${minutos} min de carro (${formatarKm(achado.tempo.metros)} km), com o trânsito de agora.${extra} Rota no Waze pronta.`, url, 'tempo');
  }

  return {
    /**
     * @param {{ texto: string, posicao?: { lat: number, lon: number } | null, env?: object }} a
     * @returns {Promise<{ handled: boolean, text?: string, acao?: object, app?: string | null, resultado?: string }>}
     */
    async rotear({ texto, posicao = null, env = process.env }) {
      const pedido = detectarPedido(texto);
      if (!pedido) return { handled: false };
      if (pedido.tipo === 'musica_vaga') return { handled: true, text: 'Qual música você quer ouvir?', app: null, resultado: 'musica-vaga' };
      if (pedido.tipo === 'musica') return tocar(pedido.consulta);
      return rota(pedido, posicao, env);
    },
    estado: () => ({ musicas: cacheMusica.size, rotas: cacheRota.size, consultasNaHora: consultas.filter((x) => agora() - x < HORA_MS).length }),
  };
}

let compartilhado = null;
/** O serviço do processo (cache e cota compartilhados entre os pedidos). */
export function celularAppsDoProcesso() { compartilhado ??= criarCelularApps(); return compartilhado; }
export function resetCelularParaTestes() { compartilhado = null; }
