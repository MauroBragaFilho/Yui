// Fora do ar (YUI_FORA_DO_AR, padrão desligada): perceber que o computador dormiu ou que a Yui caiu, refazer a tarefa do dia que se perdeu, contar ao dono e responder por conversa.
// O relógio é falso do começo ao fim (nenhum teste espera o tempo passar), a agenda do cérebro e a do bot são as de verdade com um node-cron falso, e nada vai para a rede.
//   A. a chave, o arquivo e o que ele aguenta
//   B. as contas: a última hora marcada, os prazos, juntar períodos, as frases de quando foi
//   C. o serviço: a noite de 21/12/2026, o reinício rápido na hora errada, a subida depois de uma queda, o aviso que não sai, o relógio acertado
//   D. a agenda do cérebro: quem se registra, o que é refeito e até quando, um relatório da manhã só
//   E. o bot: o reset do GTA de quem dormiu às 06:00 UTC
//   F. a conversa: o que é e o que não é pergunta, a resposta, as portas (app e Desktop)
//   G. o que veio junto: o log do supervisor no relatório de saúde e o dia no lembrete muito atrasado
// Execução: npm run test:foradoar   (node tests/test-fora-do-ar.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-fora-do-ar-'));
const DONO = '111111111111111111';
Object.assign(process.env, { DATABASE_DIR: tmp, YUI_OWNER_ID: DONO, YUI_ALERTS: 'false', YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), LOG_LEVEL: 'error' });
for (const k of ['YUI_FORA_DO_AR', 'YUI_FORA_DO_AR_MIN', 'YUI_SILENCIO', 'YUI_FUSO', 'YUI_LAB', 'YUI_DESKTOP', 'YUI_CANAL_YOUTUBE', 'YUI_MORNING_REPORT', 'YUI_MORNING_REPORT_HOUR', 'YUI_HEALTH_REPORT', 'YUI_AVISOS_FILTRO', 'YUI_POLICY_MODE']) delete process.env[k];
process.chdir(tmp);

let passed = 0;
const failures = [];
const test = async (name, fn) => {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (err) {
    failures.push(name);
    console.log(`  FALHA ${name}\n        ${String(err?.stack ?? err).split('\n').slice(0, 8).join('\n        ')}`);
  }
};
const imp = (rel) => import(pathToFileURL(path.join(repoRoot, rel)).href);
const vivo = setInterval(() => {}, 1000); // os temporizadores do serviço não seguram o processo; este segura até o fim dos testes
const mudo = { debug() {}, info() {}, warn() {}, error() {} };

const S = await imp('src/core/foraDoAr/servico.js');
const C = await imp('src/core/foraDoAr/conversa.js');
const { instanteNoFuso } = await imp('src/core/fuso.js');
const CB = 'America/Cuiaba';
const MIN = 60_000;
const H = 60 * MIN;
/** O instante em que o relógio de Cuiabá marca isto. */
const em = (dia, hora, minuto = 0, mes = 12, ano = 2026) => instanteNoFuso(ano, mes, dia, hora, minuto, CB).getTime();
const LIGADA = { YUI_FORA_DO_AR: 'ativo', YUI_FUSO: CB, YUI_SILENCIO: '23-07' };

let n = 0;
/** O serviço com um relógio que só anda quando o teste manda. `dormir(ms)`: o tempo passa sem nenhuma passada. */
function montar({ inicio, env = LIGADA, arquivo = path.join(tmp, `e${(n += 1)}.json`), ligadoHa = 100 * 24 * H, tarefas = [], avisar = null, discord = () => true, esperaMs = 50 } = {}) {
  const r = { t: inicio, avisos: [], rodou: [], parado: false, arquivo };
  r.s = S.criarForaDoAr({
    env, logger: mudo, arquivo, agora: () => r.t, pcLigadoHaMs: () => (typeof ligadoHa === 'function' ? ligadoHa() : ligadoHa), discordPronto: discord, esperaMs,
    avisar: async (titulo, detalhe) => { r.avisos.push({ titulo, detalhe, em: r.t }); return avisar ? avisar() : true; },
    relogio: { setInterval: () => ({}), clearInterval: () => { r.parado = true; } },
  });
  for (const x of tarefas) r.s.registrar({ timezone: CB, minuto: 0, prazo: S.porHoras(4), rodar: async () => { r.rodou.push([x.nome, r.t]); return true; }, rotulo: `o ${x.nome}`, ...x });
  /** Fica de pé por `ms`, com uma passada a cada 30 s; `aCada(t)` faz o papel do node-cron. */
  r.andar = async (ms, aCada = null) => { const fim = r.t + ms; while (r.t + 30_000 <= fim) { r.t += 30_000; aCada?.(r.t); await r.s.passada(); } };
  r.dormir = (ms) => { r.t += ms; };
  r.ler = () => JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  return r;
}

console.log('Fora do ar');
console.log('\nA. A chave e o arquivo');
await test('só "ativo" liga; o mínimo para contar fica entre 2 e 1440 minutos', () => {
  for (const v of [undefined, '', 'off', 'true', '1', 'on', 'sim']) assert.equal(S.foraDoArLigado({ YUI_FORA_DO_AR: v }), false, String(v));
  for (const v of ['ativo', ' Ativo ', 'ATIVO']) assert.equal(S.foraDoArLigado({ YUI_FORA_DO_AR: v }), true);
  for (const [v, min] of [[undefined, 10], ['', 10], ['1', 10], ['2', 2], ['45', 45], ['1440', 1440], ['1441', 10], ['abc', 10], ['5.5', 10], ['-3', 10]]) assert.equal(S.minimoParaContarMs({ YUI_FORA_DO_AR_MIN: v }), min * MIN, String(v));
});
await test('a primeira subida não inventa ausência; a chave desligada apaga o arquivo que sobrou', () => {
  const arquivo = path.join(tmp, 'fora-do-ar.json');
  const r = montar({ inicio: em(20, 12), arquivo }); r.s.iniciar();
  const e = r.ler(); assert.deepEqual(e.periodos, []); assert.equal(e.desde, em(20, 12)); assert.equal(e.sinal, em(20, 12));
  S.apagarForaDoAr({ DATABASE_DIR: tmp }); assert.equal(fs.existsSync(arquivo), false); S.apagarForaDoAr({ DATABASE_DIR: tmp });
});
await test('arquivo ilegível, de outro formato ou com lixo dentro vale como vazio, e a subida segue', async () => {
  for (const bruto of ['', '{', '[]', 'null', '{"sinal":"ontem","periodos":{"a":1},"feitas":[1],"curtos":"x","relato":5}', '{"periodos":[null,{"de":5,"ate":1},{"de":"a","ate":"b"}]}']) {
    const arquivo = path.join(tmp, `lixo${(n += 1)}.json`); fs.writeFileSync(arquivo, bruto);
    const r = montar({ inicio: em(20, 12), arquivo }); r.s.iniciar(); await r.andar(10 * MIN);
    assert.deepEqual(r.ler().periodos, [], bruto); assert.equal(r.avisos.length, 0);
  }
});
await test('o disco que não grava não derruba a passada (um aviso só no log)', async () => {
  const pasta = path.join(tmp, 'ocupado.json'); fs.mkdirSync(path.join(pasta, 'dentro'), { recursive: true });
  const avisos = []; const s = S.criarForaDoAr({ env: LIGADA, arquivo: pasta, logger: { ...mudo, warn: (m) => avisos.push(m) }, agora: () => em(20, 12), relogio: { setInterval: () => ({}), clearInterval() {} } });
  s.iniciar(); await s.passada(); s.feita('x'); assert.equal(avisos.length, 1); assert.match(avisos[0], /não consegui gravar o sinal/);
});
await test('o sinal vai ao disco no máximo uma vez por minuto', async () => {
  const r = montar({ inicio: em(20, 12) }); r.s.iniciar();
  const vistos = new Set(); for (let i = 0; i < 20; i += 1) { await r.andar(30_000); vistos.add(r.ler().sinal); }
  assert.equal(vistos.size, 11, 'dez minutos: um sinal por minuto, mais o da subida');
});

console.log('\nB. As contas');
await test('a última hora marcada: no fuso da tarefa, com várias horas por dia e só dentro do intervalo', () => {
  const as3 = { horas: [3], minuto: 0, timezone: CB };
  assert.equal(S.ultimaOcorrencia(as3, em(21, 0, 3), em(21, 7, 55)), em(21, 3));
  assert.equal(S.ultimaOcorrencia(as3, em(21, 3, 1), em(21, 7, 55)), 0); assert.equal(S.ultimaOcorrencia(as3, em(21, 0), em(21, 2, 59)), 0);
  assert.equal(S.ultimaOcorrencia(as3, em(18, 0), em(21, 2)), em(20, 3), 'dias fora: só a mais nova');
  const leitura = { horas: [7, 19], timezone: CB };
  assert.equal(S.ultimaOcorrencia(leitura, em(21, 6), em(21, 20)), em(21, 19)); assert.equal(S.ultimaOcorrencia(leitura, em(20, 18), em(21, 6)), em(20, 19));
  const utc = { horas: [5], minuto: 30, timezone: 'UTC' }; // 01:30 em Cuiabá
  assert.equal(S.ultimaOcorrencia(utc, em(21, 0, 3), em(21, 7)), em(21, 1, 30));
  assert.equal(S.ultimaOcorrencia(as3, em(31, 12), em(1, 4, 0, 1, 2027)), em(1, 3, 0, 1, 2027), 'vira o ano');
});
await test('os prazos: até a hora tal do mesmo dia, ou por um número de horas', () => {
  const ate12 = S.ateAHora(12, CB);
  assert.equal(ate12(em(21, 8), em(21, 11, 59)), true); assert.equal(ate12(em(21, 8), em(21, 12)), false); assert.equal(ate12(em(20, 8), em(21, 9)), false);
  assert.equal(S.ateAHora(24, CB)(em(21, 21), em(21, 23, 59)), true); assert.equal(S.ateAHora(24, CB)(em(21, 21), em(22, 0)), false);
  assert.equal(S.porHoras(4)(em(21, 3), em(21, 6, 59)), true); assert.equal(S.porHoras(4)(em(21, 3), em(21, 7)), false);
});
await test('juntar: pouco tempo de pé no meio é um período só, com o motivo do pedaço maior; o que já foi contado não muda', () => {
  const p = [];
  S.juntarPeriodo(p, { de: em(21, 1), ate: em(21, 1, 10), motivo: 'dormiu' });
  S.juntarPeriodo(p, { de: em(21, 1, 20), ate: em(21, 3), motivo: 'pc' });
  assert.equal(p.length, 1); assert.deepEqual({ ...p[0] }, { de: em(21, 1), ate: em(21, 3), motivo: 'pc', partes: 2, fora: 110 * MIN, maior: 100 * MIN, contado: false });
  S.juntarPeriodo(p, { de: em(21, 3, 16), ate: em(21, 3, 30), motivo: 'dormiu' }); assert.equal(p.length, 2, '16 minutos de pé: outro período');
  p[1].contado = true; S.juntarPeriodo(p, { de: em(21, 3, 31), ate: em(21, 4), motivo: 'dormiu' }); assert.equal(p.length, 3);
});
await test('as frases de quando foi: hoje, ontem, virando a noite, em pedaços', () => {
  const agora = em(21, 8);
  const p = (de, ate, extra = {}) => ({ de, ate, partes: 1, fora: ate - de, motivo: 'dormiu', ...extra });
  assert.equal(S.quandoFoi(p(em(21, 0, 3), em(21, 7, 55)), agora, CB), 'das 00:03 às 07:55 (7 h 52 min)');
  assert.equal(S.quandoFoi(p(em(20, 23, 10), em(21, 7)), agora, CB), 'das 23:10 de ontem às 07:00 de hoje (7 h 50 min)');
  assert.equal(S.quandoFoi(p(em(20, 10), em(20, 10, 12)), agora, CB), 'ontem, das 10:00 às 10:12 (12 min)');
  assert.equal(S.quandoFoi(p(em(5, 10), em(6, 13)), agora, CB), 'das 10:00 de 05/12 às 13:00 de 06/12 (1 dia e 3 h)');
  assert.equal(S.quandoFoi(p(em(21, 1), em(21, 3), { partes: 3, fora: 118 * MIN }), agora, CB), 'das 01:00 às 03:00 (1 h 58 min, voltando só por instantes no meio)');
  assert.equal(S.quandoFoi(p(em(21, 1), em(21, 2), { partes: 3, fora: 15 * MIN }), agora, CB), 'das 01:00 às 02:00, 3 vezes, 15 min ao todo');
  for (const [ms, t] of [[20_000, '1 min'], [59 * MIN, '59 min'], [H, '1 h'], [25 * H, '1 dia e 1 h'], [48 * H, '2 dias']]) assert.equal(S.duracao(ms), t);
});

console.log('\nC. O serviço');
/** As tarefas da madrugada de 21/12, com os prazos de verdade. */
const daMadrugada = [
  { nome: 'lab', rotulo: 'a análise do laboratório', horas: [3], prazo: (o, t) => t - o < 4 * H && t < em(21, 7) },
  { nome: 'limpeza', rotulo: 'a limpeza da memória', horas: [1], minuto: 30, prazo: S.porHoras(23) },
  { nome: 'manha', rotulo: 'o relatório da manhã', horas: [8], prazo: S.ateAHora(12, CB), comDiscord: true },
];
await test('a noite de 21/12: dorme às 00:03, acorda por instantes, volta de vez; um aviso só, a limpeza é refeita e a análise fica para a próxima', async () => {
  const r = montar({ inicio: em(20, 22), tarefas: daMadrugada }); r.s.iniciar();
  await r.andar(2 * H + 3 * MIN); // 00:03
  r.dormir(6 * H + 25 * MIN); await r.andar(5 * MIN); // 06:28 a 06:33, só cinco minutos de pé
  assert.deepEqual(r.rodou, [], 'cinco minutos de pé: ainda não mexe em nada');
  r.dormir(69 * MIN); await r.andar(30_000); r.dormir(12 * MIN); // 07:42, instantes
  const volta = r.t + 30_000;
  await r.andar(40 * MIN, (t) => { if (t >= em(21, 8) && t < em(21, 8) + 30_000) r.s.feita('manha'); });
  assert.deepEqual(r.rodou.map(([x]) => x), ['limpeza']); assert.ok(r.rodou[0][1] - volta >= 6 * MIN - 30_000);
  assert.equal(r.avisos.length, 1); const a = r.avisos[0];
  assert.equal(a.titulo, 'Fiquei fora do ar');
  assert.match(a.detalhe, /^Das 00:03 às 07:5\d \(7 h 4\d min, voltando só por instantes no meio\): o computador dormiu\.$/m);
  assert.match(a.detalhe, /^O que se perdeu e eu já refiz: a limpeza da memória\.$/m); assert.match(a.detalhe, /^Ficou para a próxima vez: a análise do laboratório\.$/m);
  assert.ok(!/manhã/.test(a.detalhe), 'o relatório das 08:00 saiu na hora dele'); assert.ok(a.detalhe.length < 500);
  await r.andar(3 * H); assert.equal(r.avisos.length, 1); assert.equal(r.rodou.length, 1); assert.equal(r.ler().periodos.length, 1); assert.deepEqual(r.ler().relato, { refeitas: [], comecadas: [], deixadas: [] });
});
await test('volta às 04:00: refaz a análise na hora, mas a mensagem espera o fim do silêncio', async () => {
  const r = montar({ inicio: em(20, 23), tarefas: daMadrugada }); r.s.iniciar(); await r.andar(H);
  r.dormir(4 * H); await r.andar(10 * MIN);
  assert.deepEqual(r.rodou.map(([x]) => x).sort(), ['lab', 'limpeza']); assert.equal(r.avisos.length, 0);
  await r.andar(3 * H, (t) => { if (t >= em(21, 8) && t < em(21, 8) + 30_000) r.s.feita('manha'); });
  assert.equal(r.avisos.length, 1); assert.ok(r.avisos[0].em >= em(21, 7) && r.avisos[0].em < em(21, 7, 2));
  assert.match(r.avisos[0].detalhe, /já refiz: a (?:análise do laboratório e a limpeza da memória|limpeza da memória e a análise do laboratório)\./);
});
await test('a tarefa que rodou na hora não é refeita, nem quando a Yui reinicia logo depois', async () => {
  const r = montar({ inicio: em(21, 2, 50), tarefas: daMadrugada }); r.s.iniciar();
  await r.andar(10 * MIN + 30_000, (t) => { if (t === em(21, 3)) r.s.feita('lab'); });
  r.s.parar(); r.dormir(30_000);
  const r2 = montar({ inicio: r.t, arquivo: r.arquivo, tarefas: daMadrugada }); r2.s.iniciar(); await r2.andar(2 * H);
  assert.deepEqual(r2.rodou, []); assert.equal(r2.avisos.length, 0);
});
await test('o reinício de 28 segundos bem na hora da tarefa: refaz calada, sem mensagem', async () => {
  const r = montar({ inicio: em(21, 2, 50), tarefas: daMadrugada }); r.s.iniciar(); await r.andar(9 * MIN + 30_000); r.t += 15_000; r.s.parar(); // 02:59:45
  assert.equal(r.parado, true); r.dormir(28_000);
  const r2 = montar({ inicio: r.t, arquivo: r.arquivo, tarefas: daMadrugada.slice(0, 2) }); r2.s.iniciar();
  assert.deepEqual(r2.s.status().perdidas, ['lab']); await r2.andar(20 * MIN);
  assert.deepEqual(r2.rodou.map(([x]) => x), ['lab']); await r2.andar(5 * H); assert.equal(r2.avisos.length, 0); assert.equal(r2.rodou.length, 1);
  assert.deepEqual(r2.ler().periodos, []); assert.equal(r2.ler().curtos.length, 1); assert.deepEqual(r2.ler().relato.refeitas, [], 'não sobra para o aviso de outro dia');
});
await test('um engasgo que pula o segundo da tarefa também conta como perdida', async () => {
  const r = montar({ inicio: em(21, 2, 50), tarefas: daMadrugada }); r.s.iniciar(); await r.andar(40 * MIN); // ninguém chamou feita('lab')
  assert.deepEqual(r.rodou.map(([x]) => x), ['lab']); assert.equal(r.avisos.length, 0);
});
await test('a subida: desligada de propósito, queda do programa, o supervisor que sumiu e o computador que reiniciou', async () => {
  const casos = [
    ['pedido', (r) => r.s.parar(), 100 * 24 * H, /me desligaram de propósito/], ['programa', () => {}, 100 * 24 * H, /o meu programa parou sem aviso/],
    ['programa', (r) => r.s.parar({ aPedido: false }), 100 * 24 * H, /o meu programa parou sem aviso/], ['pc', (r) => r.s.parar(), 60_000, /o computador ficou desligado ou reiniciou/], ['pc', () => {}, 3 * MIN, /desligado ou reiniciou/],
  ];
  for (const [motivo, fim, ligadoHa, frase] of casos) {
    const r = montar({ inicio: em(21, 13) }); r.s.iniciar(); await r.andar(5 * MIN); fim(r); r.dormir(40 * MIN);
    const r2 = montar({ inicio: r.t, arquivo: r.arquivo, ligadoHa }); r2.s.iniciar(); await r2.andar(8 * MIN);
    assert.equal(r2.ler().periodos[0].motivo, motivo); assert.equal(r2.avisos.length, 1, motivo); assert.match(r2.avisos[0].detalhe, frase); assert.match(r2.avisos[0].detalhe, /^Das 13:0\d às 13:4\d \(4\d min\): /); assert.match(r2.avisos[0].detalhe, /Nenhuma tarefa do dia ficou para trás\./);
    assert.ok(r2.avisos[0].em - r.t >= S.ESTAVEL_MS);
  }
});
await test('acordou e foi desligada antes da primeira passada: o sono não se perde', () => {
  const r = montar({ inicio: em(21, 13) }); r.s.iniciar(); r.dormir(2 * H); r.s.parar(); r.s.parar();
  const e = r.ler(); assert.equal(e.periodos.length, 1); assert.equal(e.periodos[0].motivo, 'dormiu'); assert.equal(e.parada.motivo, 'pedido');
});
await test('menos que o mínimo não vira mensagem, mas fica anotado; o mínimo muda com a chave', async () => {
  for (const [min, avisos] of [[undefined, 0], ['5', 1]]) {
    const r = montar({ inicio: em(21, 13), env: { ...LIGADA, YUI_FORA_DO_AR_MIN: min } }); r.s.iniciar(); await r.andar(MIN); r.dormir(7 * MIN); await r.andar(20 * MIN);
    assert.equal(r.avisos.length, avisos); assert.equal(r.ler().periodos.length, 1);
  }
});
await test('sem o Discord, espera: a tarefa de DM e o aviso só saem quando ele volta; o que não é DM não espera', async () => {
  let online = false;
  const r = montar({ inicio: em(21, 7, 30), discord: () => online, tarefas: [...daMadrugada, { nome: 'leitura', rotulo: 'a leitura', horas: [8] }] }); r.s.iniciar(); await r.andar(MIN);
  r.dormir(H); await r.andar(30 * MIN); assert.deepEqual(r.rodou.map(([x]) => x), ['leitura']); assert.equal(r.avisos.length, 0);
  online = true; await r.andar(MIN); assert.deepEqual(r.rodou.map(([x]) => x), ['leitura', 'manha']); assert.equal(r.avisos.length, 1); assert.match(r.avisos[0].detalhe, /já refiz: a leitura e o relatório da manhã\./);
});
await test('a mensagem que não sai é tentada de novo com espera crescente (sem gastar o teto de avisos da hora) e desiste depois de um dia', async () => {
  let sai = false;
  const r = montar({ inicio: em(21, 9), avisar: () => sai }); r.s.iniciar(); await r.andar(MIN); r.dormir(H); await r.andar(H);
  assert.ok(r.avisos.length >= 3 && r.avisos.length <= 6, `${r.avisos.length} tentativas numa hora`);
  sai = true; await r.andar(H); const ate = r.avisos.length; await r.andar(5 * H); assert.equal(r.avisos.length, ate, 'saiu uma vez'); assert.equal(r.ler().periodos[0].contado, true);
  const q = montar({ inicio: em(21, 9), avisar: () => { throw new Error('caiu'); } }); q.s.iniciar(); await q.andar(MIN); q.dormir(H); await q.andar(26 * H); const fim = q.avisos.length; await q.andar(5 * H); assert.equal(q.avisos.length, fim);
});
await test('a tarefa que falha, a que demora, a que não tinha o que fazer e a que já não precisa', async () => {
  let solta; const nunca = new Promise((ok) => { solta = ok; });
  const r = montar({ inicio: em(21, 9, 30), tarefas: [
    { nome: 'falha', rotulo: 'a que falha', horas: [10], rodar: async () => { throw new Error('x'); } }, { nome: 'nao', rotulo: 'a que não deu', horas: [10], rodar: async () => false },
    { nome: 'lenta', rotulo: 'a demorada', horas: [10], rodar: () => nunca }, { nome: 'vazia', rotulo: 'a vazia', horas: [10], rodar: async () => null }, { nome: 'negada', rotulo: 'a negada', horas: [10], rodar: () => undefined },
    { nome: 'feitaja', rotulo: 'a já feita', horas: [10], precisa: () => false },
  ] }); r.s.iniciar(); await r.andar(MIN); r.dormir(H); await r.andar(10 * MIN); solta(true);
  assert.deepEqual(r.rodou, []); assert.equal(r.avisos.length, 1); const d = r.avisos[0].detalhe;
  assert.match(d, /Comecei agora, porque tinha ficado para trás: a demorada\./); assert.match(d, /Ficou para a próxima vez: a que falha e a que não deu\./); assert.ok(!/vazia|negada|já feita/.test(d)); assert.deepEqual(r.ler().perdidas, {});
});
await test('a tarefa desligada no painel enquanto estava fora não roda', async () => {
  const r = montar({ inicio: em(21, 2, 30) }); const tirar = r.s.registrar({ nome: 'lab', rotulo: 'x', horas: [3], timezone: CB, prazo: () => true, rodar: () => { r.rodou.push('lab'); return true; } });
  r.s.iniciar(); await r.andar(MIN); r.dormir(H); await r.andar(MIN); assert.deepEqual(r.s.status().perdidas, ['lab']); tirar(); await r.andar(10 * MIN); assert.deepEqual(r.rodou, []); assert.deepEqual(r.s.status().perdidas, []);
});
await test('o relógio acertado (para trás, ou anos para a frente) não é ausência', async () => {
  const r = montar({ inicio: em(21, 13), tarefas: daMadrugada }); r.s.iniciar(); await r.andar(5 * MIN);
  r.t -= 3 * H; await r.s.passada(); await r.andar(10 * MIN); r.t += 400 * 24 * H; await r.s.passada(); await r.andar(10 * MIN);
  assert.deepEqual(r.ler().periodos, []); assert.equal(r.avisos.length, 0);
  const r2 = montar({ inicio: em(10, 13), arquivo: r.arquivo }); r2.s.iniciar(); await r2.andar(10 * MIN); assert.deepEqual(r2.ler().periodos, [], 'sinal no futuro');
});
await test('o que fica guardado tem limite: 40 períodos, 30 dias', async () => {
  const r = montar({ inicio: em(1, 9, 0, 1, 2026), env: { ...LIGADA, YUI_FORA_DO_AR_MIN: '1440' } }); r.s.iniciar();
  for (let i = 0; i < 60; i += 1) { await r.andar(20 * MIN); r.dormir(5 * MIN); } await r.andar(MIN); assert.equal(r.ler().periodos.length, 40);
  r.dormir(40 * 24 * H); await r.andar(MIN); assert.equal(r.ler().periodos.length, 1);
});

await test('várias ausências na mesma noite: um aviso só, com as que couberem, as outras somadas e as tarefas inteiras, até 500 letras', async () => {
  const r = montar({ inicio: em(20, 22) }); r.s.iniciar(); await r.andar(H); for (const min of [60, 45, 40, 35, 30, 25, 20]) { r.dormir(min * MIN); await r.andar(20 * MIN); } await r.andar(8 * H);
  assert.equal(r.avisos.length, 1); const d = r.avisos[0].detalhe; assert.ok(d.length <= 500, String(d.length)); assert.match(d, /^Antes disso, mais \d vezes, .* ao todo\.$/m); assert.match(d, /Nenhuma tarefa do dia ficou para trás\.$/); assert.ok(r.ler().periodos.every((p) => p.contado));
  const p = (i, extra) => ({ de: em(20, 10 + i), ate: em(21, i), partes: 3, fora: 5 * H, motivo: 'programa', ...extra }); const todas = ['o relatório da manhã', 'a leitura dos números do canal', 'o resumo do Desktop', 'a análise do laboratório', 'a limpeza da memória', 'o resumo do laboratório'];
  for (const q of [1, 2, 3, 6]) { const t = S.textoDoAviso(Array.from({ length: q }, (_, i) => p(i)), { refeitas: todas.slice(0, 3), comecadas: [todas[3]], deixadas: todas.slice(4) }, { agora: em(21, 12), fuso: CB }).detalhe; assert.ok(t.length <= 500 && t.endsWith('o resumo do laboratório.'), t); }
});
await test('o computador que dorme enquanto a mensagem sai: a ausência nova é contada depois, em outra', async () => {
  let solta = null; const r = montar({ inicio: em(21, 13), avisar: () => new Promise((ok) => { solta = ok; }) }); r.s.iniciar(); await r.andar(MIN); r.dormir(30 * MIN);
  let andando = null; const respira = () => new Promise((ok) => { setTimeout(ok, 1); });
  for (let i = 0; i < 20 && !r.avisos.length; i += 1) { r.t += 30_000; andando = r.s.passada(); await respira(); }
  assert.equal(r.avisos.length, 1); r.dormir(12 * MIN); await r.s.passada(); solta(true); await andando; solta = null;
  for (let i = 0; i < 20 && !solta; i += 1) { r.t += 30_000; const q = r.s.passada(); await respira(); if (solta) solta(true); await q; }
  assert.equal(r.avisos.length, 2); assert.match(r.avisos[1].detalhe, /\(12 min\)/); assert.equal(r.ler().periodos.length, 2);
});
await test('o relatório que a retomada da subida mandou antes entra no aviso como refeito, e uma vez só', async () => {
  const r = montar({ inicio: em(20, 23), tarefas: [daMadrugada[2]] }); r.s.iniciar(); await r.andar(MIN); r.s.parar(); r.dormir(11 * H);
  const r2 = montar({ inicio: r.t, arquivo: r.arquivo, tarefas: [daMadrugada[2]] }); r2.s.iniciar(); await r2.andar(3 * MIN); r2.s.recuperada('manha'); r2.s.recuperada('manha'); r2.s.recuperada('nao-existe'); await r2.andar(20 * MIN);
  assert.deepEqual(r2.rodou, []); assert.equal(r2.avisos.length, 1); assert.match(r2.avisos[0].detalhe, /já refiz: o relatório da manhã\.$/);
});
await test('o desligamento no meio do refazer: a tarefa seguinte não começa e fica para a próxima subida', async () => {
  let solta; const r = montar({ inicio: em(21, 9, 30), esperaMs: 5000, tarefas: [{ nome: 'a', horas: [10], rodar: () => new Promise((ok) => { solta = ok; }) }, { nome: 'b', horas: [10] }] }); r.s.iniciar(); await r.andar(MIN); r.dormir(H);
  const andando = (async () => { for (let i = 0; i < 13; i += 1) { r.t += 30_000; const q = r.s.passada(); if (i < 12) await q; else return q; } return null; })(); await new Promise((ok) => { setTimeout(ok, 30); });
  for (let i = 0; i < 20 && !solta; i += 1) { await new Promise((ok) => { setTimeout(ok, 10); }); } r.s.parar(); solta(true); await andando;
  assert.deepEqual(r.rodou, []); assert.deepEqual(Object.keys(r.ler().perdidas), ['b']); assert.equal(r.avisos.length, 0);
});

await test('reiniciar não apaga o que estava anotado: o já contado não se repete, a tarefa perdida e o que foi refeito continuam', async () => {
  const r = montar({ inicio: em(21, 9) }); r.s.iniciar(); await r.andar(MIN); r.dormir(H); await r.andar(10 * MIN); assert.equal(r.avisos.length, 1); r.s.parar(); r.dormir(30_000); // a atualização de meio minuto
  const r2 = montar({ inicio: r.t, arquivo: r.arquivo }); r2.s.iniciar(); await r2.andar(H); assert.equal(r2.avisos.length, 0); assert.equal(r2.ler().curtos.length, 1); r2.s.parar(); r2.dormir(30_000);
  const r3 = montar({ inicio: r2.t, arquivo: r.arquivo }); r3.s.iniciar(); await r3.andar(H); assert.equal(r3.avisos.length, 0); assert.equal(r3.ler().curtos.length, 2); assert.equal(r3.ler().periodos.length, 1);
  // de madrugada: volta, refaz, a mensagem espera o fim do silêncio e no meio disso a Yui reinicia duas vezes
  const a = montar({ inicio: em(21, 1), tarefas: daMadrugada }); a.s.iniciar(); await a.andar(MIN); a.dormir(H); await a.andar(3 * MIN); a.s.parar(); a.dormir(30_000); assert.deepEqual(Object.keys(a.ler().perdidas), ['limpeza']);
  const b = montar({ inicio: a.t, arquivo: a.arquivo, tarefas: daMadrugada }); b.s.iniciar(); await b.andar(20 * MIN); assert.deepEqual(b.rodou.map(([x]) => x), ['limpeza']); assert.equal(b.avisos.length, 0); b.s.parar(); b.dormir(30_000);
  const c = montar({ inicio: b.t, arquivo: a.arquivo, tarefas: [daMadrugada[1]] }); c.s.iniciar(); await c.andar(5 * H); assert.deepEqual(c.rodou, []); assert.equal(c.avisos.length, 1); assert.match(c.avisos[0].detalhe, /já refiz: a limpeza da memória\.$/);
});
await test('a mensagem que falhou e saiu depois ainda diz o que foi refeito', async () => {
  let sai = false; const r = montar({ inicio: em(21, 9, 30), avisar: () => sai, tarefas: [{ nome: 'a', horas: [10] }] }); r.s.iniciar(); await r.andar(MIN); r.dormir(H); await r.andar(20 * MIN); assert.ok(r.avisos.length >= 2);
  sai = true; await r.andar(H); assert.match(r.avisos.at(-1).detalhe, /já refiz: o a\.$/); assert.deepEqual(r.ler().relato.refeitas, []);
});

console.log('\nD. A agenda do cérebro');
const { startCerebroReminders } = await imp('src/cerebro/lembretes.js');
const recarga = await imp('src/core/recargaAoVivo.js');
/** O cérebro com um node-cron falso e um serviço de mentira que só anota. */
function cerebro({ env = {}, servico = true, channel = { isConnected: () => true, request: async () => ({ sent: true, online: true }) } } = {}) {
  const r = { cron: [], tarefas: new Map(), feitas: [], recuperadas: [] };
  r.env = { DATABASE_DIR: tmp, YUI_MORNING_REPORT_HOUR: '8', YUI_FUSO: CB, ...env };
  const foraDoAr = { feita: (x) => r.feitas.push(x), recuperada: (x) => r.recuperadas.push(x), registrar: (t) => { r.tarefas.set(t.nome, t); return () => { if (r.tarefas.get(t.nome) === t) r.tarefas.delete(t.nome); }; } };
  r.s = startCerebroReminders({ channel, logger: mudo, ownerId: DONO, env: r.env, tickMs: 3_600_000, avisos: null, foraDoAr: servico ? foraDoAr : null, store: () => ({ list: () => [], due: () => [] }),
    schedule: (expr, fn, o) => { const t = { expr, fn, tz: o?.timezone, opcoes: Object.keys(o ?? {}), parada: false }; r.cron.push(t); return { stop() { t.parada = true; } }; } });
  r.ativas = () => r.cron.filter((t) => !t.parada);
  return r;
}
const mem = await imp('src/core/memory/store.js'); await mem.initMemory();
/** Uma lembrança de outra pessoa, já vencida. */
const vencida = () => { const real = Date.now; const antes = real() - 100 * 24 * H; try { Date.now = () => antes; mem.remember({ userId: `vencido${(n += 1)}`, role: 'USER', memoryScope: 'public' }, { content: 'gosta de jogo de corrida' }); } finally { Date.now = real; } };
const TUDO = { YUI_LAB: 'ativo', YUI_LAB_CICLO_HORA: '03:00', YUI_DESKTOP: 'ativo', YUI_CANAL_YOUTUBE: 'ativo' };
await test('sem o serviço a agenda é a mesma; com ele, as mesmas horas e fusos, e cada tarefa do dia se registra', () => {
  const sem = cerebro({ env: TUDO, servico: false }); const com = cerebro({ env: TUDO });
  const retrato = (r) => r.cron.map((t) => `${t.expr}|${t.tz}|${t.opcoes}`);
  assert.deepEqual(retrato(com), retrato(sem)); assert.ok(com.cron.every((t) => t.opcoes.every((o) => o === 'timezone')));
  assert.deepEqual([...com.tarefas.keys()].sort(), ['canal.leitura', 'desktop.resumo', 'laboratorio.ciclo', 'laboratorio.resumo', 'reminders.morning', 'scheduler.memory_purge']);
  // a hora registrada é a mesma da expressão do node-cron
  for (const [nome, t] of com.tarefas) { const expr = `${t.minuto ?? 0} ${[...t.horas].join(',')} * * *`; assert.ok(com.cron.some((c) => c.expr === expr && c.tz === t.timezone), `${nome}: ${expr}`); assert.ok(/^[oa] /.test(t.rotulo), t.rotulo); }
  sem.s.stop(); com.s.stop(); assert.equal(com.tarefas.size, 0); assert.equal(com.ativas().length, 0);
});
await test('a hora marcada anota que rodou; o relatório de saúde entra no lugar do da manhã quando é ele que está ligado', async () => {
  const r = cerebro({ env: { YUI_MORNING_REPORT: 'false', YUI_HEALTH_REPORT_HOUR: '9' } });
  assert.deepEqual([...r.tarefas.keys()].sort(), ['reminders.health', 'scheduler.memory_purge']);
  vencida(); await r.cron.find((t) => t.expr === '30 5 * * *').fn(); assert.deepEqual(r.feitas, ['scheduler.memory_purge']); const { rodar } = r.tarefas.get('scheduler.memory_purge'); assert.equal(await rodar(), null, 'nada vencido: nada a contar'); vencida(); assert.equal(await rodar(), true);
  assert.deepEqual(r.feitas, ['scheduler.memory_purge'], 'quem refaz é que anota'); r.s.stop();
});
await test('mudar a hora no painel troca o registro, sem deixar o antigo', () => {
  const r = cerebro(); assert.deepEqual(r.tarefas.get('reminders.morning').horas, [8]);
  r.env.YUI_MORNING_REPORT_HOUR = '6'; recarga.avisarMudancas(['YUI_MORNING_REPORT_HOUR']); assert.deepEqual(r.tarefas.get('reminders.morning').horas, [6]);
  r.env.YUI_MORNING_REPORT = 'false'; recarga.avisarMudancas(['YUI_MORNING_REPORT']); assert.equal(r.tarefas.has('reminders.morning'), false); r.s.stop();
});
await test('o relatório da manhã: duas chamadas juntas viram uma DM só, e a que não sai não é dita como feita', async () => {
  const pedidos = []; let sai = true;
  const channel = { isConnected: () => true, request: async (_p, metodo, dados) => { if (metodo === 'discord.dm.send') { pedidos.push(dados.motivo); await new Promise((ok) => { setTimeout(ok, 20); }); if (!sai) throw Object.assign(new Error('x'), { code: 'FORA' }); } return { sent: true, online: true }; } };
  const r = cerebro({ channel }); const { rodar } = r.tarefas.get('reminders.morning');
  assert.deepEqual(await Promise.all([rodar(), rodar()]), [true, true]); assert.deepEqual(pedidos, ['relatorio']);
  sai = false; assert.equal(await rodar(), false); r.s.stop();
  assert.match(fs.readFileSync(path.join(repoRoot, 'src', 'cerebro', 'lembretes.js'), 'utf8'), /shouldCatchUp\(new Date\(\), morning\)\) run\(\)\.then\(\(ok\) => \{ if \(ok === true \|\| \(ok !== false && !shouldCatchUp\(new Date\(\), morning\)\)\) foraDoAr\?\.recuperada\('reminders\.morning'\)/);
});
await test('até quando cada uma é refeita: a análise nunca de dia, o resumo do Desktop só no mesmo dia, a limpeza sempre', () => {
  const r = cerebro({ env: TUDO }); const vale = (nome, o, t) => r.tarefas.get(nome).prazo(o, t);
  assert.equal(vale('laboratorio.ciclo', em(21, 3), em(21, 5)), true); assert.equal(vale('laboratorio.ciclo', em(21, 3), em(21, 6, 59)), true); assert.equal(vale('laboratorio.ciclo', em(21, 3), em(21, 7)), false);
  assert.equal(vale('laboratorio.ciclo', em(21, 5), em(21, 8)), false, 'ciclo às cinco: às oito já é dia'); assert.equal(vale('laboratorio.ciclo', em(20, 23), em(21, 1)), true); assert.equal(vale('laboratorio.ciclo', em(20, 3), em(21, 3)), false);
  assert.equal(vale('laboratorio.resumo', em(21, 8), em(21, 11)), true); assert.equal(vale('laboratorio.resumo', em(21, 8), em(21, 13)), false);
  assert.equal(vale('desktop.resumo', em(21, 21), em(21, 23, 50)), true); assert.equal(vale('desktop.resumo', em(21, 21), em(22, 0, 10)), false);
  assert.equal(vale('scheduler.memory_purge', em(21, 1, 30), em(21, 20)), true); assert.equal(vale('reminders.morning', em(21, 8), em(21, 11, 50)), true); assert.equal(vale('reminders.morning', em(21, 8), em(21, 12)), false); r.s.stop();
});
await test('o que cada tarefa devolve: true só quando fez, false quando não deu, null quando não havia o que fazer', async () => {
  const r = cerebro({ env: TUDO }); assert.equal(await r.tarefas.get('canal.leitura').rodar(), false, 'sem a chave do YouTube'); assert.equal(await r.tarefas.get('desktop.resumo').rodar(), null, 'dia sem atividade');
  assert.deepEqual([...r.tarefas.values()].filter((t) => t.comDiscord).map((t) => t.nome).sort(), ['desktop.resumo', 'laboratorio.resumo', 'reminders.morning']);
  const canal = r.tarefas.get('canal.leitura'); assert.equal(canal.prazo(em(21, 9), em(21, 14, 50)), true); assert.equal(canal.prazo(em(21, 9), em(21, 15, 10)), false); assert.equal(typeof r.tarefas.get('reminders.morning').precisa, 'function'); r.s.stop();
  const s = cerebro({ env: { YUI_MORNING_REPORT: 'false', YUI_HEALTH_REPORT_HOUR: '9' } }); const saude = s.tarefas.get('reminders.health'); assert.equal(saude.comDiscord, true); assert.equal(saude.prazo(em(21, 9), em(21, 12, 50)), true); assert.equal(saude.prazo(em(21, 9), em(21, 13, 10)), false); s.s.stop();
  const { agendarLaboratorio } = await imp('src/core/laboratorio/agenda.js'); const lab = {}; let ciclo;
  agendarLaboratorio({ env: { ...TUDO, YUI_FUSO: CB }, logger: mudo, agendar: (nome, _e, fn) => { lab[nome] = fn; }, ciclo: () => ciclo });
  const ok = { ok: true, projeto: 'x', propostas: [] };
  for (const [volta, esperado] of [[ok, true], [{ ok: false, motivo: 'nada-novo' }, null], [null, false]]) { ciclo = { rodar: async () => { if (!volta) throw new Error('x'); return volta; } }; assert.equal(await lab['laboratorio.ciclo'](), esperado); }
  for (const [volta, esperado] of [[{ enviado: true }, true], [{ enviado: false, motivo: 'sem-novidade' }, null], [{ enviado: false, motivo: 'dm-nao-saiu' }, false], [null, false]]) { ciclo = { enviarResumoDaManha: async () => { if (!volta) throw new Error('x'); return volta; } }; assert.equal(await lab['laboratorio.resumo'](), esperado); }
});
await test('de ponta a ponta com o serviço de verdade: dorme na hora da limpeza, volta e a memória é limpa', async () => {
  const r = montar({ inicio: em(21, 1) }); const s = startCerebroReminders({ channel: { isConnected: () => true, request: async () => ({ sent: true, online: true }) }, logger: mudo, ownerId: DONO, env: { YUI_MORNING_REPORT: 'false', YUI_HEALTH_REPORT: 'false', DATABASE_DIR: tmp }, tickMs: 3_600_000, avisos: null, foraDoAr: r.s, schedule: () => ({ stop() {} }) });
  vencida(); r.s.iniciar(); await r.andar(MIN); r.dormir(H); await r.andar(10 * MIN); assert.equal(r.ler().feitas['scheduler.memory_purge'] > em(21, 2), true); assert.deepEqual(r.ler().relato.refeitas, ['a limpeza da memória']);
  await r.andar(5 * H); assert.match(r.avisos[0].detalhe, /Das 01:01 às 02:0\d[\s\S]*já refiz: a limpeza da memória\./); s.stop();
});
await test('o cérebro: liga antes dos lembretes, começa depois deles, apaga o arquivo com a chave desligada e anota a parada primeiro', () => {
  const fonte = fs.readFileSync(path.join(repoRoot, 'src', 'cerebro.js'), 'utf8').replace(/\r\n/g, '\n');
  const ordem = ['foraDoAr = criarForaDoAr({', '} else apagarForaDoAr(process.env);', 'reminders = startCerebroReminders({ channel, logger, ownerId, avisos, foraDoAr });', 'foraDoAr?.iniciar();', 'foraDoAr?.parar({ aPedido: !/processo pai/', 'reminders?.stop();'].map((x) => fonte.indexOf(x));
  assert.ok(ordem.every((i, k) => i > 0 && (k === 0 || i > ordem[k - 1])), ordem.join(','));
  assert.match(fs.readFileSync(path.join(repoRoot, 'src', 'operacao', 'filho.js'), 'utf8'), /desligar\('o supervisor \(processo pai\) saiu'\)/, 'o motivo que o cérebro reconhece');
});

console.log('\nE. O bot');
await test('o reset do GTA: com a chave, confere 90 s depois de o computador voltar; sem ela, só na subida; uma tentativa por dia', async () => {
  const { startScheduler, recuperarDiarioAtrasado, limparDiarioAtrasadoParaTestes } = await imp('src/scheduler/scheduler.js');
  const agoraReal = Date.now;
  for (const [chave, vigias] of [['off', 0], ['ativo', 1]]) {
    process.env.YUI_FORA_DO_AR = chave; const esperas = []; const intervalos = []; let t = em(21, 1); Date.now = () => t;
    const timers = { setTimeout: (fn, ms) => { const h = { fn, ms, viva: true }; esperas.push(h); return h; }, clearTimeout: (h) => { h.viva = false; }, setInterval: (fn, ms) => { const h = { fn, ms, vivo: true }; intervalos.push(h); return h; }, clearInterval: (h) => { h.vivo = false; } };
    try {
      const s = startScheduler({}, { reminders: false, memoryPurge: false, cron: { schedule: () => ({ stop() {} }) }, timers });
      assert.equal(intervalos.length, vigias, chave);
      if (vigias) {
        const antes = esperas.length; t += 30_000; intervalos[0].fn(); assert.equal(esperas.length, antes, 'passada normal');
        t += 6 * H; intervalos[0].fn(); t += 10 * MIN; intervalos[0].fn(); const novas = esperas.slice(antes); assert.equal(novas.length, 2); assert.equal(novas[0].viva, false, 'voltou a dormir: recomeça a espera'); assert.equal(novas[1].ms, 90_000);
        s.parar(); assert.equal(novas[1].viva, false); assert.equal(intervalos[0].vivo, false);
      } else s.parar();
    } finally { Date.now = agoraReal; delete process.env.YUI_FORA_DO_AR; }
  }
  limparDiarioAtrasadoParaTestes(); const publicou = []; const base = { client: {}, guildas: () => [{ guild_id: 'A', daily_channel_id: 'c' }], snapshot: () => ({}), publicar: async () => { publicou.push(1); return 1; }, jaPublicado: () => false, log: mudo };
  const dia = (d, h) => recuperarDiarioAtrasado({ ...base, agora: new Date(Date.UTC(2026, 11, d, h)) });
  assert.equal((await dia(10, 8)).acao, 'publicado'); assert.equal((await dia(10, 9)).motivo, 'ja-tentado'); assert.equal((await dia(11, 5)).motivo, 'antes-da-hora'); assert.equal((await dia(11, 8)).acao, 'publicado'); assert.equal(publicou.length, 2); limparDiarioAtrasadoParaTestes();
});

console.log('\nF. A conversa');
await test('o que é pergunta sobre ela ter ficado fora, e de quando', () => {
  const casos = { hoje: ['você caiu hoje de manhã?', 'você caiu hoje à tarde?', 'vc caiu de tarde?', 'você caiu hoje cedo?', 'você caiu de novo hoje?', 'você ficou fora do ar hoje?', 'hoje você ficou fora do ar?', 'vc caiu agora há pouco?', 'você desligou mais cedo?', 'Yui, você ficou offline hoje?'], ontem: ['você caiu ontem de manhã?', 'pq vc ficou offline ontem?', 'ontem você caiu?', 'você reiniciou ontem?'], noite: ['você caiu à noite?', 'você caiu hoje à noite?', 'você caiu durante a noite?', 'você caiu essa noite?', 'você ficou fora nesta noite?'],
    'ontem-noite': ['a yui caiu ontem à noite?', 'você caiu ontem de noite?'], madrugada: ['bom dia yui, você caiu essa madrugada?', 'Yui, ficou fora do ar de madrugada?', 'você caiu hoje de madrugada?'], 'ontem-madrugada': ['você caiu ontem de madrugada?'],
    null: ['você caiu de novo?', 'Yui, por que caiu?', 'você caiu nos últimos dias?', 'Yui, vc caiu?', 'quando você caiu?', 'quando foi a última vez que você caiu?', 'por que você desligou?', 'quanto tempo você ficou fora?', 'você ficou quanto tempo fora do ar?', 'quantas vezes você caiu essa semana?', 'oi, vc tava off?', 'que horas você saiu do ar?', 'você ficou desligada nessa semana?', 'me diz uma coisa, você caiu?'] };
  for (const [dia, frases] of Object.entries(casos)) for (const f of frases) assert.deepEqual(C.pedeForaDoAr(f), { tipo: 'fora', dia: dia === 'null' ? null : dia }, f);
  for (const f of ['há quanto tempo você está no ar?', 'desde quando você tá ligada?', 'você está ligada há quanto tempo?', 'faz quanto tempo que você está de pé?']) assert.deepEqual(C.pedeForaDoAr(f), { tipo: 'no-ar', dia: null }, f);
});
await test('o que não é: outro assunto, outra coisa que caiu, frase solta, texto comprido', () => {
  for (const f of ['por que caiu?', 'por que desligou?', 'quando saiu do ar?', 'que horas desligou?', 'há quanto tempo está no ar?', 'ficou fora do ar hoje?', 'você desligou a luz?', 'caiu a internet?', 'você caiu da call?', 'você ficou fora de casa?', 'você está no ar condicionado?', 'desligou?', 'você está online?', 'você reiniciou o servidor?', 'por que você saiu da call?', 'você ficou brava hoje?', 'caiu', 'ficou fora', 'o site ficou fora do ar hoje?', 'você caiu no golpe?', 'quando cai o pagamento?',
    'desliga o computador', 'você caiu? e me lembra de comprar pão', 'quando você ficou pronta?', '', null, `você caiu hoje ${'muito '.repeat(40)}?`]) assert.equal(C.pedeForaDoAr(f), null, String(f));
});
const estadoCom = (periodos, extra = {}) => ({ desde: em(10, 9), voltou: em(21, 7, 55), periodos, curtos: [], ...extra });
const sono = { de: em(21, 0, 3), ate: em(21, 7, 55), motivo: 'dormiu', partes: 1, fora: 472 * MIN };
await test('a resposta: uma vez, várias, nenhuma, só reinício rápido, e a última de antes', () => {
  const diz = (frase, estado, agora = em(21, 10)) => C.respostaForaDoAr(C.pedeForaDoAr(frase), estado, { agora, fuso: CB });
  assert.equal(diz('você ficou fora do ar hoje?', estadoCom([sono])), 'Hoje fiquei fora uma vez: das 00:03 às 07:55 (7 h 52 min). Motivo: o computador dormiu.');
  assert.match(diz('você caiu essa madrugada?', estadoCom([sono])), /^Nessa madrugada fiquei fora uma vez: das 00:03/); assert.match(diz('você caiu essa noite?', estadoCom([sono])), /^Essa noite fiquei fora uma vez/);
  assert.equal(diz('você caiu ontem?', estadoCom([sono])), 'Ontem não fiquei fora do ar. A última vez foi das 00:03 às 07:55 (7 h 52 min). Motivo: o computador dormiu.');
  const outro = { de: em(19, 15), ate: em(19, 15, 20), motivo: 'pedido', partes: 1, fora: 20 * MIN };
  assert.equal(diz('quando você caiu?', estadoCom([outro, sono], { curtos: [em(20, 9), em(20, 10)] })), 'Nos últimos sete dias fiquei fora 2 vezes:\n- Em 19/12, das 15:00 às 15:20 (20 min). Motivo: me desligaram de propósito (uma atualização, por exemplo).\n- Das 00:03 às 07:55 (7 h 52 min). Motivo: o computador dormiu.\nFora isso, 2 reinícios rápidos, de menos de dois minutos.');
  assert.equal(diz('você caiu hoje?', estadoCom([], { curtos: [em(21, 9)] })), 'Hoje não fiquei fora do ar, só tive 1 reinício rápido, de menos de dois minutos.');
  assert.equal(diz('você caiu?', estadoCom([], { desde: em(20, 9) })), 'Nos últimos sete dias não fiquei fora do ar. Anoto isso desde as 09:00 de ontem.');
  assert.equal(diz('você caiu essa noite?', estadoCom([sono]), em(21, 22)), 'Essa noite não fiquei fora do ar. A última vez foi das 00:03 às 07:55 (7 h 52 min). Motivo: o computador dormiu.', 'dito de noite, é a noite de agora');
  assert.equal(diz('há quanto tempo você está no ar?', estadoCom([sono])), 'Estou no ar desde as 07:55 de hoje (2 h 5 min). O último tempo fora foi das 00:03 às 07:55 (7 h 52 min). Motivo: o computador dormiu.');
  assert.equal(diz('você caiu?', { desde: 0, voltou: 0, periodos: [], curtos: [] }), 'Ainda não sei dizer: comecei a anotar isso agora há pouco.');
  const cedo = { de: em(21, 7), ate: em(21, 9), motivo: 'dormiu', partes: 1, fora: 2 * H }; assert.match(diz('você caiu ontem à noite?', estadoCom([cedo])), /^Ontem à noite não fiquei fora do ar\. A última vez foi das 07:00/); assert.match(diz('você caiu ontem de madrugada?', estadoCom([{ ...cedo, de: em(20, 2), ate: em(20, 3) }])), /^Ontem de madrugada fiquei fora uma vez: ontem, das 02:00/);
  const muitos = Array.from({ length: 9 }, (_, i) => ({ de: em(21, i), ate: em(21, i, 30), motivo: 'programa', partes: 1, fora: 30 * MIN })); const t = diz('você caiu hoje?', estadoCom(muitos)); assert.match(t, /^Hoje fiquei fora 9 vezes\. As últimas:/); assert.equal(t.split('\n').length, 5);
});
await test('a pré-rota: só o dono, só com a chave, e lê o arquivo do cérebro', () => {
  const env = { ...LIGADA, DATABASE_DIR: tmp }; const arquivo = S.arquivoDoForaDoAr(env); fs.writeFileSync(arquivo, JSON.stringify({ desde: em(10, 9), sinal: em(21, 9), voltou: em(21, 7, 55), periodos: [sono] }));
  const pergunta = { text: 'você ficou fora do ar hoje?', isOwner: true }; const agora = em(21, 10);
  assert.deepEqual(C.rotearForaDoAr(pergunta, { env, agora }), { handled: true, kind: 'fora-do-ar', text: 'Hoje fiquei fora uma vez: das 00:03 às 07:55 (7 h 52 min). Motivo: o computador dormiu.' });
  assert.deepEqual(C.rotearForaDoAr({ ...pergunta, isOwner: false }, { env, agora }), { handled: false }); assert.deepEqual(C.rotearForaDoAr(pergunta, { env: { ...env, YUI_FORA_DO_AR: 'off' }, agora }), { handled: false });
  assert.deepEqual(C.rotearForaDoAr(pergunta, { env, agora, ler: () => { throw new Error('x'); } }), { handled: false }); assert.deepEqual(C.rotearForaDoAr(), { handled: false });
  fs.rmSync(arquivo);
});
await test('as três portas: o app responde por código; a DM e o Desktop chamam a mesma função', async () => {
  const pre = await imp('src/core/api/preRotas.js');   const ctx = { userId: DONO, role: 'OWNER', memoryScope: 'personal' }; const env = { ...LIGADA, DATABASE_DIR: tmp };
  const r = await pre.preRotaDoApp({ message: 'você ficou fora do ar hoje?', ctx, histories: null }, { env }); assert.equal(r.kind, 'fora-do-ar'); assert.match(r.reply, /^Ainda não sei dizer/);
  for (const [arq, chamada] of [['src/handlers/llmHandler.js', /directToYui && !isVoice[^\n]*isOwnerId\(userId\) && privateChat === true\) \{[\s\S]{0,2600}rotearForaDoAr\(\{ text: ownQuestion, isOwner: true \}\)/], ['src/core/desktop/rotas.js', /if \(!programa && !continuacao && !subagente\) \{[\s\S]{0,1800}!retomada && !urlsDeImagem\.length \? rotearForaDoAr\(\{ text: fala, isOwner: true \}, \{ env: d\.env \}\)/]]) assert.match(fs.readFileSync(path.join(repoRoot, arq), 'utf8').replace(/\r\n/g, '\n'), chamada, arq);
});

console.log('\nG. O que veio junto');
await test('o relatório de saúde lê o log do supervisor da Yui (hora UTC, uma por religada) e o do watchdog', async () => {
  const { readSupervisorStats } = await imp('src/core/healthReport.js'); const arquivo = path.join(tmp, 'supervisor.log'); const agora = Date.parse('2026-12-21T12:00:00Z');
  fs.writeFileSync(arquivo, ['2026-12-20 10:00:00 [erro] bot: saiu sozinho com código 1; queda seguida nº 1.', '2026-12-21 03:00:00 [erro] bot: saiu sozinho com código 1; queda seguida nº 1.', '2026-12-21 04:00:00 [aviso] RELIGANDO cerebro: sem resposta de saúde.', '2026-12-21 04:00:05 [aviso] cerebro: religado: sem resposta de saúde; queda seguida nº 2.', '2026-12-21 05:00:00 [info] cerebro: parou (código 0).'].join('\n'));
  assert.deepEqual(readSupervisorStats({ file: arquivo, now: agora }), { count: 2, last: 'cerebro: religado: sem resposta de saúde' });
  const doVigia = path.join(tmp, 'vigia.log'); const local = new Date(agora - 60_000); const doisDigitos = (x) => String(x).padStart(2, '0');
  fs.writeFileSync(doVigia, `${local.getFullYear()}-${doisDigitos(local.getMonth() + 1)}-${doisDigitos(local.getDate())} ${doisDigitos(local.getHours())}:${doisDigitos(local.getMinutes())}:00 RELIGADA: a API nao respondeu\n`);
  for (const file of [[doVigia, arquivo], [arquivo, doVigia]]) assert.deepEqual(readSupervisorStats({ file, now: agora }), { count: 3, last: 'a API nao respondeu' }, 'soma os dois; a última é a mais nova');
  assert.equal(readSupervisorStats({ file: [path.join(tmp, 'nao-ha.log'), ''], now: agora }), null); assert.equal(readSupervisorStats({ file: [path.join(tmp, 'nao-ha.log'), arquivo], now: agora }).count, 2);
});
await test('o lembrete de dias atrás diz o dia; o de hoje continua só com a hora', async () => {
  process.env.YUI_FUSO = CB; const { formatReminderMessage } = await imp('src/reminders/runner.js'); const r = { id: 3, text: 'pagar a conta', at: new Date(em(18, 9)).toISOString() };
  try {
    assert.match(formatReminderMessage(r, em(21, 9, 10)), /Era para 18\/12 às 09:00 \(3 dias atrás\); a Yui estava fora do ar/); assert.match(formatReminderMessage(r, em(19, 9, 30)), /Era para 18\/12 às 09:00 \(1 dia atrás\)/); assert.match(formatReminderMessage(r, em(18, 11)), /Era para as 09:00 \(2 h 0 min atrás\)/);
  } finally { delete process.env.YUI_FUSO; }
});

clearInterval(vivo);
process.chdir(repoRoot);
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temporário */ }
console.log(`\n${failures.length ? 'FALHOU' : 'OK'}: ${passed} passaram, ${failures.length} falharam.`);
if (failures.length) { console.log(failures.map((f) => ` - ${f}`).join('\n')); process.exit(1); }
process.exit(0);
