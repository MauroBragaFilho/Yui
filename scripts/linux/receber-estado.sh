#!/usr/bin/env bash
# Recebe, pelo stdin, um tar com o ESTADO da Yui vindo do Neon e o instala em /opt/yui.
# Roda como root, no yui-server, com o yui.service PARADO (recusa-se se estiver ativo).
#
#   tar -cf - database secrets .env logs/core-audit.jsonl* src/data/... | ssh yui-server sudo /opt/yui-tools/receber-estado.sh
#   receber-estado.sh --so-listar < estado.tar     (confere o conteúdo e não extrai nada)
#
# Aceita só: database/, secrets/, .env, logs/core-audit.jsonl*, src/data/, src/music/data/ e os caches do semanal
# (src/engines/gtao/systems/weekly/). Recusa caminhos absolutos, "..", links e qualquer outro caminho. Nunca extrai
# painel-config.json* (o cofre do painel é protegido pela DPAPI do Windows e não abre no Linux) nem *.owner*
# (travas de dono de outra máquina). Depois acerta dono (yui:yui) e modos (.env e secrets/ 600; pasta secrets/ 700).
# Não imprime conteúdo de arquivo nenhum: só caminhos.
set -euo pipefail
export LC_ALL=C

RAIZ=/opt/yui
DONO=yui
SO_LISTAR=0
[ "${1:-}" = "--so-listar" ] && SO_LISTAR=1

msg() { echo "[receber-estado] $*" >&2; }
die() { msg "ERRO: $*"; exit 1; }

[ "$(id -u)" -eq 0 ] || die "rode como root (sudo)."
[ -d "$RAIZ" ] || die "$RAIZ não existe: rode antes o instalar-yui-server.sh."
id "$DONO" >/dev/null 2>&1 || die "o usuário $DONO não existe."
if systemctl is-active --quiet yui.service; then
  die "o yui.service está ATIVO. Pare antes (systemctl stop yui) e rode de novo."
fi
[ -t 0 ] && die "mande o tar pelo stdin (veja o cabeçalho do script)."

TMP=$(mktemp -d /var/tmp/yui-estado.XXXXXX)
trap 'rm -rf "$TMP"' EXIT
chmod 700 "$TMP"

msg "recebendo o tar..."
cat > "$TMP/estado.tar"
[ -s "$TMP/estado.tar" ] || die "tar vazio."

tar -tf "$TMP/estado.tar" > "$TMP/nomes.txt" 2> "$TMP/erro.txt" || die "tar inválido: $(head -c 300 "$TMP/erro.txt")"
tar -tvf "$TMP/estado.tar" > "$TMP/tipos.txt"

# Só arquivos comuns (-) e pastas (d).
if awk 'substr($0,1,1) != "-" && substr($0,1,1) != "d" { bad=1 } END { exit bad ? 0 : 1 }' "$TMP/tipos.txt"; then
  die "o tar tem links ou arquivos especiais: recusado."
fi

total=0; recusados=0
while IFS= read -r nome; do
  [ -n "$nome" ] || continue
  n="${nome#./}"
  n="${n%/}"
  [ -n "$n" ] || continue
  total=$((total + 1))
  ok=0
  case "$n" in
    /*|..|../*|*/../*|*/..) ok=0 ;;
    database|database/*|secrets|secrets/*) ok=1 ;;
    .env) ok=1 ;;
    logs|logs/core-audit.jsonl*) ok=1 ;;
    src|src/data|src/data/*|src/music|src/music/data|src/music/data/*) ok=1 ;;
    src/engines|src/engines/gtao|src/engines/gtao/systems|src/engines/gtao/systems/weekly) ok=1 ;;
    src/engines/gtao/systems/weekly/*) ok=1 ;;
  esac
  if [ "$ok" -ne 1 ]; then recusados=$((recusados + 1)); msg "caminho fora da lista: $n"; fi
done < "$TMP/nomes.txt"
[ "$recusados" -eq 0 ] || die "$recusados caminho(s) fora da lista permitida; nada foi extraído."
msg "tar conferido: $total entradas permitidas."

if [ "$SO_LISTAR" -eq 1 ]; then
  grep -v -E '(^|/)painel-config\.json|\.owner' "$TMP/nomes.txt" | sed 's#^\./##' | head -200
  msg "--so-listar: nada foi extraído."
  exit 0
fi

msg "extraindo em $RAIZ (sem painel-config.json* e sem *.owner*)..."
tar -xf "$TMP/estado.tar" -C "$RAIZ" --no-same-owner --no-same-permissions \
    --exclude='painel-config.json*' --exclude='*.owner*'

# Dono e modos, só no que veio no tar.
for t in database secrets .env src/engines/gtao/systems/weekly src/music/data src/data; do
  [ -e "$RAIZ/$t" ] && chown -R "$DONO:$DONO" "$RAIZ/$t"
done
for f in "$RAIZ"/logs/core-audit.jsonl*; do [ -e "$f" ] && chown "$DONO:$DONO" "$f"; done

[ -d "$RAIZ/database" ] && { find "$RAIZ/database" -type d -exec chmod 750 {} +; find "$RAIZ/database" -type f -exec chmod 640 {} +; }
[ -d "$RAIZ/logs" ] && { chown "$DONO:$DONO" "$RAIZ/logs"; chmod 750 "$RAIZ/logs"; find "$RAIZ/logs" -type f -name 'core-audit.jsonl*' -exec chmod 640 {} +; }
for d in src/data src/music/data src/engines/gtao/systems/weekly; do
  [ -d "$RAIZ/$d" ] && { find "$RAIZ/$d" -type d -exec chmod 750 {} +; find "$RAIZ/$d" -type f -exec chmod 640 {} +; }
done
if [ -d "$RAIZ/secrets" ]; then
  chown -R "$DONO:$DONO" "$RAIZ/secrets"
  chmod 700 "$RAIZ/secrets"
  find "$RAIZ/secrets" -type d -exec chmod 700 {} +
  find "$RAIZ/secrets" -type f -exec chmod 600 {} +
fi
if [ -f "$RAIZ/.env" ]; then
  chown "$DONO:$DONO" "$RAIZ/.env"
  chmod 600 "$RAIZ/.env"
  # O .env tem de vir convertido (converter-env.mjs). Sem imprimir valores: só avisa pelo NOME da chave.
  if grep -q -E '^(FFMPEG_PATH|FFPROBE_PATH|YUI_LAB_RAIZ)=' "$RAIZ/.env"; then
    msg "AVISO: o .env parece NÃO convertido (tem chaves do Windows ativas). Rode converter-env.mjs."
  fi
  grep -q -E '^YUI_PAINEL_CONFIG_DPAPI=false' "$RAIZ/.env" || msg "AVISO: YUI_PAINEL_CONFIG_DPAPI=false não está no .env."
fi

msg "pronto. Estado instalado em $RAIZ. Inicie com: systemctl start yui"
