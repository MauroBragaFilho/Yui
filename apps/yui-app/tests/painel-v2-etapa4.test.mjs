// Painel v2, etapa 4 (Central e presença da Yui): a lógica sobre o resumo leve (GET /v1/painel/resumo), a tela com UMA leitura e a
// presença sem animação contínua. Execução: npm test (dentro de apps/yui-app).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { alertasDaCentral, destinoDoAlerta, estadoDaCentral, estadoDoBot, iaOperacional, leituraParcial, nivelDoComputador, numerosDoDia, pendenciasDoDono, resumoDosLembretes, ROTULO_DA_PRESENCA } from '../src/centralLogic.ts';
import { formatUptime } from '../src/overviewLogic.ts';
import { createClient } from '../src/api/client.ts';

const raiz = path.resolve(import.meta.dirname, '..');
const ler = (rel) => fs.readFileSync(path.join(raiz, rel), 'utf8').replace(/\r\n/g, '\n');
const AGORA = new Date('2026-11-29T15:00:00Z');

/** Um resumo "tudo normal" que cada teste altera. */
const resumo = (o = {}) => ({
  versao: 1,
  geradoEm: AGORA.toISOString(),
  fontes: { overview: true, gateway: true, diagnostico: true, planos: true, google: true, live: true, radio: true, lembretes: true, tarefas: true },
  fontesLidas: 9,
  overview: {
    uptimeSeconds: 7200, memoryMB: 250, discord: { online: true, tag: 'Yui#1', guilds: 3 }, bans: { users: 0, guilds: 0, channels: 0 }, memoryUsers: 2, ownerName: null,
    host: { platform: 'win32', ramTotalMB: 4000, ramFreeMB: 2000, diskTotalGB: 200, diskFreeGB: 100, volume: 'C:', alerta: { discoLivreMinGB: 5, ramLivreMinMB: 400, ramMinutos: 5, nivelDisco: 'ok', nivelRam: 'ok' } },
    activity: [{ ts: '2026-11-29T10:00:00Z', event: 'auth.login.ok', role: 'OWNER', platform: 'api' }],
    interactions: { series: [], total: 4, since: '2026-11-28T00:00:00Z' }, problems: { loginFail: 0, toolError: 0, toolDenied: 0, alertFail: 0 },
    flags: { readOnly: true, memoryEnabled: true, pcToolsEnabled: false }, cerebro: null, retention: null,
  },
  ia: { total: 2, ativos: 2 },
  diagnostico: { estado: 'ok', motivos: [], bancosComAlerta: [], reconexoesDoDiscord24h: 0 },
  google: { ligado: true, conectado: true, arquivo: 'ok', escopos: null, autorizadoEm: null, venceEm: null, validade: 'nao-informado', ultimaRenovacaoEm: null, ultimoErro: null, renovacaoFalhou: false, precisaAutorizar: false, motivoDeAutorizar: null },
  live: { ligado: false, disponivel: true, estado: 'desligado', ativo: false, live: null, desde: null, mensagens: null, cota: null, ultimoErro: null },
  radio: { sessoes: [] },
  planos: { ligado: true, painel: true, aguardando: 0, maisAntigoEm: null },
  tarefas: { ligado: true, objetivos: 0, aguardandoAprovacao: 0, ativas: 0, paradas: 0 },
  lembretes: { total: 0, atrasados: 0, proximos: [] },
  ...o,
});

test('tudo normal: sem pendência nem alerta, presença "aguardando" e a Yui fala em primeira pessoa', () => {
  const r = resumo();
  assert.deepEqual(pendenciasDoDono(r), []);
  assert.deepEqual(alertasDaCentral(r, AGORA), []);
  const e = estadoDaCentral(r, AGORA);
  assert.equal(e.estado, 'ok');
  assert.equal(e.presenca, 'aguardando');
  assert.equal(e.voz, 'Estou aguardando um pedido seu.');
  assert.match(e.frase, /funcionando normalmente/);
});

test('"o que precisa de você": plano, tarefa esperando aval, tarefa parada, Google e lembrete atrasado, cada um com o caminho certo', () => {
  const r = resumo({
    planos: { ligado: true, painel: true, aguardando: 2, maisAntigoEm: null },
    tarefas: { ligado: true, objetivos: 1, aguardandoAprovacao: 1, ativas: 0, paradas: 1 },
    google: { ...resumo().google, precisaAutorizar: true },
    lembretes: { total: 3, atrasados: 1, proximos: [] },
  });
  const p = pendenciasDoDono(r);
  assert.deepEqual(p.map((x) => x.id), ['planos', 'tarefas-aprovacao', 'tarefas-paradas', 'google', 'lembretes']);
  assert.deepEqual(p[0].destino, { area: 'organizacao', destino: 'planos' }, 'a decisão fica só em Organização > Planos (a Central mostra a contagem e abre a tela)');
  assert.equal(p[0].titulo, '2 planos esperando sua decisão');
  assert.match(p[0].voz, /^Preciso da sua autorização/);
  assert.deepEqual(p[3].destino, { area: 'admin', destino: 'integracoes' });
  assert.deepEqual(p[4].destino, { area: 'organizacao', destino: 'lembretes' });
  assert.equal(pendenciasDoDono(resumo({ planos: { ligado: true, painel: true, aguardando: 1, maisAntigoEm: null } }))[0].titulo, '1 plano esperando sua decisão');
});

test('presença: pede autorização quando há decisão, executa quando há tarefa, live ou música, pensa logo após responder, e sem leitura não finge', () => {
  assert.equal(estadoDaCentral(resumo({ planos: { ligado: true, painel: true, aguardando: 1, maisAntigoEm: null } }), AGORA).presenca, 'autorizacao');
  assert.match(estadoDaCentral(resumo({ planos: { ligado: true, painel: true, aguardando: 1, maisAntigoEm: null } }), AGORA).voz, /Preciso da sua autorização/);
  const exec = estadoDaCentral(resumo({ tarefas: { ligado: true, objetivos: 1, aguardandoAprovacao: 0, ativas: 2, paradas: 0 } }), AGORA);
  assert.equal(exec.presenca, 'executando');
  assert.equal(exec.voz, 'Estou executando 2 tarefas.');
  assert.equal(estadoDaCentral(resumo({ live: { ...resumo().live, ativo: true } }), AGORA).presenca, 'executando');
  assert.equal(estadoDaCentral(resumo({ radio: { sessoes: [{ guildName: 'A', voiceChannel: 'B', connected: true, status: 'playing', current: { title: 'x' } }] } }), AGORA).presenca, 'executando');
  const r = resumo();
  r.overview.activity = [{ ts: new Date(AGORA.getTime() - 10_000).toISOString(), event: 'api.agent', role: 'OWNER', platform: 'api' }];
  assert.equal(estadoDaCentral(r, AGORA).presenca, 'pensando');
  r.overview.activity = [{ ts: new Date(AGORA.getTime() - 120_000).toISOString(), event: 'api.agent', role: 'OWNER', platform: 'api' }];
  assert.equal(estadoDaCentral(r, AGORA).presenca, 'aguardando', 'depois de 45 s volta a aguardar');
  const sem = estadoDaCentral(resumo({ overview: null }), AGORA);
  assert.equal(sem.estado, 'sem-leitura');
  assert.equal(sem.presenca, 'sem-leitura');
  assert.deepEqual(Object.keys(ROTULO_DA_PRESENCA).sort(), ['aguardando', 'autorizacao', 'executando', 'pensando', 'sem-leitura']);
});

test('Discord fora: alerta de problema, estado de problema e a Yui diz que está verificando a conexão', () => {
  const r = resumo();
  r.overview.discord.online = false;
  const e = estadoDaCentral(r, AGORA);
  assert.equal(e.estado, 'problema');
  assert.equal(e.voz, 'Estou verificando a conexão com o Discord.');
  const a = alertasDaCentral(r, AGORA);
  assert.equal(a[0].level, 'danger');
  assert.deepEqual(a[0].destino, { area: 'admin', destino: 'geral' });
  assert.equal(estadoDoBot(r), 'problema');
});

test('alertas: cada um leva ao lugar certo (IA, computador, diagnóstico, Google, auditoria)', () => {
  assert.deepEqual(destinoDoAlerta('Nenhum provedor de IA está disponível.'), { area: 'admin', destino: 'ia' });
  assert.deepEqual(destinoDoAlerta('O computador está abaixo do limite de RAM'), { area: 'central', destino: 'diagnostico' });
  assert.deepEqual(destinoDoAlerta('2 tentativas de login recusadas nas últimas 24 h.'), { area: 'admin', destino: 'auditoria' });
  assert.deepEqual(destinoDoAlerta('A autorização do Google vence em breve.'), { area: 'admin', destino: 'integracoes' });
  assert.deepEqual(destinoDoAlerta('Qualquer coisa nova do servidor'), { area: 'central', destino: 'diagnostico' });
  const r = resumo({ ia: { total: 2, ativos: 0 } });
  r.overview.host.alerta.nivelRam = 'critico';
  r.diagnostico = { estado: 'atencao', motivos: [{ codigo: 'banco-com-alerta', texto: 'x' }], bancosComAlerta: ['memoria'], reconexoesDoDiscord24h: 18, reconexoesPicoUmaHora: 7 };
  const textos = alertasDaCentral(r, AGORA).map((a) => a.text);
  assert.ok(textos.some((t) => /provedor de IA/.test(t)));
  assert.ok(textos.some((t) => /limite de RAM/.test(t)));
  assert.ok(textos.some((t) => /Banco de dados com alerta: memoria/.test(t)));
  assert.ok(textos.some((t) => /7 reconexões/.test(t)));
  assert.equal(nivelDoComputador(r), 'danger');
});

test('sem leitura nunca vira verde: IA e computador sem dado, leitura parcial avisa, "sem leitura" não é "bem"', () => {
  const r = resumo({ ia: null, fontes: { ...resumo().fontes, gateway: false, lembretes: false }, lembretes: null });
  r.overview.host = null;
  assert.equal(iaOperacional(r), null);
  const e = estadoDaCentral(r, AGORA);
  assert.equal(e.estado, 'sem-leitura');
  assert.match(e.frase, /sem leitura da IA e da RAM e do disco/);
  assert.match(leituraParcial(r), /^Leitura parcial: não consegui ler a IA, os lembretes\./);
  assert.equal(leituraParcial(resumo()), null);
  assert.equal(resumoDosLembretes(null), 'sem dado');
  assert.equal(resumoDosLembretes({ total: 0, atrasados: 0, proximos: [] }), 'Nenhum');
  assert.equal(resumoDosLembretes({ total: 3, atrasados: 1, proximos: [] }), '3 lembretes (1 atrasado)');
});

test('números do dia: só o que foi medido, os mesmos ids de antes', () => {
  const n = numerosDoDia(resumo(), formatUptime);
  assert.deepEqual(n.map((x) => x.id), ['kpi-servers', 'kpi-memory-users', 'kpi-interactions', 'kpi-uptime', 'kpi-ram']);
  assert.equal(n[0].valor, '3');
  assert.equal(n[3].valor, '2h 0min');
  assert.equal(n[4].rotulo, 'RAM da Yui');
  const r = resumo();
  r.overview.memoryUsers = null;
  r.overview.interactions = null;
  r.overview.cerebro = { botConectado: true };
  const m = numerosDoDia(r, formatUptime);
  assert.equal(m[1].valor, '—');
  assert.equal(m[2].valor, '—');
  assert.equal(m[4].rotulo, 'RAM do cérebro');
  assert.deepEqual(numerosDoDia(resumo({ overview: null }), formatUptime), []);
});

test('o cliente pede o resumo por GET /v1/painel/resumo (uma chamada, sem corpo)', async () => {
  let visto = null;
  const c = createClient({ baseUrl: 'http://127.0.0.1:3939', token: 't', fetchImpl: async (url, init) => { visto = { url: String(url), metodo: init.method, corpo: init.body ?? null }; return new Response(JSON.stringify(resumo()), { status: 200, headers: { 'content-type': 'application/json' } }); } });
  const r = await c.painel.resumo();
  assert.equal(visto.url, 'http://127.0.0.1:3939/v1/painel/resumo');
  assert.equal(visto.metodo, 'GET');
  assert.equal(visto.corpo, null);
  assert.equal(r.versao, 1);
});

test('a Central usa o resumo (uma leitura) e não as sete antigas; presença sem animação contínua', () => {
  const tela = ler('src/screens/OverviewScreen.tsx');
  assert.match(tela, /client\.painel\.resumo\(\)/);
  assert.equal((tela.match(/client\.(admin|reminders)\.\w+\(/g) ?? []).join(','), 'client.reminders.morningSend(', 'só o envio do resumo do dia é chamada própria; todas as leituras vêm do resumo');
  // atualiza a cada 30 s e sem consulta repetida além disso
  assert.match(tela, /const REFRESH_MS = 30_000;/);
  assert.equal((tela.match(/setInterval\(/g) ?? []).length, 1);
  // a presença muda de estado, mas nada fica animado
  const presenca = tela.slice(tela.indexOf('function PresencaDaYui'), tela.indexOf('function SectionTitle'));
  assert.doesNotMatch(presenca, /Animated|animation|useNativeDriver|setInterval|setTimeout|@keyframes/);
  assert.match(presenca, /accessibilityLabel=\{`Yui: \$\{ROTULO_DA_PRESENCA\[estado\]\}`\}/, 'o estado também vai por texto, não só por cor');
  // a ordem: estado, o que precisa de você, alertas, atividade, números, e só no detalhe o computador
  const ordem = ['presenca-estado', 'title="Precisa de você"', 'title="Alertas"', 'title="Atividade recente"', 'title="Números do dia"', 'btn-central-detalhes', 'title="Saúde do computador"'].map((t) => tela.indexOf(t));
  assert.ok(ordem.every((v) => v > 0), 'todos os blocos existem');
  assert.deepEqual([...ordem].sort((a, b) => a - b), ordem, 'na ordem da proposta');
  assert.match(tela, /\{detalhes \? \(\s*<>\s*<Card style=\{styles\.card\}>\s*<View style=\{styles\.rowBetween\}>\s*<SectionTitle icon="monitor_heart" title="Saúde do computador"/, 'a saúde do computador só aparece no detalhe');
  assert.match(tela, /testID="go-diagnostico"/);
  assert.match(ler('src/screens/AreaScreen.tsx'), /<OverviewScreen [\s\S]*?onIr=\{ir\}/, 'cada alerta e pendência abre a tela certa');
});

test('a Central mostra o resumo anterior numa recarga com erro (a tela não pisca) e o 403/erro aparece como estado de erro', () => {
  const tela = ler('src/screens/OverviewScreen.tsx');
  assert.match(tela, /setError\(errText\(e\)\); \/\/ o resumo anterior/);
  assert.match(tela, /\{!resumo && !error \? <StateView kind="loading"/);
  assert.match(tela, /loading=\{loading && resumo !== null\}/);
});
