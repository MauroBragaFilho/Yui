// Testa scripts/linux/converter-env.mjs com um .env FALSO (nenhum valor real).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { converterEnv, ORIGEM_CORS } from '../scripts/linux/converter-env.mjs';

const SEGREDO = 'segredo-falso-ABC123';
const ENV_FALSO = [
  `DISCORD_TOKEN=${SEGREDO}`,
  'YUI_CEREBRO_EXTERNO=false',
  'YUI_PAINEL_CONFIG_DPAPI=true',
  'YUI_API_HOST=0.0.0.0',
  'YUI_BDS_URL=http://192.168.15.12:8090',
  'AI_KNOWLEDGE_DIR=C:\\Yui\\knowledge',
  'YUI_LAB=ligado',
  'YUI_LAB_RAIZ=D:\\Yui-lab',
  'YUI_LAB_WORKER_CONFIG=D:\\Yui-lab\\worker.json',
  'PYTHON_PATH=C:\\Yui\\.venv-deemix\\Scripts\\python.exe',
  'FFMPEG_PATH=C:\\ffmpeg\\bin\\ffmpeg.exe',
  'FFPROBE_PATH=C:\\ffmpeg\\bin\\ffprobe.exe',
  'YUI_FILE_ROOTS=D:\\BDS-Dados',
  'YUI_PROJECTS=D:\\Projetos',
  'YUI_DESKTOP_PROJETOS=D:\\Projetos',
  'YUI_EDITOR_COMMAND=code',
  'YUI_API_CORS_ORIGINS=http://localhost:5173,https://outro.exemplo',
  'OUTRA_COISA=C:\\Tools\\algo.exe',
  'OUTRA_SCRIPT=venv\\Scripts\\x',
  'URL_NORMAL=https://exemplo.com/a/b',
  '# comentário original FFMPEG_PATH=C:\\x',
  '',
].join('\r\n');

const ativas = (texto) => Object.fromEntries(texto.split('\n').filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));

test('valores fixos do Linux', () => {
  const r = converterEnv(ENV_FALSO);
  const a = ativas(r.texto);
  assert.equal(a.YUI_PAINEL_CONFIG_DPAPI, 'false');
  assert.equal(a.YUI_API_HOST, '127.0.0.1');
  assert.equal(a.YUI_BDS_URL, 'http://127.0.0.1:8090');
  assert.equal(a.AI_KNOWLEDGE_DIR, '/srv/yui-data/conhecimento');
  assert.equal(a.YUI_LAB, 'desligado');
  assert.equal(a.PYTHON_PATH, '/opt/yui/.venv-deemix/bin/python');
  assert.equal(a.YUI_CEREBRO_EXTERNO, 'true');
  for (const k of ['YUI_PAINEL_CONFIG_DPAPI', 'YUI_API_HOST', 'YUI_BDS_URL', 'AI_KNOWLEDGE_DIR', 'YUI_LAB', 'PYTHON_PATH']) assert.ok(r.mudadas.includes(k), k);
});

test('chaves do Windows ficam comentadas e marcadas', () => {
  const r = converterEnv(ENV_FALSO);
  const a = ativas(r.texto);
  for (const k of ['FFMPEG_PATH', 'FFPROBE_PATH', 'YUI_LAB_RAIZ', 'YUI_LAB_WORKER_CONFIG', 'YUI_FILE_ROOTS', 'YUI_PROJECTS', 'YUI_DESKTOP_PROJETOS', 'YUI_EDITOR_COMMAND']) {
    assert.ok(!(k in a), `${k} ainda ativa`);
    assert.ok(r.comentadas.includes(k), k);
  }
  assert.match(r.texto, /^# \[yui-server\].*FFMPEG_PATH=/m);
});

test('qualquer valor com C:\\, D:\\ ou \\Scripts\\ é comentado; o resto fica', () => {
  const r = converterEnv(ENV_FALSO);
  const a = ativas(r.texto);
  assert.ok(!('OUTRA_COISA' in a));
  assert.ok(!('OUTRA_SCRIPT' in a));
  assert.deepEqual(['OUTRA_COISA', 'OUTRA_SCRIPT'].filter((k) => !r.comentadas.includes(k)), []);
  assert.equal(a.URL_NORMAL, 'https://exemplo.com/a/b');
  assert.equal(a.DISCORD_TOKEN, SEGREDO);
});

test('CORS ganha a origem do Tailscale sem perder as existentes, e sem duplicar', () => {
  const r = converterEnv(ENV_FALSO);
  assert.equal(ativas(r.texto).YUI_API_CORS_ORIGINS, `http://localhost:5173,https://outro.exemplo,${ORIGEM_CORS}`);
  assert.ok(r.mudadas.includes('YUI_API_CORS_ORIGINS'));
  const deNovo = converterEnv(r.texto);
  assert.equal(ativas(deNovo.texto).YUI_API_CORS_ORIGINS, ativas(r.texto).YUI_API_CORS_ORIGINS);
});

test('CORS ausente é acrescentado; chaves fixas ausentes também', () => {
  const r = converterEnv('DISCORD_TOKEN=x\n');
  const a = ativas(r.texto);
  assert.equal(a.YUI_API_CORS_ORIGINS, ORIGEM_CORS);
  assert.ok(r.acrescentadas.includes('YUI_API_CORS_ORIGINS'));
  assert.ok(r.acrescentadas.includes('YUI_LAB'));
  assert.equal(r.mudadas.length, 0);
});

test('fim de linha LF, final com quebra, idempotente', () => {
  const r = converterEnv(ENV_FALSO);
  assert.ok(!r.texto.includes('\r'));
  assert.ok(r.texto.endsWith('\n'));
  const r2 = converterEnv(r.texto);
  assert.equal(r2.texto, r.texto);
  assert.deepEqual([r2.mudadas, r2.comentadas, r2.acrescentadas], [[], [], []]);
});

test('comentário original e valores entre aspas são respeitados', () => {
  const r = converterEnv('YUI_LAB="desligado"\nYUI_API_CORS_ORIGINS="http://a"\n# YUI_API_HOST=0.0.0.0\n');
  assert.match(r.texto, /^YUI_LAB="desligado"$/m);
  assert.match(r.texto, /^YUI_API_CORS_ORIGINS="http:\/\/a,https:\/\/yui-server/m);
  assert.match(r.texto, /^# YUI_API_HOST=0\.0\.0\.0$/m);
  assert.match(r.texto, /^YUI_API_HOST=127\.0\.0\.1$/m);
});

test('CLI: grava a saída e imprime só nomes de chaves, nunca valores', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conv-env-'));
  try {
    const ent = path.join(dir, 'in.env');
    const sai = path.join(dir, 'out.env');
    fs.writeFileSync(ent, ENV_FALSO);
    const p = spawnSync(process.execPath, [path.resolve('scripts/linux/converter-env.mjs'), ent, sai], { encoding: 'utf8' });
    assert.equal(p.status, 0, p.stderr);
    const log = p.stdout + p.stderr;
    for (const valor of [SEGREDO, '192.168.15.12', 'C:\\Yui', 'D:\\Yui-lab', 'ffmpeg', 'Tools', 'outro.exemplo', '127.0.0.1', 'desligado', 'ts.net', '/srv/']) {
      assert.ok(!log.includes(valor), `vazou: ${valor}`);
    }
    assert.match(log, /YUI_API_HOST/);
    assert.match(log, /FFMPEG_PATH/);
    const saida = fs.readFileSync(sai, 'utf8');
    assert.ok(saida.includes(SEGREDO));
    assert.ok(!saida.includes('\r'));
    if (process.platform !== 'win32') assert.equal(fs.statSync(sai).mode & 0o777, 0o600);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('CLI sem argumentos falha com uso', () => {
  const p = spawnSync(process.execPath, [path.resolve('scripts/linux/converter-env.mjs')], { encoding: 'utf8' });
  assert.equal(p.status, 2);
});
