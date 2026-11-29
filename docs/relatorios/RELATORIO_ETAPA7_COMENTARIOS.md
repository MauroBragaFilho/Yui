# Relatório da etapa 7: os comentários fora da fila no cérebro (18/11/2026)

Pedido (segunda revisão da Liz no relatório da etapa 6, §12, e a próxima rodada autorizada):
- **Parte A (antes de tudo):** incorporar as decisões do §12: a pesquisa privada sem conteúdo em disco, a reserva de 20%, o painel valendo só no Discord, o `AI_MAX_TOKENS` inválido no log e no diagnóstico, o bloqueio de integração externa em todos os testes de ponta a ponta e a cota por hora sobrevivendo a um reinício. Registrada como **§13 do [relatório da etapa 6](RELATORIO_ETAPA6_PESQUISA.md)**.
- **Parte B (esta etapa):** levar ao cérebro os comentários que a Yui faz fora da fila (§2.3 da etapa 6), com atenção a: eventos fora da fila e mensagens simultâneas; a separação entre comentário público e conversa privada; o contexto certo de cada pessoa; nenhuma resposta em dobro; as permissões e guardas do bot; a recuperação depois de uma queda; e a compatibilidade com o processo único (idêntico byte a byte).
- **Fora desta rodada:** o `sauceHandler`, o semanal do GTA e as Portas B, C e D (ficam no bot).

**Situação:** pronto e testado **localmente**, atrás da mesma chave das etapas 3 a 6 (`YUI_CEREBRO_EXTERNO=true`). Nada foi para a produção, nada foi commitado, o `.env` real, os bancos reais, `C:\Yui`, `C:\Tools` e o notebook não foram tocados, nenhum processo foi encerrado por PID achado em varredura (os testes encerram só o que abriram, pelo handle) e nenhum teste nem o desenvolvimento chamaram IA, buscador, Steam, cotações ou Discord de verdade (todos falsos, com o bloqueio de integração externa). Sem a chave, o que o processo único manda ao provedor foi conferido **byte a byte**: as 19 situações de sempre (o mesmo SHA-256 `818a806a…c0c41`) e mais 4 situações dos comentários (o pedido de antes × o de agora, no servidor e em DM: idênticos).

O contrato ganhou a §10 em [ETAPA3_DONOS_E_CONTRATO.md](../arquitetura/ETAPA3_DONOS_E_CONTRATO.md).

## 1. O que são os "comentários fora da fila" (o levantamento)

O §2.3 da etapa 6 listou: o comentário curto embaixo do embed do `/steam_jogo` e do `/converter_moeda`, "os comentários dos painéis" e "o `/chat_resumo` em botão". Conferido no código, um por um:

| O que | Onde | Antes desta etapa, com a chave | Agora |
|---|---|---|---|
| Comentário do `/steam_jogo` (até 15 palavras, embaixo do embed da Steam) | `src/events/interactionCreate.js` | a cadeia de IA do PRÓPRIO bot (`generateResponse` fora de qualquer turno) | **cérebro** (`chat.comentario`) |
| Comentário do `/converter_moeda` | `src/events/interactionCreate.js` | a cadeia de IA do bot | **cérebro** (`chat.comentario`) |
| `/chat_resumo` | `interactionCreate` → `addToQueue(..., 'slash', { thirdPartyPrompt: true })` | já era um turno da fila (`chat.turn`, com `thirdParty`, sem memória, sem ferramentas) desde a etapa 5 | sem mudança. Não existe versão "em botão": o comando é de barra e entra na fila |
| Painéis (`srvcfg_`, `crtcfg_`, `help_`, `cfgpanel_`, `adm_`, `banlist_`, `memadm_`, `radio_`, `music_`) | `interactionCreate` e os handlers deles | não chamam a IA (são telas de configuração e navegação) | sem mudança |
| Comentários das ferramentas DENTRO de um turno (Steam, câmbio, jogo, compatibilidade, imagem, AutoMod) | `src/handlers/llmHandler.js` | já eram passos do turno (`chat.turn`) desde a etapa 5 | sem mudança |
| `sauceHandler` e o semanal do GTA | `src/handlers/sauceHandler.js`, `src/engines/gtao/...` | cadeia de IA do bot | **fora desta rodada** (pedido da Liz) |

Ou seja: os dois comentários do `interactionCreate` eram o último uso da IA pelo bot nos comandos manuais. Os outros itens da lista já estavam no cérebro ou não usam IA; a correção do levantamento está no §6.

## 2. A fronteira

| Fica no bot | Vai para o cérebro |
|---|---|
| Receber a interação, os Termos de Uso, o banimento e o motor de política do comando (tudo antes do comentário, como sempre) | O pedido à IA, montado no cérebro a partir dos DADOS (o tipo e os valores do embed): o texto é o de `src/core/ai/promptComentario.js`, a mesma fonte que o processo único usa |
| Os dados do embed (Steam, cotações), o embed e a entrega (um `editReply` só, com o embed e o comentário) | O papel e o escopo da pessoa (remontados dos fatos), a persona e o prompt do canal, o limite de tokens com o ajuste do painel, a chamada à IA isolada |
| O acabamento do texto (`extractAiComment`: corte em 400, sem `@everyone`/`@here`, sem resposta de sistema) | O teto de comentários simultâneos e a defesa em profundidade (pessoa bloqueada não recebe comentário) |

**Método novo:** `chat.comentario` (cérebro ← bot, só o papel `bot`), chave `chat.comentario:<id da interação do Discord>`. Parâmetros: os fatos da interação (`turn {id, at}`, `ctx {platform, userId, guildId, channelId, isDM, isBlocked}`, `call {entry: comentario}`, `channel` com a configuração do canal), `tipo` (`steam` ou `cotacao`) e `dados` (`steam {nome, preco}`, `cotacao {valor, de, para, resultado}`). **Nenhum texto livre vai do bot para a IA por este método:** o cérebro aceita só os tipos conhecidos e confere os dados (uma linha, tamanho limitado; o nome do jogo vem da Steam e é dado de terceiros). Resposta: `{ text, model, failed, recusado? }`; `text` vazio = sem comentário.

**Arquivos novos**

| Arquivo | O que é |
|---|---|
| `src/core/ai/promptComentario.js` | O pedido do comentário (uma fonte só para os dois modos), a conferência dos dados que chegam do bot e as opções de sempre |
| `src/cerebro/comentario.js` | O `chat.comentario` no cérebro: chamada isolada, público × privado, teto de simultâneos, nada gravado |
| `src/discord/comentarioCerebro.js` | O lado do bot: no processo único, o `generateResponse` de sempre com o mesmo pedido; com o cérebro separado, os fatos da interação e o `chat.comentario` |
| `tests/test-comentarios-cerebro-unidade.js` | 14 testes num processo só (§5) |
| `tests/test-comentarios-cerebro.js` | 8 testes com processos de verdade (§5) |
| `docs/relatorios/RELATORIO_ETAPA7_COMENTARIOS.md` | Este relatório |

**Arquivos alterados**

| Arquivo | Mudança |
|---|---|
| `src/events/interactionCreate.js` (CRLF) | Os dois comentários chamam `comentarioDaYui(interaction, tipo, dados)` (no processo único, o mesmo `generateResponse` com o mesmo pedido e as mesmas opções). Saiu o import direto do `generateResponse` |
| `src/discord/turnoCerebro.js` | `pedirComentario`: o pedido com a chave da interação, a mesma espera e repetição do `chat.turn` (cérebro fora: espera a volta e repete com a mesma chave), e um pedido só por interação (o evento repetido recebe o MESMO resultado); `comentarioTimeoutMs` |
| `src/cerebro.js` (CRLF) | Registra o `chat.comentario`; a saúde mostra `comentarios` (só números) |
| `src/discord/discordFalso.js` (só teste) e `src/index.js` (CRLF) | O Discord falso também entrega COMANDOS DE BARRA ao `interactionCreate` de verdade (`onInteraction`), e as respostas da interação vão para o arquivo de saída |
| `tests/test-interaction-limits.js` | O dublê do `comentarioCerebro.js` chama o `generateResponse` falso com o mesmo pedido de antes (o teste continua igual) |
| `package.json` (CRLF), `scripts/run-ci.mjs` (CRLF) | `test:comentariosunidade` e `test:comentarios` (e `test:cotalimites`, da Parte A), na CI |
| Docs | Este relatório; o contrato (§10); `content_pt/ENVIRONMENT.md` (`YUI_CEREBRO_COMENTARIOS_MAX`, `YUI_COMENTARIO_PRAZO_MS`); `README_TESTES.md`; `docs/README.md`; `CONTEXTO_YUI.md` |

## 3. As garantias, uma por uma (os pontos da Liz)

| Ponto da Liz | Como | Prova |
|---|---|---|
| **Eventos fora da fila e mensagens simultâneas** | O comentário NÃO entra na fila da conversa do cérebro (ele não lê nem grava histórico), então não espera a pesquisa nem o passo de ninguém e não mexe na ordem das conversas. Um teto de comentários simultâneos (`YUI_CEREBRO_COMENTARIOS_MAX`, 4): acima dele, sai sem comentário na hora (o embed não espera) | Unidade: com o passo da conversa da MESMA pessoa parado, o comentário sai; acima do teto, "ocupado" na hora. Ponta a ponta: 4 comandos de 3 pessoas e 2 mensagens ao mesmo tempo: cada interação recebe o próprio embed, uma vez, e as mensagens seguem a fila |
| **Comentário público × conversa privada** | Chamada ISOLADA (sem histórico, sem memória, sem ferramentas, sem busca) que nunca grava nada. Na conversa privada (o Braga em DM ou canal privado, e a DM de qualquer pessoa) a chamada é sensível: nunca vai a provedor anônimo. No processo único o comentário lia o histórico do canal em RAM e podia ir a provedor anônimo mesmo em DM; com a chave, desde a etapa 5 esse histórico já vinha vazio; agora a regra é explícita | Unidade: público não sensível; o Braga em DM e a DM de um membro sensíveis; a fonte do módulo não tem caminho para gravar contexto, histórico ou memória. Ponta a ponta: o Braga com conversa privada no contexto pede o comando em DM: o comentário sai `sensivel=sim`, `historico=0 vistos=[]` (nada da conversa entrou), e o contexto fica igual (nada do comentário entrou) |
| **O contexto certo de cada pessoa** | O comentário é de QUEM chamou o comando (o id da interação); o cérebro remonta o papel e o escopo dela a partir dos fatos (nunca confia no que o bot afirmar sobre escopo); nada de outra pessoa entra e nada dela fica | Unidade: o `ctx` da chamada é o de quem pediu (papel MEMBER; o Braga com escopo pessoal). Ponta a ponta: cada interação simultânea recebe o embed com o próprio valor |
| **Nenhuma resposta em dobro** | Idempotência pela interação, como no `chat.turn`: a chave `chat.comentario:<id da interação>` + o cache do canal (a repetição enquanto o primeiro roda espera o MESMO resultado; depois, devolve o guardado); no bot, a mesma interação pedida de novo enquanto a primeira roda (ou depois, por 15 min) recebe o MESMO resultado. Quem entrega é o bot, uma vez (`editReply` da interação) | Unidade (canal de verdade): a mesma interação duas vezes = uma chamada à IA; a chave repetida no canal = a resposta guardada. Ponta a ponta: uma edição por interação em todos os cenários, inclusive com o cérebro e com o bot derrubados no meio |
| **Permissões e guardas do bot** | Continuam no bot e vêm ANTES: Termos de Uso, motor de política do comando (`guardInteraction`), banimento. O cérebro só faz a defesa em profundidade (pessoa bloqueada não recebe comentário) | Unidade: o banido é barrado pelo bot (o pedido nem chega ao cérebro); o bloqueado no cérebro não chama a IA |
| **Recuperação depois de uma queda** | **Cérebro cai no meio:** o bot espera a volta (a mesma janela do `chat.turn`, `YUI_CHAT_ESPERA_CEREBRO_MS`) e repete com a MESMA chave; o cérebro novo gera de novo (o comentário não tem efeito fora dele: só uma chamada à IA) e o bot entrega uma vez. **Cérebro fora** além da espera ou lento além do prazo (`YUI_COMENTARIO_PRAZO_MS`): o embed sai sozinho, sem comentário (como quando a IA falha). **Bot cai no meio:** a interação adiada vence sozinha no Discord (15 min); nada fica guardado (guardar o token da interação em disco seria um risco, como no `/yui`) e nada sai depois | Unidade (canal de verdade): o cérebro "reinicia" com o pedido no meio: uma resposta, do cérebro novo; cérebro fora: sem comentário, sem lançar. Ponta a ponta: cérebro derrubado no meio (uma entrega, pela mesma chave, com o aviso de repetição no log); cérebro fora (o embed sozinho depois da espera, e o comentário volta quando ele volta); bot derrubado no meio (nada sai depois, nem em dobro) |
| **Compatibilidade com o processo único** | Sem a chave, `comentarioDaYui` chama o `generateResponse` do bot com o MESMO pedido (agora do `promptComentario.js`) e as mesmas opções | O retrato: as 19 situações de sempre (mesmo SHA-256) e as 4 dos comentários (antes × depois, servidor e DM, o corpo inteiro ao provedor): **idênticos**. Unidade: o `/steam_jogo` de verdade no processo único manda ao provedor o mesmo corpo da chamada de antes |

## 4. Como funciona um comentário (com a chave)

1. A pessoa usa o `/converter_moeda`. O bot passa pelos Termos de Uso, pelo motor de política e pelo banimento, adia a resposta ("pensando...") e calcula a conversão (ou busca a Steam), como sempre.
2. O bot chama `comentarioDaYui(interaction, 'cotacao', { valor, de, para, resultado })`, que manda ao cérebro um `chat.comentario` com os fatos da interação e só esses dados (chave `chat.comentario:<id da interação>`).
3. O cérebro confere o tipo e os dados, remonta o contexto da pessoa, monta o pedido (o mesmo texto do processo único), monta o prompt do canal (prompt do servidor, persona e humor do canal, rádio; sem memória e sem ferramentas) e chama a IA isolada (sensível na conversa privada), com o limite de tokens do canal (o painel vale). Tira o raciocínio e devolve o texto. Não grava nada.
4. O bot passa o texto pelo `extractAiComment` (corte, sem `@everyone`, sem resposta de sistema) e entrega o embed com o comentário numa edição só. Sem comentário (cérebro fora, lento, ocupado ou a IA fora), entrega o embed sozinho.

## 5. Testes e resultados

| Verificação | Resultado |
|---|---|
| `npm run test:ci` no padrão (`sql.js`) | **60/60** suítes (eram 57: entraram `test:cotalimites`, `test:comentariosunidade` e `test:comentarios`) |
| `npm run test:ci` com `YUI_DB_NATIVE=*` | **60/60** suítes |
| App (`cd apps/yui-app && npm test`) | **58/58** |
| `npm run test:tts-ia` (fora da CI, cobre o `llmHandler`) | **68/68** |
| `npm run test:docssync` | **14/14** |
| `npm run test:comentariosunidade` (novo, na CI) | **14/14** |
| `npm run test:comentarios` (novo, na CI) | **8/8**, ~60 s |
| `npm run test:cotalimites` (novo, na CI; Parte A) | **12/12** |
| `npm run test:retomadapesquisa` / `test:bloqueioexterno` (Parte A) | **22/22** e **6/6** |
| `npm run test:separacao` / `test:operacao` / `test:entregalembretes` / `test:memoriaadmin` / `test:chatturn` / `test:pesquisa` (com o bloqueio) | **22/22**, **21/21**, **15/15**, **3/3**, **12/12**, **10/10** |
| `npm run test:interactionlimits` (fora da CI; o dublê do comentário ajustado) | **56/56** |
| Retrato do que o processo único manda ao provedor: as 19 situações + as 4 dos comentários (antes × depois) | **idêntico** byte a byte (SHA-256 `818a806a…c0c41`; os 4 comentários iguais) |
| Fim de linha | conferido em cada arquivo mexido: nenhum misto; `llmHandler.js`, `interactionCreate.js`, `cerebro.js`, `index.js`, `healthReport.js`, `server.js`, `test-separacao.js`, `run-ci.mjs`, `package.json` e `ENVIRONMENT.md` continuam CRLF; os LF continuam LF; `mcp_tools.json` e `mcpToolPanelHandler.js` não foram tocados |

Falhas antigas fora da CI, iguais às das rodadas anteriores: `test:researchentries` e `test:llmlimits` (as mesmas do §5 da etapa 6).

**`test:comentariosunidade`** (num processo só, sem rede):
- **A. Uma fonte só:** o pedido igual ao texto de antes para vários valores (aspas, `&`, `<tags>`, acentos, japonês, número com casas); os dados do bot conferidos (quebra de linha achatada, campo extra some, corte em 200, tipo desconhecido e dados ruins recusados).
- **B. O cérebro:** público (uma chamada isolada, prompt do servidor e persona do canal, sem ferramentas e sem memória, o limite por provedor, o contexto de quem pediu, o raciocínio limpo); privado (o Braga em DM e a DM de um membro sensíveis; o painel vai junto); bloqueado sem IA; tipo e dados ruins; IA fora (sem comentário, log sem o nome do jogo); o teto de simultâneos; fora da fila e sem gravar.
- **C. O canal de verdade:** a mesma interação duas vezes; a chave repetida; o cérebro reiniciando com o pedido no meio; o cérebro fora.
- **D. O `interactionCreate` de verdade:** o `/steam_jogo` no processo único (o mesmo corpo ao provedor); o `/converter_moeda` com o cérebro separado (o `chat.comentario` com tipo e dados, nenhuma chamada do bot ao provedor, uma edição, o banido barrado no bot); o cérebro fora (o embed sozinho).

**`test:comentarios`** (processos de verdade: cérebro com IA falsa, bot com o Discord falso e comandos de barra, as cotações do cache do dia na cópia do código; bloqueio de integração externa com só as exceções do canal):

| Cenário | O que prova |
|---|---|
| Subida | os dois processos sobem; o Discord falso entrega comandos de barra |
| Comentário público | o embed e o comentário numa edição; o comentário veio do cérebro (isolado, não sensível); nada no contexto; o bot não chamou a IA dele |
| Comentário privado | o Braga com conversa no contexto: o comentário sensível, sem nada da conversa, e o contexto igual; a DM de outra pessoa também sensível |
| Ao mesmo tempo | 4 comandos de 3 pessoas e 2 mensagens: cada um o seu, uma entrega por interação |
| Cérebro derrubado no meio | uma entrega, pela mesma chave, no cérebro novo |
| Cérebro fora | o embed sozinho depois da espera; o comentário volta com o cérebro |
| Bot derrubado no meio | nada sai depois, nem em dobro |
| Parada limpa | travas e segredo do canal saem |

## 6. Riscos

- **Com a chave desligada (como está):** o `interactionCreate` passou a chamar o `comentarioCerebro.js`, que no processo único faz a MESMA chamada de antes (retrato idêntico). O Discord falso e o `index.js` só mudam com `YUI_TESTE_DISCORD_FALSO` (só teste).
- **O comentário privado agora é sensível** (nunca provedor anônimo) também com a chave; no processo único continua como sempre foi (pode ir a provedor anônimo, com o histórico do canal em RAM). É a diferença de comportamento entre os dois modos; a do cérebro é a mais segura.
- **O comentário não usa mais o histórico do canal:** no processo único ele lia o buffer do canal em RAM; com a chave, desde a etapa 5, esse buffer já vinha vazio. O comentário sai só com o dado do embed (decisão no §8).
- **O levantamento do §2.3 da etapa 6 tinha dois itens que não existem como "comentário fora da fila"** ("os painéis" e "o `/chat_resumo` em botão"): os painéis não chamam a IA e o `/chat_resumo` já era um turno da fila. Conferido no código (§1).
- **Cérebro reiniciado no meio:** o comentário é gerado de novo pelo cérebro novo (uma segunda chamada à IA; uma entrega só). Não guardei comentário em disco: o custo é só uma chamada.
- **Testado só com IA, Steam, cotações e Discord falsos.** O primeiro uso real precisa ser acompanhado.

## 7. O que ficou para depois

1. O `sauceHandler` e a tradução e a análise do semanal do GTA (continuam na cadeia de IA do bot, pedido da Liz).
2. As Portas B, C e D continuam no bot (decisão da Liz).
3. Do §13.6 da etapa 6: o bloqueio também nos testes de unidade com processos auxiliares e no `test:atualizador`; a cota por hora em disco também no processo único; uma aba de diagnóstico no app ou no painel com os `avisosDeConfiguracao`.
4. O `/steam_jogo` de ponta a ponta com processos de verdade (a Steam precisaria de um dublê dentro do bot; o `/converter_moeda` foi feito com o cache do dia, e o `/steam_jogo` com o `interactionCreate` de verdade num processo só).
5. A medição no ASUS (depende do OK do Braga).

## 8. Decisões para a Liz e o Braga

1. **O comentário sem histórico** (só com o dado do embed e o prompt do canal): de acordo? (Com a chave, o histórico já vinha vazio desde a etapa 5; no processo único ele lia o buffer do canal.)
2. **O comentário privado sensível** (nunca provedor anônimo) com o cérebro, diferente do processo único de hoje: de acordo? Levar a mesma regra para o processo único seria mudar o que ele manda ao provedor (hoje idêntico byte a byte).
3. **O teto de 4 comentários simultâneos** (`YUI_CEREBRO_COMENTARIOS_MAX`) e o prazo de 45 s (`YUI_COMENTARIO_PRAZO_MS`): bons para o ASUS?
4. **As decisões da Parte A** (§13.7 da etapa 6): a busca incerta contando duas vezes, o `AI_MAX_TOKENS` de 1 a 63 inválido, a privada `pending` rodando, as exceções declaradas nos testes.
5. **Próxima rodada sugerida:** o `sauceHandler` e o semanal do GTA (o último uso da IA pelo bot), ou o piloto no app. Produção continua dependendo do OK do Braga.

## 9. Revisão da Liz (18/11/2026)

**Decisão:** etapa 7 aprovada tecnicamente em ambiente isolado, e as decisões da segunda revisão da etapa 6 (§12 e §13 do relatório da etapa 6) também. Sem autorização para commit, migração de banco, alteração da produção ou ativação em produção.

| Item | Decisão da Liz |
|---|---|
| Busca incerta contando duas vezes | **Aprovada.** Cada tentativa externa **realmente despachada** conta uma vez, e uma tentativa nunca conta duas vezes por causa de uma recuperação ou de um reinício. Sem despacho, sem cobrança. A situação incerta continua visível e nunca vira tentativas automáticas sem limite |
| Privada `pending` sem nenhuma etapa | **Aprovada, com condição:** só retoma depois de um reinício se o diário **provar** que nenhuma operação externa começou. A marca persistente vem **antes** do despacho ao buscador. Com qualquer dúvida sobre o envio, vira `uncertain`, sem pesquisa automática |
| Comentários sem histórico no cérebro | **Aprovado.** Sem histórico, memória, ferramentas, pesquisa nem gravação; provedor anônimo proibido no privado; o bot segue responsável por Termos, banimento e política. **Novo pedido:** os testes devem provar que conteúdo privado não vai parar em log, telemetria nem mensagem de erro |
| 4 simultâneos e prazo de 45 s | **Aprovados.** Passou do limite: o embed sai sem comentário. Passou de 45 s: expira sem travar o bot e **nunca entrega comentário atrasado**. A mesma interação nunca gera duas entregas, e uma falha do cérebro não deixa a interação presa |
| Próxima rodada | **O piloto no aplicativo** (valida o objetivo de vários canais no mesmo cérebro, sem duplicar inteligência, memória ou regras), **depois** de fechar ou documentar os pontos abaixo |

**Antes do piloto, a Liz pede:**
1. a cota por hora em disco também no processo único, para não haver comportamento diferente entre as duas configurações;
2. o bloqueio de integração externa também nos testes de unidade com processos auxiliares e no atualizador;
3. o planejamento da aba de diagnóstico do app: estado do cérebro, conexão, provedor, limites de tokens, cotas e erros relevantes;
4. o teste do `/steam_jogo` com processos reais, inclusive reinício e falhas;
5. a medição no ASUS X450LD (RAM, CPU, estabilidade e recuperação com a configuração completa).

O `sauceHandler` e o semanal do GTA ficam para uma rodada posterior, sem misturar com a expansão do app. No relatório seguinte, separar com clareza o que foi implementado, o que foi testado com processos de verdade e o que ainda é só plano.

**Nota do coordenador:** o item 5 (medição no ASUS) exige rodar os dois processos no notebook, que é a produção. Só com o OK expresso do Braga.
