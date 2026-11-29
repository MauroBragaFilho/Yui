# Relatório da etapa 10: o piloto do app com os dois processos (18/11/2026)

Pedido (a Liz aprovou o fechamento da etapa 8 e os perfis da etapa 9 e autorizou o piloto no app, **local e isolado**; ver o [CONTEXTO_YUI.md](../guias/CONTEXTO_YUI.md)): o app (a aba **Status**, o **Reiniciar a Yui** e o **chat**) precisa funcionar com o cérebro e o bot em processos separados (`YUI_CEREBRO_EXTERNO=true`, vigiados pelo `src/supervisor.js`). Nesse modo quem serve a API do app é o **cérebro**.

**Situação:** pronto e testado **localmente**. Nada foi commitado nem foi para a produção; o `.env` real, os bancos reais, `C:\Yui`, `C:\Tools`, `secrets/`, o notebook (o teste de 2 horas que roda lá não foi tocado) e o OmniRoute real não foram tocados; nenhuma IA, buscador, Discord ou OmniRoute de verdade foi chamado (os testes usam o OmniRoute falso, a IA falsa e o Discord falso, sob o bloqueio de integração externa). Nenhum processo foi encerrado por PID achado em varredura (os testes encerram só o que abriram, pelo handle; o supervisor, só o que ele abriu). **O perfil privado continua desligado:** nenhuma configuração de perfil privado em padrão nem em teste fora do OmniRoute falso.

## 1. O que mudou (arquivos)

**Novos**

| Arquivo | O que é |
|---|---|
| `apps/yui-app/src/diagnosticoLogic.ts` | A lógica da aba Status (sem React): transforma o diagnóstico do servidor em cartões de texto simples (estado geral, cérebro e bot, IA, limites, cotas, perfis de IA, rota privada, motor, erros e bancos, avisos) |
| `apps/yui-app/src/restartLogic.ts` | O texto da confirmação do "Reiniciar a Yui" (diz a verdade sobre o que reinicia) |
| `src/core/api/perfilDoApp.js` | Monta o campo `perfil` da chamada de IA do chat do app a partir do seletor do cérebro (`{}` sem seletor ou sem perfil) |
| `apps/yui-app/tests/diagnostico-logic.test.mjs` (13), `apps/yui-app/tests/piloto-api.test.mjs` (4) | Os testes do app (lógica pura; contrato com a Yui API real) |
| `tests/test-piloto-app.js` (`test:pilotoapp`, 25), `tests/test-reinicio-processos.js` (`test:reinicioprocessos`, 7) | O reinício (a API, o supervisor com processos falsos, o lado do filho) e o chat do app com o perfil (OmniRoute falso); e o reinício com o supervisor, o cérebro e o bot **de verdade** |

**Alterados**

| Arquivo | Mudança |
|---|---|
| `src/operacao/supervisor.js` | `reiniciarTudo`: o reinício controlado dos dois processos, só a pedido do cérebro (§3); `reinicioControlado` no estado; `YUI_SUPERVISOR_REINICIO_ATRASO_MS` |
| `src/operacao/filho.js` | `pedirReinicio` (o pedido do cérebro ao supervisor e a resposta) |
| `src/core/api/admin.js` | `restart`: com o cérebro separado pede ao supervisor; recusado = nada reinicia; `escopo` na resposta |
| `src/cerebro/painel.js` (CRLF), `src/cerebro.js` (CRLF) | O cérebro liga o "Reiniciar" ao supervisor (sem supervisor, recusa) e entrega o seletor de perfil à API |
| `src/core/api/server.js` (CRLF), `src/core/agent/agent.js` (CRLF), `src/core/ai/manager.js` | O chat do app passa o perfil (`/v1/chat` e `/v1/agent`); a rota privada fechada vira a mensagem curta (200) |
| `apps/yui-app/src/api/client.ts` (CRLF) | Os tipos do diagnóstico e `admin.diagnostico()` |
| `apps/yui-app/src/screens/StatusScreen.tsx` (CRLF), `AdminScreen.tsx`, `overviewLogic.ts` | A tela do diagnóstico; o texto verdadeiro do reinício; o rótulo de `admin.restart.recusado` |
| `apps/yui-app/package.json`, `package.json` (CRLF), `scripts/run-ci.mjs` (CRLF), `tests/externos.json` | Os testes novos (as exceções do `test:reinicioprocessos` no registro) |
| `tests/test-core-import-graph.js` (CRLF) | A expressão que confere o `createAdmin` do cérebro aceita o `reinicio` depois das dependências (§6) |
| `apps/yui-app/painel-web/` | **Saída de build** (`npm run painel:build`), refeita porque o teste do projeto exige o carimbo do código-fonte. **Não foi implantada** (§8) |
| `README_TESTES.md`, `docs/README.md`, `docs/guias/CONTEXTO_YUI.md`, `docs/content_pt/YUI_API.md`, `OPERACAO.md`, `ENVIRONMENT.md` (CRLF) | Documentação |

**Não tocados:** `llmHandler.js`, `mcpToolPanelHandler.js`, `mcp_tools.json`, `scripts/soak-dois-processos.mjs`, `sources/`, o `iaFalsa.js`, o `src/index.js`.

## 2. Item 1: a aba Status mostra o diagnóstico completo

Só para o **dono** (`podeVerDiagnostico`: o membro nem pede; se pedisse, a API devolve `403` e a tela para de insistir), só leitura, **nada em disco** (a lógica e a tela não usam o armazenamento; um teste confere o código). A tela pede ao abrir, **a cada 30 s** enquanto a aba está aberta (para ao sair dela) e no botão **Atualizar diagnóstico**. Cada cartão (`diagnosticoLogic.ts`):

| Cartão | O que mostra |
|---|---|
| **Estado geral** | `ok` (verde, "Tudo certo"), `atencao` (amarelo) e `problema` (vermelho), com os **motivos** (as frases fixas do servidor) e se é dois processos ou processo único |
| **Cérebro e bot** | Cérebro ligado há, bot ligado ao cérebro, Discord visto pelo bot, IA do cérebro, travas de dono perdidas (processo único: só o processo) |
| **Inteligência artificial** | O caminho em uso, o provedor que **responderia agora**, os totais e, por provedor: modelos disponíveis, chaves e descanso, último erro (**tipo e HTTP**, nunca o texto) |
| **Limites de tokens** | Teto global e a tabela por provedor (Discord só com o cérebro separado; app) |
| **Cotas de busca** | Esta hora (usadas/limite), por pessoa, reaproveitadas, gravação em disco, pesquisa disponível, reserva e o mês por provedor |
| **Perfis de IA** | Cada perfil (combo, limite, contadores) e as **últimas chamadas**: combo, provedor que respondeu, estratégia, fallback, limite, latência e resultado |
| **Rota privada da IA** | O estado (`desligada` neutro, `incompleta`, `nao-verificada` e `nao-validada` atenção, `validada` verde, `bloqueada` vermelho) com uma explicação, `falhasSeguidas`, `sondaSozinhaPausada`, `falhasRecentes` (motivo e há quanto tempo), verificações e respostas fora do combinado |
| **Motor do agente**, **Erros e bancos**, **Avisos de configuração** | O motor pedido e o ativo; erros das últimas 24 h por módulo e os bancos; os avisos do `.env` (só se houver) |

**Nunca além do que o servidor entrega:** cada texto passa por `seguro()` (uma linha, sem caracteres de controle, tamanho limitado); um campo que o servidor não promete **não é lido** (o teste planta um segredo em oito campos extras e confere que nenhum aparece); um estado desconhecido nunca vira "tudo certo" nem "validada"; um servidor mais antigo (sem `perfisDeIa` e `motorAgente`) só não mostra esses cartões; payload vazio ou torto não quebra e não inventa número (`—`).

## 3. Item 2: "Reiniciar a Yui" com os dois processos

**O comportamento real antes (lido no código do `admin.js`, do `supervisor.js` e nos testes dele; não medido antes da mudança):** `admin.restart` fazia `setTimeout(process.exit(0), 700)` no **cérebro** (é ele quem serve a API). O supervisor via uma saída "sozinha" com código 0, registrava como **queda** (log de erro, `quedasSeguidas` +1, espera crescente de 5 s até 60 s) e religava **só o cérebro**; o bot ficava no Discord, perdia o canal e reconectava. Dois efeitos ruins: (a) o `.env` do bot **não** era relido (a tela Integrações manda "editar o `.env` e reiniciar a Yui", o que não era verdade para o bot); (b) o cérebro saía sem o desligamento limpo (`shutdown`), e cada pedido seguido aumentava a espera.

**Decisão (a aprovada pelo coordenador): reiniciar os dois, de forma controlada e honesta, pelo supervisor.** Havia um jeito seguro sem canal novo: o **mesmo canal IPC** que já liga o supervisor a cada filho (o cérebro é filho do supervisor, então já tem `process.send`):

1. O app pede (`POST /v1/admin/restart`, `confirm: true`; só o dono; o `routeGuard` e a política de sempre). A confirmação do app continua explícita e o texto diz o que reinicia (com o cérebro separado, os **dois**; no processo único, a Yui inteira).
2. O cérebro, depois de conferir o dono e a confirmação, manda ao supervisor `{ tipo: 'reiniciar', id, motivo }` (o motivo é **uma palavra fixa**; o supervisor nunca registra texto livre).
3. O supervisor **só aceita do cérebro** (pelo processo de onde a mensagem veio, não pelo que ela diz; o bot é recusado), **só no modo dois**, **um de cada vez**, e responde `{ tipo: 'reinicio', id, aceito, motivo }`.
4. Aceito: a auditoria `admin.restart` sai (antes de qualquer parada) e a resposta HTTP diz a verdade (`escopo: "cerebro-e-bot"`). Depois de 700 ms (a resposta sai antes) o supervisor **para o bot, depois o cérebro** (pedido limpo; só se não saírem no prazo, pelo **handle** que ele guardou ao abri-los) e **sobe o cérebro e, quando ele avisa "pronto", o bot**. **Não conta como queda** (sem espera crescente) e uma parada pedida no meio vence.
5. **Recusado** (cérebro aberto à mão, sem supervisor: `503`; já em curso: `409`; sem resposta no prazo: `504`; outro motivo: `502`): **nada reinicia**, a resposta diz o motivo e a auditoria registra `admin.restart.recusado` (o app a mostra como "reinício pedido e recusado", nunca como "Yui reiniciada"). O `process.exit` de sempre **não é mais usado** no cérebro (sem supervisor o cérebro recusa: ninguém o religaria).
6. **Processo único** (o notebook de hoje): sem mudança (responde e sai em ~700 ms; a tarefa religa).

**O que NÃO existe:** nenhuma varredura nem encerramento por PID; nenhum reinício sem o pedido do dono (um teste roda várias rodadas de saúde e confere que nada novo abre); nenhum canal novo (arquivo, porta ou segredo). O supervisor expõe no `supervisor-estado.json` só `reinicioControlado: { emCurso, total, ultimo }` (contagens e a palavra fixa).

**Medido neste PC, com processos de verdade (Discord e IA falsos):** do pedido até os dois prontos, **4,4 s**; os dois saíram com código 0, sem encerrar à força; o bot reconectou; as travas passaram aos processos novos; a conversa e o diagnóstico do app funcionaram depois. Não medi no notebook (o teste de 2 horas está lá, intocado): lá os dois ficam prontos em ~16 s, então espere de 20 s a cerca de 1 minuto.

## 4. Item 3: o chat do app passa o perfil de IA

O app (`POST /v1/chat` e `POST /v1/agent`, que é a rota que o app usa) escolhe o perfil com o **mesmo seletor determinístico** do Discord (`src/cerebro/seletorPerfil.js`); o cérebro o entrega à API (`startApi(..., { selecionarPerfil })`) e o Core o usa por `perfilDoApp`, sem importar o cérebro. O seletor só recebe **fatos da chamada** (o ponto `conversa`, se é privada, o texto da pessoa e o tamanho do histórico): nunca id, papel nem memória; nada fica guardado entre as chamadas.

- A privacidade é a **mesma que o AI Manager aplica** (memória pessoal = privada): a conversa do **dono** vai pelo perfil `privado` **só se** ele estiver declarado e a rota verificada; se não estiver declarado, segue o fluxo de hoje (nunca pelo perfil geral); se estiver declarado e não verificado, a pessoa lê a mensagem curta da rota privada fechada (`200`, sem erro interno) e **nada** vai a nenhum provedor. A conversa de um **membro** (memória pública) vai pelo perfil geral (`conversa`), com a **escalada** para `raciocinio` pelos sinais de sempre (código, plano, contexto longo).
- A nova resposta da guarda de promessa (`appReviewReply`) usa o mesmo perfil da primeira.
- **Sem nenhum perfil configurado o comportamento é idêntico:** a chamada ao backend continua com as chaves de sempre (`prompt`, `system`, `history`, `ctx`, `memoryBlock`), com e sem o seletor, e o OmniRoute nem é chamado (o teste compara o que o backend recebeu, nos dois servidores, nas duas rotas, para o dono e o membro). O processo único não passa perfil. Os retratos dos prompts do Discord seguem iguais (§6).

## 5. Condições do coordenador e da Liz, cada uma com a prova

| Condição | Prova |
|---|---|
| O botão Reiniciar exige o dono e atua **só** nos processos do supervisor (nada de PID achado) | `test:pilotoapp` R (401, 403 de membro, 400 sem `confirm: true` booleano, e o supervisor nem é consultado), S (só o pedido do cérebro; o bot é recusado; o handle é só o dos processos que o supervisor abriu) e o teste do `test:operacao` que confere que o código do supervisor não tem varredura nem `process.kill`; `test:reinicioprocessos` (de verdade) |
| O diagnóstico não revela chave, prompt, conteúdo privado nem dado sensível | `piloto-api.test.mjs` (o segredo plantado nas fontes não está no payload nem na tela), `diagnostico-logic.test.mjs` (oito campos extras plantados, nenhum aparece), `test:pilotoapp` P (o diagnóstico depois das conversas não tem as marcas nem as chaves) e o `test:diagnostico` de sempre |
| O perfil privado continua desligado | Nenhum padrão o liga; só o `test:pilotoapp` o declara, contra o OmniRoute **falso** |
| Dados e credenciais de teste, sem migração | Tudo em pasta temporária, tokens inventados, bancos isolados |
| Sem perfil, o comportamento é integralmente igual | `test:pilotoapp` P (as chaves exatas da chamada ao backend e o conteúdo iguais, com e sem o seletor) e os retratos dos prompts |
| Nada reinicia sem o pedido do dono | `test:pilotoapp` S ("NADA reinicia sem o pedido") e `test:reinicioprocessos` (nada muda com o membro ou sem a confirmação) |

## 6. Testes e resultados

| Verificação | Resultado |
|---|---|
| `npm run test:ci` no padrão (`sql.js`) | **73/73** suítes (eram 71; entram `test:pilotoapp` e `test:reinicioprocessos`); 21 com o bloqueio próprio, 51 sob o bloqueio do CI e 1 declarada no registro |
| `npm run test:ci` com `YUI_DB_NATIVE=*` | **73/73** suítes |
| `npm run test:tts-ia` (fora da CI, cobre o `llmHandler`) | **68/68** |
| `npm run test:docssync` | **14/14** |
| App (`cd apps/yui-app && npm test`) | **75/75** (eram 58; entram 13 de `diagnostico-logic` e 4 de `piloto-api`) |
| `npx tsc --noEmit` (app) | sem erros |
| `npm run test:pilotoapp` (novo, na CI, sob o bloqueio de integração externa; o OmniRoute falso é aberto pelo próprio teste) | **25/25**, ~4 s |
| `npm run test:reinicioprocessos` (novo, na CI, com o bloqueio próprio nos três processos) | **7/7**, ~12 a 15 s |
| Retrato do que o processo único manda ao provedor: as 19 situações de sempre | **idêntico** (SHA-256 `818a806a…c0c41`) |
| Retrato dos 4 comentários (servidor e DM) | **idêntico** (SHA-256 `5d82ac1d…`) |
| Fim de linha (`eol-check`, todos os arquivos mexidos ou novos) | **MISTOS: 0** |
| Pastas temporárias e processos | os testes apagam as próprias pastas (uma pasta que sobrou de uma primeira execução minha, que falhou antes de registrar as exceções do teste, foi apagada); nenhum processo ficou rodando; nenhum foi encerrado por PID achado em varredura |

**Um achado do caminho:** a primeira CI completa derrubou o `test:importgraph`, que confere o texto `createAdmin({ client: null, deps: CEREBRO_ADMIN_DEPS })` no `painel.js`; o `createAdmin` do cérebro agora também recebe o `reinicio`, então a expressão do teste passou a aceitar campos a mais depois das dependências (a intenção do teste, "o cérebro injeta as dependências do painel", continua conferida). As duas CI desta tabela já têm o ajuste.

**Prova de que o bloqueio de integração externa vale:** `test:pilotoapp` roda sob o bloqueio do CI (a única "rede" é a porta do OmniRoute falso e a do servidor de API, abertas pelo próprio teste) e `test:reinicioprocessos` com o bloqueio nos três processos (só o `icacls`, o `whoami`, o Node abertos pelo supervisor e a leitura do início do processo dono pela trava, declarados em `tests/externos.json`). Nenhuma tentativa bloqueada.

Comandos longos rodaram em segundo plano; nenhum monitor ou comando ficou rodando no fim.

## 7. Mutações

Conferi por **mutação** (uma mudança por vez no código de produção, rodando os testes certos e restaurando o arquivo, conferido byte a byte por SHA-256 a cada restauração): **26 de 26** mutações foram detectadas (a primeira rodada detectou 25; a que escapou, "o `admin.restart` aceita qualquer `confirm` verdadeiro", era protegida duas vezes (o `server.js` já converte para booleano), então acrescentei o teste direto no `admin` e ela passou a ser detectada).

| Mutação | Quem derrubou |
|---|---|
| O supervisor aceita o pedido de qualquer processo (não só do cérebro) | `test:pilotoapp` S ("só o CÉREBRO pode pedir") |
| O supervisor para o cérebro antes do bot | `test:pilotoapp` S (a ordem) |
| O supervisor trata o reinício como uma queda | `test:pilotoapp` S (a ordem e "não conta como queda") |
| O supervisor aceita um segundo reinício no meio do primeiro | `test:pilotoapp` S ("um de cada vez") |
| O `admin.restart` ignora a recusa do supervisor | `test:pilotoapp` R (a recusa e o cérebro) |
| O `admin.restart` aceita qualquer `confirm` verdadeiro | `test:pilotoapp` R (o cérebro, direto no admin) |
| A recusa vira `admin.restart` na auditoria | `test:pilotoapp` R (a recusa) |
| O reinício com supervisor também agenda o `process.exit` | `test:pilotoapp` R (o dono com a confirmação) |
| O chat do app trata a conversa do dono como não privada | `test:pilotoapp` P (o seletor; o privado não verificado) |
| A rota privada fechada vira erro interno no `/v1/chat` | `test:pilotoapp` P (o privado não verificado) |
| O agente do app não passa o perfil | `test:pilotoapp` P (os perfis gerais; o privado) |
| O `/v1/chat` do app não passa o perfil | `test:pilotoapp` P (os perfis gerais; o privado) |
| O filho aceita qualquer valor "verdadeiro" como aceite | `test:pilotoapp` F |
| O cérebro sem supervisor cai no `process.exit` | `test:pilotoapp` R (o cérebro) |
| O cérebro não liga o "Reiniciar" ao supervisor | `test:reinicioprocessos` (processos de verdade) |
| O membro passa a ver o diagnóstico | `diagnostico-logic` (só o dono) |
| Um estado desconhecido vira "tudo certo" | `diagnostico-logic` (estado geral) |
| A rota privada bloqueada deixa de ser "problema" (cor) | `diagnostico-logic` (os seis estados) |
| A atualização automática deixa de ser de 30 s | `diagnostico-logic` |
| O app mostra texto sem limpar nem cortar | `diagnostico-logic` (nada além do que o servidor entrega) |
| A tela pede o diagnóstico para qualquer papel | `diagnostico-logic` (só o dono pede; confere o código da tela) |
| A confirmação diz sempre "processo único" | `diagnostico-logic` ("Reiniciar a Yui") |
| O limite do Discord aparece mesmo no processo único | `diagnostico-logic` (limites e cotas) |
| A tela insiste depois do 403 | `diagnostico-logic` (confere o código da tela) |
| O app despeja o objeto inteiro do cérebro (campo que o servidor não promete) | `diagnostico-logic` (nada além do que o servidor entrega) |
| A tela do Admin esquece o texto verdadeiro do reinício | `diagnostico-logic` ("Reiniciar a Yui") |

Duas ressalvas honestas: as mutações da tela (**A6** e **A9**) são detectadas por uma conferência do **texto do código** da tela (não há teste de renderização do React no projeto), e o servidor ainda conta com os testes de sempre para o resto.

## 8. Riscos e o que não foi verificado

- **O painel web publicado precisa ser reconstruído e implantado depois.** O `apps/yui-app/painel-web/` foi refeito aqui (o teste do projeto exige que o carimbo bata com o código-fonte), mas **nada foi implantado**: a tela nova só aparece no painel do notebook depois do commit, do push e da atualização, que dependem do Braga.
- **Não vi a tela.** O app foi verificado por tipos (`tsc --noEmit`), pela lógica em Node e pelo build do painel (o Metro compilou); **não abri o painel num navegador** para ver a aparência (cores, quebra de linha em celular). Vale uma olhada do Braga no piloto.
- **Lint:** o projeto do app não tem configuração de lint (`eslint` instalado, mas sem arquivo de configuração); `npx expo lint` tentaria instalar pacotes, então **não rodei**.
- **O reinício derruba o bot do Discord** por alguns segundos (a música do rádio, a call e as conversas em andamento são interrompidas), como já acontecia no processo único. O app fica sem resposta até o cérebro voltar.
- **Se o supervisor aceita e a resposta se perde** (`504`), o app diz que não sabe se o reinício começou: o dono confere o estado antes de pedir de novo.
- **Uma nova mensagem de IPC** entre o cérebro e o supervisor: limitada ao cérebro, a uma palavra fixa e a um reinício por vez. Quem controla o cérebro já poderia derrubá-lo; o ganho de poder é só "reiniciar os dois", que o dono já pede pelo app.
- **O comportamento do cérebro aberto à mão mudou:** o "Reiniciar" agora é recusado (antes encerrava o cérebro e ninguém o religava).
- **A síntese da pesquisa do app (`sintese-pesquisa`) não passa o perfil** (§9): a pesquisa do app segue o fluxo de hoje (sempre privada, nunca provedor anônimo).
- **Os testes provam a lógica da Yui, não o OmniRoute real nem o Discord real.** O reinício foi provado com processos de verdade, mas com o Discord falso, e **não** no notebook nem como tarefa SYSTEM.
- **Nada foi para a produção.**

## 9. O que ficou de fora

- A **síntese da pesquisa do app** pelo perfil `pesquisa` (o app usa o agente de pesquisa do Core, que chama `isolatedChat` sem perfil): o desenho cabe (um `perfil` no adaptador), mas fica para a próxima rodada para não mexer mais no caminho da pesquisa agora.
- Um **botão do dono para pedir a nova verificação da rota privada** (a Liz pediu que só **peça** a verificação, nunca desbloqueie direto; depende do piloto): não foi construído.
- O **efeito do `.env`**: o reinício dos dois já faz o bot reler o `.env`, mas a tela de Integrações ainda não diz isso.
- Medição do reinício **no notebook** e como tarefa **SYSTEM**.
- Imagem no app (o perfil `visao` não é escolhido: o app não manda imagem).

## 10. Decisões para a Liz e o Braga

1. **"Reiniciar a Yui" agora reinicia o cérebro E o bot** (pelo supervisor). Confirma? A alternativa seria reiniciar só o cérebro, com o texto "o bot reconecta sozinho", mas o bot não releria o `.env`.
2. **Rota privada fechada no chat do app = resposta `200` com a mensagem curta** (como no Discord), em vez de `503`. De acordo?
3. **Síntese da pesquisa do app pelo perfil `pesquisa`**: entra na próxima rodada?
4. **Botão "pedir nova verificação" da rota privada** na aba Status (só pede; o desbloqueio continua só por sonda válida): entra no piloto?
5. **O diagnóstico a cada 30 s** (e o botão) usa pouco no notebook (a leitura dos logs é guardada por 60 s no servidor). Aceitável?
6. **Próximo passo:** a validação da Liz; depois o piloto com o Braga, em desenvolvimento, com dados de teste, e a medição do reinício no ASUS (só com o OK dele).
