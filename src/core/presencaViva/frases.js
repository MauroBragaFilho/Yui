// AS FRASES DO DONO para a lista de canais do status (pré-rota por CÓDIGO, antes da IA; só o dono, em qualquer lugar onde ele fale com a Yui; sem importar nada do Discord):
//   "Yui, coloca o canal do Fulano no seu status https://www.youtube.com/@fulano"      (ou /channel/UC..., ou https://twitch.tv/fulano)
//   "tira o Fulano do seu status"
//   "quem está no seu status?"
// Só os domínios oficiais (youtube.com, youtu.be, twitch.tv) são aceitos e o identificador REAL do canal é resolvido ANTES de gravar: /channel/UC... vale pelo formato (e é conferido
// se houver credencial), @handle vira UC... pelo cliente da API (channels.list forHandle) ou, sem credencial, pela página pública do canal (uma leitura, só o channelId e o nome).
// Chave YUI_PRESENCA_VIVA desligada: a frase é reconhecida, diz que a presença viva está desligada e NADA é salvo.
import { presencaVivaLigada } from './chave.js';
import { criarListaDeCanais, RE_CANAL_YOUTUBE, RE_LOGIN_TWITCH } from './canais.js';
import { criarClienteDeDados, canalPelaPaginaPublica } from './youtube.js';
import { rotuloValido, limparDeTerceiros } from './texto.js';

const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const PREFIXO = '^(?:yui\\s*[,:!]?\\s*)?(?:(?:por favor|pf)\\s*[,]?\\s*)?';
const VERBOS_ADD = '(?:coloca|coloque|colocar|bota|bote|botar|poe|ponha|por|adiciona|adicione|adicionar|inclui|inclua|incluir)';
const VERBOS_DEL = '(?:tira|tire|tirar|remove|remova|remover|retira|retire|retirar|exclui|exclua|excluir|apaga|apague|apagar)';
const RE_ADD = new RegExp(`${PREFIXO}${VERBOS_ADD}\\s+(?:o\\s+|a\\s+)?(?:canal|live|lives)\\b(.*?)\\s+(?:no|em|ao|na)\\s+(?:seu|teu)\\s+(?:status|presenca(?:\\s+viva)?)\\b(.*)$`);
const RE_DEL = new RegExp(`${PREFIXO}${VERBOS_DEL}\\s+(?:o\\s+|a\\s+)?(?:canal\\s+)?(?:d[aoe]s?\\s+)?(.+?)\\s+(?:do|de|da|no)\\s+(?:seu|teu)\\s+(?:status|presenca(?:\\s+viva)?)\\b`);
const RE_LIST = new RegExp(`${PREFIXO}(?:quem\\s+(?:esta|ta)\\s+(?:no|em)\\s+(?:seu|teu)\\s+status|(?:quais|que)\\s+canais\\s+(?:estao\\s+|tem\\s+)?(?:no|do|em)\\s+(?:seu|teu)\\s+status|(?:lista|listar|liste|mostra|mostrar|mostre|ver)\\s+(?:os\\s+)?canais\\s+(?:do|no)\\s+(?:seu|teu)\\s+status)\\s*[?!.]*$`);

/**
 * Reconhece a frase. null = não é deste assunto (a conversa segue normal).
 * @returns {null | { acao: 'adicionar'|'remover'|'listar', url?: string, rotulo?: string, alvo?: string }}
 */
export function reconhecerFraseDePresenca(texto) {
  const original = String(texto ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
  if (!original || original.length > 400) return null;
  const chave = semAcento(original);
  if (RE_LIST.test(semAcento(original))) return { acao: 'listar' };
  const mAdd = RE_ADD.exec(chave);
  if (mAdd) {
    const url = /(?:https?:\/\/|(?:www\.)?(?:youtube\.com|youtu\.be|twitch\.tv)\/)[^\s]+/i.exec(original)?.[0]?.replace(/[.,;!?)]+$/, '') ?? null;
    // O nome que o dono disse: o trecho entre "canal" e "no seu status", sem o link e sem enfeites. A normalização não muda o tamanho do texto em português, então as posições valem no original.
    let nome = '';
    if (chave.length === original.length) nome = original.slice(mAdd.index + chave.slice(mAdd.index).indexOf(mAdd[1]), mAdd.index + chave.slice(mAdd.index).indexOf(mAdd[1]) + mAdd[1].length);
    else nome = mAdd[1];
    if (url) nome = nome.replace(url, ' ');
    nome = nome.replace(/\b(?:com\s+o\s+link|link|d[aoe]s?|chamado|chamada|do\s+youtube|da\s+twitch)\b/gi, ' ').replace(/[:,;"“”]/g, ' ').replace(/\s+/g, ' ').trim();
    const ucSolto = /\bUC[\w-]{22}\b/.exec(original)?.[0] ?? null;
    return { acao: 'adicionar', url: url ?? ucSolto, rotulo: nome || undefined };
  }
  const mDel = RE_DEL.exec(chave);
  if (mDel) {
    const i = chave.indexOf(mDel[1], mDel.index);
    const alvo = (chave.length === original.length ? original.slice(i, i + mDel[1].length) : mDel[1]).trim();
    return { acao: 'remover', alvo };
  }
  return null;
}

const HOSTS_YOUTUBE = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com']);
const HOSTS_TWITCH = new Set(['twitch.tv', 'www.twitch.tv', 'm.twitch.tv']);
const RESERVADAS_TWITCH = new Set(['videos', 'directory', 'downloads', 'turbo', 'settings', 'subscriptions', 'wallet', 'inventory', 'drops', 'friends', 'p', 'popout', 'moderator', 'jobs', 'store']);

/**
 * Lê o endereço dado pelo dono. SÓ youtube.com, youtu.be e twitch.tv; qualquer outro domínio é recusado.
 * @returns {{ ok: true, plataforma: 'youtube', canalId: string } | { ok: true, plataforma: 'youtube', handle: string } | { ok: true, plataforma: 'twitch', login: string } | { ok: false, motivo: string }}
 */
export function lerEnderecoDoCanal(texto) {
  const t = String(texto ?? '').trim();
  if (/^UC[\w-]{22}$/.test(t)) return { ok: true, plataforma: 'youtube', canalId: t };
  let url;
  try { url = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`); } catch { return { ok: false, motivo: 'link-invalido' }; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { ok: false, motivo: 'link-invalido' };
  if (url.username || url.password || url.port) return { ok: false, motivo: 'dominio' };
  const host = url.hostname.toLowerCase();
  const partes = url.pathname.split('/').filter(Boolean);
  if (host === 'youtu.be') return { ok: false, motivo: 'video' };
  if (HOSTS_YOUTUBE.has(host)) {
    if (partes[0] === 'channel' && RE_CANAL_YOUTUBE.test(partes[1] ?? '')) return { ok: true, plataforma: 'youtube', canalId: partes[1] };
    if (partes[0]?.startsWith('@') && /^[\w.-]{3,30}$/.test(partes[0].slice(1))) return { ok: true, plataforma: 'youtube', handle: partes[0].slice(1) };
    if (['watch', 'live', 'shorts', 'embed'].includes(partes[0])) return { ok: false, motivo: 'video' };
    return { ok: false, motivo: 'formato-youtube' };
  }
  if (HOSTS_TWITCH.has(host)) {
    const login = String(partes[0] ?? '').toLowerCase();
    if (RE_LOGIN_TWITCH.test(login) && !RESERVADAS_TWITCH.has(login)) return { ok: true, plataforma: 'twitch', login };
    return { ok: false, motivo: 'formato-twitch' };
  }
  return { ok: false, motivo: 'dominio' };
}

const MOTIVOS = {
  'link-invalido': 'Esse link não parece válido. Mande o link do canal, por exemplo https://www.youtube.com/@fulano ou https://twitch.tv/fulano.',
  dominio: 'Só aceito links do youtube.com, youtu.be e twitch.tv.',
  video: 'Esse é link de vídeo ou de live. Mande o link do CANAL: https://www.youtube.com/@fulano ou https://www.youtube.com/channel/UC...',
  'formato-youtube': 'Não entendi esse link do YouTube. Mande o do tipo https://www.youtube.com/@fulano ou https://www.youtube.com/channel/UC...',
  'formato-twitch': 'Não entendi esse link da Twitch. Mande o do tipo https://twitch.tv/login.',
};

const twitchMonitorLigado = (env) => Number(String(env?.TWITCH_INTERVAL_MINUTES ?? '0').trim()) > 0;

/**
 * Pré-rota do dono. `{ handled: false }` = não é com este assunto (a conversa segue o fluxo normal).
 * @param {{ text: string, isOwner: boolean }} p
 * @param {{ env?: object, lista?: object, cliente?: object|null, fetchImpl?: Function, paginaPublica?: Function }} [d] injetáveis para teste
 * @returns {Promise<{ handled: boolean, text?: string, kind?: string }>}
 */
export async function rotearPresencaViva({ text, isOwner } = {}, { env = process.env, lista = null, cliente, fetchImpl = globalThis.fetch, paginaPublica = null } = {}) {
  if (isOwner !== true) return { handled: false };
  const frase = reconhecerFraseDePresenca(text);
  if (!frase) return { handled: false };
  if (!presencaVivaLigada(env)) {
    return { handled: true, kind: 'presenca.desligada', text: 'A presença viva está desligada (YUI_PRESENCA_VIVA), então não salvei nada. Quando você ligar, eu coloco o canal no meu status.' };
  }
  try {
    const canais = lista ?? criarListaDeCanais();
    if (frase.acao === 'listar') {
      const l = canais.listar();
      if (!l.length) return { handled: true, kind: 'presenca.lista', text: 'Não tem ninguém na minha lista do status ainda. Diga "coloca o canal do Fulano no seu status" com o link do canal.' };
      const linhas = l.map((c, i) => `${i + 1}. ${c.rotulo} (${c.plataforma === 'youtube' ? 'YouTube' : 'Twitch'})`);
      return { handled: true, kind: 'presenca.lista', text: `No meu status (${l.length}):\n${linhas.join('\n')}` };
    }
    if (frase.acao === 'remover') {
      const r = canais.remover(frase.alvo);
      if (!r.removidos.length) return { handled: true, kind: 'presenca.remover', text: `Não achei "${limparDeTerceiros(frase.alvo, 40)}" na minha lista do status. Diga "quem está no seu status?" para ver quem tem.` };
      return { handled: true, kind: 'presenca.remover', text: `Tirei ${r.removidos.map((c) => c.rotulo).join(', ')} do meu status.` };
    }
    // adicionar
    if (!frase.url) return { handled: true, kind: 'presenca.adicionar', text: 'Faltou o link do canal. Mande o do YouTube (https://www.youtube.com/@fulano) ou o da Twitch (https://twitch.tv/fulano).' };
    const end = lerEnderecoDoCanal(frase.url);
    if (!end.ok) return { handled: true, kind: 'presenca.adicionar', text: MOTIVOS[end.motivo] ?? MOTIVOS['link-invalido'] };
    let rotulo = null;
    if (frase.rotulo) {
      rotulo = rotuloValido(frase.rotulo);
      if (!rotulo) return { handled: true, kind: 'presenca.adicionar', text: 'Esse nome não serve para o status (sem link, @ ou endereço, de 2 a 40 letras). Diga outro nome para o canal.' };
    }
    const api = cliente === undefined ? criarClienteDeDados({ env, fetchImpl }) : cliente;
    let id; let tituloDoCanal = '';
    let observacao = '';
    if (end.plataforma === 'twitch') {
      id = end.login;
      rotulo = rotulo ?? rotuloValido(end.login);
      observacao = twitchMonitorLigado(env)
        ? ''
        : '\nAtenção: o monitor da Twitch está desligado (TWITCH_INTERVAL_MINUTES = 0), então esse canal ainda não gera aviso no status. Ligue o monitor para valer.';
    } else if (end.canalId) {
      id = end.canalId;
      if (!rotulo && api) { try { tituloDoCanal = (await api.canalPorId(id))?.titulo ?? ''; } catch { /* sem o nome: pede o rótulo abaixo */ } }
    } else {
      let achado = null;
      if (api) { try { achado = await api.canalPorHandle(end.handle); } catch { achado = null; } }
      if (!achado) {
        try { achado = await (paginaPublica ?? ((h) => canalPelaPaginaPublica(h, { fetchImpl })))(end.handle); } catch { achado = null; }
      }
      if (!achado || !RE_CANAL_YOUTUBE.test(String(achado.id))) {
        return { handled: true, kind: 'presenca.adicionar', text: `Não consegui descobrir o canal de @${end.handle}. Mande o link com o código, do tipo https://www.youtube.com/channel/UC..., que eu coloco.` };
      }
      id = achado.id; tituloDoCanal = achado.titulo ?? '';
    }
    if (!rotulo && tituloDoCanal) rotulo = rotuloValido(limparDeTerceiros(tituloDoCanal, 40));
    if (!rotulo) return { handled: true, kind: 'presenca.adicionar', text: 'Qual nome devo mostrar no status para esse canal? Repita o pedido assim: "coloca o canal do Fulano no seu status <link>".' };
    const r = canais.adicionar({ plataforma: end.plataforma, id, rotulo });
    if (!r.ok) {
      return { handled: true, kind: 'presenca.adicionar', text: r.motivo === 'lista-cheia' ? 'A lista do status está cheia (30 canais). Tire alguém antes: "tira o Fulano do seu status".' : 'Não consegui salvar esse canal.' };
    }
    if (end.plataforma === 'youtube' && !api) observacao = '\nObs.: sem a chave da API do YouTube eu não distingo live de vídeo, então aviso tudo como "vídeo novo".';
    return { handled: true, kind: 'presenca.adicionar', text: `${r.atualizado ? 'Atualizei' : 'Coloquei'} ${rotulo} (${end.plataforma === 'youtube' ? 'YouTube' : 'Twitch'}) na minha lista do status.${observacao}` };
  } catch {
    // a frase era deste assunto: um erro não pode cair na IA (ela poderia fingir que salvou)
    return { handled: true, kind: 'presenca.erro', text: 'Não consegui mexer na lista do meu status agora. Tente de novo daqui a pouco.' };
  }
}
