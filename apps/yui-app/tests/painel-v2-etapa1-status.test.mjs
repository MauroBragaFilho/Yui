// Painel v2, etapa 1: indicadores da aba Status em 3 vias (sem leitura = cinza, nunca verde por padrão).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { estadoDoCerebro, estadoDoModoDaIa, estadoDoServico, estadoDoSomenteLeitura } from '../src/diagnosticoLogic.ts';

const diag = (extra = {}) => ({ modo: 'cerebro-separado', estado: 'ok', cerebro: { botConectado: true, discordOnline: true, travasPerdidas: 0 }, ...extra });

test('somente leitura: sem leitura é cinza, nunca verde', () => {
  assert.equal(estadoDoSomenteLeitura(null).estado, 'sem-leitura');
  assert.equal(estadoDoSomenteLeitura({}).estado, 'sem-leitura');
  assert.equal(estadoDoSomenteLeitura({}).texto, 'Sem leitura');
  assert.equal(estadoDoSomenteLeitura({ readOnly: true }).estado, 'ok');
  assert.equal(estadoDoSomenteLeitura({ readOnly: true }).texto, 'Somente leitura');
  assert.equal(estadoDoSomenteLeitura({ readOnly: false }).estado, 'aviso');
});

test('Nuvem e Local são neutros, nunca amarelos', () => {
  assert.deepEqual(estadoDoModoDaIa({ local: false }), { estado: 'neutro', texto: 'Nuvem' });
  assert.deepEqual(estadoDoModoDaIa({ local: true }), { estado: 'neutro', texto: 'Local' });
  assert.equal(estadoDoModoDaIa(undefined).estado, 'sem-leitura');
  assert.equal(estadoDoModoDaIa({}).estado, 'sem-leitura');
});

test('serviço: verde só com resposta; erro é problema; esperando é sem leitura', () => {
  assert.equal(estadoDoServico({ ok: true }, null).estado, 'ok');
  assert.equal(estadoDoServico({ ok: false }, null).estado, 'problema');
  assert.equal(estadoDoServico(null, 'falhou').estado, 'problema');
  assert.deepEqual(estadoDoServico(null, null), { estado: 'sem-leitura', texto: '● Verificando' });
});

test('cérebro depende do diagnóstico real; sem diagnóstico = sem leitura', () => {
  assert.deepEqual(estadoDoCerebro(null), { estado: 'sem-leitura', texto: 'Sem leitura' });
  assert.equal(estadoDoCerebro(diag()).estado, 'ok');
  assert.equal(estadoDoCerebro(diag({ estado: 'atencao' })).estado, 'aviso');
  assert.equal(estadoDoCerebro(diag({ estado: 'problema' })).estado, 'problema');
  assert.equal(estadoDoCerebro(diag({ cerebro: null })).estado, 'problema');
  assert.equal(estadoDoCerebro(diag({ modo: 'unico', cerebro: null })).estado, 'neutro');
  assert.equal(estadoDoCerebro(diag({ modo: 'unico', cerebro: null, estado: 'problema' })).estado, 'problema');
  assert.equal(estadoDoCerebro(diag({ modo: 'unico', cerebro: null, estado: 'atencao' })).estado, 'aviso');
  assert.equal(estadoDoCerebro(diag({ cerebro: { botConectado: false, discordOnline: true, travasPerdidas: 0 } })).estado, 'aviso');
  assert.equal(estadoDoCerebro(diag({ cerebro: { botConectado: true, discordOnline: true, travasPerdidas: 2 } })).estado, 'aviso');
  assert.equal(estadoDoCerebro(diag({ estado: 'desconhecido' })).estado, 'sem-leitura');
});

test('a tela usa useOcupado nos dois botões Atualizar e as cores vêm dos estados', () => {
  const tela = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'src', 'screens', 'StatusScreen.tsx'), 'utf8');
  assert.match(tela, /rodar\('health'/);
  assert.match(tela, /rodar\('diag'/);
  assert.match(tela, /loading = ocupado === 'health'/);
  assert.match(tela, /loading = ocupado === 'diag'/);
  assert.doesNotMatch(tela, /active\.local \? colors\.success : colors\.warning/);
});
