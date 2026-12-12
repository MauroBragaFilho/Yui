// Configuração sem níveis (pedido do Braga, 12/12/2026): tudo junto por grupo, "Opções avançadas" sempre no fim, subtítulos no grupo grande
// (revisão de UI da Asuna), busca em tudo, valor atual e padrão, selos de reinício e proteção, "só a última alteração" dito com todas as letras,
// restaurar o padrão e a tela que desenha SÓ o grupo escolhido. Execução: npm test (dentro de apps/yui-app).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ajustesDoGrupo, buscarAjustes, ehAvancado, escolherGrupo, GRUPO_AVANCADO, grupoNaTela, gruposDaTela, LIMITE_DA_BUSCA, rotuloDoGrupo, secoesDoGrupo, textoDoPadrao, TEXTO_SEM_HISTORICO, TITULO_OUTROS } from '../src/configLogic.ts';

const raiz = path.resolve(import.meta.dirname, '..');
const ler = (rel) => fs.readFileSync(path.join(raiz, rel), 'utf8').replace(/\r\n/g, '\n');

// O catálogo real do servidor (os 154 ajustes): a tela tem que mostrar todos, hoje e quando alguém acrescentar um.
const { CATALOGO } = await import(pathToFileURL(path.resolve(raiz, '..', '..', 'src', 'core', 'painelConfig.js')).href);
const itens = CATALOGO.map((i) => ({ chave: i.chave, rotulo: i.rotulo, grupo: i.grupo, tipo: i.tipo, descricao: i.descricao ?? '', secreto: i.tipo === 'segredo', confirmar: i.confirmar ?? undefined, padrao: i.padrao }));

test('o catálogo tem 154 ajustes e cada um aparece em exatamente um grupo da tela (nada se perde)', () => {
  assert.equal(itens.length, 154);
  const grupos = gruposDaTela(itens);
  assert.equal(grupos.reduce((s, g) => s + g.total, 0), 154);
  const vistos = new Map();
  for (const g of grupos) for (const i of ajustesDoGrupo(itens, g.grupo)) vistos.set(i.chave, (vistos.get(i.chave) ?? 0) + 1);
  for (const i of itens) assert.equal(vistos.get(i.chave), 1, i.chave);
  for (const i of itens) assert.equal(grupoNaTela(i), ehAvancado(i) ? GRUPO_AVANCADO : i.grupo);
  // as avançadas não engolem tudo nem ficam vazias
  const av = grupos.find((g) => g.grupo === GRUPO_AVANCADO);
  assert.ok(av && av.total >= 30 && av.total <= 90, `avançadas com ${av?.total}`);
});

test('ordem dos grupos: Geral primeiro, Chaves perto do fim e "Opções avançadas" sempre por último', () => {
  const nomes = gruposDaTela(itens).map((g) => g.grupo);
  assert.equal(nomes[0], 'Geral');
  assert.equal(nomes[nomes.length - 1], GRUPO_AVANCADO);
  assert.equal(nomes[nomes.length - 2], 'Chaves');
  assert.equal(GRUPO_AVANCADO, 'Opções avançadas');
  assert.equal(rotuloDoGrupo('Geral'), 'Geral', 'o "Região e fontes" saiu com os níveis');
  assert.equal(rotuloDoGrupo('Voz'), 'Voz');
  assert.ok(!itens.some((i) => i.grupo === GRUPO_AVANCADO), 'nenhum ajuste do servidor usa o nome do grupo da tela');
});

test('o que vai para as avançadas: modelos, vozes, prazos, limites técnicos e recursos internos; o resto fica no grupo dele', () => {
  const av = (chave) => ehAvancado(itens.find((i) => i.chave === chave));
  for (const c of ['GEMINI_MODEL', 'GROQ_MODEL', 'LOCAL_LLM_MODEL', 'YUI_TTS_OMNIROUTE_MODELO', 'YUI_TTS_OMNIROUTE_VOZ', 'YUI_TTS_OMNIROUTE_ESTILO', 'YUI_TTS_OMNIROUTE_TIMEOUT_MS', 'YUI_IA_RETENTATIVAS', 'YUI_IA_GEMINI_TEMPERATURA', 'YUI_IA_GEMINI_TIMEOUT_MS', 'YUI_TTS_USER_PER_MIN', 'YUI_TTS_MAX_CHARS', 'YUI_MONITORES_MS', 'REDDIT_FETCH_MODE', 'YUI_GOOGLE_APP_PUBLICADO', 'YUI_FASE_D', 'YUI_FACHADA', 'YOUTUBE_INTERVAL_MINUTES', 'YTDLP_UPDATE_HOUR']) assert.equal(av(c), true, c);
  for (const c of ['YUI_TTS_OMNIROUTE', 'YUI_TTS_ENABLED', 'YUI_VISION', 'YUI_FUSO', 'YUI_CLIMA_CIDADE_PADRAO', 'YUI_GOOGLE', 'YUI_GOOGLE_ESCRITA', 'YUI_REDE_DE_CASA', 'YUI_DESKTOP_AREAS_LIVRES', 'YUI_MEMORIA_V2', 'YUI_APRENDIZADO', 'YUI_LACO_DM', 'YUI_TAREFAS', 'YUI_INTERPRETADOR', 'AZURE_SPEECH_KEY', 'NVIDIA_API_KEY', 'AZURE_SPEECH_REGION', 'YUI_CANAL_APELACOES', 'YUI_MORNING_REPORT_HOUR', 'YUI_HISTORICO_DIAS', 'YUI_ALERTA_DISCO_GB', 'YUI_DL_MAX_FILESIZE_MB', 'YUI_UPLOAD_LIMIT_MB']) assert.equal(av(c), false, c);
});

test('um ajuste novo sem regra própria também tem lugar (por tipo), e chave de serviço nunca vai para as avançadas', () => {
  const novo = (tipo) => ehAvancado({ chave: `YUI_NOVO_${tipo}`, rotulo: 'x', grupo: 'G', tipo });
  assert.equal(novo('bool'), false);
  assert.equal(novo('enum'), false);
  assert.equal(novo('texto'), false);
  assert.equal(novo('segredo'), false);
  assert.equal(novo('int'), true);
  assert.equal(novo('decimal'), true);
  assert.ok(itens.filter((i) => i.tipo === 'segredo').every((i) => !ehAvancado(i)));
});

test('só o grupo escolhido é desenhado, e o grupo grande vem em partes com subtítulo', () => {
  for (const g of gruposDaTela(itens)) {
    const secoes = secoesDoGrupo(itens, g.grupo);
    assert.equal(secoes.reduce((s, x) => s + x.itens.length, 0), g.total, g.grupo);
    for (const x of secoes) assert.ok(x.itens.length <= 25, `${g.grupo} / ${x.titulo}: ${x.itens.length} cartões numa parte só`);
  }
  // Conversa (o maior) em partes; nada cai em "Outros" hoje
  const conversa = secoesDoGrupo(itens, 'Conversa');
  assert.deepEqual(conversa.map((x) => x.titulo), ['Conversa e memória', 'Planos, tarefas e raciocínio', 'Funções pela conversa', 'Live']);
  assert.ok(conversa.every((x) => x.itens.length <= 12));
  // um ajuste novo de Conversa sem parte vai para "Outros", no fim (nada some)
  const comNovo = [...itens, { chave: 'YUI_NOVO_X', rotulo: 'x', grupo: 'Conversa', tipo: 'bool' }];
  const fim = secoesDoGrupo(comNovo, 'Conversa').at(-1);
  assert.equal(fim.titulo, TITULO_OUTROS);
  assert.deepEqual(fim.itens.map((i) => i.chave), ['YUI_NOVO_X']);
  // nas avançadas, o subtítulo é o grupo de origem, na ordem dos botões
  const av = secoesDoGrupo(itens, GRUPO_AVANCADO).map((x) => x.titulo);
  assert.equal(av[0], 'Geral');
  assert.equal(new Set(av).size, av.length, 'cada grupo de origem aparece uma vez');
  // um grupo sem partes: uma parte só, sem subtítulo
  assert.deepEqual(secoesDoGrupo(itens, 'Geral').map((x) => x.titulo), [null]);
  assert.deepEqual(secoesDoGrupo(itens, null), []);
  const tela = ler('src/screens/AdminConfig.tsx');
  assert.match(tela, /const secoes = achados \? \[\{ titulo: null, itens: achados\.itens \}\] : secoesDoGrupo\(data\.itens, atual\);/);
  assert.match(tela, /\{secao\.itens\.map\(\(i\) => \(\s*<ConfigCard key=\{i\.chave\}/);
  assert.doesNotMatch(tela, /styles\.hidden/, 'nada de cartão escondido com display none: o que não está na tela não está na árvore');
  assert.doesNotMatch(tela, /data\.itens\.map\(/);
});

test('atalhos: a IA abre Inteligência e a Voz abre Voz; um grupo só de avançados leva às avançadas; sem pedido, Geral', () => {
  assert.equal(escolherGrupo(itens, 'Inteligência'), 'Inteligência');
  assert.equal(escolherGrupo(itens, 'Voz'), 'Voz');
  assert.equal(escolherGrupo(itens), 'Geral');
  assert.equal(escolherGrupo(itens, 'NaoExiste'), 'Geral');
  assert.equal(escolherGrupo(itens, GRUPO_AVANCADO), GRUPO_AVANCADO);
  const soAvancado = [...itens, { chave: 'YUI_PRAZO_X', rotulo: 'x', grupo: 'SoNumeros', tipo: 'int' }];
  assert.equal(escolherGrupo(soAvancado, 'SoNumeros'), GRUPO_AVANCADO);
  assert.equal(escolherGrupo([]), null);
  assert.match(ler('src/screens/AreaScreen.tsx'), /case 'voz': return pagina\(\(topo\) => <ConfigPainel key="voz" client=\{client\} grupoInicial="Voz"/);
});

test('busca em todos os grupos, avançadas incluídas (nome, descrição, grupo e a chave YUI_*), sem acento, limitada a 30 por vez', () => {
  const achou = buscarAjustes(itens, 'YUI_TTS_BARGE');
  assert.ok(achou.itens.some((i) => i.chave === 'YUI_TTS_BARGE_IN' || i.chave === 'YUI_TTS_BARGE_IN_MS'));
  assert.ok(buscarAjustes(itens, 'GEMINI_MODEL').itens.some((i) => i.chave === 'GEMINI_MODEL'), 'acha o que está nas avançadas');
  assert.ok(buscarAjustes(itens, 'rede de casa').itens.some((i) => i.chave === 'YUI_REDE_DE_CASA'));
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

test('as avançadas e a busca mostram a chave bruta YUI_*; os outros grupos não', () => {
  const tela = ler('src/screens/AdminConfig.tsx');
  assert.match(tela, /const mostrarChave = atual === GRUPO_AVANCADO \|\| Boolean\(achados\);/);
  assert.match(tela, /mostrarChave=\{mostrarChave\}/);
  assert.match(tela, /testID=\{`config-chave-\$\{item\.chave\}`\}/);
});

test('a tela tem os grupos, a ajuda das avançadas, os subtítulos e a busca com os ids de teste, e a edição segue travada quando o cofre não abre', () => {
  const tela = ler('src/screens/AdminConfig.tsx');
  for (const id of ['config-grupo-${g.grupo}', 'config-avancadas-ajuda', 'config-secao-${secao.titulo}', 'config-busca', 'config-busca-mais']) assert.ok(tela.includes(id), id);
  assert.doesNotMatch(tela, /NIVEIS|nivelDoAjuste|config-nivel/, 'os níveis saíram');
  assert.match(tela, /const editavel = data\.edicaoLigada && data\.problema !== 'cofre-ilegivel';/);
  assert.match(tela, /testID="config-cofre-ilegivel"/);
  assert.match(tela, /YUI_PAINEL_CONFIG_EDIT=false/);
});
