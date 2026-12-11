// Lembretes e listas no backup cifrado: ida e volta, arquivo ruim não derruba o resto, planos incluídos, avisos/monitores de fora. Sem rede.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-backup-usuario-'));
process.env.TEMP = process.env.TMP = process.env.TMPDIR = root;
const { createMemoryBackup, restoreMemoryBackup, verifyMemoryBackup } = await import('../src/core/memory/backup.js');
const { configureAlerts } = await import('../src/core/alerts.js');
const { sourcesFingerprint } = await import('../scripts/backup-offsite.mjs');
const { createReminderStore } = await import('../src/reminders/store.js');
configureAlerts?.({ send: async () => {} });

const dbDir = path.join(root, 'database');
fs.mkdirSync(path.join(dbDir, 'listas'), { recursive: true });
const put = (rel, text) => fs.writeFileSync(path.join(dbDir, rel), text);
const key = crypto.randomBytes(32);
let n = 0;
const fazer = () => createMemoryBackup({ dbDir, backupDir: path.join(root, `b${++n}`), key });
const voltar = async (res) => { const to = path.join(root, `r${n}`); await restoreMemoryBackup({ backupFolder: res.folder, targetDir: to, key }); return to; };
const impressao = () => sourcesFingerprint({ dbDir, dataDir: path.join(root, 'data') });

put('memory-personal.db', 'banco');
const antigo = await fazer(); // sem lembretes nem listas: o formato de antes
const impressaoSem = impressao();
put('lembretes.json', '{"nextId":2,"items":[]}');
put('listas/123456789.json', '{"lists":{}}');
put('listas/123456789.json.corrompido-1', 'x');
put('planos.json', '{"versao":1,"planos":[]}');
for (const f of ['avisos-fila.json', 'monitores.json']) put(f, '{}');
assert.notEqual(impressao(), impressaoSem, 'o envio externo percebe a mudança');

const res = await fazer();
assert.deepEqual(res.manifest.files.map((f) => f.name), ['memory-personal.db', 'lembretes.json', 'planos.json', 'listas__123456789.json']);
verifyMemoryBackup({ backupFolder: res.folder, key });
const to = await voltar(res);
for (const rel of ['lembretes.json', 'planos.json', 'listas/123456789.json']) assert.equal(fs.readFileSync(path.join(to, rel), 'utf8'), fs.readFileSync(path.join(dbDir, rel), 'utf8'));

// JSON quebrado e pasta no lugar do arquivo: ficam de fora, o resto vai.
put('lembretes.json', '{quebrado');
fs.mkdirSync(path.join(dbDir, 'listas', '987654321.json'));
const parcial = await fazer();
assert.deepEqual(parcial.skipped.map((s) => s.name).sort(), ['lembretes.json', 'listas__987654321.json']);
assert.deepEqual(parcial.manifest.files.map((f) => f.name), ['memory-personal.db', 'planos.json', 'listas__123456789.json']);
impressao();

const velho = await voltar(antigo);
assert.deepEqual(fs.readdirSync(velho), ['memory-personal.db'], 'backup antigo continua restaurando');

// Vencido na restauração não volta a ser avisado: o único sai, o que repete avança, e os originais ficam guardados.
fs.rmSync(path.join(dbDir, 'listas', '987654321.json'), { recursive: true });
const item = (id, at, repeat = null) => ({ id, text: `t${id}`, at, repeat, tries: 0 });
put('lembretes.json', JSON.stringify({ nextId: 4, items: [item(1, '2020-01-01T12:00:00.000Z'), item(2, '2020-01-01T12:00:00.000Z', { kind: 'daily', hour: 9, minute: 0 }), item(3, '2099-01-01T12:00:00.000Z')] }));
const comVencidos = await fazer();
const alvo = path.join(root, 'restaurado-vencidos');
const r = await restoreMemoryBackup({ backupFolder: comVencidos.folder, targetDir: alvo, key });
const store = createReminderStore({ file: path.join(alvo, 'lembretes.json') });
assert.deepEqual(store.list().map((x) => x.id).sort(), [2, 3]);
assert.deepEqual(store.due(), [], 'nada sai sozinho ao subir');
assert.deepEqual(r.vencidos.ids, [1, 2]);
assert.equal(JSON.parse(fs.readFileSync(r.vencidos.arquivo, 'utf8')).items.length, 2);

// BACKUP COMPLETO + RESTAURAÇÃO NUMA PASTA LIMPA: tudo o que a lista promete vai, volta igual e ABRE de verdade
// (as conversas e os aparelhos do Yui Desktop e o tarefas.db inclusive, este com a Yui de pé: linhas ainda só no -wal).
const { MEMORY_DATABASES, EXTRA_DATABASES, DATA_FILES } = await import('../src/core/memory/backup.js');
const { SCHEMA } = await import('../src/core/tarefas/store.js');
const { criarConversas } = await import('../src/core/desktop/conversas.js');
const { criarAparelhos } = await import('../src/core/desktop/aparelhos.js');
const { DatabaseSync } = await import('node:sqlite');
const cheio = path.join(root, 'cheio');
const dados = path.join(root, 'cheio-data');
fs.mkdirSync(path.join(cheio, 'listas'), { recursive: true });
fs.mkdirSync(dados);
const bancos = [...MEMORY_DATABASES, ...EXTRA_DATABASES];
const abertos = bancos.map((nome) => {
  const db = new DatabaseSync(path.join(cheio, nome));
  db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;');
  db.exec(nome === 'tarefas.db' ? SCHEMA : 'CREATE TABLE itens (id INTEGER PRIMARY KEY, nome TEXT)');
  if (nome === 'tarefas.db') db.exec("INSERT INTO objetivos (titulo, dono, estado, criado_em, atualizado_em) VALUES ('objetivo de teste', '111', 'proposta', 1, 1)");
  else db.prepare('INSERT INTO itens (nome) VALUES (?)').run(`linha de ${nome}`);
  return db;
});
assert.ok(fs.statSync(path.join(cheio, 'tarefas.db-wal')).size > 0, 'o banco está mesmo em uso, com escrita no -wal');
for (const nome of DATA_FILES) fs.writeFileSync(path.join(dados, nome), JSON.stringify({ de: nome }));
fs.writeFileSync(path.join(cheio, 'lembretes.json'), JSON.stringify({ nextId: 2, items: [item(1, '2099-01-01T12:00:00.000Z')] }));
fs.writeFileSync(path.join(cheio, 'planos.json'), '{"versao":1,"planos":[]}');
fs.writeFileSync(path.join(cheio, 'listas', '123456789.json'), '{"lists":{"mercado":["café"]}}');
const idConversa = '0123456789ab';
criarConversas({ pasta: path.join(cheio, 'desktop-conversas') }).anexarTurno(idConversa, { fala: 'pergunta de teste', resposta: 'resposta de teste' });
fs.writeFileSync(path.join(cheio, 'desktop-conversas', `${idConversa}.json.99.abcd.tmp`), 'gravação no meio');
const token = `ydk_a_${crypto.randomBytes(32).toString('base64url')}`;
const agora = Date.now();
fs.writeFileSync(path.join(cheio, 'desktop-aparelhos.json'), JSON.stringify({
  aparelhos: { abcd1234: { id: 'abcd1234', nome: 'PC de teste', plataforma: 'windows', userId: '111', criadoEm: agora, ultimoUsoEm: agora, revogadoEm: null } },
  acessos: { [crypto.createHash('sha256').update(token).digest('hex')]: { aparelhoId: 'abcd1234', expiraEm: agora + 900_000, usado: true } },
  renovacoes: {},
}));
// protectDir falso: a permissão da cópia em claro (icacls, um programa de fora) é do test:backupwal; aqui os dados são de mentira.
const completo = await createMemoryBackup({ dbDir: cheio, dataDir: dados, backupDir: path.join(root, 'b-cheio'), key, snapshotOptions: { protectDir: () => {} } });
assert.deepEqual(completo.skipped, []);
const prometidos = [...bancos, ...DATA_FILES, 'lembretes.json', 'planos.json', 'desktop-aparelhos.json', 'listas__123456789.json', `desktop-conversas__${idConversa}.json`];
assert.deepEqual(completo.manifest.files.map((f) => f.name).sort(), [...prometidos].sort(), 'nada a menos e nada a mais (o .tmp da conversa fica de fora)');
for (const f of fs.readdirSync(completo.folder)) assert.ok(!fs.readFileSync(path.join(completo.folder, f)).includes('resposta de teste'), 'nada em claro no lote');
const limpa = path.join(root, 'pasta-limpa');
await restoreMemoryBackup({ backupFolder: completo.folder, targetDir: limpa, key });
assert.deepEqual(fs.readdirSync(limpa).sort(), [...bancos, ...DATA_FILES, 'lembretes.json', 'planos.json', 'desktop-aparelhos.json', 'desktop-conversas', 'listas'].sort());
for (const nome of bancos) {
  const db = new DatabaseSync(path.join(limpa, nome), { readOnly: true });
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok', nome);
  if (nome === 'tarefas.db') assert.equal(db.prepare('SELECT titulo FROM objetivos').get().titulo, 'objetivo de teste', 'o que estava só no -wal também voltou');
  else assert.equal(db.prepare('SELECT nome FROM itens').get().nome, `linha de ${nome}`);
  db.close();
}
for (const nome of DATA_FILES) assert.deepEqual(JSON.parse(fs.readFileSync(path.join(limpa, nome), 'utf8')), { de: nome });
for (const rel of ['lembretes.json', 'planos.json', 'listas/123456789.json', 'desktop-aparelhos.json', `desktop-conversas/${idConversa}.json`]) assert.ok(fs.readFileSync(path.join(limpa, rel)).equals(fs.readFileSync(path.join(cheio, rel))), rel);
const conversa = criarConversas({ pasta: path.join(limpa, 'desktop-conversas') }).obter(idConversa);
assert.deepEqual(conversa.mensagens.map((m) => m.content), ['pergunta de teste', 'resposta de teste'], 'a conversa do Desktop abre na pasta restaurada');
const aparelhos = criarAparelhos({ arquivo: path.join(limpa, 'desktop-aparelhos.json'), dono: () => '111', avisar: async () => {} });
assert.equal(aparelhos.autenticarAparelho({ headers: { authorization: `Bearer ${token}` } }).ok, true, 'o aparelho pareado continua entrando, sem parear de novo');
for (const db of abertos) db.close();

// Nome de pasta que não é da lista nunca vira caminho na restauração.
const { userDataSources } = await import('../src/core/memory/backup.js');
fs.writeFileSync(path.join(cheio, 'desktop-conversas', 'NAO-E-ID.json'), '{}');
assert.ok(!userDataSources(cheio).files.some((f) => f.name.includes('NAO-E-ID')));

// A reserva (neon-reserva-fria.ps1) põe no src\data só os ajustes; lembretes, listas e conversas voltam para database.
const ps1 = fs.readFileSync(new URL('../scripts/neon-reserva-fria.ps1', import.meta.url), 'utf8');
assert.deepEqual([.../^\$ajustes = (.+)$/m.exec(ps1)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]), DATA_FILES, 'a lista do script é a do backup');
assert.match(ps1, /foreach \(\$f in Get-ChildItem \$tmp\) \{/, 'as pastas (listas, conversas) também são levadas');

// UM BANCO SUMIU (M24): o backup sai com o resto, mas diz o que falta, e o último lote que tem o arquivo nunca é apagado.
{
  const { arquivosQueSumiram, descreverFaltas } = await import('../src/core/memory/backup.js');
  const dir = path.join(root, 'sumico');
  const dbs = path.join(dir, 'db');
  const data = path.join(dir, 'data');
  const lotes = path.join(dir, 'b');
  for (const d of [path.join(dbs, 'listas'), data]) fs.mkdirSync(d, { recursive: true });
  const gravar = (nome, t = nome) => fs.writeFileSync(path.join(nome.endsWith('.db') || nome.includes('/') ? dbs : data, nome), t);
  const rodar = async () => { const r = await createMemoryBackup({ dbDir: dbs, dataDir: data, backupDir: lotes, key, maxKeep: 2 }); await new Promise((ok) => setTimeout(ok, 5)); return r; };
  for (const n of ['memory-personal.db', 'core.db']) gravar(n);
  for (const n of ['bans.json', 'channel_settings.json']) gravar(n, '{}');
  gravar('listas/123456789.json', '{}');
  const primeiro = await rodar();
  assert.deepEqual(primeiro.sumiram, [], 'o que nunca existiu (os outros bancos e ajustes) não é falta');
  assert.equal(descreverFaltas(primeiro), '');
  for (const f of [path.join(dbs, 'core.db'), path.join(data, 'channel_settings.json'), path.join(dbs, 'listas', '123456789.json')]) fs.rmSync(f);
  const segundo = await rodar();
  assert.deepEqual(segundo.sumiram, ['core.db', 'channel_settings.json'], 'a lista que a pessoa apagou não é falta');
  assert.equal(descreverFaltas(segundo), 'sumiu core.db, channel_settings.json');
  assert.deepEqual(segundo.manifest.files.map((f) => f.name), ['memory-personal.db', 'bans.json'], 'o resto vai mesmo assim');
  for (let i = 0; i < 4; i++) assert.deepEqual((await rodar()).sumiram, ['core.db', 'channel_settings.json'], 'continua avisando');
  const guardados = fs.readdirSync(lotes).sort();
  assert.equal(guardados.length, 3, 'os 2 da rotação e o último que tem o que sumiu');
  assert.equal(guardados[0], path.basename(primeiro.folder));
  for (const n of ['core.db']) gravar(n);
  gravar('channel_settings.json', '{}');
  assert.deepEqual((await rodar()).sumiram, [], 'voltou: nada falta');
  assert.equal(fs.readdirSync(lotes).length, 2, 'e a rotação volta ao normal');
  assert.deepEqual(arquivosQueSumiram({ dbDir: dbs, dataDir: data, backupDir: path.join(dir, 'nao-existe') }), []);
  assert.equal(descreverFaltas({ sumiram: ['a.db'], skipped: [{ name: 'lembretes.json', error: 'SyntaxError' }] }), 'sumiu a.db; não deu para ler lembretes.json (SyntaxError)');
}

fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
console.log('7 testes OK');
