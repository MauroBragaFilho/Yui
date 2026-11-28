# Relatório da etapa 4: operação dos dois processos (18/11/2026)

Pedido (decisão da Liz de 18/11/2026): estabilizar a operação do cérebro e do bot em dois processos **antes** de migrar o `chat.turn` e o contexto. Ordem: (1) subida ordenada, desligamento limpo, supervisão, saúde e recuperação; (2) idempotência persistente; (3) atualizador, watchdog e backup cientes dos dois processos. E unificar o `memory.admin_wipe_user`.

**Situação:** pronto e testado **localmente**, atrás da mesma chave da etapa 3 (`YUI_CEREBRO_EXTERNO=true`). Nada foi para a produção, nada foi commitado, o `.env` real e os bancos reais não foram tocados. Sem a chave, o caminho padrão (processo único) é o de sempre; a única mudança visível nele é a pedida pela Liz: apagar a memória de outra pessoa pelo `/yui-criador memorias` agora pede a confirmação do alvo (§5).

O contrato da etapa 3 ganhou a §7 em [ETAPA3_DONOS_E_CONTRATO.md](../arquitetura/ETAPA3_DONOS_E_CONTRATO.md).

## 1. O que mudou

**Arquivos novos**

| Arquivo | O que é |
|---|---|
| `src/supervisor.js` | Entrada do supervisor (o que a tarefa `YuiBot` roda no modo dois). Lê o `.env`, trava `logs/supervisor.owner` (um por pasta), atende o pedido de parada `logs/supervisor.parar`, sinais e IPC, grava `logs/supervisor-estado.json` e `logs/supervisor.log` |
| `src/operacao/supervisor.js` | A lógica do supervisor (injetável, testada com processos falsos e de verdade) |
| `src/operacao/filho.js` | O lado do filho: `pronto`, `saude` (com RAM e CPU do próprio processo) e `desligar` pelo IPC; desliga sozinho se o pai sumir |
| `src/core/channel/idemPersistente.js` | Idempotência persistente (gravação atômica, duas fases, validade; o que ficou "enviando" é reconciliado antes de mandar de novo) |
| `src/core/memory/adminWipe.js` | A regra única do `memory.admin_wipe_user` |
| `src/discord/discordFalso.js` | Discord falso **só para teste** (`NODE_ENV=test` + `YUI_TESTE_DISCORD_FALSO=true` + cérebro separado); simula a nonce, o histórico da DM, o Discord sem histórico e atrasos (§14) |
| `src/cerebro/entregaLembretes.js` | Estados da entrega dos lembretes no cérebro (pendente, enviando, enviado, incerto) (§14) |
| `scripts/tarefa-dois-processos.ps1` | Troca só a ação da tarefa `YuiBot` entre `node src/index.js` e `node src/supervisor.js` (simula por padrão; **não foi rodado**) |
| `tests/test-operacao.js` | Etapa 4 com processos de verdade (21 testes) |
| `tests/test-memoria-admin.js` | O mesmo roteiro do `/yui-criador memorias` nos dois modos (3 testes) |
| `tests/test-atualizador-dois.ps1` | O atualizador no modo dois, numa cópia do código (19 verificações) |
| `tests/test-entrega-lembretes.js` | Entrega dos lembretes com estados e reconciliação (14 testes; §14) |

**Arquivos alterados**

| Arquivo | Mudança |
|---|---|
| `src/cerebro.js` | Avisa "pronto" e responde a saúde pelo IPC; desliga sozinho se o supervisor sumir (o `{tipo:'desligar'}` de antes continua) |
| `src/index.js` | **Só com a chave:** desligamento limpo (sinais e IPC: fecha o canal, desconecta do Discord, fecha os bancos e solta as travas), "pronto" e saúde pelo IPC, Discord falso nos testes. Sem a chave nada disso é ligado |
| `src/discord/canalCerebro.js` | `discord.dm.send` com a idempotência persistente (`<DATABASE_DIR>/idempotencia-bot.json`), nonce estável com `enforceNonce`, marcador discreto e reconciliação pelo histórico da DM (§3, §14) |
| `src/database/ownerLock.js` | `processExists(pid)`: só pergunta se o processo existe (sinal 0), para o supervisor saber se a trava é de um dono morto |
| `src/cerebro/lembretes.js` | Entrega pelos estados de `entregaLembretes.js`; relatório matinal incerto visível (§14) |
| `src/reminders/store.js`, `src/reminders/assistant.js` | Estado `entrega` por ocorrência (só no modo dois); "reenvia/descarta o lembrete N" (só o dono, só o incerto); a lista mostra o incerto (§14) |
| `src/core/healthReport.js`, `src/core/api/admin.js` | O incerto no relatório de saúde e no `GET /v1/admin/reminders` (§14) |
| `src/cerebro/metodos.js`, `src/core/memory/facade.js` | `memory.adminForget*` passam pela regra única, com a confirmação do alvo |
| `src/core/security/permissionMatrix.js` | `memory.admin_wipe_user`: `CDDDD` → `SSSDD` (§5) |
| `src/core/security/discordGuard.js`, `src/events/interactionCreate.js` | `/yui-criador memorias` apagar e o botão de confirmar = `memory.admin_wipe_user`; listar e ver = `memory.admin_inspect` |
| `src/handlers/memoryAdminHandler.js` | Apagar pede a confirmação num botão (só quem pediu, 2 min, uso único) com o id e o nome da conta do alvo; só o botão apaga (§5, §14) |
| `scripts/atualizar-yui.ps1` | Modo dois: teste de subida das duas entradas, reinício com pedido de parada limpa, conferência dos dois processos; pasta temporária apagada sem seguir a junção `node_modules` |
| `scripts/supervisor-yui.ps1` (watchdog) | Modo dois: vigia o supervisor pelo arquivo de estado; religa pelo pedido limpo e pela tarefa |
| `scripts/yui-supervisor.ps1` | Recusa rodar com a chave ligada (ele só conhece o bot) |
| `scripts/run-ci.mjs`, `package.json` | `test:operacao` e `test:memoriaadmin` na CI; `test:atualizador` (PowerShell) fora dela |
| `tests/test-core.js`, `test-security-policy.js`, `test-discord-guard.js`, `test-supervisor.ps1` | Casos novos da política e do watchdog |
| Docs | `ENVIRONMENT.md` §11 (variáveis da etapa 3 e 4), `OPERACAO.md` (modo dois), `README_TESTES.md`, `ESPECIFICACAO_MOTOR_POLITICAS_FASE1.md` (a linha do `admin_wipe_user`), `ETAPA3_DONOS_E_CONTRATO.md` §7 |

## 2. Subida, parada, supervisão e recuperação

**Quem faz o quê na produção (quando ligado):**

| Peça | Hoje (processo único) | Modo dois |
|---|---|---|
| Tarefa `YuiBot` | `while ($true) { node src/index.js; Start-Sleep 15 }` | `while ($true) { node src/supervisor.js; Start-Sleep 15 }` |
| Quem religa um processo que caiu | o laço da tarefa, 15 s | o supervisor, com espera crescente; o laço só religa o supervisor |
| Quem religa um processo travado | o watchdog (`YuiWatchdog`), pela tarefa | o supervisor (saúde pelo IPC); o watchdog só vigia o supervisor |

**O supervisor (`src/supervisor.js`):**

1. **Subida em ordem:** sobe o cérebro; o bot só sobe depois de o cérebro avisar "pronto". Se o cérebro não ficar pronto em 2 min, o bot sobe assim mesmo (ele funciona sem o cérebro, com a memória indisponível, como a etapa 3 provou) e reconecta quando o cérebro vier.
2. **Saúde por processo:** pergunta `{tipo:'saude'}` a cada 15 s, com prazo de 5 s. A resposta traz o estado do processo e a RAM e a CPU dele. Três respostas perdidas seguidas = travado = religa **só aquele** processo. O bot também é religado se o Discord ficar fora 10 min (a regra do watchdog de hoje) ou se ficar 10 min sem o canal com o cérebro **pronto**. Processo que não avisa "pronto" em 15 min também é religado.
3. **Religar com espera crescente:** 5 s, 10 s, 20 s, 40 s e depois 60 s, e a contagem zera depois de 5 min de pé. Antes de subir, se um processo morto deixou travas de dono no disco (derrubado à força), espera elas vencerem (~75 s: 60 s de prazo + um batimento): vale para o processo que o supervisor abriu e viu sair e para um dono que não existe mais (o supervisor anterior caiu junto com os filhos; a existência é só consultada, com o sinal 0). Trava de processo vivo não conta: a subida é recusada pela trava e vira espera crescente. Nunca apaga trava nenhuma; só olha.
4. **Parada limpa:** o bot primeiro, depois o cérebro, cada um com `{tipo:'desligar'}` (fecha o canal, a API, o Gateway e os bancos e solta as travas). Quem não sair em 20 s é encerrado **pelo handle** que o supervisor guardou ao abri-lo. Meios de pedir a parada: Ctrl+C/SIGINT, SIGTERM, SIGBREAK, IPC, ou o arquivo `logs/supervisor.parar` (o que o atualizador e o watchdog usam; funciona na sessão 0, sem console).
5. **Sem órfãos:** se o supervisor sumir (encerrado de qualquer jeito), o canal IPC cai e cada filho se desliga sozinho, de forma limpa. Não sobra bot com o token para o próximo supervisor duplicar.
6. **Um supervisor por pasta:** trava `logs/supervisor.owner` (o mesmo módulo das travas de banco, batimento de 5 s). Um segundo é recusado e sai sem tocar em nada.
7. **Regra de segurança:** o supervisor só encerra processos que **ele** abriu, pelo objeto do processo. Não há varredura (`Get-Process`, `tasklist`, `wmic`, `netstat`) nem encerramento por PID; o PID no estado é só informação. O teste confere isso no código-fonte.
8. **Sem a chave:** o supervisor roda o modo único, igual ao laço de hoje (`node src/index.js`, religado 15 s depois de qualquer saída, sem IPC nem saúde). Ligar a chave sem trocar a tarefa não muda nada; trocar a tarefa sem ligar a chave também não.

**Estado e log:** `logs/supervisor-estado.json` (estado de cada processo, quedas seguidas, próxima tentativa, última saída, última saúde com RAM e CPU, e a RAM e a CPU do próprio supervisor; gravado na hora a cada mudança e renovado a cada 30 s sem mudança, para não escrever no HD a cada 15 s) e `logs/supervisor.log` (uma linha por evento, com as linhas `RELIGANDO <processo>: <motivo>`; guarda as últimas 2000 linhas).

## 3. Idempotência persistente e entrega dos lembretes (nenhuma DM em dobro, nenhuma perdida em silêncio)

O cache de idempotência do canal (etapa 3) vivia na memória: um reinício do bot no meio de uma DM podia repeti-la. Agora:

- **Onde:** `<DATABASE_DIR>/idempotencia-bot.json`, um arquivo próprio do bot (dono único; nenhum outro processo grava nele; fora do backup, por ser efêmero).
- **Gravação atômica e durável:** temporário na mesma pasta, `fsync` e `rename` (com novas tentativas no Windows). Sobras de temporário são recolhidas na subida; um arquivo ilegível vai para o lado (`.corrompido-<hora>`) e o bot segue.
- **Duas fases:** "enviando" é gravado **antes** de mandar a DM e "feito" (com a resposta curta) depois. Só a chave e a resposta: nunca o texto.
- **Nunca às cegas, nunca calado** (revisão da Liz, §14; substitui o "incerto conta como entregue" da primeira versão): se o bot cair entre mandar e confirmar, a chave fica "enviando" e a nova tentativa **reconcilia** antes de mandar (abaixo). Só quando a reconciliação é impossível o aviso fica **incerto**, visível, até o dono decidir.
- **Quando a marca sai:** só quando é certo que nada saiu (a primeira parte foi recusada pelo próprio Discord, com status HTTP). Erro de rede pode ter entregado a mensagem: a chave fica incerta.
- **Validade:** 48 h e no máximo 5000 chaves. As chaves dos lembretes (`lembrete:<id>:<horário>`) e do relatório (`matinal:<dia>`) são estáveis entre reinícios do cérebro; o lembrete que repete ganha chave nova a cada ocorrência.

**Estados da entrega no cérebro** (`src/cerebro/entregaLembretes.js`; o cérebro é o dono do `lembretes.json`, onde o estado fica):

| Estado | Quando | O que acontece |
|---|---|---|
| `pendente` | nada pedido ainda, ou o Discord recusou com certeza (nada saiu) | a próxima passada pede a DM; a recusa conta a tentativa, como no processo único |
| `enviando` | gravado **antes** de pedir a DM ao bot | sem resposta (o bot caiu, o canal caiu, o prazo estourou), continua `enviando` e a próxima passada pede com `reconciliar` |
| `enviado` | o bot confirmou, ou a reconciliação achou a mensagem | a ocorrência sai da lista (ou vai para a próxima, se repete); `reminder.fire` na auditoria, com `reconciliado` quando foi o caso |
| `incerto` | a reconciliação foi impossível | visível na lista do dono ("meus lembretes"), no relatório de saúde, no `/v1/health` (`cerebro.lembretes.incertos`) e no painel (`entrega` no `GET /v1/admin/reminders`); `reminder.incerto` na auditoria. A cada 10 min o cérebro tenta reconciliar de novo, sem reenviar às cegas |

**A reconciliação, no bot** (é ele que tem o Discord; `discord.dm.send` em `src/discord/canalCerebro.js`):
1. Toda DM com chave vai com uma **`nonce` estável** derivada da chave (25 caracteres no máximo; uma por parte) e **`enforceNonce: true`**. O `discord.js` instalado (14.27.0; o `package.json` pede `^14.17.3`) aceita as duas opções em `MessageCreateOptions`: o Discord devolve a mensagem que já existe com a mesma nonce, do mesmo autor, por "alguns minutos", em vez de criar outra.
2. Os lembretes e o relatório levam um **marcador discreto** no fim de cada parte: `-# ref <10 caracteres>` (com `· 2/3` nas mensagens longas).
3. Ao reconciliar, o bot lê as últimas 100 mensagens da DM: achou as mensagens dele com o marcador = **enviado** (nada é mandado); leu e não achou = **não saiu**, e manda **uma** vez; achou só parte = manda só o que faltou.
4. Se não der para ler o histórico (sem permissão, Discord fora) e ainda estiver dentro da janela da nonce (`YUI_DM_NONCE_JANELA_MS`, 60 s, conservadora), manda com a mesma nonce (o Discord não duplica). Fora dela, responde `incerto` e não manda nada.

**Recuperação controlada (só o dono):** por conversa no Discord, pelo mesmo `reminders.route` dos outros pedidos de lembrete:
- **"reenvia o lembrete N"** marca a ocorrência como `pendente`, com uma chave nova (`...:r1`), e manda uma vez na hora. A resposta avisa que, se o anterior chegou, ele aparece duas vezes;
- **"descarta o lembrete N"** resolve sem mandar (o que repete vai para a próxima vez).

Os dois só valem para um aviso `incerto` e vão para a auditoria (`reminder.reenvio_autorizado`, `reminder.incerto_descartado`).

**Relatório matinal:** usa a mesma DM do bot (nonce, marcador e reconciliação quando o bot caiu no meio). Se a reconciliação for impossível, a DM conta como **não enviada** (o dia não é marcado como enviado). Isso fica no log, na auditoria (`channel.dm_incerta`) e na saúde do cérebro (`relatorioIncerto`), e o dono pode pedir o "resumo do dia" por conversa.

**Processo único:** não usa nada disso (o agendador do bot manda direto, como antes); o `reminders/runner.js` não mudou.

**Provado com processos de verdade** (§6 e §14):
- o bot derrubado no meio da DM, religado pelo supervisor, e a DM uma vez só (reconciliada pelo histórico);
- a mesma chave, depois de um reinício limpo, devolve a resposta guardada;
- as três saídas do `test:entregalembretes`: achou, não saiu, e impossível com recuperação pelo dono.

## 4. Atualizador, watchdog e backup

**Atualizador (`scripts/atualizar-yui.ps1`).** Lê a chave no `.env` de `C:\Yui`. No modo dois:
- **Teste de subida das duas entradas** (`Testar-Subida-Dois`), antes de mexer em `C:\Yui`, na pasta temporária do código novo: os módulos do supervisor carregam; o **cérebro sozinho** sobe e responde `/v1/health`; o **bot** (token falso) conecta no canal desse cérebro e chega ao login. Tudo isolado: bancos numa pasta vazia do teste (nunca os de produção nem as travas deles), segredo do canal na pasta do teste, portas aleatórias, sem `.env`. O cérebro de teste é encerrado pelo objeto do processo que o script abriu. Código sem `src/supervisor.js` é recusado.
- **Reinício:** cria `logs\supervisor.parar` (o supervisor desliga o bot e o cérebro e solta as travas), espera até 60 s, e só então `Stop-ScheduledTask`/`Start-ScheduledTask` como antes. Sem o pedido limpo, o Stop derrubaria os dois à força e o cérebro novo esperaria ~75 s as travas.
- **Conferência:** o cérebro **e** o bot de pé há pelo menos 60 s (um bot que cai no login é religado pelo supervisor e nunca chega lá: rollback, como hoje).
- **Rollback:** o mesmo de hoje (`src/` e `package*.json` do backup). O supervisor está em `src/`, então volta junto.
- **Correção de segurança (vale nos dois modos):** a pasta temporária `yui-update` passa a ser apagada **sem seguir** a junção `node_modules` que o teste de subida cria (a junção sai primeiro, com `rmdir`). Antes, o `Remove-Item -Recurse` passava por ela.
- Nada é encerrado por PID achado em varredura: a busca por `Win32_Process` continua só para **saber** se os processos existem.

**Watchdog (`scripts/supervisor-yui.ps1`).** No modo dois, a decisão nova (`Decidir-Supervisor-Dois`) vigia o **supervisor**: se o `logs\supervisor-estado.json` não for renovado por mais de 3 min (ou disser "parado" com a tarefa rodando) em 3 verificações seguidas, religa: primeiro o pedido limpo, depois `Stop`/`Start` da tarefa; se os processos não saírem, não inicia outros e registra o erro. Continuam valendo o mutex do atualizador e o limite de 3 religadas por hora. Sem a chave, a decisão de sempre.

**Backup.** Conferido com o cérebro rodando e segurando as travas:
- `scripts/backup-memory.mjs` e `scripts/backup-offsite.mjs` **não abrem** os bancos pelo `db.js` e **não tomam** a trava: leem os bytes do arquivo (`sql.js`: o dono grava de forma atômica, então a leitura é sempre um retrato inteiro) ou, no motor nativo (WAL), fazem o retrato consistente pelo `VACUUM INTO` (`src/database/snapshot.js`).
- O teste roda os dois scripts de verdade com o cérebro no ar, nos dois motores: lote completo, `mode` `copia` no `sql.js` e `wal-snapshot` no nativo, restauração íntegra com a lembrança que o cérebro gravou, envio a um repositório local e `--verify` OK, a trava do cérebro intacta (mesmo dono e token) e o cérebro gravando de novo depois.
- **Nenhuma correção foi necessária.** Observação: o `backup-offsite.mjs` usa `<pasta atual>\database` (não lê `DATABASE_DIR`); na produção isso é o mesmo lugar.

## 5. Política: `memory.admin_wipe_user` igual nos dois modos

**Antes:** no processo único o `/yui-criador memorias` era `memory.admin_inspect` até para apagar (a matriz permitia); pelo canal o cérebro classificava como `memory.admin_wipe_user`, que a matriz negava a todos em `enforce`.

**Agora (as regras da Liz):**

| Regra | Como |
|---|---|
| Só o Braga pode pedir | papel `OWNER` conferido na regra única (`adminWipe.js`) e no store; na matriz os outros papéis são `DENY` |
| Confirmação explícita do usuário-alvo | Quem confirma é o Braga, e a confirmação deixa claro quem será afetado. O comando não apaga: mostra quanto será apagado e o alvo com o **id e o nome da conta** (nome global e `@usuário`, buscados no Discord do bot com prazo de 1,5 s; sem resposta, só o id, sem falhar), e um botão **"Confirmar: apagar de @usuário (id)"**. O botão é vinculado a quem pediu, ao alvo, à lembrança e ao prazo (2 min) e é de **uso único** (abaixo). Só o botão apaga, e leva `confirmacao: { alvo }`. Sem ela, ou com outro alvo, a regra recusa (`CONFIRMACAO_NECESSARIA`) |
| Política e auditoria | O guarda do Discord classifica apagar e o botão como `memory.admin_wipe_user` (listar e ver continuam `admin_inspect`); a regra única passa pelo motor com a **origem real** do clique; a auditoria registra `memory.admin.wipe_sem_confirmacao`, `memory.admin.wipe_recusado`, `memory.admin.wipe_confirmado`, `memory.admin.wipe_botao_reusado`, `memory.admin.wipe_botao_vencido` e `memory.admin.wipe_botao_recusado` (só metadados), além do `memory.admin.forget*` do store |
| Nunca a pedido de outro usuário | o botão só vale para quem pediu, e quem pediu tem de ser o dono |
| Mesmo comportamento nos dois modos | a MESMA regra roda no dono da memória: a fachada no processo único; o método do canal no cérebro (que confere de novo, sem confiar no bot). O `test:memoriaadmin` roda o mesmo roteiro nos dois modos e compara passo a passo |
| `enforce`: o dono passa com confirmação | matriz `CDDDD` → `SSSDD`: o dono tem `ASK` no PC, no app e na DM (segue com a confirmação); canal público (mesmo como admin do servidor) e outros papéis, `DENY` |

**Somente leitura (decisão "a" da Liz, §13):** a ação continua marcada como alteração (`modifies`). Com `YUI_READ_ONLY=true` (o padrão), a regra 1 da especificação ("somente leitura vence sempre") continua negando, também para o Braga. A matriz não mudou nesta revisão.

**Botão de uso único** (`src/handlers/memoryAdminHandler.js`): cada confirmação ganha um token aleatório, guardado no processo que a emitiu junto com quem pediu, o alvo, a lembrança e o prazo. O `customId` do botão carrega tudo isso e precisa bater com o que foi emitido.
- O **primeiro clique consome** o botão: ele é marcado como usado **antes de qualquer `await`**.
- Um segundo clique, a repetição da mesma interação e o clique duplo rápido (a corrida) são recusados com "Este botão já foi usado" e `memory.admin.wipe_botao_reusado` na auditoria. Na corrida, o Node roda um handler por vez até o primeiro `await`, e a marca vem antes dele. A exclusão roda uma vez só (o teste confere pela auditoria).
- **Cancelar** também consome: o "Confirmar" da mesma mensagem não vale mais.
- Outra pessoa clicando é recusada **sem gastar** o botão do dono (`wipe_botao_recusado`).
- **Vencido** (mais de 2 min) é recusado (`wipe_botao_vencido`).
- **Reinício dentro dos 2 min:** o "já usado" **não precisa ir para o disco**. Um botão só vale se foi emitido pelo processo que recebe o clique. Depois de um reinício o mapa está vazio, então todo botão de antes é recusado ("a Yui reiniciou depois que ele foi criado; peça de novo") e nunca pode ser usado de novo. O custo é pedir de novo depois de um reinício, o que é raro e seguro.

**O painel (API):** `DELETE /v1/admin/memory/users/:id` já era `memory.admin_wipe_user` nos dois modos (o painel roda no processo dono da memória). Segue o contrato das rotas `ASK`: o app confirma do lado dele. O "apagar tudo" do app já pede confirmação com o id; o "apagar uma lembrança" não (pendência 4).

## 6. Testes e resultados

| Verificação | Resultado |
|---|---|
| `npm run test:ci` no padrão (`sql.js`) | **50/50** suítes (eram 48: entraram `test:operacao` e `test:memoriaadmin`), ~290 s; depois da revisão da Liz, **51/51** (§14) |
| `npm run test:ci` com `YUI_DB_NATIVE=*` | **50/50** suítes, ~290 s; depois da revisão da Liz, **51/51** (§14) |
| App (`cd apps/yui-app && npm test`) | **58/58** |
| `npm run test:operacao` | **21/21**, ~50 s, nos dois motores (está na CI) |
| `npm run test:memoriaadmin` | **3/3**, ~2 s (está na CI) |
| `npm run test:separacao` (etapa 3) | **22/22** (na CI) |
| `npm run test:atualizador` (PowerShell) | **19/19**, ~30 s (fora da CI: ela só roda `node`) |
| `npm run test:supervisor` (PowerShell) | **33/33** (eram 18; fora da CI) |
| `npm run test:atualizarpainel` (PowerShell) | **22/22** (sem mudança) |
| `npm run test:docssync` | **14/14** (fora da CI; antes falhava por variáveis e scripts das etapas 2 e 3 sem documentação, agora documentados) |

Depois das duas CIs só mudaram uma proteção de uma linha no `discord.dm.send` (erro que não é objeto) e o texto do motivo no atualizador; `test:separacao` (22/22), `test:operacao` (21/21) e `test:memoriaadmin` (3/3) rodaram de novo nos dois motores, e o `test:atualizador` (19/19) de outra pasta.

**Cenários do `test:operacao`** (processos de verdade numa cópia do código em pasta temporária, IA falsa e Discord falso, que só valem com `NODE_ENV=test`; o supervisor de verdade abre e encerra os filhos dele):

| Cenário | O que prova |
|---|---|
| Subida ordenada | o bot só sobe depois do "pronto" do cérebro; a memória com trava do cérebro, o `core` com trava do bot; o bot conecta no canal |
| Ocioso (3 s) | RAM estável e CPU baixa nos três processos |
| Lembrete normal | cérebro → canal → bot → Discord falso, **uma vez**; a chave em disco, sem o texto |
| Dois cérebros / dois supervisores | o segundo cérebro sai com `YUI_DB_OWNER_HELD`, o segundo supervisor com "Já existe um supervisor"; nada muda nos que rodam |
| Backup com o cérebro rodando | §4 |
| **Bot derrubado no meio da DM** | o supervisor religa o bot (esperando a trava dele vencer), o cérebro não é tocado, e a DM **não sai de novo** (`incerto`) |
| Queda do cérebro | só o cérebro é religado; o bot (o mesmo processo) **reconecta o WebSocket** sozinho; o cérebro novo retoma a trava do morto; o lembrete seguinte sai |
| Queda dos dois | os dois voltam, o cérebro pronto antes de o bot subir; nenhuma DM repetida |
| Parada pelo arquivo | o bot para antes do cérebro; todas as travas, o segredo do canal e a trava do supervisor saem; estado "parado" |
| Idempotência no bot (o teste faz o cérebro) | mesma chave no mesmo processo, depois de reinício limpo (`repetido`) e depois de derrubado no meio (`incerto`): uma DM só; chave nova sai |
| Supervisor simulado | espera crescente com teto; travado → pedido limpo → handle; ordem bot → cérebro na parada e cérebro → bot na subida; bot sobe sem o cérebro depois do prazo; espera das travas do morto (as de outro processo não contam); Discord fora religa só o bot; modo único igual ao laço |
| Política pelo canal | cérebro de verdade: sem confirmação, com outro alvo ou pedido por outra pessoa, nada é apagado; com a confirmação do dono, apaga; auditoria íntegra |

## 7. RAM e CPU no PC de desenvolvimento

Medidas por cada processo sobre ele mesmo (via IPC), só nos processos que o teste abriu. PC de desenvolvimento com Node 24; nos testes a saúde roda a cada 0,4 s (na produção, 15 s). **O bot aqui usa o Discord falso** (sem login, sem cache do Discord, sem voz): o bot de verdade gasta mais.

| Cenário | Cérebro RSS | Bot RSS | Supervisor RSS | CPU no intervalo ocioso de 3 s |
|---|---|---|---|---|
| Subida | 91–96 MB | 135–136 MB | 47 MB | — |
| Ocioso (3 s) | 91–97 MB | 135–137 MB | 47 MB | cérebro 1,0–1,6 %, bot 2,6–4,2 %, supervisor 0–1,6 % (de um núcleo) |
| Lembrete normal | 76–79 MB | 135–137 MB | 46 MB | — |
| Bot derrubado no meio da DM (depois de religar) | 78–80 MB | 134–139 MB | 47 MB | — |
| Queda do cérebro (depois de religar) | 93–97 MB | 134–139 MB | 48 MB | — |
| Queda dos dois (depois de religar) | 92–96 MB | 135–137 MB | 48 MB | — |

- **CPU da subida** (do início do processo até a medição): cérebro ~1,0–1,2 s de CPU; bot ~2,2–2,5 s (sem o login real e sem as verificações de mídia, que o Discord falso pula).
- **Custo do modo dois em RAM** neste PC: o supervisor (~47 MB, quase só o próprio Node) + o cérebro (~80–97 MB) a mais em relação a um processo só, menos o que sai do bot (memória, API e Gateway). A conta de verdade só sai no ASUS (§11).

## 8. Decisões tomadas

1. **Supervisor em Node**, rodado pela tarefa `YuiBot` (no lugar de duas tarefas soltas): é o único jeito de guardar o handle de cada filho, pedir o desligamento limpo pelo IPC e não deixar órfão. A tarefa continua com o laço de 15 s, que só religa o supervisor.
2. **O supervisor fica em `src/`**: o backup e o rollback do atualizador cobrem `src/`, então a versão do supervisor volta junto com o resto.
3. **Pedido de parada por arquivo** (`logs\supervisor.parar`): funciona na sessão 0, sem console e sem PID.
4. **O bot sobe sem o cérebro depois de 2 min** de espera: manter o Discord no ar com a memória indisponível (comportamento já provado na etapa 3) é melhor do que deixar a Yui fora.
5. **Prazo de subida longo (15 min)** antes de religar um processo que não avisa "pronto": a subida no notebook (HD, downloads de dados do GTA, binários) é lenta, e religar por lentidão criaria um laço.
6. **Espera máxima de 60 s** para religar (hoje, 15 s fixos): evita laço de subidas pesadas no notebook e ainda volta rápido depois de uma queda de rede.
7. **Idempotência num arquivo próprio do bot**, com reconciliação antes de qualquer reenvio e o estado incerto visível para o dono (revisão da Liz, §14); o `core.db` (versionado e regravado inteiro pelo `sql.js`) fica de fora.
8. **Nunca mexer em trava alheia:** o supervisor só espera a trava do processo morto vencer.
9. **`memory.admin_wipe_user` continua `modifies`**: somente leitura vence (§5).
10. **API do painel sem mudança** (sem confirmação do lado do servidor): mudar o app exigiria recompilar o painel versionado.

## 9. Pendências

1. **Ligar na produção** (§12), só com o OK do Braga: copiar o atualizador e o watchdog novos para `C:\Tools`, trocar a ação da tarefa e ligar a chave.
2. **Medir RAM e CPU no ASUS** (§11), com o OK do Braga.
3. As da etapa 3 continuam: `chat.turn` e contexto por horas pelo canal (próxima rodada), logs dos dois processos na mesma pasta, painel (nomes na tela de memória, auditoria e saúde só do cérebro).
4. **App:** o "apagar uma lembrança" de outra pessoa no painel não tem diálogo de confirmação; quando o app for recompilado, vale mandar `?confirmar=<id>` e o servidor passar a exigir.
5. O **"Reiniciar a Yui" do painel** no modo dois religa só o cérebro (o processo onde a API roda); o supervisor o traz de volta. Religar os dois pelo painel fica para a rodada do painel.
6. O teste de subida do atualizador e o watchdog no modo dois foram testados localmente (`test:atualizador`, `test:supervisor`), mas nunca rodaram como SYSTEM na sessão 0. O primeiro uso real deve ser acompanhado.
7. A espera pelas travas depois de uma queda à força (~75 s) continua; diminuir o prazo das travas é uma decisão à parte.

## 10. Riscos para a produção

- **Com a chave desligada (como está):** o código novo não muda a subida, a tarefa nem o processo. O que muda no processo único: (a) o `/yui-criador memorias` pede o botão de confirmação para apagar (pedido da Liz); (b) o atualizador apaga a pasta temporária sem passar pela junção (mais seguro); (c) a classificação do guarda para apagar memória (em `observe` só muda o registro na auditoria).
- **O atualizador em `C:\Tools` não se atualiza sozinho** (e o watchdog, se também rodar de uma cópia lá). Enquanto a cópia antiga estiver lá, ligar a chave seria um erro: o atualizador antigo testaria só o bot, reiniciaria sem o pedido limpo e esperaria só `src/index.js`. A ordem do §12 cobre isso.
- **Primeira subida no notebook:** o cérebro e o bot sobem juntos num HD com 4 GB; a soma de RAM e a CPU da subida precisam da medição do §11 antes de ligar.
- **Testado só no PC:** nada aqui rodou como SYSTEM na sessão 0.

## 11. Roteiro para medir RAM e CPU no ASUS (não executado; só com o OK do Braga)

Tudo **só leitura**: nada é iniciado, parado ou encerrado. Rodar por SSH no notebook.

**A. Hoje (processo único), para comparar.** Uma linha por minuto, por 30 min:

```powershell
$fim = (Get-Date).AddMinutes(30)
while ((Get-Date) -lt $fim) {
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'src.(index|cerebro|supervisor).js' } | ForEach-Object {
    $p = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue   # so leitura do contador; nada e encerrado
    if ($p) { '{0:HH:mm:ss} {1,-12} RSS={2,6:N0} MB  CPU={3,8:N1} s' -f (Get-Date), ($_.CommandLine -replace '.*src.', ''), ($p.WorkingSet64/1MB), $p.CPU }
  }
  '{0:HH:mm:ss} livre={1:N0} MB' -f (Get-Date), ((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1KB)
  Start-Sleep 60
} | Tee-Object C:\Tools\medicao-processo-unico.txt
```

**B. Depois de ligar o modo dois.** O mesmo laço (já pega `cerebro`, `index` e `supervisor`) e, além dele, o que o próprio supervisor registra (RAM e CPU que cada processo mede de si mesmo, a cada 15 s):

```powershell
(Get-Content C:\Yui\logs\supervisor-estado.json -Raw | ConvertFrom-Json).processos.PSObject.Properties | ForEach-Object { '{0,-8} {1,-9} RSS={2} MB CPU={3} %' -f $_.Name, $_.Value.estado, $_.Value.ultimaSaude.uso.rssMB, $_.Value.ultimaSaude.uso.cpuPct }
```

**O que comparar:** RSS de cada processo e a soma; memória livre do notebook (com o OmniRoute, o BDS e o Minecraft juntos); CPU da subida (os primeiros 5 min) e em repouso; o tempo até o bot ficar pronto no `logs\supervisor.log` (`bot: pronto em X s`).

## 12. Como ligar na produção (roteiro; só com o OK do Braga)

1. Commit e push do código com a chave **desligada** (nada muda) e esperar o atualizador aplicar.
2. Medir o processo único (§11 A).
3. Copiar `scripts\atualizar-yui.ps1` para `C:\Tools` (com backup da cópia antiga), como em 17/11, e conferir de onde a tarefa `YuiWatchdog` roda o `supervisor-yui.ps1`: se for uma cópia em `C:\Tools`, atualizá-la também (se for `C:\Yui\scripts`, ele chega pelo próprio deploy).
4. `powershell -File C:\Yui\scripts\tarefa-dois-processos.ps1` (simulação) e conferir; depois com `-Aplicar` (guarda o XML da tarefa).
5. `YUI_CEREBRO_EXTERNO=true` no `.env`; parar a `YuiBot` (`Stop-ScheduledTask`, esperar o `node` sair) e iniciá-la.
6. Conferir `logs\supervisor.log` (cérebro pronto, bot pronto), `/v1/health` (`cerebro.bot = true`) e um lembrete de teste; medir (§11 B).
7. **Rollback:** `YUI_CEREBRO_EXTERNO=false` e reiniciar a tarefa (o supervisor passa a rodar o laço de hoje). Para voltar também a ação da tarefa: `tarefa-dois-processos.ps1 -Modo unico -Aplicar`.

## 13. Revisão da Liz (18/11/2026)

**Veredito:** aprovada tecnicamente para seguir no desenvolvimento isolado, com as pendências operacionais registradas.

**As três perguntas:**

| Pergunta | Decisão |
|---|---|
| a) `memory.admin_wipe_user` em somente leitura | **Continua negado**, também para o Braga. Apagar a memória de outra pessoa é uma operação administrativa destrutiva, e o modo somente leitura não deve ser afrouxado para facilitar uma operação. Em modo de escrita: só o dono, com confirmação vinculada a quem pediu, ao alvo e ao prazo, e com auditoria obrigatória. **O botão não pode ser reutilizado**, nem a confirmação vencida. |
| b) "Confirmação explícita do usuário-alvo" | A interpretação está certa: quem confirma é o Braga, não a pessoa-alvo. A confirmação precisa deixar claro quem será afetado: mostrar o id e, quando houver, **o nome da conta**, para um id errado não causar a exclusão. |
| c) "No máximo uma vez" nos lembretes | **Não aceita como está.** Não duplicar é importante, mas perder um lembrete em silêncio também é um problema. Ela quer os estados `pendente`, `enviando`, `enviado` e `incerto`. No `incerto`, não repetir às cegas: primeiro tentar **reconciliar** o envio; se não der, deixar o estado **visível** e permitir uma **recuperação controlada**. Não prometer "exatamente uma vez" quando a API externa não garante isso. |

**As pendências:**

| Pendência | Decisão |
|---|---|
| Medição no ASUS | obrigatória antes da produção (os números do PC, com o Discord falso, não valem para o notebook) |
| Logs e painel | necessários para considerar a operação completa |
| Confirmação para apagar no app | corrigir antes de liberar a função |
| "Reiniciar" pelo painel | corrigir para considerar os dois processos |
| Execução como SYSTEM | testar **em ambiente isolado** antes de mexer nas tarefas da produção, conferindo permissões, caminhos, sessão 0 e acesso aos arquivos de estado (não basta a tarefa iniciar) |

**Próxima etapa autorizada (desenvolvimento isolado):** `chat.turn` e o contexto por horas pelo canal. Condições:
- o cérebro passa a ser o dono do contexto e da montagem do histórico;
- o bot é só o canal e não decide o escopo da memória;
- o contexto do Braga e o dos outros continuam separados;
- a retenção segue as regras atuais;
- falhas de comunicação não corrompem nem duplicam turnos;
- com a chave desligada, tudo funciona como hoje;
- os testes cobrem reinício no meio de uma conversa, reconexão e mensagens simultâneas.

Essa etapa não se mistura com logs, painel nem medição de hardware.

Commits, ativação na produção e migração de bancos continuam dependendo do OK do Braga.

## 14. Ajustes depois da revisão da Liz (18/11/2026)

Os três ajustes pedidos no §13, só no desenvolvimento local e com as mesmas regras (nada de commit nem de produção; nenhum encerramento por PID; fim de linha de cada arquivo preservado). O `chat.turn` **não** foi começado.

### a) `memory.admin_wipe_user`: botão de uso único
- **A matriz não mudou:** a ação continua `modifies` e, com `YUI_READ_ONLY=true`, negada também para o Braga.
- **Uso único:** o primeiro clique consome o botão, marcado como usado **antes de qualquer `await`**. Um segundo clique, a repetição da interação e o clique duplo rápido são recusados e vão para a auditoria (`memory.admin.wipe_botao_reusado`). Cancelar também consome.
- **Continuam recusados:** o botão vencido (`wipe_botao_vencido`) e o clique de outra pessoa (`wipe_botao_recusado`, que não gasta o botão do dono).
- **Vínculo conferido:** o botão leva quem pediu, o alvo, a lembrança, o prazo e um token. Tudo isso precisa bater com o que o processo emitiu.
- **Reinício dentro dos 2 min:** o "já usado" não precisa ir para o disco. Um botão só vale no processo que o emitiu: depois de um reinício ele é recusado ("peça de novo"), então nunca é usado duas vezes (§5).

### b) O nome do alvo na confirmação
- A mensagem mostra o id e o nome da conta, quando der: o nome global e o `@usuário`, pelo `client.users` do bot, com cache primeiro e prazo de 1,5 s para não estourar os 3 s da interação.
- O rótulo do botão fica "Confirmar: apagar de @usuário (id)".
- Sem o nome (Discord sem resposta, conta desconhecida), mostra só o id e "nome da conta indisponível", sem falhar.
- Com o cérebro separado o nome vem do bot, porque o comando e os botões rodam no bot nos dois modos (é ele que tem o Discord).

### c) Lembretes e relatório matinal: estados e reconciliação, no lugar do "incerto conta como entregue"
- **Estados explícitos no cérebro:** `pendente`, `enviando`, `enviado` e `incerto`, gravados no `lembretes.json` (§3).
- **No `incerto`, nunca reenviar às cegas. Primeiro reconciliar:**
  - (i) toda DM vai com a `nonce` estável da chave (até 25 caracteres) e `enforceNonce: true`. O `discord.js` instalado é o 14.27.0 (o `package.json` pede `^14.17.3`) e aceita as duas opções;
  - (ii) fora da janela da nonce, o bot procura no histórico recente da DM a mensagem dele com o marcador discreto `-# ref <marca>`. Achou = enviado. Leu e não achou = manda uma vez. Achou só parte = manda só o que faltou.
- **Sem como reconciliar** (sem histórico e fora da janela de 60 s): o aviso fica `incerto` e visível em quatro lugares:
  - na lista "meus lembretes" do dono;
  - no relatório de saúde;
  - no `/v1/health` (`cerebro.lembretes.incertos`) e no `GET /v1/admin/reminders` (`entrega`);
  - na auditoria (`reminder.incerto`).
  
  O cérebro tenta reconciliar de novo a cada 10 min, sem mandar às cegas.
- **Recuperação controlada:** por conversa, só o dono e só para o incerto: "reenvia o lembrete N" (manda uma vez, com chave nova) ou "descarta o lembrete N". Os dois vão para a auditoria.
- **Relatório matinal:** a mesma DM, com nonce, marcador e reconciliação. Um relatório incerto conta como não enviado, sem ser marcado no dia, e fica visível no log, na auditoria e na saúde do cérebro.
- **Processo único:** igual a antes. O `reminders/runner.js` e o agendador do bot não mudaram. Os campos novos só existem com o cérebro separado.
- **Discord falso:** o arquivo de DMs faz o papel do servidor do Discord. Ele deduplica a nonce (com `enforceNonce`) dentro da janela e responde ao histórico da DM. Um arquivo de controle simula o Discord sem histórico e os atrasos antes e depois do envio, sem reiniciar o bot.

### Testes desta revisão
| Verificação | Resultado |
|---|---|
| `npm run test:ci` no padrão (`sql.js`) | **51/51** suítes (entrou `test:entregalembretes`), ~305 s |
| `npm run test:ci` com `YUI_DB_NATIVE=*` | **51/51** suítes, ~310 s |
| App (`cd apps/yui-app && npm test`) | **58/58** |
| `test:entregalembretes` (novo, na CI) | **14/14**, ~21 s, nos dois motores |
| `test:memoriaadmin` | **3/3** (o roteiro dos dois modos ganhou: id e nome da conta, só o id sem o nome, segundo clique, clique duplo com uma exclusão só, vencido, botão de antes de um reinício, cancelar que consome) |
| `test:operacao` | **21/21** (os dois cenários do bot derrubado no meio da DM agora conferem a reconciliação pelo histórico) |
| `test:docssync` | **14/14** |

**As três saídas do `test:entregalembretes`**, com o cérebro e o bot de verdade e o bot derrubado entre o envio e a confirmação:
1. **A reconciliação acha a mensagem:** o aviso aparece como `enviando` no painel enquanto o bot está fora. O bot volta, acha a mensagem no histórico e o aviso vira enviado. DM uma vez só.
2. **A reconciliação prova que não saiu:** o bot caiu antes de mandar. Ao voltar, lê o histórico, não acha a mensagem e manda uma vez.
3. **A reconciliação é impossível** (sem histórico e fora da janela): o aviso fica `incerto` no painel, no `/v1/health` e na auditoria, e não sai nada em várias passadas. O dono vê o aviso em "meus lembretes", diz "reenvia o lembrete N", e ele sai uma vez, com a chave `...:r1`. No total, uma DM.

### O que ficou de fora
- A recuperação é só por conversa: não há botão no Discord nem rota no painel. O app ainda não mostra o campo `entrega`, embora a API já o devolva.
- O comportamento real do Discord (nonce com `enforceNonce` e histórico da DM) só foi testado com o Discord falso. O primeiro uso real precisa ser acompanhado.
- O tamanho exato da janela da nonce não é documentado pelo Discord ("alguns minutos"): uso 60 s, de forma conservadora. O caminho principal é o histórico.
- O histórico lido são as últimas 100 mensagens da DM. Com mais de 100 mensagens do bot depois do aviso original, um aviso que saiu não seria achado e seria mandado de novo (caso extremo).
- O marcador `-# ref ...` aparece para quem recebe o lembrete (em letra pequena).
- O relatório matinal não tem estados por dia. Um relatório incerto só é tentado de novo se a Yui reiniciar de manhã; senão o dono pede o "resumo do dia" por conversa.
- Continuam as pendências do §13: medição no ASUS, logs e painel, confirmação no app, "Reiniciar" pelo painel e o teste como SYSTEM em ambiente isolado.

## 15. Segunda revisão da Liz e correção da reconciliação (18/11/2026)

**Veredito:** os ajustes da §14 foram **aprovados tecnicamente** em ambiente isolado. A matriz de autorização não mudou. A reconciliação dos lembretes foi aprovada **com a condição de ser validada no Discord de verdade**.

**Ressalvas da Liz:**
- **A janela de 60 s:** é uma hipótese de operação, não uma garantia do Discord, e precisa ser validada de verdade.
- **O marcador:** precisa ser estável e fácil de identificar, para não confundir mensagens. Hoje ele é `-# ref <10 hex>`, vem do hash da chave e só conta nas mensagens do próprio bot.
- **O limite do histórico:** é uma limitação conhecida. **Ausência de evidência não pode virar confirmação de que a mensagem não saiu.**
- **O primeiro uso real:** precisa ser acompanhado, com registro dos resultados e sem ligar para todas as conversas de uma vez.

**Correção feita pela Alice** (`src/discord/canalCerebro.js`):
- **Antes:** "leu o histórico e não achou" valia como "não saiu", mesmo quando as 100 mensagens lidas não chegavam até o horário do envio. Aí um aviso que tinha saído podia sair de novo.
- **Agora:** `procurarNoHistorico` diz se a leitura **alcança** o envio. Ela alcança quando a DM inteira coube na leitura ou quando a mensagem mais antiga lida é anterior ao "enviando", com 2 min de folga para a diferença de relógio (`HISTORICO_FOLGA_MS`).
- **Quando não alcança**, não achar o marcador não prova nada:
  - dentro da janela da nonce, manda com a nonce (o Discord devolveria a mensagem que já existe);
  - fora da janela, o aviso fica **incerto** e visível, e o dono decide.
- **Exceção segura:** as partes de uma mensagem longa saem em ordem. Uma parte que falta depois de uma parte achada é mais nova que ela e, se tivesse saído, estaria na leitura.
- **Teste novo** em `test:entregalembretes` (agora **15/15** nos dois motores): 100 mensagens depois do envio, o aviso ausente da leitura fica incerto e nada é mandado; dentro da janela, sai uma vez pela nonce.
