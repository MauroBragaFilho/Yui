// WhatsApp, etapa 2: as PONTES do programa separado (zap) com o supervisor, o canal e o cérebro. Com a chave desligada tudo fica igual a hoje;
// ligada, o programa sobe com o ambiente fechado, é um papel restrito no canal e não derruba ninguém. Supervisor com processos falsos, canal de
// verdade no próprio processo (loopback), pasta temporária. Sem rede externa e sem abrir programa nenhum.
// Execução: npm run test:whatsapppontes   (node tests/test-whatsapp-pontes.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { pathToFileURL } from 'node:url';
import { WebSocket } from 'ws';

process.env.NODE_ENV = 'test';
const repoRoot = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-whatsapp-pontes-'));
process.chdir(tmp); // o logger grava em ./logs: nunca no projeto

const imp = (rel) => import(pathToFileURL(path.join(repoRoot, rel)).href);
const { createSupervisor, especificacoes, zapLigado, ambienteDoZap } = await imp('src/operacao/supervisor.js');
const { CHANNEL_ROLES, PAPEL_DO_ZAP, PAPEIS_RESTRITOS, ChannelError } = await imp('src/core/channel/protocol.js');
const { startChannelServer } = await imp('src/core/channel/server.js');
const { connectChannel } = await imp('src/core/channel/client.js');
const { peloZap } = await imp('src/core/whatsapp/adaptadorDoZap.js');

let passed = 0;
const failures = [];
const test = async (nome, fn) => {
  try { await fn(); passed += 1; console.log(`  ok   ${nome}`); } catch (err) {
    failures.push(nome); console.log(`  FALHA ${nome}\n        ${String(err?.stack ?? err).split('\n').slice(0, 8).join('\n        ')}`);
  }
};
const section = (t) => console.log(`\n${t}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function esperar(check, ms, oque) {
  const ate = Date.now() + ms;
  while (Date.now() < ate) { if (await check()) return; await sleep(10); }
  assert.ok(await check(), `tempo esgotado esperando: ${oque}`);
}
const ler = (rel) => fs.readFileSync(path.join(repoRoot, rel), 'utf8').replace(/\r\n/g, '\n');
const quieto = { debug() {}, info() {}, warn() {}, error() {} };
const fechar = [];

// ══ Chave e ambiente ═══════════════════════════════════════════════════════════════════════════
section('Chave desligada: igual a hoje');
/** Os dois itens de sempre, escritos à mão: é contra isto que a chave off é comparada. */
const deHoje = (env) => [
  { papel: 'cerebro', script: 'src/cerebro.js', ipc: true, env: { ...env }, bancos: [] },
  { papel: 'bot', script: 'src/index.js', ipc: true, env: { ...env, YUI_CEREBRO_EXTERNO: 'true' }, bancos: [], depende: 'cerebro' },
];
const DESLIGADOS = [{}, { YUI_WHATSAPP: 'off' }, { YUI_WHATSAPP: 'sim' }, { YUI_WHATSAPP: '' }, { YUI_WHATSAPP: 'ativo', YUI_EDICAO: 'pessoal' }, { YUI_WHATSAPP: 'leitura', YUI_EDICAO: ' Pessoal ' }];

await test('ausente, off, valor estranho e edição pessoal: especificacoes("dois") é a de hoje, com dois itens', () => {
  for (const env of DESLIGADOS) {
    assert.equal(zapLigado(env), false, JSON.stringify(env));
    assert.deepEqual(especificacoes('dois', { env }), deHoje(env), JSON.stringify(env));
  }
});

await test('chave ligada: um terceiro item, acessório, mudo, com memória limitada e prazo de parada próprio; os dois de sempre não mudam', () => {
  for (const nivel of ['leitura', ' Ativo ']) {
    const env = { YUI_WHATSAPP: nivel, DISCORD_TOKEN: 'inventado' };
    assert.equal(zapLigado(env), true);
    const [c, b, z, ...resto] = especificacoes('dois', { env });
    assert.deepEqual([c, b], deHoje(env));
    assert.equal(resto.length, 0);
    assert.deepEqual(z, {
      papel: 'zap', script: 'src/core/whatsapp/zap/index.js', args: ['--max-old-space-size=512'], ipc: true, env: { YUI_WHATSAPP: nivel }, bancos: [],
      depende: 'cerebro', acessorio: true, mudo: true, paradaMs: 8_000,
    });
  }
  assert.deepEqual(especificacoes('unico', { env: { YUI_WHATSAPP: 'ativo' } }).map((s) => s.papel), ['yui']);
});

await test('ambienteDoZap: lista fechada (nenhum segredo nem NODE_OPTIONS fora de teste) e o sistema vale em qualquer caixa', () => {
  const segredos = {
    DISCORD_TOKEN: 'x', OPENAI_API_KEY: 'x', GEMINI_API_KEY: 'x', GROQ_API_KEY: 'x', YUI_API_TOKENS: 'x=1', YUI_BACKUP_KEY: 'x', YUI_OWNER_ID: '1', GOOGLE_CLIENT_SECRET: 'x',
    DATABASE_DIR: 'x', NODE_OPTIONS: '--inspect', YUI_TESTE_IA_FALSA: 'true', YUI_DB_OWNER_ROLE: 'bot', PSModulePath: 'x',
  };
  const sistema = { Path: 'p', SYSTEMROOT: 'r', windir: 'w', ComSpec: 'c', temp: 't', UserProfile: 'u', APPDATA: 'a', LocalAppData: 'l', USERNAME: 'n', OS: 'o', TZ: 'z', PathExt: 'e', ProgramFiles: 'pf', ProgramW6432: 'pw' };
  const daYui = { YUI_WHATSAPP: 'ativo', YUI_WHATSAPP_AUDIO: 'local', YUI_WHISPER_PASTA: 'w', FFMPEG_PATH: 'f', YUI_EDICAO: '', YUI_CHANNEL_SECRET_FILE: 's', YUI_DB_OWNER_HEARTBEAT_MS: '1', YUI_DB_OWNER_STALE_MS: '2' };
  assert.deepEqual(ambienteDoZap({ ...segredos, ...sistema, ...daYui, NODE_ENV: 'production' }), { ...sistema, ...daYui, NODE_ENV: 'production' });
  assert.deepEqual(ambienteDoZap({ ...segredos, ...sistema }), sistema, 'sem NODE_ENV também não passa');
  assert.deepEqual(ambienteDoZap({ ...segredos, NODE_ENV: 'test' }), { NODE_ENV: 'test', NODE_OPTIONS: '--inspect', YUI_TESTE_IA_FALSA: 'true' }, 'só em teste');
});

await test('o supervisor de entrada abre o zap com os args dele e mudo, antes de qualquer YUI_SUPERVISOR_SAIDA', () => {
  const s = ler('src/supervisor.js');
  assert.match(s, /spawn\(process\.execPath, \[\.\.\.\(spec\.args \?\? \[\]\), spec\.script\]/);
  assert.match(s, /else if \(spec\.mudo\) stdio = \['ignore', 'ignore', 'ignore', 'ipc'\];\n\s*else if \(saida === 'herdar'\)/);
});

await test('cérebro: com a chave ligada o canal aceita o zap e o serviço fala por ele; desligada, a limpeza só com a pasta no disco', () => {
  const c = ler('src/cerebro.js');
  assert.match(c, /\.\.\.\(zapLigado\(process\.env\) \? \{ roles: \[\.\.\.CHANNEL_ROLES, PAPEL_DO_ZAP\] \} : \{\}\),/);
  assert.match(c, /await import\('\.\/core\/whatsapp\/adaptadorDoZap\.js'\)[\s\S]*adaptador: peloZap\(\{ canal: channel \}\)/);
  assert.match(c, /if \(!zapLigado\(process\.env\) && fs\.existsSync\(pasta\)\) \(await import\('\.\/core\/whatsapp\/limpeza\.js'\)\)\.iniciarLimpezaDaGuarda\(\{ pasta \}\)/);
  assert.doesNotMatch(c, /^import .*core\/whatsapp/m, 'de fora da pasta, só import dinâmico');
  assert.match(ler('src/cerebro/eventos.js'), /zap: 'o programa do WhatsApp'/);
});

// ══ Canal ══════════════════════════════════════════════════════════════════════════════════════
section('Canal: papel restrito');
let n = 0;
async function canal(opcoes = {}) {
  const secretFile = path.join(tmp, `canal${++n}.json`);
  const s = await startChannelServer({ port: 0, secretFile, logger: quieto, restrictFile: () => {}, ...opcoes });
  fechar.push(() => s.close());
  return s;
}
async function cliente(s, role) {
  const c = connectChannel({ role, secretFile: s.secretFile, logger: quieto, minBackoffMs: 20, maxBackoffMs: 100 });
  fechar.unshift(() => c.close());
  await c.ready(5_000);
  return c;
}
const codigo = (p) => p.then(() => null, (e) => e.code);

await test('com a chave off o canal de sempre recusa o papel zap (4003); CHANNEL_ROLES não mudou', async () => {
  assert.deepEqual([...CHANNEL_ROLES], ['bot', 'app', 'pc', 'youtube']);
  assert.ok(PAPEIS_RESTRITOS.has(PAPEL_DO_ZAP) && !PAPEIS_RESTRITOS.has('bot'));
  const s = await canal();
  const { secret } = JSON.parse(fs.readFileSync(s.secretFile, 'utf8'));
  const code = await new Promise((resolve) => {
    const ws = new WebSocket(s.url);
    ws.on('open', () => ws.send(JSON.stringify({ type: 'connect', role: 'zap', version: 1, capabilities: [], secret })));
    ws.on('close', resolve);
    ws.on('error', () => {});
  });
  assert.equal(code, 4003);
  assert.equal(s.isConnected('zap'), false);
});

await test('o zap só vê e só chama o que o cita; o evento dele é ignorado; emit sem papel não chega nele; o bot continua igual', async () => {
  const s = await canal({ roles: [...CHANNEL_ROLES, PAPEL_DO_ZAP] });
  s.handle('a.aberto', async () => 'aberto');
  s.handle('a.zap', async () => 'zap', { roles: ['zap'] });
  s.handle('a.bot', async () => 'bot', { roles: ['bot'] });
  const ouvidos = [];
  s.onEvent('ev', (p, m) => ouvidos.push(m.role));
  const bot = await cliente(s, 'bot');
  const zap = await cliente(s, 'zap');
  assert.deepEqual(zap.hello.accepted, ['a.zap']);
  assert.deepEqual(bot.hello.accepted, ['a.aberto', 'a.bot']);
  assert.equal(await zap.request('a.zap'), 'zap');
  assert.equal(await codigo(zap.request('a.aberto')), 'METHOD_NOT_ALLOWED');
  assert.equal(await codigo(zap.request('a.bot')), 'METHOD_NOT_ALLOWED');
  assert.equal(await bot.request('a.aberto'), 'aberto');
  assert.equal(await codigo(bot.request('a.zap')), 'METHOD_NOT_ALLOWED');
  const recebidos = [];
  bot.on('aviso', () => recebidos.push('bot'));
  zap.on('aviso', () => recebidos.push('zap'));
  assert.equal(s.emit('aviso', {}), 1);
  await esperar(() => recebidos.length >= 1, 2_000, 'o evento no bot');
  await sleep(50);
  assert.deepEqual(recebidos, ['bot']);
  assert.equal(s.emit('aviso', {}, { role: 'zap' }), 1, 'citado, chega');
  await esperar(() => recebidos.includes('zap'), 2_000, 'o evento no zap');
  zap.emit('ev', {});
  bot.emit('ev', {});
  await esperar(() => ouvidos.length >= 1, 2_000, 'o evento do bot');
  await sleep(50);
  assert.deepEqual(ouvidos, ['bot']);
});

// ══ Supervisor com processos falsos ════════════════════════════════════════════════════════════
section('Supervisor (processos falsos)');
function falsos(comportamento = {}) {
  const abertos = [];
  const ordem = [];
  let pid = 5000;
  const spawnFilho = (spec) => {
    const p = new EventEmitter();
    Object.assign(p, { pid: ++pid, papel: spec.papel, connected: true, mortoPeloHandle: false });
    const c = comportamento[spec.papel] ?? {};
    const sair = (code) => { if (p.saiu) return; p.saiu = true; p.connected = false; setTimeout(() => { ordem.push(spec.papel); p.emit('exit', code, null); }, 5); };
    p.send = (m) => {
      if (m.tipo === 'saude' && (c.responde?.(p) ?? true)) setTimeout(() => p.emit('message', { tipo: 'saude', id: m.id, ok: true }), 2);
      if (m.tipo === 'desligar' && !c.ignoraDesligar) sair(0);
    };
    p.kill = () => { p.mortoPeloHandle = true; sair(null); };
    setTimeout(() => { if (!p.saiu) p.emit('message', { tipo: 'pronto' }); }, 10);
    p.cair = () => sair(1);
    abertos.push(p);
    return p;
  };
  return { spawnFilho, abertos, ordem, de: (papel) => abertos.filter((p) => p.papel === papel) };
}
const RAPIDO = { saudeMs: 30, prazoSaudeMs: 30, falhasParaReligar: 3, subidaMs: 5_000, esperaMinMs: 20, esperaMaxMs: 100, estavelMs: 10_000, paradaMs: 5_000, esperaCerebroMs: 1_000 };
const logs = [];
function supervisor(f, { zapParadaMs } = {}) {
  const specs = especificacoes('dois', { env: { YUI_WHATSAPP: 'leitura' } });
  if (zapParadaMs) specs[2] = { ...specs[2], paradaMs: zapParadaMs };
  const s = createSupervisor({ modo: 'dois', specs, tempos: RAPIDO, spawnFilho: f.spawnFilho, log: (nivel, m) => logs.push(`${nivel} ${m}`) });
  fechar.unshift(() => s.parar('fim'));
  return s;
}
const prontos = (s) => esperar(() => ['cerebro', 'bot', 'zap'].every((p) => s.estado().processos[p]?.estado === 'pronto'), 3_000, 'os três prontos');

await test('o zap cai: é religado sozinho, o cérebro e o bot não são tocados', async () => {
  const f = falsos();
  const s = supervisor(f);
  s.iniciar();
  await prontos(s);
  f.de('zap')[0].cair();
  await esperar(() => f.de('zap').length === 2, 3_000, 'o zap voltar');
  await prontos(s);
  assert.equal(s.estado().processos.zap.religadas, 1);
  assert.equal(f.de('cerebro').length + f.de('bot').length, 2);
  await s.parar('fim');
});

await test('zap travado é religado sozinho (pelo handle)', async () => {
  const f = falsos({ zap: { responde: (p) => p.pid !== 5003, ignoraDesligar: true } });
  const s = supervisor(f, { zapParadaMs: 60 });
  s.iniciar();
  await esperar(() => f.de('zap').length === 2, 5_000, 'religar o zap travado');
  assert.equal(f.de('zap')[0].pid, 5003);
  assert.equal(f.de('zap')[0].mortoPeloHandle, true);
  assert.equal(f.de('cerebro').length + f.de('bot').length, 2);
  await s.parar('fim');
});

await test('máquina lenta com o zap respondendo: o cérebro e o bot NÃO são religados', async () => {
  const mudo = { v: false };
  const c = { responde: () => !mudo.v, ignoraDesligar: true };
  const f = falsos({ cerebro: c, bot: c });
  const s = supervisor(f);
  s.iniciar();
  await prontos(s);
  const antes = logs.length;
  mudo.v = true;
  await sleep(400); // bem mais que 3 rodadas de 30 ms
  assert.equal(f.abertos.length, 3, 'ninguém religado');
  assert.ok(logs.slice(antes).some((l) => /máquina lenta/.test(l)));
  assert.ok(!logs.slice(antes).some((l) => /RELIGANDO/.test(l)));
  mudo.v = false;
  await s.parar('fim');
});

await test('parada: zap, bot, cérebro; o zap que não sai não segura mais que o prazo dele', async () => {
  const f = falsos({ zap: { ignoraDesligar: true } });
  const s = supervisor(f, { zapParadaMs: 100 });
  s.iniciar();
  await prontos(s);
  const t0 = Date.now();
  await s.parar('fim');
  assert.ok(Date.now() - t0 < 3_000, `a parada levou ${Date.now() - t0} ms (o prazo geral é 5000)`);
  assert.deepEqual(f.ordem, ['zap', 'bot', 'cerebro']);
  assert.deepEqual(f.abertos.map((p) => [p.papel, p.mortoPeloHandle]), [['cerebro', false], ['bot', false], ['zap', true]]);
});

// ══ O adaptador do cérebro ═════════════════════════════════════════════════════════════════════
section('peloZap (canal falso)');
function comCanal(responder) {
  const chamadas = [];
  const request = (papel, metodo, params, opcoes) => { chamadas.push({ papel, metodo, params, opcoes }); return Promise.resolve().then(() => responder(metodo, params)); };
  return { a: peloZap({ canal: { request } }), chamadas };
}
const falha = (code) => () => { throw new ChannelError(code, 'qualquer texto'); };
const PEDIDO = { destino: '5500900001234@s.whatsapp.net', texto: 'oi', chave: 'whatsapp:AB12' };

await test('enviar: recusa que não executou vira falhou; prazo, queda, erro do programa e resposta estranha viram incerto; nunca tenta de novo', async () => {
  const casos = [
    ...['NOT_CONNECTED', 'METHOD_NOT_FOUND', 'BAD_PARAMS', 'FRAME_TOO_LARGE', 'BUSY'].map((c) => [falha(c), { estado: 'falhou', motivo: 'sem-conexao' }]),
    ...['TIMEOUT', 'CONNECTION_LOST', 'HANDLER_ERROR', 'RESPONSE_TOO_LARGE', 'GUARDA_FECHADA'].map((c) => [falha(c), { estado: 'incerto' }]),
    [() => { throw new Error('solto'); }, { estado: 'incerto' }],
    ...[null, 'entregue', {}, { estado: 'lido' }].map((r) => [() => r, { estado: 'incerto' }]),
    [() => ({ estado: 'entregue', destino: 'sobra' }), { estado: 'entregue' }],
    [() => ({ estado: 'falhou', motivo: 'sem-whatsapp' }), { estado: 'falhou', motivo: 'sem-whatsapp' }],
    [() => ({ estado: 'falhou', motivo: 'Texto livre com número 5500900001234' }), { estado: 'falhou' }],
  ];
  for (const [responder, esperado] of casos) {
    const { a, chamadas } = comCanal(responder);
    assert.deepEqual(await a.enviar(PEDIDO), esperado);
    assert.equal(chamadas.length, 1);
    assert.deepEqual(chamadas[0], { papel: 'zap', metodo: 'zap.enviar', params: PEDIDO, opcoes: { timeoutMs: 20_000, idem: 'zap:whatsapp:AB12' } });
  }
});

await test('estado e apagar: o programa fora ou a resposta torta nunca viram "sim"', async () => {
  for (const responder of [falha('NOT_CONNECTED'), falha('TIMEOUT'), () => null, () => ({ conectado: 'sim' })]) {
    assert.deepEqual(await comCanal(responder).a.estado(), { conectado: false, motivo: 'sem-programa' });
  }
  assert.deepEqual(await comCanal(() => ({ conectado: false, motivo: 'sem-conexao', guarda: 'aberta', mensagens: 3 })).a.estado(), { conectado: false, motivo: 'sem-conexao' });
  assert.deepEqual(await comCanal(() => ({ conectado: true })).a.estado(), { conectado: true });
  for (const responder of [falha('NOT_CONNECTED'), falha('TIMEOUT'), () => null, () => ({ ok: false, mensagens: 2 }), () => ({ ok: true })]) {
    assert.deepEqual(await comCanal(responder).a.apagarGuardado(), { ok: false, mensagens: 0 });
  }
  assert.deepEqual(await comCanal(() => ({ ok: true, mensagens: 0, contatos: 2 })).a.apagarGuardado(), { ok: true, mensagens: 0, contatos: 2 });
});

const ana = { id: '5500900001234@s.whatsapp.net', nome: 'Ana Exemplo', nomePublico: null, numero: '5500900001234', lid: '123456@lid', grupo: false };
const familia = { id: '5500900005678-1@g.us', nome: 'Família de Teste', grupo: true, participantes: 4 };
await test('estado: o final só passa com 4 dígitos', async () => {
  assert.deepEqual(await comCanal(() => ({ conectado: true, final: '1234' })).a.estado(), { conectado: true, final: '1234' });
  for (const final of ['123', '12345', 1234, '12a4', '5500900001234']) assert.deepEqual(await comCanal(() => ({ conectado: true, final })).a.estado(), { conectado: true }, String(final));
});

await test('parear, qr e desconectar: conferidos campo a campo; o canal fora vira "sem-programa"', async () => {
  const bits = '10'.repeat(220) + '1';
  const { a, chamadas } = comCanal((m) => ({ 'zap.parear': { fase: 'qr', bits: 'sobra' }, 'zap.qr': { fase: 'qr', lado: 21, bits, texto: 'segredo' }, 'zap.desconectar': { ok: true, noCelular: true, sobra: 1 } })[m]);
  assert.deepEqual(await a.parear(), { fase: 'qr' });
  assert.deepEqual(await a.qr(), { fase: 'qr', lado: 21, bits });
  assert.deepEqual(await a.desconectar(), { ok: true, noCelular: true });
  assert.deepEqual(chamadas.map((c) => [c.metodo, c.opcoes.timeoutMs]), [['zap.parear', 20_000], ['zap.qr', 8_000], ['zap.desconectar', 20_000]]);
  const qr = (r) => comCanal(() => r).a.qr();
  for (const torto of [{ lado: 20, bits: '1'.repeat(400) }, { lado: 178, bits: '1'.repeat(178 * 178) }, { lado: 21, bits: bits.slice(1) }, { lado: 21, bits: `2${bits.slice(1)}` },
    { lado: '21', bits }, { lado: 21.5, bits }, { lado: 21, bits: [bits] }, { lado: 21 }, { bits }]) {
    assert.deepEqual(await qr({ fase: 'qr', ...torto }), { fase: 'qr' }, JSON.stringify(torto).slice(0, 60));
  }
  assert.deepEqual(await qr({ fase: 'conectado', final: '1234' }), { fase: 'conectado', final: '1234' });
  for (const r of [null, {}, { fase: '<script>' }, { fase: 'QR' }]) assert.deepEqual(await qr(r), { fase: 'erro' });
  for (const responder of [falha('NOT_CONNECTED'), falha('TIMEOUT'), falha('METHOD_NOT_FOUND')]) {
    const c = comCanal(responder).a;
    assert.deepEqual([await c.parear(), await c.qr(), await c.desconectar()], [{ fase: 'sem-programa' }, { fase: 'sem-programa' }, { ok: false, noCelular: false }]);
  }
  for (const r of [null, { ok: 'sim' }, { ok: false, noCelular: true }]) assert.deepEqual(await comCanal(() => r).a.desconectar(), { ok: false, noCelular: false });
  assert.deepEqual(await comCanal(() => ({ ok: true, noCelular: 'sim' })).a.desconectar(), { ok: true, noCelular: false });
});

await test('zap.aviso: só códigos da lista, texto montado no cérebro, só o zap chama', async () => {
  const { criarTratadorDoAviso, AVISOS_DO_ZAP } = await imp('src/core/whatsapp/avisoDoZap.js');
  const { classeDaChave } = await imp('src/core/avisos/regras.js');
  const avisos = [];
  const parados = [];
  const tratar = criarTratadorDoAviso({ alertar: (...a) => { const n = avisos.push(a); return () => parados.push(n); } });
  for (const p of [undefined, null, {}, { codigo: 'x' }, { codigo: 'toString' }, { codigo: '__proto__' }, { codigo: 'Ligue 5500900001234' }, { codigo: 7 }]) {
    assert.deepEqual(await tratar(p), { ok: false });
  }
  assert.equal(avisos.length, 0);
  assert.deepEqual(Object.keys(AVISOS_DO_ZAP).sort(), ['desatualizado', 'desvinculado', 'recusado', 'sessao-perdida', 'substituido']);
  for (const codigo of Object.keys(AVISOS_DO_ZAP)) assert.deepEqual(await tratar({ codigo, texto: 'ZEBRA', titulo: 'ZEBRA' }), { ok: true });
  assert.ok(avisos.every(([chave, titulo, detalhe]) => chave === 'whatsapp-parou' && !`${titulo}${detalhe}`.includes('ZEBRA') && !detalhe.includes('—')));
  assert.match(AVISOS_DO_ZAP.recusado, /^O WhatsApp recusou a conexão da Yui e eu parei por completo/);
  assert.deepEqual(parados, [1, 2, 3, 4], 'um aviso novo encerra as tentativas do anterior');
  assert.equal(classeDaChave('whatsapp-parou'), 'importante');
  assert.match(ler('src/cerebro.js'), /if \(zapLigado\(process\.env\)\) \{[\s\S]*channel\.handle\('zap\.aviso', criarTratadorDoAviso\(\), \{ roles: \['zap'\] \}\);[\s\S]*catch \(err\) \{ logger\.error\(`\[Cérebro\] o WhatsApp não subiu/);
});

await test('contatos: junta as páginas, confere campo a campo e descarta o torto', async () => {
  const tortos = [
    null, 'x', { ...ana, id: 'status@broadcast' }, { ...ana, id: 7 }, { ...ana, nome: 7 }, { ...ana, nome: 'x'.repeat(101) }, { ...ana, numero: '+55 00' },
    { ...ana, lid: 'nao-e-lid@g.us' }, { ...ana, grupo: 'sim' }, { ...familia, participantes: -1 },
  ];
  const { a, chamadas } = comCanal((m, p) => (p.depois === 0 ? { contatos: [{ ...ana, segredo: 'sobra' }, ...tortos], total: 12, proximo: 11 } : { contatos: [familia], total: 12, proximo: null }));
  assert.deepEqual(await a.contatos(), [ana, { ...familia, nomePublico: null, numero: null, lid: null }]);
  assert.deepEqual(chamadas.map((c) => c.params.depois), [0, 11]);
});

await test('contatos: no máximo 20 páginas, "proximo" que não anda para o laço, e o erro só tem código fixo', async () => {
  const semFim = comCanal((m, p) => ({ contatos: [], proximo: p.depois + 1 }));
  await semFim.a.contatos();
  assert.equal(semFim.chamadas.length, 20);
  const parado = comCanal(() => ({ contatos: [], proximo: 0 }));
  await parado.a.contatos();
  assert.equal(parado.chamadas.length, 1);
  for (const [responder, esperado] of [[falha('GUARDA_FECHADA'), 'GUARDA_FECHADA'], [falha('NOT_CONNECTED'), 'NOT_CONNECTED'], [() => ({}), 'RESPOSTA_INVALIDA'], [() => { throw new Error('5500900001234'); }, 'ZAP_FALHOU']]) {
    const e = await comCanal(responder).a.contatos().then(() => null, (err) => err);
    assert.equal(e?.code, esperado);
    assert.equal(e.message, esperado);
  }
});

await test('mensagens: confere campo a campo, descarta a torta e não repassa o que sobra', async () => {
  const boa = { conversa: '5500900001234@s.whatsapp.net', id: 'A1', autor: '5500900001234@s.whatsapp.net', autorNome: null, minha: false, quando: 1000, texto: 'oi', midia: null, cortado: false };
  const minha = { ...boa, id: 'A2', autor: 'eu', minha: true, texto: '', midia: 'audio', autorNome: 'Ana Exemplo' };
  const tortas = [null, 7, { ...boa, conversa: 'status@broadcast' }, { ...boa, id: 5 }, { ...boa, autor: 'alguém' }, { ...boa, autorNome: 'x'.repeat(101) },
    { ...boa, minha: 'sim' }, { ...boa, quando: -1 }, { ...boa, quando: '1000' }, { ...boa, texto: null }, { ...boa, texto: 'x'.repeat(4001) }, { ...boa, midia: 'virus' }, { ...boa, cortado: 0 }];
  const { a, chamadas } = comCanal(() => ({ mensagens: [{ ...boa, segredo: 'sobra' }, ...tortas, minha], mais: true }));
  assert.deepEqual(await a.mensagens({ conversa: boa.conversa, desde: 1, ate: 2000, limite: 500 }), { mensagens: [boa, minha], mais: true });
  assert.deepEqual(chamadas[0], { papel: 'zap', metodo: 'zap.mensagens', params: { conversa: boa.conversa, desde: 1, ate: 2000, limite: 500 }, opcoes: { timeoutMs: 8_000 } });
});

await test('mensagens: resposta torta ou erro do canal lançam só com código fixo; sem programa vem vazio', async () => {
  const casos = [[falha('GUARDA_FECHADA'), 'GUARDA_FECHADA'], [() => ({}), 'RESPOSTA_INVALIDA'], [() => ({ mensagens: [] }), 'RESPOSTA_INVALIDA'],
    [() => ({ mensagens: {}, mais: false }), 'RESPOSTA_INVALIDA'], [() => ({ mensagens: Array(501).fill(null), mais: false }), 'RESPOSTA_INVALIDA'],
    [() => { throw new Error('5500900001234'); }, 'ZAP_FALHOU']];
  for (const [responder, esperado] of casos) {
    const e = await comCanal(responder).a.mensagens({}).then(() => null, (err) => err);
    assert.equal(e?.code, esperado);
    assert.equal(e.message, esperado);
  }
  const { semConexao } = await imp('src/core/whatsapp/adaptador.js');
  assert.deepEqual(await semConexao().mensagens({}), { mensagens: [], mais: false });
});

await test('"apaguei" também quando só havia contatos guardados', () => {
  assert.match(ler('src/core/whatsapp/assistente.js'), /r\.mensagens > 0 \|\| r\.contatos > 0 \? TEXTOS\.apaguei : TEXTOS\.nadaGuardado/);
});

for (const fn of fechar) { try { await fn(); } catch { /* */ } }
try { process.chdir(repoRoot); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* o log pode segurar a pasta temporária */ }
console.log(`\n${passed} testes OK, ${failures.length} falha(s)`);
if (failures.length) process.exitCode = 1;
