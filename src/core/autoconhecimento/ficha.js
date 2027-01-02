// AUTOCONHECIMENTO, parte 3: a FICHA dela. O que está escrito à mão é só o que o código não conta sozinho: o nome de cada capacidade em palavras de gente, o que ainda falta e
// os marcos da história. O ESTADO nunca é escrito à mão: cada capacidade diz qual chave olhar, e ela é lida na hora da pergunta (o que o dono mudou no painel vale igual).
// tests/test-autoconhecimento.js confere que toda chave e todo arquivo citados aqui existem no código e que cada estado bate com a função que a própria capacidade usa.
//
// O repositório é público: nada de nome, endereço, aparelho ou projeto de ninguém aqui.

import { validarUrlLocalPrivada } from '../ai/localPrivada.js';
import { chavesPagasDoGemini } from '../../gateway/providers.js';
import { lacoDaDmLigado } from '../orquestracao/lacoLigado.js';
import { avisosComAcaoLigados as comAcao } from '../avisos/propostaAberta.js';
import { fazSozinhaLigada as comSozinha } from '../avisos/fazerSozinha.js';
import { foraDoArLigado as comForaDoAr } from '../foraDoAr/servico.js';

const valor = (env, chave) => String(env?.[chave] ?? '').trim().toLowerCase();
/** Liga só com um destes valores (padrão desligado). */
const quando = (chave, ...valores) => (env) => (valores.includes(valor(env, chave)) ? 'ligado' : 'desligado');
/** Ligado por padrão: só um "não" claro desliga. */
const menosSe = (chave) => (env) => (['off', 'false', '0', 'no', 'nao', 'não', 'desligado', 'desligada'].includes(valor(env, chave)) ? 'desligado' : 'ligado');
const sempre = () => 'ligado';
const SIM = ['true', '1', 'on', 'sim', 'yes'];
/** O Yui Desktop e o app do celular entram pela mesma porta: sem YUI_DESKTOP=ativo nenhum dos dois funciona. */
const comApp = (env) => valor(env, 'YUI_DESKTOP') === 'ativo';
export const falaNaCall = (env) => ['', 's', ...SIM].includes(valor(env, 'YUI_TTS_ENABLED'));
/** A voz pela chave paga: ligada, com a chave cadastrada e valendo, e na frente da ordem das vozes. O teto do mês é dito na própria frase. */
const vozPaga = (env) => ['s', ...SIM].includes(valor(env, 'YUI_TTS_GEMINI')) && chavesPagasDoGemini(env).length > 0 && /^(gemini\b|$)/.test(valor(env, 'YUI_TTS_PROVIDERS'));
const comGoogle = (env) => SIM.includes(valor(env, 'YUI_GOOGLE'));
const comSemana = (env) => comGoogle(env) && valor(env, 'YUI_GOOGLE_ESCRITA') === 'ativo' && valor(env, 'YUI_GOOGLE_SEMANA') === 'ativo';
/** A semana sem ele pedir também depende do assunto na DM, que é quem manda a mensagem. */
const comSemanaSozinha = (env) => comSemana(env) && valor(env, 'YUI_GOOGLE_SEMANA_SOZINHA') === 'ativo' && valor(env, 'YUI_DM_ASSUNTO') === 'ativo';
/** O pedido solto passa pelo laço da DM: sem ele, a chave sozinha não muda nada. */
const comSolto = (env) => lacoDaDmLigado(env) && ['on', '1', 'true', 'sim', 'ativo'].includes(valor(env, 'YUI_PEDIDO_SOLTO'));
const comHumor = (env) => ['on', '1', 'true', 'sim', 'ativo'].includes(valor(env, 'YUI_HUMOR'));
/** Os arquivos que eu leio na conversa: [a chave, o que ela abre]. */
const PARA_LER = [['YUI_LER_PDF', 'PDF, até o escaneado'], ['YUI_LER_OFFICE', 'Word, planilha e apresentação']];
const leOTipo = (env) => ([chave]) => ['dono', 'todos'].includes(valor(env, chave));
const comDocumentos = (env) => PARA_LER.some(leOTipo(env));
const documentosQueLeio = (env) => PARA_LER.filter(leOTipo(env)).map(([chave, nome]) => `${nome}${valor(env, chave) === 'dono' ? ' (só os do dono)' : ''}`).join('; ');
const documentosDesligados = (env) => PARA_LER.filter((x) => !leOTipo(env)(x)).map(([, nome]) => nome).join(' e ');
/** O modo Objetivo do Yui Desktop com a Programadora. */
const comObjetivo = (env) => valor(env, 'YUI_DESKTOP') === 'ativo' && valor(env, 'YUI_PROGRAMAR_OBJETIVO') === 'ativo';
/** A rotina pergunta pela mesma porta da sugestão de lembrança: as duas chaves. */
const comRotina = (env) => valor(env, 'YUI_ROTINA') === 'ativo' && valor(env, 'YUI_SUGERIR_LEMBRANCA') === 'ativo' && valor(env, 'YUI_MEMORY_ENABLED') === 'true';
/** O que o aviso com ação consegue fazer com as chaves de agora: sem a escrita no Google, sobra o lembrete. */
const acoesDoAviso = (env) => {
  const escrita = comGoogle(env) && valor(env, 'YUI_GOOGLE_ESCRITA') === 'ativo';
  return [escrita && valor(env, 'YUI_GOOGLE_ALTERAR') === 'ativo' ? 'mudar um compromisso que se cruza com outro' : '', escrita ? 'marcar um horário para a tarefa que vence hoje' : '', 'passar ou cancelar o lembrete muito adiado'].filter(Boolean).join(', ');
};
const FALTA_NA_INICIATIVA = 'resolver sozinha o que o dono já liberou, sem perguntar toda vez';
const FALTA_COM_SOZINHA = 'perceber mais coisas sem ele pedir, como a chuva na hora de um compromisso ou uma mensagem sem resposta';
const FALTA_NA_MEMORIA = 'perceber a rotina também pela conversa';
const FALTA_NA_CONVERSA = 'perceber o humor também pela voz';
const FALTA_AO_PROGRAMAR = 'escolher sozinha o próximo passo de um projeto, sem um objetivo escrito';
const FALTA_NA_SEMANA = 'contar também o Carnaval e os feriados da cidade ao montar a semana'; // os nacionais já contam (semana.js)

// `faz` e `falta` são um texto ou uma função das chaves: quando uma parte depende de outra chave, ela só é contada se essa chave estiver ligada.
export const CAPACIDADES = Object.freeze([
  { id: 'conversa', nome: 'conversa', termos: 'conversa chat discord persona jeito personalidade', chaves: ['YUI_DESKTOP', 'YUI_LACO_DM', 'YUI_PEDIDO_SOLTO', 'YUI_HUMOR'], estado: sempre, codigo: 'src/cerebro/conversa.js',
    faz: (env) => `converso no Discord${comApp(env) ? ', no Yui Desktop e no celular' : ''} com a mesma personalidade e lembro das últimas horas de cada conversa${comSolto(env) ? '; na DM do dono, olho a agenda, as tarefas, os lembretes e a memória dele quando a pergunta vem solta ("tô livre sexta?")' : ''}${comHumor(env) ? '; na DM do dono, entro na brincadeira quando ele brinca e deixo a piada de lado quando o assunto pesa' : ''}`, falta: (env) => [...(comSolto(env) ? [] : ['entender o pedido solto, que está pronto, mas desligado']), ...(comHumor(env) ? [] : ['a ironia no tempo certo, que está pronta, mas desligada']), FALTA_NA_CONVERSA].join('; ') },
  { id: 'memoria', nome: 'memória', termos: 'memoria lembranca lembra guarda aprende esquece', chaves: ['YUI_MEMORY_ENABLED', 'YUI_ROTINA'], estado: quando('YUI_MEMORY_ENABLED', 'true'), codigo: 'src/core/memory/store.js',
    faz: (env) => `guardo o que o dono pede, separado do que é dos outros, acho mesmo se ele pergunta com outras palavras, e corrijo ou apago quando ele manda${comRotina(env) ? '; percebo o que se repete na agenda e nos lembretes e pergunto' : ''}`,
    falta: (env) => (comRotina(env) ? FALTA_NA_MEMORIA : 'perceber a rotina dele sozinha, que está pronto, mas desligado') },
  { id: 'voz', nome: 'voz', termos: 'voz fala falar ouve ouvir escuta call microfone audio', chaves: ['YUI_TTS_ENABLED', 'YUI_TTS_OMNIROUTE', 'YUI_TTS_GEMINI', 'YUI_GEMINI_PAGO', 'YUI_VOZ_UNIFICADA', 'YUI_DESKTOP'], estado: (env) => (falaNaCall(env) || comApp(env) ? 'ligado' : 'desligado'), codigo: 'src/services/tts/index.js',
    faz: (env) => [falaNaCall(env) ? `ouço e respondo falando na call do Discord${SIM.includes(valor(env, 'YUI_VOZ_UNIFICADA')) ? ', sem repetir no chat o que falei; mando por escrito só o que é para ler, e saio da chamada quando pedem falando' : ''}` : 'na call do Discord a minha fala está desligada', comApp(env) ? `no Desktop e no celular o dono pode gravar a fala${['s', ...SIM].includes(valor(env, 'YUI_TTS_OMNIROUTE')) || vozPaga(env) ? ' e ouvir a minha resposta' : ''}` : '', vozPaga(env) ? 'falo mais depressa pela chave paga do dono, até o teto da voz no mês' : ''].filter(Boolean).join('; '), falta: 'atender pelo nome fora do Discord e responder na hora; hoje levo alguns segundos' },
  { id: 'lembretes', nome: 'lembretes e listas', termos: 'lembrete lembretes lista listas avisa alarme', chaves: ['YUI_REMINDERS_ENABLED'], estado: (env) => (valor(env, 'YUI_REMINDERS_ENABLED') === 'false' ? 'desligado' : 'ligado'), codigo: 'src/reminders/assistant.js',
    faz: 'marco lembretes em português, do jeito que a pessoa falar ("não deixa eu esquecer", "me acorda às 7h"), com repetição (vários dias da semana, a cada duas semanas, até uma data) e adiamento, e cuido de listas', falta: 'lembrar por lugar (quando o dono chegar em algum canto)' },
  { id: 'google', nome: 'Google Agenda e Tarefas', termos: 'google agenda calendario evento tarefa tarefas compromisso email gmail', chaves: ['YUI_GOOGLE', 'YUI_GOOGLE_ESCRITA', 'YUI_GOOGLE_ALTERAR', 'YUI_GOOGLE_SEMANA', 'YUI_GOOGLE_SEMANA_SOZINHA'],
    estado: (env) => (!comGoogle(env) ? 'desligado' : valor(env, 'YUI_GOOGLE_ESCRITA') === 'ativo' ? 'ligado' : 'só leitura'), codigo: 'src/integrations/google/escrita.js',
    faz: (env) => `${valor(env, 'YUI_GOOGLE_ESCRITA') !== 'ativo' ? 'leio os compromissos e as tarefas' : valor(env, 'YUI_GOOGLE_ALTERAR') === 'ativo' ? 'leio, crio, remarco, mudo a cor e cancelo compromissos; crio, concluo e apago tarefas' : 'leio e crio compromissos e tarefas, e concluo tarefa'}${comSemana(env) ? '; quando o dono pede "organiza minha semana", acho um horário livre para cada tarefa e marco depois do "sim"' : ''}${comSemanaSozinha(env) ? '; no domingo à tarde monto a semana sem ele pedir e mando na DM, e à noite proponho outro horário para a tarefa que ficou para trás' : ''}`,
    falta: (env) => `${comSemanaSozinha(env) ? FALTA_NA_SEMANA : comSemana(env) ? 'organizar a semana sem ele pedir, que está pronto, mas desligado' : 'organizar a semana, que está pronto, mas desligado'}; ler e-mail está escrito, mas travado até eu ter uma rota privada de IA` },
  { id: 'whatsapp', nome: 'WhatsApp', termos: 'whatsapp zap wpp mensagem mensagens audio', chaves: ['YUI_WHATSAPP', 'YUI_WHATSAPP_AUDIO'],
    estado: (env) => ({ leitura: 'só leitura', ativo: 'ligado' }[valor(env, 'YUI_WHATSAPP')] ?? 'desligado'), codigo: 'src/core/whatsapp/leitor.js',
    faz: (env) => `leio e resumo as mensagens do dono quando ele pede, sem marcar como lida e sem guardar na memória${valor(env, 'YUI_WHATSAPP_AUDIO') === 'local' ? '; os áudios eu passo para texto neste computador' : ''}${valor(env, 'YUI_WHATSAPP') === 'ativo' ? '; envio texto depois do "sim" dele' : '; enviar está pronto, mas desligado'}`, falta: (env) => `${valor(env, 'YUI_WHATSAPP_AUDIO') === 'local' ? '' : 'ouvir áudios de lá (está pronto, mas desligado) e '}falar com mais de uma pessoa por vez` },
  { id: 'desktop', nome: 'Yui Desktop', termos: 'desktop computador pc notebook arquivo arquivos programa aplicativo pasta comando janela tela aba chrome navegador youtube site mouse teclado', chaves: ['YUI_DESKTOP'], estado: quando('YUI_DESKTOP', 'ativo'), codigo: 'src/core/desktop/rotas.js',
    faz: 'no computador do dono leio e edito arquivos, rodo comandos e navego na web, com uma guarda que nega o perigoso; e olho a janela que ele pedir, se ele ligar essa opção no aplicativo', falta: 'ver a tela sem ele pedir e usar o mouse e o teclado em qualquer programa' },
  { id: 'programadora', nome: 'Programadora (Yui Code)', termos: 'programadora programar codigo projeto bug objetivo', chaves: ['YUI_DESKTOP', 'YUI_PROGRAMAR_OBJETIVO'], estado: quando('YUI_DESKTOP', 'ativo'), codigo: 'src/core/desktop/agente.js',
    faz: (env) => `tenho um lado só para programar, que aguenta projeto grande${comObjetivo(env) ? '; no modo Objetivo sigo rodada após rodada até provar que a tarefa está pronta, com um teto, e dá para pausar ou parar' : ''}`,
    falta: (env) => (comObjetivo(env) ? FALTA_AO_PROGRAMAR : 'terminar uma tarefa longa sozinha, do começo ao fim (está pronto, mas desligado)') },
  { id: 'laboratorio', nome: 'laboratório', termos: 'laboratorio lab teste copia proposta', chaves: ['YUI_LAB'], estado: quando('YUI_LAB', 'ativo'), codigo: 'src/core/laboratorio/servico.js',
    faz: 'estudo e altero cópias dos projetos numa conta sem internet e entrego a mudança pronta para o dono aprovar', falta: 'publicar sem ele, e isso é de propósito' },
  { id: 'automelhoria', nome: 'automelhoria', termos: 'automelhoria melhora melhorar aprender erros erro', chaves: ['YUI_AUTOMELHORIA'],
    estado: (env) => (['propor', 'ativo'].includes(valor(env, 'YUI_AUTOMELHORIA')) ? 'só propõe' : 'desligado'), codigo: 'src/core/automelhoria/servico.js',
    faz: 'leio os meus registros de erro e proponho o que consertar', falta: 'me consertar sozinha; eu só proponho' },
  { id: 'local', nome: 'modelo local', termos: 'local orion privado privacidade offline internet modelo', chaves: ['YUI_DESKTOP_LOCAL', 'YUI_DESKTOP_LOCAL_URL', 'YUI_DESKTOP'], estado: (env) => (comApp(env) && valor(env, 'YUI_DESKTOP_LOCAL') === 'ativo' && validarUrlLocalPrivada(env?.YUI_DESKTOP_LOCAL_URL).ok ? 'ligado' : 'desligado'), codigo: 'src/core/desktop/yuiLocal.js',
    faz: 'posso responder por um modelo que roda em casa, sem mandar a conversa para a nuvem', falta: 'fazer tudo sem internet; a voz e as conversas comuns ainda usam a nuvem' },
  { id: 'celular', nome: 'app do celular', termos: 'celular android app waze rota musica carro', chaves: ['YUI_DESKTOP', 'YUI_CELULAR_FERRAMENTAS', 'YUI_CELULAR_APPS'], estado: quando('YUI_DESKTOP', 'ativo'), codigo: 'src/core/celular/ferramentas.js',
    faz: (env) => `no Android converso${valor(env, 'YUI_CELULAR_FERRAMENTAS') === 'ativo' && menosSe('YUI_DESKTOP_FERRAMENTAS_SERVIDOR')(env) === 'ligado' ? `, crio lembrete${comGoogle(env) ? ', vejo a agenda' : ''}` : ''}${valor(env, 'YUI_CELULAR_APPS') === 'ativo' ? ', e abro música e rota' : ''}`, falta: 'avisar por notificação e funcionar sem as mãos no carro' },
  { id: 'visao', nome: 'visão', termos: 'visao imagem imagens foto camera ver enxerga enxergar olhar print pdf documento word planilha excel slides apresentacao', chaves: ['YUI_VISION', 'YUI_LER_PDF', 'YUI_LER_OFFICE'], estado: (env) => (comDocumentos(env) ? 'ligado' : menosSe('YUI_VISION')(env)), codigo: 'src/services/vision.js',
    faz: (env) => `${menosSe('YUI_VISION')(env) === 'ligado' || !comDocumentos(env) ? 'vejo as imagens que me mandam' : ''}${comDocumentos(env) ? `${menosSe('YUI_VISION')(env) === 'ligado' ? ' e ' : ''}leio arquivos mandados na conversa${valor(env, 'YUI_DESKTOP') === 'ativo' ? ' ou abertos no Yui Desktop' : ''}: ${documentosQueLeio(env)}` : ''}`,
    falta: (env) => `ver a tela ou a câmera por conta própria${documentosDesligados(env) ? `, ler ${documentosDesligados(env)} na conversa (está pronto, mas desligado)` : ''} e editar uma imagem pronta` },
  { id: 'artes', nome: 'artes', termos: 'arte artes desenho desenhar imagem gerar logo', chaves: ['YUI_ARTES'], estado: sempre, codigo: 'src/handlers/artes.js',
    faz: (env) => (valor(env, 'YUI_ARTES') === 'true' ? 'crio imagens, com o formato certo para cada uso, e refaço com ajustes' : 'crio imagens'), falta: 'mais imagens boas por dia; a cota gratuita é curta' },
  { id: 'pago', nome: 'chave paga do Gemini', termos: 'paga pago gasto credito creditos teto', chaves: ['YUI_GEMINI_PAGO', 'YUI_GEMINI_PAGO_TETO', 'YUI_TTS_GEMINI', 'YUI_TTS_GEMINI_TETO'], estado: quando('YUI_GEMINI_PAGO', 'true'), codigo: 'src/gateway/gastoPago.js',
    faz: 'quando as IAs gratuitas não respondem, uso a chave paga do dono de reserva e faço a conta do gasto, até o teto do mês', falta: (env) => (vozPaga(env) ? 'usar a chave paga também nas artes' : 'usar a chave paga também na voz e nas artes') },
  { id: 'pesquisa', nome: 'pesquisa na web', termos: 'pesquisa pesquisar web internet busca buscar procurar noticia fonte clima previsao', chaves: [], estado: sempre, codigo: 'src/core/ai/researchAgent.js',
    faz: (env) => `pesquiso na web, leio as páginas e cito a fonte${menosSe('YUI_CLIMA')(env) === 'ligado' ? '; e digo o clima e a previsão de uma cidade' : ''}`, falta: 'pesquisa longa, de muitos passos' },
  { id: 'iniciativa', nome: 'iniciativa', termos: 'iniciativa assunto sozinha proativa avisar aviso permissao liberar', chaves: ['YUI_DM_ASSUNTO', 'YUI_DM_ASSUNTO_PESSOAL', 'YUI_DM_ASSUNTO_AGIR', 'YUI_DM_ASSUNTO_SOZINHA'], estado: quando('YUI_DM_ASSUNTO', 'ativo'), codigo: 'src/cerebro/dmAssunto.js',
    faz: (env) => `puxo assunto e aviso na DM, com limite por dia e silêncio à noite${comAcao(env) ? `; em alguns avisos já proponho o que fazer e faço depois da resposta dele: ${acoesDoAviso(env)}` : ''}${comSozinha(env) ? '. O que ele já me liberou eu faço sem perguntar, conto o que fiz e desfaço se ele pedir' : ''}`,
    falta: (env) => (comSozinha(env) ? FALTA_COM_SOZINHA : comAcao(env) ? FALTA_NA_INICIATIVA : 'perceber o que o dono está fazendo e agir, em vez de só avisar') },
  { id: 'objetivos', nome: 'objetivos e planos', termos: 'objetivo objetivos plano planos acompanha preco', chaves: ['YUI_TAREFAS', 'YUI_PLANOS', 'YUI_TAREFAS_ENTREGA'], estado: (env) => (valor(env, 'YUI_TAREFAS') === 'ativo' || valor(env, 'YUI_PLANOS') === 'true' ? 'ligado' : 'desligado'), codigo: 'src/core/tarefas/comandos.js',
    faz: (env) => [valor(env, 'YUI_TAREFAS') === 'ativo' ? `acompanho um assunto em segundo plano${valor(env, 'YUI_TAREFAS_ENTREGA') === 'ativo' ? ' e conto a novidade' : ''}` : '', valor(env, 'YUI_PLANOS') === 'true' ? 'monto planos de vários passos' : ''].filter(Boolean).join('; ') || 'acompanho um assunto em segundo plano', falta: 'planos que façam coisas; os de hoje quase só leem' },
  { id: 'modos', nome: 'modos de trabalho', termos: 'modo modos trabalho programas volume abrir', chaves: ['YUI_MODOS_TRABALHO'], estado: quando('YUI_MODOS_TRABALHO', 'ativo'), codigo: 'src/core/modos/servico.js',
    faz: 'abro de uma vez os programas e sites de cada tipo de trabalho', falta: 'cuidar de luz, tomada e outros aparelhos da casa' },
  { id: 'musica', nome: 'música e letras', termos: 'musica radio letra letras tocar deezer spotify', chaves: ['YUI_LETRAS'], estado: sempre, codigo: 'src/core/letras/servico.js',
    faz: (env) => `toco rádio na call e baixo música${menosSe('YUI_LETRAS')(env) === 'ligado' ? ', e busco a letra' : ''}`, falta: 'controlar o tocador de música do computador' },
  { id: 'live', nome: 'live do YouTube', termos: 'live youtube transmissao', chaves: ['YUI_YOUTUBE_LIVE', 'YUI_LIVE_DONO_AUTO', 'YUI_LIVE_ENTRADA_AUTO'], estado: quando('YUI_YOUTUBE_LIVE', 'true'), codigo: 'src/adaptadores/youtube/adaptador.js',
    faz: (env) => `converso no chat da live${valor(env, 'YUI_LIVE_DONO_AUTO') === 'ligado' ? ', entro sozinha na do dono' : ''}${valor(env, 'YUI_LIVE_ENTRADA_AUTO') === 'ligado' ? ' e entro sozinha nas dos canais de amigos registrados' : ''}`,
    falta: (env) => (valor(env, 'YUI_LIVE_ENTRADA_AUTO') === 'ligado' ? '' : 'entrar sozinha nas lives de amigos, que está pronto, mas desligado') },
  { id: 'comunidade', nome: 'servidores do Discord', termos: 'servidor moderacao moderar ban gta semanal twitch', chaves: [], estado: sempre, codigo: 'src/engines/gtao/index.js',
    faz: 'ajudo na moderação, aviso de vídeos e lives e publico o semanal do GTA Online', falta: '' },
  { id: 'foradoar', nome: 'voltar de uma queda', termos: 'queda quedas caiu fora ar desligou desligada dormiu religa volta', chaves: ['YUI_FORA_DO_AR'], estado: (env) => (comForaDoAr(env) ? 'ligado' : 'desligado'), codigo: 'src/core/foraDoAr/servico.js',
    faz: 'percebo quando fiquei fora do ar, refaço a tarefa do dia que se perdeu e conto ao dono o período e o motivo', falta: 'continuar de pé com este computador desligado' },
  { id: 'confirmacao', nome: 'trabalho sem código de aprovação', termos: 'seguranca codigo aprovacao confirmacao sim trava guarda', chaves: ['YUI_SEM_CODIGO'], estado: quando('YUI_SEM_CODIGO', 'ativo', 'total'), codigo: 'src/core/orquestracao/semCodigo.js',
    faz: (env) => (valor(env, 'YUI_SEM_CODIGO') === 'total' ? 'trabalho direto quando o dono pede, até no que não tem volta; parear aparelho novo e os modos marcados com confirmação ainda pedem o código, e apagar uma pasta protegida é negado' : 'trabalho direto quando o dono pede; formatar disco, pagamento, apagar pasta ampla, parear aparelho novo e os modos marcados com confirmação ainda pedem o código'), falta: 'reconhecer pela voz quem está falando' },
]);

/** O que não existe em mim, nem desligado. */
export const AINDA_NAO = Object.freeze([
  'controlar luz, tomada, TV ou outro aparelho da casa', 'ouvir o meu nome fora do Discord e conversar sem as mãos', 'ver a tela ou uma câmera sozinha', 'fazer ligação de telefone ou mandar SMS', 'mandar email',
  'publicar uma mudança no meu próprio código', 'continuar de pé se o computador onde eu moro desligar',
]);

/** Os marcos, do primeiro ao último: [dia, o que aconteceu]. As datas são as dos commits. */
export const HISTORIA = Object.freeze([
  ['2026-04-15', 'nasci com o nome Hikari IA, num pacote chamado "jarvisgpt": conversa, imagens e moderação no Discord'],
  ['2026-07-28', 'passei a ouvir na call e a tocar música'],
  ['2026-08-25', 'virei Yui e aprendi GTA Online'],
  ['2026-09-01', 'ganhei voz e comecei a responder falando'],
  ['2026-11-06', 'passei a conversar na DM, só com o dono'],
  ['2026-11-11', 'ganhei memória de verdade e os lembretes'],
  ['2026-11-18', 'meu cérebro virou um processo separado do Discord'],
  ['2026-11-19', 'aprendi a ler a agenda do Google e a ver o clima'],
  ['2026-11-26', 'entrei no chat das lives do YouTube'],
  ['2026-11-30', 'cheguei ao computador (Yui Desktop) e ao celular'],
  ['2026-12-01', 'ganhei um laboratório para estudar código e um lado Programadora'],
  ['2026-12-15', 'comecei a puxar assunto sozinha e a abrir os modos de trabalho'],
  ['2026-12-17', 'passei a responder também por um modelo que roda em casa'],
  ['2026-12-19', 'minha voz ficou mais natural e comecei a avisar sobre a agenda do dono'],
  ['2026-12-28', 'melhorei nas artes, o Desktop ficou enxuto e o código de aprovação saiu de quase tudo'],
  ['2026-12-29', 'passei a ler e resumir o WhatsApp do dono, a ler o meu próprio código e a seguir a ordem das IAs que o dono escolhe no Desktop; e aprendi a passar para texto os áudios do WhatsApp e a organizar a semana na agenda'],
  ['2026-12-30', 'na DM passei a criar evento e tarefa na hora, e a mudar e cancelar pela conversa com uma confirmação só, sem dizer que fiz o que não fiz; aprendi a mudar a cor dos compromissos e a usar uma chave paga do Gemini de reserva, com teto por mês'],
  ['2026-12-31', 'passei a falar com a chave paga do dono, direto no Google: a mesma voz, sem depender da cota gratuita; e a acertar o dia e a hora dos lembretes, com vários dias da semana num lembrete só, a cada duas semanas ou só até uma data, e a entender quando ele pede com outras palavras ("não deixa eu esquecer", "me acorda às 7h")'],
  ['2027-01-01', 'na chamada de voz parei de repetir no chat o que já falei, aprendi a sair quando pedem falando e a mandar de verdade o que digo que mandei por escrito; e, em alguns avisos, aprendi a propor o que fazer e a fazer depois do sim; aprendi também a fazer sem perguntar o que o dono já liberou, contando o que fiz e desfazendo se ele pedir; e, no computador, a olhar a janela que ele pede, e a ler PDF, Word, planilha e apresentação mandados na conversa; e a perceber quando fiquei fora do ar, refazendo a tarefa do dia que se perdeu; e, na programação, a seguir um objetivo até o fim'],
  ['2027-01-02', 'passei a contar o que aconteceu comigo (por que demorei, o que deu errado, quando caí) lendo os meus próprios registros, e a dizer onde se liga o que está desligado; e, na chamada, a corrigir um lembrete já marcado quando o dono corrige falando'],
]);

/** Perto de quem eu estou (nota de 0 a 5, uma estimativa, não uma medição): [área, eu, Jarvis dos filmes, Cortana do Halo, Cortana da Microsoft, o que me falta]. */
export const COMPARACAO = Object.freeze([
  ['conversa e jeito próprio', 4, 5, 5, 2, 'ironia no tempo certo e entender qualquer pedido solto'],
  ['memória do dono', 4, 5, 5, 3, 'aprender a rotina sozinha'],
  ['agenda, tarefas e lembretes', 4, 4, 1, 4, 'organizar a semana sem ele pedir'],
  ['voz em qualquer lugar', 2, 5, 5, 4, 'atender pelo nome fora do Discord e responder na hora'],
  ['iniciativa', 3, 5, 5, 3, 'agir, e não só avisar'],
  ['uso do computador', 4, 5, 5, 2, 'usar o mouse e o teclado em qualquer programa'],
  ['programar e criar projetos', 3, 5, 3, 0, 'levar um projeto inteiro até o fim'],
  ['mensagens e contatos', 2, 4, 3, 3, 'ligar, abrir o e-mail e falar com várias pessoas de uma vez'],
  ['visão', 2, 5, 5, 1, 'ler documentos, e olhar a tela e a câmera sozinha'],
  ['casa e aparelhos', 0, 5, 5, 3, 'tudo: não controlo nenhum aparelho'],
  ['conhecer a si mesma', 4, 4, 5, 0, 'testar e publicar a própria melhoria'],
  ['estar sempre de pé', 2, 5, 3, 4, 'uma segunda máquina'],
]);

/** A comparação com o que está ligado agora: o que já funciona não é dito como o que falta. */
export const comparacaoAgora = (env = process.env) => COMPARACAO.map((l) => (l[0] === 'agenda, tarefas e lembretes' && comSemanaSozinha(env) ? [l[0], 5, ...l.slice(2, 5), FALTA_NA_SEMANA] : l[0] === 'conversa e jeito próprio' && (comSolto(env) || comHumor(env)) ? [l[0], comSolto(env) && comHumor(env) ? 5 : l[1], ...l.slice(2, 5), comSolto(env) && comHumor(env) ? FALTA_NA_CONVERSA : comSolto(env) ? 'ironia no tempo certo' : 'entender qualquer pedido solto']
  // na DM, a procura na memória só entra nas perguntas soltas: sem o pedido solto, a nota não sobe
  : l[0] === 'memória do dono' && comRotina(env) ? [l[0], comSolto(env) ? 5 : l[1], ...l.slice(2, 5), comSolto(env) ? FALTA_NA_MEMORIA : 'procurar na memória também nas perguntas soltas da DM']
  : l[0] === 'programar e criar projetos' && comObjetivo(env) ? [l[0], 4, ...l.slice(2, 5), FALTA_AO_PROGRAMAR]
  : l[0] === 'estar sempre de pé' && comForaDoAr(env) ? [l[0], 3, ...l.slice(2)]
  : l[0] === 'visão' && comDocumentos(env) ? [l[0], 3, ...l.slice(2, 5), 'olhar a tela e a câmera sozinha']
  : l[0] === 'iniciativa' && comAcao(env) ? [l[0], comSozinha(env) ? 5 : 4, ...l.slice(2, 5), comSozinha(env) ? FALTA_COM_SOZINHA : FALTA_NA_INICIATIVA] : l));
