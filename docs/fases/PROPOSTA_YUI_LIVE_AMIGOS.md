# Proposta: a Yui na live de amigos youtubers

Alice, 27/11/2026. Só desenho: nada foi implementado.

**Histórico**
- **Revisão 1 (27/11):** respostas do Braga às perguntas 1 a 7.
- **Revisão 2 (27/11):** respostas 9 e 10; enviada à Liz.
- **Revisão 3 (27/11):** correções do parecer da Liz aplicadas, com o OK do Braga.
  - O segundo projeto do Google saiu: a política do YouTube permite um projeto só por aplicação.
  - A cota passa a ser dividida por orçamento interno (3.6), e o pedido de aumento de cota entra no plano.
  - A seção 6.4 mostra onde entrou cada pedido da Liz.
- **Revisão 4 (27/11):** ajustes do segundo parecer da Liz, que aprovou a Revisão 3 como desenho (6.5):
  - o interruptor geral nunca impede revogar nem apagar dados;
  - uma camada obrigatória de conferência que o modo "só observando" não afrouxa;
  - orçamento dinâmico com a prioridade do Braga;
  - ordem da revogação, sem despedida no chat;
  - o que a auditoria guarda;
  - consentimento com política de privacidade e termos;
  - deduplicação pelo ID da mensagem.
- **Revisão 5 (27/11):** ajustes do terceiro parecer da Liz, que aprovou a Revisão 4 com ajustes pontuais (6.6):
  - ação de listar vínculos;
  - regras da camada obrigatória por ação;
  - teto rígido global de 9.000;
  - arredondamentos da tabela;
  - retenção da auditoria e das cópias;
  - redação sobre o armazenamento do chat.

  O plano técnico da etapa 1 está em `docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA1.md`.
- **Revisão 6 (27/11):** ajustes do parecer da Liz sobre a versão 1 do plano técnico (6.7); o plano técnico foi aprovado com condições na versão 3 (6.8):
  - encerramento recuperável com um diário;
  - código de 16 caracteres;
  - registros "pseudonimizados, não anônimos";
  - prazo da auditoria também no arquivo atual;
  - as perguntas 15 e 16 antes de implementar;
  - o que fica no Discord e a Yui não controla.

**Resumo**
- **Pedido do Braga:** alguns amigos youtubers configurarem como a Yui se comporta na live deles. São basicamente lives dos canais que a Yui já acompanha nos servidores, e eles não usariam o Tailscale.
- **Recomendação:** fazer **pelo Discord**, com cada amigo autorizado pelo Braga e preso ao próprio canal. Um portal web fica para depois, se fizer falta, e nunca no notebook nem no painel de administração.

## 1. Como funciona hoje

- **Quem manda:** só o dono, pela DM do Discord ou pelo chat do app ("entra na live" com o link, "sai da live", "como está a live"). A rota do painel (Yui na live) também é só do dono.
- **Uma live por vez.** O serviço roda no cérebro e não volta sozinho depois de reiniciar.
- **No chat, todo mundo é público,** inclusive o dono:
  - sem memória, ferramentas, busca nem agenda;
  - nada do chat é comando;
  - a persona do chat tem regras próprias.
- **O chat não fica guardado pela Yui.** A Yui não armazena de forma persistente mensagens do chat, prompts ou respostas em seus bancos, arquivos ou logs. O processamento interno é temporário, em memória volátil. A única coisa gravada em disco é a marca "estava numa live". (Isso não tem relação com a memória pessoal da Yui.)
- **Limites fixos:**
  - mensagens de até 200 caracteres, sem link;
  - no máximo 5 respostas a cada 15 minutos;
  - cada pessoa consegue até 3 chamadas a cada 15 minutos;
  - puxa assunto no máximo 12 vezes por live.
- **Cota do YouTube:** 10.000 unidades por dia por projeto do Google.
  - A Yui usa até 9.000 e guarda 1.000 para os outros usos do mesmo projeto.
  - Uma live de 4 horas no ritmo de hoje gasta cerca de 6.400.
- **Conta:** a Yui escreve com a conta e o canal dela, autorizados por um token guardado no notebook.
- **O que já existe ao redor:**
  - cada servidor do Discord segue canais do YouTube e da Twitch e publica os avisos de transmissão;
  - seguir e remover canal tem política própria;
  - a Yui sabe quando um canal seguido entra ao vivo.

## 2. Os dois caminhos

| | (a) Pelo Discord | (b) Portal web separado |
|---|---|---|
| Como o amigo entra | Ele já está no Discord, onde a Yui está | Login pelo Discord numa página pública |
| O que fica exposto | Nada novo na internet | Um endereço público, um túnel e um aplicativo OAuth novo do Discord |
| Esforço | Menor: comandos e um painel de botões, como os que a Yui já tem | Maior: outra interface, sessão, TLS, manutenção |
| Risco | Baixo | Médio: superfície de ataque nova; nunca pode ser o painel de administração nem o notebook direto |
| Experiência | Boa para poucos ajustes fixos | Melhor para muitos ajustes |

**Recomendação: (a).** Com poucos amigos e ajustes de lista fechada, o Discord resolve sem abrir nada na internet. O (b) só faria sentido com muitos amigos ou ajustes complexos. Mesmo assim, seria um serviço pequeno à parte, com o próprio desenho de segurança e a revisão da Liz.

## 3. O desenho (pelo Discord)

### 3.1 O vínculo: quem pode

- **O Braga autoriza cada amigo, um por um.** O vínculo é uma **autorização administrativa do Braga**: ele permite que aquela pessoa use a Yui naquele canal.
  - Não é prova técnica de que o canal é da pessoa, e a tela de confirmação diz isso.
- **Identificação só por IDs imutáveis:**
  - o ID do Discord da pessoa;
  - o ID do canal do YouTube (o que começa com "UC").

  Nunca por nome, apelido ou texto do link.
- **Um vínculo ativo por pessoa e um por canal.** A exceção só vale com decisão explícita do Braga.
- **Confirmação antes de salvar.** O Braga vê a pessoa (nome e ID do Discord) e o canal (nome e ID).
  - O nome do canal é consultado no YouTube na hora e não fica guardado.
- **O amigo não muda o próprio canal.** Só o Braga refaz o vínculo.
- **Código do vínculo.** Cada vínculo ganha um código aleatório de 16 caracteres (por exemplo, `amigo-k7p2qx9mtd4hwr3n`), que é o que aparece na auditoria (3.10). A unicidade é probabilística: são 80 bits aleatórios, conferidos contra os vínculos ativos.
- **Conferência antes de entrar.** A Yui confere pelo YouTube que o vídeo é do canal vinculado. Custa 1 unidade (`videos.list`).

### 3.2 Permissões e interruptor geral

- **Interruptor geral:** uma chave nova, `YUI_LIVE_AMIGOS`, desligada por padrão. Desligada, ela:
  - bloqueia pedidos de entrada, mudanças de perfil, qualquer operação de live e a entrada automática;
  - encerra as lives de amigos em andamento (3.7);
  - **nunca bloqueia** o Braga listar e revogar vínculos, nem o amigo encerrar o próprio vínculo e apagar os dados.

  O mecanismo de segurança nunca pode impedir justamente a remoção de uma autorização.
- **Ações novas no motor de políticas e o que a camada obrigatória confere em cada uma.** Todas têm negação por padrão:

  | Ação | Quem pode | Precisa de vínculo ativo? | Com o interruptor desligado |
  |---|---|---|---|
  | listar vínculos | só o Braga | não | permitida |
  | autorizar amigo | só o Braga | não (a pessoa e o canal ainda não podem ter vínculo ativo) | negada |
  | revogar amigo | só o Braga | o vínculo revogado precisa existir | permitida |
  | ver o próprio perfil | o amigo | sim, o dele | negada |
  | mudar o próprio perfil | o amigo | sim, o dele | negada |
  | pedir entrada na live | o amigo | sim, e só no canal vinculado | negada |
  | pedir saída da live | o amigo, da própria live; o Braga, de qualquer live | o amigo, sim | permitida (sair nunca é bloqueado) |
  | encerrar o próprio vínculo e apagar os dados | o amigo | sim, o dele | permitida |

- **Duas camadas em cada operação:**
  1. o motor de políticas registra e avalia a ação, como as outras da Yui;
  2. uma **camada obrigatória**, determinística, aplica a linha da tabela daquela ação:
     - quem pede, pelo ID do Discord (o Braga, ou o amigo dono do vínculo);
     - se precisa de vínculo ativo, e se é o dele;
     - o escopo (o canal dele);
     - o interruptor geral, conferido conforme a ação, não como condição universal.

  A operação só acontece se a camada obrigatória autorizar. O botão ou o comando do Discord não decide nada sozinho.
- **Garantia técnica, não configuração.** A camada obrigatória não depende do modo do motor de políticas. O modo "só observando" nunca transforma uma negação em autorização, e um teste prova isso.

### 3.3 O perfil do amigo (lista fechada)

- **Botões e listas, sem texto livre** (decidido pelo Braga):
  - **puxar assunto:** desligado, pouco ou o padrão, nunca acima do teto global;
  - **só responder quando chamam pelo nome:** sim ou não;
  - **assuntos que a Yui evita no chat daquele canal:** lista fechada (política, religião, spoilers, outros jogos...).
- **O jeito de falar não é configurável** (decidido pelo Braga em 27/11, pergunta 17). A Yui tem uma persona só, igual no Discord, na DM, no painel e na live, no jeito do chat do painel. O amigo ajusta só o que não é tom.
- **A apresentação ao entrar é obrigatória** (3.8). O amigo só escolhe entre as frases prontas.
- **Isolado por amigo,** com identificador e versão próprios.
  - Fica fora da memória do Braga e da memória geral da Yui.
  - Não leva agenda, memória nem contexto de outro amigo.
  - Mensagens de canais diferentes nunca se misturam.
- **Validado no servidor.** Cada valor é conferido contra a lista; um valor fora dela é recusado. Não basta a tela esconder a opção.
- **Nenhum amigo vê nem muda o perfil de outro.**
- **Mudança de perfil vale a partir da próxima live.** Não altera uma live em andamento.
- **Texto livre** fica para uma segunda etapa, se fizer falta, e com cercas:
  - curto;
  - tratado como preferência, nunca como instrução;
  - aprovado pelo Braga.

### 3.4 O que NUNCA é configurável por terceiros

- a persona base e as regras de segurança da Yui, que só o Braga controla;
- links, comandos, ferramentas, memória, busca e agenda (continuam fora do chat, como hoje);
- os limites de mensagens e de chamadas, que só podem ficar iguais ou mais baixos;
- a cota, a conta e o canal da Yui, e as chaves;
- moderar o chat (ela não modera nada, como hoje).

### 3.5 Colocar e tirar a Yui da live

- **O amigo:**
  - pede pelo Discord ("entrar" com o link da própria live, "sair", "como está");
  - recebe por DM os avisos de quando ela entra, sai, é barrada no chat ou o orçamento acaba.
- **O Braga:**
  - recebe os mesmos avisos;
  - sempre pode tirar a Yui de qualquer live.
- **Uma live por vez, por ordem de chegada.** Se dois amigos coincidirem, o segundo pedido é recusado com uma frase clara ("estou em outra live agora"). O Braga aceita que um fique sem a Yui.
- **A live do Braga tem prioridade.** Se ele pedir uma live enquanto a Yui está na de um amigo:
  - ela se despede no chat do amigo com uma frase fixa;
  - sai da live;
  - avisa o amigo por DM.
- **Entrada automática** quando o canal vinculado entra ao vivo (etapa 4), com controles próprios:
  - desligada por padrão;
  - ligada pelo amigo e autorizada pelo Braga;
  - só em canal vinculado;
  - nunca com a Yui ocupada em outra live;
  - dentro do orçamento (3.6) e dos limites globais;
  - desligável na hora pelo amigo e pelo Braga.

### 3.6 Cota: um projeto só, com orçamento interno

- **Um projeto só.** A política do YouTube exige exatamente um projeto do Google por aplicação (6.1).
  - As lives do Braga e dos amigos usam o mesmo projeto e dividem as 9.000 unidades usáveis do dia.
  - Os tetos abaixo são **limites internos da Yui**, não cotas separadas.
- **Custos** (`src/adaptadores/youtube/cota.js`, conferidos com a documentação): ler o chat custa 5 unidades, escrever 20, conferir o vídeo 1.
- **Divisão sugerida até o aumento de cota (dinâmica, com a prioridade do Braga):**
  - O orçamento interno é de **9.000 por dia**. Os 1.000 restantes da cota são **reserva operacional** e nunca entram na divisão.
  - O teto dos amigos juntos no dia é **6.000 menos o que o Braga já gastou no dia**, nunca abaixo de zero. Sem live do Braga, os amigos têm 6.000; cada unidade que o Braga gasta diminui esse teto.
  - Cada amigo usa no máximo **3.000**.
  - Com isso, enquanto um amigo gasta, sempre ficam pelo menos 3.000 livres para o Braga.
  - Exemplo: se o Braga fizer de manhã uma live que gaste 5.000, os amigos ficam com 1.000 no resto do dia.
  - **Teto rígido global:** o gasto de todos, o do Braga inclusive, nunca passa de 9.000 no dia. O consumo do Braga também está limitado a esse orçamento interno.
  - O Braga pode mudar a divisão entre ele e os amigos, mas não o teto global. A reserva operacional de 1.000 nunca é consumida, nem por mudança manual dos tetos.
- **Contagem central e atômica.** Um contador só, no cérebro. Cada chamada reserva as unidades no mesmo passo em que confere o saldo, antes de sair. Assim, duas operações nunca usam o mesmo saldo.
- **Ritmo nas lives dos amigos até o aumento:**
  - ler o chat a cada **45 s**;
  - mandar no máximo **3 mensagens a cada 15 minutos**.

  | Ritmo, falando no limite | Leitura por hora | Mensagens por hora | Total por hora | 3.000 duram |
  |---|---|---|---|---|
  | 15 s e 5 a cada 15 min (o do Braga hoje) | 1.200 | 400 | 1.600 | cerca de 1 h 53 |
  | 30 s e 3 a cada 15 min | 600 | 240 | 840 | cerca de 3 h 34 |
  | **45 s e 3 a cada 15 min (sugerido)** | 400 | 240 | 640 | cerca de 4 h 41 |

  Uma live de 5 horas falando no limite o tempo todo gasta 3.200. Para caber em 3.000, a média precisa ficar em até 10 mensagens por hora. Como a Yui costuma falar menos que o limite, em geral cabe, mas isso é estimativa, não garantia. Ler a cada 30 s responde mais rápido, mas cabe menos tempo.
- **Freios.** Os que já existem passam a valer também para o teto de cada amigo:
  - a 70% do teto, ela para de puxar assunto;
  - a 90%, lê mais devagar;
  - quando o teto acaba, sai e avisa o amigo por DM.
- **A live do Braga ajusta o ritmo ao que sobrou no dia.** Hoje o ritmo dela conta com o dia inteiro livre; isso muda na etapa 3.
- **Estimativa, não promessa.**
  - O "como está" mostra horas aproximadas no ritmo atual ("hoje ainda cabem cerca de 3 h"), só números.
  - Chamadas extras, erros e tentativas também descontam do teto de quem as causou.
- **A cota zera à meia-noite do Pacífico:** 4h da manhã em Cuiabá, ou 3h quando os EUA estão no horário de verão.
- **Nenhuma mensagem perdida é um objetivo, não uma promessa.** Ela só será afirmada depois dos testes da etapa 3:
  - paginação (`nextPageToken`);
  - retomada depois de falha;
  - descarte de mensagens repetidas.
- **Aumento de cota** pelo formulário oficial de auditoria e aumento de cota do YouTube.
  - A página não informa custo nem prazo.
  - O formulário exige estar de acordo com as políticas, por isso vem depois do consentimento e da política de privacidade (3.8).
  - Quem preenche é o Braga.
  - Com o aumento, os tetos e o ritmo são refeitos (por exemplo, voltar a ler a cada 30 s).

### 3.7 Revogação, exclusão e desligamento geral

**Três formas de encerrar:**
- revogação pelo Braga;
- exclusão pelo próprio amigo ("apagar meus dados");
- desligamento geral, pelo interruptor.

As três param tudo. Só as duas primeiras apagam dados: o desligamento geral mantém os vínculos, para o Braga poder listar e revogar depois.

**Ordem, sempre esta (a interrupção vem antes da exclusão):**
1. bloquear operações novas daquele vínculo (ou de todos, no desligamento geral);
2. invalidar o vínculo para execução;
3. cancelar tarefas, avisos e mensagens pendentes, além das chamadas ao YouTube em andamento;
4. descartar qualquer resultado que chegue de uma operação já iniciada;
5. na revogação e na exclusão, apagar o vínculo e o perfil (3.8);
6. registrar o resultado na auditoria (3.10).

**Recuperável.** Cada passo é anotado num diário antes de seguir. Se a Yui cair no meio, ela retoma do passo em que parou na próxima inicialização:
- sem restaurar dados pessoais;
- sem duplicar a auditoria;
- com os avisos garantidos pelo menos uma vez.

O detalhe está no plano técnico (seção 7).

**Sem despedida no chat.** Na revogação, na exclusão e no desligamento geral, nenhuma mensagem nova sai para o YouTube, nem despedida.
- O amigo recebe a confirmação por DM.
- O Braga recebe por DM se tudo foi concluído ou o que falhou.

A despedida no chat continua existindo só na troca de prioridade para uma live do Braga (3.5). Ela sai antes da troca e passa pelas conferências de 3.2.

**Como o laço da live obedece:**
- confere o vínculo antes de cada leitura e de cada envio;
- cada live tem um número de geração (hoje o laço já descarta uma geração antiga);
- tudo da fila que for de uma geração anterior fica inválido.

### 3.8 Consentimento, privacidade e retenção

- **Consentimento antes do primeiro uso.** As políticas do YouTube exigem que o usuário aceite uma política de privacidade antes de usar as funções da aplicação. Por isso não basta um "Concordo" com uma mensagem curta. O fluxo por DM traz:
  - o link da política de privacidade da Yui;
  - o link dos Termos de Serviço do YouTube;
  - o link da Política de Privacidade do Google;
  - quem é o responsável pela aplicação (o Braga) e como falar com ele;
  - que a Yui lê o chat da live dele e que o texto vai para um provedor de IA na nuvem para gerar as respostas. O tratamento lá segue as condições e a retenção do provedor, e a Yui não promete o que não controla;
  - o que fica guardado: o vínculo, o perfil e a auditoria com código;
  - como desligar ("sair") e como apagar tudo ("apagar meus dados").

  O amigo só usa a Yui depois de tocar em "Concordo". O vínculo guarda a versão da política aceita e a data do aceite. Se a política mudar, ele concorda de novo. Os textos passam pela Liz.
- **Quando vale.** A etapa 2 constrói e testa esse fluxo, mas ele só vai para os amigos com a política de privacidade publicada.
- **Aviso na live.** A apresentação ao entrar é obrigatória e diz que é um bot com IA que lê o chat.
  - Exemplo: "Oi, galera! Sou a Yui, uma IA. Leio o chat desta live para conversar com vocês."
  - Até 200 caracteres, sem link.
- **O chat não fica guardado pela Yui.** A Yui não armazena de forma persistente mensagens do chat, prompts ou respostas em seus bancos, arquivos ou logs. O processamento interno é temporário, em memória volátil, como hoje. O tratamento feito pelo provedor de IA segue as condições de privacidade e retenção dele, como a política de privacidade informa.
  - O plano técnico de cada etapa aponta onde erros, rastreamento ou logs poderiam registrar conteúdo sem querer, e como isso é evitado.
- **O que fica guardado:**
  - o vínculo: código, ID do Discord, ID do canal, versão da política aceita e datas;
  - o perfil;
  - a auditoria, só com códigos (3.10).

  O nome do canal não fica guardado: é consultado na hora.
- **Exclusão.** "Apagar meus dados" e a revogação apagam o vínculo e o perfil na hora. A política do YouTube dá até 7 dias depois de uma revogação; a Yui faz na hora.
- **Política de privacidade.** As políticas do YouTube pedem uma política de privacidade publicada. Ela explica:
  - o uso dos serviços da API do YouTube;
  - quais dados são acessados e processados;
  - com quem são compartilhados (o provedor de IA);
  - como falar com o responsável.

  Também cita os Termos de Serviço do YouTube e a Política de Privacidade do Google. É um texto curto, revisado pela Liz, numa página pública fora do notebook, publicado antes de o consentimento ir para os amigos.

### 3.9 Comportamento público e antispam

- **Os limites atuais continuam:** 200 caracteres, sem link, chamadas por pessoa e mensagens por 15 minutos (3.6).
- **Sem repetição:** não manda a mesma mensagem, nem quase igual, duas vezes na mesma live dentro de 30 minutos.
- **Uma resposta por mensagem:** nunca responde duas vezes à mesma mensagem do chat, nem depois de retomar a leitura. A deduplicação usa o ID da mensagem do YouTube; comparar só o texto não basta.
- **Fila com geração:** cada tarefa da fila leva o número de geração da live. Quando a live encerra ou é trocada, as tarefas da geração anterior ficam inválidas.
- **Sem insistência:**
  - se o YouTube recusar uma publicação de vez, a Yui sai da live e avisa;
  - depois de falhas temporárias seguidas, ela para de tentar por um tempo.
- **Sem contornar restrições do chat,** como modo lento, chat só para membros e palavras bloqueadas.
- **Ela não modera nada.**
- **Testes obrigatórios da etapa 3:**
  - a Yui não responde duas vezes quando a mesma mensagem aparece em páginas diferentes ou depois de uma retomada;
  - a Yui não manda respostas antigas depois que a live termina ou o vínculo é revogado;
  - a Yui não continua mandando mensagens depois de uma restrição temporária ou de uma recusa definitiva do YouTube.

### 3.10 Auditoria pseudonimizada

- **Sem IDs reais na auditoria.** IDs do Discord e do YouTube são dados pessoais, mesmo sendo números. Na auditoria entra o código do vínculo.
- **Cada registro tem:**
  - o código da operação;
  - o código do vínculo (ator e canal);
  - a hora;
  - o resultado (permitido, negado, concluído ou falhou);
  - o motivo, como código;
  - a cota gasta;
  - um identificador de correlação, que liga os registros de uma mesma live ou operação.
- **A tabela que liga o código aos IDs reais** é o arquivo dos vínculos.
  - Fica separado da auditoria, com a mesma proteção dos outros dados da Yui.
  - Depois da revogação, o código fica sem ligação com ninguém.
- **O registro de um encerramento (3.7) guarda:**
  - o código do vínculo;
  - a data e a hora;
  - o tipo: revogação pelo Braga, exclusão pelo amigo ou desligamento geral;
  - o resultado da operação;
  - o resultado da interrupção da live;
  - a confirmação do cancelamento das tarefas;
  - a confirmação da exclusão dos dados (na revogação e na exclusão);
  - o motivo codificado, se algo falhou;
  - o identificador de correlação.

  Assim a auditoria prova que o encerramento aconteceu e se foi concluído, sem guardar nada que identifique a pessoa de novo.
- **Nada de IDs reais, nomes, texto do chat, prompts, respostas ou conteúdo do perfil.**
  - A gravação da auditoria da Yui guarda hoje o ID de quem pediu. Por isso os eventos daqui são gravados sem ele.
  - A linha que o motor de políticas grava leva como alvo o código, não um ID.
- **As operações do Braga** (autorizar e revogar) também são registradas, com o código.
- **Retenção da auditoria.** A auditoria fica em `logs/` e hoje gira só por tamanho (10 MB, 5 arquivos), sem prazo por idade.
  - As linhas daqui são **pseudonimizadas, não anônimas**: o código liga a uma pessoa enquanto o vínculo existe, pelo arquivo dos vínculos. Depois da exclusão, essa ligação deixa de existir na Yui.
  - Elas ficam para provar que autorizações, revogações e exclusões aconteceram.
  - **Prazo por idade:** o Braga decide antes da implementação (pergunta 15). A recomendação é **12 meses para toda a auditoria**, inclusive o arquivo atual:
    - o arquivo atual gira quando a primeira linha passa de 30 dias;
    - os girados são apagados quando a última linha passa do prazo;
    - uma âncora sem dados pessoais prova o que foi apagado, e os arquivos que restam continuam verificáveis.
- **Backups.** O arquivo dos vínculos fica **fora de todo backup, de propósito**, e um teste prova isso.
  - Hoje os backups copiam só listas fixas de bancos e arquivos, e nenhuma inclui os JSON da pasta de dados.
  - O backup externo guarda o histórico no git para sempre. Se o arquivo dos vínculos entrasse ali, uma exclusão nunca apagaria as cópias.
  - **Consequência:** se o disco do notebook morrer, os vínculos se perdem e o Braga autoriza de novo. O Braga precisa aceitar isso formalmente (pergunta 16).
  - O perfil (etapa 2) e o diário dos encerramentos seguem a mesma regra.
- **O que fica no Discord.** A mensagem em que o Braga autoriza um amigo tem os IDs e fica no histórico da DM dele no Discord. A Yui não consegue apagar mensagens de outra pessoa.
  - A promessa da Yui vale para o que ela guarda: os arquivos, a auditoria e os logs dela.
  - Se o Braga quiser, ele mesmo apaga a mensagem.
- **Temporários e cópias.**
  - O temporário da gravação atômica some na troca de arquivo, e os órfãos são apagados na inicialização.
  - Arquivo ilegível não gera cópia de segurança com IDs: nenhum vínculo vale até o Braga confirmar o recomeço.
  - Na DM do Braga, as confirmações são editadas para ficar só com o código, e a listagem é apagada depois de 10 minutos.
- **Fora do alcance da Yui:** cópias que o próprio Windows faça (por exemplo, pontos de restauração) e blocos antigos no disco. Vale conferir no notebook se há pontos de restauração ligados na pasta da Yui.
- **Detalhes** em `docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA1.md` (seções 4.6, 8, 9 e 10).

### 3.11 Onde aparece para o Braga

- Na página **Transmissões** do painel (Fase 4 do novo painel), uma seção "Lives dos amigos" com:
  - os amigos autorizados;
  - o canal de cada um;
  - o uso do orçamento;
  - os botões de revogar e de tirar da live.
- Enquanto a Fase 4 não chega, o mesmo pelo Discord, só para o Braga.

## 4. Ordem de entrega

| Etapa | O que entrega |
|---|---|
| 0 | Decisões do Braga e pareceres da Liz (dois, em 27/11). A Revisão 3 foi aprovada como desenho; esta revisão traz os ajustes |
| 1 | Vínculos: autorizar, revogar, listar e "apagar meus dados" (3.1); ações, camada obrigatória e interruptor com as exceções (3.2); encerramento dos registros (3.7, ainda sem live); auditoria (3.10). **Não inicia live, não lê chat, não cria perfil, não mexe em credencial nem em cota.** Antes do código, a Liz recebe o plano técnico e os testes previstos |
| 2 | Perfil fechado (3.3), fluxo de consentimento por DM (3.8, só vai para os amigos com a política publicada) e uma prévia por DM de como a Yui vai falar |
| 3 | Live do amigo: orçamento dinâmico e contagem atômica (3.6), encerramento completo da live (3.7), apresentação obrigatória e retenção (3.8), antispam, fila com geração e os testes obrigatórios (3.9). A política de privacidade é publicada antes de abrir para os amigos |
| 3+ | Pedido de aumento de cota: o Braga preenche, com a etapa 3 funcionando e a política publicada |
| 4 | Entrada automática, com os controles de 3.5 |
| 5 | Seção "Lives dos amigos" no painel (3.11) |
| 6 | Portal web: fora do escopo |

Cada etapa:
- é testada com o YouTube e o Discord falsos dos testes (nenhum teste usa os de verdade);
- volta à Liz com testes e provas antes de publicar;
- só é publicada com a autorização do Braga.

## 5. Perguntas e respostas

### 5.1 Respondidas

1. **Quantos amigos e quantas lives (Braga):** normalmente 3 fazem live, e 2 deles todos os dias.
2. **A Yui escrever com a conta dela no chat dos amigos (Braga):** sim, é essa a ideia.
3. **Prioridade (Braga):** a live do Braga vem primeiro (ele normalmente não faz live junto com os amigos). Ela encerra a do amigo, com aviso (3.5).
4. **Segundo projeto do Google (Braga):** ele liberou, mas a política do YouTube não permite (6.1). Saiu; no lugar entram o orçamento interno e o pedido de aumento de cota (3.6).
5. **Só a lista fechada na primeira versão (Braga):** sim.
6. **Entrada automática (Braga):** sim, na etapa 4.
7. **Os amigos verem quanto sobrou (Braga):** sim, pelo "como está" (3.6).
8. **O vínculo feito pelo Braga (Liz):** sem objeção, desde que seja tratado como autorização administrativa e tenha os controles de 3.1 e 3.2.
9. **Lives no mesmo horário (Braga):** normalmente não, às vezes sim. Sem problema um ficar sem a Yui (3.5).
10. **Duração das lives (Braga):** varia, normalmente de 4 a 5 horas (3.6).
13. **A ação de o amigo encerrar o próprio vínculo e apagar os dados (Liz):** aceita, e vale mesmo com o interruptor desligado (3.2).
14. **O que a auditoria guarda num encerramento (Liz):** a lista de 3.10.
17. **O "jeito de falar" do perfil do amigo (Braga, 27/11):** sai. A Yui tem uma persona só em todos os chats, e o amigo ajusta só puxar assunto, responder só quando chamam pelo nome e os assuntos evitados (3.3).

### 5.2 Em aberto, para o Braga

Nenhuma delas trava a etapa 1. As respostas 12, 15 e 16 vieram em 28/11.

11. **Leitura por fluxo (pergunta do Braga em 28/11).** A documentação oficial tem o `liveChatMessages.streamList`.
    - É uma conexão gRPC que fica aberta e entrega as mensagens assim que chegam.
    - Custa 5 unidades por chamada, o mesmo que uma leitura comum, e não se cobra por mensagem.
    - Se a conexão ficar aberta muito tempo, ler o chat passa a custar quase nada: algumas chamadas por live, contra cerca de 400 por hora lendo a cada 45 s. As respostas também saem na hora.
    - O que a documentação não diz:
      - quanto tempo a conexão fica aberta;
      - se cada reconexão gasta mais 5 (o mais provável é que sim);
      - se o método já é definitivo.
    - **Proposta:** medir isso na etapa 3, com o YouTube de verdade numa live sua. Se valer a pena, o fluxo também serve para as suas lives, e a divisão abaixo é refeita com folga.
    - Exige uma biblioteca nova de gRPC no projeto.

    A divisão sugerida serve até lá?
    - amigos até 6.000 por dia, 3.000 cada;
    - o teto dos amigos diminui com o que você gastar no dia: se a sua live gastar 5.000, eles ficam com 1.000;
    - leitura a cada 45 s nas lives deles.

    Com 30 s, as respostas saem mais rápido, mas cabem cerca de 3,5 h por amigo.
12. **Política de privacidade (Braga, 28/11):** no **GitHub Pages**.
15. **Prazo máximo da auditoria (Braga, 28/11):** **2 meses**, para toda a auditoria da Yui, inclusive o arquivo atual (3.10).
16. **Perder os vínculos se o disco falhar (Braga, 28/11):** **aceito.** Eles ficam fora dos backups, e ele autoriza os amigos de novo se o disco falhar. Ele perguntou se dá para pôr o banco, ou parte dele, num serviço gratuito na nuvem (Supabase ou parecido). Isso fica como assunto à parte e **não vale para os vínculos**: uma cópia num terceiro traria de volta os backups e a retenção que a exclusão precisa evitar.

## 6. Parecer da Liz (27/11)

A Liz é favorável ao caminho pelo Discord e deu **aprovação conceitual com condições**. As correções foram aplicadas na Revisão 3, com o OK do Braga (6.4).

### 6.1 O bloqueio: o segundo projeto do Google

- **O que diz a política.** As políticas do YouTube mandam ter exatamente um projeto do Google por aplicação: "exactly one (1) API Project for that API Client" (seção III.D.1).
  - Também proíbem mascarar o uso da API (seção III.D.2).
  - A Alice conferiu na página oficial (developers.google.com/youtube/terms/developer-policies).
- **Por que barra a proposta.** Separar as lives dos amigos num segundo projeto da mesma Yui é dividir a cota para ganhar mais, e isso a política não permite.
- **A saída oficial para mais cota** é o formulário de auditoria e aumento de cota do YouTube ("YouTube API Services - Audit and Quota Extension Form"):
  - a página não informa custo nem prazo;
  - exige que o projeto esteja de acordo com as políticas, o que inclui privacidade e consentimento.
- **Consequência.** A resposta 4 do Braga deixou de valer. Com um projeto só:
  - as lives do Braga e dos amigos dividem as 9.000 unidades usáveis do dia;
  - o teto por amigo vira um limite interno (3.6).

### 6.2 Parecer por etapa

| Etapa | Parecer da Liz |
|---|---|
| 1. Autorizar e revogar | Aprovável com os controles de 6.3. Não inicia live, não lê chat e não mexe em credencial |
| 2. Perfil fechado | Aprovável, com isolamento e validação no servidor |
| 3. Entrar e sair da live | Ainda não: depende da cota (6.1), da privacidade e do consentimento |
| 4. Entrada automática | Ainda não: precisa de controles próprios |
| 5. Painel | Depois das anteriores |
| 6. Portal web | Fora do escopo |

A etapa 1 só começa depois que a Alice apresentar o desenho revisado. Cada etapa volta à Liz com testes e provas antes de publicar, e quem autoriza a publicação continua sendo o Braga.

### 6.3 O que ela pediu no desenho

- **Vínculo:**
  - autorização administrativa do Braga, não prova de propriedade do canal;
  - IDs imutáveis;
  - um vínculo ativo por pessoa e por canal;
  - confirmação visual com a pessoa, o ID dela, o canal e o ID do canal;
  - o amigo não muda o próprio canal.
- **Políticas:**
  - ações específicas;
  - negação por padrão;
  - em cada operação, conferir o ID, o vínculo ativo e o escopo.
- **Perfil:**
  - isolado e versionado;
  - validado no servidor;
  - fora da memória do Braga e da Yui;
  - sem acesso ao perfil de outro amigo;
  - não muda uma live em andamento.
- **Revogação imediata e completa:**
  - barra pedidos novos;
  - encerra a live;
  - cancela pendências;
  - impede chamadas em andamento;
  - registra o resultado.
- **Consentimento:**
  - o amigo é informado antes do primeiro uso (leitura do chat, IA na nuvem, o que é guardado, exclusão, como desligar);
  - um aviso visível na live.
- **Auditoria pseudonimizada:**
  - código da operação, ator e canal pseudonimizados, hora, resultado, motivo codificado, cota e correlação;
  - a tabela dos pseudônimos fica separada;
  - nada de chat, prompts ou respostas.
- **Retenção:**
  - o chat só em memória;
  - nada guardado indefinidamente;
  - exclusão em até 7 dias depois de uma revogação.
- **Entrada automática:**
  - desligada por padrão;
  - ligada pelo amigo e autorizada pelo Braga;
  - só em canal vinculado;
  - nunca com outra live ocupando a Yui;
  - dentro do orçamento;
  - desligável na hora.
- **Comportamento público:**
  - nada de mensagens repetidas, respostas duplicadas nem insistência depois de erro;
  - se o YouTube negar, não insistir.
- **Cota:**
  - o teto de 4.800 valia para 5 horas com até 18 mensagens por hora;
  - o orçamento é uma estimativa;
  - a conta inclui erros e tentativas.
- **Testes** de paginação, retomada e mensagens repetidas antes de afirmar que nenhuma mensagem se perde.

### 6.4 Onde cada pedido entrou (Revisão 3)

| Pedido da Liz | Onde está |
|---|---|
| Um projeto só; mais cota só pelo formulário oficial | 3.6 e etapa 3+ |
| Vínculo como autorização administrativa, IDs imutáveis, vínculo único, confirmação visual, amigo não muda o canal | 3.1 |
| Ações específicas, negação por padrão, conferência em cada operação | 3.2 |
| Perfil isolado, versionado, validado no servidor, sem mudar live em andamento | 3.3 |
| Revogação completa | 3.7 |
| Consentimento antes do primeiro uso e aviso na live | 3.8 |
| Retenção | 3.8 |
| Auditoria pseudonimizada | 3.10 |
| Entrada automática com controles próprios | 3.5 e etapa 4 |
| Antispam | 3.9 |
| Orçamento como estimativa; erros e tentativas na conta | 3.6 |
| Testes de paginação, retomada e repetidas | 3.6 e etapa 3 |
| Etapa 1 sem live, sem chat e sem credencial | 4 |
| Teto de 4.800 com 18 mensagens por hora | substituído pela divisão de 3.6 |

### 6.5 Segundo parecer (sobre a Revisão 3) e onde entrou na Revisão 4

**Conclusão da Liz:** a Revisão 3 está aprovada como desenho, com ajustes.
- A etapa 1 pode ser autorizada pelo Braga, com escopo fechado: vínculo, autorização, revogação, listagem e auditoria. Ficam de fora live, leitura de chat, perfil, credenciais e cota.
- Antes do código:
  - corrigir a exceção do interruptor geral;
  - apresentar a ela o plano técnico e os testes previstos.
- A etapa 2 foi aprovada conceitualmente, com os ajustes de privacidade.
- As etapas 3 e 4 ainda passam por revisão própria.

| Ajuste pedido | Onde está |
|---|---|
| O interruptor nunca bloqueia listar, revogar nem apagar dados; desligado, encerra as lives de amigos | 3.2 e 3.7 |
| Camada obrigatória determinística; "só observando" nunca vira autorização | 3.2 |
| Orçamento dinâmico: o teto dos amigos é 6.000 menos o gasto do Braga; 1.000 de reserva operacional | 3.6 |
| Contagem central e atômica | 3.6 |
| 5 h no limite gastam 3.200; "costuma caber" é estimativa | 3.6 |
| Ordem da revogação; sem despedida no chat ao revogar ou desligar | 3.7 |
| O que a auditoria guarda num encerramento | 3.10 |
| Consentimento com links da política, dos Termos do YouTube e da Política do Google, responsável, versão e data | 3.8 |
| "Memória volátil, sem armazenamento persistente"; a retenção do provedor de IA segue a dele | 1 e 3.8 |
| Deduplicação pelo ID da mensagem; fila com geração; três testes obrigatórios | 3.9 |

### 6.6 Terceiro parecer (sobre a Revisão 4) e onde entrou na Revisão 5

**Conclusão da Liz:** a Revisão 4 está favorável, com ajustes pontuais. A etapa 1 pode avançar para o plano técnico e a matriz de testes, mas isso não autoriza a implementação.

| Ajuste pedido | Onde está |
|---|---|
| Ação de listar vínculos, disponível com o interruptor desligado | 3.2 |
| Camada obrigatória com regras por ação; interruptor conferido conforme a ação | 3.2 |
| Teto rígido global de 9.000, inclusive para o Braga; a reserva de 1.000 nunca é consumida | 3.6 |
| Arredondamentos: 1 h 53, 3 h 34 e 4 h 41 | 3.6 |
| Retenção da auditoria, backups, temporários e cópias | 3.10 e pergunta 15 |
| "A Yui não armazena de forma persistente..."; o plano aponta onde logs e erros poderiam gravar conteúdo | 1, 3.8 e o plano técnico (seção 9) |
| Plano técnico e matriz de testes da etapa 1 | `docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA1.md` |

### 6.7 Parecer sobre a versão 1 do plano técnico e onde entrou na Revisão 6

**Conclusão da Liz:** a arquitetura é favorável, mas o plano ainda precisava de ajustes.
- **Aprovados:** o escopo, os módulos, a Porta A, a camada obrigatória e a decisão de backup e exclusão.
- **Pediam correção:**
  - a recuperação de falhas;
  - os testes em dois processos;
  - a retenção, que depende do Braga.

Não há autorização para código, mudança no repositório nem publicação.

| Ajuste pedido | Onde está |
|---|---|
| Encerramento recuperável entre exclusão, auditoria e avisos | 3.7 e plano (3.2 e 7) |
| Testes do caminho bot ↔ cérebro | plano (6 e 11.2) |
| Um escritor para cada evento | plano (8) |
| Código de 12 caracteres ou mais | 3.1 (16 caracteres) |
| Prazo para o arquivo atual e para os girados; decisão do Braga antes da implementação | 3.10 e pergunta 15 |
| Aceite formal da perda dos vínculos no disco | 3.10 e pergunta 16 |
| Mensagem original no histórico do Discord | 3.10 e plano (4.6) |
| Falha ao editar ou apagar sem expor IDs | plano (4.5 e 9) |
| "Pseudonimizados, não anônimos" | 3.10 e plano (8) |

### 6.8 Parecer final do plano técnico da etapa 1 (27/11)

**A Liz aprovou tecnicamente a versão 3 do plano técnico, com condições** (`docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA1.md`, seção 16).

Antes, ela revisou a versão 2 e pediu quatro ajustes, que estão na versão 3:
- a camada obrigatória explícita no cérebro;
- o canal aceitando só a conexão autenticada do bot;
- a retenção pela linha mais antiga, rodando também sem gravações novas;
- os IDs do diário tratados como identificadores operacionais.

Ela também concordou em deixar o prefixo dos botões fora do `discordGuard` e em mandar os avisos "pelo menos uma vez".

**Condições para implementar:**
1. As respostas do Braga às perguntas 15 e 16.
2. A proteção da rotina de retenção, já incluída no plano.
3. A autorização expressa do Braga.

**Nada foi implementado:** não houve código, commit nem publicação.
