// Visual do chat: cor do balão do usuário (contraste) e markdown das respostas da Yui.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analisarMarkdown, linkQueAbre, tirarMarcas } from '../movel/markdownLogic.ts';

// ───────── A1: balão do usuário ─────────
const tema = readFileSync(new URL('../src/theme.ts', import.meta.url), 'utf8');
const pares = {};
for (const m of tema.matchAll(/^\s*(\w+):\s*v\('([^']+)',\s*'(#[0-9a-fA-F]{6})'\)/gm)) pares[m[1]] = { css: m[2], android: m[3].toLowerCase() };

function luminancia(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contraste(a, b) {
  const [x, y] = [luminancia(a), luminancia(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

test('balão do usuário: mesma cor do botão e contraste mínimo com o texto', () => {
  assert.ok(pares.userBubble && pares.btnBg && pares.btnFg, 'tokens encontrados no tema');
  assert.equal(pares.userBubble.android, pares.btnBg.android);
  assert.ok(contraste(pares.userBubble.android, pares.btnFg.android) >= 4.5, 'contraste WCAG AA');
});

// ───────── A2: markdown ─────────
const un = (md) => analisarMarkdown(md);
const trechos = (md) => un(md)[0].trechos;
const so = (t) => t.map(({ texto, negrito, italico, codigo, url }) => ({ texto, negrito, italico, codigo, ...(url ? { url } : {}) }));
const n = (texto, extra = {}) => ({ texto, negrito: false, italico: false, codigo: false, ...extra });

test('negrito com ** e __', () => {
  assert.deepEqual(so(trechos('chega em **22 minutos** hoje')), [n('chega em '), n('22 minutos', { negrito: true }), n(' hoje')]);
  assert.deepEqual(so(trechos('__forte__')), [n('forte', { negrito: true })]);
});

test('itálico com * e _', () => {
  assert.deepEqual(so(trechos('um *dois* três')), [n('um '), n('dois', { italico: true }), n(' três')]);
  assert.deepEqual(so(trechos('um _dois_ três')), [n('um '), n('dois', { italico: true }), n(' três')]);
});

test('negrito e itálico combinados', () => {
  assert.deepEqual(so(trechos('***tudo***')), [n('tudo', { negrito: true, italico: true })]);
  assert.deepEqual(so(trechos('**a *b* c**')), [n('a ', { negrito: true }), n('b', { negrito: true, italico: true }), n(' c', { negrito: true })]);
});

test('código inline é literal', () => {
  assert.deepEqual(so(trechos('rode `npm **x**` já')), [n('rode '), n('npm **x**', { codigo: true }), n(' já')]);
});

test('bloco de código: conteúdo literal, sem as cercas', () => {
  const b = un('antes\n\n```js\nconst a = **1**;\n- x\n```\n\ndepois');
  assert.equal(b.length, 3);
  assert.deepEqual(b[1], { tipo: 'codigo', texto: 'const a = **1**;\n- x' });
  // cerca sem fechamento: pega até o fim, sem perder texto
  assert.deepEqual(un('```\nabc')[0], { tipo: 'codigo', texto: 'abc' });
});

test('listas com -, * e + e numeradas', () => {
  const b = un('- um\n* dois\n+ três\n1. primeiro\n2) segundo');
  assert.deepEqual(b.map((x) => x.tipo), ['item', 'item', 'item', 'numerado', 'numerado']);
  assert.equal(b[0].marcador, '•');
  assert.equal(b[3].marcador, '1.');
  assert.equal(b[4].marcador, '2.');
  assert.equal(b[1].trechos[0].texto, 'dois');
  // "**negrito** no começo" não é lista
  assert.equal(un('**negrito** no começo')[0].tipo, 'paragrafo');
});

test('título, citação e separador', () => {
  const b = un('## Título aqui\n\n> uma fala\n> continua\n\n---\n\n***\n\ntexto');
  assert.deepEqual(b.map((x) => x.tipo), ['titulo', 'citacao', 'paragrafo']);
  assert.equal(b[0].trechos[0].texto, 'Título aqui');
  assert.equal(b[1].trechos[0].texto, 'uma fala\ncontinua');
});

test('parágrafos: linha em branco separa, linha seguida junta com quebra', () => {
  const b = un('a\nb\n\nc');
  assert.equal(b.length, 2);
  assert.equal(b[0].trechos[0].texto, 'a\nb');
});

test('link guarda texto e url', () => {
  assert.deepEqual(so(trechos('veja [o site](https://exemplo.com/a) agora')), [n('veja '), n('o site', { url: 'https://exemplo.com/a' }), n(' agora')]);
});

test('só http e https viram link que abre', () => {
  assert.equal(linkQueAbre('https://exemplo.com/a?b=1#c'), 'https://exemplo.com/a?b=1#c');
  assert.equal(linkQueAbre('HTTP://exemplo.com'), 'HTTP://exemplo.com');
  for (const ruim of ['javascript:alert(1)', 'JavaScript:alert(1)', 'intent://scan/#Intent;scheme=zxing;end', 'file:///sdcard/a.txt',
    'tel:+5565999999999', 'data:text/html,oi', 'content://contatos/1', 'https://', 'https:exemplo.com', 'https:\\\\exemplo.com',
    ' https://exemplo.com', 'https://exemplo.com/a b', 'https://exemplo.com/\u0000', '', undefined]) {
    assert.equal(linkQueAbre(ruim), null, String(ruim));
  }
  // o analisador guarda a url como veio; quem decide se abre é linkQueAbre
  const [t] = trechos('[clique](javascript:alert(1))').filter((x) => x.url);
  assert.equal(linkQueAbre(t?.url), null);
});

test('pontuação colada no fim não entra na url', () => {
  assert.deepEqual(so(trechos('veja [o site](https://exemplo.com).')), [n('veja '), n('o site', { url: 'https://exemplo.com' }), n('.')]);
  // endereço solto não vira link: fica texto, com a pontuação junto
  assert.deepEqual(so(trechos('veja https://exemplo.com, depois')), [n('veja https://exemplo.com, depois')]);
});

test('literais: 2 * 3 * 4, snake_case, marcação sem fechar', () => {
  assert.deepEqual(so(trechos('2 * 3 * 4')), [n('2 * 3 * 4')]);
  assert.deepEqual(so(trechos('use meu_nome_aqui e outro_x')), [n('use meu_nome_aqui e outro_x')]);
  assert.deepEqual(so(trechos('abre **sem fechar')), [n('abre **sem fechar')]);
  // "**" solto não vira itálico pelo 2º asterisco; o itálico bem formado depois continua valendo
  assert.deepEqual(so(trechos('texto **aberto *d*')), [n('texto **aberto '), n('d', { italico: true })]);
  assert.deepEqual(so(trechos('abre *solto')), [n('abre *solto')]);
  assert.deepEqual(so(trechos('um `crase solta')), [n('um `crase solta')]);
  assert.deepEqual(so(trechos('[sem](link')), [n('[sem](link')]);
});

test('texto vazio e entradas estranhas não lançam', () => {
  assert.deepEqual(un(''), []);
  assert.deepEqual(un('   \n\n'), []);
  for (const x of [undefined, null, 42, '*', '**', '***', '_', '__', '`', '```', '[', '[]()', '> ', '#', '- ', '\u0000', '*'.repeat(500), '_*`['.repeat(300)]) {
    assert.doesNotThrow(() => analisarMarkdown(x));
    assert.doesNotThrow(() => tirarMarcas(x));
  }
});

test('tirarMarcas: versão para o leitor de tela', () => {
  assert.equal(tirarMarcas('**22 minutos**'), '22 minutos');
  assert.equal(tirarMarcas('um *dois* e _três_ e `quatro`'), 'um dois e três e quatro');
  assert.equal(tirarMarcas('***tudo***'), 'tudo');
  assert.equal(tirarMarcas('- a\n- b\n* c'), 'a\nb\nc');
  assert.equal(tirarMarcas('1. um\n2. dois'), '1. um\n2. dois');
  assert.equal(tirarMarcas('## Título\n\ntexto'), 'Título\ntexto');
  assert.equal(tirarMarcas('> citação'), 'citação');
  assert.equal(tirarMarcas('antes\n```js\nx = 1\n```\ndepois'), 'antes\nx = 1\ndepois');
  assert.equal(tirarMarcas('veja [o site](https://exemplo.com)'), 'veja o site');
  assert.equal(tirarMarcas('2 * 3 * 4 e meu_nome'), '2 * 3 * 4 e meu_nome');
  assert.equal(tirarMarcas(''), '');
});
