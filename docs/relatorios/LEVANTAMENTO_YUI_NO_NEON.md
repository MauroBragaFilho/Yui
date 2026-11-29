# Yui no Neon por um fim de semana: levantamento (26/11/2026)

Adiado para o fim de semana depois da live. Nada foi executado nem copiado.

**Levantamento: Yui no Neon por um fim de semana** (somente leitura; `.env` e segredos não foram lidos; caminhos relativos à raiz do repositório)

**1. Estado que vai e volta (copiar com a Yui parada)**
- **`database\` inteira** (`DATABASE_DIR`, `src/config/index.js:21`):
  - Bancos (`src/database/owners.js:21-34`): `memory-personal`, `memory-discord`, `memory-context`, `memory-context-personal`, `core`, `newswire`, `gta-diario`, `gta-semanal`, `social-youtube`, `social-twitch`, junto com `-wal`/`-shm`.
  - JSONs: `lembretes`, `monitores`, `avisos-fila`, `planos`, `idempotencia-bot`, `processando-bot`, `relatorio-matinal`.
  - Pastas: `listas\`, `pesquisa-retomada\`, `dev-history\`, `dev-index\`.
- **`src\data\`, só os de runtime** (não sobrescrever os versionados): `bans`, `accepted_servers`, `server_settings`, `server_tools`, `server_prompts`, `channel_settings`, `user_pc_specs`, `watchedUsers`, `presence`, `presenceEvents`, `historico.txt`. Caches opcionais: `rawg`, `hltb`, `currency`. Desvios: `YUI_BANS_FILE`, `YUI_SERVER_TOOLS_FILE` etc. (`llmHandler.js:178,430,490`).
- **Outros:** `src\music\data\radio_sessions.json` e `radio_guild_settings.json`; `src\engines\gtao\systems\weekly\cache.json`, `ai-translate-cache.json` e `reddit-cookies-cache.json`.
- **`secrets\`:** `ai-providers.json` (`aiSettings.js:55`), `painel-config.json` e `.bak` (`painelConfig.js:135`), `google-token.json`, `identidade-yui.key`, `search-budget*.json` (`search/budget.js:61`), `dev-projects.json`, `skills\`. `channel-secret.json` e `approval-channel.json` são do canal local e não precisam ir.
- **Também:** `.env`; o arquivo de `YTDLP_COOKIES_PATH`, se houver; `logs\core-audit.jsonl` (`YUI_AUDIT_FILE`); `persona\` e `knowledge\` se diferirem do Git.
- **Overrides a conferir no `.env`:** `YUI_*_FILE`, `YUI_GOOGLE_TOKEN_ARQUIVO`, `YUI_API_IDENTIDADE_ARQUIVO`, `YTDLP_PATH`, `FFMPEG_PATH`, `FFPROBE_PATH`, `PYTHON_PATH`, `SPOTDL_PATH` e qualquer `C:\...`.
- **Não copiar:** `node_modules` (usar `npm ci`), `.venv-deemix`/`.venv-spotdl` (recriar), `*.owner*`, `logs\supervisor*`. ffmpeg/yt-dlp vêm do PATH ou das variáveis (`utils/binaries.js:152-189`).
- **O backup diário não basta:** cobre memória, `core`, `social-*` e quatro JSONs (`core/memory/backup.js:125-136`), sem lembretes, listas, `newswire`, `gta-*` nem `secrets`.

**2. Duas instâncias e parada segura**
- Nada impede o mesmo token do Discord em duas máquinas (`src/index.js:252`). As travas são locais: banco (`ownerLock.js:1-16`) e supervisor (`src/supervisor.js:62-68`). A garantia é só operacional.
- Portas locais: API 3939 (`core/api/server.js:784`), canal 3941 (`core/channel/secret.js:23`), web 8081, gateway 20130 se ligado.
- No notebook, nesta ordem:
  1. **Desabilitar** `YuiWatchdog` e `YuiAtualizar`. Ambos podem religar a Yui (`supervisor-yui.ps1:174-187`, `atualizar-yui.ps1:68-78`).
  2. Criar `C:\Yui\logs\supervisor.parar` (`src/supervisor.js:113-125`) e esperar os processos node da Yui saírem.
  3. `Stop-ScheduledTask YuiBot` e depois **`Disable-ScheduledTask YuiBot`**, pois ela sobe no boot.
- Parar também `YuiWebApp` se o painel for servido do Neon. Modelo pronto: `D:\Projetos\Yui\logs\ativacao\39-parar-e-desligar.ps1`, que não desabilita nada e também para o BDS.
- `YuiBackup`: desabilitar para não enviar um retrato velho como atual.

**3. Preso à máquina**
- **Cofre do painel (principal bloqueio):** a DPAPI é `CurrentUser` (`painelConfig.js:144-154`) e a produção a ligou (`logs\ativacao\48-env-dpapi.ps1`). As tarefas rodam como SYSTEM, então o Neon não abre esse cofre. Ajustes e chaves salvos só nele precisam ser refeitos no Neon. Na volta, **manter o cofre do notebook** e não sobrescrevê-lo com o do Neon.
- **Tarefas e caminhos:** `C:\Yui`, `C:\Tools`, `C:\Yui-backup` (`atualizar-yui.ps1:17-24`); registro das tarefas em `D:\Projetos\Yui\scripts\instalar-tudo-offline.ps1:145-171`.
- **SAPI:** usa as vozes instaladas no Windows local; conferir a voz pt-BR no Neon.
- **Permissões:** a ACL de `secrets\` não acompanha uma cópia comum. Proteger a pasta no Neon e apagar as cópias depois.
- **Rede:** o app e o painel chegam ao notebook por `tailscale serve` na 3939 (`yui-supervisor.ps1:79-95`). No Neon o nome muda. A URL do app é fixada no build ou derivada da página (`apps/yui-app/src/config.ts:6-13`). Não verifiquei qual URL está no APK.
- **OmniRoute:** o `ai-providers.json` aponta para `http://MNBF-NEON:20128/v1` (`63-apontar-neon.ps1`), que serve no próprio Neon. Na volta o Neon precisa estar ligado com o OmniRoute, ou a Yui usa os provedores de reserva. A troca para o nome Tailscale é nesse mesmo `baseUrl`.
- **BDS:** `YUI_BDS_URL` tem padrão `127.0.0.1`; no Neon teria de apontar para o notebook, com firewall e chave compatíveis.

**4. Subir no Neon sem tarefas**
- Pasta separada (ex.: `D:\Yui-neon`) no **mesmo commit** de `C:\Yui\.versao-instalada`. Não usar o repositório de desenvolvimento, para não misturar bancos.
- `npm ci`, copiar o estado e rodar na raiz: `node src/supervisor.js`.
- Dois processos: `YUI_CEREBRO_EXTERNO=true` no `.env` (`src/supervisor.js:52`). Não usar `npm start`, que sobe só o bot. `YUI_SUPERVISOR_SAIDA=herdar` mostra a saída no console.
- Parar com Ctrl+C ou criando `logs\supervisor.parar`.
- Não há watchdog nem início automático: impedir a suspensão do Windows. Produção e teste usam Node; o Neon aqui tem v24.14.0, e não conferi a versão do notebook.

**5. Riscos na volta**
- **Substituir o estado, não mesclar:** guardar o antigo como backup e remover `-wal`, `-shm` e `*.owner` antigos antes de copiar. Misturar um `.db` novo com WAL velho pode corromper.
- **Duplicações:** com estado antigo, lembretes já entregues disparam de novo (os atrasados saem na subida, `reminders/runner.js:1-6`), assim como relatório matinal, avisos, monitores e publicações (`published_messages`, `database/schemas.js:21`). Vale para a ida e para a volta.
- **Migrações:** há `ALTER TABLE` na subida (`youtubeRepo.js:15`, `contextStore.js:446`). Mantendo o mesmo commit não há diferença de esquema. Um push no `main` durante o teste faria o notebook atualizar ao reabilitar o atualizador, então evitar.
- **Relógio e fuso:** o notebook já precisou de correção de hora (`42-corrigir-hora.ps1`). Conferir hora e `YUI_FUSO` nas duas máquinas.
- **Cotas e token:** levar `search-budget*.json` e `google-token.json` de volta.
- **Ordem de retorno:** parar o Neon, confirmar que não restou processo, copiar, reabilitar e iniciar `YuiBot`, e só então reabilitar watchdog, atualizador e backup. Garantir que o Neon não suba de novo.

