// O cofre do painel no backup cifrado (YUI_BACKUP_COFRE): desligado não muda nada; ligado entra como cofre.json.enc, sem texto em claro, e volta pelo cofre (simulação primeiro). Só dublês e pastas temporárias.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-backup-cofre-'));
process.env.TEMP = process.env.TMP = process.env.TMPDIR = root;
delete process.env.YUI_BACKUP_COFRE;
const B = await import('../src/core/memory/backup.js');
const P = await import('../src/core/painelConfig.js');
const { configureAlerts } = await import('../src/core/alerts.js');
configureAlerts?.({ send: async () => {} });

// O que sai no log e no terminal fica registrado para a prova de "nenhum valor aparece".
let saida = '';
for (const s of [process.stdout, process.stderr]) { const w = s.write.bind(s); s.write = (c, ...r) => { saida += String(c); return w(c, ...r); }; }

const ISCA = 'ISCA-valor-secreto-9f8e7d6c5b4a';
const ISCA2 = 'ISCA-outro-segredo-1a2b3c4d5e6f';
const dbDir = path.join(root, 'database');
fs.mkdirSync(dbDir, { recursive: true });
fs.writeFileSync(path.join(dbDir, 'memory-personal.db'), 'banco');
const key = crypto.randomBytes(32);
let n = 0;
const estadoFalso = { valores: { BRAVE_API_KEY: ISCA, YUI_FUSO: 'America/Cuiaba' }, alteradoEm: { BRAVE_API_KEY: '2026-12-01T00:00:00.000Z' }, versoes: { BRAVE_API_KEY: 3 } };
const cofreFalso = (situacao = 'ok', estado = estadoFalso) => ({ ler: () => ({ estado, situacao }) });
const fazer = (extra = {}) => B.createMemoryBackup({ dbDir, backupDir: path.join(root, `b${++n}`), key, ...extra });
const todosOsBytes = (dir) => fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f).toString('latin1')).join('\n');

// 1. Desligado (padrão): o backup é o de sempre, sem cofre e sem nem ler o cofre.
{
  let leu = 0;
  const r = await fazer({ cofre: { ler: () => { leu++; return { estado: estadoFalso, situacao: 'ok' }; } } });
  assert.deepEqual(r.manifest.files.map((f) => f.name), ['memory-personal.db']);
  assert.equal(leu, 0, 'desligado nem abre o cofre');
  assert.equal(r.cofre.ativo, false);
  assert.equal(B.impressaoDoCofre({ cofre: cofreFalso() }), '');
  process.env.YUI_BACKUP_COFRE = 'qualquer-coisa';
  assert.equal(B.cofreAtivo(), false, 'só "ativo" liga');
  process.env.YUI_BACKUP_COFRE = ' ATIVO ';
  assert.equal(B.cofreAtivo(), true);
  delete process.env.YUI_BACKUP_COFRE;
}

// 2. Ligado: cofre.json.enc no lote, decifra com a chave para as mesmas entradas, nada em claro no lote nem no log.
let lote;
{
  const r = await fazer({ cofreAtivo: true, cofre: cofreFalso() });
  lote = r.folder;
  assert.deepEqual(r.manifest.files.map((f) => f.name), ['memory-personal.db', 'cofre.json']);
  assert.deepEqual(r.cofre, { ativo: true, incluido: true, chaves: 2 });
  assert.ok(fs.existsSync(path.join(lote, 'cofre.json.enc')));
  const aberto = JSON.parse(B.decryptBackupBuffer(fs.readFileSync(path.join(lote, 'cofre.json.enc')), key).data.toString('utf8'));
  assert.deepEqual(aberto.valores, estadoFalso.valores);
  assert.equal(aberto.versoes, undefined, 'as versões não vão');
  B.verifyMemoryBackup({ backupFolder: lote, key });
  assert.ok(!todosOsBytes(path.dirname(lote)).includes(ISCA), 'nenhum valor em claro na pasta de backups');
  assert.ok(!todosOsBytes(path.dirname(lote)).includes('America/Cuiaba'));
  assert.ok(!saida.includes(ISCA), 'nenhum valor no log');
  assert.notEqual(B.impressaoDoCofre({ cofreAtivo: true, cofre: cofreFalso() }), B.impressaoDoCofre({ cofreAtivo: true, cofre: cofreFalso('ok', { valores: { YUI_FUSO: 'x' } }) }));
}

// 3. A restauração comum NUNCA grava o cofre em claro no destino.
{
  const to = path.join(root, 'r-comum');
  const res = await B.restoreMemoryBackup({ backupFolder: lote, targetDir: to, key });
  assert.deepEqual(res.restored.map((x) => x.name), ['memory-personal.db']);
  assert.deepEqual(fs.readdirSync(to), ['memory-personal.db']);
}

// 4. Restauração do cofre: simulação (só nomes), depois --aplicar pelo cofre.
{
  const gravados = {};
  const falso = { ler: () => ({ estado: { valores: { YUI_FUSO: 'America/Cuiaba' } }, situacao: 'ok' }), definir: (k, v) => { gravados[k] = v; } };
  const seco = B.restaurarCofreDoBackup({ backupFolder: lote, key, cofre: falso });
  assert.equal(seco.aplicar, false);
  assert.deepEqual(seco.chaves, [{ chave: 'BRAVE_API_KEY', situacao: 'nova' }, { chave: 'YUI_FUSO', situacao: 'igual' }]);
  assert.deepEqual(gravados, {}, 'a simulação não grava');
  assert.ok(!JSON.stringify(seco).includes(ISCA), 'o resultado só tem nomes');
  const real = B.restaurarCofreDoBackup({ backupFolder: lote, key, aplicar: true, cofre: falso });
  assert.deepEqual(gravados, { BRAVE_API_KEY: ISCA }, 'grava só o que falta ou difere');
  assert.deepEqual(real.gravadas, ['BRAVE_API_KEY']);
  assert.ok(!saida.includes(ISCA), 'nem o log da restauração leva o valor');
  assert.throws(() => B.restaurarCofreDoBackup({ backupFolder: lote, key: crypto.randomBytes(32) }), /manifesto|decifrad/i, 'chave errada não abre');
  const semCofre = (await fazer()).folder;
  assert.throws(() => B.restaurarCofreDoBackup({ backupFolder: semCofre, key }), /não tem o cofre/);
  assert.throws(() => B.restaurarCofreDoBackup({ backupFolder: lote, key, aplicar: true, cofre: { ler: () => ({ estado: { valores: {} }, situacao: 'ilegivel' }) } }), /não abre/);
  const recusa = B.restaurarCofreDoBackup({ backupFolder: lote, key, aplicar: true, cofre: { ler: () => ({ estado: { valores: {} }, situacao: 'ausente' }), definir: () => { const e = new Error(ISCA); e.status = 404; throw e; } } });
  assert.equal(recusa.recusadas.length, 2);
  assert.equal(recusa.recusadas[0].motivo, '404');
  assert.ok(!JSON.stringify(recusa).includes(ISCA) && !saida.includes(ISCA), 'a mensagem do erro não vaza');
}

// 5. Ida e volta pelo cofre de verdade (arquivo temporário, protetor de teste): o valor volta e fica protegido.
{
  const arq = path.join(root, 'cofre-real', 'painel-config.json');
  const novo = path.join(root, 'cofre-novo', 'painel-config.json');
  process.env.YUI_PAINEL_CONFIG_FILE = arq;
  process.env.YUI_PAINEL_CONFIG_DPAPI = 'true';
  P.usarProtetorParaTeste({ rotulo: 'teste', proteger: (s) => Buffer.from(s, 'utf8').toString('base64'), abrir: (s) => Buffer.from(s, 'base64').toString('utf8') });
  P.definir('TAVILY_API_KEY', ISCA2, { ...process.env });
  P.definir('YUI_FUSO', 'America/Cuiaba', { ...process.env });
  const r = await fazer({ cofreAtivo: true }); // o cofre de verdade, sem dublê
  assert.deepEqual(r.cofre, { ativo: true, incluido: true, chaves: 2 });
  assert.ok(!todosOsBytes(path.dirname(r.folder)).includes(ISCA2));
  // "máquina nova": outro arquivo de cofre, vazio
  process.env.YUI_PAINEL_CONFIG_FILE = novo;
  assert.equal(P.lerCofre().situacao, 'ausente');
  const seco = B.restaurarCofreDoBackup({ backupFolder: r.folder, key });
  assert.equal(seco.chaves.length, 2);
  assert.equal(P.lerCofre().situacao, 'ausente', 'a simulação não criou o cofre');
  B.restaurarCofreDoBackup({ backupFolder: r.folder, key, aplicar: true });
  assert.equal(P.lerCofre().estado.valores.TAVILY_API_KEY, ISCA2);
  assert.ok(!fs.readFileSync(novo, 'utf8').includes(ISCA2), 'no disco do cofre novo o valor está protegido');
  // cofre ilegível: o backup sai, sem o cofre, e avisa
  process.env.YUI_PAINEL_CONFIG_FILE = path.join(root, 'quebrado.json');
  fs.writeFileSync(process.env.YUI_PAINEL_CONFIG_FILE, '{ não é json');
  const q = await fazer({ cofreAtivo: true });
  assert.equal(q.cofre.incluido, false);
  assert.deepEqual(q.skipped.map((s) => s.name), ['cofre.json']);
  assert.match(B.descreverFaltas(q), /cofre\.json/);
  assert.deepEqual(q.manifest.files.map((f) => f.name), ['memory-personal.db']);
  delete process.env.YUI_PAINEL_CONFIG_FILE;
  delete process.env.YUI_PAINEL_CONFIG_DPAPI;
  P.usarProtetorParaTeste(null);
}

// 6. Sem chave: o backup todo não é feito e nada vai em claro (o cofre nunca é gravado sem cifra).
{
  const antes = process.env.YUI_BACKUP_KEY; const antesF = process.env.YUI_BACKUP_KEY_FILE;
  delete process.env.YUI_BACKUP_KEY; delete process.env.YUI_BACKUP_KEY_FILE;
  const dir = path.join(root, 'sem-chave');
  await assert.rejects(B.createMemoryBackup({ dbDir, backupDir: dir, cofreAtivo: true, cofre: cofreFalso() }), /Chave de backup/);
  assert.ok(!fs.existsSync(dir) || !todosOsBytes(dir).includes(ISCA));
  if (antes !== undefined) process.env.YUI_BACKUP_KEY = antes;
  if (antesF !== undefined) process.env.YUI_BACKUP_KEY_FILE = antesF;
}

// 7. A proteção "o backup disse OK mas faltou algo" (M24) conhece o cofre: ele já esteve num lote e agora não abre ou sumiu.
{
  const dir = path.join(root, 'sumico');
  const rodar = (extra) => B.createMemoryBackup({ dbDir, backupDir: dir, key, cofreAtivo: true, maxKeep: 2, ...extra });
  const a = await rodar({ cofre: cofreFalso() });
  assert.deepEqual(a.sumiram, []);
  await new Promise((ok) => setTimeout(ok, 5));
  const b = await rodar({ cofre: cofreFalso('ausente', { valores: {} }) });
  assert.deepEqual(b.sumiram, ['cofre.json'], 'o cofre sumiu');
  assert.equal(B.descreverFaltas(b), 'sumiu cofre.json');
  assert.deepEqual(B.arquivosQueSumiram({ dbDir, backupDir: dir, cofreAtivo: false }), [], 'desligado, o cofre não conta');
  for (let i = 0; i < 3; i++) { await new Promise((ok) => setTimeout(ok, 5)); await rodar({ cofre: cofreFalso('ilegivel', { valores: {} }) }); }
  assert.ok(fs.existsSync(a.folder), 'o último lote que tem o cofre nunca é apagado pela rotação');
}

fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
console.log('7 testes OK');
