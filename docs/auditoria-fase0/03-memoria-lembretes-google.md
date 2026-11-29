# Fase 0, área 3: memória, contexto, lembretes, tarefas e Google (relatório do agente de leitura, 25/11/2026)

Fonte: agente de auditoria somente leitura (HEAD ef2810c; não leu `.env` nem dados de produção). Caminhos relativos a `src/` salvo indicação. "Produção" vem do relato do dono; "usado" é inferência. Rascunho para consolidar em `docs/relatorios/AUDITORIA_FASE0_YUI_PERSONAL_AI.md`.

## 1. A memória de ponta a ponta
- **O que é gravado:** só por regex sobre a fala do próprio usuário, sem IA (`discordAdapter.js:74-78`): "meu nome é" (fact), "eu gosto/amo/adoro/prefiro/odeio" (preference), "lembra/guarda/anota que..." (note). Também `/yui-memoria lembrar` (nota, até 300 caracteres), `POST /v1/memory` (`server.js:673`) e o script de importação (só pela API; foi assim que os projetos do dono entraram). Voz e rádio nunca capturam. **Não há filtro de dado sensível** antes de gravar.
- **Quando:** depois da resposta do modelo, antes do envio (`llmHandler.js:4304-4305`); com o cérebro separado o bot grava pelo canal (`memory.remember`, `metodos.js:105`).
- **Onde:** dois bancos sql.js: `memory-personal.db` (dono em DM ou canal privado, `permissions.js:69-74`) e `memory-discord.db` (todo o resto, inclusive o dono em canal público).
- **Quem decide:** o código; o escopo vem de `ctx.memoryScope`, sem parâmetro para o modelo escolher outro banco (`store.js:52-58`); o cérebro remonta o contexto e ignora o papel que o bot disser (`metodos.js:43-56`).
- **Recuperação:** `recall` tokeniza a pergunta (palavras de 3+ letras), busca por LIKE e ordena por acertos×3 + importância + recência; devolve 8 itens (`store.js:124-153`), injetados como "dados, não instruções" (`discordAdapter.js:61-68`). Sem tokens úteis devolve as 8 mais importantes ou recentes sem relação com o assunto. Item de até 2000 caracteres (pior caso ~16 mil no prompt; o normal fica em 300 ou menos). Com bloco de memória o provedor anônimo é vetado (`conversa.js:583`).
- **Retenção:** dono permanente (`store.js:91`); outros `MEMORY_RETENTION_DAYS` (30 por padrão; 0 = permanente; `store.js:19-27`); limpeza às 05:30 UTC no cérebro (`lembretes.js:160-170`).
- **Achado 1 (bug de retenção):** `touchUser` só é chamado dentro de `remember` (`store.js:102,114`) e pelo handler `memory.touch` (`metodos.js:126`), que ninguém aciona. Quem conversa todo dia sem pedir "lembra que..." **não renova o prazo**: o prazo efetivo é de 30 dias desde a última gravação, ao contrário da doc ("renovada a cada interação"). O teste `test-core.js:70` só confere o prazo logo depois de gravar.
- **Achado 2 (divergência):** a doc (`ASSISTENTE_PESSOAL.md` §5) diz que `MEMORY_RETENTION_DAYS=0` "é o caso do notebook", enquanto o dono descreve 30 dias para os outros. Só o `.env` do notebook diz qual vale (não confirmado).
- **Isolamento:** tudo filtrado por `user_id`, não por servidor (a memória pública de uma pessoa vale em todos os servidores). Testes `test-core.js:58-81` cobrem dono em DM, dono em público, membro e outro membro; usuário bloqueado dá erro (`store.js:54`).
- **Ver, editar e apagar:** `/yui-memoria` (ver, lembrar, esquecer, apagar-tudo; só para a própria pessoa, `memoria.js:50-125`); por conversa (`chatIntents.js:47-94`): "o que você sabe de mim", "esquece a lembrança #3", "esquece que X"; "apagar tudo" pede confirmação em até 2 min guardada só em RAM (`chatIntents.js:11,97`); em canal público mostra só a contagem. **Não existe editar** (só gravar de novo ou apagar). O dono vê e apaga o conteúdo dos outros pelo painel e pelo `/yui-criador` (`store.js:241-267`; apagar exige confirmação do alvo, `adminWipe.js:222`; leitura auditada sem o texto). O apagar-tudo também remove o contexto por horas, mas **não** lembretes, listas, `src/data/historico.txt` (aviso em `memoria.js:25`) nem os backups.

## 2. As três camadas
- **Permanente (fatos):** `src/core/memory/store.js`.
- **Histórico da conversa atual:** buffer em RAM por canal (`llmHandler.js:569-578`: 500 fios, 300 caracteres por fala); com o cérebro separado o cérebro o guarda (`conversa.js:85-111`); perde-se ao reiniciar.
- **Contexto por horas:** `src/core/context/contextStore.js`; padrão desligado, escopo `owner`, TTL 6 h (1 a 48), 20 falas e 6000 caracteres (`:39-47`); um fio por pessoa por canal; bancos `memory-context*.db`; limpeza horária (`:763-776`). Se está ligado em produção: não confirmado.

## 3. Continuidade de relacionamento: NÃO existe
- Os tipos `project`, `decision` e `summary` existem no schema (`schemas.js:149`), mas **nenhum código grava ou lê por esses tipos** (só entram por API ou importação). Não há detecção de decisão contraditória, pergunta proativa de pendência nem resumo automático. Os "projetos" do dono foram importados à mão. A "continuação" do Google (`google.js:93`) é só o "e amanhã?" sobre a última consulta (10 min, em RAM).

## 4. Lembretes, tarefas e agenda
- **Por conversa:** lembretes (`reminders/assistant.js:23-37`; qualquer usuário cria os seus, `YUI_REMINDERS_ALL_USERS` ligado por padrão; aviso por DM; o dono cria para outra pessoa); recorrentes (diário, dias úteis, semanal, mensal; `when.js:131-136`); resumo do dia às 08:00 no fuso do dono (`morning.js`, `service.js:35-70`); ferramenta do modelo `criar_lembrete` (`llmHandler.js:3454`); listas pessoais (`listAssistant.js:28-45`, `listStore.js:13-19`) que servem de "tarefas" internas.
- **Google é leitura:** Agenda (`calendar.events.readonly`), Tarefas (`tasks.readonly`) e aniversários (`google/endpoints.js:115-119`, `agenda.js`, `tarefas.js`); só o dono, só em conversa privada; o portão exige rota privada validada ou a exceção `YUI_GOOGLE_SEM_ROTA_PRIVADA=true` (`portao.js:79-88`); Gmail travado.
- **Para criar eventos faltaria:** (1) trocar o escopo para `calendar.events` e refazer a autorização inteira (app de computador não tem consentimento incremental, `google-autorizar.mjs:7`; token de modo teste expira em 7 dias); (2) um módulo POST (hoje `cliente.js:2` é só GET, embora `http.js` já aceite método e corpo); (3) ação na matriz de políticas, confirmação pelo chat e auditoria (`YUI_READ_ONLY` vale por padrão); (4) ajustar portão e testes (hoje só com Google falso); (5) decidir a política do texto que passa pela IA em nuvem.

## 5. Tabela de capacidades

| Capacidade | Implementado | GitHub | Produção | Testado (tests/) | Usado |
|---|---|---|---|---|---|
| Memória pessoal | sim | sim | ligada | test-core, memperm, memoriaadmin | provável |
| Recuperação por assunto | só LIKE por palavra | sim | ligada | test-core | parcial |
| Projetos | só o tipo no schema, sem lógica | sim | importados à mão | importarmemoria (manual, fora do CI) | pouco |
| Preferências | só regex "eu gosto" | sim | ligada | test-llm-safety (parcial) | provável |
| Lembretes | sim | sim | ligado | reminders, remindersapi, entregalembretes | provável |
| Tarefas recorrentes | sim (lembrete com repetição) | sim | ligado | reminders | provável |
| Resumo diário | sim | sim | ligado | reminders (morning) | provável |
| Google leitura | sim | sim | ligado (token de teste) | google, googlecontinuacao, googleautorizar (Google falso) | provável, mas expira |
| Google escrita | não | não | não | não | não |
| Listas | sim | sim | padrão ligado | `test-lists.js` existe mas **fora do CI** (`run-ci.mjs` não lista `test:lists`) | não confirmado |
| Contexto por horas | sim | sim | não confirmado | context, contextnative | não confirmado |

## 6. Riscos
- **Privacidade:** `historico.txt` (`saveHistory: true`, `config/index.js:86`) grava prompt e resposta de todos **para sempre**, sem rotação nem apagamento (`llmHandler.js:1016-1031`); nem "esquece" nem "apagar tudo" o limpam. Os backups cifrados guardam 7 versões (`backup.js:403`) e mantêm memória já apagada. A captura não filtra dado sensível. Lembretes e listas sobrevivem ao apagar-tudo. Cada leitura da memória pessoal grava uma linha de auditoria (`store.js:151`, rotação a 10 MB × 5). Dados do Google ficam fora do contexto (`google.js:164`) e de provedor anônimo, mas com a exceção ligada passam pela IA em nuvem.
- **Crescimento e RAM (4 GB):** sem teto de linhas de memória por usuário (só 2000 caracteres por linha; a deduplicação olha só as últimas 500); o sql.js mantém o banco inteiro em RAM e regrava o arquivo inteiro a cada escrita (`db.js:417`); contexto sem teto de fios no disco (só TTL); listas até 512 KB por usuário, sem teto de usuários; `lembretes.json` até 512 KB. **`lembretes.json` e `listas/*.json` não entram no backup** (`backup.js:136`; só os `.db`). Hoje os bancos são pequenos (dezenas de KB no PC de desenvolvimento; não medido no notebook).
