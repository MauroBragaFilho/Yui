// A versão que está NO AR. A cópia de produção não é um repositório: quem publica grava o commit inteiro em .versao-instalada, na raiz.
import fs from 'node:fs';
import path from 'node:path';

const ARQUIVO = '.versao-instalada';

/** @returns {string | null} 7 letras, ou null (não é a cópia de produção) */
export function versaoInstalada(raiz = process.cwd()) {
  try {
    const instalada = fs.readFileSync(path.join(raiz, ARQUIVO), 'utf8').trim();
    return /^[0-9a-f]{7,40}$/i.test(instalada) ? instalada.slice(0, 7) : null;
  } catch { return null; }
}

/** Quando a versão no ar foi instalada (a data do arquivo). @returns {number | null} */
export function versaoInstaladaEm(raiz = process.cwd()) {
  try { return versaoInstalada(raiz) ? fs.statSync(path.join(raiz, ARQUIVO)).mtimeMs : null; } catch { return null; }
}
