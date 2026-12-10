# B2.7: MemoryStore (abstração, não migração)

Critério da Liz: interface documentada e adaptador atual testável sem tocar no banco de produção. Esta etapa **não troca motor, não move dado e não muda quem chama hoje**. Contrato de origem: C.6 de `B2_1_Auditoria_e_Contratos.md`.

Entregas:
- Interface: `src/core/memory/memoryStore.js` (JSDoc + `validarAdaptador`).
- Adaptador do motor atual: `src/core/memory/adaptadores/sqljs.js` (camada fina sobre `store.js` e `db.js`) (o `nodesqlite.js`, que era o mesmo adaptador exigindo node:sqlite, foi removido na poda da Fase 1: nada o usava em produção; `criarAdaptadorSqlJs({ nome: 'native', motorEsperado: 'native' })` faz o mesmo).
- Teste: `npm run test:memorystore` (`tests/test-memorystore.js`, registrado em `SUITES`, roda sob o bloqueio de integração externa do CI).

## 1. Mapa de persistência (quem lê e grava o quê)

### 1.1 Bancos SQLite via `src/database/db.js`

`db.js` guarda uma instância por nome em `database/<nome>.db` (`DATABASE_DIR`). Motor por banco: `sql.js` (padrão; banco inteiro na RAM e o **arquivo inteiro é regravado, tmp + rename, a cada escrita fora de transação**) ou `node:sqlite` com WAL (`YUI_DB_NATIVE`, escrita incremental). Trava de dono por processo com `YUI_DB_OWNER_ROLE` (`owners.js`, `ownerLock.js`): cérebro e bot não abrem o mesmo banco.

| Banco | Dono (papel) | Quem lê/grava | Frequência típica |
|---|---|---|---|
| `memory-personal` | cérebro | `store.js` (`remember`, `recall`, `forget*`, `listMemories`) pela `facade.js`; backup (`backup.js`) lê | escrita rara (o dono pede ou a captura automática grava); leitura a cada conversa do dono (`recall`, `audit memory.read`) |
| `memory-discord` | cérebro | `store.js` + `adminList*`/`adminForget*` (dono), `purgeExpired` (scheduler, 1x/dia), `touchUser` (renovação, no máx. 1x/hora por pessoa na conversa) | leitura a cada conversa de terceiro (`buildMemoryBlock` -> `recall`); escrita a cada captura/renovação |
| `memory-context`, `memory-context-personal` | cérebro | `contextStore.js` (`openDbSink`: `load` na subida, `replaceScope` a cada troca de fala, `forget*`, `purge` por prazo; `secure_delete`, `VACUUM`, checkpoint TRUNCATE no nativo) | **a cada turno de conversa** (maior frequência de escrita do sistema) |
| `core` | bot | `guildRepo`, `publicationRepo` (configurações por servidor, mensagens publicadas) | baixa |
| `newswire` | bot | `newsRepo` | rajadas a cada ciclo de busca de notícias |
| `gta-diario`, `gta-semanal` | bot | `dailyRepo`, `weeklyRepo` | 1 a poucas por dia/semana |
| `social-youtube`, `social-twitch` | bot | `youtubeRepo`, `twitchRepo` | por ciclo de verificação |

Só `memory-*` entram na abstração `MemoryStore`. `memory-context*` fica de fora desta etapa de propósito: tem o próprio sink com requisitos de apagamento seguro (secure_delete, VACUUM, checkpoint do WAL) que merecem contrato próprio (ver 4).

### 1.2 Estado em JSON (fora do SQLite)

Todos gravam com arquivo temporário + `rename` (atômico) e mantêm o estado em memória; cada mudança regrava o arquivo inteiro.

| Arquivo | Código | Conteúdo | Frequência |
|---|---|---|---|
| `lembretes.json` | `src/reminders/store.js` | lembretes (até 200, 20 por pessoa) | por criação/disparo |
| `planos.json` | `src/core/planos/store.js` | planos com aprovação (validade 30 min) | por passo do plano |
| `<id>.json` por usuário | `src/handlers/listStore.js` | listas (fila por usuário, quarentena `.corrompido-*`) | por edição de lista |
| `monitores.json` | `src/cerebro/monitores/store.js` | monitores | baixa |
| `avisos-fila.json` | `src/core/avisos/fila.js` | fila de avisos | por aviso |
| `vinculos-live-amigos.json`, `live-amigos-diario.json` | `src/core/liveAmigos/store.js` | vínculos e contagem diária da live | baixa/diária |
| `relatorio-matinal.json` | `src/reminders/morning.js` | estado do relatório | diária |
| `search-budget.json` | `src/search/budget.js` | cota de pesquisa | por pesquisa |
| `server_settings.json`, `server_tools.json`, `accepted_servers.json`, `bans.json` | `core/api/integrations.js`, `tosHandler`, `banHandler` | configuração por servidor | baixa |
| `painel-config.json`, `ai-providers.json` (em `secrets/`) | `painelConfig.js`, `aiSettings.js` | configuração do painel e chaves de IA | baixa |
| `channel-secret.json`, `approval-channel.json`, `google-token.json`, `youtube-token.json` | `channel/secret.js`, `security/localChannel.js`, `integrations/google`, `live/credencial.js` | segredos e tokens | rara |
| `idempotencia-bot.json`, `processando-bot.json`, `supervisor-estado.json` | `discord/canalCerebro.js`, `processandoGuardado.js`, `supervisor.js` | controle de execução | alta (por pedido) |
| `core-audit.jsonl` (+ rotação), `interpretacao.jsonl` | `core/audit.js`, `inteligencia/observador.js` | auditoria e observação (acrescenta linhas) | **a cada evento** |
| caches: `ai-translate-cache.json`, `reddit-cookies-cache.json`, `cache.json` (weekly), `vehicles.json`, `radio_*.json` | engines gtao, services, music | cache regenerável | variável |

Backup: `src/core/memory/backup.js` cobre os bancos de memória e os JSON de estado (lembretes, planos, server_settings, server_tools, accepted_servers, bans) em manifesto cifrado.

### 1.3 Escritores lógicos da memória (o que a interface precisa cobrir)

`store.js` é o único código que fala com `memory-personal`/`memory-discord`: `initMemory`, `touchUser`, `remember`, `recall`, `forget`, `forgetAll`, `listMemories`, `purgeExpired`, `adminList*`, `adminForget*`. Chamadores: `facade.js` (bot via canal ou direto), `discordAdapter.js` (`recall`, `touchUser`, `remember` na captura automática), scheduler (`purgeExpired`), `adminWipe.js`, `backup.js`.

## 2. Interface `MemoryStore`

Definida em `src/core/memory/memoryStore.js`. Resumo (síncrona, porque o `db.js` é síncrono; o contrato C.6 da B2.1 usa `Promise`, e o envelope assíncrono entra com o adaptador do canal, não aqui):

| Operação | C.6 | Observação |
|---|---|---|
| `init()` | (novo) | idempotente |
| `put(principal, rec)` | `write` | idempotente por texto normalizado; terceiros ganham `expires_at` |
| `get(principal, id)` | `read` | só o próprio usuário; expirada de terceiro = `null` |
| `query(principal, {query, limit, type})` | `read` | relevância por tokens, importância e recência |
| `list(principal, {limit})` | `read` | |
| `expire()` | (retenção) | 30 dias sem interação; `MEMORY_RETENTION_DAYS=0` = permanente |
| `delete(principal, id)` / `deleteAll(principal)` | `delete` | direito de exclusão; `deleteAll` mantém os efeitos colaterais do `store.js` (planos, vínculo da live) |
| `transaction(escopo, fn)` | `transaction` | por banco; no sql.js é uma regravação, no nativo `BEGIN/COMMIT` |
| `health()` / `stats()` | `healthCheck` | motor, tamanho de `.db`/`-wal`/`-shm`, contagens e tempos (sem SQL nem texto) |
| `close()` | (novo) | sql.js grava antes; nativo faz checkpoint |

Fora de propósito (exige esquema novo, ou seja, migração): `update(id, patch)` e os campos `provenance`, `confidence`, `sensitivity`, `consent`, `history`, `authorizationRef` do C.6; `backup(dest)` (continua em `backup.js`, que já cobre o necessário e é um conjunto maior que um banco).

Regras herdadas (e testadas): o escopo vem do `principal` resolvido pelo backend; o chamador não escolhe banco; usuário bloqueado é recusado pelo `store.js`; o dono é permanente e isolado dos terceiros; terceiros são isolados entre si.

## 3. Adaptadores

- `sqljs.js`: `criarAdaptadorSqlJs()`. Delega a `store.js` (`remember`, `recall`, `forget`...), sem copiar regra. Só `get`, `transaction`, `health`, `stats` e `close` usam `db.js` diretamente. Reporta o motor que o `db.js` abriu.
- (removido) `nodesqlite.js`: `criarAdaptadorNodeSqlite()` era o mesmo adaptador, que **recusa abrir** se `YUI_DB_NATIVE` não incluir `memory-personal,memory-discord` (impede migrar por acidente). Quem escolhe o motor continua sendo o `db.js`.

Nada em produção importa estes arquivos. O caminho de produção segue `facade.js` -> `store.js` -> `db.js`.

## 4. Testes

`tests/test-memorystore.js` (pasta temporária em `os.tmpdir()`, `YUI_AUDIT_FILE` apontado para ela; nunca toca em `database/` nem em `C:\Yui`):
- contrato de forma (`validarAdaptador`), `init` idempotente;
- `put`/`get`/`query`/`list`, deduplicação, validação de conteúdo e tipo;
- isolamento entre usuários e entre dono e terceiros;
- terceiro com prazo de ~30 dias; vencida some da leitura e o `expire()` remove (inclusive usuário inativo há 31 dias); dono permanece;
- `transaction` com rollback;
- `health`/`stats` (e que a estatística não carrega texto);
- `delete`, `deleteAll`, `close`;
- o **mesmo contrato roda duas vezes**: sql.js e node:sqlite com WAL (mesmo processo; fecha, apaga os arquivos temporários e reabre com `YUI_DB_NATIVE`, porque o motor é escolhido na abertura).

Rodados também, sem regressão: `test:memret`, `test:context` (67 ok), `test:memperm`, `test:contextnative`.

## 5. Benchmark (informativo, não bloqueante)

Mini benchmark no próprio teste (`MEMSTORE_BENCH_N`, padrão 200): N inserts avulsos (fora de transação, o jeito do código de hoje) e N leituras `WHERE user_id=? ORDER BY ... LIMIT 8`, em tabela própria, banco temporário. Máquina do dono (PC Neon), Node v24.14.0, disco local do `%TEMP%` (tipo do disco não confirmado; **não é o HDD do notebook de produção**, então os números absolutos de escrita do sql.js ali tendem a ser piores):

| Motor | Escrita (ms/op) | Leitura (ms/op) | RSS delta | Arquivo |
|---|---|---|---|---|
| sql.js (N=500, 2 rodadas) | 5,8 a 5,9 | 0,42 a 0,55 | +3,8 a +4,6 MB | 127 KB |
| node:sqlite + WAL (N=500, 2 rodadas) | 0,12 | 0,15 a 0,18 | +0,1 a +0,3 MB | 123 KB + `-wal` 4,1 MB |
| sql.js (N=200) | 7,1 | 0,77 | +2,6 MB | 61 KB |
| node:sqlite + WAL (N=200) | 0,07 | 0,24 | +0,3 MB | 4 KB + `-wal` 1,8 MB |

Leitura: a escrita avulsa do sql.js custa ~50x mais (regrava o arquivo inteiro, e o custo cresce com o tamanho do banco: com 120 KB já são ~6 ms; com um banco de dezenas de MB, e num HDD, é o gargalo previsível). O nativo escreve incrementalmente. O `-wal` cresce até o checkpoint (aqui nenhum checkpoint rodou).

Limites da medição: banco minúsculo (o custo do sql.js escala com o tamanho), sem medir latência do event loop sob carga concorrente, sem medir recuperação após queda, e a RAM do sql.js (banco inteiro na memória) só aparece em bancos grandes. Os números servem de ponto de partida, não de prova para migrar.

## 6. Plano de migração futura (só com evidência e plano de retorno)

Nada aqui é executado nesta etapa.

1. **Evidência antes de mexer** (rodar na máquina de produção, com cópia dos bancos reais): repetir o benchmark com o tamanho real dos bancos e o disco do notebook; medir pico de event loop durante escrita (o `DatabaseSync` é síncrono e bloqueia, o sql.js também bloqueia ao regravar); medir RAM com o banco real aberto; queda forçada do processo no meio de escrita nos dois motores. Critério sugerido: ganho claro em escrita ou RAM **sem** piora de latência de leitura nem de recuperação.
2. **Um banco por vez**, começando pelo de menor risco e maior frequência de escrita (`memory-context`, depois `memory-discord`; `memory-personal` por último). Mecanismo já existente: `YUI_DB_NATIVE=<nome>`; o `db.js` converte o arquivo na abertura.
3. **Backup consistente antes** (`backup.js` / `scripts/backup-memory.mjs`) e checagem do manifesto; conferir contagem de linhas antes e depois.
4. **Plano de retorno já existente e testado**: `scripts/banco-nativo.mjs reverter` (checkpoint + `journal_mode=DELETE`) devolve o arquivo ao formato que o sql.js lê; remover o nome do `YUI_DB_NATIVE` e reiniciar. Não migrar sem ensaiar o retorno numa cópia.
5. **Operação do WAL**: um escritor lógico por banco (a trava de dono já garante), transações curtas, checkpoint periódico (o `-wal` do benchmark mostra o crescimento), backup que respeita o WAL (checkpoint antes de copiar), teste de recuperação.
6. **Troca de chamador por último**: só depois de o motor estável, migrar `facade.js` para chamar a interface `MemoryStore` (e, com a Fase B2.3, o contrato assíncrono do C.6). Isso é independente da troca de motor.
7. Não misturar com a ativação da Fase C (decisão da Liz) nem com mudança de esquema (campos do C.6).

## 7. Riscos

- `node:sqlite` ainda emite "ExperimentalWarning" no Node 24 e a API pode mudar; `DatabaseSync` é síncrono e bloqueia o event loop (igual ao sql.js, mas em outro padrão de custo: curto e frequente em vez de longo e raro).
- Windows: abrir WAL no instante em que outro processo remove `-wal`/`-shm` pode dar I/O error passageiro (o `db.js` já tenta de novo com espera curta).
- WAL e **apagamento seguro**: versões antigas do texto ficam no `-wal` até o checkpoint TRUNCATE (já tratado em `contextStore.js`; `store.js` da memória **não** faz checkpoint após `forget`/`forgetAll`: pendência a resolver antes de migrar `memory-*`, porque o direito de exclusão exige que o texto saia do disco).
- Backup copiando só o `.db` de um banco WAL perde escritas do `-wal`; o backup precisa de checkpoint antes.
- O adaptador duplica a regra de escolha de banco do `dbFor` (3 linhas, só em `get`); se o `store.js` mudar a regra, o teste de isolamento acusa.
- A interface é síncrona; o contrato C.6 é assíncrono. A conversão é trivial, mas é decisão da B2.3.
- O benchmark foi em disco local do PC do dono, não no HDD do notebook; não usar para decidir.
