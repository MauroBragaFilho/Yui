// O GANCHO DA TWITCH para a presença viva. O monitor que já existe (src/engines/twitch, agendado em src/scheduler/scheduler.js por TWITCH_INTERVAL_MINUTES) consulta aqui:
//  - `loginsExtras()`: os logins da lista do status, para entrarem na MESMA chamada da Helix (sem chamada nova). Sem a presença viva ligada, devolve [] e o monitor fica idêntico;
//  - `aoChecar(mapa)`: o resultado da Helix (login -> transmissão ao vivo ou ausente), que o motor da presença usa para saber quem está em live.
// Monitor desligado (TWITCH_INTERVAL_MINUTES = 0): ninguém chama o gancho e a fonte Twitch simplesmente não gera acontecimento, em silêncio.
// O gancho não grava nada e não importa o Discord. O estado das lives fica só em memória (o motor decide o que fazer).
import { presencaVivaLigada } from './chave.js';
import { criarListaDeCanais } from './canais.js';

let lista = null;
let ultimaChecagem = 0;
/** login -> { streamId, titulo, desde } das lives da lista vistas na última checagem */
let vivos = new Map();

/** (teste) troca a lista. */
export function _definirListaDoGancho(l) { lista = l; }
/** (teste) zera o estado em memória. */
export function _zerarGancho() { vivos = new Map(); ultimaChecagem = 0; lista = null; }

/** Os logins da Twitch da lista do status (vazio com a chave desligada). */
export function loginsExtras(env = process.env) {
  if (!presencaVivaLigada(env)) return [];
  try {
    lista ??= criarListaDeCanais();
    return lista.listar().filter((c) => c.plataforma === 'twitch').map((c) => c.id);
  } catch { return []; }
}

/** Recebe o mapa da Helix (login em minúsculas -> { streamId, title, ... } ou ausente). Nunca lança. */
export function aoChecar(mapa, { env = process.env, agora = Date.now } = {}) {
  try {
    if (!presencaVivaLigada(env) || !mapa || typeof mapa.get !== 'function') return;
    const logins = loginsExtras(env);
    const novo = new Map();
    for (const login of logins) {
      const s = mapa.get(login.toLowerCase());
      if (!s) continue;
      const antes = vivos.get(login);
      const mesma = antes && antes.streamId === s.streamId;
      novo.set(login, { streamId: String(s.streamId ?? login), titulo: String(s.title ?? ''), desde: mesma ? antes.desde : agora() });
    }
    vivos = novo;
    ultimaChecagem = agora();
  } catch { /* o monitor da Twitch nunca cai por causa da presença */ }
}

/** As lives da Twitch vistas na última checagem. */
export const livesDaTwitch = () => [...vivos.entries()].map(([login, v]) => ({ login, ...v }));
export const ultimaChecagemDaTwitch = () => ultimaChecagem;
