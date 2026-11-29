# Fase 0, área 4: skills, ferramentas, autonomia e segurança (relatório do agente de leitura, 25/11/2026)

Fonte: agente de auditoria somente leitura. Código lido em `.claude/worktrees/deploy-3` (igual ao `main` nessas áreas) e docs no `main`. Caminhos relativos à raiz do repositório. **Não confirmado** onde estiver escrito assim. Rascunho para consolidar em `docs/relatorios/AUDITORIA_FASE0_YUI_PERSONAL_AI.md`.

## 1. Carregador de skills (etapa 14)
- **Formato:** pasta com `SKILL.md` (agentskills.io). Lê `skills/`, `secrets/skills/` e `YUI_SKILLS_PASTAS` (`src/core/skills/carregador.js:73-89`). Campos aceitos: `name, description, license, compatibility, metadata, allowed-tools` (`:45`).
- **Validação** (`:138-180`, `:186-209`): nome igual ao da pasta, limites de tamanho, YAML mínimo próprio (`yaml.js`), recusa link simbólico, caminho fora da pasta e campo desconhecido; skill inválida vira aviso com motivo fixo.
- **Escolha** (`catalogo.js:48-68`): por palavras, sem IA; nome vale 3 pontos, descrição 1, limiar 4, mensagem de até 60 palavras, no máximo uma skill, desempate estável.
- **Injeção** (`integracao.js:232-266`): só com `YUI_SKILLS=true`, só dono, só conversa não pública, só mensagem dirigida à Yui; devolve a lista por código ou um bloco rotulado no prompt do passo (`src/cerebro/conversa.js:485`); o passo roda com `noTools` (`:489`); grava `skill.usada` na auditoria (`integracao.js:258`); `revisar` troca resposta com cara de chamada de ferramenta por texto seguro (`:260`).
- **Não faz:** executar `scripts/` ou `allowed-tools` (ignorados, `carregador.js:163-164`, `:204-206`), usar `assets/`, baixar ou instalar, dar ferramenta ou permissão à skill.
- **Leitor simples do Agent do app** (`src/core/skills.js:59`): ignora skills com `metadata`; também não executa nada (`agent.js:127-137`).

### O que falta para uma skill acionar um módulo JavaScript da própria Yui
- Registro de módulos no código, com ids numa lista fixa; a skill cita só o id, nunca um caminho (hoje não há esse campo).
- Permissão por skill: a matriz decide só por papel e origem; a linha `skills.use` existe (`permissionMatrix.js:59`) mas nada a consulta; faltariam linhas por módulo, com `modifies`.
- Validação de parâmetros: `validateArgs` (`tools.js:51-75`) só aceita texto e número, limite 200 (sem objeto nem lista).
- Timeout real: hoje `Promise.race` de 30 s que não cancela (`agent.js:30,87-100`); um módulo JS precisaria de `AbortSignal`, worker ou processo separado.
- Auditoria: reaproveitar `audit()` com skill, módulo e hash dos parâmetros. Aprovação: reaproveitar o ticket de `approvalManager.js` (ASK 120 s, CRITICAL 60 s).
- Ponto de encaixe: o caminho guardado `pedirFerramenta` (`motorAgente.js:80`) e `guardToolCall` (`discordGuard.js:109`), com o módulo em `LLM_TOOLS` (`:101-106`); trocar o retorno de `skillDoPasso` de "só bloco" para "bloco + pedido estruturado".

## 2. Ferramentas e autonomia
- **Discord:** `src/data/mcp_tools.json` tem 21 funções internas da Yui (não são servidores MCP), carregadas em `llmHandler.js:163`; a oferta ao modelo filtra por servidor (`:295`); o painel `/yui-ferramentas` liga e desliga por servidor (`mcpToolPanelHandler.js:153-156,175-187`); voz e `radio_voice_stt` vêm `defaultDisabled`.
- **Escolha e execução no Discord:** o modelo escolhe via JSON; `guardToolCall` roda em `llmHandler.js:2951`; depois a conferência `isToolDisabled` (`:3022`). Ninguém confirma, o toggle é o controle. **`guardToolCall` só conhece 4 ferramentas** (`download_audio`, `download_video`, `search_and_download_music`, `generate_image`; `discordGuard.js:101-106`); as outras 17 (`criar_lembrete`, `search_web`, `join_voice_call`...) não passam pelo motor.
- **Agent do app** (`POST /v1/agent`, `server.js:615`; `agent.js:105-180`): oferece só as ferramentas que o contexto pode usar; uma ferramenta por turno e o resultado nunca volta ao modelo (`agent.js:21-22`); `confirm` gera pendência de 2 min, uso único, só pelo mesmo usuário (`:170-176`, `:183`); CRITICAL gera ticket de 60 s aprovado só no PC via `yui-aprovar` (`:158-168`; `approvalManager.js:162-165`).
- **Ponte MCP externa:** `registerMcpTools` (`tools.js:370-391`) existe, mas o transporte não foi implementado (`:364-368`); só os testes a chamam.
- **Matriz × quatro níveis** (`permissionMatrix.js:31-79`; estados AUTO/ASK/CRITICAL/DENY; **não existe o estado "preparar"**):
  - Nível 1 (AUTO, não modifica): `memory.read_own`, `forget_item`, `write_own`, `chat.*`, `radio.*`, `dev.read_file_search`, `system.info`, `files.search`, `projects.open`, `commands.list`, `skills.use`, `bds.read`, `media.download`, `admin.reminders_edit`, `admin.discord_dm`, `admin.gateway_reset`, `job.publish/notify/data_cleanup/cleanup_files`; também `admin.guild_configure` e `admin.follow_social` (AUTO, delegam ao ManageGuild do handler).
  - Nível 2 (preparar): só como conceito em `dev/tarefas.js` (branch isolada e pacote de revisão), cujo executor é "não implementado" (`:435-443`).
  - Nível 3 (ASK): `memory.wipe_own`, `memory.admin_wipe_user`, `apps.open`, `admin.restart`, `admin.ia_rota_privada`, `admin.bot_config`, `bds.write`, `bds.delete`; `admin.ai_configure` e `bds.purge` no PC.
  - Nível 4 (CRITICAL): `dev.write_apply_diff`, `dev.run_terminal`, `commands.run` no PC, `admin.ban_user` em DM; `admin.ai_configure` e `bds.purge` são críticos no remoto. `job.maintenance` é AUTO só no PC.
- `YUI_READ_ONLY` (padrão `true`, `permissions.js:130-132`) vence tudo nos dois lados (`checkToolAccess` `:165`, `policyEngine.js:56`).

## 3. Tabela de capacidades

| Capacidade | Implementado | Publicado | Ligado em produção | Testado | Uso real provável |
|---|---|---|---|---|---|
| Skills por intenção | sim | sim | NÃO (`YUI_SKILLS=false`) | 37 + 28 testes, 31 mutações mortas | não |
| Ferramentas Discord | sim | sim | sim | parcial | sim (não confirmei por log) |
| Ferramentas do Agent (PC) | sim | sim | `YUI_TOOLS_PC_ENABLED=true` desde 16/11, mas read-only nega execute/write | `test:core-agent`, `test:readonly` | pouco |
| Ponte MCP externa | só a ponte | sim | não (sem transporte) | só nos testes | não |
| Aprovação de crítico | sim | sim | enforce desligado (observe, 17/11; não confirmei hoje) | `test:approvals`, `test:security`, `validar:enforce` 39/39 | improvável |
| Auditoria encadeada | sim | sim | sim | `test:audit` | sim |
| Limites de execução | parcial (30 s, 25 s, 12 passos) | sim | sim | parcial | sim |
| Isolamento por usuário | parcial (pendência por `userId`, memória por escopo) | sim | sim | sim | sim |
| Controle de computador | só `commands.run`/`apps.open`/`projects.open` por allowlist; sem mouse, teclado ou tela | sim | bloqueado por read-only | `test:core-agent` | não |
| Automação por script | `commands.run` (allowlist, sem shell) e terminal do Código | sim | read-only nega | `test:dev` | não |

## 4. Agent Core: o que existe de fato
- Loop multi-passo só no módulo Código: `dev/agent.js:95`, 12 passos (`dev/index.js:230`), aprovação por ação, cancelável, resultado marcado como dado (`dev/agent.js:189-191`).
- O agent comum é de **um passo, de propósito**: o contrato do motor limita a 1 pedido por turno e o Mastra não está implementado (`motorAgente.js:3-14,21,103`).
- Verificar resultado: só o pacote de revisão com testes previsto em `dev/tarefas.js`, sem executor; não há verificador independente.
- Recuperar tarefa interrompida: **não existe**. Pendências e tickets ficam num `Map` em RAM (`agent.js:31`; `approvalManager.js:51`) e se perdem no reinício; `dev/tarefas.js` só tem funções puras, sem persistência. Existe recuperação de lembretes e da pesquisa (`pesquisaRetomada.js`), não de tarefas.
- Agendamento: `jobGuard.js:218-238` e monitores, mas só notificam. RAG adiado (Fase 3, `PROPOSTA_FASES_YUI_UNIFICADA.md:78-81`).

## 5. Riscos e RAM
- **Skill com código:** executaria no processo com o token do Discord, `.env` e `secrets/`, sem sandbox (o plano já pede separar o bot exposto do agente que executa, `PROPOSTA:9`); o timeout atual não mata código em execução; `import()` em ESM não descarrega o módulo; skill de terceiros com campo extra é recusada (`campo_desconhecido`); a injeção pelo corpo da skill hoje é contida porque a skill não tem ferramentas (`RELATORIO_ETAPA14:96`) e deixaria de ser se ganhasse.
- **RAM de skills em texto:** desprezível (catálogo relido do disco a cada mensagem do dono, sem cache, `integracao.js:203,215`; tetos: 100 skills, 100 KB cada, corpo de ~5 mil tokens).
- **RAM de skills com módulo JS:** não medido; referência: supervisor 47 MB, cérebro 80 a 97 MB (`RELATORIO_ETAPA4:198-206`); um worker ou processo por skill custaria dezenas de MB (estimativa do agente). O notebook tem cerca de 1,3 GB livres, com alerta abaixo de 400 MB.
