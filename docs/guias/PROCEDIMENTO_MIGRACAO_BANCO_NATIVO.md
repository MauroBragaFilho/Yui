# Procedimento: migrar um banco da Yui para o motor nativo (produção)

Condição da Liz (18/11/2026) para qualquer migração real. **Não autorizado ainda:** o `YUI_DB_NATIVE` só entra em produção com o OK do Braga, e este roteiro é o que será seguido quando o OK vier.

O motor e as ferramentas estão no [relatório da etapa 2](../relatorios/RELATORIO_ETAPA2_BANCO.md). O script é o `scripts/banco-nativo.mjs` (`estado`, `migrar`, `reverter`, `restaurar`).

## Regras

1. **Backup íntegro e verificado** antes de mexer em cada banco.
2. **Yui completamente parada:** nenhum processo com o banco aberto, e nenhuma tarefa que possa religá-la no meio.
3. **Um banco por vez.** Só se passa ao próximo depois de pelo menos 24 h sem problema no anterior.
4. **Integridade conferida** depois da migração.
5. **Testes funcionais** do módulo daquele banco.
6. **Rollback testado** antes, no ensaio.
7. **Registro do motor** de cada banco: a tabela no fim deste documento + `YUI_DB_NATIVE` + a linha "Bancos" do relatório de saúde.

**Ordem sugerida:**
1. `gta-diario` e `gta-semanal`;
2. `newswire`;
3. `social-youtube` e `social-twitch`;
4. `core`;
5. a memória (`memory-*`), por último, porque é do cérebro na etapa 3.

## 1. Ensaio no Neon (antes da janela de produção)

O ensaio prova o rollback no próprio banco de produção, mas numa cópia:

1. Copiar o banco do notebook para uma pasta de teste no Neon (por SCP, só leitura no notebook).
2. `node scripts/banco-nativo.mjs estado <copia.db>`: guardar a saída (integridade, tabelas, contagens e hashes).
3. `node scripts/banco-nativo.mjs migrar <copia.db> --backup <pasta>`: deve terminar sem erro e com os mesmos hashes.
4. Subir a Yui de teste (token falso) com `YUI_DB_NATIVE=<banco>` apontando para a cópia e rodar a suíte do módulo:

   | Banco | Suíte |
   |---|---|
   | GTA | `npm run test:gtao` |
   | newswire | `npm run test:newswire` |
   | social | `npm run test:social` |
   | core | `npm run test:core` e `npm run test:panel` |
   | memória | `npm run test:backup`, `npm run test:memperm` e `npm run test:contextnative` |

5. `reverter` e depois `restaurar` a partir do backup, conferindo que o `estado` volta idêntico ao do passo 2. **Sem isso, não há janela de produção.**

## 2. Janela de produção (no notebook, pelo SSH, em `C:\Yui`)

**Antes:**
1. Avisar o Braga.
2. Conferir que o `YuiAtualizar` e o `YuiBackup` não estão rodando agora; o atualizador segura o mutex `Global\YuiAtualizar`.
3. Pausar quem religa a Yui:
   ```powershell
   Disable-ScheduledTask -TaskName YuiWatchdog
   Disable-ScheduledTask -TaskName YuiAtualizar
   ```
4. Parar a Yui **pela tarefa** e esperar o `node` dela sair (nunca encerrar processo por PID achado em varredura):
   ```powershell
   Stop-ScheduledTask -TaskName YuiBot
   (Get-ScheduledTask -TaskName YuiBot).State   # deve ser Ready
   ```
5. Conferir que o arquivo do banco não está aberto: não há `<banco>.db-wal` e `<banco>.db-shm`, e o `estado` abre o arquivo sem erro.

**Migração (um banco):**
6. Retrato antes:
   ```powershell
   node scripts\banco-nativo.mjs estado database\<banco>.db > C:\Tools\migracao\<banco>-antes.txt
   ```
7. Migrar com backup:
   ```powershell
   node scripts\banco-nativo.mjs migrar database\<banco>.db --backup C:\Tools\migracao\backup-<data>
   ```
   O script grava o backup com SHA-256 e manifesto, confere o backup e confere a integridade completa depois de passar para WAL. Qualquer divergência sai com código 1 e **interrompe o procedimento** (ir para o rollback).
8. Retrato depois, comparado com o de antes: tabelas, contagens e hashes de conteúdo iguais.
   ```powershell
   node scripts\banco-nativo.mjs estado database\<banco>.db > C:\Tools\migracao\<banco>-depois.txt
   ```
9. Acrescentar o banco ao `YUI_DB_NATIVE` no `.env` do notebook (ex.: `YUI_DB_NATIVE=gta-diario`).

**Volta ao ar:**
10. Subir e religar:
    ```powershell
    Start-ScheduledTask -TaskName YuiBot
    Enable-ScheduledTask -TaskName YuiAtualizar
    Enable-ScheduledTask -TaskName YuiWatchdog
    ```
11. Teste funcional do módulo, no Discord ou pelo painel:

    | Banco | O que conferir |
    |---|---|
    | GTA | o resumo diário e o semanal abrem |
    | newswire | a lista de notícias e a próxima checagem do agendador |
    | social | as assinaturas aparecem e a checagem roda sem erro |
    | core | o painel lista os servidores e os canais configurados |
    | memória | o `/memoria` lista e o app lembra |

12. Relatório de saúde: a linha "Bancos" mostra o banco no motor nativo, sem erros, sem `openFailures` e sem gravação lenta fora do normal.
13. Registrar na tabela abaixo e acompanhar 24 h.

## 3. Rollback (qualquer falha nos passos 7 a 12)

1. Pausar o watchdog e o atualizador e parar a `YuiBot`, como nos passos 3 e 4.
2. Escolher o caminho:
   - **o arquivo está íntegro:** `node scripts\banco-nativo.mjs reverter database\<banco>.db`;
   - **há dúvida sobre o arquivo:** `node scripts\banco-nativo.mjs restaurar <backup>.db database\<banco>.db`. O `restaurar` confere o SHA-256 e apaga o `-wal` e o `-shm`.
3. Tirar o banco do `YUI_DB_NATIVE`.
4. Subir e religar como no passo 10, e conferir de novo o módulo e o relatório de saúde.
5. Registrar o rollback e o motivo na tabela.

## 4. Registro do motor de cada banco

| Banco | Motor | Desde | Backup da migração | Observações |
|---|---|---|---|---|
| `core` | sql.js | — | — | |
| `newswire` | sql.js | — | — | |
| `gta-diario` | sql.js | — | — | |
| `gta-semanal` | sql.js | — | — | |
| `social-youtube` | sql.js | — | — | |
| `social-twitch` | sql.js | — | — | |
| `memory-personal` | sql.js | — | — | dono: cérebro (etapa 3) |
| `memory-discord` | sql.js | — | — | dono: cérebro (etapa 3) |
| `memory-context` | sql.js | — | — | dono: cérebro (etapa 3) |
| `memory-context-personal` | sql.js | — | — | dono: cérebro (etapa 3) |
