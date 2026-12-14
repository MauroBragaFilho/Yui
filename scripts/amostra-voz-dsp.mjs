// Amostras do acabamento da voz (YUI_VOZ_DSP) para ouvir a diferença sem entrar na call: lê um WAV e grava cru.wav, claro.wav e suave.wav.
// Sem rede e sem chamar nenhuma voz: só o FFmpeg local, com os mesmos filtros fixos da Yui (src/services/tts/dsp.js).
//
// Uso:  node scripts/amostra-voz-dsp.mjs <entrada.wav> [pastaDeSaida] [--ffmpeg <caminho>]
// Padrões: pasta logs/amostras-voz/dsp-AAAA-MM-DD (logs/ fica fora do Git); FFmpeg de --ffmpeg, FFMPEG_PATH ou o do projeto (src/utils/binaries.js).
// Saída: uma linha por perfil ("aplicado" ou o motivo do fallback). Código 1 se algum perfil caiu no áudio original.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseWav, encodeWav } from '../src/services/tts/audio.js';
import { aplicarDsp } from '../src/services/tts/dsp.js';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PERFIS = ['claro', 'suave'];

/** A pasta padrão do dia: logs/amostras-voz/dsp-AAAA-MM-DD. */
export function pastaPadrao(agora = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return path.join(RAIZ, 'logs', 'amostras-voz', `dsp-${agora.getFullYear()}-${p(agora.getMonth() + 1)}-${p(agora.getDate())}`);
}

/**
 * Grava cru.wav, claro.wav e suave.wav em `pasta`.
 * @param {{ entrada: string, pasta: string, ffmpegPath?: string|null, spawn?: Function, fs?: object, aplicar?: Function }} o
 * @returns {Promise<{ resultados: Array<{ perfil: string, arquivo: string, aplicado: boolean, motivo: string|null }>, todosAplicados: boolean }>}
 */
export async function gerarAmostras({ entrada, pasta, ffmpegPath = null, spawn, fs: sistema = fs, aplicar = aplicarDsp }) {
  const audio = parseWav(sistema.readFileSync(entrada));
  sistema.mkdirSync(pasta, { recursive: true });
  const resultados = [];
  const gravar = (nome, a) => {
    const arquivo = path.join(pasta, `${nome}.wav`);
    sistema.writeFileSync(arquivo, encodeWav(a));
    return arquivo;
  };
  resultados.push({ perfil: 'cru', arquivo: gravar('cru', audio), aplicado: true, motivo: null });
  for (const perfil of PERFIS) {
    const r = await aplicar(audio, { perfil, ffmpegPath, ...(spawn ? { spawn } : {}) });
    // Em fallback o arquivo recebe o áudio original, para a pasta sempre ter os três; o resultado diz que o filtro não foi aplicado.
    resultados.push({ perfil, arquivo: gravar(perfil, r.audio), aplicado: r.aplicado === true, motivo: r.motivo ?? null });
  }
  return { resultados, todosAplicados: resultados.every((r) => r.aplicado) };
}

async function ffmpegPadrao() {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  try { return (await import('../src/utils/binaries.js')).getFfmpegPath(); } catch { return null; }
}

async function principal(argv) {
  const posicionais = [];
  let ffmpeg = null;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--ffmpeg') { ffmpeg = argv[i + 1] ?? null; i += 1; } else posicionais.push(argv[i]);
  }
  if (!posicionais[0]) {
    console.error('Uso: node scripts/amostra-voz-dsp.mjs <entrada.wav> [pastaDeSaida] [--ffmpeg <caminho>]');
    return 2;
  }
  const pasta = posicionais[1] ? path.resolve(posicionais[1]) : pastaPadrao();
  try {
    const { resultados, todosAplicados } = await gerarAmostras({ entrada: path.resolve(posicionais[0]), pasta, ffmpegPath: ffmpeg ?? await ffmpegPadrao() });
    for (const r of resultados) console.log(`${r.perfil}: ${r.perfil === 'cru' ? 'áudio original' : r.aplicado ? 'aplicado' : `não aplicado (${r.motivo}), gravado o áudio original`} -> ${r.arquivo}`);
    return todosAplicados ? 0 : 1;
  } catch (err) {
    console.error(`Falhou: ${err?.message ?? err}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = await principal(process.argv.slice(2));
}
