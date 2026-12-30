// O COFRE DE CONFIGURAÇÃO DO PAINEL (25/11/2026): chaves de API e ajustes da Yui que o dono muda pelo painel web em vez de editar o .env.
//
// Onde fica: `secrets/painel-config.json` (fora do Git, permissão restrita; troque com YUI_PAINEL_CONFIG_FILE). Como entra no sistema: `aplicarPainelConfig()` coloca os valores salvos em
// process.env NO COMEÇO de cada processo (antes de a configuração ser lida), e o valor do painel VENCE o do .env; remover do painel devolve o valor do .env (ou o padrão). O .env nunca é reescrito.
//
// Regras (parecer da Liz para o painel):
//  - LISTA FECHADA: só os nomes do CATALOGO podem ser gravados. O token do Discord, a senha e a sessão do painel, o dono, as políticas de segurança, a rota privada, o Gmail, a retenção da
//    memória, os caminhos de arquivo (menos a pasta segura do Yui Desktop, validada) e os comandos NÃO estão aqui de propósito (continuam só no .env/na decisão do dono).
//  - SEGREDO só ENTRA: nenhuma resposta devolve o valor, só "definido" e, quando veio do painel, os 4 últimos caracteres. Nem o log, nem a auditoria, nem o erro levam o valor.
//  - Escrita atômica com permissão restrita e cópia de segurança do arquivo anterior (`.bak`, também restrita); YUI_PAINEL_CONFIG_EDIT=false trava toda edição.
//  - CRIPTOGRAFIA EM REPOUSO (parecer da Liz, 25/11): com YUI_PAINEL_CONFIG_DPAPI=true (Windows) o arquivo e o `.bak` são gravados protegidos pela DPAPI (escopo do USUÁRIO que roda a Yui; a conta SISTEMA no
//    notebook). Só essa conta, nessa máquina, consegue ler: copiar o arquivo para outro lugar não revela as chaves. Arquivo protegido que não abre NUNCA é sobrescrito (a edição é recusada).
//  - Quem muda o quê: o painel roda no processo do CÉREBRO e aplica na hora ali. Depois de salvar ou remover, o cérebro avisa o BOT pelo canal (evento `painel.settingsChanged`, sem nenhum
//    valor); o bot relê o cofre e atualiza no processo dele SÓ as chaves `reinicio: false` (`recarregarAoVivo`), e relê também ao (re)conectar. No processo único o painel já muda o próprio processo.
//  - Cada item diz se a mudança precisa de REINÍCIO da Yui para valer. `reinicio: false` quando TODO consumidor, nos dois processos, lê a variável a cada uso OU é religado sozinho quando
//    ela muda (recarga sem reinício, etapa 2, 12/12/2026: a parte que só lê o valor ao ligar, como um agendador, a voz ou um laço, se registra em src/core/recargaAoVivo.js e, quando a chave
//    muda NESTE processo, só ela é religada; a voz espera a fala em curso terminar). As de privacidade de voz (YUI_VOZ_*) pedem reinício de propósito. `soNaSubida`: nem o cérebro muda
//    em execução (os dois processos têm de concordar).
//  - Com a DPAPI cada abertura do cofre chama o PowerShell de forma SÍNCRONA (execFileSync: o processo para durante a chamada). Por isso o bot só abre o cofre quando o arquivo mudou: uma vez por mudança; se não abrir, o mesmo arquivo só é tentado de novo
//    depois de ESPERA_FALHA_MS (e o bot registra um aviso, sem valores).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { PREPARO_DPAPI } from './dpapi.js';
import { conferirAreas, mensagemDeRecusa } from './orquestracao/areasLivres.js';
import { avisarMudancas } from './recargaAoVivo.js';

export class PainelConfigError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'PainelConfigError';
    this.status = status;
  }
}

const bool = (v) => ({ tipo: 'bool', ...v });
const inteiro = (v) => ({ tipo: 'int', ...v });
// Número com casas decimais (lacunas do painel, item 6: a temperatura da IA). `casas`: quantas casas depois do ponto (padrão 2); aceita vírgula.
const decimal = (v) => ({ tipo: 'decimal', casas: 2, ...v });
const opcao = (v) => ({ tipo: 'enum', ...v });
const texto = (v) => ({ tipo: 'texto', ...v });
const segredo = (v) => ({ tipo: 'segredo', secreto: true, ...v });

/**
 * O catálogo: `reinicio: true` = só vale com segurança depois de reiniciar a Yui; `false` = lido a cada uso ou religado sozinho pela recarga sem reinício (vale na hora no cérebro, e no bot
 * quando ele recebe o aviso ou reconecta).
 * `confirmar`: valores que afrouxam privacidade ou segurança; gravá-los (ou remover o item, que pode voltar a um .env mais frouxo) exige `confirm: true` na API.
 * Para acrescentar um ajuste: uma linha aqui, um teste e a documentação em docs/content_pt/ENVIRONMENT.md.
 */
export const CATALOGO = Object.freeze([
  // Chaves de serviços (as chaves de IA, como Groq e Gemini, têm a tela própria da aba IA)
  segredo({ chave: 'AZURE_SPEECH_KEY', rotulo: 'Azure Speech (voz)', grupo: 'Chaves', descricao: 'Chave do recurso Azure Speech, usado como voz de reserva.', detalhe: 'Ao mudar, só a voz é religada, depois de a fala em curso terminar.', reinicio: false }),
  texto({ chave: 'AZURE_SPEECH_REGION', rotulo: 'Região do Azure Speech', grupo: 'Chaves', descricao: 'Por exemplo brazilsouth. Ao mudar, só a voz é religada, depois de a fala em curso terminar.', reinicio: false, max: 40, padrao: '', formato: /^[a-z0-9-]{3,40}$/ }),
  segredo({ chave: 'YOUTUBE_API_KEY', rotulo: 'YouTube Data API', grupo: 'Chaves', descricao: 'Chave da API de dados do YouTube (avisos de vídeos e lives). Vale na próxima checagem, sem reiniciar.', reinicio: false }),
  segredo({ chave: 'BRAVE_API_KEY', rotulo: 'Brave Search', grupo: 'Chaves', descricao: 'Chave da busca Brave (pesquisa na web).', reinicio: false }),
  segredo({ chave: 'TAVILY_API_KEY', rotulo: 'Tavily Search', grupo: 'Chaves', descricao: 'Chave da busca Tavily (pesquisa na web).', reinicio: false }),
  segredo({ chave: 'GENIUS_ACCESS_TOKEN', rotulo: 'Genius (letras de música)', grupo: 'Chaves', descricao: 'Chave gratuita do Genius: ajuda a achar a música quando o pedido de letra vem só com o título.', detalhe: 'Token de acesso gratuito: crie um cliente em genius.com/api-clients e use "Generate Access Token". Com ele, o pedido só com o título escolhe o artista mais visto ou pergunta qual você quer, e quando o LRCLIB não tem a letra a Yui manda o link da página do Genius. A letra continua vindo do LRCLIB. Vale na hora, sem reiniciar.', reinicio: false }),
  segredo({ chave: 'TOMTOM_API_KEY', rotulo: 'TomTom (tempo de rota)', grupo: 'Chaves', descricao: 'Chave gratuita da TomTom: no app do celular, a Yui diz o tempo de carro com o trânsito de agora.', detalhe: 'Crie a conta em developer.tomtom.com. Com a chave, quando você pede "quanto tempo até X", a Yui acha o lugar perto de você e diz o tempo antes de abrir o Waze. Sem ela, o Waze abre do mesmo jeito e mostra o tempo lá. Só vale com a opção "Celular: tocar música e abrir rota pelo app Android" ativa. Vale na hora, sem reiniciar.', reinicio: false }),
  segredo({ chave: 'NVIDIA_API_KEY', rotulo: 'NVIDIA (NIM)', grupo: 'Chaves', descricao: 'Chave da NVIDIA, usada só no Gateway de IA depois dos outros provedores. Nunca recebe conversa privada.', detalhe: 'Crie a chave em build.nvidia.com. Vale no próximo pedido à IA, sem reiniciar.', reinicio: false }),
  segredo({ chave: 'TWITCH_CLIENT_SECRET', rotulo: 'Twitch (segredo do cliente)', grupo: 'Chaves', descricao: 'Segredo do aplicativo da Twitch, usado nos avisos de live.', detalhe: 'Ao mudar, a Yui pede um token novo à Twitch na próxima checagem, sem reiniciar.', reinicio: false }),
  // Voz
  bool({ chave: 'YUI_TTS_GEMINI', rotulo: 'Voz com a chave paga (mais rápida)', grupo: 'Voz', descricao: 'Fala com a mesma Leda, direto no Google, usando a sua chave paga do Gemini.', detalhe: 'Precisa da "Chave paga do Gemini" ligada, em Inteligência. Vale para a call do Discord e para ouvir a resposta no Desktop e no celular. Se falhar ou chegar ao teto da voz, ela volta para o caminho de hoje. Ao mudar, só a voz é religada, depois de a fala em curso terminar.', reinicio: false, padrao: 'false' }),
  inteiro({ chave: 'YUI_TTS_GEMINI_TETO', rotulo: 'Voz com a chave paga: teto por mês (US$)', grupo: 'Voz', descricao: 'Quanto a voz pode gastar por mês, em dólares, dentro do teto da chave paga.', detalhe: 'Cinco dólares dão umas três horas de fala. A conta é uma estimativa. Alcançado o teto, só a voz volta para o caminho gratuito; as conversas seguem com o resto.', reinicio: false, min: 1, max: 100, padrao: '5' }),
  opcao({ chave: 'YUI_TTS_GEMINI_MODELO', rotulo: 'Voz com a chave paga: modelo', grupo: 'Voz', descricao: 'Flash é a voz de sempre. Flash-Lite é mais rápido e custa um terço a menos.', detalhe: 'Ao mudar, só a voz é religada, depois de a fala em curso terminar.', reinicio: false, opcoes: ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'], padrao: 'gemini-3.8-flash-tts' }),
  bool({ chave: 'YUI_TTS_OMNIROUTE', rotulo: 'Voz pelo OmniRoute (Leda)', grupo: 'Voz', descricao: 'Usa a voz da Leda, pelo OmniRoute, antes das outras vozes.', detalhe: 'Ao mudar, só a voz é religada, depois de a fala em curso terminar.', reinicio: false, padrao: 'false' }),
  bool({ chave: 'YUI_TTS_CLOUD', rotulo: 'Vozes de nuvem de reserva (Azure, Edge)', grupo: 'Voz', descricao: 'Permite as vozes do Azure e da Edge como reserva.', detalhe: 'Ao mudar, só a voz é religada, depois de a fala em curso terminar.', reinicio: false, padrao: 'false' }),
  inteiro({ chave: 'YUI_TTS_OMNIROUTE_KEEPALIVE_MINUTES', rotulo: 'Aquecimento da voz (minutos)', grupo: 'Voz', descricao: 'De quantos em quantos minutos manter o OmniRoute acordado durante uma call. 0 desliga.', detalhe: 'Ao mudar, só a voz é religada, depois de a fala em curso terminar.', reinicio: false, min: 0, max: 60, padrao: '0' }),
  inteiro({ chave: 'YUI_TTS_ESPERA_429_S', rotulo: 'Espera depois de limite de uso (segundos)', grupo: 'Voz', descricao: 'Depois de bater o limite da voz na nuvem, fala pela voz local por esse tempo. 0 desliga.', detalhe: 'O limite de uso é o erro 429. Ao mudar, só a voz é religada, depois de a fala em curso terminar.', reinicio: false, min: 0, max: 600, padrao: '0' }),
  texto({ chave: 'YUI_TTS_OMNIROUTE_ESTILO', rotulo: 'Estilo da voz da Leda', grupo: 'Voz', descricao: 'Instrução de estilo da voz da Leda. Use "nenhum" para ela falar só o texto.', detalhe: 'O estilo padrão do código pode ser lido em voz alta. Ao mudar, só a voz é religada, depois de a fala em curso terminar.', reinicio: false, max: 200, padrao: '' }),
  opcao({ chave: 'YUI_VOZ_DSP', rotulo: 'Acabamento da voz', grupo: 'Voz', descricao: 'Filtro no áudio da fala: desligado, claro (mais presença) ou suave (menos agudo).', detalhe: '"Desligado" (padrão): o áudio cru da voz. "Claro": dá presença à fala e nivela o volume. "Suave": corta agudos e comprime de leve. É um filtro fixo do FFmpeg, aplicado depois que a voz é gerada, na call do Discord e no Yui Desktop; se o FFmpeg falhar ou não existir, a Yui fala com o áudio original. Vale na próxima fala, sem reiniciar.', reinicio: false, opcoes: ['desligado', 'claro', 'suave'], padrao: 'desligado' }),
  // Inteligência
  bool({ chave: 'YUI_IA_REFAZER_RECUSA', rotulo: 'Refazer recusa genérica em perguntas de jogo', grupo: 'Inteligência', descricao: 'Se a IA recusar uma pergunta de GTA Online sem motivo, tenta mais uma vez com o contexto do jogo.', detalhe: 'Vale quando o modelo só diz "não posso ajudar".', reinicio: false, padrao: 'false' }),
  bool({ chave: 'YUI_SKILLS', rotulo: 'Skills no padrão aberto', grupo: 'Inteligência', descricao: 'Liga o carregador de skills (só o dono, só no privado; nunca executa nada vindo de uma skill).', reinicio: false, padrao: 'false' }),
  // Lacunas do painel, item 2 (26/11/2026): as chaves que só existiam no .env. O padrão de cada uma é o do código (sem o cofre nada muda).
  bool({ chave: 'YUI_VISION', rotulo: 'Ver imagens anexadas', grupo: 'Inteligência', descricao: 'A Yui olha as imagens anexadas à mensagem e responde com base nelas.', detalhe: 'Usa um modelo com visão (Gemini e, de reserva, Groq). Desligado, ela ignora as imagens.', reinicio: false, padrao: 'true' }),
  // Lacunas do painel, item 6 (26/11/2026; decisão do dono: "gravar no mesmo cofre"): a configuração da IA que só existia no painel do Discord (/yui-criador
  // bot_config e /yui-config_ia). O Discord e o painel web gravam AQUI (src/core/ajustesPeloDiscord.js). O padrão de cada um é o do código (sem o cofre nada muda).
  //  - mostrar o modelo, novas tentativas e temperatura/prazo/tamanho por provedor da cadeia do bot: lidos a CADA USO só pelo bot (src/core/ai/ajustesIa.js); o
  //    cérebro não os lê (o tamanho chega a ele pelo fato do canal que o bot manda a cada turno). Por isso valem na hora;
  //  - os modelos: lidos na SUBIDA pelos dois processos (src/config/index.js e o Gateway): pedem reinício;
  //  - os endereços (URLs) ficam de fora de propósito: decidem para onde vão a chave e a conversa.
  bool({ chave: 'YUI_IA_MOSTRAR_MODELO', rotulo: 'Mostrar qual modelo respondeu', grupo: 'Inteligência', descricao: 'No Discord, o rodapé da resposta mostra qual modelo de IA respondeu.', detalhe: 'Bom para conferir; polui um pouco a conversa.', reinicio: false, padrao: 'false' }),
  bool({ chave: 'YUI_IA_MOSTRAR_MODELO_PENSANDO', rotulo: 'Mostrar o modelo enquanto pensa', grupo: 'Inteligência', descricao: 'No Discord, a mensagem de "pensando..." mostra qual modelo está tentando responder naquele momento.', reinicio: false, padrao: 'false' }),
  inteiro({ chave: 'YUI_IA_RETENTATIVAS', rotulo: 'Novas tentativas quando a resposta vem quebrada', grupo: 'Inteligência', descricao: 'Quantas vezes a Yui pede de novo à IA quando a resposta vem quebrada. 0 = nenhuma.', detalhe: 'Resposta quebrada é a que vem com erro (ferramenta escrita como texto, formato inválido). Muitas tentativas deixam a resposta lenta.', reinicio: false, min: 0, max: 10, padrao: '0' }),
  bool({ chave: 'YUI_IA_CONTEXTO_DO_SERVIDOR', rotulo: 'Contar à IA o servidor e o canal', grupo: 'Inteligência', descricao: 'Conta à IA o nome do servidor e do canal, para ela saber onde está.', detalhe: 'Os nomes são enviados ao provedor de IA. Desligado, economiza um pouco de cota.', reinicio: false, padrao: 'true' }),
  texto({ chave: 'GEMINI_MODEL', rotulo: 'Gemini: modelo principal', grupo: 'Inteligência', descricao: 'Nome do modelo principal do Google Gemini.', detalhe: 'Por exemplo gemini-flash-lite-latest. Nome aposentado pelo Google é trocado sozinho pelo apelido atual. Vale no próximo pedido à IA, sem reiniciar.', reinicio: false, max: 120, padrao: 'gemini-flash-lite-latest', formato: /^[A-Za-z0-9][\w.:@/-]{0,119}$/ }),
  bool({ chave: 'YUI_GEMINI_PAGO', rotulo: 'Chave paga do Gemini', grupo: 'Inteligência', descricao: 'Usa a sua chave paga do Gemini de reserva, quando as gratuitas não respondem, até o teto do mês.', detalhe: 'Cole a chave em Inteligência, Provedores e chaves, no item "Google Gemini (chave paga)": ela fica separada das gratuitas. Vale para as conversas da DM, dos servidores e da voz, as pesquisas e as imagens. O Desktop e o celular com ferramentas, a live e o que ela faz por conta própria não a usam. Para ela responder primeiro, mude a Ordem das IAs. O teto por mês fica nas Opções avançadas. Vale no próximo pedido, sem reiniciar.', reinicio: false, padrao: 'false' }),
  inteiro({ chave: 'YUI_GEMINI_PAGO_TETO', rotulo: 'Chave paga do Gemini: teto por mês (US$)', grupo: 'Inteligência', descricao: 'Quanto a Yui pode gastar por mês com a chave paga do Gemini, em dólares.', detalhe: 'A conta é uma estimativa pelos tokens de cada resposta. Alcançado o teto, a chave paga descansa até o mês virar e as gratuitas seguem. O teto do AI Studio continua valendo à parte.', reinicio: false, min: 1, max: 100, padrao: '10' }),
  texto({ chave: 'GEMINI_MODEL_FALLBACK', rotulo: 'Gemini: modelo reserva', grupo: 'Inteligência', descricao: 'Modelo do Gemini tentado quando o principal falha em todas as chaves.', detalhe: 'Use um diferente do principal. Vale no próximo pedido à IA, sem reiniciar.', reinicio: false, max: 120, padrao: 'gemini-flash-latest', formato: /^[A-Za-z0-9][\w.:@/-]{0,119}$/ }),
  texto({ chave: 'GROQ_MODEL', rotulo: 'Groq: modelo', grupo: 'Inteligência', descricao: 'Nome do modelo no Groq, por exemplo openai/gpt-oss-120b. Vale no próximo pedido à IA, sem reiniciar.', reinicio: false, max: 120, padrao: 'openai/gpt-oss-120b', formato: /^[A-Za-z0-9][\w.:@/-]{0,119}$/ }),
  texto({ chave: 'HF_MODEL', rotulo: 'Hugging Face: modelo', grupo: 'Inteligência', descricao: 'Nome completo do modelo no Hugging Face (Organização/Modelo).', detalhe: 'Por exemplo Qwen/Qwen2.5-72B-Instruct. Vale no próximo pedido à IA, sem reiniciar.', reinicio: false, max: 120, padrao: 'Qwen/Qwen2.5-72B-Instruct', formato: /^[A-Za-z0-9][\w.:@/-]{0,119}$/ }),
  texto({ chave: 'LOCAL_LLM_MODEL', rotulo: 'LM Studio: modelo', grupo: 'Inteligência', descricao: 'Nome do modelo carregado no LM Studio ou no Ollama.', detalhe: 'Sem valor, vale o AI_MODEL do .env ou local-model. Vale no próximo pedido à IA, sem reiniciar.', reinicio: false, max: 120, padrao: 'local-model', formato: /^[A-Za-z0-9][\w.:@/-]{0,119}$/ }),
  decimal({ chave: 'YUI_IA_LMSTUDIO_TEMPERATURA', rotulo: 'LM Studio: temperatura', grupo: 'Inteligência', descricao: 'Criatividade do modelo local: perto de 0 é previsível; acima de 1 é mais solto.', detalhe: 'Acima de 1 ele pode se perder.', reinicio: false, min: 0, max: 2, padrao: '0.7' }),
  inteiro({ chave: 'YUI_IA_LMSTUDIO_TIMEOUT_MS', rotulo: 'LM Studio: prazo (milissegundos)', grupo: 'Inteligência', descricao: 'Quanto a Yui espera o modelo local antes de passar para o próximo provedor. 60000 = 1 minuto.', reinicio: false, min: 5000, max: 300000, padrao: '60000' }),
  inteiro({ chave: 'YUI_IA_LMSTUDIO_MAX_TOKENS', rotulo: 'LM Studio: tamanho máximo da resposta (tokens)', grupo: 'Inteligência', descricao: 'Tamanho máximo da resposta do modelo local, em tokens (1 token é cerca de 3/4 de palavra).', detalhe: 'Sem ajuste, vale o padrão (ou o YUI_REPLY_MAX_TOKENS do .env).', reinicio: false, min: 64, max: 8192, padrao: '1024' }),
  decimal({ chave: 'YUI_IA_GEMINI_TEMPERATURA', rotulo: 'Gemini: temperatura', grupo: 'Inteligência', descricao: 'Criatividade do Gemini: perto de 0 responde de forma previsível; acima de 1 fica mais solto.', reinicio: false, min: 0, max: 2, padrao: '0.7' }),
  inteiro({ chave: 'YUI_IA_GEMINI_TIMEOUT_MS', rotulo: 'Gemini: prazo (milissegundos)', grupo: 'Inteligência', descricao: 'Quanto a Yui espera o Gemini antes de passar para o próximo provedor. 60000 = 1 minuto.', reinicio: false, min: 5000, max: 300000, padrao: '60000' }),
  inteiro({ chave: 'YUI_IA_GEMINI_MAX_TOKENS', rotulo: 'Gemini: tamanho máximo da resposta (tokens)', grupo: 'Inteligência', descricao: 'Tamanho máximo da resposta do Gemini no Discord, em tokens.', detalhe: 'Vale também quando a parte que pensa roda separada da parte do Discord. O app não herda este ajuste. Sem ajuste, vale o padrão (ou o YUI_REPLY_MAX_TOKENS do .env).', reinicio: false, min: 64, max: 8192, padrao: '2048' }),
  inteiro({ chave: 'YUI_IA_POLLINATIONS_TIMEOUT_MS', rotulo: 'Pollinations: prazo (milissegundos)', grupo: 'Inteligência', descricao: 'Quanto a Yui espera o Pollinations (gratuito, anônimo e às vezes lento) antes de desistir dele.', reinicio: false, min: 5000, max: 300000, padrao: '60000' }),
  inteiro({ chave: 'YUI_IA_POLLINATIONS_MAX_TOKENS', rotulo: 'Pollinations: tamanho máximo da resposta (tokens)', grupo: 'Inteligência', descricao: 'Tamanho máximo da resposta do Pollinations no Discord, em tokens.', detalhe: 'Só vale quando a parte que pensa roda separada da parte do Discord. Sem ajuste, vale o padrão (ou o YUI_REPLY_MAX_TOKENS do .env).', reinicio: false, min: 64, max: 4096, padrao: '1024' }),
  decimal({ chave: 'YUI_IA_HF_TEMPERATURA', rotulo: 'Hugging Face: temperatura', grupo: 'Inteligência', descricao: 'Criatividade do modelo do Hugging Face: valores baixos para assuntos técnicos, altos para conversa solta.', reinicio: false, min: 0, max: 2, padrao: '0.7' }),
  inteiro({ chave: 'YUI_IA_HF_TIMEOUT_MS', rotulo: 'Hugging Face: prazo (milissegundos)', grupo: 'Inteligência', descricao: 'Quanto a Yui espera o Hugging Face antes de passar para o próximo provedor.', detalhe: 'Modelos grandes podem precisar de 90000.', reinicio: false, min: 5000, max: 300000, padrao: '60000' }),
  inteiro({ chave: 'YUI_IA_HF_MAX_TOKENS', rotulo: 'Hugging Face: tamanho máximo da resposta (tokens)', grupo: 'Inteligência', descricao: 'Tamanho máximo da resposta do Hugging Face, em tokens.', detalhe: 'O plano gratuito pode cortar antes. Sem ajuste, vale o padrão (ou o YUI_REPLY_MAX_TOKENS do .env).', reinicio: false, min: 64, max: 4096, padrao: '512' }),
  // Geral
  texto({ chave: 'YUI_FUSO', rotulo: 'Fuso horário do dono', grupo: 'Geral', descricao: 'Fuso usado para mostrar e ler as horas. Sem valor, vale o horário de Brasília.', detalhe: 'Por exemplo America/Cuiaba. Ao mudar, a agenda do dia é refeita na hora, sem reiniciar.', reinicio: false, max: 60, padrao: '', validar: (v) => { new Intl.DateTimeFormat('pt-BR', { timeZone: v }); } }),
  texto({ chave: 'YUI_CLIMA_CIDADE_PADRAO', rotulo: 'Cidade padrão do clima', grupo: 'Geral', descricao: 'Por exemplo Cuiaba-MT.', reinicio: false, max: 80, padrao: '' }),
  opcao({ chave: 'REDDIT_FETCH_MODE', rotulo: 'Semanal: consulta ao Reddit', grupo: 'Geral', descricao: '"Não consultar" não abre o navegador (recomendado em máquina de pouca memória).', reinicio: false, opcoes: ['browser', 'cookies', 'off'], padrao: 'browser' }),
  bool({ chave: 'GTA_WEEKLY_ENABLED', rotulo: 'Semanal do GTA: conferir e publicar sozinho', grupo: 'Geral', descricao: 'Confere o evento semanal do GTA Online e publica sozinha nos canais configurados.', detalhe: 'Desligado, o /gta-semanal continua funcionando. Ao mudar, só essa checagem liga ou desliga, sem reiniciar.', reinicio: false, padrao: 'true' }),
  bool({ chave: 'NEWSWIRE_ENABLED', rotulo: 'Notícias da Rockstar: conferir e publicar sozinho', grupo: 'Geral', descricao: 'Confere o Rockstar Newswire e publica as notícias novas nos canais de notícias.', detalhe: 'Desligado, o /gta-noticias continua funcionando. Ao mudar, só essa checagem liga ou desliga, sem reiniciar.', reinicio: false, padrao: 'false' }),
  bool({ chave: 'YUI_GOOGLE', rotulo: 'Google Agenda e Tarefas (somente leitura)', grupo: 'Geral', descricao: 'Liga a leitura de Agenda e Tarefas. A autorização na conta Google continua sendo feita à parte.', reinicio: false, padrao: 'false' }),
  // Lacunas do painel, item 14 (entrega F, 27/11/2026; decisão do dono: "reautorizar o Google pelo painel"): lida A CADA PEDIDO só pela API do painel (o cérebro,
  // com os dois processos; o bot nunca a lê), por isso vale na hora. Desligada, as duas rotas respondem 404 e só o script renova.
  bool({ chave: 'YUI_GOOGLE_REAUTORIZAR_PAINEL', confirmar: ['true'], rotulo: 'Reautorizar o Google pelo painel', grupo: 'Geral', descricao: 'Mostra o botão "Reautorizar o Google" para renovar a autorização pelo painel.', detalhe: 'O botão fica em Admin > Integrações. A Yui gera o link de consentimento (só Agenda e Tarefas, somente leitura; o Gmail continua só pelo script), você autoriza no navegador e cola de volta o endereço da página que não abre. Só funciona quando já existe a autorização feita pelo script. Desligado, só o script renova.', reinicio: false, padrao: 'false' }),
  // Fase 4 (28/11/2026): escrita na Agenda e nas Tarefas do Google (o Gmail nunca). Lida a cada uso; desligada, nada muda.
  opcao({ chave: 'YUI_GOOGLE_APP_PUBLICADO', rotulo: 'Google: projeto publicado', grupo: 'Geral', descricao: 'Informa se o projeto do Google já foi publicado; define o aviso de que a autorização vence em 7 dias.', detalhe: '"Testando" (padrão): o Google faz a autorização vencer 7 dias depois, e o painel avisa antes. "Publicado": o projeto do Google já saiu do modo Testando, a autorização não vence em 7 dias e o painel para de mostrar esse prazo e esse aviso.', reinicio: false, opcoes: ['false', 'true'], padrao: 'false' }),
  opcao({ chave: 'YUI_GOOGLE_ESCRITA', confirmar: ['ativo'], rotulo: 'Google: escrever na Agenda e nas Tarefas', grupo: 'Geral', descricao: 'A Yui cria evento na Agenda e tarefa no Google, sempre depois do seu "sim".', detalhe: '"Desligada" (padrão): a Yui só lê o Google, como sempre. "Ativa": pedidos como "coloca na agenda amanhã às 18h ..." ou "adiciona uma tarefa no Google ..." viram uma proposta que mostra o evento ou a tarefa final e só é feita depois do seu "sim" (vale 10 minutos, uma vez; mudou algo, nova confirmação); depois de criar, a Yui relê no Google e só então diz "feito" com o link. Exige reconectar a conta pelo painel (Reautorizar o Google), que passa a pedir a permissão de escrita só da Agenda e das Tarefas; o Gmail nunca. Sem essa permissão, "coloca na agenda" continua criando os lembretes da Yui.', reinicio: false, opcoes: ['off', 'ativo'], padrao: 'off' }),
  opcao({ chave: 'YUI_GOOGLE_ALTERAR', confirmar: ['ativo'], rotulo: 'Google: alterar e cancelar evento, apagar tarefa', grupo: 'Geral', descricao: 'A Yui também muda ou cancela evento e apaga tarefa do Google, sempre com a sua confirmação.', detalhe: '"Desligada" (padrão): a Yui só cria evento e tarefa e conclui tarefa. "Ativa" (só vale com a escrita no Google ligada): você também pode pedir "muda o evento X para 15h" (mantém a duração), "cancela o evento X" e "apaga a tarefa X". A Yui acha o item pelo título (sem se importar com maiúsculas, acento ou etiquetas como [TESTE]); se achar mais de um, mostra a lista e você responde o número. Mudar o horário pede "sim"; cancelar e apagar pedem "sim CÓDIGO" (o código vem na mensagem; vale 10 minutos, uma vez só). Evento que se repete nunca é mexido por aqui. Depois de agir, a Yui relê no Google e só então diz "Feito".', reinicio: false, opcoes: ['off', 'ativo'], padrao: 'off' }),
  // Pasta segura do Yui Desktop (12/12/2026; a ÚNICA exceção de caminho, aprovada pela Asuna): lida a cada pedido do app, por isso vale na hora. A regra (areasLivres.js) recusa raiz, pasta pessoal,
  // AppData, sistema, a pasta da Yui, o fork e rede, e confere o caminho REAL (atalho/junção). Pasta que não existe neste PC é aceita (o dono usa dois). O valor salvo já vai normalizado.
  texto({ chave: 'YUI_DESKTOP_AREAS_LIVRES', rotulo: 'Pasta segura do Yui Desktop', grupo: 'Geral', descricao: 'Pastas onde o agente do Yui Desktop lê, escreve, roda comandos e faz commit sem perguntar.', detalhe: 'Separe por ponto e vírgula (ex.: D:/Projetos). Apagar um projeto inteiro, a .git ou um push forçado continuam pedindo OK, menos com o modo livre da guarda. Não vale: raiz do disco, pasta pessoal, AppData, sistema, pasta da Yui e rede. Vazio volta ao valor do .env.', reinicio: false, max: 1000, padrao: '', normalizar: (v) => conferirAreas(v).aceitas.join(';'), validar: (v) => { const r = conferirAreas(v); if (!r.ok) throw new PainelConfigError(400, `Pasta segura do Yui Desktop: não aceitei ${mensagemDeRecusa(r.recusadas)}.`); } }),
  opcao({ chave: 'YUI_REDE_DE_CASA', rotulo: 'Yui Desktop pela rede de casa', grupo: 'Geral', descricao: 'Deixa o Yui Desktop falar com a Yui direto pela rede de casa, além do Tailscale.', detalhe: 'Desligada (padrão): o Yui Desktop fala com a Yui só pelo Tailscale. Ativa: a Yui abre a porta 3943 só para aparelhos da rede de casa (o mesmo roteador), e o Desktop tenta esse caminho primeiro; se não achar, usa o Tailscale. Atende só o Yui Desktop, com o mesmo pareamento. A porta precisa estar liberada no firewall do Windows (rede particular). Vale em até 15 segundos, sem reiniciar a Yui.', reinicio: false, opcoes: ['off', 'ativo'], padrao: 'off' }),
  opcao({ chave: 'YUI_CELULAR_APPS', confirmar: ['ativo'], rotulo: 'Celular: tocar música e abrir rota pelo app Android', grupo: 'Geral', descricao: 'No app Android, pedir música ou rota traz um botão que abre o YouTube Music ou o Waze.', detalhe: 'Desligado (padrão): nada muda. Ativo: pedidos como "toca Evidências" ou "quanto tempo até o shopping" são reconhecidos sem usar IA. Quem abre é o app, só com a opção dele ligada. A posição do celular só vai junto no pedido de rota, vale só naquele pedido e nunca é gravada. Com a chave da TomTom, a Yui também diz o tempo de carro. Vale no próximo pedido, sem reiniciar.', reinicio: false, opcoes: ['off', 'ativo'], padrao: 'off' }),
  opcao({ chave: 'YUI_CELULAR_FERRAMENTAS', confirmar: ['ativo'], rotulo: 'Celular: lembretes, agenda e tarefas pelo chat do app', grupo: 'Geral', descricao: 'O chat do app Android passa a criar lembretes, ler agenda e tarefas e usar outras ferramentas.', detalhe: 'Desligado (padrão): o chat do app Android só conversa. Ativo: a Yui usa as mesmas ferramentas do Yui Desktop que fazem sentido no telefone: criar, listar, adiar e apagar lembretes, ler a agenda, as tarefas e as listas, criar evento e tarefa no Google, buscar e guardar lembranças, letra de música, pesquisa na web e a biblioteca. Tudo roda no servidor, com as mesmas regras e a mesma aprovação pela DM. Não entram o laboratório, o GitHub, os modos de trabalho nem a criação de imagem. Só para o dono, no próprio aparelho. Vale no próximo pedido, sem reiniciar.', reinicio: false, opcoes: ['off', 'ativo'], padrao: 'off' }),
  inteiro({ chave: 'YUI_CELULAR_ROTAS_POR_HORA', rotulo: 'Celular: consultas de rota por hora', grupo: 'Geral', descricao: 'Máximo de consultas de rota do celular à TomTom por hora. 0 = sem limite.', detalhe: 'Cada consulta acha o lugar e calcula o tempo. Passou do limite, a Yui só abre o Waze e o tempo aparece lá. Vale no próximo pedido, sem reiniciar.', reinicio: false, min: 0, max: 1000, padrao: '30' }),
  // Estado ao vivo no Yui Desktop (13/12/2026): lido a cada pedido do app (GET /v1/desktop/estado) e a cada batida do fluxo; ligar e desligar vale na hora.
  opcao({ chave: 'YUI_DESKTOP_ESTADO_VIVO', rotulo: 'Estado ao vivo no Yui Desktop', grupo: 'Geral', descricao: 'O Yui Desktop mostra o que a Yui está fazendo agora, nunca o texto da conversa.', detalhe: 'Desligado (padrão): nada muda. Ativo: um indicador leve mostra se ela está pensando, pesquisando, usando uma ferramenta, ouvindo, falando ou esperando a sua aprovação na DM. Do servidor sai só um estado fixo e uma frase curta fixa, como "Lendo a agenda"; nunca o texto da conversa, de arquivos nem de pedidos. Vale na hora, sem reiniciar a Yui; só pelo app, e no máximo 4 aparelhos acompanhando ao mesmo tempo.', reinicio: false, opcoes: ['off', 'ativo'], padrao: 'off' }),
  // Voz na call e privacidade (na dúvida, deixe desligado)
  bool({ chave: 'YUI_VOZ_UNIFICADA', confirmar: ['true'], rotulo: 'Voz unificada (memória pessoal na call)', grupo: 'Privacidade', descricao: 'ATENÇÃO, PRIVACIDADE: quando só você está na call, a Yui usa a sua memória pessoal e fala em voz alta.', detalhe: 'Ela usa também a persona. Quem estiver perto do alto-falante ouve.', reinicio: true, padrao: 'false' }),
  bool({ chave: 'YUI_VOZ_GOOGLE', confirmar: ['true'], rotulo: 'Agenda do Google por voz', grupo: 'Privacidade', descricao: 'ATENÇÃO, PRIVACIDADE: quando só você está na call, a Yui pode falar os compromissos da sua agenda em voz alta.', detalhe: 'Só vale com a voz unificada e o Google ligados.', reinicio: true, padrao: 'false' }),
  inteiro({ chave: 'YUI_VOZ_PRAZO_S', rotulo: 'Prazo da resposta na voz unificada (segundos)', grupo: 'Privacidade', descricao: 'Passou desse tempo, a Yui avisa que demorou e não publica a resposta atrasada.', reinicio: true, min: 3, max: 12, padrao: '8' }),
  bool({ chave: 'YUI_SALVAR_HISTORICO', confirmar: ['true'], rotulo: 'Guardar os pedidos e as respostas num arquivo', grupo: 'Privacidade', descricao: 'ATENÇÃO, PRIVACIDADE: guarda em arquivo os pedidos escritos no Discord, as respostas e quem pediu.', detalhe: 'Vão para o arquivo historico.txt do computador da Yui: o pedido, a resposta, o nome e o ID de quem pediu e o servidor (a fala da call nunca entra). Serve para conferir depois; o arquivo só cresce.', reinicio: false, padrao: 'true' }),
  // Moderação (o dono nunca é banido; a lista de bans continua na aba Bans)
  bool({ chave: 'REQUIRE_TOS', confirmar: ['false'], rotulo: 'Exigir os Termos de Uso nos servidores', grupo: 'Moderação', descricao: 'ATENÇÃO: desligado, a Yui passa a responder em servidores que nunca aceitaram os Termos de Uso.', reinicio: false, padrao: 'true' }),
  opcao({ chave: 'YUI_AUTOMOD_AI_BAN', confirmar: ['auto'], rotulo: 'Ban decidido pela IA (AutoMod)', grupo: 'Moderação', descricao: 'ATENÇÃO: define se a IA só sugere o ban ou se bane sozinha, na hora, sem passar por você.', detalhe: '"A IA sugere e você decide": a IA só propõe o ban e você decide pelo botão do aviso. "A IA bane sozinha": ela bane na hora.', reinicio: false, opcoes: ['review', 'auto'], padrao: 'review' }),
  // Item 6 (26/11/2026): os ajustes de moderação do painel do Discord, lidos a cada uso pelo bot (getters de src/config/index.js). Nomes YUI_* novos de propósito:
  // os antigos (DEFAULT_AUTOMOD, AUTOMOD_MODE, APPEAL_CHANNEL_ID...) nunca foram lidos, e reaproveitá-los ligaria de surpresa um valor esquecido num .env.
  bool({ chave: 'YUI_AUTOMOD_PADRAO', confirmar: ['false'], rotulo: 'AutoMod nos servidores sem ajuste próprio', grupo: 'Moderação', descricao: 'ATENÇÃO: desligado, os servidores sem ajuste próprio ficam sem moderação automática.', detalhe: 'Vale para servidor novo e para todo servidor onde o AutoMod nunca foi ajustado.', reinicio: false, padrao: 'true' }),
  opcao({ chave: 'YUI_AUTOMOD_MODO_PADRAO', confirmar: ['off'], rotulo: 'Modo do AutoMod nos servidores sem ajuste próprio', grupo: 'Moderação', descricao: 'O que o AutoMod usa em servidor sem ajuste próprio. ATENÇÃO: desligado, não usa nada.', detalhe: '"Gatilhos e IA": palavras proibidas e ferramentas perigosas da IA; "Só IA": só as ferramentas; "Só gatilhos": só as palavras; "Desligado": nenhum. Servidor com ajuste próprio não muda.', reinicio: false, opcoes: ['both', 'mcp', 'trigger', 'off'], padrao: 'both' }),
  texto({ chave: 'YUI_CANAL_APELACOES', rotulo: 'Canal das apelações de banimento', grupo: 'Moderação', descricao: 'Canal do Discord que recebe os pedidos de revisão de quem foi bloqueado.', detalhe: 'Informe o ID do canal. Vazio: o pedido não chega a canal nenhum.', reinicio: false, max: 20, padrao: '', formato: /^\d{17,20}$/ }),
  // Contexto das conversas, pesquisa e clima
  bool({ chave: 'YUI_CONTEXT_ENABLED', confirmar: ['true'], rotulo: 'Contexto das conversas por horas', grupo: 'Conversa', descricao: 'A Yui lembra as últimas falas de cada conversa por algumas horas.', detalhe: 'As falas ficam guardadas no computador. O alcance (só você ou todos) continua no .env.', reinicio: false, padrao: 'false' }),
  inteiro({ chave: 'YUI_CONTEXT_TTL_HOURS', rotulo: 'Por quantas horas lembrar', grupo: 'Conversa', descricao: 'Horas que cada fala é lembrada. Diminuir apaga de vez as falas mais antigas que o novo prazo.', detalhe: 'Depois desse tempo a fala é descartada. Vale na hora.', reinicio: false, min: 1, max: 48, padrao: '6' }),
  inteiro({ chave: 'YUI_CONTEXT_MAX_CHARS', rotulo: 'Tamanho máximo do contexto (caracteres)', grupo: 'Conversa', descricao: 'Quanto da conversa anterior vai para a IA. Diminuir apaga de vez o que passar do novo tamanho.', detalhe: 'Mais caracteres gastam mais cota. Vale na hora.', reinicio: false, min: 1000, max: 30000, padrao: '6000' }),
  inteiro({ chave: 'YUI_CONTEXT_MAX_TURNS', rotulo: 'Máximo de falas no contexto', grupo: 'Conversa', descricao: 'Máximo de falas lembradas, suas e da Yui. Diminuir apaga de vez as falas mais antigas.', detalhe: 'Número ímpar é arredondado para baixo. Vale na hora.', reinicio: false, min: 2, max: 60, padrao: '20' }),
  bool({ chave: 'YUI_HISTORICO_COMPARTILHADO', confirmar: ['true'], rotulo: 'Mesmo fio no painel, no app e na DM', grupo: 'Conversa', descricao: 'O chat do painel e do app continua a conversa da sua DM do Discord.', detalhe: 'Só vale com o contexto por horas ligado.', reinicio: false, padrao: 'false' }),
  // Ponte de conversa (Fase 2, bloco 4): lida a cada uso, nos dois processos (cérebro e processo único); vale na hora. Só RAM; conferida em tests/test-ponte-de-conversa.js
  opcao({ chave: 'YUI_PONTE_DE_CONVERSA', confirmar: ['ativo'], rotulo: 'Conversa recente passa entre a DM e o Yui Desktop', grupo: 'Conversa', descricao: 'A DM do Discord e o chat do Yui Desktop passam a saber o que foi dito há pouco no outro.', detalhe: '"Desligada" (padrão). "Ativa": leva as últimas 3 trocas das últimas 2 horas, cortadas. Só você, só conversa particular em texto; nunca servidor, voz ou live. Fica só na memória do programa: não vai para arquivo nem para o registro, e some quando a Yui reinicia ou você pede para esquecer tudo.', reinicio: false, opcoes: ['off', 'ativo'], padrao: 'off' }),
  bool({ chave: 'YUI_APP_COMANDOS', confirmar: ['true'], rotulo: 'Listas, lembretes e memória pelo chat do app', grupo: 'Conversa', descricao: 'O seu chat no painel e no app entende os pedidos de lista, lembrete, resumo do dia e memória, como a sua DM.', reinicio: true, soNaSubida: true, padrao: 'false' }),
  bool({ chave: 'YUI_PLANOS', confirmar: ['true'], rotulo: 'Planos com aprovação (só leitura)', grupo: 'Conversa', descricao: 'Na sua DM, "monta um plano: ..." gera um plano de leituras que só começa quando você aprova.', detalhe: 'Você aprova no botão Aprovar. Cada leitura passa pelas regras de segurança.', reinicio: true, soNaSubida: true, padrao: 'false' }),
  bool({ chave: 'YUI_PLANOS_AUTO', confirmar: ['true'], rotulo: 'Aprovar planos automaticamente', grupo: 'Conversa', descricao: 'ATENÇÃO: o plano que você pedir na DM começa sem o botão Aprovar.', detalhe: 'A pesquisa na web continua pedindo. "só o plano: ..." mantém os botões. Só vale com os planos ligados.', reinicio: true, soNaSubida: true, padrao: 'false' }),
  // Lacunas do painel, item 3 v2 (27/11/2026; decisão do dono: "ver e aprovar"): lida A CADA PEDIDO só pela API do painel (o cérebro, com os dois processos;
  // o bot nunca a lê), por isso vale na hora. Desligada, a rota de decisão responde 404 e a tela só mostra.
  bool({ chave: 'YUI_PLANOS_PAINEL', confirmar: ['true'], rotulo: 'Aprovar e recusar planos pelo painel', grupo: 'Conversa', descricao: 'Permite aprovar e recusar pelo painel os planos que esperam a sua decisão.', detalhe: 'Os planos ganham os botões Aprovar e Recusar em Admin > Planos e avisos, com as mesmas regras dos botões da DM (o mesmo plano, a mesma versão, dentro dos 30 minutos; o primeiro a decidir vale). Desligado, o painel só mostra. Só vale com os planos ligados.', reinicio: false, padrao: 'false' }),
  bool({ chave: 'YUI_YOUTUBE_LIVE', confirmar: ['true'], rotulo: 'Yui na live (chat de uma live do YouTube)', grupo: 'Conversa', descricao: 'ATENÇÃO: a Yui escreve em público no chat de uma live do YouTube.', detalhe: 'Na sua DM ou no app: "entra na live <link>", "sai da live", "como está a live". Precisa da autorização do canal dela (docs/guias/GUIA_YOUTUBE_LIVE.md).', reinicio: true, soNaSubida: true, padrao: 'false' }),
  bool({ chave: 'YUI_LIVE_AMIGOS', confirmar: ['true'], rotulo: 'Amigos autorizados na live', grupo: 'Conversa', descricao: 'ATENÇÃO: permite você autorizar amigos, pela sua DM, para o recurso de live dos amigos.', detalhe: 'Amigo é uma pessoa do Discord ligada ao canal dela no YouTube; peça "autoriza amigo da live <ID> canal <UC...>". Desligado, ninguém novo é autorizado, mas listar, revogar e o "apagar meus dados da live" do amigo continuam funcionando. A Yui ainda não entra na live de amigo por causa deste ajuste, mas passa a vigiar no YouTube os canais autorizados, o que gasta cota.', reinicio: false, padrao: 'false' }),
  // Etapa 3 da live dos amigos (E3.0 a E3.2): só declarada e validada, sem efeito ainda (src/core/liveAmigos/modo.js). Ligar exige a chave da DM, como YUI_LIVE_AMIGOS.
  opcao({ chave: 'YUI_LIVE_AMIGOS_LIVE', confirmar: ['observar', 'ligado'], rotulo: 'Yui na live dos amigos (modo)', grupo: 'Conversa', descricao: 'Modo da Yui na live dos amigos. Nesta versão, nenhuma das opções faz nada ainda.', detalhe: '"Desligado" (padrão). "Só observar" e "Ligado" são só guardados e validados: por este ajuste a Yui ainda não entra na live de amigo. Só vale com "Amigos autorizados na live" ligado.', reinicio: false, opcoes: ['off', 'observar', 'ligado'], padrao: 'off' }),
  // Entrada automática por moderação (plano §13, 30/11/2026): lida a cada aviso do avisador, só pelo cérebro (vale na hora). Ligar pede a chave da DM, como as outras da live dos amigos.
  opcao({ chave: 'YUI_LIVE_ENTRADA_AUTO', confirmar: ['observar', 'ligado'], rotulo: 'Entrada automática por moderação (live dos amigos)', grupo: 'Conversa', descricao: 'ATENÇÃO: a Yui entra em lives de canais registrados e, se ligado e moderadora, fala em público.', detalhe: '"Desligado" (padrão): tudo como hoje. "Só observar" e "Ligado": os canais que o avisador de YouTube vigia passam a vir do registro de canais autorizados (você registra pela conversa ou aqui), e quando uma live deles começa a Yui entra só para conferir se é moderadora (não escreve, não manda nada à IA, não guarda o chat); sem a marca de moderadora, sai em silêncio. "Só observar" só verifica e registra; "Ligado" faz o mesmo e, confirmada a marca de moderadora, a Yui se apresenta e responde (só quando a chamam pelo nome; IA só pela Groq, com orçamento por canal). Vale sem "Amigos autorizados na live" (o vínculo pelo Discord continua desligado); exige a política v1.1 publicada, o provedor Groq informado e "Yui na live" ligado.', reinicio: false, opcoes: ['off', 'observar', 'ligado'], padrao: 'off' }),
  inteiro({ chave: 'YUI_LIVE_ENTRADA_AUTO_PRAZO_MS', rotulo: 'Entrada automática: prazo da verificação (ms)', grupo: 'Conversa', descricao: 'Quanto a Yui espera a marca de moderadora numa live antes de sair em silêncio.', detalhe: 'Em milissegundos, de 1 a 30 minutos. Padrão: 10 minutos.', reinicio: false, min: 60000, max: 1800000, padrao: '600000' }),
  // Entrada automática na live do PRÓPRIO dono (01/12/2026): lida a cada aviso do avisador, só pelo cérebro (vale na hora). Só vale com YUI_YOUTUBE_LIVE ligada e com o ID do canal do dono.
  opcao({ chave: 'YUI_LIVE_DONO_AUTO', confirmar: ['ligado'], rotulo: 'Entrar sozinha na minha live', grupo: 'Conversa', descricao: 'Quando o seu canal começa uma live, a Yui entra sozinha e avisa você por DM.', detalhe: '"Desligado" (padrão). "Ligado": quando o avisador de YouTube vê a sua live, ela faz a mesma entrada de "entra na live <link>", se não estiver em outra live e se você não a tiver tirado dessa live ("sai da live" vale também depois de um reinício). Avisa por DM ao entrar, ao sair e quando não consegue entrar. Na live ela escreve em público. Só vale com "Yui na live" ligado e com o ID do seu canal preenchido e conferido no YouTube.', reinicio: false, opcoes: ['off', 'ligado'], padrao: 'off' }),
  texto({ chave: 'YUI_LIVE_DONO_CANAL_ID', rotulo: 'ID do canal do dono no YouTube', grupo: 'Conversa', descricao: 'ID do seu canal no YouTube (começa com UC), para a Yui entrar na sua live.', detalhe: 'Tem 24 caracteres. Não é o @nome. Antes de usar, a Yui confere o ID no YouTube e manda por DM o nome do canal que achou; ID que não existe não é usado.', reinicio: false, max: 24, padrao: '', formato: /^(UC[\w-]{22})?$/ }),
  // Interpretador de intenção: lido a cada mensagem do dono, só pelo cérebro; vale na hora. `observar` só REGISTRA a comparação com as pré-rotas (nenhuma ação executada); `ativo` (Fase C) usa a IA para entender e responder só as CONSULTAS de leitura.
  opcao({ chave: 'YUI_INTERPRETADOR', rotulo: 'Entender pedidos com IA', grupo: 'Conversa', descricao: 'A IA entende as suas mensagens pessoais e responde consultas de agenda, lembretes, listas e outras.', detalhe: '"Desligado" (padrão). "Só observar": a IA interpreta em paralelo as suas mensagens pessoais (DM, painel e app; nunca voz nem terceiros) e a Yui apenas anota a comparação com o jeito atual em logs/interpretacao.jsonl (só o hash do texto), sem mudar nenhuma resposta. "Ativo": usa a IA para entender e responder as consultas de leitura (agenda, horários livres, tarefas, lembretes, listas, memória e clima), com confiança alta; com dúvida a Yui faz uma pergunta curta e nunca cria, muda nem apaga nada. Se a IA demorar (até 4 s) ou falhar, tudo segue como hoje. Gasta uma chamada curta de IA por mensagem (até 120 por hora).', reinicio: false, opcoes: ['off', 'observar', 'ativo'], padrao: 'off' }),
  opcao({ chave: 'YUI_LACO_DM', rotulo: 'Conferir antes de responder na DM', grupo: 'Conversa', descricao: 'Na sua DM, a Yui faz a tarefa por ferramenta e confere o resultado antes de responder.', detalhe: '"Ativo": um pedido com cara de tarefa (agenda, lembrete, tarefa, lista, memória, biblioteca) é feito por uma ferramenta da Yui, o resultado é conferido e, se falhar, ela tenta mais uma vez antes de responder; nunca diz que fez sem ter feito. "Desligado" (padrão): responde como antes. Vale na hora, sem reiniciar.', reinicio: false, opcoes: ['off', 'ativo'], padrao: 'off' }),
  opcao({ chave: 'YUI_FACHADA', rotulo: 'Nova central de decisões (em teste)', grupo: 'Conversa', descricao: 'Recurso em teste que só registra o que a Yui decidiria fazer, sem executar nada.', detalhe: '"Desligado" (padrão): nada é chamado. "Só observar": em paralelo, decide e registra o que faria (só resumos, sem o texto), sem executar nada nem atrasar a resposta. "Ativo": por enquanto igual a "Só observar"; ainda não executa. Vale na hora, sem reiniciar.', reinicio: false, opcoes: ['off', 'sombra', 'ativo'], padrao: 'off' }),
  // Fase E: lida na subida do cérebro (abre o tarefas.db e liga o tique de 60 s); os limites abaixo são lidos a cada tique (valem na hora).
  opcao({ chave: 'YUI_TAREFAS', rotulo: 'Tarefas persistentes', grupo: 'Conversa', descricao: 'Você cria objetivos e a Yui acompanha sozinha em segundo plano, depois da sua aprovação.', detalhe: '"Desligado" (padrão): nada roda e o banco das tarefas nem é aberto. "Só observar": você pode criar objetivos ("acompanha X", "fica de olho em Y"), e a Yui só anota o que faria. "Ativo": depois do seu "aprova objetivo N", a Yui segue sozinha, no fundo, só com as ferramentas de leitura aprovadas naquele objetivo (uma tarefa por vez por padrão, sempre pela camada de segurança); qualquer ação de impacto para e pede a sua decisão, e um bloqueio de permissão nunca é contornado. Comandos: "meus objetivos", "pausa/retoma/cancela objetivo N", "evidências do objetivo N". Vale depois de reiniciar.', reinicio: true, opcoes: ['off', 'observar', 'ativo'], padrao: 'off' }),
  opcao({ chave: 'YUI_TAREFAS_ENTREGA', rotulo: 'Tarefas: avisar o que o objetivo achou', grupo: 'Conversa', descricao: 'A Yui manda por DM o que o objetivo achou, quando for novidade.', detalhe: '"Desligado" (padrão): a Yui só avisa quando uma tarefa falha ou para. "Ativo" (só vale com as tarefas ativas): depois de cada rodada conferida, avisa a primeira vez ou quando o resultado mudou desde a última entrega. O aviso passa pelo filtro de avisos (silêncio e teto do dia) e é montado por código, sem IA. O texto do resultado nunca é guardado em disco, só uma marca dele. Vale na hora.', reinicio: false, opcoes: ['off', 'ativo'], padrao: 'off' }),
  inteiro({ chave: 'YUI_TAREFAS_RAM_MIN_MB', rotulo: 'Tarefas: RAM livre mínima (MB)', grupo: 'Conversa', descricao: 'Abaixo disso as tarefas de fundo pausam (a conversa continua) e voltam sozinhas quando a memória normaliza.', reinicio: false, min: 100, max: 4096, padrao: '400' }),
  inteiro({ chave: 'YUI_TAREFAS_CPU_MAX', rotulo: 'Tarefas: CPU máxima (%)', grupo: 'Conversa', descricao: 'Acima disso as tarefas de fundo são adiadas.', reinicio: false, min: 10, max: 100, padrao: '85' }),
  inteiro({ chave: 'YUI_TAREFAS_COTA_IA_DIA', rotulo: 'Tarefas: chamadas de IA de fundo por dia', grupo: 'Conversa', descricao: 'Esgotou, as tarefas que usam IA pausam até o dia seguinte. 0 = nenhuma tarefa usa IA.', reinicio: false, min: 0, max: 5000, padrao: '200' }),
  inteiro({ chave: 'YUI_TAREFAS_SIMULTANEAS', rotulo: 'Tarefas: quantas por vez', grupo: 'Conversa', descricao: 'Quantas tarefas de fundo podem rodar a cada minuto (1 a 3).', reinicio: false, min: 1, max: 3, padrao: '1' }),
  opcao({ chave: 'YUI_MEMORIA_V2', rotulo: 'Memória estendida', grupo: 'Conversa', descricao: 'Cada lembrança ganha origem e confiança, e dedução só vira fato com o seu "sim".', detalhe: '"Desligado" (padrão): a memória funciona como sempre. "Ativo": cada lembrança passa a ter origem, confiança e estado; "lembra que..." grava como fato ou preferência; inferências repetidas viram hipótese que só vira fato com o seu "sim"; senhas e credenciais nunca são guardadas; conflitos ficam "contestados" e aparecem no painel e no resumo. As colunas novas do banco existem nos dois modos (migração aditiva com cópia antes).', reinicio: false, opcoes: ['off', 'ativo'], padrao: 'off' }),
  opcao({ chave: 'YUI_APRENDIZADO', rotulo: 'Aprender pelo chat', grupo: 'Conversa', descricao: 'A Yui atualiza a sua memória e segue suas regras quando você diz "corrige" ou "lembra que".', detalhe: '"Desligado" (padrão): nada muda. "Ativo": na DM, no app e no Desktop, "corrige: meu X é Y" e "lembra que meu X é Y" atualizam a memória (o valor antigo vai para o histórico, ou a Yui pergunta se fica com o novo) e as suas regras passam a valer nas respostas. Só funciona com a "Memória estendida" ativa. Vale na hora, sem reiniciar.', reinicio: false, opcoes: ['off', 'ativo'], padrao: 'off' }),
  opcao({ chave: 'YUI_AUTOMELHORIA', rotulo: 'Automelhoria', grupo: 'Conversa', descricao: 'A Yui lê os próprios registros e propõe melhorias na DM; aprovar não executa nada.', detalhe: '"Desligado" (padrão): nada roda. "Só propor": lê os registros (entendimento de pedidos, decisões, auditoria, erros recorrentes) e lista "propostas de melhoria" na DM. O antigo "Ativo" foi retirado; um .env com "ativo" vale como "Só propor". Os comandos precisam das "Tarefas persistentes" ligadas. Vale depois de reiniciar.', reinicio: true, opcoes: ['off', 'propor'], padrao: 'off' }),
  opcao({ chave: 'YUI_FASE_D', rotulo: 'Ações com confirmação', grupo: 'Conversa', descricao: 'A Yui cria e muda lembretes, listas e notas; ações de impacto pedem o seu "sim".', detalhe: '"Desligado" (padrão): nada muda. "Ativo": pedidos seus de escrita (DM, painel e app; nunca voz, terceiros, citação ou mensagem encaminhada) para criar, remarcar ou cancelar lembretes, anotar ou tirar itens de lista e guardar ou apagar notas da memória passam pela camada de segurança: faltando um dado a Yui faz uma pergunta ("quando?"); ações simples são feitas, conferidas no armazenamento e podem ser desfeitas por 10 min ("desfaz"); ações de impacto (apagar todos os lembretes, esvaziar ou apagar uma lista, apagar toda a memória) só acontecem depois do seu "sim", vinculado àquele pedido exato (vale 10 min, uma vez).', reinicio: false, opcoes: ['off', 'ativo'], padrao: 'off' }),
  opcao({ chave: 'YUI_SYNC_OFFLINE', rotulo: 'Sincronização offline do app', grupo: 'Conversa', descricao: 'O app envia, ao reconectar, as ações simples que você fez sem conexão.', detalhe: '"Desligado" (padrão): nada muda (a sincronização não existe). "Ativo": o app, com a opção offline ligada nele, envia ações como criar, remarcar ou cancelar lembrete, anotar ou tirar item de lista e guardar ou apagar nota; a Yui aplica na ordem pela camada de segurança, sem duplicar, recusa o que conflita (ex.: lembrete já cancelado) e o app mostra o que não foi aplicado e por quê. Ações de impacto nunca entram pela fila offline.', reinicio: false, opcoes: ['off', 'ativo'], padrao: 'off' }),
  // Lida a CADA entrada na live, só pelo serviço da live (que roda no cérebro): vale na hora, sem reiniciar (a live que já está aberta continua como entrou).
  opcao({ chave: 'YUI_YOUTUBE_LEITURA', rotulo: 'Leitura do chat da live', grupo: 'Conversa', descricao: 'Como a Yui lê o chat da live: em fluxo, quase em tempo real, ou consultando de tempos em tempos.', detalhe: '"Em fluxo (quase tempo real)" (padrão): o YouTube empurra as mensagens quase em tempo real (cerca de 1 s); se o fluxo falhar, a Yui passa sozinha para a consulta. "Consulta periódica": só a consulta de tempos em tempos (a cada 15 s ou mais), a reserva de sempre. Vale na próxima vez que ela entrar numa live.', reinicio: false, opcoes: ['fluxo', 'consulta'], padrao: 'fluxo' }),
  bool({ chave: 'YUI_CONTINUIDADE', confirmar: ['true'], rotulo: 'Registrar projetos e decisões', grupo: 'Conversa', descricao: 'Na sua DM e no app, guarda projetos e decisões quando você pede, sempre perguntando antes.', reinicio: false, padrao: 'false' }),
  inteiro({ chave: 'YUI_HISTORICO_DIAS', confirmar: ['0'], rotulo: 'Guardar o registro de uso por (dias)', grupo: 'Conversa', descricao: 'Dias até apagar as perguntas e respostas do historico.txt. 0 guarda sem prazo.', detalhe: '0 desliga a limpeza.', reinicio: false, min: 0, max: 365, padrao: '7' }),
  // Letras de música por conversa (30/11/2026): lida a cada pedido pelo bot (a porta do Discord) e pela API do app (a pré-rota e a ferramenta do Desktop), então vale na hora.
  opcao({ chave: 'YUI_LETRAS', rotulo: 'Letras de música por conversa', grupo: 'Conversa', descricao: 'A Yui busca a letra de uma música quando você pede na conversa.', detalhe: 'Ativo (padrão): pedidos como "qual a letra de ..." ou "me manda a letra da música ..." buscam no LRCLIB (serviço público e gratuito, sem chave; só o texto da busca sai). Na DM e no app a letra vem inteira; num canal de servidor, vale o ajuste "Letras num canal de servidor". Desligado: a Yui deixa de buscar letras (o pedido segue o caminho de antes) e a ferramenta do Yui Desktop some.', reinicio: false, opcoes: ['ativo', 'off'], padrao: 'ativo' }),
  // Letras num canal de servidor (12/12/2026, pedido do Braga): lida a cada pedido pela porta do Discord (bot), então vale na hora.
  opcao({ chave: 'YUI_LETRAS_SERVIDOR', rotulo: 'Letras num canal de servidor', grupo: 'Conversa', descricao: 'Onde sai a letra pedida num servidor: no próprio canal, à vista de todos, ou na DM de quem pediu.', detalhe: 'No canal (padrão): a letra vai inteira ali mesmo. Na DM de quem pediu: a letra não é publicada no canal; vai na DM da pessoa e o canal só recebe o aviso. A live, a voz e o rádio nunca recebem letra.', reinicio: false, opcoes: ['canal', 'dm'], padrao: 'canal' }),
  opcao({ chave: 'YUI_PESQUISA_POR_INTENCAO', rotulo: 'Pesquisar sozinha quando a pergunta pede', grupo: 'Conversa', descricao: 'Onde a Yui pesquisa sozinha quando a pergunta pede.', detalhe: '"Nunca"; "Só nos servidores"; "Nos servidores e na sua DM" (a DM ainda depende da pesquisa privada liberada no arquivo de configuração do servidor).', reinicio: false, opcoes: ['off', 'servidor', 'dono'], padrao: 'dono' }),
  bool({ chave: 'YUI_RESEARCH_ENABLED', rotulo: 'Agente de pesquisa na web', grupo: 'Conversa', descricao: 'A Yui pesquisa na web, lê as páginas e responde citando as fontes.', detalhe: 'Desligado, volta o jeito antigo da busca (uma resposta simples sobre os resultados), sem reconhecer o pedido antes de chamar a IA e sem transformar um "vou pesquisar" em pesquisa.', reinicio: false, padrao: 'true' }),
  bool({ chave: 'YUI_MEMORY_ENABLED', confirmar: ['false'], rotulo: 'Memória por usuário', grupo: 'Conversa', descricao: 'Guarda o que cada pessoa conta e usa nas respostas. ATENÇÃO: desligado, para de usar e guardar.', detalhe: 'Desligar não apaga nada: as lembranças ficam guardadas, sem uso.', reinicio: false, padrao: 'false' }),
  bool({ chave: 'YUI_LISTS_ENABLED', rotulo: 'Listas pessoais pela conversa', grupo: 'Conversa', descricao: '"anota na lista de compras: leite", "mostra a lista de compras". Cada pessoa só mexe nas próprias listas.', reinicio: false, padrao: 'true' }),
  bool({ chave: 'YUI_REMINDERS_ENABLED', rotulo: 'Lembretes pela conversa', grupo: 'Conversa', descricao: 'Lembretes pela conversa, como "me lembra amanhã às 9h de ..." e "meus lembretes".', detalhe: 'Desligado, a conversa não cria nem muda lembretes; os já marcados continuam chegando.', reinicio: false, padrao: 'true' }),
  bool({ chave: 'YUI_CLIMA', rotulo: 'Consulta de clima e previsão', grupo: 'Conversa', descricao: 'Responde perguntas de tempo e previsão consultando o Open-Meteo.', reinicio: false, padrao: 'true' }),
  // Monitores, alertas e relatório matinal
  bool({ chave: 'YUI_MONITORES', rotulo: 'Monitores de busca ("me avisa quando...")', grupo: 'Monitores', descricao: 'Gasta cota de busca e avisa só você, por DM. Exige a parte que pensa separada do Discord.', reinicio: true, padrao: 'false' }),
  inteiro({ chave: 'YUI_MONITORES_MS', rotulo: 'Conferir monitores a cada (milissegundos)', grupo: 'Monitores', descricao: 'De quanto em quanto tempo os monitores são conferidos (600000 = 10 minutos).', detalhe: 'Ao mudar, só o intervalo é trocado, sem reiniciar (ligar ou desligar os monitores ainda pede reinício).', reinicio: false, min: 60000, max: 86400000, padrao: '600000' }),
  inteiro({ chave: 'YUI_MONITORES_RESERVA', rotulo: 'Cota de busca reservada à conversa (%)', grupo: 'Monitores', descricao: 'Parte da cota por hora que os monitores nunca usam.', reinicio: false, min: 0, max: 90, padrao: '10' }),
  bool({ chave: 'YUI_ALERTS', confirmar: ['false'], rotulo: 'Avisos de erro por DM', grupo: 'Alertas', descricao: 'Desligar faz a Yui parar de avisar você quando algo dá errado.', reinicio: false, padrao: 'true' }),
  inteiro({ chave: 'YUI_ALERTS_COOLDOWN_MINUTES', rotulo: 'Intervalo para repetir o mesmo aviso (minutos)', grupo: 'Alertas', descricao: 'Evita receber o mesmo aviso em sequência. Vale no próximo aviso, sem reiniciar.', reinicio: false, min: 1, max: 1440, padrao: '30' }),
  bool({ chave: 'YUI_ALERTAS_EVENTOS', rotulo: 'Alertas de disco, memória e internet', grupo: 'Alertas', descricao: 'Avisa por DM sobre disco, memória, internet e quando a Yui é religada depois de uma queda.', detalhe: 'Precisa dos avisos de erro ligados. Ao mudar, só a conferência é religada, sem reiniciar.', reinicio: false, padrao: 'false' }),
  inteiro({ chave: 'YUI_ALERTAS_EVENTOS_MS', rotulo: 'Conferir o computador a cada (milissegundos)', grupo: 'Alertas', descricao: '300000 = 5 minutos. Ao mudar, só a conferência é religada, sem reiniciar.', reinicio: false, min: 60000, max: 86400000, padrao: '300000' }),
  inteiro({ chave: 'YUI_ALERTA_DISCO_GB', rotulo: 'Avisar com disco livre abaixo de (GB)', grupo: 'Alertas', descricao: '0 desliga essa verificação. Vale na próxima conferência, sem reiniciar.', reinicio: false, min: 0, max: 10000, padrao: '5' }),
  inteiro({ chave: 'YUI_ALERTA_RAM_MB', rotulo: 'Avisar com memória livre abaixo de (MB)', grupo: 'Alertas', descricao: '0 desliga essa verificação. Vale na próxima conferência, sem reiniciar.', reinicio: false, min: 0, max: 1000000, padrao: '400' }),
  inteiro({ chave: 'YUI_ALERTA_RAM_MIN', rotulo: 'Minutos de memória baixa antes de avisar', grupo: 'Alertas', descricao: 'Um pico curto não gera aviso. Vale na próxima conferência, sem reiniciar.', reinicio: false, min: 0, max: 1440, padrao: '5' }),
  texto({ chave: 'YUI_ALERTA_INTERNET_ALVO', rotulo: 'Endereço para testar a internet', grupo: 'Alertas', descricao: 'Endereço usado para testar a internet, com porta opcional. Vazio não testa.', detalhe: 'Formato: endereço ou endereço:porta (porta padrão 443). Só abre a conexão, sem enviar nada. Vale na próxima conferência, sem reiniciar.', reinicio: false, max: 259, padrao: '', formato: /^[A-Za-z0-9][A-Za-z0-9.-]{0,252}(?::\d{1,5})?$/, validar: (v) => { const porta = v.includes(':') ? Number(v.split(':')[1]) : 443; if (porta < 1 || porta > 65535) throw new Error('porta'); } }),
  opcao({ chave: 'YUI_AVISOS_FILTRO', rotulo: 'Avisos na hora certa', grupo: 'Alertas', descricao: 'Segura os avisos no horário silencioso e acima do teto do dia, para enviar depois.', detalhe: '"Só observar" só registra no log o que seria feito. "Ligado" segura de verdade e envia depois. "Desligado" envia tudo na hora.', reinicio: false, opcoes: ['off', 'observar', 'ligar'], padrao: 'off' }),
  texto({ chave: 'YUI_SILENCIO', rotulo: 'Horário silencioso', grupo: 'Alertas', descricao: 'Hora de início e de fim, como 23-07, no seu fuso.', reinicio: false, max: 5, padrao: '23-07', formato: /^(?:[01]?\d|2[0-3])-(?:[01]?\d|2[0-3])$/ }),
  opcao({ chave: 'YUI_AVISOS_AGRUPAR', rotulo: 'Avisos agrupados', grupo: 'Alertas', descricao: 'Junta os avisos de rotina num resumo periódico; o que é urgente sai na hora.', detalhe: '"Desligado" (padrão): nada muda. "Ativo": uma mensagem só, fora do horário silencioso; exceções (risco, bloqueio, falha, prazo, críticos e lembretes com hora) saem na hora.', reinicio: false, opcoes: ['off', 'ativo'], padrao: 'off' }),
  inteiro({ chave: 'YUI_AVISOS_RESUMO_MIN', rotulo: 'Intervalo do resumo de avisos (min)', grupo: 'Alertas', descricao: 'Com os avisos agrupados ligados: de quanto em quanto tempo sai o resumo das rotinas (se houver algo).', reinicio: false, min: 5, max: 1440, padrao: '120' }),
  inteiro({ chave: 'YUI_AVISOS_POR_DIA', rotulo: 'Teto de avisos por dia', grupo: 'Alertas', descricao: 'Avisos importantes e informativos.', reinicio: false, min: 0, max: 100, padrao: '8' }),
  bool({ chave: 'YUI_MORNING_REPORT', rotulo: 'Resumo do dia por DM', grupo: 'Relatório', descricao: 'DM diária com lembretes, pendências e a saúde da Yui.', detalhe: 'Com o Google conectado, traz também a agenda e as tarefas de hoje. Desligado, volta o relatório só de saúde. Ao mudar, a agenda do dia é refeita na hora, sem reiniciar.', reinicio: false, padrao: 'true' }),
  inteiro({ chave: 'YUI_MORNING_REPORT_HOUR', rotulo: 'Hora do resumo do dia', grupo: 'Relatório', descricao: 'No seu fuso horário. Ao mudar, a agenda do dia é refeita na hora, sem reiniciar.', reinicio: false, min: 0, max: 23, padrao: '8' }),
  bool({ chave: 'YUI_HEALTH_REPORT', rotulo: 'Relatório de saúde diário', grupo: 'Relatório', descricao: 'Uma DM por dia com o estado da Yui. Só vale com o resumo do dia desligado.', detalhe: 'Mostra memória, disco, erros e reconexões. Ao mudar, a agenda do dia é refeita na hora, sem reiniciar.', reinicio: false, padrao: 'true' }),
  // Ajustes finos da voz (o texto sensível na nuvem e a lista de provedores continuam só no .env)
  bool({ chave: 'YUI_TTS_ENABLED', rotulo: 'Yui fala na call', grupo: 'Voz', descricao: 'Desligado, a Yui responde só por texto. Ao mudar, só a voz é religada, depois de a fala em curso terminar.', reinicio: false, padrao: 'true' }),
  texto({ chave: 'YUI_TTS_OMNIROUTE_MODELO', rotulo: 'Modelo de voz no OmniRoute', grupo: 'Voz', descricao: 'Nome do modelo de voz, exatamente como o OmniRoute mostra.', detalhe: 'Ao mudar, só a voz é religada, depois de a fala em curso terminar.', reinicio: false, max: 120, padrao: 'google/gemini-3.8-flash-tts', formato: /^[A-Za-z0-9][\w.:@/-]{0,119}$/ }),
  texto({ chave: 'YUI_TTS_OMNIROUTE_VOZ', rotulo: 'Voz no OmniRoute', grupo: 'Voz', descricao: 'Por exemplo Leda, Kore ou Aoede. Ao mudar, só a voz é religada, depois de a fala em curso terminar.', reinicio: false, max: 80, padrao: 'Leda', formato: /^[A-Za-z0-9][\w.:@/-]{0,79}$/ }),
  inteiro({ chave: 'YUI_TTS_OMNIROUTE_TETO_DIA', rotulo: 'Máximo de falas por dia no OmniRoute', grupo: 'Voz', descricao: 'Cada frase falada conta uma. Ao mudar, só a voz é religada, depois de a fala em curso terminar.', reinicio: false, min: 1, max: 100000, padrao: '400' }),
  inteiro({ chave: 'YUI_TTS_OMNIROUTE_TIMEOUT_MS', rotulo: 'Prazo da voz no OmniRoute (milissegundos)', grupo: 'Voz', descricao: 'Passou disso, a próxima voz da fila assume. Ao mudar, só a voz é religada, depois de a fala em curso terminar.', reinicio: false, min: 2000, max: 60000, padrao: '10000' }),
  texto({ chave: 'YUI_TTS_AZURE_VOICE', rotulo: 'Voz do Azure', grupo: 'Voz', descricao: 'Nome da voz do Azure.', detalhe: 'Por exemplo pt-BR-ThalitaMultilingualNeural. Ao mudar, só a voz é religada, depois de a fala em curso terminar.', reinicio: false, max: 80, padrao: 'pt-BR-ThalitaMultilingualNeural', formato: /^[a-z]{2,3}-[A-Z]{2}-[A-Za-z]{2,60}Neural$/ }),
  texto({ chave: 'YUI_TTS_EDGE_VOICE', rotulo: 'Voz do Edge', grupo: 'Voz', descricao: 'Por exemplo pt-BR-FranciscaNeural. Ao mudar, só a voz é religada, depois de a fala em curso terminar.', reinicio: false, max: 80, padrao: 'pt-BR-FranciscaNeural', formato: /^[a-z]{2,3}-[A-Z]{2}-[A-Za-z]{2,60}Neural$/ }),
  inteiro({ chave: 'YUI_TTS_SAPI_RATE', rotulo: 'Velocidade da voz do Windows', grupo: 'Voz', descricao: 'Negativo fala mais devagar. Ao mudar, só a voz é religada, depois de a fala em curso terminar.', reinicio: false, min: -10, max: 10, padrao: '0' }),
  inteiro({ chave: 'YUI_TTS_MAX_CHARS', rotulo: 'Caracteres falados por resposta', grupo: 'Voz', descricao: 'O resto fica só no texto. Ao mudar, só a voz é religada, depois de a fala em curso terminar.', reinicio: false, min: 60, max: 600, padrao: '220' }),
  inteiro({ chave: 'YUI_TTS_MAX_SENTENCES', rotulo: 'Frases faladas por resposta', grupo: 'Voz', descricao: 'No máximo quantas frases ela fala. Ao mudar, só a voz é religada, depois de a fala em curso terminar.', reinicio: false, min: 1, max: 6, padrao: '3' }),
  inteiro({ chave: 'YUI_TTS_MAX_SENTENCE_CHARS', rotulo: 'Caracteres por frase falada', grupo: 'Voz', descricao: 'Limite de tamanho de cada frase. Ao mudar, só a voz é religada, depois de a fala em curso terminar.', reinicio: false, min: 60, max: 400, padrao: '160' }),
  inteiro({ chave: 'YUI_TTS_MAX_SECONDS', rotulo: 'Segundos de fala por resposta', grupo: 'Voz', descricao: 'Tempo máximo falando. Ao mudar, só a voz é religada, depois de a fala em curso terminar.', reinicio: false, min: 5, max: 60, padrao: '25' }),
  inteiro({ chave: 'YUI_TTS_USER_GAP_SECONDS', rotulo: 'Intervalo entre falas para a mesma pessoa (segundos)', grupo: 'Voz', descricao: 'Protege contra abuso e eco. Ao mudar, só a voz é religada, depois de a fala em curso terminar.', reinicio: false, min: 0, max: 120, padrao: '6' }),
  inteiro({ chave: 'YUI_TTS_USER_PER_MIN', rotulo: 'Falas por minuto por pessoa', grupo: 'Voz', descricao: 'Limite contra abuso. Ao mudar, só a voz é religada, depois de a fala em curso terminar.', reinicio: false, min: 1, max: 60, padrao: '5' }),
  inteiro({ chave: 'YUI_TTS_GUILD_PER_MIN', rotulo: 'Falas por minuto por servidor', grupo: 'Voz', descricao: 'Limite contra abuso. Ao mudar, só a voz é religada, depois de a fala em curso terminar.', reinicio: false, min: 1, max: 120, padrao: '8' }),
  inteiro({ chave: 'YUI_TTS_GLOBAL_PER_MIN', rotulo: 'Falas por minuto no total', grupo: 'Voz', descricao: 'Limite contra abuso. Ao mudar, só a voz é religada, depois de a fala em curso terminar.', reinicio: false, min: 1, max: 240, padrao: '12' }),
  bool({ chave: 'YUI_TTS_BARGE_IN', rotulo: 'Parar de falar quando alguém interrompe', grupo: 'Voz', descricao: 'A Yui se cala quando alguém fala por cima. Ao mudar, só a voz é religada, depois de a fala em curso terminar.', reinicio: false, padrao: 'true' }),
  opcao({ chave: 'YUI_VOZ_REENTRAR', rotulo: 'Voltar sozinha para a call depois de uma queda', grupo: 'Voz', descricao: 'Se a Yui cair da call por problema de rede, ela tenta voltar sozinha.', detalhe: 'Desligado (padrão): ela só avisa. Ativo: tenta voltar para o mesmo canal até 3 vezes (esperando 2, 5 e 10 segundos), só se ainda houver alguém na call, e avisa numa linha curta. Se alguém a tirar da call, se o canal sumir ou se faltar permissão, ela não volta. Sair pelo comando ou por inatividade cancela a volta.', reinicio: false, opcoes: ['off', 'ativo'], padrao: 'off' }),
  inteiro({ chave: 'YUI_TTS_BARGE_IN_MS', rotulo: 'Fala que conta como interrupção (milissegundos)', grupo: 'Voz', descricao: 'Quanto tempo de fala por cima conta como interrupção. Valores baixos param com qualquer ruído.', detalhe: 'Ao mudar, só a voz é religada, depois de a fala em curso terminar.', reinicio: false, min: 200, max: 5000, padrao: '800' }),
  // Mídia e avisos (os tetos começam em 1: "sem limite" continua só no .env)
  inteiro({ chave: 'YUI_DL_MAX_MINUTES', rotulo: 'Duração máxima de download (minutos)', grupo: 'Mídia', descricao: 'Não vale para o Modo Rádio nem para o Spotify.', reinicio: false, min: 1, max: 1440, padrao: '20' }),
  inteiro({ chave: 'YUI_DL_MAX_FILESIZE_MB', rotulo: 'Tamanho máximo de download (MB)', grupo: 'Mídia', descricao: 'Arquivos maiores são recusados.', reinicio: false, min: 1, max: 10240, padrao: '200' }),
  inteiro({ chave: 'YUI_DL_TIMEOUT_SECONDS', rotulo: 'Tempo máximo de um download (segundos)', grupo: 'Mídia', descricao: 'Passou disso, o download é cancelado.', reinicio: false, min: 30, max: 3600, padrao: '300' }),
  inteiro({ chave: 'YUI_DL_MAX_CONCURRENT', rotulo: 'Downloads ao mesmo tempo', grupo: 'Mídia', descricao: 'O dono nunca é barrado por esse teto.', reinicio: false, min: 1, max: 50, padrao: '3' }),
  inteiro({ chave: 'YUI_UPLOAD_LIMIT_MB', rotulo: 'Limite de anexo do Discord (MB)', grupo: 'Mídia', descricao: 'Acima do que o Discord aceita, o envio falha.', reinicio: false, min: 1, max: 100, padrao: '10' }),
  inteiro({ chave: 'YUI_IMAGE_PER_HOUR', rotulo: 'Imagens por pessoa por hora', grupo: 'Mídia', descricao: 'O dono não tem limite.', reinicio: false, min: 1, max: 100, padrao: '6' }),
  // Lacunas do painel, item 11: lida a cada pedido só pela API (a pré-rota e a ferramenta de imagem do chat, src/core/imagemDoApp.js), então vale na hora.
  bool({ chave: 'YUI_APP_IMAGEM', rotulo: 'Gerar imagem pelo Chat do app', grupo: 'Mídia', descricao: 'Pedidos como "gera uma imagem de um gato" no chat do app viram imagem.', detalhe: 'Valem o mesmo filtro de conteúdo e o mesmo limite por hora do Discord. A imagem chega por um link curto que vence em minutos.', reinicio: false, padrao: 'false' }),
  // Artes melhores (27/12/2026): lida a cada pedido de imagem só pelo bot (a fila do imageHandler.js e a Porta I do llmHandler.js), então vale na hora.
  // Pede confirmação porque, ligada, o token do Hugging Face passa a ser enviado também aos dois Spaces oficiais (src/handlers/imageHandler.js, SPACES_COM_TOKEN).
  bool({ chave: 'YUI_ARTES', confirmar: ['true'], rotulo: 'Artes melhores (gerador novo, formato e ajustes)', grupo: 'Mídia', descricao: 'Imagens melhores, com texto na arte e formato certo; a cota grátis dá menos de 10 artes por dia.', detalhe: 'Desligada (padrão): as imagens saem como sempre. Ligada: a Yui tenta primeiro os geradores Z-Image-Turbo e FLUX.2 klein do Hugging Face, identificada com o token do Hugging Face que já está configurado (entre os geradores hospedados em Spaces, o token só vai para esses dois oficiais), e eles escrevem texto na arte, inclusive com acento; o formato segue o tipo de arte (banner e wallpaper deitados, pôster em pé, avatar quadrado); e, logo depois de uma arte, "refaz" e "muda o fundo pra azul" reaproveitam o pedido anterior. A cota gratuita da conta é pequena: cada arte reserva de 60 a 95 segundos de GPU, o que dá menos de 10 artes por dia. Sem o token, ou quando a cota do dia acaba, valem os geradores de sempre (mais simples), e o cartão da arte avisa.', reinicio: false, padrao: 'false' }),
  bool({ chave: 'YUI_MUSICA_MANTER_CARTAO', rotulo: 'Manter o cartão da música junto do arquivo', grupo: 'Mídia', descricao: 'Depois do download, mantém o cartão com capa, artista e álbum junto do arquivo de música.', detalhe: 'Desligado, fica só o texto e o arquivo.', reinicio: false, padrao: 'true' }),
  inteiro({ chave: 'YUI_YT_LIVE_AUTO_EDIT_MIN', rotulo: 'Janela para editar o aviso de transmissão (minutos)', grupo: 'Mídia', descricao: 'Tempo em que o aviso ainda é atualizado sozinho.', reinicio: false, min: 5, max: 1440, padrao: '120' }),
  inteiro({ chave: 'YOUTUBE_INTERVAL_MINUTES', rotulo: 'Conferir o YouTube a cada (minutos)', grupo: 'Mídia', descricao: 'Intervalos curtos gastam mais cota da API. Ao mudar, só essa checagem é reagendada, sem reiniciar.', reinicio: false, min: 1, max: 59, padrao: '5' }),
  inteiro({ chave: 'TWITCH_INTERVAL_MINUTES', rotulo: 'Conferir a Twitch a cada (minutos)', grupo: 'Mídia', descricao: 'Entre 1 e 2 minutos é o recomendado. Ao mudar, só essa checagem é reagendada, sem reiniciar.', reinicio: false, min: 1, max: 59, padrao: '2' }),
  bool({ chave: 'YTDLP_AUTO_UPDATE', rotulo: 'Atualizar o yt-dlp sozinho', grupo: 'Mídia', descricao: 'Mantém o programa de download em dia. Ao mudar, a atualização automática liga ou desliga sem reiniciar.', reinicio: false, padrao: 'true' }),
  inteiro({ chave: 'YTDLP_UPDATE_HOUR', rotulo: 'Hora da atualização do yt-dlp', grupo: 'Mídia', descricao: 'Escolha um horário de pouco uso. Vale sem reiniciar: a hora é conferida a cada checagem.', reinicio: false, min: 0, max: 23, padrao: '4' }),
]);

const POR_CHAVE = new Map(CATALOGO.map((c) => [c.chave, c]));
const SEGREDO_RE = /^[\x21-\x2b\x2d-\x7e]{10,512}$/; // ASCII visível, sem espaço e sem vírgula
const CONTROLE_RE = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]');

const arquivo = () => process.env.YUI_PAINEL_CONFIG_FILE || path.join(process.cwd(), 'secrets', 'painel-config.json');

export function edicaoLigada(env = process.env) {
  return String(env.YUI_PAINEL_CONFIG_EDIT ?? 'true').trim().toLowerCase() !== 'false';
}

// `versoes`: um número por ajuste que só cresce (correção C5 do parecer da Liz, docs/fases/PLANO_LACUNAS_PAINEL_CORRECOES.md). Cada gravação e cada remoção
// sobem o número; a remoção NÃO zera (o número continua no arquivo). Quem edita manda a versão que viu; se outro (o painel web ou o Discord) gravou
// no meio, a gravação é recusada com 409 e nada é sobrescrito sem ninguém ver.
const vazio = () => ({ version: 1, valores: {}, alteradoEm: {}, versoes: {} });

// ── Proteção em repouso (DPAPI do Windows) ──────────────────────────────────────────────────
const ESCOPO_DPAPI = 'CurrentUser';
const windowsPowerShell = () => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
function dpapi(modo, entrada) {
  // O texto vai pela ENTRADA PADRÃO do PowerShell (nunca na linha de comando nem no ambiente); a saída é só base64 (proteger) ou o texto (abrir).
  const script = PREPARO_DPAPI + (modo === 'proteger'
    ? "$b = [Text.Encoding]::UTF8.GetBytes([Console]::In.ReadToEnd()); [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($b, $null, '" + ESCOPO_DPAPI + "'))"
    : "$b = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($b, $null, '" + ESCOPO_DPAPI + "'))");
  return execFileSync(windowsPowerShell(), ['-NoProfile', '-NonInteractive', '-Command', script], { input: entrada, encoding: 'utf8', windowsHide: true, timeout: 20_000, stdio: ['pipe', 'pipe', 'ignore'] }).trim();
}
/** O protetor padrão (DPAPI, só no Windows). Injetável para teste: { proteger(texto) -> texto, abrir(texto) -> texto }. */
const protetorDpapi = { rotulo: 'dpapi-' + ESCOPO_DPAPI.toLowerCase(), proteger: (s) => dpapi('proteger', s), abrir: (s) => dpapi('abrir', s) };
let protetor = protetorDpapi;
export function usarProtetorParaTeste(p) { protetor = p ?? protetorDpapi; }

export function protecaoLigada(env = process.env) {
  return String(env.YUI_PAINEL_CONFIG_DPAPI ?? 'false').trim().toLowerCase() === 'true';
}

function conteudoProtegido(estado) {
  return JSON.stringify({ valores: estado.valores, alteradoEm: estado.alteradoEm, versoes: estado.versoes }, null, 2);
}
function serializar(estado, env = process.env) {
  if (!protecaoLigada(env)) return JSON.stringify({ version: 1, valores: estado.valores, alteradoEm: estado.alteradoEm, versoes: estado.versoes }, null, 2);
  return JSON.stringify({ version: 2, protecao: protetor.rotulo, dados: protetor.proteger(conteudoProtegido(estado)) }, null, 2);
}

function limparEstado(raw) {
  const valores = {};
  const alteradoEm = {};
  for (const [k, v] of Object.entries(raw?.valores ?? {})) {
    if (!POR_CHAVE.has(k) || typeof v !== 'string') continue;
    valores[k] = v;
    const quando = raw?.alteradoEm?.[k];
    if (typeof quando === 'string' && !Number.isNaN(Date.parse(quando))) alteradoEm[k] = new Date(quando).toISOString();
  }
  const versoes = {};
  for (const [k, n] of Object.entries(raw?.versoes ?? {})) {
    if (POR_CHAVE.has(k) && Number.isSafeInteger(n) && n > 0) versoes[k] = n;
  }
  return { version: 1, valores, alteradoEm, versoes };
}

/** A frase do 409 (a mesma no painel web e no Discord). */
export const TEXTO_VERSAO_MUDOU = 'Esse ajuste mudou enquanto você editava (no painel web ou no Discord). Confira o valor atual e salve de novo';

/** A versão atual de um ajuste (0 = nunca gravado pelo painel nem pelo Discord). */
const versaoDe = (estado, chave) => estado.versoes?.[chave] ?? 0;

/**
 * Confere a versão que a tela viu. Sem versão (`undefined`/`null`): não confere (pedidos antigos e scripts). Com versão: precisa ser a atual,
 * senão 409. A conferência e a gravação acontecem juntas, no mesmo passo síncrono (ler, conferir e gravar sem nada no meio).
 */
function conferirVersao(estado, chave, versao) {
  if (versao === undefined || versao === null) return;
  const n = typeof versao === 'string' && /^\d{1,15}$/.test(versao) ? Number(versao) : versao;
  if (!Number.isSafeInteger(n) || n < 0) throw new PainelConfigError(400, 'Versão do ajuste inválida.');
  if (n !== versaoDe(estado, chave)) throw new PainelConfigError(409, TEXTO_VERSAO_MUDOU);
}

/**
 * Lê o arquivo: { estado, situacao: 'ok' | 'ausente' | 'ilegivel' }. 'ilegivel' = existe mas não abre (JSON quebrado, protegido por outra conta ou máquina): NUNCA se sobrescreve.
 * O ilegível traz o `motivo`: 'conteudo' (o arquivo está estragado: tentar de novo não adianta), 'protecao' (a DPAPI não abriu ou não respondeu no prazo) ou 'leitura' (o disco não deixou ler).
 */
export function lerCofre() {
  let texto;
  try { texto = fs.readFileSync(arquivo(), 'utf8'); } catch (e) { return e?.code === 'ENOENT' ? { estado: vazio(), situacao: 'ausente' } : { estado: vazio(), situacao: 'ilegivel', motivo: 'leitura' }; }
  let motivo = 'conteudo';
  try {
    let raw = JSON.parse(texto.replace(/^\uFEFF/, ''));
    if (raw?.version === 2) {
      motivo = 'protecao';
      const aberto = protetor.abrir(String(raw.dados ?? ''));
      motivo = 'conteudo';
      raw = JSON.parse(aberto);
    }
    return { estado: limparEstado(raw), situacao: 'ok' };
  } catch {
    return { estado: vazio(), situacao: 'ilegivel', motivo };
  }
}

export function carregar() {
  return lerCofre().estado;
}

function gravarArquivoRestrito(file, conteudo) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, conteudo, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function gravar(estado, env = process.env) {
  const file = arquivo();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const conteudo = serializar(estado, env); // se a proteção falhar, lança ANTES de mexer em qualquer arquivo
  if (fs.existsSync(file)) {
    // A cópia de segurança guarda os bytes do arquivo anterior (protegidos, se eram) e também nasce restrita.
    try { gravarArquivoRestrito(`${file}.bak`, fs.readFileSync(file)); } catch { /* a cópia de segurança nunca impede a gravação */ }
  }
  gravarArquivoRestrito(file, conteudo);
}

/** Estado para ALTERAR: recusa quando o cofre existe e não abre (não pode ser sobrescrito às cegas). */
function estadoParaAlterar() {
  const { estado, situacao } = lerCofre();
  if (situacao === 'ilegivel') throw new PainelConfigError(409, 'O cofre de configuração existe mas não abriu (arquivo quebrado ou protegido por outra conta). Nada foi alterado; confira o arquivo e a cópia .bak antes de continuar.');
  return estado;
}

/** Valida e normaliza um valor pelo tipo do item. Lança PainelConfigError(400) sem NUNCA repetir o valor na mensagem. */
export function validarValor(item, bruto) {
  if (bruto === undefined || bruto === null) throw new PainelConfigError(400, `${item.rotulo}: informe um valor.`);
  const s = typeof bruto === 'boolean' || typeof bruto === 'number' ? String(bruto) : String(bruto);
  switch (item.tipo) {
    case 'segredo':
      if (!SEGREDO_RE.test(s)) throw new PainelConfigError(400, `${item.rotulo}: a chave deve ter de 10 a 512 caracteres visíveis, sem espaço e sem vírgula.`);
      return s;
    case 'bool': {
      const v = s.trim().toLowerCase();
      if (v !== 'true' && v !== 'false') throw new PainelConfigError(400, `${item.rotulo}: use ligado ou desligado.`);
      return v;
    }
    case 'int': {
      const t = s.trim();
      if (!/^-?\d{1,9}$/.test(t)) throw new PainelConfigError(400, `${item.rotulo}: use um número inteiro.`);
      const n = Number(t);
      if (n < item.min || n > item.max) throw new PainelConfigError(400, `${item.rotulo}: use um número de ${item.min} a ${item.max}.`);
      return String(n);
    }
    case 'decimal': {
      const casas = Number.isInteger(item.casas) && item.casas > 0 ? item.casas : 2;
      const t = s.trim().replace(',', '.');
      if (!new RegExp(`^-?\\d{1,6}(?:\\.\\d{1,${casas}})?$`).test(t)) throw new PainelConfigError(400, `${item.rotulo}: use um número com até ${casas} casas depois da vírgula.`);
      const n = Number(t);
      if (n < item.min || n > item.max) throw new PainelConfigError(400, `${item.rotulo}: use um número de ${item.min} a ${item.max}.`);
      return String(n);
    }
    case 'enum': {
      const v = s.trim();
      if (!item.opcoes.includes(v)) throw new PainelConfigError(400, `${item.rotulo}: escolha uma destas opções: ${item.opcoes.join(', ')}.`);
      return v;
    }
    default: { // texto
      const t = s.trim();
      if (CONTROLE_RE.test(s)) throw new PainelConfigError(400, `${item.rotulo}: o texto não pode ter quebra de linha nem caractere de controle.`);
      if (t.length > (item.max ?? 200)) throw new PainelConfigError(400, `${item.rotulo}: no máximo ${item.max ?? 200} caracteres.`);
      if (item.formato && t && !item.formato.test(t)) throw new PainelConfigError(400, `${item.rotulo}: formato inválido.`);
      if (item.validar && t) { try { item.validar(t); } catch (e) { if (e instanceof PainelConfigError) throw e; throw new PainelConfigError(400, `${item.rotulo}: valor inválido.`); } }
      return item.normalizar && t ? item.normalizar(t) : t;
    }
  }
}

// ── Aplicação em process.env ───────────────────────────────────────────────────────────────
/** O valor que a variável tinha ANTES de o painel mexer (o que veio do .env ou do ambiente), para devolvê-lo quando o item sair do painel. */
const originais = new Map();

/** Para cada ambiente, o conteúdo do arquivo do cofre já aplicado (evita abrir de novo, com a DPAPI, um cofre que não mudou). */
const aplicado = new WeakMap();
/** A última abertura que falhou, por ambiente: { texto, em }. Evita repetir o PowerShell a cada aviso ou reconexão. */
const falhou = new WeakMap();
export const ESPERA_FALHA_MS = 5 * 60_000;
/** O texto cru do arquivo ('' = não existe; null = não deu para ler). Não decifra nada. */
function textoDoCofre() {
  try { return fs.readFileSync(arquivo(), 'utf8'); } catch (e) { return e?.code === 'ENOENT' ? '' : null; }
}

function aplicarValores(env, valores, itens) {
  const mudaram = [];
  for (const { chave } of itens) {
    const antes = env[chave];
    if (Object.hasOwn(valores, chave)) {
      if (!originais.has(chave)) originais.set(chave, env[chave]);
      env[chave] = valores[chave];
    } else if (originais.has(chave)) {
      const o = originais.get(chave);
      if (o === undefined) delete env[chave]; else env[chave] = o;
      originais.delete(chave);
    }
    if (env[chave] !== antes) mudaram.push(chave);
  }
  return mudaram;
}

/**
 * Coloca os valores do painel em process.env (o do painel vence o do .env); o que saiu do painel volta ao valor original. Idempotente; nunca lança.
 * `emExecucao`: a mudança veio com o processo já rodando; os itens `soNaSubida` ficam como estão até reiniciar.
 * `leitura`: o cofre que quem chama acabou de ler (a subida), para não abrir de novo com a DPAPI.
 */
export function aplicarPainelConfig(env = process.env, { emExecucao = false, leitura = null } = {}) {
  try {
    const texto = textoDoCofre();
    const { estado, situacao } = leitura ?? lerCofre();
    if (situacao === 'ilegivel') return 0; // não aplica nada de um cofre que não abriu (e não derruba a subida)
    const { valores } = estado;
    const mudaram = aplicarValores(env, valores, emExecucao ? CATALOGO.filter((c) => !c.soNaSubida) : CATALOGO);
    if (texto !== null) aplicado.set(env, texto);
    // Etapa 2 da recarga: com o processo rodando, quem lê uma dessas chaves só na subida (um agendador, a voz) é religado aqui (src/core/recargaAoVivo.js).
    if (emExecucao && mudaram.length) avisarMudancas(mudaram, { env });
    return Object.keys(valores).length;
  } catch {
    return 0;
  }
}

/**
 * As esperas entre as tentativas da SUBIDA. Com o computador ainda ligando, o PowerShell da DPAPI pode passar do prazo (20 s): em 17/12/2026 o cérebro subiu assim, sem
 * nenhum ajuste do painel, e ficou 22 horas sem que nada avisasse. São 3 tentativas: no pior caso (3 x 20 s + 11 s) ainda cabe nos 2 min que o bot espera pelo cérebro.
 */
export const ESPERAS_NA_SUBIDA_MS = Object.freeze([3_000, 8_000]);
const dormirParado = (ms) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* sem espera síncrona: tenta de novo na hora */ } };
/** O que aconteceu com o cofre ao subir este processo (null = ainda não passou por aqui). Só estados e números, nenhum valor. */
let subida = null;
export function estadoDoCofreNaSubida() { return subida; }

/**
 * A aplicação da SUBIDA (src/core/painelConfigBoot.js): insiste quando o cofre existe e não abriu por um motivo passageiro. É síncrona de propósito: a configuração é lida logo
 * depois, nos imports. Arquivo estragado não melhora esperando: uma tentativa só. O resultado fica em estadoDoCofreNaSubida(); quem registra e avisa o dono é
 * src/core/cofreNaSubida.js, quando o log e a DM já existem. Nunca lança.
 */
export function aplicarPainelConfigNaSubida(env = process.env, { esperas = ESPERAS_NA_SUBIDA_MS, dormir = dormirParado, agora = Date.now } = {}) {
  const inicio = agora();
  let tentativas = 0;
  let leitura;
  for (;;) {
    tentativas += 1;
    leitura = lerCofre();
    if (leitura.situacao !== 'ilegivel' || leitura.motivo === 'conteudo' || tentativas > esperas.length) break;
    dormir(esperas[tentativas - 1]);
  }
  const aplicados = aplicarPainelConfig(env, { leitura });
  subida = Object.freeze({ situacao: leitura.situacao, motivo: leitura.motivo ?? null, tentativas, ms: Math.max(0, agora() - inicio), aplicados });
  return aplicados;
}

/**
 * Para o processo que NÃO grava o cofre (o bot): relê e atualiza só as chaves `reinicio: false`; as que pedem reinício não mudam.
 * Arquivo igual ao já aplicado não é aberto de novo. Devolve os NOMES que mudaram, ou `null` se não conseguiu ler o cofre (não mexe em nada); nunca lança.
 */
export function recarregarAoVivo(env = process.env, { agora = Date.now } = {}) {
  try {
    const texto = textoDoCofre();
    if (texto === null) return null;
    if (aplicado.get(env) === texto) return [];
    const antes = falhou.get(env);
    if (antes?.texto === texto && agora() - antes.em < ESPERA_FALHA_MS) return null;
    const { estado, situacao } = lerCofre();
    if (situacao === 'ilegivel') { falhou.set(env, { texto, em: agora() }); return null; }
    falhou.delete(env);
    const mudaram = aplicarValores(env, estado.valores, CATALOGO.filter((c) => !c.reinicio));
    aplicado.set(env, texto);
    if (mudaram.length) avisarMudancas(mudaram, { env }); // as partes deste processo que só leem a chave ao ligar são religadas (etapa 2)
    return mudaram;
  } catch {
    return null;
  }
}

/** Precisa de `confirm: true`? `valor` ausente = remoção do item. */
export function exigeConfirmacao(chave, valor) {
  const lista = POR_CHAVE.get(String(chave))?.confirmar;
  if (!lista) return false;
  return valor === undefined || lista.includes(String(valor).trim().toLowerCase());
}

/** Grava um ajuste. `versao`: a que a tela viu (C5); diferente da atual = 409. Devolve a versão nova. */
export function definir(chave, valor, env = process.env, { versao } = {}) {
  const item = POR_CHAVE.get(String(chave));
  if (!item) throw new PainelConfigError(404, 'Esse ajuste não existe no painel.');
  if (!edicaoLigada(env)) throw new PainelConfigError(403, 'A edição de configuração pelo painel está desligada (YUI_PAINEL_CONFIG_EDIT=false no .env).');
  const v = validarValor(item, valor);
  const estado = estadoParaAlterar();
  conferirVersao(estado, item.chave, versao);
  estado.valores[item.chave] = v;
  estado.alteradoEm[item.chave] = new Date().toISOString();
  estado.versoes[item.chave] = versaoDe(estado, item.chave) + 1;
  gravar(estado, env);
  aplicarPainelConfig(env, { emExecucao: true });
  return { chave: item.chave, reinicio: item.reinicio, versao: estado.versoes[item.chave] };
}

/** Tira um ajuste do cofre (volta ao .env ou ao padrão). `versao` como em definir; a versão sobe também aqui (nunca volta a 0). */
export function remover(chave, env = process.env, { versao } = {}) {
  const item = POR_CHAVE.get(String(chave));
  if (!item) throw new PainelConfigError(404, 'Esse ajuste não existe no painel.');
  if (!edicaoLigada(env)) throw new PainelConfigError(403, 'A edição de configuração pelo painel está desligada (YUI_PAINEL_CONFIG_EDIT=false no .env).');
  const estado = estadoParaAlterar();
  conferirVersao(estado, item.chave, versao);
  if (!Object.hasOwn(estado.valores, item.chave)) throw new PainelConfigError(404, 'Esse ajuste não está salvo no painel.');
  delete estado.valores[item.chave];
  delete estado.alteradoEm[item.chave];
  estado.versoes[item.chave] = versaoDe(estado, item.chave) + 1;
  gravar(estado, env);
  aplicarPainelConfig(env, { emExecucao: true });
  return { chave: item.chave, reinicio: item.reinicio, versao: estado.versoes[item.chave] };
}

/** O estado para a tela: NUNCA devolve um segredo (só "definido" e os 4 últimos caracteres do que veio do painel). */
export function descrever(env = process.env) {
  const { estado, situacao } = lerCofre();
  const { valores, alteradoEm, versoes } = estado;
  return {
    edicaoLigada: edicaoLigada(env),
    protegido: protecaoLigada(env),
    ...(situacao === 'ilegivel' ? { problema: 'cofre-ilegivel' } : {}),
    itens: CATALOGO.map((c) => {
      const doPainel = Object.hasOwn(valores, c.chave);
      // `soNaSubida` não muda em execução: a tela mostra o que foi salvo (ou o original, se saiu do painel), que é o que vale após reiniciar.
      const efetivo = !c.soNaSubida ? env[c.chave] : doPainel ? valores[c.chave] : originais.has(c.chave) ? originais.get(c.chave) : env[c.chave];
      const definido = doPainel || (efetivo !== undefined && String(efetivo).trim() !== '');
      const origem = doPainel ? 'painel' : definido ? 'env' : 'padrao';
      const base = {
        chave: c.chave, rotulo: c.rotulo, grupo: c.grupo, descricao: c.descricao, ...(c.detalhe ? { detalhe: c.detalhe } : {}), tipo: c.tipo, reinicio: c.reinicio, definido, origem, alteradoEm: doPainel ? (alteradoEm[c.chave] ?? null) : null,
        versao: versoes[c.chave] ?? 0,
        ...(c.opcoes ? { opcoes: [...c.opcoes] } : {}), ...(c.confirmar ? { confirmar: [...c.confirmar] } : {}), ...(c.min !== undefined ? { min: c.min, max: c.max } : {}), ...(c.padrao !== undefined ? { padrao: c.padrao } : {}),
      };
      if (c.secreto) return { ...base, secreto: true, ultimos4: doPainel ? valores[c.chave].slice(-4) : null };
      return { ...base, valor: definido ? String(efetivo ?? valores[c.chave] ?? '') : null };
    }),
  };
}

// A tela do Discord (lacunas do painel, item 6) abre o cofre só quando o arquivo mudou: com a DPAPI cada abertura é uma chamada ao PowerShell.
let cacheDaTela = { texto: undefined, valores: {}, versoes: {}, situacao: 'ausente' };
function valoresParaTela() {
  const texto = textoDoCofre();
  if (texto !== null && texto === cacheDaTela.texto) return cacheDaTela;
  const { estado, situacao } = lerCofre();
  cacheDaTela = { texto, valores: estado.valores, versoes: estado.versoes, situacao };
  return cacheDaTela;
}

/**
 * UM ajuste como a tela do painel web mostra (lacunas do painel, item 6: o painel do Discord mostra o MESMO valor): o salvo no cofre; sem ele, o do .env
 * (o original, de antes de o painel mexer); sem os dois, o padrão. Lê o cofre do ARQUIVO porque, no bot separado, os itens que pedem reinício não mudam o
 * ambiente dele em execução. NUNCA devolve um segredo (só se está definido). Item fora do catálogo = null. Nunca lança.
 */
export function descreverItem(chave, env = process.env) {
  const c = POR_CHAVE.get(String(chave));
  if (!c) return null;
  try {
    const { valores, versoes, situacao } = valoresParaTela();
    const doPainel = Object.hasOwn(valores, c.chave);
    const original = originais.has(c.chave) ? originais.get(c.chave) : env[c.chave];
    const doEnv = original !== undefined && String(original).trim() !== '';
    const origem = doPainel ? 'painel' : doEnv ? 'env' : 'padrao';
    const valor = doPainel ? valores[c.chave] : doEnv ? String(original) : (c.padrao ?? '');
    return {
      chave: c.chave, rotulo: c.rotulo, tipo: c.tipo, reinicio: c.reinicio, origem, edicaoLigada: edicaoLigada(env), versao: versoes?.[c.chave] ?? 0,
      valor: c.secreto ? null : valor, ...(c.secreto ? { definido: doPainel || doEnv } : {}), ...(situacao === 'ilegivel' ? { problema: 'cofre-ilegivel' } : {}),
    };
  } catch {
    return { chave: c.chave, rotulo: c.rotulo, tipo: c.tipo, reinicio: c.reinicio, origem: 'padrao', edicaoLigada: false, valor: c.secreto ? null : (c.padrao ?? ''), problema: 'cofre-ilegivel' };
  }
}

/** O valor de uma chave ANTES de o cofre mexer nele (o do .env ou do ambiente), ou '' se não havia. Não serve para segredo. */
export function valorOriginal(chave, env = process.env) {
  const c = POR_CHAVE.get(String(chave));
  if (!c || c.secreto) return '';
  const v = originais.has(c.chave) ? originais.get(c.chave) : env[c.chave];
  return v === undefined ? '' : String(v);
}

/** Só para teste: esquece o que o módulo lembra do ambiente. */
export function esquecerParaTeste() { originais.clear(); cacheDaTela = { texto: undefined, valores: {}, versoes: {}, situacao: 'ausente' }; }
