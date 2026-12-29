/**
 * Chave desligada não pode deixar mensagem para sempre: o cérebro varre as vencidas SEM a chave da guarda e, quando não sobra
 * nenhuma (nem marca do que foi apagado, que também vence em 7 dias), apaga o banco e a chave. A sessão do aparelho, parada há 30
 * dias, também sai. Só é carregado por import() atrás da chave ou quando a pasta da guarda existe.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { acquireOwnerLock, OWNER_HELD, OWNER_HUNG } from '../../database/ownerLock.js';
import { ownerLockTiming } from '../../database/owners.js';
import { NOME_DO_BANCO, varrerVencidas, aindaServe, idDoErroDoBanco } from './zap/guarda.js';
import { NOME_DA_SESSAO, NOME_DA_CHAVE_DA_SESSAO } from './zap/sessao.js';

// sem uso por tanto tempo, o WhatsApp já desligou o aparelho: a sessão não serve mais
const SESSAO_PARADA_MS = 30 * 24 * 60 * 60_000;
const NOME_DA_SITUACAO = 'ligacao.json';

/** Só o banco (com os diários dele) e a chave: mais nada da pasta é tocado. */
function apagarGuarda(pasta) {
  for (const nome of fs.readdirSync(pasta)) {
    if (nome.startsWith(NOME_DO_BANCO)) fs.rmSync(path.join(pasta, nome), { force: true });
  }
  fs.rmSync(path.join(pasta, 'guarda.chave'), { force: true });
}

/** Vale a data do banco da sessão; sem ele, a do que sobrou ao lado. */
function sessaoAbandonada(pasta, agora) {
  const mudou = (nome) => fs.statSync(path.join(pasta, nome), { throwIfNoEntry: false })?.mtimeMs ?? 0;
  const ultima = mudou(NOME_DA_SESSAO) || Math.max(mudou(NOME_DA_SITUACAO), mudou(NOME_DA_CHAVE_DA_SESSAO));
  return ultima > 0 && agora() - ultima >= SESSAO_PARADA_MS;
}

/** A chave primeiro: se o resto falhar, a sessão já não abre. */
function apagarSessaoParada(pasta) {
  const nomes = fs.readdirSync(pasta);
  for (const prefixo of [NOME_DA_CHAVE_DA_SESSAO, NOME_DA_SESSAO, NOME_DA_SITUACAO]) {
    for (const nome of nomes) if (nome.startsWith(prefixo)) fs.rmSync(path.join(pasta, nome), { force: true });
  }
}

export function limparGuardaParada({ pasta, agora = Date.now, registro = null } = {}) {
  let trava = null;
  let db = null;
  let saiu = 0;
  const anotar = (codigo, numeros) => {
    try { registro?.anotar(codigo, numeros); } catch { /* o registro não derruba a limpeza */ }
  };
  const fim = (situacao, erro) => {
    if (situacao === 'falhou') anotar('limpeza-falhou', { erro });
    else if (saiu || situacao === 'apagada') anotar(situacao === 'apagada' ? 'guarda-apagada' : 'guarda-limpa', { saiu });
    return { situacao, saiu };
  };
  try {
    const banco = path.join(pasta, NOME_DO_BANCO);
    const temGuarda = fs.existsSync(banco);
    const abandonada = sessaoAbandonada(pasta, agora);
    if (!temGuarda && !abandonada) return fim('nada');
    try {
      trava = acquireOwnerLock(path.join(pasta, 'guarda'), { role: 'limpeza', ...ownerLockTiming() });
    } catch (err) {
      if (err.code === OWNER_HELD || err.code === OWNER_HUNG) return fim('em-uso');
      throw err;
    }
    // de novo, já com a trava: o programa pode ter acabado de usar a sessão
    if (abandonada && sessaoAbandonada(pasta, agora)) {
      try {
        apagarSessaoParada(pasta);
        anotar('sessao-apagada');
      } catch (err) { anotar('limpeza-falhou', { erro: err }); } // não impede a varredura da guarda
    }
    if (!temGuarda) return fim('nada');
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
