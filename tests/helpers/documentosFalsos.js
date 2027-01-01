/**
 * Documentos do Office montados na memória para os testes: um zip com os XMLs mínimos, sem dependência e sem arquivo binário no repositório.
 */
import zlib from 'node:zlib';
import { BLOQUEIO_URL } from './bloqueioExternoTeste.js';

/** O processo que lê o documento (src/services/officeProcesso.js) também roda sob o bloqueio de rede dos testes. */
export function bloquearOProcessoDaLeitura() { if (process.env.YUI_TESTE_BLOQUEIO_REGISTRO) process.env.NODE_OPTIONS = `--import=${BLOQUEIO_URL}`; }

/** `partes`: { nome: conteúdo } ou [[nome, conteúdo]]. `cifrado` marca as entradas como protegidas; `metodo` 0 guarda sem compressão. */
export function zip(partes, { cifrado = false, metodo = 8 } = {}) {
  const locais = [];
  const central = [];
  let off = 0;
  const lista = Array.isArray(partes) ? partes : Object.entries(partes);
  for (const [nome, conteudo] of lista) {
    const n = Buffer.from(nome);
    const d = Buffer.from(conteudo);
    const c = metodo === 8 ? zlib.deflateRawSync(d, { level: 1 }) : d;
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(metodo, 8); l.writeUInt32LE(c.length, 18); l.writeUInt32LE(d.length, 22); l.writeUInt16LE(n.length, 26);
    const h = Buffer.alloc(46);
    h.writeUInt32LE(0x02014b50, 0); h.writeUInt16LE(cifrado ? 1 : 0, 8); h.writeUInt16LE(metodo, 10); h.writeUInt32LE(c.length, 20); h.writeUInt32LE(d.length, 24);
    h.writeUInt16LE(n.length, 28); h.writeUInt32LE(off, 42);
    locais.push(l, n, c); central.push(h, n); off += 30 + n.length + c.length;
  }
  const cb = Buffer.concat(central);
  const e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(lista.length, 8); e.writeUInt16LE(lista.length, 10); e.writeUInt32LE(cb.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...locais, cb, e]);
}

/** Um .docx com um parágrafo por linha; as que começam com "# " saem numeradas pelo Word ("1. ", "2. "), e o número não está no texto do arquivo. */
export const docx = (...linhas) => zip({
  'word/document.xml': `<w:document xmlns:w="x"><w:body>${linhas.map((l) => `<w:p>${l.startsWith('# ') ? '<w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>' : ''}<w:r><w:t>${l.replace(/^# /, '')}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`,
  'word/numbering.xml': '<w:numbering xmlns:w="x"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>',
});

/** Um .xlsx com uma aba. Célula: texto, número ou { f: 'SUM(B1:B2)', v: 30 } (sem `v`, a fórmula não tem resultado salvo). */
export const xlsx = (linhas, aba = 'Gastos') => zip({
  'xl/workbook.xml': `<workbook><sheets><sheet name="${aba}" sheetId="1"/></sheets></workbook>`,
  'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${linhas.map((l) => `<row>${l.map((c) => (typeof c === 'string' ? `<c t="inlineStr"><is><t>${c}</t></is></c>` : typeof c === 'number' ? `<c><v>${c}</v></c>` : `<c><f>${c.f}</f>${c.v === undefined ? '' : `<v>${c.v}</v>`}</c>`)).join('')}</row>`).join('')}</sheetData></worksheet>`,
});

/** Um .pptx com um texto por slide. */
export const pptx = (...slides) => zip({
  'ppt/presentation.xml': '<p:presentation xmlns:p="x"/>',
  ...Object.fromEntries(slides.map((s, i) => [`ppt/slides/slide${i + 1}.xml`, `<p:sld xmlns:p="x" xmlns:a="y"><a:p><a:r><a:t>${s}</a:t></a:r></a:p></p:sld>`])),
});
