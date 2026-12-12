// Painel v2, etapa 3 (navegação): as 5 áreas, o endereço (#/admin/logs), a barra de baixo, as renomeações e "nada se perde".
// Execução: npm test (dentro de apps/yui-app).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { AREAS, DESTINOS, GRUPOS_DA_ADMIN, areasDaBarra, destinosDaArea, gruposDaAdmin, normalizarRota, parseHash, rotaDaAba, rotaPadrao, toHash, trilha } from '../src/nav.ts';
import { TABS } from '../src/tabs.ts';

const raiz = path.resolve(import.meta.dirname, '..');
const ler = (rel) => fs.readFileSync(path.join(raiz, rel), 'utf8').replace(/\r\n/g, '\n');
const todasAsFontes = ['App.tsx', ...fs.readdirSync(path.join(raiz, 'src'), { recursive: true }).filter((f) => /\.tsx?$/.test(f)).map((f) => `src/${f.replace(/\\/g, '/')}`)];
const textoDasFontes = todasAsFontes.map(ler).join('\n');

test('as 5 áreas com os nomes aprovados, e a Você fora da barra', () => {
  const doDono = areasDaBarra(true).map((a) => a.label);
  assert.deepEqual(doDono, ['Central', 'Conversas', 'Conhecimento', 'Organização', 'Administração']);
  assert.deepEqual(areasDaBarra(false).map((a) => a.label), ['Conversas', 'Conhecimento'], 'quem não é dono: Conversas e Conhecimento (Minha memória)');
  assert.ok(AREAS.some((a) => a.key === 'voce'));
});

test('cada tela antiga tem destino na área da proposta (tabela da seção 1.3 do inventário)', () => {
  const area = (k) => DESTINOS.find((d) => d.key === k)?.area;
  assert.equal(area('central'), 'central');
  assert.equal(area('chat'), 'conversas');
  for (const k of ['memoria', 'arquivos', 'continuidade', 'listas']) assert.equal(area(k), 'conhecimento', k);
  for (const k of ['lembretes', 'tarefas', 'planos']) assert.equal(area(k), 'organizacao', k);
  const grupo = (k) => DESTINOS.find((d) => d.key === k)?.grupo;
  for (const k of ['geral', 'servidores', 'bans', 'radio', 'gta', 'live', 'monitores']) assert.equal(grupo(k), 'operacao', k);
  for (const k of ['ia', 'skills', 'voz']) assert.equal(grupo(k), 'inteligencia', k);
  assert.equal(grupo('integracoes'), 'integracoes');
  for (const k of ['ferramentas', 'auditoria', 'logs', 'memoria-outros']) assert.equal(grupo(k), 'seguranca', k);
  assert.equal(grupo('config'), 'configuracao');
  assert.deepEqual(GRUPOS_DA_ADMIN.map((g) => g.label), ['Operação', 'Inteligência', 'Integrações', 'Segurança', 'Configuração', 'Você']);
  assert.equal(gruposDaAdmin().length, 6);
});

test('renomeações: Minha memória, Memória de outras pessoas, Bloqueios, IA e modelos, Conversas, Central', () => {
  const nome = (k) => DESTINOS.find((d) => d.key === k)?.label;
  assert.equal(nome('memoria'), 'Minha memória');
  assert.equal(nome('memoria-outros'), 'Memória de outras pessoas');
  assert.equal(nome('bans'), 'Bloqueios');
  assert.equal(nome('ia'), 'IA e modelos');
  const nomes = DESTINOS.map((d) => d.label);
  assert.equal(new Set(nomes).size, nomes.length, 'nenhum nome repetido (o problema das duas "Memória")');
  const tela = ler('src/screens/AdminScreen.tsx');
  assert.match(tela, /title="Bloqueios"/);
  assert.match(tela, /title="Memória de outras pessoas"/);
  assert.match(ler('src/screens/MemoryScreen.tsx'), /title="Minha memória"/);
  assert.match(ler('src/screens/ChatScreen.tsx'), /title="Conversas"/);
  assert.match(ler('src/screens/OverviewScreen.tsx'), /title="Central"/);
});

test('a "Memória de outras pessoas" vai para Administração > Segurança e a "Minha memória" para Conhecimento', () => {
  assert.equal(DESTINOS.find((d) => d.key === 'memoria-outros').grupo, 'seguranca');
  assert.equal(DESTINOS.find((d) => d.key === 'memoria').area, 'conhecimento');
  assert.equal(DESTINOS.find((d) => d.key === 'memoria').dono, false, 'Minha memória continua para todos');
});

test('permissões de antes: Central, Organização, Arquivos e Administração só do dono; Conversas, Minha memória e Você de todos', () => {
  for (const d of DESTINOS) {
    const esperadoDono = !['chat', 'memoria', 'voce'].includes(d.key);
    assert.equal(d.dono, esperadoDono, d.key);
  }
  assert.deepEqual(destinosDaArea('conhecimento', false).map((d) => d.key), ['memoria']);
  assert.deepEqual(rotaPadrao(false), { area: 'conversas', destino: 'chat' });
  assert.deepEqual(rotaPadrao(true), { area: 'central', destino: 'central' });
  // quem não é dono não entra pelo endereço
  for (const h of ['#/admin/logs', '#/central', '#/organizacao/lembretes', '#/conhecimento/arquivos']) {
    const r = normalizarRota(parseHash(h), { dono: false });
    assert.ok(r.area === 'conversas' || (r.area === 'conhecimento' && r.destino === 'memoria'), `${h} -> ${r.area}/${r.destino}`);
  }
  assert.equal(normalizarRota(parseHash('#/voce'), { dono: false }).area, 'voce');
});

test('endereço: #/admin/logs, voltar e recarregar (ida e volta do hash)', () => {
  assert.deepEqual(parseHash('#/admin/logs'), { area: 'admin', destino: 'logs', param: null });
  assert.equal(toHash({ area: 'admin', destino: 'logs' }), '#/admin/logs');
  assert.equal(toHash({ area: 'central', destino: 'central' }), '#/central');
  assert.equal(toHash({ area: 'central', destino: 'diagnostico' }), '#/central/diagnostico');
  assert.equal(toHash({ area: 'conversas', destino: 'chat' }), '#/conversas');
  assert.equal(toHash({ area: 'admin', destino: 'config', param: 'Inteligência' }), '#/admin/config/Intelig%C3%AAncia');
  assert.deepEqual(parseHash('#/admin/config/Intelig%C3%AAncia'), { area: 'admin', destino: 'config', param: 'Inteligência' });
  for (const d of DESTINOS) {
    const r = { area: d.area, destino: d.key };
    const volta = normalizarRota(parseHash(toHash(r)), { dono: true });
    assert.deepEqual([volta.area, volta.destino], [r.area, r.destino], d.key);
  }
  assert.equal(parseHash('#/lixo'), null);
  assert.equal(parseHash(''), null);
  // destino que não é da área vira o padrão da área
  assert.deepEqual(normalizarRota(parseHash('#/admin/arquivos'), { dono: true }), { area: 'admin', destino: 'geral' });
  assert.deepEqual(normalizarRota(parseHash('#/lixo'), { dono: true }), rotaPadrao(true));
  // Administração sem destino: lista no celular, "Discord e reinício" no PC
  assert.deepEqual(normalizarRota(parseHash('#/admin'), { dono: true, listaNoCelular: true }), { area: 'admin', destino: null });
  assert.deepEqual(normalizarRota(parseHash('#/admin'), { dono: true, listaNoCelular: false }), { area: 'admin', destino: 'geral' });
  assert.equal(trilha({ area: 'admin', destino: 'logs' }), 'Administração › Segurança');
});

test('o App ouve o hashchange (voltar/avançar/recarregar) e o alerta/atalho abre a seção certa', () => {
  const hook = ler('src/useRota.ts');
  assert.match(hook, /addEventListener\('hashchange', aoMudar\)/);
  assert.match(hook, /window\.location\.hash = alvo/);
  assert.match(hook, /replaceState/);
  const app = ler('App.tsx');
  assert.match(app, /useRota\(\{ dono: Boolean\(isOwner\), listaNoCelular: !largo, ativo: Boolean\(session\) \}\)/);
  assert.match(app, /<AreaScreen client=\{client\} me=\{session\.me\} rota=\{rota\} ir=\{ir\}/);
  // os atalhos antigos (TabKey) viram rotas
  assert.deepEqual(rotaDaAba('status', true), { area: 'central', destino: 'diagnostico' });
  assert.deepEqual(rotaDaAba('status', false), { area: 'voce', destino: 'voce' });
  assert.deepEqual(rotaDaAba('admin', true), { area: 'admin', destino: 'geral' });
  for (const t of TABS) assert.ok(rotaDaAba(t.key, true).area, t.key);
  assert.match(ler('src/screens/AreaScreen.tsx'), /onNavigate=\{\(t: TabKey\) => ir\(rotaDaAba\(t, dono\)\)\}/);
  assert.match(ler('src/screens/AreaScreen.tsx'), /irParaConfig=\{\(\) => ir\(\{ area: 'admin', destino: 'config', param: 'Inteligência' \}\)\}/, 'o atalho da IA abre o grupo Inteligência');
});

test('PC: barra lateral com as 5 áreas e subnavegação em coluna na Administração; celular: barra com 4 destinos, perfil e botão da Yui', () => {
  const shell = ler('src/components/Shell.tsx');
  assert.match(shell, /areasDaBarra\(dono\)/);
  assert.match(shell, /areas\.filter\(\(a\) => a\.key !== 'admin'\)\.map/, 'a barra de baixo não tem a Administração');
  assert.match(shell, /testID="btn-falar-com-yui"/);
  assert.match(shell, /testID="btn-perfil"/);
  assert.match(shell, /testID="menu-admin"/, 'a Administração fica no menu do perfil no celular');
  assert.match(shell, /role: 'navigation'/);
  assert.match(shell, /'aria-current'/);
  assert.equal(areasDaBarra(true).filter((a) => a.key !== 'admin' && a.key !== 'voce').length, 4, 'Central, Conversas, Conhecimento e Organização');
  const area = ler('src/screens/AreaScreen.tsx');
  assert.match(area, /function ColunaDaAdmin/);
  assert.match(area, /function ListaDaAdmin/);
  assert.match(area, /largo \? \(\s+<View style=\{styles\.linha\}>\s+<ColunaDaAdmin/);
});

// ─── nada se perde ───
test('nada se perde: todo testID da etapa 2 continua existindo em algum lugar', () => {
  const antes = JSON.parse(ler('tests/fixtures/testids-etapa2.json'));
  const navTexto = ler('src/nav.ts');
  // testID antigo que saiu de propósito -> o que o substitui (conferido logo abaixo)
  const trocados = new Map([['config-grupo-todos', 'config-grupo-${g.grupo}']]); // etapa 5: o filtro "Todos" (os 137 cartões de uma vez) virou os níveis; em 12/12/2026 os níveis saíram e ficou o grupo (com "Opções avançadas" no fim)
  const faltando = [];
  for (const id of antes.estaticos) {
    if (trocados.has(id)) continue;
    const achou = textoDasFontes.includes(`"${id}"`) || textoDasFontes.includes(`'${id}'`) || textoDasFontes.includes(`\`${id}\``);
    if (!achou) faltando.push(id);
  }
  assert.deepEqual(faltando, []);
  for (const novo of trocados.values()) assert.ok(textoDasFontes.includes(novo), `o substituto ${novo} existe`);

  // os modelos com variável (testID={`...${x}`}): o texto do modelo continua nas fontes; os da navegação são conferidos um a um
  const daNavegacao = new Set(['tab-${t.key}', 'admin-tab-${x.key}', 'admin-grupo-${g.sections[0].key}']);
  // etapa 5: o chip de grupo da Configuração mudou só o nome da variável (config-grupo-${g} -> config-grupo-${g.grupo}); o id gerado é o mesmo
  if (antes.modelos.includes('config-grupo-${g}')) assert.ok(textoDasFontes.includes('config-grupo-${g.grupo}'));
  daNavegacao.add('config-grupo-${g}');
  const semModelo = antes.modelos.filter((m) => !daNavegacao.has(m) && !textoDasFontes.includes(m));
  assert.deepEqual(semModelo, []);

  // as 7 abas antigas
  for (const t of TABS) assert.ok(navTexto.includes(`'tab-${t.key === 'home' ? 'home' : t.key}'`) || textoDasFontes.includes(`'tab-${t.key}'`), `tab-${t.key}`);
  // as 19 seções do Admin: cada uma com o seu admin-tab-<chave> (a Memória de outras pessoas manteve admin-tab-memoria)
  const secoes = ['config', 'geral', 'integracoes', 'servidores', 'gta', 'radio', 'monitores', 'tarefas', 'planos', 'live', 'logs', 'bans', 'memoria', 'continuidade', 'listas', 'skills', 'ia', 'auditoria', 'ferramentas'];
  assert.equal(secoes.length, 19);
  const testIDsDaNav = new Set([...DESTINOS.map((d) => d.testID), ...gruposDaAdmin().flatMap((g) => g.destinos.map((d) => d.testID)), ...AREAS.map((a) => a.testID)]);
  for (const s of secoes) assert.ok(testIDsDaNav.has(`admin-tab-${s}`), `admin-tab-${s}`);
  for (const t of ['tab-home', 'tab-chat', 'tab-reminders', 'tab-files', 'tab-memory', 'tab-admin', 'tab-status']) assert.ok(testIDsDaNav.has(t), t);
  // os três grupos antigos (admin-grupo-geral/config/ferramentas) viraram os seis: admin-grupo-<grupo>
  assert.match(ler('src/screens/AreaScreen.tsx'), /testID=\{`admin-grupo-\$\{g\.key\}`\}/);
  assert.equal(new Set(AREAS.map((a) => a.testID)).size, AREAS.length);
});

test('nada se perde: as ações das telas antigas (lista da seção 4 do inventário) seguem nos mesmos componentes', () => {
  const esperados = {
    'src/screens/OverviewScreen.tsx': ['overview-refresh', 'reminders.morningSend', 'alerts-go-status', 'overview-summary'],
    'src/screens/StatusScreen.tsx': ['btn-logout', 'btn-theme-dark', 'btn-theme-light', 'btn-diag-refresh', 'btn-diag-tecnicos', 'status-error'],
    'src/screens/ConnectScreen.tsx': ['input-user', 'input-password', 'btn-send-key', 'input-key', 'btn-connect', 'btn-resend-key', 'status-error'],
    'src/screens/AdminScreen.tsx': ['btn-restart', 'restart-msg', 'btn-dm', 'dm-text', 'ban-id', 'ban-reason', 'integration-${i.key}', 'audit-event'],
    'src/screens/AdminConfig.tsx': ['config-busca', 'config-cofre-ilegivel'],
    'src/screens/RemindersScreen.tsx': ['reminder-text', 'reminder-when', 'reminders-refresh', 'reminder-delete-ok'],
    'src/screens/FilesScreen.tsx': ['files-search', 'files-refresh', 'files-up', 'files-mkdir-name', 'files-rename-name', 'files-delete-ok', 'files-purge-ok'],
    'src/screens/MemoryScreen.tsx': ['input-memory', 'btn-add-memory', 'btn-clear-memory', 'memory-list'],
    'src/screens/ChatScreen.tsx': ['input-message', 'btn-send'],
    'src/components/Shell.tsx': ['btn-theme'],
  };
  for (const [arq, ids] of Object.entries(esperados)) {
    const t = ler(arq);
    for (const id of ids) assert.ok(t.includes(id), `${arq}: ${id}`);
  }
  const conectar = ler('src/screens/ConnectScreen.tsx');
  assert.match(conectar, /testID="status-error"/);
  // as seções do antigo Admin continuam todas renderizadas, uma por destino
  const area = ler('src/screens/AreaScreen.tsx');
  for (const d of DESTINOS) assert.ok(area.includes(`case '${d.key}':`), `AreaScreen: ${d.key}`);
});

test('Você (perfil, tema e Sair) é acessível a todos; o diagnóstico é só do dono', () => {
  const status = ler('src/screens/StatusScreen.tsx');
  assert.match(status, /modo\?: 'voce' \| 'diagnostico'/);
  assert.match(status, /\{dono && modo === 'diagnostico' \? <DiagnosticoDoServidor/);
  const area = ler('src/screens/AreaScreen.tsx');
  assert.match(area, /case 'diagnostico': return <StatusScreen [^>]*modo="diagnostico"/);
  assert.match(area, /case 'voce': return <StatusScreen [^>]*modo="voce"/);
});
