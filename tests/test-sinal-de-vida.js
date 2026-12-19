// O SINAL DE VIDA (src/operacao/sinalDeVida.js): a batida num serviço externo que avisa quando ela PARA. Desligado por padrão, só com tudo de pé, sem dado nenhum, e o endereço nunca aparece
// no log. Com fetch, relógio e estado falsos; nada sai da máquina. Execução: npm run test:sinaldevida
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { configDoSinal, tudoDePe, criarSinalDeVida, SAUDE_VALE_MS } from '../src/operacao/sinalDeVida.js';

let passed = 0;
const test = async (nome, fn) => { await fn(); passed += 1; console.log(`  ok   ${nome}`); };
const URL_FALSA = 'https://sinal.exemplo.test/ping/SEGREDO-DO-ENDERECO';
const AGORA = Date.parse('2026-12-19T15:00:00Z');
const de = (ms) => new Date(AGORA - ms).toISOString();
const bom = () => ({ estado: 'rodando', processos: {
  cerebro: { estado: 'pronto', ultimaSaude: { em: de(5_000), pronto: true } },
  bot: { estado: 'pronto', ultimaSaude: { em: de(5_000), pronto: true, discord: true, canal: true } },
} });
function montar({ env = { YUI_SINAL_DE_VIDA_URL: URL_FALSA }, estado = bom, responder = async () => ({ ok: true, status: 200, body: null }) } = {}) {
  const pedidos = []; const linhas = []; const timers = [];
  const sinal = criarSinalDeVida({
    config: configDoSinal(env), estado: () => estado(), agora: () => AGORA, log: (nivel, msg) => linhas.push(`${nivel} ${msg}`),
    buscar: async (...a) => { pedidos.push(a); return responder(); },
    relogio: { setInterval: (fn, ms) => { const t = { fn, ms, vivo: true, unref() { t.solto = true; } }; timers.push(t); return t; }, clearInterval: (t) => { t.vivo = false; } },
  });
  return { sinal, pedidos, linhas, timers };
}

await test('desligado por padrão: sem endereço não agenda, não chama e não escreve nada', async () => {
  const m = montar({ env: {} });
  assert.equal(m.sinal.iniciar(), false); assert.equal(await m.sinal.bater(), 'desligado');
  assert.deepEqual([m.pedidos.length, m.linhas.length, m.timers.length], [0, 0, 0]);
});

await test('só https, sem usuário e senha; intervalo de 1 a 60 min', async () => {
  for (const ruim of ['http://sinal.exemplo.test/x', 'ftp://x.test', 'https://u:s@x.test/y', 'nada', 'file:///c:/x']) {
    const c = configDoSinal({ YUI_SINAL_DE_VIDA_URL: ruim }); assert.deepEqual([c.ligado, c.motivo, c.url], [false, 'endereco-invalido', null], ruim);
  }
  const m = montar({ env: { YUI_SINAL_DE_VIDA_URL: 'http://sinal.exemplo.test/SEGREDO-DO-ENDERECO' } });
  assert.equal(m.sinal.iniciar(), false); assert.match(m.linhas[0], /precisa ser um endereço https/); assert.ok(!m.linhas.join().includes('SEGREDO'));
  assert.deepEqual(['', '1', '60', '0', '61', 'x', '10'].map((v) => configDoSinal({ YUI_SINAL_DE_VIDA_URL: URL_FALSA, YUI_SINAL_DE_VIDA_MIN: v }).cadaMs / 60_000), [5, 1, 60, 5, 5, 5, 10]);
});

await test('com tudo de pé bate: GET vazio, sem cabeçalho, corpo nem dado da Yui, sem seguir redirecionamento', async () => {
  const m = montar();
  assert.equal(m.sinal.iniciar(), true); assert.equal(m.sinal.iniciar(), false, 'não agenda duas vezes');
  assert.deepEqual([m.timers.length, m.timers[0].ms, m.timers[0].solto], [1, 300_000, true]);
  m.timers[0].fn(); await new Promise((r) => setImmediate(r));
  assert.equal(m.pedidos.length, 1);
  const [url, o] = m.pedidos[0];
  assert.equal(url, URL_FALSA); assert.deepEqual(Object.keys(o).sort(), ['method', 'redirect', 'signal']); assert.deepEqual([o.method, o.redirect], ['GET', 'error']);
  m.sinal.parar(); assert.equal(m.timers[0].vivo, false);
});

await test('qualquer parte fora do ar cala: o silêncio é o aviso', async () => {
  const casos = {
    'supervisor-parado': (e) => { e.estado = 'parando'; }, 'cerebro-fora': (e) => { e.processos.cerebro.estado = 'esperando'; }, 'bot-fora': (e) => { delete e.processos.bot; },
    'cerebro-sem-resposta': (e) => { e.processos.cerebro.ultimaSaude.em = de(SAUDE_VALE_MS + 1); }, 'bot-sem-resposta': (e) => { e.processos.bot.ultimaSaude = null; },
    'discord-fora': (e) => { e.processos.bot.ultimaSaude.discord = false; }, 'canal-fora': (e) => { e.processos.bot.ultimaSaude.canal = false; },
  };
  for (const [motivo, estragar] of Object.entries(casos)) {
    const e = bom(); estragar(e);
    assert.deepEqual(tudoDePe(e, AGORA), { ok: false, motivo });
    const m = montar({ estado: () => e }); assert.equal(await m.sinal.bater(), 'calado'); assert.equal(m.pedidos.length, 0, motivo);
  }
  assert.deepEqual(tudoDePe(bom(), AGORA), { ok: true, motivo: null });
  for (const nada of [null, {}, { estado: 'rodando' }]) assert.equal(tudoDePe(nada, AGORA).ok, false);
});

await test('falha de rede ou do serviço não lança, e o log só fala quando a situação muda, sem o endereço', async () => {
  let modo = 'rede';
  const m = montar({ responder: async () => { if (modo === 'rede') throw new TypeError(`fetch failed ${URL_FALSA}`); return modo === 'ok' ? { ok: true, status: 200 } : { ok: false, status: 503 }; } });
  assert.deepEqual([await m.sinal.bater(), await m.sinal.bater()], ['falhou', 'falhou']);
  modo = 'http'; assert.equal(await m.sinal.bater(), 'falhou');
  modo = 'ok'; assert.deepEqual([await m.sinal.bater(), await m.sinal.bater()], ['enviado', 'enviado']);
  assert.equal(m.linhas.length, 3); assert.match(m.linhas[0], /não saiu \(TypeError\)/); assert.match(m.linhas[1], /respondeu 503/); assert.match(m.linhas[2], /chegando/);
  assert.ok(!m.linhas.join().includes('SEGREDO'));
});

await test('uma batida por vez; estado que lança não derruba o supervisor', async () => {
  let soltar; const presa = new Promise((r) => { soltar = r; });
  const m = montar({ responder: async () => { await presa; return { ok: true, status: 200 }; } });
  const a = m.sinal.bater(); assert.equal(await m.sinal.bater(), 'ocupado'); soltar(); assert.equal(await a, 'enviado');
  assert.equal(await montar({ estado: () => { throw new Error('x'); } }).sinal.bater(), 'falhou');
});

await test('o supervisor liga o sinal depois de subir e para antes de sair; o endereço não entra no arquivo de estado', () => {
  const fonte = fs.readFileSync(new URL('../src/supervisor.js', import.meta.url), 'utf8');
  assert.match(fonte, /supervisor\.iniciar\(\);\r?\nsinalDeVida\.iniciar\(\);/); assert.match(fonte, /clearInterval\(pararTimer\);\r?\n\s+sinalDeVida\.parar\(\);/);
  assert.ok(!/gravarEstado:.*[sS]inal/.test(fonte));
});

console.log(`\n${passed} testes OK`);
