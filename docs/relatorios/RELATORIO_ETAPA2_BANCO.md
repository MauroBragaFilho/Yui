# Relatório da etapa 2 (primeira rodada): banco `node:sqlite` com WAL

> 17/11/2026, Alice. Autorizada pelo Braga depois da validação da Liz (critérios em `docs/relatorios/RELATORIO_ETAPA1_CEREBRO.md` §8). Desenvolvimento **isolado**: nada foi commitado, a produção não foi tocada, o `sql.js` continua sendo o padrão e os bancos reais de desenvolvimento não foram alterados.

## 1. Resumo

- **Camada nova no `src/database/db.js`.** Cada banco escolhe o motor pelo nome, na variável **`YUI_DB_NATIVE`** (ex.: `newswire`; `*` = todos). Vazia, que é o padrão, mantém tudo no `sql.js`, como hoje.
- **Mesmo contrato nos dois motores** (`prepare().get/all/run` e `transaction`), com as diferenças igualadas (§3).
- **Ferramenta de migração e volta:** `scripts/banco-nativo.mjs`, com os comandos `estado`, `migrar`, `reverter` e `restaurar`, backup com SHA-256 e manifesto.
- **Banco representativo:** o **`newswire`** foi migrado numa **cópia isolada** e exercitado com o código real do repositório da Yui. Deu o mesmo resultado nos dois motores e ficou **cerca de 50 vezes mais rápido** para gravar.
- **Teste novo** (`tests/test-db-native.js`, 11 testes) na CI: paridade, trava, migração, volta, restauração, queda no meio da escrita, reinício e concorrência entre processos. **CI 42/42.**

## 2. Inventário (critério "antes" da Liz)

### Bancos SQLite

São 10, todos abertos pelo `initDatabase` do `db.js` e acessados pelo `getDbWrapper`. Nenhum código de `src/` usa o objeto cru do `sql.js`.

| Banco | Escritores principais | Transação | Entra no backup |
|---|---|---|---|
| `core` | `guildRepo` (canais), `publicationRepo` (publicações) | não | sim |
| `newswire` | `engines/newswire` → `newsRepo.insertMany` | **sim** | não |
| `gta-diario` | `engines/gtao` → `dailyRepo.saveDaily` | não | não |
| `gta-semanal` | `engines/gtao` → `weeklyRepo.saveWeekly`, `purgeInvalidWeekly` | não | não |
| `social-youtube` | `youtubeRepo` (seguir, modo live, itens vistos) | não | sim |
| `social-twitch` | `twitchRepo` (seguir, estado da live) | não | sim |
| `memory-personal` | `core/memory/store.js` (`remember`, `forget`) | não | sim |
| `memory-discord` | `store.js` (`touchUser`, `remember`, `purgeExpired`, administração) | não | sim |
| `memory-context` e `memory-context-personal` | `core/context/contextStore.js` (desligado por padrão) | **sim** (+ `VACUUM`, `secure_delete`) | sim |

### Arquivos JSON de estado

Lembretes, relatório matinal, listas, `secrets/*.json`, `src/data/*.json` (banimentos, servidores aceitos, ferramentas por servidor, caches) e o rádio. **Não fazem parte desta troca:** o `node:sqlite` só substitui os `.db`.

O inventário apontou gravações **não atômicas** que valem uma correção à parte: `relatorio-matinal.json`, `accepted_servers.json`, os quatro JSON de servidor do `llmHandler`, `config.json`, o rádio e os caches do semanal.

### Dependentes do formato do arquivo

Precisam de ajuste **antes** de o banco correspondente migrar:

- **`core/memory/backup.js`** e o `fingerprint` do `scripts/backup-offsite.mjs` copiam os bytes do `.db`. Com WAL, precisam de cópia consistente (`VACUUM INTO` ou `backup()` do `node:sqlite`, os dois já testados).
- **`core/context/contextStore.js`:**
  - a quarentena faz `rename` com o arquivo aberto (agora existe `closeDatabase` para fechar antes);
  - o `secure_delete` e o `VACUUM` têm testes que leem os bytes do `.db`.

## 3. Diferenças entre os motores e como ficaram iguais

| Diferença | `sql.js` | `node:sqlite` cru | Na camada nova |
|---|---|---|---|
| Booleano como parâmetro | grava 1/0 | erro | vira 1/0 |
| Inteiro numa coluna TEXT | `'5'` | `'5.0'` (manda todo número como REAL) | inteiro de 32 bits vai como inteiro → `'5'`; acima de 32 bits continua REAL, igual ao `sql.js` |
| Linha lida | objeto comum | objeto sem protótipo | objeto comum |
| Consulta sem resultado | `null` (no wrapper) | `undefined` | `null` |
| Parâmetro nomeado sem prefixo | grava NULL calado | grava o valor | nenhum chamador usa (inventário) |
| `undefined` como parâmetro | erro | erro | erro (igual) |
| Gravação | regrava o arquivo inteiro a cada escrita | só o que mudou (WAL) | `saveDatabase` no nativo não faz nada |

**Outras garantias da camada:**
- **Trava:** o `sql.js` se recusa a abrir um banco que está no formato WAL (ou que tem `-wal` ao lado). Assim os dois motores nunca escrevem no mesmo arquivo, e o antigo nunca regrava por cima do novo.
- **O `node:sqlite` só é carregado quando um banco nativo é pedido,** para não aparecer o aviso "experimental" à toa.
- **Configuração de cada banco nativo:** `journal_mode=WAL`; `synchronous=NORMAL` (sobrevive à morte do processo; só uma queda de energia pode perder a última transação); `busy_timeout=5000` (outro processo escrevendo faz este esperar, em vez de falhar).

## 4. Arquivos modificados

| Arquivo | Mudança |
|---|---|
| `src/database/db.js` | Motor nativo atrás de `YUI_DB_NATIVE`; trava do `sql.js` contra WAL; `isWalFile`, `getDatabaseEngine`, `closeDatabase`, `nativeDatabaseNames`; transação nos dois motores. O caminho do `sql.js` não mudou |
| `scripts/banco-nativo.mjs` (novo) | `estado`, `migrar` (backup + SHA-256 + manifesto + WAL + conferência), `reverter` (checkpoint + diário clássico + leitura pelo `sql.js`), `restaurar` (confere o SHA-256 e apaga `-wal`/`-shm`) |
| `tests/test-db-native.js` (novo) | 11 testes (§5) |
| `package.json`, `scripts/run-ci.mjs` | `test:dbnative` na CI |
| `.gitignore` | `*.db-wal` e `*.db-shm`: podem ter texto pessoal |
| `docs/` | Este relatório, o contexto e o índice |

## 5. Testes

| Suíte | Antes da etapa 2 | Depois |
|---|---|---|
| `npm run test:ci` | 41/41 | **42/42** (nova: `test:dbnative`) |
| `test:dbnative` (novo) | — | **11/11** |
| Suítes de banco fora da CI: `dbatomic`, `backupoffsite`, `cleanbootstrap`, `youtubelive` | — | todas ok (`youtubelive` 18/18) |
| App (`apps/yui-app`) | 58/58 | 58/58 |
| `researchentries`, `research`, `tts-ia`, `llmlimits` | 2 falhas antigas, 70/0, 1 falha antiga, falha antiga | **idênticos** |
| Teste de subida igual ao do atualizador | ok | ok em 14 s (tudo no `sql.js`) e **ok em 11 s com `YUI_DB_NATIVE=newswire`** (cria `-wal` e `-shm` só para ele) |

**O que o `test:dbnative` prova:**
- as mesmas operações dão resultados idênticos (`deepStrictEqual`) nos dois motores, incluindo transação, reversão por erro, transação aninhada e chave duplicada;
- a escrita do nativo já está no arquivo, sem regravar o banco inteiro;
- a trava funciona;
- a migração, a volta e a restauração funcionam, e um backup adulterado é recusado;
- **queda:** um processo é morto à força (`SIGKILL`) no meio de uma rajada de transações, e não sobra transação pela metade nem se perde o que foi confirmado;
- **reinício:** o banco reabre pela Yui e aceita escrita;
- **concorrência:** dois processos escrevem (40 lotes de 50 cada) enquanto um terceiro lê. Nada se perde e quem lê nunca vê lote pela metade.

## 6. Banco representativo: `newswire` em cópia isolada

Duas cópias idênticas do `database/newswire.db` de desenvolvimento (mesmo SHA-256). A cópia A ficou no `sql.js`; a cópia B foi migrada com `scripts/banco-nativo.mjs migrar`. Nas duas rodou o **código real** (`schemas.js` + `newsRepo`):

| Conferência | `sql.js` (A) | nativo (B) |
|---|---|---|
| Linhas antes | 15 | 15 |
| 3 últimas notícias (`getLatest`) | iguais | iguais |
| Campos do `getByUrl` | iguais | iguais |
| `insertMany` (2 novas; repetidas: 0) | 2 / 0 | 2 / 0 |
| ID numérico gravado | `'900001'` (texto) | `'900001'` (texto) |
| **200 gravações uma a uma** | **583 ms** | **11 ms** |
| Memória do processo de teste | 67 MB | 50 MB |
| Integridade | ok | ok |

**Antes de migrar:** backup com SHA-256 conferido, manifesto (contagens, hash do esquema, índices) e verificação de integridade.

**Depois de migrar:** mesmas contagens, mesmo esquema e mesmo índice (`idx_news_published_at`). Depois o `reverter` devolveu o formato clássico, e o `sql.js` leu as 217 linhas com a integridade ok.

## 7. Procedimento de rollback (por banco)

1. Parar a Yui.
2. `node scripts/banco-nativo.mjs reverter database/<nome>.db`: checkpoint do WAL, volta ao diário clássico e confere que o `sql.js` lê com as mesmas contagens.
3. Tirar `<nome>` de `YUI_DB_NATIVE`.
4. Subir a Yui.

**Se o arquivo estiver danificado:** `node scripts/banco-nativo.mjs restaurar <backup>.db database/<nome>.db` (confere o SHA-256 do manifesto) e tirar o nome da variável. A trava impede o passo errado: o `sql.js` não abre o banco ainda em WAL.

## 8. O que esta rodada NÃO fez (próximas rodadas da etapa 2)

1. **Backup consistente com WAL** no `backup.js` e no fingerprint do `backup-offsite.mjs`. É pré-requisito para migrar qualquer banco que entra no backup (`core`, `social-*`, `memory-*`).
2. Migrar os bancos sem dependência de arquivo, um por vez: `gta-diario`, `gta-semanal` e `core`; depois `social-youtube` e `social-twitch`.
3. Memória: `memory-personal` e `memory-discord`.
4. Contexto (`memory-context*`): ajustar a quarentena (fechar antes do `rename`), o `secure_delete` com WAL (checkpoint) e os testes que leem os bytes do `.db`.
5. **Ligar em produção:** nada foi ligado. Para o notebook, o roteiro é:
   1. parar a Yui;
   2. rodar `migrar` em cada banco;
   3. pôr `YUI_DB_NATIVE` no `.env`;
   4. subir a Yui e acompanhar.

   Só com a autorização do Braga, depois da validação da Liz.

## 9. Achados que já existiam (fora do escopo, valem correção à parte)

- **Ordem errada das notícias:** `news_articles.published_at` é gravado como texto em formato local (`8/6/26, 8:00 AM`), então o `ORDER BY` é alfabético. A notícia de 27/08 aparece depois da de 06/08.
- **Testes escrevendo nos bancos reais:** `test-social`, `test-gtao` e `test-newswire` usam os bancos reais, sem pasta temporária. Por isso existem as tabelas órfãs `test_t`, `test_gta` e `test_nw` nos `.db` de desenvolvimento.
- **Gravações JSON não atômicas,** listadas na §2.

## 10. Validação da Liz (17/11/2026)

Enviado como mensagem no chat dela.

**Resultado:** **primeira rodada aprovada tecnicamente, com ressalvas.**
- Ela validou pelo relatório da mensagem; o arquivo não está acessível para ela, porque não foi commitado.
- Aprovados: a camada compatível, a escolha do motor por banco, o carregamento sob demanda, o WAL e os pragmas, a migração e o rollback, os testes de concorrência e recuperação e o comparativo do `newswire`.
- Pendentes: o backup consistente e a migração dos outros bancos.
- **Produção: não autorizada.**

### Critérios acrescentados por ela

- **A. Backup consistente com WAL:**
  - funciona com o banco aberto e recebendo gravações;
  - não depende de copiar só o `.db`;
  - preserva estrutura, índices, dados e demais objetos;
  - tem SHA-256 e manifesto verificável;
  - restaura numa pasta isolada, com o banco original intocado;
  - é testado com gravações acontecendo durante o backup.
- **B. Verificação de integridade ampliada:** além do `integrity_check`:
  - `foreign_key_check` (quando houver chave estrangeira);
  - tabelas e contagens;
  - índices, triggers e views;
  - `sqlite_sequence`;
  - tipos e valores devolvidos pelas consultas;
  - registros órfãos.

  O hash do esquema não pode ser a única evidência.
- **C. Testes nunca escrevem nos bancos reais.** Corrigir `test-social`, `test-gtao` e `test-newswire` **antes** de migrar os respectivos bancos. Toda suíte usa pasta temporária, com limpeza no fim, e **falha na hora se estiver apontando para a pasta de bancos reais**.
- **D. Um único dono por banco,** mesmo com WAL: a separação YuiCerebro × YuiBot não pode reintroduzir gravação concorrente por caminhos diferentes.
- **E. Observabilidade e rollback:**
  - o relatório de saúde mostra o motor de cada banco, o tamanho do `.db`, do `-wal` e do `-shm`, o estado do checkpoint, erros de bloqueio e de tempo esgotado, o tempo de consulta e de gravação, e as falhas de recuperação;
  - o rollback é testado também **depois de uma sequência realista de gravações**, não só logo após migrar.

### Ordem que ela aprovou

1. Backup com WAL.
2. GTA diário e semanal, um de cada vez.
3. `core`, depois de validar todos os consumidores e o backup.
4. YouTube e Twitch, um por vez.
5. Memória pessoal e do Discord, com atenção a privacidade e retenção.
6. Contexto: só depois de resolver a quarentena, o `secure_delete` e a recuperação.
7. Validação final de todos os bancos.

Se algum banco do GTA também depender de cópia direta do `.db`, ele também precisa do backup consistente.

### Achados antigos

Ficam fora da etapa 2:
- a ordenação das notícias vira tarefa independente;
- as gravações JSON não atômicas vão para uma etapa posterior.

A exceção é o isolamento dos testes, que vem **antes** de migrar os bancos.

### Condições para continuar

- Isolado.
- Um banco por vez.
- Relatório comparativo por banco.
- `sql.js` como padrão global.
- Sem produção, sem commit e sem push.

A migração em produção depende de uma nova validação dela e da autorização explícita do Braga.

## 11. Segunda rodada (17/11/2026): critérios da Liz, backup com WAL e bancos do GTA

Isolada, como a primeira: nada commitado, produção intocada, o `sql.js` continua sendo o padrão e os bancos reais de desenvolvimento ficaram com o mesmo SHA-256 antes e depois.

### 11.1 Critérios da Liz

| Critério | Situação | Como |
|---|---|---|
| **A. Backup consistente com WAL** | **Feito** | Veja abaixo |
| **B. Integridade ampliada** | **Feito** | Veja abaixo |
| **C. Testes nunca nos bancos reais** | **Feito** | Veja abaixo |
| **D. Um único dono por banco** | **Mantido como regra de arquitetura** | Hoje há um processo só. A etapa 3 (processo separado) define o dono de cada banco antes de separar. O WAL só torna segura a convivência que existir |
| **E. Observabilidade e rollback** | **Feito** | Veja abaixo |

**A. Backup consistente com WAL:**
- Módulo novo `src/database/snapshot.js`. Arquivo clássico ou JSON é copiado byte a byte, como antes. Arquivo WAL ganha um retrato consistente pelo `VACUUM INTO`, conferido (formato clássico e `integrity_check`).
- O `backup.js` da memória usa esse retrato. A cópia em claro fica numa pasta privada temporária e nunca entra na pasta do backup.
- A restauração grava num temporário, apaga `-wal`, `-shm` e `-journal` velhos e só então troca. Se o banco estiver aberto, para sem mexer em nada.
- O fingerprint do backup externo inclui o `-wal`. Sem `-wal`, o fingerprint é idêntico ao antigo.
- Novas tentativas em erro de I/O, BUSY ou "unable to open".
- **Teste novo:** `tests/test-backup-wal.js`, com 203 verificações, estável em 6 execuções. Inclui 30 cópias e 6 backups cifrados feitos enquanto outro processo grava e fecha a conexão, além da restauração em pasta isolada com o original intocado.

**B. Integridade ampliada:** o `scripts/banco-nativo.mjs` compara, nos dois motores e pela mesma consulta:
- `integrity_check` e `foreign_key_check`;
- todos os objetos do esquema (tabelas, índices, triggers, views), com o SQL de cada um;
- o `sqlite_sequence`;
- por tabela, a contagem e o hash do tipo e do valor de cada célula (`typeof` + `quote`). "5", 5 e 5.0 dão hashes diferentes; o teste confere.

**C. Testes nunca nos bancos reais:**
- Helper `tests/helpers/isolatedDatabaseDir.js`: cria uma pasta temporária, define `DATABASE_DIR` e **falha na hora** se apontar para a pasta real ou para dentro dela.
- `test-social`, `test-gtao` e `test-newswire` corrigidos. O `test-social` continua com as mesmas 28 verificações.
- Os outros 20 testes que abrem banco já estavam isolados.
- As tabelas órfãs `test_t`, `test_gta` e `test_nw` continuam nos `.db` de desenvolvimento. Removê-las é decisão do Braga.

**E. Observabilidade e rollback:**
- `databaseStats()` no `db.js`: para cada banco, motor, tamanhos do `.db`, `-wal` e `-shm`, ponto de checkpoint automático, leituras e gravações com tempo médio e máximo, bloqueios, erros (código e mensagem curta, sem SQL nem parâmetros), falhas e novas tentativas de abertura. Inclui os bancos que **não abriram**.
- **Relatório de saúde:** linha nova "Bancos" (ex.: `Bancos: 10 (9 sql.js, 1 nativo), 2,3 MB, sem alertas`). Alerta quando há `-wal` grande ou checkpoint parado, bloqueios, erros, falha ao abrir ou gravação lenta. A mensagem de erro sai cortada, em uma linha e com os trechos entre aspas trocados por reticências. O teste foi de 45 para 79 verificações.
- **Rollback depois de uso realista:** num teste, um gêmeo no `sql.js` e o banco migrado recebem a mesma sequência (3 ciclos de lotes em transação, atualizações, exclusões, transações que falham, fecha e reabre). Terminam **iguais célula por célula**, antes e depois do `reverter`.

### 11.2 Relatório comparativo por banco (cópias isoladas, código real dos repositórios)

| Banco | Operações exercitadas | Saídas `sql.js` × nativo | Conteúdo depois (tipo + valor, sem `created_at`) | Gravações | Reversão |
|---|---|---|---|---|---|
| `newswire` (15 linhas) | `getLatest`, `getByUrl`, `insertMany` em transação (novas e repetidas), ID numérico | iguais | iguais (217 linhas) | 200: **583 ms × 11 ms** | ok; o `sql.js` leu as 217 linhas |
| `gta-diario` (62 linhas) | `getLatestDaily`, `getDaily`, `saveDaily` (upsert de data existente e data nova) | iguais | iguais | 100: **396 ms × 7 ms** | ok; conteúdo igual, formato clássico |
| `gta-semanal` (3 linhas) | `getLatestWeekly`, `getLatestValidWeekly`, `saveWeekly` válido e inválido, `purgeInvalidWeekly` | iguais | iguais | 100: **327 ms × 5 ms** | ok; conteúdo igual, formato clássico |

A coluna `created_at` usa `CURRENT_TIMESTAMP` (hora da gravação) e fica fora da comparação de conteúdo, porque as cópias rodam em momentos diferentes. Todo o resto é comparado célula por célula. Na migração, contagens, índices e `sqlite_sequence` também conferiram.

### 11.3 Achados desta rodada (já corrigidos)

1. **Conexão somente leitura (`readOnly`) num banco WAL dá "disk I/O error" de vez em quando** se o `-shm` estiver sendo apagado no instante da abertura (o último processo a fechar o apaga). O retrato do backup abre a conexão no modo normal, só para ler, e tenta de novo.
2. **No Windows, abrir no instante em que outro processo fecha também pode falhar.** O `db.js` tenta de novo até 5 vezes (25 a 400 ms) e conta isso em `openRetries`. Teste novo: abrir e fechar 100 vezes enquanto outro processo grava, com zero falhas.
3. **`databaseStats()` não mostrava banco que falhou ao abrir.** Agora mostra (motor "não abriu").
4. **Método separado do objeto** (`const run = stmt.run`) quebraria com a primeira versão das estatísticas. Corrigido, com teste.
5. **Um teste meu esperava o fim de um processo filho tarde demais** e às vezes encerrava sem resumo. Corrigido; 8 rodadas seguidas com 16/16.

### 11.4 Testes da segunda rodada

| Suíte | Antes da rodada 2 | Depois |
|---|---|---|
| `npm run test:ci` | 42/42 | **43/43** (nova: `test:backupwal`) |
| `test:dbnative` | 11/11 | **16/16** (integridade ampliada, rollback realista, estatísticas, abrir e fechar sob escrita) |
| `test:backupwal` (novo) | — | **203 verificações** |
| `test:backupoffsite` | 15 | **22** (passo novo com banco WAL) |
| Relatório de saúde | 45 | **79** |
| `test:social` | 28 (nos bancos reais) | 28 (em pasta temporária) |
| `dbatomic`, `cleanbootstrap`, `youtubelive`, `jobguard` | ok | ok |
| App | 58/58 | 58/58 |
| Falhas antigas fora da CI (`researchentries` 2, `tts-ia` 1, `llmlimits`) | — | **idênticas** |
| Subida igual à do atualizador | ok | ok (12 s) |

### 11.5 Próximas rodadas

1. **`core`:** antes, conferir todos os consumidores (`publisher`, `guildRepo`, `integrations`, administração). Ele entra no backup, que agora já está pronto para WAL.
2. **`social-youtube` e `social-twitch`,** um por vez.
3. **`memory-personal` e `memory-discord`,** com atenção a privacidade e retenção.
4. **Contexto:** quarentena fechando o banco antes (`closeDatabase`), `secure_delete` com checkpoint e os testes que leem os bytes do `.db`.
5. **Validação final** de todos os bancos.

**Produção:** só depois de uma nova validação da Liz e da autorização do Braga.

## 12. Validação da Liz para a 2ª rodada (17/11/2026, chat novo "Contexto da Yui")

**Resultado:** **aprovada com ressalvas técnicas.** A, B, C e E aprovados; D é regra preservada. **Produção: não autorizada.**

**Ressalvas e verificações a incorporar na rodada do `core`:**
1. **Temporários em claro** (retrato do backup): permissão restritiva no NTFS, limpeza depois de falha, rotina que recolhe temporários abandonados depois de queda e prova de que não sobra arquivo em claro.
2. **Timestamps:** relógio controlado nos testes, para validar também o `created_at` em vez de só excluí-lo da comparação.
3. **Concorrência explícita:** dois leitores ao mesmo tempo; um escritor e vários leitores; dois escritores concorrentes; processo encerrado durante uma transação; reinício com WAL pendente.
4. **Monitoramento leve:** as estatísticas não podem fazer consultas frequentes demais na máquina de produção.

**Para a etapa 3, a regra D precisa ficar explícita:**
- qual processo é dono de cada banco;
- quem pode abrir conexão de leitura;
- quem pode escrever;
- como os outros processos pedem alterações;
- como impedir dois donos ao mesmo tempo.

**Rodada liberada:** desenvolvimento e testes isolados do `core`.

Condições:
- não alterar o banco real nem o padrão `sql.js`;
- não ligar `YUI_DB_NATIVE` em produção;
- sem commit e sem push;
- **mapear todos os consumidores do `core` antes**, apontando o que dificultaria o `core` pertencer ao YuiCerebro;
- manter rollback e evidências comparativas;
- registrar tudo como §13 (3ª rodada).

Os bancos seguintes esperam a revisão da Liz e a decisão do Braga.

## 13. Terceira rodada (17/11/2026): banco `core` e as 3 verificações extras

Isolada: nada commitado, produção intocada, o `sql.js` continua sendo o padrão, os bancos reais ficaram com o mesmo SHA-256 e não sobrou nenhuma pasta `yui-snap-*` no TEMP real.

### 13.1 Quem usa o `core` e quem deve ser o dono (regra D para a etapa 3)

| Consumidor | Operação | Lado |
|---|---|---|
| `src/discord/publisher.js` (notícias, diário, semanal, YouTube, Twitch) | `guildRepository.getAll`, `publicationRepository.isPublished` / `getPublished` / `recordPublication` | Discord (YuiBot) |
| `src/discord/commands/setup.js` | `guildRepository.setChannel` (canais de notícias, diário e semanal) | Discord |
| `src/events/guildDelete.js` | `guildRepository.delete` | Discord |
| `src/core/api/admin.js:181` | `guildRepository.setChannel` (painel) | API |
| `src/core/api/integrations.js:192` | `guildRepository.get` (painel) | API |

**Conclusão:** o `core` guarda a configuração de canais do Discord e o registro do que já foi publicado em cada servidor. O **dono natural é o YuiBot**, o adaptador do Discord, e não o cérebro.

**O que dificulta a separação:** a API, que vai para o YuiCerebro, grava no `core` (`admin.js:181`) e lê dele (`integrations.js:192`).

**Proposta para a etapa 3:**
1. Só o YuiBot abre o `core` para escrever.
2. A rota do painel que grava canal vira um **pedido ao adaptador** pelo canal WebSocket.
3. A leitura do painel também vai por pedido ao adaptador, ou por uma conexão só de leitura declarada.
4. Para impedir dois donos ao mesmo tempo, sugiro uma **trava de dono por banco**: um arquivo `<banco>.owner` com o processo e a hora, conferido na abertura para escrita. Um segundo processo que tentar abrir como dono é recusado e o recusa vai para o relatório de saúde.

O mesmo levantamento será feito para cada banco nas próximas rodadas.

### 13.2 Comparativo do `core` (cópias isoladas, código real)

Cópias A (`sql.js`) e B (migrada), com o mesmo SHA-256 da cópia do `database/core.db` de desenvolvimento (1 servidor, 338 publicações). A migração conferiu as contagens, o índice `idx_published_lookup` e o `sqlite_sequence`.

| Conferência | Resultado |
|---|---|
| Saídas do código real: `getAll`, `get`, upsert de canal (servidor novo, mesma linha em outra coluna, servidor existente), tipo de canal inválido recusado, publicação duplicada (a tabela não tem UNIQUE), `isPublished`, `getPublished` (a mais nova), exclusão e exclusão repetida | **idênticas** nos dois motores |
| Conteúdo depois (tipo + valor de cada célula, inclusive `sqlite_sequence` = 540) | **idêntico**, antes e depois do `reverter` (formato clássico de volta) |
| 200 publicações registradas uma a uma | **789 ms × 11 ms** |

### 13.3 Datas e horas (verificação extra 2)

As colunas de data do `core` (`created_at`, `updated_at`, `published_at`) vêm do `CURRENT_TIMESTAMP` do próprio SQLite, e não do relógio do JavaScript. **Não dá para congelar esse relógio sem mudar o SQL da Yui**, então não fingimos. Em vez de só excluir essas colunas, conferimos nos dois motores:
- o tipo (`text`);
- o formato exato (`AAAA-MM-DD HH:MM:SS`, UTC);
- que a data cai dentro da janela de execução;
- que o upsert **renova** o `updated_at`;
- que o `created_at` de um registro novo vem do valor padrão e é igual ao `updated_at` na criação.

Tudo passou igual nos dois motores. As outras colunas são comparadas célula por célula. Onde a data vier do JavaScript (`Date`), o relógio controlado nos testes resolve; o `core` não tem esse caso.

### 13.4 Arquivos temporários em claro do backup (verificação extra 1)

Só o banco WAL gera cópia em claro, porque o backup precisa de um retrato consistente para cifrar. O banco clássico e os JSON continuam sendo lidos direto, sem gravar nada.
- **Pasta privada `yui-snap-XXXXXX` no TEMP**, protegida **ainda vazia**, antes de qualquer byte:
  - no Windows, `icacls` tira a herança e deixa controle total só para o usuário atual, o SYSTEM (`S-1-5-18`) e os Administradores (`S-1-5-32-544`), por SID, porque o Windows do notebook é pt-BR;
  - a permissão é **lida de volta e conferida** (SDDL `D:PAI(...)`: sem herança, só esses SIDs);
  - fora do Windows, `chmod 700`.
- **Se a permissão falhar, a cópia em claro não é gravada** e o backup daquele banco para com erro claro.
- **Limpeza:** a pasta é apagada no fim, com sucesso ou com erro. Cada backup começa **recolhendo pastas `yui-snap-*` abandonadas** há mais de 10 minutos (sobra de processo morto). Nada mais do TEMP é tocado: links e junções nunca são seguidos.
- As conexões do retrato usam `temp_store=MEMORY`, então o SQLite não espalha arquivos de ordenação fora da pasta protegida.
- **Testes** (o `test:backupwal` foi de 203 para **237 verificações**):
  - permissão conferida;
  - falha da permissão, simulada e real, sem nada gravado;
  - processo morto à força **no meio** do retrato: a sobra fica protegida, não é apagada enquanto é recente e é recolhida depois. Iscas parecidas no TEMP (`yui-snap-abc`, uma junção, um arquivo) ficaram intactas;
  - no fim, nenhum `.db`, `-wal`, `-shm` ou `yui-snap-*` sobra no TEMP do teste nem no real.
- **Pendência:** em produção a Yui roda como SYSTEM. O código trata esse caso, mas só dá para confirmar no notebook, com `node scripts/backup-offsite.mjs --verify` depois do deploy autorizado.

### 13.5 Concorrência explícita (verificação extra 3)

O `test:dbnative` foi de 16 para **19 testes**, estável em 5 rodadas seguidas. Cobertura completa:

| Cenário pedido | Teste |
|---|---|
| Dois leitores ao mesmo tempo | Dois processos leitores, com conexão de longa duração (como o cérebro teria), e um escritor: ninguém vê lote pela metade nem o número voltar |
| Um escritor e vários leitores | Um escritor e três leitores em processos próprios: nada se perde e as leituras são sempre lotes inteiros e crescentes |
| Dois escritores | Dois processos escrevendo (40 lotes de 50 cada) e um leitor: total exato |
| Processo encerrado durante uma transação | O processo é morto **dentro de uma transação aberta** (3.000 linhas não confirmadas): o lote aberto some inteiro |
| Reinício com WAL pendente | No mesmo teste, os 5 lotes confirmados estavam **só no `-wal`** (conferido: `-wal` > 0). A Yui reabre, recupera os 5 lotes e a integridade dá ok |
| Abrir e fechar sob escrita | 100 aberturas e fechamentos com outro processo gravando: zero falhas |

### 13.6 Peso do acompanhamento (pedido da Liz)

- **Medido com 10 bancos nativos abertos:** uma leitura completa com a medição ligada leva **4,3 µs**. O `databaseStats()` leva **3 ms** para os 10 bancos.
- O `databaseStats()` só roda quando o relatório de saúde é montado (relatório das 08:00 e relatório matinal), com um `PRAGMA` por banco nativo.
- A medição por operação é só um par de leituras de relógio.

### 13.7 Testes da terceira rodada

| Suíte | Antes | Depois |
|---|---|---|
| `npm run test:ci` | 43/43 | **43/43** |
| `test:dbnative` | 16 | **19** |
| `test:backupwal` | 203 | **237** |
| `test:backupoffsite` | 22 | **23** (nenhum `yui-snap-*` nem `.db` sobra no TEMP) |
| `dbatomic`, `cleanbootstrap`, `youtubelive`, `social`, `jobguard` | ok | ok |
| App | 58/58 | 58/58 |
| Falhas antigas fora da CI | — | **idênticas** |
| Subida igual à do atualizador | ok | ok (12 s) |

### 13.8 Limitações e próximos passos

- **Backup que falha no meio:** a pasta `backup-<data>` daquele lote fica parcial, com arquivos cifrados e sem manifesto. Já era assim antes, e não vaza nada em claro. Vale uma limpeza à parte.
- **Próxima rodada:** `social-youtube` e `social-twitch`, um por vez, com o mesmo levantamento de dono. Depois memória e contexto.
- **Produção:** só depois da validação da Liz e da autorização do Braga.

## 14. Validação da Liz para a 3ª rodada (17/11/2026)

**Resultado:** **aprovada.**
- Aprovados: a migração do `core`, a compatibilidade entre os motores, os temporários com ACL, a concorrência, o monitoramento e o rollback.
- O YuiBot é o dono natural do `core`, e a API pede ao adaptador pelo WebSocket.
- **Produção: não autorizada.**

**Exigências para a trava de dono (etapa 3):**
- criação **atômica**: dois processos nunca assumem ao mesmo tempo;
- identifica o processo e a hora em que pegou a trava;
- recusa uma segunda abertura para escrita;
- trata o encerramento inesperado com recuperação **segura** da trava abandonada, sem depender só do PID, que o Windows pode reutilizar;
- **nunca** encerra outro processo para liberar a trava;
- os conflitos aparecem no relatório de saúde.

O YuiCerebro **não assume** bancos automaticamente só porque hospeda a API.

**Pendências futuras registradas:**
- **Backup incompleto:** manifesto de conclusão, identificar backups incompletos, limpá-los com segurança e nunca considerar válido um backup sem manifesto íntegro.
- **Backup como SYSTEM:** validar a ACL num ambiente autorizado.

**Liberado:** a 4ª rodada, só o `social-youtube`.
- Antes: inventário dos consumidores, do dono natural, das leituras e escritas e do que dificulta a separação.
- Migração e rollback em cópia isolada, preservando todos os comportamentos.
- O `social-twitch` só depois da validação do YouTube.
- Mantidos: `sql.js` como padrão, nenhum banco real alterado, sem commit, sem push e sem produção.

## 15. Rodadas finais e fechamento da etapa 2 (17 e 18/11/2026)

O Braga autorizou **terminar a etapa 2 inteira de uma vez**, sem parar para a validação da Liz a cada rodada. Tudo foi feito isolado e vai num relatório consolidado para a revisão dela. **Produção: só com o OK do Braga.** Nada commitado. Os bancos reais ficaram intocados.

### 15.1 Comparativo dos bancos restantes (cópias isoladas, código real)

| Banco | Dono (etapa 3) | Operações exercitadas | Saídas `sql.js` × nativo | Conteúdo depois | Gravações | Reversão |
|---|---|---|---|---|---|---|
| `social-youtube` (7 assinaturas, 178 vídeos vistos) | YuiBot | migração de esquema (`ensureYoutubeSchema`), listagens por servidor e canal, assinatura nova com **booleanos** (gravados 1/0), duplicada ignorada, modo de live, vídeo visto novo e atualizado, remoções | iguais | iguais (sem as colunas de data do SQLite, conferidas à parte: tipo, formato e janela) | 200: 732 ms × 14 ms | ok |
| `social-twitch` (praticamente vazio: os dados vieram do próprio código, iguais nas duas cópias) | YuiBot | assinaturas (inclusive duplicada), listagens, estado de live com booleano, `is_live === 1`, remoções | iguais | iguais | 200: 709 ms × 9 ms | ok |
| `memory-personal` e `memory-discord` (vazios no desenvolvimento) | **YuiCerebro** | 12 operações: lembrar, deduplicar, `recall`, listar, as 3 consultas de administração, esquecer, esquecer de novo, apagar pela administração, **purga depois de 45 dias**, esquecer tudo | iguais (hash de cada uma) | **iguais inclusive nas datas**, com relógio controlado | 200 lembranças: 3.240 ms × 1.408 ms | ok |
| `memory-context` e `memory-context-personal` | **YuiCerebro** | a suíte inteira do contexto (67 testes) nos dois motores | 67/67 nos dois | apagamento seguro provado também no `-wal` e no `-shm` | — | — |

**Lição do relógio controlado:** a primeira versão avançava 1 s a cada leitura de `Date.now()`. Os motores leem o relógio um número diferente de vezes, então as datas divergiram. E como os dados de teste eram apagados no fim, o "conteúdo igual" passou de mentira, porque os bancos terminavam vazios. A versão certa mantém o relógio **parado**, avança só quando o teste manda e **mantém** os dados para comparar. Os números da tabela são da versão certa.

### 15.2 Contexto no motor nativo (agente)

- **Apagamento seguro:** depois de apagar, aparar ou purgar, há checkpoint do WAL, então o texto apagado não fica no `-wal`. No `sql.js` nada muda.
- **Quarentena de banco corrompido:** fecha o banco antes do `rename` (senão dá EBUSY no Windows) e leva junto o `-wal` e o `-shm`.
- **Proteção extra (minha):** a recusa da trava do `sql.js` ganhou o código `YUI_DB_WAL_NO_SQLJS`, e o contexto **nunca** põe em quarentena um banco recusado por esse motivo. Além disso, o caminho do arquivo sai da mensagem antes do teste de "corrompido". Assim, uma pasta com "corrupt" no nome não manda um banco bom para a quarentena.
- **Testes:** a suíte roda nos dois motores (`test:contextnative`), com 67/67 em cada. A contraprova confirma que, sem o conserto, o nativo falharia em 6 testes.

### 15.3 Backup só vale com manifesto (agente; pendência da Liz)

- **Manifesto v2:** gravado por último, de forma atômica, com o hash de cada arquivo cifrado e um **selo** que confere, sem a chave, que o manifesto está inteiro.
- **Restaurar e conferir recusam** lote sem manifesto, manifesto truncado ou adulterado, chave errada e arquivo faltando ou diferente. Nenhuma recusa grava nada no destino.
- **Backups antigos (v1)** continuam válidos.
- **Incompletos:** são identificados, e os abandonados há mais de 30 minutos são limpos, sem nunca tocar num completo nem seguir link ou junção.
- **Backup externo:** **nunca envia lote incompleto** e tira do repositório os que uma versão antiga tenha enviado.
- **Testes:** backup da memória de 6 para **13**; backup externo de 23 para **36**.

### 15.4 Validação final (todos os bancos)

| Verificação | Resultado |
|---|---|
| `npm run test:ci` no padrão (`sql.js`) | **44/44** |
| `npm run test:ci` com **todos os bancos no nativo** (`YUI_DB_NATIVE=*`) | **44/44** |
| App, padrão e tudo nativo | **58/58** e **58/58** |
| Subida igual à do atualizador, padrão e tudo nativo | ok e ok (cria `-wal` e `-shm` para os 8 bancos que sobem) |
| Suítes de banco fora da CI nos dois modos (`dbatomic`, `backupoffsite`, `cleanbootstrap`, `youtubelive`, `social`, `memperm`) | ok nos dois |
| Falhas antigas (`researchentries` 2, `tts-ia` 1, `llmlimits`) | idênticas nos dois modos |

**O que a validação "tudo nativo" achou e corrigi:**
- 5 suítes da CI (`core`, `core-api`, `panel`, `approvals`, `routes`), o teste do app e o de contexto passavam em todas as verificações, mas **falhavam ao apagar a pasta temporária**: no Windows não se apaga um banco nativo aberto.
  - O `db.js` ganhou `closeAllDatabases()`, que também serve para um desligamento limpo da Yui.
  - Esses testes passaram a fechar os bancos antes de apagar.
- O `test:dbatomic` testa o mecanismo de gravação do próprio `sql.js` e agora fixa esse motor.

### 15.5 O que a etapa 2 entrega

O motor nativo está pronto para os 10 bancos:
- **escolha por banco** (`YUI_DB_NATIVE`), com o `sql.js` ainda como padrão;
- **trava** contra os dois motores no mesmo arquivo;
- **migração, reversão e restauração** com backup verificado;
- **integridade completa;**
- **backup consistente,** com os temporários protegidos e só válido com manifesto;
- **acompanhamento** no relatório de saúde;
- **testes de concorrência e de queda.**

### 15.6 Para ligar em produção (só com o OK do Braga)

1. Commit e push (deploy). Com o `YUI_DB_NATIVE` vazio, nada muda de comportamento.
2. No notebook, com a Yui **parada**: `node scripts/banco-nativo.mjs migrar database/<banco>.db` banco a banco (começando pelos do GTA e pelo `newswire`), e o nome do banco em `YUI_DB_NATIVE` no `.env`.
3. Subir a Yui e acompanhar o relatório de saúde.
4. Conferir a ACL do backup rodando como SYSTEM (`node scripts/backup-offsite.mjs --verify`).
5. Rollback por banco: parar, `reverter`, tirar o nome da variável, subir.

### 15.7 Achados fora do escopo

- **Pastas `yui-ag-*` no TEMP:** algum teste antigo cria e não apaga (já existiam antes desta etapa). Vale corrigir à parte.
- **Sobras das minhas rodadas desta noite:** algumas pastas `yui-core-*`, `yui-api-*`, `yui-panel-*`, `yui-routes-*` e `yui-context-*` no TEMP, só com dados sintéticos de teste, criadas antes da correção. O sistema de segurança bloqueou a remoção automática; podem ser apagadas à mão.
- A ordem das notícias (data gravada como texto) continua como tarefa à parte.

**Etapa 2: concluída em ambiente isolado.** Falta a revisão consolidada da Liz e o OK do Braga para a produção.
