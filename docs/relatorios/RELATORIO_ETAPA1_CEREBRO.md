# Relatório da etapa 1: cérebro único da Yui

> 17/11/2026, Alice. Etapa autorizada pela Liz na aprovação da `docs/relatorios/ANALISE_COMPARATIVA_CEREBRO_YUI.md` (§6.1, item 1). **Nada foi commitado nem enviado ao `main`**, então a produção não foi tocada (lá, push no `main` = deploy).

## 1. O que a etapa pedia e o que foi feito

| Item autorizado | Feito | Como |
|---|---|---|
| Teste de grafo de imports na CI | Sim | `tests/test-core-import-graph.js` (13 testes), script `test:importgraph`, incluído na lista do `scripts/run-ci.mjs` |
| Pesquisa e `llmSafety` no Core | Sim | `researchAgent.js`, `searchIntent.js` e `llmSafety.js` movidos de `src/handlers/` para `src/core/ai/` (com `git mv`, conteúdo idêntico). Os caminhos antigos ficaram com uma linha que reexporta, então o Discord e os testes continuam importando como antes |
| TTS fora da subida da API | Sim | Os textos dos motivos da voz desligada foram para `src/services/tts/reasons.js` (módulo puro, sem imports). A API importa só esse arquivo; `src/services/tts/index.js` o reexporta. O serviço de voz em si só carrega na hora do uso |
| Core preparado para o Gateway, sem mudar o backend global | Sim | O Core não cita mais o `llmHandler`: a cadeia legada chega por uma **ponte** (`setLegacyBridge`) que o bot instala em `src/index.js`. Sem a ponte, o Core conversa pelo backend do cérebro (`gateway`). O padrão global continua `legacy-chain`, e o `AI_BACKEND` não foi tocado |

## 2. Arquivos modificados

| Arquivo | Mudança |
|---|---|
| `src/core/ai/manager.js` | Imports passam a ser `./researchAgent.js`, `./searchIntent.js` e `./llmSafety.js`. Novas funções `setLegacyBridge`, `hasLegacyBridge` e `loadLegacy`. O backend `legacy-chain` e a pesquisa do app (`loadLlm`) usam a ponte, não importam mais o bot. Comentários atualizados |
| `src/core/ai/researchAgent.js`, `searchIntent.js`, `llmSafety.js` | Movidos de `src/handlers/`, sem alteração |
| `src/handlers/researchAgent.js`, `searchIntent.js`, `llmSafety.js` | Agora só `export * from '../core/ai/<nome>.js';` |
| `src/index.js` | Importa `setLegacyBridge` e instala a ponte para `./handlers/llmHandler.js` (fim de linha CRLF preservado) |
| `src/services/tts/reasons.js` (novo) | Textos dos motivos da voz desligada e `describeTtsReason` |
| `src/services/tts/index.js` | O bloco dos textos saiu; reexporta `describeTtsReason` de `./reasons.js` (o `/yui-status` continua igual) |
| `src/core/api/integrations.js` | Importa `describeTtsReason` de `reasons.js` (CRLF preservado) |
| `tests/test-core-import-graph.js` (novo) | O teste do grafo e do comportamento com e sem a ponte (§4) |
| `package.json`, `scripts/run-ci.mjs` | Script `test:importgraph` e inclusão na CI |
| `tests/test-research-entries.js` | 2 linhas: o teste simula o bot e agora instala a ponte, como o `src/index.js` faz |
| `docs/relatorios/ANALISE_COMPARATIVA_CEREBRO_YUI.md`, `docs/README.md`, este relatório | Ajustes da Liz (§2.4, §6.1, §6.2, §7, §9) e registro |

## 3. Testes executados (antes × depois)

O "antes" foi rodado com o código intacto, antes da primeira mudança.

| Suíte | Antes | Depois |
|---|---|---|
| `npm run test:ci` (suítes offline da CI) | 40/40 | **41/41** (a nova é `test:importgraph`, 13 testes) |
| App: `apps/yui-app` `npm test` e `tsc --noEmit` (passo da CI) | não rodado antes | **58/58**, `tsc` sem erro |
| `test:research` | 70 ok, 0 falhas | 70 ok, 0 falhas |
| `test:searchlimits` | 42 OK | 42 OK |
| `test:researchqueue`, `researchfixes`, `researchfixesqueue`, `searchintent`, `llmprompts`, `leftoversfinal`, `textinputs`, `ask-gtacars` | todas ok | todas ok |
| `test:researchentries` | 76 ok, **2 falhas antigas** (`+yui` com pré-rota; Q28) | 76 ok, **as mesmas 2** |
| `test:llmlimits` | **falha antiga** (`await` sem fim na linha 477) | idêntica |
| `test:tts-ia` | 67 ok, **1 falha antiga** (AutoMod em voz) | idêntica |
| Teste de subida igual ao do atualizador (cópia temporária, token falso, sem API, sem Gateway e sem Weekly) | — | chegou ao login do Discord em 38 s, sem erro de carregamento |
| Mutação: arquivo temporário no Core importando o `llmHandler` | — | o teste novo **reprovou**, como devia; arquivo apagado |

As 3 falhas antigas estão fora da CI, já existiam antes desta etapa e continuam idênticas. Valem uma correção à parte.

Durante a etapa, o `test:researchentries` chegou a mostrar 19 falhas: o teste monta a API como o bot, mas sem passar pelo `src/index.js`, então ficou sem a ponte. Com as 2 linhas que instalam a ponte (como o bot faz), voltou às mesmas 2 falhas antigas.

## 4. O que o teste novo garante

- **Núcleo do cérebro** (`src/core` sem a API, mais o Gateway): nenhum caminho, estático **ou dinâmico**, chega a:
  - pacotes: `discord.js`, `@discordjs/*`, `prism-media`, `opusscript`, `msedge-tts`, `puppeteer` ou `@gradio/client`;
  - pastas: `src/discord`, `src/events`, `src/music`, `src/services/tts`, `src/engines`, `src/handlers`, `src/scheduler` ou `src/commands`;
  - arquivos: `sttService` ou `src/index.js`.
- **Exceções puras, conferidas pelo teste:**
  - `handlers/currencyHandler.js` (cotação, só axios);
  - `services/tts/reasons.js` (textos, sem imports);
  - `handlers/listStore.js` (listas do dono, só `fs` e `path`).
- **Nada opaco no núcleo:** nenhum `import()` com alvo não literal nem `require()`.
- **API, na subida:** limpa (só imports estáticos), sem Discord e sem voz.
- **API, na hora do uso:** uma **lista fechada de 10 dívidas** do painel:
  - rotas de administração: banimentos, termos, YouTube e Twitch;
  - rádio (com `@discordjs/voice`);
  - estado do TTS;
  - estado do Deezer, que chega ao `discord.js` pelo `embedLimits`.
  Uma aresta nova reprova o teste, e uma aresta que sumiu também (para a lista não mentir).
- **Comportamento sem a ponte (o cérebro sozinho):**
  - o `legacy-chain` avisa que está indisponível;
  - a pesquisa explícita do app cai sem quebrar;
  - o turno segue pelo backend do cérebro.
- **Comportamento com a ponte (o bot hoje):** a conversa e a pesquisa do app chegam à cadeia do bot com as mesmas opções de antes (canal `api:<id>`, sem ferramentas, sem busca automática, `sensitive` no privado).

## 5. Comportamento preservado

- **Discord:** o caminho não mudou. `llmHandler`, eventos e comandos importam pelos mesmos caminhos (os arquivos antigos reexportam o mesmo módulo, com o mesmo estado), e o `/yui` passa as próprias dependências de pesquisa.
- **App:** no processo do bot a ponte aponta para o mesmo `llmHandler` de antes. O teste confere que as opções passadas são as mesmas.
- **Painel:** o texto do motivo da voz desligada é o mesmo (mesma tabela, só mudou de arquivo).
- **IA:** o backend padrão continua `legacy-chain`, o `AI_BACKEND` não mudou e o `/v1/health` lista os mesmos backends.
- **Produção:** não foi tocada; nada foi commitado nem enviado.

## 6. Limitações e o que fica para as próximas etapas

- **Pesquisa no cérebro sozinho ainda não funciona.** O motor de pesquisa (`researchAgent`) está no Core, mas os buscadores (`searchManager`) e a síntese (`generateResponse`) ainda vêm do bot, pela ponte. Sem a ponte, a pesquisa recusa com segurança. Isso fica para a etapa do processo separado (etapa 3).
- **As 10 dívidas da API** saem quando as rotas do painel virarem ações do adaptador do Discord (etapa 3).
- **`scripts/dev-api.mjs`** (modo de desenvolvimento com IA falsa) não instala a ponte: lá a pesquisa do app passa a cair sem quebrar. Antes, carregava o bot inteiro.
- **Git:** os três `git mv` deixaram os renomes preparados no índice; o resto está só no diretório de trabalho. Nada commitado.

## 7. Próximo passo

Etapa 2 (banco `node:sqlite` com WAL, camada de abstração, backup, rollback e testes de recuperação). Só começa depois da validação deste relatório.

## 8. Validação da Liz (17/11/2026)

Enviado à Liz como mensagem, no chat do ChatGPT. Resposta: **etapa 1 tecnicamente aprovada**, com uma ressalva de verificação documental. Ela não achou este arquivo no repositório porque nada foi commitado nem enviado; pediu o relatório completo como texto ou num link acessível.

**Pendência registrada por ela:** a independência do cérebro ainda não está completa (buscadores e síntese da pesquisa ainda vêm do bot pela ponte). Ela também pede que as 10 dívidas da API sigam monitoradas e que nenhuma rota nova crie dependência silenciosa com o Discord (o teste já reprova aresta nova).

**Etapa 2 recomendada para desenvolvimento isolado, depois da aprovação do Braga,** com estes critérios:

- **Antes:**
  - inventariar todos os bancos e arquivos JSON, com os seus escritores e as operações de leitura e escrita do `sql.js`;
  - backup verificável;
  - procedimento de rollback.
- **Durante:**
  - camada de abstração;
  - preservar esquemas, índices, relacionamentos e dados;
  - transações e WAL;
  - um único escritor por banco;
  - nunca o código antigo e o novo escrevendo ao mesmo tempo.
- **Depois:**
  - comparar quantidade de registros;
  - validar integridade e índices;
  - testar backup e restauração, queda durante escrita, recuperação após reinício e concorrência entre leitores e escritor;
  - confirmar que nada se perdeu.
- **Ordem:** começar por **um banco representativo**, validar e só então repetir nos demais. Não remover o `sql.js` nesta etapa (fica para comparação e rollback) e não tocar na produção.
- **Relatório final:** inventário, arquivos, testes, integridade dos dados, medições e procedimento de rollback.
- **Fora do escopo:** separação dos processos e Mastra.
