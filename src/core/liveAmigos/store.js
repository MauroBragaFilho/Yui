// OS DADOS da live dos amigos, etapa 1 (docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA1.md §3): dois arquivos JSON em DATABASE_DIR.
//   vinculos-live-amigos.json  { versao, vinculos: [{ codigo, discordId, canalId, estado: 'ativo'|'suspenso'|'encerrando', criadoEm, consentimento?: { versao, aceitoEm, provedor } }] }
//   live-amigos-diario.json    { versao, encerramentos: [...], limpezas: [...] }
//
// DONO ÚNICO: só o cérebro (ou o processo único) abre estes arquivos; com YUI_DB_OWNER_ROLE=bot o store recusa. Gravação ATÔMICA
// (writeJsonAtomic: temporário + fsync + rename). FORA DE TODO BACKUP, de propósito: nenhum dos dois nomes está nas listas do backup
// (src/core/memory/backup.js), para uma exclusão não deixar cópia (um teste confere).
// Leitura: só ENOENT é "vazio". Erro passageiro (EBUSY, EPERM, EACCES) repete; se persistir, ou se o conteúdo não for um JSON válido, o arquivo é
// ILEGÍVEL e quem chama falha fechado. Diferente de outros stores, NUNCA se guarda cópia ".corrompido" (ela teria IDs).
// Temporários órfãos (<arquivo>.<pid>.tmp) são apagados ao abrir.
import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomic } from '../channel/idemPersistente.js';

export const NOME_VINCULOS = 'vinculos-live-amigos.json';
export const NOME_DIARIO = 'live-amigos-diario.json';
export const NOME_PERFIS = 'perfis-live-amigos.json'; // etapa 2: o perfil de cada amigo (chave: o código do vínculo); também fora de todo backup
const VERSAO = 1;
const MAX_BYTES = 2 * 1024 * 1024;

const pasta = (env) => env.DATABASE_DIR || path.join(process.cwd(), 'database');
export const arquivoDosVinculos = (env = process.env) => path.join(pasta(env), NOME_VINCULOS);
export const arquivoDoDiario = (env = process.env) => path.join(pasta(env), NOME_DIARIO);
export const arquivoDosPerfis = (env = process.env) => path.join(pasta(env), NOME_PERFIS);

function pausar(ms) { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* */ } }

export class ErroIlegivel extends Error {
  constructor(qual) { super(`arquivo ${qual} ilegível`); this.code = 'ILEGIVEL'; this.qual = qual; }
}

function lerJson(file, qual) {
  for (let tentativa = 1; ; tentativa++) {
    try {
      const st = fs.statSync(file);
      if (st.size > MAX_BYTES) throw new ErroIlegivel(qual);
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      if (err?.code === 'ENOENT') return null;
      if (err instanceof ErroIlegivel) throw err;
      if (['EBUSY', 'EPERM', 'EACCES'].includes(err?.code) && tentativa < 4) { pausar(30 * tentativa); continue; }
      throw new ErroIlegivel(qual);
    }
  }
}

function apagarOrfaos(file) {
  const dir = path.dirname(file);
  const base = path.basename(file);
  let nomes = [];
  try { nomes = fs.readdirSync(dir); } catch { return 0; }
  let n = 0;
  for (const nome of nomes) {
    if (nome.startsWith(`${base}.`) && nome.endsWith('.tmp')) {
      try { fs.rmSync(path.join(dir, nome), { force: true }); n++; } catch { /* */ }
    }
  }
  return n;
}

const vinculoValido = (v) => v && typeof v.codigo === 'string' && typeof v.discordId === 'string' && typeof v.canalId === 'string' && ['ativo', 'suspenso', 'encerrando'].includes(v.estado);

/**
 * @param {{ env?: object, arquivos?: { vinculos?: string, diario?: string }, gravar?: (file: string, data: object) => void }} [o]
 */
export function criarStoreLiveAmigos({ env = process.env, arquivos = {}, gravar = writeJsonAtomic } = {}) {
  if (String(env?.YUI_DB_OWNER_ROLE ?? '').trim().toLowerCase() === 'bot') {
    const err = new Error('Os vínculos da live dos amigos são do cérebro: o bot não abre este arquivo.');
    err.code = 'PAPEL_ERRADO';
    throw err;
  }
  const fVinculos = arquivos.vinculos ?? arquivoDosVinculos(env);
  const fDiario = arquivos.diario ?? arquivoDoDiario(env);
  const fPerfis = arquivos.perfis ?? arquivoDosPerfis(env);
  const orfaos = apagarOrfaos(fVinculos) + apagarOrfaos(fDiario) + apagarOrfaos(fPerfis);

  return {
    arquivos: { vinculos: fVinculos, diario: fDiario, perfis: fPerfis },
    /**
     * Etapa 2: os perfis [{ codigo, versao, puxarAssunto, soChamado, evitar, atualizadoEm }]. Ilegível = lança (falha fechada: ninguém lê nem muda perfil).
     * @returns {Array<object>}
     */
    lerPerfis() {
      const d = lerJson(fPerfis, 'perfis');
      if (d === null) return [];
      if (!d || d.versao !== VERSAO || !Array.isArray(d.perfis) || !d.perfis.every((p) => p && typeof p.codigo === 'string')) throw new ErroIlegivel('perfis');
      return d.perfis.map((p) => ({ ...p, evitar: Array.isArray(p.evitar) ? [...p.evitar] : [] }));
    },
    gravarPerfis(lista) { gravar(fPerfis, { versao: VERSAO, perfis: lista }); },
    /** Perfil ilegível: sem cópia, o arquivo inteiro é apagado (cada amigo escolhe de novo). */
    apagarTodosPerfis() { fs.rmSync(fPerfis, { force: true }); },
    /**
     * Apaga o perfil de UM vínculo. Chamada pelo encerramento e pela retirada do consentimento: idempotente. Arquivo ilegível: a exclusão prevalece
     * e o arquivo inteiro é apagado (perfil é preferência, se refaz; o que não pode é sobrar o de quem pediu para sair).
     */
    apagarPerfil(codigo) {
      let lista;
      try { lista = this.lerPerfis(); } catch { fs.rmSync(fPerfis, { force: true }); return true; }
      const resto = lista.filter((p) => p.codigo !== codigo);
      if (resto.length === lista.length) return false;
      if (resto.length) gravar(fPerfis, { versao: VERSAO, perfis: resto }); else fs.rmSync(fPerfis, { force: true });
      return true;
    },
    /**
     * VERIFICAÇÃO DA EXCLUSÃO: onde ainda resta algo de quem foi apagado (código, ID do Discord, ID do canal)? Olha o TEXTO CRU dos arquivos dos vínculos e dos perfis
     * (e os temporários), as limpezas de DM e os encerramentos de OUTROS vínculos do diário. Só devolve NOMES de estruturas (nunca o conteúdo). Vazio = nada sobrou.
     * @returns {string[]}
     */
    varrer({ codigo, discordId = null, canalId = null }) {
      const chaves = [codigo, discordId, canalId].filter(Boolean);
      const resto = [];
      const tem = (txt) => chaves.some((c) => txt.includes(c));
      const ler = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (err) { if (err?.code === 'ENOENT') return ''; throw err; } };
      if (tem(ler(fVinculos))) resto.push('vinculos');
      if (tem(ler(fPerfis))) resto.push('perfis');
      let d = { limpezas: [], encerramentos: [] };
      try { const bruto = lerJson(fDiario, 'diario'); if (bruto) d = { limpezas: bruto.limpezas ?? [], encerramentos: bruto.encerramentos ?? [] }; } catch { resto.push('diario-ilegivel'); }
      if (tem(JSON.stringify(d.limpezas))) resto.push('diario-limpezas');
      if (tem(JSON.stringify(d.encerramentos.filter((e) => e?.codigo !== codigo)))) resto.push('diario-encerramentos');
      for (const f of [fVinculos, fDiario, fPerfis]) {
        try { for (const nome of fs.readdirSync(path.dirname(f))) if (nome.startsWith(`${path.basename(f)}.`) && nome.endsWith('.tmp') && tem(ler(path.join(path.dirname(f), nome)))) resto.push('temporario'); } catch { /* sem pasta, sem resto */ }
      }
      return resto;
    },
    orfaosApagados: orfaos,
    /** @returns {Array<object>} lança ErroIlegivel */
    lerVinculos() {
      const d = lerJson(fVinculos, 'vinculos');
      if (d === null) return [];
      if (!d || d.versao !== VERSAO || !Array.isArray(d.vinculos) || !d.vinculos.every(vinculoValido)) throw new ErroIlegivel('vinculos');
      return d.vinculos.map((v) => ({ ...v }));
    },
    gravarVinculos(lista) { gravar(fVinculos, { versao: VERSAO, vinculos: lista }); },
    /** Diário ilegível: é apagado sem cópia (pode ter IDs) e recomeça vazio; os vínculos em "encerrando" cobrem o que ele perdeu. */
    lerDiario() {
      let d;
      try { d = lerJson(fDiario, 'diario'); } catch { try { fs.rmSync(fDiario, { force: true }); } catch { /* */ } return { encerramentos: [], limpezas: [], descartado: true }; }
      if (d === null) return { encerramentos: [], limpezas: [] };
      return { encerramentos: Array.isArray(d.encerramentos) ? d.encerramentos : [], limpezas: Array.isArray(d.limpezas) ? d.limpezas : [] };
    },
    gravarDiario({ encerramentos, limpezas }) { gravar(fDiario, { versao: VERSAO, encerramentos, limpezas }); },
    /** O recomeço confirmado pelo dono: apaga o arquivo ilegível (sem cópia). */
    apagarVinculosIlegiveis() { fs.rmSync(fVinculos, { force: true }); },
  };
}
