// Testes de src/utils/promptBudget.js (orçamento de prompt, erro de tamanho seguro). Sem Discord e sem rede externa: o único
// servidor é um loopback efêmero (127.0.0.1, porta 0) fechado ao fim, para ter um IncomingMessage de verdade.
// Execução: npm run test:inputlimits   (ou: node tests/test-input-limits.js)
import assert from 'node:assert/strict';
import http from 'node:http';
import { PassThrough, Readable } from 'node:stream';
import axios from 'axios';
import {
  buildChatLog, clipHeadTail, isTooLargeError, errorBodyText, sizeErrorText, estimateTokens, SIZE_ERROR_MARKER,
} from '../src/utils/promptBudget.js';

let passed = 0;
const failures = [];
const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ✔ ${name}`); }
  catch (e) { failures.push(name); console.log(`  ✘ FALHA ${name}\n      ${String(e?.message ?? e).split('\n')[0]}`); }
};
const wellFormed = (s) => s.isWellFormed();

// ---------------------------------------------------------------- clipHeadTail
console.log('clipHeadTail');
await test('texto que cabe volta idêntico', () => assert.equal(clipHeadTail('abc', 10), 'abc'));
await test('nunca passa de max e mantém início e fim', () => {
  const s = `INICIO-${'m'.repeat(5000)}-FIM`;
  for (const max of [20, 50, 100, 600, 1000]) {
    const r = clipHeadTail(s, max);
    assert.ok(r.length <= max, `${r.length} > ${max}`);
    assert.ok(r.startsWith('INICIO'), 'perdeu o início');
    assert.ok(r.endsWith('FIM'), 'perdeu o fim');
    assert.ok(r.includes(' [...] '));
  }
});
await test('divide 70% início / 30% fim', () => {
  const r = clipHeadTail('a'.repeat(1000) + 'b'.repeat(1000), 507);
  const [head, tail] = r.split(' [...] ');
  assert.equal(head.length + tail.length, 500);
  assert.ok(head.length > tail.length && /^a+$/.test(head) && /^b+$/.test(tail));
});
await test('max pequeno só fatia; zero, negativo e inválido viram vazio', () => {
  assert.equal(clipHeadTail('abcdefghijklmnopqrstuvwxyz', 5), 'abcde');
  for (const m of [0, -1, NaN, undefined]) assert.equal(clipHeadTail('abc', m), '');
  assert.equal(clipHeadTail(null, 10), '');
});
await test('não parte emoji na junção do início nem do fim', () => {
  for (let n = 60; n < 90; n++) {
    const r = clipHeadTail(`${'a'.repeat(n)}${'😀'.repeat(60)}${'b'.repeat(n)}${'😀'.repeat(60)}`, 100);
    assert.ok(r.length <= 100 && wellFormed(r), `n=${n}`);
  }
});

// ---------------------------------------------------------------- buildChatLog
console.log('buildChatLog');
const mk = (n, len = 30) => Array.from({ length: n }, (_, i) => ({ time: `10:${String(i % 60).padStart(2, '0')}`, user: `user${i}`, content: `msg${i} ${'x'.repeat(len)}` }));
await test('conversa curta entra inteira, na ordem, sem quebra final', () => {
  const r = buildChatLog(mk(3));
  assert.equal(r.used, 3);
  assert.equal(r.total, 3);
  assert.equal(r.truncated, false);
  assert.equal(r.clipped, 0);
  const lines = r.log.split('\n');
  assert.equal(lines.length, 3);
  assert.ok(lines[0].startsWith('[10:00] user0: msg0') && lines[2].startsWith('[10:02] user2: msg2'));
  assert.ok(!r.log.endsWith('\n'));
});
await test('100 mensagens de 4000 caracteres: nunca passa de 20000 e mantém as mais NOVAS', () => {
  const msgs = Array.from({ length: 100 }, (_, i) => ({ time: 't', user: `u${i}`, content: `m${i} ${'y'.repeat(4000)}` }));
  const r = buildChatLog(msgs);
  assert.ok(r.log.length <= 20000, `log=${r.log.length}`);
  assert.equal(r.total, 100);
  assert.equal(r.truncated, true);
  assert.ok(r.used >= 25 && r.used < 100, `used=${r.used}`);
  assert.equal(r.clipped, r.used);
  assert.ok(r.log.includes(': m99 '), 'faltou a mais nova');
  assert.ok(!r.log.includes(': m0 '), 'a mais antiga não deveria caber');
  const first = Number(/\[t\] u(\d+):/.exec(r.log)[1]);
  assert.equal(first, 100 - r.used, 'a janela precisa ser contínua até a última');
});
await test('47 de 100 mensagens de ~400 caracteres (cenário medido nos relatórios)', () => {
  const r = buildChatLog(mk(100, 400));
  assert.ok(r.log.length <= 20000);
  assert.ok(r.used > 30 && r.used < 100, `used=${r.used}`);
  assert.equal(r.truncated, true);
  assert.ok(r.log.includes('msg99 '));
});
await test('cada mensagem longa é encurtada com início e fim (perMsg)', () => {
  const r = buildChatLog([{ time: 't', user: 'u', content: `COMECO ${'z'.repeat(3000)} FINAL` }], { perMsg: 300 });
  assert.equal(r.clipped, 1);
  assert.ok(r.log.length <= '[t] u: '.length + 300);
  assert.ok(r.log.includes('COMECO') && r.log.endsWith('FINAL') && r.log.includes('[...]'));
});
await test('mensagens vazias são ignoradas e não contam no total', () => {
  const r = buildChatLog([{ time: 't', user: 'a', content: '' }, { time: 't', user: 'b', content: '   ' }, { time: 't', user: 'c', content: 'oi' }, null, { time: 't', user: 'd' }]);
  assert.equal(r.total, 1);
  assert.equal(r.used, 1);
  assert.equal(r.log, '[t] c: oi');
});
await test('uma mensagem sozinha acima do teto entra encurtada em vez de sumir', () => {
  const r = buildChatLog([{ time: 't', user: 'u', content: 'q'.repeat(5000) }], { maxChars: 1000, perMsg: 4000 });
  assert.equal(r.used, 1);
  assert.ok(r.log.length <= 1000 && r.log.length > 500);
  assert.equal(r.clipped, 1);
});
await test('entrada inválida devolve log vazio', () => {
  for (const bad of [undefined, null, 'texto', 5, {}]) {
    const r = buildChatLog(bad);
    assert.deepEqual([r.log, r.used, r.total, r.truncated], ['', 0, 0, false]);
  }
});
await test('respeita YUI_SUMMARY_MAX_CHARS e YUI_SUMMARY_PER_MESSAGE (ambiente injetado) e aceita opções explícitas', () => {
  const msgs = mk(100, 400);
  const small = buildChatLog(msgs, { env: { YUI_SUMMARY_MAX_CHARS: '3000', YUI_SUMMARY_PER_MESSAGE: '100' } });
  assert.ok(small.log.length <= 3000 && small.clipped > 0);
  const explicit = buildChatLog(msgs, { maxChars: 2500, perMsg: 200, env: { YUI_SUMMARY_MAX_CHARS: '9000' } });
  assert.ok(explicit.log.length <= 2500);
  const bad = buildChatLog(msgs, { env: { YUI_SUMMARY_MAX_CHARS: 'abc' } });
  assert.ok(bad.log.length <= 20000 && bad.log.length > 15000);
});
await test('é rápido (100 mensagens de 4000 caracteres em poucos ms)', () => {
  const msgs = Array.from({ length: 100 }, (_, i) => ({ time: 't', user: `u${i}`, content: 'w'.repeat(4000) }));
  const t0 = performance.now();
  for (let i = 0; i < 50; i++) buildChatLog(msgs);
  assert.ok((performance.now() - t0) / 50 < 20, 'lento');
});

// ---------------------------------------------------------------- isTooLargeError
console.log('isTooLargeError (seguro, C2)');
const stat = (status, data, message = `Request failed with status code ${status}`) => ({ message, response: { status, data } });
await test('413 é tamanho, sempre', () => {
  assert.equal(isTooLargeError(stat(413, 'x')), true);
  assert.equal(isTooLargeError(stat(413, undefined)), true);
});
await test('400/422 com mensagem de contexto/tamanho no corpo (string, objeto, Buffer)', () => {
  assert.equal(isTooLargeError(stat(400, 'This model maximum context length is 8192 tokens')), true);
  assert.equal(isTooLargeError(stat(400, { error: { message: 'Context size has been exceeded.' } })), true);
  assert.equal(isTooLargeError(stat(422, Buffer.from('input is too long for this model'))), true);
  assert.equal(isTooLargeError(stat(400, { error: { message: 'The input token count (150000) exceeds the maximum number of tokens allowed' } })), true);
  assert.equal(isTooLargeError(stat(400, new Uint8Array(Buffer.from('prompt is too large')))), true);
  assert.equal(isTooLargeError(stat(400, new TextEncoder().encode('too many tokens').buffer)), true);
});
await test('400 sem sinal de tamanho só conta com prompt estimado grande', () => {
  assert.equal(isTooLargeError(stat(400, { error: { message: 'chave inválida' } })), false);
  assert.equal(isTooLargeError(stat(400, { error: { message: 'chave inválida' } }), 11999), false);
  assert.equal(isTooLargeError(stat(400, { error: { message: 'chave inválida' } }), 12001), true);
  assert.equal(isTooLargeError(stat(422, ''), 20000), true);
});
await test('429, 5xx, rede e cota NUNCA são tamanho (mantém o alerta ao dono)', () => {
  for (const s of [429, 500, 502, 503, 401, 403, 404]) {
    assert.equal(isTooLargeError(stat(s, 'context too long')), false, String(s));
    assert.equal(isTooLargeError(stat(s, 'x'), 50000), false, `${s} com prompt grande`);
  }
  assert.equal(isTooLargeError(new Error('ECONNRESET')), false);
  assert.equal(isTooLargeError({ message: 'timeout of 15000ms exceeded', code: 'ECONNABORTED' }, 99999), false);
});
await test('lê status de err.status, statusCode e da mensagem quando não há response', () => {
  assert.equal(isTooLargeError({ status: 413, message: 'x' }), true);
  assert.equal(isTooLargeError({ statusCode: 413 }), true);
  assert.equal(isTooLargeError(new Error('Request failed with status code 413')), true);
  assert.equal(isTooLargeError('Request failed with status code 413'), true);
  assert.equal(isTooLargeError(new Error('Request failed with status code 400: context length exceeded')), true);
});
await test('NUNCA lança com lixo: null, números, objetos circulares, getters que lançam', () => {
  const circular = { message: 'x', response: { status: 400, data: {} } };
  circular.response.data.self = circular.response.data;
  const getter = { get message() { throw new Error('boom'); }, get response() { throw new Error('boom2'); } };
  for (const bad of [null, undefined, 0, 42, true, [], {}, 'texto', circular, getter, { response: null }, { response: { status: 'abc' } }]) {
    assert.doesNotThrow(() => isTooLargeError(bad, 1000), String(bad));
    assert.doesNotThrow(() => isTooLargeError(bad, NaN));
  }
  assert.equal(isTooLargeError(circular), false);
  assert.equal(isTooLargeError(getter), false);
});
await test('corpo que é STREAM é ignorado sem lançar: PassThrough, Readable, web ReadableStream', () => {
  const pt = new PassThrough();
  pt.write('Context size has been exceeded.');
  const rd = Readable.from(['Context size has been exceeded.']);
  const web = new ReadableStream();
  for (const body of [pt, rd, web]) {
    assert.doesNotThrow(() => isTooLargeError(stat(400, body)));
    assert.equal(isTooLargeError(stat(400, body)), false, 'stream não é lido: sem tamanho sem prompt grande');
    assert.equal(isTooLargeError(stat(400, body), 13000), true);
    assert.equal(errorBodyText(stat(400, body)), '');
  }
  pt.destroy(); rd.destroy();
});
await test('errorBodyText limita o tamanho e entende string, Buffer e objeto', () => {
  assert.equal(errorBodyText(stat(400, 'a'.repeat(5000))).length, 2000);
  assert.equal(errorBodyText(stat(400, Buffer.from('b'.repeat(5000)))).length, 2000);
  assert.equal(errorBodyText(stat(400, { error: 'ctx' })), 'ctx');
  assert.equal(errorBodyText(stat(400, { error: { message: 'm' } })), '{"message":"m"}');
  assert.equal(errorBodyText(stat(400, { outro: 1 })), '{"outro":1}');
  assert.equal(errorBodyText(undefined), '');
  assert.equal(errorBodyText({}), '');
});

// IncomingMessage de verdade e erro real do axios com responseType 'stream' (como tryLocal faz com o LM Studio).
const srv = http.createServer((req, res) => {
  res.statusCode = 400;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ error: { message: 'Context size has been exceeded.' } }));
});
await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
const port = srv.address().port;
try {
  await test('a premissa: JSON.stringify de um IncomingMessage LANÇA (era o furo do plano original)', async () => {
    const incoming = await new Promise((resolve, reject) => { http.get({ host: '127.0.0.1', port }, resolve).on('error', reject); });
    try { assert.throws(() => JSON.stringify(incoming), /circular/i); } finally { incoming.destroy(); }
  });
  await test('IncomingMessage real como corpo: não lança, é ignorado', async () => {
    const incoming = await new Promise((resolve, reject) => { http.get({ host: '127.0.0.1', port }, resolve).on('error', reject); });
    try {
      const err = { message: 'Request failed with status code 400', response: { status: 400, data: incoming } };
      assert.doesNotThrow(() => isTooLargeError(err, 0));
      assert.equal(isTooLargeError(err, 0), false);
      assert.equal(isTooLargeError(err, 13000), true);
      assert.equal(errorBodyText(err), '');
    } finally { incoming.destroy(); }
  });
  await test('erro real do axios (responseType stream, 400): não lança; só a mensagem e o tamanho estimado decidem', async () => {
    let caught = null;
    try { await axios.post(`http://127.0.0.1:${port}/v1/chat/completions`, { a: 1 }, { responseType: 'stream', timeout: 5000 }); } catch (e) { caught = e; }
    assert.ok(caught, 'o servidor falso devolve 400');
    try {
      assert.equal(caught.response.status, 400);
      assert.equal(typeof caught.response.data.pipe, 'function', 'o corpo é um stream');
      assert.doesNotThrow(() => isTooLargeError(caught, 5000));
      assert.equal(isTooLargeError(caught, 5000), false);
      assert.equal(isTooLargeError(caught, 12500), true);
    } finally { caught.response?.data?.destroy?.(); }
  });
} finally {
  srv.closeAllConnections?.();
  await new Promise((resolve) => srv.close(resolve));
}

console.log('sizeErrorText, estimateTokens');
await test('sizeErrorText traz a frase que o projeto já trata como erro (minúsculas)', () => {
  const t = sizeErrorText(30000);
  assert.ok(t.includes('erro ao processar seu pedido'));
  assert.ok(t.includes(SIZE_ERROR_MARKER));
  assert.ok(t.includes('cerca de 30 mil tokens'));
  assert.ok(/erro ao processar seu pedido/i.test(t), 'mesma checagem do isErrorReply');
});
await test('sizeErrorText sem estimativa útil omite o parêntese', () => {
  for (const v of [0, 400, NaN, undefined, -5]) assert.ok(!sizeErrorText(v).includes('mil tokens'), String(v));
  assert.ok(sizeErrorText(NaN).endsWith('Encurte o texto ou mande em partes.'));
});
await test('estimateTokens: 3,5 caracteres por token', () => {
  assert.equal(estimateTokens(35000), 10000);
  assert.equal(estimateTokens(1), 1);
  assert.equal(estimateTokens(0), 0);
  assert.equal(estimateTokens(-4), 0);
  assert.equal(estimateTokens('x'), 0);
});

console.log(`\n${passed} ok, ${failures.length} falha(s)`);
if (failures.length) { console.log(`FALHAS: ${failures.join(' | ')}`); process.exit(1); }
