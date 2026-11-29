# B2.1. Auditoria do llmHandler e contratos da Fase B2

**Versão:** 0.1, rascunho para a Liz. **Data:** 28/11/2026. **Base de código:** branch `integra-2` (commit `47ea2e7`). **Tipo:** documentação e leitura; nenhum arquivo de `src/` foi alterado.
**Fontes lidas:** rodada 2 e rodada 3 da Liz (estrutura e contratos, parecer final), `docs/inteligencia/01..08`, e o código citado em cada linha abaixo.

> **Ressalva 1.** `docs/arquitetura/Yui_Diagnostico_Tecnico_Atual.md` **não existe** neste branch (`git ls-files` não o lista). Os números de hardware vêm do doc 02 §1 (ASUS X450LD, 3,89 GB de RAM, HDD). O que depende dele está marcado "não verificado".
> **Ressalva 2.** Os números de linha são aproximados (`~`) e valem para `src/handlers/llmHandler.js` com 4.814 linhas, neste commit. O arquivo mudou várias vezes; reconfira com `grep` antes de editar.
> **Ressalva 3.** O motor de políticas está em **modo `observe`** em produção (`YUI_POLICY_MODE` padrão `observe`, `docs/historico/PLANO_ATIVACAO_ENFORCE.md` linha 3). Quase tudo que está na tabela de segurança abaixo **só registra** hoje; não bloqueia.

---

## A. Mapa de módulos, processos e dependências

### A.1 Processos

| Processo | Entrada | Papel | Observações |
|---|---|---|---|
| **Supervisor** | `src/supervisor.js` (lógica em `src/operacao/supervisor.js`, filho em `src/operacao/filho.js`) | sobe, vigia e religa os outros; trava `logs/supervisor.owner`; para o bot primeiro e o cérebro depois | Leve de propósito: não carrega Discord, IA nem bancos. Só encerra processos que ele abriu. Modo "único" (`node src/index.js`) ou modo "dois" (`YUI_CEREBRO_EXTERNO=true`). |
| **Cérebro** | `src/cerebro.js` | persona, memória (dono dos bancos `memory-*`), motor de políticas, Agent, IA (AI Manager e gateway), Yui API (porta 3939), lembretes, planos, live, canal local (porta 3941) | Não pode importar Discord (teste `tests/test-core-import-graph.js`). Métodos do canal: `src/cerebro/metodos.js`, `conversa.js` (`chat.turn`, `chat.commit`), `pesquisa.js`, `planos.js`, `liveAmigos.js`, `comentario.js`. |
| **Bot** | `src/index.js` | cliente Discord, voz/TTS, rádio, downloads, agendador de publicações, o `llmHandler` | Com cérebro externo, pede memória, pesquisa e lembretes pelo canal local (`src/core/channel/*`). Ainda executa as ferramentas que precisam do Discord. |
| **Painel web** | estático em `apps/yui-app/painel-web` (export do app Expo), servido pela Yui API; app Android em `apps/yui-app` | cliente da API; não tem processo próprio | Doc 02 §3 lista "YuiWebApp" como processo; neste código o painel é servido pela API (verificado pela existência da pasta e pela porta 3939 em `src/core/api/server.js:874`; o serviço dos arquivos estáticos **não foi verificado linha a linha**). |

### A.2 Camadas da Fase B2 e onde elas vivem hoje

| Camada (Liz) | Onde vive hoje | Situação |
|---|---|---|
| **Core** (interpretar, contexto, resposta) | `src/cerebro/conversa.js` (1.159 linhas; `chat.turn`), `src/core/inteligencia/{interpretador,observador,leitura,metricas,periodo,relatorio}.js` (Fases B e C), `src/core/ai/promptConversa.js`, `persona.js`, `limpezaResposta.js`, `searchIntent.js`, `researchAgent.js` | Há **três** lugares que decidem intenção por código: `llmHandler.js` (Discord), `src/core/api/preRotas.js` (app e painel) e `conversa.js` (cérebro, com o interpretador em `observar` e a leitura em `ativo`). |
| **Intelligence** (AI Manager) | `src/core/ai/manager.js` (733 linhas), `perfis.js`, `rotaPerfil.js`, `decisaoOmniRoute.js`, `disjuntor.js`, `localPrivada.js`, `src/cerebro/seletorPerfil.js`, `src/gateway/*` (gateway próprio) | Existe e é o mais maduro. Falta o contrato `resolve`. Detalhes em C.7. |
| **Security** | `src/core/permissions.js`, `src/core/security/{permissionMatrix,policyEngine,approvalManager,routeGuard,discordGuard,jobGuard,localChannel}.js`, `src/core/audit.js` | Existe em `observe`. Cobre **rotas HTTP**, **interações do Discord**, **jobs** e **o Agent**. Não cobre as ferramentas do `mcp_tools.json` (só 4 de 21) nem as pré-rotas. |
| **Scheduler** | `src/scheduler/scheduler.js` (cron do bot, protegido por `jobGuard`), `src/reminders/{store,runner,service,morning}.js`, `src/cerebro/lembretes.js`, `src/core/avisos/fila.js`, `src/core/planos/servico.js` (`iniciarPlanos`, tique de 30 s), `src/cerebro/monitores/`, `src/cerebro/eventos.js` | Disperso. Não há `taskId`, `dueAt` unificado nem reavaliação da política na hora de executar (os planos fazem; os lembretes não). |
| **Runtime** (execução de ferramentas) | `src/core/agent/tools.js` e `agent.js` (Agent do app), `src/core/planos/ferramentas.js` (lista fechada de leitura), `src/handlers/llmHandler.js` (despacho das ferramentas do Discord, ~3.200 a ~4.200), `src/music/radioMCPHandler.js` | **Quatro** executores diferentes, cada um com o seu jeito de validar parâmetros. |
| **Memory** | `src/core/memory/{store,facade,schemas,backup,adminWipe}.js`, `src/core/context/contextStore.js`, `src/core/historico.js`, `src/core/continuidade.js`, `src/database/db.js` | Existe. Falta a abstração `MemoryStore` (hoje `db.js` já escolhe entre `sql.js` e `node:sqlite` por banco, `YUI_DB_NATIVE`, mas a API é a do `store.js`, não a do contrato). |

### A.3 Dependências entre camadas (como está, não como deveria)

```
Discord ──> src/events/messageCreate.js ──> src/handlers/llmHandler.js ──┬─> core/discordAdapter (contexto + memória)
                                                                         ├─> core/ai/* (prompts, pesquisa, limpeza, perfis)   [importa direto]
                                                                         ├─> core/security/discordGuard (só 4 ferramentas)    [importa direto]
                                                                         ├─> handlers/* (listas, mods, biblioteca, GTA, imagem, steam...)
                                                                         ├─> reminders/assistant, planos, youtube (Portas P, Y, T)
                                                                         ├─> music/radioMCPHandler, voiceHandler, services/tts
                                                                         └─> gateway/* (cadeia de provedores própria: tryGemini, tryGroq, ...)
        (cérebro externo) llmHandler ──canal local──> src/cerebro/conversa.js (chat.turn) ──> core/ai/manager ──> OmniRoute / gateway
App/painel ──HTTPS──> src/core/api/server.js ──┬─> routeGuard (rotas que mudam estado)
                                               ├─> core/api/preRotas.js (pré-rotas do chat do app)
                                               └─> core/agent/agent.js (runAgent) ──> policyEngine.gate + approvalManager ──> tools.js
Jobs (cron) ──> scheduler.js ──> jobGuard ──> publisher / reminders / limpeza / manutenção
Planos ──> planos/servico.js ──> planos/ferramentas.js (lista fechada, só leitura; matriz imposta mesmo em observe, servico.js ~81)
```

Observações que contradizem a regra fundamental da Liz ("nenhuma interface executa ferramenta direto"):

1. O **`llmHandler` executa ferramentas por conta própria** (download, voz, lembrete, imagem, ban) e só passa pelo `guardToolCall` para 4 delas.
2. As **pré-rotas** (Portas P, Y, L, T, M, B, N, G, R, I, A) executam ações (criar lembrete, gravar lista, apagar memória, entrar na live) **antes** de qualquer ferramenta ou política.
3. Existem **duas** implementações paralelas de pré-rotas: `llmHandler.js` (Discord, ~2.742 a ~2.960) e `core/api/preRotas.js` (app). Elas chamam as mesmas funções de domínio (`routeLists`, `routeReminders`, `rotearContinuidade`), mas com condições de entrada diferentes.
4. **Dois** interpretadores de intenção por regex coexistem com o interpretador por IA (`core/inteligencia/interpretador.js`, 13 intenções: `INTENCOES` em `interpretador.js:10`).

---

## B. O que o `llmHandler.js` decide hoje

Estrutura do arquivo (4.814 linhas): 1 a 153 imports; 154 a 460 ferramentas, prompts e fatos de canal; 458 a 610 persistência de configuração; 611 a 870 contexto e histórico; 929 a 1070 moderação; 1087 a 1190 pesquisa; 1190 a 1860 cadeia de provedores de IA; 1961 a 2268 `generateResponse`; 2269 a 2437 voz e fatos do turno; **2467 a 4581 `processQueueItem` (2.100 linhas, uma única função)**; 4599 a 4720 limites da fila; o resto são exportações e ajustes.

Legenda da camada-alvo: **Core** = interpretar e responder; **Sec** = Security; **Run** = Runtime; **Sch** = Scheduler; **Mem** = Memory; **AI** = AI Manager; **Ad** = adaptador do Discord (pode ficar).

### B.1 Entrada, fila e moderação

| Linhas (~) | Decisão hoje | Camada-alvo | Observação |
|---|---|---|---|
| 2438 a 2466, 4599 a 4720 | Fila **serial** de pedidos de IA; teto global `YUI_QUEUE_MAX` (30) e por pessoa `YUI_QUEUE_MAX_PER_USER` (2); voz e rádio ficam de fora; aviso de recusa a cada 30 s | Ad (enfileiramento) + Sec (limite por principal) | O limite por pessoa é política de abuso; deveria ser do Security (`rateLimit`). |
| 2467 a 2480 | Define o que é "item de voz", "voz falada", "anexo de terceiros" e se as ferramentas ficam ofertadas | Core (origem) | Vira `origin.type` e `origin.trusted` do `RequestContext`. |
| 2575 a 2615 | **AutoMod por gatilho** (`checkAutoBan`): palavra proibida pode **banir** usuário, servidor ou canal sozinho; em voz só alerta o dono | Sec | Executa `addBan` direto. Fora da matriz (a linha `admin.ban_user` só cobre o comando do dono). |
| 2616 a 2650 | Usuário/servidor/canal banido recebe embed de ban com botão de apelação e a conversa **para** | Sec | |
| 929 a 1070 | **NSFW/moderação da resposta**, alertas ao dono, gravação em `historico.txt`; para o turno privado de voz não grava | Sec + Mem | `checkAndReportNSFW`, `moderateVoiceExchange`, `savePromptToHistoryOnDisk`. |
| 2653 a 2660 | Contexto do Core: `contextFromDiscord` (papel, escopo, canal) | Core (`RequestContext`) | Já usa `buildContext` de `permissions.js`; é a melhor base do contrato. |

### B.2 Pré-rotas por código ("Portas")

Todas só valem com `directToYui` (menção, nome, resposta, DM ou comando), em texto, fora de voz e rádio, e sem prompt de terceiros. Executam **antes** do modelo.

| Linhas (~) | Porta | O que decide e executa | Quem pode | Camada-alvo |
|---|---|---|---|---|
| 2685 a 2725 | **A** (pesquisa explícita) | `preRouteDecision` decide pesquisar sem chamar o modelo (`YUI_RESEARCH_PRE_ROUTE`) | qualquer um com a pesquisa liberada; privada só pelo portão do `YUI_PRIVATE_SEARCH` | Core (interpretar) + Run (`pesquisa.web`) |
| 2724 a 2740 | **Continuidade** (`YUI_CONTINUIDADE`) | projetos e decisões do dono; grava na memória **com confirmação**; descarta proposta pendente | dono, DM, texto | Core + Mem |
| 2742 a 2757 | **P** (planos, `YUI_PLANOS`) | "monta um plano:" cria plano; **aprovação automática** (`YUI_PLANOS_AUTO`) quando é mensagem digitada pelo dono | dono, DM | Core + Sec (aprovação) |
| 2758 a 2774 | **Y** (live do YouTube) | "entra na live", "sai da live", "como está a live" | dono, DM, digitado | Core + Run |
| 2775 a 2782 | **L** (listas) | `routeLists`: adicionar, mostrar, tirar, limpar, apagar listas | qualquer pessoa, **na própria lista** | Core + Run |
| 2783 a 2798 | **T** (lembretes) | `routeReminders`: criar, listar, adiar, cancelar, "resumo do dia"; antes checa se `listar_lembretes`/`criar_lembrete` estão desligados no servidor | dono completo; os outros só os próprios (`YUI_REMINDERS_ALL_USERS`) | Core + Run + Sch |
| 2799 a 2816 | **M** (lista de mods) | procura cada nome no Modrinth e monta a lista | pedido direto | Run |
| 2817 a 2854 | **B** (biblioteca BDS) | `routeLibrary`, só leitura | dono, DM/canal privado (`YUI_BDS_PRE_ROUTE`) | Core + Run |
| 2855 a 2870 | **G** (GTA Online) | `detectGtaIntent` + `composeGtaAnswer`; respeita `gta_online` desligada | pedido direto | Core + Run |
| 2872 a 2900 | **R** (rádio por conversa) | "toca lofi", "pausa", "passa"; só quem está na call do rádio | membro da call | Core + Run (`radio.play_control`) |
| 2870 a 2915 | **N** (memória por conversa) | `detectMemoryIntent`/`runMemoryIntent`: "o que sabe de mim", "esquece #3", "apaga tudo" (com confirmação) | a própria pessoa | Core + Mem (`memory.*`) |
| 2886 a 2915 | **Resumo do chat** | `detectSummaryRequest` + `takeSummaryQuota`: lê as últimas N mensagens e resume | quem pediu, com cota | Core + Run |
| 2916 a 2960 | **I** (imagem) | `detectImageRequest` decide gerar imagem; passa pelo mesmo despachante da ferramenta (filtro, cota por hora, ferramenta desligada, voz) | quem a política permitir | Core + Run |

> Nenhuma Porta passa por `policyEngine.gate`. As leituras e escritas dessas portas têm as travas **do próprio domínio** (dono, escopo por pessoa, chave de ambiente), mas nada é auditado como `policy.evaluate`. Só as Portas P (planos) e o `YUI_PLANOS` impõem a matriz (em `core/planos/servico.js` ~81, mesmo em `observe`).

### B.3 Ferramentas: oferta, despacho e permissões

| Linhas (~) | Decisão hoje | Camada-alvo |
|---|---|---|
| 174 a 350 | Carrega `src/data/mcp_tools.json` (21 ferramentas) e `server_tools.json` (liga/desliga **por servidor**), `isToolDisabled`, `buildToolsPayload`, `buildToolsDefinition`, `stopSpeechOfSwitchedOffGuild` | Run (registro) + Sec (`enabled` por escopo) |
| 3000 a 3040 | Interpretação do JSON do modelo: `extractFirstJsonObject`, apelidos (`name`/`action`/`arguments`), `normalizeToolCall`, `canonicalToolName` (qualquer nome parecido com busca vira `search_web`) | Core (parser) |
| 3039 a 3095 | **Interceptador de "falso atendimento"** (`ACTION_TOOLS`, `[FALLBACK DET.]`): se o modelo só **promete** ("vou baixar") sem JSON, o **código escolhe a ferramenta por regex** (`search_game`, `generate_image`, downloads) e monta os argumentos | Core. **Risco alto**: é o código disparando ferramenta a partir de texto do modelo e do usuário, sem passar por Security. |
| 3096 a 3110 | `ANTI-LOOP`: mensagem casual curta cancela ferramenta pedida pelo modelo | Core |
| 3122 a 3127 | `guardToolCall` (matriz) **só para** `download_audio`, `download_video`, `search_and_download_music`, `generate_image` (`discordGuard.js` `LLM_TOOLS`) | Sec |
| 3149 a 3160 | Voz: `voiceToolBlocked` (`YUI_VOICE_TOOLS`) e `voiceToolBlockedPorAudiencia` (voz unificada): ferramenta de voz **nunca executa**; a resposta vira texto fixo | Sec (`allowedChannels`) |
| 3162 a 3170 | `options.disableTools`: JSON de ferramenta vira texto morto (`/chat_resumo`, anexo de terceiros, busca na web) | Sec (`origin.trusted=false`) |
| 3199 a 3213 | Ferramenta **desligada no servidor** aborta a execução | Sec (`enabled`) |
| 3215 a 3230 | `radioMode`: `radio_*` vai para `handleRadioMCPCall` (11 ferramentas) sem passar pela matriz (`radio.play_control` existe na matriz mas não é consultada aqui) | Run + Sec |
| 3231 a 3270 | `download_audio` | Run |
| 3270 a 3346 | `get_current_music` (música da atividade do Discord) + `download` opcional | Run |
| 3347 a 3390 | `search_and_download_music` (Deezer HQ, plano B no YouTube) | Run |
| 3391 a 3445 | `download_video` (compressão, limite de upload do servidor) | Run |
| 3446 a 3566 | `search_game` (busca de torrent/magnet; escolha por menu) | Run (e decisão de política: conteúdo) |
| 3567 a 3584 | `show_bot_menu`/`get_help` | Run |
| 3585 a 3607 | `join_voice_call`, `leave_voice_call` (executa `joinVoiceCall`/`leaveVoiceCall` com o `member` do Discord) | Run (adaptador Discord) |
| 3608 a 3617 | `gta_online` | Run |
| 3618 a 3642 | `listar_lembretes`, `criar_lembrete` (híbridas: o modelo escolhe, o código executa) | Run + Sch |
| 3673 a 3745 | `search_web` com o **agente de pesquisa** (`runResearchFor`): portão da pesquisa privada, consulta literal, cota por usuário, síntese | Run + Core |
| 3747 a 4066 | `check_steam`, `convert_currency`, `check_game_info`, `check_pc_compatibility` (consultas externas, só leitura) | Run |
| 4068 a 4175 | `generate_image` (cota `takeImageQuota`, filtro de conteúdo, provedores de imagem) | Run |
| 4177 a 4215 | `ia_automod`: o **modelo propõe ban**; padrão `review` (dono decide pelo botão); com `YUI_AUTOMOD_AI_BAN=auto` o **código bane** (`addBan`) | Sec. Em `auto`, é a única ferramenta que muda acesso de terceiros sem confirmação humana. |
| 4228 a 4290 | Texto que parece JSON de ferramenta, `[Tool Use:]` e vazamento viram erro fixo; no `radioMode` há um **segundo** roteador por regex (`fallbackTool`) que escolhe `radio_*` pela fala | Core |
| 4292 a 4380 | Atalho determinístico da música do status (`get_current_music`), com as mesmas travas | Run |

### B.4 Pesquisa, prompt e IA

| Linhas (~) | Decisão hoje | Camada-alvo |
|---|---|---|
| 1087 a 1160 | `runResearchFor`: monta o agente de pesquisa com cota por usuário (`createUserGuard`) e portão da pesquisa privada | Run (`pesquisa.web`) |
| 4381 a 4440 | **Porta C**: resposta que só **promete** pesquisar vira pesquisa de verdade; pede a resposta final ao modelo sem ferramentas | Core |
| 4440 a 4500 | **Porta D** (guarda final): promessa sem ação vira pedido de desculpas (`YUI_RESEARCH_GUARD`) | Core (Response Generator) |
| 4508 | `corrigirAfirmacaoSemAcao`: "mandei", "agendei" sem ferramenta no turno vira correção honesta | Core (Response Generator) |
| 1961 a 2010 | `generateResponse`: fecha a oferta de ferramentas em voz; se há turno remoto, **delega ao cérebro** (`generateThroughCerebro`, 1859); senão monta a cadeia local | Core / AI |
| 2010 a 2065 | Monta o **prompt de sistema** (`buildConversationSystemPrompt`, persona, humor do canal, rádio tocando, memória só no prompt "com memória") | Core |
| 2020 a 2060 | **Escolhe os provedores**: `providersAllowed` tira os anônimos (Pollinations, Horde, HF sem token) em conversa sensível ou com anexo; `localPrivada` com `fallback=fechar` deixa **só** o local na lista | AI (`constraints.privacy`) |
| 1272 a 1860 | **Provedores implementados no handler**: `tryLocal`, `tryLocalPrivada`, `tryGemini`, `tryCloudflare`, `tryPollinations`, `tryGateway`, `tryHuggingFace`, `tryGroq`, `tryKoboldHorde` (cada um com sua chamada HTTP, SSE e limite de tokens) | AI (`AIManager.resolve`). **Duplica** `src/core/ai/manager.js` e `src/gateway/*`. |
| 2070 a 2230 | Laço de fallback: `YUI_AI_DEADLINE`, pula Local com `skipLocal`, não abre provedor depois do prazo da pesquisa, tenta de novo (`errorRetries`), cooldown do Gemini (`geminiCooldowns`), pedido grande não vai a provedor anônimo | AI |
| 2230 a 2268 | Se **todos** falham: mensagem de tamanho (TG-08), de resposta vazia, ou "Limites de Processamento Atingidos"; `alertOwner('ai-down')` com cooldown de 15 min | AI + Core |
| 406 a 457 | Tetos de tokens (`maxTokensDe`, ajustes do painel `ajustesIa.js`) | AI (`constraints.maxTokens`) |
| 823 a 837 | Prazo total da IA (`aiDeadlineMs`) e limite do texto para provedores anônimos | AI |
| 1915 a 1925 | Rodapé do modelo (`withCerebroModelFooter`) | Ad |

### B.5 Contexto, histórico, memória

| Linhas (~) | Decisão hoje | Camada-alvo |
|---|---|---|
| 611 a 665 | Contexto por horas: `commitContext`, `recordMainExchange`, `recordErrorExchange` | Mem |
| 838 a 870 | Histórico de curto prazo em RAM por pessoa e servidor (`addToHistory`, `getHistory`, `clearVoiceHistory`); chave de voz não é canal (não contorna ban) | Mem |
| 2346 a 2437 | `contextTargetFor`, `cerebroTurnFacts`, `createAskTurnForCerebro`: monta os **fatos** do turno para o cérebro | Ad (envia fatos; o Core decide) |
| 2653 a 2668 | `memoryBlock` só se não for rádio, terceiros nem turno remoto | Mem |
| 4483 | `captureFromUserText`: **captura automática de memória** da fala do próprio autor (nunca voz, nunca log de terceiros) | Mem (`Memory.write` com `provenance` e `sensitivity`) |
| 4553 a 4560 | `savePromptToHistory` (arquivo `historico.txt`, sem anexo nem voz) | Mem |
| 458 a 610 | Persistência de **persona por canal**, **prompt do servidor**, **configurações do servidor** (`loadChannelSettings`, `loadServerPrompts`, `loadServerSettings`: JSONs em disco gravados pelo próprio handler) | Mem/Config (adaptador não deveria ser dono) |

### B.6 Voz, rádio e entrega

| Linhas (~) | Decisão hoje | Camada-alvo |
|---|---|---|
| 2269 a 2345 | Regras de voz: prazo do pedido (`YUI_TTS_STALE_SECONDS`, 30 s), `voiceToolBlocked`, `musicDeliveryText`, aviso de item velho | Sec + Ad |
| 2481 a 2540 | **Voz unificada** (audiência): turno **privado** vai por DM ao dono, o canal só recebe frase fixa; "portas" de entrega (a call mudou ou o prazo estourou) | Sec (`origin`/audiência) |
| 4528 a 4540 | `speakVoiceReply`: fala a resposta (TTS) só depois da entrega confirmada | Ad |
| 4540 a 4555 | Entrega (`unifiedReply`, divisão em partes, anexo, `longReply.js`) | Ad |
| 706 a 765 | Coerção do JSON do modelo para texto (`coerceReplyContent`, `clampToolData`) | Core |
| 1190 a 1270 | `writtenToolCallToJson`: chamada de ferramenta **escrita como texto** (`default_api.x(...)`, `[Tool Use:]`) vira JSON e **executa** | Core. Superfície de injeção: depende de o texto vir do modelo e não de página web (há `fenceUntrustedWeb`, `llmSafety.js`). |

### B.7 Síntese: o que o `llmHandler` faz que deveria sair

1. **Interpretação** (portas, interceptadores, `ACTION_TOOLS`, `detect*Intent`): ~30 regexes decidindo intenção. Vai para `Core.interpret`.
2. **Autorização** (ban/AutoMod, voz, ferramenta desligada, dono, cota): espalhada em ~15 lugares. Vai para `Security.evaluate`.
3. **Execução** (downloads, imagem, lembrete, lista, voz, rádio, ban): 20+ ramos `if (toolData.tool === ...)`. Vai para `Runtime.execute`.
4. **Escolha de provedor de IA** (9 `try*` e o laço de fallback): duplica o AI Manager. Vai para `AIManager.resolve`.
5. **Persistência de configuração** (persona, prompt e configurações por canal e servidor): vai para o dono da configuração (cérebro/Memory).
6. O que **pode ficar** no adaptador: fila, "Processando...", embeds, botões, divisão de resposta longa, TTS, entrega por DM.

---

## C. Contratos propostos

Notação TypeScript-like (JSDoc equivalente). Cada contrato indica **o que já existe parecido** e a **distância**. Os campos seguem o texto da Liz (rodada 2). Convenção: `?` opcional; `ISO` = string ISO 8601.

### C.1 RequestContext

```ts
type RequestContext = {
  requestId: string;               // uuid por pedido
  correlationId: string;           // liga pedido, plano e tarefas filhas
  receivedAt: ISO;
  principal: {                     // RESOLVIDO NO BACKEND; nunca aceito do cliente
    id: string;                    // userId do Discord ou do app
    type: 'owner' | 'trusted' | 'member' | 'guest' | 'blocked' | 'system';
    authLevel: 'local-secret' | 'bearer' | 'discord-session' | 'none';
  };
  channel: { type: 'discord' | 'panel' | 'android' | 'desktop' | 'system'; sessionId?: string;
             guildId?: string | null; channelId?: string | null; kind: 'dm' | 'private' | 'public'; voice?: boolean };
  origin: { type: 'direct' | 'quoted' | 'forwarded' | 'external' | 'voice' | 'third_party_log'; trusted: boolean };
  locale: 'pt-BR';
  timezone: 'America/Cuiaba';
  contextRef?: string;             // ponteiro para o contexto por horas (nunca o conteúdo)
  memoryScope: 'personal' | 'public' | 'none';
};
```

**Já existe parecido:**
- `buildContext` em `src/core/permissions.js:81`: `{ platform, userId, channelId, guildId, role, channelKind, memoryScope }`, imutável. É o núcleo do `principal`/`channel`. Falta `requestId`, `correlationId`, `origin`, `timezone` e `receivedAt`.
- `src/core/channel/protocol.js`: o quadro `req` tem `id` e `idem?` (linhas 5 a 9 do arquivo); o `connect` declara `role` (`bot|app|pc|youtube`, `CHANNEL_ROLES`). Serve de `channel.type` e de `requestId`, mas **o quadro não carrega o principal**: o cérebro remonta papel e escopo a partir dos dados de origem (`wireContext` em `src/core/memory/facade.js`), o que está correto (o cliente não escolhe).
- `originFor` em `policyEngine.js:19` (`LOCAL_PC | REMOTE | DISCORD_DM | DISCORD_GUILD`) é o `origin` do **canal**, não da **mensagem** (citada, encaminhada, externa). A noção de "origem da mensagem" hoje vive em flags soltas: `options.thirdPartyPrompt`, `options.attachmentBlock`, `options.voice`, `options.disableTools`, `isVoice`.
- `src/core/channel/idemPersistente.js`: chave de idempotência persistida (base para `idempotencyKey`).

### C.2 Core.interpret e InterpretResult

```ts
Core.interpret(input: { message: string; context: RequestContext }): Promise<InterpretResult>;

type InterpretResult = {
  status: 'classified' | 'ambiguous' | 'abstain' | 'out_of_scope';
  intents: Array<{ id: IntentId; entities: Record<string, unknown>; confidence: number; missing: string[];
                   source: 'rule' | 'model' | 'preroute' }>;   // várias por mensagem; NÃO executa nada
  ambiguous: boolean;
  reasons: string[];
  parserVersion: string;
};
```

**Já existe parecido:**
- `src/core/inteligencia/interpretador.js`: `interpretarComMeta` devolve `{intencao, entidades, confianca, faltando[], ambigua}` com validação (`validarResultado`), disjuntor e timeout de 4 s. **Uma** intenção por mensagem (o contrato da Liz pede várias) e sem `status`/`source`/`parserVersion`. Lista fechada de 13 intenções (`INTENCOES`, linha 10). Modo `YUI_INTERPRETADOR` = `off|observar|ativo` (linha 21).
- `src/core/inteligencia/observador.js`: roda em paralelo e grava `logs/interpretacao.jsonl` (só hash do texto); elegível só para dono, conversa pessoal, nunca voz nem terceiros.
- `src/core/inteligencia/leitura.js` e `conversa.js:691 a 730` (`executarLeitura`): com o modo `ativo`, executa **só leituras** (agenda, tarefas, lembretes, listas, memória, clima) pelos mesmos caminhos das pré-rotas. **Esta função faz o papel de Runtime dentro do Core**, o que o contrato quer separar.
- Interpretadores por regex a unificar na mesma interface (`source: 'rule'`): `searchIntent.js` (`preRouteDecision`), `chatIntents.js`, `imageIntent.js`, `libraryIntent.js`, `listAssistant.js` (`parseListRequest`), `reminders/assistant.js` (`parseReminderRequest`), `integrations/google/intencao.js`, `adaptadores/youtube/pedido.js`.

### C.3 Security.evaluate e SecurityDecision

```ts
Security.evaluate(input: { interpretation?: InterpretResult; principal: RequestContext['principal'];
                           channel: RequestContext['channel']; tool: ToolRef; params: unknown; context: RequestContext }): SecurityDecision;

type SecurityDecision = {
  decision: 'allow' | 'confirm' | 'deny';
  reason: string;
  policyVersion: string;
  requiredApproval?: { level: 'ASK' | 'CRITICAL'; allowedApprovalOrigin: 'LOCAL_PC' | 'ANY'; ttlMs: number };
  authorization?: Authorization;          // só existe com decision = allow ou após aprovação
};

type Authorization = {                    // ARTEFATO emitido pelo Security, vinculado a:
  id: string; principalId: string; toolId: string; toolVersion: string;
  paramsHash: string;                     // hash canônico (sha256 de JSON com chaves ordenadas)
  scope: string[]; notBefore: ISO; expiresAt: ISO; maxUses: number; usedCount: number;
  policyVersion: string; signature: string;   // HMAC
};
```

**Já existe parecido (é o contrato mais próximo do código):**
- `policyEngine.evaluate({action, role, origin, guildAdmin})` devolve `AUTO | ASK | CRITICAL | DENY` com `reason` (`policyEngine.js:50`). Mapeamento: AUTO → `allow`; ASK → `confirm`; CRITICAL → `confirm` com aprovação **só no PC**; DENY → `deny`. A matriz tem 5 colunas (`OWNER_LOCAL`, `OWNER_REMOTE`, `OWNER_DM`, `ADMIN_GUILD`, `MEMBER`) e 53 ações (`permissionMatrix.js`).
- `policyEngine.gate()` já aplica **a mais restritiva entre o código antigo e a matriz** em `enforce`.
- `approvalManager.js` implementa `Authorization` quase por completo: ticket com `paramsHash` (sha256 do JSON canônico: `canonicalJson`, `hashParams`), `expiresAt`, TTL (ASK 120 s, CRITICAL 60 s), **uso único** (`consume`), HMAC (`sign`, chave aleatória por processo), origem de aprovação (`allowedApprovalOrigin`), estados `PENDING/APPROVED/REJECTED/EXPIRED/CONSUMED`. Falta `toolVersion`, `maxUses > 1`, `scope` explícito, e **persistência** (a chave é gerada a cada subida: tickets não sobrevivem a reinício; o doc 03 pede 10 min de validade para confirmações, o código usa 2 min e 1 min).
- `routeGuard.js`, `discordGuard.js`, `jobGuard.js`, `localChannel.js` (aprovação no PC com segredo) são as quatro "portas" de entrada do motor.
- Falta: `policyVersion` (o `approvalManager` tem o campo, a decisão não), `riskClass` no motor (a matriz usa categorias de texto, não 1 a 7), e a avaliação de **ferramenta + parâmetros** (a matriz avalia só o nome da ação).

### C.4 Runtime.execute, ExecutionRequest e ExecutionResult

```ts
Runtime.execute(req: ExecutionRequest): Promise<ExecutionResult>;

type ExecutionRequest = { toolId: string; toolVersion: string; params: unknown; authorization: Authorization;
                          requestId: string; idempotencyKey: string };

type ExecutionResult = {
  status: 'success' | 'failed' | 'rejected' | 'timeout';
  result?: unknown; startedAt: ISO; completedAt: ISO;
  evidence: Array<{ kind: 'audit' | 'log' | 'artifact' | 'external_id'; ref: string }>;
  sideEffects: string[];               // ex.: ["arquivo temporário criado", "mensagem enviada no canal X"]
  error?: { code: string; message: string; retryable: boolean };
};

type ToolDefinition = {                // REGISTRO ÚNICO e versionado
  id: string; version: string; description: string;
  riskClass: 1|2|3|4|5|6|7; scope: { ownerOnly: boolean; resources: string[] }; operation: 'read'|'create'|'update'|'delete'|'execute'|'send';
  paramsSchema: JsonSchema; resultSchema: JsonSchema;
  reversibility: 'reversible'|'compensable'|'irreversible'|'unknown'; idempotent: boolean; rollbackStrategy?: string; sideEffects: string[];
  requiredPermissions: string[]; confirmationPolicy: 'none'|'ask'|'critical'; requiresFreshAuthorization: boolean;
  allowedChannels: Array<'discord'|'panel'|'android'|'desktop'|'system'>;
  timeoutMs: number; rateLimit?: { perHour: number; perUser: boolean }; offlineAllowed: boolean; enabled: boolean;
  dataClassification: 'public'|'personal'|'sensitive'|'secret'; auditLevel: 'summary'|'full';
};
```

**Já existe parecido (três registros, nenhum completo):**
- `core/agent/tools.js`: `registerTool` com `name`, `description`, `params` tipados (`validateArgs`: rejeita argumento desconhecido, `max`, `enum`), `minRole`, `privateOnly`, `confirm`, `access` (`read|open|execute|write`), `timeoutMs`, `disponivel`, `run`. É o que mais se parece com `ToolDefinition`. Faltam `version`, `riskClass`, `reversibility`, `idempotent`, `allowedChannels`, `rateLimit`, `resultSchema`.
- `core/planos/ferramentas.js`: lista **fechada** de 10 ferramentas (`biblioteca_*`, `agenda`, `tarefas`, `pesquisa`, `lembretes`, `listas`, `computador`), com `action` na matriz, `params` fechados, `auto`, `saida` (onde a informação vai), `frase` e `fraseSegura`. Mais perto da Fase C que o Agent. Executa um passo por vez com hash conferido antes de cada passo (`servico.js` ~254 a 260).
- `src/data/mcp_tools.json`: 21 ferramentas do **modelo** (JSON Schema da OpenAI, `meta.disableable`), **sem** `run`: a execução está no `llmHandler`. Só serve de oferta ao modelo.
- Idempotência: `createIdemCache` e `idemPersistente.js` no **canal** (`protocol.js:102`, TTL 10 min, só sucesso fica guardado). Existe para métodos do canal, não para ferramentas.
- Evidência/auditoria: `core/audit.js` com cadeia de **SHA-256** (`computeEntryHash`, `verifyAudit`). **Não é HMAC** (o item 12 do checklist da Liz pede "logs rastreáveis, com HMAC"): a cadeia detecta edição no meio, mas quem reescreve o arquivo inteiro recalcula tudo.

### C.5 Scheduler.schedule e ScheduleRequest

```ts
Scheduler.schedule(req: ScheduleRequest): Promise<{ taskId: string }>;

type ScheduleRequest = { task: Task; authorization: Authorization; idempotencyKey: string };
type Task = { taskId: string; ownerId: string; taskType: string; payloadRef: string;   // ponteiro, nunca o conteúdo
              dueAt: ISO; timezone: string; recurrence?: string; priority: 0|1|2|3; dependencies: string[];
              status: 'pending'|'running'|'done'|'failed'|'cancelled'|'blocked'; createdAt: ISO; updatedAt: ISO };
// Regra: agendar NÃO autoriza a execução futura; a política é reavaliada ao executar.
```

**Já existe parecido:**
- `src/reminders/store.js`: `{ id, userId, at, text, fromOwner, ... }` em JSON (`lembretes.json`), limites `REMINDER_LIMITS` (200 itens, 20 por pessoa). Tem `dueAt` (`at`), dono (`userId`), mas não `taskType`, `status` rico, `recurrence` nem `dependencies`.
- `src/core/planos/store.js` + `servico.js`: máquina de estados (`a_entregar → aguardando → aprovado → executando → ...`), validade de 30 min, **reavaliação da política antes de cada passo** (`servico.js` ~81 e ~257). É o único trecho que já cumpre "agendar não autoriza".
- `src/core/dev/tarefas.js`: modelo de tarefa de desenvolvimento com estados, eventos e transições (`ESTADOS_DA_TAREFA`, `TRANSICOES_DA_TAREFA`); `executarTarefa` ainda devolve `EXECUTOR_NAO_IMPLEMENTADO`. Desligado.
- `src/scheduler/scheduler.js`: 7 tarefas `cron` via `guardedJob` (`jobGuard.JOBS`). Política reavaliada **a cada execução** (`jobAllowed`), mas por nome de job, sem principal real.
- O doc 02 §3 prevê `src/core/tarefas/` (fila persistente) que **não existe**.

### C.6 MemoryStore

```ts
interface MemoryStore {                // abstração do banco (SqlJsAdapter, NodeSqliteAdapter)
  read(q: { principal; query; scope; purpose }): Promise<MemoryRecord[]>;
  write(w: { principal; data; category; provenance; confidence; sensitivity; retention; authorization }): Promise<MemoryRecord>;
  update(id, patch, authorization): Promise<MemoryRecord>;
  delete(id, authorization): Promise<void>;
  transaction<T>(fn: (tx: MemoryStore) => Promise<T>): Promise<T>;
  backup(dest: string): Promise<{ path: string; bytes: number; sha256: string }>;
  healthCheck(): Promise<{ ok: boolean; engine: 'sqljs' | 'node-sqlite'; walBytes?: number; lastCheckpoint?: ISO }>;
}
type MemoryRecord = { id; ownerId; category; modality: 'text'; content; source; provenance: 'user'|'model'|'tool'|'import';
  createdAt; confidenceDeclared: number; confidenceVerified?: number; validationState: 'unvalidated'|'confirmed'|'rejected';
  sensitivity: 'normal'|'sensitive'; consent?: string; retention: 'permanent'|'days:N'; expiresAt?: ISO; history: unknown[]; authorizationRef?: string };
```

**Já existe parecido:**
- `src/core/memory/store.js`: `remember`, `recall`, `forget`, `forgetAll`, `listMemories`, `purgeExpired`, `adminList*`, `adminForget*`. Esquema (`schemas.js`): `memories(id, user_id, type, content, tags, source, importance, created_at, updated_at, expires_at)`. Faltam `provenance` estruturada, `confidence`, `sensitivity`, `consent`, histórico e `authorizationRef` (propostos no doc 04).
- `src/core/memory/facade.js`: o bot fala com a memória pelo canal (`setMemoryRemote`); contexto remontado no cérebro. É a fronteira certa para o contrato.
- `src/database/db.js`: **já tem** os dois motores (`sql.js` e `node:sqlite` com WAL, escolhido por banco em `YUI_DB_NATIVE`, volta por `scripts/banco-nativo.mjs reverter`). O que falta é a interface única `MemoryStore`, o `healthCheck` e o benchmark de RAM/event loop (proposto pela Liz). `node:sqlite` ainda avisa "experimental" no Node 24 (comentário em `db.js:56`).
- `src/core/memory/backup.js` (663 linhas) e `scripts/backup-memory.mjs`, `neon-backup-puxar.ps1`: backup existe e o Neon é só destino (alinha com a decisão da rodada 3).
- Regra "segredos nunca viram memória comum": **não verificado** (não há filtro de segredos em `remember`; `captureFromUserText` existe em `discordAdapter.js`, não foi lido inteiro).

### C.7 AIManager.resolve

```ts
AIManager.resolve(req: { taskType: 'chat'|'interpret'|'search_synthesis'|'vision'|'private'|'summary';
                         requirements: { privacy: 'general'|'private'; json?: boolean; maxTokens?: number; vision?: boolean };
                         constraints: { deadlineMs: number; allowAnonymous: boolean; preferRoute?: 'omniroute'|'gateway' } })
  : { model: string; provider: string; version?: string; profile: string; reason: string;
      expectedLatencyMs?: number; fallback: Array<{ provider: string; model: string; reason: string }> };
// Sem autoridade sobre nada: não autoriza, não executa, não grava.
```

**Já existe parecido:**
- `core/ai/perfis.js` (conversa, rápido, pesquisa, raciocínio, privado, visão, local): "perfil = COMO chamar a IA", sem persona, memória, ferramentas nem permissão (configuração com esses campos é recusada). `src/cerebro/seletorPerfil.js` escolhe o perfil por regras sem chamar IA. É o `taskType` + `requirements`.
- `core/ai/rotaPerfil.js` e `decisaoOmniRoute.js`: uma chamada ao OmniRoute com fallback para "o fluxo de hoje" (cadeia ou gateway); perfil **privado falha fechado** e só habilita com sonda verificada. Atende a decisão da rodada 3 ("OmniRoute opcional, gateway próprio como reserva").
- `core/ai/disjuntor.js`: 3 falhas abrem por 5 min (hoje só o interpretador usa; doc 02 §8 pede para todos).
- `core/ai/manager.js`: `chat`, `isolatedChat`, `chamarSoPeloPerfil`, backends registrados. Hoje o `llmHandler` **ainda tem a própria cadeia** (B.4), e o cérebro tem a do manager: duas.
- Falta: a função `resolve` que **devolva a decisão sem executar** (hoje decide e chama no mesmo ato), o campo `reason` estruturado, e um teste da queda do Neon/OmniRoute com fallback para o gateway (item de confiabilidade da Liz). Não verificado se `YUI_OMNIROUTE` aponta hoje para o Neon ou para o ASUS em produção (a memória do projeto diz que está no notebook; o desenho da Liz o move para o Neon como opcional).

---

## D. Lacunas priorizadas

Esforço em dias de trabalho de uma pessoa (estimativa; o Braga trabalha com testes e CI completos). **Alto** = bloqueia a Fase C ou deixa um caminho executar sem política.

| # | Prioridade | Lacuna | Evidência | Esforço |
|---|---|---|---|---|
| 1 | **Alto** | Motor de políticas só **observa** (`YUI_POLICY_MODE=observe`): nenhuma rota, interação ou job é bloqueado hoje; só o Agent tem tickets em `enforce` | `docs/historico/PLANO_ATIVACAO_ENFORCE.md:3`; `policyEngine.js` `gate()` | 1 (ligar com plano de volta já existente) + observação |
| 2 | **Alto** | **17 das 21** entradas do `mcp_tools.json` não têm linha na matriz nem passam por `guardToolCall` (só 4; algumas são só chaves de funcionalidade, como `voice_tts`); inclui `ia_automod`, `join/leave_voice_call`, `criar_lembrete`, `search_game`, `radio_*` | `discordGuard.js` `LLM_TOOLS`; B.3 | 2 a 3 |
| 3 | **Alto** | **Sem registro único**: 4 registros (Agent, planos, `mcp_tools.json` + `if` do handler, `radio_*`), cada um com validação própria; sem `riskClass`, `reversibility`, `idempotent`, `allowedChannels` | C.4 | 4 a 6 (B2.2/B2.3) |
| 4 | **Alto** | Ferramentas e portas do `llmHandler` **executam fora do Runtime**; o interceptador `ACTION_TOOLS` escolhe a ferramenta por regex a partir do texto | B.2, B.3 | 8 a 12 (migração progressiva, B2.4) |
| 5 | **Alto** | **AutoMod/ban** automático (gatilho de palavra, `ia_automod` com `YUI_AUTOMOD_AI_BAN=auto`) altera acesso de terceiros sem a matriz | `llmHandler.js` ~2575, ~4177 | 1 |
| 6 | **Alto** | Pré-rotas duplicadas (Discord × app) com condições de entrada diferentes: risco de divergir | `llmHandler.js` ~2742 a ~2960 × `core/api/preRotas.js` | 5 a 8 (junto com `Core.interpret`) |
| 7 | **Alto** | Autorização não é artefato persistente: `approvalManager` guarda tickets em RAM com chave aleatória por processo; sem `toolVersion` e sem `maxUses` | `approvalManager.js:50` | 2 a 3 |
| 8 | **Médio** | `RequestContext` inexistente como objeto único: `requestId`, `correlationId`, `origin` da **mensagem** (citada, encaminhada, externa, terceiros) só existem como flags soltas (`thirdPartyPrompt`, `attachmentBlock`, `voice`, `disableTools`) | C.1 | 2 a 3 |
| 9 | **Médio** | `Core.interpret` aceita **uma** intenção; o contrato pede várias, `status` e `abstain`. O interpretador cobre 13 intenções, só leituras em `ativo` | `interpretador.js` | 3 a 4 |
| 10 | **Médio** | Duas cadeias de provedores de IA (a do `llmHandler`, `try*`, e a do `manager.js`/gateway) | B.4 | 6 a 8 (remover a do handler quando o cérebro for obrigatório) |
| 11 | **Médio** | Auditoria usa cadeia SHA-256, **não HMAC** (item 12 do checklist) | `audit.js:21` | 1 a 2 |
| 12 | **Médio** | Scheduler disperso: sem `taskId` único, `status` rico, `dependencies`; lembretes não reavaliam política ao disparar (os jobs e os planos sim) | C.5 | 5 a 7 |
| 13 | **Médio** | Interações do Discord sem linha no guard: `/entrar-call`, `/sair-call`, `/modo-radio`, `/yui-memoria` (esquecer, apagar-tudo), `/aceitar_tos`, `/chat_resumo`, `/yui` e os botões do rádio e dos planos (`SLASH` e `CUSTOM_ID` cobrem só parte) | `discordGuard.js` | 1 a 2 |
| 14 | **Médio** | Parâmetros: o Agent valida (`validateArgs`), os ramos do handler **não** (leem `toolData.args.x` direto, com `clampText`) | B.3 | junto do item 3 |
| 15 | **Médio** | `MemoryStore` sem interface única nem benchmark; `YUI_DB_NATIVE` existe mas vazio por padrão (tudo em `sql.js`, que regrava o arquivo inteiro a cada escrita no HDD) | `db.js:17 a 29` | 3 a 4 + medição |
| 16 | **Médio** | Sem teste de injeção **na cadeia inteira**, kill switch único do interpretador e prova de equivalência antigo × novo (itens 13, 14 e 16 do checklist) | `YUI_INTERPRETADOR=off` existe; testes por camada existem; cadeia inteira não verificada | 4 a 5 |
| 17 | **Baixo** | `processQueueItem` com 2.100 linhas numa função; difícil de testar por partes | B | refatorar junto de B2.4 |
| 18 | **Baixo** | Persistência de persona/prompt/configuração de servidor gravada pelo handler (JSON em disco) | `llmHandler.js` 458 a 610 | 1 a 2 |
| 19 | **Baixo** | Doc 03 pede confirmação válida por 10 min; o código usa 2 min (ASK) e 1 min (CRITICAL); `docs/arquitetura/Yui_Diagnostico_Tecnico_Atual.md` ausente | `approvalManager.js:23` | 0,5 (decisão) |
| 20 | **Baixo** | Gmail está só leitura **travado** (`gmail.js`, portão do recurso); nenhuma ferramenta o expõe ainda | `gmail.js:1` | 0 (manter) |

**Ordem sugerida (segue a da Liz):** 1) B2.2 registro de ferramentas (itens 3, 14); 2) B2.3 fachada (itens 8, 9); 3) B2.4 migração do `llmHandler` começando por **Runtime** das ferramentas de maior risco (itens 2, 5, 4); 4) B2.5 Security efetivo (itens 1, 7, 11, 13); 5) B2.7 `MemoryStore` (item 15); 6) B2.8 testes (item 16).

---

## E. Pontos não verificados

- Se `joinVoiceCall`/`leaveVoiceCall` e `handleRadioMCPCall` checam permissões do **membro** (canal de voz, papel) dentro delas: o despacho em `llmHandler.js` ~3585 não checa.
- Quem pode usar cada comando de barra além dos listados no `discordGuard.js` (as checagens ficam em `src/events/interactionCreate.js`, 1.129 linhas, **não lido por inteiro**).
- Se `captureFromUserText` filtra segredos antes de gravar.
- Como o painel web estático é servido (arquivos de `apps/yui-app/painel-web`).
- Se, em produção, `YUI_INTERPRETADOR` está em `observar` ou `ativo` (o padrão é `off`).
