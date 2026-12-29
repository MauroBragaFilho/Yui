/**
 * A sessão do aparelho vinculado (creds e chaves do protocolo), cifrada em AES-256-GCM, com chave própria: apagar as mensagens não
 * derruba o pareamento. Os ids levam número e JID, então viram HMAC e voltam cifrados junto do valor. Os erros levam só um código.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { transacao } from './guarda.js';

export const NOME_DA_SESSAO = 'sessao.db';
export const NOME_DA_CHAVE_DA_SESSAO = 'sessao.chave';

const erro = (code) => Object.assign(new Error(code), { code });
// 1 = SQL que não casa com as tabelas, 11 = corrompido, 26 = não é banco: não passa sozinho
const ESTRAGADO = new Set([1, 11, 26]);

export const existeSessao = (pasta) => fs.existsSync(path.join(pasta, NOME_DA_SESSAO));

/** Nada do que o sqlite ou a biblioteca disser sai daqui. */
function seguro(fn) {
  try { return fn(); } catch (err) {
    if (err?.code === 'SESSAO_ILEGIVEL') throw err;
    throw erro(ESTRAGADO.has(Number(err?.errcode) & 0xff) ? 'SESSAO_ILEGIVEL' : 'SESSAO_INDISPONIVEL');
  }
}

export function abrirSessao({ pasta, chave, lib }) {
  if (!Buffer.isBuffer(chave) || chave.length !== 32) throw erro('SESSAO_INDISPONIVEL');
  const derivar = (uso) => Buffer.from(crypto.hkdfSync('sha256', chave, Buffer.alloc(0), `yui-zap-sessao-${uso}`, 32));
  const paraCifrar = derivar('cifra');
  const paraIndice = derivar('indice');

  // a linha das creds tem referência FIXA: com a chave errada ela é achada e não abre, em vez de "não existir" e nascer outra sessão
  const referencia = (tipo, id) => (tipo === 'creds' ? Buffer.alloc(0) : crypto.createHmac('sha256', paraIndice).update(`${tipo}\0${id}`).digest());
  const aad = (tipo, ref) => Buffer.from(`${tipo}:${Buffer.from(ref).toString('hex')}`); // uma linha não abre no lugar de outra
  const cifrar = (tipo, ref, objeto) => {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', paraCifrar, iv);
    c.setAAD(aad(tipo, ref));
    const corpo = Buffer.concat([c.update(JSON.stringify(objeto, lib.BufferJSON.replacer), 'utf8'), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), corpo]);
  };
  /** Devolve [id, valor]. */
  const decifrar = (tipo, ref, blob) => {
    try {
      const b = Buffer.from(blob);
      const d = crypto.createDecipheriv('aes-256-gcm', paraCifrar, b.subarray(0, 12), { authTagLength: 16 });
      d.setAAD(aad(tipo, ref));
      d.setAuthTag(b.subarray(12, 28));
      return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'), lib.BufferJSON.reviver);
    } catch {
      throw erro('SESSAO_ILEGIVEL');
    }
  };

  let db = null;
  const q = {};
  const um = (tipo, id) => {
    const ref = referencia(tipo, id);
    const linha = q.ler.get(tipo, ref);
    return linha ? decifrar(tipo, ref, linha.dados)[1] : undefined;
  };
  const gravar = (tipo, id, valor) => {
    const ref = referencia(tipo, id);
    q.por.run(tipo, ref, cifrar(tipo, ref, [id, valor]));
  };

  let creds;
  try {
    seguro(() => {
      fs.mkdirSync(pasta, { recursive: true });
      db = new DatabaseSync(path.join(pasta, NOME_DA_SESSAO), { timeout: 2000 });
      db.exec('PRAGMA journal_mode=TRUNCATE; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON; PRAGMA temp_store=MEMORY;');
      db.exec('CREATE TABLE IF NOT EXISTS s (tipo TEXT NOT NULL, ref BLOB NOT NULL, dados BLOB NOT NULL, PRIMARY KEY (tipo, ref))');
      q.ler = db.prepare('SELECT dados FROM s WHERE tipo = ? AND ref = ?');
      q.doTipo = db.prepare('SELECT ref, dados FROM s WHERE tipo = ?');
      q.por = db.prepare('INSERT INTO s (tipo, ref, dados) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET dados = excluded.dados');
      q.tirar = db.prepare('DELETE FROM s WHERE tipo = ? AND ref = ?');
      q.esquecer = db.prepare("DELETE FROM s WHERE tipo = 'message-secret'");
      creds = um('creds', '');
      if (creds !== undefined) return;
      // linhas sem as creds: a sessão está pela metade, e creds novas não casariam com essas chaves
      if (db.prepare('SELECT 1 FROM s LIMIT 1').get()) throw erro('SESSAO_ILEGIVEL');
      creds = lib.initAuthCreds();
      gravar('creds', '', creds); // já: nenhuma chave é gravada sem as creds
    });
  } catch (err) {
    try { db?.close(); } catch { /* já fechado */ }
    throw err;
  }

  // a biblioteca ainda pode chamar depois de fechar: não grava, não acha nada e não lança
  const tipado = (tipo, valor) => (tipo === 'app-state-sync-key' ? lib.proto.Message.AppStateSyncKeyData.fromObject(valor) : valor);
  const keys = {
    get: async (tipo, ids) => seguro(() => {
      const saida = {};
      if (!db.isOpen) return saida;
      for (const id of ids) {
        const valor = um(tipo, id);
        if (valor !== undefined) saida[id] = tipado(tipo, valor);
      }
      return saida;
    }),
    set: async (dados) => seguro(() => {
      if (!db.isOpen) return;
      transacao(db, () => {
        for (const [tipo, itens] of Object.entries(dados)) {
          for (const [id, valor] of Object.entries(itens ?? {})) {
            if (valor == null) q.tirar.run(tipo, referencia(tipo, id));
            else gravar(tipo, id, valor);
          }
        }
      });
    }),
    // a biblioteca enumera sessões e segredos de mensagem: sem isto eles ficariam no disco para sempre
    async *listIds(tipo) {
      if (!db.isOpen) return;
      yield* seguro(() => q.doTipo.all(tipo).map((l) => decifrar(tipo, l.ref, l.dados)[0]));
    },
  };

  return {
    creds,
    keys,
    salvar: () => seguro(() => { if (db.isOpen) gravar('creds', '', creds); }),
    // `registered` só vale no pareamento por código, e `me` sozinho já existe antes de o QR concluir
    pareada: () => Boolean(creds.me?.id && creds.account),
    final: () => /^\d*(\d{4})(?::\d+)?@s\.whatsapp\.net$/.exec(creds.me?.id ?? '')?.[1] ?? null,
    esquecerMensagens: () => seguro(() => { if (db.isOpen) q.esquecer.run(); }),
    fechar: () => seguro(() => { if (db.isOpen) db.close(); }),
  };
}

/** A chave primeiro: mesmo que o resto falhe, a sessão não abre mais. Quem chama fecha a sessão antes. */
export function apagarSessao({ pasta, chaveiro }) {
  try {
    chaveiro.apagar();
    if (!fs.existsSync(pasta)) return;
    for (const nome of fs.readdirSync(pasta)) {
      if (nome.startsWith(NOME_DA_SESSAO)) fs.rmSync(path.join(pasta, nome), { force: true });
    }
  } catch {
    throw erro('SESSAO_APAGAR');
  }
}
