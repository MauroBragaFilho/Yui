// Acabamento da voz (YUI_VOZ_DSP): pós-processamento DETERMINÍSTICO do áudio da voz com o FFmpeg, depois que o provedor devolve o PCM e antes de tocar na call
// do Discord ou de devolver o WAV ao Yui Desktop. Sem IA, sem rede: um filtro fixo de passa-alta, equalização/corte de agudos, compressão leve e limitador.
//
// Módulo PURO (só `node:child_process`): sem Discord e sem src/utils/binaries.js, para a fala do app (núcleo) carregá-lo sem puxar pacote do bot
// (ver PURE_EXCEPTIONS em tests/test-core-import-graph.js). Quem chama passa o caminho do FFmpeg.
//
// Regras:
//  - Os filtros (PERFIS_DSP) são strings FIXAS, nunca montadas a partir de texto, ambiente ou entrada de usuário; a lista de argumentos do processo também é fixa.
//  - Nunca derruba a fala: qualquer falha (sem FFmpeg, saída ruim, prazo, erro do processo) devolve o áudio ORIGINAL, com o motivo. A única rejeição é o cancelamento.
//  - O áudio e a saída de erro do FFmpeg nunca vão para log: só palavras fixas (o aviso por motivo está em criarAvisoDoDsp).
import { spawn as spawnPadrao } from 'node:child_process';

/** Os valores aceitos de YUI_VOZ_DSP. */
export const VALORES_DSP = Object.freeze(['desligado', 'claro', 'suave']);

/**
 * Os filtros do FFmpeg de cada perfil: o texto aprovado pelo dono, com a compensação de volume pedida em 13/12/2026.
 * Sem ela o compressor deixava a fala ~4 dB mais baixa que o áudio cru (RMS -15,5 -> -19,5 dBFS nas falas da Leda). makeup=5dB devolve o volume
 * (RMS -16,0/-15,6 contra -15,5/-15,8 do cru) e level=disabled faz o limitador segurar o pico em -1,5 dBFS (com o auto-nível padrão ele
 * reescala a saída para 0 dBFS, e o pico encostava no máximo).
 */
export const PERFIS_DSP = Object.freeze({
  claro: 'highpass=f=85,equalizer=f=2800:t=q:w=1.2:g=2.0,acompressor=threshold=-18dB:ratio=2.5:attack=10:release=120:makeup=5dB,alimiter=limit=-1.5dB:level=disabled',
  suave: 'highpass=f=85,lowpass=f=9500,acompressor=threshold=-20dB:ratio=2.0:attack=12:release=150:makeup=5dB,alimiter=limit=-1.5dB:level=disabled',
});

/** Prazo do processo do FFmpeg por trecho de fala (uma frase da call leva bem menos que isso). */
export const PRAZO_DSP_MS = 3000;

/** A saída do FFmpeg pode diferir da entrada em até 5% (o filtro não corta nem estica o áudio). */
const TOLERANCIA_TAMANHO = 0.05;
/** Teto de memória da saída: 4 vezes a entrada. */
const FATOR_TETO_SAIDA = 4;

/**
 * O perfil pedido no ambiente. Ausente, vazio ou fora da lista fechada vira 'desligado'.
 * @param {object} [env]
 * @returns {'desligado'|'claro'|'suave'}
 */
export function perfilDsp(env) {
  const bruto = env && typeof env === 'object' ? env.YUI_VOZ_DSP : undefined;
  if (typeof bruto !== 'string') return 'desligado';
  const v = bruto.trim().toLowerCase();
  return VALORES_DSP.includes(v) ? v : 'desligado';
}

/** O valor inválido do ambiente (para o aviso único), reduzido a 20 caracteres de [a-z0-9_-]; null quando não há valor inválido. */
export function valorInvalidoDsp(env) {
  const bruto = env && typeof env === 'object' ? env.YUI_VOZ_DSP : undefined;
  if (typeof bruto !== 'string') return null;
  const v = bruto.trim().toLowerCase();
  if (!v || VALORES_DSP.includes(v)) return null;
  return v.slice(0, 20).replace(/[^a-z0-9_-]/g, '_');
}

const argumentosDoDsp = (filtro, sampleRate, channels) => ['-hide_banner', '-nostdin', '-loglevel', 'error',
  '-f', 's16le', '-ar', String(sampleRate), '-ac', String(channels), '-i', 'pipe:0',
  '-af', filtro,
  '-f', 's16le', '-ar', String(sampleRate), '-ac', String(channels), 'pipe:1'];

/** O vocabulário fixo dos motivos de fallback. */
const MOTIVOS = Object.freeze(['entrada', 'sem-ffmpeg', 'falhou', 'tempo', 'saida']);

function erroDeCancelamento() {
  return Object.assign(new Error('aborted'), { name: 'AbortError', code: 'ABORTED' });
}

function entradaValida(audio) {
  if (!audio || typeof audio !== 'object') return false;
  const { pcm, sampleRate, channels } = audio;
  if (!Buffer.isBuffer(pcm) || pcm.length === 0) return false;
  if (channels !== 1 && channels !== 2) return false;
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000) return false;
  return pcm.length % (2 * channels) === 0;
}

/**
 * Aplica o perfil ao áudio. Nunca lança, a não ser pelo cancelamento (`signal`), que rejeita com um erro de nome 'AbortError'.
 * @param {{ pcm: Buffer, sampleRate: number, channels: number }} audio  PCM s16le
 * @param {{ perfil?: string, ffmpegPath?: string|null, spawn?: Function, timeoutMs?: number, signal?: AbortSignal|null }} [o]
 * @returns {Promise<{ audio: object, aplicado: boolean, motivo: string|null }>}
 */
export async function aplicarDsp(audio, { perfil, ffmpegPath, spawn = spawnPadrao, timeoutMs = PRAZO_DSP_MS, signal = null } = {}) {
  if (typeof perfil !== 'string' || !Object.hasOwn(PERFIS_DSP, perfil)) return { audio, aplicado: false, motivo: null };
  const filtro = PERFIS_DSP[perfil];
  const falha = (motivo) => ({ audio, aplicado: false, motivo });

  if (signal?.aborted) throw erroDeCancelamento();
  if (!entradaValida(audio)) return falha('entrada');
  if (typeof ffmpegPath !== 'string' || !ffmpegPath) return falha('sem-ffmpeg');

  const { pcm, sampleRate, channels } = audio;
  const args = argumentosDoDsp(filtro, sampleRate, channels);

  return new Promise((resolve, reject) => {
    let filho = null;
    let timer = null;
    let encerrado = false;
    const partes = [];
    let recebido = 0;
    const teto = pcm.length * FATOR_TETO_SAIDA;

    const matar = () => { try { filho?.kill(); } catch { /* o processo já terminou */ } };
    const limpar = () => {
      if (timer) { clearTimeout(timer); timer = null; }
      signal?.removeEventListener?.('abort', aoCancelar);
    };
    const terminar = (resultado) => {
      if (encerrado) return;
      encerrado = true;
      limpar();
      resolve(resultado);
    };
    const falhar = (motivo) => { matar(); terminar(falha(motivo)); };
    function aoCancelar() {
      if (encerrado) return;
      encerrado = true;
      limpar();
      matar();
      reject(erroDeCancelamento());
    }

    try {
      filho = spawn(ffmpegPath, args, { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (err) {
      terminar(falha(err?.code === 'ENOENT' ? 'sem-ffmpeg' : 'falhou'));
      return;
    }
    if (!filho) { terminar(falha('falhou')); return; }

    signal?.addEventListener?.('abort', aoCancelar, { once: true });
    timer = setTimeout(() => falhar('tempo'), timeoutMs);

    filho.on?.('error', (err) => falhar(err?.code === 'ENOENT' ? 'sem-ffmpeg' : 'falhou'));
    // A saída de erro é descartada (nunca logada): só é lida para o processo não travar com o canal cheio.
    filho.stderr?.on?.('data', () => {});
    filho.stderr?.on?.('error', () => {});
    filho.stdout?.on?.('error', () => {});
    filho.stdout?.on?.('data', (pedaco) => {
      if (encerrado) return;
      recebido += pedaco.length;
      if (recebido > teto) { falhar('saida'); return; }
      partes.push(pedaco);
    });
    filho.on?.('close', (codigo) => {
      if (encerrado) return;
      if (codigo !== 0) { terminar(falha('falhou')); return; }
      const saida = Buffer.concat(partes);
      const quadro = 2 * channels;
      const desvio = Math.abs(saida.length - pcm.length) / pcm.length;
      if (saida.length === 0 || saida.length % quadro !== 0 || desvio > TOLERANCIA_TAMANHO) { terminar(falha('saida')); return; }
      terminar({ audio: { ...audio, pcm: saida }, aplicado: true, motivo: null });
    });

    // O EPIPE da entrada é ignorado: quem decide é o código de saída.
    try {
      filho.stdin?.on?.('error', () => {});
      filho.stdin?.end?.(pcm);
    } catch { /* o código de saída decide */ }
  });
}

/**
 * O mesmo acabamento, para o áudio que ainda está chegando (YUI_VOZ_AOS_POUCOS): entra aos pedaços e sai aos pedaços, com os mesmos bytes do `aplicarDsp`.
 * Nunca lança. Se o FFmpeg falhar, `aoFalhar(motivo)` é chamado uma vez e nada mais sai: quem chama segue com o áudio cru dali em diante.
 * @returns {{ escrever: (pcm: Buffer) => void, fechar: () => Promise<void>, matar: () => void }}
 */
export function abrirDsp({ perfil, ffmpegPath, spawn = spawnPadrao, sampleRate, channels, aoSair, aoFalhar, timeoutMs = PRAZO_DSP_MS }) {
  let filho = null;
  let acabou = false;
  let entrouTudo = false;
  let avisarFim;
  const fim = new Promise((r) => { avisarFim = r; });
  const encerrar = (motivo) => {
    if (acabou) return;
    acabou = true;
    if (motivo) aoFalhar(motivo);
    avisarFim();
  };
  const matar = () => { encerrar(null); try { filho?.kill(); } catch { /* o processo já terminou */ } };
  const falhar = (motivo) => { encerrar(motivo); matar(); };

  if (typeof ffmpegPath !== 'string' || !ffmpegPath) falhar('sem-ffmpeg');
  else {
    try {
      filho = spawn(ffmpegPath, argumentosDoDsp(PERFIS_DSP[perfil], sampleRate, channels), { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      filho.on('error', (err) => falhar(err?.code === 'ENOENT' ? 'sem-ffmpeg' : 'falhou'));
      filho.on('close', (codigo) => encerrar(codigo === 0 && entrouTudo ? null : 'falhou'));
      for (const canal of [filho.stdin, filho.stdout, filho.stderr]) canal.on('error', () => {}); // quem decide é o código de saída
      filho.stderr.on('data', () => {}); // descartada, nunca logada: só para o processo não travar
      filho.stdout.on('data', (pedaco) => { if (!acabou) aoSair(pedaco); });
    } catch (err) {
      falhar(err?.code === 'ENOENT' ? 'sem-ffmpeg' : 'falhou');
    }
  }
  return {
    escrever: (pcm) => { if (!acabou) try { filho.stdin.write(pcm); } catch { falhar('falhou'); } },
    async fechar() {
      if (acabou) return;
      entrouTudo = true;
      const prazo = setTimeout(() => falhar('tempo'), timeoutMs);
      try { filho.stdin.end(); } catch { falhar('falhou'); }
      await fim;
      clearTimeout(prazo);
    },
    matar,
  };
}

/**
 * Aviso com limite: no máximo um por motivo a cada `intervaloMs`. Só palavras fixas (nunca texto falado, áudio ou saída do FFmpeg).
 * @returns {(perfil: string, motivo: string) => boolean}  true quando registrou o aviso
 */
export function criarAvisoDoDsp({ logger, now = Date.now, intervaloMs = 10 * 60_000 } = {}) {
  const ultimo = new Map();
  // Só palavras fixas: um motivo fora do vocabulário vira "falhou" (nada que venha de texto, áudio ou saída do processo chega ao log).
  const segura = (s) => String(s ?? '').replace(/[^a-z0-9_-]/gi, '').slice(0, 20);
  return function avisar(perfil, motivo) {
    const m = MOTIVOS.includes(motivo) ? motivo : 'falhou';
    const agora = now();
    const antes = ultimo.get(m);
    if (antes !== undefined && agora - antes >= 0 && agora - antes < intervaloMs) return false;
    ultimo.set(m, agora);
    try {
      logger?.warn?.(`[TTS] Acabamento da voz (${segura(perfil)}) não aplicado (${m}): segue o áudio original.`);
    } catch { /* o log nunca derruba a fala */ }
    return true;
  };
}

/** Aviso (uma vez por valor) de YUI_VOZ_DSP inválido, sem repetir mais que os 20 primeiros caracteres limpos. */
export function criarAvisoDeValorInvalido({ logger } = {}) {
  const vistos = new Set();
  return function avisarValor(env) {
    const v = valorInvalidoDsp(env);
    if (v === null || vistos.has(v)) return false;
    if (vistos.size >= 20) return false;
    vistos.add(v);
    try {
      logger?.warn?.(`[TTS] YUI_VOZ_DSP com valor desconhecido ("${v}"): vale "desligado". Use desligado, claro ou suave.`);
    } catch { /* o log nunca derruba a fala */ }
    return true;
  };
}
