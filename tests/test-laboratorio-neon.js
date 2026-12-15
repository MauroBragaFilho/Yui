// Laboratório da Yui no PC de produção (12/12/2026), SÓ CÓDIGO, tudo com dublês (nenhuma conta, regra de firewall, ACL ou tarefa agendada de verdade):
//  [A] o agendamento do laboratório (ciclo, resumo e cópia nova) existe NOS DOIS modos: processo único (reminders/service.js) e cérebro separado (cerebro/lembretes.js);
//  [B] a pré-rota "propostas do laboratório" / "analisa o laboratório" também vale no cérebro (o bot separado não chega às pré-rotas do llmHandler);
//  [C] a prioridade baixa e o prazo RÍGIDO de cada pedido do worker; [D] os scripts de ativação e de isolamento (texto: simulação por padrão, -Aplicar, negações, conta de serviço).
// Execução: npm run test:laboratorioneon   (node tests/test-laboratorio-neon.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

process.env.NODE_ENV = 'test';
const repoRoot = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-lab-neon-'));
process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* inofensivo */ } });
const OWNER = '111111111111111111';
const MEMBER = '222222222222222222';
const DMCH = '777777777777777777';
Object.assign(process.env, {
  DATABASE_DIR: path.join(tmp, 'db'), YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: OWNER, YUI_MEMORY_ENABLED: 'false', YUI_ALERTS: 'false', YUI_FUSO: 'America/Cuiaba',
  YUI_GATEWAY_IN_CHAIN: 'false', LOG_LEVEL: 'error', YUI_CONTEXT_ENABLED: 'false', YUI_POLICY_MODE: 'observe', YUI_SEARCH_BUDGET_FILE: path.join(tmp, 'search-budget.json'),
});
for (const k of ['YUI_LAB', 'YUI_LAB_CICLO_HORA', 'YUI_LAB_RESUMO_HORA', 'YUI_GOOGLE', 'YUI_LACO_DM', 'YUI_INTERPRETADOR', 'YUI_APP_COMANDOS', 'YUI_CANAL_YOUTUBE']) delete process.env[k];
fs.mkdirSync(path.join(tmp, 'db'), { recursive: true });
process.chdir(tmp);

let passed = 0; let pulados = 0;
const failures = [];
const test = async (name, fn) => {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (err) {
    failures.push(name);
    console.log(`  FALHA ${name}\n        ${String(err?.stack ?? err).split('\n').slice(0, 7).join('\n        ')}`);
  }
};
const section = (t) => console.log(`\n${t}`);
const imp = (rel) => import(pathToFileURL(path.join(repoRoot, rel)).href);
const quiet = { debug() {}, info() {}, warn() {}, error() {} };
const LAB = { YUI_LAB: 'ativo', YUI_LAB_CICLO_HORA: '03:30', YUI_LAB_RESUMO_HORA: '08:00', YUI_FUSO: 'America/Cuiaba' };

console.log('Laboratório da Yui no PC de produção');

section('[A] o agendamento do laboratório nos dois modos');
const { agendarLaboratorio } = await imp('src/core/laboratorio/agenda.js');
const { startCerebroReminders } = await imp('src/cerebro/lembretes.js');
const cicloFalso = () => {
  const chamadas = [];
  return { chamadas, ciclo: () => ({
    rodar: async (o) => { chamadas.push(['rodar', o.origem]); return { ok: true, projeto: 'yui', propostas: [], limite: null }; },
    enviarResumoDaManha: async () => { chamadas.push(['resumo']); return { enviado: true }; },
    avisarCopiasNovas: async () => { chamadas.push(['copias']); return { avisadas: 0 }; },
  }) };
};
await test('[A] desligado (YUI_LAB != ativo): nada é agendado', () => {
  const nomes = [];
  assert.equal(agendarLaboratorio({ env: { YUI_LAB: 'off' }, logger: quiet, agendar: (n) => nomes.push(n) }), false);
  assert.equal(agendarLaboratorio({ env: {}, logger: quiet, agendar: (n) => nomes.push(n) }), false);
  assert.deepEqual(nomes, []);
});
await test('[A] ligado: ciclo, resumo e cópia nova; cada tarefa chama o ciclo certo; ciclo "off" deixa só o aviso de cópia nova', async () => {
  const f = cicloFalso(); const t = [];
  assert.equal(agendarLaboratorio({ env: LAB, logger: quiet, ciclo: f.ciclo, agendar: (n, expr, fn, o) => t.push({ n, expr, fn, tz: o?.timezone }) }), true);
  assert.deepEqual(t.map((x) => [x.n, x.expr]), [['laboratorio.ciclo', '30 3 * * *'], ['laboratorio.resumo', '0 8 * * *'], ['laboratorio.copias', '*/10 * * * *']]);
  assert.equal(t[0].tz, 'America/Cuiaba');
  for (const x of t) await x.fn();
  assert.deepEqual(f.chamadas, [['rodar', 'madrugada'], ['resumo'], ['copias']]);
  const sem = []; agendarLaboratorio({ env: { ...LAB, YUI_LAB_CICLO_HORA: 'off' }, logger: quiet, ciclo: f.ciclo, agendar: (n) => sem.push(n) });
  assert.deepEqual(sem, ['laboratorio.copias']);
});
await test('[A] uma falha do ciclo vira aviso no log, nunca derruba a tarefa', async () => {
  const avisos = []; const t = [];
  agendarLaboratorio({ env: LAB, logger: { info() {}, warn: (m) => avisos.push(m) }, ciclo: () => ({ rodar: async () => { throw Object.assign(new Error('x'), { code: 'BOOM' }); }, enviarResumoDaManha: async () => ({}), avisarCopiasNovas: async () => ({}) }), agendar: (n, e, fn) => t.push(fn) });
  await t[0]();
  assert.match(avisos[0], /Ciclo falhou: BOOM/);
});
const cerebroComLab = (extra = {}) => {
  const agendas = [];
  const channel = { isConnected: () => true, request: async () => ({ sent: true }) };
  const s = startCerebroReminders({ channel, logger: quiet, ownerId: OWNER, env: { YUI_MORNING_REPORT: 'false', YUI_HEALTH_REPORT: 'false', ...extra }, tickMs: 3_600_000, avisos: null, schedule: (cron, fn, o) => { agendas.push({ cron, fn, tz: o?.timezone }); return { stop() {} }; } });
  s.stop();
  return agendas.map((a) => a.cron);
};
await test('[A] CÉREBRO SEPARADO: com YUI_LAB=ativo o cérebro agenda o ciclo, o resumo e o aviso de cópia nova; desligado, nada disso', () => {
  const ligado = cerebroComLab(LAB);
  assert.ok(ligado.includes('30 3 * * *') && ligado.includes('*/10 * * * *'), ligado.join(' | '));
  assert.equal(ligado.filter((c) => c === '0 8 * * *').length, 1);
  const desligado = cerebroComLab({});
  assert.ok(!desligado.includes('30 3 * * *') && !desligado.includes('*/10 * * * *'), desligado.join(' | '));
});
await test('[A] o processo único continua agendando pelo mesmo caminho (reminders/service.js)', async () => {
  const { startReminderService } = await imp('src/reminders/service.js');
  const agendas = [];
  startReminderService({ cron: { schedule: (expr) => { agendas.push(expr); return { stop() {} }; } }, client: null, logger: quiet, env: { ...LAB, YUI_MORNING_REPORT: 'false', YUI_HEALTH_REPORT: 'false' }, avisos: null });
  assert.ok(agendas.includes('30 3 * * *') && agendas.includes('*/10 * * * *'), agendas.join(' | '));
});

section('[B] a pré-rota do laboratório no cérebro');
const { preRotaDoLabNoCerebro } = await imp('src/core/laboratorio/discord.js');
const conversa = await imp('src/cerebro/conversa.js');
const DONO = { role: 'OWNER', memoryScope: 'personal', userId: OWNER };
const propostas = { listar: () => [{ estado: 'aberta', titulo: 'Arrumar a soma', projeto: 'yui', criadaEm: '2026-12-10T12:00:00Z' }] };
const cicloPedidos = () => { const p = []; return { p, iniciarSobPedido: async (o) => { p.push(o); return { ok: true, projeto: o.projeto ?? 'yui' }; } }; };
await test('[B] o dono, em conversa privada: lista as propostas e pede a análise (só leitura); desligado ou outra frase: null', async () => {
  const c = cicloPedidos();
  const lista = await preRotaDoLabNoCerebro({ ctx: DONO, texto: 'propostas do laboratório' }, { env: LAB, propostas, ciclo: c });
  assert.match(lista.resposta, /Propostas abertas no laboratório \(1\)/); assert.match(lista.resposta, /Arrumar a soma/);
  const analise = await preRotaDoLabNoCerebro({ ctx: DONO, texto: 'analisa o yui no laboratório' }, { env: LAB, propostas, ciclo: c });
  assert.match(analise.resposta, /Comecei a análise \(só leitura\) de yui/);
  assert.deepEqual(c.p, [{ projeto: 'yui', somenteAnalise: true }]);
  assert.equal(await preRotaDoLabNoCerebro({ ctx: DONO, texto: 'oi tudo bem?' }, { env: LAB, propostas, ciclo: c }), null);
  assert.equal(await preRotaDoLabNoCerebro({ ctx: DONO, texto: 'propostas do laboratório' }, { env: { YUI_LAB: 'off' }, propostas, ciclo: c }), null);
});
await test('[B] quem não é o dono, o servidor, a voz e terceiros nunca chegam ao laboratório', async () => {
  const c = cicloPedidos();
  const pede = (ctx, call = {}) => preRotaDoLabNoCerebro({ ctx, call, texto: 'analisa o laboratório' }, { env: LAB, propostas, ciclo: c });
  assert.equal(await pede({ ...DONO, role: 'MEMBER' }), null);
  assert.equal(await pede({ ...DONO, memoryScope: 'guild' }), null);
  for (const call of [{ voice: true }, { voiceItem: true }, { thirdParty: true }, { chatter: true }]) assert.equal(await pede(DONO, call), null);
  assert.equal(await pede(null), null);
  assert.deepEqual(c.p, []);
});
const FERRAMENTA = { type: 'function', function: { name: 'ferramenta_de_teste', description: 'faz algo de teste', textual_triggers: 'quando pedirem algo de teste', textual_args: '{}', parameters: { type: 'object', properties: {} } } };
let idSeq = 900000000000000000n;
const turno = ({ user, guild = null, channel, text }) => ({
  turn: { id: String(++idSeq), at: Date.now() - 1000 }, ctx: { platform: 'discord', userId: user, guildId: guild, channelId: channel, isDM: !guild, isBlocked: false },
  call: { entry: 'fila', type: 'mention', mentionsBot: true, hasBotName: false, repliesToBot: false, thirdParty: false, voice: false, voiceInteraction: false, voiceItem: false, chatter: false, contextOptIn: false },
  ownText: text, memoryQuery: text, channel: { serverPrompt: null, channelSettings: null, radioBlock: '', toolsActive: ['ferramenta_de_teste'], toolsDisabled: [] }, step: 1, prompt: `user: "${text}"`, options: { main: true, persona: false, memory: false },
});
const cerebro = (laboratorio) => {
  const calls = [];
  const ai = { listBackends: () => [{ name: 'falsa', active: true }], async chat(a) { calls.push(a); return 'resposta da IA'; } };
  const brain = conversa.createChatBrain({ ai, env: { ...process.env }, logger: quiet, memoryBlock: () => '', persona: () => '', tools: () => [FERRAMENTA], context: { enabled: () => false }, google: () => null, ...(laboratorio ? { laboratorio } : {}) });
  return { brain, calls };
};
await test('[B] o turno do cérebro (chat.turn): a DM do dono responde pelo código, sem chamar a IA; outra frase e outro usuário seguem para a IA', async () => {
  const c = cicloPedidos();
  const lab = (a) => preRotaDoLabNoCerebro(a, { env: LAB, propostas, ciclo: c });
  const { brain, calls } = cerebro(lab);
  const out = await brain.turn(turno({ user: OWNER, channel: DMCH, text: 'propostas do laboratório' }), { role: 'bot' });
  assert.match(out.text, /Arrumar a soma/); assert.equal(calls.length, 0);
  const an = await brain.turn(turno({ user: OWNER, channel: DMCH, text: 'roda o laboratório agora' }), { role: 'bot' });
  assert.match(an.text, /Comecei a análise/); assert.equal(calls.length, 0); assert.equal(c.p.length, 1);
  const normal = await brain.turn(turno({ user: OWNER, channel: DMCH, text: 'como você está?' }), { role: 'bot' });
  assert.equal(normal.text, 'resposta da IA'); assert.equal(calls.length, 1);
  const outro = await brain.turn(turno({ user: MEMBER, channel: DMCH, text: 'propostas do laboratório' }), { role: 'bot' });
  assert.equal(outro.text, 'resposta da IA'); assert.equal(calls.length, 2);
});
await test('[B] um defeito na pré-rota nunca derruba a conversa (segue para a IA)', async () => {
  const { brain, calls } = cerebro(async () => { throw new Error('quebrou'); });
  const out = await brain.turn(turno({ user: OWNER, channel: DMCH, text: 'propostas do laboratório' }), { role: 'bot' });
  assert.equal(out.text, 'resposta da IA'); assert.equal(calls.length, 1);
});

section('[C] prioridade baixa e prazo rígido do worker');
const W = await imp('src/core/laboratorio/worker.js');
const WC = await imp('src/core/laboratorio/workerConfig.js');
const baseCfg = () => {
  const r = (n) => path.join(tmp, 'cfg', n);
  return { raiz: r('projetos'), fila: r('fila'), segredo: r('canal'), estado: r('estado'), vazio: r('vazio'), tmp: r('tmp'), git: { exe: r('git/mingw64/bin/git.exe'), manifesto: { 'mingw64/bin/git.exe': 'a'.repeat(64) } }, sids: { sistema: 'S-1-5-21-1-2-3-1001', administradores: 'S-1-5-32-544', worker: 'S-1-5-21-1-2-3-1002' } };
};
await test('[C] a configuração: padrão de 50 s e prioridade "abaixo-do-normal"; valores fora da faixa ou desconhecidos voltam ao padrão', () => {
  const c = W.normalizarConfiguracao(baseCfg());
  assert.equal(c.prazoDaOperacaoMs, 50_000); assert.equal(c.prioridade, 'abaixo-do-normal');
  assert.equal(W.normalizarConfiguracao({ ...baseCfg(), prazoDaOperacaoMs: 20_000, prioridade: 'ociosa' }).prazoDaOperacaoMs, 20_000);
  assert.equal(W.normalizarConfiguracao({ ...baseCfg(), prioridade: 'ociosa' }).prioridade, 'ociosa');
  for (const ruim of [1000, 4999, 55_001, 600_000, 'x', null, 1.5]) assert.equal(W.normalizarConfiguracao({ ...baseCfg(), prazoDaOperacaoMs: ruim }).prazoDaOperacaoMs, 50_000, String(ruim));
  assert.equal(W.normalizarConfiguracao({ ...baseCfg(), prioridade: 'normal' }).prioridade, 'abaixo-do-normal', 'a prioridade normal não é aceita');
  assert.ok(WC.PRAZO_MAX_MS < 60_000, 'o prazo do worker fica abaixo dos 60 s que o YuiBot espera');
});
await test('[C] aplicarPrioridade: abaixo do normal e ociosa viram os níveis do sistema; recusa do sistema não derruba o worker', () => {
  const chamadas = [];
  const so = { constants: { priority: { PRIORITY_LOW: 19, PRIORITY_BELOW_NORMAL: 10 } }, setPriority: (pid, n) => chamadas.push([pid, n]) };
  assert.deepEqual(W.aplicarPrioridade('abaixo-do-normal', { so }), { ok: true, nivel: 10 });
  assert.deepEqual(W.aplicarPrioridade('ociosa', { so }), { ok: true, nivel: 19 });
  assert.deepEqual(chamadas, [[0, 10], [0, 19]]);
  const recusa = { ...so, setPriority: () => { throw Object.assign(new Error('negado'), { code: 'EPERM' }); } };
  assert.deepEqual(W.aplicarPrioridade('ociosa', { so: recusa }), { ok: false, motivo: 'EPERM' });
});
await test('[C] a entrada do worker aplica a prioridade e sai quando o prazo estoura (e o worker.js tem o prazo rígido)', () => {
  const entrada = fs.readFileSync(path.join(repoRoot, 'src', 'laboratorio-worker.js'), 'utf8');
  assert.match(entrada, /aplicarPrioridade\(config\.prioridade\)/); assert.match(entrada, /aoEstourarPrazo/); assert.match(entrada, /process\.exit\(3\)/);
});

const { git_do_pc_existe, montarAmbiente, criarLerSddlFalso, esperar, imp: impAmb } = await import(pathToFileURL(path.join(repoRoot, 'tests', 'lab-worker-ambiente.js')).href);
if (!git_do_pc_existe()) {
  pulados += 1; console.log('  PULADO [C] prazo rígido ponta a ponta: o git do PC (C:\\Program Files\\Git\\mingw64\\bin) não existe');
} else {
  const F = await impAmb('src/core/laboratorio/fila.js');
  const ambientes = [];
  process.on('exit', () => { for (const a of ambientes) a.limpar(); });
  const novo = (prazo) => {
    const amb = montarAmbiente({ projetos: ['demo'] }); ambientes.push(amb);
    const config = W.normalizarConfiguracao(amb.configObj); config.prazoDaOperacaoMs = prazo; // abaixo da faixa de produção: só o teste mexe no objeto
    return { amb, config };
  };
  const publicar = (amb, op, args = {}) => { const m = F.montarPedido({ op, args, segredo: amb.segredo, agora: () => new Date() }); F.publicarArquivo(amb.pedidos, `${m.id}.json`, JSON.stringify(m)); return m; };
  const respostaDe = (amb, id) => { try { return JSON.parse(fs.readFileSync(path.join(amb.respostas, `${id}.json`), 'utf8')); } catch { return null; } };
  await test('[C] pedido que passa do prazo: o worker responde o erro, PARA de atender e chama aoEstourarPrazo; os pedidos seguintes ficam sem resposta', async () => {
    const { amb, config } = novo(400);
    const avisos = []; const logs = [];
    const w = W.criarWorker({ config, lerSddl: criarLerSddlFalso(amb.sids), log: (n, e, d) => logs.push({ n, e, ...d }), aoEstourarPrazo: (i) => avisos.push(i), ganchos: { aposConferencia: () => new Promise((r) => setTimeout(r, 3000)) } });
    await w.iniciar();
    const lento = publicar(amb, 'prepararProposta', { projeto: 'demo' });
    const inicio = Date.now();
    const feitos = await w.varrer();
    assert.ok(Date.now() - inicio < 2500, 'não esperou a operação lenta terminar');
    assert.deepEqual(feitos.map((f) => f.resultado), ['prazo']);
    const r = respostaDe(amb, lento.id);
    assert.equal(r.ok, false); assert.equal(r.erro.mensagem, W.MENSAGEM_PRAZO); assert.equal(r.erro.expor, true);
    assert.deepEqual(avisos, [{ id: lento.id, op: 'prepararProposta' }]);
    assert.ok(logs.some((l) => l.e === 'prazo-estourado' && l.id === lento.id));
    assert.equal(w.estaInterrompido(), true);
    const proximo = publicar(amb, 'projetos');
    assert.deepEqual(await w.varrer(), []); assert.equal(respostaDe(amb, proximo.id), null, 'depois do estouro nada mais é atendido');
    w.parar();
  });
  await test('[C] pedido dentro do prazo responde normal e não dispara o aviso de estouro', async () => {
    const { amb, config } = novo(5000);
    const avisos = [];
    const w = W.criarWorker({ config, lerSddl: criarLerSddlFalso(amb.sids), log: () => {}, aoEstourarPrazo: (i) => avisos.push(i) });
    await w.iniciar();
    const m = publicar(amb, 'projetos');
    assert.deepEqual((await w.varrer()).map((f) => f.resultado), ['ok']);
    assert.equal(respostaDe(amb, m.id).ok, true); assert.deepEqual(avisos, []); assert.equal(w.estaInterrompido(), false);
    w.parar();
  });
  await test('[C] fora de um pedido (sem prazo) o git do worker roda normal', async () => {
    const { amb, config } = novo(5000);
    const w = W.criarWorker({ config, lerSddl: criarLerSddlFalso(amb.sids), log: () => {} });
    await w.iniciar();
    const r = await w.executarGit(path.join(amb.raiz, 'demo'), ['status', '--porcelain']);
    assert.equal(r.ok, true, 'fora de um pedido (sem prazo) o git roda normal');
    w.parar();
  });
}

section('[D] os scripts de ativação e de isolamento (texto)');
const lerPs = (n) => fs.readFileSync(path.join(repoRoot, 'scripts', 'laboratorio', n), 'utf8').replace(/\r\n/g, '\n');
const ativar = lerPs('ativar-worker.ps1'); const iso = lerPs('testar-isolamento-worker.ps1');
await test('[D] ativar-worker.ps1: simulação por padrão, -Aplicar explícito, Yui no Neon e conta de serviço', () => {
  assert.match(ativar, /\$modoAplicar = \[bool\]\$Aplicar/);
  assert.match(ativar, /\[string\]\$Yui = 'D:\\Yui-neon'/); assert.match(ativar, /\[string\]\$ContaServico = 'YuiServico'/); assert.match(ativar, /\$Estado = \$Yui\.TrimEnd\('\\'\) \+ '-estado'/);
  assert.match(ativar, /if \(\$modoAplicar\) \{ & \$acao \} else \{ Detalhe '\(simulação: nada foi feito\)' \}/, 'o Passo só executa com -Aplicar');
  assert.match(ativar, /sids = \[ordered\]@\{ sistema = \$sidServico;/, 'o dono dos pedidos da fila é a conta de serviço');
  assert.ok(!/ConvertTo-SecureString -String '[^']|Write-Host \$senha|Escrever \$senha|Detalhe \$senha/.test(ativar), 'nenhuma senha escrita ou impressa');
});
await test('[D] ativar-worker.ps1: nega a leitura da YuiLab em .env, secrets, database, logs e estado, com saída de simulação; prioridade baixa na tarefa', () => {
  for (const alvo of ["'secrets'", "'database'", "'logs'", '\\$Estado']) assert.ok(new RegExp(`\\$pastasNegadas = @\\([^\\n]*${alvo}`).test(ativar), alvo);
  assert.match(ativar, /'\/deny' \$regra/); assert.match(ativar, /\(OI\)\(CI\)\(RX\)/); assert.match(ativar, /faria: icacls "\{0\}" \/remove:d \*\{1\} ; icacls "\{0\}" \/deny/);
  assert.match(ativar, /Negar-LeituraDaConta \$copia \$false/, 'a cópia do .env também fica negada');
  assert.match(ativar, /-ExecutionTimeLimit \(\[TimeSpan\]::Zero\) -MultipleInstances IgnoreNew -Priority 7/);
  assert.match(ativar, /prazoDaOperacaoMs = 50000/); assert.match(ativar, /prioridade = 'abaixo-do-normal'/);
  assert.match(ativar, /Firewall NÃO filtra o loopback/);
});
await test('[D] testar-isolamento-worker.ps1: confere as pastas negadas e as portas internas sem chave', () => {
  for (const t of ['ler .env da Yui', 'listar secrets da Yui', 'listar database da Yui', 'ler arquivo em database da Yui', 'listar o estado da Yui', 'ler arquivo no estado da Yui', 'escrever no estado da Yui']) assert.ok(iso.includes(`'${t}'`), t);
  assert.match(iso, /\[string\]\$Yui = 'D:\\Yui-neon'/); assert.match(iso, /3939, 3940, 3941, 3943, 3945, 20128, 20130/);
  assert.match(iso, /sem HTTP 2xx/); assert.match(iso, /-Portas "\{10\}"/);
  assert.match(iso, /if \(-not \$Executar\)[\s\S]*?exit 0/, 'sem -Executar só imprime');
});
await test('[D] testar-isolamento-worker.ps1: confere o disco dos projetos do dono (D:), sem ler conteúdo, e "não achou" não vale como recusa', () => {
  // 14/12/2026: a raiz do D: dava "Modificar" a Usuários autenticados e a YuiLab lia o disco; o teste passou a provar que não lê mais
  assert.match(iso, /\[string\]\$Projetos = 'D:\\Projetos'/); assert.match(iso, /\[string\[\]\]\$OutrasPastas = @\('D:\\YuiBackup'\)/);
  for (const t of ["('listar a raiz '", "('listar ' + $Projetos)", "('escrever em ' + $Projetos)", "'ler um arquivo de projeto (o primeiro .env, se houver)'", "(('listar ' + $pasta)"]) assert.ok(iso.includes(t), t);
  assert.match(iso, /-Projetos "\{11\}" -RaizDoDisco "\{12\}" -ArquivoDoProjeto "\{13\}" -Outras "\{14\}"/);
  assert.match(iso, /\$unidade -ne \$env:SystemDrive/, 'a raiz do disco do sistema fica fora (Usuários leem o C:)');
  assert.match(iso, /\.GetNewClosure\(\)/, 'cada pasta extra é tentada com o próprio caminho');
  assert.ok(!/Get-Content[^\n]*\$ArquivoDoProjeto|Write-Host[^\n]*\$b\b/.test(iso), 'nunca imprime o conteúdo do arquivo de projeto');
  assert.match(iso, /\$Estado, \$Projetos\)\) \{/, 'a limpeza do arquivo de teste inclui a pasta dos projetos');
  // parecer da Asuna (14/12): recusa por caminho errado não prova nada
  assert.match(iso, /while \(\$causa\.InnerException\)/, 'olha a exceção de dentro (MethodInvocationException embrulha a do .NET)');
  assert.match(iso, /'ItemNotFoundException', 'DirectoryNotFoundException', 'FileNotFoundException', 'DriveNotFoundException'\)\) \{ return @\(\$true, \('INCONCLUSIVO: não achou o caminho/);
  assert.match(iso, /\$a\.Count -gt 2 -and \$a\[2\] -and \$detalheTexto -like 'INCONCLUSIVO:\*'\) \{\n\s+Registrar \$a\[0\] 'recusado pelo Windows' 'não achou' \$false/, 'nos alvos conferidos pelo Administrador, não achou é FALHA');
  assert.equal((iso.match(/\}(?:\.GetNewClosure\(\))?, \$true\)/g) || []).length, 5, 'as 5 tentativas do disco dos projetos levam a marca');
});
await test('[D] o fechamento de arquivos do worker continua o mesmo (a lista copiada pelo ativar-worker.ps1 não mudou)', () => {
  const bloco = ativar.match(/\$ARQUIVOS_DO_WORKER\s*=\s*@\(([\s\S]*?)\)/);
  assert.equal([...bloco[1].matchAll(/'([^']+)'/g)].length, 13); // 10 + caminhoSeguro, copiaNaHora e detectorCopia (cópia na hora, 14/12)
});

console.log(`\n${passed} passaram, ${failures.length} falharam${pulados ? `, ${pulados} pulado(s)` : ''}.`);
process.exit(failures.length ? 1 : 0);
