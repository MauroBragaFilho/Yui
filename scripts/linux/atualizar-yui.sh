#!/usr/bin/env bash
# Atualiza a Yui a partir do GitHub (repositorio publico). Roda 1x por dia pelo yui-atualizar.timer (04:00), como root.
# Porte fiel de scripts/atualizar-yui.ps1 (Windows) para o Ubuntu do yui-server (contrato: docs/fases/LINUX_YUI_SERVER_LAYOUT.md).
# - Compara o commit mais novo do GitHub com o instalado (arquivo /opt/yui/.versao-instalada).
# - Se mudou: baixa o tar.gz, faz backup do codigo atual, copia por cima SEM tocar em .env, bancos, segredos, logs,
#   node_modules, ambientes Python nem arquivos de dados que a Yui altera sozinha.
# - Reinstala dependencias se o package-lock mudou (como o usuario yui), reinicia o servico yui e confere se subiu.
#   Se nao subir, volta o codigo anterior automaticamente.
# - Modo DOIS PROCESSOS (YUI_CEREBRO_EXTERNO=true no .env): o servico yui roda o supervisor (node src/supervisor.js). O teste de
#   subida testa as DUAS entradas (o cerebro sozinho responde a saude e o bot conecta nele), o reinicio pede antes a parada limpa
#   ao supervisor (arquivo logs/supervisor.parar) e a conferencia olha a saude do cerebro com o bot conectado.
#   Nada e encerrado por PID achado em varredura: o reinicio e sempre pelo systemd (systemctl), e os processos do teste de subida
#   rodam sob `timeout` ou numa unidade transitoria do systemd que este script para pelo nome.
# - O passo do painel web (Atualizar-Painel do ps1) NAO foi portado: o painel esta desligado.
# Uso manual (como root): /opt/yui-tools/atualizar-yui.sh [--forcar]
#   Variaveis de ambiente para teste/ajuste: YUI_REPO, YUI_BRANCH, YUI_DESTINO, YUI_BACKUPS, YUI_LOG, YUI_LOCK, YUI_USUARIO.
set -u
set -o pipefail

FORCAR=0
for arg in "$@"; do
    case "$arg" in
        --forcar) FORCAR=1 ;;
        *) echo "Argumento desconhecido: $arg (uso: atualizar-yui.sh [--forcar])" >&2; exit 2 ;;
    esac
done

REPO="${YUI_REPO:-MauroBragaFilho/Yui}"
BRANCH="${YUI_BRANCH:-main}"
DESTINO="${YUI_DESTINO:-/opt/yui}"
BACKUPS="${YUI_BACKUPS:-/opt/yui-backup}"
LOG="${YUI_LOG:-/opt/yui-tools/atualizar-yui.log}"
LOCK="${YUI_LOCK:-/run/lock/yui-atualizar.lock}"   # a mesma trava que o watchdog confere
USUARIO="${YUI_USUARIO:-yui}"
HOME_YUI="${YUI_HOME:-/var/lib/yui}"
NODE="${YUI_NODE:-/usr/local/bin/node}"
SERVICO="yui"
SAUDE_URL="http://127.0.0.1:3939/v1/health"
TMP="${YUI_TMP:-/var/tmp/yui-update}"
UNIDADE_TESTE="yui-preflight-cerebro"

mkdir -p "$(dirname "$LOG")" "$BACKUPS"

log() {
    local l
    l="$(date '+%Y-%m-%d %H:%M:%S') $*"
    printf '%s\n' "$l" >> "$LOG"
    printf '%s\n' "$l"
}

# Uma atualizacao por vez (equivale ao mutex Global\YuiAtualizar). O watchdog tenta a mesma trava para saber se estamos rodando.
exec 9>"$LOCK"
if ! flock -n 9; then
    log 'Ja existe uma atualizacao em andamento.'
    exit 0
fi

# Apaga a pasta temporaria do atualizador. O node_modules dentro dela e um link simbolico para o de verdade: o link sai primeiro,
# com `rm -f` (que so remove o link), e so depois a pasta.
remover_temporario() {
    local dir="$1"
    [ -d "$dir" ] || return 0
    find "$dir" -type l -name node_modules -exec rm -f {} + 2>/dev/null
    rm -rf -- "$dir"
}

limpar() {
    systemctl stop "$UNIDADE_TESTE.service" >/dev/null 2>&1
    systemctl reset-failed "$UNIDADE_TESTE.service" >/dev/null 2>&1
    remover_temporario "$TMP"
}
trap limpar EXIT

# Modo dois processos: a chave YUI_CEREBRO_EXTERNO=true no .env da Yui. Linhas comentadas e outras variaveis nao contam.
modo_separado() {
    local envfile="$1/.env"
    [ -f "$envfile" ] || return 1
    tr -d '\r' < "$envfile" | grep -Eq "^[[:space:]]*YUI_CEREBRO_EXTERNO[[:space:]]*=[[:space:]]*[\"']?true[\"']?[[:space:]]*(#.*)?$"
}

# Roda um comando como o usuario da Yui (nunca como root), com o HOME dele (cache do puppeteer etc.).
como_yui() {
    runuser -u "$USUARIO" -- env "HOME=$HOME_YUI" "$@"
}

hash_arquivo() {
    if [ -f "$1" ]; then sha256sum "$1" | cut -d' ' -f1; else printf ''; fi
}

# Saude da Yui. No modo dois processos o /v1/health do CEREBRO traz discord.online = null (quem fala com o Discord e o bot), entao o
# que vale e "ok":true e o bot conectado no canal ("bot":true em cerebro). No modo unico vale o Discord on-line.
saude_ok() {
    local txt
    txt="$(curl -s -m 8 "$SAUDE_URL" 2>/dev/null)" || return 1
    printf '%s' "$txt" | grep -Eq '"ok": ?true' || return 1
    if [ "$DOIS" = 1 ]; then
        printf '%s' "$txt" | grep -Eq '"bot": ?true'
    else
        printf '%s' "$txt" | grep -Eq '"online": ?true'
    fi
}

# Segundos desde que o servico ficou ativo (0 se nao esta ativo).
idade_servico() {
    local ts epoch
    if [ "$(systemctl show "$SERVICO" -p ActiveState --value)" != active ]; then echo 0; return; fi
    ts="$(systemctl show "$SERVICO" -p ActiveEnterTimestamp --value)"
    epoch="$(date -d "$ts" +%s 2>/dev/null)" || { echo 0; return; }
    echo $(( $(date +%s) - epoch ))
}

# A Yui esta de pe: servico ativo ha pelo menos $1 segundos e saude boa (um erro de inicializacao reinicia o servico a cada ~15 s
# e nunca chega la).
yui_rodando() {
    local min="$1"
    [ "$(idade_servico)" -ge "$min" ] || return 1
    saude_ok
}

# Espera a Yui ficar de pe: no notebook (4 GB) o primeiro carregamento depois de trocar o codigo leva mais de 30 s.
esperar_yui() {
    local min="$1" max="$2" fim
    fim=$(( $(date +%s) + max ))
    while [ "$(date +%s)" -lt "$fim" ]; do
        yui_rodando "$min" && return 0
        sleep 5
    done
    return 1
}

reiniciar_yui() {
    local parar="$DESTINO/logs/supervisor.parar" i estado
    if [ "$DOIS" = 1 ]; then
        # Pedido limpo ao supervisor: ele desliga o bot e depois o cerebro (soltando as travas de dono) e sai. Sem isso o stop do
        # servico derruba os dois com SIGTERM e o proximo cerebro espera ~75 s as travas vencerem.
        mkdir -p "$DESTINO/logs"
        date -Iseconds > "$parar"
        chown "$USUARIO:$USUARIO" "$parar" 2>/dev/null
        for i in $(seq 1 30); do
            estado="$(systemctl show "$SERVICO" -p SubState --value)"
            case "$estado" in auto-restart|dead|failed) break ;; esac   # o supervisor saiu (o systemd o religaria em 15 s)
            sleep 2
        done
        rm -f "$parar"
    fi
    # restart: para (SIGTERM, TimeoutStopSec=90 do servico) e sobe. Se o supervisor ja saiu, so sobe.
    systemctl restart "$SERVICO"
    if [ "$DOIS" = 1 ]; then rm -f "$parar"; fi
}

# Roda o npm como o usuario da Yui e decide so pelo codigo de saida; a saida vai para um arquivo (e o fim dela para o log se falhar).
rodar_npm() {
    local saida="$TMP/npm.log" codigo
    mkdir -p "$TMP"
    ( cd "$DESTINO" && como_yui npm "$@" ) > "$saida" 2>&1
    codigo=$?
    if [ "$codigo" -ne 0 ]; then log "npm: $(tail -n 3 "$saida" | tr '\n' ' ' | tr -s ' ')"; fi
    return "$codigo"
}

ERROS_CARGA='ERR_MODULE_NOT_FOUND|SyntaxError|ReferenceError|Cannot find (module|package)|ERR_PACKAGE_PATH_NOT_EXPORTED'

primeira_linha_erro() { grep -m1 'Error' "$1" 2>/dev/null | tr -s '[:space:]' ' '; }

# Teste de subida (modo unico) ANTES de mexer em /opt/yui: sobe o codigo novo numa pasta temporaria, sem token real e sem portas, e confere
# que ele chega ate o login do Discord sem erro de importacao/sintaxe. Pega o tipo de defeito que derrubou o update de 11/11 no Windows
# (arquivo novo que nao chegava). Imprime o motivo se falhou; sem saida se passou.
testar_subida() {
    local pasta="$1" modulos="$2" saida="$TMP/preflight-saida.txt" erro="$TMP/preflight-erro.txt"
    [ -x "$NODE" ] || return 0   # sem node no caminho padrao: nao ha como testar, segue como antes
    [ -e "$pasta/node_modules" ] || ln -s "$modulos" "$pasta/node_modules"
    : > "$saida"; : > "$erro"; chown "$USUARIO:$USUARIO" "$saida" "$erro"
    # o processo roda sob `timeout` (limite de 150 s): ninguem e encerrado por PID
    ( cd "$pasta" && timeout -k 5 150 runuser -u "$USUARIO" -- env "HOME=$HOME_YUI" DISCORD_TOKEN=token-falso-de-teste \
        YUI_API_ENABLED=false YUI_GATEWAY_ENABLED=false GTA_WEEKLY_ENABLED=false "$NODE" src/index.js ) > "$saida" 2> "$erro"
    if grep -Eq "$ERROS_CARGA" "$erro"; then
        echo "erro ao carregar o codigo novo: $(primeira_linha_erro "$erro")"; return 0
    fi
    grep -q 'Inicializando Yui' "$saida" || { echo 'o codigo novo nem chegou a iniciar (sem "Inicializando Yui" na saida)'; return 0; }
    grep -Eq 'Falha ao logar no Discord|DISCORD_TOKEN' "$saida" || { echo 'o codigo novo nao chegou ate o login do Discord em 150 s'; return 0; }
    return 0
}

porta_livre() {
    python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()'
}

# Teste de subida do modo DOIS PROCESSOS, ANTES de mexer em /opt/yui, na pasta temporaria do codigo novo:
#  1. os modulos do supervisor carregam (node src/supervisor.js e o que o servico roda);
#  2. o CEREBRO sozinho sobe e responde /v1/health (porta livre aleatoria, so em 127.0.0.1);
#  3. o BOT (YUI_CEREBRO_EXTERNO=true, token falso) conecta no canal desse cerebro e chega ate o login do Discord.
# Tudo isolado da producao: bancos numa pasta vazia do teste (nunca os de /opt/yui/database nem as travas deles), segredo do canal na
# pasta do teste, porta do canal aleatoria, API e Gateway de producao intocados, sem .env (a pasta temporaria nao tem). O cerebro de
# teste roda numa unidade transitoria do systemd (yui-preflight-cerebro) que este script para PELO NOME; o bot roda sob `timeout`.
# Imprime o motivo se falhou; sem saida se passou.
testar_subida_dois() {
    local pasta="$1" modulos="$2" prazo_bot="${3:-150}"
    local teste="$TMP/preflight-dois" porta chk saude="" i erro_c erro_b saida_b f v
    [ -x "$NODE" ] || return 0   # sem node no caminho padrao: nao ha como testar, segue como antes
    for f in src/supervisor.js src/cerebro.js src/index.js; do
        [ -f "$pasta/$f" ] || { echo "o codigo novo nao tem $f (necessario com YUI_CEREBRO_EXTERNO=true)"; return 0; }
    done
    command -v systemd-run >/dev/null 2>&1 || { log 'AVISO: sem systemd-run; teste de subida do cerebro pulado.'; return 0; }
    [ -e "$pasta/node_modules" ] || ln -s "$modulos" "$pasta/node_modules"
    mkdir -p "$teste/database" "$teste/secrets"
    chown -R "$USUARIO:$USUARIO" "$teste"
    porta="$(porta_livre)"
    local -a vars=(
        DISCORD_TOKEN=token-falso-de-teste YUI_API_ENABLED=true YUI_API_HOST=127.0.0.1 "YUI_API_PORT=$porta"
        "YUI_API_TOKENS=preflight-$(tr -d '-' < /proc/sys/kernel/random/uuid)=100000000000000001" YUI_GATEWAY_ENABLED=false
        GTA_WEEKLY_ENABLED=false "DATABASE_DIR=$teste/database" "YUI_CHANNEL_SECRET_FILE=$teste/secrets/channel-secret.json"
        YUI_CHANNEL_PORT=0 YUI_ALERTS=false YUI_MORNING_REPORT=false YUI_HEALTH_REPORT=false "HOME=$HOME_YUI"
    )

    # 1) os modulos do supervisor carregam (na pasta do codigo NOVO: os caminhos relativos do -e saem da pasta atual)
    chk="$teste/modulos.txt"
    ( cd "$pasta" && como_yui "$NODE" --input-type=module -e "await import('./src/operacao/supervisor.js'); await import('./src/operacao/filho.js'); await import('./src/database/ownerLock.js'); await import('./src/database/owners.js');" ) > "$chk" 2>&1 \
        || { echo "o supervisor do codigo novo nao carrega: $(primeira_linha_erro "$chk")"; return 0; }
    ( cd "$pasta" && como_yui "$NODE" --check src/supervisor.js ) >/dev/null 2>&1 || { echo 'src/supervisor.js do codigo novo tem erro de sintaxe'; return 0; }

    # 2) o cerebro sozinho responde a saude
    systemctl stop "$UNIDADE_TESTE.service" >/dev/null 2>&1
    local -a setenv=()
    for v in "${vars[@]}"; do setenv+=("--setenv=$v"); done
    erro_c="$teste/cerebro-erro.txt"
    systemd-run --quiet --collect --unit="$UNIDADE_TESTE" --uid="$USUARIO" --working-directory="$pasta" \
        --property="StandardOutput=file:$teste/cerebro-saida.txt" --property="StandardError=file:$erro_c" \
        "${setenv[@]}" "$NODE" src/cerebro.js >/dev/null 2>&1 \
        || { echo 'nao consegui abrir a unidade transitoria do cerebro de teste (systemd-run)'; return 0; }
    for i in $(seq 1 60); do   # ate ~120 s
        saude="$(curl -s -m 5 "http://127.0.0.1:$porta/v1/health" 2>/dev/null)"
        if printf '%s' "$saude" | grep -Eq '"ok": ?true'; then break; fi
        saude=""
        [ "$(systemctl is-active "$UNIDADE_TESTE.service" 2>/dev/null)" = active ] || break   # o cerebro de teste saiu
        sleep 2
    done
    if [ -f "$erro_c" ] && grep -Eq "$ERROS_CARGA" "$erro_c"; then
        systemctl stop "$UNIDADE_TESTE.service" >/dev/null 2>&1
        echo "erro ao carregar o cerebro novo: $(primeira_linha_erro "$erro_c")"; return 0
    fi
    if [ -z "$saude" ]; then
        systemctl stop "$UNIDADE_TESTE.service" >/dev/null 2>&1
        echo 'o cerebro novo nao respondeu a saude em 120 s'; return 0
    fi
    if ! printf '%s' "$saude" | grep -Eq '"online": ?null'; then
        systemctl stop "$UNIDADE_TESTE.service" >/dev/null 2>&1
        echo 'o /v1/health do cerebro novo nao tem o formato esperado (discord.online deveria ser null)'; return 0
    fi

    # 3) o bot conecta no cerebro e chega ate o login
    erro_b="$teste/bot-erro.txt"; saida_b="$teste/bot-saida.txt"
    : > "$saida_b"; : > "$erro_b"; chown "$USUARIO:$USUARIO" "$saida_b" "$erro_b"
    ( cd "$pasta" && timeout -k 5 "$prazo_bot" runuser -u "$USUARIO" -- env "${vars[@]}" YUI_CEREBRO_EXTERNO=true "$NODE" src/index.js ) > "$saida_b" 2> "$erro_b"
    systemctl stop "$UNIDADE_TESTE.service" >/dev/null 2>&1   # o cerebro de TESTE, pelo nome da unidade que este script abriu
    if grep -Eq "$ERROS_CARGA" "$erro_b"; then echo "erro ao carregar o bot novo: $(primeira_linha_erro "$erro_b")"; return 0; fi
    grep -q 'Inicializando Yui' "$saida_b" || { echo 'o bot novo nem chegou a iniciar (sem "Inicializando Yui" na saida)'; return 0; }
    grep -Eq 'Conectado ao c.rebro pelo canal local' "$saida_b" || { echo 'o bot novo nao conectou no canal do cerebro novo'; return 0; }
    grep -Eq 'Falha ao logar no Discord|DISCORD_TOKEN' "$saida_b" || { echo "o bot novo nao chegou ate o login do Discord em $prazo_bot s"; return 0; }
    return 0
}

# ---------------- Execucao ----------------
DOIS=0
if modo_separado "$DESTINO"; then DOIS=1; fi

falha() { log "FALHA: $*"; exit 1; }

command -v curl >/dev/null 2>&1 || falha 'curl nao encontrado'

# Commit mais novo do GitHub (a API devolve so o sha com este Accept).
remoto="$(curl -fsSL -m 30 -A yui-atualizador -H 'Accept: application/vnd.github.sha' "https://api.github.com/repos/$REPO/commits/$BRANCH")" \
    || falha 'nao consegui consultar o commit mais novo no GitHub'
remoto="$(printf '%s' "$remoto" | tr -d '[:space:]')"
printf '%s' "$remoto" | grep -Eq '^[0-9a-f]{40}$' || falha "resposta inesperada do GitHub para o commit ($remoto)"

arq_versao="$DESTINO/.versao-instalada"
instalada=''
if [ -f "$arq_versao" ]; then instalada="$(tr -d '[:space:]' < "$arq_versao")"; fi
instalada_curta="${instalada:0:7}"

if [ "$remoto" = "$instalada" ] && [ "$FORCAR" = 0 ]; then
    log "Sem novidades (versao ${remoto:0:7})."
    exit 0
fi
log "Atualizando de '${instalada_curta:-desconhecida}' para ${remoto:0:7}..."

remover_temporario "$TMP"
mkdir -p "$TMP"
chmod 755 "$TMP"
curl -fsSL -m 600 -A yui-atualizador -o "$TMP/yui.tar.gz" "https://github.com/$REPO/archive/$remoto.tar.gz" \
    || falha 'nao consegui baixar o codigo novo do GitHub'
novo="$TMP/novo"
mkdir -p "$novo"
tar -xzf "$TMP/yui.tar.gz" -C "$novo" --strip-components=1 || falha 'nao consegui extrair o tar.gz baixado'
[ -f "$novo/package.json" ] || falha 'o arquivo baixado nao parece ser a Yui (sem package.json)'
chown -R "$USUARIO:$USUARIO" "$TMP"

# Supply chain: o package-lock novo so pode apontar para o registro oficial do npm, com hash de integridade forte (sem git, http, arquivo
# local nem hash fraco). O verificador usado e o JA INSTALADO (da versao anterior, que e confiavel); so na primeira vez, quando ele ainda
# nao existe, usa o do codigo novo.
if [ -x "$NODE" ] && [ -f "$novo/package-lock.json" ]; then
    verificador="$novo/scripts/verificar-lock.mjs"
    if [ -f "$DESTINO/scripts/verificar-lock.mjs" ]; then verificador="$DESTINO/scripts/verificar-lock.mjs"; fi
    saida_lock="$("$NODE" "$verificador" "$novo/package-lock.json" "$DESTINO/package-lock.json" 2>&1)"
    codigo_lock=$?
    while IFS= read -r l; do if [ -n "$l" ]; then log "package-lock: $l"; fi; done <<< "$saida_lock"
    if [ "$codigo_lock" -ne 0 ]; then
        log "ERRO: o package-lock novo foi recusado (codigo $codigo_lock). Nada foi alterado em $DESTINO; tenta de novo amanha."
        exit 0
    fi
fi

# Teste de subida do codigo novo antes de tocar na Yui. Se o package-lock mudou, as dependencias novas ainda nao estao em node_modules
# (o npm install roda depois), entao nesse caso o teste e pulado e a conferencia fica por conta da reversao.
lock_novo="$(hash_arquivo "$novo/package-lock.json")"
lock_atual="$(hash_arquivo "$DESTINO/package-lock.json")"
if [ "$lock_novo" = "$lock_atual" ]; then
    if [ "$DOIS" = 1 ]; then
        log 'Testando a subida do codigo novo antes de aplicar (modo dois processos: o cerebro sozinho e o bot conectando nele)...'
        motivo="$(testar_subida_dois "$novo" "$DESTINO/node_modules")"
    else
        log 'Testando a subida do codigo novo antes de aplicar...'
        motivo="$(testar_subida "$novo" "$DESTINO/node_modules")"
    fi
    if [ -n "$motivo" ]; then
        log "ERRO: o teste de subida falhou ($motivo). Nada foi alterado em $DESTINO; tenta de novo amanha."
        exit 0
    fi
    log 'Teste de subida: OK.'
else
    log 'package-lock mudou: teste de subida pulado (dependencias novas).'
fi

# backup do codigo atual (so o que muda de versao para versao): /opt/yui-backup/<data>-<sha>
bk="$BACKUPS/$(date +%Y%m%d-%H%M%S)-${instalada_curta:-anterior}"
mkdir -p "$bk"
chmod 700 "$BACKUPS"
if [ -d "$DESTINO/src" ]; then cp -a "$DESTINO/src" "$bk/src"; fi
for f in package.json package-lock.json; do if [ -f "$DESTINO/$f" ]; then cp -a "$DESTINO/$f" "$bk/"; fi; done
# guarda so os 3 backups mais novos (os nomes comecam pela data)
ls -1 "$BACKUPS" | sort -r | tail -n +4 | while IFS= read -r velho; do rm -rf -- "${BACKUPS:?}/$velho"; done
lock_antes="$(hash_arquivo "$DESTINO/package-lock.json")"

# Copia por cima (sem apagar nada) e sem tocar em dados da maquina. Sem rsync no servidor: tar em pipe, com as exclusoes ancoradas na
# raiz do codigo (`./database`, `./src/data/bans.json`...). As pastas excluidas sao as da RAIZ (caminho completo): excluir so pelo nome
# pularia tambem src/database (codigo da Yui) e a Yui nova cairia com ERR_MODULE_NOT_FOUND ao importar arquivo novo dessa pasta (update
# de 11/11 no Windows).
EXCLUIR_RAIZ=(
    ./database ./logs ./secrets ./node_modules ./.venv-deemix ./.venv-spotdl ./.git ./apps
    ./.env ./.versao-instalada
    # arquivos de execucao de src/data (a Yui altera sozinha; nao estao no git)
    ./src/data/bans.json ./src/data/accepted_servers.json ./src/data/server_settings.json ./src/data/server_tools.json
    ./src/data/server_prompts.json ./src/data/channel_settings.json ./src/data/user_pc_specs.json ./src/data/watchedUsers.json
    './src/data/presence*.json' ./src/data/historico.txt ./src/data/youtube_cookies.txt './src/data/*_cache.json' ./src/data/yt-dlp
    # dados da musica e caches do semanal do GTAO
    './src/music/data/*.json'
    ./src/engines/gtao/systems/weekly/cache.json ./src/engines/gtao/systems/weekly/ai-translate-cache.json
    ./src/engines/gtao/systems/weekly/reddit-cookies-cache.json
)
# em qualquer pasta (como o /XF do robocopy): chaves, bancos e caches
EXCLUIR_QUALQUER=(Yui.pem bans.json vehicles.json tunables-decrypted.json cache.json reddit-cookies-cache.json '*.db')
args_tar=(--anchored --wildcards)
for p in "${EXCLUIR_RAIZ[@]}"; do args_tar+=("--exclude=$p"); done
args_tar+=(--no-anchored)
for p in "${EXCLUIR_QUALQUER[@]}"; do args_tar+=("--exclude=$p"); done
rm -f "$novo/node_modules"   # o link do teste de subida nunca vai para o destino
if ! tar -C "$novo" "${args_tar[@]}" -cf - . | tar -C "$DESTINO" -xf -; then
    log 'ERRO: a copia do codigo novo falhou; voltando o codigo anterior.'
    cp -a "$bk/src/." "$DESTINO/src/" 2>/dev/null
    falha 'a copia do codigo novo falhou'
fi
# o codigo copiado pertence ao usuario da Yui (so as entradas da raiz que vieram do codigo novo; nada de database/secrets/node_modules)
for entrada in "$novo"/* "$novo"/.[!.]*; do
    [ -e "$entrada" ] || continue
    nome="$(basename "$entrada")"
    case "$nome" in database|logs|secrets|node_modules|.venv-deemix|.venv-spotdl|.git|apps|.env|.versao-instalada) continue ;; esac
    chown -R "$USUARIO:$USUARIO" "$DESTINO/$nome" 2>/dev/null
done

lock_depois="$(hash_arquivo "$DESTINO/package-lock.json")"
if [ "$lock_antes" != "$lock_depois" ]; then
    log 'package-lock mudou: instalando dependencias (npm install)...'
    rodar_npm install --no-audit --no-fund || falha 'npm install saiu com erro'
fi

reiniciar_yui
if [ "$DOIS" = 1 ]; then detalhe=' (dois processos: cerebro e bot)'; else detalhe=''; fi
log "Yui reiniciada$detalhe; aguardando ate 4 min para ela ficar de pe..."
if esperar_yui 60 240; then
    printf '%s\n' "$remoto" > "$arq_versao"
    chown "$USUARIO:$USUARIO" "$arq_versao" 2>/dev/null
    log "OK: Yui rodando na versao ${remoto:0:7}."
    log 'painel: desligado; passo do painel web nao executado.'
else
    log 'ERRO: a Yui nao ficou de pe. Voltando a versao anterior...'
    cp -a "$bk/src/." "$DESTINO/src/"
    for f in package.json package-lock.json; do if [ -f "$bk/$f" ]; then cp -a "$bk/$f" "$DESTINO/"; fi; done
    chown -R "$USUARIO:$USUARIO" "$DESTINO/src" "$DESTINO/package.json" "$DESTINO/package-lock.json" 2>/dev/null
    if [ "$lock_antes" != "$lock_depois" ]; then
        rodar_npm install --no-audit --no-fund
    fi
    reiniciar_yui
    log 'Rollback concluido. A versao nova NAO foi marcada como instalada (tenta de novo amanha).'
    if esperar_yui 60 240; then log 'Yui de pe na versao anterior.'; else log 'ATENCAO: a Yui nao ficou de pe nem na versao anterior; veja o servidor.'; fi
fi
exit 0
