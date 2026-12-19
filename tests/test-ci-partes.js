// A divisão das suítes da CI em partes (scripts/ci-partes.mjs e .github/workflows/testes.yml). O perigo de dividir é uma suíte sumir em silêncio: é isso que se confere aqui.
// Num processo só, sem rede e sem rodar nenhuma suíte.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { dividir, lerParte, pesoDe, PESO_S } from '../scripts/ci-partes.mjs';
import { lerRegistro, lerScripts, lerSuitesDaCI, RAIZ } from './helpers/coberturaBloqueio.mjs';

let passed = 0;
const test = (name, fn) => { fn(); passed += 1; console.log(`  ✔ ${name}`); };
const suites = lerSuitesDaCI();
const soma = (lista) => lista.reduce((a, n) => a + pesoDe(n), 0);

console.log('\nCI em partes');
test('toda suíte cai em exatamente uma parte, com 1 a 8 partes, e cada parte mantém a ordem da lista', () => {
  assert.ok(suites.length > 200, `a CI tem ${suites.length} suítes`);
  for (let total = 1; total <= 8; total += 1) {
    const partes = dividir(suites, total);
    assert.equal(partes.length, total);
    assert.deepEqual(partes.flat().sort(), [...suites].sort(), `${total} partes: suíte perdida ou repetida`);
    for (const p of partes) assert.deepEqual(p, suites.filter((s) => p.includes(s)));
  }
});

// Os test:* que não são suíte offline: os executores, os que encadeiam outros e os de rede real ou manuais (o motivo de cada um está em README_TESTES.md, "Fora do CI e por quê").
const FORA_DE_PROPOSITO = ['test:ci', 'test:externos', 'test:externos:reddit', 'test:externos:tts', 'test:externos:deezer', 'test:externos:spotdl', 'test:externos:media',
  'test:tts', 'test:newswire', 'test:gtao', 'test:weekly-gtaforums', 'test:weekly-browser', 'test:soak2h'];

test('suíte nova esquecida fora da lista da CI derruba este teste: todo test:* do package.json está na CI, no registro dos externos ou na lista dos que ficam fora de propósito', () => {
  const externos = new Set(lerRegistro().externos.map((e) => e.teste));
  const esquecidas = Object.keys(lerScripts()).filter((n) => n.startsWith('test:') && !suites.includes(n) && !externos.has(n) && !FORA_DE_PROPOSITO.includes(n));
  assert.deepEqual(esquecidas, [], 'acrescente em SUITES (scripts/run-ci.mjs)');
});

test('a mesma lista dá sempre as mesmas partes (cada máquina calcula a sua sozinha)', () => {
  assert.deepEqual(dividir(suites, 3), dividir([...suites], 3));
});

test('suíte nova, sem tempo medido, também entra em uma parte', () => {
  const partes = dividir([...suites, 'test:nova-sem-peso'], 3);
  assert.equal(partes.flat().filter((s) => s === 'test:nova-sem-peso').length, 1);
});

test('as 3 partes têm duração parecida e os tempos da tabela são de suítes que existem', () => {
  const somas = dividir(suites, 3).map(soma);
  assert.ok(Math.max(...somas) - Math.min(...somas) <= 5, `partes de ${somas.join(', ')} s`);
  const sobrando = Object.keys(PESO_S).filter((n) => !suites.includes(n));
  assert.deepEqual(sobrando, [], 'tempo de suíte que saiu da CI: tire da tabela');
});

test('parte mal escrita dá erro, em vez de rodar zero suítes e passar verde', () => {
  assert.deepEqual(lerParte('2/3'), { parte: 2, total: 3 });
  for (const ruim of ['', '0/3', '4/3', '1/0', '1', '1-3', 'a/b', '1/3/5', ' 1/3', undefined, null]) assert.throws(() => lerParte(ruim), /parte inválida/, String(ruim));
});

test('o GitHub Actions pede todas as partes do mesmo total, e o resultado final exige as partes e o app', () => {
  const yml = fs.readFileSync(path.join(RAIZ, '.github', 'workflows', 'testes.yml'), 'utf8').replace(/\r\n/g, '\n');
  const total = Number(/run-ci\.mjs --parte=\$\{\{ matrix\.parte \}\}\/(\d+)/.exec(yml)?.[1]);
  const pedidas = /^\s+parte: \[([\d, ]+)\]/m.exec(yml)?.[1].split(',').map(Number);
  assert.ok(total >= 1, 'o passo das suítes usa --parte');
  assert.deepEqual(pedidas, Array.from({ length: total }, (_, i) => i + 1), `partes pedidas: ${pedidas} de ${total}`);
  assert.match(yml, /needs: \[suites, app\]\n\s+if: always\(\)/);
  assert.match(yml, /test "\$\{\{ needs\.suites\.result \}\}" = success && test "\$\{\{ needs\.app\.result \}\}" = success/);
});

test('o executor usa a divisão (e sem --parte continua rodando tudo)', () => {
  const ci = fs.readFileSync(path.join(RAIZ, 'scripts', 'run-ci.mjs'), 'utf8');
  assert.match(ci, /parte \? dividir\(SUITES, parte\.total\)\[parte\.parte - 1\] : SUITES/);
  assert.match(ci, /for \(const name of escolhidas\)/);
});

console.log(`\n${passed} testes OK`);
