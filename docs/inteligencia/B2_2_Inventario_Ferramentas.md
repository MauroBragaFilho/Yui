# B2.2. Inventário de ferramentas e ações da Yui (desenho)

**Versão:** 0.1, rascunho para a Liz. **Data:** 28/11/2026. **Base:** branch `integra-2` (commit `47ea2e7`). **Tipo:** leitura; nenhum arquivo de `src/` foi alterado.
**Companheiro de:** `B2_1_Auditoria_e_Contratos.md` (contratos `ToolDefinition`, `SecurityDecision`, `ExecutionRequest`).
**Objetivo:** listar **tudo** que a Yui executa, com o que cada item faz ao mundo, a classe de risco, e se passa hoje pelo caminho central de segurança. Serve de base para o **registro único de ferramentas** (B2.3).

## Como ler

- **Classe de risco** = as 7 classes do doc 03 §2: **1** leitura e consulta; **2** local reversível; **3** local de impacto; **4** comunicação e ações externas; **5** destrutiva, financeira ou sensível; **6** código, configuração, permissões, autoridade; **7** integração e produção (merge, deploy, reinício). Quando um item mistura efeitos, vale a classe mais alta e o texto explica. A classe é **proposta por esta auditoria**; o código ainda não tem esse campo.
- **Reversível?** `sim` (há desfazer ou o efeito some sozinho), `parcial`, `não`, `n/a` (só lê).
- **Idempotente?** repetir o mesmo pedido dá o mesmo estado? `sim`, `não`, `parcial`. Hoje só o **canal local** tem chave de idempotência (`protocol.js`, `idemPersistente.js`); nenhuma ferramenta tem. As marcações abaixo são **da natureza da operação**, não de um mecanismo existente.
- **Caminho central** = passa por `policyEngine.gate`/`evaluate` (via `runAgent`, `routeGuard`, `discordGuard`, `jobGuard` ou o serviço de planos). **Observação importante:** em produção o motor está em `observe` (`YUI_POLICY_MODE` padrão). "Passa" quer dizer que **a decisão é calculada e auditada**; só **bloqueia** em `enforce`. Exceções: o Agent exige ticket para ações CRITICAL só em `enforce`; os planos impõem a matriz mesmo em `observe` (`core/planos/servico.js` ~81).
- **Canais** abreviados: `DM` = DM do Discord; `Guilda` = canal público; `App` = app Android e painel web; `PC` = computador da Yui (`LOCAL_PC`); `Job` = tarefa do processo.
- **Quem**: `dono` = `isOwnerId`; `membro` = qualquer pessoa não banida.

---

## 1. Ferramentas do Agent (chat do app e painel)

Arquivo: `src/core/agent/tools.js`, executadas por `runAgent` em `src/core/agent/agent.js`, chamado por `POST /v1/agent` (e confirmação em `POST /v1/agent/confirm`) em `src/core/api/server.js`. Registro: `registerTool` (nome, descrição, `params` tipados validados por `validateArgs`, `minRole`, `privateOnly`, `confirm`, `access`, `timeoutMs`, `disponivel`). Só existem com `YUI_TOOLS_PC_ENABLED=true`, exceto `bds.*` (precisam de `YUI_BDS_URL`) e `imagem.gerar`.

Fluxo do `runAgent` (`agent.js` ~150 a ~200): ferramenta inexistente ou indisponível, `checkToolAccess` (papel mínimo, só privado, modo somente leitura), `policyEngine.gate` (decisão mais restritiva), CRITICAL gera ticket do `approvalManager` aprovado **só no PC**, ASK ou `confirm` pede confirmação no chat.

| Ferramenta | Linha (tools.js) | Parâmetros | Efeito colateral | Classe | Rev. | Idem. | Canais / quem | Matriz / central |
|---|---|---|---|---|---|---|---|---|
| `system.info` | 295 | `section` (all, cpu, memory, disk, uptime) | nenhum (lê SO; 300 ms de medição de CPU) | 1 | n/a | sim | dono; PC, App, DM (`AAADD`) | **Passa** (`system.info`) |
| `commands.list` | 308 | nenhum | nenhum (lê `YUI_COMMANDS`) | 1 | n/a | sim | dono; PC, App, DM | **Passa** (`commands.list`) |
| `commands.run` | 319 | `name` (do `YUI_COMMANDS`) | **executa processo** do computador, com executável e argumentos **fixos do `.env`**, sem shell, 25 s, saída 3,5 KB, ambiente filtrado (`safeEnv`) | **6** (executa programa; pode alterar arquivos) | depende do comando (não verificado) | não | dono, só PC (`CDDDD`); `confirm: true` + ticket | **Passa**; CRITICAL exige ticket local |
| `projects.open` | 335 | `name` (do `YUI_PROJECTS`) | abre pasta no editor/explorador (`launch`, desanexado) | 2 | sim | sim | dono; PC, App, DM (`AAADD`) | **Passa** (`projects.open`) |
| `apps.open` | 357 | `name` (do `YUI_APPS`) | **inicia programa** do `.env` | 3 | parcial (fechar o programa) | não | dono; ASK no PC, App e DM (`SSSDD`); `confirm: true` | **Passa** (`apps.open`) |
| `files.search` | 373 | `query` (nome, sem caminho) | lê nomes de arquivo dentro de `YUI_FILE_ROOTS` (até profundidade 5 e 8.000 entradas) | 1 | n/a | sim | dono; PC, App, DM | **Passa** (`files.search`) |
| `bds.buscar` | `registerBdsTools` 227 | `query` | GET na API do BDS Server (rede de casa) | 1 | n/a | sim | dono; leitura | **Fora do mapa de aliases**: o nome `bds.buscar` não está em `ACTION_ALIASES`, então `canonicalAction` devolve nulo e o motor **não avalia** (vale só `checkToolAccess`) |
| `bds.listar` | 237 | `pasta` (enum de `FOLDER_ALIASES`) | GET | 1 | n/a | sim | dono | idem (fora do mapa) |
| `bds.recentes` | 244 | nenhum (lenient) | GET | 1 | n/a | sim | dono | idem |
| `bds.status` | 252 | nenhum (lenient) | GET | 1 | n/a | sim | dono | idem |
| `imagem.gerar` | `registerImageTool` 269 | `prompt` (lenient; até `PEDIDO_MAX`) | chama o gerador de imagem (provedor externo recebe o texto); arquivo temporário apagado na hora; cota por hora (dono sem limite) | 2 | n/a (efêmero) | não | **membro** (`minRole: MEMBER`), `privateOnly: false`; `YUI_APP_IMAGEM=true` | **Passa** (alias para `chat.generate_image`, `AAAAA`) |
| `skills` (campo `skill` do JSON do modelo, não é ferramenta registrada) | `agent.js` 155 | nome da skill | segunda chamada de IA **sem ferramentas** com as instruções do dono (`skills/`); só texto | 1 | n/a | não | dono, DM ou privado | Linha `skills.use` existe na matriz (`AAADD`), mas o `runAgent` **não chama `gate`** neste ramo (só `audit('agent.skill')`) |
| ponte MCP (`registerMcpTools`) | 397 | todos os parâmetros viram `string` (max 500) | executaria ferramenta de servidor MCP externo (`callMcp`) | 6 | desconhecido | desconhecido | dono, privado, `confirm` | `grep` não achou **nenhum chamador** da função: **código morto** (o próprio comentário diz que o transporte MCP não foi implementado). Se for ligado sem matriz, nasce **fora do mapa**. |

**Lacuna deste grupo:** `bds.*` e o ramo de skills ficam fora do motor. As demais passam.

---

## 2. Ferramentas de planos (Fase 3B, só leitura)

Arquivo: `src/core/planos/ferramentas.js` (`criarFerramentasDePlano`), executadas por `src/core/planos/servico.js`. Lista **fechada** de 10, todas `access: read`. Cada passo é validado por `argumentosValidos` (esquema fechado, só strings), o **hash do plano** é conferido na aprovação e antes de cada passo, e a matriz é **imposta mesmo em `observe`** (`servico.js` ~81, falha fechada). Aprovação pela DM (botões) ou pelo painel (`POST /v1/admin/planos/:id/decisao`); aprovação automática (`YUI_PLANOS_AUTO`) só para ferramentas com `auto: true` e mensagem digitada pelo dono. Validade do plano: 30 min; no máximo 5 passos; 75 s por passo.

| Ferramenta | Ação na matriz | Parâmetros | Saída de dados | Classe | `auto` | Observações |
|---|---|---|---|---|---|---|
| `biblioteca_buscar` | `bds.read` | `nome` (2 a 80, sem `/`, `\`, `..`) | rede local (BDS) | 1 | sim | |
| `biblioteca_listar` | `bds.read` | `pasta` (enum) | rede local | 1 | sim | |
| `biblioteca_recentes` | `bds.read` | nenhum | rede local | 1 | sim | |
| `biblioteca_estado` | `bds.read` | nenhum | rede local | 1 | sim | |
| `agenda` | `plan.agenda_read` | `periodo` (hoje, amanha, semana) | lê o Google Agenda | 1 | sim | |
| `tarefas` | `plan.tasks_read` | `periodo` (hoje, amanha, semana, todas) | lê o Google Tarefas | 1 | sim | |
| `pesquisa` | `plan.web_search` | `consulta` (até 120; passa por `consultaDaPesquisa`: `scrubQuery`, `saneQuery`, estável ao reaplicar) | **as palavras saem para o buscador** | 1 (com saída para a internet) | **não** | Aprovação **só pela DM** (o painel não mostra o texto livre: `soPelaDm`) |
| `lembretes` | `plan.reminders_read` | nenhum | lê `lembretes.json` direto | 1 | sim | |
| `listas` | `plan.lists_read` | `lista` (opcional) | lê `listas/<userId>.json` | 1 | sim | exige `userId` numérico de 5 a 25 dígitos |
| `computador` | `system.info` | `parte` (enum) | lê o SO | 1 | sim | só com `YUI_TOOLS_PC_ENABLED=true` |

**Todas passam pelo caminho central** (e é o único caminho que **impõe** em `observe`). É o modelo mais próximo do `ToolDefinition` da Liz: `action`, `params` fechados, `saida`, `frase` e `fraseSegura` (resumo seguro para aprovação). Faltam `riskClass`, `version`, `resultSchema`, `reversibility`, `idempotent`.

---

## 3. Ferramentas oferecidas ao modelo no Discord (`src/data/mcp_tools.json`)

Arquivo de **oferta**: 21 entradas em JSON Schema; a execução está em `src/handlers/llmHandler.js` (linhas na tabela). `meta.disableable` permite ligar e desligar **por servidor** (`server_tools.json`, `/yui-ferramentas`, painel). O único filtro central é `guardToolCall` (`src/core/security/discordGuard.js`), que **só cobre 4 ferramentas** (`download_audio`, `download_video`, `search_and_download_music`, `generate_image`). Em voz, `voiceToolBlocked` e `voiceToolBlockedPorAudiencia` impedem qualquer execução (texto fixo).

| Ferramenta | Execução (llmHandler) | Parâmetros | Efeito colateral | Classe | Rev. | Idem. | Canais / quem | Matriz / central |
|---|---|---|---|---|---|---|---|---|
| `search_and_download_music` | ~3347 | `query`, `selected_index` (1 a 5) | consulta Deezer (plano B YouTube via yt-dlp); grava arquivo temporário; **envia o arquivo no canal** | 2 (efeito externo: post de arquivo no canal) | parcial (mensagem apagável) | não | membro; limite de uploads e de downloads simultâneos por pessoa (`busyMessage`) | **Passa** (`media.download`, `AAAAA`, via `guardToolCall`) |
| `download_audio` | ~3231 | `url` | baixa do link (yt-dlp), envia o arquivo | 2 | parcial | não | membro | **Passa** (`media.download`) |
| `download_video` | ~3391 | `url`, `include_description` | baixa, pode **comprimir**, envia ao canal | 2 | parcial | não | membro | **Passa** (`media.download`) |
| `search_game` | ~3446 | `game_name`, `direct`, `provider` | busca em fontes de repacks e devolve **links de torrent/magnet** com menu de escolha | 1 (leitura externa; **conteúdo sensível**: pirataria) | n/a | sim | membro | **Fora**: sem linha na matriz, sem `guardToolCall` |
| `search_web` | ~3673 a ~3745 | `query` | pesquisa na web (agente de pesquisa; consulta literal na privada; cota por usuário) | 1 (saída de palavras para a internet) | n/a | sim | membro; pesquisa privada só com `YUI_PRIVATE_SEARCH` | **Fora da matriz** (as travas são do `researchAgent`: portão, cota, `scrubQuery`). O equivalente em planos (`plan.web_search`) **está** na matriz. |
| `generate_reply` | ~3643 | `content` | nenhum (é a resposta em texto; não desligável) | n/a | n/a | n/a | todos | n/a |
| `show_bot_menu` | ~3567 | `context` | mostra painel de ajuda | 1 | n/a | sim | todos | Fora (sem efeito) |
| `generate_image` | ~4068 | `prompt`, `negative_prompt`, `width`, `height` | provedor de imagem externo recebe o texto; filtro de conteúdo impróprio; cota por hora (`takeImageQuota`) | 2 | n/a (efêmero) | não | membro | **Passa** (`chat.generate_image`) |
| `check_steam` | ~3747 | `game` | consulta Steam | 1 | n/a | sim | membro | Fora (leitura) |
| `convert_currency` | ~3812 | `amount`, `from`, `to` | **só calcula a cotação** (não move dinheiro) | 1 | n/a | sim | membro | Fora (leitura) |
| `ia_automod` | ~4177 | `reason`, `severity` | o **modelo propõe banir** o autor; padrão `YUI_AUTOMOD_AI_BAN=review` (aviso ao dono com botão); em `auto` o **código bane** (`addBan('user', ...)`) e envia embed ao banido | 3 (altera acesso de terceiros; reversível pelo dono) | sim (`/yui-criador desbanir`) | sim | acionada pelo modelo; respeita whitelist e modo `mcp`/`both` do AutoMod | **Fora** da matriz e do `guardToolCall`. A linha `admin.ban_user` (`AACDD`) só cobre o comando e o painel. **Lacuna de autorização.** |
| `join_voice_call` | ~3585 | nenhum (usa o `member` da interação) | entra no canal de voz de quem pediu | 2 | sim | sim | membro em servidor (não verificado se `joinVoiceCall` checa permissões) | **Fora** |
| `leave_voice_call` | ~3596 | nenhum | sai da call do servidor | 2 | sim | sim | membro em servidor | **Fora** |
| `radio_voice_stt` | n/a | nenhum | chave de funcionalidade (reconhecimento de voz do rádio); `isToolDisabled` a consulta | n/a | n/a | n/a | n/a | n/a (não é chamada pelo modelo: não verificado) |
| `voice_tts` | n/a (`llmHandler.js` ~283) | nenhum | chave de funcionalidade (fala); desligar para o servidor interrompe a fala (`stopSpeechOfSwitchedOffGuild`) | n/a | n/a | n/a | n/a | n/a |
| `get_current_music` | ~3270 e atalho ~4292 | `download` (opcional) | lê a atividade musical do Discord da pessoa; com `download`, baixa e envia | 1 (2 com `download`) | n/a | sim | membro | Fora (o `download` equivale a `media.download`, mas aqui **não** passa pelo guard) |
| `check_game_info` | ~3868 | `game` | consulta (Steam e fontes) | 1 | n/a | sim | membro | Fora |
| `check_pc_compatibility` | ~3942 | `game`, `cpu`, `gpu`, `ram` | compara specs | 1 | n/a | sim | membro | Fora |
| `gta_online` | ~3608 | `tipo` (semanal, diario, noticias) | busca os mesmos dados de `/gta-semanal`, `/gta-diario`, `/gta-noticias` | 1 | n/a | sim | membro | Fora |
| `listar_lembretes` | ~3618 | nenhum | lê os lembretes **da própria pessoa** (dono vê todos os dele) | 1 | n/a | sim | membro (`YUI_REMINDERS_ALL_USERS`) | Fora |
| `criar_lembrete` | ~3631 | `quando`, `texto` | **grava um lembrete** (`routeReminders`); menções somem do texto; avisa por DM no horário | 2 | sim (cancelar) | **não** (duas chamadas criam dois) | membro | Fora da matriz; as travas são as do domínio (escopo por pessoa, `maxPerUser: 20`, `maxItems: 200`) |

### 3.1 Ferramentas do rádio (`radio_*`, só em `radioMode`)

Definidas em `src/music/radioMCPTools.json`; executadas por `handleRadioMCPCall` (`src/music/radioMCPHandler.js`), chamado de `llmHandler.js` ~3215 **sem consultar a matriz** (a linha `radio.play_control`, `AAAAA`, só é usada pela rota `POST /v1/admin/radio/:guildId`). No `radioMode` há ainda um **segundo roteador por regex** (`llmHandler.js` ~4240) que escolhe a ferramenta pela fala (pausa, pula, volta, sai da call, fila, toca).

| Ferramenta | Efeito | Classe | Rev. | Idem. |
|---|---|---|---|---|
| `radio_play_music` | busca e **põe na fila** (e baixa para tocar) | 2 | sim | não |
| `radio_pause_resume` | pausa ou retoma | 2 | sim | parcial |
| `radio_stop_music` | para e limpa a reprodução | 2 | parcial | sim |
| `radio_next_track`, `radio_prev_track`, `radio_skip_to` | navegação | 2 | parcial | não |
| `radio_remove_track` | tira da fila | 2 | parcial | não |
| `radio_toggle_shuffle`, `radio_set_repeat` | modo | 2 | sim | parcial |
| `radio_show_queue` | lê a fila | 1 | n/a | sim |
| `radio_leave_call` | sai da call | 2 | sim | sim |
| `radio_unknown_command` | resposta de erro | n/a | n/a | n/a |

Quem pode: quem está no canal de voz do rádio (a regra está no handler; não verificado em detalhe). **Todas fora do caminho central.**

---

## 4. Ações por **pré-rota** (código decide e executa antes do modelo)

Não são "ferramentas" no registro, mas **executam ações**. `llmHandler.js` ~2742 a ~2960 (Discord) e `src/core/api/preRotas.js` (app e painel; só dono, só memória pessoal, chaves próprias desligadas por padrão). **Nenhuma passa por `policyEngine.gate`.** As travas são as do domínio.

| Ação | Onde | Parâmetros / frases | Efeito colateral | Classe | Rev. | Idem. | Quem / canal | Central? |
|---|---|---|---|---|---|---|---|---|
| Listas: adicionar, mostrar, tirar item, marcar feito, limpar, **apagar lista**, exportar (Porta L) | `handlers/listAssistant.js` (`routeLists`) | texto livre; `userId` numérico | grava `listas/<userId>.json` | 2; **3** para "apagar lista" e "limpar" | parcial | não | qualquer pessoa, **na própria lista** | Não |
| Lembretes: criar, listar, adiar, cancelar, descartar, reenviar, "resumo do dia" (Porta T) | `reminders/assistant.js` (`routeReminders`) | texto livre com horário (`reminders/when.js`) | grava `lembretes.json`; o aviso sai por DM depois | 2 | sim | não | dono completo; demais só os próprios | Não (a **entrega** do aviso passa por `jobGuard`: `reminders.tick`) |
| Memória por conversa: ver, esquecer item, **apagar tudo** (com confirmação na mensagem seguinte) (Porta N) | `handlers/chatIntents.js` | "o que você sabe de mim", "esquece #3", "apaga tudo" | apaga em `memory-*` | 2 (item); **5** ("apagar tudo") | não | sim | a própria pessoa | Não (a matriz tem `memory.forget_item` e `memory.wipe_own`, mas esta rota por conversa **não** as consulta; a rota HTTP `DELETE /v1/memory` consulta) |
| Continuidade (projetos e decisões do dono), com confirmação | `core/continuidade.js` (`YUI_CONTINUIDADE`) | texto | grava na memória pessoal | 2 | sim | não | dono, DM, texto | Não |
| Planos: "monta um plano:" e aprovação automática | `core/planos/pedido.js`, `servico.js` (Porta P) | texto | cria plano; **pode aprovar sozinha** só leitura (`YUI_PLANOS_AUTO`) | 1 (os passos são leitura) | sim (cancelar) | não | dono, DM, mensagem digitada | **Sim** (o serviço impõe a matriz) |
| Live do YouTube: entrar, sair, status, **falar no chat da live** (Porta Y) | `adaptadores/youtube/pedido.js` + `core/live/servico.js` | link da live; frases de falar | entra/sai da live; **posta mensagem no chat público da live** em nome da Yui | 4 (fala no chat) | não (mensagem enviada) | não | dono, DM, digitado | Parcial: o painel usa `admin.live_control` (`routeGuard`); a pré-rota **não**. Falar no chat: **não verificado** se há confirmação (ver `src/adaptadores/youtube/fala.js`) |
| Lista de mods → links do Modrinth (Porta M) | `handlers/modListResolver.js` | 5+ linhas de nomes | consulta externa; monta resposta | 1 | n/a | sim | pedido direto | Não |
| Biblioteca BDS (Porta B) | `handlers/libraryIntent.js` | "procura Matrix na biblioteca" | leitura no BDS | 1 | n/a | sim | dono, DM/privado | Não |
| GTA Online (Porta G) | `handlers/gtaChat.js`, `chatIntents.js` | pedido de resumo | consulta | 1 | n/a | sim | pedido direto | Não |
| Rádio por conversa (Porta R) | `llmHandler.js` ~2872 | "toca X", "pausa", "passa", "desliga" | controla o rádio | 2 | sim | parcial | quem está na call | Não (`radio.play_control` **não** consultada) |
| Resumo do chat | `chatIntents.js` + `takeSummaryQuota` | "resume as últimas N" | lê as últimas mensagens do canal e envia texto ao modelo | 1 (os textos são de terceiros e vão ao modelo) | n/a | sim | com cota | Não |
| Imagem por conversa (Porta I) | `handlers/imageIntent.js` | "gera uma imagem de..." | igual à ferramenta | 2 | n/a | não | política da matriz | Reaproveita o despachante; **no app** passa pelo `gate` via ferramenta `imagem.gerar` |
| Pesquisa explícita (Porta A, C) | `core/ai/searchIntent.js`, `researchAgent.js` | "pesquise X" | palavras saem para o buscador | 1 | n/a | sim | portão da pesquisa privada | Não |
| Interceptador de falso atendimento (`ACTION_TOOLS`) | `llmHandler.js` ~3039 | regex sobre a fala do usuário e a promessa do modelo | **escolhe e dispara** `search_game`, `generate_image` ou download | 1 a 2 | n/a | não | qualquer um | Passa depois pelo mesmo despachante (`guardToolCall`, só para as 4 cobertas) |

---

## 5. Comandos de barra do Discord

Definição: `src/commands/slashCommands.js` (17 builders) e `src/discord/commands/*.js` (12 arquivos). Guarda: `discordGuard.guardInteraction`, chamado **no começo de `src/events/interactionCreate.js`**; só avalia o que está em `SLASH`, `CRIADOR_SUB`, `PREFIX` e `CUSTOM_ID`. Em `observe`, **apenas registra**; só `enforce` bloqueia. As checagens de dono e `ManageGuild` ficam dentro de cada handler (não verificado handler por handler).

| Comando | Efeito | Classe | Rev. | Quem | Mapeado no guard? |
|---|---|---|---|---|---|
| `/yui` (`ask.js`) | conversa com a IA (entra na fila do `llmHandler`) | 1 a 2 (conforme as ferramentas) | n/a | membro; `visibilidade` | Não |
| `/ajuda` | painel de ajuda | 1 | n/a | todos | Não |
| `/buscar_jogo` | busca de repacks (links) | 1 (conteúdo sensível) | n/a | membro | Não |
| `/yui-imagem` | gera imagem (`prompt`, `negative_prompt`, `width`, `height`, `provider`) | 2 | n/a | membro, cota | **Sim** (`chat.generate_image`) |
| `/baixar_video`, `/baixar_musica`, `/baixar_musica_atual` | download e envio | 2 | parcial | membro | **Sim** (`media.download`) |
| `/yui-servidor` | persona, humor, falas espontâneas, canal de updates, menções `@everyone` | 3 | sim | admin do servidor | **Sim** (`admin.guild_configure`) |
| `/yui-ferramentas` | liga/desliga ferramentas **do servidor** | 3 | sim | admin do servidor | **Sim** |
| `/yui-configurar` (`noticias`, `diario`, `semanal`) | define canal de publicações | 3 | sim | admin | **Sim** |
| `/yui-seguir-youtube`, `/yui-seguir-twitch`, `/yui-parar-seguir` | cria ou remove acompanhamento de canais (publicações automáticas) | 3 | sim | admin | **Sim** (`admin.follow_social`) |
| `/yui-listar-seguindo` | lista | 1 | n/a | admin (não verificado) | Não |
| `/yui-config_ia` | provedor, timeout, temperatura, max tokens | 6 (configuração da IA) | sim | dono | **Sim** (`admin.ai_configure`) |
| `/yui-criador banir`, `desbanir` | ban de usuário, servidor ou canal | 3 | sim | dono | **Sim** (`admin.ban_user`) |
| `/yui-criador memorias` (listar, ver, apagar) | inspeciona e **apaga memória de outra pessoa** | **5** (apagar) | não | dono, com botão de confirmação | **Sim** (`memory.admin_inspect`, `memory.admin_wipe_user`) |
| `/yui-criador bot_config`, `painel`, `dashboard` | configuração global do bot | 6 | sim | dono | **Sim** (`admin.bot_config`; `painel` e `dashboard` caem no padrão `admin.guild_configure`: **não verificado** se é o desejado) |
| `/yui-criador modelo`, `bans_lista`, `automod`, `ferramenta` | modelo mostrado, lista, modo do AutoMod, ferramentas | 3 | sim | dono | **Sim** pelo **padrão** `admin.guild_configure` (a ação exata não é específica) |
| `/yui-memoria` (`ver`, `lembrar`, `esquecer`, `apagar-tudo`) | memória **da própria pessoa** | 2; **5** (`apagar-tudo`) | não (apagar) | membro | **Não** (a matriz tem `memory.wipe_own` e `memory.forget_item`, o guard não as liga a este comando) |
| `/yui-status` | estado do bot | 1 | n/a | todos | Não |
| `/chat_resumo` | resume as últimas N mensagens (prompt de terceiros, ferramentas desligadas) | 1 | n/a | membro, cota | Não |
| `/aceitar_tos` | aceita os termos pelo servidor | 3 | sim (revogar) | admin | Não (`tos_decline` sim) |
| `/anime_origem`, `/steam_jogo`, `/converter_moeda` | consultas | 1 | n/a | membro | Não |
| `/entrar-call`, `/sair-call` | voz | 2 | sim | membro | **Não** |
| `/modo-radio` | liga o rádio (painel com botões) | 2 | sim | membro | **Não** |
| `/gta-diario`, `/gta-semanal`, `/gta-noticias` | consulta e publicação do GTA | 1 | n/a | membro | Não |
| Prefixo `+yui` (`prefixRouter.js`): `configurar`, `config`, `musica`, `baixar-musica` | igual aos equivalentes | 3, 2 | sim | admin, membro | **Sim** (`PREFIX`) |
| Botões e menus: `adm_remoteban_`, `banlist_unban_`, `unban_`, `keepban_`, `crtcfg_*`, `cfgpanel_*`, `cfgmodal_*`, `srvcfg_*`, `srvmcp_*`, `compress_video_*`, `memadm_ok_*`, `adm_manageguild_leave_*`, `tos_decline` | gravam, banem, apagam, comprimem | 3 a 5 | varia | dono ou admin | **Sim** (`CUSTOM_ID`) |
| Botões **não** mapeados: botões do rádio, dos planos (aprovar e recusar), de apelação de ban, de escolha de música e jogo, da live dos amigos, de `appeal_ban_user_*` | variam | 2 a 4 | varia | varia | **Não** (a aprovação de plano passa pelo serviço, que impõe a matriz; o resto, **não verificado**) |

---

## 6. API HTTP (painel e app), rotas que **mudam estado**

Guarda: `src/core/security/routeGuard.js` (`ROUTES`, 46 padrões), chamado pelo servidor antes do despacho. Em `observe` só registra; em `enforce`, DENY vira 403 e CRITICAL vira 403 "só no computador da Yui". Todas as rotas `/v1/admin/*` exigem `ctx.role === 'OWNER'` (checagem interna; ver `server.js` ~316). Conferi com um script (uso de `actionForRoute` sobre os padrões de `server.js`): **todas** as rotas de escrita de `/v1/admin/*` encontradas têm ação, inclusive `PUT/DELETE /v1/admin/config/:CHAVE` (`admin.ai_configure`).

| Grupo | Rotas (exemplos) | Ação na matriz (`OWNER_LOCAL`, `OWNER_REMOTE`, `OWNER_DM`) | Efeito | Classe | Rev. |
|---|---|---|---|---|---|
| Memória própria | `POST /v1/memory`, `DELETE /v1/memory/:id`, `DELETE /v1/memory` | `memory.write_own` (AAAAA), `memory.forget_item` (AAAAA), `memory.wipe_own` (SSSSS) | grava ou apaga memória do chamador | 2; **5** (apagar tudo) | não (apagar) |
| Memória de terceiros | `GET /v1/admin/memory/users/:id`, `DELETE ...` | `memory.admin_inspect` (AAADD), `memory.admin_wipe_user` (SSSDD) | inspeciona, apaga de outra pessoa | 5 | não |
| Servidores | `PUT .../channels`, `.../automod`, `.../mcp-tools/*`, `.../tos`, `.../persona`, `.../espontaneo`, `.../mentions` | `admin.guild_configure` (AAAAD) | configura servidor | 3 | sim |
| Redes sociais | `POST/PUT/DELETE .../youtube`, `.../twitch` | `admin.follow_social` (AAASD) | acompanhamento de canais | 3 | sim |
| Bans | `POST /v1/admin/bans`, `DELETE .../bans/:tipo/:id` | `admin.ban_user` (AACDD): **CRITICAL no PC**, negado remoto | ban | 3 | sim |
| Rádio | `POST /v1/admin/radio/:guildId` (`pause`, `resume`, `stop`, `leave`, `skip`, `start`, `play`, `choose`) | `radio.play_control` (AAAAA) | controla o rádio | 2 | sim |
| Lembretes, monitores, resumo matinal | `POST/DELETE /v1/admin/reminders*`, `DELETE .../monitores/:id`, `POST .../morning/send` | `admin.reminders_edit` (AAADD) | cria ou apaga lembrete; **`morning/send` envia o resumo por DM** | 2 (classe 4 para `morning/send`: manda mensagem) | sim (menos o envio) |
| Continuidade | `DELETE /v1/admin/continuidade/:id` | `memory.forget_item` | apaga um projeto ou decisão | 2 | não |
| Planos | `POST /v1/admin/planos/:id/decisao` | `admin.plan_decide` (AADDD) | aprova ou recusa; pesquisa só pela DM | 1 (os passos são leitura) | n/a |
| Live | `POST /v1/admin/live/entrar`, `/sair` | `admin.live_control` (AADDD) | entra e sai da live | 2 | sim |
| Google | `POST /v1/admin/google/autorizar/inicio`, `/retorno` | `admin.google_reauth` (SSDDD, `modifies`) | grava o arquivo da autorização OAuth | 6 (credencial) | parcial |
| Confirmação por DM | `POST /v1/admin/confirmacao/pedir`, `POST /v1/admin/discord/dm` | `admin.discord_dm` (AADDD) | **envia DM ao dono** (limite `DM_LIMIT`) | 4 | não |
| GTA | `POST /v1/admin/gta/republicar` | `admin.gta_republish` (AADDD) | **publica** no canal configurado | 4 | parcial |
| Chaves e IA | `POST/DELETE /v1/admin/ai/*`, `PUT /v1/admin/ai/cloudflare`, `PUT/DELETE /v1/admin/config/:CHAVE` | `admin.ai_configure` (**SCDDD**: PC pede confirmação; remoto CRITICAL, negado) | chaves, provedores, `baseUrl`, cofre de configuração | 6 | sim (trocar de volta) |
| Gateway | `POST /v1/admin/gateway/reset` | `admin.gateway_reset` (AADDD) | zera estado do gateway | 2 | sim |
| Rota privada de IA | `POST /v1/admin/ia/rota-privada/verificar` (`confirm: true`) | `admin.ia_rota_privada` (SSDDD) | uma sonda **paga** sem conteúdo | 3 | n/a |
| Reinício | `POST /v1/admin/restart` (`confirm: true`) | `admin.restart` (SSDDD) | **reinicia o processo** | **7** | n/a |
| BDS | `PUT /v1/admin/bds/upload`, `POST .../mkdir`, `.../rename`, `.../delete`, `.../restore`, `.../purge`, `GET`, `POST .../link` | `bds.write` (SSDDD), `bds.delete` (SSDDD), `bds.purge` (SCDDD), `bds.read` | envia, move, apaga (lixeira) e **apaga de vez** arquivos do servidor de arquivos | 3; **5** (`purge`) | sim (lixeira); não (`purge`) |
| Chat do app | `POST /v1/chat`, `POST /v1/agent`, `POST /v1/agent/confirm` | **não estão em `ROUTES`**: a decisão é feita **dentro** do `runAgent` (`gate`) e do `preRota` | conversa e ferramentas do Agent | 1 a 6 | varia |
| Autenticação | `POST /v1/auth/discord/request`, `/verify`, `/login`, `/logout` | fora da matriz (proteção própria: limite por origem, 20 tokens inválidos travam a origem, `evidência A17`) | cria e encerra sessão | n/a | n/a |

---

## 7. Tarefas automáticas (jobs)

`src/core/security/jobGuard.js` (`JOBS`), ligadas por `guardedJob` em `src/scheduler/scheduler.js` (7 chamadas `cron`) e por chamadas diretas a `jobAllowed` no cérebro (`src/cerebro.js`). Origem `LOCAL_PC`, papel dono. Em `observe` registra no máximo 1 vez por hora por tarefa; em `enforce` só roda com decisão AUTO.

| Job | Ação | Efeito | Classe | Rev. | Idem. |
|---|---|---|---|---|---|
| `scheduler.newswire`, `scheduler.daily`, `scheduler.weekly_newswire`, `scheduler.weekly`, `scheduler.youtube`, `scheduler.twitch` | `job.publish` (A só no PC) | **publica** no Discord (notícias, diário, semanal, vídeos e lives de canais seguidos) | 4 | não | **não** (duplica se reiniciar no horário; a deduplicação é do `publisher.js`: não verificado) |
| `scheduler.memory_purge` | `job.data_cleanup` | apaga memória expirada (retenção) | 3 | não | sim |
| `reminders.tick`, `reminders.morning`, `reminders.health`, `alerts.send`, `monitores.tick`, `eventos.tick` | `job.notify` | envia DM ao dono (lembrete, resumo matinal, alerta de saúde, monitor de busca, evento) | 4 | não | parcial (o lembrete marca como enviado) |
| `cleanup.context`, `cleanup.radio_temp` | `job.cleanup_files` | apaga arquivos temporários | 3 | não | sim |
| `maintenance.ytdlp_update`, `maintenance.data_refresh`, `maintenance.binaries_download`, `maintenance.gtacars_update` | `job.maintenance` (`modifies`) | **baixa binários e atualiza dados em `src/data`** | **6/7** (altera código e dados da produção) | parcial | sim |
| `planos.tick` (`iniciarPlanos`, 30 s) | n/a (cada passo reavalia a política) | executa passos aprovados e expira planos | 1 | n/a | sim (por estado) |

Tarefas **sem** linha em `JOBS` rodam como antes (`jobAllowed` devolve `true`): `src/cerebro/lembretes.js` (entrega por DM), `src/core/avisos/fila.js` (fila de avisos), `src/core/auditRetencao.js` (retenção da auditoria), `iniciarPodaDoHistorico` (poda do histórico), supervisor (reinícios). **Não verificado** se estes passam por `jobAllowed` além dos nomes acima.

---

## 8. Outros executores

| Executor | Onde | Efeito | Classe | Central? |
|---|---|---|---|---|
| **Live dos amigos** (autorizar, listar, revogar, apagar meus dados, botões) | `src/core/liveAmigos/*`, `src/cerebro/liveAmigos.js` | cria **vínculo persistente** entre canal do YouTube e pessoa do Discord; DMs de consentimento; limpeza | 3 a 4; apagar dados: **5** | **Sim**, em duas camadas: `camada.js` obrigatória no serviço **e** matriz (`live_amigos.listar` AAADD, `autorizar` SSSDD, `revogar` SSSDD, `apagar_meus_dados` SSSSS) |
| **YouTube (live): falar no chat** | `src/adaptadores/youtube/fala.js`, `adaptador.js` | posta mensagem no chat da live, com cota da API (`cota.js`) | 4 | Não verificado (a matriz não tem linha para "falar na live") |
| **Google** | `src/integrations/google/*` | **só leitura**: Agenda e Tarefas (`listarEventos`, `listarTarefas`, aniversários); Gmail **travado** em `gmail.js` por dois portões (`portaoDoRecurso`) | 1 (Gmail: bloqueado) | Leitura via planos: **sim**. Leitura por pré-rota do chat do app (`lerGoogle` em `conversa.js`): travas do recurso (chave, rota privada), **sem** `gate` |
| **Interpretador** (Fase B e C) | `src/core/inteligencia/*`, `conversa.js` ~691 | `observar`: só grava `logs/interpretacao.jsonl`; `ativo`: **executa leituras** (agenda, tarefas, lembretes, listas, memória, clima) | 1 | Não (usa as travas das pré-rotas) |
| **Dev e código** (`dev:*`) | `src/core/dev/actions.js`, `workspace-fs.js`, `terminal.js`, `policy.js`, `tarefas.js` | ler/escrever arquivo, aplicar diff, rodar terminal em worktree | 6 | A aba "Código" saiu em 27/11 (comentário em `permissionMatrix.js`). Aliases e linhas `dev.*` (`CDDDD`) **mantidos**. `tarefas.js`: executor **não implementado** (`EXECUTOR_NAO_IMPLEMENTADO`) e `YUI_DEV_TAREFAS` desligado (não verificado o nome exato da chave). |
| **Voz e TTS** | `src/handlers/voiceHandler.js`, `src/services/tts/*`, `sttService.js` | entra na call, **fala** (síntese), transcreve | 2 (fala é efeito público na call) | Parcial: política de audiência (`audienciaVoz.js`, `YUI_VOZ_UNIFICADA`) e `voiceToolBlocked`; sem linha na matriz |
| **Rádio** | `src/music/*` | fila, download temporário, reprodução | 2 | Só a rota HTTP do painel passa (`radio.play_control`) |
| **Downloads** | `deezerMusicService.js`, `youtubeAudioHandler.js`, `spotifyDownloadHandler.js` (spotdl), `gameHandler.js` (torrent/magnet: **só links**, não baixa) | arquivos temporários; upload ao Discord | 2 | Só os 4 caminhos do guard (`media.download`) |
| **Moderação** (AutoMod por gatilho, NSFW, ban automático) | `llmHandler.js` ~2575, `handlers/banHandler.js`, `tosHandler.js` | **bane** usuários, servidores e canais por palavra proibida; alerta o dono | 3 | **Não** |
| **Publicador** | `src/discord/publisher.js` | monta e envia embeds e mensagens aos canais configurados | 4 | Via `job.publish` |
| **Scripts do operador** (`scripts/*.ps1`, `*.mjs`) | `atualizar-yui.ps1`, `yui-aprovar.mjs`, `neon-*.ps1`, `backup-*.mjs`, `restore-memory.mjs`, `banco-nativo.mjs`... | deploy, aprovação local, backup, restauração, migração de banco | 6 e 7 | Fora do runtime; são ações **do operador** (o deploy é o `YuiAtualizar`; push em `main` = deploy, memória do projeto) |

---

## 9. Lista das que executam **fora do fluxo central**

Fluxo central = `policyEngine` (matriz) por `runAgent`, `routeGuard`, `discordGuard`, `jobGuard` ou serviço de planos.

**9.1 Fora por completo (nenhum registro de política):**

1. `ia_automod` (ban pelo modelo; com `YUI_AUTOMOD_AI_BAN=auto` executa sozinho).
2. AutoMod por gatilho de palavra (`checkAutoBan`): ban de usuário, servidor e canal.
3. `join_voice_call`, `leave_voice_call`, `/entrar-call`, `/sair-call`.
4. `radio_*` (11 ferramentas) por IA, pelo `radioMode` e pelo roteador por regex; botões do rádio e `/modo-radio`.
5. `criar_lembrete`, `listar_lembretes` e a **Porta T** completa.
6. Pré-rotas **L, N, M, B, G, R, I** e o interceptador `ACTION_TOOLS`; "apagar tudo" da memória por conversa.
7. `search_game` (links de torrent), `get_current_music` com `download`, `gta_online`, `check_steam`, `convert_currency`, `check_game_info`, `check_pc_compatibility`, `show_bot_menu` (leituras; sem risco de efeito, mas sem registro).
8. `search_web` no chat (as travas são da pesquisa, não da matriz).
9. `/yui-memoria` (incluindo `apagar-tudo`), `/chat_resumo`, `/aceitar_tos`, `/yui`.
10. Ferramentas `bds.*` do Agent (nome fora de `ACTION_ALIASES`) e o ramo de skills do Agent.
11. Entrega de lembretes e avisos (`cerebro/lembretes.js`, `core/avisos/fila.js`), poda do histórico e retenção da auditoria (sem nome em `JOBS`; não verificado).
12. Ponte MCP (`registerMcpTools`): sem chamador hoje.

**9.2 Passam pela matriz, mas só em `observe`** (não bloqueiam em produção): todas as rotas de `routeGuard`, as interações de `discordGuard`, as 4 ferramentas de mídia, e os jobs.

**9.3 Passam e **impõem** hoje:** planos (sempre), Agent (`checkToolAccess` com papel, privado e somente leitura; tickets só em `enforce`), live dos amigos (`camada.js`).

---

## 10. Lacunas de autorização

| # | Gravidade | Lacuna | Onde | Sugestão (sem mudar código agora) |
|---|---|---|---|---|
| 1 | **Alta** | Motor em `observe`: **nenhuma** das rotas, interações e jobs bloqueia. Só planos e o Agent impõem. | `YUI_POLICY_MODE` padrão | Ligar `enforce` **por classe** (doc 03 regra 6), começando pelas rotas e pelos jobs que já têm evidência (`docs/relatorios/EVIDENCIA_ENFORCE.md`, 39 de 39) |
| 2 | **Alta** | Ban pela IA em modo `auto` e AutoMod por palavra mudam o acesso de terceiros fora da matriz e sem o dono | `llmHandler.js` ~2575, ~4177 | Linha própria (ex.: `moderation.auto_ban`, classe 3) e confirmação do dono como padrão; manter `review` |
| 3 | **Alta** | `guardToolCall` cobre 4 de 21 ferramentas; **qualquer ferramenta nova do `mcp_tools.json` nasce sem política** (o oposto do "ferramenta sem classe é recusada" do doc 03 regra 2) | `discordGuard.js` `LLM_TOOLS` | Registro único com default-deny: ferramenta sem entrada no registro não executa |
| 4 | **Alta** | Interceptador `ACTION_TOOLS` e `writtenToolCallToJson` **escolhem e disparam** ferramentas a partir de texto livre (do usuário e do modelo) | `llmHandler.js` ~3039, ~1190 | Mover para `Core.interpret` com `origin.trusted`; execução só via `Runtime.execute` com `Authorization` |
| 5 | **Média** | `memory.wipe_own` ("apagar tudo") por **conversa** e por `/yui-memoria` não passa pela matriz (a rota HTTP passa). A confirmação é a da mensagem seguinte, sem `paramsHash` nem TTL formal | `chatIntents.js`, `commands/memoria.js` | Ligar à ação `memory.wipe_own` e ao `approvalManager` |
| 6 | **Média** | `radio.play_control`, `media.download` e `admin.*` só consultados por **parte** dos caminhos que fazem a mesma coisa (ex.: `get_current_music` com `download` não passa pelo guard; os botões do rádio não passam) | B.3 e §5 | Uma ação por **capacidade**, não por entrada: todos os caminhos chamam a mesma `Security.evaluate` |
| 7 | **Média** | Autorização (`approvalManager`) em RAM, chave por processo, TTL 2 min e 1 min (o doc 03 pede 10 min); não vale entre cérebro e bot após reinício | `approvalManager.js` | Persistir tickets (com HMAC de chave guardada em `secrets/`) ou registrar a decisão de manter só em RAM |
| 8 | **Média** | Pré-rotas **duplicadas** (Discord × app) com condições de entrada diferentes; alterar uma não altera a outra | `llmHandler.js` × `preRotas.js` | Uma só implementação no Core |
| 9 | **Média** | `ia_automod` e `radio_*` aceitam argumentos do modelo sem esquema (`toolData.args.x` direto); só o Agent usa `validateArgs` | `llmHandler.js`, `radioMCPHandler.js` | `paramsSchema` no registro, validado em `Runtime.execute` |
| 10 | **Média** | Falar no chat da live do YouTube (classe 4) e a pré-rota da live **sem** linha na matriz (só a rota do painel tem `admin.live_control`) | `adaptadores/youtube/*` | Linha `live.speak` (classe 4); confirmação do texto final (doc 03, classe 4: "mostrando o texto final") |
| 11 | **Média** | Idempotência só no canal local; nenhuma ferramenta repete com segurança (`criar_lembrete` duplica; downloads repetem) | todas | `idempotencyKey` no contrato `Runtime.execute` |
| 12 | **Média** | Auditoria encadeada por SHA-256, sem HMAC (item 12 do checklist) | `audit.js:21` | HMAC com chave fora do arquivo |
| 13 | **Baixa** | `skills.use` na matriz sem uso no ramo de skills do Agent | `agent.js` 155 | Chamar `gate` ali (leitura, classe 1) |
| 14 | **Baixa** | `/yui-criador painel` e `dashboard` mapeados pelo **padrão** `admin.guild_configure` (não por ação própria) | `discordGuard.js` | Ação própria se for sensível |
| 15 | **Baixa** | Botões não mapeados no `CUSTOM_ID` (não verificado quais gravam estado) | `interactionCreate.js` | Varredura dos `customId` |
| 16 | **Baixa** | `registerMcpTools` sem chamador (código morto que, se ligado, **nasce sem matriz**) | `tools.js` 397 | Remover ou registrar na matriz antes de usar |

---

## 11. Entrada para o registro único (B2.3)

Para cada item acima o registro precisará de: `id`, `version`, `riskClass` (coluna "Classe"), `scope.ownerOnly` (coluna "Quem"), `operation`, `paramsSchema` (coluna "Parâmetros"), `reversibility` e `idempotent` (colunas "Rev." e "Idem."), `allowedChannels` (coluna "Canais"), `requiredPermissions`/`confirmationPolicy` (a matriz de `permissionMatrix.js`), `timeoutMs` (já existe no Agent e nos planos), `rateLimit` (cotas de imagem, resumo, pesquisa e fila), `enabled` (liga/desliga por servidor de `server_tools.json`), `dataClassification` e `auditLevel`.

**Contagem desta auditoria:** 11 ferramentas do Agent (incluindo `bds.*` e `imagem.gerar`) e 1 ponte MCP sem uso; 10 ferramentas de planos; 21 entradas em `mcp_tools.json`; 11 ferramentas `radio_*`; 13 pré-rotas e interceptadores; ~30 comandos de barra e subcomandos; 46 padrões de rota HTTP que mudam estado; 19 jobs nomeados em `JOBS`. Os totais da matriz de políticas são **53 ações** (`permissionMatrix.js`).

**Não verificado neste inventário:** o comportamento interno de `joinVoiceCall`/`leaveVoiceCall`/`handleRadioMCPCall` quanto a permissões do membro; os handlers de botões fora do `CUSTOM_ID`; a deduplicação de publicações em `publisher.js`; o arquivo `src/events/interactionCreate.js` por inteiro; a chave de ativação das tarefas de desenvolvimento; a reversibilidade dos comandos cadastrados em `YUI_COMMANDS` (depende do `.env` do dono).
