// E3.1 (plano técnico da etapa 3 da live dos amigos, §4.2): o ORÇAMENTO de cota. Persistente, só números, fora de backup; teto dos amigos juntos = 6.000 - avisador - dono, 3.000 por amigo,
// teto global de 9.000, reserva atômica, margem de reinício, virada do dia no fuso do Pacífico, falha fechada com arquivo ilegível, o dono nunca freado, a cota do amigo com a interface
// de `criarCota` (cota injetável no adaptador), o dono e o avisador relatando o gasto, e a exclusão do vínculo apagando a linha do código (e a varredura achando sobra).
// Sem rede: o YouTube é o dublê REST de tests/helpers/youtubeFalso.js. Execução: npm run test:liveorcamento
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { useIsolatedDatabaseDir } from './helpers/isolatedDatabaseDir.js';
import { criarYoutubeFalso, TOKEN_FALSO } from './helpers/youtubeFalso.js';

process.env.NODE_ENV = 'test';
const isolada = useIsolatedDatabaseDir('yui-test-orcamento-');
const repoRoot = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(pathToFileURL(path.join(repoRoot, rel)).href);
const { criarOrcamento, LIMITES_DO_ORCAMENTO: L, NOME_ORCAMENTO, arquivoDoOrcamento } = await imp('src/core/liveAmigos/orcamento.js');
const { criarCota, cotaComRelato } = await imp('src/adaptadores/youtube/cota.js');
const { criarAdaptadorYoutube } = await imp('src/adaptadores/youtube/adaptador.js');
const { criarServicoDaLive } = await imp('src/core/live/servico.js');
const { gravarCredencial } = await imp('src/core/live/credencial.js');
const { criarServicoLiveAmigos } = await imp('src/core/liveAmigos/servico.js');
const { criarStoreLiveAmigos } = await imp('src/core/liveAmigos/store.js');
const { definirPortaLiveAmigos, definirOrcamento, orcamentoDoProcesso, relatarGastoDoAvisador } = await imp('src/core/liveAmigos/porta.js');
const { modoDaLiveAmigos, modoPedidoDaLiveAmigos } = await imp('src/core/liveAmigos/modo.js');
const { createPolicyEngine } = await imp('src/core/security/policyEngine.js');

let passed = 0;
let failed = 0;
const test = async (nome, fn) => {
  try { await fn(); passed += 1; console.log(`  ok   ${nome}`); } catch (e) { failed += 1; console.log(`  FALHA ${nome}\n        ${String(e?.stack ?? e).split('\n').slice(0, 8).join('\n        ')}`); }
};
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

const tmp = isolada.dir;
const A = 'amigo-aaaaaaaaaaaaaaaa';
const B = 'amigo-bbbbbbbbbbbbbbbb';
const C = 'amigo-cccccccccccccccc';
const quieto = { info() {}, warn() {}, error() {} };
let n = 0;
const novaPasta = () => { const d = path.join(tmp, `o${n += 1}`); fs.mkdirSync(d, { recursive: true }); return d; };
/** Um orçamento com relógio e agendador falsos (a gravação "de 5 s" só roda quando o teste manda). */
function montar({ pasta = novaPasta(), inicio = Date.parse('2026-11-29T20:00:00Z'), ativo = () => true, gravar } = {}) {
  const r = { t: inicio, fila: [] };
  const arquivo = path.join(pasta, NOME_ORCAMENTO);
  const abrir = () => criarOrcamento({
    env: { DATABASE_DIR: pasta }, agora: () => r.t, arquivo, ativo, logger: quieto, ...(gravar ? { gravar } : {}),
    agendar: (fn, ms) => { const x = { fn, ms }; r.fila.push(x); return x; }, cancelar: (x) => { const i = r.fila.indexOf(x); if (i >= 0) r.fila.splice(i, 1); },
  });
  return { r, pasta, arquivo, abrir, o: abrir(), rodarGravacao: () => { const x = r.fila.shift(); assert.ok(x, 'nada agendado'); x.fn(); } };
}
const lerArquivo = (arquivo) => JSON.parse(fs.readFileSync(arquivo, 'utf8'));

let yt = null;
let oauth = null;
try {
  await test('o interruptor da etapa 3: off, observar, ligado; valor desconhecido vale off; sem YUI_LIVE_AMIGOS=true vale sempre off', () => {
    assert.equal(modoPedidoDaLiveAmigos({}), 'off');
    assert.equal(modoPedidoDaLiveAmigos({ YUI_LIVE_AMIGOS_LIVE: ' Observar ' }), 'observar');
    assert.equal(modoPedidoDaLiveAmigos({ YUI_LIVE_AMIGOS_LIVE: 'ligado' }), 'ligado');
    assert.equal(modoPedidoDaLiveAmigos({ YUI_LIVE_AMIGOS_LIVE: 'true' }), 'off');
    assert.equal(modoPedidoDaLiveAmigos({ YUI_LIVE_AMIGOS_LIVE: 'qualquer' }), 'off');
    assert.equal(modoDaLiveAmigos({ YUI_LIVE_AMIGOS_LIVE: 'ligado' }), 'off', 'sem o interruptor geral');
    assert.equal(modoDaLiveAmigos({ YUI_LIVE_AMIGOS: 'true', YUI_LIVE_AMIGOS_LIVE: 'ligado' }), 'ligado');
    assert.equal(modoDaLiveAmigos({ YUI_LIVE_AMIGOS: 'true' }), 'off');
  });

  await test('contas do dia: teto dos amigos = 6.000 - avisador - dono; 3.000 por amigo; o saldo é o menor dos tetos', () => {
    const { o } = montar();
    assert.equal(o.tetoDosAmigos(), 6000);
    assert.equal(o.saldoDoAmigo(A), 3000, 'um amigo: o teto dele');
    o.gastarAvisador(2016);
    assert.equal(o.tetoDosAmigos(), 3984);
    assert.equal(o.saldoDoAmigo(A), 3000);
    o.gastarDono(1000);
    assert.equal(o.tetoDosAmigos(), 2984);
    assert.equal(o.saldoDoAmigo(A), 2984, 'agora o teto dos amigos juntos manda');
    o.gastarAmigo(A, 1000);
    assert.equal(o.saldoDoAmigo(A), 1984);
    assert.equal(o.saldoDoAmigo(B), 1984, 'o que A gastou sai do que sobra para os amigos juntos');
    // o dono gasta tudo: o teto dos amigos não fica negativo
    o.gastarDono(9000);
    assert.equal(o.tetoDosAmigos(), 0);
    assert.equal(o.saldoDoAmigo(B), 0);
    // código inválido não tem saldo
    assert.equal(o.saldoDoAmigo('amigo-curto'), 0);
    assert.equal(o.saldoDoAmigo(undefined), 0);
  });

  await test('teto rígido global: dono + amigos + avisador nunca passam de 9.000 (nem com amigos gastando até o fim)', () => {
    const { o } = montar();
    o.gastarAvisador(100);
    o.gastarAmigo(A, 3000);
    o.gastarAmigo(B, 2900); // teto dos amigos juntos: 6000 - 100 = 5900
    assert.equal(o.saldoDoAmigo(C), 0);
    assert.ok(o.retrato().total <= L.usavel);
    o.gastarDono(3000); // o dono sempre pode: nada o freia
    assert.equal(o.retrato().total, 100 + 5900 + 3000);
    assert.ok(o.retrato().total <= L.usavel);
    assert.equal(o.saldoDoAmigo(C), 0);
  });

  await test('o dono nunca é freado: gastar para o dono sempre soma, mesmo passando de tudo, e valores absurdos são recusados sem estragar nada', () => {
    const { o } = montar();
    for (let i = 0; i < 50; i += 1) assert.equal(o.gastarDono(500), true);
    assert.equal(o.retrato().dono, 25_000);
    assert.equal(o.gastarDono(-5), false);
    assert.equal(o.gastarDono(1.5), false);
    assert.equal(o.gastarDono('9'), false);
    assert.equal(o.gastarDono(1e12), false);
    assert.equal(o.gastarAvisador(Number.NaN), false);
    assert.equal(o.retrato().dono, 25_000);
  });

  await test('reserva atômica: duas reservas seguidas disputando o mesmo saldo (só uma cabe); confirmar vira gasto; liberar devolve', () => {
    const { o } = montar();
    o.gastarAmigo(A, 2950);
    const r1 = o.reservar(A, 30);
    const r2 = o.reservar(A, 30);
    assert.equal(r1.ok, true);
    assert.deepEqual([r2.ok, r2.motivo], [false, 'sem-saldo']);
    assert.equal(o.saldoDoAmigo(A), 20, 'a reserva já tirou do saldo');
    assert.equal(o.liberar(r1.id), true);
    assert.equal(o.saldoDoAmigo(A), 50);
    const r3 = o.reservar(A, 21);
    assert.equal(o.confirmar(r3.id), true);
    assert.equal(o.retrato().amigos[A], 2971);
    assert.equal(o.confirmar(r3.id), false, 'confirmar duas vezes não gasta duas vezes');
    // reservas de amigos diferentes disputam o teto dos amigos juntos
    const m2 = montar();
    m2.o.gastarAvisador(2100); // teto dos amigos juntos: 3900
    m2.o.gastarAmigo(A, 2900);
    assert.equal(m2.o.reservar(B, 1000).ok, true);
    assert.equal(m2.o.reservar(C, 1).ok, false, 'a reserva de B consumiu o que restava dos amigos juntos');
    assert.equal(m2.o.reservar(A, 0).ok, false);
    assert.equal(m2.o.reservar('x', 5).ok, false);
    assert.equal(m2.o.liberarDoCodigo(B), 1);
    assert.equal(m2.o.reservar(C, 1).ok, true);
  });

  await test('cota do amigo com a interface de criarCota: níveis 70% e 90%, esgotada abaixo de 40, reserva da despedida, fator de leitura e retrato só com números', () => {
    const { o } = montar();
    const cota = o.cotaDoAmigo(A);
    for (const m of ['podeGastar', 'gastar', 'usado', 'restante', 'fracao', 'nivel', 'fatorDeLeitura', 'retrato']) assert.equal(typeof cota[m], 'function', m);
    const igual = criarCota();
    for (const m of Object.keys(igual)) assert.equal(typeof cota[m], typeof igual[m], `a cota do amigo não tem ${m}`);
    assert.equal(cota.nivel(), 'ok');
    assert.equal(cota.fatorDeLeitura(), 1);
    o.gastarAmigo(A, 2100);
    assert.equal(cota.nivel(), 'atencao');
    o.gastarAmigo(A, 600);
    assert.equal(cota.nivel(), 'critico');
    assert.equal(cota.fatorDeLeitura(), 2);
    assert.equal(cota.podeGastar('liveChatMessages.insert'), true);
    cota.gastar('liveChatMessages.insert'); // 2720
    o.gastarAmigo(A, 240); // 2960: saldo 40
    assert.equal(cota.restante(), 40);
    assert.equal(cota.nivel(), 'critico');
    o.gastarAmigo(A, 5); // saldo 35: menor que 40
    assert.equal(cota.nivel(), 'esgotada');
    assert.equal(cota.fatorDeLeitura(), 4);
    // a reserva dos 20: leitura e mensagem comum não passam dela; a despedida pode usá-la
    assert.equal(cota.podeGastar('liveChatMessages.list'), true, 'com saldo 35 ainda cabe uma leitura de 5 acima da reserva (o adaptador já para pelo nível esgotada)');
    o.gastarAmigo(A, 11); // saldo 24
    assert.equal(cota.podeGastar('liveChatMessages.list'), false);
    assert.equal(cota.podeGastar('liveChatMessages.insert'), false);
    assert.equal(cota.podeGastar('liveChatMessages.insert', { despedida: true }), true);
    assert.equal(cota.usado(), 2976);
    const ret = cota.retrato();
    assert.deepEqual(Object.keys(ret).sort(), ['dia', 'limiteDiario', 'nivel', 'porOperacao', 'reserva', 'restante', 'usado']);
    assert.ok(Object.values(ret).every((v) => typeof v === 'number' || typeof v === 'string' || typeof v === 'object'));
    assert.throws(() => cota.podeGastar('operacao.inexistente'), RangeError);
  });

  await test('persistência: grava só números depois de 5 s, fora de qualquer texto; a subida seguinte lê os mesmos números', () => {
    const m = montar();
    m.o.gastarDono(111);
    m.o.gastarAvisador(222);
    m.o.gastarAmigo(A, 333);
    assert.equal(fs.existsSync(m.arquivo), false, 'ainda dentro dos 5 s');
    assert.equal(m.r.fila.length, 1);
    assert.equal(m.r.fila[0].ms, L.esperaDaGravacaoMs);
    m.o.gastarAmigo(A, 1); // nova anotação dentro da espera: não agenda outra gravação
    assert.equal(m.r.fila.length, 1);
    m.rodarGravacao();
    const d = lerArquivo(m.arquivo);
    assert.deepEqual([d.versao, d.dia, d.dono, d.avisador, d.margem, d.limpo, d.amigos], [1, '2026-11-29', 111, 222, 0, false, { [A]: 334 }]);
    assert.deepEqual(Object.keys(d).sort(), ['amigos', 'avisador', 'dia', 'dono', 'limpo', 'margem', 'versao']);
    // saída limpa: grava na hora com limpo:true, e a subida seguinte NÃO soma a margem
    assert.equal(m.o.fechar(), true);
    assert.equal(lerArquivo(m.arquivo).limpo, true);
    const volta = m.abrir();
    assert.deepEqual([volta.retrato().dono, volta.retrato().avisador, volta.retrato().margem, volta.retrato().amigos[A]], [111, 222, 0, 334]);
  });

  await test('queda sem fechar (limpo: false): a subida soma a margem de 5 minutos do pior caso ao lado do dono, e grava; não soma duas vezes se cair de novo sem gasto', () => {
    const m = montar();
    m.o.gastarDono(500);
    m.o.salvar();
    assert.equal(lerArquivo(m.arquivo).limpo, false);
    const volta = m.abrir();
    assert.equal(volta.retrato().margem, L.margemDeReinicio);
    assert.equal(volta.retrato().dono, 500);
    assert.equal(volta.tetoDosAmigos(), 6000 - 500 - L.margemDeReinicio);
    assert.equal(lerArquivo(m.arquivo).margem, 150, 'já gravou a margem');
    const outra = m.abrir(); // caiu de novo antes de fechar: a margem já gravada vale, e soma mais uma
    assert.equal(outra.retrato().margem, 300);
  });

  await test('meia-noite do Pacífico: o dia vira, tudo zera (dono, avisador, amigos, margem) e as reservas somem', () => {
    const m = montar({ inicio: Date.parse('2026-11-30T07:30:00Z') }); // 23:30 do dia 29 em Los Angeles
    m.o.gastarDono(100); m.o.gastarAvisador(100); m.o.gastarAmigo(A, 100);
    const rv = m.o.reservar(B, 50);
    assert.equal(m.o.retrato().dia, '2026-11-29');
    m.r.t = Date.parse('2026-11-30T07:59:00Z'); // 23:59 ainda é o mesmo dia
    assert.equal(m.o.retrato().total, 300);
    m.r.t = Date.parse('2026-11-30T08:01:00Z'); // 00:01 do dia 30
    const ret = m.o.retrato();
    assert.deepEqual([ret.dia, ret.total, ret.margem, ret.reservado], ['2026-11-30', 0, 0, 0]);
    assert.equal(m.o.saldoDoAmigo(A), 3000);
    assert.equal(m.o.confirmar(rv.id), false);
    // um arquivo de OUTRO dia é ignorado na subida
    m.o.salvar();
    m.r.t = Date.parse('2026-12-01T20:00:00Z');
    assert.deepEqual([m.abrir().retrato().dono, m.abrir().retrato().dia], [0, '2026-12-01']);
  });

  await test('arquivo ilegível: os amigos ficam SEM saldo até a virada do dia (falha fechada); o dono segue contando; a virada cura', () => {
    const m = montar();
    fs.writeFileSync(m.arquivo, '{ isto não é json');
    const o = m.abrir();
    assert.equal(o.retrato().ilegivel, true);
    assert.equal(o.saldoDoAmigo(A), 0);
    assert.deepEqual([o.reservar(A, 21).ok, o.reservar(A, 21).motivo], [false, 'ilegivel']);
    assert.equal(o.gastarDono(40), true, 'o dono nunca é afetado');
    assert.equal(o.cotaDoAmigo(A).nivel(), 'esgotada');
    m.r.t += 24 * 3_600_000;
    assert.equal(o.saldoDoAmigo(A), 3000);
    // formato errado (versão, tipos) também é ilegível
    for (const ruim of [{ versao: 2, dia: '2026-11-29', amigos: {} }, { versao: 1, dia: 5, amigos: {} }, { versao: 1, dia: '2026-11-29', amigos: [] }, 'texto', null]) {
      fs.writeFileSync(m.arquivo, JSON.stringify(ruim));
      assert.equal(m.abrir().saldoDoAmigo(A), 0, JSON.stringify(ruim));
    }
    // arquivo grande demais também
    fs.writeFileSync(m.arquivo, `{"versao":1,"dia":"2026-11-29","amigos":{},"x":"${'a'.repeat(300_000)}"}`);
    assert.equal(m.abrir().saldoDoAmigo(A), 0);
  });

  await test('números estranhos no arquivo não entram: código inválido some, negativo vira 0', () => {
    const m = montar();
    fs.writeFileSync(m.arquivo, JSON.stringify({ versao: 1, dia: '2026-11-29', dono: -5, avisador: 'x', margem: 1.5, limpo: true, amigos: { [A]: 10, 'amigo-curto': 99, '../../etc': 5, [B]: -3 } }));
    const o = m.abrir();
    assert.deepEqual(o.retrato().amigos, { [A]: 10, [B]: 0 });
    assert.deepEqual([o.retrato().dono, o.retrato().avisador, o.retrato().margem], [0, 0, 0]);
  });

  await test('sem o interruptor (ativo() falso) o dono e o avisador não anotam e o arquivo nem nasce; o gasto dos amigos vale sempre', () => {
    const m = montar({ ativo: () => false });
    assert.equal(m.o.gastarDono(100), false);
    assert.equal(m.o.gastarAvisador(100), false);
    assert.equal(m.r.fila.length, 0);
    assert.equal(m.o.fechar(), true);
    assert.equal(fs.existsSync(m.arquivo), false);
    assert.equal(m.o.gastarAmigo(A, 10), true);
  });

  await test('apagarCodigo: a linha do código sai do arquivo na hora, e nada volta a ser anotado para ele (uma live em andamento não recria a linha)', () => {
    const m = montar();
    m.o.gastarAmigo(A, 50); m.o.gastarAmigo(B, 60);
    const rv = m.o.reservar(A, 10);
    m.o.salvar();
    assert.ok(fs.readFileSync(m.arquivo, 'utf8').includes(A));
    assert.equal(m.o.apagarCodigo(A), true);
    const texto = fs.readFileSync(m.arquivo, 'utf8');
    assert.ok(!texto.includes(A) && texto.includes(B));
    assert.equal(m.o.gastarAmigo(A, 5), false);
    assert.equal(m.o.reservar(A, 5).ok, false);
    assert.equal(m.o.confirmar(rv.id), false);
    assert.equal(m.o.saldoDoAmigo(A), 0);
    assert.ok(!fs.readFileSync(m.arquivo, 'utf8').includes(A));
    // gravação que falha: devolve false (o encerramento não avança e a retomada repete)
    const falha = montar({ gravar: () => { throw new Error('disco cheio'); } });
    falha.o.gastarAmigo(B, 1);
    fs.writeFileSync(falha.arquivo, '{}');
    assert.equal(falha.o.apagarCodigo(B), false);
  });

  await test('temporários órfãos de uma queda na gravação são apagados na abertura (levariam códigos de vínculo)', () => {
    const m = montar();
    const orfao = `${m.arquivo}.9999.tmp`;
    fs.writeFileSync(orfao, JSON.stringify({ amigos: { [A]: 1 } }));
    m.abrir();
    assert.equal(fs.existsSync(orfao), false);
  });

  await test('o arquivo do orçamento fica FORA de todo backup e só o cérebro o abre (o bot recusa)', () => {
    const backup = fs.readFileSync(path.join(repoRoot, 'src/core/memory/backup.js'), 'utf8');
    assert.ok(!backup.includes(NOME_ORCAMENTO) && !backup.includes('orcamento-live'));
    assert.equal(path.basename(arquivoDoOrcamento({ DATABASE_DIR: tmp })), 'orcamento-live.json');
    assert.throws(() => criarOrcamento({ env: { DATABASE_DIR: tmp, YUI_DB_OWNER_ROLE: 'bot' }, logger: quieto }), (e) => e.code === 'PAPEL_ERRADO');
  });

  // ── a cota injetável no adaptador e o dono relatando ─────────────────────────────────────────────────────────────────────────────────────
  await test('adaptador: sem cotaInjetada cria a cota de sempre; com ela, usa a injetada (a cota do amigo recebe o gasto e o orçamento soma)', async () => {
    const m = montar();
    const cliente = {
      buscarLive: async () => ({ eLive: true, terminou: false, liveChatId: 'CHAT', titulo: 'x' }),
      lerMensagens: async () => ({ mensagens: [], proximaPagina: null, intervaloMs: 15_000 }),
      enviarMensagem: async () => ({}),
    };
    const base = { ligado: true, cliente, cerebro: { responder: async () => null }, agora: () => m.r.t, config: { canalDaYui: 'UCyui' } };
    const comum = criarAdaptadorYoutube(base);
    assert.equal(comum.retrato().cota.limiteDiario, 10_000);
    const ad = criarAdaptadorYoutube({ ...base, config: { canalDaYui: 'UCyui', cotaInjetada: m.o.cotaDoAmigo(A) } });
    const e = await ad.entrar({ link: 'https://youtube.com/live/abcdefghijk', canal: 'app', papel: 'dono' });
    assert.equal(e.ok, true);
    assert.equal(await ad.saudar('Oi, galera!'), true);
    assert.equal(m.o.retrato().amigos[A], 1 + 20, 'videos.list (1) e a mensagem (20) entraram no orçamento do amigo');
    assert.equal(ad.retrato().cota.usado, 21);
    assert.equal(ad.retrato().cota.limiteDiario, 3000);
    const ps = await ad.passo();
    assert.equal(ps.ativo, true);
    assert.equal(m.o.retrato().amigos[A], 21 + 5, 'a leitura (5) também');
  });

  await test('cota do amigo esgotada: o adaptador PARA sozinho (cota_esgotada) e não manda mais nada', async () => {
    const m = montar();
    m.o.gastarAmigo(A, 2970); // saldo 30: menor que 40
    let enviadas = 0;
    const cliente = { buscarLive: async () => ({ eLive: true, terminou: false, liveChatId: 'CHAT', titulo: 'x' }), lerMensagens: async () => ({ mensagens: [], proximaPagina: null, intervaloMs: 15_000 }), enviarMensagem: async () => { enviadas += 1; } };
    const avisos = [];
    const ad = criarAdaptadorYoutube({ ligado: true, cliente, cerebro: { responder: async () => null }, agora: () => m.r.t, avisarDono: async (a) => { avisos.push(a.evento); }, config: { canalDaYui: 'UCyui', cotaInjetada: m.o.cotaDoAmigo(A) } });
    await ad.entrar({ link: 'https://youtube.com/live/abcdefghijk', canal: 'app', papel: 'dono' });
    assert.equal(await ad.saudar('Oi!'), false, 'a mensagem comum não passa da reserva dos 20');
    const r = await ad.passo();
    assert.equal(r.ativo, false);
    assert.deepEqual(avisos, ['cota_esgotada']);
    assert.equal(enviadas, 0);
  });

  await test('cotaComRelato: o gasto é relatado com o custo da operação, a cota continua igual e um relato que lança não derruba', () => {
    const relatos = [];
    const base = criarCota();
    const cota = cotaComRelato(base, (u) => relatos.push(u));
    cota.gastar('videos.list');
    cota.gastar('liveChatMessages.list');
    cota.gastar('liveChatMessages.insert');
    assert.deepEqual(relatos, [1, 5, 20]);
    assert.equal(cota.usado(), 26);
    assert.equal(base.usado(), 26, 'a cota por baixo é a mesma');
    assert.equal(cota.nivel(), 'ok');
    const ruim = cotaComRelato(criarCota(), () => { throw new Error('x'); });
    assert.equal(ruim.gastar('videos.list'), 1);
  });

  // ── a live do dono relatando ao orçamento ────────────────────────────────────────────────────────────────────────────────────────────────
  const CANAL = 'UCcanaldayui000000000001';
  const DONO = '111111111111111111';
  const VIDEO = 'abcdefghijk';
  const arquivoToken = path.join(tmp, 'secrets', 'youtube-token.json');
  gravarCredencial(arquivoToken, { client_id: 'cliente-falso.apps', client_secret: 'segredo-falso', refresh_token: '1//refresh-falso', canalId: CANAL }, { restringir: () => {} });
  oauth = http.createServer((req, res) => { req.resume(); req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json', connection: 'close' }); res.end(JSON.stringify({ access_token: TOKEN_FALSO, expires_in: 3600, token_type: 'Bearer' })); }); });
  await new Promise((r) => oauth.listen(0, '127.0.0.1', r));
  const OAUTH = `http://127.0.0.1:${oauth.address().port}`;
  yt = await criarYoutubeFalso();
  const montarDono = (extra = {}) => {
    yt.limpar();
    yt.definirVideo(VIDEO, { titulo: 'Minha live', liveChatId: 'CHAT-FALSO' });
    const fila = [];
    const avisos = [];
    const servico = criarServicoDaLive({
      env: { YUI_YOUTUBE_LIVE: 'true', DATABASE_DIR: tmp, YUI_YOUTUBE_TOKEN_ARQUIVO: arquivoToken },
      ai: { isolatedChat: async () => 'oi, chat!' }, ehDono: (id) => id === DONO, logger: quieto, avisarDono: async (t) => { avisos.push(t); return true; },
      baseUrl: yt.base, tokenUrl: `${OAUTH}/token`,
      agendar: (fn, ms) => { const t = { fn, ms }; fila.push(t); return t; }, cancelar: (t) => { const i = fila.indexOf(t); if (i >= 0) fila.splice(i, 1); },
      ...extra,
    });
    return { servico, fila, avisos, manda: (texto) => servico.rotear({ userId: DONO, texto, canal: 'discord_dm' }) };
  };

  await test('a live do dono relata cada gasto (1 do videos.list + 20 da saudação) e o orçamento dos amigos encolhe; a resposta ao dono não muda', async () => {
    const m = montar();
    const d = montarDono({ relatarGasto: (u) => m.o.gastarDono(u) });
    const entrada = (await d.manda(`entra na live https://youtube.com/live/${VIDEO}`)).text;
    assert.match(entrada, /^Entrei no chat da live "Minha live"\. Respondo quando me chamarem pelo nome\./);
    assert.equal(m.o.retrato().dono, 21);
    assert.equal(m.o.tetoDosAmigos(), 6000 - 21);
    assert.equal((await d.manda('sai da live')).text, 'Saí da live. Mandei um tchau no chat.');
    assert.equal(m.o.retrato().dono, 41, 'a despedida (20) também');
    assert.deepEqual(d.avisos, []);
  });

  await test('sem orçamento no processo a live do dono funciona igual e não relata nada; com o orçamento do processo registrado, relata por ele', async () => {
    assert.equal(orcamentoDoProcesso(), null);
    const d = montarDono();
    assert.match((await d.manda(`entra na live https://youtube.com/live/${VIDEO}`)).text, /^Entrei no chat/);
    await d.manda('sai da live');
    const m = montar();
    definirOrcamento(m.o);
    try {
      const d2 = montarDono();
      await d2.manda(`entra na live https://youtube.com/live/${VIDEO}`);
      assert.equal(m.o.retrato().dono, 21);
      await d2.manda('sai da live');
    } finally { definirOrcamento(null); }
  });

  // ── o avisador relatando; a exclusão do vínculo ──────────────────────────────────────────────────────────────────────────────────────────
  const OWNER = '111111111111111111';
  const AMIGO = '222222222222222222';
  const CANAL_AMIGO = 'UCaaaaaaaaaaaaaaaaaaaaaa';
  function serviceDeAmigos({ ligado = true, comOrcamento = true } = {}) {
    const pasta = novaPasta();
    const env = { DATABASE_DIR: pasta, YUI_LIVE_AMIGOS: ligado ? 'true' : 'false', YUI_LIVE_AMIGOS_POLITICA_URL: 'https://exemplo.io/politica', YUI_LIVE_AMIGOS_PROVEDOR: 'Groq' };
    const store = criarStoreLiveAmigos({ env });
    const o = criarOrcamento({ env, logger: quieto, ativo: () => String(env.YUI_LIVE_AMIGOS) === 'true' });
    const eventos = [];
    const servico = criarServicoLiveAmigos({
      env, store, orcamento: comOrcamento ? o : null, ehDono: (id) => id === OWNER, logger: quieto,
      engine: createPolicyEngine({ env: { YUI_POLICY_MODE: 'observe' }, audit: () => {} }), auditFn: (e) => eventos.push(e),
      avisar: async () => true, verificarPolitica: async () => ({ ok: true }),
    });
    return { pasta, env, store, o, servico, eventos };
  }

  await test('gastoAvisador: soma no orçamento só com YUI_LIVE_AMIGOS ligado; valor inválido é recusado; relatarGastoDoAvisador respeita o interruptor e nunca lança', async () => {
    const s = serviceDeAmigos();
    assert.deepEqual(await s.servico.gastoAvisador({ unidades: 288 }), { ok: true });
    assert.equal(s.o.retrato().avisador, 288);
    for (const ruim of [-1, 0.5, Number.NaN, 'x', undefined, 1e9]) assert.equal((await s.servico.gastoAvisador({ unidades: ruim })).ok, false, String(ruim));
    assert.equal(s.o.retrato().avisador, 288 + 0 * 1, 'zero não muda nada');
    s.env.YUI_LIVE_AMIGOS = 'false';
    assert.equal((await s.servico.gastoAvisador({ unidades: 5 })).ok, false);
    const sem = serviceDeAmigos({ comOrcamento: false });
    assert.equal((await sem.servico.gastoAvisador({ unidades: 5 })).ok, false);
    // pela porta (o que o agendador do avisador usa)
    const chamadas = [];
    definirPortaLiveAmigos({ gastoAvisador: async (p) => { chamadas.push(p); } });
    try {
      assert.equal(await relatarGastoDoAvisador(4, { YUI_LIVE_AMIGOS: 'true' }), true);
      assert.deepEqual(chamadas, [{ unidades: 4 }]);
      assert.equal(await relatarGastoDoAvisador(4, { YUI_LIVE_AMIGOS: 'false' }), false, 'sem o interruptor nada é relatado');
      assert.equal(await relatarGastoDoAvisador(0, { YUI_LIVE_AMIGOS: 'true' }), false);
      definirPortaLiveAmigos({ gastoAvisador: async () => { throw new Error('cérebro fora'); } });
      assert.equal(await relatarGastoDoAvisador(4, { YUI_LIVE_AMIGOS: 'true' }), false, 'falha na ponte não lança');
      definirPortaLiveAmigos({});
      assert.equal(await relatarGastoDoAvisador(4, { YUI_LIVE_AMIGOS: 'true' }), false);
    } finally { definirPortaLiveAmigos(null); }
  });

  await test('exclusão do vínculo: "apagar meus dados" tira a linha do código do orçamento e a verificação (varrer) não acha sobra; se sobrar no arquivo, ela acha', async () => {
    const s = serviceDeAmigos();
    const aut = await s.servico.comando({ userId: OWNER, texto: `autoriza amigo da live ${AMIGO} canal ${CANAL_AMIGO}` });
    const feito = await s.servico.botao({ userId: OWNER, customId: aut.botoes[0].customId });
    const codigo = feito.codigo;
    assert.match(codigo, /^amigo-[a-z2-9]{16}$/);
    s.o.gastarAmigo(codigo, 123);
    s.o.salvar();
    const arquivo = path.join(s.pasta, NOME_ORCAMENTO);
    assert.ok(fs.readFileSync(arquivo, 'utf8').includes(codigo));
    assert.deepEqual(s.store.varrer({ codigo, discordId: AMIGO, canalId: CANAL_AMIGO }).filter((x) => x === 'orcamento'), ['orcamento'], 'a varredura enxerga o código no orçamento');
    const ap = await s.servico.comando({ userId: AMIGO, texto: 'apagar meus dados da live' });
    const fim = await s.servico.botao({ userId: AMIGO, customId: ap.botoes[0].customId });
    assert.match(fim.texto, /Pronto: seu vínculo e seus dados foram apagados/);
    assert.ok(!fs.readFileSync(arquivo, 'utf8').includes(codigo), 'a linha do código saiu do arquivo');
    assert.deepEqual(s.store.varrer({ codigo, discordId: AMIGO, canalId: CANAL_AMIGO }), []);
    assert.equal(s.o.gastarAmigo(codigo, 5), false, 'uma live ainda em andamento não recria a linha');
    assert.ok(!fs.readFileSync(arquivo, 'utf8').includes(codigo));
    // um temporário com o código também é sobra
    fs.writeFileSync(`${arquivo}.1.tmp`, JSON.stringify({ amigos: { [codigo]: 1 } }));
    assert.ok(s.store.varrer({ codigo, discordId: AMIGO, canalId: CANAL_AMIGO }).includes('temporario'));
  });

  await test('exclusão: se o orçamento não consegue apagar a linha, o encerramento NÃO termina (a retomada repete) e depois termina', async () => {
    const s = serviceDeAmigos();
    let falhar = true;
    const orig = s.o.apagarCodigo;
    s.o.apagarCodigo = (c) => (falhar ? false : orig(c));
    const aut = await s.servico.comando({ userId: OWNER, texto: `autoriza amigo da live ${AMIGO} canal ${CANAL_AMIGO}` });
    const codigo = (await s.servico.botao({ userId: OWNER, customId: aut.botoes[0].customId })).codigo;
    s.o.gastarAmigo(codigo, 7);
    const ap = await s.servico.comando({ userId: AMIGO, texto: 'apagar meus dados da live' });
    await s.servico.botao({ userId: AMIGO, customId: ap.botoes[0].customId });
    const diario = JSON.parse(fs.readFileSync(path.join(s.pasta, 'live-amigos-diario.json'), 'utf8'));
    assert.equal(diario.encerramentos.length, 1, 'o encerramento ficou pendente');
    assert.ok(!s.eventos.includes('LIVE_DATA_DELETION_COMPLETED'), 'a auditoria não diz "concluída"');
    falhar = false;
    const r = await s.servico.retomar();
    assert.ok(r.feitos >= 1, JSON.stringify(r));
    assert.ok(s.eventos.includes('LIVE_DATA_DELETION_COMPLETED'));
    assert.equal(JSON.parse(fs.readFileSync(path.join(s.pasta, 'live-amigos-diario.json'), 'utf8')).encerramentos.length, 0);
  });
} finally {
  await yt?.close();
  oauth?.closeAllConnections?.();
  if (oauth) await new Promise((r) => oauth.close(r));
  isolada.cleanup();
}

void dormir;
console.log(`\n${passed} testes OK${failed ? `, ${failed} FALHA(S)` : ''}`);
process.exitCode = failed ? 1 : 0;
setTimeout(() => { console.log('FALHA: o processo não terminou sozinho'); process.exit(3); }, 4000).unref();
