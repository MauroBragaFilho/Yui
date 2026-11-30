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
//
// PERFIS (etapa 2; decisão 4 da revisão da Liz, 29/11/2026: "manter exclusão individual"): UM ARQUIVO POR PERFIL, na pasta perfis-live-amigos/ ao lado dos outros
// (<código do vínculo>.json = { versao, perfil: { codigo, ... } }), também fora de todo backup. O nome do arquivo vem SÓ do código do vínculo, validado com rigor
// (RE_CODIGO: "amigo-" + 16 letras/dígitos; nada de barra, ponto ou ".."), então não há como escapar da pasta. Um perfil ILEGÍVEL (JSON inválido, grande demais,
// formato errado ou código do conteúdo diferente do nome do arquivo) derruba SÓ aquele arquivo: os outros perfis seguem valendo. Erro de pasta ou de disco que não
// seja ilegibilidade lança (falha fechada). O arquivo único antigo (perfis-live-amigos.json) é migrado na primeira leitura: legível, vira um arquivo por perfil e
// é apagado; ilegível, é apagado (uma vez) sem cópia.
import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomic } from '../channel/idemPersistente.js';
import { RE_CODIGO } from './frases.js';

export const NOME_VINCULOS = 'vinculos-live-amigos.json';
export const NOME_DIARIO = 'live-amigos-diario.json';
export const NOME_PERFIS = 'perfis-live-amigos.json'; // etapa 2, formato ANTIGO (todos num arquivo só): só lido para migrar e então apagado
export const NOME_PASTA_PERFIS = 'perfis-live-amigos'; // etapa 2: um arquivo por perfil (<código>.json); também fora de todo backup
const VERSAO = 1;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_BYTES_PERFIL = 64 * 1024;

const pasta = (env) => env.DATABASE_DIR || path.join(process.cwd(), 'database');
export const arquivoDosVinculos = (env = process.env) => path.join(pasta(env), NOME_VINCULOS);
export const arquivoDoDiario = (env = process.env) => path.join(pasta(env), NOME_DIARIO);
export const arquivoDosPerfis = (env = process.env) => path.join(pasta(env), NOME_PERFIS);
export const pastaDosPerfis = (env = process.env) => path.join(pasta(env), NOME_PASTA_PERFIS);

/** O nome do arquivo de um perfil: só de um código de vínculo válido (sem barra, ponto, ".." nem nada fora do formato). Inválido = lança. */
export function nomeDoArquivoDoPerfil(codigo) {
  if (typeof codigo !== 'string' || !RE_CODIGO.test(codigo)) {
    const err = new Error('código de vínculo inválido para o arquivo do perfil');
    err.code = 'CODIGO_INVALIDO';
    throw err;
  }
  return `${codigo}.json`;
}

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

/** Um arquivo de perfil: null se não existe; ErroIlegivel se grande demais ou não for JSON; outro erro de disco (depois das novas tentativas) LANÇA cru. */
function lerJsonDePerfil(file) {
  for (let tentativa = 1; ; tentativa++) {
    let texto;
    try {
      const st = fs.statSync(file);
      if (!st.isFile()) throw Object.assign(new Error('não é um arquivo'), { code: 'EISDIR' });
      if (st.size > MAX_BYTES_PERFIL) throw new ErroIlegivel('perfil');
      texto = fs.readFileSync(file, 'utf8');
    } catch (err) {
      if (err?.code === 'ENOENT') return null;
      if (err instanceof ErroIlegivel) throw err;
      if (['EBUSY', 'EPERM', 'EACCES'].includes(err?.code) && tentativa < 4) { pausar(30 * tentativa); continue; }
      throw err;
    }
    try { return JSON.parse(texto); } catch { throw new ErroIlegivel('perfil'); }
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
  const fOrcamento = arquivos.orcamento ?? path.join(pasta(env), 'orcamento-live.json'); // E3.1: o orçamento de cota (só o `varrer` olha; quem grava é orcamento.js)
  const dPerfis = arquivos.pastaPerfis ?? path.join(path.dirname(fPerfis), NOME_PASTA_PERFIS);
  const arquivoDoPerfil = (codigo) => path.join(dPerfis, nomeDoArquivoDoPerfil(codigo));
  const orfaosDosPerfis = () => {
    let nomes;
    try { nomes = fs.readdirSync(dPerfis); } catch { return 0; }
    let n = 0;
    for (const nome of nomes) if (nome.endsWith('.tmp')) { try { fs.rmSync(path.join(dPerfis, nome), { force: true }); n++; } catch { /* */ } }
    return n;
  };
  const orfaos = apagarOrfaos(fVinculos) + apagarOrfaos(fDiario) + apagarOrfaos(fPerfis) + orfaosDosPerfis();
  const perfilValidoNoArquivo = (d, codigo) => d && typeof d === 'object' && d.versao === VERSAO && d.perfil && typeof d.perfil === 'object' && !Array.isArray(d.perfil) && d.perfil.codigo === codigo;
  const copia = (p) => ({ ...p, evitar: Array.isArray(p.evitar) ? [...p.evitar] : [] });

  /**
   * Migração do arquivo único antigo (uma vez). Legível: cada perfil de código válido vira o seu arquivo e o antigo é apagado. Ilegível (não é JSON, grande
   * demais ou formato errado): apagado sem copiar nem registrar o conteúdo. Erro de disco: lança (o antigo fica para a próxima tentativa).
   * @returns {'nada'|'migrado'|'ilegivel'}
   */
  function migrarAntigo() {
    let st;
    try { st = fs.statSync(fPerfis); } catch (err) { if (err?.code === 'ENOENT') return 'nada'; throw err; }
    if (!st.isFile()) throw Object.assign(new Error('o arquivo antigo dos perfis não é um arquivo'), { code: 'EISDIR' });
    let d;
    if (st.size > MAX_BYTES) d = undefined;
    else {
      let texto;
      try { texto = fs.readFileSync(fPerfis, 'utf8'); } catch (err) { if (err?.code === 'ENOENT') return 'nada'; throw err; }
      try { d = JSON.parse(texto); } catch { d = undefined; }
    }
    if (!d || d.versao !== VERSAO || !Array.isArray(d.perfis) || !d.perfis.every((p) => p && typeof p.codigo === 'string')) { fs.rmSync(fPerfis, { force: true }); return 'ilegivel'; }
    for (const p of d.perfis) if (RE_CODIGO.test(p.codigo)) gravar(arquivoDoPerfil(p.codigo), { versao: VERSAO, perfil: p });
    fs.rmSync(fPerfis, { force: true });
    return 'migrado';
  }

  /** Os códigos com arquivo na pasta (só nomes no formato; outros nomes são ignorados, nunca abertos). Pasta ausente = nenhum; outro erro lança. */
  function codigosNaPasta() {
    let nomes;
    try { nomes = fs.readdirSync(dPerfis); } catch (err) { if (err?.code === 'ENOENT') return []; throw err; }
    return nomes.filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5)).filter((c) => RE_CODIGO.test(c)).sort();
  }

  return {
    arquivos: { vinculos: fVinculos, diario: fDiario, perfis: fPerfis },
    pastaPerfis: dPerfis,
    /**
     * Etapa 2: os perfis [{ codigo, versao, puxarAssunto, soChamado, evitar, atualizadoEm }], um arquivo por perfil, e os códigos dos ILEGÍVEIS (que NÃO são
     * apagados aqui: quem chama apaga com apagarPerfilIlegivel e registra). `antigo`: o que a migração do arquivo único fez ('nada' | 'migrado' | 'ilegivel').
     * Erro de pasta ou de disco que não seja ilegibilidade: LANÇA (falha fechada: ninguém lê nem muda perfil).
     * @returns {{ lista: object[], ilegiveis: string[], antigo: string }}
     */
    lerPerfisDetalhado() {
      const antigo = migrarAntigo();
      const lista = [];
      const ilegiveis = [];
      for (const codigo of codigosNaPasta()) {
        let d;
        try { d = lerJsonDePerfil(arquivoDoPerfil(codigo)); } catch (err) { if (err instanceof ErroIlegivel) { ilegiveis.push(codigo); continue; } throw err; }
        if (d === null) continue; // apagado entre a listagem e a leitura
        if (!perfilValidoNoArquivo(d, codigo)) { ilegiveis.push(codigo); continue; }
        lista.push(copia(d.perfil));
      }
      return { lista, ilegiveis, antigo };
    },
    /** Só os perfis legíveis (os ilegíveis ficam de fora, sem apagar). Erro de disco lança. */
    lerPerfis() { return this.lerPerfisDetalhado().lista; },
    /** Grava UM perfil, no arquivo do código dele (atômico). Código fora do formato: lança. */
    gravarPerfil(p) { gravar(arquivoDoPerfil(p?.codigo), { versao: VERSAO, perfil: p }); },
    /** Deixa os perfis guardados iguais a `lista`: grava cada um e apaga os arquivos de quem não está nela. */
    gravarPerfis(lista) {
      migrarAntigo();
      const ficam = new Set();
      for (const p of lista) { this.gravarPerfil(p); ficam.add(p.codigo); }
      for (const c of codigosNaPasta()) if (!ficam.has(c)) this.apagarPerfil(c);
    },
    /** Perfil ilegível: SÓ o arquivo daquele código é apagado, sem ler nem copiar (o amigo escolhe de novo); os outros perfis seguem valendo. */
    apagarPerfilIlegivel(codigo) { fs.rmSync(arquivoDoPerfil(codigo), { force: true }); },
    /**
     * Apaga o perfil de UM vínculo (o arquivo dele e qualquer temporário dele), sem precisar ler o conteúdo: um arquivo ilegível de quem pediu para sair também
     * some. Chamada pelo encerramento e pela retirada do consentimento: idempotente.
     * Revisão: o arquivo DELE (e os temporários) some PRIMEIRO, sem depender da migração. Depois o arquivo único antigo, se ainda existir, é migrado (para não
     * sobrar nele) e o arquivo que a migração recriar para este código é apagado de novo. Se a migração falhar (disco travado, sem permissão de leitura), a
     * exclusão prevalece: o antigo, que não dá para ler e pode ter dados de quem pediu para sair, é apagado inteiro, como antes da divisão. Só se nem isso der,
     * lança (a exclusão fica pendente, mas o arquivo do perfil já não existe).
     * @returns {boolean} se havia arquivo
     */
    apagarPerfil(codigo) {
      const f = arquivoDoPerfil(codigo);
      const apagarDele = () => {
        const tinha = fs.existsSync(f);
        fs.rmSync(f, { force: true });
        try { for (const nome of fs.readdirSync(dPerfis)) if (nome.startsWith(`${path.basename(f)}.`) && nome.endsWith('.tmp')) fs.rmSync(path.join(dPerfis, nome), { force: true }); } catch (err) { if (err?.code !== 'ENOENT') throw err; }
        return tinha;
      };
      const havia = apagarDele();
      let migrou = false;
      try { migrou = migrarAntigo() === 'migrado'; } catch { fs.rmSync(fPerfis, { force: true }); }
      if (migrou && apagarDele()) return true;
      return havia;
    },
    /**
     * VERIFICAÇÃO DA EXCLUSÃO: onde ainda resta algo de quem foi apagado (código, ID do Discord, ID do canal)? Olha o TEXTO CRU dos arquivos dos vínculos, de TODOS
     * os arquivos da pasta dos perfis (qualquer nome, inclusive temporários e ilegíveis; o nome também conta, pois é o código) e do arquivo único antigo (e os temporários), as limpezas de DM e os encerramentos de OUTROS vínculos do diário. Só devolve NOMES de estruturas (nunca o conteúdo). Vazio = nada sobrou.
     * @returns {string[]}
     */
    varrer({ codigo, discordId = null, canalId = null }) {
      const chaves = [codigo, discordId, canalId].filter(Boolean);
      const resto = [];
      const tem = (txt) => chaves.some((c) => txt.includes(c));
      const ler = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (err) { if (err?.code === 'ENOENT') return ''; throw err; } };
      if (tem(ler(fVinculos))) resto.push('vinculos');
      if (tem(ler(fPerfis))) resto.push('perfis');
      if (tem(ler(fOrcamento))) resto.push('orcamento');
      let nomesPerfis = [];
      try { nomesPerfis = fs.readdirSync(dPerfis); } catch (err) { if (err?.code !== 'ENOENT') throw err; }
      for (const nome of nomesPerfis) {
        const tmp = nome.endsWith('.tmp');
        if (tem(nome)) { resto.push(tmp ? 'temporario' : 'perfis'); continue; }
        const f = path.join(dPerfis, nome);
        let st;
        try { st = fs.statSync(f); } catch (err) { if (err?.code === 'ENOENT') continue; throw err; }
        if (!st.isFile()) { resto.push('perfis-desconhecido'); continue; }
        if (tem(ler(f))) resto.push(tmp ? 'temporario' : 'perfis');
      }
      let d = { limpezas: [], encerramentos: [] };
      try { const bruto = lerJson(fDiario, 'diario'); if (bruto) d = { limpezas: bruto.limpezas ?? [], encerramentos: bruto.encerramentos ?? [] }; } catch { resto.push('diario-ilegivel'); }
      if (tem(JSON.stringify(d.limpezas))) resto.push('diario-limpezas');
      if (tem(JSON.stringify(d.encerramentos.filter((e) => e?.codigo !== codigo)))) resto.push('diario-encerramentos');
      for (const f of [fVinculos, fDiario, fPerfis, fOrcamento]) {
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
