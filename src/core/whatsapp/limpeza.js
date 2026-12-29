/**
 * Chave desligada não pode deixar mensagem para sempre: o cérebro varre as vencidas SEM a chave da guarda e, quando não sobra
 * nenhuma (nem marca do que foi apagado, que também vence em 7 dias), apaga o banco e a chave. Só é carregado por import() atrás da chave ou quando a pasta da guarda existe.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { acquireOwnerLock, OWNER_HELD, OWNER_HUNG } from '../../database/ownerLock.js';
import { ownerLockTiming } from '../../database/owners.js';
import { NOME_DO_BANCO, varrerVencidas, aindaServe, idDoErroDoBanco } from './zap/guarda.js';

/** Só o banco (com os diários dele) e a chave: mais nada da pasta é tocado. */
function apagarGuarda(pasta) {
  for (const nome of fs.readdirSync(pasta)) {
    if (nome.startsWith(NOME_DO_BANCO)) fs.rmSync(path.join(pasta, nome), { force: true });
  }
  fs.rmSync(path.join(pasta, 'guarda.chave'), { force: true });
}

export function limparGuardaParada({ pasta, agora = Date.now, registro = null } = {}) {
  let trava = null;
  let db = null;
  let saiu = 0;
  const fim = (situacao, erro) => {
    try {
      if (situacao === 'falhou') registro?.anotar('limpeza-falhou', { erro });
      else if (saiu || situacao === 'apagada') registro?.anotar(situacao === 'apagada' ? 'guarda-apagada' : 'guarda-limpa', { saiu });
    } catch { /* o registro não derruba a limpeza */ }
    return { situacao, saiu };
  };
  try {
    const banco = path.join(pasta, NOME_DO_BANCO);
    if (!fs.existsSync(banco)) return fim('nada');
    try {
      trava = acquireOwnerLock(path.join(pasta, 'guarda'), { role: 'limpeza', ...ownerLockTiming() });
    } catch (err) {
      if (err.code === OWNER_HELD || err.code === OWNER_HUNG) return fim('em-uso');
      throw err;
    }
    let sobrou;
    try {
      db = new DatabaseSync(banco, { timeout: 2000 });
      db.exec('PRAGMA journal_mode=TRUNCATE; PRAGMA secure_delete=ON;');
      saiu = varrerVencidas(db, agora());
      sobrou = aindaServe(db, agora());
    } catch (err) {
      // estragado ou sem as tabelas (SQLITE_ERROR = 1) não se varre: é só uma cópia de 7 dias, então sai inteiro
      if (idDoErroDoBanco(err) !== 'GUARDA_ESTRAGADA' && err?.errcode !== 1) throw err;
      sobrou = false;
    }
    db?.close();
    db = null;
    if (sobrou) return fim('limpa');
    apagarGuarda(pasta);
    return fim('apagada');
  } catch (err) {
    return fim('falhou', err);
  } finally {
    try { db?.close(); } catch { /* já fechado */ }
    try { trava?.release(); } catch { /* a trava velha é retomada depois */ }
  }
}

export function iniciarLimpezaDaGuarda({ pasta, cadaMs = 6 * 60 * 60_000 } = {}) {
  const uma = () => limparGuardaParada({ pasta });
  uma();
  const relogio = setInterval(uma, cadaMs);
  relogio.unref();
  return { parar: () => clearInterval(relogio) };
}
