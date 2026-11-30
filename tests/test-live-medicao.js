// E3.0 (plano técnico da etapa 3 da live dos amigos, §4.6): a MEDIÇÃO do leitor em fluxo e do avisador, só com números. Servidor gRPC falso em 127.0.0.1, API REST e OAuth falsos.
// Confere: as métricas (duração de cada conexão, código de fim, mensagens, atraso, reconexões), que o leitor sem métricas funciona igual, o "como está" e o resumo do fim da live
// do dono, a memória (RSS) antes e depois, a contagem de canais e unidades do avisador (só leitura) e que NENHUM texto do chat aparece em métricas, logs ou resumo.
// Execução: npm run test:livemedicao
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { useIsolatedDatabaseDir } from './helpers/isolatedDatabaseDir.js';
import { criarYoutubeFalso, TOKEN_FALSO } from './helpers/youtubeFalso.js';

process.env.NODE_ENV = 'test';
const isolada = useIsolatedDatabaseDir('yui-test-medicao-');
const repoRoot = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(pathToFileURL(path.join(repoRoot, rel)).href);
const { criarLeitorEmFluxo, carregarGrpcPadrao } = await imp('src/core/live/fluxo.js');
const { criarMetricasDoFluxo, criarMedicaoDaMarca, codigoSeguro, atrasoDaMensagem, resumoDaLive, textoDoResumo, AMOSTRAS_MAX } = await imp('src/core/live/metricas.js');
const { criarServicoDaLive } = await imp('src/core/live/servico.js');
const { gravarCredencial } = await imp('src/core/live/credencial.js');
const { createYoutubeEngine } = await imp('src/engines/youtube/index.js');

let passed = 0;
let failed = 0;
const test = async (nome, fn) => {
  try { await fn(); passed += 1; console.log(`  ok   ${nome}`); } catch (e) { failed += 1; console.log(`  FALHA ${nome}\n        ${String(e?.stack ?? e).split('\n').slice(0, 8).join('\n        ')}`); }
};
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const ate = async (cond, ms = 2000) => { const fim = Date.now() + ms; while (Date.now() < fim) { if (cond()) return true; await dormir(20); } return cond(); };

const CANAL = 'UCcanaldayui000000000001';
const DONO = '111111111111111111';
const VIDEO = 'abcdefghijk';
const LINK = `https://youtube.com/live/${VIDEO}`;
const CHAT = 'CHAT-FALSO';
const SEGREDO = 'SEGREDO-MEDICAO-123';
const tmp = isolada.dir;
const arquivoToken = path.join(tmp, 'secrets', 'youtube-token.json');
gravarCredencial(arquivoToken, { client_id: 'cliente-falso.apps', client_secret: 'segredo-falso', refresh_token: '1//refresh-falso', canalId: CANAL }, { restringir: () => {} });

const oauth = http.createServer((req, res) => {
  req.resume();
  req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json', connection: 'close' }); res.end(JSON.stringify({ access_token: TOKEN_FALSO, expires_in: 3600, token_type: 'Bearer' })); });
});
await new Promise((r) => oauth.listen(0, '127.0.0.1', r));
const OAUTH = `http://127.0.0.1:${oauth.address().port}`;
const yt = await criarYoutubeFalso();

const { grpc: grpcDoLeitor, Servico } = await carregarGrpcPadrao();
const servidor = await (async () => {
  const ativas = new Set();
  let n = 0;
  const estado = { roteiro: null };
  const srv = new grpcDoLeitor.Server();
  srv.addService(Servico.service, {
    StreamList(call) {
      n += 1;
      ativas.add(call);
      const tirar = () => ativas.delete(call);
      call.on('cancelled', tirar);
      call.on('close', tirar);
      estado.roteiro?.(call, n);
    },
  });
  const porta = await new Promise((resolve, reject) => srv.bindAsync('127.0.0.1:0', grpcDoLeitor.ServerCredentials.createInsecure(), (e, p) => (e ? reject(e) : resolve(p))));
  return {
    endereco: `127.0.0.1:${porta}`,
    ativas,
    set roteiro(fn) { estado.roteiro = fn; },
    reiniciar() { estado.roteiro = null; n = 0; for (const c of [...ativas]) { try { c.end(); } catch { /* */ } } ativas.clear(); },
    enviar(itens, token = null) { for (const c of ativas) c.write({ ...(token ? { nextPageToken: token } : {}), items: itens }); },
    parar() { srv.forceShutdown(); },
  };
})();

const msg = (id, texto, { publicadaHa = 0 } = {}) => ({
  id, snippet: { type: 'TEXT_MESSAGE_EVENT', publishedAt: new Date(Date.now() - publicadaHa).toISOString(), displayMessage: texto, textMessageDetails: { messageText: texto } },
  authorDetails: { channelId: 'UCautor00000000000000001', displayName: 'Alguem' },
});
const escrever = (call, itens, token) => call.write({ ...(token ? { nextPageToken: token } : {}), items: itens });
const credInsegura = (g) => g.credentials.createInsecure();
const novoLeitor = (extra = {}) => criarLeitorEmFluxo({ obterToken: async () => TOKEN_FALSO, carregarGrpc: carregarGrpcPadrao, endereco: servidor.endereco, credenciais: credInsegura, ...extra });
const relogio = (inicio = 1_000_000) => { const r = { t: inicio, agora: () => r.t, avanca: (ms) => { r.t += ms; } }; return r; };
const semTexto = (valor, onde) => assert.ok(!JSON.stringify(valor).includes(SEGREDO), `texto do chat apareceu em ${onde}`);

try {
  await test('métricas: duração (mínimo, mediana, p95, máximo), código de fim, falhas, reconexões e atraso, tudo só em números', () => {
    const r = relogio();
    const m = criarMetricasDoFluxo({ agora: r.agora });
    for (const [dur, cod] of [[1000, 'OK'], [2000, 'OK'], [3000, 'OK'], [4000, 'UNAVAILABLE'], [10_000, 'OK']]) {
      m.abrir();
      m.dados({ mensagens: 2, atrasosMs: [100, 300] });
      r.avanca(dur);
      m.fechar(cod);
    }
    const s = m.resumo();
    assert.equal(s.conexoes, 5);
    assert.equal(s.concluidas, 5);
    assert.equal(s.reconexoes, 4);
    assert.equal(s.respostasComDados, 5);
    assert.equal(s.mensagens, 10);
    assert.deepEqual(s.duracaoMs, { n: 5, min: 1000, mediana: 3000, p95: 10_000, max: 10_000 });
    assert.deepEqual(s.atrasoMs, { n: 10, min: 100, mediana: 100, p95: 300, max: 300 });
    assert.deepEqual(s.falhas, { UNAVAILABLE: 1 });
    assert.deepEqual(s.fins, { OK: 4, UNAVAILABLE: 1 });
    // a conexão que a Yui mesma fecha não é falha; um código esquisito (com texto) vira OUTRO
    m.abrir(); m.fechar('FECHADO');
    m.abrir(); m.fechar(`erro com ${SEGREDO}`);
    assert.deepEqual(m.resumo().falhas, { UNAVAILABLE: 1, OUTRO: 1 });
    assert.equal(codigoSeguro('OK'), 'OK');
    assert.equal(codigoSeguro('minúscula'), 'OUTRO');
    assert.equal(codigoSeguro(undefined), 'OUTRO');
    semTexto(m.resumo(), 'o resumo das métricas');
  });

  await test('métricas: sem conexão aberta o fechar não faz nada; atraso fora do razoável não entra; a memória é limitada', () => {
    const r = relogio();
    const m = criarMetricasDoFluxo({ agora: r.agora });
    m.fechar('OK');
    assert.equal(m.resumo().concluidas, 0);
    m.abrir();
    m.dados({ mensagens: 1, atrasosMs: [-5, Number.NaN, 4_000_000, 50] });
    assert.deepEqual(m.resumo().atrasoMs, { n: 1, min: 50, mediana: 50, p95: 50, max: 50 });
    for (let i = 0; i < AMOSTRAS_MAX + 500; i += 1) { m.abrir(); r.avanca(10); m.fechar('OK'); }
    assert.equal(m.resumo().duracaoMs.n, AMOSTRAS_MAX, 'só as últimas amostras ficam');
    assert.equal(atrasoDaMensagem({ snippet: { publishedAt: new Date(1000).toISOString() } }, 1500), 500);
    assert.equal(atrasoDaMensagem({ snippet: {} }, 1500), null);
    assert.equal(atrasoDaMensagem(null, 1500), null);
  });

  await test('resumo da live: unidades por hora, memória antes e depois, e o texto leva só números', () => {
    const fluxo = criarMetricasDoFluxo({ agora: () => 5 });
    const r = resumoDaLive({ desdeMs: 0, agoraMs: 1_800_000, usadoAntes: 100, usadoAgora: 700, rssAntes: 100 * 1_048_576, rssAgora: 130 * 1_048_576, fluxo: fluxo.resumo() });
    assert.equal(r.duracaoS, 1800);
    assert.equal(r.unidades, 600);
    assert.equal(r.unidadesPorHora, 1200);
    assert.deepEqual([r.rssAntesMb, r.rssAgoraMb], [100, 130]);
    assert.match(textoDoResumo(r), /1200 unidades\/h.*100 MB na entrada, 130 MB agora/);
    // o dia da cota virou no meio (o contador voltou para baixo): sem número inventado
    assert.equal(resumoDaLive({ desdeMs: 0, agoraMs: 3_600_000, usadoAntes: 500, usadoAgora: 20, rssAntes: null, rssAgora: null, fluxo: null }).unidadesPorHora, null);
    assert.equal(textoDoResumo(null), '');
  });

  await test('leitor: mede a conexão (duração real, fim OK), as mensagens e o atraso; o histórico da abertura não entra na conta', async () => {
    servidor.reiniciar();
    servidor.roteiro = (call) => {
      escrever(call, [msg('h1', SEGREDO, { publicadaHa: 500_000 })], 't1');
      setTimeout(() => { escrever(call, [msg('m1', SEGREDO, { publicadaHa: 700 })], 't2'); call.end(); }, 300);
    };
    const metricas = criarMetricasDoFluxo();
    const leitor = novoLeitor({ metricas, pausaMs: 0 });
    const p1 = await leitor.lerMensagens({ liveChatId: CHAT });
    assert.equal(p1.novaConexao, true);

    await ate(() => leitor.modo().metricas.concluidas >= 1, 3000);
    // a mensagem nova chega ao buffer antes de a conexão fechar
    const p2 = await leitor.lerMensagens({ liveChatId: CHAT, pageToken: p1.proximaPagina });
    assert.deepEqual(p2.mensagens.map((m) => m.id), ['m1']);
    const s = leitor.modo().metricas;
    assert.equal(s.conexoes, 1);
    assert.equal(s.concluidas, 1);
    assert.ok(s.duracaoMs.min >= 250 && s.duracaoMs.max < 3000, JSON.stringify(s.duracaoMs));
    assert.deepEqual(s.fins, { OK: 1 });
    assert.equal(s.mensagens, 1, 'só a nova: o histórico da primeira conexão não conta');
    assert.equal(s.atrasoMs.n, 1);
    assert.ok(s.atrasoMs.max >= 600 && s.atrasoMs.max < 5000, `atraso ${JSON.stringify(s.atrasoMs)}: o histórico (500 s) não pode entrar`);
    assert.deepEqual(s.falhas, {});
    semTexto(leitor.modo(), 'modo()');
    leitor.fechar();
    assert.ok(await ate(() => servidor.ativas.size === 0));
    assert.equal(leitor.modo().metricas.conexoes, 1, 'fechar não abre conexão nova');
  });

  await test('leitor: erro do gRPC entra como falha por CÓDIGO (sem o texto do erro); fechar() com conexão aberta registra FECHADO e não é falha', async () => {
    servidor.reiniciar();
    servidor.roteiro = (call) => call.emit('error', { code: grpcDoLeitor.status.UNAVAILABLE, details: `detalhe com ${SEGREDO}` });
    const metricas = criarMetricasDoFluxo();
    const leitor = novoLeitor({ metricas });
    await leitor.lerMensagens({ liveChatId: CHAT }).catch(() => {});
    assert.deepEqual(metricas.resumo().falhas, { UNAVAILABLE: 1 });
    semTexto(metricas.resumo(), 'métricas com erro');
    leitor.fechar();
    servidor.reiniciar();
    servidor.roteiro = (call) => escrever(call, [msg('h1', 'x')], 't1');
    const m2 = criarMetricasDoFluxo();
    const l2 = novoLeitor({ metricas: m2 });
    await l2.lerMensagens({ liveChatId: CHAT });
    assert.equal(l2.modo().conexaoAberta, true);
    l2.fechar();
    const s2 = m2.resumo();
    assert.deepEqual([s2.conexoes, s2.concluidas, s2.fins, s2.falhas], [1, 1, { FECHADO: 1 }, {}]);
  });

  await test('leitor SEM métricas funciona igual (nada muda para quem não pede) e modo() diz metricas: null', async () => {
    servidor.reiniciar();
    servidor.roteiro = (call) => escrever(call, [msg('h1', 'velha')], 't1');
    const leitor = novoLeitor();
    const p = await leitor.lerMensagens({ liveChatId: CHAT });
    assert.equal(p.mensagens.length, 1);
    assert.equal(leitor.modo().metricas, null);
    leitor.fechar();
  });

  await test('uma métrica que lança nunca derruba a leitura', async () => {
    servidor.reiniciar();
    servidor.roteiro = (call) => escrever(call, [msg('h1', 'velha')], 't1');
    const ruim = { abrir() { throw new Error('x'); }, dados() { throw new Error('x'); }, fechar() { throw new Error('x'); }, resumo: () => ({}) };
    const leitor = novoLeitor({ metricas: ruim });
    const p = await leitor.lerMensagens({ liveChatId: CHAT });
    assert.equal(p.mensagens.length, 1);
    leitor.fechar();
  });

  // ── O serviço da live do dono: "como está", resumo no fim, memória, sem nada do chat ────────────────────────────────────────────────────
  const logs = [];
  function montar({ env = {}, memoria } = {}) {
    servidor.reiniciar();
    yt.limpar();
    yt.definirVideo(VIDEO, { titulo: 'Minha live', liveChatId: CHAT });
    logs.length = 0;
    const fila = [];
    const avisos = [];
    let relogioFalso = Date.parse('2026-11-28T20:00:00Z');
    const servico = criarServicoDaLive({
      env: { YUI_YOUTUBE_LIVE: 'true', DATABASE_DIR: tmp, YUI_YOUTUBE_TOKEN_ARQUIVO: arquivoToken, ...env },
      ai: { isolatedChat: async () => 'oi, chat!' }, ehDono: (id) => id === DONO,
      logger: { info: (t) => logs.push(t), warn: (t) => logs.push(t) }, agora: () => relogioFalso,
      avisarDono: async (t) => { avisos.push(t); return true; },
      baseUrl: yt.base, tokenUrl: `${OAUTH}/token`, ...(memoria ? { memoria } : {}),
      fluxo: { endereco: servidor.endereco, credenciais: credInsegura, carregarGrpc: carregarGrpcPadrao },
      agendar: (fn, ms) => { const t = { fn, ms }; fila.push(t); return t; },
      cancelar: (t) => { const i = fila.indexOf(t); if (i >= 0) fila.splice(i, 1); },
    });
    return {
      servico, fila, avisos,
      avanca: (ms) => { relogioFalso += ms; },
      async rodar() { const t = fila.shift(); assert.ok(t, 'nada agendado'); relogioFalso += t.ms; await t.fn(); return t.ms; },
      manda: (texto) => servico.rotear({ userId: DONO, texto, canal: 'discord_dm' }),
    };
  }

  await test('serviço: "como está a live" traz a medição só em números; a resposta de "sai da live" e os avisos NÃO mudam; o resumo vai ao log e a medicao()', async () => {
    let rss = 100 * 1_048_576;
    const m = montar({ memoria: () => rss });
    servidor.roteiro = (call) => escrever(call, [msg('h1', 'velha')], 't1');
    await m.manda(`entra na live ${LINK}`);
    await m.rodar();
    m.avanca(1_800_000);
    rss = 120 * 1_048_576;
    servidor.enviar([msg('m1', `oi yui ${SEGREDO}`)], 't2');
    await m.rodar();
    const st = (await m.manda('como está a live')).text;
    assert.match(st, /Medição \(só números\): conexões do fluxo: 1 \(reconexões: 0\)/);
    assert.match(st, /memória: 100 MB na entrada, 120 MB agora/);
    assert.ok(!st.includes(SEGREDO));
    assert.match(st, /unidades\/h contadas por mim/);
    assert.equal((await m.manda('sai da live')).text, 'Saí da live. Mandei um tchau no chat.');
    assert.deepEqual(m.avisos, [], 'nenhum aviso novo por causa da medição');
    const resumo = logs.find((l) => /\[Live\] resumo:/.test(l));
    assert.ok(resumo, logs.join('|'));
    assert.match(resumo, /conexões do fluxo: 1/);
    const med = m.servico.medicao();
    assert.equal(med.atual, null);
    assert.equal(med.ultima.fluxo.conexoes, 1);
    assert.equal(med.ultima.fluxo.concluidas, 1, 'a conexão aberta no fim entrou na medição');
    assert.deepEqual([med.ultima.rssAntesMb, med.ultima.rssAgoraMb], [100, 120]);
    assert.ok(med.ultima.unidadesPorHora > 0);
    semTexto(med, 'medicao()');
    assert.ok(!logs.join('\n').includes(SEGREDO), 'texto do chat no log');
  });

  await test('serviço: YUI_LIVE_RESUMO_DM=true manda o resumo (só números) ao dono no fim; sem ela, nenhum aviso', async () => {
    const m = montar({ env: { YUI_LIVE_RESUMO_DM: 'true' } });
    servidor.roteiro = (call) => escrever(call, [msg('h1', 'velha')], 't1');
    await m.manda(`entra na live ${LINK}`);
    await m.rodar();
    await m.manda('sai da live');
    await dormir(20);
    assert.equal(m.avisos.length, 1);
    assert.match(m.avisos[0], /^Resumo da live \(só números\): \d+ min; conexões do fluxo: 1/);
    const sem = montar();
    servidor.roteiro = (call) => escrever(call, [msg('h1', 'velha')], 't1');
    await sem.manda(`entra na live ${LINK}`);
    await sem.rodar();
    await sem.manda('sai da live');
    await dormir(20);
    assert.deepEqual(sem.avisos, []);
  });

  await test('serviço: a medição da live nova começa do zero e a anterior fica guardada', async () => {
    const m = montar();
    servidor.roteiro = (call) => { escrever(call, [msg('h1', 'velha')], 't1'); };
    await m.manda(`entra na live ${LINK}`);
    await m.rodar();
    await m.manda('sai da live');
    assert.equal(m.servico.medicao().ultima.fluxo.conexoes, 1);
    await m.manda(`entra na live ${LINK}`);
    assert.equal(m.servico.medicao().atual.fluxo.conexoes, 0, 'a medição da live nova começa vazia');
    assert.equal(m.servico.medicao().ultima.fluxo.conexoes, 1);
    await m.manda('sai da live');
  });

  // ── O avisador: o N de canais e as unidades por ciclo (só leitura) ────────────────────────────────────────────────────────────────────────
  await test('avisador: o motor mede o N de canais e as unidades do ciclo (playlistItems 1 por canal + 1 por lote de detalhes), sem mudar os eventos', async () => {
    const canais = ['UC00000000000000000000A1', 'UC00000000000000000000A2', 'UC00000000000000000000A3'];
    const vistos = {};
    const repo = {
      getAllSubscriptions: () => canais.map((c) => ({ youtube_channel_id: c })),
      getAllTrackedChannels: () => canais.map((c) => ({ youtube_channel_id: c, channel_name: 'x', uploads_playlist_id: `UU${c.slice(2)}` })),
      getSeenItem: (id) => vistos[id],
      upsertSeenItem: (id, ch, st) => { vistos[id] = { last_known_state: st, first_seen_at: '2026-11-29 10:00:00' }; },
    };
    const logsAv = [];
    let chamadasDetalhes = 0;
    const eng = createYoutubeEngine({
      repo, now: () => Date.parse('2026-11-29T12:00:00Z'), log: { info: (t) => logsAv.push(t), warn() {}, error() {} },
      api: {
        resolveChannel: async () => null,
        getLatestChannelItems: async (pl) => [{ videoId: `v${pl.slice(-2)}`, title: 't', publishedAt: '2026-11-29T10:00:00Z', thumbnails: {} }],
        fetchVideoDetails: async (ids) => { chamadasDetalhes += 1; return new Map(ids.map((id) => [id, { id, snippet: { title: 't', channelTitle: 'c', publishedAt: '2026-11-29T10:00:00Z', liveBroadcastContent: 'none', thumbnails: {} }, contentDetails: { duration: 'PT10M' } }])); },
      },
    });
    assert.equal(eng.medicao(), null);
    const ev = await eng.checkYoutubeChannels();
    assert.equal(ev.length, 3, 'os eventos continuam os mesmos');
    assert.equal(chamadasDetalhes, 1);
    const med = eng.medicao();
    assert.deepEqual([med.canais, med.unidades, med.diaTotal, med.diaCiclos], [3, 4, 4, 1], '3 playlistItems + 1 lote de detalhes');
    await eng.checkYoutubeChannels(); // os três vídeos recentes ainda estão na janela de reconferência de 48 h: mais um lote
    const med2 = eng.medicao();
    assert.deepEqual([med2.diaCiclos, med2.unidades, med2.diaTotal], [2, 4, 8]);
    assert.ok(logsAv.some((l) => /Medição: 3 canal\(is\) checado\(s\), 4 unidade\(s\)/.test(l)));
  });

  // ── A marca de moderadora na live do dono (plano da entrada automática, §13, passo 5): só números, sem mudar nada da live ──────────────────────────
  await test('marca de moderadora (unidade): conta as mensagens da PRÓPRIA conta antes e depois da primeira fala, com e sem a marca; outra pessoa, mesmo moderadora, não entra; sem conta não conta nada', () => {
    const r = relogio(Date.parse('2026-11-28T20:00:00Z'));
    const m = criarMedicaoDaMarca({ agora: r.agora });
    const item = (id, canal, { mod = false, dono = false, em = r.t } = {}) => ({ id, snippet: { publishedAt: new Date(em).toISOString(), textMessageDetails: { messageText: SEGREDO } }, authorDetails: { channelId: canal, displayName: SEGREDO, isChatModerator: mod, isChatOwner: dono } });
    m.mensagens([item('x', CANAL, { mod: true })]); // sem conta definida: nada
    assert.deepEqual(m.resumo(), { falou: false, antes: { n: 0, moderadora: 0, dona: 0, semMarca: 0 }, depois: { n: 0, moderadora: 0, dona: 0, semMarca: 0 }, marcaAntesDaFala: null, marcaDepoisDaFala: null });
    m.definirConta(CANAL);
    m.mensagens([item('a', CANAL), item('b', 'UCoutra000000000000000001', { mod: true }), item('c', CANAL, { dono: true })]); // antes da fala: uma sem marca, uma de dona; a de outra pessoa não entra
    assert.deepEqual([m.resumo().antes, m.resumo().marcaAntesDaFala, m.resumo().falou], [{ n: 2, moderadora: 0, dona: 1, semMarca: 1 }, true, false]);
    m.vaiFalar();
    m.vaiFalar(); // só a primeira fala marca o instante
    r.avanca(60_000);
    m.mensagens([item('d', CANAL, { mod: true, em: r.t }), item('d', CANAL, { mod: true, em: r.t }), item('e', CANAL, { em: r.t }), item('f', CANAL, { em: r.t - 70_000 })]); // d repetida conta uma vez; f é anterior à fala (depois da folga)
    const s = m.resumo();
    assert.deepEqual([s.depois, s.antes.n, s.marcaDepoisDaFala, s.falou], [{ n: 2, moderadora: 1, dona: 0, semMarca: 1 }, 3, true, true]);
    // a folga de 5 s: a mensagem própria publicada até 5 s antes do envio (relógios diferentes) já conta como depois
    const n = criarMedicaoDaMarca({ agora: r.agora });
    n.definirConta(CANAL);
    n.vaiFalar();
    n.mensagens([item('g', CANAL, { mod: true, em: r.t - 3000 }), item('h', CANAL, { em: r.t - 6000 })]);
    assert.deepEqual([n.resumo().depois.n, n.resumo().antes.n], [1, 1]);
    assert.equal(n.resumo().marcaAntesDaFala, false, 'havia mensagem própria antes e nenhuma tinha a marca');
    assert.equal(criarMedicaoDaMarca().resumo().marcaDepoisDaFala, null, 'sem mensagem própria, não dá para saber');
    for (const lixo of [null, undefined, 'x', [null], [{}], [{ authorDetails: null }]]) { const k = criarMedicaoDaMarca(); k.definirConta(CANAL); k.mensagens(lixo); }
    semTexto(m.resumo(), 'resumo da marca');
    assert.ok(!JSON.stringify(m.resumo()).includes(CANAL), 'o ID da conta nunca vai para o resumo');
    assert.match(textoDoResumo({ duracaoS: 1, unidadesPorHora: null, rssAntesMb: null, rssAgoraMb: null, fluxo: null, moderacao: s }), /marca de moderadora: antes da minha primeira fala 3 mensagem\(ns\) da minha conta, 0 com a marca de moderadora e 1 com a de dona; depois dela 2 mensagem\(ns\)/);
    assert.match(textoDoResumo({ duracaoS: 1, unidadesPorHora: null, rssAntesMb: null, rssAgoraMb: null, fluxo: null, moderacao: criarMedicaoDaMarca().resumo() }), /ainda não falei/);
    assert.equal(resumoDaLive({ desdeMs: 0, agoraMs: 1000, usadoAntes: 1, usadoAgora: 2, rssAntes: null, rssAgora: null, fluxo: null }).moderacao, undefined, 'sem a medição o resumo é o de sempre');
  });

  await test('serviço: o "como está a live", a medicao() e o resumo do fim respondem se a marca de moderadora aparece antes de a Yui escrever; só números, e a live faz o mesmo de sempre (uma única mensagem enviada: a de chegada)', async () => {
    const m = montar();
    const base = Date.parse('2026-11-28T20:00:00Z'); // o relógio da live nos testes: o instante da chegada
    const propria = (id, { marca = false, dono = false, em }) => ({
      id, snippet: { type: 'TEXT_MESSAGE_EVENT', publishedAt: new Date(em).toISOString(), displayMessage: SEGREDO, textMessageDetails: { messageText: SEGREDO } },
      authorDetails: { channelId: CANAL, displayName: SEGREDO, isChatModerator: marca, isChatOwner: dono },
    });
    servidor.roteiro = (call) => escrever(call, [propria('p0', { em: base - 600_000 }), msg('h1', 'velha')], 't1'); // o histórico: uma mensagem antiga da própria conta, SEM a marca
    const antesDosEnvios = yt.requisicoes.filter((r) => r.metodo === 'POST').length;
    await m.manda(`entra na live ${LINK}`);
    await m.rodar();
    assert.equal(yt.requisicoes.filter((r) => r.metodo === 'POST' && /liveChat\/messages/.test(r.caminho)).length - antesDosEnvios, 1, 'só a saudação foi enviada: a medição não escreve nada');
    m.avanca(60_000);
    servidor.enviar([propria('p1', { marca: true, em: base + 30_000 }), msg('m1', `oi yui ${SEGREDO}`)], 't2');
    servidor.enviar([propria('p1', { marca: true, em: base + 30_000 })], 't3'); // o mesmo item de novo não conta duas vezes
    await m.rodar();
    const st = (await m.manda('como está a live')).text;
    assert.match(st, /marca de moderadora: antes da minha primeira fala 1 mensagem\(ns\) da minha conta, 0 com a marca de moderadora e 0 com a de dona; depois dela 1 mensagem\(ns\) da minha conta, 1 com a marca de moderadora e 0 com a de dona/);
    const atual = m.servico.medicao().atual.moderacao;
    assert.deepEqual([atual.falou, atual.antes, atual.depois, atual.marcaAntesDaFala, atual.marcaDepoisDaFala], [true, { n: 1, moderadora: 0, dona: 0, semMarca: 1 }, { n: 1, moderadora: 1, dona: 0, semMarca: 0 }, false, true]);
    semTexto(st, 'como está');
    assert.ok(!JSON.stringify(m.servico.medicao()).includes(CANAL) && !st.includes(CANAL), 'o ID da conta da Yui não aparece');
    assert.equal((await m.manda('sai da live')).text, 'Saí da live. Mandei um tchau no chat.', 'a resposta de "sai da live" é a de sempre');
    const ultima = m.servico.medicao().ultima.moderacao;
    assert.equal(ultima.depois.moderadora, 1);
    const resumo = logs.find((l) => /\[Live\] resumo:/.test(l));
    assert.match(resumo, /marca de moderadora: antes da minha primeira fala 1 mensagem/);
    assert.ok(!logs.join('\n').includes(SEGREDO), 'texto do chat no log');
    assert.deepEqual(m.avisos, [], 'nenhum aviso novo');
  });

  await test('serviço: sem nenhuma mensagem própria antes da fala o resumo diz que não dá para saber (e a live não muda)', async () => {
    const m = montar();
    servidor.roteiro = (call) => escrever(call, [msg('h1', 'velha')], 't1');
    await m.manda(`entra na live ${LINK}`);
    await m.rodar();
    const st = (await m.manda('como está a live')).text;
    assert.match(st, /marca de moderadora: antes da minha primeira fala 0 mensagem\(ns\) da minha conta, 0 com a marca de moderadora e 0 com a de dona; depois dela 0 mensagem\(ns\) da minha conta, 0 com a marca de moderadora e 0 com a de dona \(sem mensagem minha antes da fala: não dá para saber se a marca aparece antes\)/);
    assert.equal(m.servico.medicao().atual.moderacao.marcaAntesDaFala, null);
    await m.manda('sai da live');
  });
} finally {
  servidor.reiniciar();
  servidor.parar();
  await yt.close();
  oauth.closeAllConnections?.();
  await new Promise((r) => oauth.close(r));
  isolada.cleanup();
}

console.log(`\n${passed} testes OK${failed ? `, ${failed} FALHA(S)` : ''}`);
process.exitCode = failed ? 1 : 0;
setTimeout(() => { console.log('FALHA: o processo não terminou sozinho (conexão, timer ou servidor ficou aberto)'); process.exit(3); }, 8000).unref();
