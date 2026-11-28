# Relatório da etapa 6: a pesquisa inteira no cérebro e os ajustes da Liz na etapa 5 (18/11/2026)

Pedido (revisão da Liz no relatório da etapa 5, §9, e a próxima rodada autorizada):
- **A. Ajustes da etapa 5:** uma fonte só para o texto do prompt; os limites de tokens de cada provedor no cérebro, com um teto global; o "Processando..." guardado para o bot avisar depois de um reinício; um teste provando que o JSON de ferramenta do cérebro é um pedido e não uma autorização; um teste provando que o prazo nunca gera uma segunda resposta.
- **B. A pesquisa inteira no cérebro (a prioridade da Liz):** a da fila e a do `/yui`, com a busca automática, a escolha das fontes, a leitura das páginas, a síntese e a organização dos resultados. O bot fica só com a interface (o progresso e a entrega) e a execução das ferramentas. Todas as regras de privacidade e segurança de hoje, idempotência por mensagem, o mesmo aviso de indisponível e o mesmo isolamento entre usuários do `chat.turn`.
- **Fora desta rodada:** os comentários fora da fila (só uma análise curta, §2.3), o `sauceHandler` e o semanal do GTA.

**Situação:** pronto e testado **localmente**, atrás da mesma chave das etapas 3 a 5 (`YUI_CEREBRO_EXTERNO=true`). Nada foi para a produção, nada foi commitado, o `.env` real, os bancos reais, `C:\Yui`, `C:\Tools` e o notebook não foram tocados, nenhum processo foi encerrado por PID achado em varredura (os testes encerram só o que abriram, pelo handle) e nenhum teste chama IA ou buscador de verdade (IA e busca falsas). Sem a chave, o processo único é o de sempre: o que ele manda ao provedor foi conferido **byte a byte** em 19 situações antes e depois (§5).

O contrato ganhou a §9 em [ETAPA3_DONOS_E_CONTRATO.md](../arquitetura/ETAPA3_DONOS_E_CONTRATO.md).

## 1. O que mudou

**Arquivos novos**

| Arquivo | O que é |
|---|---|
| `src/cerebro/pesquisa.js` | A pesquisa do Discord no cérebro: `research.turn` (a da fila, inclusive o ramo antigo) e `chat.yui` (o `/yui` inteiro depois das pré-rotas do bot). O agente de sempre (`core/ai/researchAgent.js`) pelo adaptador do Core (`core/ai/research.js`), com a síntese pela IA do cérebro e o prompt de sistema da conversa do Discord. O progresso sai como evento `research.progress` com a chave do pedido |
| `src/core/ai/limitesTokens.js` | Os limites de tokens da resposta: a tabela da cadeia do bot (uma fonte só para os dois processos), a capacidade de cada provedor, o teto global e a regra "o menor dos três" (§6) |
| `src/core/ai/limpezaResposta.js` | A limpeza da resposta da IA (raciocínio, chamada de ferramenta escrita como texto, embrulho JSON) e as frases de sistema, MOVIDAS do `llmHandler` sem mudança (conferido: corpo idêntico). O cérebro precisa da mesma limpeza para o `/yui` e a síntese |
| `src/discord/processandoGuardado.js` | O "Processando..." guardado: o registro atômico em `<DATABASE_DIR>/processando-bot.json` e a recuperação depois de um reinício (§4, A3) |
| `src/cerebro/buscaFalsa.js` (só teste) | Buscadores e leitor de páginas falsos no cérebro (só com `NODE_ENV=test`), com registro de cada busca e controle de atraso, falha e "sem resultados" |
| `tests/test-pesquisa-cerebro-unidade.js` | 24 testes num processo só (§5) |
| `tests/test-pesquisa-cerebro.js` | 9 testes com processos de verdade (§5) |
| `scripts/medir-dois-processos.mjs` | Medição de RAM e CPU dos dois processos para o ASUS, só lendo o estado que o supervisor já grava (§7) |
| `docs/relatorios/RELATORIO_ETAPA6_PESQUISA.md` | Este relatório |

**Arquivos alterados**

| Arquivo | Mudança |
|---|---|
| `src/handlers/llmHandler.js` (CRLF preservado) | **A1:** o `generateResponse` monta o prompt de sistema pelo `promptConversa.js` (nenhuma cópia do texto ficou aqui); o `searchOfferedFor` também vem de lá. A tabela de `max_tokens` dos provedores vem do `limitesTokens.js` (mesmos números). A limpeza (`stripThinking` e companhia), o `isSystemReply`, o `searchFailureNote` e o corpo do `buildSearchContext` foram para o Core (mesmo código; o `llmHandler` importa). **Só com o cérebro separado:** a pesquisa da fila (Portas B e C e o ramo antigo) vai ao cérebro (`researchForQueue`); o passo pelo cérebro leva a busca automática (`allowSearch`) e devolve o rodapé "🔎 Search"; o "Processando..." de cada turno fica guardado até o fim do turno, com o estado |
| `src/discord/turnoCerebro.js` | O turno ganhou `research` (o `research.turn`) e `yui` (o `chat.yui`), com o progresso ligado só ao pedido daquela chave; o passo devolve `usedSearch` e o motivo da busca que não deu certo |
| `src/discord/commands/ask.js` | Com a chave: depois das pré-rotas do bot (listas, lembretes, mods), o `/yui` inteiro vai num `chat.yui` só. Sem a chave, o caminho de sempre |
| `src/cerebro/conversa.js` | A busca automática no passo (só a fala do autor vai ao buscador; nunca em conversa sensível nem com a pesquisa desligada), a nova resposta com a mesma web, `tokensPorProvedor` em toda chamada e o turno com pesquisa fora do contexto por horas (o commit ignora a linha do contexto) |
| `src/cerebro.js` | Registra `research.turn` e `chat.yui`; a saúde mostra a pesquisa e a tabela dos limites de tokens; a busca falsa só nos testes |
| `src/core/ai/manager.js` | `chat()` e `isolatedChat()` aceitam `tokensPorProvedor` (o cérebro); sem ele, o `AI_MAX_TOKENS` de sempre (o app não muda) |
| `src/gateway/router.js` (CRLF) e `src/gateway/providers.js` | O roteador aceita `maxTokensFor(provedor)` por chamada (sem ele, nada muda); um provedor próprio do `YUI_GATEWAY_CUSTOM` pode declarar `maxTokens` |
| `src/core/ai/searchIntent.js`, `src/core/ai/searchManager.js` (CRLF) | Receberam o `searchFailureNote` e o `buildSearchContext` (movidos do `llmHandler`, mesmo texto) |
| `src/index.js` (CRLF) | Só com o cérebro separado: liga o registro do "Processando..." e avisa os que ficaram de uma queda quando o Discord fica pronto |
| `src/discord/discordFalso.js` (só teste) | Ids numéricos nas respostas (como o Discord) e um `channels.fetch` que relê e edita as mensagens pelo arquivo de saída |
| `src/cerebro/iaFalsa.js` (só teste, CRLF) | Pode pedir uma ferramenta (`ferramentaJson`) quando o prompt as oferece, e responde ao otimizador da busca |
| `tests/test-persona.js`, `tests/test-tts-ia.js`, `tests/test-tts-integration.js` | As conferências do código-fonte do prompt agora olham o `promptConversa.js` (onde o texto mora) E conferem que o `llmHandler` passa a persona, a memória e a voz ao módulo. Nada ficou mais fraco: cada marca continua conferida, e o teste da persona ainda prova que o `llmHandler` não tem mais cópia do texto |
| `tests/test-llm-safety.js` | A conferência "a fila chama o agente só pelas Portas B e C, com `sensitive: privateChat`" agora conta as chamadas ao `researchForQueue` (e exige zero chamadas diretas ao `runResearchFor` na fila) e confere que, no processo único, o `researchForQueue` repassa os mesmos parâmetros ao `runResearchFor` |
| `scripts/run-ci.mjs`, `package.json` | `test:pesquisaunidade` e `test:pesquisa` na CI |
| Docs | `ETAPA3_DONOS_E_CONTRATO.md` (§9), `content_pt/ENVIRONMENT.md` (§11: variáveis novas e a tabela dos limites), `README_TESTES.md`, `docs/README.md`, `CONTEXTO_YUI.md` (uma linha) |

## 2. A fronteira bot × cérebro

### 2.1 A pesquisa

| Parte | Antes (etapa 5, com a chave) | Agora |
|---|---|---|
| Decidir que o turno pede pesquisa: o modelo chamou `search_web` (Porta B), a guarda trocou uma promessa vazia (Porta C), o pedido explícito sem ferramenta nativa | bot | **bot** (depende do que o bot executou e entregou; as funções de decisão são as puras do Core, as mesmas nos dois modos) |
| A porta da conversa privada (`YUI_PRIVATE_SEARCH`, pedido explícito), voz e conversa espontânea | bot | **bot e cérebro**: o bot recusa antes de pedir; o cérebro confere de novo com o contexto que ELE remonta (nunca confia no bot) |
| A consulta (na privada, só o texto literal), os buscadores, a escolha das fontes, a leitura das páginas, a síntese e a organização das fontes | bot (só a síntese ia ao cérebro) | **cérebro** (`research.turn`) |
| O ramo antigo (`YUI_RESEARCH_ENABLED=false`): busca rápida, leitura e resposta com a web | bot | **cérebro** |
| A busca automática do passo (`allowSearch`: o "jogo não encontrado" na fila e o `/yui`) | não rodava pelo cérebro (etapa 5, §2.3, itens 2 e 3) | **cérebro** |
| O `/yui`: Porta A, a resposta, Portas C e D, a nova resposta com a mesma web | bot (os passos de IA iam ao cérebro) | **cérebro** (`chat.yui`) |
| As pré-rotas do `/yui` que são ferramentas do bot (listas pessoais, lembretes, lista de mods do Modrinth) e os dados do jogo que entram na pergunta | bot | **bot** (são execução de ferramenta e dados do bot) |
| O progresso na mensagem "Processando..." e a entrega | bot | **bot** (o progresso chega como evento com a chave do pedido) |
| As cotas dos buscadores (`secrets/search-budget.json`) | os dois processos gravavam (bot na fila, cérebro no app) | **só o cérebro** (com a chave): um escritor só |

### 2.2 Como funciona uma pesquisa da fila

1. A mensagem entra na fila do bot e vira um turno do cérebro (etapa 5). A chamada principal à IA é o passo 1 (`chat.turn`).
2. Se o modelo chamou `search_web` (ou a guarda decidiu pesquisar), o bot confere as portas de sempre e pede `research.turn` com a chave `research.turn:<id da mensagem>:1`, mandando só os fatos do turno e o pedido (a pergunta é SÓ a fala do autor).
3. O cérebro remonta o contexto (papel, escopo, privada), roda o agente (buscadores, fontes, páginas, síntese), manda o progresso como evento com a chave e devolve o texto pronto (resposta com fontes, resumo com links ou o motivo).
4. O bot entrega, grava a linha curta no histórico e manda o `chat.commit`. O cérebro já marcou o turno como "pesquisado": a linha do contexto por horas desse turno é recusada.

No `/yui`, depois das pré-rotas do bot, vai um pedido só (`chat.yui:<id da interação>`) e o cérebro faz a sequência inteira; o bot mostra o progresso e entrega.

### 2.3 Os comentários fora da fila (análise pedida)

- **O que são:** o comentário curto (até 15 palavras) que a Yui escreve embaixo do embed nos comandos manuais `/steam` e `/cotacao` (`src/events/interactionCreate.js`), e os comentários dos painéis e do `/chat_resumo` em botão. São uma chamada à IA sem ferramentas e sem busca (`allowSearch: false`, `disableTools: true`, `isInternalComment`).
- **De que dependem hoje:** do `generateResponse` do bot, FORA de um turno. Com a chave ligada, eles continuam usando a cadeia de IA do próprio bot (as chaves do `.env` e o Gateway em processo do bot), com o prompt do servidor e a persona do canal do bot, e leem o histórico em RAM do canal no bot, que agora fica vazio (o histórico é do cérebro). Funcionam, mas são o último uso da IA pelo bot.
- **Como levá-los ao cérebro depois:** um tipo de turno próprio (por exemplo `call.entry = comentario`, chave `comentario:<id da interação>`), com um passo só, sem histórico (`noHistory`), sem memória, sem ferramentas, sem gravar nada (sem `chat.commit`), com os fatos do canal que o bot já monta (`channelFactsForCerebro`). O bot cria esse turno nos três pontos e chama o mesmo `generateThroughCerebro`. Risco baixo: não toca em contexto nem em memória. Cérebro fora: o comentário simplesmente não sai (o embed já sai sem depender dele, como hoje quando a IA falha).

### 2.4 O que ficou para depois (lista explícita)

1. **Os comentários fora da fila** (§2.3), o `sauceHandler` e a tradução e a análise do semanal do GTA continuam na cadeia de IA do bot.
2. **As decisões de guarda da fila** (Portas B, C e D: "pesquisar ou não", "a resposta é só promessa") continuam no bot, porque dependem do que o bot executou (ferramentas) e entregou. Elas são funções puras do Core, iguais nos dois modos; levá-las ao cérebro exigiria levar junto o despachante das ferramentas.
3. **(Resolvido no §11: retomada sem repetição cega.)** **A pesquisa interrompida por um REINÍCIO do cérebro** roda de novo no cérebro novo (a busca gasta mais uma unidade da cota). Uma queda só da conexão não repete a busca (o cache do canal devolve a que está rodando). Guardar em disco o resultado de uma pesquisa para atravessar o reinício gravaria texto da web (e, na privada, o resultado de uma pesquisa privada) no disco; não fiz de propósito.
4. **O "Processando..." do `/yui`** não é guardado: a resposta adiada vence sozinha em 15 min no Discord ("o aplicativo não respondeu") e guardar o token da interação em disco seria um risco.
5. **(Resolvido no §11: o painel vale no cérebro.)** **O ajuste de `max_tokens` pelo painel do Discord** vale só na cadeia do bot (processo único). No cérebro valem as variáveis do §6.
6. **(Resolvido no §11: limites unificados.)** **O app** continua com o `AI_MAX_TOKENS` único (de propósito: a Liz pediu o limite por provedor para o cérebro da conversa; mudar o app é decisão à parte, §9).
7. **Medição no ASUS:** depende do OK do Braga (§7).

## 3. As garantias, uma por uma

| Garantia | Como |
|---|---|
| Uma busca não roda duas vezes por causa de uma reconexão | A chave por mensagem (`research.turn:<id>:<n>`, `chat.yui:<id>`) e o cache do canal no cérebro: um pedido repetido enquanto o primeiro ainda roda espera o MESMO resultado; o handler da pesquisa não é cancelado quando a conexão cai |
| O prazo nunca gera uma segunda resposta | Sem resposta a tempo, o bot entrega o aviso de indisponível uma vez e descarta o turno; a resposta tardia do cérebro não tem para onde ir; a repetição posterior com a mesma chave devolve o resultado guardado, sem chamar a IA de novo |
| Cérebro fora | O mesmo aviso do `chat.turn` ("a Yui está indisponível agora"), com a mesma espera de 15 s |
| Isolamento entre usuários | O mesmo do `chat.turn`: cada pedido monta o seu (nada compartilhado), o contexto é remontado pelo cérebro, o progresso vai só à chave do pedido, a evidência de uma pesquisa nunca chega a outra |
| Privacidade | A privada só com `YUI_PRIVATE_SEARCH`, consulta só do texto literal (a do modelo e a justificativa pessoal ficam de fora), síntese sem provedor anônimo e sem o canal, progresso sem a consulta, log sem a consulta |
| Web como dado | O mesmo `llmSafety` (cerca de dado não confiável, links e menções neutralizados, fontes anexadas pelo código), agora no cérebro |
| Pesquisa fora do contexto por horas | O bot não manda a linha do contexto de um turno com pesquisa; e o cérebro, que marcou o turno, a recusa se ela vier |

## 4. Os pedidos da Liz, um por um

| Pedido | Como foi atendido | Prova |
|---|---|---|
| **A1.** Uma fonte só para o texto do prompt | O `generateResponse` chama `buildConversationSystemPrompt` (do `promptConversa.js`) com os dados do Discord; o texto saiu do `llmHandler` (e a regra `NEVER_PROMISE_RULE_NO_TOOLS` duplicada também). O teste de equivalência bot × cérebro continua | O retrato do que o processo único manda ao provedor (o corpo inteiro da requisição: sistema, histórico, pergunta e `max_tokens`) em **19 situações**, antes e depois: **idêntico byte a byte** (308.794 bytes, o mesmo hash). `test:chatturnunidade` parte A (11 situações) passa. As conferências de código-fonte (`test:persona`, `test:tts-ia`, `test:tts-integration`) olham o módulo e conferem que o `llmHandler` passa persona, memória e voz |
| **A2.** Limites de tokens por provedor, com teto global | O cérebro manda a cada provedor o menor entre o configurado, a capacidade e o teto global (§6); a tabela da cadeia do bot é a mesma (uma fonte só) | `test:pesquisaunidade` A: padrões iguais aos do bot; `YUI_REPLY_MAX_TOKENS` cortado pela capacidade e pelo teto; `YUI_CEREBRO_MAX_TOKENS`; o roteador com troca de provedor (1024 e 300 na mesma chamada); o AI Manager com o Gateway de verdade e fetch falso (Groq 1024, Gemini 2048; sem o pedido, 1500 nos dois); toda chamada do cérebro leva o pedido |
| **A3.** "Processando..." guardado | `processando-bot.json` com gravação atômica e validade; estados `processando`, `pesquisando`, `entregando`; recuperação que só edita o que confere (§9 do contrato) | Unidade: gravação, estados, arquivo ilegível ao lado; a recuperação edita só a mensagem certa e recusa a já respondida, a de outra mensagem original, a de outro autor e a de outro canal; vencida não é editada; erro passageiro fica para a próxima. Ponta a ponta: o bot derrubado no meio da pesquisa; na volta o "Processando..." vira o aviso, o registro sai e um registro de OUTRA conversa apontando para uma resposta já entregue não é editado |
| **A4.** O JSON de ferramenta do cérebro é um pedido | O caminho já era esse; agora há o teste | Unidade e ponta a ponta: com `YUI_POLICY_MODE=enforce` e a regra negando (`POLICY_CHAT_AUTONOMY=DENY`), o `generate_image` pedido pelo cérebro é negado pelo `guardToolCall` (e auditado). Unidade: ferramenta desligada no servidor, voz e anexo continuam barrando o JSON do cérebro |
| **A5.** O prazo nunca gera uma segunda resposta | O caminho já era esse; agora há o teste com o canal de verdade | Unidade: o handler do cérebro estoura o prazo (IA lenta): um aviso só, nenhuma segunda resposta depois que a IA termina, uma chamada só à IA, e a repetição posterior com a mesma chave devolve o guardado sem chamar a IA. A conexão cortada no meio (cabo TCP entre o bot e o cérebro): a repetição com a mesma chave não busca de novo. O commit pendente sai na reconexão, uma vez |
| **B.** A pesquisa inteira no cérebro | §2 e §3 | Unidade: pública, privada recusada e liberada (literal, sensível, sem o canal), recusas, ramo antigo, busca automática, `/yui` inteiro (inclusive pelo `ask.js` de verdade, num `chat.yui` só), o Braga em DM e um membro ao mesmo tempo. Ponta a ponta: todas as buscas e leituras no processo do cérebro (pelo pid), rajada de 8 pesquisas de 4 pessoas sem vazamento, quedas no meio |

## 5. Testes e resultados

| Verificação | Resultado |
|---|---|
| `npm run test:ci` no padrão (`sql.js`) | **55/55** suítes (eram 53: entraram `test:pesquisaunidade` e `test:pesquisa`). A primeira rodada deu 54/55: a conferência de código-fonte do `test:llmsafety` contava as chamadas ao `runResearchFor` na fila; ajustada para o `researchForQueue` (sem enfraquecer, §1) |
| `npm run test:ci` com `YUI_DB_NATIVE=*` | **55/55** suítes |
| App (`cd apps/yui-app && npm test`) | **58/58** |
| `npm run test:tts-ia` (fora da CI, cobre o `llmHandler`) | **68/68** |
| `npm run test:docssync` | **14/14** |
| `npm run test:pesquisaunidade` (novo, na CI) | **24/24** |
| `npm run test:pesquisa` (novo, na CI) | **9/9**, ~45 s |
| `npm run test:chatturnunidade` / `test:chatturn` (etapa 5) | 30/30 e 12/12 (sem mudança) |
| Retrato do que o processo único manda ao provedor (19 situações), antes × depois | **idêntico** byte a byte |
| Corpo da limpeza movida para o Core × o do `llmHandler` de antes | **idêntico** (conferido por script) |
| Fim de linha | conferido em cada arquivo mexido: nenhum misto; `llmHandler.js`, `router.js`, `cerebro.js`, `index.js`, `iaFalsa.js`, `searchManager.js`, `run-ci.mjs`, `package.json` e `ENVIRONMENT.md` continuam CRLF; os LF continuam LF; `mcp_tools.json` e `mcpToolPanelHandler.js` não foram tocados |

Falhas antigas fora da CI, iguais às das etapas anteriores: `test:researchentries` (as 2 de sempre, `+yui` com pré-rota e Q28, e a que confere que `src/core/api/server.js` é LF puro: esse arquivo já estava CRLF na pasta de trabalho antes desta rodada, mudado por outra pessoa; não mexi nele) e `test:llmlimits` (o `await` sem fim da linha 477).

**`test:pesquisaunidade`** (num processo só, sem rede):
- **A. Limites por provedor:** padrões iguais aos da cadeia do bot; as três fontes do configurado; capacidade e teto cortando; JSON inválido ignorado; o roteador e o AI Manager com o Gateway de verdade (fetch falso); toda chamada do cérebro com o limite por provedor.
- **B. A pesquisa no cérebro:** `research.turn` público (fontes organizadas, síntese isolada e sem ferramentas, páginas lidas, progresso só com a chave, o turno fora do contexto mesmo se o bot mandar a linha); privada recusada sem `YUI_PRIVATE_SEARCH` (nada sai); privada liberada só para o Braga (consulta literal sem a justificativa pessoal nem a consulta do modelo, síntese sensível, sem a intenção do modelo); recusas (voz, espontânea, pesquisa desligada); o Braga em DM e um membro ao mesmo tempo (cada um só a própria evidência e o próprio progresso; o progresso da privada sem a consulta); ramo antigo; busca automática (só a fala do autor, otimizador isolado e sem provedor anônimo, nunca sensível, nunca com a pesquisa desligada); `/yui` com a busca automática e com a Porta C; a privada do Braga pesquisando o pedido explícito.
- **C. O canal de verdade:** a conexão cortada no meio da pesquisa (a repetição usa o cache; uma busca); o prazo estourando (um aviso, nenhuma segunda resposta, uma chamada à IA, a repetição usa o guardado); o commit pendente de um turno com pesquisa reconciliado (uma vez, sem a linha do contexto).
- **D. Ferramentas:** o pedido negado em `enforce` (e auditado); ferramenta desligada, voz e anexo; a pesquisa da fila pelo `research.turn` com a chave da mensagem; o `/yui` do `ask.js` num `chat.yui` só.
- **E. O "Processando..." guardado:** arquivo, estados, ilegível; a recuperação que só edita o que confere; a fila guardando durante o turno e apagando no fim; no processo único nada é guardado.

**`test:pesquisa`** (processos de verdade: cérebro com IA e busca falsas, bot com o Discord falso):

| Cenário | O que prova |
|---|---|
| Subida e repouso | os dois processos sobem; RAM e CPU em repouso |
| Rajada de 8 pesquisas de 4 pessoas | todas respondidas, cada uma com a própria pergunta (sem vazamento); RAM e CPU sob carga |
| Um membro pela ferramenta | busca, leitura, síntese e fontes no processo do CÉREBRO (conferido pelo pid de cada busca); progresso na mensagem dele; nada no contexto |
| O Braga em DM e um membro ao mesmo tempo | cada um só a própria evidência; a do Braga privada, com o texto literal, síntese sensível, progresso sem a consulta |
| Pela guarda | pedido explícito sem a ferramenta: o bot pede, o cérebro pesquisa |
| Cérebro derrubado durante a pesquisa | o bot espera, repete com a mesma chave no cérebro novo, uma resposta só (a busca perdida roda de novo, uma vez) |
| Bot derrubado durante a pesquisa | na volta, o "Processando..." recebe o aviso; o registro sai; o de outra conversa não é editado; nada no contexto |
| Pedido de ferramenta negado | `enforce` com a regra negando: o bot não executa |
| Parada limpa | travas e segredo do canal saem |

## 6. Limites de tokens: qual vale em cada caso

| Onde | Limite |
|---|---|
| Processo único (sem a chave) | Como sempre: o de cada provedor da cadeia do bot (`local` 1024, `gemini` 2048, `cloudflare` 1024, `pollinations` 1024, `hf` 512, `groq` 1024, `gateway` 1024, `horde` 256), o `YUI_REPLY_MAX_TOKENS` para todos (o Horde até 512) e o ajuste do painel do Discord |
| Cérebro, backend `gateway` (conversa, `/yui`, síntese e otimizador da pesquisa) | Para cada provedor, o **menor** entre: (1) o configurado: `YUI_CEREBRO_MAX_TOKENS` do provedor > `YUI_REPLY_MAX_TOKENS` > o padrão da cadeia do bot para o mesmo provedor (OpenRouter, Together e os próprios: o do `gateway`, 1024); (2) a capacidade: Groq e Gemini 8192; Hugging Face, OpenRouter, Together e Pollinations 4096; Cloudflare 2048; um provedor próprio declara `"maxTokens"` no `YUI_GATEWAY_CUSTOM` (sem declarar, 4096); (3) o teto global `YUI_MAX_TOKENS_TETO` (4096) |
| Cérebro, backend `openai-compatible` (`AI_BASE_URL`) | `YUI_CEREBRO_MAX_TOKENS["openai-compatible"]` > `AI_MAX_TOKENS` (1500), abaixo do teto global |
| App (`/v1/chat`) | Como sempre: `AI_MAX_TOKENS` (1500) |

Exemplos com os padrões: no cérebro, Groq 1024, Gemini 2048, Hugging Face 512, Cloudflare 1024. Com `YUI_REPLY_MAX_TOKENS=6000`: Groq 4096 (teto), Cloudflare 2048 (capacidade), Gemini 4096 (teto). A tabela em uso aparece na saúde do cérebro (`limitesTokens`). As capacidades são conservadoras (abaixo do que os serviços aceitam hoje), para nenhum pedido ser recusado por `max_tokens` grande demais.

## 7. RAM e CPU (só no PC de desenvolvimento)

Medidas pelo IPC de saúde de cada processo durante o `test:pesquisa` (os próprios processos informam `process.memoryUsage()` e `process.cpuUsage()`; a memória privada é a do Windows, lida pelo pid que o teste abriu). PC de desenvolvimento, IA e busca falsas (o tempo de rede não entra), `sql.js`:

| Momento | Processo | RAM (rss) mín / média / máx | Heap | Memória privada (Windows) | CPU no período |
|---|---|---|---|---|---|
| Repouso (5 s, logo depois de subir) | cérebro | 79,6 / 92,1 / 95,9 MB | 21,3 MB | 104,3 MB | 250 ms (5,0% de um núcleo) |
| | bot | 137,4 / 137,4 / 137,4 MB | 45,4 MB | 194,7 MB | 95 ms (1,9%) |
| Rajada de 8 pesquisas de 4 pessoas (7,8 s) | cérebro | 79,7 / 88,9 / 90,7 MB | 25,6 MB | 115,4 MB | 516 ms (6,6%) |
| | bot | 107,0 / 111,0 / 139,3 MB | 44,6 MB | 135,6 MB | 843 ms (10,8%) |

Leitura: com a IA e a busca falsas, a pesquisa custa pouco processamento nos dois (o grosso do tempo real será espera de rede, que não ocupa CPU). O cérebro fica abaixo do bot em memória, porque não carrega o discord.js, a voz nem os motores do GTA. A memória privada do bot cai depois da rajada (194,7 → 135,6 MB) porque o Node devolve memória ao sistema depois da subida; o rss do bot fica perto do que a etapa 4 já tinha medido. **No ASUS a medição continua pendente:** o notebook é a produção e depende do OK do Braga. Para rodar lá depois, ficou pronto o `scripts/medir-dois-processos.mjs`: com os dois processos no ar pelo supervisor, ele só LÊ o `logs/supervisor-estado.json` (onde o supervisor já grava a RAM e a CPU de cada processo, perguntadas pelo IPC) e resume RAM mínima, média e máxima e a CPU média de cada um (`node scripts/medir-dois-processos.mjs 10 30`: 10 min, uma leitura a cada 30 s). Não abre, não encerra nem procura processo nenhum.

## 8. Riscos

- **Com a chave desligada (como está):** o `llmHandler` perdeu as cópias (prompt, limpeza, nota da pesquisa, contexto da busca antiga) e passou a importar do Core: o retrato do que vai ao provedor é idêntico, o corpo da limpeza é idêntico e a CI inteira passou nos dois motores, com o `test:tts-ia`. Os desvios novos só ligam com o turno do cérebro (`isRemoteTurn`) ou com o registro do "Processando..." ligado (só o bot separado liga). O roteador do Gateway só muda com `maxTokensFor` (que só o cérebro passa).
- **A busca automática do `/yui` no cérebro** roda sempre que o pedido for público e tiver gatilho de pesquisa (`YUI_CEREBRO_BUSCA_AUTOMATICA`, padrão `true`). No processo único ela só rodava quando o provedor que respondia sabia pesquisar (LM Studio com chave ou Gemini); com o Gateway primeiro na cadeia, raramente. Pode gastar mais cota de busca no `/yui` público (§9).
- **A pesquisa perdida num reinício do cérebro** roda de novo (§2.4, item 3).
- **Testado só com a IA, a busca e o Discord falsos.** O primeiro uso real precisa ser acompanhado.
- **Durante o desenvolvimento**, uma primeira versão do teste A4 usou o `download_audio` (que não é negado em somente leitura) e um pedido com "música": o `yt-dlp` do PC chegou a consultar o YouTube uma vez com um id inexistente ("vídeo indisponível"; nada foi baixado). Corrigi o teste para usar o `generate_image` com a regra negando, sem processo nenhum e com a rede do teste bloqueada; nenhum teste da CI chama ferramenta de download.

## 9. Decisões para a Liz e o Braga

1. **Busca automática do `/yui` no cérebro ligada por padrão** (`YUI_CEREBRO_BUSCA_AUTOMATICA=true`): mantém, ou desliga por padrão para gastar menos cota (a pesquisa pelo agente continua nos dois casos)?
2. **Teto global de 4096 tokens** (`YUI_MAX_TOKENS_TETO`): bom, ou prefere 8192 (o máximo que o `YUI_REPLY_MAX_TOKENS` aceita)?
3. **O app com o limite por provedor também?** Hoje ele segue no `AI_MAX_TOKENS` único, como pedido.
4. **As decisões de guarda da fila no bot** (§2.4, item 2): aceita para esta fase, ou quer levá-las ao cérebro junto com o despachante das ferramentas numa rodada futura?
5. **A pesquisa perdida num reinício do cérebro roda de novo** (gasta mais uma unidade da cota): aceita, ou prefere "no máximo uma vez" (o pedido interrompido vira "não deu, pede de novo", sem gravar texto da web em disco)?
6. **Próxima rodada sugerida:** os comentários fora da fila (§2.3, risco baixo), depois o `sauceHandler` e o semanal do GTA.
7. **Ligar na produção:** só depois das pendências das etapas 4 e 5 (medição no ASUS, teste como SYSTEM, logs e painel) e com o OK do Braga. Rollback: desligar a chave.

## 10. Revisão da Liz (18/11/2026)

**Decisão:** etapa 6 aprovada tecnicamente para o ambiente isolado, com ressalvas sobre a idempotência da pesquisa e o gasto de cota. Sem autorização para commit, produção ou migração de bancos. Sobre o incidente do `download_audio`: trocar o teste foi o certo, e fica a regra de que **testes de arquitetura não acionam integrações externas reais**.

| Item | Decisão da Liz |
|---|---|
| Busca automática do `/yui` | **Ligada, mas com decisão por contexto.** O cérebro avalia se a pergunta precisa de fonte externa. Conversa e perguntas simples: não pesquisa. Assuntos atuais (notícias, preços, documentação, o que pede fonte): pesquisa. Com a cota perto do limite: avisa e não começa busca desnecessária. Usar o `/yui` não basta, sozinho, para gastar cota. A pesquisa privada mantém as regras de hoje |
| Teto global | **4096 por enquanto.** É uma proteção, não uma meta; pode ser revisto com métricas reais e exemplos de respostas cortadas |
| Limites do app | **Unificar com o Discord.** O app pode manter o `AI_MAX_TOKENS` como configuração própria, mas o limite efetivo respeita a configuração do canal, a capacidade do provedor e o teto de 4096 |
| Portas B, C e D | **Ficam no bot** nesta fase, até uma migração própria e testada. O cérebro pode decidir e pedir, mas as proteções locais do bot continuam obrigatórias |
| Pesquisa interrompida por reinício do cérebro | **Nada de repetição cega.** Estados `pending`, `running`, `completed` e `uncertain`; o cérebro guarda o resultado de cada etapa e retoma de onde parou. Busca concluída e guardada não roda de novo. Pedido enviado sem resultado registrado vira `uncertain`, porque o buscador externo não garante execução única. A nova tentativa é controlada, registrada e conta a cota certo |
| Próxima rodada | **Comentários fora da fila, aprovados para o desenvolvimento isolado**, mas **depois** de fechar as pendências desta etapa: a recuperação da pesquisa e o ajuste de tokens pelo painel, ou a documentação clara do que fica para depois. Os comentários devem preservar a identificação do usuário e do canal, o contexto e a memória certos, a idempotência, as permissões e guardas, a compatibilidade com o processo único e a ausência de duplicidade entre eventos e mensagens. O `sauceHandler` e o semanal do GTA continuam fora |

Os números de RAM e CPU do PC servem para comparar, mas não representam o ASUS. A medição de verdade continua dependendo do OK do Braga.

## 11. Ajustes depois da revisão da Liz (18/11/2026)

**Pedido:** fechar as pendências do §10 antes da próxima migração: (1) a recuperação da pesquisa sem repetição cega; (2) a busca automática do `/yui` decidida pelo contexto; (3) os limites de tokens unificados no Discord e no app; (4) o ajuste de tokens do painel do Discord valendo com o cérebro separado; (5) testes de arquitetura sem nenhuma integração externa real. **Fora desta rodada** (como pedido): a migração dos comentários fora da fila, as Portas B, C e D (ficam no bot), o `sauceHandler` e o semanal do GTA.

**Situação:** pronto e testado **localmente**. Nada foi commitado nem foi para a produção; o `.env` real, os bancos reais, `C:\Yui`, `C:\Tools` e o notebook não foram tocados; nenhum processo foi encerrado por PID achado em varredura; nenhuma IA, buscador ou serviço externo de verdade foi chamado (nem no desenvolvimento: IA, busca e Discord falsos, e agora com o bloqueio explícito do item 5). Sem a chave `YUI_CEREBRO_EXTERNO`, o que o processo único manda ao provedor no Discord continua **idêntico byte a byte** (as mesmas 19 situações, o mesmo hash). A única mudança sem a chave é a do item 3 no **app**, listada e testada em §11.2.3.

### 11.1 O que mudou

**Arquivos novos**

| Arquivo | O que é |
|---|---|
| `src/cerebro/pesquisaRetomada.js` | O diário da retomada da pesquisa (item 1): estados `pending`/`running`/`completed`/`uncertain` por chave de pedido, o resultado de cada etapa (busca, página, síntese), gravação atômica, validade, um arquivo por pessoa, a nova tentativa controlada da busca incerta e a devolução da cota |
| `tests/test-retomada-pesquisa.js` | 21 testes num processo só: a retomada em cada estado, a decisão do `/yui`, os limites unificados e o painel no cérebro |
| `tests/helpers/bloqueioExterno.mjs` | O bloqueio explícito de integração externa, carregado com `node --import` em cada processo dos testes de ponta a ponta (item 5) |
| `tests/helpers/bloqueioExternoTeste.js` | O lado do teste: liga o bloqueio nos filhos e confere o registro (falha alto) |
| `tests/test-bloqueio-externo.js` | 4 testes que provam que o bloqueio funciona |

**Arquivos alterados**

| Arquivo | Mudança |
|---|---|
| `src/cerebro/pesquisa.js` | Diário da retomada no `research.turn` e no `chat.yui` (buscas, páginas e síntese envolvidas; a resposta pronta devolvida; a desistência sem 3ª busca); a decisão da busca do `/yui` pelo contexto (`decidirBusca`, `cotaDaBusca`, `AVISO_COTA`, `YUI_CEREBRO_BUSCA_RESERVA`); a trava "uma pesquisa por pessoa" por cérebro; o limite de tokens com o ajuste do painel |
| `src/cerebro/conversa.js` | A busca automática do passo grava no diário (a do `/yui` e a do `chat.turn` da fila); `searchDecided` (o contexto já decidiu); o fato do canal `maxTokens` conferido e levado a toda chamada à IA |
| `src/cerebro.js` (CRLF) | Cria o diário (`<DATABASE_DIR>/pesquisa-retomada`) e o passa à conversa e à pesquisa; a saúde (`health` do canal e a do supervisor pelo IPC) mostra `pesquisa.retomada`, `cotaBusca` e as decisões do `/yui`, só números |
| `src/core/ai/searchIntent.js` | `precisaDeFonteExterna`: a pergunta pede fonte externa? (os detectores de sempre + o critério de documentação/fonte) |
| `src/core/ai/searchManager.js` (CRLF) | `decideSearch`/`smartSearchDetailed` aceitam `decidido` (sem exigir a palavra-gatilho; sem consulta do otimizador, a tirada da pergunta). Sem o campo, nada muda |
| `src/core/ai/manager.js` | `reviewResearchReply` aceita `semBuscaPorContexto` (a promessa vira resposta final, nunca pesquisa); `tokensPorProvedor` aceita `{ canal }`; o app passa a usar os limites unificados no `gateway`, no `openai-compatible` e no `legacy-chain` |
| `src/core/ai/limitesTokens.js` | O ajuste do painel como "configurado" (`limitesDoCanal`, `canal` em `limiteDoProvedor`/`limitePorProvedor`); os limites do app (`aiMaxTokens`, `limiteDoApp`, `limitePorProvedorNoApp`, `limiteAppOpenAiCompativel`, `limiteDaCadeiaNoApp`, `CAPACIDADE_CADEIA`) |
| `src/handlers/llmHandler.js` (CRLF preservado) | `maxTokensDe(provedor, options)` nos 7 provedores da cadeia (sem `options.limiteTokens`, o número de sempre: o Discord não muda); o painel anota os ajustes de `max_tokens` (`painelMaxTokens`) e o `channelFactsForCerebro` os manda como `maxTokens` |
| `src/search/budget.js` | `userStatus` (lê a cota da pessoa sem gastar) e `restoreUse` (devolve à cota por hora uma busca feita por um processo que caiu) |
| `src/cerebro/buscaFalsa.js`, `src/cerebro/iaFalsa.js` (CRLF) (só teste) | A busca falsa pode passar pela cota de verdade (`YUI_TESTE_BUSCA_FALSA_COTA`) e ser segurada no meio (`pausa`, só injetada); a IA falsa ganhou `atrasoSinteseMs` |
| `tests/test-pesquisa-cerebro.js` | Bloqueio externo em cada processo; o cérebro derrubado durante a busca agora exige EXATAMENTE uma nova tentativa (saúde e log conferidos); cenário novo: derrubado durante a síntese |
| `tests/test-chat-turn.js` | Bloqueio externo em cada processo e conferência do registro a cada cenário |
| `tests/test-pesquisa-cerebro-unidade.js` | O teste do `ask.js` com o cérebro: "preço de hoje" agora é assunto atual, então a busca automática roda (antes, a promessa do modelo é que virava pesquisa); a conferência do `tokensPorProvedor` aceita o `{ canal }` |
| `package.json`, `scripts/run-ci.mjs` (CRLF) | `test:retomadapesquisa` e `test:bloqueioexterno`, na CI |
| Docs | Este §11; o contrato (`ETAPA3_DONOS_E_CONTRATO.md` §9 a §9.4); `content_pt/ENVIRONMENT.md` (variáveis novas e a regra dos limites); `README_TESTES.md`; `CONTEXTO_YUI.md` (uma linha) |

### 11.2 Os itens da Liz, um por um

| Item | Como foi atendido | Prova |
|---|---|---|
| **1. Recuperação sem repetição cega** | Diário por pesquisa (pela chave do pedido), com os quatro estados e o resultado de cada etapa (§11.2.1) | `test:retomadapesquisa` A (10 testes): o cérebro "morre" em cada estado e um cérebro novo (mesma pasta, contadores de cota novos, como um processo novo) recebe a mesma chave. `test:pesquisa`: processos de verdade derrubados durante a busca e durante a síntese |
| **2. Busca do `/yui` pelo contexto** | `precisaDeFonteExterna` + `decidirBusca` no cérebro (§11.2.2) | `test:retomadapesquisa` B (6 testes) e o teste do `ask.js` na `test:pesquisaunidade` |
| **3. Limites unificados** | O menor entre a configuração do canal, a capacidade e o teto, no Discord pelo cérebro e no app (nos dois modos) (§11.2.3) | `test:retomadapesquisa` C (4 testes), com a lista de todos os casos que mudam no app; retrato byte a byte do Discord no processo único |
| **4. Painel no cérebro** | Feito: o bot manda o ajuste como fato do canal (`maxTokens`) e o cérebro aplica como "configurado" (§11.2.4) | `test:retomadapesquisa` D: do `updateProviderSetting` ao `max_tokens` que o Gateway manda ao provedor |
| **5. Sem integração externa real** | Bloqueio explícito por `node --import` em cada processo dos testes de ponta a ponta (§11.2.5) | `test:bloqueioexterno` (4 testes) e a conferência a cada cenário de `test:chatturn` (12) e `test:pesquisa` (10) |

#### 11.2.1 Item 1: a retomada da pesquisa

- **Onde e quem grava:** `<DATABASE_DIR>/pesquisa-retomada/<hash>.json`, dono o cérebro, **um arquivo por pessoa** (o nome é um hash do id; o id nunca vai para o nome). Gravação atômica e durável (temporário + fsync + rename, o mesmo `writeJsonAtomic` da idempotência do bot). Validade de 30 min (`YUI_PESQUISA_RETOMADA_MIN`), no máximo 50 pesquisas por pessoa; arquivo ilegível vai para o lado; temporário de um processo morto é recolhido.
- **Chave:** a mesma que o bot repete depois de uma queda: `research.turn:<id da mensagem>:<n>`, `chat.yui:<id da interação>` e, quando o passo da fila tem a busca automática, `chat.turn:<id>:<passo>`.
- **Estados:** `pending` (registrada, nada enviado), `running`, `completed` e `uncertain` (um pedido ao buscador saiu e não tem resultado registrado).
- **Etapas:** cada busca (`agente:1`, `agente:2`, `rapida:1`, pela ordem), cada página lida e cada síntese. A busca é marcada `running` **no disco antes** de ir ao buscador e `completed`, com o resultado, quando volta (as duas fases da idempotência do bot).
- **Na subida do cérebro:** a busca que ficou `running` vira `uncertain`; a página e a síntese pela metade voltam a `pending`. Nada roda sozinho: a retomada acontece quando o bot repete o pedido com a mesma chave (como já fazia, etapa 6).
- **Na retomada:** busca `completed` não roda de novo (o resultado vem do diário); página lida e síntese pronta também não. A pesquisa já concluída devolve a resposta guardada, sem buscar nem chamar a IA. O `/yui` usa a mesma decisão de busca que tinha tomado.
- **Busca incerta:** UMA nova tentativa **controlada**: registrada no diário (`tentativas: 2`), contada na cota por hora **uma vez** e visível no log (`[Pesquisa] retomada: busca agente:1 INCERTA (o pedido saiu e o resultado não foi registrado); nova tentativa controlada (2 de 2), contada na cota uma vez.`) e na saúde (`incertasNaCarga`, `novasTentativas`). Se a nova tentativa também for interrompida, a etapa **desiste** (sem 3ª busca) e a Yui responde "A pesquisa foi interrompida por um reinício e não deu para concluir sem repetir a busca às cegas. Pede de novo daqui a pouco." (`desistencias`).
- **A cota, contada certo:** os contadores por hora vivem na memória e zeram num reinício (como sempre foi). Por isso, quando a retomada reaproveita uma busca feita por um processo anterior, ela **devolve** essa busca ao contador do processo novo (`budget.restoreUse`, uma vez por processo; nunca a recusada pelo limite nem a servida pelo cache): a busca concluída continua contando, sem ir ao buscador de novo. A busca incerta não é devolvida (a conta dela morreu com o processo antigo); a nova tentativa conta normalmente, então o par "incerta + nova tentativa" conta **uma** vez. A cota mensal dos provedores é gravada em disco antes de cada chamada e conta cada chamada que pode ter saído (é o que o provedor cobra): nada muda nela.
- **Log e saúde:** só números, estados e o nome da etapa (`agente:1`); nunca a pergunta, a consulta, a URL ou o texto da web. Saúde: `pesquisa.retomada` (`porEstado`, `retomadas`, `respostasReaproveitadas`, `buscasReaproveitadas`, `paginasReaproveitadas`, `sintesesReaproveitadas`, `incertasNaCarga`, `novasTentativas`, `desistencias`, `cotaDevolvida`, `gravacoes`, `falhasDeGravacao`...) e `cotaBusca` (uso global por hora), também na saúde do supervisor (IPC).
- **A pesquisa privada (a escolha):** guardar o conteúdo dela tem um risco: os resultados e as páginas revelam o assunto de uma pesquisa privada. A escolha foi **guardar por padrão**, com estas proteções: (a) só no arquivo da própria pessoa, nunca no de outra (provado no teste: o texto do Braga não aparece no arquivo do membro); (b) só enquanto a pesquisa pode ser retomada (30 min); (c) concluída a pesquisa, o conteúdo das etapas sai e fica só a resposta pronta (a mesma que a pessoa recebeu), para a repetição com a mesma chave não pesquisar de novo; (d) nunca no log; (e) a consulta privada continua só o pedido literal (sem a justificativa pessoal). O nível de proteção é o mesmo do que já existe na mesma pasta: o `memory-personal.db` e o `memory-context-personal.db` guardam a memória e a conversa privada do Braga em claro. Não cifrei (uma chave no mesmo disco não protege muito) nem restringi a permissão do arquivo além da pasta (como os bancos de memória). Quem preferir não guardar: `YUI_PESQUISA_RETOMADA_PRIVADA=false` guarda só os estados; interrompida, a pesquisa privada não é refeita às cegas, e a Yui pede para mandar de novo (a decisão é da Liz e do Braga, §11.6).
- **Desligar:** `YUI_PESQUISA_RETOMADA=false` volta ao comportamento da etapa 6 (a pesquisa perdida roda de novo).

#### 11.2.2 Item 2: a busca automática do `/yui` decidida pelo contexto

O cérebro decide **antes de qualquer chamada à IA**, só pela fala do autor, com os detectores que já existiam no `searchIntent.js` (`detectSearchRequest`: pedido explícito, dado atual, bloqueios e cotação) e um único critério novo, documentação ou fonte (que a Liz citou e não existia):

| Pergunta | Exemplo | Decisão |
|---|---|---|
| Negação, "como pesquisar", "vou pesquisar", "você consegue pesquisar?" | "não pesquise nada, só diga oi" | não pesquisa |
| Cotação de moeda | "quanto tá o dólar hoje?" | não pela web (a ferramenta de cotação é que serve) |
| Pedido explícito | "pesquise o preço do PS5" | pesquisa |
| Dado atual (notícia, preço de hoje, lançamento, "já saiu", placar, patch, promoção, ano corrente) | "qual o preço do PS5 hoje?", "já saiu o trailer do GTA 6?" | pesquisa |
| Documentação ou fonte (com cara de pergunta ou de pedido) | "onde fica a documentação da API do Discord?", "qual a fonte disso?" | pesquisa |
| Conversa, pergunta simples, explicação geral, conta, piada | "qual a capital da França?", "me explica fotossíntese" | não pesquisa |

- **Não pesquisa** (`sem_fonte`): nem a busca automática nem o otimizador rodam, e a promessa do modelo ("vou pesquisar...") **não** vira pesquisa: a Porta C pede a resposta final (`semBuscaPorContexto`). Usar o `/yui` não basta, sozinho, para gastar cota.
- **Pesquisa** (`pesquisar`): a busca automática roda sem exigir a palavra-gatilho ("pesquise", "google"...) que antes era obrigatória; se o otimizador não der a consulta, vale a tirada da própria pergunta.
- **Cota perto do fim** (`cota`): se sobram até 20% (`YUI_CEREBRO_BUSCA_RESERVA`; no mínimo 1 busca) do limite por hora da pessoa, do teto global por hora ou, com todos os buscadores com teto mensal, da cota do mês, a pergunta que a pessoa NÃO pediu para pesquisar não começa a busca, e a resposta ganha o aviso "-# ⚠️ A cota de pesquisa na web está quase no fim, então respondi sem buscar. Se precisar mesmo de fonte, pede "pesquise ..." que eu busco." O pedido explícito ainda pesquisa (a cota de verdade continua barrando no buscador).
- **Privada** (`privada`): exatamente como antes: sem busca automática; o agente só com `YUI_PRIVATE_SEARCH` e pedido explícito, com o texto literal.
- A decisão vai na resposta do `chat.yui` (`decisao: { modo, motivo }`, só metadados), no log e na saúde (contagem por modo).

#### 11.2.3 Item 3: limites de tokens unificados

Regra única: o limite efetivo é o **menor** entre (1) a configuração do canal, (2) a capacidade do provedor e (3) o teto global `YUI_MAX_TOKENS_TETO` (4096).

| Canal | Configuração |
|---|---|
| Discord no processo único | Nada muda (a cadeia do bot com os números dela, o `YUI_REPLY_MAX_TOKENS` e o painel). Retrato byte a byte idêntico |
| Discord pelo cérebro | O painel do Discord (item 4) > `YUI_CEREBRO_MAX_TOKENS` > `YUI_REPLY_MAX_TOKENS` > o padrão da cadeia do bot |
| App pelo `gateway` | `AI_MAX_TOKENS` (1500), cortado pela capacidade de cada provedor e pelo teto |
| App pelo `openai-compatible` | `AI_MAX_TOKENS`, cortado pelo teto (a capacidade de um endpoint próprio não é conhecida) |
| App pelo `legacy-chain` (a cadeia do bot, só no processo único) | O da própria cadeia (como sempre foi: esse backend nunca usou o `AI_MAX_TOKENS`), cortado pela capacidade e pelo teto |

**Todos os casos em que o app muda em relação a hoje** (todos no `test:retomadapesquisa` C; com os padrões, nada muda):

| Caso | Antes | Agora | Por quê |
|---|---|---|---|
| `AI_MAX_TOKENS` padrão (1500) ou até 2048, qualquer provedor | o valor | o mesmo valor | igual |
| `gateway`, Cloudflare, `AI_MAX_TOKENS=3000` | 3000 | 2048 | capacidade |
| `gateway`, Groq/Gemini/HF/OpenRouter, `AI_MAX_TOKENS=6000` | 6000 | 4096 | teto |
| `gateway`, `AI_MAX_TOKENS=9000` | 8192 (corte do roteador) | 4096 | teto |
| `gateway`, provedor próprio com `"maxTokens": 300` no `YUI_GATEWAY_CUSTOM` | 1500 | 300 | capacidade declarada |
| `YUI_MAX_TOKENS_TETO=2000` com `AI_MAX_TOKENS=3000` | 3000 | 2000 | teto |
| `openai-compatible`, `AI_MAX_TOKENS=6000` | 6000 | 4096 | teto |
| `legacy-chain` com a cadeia em 6000 (`YUI_REPLY_MAX_TOKENS` ou painel) | 6000 | Groq e Gemini 4096, Cloudflare 2048, Horde 512 | capacidade e teto |
| `AI_MAX_TOKENS` inválido (texto) ou 0 | `null` ou 0 ao provedor | 1500 | o padrão (o único caso fora de "capacidade ou teto abaixo") |

Detalhe interno: no `gateway`, a resposta do roteador ao app passa a trazer `x_gateway.max_tokens` (o limite usado); o app não lê esse campo.

#### 11.2.4 Item 4: o ajuste do painel no cérebro

Feito. O painel do Discord (`configPanelHandler` e `/yui-config_ia`, só o dono) muda o `max_tokens` da cadeia do bot como sempre; o `llmHandler` anota cada ajuste e o `channelFactsForCerebro` passa a mandá-los como fato do canal (`maxTokens: { "gemini": 3000 }`) no `chat.turn`, no `research.turn` e no `chat.yui`. O cérebro confere (só provedores da cadeia, de 64 a 8192) e aplica como o "configurado" do provedor equivalente do Gateway (groq, gemini, hf → huggingface, cloudflare, pollinations; o `gateway` do bot vale para OpenRouter, Together e os próprios), **acima** do `YUI_CEREBRO_MAX_TOKENS`, e ainda cortado pela capacidade e pelo teto. Vale na conversa, na síntese da pesquisa e no otimizador. Limites que ficam: o `local` (LM Studio) e o `horde` da cadeia não têm equivalente no Gateway do cérebro; o `openai-compatible` do cérebro não usa o painel; e o ajuste do painel continua valendo só até o bot reiniciar (como no processo único: `persistence: 'runtime'`).

#### 11.2.5 Item 5: testes de arquitetura sem integração externa real

Cada processo que `test:chatturn` e `test:pesquisa` abrem roda com `node --import tests/helpers/bloqueioExterno.mjs` (só liga com `NODE_ENV=test`; fora disso, o processo nem sobe). Antes do código da Yui, o módulo troca:

- **rede:** `net.Socket#connect` (por onde passam `http`, `https`, `fetch`/undici, `axios`, WebSocket e o discord.js): fora do loopback, falha; **no loopback, só as portas que os processos do próprio teste abriram** (cada `listen` anota a porta num arquivo do teste). Assim nem um LM Studio, OmniRoute ou Ollama da máquina pode ser alcançado;
- **DNS** (`lookup` e `resolve*`) de qualquer nome que não seja `localhost`; **UDP** para fora;
- **programas:** `spawn`, `exec`, `execFile`, `fork` e as versões `Sync`, de qualquer programa (`yt-dlp`, `ffmpeg`, `spotdl`, `powershell`, `curl`...). Só passam o `whoami` e o `icacls` do Windows, que o canal usa para restringir a permissão do arquivo do segredo (não usam rede nem baixam nada; descobri isso porque a primeira rodada com o bloqueio derrubou a subida do cérebro);
- **workers:** uma thread nova não herdaria o bloqueio (conferi: um worker abria conexão), então só o worker de leitura do HTML da busca (`src/search/parseWorker.js`, sem rede) pode ser criado.

Cada tentativa vira um erro com o código `BLOQUEIO_EXTERNO_TESTE` (a rede falha como conexão recusada; o programa nem é criado) e uma linha no registro do teste. Como o código da Yui engole erros de rede (uma busca que falha vira "não achei"), o teste não depende do erro: **cada cenário termina conferindo o registro**, e uma linha só já falha o teste com a lista do que foi tentado. O `test:bloqueioexterno` prova o bloqueio com endereços que nunca chegam a lugar nenhum (TEST-NET-1 `192.0.2.1` e nomes `.invalid`): fetch, http e net para fora e para uma porta do loopback que não é do teste (a porta não recebe conexão), DNS, UDP, `yt-dlp`, `powershell`, `exec` e worker falham e ficam registrados; a porta do próprio teste, o `icacls` e o worker de leitura passam; sem `NODE_ENV=test` o processo não sobe. Com o bloqueio, `test:chatturn` e `test:pesquisa` passaram sem nenhuma tentativa registrada.

### 11.3 Testes e resultados

| Verificação | Resultado |
|---|---|
| `npm run test:ci` no padrão (`sql.js`) | **57/57** suítes (eram 55: entraram `test:retomadapesquisa` e `test:bloqueioexterno`) |
| `npm run test:ci` com `YUI_DB_NATIVE=*` | **57/57** suítes |
| App (`cd apps/yui-app && npm test`) | **58/58** |
| `npm run test:tts-ia` (fora da CI, cobre o `llmHandler`) | **68/68** |
| `npm run test:docssync` | **14/14** |
| `npm run test:retomadapesquisa` (novo, na CI) | **21/21** |
| `npm run test:bloqueioexterno` (novo, na CI) | **4/4** |
| `npm run test:pesquisa` (com o bloqueio; um cenário novo) | **10/10**, ~50 s |
| `npm run test:chatturn` (com o bloqueio) | **12/12**, ~65 s |
| `npm run test:pesquisaunidade` | **24/24** (um teste ajustado, §11.1) |
| Retrato do que o processo único manda ao provedor no Discord (as 19 situações), antes × depois | **idêntico** byte a byte (308.794 bytes; SHA-256 `818a806a…c0c41`, o mesmo do fim da etapa 6) |
| Fim de linha | conferido em cada arquivo mexido: nenhum misto; `llmHandler.js`, `searchManager.js`, `cerebro.js`, `iaFalsa.js`, `run-ci.mjs`, `package.json` e `ENVIRONMENT.md` continuam CRLF; os LF continuam LF; `mcp_tools.json` e `mcpToolPanelHandler.js` não foram tocados |

**`test:retomadapesquisa`** (num processo só, sem rede):
- **A. Retomada:** antes da busca (o `/yui` parado no otimizador: o cérebro novo busca UMA vez e conta uma vez); durante a busca (o diário com a busca `running` no disco; o cérebro novo carrega como `uncertain`, faz UMA nova tentativa, conta uma vez, `tentativas: 2` no diário, log sem texto); depois de guardar a busca (nenhuma busca nova; a cota do cérebro novo volta a contar a busca); durante a síntese (nem busca nem página se repetem; uma síntese no cérebro novo); incerta duas vezes (sem terceira busca, "pede de novo"); concluída e repetida (a mesma resposta, nenhuma busca, nenhuma chamada à IA; o conteúdo das etapas já saiu do disco); o passo da fila com a busca automática; privacidade (um arquivo por pessoa, nome = hash; o texto do Braga não está no arquivo do membro; nada no log); `YUI_PESQUISA_RETOMADA_PRIVADA=false` (nada da web no disco; interrompida, não busca de novo); o módulo (ilegível, vencido, temporário, desligado).
- **B. Decisão do `/yui`:** os critérios (14 frases); pergunta simples (sem busca, sem otimizador, promessa vira resposta final, nada no diário); assunto atual e documentação (busca automática sem palavra-gatilho); cota perto do fim por pessoa (aviso, nada gasto; o pedido explícito ainda busca; reserva 0 desliga); teto global perto do fim; a privada como antes (pergunta atual não pesquisa; pedido explícito com `YUI_PRIVATE_SEARCH=owner` pesquisa o literal; sem ele, não); a Porta C com e sem `semBuscaPorContexto`.
- **C. Limites unificados:** a regra do app e a tabela dos casos que mudam; o app pelo AI Manager e Gateway de verdade (fetch falso: padrão 1500 nos três provedores; 6000 vira 4096/2048/4096; 1800 igual); pelo `openai-compatible` (axios falso: 1500, 4096, 1500 para inválido, 2000); pela cadeia do bot (o app recebe 4096 e o Discord no processo único, 6000, como antes).
- **D. Painel:** do `updateProviderSetting` ao `channelFactsForCerebro` (`maxTokens`), pelo turno do bot até a IA do cérebro (`tokensPorProvedor: { canal }`), e pelo Gateway de verdade até o `max_tokens` mandado (Gemini 3000; HF 6000 cortado em 4096; Groq sem ajuste, 1024; o painel vence o `YUI_CEREBRO_MAX_TOKENS`; fato inválido ignorado).

**`test:pesquisa`** (processos de verdade, com o bloqueio): o cérebro derrubado **durante a busca** agora exige exatamente 2 buscas (a incerta e a nova tentativa, uma em cada processo), `incertasNaCarga = 1`, `novasTentativas = 1`, a cota por hora do cérebro novo em 1 e a linha do log sem a pergunta; cenário novo, o cérebro derrubado **durante a síntese** (a IA falsa segura só a síntese): nenhuma busca nova, nenhuma página lida de novo, `buscasReaproveitadas = 1`, `cotaDevolvida = 1`, a cota por hora do cérebro novo em 1, uma resposta só.

Falhas antigas fora da CI, iguais às das rodadas anteriores: `test:researchentries` e `test:llmlimits` (as mesmas do §5).

### 11.4 Riscos

- **Sem a chave (como está a produção):** o Discord não muda (retrato idêntico; o `maxTokensDe` devolve o número de sempre quando não há `limiteTokens`, e só o app passa isso; o painel só ganhou uma anotação). O **app muda** só nos casos da tabela do §11.2.3, todos fora dos padrões.
- **O diário grava no disco** de 2 a 6 vezes por pesquisa (gravação atômica com fsync). No PC é desprezível; no HD do ASUS precisa ser medido junto com o resto. Se a gravação falhar (disco cheio, antivírus), a pesquisa segue sem o diário (a falha conta na saúde), e aí um reinício pode repetir a busca, como antes.
- **A decisão por contexto é heurística.** Falso negativo: "me fala sobre o Hytale" não pesquisa (a Yui responde com o que sabe e não promete pesquisar). Falso positivo: perguntas com "último/atual" ("qual o último livro de Harry Potter?") pesquisam. A pessoa sempre pode pedir explicitamente ("pesquise ...").
- **O `/yui` pelo cérebro passa a pesquisar assunto atual sem a palavra-gatilho** (antes, só com "pesquise", "google"...). Gasta cota nesses casos, como a Liz pediu; a reserva de 20% segura o fim da cota.
- **Os contadores por hora da cota continuam na memória** e zeram em qualquer reinício do cérebro (como sempre); a retomada só devolve as buscas que ela mesma reaproveita.
- **Na retomada, a decisão do otimizador (IA) pode mudar** (IA de verdade não é determinística): a busca guardada pode não ser usada. Isso não repete busca nenhuma (no pior caso, a resposta sai sem a web).
- **O bloqueio dos testes** deixa passar o `whoami`, o `icacls` e o worker de leitura do HTML; e só cobre os processos abertos com o `--import` (os testes de ponta a ponta das etapas 3 e 4 ainda não usam).
- **Testado só com IA, busca e Discord falsos.** O primeiro uso real precisa ser acompanhado.

### 11.5 O que ficou para depois

1. **Os comentários fora da fila** (a próxima rodada, já aprovada para o desenvolvimento isolado), depois o `sauceHandler` e o semanal do GTA.
2. **As Portas B, C e D** continuam no bot (decisão da Liz).
3. **Os contadores por hora da cota** em disco (para não zerarem num reinício): hoje só as buscas retomadas voltam a contar.
4. **O bloqueio de integração externa** também nos outros testes com processos de verdade (`test:separacao`, `test:operacao`, `test:entregalembretes`, `test:atualizador`).
5. **O `/yui` ponta a ponta** com processos de verdade: o Discord falso só entrega mensagens (não comandos de barra); o "antes da busca" foi provado no processo único, com o `chat.yui` de verdade.
6. **O painel para o `local` e o `horde`** (sem equivalente no Gateway do cérebro) e o ajuste do painel que sobrevive a um reinício do bot.
7. **A medição no ASUS** (depende do OK do Braga), agora incluindo as gravações do diário.

### 11.6 Decisões para a Liz e o Braga

1. **Conteúdo da pesquisa privada no diário** (§11.2.1): mantém guardado por 30 min no arquivo da própria pessoa (padrão), ou `YUI_PESQUISA_RETOMADA_PRIVADA=false` (interrompida, a privada pede para mandar de novo)?
2. **Reserva da cota em 20%** (`YUI_CEREBRO_BUSCA_RESERVA`): bom, ou outro valor?
3. **Os critérios do `/yui`** (§11.2.2), inclusive o critério novo de documentação/fonte e a cotação fora da web: aprovados?
4. **O painel do Discord vence o `YUI_CEREBRO_MAX_TOKENS`** (é o ajuste mais recente do dono): de acordo?
5. **O app:** os casos que mudam (§11.2.3), inclusive o `AI_MAX_TOKENS` inválido virando 1500: aprovados?
6. **O bloqueio dos testes** liberando só o `whoami`, o `icacls` e o worker de leitura: de acordo? Estender aos outros testes de ponta a ponta na próxima rodada?
7. **Próxima rodada:** os comentários fora da fila, com os critérios do §10. Produção continua dependendo do OK do Braga.

## 12. Segunda revisão da Liz (18/11/2026)

**Decisão:** etapa 6 aprovada tecnicamente, ainda em ambiente isolado. Os comentários fora da fila estão liberados para o desenvolvimento isolado, **depois** de incorporar as decisões abaixo. Whisper base int8 e Piper são candidatos viáveis para o ASUS (`docs/relatorios/MEDICAO_GPU_NOTEBOOK.md`, §5), mas não entram agora, para não aumentar o consumo fixo de RAM antes de terminar a arquitetura principal.

| Item | Decisão da Liz |
|---|---|
| Conteúdo da pesquisa privada no disco | **Não guardar por padrão.** Persistir só o estado e os metadados da recuperação (estado, id da operação, etapa, horários, com a chave de recuperação protegida). O conteúdo privado fica só na memória durante a execução. Depois de um reinício, se não der para reconstruir a operação sem o conteúdo, ela fica `uncertain` e a Yui pede à pessoa para mandar de novo. O arquivo temporário não pode virar uma segunda base de dados privados |
| Reserva de 20% da cota | **Aprovada.** A busca automática para na reserva; o pedido explícito continua, dentro do limite absoluto; um aviso curto quando a automática é suprimida; contagem centralizada no cérebro; o percentual configurável sem mexer no código (o `YUI_CEREBRO_BUSCA_RESERVA` já faz isso) |
| Critérios do `/yui` | **Aprovados**, inclusive o de documentação ou fonte |
| Painel do Discord × ajuste do cérebro | **O painel vence, só no Discord.** Ordem: ajuste do painel > configuração do cérebro > padrão, sempre dentro da capacidade do provedor e do teto de 4096. O app mantém a configuração dele, sem herdar o ajuste do Discord |
| Limites do app e `AI_MAX_TOKENS` inválido | **Aprovados, com ressalva:** o valor inválido vai para o log e aparece no painel de diagnóstico; o padrão de 1500 não pode esconder o erro de configuração; o mesmo comportamento no Discord e no app |
| Bloqueio de integração externa | **Estender a todos os testes de ponta a ponta.** Cada teste libera só o que ele precisa, sem exceção global nova, e fica registrado qual teste abriu cada exceção |
| Contadores por hora da cota | **Corrigir antes de qualquer ativação na produção:** a cota precisa sobreviver a um reinício e manter a janela de tempo certa |

**Para os comentários fora da fila**, atenção especial a:
- eventos fora da fila e mensagens simultâneas;
- a separação entre comentário público e conversa privada;
- o contexto certo de cada pessoa;
- nenhuma resposta em dobro;
- as permissões e guardas do bot;
- a recuperação depois de uma queda do cérebro ou do bot;
- a compatibilidade com o processo único.

O `sauceHandler` e o semanal do GTA continuam fora.

## 13. As decisões da segunda revisão da Liz, incorporadas (18/11/2026)

**Pedido:** incorporar as decisões do §12 antes dos comentários fora da fila (que viraram a etapa 7, em [RELATORIO_ETAPA7_COMENTARIOS.md](RELATORIO_ETAPA7_COMENTARIOS.md)).

**Situação:** pronto e testado **localmente**. Nada foi commitado nem foi para a produção; o `.env` real, os bancos reais, `C:\Yui`, `C:\Tools` e o notebook não foram tocados; nenhum processo foi encerrado por PID achado em varredura; nenhuma IA, buscador ou serviço externo de verdade foi chamado (nem no desenvolvimento). Sem a chave `YUI_CEREBRO_EXTERNO`, o que o processo único manda ao provedor no Discord continua **idêntico byte a byte** (as mesmas 19 situações, o mesmo SHA-256 `818a806a…c0c41`).

### 13.1 O que mudou

| Arquivo | Mudança |
|---|---|
| `src/cerebro/pesquisaRetomada.js` | **A1.** Diário versão 2: a chave de recuperação vai para o disco só como hash (`chaveProtegida`); a pesquisa PRIVADA nunca tem conteúdo (nem a consulta em hash, nem a URL em hash: as etapas dela vão pela ordem); na subida, a privada começada ou concluída vira `uncertain` com `reenviar`; a privada `pending` sem etapas roda normalmente; diário da versão 1, ilegível e os `.corrompido-*` antigos são **apagados**; registro privado com conteúdo vindo de fora é saneado; a opção `YUI_PESQUISA_RETOMADA_PRIVADA` foi removida (ignorada, com aviso) |
| `src/cerebro/pesquisa.js`, `src/cerebro/conversa.js` | **A1.** `research.turn`, `chat.yui` e o passo com busca automática numa conversa privada: com `reenviar`, a Yui responde `TEXTO_PRIVADA_REENVIAR` ("manda o pedido de novo") sem pesquisar e sem entrar no contexto. O diário do passo da fila marca como privada também a DM de qualquer pessoa (a mesma regra do `research.turn`) |
| `src/search/budget.js` | **A6.** `persistirHora(arquivo)`: os contadores por hora (por pessoa, com o id em hash, e o global) em `search-budget-hora.json`, gravação atômica e durável (`writeJsonAtomic`) a cada busca aceita, antes de ela sair; a carga relê só a última hora (cada busca no instante dela); `restoreUse` não faz nada com a cota em disco (sem conta em dobro); `hourlyStats` para a saúde; `hourlyFileFor` e `hourlyPersistEnabled` (`YUI_COTA_HORA_DISCO`) |
| `src/cerebro.js` (CRLF) | **A6.** Liga a cota por hora em disco na subida (o dono: o cérebro) e mostra `cotaBusca.hora` na saúde. **A4.** `avisarConfigDosLimites` na subida e `avisosDeConfiguracao` na saúde do canal |
| `src/core/ai/limitesTokens.js` | **A4.** `lerAiMaxTokens` (a regra única do `AI_MAX_TOKENS`, Discord e app), `diagnosticoDosLimites` (`AI_MAX_TOKENS`, `YUI_CEREBRO_MAX_TOKENS`, `YUI_MAX_TOKENS_TETO`, `YUI_REPLY_MAX_TOKENS`) e `avisarConfigDosLimites` (no log uma vez por problema); `aiMaxTokens` e `limiteOpenAiCompativel` usam a mesma leitura |
| `src/core/healthReport.js`, `src/core/api/server.js`, `src/index.js` (os três CRLF) | **A4.** O relatório diário de saúde mostra a configuração inválida (nível de atenção); o `/v1/health` devolve `avisosDeConfiguracao` (só a variável, o problema e o que vale no lugar, sem o valor bruto); o bot avisa no log na subida |
| `src/handlers/llmHandler.js` (CRLF) | **A3.** `maxTokensDe`: o app (o único que passa `limiteTokens`) recebe a configuração da cadeia **sem** o ajuste do painel (`maxTokensAntesDoPainel`); o Discord no processo único não muda |
| `tests/helpers/bloqueioExterno.mjs`, `tests/helpers/bloqueioExternoTeste.js` | **A5.** Sem exceção global: cada teste declara as exceções com o motivo (`programa:<nome>`, `worker:parseWorker`, `node:com-bloqueio`); a declaração e cada uso ficam no registro das liberações, com o nome do teste; `herdar` (NODE_OPTIONS) para o Node aberto pelo supervisor continuar bloqueado; `conferir` olha só as tentativas novas e aceita tentativas ESPERADAS (bloqueadas) de um cenário; `portaDoTeste`; `rodarSobBloqueio` para o teste que roda tudo num processo só |
| `tests/test-separacao.js` (CRLF), `tests/test-operacao.js`, `tests/test-entrega-lembretes.js`, `tests/test-memoria-admin.js`, `tests/test-chat-turn.js`, `tests/test-pesquisa-cerebro.js` | **A5.** O bloqueio em todos os processos que eles abrem (e nos que o supervisor abre), com só as exceções de cada um, conferido a cada cenário. `test:pesquisa`: a cota por hora agora sobrevive ao reinício (as asserções da cota mudaram, §13.2) |
| `tests/test-bloqueio-externo.js`, `tests/test-retomada-pesquisa.js` | Provas novas do bloqueio por teste e da privada sem conteúdo (§13.3) |
| `tests/test-cota-limites.js` (novo) | A2, A3, A4 e A6 num processo só (12 testes) |
| Docs | Este §13; o contrato (§9.1 e §9.4); `content_pt/ENVIRONMENT.md`; `README_TESTES.md` |

### 13.2 Os itens da Liz, um por um

| Item | Como foi atendido | Prova |
|---|---|---|
| **A1. Pesquisa privada sem conteúdo em disco** | Do registro privado ficam só o estado, a chave em hash, as etapas (pelo nome e pela ordem: `agente:1`, `pagina:2`, `sintese:1`) e os horários (`criadaEm`, `atualizadaEm`, `inicio`, `fim`, `concluidaEm`). Nada da pergunta, da consulta (nem o hash dela), das páginas (nem o hash da URL), da síntese ou da resposta. O conteúdo fica só na memória do processo enquanto a pesquisa roda. Na subida, a privada que já tinha começado (ou concluído: a resposta não fica guardada) vira `uncertain` com `reenviar`; quando o bot repete a chave, a Yui responde "Fui reiniciada no meio da sua pesquisa... manda o pedido de novo" e **não pesquisa**. A privada que ainda estava `pending`, sem nenhuma etapa, pode ser reconstruída (nada saiu para o buscador; o bot repete o pedido inteiro) e roda normalmente. A pública continua com a retomada de antes. Diário antigo (versão 1, com a chave em texto e o conteúdo da privada), ilegível ou os `.corrompido-*` que a versão anterior guardava ao lado: **apagados na subida**, com uma linha no log (só a contagem) | `test:retomadapesquisa` (22): o arquivo do Braga, com a pesquisa parada, não tem `tok-DONO`, "PS5", "presente", a consulta, o resultado nem o id da mensagem; as etapas só pela ordem; as chaves só em hash; o cérebro novo carrega a privada como `uncertain` e responde "manda de novo" duas vezes, sem nenhuma busca nova (`research.turn`); o `/yui` privado concluído e repetido depois do reinício também pede de novo, sem refazer; a privada `pending` sem etapas roda (uma busca); a v1 com conteúdo privado, o ilegível e o `.corrompido-*` somem na subida; um registro privado com conteúdo vindo de fora é saneado |
| **A1. A escolha sobre `YUI_PESQUISA_RETOMADA_PRIVADA`** | **Removida.** Manter a opção deixaria um jeito de guardar conteúdo privado em disco com uma linha no `.env`, e o pedido da Liz é que o padrão seja não guardar e que o diário não vire uma segunda base de dados privados. Sem a opção, a regra é uma só e testável. Se a variável ainda estiver no `.env`, ela é ignorada e o cérebro avisa uma vez no log ("foi removida e é ignorada") | `test:retomadapesquisa`: com `YUI_PESQUISA_RETOMADA_PRIVADA=true`, nada privado vai para o disco e o log avisa |
| **A2. Reserva de 20%** | Já era configurável sem mexer no código: `YUI_CEREBRO_BUSCA_RESERVA` (0 a 90; 0 desliga o aviso; inválido volta a 20). Nada mudou no código | `test:cotalimites` A2: com 7 de 10 buscas usadas, 20% não avisa e 35% avisa (`motivo: usuario`); 0 desliga; inválido volta a 20; 99 vira 90 |
| **A3. O painel vence só no Discord** | No Discord pelo cérebro a ordem continua: painel > `YUI_CEREBRO_MAX_TOKENS` > padrão, dentro da capacidade e do teto. **Corrigido um caso em que o app herdava o painel:** pela cadeia do bot no processo único (`legacy-chain`), o app usava a configuração da cadeia **com** o ajuste do painel. Agora o `maxTokensDe` passa ao app a configuração da cadeia de antes do primeiro ajuste do painel (o padrão e o `YUI_REPLY_MAX_TOKENS`). No cérebro, o app nunca recebe o fato do canal (o ajuste do painel só chega pelo `chat.turn`, `research.turn`, `chat.yui` e `chat.comentario`) | `test:cotalimites` A3: a ordem com números; processo único: com o painel em 3000 para o Groq, o Discord manda 3000 e o app, pela cadeia, 1024 (com o painel em 6000, o app continua em 1024); cérebro (Gateway de verdade, fetch falso): o Discord com o fato do painel manda 3000 e o app, logo depois e no mesmo processo, 1500 |
| **A4. `AI_MAX_TOKENS` inválido** | Uma regra só (`lerAiMaxTokens`) no Discord (o backend `openai-compatible` do cérebro) e no app: vale um inteiro a partir de 64 (acima do teto, o teto corta); vazio = 1500 sem aviso; texto, 0, negativo, abaixo de 64 ou "1500abc" = inválido, vale 1500 **com o erro visível**: (1) no log, uma vez por processo e por problema (na subida do bot e do cérebro, e na primeira leitura; as seguintes não repetem a linha); (2) no relatório diário de saúde ("Atenção: configuração inválida no .env (AI_MAX_TOKENS)" e a linha "Configuração: AI_MAX_TOKENS inválido ... (valendo 1500)"); (3) no `/v1/health` (`avisosDeConfiguracao`, sem o valor bruto, porque essa rota não pede login) e na saúde do cérebro pelo canal. O mesmo diagnóstico mostra `YUI_CEREBRO_MAX_TOKENS`, `YUI_MAX_TOKENS_TETO` e `YUI_REPLY_MAX_TOKENS` inválidos. **Muda em relação ao §11:** de 1 a 63, o app usava o número e o Discord usava 1500; agora os dois tratam como inválido (1500 + aviso) | `test:cotalimites` A4: 10 valores na regra única; o Discord e o app iguais para 8 valores; 15 leituras inválidas pelos dois caminhos = UMA linha no log, e o AI Manager de verdade manda 1500 nos dois; o relatório de saúde em nível de atenção com as duas variáveis; o `/v1/health` de verdade (servidor neste processo) com `avisosDeConfiguracao` e sem o valor bruto. `test:retomadapesquisa` C ajustado (50 agora é inválido) |
| **A5. Bloqueio em todos os testes de ponta a ponta** | Ver §13.4 | `test:bloqueioexterno` (6) e a conferência a cada cenário de `test:separacao` (22), `test:operacao` (21), `test:entregalembretes` (15), `test:memoriaadmin` (3), `test:chatturn` (12), `test:pesquisa` (10) e `test:comentarios` (8) |
| **A6. A cota por hora sobrevive a um reinício** | O cérebro (o dono da cota, o único escritor com o cérebro separado) liga `persistirHora` na subida: os contadores por hora ficam também em `search-budget-hora.json`, ao lado do `YUI_SEARCH_BUDGET_FILE`, com gravação atômica e durável (temporário + fsync + rename) a cada busca aceita, **antes** de ela sair para o provedor (um reinício logo depois ainda conta essa busca). O arquivo guarda só instantes e um hash do id de cada pessoa. Na subida, o cérebro novo relê o arquivo e cada busca volta a contar no instante em que aconteceu: a janela de 1 h continua certa (a busca de 50 min atrás sai da conta daqui a 10 min). Com a cota em disco, a "devolução" da retomada (`restoreUse`) não faz nada (a busca já voltou do arquivo: sem conta em dobro). Arquivo ilegível: recomeça vazio e é regravado; disco com problema: a busca segue e a falha aparece na saúde (`cotaBusca.hora`). `YUI_COTA_HORA_DISCO=false` volta a só memória. O processo único (produção de hoje) continua só em memória | `test:cotalimites` A6: o reinício às 10:55 traz as buscas de 10:00, 10:10, 10:50 e 10:51; o limite continua valendo, com a vaga abrindo às 11:00; às 11:01 e às 11:11 a janela anda certo; às 12:30 nada volta; o arquivo não tem o id; sem conta em dobro; ilegível e disco com problema; só o cérebro liga. `test:pesquisa` (processos de verdade): o cérebro derrubado durante a busca começa com as buscas da última hora do anterior e soma a nova tentativa; derrubado durante a síntese, conta exatamente o mesmo que o anterior, sem buscar e sem devolver nada |

**A cota da busca incerta (mudança em relação ao §11):** antes, "a incerta + a nova tentativa" contavam UMA vez porque a conta do processo antigo morria com ele. Com a cota em disco, as duas contam: as duas podem ter saído para o buscador (é a mesma regra da cota mensal dos provedores). Decisão para a Liz no §13.7.

### 13.3 Testes

| Verificação | Resultado |
|---|---|
| `npm run test:ci` (os dois motores), app, `test:tts-ia` e `test:docssync` | no §5 do [relatório da etapa 7](RELATORIO_ETAPA7_COMENTARIOS.md), que fecha esta rodada |
| `npm run test:retomadapesquisa` | **22/22** (eram 21: a privada interrompida e a privada `pending`; o teste da privada e o do módulo reescritos) |
| `npm run test:cotalimites` (novo, na CI) | **12/12** |
| `npm run test:bloqueioexterno` | **6/6** (eram 4: exceções declaradas e usadas; sem declarar, tudo bloqueado) |
| `npm run test:separacao`, `test:operacao`, `test:entregalembretes`, `test:memoriaadmin` (agora com o bloqueio) | **22/22**, **21/21**, **15/15**, **3/3** |
| Retrato do que o processo único manda ao provedor (19 situações) | **idêntico** (SHA-256 `818a806a…c0c41`) |

### 13.4 O bloqueio de integração externa em todos os testes de ponta a ponta (A5)

| Teste | Processos com o bloqueio | Exceções declaradas (e o motivo) |
|---|---|---|
| `test:chatturn`, `test:pesquisa`, `test:entregalembretes`, `test:comentarios` | cérebro e bot | `programa:icacls` e `programa:whoami` (o canal restringe a permissão do arquivo do segredo no Windows; sem rede) |
| `test:separacao` | cérebro, bot e os dois processos curtos de banco (`node -e`) | as do canal + `programa:powershell` (o segundo cérebro recusado lê a hora de início do processo dono pelo CIM, na trava de dono; só leitura local) |
| `test:operacao` | supervisor, e por ele o cérebro e o bot (`NODE_OPTIONS`), os intrusos, o bot da parte B, o cérebro da parte D e os scripts de backup | as do canal + `programa:powershell` (trava de dono) + `programa:git` (o backup externo empurra para um repositório "bare" LOCAL na pasta temporária, no lugar do GitHub) + `node:com-bloqueio` (o supervisor abre o cérebro e o bot, que continuam com o bloqueio) |
| `test:memoriaadmin` | o próprio teste (o canal de verdade roda nele): ele se relança com o bloqueio (`rodarSobBloqueio`) | as do canal |

- **O que dependia de algo externo de verdade e foi trocado:** o `test:separacao` subia o bot com o token falso e deixava o login **chegar de verdade ao Discord** (o token falso era recusado lá). Agora o login é bloqueado antes de qualquer pacote sair; os 4 cenários da subida esperam exatamente essa tentativa bloqueada (`rede` para `discord.com`/`discord.gg`) e a procura dos binários de mídia no PATH (`where`, também bloqueada e opcional), e nenhuma outra. De quebra, a suíte ficou mais rápida (cerca de 40 s).
- **O teste que serve o canal no papel do cérebro** (`test:operacao` B): a porta que o PRÓPRIO teste abriu é anotada (`portaDoTeste`) para o bot de verdade conectar nela.
- **O registro:** a declaração de cada exceção (o teste e o motivo) fica no arquivo das liberações quando o bloqueio é criado; cada uso (o teste, o papel, o pid e o programa) é anotado pelo filho; cada suíte termina mostrando quantas vezes usou cada exceção. Exceção desconhecida ou sem motivo não é aceita.
- **O que fica fora** (testes de unidade que abrem um `node` auxiliar para isolar um módulo, sem a Yui de verdade, e que não estavam na lista da Liz): `test:dbnative`, `test:backupwal`, `test:dbatomic`, `test:ownerlock`, `test:context`, `test:discordguard`, `test:backup`, `test:searchlimits`, `test:lockverify` e `test:backupoffsite` (este também usa o `git` local). O `test:atualizador` (PowerShell, fora da CI) também ainda não usa o bloqueio. Ficam para depois (§13.6).

### 13.5 Riscos

- **Sem a chave (como está a produção):** o Discord não muda (retrato idêntico). O app muda só no A3 (pela cadeia do bot, o app não herda mais o ajuste do painel) e no A4 (de 1 a 63 o `AI_MAX_TOKENS` passa a ser inválido). O bot ganhou uma linha de aviso no log quando a configuração dos limites é inválida, e o `/v1/health` ganhou o campo `avisosDeConfiguracao`.
- **A privada interrompida pede para mandar de novo**, mesmo quando a busca já tinha voltado: é o custo de não guardar conteúdo privado. Só acontece num reinício do cérebro no meio de uma pesquisa privada.
- **A cota por hora em disco** grava uma vez a cada busca aceita (gravação atômica com fsync) no HD do ASUS: precisa entrar na medição junto com o diário.
- **A busca incerta conta duas vezes** na cota por hora (§13.2).
- **O bloqueio dos testes** ainda deixa de fora os testes de unidade com processos auxiliares e o `test:atualizador` (§13.4).

### 13.6 O que ficou para depois

1. O bloqueio também nos testes de unidade com processos auxiliares e no `test:atualizador` (PowerShell).
2. A cota por hora em disco também no processo único (hoje só no cérebro, o dono com a chave ligada).
3. Uma aba de diagnóstico no app ou no painel mostrando os `avisosDeConfiguracao` (hoje: o relatório de saúde, o `/v1/health` e a saúde do cérebro).
4. A medição no ASUS (depende do OK do Braga), agora com a cota por hora em disco.

### 13.7 Decisões para a Liz e o Braga

1. **A busca incerta + a nova tentativa contando duas vezes** na cota por hora (as duas podem ter saído): de acordo, ou prefere que a nova tentativa reaproveite a marca da incerta?
2. **`AI_MAX_TOKENS` de 1 a 63 virando inválido** (1500 + aviso) nos dois canais: de acordo?
3. **A privada `pending` sem etapas rodando depois de um reinício** (nada tinha saído; o bot repete o pedido inteiro): de acordo, ou prefere que toda privada interrompida peça para mandar de novo?
4. **As exceções declaradas** (`powershell` da trava de dono, `git` local do backup, `node` com o bloqueio para o supervisor): de acordo?
