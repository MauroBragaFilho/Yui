// Laboratório da Yui, YuiLab Worker: a leitura e a POLÍTICA das ACLs NTFS das pastas da fila (pedidos e respostas), conferida pelos dois lados (YuiBot e worker).
//
// A leitura é `icacls <pasta> /save <arquivo temporário>`: grava o SDDL em UTF-16LE; aqui o arquivo é lido e apagado. A leitura é uma função INJETÁVEL (`lerSddl`), para os testes de política com SDDL falso.
// Política (fail-closed: o que não dá para entender conta como escrita):
//  - a DACL é PROTEGIDA (sem herança);
//  - nenhum SID além dos permitidos tem QUALQUER direito de escrita (WRITE_DATA/ADD_FILE, APPEND_DATA/ADD_SUBDIRECTORY, WRITE_EA, DELETE_CHILD, WRITE_ATTRIBUTES, DELETE, WRITE_DAC, WRITE_OWNER,
//    GENERIC_ALL, GENERIC_WRITE e os atalhos FA, FW, GA, GW);
//  - `pedidos`: só SISTEMA e Administradores escrevem (o worker só lê); `respostas`: só o worker e Administradores escrevem.
// Se houver divergência, o laboratório fica INDISPONÍVEL (nunca se tenta corrigir permissão sozinho).
// O único programa executado aqui é o icacls.exe do próprio Windows (caminho fixo em %SystemRoot%\System32); o teste de segurança do laboratório confere isso.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const CACHE_DA_ACL_MS = 5000;

/** O caminho do icacls.exe: sempre o do sistema (nunca pelo PATH). */
export function caminhoDoIcacls() {
  const raiz = process.env.SystemRoot || process.env.SYSTEMROOT || 'C:\\Windows';
  return path.join(raiz, 'System32', 'icacls.exe');
}

const ALIAS_DE_SID = Object.freeze({
  AA: 'S-1-5-32-579', AC: 'S-1-15-2-1', AN: 'S-1-5-7', AO: 'S-1-5-32-548', AU: 'S-1-5-11', BA: 'S-1-5-32-544', BG: 'S-1-5-32-546', BO: 'S-1-5-32-551', BU: 'S-1-5-32-545',
  CD: 'S-1-5-32-574', CG: 'S-1-3-1', CO: 'S-1-3-0', CY: 'S-1-5-32-569', ED: 'S-1-5-9', HI: 'S-1-16-12288', IS: 'S-1-5-17', IU: 'S-1-5-4', LS: 'S-1-5-19', LU: 'S-1-5-32-559',
  MU: 'S-1-5-32-558', NO: 'S-1-5-32-556', NS: 'S-1-5-20', OW: 'S-1-3-4', PO: 'S-1-5-32-550', PS: 'S-1-5-10', PU: 'S-1-5-32-547', RC: 'S-1-5-12', RD: 'S-1-5-32-555', RE: 'S-1-5-32-552',
  RU: 'S-1-5-32-554', SO: 'S-1-5-32-549', SU: 'S-1-5-6', SY: 'S-1-5-18', WD: 'S-1-1-0', WR: 'S-1-5-33',
});

const BITS_DE_DIREITO = Object.freeze({
  // genéricos e atalhos de arquivo
  GA: 0x10000000, GR: 0x80000000, GW: 0x40000000, GX: 0x20000000, FA: 0x1F01FF, FR: 0x120089, FW: 0x120116, FX: 0x1200A0,
  // padrão
  SD: 0x10000, RC: 0x20000, WD: 0x40000, WO: 0x80000,
  // específicos (nos objetos de arquivo, 0x1 a 0x100); aqui só para a conta bater, tudo o que tem bit de escrita é recusado
  CC: 0x1, DC: 0x2, LC: 0x4, SW: 0x8, RP: 0x10, WP: 0x20, DT: 0x40, LO: 0x80, CR: 0x100,
});

/** Qualquer um destes bits num ACE de permissão = escrita. */
export const MASCARA_DE_ESCRITA = 0x2 | 0x4 | 0x10 | 0x40 | 0x100 | 0x10000 | 0x40000 | 0x80000 | 0x10000000 | 0x40000000;

/** Os direitos de um ACE em SDDL (letras de 2 em 2 ou hexadecimal) como máscara. O que não for entendido vira 0xFFFFFFFF (fail-closed: conta como escrita). */
export function mascaraDosDireitos(texto) {
  const t = String(texto ?? '').trim();
  if (/^0x[0-9a-f]+$/i.test(t)) return Number(t) >>> 0;
  if (t === '') return 0;
  if (t.length % 2 !== 0 || !/^[A-Z]+$/.test(t)) return 0xFFFFFFFF;
  let m = 0;
  for (let i = 0; i < t.length; i += 2) {
    const v = BITS_DE_DIREITO[t.slice(i, i + 2)];
    if (v === undefined) return 0xFFFFFFFF;
    m = (m | v) >>> 0;
  }
  return m;
}

/** Um SID (alias de 2 letras ou S-1-...) em SID por extenso, maiúsculo. */
export function sidPorExtenso(s) {
  const t = String(s ?? '').trim().toUpperCase();
  return ALIAS_DE_SID[t] ?? t;
}

/**
 * Faz o parse do SDDL de `icacls /save` (a linha `D:...`; pode vir com `O:`, `G:` antes e `S:` depois).
 * @returns {{ ok: true, protegida: boolean, aces: { tipo: string, flags: string, mascara: number, sid: string }[] } | { ok: false, motivo: string }}
 */
export function parseSddl(sddl) {
  const t = String(sddl ?? '').trim();
  const i = t.indexOf('D:');
  if (i < 0) return { ok: false, motivo: 'SDDL sem DACL' };
  let j = i + 2;
  let flags = '';
  while (j < t.length && t[j] !== '(' && !/^[A-Z]:/.test(t.slice(j, j + 2))) { flags += t[j]; j += 1; }
  if (/^NO_ACCESS_CONTROL/.test(flags)) return { ok: false, motivo: 'DACL nula (acesso total a todos)' };
  const aces = [];
  while (j < t.length && t[j] === '(') {
    let prof = 0;
    let k = j;
    for (; k < t.length; k += 1) {
      if (t[k] === '(') prof += 1;
      else if (t[k] === ')') { prof -= 1; if (prof === 0) break; }
    }
    if (prof !== 0) return { ok: false, motivo: 'SDDL com parênteses desbalanceados' };
    const campos = t.slice(j + 1, k).split(';');
    if (campos.length < 6) return { ok: false, motivo: 'ACE com campos faltando' };
    aces.push({ tipo: campos[0].toUpperCase(), flags: campos[1].toUpperCase(), mascara: mascaraDosDireitos(campos[2]), sid: sidPorExtenso(campos[5]) });
    j = k + 1;
  }
  return { ok: true, protegida: /P/.test(flags), aces };
}

const TIPOS_DE_PERMISSAO = new Set(['A', 'OA', 'XA', 'ZA']);

/**
 * A política de uma pasta da fila.
 * @param {{ sddl: string, papel: 'pedidos'|'respostas', sids: { sistema: string, administradores: string, worker: string } }} o
 * @returns {{ ok: boolean, motivos: string[] }}
 */
export function avaliarPoliticaDaFila({ sddl, papel, sids }) {
  const p = parseSddl(sddl);
  if (!p.ok) return { ok: false, motivos: [`${papel}: ${p.motivo}`] };
  const motivos = [];
  if (!p.protegida) motivos.push(`${papel}: a DACL herda permissões (não está protegida)`);
  const adm = sidPorExtenso(sids.administradores);
  const permitidos = new Set(papel === 'pedidos' ? [sidPorExtenso(sids.sistema), adm] : [sidPorExtenso(sids.worker), adm]);
  for (const ace of p.aces) {
    if (!TIPOS_DE_PERMISSAO.has(ace.tipo)) continue;
    if ((ace.mascara & MASCARA_DE_ESCRITA) === 0) continue;
    if (!permitidos.has(ace.sid)) motivos.push(`${papel}: ${ace.sid} tem direito de escrita`);
  }
  return { ok: motivos.length === 0, motivos };
}

/** `icacls <pasta> /save <tmp>` e o SDDL (a linha `D:...`). Lança se o icacls falhar. */
export async function lerSddlComIcacls(pasta, { tmp = os.tmpdir(), timeoutMs = 15_000 } = {}) {
  const saida = path.join(tmp, `yui-acl-${crypto.randomBytes(8).toString('hex')}.txt`);
  try {
    await new Promise((resolve, reject) => {
      execFile(caminhoDoIcacls(), [pasta, '/save', saida], { windowsHide: true, timeout: timeoutMs, encoding: 'utf8' }, (erro) => (erro ? reject(erro) : resolve()));
    });
    const bruto = fs.readFileSync(saida);
    const texto = (bruto[0] === 0xFF && bruto[1] === 0xFE ? bruto.subarray(2) : bruto).toString('utf16le');
    const linha = texto.split(/\r?\n/).map((l) => l.trim()).slice(1).find((l) => l.includes('D:'));
    if (!linha) throw new Error('icacls não devolveu o SDDL');
    return linha;
  } finally {
    try { fs.rmSync(saida, { force: true }); } catch { /* inofensivo */ }
  }
}

/**
 * O verificador das duas pastas, com cache (no máximo 5 s). Nunca lança: { ok, motivos }.
 * @param {{ pastas: { pedidos: string, respostas: string }, sids: object, lerSddl?: (pasta: string) => Promise<string>, agora?: () => number, cacheMs?: number, tmp?: string }} o
 */
export function criarVerificadorDeAcl({ pastas, sids, lerSddl = null, agora = () => Date.now(), cacheMs = CACHE_DA_ACL_MS, tmp = os.tmpdir() }) {
  const ler = lerSddl ?? ((pasta) => lerSddlComIcacls(pasta, { tmp }));
  let cache = null;
  async function conferir() {
    const motivos = [];
    for (const papel of ['pedidos', 'respostas']) {
      try {
        const sddl = await ler(pastas[papel]);
        motivos.push(...avaliarPoliticaDaFila({ sddl, papel, sids }).motivos);
      } catch (err) {
        motivos.push(`${papel}: não consegui ler a ACL (${String(err?.message ?? err).slice(0, 120)})`);
      }
    }
    return { ok: motivos.length === 0, motivos };
  }
  return {
    async verificar({ forcar = false } = {}) {
      if (!forcar && cache && agora() - cache.em < cacheMs) return cache.r;
      const antes = agora(); // o cache vale a partir do INÍCIO da leitura (uma leitura em andamento nunca "rejuvenesce" um resultado velho)
      const r = await conferir();
      cache = { em: antes, r };
      return r;
    },
    esquecer() { cache = null; },
  };
}
