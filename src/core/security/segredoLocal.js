// B2.5: segredo LOCAL do processo para HMAC (auditoria e autorizações persistidas). Fica num arquivo fora do git
// (YUI_SEGREDO_LOCAL_FILE, padrão database/.segredo-local), criado na primeira vez com 32 bytes aleatórios. Nunca é impresso nem auditado.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const cache = new Map();

export function arquivoDoSegredo(env = process.env) {
  return env.YUI_SEGREDO_LOCAL_FILE || path.resolve('database', '.segredo-local');
}

/** Devolve o segredo (Buffer). Cria o arquivo se não existir. Lança se não der para ler nem criar. */
export function segredoLocal(env = process.env) {
  const arq = arquivoDoSegredo(env);
  if (cache.has(arq)) return cache.get(arq);
  let hex = null;
  try { hex = fs.readFileSync(arq, 'utf8').trim(); } catch { /* cria abaixo */ }
  if (!hex || !/^[0-9a-f]{64}$/i.test(hex)) {
    hex = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(path.dirname(arq), { recursive: true });
    fs.writeFileSync(arq, hex, { mode: 0o600 });
  }
  const buf = Buffer.from(hex, 'hex');
  cache.set(arq, buf);
  return buf;
}

export const hmacLocal = (texto, env = process.env) => crypto.createHmac('sha256', segredoLocal(env)).update(String(texto)).digest('hex');

export function resetSegredoLocalForTests() { cache.clear(); }
