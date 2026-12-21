// Busca de música para o celular (S8): o yt-dlp procura no YouTube (sem cota da API) e devolve só { id, title }.
// O núcleo não pode importar src/music/ nem src/utils/binaries.js (puxam pacotes do bot; tests/test-core-import-graph.js), então a ordem
// de procura do executável é repetida aqui (a mesma de getYtdlpPath). Sem rede nos testes: `execFileImpl` é injetável. Nunca lança.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PRAZO_MS = 15_000;
const TETO_BYTES = 2 * 1024 * 1024;
const RE_ID = /^[A-Za-z0-9_-]{11}$/;

/** YTDLP_PATH, bin/<sistema>/, src/data/ ou o nome no PATH. */
function caminhoDoYtdlp() {
  try {
    if (process.env.YTDLP_PATH && fs.existsSync(process.env.YTDLP_PATH)) return process.env.YTDLP_PATH;
    const nome = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
    const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../');
    for (const p of [path.join(raiz, 'bin', process.platform === 'win32' ? 'windows' : 'linux', nome), path.join(raiz, 'src/data', nome)]) {
      if (fs.existsSync(p)) return p;
    }
    return nome;
  } catch { return 'yt-dlp'; }
}

/** Os argumentos do yt-dlp (lista, nunca por shell): só a busca, sem baixar nada. */
export function argumentosDaBusca(consulta, limite = 3, cookies = '') {
  const q = String(consulta ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
  const n = Math.min(Math.max(Number.parseInt(limite, 10) || 3, 1), 10);
  const args = ['--no-warnings', '--no-update'];
  if (cookies) args.push('--cookies', cookies);
  args.push('--flat-playlist', '-j', `ytsearch${n}:${q}`);
  return args;
}

/** A saída do yt-dlp (um JSON por linha) -> [{ id, title }] só com ID de 11 caracteres e sem vídeo privado ou apagado. */
export function lerResultados(stdout) {
  const faixas = [];
  for (const linha of String(stdout ?? '').split('\n')) {
    const t = linha.trim();
    const a = t.indexOf('{'); const b = t.lastIndexOf('}');
    if (a === -1 || b <= a) continue;
    try {
      const o = JSON.parse(t.slice(a, b + 1));
      const titulo = typeof o?.title === 'string' ? o.title : '';
      if (typeof o?.id === 'string' && RE_ID.test(o.id) && !titulo.includes('[Private') && !titulo.includes('[Deleted')) faixas.push({ id: o.id, title: titulo });
    } catch { /* linha que não é JSON */ }
  }
  return faixas;
}

/** Procura a música no YouTube. [] em qualquer falha (sem yt-dlp, prazo, saída torta). */
export function buscarMusicaYtdlp(consulta, { execFileImpl = execFile, prazoMs = PRAZO_MS, env = process.env } = {}) {
  return new Promise((resolve) => {
    try {
      const cookies = env.YTDLP_COOKIES_PATH && fs.existsSync(env.YTDLP_COOKIES_PATH) ? env.YTDLP_COOKIES_PATH : '';
      const args = argumentosDaBusca(consulta, 3, cookies);
      if (!args.at(-1).slice(args.at(-1).indexOf(':') + 1)) return resolve([]);
      execFileImpl(caminhoDoYtdlp(), args, { timeout: prazoMs, maxBuffer: TETO_BYTES, windowsHide: true }, (erro, stdout) => {
        resolve(erro && !stdout ? [] : lerResultados(stdout));
      });
    } catch { resolve([]); }
  });
}
