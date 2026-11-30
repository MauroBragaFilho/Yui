#!/usr/bin/env node
// Copia o cliente da Yui do Yui Desktop (packages/yui-api, TypeScript puro) para movel/api/gerado/, para o app do celular
// usar o MESMO código de pareamento, token, renovação, erros e estados de tela.
//   node scripts/sincronizar-cliente-movel.mjs          (dentro de apps/yui-app)  -> copia e imprime o que mudou
// Ajustes na cópia: cabeçalho de "gerado", imports ".js" viram ".ts" e "@pi-desktop/shared" vira movel/api/tiposCompartilhados.ts.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ORIGEM_PADRAO = 'D:/Projetos/Yui Desktop/yui-desktop/packages/yui-api/src';
export const DESTINO = path.join(appDir, 'movel', 'api', 'gerado');
export const ARQUIVOS = ['cliente.ts', 'erros.ts', 'estados.ts', 'tipos.ts'];
export const CABECALHO = '// Gerado de packages/yui-api do Yui Desktop por scripts/sincronizar-cliente-movel.mjs — não edite aqui.\n';

/** Texto da cópia a partir do texto da origem (puro: o teste usa a mesma função). */
export function converter(texto) {
  const lf = texto.replace(/\r\n/g, '\n');
  const ajustado = lf
    .replace(/from "@pi-desktop\/shared"/g, 'from "../tiposCompartilhados.ts"')
    .replace(/from "(\.\/[a-z]+)\.js"/g, 'from "$1.ts"');
  return CABECALHO + ajustado;
}

/** Pasta da origem: argumento, variável YUI_DESKTOP_API_SRC ou o caminho padrão. */
export function origemDoDesktop(arg) {
  return path.resolve(arg || process.env.YUI_DESKTOP_API_SRC || ORIGEM_PADRAO);
}

export function sincronizar(origem = origemDoDesktop()) {
  if (!fs.existsSync(origem)) throw new Error(`Pasta de origem não encontrada: ${origem}`);
  fs.mkdirSync(DESTINO, { recursive: true });
  const mudou = [];
  for (const nome of ARQUIVOS) {
    const novo = converter(fs.readFileSync(path.join(origem, nome), 'utf8'));
    const alvo = path.join(DESTINO, nome);
    const antigo = fs.existsSync(alvo) ? fs.readFileSync(alvo, 'utf8') : null;
    if (antigo !== novo) {
      fs.writeFileSync(alvo, novo, 'utf8');
      mudou.push(nome);
    }
  }
  return mudou;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const mudou = sincronizar(origemDoDesktop(process.argv[2]));
    console.log(mudou.length ? `Atualizados: ${mudou.join(', ')}` : 'Cópia já estava igual à origem.');
  } catch (e) {
    console.error(String(e?.message ?? e));
    process.exit(1);
  }
}
