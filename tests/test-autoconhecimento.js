// AUTOCONHECIMENTO (src/core/autoconhecimento, YUI_AUTOCONHECIMENTO, padrão off): a Yui responde sobre ela mesma lendo o próprio código e os próprios ajustes.
//  A. a pergunta: o que é sobre ela e o que não é; o seguimento curto;
//  B. a leitura do código: a descrição e as funções de cada arquivo, só .js de src/, segredo escondido, o que mudou por dia, a busca (com pasta falsa e com o código de verdade);
//  C. a ficha: toda chave e todo arquivo citados existem, e o estado bate com a função que cada capacidade usa de verdade;
//  D. o retrato: tamanho, estado de agora, versão curta; E. quem recebe (só o dono, no privado); F. as portas: DM, chat e agente do Desktop, celular; nunca programa nem Programadora.
// Sem rede e sem IA (dublês), pasta temporária.
// Execução: npm run test:autoconhecimento   (node tests/test-autoconhecimento.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const RAIZ = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-autoconhecimento-'));
const DONO = '111111111111111111';
const MEMBRO = '222222222222222222';
const GUILD = '444444444444444444';
const DM = '777777777777777777';
Object.assign(process.env, {
  NODE_ENV: 'test', DATABASE_DIR: path.join(tmp, 'db'), YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: DONO, YUI_TRUSTED_IDS: '', YUI_MEMORY_ENABLED: 'false', YUI_ALERTS: 'false',
  LOG_LEVEL: 'error', YUI_APPROVALS_FILE: '', YUI_FUSO: 'America/Sao_Paulo', YUI_DESKTOP: 'ativo', YUI_CONTEXT_ENABLED: 'false', YUI_HISTORICO_COMPARTILHADO: 'false',
  YUI_DESKTOP_LOG: path.join(tmp, 'desktop.jsonl'), YUI_REMINDERS_FILE: path.join(tmp, 'lembretes.json'),
});
for (const k of ['YUI_AUTOCONHECIMENTO', 'YUI_PONTE_DE_CONVERSA', 'YUI_LACO_DM', 'YUI_POLICY_MODE', 'YUI_READ_ONLY', 'AI_BACKEND', 'AI_BASE_URL', 'YUI_IA_PERFIS', 'YUI_IA_PERFIS_ARQUIVO', 'YUI_IA_LOCAL_PRIVADA',
  'YUI_INTERPRETADOR', 'YUI_GOOGLE', 'YUI_LAB', 'GROQ_API_KEY', 'GEMINI_API_KEYS', 'GEMINI_API_KEY', 'YUI_FACHADA', 'YUI_VISION', 'YUI_WHATSAPP', 'YUI_CELULAR_FERRAMENTAS', 'YUI_EDICAO']) delete process.env[k];
fs.mkdirSync(path.join(tmp, 'db'), { recursive: true });
process.chdir(tmp);
let redeTentada = 0;
const fetchReal = globalThis.fetch;
globalThis.fetch = async (url, init) => { if (/^http:\/\/127\.0\.0\.1:/.test(String(url))) return fetchReal(url, init); redeTentada += 1; throw new Error('fetch bloqueado no teste'); };

const imp = (rel) => import(pathToFileURL(path.join(RAIZ, rel)).href);
const { initMemory } = await imp('src/core/index.js');
const { buildContext } = await imp('src/core/permissions.js');
const Pedido = await imp('src/core/autoconhecimento/pedido.js');
const Raio = await imp('src/core/autoconhecimento/raiox.js');
const Ficha = await imp('src/core/autoconhecimento/ficha.js');
const Retrato = await imp('src/core/autoconhecimento/retrato.js');
const A = await imp('src/core/autoconhecimento/index.js');
const conversa = await imp('src/cerebro/conversa.js');
const { createFakeAiBackend } = await imp('src/cerebro/iaFalsa.js');
const { despacharRotaDesktop, criarFioDoDesktop, versaoInstalada } = await imp('src/core/desktop/rotas.js');
await initMemory();

let passed = 0;
const falhas = [];
const test = async (nome, fn) => {
  try { A._esquecerPerguntas(); Raio._esquecerCodigo(); await fn(); passed += 1; console.log(`  ok   ${nome}`); } catch (err) { falhas.push(nome); console.log(`  FALHA ${nome}\n        ${String(err?.stack ?? err).split('\n').slice(0, 6).join('\n        ')}`); }
};
const tipo = (t) => Pedido.detectarPerguntaSobreEla(t)?.tipo ?? null;

console.log('A. A pergunta');
await test('perguntas sobre ela, cada uma com o seu tipo', () => {
  const casos = {
    quem: ['quem é você?', 'Yui, quem é você?', 'me fala sobre você', 'me conta um pouco sobre você mesma', 'você tem consciência?', 'vc é consciente?', 'você sabe como você funciona?', 'o que você sabe sobre você mesma?', 'se apresenta',
      'quem és tu?', 'vc é quem?', 'o que é vc afinal?', 'fala um pouco sobre você', 'fale sobre você', 'você é uma ia?', 'vc é um robô?'],
    faz: ['o que você sabe fazer?', 'oi Yui, o que vc consegue fazer?', 'o que você faz?', 'quais são as suas funções?', 'me fala tudo que você sabe fazer', 'o que você pode fazer no celular?',
      'que funções você tem?', 'lista suas funções', 'pra que você serve?', 'o que mais você sabe fazer?', 'que que vc sabe fazer', 'o que você consegue fazer no meu pc?'],
    capaz: ['você consegue ver imagens?', 'você sabe ler documentos?', 'você consegue controlar as luzes da casa?', 'você já consegue ler o meu whatsapp?'],
    funciona: ['como você funciona?', 'como funciona a sua memória?', 'como que funciona o seu whatsapp por dentro?', 'como você decide pesquisar na web?', 'como você ouve na call?', 'como você pensa?',
      'como a sua memória funciona?', 'como é que funciona a tua memória?', 'como você gera imagens?'],
    codigo: ['olha o seu código e me explica a voz', 'quantas linhas de código você tem?', 'me explica o seu código', 'quantos arquivos você tem?', 'qual parte do seu código cuida da memória?'],
    analise: ['se analisa', 'tem como você se analisar?', 'faz uma autoanálise', 'quais são os seus pontos fracos?', 'você consegue se avaliar?', 'você tem autoconsciência?',
      'tem como a yui se analisar em código para ela mesma?', 'se analisa e me diz seus pontos fracos', 'o que dá pra melhorar em você?', 'analisa você mesma'],
    ligado: ['qual versão você está rodando?', 'qual é a sua versão?', 'o que está ligado em você?', 'o que tá desligado em você?', 'você está atualizada?', 'quais funções estão ligadas?'],
    mudou: ['o que mudou em você?', 'o que mudou em você essa semana?', 'quais as suas novidades?', 'como foi a sua evolução?', 'quando você nasceu?', 'o que você aprendeu de novo?'],
    falta: ['o que falta em você?', 'o que você ainda não sabe fazer?', 'quais são os seus limites?', 'o que ainda te falta?'],
    comparar: ['o que falta para você ser o Jarvis?', 'você é igual à Cortana?', 'e aí, vc já tá parecida com o jarvis?', 'falta muito pra virar o jarvis?', 'vc é melhor que a cortana?', 'quão longe você está do jarvis?'],
  };
  for (const [esperado, frases] of Object.entries(casos)) for (const f of frases) assert.equal(tipo(f), esperado, f);
});
await test('conversa comum, pedido e pergunta sobre outra coisa ficam fora', () => {
  for (const f of ['', 'oi', 'como você está?', 'tudo bem com você?', 'o que você acha do GTA?', 'o que você faria no meu lugar?', 'o que você fez hoje?', 'você consegue me mandar a letra de uma música?', 'você pode tocar uma música agora?',
    'você consegue ver isso?', 'qual a versão do Windows mais nova?', 'como funciona a memória RAM?', 'como funciona o golpe do cassino?', 'toca a trilha do Jarvis', 'quem é o Jarvis?', 'o que falta para eu terminar o projeto?',
    'seu lembrete não tocou', 'se analisar bem, dá pra ir de ônibus', 'o que mudou no GTA essa semana?', 'me lembra de olhar o código amanhã', 'lê o meu zap', 'o que você sabe sobre mim?', 'você sabe que horas são?',
    'olha https://exemplo.com e me diz o que você sabe fazer', `${'texto colado '.repeat(40)} quem é você?`]) assert.equal(tipo(f), null, f);
  // da segunda revisão: jeito de falar no chat, e o que só parece ser sobre ela
  for (const [t, l] of Object.entries({
    faz: [
      'o q vc sabe fazer', 'oque vc sabe fazer', 'o q vc faz?', 'o que vc sabe fazer hein', 'o que vc sabe fazer kkk', 'o que vc sabe fazer mano',
      'o que vc faz de bom', 'do que vc é capaz?', 'no que vc pode me ajudar?', 'com o que vc me ajuda?', 'o que eu posso te pedir?', 'quais recursos vc tem',
      'quais sao suas funcionalidades', 'me mostra suas habilidades', 'em que você pode ajudar?',
    ],
    mudou: [
      'oque mudou em vc', 'o que vc tem de novo?', 'tem novidade em vc?', 'como foi sua evolução desde o começo', 'vc foi atualizada?',
    ],
    funciona: [
      'como q vc funciona', 'como é q tu funciona', 'como vc lembra das coisas?', 'como vc lembra de mim?', 'onde fica salva sua memoria?', 'onde vc guarda minhas conversas?',
      'como funciona sua memória de longo prazo?',
    ],
    quem: [
      'quem é você kkkk', 'quem é vc mano',
    ],
    codigo: [
      'seu codigo tem quantas linhas', 'seu codigo ta organizado?', 'me fala do seu codigo', 'da uma olhada no seu codigo', 'em que arquivo do seu codigo fica a voz?', 'vc tem acesso ao seu codigo?',
      'vc consegue ler seu proprio codigo?', 'olha o seu código', 'lê o seu código e me diz como funciona a memória', 'onde no seu código fica a parte do whatsapp?', 'o que tem no seu código sobre a agenda?', 'como é o seu código por dentro?',
      'quem cuida da voz no seu código?',
    ],
    capaz: [
      'vc consegue mandar mensagem no whatsapp', 'vc consegue mandar mensagens no whatsapp', 'vc consegue me ouvir?', 'vc consegue me ligar?',
    ],
    comparar: [
      'vc ta mais pra jarvis', 'você se parece com a cortana?', 'falta muito pra ser um jarvis?', 'vc ta longe do jarvis ainda?', 'o que falta em você pra virar uma cortana?',
    ],
    origem: [
      'qual modelo de ia vc usa?', 'que modelo vc ta usando', 'qual ia ta por tras de vc', 'vc é o chatgpt?', 'vc usa o gemini?', 'quem te criou?',
      'quem te fez', 'quem te programou?', 'vc roda onde?', 'em que computador vc roda?', 'em que linguagem vc foi feita?', 'onde você mora?',
      'quem é o seu criador?',
    ],
    analise: [
      'quais são os seus problemas?', 'quais seus pontos fracos hein', 'quais os seus defeitos?',
    ],
  })) for (const f of l) assert.equal(tipo(f), t, f);
  for (const f of [
    'o seu codigo travou aqui', 'como rodo o seu codigo?', 'onde colo o seu codigo?', 'por que o seu codigo nao salva o arquivo',
    'no seu codigo faltou o import', 'mostra o seu codigo completo', 'revisa seu codigo, ta faltando ponto e virgula', 'o seu codigo ta lindo, manda pro github',
    'olha o seu codigo, ta dando exception', 'qual seu código postal', 'qual o seu codigo de amizade no nintendo', 'no seu codigo a lista nao aparece',
    'muda a cor no seu codigo', 'o seu código é em python ou js?', 'como funciona o seu plano de estudos', 'como funciona a sua lista de compras',
    'como funciona a sua ideia de modelo de negocio', 'como funciona o seu sistema de pontos que vc propos', 'como vc ve a conversa que eu tive com meu chefe', 'como vc entende a letra dessa musica',
    'como vc acessa a internet no linux', 'falta muito pra chegar na fase do jarvis', 'quanto falta pra terminar o filme da cortana', 'a gente ta longe de chegar na parte do jarvis',
    'o que falta pra chegar no jarvis do gta', 'vc ta com o jarvis aberto?', 'finge que vc é o jarvis', 'qual é o seu problema?',
    'qual seu problema mano', 'onde vc guarda as chaves do carro no gta?', 'quem te contou isso?', 'quem te falou do gta?',
    'que modelo de carro vc recomenda?', 'qual modelo vc acha melhor?', 'que modelo de celular vc usa no gta?', 'onde vc fica no mapa do gta?',
    'vc usa o gemini pra traduzir isso?', 'que ia vc recomenda pra editar video?', 'quem criou o gta?', 'onde eu guardo minhas conversas do whatsapp?',
    'como vc sabe que é verdade?', 'o que eu posso pedir no ifood?', 'no que vc está pensando?', 'você consegue me ligar o pc?',
    'o que vc tem de novo no gta?', 'vc é o cara', 'novidades do gta?', 'tem novidade no servidor?',
    'foi atualizada a lista?', 'e o plano de estudos?', 'como funciona o seu guia de armas',
  ]) assert.equal(tipo(f), null, f);
  // da revisão: pedidos, opinião, o código que ELA escreveu para o dono, versões e limites de outra coisa
  for (const f of [
    'como você cria um bot no discord?', 'como você sabe disso?', 'como você fala isso em inglês?', 'como você decide qual é o melhor carro do gta?',
    'como você acessa o roteador da claro?', 'como você vê o futuro do brasil?', 'como funciona o seu exemplo de cima?', 'como funciona o seu jorge?',
    'você pode abrir o spotify?', 'você pode desligar o pc?', 'vc pode marcar dentista sexta?', 'você pode tocar uma música?',
    'vc pode falar mais devagar?', 'você pode repetir?', 'você pode explicar o que é um ponteiro?', 'vc pode contar uma piada?',
    'o seu código não funcionou, deu erro', 'esse seu código tá errado', 'testa o seu código antes de mandar', 'meu projeto em python, arruma seu codigo que vc mandou',
    'olha o seu código de amigo do steam', 'quantos arquivos você tem na pasta de downloads?', 'quantas linhas de código você tem que mudar no meu script?', 'que versão do windows vc acha melhor?',
    'vc sabe qual versão do minecraft saiu?', 'o que tá ligado na sua casa?', 'você está atualizada sobre o gta?', 'o que você aprendeu de novo sobre o gta 6?',
    'o que vc ganhou de natal?', 'como você começou o dia?', 'o que falta na sua lista?', 'quais são os seus limites de horário pra reunião?',
    'quais os seus problemas com o gta 6?', 'tudo que você sabe fazer é reclamar', 'você sabe quem é a cortana?', 'você já viu o filme do homem de ferro com o jarvis?',
    'como desinstalar a cortana do meu pc, você sabe?', 'você pode desativar a cortana no windows?', 'você sabe tocar jarvis do the weeknd?', 'me ajuda a fazer uma autoavaliação pro meu trabalho',
    'preciso entregar uma autoanálise na faculdade', 'autoconhecimento é importante né', 'se analisa o clima de amanhã', 'se estuda pra prova',
    'se avalia de 0 a 10 esse meu texto', 'você pode se examinar no médico?', 'como você está?', 'tudo bem com você?',
    'o que você acha do GTA?', 'o que você faria no meu lugar?', 'o que você fez hoje?', 'o que você faz hoje?',
    'toca a trilha do Jarvis', 'quem é o Jarvis?', 'você consegue me mandar a letra de uma música?', 'você consegue tocar aquela música do legião?',
    'vc sabe ler esse arquivo?', 'como vai você?', 'seu lembrete não tocou', 'o que mudou no GTA essa semana?',
    'o que mudou na última atualização?', 'lê o meu zap', 'o que você sabe sobre mim?', 'sobre o que você quer falar?',
    'qual sua música favorita?', 'como você se chama?', 'o que você tem?', 'quantos anos você tem?',
    'você tem namorado?', 'como foi sua noite?', 'sua história é boa mas muda o final', 'qual a sua opinião sobre o jarvis?',
    'cria um sistema tipo jarvis pra mim', 'você é linda', 'você é demais', 'o que é isso?',
    'quem é você na fila do pão?',
  ]) assert.equal(tipo(f), null, f);
  for (const f of [null, undefined, 42, {}, []]) assert.doesNotThrow(() => Pedido.detectarPerguntaSobreEla(f));
});
await test('o assunto vai limpo; o seguimento curto só como "e a voz?"', () => {
  assert.deepEqual(Pedido.detectarPerguntaSobreEla('como funciona a sua memória por dentro?'), { tipo: 'funciona', assunto: 'memoria' });
  assert.deepEqual(Pedido.detectarPerguntaSobreEla('olha o seu código e me explica o WhatsApp'), { tipo: 'codigo', assunto: 'whatsapp' });
  assert.deepEqual(Pedido.detectarSeguimento('e a voz?'), { tipo: 'funciona', assunto: 'voz' });
  assert.deepEqual(Pedido.detectarSeguimento('e o seu WhatsApp'), { tipo: 'funciona', assunto: 'whatsapp' });
  for (const f of ['e aí?', 'e agora?', 'a voz?', 'e o que eu faço com isso tudo aqui agora então?', 'e o dólar?', 'e o gta?', 'e o jogo de ontem?', 'e o tempo amanhã?', 'e a minha mensagem?', 'e a música que eu pedi?']) assert.equal(Pedido.detectarSeguimento(f), null, f);
});

console.log('B. A leitura do código');
const falsa = path.join(tmp, 'copia');
const grava = (rel, texto, dia) => { const p = path.join(falsa, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, texto); if (dia) fs.utimesSync(p, new Date(`${dia}T15:00:00Z`), new Date(`${dia}T15:00:00Z`)); };
grava('src/core/whatsapp/leitor.js', '// Lê as mensagens do WhatsApp do dono e monta o resumo, sem marcar como lida.\n// Segunda linha.\nexport const TETO = 6;\n/**\n * Resume a conversa pedida. Nunca lança.\n * @param {string} x\n */\nexport async function resumir(x) { return x; }\nexport function _interna() {}\n', '2026-12-20');
grava('src/services/tts/voz.js', "import fs from 'node:fs';\nimport path from 'node:path';\n\n/**\n * A voz dela: transforma o texto da resposta em fala, frase por frase.\n */\nexport function falar() {}\n", '2026-12-20');
grava('src/semComentario.js', 'export const x = 1;\n', '2026-12-10');
for (let i = 0; i < 12; i += 1) grava(`src/core/base/m${i}.js`, `// Módulo de base número ${i}, só para fazer volume na cópia falsa.\nexport const v${i} = ${i};\n`, '2026-12-01');
grava('src/core/comSegredo.js', `// Exemplo antigo que ficou no comentário: a chave era gsk_${'a1B2'.repeat(13)} e já foi trocada.\nexport const y = 2;\n`, '2026-12-01');
grava('src/data/coisas.json', '{"nao":"ler"}');
grava('.env', 'SEGREDO=nao-ler\n');
grava('secrets/chave.js', '// este arquivo mora em secrets e não pode ser lido pelo raio-x de jeito nenhum\n');
grava('package.json', JSON.stringify({ scripts: { 'test:a': 'x', 'test:b': 'x', start: 'x' } }));
grava('.versao-instalada', 'abcdef1234567890abcdef1234567890abcdef12\n', '2026-12-20');
await test('a descrição é o comentário do começo, mesmo depois dos imports; as funções vêm com a primeira frase', async () => {
  const c = await Raio.lerCodigo({ raiz: falsa });
  const de = (n) => c.arquivos.find((a) => a.caminho.endsWith(n));
  assert.match(de('leitor.js').descricao, /^Lê as mensagens do WhatsApp do dono[\s\S]*Segunda linha\.$/);
  assert.deepEqual(de('leitor.js').exporta, [{ nome: 'TETO', doc: '' }, { nome: 'resumir', doc: 'Resume a conversa pedida.' }]);
  assert.match(de('voz.js').descricao, /^A voz dela: transforma o texto/);
  assert.equal(de('semComentario.js').descricao, '');
  assert.equal(de('leitor.js').area, 'WhatsApp');
  assert.equal(c.testes, 2);
  assert.equal(c.linhas, c.arquivos.reduce((n, a) => n + a.linhas, 0));
});
await test('só .js de src/: nada de secrets, .env nem JSON; segredo num comentário sai escondido', async () => {
  const lidos = [];
  const fsp = { ...fs.promises, readdir: fs.promises.readdir, stat: fs.promises.stat, readFile: (p, ...r) => { lidos.push(path.relative(falsa, p).replace(/\\/g, '/')); return fs.promises.readFile(p, ...r); } };
  const c = await Raio.lerCodigo({ raiz: falsa, fsp });
  assert.deepEqual(lidos.filter((p) => !/^src\/.*\.js$/.test(p)), ['package.json']);
  const tudo = JSON.stringify(c);
  assert.ok(!tudo.includes('gsk_a1B2') && /segredo oculto/.test(tudo));
});
await test('o que mudou por dia: o dia da cópia inteira não conta', async () => {
  const m = Raio.mudancasPorDia(await Raio.lerCodigo({ raiz: falsa }));
  assert.deepEqual(m, [{ dia: '2026-12-20', arquivos: 2, areas: ['voz', 'WhatsApp'] }, { dia: '2026-12-10', arquivos: 1, areas: ['base'] }].map((x) => ({ ...x, areas: m.find((y) => y.dia === x.dia).areas })));
  assert.deepEqual(new Set(m[0].areas), new Set(['voz', 'WhatsApp']));
  assert.deepEqual(Raio.mudancasPorDia(null), []);
});
await test('a busca acha pelo assunto e pelo apelido; sem nada parecido, vazio', async () => {
  const c = await Raio.lerCodigo({ raiz: falsa });
  assert.equal(Raio.procurarNoCodigo(c, 'zap')[0].caminho, 'src/core/whatsapp/leitor.js');
  assert.equal(Raio.procurarNoCodigo(c, 'falar')[0].caminho, 'src/services/tts/voz.js');
  assert.deepEqual(Raio.procurarNoCodigo(c, 'helicoptero'), []);
  assert.deepEqual(Raio.procurarNoCodigo(null, 'voz'), []);
});
let real = null;
await test('o código de verdade: ela se lê inteira em pouco tempo e acha as próprias partes', async () => {
  const t0 = performance.now();
  real = await Raio.lerCodigo({ raiz: RAIZ });
  assert.ok(performance.now() - t0 < 20_000, 'leitura lenta demais');
  assert.ok(real.arquivos.length > 400 && real.linhas > 50_000 && real.testes > 200, `${real.arquivos.length} arquivos`);
  assert.ok(real.arquivos.filter((a) => a.descricao).length > real.arquivos.length * 0.8, 'a maioria se descreve');
  for (const [assunto, pasta] of [['whatsapp', 'src/core/whatsapp/'], ['memoria', 'src/core/memory/'], ['laboratorio', 'src/core/laboratorio/'], ['letras', 'src/core/letras/'], ['lembretes', 'src/reminders/'], ['celular', 'src/core/celular/']]) {
    const achados = Raio.procurarNoCodigo(real, assunto).map((a) => a.caminho);
    assert.ok(achados.some((p) => p.startsWith(pasta)), `${assunto}: ${achados.join(', ')}`);
  }
});
await test('o índice é lido uma vez por processo; se falhar, a próxima pergunta tenta de novo', async () => {
  const a = Raio.codigoDoProcesso({ raiz: falsa });
  assert.equal(Raio.codigoDoProcesso({ raiz: falsa }), a);
  assert.ok((await a).arquivos.length > 10);
  assert.equal(await Raio.codigoDoProcesso({ raiz: path.join(tmp, 'nao-existe') }), null);
  await new Promise((r) => setImmediate(r));
  assert.notEqual(Raio.codigoDoProcesso({ raiz: path.join(tmp, 'nao-existe') }), a);
});

console.log('C. A ficha diz a verdade');
await test('toda chave citada é lida por outra parte do código, e todo arquivo e toda pasta citados existem', () => {
  const fontes = [];
  (function andar(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== 'autoconhecimento') andar(p); } else if (e.name.endsWith('.js')) fontes.push(fs.readFileSync(p, 'utf8')); } }(path.join(RAIZ, 'src')));
  for (const c of Ficha.CAPACIDADES) {
    assert.ok(fs.existsSync(path.join(RAIZ, c.codigo)), `${c.id}: ${c.codigo}`);
    assert.ok(Raio.descricaoDoArquivo(fs.readFileSync(path.join(RAIZ, c.codigo), 'utf8')), `${c.id}: ${c.codigo} precisa se descrever no começo`);
    for (const k of c.chaves) assert.ok(fontes.some((t) => new RegExp(`\\b${k}\\b`).test(t)), `${c.id}: ninguém lê ${k}`);
    assert.equal(c.termos, Pedido.normalizar(c.termos), `${c.id}: termos sem acento e em minúsculas`);
  }
  for (const [p] of Raio.AREAS) assert.ok(fs.existsSync(path.join(RAIZ, p)), p);
  assert.equal(new Set(Ficha.CAPACIDADES.map((c) => c.id)).size, Ficha.CAPACIDADES.length);
});
await test('o estado bate com a função que a própria capacidade usa, ligada e desligada', async () => {
  const g = await imp('src/integrations/google/config.js');
  const { nivelDoWhatsApp } = await imp('src/core/whatsapp/modo.js');
  const { labLigado } = await imp('src/core/laboratorio/servico.js');
  const { modosLigado } = await imp('src/core/modos/servico.js');
  const { letrasLigado } = await imp('src/core/letras/servico.js');
  const { visionSettings } = await imp('src/services/vision.js');
  const { dmAssuntoLigado } = await imp('src/cerebro/dmAssunto.js');
  const { youtubeLigado } = await imp('src/adaptadores/youtube/adaptador.js');
  const { semCodigoLigado } = await imp('src/core/orquestracao/semCodigo.js');
  const { modoAutomelhoria } = await imp('src/core/automelhoria/modo.js');
  const { getTtsConfig } = await imp('src/services/tts/config.js');
  const on = (b) => (b ? 'ligado' : 'desligado');
  const reais = {
    google: (e) => (!g.googleLigado(e) ? 'desligado' : g.escritaLigada(e) ? 'ligado' : 'só leitura'),
    whatsapp: (e) => ({ off: 'desligado', leitura: 'só leitura', ativo: 'ligado' }[nivelDoWhatsApp(e)]),
    laboratorio: (e) => on(labLigado(e)), modos: (e) => on(modosLigado(e)), voz: (e) => on(getTtsConfig(e).enabled || e.YUI_DESKTOP?.trim().toLowerCase() === 'ativo'), lembretes: (e) => on(String(e.YUI_REMINDERS_ENABLED ?? 'true').trim().toLowerCase() !== 'false'), visao: (e) => on(visionSettings(e).enabled), iniciativa: (e) => on(dmAssuntoLigado(e)),
    live: (e) => on(youtubeLigado(e)), confirmacao: (e) => on(semCodigoLigado(e)), automelhoria: (e) => (modoAutomelhoria(e) === 'propor' ? 'só propõe' : 'desligado'),
  };
  for (const [id, daFuncao] of Object.entries(reais)) {
    const c = Ficha.CAPACIDADES.find((x) => x.id === id);
    for (const v of [undefined, '', 'off', 'false', 'true', 'ativo', ' Ativo ', '1', 'sim', 'on', 'leitura', 'propor', 'total', 'observar', 'qualquer', 'não', 's', 'n']) {
      const e = Object.fromEntries(c.chaves.map((k) => [k, v]));
      assert.equal(c.estado(e), daFuncao(e), `${id} com ${JSON.stringify(v)}`);
    }
  }
  assert.equal(Ficha.CAPACIDADES.find((c) => c.id === 'google').estado({ YUI_GOOGLE: 'true' }), 'só leitura');
  // o modelo de casa: a chave sem um endereço aceito não conta como ligada
  const { configDoLocal } = await imp('src/core/desktop/yuiLocal.js');
  const local = Ficha.CAPACIDADES.find((c) => c.id === 'local');
  for (const url of [undefined, '', 'nada', 'http://exemplo.com:1234', 'http://127.0.0.1:1234', 'http://aparelho.local:1234']) for (const k of [undefined, 'off', 'ativo']) {
    const e = { YUI_DESKTOP: 'ativo', YUI_DESKTOP_LOCAL: k, YUI_DESKTOP_LOCAL_URL: url };
    assert.equal(local.estado(e), on(configDoLocal(e).ligada), JSON.stringify(e)); assert.equal(local.estado({ ...e, YUI_DESKTOP: 'off' }), 'desligado');
  }
});
await test('o que ela diz que faz também depende das chaves: a parte desligada não é contada como feita', async () => {
  const { alterarLigado } = await imp('src/integrations/google/config.js');
  const { ferramentasDoCelularLigadas } = await imp('src/core/celular/ferramentas.js');
  const { celularLigado } = await imp('src/core/celular/apps.js');
  const { letrasLigado } = await imp('src/core/letras/servico.js');
  const { artesLigadas } = await imp('src/handlers/artes.js');
  const { entregaAtiva } = await imp('src/core/tarefas/orquestrador.js');
  const { planosLigados } = await imp('src/core/planos/pedido.js');
  const { nivelDoWhatsApp } = await imp('src/core/whatsapp/modo.js');
  const { modoDaEntradaDoDono } = await imp('src/core/live/entradaAutoDono.js');
  const { modoDaEntradaAuto } = await imp('src/core/liveAmigos/modo.js');
  const { getTtsConfig } = await imp('src/services/tts/config.js');
  const falta = (id, e) => Retrato.capacidadesAgora(e).find((c) => c.id === id).falta;
  for (const v of [undefined, 'off', 'observar', 'ligado', 'ativo', 'true']) {
    assert.equal(/na do dono/.test(faz('live', { YUI_LIVE_DONO_AUTO: v })), modoDaEntradaDoDono({ YUI_LIVE_DONO_AUTO: v }) === 'ligado', String(v));
    const amigos = modoDaEntradaAuto({ YUI_LIVE_ENTRADA_AUTO: v }) === 'ligado';
    assert.equal(/de amigos/.test(faz('live', { YUI_LIVE_ENTRADA_AUTO: v })), amigos, String(v)); assert.equal(/pronto, mas desligado/.test(falta('live', { YUI_LIVE_ENTRADA_AUTO: v })), !amigos, String(v));
    // sem a porta do Desktop, nem ele nem o celular são contados
    const semApp = { YUI_DESKTOP: v, YUI_CELULAR_FERRAMENTAS: 'ativo', YUI_GOOGLE: 'true' }; const temApp = v === 'ativo';
    assert.equal(/Desktop/.test(faz('conversa', semApp)), temApp); assert.equal(/Desktop/.test(faz('voz', semApp)), temApp);
    assert.equal(Retrato.capacidadesAgora(semApp).find((c) => c.id === 'celular').estado, temApp ? 'ligado' : 'desligado');
    assert.equal(/ouvir a minha resposta/.test(faz('voz', { YUI_DESKTOP: 'ativo', YUI_TTS_OMNIROUTE: v })), getTtsConfig({ YUI_TTS_OMNIROUTE: v }).omniroute === true, String(v));
    assert.equal(/respondo falando/.test(faz('voz', { YUI_TTS_ENABLED: v })), getTtsConfig({ YUI_TTS_ENABLED: v }).enabled, String(v));
  }
  assert.ok(!/agenda/.test(faz('celular', { YUI_CELULAR_FERRAMENTAS: 'ativo' })), 'sem o Google não há agenda para ver');
  assert.ok(!/lembrete/.test(faz('celular', { YUI_CELULAR_FERRAMENTAS: 'ativo', YUI_DESKTOP_FERRAMENTAS_SERVIDOR: 'off' })));
  assert.ok(!/remarco[^;]*tarefas/.test(faz('google', { YUI_GOOGLE: 'true', YUI_GOOGLE_ESCRITA: 'ativo', YUI_GOOGLE_ALTERAR: 'ativo' })), 'tarefa não se remarca');
  function faz(id, e) { return Retrato.capacidadesAgora(e).find((c) => c.id === id).faz; }
  for (const a of [undefined, 'off', 'ativo', 'true']) for (const b of [undefined, 'off', 'ativo', 'true']) {
    const g = { YUI_GOOGLE: 'true', YUI_GOOGLE_ESCRITA: a, YUI_GOOGLE_ALTERAR: b };
    assert.equal(/cancelo/.test(faz('google', g)), alterarLigado(g), JSON.stringify(g)); assert.equal(/crio/.test(faz('google', g)), a === 'ativo');
    const c = { YUI_CELULAR_FERRAMENTAS: a, YUI_CELULAR_APPS: b };
    assert.equal(/lembrete/.test(faz('celular', c)), ferramentasDoCelularLigadas(c)); assert.equal(/rota/.test(faz('celular', c)), celularLigado(c));
    const t = { YUI_TAREFAS: a, YUI_TAREFAS_ENTREGA: b };
    assert.equal(/novidade/.test(faz('objetivos', t)), a === 'ativo' && entregaAtiva(t));
    assert.equal(/planos/.test(faz('objetivos', { YUI_PLANOS: b })), planosLigados({ YUI_PLANOS: b }));
    assert.equal(/letra/.test(faz('musica', { YUI_LETRAS: a })), letrasLigado({ YUI_LETRAS: a })); assert.equal(/refaço/.test(faz('artes', { YUI_ARTES: b })), artesLigadas({ YUI_ARTES: b }));
    assert.equal(/envio texto/.test(faz('whatsapp', { YUI_WHATSAPP: a })), nivelDoWhatsApp({ YUI_WHATSAPP: a }) === 'ativo');
  }
  assert.match(faz('confirmacao', { YUI_SEM_CODIGO: 'ativo' }), /formatar disco[\s\S]*ainda pedem/); assert.match(faz('confirmacao', { YUI_SEM_CODIGO: 'total' }), /parear aparelho novo[\s\S]*ainda pedem/);
});
await test('os marcos estão em ordem e o texto não tem travessão nem nome de ninguém', () => {
  const dias = Ficha.HISTORIA.map(([d]) => d);
  assert.deepEqual(dias, [...dias].sort());
  for (const d of dias) assert.match(d, /^2026-\d\d-\d\d$/);
  assert.ok(!/\u2014|\d+\.\d+\.\d+\.\d+|@|https?:/.test(JSON.stringify([Ficha.CAPACIDADES, Ficha.AINDA_NAO, Ficha.HISTORIA, Ficha.COMPARACAO])));
  for (const [area, ...r] of Ficha.COMPARACAO) { assert.equal(r.length, 5, area); for (const n of r.slice(0, 4)) assert.ok(Number.isInteger(n) && n >= 0 && n <= 5, area); }
});

console.log('D. O retrato');
const TIPOS = ['quem', 'faz', 'capaz', 'funciona', 'codigo', 'analise', 'ligado', 'mudou', 'falta', 'comparar', 'origem'];
const LIGADA = { YUI_AUTOCONHECIMENTO: 'ativo', YUI_WHATSAPP: 'leitura', YUI_DESKTOP: 'ativo', YUI_LAB: 'ativo', YUI_MEMORY_ENABLED: 'true' };
await test('todo tipo cabe no teto, com ou sem o código lido, e sempre leva a regra de como falar de si', () => {
  for (const t of TIPOS) for (const codigo of [real, null]) for (const curto of [false, true]) for (const assunto of ['', 'memoria', 'whatsapp voz']) {
    const b = Retrato.montarRetrato({ tipo: t, assunto }, { env: LIGADA, codigo, versao: 'abcdef1', versaoEm: Date.parse('2026-12-20T15:00:00Z'), dePe: 7200, curto });
    assert.ok(b.length <= (curto ? Retrato.TETO_CURTO : Retrato.TETO), `${t} curto=${curto}: ${b.length}`);
    assert.match(b, /\[SOBRE VOCÊ MESMA/); assert.match(b, /\[COMO FALAR DE SI\][\s\S]*não é ter consciência/); assert.match(b, /Versão no ar: abcdef1, instalada em 20\/12\/2026/); assert.match(b, /de pé há 2 h/);
    if (!codigo) assert.ok(!/undefined|null|NaN|\[object/.test(b), t); // com o código, a palavra pode vir de um comentário dele
  }
});
await test('o estado é o de agora: a mesma pergunta muda quando a chave muda', () => {
  const com = (env) => Retrato.montarRetrato({ tipo: 'funciona', assunto: 'whatsapp' }, { env });
  assert.match(com({}), /WhatsApp \[desligado\]/); assert.match(com({ YUI_WHATSAPP: 'leitura' }), /WhatsApp \[só leitura\]/); assert.match(com({ YUI_WHATSAPP: 'ativo' }), /WhatsApp \[ligado\]/);
  const faz = Retrato.montarRetrato({ tipo: 'faz', assunto: '' }, { env: { YUI_LAB: 'ativo' } });
  assert.match(faz, /- laboratório \[ligado\]/); assert.ok(!/- WhatsApp \[/.test(faz), 'desligado não é listado como feito'); assert.match(faz, /Pronto, mas desligado: [^\n]*WhatsApp/);
});
await test('a análise aponta o que o próprio código mostra; a comparação avisa que é estimativa', () => {
  const b = Retrato.montarRetrato({ tipo: 'analise', assunto: '' }, { env: LIGADA, codigo: real });
  const maior = [...real.arquivos].sort((x, y) => y.linhas - x.linhas)[0].caminho.split('/').at(-1);
  assert.ok(b.includes(maior)); assert.match(b, /arquivos não se descrevem/);
  assert.match(Retrato.montarRetrato({ tipo: 'comparar', assunto: '' }, {}), /estimativa, não medição[\s\S]*Jarvis[\s\S]*Cortana/);
});

await test('a explicação começa pelo arquivo principal da parte, e o que só roda com uma chave desligada vai avisado e por último', () => {
  const b = (env, curto) => Retrato.montarRetrato({ tipo: 'funciona', assunto: 'memoria' }, { env, codigo: real, curto });
  const trechos = (t) => t.split('\n').filter((l) => /^- src\//.test(l));
  assert.match(trechos(b({}, false))[0], /memory\/store\.js[\s\S]*busca por/); assert.match(trechos(b({}, true))[0], /memory\/store\.js/);
  for (const l of trechos(b({}, false)).filter((x) => /YUI_MEMORIA_V2=ativo/.test(x))) assert.match(l, /DESLIGADO agora/);
  assert.ok(!/DESLIGADO agora/.test(b({ YUI_MEMORIA_V2: 'ativo' }, false)));
});
await test('quem a criou, onde roda e que modelo usa: ela não chuta o nome do modelo que está respondendo', () => {
  for (const curto of [false, true]) {
    const b = Retrato.montarRetrato({ tipo: 'origem', assunto: '' }, { env: LIGADA, curto });
    assert.match(b, /quem te criou foi o seu dono/i); assert.match(b, /NÃO vê qual modelo/); assert.ok(!/gemini|gpt|claude|llama|nemotron|groq/i.test(b)); assert.ok(!/Há mais do que coube/.test(b), 'cabe inteiro');
  }
});
await test('a versão curta cita tudo o que ela tem, e um texto cortado avisa que há mais', () => {
  const b = Retrato.montarRetrato({ tipo: 'faz', assunto: '' }, { env: LIGADA, curto: true });
  for (const n of ['Yui Desktop', 'laboratório', 'visão', 'pesquisa na web', 'artes']) assert.ok(b.includes(n), n);
  assert.match(Retrato.montarRetrato({ tipo: 'falta', assunto: '' }, { env: LIGADA, curto: true }), /Há mais do que coube aqui/);
});

console.log('E. Quem recebe');
const dono = buildContext({ platform: 'discord', userId: DONO, isDM: true });
const deps = (mais = {}) => ({ env: { ...LIGADA }, raiz: falsa, codigo: async () => real, dePe: () => 60, ...mais });
await test('chave desligada (o padrão) ou valor estranho: nada, e o código nem é lido', async () => {
  let leu = 0;
  for (const v of [undefined, '', 'off', 'on', 'true', '1', 'sim', 'ligado']) assert.equal(await A.blocoSobreEla({ ctx: dono, texto: 'quem é você?' }, deps({ env: { YUI_AUTOCONHECIMENTO: v }, codigo: async () => { leu += 1; return real; } })), '', String(v));
  assert.equal(leu, 0);
  assert.equal(A.autoconhecimentoLigado({ YUI_AUTOCONHECIMENTO: ' Ativo ' }), true);
});
await test('só o dono, no privado; e só quando a pergunta é sobre ela', async () => {
  assert.match(await A.blocoSobreEla({ ctx: dono, texto: 'quem é você?' }, deps()), /SOBRE VOCÊ MESMA[\s\S]*Versão no ar: abcdef1/);
  assert.equal(await A.blocoSobreEla({ ctx: dono, texto: 'bom dia!' }, deps()), '');
  for (const ctx of [null, {}, buildContext({ platform: 'discord', userId: MEMBRO, isDM: true }), buildContext({ platform: 'discord', userId: DONO, guildId: GUILD, channelId: DM }), { ...dono, guildId: GUILD }]) assert.equal(await A.blocoSobreEla({ ctx, texto: 'quem é você?' }, deps()), '');
});
await test('o seguimento vale por 10 minutos e só na mesma conversa', async () => {
  let t = 1_000_000;
  const d = deps({ agora: () => t });
  assert.equal(await A.blocoSobreEla({ ctx: dono, texto: 'e a memória?', porta: 'dm' }, d), '', 'sem pergunta antes, é conversa comum');
  await A.blocoSobreEla({ ctx: dono, texto: 'como você funciona?', porta: 'dm' }, d);
  t += 9 * 60_000;
  assert.match(await A.blocoSobreEla({ ctx: dono, texto: 'e a memória?', porta: 'dm' }, d), /- memória \[ligado\]/);
  assert.equal(await A.blocoSobreEla({ ctx: dono, texto: 'e a memória?', porta: 'desktop' }, d), '');
  await A.blocoSobreEla({ ctx: dono, texto: 'mudando de assunto, qual é o melhor carro do GTA para corrida?', porta: 'dm' }, d);
  assert.equal(await A.blocoSobreEla({ ctx: dono, texto: 'e a memória?', porta: 'dm' }, d), '', 'a conversa mudou de assunto');
  await A.blocoSobreEla({ ctx: dono, texto: 'como você funciona?', porta: 'dm' }, d);
  t += 11 * 60_000;
  assert.equal(await A.blocoSobreEla({ ctx: dono, texto: 'e a memória?', porta: 'dm' }, d), '');
});
await test('com a rota privada local ligada vai a versão curta: a longa tiraria a memória do dono do pedido ao modelo pequeno', async () => {
  const b = async (env) => (await A.blocoSobreEla({ ctx: dono, texto: 'como funciona a sua memória?' }, deps({ env: { ...LIGADA, ...env } }))).length;
  assert.ok(await b({ YUI_IA_LOCAL_PRIVADA: 'on' }) <= Retrato.TETO_CURTO); assert.ok(await b({}) > Retrato.TETO_CURTO);
});
await test('a leitura do código falhou ou travou: ela responde com o resto, sem esperar para sempre', async () => {
  assert.match(await A.blocoSobreEla({ ctx: dono, texto: 'quem é você?' }, deps({ codigo: async () => { throw new Error('disco'); } })), /SOBRE VOCÊ MESMA/);
  const t0 = Date.now();
  const b = await A.blocoSobreEla({ ctx: dono, texto: 'se analisa' }, deps({ codigo: () => new Promise(() => {}) }));
  assert.match(b, /SOBRE VOCÊ MESMA/); assert.ok(!/Seu código:/.test(b)); assert.ok(Date.now() - t0 < 6000);
});

console.log('F. As portas');
let seq = 900000000000000000n;
const turno = ({ user = DONO, guild = null, texto, call = {}, options = {} }) => ({
  turn: { id: String(++seq), at: Date.now() - 1000 }, ctx: { platform: 'discord', userId: user, guildId: guild, channelId: DM, isDM: !guild, isBlocked: false },
  call: { entry: 'fila', type: 'mention', mentionsBot: true, hasBotName: false, repliesToBot: false, thirdParty: false, voice: false, voiceInteraction: false, voiceItem: false, chatter: false, contextOptIn: false, ...call },
  ownText: texto, memoryQuery: texto, channel: { serverPrompt: null, channelSettings: null, radioBlock: '', toolsActive: [], toolsDisabled: [], maxTokens: {} }, step: 1, prompt: `user: "${texto}"`, options: { main: true, persona: false, memory: false, ...options },
});
function cerebro({ ligada = true } = {}) {
  const fake = createFakeAiBackend();
  const chamadas = [];
  const brain = conversa.createChatBrain({ ai: { listBackends: () => [{ name: 'falsa', active: true }], async chat(a) { chamadas.push(a); return fake.chat(a); } }, logger: { debug() {}, info() {}, warn() {}, error() {} },
    env: { ...process.env, ...(ligada ? { YUI_AUTOCONHECIMENTO: 'ativo', YUI_WHATSAPP: 'leitura' } : {}) }, memoryBlock: () => '', context: { enabled: () => false, init: async () => {}, read: () => [], lastAt: () => null, recordOnce: () => ({ recorded: true }) } });
  return { chamadas, dizer: (p) => brain.turn(turno(p), { role: 'bot' }) };
}
const TEM = /SOBRE VOCÊ MESMA/;
await test('DM do dono: a resposta sobre ela leva o retrato e nunca vai a provedor anônimo; a conversa comum não muda', async () => {
  const c = cerebro();
  await c.dizer({ texto: 'o que você sabe fazer?' }); await c.dizer({ texto: 'bom dia, tudo certo?' });
  assert.match(c.chamadas[0].system, TEM); assert.match(c.chamadas[0].system, /WhatsApp \[só leitura\]/); assert.equal(c.chamadas[0].sensitive, true);
  assert.ok(!TEM.test(c.chamadas[1].system));
  const off = cerebro({ ligada: false });
  await off.dizer({ texto: 'o que você sabe fazer?' });
  assert.ok(!TEM.test(off.chamadas[0].system));
});
await test('outra pessoa, servidor, voz, terceiros, conversa espontânea e passo interno nunca recebem', async () => {
  const c = cerebro();
  const texto = 'o que você sabe fazer?';
  await c.dizer({ texto, user: MEMBRO }); await c.dizer({ texto, guild: GUILD }); await c.dizer({ texto, call: { voice: true, voiceItem: true }, options: { noTools: true, voicePersona: true } });
  await c.dizer({ texto, call: { thirdParty: true } }); await c.dizer({ texto, call: { chatter: true }, options: { chatter: true } }); await c.dizer({ texto, options: { main: false } });
  assert.equal(c.chamadas.length, 6);
  for (const a of c.chamadas) assert.ok(!TEM.test(JSON.stringify(a)));
});

const cfg = {};
const srv = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  despacharRotaDesktop({ route: `${req.method} ${url.pathname}`, req, res, url, ctx: cfg.ctx, deps: { ligado: () => true, agora: () => new Date(), cache: { em: 0, valor: null }, ...cfg.deps } }).then((tratou) => { if (!tratou) { res.writeHead(418); res.end('{}'); } });
});
await new Promise((r) => { srv.listen(0, '127.0.0.1', r); });
const noApp = async (texto, { headers = {}, extra = {} } = {}) => {
  const res = await fetch(`http://127.0.0.1:${srv.address().port}/v1/desktop/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ model: 'yui', messages: [{ role: 'user', content: texto }], ...extra }) });
  return { status: res.status, bruto: await res.text() };
};
const CTX_APP = { ...buildContext({ platform: 'app', userId: DONO, isDM: true }), aparelhoId: 'ap-1' };
function app({ ligada = true, ...mais } = {}) {
  const chamadas = [];
  cfg.ctx = mais.ctx ?? CTX_APP;
  cfg.deps = { ai: { chatTurn: async (a) => { chamadas.push(a); return { text: 'Resposta.', researched: false }; } }, fio: criarFioDoDesktop(), montarMemoria: () => 'MEMORIA', capturar: () => {}, env: { ...process.env, ...(ligada ? { YUI_AUTOCONHECIMENTO: 'ativo' } : {}) }, ...mais };
  return chamadas;
}
const TOOLS = [{ type: 'function', function: { name: 'ler_arquivo', description: 'lê', parameters: { type: 'object', properties: {} } } }];
await test('Desktop: o chat e o modo agente levam o retrato junto da memória; desligada, nada', async () => {
  const chat = app();
  const r = await noApp('como você funciona?');
  assert.equal(r.status, 200, r.bruto); assert.match(chat[0].memoryBlock, /^MEMORIA[\s\S]*SOBRE VOCÊ MESMA/);
  let visto = '';
  app({ modeloAgente: async (a) => { visto = JSON.stringify(a.messages); return { message: { role: 'assistant', content: 'Ok.' }, usage: null }; } });
  assert.equal((await noApp('como você funciona?', { extra: { tools: TOOLS } })).status, 200); assert.match(visto, TEM);
  assert.equal((await noApp('arruma o arquivo tal', { extra: { tools: TOOLS } })).status, 200); assert.ok(!TEM.test(visto));
  const off = app({ ligada: false });
  await noApp('como você funciona?'); assert.ok(!TEM.test(off[0].memoryBlock));
});
await test('programa ligado ao Desktop nunca recebe, mesmo usando a conta do dono', async () => {
  const chat = app();
  const r = await noApp('como você funciona?', { headers: { 'X-Yui-Origem': 'programa', 'X-Yui-Programa': 'teste' } });
  assert.equal(r.status, 200, r.bruto); assert.ok(!TEM.test(JSON.stringify(chat[0])));
});
await test('a porta certa e a versão curta: o celular é "celular"; a Programadora nem pergunta', () => {
  const rotas = fs.readFileSync(path.join(RAIZ, 'src/core/desktop/rotas.js'), 'utf8');
  assert.match(rotas, /const sobreEla = subagente \|\| retomada \? '' : await d\.sobreEla\(\{ ctx, texto: falaDoUsuario, porta: celular \? 'celular' : 'desktop', curto: Boolean\(local\) \}\)/);
  assert.match(rotas, /const sobreEla = programa \|\| retomada \? '' :/);
  assert.equal(versaoInstalada(falsa), 'abcdef1', 'a versão segue saindo por rotas.js');
});
await test('os módulos não importam o Discord nem gravam nada', () => {
  for (const f of ['pedido.js', 'raiox.js', 'ficha.js', 'retrato.js', 'index.js']) {
    const t = fs.readFileSync(path.join(RAIZ, 'src/core/autoconhecimento', f), 'utf8');
    assert.ok(!/discord\.js|from '\.\.\/\.\.\/(?:handlers|discord)/.test(t), f); assert.ok(!/writeFile|appendFile|unlink|rmSync|fetch\(|axios/.test(t), f);
  }
});

srv.closeAllConnections();
await new Promise((r) => { srv.close(r); });
assert.equal(redeTentada, 0, 'nenhum acesso à rede');
console.log(`\n${passed} ok, ${falhas.length} falhas`);
process.chdir(os.tmpdir());
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* arquivo ainda aberto no Windows */ }
process.exitCode = falhas.length ? 1 : 0;
setTimeout(() => process.exit(), 500).unref();
