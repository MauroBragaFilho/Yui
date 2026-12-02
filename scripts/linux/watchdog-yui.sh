#!/usr/bin/env bash
# Watchdog da Yui no yui-server: religa a Yui quando ela esta de pe mas TRAVADA. Roda a cada 2 minutos (yui-watchdog.timer), como root.
# Porte de scripts/supervisor-yui.ps1 (Windows, tarefa YuiWatchdog) no MODO DOIS PROCESSOS (YUI_CEREBRO_EXTERNO=true).
#
# O systemd (Restart=always do yui.service) ja religa o supervisor quando o processo MORRE. Este script cobre o outro caso: processo
# vivo, mas sem dar sinal (estado do supervisor parado ou sem renovar) ou com a API da Yui sem responder.
#
# REGRAS DE SEGURANCA (as mesmas do ps1):
# - Religa SOMENTE pelo systemd: primeiro o pedido limpo (logs/supervisor.parar: o supervisor desliga o bot, depois o cerebro, e sai),
#   depois `systemctl restart yui`. Nunca encerra processo por PID achado em varredura e nunca inicia um segundo node por fora do
#   servico (o systemd garante uma instancia so; por isso nao ha o "node antigo nao saiu" do ps1).
# - Nao faz nada enquanto o atualizador esta rodando (a mesma trava flock do atualizar-yui.sh), nem nos 5 minutos depois de a Yui subir.
# - No maximo 3 religadas por hora; passou disso, so registra (evita laco de reinicios).
#
# Estado em /opt/yui-tools/watchdog-estado.json e log em /opt/yui-tools/watchdog.log (linhas "RELIGADA: motivo" alimentam o relatorio
# diario de saude).
# Uso: watchdog-yui.sh [--dry-run]     (--dry-run mostra a decisao sem religar nada nem gravar o estado)
#   Variaveis de ambiente para teste/ajuste: YUI_RAIZ, YUI_TOOLS, YUI_LOCK, YUI_SERVICO, YUI_SAUDE_URL.
set -u
set -o pipefail

DRY=0
for arg in "$@"; do
    case "$arg" in
        --dry-run) DRY=1 ;;
        *) echo "Argumento desconhecido: $arg (uso: watchdog-yui.sh [--dry-run])" >&2; exit 2 ;;
    esac
done

RAIZ="${YUI_RAIZ:-/opt/yui}"
TOOLS="${YUI_TOOLS:-/opt/yui-tools}"
LOCK="${YUI_LOCK:-/run/lock/yui-atualizar.lock}"
SERVICO="${YUI_SERVICO:-yui}"
SAUDE_URL="${YUI_SAUDE_URL:-http://127.0.0.1:3939/v1/health}"
LOG="$TOOLS/watchdog.log"
ESTADO="$TOOLS/watchdog-estado.json"
ESTADO_NODE="$RAIZ/logs/supervisor-estado.json"
PARAR="$RAIZ/logs/supervisor.parar"

GRACA_SEG=300          # nao age nos 5 min depois da subida
SINAL_SEG=180          # o supervisor renova o estado no maximo a cada 30 s; sem sinal ha 3 min = travado
FALHAS_LIMITE=3        # verificacoes seguidas (6 min no timer de 2 min) antes de religar
MAX_POR_HORA=3

mkdir -p "$TOOLS"

log() {
    local l
    l="$(date '+%Y-%m-%d %H:%M:%S') $*"
    printf '%s\n' "$l" >> "$LOG"
    printf '%s\n' "$l"
}

# ---------------- Observacao ----------------
# O atualizador esta rodando? Tenta a trava dele sem esperar e solta na hora (equivale ao TryOpenExisting do mutex no ps1).
atualizador_rodando() {
    local fd
    exec {fd}>>"$LOCK" 2>/dev/null || return 1
    if flock -n "$fd"; then
        flock -u "$fd"; exec {fd}>&-
        return 1
    fi
    exec {fd}>&-
    return 0
}

# Segundos desde que o servico ficou ativo (vazio se nao esta ativo).
idade_servico() {
    local ts epoch
    ts="$(systemctl show "$SERVICO" -p ActiveEnterTimestamp --value)"
    epoch="$(date -d "$ts" +%s 2>/dev/null)" || return 0
    echo $(( $(date +%s) - epoch ))
}

# Le um campo texto de topo do JSON de estado do supervisor em Node (a primeira ocorrencia e a do topo; "processos" vem depois).
campo_estado_node() {
    [ -f "$ESTADO_NODE" ] || return 0
    grep -o "\"$1\": *\"[^\"]*\"" "$ESTADO_NODE" | head -n 1 | sed 's/.*: *"\(.*\)"/\1/'
}

saude_ok() {
    curl -s -m 8 "$SAUDE_URL" 2>/dev/null | grep -Eq '"ok": ?true'
}

# ---------------- Estado persistido ----------------
FALHAS=0
RELIGADAS=()   # instantes ISO das ultimas religadas

ler_estado() {
    [ -f "$ESTADO" ] || return 0
    FALHAS="$(grep -o '"failCount": *[0-9]*' "$ESTADO" | head -n 1 | grep -o '[0-9]*$')"
    FALHAS="${FALHAS:-0}"
    mapfile -t RELIGADAS < <(grep -o '"20[0-9T:+.Z-]*"' "$ESTADO" | tr -d '"')
}

gravar_estado() {
    local lista="" r
    for r in "${RELIGADAS[@]}"; do lista+="${lista:+,}\"$r\""; done
    printf '{"failCount":%s,"restarts":[%s]}\n' "$FALHAS" "$lista" > "$ESTADO.tmp" && mv -f "$ESTADO.tmp" "$ESTADO"
}

# Descarta religadas com mais de 1 hora.
podar_religadas() {
    local agora r e novas=()
    agora="$(date +%s)"
    for r in "${RELIGADAS[@]}"; do
        e="$(date -d "$r" +%s 2>/dev/null)" || continue
        if [ $(( agora - e )) -lt 3600 ]; then novas+=("$r"); fi
    done
    RELIGADAS=("${novas[@]}")
}

# ---------------- Decisao ----------------
# Preenche ACAO (nada|esperar|iniciar|religar) e MOTIVO, e atualiza FALHAS. Equivale ao Decidir-Supervisor-Dois do ps1,
# com a saude da API somada ao sinal do supervisor.
ACAO=nada; MOTIVO=''; LIMITE=0

decidir() {
    local ativo idade sup_idade sup_est sup_atualizado sem_sinal porque falha_saude=0 epoch
    if atualizador_rodando; then ACAO=esperar; MOTIVO='atualizador em andamento'; return; fi

    ativo="$(systemctl show "$SERVICO" -p ActiveState --value)"
    case "$ativo" in
        active) ;;
        activating|deactivating|reloading) ACAO=esperar; MOTIVO="servico $SERVICO em transicao ($ativo)"; return ;;
        *) FALHAS=0; ACAO=iniciar; MOTIVO="o servico $SERVICO nao esta rodando ($ativo)"; return ;;
    esac

    idade="$(idade_servico)"
    if [ -n "$idade" ] && [ "$idade" -lt "$GRACA_SEG" ]; then
        FALHAS=0; ACAO=esperar; MOTIVO='Yui subiu ha menos de 5 min'; return
    fi

    # sinal do supervisor em Node: o arquivo de estado que ele renova a cada ciclo
    sup_idade=''
    sup_est="$(campo_estado_node estado)"
    sup_atualizado="$(campo_estado_node atualizadoEm)"
    if [ -n "$sup_atualizado" ]; then
        epoch="$(date -d "$sup_atualizado" +%s 2>/dev/null)" && sup_idade=$(( $(date +%s) - epoch ))
    fi
    sem_sinal=0
    if [ -z "$sup_idade" ]; then sem_sinal=1; porque='sem arquivo de estado'
    elif [ "$sup_est" = parado ]; then sem_sinal=1; porque='estado parado com o servico rodando'
    elif [ "$sup_idade" -gt "$SINAL_SEG" ]; then sem_sinal=1; porque="ultimo sinal ha $sup_idade s"
    fi
    if ! saude_ok; then falha_saude=1; fi

    if [ "$sem_sinal" = 1 ] || [ "$falha_saude" = 1 ]; then
        FALHAS=$(( FALHAS + 1 ))
        local detalhe=''
        if [ "$sem_sinal" = 1 ]; then detalhe="supervisor sem sinal ($porque)"; fi
        if [ "$falha_saude" = 1 ]; then detalhe="${detalhe:+$detalhe; }API sem resposta"; fi
        if [ "$FALHAS" -ge "$FALHAS_LIMITE" ]; then ACAO=religar; MOTIVO="$detalhe em $FALHAS verificacoes seguidas"; return; fi
        ACAO=esperar; MOTIVO="$detalhe ($FALHAS de $FALHAS_LIMITE)"; return
    fi
    FALHAS=0; ACAO=nada; MOTIVO='supervisor dos dois processos dando sinal e API respondendo'
}

# Limite de religadas por hora sobre uma decisao de religar/iniciar.
aplicar_limite() {
    [ "$ACAO" = religar ] || [ "$ACAO" = iniciar ] || return 0
    podar_religadas
    if [ "${#RELIGADAS[@]}" -ge "$MAX_POR_HORA" ]; then
        MOTIVO="limite de $MAX_POR_HORA religadas por hora atingido (queria: $MOTIVO)"
        ACAO=esperar; LIMITE=1
    fi
}

# ---------------- Execucao ----------------
ler_estado
decidir
aplicar_limite

if [ "$ACAO" = religar ] || [ "$ACAO" = iniciar ]; then
    if [ "$DRY" = 1 ]; then
        log "SIMULACAO (dois processos): $ACAO: $MOTIVO"
        exit 0
    fi
    if [ "$ACAO" = religar ]; then
        # 1) pedido limpo: o supervisor desliga o bot, depois o cerebro, e sai (o systemd o religaria em 15 s)
        mkdir -p "$RAIZ/logs"
        date -Iseconds > "$PARAR"
        for _ in $(seq 1 30); do
            case "$(systemctl show "$SERVICO" -p SubState --value)" in auto-restart|dead|failed) break ;; esac
            sleep 2
        done
        rm -f "$PARAR"
    fi
    # 2) pelo systemd (se o supervisor travou de vez, o restart manda SIGTERM e, passado o TimeoutStopSec, o systemd encerra o grupo)
    if [ "$ACAO" = religar ]; then systemctl restart "$SERVICO"; else systemctl start "$SERVICO"; fi
    rm -f "$PARAR"
    if [ "$(systemctl show "$SERVICO" -p ActiveState --value)" != active ] && [ "$(systemctl show "$SERVICO" -p ActiveState --value)" != activating ]; then
        log "ERRO: o servico $SERVICO nao subiu depois do pedido ($ACAO). Veja o servidor (journalctl -u $SERVICO)."
        RELIGADAS+=("$(date -Iseconds)")
        gravar_estado
        exit 0
    fi
    log "RELIGADA: $MOTIVO"
    RELIGADAS+=("$(date -Iseconds)")
    FALHAS=0
elif [ "$ACAO" = esperar ] && [ "$LIMITE" = 1 ]; then
    log "AVISO: $MOTIVO"
elif [ "$ACAO" = esperar ] && [ "$FALHAS" -gt 0 ]; then
    log "ATENCAO: $MOTIVO"
fi

if [ "$DRY" = 1 ]; then
    log "SIMULACAO: decisao '$ACAO' ($MOTIVO); nada foi alterado."
    exit 0
fi
gravar_estado

# log curto: mantem as ultimas 500 linhas
if [ -f "$LOG" ] && [ "$(stat -c %s "$LOG")" -gt 204800 ]; then
    tail -n 500 "$LOG" > "$LOG.tmp" && mv -f "$LOG.tmp" "$LOG"
fi
exit 0
