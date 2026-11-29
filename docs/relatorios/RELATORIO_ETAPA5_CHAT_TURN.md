# Relatório da etapa 5: a conversa do Discord pelo cérebro (`chat.turn`) e o contexto por horas no cérebro (18/11/2026)

Pedido (próxima etapa autorizada pela Liz no relatório da etapa 4, §13, com os acréscimos dela de 18/11/2026): a conversa do Discord passa a ser respondida pelo **YuiCerebro**, e não mais pelo `llmHandler` do bot; o contexto por horas passa pelo canal. Condições: o cérebro dono do contexto e da montagem do histórico; o bot só como canal (manda os fatos, não decide escopo); o contexto do Braga separado do dos outros; a retenção de sempre; nenhuma falha de comunicação corrompe ou duplica um turno; sem a chave, tudo como hoje; testes de reinício (bot e cérebro), reconexão, mensagens simultâneas, conversas intercaladas sem vazamento e reinício **durante** a gravação de um turno. Sem misturar com logs, painel ou medição de hardware, e sem migrar o histórico antigo de uma vez.

**Situação:** pronto e testado **localmente**, atrás da mesma chave das etapas 3 e 4 (`YUI_CEREBRO_EXTERNO=true`). Nada foi para a produção, nada foi commitado, o `.env` real e os bancos reais não foram tocados, nenhum processo foi encerrado por PID achado em varredura (os testes encerram só o que abriram, pelo handle) e a IA de verdade não foi chamada (IA falsa nos testes). Sem a chave, o processo único é o de sempre: o texto do prompt que vai ao provedor foi conferido **byte a byte** antes e depois (§5).

O contrato ganhou a §8 em [ETAPA3_DONOS_E_CONTRATO.md](../arquitetura/ETAPA3_DONOS_E_CONTRATO.md).

## 1. O que mudou

**Arquivos novos**

| Arquivo | O que é |
|---|---|
| `src/cerebro/conversa.js` | O cérebro da conversa: `chat.turn`, `chat.commit` e `chat.forgetVoice`. Remonta o contexto dos fatos, decide o contexto por horas e o fio, monta o histórico e a memória, chama a IA, grava a troca uma vez, fila por conversa, anti-repetição |
| `src/discord/turnoCerebro.js` | O lado do bot: o **turno** (um pedido da fila ou um `/yui`) e os **passos** (`chat.turn`) com a chave por mensagem, a espera pelo cérebro e a repetição com a mesma chave, o aviso "indisponível", o commit no fim e os commits guardados para a reconexão |
| `src/core/ai/promptConversa.js` | As partes puras do prompt da conversa do Discord (base, identidade, regras, rádio, persona e humor do canal, memória, voz, definição das ferramentas, oferta da pesquisa), copiadas do `llmHandler` sem mudar um caractere. O cérebro usa este módulo; o `buildToolsDefinition` do bot também passou a usá-lo |
| `tests/test-chat-turn-unidade.js` | 30 testes num processo só (§5) |
| `tests/test-chat-turn.js` | 12 testes com processos de verdade (§5) |
| `docs/relatorios/RELATORIO_ETAPA5_CHAT_TURN.md` | Este relatório |

**Arquivos alterados**

| Arquivo | Mudança |
|---|---|
| `src/handlers/llmHandler.js` (CRLF preservado) | **Só com o cérebro separado:** cada pedido da fila (menos o rádio) vira um turno do cérebro no lugar do alvo do contexto (`processQueue`); o `generateResponse` dentro de um turno vai ao cérebro (`generateThroughCerebro`: só o acabamento de sempre fica aqui, como tirar o raciocínio e o rodapé do modelo); `addToHistory`, `getHistory` e `commitContext` anotam no turno em vez de gravar; a memória do prompt não é montada aqui (o cérebro monta); cérebro indisponível = aviso claro. Funções novas: `cerebroTurnFacts`, `channelFactsForCerebro`, `createAskTurnForCerebro`. A chamada principal leva `turnoPrincipal: true` (ignorado no processo único). O `buildToolsDefinition` chama o texto do módulo novo (saída idêntica) |
| `src/discord/commands/ask.js` | O `/yui` também vira um turno do cérebro com a chave ligada (a resposta privada só lê o contexto, como sempre); cérebro fora = o aviso de indisponível |
| `src/discord/canalCerebro.js` | Liga a conversa pelo cérebro (`setChatRemote`) junto das outras fachadas. A mudança do coordenador na reconciliação das DMs (`procurarNoHistorico` com `desdeMs`, `HISTORICO_FOLGA_MS`) foi preservada |
| `src/discord/modoSeparado.js` | **Tirada a recusa** do `YUI_CONTEXT_ENABLED=true` no bot separado |
| `src/cerebro.js` | Registra os métodos da conversa; a saúde do cérebro mostra os números da conversa (`conversa`) |
| `src/cerebro/metodos.js` | Só o comentário (a leitura e a gravação das falas agora são da conversa) |
| `src/core/context/contextStore.js` (CRLF) | `hasExchange` e `recordContextExchangeOnce` (grava uma troca uma vez, conferindo o próprio banco); `record` aceita `assistantAt` (a resposta com o instante da mensagem). Sem os campos novos, nada muda |
| `src/core/channel/server.js`, `protocol.js` | Prazo do handler por método (`handle(método, fn, { timeoutMs })`); sem ele, o prazo do canal, como antes |
| `src/core/ai/manager.js` | `chat()` aceita `sensitive: true` (nunca provedor anônimo); sem ele, nada muda |
| `src/cerebro/iaFalsa.js` (só teste) | A resposta também diz as marcas `tok-...` do histórico recebido, se havia identidade, ferramentas e voz no prompt e se a chamada foi sensível; arquivo de controle para a IA lenta ou fora |
| `src/discord/discordFalso.js` (só teste) | Entrada de mensagens falsas pelo `messageCreate` de verdade e saída das respostas num arquivo |
| `src/index.js` | Só no modo do Discord falso (teste): liga a entrada de mensagens |
| `tests/test-separacao.js` | O teste da recusa do contexto virou "o bot separado sobe com o contexto ligado e não abre os arquivos de contexto" |
| `scripts/run-ci.mjs`, `package.json` | `test:chatturnunidade` e `test:chatturn` na CI |
| Docs | `ETAPA3_DONOS_E_CONTRATO.md` (§8 e as pendências da §6), `ENVIRONMENT.md` (§6 e §11), `README_TESTES.md`, `docs/README.md`, `CONTEXTO_YUI.md` (uma linha: feita localmente, falta a validação da Liz) |

## 2. A fronteira bot × cérebro

### 2.1 O mapa do `llmHandler` (4,7 mil linhas)

| Parte | Onde está | Precisa do Discord? | Decisão |
|---|---|---|---|
| Entrada (`messageCreate`): Termos de Uso, banimento, nome/menção, anexos `.txt`/`.md`/`.log`, visão das imagens, as 10 mensagens recentes do canal (bloco CONTEXTO) | `events/messageCreate.js` | sim | **bot** (são os fatos) |
| Fila serial, limites por pessoa, "Processando...", progresso, entrega dividida | `llmHandler` (`addToQueue`, `processQueueItem`), `discord/longReply.js` | sim | **bot** |
| AutoMod por gatilho e o banimento automático | `llmHandler`, `banHandler` | sim (bancos e arquivos do bot) | **bot** (o "bloqueado" vai como fato) |
| Pré-rotas por código (Portas L listas, T lembretes, M mods, B biblioteca, N memória, R resumo do chat, G GTA, rádio, I imagem) | `chatIntents.js`, `listAssistant.js`, `reminders/assistant.js`, `modListResolver.js`, `libraryIntent.js`, `gtaChat.js`, `imageIntent.js` | algumas (rádio, resumo do canal) | **bot**, como estavam. As que já eram do cérebro continuam pelo canal (lembretes `reminders.route`, memória `memory.*`) |
| **A conversa com a IA**: prompt de sistema, persona, memória, histórico, contexto por horas, oferta de ferramentas e da pesquisa, provedores | `generateResponse`, `getHistory`, `contextTargetFor` | não | **cérebro** (`chat.turn`) |
| Gravação do histórico e do contexto | `addToHistory`, `recordContextTurn`, `recordMainExchange` | não | **cérebro** (`chat.commit`); o bot só diz o que aconteceu (a linha), o cérebro decide onde e se grava |
| Captura de memória ("meu nome é...") | `discordAdapter.captureFromUserText` | não | o bot extrai o fato do texto da própria pessoa e manda pelo canal (`memory.remember`, desde a etapa 3); o **cérebro decide o escopo e a retenção** |
| Ferramentas / MCP (o modelo escolhe pelo JSON): `download_audio`, `download_video`, `search_and_download_music`, `get_current_music`, `search_game`, `show_bot_menu`, `join_voice_call`, `leave_voice_call`, `check_steam`, `convert_currency`, `check_game_info`, `check_pc_compatibility`, `generate_image`, `ia_automod`, `gta_online`, `listar_lembretes`, `criar_lembrete`, `search_web`, rádio (`radio_*`) | `llmHandler` (despachante), `mcp_tools.json`, `mcpToolPanelHandler.js` (interruptores) | quase todas (arquivos, embeds, botões, call, membro, travas de download) | **a escolha é do cérebro** (ele monta a oferta e devolve o JSON); **a execução fica no bot** (§2.2) |
| Pesquisa na web na fila (agente) | `researchAgent`, `searchManager`, `runResearchFor` | não | buscas e leitura de páginas continuam no bot; **a síntese vai ao cérebro** (é um passo do turno) |
| TTS e voz na call | `services/tts`, `voiceHandler` | sim | **bot**. As regras de voz valem no cérebro (abaixo) |
| Rádio por voz/IA (`radioMode`) | `radioManager`, `radioMCPHandler` | sim | **bot** inteiro (o modelo só classifica comandos do player) |

### 2.2 Ferramentas: por que a execução fica no bot

Escolhi **a opção "ficam no bot"** em vez de "o cérebro pede ao bot por um método":
- quase todas produzem coisas do Discord **dentro da mesma resposta**: arquivo anexado, embed, botões, edição da mensagem "Processando...", entrada na call do membro, trava de download por pessoa, limite de upload do servidor. Levar isso para o cérebro exigiria serializar tudo de volta pelo canal, sem ganho;
- o contrato da etapa 3 (§4) já dizia que o `chat.turn` "devolve texto e ações": o cérebro devolve o texto, que pode ser o JSON da ação, e o despachante de sempre executa, com o motor de política de sempre (`guardToolCall`, que é do bot);
- o que é **decisão** ficou no cérebro: a oferta das ferramentas (o bot manda quais estão ligadas no servidor, que é configuração dele; o cérebro tira a pesquisa da conversa privada sem o `YUI_PRIVATE_SEARCH`, da espontânea, e tira tudo na voz);
- nada quebra em silêncio: cada ferramenta continua funcionando no modo separado, do mesmo jeito; os comentários que a Yui faz depois de uma ferramenta (Steam, cotação, jogo, imagem) também passam pelo cérebro.

### 2.3 O que ficou para depois (lista explícita)

1. **Fora da fila**, continuam na cadeia de IA do bot (não são conversa com a pessoa, ou não têm contexto): os comentários do `/chat_resumo` em botão e dos painéis (`interactionCreate`), o `sauceHandler`, a tradução e a análise do semanal do GTA (`engines/gtao`).
2. **No `/yui`**, a busca automática do `generateResponse` (a do LM Studio e do Gemini com `allowSearch`) não roda pelo cérebro (o backend `gateway` não pesquisa sozinho); a pesquisa por código do agente (Portas A, C e D) continua igual, e a síntese da pesquisa do `/yui` continua na cadeia do bot.
3. **A busca automática** do ramo "informação do jogo falhou" (`check_game_info` com `allowSearch`) também não roda pelo cérebro: a Yui responde só com o que o modelo sabe.
4. **A continuação** de respostas cortadas pelo limite de tokens ("continua...") é da cadeia do bot; pelo cérebro, a resposta vem como o backend devolveu.
5. **A pesquisa da fila** (buscas e leitura de páginas) continua no bot; só a síntese foi ao cérebro. Levar o agente inteiro para o cérebro é o passo natural seguinte (o cérebro já tem o `research.run`).
6. **O rádio** inteiro fica no bot.
7. **O bot que cai no meio de um turno** deixa o "Processando..." parado (o Discord não entrega de novo a mensagem). Guardar o id dessa mensagem para avisar "reiniciei, pede de novo" depois do reinício fica para a rodada de operação.
8. **O histórico em RAM do canal** (com o contexto desligado ou fora do escopo) começa vazio no cérebro quando a chave é ligada, e some quando o cérebro reinicia, como o buffer do bot sumia quando o bot reiniciava.
9. **A captura de memória** continua sendo extraída no bot (as regras são texto puro e só olham a fala da própria pessoa) e gravada no cérebro; movê-la para dentro do `chat.turn` mudaria quando ela acontece nos ramos de ferramenta.

## 3. Como funciona um turno

1. A mensagem chega ao bot (`messageCreate`), passa por Termos, ban, anexos e visão, e entra na fila, como sempre.
2. Na vez dela, o `llmHandler` cria o **turno** com os fatos (`cerebroTurnFacts`): o id e o instante da mensagem, quem, onde, se é DM, se mencionou a Yui, se é voz, a fala do autor, e a configuração do canal (prompt do servidor, persona do canal, rádio, ferramentas ligadas).
3. As pré-rotas por código rodam no bot. Se uma responde, o turno termina sem ir ao cérebro.
4. A chamada principal à IA vira o passo 1 (`chat.turn:<id>:1`). O cérebro remonta o contexto, decide o fio do contexto por horas, monta histórico, memória, persona e ferramentas, chama a IA e devolve o texto.
5. O bot faz o de sempre com o texto: executa a ferramenta, se for o JSON de uma; as guardas da pesquisa; a entrega; a fala na call. Cada outra chamada à IA vira o passo seguinte.
6. No fim, o bot manda o `chat.commit:<id>` com a linha do histórico e a do contexto (as mesmas que ele gravaria no processo único). O cérebro grava UMA vez, onde ele decidir.

## 4. As condições da Liz, uma por uma

| Condição | Como | Prova |
|---|---|---|
| 1. O cérebro dono do contexto e da montagem do histórico | Os arquivos `memory-context*` já eram dele (etapa 3). Agora ele também LÊ e GRAVA as falas e monta o histórico em RAM do canal; o bot não lê nem grava nada (o `getHistory` do bot devolve vazio dentro de um turno) | unidade B e D; ponta a ponta: as travas dos arquivos de contexto são do cérebro e o bot separado não abre esses arquivos (`test:separacao`) |
| 2. O bot só como canal | O bot manda fatos e a configuração do canal; o cérebro remonta papel, tipo de canal e escopo (`contextFromWire`), decide o contexto por horas (`isDirectCall` e `resolveContextTarget`), a persona, a memória e a oferta das ferramentas. O cérebro recusa fatos inválidos (id do turno, pessoa, plataforma, instante) | unidade B ("fatos inválidos"), A (o prompt) |
| 3. O contexto do Braga separado do dos outros | O fio do Braga em DM ou canal privado vai para o arquivo **pessoal** (`memory-context-personal.db`), só sai em chamada sensível, e a chamada sensível nunca vai a provedor anônimo; os outros no público. A memória: a do Braga permanente e privada; a dos outros com 30 dias, conferida no banco | ponta a ponta (cenários do Braga e do membro, com o conteúdo dos bancos), unidade B |
| 4. A retenção de sempre | O mesmo `contextStore` (TTL por fala, limites de falas e caracteres, limpeza horária no cérebro); a memória pelo mesmo `store` (`expires_at` nulo para o Braga, +30 dias para os outros) | ponta a ponta (memória de 30 dias e permanente), `test:context` (sem mudança) |
| 5. Falhas não corrompem nem duplicam | Chave por mensagem (`chat.turn:<id>:<passo>`, `chat.commit:<id>`); commit conferido pelo id e pelo próprio banco (fala com o mesmo instante e texto); fala e resposta numa transação só, com o instante da mensagem; o que acontece quando o bot ou o cérebro caem está no §8 do contrato | ponta a ponta: cérebro derrubado no passo, ANTES e DEPOIS de gravar, bot derrubado no meio |
| 6. Sem a chave, tudo como hoje | Tudo novo só liga com `isChatRemote()`; o prompt do processo único conferido byte a byte em 18 situações antes e depois (retrato do `generateResponse` com um provedor falso); o teste "sem a chave" da unidade D usa a cadeia do bot | §5 |
| 7. Testes | Reinício do bot e do cérebro no meio da conversa, reconexão do WebSocket, mensagens simultâneas (de várias pessoas e da mesma conversa), conversas intercaladas sem vazamento, reinício durante a gravação | §5 |
| 8. Escopo controlado | Nada de logs, painel ou medição de hardware | — |
| Acréscimo: não migrar o histórico antigo de uma vez | Nada é migrado nem muda de formato: os arquivos de contexto já eram do cérebro; o buffer em RAM do bot some no reinício, como sempre | §6 |

## 5. Testes e resultados

| Verificação | Resultado |
|---|---|
| `npm run test:ci` no padrão (`sql.js`) | **53/53** suítes (eram 51: entraram `test:chatturnunidade` e `test:chatturn`) |
| `npm run test:ci` com `YUI_DB_NATIVE=*` | **53/53** suítes |
| App (`cd apps/yui-app && npm test`) | **58/58** |
| `npm run test:tts-ia` (fora da CI, cobre o `llmHandler`) | **68/68** |
| `npm run test:docssync` | **14/14** |
| `npm run test:chatturnunidade` (novo, na CI) | **30/30**, ~11 s |
| `npm run test:chatturn` (novo, na CI) | **12/12**, ~65 s, nos dois motores |
| Retrato do prompt do processo único (18 situações), antes × depois | **idêntico** byte a byte |
| Fim de linha | conferido em cada arquivo mexido: nenhum misto; `llmHandler.js`, `contextStore.js`, `canalCerebro.js`, `index.js` e os demais CRLF continuam CRLF; os LF continuam LF; `mcp_tools.json` e `mcpToolPanelHandler.js` não foram tocados |

**`test:chatturnunidade`** (num processo só, sem rede, sem Discord):
- **A. Persona única:** em 11 situações (servidor com ferramentas, sem ferramentas, Braga em DM, memória, voz, conversa espontânea, persona e humor do canal, prompt do servidor, pesquisa desligada, rádio tocando, ambiente), o prompt de sistema que o cérebro manda à IA é **igual** ao que o processo único manda ao provedor. A chamada é marcada sensível (sem provedor anônimo) na conversa pessoal, com anexo e com qualquer memória no prompt.
- **B. O cérebro:** o fio pessoal do Braga e o público do membro não se cruzam; com escopo `owner`, o membro fica no histórico em RAM do canal e o Braga no contexto; a voz nunca entra no contexto, é sempre escopo público e leva o bloco de voz; o commit repetido e o commit depois de um "reinício" (fio relido do disco) não gravam de novo; pedidos simultâneos da mesma conversa são atendidos em ordem e os de conversas diferentes em paralelo; quatro pessoas ao mesmo tempo, três rodadas, sem vazamento; IA fora; anti-repetição; a oferta da pesquisa (DM privada sem, servidor com, espontânea sem); o `/yui` privado só lê; fatos inválidos recusados.
- **C. O bot:** chaves por mensagem e por passo, o commit uma vez; a conexão cai no meio e o passo é repetido com a mesma chave (a IA roda uma vez); cérebro fora: o aviso depois da janela e, depois dela, na hora; o commit guardado sai na reconexão, antes do passo seguinte.
- **D. A fila de verdade:** a resposta vem do cérebro, o segundo turno vê o primeiro, o bot não guarda histórico, a chave é o id da mensagem; cérebro fora: aviso e a fila segue, e os pedidos perdidos não entram no contexto; sem a chave, a cadeia do bot responde como sempre.

**`test:chatturn`** (processos de verdade: cérebro, bot com o Discord falso recebendo mensagens pelo `messageCreate`, IA falsa):

| Cenário | O que prova |
|---|---|
| Subida | o bot separado sobe com `YUI_CONTEXT_ENABLED=true`; as travas dos arquivos de contexto são do cérebro |
| O Braga em DM | resposta do cérebro com a persona pessoal; o fio no arquivo PESSOAL (3 trocas inteiras); nada no público; a memória "O nome do usuário é ..." na memória pessoal, **permanente**; a memória lembrada no turno seguinte; chamada sensível |
| Um membro no servidor | fio público; memória na do Discord com **30 dias**; nada na pessoal; ferramentas do servidor oferecidas pelo cérebro |
| Quatro pessoas intercaladas, de uma vez | o Braga em DM, duas pessoas no mesmo canal e a mesma pessoa em outro canal: cada resposta vê só o próprio fio, na ordem |
| Simultâneas da mesma conversa | três mensagens de uma vez: cada uma vê as anteriores; no banco, na ordem e uma vez cada |
| Reconexão | o cérebro reinicia; o MESMO bot reconecta sozinho; o fio continua (veio do disco) |
| Cérebro fora | "a Yui está indisponível agora" dentro da janela; a seguinte, na hora; quando o cérebro volta, a conversa segue sem as mensagens do período fora |
| Cérebro derrubado durante um passo | o bot espera, repete com a MESMA chave; uma resposta só; o turno entra uma vez |
| Cérebro derrubado DEPOIS de gravar | o commit guardado no bot chega ao cérebro novo, que reconhece a troca já gravada ("não entrou de novo"); uma vez, inteira |
| Cérebro derrubado ANTES de gravar | o commit guardado chega ao cérebro novo e grava; uma vez, inteira |
| Bot derrubado no meio (IA lenta) | o turno interrompido não entra no contexto; o bot volta e a conversa segue |
| Parada limpa | travas e segredo do canal saem |

## 6. O histórico antigo (acréscimo da Liz)

- **Nada foi migrado.** Os arquivos `memory-context.db` e `memory-context-personal.db` já tinham o cérebro como dono desde a etapa 3 (com a chave ligada) e não mudam de formato.
- **O que muda nos dados:** só no modo separado, a fala e a resposta de uma troca ganham o instante da **mensagem** (antes, o instante da gravação). É o que deixa a troca junta na ordem do disco e serve de chave natural do turno. As trocas antigas continuam válidas e vencem pelo prazo de sempre.
- **Associação ao usuário certo:** a chave do fio é a de sempre (`dm:<pessoa>` ou `ch:<canal>:u:<pessoa>`), calculada pelo cérebro a partir dos fatos; não há fio sem dono.
- **O buffer em RAM do bot** (contexto desligado ou fora do escopo) não é levado: ele sumia a cada reinício do bot e começa vazio no cérebro. Se um dia for preciso levá-lo, a regra seria a mesma chave por canal (`canal:<id>`), só para a ligação da chave.

## 7. Riscos

- **Com a chave desligada (como está):** o `llmHandler` ganhou desvios que só ligam com o canal do cérebro instalado; o texto do prompt foi conferido byte a byte; o `buildToolsDefinition` mudou de lugar (mesma saída, conferida); o `contextStore` ganhou funções novas e um parâmetro opcional; o servidor do canal e o AI Manager ganharam parâmetros opcionais. A CI inteira (53 suítes nos dois motores) e o `test:tts-ia` passaram.
- **Duas cópias do texto do prompt:** o `generateResponse` do bot continua com o texto dele (há testes que conferem o código-fonte do `llmHandler`), e o cérebro usa o `promptConversa.js`. A parte A do `test:chatturnunidade` falha se os dois divergirem; quem mudar um precisa mudar o outro.
- **Fila presa até 15 s** no primeiro pedido depois de o cérebro cair (a janela de espera, para cobrir um religamento). Depois disso o aviso sai na hora.
- **IA mais lenta pelo cérebro?** Um salto a mais pelo canal local (milissegundos). O backend do cérebro é o `gateway`, sem o LM Studio nem as ferramentas nativas do Gemini da cadeia do bot: com a chave ligada, a Yui do Discord conversa pelos mesmos provedores do app, usando o JSON de ferramentas (como a cadeia do bot já fazia com Groq, HF e Cloudflare). O tamanho máximo da resposta passa a ser o do backend do cérebro (`AI_MAX_TOKENS`, padrão 1500), e não os limites por provedor da cadeia do bot (`YUI_REPLY_MAX_TOKENS`).
- **RAM no notebook:** o histórico em RAM sai do bot e vai para o cérebro (no máximo 500 canais × 10 falas, como antes). A medição no ASUS continua pendente (etapa 4, §11).
- **Testado só com a IA falsa e o Discord falso.** O primeiro uso real precisa ser acompanhado.

## 8. Decisões para a Liz e o Braga

1. **Ferramentas no bot** (§2.2): o cérebro escolhe, o bot executa. Concorda, ou alguma ferramenta deve virar ação pedida pelo cérebro já na próxima rodada?
2. **A espera de 15 s** pelo cérebro antes do aviso "indisponível" (`YUI_CHAT_ESPERA_CEREBRO_MS`): suficiente para um religamento limpo; um religamento à força leva ~75 s por causa das travas (etapa 4). Aumentar, diminuir ou manter?
3. **O bot que cai no meio de um turno** deixa a mensagem sem resposta. Vale guardar o id do "Processando..." para avisar depois do reinício (item 7 do §2.3)?
4. **O `/yui` e os comentários fora da fila** (itens 1 a 3 do §2.3): levar ao cérebro na próxima rodada, junto da pesquisa inteira?
5. **Ligar na produção:** só depois das pendências da etapa 4 (medição no ASUS, teste como SYSTEM, logs e painel) e com o OK do Braga. Rollback continua sendo desligar a chave.

## 9. Revisão da Liz (18/11/2026)

**Decisão:** etapa 5 aprovada tecnicamente para o desenvolvimento isolado. Sem autorização para a produção.

| Item | Decisão da Liz |
|---|---|
| Ferramentas executadas no bot | **Aprovado.** O JSON do cérebro é um **pedido**, não uma autorização: o `guardToolCall` continua obrigatório no bot, o bot valida de novo permissões, argumentos e contexto, e o cérebro nunca contorna as políticas mandando uma chamada de ferramenta |
| Espera de 15 s | **Manter.** Repetir com a mesma chave, nenhuma chamada paralela à IA para o mesmo turno, o aviso se não voltar, os commits pendentes reconciliados depois. O prazo nunca pode gerar uma segunda resposta para a mesma mensagem |
| "Processando..." | **Implementar.** Guardar o id da mensagem original e o da mensagem "Processando...", o canal e a conversa, o estado do turno e a hora da última atualização. Depois do reinício, o bot atualiza a mensagem (interrompido, ou a Yui de volta), sem deixá-la parada para sempre e sem nunca editar a mensagem de outra conversa ou de outro turno |
| Próxima rodada | **Aprovação parcial, por partes.** Primeiro, a pesquisa inteira no cérebro (busca automática, escolha das fontes, leitura, síntese e organização); depois, o `/yui` sem depender do bot para a pesquisa e a síntese (o bot fica só com a interface e a execução das ferramentas); os comentários fora da fila analisados à parte; o `sauceHandler` e o semanal do GTA numa rodada posterior |
| Prompt em duas cópias | Não manter duas fontes. Um módulo compartilhado só, ou uma geração controlada, com teste de equivalência |
| Limite de tokens | O `AI_MAX_TOKENS=1500` não substitui os limites de cada provedor: o cérebro respeita a configuração e a capacidade de cada um, com um teto global de segurança |

**Relatório pedido para a próxima rodada:** isolamento entre usuários, falhas e reconexões, idempotência, limites por provedor e o uso de RAM e CPU no ASUS.

**Conferência do coordenador:** a garantia das ferramentas já vale no código. O texto do cérebro entra no mesmo despachante do processo único (`llmHandler`, `guardToolCall` antes de qualquer ferramenta, e as travas de sempre: ferramenta desligada no servidor, voz, anexo). Mas ainda **não há um teste** que prove que um JSON de ferramenta vindo do cérebro é barrado pelo motor em `enforce`. Esse teste entra na próxima rodada. A medição no ASUS continua dependendo do OK do Braga, porque o notebook é a produção.
