// Painel v2, etapa 5 (configuração por níveis): Do dia a dia, Avançado e Técnico, com busca, valor atual e padrão, selos de reinício e proteção,
// "só a última alteração" dito com todas as letras, restaurar o padrão e a tela que desenha SÓ o grupo escolhido. Execução: npm test (dentro de apps/yui-app).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ajustesDoGrupo, ajustesDoNivel, buscarAjustes, escolherConfig, gruposDoNivel, LIMITE_DA_BUSCA, nivelDoAjuste, NIVEIS, rotuloDoGrupo, textoDoPadrao, TEXTO_SEM_HISTORICO } from '../src/configLogic.ts';

const raiz = path.resolve(import.meta.dirname, '..');
const ler = (rel) => fs.readFileSync(path.join(raiz, rel), 'utf8').replace(/\r\n/g, '\n');

// O catálogo real do servidor (os 146 ajustes): a classificação tem que cobrir todos, hoje e quando alguém acrescentar um.
const { CATALOGO } = await import(pathToFileURL(path.resolve(raiz, '..', '..', 'src', 'core', 'painelConfig.js')).href);
const itens = CATALOGO.map((i) => ({ chave: i.chave, rotulo: i.rotulo, grupo: i.grupo, tipo: i.tipo, descricao: i.descricao ?? '', secreto: i.tipo === 'segredo', confirmar: i.confirmar ?? undefined, padrao: i.padrao }));

test('o catálogo tem 146 ajustes e cada um cai em exatamente um dos três níveis', () => {
  assert.equal(itens.length, 146);
  const porNivel = { 1: 0, 2: 0, 3: 0 };
  for (const i of itens) { const n = nivelDoAjuste(i); assert.ok([1, 2, 3].includes(n), i.chave); porNivel[n] += 1; }
  assert.equal(porNivel[1] + porNivel[2] + porNivel[3], 146);
  // cada nível tem conteúdo de verdade (nenhum fica vazio nem engole tudo)
  for (const n of [1, 2, 3]) assert.ok(porNivel[n] >= 20 && porNivel[n] <= 70, `nível ${n} com ${porNivel[n]}`);
  assert.deepEqual(NIVEIS.map((n) => n.rotulo), ['Do dia a dia', 'Avançado', 'Técnico']);
});

test('a regra do inventário: liga/desliga no dia a dia, limites e chaves no avançado, nomes brutos no técnico', () => {
  const n = (chave) => nivelDoAjuste(itens.find((i) => i.chave === chave));
  // dia a dia
  for (const c of ['YUI_TTS_OMNIROUTE', 'YUI_TTS_CLOUD', 'YUI_TTS_ENABLED', 'YUI_TTS_BARGE_IN', 'YUI_VISION', 'YUI_SKILLS', 'YUI_FUSO', 'YUI_CLIMA_CIDADE_PADRAO', 'YUI_GOOGLE', 'GTA_WEEKLY_ENABLED', 'NEWSWIRE_ENABLED', 'YUI_SALVAR_HISTORICO', 'REQUIRE_TOS', 'YUI_AUTOMOD_PADRAO', 'YUI_AUTOMOD_MODO_PADRAO', 'YUI_MEMORY_ENABLED', 'YUI_ALERTS', 'YUI_SILENCIO', 'YUI_MORNING_REPORT']) assert.equal(n(c), 1, c);
  // avançado
  for (const c of ['AZURE_SPEECH_KEY', 'BRAVE_API_KEY', 'YUI_TTS_USER_PER_MIN', 'YUI_TTS_MAX_CHARS', 'YUI_IA_RETENTATIVAS', 'YUI_IA_GEMINI_TEMPERATURA', 'YUI_IA_GEMINI_TIMEOUT_MS', 'YUI_CONTEXT_TTL_HOURS', 'YUI_ALERTA_DISCO_GB', 'YUI_ALERTA_RAM_MB', 'YUI_MONITORES_MS', 'YUI_DL_MAX_MINUTES', 'YUI_CANAL_APELACOES']) assert.equal(n(c), 2, c);
  // técnico
  for (const c of ['GEMINI_MODEL', 'GROQ_MODEL', 'LOCAL_LLM_MODEL', 'YUI_TTS_OMNIROUTE_MODELO', 'YUI_TTS_OMNIROUTE_VOZ', 'YUI_TTS_OMNIROUTE_TIMEOUT_MS', 'REDDIT_FETCH_MODE', 'YUI_GOOGLE_APP_PUBLICADO', 'YUI_FASE_D', 'YUI_MEMORIA_V2', 'YOUTUBE_INTERVAL_MINUTES', 'TWITCH_INTERVAL_MINUTES', 'YTDLP_UPDATE_HOUR']) assert.equal(n(c), 3, c);
});

test('um ajuste novo sem regra própria também cai num nível (por tipo), e segredo nunca vira "dia a dia"', () => {
  assert.equal(nivelDoAjuste({ chave: 'YUI_NOVO_A', rotulo: 'x', grupo: 'G', tipo: 'bool' }), 1);
  assert.equal(nivelDoAjuste({ chave: 'YUI_NOVO_B', rotulo: 'x', grupo: 'G', tipo: 'int' }), 2);
  assert.equal(nivelDoAjuste({ chave: 'YUI_NOVO_C', rotulo: 'x', grupo: 'G', tipo: 'decimal' }), 2);
  assert.equal(nivelDoAjuste({ chave: 'YUI_NOVO_D', rotulo: 'x', grupo: 'G', tipo: 'texto' }), 3);
  assert.equal(nivelDoAjuste({ chave: 'YUI_NOVO_E', rotulo: 'x', grupo: 'G', tipo: 'segredo' }), 2);
  assert.ok(itens.filter((i) => i.tipo === 'segredo').every((i) => nivelDoAjuste(i) !== 1));
});

test('grupos por nível, com contagem; Geral aparece como "Região e fontes" sem mudar a chave interna', () => {
  const g1 = gruposDoNivel(itens, 1);
  assert.ok(g1.length >= 5);
  assert.equal(g1.reduce((s, g) => s + g.total, 0), ajustesDoNivel(itens, 1).length);
  assert.equal(rotuloDoGrupo('Geral'), 'Região e fontes');
  assert.equal(rotuloDoGrupo('Voz'), 'Voz');
  assert.ok(gruposDoNivel(itens, 1).some((g) => g.grupo === 'Geral'), 'a chave interna continua Geral (o filtro e os atalhos usam ela)');
});

test('só o grupo escolhido é desenhado: dezenas de ajustes, nunca os 144', () => {
  let maior = 0;
  for (const n of [1, 2, 3]) for (const g of gruposDoNivel(itens, n)) maior = Math.max(maior, ajustesDoGrupo(itens, n, g.grupo).length);
  assert.ok(maior > 0 && maior < 40, `o maior grupo de um nível tem ${maior} cartões (eram 140 de uma vez)`);
  const tela = ler('src/screens/AdminConfig.tsx');
  assert.match(tela, /const visiveis = achados \? achados\.itens : ajustesDoGrupo\(data\.itens, atual\.nivel, atual\.grupo\);/);
  assert.match(tela, /\{visiveis\.map\(\(i\) => \(\s*<ConfigCard key=\{i\.chave\}/);
  assert.doesNotMatch(tela, /styles\.hidden/, 'nada de cartão escondido com display none: o que não está na tela não está na árvore');
  assert.doesNotMatch(tela, /data\.itens\.map\(/);
});

test('atalhos: a IA abre Inteligência e a Voz abre Voz; um grupo que só existe em outro nível leva a ele', () => {
  const ia = escolherConfig(itens, { grupo: 'Inteligência' });
  assert.equal(ia.grupo, 'Inteligência');
  assert.equal(ia.nivel, 1, 'o primeiro nível que tem ajuste de Inteligência');
  const voz = escolherConfig(itens, { grupo: 'Voz' });
  assert.deepEqual(voz, { nivel: 1, grupo: 'Voz' });
  assert.deepEqual(escolherConfig(itens, {}).nivel, 1);
  assert.equal(escolherConfig(itens, { nivel: 3 }).nivel, 3);
  assert.notEqual(escolherConfig(itens, { nivel: 2, grupo: 'NaoExiste' }).grupo, 'NaoExiste');
  assert.equal(escolherConfig([], {}).grupo, null);
  assert.match(ler('src/screens/AreaScreen.tsx'), /case 'voz': return pagina\(\(topo\) => <ConfigPainel key="voz" client=\{client\} grupoInicial="Voz"/);
});

test('busca em todos os níveis (nome, descrição, grupo e a chave YUI_*), sem acento, limitada a 30 por vez', () => {
  const achou = buscarAjustes(itens, 'YUI_TTS_BARGE');
  assert.ok(achou.itens.some((i) => i.chave === 'YUI_TTS_BARGE_IN' || i.chave === 'YUI_TTS_BARGE_IN_MS'));
  assert.ok(buscarAjustes(itens, 'inteligencia').total > 0, 'sem acento');
  const tudo = buscarAjustes(itens, 'a');
  assert.equal(tudo.itens.length, LIMITE_DA_BUSCA);
  assert.equal(tudo.restantes, tudo.total - LIMITE_DA_BUSCA);
  assert.equal(buscarAjustes(itens, 'a', 60).itens.length, 60);
  assert.deepEqual(buscarAjustes(itens, 'zzzzzzzzzz'), { itens: [], total: 0, restantes: 0 });
});

test('valor atual e padrão, sem segredo; e o histórico é dito como é (só a última alteração)', () => {
  const mostra = (v) => (v === 'true' ? 'Ligado' : v === 'false' ? 'Desligado' : v);
  assert.equal(textoDoPadrao({ tipo: 'bool', padrao: 'true' }, mostra), 'Padrão: Ligado');
  assert.equal(textoDoPadrao({ tipo: 'int', padrao: '30' }, mostra), 'Padrão: 30');
  assert.equal(textoDoPadrao({ tipo: 'texto', padrao: '' }, mostra), 'Padrão: (vazio)');
  assert.equal(textoDoPadrao({ tipo: 'texto' }, mostra), 'Sem valor padrão informado.');
  assert.equal(textoDoPadrao({ tipo: 'segredo', padrao: 'abc' }, mostra), null, 'segredo nunca mostra nada');
  assert.equal(textoDoPadrao({ tipo: 'int', secreto: true, padrao: 'abc' }, mostra), null);
  assert.match(TEXTO_SEM_HISTORICO, /não guarda o histórico completo/);
  const tela = ler('src/screens/AdminConfig.tsx');
  assert.match(tela, /Última alteração: \{new Date\(item\.alteradoEm\)/);
  assert.match(tela, /TEXTO_SEM_HISTORICO,/, 'a explicação diz que ainda não há histórico');
  assert.match(tela, /\{padrao && item\.definido \? <Text testID=\{`config-padrao-\$\{item\.chave\}`\}/);
});

test('selos: pede reinício, segredo e protegido (pede confirmação); restaurar o padrão com o verbo e a mesma rota de antes', () => {
  const tela = ler('src/screens/AdminConfig.tsx');
  assert.match(tela, /<Badge label="Pede reinício"/);
  assert.match(tela, /<Badge label="Segredo"/);
  assert.match(tela, /<Badge label="Protegido: pede confirmação"/);
  assert.match(tela, /label="Restaurar o padrão"[\s\S]*?confirmAction\('Restaurar o padrão\?'[\s\S]*?removeNow, 'Restaurar'\)/);
  assert.match(tela, /client\.admin\.configRemove\(item\.chave, Boolean\(item\.confirmar\), item\.versao\)/, 'restaurar usa a mesma rota e a confirmação das chaves protegidas');
  assert.match(tela, /perguntaDoAjuste\(item, valor\)/, 'afrouxar proteção continua pedindo confirmação');
  assert.match(tela, /secureTextEntry=\{item\.tipo === 'segredo'\}/, 'segredo continua só entrando');
  assert.doesNotMatch(tela, /item\.ultimos4[^\n]*item\.valor|valor: item\.valor[^\n]*secreto/, 'segredo sem valor na tela');
});

test('nível Técnico mostra a chave bruta YUI_*; a busca também; os outros níveis não', () => {
  const tela = ler('src/screens/AdminConfig.tsx');
  assert.match(tela, /mostrarChave=\{atual\.nivel === 3 \|\| Boolean\(achados\)\}/);
  assert.match(tela, /testID=\{`config-chave-\$\{item\.chave\}`\}/);
});

test('a tela tem os níveis, o grupo e a busca com os ids de teste novos, e a edição segue travada quando o cofre não abre', () => {
  const tela = ler('src/screens/AdminConfig.tsx');
  for (const id of ['config-nivel-${n.nivel}', 'config-grupo-${g.grupo}', 'config-busca', 'config-busca-mais', 'config-nivel-ajuda']) assert.ok(tela.includes(id), id);
  assert.match(tela, /const editavel = data\.edicaoLigada && data\.problema !== 'cofre-ilegivel';/);
  assert.match(tela, /testID="config-cofre-ilegivel"/);
  assert.match(tela, /YUI_PAINEL_CONFIG_EDIT=false/);
});
