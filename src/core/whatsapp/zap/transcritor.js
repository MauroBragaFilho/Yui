/**
 * O áudio do WhatsApp vira texto NESTE PC: ffmpeg (ogg para PCM) e whisper.cpp na placa de vídeo, um processo por áudio, que sai em seguida
 * e devolve a memória da placa. Nada vai à rede nem ao disco: entra e sai por pipe. O áudio é de outra pessoa, então o ffmpeg só aceita ogg
 * com opus, por pipe, e a saída de cada programa tem teto e prazo. Sem placa livre não transcreve: no processador disputaria com a Yui.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const PROGRAMA = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli';
export const MODELO = 'modelo.bin';
export const MAX_SEGUNDOS = 300; // mais que isso o texto não caberia na guarda (4000 caracteres)

const TAXA = 16_000;
const BYTES_POR_SEGUNDO = TAXA * 2;
const MAX_PCM = (MAX_SEGUNDOS + 1) * BYTES_POR_SEGUNDO;
const MAX_TEXTO = 64 * 1024;
const PRAZO_DA_PLACA_MS = 5_000;
const PRAZO_DO_FFMPEG_MS = 30_000;
// o modelo ocupa cerca de 900 MB; com menos folga o Windows tomaria a memória do jogo ou da IA que está aberta
const PLACA_LIVRE_MB = 1300;
const PLACA_OCUPADA_POR_CENTO = 70;

/** Só o que os programas precisam do ambiente: nada da Yui. */
const ambiente = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(?:YUI_|NODE_)/i.test(k)));

/**
 * Um programa do começo ao fim, em prioridade baixa. Nunca lança: { ok: true, saida } ou { ok: false, motivo }, com motivo 'cancelado',
 * 'prazo', 'grande', 'nao-abriu' ou 'falhou'. O que ele escreve na saída de erro é jogado fora.
 */
export function rodar(exe, args, { entrada = null, prazoMs, maxSaida, sinal = null, abrir = spawn }) {
  return new Promise((resolve) => {
    if (sinal?.aborted) return resolve({ ok: false, motivo: 'cancelado' });
    let filho;
    try {
      filho = abrir(exe, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: ambiente() });
    } catch {
      return resolve({ ok: false, motivo: 'nao-abriu' });
    }
    try { os.setPriority(filho.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* segue na normal */ }
    const pedacos = [];
    let total = 0;
    let acabou = false;
    let prazo = null;
    const fechar = (r) => {
      if (acabou) return;
      acabou = true;
      clearTimeout(prazo);
      sinal?.removeEventListener('abort', cancelar);
      resolve(r);
    };
    const matar = (motivo) => {
      try { filho.kill(); } catch { /* já saiu */ }
      fechar({ ok: false, motivo });
    };
    function cancelar() { matar('cancelado'); }
    prazo = setTimeout(() => matar('prazo'), prazoMs);
    sinal?.addEventListener('abort', cancelar, { once: true });
    filho.on('error', () => fechar({ ok: false, motivo: 'nao-abriu' }));
    filho.on('close', (code) => fechar(code === 0 ? { ok: true, saida: Buffer.concat(pedacos) } : { ok: false, motivo: 'falhou' }));
    filho.stdout.on('data', (d) => {
      total += d.length;
      if (total > maxSaida) return matar('grande');
      pedacos.push(d);
    });
    filho.stdin.on('error', () => { /* quem saiu antes de ler tudo já responde no close */ });
    filho.stdin.end(entrada ?? undefined);
  });
}

/** O WAV com o tamanho certo no cabeçalho: o que o ffmpeg manda por pipe não sabe o tamanho. */
export function comCabecalho(pcm) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'latin1');
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVEfmt ', 8, 'latin1');
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // mono
  h.writeUInt32LE(TAXA, 24);
  h.writeUInt32LE(BYTES_POR_SEGUNDO, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36, 'latin1');
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

/** Silêncio faz o Whisper inventar uma frase: precisa haver ao menos 0,3 s de som. */
export function temSom(pcm) {
  const JANELA = 480; // 30 ms
  const LIMIAR = 0.0032 * 32768; // -50 dBFS
  let comSom = 0;
  for (let i = 0; i + JANELA * 2 <= pcm.length; i += JANELA * 2) {
    let soma = 0;
    for (let j = 0; j < JANELA; j += 1) soma += pcm.readInt16LE(i + j * 2) ** 2;
    if (Math.sqrt(soma / JANELA) > LIMIAR && ++comSom >= 10) return true;
  }
  return false;
}

// o que o Whisper escreve sozinho sobre ruído, quando é a fala INTEIRA: são frases das legendas em que ele foi treinado
const INVENTADA = /^(?:legendas?(?: e transcri[cç][aã]o)? (?:pela|por|feitas?) .{0,60}|transcri[cç][aã]o e legendas.{0,60}|.{0,30}amara\.org.{0,30}|(?:muito )?obrigad[oa] por (?:assistir|ver)(?: (?:(?:a|ao|o) )?(?:(?:este|esse) )?v[ií]deo)?[.!]?|(?:se )?inscrev[ae]-se (?:no|em nosso|no nosso) canal.{0,30}|e a[ií][.!?]?)$/iu;
const BARULHO = /[[(*](?:m[uú]sica|risos?|aplausos?|sil[eê]ncio|som|sons|barulho|ru[ií]do)[^\])*]{0,30}[\])*]/giu;

const TEMPOS = /^\[\d{2}:\d{2}:\d{2}\.\d{3} --> \d{2}:\d{2}:\d{2}\.\d{3}\]/;

/** O texto numa linha, sem os tempos, sem marca de barulho, sem a frase que ele repete em laço e sem o que ele inventa. '' = não havia fala. */
export function limparTranscricao(bruto) {
  const trechos = String(bruto ?? '').split(/\r?\n/).map((l) => l.replace(TEMPOS, '').replace(BARULHO, ' ').replace(/[\s\u0000-\u001F\u007F-\u009F]+/gu, ' ').trim()).filter(Boolean);
  const frases = [];
  let iguais = 0;
  for (const f of trechos.flatMap((l) => l.split(/(?<=[.!?…]) /u))) {
    iguais = f === frases.at(-1) ? iguais + 1 : 0;
    if (iguais < 3) frases.push(f);
  }
  const limpo = frases.join(' ');
  return !/[\p{L}\p{N}]/u.test(limpo) || INVENTADA.test(limpo) ? '' : limpo;
}

/** FFMPEG_PATH, ou o do PATH. */
const caminhoDoFfmpeg = (env) => {
  const dito = String(env?.FFMPEG_PATH ?? '').trim();
  return dito && fs.existsSync(dito) ? dito : 'ffmpeg';
};

/**
 * `pasta`: onde estão o whisper-cli (versão CUDA) e o modelo.bin. `executar` troca os programas nos testes.
 * livre(): 'sim' | 'ocupada' | 'sem-placa'. transcrever(): { ok: true, texto, cortado } | { ok: false, motivo } ('sem-fala' e 'formato' são definitivos).
 */
export function criarTranscritor({ pasta, env = process.env, executar = rodar }) {
  const programa = path.join(String(pasta ?? ''), PROGRAMA);
  const modelo = path.join(String(pasta ?? ''), MODELO);

  return Object.freeze({
    pronto: () => Boolean(pasta) && fs.existsSync(programa) && fs.existsSync(modelo),

    async livre({ sinal = null } = {}) {
      const r = await executar('nvidia-smi', ['--query-gpu=memory.free,utilization.gpu', '--format=csv,noheader,nounits', '--id=0'], {
        prazoMs: PRAZO_DA_PLACA_MS, maxSaida: 4096, sinal,
      });
      const m = r.ok ? /^\s*(\d+)\s*,\s*(\d+)/.exec(r.saida.toString('latin1')) : null;
      if (!m) return 'sem-placa';
      return Number(m[1]) >= PLACA_LIVRE_MB && Number(m[2]) < PLACA_OCUPADA_POR_CENTO ? 'sim' : 'ocupada';
    },

    async transcrever(bytes, { sinal = null } = {}) {
      const som = await executar(caminhoDoFfmpeg(env), [
        '-hide_banner', '-loglevel', 'quiet', '-nostdin', '-protocol_whitelist', 'pipe', '-f', 'ogg', '-c:a', 'opus', '-i', 'pipe:0',
        '-map', '0:a:0', '-t', String(MAX_SEGUNDOS), '-ac', '1', '-ar', String(TAXA), '-c:a', 'pcm_s16le', '-f', 's16le', 'pipe:1',
      ], { entrada: bytes, prazoMs: PRAZO_DO_FFMPEG_MS, maxSaida: MAX_PCM, sinal });
      if (!som.ok) return { ok: false, motivo: som.motivo === 'falhou' || som.motivo === 'grande' ? 'formato' : som.motivo };
      const pcm = som.saida.subarray(0, som.saida.length & ~1);
      if (!temSom(pcm)) return { ok: false, motivo: 'sem-fala' };
      const segundos = pcm.length / BYTES_POR_SEGUNDO;
      // com os tempos na saída (sem `-nt`): sem eles o Whisper anda de 30 em 30 segundos e perde a frase que cai na emenda.
      // `-of` com um nome qualquer: lendo do pipe, sem ele o texto não sai na saída; sem opção de formato, nenhum arquivo é escrito
      const r = await executar(programa, ['-m', modelo, '-f', '-', '-of', 'nada', '-l', 'pt', '-t', '2', '-np'], {
        entrada: comCabecalho(pcm), prazoMs: 60_000 + segundos * 1000, maxSaida: MAX_TEXTO, sinal,
      });
      if (!r.ok) return r;
      const texto = limparTranscricao(r.saida.toString('utf8'));
      return texto ? { ok: true, texto, segundos: Math.round(segundos), cortado: segundos >= MAX_SEGUNDOS - 0.1 } : { ok: false, motivo: 'sem-fala' };
    },
  });
}
