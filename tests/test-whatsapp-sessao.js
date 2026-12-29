// WhatsApp, a sessão do aparelho vinculado (zap/sessao.js), com a biblioteca real só para os tipos: nada conecta. Contatos inventados,
// protetor de mentira e tudo numa pasta temporária. Sem rede, sem WhatsApp e sem IA.
// Execução: node tests/test-whatsapp-sessao.js
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { NOME_DA_SESSAO, NOME_DA_CHAVE_DA_SESSAO, existeSessao, abrirSessao, apagarSessao } from '../src/core/whatsapp/zap/sessao.js';
import { criarChaveiro } from '../src/core/whatsapp/zap/chave.js';
import * as lib from '../zap-lib/index.js';

const { proto, BufferJSON } = lib;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-whatsapp-sessao-'));
let passed = 0;
const failures = [];
const test = async (name, fn) => {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (err) {
    failures.push(name); console.log(`  FALHA ${name}\n        ${String(err?.stack ?? err).split('\n').slice(0, 8).join('\n        ')}`);
  }
};
const section = (t) => console.log(`\n${t}`);

const ANA = '5500900001234@s.whatsapp.net';
const ANA_LID = '999000111222@lid';
const FAMILIA = '5500900001234-1600000000@g.us';
const MARCADO = 'ZEBRA-LILAS-4471';
const CHAVE = crypto.randomBytes(32);

let n = 0;
const novaPasta = () => path.join(tmp, `s${++n}`);
const abertas = [];
function montar({ pasta = novaPasta(), chave = CHAVE } = {}) {
  const s = abrirSessao({ pasta, chave, lib });
  abertas.push(s);
  return { s, pasta };
}
const banco = (pasta) => path.join(pasta, NOME_DA_SESSAO);
function mexer(pasta, fn) {
  const db = new DatabaseSync(banco(pasta));
  try { return fn(db); } finally { db.close(); }
}
const contar = (pasta, tipo) => mexer(pasta, (db) => db.prepare('SELECT COUNT(*) AS n FROM s WHERE tipo = ?').get(tipo).n);
const temCodigo = (code) => (e) => e.code === code && e.message === code;
const enumerar = async (keys, tipo) => {
  const saida = [];
  for await (const id of keys.listIds(tipo)) saida.push(id);
  return saida.sort();
};

/** As formas em que um texto ou bytes poderiam estar escritos no disco. */
function formas(valor) {
  const b = Buffer.from(valor);
  const lista = [b, Buffer.from(b.toString('hex')), Buffer.from(b.toString('hex').toUpperCase())];
  for (let desloc = 0; desloc < 3; desloc += 1) {
    const meio = b.subarray(desloc, desloc + Math.floor((b.length - desloc) / 3) * 3);
    if (meio.length >= 6) lista.push(Buffer.from(meio.toString('base64')), Buffer.from(meio.toString('base64url')));
  }
  return lista;
}
function semVazamento(pasta, proibidos) {
  for (const nome of fs.readdirSync(pasta)) {
    const bytes = fs.readFileSync(path.join(pasta, nome));
    for (const p of proibidos) for (const f of formas(p)) assert.ok(!bytes.includes(f), `apareceu em claro em ${nome}: ${Buffer.from(p).toString('base64')}`);
  }
}

const chaveDoAppState = () => proto.Message.AppStateSyncKeyData.fromObject({
  keyData: crypto.randomBytes(32), fingerprint: { rawId: 7, currentIndex: 2, deviceIndexes: [0, 1] }, timestamp: 1_700_000_000_000,
});
const parear = (s, id = '5500900001234:3@s.whatsapp.net') => {
  s.creds.me = { id, name: 'Ana Exemplo', lid: ANA_LID };
  s.creds.account = proto.ADVSignedDeviceIdentity.fromObject({ details: crypto.randomBytes(20), accountSignature: crypto.randomBytes(64) });
  s.salvar();
};
/** Um valor de cada tipo que a biblioteca guarda, com o id que ela usaria. */
const amostras = () => ({
  'pre-key': { 1: { public: crypto.randomBytes(32), private: crypto.randomBytes(32) } },
  session: { '5500900001234.0': new Uint8Array(crypto.randomBytes(80)) },
  'sender-key': { [`${FAMILIA}::5500900001234::0`]: crypto.randomBytes(60) },
  'sender-key-memory': { [FAMILIA]: { [ANA]: true } },
  'app-state-sync-key': { AAAAACk: chaveDoAppState() },
  'app-state-sync-version': { regular: { version: 3, hash: crypto.randomBytes(128), indexValueMap: { abc: { valueMac: crypto.randomBytes(32) } } } },
  'lid-mapping': { 5500900001234: '999000111222', '999000111222_reverse': '5500900001234' },
  'device-list': { 5500900001234: ['0', '3'] },
  tctoken: { [ANA]: { token: crypto.randomBytes(16), timestamp: '1700000000' } },
  'identity-key': { '5500900001234.0': crypto.randomBytes(33) },
  'message-secret': { [`${ANA}_${ANA}_3EB0ABC`]: { secret: crypto.randomBytes(32), timestampS: 1700000000 } },
});

section('Ida e volta');
await test('sessão nova: nasce com as creds gravadas, sem pareamento e sem número', () => {
  const pasta = novaPasta();
  assert.equal(existeSessao(pasta), false);
  const { s } = montar({ pasta });
  assert.equal(existeSessao(pasta), true);
  assert.equal(contar(pasta, 'creds'), 1, 'gravadas já: uma chave nunca fica sem as creds');
  assert.equal(s.pareada(), false);
  assert.equal(s.final(), null);
  const noise = s.creds.noiseKey.private;
  s.fechar();
  const { s: t } = montar({ pasta });
  assert.ok(Buffer.isBuffer(t.creds.noiseKey.private) && t.creds.noiseKey.private.equals(noise), 'reabrir não cria outras');
});
await test('creds inteiras voltam iguais, pareada e com o final do número', () => {
  const { s, pasta } = montar();
  s.creds.me = { id: ANA }; // o pareamento por código preenche `me` antes de concluir
  assert.equal(s.pareada(), false);
  parear(s);
  s.creds.nextPreKeyId = 31;
  s.creds.processedHistoryMessages.push({ key: { id: 'x' } });
  s.salvar();
  const antes = JSON.stringify(s.creds, BufferJSON.replacer);
  s.fechar();
  const { s: t } = montar({ pasta });
  assert.equal(JSON.stringify(t.creds, BufferJSON.replacer), antes);
  assert.ok(Buffer.isBuffer(t.creds.signedPreKey.keyPair.public) && Buffer.isBuffer(t.creds.signedPreKey.signature));
  assert.ok(proto.ADVSignedDeviceIdentity.encode(t.creds.account).finish().length > 80);
  assert.equal(t.pareada(), true);
  assert.equal(t.final(), '1234');
});
await test('final só sai de número de telefone', () => {
  const { s } = montar();
  for (const [id, final] of [['5500900005678@s.whatsapp.net', '5678'], [ANA_LID, null], [FAMILIA, null], ['ana@s.whatsapp.net', null], ['12@s.whatsapp.net', null], [undefined, null]]) {
    s.creds.me = { id };
    assert.equal(s.final(), final, String(id));
  }
});
await test('cada tipo de chave volta como entrou, inclusive Buffer, Uint8Array e app-state-sync-key', async () => {
  const { s, pasta } = montar();
  const dados = amostras();
  await s.keys.set(dados);
  s.fechar();
  const { s: t } = montar({ pasta });
  for (const [tipo, itens] of Object.entries(dados)) {
    for (const [id, valor] of Object.entries(itens)) {
      const lido = (await t.keys.get(tipo, [id, 'nao-existe']));
      assert.deepEqual(Object.keys(lido), [id], `${tipo}: id ausente é omitido`);
      if (tipo === 'app-state-sync-key') {
        const bytes = (v) => Buffer.from(proto.Message.AppStateSyncKeyData.encode(v).finish()).toString('hex');
        assert.ok(lido[id] instanceof proto.Message.AppStateSyncKeyData, 'volta como mensagem, não como objeto solto');
        assert.equal(bytes(lido[id]), bytes(valor));
        assert.equal(Buffer.from(lido[id].keyData).toString('hex'), Buffer.from(valor.keyData).toString('hex'));
      } else if (valor instanceof Uint8Array) {
        assert.ok(Buffer.isBuffer(lido[id]) && lido[id].equals(Buffer.from(valor)), tipo);
      } else {
        assert.deepEqual(lido[id], valor, tipo);
      }
    }
  }
});
await test('set grava por cima, null apaga, tipo novo é aceito e listIds devolve os ids reais do tipo', async () => {
  const { s } = montar();
  await s.keys.set({ session: { a: Buffer.from('1'), b: Buffer.from('2') }, 'tipo-do-futuro': { z: { x: 1 } }, vazio: undefined });
  await s.keys.set({ session: { a: Buffer.from('3'), b: null, ausente: null } });
  assert.deepEqual(await s.keys.get('session', ['a', 'b']), { a: Buffer.from('3') });
  assert.deepEqual(await s.keys.get('tipo-do-futuro', ['z']), { z: { x: 1 } });
  assert.deepEqual(await s.keys.get('session', []), {});
  assert.deepEqual(await enumerar(s.keys, 'session'), ['a']);
  assert.deepEqual(await enumerar(s.keys, 'pre-key'), []);
});
await test('esquecer mensagens tira só os segredos de mensagem', async () => {
  const { s, pasta } = montar();
  parear(s);
  await s.keys.set(amostras());
  s.esquecerMensagens();
  assert.equal(contar(pasta, 'message-secret'), 0);
  assert.deepEqual(await enumerar(s.keys, 'message-secret'), []);
  assert.equal(contar(pasta, 'session'), 1);
  assert.equal(contar(pasta, 'creds'), 1);
});

await test('a transação da própria biblioteca grava tudo de uma vez nas nossas chaves', async () => {
  const { s, pasta } = montar();
  const mudo = { level: 'silent', child: () => mudo, trace() {}, debug() {}, info() {}, warn() {}, error() {} };
  const keys = lib.addTransactionCapability(s.keys, mudo, { maxCommitRetries: 1, delayBetweenTriesMs: 1 });
  await keys.transaction(async () => {
    await keys.set({ session: { a: Buffer.from('1') }, 'lid-mapping': { 1: '2' } });
    assert.equal(contar(pasta, 'session'), 0, 'ainda só na memória');
  }, 'teste');
  assert.deepEqual(await s.keys.get('session', ['a']), { a: Buffer.from('1') });
  assert.deepEqual(await s.keys.get('lid-mapping', ['1']), { 1: '2' });
});

section('O disco');
await test('número, jid, nome e chaves não aparecem nos bytes, nem depois de apagar', async () => {
  const { s, pasta } = montar();
  parear(s);
  const dados = amostras();
  dados['sender-key-memory'][MARCADO] = { [MARCADO]: true };
  await s.keys.set(dados);
  const proibidos = [MARCADO, 'Ana Exemplo', '5500900001234', '999000111222', 's.whatsapp.net', '1600000000', '3EB0ABC', 'app-state-sync-key-data',
    s.creds.noiseKey.private, s.creds.signedIdentityKey.private, s.creds.advSecretKey, dados['pre-key'][1].private,
    Buffer.from(dados['app-state-sync-key'].AAAAACk.keyData), dados['message-secret'][`${ANA}_${ANA}_3EB0ABC`].secret];
  semVazamento(pasta, proibidos);
  await s.keys.set({ session: { '5500900001234.0': null } });
  s.fechar();
  semVazamento(pasta, proibidos);
});
await test('cada gravação tem o seu IV', async () => {
  const { s, pasta } = montar();
  const ivs = () => mexer(pasta, (db) => db.prepare("SELECT dados FROM s WHERE tipo = 'session'").all().map((l) => Buffer.from(l.dados).subarray(0, 12).toString('hex')));
  await s.keys.set({ session: { a: Buffer.from('1') } });
  const [um] = ivs();
  await s.keys.set({ session: { a: Buffer.from('1') } });
  assert.notEqual(ivs()[0], um);
});

section('Falha fechada');
const comPar = async () => {
  const { s, pasta } = montar();
  parear(s);
  await s.keys.set({ session: { a: Buffer.from('1'), b: Buffer.from('2') } });
  s.fechar();
  return pasta;
};
const recusa = (pasta, code = 'SESSAO_ILEGIVEL', chave = CHAVE) => {
  const antes = fs.readFileSync(banco(pasta));
  assert.throws(() => abrirSessao({ pasta, chave, lib }), temCodigo(code));
  assert.deepEqual(fs.readFileSync(banco(pasta)), antes, 'nada foi gravado por cima');
};
await test('chave errada não cria sessão nova; chave de outro tamanho é erro de quem chamou', async () => {
  const pasta = await comPar();
  recusa(pasta, 'SESSAO_ILEGIVEL', crypto.randomBytes(32));
  for (const chave of [Buffer.alloc(16), 'x'.repeat(32), undefined]) assert.throws(() => abrirSessao({ pasta, chave, lib }), temCodigo('SESSAO_INDISPONIVEL'));
  assert.equal(montar({ pasta }).s.pareada(), true);
});
await test('chave errada numa sessão que só tem as creds também não cria outra', () => {
  const { s, pasta } = montar();
  s.fechar();
  recusa(pasta, 'SESSAO_ILEGIVEL', crypto.randomBytes(32));
});
await test('creds adulteradas, ausentes ou de tipo torto: ilegível, sem creds novas', async () => {
  for (const sql of [
    "UPDATE s SET dados = zeroblob(80) WHERE tipo = 'creds'",
    "UPDATE s SET dados = x'00' WHERE tipo = 'creds'",
    "UPDATE s SET dados = (SELECT dados FROM s WHERE tipo = 'session' LIMIT 1) WHERE tipo = 'creds'",
    "DELETE FROM s WHERE tipo = 'creds'",
    'DROP TABLE s; CREATE TABLE s (outra)',
  ]) {
    const pasta = await comPar();
    mexer(pasta, (db) => db.exec(sql));
    recusa(pasta);
  }
});
await test('arquivo que não é banco é ilegível e fica como está', async () => {
  const pasta = novaPasta();
  fs.mkdirSync(pasta);
  fs.writeFileSync(banco(pasta), `lixo ${MARCADO} `.repeat(500));
  recusa(pasta);
});
await test('linhas trocadas de lugar não abrem, nem no get nem no listIds', async () => {
  const pasta = await comPar();
  mexer(pasta, (db) => {
    const [a, b] = db.prepare("SELECT rowid AS r, dados FROM s WHERE tipo = 'session' ORDER BY rowid").all();
    db.prepare('UPDATE s SET dados = ? WHERE rowid = ?').run(b.dados, a.r);
  });
  const { s } = montar({ pasta });
  const erros = [];
  for (const id of ['a', 'b']) await s.keys.get('session', [id]).catch((e) => erros.push(e));
  assert.equal(erros.length, 1);
  assert.ok(temCodigo('SESSAO_ILEGIVEL')(erros[0]));
  await assert.rejects(enumerar(s.keys, 'session'), temCodigo('SESSAO_ILEGIVEL'));
});
await test('banco ocupado é indisponível (passa sozinho), não ilegível', async () => {
  const pasta = await comPar();
  const outro = new DatabaseSync(banco(pasta));
  outro.exec('BEGIN EXCLUSIVE');
  try {
    assert.throws(() => abrirSessao({ pasta, chave: CHAVE, lib }), temCodigo('SESSAO_INDISPONIVEL'));
  } finally { outro.exec('ROLLBACK'); outro.close(); }
  assert.equal(montar({ pasta }).s.pareada(), true);
});
await test('erro no meio de um set desfaz o lote inteiro e só leva o código', async () => {
  const pasta = await comPar();
  const { s } = montar({ pasta });
  const torto = { toJSON() { throw new Error(`${MARCADO} ${ANA}`); } };
  await assert.rejects(s.keys.set({ session: { a: Buffer.from('novo'), b: null }, 'pre-key': { 9: torto } }), temCodigo('SESSAO_INDISPONIVEL'));
  assert.deepEqual(await s.keys.get('session', ['a', 'b']), { a: Buffer.from('1'), b: Buffer.from('2') });
});
await test('o programa que morre no meio da transação deixa a sessão como estava', async () => {
  const pasta = await comPar();
  const script = `
    import * as lib from ${JSON.stringify(pathToFileURL(path.resolve(import.meta.dirname, '../zap-lib/index.js')).href)};
    import { abrirSessao } from ${JSON.stringify(pathToFileURL(path.resolve(import.meta.dirname, '../src/core/whatsapp/zap/sessao.js')).href)};
    const s = abrirSessao({ pasta: ${JSON.stringify(pasta)}, chave: Buffer.from('${CHAVE.toString('hex')}', 'hex'), lib });
    const itens = Object.fromEntries(Array.from({ length: 300 }, (_, i) => ['n' + i, Buffer.alloc(8000, 1)]));
    await s.keys.set({ session: { a: Buffer.from('novo'), b: null, ...itens, fim: { toJSON() { process.exit(7); } } } });
  `;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', windowsHide: true, timeout: 60_000 });
  assert.equal(r.status, 7, r.stderr);
  assert.ok(fs.statSync(`${banco(pasta)}-journal`).size > 0, 'morreu com a transação aberta');
  const { s } = montar({ pasta });
  assert.deepEqual(await s.keys.get('session', ['a', 'b', 'n0']), { a: Buffer.from('1'), b: Buffer.from('2') });
  assert.equal(contar(pasta, 'session'), 2);
});

section('Fechar e apagar');
await test('o segredo apagado não fica nas páginas livres do arquivo', async () => {
  const { s, pasta } = montar();
  parear(s);
  await s.keys.set({ 'message-secret': Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`${ANA}_${i}`, { secret: crypto.randomBytes(32) }])) });
  const blobs = mexer(pasta, (db) => db.prepare("SELECT dados FROM s WHERE tipo = 'message-secret'").all().map((l) => Buffer.from(l.dados)));
  const noArquivo = () => blobs.filter((b) => fs.readFileSync(banco(pasta)).includes(b.subarray(0, 40))).length;
  assert.equal(noArquivo(), 8);
  s.esquecerMensagens();
  assert.equal(noArquivo(), 0);
});
await test('depois de fechar, set e salvar não gravam nem lançam e get devolve vazio', async () => {
  const pasta = await comPar();
  const { s } = montar({ pasta });
  s.fechar();
  s.fechar();
  const antes = fs.readFileSync(banco(pasta));
  await s.keys.set({ session: { a: null, c: Buffer.from('3') } });
  s.creds.me = { id: 'outro' };
  s.salvar();
  s.esquecerMensagens();
  assert.deepEqual(await s.keys.get('session', ['a']), {});
  assert.deepEqual(await enumerar(s.keys, 'session'), []);
  assert.deepEqual(fs.readFileSync(banco(pasta)), antes);
});
await test('apagar tira a chave e o banco (com o diário) e mais nada', async () => {
  const pasta = await comPar();
  const chaveiro = criarChaveiro({ arquivo: path.join(pasta, NOME_DA_CHAVE_DA_SESSAO), restringir: () => {}, protetor: { rotulo: 'falso', proteger: async (b) => Buffer.from(b), abrir: async (b) => Buffer.from(b) } });
  await chaveiro.criar();
  for (const nome of [`${NOME_DA_SESSAO}-journal`, 'guarda.db', 'guarda.chave', 'ligacao.json']) fs.writeFileSync(path.join(pasta, nome), 'x');
  apagarSessao({ pasta, chaveiro });
  assert.deepEqual(fs.readdirSync(pasta).sort(), ['guarda.chave', 'guarda.db', 'ligacao.json']);
  assert.equal(existeSessao(pasta), false);
  apagarSessao({ pasta, chaveiro });
  apagarSessao({ pasta: path.join(tmp, 'nao-existe'), chaveiro: { apagar: () => {} } });
});
await test('falha ao apagar vira SESSAO_APAGAR, sem caminho nem mensagem', async () => {
  const pasta = await comPar();
  assert.throws(() => apagarSessao({ pasta, chaveiro: { apagar: () => { throw new Error(pasta); } } }), temCodigo('SESSAO_APAGAR'));
  const presa = novaPasta();
  fs.mkdirSync(path.join(presa, NOME_DA_SESSAO), { recursive: true });
  assert.throws(() => apagarSessao({ pasta: presa, chaveiro: { apagar: () => {} } }), temCodigo('SESSAO_APAGAR'));
});

for (const s of abertas) s.fechar();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} testes ok, ${failures.length} falhas`);
process.exitCode = failures.length ? 1 : 0;
