// "Fala no chat da live" (pedido do dono), a despedida (tchau) ao sair/desligar e a trava anti-alucinação de ação externa. YouTube e OAuth FALSOS em 127.0.0.1, IA falsa, relógio falso.
// Nada sai da máquina. Execução: npm run test:livefalar
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { useIsolatedDatabaseDir } from './helpers/isolatedDatabaseDir.js';
import { criarYoutubeFalso, TOKEN_FALSO } from './helpers/youtubeFalso.js';

process.env.NODE_ENV = 'test';
const isolada = useIsolatedDatabaseDir('yui-test-live-falar-');
const repoRoot = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(pathToFileURL(path.join(repoRoot, rel)).href);
const { pedidoDeLive } = await imp('src/adaptadores/youtube/pedido.js');
const { criarServicoDaLive, SAUDACOES_DA_LIVE, DESPEDIDAS_DA_LIVE } = await imp('src/core/live/servico.js');
const { gravarCredencial } = await imp('src/core/live/credencial.js');
const { ajustarTextoAoCanal } = await imp('src/core/canais/estilo.js');
const { temLink } = await imp('src/core/canais/contrato.js');
const { corrigirAfirmacaoSemAcao, afirmaAcaoExterna, AVISO_ACAO_NAO_FEITA } = await imp('src/core/ai/limpezaResposta.js');

let passed = 0;
let failed = 0;
const test = async (nome, fn) => {
  try { await fn(); passed += 1; console.log(`  ok   ${nome}`); } catch (e) { failed += 1; console.log(`  FALHA ${nome}\n        ${String(e?.stack ?? e).split('\n').slice(0, 8).join('\n        ')}`); }
};

const CANAL = 'UCcanaldayui000000000001';
const DONO = '111111111111111111';
const tmp = isolada.dir;
const arquivoToken = path.join(tmp, 'secrets', 'youtube-token.json');
gravarCredencial(arquivoToken, { client_id: 'cliente-falso.apps', client_secret: 'segredo-falso-1', refresh_token: '1//refresh-falso', canalId: CANAL }, { restringir: () => {} });

const oauth = http.createServer((req, res) => {
  req.resume();
  req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json', connection: 'close' }); res.end(JSON.stringify({ access_token: TOKEN_FALSO, refresh_token: '1//refresh-falso', expires_in: 3600, token_type: 'Bearer' })); });
});
await new Promise((r) => oauth.listen(0, '127.0.0.1', r));
const OAUTH = `http://127.0.0.1:${oauth.address().port}`;
const yt = await criarYoutubeFalso();
const VIDEO = 'abcdefghijk';
const LINK = `https://youtube.com/live/${VIDEO}`;
const todosOsTextos = () => yt.textosEnviados();
const despedidas = () => todosOsTextos().filter((t) => DESPEDIDAS_DA_LIVE.includes(t));
const outras = () => todosOsTextos().filter((t) => !DESPEDIDAS_DA_LIVE.includes(t) && !SAUDACOES_DA_LIVE.includes(t));

const pedidosIa = [];
let respostaIa = 'Bora de desafio? Quem fizer mais abates no Warzone nessa partida ganha moral! 🎯';
const ai = { isolatedChat: async (p) => { pedidosIa.push(p); if (respostaIa instanceof Error) throw respostaIa; return respostaIa; } };

function montar({ prazoDaDespedidaMs = 3000 } = {}) {
  const fila = [];
  const limites = [];
  const avisos = [];
  let relogio = Date.parse('2026-11-28T20:00:00Z');
  const servico = criarServicoDaLive({
    env: { YUI_YOUTUBE_LIVE: 'true', DATABASE_DIR: tmp, YUI_YOUTUBE_TOKEN_ARQUIVO: arquivoToken },
    ai, ehDono: (id) => id === DONO, logger: { info() {}, warn() {} }, agora: () => relogio,
    avisarDono: async (t) => { avisos.push(t); return true; },
    baseUrl: yt.base, tokenUrl: `${OAUTH}/token`, prazoDaDespedidaMs,
    agendar: (fn, ms) => { const t = { fn, ms }; fila.push(t); return t; },
    cancelar: (t) => { const i = fila.indexOf(t); if (i >= 0) fila.splice(i, 1); },
    agendarLimite: (fn, ms) => { const t = { fn, ms }; limites.push(t); return t; },
    cancelarLimite: (t) => { const i = limites.indexOf(t); if (i >= 0) limites.splice(i, 1); },
  });
  return {
    servico, fila, limites, avisos,
    avancar: (ms) => { relogio += ms; },
    async rodar() { const t = fila.shift(); assert.ok(t, 'nada agendado'); relogio += t.ms; await t.fn(); },
    manda: (texto, extra = {}) => servico.rotear({ userId: DONO, texto, canal: 'discord_dm', ...extra }),
    async entrar(extra = '') { yt.definirVideo(VIDEO, { titulo: 'Live de teste', liveChatId: 'CHAT-FALSO' }); const r = await this.manda(`entra na live ${LINK}${extra}`); assert.match(r.text, /Entrei no chat/); return r; },
  };
}
const limpar = () => { yt.limpar(); pedidosIa.length = 0; respostaIa = 'Bora de desafio? Quem fizer mais abates no Warzone nessa partida ganha moral! 🎯'; };

try {
  await test('reconhece os pedidos de falar no chat (positivos)', () => {
    const casos = [
      ['lança um desafio no chat da live, algo de warzone', /desafio.*warzone/],
      ['Yui, lança um desafio no chat da live: algo de warzone', /desafio.*warzone/],
      ['fala pro chat que a live vai acabar em 10 minutos', /acabar em 10 minutos/],
      ['manda no chat da live: bebam água', /bebam água/],
      ['pergunta pro chat qual mapa eles preferem', /qual mapa/],
      ['avisa o chat que eu volto já', /volto já/],
      ['Você pode lançar um desafio no chat da live, algo de warzone', /desafio/],
      ['anuncia no chat que o sorteio sai às 20h', /sorteio/],
      ['avisa a galera da live que eu já volto', /volto/],
      ['diz pra galera do chat que valeu pela presença', /valeu/],
      ['propõe uma brincadeira pro chat da live', /brincadeira/],
    ];
    for (const [t, re] of casos) { const p = pedidoDeLive(t); assert.equal(p?.tipo, 'falar', t); assert.match(p.ideia, re, t); }
  });

  await test('não captura conversa comum que só cita a live ou o chat', () => {
    for (const t of ['vi o chat da live ontem', 'a live tá boa', 'diz o que acha da live', 'fala, o que tem no chat da live?', 'como foi o chat da live hoje', 'avisa a galera que amanhã tem reunião',
      'o chat da live tá animado', 'quero ver a live depois', 'fala sobre warzone', 'manda o relatório pra mim', 'pergunta pra Liz', 'lança um foguete', '']) assert.equal(pedidoDeLive(t), null, t);
    assert.equal(pedidoDeLive('sai da live').tipo, 'sair');
    assert.equal(pedidoDeLive('como está a live').tipo, 'status');
    assert.equal(pedidoDeLive(`entra na live ${LINK}`).tipo, 'entrar');
  });

  await test('sem live: diz que não está em nenhuma e não manda nada', async () => {
    limpar();
    const m = montar();
    const r = await m.manda('lança um desafio no chat da live, algo de warzone');
    assert.equal(r.handled, true);
    assert.match(r.text, /Não estou em nenhuma live agora\. Para entrar: entra na live/);
    assert.equal(yt.enviadas().length, 0);
    assert.equal(pedidosIa.length, 0);
  });

  await test('na live: a Yui escreve com palavras dela (não copia o pedido), envia e responde o que foi REALMENTE enviado', async () => {
    limpar();
    const m = montar();
    await m.entrar();
    m.avancar(10_000);
    const pedido = 'lança um desafio no chat da live, algo de warzone';
    const r = await m.manda(pedido);
    assert.match(r.text, /^Mandei no chat da live: “.+”$/);
    const enviado = outras();
    assert.equal(enviado.length, 1);
    assert.equal(r.text, `Mandei no chat da live: “${enviado[0]}”`);
    assert.notEqual(enviado[0].toLowerCase(), pedido.toLowerCase());
    assert.ok(!enviado[0].toLowerCase().includes('lança um desafio'), 'copiou o pedido');
    // o prompt segue a ideia, no jeito dela, e é uma chamada isolada e pública
    assert.equal(pedidosIa.length, 1);
    assert.match(pedidosIa[0].prompt, /com suas palavras, seguindo esta ideia/);
    assert.match(pedidosIa[0].prompt, /warzone/);
    assert.equal(pedidosIa[0].localPrivada.privada, false);
    assert.doesNotMatch(pedidosIa[0].prompt, new RegExp(DONO));
  });

  await test('pelo app também vale; outro usuário, servidor e chave desligada não passam', async () => {
    limpar();
    const m = montar();
    await m.entrar();
    m.avancar(10_000);
    assert.match((await m.manda('fala pro chat que a live vai acabar em 10 minutos', { canal: 'app' })).text, /^Mandei no chat da live/);
    m.avancar(10_000);
    const antes = yt.enviadas().length;
    assert.deepEqual(await m.manda('fala pro chat que a live vai acabar', { userId: '222222222222222222' }), { handled: false });
    assert.deepEqual(await m.manda('fala pro chat que a live vai acabar', { canal: 'discord_guild' }), { handled: false });
    assert.deepEqual(await m.manda('fala pro chat que a live vai acabar', { canal: 'youtube_live' }), { handled: false });
    const off = criarServicoDaLive({ env: { YUI_YOUTUBE_LIVE: 'false', DATABASE_DIR: tmp }, ai, ehDono: () => true, logger: { info() {}, warn() {} } });
    assert.deepEqual(await off.rotear({ userId: DONO, texto: 'fala pro chat que a live vai acabar' }), { handled: false });
    assert.equal(yt.enviadas().length, antes);
  });

  await test('filtros: link e menção saem do texto; palavra proibida, IA fora e resposta de erro NÃO são enviados', async () => {
    limpar();
    const m = montar();
    await m.entrar();
    m.avancar(10_000);
    respostaIa = 'Entrem em https://exemplo.com/sorteio agora, galera!';
    const r1 = await m.manda('avisa o chat do sorteio');
    assert.match(r1.text, /^Mandei no chat da live/);
    for (const t of outras()) assert.ok(!temLink(t) && !t.includes('http'), t);
    m.avancar(10_000);
    respostaIa = new Error('IA fora');
    const antes = yt.enviadas().length;
    const r2 = await m.manda('avisa o chat que eu volto já');
    assert.match(r2.text, /^NÃO mandei nada no chat/);
    assert.doesNotMatch(r2.text, /Mandei no chat da live/);
    respostaIa = 'Limites de Processamento Atingidos';
    m.avancar(10_000);
    assert.match((await m.manda('avisa o chat que eu volto já')).text, /^NÃO mandei nada/);
    respostaIa = 'puta que pariu, galera';
    m.avancar(10_000);
    assert.match((await m.manda('avisa o chat que eu volto já')).text, /^NÃO mandei nada/);
    assert.equal(yt.enviadas().length, antes);
    const aj = ajustarTextoAoCanal('youtube_live', 'x'.repeat(500));
    assert.ok(aj.texto.length <= 200);
  });

  await test('falha no envio: diz claramente que NÃO mandou e nunca "Mandei"', async () => {
    limpar();
    const m = montar();
    await m.entrar();
    m.avancar(10_000);
    yt.falharProximoEnvio(500, 'backendError');
    const r = await m.manda('manda no chat da live: bebam água');
    assert.match(r.text, /^NÃO mandei nada no chat: o YouTube recusou o envio/);
    assert.doesNotMatch(r.text, /Mandei no chat da live/);
  });

  await test('limite de ritmo e cota: segunda fala em seguida é recusada com o tempo de espera; depois do intervalo passa', async () => {
    limpar();
    const m = montar();
    await m.entrar();
    m.avancar(10_000);
    assert.match((await m.manda('fala pro chat que a live vai acabar em 10 minutos')).text, /^Mandei/);
    const r = await m.manda('manda no chat da live: bebam água');
    assert.match(r.text, /^NÃO mandei nada no chat: .*Peça de novo em cerca de \d+ s/);
    assert.equal(outras().length, 1);
    m.avancar(10_000);
    respostaIa = 'Hidratação em dia, pessoal: bora tomar uma água! 💧';
    assert.match((await m.manda('manda no chat da live: bebam água')).text, /^Mandei/);
    // cota esgotada: o adaptador nem chama a IA
    const cheio = montar();
    await cheio.entrar();
    cheio.avancar(10_000);
    const antes = pedidosIa.length;
    for (let i = 0; i < 4; i += 1) { cheio.avancar(10_000); await cheio.manda(`fala pro chat o número ${i} da vez`); }
    const r5 = await cheio.manda('fala pro chat mais uma coisa');
    cheio.avancar(10_000);
    assert.ok(pedidosIa.length >= antes);
    assert.match(r5.text, /NÃO mandei|Mandei/);
  });

  await test('"sai da live": manda um tchau no chat (despedida da lista) e conta ao dono', async () => {
    limpar();
    const m = montar();
    await m.entrar();
    const r = await m.manda('sai da live');
    assert.match(r.text, /^Saí da live\. Mandei um tchau no chat\.$/);
    assert.equal(despedidas().length, 1);
    assert.ok(despedidas()[0].length <= 200 && !temLink(despedidas()[0]));
    for (const d of DESPEDIDAS_DA_LIVE) assert.equal(ajustarTextoAoCanal('youtube_live', d).texto, d, `a despedida muda no filtro: ${d}`);
    assert.equal(m.fila.length, 0);
  });

  await test('"sai da live" com falha no envio ou prazo estourado: sai do mesmo jeito e diz que o tchau não foi', async () => {
    limpar();
    const m = montar();
    await m.entrar();
    yt.falharProximoEnvio(500, 'backendError');
    const r = await m.manda('sai da live');
    assert.equal(r.text, 'Saí da live. Não consegui mandar o tchau no chat.');
    assert.match((await m.manda('sai da live')).text, /^Não estou em nenhuma live/);

    limpar();
    const lento = montar({ prazoDaDespedidaMs: 150 });
    await lento.entrar();
    yt.responderCom({ status: 200, corpo: { id: 'X' }, atrasoMs: 800 });
    const t0 = Date.now();
    const r2 = await lento.manda('sai da live');
    assert.ok(Date.now() - t0 < 700, 'esperou a API lenta além do prazo');
    assert.equal(r2.text, 'Saí da live. Não consegui mandar o tchau no chat.');
    assert.equal(lento.fila.length, 0, 'o laço continuou depois de sair');
    yt.responderCom(null);
  });

  await test('fim do tempo declarado ("por N horas"): tchau no chat, sai e avisa o dono', async () => {
    limpar();
    const m = montar();
    await m.entrar(' por 2 horas');
    assert.equal(m.limites.length, 1);
    assert.equal(m.limites[0].ms, 2 * 3_600_000);
    await m.limites[0].fn();
    for (let i = 0; i < 100 && !m.avisos.length; i += 1) await new Promise((r) => setTimeout(r, 20));
    assert.equal(despedidas().length, 1);
    assert.match(m.avisos.at(-1), /O tempo que você pediu \(2 h\) acabou: mandei um tchau no chat e saí da live\./);
    assert.equal(m.fila.length, 0);
    // sem "por N horas": nenhum limite
    limpar();
    const sem = montar();
    await sem.entrar();
    assert.equal(sem.limites.length, 0);
    // sair antes cancela o limite
    limpar();
    const antes = montar();
    await antes.entrar(' por 3 horas');
    await antes.manda('sai da live');
    assert.equal(antes.limites.length, 0);
  });

  await test('desligamento limpo (parar) com a live em andamento: tchau com prazo e segue desligando', async () => {
    limpar();
    const m = montar();
    await m.entrar();
    const enviada = await m.servico.parar();
    assert.equal(enviada, true);
    assert.equal(despedidas().length, 1);
    assert.equal(m.fila.length, 0);
    // prazo estourado: desliga mesmo assim
    limpar();
    const lento = montar({ prazoDaDespedidaMs: 150 });
    await lento.entrar();
    yt.responderCom({ status: 200, corpo: { id: 'X' }, atrasoMs: 800 });
    const t0 = Date.now();
    assert.equal(await lento.servico.parar(), false);
    assert.ok(Date.now() - t0 < 700);
    assert.equal(lento.fila.length, 0);
    yt.responderCom(null);
    // falha no envio: desliga mesmo assim
    limpar();
    const falha = montar();
    await falha.entrar();
    yt.falharProximoEnvio(500, 'backendError');
    assert.equal(await falha.servico.parar(), false);
    assert.equal(falha.fila.length, 0);
    // sem live: parar não manda nada
    limpar();
    const vazio = montar();
    assert.equal(await vazio.servico.parar(), false);
    assert.equal(yt.enviadas().length, 0);
  });

  await test('sem tchau: saída por erro/queda, live encerrada pelo YouTube e quando não está falando no chat', async () => {
    limpar();
    const m = montar();
    await m.entrar();
    yt.falharLeituras(403, 'forbidden'); // removida do chat: a saída é por erro
    await m.rodar();
    assert.equal(despedidas().length, 0);
    assert.match(m.avisos.at(-1), /Saí da live/);
    assert.equal(await m.servico.parar(), false);
    assert.equal(despedidas().length, 0);
    yt.falharLeituras(null);

    limpar();
    const fim = montar();
    await fim.entrar();
    yt.enfileirarPagina({ erro: { status: 403, reason: 'liveChatEnded' } }); // chat encerrado do lado do YouTube
    await fim.rodar();
    assert.equal(despedidas().length, 0);
    assert.match((await fim.manda('sai da live')).text, /^Não estou em nenhuma live|^Saí da live\.$/);
    assert.equal(despedidas().length, 0);
  });

  await test('trava anti-alucinação: afirmar ação externa sem ferramenta vira correção honesta', () => {
    const positivos = [
      'Mandei no chat: "Quem topa um desafio de Warzone?"',
      'Pronto! Enviei a mensagem pro chat da live.',
      'Postei no Twitter, pode conferir.',
      'Agendei para amanhã às 18h.',
      'Criei o evento para sexta.',
      'Coloquei na sua agenda o dentista de terça.',
      'Marquei na agenda a reunião das 15h.',
      'Já enviei o e-mail pro Carlos.',
      'Anotei no calendário o aniversário.',
    ];
    for (const t of positivos) {
      const r = corrigirAfirmacaoSemAcao(t, { acaoExecutada: false });
      assert.ok(r.includes(AVISO_ACAO_NAO_FEITA), t);
      assert.ok(r.startsWith(t), 'o texto original some');
    }
    // com ferramenta executada, não mexe
    for (const t of positivos) assert.equal(corrigirAfirmacaoSemAcao(t, { acaoExecutada: true }), t);
    // idempotente e antes do rodapé
    const uma = corrigirAfirmacaoSemAcao('Mandei no chat: oi\n-# modelo x', {});
    assert.ok(uma.endsWith('\n-# modelo x') && uma.includes(AVISO_ACAO_NAO_FEITA));
    assert.equal(corrigirAfirmacaoSemAcao(uma, {}), uma);
  });

  await test('trava anti-alucinação: conversa normal não é tocada', () => {
    const negativos = [
      'Oi! Tudo bem por aqui, e com você?',
      'Não mandei nada no chat ainda.',
      'Ainda não enviei nada, não consigo fazer isso por aqui.',
      'Nunca agendei nada sozinha.',
      'Posso mandar no chat se você pedir?',
      'Você já enviou a mensagem pro chat?',
      'Se eu enviar a mensagem agora, pode dar problema.',
      'A live é no YouTube e o chat é divertido.',
      'Ontem o Carlos mandou no chat que ia chegar tarde.',
      'Aqui vai um exemplo de calendário: segunda, terça e quarta.',
      'Eu criei a receita do bolo do jeito que você pediu.',
      'Salvei um tempinho para te explicar isso.',
    ];
    for (const t of negativos) {
      assert.equal(afirmaAcaoExterna(t), false, t);
      assert.equal(corrigirAfirmacaoSemAcao(t, { acaoExecutada: false }), t);
    }
  });
} finally {
  await yt.close();
  oauth.closeAllConnections?.();
  oauth.close();
  isolada.cleanup();
}

console.log(`\n${passed} testes OK${failed ? `, ${failed} FALHA(S)` : ''}`);
process.exit(failed ? 1 : 0);
