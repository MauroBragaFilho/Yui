// Endereço da Yui no app do celular (M0): só https, sem usuário/senha, lista do build e falha fechada.
import test from 'node:test';
import assert from 'node:assert/strict';
import { enderecosDoBuild, FRASE_SEM_TAILSCALE, resolverBaseDaYui, servidorGuardadoValeNoBuild, validarBaseDaYui } from '../movel/enderecoLogic.ts';

test('validarBaseDaYui: https vira a origem (sem caminho) e o resto é recusado', () => {
  assert.deepEqual(validarBaseDaYui('https://notebook-yui.tail1234.ts.net:3939/painel?x=1'), { ok: true, base: 'https://notebook-yui.tail1234.ts.net:3939' });
  assert.equal(validarBaseDaYui('http://notebook-yui.ts.net:3939').ok, false, 'http é recusado');
  assert.equal(validarBaseDaYui('ftp://x.ts.net').ok, false);
  assert.equal(validarBaseDaYui('não é url').ok, false);
  assert.equal(validarBaseDaYui('').ok, false);
});

test('validarBaseDaYui: usuário e senha na URL são recusados', () => {
  assert.equal(validarBaseDaYui('https://dono:segredo@notebook.ts.net:3939').ok, false);
  assert.equal(validarBaseDaYui('https://dono@notebook.ts.net').ok, false);
});

test('enderecosDoBuild: lista separada por vírgula, descarta inválidos e repetidos, mantém a ordem', () => {
  const lista = ' https://a.ts.net:3939 , http://b.ts.net,https://u:p@c.ts.net, ,https://d.ts.net:3939/x,https://a.ts.net:3939/ ';
  assert.deepEqual(enderecosDoBuild(lista), ['https://a.ts.net:3939', 'https://d.ts.net:3939']);
  assert.deepEqual(enderecosDoBuild(undefined), []);
  assert.deepEqual(enderecosDoBuild(''), []);
});

test('resolverBaseDaYui: o primeiro https válido; sem nenhum, falha fechada com a frase do Tailscale', () => {
  assert.deepEqual(resolverBaseDaYui('http://x,https://ok.ts.net:3939'), { ok: true, base: 'https://ok.ts.net:3939' });
  const sem = resolverBaseDaYui('http://192.168.15.12:3939');
  assert.equal(sem.ok, false);
  assert.equal(sem.motivo, FRASE_SEM_TAILSCALE);
  assert.match(sem.motivo, /Abra o Tailscale no celular e tente de novo/);
  assert.equal(resolverBaseDaYui(undefined).ok, false);
});

test('servidorGuardadoValeNoBuild: credencial de outro servidor não vale', () => {
  assert.equal(servidorGuardadoValeNoBuild('https://a.ts.net:3939', 'https://a.ts.net:3939,https://b.ts.net'), true);
  assert.equal(servidorGuardadoValeNoBuild('https://outra.ts.net', 'https://a.ts.net:3939'), false);
  assert.equal(servidorGuardadoValeNoBuild('https://a.ts.net:3939', ''), false);
});
