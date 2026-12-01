// A entrada automática na live do PRÓPRIO dono (YUI_LIVE_DONO_AUTO; src/core/live/entradaAutoDono.js e `entrarAuto` do serviço da live). Contra o servidor FALSO do YouTube em 127.0.0.1 (nada sai da máquina).
// Confere: desligado não entra e valor inválido vale off; ligado entra UMA vez; já numa live não entra; live da qual o dono a tirou não volta (nem depois de reiniciar); o aviso ao dono (uma linha) e a nova
// tentativa se a DM falhar; depois de um reinício a live que ainda está no ar recebe a entrada (conferência na subida); a cota que já existe vale; a auditoria só leva o identificador curto e o resultado;
// o avisador entrega o evento do canal do dono ao serviço e o canal do dono entra na lista do avisador.
// Condições da Liz (01/12/2026): o ID do canal é CONFERIDO no YouTube antes de qualquer uso (existe e é exatamente esse ID; o dono recebe o nome do canal por DM; sem conferência, nada) e a
// SAÍDA também é avisada por DM (pedido feito pelo app; as outras saídas já avisavam); a falha de entrada que não passa sozinha avisa uma vez por live; o aviso de reinício diz que ela volta sozinha.
// Execução: npm run test:livedonoauto
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { useIsolatedDatabaseDir } from './helpers/isolatedDatabaseDir.js';
import { criarYoutubeFalso, TOKEN_FALSO } from './helpers/youtubeFalso.js';

process.env.NODE_ENV = 'test';
const isolada = useIsolatedDatabaseDir('yui-test-dono-auto-');
const repoRoot = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(pathToFileURL(path.join(repoRoot, rel)).href);
const { criarServicoDaLive } = await imp('src/core/live/servico.js');
const { gravarCredencial } = await imp('src/core/live/credencial.js');
const { criarEntradaAutoDoDono, modoDaEntradaDoDono, entradaDoDonoLigada, entradaDoDonoPronta, canalDoDono, canalDoDonoConferido, videoCurto, arquivoDoCanalDoDono } = await imp('src/core/live/entradaAutoDono.js');
const { criarServicoLiveAmigos } = await imp('src/core/liveAmigos/servico.js');
const { definirPortaLiveAmigos, relatarLiveEvento } = await imp('src/core/liveAmigos/porta.js');

let passed = 0;
let failed = 0;
const test = async (nome, fn) => {
  try { await fn(); passed += 1; console.log(`  ok   ${nome}`); } catch (e) { failed += 1; console.log(`  FALHA ${nome}\n        ${String(e?.stack ?? e).split('\n').slice(0, 8).join('\n        ')}`); }
};

const DONO = '111111111111111111';
const CANAL_YUI = 'UCcanaldayui000000000001';
const CANAL_DONO = 'UCcanaldodono00000000001';
const OUTRO_CANAL = 'UCoutrocanal000000000001';
const VIDEO = 'abcdefghijk';
const VIDEO2 = 'lmnopqrstuv';
const TITULO = 'Minha live de teste';
const NOME_DO_CANAL = 'Canal do Braga';
const tmp = isolada.dir;
const arquivoToken = path.join(tmp, 'secrets', 'youtube-token.json');
gravarCredencial(arquivoToken, { client_id: 'cliente-falso.apps', client_secret: 'segredo-falso-do-cliente', refresh_token: '1//refresh-falso', canalId: CANAL_YUI }, { restringir: () => {} });

const oauth = http.createServer((req, res) => {
  req.resume();
  req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json', connection: 'close' }); res.end(JSON.stringify({ access_token: TOKEN_FALSO, refresh_token: '1//refresh-falso', expires_in: 3600, token_type: 'Bearer' })); });
});
await new Promise((r) => oauth.listen(0, '127.0.0.1', r));
const OAUTH = `http://127.0.0.1:${oauth.address().port}`;
const yt = await criarYoutubeFalso();
const envBase = (extra = {}) => ({ YUI_YOUTUBE_LIVE: 'true', DATABASE_DIR: tmp, YUI_YOUTUBE_TOKEN_ARQUIVO: arquivoToken, YUI_LIVE_DONO_AUTO: 'ligado', YUI_LIVE_DONO_CANAL_ID: CANAL_DONO, ...extra });
const videosPedidos = () => yt.requisicoes.filter((r) => r.metodo === 'GET' && /\/videos/.test(r.caminho)).length;

const ARQ_CONFERENCIA = arquivoDoCanalDoDono({ DATABASE_DIR: tmp });
const conferirCanal = (dados = { canalId: CANAL_DONO, existe: true, titulo: NOME_DO_CANAL }) => fs.writeFileSync(ARQ_CONFERENCIA, JSON.stringify({ em: Date.now(), ...dados }));
const esquecerConferencia = () => fs.rmSync(ARQ_CONFERENCIA, { force: true });
const conferenciaOk = async ({ canalId }) => ({ ok: true, existe: true, canalId, titulo: NOME_DO_CANAL });

/**
 * Um "processo": o serviço da live, a entrada automática, a DM ao dono e a auditoria, tudo em memória. Por padrão o canal do dono JÁ está conferido (arquivo gravado);
 * `conferido: false` apaga a conferência, `conferido: null` deixa o arquivo como está (um reinício) e `conferir` responde a pergunta ao YouTube.
 */
function montar({ env = {}, cota = undefined, avisar = null, verificar = null, conferido = true, conferir = conferenciaOk, aoConferir = null, agora = undefined } = {}) {
  const e = envBase(env);
  if (conferido === true) conferirCanal(); else if (conferido === false) esquecerConferencia(); // null: deixa o arquivo como está (reinício)
  const fila = [];
  const agenda = [];
  const dms = [];
  const dmsDaLive = [];
  const auditoria = [];
  let dmFunciona = true;
  const live = criarServicoDaLive({
    env: e, ai: { isolatedChat: async () => 'oi' }, ehDono: (id) => id === DONO, logger: { info() {}, warn() {} }, avisarDono: async (texto) => { dmsDaLive.push(texto); return true; },
    baseUrl: yt.base, tokenUrl: `${OAUTH}/token`, ...(cota ? { config: { cota } } : {}),
    agendar: (fn, ms) => { const t = { fn, ms }; fila.push(t); return t; }, cancelar: (t) => { const i = fila.indexOf(t); if (i >= 0) fila.splice(i, 1); },
  });
  const entrada = criarEntradaAutoDoDono({
    env: e, live: () => live, logger: { info() {}, warn() {} },
    avisar: avisar ?? (async (texto, chave) => { if (!dmFunciona) return false; dms.push({ texto, chave }); return true; }),
    verificarCanal: verificar, conferirCanal: conferir, aoConferir, ...(agora ? { agora } : {}), auditFn: (evento, ctx, campos) => auditoria.push({ evento, ...campos }),
    agendar: (fn, ms) => { const t = { fn, ms }; agenda.push(t); return t; }, cancelar: (t) => { const i = agenda.indexOf(t); if (i >= 0) agenda.splice(i, 1); },
  });
  return { env: e, live, entrada, dms, dmsDaLive, auditoria, agenda, fila, dmFunciona: (v) => { dmFunciona = v; }, comeca: (videoId = VIDEO, canalId = CANAL_DONO) => entrada.liveEvento({ tipo: 'live_started', canalId, videoId }) };
}
const limparSaidas = () => fs.rmSync(path.join(tmp, 'youtube-live-saidas.json'), { force: true });

try {
  await test('valor inválido vale off; só "ligado" liga, e só com YUI_YOUTUBE_LIVE e o ID do canal do dono', () => {
    for (const v of [undefined, '', 'off', 'true', 'sim', 'observar', 'ligadoo', '1']) assert.equal(modoDaEntradaDoDono({ YUI_LIVE_DONO_AUTO: v }), 'off', String(v));
    assert.equal(modoDaEntradaDoDono({ YUI_LIVE_DONO_AUTO: ' Ligado ' }), 'ligado');
    assert.equal(entradaDoDonoLigada(envBase()), true);
    assert.equal(entradaDoDonoLigada(envBase({ YUI_YOUTUBE_LIVE: 'false' })), false);
    assert.equal(entradaDoDonoLigada(envBase({ YUI_LIVE_DONO_CANAL_ID: '' })), false);
    assert.equal(entradaDoDonoLigada(envBase({ YUI_LIVE_DONO_CANAL_ID: 'UCcurto' })), false);
    assert.equal(canalDoDono(envBase({ YUI_LIVE_DONO_CANAL_ID: '@oBragaFilho' })), null, 'handle não vale: só o ID UC...');
    assert.equal(entradaDoDonoLigada(envBase({ YUI_LIVE_DONO_AUTO: 'talvez' })), false);
  });

  await test('desligado (padrão ou valor inválido) NÃO entra: nenhuma requisição, nenhum aviso', async () => {
    yt.limpar(); limparSaidas();
    yt.definirVideo(VIDEO, { titulo: TITULO, liveChatId: 'CHAT-FALSO' });
    for (const v of [undefined, 'off', 'true', 'qualquer-coisa']) {
      const m = montar({ env: { YUI_LIVE_DONO_AUTO: v } });
      assert.deepEqual(await m.comeca(), { ok: false, motivo: 'desligado' });
      await m.entrada.aguardar();
      assert.deepEqual(m.dms, []);
      assert.equal(m.live.estado(), null);
    }
    assert.equal(yt.requisicoes.length, 0);
  });

  await test('ligado entra UMA vez, pela mesma entrada do dono, e avisa o dono em uma linha; o mesmo evento de novo não duplica', async () => {
    yt.limpar(); limparSaidas();
    yt.definirVideo(VIDEO, { titulo: TITULO, liveChatId: 'CHAT-FALSO' });
    const m = montar();
    assert.deepEqual(await m.comeca(), { ok: true });
    await m.entrada.aguardar();
    assert.equal(m.live.estado(), 'ouvindo');
    assert.deepEqual(m.dms.map((d) => d.texto), [`Entrei sozinha na sua live (${TITULO}). Para me tirar: sai da live.`]);
    assert.equal(yt.textosEnviados().length, 1, 'a saudação de sempre, uma vez');
    assert.deepEqual(await m.comeca(), { ok: false, motivo: 'ja-esta-nesta-live' });
    assert.deepEqual(await m.comeca(VIDEO2), { ok: false, motivo: 'ja-esta-numa-live' });
    await m.entrada.aguardar();
    assert.deepEqual(m.dms.slice(1).map((d) => d.texto), ['Sua live começou, mas não entrei sozinha: já estou em outra live.'], 'a mesma live não avisa; OUTRA live do canal avisa uma vez');
    assert.deepEqual(await m.comeca(VIDEO2), { ok: false, motivo: 'ja-esta-numa-live' });
    await m.entrada.aguardar();
    assert.equal(m.dms.length, 2, 'uma vez por live');
    assert.equal(yt.textosEnviados().length, 1);
    assert.equal(videosPedidos(), 1, 'só a busca do vídeo da entrada; as outras tentativas nem chegaram ao YouTube');
    await m.live.parar();
  });

  await test('um evento de outro canal, ou de fim de live, não faz nada', async () => {
    yt.limpar(); limparSaidas();
    yt.definirVideo(VIDEO, { titulo: TITULO, liveChatId: 'CHAT-FALSO' });
    const m = montar();
    assert.deepEqual(await m.comeca(VIDEO, OUTRO_CANAL), { ok: false, motivo: 'outro-canal' });
    assert.deepEqual(await m.entrada.liveEvento({ tipo: 'live_ended', canalId: CANAL_DONO, videoId: VIDEO }), { ok: true });
    assert.deepEqual(await m.entrada.liveEvento({ tipo: 'live_scheduled', canalId: CANAL_DONO, videoId: VIDEO }), { ok: false, motivo: 'formato' });
    assert.deepEqual(await m.comeca('curto'), { ok: false, motivo: 'formato' });
    assert.equal(yt.requisicoes.length, 0);
  });

  await test('já numa live (entrou pelo "entra na live"): a automática não entra e não escreve nada', async () => {
    yt.limpar(); limparSaidas();
    yt.definirVideo(VIDEO, { titulo: TITULO, liveChatId: 'CHAT-FALSO' });
    yt.definirVideo(VIDEO2, { titulo: 'Outra', liveChatId: 'CHAT-FALSO' });
    const m = montar();
    assert.match((await m.live.rotear({ userId: DONO, texto: `entra na live https://youtube.com/live/${VIDEO}`, canal: 'discord_dm' })).text, /Entrei no chat/);
    const antes = yt.requisicoes.length;
    assert.deepEqual(await m.comeca(VIDEO), { ok: false, motivo: 'ja-esta-nesta-live' }, 'a live em que ele mesmo a colocou: nada a avisar');
    await m.entrada.aguardar();
    assert.deepEqual(m.dms, []);
    assert.deepEqual(await m.comeca(VIDEO2), { ok: false, motivo: 'ja-esta-numa-live' });
    await m.entrada.aguardar();
    assert.equal(yt.requisicoes.length, antes);
    assert.deepEqual(m.dms.map((d) => d.texto), ['Sua live começou, mas não entrei sozinha: já estou em outra live.']);
    assert.equal((await m.live.rotear({ userId: DONO, texto: 'sai da live', canal: 'app' })).text, 'Saí da live. Mandei um tchau no chat.', 'entrada pelo comando: a saída não fala da entrada automática');
    assert.deepEqual(m.dmsDaLive, []);
    await m.live.parar();
  });

  await test('live da qual o dono a tirou ("sai da live") NÃO volta; vale também depois de reiniciar (o videoId fica em disco); outra live entra', async () => {
    yt.limpar(); limparSaidas();
    yt.definirVideo(VIDEO, { titulo: TITULO, liveChatId: 'CHAT-FALSO' });
    yt.definirVideo(VIDEO2, { titulo: 'Outra', liveChatId: 'CHAT-FALSO' });
    let m = montar();
    await m.comeca();
    await m.entrada.aguardar();
    assert.equal(m.live.estado(), 'ouvindo');
    assert.match((await m.live.rotear({ userId: DONO, texto: 'sai da live', canal: 'discord_dm' })).text, /^Saí da live/);
    const salvo = JSON.parse(fs.readFileSync(path.join(tmp, 'youtube-live-saidas.json'), 'utf8'));
    assert.deepEqual(salvo.itens.map((x) => x.v), [VIDEO]);
    assert.ok(!JSON.stringify(salvo).includes(TITULO));
    const antes = yt.requisicoes.length;
    assert.deepEqual(await m.comeca(), { ok: false, motivo: 'tirada' });
    assert.equal(yt.requisicoes.length, antes);
    // reinício: processo novo, mesma pasta
    m.live.parar();
    m = montar({ verificar: async () => ({ ok: true, aoVivo: true, videoId: VIDEO }) });
    await m.entrada.aguardar();
    assert.deepEqual(await m.comeca(), { ok: false, motivo: 'tirada' });
    await m.entrada.aoRetomar(); // a conferência na subida acha a MESMA live, e ela continua barrada
    assert.equal(m.live.estado(), null);
    assert.deepEqual(m.dms, []);
    assert.equal(yt.requisicoes.length, antes);
    assert.deepEqual(await m.comeca(VIDEO2), { ok: true });
    await m.entrada.aguardar();
    assert.equal(m.live.estado(), 'ouvindo');
    await m.live.parar();
  });

  await test('arquivo das saídas ilegível: na dúvida ela não entra sozinha (falha fechada)', async () => {
    yt.limpar(); limparSaidas();
    yt.definirVideo(VIDEO, { titulo: TITULO, liveChatId: 'CHAT-FALSO' });
    fs.writeFileSync(path.join(tmp, 'youtube-live-saidas.json'), 'isto não é json');
    const m = montar();
    assert.deepEqual(await m.comeca(), { ok: false, motivo: 'tirada' });
    assert.equal(yt.requisicoes.length, 0);
    limparSaidas();
  });

  await test('depois de um reinício, a live dele ainda no ar e que não foi tirada: a conferência na subida entra (uma conferência por processo)', async () => {
    yt.limpar(); limparSaidas();
    yt.definirVideo(VIDEO, { titulo: TITULO, liveChatId: 'CHAT-FALSO' });
    let conferencias = 0;
    let resposta = { ok: false, motivo: 'bot-desligado' };
    const m = montar({ verificar: async ({ canalId }) => { conferencias += 1; assert.equal(canalId, CANAL_DONO); return resposta; } });
    await m.entrada.aoRetomar();
    assert.equal(m.live.estado(), null, 'o bot ainda não estava conectado: tenta na próxima rodada');
    resposta = { ok: true, aoVivo: true, videoId: VIDEO };
    await m.entrada.aoRetomar();
    assert.equal(m.live.estado(), 'ouvindo');
    assert.equal(m.dms.length, 1);
    await m.entrada.aoRetomar();
    assert.equal(conferencias, 2, 'depois de conferida, não confere de novo');
    await m.live.parar();
    // live que não está no ar: não entra
    const n = montar({ verificar: async () => ({ ok: true, aoVivo: false }) });
    await n.entrada.aoRetomar();
    assert.equal(n.live.estado(), null);
  });

  await test('o aviso ao dono tenta de novo se a DM não saiu; a falha de entrada (live sem chat) não avisa e tenta de novo na retomada, no máximo 3 vezes', async () => {
    yt.limpar(); limparSaidas();
    yt.definirVideo(VIDEO, { titulo: TITULO, liveChatId: 'CHAT-FALSO' });
    const m = montar();
    m.dmFunciona(false);
    await m.comeca();
    await m.entrada.aguardar();
    assert.equal(m.dms.length, 0);
    assert.equal(m.agenda.length, 1, 'nova tentativa do aviso agendada');
    m.dmFunciona(true);
    await m.agenda.shift().fn();
    await m.entrada.aguardar();
    assert.equal(m.dms.length, 1);
    await m.live.parar();
    // sem chat ainda
    yt.limpar(); limparSaidas();
    yt.definirVideo(VIDEO2, { titulo: 'Sem chat', liveChatId: null });
    const n = montar();
    const r = await n.comeca(VIDEO2);
    assert.equal(r.ok, false);
    assert.equal(r.motivo, 'sem-chat');
    assert.deepEqual(n.dms, []);
    for (let i = 0; i < 4; i++) await n.entrada.aoRetomar();
    await n.entrada.aguardar();
    assert.equal(n.entrada.retrato().pendentes, 0, 'desiste depois de 3 tentativas');
    assert.equal(videosPedidos(), 3);
    assert.deepEqual(n.dms.map((d) => d.texto), ['Sua live começou, mas não entrei sozinha: não achei o chat (a live ainda não começou ou o chat está desligado). Se quiser, mande "entra na live <link>".'], 'só quando desistiu, uma vez');
  });

  await test('a cota que já existe vale: sem saldo para a busca do vídeo, não entra', async () => {
    yt.limpar(); limparSaidas();
    yt.definirVideo(VIDEO, { titulo: TITULO, liveChatId: 'CHAT-FALSO' });
    const m = montar({ cota: { limiteDiario: 1001, reserva: 1000, custos: { 'videos.list': 5, 'liveChatMessages.list': 5, 'liveChatMessages.insert': 20 } } });
    const r = await m.comeca();
    assert.equal(r.ok, false);
    assert.equal(r.motivo, 'cota-esgotada');
    assert.equal(yt.requisicoes.length, 0);
    await m.entrada.aguardar();
    assert.deepEqual(m.dms.map((d) => d.texto), ['Sua live começou, mas não entrei sozinha: a cota diária da API do YouTube acabou. Se quiser, mande "entra na live <link>".']);
  });

  await test('auditoria: só o identificador curto (hash) do vídeo e o resultado; nunca o ID inteiro, o título ou o canal', async () => {
    yt.limpar(); limparSaidas();
    yt.definirVideo(VIDEO, { titulo: TITULO, liveChatId: 'CHAT-FALSO' });
    const m = montar();
    await m.comeca();
    await m.entrada.aguardar();
    await m.comeca();
    const linhas = m.auditoria.filter((a) => a.evento === 'live_amigos.dono_entrada_auto');
    assert.deepEqual(linhas.map((a) => a.resultado), ['entrou', 'ja-esta-nesta-live']);
    assert.ok(linhas.every((a) => a.video === videoCurto(VIDEO) && /^[0-9a-f]{8}$/.test(a.video)));
    const cru = JSON.stringify(m.auditoria);
    for (const proibido of [VIDEO, TITULO, CANAL_DONO, CANAL_YUI, 'CHAT-FALSO']) assert.ok(!cru.includes(proibido), `a auditoria não pode levar ${proibido}`);
    await m.live.parar();
  });

  await test('Liz: o canal é conferido no YouTube ANTES de qualquer uso: existe e é esse ID -> guarda, avisa o dono com o NOME do canal e entra; o reinício não pergunta de novo', async () => {
    yt.limpar(); limparSaidas();
    yt.definirVideo(VIDEO, { titulo: TITULO, liveChatId: 'CHAT-FALSO' });
    const perguntas = [];
    let listas = 0;
    const m = montar({ conferido: false, conferir: async (p) => { perguntas.push(p.canalId); return { ok: true, existe: true, canalId: p.canalId, titulo: NOME_DO_CANAL }; }, aoConferir: () => { listas += 1; } });
    assert.equal(canalDoDonoConferido(m.env), null);
    assert.equal(entradaDoDonoPronta(m.env), false, 'sem conferência, o canal nem vai para o avisador');
    assert.deepEqual(await m.comeca(), { ok: true });
    await m.entrada.aguardar();
    assert.deepEqual(perguntas, [CANAL_DONO]);
    assert.equal(listas, 1, 'conferido: a lista nova vai ao avisador');
    assert.equal(canalDoDonoConferido(m.env), CANAL_DONO);
    assert.equal(entradaDoDonoPronta(m.env), true);
    assert.deepEqual(m.dms.map((d) => d.texto), [
      `Conferi no YouTube o canal da entrada automática na sua live: "${NOME_DO_CANAL}". Se não for o seu, desligue "Entrar sozinha na minha live" no painel.`,
      `Entrei sozinha na sua live (${TITULO}). Para me tirar: sai da live.`,
    ]);
    const salvo = JSON.parse(fs.readFileSync(ARQ_CONFERENCIA, 'utf8'));
    assert.deepEqual(Object.keys(salvo).sort(), ['canalId', 'em', 'existe', 'titulo'], 'só o ID, o nome público do canal, o resultado e a hora');
    const linhas = m.auditoria.filter((a) => a.evento === 'live_amigos.dono_canal_conferido');
    assert.deepEqual(linhas.map((a) => a.resultado), ['existe']);
    assert.ok(!JSON.stringify(m.auditoria).includes(CANAL_DONO) && !JSON.stringify(m.auditoria).includes(NOME_DO_CANAL), 'a auditoria não leva o ID nem o nome do canal');
    await m.live.parar();
    // reinício: o arquivo vale; nenhuma pergunta nova, nenhum aviso novo
    const n = montar({ conferido: null, conferir: async () => { perguntas.push('de novo'); return { ok: false }; } });
    assert.deepEqual(await n.entrada.garantirCanal(), { ok: true });
    await n.entrada.aguardar();
    assert.equal(perguntas.length, 1);
    assert.deepEqual(n.dms, []);
    assert.equal(n.entrada.retrato().canalConferido, true);
    esquecerConferencia();
  });

  await test('Liz: ID que o YouTube não conhece, ou resposta com OUTRO ID, não é usado: não entra, avisa o dono uma vez, não pergunta de novo no mesmo dia; trocar o ID confere de novo', async () => {
    yt.limpar(); limparSaidas();
    yt.definirVideo(VIDEO, { titulo: TITULO, liveChatId: 'CHAT-FALSO' });
    let perguntas = 0;
    let resposta = { ok: true, existe: false };
    const m = montar({ conferido: false, conferir: async () => { perguntas += 1; return resposta; } });
    assert.deepEqual(await m.comeca(), { ok: false, motivo: 'canal-inexistente' });
    await m.entrada.aguardar();
    assert.equal(yt.requisicoes.length, 0, 'nada vai ao YouTube da live');
    const AVISO = 'Não achei no YouTube um canal com o ID que está em "ID do canal do dono no YouTube". Não vou entrar sozinha em live nenhuma até ele ser corrigido.';
    assert.deepEqual(m.dms.map((d) => d.texto), [AVISO]);
    assert.deepEqual(await m.comeca(), { ok: false, motivo: 'canal-inexistente' });
    await m.entrada.aoRetomar();
    await m.entrada.aguardar();
    assert.equal(perguntas, 1, 'o "não existe" vale um dia para o mesmo ID');
    assert.equal(m.dms.length, 1);
    assert.equal(entradaDoDonoPronta(m.env), false);
    assert.equal(m.live.estado(), null);
    // o dono troca o ID; o YouTube devolve um ID DIFERENTE do pedido (maiúsculas trocadas): não vale
    const NOVO = 'UCnovocanaldodono0000001';
    resposta = { ok: true, existe: true, canalId: NOVO.toUpperCase(), titulo: 'Impostor' };
    const n = montar({ env: { YUI_LIVE_DONO_CANAL_ID: NOVO }, conferido: null, conferir: async ({ canalId }) => { perguntas += 1; assert.equal(canalId, NOVO); return resposta; } });
    assert.deepEqual(await n.comeca(VIDEO, NOVO), { ok: false, motivo: 'canal-inexistente' });
    await n.entrada.aguardar();
    assert.equal(perguntas, 2, 'ID novo: pergunta na hora');
    assert.deepEqual(n.dms.map((d) => d.texto), [AVISO]);
    assert.equal(n.live.estado(), null);
    esquecerConferencia();
  });

  await test('Liz: sem resposta do YouTube (bot fora, sem chave, cota) ou sem quem pergunte: não entra, não avisa, pergunta de novo só depois de 5 min; conferido, a live pendente entra', async () => {
    yt.limpar(); limparSaidas();
    yt.definirVideo(VIDEO, { titulo: TITULO, liveChatId: 'CHAT-FALSO' });
    let t = 1_000_000;
    let perguntas = 0;
    let resposta = { ok: false, motivo: 'bot-desligado' };
    const m = montar({ conferido: false, agora: () => t, conferir: async () => { perguntas += 1; return resposta; } });
    assert.deepEqual(await m.comeca(), { ok: false, motivo: 'canal-nao-conferido' });
    assert.deepEqual(await m.comeca(), { ok: false, motivo: 'canal-nao-conferido' });
    assert.equal(perguntas, 1, 'espera antes de perguntar de novo');
    await m.entrada.aguardar();
    assert.deepEqual(m.dms, []);
    assert.equal(yt.requisicoes.length, 0);
    t += 5 * 60_000;
    resposta = { ok: true, existe: true, canalId: CANAL_DONO, titulo: NOME_DO_CANAL };
    await m.entrada.aoRetomar();
    await m.entrada.aguardar();
    assert.equal(perguntas, 2);
    assert.equal(m.live.estado(), 'ouvindo', 'a live que ficou pendente entra assim que o canal é conferido');
    await m.live.parar();
    const semPergunta = montar({ conferido: false, conferir: null });
    assert.deepEqual(await semPergunta.comeca(), { ok: false, motivo: 'canal-nao-conferido' });
    esquecerConferencia();
  });

  await test('Liz: a SAÍDA também vai por DM: pedida pelo app, a DM diz que saiu e não volta; pela DM, a própria resposta diz; reinício com a entrada automática diz que ela volta sozinha', async () => {
    yt.limpar(); limparSaidas();
    yt.definirVideo(VIDEO, { titulo: TITULO, liveChatId: 'CHAT-FALSO' });
    yt.definirVideo(VIDEO2, { titulo: 'Outra', liveChatId: 'CHAT-FALSO' });
    const m = montar();
    await m.comeca();
    await m.entrada.aguardar();
    assert.equal(m.live.estado(), 'ouvindo');
    assert.equal((await m.live.rotear({ userId: DONO, texto: 'sai da live', canal: 'app' })).text, 'Saí da live. Mandei um tchau no chat. Não volto sozinha nessa live.');
    assert.deepEqual(m.dmsDaLive, [`Saí da sua live (${TITULO}), como você pediu pelo app. Não volto sozinha nessa live.`]);
    await m.live.parar();
    // pela DM: só a resposta (ela já é a DM)
    const n = montar();
    await n.comeca(VIDEO2);
    await n.entrada.aguardar();
    assert.equal((await n.live.rotear({ userId: DONO, texto: 'sai da live', canal: 'discord_dm' })).text, 'Saí da live. Mandei um tchau no chat. Não volto sozinha nessa live.');
    assert.deepEqual(n.dmsDaLive, []);
    await n.live.parar();
    limparSaidas();
    // desligamento no meio da live em que entrou sozinha: a marca guarda "entrou sozinha"
    const p = montar();
    await p.comeca();
    await p.entrada.aguardar();
    assert.equal(p.live.estado(), 'ouvindo');
    await p.live.parar();
    const ARQ_MARCA = path.join(tmp, 'youtube-live.json');
    assert.equal(JSON.parse(fs.readFileSync(ARQ_MARCA, 'utf8')).auto, true);
    const q = montar();
    q.live.avisarReinicio();
    await q.fila.shift().fn();
    assert.deepEqual(q.dmsDaLive, ['Reiniciei enquanto estava na sua live (entrada automática). Se ela ainda estiver no ar, volto sozinha em alguns minutos.']);
    // com a entrada automática desligada, o aviso de sempre (ela não volta)
    fs.writeFileSync(ARQ_MARCA, JSON.stringify({ em: new Date().toISOString(), auto: true }));
    const r = montar({ env: { YUI_LIVE_DONO_AUTO: 'off' } });
    r.live.avisarReinicio();
    await r.fila.shift().fn();
    assert.match(r.dmsDaLive[0], /^Reiniciei enquanto estava numa live e NÃO voltei/);
    fs.rmSync(ARQ_MARCA, { force: true });
    limparSaidas();
  });

  await test('a pergunta ao YouTube (channels.list por ID): formato errado nem pergunta; sem chave = sem resposta; vazio ou OUTRO ID = não existe; erro = sem resposta; nada sai da máquina', async () => {
    const { conferirCanalPorId } = await imp('src/handlers/youtubeApiHandler.js');
    const original = globalThis.fetch;
    const pedidos = [];
    let resposta = null;
    globalThis.fetch = async (url) => { pedidos.push(String(url)); return resposta; };
    const json = (status, corpo) => ({ ok: status >= 200 && status < 300, status, json: async () => corpo, text: async () => JSON.stringify(corpo) });
    try {
      assert.deepEqual(await conferirCanalPorId('@oBragaFilho', { apiKey: 'chave-falsa' }), { ok: true, existe: false });
      assert.deepEqual(await conferirCanalPorId('UCcurto', { apiKey: 'chave-falsa' }), { ok: true, existe: false });
      assert.equal(pedidos.length, 0);
      assert.deepEqual(await conferirCanalPorId(CANAL_DONO, { apiKey: '' }), { ok: false, motivo: 'sem-chave' });
      assert.equal(pedidos.length, 0);
      resposta = json(200, { items: [] });
      assert.deepEqual(await conferirCanalPorId(CANAL_DONO, { apiKey: 'chave-falsa' }), { ok: true, existe: false });
      const u = new URL(pedidos[0]);
      assert.equal(u.pathname, '/youtube/v3/channels');
      assert.equal(u.searchParams.get('id'), CANAL_DONO);
      resposta = json(200, { items: [{ id: CANAL_DONO, snippet: { title: NOME_DO_CANAL }, contentDetails: {} }] });
      assert.deepEqual(await conferirCanalPorId(CANAL_DONO, { apiKey: 'chave-falsa' }), { ok: true, existe: true, canalId: CANAL_DONO, titulo: NOME_DO_CANAL });
      resposta = json(200, { items: [{ id: OUTRO_CANAL, snippet: { title: 'Outro' }, contentDetails: {} }] });
      assert.equal((await conferirCanalPorId(CANAL_DONO, { apiKey: 'chave-falsa' })).existe, false, 'o YouTube devolveu outro ID: não vale');
      resposta = json(403, { error: { errors: [{ reason: 'quotaExceeded' }] } });
      assert.deepEqual(await conferirCanalPorId(CANAL_DONO, { apiKey: 'chave-falsa' }), { ok: false, motivo: 'falhou' });
      globalThis.fetch = async () => { throw new Error('rede'); };
      assert.deepEqual(await conferirCanalPorId(CANAL_DONO, { apiKey: 'chave-falsa' }), { ok: false, motivo: 'falhou' });
    } finally { globalThis.fetch = original; }
  });

  await test('o serviço da live dos amigos entrega o evento do canal do dono à entrada automática (sem YUI_LIVE_AMIGOS e sem a entrada dos amigos) e põe o canal do dono na lista do avisador', async () => {
    const recebidos = [];
    const env = envBase();
    delete env.YUI_LIVE_AMIGOS;
    delete env.YUI_LIVE_ENTRADA_AUTO;
    const s = criarServicoLiveAmigos({
      env, ehDono: (id) => id === DONO, logger: { info() {}, warn() {}, error() {} }, auditFn: () => {},
      entradaDono: { liveEvento: async (ev) => { recebidos.push(ev); return { ok: true }; }, aoRetomar: async () => {}, retrato: () => ({}) },
    });
    assert.deepEqual(s.liveEvento({ tipo: 'live_started', canalId: CANAL_DONO, videoId: VIDEO, chatId: 'CHAT-FALSO', emMs: 1 }), { ok: true });
    assert.deepEqual(recebidos, [{ tipo: 'live_started', canalId: CANAL_DONO, videoId: VIDEO }]);
    assert.deepEqual(s.liveEvento({ tipo: 'live_started', canalId: OUTRO_CANAL, videoId: VIDEO, chatId: 'CHAT-FALSO', emMs: 1 }), { ok: false, motivo: 'desligado' }, 'canal de amigo sem nenhuma das chaves');
    assert.equal(recebidos.length, 1);
    conferirCanal();
    assert.deepEqual(s.canaisParaOAvisador(), [CANAL_DONO]);
    esquecerConferencia();
    assert.deepEqual(s.canaisParaOAvisador(), [], 'canal ainda não conferido no YouTube: fora da lista do avisador');
    conferirCanal({ canalId: OUTRO_CANAL, existe: true, titulo: 'Outro' });
    assert.deepEqual(s.canaisParaOAvisador(), [], 'a conferência é de OUTRO ID: não vale');
    conferirCanal({ canalId: CANAL_DONO, existe: false });
    assert.deepEqual(s.canaisParaOAvisador(), [], 'conferido e inexistente: fora');
    conferirCanal();
    const desligado = criarServicoLiveAmigos({ env: envBase({ YUI_LIVE_DONO_AUTO: 'off' }), ehDono: (id) => id === DONO, logger: { info() {}, warn() {}, error() {} }, auditFn: () => {} });
    assert.deepEqual(desligado.canaisParaOAvisador(), []);
    assert.deepEqual(desligado.liveEvento({ tipo: 'live_started', canalId: CANAL_DONO, videoId: VIDEO, chatId: 'CHAT-FALSO', emMs: 1 }), { ok: false, motivo: 'desligado' });
  });

  await test('o relato do avisador passa o evento do canal do dono (mesmo sem a marca de amigo) só com a chave ligada; os outros eventos seguem barrados', async () => {
    const recebidos = [];
    definirPortaLiveAmigos({ liveEvento: async (p) => { recebidos.push(p); return { ok: true }; } });
    try {
      const ev = { type: 'live_started', channelId: CANAL_DONO, videoId: VIDEO, activeLiveChatId: 'CHAT-FALSO', title: 'TÍTULO SECRETO' };
      assert.equal(await relatarLiveEvento(ev, envBase({ YUI_LIVE_DONO_AUTO: 'off' })), false);
      assert.equal(await relatarLiveEvento({ ...ev, channelId: OUTRO_CANAL }, envBase()), false, 'canal que não é de amigo nem do dono');
      assert.equal(await relatarLiveEvento(ev, envBase()), true);
      assert.deepEqual(Object.keys(recebidos[0]).sort(), ['canalId', 'chatId', 'emMs', 'tipo', 'videoId']);
      assert.ok(!JSON.stringify(recebidos).includes('SECRETO'));
    } finally { definirPortaLiveAmigos(null); }
  });
} finally {
  await yt.close();
  oauth.closeAllConnections?.();
  oauth.close();
  isolada.cleanup();
}

console.log(`\n${passed} testes OK${failed ? `, ${failed} FALHA(S)` : ''}`);
process.exit(failed ? 1 : 0);
