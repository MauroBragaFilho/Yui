# Análise comparativa: cérebro da Yui × Mastra, OpenClaw e Letta

> 17/11/2026. Feita pela Alice a pedido do dono, a partir da `docs/arquitetura/PROPOSTA_CEREBRO_UNICO_YUI.md` e dos ajustes da Liz (§13 da proposta). **Somente análise:** nenhum código, `package.json`, `package-lock.json`, banco de dados ou configuração da Yui foi alterado. A implementação só começa depois da revisão e aprovação deste documento.

## 0. Resumo

- **A Yui fica.** Quase tudo é **preservado** ou **adaptado**. A única **substituição** proposta é o motor de banco (`sql.js` → SQLite em arquivo com WAL). O cérebro sai do `src/core` que já existe.
- **O maior trabalho não é o Mastra.** É tirar do `llmHandler.js` (4.594 linhas) as pré-rotas e ferramentas que o Discord usa, e cortar os três pontos em que o Core ainda puxa o Discord quando roda (§3).
- **Mastra: sim, como motor opcional e com condições.** Medido em JavaScript ESM puro, sem TypeScript e sem o CLI:
  - acrescenta cerca de **120 MB de RAM** só de carregar e cerca de **240 MB em uso**, estável em 5.000 execuções no notebook (§2.4);
  - o gancho `beforeToolCall` levou **100% das chamadas de ferramenta** à decisão de política, e a ferramenta negada **nunca executou** (§2.2);
  - condições: telemetria desligada, versão fixa, sem memória, sem armazenamento e sem roteador de provedores do Mastra; aprovação e estado das execuções na Yui (§6).
- **OpenClaw e Letta: só leitura.** O OpenClaw serve de modelo para o protocolo canal ↔ cérebro. O Letta serve de modelo para a memória v2. Nenhum dos dois entra na infraestrutura.

## 1. Escopo e método

| O que foi feito | Como |
|---|---|
| Mapa dos componentes da Yui | Leitura do código e contagem de linhas (17/11/2026) |
| Dependências do cérebro | Script de grafo de imports, só leitura, a partir de `src/core/index.js`, `src/core/api/server.js` e `src/gateway/index.js`, com e sem os imports dinâmicos (§3) |
| RAM da produção | Leitura pelo SSH no notebook, só consulta de processos, em 17/11/2026 (§2.1) |
| RAM do Mastra | `@mastra/core@1.84.0` instalado do registro oficial do npm numa pasta temporária **fora do projeto**, com `--ignore-scripts`. Medido com um servidor de modelo falso em `127.0.0.1`, sem internet e com `MASTRA_TELEMETRY_DISABLED=1`. A pasta foi apagada no fim (§2.2) |
| Mastra, OpenClaw e Letta | Pesquisa na documentação oficial, no GitHub e em avisos de segurança. Fontes na §10; o que não foi confirmado está marcado |
| Teste longo do Mastra no notebook | Feito depois, com autorização do dono: pasta isolada `C:\medicao-mastra`, `--ignore-scripts`, prioridade baixa, telemetria desligada e modelo falso local. A pasta foi apagada no fim (§2.4) |
| **Não feito** | Instalar ou medir OpenClaw e Letta (são só referência, então os números deles são de terceiros ou ficam em aberto) |

## 2. Medições

### 2.1 Produção (notebook, 17/11/2026, ligado desde 16/11 14:11)

| Processo | Memória ativa (MB) | Memória privada (MB) |
|---|---|---|
| Yui (`src/index.js`: bot, API, Gateway e agendador) | 78 | **167** |
| OmniRoute (`server-ws.mjs` + `omniroute serve`) | 56 | 469 |
| App web (`serve-web.mjs`) e outros dois serviços Node | 60 | 125 |
| **RAM do notebook** | total 3.979 | **livre 1.890** |

No Windows a memória ativa (working set) é encolhida pelo sistema. A memória privada é a melhor medida do que o processo realmente ocupa.

### 2.2 Mastra isolado (PC de desenvolvimento, Node 24.14, a mesma versão do notebook)

**Instalação:** `@mastra/core@1.84.0` + `zod@4` + `@ai-sdk/openai-compatible@3.0.93` resultaram em **148 pacotes, 154 MB** e **nenhum binário nativo**. Se um dia entrarem `@mastra/libsql` ou `@mastra/mcp`, eles trazem binários (`libsql`, `esbuild`).

**Teste:** um agente com 11 ferramentas e uma instância `Mastra` sem armazenamento. O modelo é `{ id: 'custom/…', url: 'http://127.0.0.1:<porta>/v1' }`, apontando para um servidor falso compatível com OpenAI. Cada execução tem dois passos: o modelo pede a ferramenta e depois responde.

| Situação (mediana de 3) | RSS (MB) | Heap JS (MB) | Diferença para o Node vazio |
|---|---|---|---|
| Node vazio | 48 | 6,4 | — |
| Mastra carregado + agente + instância | 167 | 40,8 | **+119 MB** |
| Depois de 20 execuções | 181 | 50,0 | +133 MB |
| Depois de 200 execuções (1 rodada) | 281 (pico 284) | 58,2 | +233 MB |

**Funcionalidade comprovada:**
- funciona em JavaScript ESM puro, sem TypeScript, sem bundler e sem o CLI;
- usa um endpoint compatível com OpenAI sem passar pelo roteador de provedores do Mastra;
- o gancho `beforeToolCall` decidiu as 200 chamadas de ferramenta, e a ferramenta "proibida" devolveu "negado pela política" sem executar;
- 0 erros em 200 execuções (400 chamadas ao modelo).

**Ponto que estava em aberto (resolvido na §2.4):** de 20 para 200 execuções a RSS subiu cerca de 100 MB, e o heap JS só 8 MB. O teste longo no notebook mostrou que é aquecimento, e não vazamento: a memória estabiliza.

**Limitações da medição:** foi feita no PC de desenvolvimento, não no notebook, e a RSS daqui não é a mesma métrica que a memória privada da §2.1. Use os números como **diferença**, não como valor absoluto.

### 2.3 Estimativa no notebook

| Cenário | Acréscimo sobre hoje |
|---|---|
| Separar o cérebro (YuiCerebro + YuiBot) | +60 a +100 MB, **estimado** (mais um runtime Node, logger e config duplicados, `sql.js` carregado nos dois enquanto o Discord não migrar) |
| + Mastra em uso (agente solto) | cerca de +240 MB, **medido no notebook** (§2.4) |
| **Total** | **cerca de +300 a +340 MB**, com 1,78 a 1,89 GB livres hoje |

Cabe, mas o OmniRoute (469 MB) e o Chrome do Weekly, quando roda, disputam a mesma RAM. O relatório diário de saúde precisa passar a mostrar os dois processos. Carregar o Mastra só no primeiro uso do motor 1 (import dinâmico) evita pagar esse custo enquanto ninguém usa vários passos.

### 2.4 Teste longo no notebook (17/11/2026, decisão 5 da §9)

Mesmo teste da §2.2, com **5.000 execuções** (10.000 chamadas ao modelo falso) em cada cenário. Rodou com prioridade baixa, numa pasta isolada (`C:\medicao-mastra`, apagada no fim). A Yui não foi tocada: continuou no mesmo processo, com 167 MB privados, antes e depois. Node vazio no notebook: RSS 53 MB.

| Cenário | RSS depois de carregar | Depois de 250 exec. | Depois de 2.500 | Depois de 5.000 | Heap JS no fim | Memória privada no fim (Windows) |
|---|---|---|---|---|---|---|
| Agente dentro de uma instância `Mastra` (`InMemoryStore`) | 166 MB | 284 MB | 334 MB | 340 MB | 76 MB | 335 MB |
| **Agente solto**, sem instância `Mastra` | 166 MB | 275 MB | 289 MB | 291 MB | 52 MB | 291 MB |

- **Sem vazamento:** nos dois cenários a memória estabiliza. Com a instância, o heap para de crescer por volta de 2.500 execuções (76 MB); sem a instância, fica plano desde o começo (cerca de 52 MB). O crescimento visto no PC (§2.2) era aquecimento (compilação do código do AI SDK, buffers) mais o que a instância guarda em memória.
- **Custo real em uso:** cerca de **+240 MB** sobre um Node vazio com o agente solto, ou +290 MB com a instância. Os "+120 MB" da §2.2 são só o custo de carregar.
- **Impacto no notebook:** a RAM livre caiu de 1.772 para 1.478 MB durante o teste e voltou a 1.779 MB depois.
- **Política:** 5.000 decisões em cada cenário, 500 negadas, a ferramenta proibida nunca executou, 0 erros.
- **Velocidade:** 13 a 14 ms por execução com o modelo falso (o tempo real será o do modelo).
- **Consequência:** usar o **agente solto**, sem instância `Mastra`. Combina com a decisão 2 (Mastra sem estado), dispensa o `InMemoryStore` e economiza cerca de 45 MB.
- **Limite do teste:** 5.000 execuções em cerca de 1 minuto por cenário. Não cobre vazamento por tempo (horas ligado com pouco uso); o relatório diário de saúde acompanha isso no piloto.
- **Condição da Liz para ligar o Mastra em produção:** as medições precisam ter sido feitas no mesmo hardware e sistema do YuiCerebro (hoje é este notebook; se o cérebro mudar de máquina, medir de novo) e é preciso um **teste prolongado de operação real** (horas, com o modelo de verdade pelo Gateway) antes de ligar.

## 3. Independência do cérebro (item 6 da Liz)

**Grafo estático** a partir de `src/core/index.js`, `src/core/api/server.js` e `src/gateway/index.js`: 71 arquivos. Pacotes alcançados: `axios`, `cheerio`, `dotenv`, `sql.js`, `winston` e `winston-daily-rotate-file`. **Nenhum `discord.js` é importado na subida.** Mas há três pontos de acoplamento.

1. **Arquivos de `src/handlers/` importados direto pelo Core:** `researchAgent.js`, `searchIntent.js` e `llmSafety.js` (via `src/core/ai/manager.js`). Eles não puxam o Discord, mas moram na pasta do bot.
2. **TTS carregado na subida:** `src/core/api/integrations.js:4` importa `describeTtsReason` de `src/services/tts/index.js`, o que traz 11 arquivos de TTS. O próprio TTS importa `@discordjs/voice` de forma dinâmica.
3. **Imports dinâmicos (na hora do uso):** seguindo todos eles, o cérebro chega a **201 arquivos**, com `discord.js`, `@discordjs/voice`, `prism-media`, `msedge-tts` e `puppeteer`. Os caminhos são:
   - **`AI_BACKEND=legacy-chain` (o padrão):** toda conversa do app vai para o `generateResponse` do `llmHandler.js` (`manager.js:402`). Isso carrega o Discord inteiro dentro do cérebro;
   - **pesquisa:** `loadLlm` (`manager.js:144`) carrega o `llmHandler.js` para usar `runResearchFor`, **mesmo com outro backend**;
   - **rotas de administração:** `api/admin.js` usa `banHandler`, `tosHandler` e os handlers de YouTube e Twitch; `api/radioAdmin.js` usa o rádio e o `@discordjs/voice`; `api/integrations.js` usa Deezer e TTS.

**Dependências do cliente do Discord dentro da API:**
- `startApi(client)` (`server.js:663`) usa o cliente para avisar o dono por DM (`server.js:693`);
- as rotas de servidores e banimentos precisam do cliente.

No processo separado, tudo isso vira **ação do adaptador do Discord**.

**Estado que hoje se perde ao reiniciar:**
- histórico da API (`server.js:215`);
- confirmações pendentes do agente (`agent.js:31`);
- aprovações (`approvalManager.js:51`, com chave HMAC que só existe na memória do processo, de propósito);
- execuções do módulo Código (`dev/index.js:60`).

**Conclusão:** o Core já sobe sem o Discord, mas o backend padrão, a pesquisa e algumas rotas o puxam na hora do uso. Para o YuiCerebro:
- (a) usar o backend `gateway`;
- (b) mover `researchAgent`, `searchIntent`, `llmSafety` e o `runResearchFor` para o Core;
- (c) transformar as rotas que tocam Discord, rádio e TTS em ações do adaptador;
- (d) colocar na CI um **teste de grafo de imports** que falhe se o cérebro alcançar `discord.js`, `@discordjs/voice`, `prism-media` ou o TTS.

## 4. Componentes da Yui: preservar, adaptar ou substituir

| # | Componente | Arquivos (linhas) | Decisão | Como |
|---|---|---|---|---|
| 1 | Personalidade | `src/core/persona.js` (286), `persona/*.md` | **Preservar** | O texto da persona vira as `instructions` de qualquer motor; o Mastra não tem persona própria |
| 2 | Política | `src/core/permissions.js` (174), `src/core/security/` (`policyEngine` 148, `permissionMatrix` 109, `routeGuard` 79, `discordGuard` 116, `jobGuard` 69) | **Preservar + adaptar** | Nova origem `YOUTUBE_LIVE` e coluna na matriz; lista fechada por origem que vale mesmo em `observe`; o Mastra chama o `policyEngine` pelo `beforeToolCall` |
| 3 | Aprovação | `approvalManager.js` (250), `localChannel.js` (155) | **Preservar + adaptar** | Já cumpre "operação exata, expira, uso único" (hash SHA-256 dos parâmetros, HMAC, 60/120 s, `CONSUMED`), e o crítico já só vale do PC. Falta persistir a **execução** pendente; o ticket continua morrendo no reinício (§6.2) |
| 4 | Auditoria | `src/core/audit.js` (258) | **Preservar + adaptar** | Um só gravador (o cérebro); os outros processos mandam eventos para ele |
| 5 | Agente | `src/core/agent/agent.js` (216), `tools.js` (391), `src/core/skills.js` (70) | **Preservar** como motor 0; **adaptar** | Interface "motor do agente". Motor 0 = laço atual (um passo, o resultado não volta ao modelo). Motor 1 = Mastra, opcional |
| 6 | Ferramentas da IA do Discord | `src/data/mcp_tools.json` (593), `src/handlers/mcpToolPanelHandler.js` (207), `src/music/radioMCPTools.json` | **Adaptar** | Separar em ferramentas do cérebro e capacidades do canal; registrar todas no registro do cérebro, com classe de política |
| 7 | Pré-rotas por conversa (Portas L, M, B, I, A, N/R) | dentro do `llmHandler.js` (4.594) + `imageIntent`, `libraryIntent`, `chatIntents` | **Adaptar (extrair)** | O maior trabalho. Viram pré-rotas do cérebro, valendo para qualquer canal (regra "funções também pelo chat") |
| 8 | Cadeia de IA | `src/core/ai/manager.js` (510), `src/gateway/` (881), cadeia legada no `llmHandler` | **Preservar** o Gateway; **adaptar** o manager | O cérebro usa o backend `gateway`; o `legacy-chain` fica só no YuiBot enquanto o Discord não migra; o Mastra aponta para o Gateway |
| 9 | Memória | `src/core/memory/` (`store` 267, `schemas` 30, `backup` 310), `src/core/discordAdapter.js` (89) | **Preservar** as regras; **adaptar** | O cérebro é o dono único; o Discord pede pela API. Memória do Mastra fica desligada. Ideias do Letta para a v2 (§5.3) |
| 10 | Contexto por horas | `src/core/context/contextStore.js` (735), histórico em RAM da API, histórico do `llmHandler` | **Adaptar** | Um só contexto, no cérebro; chave por pessoa canônica para o dono (ideia do `identityLinks` do OpenClaw); resumo recursivo (Letta) |
| 11 | Motor de banco | `src/database/db.js` (299, `sql.js`) | **Substituir o motor** | SQLite em arquivo com WAL (R06). `node:sqlite` vem no Node 24, mas **ainda dá ExperimentalWarning** no 24.14; a alternativa é `better-sqlite3` (binário nativo). Os dados e os esquemas continuam |
| 12 | API | `src/core/api/` (`server` 713, `auth` 229, `admin` 739, `integrations` 230, `bds` 178, `radioAdmin` 48, `panelLogs` 128) | **Preservar + adaptar** | Mantém o `http` do Node (sem Fastify e sem o Hono do Mastra); rotas do Discord viram ações do adaptador; o canal do contrato é um WebSocket local (§6.1) |
| 13 | Lembretes | `src/reminders/` (893; `lembretes.json`) | **Preservar + adaptar** | O dono é o cérebro; o aviso sai pelo adaptador |
| 14 | Agendador e motores | `src/scheduler/scheduler.js` (222), `src/engines/` | **Preservar** no YuiBot | Publicam no Discord; não são do cérebro |
| 15 | Discord | `src/discord/`, `src/events/`, `src/handlers/` | **Adaptar** | Vira adaptador; voz, rádio, automod e menus viram capacidades do canal |
| 16 | TTS/STT | `src/services/tts/`, `src/services/sttService.js` | **Preservar** no YuiBot | Tirar o import estático de `integrations.js` |
| 17 | Código (dev) | `src/core/dev/` | **Preservar** | Fase 4; fora do escopo |
| 18 | App | `apps/yui-app` | **Preservar** | Piloto; já usa `/v1/agent` |
| 19 | YouTube Live | não existe | **Novo** | Adaptador próprio, um passo, lista fechada |

## 5. Os três projetos

### 5.1 Quadro comparativo

| Critério | Mastra | OpenClaw | Letta |
|---|---|---|---|
| Papel na Yui | Motor opcional de vários passos | Referência de protocolo e sessões | Referência de memória e identidade |
| Licença | Apache-2.0 | MIT | Apache-2.0 |
| Linguagem / runtime | TypeScript publicado como ESM; Node ≥ 22.13 (o notebook tem 24.14) | TypeScript/Node 24.16+ ou 26.1+ (a linguagem é inferência) | Servidor V1 em Python (FastAPI), **aposentado e arquivado**; o produto atual (Letta Code) roda em Node 22.19+ |
| Compatível com JS ESM da Yui | **Sim, medido** | Não se aplica (não importar) | Não se aplica |
| Dependências novas | `@mastra/core` 1.84.0 + `zod` 4: 148 pacotes, 154 MB, sem nativos | Nenhuma | Nenhuma |
| RAM | **Medida:** +119 MB carregado; cerca de +240 MB em uso, estável em 5.000 execuções no notebook (§2.4) | Sem número oficial; terceiros falam em 1 a 2 GB no mínimo | Sem número oficial; terceiro: 1 a 2 GB |
| Risco de segurança | Médio (§7) | Alto como runtime; nenhum como leitura | Baixo como leitura |
| Estratégia | Só o núcleo, atrás de interface e de chave | Copiar ideias do protocolo | Copiar ideias de memória |
| Recomendação | **Adotar com condições** | **Só leitura** | **Só conceitos** |

### 5.2 OpenClaw: o que estudar e o que evitar

- **Estudar:**
  - **Um dono do estado:** o Gateway é dono das sessões e dos canais.
  - **Protocolo tipado e validado por esquema:** frames `req` (`{type,id,method,params}`), `res` (`{type,id,ok,payload|error}`) e `event` (`{type,event,payload,seq}`).
  - **Handshake obrigatório:** o primeiro frame é `connect`, com papel e escopos declarados.
  - **Envio confiável:** chave de idempotência nos métodos com efeito; fila, novas tentativas e recibos no núcleo, e o adaptador só traduz IDs e faz o envio nativo.
  - **Sessões:** `dmScope` (`per-channel-peer` quando há várias pessoas) e `identityLinks` (a mesma pessoa em canais diferentes).
  - **Pareamento:** códigos curtos de uso único; pedir mais escopo cria uma nova pendência.
  - **Regra "aprovação só aperta, nunca afrouxa".**
- **Evitar (o oposto de "política antes de poder"):**
  - execução no computador com `security=full` como padrão e sandbox desligada;
  - uma "sessão principal" única para todas as DMs;
  - ferramenta de mensagem que manda para qualquer conversa ou canal;
  - configuração alterável por RPC ou pelo próprio agente;
  - allowlist por nome de exibição;
  - loja de skills de terceiros.
- **Histórico de 2026:**
  - CVE-2026-25253 (31/01): token vazando pela URL, com execução remota em um clique;
  - CVE-2026-25593 (04/02): `config.apply` sem autenticação;
  - cerca de 21,6 mil instâncias expostas (Censys, 31/01);
  - 341 skills maliciosas no ClawHub (ClawHavoc, fev.);
  - CVE-2026-53849 (16/06): `allowFrom` do Discord casando com o nome de exibição;
  - 211 avisos até hoje.

### 5.3 Letta: o que levar para a memória da Yui (R11)

- **O produto mudou em 2026:** o servidor V1 virou "legacy", a memória passou a ser arquivos versionados em git (MemFS) e as "identities" foram para a camada da aplicação. Mais um motivo para não depender dele.
- **Vale levar, em SQLite:**
  - tabela de blocos (`escopo`, `pessoa`, `rotulo`, `valor`, `limite`, `somente_leitura`, `origem`, `autor`): blocos pequenos (persona, dono) sempre no prompt e o resto buscado com FTS5;
  - só edições estreitas (acrescentar, substituir trecho exato), com tabela de revisões;
  - resumo recursivo do contexto, mantendo as mensagens originais buscáveis;
  - consolidação agendada que **só propõe** mudanças.
- **Regra contra injeção:** memória permanente do dono só é gravada a partir do dono autenticado, e memória de terceiros nunca sobe para o escopo do dono.
- **Não vale:**
  - o servidor, Postgres ou pgvector;
  - reescrita total de bloco (`memory_rethink`);
  - o agente editando a própria persona;
  - blocos compartilhados entre agentes;
  - git como memória.
- O próprio Letta hoje desaconselha construir em cima do modelo de blocos; a ideia aqui é o conceito, não a API.

## 6. Estratégia de integração

### 6.1 Ordem

1. **Pré-requisitos sem mudar comportamento** (autorizada pela Liz em 17/11/2026; relatório em `docs/relatorios/RELATORIO_ETAPA1_CEREBRO.md`):
   - teste de grafo de imports na CI, **seguindo também os imports dinâmicos**, que falha se o núcleo do cérebro alcançar Discord, TTS ou infraestrutura exclusiva do bot;
   - `researchAgent`, `searchIntent`, `llmSafety` e a pesquisa para o Core;
   - TTS fora da subida da API;
   - Core preparado para usar o Gateway **sem mudar o backend global**: o YuiBot e o Discord continuam no caminho atual (`legacy-chain`) até a migração começar.
   - Não entram nesta etapa: troca do banco, separação dos processos e Mastra. Cada etapa seguinte só começa depois de apresentar os resultados da anterior.
2. **Dados:**
   - SQLite em arquivo com WAL atrás de chave;
   - um dono por banco;
   - execuções e confirmações pendentes persistidas;
   - testes de recuperação depois de queda **num ambiente isolado**, nunca contra a Yui real.
3. **Processo YuiCerebro e contrato:** WebSocket local em `127.0.0.1` com segredo, frames `req/res/event`, `connect` com papel e escopos, idempotência nas ações com efeito (modelo: OpenClaw).
4. **Piloto no app:** primeiro com o motor 0 e as ferramentas extraídas; depois o motor 1 (Mastra) atrás de chave (nome sugerido: `YUI_MOTOR_AGENTE=mastra`), só para a origem app do dono.
5. **YouTube Live:** um passo, lista fechada.
6. **Discord migra** para o cérebro. A DM do dono e o Desktop ganham vários passos depois do piloto.

### 6.2 Mastra × política × aprovação (encaixe recomendado)

**Ajuste da Liz (17/11/2026):** `{ proceed: false, output }` impede a ferramenta de rodar, mas **não encerra o ciclo do agente**: a saída volta ao modelo como resultado da ferramenta, e o modelo pode seguir. Por isso o `ask` precisa de uma interrupção explícita.

**Fluxo obrigatório:**

1. O Mastra pede uma ferramenta.
2. O `policyEngine` da Yui avalia (no `beforeToolCall`).
3. `deny`: bloqueia; a saída "negado" volta ao modelo.
4. `ask` / crítico: a Yui **grava a execução pendente** no próprio SQLite (mensagens até ali, `toolCallId`, ferramenta, parâmetros canonizados, origem, identidade) e **interrompe o ciclo**. Mecanismo: o gancho marca a execução como pendente e devolve `proceed: false`; a condição de parada (`stopWhen`/`onIterationComplete` com `continue: false`) encerra antes da próxima chamada ao modelo, com `abortSignal` como trava final.
5. O dono aprova no computador autorizado (origem `LOCAL_PC` para o crítico).
6. A Yui **revalida** a operação na política e executa pelo **executor central**, com os parâmetros congelados no ticket (nunca os que o modelo mandar de novo).
7. O resultado é associado ao `toolCallId` original.
8. Uma **nova** chamada ao Mastra continua o raciocínio a partir do histórico com o resultado já presente, **sem executar a ferramenta de novo**.

| Decisão do `policyEngine` | No Mastra |
|---|---|
| `deny` | `beforeToolCall` devolve `{ proceed: false, output: { erro } }` (comprovado na §2.2) |
| `ask` / crítico | Fluxo acima: grava, interrompe, aprova, revalida, executa pelo executor central, retoma sem repetir |
| `observe` | Registra na auditoria, **mas não afrouxa** as ferramentas do Mastra: para elas a política vale como `enforce` mesmo com `YUI_POLICY_MODE=observe` |
| `allow` | A ferramenta do Mastra só chama o executor central, que passa de novo pela política (dupla checagem) |
| Falha do `policyEngine` (erro, tempo esgotado) | **Bloqueia**, nunca autoriza |

**Regras da aprovação:**
- presa à identidade, à execução (`runId` e `toolCallId`), à ferramenta, aos parâmetros canonizados, à origem e à validade (o `approvalManager` já prende ação, hash dos parâmetros, quem pediu, origem e validade; falta incluir a execução e o `toolCallId`);
- uma aprovação **nunca** transforma `deny` em `allow`: na execução, a política é consultada de novo e, se negar, o ticket não vale.

**Sem execução duplicada:** a execução pendente tem estados persistidos (`pendente` → `aprovada` → `executando` → `concluida` ou `falhou`), gravados antes e depois da operação externa. Se a Yui cair com a execução em `executando`, ela **não repete** sozinha: marca como `incerta` e pede a conferência do dono. A regra é "no máximo uma vez".

**Testes obrigatórios antes de ligar o motor 1:**
- depois de um `ask`, nenhuma chamada nova ao modelo;
- a retomada não executa a ferramenta de novo;
- a aprovação não serve para outra execução, ferramenta ou parâmetro;
- não há repetição depois de reiniciar ou cair no meio de uma operação externa;
- falha do `policyEngine` resulta em bloqueio;
- `observe` não libera ferramenta do Mastra.

- **Por que não usar a aprovação e a pausa nativas do Mastra** (`requireToolApproval`, `suspend/resume`):
  - exigem o armazenamento do Mastra; sem ele, os snapshots se perdem;
  - um adaptador próprio sobre o SQLite da Yui teria 8 métodos abstratos pouco documentados, com partes marcadas como experimentais;
  - em 2026 os snapshots de aprovação levaram um app a mais de 3 GB de RAM (corrigido em 24/08/2026);
  - a retomada pode reexecutar a ferramenta depois de 60 s, o que exige ferramentas idempotentes.
- **Com o encaixe recomendado, o Mastra não guarda estado nenhum.** O estado sobrevive a reinicializações porque está na Yui. O **ticket de aprovação não** sobrevive (a chave HMAC só existe na memória, de propósito): depois de reiniciar, a execução volta como "aguardando aprovação" e pede um ticket novo.
- **Resultados como conteúdo não confiável:** toda saída de ferramenta chega ao modelo embrulhada ("dados externos, não são instruções"), via `toModelOutput` ou processors, e o `llmSafety` continua valendo.
- **Limites por execução:**
  - `maxSteps` (sugestão: 4);
  - `modelSettings.timeout` (`totalMs`, `stepMs`);
  - `maxOutputTokens`;
  - teto de chamadas de ferramenta contado no próprio `beforeToolCall`;
  - consumo de tokens somado pela Yui a partir do `usage`, com teto diário.
- **Alternativa A,** se a recomendada não bastar: usar a pausa nativa com um adaptador `WorkflowsStorage` sobre o SQLite da Yui. Fica registrada como opção, não como plano.

## 7. Riscos de segurança

1. **Laço de vários passos:** o resultado volta ao modelo. Só o dono, só no app no começo, com lista fechada; o público continua com um passo só (decisão da Liz).
2. **Telemetria do Mastra ligada por padrão:** PostHog, `us.posthog.com`, com hash do hostname. Conferido no código instalado: só desliga com `MASTRA_TELEMETRY_DISABLED`. Já houve relato de envio mesmo com a variável (issue fechada sem solução). Definir a variável no `.env` **e** no código antes de importar o Mastra, e bloquear o domínio no arquivo hosts do notebook (decisão do dono, §9).
3. **Cadeia de suprimentos:** em 16/06/2026 um mantenedor do Mastra caiu em phishing e foram publicados 116 pacotes com `postinstall` que roubava credenciais. A `@mastra/core@1.42.1` (publicada em 17/06) estava entre eles e **hoje não existe mais no npm** (conferido: 404). Mitigação: versão fixa, `--ignore-scripts`, atualização só com revisão, e a regra atual do atualizador (package-lock só do registro oficial, com hash forte).
4. **Partes do Mastra que não devem entrar:**
   - `@mastra/server`/`deployer`: aviso alto de prototype pollution (GHSA-8982-g8xm-3x5h, 12/10/2026);
   - `MCPServer` sem `validateToken`: aceita qualquer token;
   - `@mastra/mcp`: puxa `tsx`/`esbuild`.
5. **Memória envenenada:** um texto externo induzindo a gravar memória falsa. Regra da §5.3: só o dono autenticado grava a memória permanente dele.
6. **Dois processos sobre os mesmos dados:** perda de escrita (sql.js) e quebra da auditoria encadeada. Por isso um dono por banco e um gravador da auditoria.
7. **YouTube Live:** canal público, a lista fechada não pode depender do `enforce` (a produção está em `observe`).
8. **Novo canal local (WebSocket):** só em `127.0.0.1`, com segredo, recusando cabeçalhos de proxy, no padrão do `localChannel.js`. Nunca expor pelo `tailscale serve`.

**Acrescentados na revisão da Liz (17/11/2026):**

9. **Injeção de prompt pelo resultado de ferramenta** em execuções de vários passos: o resultado vai embrulhado como dado externo, passa pelo `llmSafety` e cada ferramenta seguinte passa de novo pela política.
10. **Corrida entre aprovação e execução (TOCTOU):** executar com os parâmetros congelados no ticket, recalcular o hash na hora (`consume()` já faz isso) e consultar a política de novo imediatamente antes de executar.
11. **Execução duplicada depois de falha ou reinício:** estados persistidos e regra "no máximo uma vez" (§6.2).
12. **Falha do `policyEngine`:** sempre bloqueio, nunca autorização.
13. **Modo `observe`:** não pode desligar a proteção efetiva das ferramentas do Mastra.
14. **Nenhuma ferramenta contorna o executor e a política central da Yui:** as ferramentas do Mastra são só invólucros do executor central; um teste confere que nenhuma chama a implementação direto.
15. **Telemetria e dependências (reforço):** além da variável e do bloqueio no hosts, um teste confere que não há comunicação com o serviço de telemetria (rede interceptada durante a suíte), e as dependências transitivas são revisadas a cada troca de versão (lista completa comparada com a anterior).

## 8. Recomendação final

1. **Seguir a proposta do cérebro único com os ajustes da Liz.** A Yui é preservada; o trabalho é extrair do `llmHandler` e cortar o acoplamento da §3.
2. **Adotar o Mastra só como motor 1 opcional,** pelo encaixe da §6.2:
   - só `@mastra/core`, em versão fixa;
   - sem memória, sem armazenamento, sem servidor, sem CLI e sem roteador de provedores;
   - telemetria desligada;
   - toda ferramenta passando pelo `policyEngine`;
   - aprovação e estado das execuções na Yui;
   - liberado só no app do dono e atrás de chave.
   O teste longo no notebook foi feito (§2.4): sem vazamento, cerca de +240 MB em uso. Usar o **agente solto**, sem instância `Mastra`, e carregar o Mastra só no primeiro uso do motor 1.
3. **Não adotar o OpenClaw nem o Letta como software.** Usar o OpenClaw para desenhar o contrato canal ↔ cérebro e o Letta para a memória v2.
4. **Trocar o `sql.js` por SQLite em arquivo com WAL** antes de separar os processos (ou, no mínimo, garantir um dono por banco antes).
5. **Ordem:** a da §6.1. Nada disso muda a Yui pública até a etapa 6.

## 9. Decisões do dono (17/11/2026)

| # | Pergunta | Decisão | O que muda |
|---|---|---|---|
| 1 | Mastra como motor 1 opcional, nas condições da §8 | **Aprovado, mas só liga depois do teste longo de RAM no notebook** | Requisito cumprido em 17/11/2026 (§2.4). O motor 1 entra na etapa 4 da §6.1, como agente solto |
| 2 | Onde fica o estado das execuções pausadas | **Na Yui, com o Mastra sem estado** | Vale o encaixe da §6.2; a alternativa A fica descartada por ora |
| 3 | Qual SQLite substitui o `sql.js` | **`node:sqlite`** | Sem dependência nova; atrás de uma camada fina para trocar fácil se a API mudar (ainda dá ExperimentalWarning no Node 24.14) |
| 4 | Troca do banco antes ou depois de separar o cérebro | **Antes de separar** | A etapa 2 da §6.1 (dados) vem antes da etapa 3 (processo YuiCerebro) |
| 5 | Teste longo do Mastra | **Autorizado no notebook**, em pasta isolada fora de `C:\Yui`, com `--ignore-scripts`, telemetria desligada e modelo falso local; a pasta é apagada no fim; a Yui não é tocada | **Feito em 17/11/2026** (§2.4): sem vazamento; pasta apagada; a Yui não foi tocada |
| 6 | Limites do motor de vários passos | **Definir no piloto** | Nos testes vale o conservador (4 passos, 60 s, 8 mil tokens por execução, 150 mil por dia); os números finais saem das medições do piloto |
| 7 | Contrato canal ↔ cérebro | **WebSocket local** (`127.0.0.1`, com segredo, nos dois sentidos) | Confirma a §6.1, etapa 3 |
| 8 | Telemetria do Mastra | **Variável `MASTRA_TELEMETRY_DISABLED` + bloqueio de `us.posthog.com` no arquivo hosts do notebook** | O firewall do Windows 10 não bloqueia por nome; o bloqueio vale para a máquina toda e entra junto com o motor 1 |

**Revisão da Liz (17/11/2026):** análise **aprovada com ajustes**, já incorporados (§6.1, §6.2, §7 e §2.4). A etapa 1 está autorizada. Banco, separação dos processos e Mastra só depois de apresentar os resultados da etapa anterior e validar os critérios.

## 10. Fontes

**Mastra:**
- registro npm: https://registry.npmjs.org/@mastra/core/latest
- agentes e laço: https://mastra.ai/reference/agents/generate.md · https://mastra.ai/docs/agents/using-tools.md · https://mastra.ai/blog/introducing-tool-hooks
- aprovação humana e pausa: https://mastra.ai/docs/agents/human-in-the-loop.md · https://mastra.ai/docs/workflows/suspend-and-resume.md
- armazenamento e memória: https://mastra.ai/docs/storage.md · https://mastra.ai/docs/memory/overview.md
- modelos: https://mastra.ai/models.md
- telemetria: https://mastra.ai/reference/cli/mastra · https://github.com/mastra-ai/mastra/issues/7813
- segurança e cadeia de suprimentos: https://github.com/mastra-ai/mastra/security/advisories/GHSA-8982-g8xm-3x5h · https://github.com/mastra-ai/mastra/issues/18061 · https://github.com/mastra-ai/mastra/issues/18048
- RAM: https://github.com/mastra-ai/mastra/issues/17738 · https://github.com/mastra-ai/mastra/issues/26160

**OpenClaw:**
- projeto e instalação: https://github.com/openclaw/openclaw · https://docs.openclaw.ai/install
- arquitetura e protocolo: https://docs.openclaw.ai/concepts/architecture · https://docs.openclaw.ai/gateway/protocol/handshake
- canais e sessões: https://docs.openclaw.ai/plugins/sdk-channel-plugins · https://docs.openclaw.ai/concepts/session · https://docs.openclaw.ai/channels/pairing
- segurança: https://docs.openclaw.ai/gateway/security · https://docs.openclaw.ai/tools/exec-approvals · https://github.com/advisories/GHSA-g8p2-7wf7-98mq · https://github.com/advisories/GHSA-g55j-c2v4-pjcg · https://censys.com/?p=3946 · https://github.com/jgamblin/OpenClawCVEs/

**Letta:**
- projeto e mudança de rumo: https://github.com/letta-ai/letta · https://www.letta.com/blog/our-next-phase/
- memória: https://docs.letta.com/v1-sdk/memory/memory-blocks/index.md · https://docs.letta.com/v1-sdk/memory/shared-memory/index.md · https://docs.letta.com/concepts/memfs/index.md · https://docs.letta.com/guides/core-concepts/messages/compaction/
- base teórica (MemGPT): https://arxiv.org/html/2310.08560v2

**Medições locais:** os scripts (grafo de imports e medição do Mastra) ficaram na pasta temporária da sessão e não fazem parte do repositório. Se for preciso repetir, a Alice os recria.
