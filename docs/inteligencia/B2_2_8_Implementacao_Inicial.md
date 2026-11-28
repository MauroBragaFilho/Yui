# B2.2 e B2.8. Registro central de ferramentas e testes estruturais (implementação inicial)

**Data:** 28/11/2026. **Base:** branch `b2-contratos` (docs B2.1 e B2.2). **Regra de ouro cumprida:** nada em produção mudou. O registro existe, valida e é testado; nenhum caminho de execução o consulta.

## O que foi feito

**B2.2, registro central** (`src/core/runtime/`, só metadados, sem nenhuma importação de fora da pasta):

| Arquivo | Papel |
|---|---|
| `toolDefinition.js` | `ToolDefinition` versionada e o validador (`validarDefinicao`, `validarEsquema`, `validarParametros`). |
| `registro.js` | `criarRegistro()` (valida e guarda cópia congelada), `consultar(id, versao?)`, `listar(filtro)`, `lacunas()`, `CATALOGO`, `registroPadrao()`. |
| `contratos.js` | Contratos da B2.1 como validadores puros (`RequestContext`, `InterpretResult`, `SecurityDecision`, `Authorization`, `ExecutionRequest`, `ExecutionResult`) e dois conferidores: `conferirPermissao` e `conferirAutorizacao`. |
| `ferramentas/*.js` | O catálogo: `agent`, `planos`, `mcp`, `radio`, `discord` (pré-rotas, comandos de barra, executores), `api` (rotas e jobs). `_ajuda.js` monta as declarações de forma curta. |

A definição tem: `id`, `version` (MAJOR.MINOR.PATCH), `description`, `riskClass` 1 a 7, `paramsSchema`, `reversibility`, `idempotent`, `sideEffects`, `operation`, `allowedChannels`, `roles`, `origin` (agent, planos, mcp, radio, discord, api, live), `requiredPermissions` (a ação da matriz de políticas), `confirmationPolicy`, `timeoutMs`, `enabled`, `scope.ownerOnly`, `dataClassification`, `auditLevel`, mais `fluxoCentral` e `acaoMatriz` (para o relatório de lacunas). O validador **rejeita**: sem classe, classe fora de 1 a 7, id inválido ou duplicado, versão inválida, esquema malformado, canal, papel ou origem desconhecidos, classes 5 a 7 sem confirmação e classe 1 que não é leitura.

**Catálogo: 120 ferramentas** (do inventário B2.2): 15 do Agent (inclui `skills.use` e a ponte MCP morta, desligada), 10 dos planos, 21 do `mcp_tools.json`, 13 do rádio (12 do JSON mais a pré-rota), 28 do Discord (pré-rotas, comandos de barra e executores), 7 da live, 26 da API (rotas que mudam estado e jobs). Todas as 7 classes aparecem (1: 44, 2: 35, 3: 16, 4: 8, 5: 7, 6: 8, 7: 2). Rotas HTTP, comandos de barra e jobs entram como **capacidades** (uma linha por grupo de ação da matriz), não uma por subcomando.

**`lacunas()`: 53 ferramentas** que executam hoje fora do fluxo central (classe 6: 1, classe 5: 2, classe 4: 1, classe 3: 5, classe 2: 22, classe 1: 22). 50 delas nem têm ação na matriz. As mais graves: `mcp.ponte` (código morto que nasceria sem política), memória "apagar tudo" por conversa e por `/yui-memoria`, `live.falar_chat`, `ia_automod` e `moderacao.automod` (ban sem o dono), `join_voice_call`, `radio_*`, `criar_lembrete`, `bds.*` do Agent e as 4 pré-rotas de escrita. O motivo de cada uma vem no próprio registro (`lacuna`).

**B2.8, testes estruturais** (`tests/test-b2-estrutura.js`, `npm run test:b2estrutura`, 65 verificações, registrado no `package.json` e em `SUITES`):

1. O registro valida todas as ferramentas reais; cada regra de rejeição tem o seu teste; o registro devolve cópia congelada.
2. **Cobertura que falha se alguém criar ferramenta sem registrar:** todas as 21 do `mcp_tools.json` e as 12 do `radioMCPTools.json` (nome, parâmetros e obrigatórios batem), as 11 do Agent registradas de verdade por `registerBuiltinTools`/`registerImageTool` (parâmetros, tipos, papel mínimo e confirmação batem com `tools.js`), as 10 dos planos (ação da matriz e parâmetros) e todo nome que o despachante do `llmHandler` compara (`toolData.tool === '...'`; `get_help` é apelido de `show_bot_menu`). Toda ação da matriz citada existe na matriz real.
3. Contratos: formas mínimas aceitas e variações inválidas recusadas (a interpretação nunca traz execução; `deny` nunca traz autorização; `confirm` exige a aprovação pedida).
4. **Permissão ausente é negada** (também papel, canal, bloqueio e ferramenta desligada); autorização ausente, de outra pessoa, ferramenta, versão ou parâmetros, expirada, ainda não válida ou já usada é negada.
5. **Falha de provedor e OmniRoute (Neon) fora:** com dublês (nenhuma chamada de rede, `fetch` e `axios` bloqueados), conexão recusada, DNS, tempo esgotado, 500, 429, 401 e resposta vazia ou inválida fazem o AI Manager cair, uma vez, para o gateway próprio; provedor não cadastrado e ausência de configuração idem; chamada privada nunca vai para a rota geral; o disjuntor abre com 3 falhas e libera uma prova.
6. **Idempotência do `approvalManager`:** o mesmo ticket não vale duas vezes (sequencial e simultâneo, exatamente 1 de 5), nem decide duas vezes, nem serve com outros parâmetros; tickets diferentes são independentes; expirado e inexistente são recusados; aprovação crítica só no PC e só o dono.
7. **Regra de ouro como teste:** nenhum arquivo de `src/` ou `scripts/` fora de `src/core/runtime` importa o runtime, e o runtime só importa a si mesmo (sem executor, disco, rede nem ambiente).

Rodados e verdes: `test:b2estrutura`, `test:security`, `test:approvals`, `test:routes`, `test:discordguard`, `test:jobguard`, `test:importgraph`, `test:perfisiaunidade`, `test:perfisiarota`, `test:gateway`. A suíte completa não foi rodada.

## O que é só metadado

Tudo. O catálogo descreve as ferramentas; o executor de cada uma continua onde sempre esteve (`tools.js`/`runAgent`, serviço de planos, `llmHandler`, `handleRadioMCPCall`, rotas, scheduler). Os validadores de `contratos.js` são puros e ninguém os chama em produção. As classes, a reversibilidade e a idempotência são as **propostas pela auditoria B2.2** (o código ainda não tem esses campos); o que o inventário marcou "não verificado" segue assim (por exemplo, a reversibilidade dos `YUI_COMMANDS`).

## O que NÃO muda em produção

- Nenhum arquivo de `src/` fora da pasta nova foi tocado; só foram acrescentadas uma linha no `package.json` e duas no `scripts/run-ci.mjs`.
- `llmHandler.js`, `mcpToolPanelHandler.js` e `mcp_tools.json` (CRLF) ficaram intactos.
- Nenhum default-deny foi ligado: ferramenta fora do registro continua executando como antes; `YUI_POLICY_MODE` continua `observe`; a fachada e o Security não existem ainda.
- Nenhum processo, porta, dependência ou chave nova.

## Próximos passos (B2.3, fachada)

1. **Fachada central** (`orquestrar`) chamando o registro apenas em **modo sombra**: para cada pedido, consultar a ferramenta, validar parâmetros (`validarParametros`) e comparar a decisão com a do fluxo antigo, só registrando divergência (coerente com a Fase B em `observe`).
2. Fechar as lacunas de maior risco antes de qualquer ativação: ligar as ações `memory.wipe_own` e `memory.forget_item` às rotas por conversa e a `/yui-memoria`; criar `live.speak` e `moderation.auto_ban` na matriz; remover ou registrar a ponte MCP; `gate` no ramo de skills.
3. Deixar o registro ser a fonte da oferta ao modelo (`mcp_tools.json` derivado) e da validação de `radio_*` e `ia_automod`, que hoje leem `toolData.args.x` sem esquema.
4. Transformar `conferirAutorizacao` na checagem real do `Runtime.execute`, com `toolVersion` e `idempotencyKey`, e persistir os tickets do `approvalManager` (hoje só em RAM).
5. Manter o teste de cobertura como trava: ferramenta nova sem entrada no registro quebra o CI.
