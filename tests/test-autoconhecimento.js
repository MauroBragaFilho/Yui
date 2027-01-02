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
const Ias = await imp('src/core/autoconhecimento/ias.js');
const Ligar = await imp('src/core/autoconhecimento/ligar.js');
const Acontece = await imp('src/core/autoconhecimento/acontecimentos.js');
const Ultima = await imp('src/core/ai/ultimaResposta.js');
const { formatDeliveryLog } = await imp('src/discord/longReply.js');
const conversa = await imp('src/cerebro/conversa.js');
const { createFakeAiBackend } = await imp('src/cerebro/iaFalsa.js');
const { despacharRotaDesktop, criarFioDoDesktop, versaoInstalada } = await imp('src/core/desktop/rotas.js');
await initMemory();

let passed = 0;
const falhas = [];
const test = async (nome, fn) => {
  try { A._esquecerPerguntas(); Ultima._esquecerUltimasRespostas(); Raio._esquecerCodigo(); await fn(); passed += 1; console.log(`  ok   ${nome}`); } catch (err) { falhas.push(nome); console.log(`  FALHA ${nome}\n        ${String(err?.stack ?? err).split('\n').slice(0, 6).join('\n        ')}`); }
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

await test('as frases que falharam: qual modelo, onde roda, onde entra cada IA, aprovação e voz', () => {
  for (const [esperado, frases] of Object.entries({
    origem: ['Qual modelo você está utilizando?', 'qual o seu modelo?', 'qual é o modelo que você usa?', 'você tá usando qual modelo?', 'qual ia você é?', 'que ia está respondendo?', 'com qual modelo você responde?',
      'você roda no notebook ou no pc?', 'você está na nuvem?', 'em qual máquina você está?', 'você tá hospedada onde?', 'onde você tá hospedada?'],
    ias: ['em qual parte entra o gemini em você?', 'em qual parte está o gemini em você?', 'onde você usa o gemini?', 'onde você usa o nemotron?', 'você usa o omniroute?', 'quais ias você usa?', 'quais modelos você usa?',
      'que provedores você usa?', 'quais são as suas ias?', 'pra que serve o groq em você?'],
    funciona: ['você precisa da minha aprovação?', 'você ainda pede código?', 'você pede o meu código?', 'você precisa do meu código?', 'você precisa de código de aprovação?', 'você consegue fazer as coisas sozinha ou precisa de confirmação?', 'a sua voz está ligada?', 'sua voz já foi ativada?',
      'você já tem voz?', 'você consegue falar?', 'tá respondendo por texto ou por voz?'],
  })) for (const f of frases) assert.equal(tipo(f), esperado, f);
  assert.equal(Pedido.detectarPerguntaSobreEla('onde você usa o gemini?').assunto, 'gemini');
  assert.equal(Pedido.detectarPerguntaSobreEla('quais ias você usa?').assunto, '');
  assert.match(Pedido.detectarPerguntaSobreEla('você ainda pede código?').assunto, /aprovacao/);
  assert.equal(Pedido.detectarPerguntaSobreEla('você já tem voz?').assunto, 'voz');
  for (const f of ['qual modelo de celular você recomenda?', 'qual modelo de carro é melhor?', 'onde fica o gemini no app do google?', 'em qual parte está o gemini?', 'onde está o meu notebook?', 'a voz do cantor está alta',
    'me ajuda a escolher um modelo de contrato', 'você pode detalhar esse orçamento?', 'continua o texto', 'pode detalhar o orçamento?', 'explica melhor a segunda guerra', 'pode detalhar', 'continua',
    'você precisa do código?', 'você precisa de um código?', 'você precisa da minha aprovação no projeto?', 'você tá no servidor?', 'você usa o gemini no seu trabalho da escola?']) assert.equal(tipo(f), null, f);
});
await test('pedir mais ou citar uma IA só vale como seguimento, com a lista fechada até o fim da frase', () => {
  for (const f of ['pode detalhar', 'detalha', 'Por favor, pode detalhar', 'me explica melhor', 'explica isso melhor', 'fala mais sobre isso', 'conta mais sobre isso', 'entendi, continua', 'pode detalhar mais essa parte?', 'pode detalhar pra mim?', 'mais detalhes', 'dá mais detalhes', 'não entendi', 'explica de novo', 'explica melhor', 'fala mais', 'me conta mais', 'continua', 'como assim?', 'por quê?']) assert.deepEqual(Pedido.detectarSeguimento(f), { repetir: true }, f);
  for (const f of ['em qual parte está o gemini?', 'e o gemini?', 'Em qual parte está o gemini?']) assert.deepEqual(Pedido.detectarSeguimento(f), { tipo: 'ias', assunto: 'gemini' }, f);
  assert.deepEqual(Pedido.detectarSeguimento('Sim, mas tá sendo resposta de texto ou de voz?'), { tipo: 'funciona', assunto: 'voz' });
  for (const f of ['continua o texto', 'pode detalhar o orçamento?', 'você pode detalhar esse orçamento?', 'explica melhor a segunda guerra', 'fala mais devagar', 'explica o contrato melhor', 'conta uma piada', 'fala isso', 'não entendi o contrato', 'mais detalhes do contrato', 'explica de novo o contrato', 'por que o céu é azul?', 'como assim ele saiu?', 'e o dólar?']) assert.equal(Pedido.detectarSeguimento(f), null, f);
});

await test('"consegue X?" em qualquer jeito de falar leva o assunto; pedido, coisa certa e "isso" ficam fora', () => {
  const capaz = {
    'consegue ver a janela do chrome?': 'ver janela chrome', 'você consegue ver a janela do youtube?': 'ver janela youtube', 'tem como você ver minha tela?': 'ver minha tela', 'consegue ler PDF?': 'pdf', 'Yui, consegue ler planilha?': 'planilha',
    'dá pra você mandar whatsapp?': 'mandar whatsapp', 'você lê PDF?': 'pdf', 'você escuta áudio do whatsapp?': 'escuta audio whatsapp', 'sabe programar?': 'programar', 'você desenha?': 'desenhar', 'será que você consegue controlar a luz?': 'controlar luz',
    'consegue mexer no meu pc?': 'mexer meu pc', 'você fala inglês?': 'ingles', 'vc consegue transcrever áudios?': 'transcrever audios', 'você consegue usar o mouse?': 'usar mouse', 'você faz ligação?': 'faz ligacao', 'seria possível você ler meus emails?': 'meus emails',
    'é possível você ler pdf?': 'pdf', 'é capaz de ler pdf?': 'pdf', 'consegue mandar msg no zap?': 'mandar mensagem zap', 'você não consegue ver imagens?': 'ver imagens', 'vc consegue ver imagens ou não?': 'ver imagens', 'tem acesso ao meu whatsapp?': 'acessar meu whatsapp',
  };
  for (const [f, assunto] of Object.entries(capaz)) assert.deepEqual(Pedido.detectarPerguntaSobreEla(f), { tipo: 'capaz', assunto }, f);
  for (const f of ['você consegue ver isso?', 'consegue ver o erro na janela do chrome e me explicar?', 'consegue me mandar a letra de uma música?', 'você consegue marcar dentista amanhã às 15h?', 'consegue resumir esse pdf?', 'consegue ler esse arquivo?', 'consegue mandar um whatsapp pro joão?',
    'você lê muito?', 'você manda bem', 'você vê anime?', 'você faz falta', 'você acha que consigo ler o livro hoje?', 'você pode tocar uma música agora?', 'você toca alguma música', 'você liga pra mim?', 'você ver isso', 'consegue abrir o chrome pra mim?', 'consegue ver a foto que eu mandei?', 'você lembra do compromisso?', 'consegue resumir as mensagens pra mim?', 'você não consegue ver imagens', 'tem acesso ao banco do brasil?', 'consegue fazer um código em python que soma dois números?',
    'lê o pdf', 'manda mensagem no whatsapp', 'abre o chrome', 'consegue chegar cedo?', 'dá pra ir de carro?', 'tem como parcelar?']) assert.equal(tipo(f), null, f);
});
await test('"o que aconteceu com você?": demora, falha, queda, engano e melhoria, com o período; o que é de outra coisa fica fora', () => {
  const casos = {
    'demora/hoje': ['por que você demorou?', 'pq vc demorou pra responder?', 'por que você demorou tanto pra responder?', 'pq demorou?', 'pq vc ta lenta hoje?', 'que demora hein', 'você demorou', 'por que essa demora?', 'quanto tempo você demora pra responder?', 'por que você está lenta?', 'pq vc demorou tanto hj?', 'por que sua resposta demorou?', 'nossa vc demorou'],
    'dia/hoje': ['o que deu errado hoje?', 'deu algum erro hoje?', 'oq deu errado hj'], 'dia/ontem': ['você teve algum problema ontem?', 'o que deu errado ontem?'], 'dia/semana': ['quais foram os seus erros essa semana?'],
    'ultimo/hoje': ['qual foi seu último erro?', 'qual foi o último erro que você teve?', 'quando foi a última vez que você falhou?'],
    'queda/hoje': ['você caiu hoje?', 'quando foi a última vez que você caiu?', 'quanto tempo você ficou fora do ar?', 'você reiniciou?', 'você caiu de madrugada?', 'vc ficou offline?'], 'queda/semana': ['quantas vezes você caiu essa semana?'],
    'falha/hoje': ['por que você falhou?', 'por que você não respondeu?', 'por que você caiu?', 'o que aconteceu com você?'], 'falha/ontem': ['por que você não me respondeu ontem?'],
    'engano/hoje': ['você errou', 'você errou de novo', 'por que você errou?', 'você se confundiu'],
    'melhorar/hoje': ['o que você quer melhorar?', 'no que você precisa melhorar?', 'o que você mudaria em você?', 'quais são as suas propostas de melhoria?', 'quais são as suas propostas?', 'você tem alguma ideia de melhoria?'],
  };
  for (const [alvo, l] of Object.entries(casos)) for (const f of l) { const r = Pedido.detectarPerguntaSobreEla(f); assert.equal(r && `${r.tipo} ${r.assunto}/${r.periodo}`, `aconteceu ${alvo}`, f); }
  for (const f of ['por que demorou o pedido do ifood?', 'por que o pc tá lento hoje?', 'por que está lento?', 'por que o site está demorando?', 'por que o download demorou?', 'o que deu errado?', 'o que deu errado no jogo ontem?', 'o que deu errado na prova?', 'por que você não gosta de pagode?',
    'por que caiu a energia?', 'o que aconteceu com o servidor?', 'o que aconteceu com ela?', 'você demorou pra nascer', 'você errou a conta', 'você caiu da escada', 'o que você precisa pra melhorar meu código?', 'errou feio o goleiro', 'por que você acha que eu errei?', 'por que meu código demora pra rodar?',
    'por que o python tá lento?', 'tem problema se eu for amanhã?', 'deu erro hoje no site', 'deu erro hoje', 'deu problema hoje', 'tem problema hoje?', 'houve problema essa semana', 'que propostas?', 'quais melhorias?', 'quais são as propostas?', 'por que a resposta do banco demorou?', 'qual foi o último erro do script?', 'por que ele demorou?', 'quando caiu o muro de berlim?']) assert.equal(tipo(f), null, f);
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
  const { alterarLigado, semanaLigada } = await imp('src/integrations/google/config.js');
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
    const s = { YUI_GOOGLE: 'true', YUI_GOOGLE_ESCRITA: a, YUI_GOOGLE_SEMANA: b };
    assert.equal(/organiza minha semana/.test(faz('google', s)), semanaLigada(s), JSON.stringify(s)); assert.equal(/organizar a semana, que está pronto, mas desligado/.test(falta('google', s)), !semanaLigada(s), JSON.stringify(s));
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
  for (const d of dias) assert.match(d, /^20\d\d-\d\d-\d\d$/);
  assert.ok(!/\u2014|\d+\.\d+\.\d+\.\d+|@|https?:/.test(JSON.stringify([Ficha.CAPACIDADES, Ficha.AINDA_NAO, Ficha.HISTORIA, Ficha.COMPARACAO])));
  for (const [area, ...r] of Ficha.COMPARACAO) { assert.equal(r.length, 5, area); for (const n of r.slice(0, 4)) assert.ok(Number.isInteger(n) && n >= 0 && n <= 5, area); }
  assert.deepEqual(Ficha.comparacaoAgora({}), [...Ficha.COMPARACAO]);
});
await test('a semana sem ele pedir só é contada com todas as chaves dela ligadas', () => {
  const todas = { YUI_GOOGLE: 'true', YUI_GOOGLE_ESCRITA: 'ativo', YUI_GOOGLE_SEMANA: 'ativo', YUI_GOOGLE_SEMANA_SOZINHA: 'ativo', YUI_DM_ASSUNTO: 'ativo' };
  const google = (env) => { const c = Ficha.CAPACIDADES.find((x) => x.id === 'google'); return `${c.faz(env)} | ${c.falta(env)} | ${Ficha.comparacaoAgora(env).find(([a]) => /^agenda/.test(a)).filter((_, i) => i % 4 === 1).join(': ')}`; };
  assert.match(google(todas), /monto a semana sem ele pedir[^|]*\| contar também o Carnaval e os feriados da cidade[^|]*\| 5: contar também o Carnaval/);
  for (const k of Object.keys(todas)) assert.match(google({ ...todas, [k]: '' }), /^(?!.*monto a semana sem ele pedir).*\| 4: organizar a semana sem ele pedir$/, k);
});
await test('o pedido solto só é contado com o laço da DM e a chave dele ligados', async () => {
  const { lacoDaDmLigado } = await imp('src/cerebro/lacoDaDm.js'); const { pedidoSoltoLigado } = await imp('src/cerebro/pedidoSolto.js'); const c = Ficha.CAPACIDADES.find((x) => x.id === 'conversa');
  for (const a of ['', 'off', 'on', 'true', '1', 'sim', 'ativo', 'yes', ' Ativo ']) for (const b of ['', 'off', 'on', 'true', '1', 'sim', 'ativo', 'yes']) {
    const env = { YUI_LACO_DM: a, YUI_PEDIDO_SOLTO: b }; const ligado = lacoDaDmLigado(env) && pedidoSoltoLigado(env);
    assert.equal(/pergunta vem solta/.test(c.faz(env)), ligado, JSON.stringify(env)); assert.equal(/pedido solto, que está pronto, mas desligado/.test(c.falta(env)), !ligado);
    assert.equal(Ficha.comparacaoAgora(env)[0].at(-1), ligado ? 'ironia no tempo certo' : Ficha.COMPARACAO[0].at(-1)); assert.equal(Ficha.comparacaoAgora(env)[0][1], 4);
  }
});
await test('a rotina: contada só com as chaves dela; a memória só vai a 5 com o pedido solto junto', async () => {
  const { rotinaLigada } = await imp('src/cerebro/rotina.js'); const { sugestaoLigada } = await imp('src/cerebro/sugestaoDeLembranca.js'); const c = Ficha.CAPACIDADES.find((x) => x.id === 'memoria'); const SOLTO = { YUI_LACO_DM: 'on', YUI_PEDIDO_SOLTO: 'ativo' };
  const linha = (env) => Ficha.comparacaoAgora(env).find(([a]) => a === 'memória do dono');
  for (const a of ['', 'off', 'on', 'true', 'ativo', ' Ativo ']) for (const b of ['', 'off', 'true', 'ativo']) for (const m of ['', 'true', 'false']) {
    const env = { YUI_ROTINA: a, YUI_SUGERIR_LEMBRANCA: b, YUI_MEMORY_ENABLED: m }; const ligado = rotinaLigada(env) && sugestaoLigada(env) && m === 'true';
    assert.equal(/percebo o que se repete/.test(c.faz(env)), ligado, JSON.stringify(env)); assert.equal(/pronto, mas desligado/.test(c.falta(env)), !ligado);
    assert.equal(linha(env)[1], 4); assert.equal(linha({ ...env, ...SOLTO })[1], ligado ? 5 : 4);
  }
});
await test('o humor na hora certa: contado com a chave dele; a conversa só vai a 5 com os dois ligados', async () => {
  const { humorLigado } = await imp('src/cerebro/humor.js'); const c = Ficha.CAPACIDADES.find((x) => x.id === 'conversa'); const SOLTO = { YUI_LACO_DM: 'on', YUI_PEDIDO_SOLTO: 'ativo' };
  for (const v of ['', 'off', 'on', 'true', '1', 'sim', 'ativo', 'yes', ' Ativo ']) {
    const env = { YUI_HUMOR: v }; const ligado = humorLigado(env);
    assert.equal(/entro na brincadeira/.test(c.faz(env)), ligado, v); assert.equal(/ironia no tempo certo, que está pronta, mas desligada/.test(c.falta(env)), !ligado);
    assert.equal(Ficha.comparacaoAgora(env)[0][1], 4); assert.equal(Ficha.comparacaoAgora(env)[0].at(-1), ligado ? 'entender qualquer pedido solto' : Ficha.COMPARACAO[0].at(-1));
    assert.equal(Ficha.comparacaoAgora({ ...env, ...SOLTO })[0][1], ligado ? 5 : 4); assert.equal(Ficha.comparacaoAgora({ ...env, ...SOLTO })[0].at(-1), ligado ? 'perceber o humor também pela voz' : 'ironia no tempo certo');
  }
  assert.equal(c.falta({ ...SOLTO, YUI_HUMOR: 'ativo' }), 'perceber o humor também pela voz');
});
await test('fora do ar: dito como desligado ou ligado pela mesma leitura de chave do serviço, e a nota de estar sempre de pé acompanha', async () => {
  const { foraDoArLigado } = await imp('src/core/foraDoAr/servico.js'); const c = Ficha.CAPACIDADES.find((x) => x.id === 'foradoar');
  for (const v of [undefined, 'off', 'true', 'ativo', ' ATIVO ']) {
    const env = { YUI_FORA_DO_AR: v }; const on = foraDoArLigado(env); const linha = Ficha.comparacaoAgora(env).find(([a]) => a === 'estar sempre de pé');
    assert.equal(c.estado(env), on ? 'ligado' : 'desligado', String(v)); assert.equal(linha[1], on ? 3 : 2); assert.equal(linha.at(-1), 'uma segunda máquina'); assert.equal(linha.length, Ficha.COMPARACAO.find(([a]) => a === linha[0]).length);
  }
});
await test('programar até o fim: dito como desligado ou ligado pela mesma leitura de chave da rota, e só com o Desktop ligado', async () => {
  const { programarAteOFim } = await imp('src/core/desktop/agente.js'); const c = Ficha.CAPACIDADES.find((x) => x.id === 'programadora');
  for (const desktop of ['ativo', 'off']) for (const v of [undefined, 'off', 'true', 'ativo', ' ATIVO ']) {
    const env = { YUI_DESKTOP: desktop, YUI_PROGRAMAR_OBJETIVO: v }; const on = desktop === 'ativo' && programarAteOFim(env); const linha = Ficha.comparacaoAgora(env).find(([a]) => a === 'programar e criar projetos');
    assert.equal(/modo Objetivo/.test(c.faz(env)), on, `${desktop} ${v}`); assert.equal(/desligado/.test(c.falta(env)), !on); assert.equal(linha[1], on ? 4 : 3); assert.equal(linha.at(-1) === c.falta(env), on);
  }
});
await test('ler PDF e documento do Office: ditos como desligados, só os do dono ou de todos, pela mesma leitura de chave de cada serviço, e a nota da visão acompanha', async () => {
  const { pdfSettings } = await imp('src/services/pdf.js'); const { officeSettings } = await imp('src/services/office.js'); const c = Ficha.CAPACIDADES.find((x) => x.id === 'visao');
  for (const [chave, settings, nome, outro] of [['YUI_LER_PDF', pdfSettings, /PDF, até o escaneado/, /Word/], ['YUI_LER_OFFICE', officeSettings, /Word, planilha e apresentação/, /PDF/]]) for (const v of [undefined, 'off', 'sim', 'dono', ' TODOS ']) {
    const env = { [chave]: v }; const { quem } = settings(env); const linha = Ficha.comparacaoAgora(env).find(([a]) => a === 'visão');
    assert.equal(nome.test(c.faz(env)), quem !== 'off'); assert.ok(!outro.test(c.faz(env))); assert.equal(/só os do dono/.test(c.faz(env)), quem === 'dono'); assert.equal(nome.test(c.falta(env)), quem === 'off'); assert.match(c.falta(env), outro);
    const semVisao = { ...env, YUI_VISION: 'false' }; assert.equal(c.estado(semVisao), quem === 'off' ? 'desligado' : 'ligado'); if (quem !== 'off') { assert.match(c.faz(semVisao), /^leio arquivos mandados na conversa: /); assert.match(c.faz({ ...semVisao, YUI_DESKTOP: 'ativo' }), /^leio arquivos mandados na conversa ou abertos no Yui Desktop: /); }
    assert.equal(linha[1], quem === 'off' ? 2 : 3); assert.equal(/documentos/.test(linha.at(-1)), quem === 'off');
  }
  const ambas = { YUI_LER_PDF: 'dono', YUI_LER_OFFICE: 'todos' }; assert.match(c.faz(ambas), /: PDF, até o escaneado \(só os do dono\); Word, planilha e apresentação$/); assert.ok(!/desligado/.test(c.falta(ambas)));
});
await test('o aviso com ação: só contado com as chaves dele; a iniciativa vai de 3 a 4, e sem a escrita no Google sobra o lembrete', async () => {
  const { avisosComAcaoLigados } = await imp('src/core/avisos/propostaAberta.js'); const c = Ficha.CAPACIDADES.find((x) => x.id === 'iniciativa');
  const linha = (env) => Ficha.comparacaoAgora(env).find(([a]) => a === 'iniciativa');
  const base = { YUI_DM_ASSUNTO: 'ativo', YUI_DM_ASSUNTO_PESSOAL: 'ativo' };
  assert.equal(linha({})[1], 3);
  for (const v of ['', 'off', 'true', 'ativo', ' Ativo ']) for (const k of [null, 'YUI_DM_ASSUNTO', 'YUI_DM_ASSUNTO_PESSOAL']) {
    const env = { ...base, YUI_DM_ASSUNTO_AGIR: v, ...(k ? { [k]: 'off' } : {}) }; const ligado = avisosComAcaoLigados(env);
    assert.equal(ligado, !k && v.trim().toLowerCase() === 'ativo', JSON.stringify(env));
    assert.equal(/já proponho o que fazer/.test(c.faz(env)), ligado, JSON.stringify(env));
    assert.equal(linha(env)[1], ligado ? 4 : 3); assert.equal(linha(env).at(-1), ligado ? c.falta(env) : Ficha.COMPARACAO.find(([a]) => a === 'iniciativa').at(-1));
    assert.equal(c.falta(env), ligado ? 'resolver sozinha o que o dono já liberou, sem perguntar toda vez' : 'perceber o que o dono está fazendo e agir, em vez de só avisar');
  }
  const com = { ...base, YUI_DM_ASSUNTO_AGIR: 'ativo' };
  assert.match(c.faz(com), /depois da resposta dele: passar ou cancelar o lembrete muito adiado$/, 'sem a escrita no Google sobra o lembrete');
  const escrita = { ...com, YUI_GOOGLE: 'true', YUI_GOOGLE_ESCRITA: 'ativo' };
  assert.match(c.faz(escrita), /depois da resposta dele: marcar um horário para a tarefa que vence hoje, passar ou cancelar o lembrete muito adiado$/);
  assert.match(c.faz({ ...escrita, YUI_GOOGLE_ALTERAR: 'ativo' }), /depois da resposta dele: mudar um compromisso que se cruza com outro, marcar um horário/);
  assert.doesNotMatch(c.faz({ ...com, YUI_GOOGLE_ESCRITA: 'ativo', YUI_GOOGLE_ALTERAR: 'ativo' }), /compromisso|tarefa/, 'sem o Google ligado não há agenda');
  // fazer sozinha o que ele já liberou: só com a chave dela e a do aviso com ação; a iniciativa vai a 5
  for (const [x, ligado] of [[{ YUI_DM_ASSUNTO_SOZINHA: 'ativo' }, true], [{ YUI_DM_ASSUNTO_SOZINHA: 'on' }, false], [{ YUI_DM_ASSUNTO_SOZINHA: 'ativo', YUI_DM_ASSUNTO_AGIR: 'off' }, false]]) {
    const env = { ...com, ...x };
    assert.equal(/O que ele já me liberou eu faço sem perguntar/.test(c.faz(env)), ligado); assert.equal(linha(env)[1], ligado ? 5 : env.YUI_DM_ASSUNTO_AGIR === 'ativo' ? 4 : 3);
    assert.equal(/^perceber mais coisas sem ele pedir/.test(c.falta(env)), ligado); if (ligado) assert.equal(linha(env).at(-1), c.falta(env));
  }
});

await test('onde se liga: toda chave é de uma capacidade, e "desligada" aqui é o mesmo que a capacidade diz', async () => {
  const daFicha = new Set(Ficha.CAPACIDADES.flatMap((c) => c.chaves)); const { CATALOGO } = await imp('src/core/painelConfig.js');
  for (const [k, [oQue, valor, extra = {}]] of Object.entries(Ligar.OPCOES)) {
    assert.ok(daFicha.has(k), k); for (const a of extra.antes ?? []) assert.ok(Ligar.OPCOES[a] && a !== k, `${k} depende de ${a}`); assert.ok(oQue.length < 90 && !/\.$/.test(oQue), k);
    assert.equal(Ligar.estaDesligada({ [k]: valor }, k), false, k); for (const v of extra.vale ?? []) assert.equal(Ligar.estaDesligada({ [k]: v }, k), false, `${k}=${v}`);
    assert.equal(Ligar.estaDesligada({ [k]: 'off' }, k), true, k); assert.equal(Ligar.estaDesligada({}, k), !extra.padrao, k);
    const item = CATALOGO.find((i) => i.chave === k);
    // o valor que ela manda escrever é um que a tela aceita, e o padrão dito aqui é o do catálogo
    if (item?.opcoes) assert.ok(item.opcoes.some((o) => (o.valor ?? o) === valor), k); if (item?.tipo === 'bool') assert.equal(item.padrao === 'true', Boolean(extra.padrao), k);
    assert.match(Ligar.ondeLiga(k), item ? /^nas Configurações da Yui, no Desktop, em [^:]+: "/ : new RegExp(`^escrevendo ${k}=${valor} no meu \\.env e me reiniciando$`), k);
  }
  assert.deepEqual(Ligar.faltaAntes({}, 'YUI_GOOGLE_ALTERAR'), ['YUI_GOOGLE', 'YUI_GOOGLE_ESCRITA']); assert.deepEqual(Ligar.faltaAntes({ YUI_GOOGLE: 'true', YUI_GOOGLE_ESCRITA: 'ativo' }, 'YUI_GOOGLE_ALTERAR'), []);
  assert.deepEqual(Ligar.faltaAntes({}, 'YUI_WHATSAPP_AUDIO'), ['YUI_WHATSAPP']); for (const v of ['leitura', 'ativo']) assert.deepEqual(Ligar.faltaAntes({ YUI_WHATSAPP: v }, 'YUI_WHATSAPP_AUDIO'), [], 'para ouvir, a leitura basta');
  // as capacidades de uma chave só: o estado da ficha e o "desligada" daqui nunca se contradizem
  for (const c of Ficha.CAPACIDADES.filter((x) => x.chaves.length === 1 && Ligar.OPCOES[x.chaves[0]] && x.estado({ [x.chaves[0]]: 'off' }) === 'desligado')) {
    const [k] = c.chaves; for (const v of [undefined, 'off', 'true', 'ativo', 'propor', 'dono', 'sim', Ligar.OPCOES[k][1]]) assert.equal(Ligar.estaDesligada({ [k]: v }, k), c.estado({ [k]: v }) === 'desligado', `${k}=${v}`);
  }
  assert.equal(Ligar.estaDesligada({}, 'YUI_LER_PDF_MAX_MB'), false, 'o que não está na tabela nunca é oferecido');
});

console.log('D. O retrato');
const TIPOS = ['aconteceu', 'quem', 'faz', 'capaz', 'funciona', 'codigo', 'analise', 'ligado', 'mudou', 'falta', 'comparar', 'origem', 'ias'];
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
await test('"consegue X?": diz o que tem disso e onde liga só o que fala do assunto', () => {
  const c = (assunto, env = {}, curto = false) => Retrato.montarRetrato({ tipo: 'capaz', assunto }, { env: { YUI_DESKTOP: 'ativo', ...env }, codigo: real, curto });
  assert.match(c('ver janela chrome', {}, true), /Ver a janela da frente quando eu pedir/);
  const janela = c('ver janela chrome'); assert.match(janela, /- Yui Desktop \[ligado\]/); assert.match(janela, /Ver a janela da frente quando eu pedir/); assert.ok(!/- visão \[/.test(janela) && !/NÃO consegue/.test(janela), 'a visão só confundiria');
  const semApp = c('ver janela chrome', { YUI_DESKTOP: '' }); assert.match(semApp, /YUI_DESKTOP=ativo/); assert.ok(!/Ver a janela da frente/.test(semApp));
  assert.match(c('mandar whatsapp', { YUI_WHATSAPP: 'leitura' }), /escrevendo YUI_WHATSAPP=ativo[\s\S]*só leitura/); assert.match(c('mandar zap', { YUI_WHATSAPP: 'leitura' }), /YUI_WHATSAPP=ativo/); assert.ok(!/onde ele liga/.test(c('mandar whatsapp', { YUI_WHATSAPP: 'ativo', YUI_WHATSAPP_AUDIO: 'local' })));
  assert.match(c('pdf'), /YUI_LER_PDF=dono/); assert.ok(!/YUI_LER_OFFICE/.test(c('pdf'))); assert.match(c('planilhas'), /YUI_LER_OFFICE=dono/); assert.ok(!/YUI_LER_PDF/.test(c('planilhas'))); assert.ok(!/onde ele liga/.test(c('pdf', { YUI_LER_PDF: 'dono' })));
  assert.match(c('controlar luz'), /NÃO consegue, nem desligado: controlar luz/); assert.match(c('faz ligacao'), /NÃO consegue, nem desligado: fazer ligação/); assert.match(c('meus emails', { YUI_GOOGLE: 'true' }), /ler e-mail está escrito, mas travado/);
  for (const a of ['ingles', 'traduzir', 'fazer script', 'abrir instagram']) { assert.match(c(a), /não está na sua lista/); assert.match(c(a), /diga que ainda não tem esse acesso/); }
  // a chave de que a outra depende vem junto: sem ela, ligar só a primeira não liga nada
  assert.match(c('marcar compromisso'), /criar compromisso e tarefa: [^\n]*; precisa também desta: [^\n]*Google Agenda e Tarefas/); assert.match(c('transcrever audio'), /YUI_WHATSAPP_AUDIO=local[^\n]*precisa também desta: escrevendo YUI_WHATSAPP=leitura/); assert.match(c('programar', { YUI_DESKTOP: '' }), /YUI_PROGRAMAR_OBJETIVO=ativo[^\n]*YUI_DESKTOP=ativo/);
  // "texto" com uma coisa junto é sobre a coisa
  assert.match(c('mandar mensagem texto whatsapp'), /- WhatsApp \[/); assert.match(c('texto pdf'), /YUI_LER_PDF=dono/); assert.match(c('texto foto', { YUI_VISION: 'false' }), /- visão \[desligado\]/); assert.ok(!/onde eu moro/.test(c('ver foto eu mandar')));
  assert.deepEqual(Retrato.capacidadesDoAssunto(Ficha.CAPACIDADES, 'objetivos').map((x) => x.id), ['objetivos']); assert.ok(Retrato.capacidadesDoAssunto(Ficha.CAPACIDADES, 'planilhas').length);
  assert.match(c('previsao'), /clima e a previsão/); assert.ok(!/clima e a previsão/.test(c('previsao', { YUI_CLIMA: 'off' })));
  for (const a of ['ver janela chrome', 'ingles', 'pdf', 'mandar whatsapp']) for (const curto of [false, true]) { const b = c(a, {}, curto); assert.match(b, /Comece por sim ou não/, a); assert.ok(!/- src\//.test(b), 'sem trecho de código'); }
});

// ── o que aconteceu com ela: só hora, modelo, tempo e tipo da falha saem do registro
const SEGREDO = 'conversa-privada-de-alguem';
const AGORA = new Date(2027, 0, 2, 14, 0, 0).getTime();
const fusoDaqui = Intl.DateTimeFormat().resolvedOptions().timeZone;
const comRegistro = (nome, linhas) => { const raiz = fs.mkdtempSync(path.join(tmp, 'raiz-')); fs.mkdirSync(path.join(raiz, 'logs')); fs.writeFileSync(path.join(raiz, 'logs', nome), `${linhas.join('\n')}\n`); return raiz; };
const DO_DIA = [
  `[2027-01-02 09:00:00] [info] [Pergunta] ${SEGREDO}`, `[2027-01-02 09:10:00] [error] [VOICE] falhou com ${SEGREDO}`, `[2027-01-02 09:11:00] [error] ${SEGREDO} sem área`,
  '[2027-01-02 12:00:10] [warn] [Desktop] agente: modelo omniroute/agnes/agnes-2.5 falhou em 12400 ms (falha do provedor)', '[2027-01-02 12:00:11] [warn] [Desktop] agente: modelo groq/openai/gpt-oss-120b falhou em 300 ms (limite de uso (limite 8000, pedido 9421))',
  '[2027-01-02 12:00:12] [warn] [Desktop] agente: modelo gemini/gemini-x falhou em 0 ms (nenhum provedor disponível)',
  '[2027-01-02 13:00:02] [info] [AI] backend=gateway provedor=groq modelo_pedido=gpt-x modelo_reportado=n/d tentativas=2 2100ms falhas=gemini/gemini-flash:503:transient', `[2027-01-02 13:00:03] [info] [Resposta] entrega ok caracteres=90 partes=1/1 modo=dm canal=DM duracao=3000ms envio=200ms provedor=cerebro modelo="${SEGREDO}" finish=n/d continuacoes=0 dono=sim`,
  '[2027-01-02 13:10:00] [info] [VOZ-LAT] turno=abc stt=500 fila=0 ctx=- prov=900 ferr=- tts=- entrega=300 total=2000', '[2027-01-02 13:20:00] [warn] [Desktop] agente: a IA falhou (503) depois de 2 voltas de ferramentas da Yui; respondeu o texto fixo (ferramentas: -)',
];
const contar = (assunto, extra = {}, { periodo = 'hoje', detalhar = false } = {}) => Acontece.linhasDoQueAconteceu({ assunto, periodo, detalhar }, { env: {}, agora: AGORA, fuso: fusoDaqui, quedas: () => [], ...extra }).join('\n');
await test('do registro só saem hora, modelo, tempo e tipo da falha: o texto de uma linha nunca vai adiante', () => {
  const raiz = comRegistro('app-2027-01-02.log', DO_DIA);
  for (const assunto of ['demora', 'dia', 'ultimo', 'falha', 'queda']) for (const porta of ['dm', 'desktop']) { const t = contar(assunto, { raiz, porta }); assert.ok(!t.includes(SEGREDO), `${assunto} ${porta}`); assert.ok(!/undefined|NaN|\[object/.test(t), t); }
  const dia = contar('dia', { raiz });
  assert.match(dia, /agnes-2\.5 \(OmniRoute\) falhou 1 vez \(teve uma falha no serviço dela\), a última hoje às 12:00; você perdeu 12 s/); assert.match(dia, /gpt-oss-120b \(Groq\) falhou 1 vez \(passou do limite de uso\)/);
  assert.ok(!/gemini-x/.test(dia), 'quem nem foi tentado não é uma falha'); assert.match(dia, /gemini-flash \(Google Gemini\)/); assert.match(dia, /1 vez nenhuma IA respondeu no Desktop/); assert.match(dia, /Erro na área VOICE, 1 vez/); assert.match(dia, /Erro na área parte sem nome/); assert.match(dia, /Não invente outra causa/);
  assert.match(contar('dia', { raiz }, { periodo: 'ontem' }), /^Nada de errado ficou registrado ontem\./);
  assert.match(contar('ultimo', { raiz }), /nenhuma IA respondeu no Desktop, e ele ficou sem a resposta, a última hoje às 13:20/); assert.equal(contar('ultimo', { raiz }).split('\n').filter((l) => /^- /.test(l)).length, 2);
  assert.match(contar('dia', { raiz: path.join(tmp, 'nao-existe') }), /^Nada de errado ficou registrado hoje/); assert.match(contar('dia', { registro: () => { throw new Error('x'); } }), /não conseguiu ler os seus registros/);
});
await test('quando nenhuma IA respondeu, ela conta isso e não diz que outra respondeu', () => {
  const l = (h, t) => `[2027-01-02 ${h}] [warn] ${t}`; const ler = (linhas) => comRegistro('app-2027-01-02.log', linhas);
  const dm = ler([l('13:00:00', '[Conversa] a IA falhou no passo 1 com a letra no prompt (x)'), l('13:00:05', `[Conversa] a IA falhou no passo 1 (${SEGREDO}) | tentativas: ${SEGREDO} dono=sim`), '[2027-01-02 13:00:06] [info] [Resposta] entrega ok caracteres=90 partes=1/1 modo=dm canal=DM duracao=76000ms envio=200ms dono=sim']);
  const t = contar('dia', { raiz: dm }); assert.match(t, /- 1 vez nenhuma IA respondeu no Discord, e saiu só um aviso, a última hoje às 13:00\./); assert.ok(!t.includes(SEGREDO));
  const d = contar('demora', { raiz: dm, porta: 'dm' }); assert.match(d, /levou 76 s/); assert.match(d, /No fim, nenhuma IA respondeu/); assert.ok(!/Nenhuma IA falhou/.test(d));
  assert.match(contar('dia', { raiz: ler([l('13:00:00', `[IA] Falha no Gateway. Motivo: ${SEGREDO}...`)]) }), /nenhuma IA respondeu no Discord/);
  const parada = ler(['[2027-01-02 13:00:00] [info] [Bot] Desligando (pedido do supervisor)...', '[2027-01-02 13:00:01] [error] RangeError: x', '[2027-01-02 13:05:00] [error] [TTS] x']); const p = contar('dia', { raiz: parada }); assert.match(p, /Erro na área TTS, 1 vez/); assert.ok(!/sem nome/.test(p), 'o erro de uma parada pedida não conta');
  // o aplicativo tenta de novo sozinho: três 503 seguidos são a mesma vez
  const app = ler([l('13:50:00', '[Desktop] agente: modelo omniroute/auto falhou em 100000 ms (AiError: sem resposta (rede ou tempo))'), l('13:50:01', '[Desktop] agente: respondeu 503 (AiError)'), l('13:50:20', '[Desktop] agente: respondeu 503 (AiError)'), l('13:55:00', '[Desktop] chat: respondeu 504 (TimeoutError)')]);
  const a = contar('dia', { raiz: app }); assert.match(a, /- 2 vezes nenhuma IA respondeu no Desktop/); assert.match(a, /auto \(OmniRoute\) falhou 1 vez \(demorou demais\)/); assert.ok(!/outra IA/.test(a));
  const velha = contar('demora', { raiz: app, porta: 'desktop', ultima: { provedor: 'gemini', quando: AGORA - 3 * 3_600_000, ms: 4000 } }); assert.match(velha, /A última vez em que você tentou responder por aqui foi hoje às 13:55, e nenhuma IA respondeu/); assert.ok(!/levou 4 s/.test(velha));
  const semNome = contar('dia', { raiz: ler(['[2027-01-02 13:00:02] [info] [AI] backend=gateway provedor=groq modelo_pedido=x 900ms falhas=cloudflare/n/d:429:rate']) }); assert.match(semNome, /A IA sem nome no registro \(Cloudflare Workers AI\) falhou 1 vez \(passou do limite de uso\)/);
});
await test('a demora: o tempo da última resposta daquela conversa e a IA que falhou no meio dela', () => {
  const raiz = comRegistro('app-2027-01-02.log', DO_DIA);
  const dm = contar('demora', { raiz, porta: 'dm' });
  assert.match(dm, /ficou pronta hoje às 13:00 e levou 3 s/); assert.match(dm, /No meio disso, a IA gemini-flash \(Google Gemini\) teve uma falha no serviço dela; a resposta só veio depois/); assert.match(dm, /1 resposta, em geral 2 s/);
  // a DM é aberta a outras pessoas: o tempo e a falha da conversa delas não são os da conversa dele
  const outra = '[2027-01-02 13:30:00] [info] [Resposta] entrega ok caracteres=9 partes=1/1 modo=unica canal=DM duracao=200000ms envio=90ms'; const caiu = '[2027-01-02 13:40:00] [warn] [Conversa] a IA falhou no passo 1 (503)';
  const comOutra = contar('demora', { raiz: comRegistro('app-2027-01-02.log', [...DO_DIA, outra, caiu]), porta: 'dm' }); assert.match(comOutra, /ficou pronta hoje às 13:00 e levou 3 s/); assert.ok(!/3 min|13:30|13:40/.test(comOutra), comOutra);
  assert.match(contar('demora', { raiz: comRegistro('app-2027-01-02.log', [outra, caiu]), porta: 'dm' }), /não tem o tempo da sua última resposta/);
  assert.match(contar('demora', { raiz: comRegistro('app-2027-01-02.log', [...DO_DIA, `${caiu} dono=sim`]), porta: 'dm' }), /A última vez em que você tentou responder por aqui foi hoje às 13:40, e nenhuma IA respondeu/);
  assert.match(formatDeliveryLog({ channelKind: 'DM', doDono: true }), / canal=DM .* dono=sim$/); assert.ok(!/dono/.test(formatDeliveryLog({ channelKind: 'DM' })));
  const fim = new Date(2027, 0, 2, 12, 0, 20).getTime();
  const app = contar('demora', { raiz, porta: 'desktop', agora: fim + 60_000, ultima: { provedor: 'gemini', quando: fim, ms: 20_000 } }); assert.match(app, /levou 20 s[\s\S]*agnes-2\.5 \(OmniRoute\) teve uma falha no serviço dela e gastou 12 s/);
  assert.match(contar('demora', { raiz, porta: 'desktop', ultima: { provedor: 'gemini', quando: AGORA - 60_000, ms: 4000 } }), /Nenhuma IA falhou nesse meio tempo/);
  for (const ultima of [null, { provedor: 'gemini', quando: AGORA - 60_000 }, { provedor: 'gemini', quando: AGORA - 3 * 86_400_000, ms: 4000 }]) assert.match(contar('demora', { raiz: path.join(tmp, 'nao-existe'), porta: 'desktop', ultima }), /não tem o tempo da sua última resposta/);
  assert.ok(contar('demora', { raiz, porta: 'dm', curto: true }).length < 900);
});
await test('as quedas só com a chave delas ligada; a melhoria sai das propostas e das notas mais baixas', () => {
  const p = { de: AGORA - 5 * 3_600_000, ate: AGORA - 3_600_000, motivo: 'dormiu', partes: 1, fora: 4 * 3_600_000, maior: 4 * 3_600_000 };
  assert.match(contar('queda', { quedas: () => [p] }), /você não registra[\s\S]*YUI_FORA_DO_AR/); const on = { env: { YUI_FORA_DO_AR: 'ativo' } };
  assert.match(contar('queda', { ...on, quedas: () => [p] }), /- Você ficou fora do ar das 09:00 às 13:00 \(4 h\): o computador dormiu\./); assert.match(contar('queda', on), /não registrou nenhuma queda/); assert.match(contar('queda', { ...on, quedas: () => [{ ...p, motivo: 'programa' }, { ...p, motivo: 'pedido' }] }), /o seu programa parou[\s\S]*te desligaram de propósito/);
  assert.match(contar('dia', { ...on, raiz: tmp, quedas: () => [p] }), /Você ficou fora do ar/); assert.ok(!/não registra/.test(contar('dia', { ...on, raiz: tmp })));
  const m = contar('melhorar', { env: { DATABASE_DIR: path.join(tmp, 'sem-propostas') }, comparacao: Ficha.comparacaoAgora({}), desligadas: ['laboratório'] });
  assert.match(m, /nenhuma proposta de melhoria aberta/); assert.match(m, /- casa e aparelhos: 0\./); assert.match(m, /Pronto, mas desligado: laboratório\./); assert.match(m, /Nada muda sem ele mandar/);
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
  assert.match(trechos(b({}, false))[0], /memory\/store\.js[\s\S]*busca por/); for (const env of [{}, { YUI_ROTINA: 'ativo', YUI_SUGERIR_LEMBRANCA: 'ativo', YUI_MEMORY_ENABLED: 'true' }]) assert.match(trechos(b(env, true))[0], /memory\/store\.js/);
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
await test('o seguimento vale por 5 minutos e só na mesma conversa', async () => {
  let t = 1_000_000;
  const d = deps({ agora: () => t });
  assert.equal(await A.blocoSobreEla({ ctx: dono, texto: 'e a memória?', porta: 'dm' }, d), '', 'sem pergunta antes, é conversa comum');
  await A.blocoSobreEla({ ctx: dono, texto: 'como você funciona?', porta: 'dm' }, d);
  t += 4 * 60_000;
  assert.match(await A.blocoSobreEla({ ctx: dono, texto: 'e a memória?', porta: 'dm' }, d), /- memória \[ligado\]/);
  assert.equal(await A.blocoSobreEla({ ctx: dono, texto: 'e a memória?', porta: 'desktop' }, d), '');
  await A.blocoSobreEla({ ctx: dono, texto: 'mudando de assunto, qual é o melhor carro do GTA para corrida?', porta: 'dm' }, d);
  assert.equal(await A.blocoSobreEla({ ctx: dono, texto: 'e a memória?', porta: 'dm' }, d), '', 'a conversa mudou de assunto');
  await A.blocoSobreEla({ ctx: dono, texto: 'como você funciona?', porta: 'dm' }, d);
  t += 6 * 60_000;
  assert.equal(await A.blocoSobreEla({ ctx: dono, texto: 'e a memória?', porta: 'dm' }, d), '');
});
await test('"você errou" só manda reler a conversa e não abre seguimento; "o que deu errado?" vai com o registro, sem ler o código', async () => {
  const env = { YUI_AUTOCONHECIMENTO: 'ativo' }; const raiz = comRegistro('app-2027-01-02.log', DO_DIA); let lidos = 0;
  const perguntar = (texto, c = dono) => A.blocoSobreEla({ ctx: c, texto }, { env, raiz, agora: () => AGORA, codigo: async () => { lidos += 1; return null; } });
  assert.equal(await perguntar('você errou'), Acontece.VOCE_ERROU); assert.equal(await perguntar('como assim?'), '');
  const b = await perguntar('o que deu errado hoje?'); assert.match(b, /SOBRE VOCÊ MESMA[\s\S]*agnes-2\.5[\s\S]*COMO FALAR DE SI/); assert.ok(b.length <= Retrato.TETO); assert.match(await perguntar('pode detalhar'), /agnes-2\.5/);
  assert.match(await perguntar('consegue ler PDF?'), /YUI_LER_PDF=dono/); assert.equal(lidos, 0);
  assert.equal(await perguntar('o que deu errado hoje?', buildContext({ platform: 'discord', userId: MEMBRO, isDM: true })), '');
});
await test('"pode detalhar" repete a última pergunta com mais fundo; reação curta não fecha a janela e outro assunto fecha', async () => {
  const d = deps({ codigo: async () => real });
  const pede = (texto) => A.blocoSobreEla({ ctx: dono, texto, porta: 'dm' }, d);
  assert.equal(await pede('continua'), '', 'janela fechada');
  const curta = await pede('se analisa');
  const mais = await pede('Por favor, pode detalhar');
  assert.match(mais, /pediu mais detalhes/); assert.match(mais, /nem desligado/);
  assert.ok(mais.length <= Retrato.TETO && !/pediu mais detalhes/.test(curta));
  for (const r of ['legal', 'entendi', 'kkkkk', 'sim', 'ok', 'valeu', 'que massa', 'que legal', 'muito bom', 'ah sim', 'perfeito', 'certo, entendi', '👍', '😂😂', 'hmm', 'show de bola', 'massa demais']) assert.equal(await pede(r), '', r);
  assert.match(await pede('e o gemini?'), /Onde cada IA entra/);
  assert.equal(await pede('continua o texto'), '', 'não é pedir mais sobre ela');
  assert.equal(await pede('continua'), '', 'outro assunto fechou a janela');
  await pede('quem é você?');
  assert.equal(await pede('vou almoçar'), '');
  assert.equal(await pede('pode detalhar'), '', 'até uma fala curta de outro assunto fecha');
});
await test('uma fala de outro assunto respondida só por código também fecha a janela', async () => {
  const d = deps({ codigo: async () => real });
  const pede = (texto, porta = 'dm') => A.blocoSobreEla({ ctx: dono, texto, porta }, d);
  for (const fica of ['continua', 'legal', 'e a memória?', 'quem é você?']) {
    await pede('se analisa');
    A.fecharSeMudouDeAssunto({ texto: fica, porta: 'dm' });
    assert.match(await pede('pode detalhar'), /pediu mais detalhes/, fica);
  }
  await pede('se analisa', 'desktop');
  A.fecharSeMudouDeAssunto({ texto: 'resume meu zap', porta: 'dm' });
  assert.equal(await pede('continua'), '');
  assert.match(await pede('continua', 'desktop'), /pediu mais detalhes/, 'a outra porta não muda');
  A.fecharSeMudouDeAssunto({ texto: undefined, porta: 'desktop' });
  assert.equal(await pede('continua', 'desktop'), '');
});
await test('a fila das conversas privadas não mostra provedor que não as recebe', async () => {
  const { resetGateway, getGateway } = await imp('src/gateway/index.js');
  const env = { ...LIGADA, GROQ_API_KEY: 'gsk_abcdefghijklmnop', NVIDIA_API_KEY: 'nvapi-abcdefghijklmnop' };
  resetGateway();
  try {
    assert.ok(getGateway(env).status().fila.some((id) => id.startsWith('pollinations/')), 'o anônimo está na fila geral');
    const linha = (await A.blocoSobreEla({ ctx: dono, texto: 'quais ias você usa?' }, deps({ env }))).split('\n').find((l) => l.startsWith('- Conversas privadas'));
    assert.match(linha, /na ordem: Groq \([^)]*\)\.$/);
    resetGateway();
    assert.ok(!/Conversas privadas/.test(await A.blocoSobreEla({ ctx: dono, texto: 'quais ias você usa?' }, deps())), 'só com o anônimo, a linha sai');
  } finally { resetGateway(); }
});
await test('a anotação de quem respondeu: só nomes, por porta, e o que não dá para nomear apaga a anterior', () => {
  Ultima.anotarUltimaResposta('dm', { provedor: 'groq', modelo: 'openai/gpt-oss-120b' }, 10);
  assert.deepEqual(Ultima.ultimaResposta('dm'), { provedor: 'groq', modelo: 'openai/gpt-oss-120b', quando: 10 });
  assert.equal(Ultima.ultimaResposta('desktop'), null);
  Ultima.anotarUltimaResposta('programadora', { provedor: 'groq' }); assert.equal(Ultima.ultimaResposta('programadora'), null);
  Ultima.anotarUltimaResposta('desktop', { provedor: 'gemini', modelo: 'https://exemplo.com/x' }, 11); assert.equal(Ultima.ultimaResposta('desktop').modelo, null);
  Ultima.anotarUltimaResposta('dm', { provedor: null }); assert.equal(Ultima.ultimaResposta('dm'), null);
  Ultima.anotarComeco('desktop', 100); Ultima.anotarUltimaResposta('desktop', { provedor: 'gemini', modelo: 'x' }, 4100); assert.equal(Ultima.ultimaResposta('desktop').ms, 4000);
  Ultima.anotarUltimaResposta('desktop', { provedor: 'gemini', modelo: 'x' }, 9000); assert.ok(!('ms' in Ultima.ultimaResposta('desktop')), 'sem começo anotado, sem tempo');
  Ultima.anotarUltimaResposta('desktop', { provedor: 'gemini' }, 100); Ultima.anotarComeco('desktop', 200); Ultima.anotarUltimaResposta('desktop', { provedor: 'gemini' }, 300); Ultima.anotarComeco('desktop', 400); assert.equal(Ultima.ultimaResposta('desktop').ms, 100);
  Ultima.anotarComeco('desktop', 500); assert.equal(Ultima.ultimaResposta('desktop').provedor, 'gemini'); assert.ok(!('ms' in Ultima.ultimaResposta('desktop')), 'a mensagem de 400 saiu sem nota: o tempo de antes não é mais o da última');
  Ultima.anotarComeco('programadora', 1); Ultima.anotarComeco('desktop', 1); Ultima.anotarUltimaResposta('desktop', { provedor: 'gemini' }, 2 * 3_600_000 + 1); assert.ok(!('ms' in Ultima.ultimaResposta('desktop')), 'tempo absurdo não conta');
});
await test('"qual modelo?" conta quem escreveu a resposta anterior daquela conversa, só nas últimas 24 horas', async () => {
  let t = Date.parse('2026-12-29T15:00:00Z');
  const d = deps({ agora: () => t });
  const pede = () => A.blocoSobreEla({ ctx: dono, texto: 'qual modelo você está utilizando?', porta: 'dm' }, d);
  assert.match(await pede(), /NÃO vê qual modelo/);
  Ultima.anotarUltimaResposta('desktop', { provedor: 'gemini', modelo: 'gemini-x' }, t);
  assert.match(await pede(), /NÃO vê qual modelo/, 'a de outra conversa não vale');
  Ultima.anotarUltimaResposta('dm', { provedor: 'groq', modelo: 'openai/gpt-oss-120b' }, t);
  const b = await pede();
  assert.match(b, /A última resposta que uma IA escreveu nesta conversa foi de Groq \(openai\/gpt-oss-120b\), às 12:00\./); assert.match(b, /sem certeza/); assert.ok(!/NÃO vê qual modelo/.test(b));
  t += 25 * 60 * 60_000;
  assert.match(await pede(), /NÃO vê qual modelo/);
  Ultima.anotarUltimaResposta('dm', { provedor: 'local' }, t);
  for (const curto of [false, true]) {
    const c = Retrato.montarRetrato({ tipo: 'origem', assunto: '' }, { env: LIGADA, codigo: real, curto, ultima: Ultima.ultimaResposta('dm') });
    assert.match(c, /foi de um modelo local em casa, às/); assert.ok(!/Há mais do que coube/.test(c), 'cabe inteiro');
  }
});
await test('onde cada IA entra: lido dos ajustes, a citada primeiro, sem chave nem endereço', async () => {
  const env = { ...LIGADA, YUI_TTS_OMNIROUTE: 'true', YUI_DESKTOP_AGENTE_MODELO: 'groq/modelo-a,auto', YUI_DESKTOP_SUBAGENTE_MODELO: 'nvidia/nemotron-x', GROQ_API_KEY: 'gsk_segredo', AI_BASE_URL: 'http://10.0.0.5:1/v1' };
  const fila = ['groq/openai/gpt-oss-120b', 'groq/openai/gpt-oss-20b', 'gemini/gemini-x', 'omniroute/auto'];
  const tts = await Ias.configDaVoz(env);
  const linhas = Ias.linhasDasIas({ env, fila, tts });
  assert.match(linhas[0], /na ordem: Groq \(openai\/gpt-oss-120b\), Google Gemini \(gemini-x\), OmniRoute \(auto\)\./);
  const tudo = linhas.join('\n');
  assert.match(tudo, /Ver imagem: primeiro Google Gemini/); assert.match(tudo, /pelo OmniRoute, modelo google\/gemini-3\.8-flash-tts, voz Leda/); assert.match(tudo, /whisper-large-v3-turbo/); assert.match(tudo, /Resumo do WhatsApp: só a Groq/);
  assert.match(tudo, /Programadora: nvidia\/nemotron-x/); assert.match(tudo, /ferramentas: groq\/modelo-a, a fila automática/);
  assert.ok(!/gsk_|10\.0\.0\.5|http/.test(tudo));
  assert.match(Ias.linhasDasIas({ env: { ...env, YUI_VISION_FIRST: 'groq' }, fila, tts }).join('\n'), /primeiro Groq/);
  assert.ok(!/Conversas privadas|WhatsApp/.test(Ias.linhasDasIas({ env: {}, fila: null }).join('\n')), 'sem Gateway e sem WhatsApp, as linhas saem');
  assert.match(Ias.linhasDasIas({ env, fila, assunto: 'nemotron' })[0], /Programadora/);
  assert.match(Ias.linhasDasIas({ env, fila, assunto: 'claude' })[0], /claude: não aparece/);
  const curtas = Ias.linhasDasIas({ env, fila, assunto: 'nvidia', curto: true });
  assert.deepEqual(curtas.map((l) => l.split(':')[0]), ['- Programadora', '- Conversas privadas com o seu dono, na ordem']);
  const b = await A.blocoSobreEla({ ctx: dono, texto: 'você usa o omniroute?' }, deps({ env, fila: async () => fila }));
  assert.match(b, /Onde cada IA entra[\s\S]*OmniRoute/);
});
await test('a linha de agora sai das chaves de verdade, com até 120 caracteres, e só nos tipos combinados', () => {
  const linha = (tipo, env, curto) => Retrato.montarRetrato({ tipo, assunto: '' }, { env, curto }).split('\n').find((l) => l.startsWith('- Agora:'));
  for (const t of ['analise', 'origem', 'comparar', 'quem', 'falta']) assert.ok(linha(t, LIGADA).length <= 120, t);
  assert.match(linha('quem', { YUI_SEM_CODIGO: 'ativo' }), /age sem pedir código[\s\S]*call ligada[\s\S]*por escrito/);
  const total = linha('quem', { YUI_SEM_CODIGO: 'total' });
  assert.match(total, /sem pedir código \(só parear aparelho pede\)/); assert.ok(total.length <= 120);
  assert.match(linha('quem', { YUI_TTS_ENABLED: 'false' }), /ainda pede o seu código[\s\S]*call desligada/);
  for (const t of ['faz', 'capaz', 'ligado', 'mudou']) assert.equal(linha(t, LIGADA), undefined, t);
  for (const t of ['quem', 'falta']) assert.equal(linha(t, LIGADA, true), undefined, t);
  for (const t of ['analise', 'origem', 'comparar']) assert.ok(linha(t, LIGADA, true), t);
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
function cerebro({ ligada = true, ...mais } = {}) {
  const fake = createFakeAiBackend();
  const chamadas = [];
  const brain = conversa.createChatBrain({ ai: { listBackends: () => [{ name: 'falsa', active: true }], async chat(a) { chamadas.push(a); return fake.chat(a); } }, logger: { debug() {}, info() {}, warn() {}, error() {} },
    env: { ...process.env, ...(ligada ? { YUI_AUTOCONHECIMENTO: 'ativo', YUI_WHATSAPP: 'leitura' } : {}) }, memoryBlock: () => '', context: { enabled: () => false, init: async () => {}, read: () => [], lastAt: () => null, recordOnce: () => ({ recorded: true }) }, ...mais });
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

await test('a falha da IA vai ao registro com a marca da conversa do dono, e só dela', async () => {
  const avisos = []; const ai = { listBackends: () => [{ name: 'falsa', active: true }], async chat() { throw new Error('503'); } };
  const c = cerebro({ ai, logger: { debug() {}, info() {}, warn(t) { avisos.push(String(t)); }, error() {} } });
  for (const p of [{}, { user: MEMBRO }, { guild: GUILD }]) await c.dizer({ texto: 'bom dia, tudo certo?', ...p });
  const daIa = avisos.filter((t) => /a IA falhou no passo/.test(t));
  assert.deepEqual(daIa.map((t) => / dono=sim$/.test(t)), [true, false, false], daIa.join(' | '));
  assert.deepEqual(daIa.map((t) => Acontece.lerLinha(`[2027-01-02 13:00:00] [warn] ${t}`)[0]?.dono), [true, false, false]);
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
await test('cada porta fecha a janela no começo do turno, antes das respostas por código; só a fala nova do dono conta', async () => {
  // sobreEla vazio: aqui só o começo do turno pode fechar
  const sobreEla = async () => '';
  const d = deps({ codigo: async () => real });
  const abre = (porta) => A.blocoSobreEla({ ctx: dono, texto: 'se analisa', porta }, d);
  const aberta = async (porta) => (await A.blocoSobreEla({ ctx: dono, texto: 'continua', porta }, d)) !== '';
  const outro = 'como está o tempo hoje?';
  const c = cerebro({ sobreEla });
  await abre('dm');
  await c.dizer({ texto: outro, user: MEMBRO }); await c.dizer({ texto: outro, guild: GUILD }); await c.dizer({ texto: outro, options: { main: false } });
  assert.equal(await aberta('dm'), true);
  await c.dizer({ texto: outro }); assert.equal(await aberta('dm'), false);
  await abre('desktop'); await abre('celular');
  app({ sobreEla });
  await noApp(outro, { headers: { 'X-Yui-Origem': 'programa', 'X-Yui-Programa': 'teste' } }); assert.equal(await aberta('desktop'), true);
  assert.equal((await noApp(outro)).status, 200); assert.equal(await aberta('desktop'), false); assert.equal(await aberta('celular'), true);
  await abre('desktop');
  app({ sobreEla, ctx: { ...CTX_APP, plataformaDoAparelho: 'android' }, env: { ...process.env, YUI_CELULAR_FERRAMENTAS: 'ativo' } });
  assert.equal((await noApp(outro)).status, 200); assert.equal(await aberta('celular'), false); assert.equal(await aberta('desktop'), true);
  assert.match(fs.readFileSync(path.join(RAIZ, 'src/cerebro.js'), 'utf8'), /if \(isOwnerId\(userId\) \|\| userId === String\(ownerId\)\) fecharSeMudouDeAssunto\(\{ texto: p\?\.texto, porta: 'dm' \}\);[\s\S]{0,600}zap\.daDm\(/);
});
await test('a porta certa e a versão curta: o celular é "celular"; a Programadora nem pergunta', () => {
  const rotas = fs.readFileSync(path.join(RAIZ, 'src/core/desktop/rotas.js'), 'utf8');
  assert.match(rotas, /const sobreEla = subagente \|\| retomada \? '' : await d\.sobreEla\(\{ ctx, texto: falaDoUsuario, porta: celular \? 'celular' : 'desktop', curto: Boolean\(local\) \}\)/);
  assert.match(rotas, /const sobreEla = programa \|\| retomada \? '' :/);
  assert.equal(versaoInstalada(falsa), 'abcdef1', 'a versão segue saindo por rotas.js');
});
await test('a fala do zap que chega à IA leva como pedir: DM, chat e modo agente; nunca programa, Programadora nem chave desligada', async () => {
  const COMO = /\[WHATSAPP DO DONO\]/;
  const c = cerebro();
  await c.dizer({ texto: 'será que tem coisa no zap pra mim' }); await c.dizer({ texto: 'bom dia, tudo certo?' }); await c.dizer({ texto: 'será que tem coisa no zap pra mim', guild: GUILD });
  assert.match(c.chamadas[0].system, COMO); assert.ok(!COMO.test(c.chamadas[1].system)); assert.ok(!COMO.test(JSON.stringify(c.chamadas[2])));
  const fala = 'o zap anda estranho ultimamente';
  const env = { ...process.env, YUI_WHATSAPP: 'leitura' };
  const chat = app({ env });
  assert.equal((await noApp(fala)).status, 200); assert.match(chat[0].memoryBlock, COMO);
  assert.equal((await noApp(fala, { headers: { 'X-Yui-Origem': 'programa', 'X-Yui-Programa': 'teste' } })).status, 200); assert.ok(!COMO.test(JSON.stringify(chat[1])));
  let visto = '';
  app({ env, modeloAgente: async (a) => { visto = JSON.stringify(a.messages); return { message: { role: 'assistant', content: 'Ok.' }, usage: null }; } });
  assert.equal((await noApp(fala, { extra: { tools: TOOLS } })).status, 200); assert.match(visto, COMO);
  assert.equal((await noApp(fala, { extra: { tools: TOOLS, model: 'yui-programador' } })).status, 200); assert.ok(!COMO.test(visto));
  const off = app({ env: { ...process.env, YUI_WHATSAPP: 'off' } });
  await noApp(fala); assert.ok(!COMO.test(off[0].memoryBlock));
});
await test('Desktop: anota quem escreveu (chat e modo agente), nunca a Programadora', async () => {
  app({ ai: { chatTurn: async (a) => { a.aoResponder?.({ provedor: 'gemini', modelo: 'gemini-x' }); return { text: 'Resposta.', researched: false }; } } });
  assert.equal((await noApp('oi, tudo bem?')).status, 200);
  assert.equal(Ultima.ultimaResposta('desktop').provedor, 'gemini');
  Ultima._esquecerUltimasRespostas();
  app({ modeloAgente: async () => ({ message: { role: 'assistant', content: 'Ok.' }, usage: null, via: 'gateway:groq:2', modelo: 'groq/openai/gpt-oss-120b' }) });
  assert.equal((await noApp('oi, tudo bem?', { extra: { tools: TOOLS, model: 'yui-programador' } })).status, 200);
  assert.equal(Ultima.ultimaResposta('desktop'), null, 'a Programadora não conta');
  assert.equal((await noApp('oi, tudo bem?', { extra: { tools: TOOLS } })).status, 200);
  const { ms, ...quem } = Ultima.ultimaResposta('desktop'); assert.ok(ms >= 0 && ms < 30_000, 'o tempo conta da mensagem nova');
  assert.deepEqual({ ...quem, quando: 0 }, { provedor: 'groq', modelo: 'openai/gpt-oss-120b', quando: 0 });
});
await test('DM: o AI Manager anota só a conversa do dono no privado do Discord, nunca a chamada isolada', async () => {
  const ai = await imp('src/core/ai/manager.js');
  ai.registerBackend({ name: 'gateway', async chat({ meta }) { Object.assign(meta, { provider: 'groq', modelPedido: 'pedido-x', modelReportado: null, attempts: 1 }); return 'ok'; } }, { activate: true });
  ai.setActiveBackend('gateway');
  try {
    for (const ctx of [null, buildContext({ platform: 'discord', userId: MEMBRO, isDM: true }), buildContext({ platform: 'discord', userId: DONO, guildId: GUILD, channelId: DM }), buildContext({ platform: 'app', userId: DONO, isDM: true })]) await ai.chat({ prompt: 'oi', ctx });
    await ai.isolatedChat({ prompt: 'oi', ctx: dono });
    assert.equal(Ultima.ultimaResposta('dm'), null);
    await ai.chat({ prompt: 'oi', ctx: dono });
    assert.deepEqual({ ...Ultima.ultimaResposta('dm'), quando: 0 }, { provedor: 'groq', modelo: 'pedido-x', quando: 0 });
  } finally { ai.initAiManager(); }
});
await test('os módulos não importam o Discord nem gravam nada', () => {
  for (const f of ['pedido.js', 'palavras.js', 'perguntasDela.js', 'ligar.js', 'acontecimentos.js', 'raiox.js', 'ficha.js', 'retrato.js', 'ias.js', 'index.js', '../ai/ultimaResposta.js']) {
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
