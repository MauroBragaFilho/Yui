/**
 * Extração de texto de documentos do Office (docx, xlsx, pptx e as versões com macro). Só node:zlib, sem dependência nova e sem rede.
 *
 * O arquivo é um zip de XMLs. As partes são achadas pelos .rels (nunca pelo nome fixo, que só vale quando não há .rels). A leitura do XML é uma
 * passada com indexOf: custo linear, sem recursão e sem regex com retrocesso, porque o arquivo pode vir de qualquer pessoa. Roda dentro do
 * officeProcesso.js (ver office.js), nunca no processo principal.
 */
import { inflateRaw } from 'node:zlib';
import { promisify } from 'node:util';

const inflar = promisify(inflateRaw);

const MAX_PARTE = 20 * 1024 * 1024;
const MAX_SOMA = 40 * 1024 * 1024;
const MAX_ENTRADAS = 5000;
export const MAX_TEXTO = 300_000;
const MAX_ABAS = 20;
const MAX_LINHAS = 5000;
const MAX_COLUNAS = 60;
const MAX_CELULA = 2000;
const MAX_ANINHAMENTO = 50;
const MAX_ATRIBUTOS = 200;
const MAX_ATRIBUTO = 4096;
const MAX_RELACOES = 10_000;
const SEM_RESULTADO = '(fórmula sem resultado salvo)';

const falha = (motivo) => Object.assign(new Error(motivo), { motivo });

// ── zip ──

function abrirZip(buf) {
  let fim = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { fim = i; break; }
  if (fim < 0) throw falha('recusado');
  const total = buf.readUInt16LE(fim + 10);
  let p = buf.readUInt32LE(fim + 16);
  if (total > MAX_ENTRADAS) throw falha('recusado');
  const mapa = new Map(); // nome em minúsculas: o Office não diferencia
  for (let i = 0; i < total; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw falha('recusado');
    const n = buf.readUInt16LE(p + 28);
    if (p + 46 + n > buf.length) throw falha('recusado');
    const nome = buf.toString('utf8', p + 46, p + 46 + n).replace(/\\/g, '/').toLowerCase();
    mapa.set(nome, { cifrado: buf.readUInt16LE(p + 8) & 1, metodo: buf.readUInt16LE(p + 10), tam: buf.readUInt32LE(p + 20), em: buf.readUInt32LE(p + 42) });
    p += 46 + n + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }

  let soma = 0; // o que saiu de verdade, nunca o tamanho que o zip declara
  const tem = (nome) => mapa.has(nome.toLowerCase());
  /** O XML da parte, ou null se ela não existe. */
  const parte = async (nome) => {
    const e = mapa.get(nome.toLowerCase());
    if (!e) return null;
    if (e.cifrado) throw falha('senha');
    if (e.em + 30 > buf.length || buf.readUInt32LE(e.em) !== 0x04034b50) throw falha('recusado');
    const ini = e.em + 30 + buf.readUInt16LE(e.em + 26) + buf.readUInt16LE(e.em + 28);
    if (ini + e.tam > buf.length) throw falha('recusado');
    const dados = buf.subarray(ini, ini + e.tam);
    const teto = Math.min(MAX_PARTE, MAX_SOMA - soma);
    if (teto <= 0) throw falha('longo');
    let x;
    if (e.metodo === 0) x = dados;
    else if (e.metodo === 8) {
      try { x = await inflar(dados, { maxOutputLength: teto }); } catch (err) { throw falha(err?.code === 'ERR_BUFFER_TOO_LARGE' ? 'longo' : 'recusado'); }
    } else throw falha('recusado');
    if (x.length > teto) throw falha('longo');
    soma += x.length;
    if (x[0] === 0xff && x[1] === 0xfe) return x.toString('utf16le', 2);
    if (x[0] === 0xfe && x[1] === 0xff) return Buffer.from(x.subarray(2, x.length - (x.length % 2))).swap16().toString('utf16le');
    return x.toString('utf8');
  };
  /** Parte que pode faltar sem derrubar a leitura: quebrada vira null. Senha e limite continuam valendo. */
  const opcional = async (nome) => {
    try { return await parte(nome); } catch (err) { if (err?.motivo === 'recusado') return null; throw err; }
  };
  return { tem, parte, opcional, nomes: () => [...mapa.keys()] };
}

// ── XML ──

const ENTIDADES = new Map([['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"]]);
const desescapar = (s) => (s.includes('&')
  ? s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/gi, (_, h, d, n) => {
    if (n) return ENTIDADES.get(n.toLowerCase());
    const c = parseInt(h ?? d, h ? 16 : 10);
    return (c >= 32 && c <= 0x10ffff) || c === 9 || c === 10 ? String.fromCodePoint(c) : ' ';
  })
  : s);

/** Uma passada, só indexOf: devolve { texto } e { tag, fecha, so, attrs } (nome da tag sem o prefixo). */
function* andar(xml) {
  let i = 0;
  for (;;) {
    const a = xml.indexOf('<', i);
    if (a < 0) return;
    if (a > i) yield { texto: xml.slice(i, a) };
    if (xml.startsWith('<!--', a)) { const f = xml.indexOf('-->', a); if (f < 0) return; i = f + 3; continue; }
    if (xml.startsWith('<![CDATA[', a)) {
      const f = xml.indexOf(']]>', a);
      if (f < 0) return;
      yield { texto: xml.slice(a + 9, Math.min(f, a + 10 + MAX_TEXTO)).replaceAll('&', '&amp;') };
      i = f + 3;
      continue;
    }
    const b = xml.indexOf('>', a);
    if (b < 0) return;
    i = b + 1;
    const c = xml.charCodeAt(a + 1);
    if (c === 33 || c === 63) continue;
    const fecha = c === 47;
    const so = xml.charCodeAt(b - 1) === 47;
    let e = a + (fecha ? 2 : 1);
    let s = e;
    while (e < b) { const k = xml.charCodeAt(e); if (k <= 32 || k === 47) break; if (k === 58) s = e + 1; e++; }
    yield { tag: xml.slice(s, e), fecha, so, attrs: fecha ? '' : xml.slice(e, so ? b - 1 : b) };
  }
}

function atributos(s) {
  const mapa = new Map();
  let i = 0;
  while (mapa.size < MAX_ATRIBUTOS) {
    const igual = s.indexOf('=', i);
    if (igual < 0) break;
    let f = igual;
    while (f > i && s.charCodeAt(f - 1) <= 32) f--;
    let ini = f;
    while (ini > i && s.charCodeAt(ini - 1) > 32) ini--;
    let q = igual + 1;
    while (q < s.length && s.charCodeAt(q) <= 32) q++;
    const aspas = s[q];
    if (aspas !== '"' && aspas !== "'") { i = igual + 1; continue; }
    const fim = s.indexOf(aspas, q + 1);
    if (fim < 0) break;
    mapa.set(s.slice(ini, f), s.slice(q + 1, Math.min(fim, q + 1 + MAX_ATRIBUTO)));
    i = fim + 1;
  }
  return mapa;
}

/** Atributo pelo nome, com ou sem prefixo; '' se não houver. */
function atr(t, nome) {
  const mapa = atributos(t.attrs);
  let v = mapa.get(nome);
  if (v === undefined) for (const [k, x] of mapa) if (k.endsWith(`:${nome}`)) { v = x; break; }
  return v === undefined ? '' : desescapar(v);
}

/** O r:id (com prefixo), que não se confunde com o id sem prefixo. */
function idDaRelacao(t) {
  for (const [k, v] of atributos(t.attrs)) if (k.endsWith(':id')) return desescapar(v);
  return '';
}

// ── partes e relações ──

const pastaDe = (nome) => nome.slice(0, nome.lastIndexOf('/') + 1);

function resolver(pasta, alvo) {
  const a = alvo.replace(/\\/g, '/');
  const saida = [];
  for (const seg of (a.startsWith('/') ? a : pasta + a).split('/')) {
    if (seg === '..') saida.pop();
    else if (seg && seg !== '.') saida.push(seg);
  }
  return saida.join('/');
}

/** As relações de uma parte ('' = o pacote), ou null se não há .rels legível. Link externo é ignorado: nada de rede. */
async function relacoes(zip, nome) {
  const pasta = pastaDe(nome);
  const xml = await zip.opcional(`${pasta}_rels/${nome.slice(pasta.length)}.rels`);
  if (xml === null) return null;
  const lista = [];
  for (const t of andar(xml)) {
    if (t.tag !== 'Relationship' || t.fecha) continue;
    if (atr(t, 'TargetMode').toLowerCase() === 'external') continue;
    const tipo = atr(t, 'Type');
    lista.push({ id: atr(t, 'Id'), tipo: tipo.slice(tipo.lastIndexOf('/') + 1), alvo: resolver(pasta, atr(t, 'Target')) });
    if (lista.length >= MAX_RELACOES) break;
  }
  return lista;
}

/** As partes de um tipo, pelas relações; sem .rels, o nome fixo. */
const porTipo = (rels, tipo, pasta, fixo) => (rels ? [...new Set(rels.filter((r) => r.tipo === tipo).map((r) => r.alvo))] : [pasta + fixo]);

// ── numeração do Word ──

const inteiro = (s, padrao) => { const n = Number.parseInt(s, 10); return Number.isFinite(n) ? n : padrao; };

function lerEstilos(xml) {
  const estilos = new Map();
  let padrao = '';
  let atual = null;
  for (const t of andar(xml ?? '')) {
    if (t.tag === undefined) continue;
    if (t.tag === 'style') {
      atual = null;
      if (t.fecha || t.so) continue;
      const id = atr(t, 'styleId');
      atual = { numId: null, ilvl: null, base: '' };
      estilos.set(id, atual);
      if (atr(t, 'type') === 'paragraph' && /^(1|true|on)$/.test(atr(t, 'default'))) padrao = id;
    } else if (atual && !t.fecha) {
      if (t.tag === 'basedOn') atual.base = atr(t, 'val');
      else if (t.tag === 'numId') atual.numId = atr(t, 'val');
      else if (t.tag === 'ilvl') atual.ilvl = inteiro(atr(t, 'val'), 0);
    }
  }
  return { estilos, padrao };
}

/** numId e ilvl que o estilo dá ao parágrafo, subindo pelo basedOn. */
function doEstilo(estilos, id) {
  let numId = null;
  let ilvl = null;
  const vistos = new Set();
  for (let e = estilos.get(id); e && !vistos.has(e) && vistos.size < 30; e = estilos.get(e.base)) {
    vistos.add(e);
    numId ??= e.numId;
    ilvl ??= e.ilvl;
  }
  return { numId, ilvl };
}

function lerNumeracao(xml) {
  const abstratos = new Map();
  const nums = new Map();
  let abstrato = null;
  let num = null;
  let troca = null;
  let nivel = null;
  for (const t of andar(xml ?? '')) {
    if (t.tag === undefined) continue;
    if (t.fecha) {
      if (t.tag === 'abstractNum') abstrato = null;
      else if (t.tag === 'num') num = null;
      else if (t.tag === 'lvlOverride') troca = null;
      else if (t.tag === 'lvl') nivel = null;
      continue;
    }
    if (t.tag === 'abstractNum' && !t.so) { abstrato = { niveis: new Map(), ligacao: '' }; abstratos.set(atr(t, 'abstractNumId'), abstrato); }
    else if (t.tag === 'num' && !t.so) { num = { abs: '', trocas: new Map() }; nums.set(atr(t, 'numId'), num); }
    else if (t.tag === 'abstractNumId' && num) num.abs = atr(t, 'val');
    else if (t.tag === 'numStyleLink' && abstrato) abstrato.ligacao = atr(t, 'val');
    else if (t.tag === 'lvlOverride' && num) {
      const o = { start: null, nivel: null };
      num.trocas.set(inteiro(atr(t, 'ilvl'), 0), o);
      troca = t.so ? null : o;
    } else if (t.tag === 'startOverride' && troca) troca.start = inteiro(atr(t, 'val'), 0);
    else if (t.tag === 'lvl' && !t.so) {
      const i = inteiro(atr(t, 'ilvl'), 0);
      nivel = { start: 0, fmt: 'decimal', texto: '', estilo: '', legal: false, restart: null, colado: false };
      if (troca) troca.nivel = nivel;
      else if (abstrato) abstrato.niveis.set(i, nivel);
    } else if (nivel) {
      if (t.tag === 'start') nivel.start = inteiro(atr(t, 'val'), 0);
      else if (t.tag === 'numFmt') nivel.fmt = atr(t, 'val');
      else if (t.tag === 'lvlText') nivel.texto = atr(t, 'val').slice(0, 60);
      else if (t.tag === 'pStyle') nivel.estilo = atr(t, 'val');
      else if (t.tag === 'isLgl') nivel.legal = !/^(0|false|off)$/.test(atr(t, 'val'));
      else if (t.tag === 'lvlRestart') nivel.restart = inteiro(atr(t, 'val'), null);
      else if (t.tag === 'suff') nivel.colado = atr(t, 'val') === 'nothing';
    }
  }
  return { abstratos, nums };
}

const ROMANOS = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
function romano(n) {
  if (n < 1 || n > 3999) return String(n);
  let r = '';
  for (const [v, s] of ROMANOS) while (n >= v) { r += s; n -= v; }
  return r;
}
const letra = (n) => (n < 1 || n > 780 ? String(n) : String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.ceil(n / 26)));
const FORMATOS = new Map([
  ['decimal', String],
  ['decimalZero', (n) => (n < 10 ? `0${n}` : String(n))],
  ['lowerLetter', letra],
  ['upperLetter', (n) => letra(n).toUpperCase()],
  ['lowerRoman', romano],
  ['upperRoman', (n) => romano(n).toUpperCase()],
  ['ordinal', (n) => `${n}º`],
  ['none', () => ''],
]);

/** Devolve a função que dá o rótulo ("1. ", "a) ", "- ") de cada parágrafo, na ordem do documento. Cada chamada conta do zero. */
function numerador({ abstratos, nums, estilos, padrao }, avisos) {
  const contadores = new Map(); // por abstractNum, um contador por nível
  const usadas = new Set(); // startOverride já aplicado
  return (par) => {
    const estilo = par.estilo || padrao;
    const herdado = doEstilo(estilos, estilo);
    const numId = par.numId ?? herdado.numId;
    if (!numId || numId === '0') return '';
    const num = nums.get(numId);
    let absId = num?.abs;
    let abs = abstratos.get(absId);
    if (abs && !abs.niveis.size && abs.ligacao) {
      absId = nums.get(doEstilo(estilos, abs.ligacao).numId)?.abs;
      abs = abstratos.get(absId);
    }
    let ilvl = par.ilvl ?? herdado.ilvl;
    if (ilvl === null && abs) for (const [i, n] of abs.niveis) if (n.estilo === estilo) { ilvl = i; break; }
    ilvl = Math.min(Math.max(ilvl ?? 0, 0), 8);
    const doNivel = (i) => num?.trocas.get(i)?.nivel ?? abs?.niveis.get(i);
    const inicio = (i) => num.trocas.get(i)?.start ?? doNivel(i)?.start ?? 0;
    const nivel = doNivel(ilvl);
    if (!num || !nivel) { avisos.add('numeracao'); return ''; }

    let c = contadores.get(absId);
    if (!c) { c = []; contadores.set(absId, c); }
    const chave = `${numId}:${ilvl}`;
    if (num.trocas.get(ilvl)?.start != null && !usadas.has(chave)) { usadas.add(chave); c[ilvl] = inicio(ilvl); }
    else c[ilvl] = c[ilvl] === undefined ? inicio(ilvl) : c[ilvl] + 1;
    for (let j = ilvl + 1; j < 9; j++) {
      const r = doNivel(j)?.restart ?? null;
      if (r === null || (r !== 0 && ilvl < r)) c[j] = undefined;
    }

    if (nivel.fmt === 'bullet') return '- ';
    const rotulo = nivel.texto.replace(/%([1-9])/g, (_, d) => {
      const i = d - 1;
      const fmt = nivel.legal ? 'decimal' : doNivel(i)?.fmt ?? 'decimal';
      const formatar = FORMATOS.get(fmt);
      if (!formatar) avisos.add('numeracao'); // formato que não sei escrever: sai em algarismos
      return (formatar ?? String)(c[i] ?? inicio(i));
    });
    return rotulo ? rotulo + (nivel.colado ? '' : ' ') : '';
  };
}

// ── parágrafos e tabelas (Word e PowerPoint) ──

// O que não faz parte do texto como ele está hoje
const FORA = new Set(['Fallback', 'moveFrom', 'del', 'tabs', 'tabLst', 'pPrChange', 'rPrChange', 'tblPrChange', 'trPrChange', 'tcPrChange', 'sectPrChange', 'numberingChange']);

// Inserir > Símbolo grava a fonte e o código da letra, não o caractere
const SIMBOLOS = {
  wingdings: { 'a8': '☐', '6f': '☐', 'fe': '☑', 'fd': '☒', '78': '☒', 'fc': '✓', 'fb': '✗', 'e0': '→', 'f0': '→', '6c': '●', '6e': '■', 'a7': '▪', 'd8': '➢' },
  'wingdings 2': { 'a3': '☐', '52': '☑', '51': '☒', '53': '☒', '54': '☒', '50': '✓', '4f': '✗' },
  symbol: { 'b3': '≥', 'a3': '≤', 'b9': '≠', 'b1': '±', 'b4': '×', 'b8': '÷', 'bb': '≈', 'ae': '→', 'b0': '°', 'a5': '∞', 'd6': '√', 'b7': '•', '6d': 'μ', '70': 'π', '61': 'α', '62': 'β', '44': 'Δ', '53': 'Σ', '57': 'Ω' },
};
function simbolo(t) {
  const codigo = Number.parseInt(atr(t, 'char'), 16);
  const doMapa = SIMBOLOS[atr(t, 'font').trim().toLowerCase()]?.[(codigo & 0xff).toString(16)];
  if (doMapa) return doMapa;
  return codigo > 32 && codigo < 0xd800 ? String.fromCodePoint(codigo) : '[símbolo]'; // as fontes de símbolo usam F000 em diante
}

const entreParenteses = (c) => (/^[\p{L}\p{N}.,%]*$/u.test(c) ? c : `(${c})`);
const soUmTermo = (c) => (/^(?:\p{L}|[\d.,]*)$/u.test(c) ? c : `(${c})`); // 1/(2a) não é 1/2a
/** As partes de uma equação que mudam o valor quando somem: 1/2 não é 12, e 10^3 não é 103. */
const EQUACAO = {
  num: entreParenteses, den: (c) => `/${soUmTermo(c)}`, sup: (c) => (c ? `^${soUmTermo(c)}` : ''), sub: (c) => (c ? `_${entreParenteses(c)}` : ''),
  deg: (c) => (c ? `[índice ${c}]` : ''), rad: (c) => `√(${c})`, mr: (c) => `${c}; `,
  d: (c, { begChr = '(', endChr = ')', sepChr = '|' }) => begChr + (sepChr && c.endsWith(sepChr) ? c.slice(0, -sepChr.length) : c) + endChr, // |x| não é (x)
  nary: (c, { chr }) => (chr ? c : `∫${c}`), // o Word só grava o sinal quando não é a integral
};
const novoParagrafo = () => ({ pedacos: [], estilo: '', numId: null, ilvl: null, apagado: false });

/** { linhas, cortado }. `rotulo(par)` dá a numeração (só Word); `semCampos` tira número de slide e data das notas. */
function paragrafos(xml, { rotulo = null, max = MAX_TEXTO, semCampos = false } = {}) {
  const linhas = [];
  const pilha = [];
  const celulas = [];
  const filas = [];
  let solto = novoParagrafo();
  let emTexto = false;
  let emPPr = false;
  let pular = 0;
  let notaFora = false;
  let lidos = 0;
  let cortado = false;
  let equacao = null; // as partes abertas da equação: { tag, em } e os sinais delas
  let sobrescrito = false;
  let noExpoente = false;
  let caixa = null; // a caixa de seleção dos formulários antigos

  const atual = () => pilha[pilha.length - 1] ?? solto;
  const emitir = (linha) => { (celulas[celulas.length - 1] ?? linhas).push(linha); };
  const fecharParagrafo = (par) => {
    const texto = par.pedacos.join('').trimEnd();
    const vazio = !texto.trim();
    const numero = rotulo && !(par.apagado && vazio) ? rotulo(par) : '';
    // o Word mostra o número mesmo em parágrafo sem texto ("CLÁUSULA 2"); marcador vazio não diz nada
    if (vazio) { if (numero && numero !== '- ') { emitir(numero.trimEnd()); lidos += numero.length; } return; }
    emitir(numero ? numero + texto.trimStart() : texto);
    lidos += numero.length + 1;
  };
  const fecharCelula = () => {
    const celula = celulas.pop();
    if (celula) filas[filas.length - 1]?.push(celula.join(' ').trim());
  };
  const fecharFila = () => {
    const fila = filas.pop();
    if (fila?.some((c) => c)) emitir(fila.join(' | '));
  };
  const empilhar = (p, x) => { if (p.length >= MAX_ANINHAMENTO) throw falha('recusado'); p.push(x); };

  for (const t of andar(xml)) {
    if (t.tag === undefined) {
      if (emTexto && !pular) {
        const comprido = t.texto.length > max;
        cortado ||= comprido;
        let s = desescapar(comprido ? t.texto.slice(0, max + 1) : t.texto);
        const expoente = sobrescrito && (noExpoente || (/^[-−–+]?\d|^[-−–+]$/.test(s) && /\d$/.test(atual().pedacos.at(-1) ?? '')));
        if (expoente && !noExpoente) s = `^${s}`; // "10³" com formatação não é 103, e 10⁻³ não é 10-3
        noExpoente = expoente;
        atual().pedacos.push(s);
        lidos += s.length;
      }
    } else if (FORA.has(t.tag) || (semCampos && t.tag === 'fld')) {
      if (!t.so) pular = Math.max(0, pular + (t.fecha ? -1 : 1));
      else if (emPPr && !pular && (t.tag === 'del' || t.tag === 'moveFrom')) atual().apagado = true; // a marca do parágrafo foi apagada
    } else if ((t.tag === 'footnote' || t.tag === 'endnote') && !t.so) {
      if (!t.fecha && /separator|continuation/i.test(atr(t, 'type'))) { notaFora = true; pular++; }
      else if (t.fecha && notaFora) { notaFora = false; pular--; }
    } else if (pular) {
      continue;
    } else if (t.tag === 't') emTexto = !t.fecha && !t.so;
    else if (t.tag === 'r') sobrescrito = false;
    else if (t.tag === 'vertAlign') sobrescrito = !emPPr && atr(t, 'val') === 'superscript';
    else if (t.tag === 'rPr' && t.attrs.includes('baseline')) sobrescrito = inteiro(atr(t, 'baseline'), 0) > 0;
    else if (t.tag === 'sym' && !t.fecha) { atual().pedacos.push(simbolo(t)); lidos++; }
    else if (t.tag === 'checkBox') {
      if (!t.fecha && !t.so) caixa = { marcada: false };
      else if (caixa) { atual().pedacos.push(caixa.marcada ? '☒' : '☐'); lidos++; caixa = null; }
    } else if (caixa && !t.fecha && (t.tag === 'default' || t.tag === 'checked')) caixa.marcada = !/^(?:0|false|off)$/.test(atr(t, 'val')); // o "checked" vem depois e vale mais
    else if (t.tag === 'oMath') equacao = t.fecha || t.so ? null : [];
    else if (equacao && Object.hasOwn(EQUACAO, t.tag)) {
      const { pedacos } = atual();
      if (!t.fecha && !t.so) { if (equacao.length >= MAX_ANINHAMENTO) throw falha('recusado'); equacao.push({ tag: t.tag, em: pedacos.length }); }
      else if (t.fecha && equacao.at(-1)?.tag === t.tag) {
        const parte = equacao.pop();
        pedacos.push(EQUACAO[t.tag](pedacos.splice(parte.em).join(''), parte));
        lidos += 4;
      }
    } else if (equacao && t.tag === 'e' && !t.so) {
      const dentro = equacao.at(-1);
      const s = t.fecha ? { mr: ' ', d: dentro?.sepChr ?? '|' }[dentro?.tag] : dentro?.tag === 'nary' ? ' ' : '';
      if (s) { atual().pedacos.push(s); lidos++; }
    } else if (equacao?.length && !t.fecha && /^(?:chr|begChr|endChr|sepChr)$/.test(t.tag)) {
      const dentro = equacao.at(-1);
      dentro[t.tag] = atr(t, 'val').slice(0, 2);
      if (t.tag === 'chr' && dentro.tag === 'nary') { atual().pedacos.push(dentro.chr); lidos++; }
    }
    else if (t.tag === 'pPr') emPPr = !t.fecha && !t.so;
    else if (t.tag === 'pStyle') { if (emPPr) atual().estilo = atr(t, 'val'); }
    else if (t.tag === 'numId') { if (emPPr) atual().numId = atr(t, 'val'); }
    else if (t.tag === 'ilvl') { if (emPPr) atual().ilvl = inteiro(atr(t, 'val'), 0); }
    else if (t.tag === 'tab' && !t.fecha) { atual().pedacos.push('\t'); lidos++; }
    else if (t.tag === 'noBreakHyphen' && !t.fecha) { atual().pedacos.push('-'); lidos++; }
    else if ((t.tag === 'br' || t.tag === 'cr') && !t.fecha) { atual().pedacos.push(celulas.length ? ' ' : '\n'); lidos++; }
    else if (t.tag === 'p') {
      emPPr = false;
      if (t.so) fecharParagrafo(novoParagrafo());
      else if (!t.fecha) empilhar(pilha, novoParagrafo());
      else if (pilha.length) fecharParagrafo(pilha.pop());
    } else if (t.tag === 'tc') {
      lidos += 3;
      if (t.so) filas[filas.length - 1]?.push('');
      else if (!t.fecha) empilhar(celulas, []);
      else fecharCelula();
    } else if (t.tag === 'tr' && !t.so) {
      if (!t.fecha) empilhar(filas, []);
      else fecharFila();
    }
    if (lidos > max) { cortado = true; break; }
  }
  while (pilha.length) fecharParagrafo(pilha.pop());
  if (solto.pedacos.length) fecharParagrafo(solto);
  while (celulas.length) fecharCelula();
  while (filas.length) fecharFila();
  return { linhas, cortado };
}

async function word(zip, principal, xml, avisos) {
  const pasta = pastaDe(principal);
  const rels = await relacoes(zip, principal);
  const primeira = async (tipo, fixo) => {
    const nome = porTipo(rels, tipo, pasta, fixo)[0];
    return nome ? zip.opcional(nome) : null;
  };
  const xmlEstilos = await primeira('styles', 'styles.xml');
  const regras = { ...lerNumeracao(await primeira('numbering', 'numbering.xml')), ...lerEstilos(xmlEstilos) };

  const corpo = paragrafos(xml, { rotulo: numerador(regras, avisos) });
  let cortado = corpo.cortado;
  let tam = corpo.linhas.reduce((n, l) => n + l.length + 1, 0);
  const blocos = [corpo.linhas.join('\n')];

  const extras = async (titulo, tipos) => {
    const textos = new Set(); // primeira página, pares e ímpares costumam repetir
    for (const [tipo, fixo] of tipos) {
      const nomes = rels ? porTipo(rels, tipo, pasta, fixo) : zip.nomes().filter((n) => n.startsWith(pasta + tipo) && n.endsWith('.xml'));
      for (const nome of nomes) {
        if (tam > MAX_TEXTO) { cortado = true; break; }
        const parte = await zip.opcional(nome);
        if (parte === null) continue;
        const r = paragrafos(parte, { rotulo: numerador(regras, avisos), max: MAX_TEXTO - tam });
        const texto = r.linhas.join('\n');
        cortado ||= r.cortado;
        if (texto.trim() && !textos.has(texto)) { textos.add(texto); tam += texto.length + 1; }
      }
    }
    if (textos.size) blocos.push(`${titulo}\n${[...textos].join('\n')}`);
  };
  await extras('Cabeçalho e rodapé:', [['header', 'header1.xml'], ['footer', 'footer1.xml']]);
  if (rels?.some((r) => r.tipo === 'diagramData')) await extras('Diagramas (SmartArt):', [['diagramData', '']]);
  await extras('Notas:', [['footnotes', 'footnotes.xml'], ['endnotes', 'endnotes.xml']]);
  return { texto: blocos.join('\n\n'), cortado, temTexto: blocos.some((b) => b.trim()) };
}

async function powerpoint(zip, principal, xml) {
  const pasta = pastaDe(principal);
  const rels = await relacoes(zip, principal);
  let slides;
  if (rels) {
    const porId = new Map(rels.map((r) => [r.id, r.alvo]));
    slides = [];
    for (const t of andar(xml)) if (t.tag === 'sldId' && !t.fecha) { const alvo = porId.get(idDaRelacao(t)); if (alvo) slides.push(alvo); }
  } else {
    const numero = (n) => inteiro(n.slice(n.lastIndexOf('/slide') + 6), 0);
    slides = zip.nomes().filter((n) => n.startsWith(`${pasta}slides/slide`) && n.endsWith('.xml')).sort((a, b) => numero(a) - numero(b));
  }

  const blocos = [];
  let tam = 0;
  let cortado = false;
  let temTexto = false;
  let i = 0;
  for (const nome of new Set(slides)) {
    if (tam >= MAX_TEXTO) { cortado = true; break; }
    i++;
    const slide = await zip.parte(nome) ?? '';
    let oculto = false;
    for (const t of andar(slide)) if (t.tag === 'sld' && !t.fecha) { oculto = /^(0|false)$/.test(atr(t, 'show')); break; }
    const r = paragrafos(slide, { max: MAX_TEXTO - tam });
    const texto = r.linhas.join('\n');
    cortado ||= r.cortado;
    temTexto ||= !!texto.trim();
    let bloco = `Slide ${i}${oculto ? ' (oculto)' : ''}:\n${texto}`;
    const relsDoSlide = await relacoes(zip, nome) ?? [];
    for (const alvo of porTipo(relsDoSlide, 'diagramData')) { // o texto do SmartArt fica numa parte separada
      const d = paragrafos(await zip.opcional(alvo) ?? '', { max: Math.max(0, MAX_TEXTO - tam - bloco.length) });
      cortado ||= d.cortado;
      if (d.linhas.length) { temTexto = true; bloco += `\nDiagrama:\n${d.linhas.join('\n')}`; }
    }
    const notas = relsDoSlide.find((x) => x.tipo === 'notesSlide');
    const xmlNotas = notas ? await zip.opcional(notas.alvo) : null;
    if (xmlNotas !== null) {
      const n = paragrafos(xmlNotas, { max: Math.max(0, MAX_TEXTO - tam - bloco.length), semCampos: true });
      const textoNotas = n.linhas.join('\n');
      cortado ||= n.cortado;
      if (textoNotas.trim()) { temTexto = true; bloco += `\nNotas do slide ${i}:\n${textoNotas}`; }
    }
    blocos.push(bloco);
    tam += bloco.length + 2;
  }
  return { texto: blocos.join('\n\n'), cortado, temTexto };
}

// ── Excel ──

const FORMATOS_PRONTOS = new Map([
  [9, '0%'], [10, '0.00%'], [14, 'dd/mm/yyyy'], [15, 'd-mmm-yy'], [16, 'd-mmm'], [17, 'mmm-yy'], [18, 'h:mm AM/PM'], [19, 'h:mm:ss AM/PM'],
  [20, 'h:mm'], [21, 'h:mm:ss'], [22, 'd/m/yy h:mm'], [45, 'mm:ss'], [46, '[h]:mm:ss'], [47, 'mm:ss.0'],
]);

/** A moeda ou a unidade que o formato escreve em volta do número ("US$", "kg"): [antes, depois]. */
function emVolta(itens) {
  const primeiro = itens.findIndex((x) => x.c && '0#?'.includes(x.c));
  if (primeiro < 0) return ['', ''];
  const ultimo = itens.findLastIndex((x) => x.c && '0#?'.includes(x.c));
  if (itens[ultimo + 1]?.c === ',') return ['', '']; // mostra em milhares ou milhões: o valor guardado é outro
  const junta = (lista) => lista.map((x) => (/^[-()]$/.test(x.lit) ? ' ' : x.lit ?? (/\p{Sc}/u.test(x.c) ? x.c : ' '))).join('').replace(/\s+/g, ' ').trim();
  return [itens.slice(0, primeiro), itens.slice(ultimo + 1)].map(junta).map((s) => (/[\p{L}\p{Sc}°]/u.test(s) ? s.slice(0, 30) : ''));
}

/** As seções do código de formato ("positivo;negativo", ou com condição: "[<=9999999999](00) 0000-0000;(00) 00000-0000"). */
function formato(codigo) {
  const s = String(codigo ?? '').slice(0, 255);
  const secoes = [];
  for (let i = 0; i >= 0 && i <= s.length && secoes.length < 3;) { const r = secao(s, i); secoes.push(r); i = r.fim; }
  return secoes;
}

const COMPARA = { '<': (a, b) => a < b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '>=': (a, b) => a >= b, '=': (a, b) => a === b, '<>': (a, b) => a !== b };
/** A seção que vale para este número. */
function secaoPara(n, secoes) {
  if (secoes.some((x) => x.condicao)) return secoes.find((x) => !x.condicao || COMPARA[x.condicao[0]](n, x.condicao[1])) ?? secoes[0];
  return n < 0 && !secoes[0]?.tipo && secoes[1]?.tipo === '' ? secoes[1] : secoes[0];
}

/** Uma seção, a partir de `i`: { tipo: '', '%', 'data', 'hora', 'datahora', 'decorrido' ou 'zeros', condicao, fim: onde a próxima começa, ou -1 }. */
function secao(s, i) {
  let condicao = null;
  let fim = -1;
  const pronta = (x) => ({ ...x, condicao, fim });
  const itens = []; // { c } = caractere de formato; { lit } = texto fixo
  let decorrido = '';
  for (; i < s.length; i++) {
    const c = s[i];
    if (c === ';') { fim = i + 1; break; }
    if (c === '"') { let f = s.indexOf('"', i + 1); if (f < 0) f = s.length; itens.push({ lit: s.slice(i + 1, f) }); i = f; }
    else if (c === '\\') itens.push({ lit: s[++i] ?? '' });
    else if (c === '_') { i++; itens.push({ lit: ' ' }); }
    else if (c === '*') i++;
    else if (c === '[') {
      const f = s.indexOf(']', i + 1);
      if (f < 0) break;
      const dentro = s.slice(i + 1, f).toLowerCase();
      if (/^(h+|m+|s+)$/.test(dentro)) decorrido = dentro;
      else if (dentro[0] === '$') itens.push({ lit: s.slice(i + 2, f).split('-')[0] }); // [$US$-409]
      const m = /^([<>]=?|<>|=)(-?\d+(?:\.\d+)?)$/.exec(dentro);
      if (m) condicao = [m[1], Number(m[2])];
      i = f;
    } else itens.push({ c });
  }
  const soltos = itens.map((x) => x.c ?? '').join('').toLowerCase();
  if (decorrido) return pronta({ tipo: 'decorrido', unidade: decorrido, soltos });
  if (soltos.includes('%')) return pronta({ tipo: '%' });
  const dia = /[dy]/.test(soltos);
  const hora = /[hs]/.test(soltos);
  if (dia || hora) return pronta({ tipo: dia && hora ? 'datahora' : dia ? 'data' : 'hora', soltos });
  if (soltos.includes('m')) return pronta({ tipo: 'data', soltos });
  if (soltos.split('0').length > 2 && !/[.,e?@]/.test(soltos)) return pronta({ tipo: 'zeros', itens });
  const [antes, depois] = emVolta(itens);
  return pronta({ tipo: '', antes, depois, comSinal: itens.some((x) => /^[-(]$/.test(x.lit ?? x.c)) });
}

const dois = (n) => String(n).padStart(2, '0');

/** Aplica zeros e separadores (CPF, CEP, CNPJ): os algarismos entram da direita para a esquerda. */
function comZeros(n, itens) {
  const digitos = String(Math.abs(Math.round(n)));
  const primeiro = itens.findIndex((x) => x.c === '0' || x.c === '#');
  const saida = [];
  let p = digitos.length;
  for (let k = itens.length - 1; k >= 0; k--) {
    const { c, lit } = itens[k];
    if (c === '0') saida.push(p > 0 ? digitos[--p] : '0');
    else if (c === '#') saida.push(p > 0 ? digitos[--p] : '');
    else saida.push(lit ?? c);
    if (k === primeiro && p > 0) { saida.push(digitos.slice(0, p)); p = 0; }
  }
  return (n < 0 ? '-' : '') + saida.reverse().join('');
}

function numero(v, secoes = [], d1904) {
  const n = Number(v);
  if (v === '' || !Number.isFinite(n)) return v;
  const f = secaoPara(n, secoes);
  const geral = (x = n) => String(Number(x.toPrecision(15))).replace('.', ',');
  const tipo = f?.tipo ?? '';
  if (tipo === '%') return `${String(Number((n * 100).toPrecision(12))).replace('.', ',')}%`;
  if (tipo === 'zeros') return Number.isSafeInteger(n) ? comZeros(n, f.itens) : geral();
  if (tipo === 'decorrido') {
    const total = Math.round(Math.abs(n) * 86400);
    if (!Number.isSafeInteger(total)) return geral();
    const sinal = n < 0 ? '-' : '';
    const u = f.unidade[0];
    const casas = (x) => String(x).padStart(f.unidade.length, '0');
    const segundos = f.soltos.includes('s') ? `:${dois(total % 60)}` : '';
    if (u === 's') return sinal + casas(total);
    if (u === 'm') return sinal + casas(Math.floor(total / 60)) + segundos;
    return `${sinal}${casas(Math.floor(total / 3600))}:${dois(Math.floor(total / 60) % 60)}${segundos}`;
  }
  if (!tipo) {
    // "A receber "0;"A pagar "0 e 0 "C";0 "D": o texto do negativo faz o papel do sinal
    const falaPeloSinal = n < 0 && f === secoes[1] && !f.comSinal && f.antes + f.depois !== secoes[0].antes + secoes[0].depois;
    return [f?.antes, geral(falaPeloSinal ? -n : n), f?.depois].filter(Boolean).join(' ');
  }
  if (n < 0 || n >= 2958466) return geral();
  // o Excel acha que 1900 foi bissexto: antes de março de 1900 o número de série anda um dia atrás
  const ajuste = d1904 ? 1462 : n >= 1 && n < 60 ? 1 : 0;
  const s = new Date(Math.round((n + ajuste - 25569) * 86400) * 1000).toISOString();
  const data = `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;
  if (tipo === 'data') return data;
  const comSegundos = f.soltos.includes('s');
  if (tipo === 'hora' && comSegundos && !f.soltos.includes('h')) return s.slice(14, 19);
  const hora = s.slice(11, comSegundos ? 19 : 16);
  return tipo === 'hora' ? hora : `${data} ${hora}`;
}

function textosCompartilhados(xml) {
  const textos = [];
  let s = null;
  let no = false;
  let fonetico = false;
  for (const t of andar(xml ?? '')) {
    if (t.tag === undefined) { if (s !== null && no && !fonetico && s.length <= MAX_CELULA * 8) s += t.texto.slice(0, MAX_CELULA * 8); }
    else if (t.tag === 'si') {
      if (t.so) textos.push('');
      else if (!t.fecha) s = '';
      else if (s !== null) { textos.push(desescapar(s)); s = null; }
    } else if (t.tag === 't') no = !t.fecha && !t.so;
    else if (t.tag === 'rPh') fonetico = !t.fecha && !t.so;
  }
  return textos;
}

function estilosDaPlanilha(xml) {
  const codigos = new Map();
  const estilos = [];
  let emCodigos = false;
  let emXfs = false;
  for (const t of andar(xml ?? '')) {
    if (t.tag === 'numFmts') emCodigos = !t.fecha && !t.so; // o dxfs também tem numFmt, que não conta
    else if (t.tag === 'numFmt' && emCodigos && !t.fecha) codigos.set(inteiro(atr(t, 'numFmtId'), 0), atr(t, 'formatCode'));
    else if (t.tag === 'cellXfs') emXfs = !t.fecha && !t.so;
    else if (t.tag === 'xf' && emXfs && !t.fecha) {
      const id = inteiro(atr(t, 'numFmtId'), 0);
      estilos.push(formato(codigos.get(id) ?? FORMATOS_PRONTOS.get(id)));
    }
  }
  return estilos;
}

/** As linhas de uma aba. `teto` leva as contas de linhas e de caracteres de todas as abas. */
function lerAba(xml, { textos, estilos, d1904, avisos, teto }) {
  const linhas = [];
  let fila = null;
  let celula = null;
  let dentro = false;
  let coluna = 0;

  const valor = () => {
    const { tipo, estilo, v, formula } = celula;
    if (formula && v === '' && tipo !== 'str') { avisos.add('formula'); return SEM_RESULTADO; }
    if (tipo === 's') return v === '' ? '' : textos[Number(v)] ?? '';
    if (tipo === 'b') return v === '1' ? 'sim' : 'não';
    if (tipo === 'd') {
      const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2}))?/.exec(v);
      return m ? `${m[3]}/${m[2]}/${m[1]}${m[4] ? ` ${m[4]}` : ''}` : v;
    }
    if (tipo && tipo !== 'n') return desescapar(v);
    return numero(v, estilos[estilo], d1904);
  };
  const guardar = () => {
    let d = valor().replace(/\s+/g, ' ').trim();
    if (d.length > MAX_CELULA) { d = d.slice(0, MAX_CELULA); teto.cortado = true; }
    if (d) {
      if (coluna < MAX_COLUNAS) fila[coluna] = d;
      else teto.cortado = true;
    }
    coluna++;
    celula = null;
    dentro = false;
  };

  for (const t of andar(xml)) {
    if (t.tag === undefined) { if (celula && dentro && celula.v.length <= MAX_CELULA) celula.v += t.texto.slice(0, MAX_CELULA * 8); continue; }
    if (t.tag === 'row' && !t.so) {
      if (!t.fecha) { fila = []; coluna = 0; continue; }
      if (fila?.length) {
        if (teto.linhas >= MAX_LINHAS || teto.tam > MAX_TEXTO) { teto.cortado = true; teto.parar = true; break; }
        const linha = Array.from(fila, (x) => x ?? '').join(' | ');
        linhas.push(linha);
        teto.linhas++;
        teto.tam += linha.length + 1;
      }
      fila = null;
    } else if (t.tag === 'c' && fila) {
      if (!t.fecha) {
        const mapa = atributos(t.attrs);
        const ref = mapa.get('r');
        if (ref) {
          let k = 0;
          let n = 0;
          while (k < 3 && k < ref.length && ref.charCodeAt(k) >= 65 && ref.charCodeAt(k) <= 90) n = n * 26 + ref.charCodeAt(k++) - 64;
          if (n) coluna = n - 1;
        }
        celula = { tipo: mapa.get('t') ?? '', estilo: inteiro(mapa.get('s'), 0), v: '', formula: false };
      }
      if (celula && (t.fecha || t.so)) guardar();
    } else if (celula) {
      if (t.tag === 'v' || t.tag === 't') dentro = !t.fecha && !t.so;
      else if (t.tag === 'f' && !t.fecha) celula.formula = true;
    }
  }
  return linhas;
}

async function excel(zip, principal, xml, avisos) {
  const pasta = pastaDe(principal);
  const rels = await relacoes(zip, principal);
  const porId = new Map((rels ?? []).map((r) => [r.id, r.alvo]));
  const abas = [];
  let d1904 = false;
  for (const t of andar(xml)) {
    if (t.fecha) continue;
    if (t.tag === 'sheet') {
      const parte = rels ? porId.get(idDaRelacao(t)) : `${pasta}worksheets/sheet${abas.length + 1}.xml`;
      abas.push({ nome: atr(t, 'name'), parte, oculta: /hidden/i.test(atr(t, 'state')) });
      if (abas.length > MAX_ABAS) break;
    } else if (t.tag === 'workbookPr') d1904 = /^(1|true|on)$/.test(atr(t, 'date1904'));
  }

  const opcional = async (tipo, fixo) => {
    const nome = porTipo(rels, tipo, pasta, fixo)[0];
    return nome ? zip.opcional(nome) : null;
  };
  const estilos = estilosDaPlanilha(await opcional('styles', 'styles.xml'));
  const nomeDosTextos = porTipo(rels, 'sharedStrings', pasta, 'sharedStrings.xml')[0];
  const textos = textosCompartilhados(nomeDosTextos ? await zip.parte(nomeDosTextos) : null);

  const teto = { linhas: 0, tam: 0, cortado: abas.length > MAX_ABAS, parar: false };
  const blocos = [];
  const lidas = new Set();
  let temTexto = false;
  for (const aba of abas.slice(0, MAX_ABAS)) {
    let linhas = [];
    if (aba.parte && !lidas.has(aba.parte)) {
      lidas.add(aba.parte);
      linhas = lerAba(await zip.parte(aba.parte) ?? '', { textos, estilos, d1904, avisos, teto });
    }
    temTexto ||= linhas.length > 0;
    blocos.push(`Aba "${aba.nome}"${aba.oculta ? ' (oculta)' : ''}:\n${linhas.join('\n')}`);
    if (teto.parar) break;
  }
  return { texto: blocos.join('\n\n'), cortado: teto.cortado, temTexto };
}

// ── entrada ──

/** Tira controle e invisíveis e enxuga espaços e linhas vazias. Tudo linear (sem "[ \t]+$", que volta atrás). */
export const limparTexto = (texto) => texto
  .replace(/\r\n?/g, '\n')
  .replace(/(?![\n\t])[\p{Cc}\p{Cf}]/gu, '')
  .replace(/[^\S\n\t]{3,}/g, '  ')
  .replace(/\t{3,}/g, '\t\t')
  .split('\n')
  .map((l) => l.trimEnd())
  .join('\n')
  .replace(/\n{3,}/g, '\n\n')
  .trim();

const LEITORES = new Map([
  ['document', ['word', word]],
  ['workbook', ['excel', excel]],
  ['presentation', ['powerpoint', powerpoint]],
]);

/** O elemento raiz do XML diz o que o documento é. */
function raiz(xml) {
  for (const t of andar(xml)) if (t.tag !== undefined && !t.fecha) return t.tag;
  return '';
}

/**
 * Extrai o texto de um documento do Office que está na memória. Nunca lança.
 * @param {Uint8Array} dados
 * @returns {Promise<{ ok: true, tipo: 'word'|'excel'|'powerpoint', texto: string, cortado: boolean, avisos: string[] } | { ok: false, reason: 'senha'|'antigo'|'longo'|'recusado'|'vazio' }>}
 */
export async function extrairOffice(dados) {
  try {
    const buf = Buffer.isBuffer(dados) ? dados : Buffer.from(dados.buffer, dados.byteOffset, dados.byteLength);
    // OLE: o formato binário antigo, ou o novo protegido por senha
    if (buf.length >= 4 && buf.readUInt32BE(0) === 0xd0cf11e0) return { ok: false, reason: buf.includes(Buffer.from('EncryptedPackage', 'utf16le')) ? 'senha' : 'antigo' };
    const zip = abrirZip(buf);
    const principal = (await relacoes(zip, ''))?.find((r) => r.tipo === 'officeDocument')?.alvo;
    const nome = [principal, 'word/document.xml', 'xl/workbook.xml', 'ppt/presentation.xml'].find((n) => n && zip.tem(n));
    if (!nome) return { ok: false, reason: 'recusado' };
    const xml = await zip.parte(nome);
    const leitor = LEITORES.get(raiz(xml));
    if (!leitor) return { ok: false, reason: 'recusado' };
    const [tipo, ler] = leitor;
    const avisos = new Set();
    const r = await ler(zip, nome, xml, avisos);
    let texto = r.temTexto ? limparTexto(r.texto) : '';
    if (!texto) return { ok: false, reason: 'vazio' };
    let { cortado } = r;
    if (texto.length > MAX_TEXTO) { texto = texto.slice(0, MAX_TEXTO).toWellFormed(); cortado = true; }
    return { ok: true, tipo, texto, cortado, avisos: [...avisos] };
  } catch (err) {
    return { ok: false, reason: err?.motivo ?? 'recusado' };
  }
}
