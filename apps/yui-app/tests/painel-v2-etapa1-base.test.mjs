// Painel v2, etapa 1: base comum (estado com significado fixo de cor, trava contra clique duplo, duração do aviso). Execução: npm test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { corDoEstado, estadoDeLeitura, piorEstado, criarTrava, duracaoDoAviso, AVISO_SOME_EM_MS } from '../src/estadoLogic.ts';

test('leitura ausente nunca vira verde', () => {
  assert.equal(estadoDeLeitura(undefined), 'sem-leitura');
  assert.equal(estadoDeLeitura(null), 'sem-leitura');
  assert.equal(corDoEstado(estadoDeLeitura(undefined)), 'muted');
  assert.equal(estadoDeLeitura(true), 'ok');
  assert.equal(estadoDeLeitura(false), 'aviso');
  assert.equal(estadoDeLeitura(false, { bom: false }), 'ok');
  assert.equal(estadoDeLeitura(true, { bom: false, quandoRuim: 'problema' }), 'problema');
});

test('cores fixas: neutro e sem leitura em cinza, nunca amarelo para modo normal', () => {
  assert.deepEqual(['ok', 'aviso', 'problema', 'neutro', 'sem-leitura'].map(corDoEstado), ['success', 'warning', 'danger', 'muted', 'muted']);
});

test('pior estado: problema vence aviso; nada lido não é ok', () => {
  assert.equal(piorEstado(['ok', 'aviso', 'problema']), 'problema');
  assert.equal(piorEstado(['ok', 'sem-leitura']), 'sem-leitura');
  assert.equal(piorEstado(['ok', 'neutro']), 'ok');
  assert.equal(piorEstado([]), 'sem-leitura');
});

test('trava: o segundo toque durante a ação é ignorado; depois libera, mesmo se a ação falhar', async () => {
  const trava = criarTrava();
  let chamadas = 0;
  let soltar;
  const primeira = trava.rodar(() => new Promise((r) => { chamadas++; soltar = r; }));
  assert.equal(trava.ocupada, true);
  assert.equal(await trava.rodar(() => { chamadas++; }), undefined);
  soltar('ok');
  assert.equal(await primeira, 'ok');
  assert.equal(chamadas, 1);
  await assert.rejects(trava.rodar(() => Promise.reject(new Error('falhou'))));
  assert.equal(trava.ocupada, false);
  assert.equal(await trava.rodar(() => 2), 2);
});

test('aviso: sucesso some em 6 s, erro fica', () => {
  assert.equal(duracaoDoAviso('ok'), AVISO_SOME_EM_MS);
  assert.equal(AVISO_SOME_EM_MS, 6000);
  assert.equal(duracaoDoAviso('erro'), null);
});
