// O GANCHO DO AVISADOR DE YOUTUBE para a presença viva. O avisador que já existe (src/engines/youtube, agendado em src/scheduler/scheduler.js como 'scheduler.youtube', no
// MESMO processo do bot) devolve os eventos dos canais que os servidores já seguem; o agendador os entrega aqui, logo depois de checkYoutubeChannels(), sem leitura nova e sem
// gastar cota além da que o avisador já gasta. A lista de canais do chat NÃO entra no avisador: ela é lida pelo feed público (motor.js), que não gasta cota.
//  - Chave YUI_PRESENCA_VIVA desligada: não faz nada e nunca guarda nada.
//  - Só contam eventos de canal de SERVIDOR (soInterno !== true): os canais internos da live dos amigos são privados por desenho e NUNCA vão para o status.
//  - Tipos usados (src/engines/youtube/index.js): 'video' (vídeo novo), 'live_started' (vira live) e 'live_ended' (tira a live na hora). Ignora 'short', 'live_scheduled', 'vod' etc.
//  - Os eventos ficam numa fila curta em memória; o motor os consome (motor.js) e junta por videoId com o que o feed público também achou: um acontecimento só.
// Nunca lança e não importa o Discord.
import { presencaVivaLigada } from './chave.js';

export const TIPOS_QUE_CONTAM = Object.freeze(['video', 'live_started', 'live_ended']);
const FILA_MAX = 50;
const RE_VIDEO = /^[\w-]{11}$/;
const RE_CANAL = /^UC[\w-]{22}$/;

let fila = [];

/** (teste) zera a fila. */
export function _zerarGanchoYoutube() { fila = []; }

/** Recebe os eventos do avisador. Nunca lança; chave desligada = nada. */
export function aoEventosDoYoutube(events, { env = process.env } = {}) {
  if (!presencaVivaLigada(env)) return; // chave desligada: nada de fila, timer ou arquivo
  try {
    if (!Array.isArray(events)) return;
    for (const e of events) {
      if (!e || typeof e !== 'object' || e.soInterno === true) continue;
      if (!TIPOS_QUE_CONTAM.includes(e.type) || !RE_VIDEO.test(String(e.videoId ?? ''))) continue;
      const publicadoEm = Date.parse(e.publishedAt ?? '');
      const inicio = Date.parse(e.actualStart ?? '');
      fila.push({
        tipo: e.type, videoId: String(e.videoId), canalId: RE_CANAL.test(String(e.channelId ?? '')) ? String(e.channelId) : null,
        canal: String(e.channelName ?? '').slice(0, 120), titulo: String(e.title ?? '').slice(0, 200), publicadoEm: Number.isFinite(publicadoEm) ? publicadoEm : 0, inicio: Number.isFinite(inicio) ? inicio : 0,
      });
    }
    if (fila.length > FILA_MAX) fila = fila.slice(-FILA_MAX);
  } catch { /* o avisador nunca cai por causa da presença */ }
}

/** Entrega e esvazia a fila (o motor chama a cada checagem). */
export function drenarEventosDoYoutube() { const r = fila; fila = []; return r; }
