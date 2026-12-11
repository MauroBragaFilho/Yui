// Nenhum teste grava nos arquivos de dados REAIS (src/data/*.json). As suítes já barram o fs.writeFileSync; a gravação atômica
// (src/utils/jsonSeguro.js: temporário + rename) passa por fora dele, então aqui se barra o rename para dentro de src/data.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DADOS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/data');
const real = fs.renameSync;
/** Os arquivos reais que algum teste tentou gravar (para quem quiser conferir). */
export const renomeacoesBarradas = [];
fs.renameSync = function guardado(de, para, ...resto) {
  const alvo = path.resolve(String(para));
  if (path.dirname(alvo) === DADOS && alvo.endsWith('.json')) {
    renomeacoesBarradas.push(alvo);
    try { fs.rmSync(de, { force: true }); } catch { /* o temporário não atrapalha */ }
    return undefined;
  }
  return real.call(this, de, para, ...resto);
};
