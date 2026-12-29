// WhatsApp, etapa 1: as regras puras (chave, texto, contatos, reconhecedor do pedido, resposta à prévia e marca do histórico).
// Sem rede, sem IA, sem WhatsApp e sem disco. Contatos e números inventados.
// Execução: npm run test:whatsapppedido   (node tests/test-whatsapp-pedido.js)
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

process.env.NODE_ENV = 'test';
const OWNER = '111111111111111111';
Object.assign(process.env, { YUI_OWNER_ID: OWNER, LOG_LEVEL: 'error' });
for (const k of ['YUI_WHATSAPP', 'YUI_EDICAO', 'YUI_PRIVATE_CHANNEL_IDS']) delete process.env[k];

const imp = (rel) => import(pathToFileURL(path.resolve(import.meta.dirname, '..', rel)).href);
const { reconhecerPedidoDeWhatsApp: reconhecer, classificarResposta } = await imp('src/core/whatsapp/pedido.js');
const T = await imp('src/core/whatsapp/texto.js');
const C = await imp('src/core/whatsapp/contatos.js');
const M = await imp('src/core/whatsapp/modo.js');
const H = await imp('src/core/marcasDoHistorico.js');
const { buildContext } = await imp('src/core/permissions.js');

let ok = 0;
const teste = (nome, fn) => {
  try { fn(); ok++; } catch (e) { console.error(`FALHOU: ${nome}`); throw e; }
};

// ── pedidos de envio, com o resultado inteiro ──
const envio = (forte, para, texto, extra = {}) => ({ tipo: 'enviar', forte, para, grupo: false, texto, ...extra });
const forte = (para, texto, extra) => envio(true, para, texto, extra);
const fraco = (para, texto, extra) => envio(false, para, texto, extra);
const G = { grupo: true };
const ler = (forteL, alvo = null, periodo = null, grupo = false) => ({ tipo: 'ler', forte: forteL, alvo, grupo, periodo });

const PEDIDOS = [
  ['manda mensagem pra Ana que chego às 8', forte('Ana', 'Chego às 8')],
  ['Yui, manda no zap pra Ana que chego às 8', forte('Ana', 'Chego às 8')],
  ['MANDA UMA MENSAGEM PRA ANA QUE JÁ SAÍ', forte('ANA', 'JÁ SAÍ')],
  ['manda uma msg pro Bruno Teste dizendo que o portão está aberto', forte('Bruno Teste', 'O portão está aberto')],
  ['manda um recado pra Ana Exemplo falando que o pão acabou', forte('Ana Exemplo', 'O pão acabou')],
  ['envia uma mensagem para a Ana: não esquece a chave', forte('Ana', 'Não esquece a chave')],
  ['envie mensagem ao Bruno que está tudo certo', forte('Bruno', 'Está tudo certo')],
  ['manda mensagem pra Ana assim: até já', forte('Ana', 'Até já')],
  ['manda mensagem pra Ana dizendo assim: até já', forte('Ana', 'Até já')],
  ['manda mensagem pra Ana\nOi\ntudo bem?\n\nbeijo', forte('Ana', 'Oi\ntudo bem?\n\nbeijo')],
  ['escreve pra Ana no WhatsApp: oi\ntudo bem?', forte('Ana', 'Oi\ntudo bem?')],
  ['manda mensagem pra Ana "chego já, me espera"', forte('Ana', 'chego já, me espera')],
  ['manda mensagem pra Ana: "tá bom."', forte('Ana', 'tá bom.')],
  ["manda pra Ana no zap que 'oi' não basta", forte('Ana', "'oi' não basta")],
  ['manda pra Ana “Chego já.”', fraco('Ana', 'Chego já.')],
  ['manda "oi, sumida" pra Ana no whatsapp', forte('Ana', 'oi, sumida')],
  ['manda mensagem pra Ana: 🎉 parabéns!!! 🥳', forte('Ana', '🎉 parabéns!!! 🥳')],
  ['diz pra minha mãe que eu te amo ❤️', fraco('mãe', 'Eu te amo ❤️')],
  ['manda mensagem pro meu pai que cheguei', forte('pai', 'Cheguei')],
  ['avisa a Ana que o jantar tá pronto', fraco('Ana', 'O jantar tá pronto')],
  ['avisa o Bruno que chego tarde no zap', forte('Bruno', 'Chego tarde')],
  ['avise Ana que já fui', fraco('Ana', 'Já fui')],
  ['fala pro Bruno que já vou', fraco('Bruno', 'Já vou')],
  ['diga à Ana que aceito', fraco('Ana', 'Aceito')],
  ['responde a Ana que sim', fraco('Ana', 'Sim')],
  ['responda o Bruno no zap: pode ser', forte('Bruno', 'Pode ser')],
  ['consegue avisar a Ana que a reunião mudou', fraco('Ana', 'A reunião mudou')],
  ['quero que você mande pra Ana que ok', fraco('Ana', 'Ok')],
  ['dá pra mandar um recado pro Bruno dizendo que liguei', forte('Bruno', 'Liguei')],
  ['por favor, manda pra Ana que deu certo', fraco('Ana', 'Deu certo')],
  ['oi Yui, pode mandar pra Ana que deu certo', fraco('Ana', 'Deu certo')],
  ['você pode mandar uma mensagem no WhatsApp para a Ana avisando que o carro está pronto, por favor?', forte('Ana', 'O carro está pronto')],
  ['manda um zap pro Bruno: bora?', forte('Bruno', 'Bora?')],
  ['manda no zap da Ana que tô indo', forte('Ana', 'Tô indo')],
  ['manda no whats pra Ana que tô indo', forte('Ana', 'Tô indo')],
  ['manda no wpp do Bruno: abre aí', forte('Bruno', 'Abre aí')],
  ['envia pelo WhatsApp para a Ana que o boleto venceu', forte('Ana', 'O boleto venceu')],
  ['no zap, manda pra Ana que oi', forte('Ana', 'Oi')],
  ['manda pra Ana no zapzap que ok', forte('Ana', 'Ok')],
  ['manda pra Ana que ok pelo wats', forte('Ana', 'Ok')],
  ['manda pra Ana que chego no zap!', forte('Ana', 'Chego!')],
  ['manda pra Ana que chego, por favor', fraco('Ana', 'Chego')],
  ['mande pra Ana que ok.', fraco('Ana', 'Ok.')],
  ['manda pra Ana que o zap dela caiu', fraco('Ana', 'O zap dela caiu')],
  ['manda pra Ana que chego amanhã às 8', fraco('Ana', 'Chego amanhã às 8')],
  ['manda mensagem pra Ana que vi no Discord e no e-mail', forte('Ana', 'Vi no Discord e no e-mail')],
  ['manda mensagem pra Ana, chego já', forte('Ana', 'Chego já')],
  ['avisa a Ana e avisa que já vou', fraco('Ana', 'Já vou')],
  ['manda mensagem pra Ana e diz pra ela que já vou', forte('Ana', 'Já vou')],
  ['manda mensagem pra Ana perguntando se ela vem', forte('Ana', 'Você vem?')],
  ['manda mensagem pro Bruno perguntando se ele já almoçou.', forte('Bruno', 'Você já almoçou?')],
  ['manda mensagem pra Ana perguntando se tá tudo bem', forte('Ana', 'Tá tudo bem?')],
  ['manda no grupo da família que cheguei', fraco('família', 'Cheguei', G)],
  ['envia pro grupo Família de Teste que o almoço é domingo', fraco('Família de Teste', 'O almoço é domingo', G)],
  ['manda mensagem no grupo Família de Teste: bom dia', forte('Família de Teste', 'Bom dia', G)],
  ['manda mensagem pro grupo futebol de sexta que hoje não vou', forte('futebol de sexta', 'Hoje não vou', G)],
  ['avisa o grupo da turma no zap que não tem aula', forte('turma', 'Não tem aula', G)],
  ['manda pro 00 90000-1234 no zap que oi', forte('00 90000-1234', 'Oi')],
  ['manda mensagem para +55 00 90000-1234: oi', forte('+55 00 90000-1234', 'Oi')],
  ['manda mensagem pra Ana', forte('Ana', null)],
  ['manda um zap pra Ana', forte('Ana', null)],
  ['manda pra Ana', fraco('Ana', null)],
  ['manda mensagem pra Ana sobre a reunião', forte('Ana', null)],
  ['manda uma mensagem de parabéns pra Ana', forte('Ana', null)],
  ['manda mensagem pra Ana, por favor', forte('Ana', null)],
  ['manda mensagem pra Ana e pro Bruno', forte('Ana', null, { varios: true })],
  ['manda no zap pra Ana e pro Bruno que hoje não dá', forte('Ana', null, { varios: true })],
  ['manda mensagem pra todo mundo que hoje tem festa', forte('todo mundo', null, { varios: true })],
  ['manda no zap pra todos os contatos: oi', forte('todos os contatos', null, { varios: true })],
  ['manda pra Ana amanhã às 8 que chego', fraco('Ana', 'Chego', { agendado: true })],
  ['manda mensagem pra Ana na sexta que tem jogo', forte('Ana', 'Tem jogo', { agendado: true })],
  ['daqui a 10 minutos manda mensagem pra Ana que cheguei', forte('Ana', 'Cheguei', { agendado: true })],
  ['amanhã manda mensagem pra Ana dizendo que sim', forte('Ana', 'Sim', { agendado: true })],
  ['manda mensagem pra Ana daqui a 2 horas', forte('Ana', null, { agendado: true })],
  ['manda a foto pro Bruno no zap', forte('Bruno', null, { naoTexto: true })],
  ['manda uma mensagem de áudio pra Ana', forte('Ana', null, { naoTexto: true })],
  ['envia o documento pra Ana no WhatsApp', forte('Ana', null, { naoTexto: true })],
  ['manda uma figurinha pra Ana no zap', forte('Ana', null, { naoTexto: true })],
  ['manda mensagem pra mim no zap', forte('mim', null, { proprio: true })],
  ['manda esse endereço pra Ana no zap', forte('Ana', null)],

  ['o que chegou no WhatsApp?', ler(true)],
  ['o que chegou no WhatsApp hoje?', ler(true, null, 'hoje')],
  ['Yui, o que chegou de mensagem no zap ontem?', ler(true, null, 'ontem')],
  ['resume o WhatsApp', ler(true)],
  ['me resume o zap de hoje', ler(true, null, 'hoje')],
  ['tem mensagem nova no zap?', ler(true, null, 'novas')],
  ['quem me mandou mensagem no WhatsApp?', ler(true)],
  ['resume o grupo da família', ler(false, 'família', null, true)],
  ['resume o grupo da família no zap', ler(true, 'família', null, true)],
  ['o que a Ana disse?', ler(false, 'Ana')],
  ['resume meu zap', ler(true)],
  ['resume as minhas mensagens do zap', ler(true)],
  ['me mostra as mensagens novas do zap', ler(true, null, 'novas')],
  ['resume as mensagens de hoje do zap', ler(true, null, 'hoje')],
  ['tem mensagem de hoje no zap?', ler(true, null, 'hoje')],
  ['o que tem de novo no zap?', ler(true, null, 'novas')],
  ['faz um resumo do zap', ler(true)],
  ['resumo do meu whatsapp de hoje', ler(true, null, 'hoje')],
  ['alguém me chamou no whatsapp?', ler(true)],
  ['alguém falou comigo no zap hoje?', ler(true, null, 'hoje')],
  ['alguma novidade no zap?', ler(true, null, 'novas')],
  ['mensagens novas no zap?', ler(true, null, 'novas')],
  ['o que falaram no grupo da família hoje?', ler(false, 'família', 'hoje', true)],
  ['o que rolou no grupo da família no zap?', ler(true, 'família', null, true)],
  ['resume as mensagens da Ana de ontem', ler(false, 'Ana', 'ontem')],
  ['resume a conversa com a Ana', ler(false, 'Ana')],
  ['resume o que a Ana mandou', ler(false, 'Ana')],
  ['o que a Ana mandou?', ler(false, 'Ana')],
  ['o que a Ana falou no zap?', ler(true, 'Ana')],
  ['tem mensagem da Ana no WhatsApp?', ler(true, 'Ana')],
  ['apaga o que você guardou do WhatsApp', { tipo: 'apagar', forte: true }],
  ['limpa o que você guardou do zap', { tipo: 'apagar', forte: true }],
  ['esquece o que você guardou do WhatsApp', { tipo: 'apagar', forte: true }],
  ['apaga a cópia do WhatsApp', { tipo: 'apagar', forte: true }],
  ['esquece o WhatsApp', { tipo: 'apagar', forte: true }],
  ['o WhatsApp está conectado?', { tipo: 'estado', forte: true }],
  ['o zap tá ligado?', { tipo: 'estado', forte: true }],
  ['o WhatsApp está funcionando?', { tipo: 'estado', forte: true }],
  ['como está o WhatsApp?', { tipo: 'estado', forte: true }],
  ['o WhatsApp está desconectado?', { tipo: 'estado', forte: true }],
  ['o zap caiu?', { tipo: 'estado', forte: true }],

  ...['conecta o meu WhatsApp', 'Yui, conecta o WhatsApp', 'reconecta o zap', 'pareia o meu WhatsApp', 'vincula o WhatsApp na Yui', 'você pode conectar o meu WhatsApp, por favor?',
    'conecta meu whats de novo', 'mostra o QR code do WhatsApp', 'me mostra o qr code do whatsapp', 'manda o QR code do zap', 'gera o QR code do WhatsApp de novo',
    'cadê o QR code do WhatsApp?', 'cadê o QR do meu WhatsApp agora?',
    'quero conectar o meu WhatsApp', 'eu queria conectar o whats', 'preciso conectar o zap', 'conecta no meu WhatsApp', 'conecta o WhatsApp aí', 'conecta o meu zap aqui',
    'quero o QR code do WhatsApp', 'QR code do WhatsApp', 'código QR do meu zap'].map((f) => [f, { tipo: 'conectar', forte: true }]),
  ...['desconecta o meu WhatsApp', 'desvincula o meu WhatsApp', 'para de ler o meu WhatsApp', 'Yui, pare de ler o meu zap, por favor', 'desconecta o WhatsApp'].map((f) => [f, { tipo: 'desconectar', forte: true }]),

  // o "?" é do pedido, não do recado; com dois-pontos ou aspas ele fica
  ['pode mandar um zap pra mãe dizendo que tô indo?', forte('mãe', 'Tô indo')],
  ['você pode avisar a mãe que cheguei?', fraco('mãe', 'Cheguei')],
  ['pode mandar mensagem pra Ana: você vem?', forte('Ana', 'Você vem?')],
  ['pode mandar mensagem pra Ana "vem?"', forte('Ana', 'vem?')],
  ['manda mensagem pra Ana que horas você chega?', forte('Ana', 'Que horas você chega?')],
  // "ela/ele" entre a ligação e o recado
  ['manda mensagem pra mãe avisando ela que cheguei', forte('mãe', 'Cheguei')],
  ['manda mensagem pra mãe e avisa ela que cheguei', forte('mãe', 'Cheguei')],
  ['manda mensagem pra mãe falando que ela esqueceu a chave', forte('mãe', 'Ela esqueceu a chave')],
  ['manda mensagem pra mãe perguntando pra ela se vem', forte('mãe', 'Vem?')],
  ['manda mensagem pra mãe e pergunta se ela vem', forte('mãe', 'Você vem?')],
  ['pergunta pra Ana se ela vem', fraco('Ana', 'Você vem?')],
  // o que separa o nome do recado
  ['manda mensagem pra mãe. cheguei bem', forte('mãe', 'Cheguei bem')],
  ['manda mensagem pra mãe - cheguei bem', forte('mãe', 'Cheguei bem')],
  ['manda mensagem pro Dr. Bruno que cheguei', forte('Dr. Bruno', 'Cheguei')],
  ['manda mensagem pra mãe avisar que cheguei', forte('mãe', 'Cheguei')],
  ['avisa o Lucas de que não vou', fraco('Lucas', 'Não vou')],
  // começo de conversa
  ['vc manda um zap pra mãe que cheguei', forte('mãe', 'Cheguei')],
  ['então manda um zap pra mãe que cheguei', forte('mãe', 'Cheguei')],
  ['ô yui manda um zap pra mãe que cheguei', forte('mãe', 'Cheguei')],
  ['manda lá pra mãe que cheguei', fraco('mãe', 'Cheguei')],
  ['quero mandar mensagem no zap pra mãe: cheguei', forte('mãe', 'Cheguei')],
  ['preciso que mande um zap pra mãe que cheguei', forte('mãe', 'Cheguei')],
  ['pode me fazer o favor de mandar um zap pra mãe que cheguei', forte('mãe', 'Cheguei')],
  // verbo no lugar do nome: só vale se for mesmo um contato
  ['manda uma mensagem pra refletir', fraco('refletir', null)],
  ['diz uma mensagem para alegrar meu dia', fraco('alegrar meu dia', null)],
  ['manda uma mensagem para começar bem a semana', fraco('começar bem a semana', null)],

  // formas de ler citando o WhatsApp
  ...['o que a Ana disse ontem no zap', 'ontem o que a Ana mandou no zap?', 'me fala o que a Ana disse ontem no zap'].map((f) => [f, ler(true, 'Ana', 'ontem')]),
  ...['me fala o que a Ana disse no zap', 'me conta o que a Ana disse no zap', 'o que a Ana falou pra mim no zap', 'a Ana respondeu no zap?', 'a Ana me chamou no zap?',
    'a Ana já respondeu no zap?', 'a Ana mandou alguma coisa no zap?', 'a Ana mandou mensagem no zap?', 'resume o zap da Ana'].map((f) => [f, ler(true, 'Ana')]),
  ['o que o João falou hoje no whatsapp', ler(true, 'João', 'hoje')],
  ['lê o zap do Bruno', ler(true, 'Bruno')],
  ...['resume o zap pra mim', 'resume tudo do zap', 'dá uma olhada no meu zap', 'vê o meu whatsapp pra mim', 'o que eu perdi no zap?'].map((f) => [f, ler(true)]),
  ['o que tem no grupo da família?', ler(false, 'família', null, true)],
  ['resume o zap do grupo da família', ler(true, 'família', null, true)],
  ['resume as mensagens da Ana de hoje no zap', ler(true, 'Ana', 'hoje')],

  // o que o rodapé do leitor sugere, com o nome como está salvo
  ...['Os Parças', 'A Firma', 'Família ❤️', 'Pais & Mestres', 'Trabalho / Plantão', 'Pais e Mestres do 5º ano', 'Condomínio Bloco A Torre 2']
    .map((g) => [`resume o grupo ${g} no zap`, ler(true, g, null, true)]),
  ...['Maria de Lourdes Souza Lima', 'Ana, Oficina', 'Zé 🔧', 'sem nome'].map((n) => [`resume as mensagens de ${n} no zap`, ler(true, n)]),
  // período nunca sai de dentro do nome
  ...['Casa Nova', 'Novo Horizonte', 'Grupo de Hoje'].map((g) => [`resume o grupo ${g} no zap`, ler(true, g, null, true)]),
  ['resume o grupo Casa Nova de ontem', ler(false, 'Casa Nova', 'ontem', true)],
  ['o que falaram no grupo da família hoje no zap?', ler(true, 'família', 'hoje', true)],
  ['resume o grupo Casa Nova ontem no zap', ler(true, 'Casa Nova', 'ontem', true)],

  // "no zap" e "por favor" que são do recado
  ['manda um zap pra Ana: me liga no whatsapp', forte('Ana', 'Me liga no whatsapp')],
  ['manda um zap pra Ana: me chama no zap', forte('Ana', 'Me chama no zap')],
  ['manda um zap pra Ana dizendo que te mando o link no zap', forte('Ana', 'Te mando o link no zap')],
  ['manda um zap pra Ana: faz isso por favor', forte('Ana', 'Faz isso por favor')],

  // o que abre o texto e o que fecha o nome
  ['manda um zap pra Ana dizendo que assim que der eu ligo', forte('Ana', 'Assim que der eu ligo')],
  ['manda um zap pra Ana dizendo assim que puder te pago', forte('Ana', 'Assim que puder te pago')],
  ['manda um zap pra Ana, o seguinte, cheguei', forte('Ana', 'Cheguei')],
  ['manda um zap pra Ana, por favor, que cheguei', forte('Ana', 'Cheguei')],
  ...['só pra dizer que', 'pra dizer que', 'para avisar que', 'pra falar pra ela que', 'só dizendo que', 'o seguinte:'].map((l) => [`manda um zap pra Ana ${l} cheguei`, forte('Ana', 'Cheguei')]),
  ...['pedindo pra ela me ligar', 'agradecendo', 'só'].map((l) => [`manda um zap pra Ana ${l}`, forte('Ana', null)]),
  ['manda um zap pra Ana urgente: me liga', forte('Ana', 'Me liga')],
  ['manda um zap pro Só Gás: oi', forte('Só Gás', 'Oi')],

  ...['apaga as mensagens do whatsapp', 'apaga tudo do whatsapp'].map((f) => [f, { tipo: 'apagar', forte: true }]),
  ['conecta com o meu whatsapp', { tipo: 'conectar', forte: true }],
  ...['desconecta do meu whatsapp', 'desconectar do whatsapp', 'para de ler minhas mensagens do zap'].map((f) => [f, { tipo: 'desconectar', forte: true }]),
];

const NAO_PEDIDOS = [
  'me lembra de mandar mensagem pra Ana', 'me lembra amanhã de avisar a Ana que o bolo é dela', 'lembrete: responder o Bruno no zap', 'anota: manda pra Ana que sim',
  'ela disse: manda pra Ana que sim', 'o Bruno pediu pra eu mandar mensagem pra Ana', 'como eu mando mensagem no WhatsApp?', 'como faço backup do WhatsApp?',
  'o WhatsApp é seguro?', 'o que você acha do WhatsApp?', 'fala sobre o WhatsApp', 'qual a diferença entre WhatsApp e Telegram?', 'me ensina a criar um grupo no zap',
  'manda o link', 'manda ver', 'manda mais uma', 'manda outra', 'manda embora', 'manda pra frente', 'manda pra cima', 'manda o link pro Bruno', 'manda um beijo pra Ana',
  'fala pra mim', 'fala pra mim que horas são', 'fala comigo', 'diz aí', 'fala a verdade', 'fala o que você acha', 'fala para de rir', 'diz pra que serve isso',
  'diz a que horas começa', 'diz para a gente o que houve', 'fala pra gente uma piada', 'fala Yui', 'me fala sobre buracos negros', 'me manda o resumo', 'me manda uma música',
  'avisa quando o download terminar', 'avisa se chover', 'me avisa às 8', 'me avisa quando a live começar', 'avisa a todos que sim', 'avisa o pessoal que a live começa',
  'manda mensagem', 'manda mensagem pra ele que sim', 'manda mensagem no discord pra Ana que oi', 'manda um email pra Ana que oi', 'manda mensagem no canal geral que cheguei',
  'manda mensagem na live que já volto', 'manda um recado pra galera que oi', 'manda para o celular que oi', 'manda pra agenda que amanhã tem dentista', 'avisa na live que já volto',
  'manda pra minha lista que acabou o leite', 'coloca leite na lista de compras', 'marca na agenda reunião com a Ana amanhã às 10', 'o que tem na minha agenda hoje?',
  'toca uma música pra Ana', 'manda a música no canal', 'pula essa música', 'envia o relatório', 'enviar para a lixeira', 'responde em inglês', 'responde à pergunta',
  'responde o e-mail do Bruno', 'responde a mensagem', 'responde a isso', 'escreve um código para ordenar uma lista', 'escreve uma mensagem de aniversário pra minha mãe', 'escreve uma mensagem pra Ana pedindo desculpas', 'Yui, escreva a mensagem a seguir', 'fala pro chat que a live vai acabar', 'escreve pra mim um poema', 'escreve pra Ana um poema',
  'manda a Ana tomar um banho', 'avisa o Bruno', 'conta pra Ana que sim', 'pede pra Ana me ligar', 'mensagem pra Ana', 'a Ana me mandou mensagem no zap',
  'tem mensagem nova?', 'o que chegou hoje?', 'o que você disse?', 'o que ele mandou?', 'o que eu te falei?', 'resume o vídeo', 'resume meus e-mails',
  'manda uma mensagem de bom dia para eu postar', 'manda uma mensagem bonita pra eu mandar pro Lucas', 'manda uma mensagem de commit para essas mudanças',
  'envia uma mensagem de boas vindas para novos membros', 'manda uma mensagem pro futuro', 'manda um textinho pra legenda da foto', 'manda a mensagem para inglês',
  'pergunta pro chat o que é isso', 'e a Ana?', 'agora me fala sobre a Ana', 'então me manda o link',
  'como conectar o whatsapp?', 'como faço para conectar o WhatsApp?', 'conecta o whatsapp da loja', 'conecta o WhatsApp da empresa', 'conecta o whatsapp do Bruno',
  'conecta o whatsapp web', 'manda o código do whatsapp', 'liga o whatsapp', 'desliga o whatsapp', 'conecta o spotify', 'conecta o bluetooth', 'QR code do pix',
  'manda o QR code do pix', 'mostra o QR code do WhatsApp da loja', 'desconecta o whatsapp do Bruno', 'desconecta o whatsapp web', 'para de ler', 'desconecta o discord',
  'amanhã desconecta o whatsapp', 'me lembra de conectar o whatsapp',
  'amanhã conecta o meu whatsapp', 'daqui a 10 minutos mostra o QR code do whatsapp', 'amanhã quero conectar o whatsapp', 'às 8 QR code do WhatsApp',
  'quero conectar o whatsapp web', 'preciso conectar o zap da loja', 'conecta no WhatsApp do Bruno', 'conecta o whatsapp web aí', 'quero o QR code do WhatsApp da loja',
  'QR code do WhatsApp web', 'QR code do WhatsApp do Bruno', 'quero o QR code do pix',
  'lê as mensagens', 'resume as mensagens de hoje', 'resume a conversa', 'resume a conversa de ontem', 'resume a conversa com você', 'resume o que você disse',
  'mostra a mensagem de erro', 'mostra a mensagem de commit', 'mostra as mensagens do log', 'mostra as mensagens do discord', 'resume as mensagens do canal geral',
  'lê a mensagem de voz', 'mostra a mensagem de boas vindas', 'o que falaram no grupo do zap?', 'o que falaram na reunião?', 'o que o pessoal disse?', 'o que o chat falou?',
  'quais as novidades do WhatsApp?', 'tem novidade no discord?', 'alguém falou do zap', 'alguém me chamou?', 'alguém me mandou mensagem no discord?', 'novidades?', 'mensagens novas',
  'faz um resumo do livro', 'me mostra um resumo do vídeo',
  'apaga a lista de compras', 'esquece isso', 'apaga a última mensagem', 'o Discord está conectado?', 'você está ligada?', 'sim', 'não', 'bom dia', '',

  'resume esse texto', 'o que tem no log', 'a Ana me mandou um e-mail', 'lê a mensagem de erro', 'olha o zap que o Discord deu', 'faz um resumo do projeto do grupo de estudo',
  'me fala o que a Ana disse', 'me conta o que a Ana falou', 'ontem o que a Ana mandou?', 'a Ana respondeu?', 'a Ana me chamou no zap', 'ela respondeu no zap?',
  'o Discord mandou alguma coisa no zap?', 'o que eu perdi?', 'dá uma olhada no meu código', 'resume tudo do projeto', 'resume o grupo Os Parças', 'resume as mensagens de Maria de Lourdes Souza Lima',
  'apaga tudo', 'apaga as mensagens do log', 'desconecta do servidor', 'para de ler minhas mensagens', 'conecta com o meu bluetooth',
];

assert.ok(PEDIDOS.filter(([, r]) => r).length >= 60 && NAO_PEDIDOS.length >= 60);
for (const [fala, esperado] of PEDIDOS) teste(`pedido ${JSON.stringify(fala)}`, () => assert.deepEqual(reconhecer(fala), esperado));
for (const fala of NAO_PEDIDOS) teste(`não é pedido ${JSON.stringify(fala)}`, () => assert.equal(reconhecer(fala), null));

teste('fim de linha do Windows e invisíveis', () => assert.deepEqual(reconhecer('manda mensagem pra Ana:\r\numa\u200B \r\nduas\u202E'), forte('Ana', 'Uma\nduas')));
teste('entrada que não é texto', () => { for (const v of [null, undefined, 7, {}]) { assert.equal(reconhecer(v), null); assert.equal(classificarResposta(v), null); } });
teste('fala enorme: pedido forte na primeira linha vem com o texto inteiro', () => {
  const longo = `oi ${'a'.repeat(4000)}`;
  const r = reconhecer(`manda mensagem pra Ana:\n${longo}`);
  assert.equal(r.para, 'Ana');
  assert.equal(r.texto, `Oi ${'a'.repeat(4000)}`);
  assert.equal(reconhecer(`manda mensagem pra Ana que ${longo}`).texto.length, 4003);
  assert.equal(reconhecer(`avisa a Ana que ${longo}`), null); // fraco
  assert.equal(reconhecer(`bom dia\nmanda mensagem pra Ana: ${longo}`), null);
});
teste('nenhuma entrada repetida custa caro', () => {
  const casos = ['manda ' + 'a '.repeat(2500), 'manda pra ' + 'Ana '.repeat(1250), 'manda mensagem pra Ana que ' + ' '.repeat(5000) + 'x', 'manda mensagem pra Ana que ' + 'no zap '.repeat(700),
    'muda para ' + ', '.repeat(2500), 'ei, '.repeat(1250), 'manda mensagem ' + 'pra '.repeat(1250), 'hoje '.repeat(1000), 'o que a ' + 'a '.repeat(140) + '?', 'x'.repeat(5000), 'sim' + ' !'.repeat(2500),
    'resume o grupo ' + 'a '.repeat(130) + 'no zap x', 'resume as mensagens de ' + 'a'.repeat(260) + ' no zap x', 'sim mas troca ' + 'para '.repeat(8), 'o que a ' + 'pra mim '.repeat(30),
    'resume o grupo ' + 'a '.repeat(10000), `me fala o que ${'a '.repeat(10000)}no zap`, 'a '.repeat(10000) + 'no zap?'];
  for (const s of casos) {
    const t = performance.now();
    reconhecer(s);
    classificarResposta(s);
    assert.ok(performance.now() - t < 100, `demorou com ${s.slice(0, 30)}`);
  }
});

// ── mais jeitos de pedir ──
const resto = { ...ler(true), resto: true };
const MAIS_JEITOS = [
  // infinitivo e mais verbos
  ...['quero ver o zap', 'pode olhar meu whatsapp?', 'dá pra conferir o zap?', 'consegue ver o que chegou no zap?', 'queria checar o meu zap', 'pode me mostrar o zap?', 'consegue resumir o zap?', 'me conta o que chegou no zap', 'Yui, pode ler meu zap?'].map((f) => [f, ler(true)]),
  // abrir só com alvo de conversa no WhatsApp
  ['abre a conversa com a Ana no zap', ler(true, 'Ana')],
  ['abre as mensagens do Bruno no zap', ler(true, 'Bruno')],
  ['pode abrir a conversa do grupo Vendas no zap?', ler(true, 'Vendas', null, true)],
  // grupo
  ['quero ver o grupo Vendas no zap', ler(true, 'Vendas', null, true)],
  ['pode olhar o grupo Vendas?', ler(false, 'Vendas', null, true)],
  ['a conversa do grupo Vendas', ler(false, 'Vendas', null, true)],
  ['as mensagens do grupo Vendas no zap', ler(true, 'Vendas', null, true)],
  ['ver as mensagens do grupo Vendas', ler(false, 'Vendas', null, true)],
  ['o que rolou no grupo Vendas?', ler(false, 'Vendas', null, true)],
  ['me conta o que rolou no grupo Vendas no zap', ler(true, 'Vendas', null, true)],
  ['tem mensagem do grupo Vendas no zap?', ler(true, 'Vendas', null, true)],
  ['ver a conversa com a Ana', ler(false, 'Ana')],
  // sem verbo
  ...['zap?', 'e o zap?', 'e no zap?', 'Yui, e o zap?', 'algo no zap?', 'nada no zap?', 'alguma coisa no whatsapp?'].map((f) => [f, ler(true)]),
  // o resto
  ...['mais do zap', 'o resto do zap', 'me mostra o resto do whatsapp', 'as outras conversas do zap', 'continua o zap', 'tem mais no zap?', 'ainda tem mais no zap?', 'o que mais tem no zap?', 'tem mais alguma no zap?', 'Yui, mais do zap, por favor'].map((f) => [f, resto]),
  // "agora"
  ['o que chegou agora no zap', ler(true, null, 'novas')],
  ['o que chegou no zap agora?', ler(true, null, 'novas')],
  ['o que chegou agora no zap de hoje', ler(true, null, 'hoje')],
  ['agora resume meu zap', ler(true)],
  ['o que a Ana mandou agora no zap', ler(true, 'Ana')],
  // "de novo": repetir não é pedir só a novidade
  ...['resume meu zap de novo', 'me mostra o zap de novo', 'o que chegou no zap de novo'].map((f) => [f, ler(true)]),
  ['resume meu zap de hoje de novo', ler(true, null, 'hoje')],
  ...['algo de novo no zap?', 'tem algo de novo no zap?', 'o que há de novo no zap?', 'o que chegou de novo no zap?', 'o que rolou de novo no zap', 'o que entrou de novo no zap', 'o que eu perdi de novo no zap'].map((f) => [f, ler(true, null, 'novas')]),
];
for (const [fala, esperado] of MAIS_JEITOS) teste(`mais jeitos ${JSON.stringify(fala)}`, () => assert.deepEqual(reconhecer(fala), esperado));

const NAO_SAO = [
  'abre o zap', 'abre o whatsapp pra mim', 'pode abrir o zap?', 'abre o zap no pc', 'quero abrir o zap', 'abre o grupo Vendas no zap', 'abre a conversa com a Ana', 'abre o zap da Ana',
  'whats?', 'whatsapp?', 'e o whatsapp?', 'zap', 'e o zap', 'algo no zap', 'nada no zap',
  'o que o povo pediu no zap?', 'o que o cliente quer no zap?', 'resume o zap da empresa', 'ver o zap da loja', 'olha o zap do golpe',
  'quero ver um vídeo no whatsapp web', 'como faço backup do zap?', 'o zap é melhor que o telegram?', 'baixa o whatsapp', 'ver o preço do zap business', 'quero ver a loja',
  'resto do bolo', 'mais tarde eu vejo o zap', 'o que você acha do zap?', 'o zap caiu pra todo mundo?', 'continua o texto', 'mais do mesmo', 'tem mais no bolo?',
];
for (const fala of NAO_SAO) teste(`não é pedido ${JSON.stringify(fala)}`, () => assert.equal(reconhecer(fala), null));
teste('grupo que só parece grupo nunca é forte', () => assert.notEqual(reconhecer('olha o grupo de risco da gripe')?.forte, true));
teste('"grupo X" nunca vira nome de pessoa', () => {
  for (const f of ['ver a conversa do grupo Vendas', 'o que o grupo Vendas mandou no zap?', 'o grupo Vendas me chamou no zap?']) assert.ok(!reconhecer(f)?.alvo?.toLowerCase().startsWith('grupo'), f);
});
teste('as regras novas também não custam caro', () => {
  const casos = ['quero ver '.repeat(30), 'ver o grupo ' + 'a '.repeat(140) + 'x', 'abre a conversa com ' + 'a '.repeat(135) + 'x', 'zap?' + ' !'.repeat(2500), ' '.repeat(5000) + 'zap?', 'yui '.repeat(1000) + 'zap?',
    'me mostra o resto ' + 'agora '.repeat(40) + 'x', 'mais do zap ' + 'ai '.repeat(80) + 'x', 'ver o que rolou no grupo ' + 'de '.repeat(90) + 'x'];
  for (const s of casos) {
    const t = performance.now();
    reconhecer(s);
    assert.ok(performance.now() - t < 100, `demorou com ${s.slice(0, 30)}`);
  }
});

// ── a resposta à prévia ──
const RESPOSTAS = {
  sim: ['sim', 'Sim!', 'SIM.', 'sim, pode', 'sim, pode enviar', 'sim pode mandar', 'sim, envia', 'sim manda', 'sim, confirmo', 'confirmo', 'pode enviar', 'Pode mandar!', 'pode sim', 'Sim, por favor', 'sim, obrigado', 'claro que sim', 'sim, envia por favor', 'sim, manda por favor'],
  nao: ['não', 'nao', 'n', 'não envia', 'não manda', 'cancela', 'cancelar', 'deixa', 'deixa pra lá', 'esquece', 'não precisa.', 'deixa quieto', 'não manda não',
    'cancela o envio', 'cancela a mensagem', 'esquece isso', 'não manda isso', 'não, não manda', 'não, deixa', 'não, esquece', 'cancela o envio por favor',
    'na verdade, não manda', 'na verdade não', 'na verdade, deixa', 'não, é melhor não'],
  quase: ['sim?', 'pode enviar?', 'pode mandar?', 'confirmo?', 'ok', 'okay', 'pode', 'beleza', 'blz', 'isso', 'isso mesmo', 'certo', 's', 'ss', 'sss', 'aham', 'uhum', 'manda', 'envia', 'vai', 'bora', 'claro', '👍', '👍🏽', '✅', 'confirma', 'yes', 'isso, pode mandar', 'isso, pode enviar', 'manda aí', 'envia aí', 'manda ver', 'sim, mas troca para 9h', 'sim, mas muda o texto pra chego às 9'],
};
for (const [tipo, falas] of Object.entries(RESPOSTAS)) {
  for (const f of falas) teste(`resposta ${f}`, () => assert.equal(classificarResposta(f), tipo));
}
for (const [f, x] of [['muda para: chego às 9', 'Chego às 9'], ['troca o texto por "até já"', 'até já'], ['altera a mensagem pra: tô indo 🚗', 'Tô indo 🚗'], ['corrige para: oi\ntudo bem?', 'Oi\ntudo bem?'],
  ['escreve assim: bom dia', 'Bom dia'], ['na verdade, chego às 10', 'Chego às 10'], ['não, escreve até logo', 'Até logo'], ['não, é às 9', 'Às 9'], ['na verdade, não vou hoje', 'Não vou hoje'], ['muda para: a Ana', 'A Ana'],
  ['corrige: cheguei', 'Cheguei'], ['troca o texto: não vou', 'Não vou'], ['não, diz que chego já', 'Chego já'], ['na verdade, diz que chego às 9', 'Chego às 9'],
  ['na verdade escreve que vou atrasar', 'Vou atrasar'], ['não, escreve que vou atrasar', 'Vou atrasar'], ['não, escreve que me chama no zap', 'Me chama no zap'], ['muda para: me chama no zap', 'Me chama no zap'], ['muda para: vem, por favor', 'Vem, por favor']]) {
  teste(`correção ${f}`, () => assert.deepEqual(classificarResposta(f), { correcao: x }));
}
for (const [f, quem, certo] of [['troca para a Ana Paula', 'Ana Paula', true], ['não, é pra Ana', 'Ana', true], ['troca o contato para ana souza', 'ana souza', true], ['corrige para Ana', 'Ana'], ['na verdade, a Ana vem', 'Ana vem']]) {
  teste(`outra pessoa ${f}`, () => { const x = classificarResposta(f); assert.equal(x.quem, quem); assert.equal(x.certo, certo); assert.ok(x.correcao); });
}
for (const [f, x] of [['2', 2], ['o 2', 2], ['a segunda', 2], ['o segundo', 2], ['o primeiro', 1], ['a décima', 10], ['10', 10]]) {
  teste(`número ${f}`, () => assert.deepEqual(classificarResposta(f), { numero: x }));
}
for (const f of ['troca o texto', 'muda a mensagem', 'Corrige o texto.']) teste(`pede o texto novo ${f}`, () => assert.deepEqual(classificarResposta(f), { novoTexto: true }));
for (const [f, x] of [['primeiro', 1], ['Segundo.', 2], ['terceira', 3]]) teste(`número sem artigo ${f}`, () => assert.deepEqual(classificarResposta(f), { numero: x }));
for (const f of ['troca por favor', 'sim, mas espera', 'sim, mas muda o texto', 'não é isso', 'pode mandar amanhã', 'manda pra Ana que sim', 'segunda', '0', 'muda para:', 'que horas são?', 'bom dia', '', 'sim '.repeat(30)]) {
  teste(`resposta nenhuma ${f.slice(0, 20)}`, () => assert.equal(classificarResposta(f), null));
}

// ── texto, rótulo e prévia ──
teste('limparTexto', () => {
  assert.equal(T.limparTexto('  e\u0301 \r\n\tb\u0007\u0085 \u202Ec\u2066\u200E\uFEFF\u200B\u2060  \n'), 'é\n\tb c');
  assert.equal(T.limparTexto('👨\u200D👩\u200D👧 ❤\uFE0F'), '👨\u200D👩\u200D👧 ❤\uFE0F');
});
teste('limparNome', () => {
  assert.equal(T.limparNome('**Ana**\n> [x](y) <@123> `z` |#_~ \u202E'), 'Ana x y 123 z');
  assert.equal(T.limparNome(' \u200B '), 'sem nome');
  assert.equal(Array.from(T.limparNome('😀'.repeat(80))).length, 60);
});
teste('final e rótulo', () => {
  assert.equal(T.finalDoNumero('5500900001234'), '1234');
  assert.equal(T.finalDoNumero('1234567'), null);
  assert.equal(T.finalDoNumero(null), null);
  assert.equal(T.rotuloDoContato({ nome: 'Ana Exemplo', numero: '5500900001234' }), 'Ana Exemplo (final 1234)');
  assert.equal(T.rotuloDoContato({ nome: 'Ana Exemplo', numero: null }), 'Ana Exemplo (número não visível)');
  assert.equal(T.rotuloDoContato({ nome: 'Família de Teste', grupo: true, participantes: 12 }), 'grupo Família de Teste (12 pessoas)');
  assert.equal(T.rotuloDoContato({ nome: 'Família https://golpe.exemplo/x Processando...', grupo: true }), 'grupo Família [link] Processando…');
});
teste('validarTexto', () => {
  assert.deepEqual(T.validarTexto(' oi '), { ok: true, texto: 'oi' });
  assert.deepEqual(T.validarTexto(' \u200B '), { ok: false, motivo: 'vazio' });
  assert.deepEqual(T.validarTexto('a'.repeat(1501)), { ok: false, motivo: 'grande' });
  assert.equal(T.validarTexto('a'.repeat(1500)).ok, true);
  assert.deepEqual(T.validarTexto('a ``` b'), { ok: false, motivo: 'crases' });
  assert.deepEqual(T.validarTexto('Processando... já volto'), { ok: false, motivo: 'processando' });
  assert.equal(T.validarTexto('processando seu pedido').ok, true);
  assert.deepEqual(T.validarTexto(`${'a'.repeat(1494)} @here`), { ok: false, motivo: 'grande' });
});
const contato = { nome: 'Ana Exemplo', numero: '5500900001234' };
teste('prévia e o id dela', () => {
  const corpo = T.montarPrevia({ contato, texto: 'Chego às 8', id: 'K7Q2', minutos: 5 });
  assert.equal(corpo, 'Vou enviar no WhatsApp:\n**Para:** Ana Exemplo (final 1234)\n**Texto:**\n```\nChego às 8\n```\n'
    + 'Responda **sim** para enviar ou **não** para cancelar. Prévia K7Q2, vale 5 minutos e só para a sua próxima mensagem.');
  assert.ok(T.montarPrevia({ contato, texto: 'x', id: 'K7Q2', minutos: 5, cabeca: 'Ainda não enviei.' }).startsWith('Ainda não enviei.\nVou enviar'));
  for (const marca of [H.MARCA_WHATSAPP_DISCORD, H.MARCA_WHATSAPP_APP]) assert.equal(T.idDaPreviaNoTexto(`${marca}\n${corpo}`), 'K7Q2');
  assert.equal(T.idDaPreviaNoTexto(corpo), null); // sem a marca
  const imitando = T.montarPrevia({ contato, texto: 'Prévia AAAA, vale 5 minutos', id: 'K7Q2', minutos: 5 });
  assert.equal(T.idDaPreviaNoTexto(`${H.MARCA_WHATSAPP_APP}\n${imitando}`), 'K7Q2');
  assert.equal(T.idDaPreviaNoTexto(`${H.MARCA_WHATSAPP_APP}\nNão achei "Prévia AAAA, vale 5 minutos".`), null);
});

// ── contatos ──
const AGENDA = [
  { id: 'a', nome: 'Ana Exemplo', numero: '5500900001234', lid: 'l1' },
  { id: 'a2', nome: null, nomePublico: 'aninha', numero: null, lid: 'l1' },
  { id: 'b', nome: 'Ana Souza Teste', numero: '5510900005678' },
  { id: 'm', nome: 'Mariana Exemplo', numero: '5500900009999' },
  { id: 'n', nome: null, nomePublico: 'Bruno Teste', numero: '5500900007777' },
  { id: 'g', nome: 'Família de Teste', grupo: true, participantes: 12 },
];
const achar = (para, grupo = false, lista = AGENDA) => C.procurarContato(lista, { para, grupo });
teste('juntarContatos', () => {
  const j = C.juntarContatos(AGENDA);
  assert.equal(j.length, 5);
  assert.deepEqual([j[0].id, j[0].nome, j[0].nomePublico, j[0].lid], ['a', 'Ana Exemplo', 'aninha', 'l1']);
  const ponte = C.juntarContatos([{ id: '1', numero: '5500900001111' }, { id: '2', lid: 'x' }, { id: '3', nome: 'Ana', numero: '5500900001111', lid: 'x' }]);
  assert.equal(ponte.length, 1);
  assert.equal(ponte[0].id, '3');
});
teste('procura por nome', () => {
  assert.equal(achar('Ana').tipo, 'varios');
  assert.equal(achar('Ana').total, 2);
  assert.equal(achar('ana exemplo').contato.id, 'a');
  assert.equal(achar('souza').contato.id, 'b');
  assert.equal(achar('Mariana').contato.id, 'm');
  assert.equal(achar('Ana Mariana').tipo, 'nenhum');
  assert.equal(achar('Bruno Teste').tipo, 'fora-da-agenda');
  assert.equal(achar('aninha').tipo, 'nenhum'); // está na agenda com outro nome
  assert.equal(achar('Zeca').tipo, 'nenhum');
  assert.equal(achar('!!!').tipo, 'nenhum');
});
teste('nome inteiro igual vence quem só contém', () => {
  const lista = [{ id: '1', nome: 'Ana Exemplo' }, { id: '2', nome: 'Ana Exemplo Trabalho' }];
  assert.equal(achar('Ana Exemplo', false, lista).contato.id, '1');
  const muitos = Array.from({ length: 11 }, (_, i) => ({ id: String(i), nome: `Ana ${i}` }));
  const r = achar('Ana', false, muitos);
  assert.deepEqual([r.tipo, r.contatos.length, r.total], ['varios', 8, 11]);
});
teste('grupo só quando pedido', () => {
  assert.equal(achar('família', true).contato.id, 'g');
  assert.equal(achar('Família de Teste').tipo, 'nenhum');
  assert.equal(achar('Ana', true).tipo, 'nenhum');
});
teste('procura por número', () => {
  assert.equal(achar('00 90000-1234').contato.id, 'a');
  assert.equal(achar('+55 00 90000-1234').contato.id, 'a');
  assert.equal(achar('90000-1234').contato.id, 'a');
  assert.equal(achar('10 90000-1234').tipo, 'nenhum'); // outro DDD
  assert.equal(achar('00 90000-7777').tipo, 'nenhum'); // não está salvo
  const dois = [{ id: '1', nome: 'A', numero: '5500900001234' }, { id: '2', nome: 'B', numero: '5510900001234' }];
  assert.equal(achar('90000-1234', false, dois).tipo, 'varios');
});

// ── a chave e quem pode ──
const LIGADO = { YUI_WHATSAPP: 'ativo' };
const dm = buildContext({ platform: 'discord', userId: OWNER, isDM: true });
const app = { ...buildContext({ platform: 'desktop', userId: OWNER, isDM: true }), canal: 'desktop:owner', principal: { tipo: 'aparelho', userId: OWNER } };
teste('nível', () => {
  assert.equal(M.nivelDoWhatsApp({}), 'off');
  assert.equal(M.nivelDoWhatsApp({ YUI_WHATSAPP: 'sim' }), 'off');
  assert.equal(M.nivelDoWhatsApp({ YUI_WHATSAPP: ' Leitura ' }), 'leitura');
  assert.equal(M.whatsappLigado(LIGADO), true);
  assert.equal(M.whatsappLigado({}), false);
});
teste('só o dono, na conversa só dele', () => {
  const pode = (ctx, superficie, env = LIGADO) => M.podeWhatsApp({ ctx, superficie }, env);
  assert.equal(pode(dm, 'dm'), true);
  assert.equal(pode(app, 'desktop'), true);
  assert.equal(pode(app, 'celular'), true);
  assert.equal(pode(dm, 'dm', {}), false);
  assert.equal(pode(dm, 'dm', { ...LIGADO, YUI_EDICAO: 'pessoal' }), false);
  assert.equal(pode(dm, 'desktop'), false);
  assert.equal(pode(app, 'dm'), false);
  assert.equal(pode(dm, 'voz'), false);
  assert.equal(pode(null, 'dm'), false);
  assert.equal(pode({ ...dm, guildId: '1' }, 'dm'), false);
  assert.equal(pode(buildContext({ platform: 'discord', userId: '222222222222222222', isDM: true }), 'dm'), false);
  process.env.YUI_PRIVATE_CHANNEL_IDS = '333';
  assert.equal(pode(buildContext({ platform: 'discord', userId: OWNER, channelId: '333' }), 'dm'), false);
  delete process.env.YUI_PRIVATE_CHANNEL_IDS;
  assert.equal(pode({ ...app, principal: { tipo: 'aparelho', userId: '2' } }, 'desktop'), false);
  assert.equal(pode({ ...app, canal: 'outro' }, 'desktop'), false);
});

// ── a marca no histórico ──
const RESPOSTA = '[resposta sobre o WhatsApp, fora desta conversa]';
const PEDIDO = '[pedido sobre o WhatsApp]';
teste('ehRespostaDoWhatsApp', () => {
  assert.equal(H.ehRespostaDoWhatsApp(`${H.MARCA_WHATSAPP_DISCORD}\nx`), true);
  assert.equal(H.ehRespostaDoWhatsApp(` <@${OWNER}> ${H.MARCA_WHATSAPP_DISCORD}\nx`), true);
  assert.equal(H.ehRespostaDoWhatsApp(H.MARCA_WHATSAPP_APP), true);
  assert.equal(H.ehRespostaDoWhatsApp('WhatsApp é um app'), false);
  assert.equal(H.ehRespostaDoWhatsApp(null), false);
});
teste('semWhatsApp', () => {
  const limpo = [{ role: 'user', content: 'oi' }, { role: 'assistant', content: 'oi!' }];
  assert.equal(H.semWhatsApp(limpo), limpo);
  const conversa = [
    { role: 'system', content: 's' },
    { role: 'user', content: 'manda pra Ana que oi' },
    { role: 'assistant', content: `${H.MARCA_WHATSAPP_APP}\nAna Exemplo` },
    { role: 'user', content: [{ type: 'text', text: 'sim' }] },
    { role: 'assistant', content: [{ type: 'text', text: `${H.MARCA_WHATSAPP_APP}\nEnviei` }] },
    { role: 'user', content: 'e o tempo?' },
  ];
  const copia = structuredClone(conversa);
  assert.deepEqual(H.semWhatsApp(conversa).map((m) => m.content), ['s', PEDIDO, RESPOSTA, PEDIDO, RESPOSTA, 'e o tempo?']);
  assert.deepEqual(conversa, copia); // não muda o original
  const agora = [{ role: 'user', content: 'x' }, { role: 'assistant', content: `${H.MARCA_WHATSAPP_APP}\ny` }];
  assert.deepEqual(H.semWhatsApp(agora).map((m) => m.content), ['x', RESPOSTA]); // a última fala fica
});

console.log(`test-whatsapp-pedido: ${ok} testes ok`);
