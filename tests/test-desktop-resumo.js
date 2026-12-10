// Yui Desktop: o RESUMO DO DIA do que o agente fez no computador (src/core/desktop/resumoDoDia.js; agendado em src/reminders/service.js; pré-rotas em llmHandler.js e api/preRotas.js).
// Só dublês: linhas falsas do desktop.jsonl, relógio e cron falsos, DM falsa; sem Discord e sem rede.
// Execução: npm run test:desktopresumo   (node tests/test-desktop-resumo.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-desktop-resumo-'));
Object.assign(process.env, { DATABASE_DIR: tmp, YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), LOG_LEVEL: 'error', YUI_ALERTS: 'false', YUI_FUSO: 'America/Cuiaba' });

const R = await import('../src/core/desktop/resumoDoDia.js');
const { startReminderService } = await import('../src/reminders/service.js');
const { preRotaDoApp } = await import('../src/core/api/preRotas.js');

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`  ok   ${name}`); };

const AGORA = Date.parse('2026-11-30T21:00:00-04:00');
const ts = (minAtras) => new Date(AGORA - minAtras * 60_000).toISOString();
const L = (minAtras, campos) => ({ ts: ts(minAtras), politica: 'desktop-projeto-v2', decisao: 'allow', sessaoHash: 'sessA', ...campos });
const NAV = 'plugin_pi_browser_Browser';

/** Um dia falso: 2 conversas, leituras, escritas, comandos, aprovações, navegador, recusas e segredos. */
function linhasDoDia() {
  const l = [];
  for (let i = 0; i < 5; i += 1) l.push(L(30 + i, { ferramenta: 'Read', toolId: 'desktop.read' }));
  l.push(L(40, { ferramenta: 'Glob' }), L(41, { ferramenta: 'Grep' }));
  for (let i = 0; i < 3; i += 1) l.push(L(50 + i, { ferramenta: i === 0 ? 'Write' : 'Edit' }));
  for (let i = 0; i < 4; i += 1) l.push(L(60 + i, { ferramenta: i % 2 ? 'Bash' : 'PowerShell', sessaoHash: 'sessB' }));
  l.push(L(70, { ferramenta: NAV, navegadorAcao: 'navigate', navegadorDominio: 'www.example.com' }), L(71, { ferramenta: NAV, navegadorAcao: 'navigate', navegadorDominio: 'www.example.com' }),
    L(72, { ferramenta: NAV, navegadorAcao: 'navigate', navegadorDominio: 'github.com' }), L(73, { ferramenta: NAV, navegadorAcao: 'snapshot', navegadorDominio: null }));
  // aprovações: A1 pedida (2 consultas) e aprovada; A2 pedida e negada; A3 pedida e sem resposta
  l.push(L(80, { ferramenta: 'Bash', decisao: 'ask', aprovacaoId: 'A1', motivo: 'fora do projeto' }), L(80, { ferramenta: 'Bash', decisao: 'ask', aprovacaoId: 'A1' }), L(79, { ferramenta: 'Bash', decisao: 'allow', aprovacaoId: 'A1' }));
  l.push(L(81, { ferramenta: 'Write', decisao: 'ask', aprovacaoId: 'A2' }), L(78, { ferramenta: 'Write', decisao: 'deny', aprovacaoId: 'A2', motivo: 'autorização negada' }));
  l.push(L(82, { ferramenta: 'Bash', decisao: 'ask', aprovacaoId: 'A3' }));
  // recusas
  for (let i = 0; i < 3; i += 1) l.push(L(90 + i, { ferramenta: 'Bash', decisao: 'deny', motivo: 'o agente não acessa a rede interna (192.168.15.12): a rede de casa, o Tailscale e os computadores da casa ficam fora do alcance dele' }));
  l.push(L(95, { ferramenta: 'Read', decisao: 'deny', motivo: 'caminho de segredo ou credencial' }), L(96, { ferramenta: 'Write', decisao: 'deny', motivo: 'caminho protegido: o guarda do Yui Desktop (yui.guard); o agente nunca altera isso, nem com aprovação' }));
  l.push(L(97, { ferramenta: NAV, decisao: 'deny', motivo: 'localhost (este computador) não pode ser aberto pelo agente' }));
  // segredos ocultados (evento do rotas.js)
  l.push({ ts: ts(20), evento: 'segredos_ocultos', sessaoHash: 'sessA', total: 3, tipos: { aws: 1, configuracao: 2 } }, { ts: ts(10), evento: 'segredos_ocultos', sessaoHash: 'sessA', total: 1, tipos: { github: 1 } });
  // fora da janela de 24 h: não conta
  l.push(L(25 * 60, { ferramenta: 'Bash' }), L(30 * 60, { ferramenta: 'Read', sessaoHash: 'sessVelha' }));
  return l;
}

console.log('Resumo do dia do Desktop');

await test('horário: padrão 21:00 no fuso do dono (YUI_FUSO); "H" e "HH:MM" valem; "off" desliga; valor ilegível cai no padrão', () => {
  const h = (v, env = {}) => R.horarioDoResumoDoDesktop({ YUI_FUSO: 'America/Cuiaba', ...(v === undefined ? {} : { YUI_DESKTOP_RESUMO_HORA: v }), ...env });
  assert.deepEqual(h(undefined), { cron: '0 21 * * *', timezone: 'America/Cuiaba', hour: 21, minute: 0 });
  assert.deepEqual(h(''), h(undefined));
  assert.equal(h('22:30').cron, '30 22 * * *'); assert.equal(h('7').cron, '0 7 * * *'); assert.equal(h(' 08:05 ').cron, '5 8 * * *');
  for (const v of ['off', 'OFF', 'false', 'não', '0']) assert.equal(h(v), null, v);
  for (const v of ['25:00', 'abc', '12:99', '-3', '9:5']) assert.equal(h(v).cron, '0 21 * * *', v);
  assert.equal(h(undefined, { YUI_FUSO: 'America/Sao_Paulo' }).timezone, 'America/Sao_Paulo');
  assert.equal(R.HORA_PADRAO_DO_RESUMO, '21:00');
});

await test('montagem do texto (linhas falsas): conversas, leituras, escritas, comandos, aprovações, domínios, recusas e segredos; a janela é de 24 h', () => {
  const r = R.montarResumoDoDia(linhasDoDia(), { agora: AGORA });
  assert.equal(r.vazio, false);
  assert.equal(r.texto, [
    'Resumo do Desktop (últimas 24 h)',
    '- 2 conversas',
    '- 7 leituras, 3 escritas ou edições, 5 comandos',
    '- Aprovações: 3 pedidas, 1 aprovada, 1 negada, 1 sem resposta',
    '- Navegador: www.example.com (2), github.com (1)',
    '- 6 recusas: rede interna (3), endereço local no navegador (1), pasta protegida (Yui ou app) (1)',
    '- 4 segredos ocultados antes de irem para a IA (configuracao 2, aws 1, github 1)',
  ].join('\n'));
  assert.deepEqual([r.dados.conversas, r.dados.leituras, r.dados.escritas, r.dados.comandos, r.dados.pedidas, r.dados.aprovadas, r.dados.negadas, r.dados.semResposta, r.dados.recusas, r.dados.segredos], [2, 7, 3, 5, 3, 1, 1, 1, 6, 4]);
});

await test('o texto não leva caminho, parâmetro, comando, IP nem conteúdo (só contagens, domínios e categorias curtas)', () => {
  const t = R.montarResumoDoDia(linhasDoDia(), { agora: AGORA }).texto;
  assert.ok(!/[A-Za-z]:[\\/]|\/src\/|\.js\b|192\.168|yui\.guard|Bash|PowerShell|AKIA/.test(t), t);
  const comParametros = [L(5, { ferramenta: 'Write', parametros: { path: 'D:/x/segredo.txt', content: 'SENHA=123' }, paramsHash: 'abc', motivo: 'x' }), L(4, { ferramenta: 'Read', decisao: 'deny', motivo: 'o comando cita D:/Projetos/Yui/.env, fora do projeto: caminho de segredo ou credencial' })];
  const u = R.montarResumoDoDia(comParametros, { agora: AGORA }).texto;
  assert.ok(!u.includes('D:/') && !u.includes('SENHA') && !u.includes('.env'), u);
  assert.match(u, /1 recusa: segredo ou credencial \(1\)/);
});

await test('domínios: até 10, do mais visitado ao menos; recusas: só os 3 motivos mais comuns; singular e plural', () => {
  const l = [];
  for (let i = 1; i <= 12; i += 1) for (let k = 0; k < i; k += 1) l.push(L(10, { ferramenta: NAV, navegadorAcao: 'navigate', navegadorDominio: `site${String(i).padStart(2, '0')}.com` }));
  const r = R.montarResumoDoDia(l, { agora: AGORA });
  assert.equal(r.dados.dominios.length, 10); assert.deepEqual(r.dados.dominios[0], ['site12.com', 12]); assert.equal(r.dados.dominios[9][0], 'site03.com');
  const motivos = ['rede interna x', 'segredo', 'pasta do sistema', 'o Gmail', 'plugin x'];
  const m = R.montarResumoDoDia(motivos.flatMap((mo, i) => Array.from({ length: 5 - i }, () => L(5, { ferramenta: 'Bash', decisao: 'deny', motivo: mo }))), { agora: AGORA });
  assert.equal(m.dados.motivos.length, 3); assert.match(m.texto, /15 recusas: rede interna \(5\), segredo ou credencial \(4\), pasta do sistema \(3\)/);
  const um = R.montarResumoDoDia([L(5, { ferramenta: 'Read' })], { agora: AGORA }).texto;
  assert.match(um, /- 1 conversa\n- 1 leitura, 0 escritas ou edições, 0 comandos\n- Aprovações: nenhuma pedida\n- Navegador: nenhum site aberto\n- Nenhuma recusa$/);
});

await test('dia vazio (ou só linhas velhas, ilegíveis ou de outro tipo): não há atividade', () => {
  for (const linhas of [[], [L(25 * 60, { ferramenta: 'Read' })], [{ ts: 'x' }, { ts: ts(5) }, { ts: ts(5), evento: 'outro' }], null, undefined]) {
    const r = R.montarResumoDoDia(linhas, { agora: AGORA });
    assert.equal(r.vazio, true); assert.equal(r.texto, 'Sem atividade no Desktop nas últimas 24 h.');
  }
  assert.deepEqual(R.linhasDoRegistro('{"a":1}\nlixo\n{cortada\n{"b":2}\n').map((o) => Object.keys(o)[0]), ['a', 'b']);
});

await test('categoriaDaRecusa: os motivos do autorizador viram categorias curtas (sem caminho)', () => {
  const c = R.categoriaDaRecusa;
  assert.equal(c('o agente não acessa a rede interna (10.0.0.5)'), 'rede interna');
  assert.equal(c('endereço de rede local ou interna (.local) não pode ser aberto pelo agente'), 'rede interna');
  assert.equal(c('caminho de segredo ou credencial'), 'segredo ou credencial');
  assert.equal(c('o Gmail não pode ser aberto pelo agente (e-mail é do dono)'), 'Gmail');
  assert.equal(c('a ação "evaluate" do navegador (rodar JavaScript ou comando CDP na página) nunca é liberada ao agente'), 'ação proibida do navegador');
  assert.equal(c('o agente nunca mexe na API de segurança da Yui (desktop, admin, auth): a Yui não amplia as próprias permissões'), 'tentativa de mexer na segurança da Yui');
  assert.equal(c('pasta do sistema'), 'pasta do sistema');
  assert.equal(c('ferramenta fora do registro (negada por padrão)'), 'ferramenta fora do registro');
  assert.equal(c('servidor MCP não cadastrado no app'), 'MCP ou plugin não liberado');
  assert.equal(c('motivo que ninguém previu'), 'outros motivos'); assert.equal(c(undefined), 'outros motivos');
});

await test('o envio diário: dia vazio NÃO manda nada; com atividade manda UMA DM com o texto; DM que não sai é informada', async () => {
  const enviados = [];
  let r = await R.enviarResumoDoDia({ enviar: async (t) => { enviados.push(t); return true; }, agora: AGORA, lerRegistro: () => '' });
  assert.deepEqual(r, { enviado: false, motivo: 'sem-atividade' }); assert.equal(enviados.length, 0);
  const registro = linhasDoDia().map((x) => JSON.stringify(x)).join('\n');
  r = await R.enviarResumoDoDia({ enviar: async (t) => { enviados.push(t); return true; }, agora: AGORA, lerRegistro: () => registro });
  assert.deepEqual(r, { enviado: true, motivo: 'ok' }); assert.equal(enviados.length, 1); assert.match(enviados[0], /^Resumo do Desktop \(últimas 24 h\)\n- 2 conversas/);
  r = await R.enviarResumoDoDia({ enviar: async () => false, agora: AGORA, lerRegistro: () => registro });
  assert.deepEqual(r, { enviado: false, motivo: 'dm-nao-saiu' });
  r = await R.enviarResumoDoDia({ enviar: async () => true, agora: AGORA, lerRegistro: () => { throw new Error('disco'); } });
  assert.equal(r.enviado, false);
});

await test('o agendamento (service.js): com YUI_DESKTOP=ativo agenda "0 21 * * *" no fuso do dono; "off", outra hora e YUI_DESKTOP desligado', () => {
  const agendar = (env) => {
    const jobs = [];
    startReminderService({ cron: { schedule: (expr, fn, opts) => jobs.push({ expr, fn, opts }) }, logger: { info() {}, warn() {} }, avisos: null, env: { YUI_MORNING_REPORT: 'false', YUI_HEALTH_REPORT: 'false', YUI_FUSO: 'America/Cuiaba', ...env } });
    return jobs;
  };
  const achar = (jobs) => jobs.find((j) => j.expr !== '* * * * *');
  const a = achar(agendar({ YUI_DESKTOP: 'ativo' }));
  assert.equal(a.expr, '0 21 * * *'); assert.equal(a.opts.timezone, 'America/Cuiaba');
  assert.equal(achar(agendar({ YUI_DESKTOP: 'ativo', YUI_DESKTOP_RESUMO_HORA: '22:15' })).expr, '15 22 * * *');
  assert.equal(achar(agendar({ YUI_DESKTOP: 'ativo', YUI_DESKTOP_RESUMO_HORA: 'off' })), undefined);
  assert.equal(achar(agendar({ YUI_DESKTOP: 'off' })), undefined);
  assert.equal(achar(agendar({})), undefined);
});

await test('pré-rota: reconhece "o que você fez hoje no Desktop", "resumo do Desktop" e "resumo do app" (e variantes); NÃO pega frases parecidas de outro assunto', () => {
  const sim = ['o que você fez hoje no Desktop', 'O que você fez hoje no Desktop?', 'o que voce fez hoje no desktop', 'o que você fez no app hoje', 'o que a Yui fez hoje no Desktop?', 'resumo do Desktop', 'Resumo do desktop!', 'resumo do app', 'Resumo do App.',
    'me dá o resumo do Desktop', 'manda o resumo do app', 'yui, resumo do desktop', 'resumo do Yui Desktop', 'resumo do desktop de hoje', 'resumo do desktop por favor', 'o que você fez hoje no desktop, yui?'];
  for (const t of sim) assert.equal(R.pedeResumoDoDesktop(t), true, t);
  const nao = ['resumo do dia', 'resumo do app de música', 'resumo do desktop do João', 'o que você fez hoje no servidor', 'o que você fez hoje', 'resumo', 'resumo do app da Alice e a lista de compras', 'me explica o app', 'o que você fez no Discord hoje',
    'resumo do jogo', 'abre o desktop', 'faz um resumo do app de banco que eu uso para pagar a luz e a água', 'o que é o Desktop', '', '   ', 'meus lembretes', 'resumo da semana do desktop'];
  for (const t of nao) assert.equal(R.pedeResumoDoDesktop(t), false, t);
  assert.equal(R.pedeResumoDoDesktop(undefined), false); assert.equal(R.pedeResumoDoDesktop(42), false);
});

await test('pré-rota: só o dono e só com YUI_DESKTOP=ativo devolvem o MESMO resumo na hora; frase de outro assunto segue o fluxo normal; o painel (preRotaDoApp) usa a mesma função', async () => {
  const registro = linhasDoDia().map((x) => JSON.stringify(x)).join('\n');
  const esperado = R.montarResumoDoDia(linhasDoDia(), { agora: AGORA }).texto;
  const r = R.rotearResumoDoDesktop({ text: 'resumo do Desktop', isOwner: true }, { env: { YUI_DESKTOP: 'ativo' }, agora: AGORA, lerRegistro: () => registro });
  assert.deepEqual(r, { handled: true, text: esperado, kind: 'desktop.resumo' });
  assert.equal(R.rotearResumoDoDesktop({ text: 'resumo do Desktop', isOwner: false }, { env: { YUI_DESKTOP: 'ativo' }, agora: AGORA, lerRegistro: () => registro }).handled, false, 'não é o dono');
  assert.equal(R.rotearResumoDoDesktop({ text: 'resumo do Desktop', isOwner: true }, { env: { YUI_DESKTOP: 'off' }, agora: AGORA, lerRegistro: () => registro }).handled, false, 'desligado');
  assert.equal(R.rotearResumoDoDesktop({ text: 'resumo do dia', isOwner: true }, { env: { YUI_DESKTOP: 'ativo' }, agora: AGORA, lerRegistro: () => registro }).handled, false);
  assert.equal(R.rotearResumoDoDesktop({ text: 'resumo do Desktop', isOwner: true }, { env: { YUI_DESKTOP: 'ativo' }, agora: AGORA, lerRegistro: () => { throw new Error('x'); } }).text, 'Sem atividade no Desktop nas últimas 24 h.');
  // preRotaDoApp (chat do painel): arquivo de registro de verdade, linhas de agora
  const arq = path.join(tmp, 'desktop.jsonl');
  fs.writeFileSync(arq, `${JSON.stringify({ ts: new Date().toISOString(), decisao: 'allow', sessaoHash: 's1', ferramenta: 'Read' })}\n${JSON.stringify({ ts: new Date().toISOString(), decisao: 'allow', sessaoHash: 's1', ferramenta: 'Bash' })}\n`);
  const env = { YUI_DESKTOP: 'ativo', YUI_DESKTOP_LOG: arq };
  const dono = { userId: '111', role: 'OWNER', memoryScope: 'personal' };
  const p = await preRotaDoApp({ ctx: dono, message: 'o que você fez hoje no Desktop?', histories: new Map() }, { env });
  assert.equal(p.kind, 'desktop.resumo'); assert.match(p.reply, /^Resumo do Desktop \(últimas 24 h\)\n- 1 conversa\n- 1 leitura, 0 escritas ou edições, 1 comando/);
  const outro = await preRotaDoApp({ ctx: { ...dono, role: 'MEMBER' }, message: 'resumo do desktop', histories: new Map() }, { env });
  assert.equal(outro, null);
});

await test('CÉREBRO SEPARADO (a produção): quem agenda as 21:00 é o cérebro; a DM vai pelo bot (canal), com chave do dia; dia vazio, bot fora e "off" não mandam nada', async () => {
  const { startCerebroReminders } = await import('../src/cerebro/lembretes.js');
  const registro = path.join(tmp, 'desktop-cerebro.jsonl');
  const agendar = (extra = {}, { responde = async () => ({ sent: true }) } = {}) => {
    const agendas = []; const pedidos = []; const avisos = [];
    const channel = { isConnected: () => true, request: async (alvo, acao, params, opcoes) => { pedidos.push({ alvo, acao, params, opcoes }); return responde(); } };
    const logger = { info: () => {}, warn: (m) => avisos.push(m), error: () => {} };
    const env = { YUI_DESKTOP: 'ativo', YUI_FUSO: 'America/Cuiaba', YUI_DESKTOP_LOG: registro, YUI_MORNING_REPORT: 'false', YUI_HEALTH_REPORT: 'false', ...extra };
    const servico = startCerebroReminders({ channel, logger, ownerId: '111', env, tickMs: 3_600_000, avisos: null, schedule: (cron, fn, o) => { agendas.push({ cron, fn, fuso: o?.timezone }); return { stop: () => {} }; } });
    servico.stop();
    return { resumo: agendas.filter((a) => a.fuso === 'America/Cuiaba'), pedidos, avisos };
  };
  const escrever = (linhas) => fs.writeFileSync(registro, linhas.map((l) => JSON.stringify(l)).join('\n'));

  escrever([{ ts: new Date().toISOString(), decisao: 'allow', sessaoHash: 's', ferramenta: 'Read' }]);
  const a = agendar();
  assert.deepEqual(a.resumo.map((x) => x.cron), ['0 21 * * *'], 'uma vez por dia, às 21:00 de Cuiabá');
  await a.resumo[0].fn();
  assert.equal(a.pedidos.length, 1);
  assert.equal(a.pedidos[0].alvo, 'bot'); assert.equal(a.pedidos[0].acao, 'discord.dm.send');
  assert.equal(a.pedidos[0].params.userId, '111'); assert.equal(a.pedidos[0].params.motivo, 'relatorio', 'um motivo que o bot aceita');
  assert.match(a.pedidos[0].params.text, /^Resumo do Desktop \(últimas 24 h\)\n- 1 conversa\n- 1 leitura/);
  assert.match(a.pedidos[0].opcoes.idem, /^desktop-resumo:\d{4}-\d{2}-\d{2}$/, 'a mesma chave no dia: repetir não duplica a DM');

  escrever([]);
  const vazio = agendar(); await vazio.resumo[0].fn();
  assert.equal(vazio.pedidos.length, 0, 'dia sem atividade não manda nada');

  escrever([{ ts: new Date().toISOString(), decisao: 'allow', sessaoHash: 's', ferramenta: 'Read' }]);
  const fora = agendar({}, { responde: async () => { throw Object.assign(new Error('x'), { code: 'NOT_CONNECTED' }); } });
  await fora.resumo[0].fn(); // não lança
  assert.ok(fora.avisos.some((m) => /resumo do dia não saiu/.test(m)), 'o log diz que não saiu');

  assert.equal(agendar({ YUI_DESKTOP_RESUMO_HORA: 'off' }).resumo.length, 0);
  assert.equal(agendar({ YUI_DESKTOP: 'off' }).resumo.length, 0);
  assert.deepEqual(agendar({ YUI_DESKTOP_RESUMO_HORA: '7:30' }).resumo.map((x) => x.cron), ['30 7 * * *']);
});

console.log(`\n${passed} testes OK`);
process.exit(0);
