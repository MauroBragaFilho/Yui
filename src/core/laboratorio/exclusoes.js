// Laboratório da Yui (plano: docs/fases/PLANO_LABORATORIO_YUI_2026-11-30.md): as regras FIXAS do que nunca entra na cópia do laboratório e nunca é lido nem editado por ele.
// Usado pelo script da cópia (scripts/laboratorio/copiar-para-lab.mjs, que roda no PC do dono) e pelas ferramentas do servidor (src/core/laboratorio/servico.js).
// Código puro: sem rede, sem disco. Os caminhos são RELATIVOS à raiz do projeto, com "/" (a barra invertida é trocada aqui).

export const MB = 1024 * 1024;
export const LIMITE_IMAGEM_BYTES = 2 * MB;
export const LIMITE_ARQUIVO_BYTES = 5 * MB;

/** Pastas que ficam fora em QUALQUER nível. */
export const PASTAS_FORA = Object.freeze(['node_modules', 'dist', 'build', 'target', '.gradle']);
/** Pastas da RAIZ que ficam fora só na cópia da própria Yui (o `projetos.json` diz quais projetos são "yui"). */
export const PASTAS_DA_RAIZ_DA_YUI = Object.freeze(['secrets', 'database', 'logs', 'sources', '.claude']);

const EXTENSOES_DE_SEGREDO = new Set(['.pem', '.key', '.pfx', '.p12', '.dpapi', '.keystore', '.jks']);
const VIDEO_E_AUDIO = new Set(['.mp4', '.mkv', '.avi', '.mov', '.webm', '.wmv', '.flv', '.m4v', '.mpg', '.mpeg', '.mp3', '.wav', '.flac', '.ogg', '.m4a', '.aac', '.opus', '.wma', '.aiff']);
const IMAGENS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.tif', '.tiff', '.webp', '.psd', '.tga', '.exr', '.hdr', '.ico', '.svgz']);

/** Caminho relativo normalizado: barras "/", sem "./" no começo. */
export const normalizar = (rel) => String(rel ?? '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');

const extensao = (nome) => { const i = nome.lastIndexOf('.'); return i > 0 ? nome.slice(i).toLowerCase() : ''; };

/**
 * O NOME do arquivo é sensível? `.env*`, `*.pem`, `*.key`, `*.pfx`, `*.p12`, `credentials*`, `*token*`, `*secret*`, `*.dpapi` (mais chaves SSH, .npmrc, .netrc, .keystore, .jks).
 * @param {string} rel  caminho relativo (só o nome do arquivo importa)
 */
export function ehNomeSensivel(rel) {
  const nome = normalizar(rel).split('/').pop().toLowerCase();
  if (!nome) return false;
  if (nome.startsWith('.env')) return true;
  if (EXTENSOES_DE_SEGREDO.has(extensao(nome))) return true;
  if (nome.startsWith('credentials')) return true;
  if (nome.includes('token') || nome.includes('secret')) return true;
  if (/^id_(rsa|dsa|ecdsa|ed25519)/.test(nome) || nome === '.npmrc' || nome === '.netrc') return true;
  return false;
}

/**
 * Motivo de a PASTA do caminho ficar fora (qualquer segmento de PASTAS_FORA; as pastas da raiz da Yui, quando `daYui`), ou null.
 * Só os segmentos de diretório contam (o último é o arquivo).
 */
export function motivoDePasta(rel, { daYui = false } = {}) {
  const partes = normalizar(rel).split('/');
  const pastas = partes.slice(0, -1);
  for (const p of pastas) if (PASTAS_FORA.includes(p.toLowerCase())) return 'pasta-fora';
  if (daYui && pastas.length && PASTAS_DA_RAIZ_DA_YUI.includes(pastas[0].toLowerCase())) return 'pasta-da-yui';
  if (pastas.some((p) => p.toLowerCase() === '.git')) return 'pasta-git';
  return null;
}

/** Vídeo e áudio sempre; imagem acima de 2 MB; qualquer arquivo acima de 5 MB. Devolve o motivo ou null. */
export function motivoDeMidiaOuTamanho(rel, bytes) {
  const ext = extensao(normalizar(rel).split('/').pop().toLowerCase());
  if (VIDEO_E_AUDIO.has(ext)) return 'midia';
  if (IMAGENS.has(ext) && bytes > LIMITE_IMAGEM_BYTES) return 'imagem-grande';
  if (bytes > LIMITE_ARQUIVO_BYTES) return 'arquivo-grande';
  return null;
}

/** Motivo de exclusão só pelo CAMINHO (sem olhar o conteúdo): 'nome-sensivel' | 'pasta-fora' | 'pasta-da-yui' | 'pasta-git' | null. */
export function motivoPorCaminho(rel, opcoes = {}) {
  if (ehNomeSensivel(rel)) return 'nome-sensivel';
  return motivoDePasta(rel, opcoes);
}
