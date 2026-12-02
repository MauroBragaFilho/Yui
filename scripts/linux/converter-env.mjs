#!/usr/bin/env node
// Converte o .env da Yui do Neon (Windows) para o .env do yui-server (Ubuntu).
// Regras: docs/fases/LINUX_YUI_SERVER_LAYOUT.md, seção ".env do Linux".
//
//   node converter-env.mjs <entrada> <saida>
//
// NUNCA imprime valores: só os NOMES das chaves mudadas, comentadas ou acrescentadas. A saída é gravada com modo 600 e LF.
// Sem dependências. `converterEnv(texto)` é pura (para teste).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ORIGEM_CORS = 'https://yui-server.taild52b5a.ts.net:3939';
export const MARCA = '# [yui-server]';

/** Chaves que passam a ter um valor fixo no Linux (criadas se não existirem). */
export const FIXAS = [
  ['YUI_CEREBRO_EXTERNO', 'true'],
  ['YUI_PAINEL_CONFIG_DPAPI', 'false'],
  ['YUI_API_HOST', '127.0.0.1'],
  ['YUI_BDS_URL', 'http://127.0.0.1:8090'],
  ['AI_KNOWLEDGE_DIR', '/srv/yui-data/conhecimento'],
  ['YUI_LAB', 'desligado'],
  ['PYTHON_PATH', '/opt/yui/.venv-deemix/bin/python'],
];

/** Chaves comentadas sempre (apontavam para o Windows ou não valem no Linux). */
export const COMENTAR = [
  'FFMPEG_PATH', 'FFPROBE_PATH', 'YUI_LAB_RAIZ', 'YUI_LAB_WORKER_CONFIG',
  'YUI_FILE_ROOTS', 'YUI_PROJECTS', 'YUI_DESKTOP_PROJETOS', 'YUI_EDITOR_COMMAND',
];

const RE_LINHA = /^(\s*(?:export\s+)?)([A-Za-z_][A-Za-z0-9_]*)(\s*=\s*)(.*)$/;
const RE_CAMINHO_WINDOWS = /(?:^|[^A-Za-z])[A-Za-z]:\\|\\Scripts\\|(?:^|[^A-Za-z])[A-Za-z]:\/[A-Za-z]/;

function desaspar(v) {
  const t = v.trim();
  if (t.length >= 2 && (t[0] === '"' || t[0] === "'") && t[t.length - 1] === t[0]) return { aspa: t[0], valor: t.slice(1, -1) };
  return { aspa: '', valor: t };
}

/**
 * @param {string} texto conteúdo do .env de origem
 * @returns {{texto: string, mudadas: string[], comentadas: string[], acrescentadas: string[]}}
 */
export function converterEnv(texto) {
  const linhas = String(texto).replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
  if (linhas.length && linhas[linhas.length - 1] === '') linhas.pop();
  const mudadas = new Set();
  const comentadas = new Set();
  const acrescentadas = [];
  const vistas = new Set(); // chaves fixas com linha ativa
  const fixas = new Map(FIXAS);
  const aComentar = new Set(COMENTAR);
  let cors = false;

  const saida = [];
  for (const linha of linhas) {
    const m = RE_LINHA.exec(linha);
    // Linha de comentário (começa com #) não casa com RE_LINHA: passa direto.
    if (!m) { saida.push(linha); continue; }
    const [, pre, chave, igual, resto] = m;
    if (aComentar.has(chave)) {
      saida.push(`${MARCA} removida no Linux (valor do Windows) ${linha}`);
      comentadas.add(chave);
      continue;
    }
    if (fixas.has(chave)) {
      vistas.add(chave);
      const novo = fixas.get(chave);
      if (desaspar(resto).valor !== novo) { saida.push(`${pre}${chave}${igual}${novo}`); mudadas.add(chave); } else saida.push(linha);
      continue;
    }
    if (chave === 'YUI_API_CORS_ORIGINS') {
      cors = true;
      const { aspa, valor } = desaspar(resto);
      const lista = valor.split(',').map((s) => s.trim()).filter(Boolean);
      if (lista.includes(ORIGEM_CORS)) saida.push(linha);
      else { saida.push(`${pre}${chave}${igual}${aspa}${[...lista, ORIGEM_CORS].join(',')}${aspa}`); mudadas.add(chave); }
      continue;
    }
    if (RE_CAMINHO_WINDOWS.test(desaspar(resto).valor)) {
      saida.push(`${MARCA} caminho do Windows, revisar ${linha}`);
      comentadas.add(chave);
      continue;
    }
    saida.push(linha);
  }

  const novas = [];
  for (const [chave, valor] of FIXAS) if (!vistas.has(chave)) { novas.push(`${chave}=${valor}`); acrescentadas.push(chave); }
  if (!cors) { novas.push(`YUI_API_CORS_ORIGINS=${ORIGEM_CORS}`); acrescentadas.push('YUI_API_CORS_ORIGINS'); }
  if (novas.length) saida.push('', `${MARCA} acrescentadas pelo converter-env.mjs`, ...novas);

  return { texto: saida.join('\n') + '\n', mudadas: [...mudadas], comentadas: [...comentadas], acrescentadas };
}

function principal(argv) {
  const [entrada, destino] = argv;
  if (!entrada || !destino) {
    console.error('uso: node converter-env.mjs <entrada> <saida>');
    return 2;
  }
  let origem;
  try { origem = fs.readFileSync(entrada, 'utf8'); } catch (e) { console.error(`não consegui ler a entrada (${e.code || 'erro'})`); return 1; }
  const r = converterEnv(origem);
  fs.writeFileSync(destino, r.texto, { mode: 0o600 });
  try { fs.chmodSync(destino, 0o600); } catch { /* sistemas sem chmod */ }
  const lista = (t, a) => console.log(`${t} (${a.length}): ${a.length ? a.join(', ') : '-'}`);
  lista('mudadas', r.mudadas);
  lista('comentadas', r.comentadas);
  lista('acrescentadas', r.acrescentadas);
  console.log(`gravado em ${destino} (modo 600, LF)`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = principal(process.argv.slice(2));
