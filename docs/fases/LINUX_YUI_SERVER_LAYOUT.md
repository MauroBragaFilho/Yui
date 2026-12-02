# Yui-Server (Ubuntu): layout da instalação (contrato comum, 02/12/2026)

Este documento vale para todos os scripts em `scripts/linux/` e para o `yui-data`. Quem decide é o Braga. Esta é a proposta dele aprovada em 02/12: "pode fazer a migração", "vira como yui-data", "pode trocar para yui-server" e o laboratório "desligado".

## Máquina

- **Hardware:** notebook ASUS X450LD (i7-4500U, 4 GB de RAM), agora com **SSD**. O HD antigo é guardado, sem formatar.
- **Sistema:** Ubuntu Server LTS (26.04 ou 24.04), com systemd e apt. Fica sem interface gráfica.
- **Nome:** hostname `yui-server`; no Tailscale, `yui-server.taild52b5a.ts.net`.
- **Fuso do sistema:** `America/Cuiaba`, o do Braga. A Yui também usa `YUI_FUSO=America/Cuiaba`.
- **Node:** **v24.14.0** fixo, o mesmo do Neon e do notebook antigo. Vem do tarball oficial do nodejs.org, conferido pelo `SHASUMS256.txt`, e fica em `/usr/local` (`/usr/local/bin/node`).
- **Pacotes do apt:** `git`, `ffmpeg`, `python3`, `python3-venv`, `curl`, `ca-certificates`, `xz-utils`, `procps`, `ufw`, `openssh-server` e as bibliotecas do Chromium para o puppeteer, as mesmas do `scripts/deploy.sh` antigo.
- **Memória:** só 4 GB. Nada de serviços extras.

## Usuários e grupos

| Conta | Para quê | Login |
|---|---|---|
| `yui` (sistema) | roda a Yui; dono de `/opt/yui`; HOME `/var/lib/yui` (cache do puppeteer) | sem login (`/usr/sbin/nologin`) |
| `yuidata` (sistema) | roda o `yui-data`; dono de `/var/lib/yui-data` e `/srv/yui-data` | sem login |
| grupo `yui-dados` | `yui` e `yuidata` fazem parte; dá à Yui a leitura de `/srv/yui-data/conhecimento` | — |
| usuário do Braga (o da instalação) | administração por SSH com chave; `sudo` | sim |

## Pastas

Elas espelham o Windows para o atualizador se portar 1:1.

| Linux | Windows equivalente | Conteúdo | Dono e modo |
|---|---|---|---|
| `/opt/yui` | `C:\Yui` | código (GitHub main) + estado no lugar: `database/`, `secrets/`, `logs/`, os arquivos de execução de `src/data`, `.env`, `.versao-instalada`, `.venv-deemix/`, `.venv-spotdl/` | `yui:yui`, 750; `.env` e `secrets/` com 600 e 700 |
| `/opt/yui-backup` | `C:\Yui-backup` | cópias das versões anteriores, feitas pelo atualizador | `root`, 700 |
| `/opt/yui-tools` | `C:\Tools` | `atualizar-yui.sh`, `watchdog-yui.sh`, `amostra-recursos.sh`, logs do atualizador e do watchdog | `root`, 755 (scripts) |
| `/opt/yui-tools/backup` | `C:\Tools\backup` | `backup.key`, `yui_backup_deploy` (+`.pub`), `known_hosts`, `last-sha`, `backup.log` | `yui:yui`, 700; chaves com 600 |
| `/opt/yui-tools/recursos` | `C:\Tools\recursos` | CSV do amostrador, 1 por dia, guarda 30 dias | `root`, 755 |
| `/opt/yui-backup-offsite` | `C:\Yui-backup-offsite` | clone de trabalho do repositório privado `Yui-backup` | `yui:yui`, 700 |
| `/opt/yui-data/app` | `C:\BDS-Server\app` | código do BDS Server (`D:\Projetos\BDS Server`, sem git) | `root`, 755 |
| `/etc/yui-data/config.json` | `C:\ProgramData\BDS-Server\config.json` | configuração do `yui-data` | `root:yuidata`, 640 |
| `/var/lib/yui-data` | `C:\ProgramData\BDS-Server` | `dataDir` do BDS (chaves de API, lixeira, log) | `yuidata`, 700 |
| `/srv/yui-data` | `C:\BDS-Dados` | `fileRoots` do BDS: arquivos da Yui, **sem filmes nem séries** | `yuidata:yui-dados`, 2750 |
| `/srv/yui-data/conhecimento` | (novo) | base de conhecimento; a Yui lê pelo `AI_KNOWLEDGE_DIR`. Na instalação recebe uma cópia da `knowledge/` do repositório | `yuidata:yui-dados`, 2750; arquivos 640 |

**Estado que o atualizador NUNCA sobrescreve:**
- `database/`, `secrets/`, `logs/`, `.env`, `.versao-instalada`, `.venv-*`;
- os arquivos de execução de `src/data` (os que não estão no git: `bans.json`, `accepted_servers.json`, `server_settings.json`, `server_tools.json`, `server_prompts.json`, `channel_settings.json`, `user_pc_specs.json`, `watchedUsers.json`, `presence*.json`, `historico.txt`, `youtube_cookies.txt`, `*_cache.json`, `yt-dlp`);
- `src/music/data/*.json`;
- os caches de `src/engines/gtao/systems/weekly/` (`cache.json`, `ai-translate-cache.json`, `reddit-cookies-cache.json`).

O atualizador do Windows é a referência do que preservar: `scripts/atualizar-yui.ps1`.

## Serviços (systemd)

| Unidade | Tipo | Faz | Equivale a |
|---|---|---|---|
| `yui.service` | simple, `User=yui` | `WorkingDirectory=/opt/yui`, `ExecStart=/usr/local/bin/node src/supervisor.js` (dois processos, `YUI_CEREBRO_EXTERNO=true` no `.env`); `Restart=always`, `RestartSec=15`; `TimeoutStopSec=90` (o supervisor para o bot e depois o cérebro com SIGTERM); `After=network-online.target tailscaled.service` | tarefa `YuiBot` |
| `yui-atualizar.service` + `.timer` | oneshot, root | `/opt/yui-tools/atualizar-yui.sh`; o timer roda todo dia às 04:00; deploy na hora: `systemctl start yui-atualizar` | `YuiAtualizar` + `02a-iniciar-deploy.ps1` |
| `yui-watchdog.service` + `.timer` | oneshot, root, a cada 2 min | `/opt/yui-tools/watchdog-yui.sh`: religa a Yui **travada** (estado do supervisor parado ou saúde falhando 3 vezes). No máximo 3 religadas por hora; não age durante o atualizador nem nos 5 min depois da subida; **nunca encerra processo por PID**, só `systemctl restart yui` (antes, o pedido limpo `logs/supervisor.parar`) | `YuiWatchdog` |
| `yui-backup.service` + `.timer` | oneshot, `User=yui`, 05:30 | `node scripts/backup-offsite.mjs` com `YUI_BACKUP_SSH_KEY`, `YUI_BACKUP_KEY_FILE`, `YUI_BACKUP_WORKDIR` e `YUI_BACKUP_LOG` apontando para `/opt/yui-tools/backup` e `/opt/yui-backup-offsite` | `YuiBackup` |
| `yui-amostra.service` | simple, root, `Nice=10` | `/opt/yui-tools/amostra-recursos.sh`: 1 linha por minuto, com as mesmas colunas do amostrador do Neon (`D:\Yui-neon\amostra-recursos-neon.ps1`), lendo `/proc` | `YuiAmostraRecursos` |
| `yui-data.service` | simple, `User=yuidata` | `Environment=BDS_CONFIG=/etc/yui-data/config.json`, `NODE_OPTIONS=--max-old-space-size=128`, `ExecStart=/usr/local/bin/node /opt/yui-data/app/backend/src/server.js` | `BDSServer` |

O laboratório (`YuiLabWorker`) **não** entra: `YUI_LAB=desligado`, e ele será refeito depois.

## Rede

**Portas:**
- API da Yui em `127.0.0.1:3939`;
- canal em 3940/3941 e gateway em 20130, todos locais;
- `yui-data` em `127.0.0.1:8090`;
- **nada escuta na LAN**, a não ser o SSH.

**Tailscale** (repositório oficial do apt), com o login feito pelo Braga:
- `tailscale up --hostname=yui-server`;
- `tailscale serve --bg --https=3939 http://127.0.0.1:3939`, para o app e o Desktop (o `/v1` inteiro);
- `tailscale serve --bg --https=8443 http://127.0.0.1:8090`, para o `yui-data` do app Braga Digital Studio, só na tailnet;
- **nunca** `tailscale funnel`.

**Firewall (ufw):** nega a entrada por padrão; libera `22/tcp` da LAN `192.168.15.0/24` e na interface `tailscale0`.

**SSH:** só chave, sem senha. A chave pública é a do Neon (`~/.ssh/notebook_yui.pub`).

## `.env` do Linux

Ele vem do `.env` da Yui do Neon, convertido por `scripts/linux/converter-env.mjs`, que **nunca imprime valores**. O que muda:
- `YUI_PAINEL_CONFIG_DPAPI=false`, porque a DPAPI não existe no Linux. O cofre fica protegido pelo modo 600 e pelo dono `yui`.
- `YUI_API_HOST=127.0.0.1`.
- `YUI_BDS_URL=http://127.0.0.1:8090`.
- `AI_KNOWLEDGE_DIR=/srv/yui-data/conhecimento`.
- `YUI_LAB=desligado`; `YUI_LAB_RAIZ` e `YUI_LAB_WORKER_CONFIG` ficam comentadas.
- `PYTHON_PATH=/opt/yui/.venv-deemix/bin/python`.
- `FFMPEG_PATH` e `FFPROBE_PATH` saem (vale o `/usr/bin` do PATH); qualquer valor com `C:\`, `D:\` ou `\Scripts\` fica comentado e marcado.
- `YUI_FILE_ROOTS`, `YUI_PROJECTS`, `YUI_DESKTOP_PROJETOS` e `YUI_EDITOR_COMMAND` ficam comentadas, porque apontavam para pastas do Windows.
- `YUI_API_CORS_ORIGINS` ganha `https://yui-server.taild52b5a.ts.net:3939`.
- O fim de linha passa a LF.

## Nunca

- Encerrar processo por PID achado em varredura.
- Mostrar segredo: só nomes de chaves.
- Publicar no main ou fazer commit sem o Braga pedir.
- Tocar em `sources/`.
- Pedir à Yui real para apagar ou formatar.
