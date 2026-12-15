// Laboratório da Yui, YuiLab Worker: o protocolo da FILA DE ARQUIVOS entre o YuiBot (SISTEMA) e o worker (conta YuiLab). Usado pelos dois lados.
//
// Pastas (dentro da pasta da fila): `pedidos\` (só o SISTEMA escreve; a YuiLab só lê) e `respostas\` (só a YuiLab escreve; o SISTEMA lê). As pastas do worker (estado, tmp, vazio) ficam fora da fila.
// Mensagem: um JSON por arquivo, `<id>.json`.
//   pedido:   { v: 1, id, nonce, ts, op, args, mac }
//   resposta: { v: 1, id, nonce, ts, ok, resultado | erro, mac }     (o nonce da resposta repete o do pedido: ela só serve para aquele pedido)
// O `mac` é HMAC-SHA256 do segredo sobre o JSON CANÔNICO (chaves em ordem) sem o `mac`, comparado com timingSafeEqual.
// Validação estrita ANTES de qualquer coisa: tamanho, JSON, esquema POR OPERAÇÃO (só as chaves permitidas, com tipo e tamanho), v, ts (até 2 min do relógio, nos dois lados), mac. O `id` nunca
// pode ter sido usado (registro persistido, podado depois de 10 min) e o pedido é reivindicado com `open(..., 'wx')`: pedidos simultâneos ou repetidos são processados uma vez só.
// Escrita atômica e sem sobrescrever: grava `<id>.<aleatório>.tmp`, publica com `linkSync` (o hard link falha se o final existir) e apaga o `.tmp`. Só arquivos `.json` são lidos.
// Links: qualquer entrada da fila que seja link ou junção, ou cujo realpath saia da pasta, é recusada; as próprias pastas da fila também não podem ser link.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const VERSAO = 1;
export const MAX_PEDIDO_BYTES = 6 * 1024 * 1024;
export const MAX_RESPOSTA_BYTES = 2 * 1024 * 1024;
export const JANELA_DO_TS_MS = 2 * 60_000;
export const VALIDADE_DOS_IDS_MS = 10 * 60_000;
export const VALIDADE_DAS_RESPOSTAS_MS = 10 * 60_000;
export const RE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const RE_NONCE = /^[0-9a-f]{32}$/;
export const RE_MAC = /^[0-9a-f]{64}$/;
export const RE_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
const RE_NOME_DE_PROJETO = /^[a-z0-9][a-z0-9_-]{0,40}$/;

// ───────────────────────── esquema por operação ─────────────────────────

const TXT = (max, req = false) => ({ t: 's', max, req });
const INT = (min, max, req = false) => ({ t: 'i', min, max, req });
const TEXTO_GRANDE = 600_000; // o `editar` leva conteúdo (o serviço ainda aplica o teto dele, de 512 KB em bytes)
const LISTA = { t: 'j' }; // uma lista JSON: quem confere o conteúdo é o serviço (copiaNaHora.js); aqui só vale ser uma lista de objetos simples e curtos
const PARTE_BASE64 = 4_400_000; // o texto mais longo de um item de lote (partes de até 3 MB em base64 = 4 194 304 caracteres); o pedido todo continua com o teto de 6 MB

/** As operações (LISTA FECHADA) e o esquema dos argumentos de cada uma. */
export const ESQUEMA_DOS_ARGUMENTOS = Object.freeze({
  projetos: {},
  listar: { projeto: TXT(41), caminho: TXT(300) },
  ler: { projeto: TXT(41, true), caminho: TXT(300, true), offset: INT(1, 10_000_000), limite: INT(1, 2000) },
  buscar: { projeto: TXT(41, true), padrao: TXT(200, true), incluir: TXT(80) },
  editar: { projeto: TXT(41, true), caminho: TXT(300, true), old_string: TXT(TEXTO_GRANDE), new_string: TXT(TEXTO_GRANDE), conteudo: TXT(TEXTO_GRANDE) },
  prepararProposta: { projeto: TXT(41, true), maxDiffBytes: INT(1024, 300 * 1024) },
  voltarABase: { projeto: TXT(41, true) },
  // cópia na hora (PR A do plano de 14/12/2026): receber em partes uma cópia filtrada e remover uma cópia inteira. Quem confere o caminho, o SHA-256 e os limites é o copiaNaHora.js (o worker)
  receberCopia: {
    fase: TXT(10, true), projeto: TXT(41, true), origemCommit: TXT(40), titulo: TXT(120), foraTotal: INT(0, 1_000_000_000), maxBytes: INT(1024 * 1024, 500 * 1024 * 1024),
    arquivos: { ...LISTA, max: 5000 }, lote: { t: 'j', max: 200, texto: PARTE_BASE64 },
  },
  removerCopia: { projeto: TXT(41, true) },
  estado: {},
});
export const OPERACOES = Object.freeze(Object.keys(ESQUEMA_DOS_ARGUMENTOS));
/** As que gravam (nunca são repetidas sozinhas). */
export const OPERACOES_DE_ESCRITA = Object.freeze(['editar', 'prepararProposta', 'voltarABase', 'receberCopia', 'removerCopia']);

const ehObjetoSimples = (o) => o !== null && typeof o === 'object' && !Array.isArray(o) && Object.getPrototypeOf(o) === Object.prototype;

/** Confere um objeto contra um esquema { chave: { t, max|min|max, req } }. @returns {string|null} o motivo, ou null se está certo */
export function conferirEsquema(obj, esquema) {
  if (!ehObjetoSimples(obj)) return 'não é um objeto';
  for (const k of Object.keys(obj)) if (!Object.hasOwn(esquema, k)) return `chave não permitida: ${k.slice(0, 40)}`;
  for (const [k, e] of Object.entries(esquema)) {
    if (!Object.hasOwn(obj, k) || obj[k] === undefined) { if (e.req) return `falta ${k}`; continue; }
    const v = obj[k];
    if (e.t === 's') { if (typeof v !== 'string') return `${k} precisa ser texto`; if (v.length > e.max) return `${k} longo demais`; } else if (e.t === 'i') {
      if (!Number.isInteger(v)) return `${k} precisa ser inteiro`;
      if (v < e.min || v > e.max) return `${k} fora do limite`;
    } else if (e.t === 'b') { if (typeof v !== 'boolean') return `${k} precisa ser verdadeiro ou falso`; } else if (e.t === 'j') {
      if (!Array.isArray(v)) return `${k} precisa ser uma lista`;
      if (v.length > e.max) return `${k} longa demais`;
      if (!v.every((x) => ehObjetoSimples(x) && Object.keys(x).length <= 5 && Object.values(x).every((y) => typeof y === 'string' ? y.length <= (e.texto ?? 400) : Number.isInteger(y)))) return `${k} tem item inválido`;
    }
  }
  return null;
}

/** Os argumentos de uma operação: o esquema dela. */
export function conferirArgumentos(op, args) {
  if (!Object.hasOwn(ESQUEMA_DOS_ARGUMENTOS, op)) return 'operação desconhecida';
  return conferirEsquema(args, ESQUEMA_DOS_ARGUMENTOS[op]);
}

const ehTexto = (v, max) => typeof v === 'string' && v.length <= max;
const ehCommit = (v) => v === '' || (typeof v === 'string' && /^[0-9a-f]{40}$/.test(v));
const ehHash = (v) => v === '' || (typeof v === 'string' && /^[0-9a-f]{64}$/.test(v));
const MAX_TEXTO_DA_RESPOSTA = 200_000;

/** O resultado de uma operação, conferido pelo lado que o usa (cliente). @returns {string|null} o motivo, ou null se está certo */
export function conferirResultado(op, r) {
  const chaves = (esperadas) => (ehObjetoSimples(r) && Object.keys(r).length === esperadas.length && esperadas.every((k) => Object.hasOwn(r, k))) ? null : 'forma do resultado inesperada';
  switch (op) {
    case 'projetos': {
      const c = chaves(['nomes', 'copias']);
      if (c) return c;
      if (!Array.isArray(r.nomes) || r.nomes.length > 500 || !r.nomes.every((n) => typeof n === 'string' && RE_NOME_DE_PROJETO.test(n))) return 'nomes inválidos';
      const inteiro = (v) => Number.isInteger(v) && v >= 0 && v <= 1_000_000_000;
      const copiaOk = (x) => ehObjetoSimples(x) && Object.keys(x).length === 5 && ['nome', 'hashDaLista', 'data', 'arquivosCopiados', 'foraTotal'].every((k) => Object.hasOwn(x, k))
        && typeof x.nome === 'string' && RE_NOME_DE_PROJETO.test(x.nome) && r.nomes.includes(x.nome) && ehHash(x.hashDaLista) && x.hashDaLista !== '' && ehTexto(x.data, 40) && inteiro(x.arquivosCopiados) && inteiro(x.foraTotal);
      return Array.isArray(r.copias) && r.copias.length <= 500 && r.copias.every(copiaOk) ? null : 'copias inválidas';
    }
    case 'listar': case 'ler': case 'buscar':
      return chaves(['texto']) ?? (ehTexto(r.texto, MAX_TEXTO_DA_RESPOSTA) ? null : 'texto inválido');
    case 'editar':
      return chaves(['texto', 'rel', 'criou']) ?? (ehTexto(r.texto, 2000) && ehTexto(r.rel, 400) && typeof r.criou === 'boolean' ? null : 'resultado do editar inválido');
    case 'prepararProposta': {
      const c = chaves(['diff', 'arquivos', 'base', 'origem', 'sensivel']);
      if (c) return c;
      if (!ehTexto(r.diff, 320 * 1024) || !r.diff.trim()) return 'diff inválido';
      if (!Array.isArray(r.arquivos) || r.arquivos.length < 1 || r.arquivos.length > 200 || !r.arquivos.every((a) => ehTexto(a, 700))) return 'lista de arquivos inválida';
      if (!ehObjetoSimples(r.base) || Object.keys(r.base).length !== 2 || !ehCommit(r.base.commit) || !ehHash(r.base.manifesto)) return 'base inválida';
      if (!ehCommit(r.origem)) return 'origem inválida';
      return typeof r.sensivel === 'boolean' ? null : 'sensivel inválido';
    }
    case 'receberCopia': {
      const c = chaves(['fase', 'arquivos', 'bytes', 'recebidas', 'foraPorSegredo', 'hashDaLista']);
      if (c) return c;
      const inteiro = (v) => Number.isInteger(v) && v >= 0 && v <= 2_000_000_000;
      if (!['abrir', 'parte', 'fechar'].includes(r.fase) || !inteiro(r.arquivos) || !inteiro(r.bytes) || !inteiro(r.recebidas) || !ehHash(r.hashDaLista)) return 'resultado do receberCopia inválido';
      return Array.isArray(r.foraPorSegredo) && r.foraPorSegredo.length <= 50 && r.foraPorSegredo.every((x) => ehObjetoSimples(x) && ehTexto(x.arquivo, 300) && Array.isArray(x.tipos) && x.tipos.length <= 10 && x.tipos.every((t) => ehTexto(t, 60))) ? null : 'foraPorSegredo inválido';
    }
    case 'removerCopia':
      return chaves(['removida']) ?? (r.removida === true ? null : 'resultado do removerCopia inválido');
    case 'voltarABase':
      return chaves(['suja', 'restaurada']) ?? (typeof r.suja === 'boolean' && typeof r.restaurada === 'boolean' ? null : 'resultado inválido');
    case 'estado': {
      const c = chaves(['disponivel', 'interrompidas', 'git', 'acl', 'memoria', 'iniciadoEm']);
      if (c) return c;
      if (typeof r.disponivel !== 'boolean' || !ehTexto(r.iniciadoEm, 40)) return 'estado inválido';
      if (!Array.isArray(r.interrompidas) || r.interrompidas.length > 100 || !r.interrompidas.every((i) => ehObjetoSimples(i) && Object.values(i).every((v) => typeof v === 'string' && v.length <= 300))) return 'interrompidas inválidas';
      if (!ehObjetoSimples(r.git) || typeof r.git.ok !== 'boolean' || !ehTexto(r.git.motivo ?? '', 300)) return 'git inválido';
      if (!ehObjetoSimples(r.acl) || typeof r.acl.ok !== 'boolean' || !Array.isArray(r.acl.motivos) || r.acl.motivos.length > 20 || !r.acl.motivos.every((m) => ehTexto(m, 300))) return 'acl inválida';
      if (!ehObjetoSimples(r.memoria) || !Number.isInteger(r.memoria.rss) || !Number.isInteger(r.memoria.heapUsed) || !Number.isInteger(r.memoria.rssPico ?? 0)) return 'memória inválida';
      return null;
    }
    default: return 'operação desconhecida';
  }
}

// ───────────────────────── segredo, JSON canônico e MAC ─────────────────────────

/** O segredo do canal: 32 bytes em hexadecimal (64 caracteres) num arquivo. */
export function lerSegredo(arquivo) {
  const t = fs.readFileSync(arquivo, 'utf8').trim();
  if (!/^[0-9a-fA-F]{64}$/.test(t)) throw new Error('O segredo da fila precisa ter 32 bytes em hexadecimal (64 caracteres).');
  return Buffer.from(t, 'hex');
}

/** JSON com as chaves em ordem (em todos os níveis). `undefined` some. */
export function canonico(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map((x) => canonico(x === undefined ? null : x)).join(',')}]`;
  return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonico(v[k])}`).join(',')}}`;
}
const semMac = (m) => { const { mac, ...resto } = m; void mac; return resto; };
export const calcularMac = (segredo, mensagem) => crypto.createHmac('sha256', segredo).update(canonico(semMac(mensagem))).digest('hex');
/** O `mac` da mensagem confere? (timingSafeEqual, sem lançar) */
export function macConfere(segredo, mensagem) {
  try {
    if (!ehObjetoSimples(mensagem) || typeof mensagem.mac !== 'string' || !RE_MAC.test(mensagem.mac)) return false;
    const a = Buffer.from(calcularMac(segredo, mensagem), 'hex');
    const b = Buffer.from(mensagem.mac, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch { return false; }
}

// ───────────────────────── montar e validar mensagens ─────────────────────────

const SEM_UNDEFINED = (o) => JSON.parse(JSON.stringify(o ?? {}));

/** Monta um pedido assinado. */
export function montarPedido({ op, args = {}, segredo, agora = () => new Date(), id = crypto.randomUUID(), nonce = crypto.randomBytes(16).toString('hex') }) {
  const m = { v: VERSAO, id, nonce, ts: agora().toISOString(), op, args: SEM_UNDEFINED(args) };
  return { ...m, mac: calcularMac(segredo, m) };
}

/** Monta uma resposta assinada (a do `erro` leva { mensagem, expor }). */
export function montarResposta({ id, nonce, ok, resultado, erro, segredo, agora = () => new Date() }) {
  const m = { v: VERSAO, id, nonce, ts: agora().toISOString(), ok: ok === true, ...(ok === true ? { resultado } : { erro }) };
  return { ...m, mac: calcularMac(segredo, m) };
}

function tsDentroDaJanela(ts, agoraMs) {
  if (typeof ts !== 'string' || !RE_TS.test(ts)) return false;
  const t = Date.parse(ts);
  return Number.isFinite(t) && Math.abs(agoraMs - t) <= JANELA_DO_TS_MS;
}

function lerJson(buf, limite) {
  if (!Buffer.isBuffer(buf)) return { motivo: 'tamanho' };
  if (buf.length === 0 || buf.length > limite) return { motivo: 'tamanho' };
  try { return { obj: JSON.parse(buf.toString('utf8')) }; } catch { return { motivo: 'json' }; }
}

const exatamente = (obj, chaves) => { const k = Object.keys(obj); return k.length === chaves.length && chaves.every((c) => Object.hasOwn(obj, c)); };

/**
 * Valida um pedido lido do disco (os bytes lidos UMA vez). Nunca lança.
 * @returns {{ ok: true, pedido: object } | { ok: false, motivo: string, id: string|null, macValido: boolean }}
 */
export function validarPedido(buf, { segredo, agora = () => new Date() }) {
  const j = lerJson(buf, MAX_PEDIDO_BYTES);
  if (!j.obj) return { ok: false, motivo: j.motivo, id: null, macValido: false };
  const o = j.obj;
  const macValido = ehObjetoSimples(o) && macConfere(segredo, o);
  const id = ehObjetoSimples(o) && typeof o.id === 'string' && RE_ID.test(o.id) ? o.id : null;
  const recusa = (motivo) => ({ ok: false, motivo, id, macValido });
  if (!ehObjetoSimples(o)) return recusa('esquema');
  if (!exatamente(o, ['v', 'id', 'nonce', 'ts', 'op', 'args', 'mac'])) return recusa('esquema');
  if (o.v !== VERSAO) return recusa('versao');
  if (!id) return recusa('id');
  if (typeof o.nonce !== 'string' || !RE_NONCE.test(o.nonce)) return recusa('nonce');
  if (typeof o.op !== 'string' || !OPERACOES.includes(o.op)) return recusa('operacao');
  const e = conferirArgumentos(o.op, o.args);
  if (e) return recusa(`esquema dos argumentos (${e})`);
  if (!tsDentroDaJanela(o.ts, agora().getTime())) return recusa('ts');
  if (!macValido) return recusa('mac');
  return { ok: true, pedido: o };
}

/**
 * Valida uma resposta lida do disco, para o pedido `esperado` ({ id, nonce, op }). Nunca lança.
 * @returns {{ ok: true, resposta: object } | { ok: false, motivo: string }}
 */
export function validarResposta(buf, { segredo, agora = () => new Date(), esperado }) {
  const j = lerJson(buf, MAX_RESPOSTA_BYTES);
  if (!j.obj) return { ok: false, motivo: j.motivo };
  const o = j.obj;
  if (!ehObjetoSimples(o)) return { ok: false, motivo: 'esquema' };
  if (!exatamente(o, ['v', 'id', 'nonce', 'ts', 'ok', 'mac', o.ok === true ? 'resultado' : 'erro'])) return { ok: false, motivo: 'esquema' };
  if (o.v !== VERSAO) return { ok: false, motivo: 'versao' };
  if (o.id !== esperado.id || o.nonce !== esperado.nonce) return { ok: false, motivo: 'id' };
  if (typeof o.ok !== 'boolean') return { ok: false, motivo: 'esquema' };
  if (!tsDentroDaJanela(o.ts, agora().getTime())) return { ok: false, motivo: 'ts' };
  if (!macConfere(segredo, o)) return { ok: false, motivo: 'mac' };
  if (o.ok) {
    const e = conferirResultado(esperado.op, o.resultado);
    if (e) return { ok: false, motivo: `resultado (${e})` };
  } else if (conferirEsquema(o.erro, { mensagem: TXT(600, true), expor: { t: 'b', req: true } })) return { ok: false, motivo: 'erro' };
  return { ok: true, resposta: o };
}

// ───────────────────────── disco: pastas, links, leitura e escrita atômica ─────────────────────────

const minusculo = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
/** `filho` está dentro de `pai` (ou é o próprio `pai`)? Sem diferenciar maiúsculas no Windows. */
export function dentroDe(pai, filho) {
  const r = path.relative(minusculo(pai), minusculo(filho));
  return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
}

/** A pasta da fila (ou uma de suas pastas) não pode ser link nem junção, nem estar atrás de um. @returns {string|null} o motivo, ou null */
export function conferirPastaDaFila(pasta) {
  let st;
  try { st = fs.lstatSync(pasta); } catch { return `a pasta não existe: ${pasta}`; }
  if (st.isSymbolicLink()) return `a pasta é um link ou junção: ${pasta}`;
  if (!st.isDirectory()) return `não é uma pasta: ${pasta}`;
  let real;
  try { real = fs.realpathSync.native(pasta); } catch { return `não consegui resolver a pasta: ${pasta}`; }
  if (minusculo(path.resolve(real)) !== minusculo(path.resolve(pasta))) return `o caminho passa por link ou junção: ${pasta}`;
  return null;
}

/**
 * Lê UMA vez um arquivo da fila, para a memória: recusa link/junção, não-arquivo, realpath fora da pasta, tamanho acima do limite e arquivo trocado entre a conferência e a leitura.
 * @returns {{ ok: true, buf: Buffer } | { ok: false, motivo: 'link'|'nao-arquivo'|'tamanho'|'fora'|'trocado'|'ausente'|'erro' }}
 */
export function lerArquivoDaFila(pasta, nome, limite) {
  const p = path.join(pasta, nome);
  let st;
  try { st = fs.lstatSync(p); } catch { return { ok: false, motivo: 'ausente' }; }
  if (st.isSymbolicLink()) return { ok: false, motivo: 'link' };
  if (!st.isFile()) return { ok: false, motivo: 'nao-arquivo' };
  if (st.size > limite) return { ok: false, motivo: 'tamanho' };
  try {
    const real = fs.realpathSync.native(p);
    if (!dentroDe(fs.realpathSync.native(pasta), real) || path.dirname(minusculo(real)) !== minusculo(fs.realpathSync.native(pasta))) return { ok: false, motivo: 'fora' };
  } catch { return { ok: false, motivo: 'erro' }; }
  let fd;
  try {
    fd = fs.openSync(p, 'r');
    const f = fs.fstatSync(fd);
    if (!f.isFile()) return { ok: false, motivo: 'nao-arquivo' };
    if (st.ino && f.ino && st.ino !== f.ino) return { ok: false, motivo: 'trocado' };
    const buf = Buffer.alloc(Math.min(f.size, limite) + 1);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    if (n > limite) return { ok: false, motivo: 'tamanho' };
    return { ok: true, buf: buf.subarray(0, n) };
  } catch { return { ok: false, motivo: 'erro' }; } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* inofensivo */ } }
  }
}

/** Grava `<id>.<aleatório>.tmp` na MESMA pasta, publica com hard link (nunca sobrescreve: EEXIST) e apaga o temporário. */
export function publicarArquivo(pasta, nomeFinal, conteudo) {
  const final = path.join(pasta, nomeFinal);
  const tmp = path.join(pasta, `${nomeFinal.replace(/\.json$/, '')}.${crypto.randomBytes(8).toString('hex')}.tmp`);
  fs.writeFileSync(tmp, conteudo, { flag: 'wx' });
  try { fs.linkSync(tmp, final); } finally { try { fs.unlinkSync(tmp); } catch { /* inofensivo */ } }
  return final;
}

/** Os nomes `<uuid>.json` de uma pasta da fila (só `.json`; `.tmp` e o resto são ignorados). */
export function nomesDeMensagens(pasta) {
  try { return fs.readdirSync(pasta).filter((n) => RE_ID.test(n.slice(0, -5)) && n.endsWith('.json')).sort(); } catch { return []; }
}
/** Todos os `.json` (inclusive os de nome estranho), para o log do que foi recusado. */
export function outrosJson(pasta) {
  try { return fs.readdirSync(pasta).filter((n) => n.endsWith('.json') && !(RE_ID.test(n.slice(0, -5)))); } catch { return []; }
}

/** Reivindica um pedido: cria `<pasta>/<id>` com 'wx'. true = é seu; false = já reivindicado. */
export function reivindicar(pastaDeReivindicados, id) {
  if (!RE_ID.test(id)) return false;
  try { fs.closeSync(fs.openSync(path.join(pastaDeReivindicados, id), 'wx')); return true; } catch (err) {
    if (err?.code === 'EEXIST') return false;
    throw err;
  }
}

/** O registro persistido de ids usados (estado\ids-usados.json), podado depois de 10 min. `usar(id)` devolve false se o id já foi usado. */
export function criarRegistroDeIds(arquivo, { agora = () => Date.now(), validadeMs = VALIDADE_DOS_IDS_MS } = {}) {
  let mapa = null;
  const carregar = () => {
    if (mapa) return mapa;
    mapa = {};
    try { const j = JSON.parse(fs.readFileSync(arquivo, 'utf8')); if (ehObjetoSimples(j)) for (const [k, v] of Object.entries(j)) if (RE_ID.test(k) && Number.isFinite(v)) mapa[k] = v; } catch { /* sem registro */ }
    return mapa;
  };
  const podar = () => { const corte = agora() - validadeMs; for (const [k, v] of Object.entries(carregar())) if (v < corte) delete mapa[k]; };
  const gravar = () => {
    const tmp = `${arquivo}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(mapa));
    fs.renameSync(tmp, arquivo);
  };
  return {
    usar(id) {
      podar();
      if (Object.hasOwn(mapa, id)) return false;
      mapa[id] = agora();
      gravar();
      return true;
    },
    ja: (id) => Object.hasOwn(carregar(), id),
    tamanho: () => Object.keys(carregar()).length,
  };
}

/** Apaga, sem seguir link, os arquivos de uma pasta cujo nome casa com `casa` e que têm mais de `idadeMs`. Devolve quantos. */
export function apagarAntigos(pasta, { idadeMs, casa = () => true, agora = () => Date.now() }) {
  let n = 0;
  let nomes = [];
  try { nomes = fs.readdirSync(pasta); } catch { return 0; }
  for (const nome of nomes) {
    if (!casa(nome)) continue;
    const p = path.join(pasta, nome);
    try {
      const st = fs.lstatSync(p);
      if (!st.isFile() || st.isSymbolicLink()) continue;
      if (agora() - st.mtimeMs < idadeMs) continue;
      fs.unlinkSync(p);
      n += 1;
    } catch { /* inofensivo */ }
  }
  return n;
}
