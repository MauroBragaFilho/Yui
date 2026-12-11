// CONSERTOS MÉDIOS do bot (revisão de 10/12/2026): cada defeito preso por um teste.
//  1. gravação ATÔMICA dos arquivos de configuração + cópia ".corrompido-<data>" na leitura (utils/jsonSeguro.js, tosHandler, llmHandler);
//  2. apelação de banimento só confirma depois de achar o canal e enviar (e não apaga o botão se falhar);
//  3. termos de uso no máximo uma vez por hora por servidor;
//  4. "roda no meu PC?": compara a geração da placa de vídeo (tabela pequena) e não aprova qualquer GTX/RTX;
//  5. /yui-seguir-twitch não promete aviso com a Twitch desligada;
//  6. valor de câmbio "1,5", "1.500,00", "1500.50";
//  7. imagens: pasta única, varredura das antigas, prazo por provedor.
// (O botão de compressão de vídeo está em test-interaction-limits.js; o atalho da música e a ferramenta sem args, em test-ferramenta-desligada.js.)
// Sem rede, sem Discord, sem os arquivos reais: tudo numa pasta temporária. Execução: npm run test:consertosmedios
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const repoRoot = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-consertos-medios-'));
for (const k of Object.keys(process.env)) if (/^(?:YUI_|AI_|GROQ_|GEMINI_|GOOGLE_)/.test(k)) delete process.env[k];
Object.assign(process.env, {
  DATABASE_DIR: path.join(tmp, 'db'),
  YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'),
  YUI_BANS_FILE: path.join(tmp, 'bans.json'),
  YUI_ACCEPTED_SERVERS_FILE: path.join(tmp, 'accepted_servers.json'),
  YUI_OWNER_ID: '111111111111111111',
  YUI_ALERTS: 'false',
  LOG_LEVEL: 'error',
});
fs.mkdirSync(path.join(tmp, 'db'), { recursive: true });
process.chdir(tmp); // logs/ e secrets/ do que for importado ficam no temporário
globalThis.fetch = async () => { throw new Error('rede bloqueada no teste'); };

const imp = (rel) => import(pathToFileURL(path.join(repoRoot, rel)).href);

let passed = 0;
const failed = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok   ${name}`); } catch (e) { failed.push(name); console.log(`  FALHA ${name}\n        ${e?.stack ?? e}`); }
}
const section = (t) => console.log(`\n${t}`);

// ── 1. arquivos de configuração ──────────────────────────────────────────────────────────────────
section('1. Gravação atômica e cópia do arquivo corrompido');
const { gravarJsonSeguro, lerJsonComCopia, guardarCopiaCorrompida } = await imp('src/utils/jsonSeguro.js');
const arquivos = (dir) => fs.readdirSync(dir);

await test('gravarJsonSeguro: mesmo formato de antes (indentação de 2), sem temporário sobrando, cria a pasta', () => {
  const dir = path.join(tmp, 'a', 'b');
  const f = path.join(dir, 'x.json');
  gravarJsonSeguro(f, { a: 1, b: [1, 2] });
  assert.equal(fs.readFileSync(f, 'utf8'), JSON.stringify({ a: 1, b: [1, 2] }, null, 2));
  assert.deepEqual(arquivos(dir), ['x.json']);
  gravarJsonSeguro(f, []);
  assert.equal(fs.readFileSync(f, 'utf8'), '[]');
});
await test('lerJsonComCopia: ausente devolve vazio sem copiar; válido devolve o conteúdo', () => {
  const f = path.join(tmp, 'l1.json');
  assert.deepEqual(lerJsonComCopia(f, () => ({})), {});
  fs.writeFileSync(f, '{"k":1}');
  assert.deepEqual(lerJsonComCopia(f, () => ({})), { k: 1 });
  assert.deepEqual(arquivos(tmp).filter((n) => n.startsWith('l1.json')), ['l1.json']);
});
await test('lerJsonComCopia: JSON estragado (queda de energia) guarda ".corrompido-<data>" com o texto original e segue com vazio', () => {
  const f = path.join(tmp, 'l2.json');
  fs.writeFileSync(f, '{"servidor": {"a": 1');
  const logs = [];
  const r = lerJsonComCopia(f, () => ({}), { log: (...a) => logs.push(a.join(' ')) });
  assert.deepEqual(r, {});
  const copias = arquivos(tmp).filter((n) => n.startsWith('l2.json.corrompido-'));
  assert.equal(copias.length, 1, copias.join(','));
  assert.equal(fs.readFileSync(path.join(tmp, copias[0]), 'utf8'), '{"servidor": {"a": 1');
  assert.ok(logs.some((l) => l.includes('cópia guardada')), logs.join('|'));
  gravarJsonSeguro(f, {}); // a próxima gravação não apaga a cópia
  assert.equal(arquivos(tmp).filter((n) => n.startsWith('l2.json.corrompido-')).length, 1);
});
await test('guardarCopiaCorrompida: arquivo que não existe devolve null (nunca lança)', () => {
  assert.equal(guardarCopiaCorrompida(path.join(tmp, 'nao-existe.json')), null);
});

await test('tosHandler: o aceite grava de forma atômica e o arquivo estragado na subida vira cópia', async () => {
  fs.writeFileSync(process.env.YUI_ACCEPTED_SERVERS_FILE, '[{"guildId":"g1","guildName":"A"');
  const tos = await imp('src/handlers/tosHandler.js');
  assert.ok(arquivos(tmp).some((n) => n.startsWith('accepted_servers.json.corrompido-')), arquivos(tmp).join(','));
  // remove (grava) com a lista vazia: não deve falhar e não deixa temporário
  tos.removeAcceptedServer('g-inexistente');
  assert.ok(!arquivos(tmp).some((n) => n.endsWith('.tmp')));
});
await test('tosHandler: fonte usa o gravador atômico nas duas gravações (nenhum writeFileSync do arquivo de termos)', () => {
  const src = fs.readFileSync(path.join(repoRoot, 'src/handlers/tosHandler.js'), 'utf8');
  assert.ok(!/writeFileSync\(TERMS_FILE/.test(src));
  assert.equal((src.match(/gravarJsonSeguro\(TERMS_FILE/g) || []).length, 2);
});
await test('llmHandler: as quatro gravações de configuração usam o gravador atômico e a leitura guarda a cópia', () => {
  const src = fs.readFileSync(path.join(repoRoot, 'src/handlers/llmHandler.js'), 'utf8');
  for (const v of ['serverToolsPath', 'channelSettingsPath', 'serverPromptsPath', 'serverSettingsPath']) {
    assert.ok(!new RegExp(`writeFileSync\\(${v}`).test(src), `${v} ainda grava direto`);
    assert.ok(new RegExp(`gravarJsonSeguro\\(${v}`).test(src), `${v} sem gravador atômico`);
    assert.ok(new RegExp(`lerJsonComCopia\\(${v}`).test(src), `${v} sem cópia na leitura`);
  }
});
await test('llmHandler de verdade: server_settings e channel_settings corrompidos viram cópia; a gravação seguinte não perde a cópia nem deixa temporário', async () => {
  const dir = path.join(tmp, 'cfg');
  fs.mkdirSync(dir, { recursive: true });
  process.env.YUI_SERVER_SETTINGS_FILE = path.join(dir, 'server_settings.json');
  process.env.YUI_CHANNEL_SETTINGS_FILE = path.join(dir, 'channel_settings.json');
  process.env.YUI_SERVER_TOOLS_FILE = path.join(dir, 'server_tools.json');
  fs.writeFileSync(process.env.YUI_SERVER_SETTINGS_FILE, '{"g1": {"updateChannelId": "9');
  fs.writeFileSync(process.env.YUI_CHANNEL_SETTINGS_FILE, '');
  const realLog = console.error; console.error = () => {};
  let llm;
  try { llm = await imp('src/handlers/llmHandler.js'); } finally { console.error = realLog; }
  assert.equal(llm.setServerUpdateChannel('g2', 'c2'), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(process.env.YUI_SERVER_SETTINGS_FILE, 'utf8')), { g2: { updateChannelId: 'c2' } });
  const nomes = arquivos(dir);
  assert.ok(nomes.some((n) => n.startsWith('server_settings.json.corrompido-')), nomes.join(','));
  assert.ok(nomes.some((n) => n.startsWith('channel_settings.json.corrompido-')), nomes.join(','));
  assert.ok(!nomes.some((n) => n.endsWith('.tmp')), nomes.join(','));
  assert.equal(llm.setServerToolEnabled('g2', 'search_web', false), true);
  assert.ok(JSON.parse(fs.readFileSync(process.env.YUI_SERVER_TOOLS_FILE, 'utf8')).g2);
});

// ── 2. apelação de banimento ─────────────────────────────────────────────────────────────────────
section('2. Apelação de banimento');
const { handleBanInteraction } = await imp('src/handlers/banHandler.js');
const config = (await imp('src/config.js')).default;
function appealInteraction() {
  const ev = [];
  const it = {
    ev,
    isButton: () => true,
    customId: 'appeal_ban_user_123456789012345678',
    user: { id: '123456789012345678', tag: 'ana#0001' },
    deferred: false, replied: false,
    message: { delete: async () => { ev.push(['delete']); } },
    async deferReply(p) { it.deferred = true; ev.push(['defer', p]); },
    async editReply(p) { ev.push(['edit', p]); },
    async reply(p) { it.replied = true; ev.push(['reply', p]); },
  };
  return it;
}
const textos = (it) => it.ev.filter((e) => e[0] === 'edit' || e[0] === 'reply').map((e) => e[1].content);
const CANAL = '222222222222222222';
config.appealChannelId = CANAL;

await test('sem o canal (cache e busca falham): diz que NÃO conseguiu, não apaga a mensagem do botão', async () => {
  const it = appealInteraction();
  await handleBanInteraction(it, { channels: { cache: new Map(), fetch: async () => { throw new Error('Unknown Channel'); } } });
  assert.ok(!it.ev.some((e) => e[0] === 'delete'), 'a mensagem com o botão foi apagada');
  const t = textos(it).join(' ');
  assert.ok(/Não consegui enviar/.test(t) && !/enviada com sucesso/.test(t), t);
});
await test('canal fora do cache: busca com channels.fetch, envia e só então apaga e confirma', async () => {
  const it = appealInteraction();
  const enviados = [];
  const canal = { send: async (p) => { enviados.push(p); it.ev.push(['send']); } };
  await handleBanInteraction(it, { channels: { cache: new Map(), fetch: async (id) => (id === CANAL ? canal : null) } });
  assert.equal(enviados.length, 1);
  const ordem = it.ev.map((e) => e[0]);
  assert.ok(ordem.indexOf('send') < ordem.indexOf('delete'), ordem.join(','));
  assert.ok(/enviada com sucesso/.test(textos(it).join(' ')));
});
await test('canal achado mas o envio falha: não confirma e não apaga', async () => {
  const it = appealInteraction();
  const canal = { send: async () => { throw new Error('Missing Permissions'); } };
  const realErr = console.error; console.error = () => {};
  try { await handleBanInteraction(it, { channels: { cache: new Map([[CANAL, canal]]), fetch: async () => null } }); } finally { console.error = realErr; }
  assert.ok(!it.ev.some((e) => e[0] === 'delete'));
  assert.ok(/Não consegui enviar/.test(textos(it).join(' ')));
});
await test('canal de apelações não configurado: diz a verdade e mantém o botão', async () => {
  config.appealChannelId = '';
  const it = appealInteraction();
  await handleBanInteraction(it, { channels: { cache: new Map(), fetch: async () => { throw new Error('não deveria buscar'); } } });
  assert.ok(!it.ev.some((e) => e[0] === 'delete'));
  assert.ok(/Não consegui enviar/.test(textos(it).join(' ')));
  config.appealChannelId = CANAL;
});

// ── 3. termos de uso ─────────────────────────────────────────────────────────────────────────────
section('3. Termos de uso: no máximo uma vez por hora por servidor');
const { enviarTermosLimitado, limparLimiteDosTermos, INTERVALO_TERMOS_MS } = await imp('src/utils/limiteTermos.js');
await test('envia uma vez; dentro da hora ignora em silêncio; passada a hora envia de novo; servidores são independentes', async () => {
  limparLimiteDosTermos();
  let agora = 1_000_000;
  const relogio = () => agora;
  const enviadas = [];
  const enviar = async (m) => { enviadas.push(m.guildId); return true; };
  assert.equal(await enviarTermosLimitado({ guildId: 'g1' }, enviar, { agora: relogio }), true);
  agora += 5 * 60 * 1000;
  assert.equal(await enviarTermosLimitado({ guildId: 'g1' }, enviar, { agora: relogio }), false);
  assert.equal(await enviarTermosLimitado({ guildId: 'g2' }, enviar, { agora: relogio }), true);
  agora += INTERVALO_TERMOS_MS;
  assert.equal(await enviarTermosLimitado({ guildId: 'g1' }, enviar, { agora: relogio }), true);
  assert.deepEqual(enviadas, ['g1', 'g2', 'g1']);
});
await test('o horário só é guardado depois do envio dar certo (falha: a próxima menção tenta de novo)', async () => {
  limparLimiteDosTermos();
  let n = 0;
  const falha = async () => { n++; return false; };
  assert.equal(await enviarTermosLimitado({ guildId: 'g3' }, falha), false);
  assert.equal(await enviarTermosLimitado({ guildId: 'g3' }, falha), false);
  assert.equal(n, 2);
  assert.equal(await enviarTermosLimitado({ guildId: 'g3' }, async () => true), true);
});
await test('duas menções ao mesmo tempo mandam só um envio', async () => {
  limparLimiteDosTermos();
  let n = 0;
  const lento = async () => { n++; await new Promise((r) => setTimeout(r, 20)); return true; };
  const rs = await Promise.all([enviarTermosLimitado({ guildId: 'g4' }, lento), enviarTermosLimitado({ guildId: 'g4' }, lento)]);
  assert.equal(n, 1);
  assert.deepEqual(rs.sort(), [false, true]);
});
await test('sendTermsOfService devolve true só quando a mensagem saiu; sem servidor ou com erro devolve false', async () => {
  const { sendTermsOfService } = await imp('src/handlers/tosHandler.js');
  const realErr = console.error; console.error = () => {};
  try {
    assert.equal(await sendTermsOfService({ guildId: null }), false);
    const ok = { guildId: 'g', guild: { id: 'g', joinedTimestamp: Date.now() }, reply: async () => ({}) };
    assert.equal(await sendTermsOfService(ok), true);
    const ruim = { guildId: 'g', guild: { id: 'g', joinedTimestamp: Date.now() }, reply: async () => { throw new Error('x'); } };
    assert.equal(await sendTermsOfService(ruim), false);
  } finally { console.error = realErr; }
});
await test('messageCreate usa o limitador no envio dos termos', () => {
  const src = fs.readFileSync(path.join(repoRoot, 'src/events/messageCreate.js'), 'utf8');
  assert.ok(/enviarTermosLimitado\(message, sendTermsOfService\)/.test(src));
  assert.ok(!/await sendTermsOfService\(message\)/.test(src));
});

// ── 4. "roda no meu PC?" ─────────────────────────────────────────────────────────────────────────
section('4. Placa de vídeo no "roda no meu PC?"');
const { extrairPlacas, compararPlacas } = await imp('src/utils/gpuRanking.js');
const { compareSpecs } = await imp('src/handlers/gameInfoHandler.js');
const req = (graphics, memory = '8 GB RAM') => ({ minimum: { graphics, memory }, recommended: {} });

await test('extrai família e número de "GTX 1650", "RTX 3060", "RX 580", "Radeon RX 6600", com sufixo', () => {
  assert.deepEqual(extrairPlacas('GeForce GTX 1650').map((p) => p.chave), ['nv gtx 1650']);
  assert.deepEqual(extrairPlacas('NVIDIA RTX 3060 Ti').map((p) => p.chave), ['nv rtx 3060 ti']);
  assert.deepEqual(extrairPlacas('AMD RX 580 8GB').map((p) => p.chave), ['amd rx 580']);
  assert.deepEqual(extrairPlacas('Radeon RX 6600 XT').map((p) => p.chave), ['amd rx 6600 xt']);
  assert.deepEqual(extrairPlacas('NVIDIA GTX 1060 / AMD RX 580').map((p) => p.marca), ['nv', 'amd']);
  assert.deepEqual(extrairPlacas('Intel UHD 620'), []);
});
await test('GTX 1650 NÃO atende "GTX 1060 / RX 580" (antes qualquer GTX/RTX passava); GTX 1060 e RX 580 atendem', () => {
  assert.equal(compararPlacas('GTX 1650', 'NVIDIA GTX 1060 / AMD RX 580').resultado, 'abaixo');
  assert.equal(compararPlacas('GTX 1060 6GB', 'NVIDIA GTX 1060 / AMD RX 580').resultado, 'acima');
  assert.equal(compararPlacas('RX 580', 'NVIDIA GTX 1060 / AMD RX 580').resultado, 'acima');
});
await test('marca igual: basta UMA das placas da marca; marca diferente: vale a menor entre todas', () => {
  assert.equal(compararPlacas('RTX 3050', 'GTX 1070 or RTX 2060').resultado, 'abaixo'); // 125 < 135 (menor da marca)
  assert.equal(compararPlacas('GTX 1070', 'GTX 1070 / GTX 960').resultado, 'acima');
  assert.equal(compararPlacas('GTX 970', 'AMD RX 580 / AMD RX 570').resultado, 'abaixo'); // marca outra: menor = RX 570 (90); 970 = 85
  assert.equal(compararPlacas('GTX 980', 'AMD RX 580 / AMD RX 570').resultado, 'acima');
  assert.equal(compararPlacas('Radeon RX 6600', 'NVIDIA GeForce GTX 1060').resultado, 'acima');
});
await test('placa desconhecida (do usuário ou do requisito) = "não consegui comparar", nem atende nem problema', () => {
  for (const [u, r] of [['Intel UHD Graphics 620', 'GTX 960'], ['GTX 1650', 'DirectX 11 compatible'], ['GTX 1650 Ti', 'GTX 960'], ['RTX 9999', 'GTX 960']]) {
    const c = compararPlacas(u, r);
    assert.equal(c.resultado, 'desconhecido', `${u} x ${r}`);
    assert.ok(/não consegui comparar/.test(c.detalhe));
  }
  const s = compareSpecs({ gpu: 'Intel UHD Graphics 620', ram: '16 GB' }, req('NVIDIA GTX 960'));
  assert.deepEqual(s.issues, []);
  assert.ok(!s.strengths.some((t) => /GPU/.test(t)), 'não pode contar como "parece atender"');
  assert.ok(s.unverified.some((t) => /não consegui comparar/.test(t)));
  assert.equal(s.verdict, 'unknown', 'sem comparar a placa não se afirma que roda');
});
await test('compareSpecs: GTX 1650 contra GTX 1060 vira problema; RTX 3060 contra GTX 970 atende', () => {
  const a = compareSpecs({ gpu: 'GTX 1650', ram: '16 GB' }, req('NVIDIA GTX 1060 / AMD RX 580'));
  assert.ok(a.issues.some((t) => /GPU/.test(t)));
  assert.equal(a.verdict, 'struggling');
  const b = compareSpecs({ gpu: 'RTX 3060', ram: '16 GB' }, req('GTX 970'));
  assert.deepEqual(b.issues, []);
  assert.ok(b.strengths.some((t) => /GPU/.test(t)));
  assert.equal(b.verdict, 'minimum');
});
await test('notebook (Laptop/Mobile/Max-Q) é comparado igual, com aviso', () => {
  const c = compararPlacas('GeForce RTX 3050 Laptop GPU', 'GTX 1060');
  assert.equal(c.resultado, 'acima');
  assert.ok(c.aviso.length === 1 && /notebook/.test(c.aviso[0]));
  const s = compareSpecs({ gpu: 'RTX 3060 Max-Q', ram: '16 GB' }, req('GTX 970'));
  assert.ok(s.notes.length === 1);
  assert.equal(compararPlacas('RTX 3060', 'GTX 970').aviso.length, 0);
});
await test('tabela cobre as placas pedidas (nenhuma comum cai em "desconhecido")', () => {
  const lista = ['GT 1030', 'GTX 750', 'GTX 960', 'GTX 970', 'GTX 980', 'GTX 1050', 'GTX 1050 Ti', 'GTX 1060', 'GTX 1070', 'GTX 1080', 'GTX 1650', 'GTX 1660',
    'RTX 2060', 'RTX 2070', 'RTX 2080', 'RTX 3050', 'RTX 3060', 'RTX 3070', 'RTX 3080', 'RTX 3090', 'RTX 4050', 'RTX 4060', 'RTX 4070', 'RTX 4080', 'RTX 4090',
    'RTX 5060', 'RTX 5070', 'RTX 5080', 'RTX 5090', 'RX 460', 'RX 470', 'RX 480', 'RX 550', 'RX 560', 'RX 570', 'RX 580', 'RX 590', 'RX 5500', 'RX 5600', 'RX 5700',
    'RX 6400', 'RX 6500', 'RX 6600', 'RX 6700', 'RX 6800', 'RX 6900', 'RX 7600', 'RX 7700', 'RX 7800', 'RX 7900'];
  const faltando = lista.filter((g) => {
    const p = extrairPlacas(g)[0];
    // RX 5500/5600/6500/6900/7700/7800/7900 existem na tabela com sufixo (XT): "RX 5600" sozinho também precisa dar nota
    return compararPlacas(g, 'GTX 750').resultado === 'desconhecido' && !!p;
  });
  assert.deepEqual(faltando, []);
});
await test('requisito de jogo antigo (GTX 660, HD 7870, R9 280X) também é comparado', () => {
  assert.equal(compararPlacas('RTX 3060', 'NVIDIA GeForce GTX 660 2GB / AMD Radeon HD 7870').resultado, 'acima');
  assert.equal(compararPlacas('GTX 1650', 'GTX 780 / R9 290X').resultado, 'acima');
  assert.equal(compararPlacas('GT 1030', 'GTX 660').resultado, 'abaixo');
  assert.equal(compararPlacas('RX 580', 'AMD Radeon R9 280X').resultado, 'acima');
  assert.equal(compararPlacas('RTX 3060', 'Full HD 1080, placa com 2 GB').resultado, 'desconhecido');
});

// ── 5. /yui-seguir-twitch ────────────────────────────────────────────────────────────────────────
section('5. /yui-seguir-twitch com a Twitch desligada');
const seg = await imp('src/discord/commands/seguirTwitch.js');
await test('Twitch ligada: promete o aviso; desligada: diz que os avisos estão desligados e que valem quando ligados', () => {
  const base = { twitchUser: { displayName: 'Alan', login: 'alan' }, discordChannel: '#live' };
  const on = seg.textoSeguindo({ ...base, twitchLigada: true });
  assert.ok(/Você será avisado quando ele\(a\) entrar ao vivo/.test(on) && !/desligados/.test(on));
  const off = seg.textoSeguindo({ ...base, twitchLigada: false });
  assert.ok(/desligados/.test(off) && /quando forem ligados/.test(off) && !/Você será avisado/.test(off), off);
  assert.ok(off.includes('Alan') && off.includes('#live'));
  const comCargo = seg.textoSeguindo({ ...base, mentionRole: { id: '5' }, twitchLigada: true });
  assert.ok(/<@&5>\n/.test(comCargo), 'a linha do cargo termina com quebra de linha');
});
await test('a leitura é a do scheduler: TWITCH_INTERVAL_MINUTES > 0', () => {
  const antes = config.twitch.intervalMinutes;
  try {
    config.twitch.intervalMinutes = 0;
    assert.equal(seg.twitchMonitoramentoLigado(), false);
    config.twitch.intervalMinutes = 2;
    assert.equal(seg.twitchMonitoramentoLigado(), true);
  } finally { config.twitch.intervalMinutes = antes; }
  const sched = fs.readFileSync(path.join(repoRoot, 'src/scheduler/scheduler.js'), 'utf8');
  assert.ok(/config\.twitch\.intervalMinutes > 0/.test(sched));
});

// ── 6. valor da moeda ────────────────────────────────────────────────────────────────────────────
section('6. Valor do câmbio');
const { parseAmount, convertCurrency } = await imp('src/handlers/currencyHandler.js');
await test('parseAmount: "1,5", "1.500,00", "1500.50", milhar e símbolos', () => {
  const casos = [['1,5', 1.5], ['1.500,00', 1500], ['1500.50', 1500.5], ['1.500', 1500], ['R$ 2.000', 2000], ['1,000,000', 1000000], ['0,75', 0.75], ['10', 10], [1.5, 1.5], ['1.5', 1.5], ['2.500.000,75', 2500000.75], ['0.500', 0.5], ['0,500', 0.5], ['1,500', 1500], ['12,50', 12.5]];
  for (const [entrada, esperado] of casos) assert.equal(parseAmount(entrada), esperado, String(entrada));
  for (const ruim of ['abc', '', null, undefined, 0, -3, '-3', NaN]) assert.equal(parseAmount(ruim), null, String(ruim));
});
await test('convertCurrency: "1,5" vale 1,5 (não 1) e valor ilegível segue valendo 1', async () => {
  const hoje = new Date();
  const dia = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-${String(hoje.getDate()).padStart(2, '0')}`;
  const cache = path.join(repoRoot, 'src/data/currency_cache.json');
  const existia = fs.existsSync(cache);
  const original = existia ? fs.readFileSync(cache) : null;
  try {
    fs.mkdirSync(path.dirname(cache), { recursive: true });
    fs.writeFileSync(cache, JSON.stringify({ date: dia, rates: { BRL: 1, USD: 5 }, dynamicRates: {} }));
    const a = await convertCurrency('1,5', 'USD', 'BRL');
    assert.equal(a.amount, 1.5);
    assert.equal(a.result, 7.5);
    const b = await convertCurrency('abc', 'USD', 'BRL');
    assert.equal(b.amount, 1);
    const c = await convertCurrency('1.500,00', 'usd', 'brl');
    assert.equal(c.result, 7500);
  } finally {
    if (existia) fs.writeFileSync(cache, original); else fs.rmSync(cache, { force: true });
  }
});

// ── 7. imagens ───────────────────────────────────────────────────────────────────────────────────
section('7. Geração de imagem: pasta única, varredura e prazo');
const img = await imp('src/handlers/imageHandler.js');
await test('tempImagePath: pasta única src/data/temp_images e semente do provedor sem caracteres de caminho', () => {
  const p = img.tempImagePath('../../x/..\\y', 'png');
  assert.equal(path.dirname(p), path.join(repoRoot, 'src/data/temp_images'));
  assert.ok(/image_\d+_[\w-]+\.png$/.test(path.basename(p)), p);
  try { fs.rmdirSync(path.join(repoRoot, 'src/data/temp_images')); } catch { /* tem imagens ou não existe: deixa */ }
});
await test('limparImagensTemporarias: apaga só image_* com mais de 1 hora (nas duas pastas) e deixa o resto', () => {
  const d1 = path.join(tmp, 'ti1');
  const d2 = path.join(tmp, 'ti2');
  fs.mkdirSync(d1); fs.mkdirSync(d2);
  const agora = Date.now();
  const mk = (dir, nome, idadeMs) => { const f = path.join(dir, nome); fs.writeFileSync(f, 'x'); const t = new Date(agora - idadeMs); fs.utimesSync(f, t, t); return f; };
  const velho1 = mk(d1, 'image_1_a.png', 2 * 3600e3);
  const velho2 = mk(d2, 'image_2_b.webp', 3 * 3600e3);
  const novo = mk(d1, 'image_3_c.png', 60e3);
  const outro = mk(d1, 'notas.txt', 5 * 3600e3);
  assert.equal(img.limparImagensTemporarias({ dirs: [d1, d2, path.join(tmp, 'nao-existe')], agora }), 2);
  assert.ok(!fs.existsSync(velho1) && !fs.existsSync(velho2));
  assert.ok(fs.existsSync(novo) && fs.existsSync(outro));
});
await test('comPrazo: passa o resultado, repassa o erro e estoura com "Prazo esgotado" avisando o AbortSignal', async () => {
  assert.equal(await img.comPrazo('X', async () => 7, 50), 7);
  await assert.rejects(img.comPrazo('X', async () => { throw new Error('falhou'); }, 50), /falhou/);
  let sinal;
  await assert.rejects(img.comPrazo('Gradio', (s) => { sinal = s; return new Promise(() => {}); }, 30), /Prazo esgotado: Gradio/);
  assert.equal(sinal.aborted, true);
});
await test('imageHandler: nenhum provedor grava fora da pasta única e o Stable Horde não espera mais que os 120 s da mensagem', () => {
  const src = fs.readFileSync(path.join(repoRoot, 'src/handlers/imageHandler.js'), 'utf8');
  assert.ok(!/path\.join\(__dirname, 'temp_images'\)/.test(src.replace(/const LEGACY_TEMP_IMAGES_DIR[^\n]*/, '')));
  assert.ok(/attempt < 24/.test(src));
  assert.ok(/return comPrazo\('Gradio'/.test(src));
});

console.log(`\n${passed} teste(s) ok, ${failed.length} falha(s).`);
if (failed.length) { console.log(`Falharam: ${failed.join(' | ')}`); process.exitCode = 1; }
setTimeout(() => process.exit(process.exitCode ?? 0), 100).unref?.();
