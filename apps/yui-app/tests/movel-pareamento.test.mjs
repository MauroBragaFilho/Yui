// Testes da lógica pura da tela de pareamento (avisos do prazo e leitura do código).
import test from 'node:test';
import assert from 'node:assert/strict';
import { LIMITES_DO_PRAZO, avisoDoPrazo, rotuloDoPrazo, instrucaoFalada } from '../movel/pareamentoLogic.ts';

test('limites do prazo', () => {
  assert.deepEqual(LIMITES_DO_PRAZO, [300, 120, 60, 30]);
});

test('avisa em cada limite ao cruzar para baixo', () => {
  assert.equal(avisoDoPrazo(301, 300), 'Faltam 5 minutos para o código vencer.');
  assert.equal(avisoDoPrazo(121, 120), 'Faltam 2 minutos para o código vencer.');
  assert.equal(avisoDoPrazo(61, 60), 'Falta 1 minuto para o código vencer.');
  assert.equal(avisoDoPrazo(31, 30), 'Faltam 30 segundos para o código vencer.');
});

test('cruzar vários limites de uma vez anuncia só o menor', () => {
  assert.equal(avisoDoPrazo(400, 100), 'Faltam 2 minutos para o código vencer.');
  assert.equal(avisoDoPrazo(400, 10), 'Faltam 30 segundos para o código vencer.');
  assert.equal(avisoDoPrazo(130, 59), 'Falta 1 minuto para o código vencer.');
});

test('primeira leitura (antes 0) não anuncia nada', () => {
  assert.equal(avisoDoPrazo(0, 540), null);
  assert.equal(avisoDoPrazo(0, 0), null);
  assert.equal(avisoDoPrazo(-1, 100), null);
});

test('vencer anuncia o fim', () => {
  const fim = 'O código venceu. Toque em Cancelar e conecte de novo.';
  assert.equal(avisoDoPrazo(1, 0), fim);
  assert.equal(avisoDoPrazo(5, -2), fim);
  assert.equal(avisoDoPrazo(31, 0), fim);
});

test('sem repetição quando não cruza limite', () => {
  assert.equal(avisoDoPrazo(300, 299), null);
  assert.equal(avisoDoPrazo(299, 298), null);
  assert.equal(avisoDoPrazo(90, 89), null);
  assert.equal(avisoDoPrazo(30, 29), null);
  assert.equal(avisoDoPrazo(540, 539), null);
  assert.equal(avisoDoPrazo(100, 100), null);
});

test('rotuloDoPrazo por faixa', () => {
  assert.equal(rotuloDoPrazo(575), 'Esperando a aprovação. Vence em cerca de 10 minutos');
  assert.equal(rotuloDoPrazo(61), 'Esperando a aprovação. Vence em cerca de 2 minutos');
  assert.equal(rotuloDoPrazo(60), 'Esperando a aprovação. Vence em menos de um minuto');
  assert.equal(rotuloDoPrazo(1), 'Esperando a aprovação. Vence em menos de um minuto');
  assert.equal(rotuloDoPrazo(0), 'O código venceu');
  assert.equal(rotuloDoPrazo(-5), 'O código venceu');
});

test('instrucaoFalada separa dígitos de sequências longas', () => {
  assert.equal(instrucaoFalada('Responda sim 482913 na sua DM'), 'Responda sim 4 8 2 9 1 3 na sua DM');
  assert.equal(instrucaoFalada('Responda sim 482-913 na sua DM'), 'Responda sim 482-913 na sua DM');
  assert.equal(instrucaoFalada('Sem números aqui'), 'Sem números aqui');
  assert.equal(instrucaoFalada('em 12 passos'), 'em 12 passos');
});
