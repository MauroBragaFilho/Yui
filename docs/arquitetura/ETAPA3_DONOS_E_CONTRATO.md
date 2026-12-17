# Etapa 3: dono de cada banco, trava de dono e canal cérebro ↔ bot

> 18/11/2026, Alice. **Proposta para validação da Liz e do Braga. Nada disto está ligado em produção.** Atende à exigência da Liz (relatório da etapa 2, §12 e §14): definir, para cada banco, o processo dono, quem lê, quem escreve, como os outros pedem alterações e como impedir dois donos ao mesmo tempo. O YuiCerebro **não assume** banco nenhum só porque hospeda a API.

## 1. Os dois processos

| Processo | O que roda |
|---|---|
| **YuiCerebro** | Core: persona, memória, política, agente, IA. Yui API (o app e o painel). Gateway de IA. Lembretes e listas (a proatividade nasce aqui) |
| **YuiBot** | O adaptador do Discord: cliente, comandos, voz, rádio, moderação. O agendador e os motores (GTA, Newswire, YouTube, Twitch) que publicam no Discord |

## 2. Dono de cada banco

**Regra:** só o **dono** abre o banco para **escrever**. Os outros:
- **pedem** ao dono pelo canal (§4); ou
- leem por uma **conexão de leitura declarada**, mas só nos bancos marcados como "leitura liberada" abaixo.

| Banco | Dono | Quem mais lê | Leitura liberada? | Como os outros pedem alterações |
|---|---|---|---|---|
| `core` (canais e publicações) | **YuiBot** | API do painel: `integrations.js:192` (lê), `admin.js:181` (grava canal) | sim (só o painel) | `guild.setChannel`, `guild.get` → YuiBot |
| `newswire` | **YuiBot** (motor de notícias) | cérebro, para responder sobre notícias por conversa | sim | nenhum: só o motor grava |
| `gta-diario` e `gta-semanal` | **YuiBot** (motor GTA) | cérebro (respostas sobre o GTA por conversa) | sim | nenhum: só o motor grava (o `purgeInvalidWeekly` fica no YuiBot) |
| `social-youtube` e `social-twitch` | **YuiBot** (motores e comandos de seguir) | API do painel: `integrations.js:85,86,193,194` (lê); `admin.js:194,211,216,229,235` (grava) | sim (só o painel) | `social.subscribe`, `social.unsubscribe`, `social.setLiveMode` → YuiBot |
| `memory-personal` e `memory-discord` | **YuiCerebro** | Discord: `discordAdapter.js:45,81`, `/memoria`, `chatIntents.js` (Portas N e R), `memoryAdminHandler.js` | **não** (memória é privada) | `memory.recall`, `memory.remember`, `memory.forget`, `memory.forgetAll`, `memory.list` e `memory.admin*` → cérebro. A purga diária passa a rodar no cérebro |
| `memory-context` e `memory-context-personal` | **YuiCerebro** | Discord: `llmHandler` e `/yui` (contexto por horas); `guildDelete` (`forgetGuild`) | **não** | `context.read`, `context.append`, `context.forgetUser`, `context.forgetGuild` → cérebro |

**Arquivos JSON de estado:**
- **Do YuiCerebro:** `lembretes.json` e `listas/*.json`. O aviso de lembrete sai como uma **ação do canal** (o cérebro pede ao YuiBot: "manda DM ao Braga").
- **Do YuiBot:** a configuração por servidor em `src/data/*.json` (ferramentas, canais, prompts, banimentos, termos aceitos).

**O que ainda dificulta a separação** (vira trabalho da etapa 3):
- as rotas do painel que gravam no `core` e nos sociais;
- o `llmHandler` usando a memória e o contexto direto;
- a pesquisa que ainda vem do bot pela ponte da etapa 1.

## 3. Trava de dono (exigências da Liz, §14)

**Arquivo:** `<banco>.owner`, ao lado do `.db`. **Módulo:** `src/database/ownerLock.js`, implementado e testado nesta noite e ligado ao `db.js` só atrás da chave `YUI_DB_OWNER_ROLE` (§6; sem ela, nada muda).

| Exigência | Como |
|---|---|
| Criação atômica | `fs.openSync(<banco>.owner, 'wx')`: o sistema garante que só um processo cria o arquivo. Quem perde recebe `EEXIST` |
| Quem e quando | O arquivo guarda o papel (`cerebro` ou `bot`), o PID, o nome da máquina, a hora em que o processo começou, a hora em que pegou a trava e um **token** aleatório |
| Recusa da segunda abertura para escrita | Se existe trava viva de outro token, a abertura como dono é **recusada**, com erro de código próprio |
| Queda inesperada | O dono renova um **batimento** (a data de modificação do arquivo) a cada 15 s. Uma trava sem batimento há mais de 60 s pode estar abandonada |
| Recuperação segura, sem confiar só no PID | Uma trava abandonada só é retomada se o batimento parou **e** o processo registrado não existe mais, **ou** existe com outra **hora de início** (PID reaproveitado pelo Windows), **ou** só sobra no sistema (o sinal 0 ainda acha o PID, mas a lista de processos respondeu que ele não está nela: processo encerrado que nunca mais roda código; caso real de 12/12/2026, quando a Yui recusou a própria subida por 55 min). Consulta da lista que falhou não conta como prova. A retomada é atômica: a trava velha é renomeada para `.owner.stale-<hora>` e a nova é criada com `wx`; se outro processo ganhar a corrida, este recusa |
| Nunca encerrar outro processo | O módulo **não tem** nenhuma chamada que encerre processo. Processo vivo mas travado (batimento parado, mesmo PID e mesma hora de início) é **recusado** e vira alerta, nunca é derrubado |
| Conflitos no relatório de saúde | Cada recusa e cada retomada contam nas estatísticas da trava, que o relatório de saúde pode mostrar |
| Liberação | Ao fechar, o arquivo só é apagado se o token ainda for o nosso |

## 4. Canal cérebro ↔ bot (especificação)

**Transporte:** WebSocket local, decisão do Braga.
- Escuta só em `127.0.0.1`, numa porta própria, com um **segredo** num arquivo de permissão restrita, no padrão do `localChannel.js`.
- Recusa cabeçalhos de proxy e `Host` que não seja o loopback.
- Nunca passa pelo `tailscale serve`.

**Quadros** (inspirados no OpenClaw, só como referência):
- pedido: `{ "type": "req", "id", "method", "params", "idem"? }`
- resposta: `{ "type": "res", "id", "ok", "payload" | "error" }`
- evento: `{ "type": "event", "event", "payload", "seq" }`

**Abertura da conexão:**
- O primeiro quadro tem de ser `connect`, com `{ role: "bot" | "app" | "pc" | "youtube", version, capabilities: [...], secret }`. Qualquer outra coisa encerra a conexão.
- O cérebro responde `hello` com a versão do protocolo e o que ele aceita daquele papel.

**Proteções:**
- **Idempotência:** todo pedido com efeito leva `idem` (chave única). O dono guarda as últimas chaves e, se vier repetida, devolve a mesma resposta sem executar de novo.
- **Política:** todo pedido que chega ao cérebro passa pelo motor de política com a origem do canal (Discord DM, Discord servidor, app, YouTube Live), como hoje.

**Métodos iniciais (cérebro ← bot):**
- `chat.turn`: uma fala de alguém, com canal, pessoa e capacidades; devolve texto e ações;
- `memory.*`;
- `context.*`;
- `research.run`.

**Métodos do cérebro para o bot** (ações do canal):
- `discord.dm.send`, `discord.voice.join`, `discord.voice.leave`;
- `guild.setChannel`, `guild.get`;
- `social.*`.

## 5. Ordem de implementação proposta

1. A trava de dono ligada ao `db.js` atrás de chave (`YUI_DB_OWNER_ROLE`), com o relatório de saúde mostrando conflitos.
2. O canal WebSocket local com `connect`, segredo, quadros e idempotência, com testes de recusa (sem segredo, `Host` errado, cabeçalho de proxy, primeiro quadro errado).
3. O YuiCerebro como processo: entrada própria, API e Gateway nele, e o backend `gateway` sem a ponte do bot. A pesquisa sem o bot vem antes disso.
4. O YuiBot como adaptador: memória, contexto e pesquisa por pedidos ao cérebro, atrás de chave e com o caminho atual mantido até a paridade.
5. A operação: duas tarefas, o atualizador e o watchdog cuidando das duas, e a chave de volta ao processo único.
6. A produção, com a autorização do Braga: 7 dias sem intervenção.

## 6. Implementação local (18/11/2026, atrás de chave, nada em produção)

**Chave:** `YUI_CEREBRO_EXTERNO=true` no bot. Sem ela, tudo continua num processo só, exatamente como antes.

| Peça | Arquivo | O que faz |
|---|---|---|
| Mapa de donos | `src/database/owners.js` | Dono de cada banco (tabela da §2). Com `YUI_DB_OWNER_ROLE` (`cerebro` ou `bot`), o `db.js` recusa banco de outro papel ou fora do mapa (`YUI_DB_NOT_OWNER`) e pega a trava de dono antes de abrir (`YUI_DB_OWNER_HELD` / `YUI_DB_OWNER_HUNG`). Fechar solta a trava; trava perdida fecha o banco sem gravar. O `databaseStats()` mostra o dono e a trava de cada banco e o `databaseOwnerStats()` os conflitos (relatório de saúde) |
| Cérebro | `src/cerebro.js`, `src/cerebro/` | Memória (dona), backend `gateway` sem a ponte do bot, Yui API sem o cliente do Discord, Gateway, canal local, lembretes e relatório matinal (o aviso sai pelo bot), limpeza diária da memória |
| Bot adaptador | `src/index.js`, `src/discord/modoSeparado.js`, `src/discord/canalCerebro.js` | Não abre a memória nem sobe a API e o Gateway; conecta no canal; atende `discord.dm.send`, `discord.status`, `guild.list`, `guild.get`, `guild.setChannel` e `panel.admin`; relê as chaves de IA quando o painel (no cérebro) as muda (evento `ai.settingsChanged`) |
| Fachada da memória | `src/core/memory/facade.js` | No processo único chama o `store.js` direto (síncrono, como sempre); com o cérebro separado pede ao cérebro pelo canal |

**Motor do banco:** o `sql.js` também serve com os processos separados, porque cada banco tem um dono só (só um processo grava em cada arquivo). O motor nativo continua recomendado pela etapa 2, mas não é exigido.

**Como subir localmente** (numa pasta de teste, nunca na produção):

```powershell
# terminal 1: o cérebro (Ctrl+C = desligamento limpo: fecha o canal, a API, o Gateway e os bancos e solta as travas)
node src/cerebro.js
# terminal 2: o bot como adaptador
$env:YUI_CEREBRO_EXTERNO = 'true'; node src/index.js
```

Variáveis novas: `YUI_CEREBRO_EXTERNO` (bot), `YUI_DB_OWNER_ROLE` (definida por cada entrada; não vai no `.env`), `YUI_AUDIT_FILE_BOT` (padrão: `core-audit-bot.jsonl` ao lado do arquivo principal), `YUI_CEREBRO_AI_BACKEND` (padrão: `gateway`), `YUI_CEREBRO_LEMBRETES_MS` (padrão 60 s) e `YUI_CEREBRO_DM_TIMEOUT_MS` (padrão 30 s). Só para teste: `YUI_DB_OWNER_HEARTBEAT_MS`, `YUI_DB_OWNER_STALE_MS` e `YUI_TESTE_IA_FALSA` (só vale com `NODE_ENV=test`).

**Teste de ponta a ponta:** `npm run test:separacao` (processos de verdade numa cópia do código em pasta temporária, IA falsa, token falso; está na CI).

**Pendências:**
- ~~contexto por horas pelo canal~~ e ~~`chat.turn`~~: **feitos na etapa 5** (§8). O cérebro monta o contexto e o histórico e responde a conversa; o bot separado sobe com `YUI_CONTEXT_ENABLED=true`;
- as listas pessoais continuam gravadas pelo bot (o cérebro só lê para o relatório matinal; leitura sem cache, sem conflito);
- operação (etapa 5): duas tarefas, o atualizador e o watchdog cuidando das duas; o `/v1/health` do cérebro devolve `discord.online: null` de propósito, e a situação do bot vai em `cerebro.bot`;
- logs: os dois processos gravam em `logs/app-*.log` e `logs/error-*.log` na mesma pasta;
- o contador de respostas da IA (visão geral do painel) só conta o processo do cérebro.

## 7. Operação dos dois processos (etapa 4, 18/11/2026, local)

Detalhes, testes e números em [RELATORIO_ETAPA4_OPERACAO.md](../relatorios/RELATORIO_ETAPA4_OPERACAO.md). Nada ligado na produção.

| Peça | Arquivo | O que faz |
|---|---|---|
| Supervisor | `src/supervisor.js`, `src/operacao/supervisor.js` | Sobe o cérebro, espera o "pronto" dele e só então sobe o bot; saúde de cada um pelo IPC; religa com espera crescente (5 s até 60 s); espera as travas do processo morto vencerem; para o bot e depois o cérebro, de forma limpa. Só encerra o que ele abriu, pelo handle. Sem a chave, roda o laço de hoje (`node src/index.js`, 15 s) |
| Lado do filho | `src/operacao/filho.js` | `pronto`, `saude` (com RAM e CPU) e `desligar` pelo IPC; se o supervisor sumir, o processo se desliga sozinho (nunca sobra bot órfão com o token) |
| Idempotência persistente | `src/core/channel/idemPersistente.js` | Chaves das DMs em `<DATABASE_DIR>/idempotencia-bot.json` (dono: o bot; gravação atômica; 48 h). Chave que ficou em "enviando" num reinício é **reconciliada** antes de mandar (nonce do Discord e histórico da DM); se não der, o lembrete fica `incerto`, visível, e o dono decide ("reenvia/descarta o lembrete N"). Estados no cérebro: `src/cerebro/entregaLembretes.js` |
| Atualizador e watchdog | `scripts/atualizar-yui.ps1`, `scripts/supervisor-yui.ps1` | Leem a chave no `.env`. O atualizador testa as duas entradas antes de aplicar e pede a parada limpa ao supervisor (`logs/supervisor.parar`); o watchdog vigia o supervisor pelo `logs/supervisor-estado.json` |
| Tarefa | `scripts/tarefa-dois-processos.ps1` | Troca só a ação da `YuiBot` entre `node src/index.js` e `node src/supervisor.js` (simula por padrão) |

**Arquivos de estado novos:** `idempotencia-bot.json` (bot); `logs/supervisor-estado.json`, `logs/supervisor.log`, `logs/supervisor.owner` (trava: um supervisor por pasta) e o pedido de parada `logs/supervisor.parar` (supervisor).

**`memory.admin_wipe_user`:** a mesma regra nos dois modos (`src/core/memory/adminWipe.js`): só o dono, confirmação explícita do alvo, política com a origem real e auditoria. No processo único quem aplica é a fachada da memória; com o cérebro separado, o método do canal no cérebro (`memory.adminForget*` exigem `confirmacao: { alvo }`).

## 8. A conversa pelo cérebro: `chat.turn` e `chat.commit` (etapa 5, 18/11/2026, local)

Detalhes, testes e números em [RELATORIO_ETAPA5_CHAT_TURN.md](../relatorios/RELATORIO_ETAPA5_CHAT_TURN.md). Nada ligado na produção: só vale com `YUI_CEREBRO_EXTERNO=true`.

**Fronteira:**

| Fica no bot (precisa do Discord) | Vai para o cérebro |
|---|---|
| Receber a mensagem (`messageCreate`), Termos de Uso, banimento e AutoMod, ler os anexos e as imagens, montar o bloco com as mensagens recentes do canal | O papel, o tipo de canal e o escopo da memória (remontados dos fatos) |
| A fila serial do `llmHandler`, o "Processando...", a entrega (respostas longas), o TTS e a voz na call | Se o turno usa o contexto por horas e qual fio (o do Braga em DM ou canal privado no arquivo pessoal; o dos outros no público; a voz nunca) |
| As pré-rotas por código (listas, lembretes, mods, biblioteca, memória e resumo do chat, GTA, rádio, imagem) | O histórico que vai ao modelo (o fio do contexto ou o histórico em RAM do canal, como o buffer antigo) e a memória do prompt (`recall`) |
| A EXECUÇÃO das ferramentas que o modelo escolhe (downloads, música, entrar e sair da call, ajuda, Steam, cotação, imagem, AutoMod...) e o motor de política delas (`guardToolCall`) | A persona, o prompt de sistema e a oferta das ferramentas e da pesquisa (`core/ai/promptConversa.js`, o mesmo texto do processo único) |
| A configuração do canal, que é dele: prompt do servidor, persona e humor do canal, rádio, ferramentas ligadas no servidor | A chamada à IA (backend do cérebro, `gateway`) e a gravação da troca, UMA vez |
| O `historico.txt` e a captura de memória (`memory.remember` pelo canal, como desde a etapa 3) | |
| O rádio (o modelo só classifica comandos do player) | |

**Métodos (cérebro ← bot, só o papel `bot`):**

| Método | Chave de idempotência | Parâmetros | Resposta |
|---|---|---|---|
| `chat.turn` | `chat.turn:<id da mensagem do Discord>:<passo>` | Os **fatos** do turno: `turn {id, at}` (o id e o instante da mensagem), `ctx {platform, userId, guildId, channelId, isDM, isBlocked}`, `call {entry: fila\|yui, type, mentionsBot, hasBotName, repliesToBot, thirdParty, voice, voiceInteraction, voiceItem, chatter, contextOptIn, record}`, `ownText` (só a fala do autor), `memoryQuery` e `channel {serverPrompt, channelSettings, radioBlock, toolsActive, toolsDisabled}`. O **passo**: `step`, `prompt` (o texto para o modelo) e `options {noTools, noHistory, persona, memory, thirdParty, voicePersona, attachment, chatter, main, deadlineAt, guildName, channelName}` | `{ text, model, failed }`. O `text` pode ser o JSON de uma ferramenta: quem executa é o bot. `failed` = a IA não respondeu (o texto é o aviso de sempre, "Limites de Processamento") |
| `chat.commit` | `chat.commit:<id da mensagem do Discord>` | Os mesmos fatos (`turn`, `ctx`, `call`, `ownText`), `history` (as linhas que o buffer antigo do canal receberia) e `contextLine` (a fala da Yui para o contexto por horas, já sem pesquisa na web nem marcador de ferramenta) | `{ ok, context, history, duplicate }` ou `{ ok, repeated }` |
| `chat.forgetVoice` | aleatória | `{ guildId }` (a voz saiu do servidor) | `{ removed }` |

Um **turno** é um pedido da fila (menção, DM, conversa espontânea, voz, `/chat_resumo`) ou um `/yui`. Cada chamada à IA dentro dele é um **passo** (a principal, a "resposta final" da pesquisa, os comentários das ferramentas, a síntese da pesquisa...). O cérebro nunca recebe o histórico nem a memória do bot: ele os monta.

**Garantias:**
- **Um turno nunca entra duas vezes:** o cache do canal devolve a resposta guardada para a mesma chave; o cérebro guarda os turnos já gravados (por id); e, no contexto por horas, o PRÓPRIO banco confere: a troca não entra se o fio já tem a fala com o mesmo instante (o da mensagem) e o mesmo texto. Isso vale depois de um reinício do cérebro. A captura da memória já era única pelo conteúdo (`store.remember` deduplica).
- **Nem pela metade:** a fala e a resposta são gravadas numa transação só, com o instante da mensagem (a troca fica junta na ordem do disco).
- **Ordem por conversa:** os pedidos de uma conversa (o fio do contexto, ou o canal/a voz fora dele) são atendidos um por vez, na ordem de chegada; conversas diferentes correm em paralelo e não dividem nada. A fila do bot é serial e manda o commit de um turno antes do primeiro passo do seguinte.
- **Cérebro fora:** o passo espera o cérebro voltar por até `YUI_CHAT_ESPERA_CEREBRO_MS` (15 s, um religamento) e repete com a MESMA chave; depois disso a Yui responde "a Yui está indisponível agora" e, enquanto ele continuar fora, os pedidos seguintes recebem o aviso na hora (a fila não trava). Nada desse pedido entra no contexto.
- **Cérebro cai no meio:** se caiu durante o passo, o bot repete o passo com a mesma chave quando ele volta (a IA roda de novo; nada foi gravado). Se caiu durante a gravação, o commit fica guardado no bot (em RAM, até 50, por 10 min) e sai na reconexão; o banco garante que entra uma vez.
- **Bot cai no meio:** a resposta daquele turno se perde (o usuário vê o "Processando..." parado e pede de novo) e nada entra no contexto, porque nada foi entregue. O Discord não entrega de novo a mensagem a um bot que reiniciou; não há reenvio às cegas.
- **Voz:** nunca entra no contexto por horas nem na memória; escopo sempre público; histórico em RAM pela chave da voz; o bloco de voz é o último do prompt. O `historico.txt` da voz continua de fora (bot).

**Prazo:** o servidor do canal ganhou prazo por método (`handle(método, fn, { timeoutMs })`); o `chat.turn` usa `YUI_CHAT_TURN_TIMEOUT_MS` (5 min) + 2 s, porque a IA pode demorar trocando de provedor.

**Política:** como no processo único, a conversa em si não passa pelo motor de política; as ferramentas passam, no bot, na hora de executar (`guardToolCall`). A gravação do contexto também não (no processo único também não).

**Histórico antigo:** nada é migrado. Os arquivos `memory-context*.db` já eram do cérebro desde a etapa 3 e não mudam de formato (a coluna `at` passa a receber o instante da mensagem). O buffer em RAM do bot some no reinício, como sempre; o do cérebro começa vazio.

## 9. A pesquisa no cérebro, os limites por provedor e o "Processando..." guardado (etapa 6, 18/11/2026, local)

Detalhes, testes e números em [RELATORIO_ETAPA6_PESQUISA.md](../relatorios/RELATORIO_ETAPA6_PESQUISA.md). Nada ligado na produção: só vale com `YUI_CEREBRO_EXTERNO=true`.

**Fronteira da pesquisa:**

| Fica no bot | Vai para o cérebro |
|---|---|
| Decidir que o turno pede pesquisa (o modelo chamou `search_web`, a guarda trocou uma promessa vazia, o pedido explícito sem ferramenta nativa) e as recusas que dependem do que o bot executou (voz, conversa espontânea, a porta da conversa privada) | A pesquisa INTEIRA: a consulta (na privada, só o texto literal), os buscadores, a escolha das fontes, a leitura das páginas, a síntese e a organização das fontes (o agente de sempre, `core/ai/researchAgent.js`) |
| O progresso na mensagem "Processando..." (chega como evento) e a entrega | A busca automática do passo (`allowSearch`: a do "jogo não encontrado" na fila e a do `/yui`) |
| As pré-rotas do `/yui` que são ferramentas do bot (listas, lembretes, mods) e os dados que ele junta à pergunta (GTA, veículos, base de conhecimento) | O `/yui` inteiro depois das pré-rotas: Porta A, a resposta com a busca automática, Portas C e D e a nova resposta com a mesma web |
| A execução das ferramentas, com o `guardToolCall` e as travas de sempre (ferramenta desligada no servidor, voz, anexo) | As cotas dos buscadores (`secrets/search-budget.json`) e a trava "uma pesquisa por pessoa por vez" (a mesma do app) |

**Métodos novos (cérebro ← bot, só o papel `bot`):**

| Método | Chave de idempotência | Parâmetros | Resposta |
|---|---|---|---|
| `research.turn` | `research.turn:<id da mensagem>:<n>` | Os fatos do turno (`turn`, `ctx`, `call`, `ownText`, `channel`) e `pedido {question, query, intent}` (a pergunta é SÓ a fala do autor). Ramo antigo (`YUI_RESEARCH_ENABLED=false`): `pedido {antigo: true, query, prompt, question, voz}` | `{ ok, kind: answer\|summary\|refused\|failed, text, private, historyLine, usedSearch, sources }` |
| `chat.yui` | `chat.yui:<id da interação>` | Os fatos do `/yui` (`call.entry = yui`, `record`) e `pergunta`, `contexto` (os dados do bot) | `{ text, researched, usedSearch, model, failed, decisao: { modo, motivo } }` (`decisao`: a busca decidida pelo contexto, §9.2; só metadados) |

`chat.turn` ganhou nas opções do passo: `allowSearch` e `searchPrompt` (a busca automática, só com a fala do autor) e `reuseWeb` (a nova resposta com a web já achada no turno, guardada só em RAM por 30 min). A resposta ganhou `usedSearch`, `searchFailure` e `searchRetryAfterMs`.

**Evento novo (cérebro → bot):** `research.progress { chave, linha }`. O bot entrega a linha só ao pedido daquela chave (a mensagem "Processando..." daquele turno). Linha que não é um subtexto curto (`-# ...`) ou chave desconhecida é ignorada.

**Regras de privacidade e segurança (as de sempre, agora aplicadas no cérebro):** o contexto é remontado dos fatos (papel, escopo, conversa privada); a privada só com `YUI_PRIVATE_SEARCH` liberando a pessoa, com a consulta só do texto literal e a síntese sem provedor anônimo e sem o canal; a síntese é uma chamada isolada (sem histórico, sem memória, sem ferramentas); o texto da web é dado, nunca instrução (`llmSafety`); voz e conversa espontânea nunca pesquisam; a resposta de um turno com pesquisa nunca entra no contexto por horas (o `chat.commit` ignora a linha que o bot mandou e, se foi só pesquisa na web, guarda a pergunta da pessoa com uma nota fixa do código, `src/core/ai/assuntoDaPesquisa.js`; turno que usou agenda, lista, skill ou monitor fica inteiro de fora); os prazos e limites de sempre (`YUI_RESEARCH_*`, cotas dos buscadores, uma pesquisa por pessoa por vez, as vagas fora da fila).

**Garantias:** a repetição depois de uma queda da conexão usa a MESMA chave e o cache do canal devolve a pesquisa que já está rodando (a busca não roda duas vezes). Se o cérebro REINICIAR no meio, a pesquisa **retoma de onde parou** pelo diário da retomada (§9.1, ajustes da Liz): nada de repetição cega. O prazo nunca gera uma segunda resposta: o pedido sem resposta a tempo vira o aviso de indisponível, o turno é descartado e a repetição posterior com a mesma chave devolve o resultado guardado, sem chamar a IA de novo.

**Limites de tokens por provedor:** toda chamada do cérebro à IA leva `tokensPorProvedor` (`true` ou `{ canal }`, com o ajuste do painel, §9.3); o Gateway manda a cada provedor o menor entre o configurado (o painel do Discord > `YUI_CEREBRO_MAX_TOKENS` > `YUI_REPLY_MAX_TOKENS` > o padrão da cadeia do bot), a capacidade do provedor e o teto global (`YUI_MAX_TOKENS_TETO`, 4096). O app segue a mesma regra com o `AI_MAX_TOKENS` como configuração própria (§9.3). Tabela em [ENVIRONMENT.md §11](../content_pt/ENVIRONMENT.md#-11-cérebro-separado-e-dois-processos).

**O "Processando..." guardado (no bot):** `<DATABASE_DIR>/processando-bot.json` (dono: o bot; gravação atômica; validade `YUI_PROCESSANDO_VALIDADE_MIN`, 24 h). Um registro por turno aberto da fila: os ids da mensagem original e do "Processando...", o canal, a conversa (`dm:<pessoa>` ou `ch:<canal>:u:<pessoa>`), o estado (`processando`, `pesquisando`, `entregando`) e a hora. Sai no fim do turno. Depois de um reinício, cada registro válido vira o aviso "fui reiniciada no meio, pede de novo" na própria mensagem, só se ela ainda for do bot, estiver no canal guardado, responder à mensagem original guardada e ainda disser "Processando..."; senão o registro sai sem editar nada. Vencido: descartado sem editar. O `/yui` não é guardado: a resposta adiada dele vence sozinha em 15 min no Discord e guardar o token da interação em disco seria um risco.

**Ferramentas:** o JSON de ferramenta que o cérebro devolve é um PEDIDO. O bot passa pelo `guardToolCall` (negado pelo motor em `enforce` quando a regra nega) e pelas travas de sempre (ferramenta desligada no servidor, voz, anexo) antes de executar qualquer coisa.

### 9.1 A retomada da pesquisa sem repetição cega (ajustes da Liz, 18/11/2026, local)

Detalhes e provas no §11 do [relatório da etapa 6](../relatorios/RELATORIO_ETAPA6_PESQUISA.md). Módulo: `src/cerebro/pesquisaRetomada.js`. Dono do arquivo: o **cérebro**.

| Item | Regra |
|---|---|
| Onde | `<DATABASE_DIR>/pesquisa-retomada/<hash do id da pessoa>.json`: **um arquivo por pessoa** (o id nunca vai para o nome). Gravação atômica e durável (temporário + fsync + rename, o `writeJsonAtomic` da idempotência do bot). Validade `YUI_PESQUISA_RETOMADA_MIN` (30 min); no máximo 50 pesquisas por pessoa |
| Chave | A MESMA chave de idempotência que o bot repete: `research.turn:<id>:<n>`, `chat.yui:<id>` e `chat.turn:<id>:<passo>` (este só quando o passo tem a busca automática) |
| Estados da pesquisa | `pending` (registrada, nada enviado), `running` (em andamento), `completed` (resposta pronta) e `uncertain` (um pedido ao buscador saiu e não tem resultado registrado) |
| Etapas guardadas | Cada busca (`agente:1`, `agente:2`, `rapida:1`, pela ordem em que acontecem), cada página lida (`pagina:<hash>`) e cada síntese (`sintese:1`). A busca é marcada `running` NO DISCO antes de ir ao buscador e `completed`, com o resultado, quando volta |
| Na subida | Busca que ficou `running` vira `uncertain` (o buscador externo não garante execução única); página e síntese pela metade voltam a `pending` (rodam de novo: não gastam cota de busca) |
| Retomada | A mesma chave continua de onde parou: busca `completed` NÃO roda de novo (o resultado vem do diário); página lida e síntese pronta também não se repetem. A cota por hora sobrevive ao reinício por conta própria (abaixo); sem ela em disco, a busca reaproveitada volta a contar pelo `budget.restoreUse` |
| Cota por hora (segunda revisão da Liz; etapa 8) | Dono: o **cérebro** com os processos separados e o **próprio processo** no processo único (o bot separado nunca grava; uma trava de dono no arquivo impede dois gravadores: §11). Os contadores por hora (por pessoa, em hash, e o global) ficam em `search-budget-hora.json`, ao lado do `YUI_SEARCH_BUDGET_FILE`, com gravação atômica a cada busca aceita, ANTES de ela sair. Num reinício, as buscas da última hora voltam a contar, cada uma no instante dela (a janela de 1 h continua certa). A busca incerta e a nova tentativa contam as duas (as duas podem ter saído, como na cota mensal). `YUI_COTA_HORA_DISCO=false` volta a só memória (escolha explícita do dono; **sem a trava a pesquisa fica indisponível**, nunca com uma cota independente em memória: §11.1) |
| Busca incerta | UMA nova tentativa controlada (no máximo 2 tentativas por etapa), registrada no diário (`tentativas`), contada na cota uma vez (a do pedido perdido morreu com o processo antigo) e visível no log e na saúde, só com números. Incerta de novo: desiste (sem uma 3ª busca) e a Yui responde "a pesquisa foi interrompida por um reinício... pede de novo" |
| Concluída | Fica só a resposta pronta (o conteúdo das etapas sai do disco); a repetição da chave devolve a mesma resposta, sem buscar nem chamar a IA. O `/yui` que não pesquisou não deixa nada |
| Privada | **Nunca tem conteúdo em disco** (segunda revisão da Liz, §12/§13 do relatório): só o estado, a chave em hash, as etapas pela ordem e os horários. O conteúdo fica só na memória enquanto roda. Depois de um reinício, a privada que já tinha começado (ou concluído) vira `uncertain` e a Yui pede para mandar de novo (sem pesquisar sozinha); a que ainda estava `pending`, sem etapas, roda com o pedido que o bot repete. A antiga `YUI_PESQUISA_RETOMADA_PRIVADA` foi removida (ignorada, com aviso). Nunca no log |
| Chave e diário antigo | A chave de recuperação vai para o disco só como hash (versão 2 do diário). Arquivo da versão 1, ilegível ou os `.corrompido-*` antigos são **apagados** na subida (podiam ter conteúdo privado) |
| Desligar | `YUI_PESQUISA_RETOMADA=false` (a pesquisa perdida roda de novo, como antes) |
| Saúde | `pesquisa.retomada` (estados, retomadas, buscas e páginas reaproveitadas, incertas na carga, novas tentativas, desistências, cota devolvida, gravações e falhas) e `cotaBusca` (uso global por hora); a mesma parte vai na saúde do supervisor (IPC). Só números |

### 9.2 A busca automática do `/yui` decidida pelo contexto (ajustes da Liz)

O cérebro decide, ANTES de qualquer chamada à IA, se a pergunta pede fonte externa (`precisaDeFonteExterna`, em `core/ai/searchIntent.js`, só com os detectores que já existiam e um critério novo de documentação/fonte):

| Modo | Quando | O que acontece |
|---|---|---|
| `privada` | conversa privada (o Braga em DM ou canal privado, a DM de qualquer pessoa) | **as regras de antes, sem mudança**: sem busca automática; o agente só com `YUI_PRIVATE_SEARCH` e pedido explícito, com o texto literal |
| `sem_fonte` | conversa, pergunta simples, explicação geral, cotação (tem ferramenta própria), negação, "como pesquisar", pergunta sobre a capacidade | nenhuma busca, nem o otimizador; a promessa do modelo ("vou pesquisar") NÃO vira pesquisa (a Porta C pede a resposta final: `semBuscaPorContexto`) |
| `pesquisar` | pedido explícito ("pesquise..."), assunto atual (notícia, preço de hoje, lançamento, "já saiu", placar, patch, ano corrente) ou documentação/fonte | a busca automática roda sem exigir a palavra-gatilho (`searchDecided`); sem consulta do otimizador, vale a tirada da pergunta |
| `cota` | pediria fonte, mas a cota está perto do fim (`YUI_CEREBRO_BUSCA_RESERVA`, 20%: por pessoa, global ou do mês) e a pessoa NÃO pediu a pesquisa | não começa a busca e avisa numa linha `-# ⚠️`; o pedido explícito ainda pesquisa |
| `desligada` | `YUI_CEREBRO_BUSCA_AUTOMATICA=false` | sem busca automática (a promessa ainda vira pesquisa pela Porta C, como antes) |

A retomada usa a decisão guardada no diário (a cota do processo novo pode estar diferente).

### 9.3 Limites de tokens unificados e o ajuste do painel no cérebro (ajustes da Liz)

- **Fato do canal `maxTokens`** (no `channel` de `chat.turn`, `research.turn` e `chat.yui`): os ajustes de `max_tokens` que o **painel do Discord** fez na cadeia do bot nesta execução (`{ "gemini": 3000 }`; só provedores da cadeia, de 64 a 8192; o cérebro confere). O cérebro aplica como o "configurado" do provedor equivalente do Gateway (groq, gemini, hf → huggingface, cloudflare, pollinations; o `gateway` do bot vale para OpenRouter, Together e os próprios), acima do `YUI_CEREBRO_MAX_TOKENS`, e ainda cortado pela capacidade e pelo teto. Sem ajuste do painel, o campo nem vai.
- **App:** o limite efetivo é o menor entre o `AI_MAX_TOKENS` (configuração própria do app), a capacidade do provedor e o teto global; pela cadeia do bot (`legacy-chain`, processo único), o configurado continua o da cadeia, cortado pela capacidade e pelo teto. O **Discord no processo único não muda** (o que vai ao provedor é idêntico byte a byte).

### 9.4 Testes de arquitetura sem integração externa real (regra da Liz)

Os testes com processos de verdade (`test:chatturn`, `test:pesquisa` e, desde a segunda revisão da Liz, também `test:separacao`, `test:operacao`, `test:entregalembretes`, `test:memoriaadmin` e `test:comentarios`) abrem cada processo com `node --import tests/helpers/bloqueioExterno.mjs` (só com `NODE_ENV=test`): rede fora do loopback ou numa porta que não é do teste, DNS de nome externo, UDP para fora, qualquer programa e qualquer worker novo falham com `BLOQUEIO_EXTERNO_TESTE` e ficam registrados; cada cenário confere o registro e falha alto se houver uma tentativa. **Sem exceção global:** cada teste declara só o que precisa, com o motivo (`programa:icacls`/`programa:whoami` do segredo do canal; `programa:powershell` da trava de dono no `test:separacao` e no `test:operacao`; `programa:git` do backup externo para um repositório local no `test:operacao`; `node:com-bloqueio` para o supervisor abrir o cérebro e o bot, que continuam bloqueados), e o registro guarda qual teste abriu cada exceção e cada uso. O teste que roda tudo num processo só (`test:memoriaadmin`) se relança com o bloqueio. O login de verdade no Discord com o token falso (`test:separacao`) é bloqueado antes de sair e o cenário espera exatamente essa tentativa. Prova: `test:bloqueioexterno`. **Etapa 8:** o bloqueio também vale nos testes de unidade com processos auxiliares (`test:ownerlock`, `test:dbatomic`, `test:dbnative`, `test:context`, `test:discordguard`, `test:backup`, `test:backupwal`, `test:backupoffsite`, `test:searchlimits`, `test:lockverify`, `test:cleanbootstrap`) e no `test:atualizador` (PowerShell, pelo ambiente: `NODE_OPTIONS`), cada um com as exceções que declarou (`programa:icacls`, `programa:whoami`, `programa:git` local e `worker:parseWorker`); os testes que ficam de fora e o motivo estão no §3.4 do [relatório da etapa 8](../relatorios/RELATORIO_ETAPA8_PRE_PILOTO.md).

## 10. Os comentários fora da fila no cérebro (etapa 7, 18/11/2026, local)

Detalhes, testes e números em [RELATORIO_ETAPA7_COMENTARIOS.md](../relatorios/RELATORIO_ETAPA7_COMENTARIOS.md). Nada ligado na produção: só vale com `YUI_CEREBRO_EXTERNO=true`.

| Fica no bot | Vai para o cérebro |
|---|---|
| Receber a interação (`interactionCreate`), Termos de Uso, banimento, motor de política do comando, os dados do embed (Steam e cotações), o embed, a entrega (um `editReply` só) e o acabamento do texto (`extractAiComment`: corte, sem `@everyone`, sem resposta de sistema) | O comentário curto embaixo do embed do `/steam_jogo` e do `/converter_moeda`: o pedido à IA (montado no cérebro a partir dos dados; o texto é o do `core/ai/promptComentario.js`, o mesmo do processo único), a persona e o prompt do canal, a chamada à IA |

**Método novo (cérebro ← bot, só o papel `bot`):**

| Método | Chave de idempotência | Parâmetros | Resposta |
|---|---|---|---|
| `chat.comentario` | `chat.comentario:<id da interação>` | Os fatos da interação (`turn {id, at}`, `ctx {platform, userId, guildId, channelId, isDM, isBlocked}`, `call {entry: comentario}`, `channel` com a configuração do canal e o `maxTokens` do painel), `tipo` (`steam` \| `cotacao`) e `dados` (`steam {nome, preco}`, `cotacao {valor, de, para, resultado}`). **Nenhum texto livre** para a IA | `{ text, model, failed, recusado? }` (`text` vazio = sem comentário; `recusado`: `bloqueado` ou `ocupado`) |

**Garantias:** chamada isolada (sem histórico, sem memória, sem ferramentas, sem busca) que nunca grava nada (nem contexto por horas, nem histórico em RAM, nem memória); o contexto da pessoa remontado no cérebro (papel, escopo); conversa privada (o Braga em DM ou canal privado, e a DM de qualquer pessoa) sensível: nunca provedor anônimo; fora da fila da conversa (não espera a pesquisa de ninguém), com um teto de simultâneos (`YUI_CEREBRO_COMENTARIOS_MAX`); uma interação = um pedido (o bot junta o evento repetido e o canal devolve o guardado para a chave repetida); cérebro fora ou lento além do prazo (`YUI_COMENTARIO_PRAZO_MS`): o embed sai sozinho; queda do cérebro no meio: o bot espera a volta e repete com a mesma chave (uma entrega só); queda do bot: a interação adiada vence sozinha no Discord (nada fica guardado, como no `/yui`). Sem a chave, o comentário segue pelo `generateResponse` do bot, com o mesmo pedido (idêntico byte a byte). O `/chat_resumo` já era um turno da fila (`chat.turn`, com `thirdParty`) desde a etapa 5; os painéis (`srvcfg_`, `crtcfg_`, `help_`, `cfgpanel_`, `adm_`, `banlist_`, `memadm_`) não chamam a IA. O `sauceHandler` e o semanal do GTA continuam na cadeia de IA do bot.

### 10.1 As tarefas de texto e o rádio por voz (16/12/2026)

O que ainda usava a IA do próprio bot com o cérebro separado passou para o cérebro. Sem chave nova: vale sempre que `YUI_CEREBRO_EXTERNO=true`; no processo único nada muda (o mesmo pedido, pelo `generateResponse` do bot).

| Método (cérebro ← bot, só o papel `bot`) | Chave de idempotência | Parâmetros | Resposta |
|---|---|---|---|
| `chat.tarefa` | `chat.tarefa:<uuid>` (cada chamada é um pedido novo; a chave só cobre a repetição depois de uma queda) | `tipo` (`semanal-analise`, `semanal-traducao`, `sauce-duvida`, `sauce-comentario`, `presenca`), `dados` (só os campos do tipo, com tamanho limitado; `src/core/ai/promptTarefas.js`), `channel` e, no `/sauce`, os fatos da interação. **Nenhum texto livre** para a IA | `{ text, model, failed, recusado? }` |
| `chat.radio` | `chat.radio:<uuid>` | `{ pedido, historico, maxTokens, temperature, sensitive }` | `{ escolha }` (a primeira escolha do Gateway: a ferramenta do rádio e os argumentos) |

- **No cérebro** (`src/cerebro/tarefas.js`): chamada isolada (sem histórico, memória, busca nem ferramentas), nada gravado, fora da fila da conversa, até 6 ao mesmo tempo, prazo de 120 s no semanal e 60 s no resto; no `/sauce`, pessoa bloqueada não chega à IA e a DM nunca vai a provedor anônimo.
- **No bot** (`src/discord/tarefaCerebro.js`): cérebro fora, ocupado ou IA sem resposta = texto vazio, e vale o plano B que cada um já tinha (o glossário na tradução, o semanal sem análise, o embed do `/sauce` sozinho, a frase de reserva do status; o rádio responde que o cérebro está fora).
- **O tamanho da resposta do semanal** (17/12/2026): a análise é um JSON de 7 partes e não cabe no limite de uma conversa (Groq: 1024 tokens, e o modelo ainda gasta parte pensando). As tarefas `semanal-*` pedem no **mínimo 3000** (`saida`, em `promptTarefas.js`), ainda cortado pela capacidade do provedor e pelo teto global, e cada tentativa pode levar 45 s. Se mesmo assim a análise vier cortada ou incompleta, o bot guarda as partes inteiras e faz **uma** segunda chamada só com as que faltam (`dados.faltam`, chaves conhecidas); um JSON cortado nunca é emendado. O que não vier em nenhuma das duas vem da análise já guardada da mesma publicação, se houver; sem ela, sai como "nenhuma informação", e o log diz quais partes faltaram.
- **O rádio:** a IA só **escolhe** a ferramenta (`src/core/ai/radioIa.js`); quem executa continua sendo o bot, com as guardas dele.

## 11. A cota por hora em disco nas duas configurações, o diagnóstico do app e a Steam falsa (etapa 8, 18/11/2026, local)

Detalhes, testes e números em [RELATORIO_ETAPA8_PRE_PILOTO.md](../relatorios/RELATORIO_ETAPA8_PRE_PILOTO.md). Nada ligado na produção.

**Dono do arquivo da cota por hora** (`search-budget-hora.json`, ao lado do `search-budget.json`; mais um arquivo de estado, com um dono só em cada configuração):

| Configuração | Quem grava | Papel (`src/search/cotaHora.js`) |
|---|---|---|
| Processo único (sem `YUI_CEREBRO_EXTERNO`) | o próprio processo | `unico` |
| Cérebro separado | o **cérebro** | `cerebro` |
| Cérebro separado, o bot | **ninguém**: o bot nunca grava, nem tenta pegar a trava | `bot-separado` |

Quem grava pega uma **trava de dono** ao lado do arquivo (`search-budget-hora.json.owner`, o mesmo mecanismo da §3: criação atômica, batimento, retomada só se o dono morreu, nunca encerra processo). Trava de outro processo vivo: este processo **não grava e não busca** (a pesquisa dele fica **indisponível**, com aviso no log e no diagnóstico; nenhuma cota em memória) e tenta de novo de tempos em tempos; trava de um dono morto: espera o prazo de abandono **em segundo plano**, sem atrasar a subida (a pesquisa fica indisponível até lá: ~75 s com os tempos de produção; depois as buscas da última hora voltam do arquivo); trava perdida depois de ligada: para de gravar **e de buscar** e nunca volta a ler o arquivo. Mais ninguém chama `persistirHora` (um teste varre o `src/`).

**Regras de contagem:** a vaga é reservada e gravada **antes** da busca sair (`takeUser`); cada busca **realmente despachada** conta uma vez; **sem despacho, sem cobrança**: a vaga é devolvida (`budget.refund`) se a busca terminar sem ter chegado a nenhum provedor (nenhum ativo, todos descansando, cota mensal cheia, cancelada antes) ou se só aproveitou uma busca idêntica em andamento; a servida do cache nem pede a vaga. Nenhuma pesquisa, privada ou pública, envia nada ao buscador se a marca de envio não grava no diário (`TEXTO_SEM_MARCA`, que agora é o aviso único de pesquisa indisponível; §11.1).

### 11.1 Ajustes depois da revisão da Liz (18/11/2026, local): um dono, falhar fechado, reutilização e queda

Detalhes, testes e números no §13 do [relatório da etapa 8](../relatorios/RELATORIO_ETAPA8_PRE_PILOTO.md). Nada ligado na produção.

| Regra | Como funciona |
|---|---|
| **Um dono, nenhuma cota independente em memória** | A **porta de saída** da busca externa (`budget.definirDespacho`, comandada pelo `ligarCotaHora`) só fica **aberta** com a trava do arquivo da cota na mão, ou com `YUI_COTA_HORA_DISCO=false` (escolha explícita do dono: avisada no log, `codigo: "desligada"` no diagnóstico). Esperando a trava (de outro processo vivo ou de um dono morto), com a trava perdida, com erro na trava e **no bot separado** (que nunca busca: a pesquisa dele vai ao cérebro) a porta fica **fechada**. Os pontos de entrada ligam a cota (`ligarCotaHora`) **antes** de qualquer coisa que possa buscar (o login do Discord, o agendador, a API, os métodos de pesquisa do canal): um teste confere a ordem no `index.js` e no `cerebro.js` |
| **O aviso único** | Porta fechada = o `searchWeb` devolve `resultadoIndisponivel` (`indisponivel: true`, `errors: ["pesquisa indisponível"]`, `motivo` = uma palavra fixa) **sem chamar nenhum provedor, sem cobrar e sem gravar**. Quem consome traduz tudo para **um texto só**, `TEXTO_PESQUISA_INDISPONIVEL` (`src/search/indisponivel.js`; desde a rodada de fechamento, §15 do relatório da etapa 8: "Não consegui realizar a pesquisa agora. Posso continuar ajudando com o que já sei.", sem a causa interna): o agente (`classifyFailure` = `unavailable`, `failureMessage`), a busca automática (`reason: "unavailable"`; a nota ao modelo; o `chat.turn` devolve `searchFailure: "unavailable"`), o ramo antigo (`describeSearchOutcome`) e o `/yui` (a resposta leva o aviso uma vez, como linha de subtexto) |
| **Falhar fechado também na pública** | Nenhuma busca sai sem o registro persistente: a cota por hora (`takeUser` desfaz a reserva e recusa com `scope: "registro"`), a cota mensal do provedor (`registrarProvedor`) e a **marca `running` do diário** (pública ou privada, automática ou explícita) precisam gravar. Só `YUI_PESQUISA_RETOMADA=false` (desligar o diário de propósito) e `YUI_COTA_HORA_DISCO=false` seguem sem o registro |
| **Reutilização sem cobrança** | A mesma consulta **pública** pedida enquanto a primeira ainda roda recebe o resultado CRU dela: nenhuma chamada externa nova, nenhuma vaga reservada nem gravada (`peekUser` só confere os limites: quem já estourou o seu continua recusado), e `budget.registrarReuso()` conta a reutilização (`reutilizadas`: só um número, na saúde `cotaBusca.hora` e no diagnóstico `cotasDeBusca.hora`). A pesquisa **privada** (`privado: true`, que vai do agente e da busca automática até o `searchWeb`) **nunca** é compartilhada: não entra nas buscas em andamento, não aproveita a de ninguém e não lê nem grava o cache |
| **Reutilização cancelada** | Se a busca pública que alguém só aproveitava é **cancelada por quem a iniciou** (razão `dono` em `signal.reason`, `src/search/cancelamento.js`: `cancelarBusca(controller, 'dono')`), quem esperava faz a **própria** busca, com cobrança normal, **uma vez só**: ela passa de novo pela porta de saída, pelo cache e pelas buscas em andamento e, se liderar, pela **reserva própria** (`takeUser` dela: limite por pessoa e teto global). Não repete se o signal dela abortou, se a razão é `politica`, `prazo` ou `desconhecida` (o resultado cancelado leva `cancelamento: <palavra fixa>`), com a porta fechada ou sem limite. Vários esperadores do mesmo cancelamento se juntam numa **única** nova busca (o primeiro que pode lidera; os outros aproveitam, sem cobrança, e contam em `reutilizadas`); a nova execução tem identidade própria (reserva, diário e chave de idempotência do esperador, nunca os do cancelado). A privada nunca entra nisso |
| **A busca do app (agente de código)** | `src/core/dev/web-search.js` não fala com buscador nenhum: delega ao `searchWeb` (a única porta de saída) como consulta **privada** (`privado: true`; nunca em cache nem compartilhada), com o id do dono (`searchUserId` da execução; padrão `YUI_OWNER_ID`). Sem o dono da cota, com a cota cheia ou com o registro que não grava, devolve só o texto único. Só o `providers.js` conhece os endereços dos buscadores (o `test:cotahora` F e o `test:buscaapp` conferem) |
| **Queda entre a gravação e o despacho** | A vaga é reservada e gravada **antes** do despacho. Só volta (`budget.refund`) quando a **ausência de despacho é comprovada** (`dispatched === 0`: nenhum provedor ativo, todos descansando, cota mensal cheia, cancelada antes, registro que não gravou). Exceção depois do despacho e queda do processo no meio **mantêm a cobrança** (falso consumo possível, nunca de menos) |
| **Diagnóstico e saúde** | Motivo fixo `pesquisa-indisponivel` (estado `atencao`; não vale para o bot separado nem para a cota desligada de propósito); `cotasDeBusca.hora.persistencia` ganha `pesquisaDisponivel` e `gravacaoComFalha`; `cotasDeBusca.hora.reutilizadas`; a saúde do cérebro, `cotaBusca.hora.pesquisaDisponivel` e `codigo`, e `pesquisa.indisponiveis` (as respostas que foram o aviso) |

**Rota nova (só leitura, só o dono):**

| Rota | Resposta |
|---|---|
| `GET /v1/admin/diagnostico` | `{ versao, geradoEm, modo, estado, motivos, processo, cerebro, ia, limitesDeTokens, cotasDeBusca, avisosDeConfiguracao, erros, bancos, perfisDeIa, motorAgente }` (as duas últimas desde a etapa 9, §12) (`src/core/diagnostico.js`): só números, booleanos, identificadores curtos de provedor e modelo e palavras fixas; **nunca** texto de conversa, pesquisa privada, ids, segredos, caminhos nem o texto de um erro (cada seção é reconstruída por uma lista de permitidos). No processo único `cerebro` é `null`; com o cérebro separado o `createCerebroAdmin` acrescenta o estado do cérebro e o Discord visto pelo bot (só "online ou não"; um pedido de leitura ao bot). Membro 403, sem token 401, sem cache |

**Só para teste:** `YUI_TESTE_STEAM_FALSA=true` (vale só com `NODE_ENV=test` e o Discord falso): a loja da Steam responde por um dublê no bot (`src/discord/steamFalsa.js`), sem rede.


## 12. Os perfis de IA no Motor 0 e o motor do agente (etapa 9, 18/11/2026, local)

Detalhes, provas, pendências e decisões em [RELATORIO_ETAPA9_PERFIS_IA.md](../relatorios/RELATORIO_ETAPA9_PERFIS_IA.md); as variáveis em [ENVIRONMENT.md](../content_pt/ENVIRONMENT.md#perfis-de-ia-e-o-omniroute-etapa-9-só-local-só-com-provedores-falsos-nos-testes). **Nada ligado na produção:** nenhum perfil vem configurado, nada aponta para o OmniRoute real nem para o combo `yui-gemini`, e nada no OmniRoute foi alterado. Só vale com `YUI_CEREBRO_EXTERNO=true` (o cérebro escolhe o perfil de cada chamada); sem nenhum perfil configurado, o que o cérebro pede à IA é idêntico ao de antes (nenhum campo novo).

**A fronteira (quem decide o quê):**

| Quem | Decide |
|---|---|
| **O cérebro** (`src/cerebro/seletorPerfil.js`) | O **perfil** de cada chamada de IA: a conversa principal e o `/yui`, a síntese da pesquisa, os comentários, o otimizador da busca automática, a imagem anexada e a conversa privada. Regras simples, sem chamar IA, sem estado entre pedidos e sem saber quem é a pessoa (recebe só o ponto de chamada, a privacidade, o texto e o tamanho do histórico) |
| **O AI Manager** (`src/core/ai/manager.js`, `rotaPerfil.js`) | **Como** chamar: com o perfil configurado, UMA chamada ao OmniRoute com o `modelo` do perfil, o limite de tokens efetivo e a chave do provedor cadastrado na Yui. A **privacidade da chamada** é decidida aqui, pela própria chamada (`sensitive` ou memória pessoal): um perfil geral nunca atende uma chamada privada |
| **O OmniRoute** | O **provedor** dentro do combo (estratégia, fallback, limites). A Yui **não** tem um segundo roteador de modelos |
| **O motor de políticas e o `guardToolCall`** | O que pode ser feito. **Nenhum perfil e nenhum motor concede permissão** |

**Contrato novo (nada muda no canal cérebro ↔ bot, exceto um campo opcional):**

| Onde | O que |
|---|---|
| `ai.chat` e `ai.isolatedChat` | Aceitam `perfil` (o nome ou `{ nome, ponto }`). O backend **nunca** recebe o campo. `ErroDePerfil` (`code: "PERFIL_FECHADO"`) só sai do perfil privado |
| `chat.turn` (o objeto `options` do passo) | Campo **opcional** `image` (booleano): o turno traz uma imagem anexada (perfil `visao`). O bot de hoje ainda não manda (a imagem chega como descrição em texto e o seletor reconhece o bloco da visão). Sem o campo, nada muda |
| Resposta do `chat.turn` quando a rota privada está fechada | `{ text: <a mensagem curta e clara>, failed: true }`; sem o aviso de "IA fora" ao dono (a rota privada avisa sozinha, com limite de repetição). O texto tem a marca "erro ao processar seu pedido", então o contexto o trata como resposta de sistema |
| Saúde do cérebro (`health`) e `GET /v1/admin/diagnostico` | `motorAgente` (pedido, ativo, recusado) e `perfisDeIa` (perfis, contadores, últimas chamadas, estado da rota privada). Só palavras de uma lista, nomes filtrados e números |

**O perfil privado (falha fechada, decisão da Liz, que vale mais que a primeira versão do plano):** não pode ser **habilitado** enquanto a Yui não conseguir **verificar** com segurança qual provedor recebeu a solicitação. O leitor tolerante do cabeçalho `X-OmniRoute-Decision` serve só para diagnóstico; **não decide segurança**. (a) A rota só liga depois de uma **sonda** (uma chamada sem conteúdo privado, pela mesma rota e chave) lida pelo leitor **estrito**, de formato conhecido e fechado, declarado pelo dono (`decisao`), que nomeia um provedor da lista permitida; (b) em cada chamada privada real, cabeçalho ausente, inválido, em formato desconhecido ou com provedor fora da lista = a resposta **não é entregue**, a rota fica **bloqueada** (volta só por nova verificação pedida de propósito), o dono é avisado (limite de repetição) e a auditoria registra (`ia.rota_privada_bloqueada`); (c) o estrito é **separado** do tolerante, que só registra a decisão disponível e deixa explícito quando ela não pôde ser confirmada. O formato estrito vem **desligado**: sem a definição, o perfil privado não habilita. Estados da rota: `desligada`, `incompleta`, `nao-verificada`, `validada`, `nao-validada` e `bloqueada`; nenhum sobrevive a um reinício (a nova sonda decide).

**O motor do agente (só a interface):** `YUI_MOTOR_AGENTE` (padrão `nativo`). `mastra` não está implementado: o cérebro recusa, registra (log e `ia.motor_recusado`) e continua no nativo. O contrato mínimo de qualquer motor (`src/core/ai/motorAgente.js`): o motor devolve **pedidos** (`{ ferramenta, argumentos }`), nunca executa; todo pedido passa pelo `guardToolCall` (que consulta o motor de políticas) e só depois pelo **mesmo executor** que o dono do processo injeta; o motor só recebe `pedirFerramenta` (nunca o executor); o pedido é só dado (nome conferido, argumentos em JSON, tamanho limitado); um pedido por turno por padrão; o guarda que falha vale como bloqueio.
