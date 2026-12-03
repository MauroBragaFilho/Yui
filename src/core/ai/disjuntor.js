// CIRCUIT BREAKER (disjuntor) por provedor/perfil (docs/inteligencia/02 §8): 3 falhas (ou timeouts) seguidas abrem o disjuntor por 5 minutos;
// aberto, quem chama NEM tenta (fecha rápido, sem gastar cota nem tempo). Passado o prazo, UMA chamada de prova passa (meio-aberto): se der certo,
// fecha; se falhar, abre de novo por mais 5 minutos. Só RAM, só contadores, nada de conteúdo.
//
// PERSISTÊNCIA OPCIONAL (parecer da Liz, 02/12/2026: disjuntores "independentes e persistentes", recuperação coerente depois de um reinício): com `arquivo`,
// o estado `{ chave: { seguidas, abertoAte } }` é lido na criação e gravado (pequeno, síncrono, atômico: temporário + renomear) a cada mudança de estado.
// Arquivo ilegível ou corrompido = começa tudo fechado, sem lançar. Só chaves e números vão para o disco: nunca texto, nunca conteúdo. Sem `arquivo`, só RAM.
//
// Fase B: só o interpretador usa. Os outros perfis NÃO mudam de comportamento; quem quiser usar depois chama `disjuntorDeIa` com a sua chave.

import fs from 'node:fs';
import path from 'node:path';

export const FALHAS_PARA_ABRIR = 3;
export const ABERTO_POR_MS = 5 * 60_000;

/** Chave aceita no arquivo (letras, números, ponto, dois-pontos, sublinhado e hífen) e o máximo de chaves lidas. */
const CHAVE_RE = /^[\w.:-]{1,64}$/;
const CHAVES_MAX = 50;

/** Lê o arquivo de estado. Qualquer problema (falta, corrompido, formato estranho) = `{}`. Só aceita chave válida e números finitos e não negativos. */
function lerEstado(arquivo) {
  const out = {};
  try {
    const j = JSON.parse(fs.readFileSync(arquivo, 'utf8').replace(/^﻿/, ''));
    if (!j || typeof j !== 'object' || Array.isArray(j)) return out;
    for (const [k, v] of Object.entries(j).slice(0, CHAVES_MAX)) {
      if (!CHAVE_RE.test(k) || !v || typeof v !== 'object') continue;
      const { seguidas, abertoAte } = v;
      if (!Number.isInteger(seguidas) || seguidas < 0 || seguidas > 1_000_000) continue;
      if (typeof abertoAte !== 'number' || !Number.isFinite(abertoAte) || abertoAte < 0) continue;
      out[k] = { seguidas, abertoAte };
    }
  } catch { /* arquivo ausente ou corrompido: tudo fechado */ }
  return out;
}

/**
 * @param {{ falhas?: number, abertoMs?: number, agora?: () => number, arquivo?: string }} [opcoes]
 *   `arquivo`: caminho do JSON de persistência (opcional; veja o cabeçalho).
 */
export function criarDisjuntor({ falhas = FALHAS_PARA_ABRIR, abertoMs = ABERTO_POR_MS, agora = Date.now, arquivo = null } = {}) {
  /** chave -> { seguidas, abertoAte, provando } */
  const chaves = new Map();
  const destino = typeof arquivo === 'string' && arquivo.trim() ? path.resolve(arquivo) : null;
  if (destino) for (const [k, v] of Object.entries(lerEstado(destino))) chaves.set(k, { ...v, provando: false });
  /** Grava o estado (só chaves com algo a lembrar, só números). Nunca lança. */
  const gravar = () => {
    if (!destino) return;
    try {
      const dados = {};
      for (const [k, c] of chaves) if (CHAVE_RE.test(k) && (c.seguidas !== 0 || c.abertoAte !== 0)) dados[k] = { seguidas: c.seguidas, abertoAte: c.abertoAte };
      fs.mkdirSync(path.dirname(destino), { recursive: true });
      const tmp = `${destino}.${process.pid}.tmp`;
      try {
        fs.writeFileSync(tmp, JSON.stringify(dados));
        fs.renameSync(tmp, destino);
      } catch (e) { try { fs.rmSync(tmp, { force: true }); } catch { /* */ } throw e; }
    } catch { /* disco indisponível: o disjuntor segue só em RAM */ }
  };
  const get = (k) => { let c = chaves.get(k); if (!c) { c = { seguidas: 0, abertoAte: 0, provando: false }; chaves.set(k, c); } return c; };

  return {
    /** Pode chamar agora? Fechado: sim. Aberto: não. Passado o prazo: sim para UMA chamada de prova por vez. */
    permitir(chave) {
      const c = get(String(chave));
      if (c.abertoAte === 0) return true;
      if (agora() < c.abertoAte) return false;
      if (c.provando) return false;
      c.provando = true;
      return true;
    },
    sucesso(chave) {
      const c = get(String(chave));
      const mudou = c.seguidas !== 0 || c.abertoAte !== 0;
      c.seguidas = 0; c.abertoAte = 0; c.provando = false;
      if (mudou) gravar();
    },
    /** Uma falha (erro, timeout, resposta inválida da rota). */
    falha(chave) {
      const c = get(String(chave));
      c.provando = false;
      c.seguidas += 1;
      if (c.seguidas >= falhas || c.abertoAte !== 0) c.abertoAte = agora() + abertoMs;
      gravar();
    },
    estado(chave) {
      const c = get(String(chave));
      const aberto = c.abertoAte !== 0 && agora() < c.abertoAte;
      return { estado: aberto ? 'aberto' : (c.abertoAte !== 0 ? 'meio-aberto' : 'fechado'), seguidas: c.seguidas, reabreEmMs: aberto ? c.abertoAte - agora() : 0 };
    },
    zerar() { chaves.clear(); gravar(); },
  };
}

/** O disjuntor do processo (a chave é o provedor/perfil, por exemplo "interpretar"). */
export const disjuntorDeIa = criarDisjuntor();
