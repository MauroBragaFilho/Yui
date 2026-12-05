/**
 * Transcrição de áudio: serviço do núcleo, sem Discord e sem HTTP de entrada (docs/fases/VISAO_E_AUDIO_2026-12-03.md, seção de 05/12).
 *
 * `transcreverAudio(bytes, nomeDoArquivo)` manda o áudio para a Groq (`whisper-large-v3-turbo`), DIRETO: sem OmniRoute e sem outro provedor de
 * reserva (conversa pessoal só vai à Groq, com retenção zero; nunca ao Gemini nem a provedor anônimo). Quem chama: a DM e as menções do Discord
 * (src/discord/audioDaMensagem.js) e a rota do app Desktop (POST /v1/desktop/audio/transcricao). O celular entra pela mesma função.
 *
 * - O áudio fica só na memória: nada vai para o disco. O nome do arquivo serve só para saber o formato; para a Groq vai sempre "audio.<formato>".
 * - Várias chaves em GROQ_API_KEY (separadas por vírgula): se uma falha (limite, chave recusada, queda, prazo), tenta a próxima.
 * - Nunca lança. O log leva só bytes, formato, chave usada e contagem de caracteres: NUNCA o texto nem a chave.
 *
 * Ajustes no .env: GROQ_API_KEY (obrigatória); YUI_AUDIO=false desliga; YUI_AUDIO_MAX_MB (padrão 10, de 1 a 24; a Groq gratuita aceita até 25 MB).
 */
import { logger } from '../../utils/logger.js';

export const MODELO_DA_TRANSCRICAO = 'whisper-large-v3-turbo';
export const URL_DA_TRANSCRICAO = 'https://api.groq.com/openai/v1/audio/transcriptions';
// a mesma dica de vocabulário da call de voz (src/services/sttService.js): ajuda o Whisper a escrever "Yui"
const DICA_DE_VOCABULARIO = 'Yui, assistente virtual Yui, fale com a Yui.';

/** Formatos que a Groq aceita e o mime de cada um (AAC puro a Groq não aceita, então fica de fora). */
export const FORMATOS_DE_AUDIO = Object.freeze({
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  webm: 'audio/webm',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  wav: 'audio/wav',
  flac: 'audio/flac',
});

const DESLIGADO = ['false', '0', 'off', 'no', 'nao', 'não'];

/** Só para os testes: a chamada HTTP (os testes trocam por uma Groq falsa; nenhum teste usa a rede). */
export const transcricaoDeps = { fetch: (...a) => globalThis.fetch(...a) };

export function audioSettings(env = process.env) {
  const flag = String(env?.YUI_AUDIO ?? '').trim().toLowerCase();
  const n = Number.parseInt(String(env?.YUI_AUDIO_MAX_MB ?? ''), 10);
  const mb = Number.isFinite(n) && n > 0 ? Math.min(Math.max(n, 1), 24) : 10;
  return { enabled: !DESLIGADO.includes(flag), maxMb: mb, maxBytes: mb * 1024 * 1024 };
}

/** Normaliza o formato ("OGG", ".mp3", "audio/mpeg"...) para uma chave de FORMATOS_DE_AUDIO, ou '' se não for aceito. */
export function formatoDeAudio(valor) {
  const v = String(valor ?? '').trim().toLowerCase().replace(/^\./, '').split(';')[0].trim();
  if (Object.hasOwn(FORMATOS_DE_AUDIO, v)) return v;
  const porMime = { 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/ogg': 'ogg', 'audio/opus': 'opus', 'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/flac': 'flac', 'audio/x-flac': 'flac' };
  return Object.hasOwn(porMime, v) ? porMime[v] : '';
}

/** O formato pelo nome do arquivo ("gravacao.m4a" -> "m4a"). Sem extensão, aceita o próprio formato ou o mime ("mp3", "audio/mpeg"). '' se não for aceito. */
export function formatoDoNome(nomeDoArquivo) {
  const nome = String(nomeDoArquivo ?? '').trim();
  const ext = /\.([A-Za-z0-9]{1,5})$/.exec(nome)?.[1];
  return formatoDeAudio(ext ?? nome);
}

/** As chaves da Groq em GROQ_API_KEY (separadas por vírgula), sem as de exemplo do .env_example. */
export function chavesDaGroq(env = process.env) {
  return String(env?.GROQ_API_KEY ?? '').split(',').map((k) => k.trim()).filter((k) => {
    const c = k.toLowerCase();
    return k.length >= 10 && !['sua_chave', 'seu_token', 'your_key', 'placeholder'].some((p) => c.includes(p));
  });
}

/** Prazo de cada chamada à Groq, proporcional ao tamanho: 10 s mais 5 s por MB, no máximo 60 s. */
export function prazoDaTranscricaoMs(bytes) {
  return Math.min(60_000, 10_000 + Math.floor((Number(bytes) || 0) / (1024 * 1024)) * 5_000);
}

function comoBuffer(bytes) {
  if (Buffer.isBuffer(bytes)) return bytes;
  if (bytes instanceof Uint8Array) return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes instanceof ArrayBuffer) return Buffer.from(bytes);
  return null;
}

/** Uma chamada à Groq com uma chave. Devolve { texto } (string, talvez vazia) ou lança { status }. */
async function chamarGroq(buffer, formato, chave) {
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: FORMATOS_DE_AUDIO[formato] }), `audio.${formato}`);
  form.append('model', MODELO_DA_TRANSCRICAO);
  form.append('language', 'pt');
  form.append('response_format', 'json');
  form.append('prompt', DICA_DE_VOCABULARIO);
  const res = await transcricaoDeps.fetch(URL_DA_TRANSCRICAO, {
    method: 'POST',
    headers: { Authorization: `Bearer ${chave}` },
    body: form,
    redirect: 'error',
    signal: AbortSignal.timeout(prazoDaTranscricaoMs(buffer.length)),
  });
  if (!res?.ok) throw Object.assign(new Error(`HTTP ${res?.status}`), { status: Number(res?.status) || 0 });
  const dados = await res.json();
  if (typeof dados?.text !== 'string') throw Object.assign(new Error('resposta sem texto'), { status: 0 });
  return { texto: dados.text };
}

/**
 * Transcreve um áudio pela Groq (whisper-large-v3-turbo).
 * @param {Buffer|Uint8Array|ArrayBuffer} bytes o áudio, em memória
 * @param {string} nomeDoArquivo só para saber o formato (ex.: "voice-message.ogg", "gravacao.m4a"); nunca vai para a Groq
 * @param {{ env?: object }} [opcoes]
 * @returns {Promise<{ ok: true, texto: string, provedor: string } | { ok: false, reason: string }>}
 *   reason: 'disabled' (YUI_AUDIO=false), 'formato', 'vazio', 'grande', 'sem-chave' (sem GROQ_API_KEY), 'sem-fala' (a Groq respondeu sem texto),
 *   'limite' (todas as chaves no limite), 'falhou'
 */
export async function transcreverAudio(bytes, nomeDoArquivo, { env = process.env } = {}) {
  try {
    const s = audioSettings(env);
    if (!s.enabled) return { ok: false, reason: 'disabled' };
    const formato = formatoDoNome(nomeDoArquivo);
    if (!formato) return { ok: false, reason: 'formato' };
    const buffer = comoBuffer(bytes);
    if (!buffer || buffer.length === 0) return { ok: false, reason: 'vazio' };
    if (buffer.length > s.maxBytes) return { ok: false, reason: 'grande' };
    const chaves = chavesDaGroq(env);
    if (!chaves.length) {
      logger.warn('[Áudio] Sem GROQ_API_KEY: a transcrição de áudio está indisponível.');
      return { ok: false, reason: 'sem-chave' };
    }
    let noLimite = 0;
    for (let i = 0; i < chaves.length; i++) {
      const provedor = `Groq (Chave ${i + 1})`;
      try {
        const texto = (await chamarGroq(buffer, formato, chaves[i])).texto.trim();
        if (!texto) {
          logger.warn(`[Áudio] Sem fala no áudio (${provedor}, bytes=${buffer.length}, formato=${formato}).`);
          return { ok: false, reason: 'sem-fala' };
        }
        logger.info(`[Áudio] Transcrito via ${provedor} (bytes=${buffer.length}, formato=${formato}, chars=${texto.length}).`);
        return { ok: true, texto, provedor };
      } catch (err) {
        if (err?.status === 429) noLimite++;
        const motivo = err?.status ? `HTTP ${err.status}` : err?.name === 'TimeoutError' ? 'prazo' : 'sem resposta';
        logger.warn(`[Áudio] Falha na ${provedor} (${motivo}, bytes=${buffer.length}).`);
      }
    }
    return { ok: false, reason: noLimite === chaves.length ? 'limite' : 'falhou' };
  } catch (err) {
    logger.warn(`[Áudio] Falha inesperada: ${String(err?.name ?? 'erro').slice(0, 40)}`);
    return { ok: false, reason: 'falhou' };
  }
}
