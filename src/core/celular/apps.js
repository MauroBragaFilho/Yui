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

const CONTROLES = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
const MARKDOWN = /[*_~`|>#[\]\\]/g;

/** Texto sem par substituto solto (o encodeURIComponent lançaria). */
const bemFormado = (s) => (typeof s.toWellFormed === 'function' ? s.toWellFormed() : s.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd'));

/** Minúsculas e sem acento, com o MESMO comprimento do texto de entrada (para recortar o original pelos mesmos índices). */
const normalizar = (s) => [...s].map((c) => { const b = [...c.normalize('NFD')][0] ?? c; return [...b.toLowerCase()][0] ?? b; }).join('');

/** Texto que a Yui FALA (sem markdown nem controle, aspas simples), cortado em `max` caracteres. Serve para título e nome de lugar (dados externos). */
export function limparParaFala(valor, max) {
  const t = bemFormado(String(valor ?? '')).replace(CONTROLES, ' ').replace(MARKDOWN, '').replace(/"/g, "'").replace(/\s+/g, ' ').trim();
  return [...t].slice(0, max).join('').trim();
}

/** Texto que vai para dentro de uma URL (antes de codificar): sem controle, uma linha só, até `max` caracteres. */
function limparParaUrl(valor, max = MAX_TEXTO_URL) {
  const t = bemFormado(String(valor ?? '')).replace(CONTROLES, ' ').replace(/\s+/g, ' ').trim();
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
const RE_ABERTURA = /^(?:(?:oi|ola|ei|opa|fala|hey|eai|e ai|yui|por favor|pfv|bom dia|boa tarde|boa noite|entao)(?=[\s,!.:;-]|$)[\s,!.:;-]*)+/;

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
  /^(?:uma|um|alguma|algum)\s+(?:(?:musica|cancao|faixa|coisa|som)\s+)?(?:do|da|de|dos|das)\s+/,
  /^(?:a|uma|essa|aquela)\s+(?:musica|cancao|faixa)\s+(?:(?:do|da|de|dos|das)\s+)?/,
  /^(?:musica|cancao|faixa)\s+(?:(?:do|da|de)\s+)?/,
  /^["'“”]+/,
];
const VAGO = /^(?:alguma\s+coisa|algo|alguma\s+musica|uma\s+musica|uma\s+cancao|um\s+som|qualquer\s+coisa|qualquer\s+musica|qualquer\s+uma|uma\s+qualquer|alguma|algum|uma|um|musica|musicas|a\s+musica|ai|ae|agora|uma\s+musica\s+(?:qualquer|ai)|(?:a|o)\s+que\s+voce\s+quiser|uma\s+(?:boa|legal)|alguma\s+boa|som)$/;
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
  /^(?:o\s+que|sua|suas|seu|seus|voce|vc|ele|ela|eles|elas|isso|aquilo|minha|meu|tua|teu|a\s+sua|o\s+seu|um\s+podcast|o\s+podcast|podcast|noticias?|as\s+noticias|radio|audio|audiolivro|audiobook|opiniao|resposta|explicacao)\b/,
  /\bvoce\b/,
];
// adjetivo de clima solto depois de "uma música": a palavra "música" fica na busca ("toca uma música animada")
const ADJETIVO_DE_MUSICA = /^(?:animad[ao]s?|trist[ea]s?|calm[ao]s?|bo[ao]s?|legais?|nov[ao]s?|antig[ao]s?|romantic[ao]s?|alegres?|lent[ao]s?|rapid[ao]s?|tranquil[ao]s?|relaxantes?|energetic[ao]s?|sertanej[ao]s?|gospel|religios[ao]s?|infantil|dancante|dancavel)$/;

/** Corta a fala (normalizada `n`, original `o`, mesmo comprimento) entre os índices; devolve o par. */
function recorteDoTexto(n, o, ini, fim) { return { n: n.slice(ini, fim), o: o.slice(ini, fim) }; }

function detectarMusica(n, o) {
  for (const re of MUSICA) {
    const m = re.exec(n);
    if (!m) continue;
    const [i0, i1] = m.indices.groups.x;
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
    if (NAO_E_MUSICA.some((r) => r.test(limpo))) return null;
    if (ELOGIO_DE_QUEM_TOCA.test(limpo) && /^\p{Ll}/u.test(xo.trim())) return null;
    if (re === MUSICA[1] && NAO_E_OUVIR.some((r) => r.test(limpo))) return null;
    if (!/[\p{L}\p{N}]/u.test(limpo) || limpo.length > 120 || limpo.split(/\s+/).length > 14) return null;
    const consulta = limparParaUrl(xo);
    return consulta ? { tipo: 'musica', consulta } : null;
  }
  return null;
}

const VERBO_TEMPO = '(?:eu\\s+)?(?:levo|leva|demora|vou\\s+levar|vai\\s+levar|vai\\s+demorar)';
// `forte`: a própria frase já diz que é viagem ("pra chegar", "de carro", "daqui", "leva", "waze"); as outras ("até X", "me leva pra X",
// "como chego em X", "rota pra X") só valem se o destino parecer um lugar (ver pareceLugar).
const ROTA = [
  { re: /^quanto\s+(?:tempo\s+(?:(?:eu\s+)?(?:levo|leva|demora|da|vou\s+levar|vai\s+levar|vai\s+demorar)\s+)?|(?:eu\s+)?(?:levo|leva|demora|vou\s+levar|vai\s+levar|vai\s+demorar)\s+)(?:pra|para|ate)\s+chegar\s+(?:em|no|na|ao|a|ate)\s+(?<x>.+)$/d, tempo: true, forte: true },
  { re: /^quanto\s+tempo\s+(?:de\s+carro\s+daqui|daqui\s+de\s+carro|de\s+carro|daqui)\s+(?:ate|pra|para)\s+(?<x>.+)$/d, tempo: true, forte: true },
  { re: new RegExp(`^quanto\\s+(?:tempo\\s+)?${VERBO_TEMPO}\\s+(?:de\\s+carro\\s+)?(?:daqui\\s+)?(?:ate|pra|para)\\s+(?<x>.+)$`, 'd'), tempo: true, forte: true },
  { re: /^quanto\s+tempo\s+ate\s+(?<x>.+)$/d, tempo: true },
  { re: /^me\s+(?:leva|leve|levar)\s+(?:pra|pro|para|ate|ao|a|no|na)\s+(?<x>.+)$/d },
  { re: /^como\s+(?:eu\s+)?chego\s+(?:em|no|na|ao|a)\s+(?<x>.+)$/d },
  { re: /^rota\s+(?:pra|pro|para|ate)\s+(?<x>.+)$/d },
  { re: /^(?:abre|abrir|abra)\s+o\s+waze\s+(?:pra|pro|para|ate|no|na|em|ao|a)\s+(?<x>.+)$/d, forte: true },
  { re: /^(?:navega|navegar|navegue)\s+(?:pra|pro|para|ate)\s+(?<x>.+)$/d, forte: true },
];
const FIM_DESTINO = [
  /\s+(?:de\s+carro|daqui|agora|no\s+waze|pelo\s+waze|no\s+maps|hoje|por\s+favor|pfv|pra\s+mim|com\s+(?:o\s+)?transito|de\s+uber|ai|ae)$/,
  /[\s.,!?;:"'“”…]+$/,
];
const RE_CASA = /^(?:(?:a\s+)?minha\s+casa|casa|em\s+casa|(?:a\s+)?(?:minha\s+)?residencia)$/;
const RE_TRABALHO = /^(?:(?:o\s+)?meu\s+(?:trabalho|servico|emprego)|(?:o\s+)?trabalho|(?:o\s+)?servico)$/;
const DESTINO_VAGO = /^(?:la|ali|ai|aqui|aca|esse\s+lugar|algum\s+lugar|um\s+lugar|onde|la\s+perto|qualquer\s+lugar)$/;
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

// Palavras que mostram que o destino é evento, jogo, tarefa ou conversa, e não um lugar.
const NAO_LUGAR = new RegExp('\\b(?:' + [
  'lancamento', 'jogo', 'jogos', 'game', 'games', 'gta', 'minecraft', 'fortnite', 'roblox', 'fifa', 'skyrim', 'fallout', 'cyberpunk', 'witcher', 'zelda', 'nivel', 'fase', 'missao', 'servidor', 'live',
  'show', 'prova', 'reuniao', 'almoco', 'jantar', 'cafe', 'pedido', 'pix', 'final', 'partida', 'filme', 'episodio', 'temporada', 'capitulo', 'onibus', 'resultado', 'entrega', 'encomenda', 'pagamento', 'salario', 'download', 'video',
  'chegar', 'sair', 'voltar', 'cair', 'ele', 'ela', 'eles', 'elas', 'voce', 'eu', 'nos', 'isso', 'aquilo', 'disso', 'meu', 'minha', 'seu', 'sua', 'acordo',
].join('|') + ')\\b');
// verbo no infinitivo ("zerar o jogo", "chegar o pedido", "ser rico", "entender isso"): é ação, não lugar
const INFINITIVO = /\b(?:ser|ter|vir|ver|dar|por|ir|\w{2,}(?:ar|er|ir|or))\b/;

/** O destino parece um lugar? Rua/shopping/aeroporto etc., nome próprio (maiúscula na fala original) ou uma ou duas palavras curtas sem verbo. */
function pareceLugar(xn, xo) {
  if (NAO_LUGAR.test(xn)) return false;
  if (RUA.test(xn)) return true;
  const palavras = xn.split(/\s+/).length;
  if (palavras > 8) return false;
  if (/(?:^|\s)\p{Lu}/u.test(xo)) return true; // nome próprio ("Cuiabá", "Casa da Maria")
  return palavras <= 3 && (palavras === 1 || !INFINITIVO.test(xn)); // uma palavra só ("lugar", "centro") não é frase com verbo
}

function detectarRota(n, o) {
  for (const { re, tempo, data, forte } of ROTA) {
    const m = re.exec(n);
    if (!m) continue;
    if (tempo && SEMPRE_NAO_ROTA.test(n)) return null;
    const [i0, i1] = m.indices.groups.x;
    let ini = i0; let fim = i1;
    for (let volta = 0; volta < 8; volta += 1) {
      let mudou = false;
      for (const f of FIM_DESTINO) { const r = f.exec(n.slice(ini, fim)); if (r) { fim = ini + r.index; mudou = true; } }
      const art = /^(?:o|a|os|as|um|uma)\s+(?=\S)/.exec(n.slice(ini, fim));
      if (art) { ini += art[0].length; mudou = true; }
      if (!mudou) break;
    }
    const xn = n.slice(ini, fim).trim();
    const xo = o.slice(ini, fim);
    if (!xn) return null;
    if (RE_CASA.test(xn)) return { tipo: 'rota', favorito: 'home' };
    if (RE_TRABALHO.test(xn)) return { tipo: 'rota', favorito: 'work' };
    if (tempo && DATA_OU_HORA.test(xn) && !RUA.test(xn)) return null; // "quanto tempo ... sexta/natal/18h" é tempo de calendário
    if (DESTINO_VAGO.test(xn) || !/[\p{L}\p{N}]/u.test(xn) || xn.length < 2 || xn.length > 150) return null;
    if (forte ? (NAO_LUGAR.test(xn) && !RUA.test(xn)) : !pareceLugar(xn, xo)) return null;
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
  const nfc = String(texto ?? '').normalize('NFC').replace(CONTROLES, ' ').replace(/\s+/g, ' ').trim();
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
