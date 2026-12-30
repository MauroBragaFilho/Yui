// RECARGA SEM REINÍCIO, ETAPA 2 (12/12/2026): as partes que só liam um ajuste ao ligar (agendador, agenda do dia, yt-dlp, voz, alertas por evento,
// monitores, Gateway de IA, contexto, fala do app) agora são religadas sozinhas quando o painel muda a chave delas (src/core/recargaAoVivo.js).
// Um teste por parte, mais o caminho do painel até o registro e a conferência de que toda chave que deixou de pedir reinício tem quem a releia.
// Dublês: sem rede, sem Discord, sem programa externo; cofre, bancos e auditoria em pastas temporárias.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { useIsolatedDatabaseDir } from './helpers/isolatedDatabaseDir.js';

const isolado = useIsolatedDatabaseDir('yui-recarga-modulos-');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-recarga-modulos-cofre-'));
const ARQ = path.join(DIR, 'painel-config.json');
// As chaves que os testes mexem em process.env: começam limpas e voltam ao fim.
const MEXIDAS = ['YOUTUBE_INTERVAL_MINUTES', 'TWITCH_INTERVAL_MINUTES', 'NEWSWIRE_ENABLED', 'GTA_WEEKLY_ENABLED', 'TWITCH_CLIENT_SECRET', 'YOUTUBE_API_KEY',
  'LOCAL_LLM_MODEL', 'AI_MODEL', 'REQUIRE_TOS', 'GEMINI_MODEL', 'GROQ_MODEL', 'HF_MODEL', 'YUI_CONTEXT_ENABLED'];
const antes = Object.fromEntries(MEXIDAS.map((k) => [k, process.env[k]]));
for (const k of MEXIDAS) delete process.env[k];
Object.assign(process.env, {
  NODE_ENV: 'test',
  YUI_PAINEL_CONFIG_FILE: ARQ,
  YUI_PAINEL_CONFIG_DPAPI: 'false',
  YUI_AUDIT_FILE: path.join(DIR, 'audit.jsonl'),
  TWITCH_CLIENT_ID: 'id-de-teste',
});

const recarga = await import('../src/core/recargaAoVivo.js');
const cfg = await import('../src/core/painelConfig.js');
const configMod = await import('../src/config/index.js');
const { config } = configMod;
const configPadrao = configMod.default;
const { startScheduler, minutesToCron, CHAVES_DO_AGENDADOR } = await import('../src/scheduler/scheduler.js');
const { CHAVES_DA_AGENDA_DO_DIA } = await import('../src/reminders/morning.js');
const { startReminderService } = await import('../src/reminders/service.js');
const { startCerebroReminders } = await import('../src/cerebro/lembretes.js');
const { ligarAtualizacaoDoYtdlp } = await import('../src/utils/binaries.js');
const tts = await import('../src/services/tts/index.js');
const { createFakeProvider } = await import('../src/services/tts/providers/fake.js');
const { createAlerter } = await import('../src/core/alerts.js');
const eventos = await import('../src/cerebro/eventos.js');
const { iniciarMonitores, CHAVES_DO_LACO_DOS_MONITORES } = await import('../src/cerebro/monitores/index.js');
const { criarStoreDeMonitores } = await import('../src/cerebro/monitores/store.js');
const { getGateway, resetGateway, CHAVES_DO_GATEWAY } = await import('../src/gateway/index.js');
const { getStreamStatus } = await import('../src/handlers/twitchApiHandler.js');
const contexto = await import('../src/core/context/contextStore.js');
const fala = await import('../src/core/audio/falarTexto.js');

let ok = 0;
let falhas = 0;
async function test(nome, fn) {
  fs.rmSync(ARQ, { force: true });
  cfg.esquecerParaTeste();
  cfg.usarProtetorParaTeste(null);
  try { await fn(); ok += 1; console.log(`  ok  ${nome}`); }
  catch (e) { falhas += 1; console.error(`  FALHOU  ${nome}\n${e.stack}`); }
}
const mudo = { info() {}, warn() {}, error() {}, debug() {} };
const nomes = (avisadas) => avisadas.map((a) => a.nome).sort();
const proximaVolta = () => new Promise((r) => setImmediate(r));
async function ate(cond, ms = 3000, oQue = 'a condição') {
  const fim = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > fim) throw new Error(`esperou demais: ${oQue}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** Um node-cron falso: guarda cada tarefa (expressão, fuso) e se foi parada. */
function cronFalso() {
  const tarefas = [];
  const schedule = (expr, fn, opcoes) => {
    const t = { expr, fn, fuso: opcoes?.timezone ?? null, parada: false, stop() { t.parada = true; } };
    tarefas.push(t);
    return t;
  };
  return {
    tarefas,
    schedule,
    ativas: () => tarefas.filter((t) => !t.parada).map((t) => t.expr).sort(),
    ativasComFuso: () => tarefas.filter((t) => !t.parada).map((t) => `${t.expr} @ ${t.fuso}`).sort(),
  };
}
/** Temporizadores falsos: nada dispara sozinho; guarda quem foi cancelado. */
function relogioFalso() {
  const criados = [];
  const novo = (fn, ms) => { const h = { fn, ms, limpo: false, unref() { return h; } }; criados.push(h); return h; };
  const limpar = (h) => { if (h) h.limpo = true; };
  return {
    criados,
    ativos: () => criados.filter((h) => !h.limpo).length,
    setTimeout: novo, clearTimeout: limpar,
    setTimeoutImpl: novo, setIntervalImpl: novo, clearTimeoutImpl: limpar, clearIntervalImpl: limpar,
  };
}

console.log('O registro (src/core/recargaAoVivo.js)');
await test('avisa só quem usa a chave, só com os nomes; erro de uma parte não derruba as outras; mesmo nome troca o registro', async () => {
  const chamadas = [];
  const tirarA = recarga.registrarRecarga('teste.a', ['CHAVE_A', 'CHAVE_COMUM'], (o) => { chamadas.push(['a', o.chaves]); });
  const tirarB = recarga.registrarRecarga('teste.b', 'CHAVE_B', () => { throw Object.assign(new Error('segredo-que-nao-sai'), { code: 'FALHOU_B' }); });
  const tirarC = recarga.registrarRecarga('teste.c', ['CHAVE_COMUM'], async () => { throw new Error('assíncrono'); });
  try {
    assert.deepEqual(recarga.avisarMudancas([]), []);
    assert.deepEqual(recarga.avisarMudancas(['NINGUEM_USA']), []);
    const r = recarga.avisarMudancas(['CHAVE_A', 'CHAVE_B', 'CHAVE_COMUM', 'CHAVE_A']);
    assert.deepEqual(r.filter((x) => x.nome.startsWith('teste.')), [
      { nome: 'teste.a', chaves: ['CHAVE_A', 'CHAVE_COMUM'], ok: true },
      { nome: 'teste.b', chaves: ['CHAVE_B'], ok: false, erro: 'FALHOU_B' },
      { nome: 'teste.c', chaves: ['CHAVE_COMUM'], ok: true },
    ]);
    assert.ok(!JSON.stringify(r).includes('segredo-que-nao-sai'), 'o resultado leva só o código do erro');
    assert.deepEqual(chamadas, [['a', ['CHAVE_A', 'CHAVE_COMUM']]]);
    // Registrar de novo com o mesmo nome troca; o "tirar" antigo não apaga o registro novo.
    const tirarA2 = recarga.registrarRecarga('teste.a', ['CHAVE_NOVA'], () => { chamadas.push(['a2']); });
    tirarA();
    assert.ok(recarga.partesRegistradas().includes('teste.a'));
    assert.deepEqual(recarga.avisarMudancas(['CHAVE_A']).filter((x) => x.nome === 'teste.a'), []);
    recarga.avisarMudancas(['CHAVE_NOVA']);
    assert.deepEqual(chamadas.at(-1), ['a2']);
    tirarA2();
    assert.ok(!recarga.partesRegistradas().includes('teste.a'));
    assert.throws(() => recarga.registrarRecarga('', ['X'], () => {}), TypeError);
    assert.throws(() => recarga.registrarRecarga('sem-funcao', ['X'], null), TypeError);
  } finally { tirarA(); tirarB(); tirarC(); }
  await proximaVolta(); // a rejeição da parte assíncrona ficou com ela (nada de erro solto no processo)
});

console.log('Do painel até o registro');
await test('o cérebro avisa as partes ao gravar e ao remover; o bot avisa só com as chaves que valem sem reiniciar e que mudaram nele', async () => {
  const vistas = [];
  const tirar = recarga.registrarRecarga('teste.painel', ['YOUTUBE_INTERVAL_MINUTES', 'YUI_VOZ_UNIFICADA'], (o) => { vistas.push({ chaves: o.chaves, env: o.env }); });
  try {
    const cerebro = {};
    cfg.definir('YOUTUBE_INTERVAL_MINUTES', '15', cerebro);
    assert.deepEqual(vistas.map((v) => v.chaves), [['YOUTUBE_INTERVAL_MINUTES']]);
    assert.equal(vistas[0].env, cerebro, 'a parte relê o ambiente do processo que mudou');
    cfg.definir('YUI_VOZ_UNIFICADA', 'true', cerebro);
    assert.deepEqual(vistas.at(-1).chaves, ['YUI_VOZ_UNIFICADA'], 'no cérebro (quem grava) tudo é aplicado na hora');
    vistas.length = 0;
    const bot = {};
    assert.deepEqual(cfg.recarregarAoVivo(bot), ['YOUTUBE_INTERVAL_MINUTES']);
    assert.deepEqual(vistas.map((v) => v.chaves), [['YOUTUBE_INTERVAL_MINUTES']], 'a privacidade da voz não chega ao bot em execução');
    assert.equal(vistas[0].env, bot);
    assert.deepEqual(cfg.recarregarAoVivo(bot), [], 'o mesmo cofre não avisa de novo');
    assert.equal(vistas.length, 1);
    vistas.length = 0;
    cfg.remover('YOUTUBE_INTERVAL_MINUTES', cerebro);
    assert.deepEqual(vistas.map((v) => v.chaves), [['YOUTUBE_INTERVAL_MINUTES']], 'remover também avisa (volta ao .env ou ao padrão)');
    cfg.aplicarPainelConfig({}); // a subida: nada roda ainda, ninguém é avisado
    assert.equal(vistas.length, 1);
  } finally { tirar(); }
});

console.log('Agendador do bot (src/scheduler/scheduler.js)');
await test('trocar o intervalo do YouTube refaz só a tarefa do YouTube; Newswire, semanal e Twitch ligam e desligam sem reiniciar', async () => {
  Object.assign(process.env, { YOUTUBE_INTERVAL_MINUTES: '5', TWITCH_INTERVAL_MINUTES: '2', NEWSWIRE_ENABLED: 'false', GTA_WEEKLY_ENABLED: 'false' });
  const cron = cronFalso();
  const timers = relogioFalso();
  const s = startScheduler({}, { reminders: false, memoryPurge: false, cron, timers });
  try {
    assert.deepEqual(recarga.partesRegistradas().filter((n) => n.startsWith('agendador.')), ['agendador.newswire', 'agendador.semanal', 'agendador.twitch', 'agendador.youtube']);
    assert.deepEqual(cron.ativas(), ['*/2 * * * *', '*/5 * * * *', '0 6 * * *']);
    const twitch = cron.tarefas.find((t) => t.expr === '*/2 * * * *');
    const diario = cron.tarefas.find((t) => t.expr === '0 6 * * *');

    process.env.YOUTUBE_INTERVAL_MINUTES = '15';
    assert.deepEqual(nomes(recarga.avisarMudancas(['YOUTUBE_INTERVAL_MINUTES'])), ['agendador.youtube']);
    assert.deepEqual(cron.ativas(), ['*/15 * * * *', '*/2 * * * *', '0 6 * * *']);
    assert.equal(twitch.parada, false, 'a Twitch não foi mexida');

    const tarefasAntes = cron.ativas().length;
    const timersAntes = timers.ativos();
    process.env.NEWSWIRE_ENABLED = 'true';
    recarga.avisarMudancas(['NEWSWIRE_ENABLED']);
    assert.equal(cron.ativas().length, tarefasAntes + 2, 'a checagem periódica e a semanal do Newswire');
    assert.ok(cron.ativas().includes(minutesToCron(config.newswire.intervalMinutes)) && cron.ativas().includes('0 9-20 * * 3,4'));
    assert.equal(timers.ativos(), timersAntes + 1, 'e a checagem inicial, dois minutos depois');
    process.env.NEWSWIRE_ENABLED = 'false';
    recarga.avisarMudancas(['NEWSWIRE_ENABLED']);
    assert.equal(cron.ativas().length, tarefasAntes);
    assert.equal(timers.ativos(), timersAntes, 'a checagem inicial que não rodou foi cancelada');

    process.env.GTA_WEEKLY_ENABLED = 'true';
    recarga.avisarMudancas(['GTA_WEEKLY_ENABLED']);
    assert.ok(cron.ativas().includes(minutesToCron(config.weekly.intervalMinutes)));
    assert.equal(cron.ativas().length, tarefasAntes + 1);
    process.env.GTA_WEEKLY_ENABLED = 'false';
    recarga.avisarMudancas(['GTA_WEEKLY_ENABLED']);
    assert.equal(cron.ativas().length, tarefasAntes);

    process.env.TWITCH_INTERVAL_MINUTES = '0';
    recarga.avisarMudancas(['TWITCH_INTERVAL_MINUTES']);
    assert.equal(twitch.parada, true, 'intervalo 0 desliga a Twitch');
    assert.deepEqual(cron.ativas(), ['*/15 * * * *', '0 6 * * *']);
    assert.equal(diario.parada, false, 'o reset diário nunca é mexido pela recarga');
  } finally { s.parar(); }
  assert.deepEqual(cron.ativas(), [], 'parar para tudo');
  assert.equal(timers.ativos(), 0);
  assert.deepEqual(recarga.partesRegistradas().filter((n) => n.startsWith('agendador.')), [], 'e tira os registros');
});

console.log('Agenda do dia (cérebro e processo único)');
await test('cérebro: a hora, o fuso e o resumo de saúde refazem só a agenda do dia; a passada dos lembretes e a limpeza das 05:30 UTC ficam', async () => {
  const env = { YUI_MORNING_REPORT: 'true', YUI_MORNING_REPORT_HOUR: '8', YUI_FUSO: 'America/Cuiaba', DATABASE_DIR: process.env.DATABASE_DIR };
  const cron = cronFalso();
  const lem = startCerebroReminders({ channel: { isConnected: () => false, request: async () => ({}) }, logger: mudo, env, store: () => ({ list: () => [] }), tickMs: 3_600_000, schedule: cron.schedule, avisos: null });
  try {
    assert.deepEqual(cron.ativasComFuso(), ['0 8 * * * @ America/Cuiaba', '30 5 * * * @ UTC']);
    const limpeza = cron.tarefas.find((t) => t.expr === '30 5 * * *');
    env.YUI_MORNING_REPORT_HOUR = '9';
    assert.deepEqual(nomes(recarga.avisarMudancas(['YUI_MORNING_REPORT_HOUR'], { env })), ['agenda-do-dia']);
    assert.deepEqual(cron.ativasComFuso(), ['0 9 * * * @ America/Cuiaba', '30 5 * * * @ UTC']);
    env.YUI_FUSO = 'America/Sao_Paulo';
    recarga.avisarMudancas(['YUI_FUSO'], { env });
    assert.deepEqual(cron.ativasComFuso(), ['0 9 * * * @ America/Sao_Paulo', '30 5 * * * @ UTC']);
    Object.assign(env, { YUI_MORNING_REPORT: 'false', YUI_HEALTH_REPORT: 'true' });
    recarga.avisarMudancas(['YUI_MORNING_REPORT', 'YUI_HEALTH_REPORT'], { env });
    assert.deepEqual(cron.ativasComFuso(), ['0 8 * * * @ America/Sao_Paulo', '30 5 * * * @ UTC'], 'sem o resumo da manhã, volta o de saúde');
    env.YUI_HEALTH_REPORT = 'false';
    recarga.avisarMudancas(['YUI_HEALTH_REPORT'], { env });
    assert.deepEqual(cron.ativasComFuso(), ['30 5 * * * @ UTC']);
    assert.equal(limpeza.parada, false);
    assert.equal(lem.status().tickMs, 3_600_000, 'a passada dos lembretes segue a mesma');
  } finally { lem.stop(); }
  assert.deepEqual(cron.ativas(), []);
  assert.ok(!recarga.partesRegistradas().includes('agenda-do-dia'));
});
await test('processo único: a mesma agenda do dia é refeita sem mexer na conferência dos lembretes a cada minuto', async () => {
  const env = { YUI_MORNING_REPORT: 'true', YUI_MORNING_REPORT_HOUR: '7', YUI_FUSO: 'America/Cuiaba', DATABASE_DIR: process.env.DATABASE_DIR };
  const cron = cronFalso();
  const svc = startReminderService({ cron, client: null, logger: mudo, env, avisos: null });
  try {
    assert.deepEqual(cron.ativasComFuso(), ['* * * * * @ null', '0 7 * * * @ America/Cuiaba']);
    const tick = cron.tarefas.find((t) => t.expr === '* * * * *');
    env.YUI_MORNING_REPORT_HOUR = '6';
    assert.deepEqual(nomes(recarga.avisarMudancas(['YUI_MORNING_REPORT_HOUR'], { env })), ['agenda-do-dia']);
    assert.deepEqual(cron.ativasComFuso(), ['* * * * * @ null', '0 6 * * * @ America/Cuiaba']);
    assert.equal(tick.parada, false);
  } finally { svc.parar(); }
  assert.deepEqual(cron.ativas(), []);
  assert.deepEqual([...CHAVES_DA_AGENDA_DO_DIA].sort(), ['YUI_FUSO', 'YUI_HEALTH_REPORT', 'YUI_MORNING_REPORT', 'YUI_MORNING_REPORT_HOUR']);
});

console.log('Atualização do yt-dlp (src/utils/binaries.js)');
await test('a hora é lida a cada conferência; desligar para os temporizadores e ligar de novo volta a atualizar, sem reiniciar', async () => {
  const t = relogioFalso();
  const env = { YTDLP_AUTO_UPDATE: 'true', YTDLP_UPDATE_HOUR: '4' };
  let data = new Date(2026, 11, 12, 3, 0, 0);
  let n = 0;
  const lig = ligarAtualizacaoDoYtdlp({ env, updater: async () => { n += 1; }, now: () => data, ...t });
  try {
    assert.equal(t.ativos(), 2, 'a primeira (meio minuto depois) e a conferência de cada meia hora');
    t.criados[0].fn(); await proximaVolta();
    assert.equal(n, 1);
    data = new Date(2026, 11, 13, 3, 0, 0);
    t.criados[1].fn(); await proximaVolta();
    assert.equal(n, 1, 'antes das 04h não roda');
    env.YTDLP_UPDATE_HOUR = '2';
    t.criados[1].fn(); await proximaVolta();
    assert.equal(n, 2, 'a hora nova vale na próxima conferência');
    env.YTDLP_AUTO_UPDATE = 'false';
    assert.deepEqual(nomes(recarga.avisarMudancas(['YTDLP_AUTO_UPDATE'], { env })), ['yt-dlp']);
    assert.equal(t.ativos(), 0, 'desligada: nenhum temporizador');
    env.YTDLP_AUTO_UPDATE = 'true';
    recarga.avisarMudancas(['YTDLP_AUTO_UPDATE'], { env });
    assert.equal(t.ativos(), 2, 'ligada de novo');
    recarga.avisarMudancas(['YTDLP_AUTO_UPDATE'], { env });
    assert.equal(t.ativos(), 2, 'já ligada: não duplica');
  } finally { lig.stop(); }
  assert.equal(t.ativos(), 0);
  assert.ok(!recarga.partesRegistradas().includes('yt-dlp'));
});

console.log('Voz da call (src/services/tts)');
/** Um gerenciador de saída falso: diz se há fala em curso e conta os descartes. */
function gerenciadorFalso() {
  const m = {
    falando: false, descartes: 0,
    algumaFalaEmCurso: () => m.falando,
    enqueue: () => ({ ok: true, position: 1 }), interrupt: () => true, dispose: () => true,
    disposeAll: () => { m.descartes += 1; return 0; },
    isSpeaking: () => m.falando, overlapsSpeech: () => false, noteHumanSpeaking() {},
    warmup: async () => true, getStatus: () => ({ count: 0, guilds: [] }),
  };
  return m;
}
await test('a troca espera a fala em curso terminar, junta mudanças seguidas numa só e mantém os contadores dos tetos', async () => {
  await tts.shutdownTts();
  tts.esquecerRecargaDaVozParaTeste();
  assert.deepEqual(await tts.recarregarTts(), { religada: false, motivo: 'nunca-ligada' }, 'sem voz ligada não há o que religar');
  const env = { YUI_TTS_MAX_CHARS: '300' };
  const manager = gerenciadorFalso();
  const r0 = await tts.initTts({ deps: { isOpusAvailable: () => true }, overrides: { env, providers: [createFakeProvider({ name: 'fake' })], manager, logger: mudo } });
  try {
    assert.equal(r0.enabled, true, JSON.stringify(r0));
    assert.ok(recarga.partesRegistradas().includes('voz'));
    assert.equal(tts.getTtsStatus().config.maxChars, 300);
    const usos = tts.usosDaVozParaTeste();
    assert.ok(usos && usos.omniroute && usos.azure && usos.edge);

    env.YUI_TTS_MAX_CHARS = '400';
    manager.falando = true;
    const p = tts.recarregarTts({ intervaloMs: 1, esperar: proximaVolta });
    assert.equal(tts.recarregarTts({ intervaloMs: 1, esperar: proximaVolta }), p, 'mudanças seguidas viram uma recarga só');
    for (let i = 0; i < 10; i += 1) await proximaVolta();
    assert.equal(tts.getTtsStatus().config.maxChars, 300, 'falando: a voz antiga continua');
    assert.equal(manager.descartes, 0, 'nada da call foi descartado no meio da fala');
    manager.falando = false;
    assert.deepEqual(await p, { religada: true, enabled: true });
    assert.equal(manager.descartes, 1);
    assert.equal(tts.getTtsStatus().config.maxChars, 400);
    assert.equal(tts.usosDaVozParaTeste(), usos, 'os contadores dos tetos (OmniRoute, Azure, Edge) passaram para a voz nova');

    // pelo registro (o caminho do painel): religa sozinha
    env.YUI_TTS_MAX_CHARS = '500';
    assert.deepEqual(nomes(recarga.avisarMudancas(['YUI_TTS_MAX_CHARS'])), ['voz']);
    await ate(() => tts.getTtsStatus().config?.maxChars === 500, 3000, 'a voz religar pelo aviso');
    assert.equal(manager.descartes, 2, 'a voz anterior foi descartada antes de a nova ligar');

    // desligar pelo painel: a voz desliga; ligar de novo religa
    env.YUI_TTS_ENABLED = 'false';
    assert.deepEqual(await tts.recarregarTts({ intervaloMs: 1, esperar: proximaVolta }), { religada: true, enabled: false, motivo: 'disabled' });
    assert.equal(tts.getTtsStatus().enabled, false);
    env.YUI_TTS_ENABLED = 'true';
    assert.deepEqual(await tts.recarregarTts({ intervaloMs: 1, esperar: proximaVolta }), { religada: true, enabled: true });
    assert.equal(tts.getTtsStatus().config.maxChars, 500);
  } finally {
    await tts.shutdownTts();
    tts.esquecerRecargaDaVozParaTeste();
  }
  assert.ok(!recarga.partesRegistradas().includes('voz'));
});

console.log('Avisos ao dono (src/core/alerts.js)');
await test('YUI_ALERTS_COOLDOWN_MINUTES vale no próximo aviso, sem recriar nada', async () => {
  const env = { YUI_ALERTS_COOLDOWN_MINUTES: '30' };
  let agora = 0;
  const enviados = [];
  const a = createAlerter({ notify: async (_id, texto) => { enviados.push(texto); }, ownerId: '111', env, now: () => agora });
  assert.equal(await a.alert('teste:recarga', 'Primeiro'), true);
  agora = 10 * 60_000;
  assert.equal(await a.alert('teste:recarga', 'Repetido'), false, 'dentro dos 30 min');
  env.YUI_ALERTS_COOLDOWN_MINUTES = '5';
  assert.equal(await a.alert('teste:recarga', 'Agora sai'), true, 'o intervalo novo (5 min) já vale');
  assert.equal(enviados.length, 2);
});

console.log('Alertas por evento (src/cerebro/eventos.js)');
await test('os limites são lidos a cada passada; trocar o alvo da internet zera as falhas contadas do alvo velho', async () => {
  const env = { YUI_ALERTA_DISCO_GB: '5', YUI_ALERTA_RAM_MB: '0', YUI_ALERTA_INTERNET_ALVO: 'alvo-um.exemplo' };
  const pedidos = [];
  const v = eventos.criarVerificador({ env, alertar: (k) => pedidos.push(k), lerDisco: () => 10, lerRam: () => 5000, lerSupervisor: () => null, sondar: async () => false });
  await v.passada();
  await v.passada();
  assert.deepEqual(pedidos, []);
  assert.equal(v.status().internetFalhasSeguidas, 2);
  env.YUI_ALERTA_DISCO_GB = '50';
  env.YUI_ALERTA_INTERNET_ALVO = 'alvo-dois.exemplo';
  await v.passada();
  assert.deepEqual(pedidos, ['evento:disco'], 'o limite novo de disco vale na próxima passada');
  assert.equal(v.status().internetFalhasSeguidas, 1, 'a contagem recomeçou no alvo novo (não avisou "internet fora" com falhas do alvo velho)');
});
await test('ligar, desligar e trocar o intervalo religam só o laço dos alertas por evento', async () => {
  const env = { YUI_ALERTAS_EVENTOS: 'false', YUI_ALERTAS_EVENTOS_MS: '3600000' };
  const deps = { env, logger: mudo, alertar: () => {}, lerDisco: () => 100, lerRam: () => 5000, lerSupervisor: () => null, sondar: async () => true, permitido: () => false };
  const ctl = eventos.eventosComRecarga(deps);
  try {
    assert.equal(ctl.atual(), null, 'desligado: nada roda');
    env.YUI_ALERTAS_EVENTOS = 'true';
    assert.deepEqual(nomes(recarga.avisarMudancas(['YUI_ALERTAS_EVENTOS'], { env })), ['alertas-por-evento']);
    const laco = ctl.atual();
    assert.ok(laco);
    assert.equal(laco.status().tickMs, 3_600_000);
    env.YUI_ALERTAS_EVENTOS_MS = '1800000';
    recarga.avisarMudancas(['YUI_ALERTAS_EVENTOS_MS'], { env });
    assert.equal(ctl.atual(), laco, 'o mesmo laço (o que ele já viu fica)');
    assert.equal(laco.status().tickMs, 1_800_000);
    env.YUI_ALERTAS_EVENTOS = 'false';
    recarga.avisarMudancas(['YUI_ALERTAS_EVENTOS'], { env });
    assert.equal(ctl.atual(), null);
  } finally { ctl.parar(); }
  assert.ok(!recarga.partesRegistradas().includes('alertas-por-evento'));
  assert.deepEqual([...eventos.CHAVES_DO_LACO_DOS_EVENTOS].sort(), ['YUI_ALERTAS_EVENTOS', 'YUI_ALERTAS_EVENTOS_MS']);
});

console.log('Monitores (src/cerebro/monitores)');
await test('YUI_MONITORES_MS troca só o temporizador dos monitores', async () => {
  const env = { YUI_MONITORES: 'true', YUI_MONITORES_MS: '3600000', DATABASE_DIR: process.env.DATABASE_DIR };
  const store = criarStoreDeMonitores({ file: path.join(DIR, 'monitores.json'), env: {} });
  const mons = iniciarMonitores({ channel: { isConnected: () => false, request: async () => ({}) }, logger: mudo, ownerId: '111', env, store, buscar: async () => ({ results: [] }), permitido: () => false, liberada: () => true });
  try {
    assert.equal(mons.status().tickMs, 3_600_000);
    env.YUI_MONITORES_MS = '1800000';
    assert.deepEqual(nomes(recarga.avisarMudancas(['YUI_MONITORES_MS'], { env })), ['monitores']);
    assert.equal(mons.status().tickMs, 1_800_000);
    assert.equal(mons.reagendar(), false, 'o mesmo valor não troca de novo');
  } finally { mons.parar(); }
  assert.ok(!recarga.partesRegistradas().includes('monitores'));
  assert.deepEqual([...CHAVES_DO_LACO_DOS_MONITORES], ['YUI_MONITORES_MS']);
});

console.log('IA: modelos e chaves (src/config, src/gateway)');
await test('os modelos e as chaves do config são lidos na hora; o Gateway de IA é refeito quando um modelo muda', async () => {
  process.env.GROQ_MODEL = 'modelo/um';
  assert.equal(configPadrao.groqModel, 'modelo/um');
  process.env.GROQ_MODEL = 'modelo/dois';
  assert.equal(configPadrao.groqModel, 'modelo/dois', 'getter: sem reiniciar');
  process.env.LOCAL_LLM_MODEL = 'local-um';
  assert.equal(configPadrao.localLlmModel, 'local-um');
  process.env.REQUIRE_TOS = 'false';
  assert.equal(configPadrao.requireTos, false);
  process.env.YOUTUBE_API_KEY = 'yt-teste';
  assert.equal(config.youtube.apiKey, 'yt-teste');
  process.env.YOUTUBE_INTERVAL_MINUTES = '7';
  assert.equal(config.youtube.intervalMinutes, 7);
  config.youtube.intervalMinutes = 9;
  assert.equal(config.youtube.intervalMinutes, 9, 'quem atribui (teste) fixa o valor');

  const env = { GROQ_API_KEY: 'gsk_teste_recarga', GROQ_MODEL: 'groq/modelo-a' };
  resetGateway();
  const temModelo = (m) => getGateway(env).models().some((x) => String(x.id).includes(m));
  assert.ok(temModelo('groq/modelo-a'));
  env.GROQ_MODEL = 'groq/modelo-b';
  assert.ok(!temModelo('groq/modelo-b'), 'sem o aviso, o roteador guardado continua o mesmo');
  assert.ok(nomes(recarga.avisarMudancas(['GROQ_MODEL'], { env })).includes('gateway-ia'));
  assert.ok(temModelo('groq/modelo-b') && !temModelo('groq/modelo-a'), 'refeito com o modelo novo');
  resetGateway();
  assert.deepEqual([...CHAVES_DO_GATEWAY].sort(), ['GEMINI_MODEL', 'GEMINI_MODEL_FALLBACK', 'GROQ_MODEL', 'HF_MODEL', 'NVIDIA_API_KEY', 'YUI_GEMINI_PAGO']);
});

console.log('Twitch (src/handlers/twitchApiHandler.js)');
await test('trocar o segredo da Twitch pede um token novo na próxima checagem', async () => {
  const fetchOriginal = globalThis.fetch;
  const segredos = [];
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).startsWith('https://id.twitch.tv/oauth2/token')) {
      segredos.push(new URLSearchParams(String(init.body)).get('client_secret'));
      return new Response(JSON.stringify({ access_token: `tok-${segredos.length}`, expires_in: 3600 }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    process.env.TWITCH_CLIENT_SECRET = 'segredo-um';
    await getStreamStatus(['alguem']);
    await getStreamStatus(['alguem']);
    assert.deepEqual(segredos, ['segredo-um'], 'o token guardado vale para o mesmo segredo');
    process.env.TWITCH_CLIENT_SECRET = 'segredo-dois';
    await getStreamStatus(['alguem']);
    assert.deepEqual(segredos, ['segredo-um', 'segredo-dois'], 'segredo novo: token novo');
  } finally { globalThis.fetch = fetchOriginal; }
});

console.log('Contexto por horas e fala do app');
await test('ligar YUI_CONTEXT_ENABLED pelo painel abre o contexto na hora; desligado não faz nada', async () => {
  assert.ok(recarga.partesRegistradas().includes('contexto'));
  assert.deepEqual([...contexto.CHAVES_DO_CONTEXTO], ['YUI_CONTEXT_ENABLED']);
  contexto.setContextRemote({ forgetUser: async () => ({ scopes: 0, turns: 0 }), forgetGuild: async () => ({ scopes: 0, turns: 0 }) }); // sem arquivos: só RAM
  try {
    assert.deepEqual(recarga.avisarMudancas(['YUI_CONTEXT_ENABLED'], { env: { YUI_CONTEXT_ENABLED: 'false' } }).find((x) => x.nome === 'contexto'), { nome: 'contexto', chaves: ['YUI_CONTEXT_ENABLED'], ok: true });
    assert.deepEqual(recarga.avisarMudancas(['YUI_CONTEXT_ENABLED'], { env: { YUI_CONTEXT_ENABLED: 'true' } }).find((x) => x.nome === 'contexto'), { nome: 'contexto', chaves: ['YUI_CONTEXT_ENABLED'], ok: true });
    assert.equal(await contexto.initContextStore(), contexto.getContextStore(), 'o contexto ficou pronto');
  } finally { contexto.setContextRemote(null); }
});
await test('a fala do app refaz o provedor quando a voz muda no painel, com o mesmo teto diário', async () => {
  const carregarOriginal = fala.falaDeps.carregar;
  const criados = [];
  fala.falaDeps.carregar = async () => ({
    createOmnirouteProvider: (o) => { criados.push(o); return { synth: async () => ({ pcm: Buffer.alloc(4800), sampleRate: 24000, channels: 1 }) }; },
    encodeWav: () => Buffer.from('wav'),
    getTtsConfig: (env) => ({ omniroute: env.YUI_TTS_OMNIROUTE === 'true', omnirouteVoice: env.YUI_TTS_OMNIROUTE_VOZ }),
  });
  fala.esquecerProvedorDaFala();
  const env = { YUI_TTS_OMNIROUTE: 'true', YUI_TTS_OMNIROUTE_VOZ: 'Leda' };
  try {
    assert.equal((await fala.falarTexto('Oi.', { env })).ok, true);
    assert.equal((await fala.falarTexto('Oi de novo.', { env })).ok, true);
    assert.equal(criados.length, 1, 'o provedor fica guardado');
    env.YUI_TTS_OMNIROUTE_VOZ = 'Kore';
    assert.ok(nomes(recarga.avisarMudancas(['YUI_TTS_OMNIROUTE_VOZ'], { env })).includes('fala-do-app'));
    assert.equal((await fala.falarTexto('Oi.', { env })).ok, true);
    assert.equal(criados.length, 2);
    assert.equal(criados[1].config.omnirouteVoice, 'Kore');
    assert.equal(criados[1].usage, criados[0].usage, 'o mesmo contador do teto diário');
    env.YUI_TTS_OMNIROUTE = 'false';
    recarga.avisarMudancas(['YUI_TTS_OMNIROUTE'], { env });
    assert.deepEqual(await fala.falarTexto('Oi.', { env }), { ok: false, reason: 'desligada' }, 'desligar pelo painel vale no próximo pedido');
    for (const k of fala.CHAVES_DA_FALA_DO_APP) assert.ok(tts.CHAVES_DA_VOZ.includes(k), `${k} é chave da voz`);
  } finally {
    fala.falaDeps.carregar = carregarOriginal;
    fala.esquecerProvedorDaFala();
  }
});

console.log('O catálogo diz a verdade');
// As 58 chaves que deixaram de pedir reinício (12/12/2026; eram 59 com a do AI Horde de texto, aposentado) e a da chave paga do Gemini (30/12/2026). A: já eram lidas a cada uso. B: religadas por uma parte registrada ou lidas a cada uso (conferido acima).
const GRUPO_A = ['BRAVE_API_KEY', 'TAVILY_API_KEY', 'YUI_FACHADA', 'YUI_APRENDIZADO', 'YUI_LACO_DM'];
const LIDAS_A_CADA_USO = ['YTDLP_UPDATE_HOUR', 'YUI_ALERTS_COOLDOWN_MINUTES', 'YUI_ALERTA_DISCO_GB', 'YUI_ALERTA_RAM_MB', 'YUI_ALERTA_RAM_MIN', 'YUI_ALERTA_INTERNET_ALVO',
  'LOCAL_LLM_MODEL', 'YOUTUBE_API_KEY', 'TWITCH_CLIENT_SECRET', 'REQUIRE_TOS'];
const RELIGADAS = [...Object.values(CHAVES_DO_AGENDADOR).flat(), ...CHAVES_DA_AGENDA_DO_DIA, 'YTDLP_AUTO_UPDATE', ...tts.CHAVES_DA_VOZ, ...eventos.CHAVES_DO_LACO_DOS_EVENTOS,
  ...CHAVES_DO_LACO_DOS_MONITORES, ...CHAVES_DO_GATEWAY, ...contexto.CHAVES_DO_CONTEXTO, ...fala.CHAVES_DA_FALA_DO_APP];
// As que continuam pedindo reinício de propósito (a privacidade da voz, uma decisão; as outras mudam quem existe na subida). A rede de casa vale na hora desde o PR 33 (vigia de 15 s).
const PEDEM_REINICIO = ['YUI_VOZ_UNIFICADA', 'YUI_VOZ_GOOGLE', 'YUI_VOZ_PRAZO_S', 'YUI_APP_COMANDOS', 'YUI_PLANOS', 'YUI_PLANOS_AUTO', 'YUI_YOUTUBE_LIVE',
  'YUI_TAREFAS', 'YUI_AUTOMELHORIA', 'YUI_MONITORES'];
await test('toda chave religada por uma parte vale sem reiniciar no catálogo, e as que ainda pedem reinício são só as 10 de propósito', () => {
  const item = (k) => cfg.CATALOGO.find((c) => c.chave === k);
  for (const k of new Set([...GRUPO_A, ...LIDAS_A_CADA_USO, ...RELIGADAS])) {
    assert.ok(item(k), `${k} está no catálogo`);
    assert.equal(item(k).reinicio, false, `${k}: vale sem reiniciar`);
    assert.ok(!/depois de reiniciar/i.test(`${item(k).descricao} ${item(k).detalhe ?? ''}`), `${k}: a descrição não pode mandar reiniciar`);
  }
  assert.equal(new Set([...GRUPO_A, ...LIDAS_A_CADA_USO, ...RELIGADAS]).size, 59);
  assert.deepEqual(cfg.CATALOGO.filter((c) => c.reinicio).map((c) => c.chave).sort(), [...PEDEM_REINICIO].sort());
  for (const k of tts.CHAVES_DA_VOZ) assert.match(`${item(k).descricao} ${item(k).detalhe ?? ''}`, /fala em curso terminar/, `${k}: diz que a troca espera a fala`);
});

for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
fs.rmSync(DIR, { recursive: true, force: true });
isolado.cleanup();
console.log(`\n${ok} ok, ${falhas} falha(s)`);
process.exit(falhas ? 1 : 0);
