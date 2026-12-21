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

// Pergunta de tempo ("quanto tempo", "quanto demora", "qual o tempo", "em quanto tempo", "quanto falta").
const RE_PERGUNTA_DE_TEMPO = /\b(?:quanto tempo|em quanto tempo|qual (?:o )?tempo|quanto (?:demora|leva|falta))\b/;
// Sinal claro de deslocamento: o tempo é de viagem ("pra chegar", "de carro", "ir até").
const RE_DESLOCAMENTO = /\b(?:chegar|chego|chegamos|chegarei|ir|vou|dirigir|dirigindo|andar|caminhar|carro|moto|onibus|bicicleta|a pe)\b/;
// "até o/a/um/uma/lá/aqui": destino provável, mas pode ser data ("até o natal"), então cede à RE_DATA_OU_HORA.
const RE_ATE_DESTINO = /\bate (?:o|a|os|as|um|uma|la|aqui)\b/;
// "quanto tempo até o natal / sexta / as 18h": contagem de data ou horário, não rota.
const RE_DATA_OU_HORA = /\b(?:natal|ano novo|carnaval|pascoa|feriado|ferias|aniversario|casamento|show|jogo|prova|data|amanha|semana|mes|ano|segunda|terca|quarta|quinta|sexta|sabado|domingo|dia \d{1,2}|\d{1,2}\s*(?:h|hs|horas?)\b|\d{1,2}:\d{2}|as \d{1,2}|meio[- ]dia|meia[- ]noite)\b/;
const RE_PEDIDO_DE_ROTA = [
  /\bwaze\b/,
  /\bme lev(?:a|ar|e)\b.*\b(?:pra|para|pro|ate|ao|na|no)\b/,
  /\bcomo (?:eu )?chego\b/,
  /\bcomo (?:eu )?vou (?:ate|pra|para|pro)\b/,
  /\brota (?:ate|pra|para|pro)\b/,
  /\bnavega(?:r)? (?:ate|pra|para|pro)\b/,
  /\bquero ir (?:ate|pra|para|pro|na|no|ao)\b/,
];

/** Espelho simples da detecção de rota do servidor: decide só se vale pedir a posição ao Android. */
export function pareceRota(texto: unknown): boolean {
  if (typeof texto !== 'string' || !texto.trim()) return false;
  const t = normalizar(texto);
  if (RE_PERGUNTA_DE_TEMPO.test(t)) {
    if (RE_DESLOCAMENTO.test(t)) return true;
    return RE_ATE_DESTINO.test(t) && !RE_DATA_OU_HORA.test(t);
  }
  return RE_PEDIDO_DE_ROTA.some((re) => re.test(t));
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
