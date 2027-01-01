// Leitura de documentos do Office (src/services/office.js, officeProcesso.js e officeExtrator.js; YUI_LER_OFFICE, padrão desligada).
// Os zips são montados na memória com zlib, com dados inventados. Nenhuma rede, nenhum arquivo binário, tudo em pasta temporária.
//   A. a chave e o que é um anexo do Office
//   B. Word: numeração automática, relações, marcas de revisão, cabeçalho, rodapé e notas
//   C. Excel: formatos, fórmulas, abas e limites
//   D. PowerPoint: ordem, slides ocultos, notas e tabelas
//   E. arquivo hostil: senha, formato antigo, zip quebrado, bomba, XML malformado
//   F. o processo da leitura: prazo, memória, arquivo que derrubava tudo, encerramento e o laço de eventos livre
// Execução: npm run test:office   (node tests/test-office.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bloquearOProcessoDaLeitura, zip } from './helpers/documentosFalsos.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-office-'));
Object.assign(process.env, { LOG_LEVEL: 'error' });
bloquearOProcessoDaLeitura();
process.chdir(tmp); // o logger cria a pasta logs onde o processo está

const { officeSettings, tipoDoOffice, lerOfficeBytes } = await import('../src/services/office.js');
const { extrairOffice } = await import('../src/services/officeExtrator.js');

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`  ok   ${name}`); };

const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rels = (...itens) => `<?xml version="1.0"?><Relationships>${itens.map(([id, tipo, alvo, extra = '']) => `<Relationship Id="${id}" Type="${OFFICE}/${tipo}" Target="${alvo}" ${extra}/>`).join('')}</Relationships>`;
const ler = async (partes, opcoes) => extrairOffice(zip(partes, opcoes));
const texto = async (partes) => { const r = await ler(partes); assert.equal(r.ok, true, JSON.stringify(r)); return r; };

// ── Word ──
const W = (corpo) => `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="x"><w:body>${corpo}</w:body></w:document>`;
const p = (t, pr = '') => `<w:p>${pr ? `<w:pPr>${pr}</w:pPr>` : ''}<w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
const np = (id, ilvl = 0) => `<w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${id}"/></w:numPr>`;
const lvl = (i, fmt, txt, start = 1, extra = '') => `<w:lvl w:ilvl="${i}"><w:start w:val="${start}"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${txt}"/>${extra}</w:lvl>`;
const abstrato = (id, ...niveis) => `<w:abstractNum w:abstractNumId="${id}">${niveis.join('')}</w:abstractNum>`;
const num = (id, abs, extra = '') => `<w:num w:numId="${id}"><w:abstractNumId w:val="${abs}"/>${extra}</w:num>`;
const numbering = (...x) => `<w:numbering xmlns:w="x">${x.join('')}</w:numbering>`;
const doc = (corpo, extras = {}) => ({ 'word/document.xml': W(corpo), ...extras });
const contrato = numbering(abstrato(0, lvl(0, 'decimal', '%1.'), lvl(1, 'decimal', '%1.%2.'), lvl(2, 'lowerLetter', '%3)')), num(1, 0));

console.log('A. a chave e o anexo');
await test('YUI_LER_OFFICE: dono e todos ligam; qualquer outra coisa é off', () => {
  assert.equal(officeSettings({}).quem, 'off');
  assert.equal(officeSettings({ YUI_LER_OFFICE: ' Dono ' }).quem, 'dono');
  assert.equal(officeSettings({ YUI_LER_OFFICE: 'todos' }).quem, 'todos');
  for (const v of ['true', 'on', '1', '']) assert.equal(officeSettings({ YUI_LER_OFFICE: v }).quem, 'off');
});

await test('o tipo do anexo: extensões, mimes oficiais, octet-stream, os formatos antigos e o CSV', () => {
  for (const [tipo, exts] of Object.entries({ word: ['docx', 'docm', 'doc'], excel: ['xlsx', 'xlsm', 'xls', 'csv'], powerpoint: ['pptx', 'pptm', 'ppt'] })) for (const e of exts) {
    assert.equal(tipoDoOffice({ name: `a.${e.toUpperCase()}` }), tipo, e);
    assert.equal(tipoDoOffice({ name: `a.${e}`, contentType: 'application/octet-stream' }), tipo, e);
  }
  assert.equal(tipoDoOffice({ name: 'x', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet; charset=utf-8' }), 'excel');
  assert.equal(tipoDoOffice({ name: 'x.docm', contentType: 'application/vnd.ms-word.document.macroEnabled.12' }), 'word');
  assert.equal(tipoDoOffice({ name: 'x.doc', contentType: 'application/msword' }), 'word');
  for (const contentType of ['text/csv; charset=utf-8', 'text/plain', 'application/vnd.ms-excel']) assert.equal(tipoDoOffice({ name: 'x.csv', contentType }), 'excel', contentType);
  for (const a of [{ name: 'x.csv', contentType: 'image/png' }, { name: 'x.docx', contentType: 'text/plain' }, { name: 'x.pdf' }, { name: 'x.zip', contentType: 'application/octet-stream' }, { name: 'docx' }, undefined]) assert.equal(tipoDoOffice(a), '');
});

console.log('B. Word');
await test('cláusulas com numeração automática saem numeradas, com subníveis que reiniciam', async () => {
  const r = await texto(doc(p('Do objeto', np(1)) + p('Do prazo', np(1, 1)) + p('Do valor', np(1, 1)) + p('item', np(1, 2)) + p('Da multa', np(1)) + p('Do atraso', np(1, 1)), { 'word/numbering.xml': contrato }));
  assert.equal(r.tipo, 'word');
  assert.equal(r.texto, '1. Do objeto\n1.1. Do prazo\n1.2. Do valor\na) item\n2. Da multa\n2.1. Do atraso');
  assert.deepEqual(r.avisos, []);
  assert.equal(r.cortado, false);
});

await test('formatos: zero, letras, romanos, ordinal, marcador e isLgl', async () => {
  const n = numbering(
    abstrato(0, lvl(0, 'decimalZero', '%1 -')), abstrato(1, lvl(0, 'upperLetter', '%1.', 27)), abstrato(2, lvl(0, 'lowerRoman', '(%1)', 4)),
    abstrato(3, lvl(0, 'upperRoman', 'CLÁUSULA %1', 14), lvl(1, 'decimal', '%1.%2', 1, '<w:isLgl/>')), abstrato(4, lvl(0, 'ordinal', '%1')), abstrato(5, lvl(0, 'bullet', '•')),
    ...[0, 1, 2, 3, 4, 5].map((i) => num(i + 1, i)),
  );
  const r = await texto(doc(p('a', np(1)) + p('b', np(2)) + p('c', np(3)) + p('d', np(4)) + p('e', np(4, 1)) + p('f', np(5)) + p('g', np(6)), { 'word/numbering.xml': n }));
  assert.equal(r.texto, '01 - a\nAA. b\n(iv) c\nCLÁUSULA XIV d\n14.1 e\n1º f\n- g');
});

await test('lvlOverride com startOverride recomeça uma vez; numId 0 tira a numeração; parágrafo vazio numerado conta', async () => {
  const n = numbering(abstrato(0, lvl(0, 'decimal', '%1.')), num(1, 0), num(2, 0, '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride>'));
  const r = await texto(doc(p('a', np(1)) + p('b', np(1)) + p('c', np(2)) + p('d', np(2)) + p('solto', np(0)) + p('', np(1)) + p('e', np(1)), { 'word/numbering.xml': n }));
  assert.equal(r.texto, '1. a\n2. b\n1. c\n2. d\nsolto\n3.\n4. e');
});

await test('numeração vinda do estilo, com basedOn e nível pelo pStyle do nível', async () => {
  const estilo = (id, corpo, extra = '') => `<w:style w:type="paragraph" w:styleId="${id}" ${extra}><w:name w:val="${id}"/>${corpo}</w:style>`;
  const st = `<w:styles>${estilo('Clausula', `<w:pPr>${'<w:numPr><w:numId w:val="1"/></w:numPr>'}</w:pPr>`)}${estilo('Filha', '<w:basedOn w:val="Clausula"/>')}${estilo('Sub', '<w:basedOn w:val="Clausula"/>')}</w:styles>`;
  const n = numbering(abstrato(0, lvl(0, 'decimal', '%1.'), lvl(1, 'decimal', '%1.%2.', 1, '<w:pStyle w:val="Sub"/>')), num(1, 0));
  const r = await texto(doc(p('Do objeto', '<w:pStyle w:val="Clausula"/>') + p('Detalhe', '<w:pStyle w:val="Sub"/>') + p('Do foro', '<w:pStyle w:val="Filha"/>'), { 'word/numbering.xml': n, 'word/styles.xml': st }));
  assert.equal(r.texto, '1. Do objeto\n1.1. Detalhe\n2. Do foro');
});

await test('sem numbering.xml legível: sai sem número e avisa "numeracao"', async () => {
  for (const extras of [{}, { 'word/numbering.xml': '<w:numbering/>' }]) {
    const r = await texto(doc(p('Do objeto', np(1)), extras));
    assert.equal(r.texto, 'Do objeto');
    assert.deepEqual(r.avisos, ['numeracao']);
  }
});

await test('a parte principal e as outras vêm das relações: outro nome, maiúsculas, alvo absoluto e com ../, formato strict, link externo ignorado', async () => {
  const r = await texto({
    '_rels/.rels': '<Relationships><Relationship Id="r1" Type="http://purl.oclc.org/ooxml/officeDocument/relationships/officeDocument" Target="/Word/Document2.xml"/></Relationships>',
    'word/document2.xml': W(p('Contrato', np(1))),
    'word/_rels/document2.xml.rels': rels(['a', 'numbering', '../outra/Numera.xml'], ['b', 'header', '/word/cab.xml'], ['c', 'header', 'http://exemplo.invalid/x.xml', 'TargetMode="External"']),
    'outra/numera.xml': contrato,
    'word/CAB.xml': `<w:hdr>${p('Empresa Exemplo')}</w:hdr>`,
    'word/document.xml': W(p('parte velha que não é a principal')),
  });
  assert.equal(r.texto, '1. Contrato\n\nCabeçalho e rodapé:\nEmpresa Exemplo');
});

await test('hífen que não quebra vira "-", o opcional some, parada de tabulação não vira tabulação', async () => {
  const r = await texto(doc('<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="1"/><w:tab w:val="right" w:pos="2"/></w:tabs></w:pPr><w:r><w:t>bem</w:t><w:noBreakHyphen/><w:t>vindo</w:t><w:softHyphen/><w:t>!</w:t><w:tab/><w:t>fim</w:t></w:r></w:p>'));
  assert.equal(r.texto, 'bem-vindo!\tfim');
});

await test('texto movido, apagado, Fallback e propriedade antiga ficam de fora', async () => {
  const r = await texto(doc(`<w:moveFrom><w:r><w:t>MOVIDO</w:t></w:r></w:moveFrom><w:del><w:r><w:delText>APAGADO</w:delText><w:t>APAGADO2</w:t></w:r></w:del>
    <mc:AlternateContent><mc:Choice><w:p><w:r><w:t>novo</w:t></w:r></w:p></mc:Choice><mc:Fallback><w:p><w:r><w:t>novo</w:t></w:r></w:p></mc:Fallback></mc:AlternateContent>
    ${p('fica', `<w:pPrChange><w:pPr>${np(1)}</w:pPr></w:pPrChange>`)}${`<w:p><w:pPr>${np(1)}<w:rPr><w:del w:id="1"/></w:rPr></w:pPr></w:p>`}${p('um', np(1))}`, { 'word/numbering.xml': contrato }));
  assert.equal(r.texto, 'novo\nfica\n1. um');
});

await test('cabeçalho e rodapé entram uma vez no fim; notas no fim, sem as separadoras', async () => {
  const nota = (tag, id, t, tipo = '') => `<w:${tag} ${tipo ? `w:type="${tipo}"` : ''} w:id="${id}">${p(t)}</w:${tag}>`;
  const r = await texto(doc(p('Corpo'), {
    'word/_rels/document.xml.rels': rels(['1', 'header', 'header1.xml'], ['2', 'header', 'header2.xml'], ['3', 'footer', 'footer1.xml'], ['4', 'footnotes', 'footnotes.xml'], ['5', 'endnotes', 'endnotes.xml']),
    'word/header1.xml': `<w:hdr>${p('Empresa Exemplo Ltda')}</w:hdr>`,
    'word/header2.xml': `<w:hdr>${p('Empresa Exemplo Ltda')}</w:hdr>`,
    'word/footer1.xml': `<w:ftr>${p('Rua Inventada, 10')}</w:ftr>`,
    'word/footnotes.xml': `<w:footnotes>${nota('footnote', -1, 'SEPARADOR', 'separator')}${nota('footnote', 0, 'CONTINUA', 'continuationSeparator')}${nota('footnote', 1, 'nota de pé')}</w:footnotes>`,
    'word/endnotes.xml': `<w:endnotes>${nota('endnote', 1, 'nota do fim')}</w:endnotes>`,
  }));
  assert.equal(r.texto, 'Corpo\n\nCabeçalho e rodapé:\nEmpresa Exemplo Ltda\nRua Inventada, 10\n\nNotas:\nnota de pé\nnota do fim');
});

await test('tabela com célula vazia no meio, entidades, CDATA, controle e invisíveis', async () => {
  const tc = (t) => `<w:tc>${p(t)}</w:tc>`;
  const r = await texto(doc(`<w:tbl><w:tr>${tc('Item')}${tc('')}${tc('Valor')}</w:tr></w:tbl>${p('A &amp; B &#x41;&#0;\u200B\u0007 &lt;ok&gt;          fim')}<w:p><w:r><w:t><![CDATA[x<y&z]]></w:t></w:r></w:p><w:p/><w:p/><w:p/>`));
  assert.equal(r.texto, 'Item |  | Valor\nA & B A  <ok>  fim\nx<y&z');
});

await test('texto além do teto sai cortado em 300 mil caracteres', async () => {
  const r = await texto(doc(p('palavra '.repeat(20)).repeat(3000)));
  assert.equal(r.cortado, true);
  assert.ok(r.texto.length <= 300_000 && r.texto.length > 250_000);
});

// ── Excel ──
const planilha = (linhas, extras = {}, abas = '<sheet name="Plan1" sheetId="1" r:id="rId1"/>', pr = '') => ({
  'xl/workbook.xml': `<workbook>${pr}<sheets>${abas}</sheets></workbook>`,
  'xl/_rels/workbook.xml.rels': rels(['rId1', 'worksheet', 'worksheets/sheet1.xml'], ['rId2', 'styles', 'styles.xml'], ['rId3', 'sharedStrings', 'SharedStrings.xml']),
  'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${linhas}</sheetData></worksheet>`,
  ...extras,
});
const estilos = (...codigos) => {
  const proprios = codigos.map((c, i) => (typeof c === 'string' ? `<numFmt numFmtId="${170 + i}" formatCode="${c.replaceAll('"', '&quot;')}"/>` : '')).join('');
  return `<styleSheet><numFmts>${proprios}</numFmts><cellXfs>${codigos.map((c, i) => `<xf numFmtId="${typeof c === 'string' ? 170 + i : c}"/>`).join('')}</cellXfs><dxfs><dxf><numFmt numFmtId="14" formatCode="0.00"/></dxf></dxfs></styleSheet>`;
};
const celulas = (...pares) => `<row>${pares.map(([v, s]) => `<c s="${s}"><v>${v}</v></c>`).join('')}</row>`;
const linhaDe = async (codigos, pares, pr) => (await texto(planilha(celulas(...pares), { 'xl/styles.xml': estilos(...codigos) }, undefined, pr))).texto.split('\n')[1];

console.log('C. Excel');
await test('horas acima de 24 somam: [h]:mm, [hh]:mm:ss, [m], [s] e o formato pronto 46', async () => {
  assert.equal(await linhaDe(['[h]:mm', '[hh]:mm:ss', '[m]', '[s]', 46, '[mm]:ss'], [[1.25, 0], [1.25, 1], [1.25, 2], [1.25, 3], [1.25, 4], [0.0423611111, 5]]), '30:00 | 30:00:00 | 1800 | 108000 | 30:00:00 | 61:00');
});

await test('zeros à esquerda e separadores: código, CPF, CEP, CNPJ', async () => {
  assert.equal(await linhaDe(['00000', '000"."000"."000"-"00', '00000-000', '00\\.000\\.000\\/0000\\-00', '00000'], [[42, 0], [1234567890, 1], [1310100, 2], [1234567000189, 3], [12.5, 4]]),
    '00042 | 012.345.678-90 | 01310-100 | 01.234.567/0001-89 | 12,5');
});

await test('data, hora, data e hora, porcentagem, vírgula decimal e moeda', async () => {
  assert.equal(await linhaDe([14, 20, 22, 10, 0, '"R$" #,##0.00', 'dd/mm/yyyy;@', '[$-416]d" de "mmmm', 'mm:ss', 21],
    [[46023, 0], [0.5, 1], [46023.75, 2], [0.125, 3], [1234.5, 4], [99.9, 5], [46023, 6], [46023, 7], [0.0009375, 8], [0.5, 9]]),
  '01/01/2026 | 12:00 | 01/01/2026 18:00 | 12,5% | 1234,5 | R$ 99,9 | 01/01/2026 | 01/01/2026 | 01:21 | 12:00:00');
});

await test('moeda e unidade do formato ficam: US$ 50 e R$ 50 não são o mesmo preço; em milhares ou milhões, só o valor guardado', async () => {
  assert.equal(await linhaDe(['[$US$-409]#,##0.00', '[$R$-416] #,##0.00;[Red]-[$R$-416] #,##0.00', '_-"R$" * #,##0.00_-;-"R$" * #,##0.00_-', '#,##0.00 [$€-407]', '$#,##0.00', '0 "kg"', '0" dias"', '#,##0.0,,"M"', '#,##0_);(#,##0)', '#,##0 "%"'],
    [[50, 0], [-50, 1], [1234.5, 2], [7, 3], [8, 4], [2, 5], [15, 6], [5000000, 7], [30, 8], [4, 9]]),
  'US$ 50 | R$ -50 | R$ 1234,5 | 7 € | $ 8 | 2 kg | 15 dias | 5000000 | 30 | 4');
});

await test('a parte do formato que vale é a do número: telefone com condição, débito e crédito, a pagar e a receber', async () => {
  const fone = '[<=9999999999](00) 0000-0000;(00) 00000-0000';
  assert.equal(await linhaDe([fone, '#,##0.00 "C";#,##0.00 "D"', '"A receber "0;"A pagar "0', '#,##0.00;[Red]#,##0.00', '"R$" #,##0.00;("R$" #,##0.00)', '#,##0 "un";\\-#,##0 "un"', '[=1]0 "dia";0 "dias"', '00000;-00000', '0%;-0%'],
    [[6533334444, 0], [65999998888, 0], [10, 1], [-1500.5, 1], [200, 2], [-200, 2], [-3, 3], [-4, 4], [-5, 5], [1, 6], [2, 6], [-42, 7], [-0.5, 8]]),
  '(65) 3333-4444 | (65) 99999-8888 | 10 C | 1500,5 D | A receber 200 | A pagar 200 | -3 | R$ -4 | -5 un | 1 dia | 2 dias | -00042 | -50%');
});

await test('sistema de datas de 1904', async () => {
  assert.equal(await linhaDe([14], [[44561, 0]], '<workbookPr date1904="1"/>'), '01/01/2026');
});

await test('textos compartilhados (outro nome), inline, booleano, erro, fórmula sem resultado e célula vazia no meio', async () => {
  const linhas = '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>inline</t></is></c><c r="D1" t="b"><v>1</v></c><c r="E1" t="e"><v>#N/A</v></c></row>'
    + '<row r="2"><c r="A2"><v>10</v></c><c r="B2"><f>SUM(A1:A9)</f></c><c r="C2" t="str"><f>""</f><v></v></c><c r="D2"><f t="shared" si="0"/><v></v></c><c r="E2" s="0"/></row>';
  const r = await texto(planilha(linhas, { 'xl/sharedstrings.xml': '<sst><si><r><t>Alu</t></r><r><t>guel</t></r><rPh><t>ru</t></rPh></si></sst>' }));
  assert.equal(r.tipo, 'excel');
  assert.equal(r.texto, 'Aba "Plan1":\nAluguel |  | inline | sim | #N/A\n10 | (fórmula sem resultado salvo) |  | (fórmula sem resultado salvo)');
  assert.deepEqual(r.avisos, ['formula']);
});

await test('aba oculta marcada; planilha sem nada é "vazio"', async () => {
  const abas = '<sheet name="Plan1" r:id="rId1"/><sheet name="__proto__" state="veryHidden" r:id="rId9"/>';
  const r = await texto(planilha(celulas([1, 0]), {}, abas));
  assert.equal(r.texto, 'Aba "Plan1":\n1\n\nAba "__proto__" (oculta):');
  assert.deepEqual(await ler(planilha('<row r="1"><c r="A1" s="1"/></row>')), { ok: false, reason: 'vazio' });
});

await test('limites de linhas, colunas e abas marcam cortado', async () => {
  const muitas = await texto(planilha(celulas([1, 0]).repeat(5001)));
  assert.equal(muitas.cortado, true);
  assert.equal(muitas.texto.split('\n').length, 5001);
  assert.equal((await texto(planilha(celulas([1, 0]).repeat(5000)))).cortado, false);
  const largas = await texto(planilha('<row><c r="A1"><v>1</v></c><c r="BI1"><v>2</v></c></row>'));
  assert.equal(largas.cortado, true);
  assert.equal((await texto(planilha('<row><c r="A1"><v>1</v></c><c r="BI1" s="0"/></row>'))).cortado, false);
  const abas = Array.from({ length: 21 }, (_, i) => `<sheet name="A${i}" r:id="rId1"/>`).join('');
  assert.equal((await texto(planilha(celulas([1, 0]), {}, abas))).cortado, true);
});

// ── PowerPoint ──
const slide = (corpo, attrs = '') => `<p:sld ${attrs}><p:cSld><p:spTree>${corpo}</p:spTree></p:cSld></p:sld>`;
const ap = (t) => `<a:p><a:pPr><a:tabLst><a:tab pos="1"/></a:tabLst></a:pPr><a:r><a:t>${t}</a:t></a:r></a:p>`;

console.log('D. PowerPoint');
await test('ordem da apresentação, slide oculto, notas sem o número do slide e tabela', async () => {
  const celula = (t) => `<a:tc><a:txBody>${ap(t)}</a:txBody></a:tc>`;
  const r = await texto({
    'ppt/presentation.xml': '<p:presentation><p:sldIdLst><p:sldId id="256" r:id="rId3"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst></p:presentation>',
    'ppt/_rels/presentation.xml.rels': rels(['rId2', 'slide', 'slides/slide1.xml'], ['rId3', 'slide', 'slides/slide2.xml']),
    'ppt/slides/slide1.xml': slide(`<a:tbl><a:tr>${celula('Mês')}${celula('Total')}</a:tr></a:tbl>`, 'show="0"'),
    'ppt/slides/slide2.xml': slide(ap('Abertura')),
    'ppt/slides/_rels/slide2.xml.rels': rels(['rId1', 'notesSlide', '../notesSlides/notesSlide7.xml']),
    'ppt/notesSlides/notesSlide7.xml': `<p:notes>${ap('Falar devagar')}<a:p><a:fld type="slidenum"><a:t>9</a:t></a:fld></a:p></p:notes>`,
  });
  assert.equal(r.tipo, 'powerpoint');
  assert.equal(r.texto, 'Slide 1:\nAbertura\nNotas do slide 1:\nFalar devagar\n\nSlide 2 (oculto):\nMês | Total');
});

await test('apresentação só com slides sem texto é "vazio"', async () => {
  assert.deepEqual(await ler({ 'ppt/presentation.xml': '<p:presentation/>', 'ppt/slides/slide1.xml': slide('') }), { ok: false, reason: 'vazio' });
});

// ── arquivo hostil ──
console.log('E. arquivo hostil');
const ole = (marca) => Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.alloc(504), Buffer.from(marca, 'utf16le')]);

await test('senha (OLE com EncryptedPackage ou entrada cifrada) e formato antigo', async () => {
  assert.deepEqual(await extrairOffice(ole('EncryptedPackage')), { ok: false, reason: 'senha' });
  assert.deepEqual(await extrairOffice(ole('WordDocument')), { ok: false, reason: 'antigo' });
  assert.deepEqual(await ler(doc(p('x')), { cifrado: true }), { ok: false, reason: 'senha' });
});

await test('não é Office, zip quebrado e índices fora do buffer: "recusado", sem lançar', async () => {
  const recusado = { ok: false, reason: 'recusado' };
  const bom = zip(doc(p('x')));
  assert.deepEqual(await extrairOffice(Buffer.alloc(0)), recusado);
  assert.deepEqual(await extrairOffice(Buffer.from('só um texto qualquer, comprido o bastante')), recusado);
  assert.deepEqual(await ler({ 'leia.txt': 'oi' }), recusado);
  assert.deepEqual(await ler({ 'word/document.xml': '<outra-coisa/>' }), recusado);
  assert.deepEqual(await extrairOffice(bom.subarray(0, bom.length - 10)), recusado);
  for (const mexer of [
    (b, e) => b.writeUInt32LE(0xfffffff0, e + 16), // diretório central fora
    (b, e) => b.writeUInt16LE(900, e + 10), // entradas a mais
    (b, e) => b.writeUInt32LE(0xfffffff0, b.readUInt32LE(e + 16) + 42), // cabeçalho local fora
    (b, e) => b.writeUInt32LE(0xfffffff0, b.readUInt32LE(e + 16) + 20), // tamanho comprimido fora
    (b, e) => b.writeUInt16LE(65000, b.readUInt32LE(e + 16) + 28), // nome fora
    (b) => b.fill(0xff, 47, 53), // deflate estragado
  ]) {
    const b = Buffer.from(bom);
    mexer(b, b.length - 22);
    assert.deepEqual(await extrairOffice(b), recusado);
  }
});

await test('parte guardada sem compressão também é lida; o tamanho declarado não vale', async () => {
  assert.equal((await extrairOffice(zip(doc(p('sem compressão')), { metodo: 0 }))).texto, 'sem compressão');
  const b = zip(doc(p('mentira no tamanho')));
  b.writeUInt32LE(5, b.readUInt32LE(b.length - 6) + 24);
  assert.equal((await extrairOffice(b)).texto, 'mentira no tamanho');
});

await test('bomba: uma parte que passa de 20 MB, ou a soma que passa de 40 MB, é "longo"', async () => {
  const grande = W(p('x') + ' '.repeat(21 * 1024 * 1024));
  assert.deepEqual(await ler({ 'word/document.xml': grande }), { ok: false, reason: 'longo' });
  const media = `<w:hdr>${' '.repeat(15 * 1024 * 1024)}</w:hdr>`;
  assert.deepEqual(await ler(doc(p('x') + ' '.repeat(15 * 1024 * 1024), { 'word/header1.xml': media, 'word/header2.xml': media })), { ok: false, reason: 'longo' });
});

await test('XML malformado e milhões de etiquetas: termina rápido (custo linear)', async () => {
  const ruins = [
    '<'.repeat(2_000_000), '<a b="'.repeat(300_000), `<w:p ${'a="1" '.repeat(300_000)}>`, '<!--'.repeat(500_000), '<w:tc>'.repeat(300_000), '<w:p>'.repeat(300_000),
    `<w:t>${'&'.repeat(2_000_000)}`, `<w:p><w:r><w:t>${' \t'.repeat(1_000_000)}x</w:t></w:r></w:p>`, '<w:tr><w:tc/></w:tr>'.repeat(300_000), '<w:tr>' + '<w:tc></w:tc>'.repeat(300_000),
  ];
  for (const ruim of ruins) {
    const t0 = performance.now();
    const r = await ler({ 'word/document.xml': `<w:document>${ruim}` });
    assert.equal(typeof r.ok, 'boolean');
    assert.ok(performance.now() - t0 < 3000, `${ruim.slice(0, 12)}: ${(performance.now() - t0).toFixed(0)} ms`);
  }
});

await test('nomes como "__proto__" não quebram nada', async () => {
  const r = await texto([['__proto__', 'x'], ['constructor', 'y'], ['word/document.xml', W(p('ok', '<w:pStyle w:val="__proto__"/>') + p('n', np('__proto__')))]]);
  assert.equal(r.texto, 'ok\nn');
});

console.log('E2. o que mudava o sentido sem avisar');
const corrida = (x) => `<w:r>${x}</w:r>`;
await test('Word: símbolo inserido e caixa de formulário antigo viram o sinal certo', async () => {
  const sym = (fonte, c) => corrida(`<w:sym w:font="${fonte}" w:char="${c}"/>`);
  const t = (x) => corrida(`<w:t>${x}</w:t>`);
  const caixa = (x) => corrida(`<w:fldChar w:fldCharType="begin"><w:ffData><w:name w:val="c"/><w:checkBox><w:sizeAuto/>${x}</w:checkBox></w:ffData></w:fldChar>`) + corrida('<w:instrText> FORMCHECKBOX </w:instrText>');
  const r = await texto(doc([
    sym('Wingdings', 'F0FE') + t(' Aprovado'), sym('Wingdings', 'F0A8') + t(' Reprovado'), t('Idade ') + sym('Symbol', 'F0B3') + t(' 18'), sym('Arial', '20AC') + t(' 5'), sym('Webdings', 'F041') + t(' x'), sym('Wingdings', 'zz') + t(' y'),
    caixa('<w:default w:val="0"/><w:checked/>') + t(' Sim'), caixa('<w:default w:val="1"/><w:checked w:val="0"/>') + t(' Não'), caixa('<w:default w:val="1"/>') + t(' Talvez'),
  ].map((x) => `<w:p>${x}</w:p>`).join('')));
  assert.equal(r.texto, '☑ Aprovado\n☐ Reprovado\nIdade ≥ 18\n€ 5\n[símbolo] x\n[símbolo] y\n☒ Sim\n☐ Não\n☒ Talvez');
});

await test('Word: fração, expoente, raiz e parênteses da equação; expoente por formatação', async () => {
  const mt = (x) => `<m:r><m:t>${x}</m:t></m:r>`;
  const f = (a, b) => `<m:f><m:num>${a}</m:num><m:den>${b}</m:den></m:f>`;
  const eq = (x) => `<w:p><w:r><w:t xml:space="preserve">= </w:t></w:r><m:oMath>${x}</m:oMath></w:p>`;
  const alto = '<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr>';
  const r = await texto(doc([
    eq(f(mt('1'), mt('2'))), eq(f(mt('1'), mt('2a'))), eq(`<m:sSup><m:e>${mt('10')}</m:e><m:sup>${mt('3')}</m:sup></m:sSup>`), eq(f(mt('a+b'), f(mt('1'), mt('c')))), eq(`${mt('2')}<m:d><m:dPr/><m:e>${mt('a+b')}</m:e></m:d>`),
    eq(`<m:rad><m:radPr/><m:deg/><m:e>${mt('x')}</m:e></m:rad>`), eq(`<m:nary><m:naryPr><m:chr m:val="∑"/></m:naryPr><m:sub>${mt('i=1')}</m:sub><m:sup>${mt('n')}</m:sup><m:e>${mt('i')}</m:e></m:nary>`),
    eq(`<m:nary><m:naryPr><m:limLoc/></m:naryPr><m:sub>${mt('0')}</m:sub><m:sup>${mt('1')}</m:sup><m:e>${mt('xdx')}</m:e></m:nary>`), eq(`<m:d><m:dPr><m:begChr m:val="|"/><m:endChr m:val="|"/></m:dPr><m:e>${mt('x-3')}</m:e></m:d>`),
    eq(`<m:d><m:e>${mt('1')}</m:e><m:e>${mt('2')}</m:e></m:d>`), eq(`<m:d><m:dPr><m:begChr m:val="{"/><m:endChr m:val=""/><m:sepChr m:val=";"/></m:dPr><m:e>${mt('a')}</m:e><m:e>${mt('b')}</m:e></m:d>`),
    eq(`<m:m><m:mr><m:e>${mt('1')}</m:e><m:e>${mt('2')}</m:e></m:mr><m:mr><m:e>${mt('3')}</m:e><m:e>${mt('4')}</m:e></m:mr></m:m>`),
    `<w:p><w:r><w:t>10</w:t></w:r>${alto}<w:t>3</w:t></w:r><w:r><w:t xml:space="preserve"> e 5 m</w:t></w:r>${alto}<w:t>2</w:t></w:r><w:r><w:t>, 20</w:t></w:r><w:r><w:t>21</w:t></w:r></w:p>`,
    `<w:p><w:r><w:t>10</w:t></w:r>${alto}<w:t>-3</w:t></w:r><w:r><w:t xml:space="preserve"> e 10</w:t></w:r>${alto}<w:t>−</w:t></w:r>${alto}<w:t>1</w:t></w:r>${alto}<w:t>2</w:t></w:r></w:p>`,
  ].join('')));
  assert.equal(r.texto, '= 1/2\n= 1/(2a)\n= 10^3\n= (a+b)/(1/c)\n= 2(a+b)\n= √(x)\n= ∑_(i=1)^n i\n= ∫_0^1 xdx\n= |x-3|\n= (1|2)\n= {a;b\n= 1 2 ; 3 4 ;\n10^3 e 5 m2, 2021\n10^-3 e 10^−12');
  const fundo = await ler(doc(`<w:p><m:oMath>${'<m:sup>'.repeat(60)}</m:oMath></w:p>`)); assert.deepEqual(fundo, { ok: false, reason: 'recusado' });
});

await test('o texto do SmartArt entra no slide e no documento', async () => {
  const dados = `<dgm:dataModel><dgm:ptLst>${['Orçamento', 'Contrato', 'Entrega'].map((x) => `<dgm:pt><dgm:prSet/><dgm:t><a:bodyPr/><a:p><a:r><a:t>${x}</a:t></a:r></a:p></dgm:t></dgm:pt>`).join('')}</dgm:ptLst></dgm:dataModel>`;
  const r = await texto({
    'ppt/presentation.xml': '<p:presentation><p:sldIdLst><p:sldId id="1" r:id="rId1"/></p:sldIdLst></p:presentation>', 'ppt/_rels/presentation.xml.rels': rels(['rId1', 'slide', 'slides/slide1.xml']),
    'ppt/slides/slide1.xml': slide(ap('Etapas')), 'ppt/slides/_rels/slide1.xml.rels': rels(['rId1', 'diagramData', '../diagrams/data1.xml']), 'ppt/diagrams/data1.xml': dados,
  });
  assert.equal(r.texto, 'Slide 1:\nEtapas\nDiagrama:\nOrçamento\nContrato\nEntrega');
  const w = await texto(doc(p('Etapas'), { 'word/_rels/document.xml.rels': rels(['rId1', 'diagramData', 'diagrams/data1.xml']), 'word/diagrams/data1.xml': dados }));
  assert.equal(w.texto, 'Etapas\n\nDiagramas (SmartArt):\nOrçamento\nContrato\nEntrega');
});

// ── o processo ──
console.log('F. o processo da leitura');
await test('lê no processo sem estragar o buffer de quem chamou', async () => {
  const b = zip(doc(p('em outro processo')));
  const antes = Buffer.from(b);
  assert.deepEqual(await lerOfficeBytes(b), { ok: true, tipo: 'word', texto: 'em outro processo', cortado: false, avisos: [] });
  assert.ok(b.equals(antes));
  assert.deepEqual(await lerOfficeBytes(ole('EncryptedPackage')), { ok: false, reason: 'senha' });
  assert.deepEqual(await lerOfficeBytes(null), { ok: false, reason: 'recusado' });
});

await test('prazo estourado é "tempo" e o processo é encerrado', async () => {
  const t0 = performance.now();
  assert.deepEqual(await lerOfficeBytes(zip(doc(p('x'))), { prazoMs: 200, teste: { esperaMs: 60_000 } }), { ok: false, reason: 'tempo' });
  assert.ok(performance.now() - t0 < 5000);
});

await test('processo que estoura a memória é "longo"', async () => {
  const b = zip(planilha(celulas([1, 0]), { 'xl/sharedstrings.xml': `<sst>${'<si><t>abc</t></si>'.repeat(900_000)}</sst>` }));
  assert.deepEqual(await lerOfficeBytes(b, { teste: { memoriaMb: 12 } }), { ok: false, reason: 'longo' });
});

await test('arquivo de menos de 100 KB que derrubava o processo inteiro: atributo e CDATA de 19 MB de entidades', async () => {
  const mega = '&lt;'.repeat(4_900_000);
  const nome = await lerOfficeBytes(zip(planilha(celulas([1, 2]), { 'xl/workbook.xml': `<workbook><sheets><sheet name="${mega}" sheetId="1" r:id="rId1"/></sheets></workbook>` })));
  assert.equal(nome.ok, true, JSON.stringify(nome).slice(0, 200)); assert.ok(nome.texto.length < 5000);
  const cdata = await lerOfficeBytes(zip(doc(`<w:p><w:r><w:t><![CDATA[${'&'.repeat(19_000_000)}]]></w:t></w:r></w:p>`)));
  assert.equal(cdata.ok, true, JSON.stringify(cdata).slice(0, 200)); assert.equal(cdata.cortado, true);
});

await test('o processo da leitura não recebe as chaves da Yui', async () => {
  const { ambiente } = await import('../src/services/office.js');
  Object.assign(process.env, { DISCORD_TOKEN: 'x', GEMINI_API_KEY: 'x', YUI_LER_OFFICE: 'dono' });
  assert.deepEqual(Object.keys(ambiente()).filter((k) => !/^(?:SYSTEMROOT|WINDIR|TE?MP|NODE_\w+|YUI_TESTE_BLOQUEIO_\w+)$/i.test(k)), []);
});

await test('o laço de eventos não trava durante uma parte de ~19 MB', async () => {
  const pesado = zip(doc('<w:r><w:rPr><w:b/></w:rPr></w:r>'.repeat(590_000) + p('no fim')));
  let maior = 0;
  let ultimo = performance.now();
  const relogio = setInterval(() => { const agora = performance.now(); maior = Math.max(maior, agora - ultimo); ultimo = agora; }, 5);
  await new Promise((r) => setTimeout(r, 30));
  maior = 0; ultimo = performance.now();
  const t0 = performance.now();
  const r = await lerOfficeBytes(pesado);
  const levou = performance.now() - t0;
  await new Promise((ok) => setTimeout(ok, 30));
  clearInterval(relogio);
  assert.equal(r.texto, 'no fim', JSON.stringify(r));
  console.log(`       19 MB: ${levou.toFixed(0)} ms no processo, maior atraso do laço ${maior.toFixed(0)} ms`);
  assert.ok(maior < 200, `atraso de ${maior.toFixed(0)} ms`);
});

await test('muitos arquivos de uma vez: dois processos por vez, todos são lidos, e um que falha não segura a fila', async () => {
  const filhos = () => process.getActiveResourcesInfo().filter((x) => /process/i.test(x)).length;
  let maximo = 0; const ver = setInterval(() => { maximo = Math.max(maximo, filhos()); }, 5);
  const bom = zip(doc(p('oi'))); const rs = await Promise.all([...Array(9).fill(bom), Buffer.from('PK quebrado'), Buffer.alloc(0), bom].map((b) => lerOfficeBytes(b, { teste: { esperaMs: 120 } })));
  clearInterval(ver); assert.deepEqual(rs.map((r) => r.ok), [...Array(9).fill(true), false, false, true]);
  assert.ok(maximo >= 2 && maximo <= 4, `${maximo} processos`); // dois lendo e, no máximo, dois que já responderam e estão saindo; sem a fila seriam 11
});
await test('nenhum processo fica vivo depois das leituras', async () => {
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(process.getActiveResourcesInfo().filter((x) => /process/i.test(x)), []);
});

process.chdir(repoRoot);
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows segura o arquivo de log */ }
console.log(`\n${passed} testes OK`);
// Sem process.exit(0): o processo tem de terminar sozinho. O aviso abaixo só dispara se algo ficar vivo.
setTimeout(() => { console.error('FALHA: o processo não terminou sozinho'); process.exit(1); }, 5000).unref();
