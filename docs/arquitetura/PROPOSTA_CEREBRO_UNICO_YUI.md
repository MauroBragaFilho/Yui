# Proposta: cérebro único da Yui (Discord, app, PC e YouTube Live)

> Ideia de 17/11/2026, registrada a pedido do dono. **Nada daqui está implementado.** As decisões da §9 foram tomadas pelo dono em 17/11/2026; as da §10 continuam em aberto. A §12 compara esta proposta com a da Liz (Mastra, OpenClaw e Letta) e traz perguntas para ela. A §13 registra a aprovação conceitual da Liz e os ajustes dela; a análise técnica que ela pediu está em `docs/relatorios/ANALISE_COMPARATIVA_CEREBRO_YUI.md`. Parte do estado real do código (`docs/historico/ARQUITETURA_ATUAL.md`), da arquitetura já proposta (`docs/historico/ARQUITETURA_PROPOSTA.md`) e das fases (`docs/historico/PROPOSTA_FASES_YUI_UNIFICADA.md`); onde muda o que estava planejado, isso está dito na §11.

## 1. A ideia

Um **cérebro único da Yui** (personalidade, memória, política e ferramentas) rodando como agente próprio, separado do bot do Discord. O Discord, o app do celular, um programa no PC e um bot novo de **YouTube Live** passam a ser só os canais por onde ela ouve e fala. É a mesma Yui em todos eles: mesma personalidade (com o tom de cada lugar), mesmas funções (as que fazem sentido em cada canal) e a mesma memória do dono.

O bot de YouTube Live entra nas lives que o dono mandar para ela e conversa no chat.

## 2. O que já existe

- **`src/core` já é quase esse cérebro:** personalidade por contexto (`src/core/persona.js` e `persona/*.md`), memória (`src/core/memory`), motor de política com origens e matriz de permissões (`src/core/security/policyEngine.js`, `permissionMatrix.js`), agente com ferramentas (`src/core/agent/{agent,tools}.js`) e a API `/v1/chat`, `/v1/agent` e `/v1/agent/confirm` (`src/core/api/server.js`).
- **O app do celular já conversa com o Core:** a tela de chat chama `POST /v1/agent` (`apps/yui-app/src/api/client.ts`).
- **A arquitetura proposta já desenha isso:** em `docs/historico/ARQUITETURA_PROPOSTA.md` §2, as interfaces são clientes finos e o Core fica no centro.
- **As personalidades já estão separadas por contexto:** `yui-personalidade.md` (dono: DM, app), `yui-publica.md` (Discord público), `yui-voz.md` (voz) e `yui-dev.md` (código).
- **O motor do YouTube já usa a API do YouTube** (`src/engines/youtube`, `YOUTUBE_API_KEY`), só para leitura.

## 3. Por que hoje ela é "quase" um agente

- **O Discord não usa o agente do Core.** Responde por um caminho próprio no `src/handlers/llmHandler.js` (4.594 linhas em 17/11/2026), com ferramentas próprias em `src/data/mcp_tools.json` e as pré-rotas por código (Portas L, M, B, I, A, N/R).
- **O Core arrasta o Discord junto.** Com o backend padrão `AI_BACKEND=legacy-chain`, o `src/core/ai/manager.js` importa o próprio `llmHandler.js` (discord.js, TTS, rádio, GTA).
- **Tudo roda num processo só:** bot, API, Gateway e agendador (`docs/historico/ARQUITETURA_ATUAL.md` §5).
- **Resultado:** hoje existem duas Yuis, a do Discord (completa) e a do app (mais limitada, com as ferramentas do Agent do Core).

## 4. Arquitetura alvo

```
 Bot Discord     Bot YouTube Live     App celular     Programa PC
 (adaptador)     (adaptador novo)     (yui-app)       (Desktop)
      └───────────────┴─────────┬─────────┴──────────────┘
                                ▼  pedido: quem fala, de onde, texto, o que este canal sabe fazer
                ┌──────── YUI CÉREBRO (processo próprio) ────────┐
                │ personalidade (persona/*.md)                   │
                │ memória (dono: permanente / outros: temporária)│
                │ política (quem pode o quê, por origem)         │
                │ laço do agente + IA via Gateway / OmniRoute    │
                └───────────────────────┬────────────────────────┘
                                        ▼
                    Sistemas da Yui expostos como ferramentas
          (música/downloads, GTA, lembretes, BDS, busca, imagem…)
```

### 4.1 Contrato único entre canal e cérebro

Todo canal fala com o cérebro do mesmo jeito.

**Pedido (canal → cérebro):**
- `canal`: `discord_dm`, `discord_guild`, `app`, `pc` ou `youtube_live`;
- `pessoa`: o identificador que o canal conferiu (id do Discord, sessão do app, canal do YouTube). O **papel** (dono, membro, público) é decidido pelo cérebro a partir disso, nunca pelo texto da mensagem;
- `conversa`: id da conversa, para o contexto;
- `texto` e `anexos`;
- `capacidades`: a lista do que aquele canal sabe executar (ex.: `discord.voz.entrar`, `discord.dm.enviar`, `youtube.chat.enviar`).

**Resposta (cérebro → canal):**
- `texto`, já no tamanho do canal (o YouTube corta em 200 caracteres; o Discord divide em várias mensagens);
- `acoes`: o que o canal deve executar (ex.: entrar na call), com o resultado voltando ao cérebro;
- `confirmacao`: quando a política pede aprovação antes de agir.

**Transporte (sugestão):** cada adaptador abre uma conexão local (WebSocket ou HTTP em `127.0.0.1`, com segredo, no mesmo padrão do canal local de aprovação em `src/core/security/localChannel.js`) e recebe por ela também o que o cérebro quiser mandar sem ter sido chamado: lembrete na hora, alerta, comentário espontâneo na live. Assim o adaptador não precisa abrir porta.

### 4.2 Dois tipos de ferramenta

| Tipo | Quem executa | Exemplos |
|---|---|---|
| **Do cérebro** | O próprio cérebro, em qualquer canal | busca na web, imagem, GTA Online, Steam, câmbio, informações de jogo, lembretes, BDS, memória, downloads (a entrega muda conforme o canal) |
| **Do canal** | Só o adaptador daquele canal | entrar e sair da call, rádio, voz na call, automod, menus do Discord; escrever no chat da live |

O cérebro decide ("entra na call") e o adaptador do Discord executa. Num canal que não tem a capacidade (YouTube, app), a ferramenta nem aparece para o modelo.

### 4.3 Sistemas expostos como servidor MCP (etapa opcional)

Para ligar o agente aos sistemas sem depender do código do agente, os sistemas da Yui podem ser expostos como um **servidor MCP** (padrão aberto de ferramentas para agentes). Assim o agente pode ser trocado ou reescrito sem refazer as funções. Condições: só por `stdio` ou `127.0.0.1`, e toda chamada passando pelo motor de política, como qualquer outra origem.

## 5. Uma personalidade, vários tons

| Canal | Arquivo | Observações |
|---|---|---|
| Dono no app, no PC ou na DM | `persona/yui-personalidade.md` | memória pessoal permanente |
| Discord público | `persona/yui-publica.md` | sem mudança |
| Voz | `persona/yui-voz.md` | sem mudança |
| YouTube Live | `persona/yui-publica.md` + regras de chat ao vivo | respostas de até 200 caracteres, sem listas, sem links, uma ideia por mensagem; mesma regra de não se dizer IA (§7.3) |

## 6. Processo próprio do cérebro (decisão: já, no notebook)

### 6.1 O que fica em cada processo

| Processo (tarefa do Agendador) | O que roda |
|---|---|
| **YuiCerebro** (novo) | Core (persona, memória, política, agente, ferramentas), Yui API (`:3939`, que o app já usa) e Yui Gateway (`:20130`) |
| **YuiBot** (o atual) | cliente do Discord como adaptador, agendador e motores (GTA, Newswire, YouTube, Twitch), voz, rádio e moderação |
| **YuiYouTubeLive** (novo, na etapa 4) | adaptador do YouTube Live |

### 6.2 Um dono por banco (obrigatório antes de separar)

Dois processos sobre a mesma pasta de bancos **perdem escritas**: o sql.js guarda o banco em memória e regrava o arquivo inteiro (`docs/historico/ARQUITETURA_ATUAL.md` §7, item 7). Por isso cada banco ou arquivo de estado tem **um único processo dono**, e os outros pedem pela API:

- **Memória e contexto** (`memory-personal.db`, `memory-discord.db`, `memory-context*.db`, `core.db`): dono é o cérebro. Enquanto o Discord ainda usar o `llmHandler`, as chamadas de memória dele (`buildMemoryBlock`, `captureFromUserText` e afins) passam a ir ao cérebro pela API local.
- **Lembretes** (`database/lembretes.json`): dono é o cérebro. Na hora do lembrete, o cérebro pede ao adaptador do Discord (ou ao app) que avise o dono: é uma ação do canal.
- **Auditoria** (`logs/core-audit.jsonl`): o hash encadeado (`seq`, `prev_hash`) quebra se dois processos gravarem no mesmo arquivo. Ou só o cérebro grava (os outros mandam o evento para ele), ou cada processo tem o seu arquivo encadeado.
- **Bancos dos motores** (`social-youtube.db`, `social-twitch.db` e os do GTA): continuam com o YuiBot.

### 6.3 Operação no notebook

- **RAM:** o notebook tem 4 GB. Medir o processo único de hoje antes (o relatório diário de saúde já mostra a RAM) e os dois processos depois. Se a soma apertar, voltar ao processo único pela chave da §6.4.
- **Atualizador** (`scripts/atualizar-yui.ps1`): passa a reiniciar as duas tarefas, conferir a subida das duas (o cérebro pelo `/v1/health`, o bot pelo login do Discord) e voltar a versão das duas se uma falhar.
- **Watchdog** (`scripts/supervisor-yui.ps1`, tarefa `YuiWatchdog`): passa a vigiar as duas, religando só a que travou, sem criar segunda instância.
- **Cérebro fora do ar:** o adaptador do Discord não pode cair junto. Responde com uma frase curta ("já volto") ou usa o caminho antigo enquanto ele existir.

### 6.4 Volta atrás

Uma chave no `.env` (nome sugerido: `YUI_CEREBRO_EXTERNO=false`) faz tudo voltar a rodar no processo único, como hoje. Ela fica até o cérebro separado rodar 7 dias sem intervenção.

## 7. Bot de YouTube Live

### 7.1 Como funciona

1. O dono manda o link pelo Discord ou pelo app: "Yui, entra nessa live: <link>". Só o dono, só por esses canais.
2. O adaptador acha o chat da live (`liveStreamingDetails.activeLiveChatId` do vídeo) e passa a ler as mensagens, respeitando o intervalo que a própria API devolve (`pollingIntervalMillis`).
3. A Yui responde quando a chamam ("Yui", "@Yui") e também **puxa assunto de vez em quando** (decisão do dono, §9).
4. Sai sozinha quando a live acaba, ou quando o dono mandar ("sai da live", "fica quieta").

### 7.2 Regras para puxar assunto

O dono escolheu que ela também comenta sem ser chamada. Para isso não virar spam nem estourar a cota:
- só quando o chat estiver ativo (outras pessoas falaram há pouco);
- nunca duas mensagens espontâneas dela seguidas sem alguém falar no meio;
- intervalo mínimo entre comentários espontâneos e teto por live (valores na §10);
- assunto a partir do título da live e das últimas mensagens; nada polêmico, nada de link, nada repetido;
- respeitar o modo lento da live; se for removida, silenciada ou banida, para e avisa o dono;
- "fica quieta" do dono desliga os comentários espontâneos e deixa só as respostas.

### 7.3 Não se dizer IA (decisão do dono: mesma regra do Discord)

Vale a regra de `persona/yui-publica.md`: não diz que é IA, bot ou programa e também **nunca afirma ser humana** nem inventa corpo, família ou vivências. Se perguntarem, responde como a Yui, com bom humor, e volta ao assunto.

**Risco registrado:** numa live de outra pessoa, uma conta que comenta sozinha e não se apresenta como bot pode ser removida ou banida pelo dono da live, e o próprio YouTube pode tratar como spam. As regras da §7.2 reduzem o risco; não o eliminam.

### 7.4 Segurança

- **O chat da live é o lugar mais hostil:** qualquer pessoa escreve ali e pode tentar mandar a Yui fazer algo. Nova origem `YOUTUBE_LIVE` na matriz (hoje existem `LOCAL_PC`, `REMOTE`, `DISCORD_DM` e `DISCORD_GUILD`).
- **Todo mundo no chat é público, inclusive o dono.** Ordens do dono só valem pelo Discord ou pelo app.
- **Só conversa e ferramentas de leitura** (ex.: GTA Online, informações de jogo). Nada de download, memória permanente, lembrete, BDS ou ação com efeito. A memória da live é temporária e some quando ela sai.
- **A lista fechada fica no próprio cérebro, para essa origem**, e não depende do modo do motor: a produção está em `YUI_POLICY_MODE=observe` (`docs/historico/PLANO_ATIVACAO_ENFORCE.md`), que só registra e não bloqueia.
- Mensagens com link, ofensa ou tentativa de instrução não viram resposta; reaproveitar o `src/handlers/llmSafety.js`.

### 7.5 Conta e cota

- **Conta própria:** para escrever no chat é preciso um canal da Yui no YouTube e login OAuth. A `YOUTUBE_API_KEY` atual só lê. O token fica em `secrets/`, fora do Git, e roda uma instância por token (como no Discord).
- **Cota da API:** cada leitura do chat e cada mensagem enviada gastam cota diária do projeto Google, e enviar gasta mais que ler (conferir os custos na documentação antes). Ler a cada poucos segundos e comentar sozinha numa live longa pode estourar. Medir na primeira live; perto do limite, para de puxar assunto e depois lê menos.

## 8. Etapas (com as decisões aplicadas)

| # | Etapa | Feito quando |
|---|---|---|
| 1 | **Contrato e donos dos dados:** fechar o formato da §4.1 e decidir o dono de cada banco e arquivo (§6.2), com teste | Teste que prova que dois processos não gravam o mesmo banco |
| 2 | **Cérebro em processo próprio no notebook:** tarefa `YuiCerebro`; Discord ainda no caminho antigo, mas memória, lembretes e auditoria via cérebro; atualizador e watchdog cobrindo as duas tarefas; chave de volta | 7 dias sem intervenção e RAM medida antes e depois |
| 3 | **Piloto no app do celular:** levar ao cérebro as funções que não dependem do Discord (as Portas do `llmHandler` e as ferramentas do `mcp_tools.json` que forem do cérebro), com a persona pessoal; o app vira a "Yui completa" do dono | As tarefas que o dono faz pela DM do Discord funcionam pelo app, com as suítes atuais verdes |
| 4 | **YouTube Live:** adaptador novo, origem `YOUTUBE_LIVE`, regras da §7 | Uma live real acompanhada do começo ao fim, sem banimento e dentro da cota |
| 5 | **Discord migra para o cérebro:** função por função, atrás de chave, mantendo o `legacy-chain` até a paridade (R10) | Suítes atuais verdes com o Discord passando pelo cérebro; `llmHandler` só como adaptador |
| 6 | **Programa no PC:** cliente do mesmo contrato (forma em aberto, §10) | O dono conversa pelo PC com a mesma Yui do app |
| 7 | **(Opcional) Servidor MCP** dos sistemas da Yui (§4.3) | Um cliente MCP local usa as ferramentas passando pela política |

## 9. Decisões do dono (17/11/2026)

| Pergunta | Decisão | Consequência |
|---|---|---|
| No YouTube, quando ela fala? | **Quando chamada e também puxa assunto** | Regras da §7.2; mais cota e mais risco de parecer spam |
| No YouTube, ela assume que é bot? | **Mesma regra do Discord:** não se diz IA (e nunca se diz humana) | Risco registrado na §7.3 |
| Quando o cérebro vira processo separado? | **Já, no notebook** | Etapa 2 vem antes do piloto; exige a §6.2 e a medição de RAM da §6.3 |
| Qual canal é o piloto? | **App do celular** | Etapa 3; exige levar as ferramentas com efeito do dono para o cérebro, sob a política |

## 10. Ainda em aberto

1. Nome do processo e da tarefa (sugestão: Yui Cérebro, `YuiCerebro`).
2. Valores das regras de puxar assunto: intervalo mínimo e teto por live.
3. Quais ferramentas de leitura entram no YouTube.
4. Criar o canal da Yui no YouTube e o projeto Google com OAuth (passo do dono).
5. Forma do programa no PC: a Yui Desktop guardada na pasta do Jarvis, o app web numa janela, ou outra.
6. Se a etapa 7 (MCP) entra.

## 11. Relação com o plano existente

- **Adianta a Fase 6 / R10** (core unificado), que a `docs/historico/PROPOSTA_FASES_YUI_UNIFICADA.md` trata como a mais arriscada. A mitigação é a mesma de lá: atrás de chave, com as suítes atuais verdes e o `legacy-chain` até a paridade.
- **Processo próprio já no notebook** contraria a nota da `docs/historico/ARQUITETURA_PROPOSTA.md` §6 ("separar só se a medição mostrar necessidade"). O dono decidiu separar agora; a medição de RAM da §6.3 e a chave da §6.4 cobrem o risco.
- **Os sete itens do foco de 10/11/2026** (estabilidade no notebook) já estão feitos ou encaminhados (`PROPOSTA_FASES_YUI_UNIFICADA.md` §1.1), então esta proposta não passa na frente deles.
- **Segue a regra herdada do Jarvis:** o bot exposto e o agente que executa não dividem processo.
- **Motor de política:** o YouTube não depende do `enforce` estar ligado (§7.4). As ações com efeito do dono no app (etapa 3) seguem a matriz e o `docs/historico/PLANO_ATIVACAO_ENFORCE.md`.

## 12. Comparação com a proposta da Liz (17/11/2026)

**Resumo da proposta da Liz:** não começar do zero nem trocar a Yui por outro projeto. Usar o **Mastra** como motor do agente, de forma modular; o **OpenClaw** como referência de gateway e comunicação entre plataformas; o **Letta** como referência de memória e identidade. Manter Node.js/TypeScript, usar Fastify e SQLite no começo. O backend continua responsável por autenticação, isolamento de memória, permissões e aprovações, e o modelo nunca concede permissão a si mesmo. Antes de passar para a Alice, fazer uma análise comparativa de código entre a Yui e os três projetos.

### 12.1 Onde as duas propostas concordam

- Evoluir a Yui atual, sem reconstruir nem substituir por outro projeto.
- Um cérebro independente dos canais, com personalidade e memória compartilhadas.
- A autoridade fica no backend (política, aprovação, memória); o modelo nunca concede permissão a si mesmo.
- Analisar antes de implementar.

### 12.2 O que a proposta da Liz acrescenta

- **Motor de agente pronto (Mastra)** em vez de só evoluir o laço próprio. O Mastra traz fluxos de vários passos, pausa e retomada (combina com a aprovação), cliente e servidor MCP e roda como biblioteca em Node.
- **OpenClaw como referência** de sessões, canais e pareamento de dispositivos, útil para fechar o contrato da §4.1.
- **Letta como referência** de memória e identidade que persistem entre sessões, útil para a memória v2 (R11).

### 12.3 Pontos de atenção, a partir do código atual

1. **O agente atual é de um passo de propósito.** `src/core/agent/agent.js` executa uma ferramenta por turno, e o resultado nunca volta ao modelo para ele decidir outra ação. Isso bloqueia cadeias de injeção de prompt. Mastra, OpenClaw e Letta trabalham em laço: o resultado volta ao modelo, que decide o próximo passo. Adotar o Mastra é decidir onde afrouxar essa garantia. Sugestão: vários passos só para o dono (app, DM, PC), com lista fechada de ferramentas; um passo só nas origens públicas (servidores do Discord, YouTube Live).
2. **A Yui já tem as peças de autoridade.** Motor de política `allow/ask/deny/observe` com aprovação local e auditoria encadeada (`src/core/security`, `src/core/audit.js`), Gateway próprio com failover e o OmniRoute, persona por contexto, memória com retenção (dono permanente, Discord 30 dias). O Mastra entra **atrás** delas: toda ferramenta dele chama o `policyEngine`; o modelo só fala com o Yui Gateway, que já aplica a lista de hosts `YUI_AI_BASEURL_HOSTS`; a memória do Mastra fica desligada ou ligada a um adaptador da memória da Yui, para não existirem duas memórias com regras diferentes.
3. **Linguagem:** o `src/` é JavaScript ESM (231 arquivos, nenhum `.ts`); só o app é TypeScript. O Mastra funciona em JavaScript; migrar o backend para TypeScript não precisa entrar junto.
4. **Fastify:** a API atual usa o `http` do próprio Node (`src/core/api/server.js`), com proteção de rotas e de borda já testada (R12). Trocar o servidor não traz ganho para esta ideia e mexe em rotas protegidas. Sugestão: manter.
5. **SQLite:** a Yui já usa SQLite, pelo `sql.js` (banco em memória que regrava o arquivo inteiro). Com dois processos isso perde escritas (§6.2). Passar para SQLite em arquivo, com WAL (ex.: `node:sqlite`, que já vem no Node 24 do notebook, sem dependência nova), é o R06 e combina com o processo próprio do cérebro.
6. **Notebook de 4 GB e cadeia de dependências:** cada dependência grande pesa na RAM e passa pela regra recente do atualizador (package-lock só do registro oficial do npm, com hash forte). O Mastra entraria com versão fixa e RAM medida. O Letta não entra como serviço, só como referência de conceito, como a própria Liz sugere. Correção feita na análise: o servidor V1 dele (Python, com Postgres) foi aposentado em 2026, e o produto atual (Letta Code, em Node, com memória em arquivos versionados em git) mudou de rumo; mais um motivo para não depender dele.
7. **OpenClaw só como leitura.** É um agente com muito poder no computador por padrão e teve problemas de segurança bem divulgados em 2026 (instâncias expostas, skills de terceiros maliciosas): o oposto do "política antes de poder" da Yui. Não importar código nem skills dele.
8. **O que a proposta da Liz ainda não cobre:** o YouTube Live (canal público, origem própria, lista fechada, cota e conta, §7); as ferramentas que só o canal executa (voz, rádio e automod do Discord, §4.2); um dono por banco (§6.2); a produção em `YUI_POLICY_MODE=observe`; as decisões do dono de 17/11/2026 (§9).

### 12.4 Síntese sugerida

- **Base:** o cérebro, o contrato e as etapas desta proposta (§4 a §8).
- **Motor do agente plugável**, como o motor plugável já previsto na Fase 4: motor 0 é o laço atual de `src/core/agent`; motor 1 é o Mastra, testado no piloto do app (etapa 3), atrás de chave e só para o dono.
- **Fica com a Yui tudo que é autoridade:** política, aprovação, auditoria, memória e retenção, persona e Gateway.
- **OpenClaw e Letta como leitura:** para fechar o contrato canal ↔ cérebro (§4.1) e para a memória v2 (R11).
- **Análise comparativa**, como a Liz pediu, mas com escopo fechado: para cada peça da Yui (agente, política, memória, persona, API, Gateway, adaptadores), dizer se preserva, adapta ou troca pelo Mastra, com custo de RAM e de dependências. Entregue como documento, sem mudar código.

### 12.5 Perguntas para a Liz

1. O Mastra entra só como laço do agente (sem memória e sem provedores próprios) ou você vê ganho em usar a memória dele?
2. Como fica a aprovação: a pausa e retomada do Mastra conversando com o `approvalManager` da Yui, que exige aprovação crítica no próprio PC?
3. Onde aceitar o laço de vários passos (resultado volta ao modelo) e onde manter um passo só (§12.3, item 1)?
4. Do OpenClaw, que parte exatamente vale como ideia para o contrato canal ↔ cérebro?
5. Como a sua proposta trata o YouTube Live e as ferramentas que só o Discord executa?
6. A análise comparativa vai para a Alice como tarefa só de leitura, com entrega em documento?

## 13. Resposta da Liz: aprovação conceitual com ajustes (17/11/2026)

A Liz leu a §12 e aprovou a proposta **conceitualmente**, com os ajustes abaixo. Eles passam a valer sobre o resto do documento.

1. **Mastra:**
   - só como motor **opcional** de execução de vários passos;
   - sem a memória dele como fonte independente e sem o gerenciamento de provedores dele;
   - toda chamada de IA passa pelo Yui Gateway/OmniRoute;
   - o motor de política da Yui valida toda ferramenta que o Mastra executar.
2. **Aprovações:**
   - o Mastra pode pausar e retomar execuções, mas a autoridade de aprovação é só da Yui;
   - operação crítica exige aprovação no computador do dono;
   - a aprovação fica presa à operação exata, expira e não pode ser reutilizada;
   - o estado das execuções sobrevive a reinicializações.
3. **Segurança do agente:**
   - vários passos primeiro só no app do dono, depois na DM do dono e no Desktop;
   - Discord público e YouTube Live continuam com um passo só;
   - resultado externo é conteúdo não confiável, e cada ferramenta passa de novo pela política;
   - limites de passos, tempo e consumo.
4. **OpenClaw e Letta:**
   - OpenClaw: estudar Gateway, adaptadores, sessões, pareamento de dispositivos e comunicação nos dois sentidos, sem importar runtime, código ou skills;
   - Letta: estudar memória e identidade, sem colocar o servidor na infraestrutura agora.
5. **YouTube e Discord:**
   - o YouTube Live é um adaptador independente, com origem própria e só ferramentas públicas de leitura;
   - o chat não executa comando administrativo, nem quando a mensagem é do dono;
   - as ferramentas exclusivas do Discord continuam no adaptador do Discord;
   - toda execução devolve o resultado ao cérebro.
6. **Independência do cérebro:**
   - verificar a dependência do `AI_BACKEND=legacy-chain` com o `llmHandler.js`;
   - o YuiCerebro não pode depender de discord.js, TTS, rádio ou infraestrutura do Discord para subir;
   - o bot antigo continua funcionando durante a migração.
7. **Banco de dados:**
   - um único processo dono por banco;
   - avaliar a troca do `sql.js` por SQLite nativo com WAL;
   - garantir a integridade de memória, auditoria e tarefas pendentes;
   - testar a recuperação depois de falhas e reinicializações.
8. **Análise comparativa obrigatória antes de qualquer código:** Yui atual × Mastra × OpenClaw × Letta. Para cada componente da Yui: preservar, adaptar ou substituir, com arquivos, dependências, compatibilidade com JavaScript ESM, RAM estimada e medida, riscos, estratégia de integração e recomendação final.

**Feita em 17/11/2026:** `docs/relatorios/ANALISE_COMPARATIVA_CEREBRO_YUI.md`. A implementação só começa depois da revisão e aprovação dela pelo dono.

## 14. Novas decisões do Braga (17/11/2026, depois da etapa 1)

Elas mudam partes das §5, §7 e §9 e valem sobre elas:

1. **Yui proativa, "como um Jarvis, junto da Cortana do Halo".** Ela age sem ser chamada, dentro da política: acompanha tarefas autorizadas, percebe problemas, prepara informações e avisa por iniciativa própria. O cérebro passa a ter tarefas próprias (além de responder), sempre pelo mesmo motor de política e com auditoria.
2. **Uma persona só, sem as "duas faces".** A Yui tem a mesma interação com o Braga e com os outros usuários. O que continua diferente por pessoa é segurança, não personalidade: a memória do Braga é permanente e privada, a dos outros dura 30 dias, e ações com efeito são só do Braga. A unificação da persona muda o que o Discord público percebe, então entra numa etapa própria, com o Braga validando.
3. **IA: por enquanto, só o que está disponível no OmniRoute** (no notebook). IA local continua adiada.
4. **Sonho futuro (não é foco agora):** dar voz à Yui e colocá-la num aparelho no carro, para tocar música, conectar ao GPS e responder pelo carro, "literalmente como um Jarvis".
5. **Ponto em aberto:** a regra "não se diz IA" (que hoje vale em todas as personas) e a referência Jarvis/Cortana (que se assumem IAs) precisam ser conciliadas na unificação da persona.
