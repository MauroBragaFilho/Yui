/**
 * Áudio RECEBIDO pela Yui (mensagem de voz ou arquivo de áudio na DM do Discord, gravação ou arquivo mandado pelo app Desktop).
 *
 * Valida o formato e o tamanho e chama o sttService com o nome e o mime certos (a ordem dos provedores é a do sttService). Nunca lança.
 * O log leva só o provedor, os bytes e a contagem de caracteres: NUNCA o texto transcrito.
 *
 * Ajustes no .env: YUI_AUDIO=false desliga; YUI_AUDIO_MAX_MB (padrão 10, de 1 a 24; a Groq aceita até 25 MB).
 */

import * as stt from './sttService.js';
import { logger } from '../utils/logger.js';

/** Formatos aceitos e o mime de cada um. */
export const FORMATOS_DE_AUDIO = Object.freeze({
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  webm: 'audio/webm',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  wav: 'audio/wav',
  flac: 'audio/flac',
  aac: 'audio/aac',
});

// o transcritor é injetável nos testes (nunca chamam provedor de verdade)
// (com o sttService trocado por um dublê só com transcribeAudio, o provedor fica desconhecido)
async function transcreverPeloStt(buffer, nome, opcoes) {
  if (typeof stt.transcribeAudioDetalhado === 'function') return stt.transcribeAudioDetalhado(buffer, nome, opcoes);
  return { text: await stt.transcribeAudio(buffer, nome, opcoes), provider: null };
}
export const audioDeps = { transcrever: transcreverPeloStt };

const DESLIGADO = ['false', '0', 'off', 'no', 'nao', 'não'];

export function audioSettings(env = process.env) {
  const flag = String(env?.YUI_AUDIO ?? '').trim().toLowerCase();
  const n = Number.parseInt(String(env?.YUI_AUDIO_MAX_MB ?? ''), 10);
  const mb = Number.isFinite(n) && n > 0 ? Math.min(Math.max(n, 1), 24) : 10;
  return { enabled: !DESLIGADO.includes(flag), maxMb: mb, maxBytes: mb * 1024 * 1024 };
}

/** Normaliza o formato ("OGG", ".mp3", "audio/mpeg"...) para uma chave de FORMATOS_DE_AUDIO, ou '' se não for aceito. */
export function formatoDeAudio(valor) {
  const v = String(valor ?? '').trim().toLowerCase().replace(/^\./, '').split(';')[0];
  if (Object.hasOwn(FORMATOS_DE_AUDIO, v)) return v;
  const porMime = { 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/ogg': 'ogg', 'audio/opus': 'opus', 'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/flac': 'flac', 'audio/x-flac': 'flac', 'audio/aac': 'aac' };
  return porMime[v] ?? '';
}

/** Formato de um anexo do Discord: pelo contentType e, na falta, pela extensão do nome. '' se não for áudio aceito. */
export function formatoDoAnexo(att) {
  const porMime = formatoDeAudio(att?.contentType);
  if (porMime) return porMime;
  const ext = /\.([A-Za-z0-9]{1,5})$/.exec(String(att?.name ?? ''))?.[1];
  const mime = String(att?.contentType ?? '').split(';')[0].trim().toLowerCase();
  if (ext && (!mime || mime === 'application/octet-stream' || mime.startsWith('audio/') || mime.startsWith('video/'))) return formatoDeAudio(ext);
  return '';
}

/**
 * Transcreve um áudio recebido.
 * @param {Buffer} buffer
 * @param {{ formato: string, env?: object }} opcoes
 * @returns {Promise<{ ok: boolean, texto?: string, provedor?: string, reason?: string }>}
 *   reason: 'disabled', 'formato', 'vazio', 'grande', 'sem-fala' (transcrição vazia), 'limite' (todos os provedores no limite), 'falhou'
 */
export async function transcreverAudioRecebido(buffer, { formato, env = process.env } = {}) {
  try {
    const s = audioSettings(env);
    if (!s.enabled) return { ok: false, reason: 'disabled' };
    const fmt = formatoDeAudio(formato);
    if (!fmt) return { ok: false, reason: 'formato' };
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) return { ok: false, reason: 'vazio' };
    if (buffer.length > s.maxBytes) return { ok: false, reason: 'grande' };
    const r = await audioDeps.transcrever(buffer, `audio.${fmt}`, { mimeType: FORMATOS_DE_AUDIO[fmt] });
    const bruto = r?.text;
    if (bruto && typeof bruto === 'object' && bruto.isRateLimit) {
      logger.warn(`[Áudio] Provedores no limite (bytes=${buffer.length}).`);
      return { ok: false, reason: 'limite' };
    }
    const texto = typeof bruto === 'string' ? bruto.trim() : '';
    if (!texto) {
      logger.warn(`[Áudio] Sem texto na transcrição (bytes=${buffer.length}, formato=${fmt}).`);
      return { ok: false, reason: r?.vazio ? 'sem-fala' : 'falhou' };
    }
    const provedor = String(r?.provider ?? 'desconhecido').slice(0, 60);
    logger.info(`[Áudio] Transcrito via ${provedor} (bytes=${buffer.length}, chars=${texto.length}).`);
    return { ok: true, texto, provedor };
  } catch (err) {
    logger.warn(`[Áudio] Falha inesperada: ${String(err?.message ?? err).slice(0, 80)}`);
    return { ok: false, reason: 'falhou' };
  }
}
