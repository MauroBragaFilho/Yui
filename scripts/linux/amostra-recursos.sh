#!/usr/bin/env bash
# Amostrador leve do yui-server. Porte de D:\Yui-neon\amostra-recursos-neon.ps1 (mesmas colunas e mesma regra de atraso),
# lendo /proc em vez do WMI. 1 linha por minuto em /opt/yui-tools/recursos/recursos-AAAA-MM-DD.csv; guarda 30 dias.
# Para sozinho depois de --vezes N amostras (0 = sem fim; é o que o yui-amostra.service usa).
#
#   amostra-recursos.sh [--vezes N] [--dir PASTA] [--raiz PASTA_DA_YUI] [--intervalo SEGUNDOS]
#
# Colunas: local;utc;atraso_s;livre_mb;commit_usado_mb;cpu_pct;disco_pct;saude_ms;cerebro_rss_mb;bot_rss_mb;inicios_cerebro_bot
#   livre_mb        MemAvailable (o que dá para usar sem swap; no Windows era a memória física livre)
#   commit_usado_mb Committed_AS (memória "comprometida", como o commit do Windows)
#   cpu_pct         uso total da CPU entre uma amostra e a anterior (/proc/stat)
#   disco_pct       maior % de tempo ocupado entre os discos inteiros (io_ticks de /proc/diskstats)
#   saude_ms        GET local /v1/health em ms (-1 = sem resposta)
#   cerebro_rss_mb, bot_rss_mb, inicios_cerebro_bot  vêm de logs/supervisor-estado.json
# Nunca encerra processo nenhum: só lê.
set -u
export LC_ALL=C

VEZES=0
DIR=/opt/yui-tools/recursos
RAIZ=/opt/yui
INTERVALO=60
while [ $# -gt 0 ]; do
  case "$1" in
    --vezes) VEZES="${2:-0}"; shift 2 ;;
    --dir) DIR="${2:?}"; shift 2 ;;
    --raiz) RAIZ="${2:?}"; shift 2 ;;
    --intervalo) INTERVALO="${2:-60}"; shift 2 ;;
    *) echo "opção desconhecida: $1" >&2; exit 2 ;;
  esac
done

mkdir -p "$DIR"
NODE=/usr/local/bin/node
[ -x "$NODE" ] || NODE=$(command -v node || true)

# Lê "total ocioso" de /proc/stat (cpu agregado: idle + iowait contam como ocioso).
ler_cpu() { awk '/^cpu /{ idle=$5+$6; t=0; for(i=2;i<=NF;i++) t+=$i; print t, idle; exit }' /proc/stat; }
# Maior io_ticks (ms) entre discos inteiros.
ler_disco() { awk '$3 ~ /^(sd[a-z]+|vd[a-z]+|xvd[a-z]+|nvme[0-9]+n[0-9]+|mmcblk[0-9]+)$/ { if ($13 > m) m = $13 } END { print m + 0 }' /proc/diskstats; }

ultimo=$(date +%s.%N)
cpu_ant=$(ler_cpu); disco_ant=$(ler_disco)
n=0
while [ "$VEZES" -le 0 ] || [ "$n" -lt "$VEZES" ]; do
  n=$((n + 1))
  agora=$(date +%s.%N)
  # Mesma regra do Neon: atraso = (intervalo real - 60); negativo ou 1ª amostra = 0.
  atraso=$(awk -v a="$agora" -v u="$ultimo" -v n="$n" -v i="$INTERVALO" 'BEGIN { d = (a - u) - i; if (d < 0 || n == 1) d = 0; printf "%.1f", d }')
  decorrido_ms=$(awk -v a="$agora" -v u="$ultimo" 'BEGIN { d = (a - u) * 1000; if (d < 1) d = 1; printf "%d", d }')
  ultimo=$agora

  livre=$(awk '/^MemAvailable:/{ printf "%d", $2/1024 }' /proc/meminfo)
  commit=$(awk '/^Committed_AS:/{ printf "%d", $2/1024 }' /proc/meminfo)

  cpu_atual=$(ler_cpu)
  cpu=$(awk -v a="$cpu_ant" -v b="$cpu_atual" 'BEGIN { split(a, x, " "); split(b, y, " "); dt = y[1] - x[1]; di = y[2] - x[2]; p = (dt > 0) ? 100 * (dt - di) / dt : 0; if (p < 0) p = 0; printf "%.0f", p }')
  cpu_ant=$cpu_atual

  disco_atual=$(ler_disco)
  disco=$(awk -v a="$disco_ant" -v b="$disco_atual" -v ms="$decorrido_ms" 'BEGIN { p = 100 * (b - a) / ms; if (p < 0) p = 0; if (p > 100) p = 100; printf "%.0f", p }')
  disco_ant=$disco_atual

  saude=-1
  t=$(curl -s -o /dev/null -m 10 -w '%{http_code} %{time_total}' http://127.0.0.1:3939/v1/health 2>/dev/null || true)
  case "$t" in
    "200 "*) saude=$(awk -v s="${t#200 }" 'BEGIN { printf "%d", s * 1000 }') ;;
  esac

  cer=''; bot=''; ini=''
  estado="$RAIZ/logs/supervisor-estado.json"
  if [ -n "$NODE" ] && [ -r "$estado" ]; then
    lido=$("$NODE" -e '
      try {
        const e = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
        const p = e.processos || {};
        const rss = (x) => (x && x.ultimaSaude && x.ultimaSaude.uso && x.ultimaSaude.uso.rssMB != null) ? x.ultimaSaude.uso.rssMB : "";
        const c = p.cerebro || {}, b = p.bot || {};
        process.stdout.write([rss(c), rss(b), (c.inicios ?? "") + "/" + (b.inicios ?? "")].join(";"));
      } catch {}
    ' "$estado" 2>/dev/null || true)
    if [ -n "$lido" ]; then IFS=';' read -r cer bot ini <<< "$lido"; fi
  fi

  hoje=$(date +%Y-%m-%d)
  arq="$DIR/recursos-$hoje.csv"
  if [ ! -f "$arq" ]; then
    echo 'local;utc;atraso_s;livre_mb;commit_usado_mb;cpu_pct;disco_pct;saude_ms;cerebro_rss_mb;bot_rss_mb;inicios_cerebro_bot' > "$arq"
  fi
  echo "$(date '+%Y-%m-%d %H:%M:%S');$(date -u +%H:%M:%S);$atraso;$livre;$commit;$cpu;$disco;$saude;$cer;$bot;$ini" >> "$arq"
  find "$DIR" -maxdepth 1 -name 'recursos-*.csv' -type f -mtime +30 -delete 2>/dev/null || true

  if [ "$VEZES" -le 0 ] || [ "$n" -lt "$VEZES" ]; then sleep "$INTERVALO"; fi
done
