/**
 * Provedor GEMINI (a Leda direto no Google, com a CHAVE PAGA do dono, NUVEM) para o TTS da Yui.
 *
 * É a mesma voz do provedor "omniroute", por um caminho mais curto: POST /v1beta/interactions com `stream: true`. Medido em 30/12/2026 com a chave paga: a frase
 * completa chega em 1,7 s, contra 3,0 s do pedido sem fluxo. O áudio volta inteiro; com `aoChegar`, cada pedaço também é entregue assim que chega (aosPoucos.js).
 *
 *   YUI_TTS_GEMINI         liga (padrão desligado). Precisa também da chave paga ligada (YUI_GEMINI_PAGO) e cadastrada.
 *   YUI_TTS_GEMINI_MODELO  gemini-3.8-flash-tts (padrão) ou gemini-3.8-flash-lite-tts (mais rápido e mais barato)
 *   YUI_TTS_GEMINI_TETO    quanto a voz pode gastar por mês, em dólares, dentro do teto da chave paga (src/gateway/gastoPago.js)
 *
 * A voz é a de YUI_TTS_OMNIROUTE_VOZ. Este modelo fala o texto ao pé da letra: a instrução de YUI_TTS_OMNIROUTE_ESTILO não se aplica aqui.
 *
 * Sem chave, desligado ou no teto, a porta (`gate`) fica fechada e o motor segue para o próximo da ordem. Texto sensível segue a mesma decisão do OmniRoute
 * (YUI_TTS_OMNIROUTE_SENSIVEL): o destino é o mesmo Google. Texto com cara de segredo nunca é enviado, e `store: false` pede ao Google para não guardar o pedido.
 * A chave vai SÓ no cabeçalho. Falha vira uma exceção só com CÓDIGO (GEMINI_*); o log leva números e o código: nunca o texto falado, a chave nem a mensagem do Google.
 */
import { parseWav } from '../audio.js';
import { findSecret } from '../secretGuard.js';
import { MAX_TEXT_CHARS, peakOf, prepareOmnirouteText, SILENT_PEAK } from './omniroute.js';
import { chavesPagasDoGemini } from '../../../gateway/providers.js';
import { criarGastoPago } from '../../../gateway/gastoPago.js';

const URL_DO_GOOGLE = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const TAXA = 24000; // o fluxo é PCM s16le 24 kHz mono, sem cabeçalho
const MAX_PCM_BYTES = 20 * 1024 * 1024;
const TOKENS_POR_SEGUNDO = 25; // de áudio, pela tabela do Google

const falha = (code, message) => Object.assign(new Error(message ?? code), { code });

/** O fluxo de eventos do Google -> { pcm, uso }. Lança se veio um erro no meio ou se ele acabou antes do fim (frase cortada não é tocada). */
async function lerFluxo(corpo, aoChegar) {
  const partes = [];
  let bytes = 0;
  let uso = null;
  let completo = false;
  let resto = '';
  const dec = new TextDecoder();
  const lerLinha = (linha) => {
    if (!linha.startsWith('data:')) return;
    let ev;
    try { ev = JSON.parse(linha.slice(5)); } catch { return; } // "[DONE]"
    if (ev?.error || ev?.event_type === 'error') throw falha('GEMINI_STREAM', 'erro no meio da fala');
    if (ev?.event_type === 'step.delta' && ev.delta?.type === 'audio' && typeof ev.delta.data === 'string') {
      const b = Buffer.from(ev.delta.data, 'base64');
      partes.push(b);
      bytes += b.length;
      aoChegar(bytes, b);
      if (bytes > MAX_PCM_BYTES) throw falha('GEMINI_TOO_BIG', 'áudio grande demais');
    }
    if (ev?.event_type === 'interaction.completed') {
      completo = (ev.interaction?.status ?? 'completed') === 'completed'; // "failed" e "incomplete" também chegam por aqui
      uso = ev.interaction?.usage ?? null;
    }
  };
  for await (const pedaco of corpo) {
    resto += dec.decode(pedaco, { stream: true });
    if (resto.length > MAX_PCM_BYTES * 2) throw falha('GEMINI_TOO_BIG', 'resposta grande demais');
    let i;
    while ((i = resto.indexOf('\n')) >= 0) {
      lerLinha(resto.slice(0, i).trim());
      resto = resto.slice(i + 1);
    }
  }
  lerLinha(resto.trim()); // a última linha pode vir sem a quebra
  if (!completo) throw falha('GEMINI_INCOMPLETE', 'a fala veio pela metade');
  return { pcm: Buffer.concat(partes), uso };
}

/**
 * @param {object} [o]
 * @param {object} [o.config]    getTtsConfig(): gemini, geminiModel, geminiVoice, geminiSensitive, geminiTimeoutMs
 * @param {object} [o.env]       de onde vem a chave paga e os tetos (lidos a cada fala)
 * @param {function} [o.fetchImpl]  injetável (testes)
 */
export function createGeminiProvider({ config = {}, env = process.env, logger = null, now = Date.now, fetchImpl = null } = {}) {
  const log = (level, msg) => { try { logger?.[level]?.(msg); } catch { /* o log nunca derruba a fala */ } };
  const doFetch = fetchImpl || ((...a) => fetch(...a));
  const model = config.geminiModel;
  const voice = config.geminiVoice;
  const gasto = criarGastoPago({ env, agora: now });

  return {
    name: 'gemini',
    local: false,
    /** Quem fala com a mesma voz pode continuar a resposta se este cair no meio (engine.js). */
    voz: `gemini:${voice}`,
    /** Entrega o áudio enquanto ele chega (`aoChegar` do synth): PCM s16le 24 kHz mono. */
    aosPoucos: true,

    gate: {
      enabled: () => config.gemini === true && chavesPagasDoGemini(env).length > 0 && gasto.pode('voz'),
      allowsSensitive: () => config.geminiSensitive === true,
    },

    async probe() {
      return { ok: true, detail: `Google direto, ${model}, voz ${voice} (chave paga; rede só na 1ª fala)` };
    },

    async synth(text, { signal, sensitive = true, timeoutMs = config.geminiTimeoutMs, aoChegar = null } = {}) {
      const t0 = now();
      let status = null;
      let bytes = 0;
      let primeiroMs = null;
      let cru = null; // o 1º pedaço diz se vem PCM puro; com cabeçalho WAV, só o áudio inteiro serve
      try {
        if (findSecret(text, env)) throw falha('GEMINI_SECRET', 'texto com cara de segredo não é enviado');
        const { text: fala, tooLong } = prepareOmnirouteText(text, { maxChars: MAX_TEXT_CHARS });
        if (!fala) throw falha(tooLong ? 'GEMINI_TOO_LONG' : 'GEMINI_EMPTY', tooLong ? 'frase longa demais para uma fala' : 'texto vazio');
        const [key] = chavesPagasDoGemini(env);
        if (!key) throw falha('GEMINI_CONFIG', 'a chave paga não está ligada');
        if (!gasto.pode('voz')) throw falha('GEMINI_TETO', 'teto do mês da voz');

        const prazo = AbortSignal.timeout(timeoutMs);
        const sinal = signal ? AbortSignal.any([signal, prazo]) : prazo;
        const cobrar = (uso) => {
          // sem os números do Google (fala cortada), conta para cima: uma fala usa de 1,3 a 1,7 token por caractere
          const saida = Math.max(fala.length * 2, (bytes / (TAXA * 2)) * TOKENS_POR_SEGUNDO);
          gasto.registrar({
            modelo: model, origem: 'voz',
            uso: Number(uso?.total_output_tokens) > 0 ? { prompt_tokens: uso.total_input_tokens, completion_tokens: uso.total_output_tokens, total_tokens: uso.total_tokens } : { prompt_tokens: fala.length, completion_tokens: saida },
          });
        };
        const caiu = () => (signal?.aborted ? falha('ABORTED', 'síntese abortada') : prazo.aborted ? falha('GEMINI_TIMEOUT', 'o Google não respondeu a tempo') : falha('GEMINI_NETWORK', 'sem resposta do Google'));
        if (sinal.aborted) throw caiu();

        let res;
        try {
          res = await doFetch(URL_DO_GOOGLE, {
            method: 'POST', redirect: 'error', signal: sinal,
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
            body: JSON.stringify({
              model, stream: true, store: false,
              input: [{ type: 'user_input', content: [{ type: 'text', text: fala }] }],
              response_format: { type: 'audio' },
              generation_config: { speech_config: [{ voice }] },
            }),
          });
        } catch {
          if (sinal.aborted) cobrar(null); // já tinha saído: pode ter sido cobrada
          throw caiu();
        }
        status = res.status;
        if (!res.ok) {
          try { await res.body?.cancel?.(); } catch { /* ok */ }
          throw falha(status === 429 ? 'GEMINI_RATE' : status === 402 ? 'GEMINI_SALDO' : status === 401 || status === 403 ? 'GEMINI_AUTH' : 'GEMINI_HTTP', `o Google respondeu ${status}`);
        }

        let lido;
        try {
          lido = await lerFluxo(res.body, (n, pedaco) => {
            bytes = n;
            primeiroMs ??= now() - t0;
            cru ??= pedaco.toString('latin1', 0, 4) !== 'RIFF';
            if (cru) aoChegar?.(pedaco);
          });
        } catch (err) {
          cobrar(null);
          throw typeof err?.code === 'string' && err.code.startsWith('GEMINI_') ? err : caiu();
        }
        cobrar(lido.uso);
        let audio = { pcm: lido.pcm, sampleRate: TAXA, channels: 1 };
        if (audio.pcm.toString('latin1', 0, 4) === 'RIFF') { // se um dia o fluxo vier com cabeçalho
          try { audio = parseWav(audio.pcm); } catch { throw falha('GEMINI_BAD_AUDIO', 'WAV inválido'); }
        }
        if (!audio.pcm.length) throw falha('GEMINI_EMPTY', 'o Google não devolveu áudio');
        if (peakOf(audio.pcm) < SILENT_PEAK) throw falha('GEMINI_SILENT', 'áudio mudo');
        // (fala sensível: nem o tamanho do texto vai ao log)
        log('info', `[TTS] Gemini: caracteres=${sensitive === false ? fala.length : '-'} ms_primeiro=${primeiroMs ?? '-'} ms_total=${now() - t0}`);
        return { pcm: audio.pcm, sampleRate: audio.sampleRate, channels: audio.channels };
      } catch (err) {
        if (err?.code !== 'ABORTED') log('warn', `[TTS] Gemini: falha codigo=${/^GEMINI_[A-Z_]{2,30}$/.test(err?.code) ? err.code : 'GEMINI_ERROR'} status=${status ?? '-'} ms=${now() - t0}`);
        throw err;
      }
    },
  };
}
