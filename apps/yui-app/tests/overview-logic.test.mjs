// Testes da lógica da Visão Geral do painel (sem React e sem rede). Execução: npm test (dentro de apps/yui-app)
import test from 'node:test';
import assert from 'node:assert/strict';
import { RECONEXOES_DIA, RECONEXOES_PICO_HORA, RESPOSTAS_PARA_GRAFICO, alertasDoDiagnostico, buildAlerts, chartBars, describeEvent, formatUptime, greetingFor, groupEvents, corDoMedidor, medidorDeUso, nivelDoServidor, nomeDaUnidade, percent, piorNivel, estadoDoNivel, estadoDosAlertas, rotuloDosAlertas, textoDosLimites, relativeTime, resumoDaVoz, resumoDasRespostas, systemSummary } from '../src/overviewLogic.ts';
import { TABS, tabVisible } from '../src/tabs.ts';

test('saudação por horário', () => {
  assert.equal(greetingFor(5), 'Bom dia');
  assert.equal(greetingFor(11), 'Bom dia');
  assert.equal(greetingFor(12), 'Boa tarde');
  assert.equal(greetingFor(17), 'Boa tarde');
  assert.equal(greetingFor(18), 'Boa noite');
  assert.equal(greetingFor(0), 'Boa noite');
  assert.equal(greetingFor(4), 'Boa noite');
  assert.equal(greetingFor(Number.NaN), 'Olá');
});

test('tempo ligada', () => {
  assert.equal(formatUptime(90), '1min');
  assert.equal(formatUptime(5400), '1h 30min');
  assert.equal(formatUptime(93784), '1d 2h');
  assert.equal(formatUptime(null), '—');
  assert.equal(formatUptime(-1), '—');
  assert.equal(formatUptime(undefined), '—');
});

test('percentual e nível de RAM/disco livres', () => {
  assert.equal(percent(1024, 4096), 25);
  assert.equal(percent(0, 4096), 0);
  assert.equal(percent(5000, 4096), 100);
  assert.equal(percent(null, 4096), null);
  assert.equal(percent(10, 0), null);
  // Fase 1 do painel (R10): o nível vem do SERVIDOR (os limites do alerta por DM); o app só traduz, sem regra própria de porcentagem.
  assert.equal(nivelDoServidor('ok'), 'ok');
  assert.equal(nivelDoServidor('atencao'), 'warn');
  assert.equal(nivelDoServidor('critico'), 'danger');
  assert.equal(nivelDoServidor(null), 'unknown', 'servidor antigo ou limite desligado: sem cor');
  assert.equal(nivelDoServidor('qualquer'), 'unknown');
  assert.equal(piorNivel('ok', 'danger'), 'danger');
  assert.equal(piorNivel('warn', 'ok'), 'warn');
  assert.equal(piorNivel('unknown', 'ok'), 'ok');
  assert.equal(piorNivel('unknown', 'unknown'), 'unknown');
});

test('"há quanto tempo"', () => {
  const now = Date.parse('2026-11-10T20:00:00Z');
  assert.equal(relativeTime('2026-11-10T19:59:30Z', now), 'agora');
  assert.equal(relativeTime('2026-11-10T19:55:00Z', now), 'há 5 min');
  assert.equal(relativeTime('2026-11-10T17:00:00Z', now), 'há 3 h');
  assert.equal(relativeTime('2026-11-08T20:00:00Z', now), 'há 2 d');
  assert.equal(relativeTime('2026-11-10T21:00:00Z', now), 'agora', 'relógio adiantado não vira número negativo');
  assert.equal(relativeTime('lixo', now), '—');
  assert.equal(relativeTime(null, now), '—');
});

test('eventos da auditoria em texto simples', () => {
  assert.equal(describeEvent('api.chat').label, 'Conversa pelo app');
  assert.equal(describeEvent('agent.tool.denied').tone, 'bad');
  assert.equal(describeEvent('auth.login.fail').tone, 'bad');
  assert.equal(describeEvent('admin.follow.youtube.liveMode').label, 'Modo do aviso de transmissão alterado');
  assert.equal(describeEvent('admin.algo.novo').label, 'Ajuste feito no painel', 'prefixo conhecido');
  assert.equal(describeEvent('dev.run.start').label, 'Módulo de código');
  assert.equal(describeEvent('evento.desconhecido').label, 'Evento.desconhecido', 'sem tradução: mostra o próprio nome');
  assert.equal(describeEvent('evento.desconhecido').exato, false, 'fora do dicionário: a Auditoria mostra o identificador ao lado');
  assert.equal(describeEvent('').label, 'Evento');
});

test('frase de estado diz a verdade', () => {
  const ok = systemSummary({ discordOnline: true, aiOk: true, hostLevel: 'ok' });
  assert.equal(ok.ok, true);
  assert.match(ok.text, /funcionando normalmente/);
  assert.equal(systemSummary({ discordOnline: true, aiOk: null, hostLevel: 'unknown' }).ok, true, 'sem leitura da IA não afirma problema');
  // Sem leitura nunca é verde nem promete "tudo operacional".
  for (const [aiOk, hostLevel] of [[null, 'ok'], [true, 'unknown'], [null, 'unknown']]) {
    const r = systemSummary({ discordOnline: true, aiOk, hostLevel });
    assert.equal(r.estado, 'sem-leitura');
    assert.doesNotMatch(r.text, /funcionando normalmente|Todos os sistemas/);
  }
  assert.match(systemSummary({ discordOnline: true, aiOk: null, hostLevel: 'ok' }).text, /sem leitura da IA/);
  assert.equal(systemSummary({ discordOnline: true, aiOk: null, hostLevel: 'ok', alertas: [{ level: 'warn' }] }).estado, 'aviso');
  assert.equal(systemSummary({ discordOnline: false, aiOk: null, hostLevel: 'unknown' }).estado, 'problema');
  assert.match(systemSummary({ discordOnline: true, aiOk: true, hostLevel: 'warn' }).text, /perto do limite/);
  const bad = systemSummary({ discordOnline: false, aiOk: false, hostLevel: 'danger' });
  assert.equal(bad.ok, false);
  assert.match(bad.text, /Discord está desconectado, nenhum provedor de IA está disponível e o computador/);
  assert.match(systemSummary({ discordOnline: false, aiOk: true, hostLevel: 'ok' }).text, /^Preciso de atenção: o Discord está desconectado\.$/);
  // Com aviso no cartão de alertas, a frase do topo não diz "todos operacionais".
  assert.equal(systemSummary({ discordOnline: true, aiOk: true, hostLevel: 'ok', alertas: [{ level: 'warn' }] }).text, 'Estou funcionando, mas há 1 aviso nos alertas abaixo.');
  assert.match(systemSummary({ discordOnline: true, aiOk: true, hostLevel: 'ok', alertas: [{ level: 'warn' }, { level: 'warn' }, { level: 'warn' }] }).text, /há 3 avisos/);
  assert.doesNotMatch(systemSummary({ discordOnline: true, aiOk: true, hostLevel: 'ok', alertas: [{ level: 'warn' }, { level: 'warn' }] }).text, /Todos os sistemas/);
});

test('resumo do topo depende dos alertas, em 3 cores (etapa 1)', () => {
  const base = { discordOnline: true, aiOk: true, hostLevel: 'ok' };
  assert.equal(systemSummary({ ...base }).estado, 'ok');
  assert.equal(systemSummary({ ...base, alertas: [] }).estado, 'ok');
  assert.equal(systemSummary({ ...base, alertas: [{ level: 'warn' }] }).estado, 'aviso');
  const vermelho = systemSummary({ ...base, alertas: [{ level: 'warn' }, { level: 'danger' }] });
  assert.equal(vermelho.estado, 'problema');
  assert.equal(vermelho.ok, false, 'nunca "tudo ok" com alerta vermelho');
  assert.doesNotMatch(vermelho.text, /funcionando normalmente|Todos os sistemas/);
  assert.match(vermelho.text, /há 1 problema nos alertas abaixo/);
  assert.match(systemSummary({ ...base, alertas: [{ level: 'danger' }, { level: 'danger' }] }).text, /há 2 problemas/);
  // Problema medido direto continua vermelho, com o texto próprio.
  assert.equal(systemSummary({ ...base, discordOnline: false }).estado, 'problema');
  assert.equal(estadoDosAlertas([]), 'ok');
  assert.equal(estadoDosAlertas([{ level: 'warn' }]), 'aviso');
  assert.equal(estadoDosAlertas([{ level: 'warn' }, { level: 'danger' }]), 'problema');
  assert.equal(rotuloDosAlertas([{ level: 'warn' }]), '1 aviso');
  assert.equal(rotuloDosAlertas([{ level: 'warn' }, { level: 'warn' }]), '2 avisos');
  assert.equal(rotuloDosAlertas([{ level: 'danger' }]), '1 problema');
  assert.equal(rotuloDosAlertas([{ level: 'danger' }, { level: 'danger' }]), '2 problemas');
  assert.equal(rotuloDosAlertas([{ level: 'warn' }, { level: 'danger' }]), '2 alertas');
});

test('nível vira estado de 3 vias: sem leitura nunca é verde', () => {
  assert.equal(estadoDoNivel('unknown'), 'sem-leitura');
  assert.equal(estadoDoNivel('ok'), 'ok');
  assert.equal(estadoDoNivel('warn'), 'aviso');
  assert.equal(estadoDoNivel('danger'), 'problema');
});

test('abas: Visão Geral e Admin só para o dono; a aba Código foi removida', () => {
  assert.equal(TABS[0].key, 'home');
  assert.equal(tabVisible('home', {}), false);
  assert.equal(tabVisible('home', { showAdmin: true }), true);
  assert.equal(tabVisible('admin', { showAdmin: false }), false);
  assert.equal(TABS.some((t) => t.key === 'code'), false, 'a aba Código não existe mais');
  assert.equal(tabVisible('chat', {}), true);
  assert.equal(tabVisible('memory', {}), true);
  assert.equal(tabVisible('status', {}), true);
});

test('eventos iguais seguidos viram uma linha com contagem, sem perder a hora do mais recente', () => {
  const g = groupEvents([
    { ts: '2026-11-10T20:00:00Z', event: 'dev.tool' },
    { ts: '2026-11-10T19:59:00Z', event: 'dev.run.start' },
    { ts: '2026-11-10T19:58:00Z', event: 'dev.tool' },
    { ts: '2026-11-10T19:50:00Z', event: 'auth.login.ok' },
    { ts: '2026-11-10T19:40:00Z', event: 'dev.tool' },
  ]);
  assert.deepEqual(g.map((x) => [x.label, x.count]), [['Módulo de código', 3], ['Login no painel', 1], ['Módulo de código', 1]]);
  assert.equal(g[0].ts, '2026-11-10T20:00:00Z');
  assert.deepEqual(groupEvents([]), []);
});

test('leitura da saúde do computador: converte as unidades e nunca lança', async () => {
  const root = new URL('../../../src/core/api/admin.js', import.meta.url);
  const { readHostStats } = await import(root.href);
  const MB = 1024 * 1024;
  const GB = 1024 * MB;
  const osFake = { platform: () => 'win32', totalmem: () => 4096 * MB, freemem: () => 1024 * MB };
  const fsFake = { statfsSync: () => ({ blocks: 100 * (GB / 4096), bavail: 25 * (GB / 4096), bsize: 4096 }) };
  // Fase 1 do painel (R10): o disco é medido na pasta dos dados (a mesma do alerta por DM) e `alerta` traz os limites do cofre e o nível pela mesma regra.
  const env = { YUI_ALERTA_DISCO_GB: '30', YUI_ALERTA_RAM_MB: '600' };
  const medidas = [];
  const fsDados = { existsSync: (p) => p === 'D:/yui-dados', statfsSync: (p) => { medidas.push(p); return fsFake.statfsSync(); } };
  const r = readHostStats({ osImpl: osFake, fsImpl: fsDados, cwd: 'C:/Yui', env: { ...env, DATABASE_DIR: 'D:/yui-dados' } });
  assert.deepEqual(medidas, ['D:/yui-dados'], 'mede a pasta dos dados, como o alerta');
  assert.match(String(r.volume), /^D:[\\/]$/, 'só a raiz da unidade, nunca o caminho');
  assert.deepEqual(r.alerta, { discoLivreMinGB: 30, ramLivreMinMB: 600, ramMinutos: 5, nivelDisco: 'critico', nivelRam: 'atencao' }, '25 GB < 30 = crítico; 1024 MB < 2 x 600 = atenção');
  const semDados = readHostStats({ osImpl: osFake, fsImpl: { existsSync: () => false, statfsSync: (p) => { medidas.push(p); return fsFake.statfsSync(); } }, cwd: 'C:/Yui', env: { DATABASE_DIR: 'X:/nao-existe' } });
  assert.equal(medidas.at(-1), 'C:/Yui', 'sem a pasta dos dados: a pasta de trabalho, como o alerta');
  assert.deepEqual(semDados.alerta, { discoLivreMinGB: 5, ramLivreMinMB: 400, ramMinutos: 5, nivelDisco: 'ok', nivelRam: 'ok' }, 'os padrões do alerta');
  const desligado = readHostStats({ osImpl: osFake, fsImpl: fsFake, cwd: 'C:/Yui', env: { YUI_ALERTA_DISCO_GB: '0', YUI_ALERTA_RAM_MB: '0' } });
  assert.deepEqual(desligado.alerta, { discoLivreMinGB: null, ramLivreMinMB: null, ramMinutos: 5, nivelDisco: null, nivelRam: null }, '0 desliga: sem nível, sem cor');
  const { alerta, volume, ...base } = readHostStats({ osImpl: osFake, fsImpl: fsFake, cwd: 'C:/Yui', env: {} });
  assert.deepEqual(base, { platform: 'win32', ramTotalMB: 4096, ramFreeMB: 1024, diskTotalGB: 100, diskFreeGB: 25 });
  const broken = { platform: () => 'linux', totalmem: () => { throw new Error('x'); }, freemem: () => { throw new Error('x'); } };
  const noDisk = { statfsSync: () => { throw new Error('sem permissão'); } };
  assert.deepEqual(readHostStats({ osImpl: broken, fsImpl: noDisk, env: {} }), { platform: 'linux', ramTotalMB: null, ramFreeMB: null, diskTotalGB: null, diskFreeGB: null, volume: null, alerta: { discoLivreMinGB: 5, ramLivreMinMB: 400, ramMinutos: 5, nivelDisco: null, nivelRam: null } });
});

test('gráfico de 24 h: altura proporcional, vazio sem inventar barra', () => {
  const s = [{ hour: '2026-11-11T10:00:00.000Z', count: 0 }, { hour: '2026-11-11T11:00:00.000Z', count: 2 }, { hour: '2026-11-11T12:00:00.000Z', count: 10 }, { hour: '2026-11-11T13:00:00.000Z', count: 1 }];
  const bars = chartBars(s);
  assert.deepEqual(bars.map((b) => b.heightPercent), [0, 20, 100, 10]);
  assert.equal(chartBars([{ hour: 'x', count: 1 }, { hour: 'y', count: 100 }])[0].heightPercent, 6); // mínimo visível
  assert.deepEqual(chartBars([{ hour: '2026-11-11T10:00:00.000Z', count: 0 }]).map((b) => b.heightPercent), [0]);
  assert.deepEqual(chartBars(null), []);
  assert.equal(chartBars([{ hour: 'lixo', count: 3 }])[0].label, '');
});

test('alertas só com o que foi medido', () => {
  assert.deepEqual(buildAlerts({ discordOnline: true, aiOk: true, hostLevel: 'ok', problems: { loginFail: 0, toolError: 0, toolDenied: 0, alertFail: 0 } }), []);
  assert.deepEqual(buildAlerts({ discordOnline: true, aiOk: null, hostLevel: 'unknown' }), []); // sem leitura da IA não afirma nada
  const a = buildAlerts({ discordOnline: false, aiOk: false, hostLevel: 'warn', problems: { loginFail: 1, toolError: 2, toolDenied: 0, alertFail: 1 } });
  assert.equal(a.length, 6);
  assert.equal(a[0].level, 'danger');
  assert.match(a.map((x) => x.text).join('|'), /1 tentativa de login recusada/);
  assert.match(a.map((x) => x.text).join('|'), /2 ferramentas com erro/);
  assert.equal(a.find((x) => /perto do limite/.test(x.text)).level, 'warn');
});

test('Início usa os mesmos motivos do Status: banco com nome, sem repetir Discord e IA, problema em vermelho, reconexões só em rajada', () => {
  assert.equal(RECONEXOES_PICO_HORA, 6); assert.equal(RECONEXOES_DIA, 40);
  assert.deepEqual(alertasDoDiagnostico(null), []);
  const a = alertasDoDiagnostico({
    motivos: [
      { codigo: 'banco-com-alerta', texto: 'Algum banco de dados tem alerta.' },
      { codigo: 'discord-fora', texto: 'O Discord está desconectado.' },
      { codigo: 'sem-provedor-de-ia', texto: 'Nenhum provedor de IA está disponível agora.' },
      { codigo: 'trava-perdida', texto: 'Uma trava de dono foi perdida.' },
      { codigo: 'trava-perdida', texto: 'repetido' },
      { codigo: 'erros-no-log', texto: 'Muitos erros\u0007 no log.' },
    ],
    bancosComAlerta: ['memory-discord'],
    reconexoesDoDiscord24h: 10,
    reconexoesPicoUmaHora: 6,
  });
  assert.deepEqual(a.map((x) => x.text), [
    'Banco de dados com alerta: memory-discord.',
    'Uma trava de dono foi perdida.',
    'Muitos erros no log.',
    '6 reconexões do Discord numa mesma hora (a rede da máquina da Yui pode estar instável).',
  ]);
  assert.deepEqual(a.map((x) => x.level), ['warn', 'danger', 'warn', 'warn']);
  assert.deepEqual(alertasDoDiagnostico({ motivos: [], reconexoesDoDiscord24h: 18, reconexoesPicoUmaHora: 2 }), [], 'retomadas de rotina espalhadas não avisam');
  // buildAlerts junta os do diagnóstico depois dos medidos direto, e o badge deixa de dizer "Tudo certo".
  const b = buildAlerts({ discordOnline: true, aiOk: true, hostLevel: 'ok', diagnostico: { motivos: [{ codigo: 'banco-com-alerta', texto: 'x' }], bancosComAlerta: ['memory-discord'] } });
  assert.equal(b.length, 1);
  assert.match(b[0].text, /memory-discord/);
});

test('atividade recente: nomes internos da segurança viram frases', () => {
  assert.equal(describeEvent('policy.evaluate').label, 'Permissão conferida');
  assert.equal(describeEvent('policy.violation').tone, 'bad');
  assert.equal(describeEvent('policy.algo.novo').label, 'Verificação de segurança', 'prefixo conhecido');
  assert.equal(describeEvent('auth.discord.verify.fail').tone, 'bad');
  assert.equal(describeEvent('auth.discord.request').label, 'Chave de entrada pedida pelo Discord');
  assert.equal(describeEvent('reminder.fire').label, 'Lembrete enviado');
});

test('gráfico de respostas: com poucas respostas vira uma frase; cartão de voz a partir das sessões do Rádio', () => {
  assert.equal(RESPOSTAS_PARA_GRAFICO, 5);
  const vazio = chartBars([{ hour: '2026-11-11T10:00:00', count: 0 }]);
  assert.equal(resumoDasRespostas(vazio), 'Nenhuma resposta da IA nas últimas 24 h.');
  const uma = chartBars([{ hour: '2026-11-11T10:00:00', count: 0 }, { hour: '2026-11-11T20:00:00', count: 1 }, { hour: '2026-11-11T21:00:00', count: 0 }]);
  assert.equal(resumoDasRespostas(uma), '1 resposta da IA nas últimas 24 h (a última por volta das 20h).');
  assert.match(resumoDasRespostas(chartBars([{ hour: '2026-11-11T09:00:00', count: 3 }])), /^3 respostas da IA/);
  assert.equal(resumoDaVoz(null).level, 'unknown');
  assert.deepEqual(resumoDaVoz([]), { level: 'ok', text: 'Fora dos canais de voz agora.' });
  const em = resumoDaVoz([{ guildName: 'GTA BR', voiceChannel: 'Geral', connected: true, current: { title: 'Rádio\nLos Santos' } }, { guildName: 'Outro', voiceChannel: 'x', connected: true }]);
  assert.equal(em.level, 'ok');
  assert.equal(em.text, 'Em chamada: GTA BR · Geral (+1). Tocando: Rádio Los Santos');
  assert.equal(resumoDaVoz([{ guildName: 'GTA BR', voiceChannel: null, connected: false }]).level, 'warn');
});

test('saúde do computador: a barra mostra o que está EM USO (disco 91% livre = barra de 9%), o texto diz o livre', () => {
  const disco = medidorDeUso(421.2, 464.9, 'GB');
  assert.equal(disco.usadoPercent, 9, 'disco quase vazio = barra quase vazia');
  assert.equal(disco.detalhe, '43,7 GB em uso de 464,9 GB · 421,2 GB livres');
  const ram = medidorDeUso(1660, 3979, 'MB');
  assert.equal(ram.usadoPercent, 58);
  assert.equal(ram.detalhe, '2.319 MB em uso de 3.979 MB · 1.660 MB livres');
  assert.equal(medidorDeUso(0, 100, 'GB').usadoPercent, 100, 'lotado = barra cheia');
  assert.deepEqual(medidorDeUso(null, 100, 'MB'), { usadoPercent: null, detalhe: null }, 'sem leitura não inventa barra');
  assert.deepEqual(medidorDeUso(10, 0, 'MB'), { usadoPercent: null, detalhe: null });
  // A cor vem do LIVRE: folgado fica na cor da Yui; amarelo e vermelho só quando falta espaço.
  // A cor vem do nível do SERVIDOR: folgado fica na cor da Yui; amarelo e vermelho só quando o servidor diz que falta espaço.
  assert.equal(corDoMedidor(nivelDoServidor('ok')), 'yui');
  assert.equal(corDoMedidor(nivelDoServidor('atencao')), 'atencao');
  assert.equal(corDoMedidor(nivelDoServidor('critico')), 'critico');
  assert.equal(corDoMedidor(nivelDoServidor(null)), 'yui', 'sem leitura não acende alerta');
});

test('tela Central (etapas 1 e 4): alertas logo abaixo do estado e só quando existem, resumo e envio do resumo do dia', async () => {
  const { readFileSync } = await import('node:fs');
  const tela = readFileSync(new URL('../src/screens/OverviewScreen.tsx', import.meta.url), 'utf8');
  const logica = readFileSync(new URL('../src/centralLogic.ts', import.meta.url), 'utf8');
  assert.ok(tela.indexOf('title="Alertas"') < tela.indexOf('title="Atividade recente"'), 'Alertas ficam no alto, antes da atividade e dos números');
  assert.ok(tela.indexOf('title="Precisa de você"') < tela.indexOf('title="Alertas"'), 'o que precisa de você vem primeiro');
  assert.match(tela, /\{alerts\.length > 0 \? \(\s*<Card[^>]*>\s*<View style=\{styles\.rowBetween\}>\s*<SectionTitle icon="warning"/, 'sem seção vazia');
  assert.match(tela, /\{pendencias\.length > 0 \? \(/, 'sem "precisa de você" vazio');
  assert.doesNotMatch(tela, /Tudo certo/);
  assert.match(logica, /alertas,? ?\}\)|alertas \}\)/);
  assert.match(tela, /corDoEstado\(estado\.estado\)/);
  assert.match(tela, /useOcupado\(\)/);
  assert.match(tela, /rodar\('morning'/);
  assert.match(tela, /disabled=\{ocupado !== null\}/);
  assert.match(tela, /useAviso\(\)/);
});

