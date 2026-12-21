// Lógica pura das ações que a Yui pede ao celular (abrir YouTube Music e Waze) e da posição só para rota.
// Contrato com o servidor: campo `yui_acao` na resposta do chat e cabeçalho opcional `X-Yui-Local`.
// O app só abre URL desta lista fechada; qualquer outra coisa é recusada.

export type AppDaAcao = 'youtube-music' | 'waze';

export interface AcaoDaYui {
  tipo: 'abrir';
  app: AppDaAcao;
  url: string;
  rotulo: string;
}

export const ROTULO_DA_ACAO: Readonly<Record<AppDaAcao, string>> = { 'youtube-music': 'Tocar no YouTube Music', waze: 'Abrir no Waze' };
export const NOME_DO_APP: Readonly<Record<AppDaAcao, string>> = { 'youtube-music': 'YouTube Music', waze: 'Waze' };

export const MAX_URL_ACAO = 600;
export const MAX_TEXTO_BUSCA = 200;

const ehObjeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Texto vindo de encodeURIComponent: só os caracteres que ele deixa passar e sequências %XX. */
const RE_CODIFICADO = /^(?:%[0-9A-Fa-f]{2}|[A-Za-z0-9\-_.!~*'()])+$/;
const RE_NUMERO = /^-?\d{1,3}(?:\.\d{1,6})?$/;

function textoCodificadoValido(codificado: string): boolean {
  if (!RE_CODIFICADO.test(codificado)) return false;
  try {
    const texto = decodeURIComponent(codificado);
    return texto.trim().length > 0 && [...texto].length <= MAX_TEXTO_BUSCA; // conta caracteres como o servidor (emoji = 1)
  } catch {
    return false;
  }
}

function coordenadasValidas(lat: string, lon: string): boolean {
  if (!RE_NUMERO.test(lat) || !RE_NUMERO.test(lon)) return false;
  const a = Number(lat);
  const o = Number(lon);
  return Number.isFinite(a) && Number.isFinite(o) && a >= -90 && a <= 90 && o >= -180 && o <= 180;
}

const PREFIXO_MUSICA = 'https://music.youtube.com/';
const PREFIXO_WAZE = 'https://waze.com/ul?';

function urlDaMusicaValida(url: string): boolean {
  if (!url.startsWith(PREFIXO_MUSICA)) return false;
  const resto = url.slice(PREFIXO_MUSICA.length);
  if (/^watch\?v=[A-Za-z0-9_-]{11}$/.test(resto)) return true;
  const busca = /^search\?q=([^&#?]+)$/.exec(resto);
  return busca !== null && textoCodificadoValido(busca[1]);
}

function urlDoWazeValida(url: string): boolean {
  if (!url.startsWith(PREFIXO_WAZE)) return false;
  const resto = url.slice(PREFIXO_WAZE.length);
  const ll = /^ll=([^,&]+),([^,&]+)&navigate=yes$/.exec(resto);
  if (ll) return coordenadasValidas(ll[1], ll[2]);
  if (resto === 'favorite=home&navigate=yes' || resto === 'favorite=work&navigate=yes') return true;
  const q = /^q=([^&#?]+)&navigate=yes$/.exec(resto);
  return q !== null && textoCodificadoValido(q[1]);
}

/** Confere o `yui_acao` do servidor. Devolve a ação limpa ou null (nada que fuja do contrato é aceito). */
export function validarAcao(bruta: unknown): AcaoDaYui | null {
  if (!ehObjeto(bruta)) return null;
  const { tipo, app, url, rotulo } = bruta;
  if (tipo !== 'abrir' || (app !== 'youtube-music' && app !== 'waze')) return null;
  if (typeof url !== 'string' || url.length === 0 || url.length > MAX_URL_ACAO) return null;
  if (typeof rotulo !== 'string' || rotulo !== ROTULO_DA_ACAO[app]) return null;
  const valida = app === 'youtube-music' ? urlDaMusicaValida(url) : urlDoWazeValida(url);
  return valida ? { tipo: 'abrir', app, url, rotulo } : null;
}

/** Minúsculas e sem acento, para as regras abaixo. */
function normalizar(texto: string): string {
  return texto.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
}

// Abertura opcional, como no servidor: "yui,", "oi", "por favor", "bom dia"... (só no começo da fala).
const RE_ABERTURA = /^(?:(?:oi|ola|ei|opa|fala|hey|eai|e ai|yui|por favor|pfv|bom dia|boa tarde|boa noite|entao|(?:vc|voce) sabe|me diz|me fala)(?=[\s,!.:;-]|$)[\s,!.:;-]*)+/;
// As mesmas formas de rota do servidor (src/core/celular/apps.js, ROTA): só no começo da fala, depois da abertura.
const Q = '(?:quanto|qnt|qto|qnto)';
const T = '(?:tempo|tmp)';
const VERBO = '(?:eu )?(?:levo|leva|demora|vou levar|vai levar|vai demorar)';
const MODO = '(?:(?:de carro|daqui|de moto|de uber|no waze|pelo waze)[\\s,]+)*';
// Perguntas de tempo: o destino não pode ser data nem hora ("quanto tempo até o natal", "até as 18h").
const RE_ROTA_TEMPO = [
  new RegExp('^' + Q + ' (?:' + T + ' (?:(?:eu )?(?:levo|leva|demora|da|vou levar|vai levar|vai demorar) )?|' + VERBO + ' )(?:pra|para|ate) chegar (?:em|no|na|ao|a|ate) (.+)$'),
  new RegExp('^' + Q + ' ' + T + ' (?:de carro daqui|daqui de carro|de carro|daqui) (?:ate|pra|pro|para) (.+)$'),
  new RegExp('^' + Q + ' (?:' + T + ' )?(?:' + VERBO + ' |da )?(?:pra|para) ir (?:de carro )?(?:ate|pra|pro|para|ao|a|no|na|em) (.+)$'),
  new RegExp('^' + Q + ' (?:' + T + ' )?' + VERBO + ' (?:de carro )?(?:daqui )?(?:ate|pra|pro|para) (.+)$'),
  new RegExp('^' + Q + ' ' + T + ' ate (.+)$'),
];
// Pedidos diretos ("me leva pra X", "como chego em X", "rota pra X", "abre o waze pra X", "navega pra X", "waze pra X").
const RE_ROTA_PEDIDO = [
  new RegExp('^me (?:leva|leve|levar) ' + MODO + '(?:pra|pro|para|ate|ao|a|no|na) (.+)$'),
  new RegExp('^como (?:eu )?chego ' + MODO + '(?:em|no|na|ao|a) (.+)$'),
  new RegExp('^rota ' + MODO + '(?:pra|pro|para|ate) (.+)$'),
  new RegExp('^(?:abre|abrir|abra) o waze ' + MODO + '(?:pra|pro|para|ate|no|na|em|ao|a) (.+)$'),
  new RegExp('^(?:navega|navegar|navegue) ' + MODO + '(?:pra|pro|para|ate) (.+)$'),
  /^(?:(?:no|pelo) )?waze[\s,]+(?:me (?:leva|leve) )?(?:pra|pro|para|ate) (.+)$/,
];
// Data ou hora no destino da pergunta de tempo: contagem, não viagem.
const RE_DATA_OU_HORA = /\b(?:natal|ano novo|reveillon|carnaval|pascoa|feriado|ferias|aniversario|formatura|amanha|hoje|ontem|semana|mes|ano|segunda|terca|quarta|quinta|sexta|sabado|domingo|dia \d{1,2}|\d{1,2}\s*(?:h|hs|horas?|min|minutos?)\b|\d{1,2}:\d{2}|as \d{1,2}|meio[- ]dia|meia[- ]noite)\b/;
// Palavra de rua ou lugar: com ela, a data no fim não anula a viagem ("até o shopping amanhã").
const RE_LUGAR = /\b(?:rua|av|avenida|praca|shopping|hospital|aeroporto|rodoviaria|terminal|escola|loja|mercado|supermercado|posto|igreja|centro|farmacia|padaria|faculdade|academia|casa|trabalho)\b/;
// Destino que começa com verbo no infinitivo ("pra assar um bolo", "pra zerar o jogo") ou com "mim" não é viagem.
const NAO_INFINITIVO = new Set(['lugar', 'bar', 'mar', 'lar', 'setor', 'interior', 'exterior', 'corredor', 'polar', 'solar', 'altar', 'pomar']);
const FRASE_FORTE = /\b(?:(?:pra|para|ate) chegar|de carro|daqui|dirigindo|de moto|de uber|waze)\b/;
// Destino que é evento, tarefa, jogo ou termo técnico ("até o jogo acabar", "até a reunião", "no nível 50", "pro site"): sem leitura do GPS à toa.
const NAO_VIAGEM = /\b(?:acabar|terminar|comecar|cair|sair|voltar|reuniao|lancamento|jogo|gta|salario|pagamento|entrega|resultado|nivel|fase|rank|topo|site|app|api|cayo|perico|discord|painel|menu|pasta|canal|live|show|pedido|encomenda|fim|frente|conclusao|video|onibus|serio|banheiro|iphone|android|windows|linux|build|deploy)\b|^\d/;
const RUA_INICIO = /^(?:rua|av|avenida|praca|travessa|alameda|rodovia|estrada|largo)\b/;
// A data ou a hora no fim sai do destino, como no servidor: "até Cuiabá amanhã" é viagem; "até amanhã" não.
const FIM_DO_DESTINO = /(?:[\s.,!?;:]+|\s+(?:hoje|amanha|agora|dia \d{1,2}(?:\/\d{1,2})?|as \d{1,2}(?:\s*h|:\d{2})?|(?:de|pela|a) (?:manha|tarde|noite)|de novo|outra vez|mais uma vez|de carro|daqui|por favor|pfv))$/;
function semFim(destino: string): string {
  let d = destino;
  for (let i = 0; i < 8 && FIM_DO_DESTINO.test(d); i += 1) d = d.replace(FIM_DO_DESTINO, '');
  return d.trim();
}

function destinoServe(destino: string, frase: string): boolean {
  const d = destino.replace(/^(?:o|a|os|as|um|uma) /, '').trim();
  if (!d || /^(?:mim|la|ali|ai|aqui|aca)\b/.test(d)) return false;
  if (!RUA_INICIO.test(d) && NAO_VIAGEM.test(d)) return false;
  const primeira = d.split(' ')[0] ?? '';
  if (!FRASE_FORTE.test(frase) && /^(?:ser|ter|vir|ver|dar|por|ir|\w{2,}(?:ar|er|ir|or))$/.test(primeira) && !NAO_INFINITIVO.has(primeira)) return false;
  return true;
}

/**
 * Espelho da detecção de rota do servidor: decide só se vale pedir a posição ao Android antes de enviar a fala.
 * Aqui o erro barato é pedir à toa (aparece o diálogo da permissão uma vez); não pedir faz o tempo sumir. Por isso é um pouco mais aberto
 * que o servidor (não confere a lista de lugares nem as palavras de jogo), mas só aceita as mesmas formas, no começo da fala.
 */
export function pareceRota(texto: unknown): boolean {
  if (typeof texto !== 'string' || !texto.trim()) return false;
  const t = normalizar(texto).replace(RE_ABERTURA, '');
  for (const re of RE_ROTA_TEMPO) {
    const m = re.exec(t);
    if (!m) continue;
    const destino = semFim(m[1] ?? '');
    if (!destino || (RE_DATA_OU_HORA.test(destino) && !RE_LUGAR.test(destino))) return false;
    return destinoServe(destino, t);
  }
  for (const re of RE_ROTA_PEDIDO) {
    const m = re.exec(t);
    if (m) return destinoServe(m[1] ?? '', t);
  }
  return false;
}

/** "lat,lon" com 3 casas para o cabeçalho X-Yui-Local, ou null se os números não servirem. */
export function cabecalhoDeLocal(lat: unknown, lon: unknown): string | null {
  if (typeof lat !== 'number' || typeof lon !== 'number') return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  const arredondar = (n: number) => {
    const s = n.toFixed(3);
    return s === '-0.000' ? '0.000' : s;
  };
  return `${arredondar(lat)},${arredondar(lon)}`;
}

/** Opção guardada no aparelho: sem valor guardado vale o padrão (ligada). */
export function opcaoLigada(guardado: string | null | undefined, padrao = true): boolean {
  if (guardado === '1') return true;
  if (guardado === '0') return false;
  return padrao;
}

/** Aviso curto quando o Android não abre o endereço (app ausente). */
export function avisoDeFalhaAoAbrir(app: AppDaAcao): string {
  return `Não consegui abrir o ${NOME_DO_APP[app]}. Ele está instalado?`;
}
