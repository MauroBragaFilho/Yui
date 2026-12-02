#!/usr/bin/env bash
# Instala (ou atualiza a instalação de) a Yui no Ubuntu Server "yui-server".
# Contrato: docs/fases/LINUX_YUI_SERVER_LAYOUT.md (pastas, usuários, serviços, portas, .env). Rode como root. IDEMPOTENTE.
#
#   sudo ./instalar-yui-server.sh --codigo /caminho/Yui-main.tar.gz [--commit <sha>] [--tailscale] [--iniciar] [--dry-run]
#
#   --codigo <tar.gz|pasta>  código da Yui a pôr em /opt/yui (o estado nunca é sobrescrito). Sem a opção, o código não é tocado.
#   --commit <sha>           grava /opt/yui/.versao-instalada (o atualizador compara com o sha completo do GitHub main).
#                            Sem a opção, tenta tirar o sha do nome da pasta do tar.gz do GitHub (Yui-<sha40>).
#   --tailscale              instala o Tailscale pelo repositório oficial; o login (tailscale up) é do dono.
#   --iniciar                inicia os serviços ao final (sem isto, só `enable`).
#   --dry-run                só mostra o que faria; não muda nada.
#
# Não baixa nada além do que os passos pedem (Node, apt, npm, pip, Tailscale), e só quando rodado no servidor.
# Nunca encerra processo por PID. Nunca imprime valores do .env.
set -Eeuo pipefail
export LC_ALL=C.UTF-8 2>/dev/null || export LC_ALL=C
export DEBIAN_FRONTEND=noninteractive

NODE_VERSAO=v24.14.0
FUSO=America/Cuiaba
REDE_LAN=192.168.15.0/24

CODIGO=''; COMMIT=''; TAILSCALE=0; INICIAR=0; DRY=0
while [ $# -gt 0 ]; do
  case "$1" in
    --codigo) CODIGO="${2:?--codigo precisa de um valor}"; shift 2 ;;
    --commit) COMMIT="${2:?--commit precisa de um valor}"; shift 2 ;;
    --tailscale) TAILSCALE=1; shift ;;
    --iniciar) INICIAR=1; shift ;;
    --dry-run) DRY=1; shift ;;
    -h|--help) sed -n '2,15p' "$0"; exit 0 ;;
    *) echo "opção desconhecida: $1" >&2; exit 2 ;;
  esac
done

DIR_SCRIPT=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
RESUMO=()
PASSO_ATUAL='(início)'
TMPS=()

# ---------------------------------------------------------------- utilidades
passo() { PASSO_ATUAL="$1"; echo; echo "=== $1"; }
info() { echo "    $*"; }
aviso() { echo "    AVISO: $*" >&2; RESUMO+=("AVISO: $*"); }
fez() { RESUMO+=("$1"); }
falha() { echo "ERRO no passo '$PASSO_ATUAL' (linha ${1:-?}). Corrija e rode de novo: o script é idempotente." >&2; }
trap 'falha $LINENO' ERR
limpar() { local t; for t in "${TMPS[@]:-}"; do if [ -n "$t" ]; then rm -rf "$t"; fi; done; return 0; }
trap limpar EXIT

# Executa (ou apenas mostra, no --dry-run).
faz() { if [ "$DRY" -eq 1 ]; then echo "    [dry-run] $*"; else "$@"; fi; }
# Roda como o usuário yui (sem login), com HOME em /var/lib/yui, na pasta dada.
como_yui() {
  local pasta="$1"; shift
  if [ "$DRY" -eq 1 ]; then echo "    [dry-run] (como yui, em $pasta) $*"; return 0; fi
  ( cd "$pasta" && runuser -u yui -- env HOME=/var/lib/yui PATH=/usr/local/bin:/usr/bin:/bin "$@" )
}
# escreve <destino> <modo> [dono:grupo]  (conteúdo no stdin). Retorna 0 se mudou, 3 se já estava igual.
escreve() {
  local dest="$1" modo="$2" dono="${3:-root:root}" novo
  novo=$(mktemp); cat > "$novo"
  if [ -f "$dest" ] && cmp -s "$novo" "$dest"; then
    if [ "$DRY" -eq 0 ]; then chmod "$modo" "$dest"; chown "$dono" "$dest"; fi
    rm -f "$novo"; return 3
  fi
  if [ "$DRY" -eq 1 ]; then echo "    [dry-run] gravaria $dest"; rm -f "$novo"; return 0; fi
  install -D -m "$modo" -o "${dono%%:*}" -g "${dono##*:}" "$novo" "$dest"
  rm -f "$novo"
}
# Cria pasta com dono e modo (idempotente).
pasta() { # pasta <caminho> <dono:grupo> <modo>
  if [ "$DRY" -eq 1 ]; then echo "    [dry-run] pasta $1 ($2, $3)"; return 0; fi
  install -d -o "${2%%:*}" -g "${2##*:}" -m "$3" "$1"
}
tem_pacote() { apt-cache show "$1" >/dev/null 2>&1; }

if [ "$DRY" -eq 0 ] && [ "$(id -u)" -ne 0 ]; then echo "Rode como root (sudo)." >&2; exit 1; fi
if [ "$DRY" -eq 1 ]; then echo ">>> --dry-run: nada será alterado."; fi
if [ -r /etc/os-release ]; then . /etc/os-release; fi
echo "Sistema: ${PRETTY_NAME:-desconhecido} | $(uname -m)"

# ---------------------------------------------------------------- 1. apt
passo "[1/12] Pacotes do apt"
faz apt-get update -y
BASE=(git ffmpeg python3 python3-venv curl ca-certificates xz-utils procps ufw openssh-server gnupg)
# Bibliotecas do Chromium (as do scripts/deploy.sh antigo). No Ubuntu 24.04+ várias ganharam o sufixo t64.
CHROMIUM=(fonts-liberation libasound2 libatk-bridge2.0-0 libatk1.0-0 libc6 libcairo2 libcups2 libdbus-1-3 libexpat1
          libfontconfig1 libgbm1 libgcc-s1 libglib2.0-0 libgtk-3-0 libnspr4 libnss3 libpango-1.0-0 libpangocairo-1.0-0
          libstdc++6 libx11-6 libx11-xcb1 libxcb1 libxcomposite1 libxcursor1 libxdamage1 libxext6 libxfixes3 libxi6
          libxrandr2 libxrender1 libxss1 libxtst6 xdg-utils)
PACOTES=("${BASE[@]}")
for p in "${CHROMIUM[@]}"; do
  if tem_pacote "${p}t64"; then PACOTES+=("${p}t64")
  elif tem_pacote "$p"; then PACOTES+=("$p")
  else aviso "pacote $p não encontrado no apt (ignorado)"; fi
done
faz apt-get install -y --no-install-recommends "${PACOTES[@]}"
fez "apt: ${#PACOTES[@]} pacotes garantidos"

# ---------------------------------------------------------------- 2. fuso
passo "[2/12] Fuso horário ($FUSO)"
atual=$(timedatectl show -p Timezone --value 2>/dev/null || echo '?')
if [ "$atual" = "$FUSO" ]; then info "já é $FUSO."; fez "fuso: já era $FUSO"
else faz timedatectl set-timezone "$FUSO"; fez "fuso: $atual -> $FUSO"; fi
# O yui-server e um NOTEBOOK: fechar a tampa (ou cair da tomada) nao pode suspender o servidor.
if escreve /etc/systemd/logind.conf.d/90-yui-server-tampa.conf 644 root:root <<'EOF'
# yui-server: o notebook e servidor. Tampa fechada, com ou sem tomada, nao suspende nem desliga.
[Login]
HandleLidSwitch=ignore
HandleLidSwitchExternalPower=ignore
HandleLidSwitchDocked=ignore
HandleSuspendKey=ignore
HandleHibernateKey=ignore
IdleAction=ignore
EOF
then
  info "tampa: nao suspende (logind; vale no proximo boot ou com 'systemctl restart systemd-logind')."; fez "tampa: nao suspende"
else info "tampa: ja configurada."; fi
# Suspensao e hibernacao desligadas de vez (nada de dormir por inatividade).
faz systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target >/dev/null 2>&1 || aviso "nao consegui mascarar os alvos de suspensao"

# ---------------------------------------------------------------- 3. node
passo "[3/12] Node $NODE_VERSAO (tarball oficial, conferido pelo SHASUMS256.txt)"
if [ -x /usr/local/bin/node ] && [ "$(/usr/local/bin/node --version 2>/dev/null)" = "$NODE_VERSAO" ]; then
  info "Node $NODE_VERSAO já instalado."; fez "node: já era $NODE_VERSAO"
else
  case "$(uname -m)" in x86_64) ARQ=x64 ;; aarch64) ARQ=arm64 ;; *) echo "arquitetura não suportada: $(uname -m)" >&2; exit 1 ;; esac
  ARQUIVO="node-$NODE_VERSAO-linux-$ARQ.tar.xz"
  URL="https://nodejs.org/dist/$NODE_VERSAO"
  if [ "$DRY" -eq 1 ]; then
    echo "    [dry-run] baixaria $URL/$ARQUIVO e $URL/SHASUMS256.txt, conferiria o sha256 e extrairia em /usr/local"
  else
    T=$(mktemp -d /var/tmp/yui-node.XXXXXX); TMPS+=("$T")
    curl -fsSL --retry 3 -o "$T/SHASUMS256.txt" "$URL/SHASUMS256.txt"
    curl -fSL --retry 3 -o "$T/$ARQUIVO" "$URL/$ARQUIVO"
    ( cd "$T" && grep " $ARQUIVO\$" SHASUMS256.txt | sha256sum -c - ) || { echo "sha256 do Node NÃO confere: abortado." >&2; exit 1; }
    tar -xJf "$T/$ARQUIVO" -C /usr/local --strip-components=1 --no-same-owner \
        --exclude='*/CHANGELOG.md' --exclude='*/LICENSE' --exclude='*/README.md'
    [ "$(/usr/local/bin/node --version)" = "$NODE_VERSAO" ] || { echo "Node instalado não é $NODE_VERSAO" >&2; exit 1; }
  fi
  fez "node: $NODE_VERSAO instalado em /usr/local"
fi

# ---------------------------------------------------------------- 4. usuários, grupos, pastas
passo "[4/12] Usuários, grupos e pastas"
getent group yui-dados >/dev/null || faz groupadd --system yui-dados
if ! id yui >/dev/null 2>&1; then
  faz useradd --system --user-group --home-dir /var/lib/yui --no-create-home --shell /usr/sbin/nologin yui
  fez "usuário yui criado"
fi
if ! id yuidata >/dev/null 2>&1; then
  faz useradd --system --user-group --home-dir /var/lib/yui-data --no-create-home --shell /usr/sbin/nologin yuidata
  fez "usuário yuidata criado"
fi
if [ "$DRY" -eq 1 ]; then echo "    [dry-run] yui e yuidata entram no grupo yui-dados"
else usermod -aG yui-dados yui; usermod -aG yui-dados yuidata; fi

pasta /var/lib/yui           yui:yui          750
pasta /opt/yui               yui:yui          750
pasta /opt/yui/secrets       yui:yui          700
pasta /opt/yui/logs          yui:yui          750
pasta /opt/yui-backup        root:root        700
pasta /opt/yui-tools         root:root        755
pasta /opt/yui-tools/backup  yui:yui          700
pasta /opt/yui-tools/recursos root:root       755
pasta /opt/yui-backup-offsite yui:yui         700
pasta /opt/yui-data          root:root        755
pasta /opt/yui-data/app      root:root        755
pasta /etc/yui-data          root:yuidata     750
pasta /var/lib/yui-data      yuidata:yuidata  700
pasta /srv/yui-data          yuidata:yui-dados 2750
pasta /srv/yui-data/conhecimento yuidata:yui-dados 2750
fez "pastas e modos conforme o contrato"

# ---------------------------------------------------------------- 5. código
passo "[5/12] Código em /opt/yui (sem sobrescrever o estado)"
# Estado que NUNCA é sobrescrito (docs/fases/LINUX_YUI_SERVER_LAYOUT.md). Referência: scripts/atualizar-yui.ps1.
EX_RAIZ=(./.git ./node_modules ./database ./logs ./secrets ./apps './.venv*' ./.env ./.versao-instalada)
PROT=(./src/data/bans.json ./src/data/accepted_servers.json ./src/data/server_settings.json ./src/data/server_tools.json
      ./src/data/server_prompts.json ./src/data/channel_settings.json ./src/data/user_pc_specs.json ./src/data/watchedUsers.json
      './src/data/presence*.json' ./src/data/historico.txt ./src/data/youtube_cookies.txt './src/data/*_cache.json' './src/data/yt-dlp*'
      './src/music/data/*.json'
      ./src/engines/gtao/systems/weekly/cache.json ./src/engines/gtao/systems/weekly/ai-translate-cache.json
      ./src/engines/gtao/systems/weekly/reddit-cookies-cache.json)
EX_NOME=('painel-config.json*' '*.owner*')
CODIGO_NOVO=0
if [ -z "$CODIGO" ]; then
  info "sem --codigo: o código de /opt/yui não foi tocado."
  fez "código: não tocado (sem --codigo)"
else
  [ -e "$CODIGO" ] || { echo "--codigo não existe: $CODIGO" >&2; exit 1; }
  ORIGEM=''
  if [ -d "$CODIGO" ]; then
    ORIGEM=$(cd "$CODIGO" && pwd)
    [ "$ORIGEM" != /opt/yui ] || { echo "--codigo não pode ser /opt/yui" >&2; exit 1; }
  elif [ "$DRY" -eq 1 ]; then
    echo "    [dry-run] extrairia $CODIGO numa pasta temporária"; ORIGEM=''
  else
    STAGE=$(mktemp -d /var/tmp/yui-codigo.XXXXXX); TMPS+=("$STAGE")
    tar -xf "$CODIGO" -C "$STAGE" --no-same-owner
    if [ "$(find "$STAGE" -mindepth 1 -maxdepth 1 | wc -l)" -eq 1 ] && [ -d "$(find "$STAGE" -mindepth 1 -maxdepth 1)" ]; then
      ORIGEM=$(find "$STAGE" -mindepth 1 -maxdepth 1)
    else ORIGEM=$STAGE; fi
    if [ -z "$COMMIT" ]; then
      topo=$(basename "$ORIGEM")
      if [[ "$topo" =~ -([0-9a-f]{40})$ ]]; then COMMIT="${BASH_REMATCH[1]}"; info "sha tirado do nome da pasta do tar."; fi
    fi
  fi
  if [ "$DRY" -eq 1 ] && [ -z "$ORIGEM" ]; then
    echo "    [dry-run] copiaria o código para /opt/yui, preservando o estado (database, secrets, logs, .env, .venv-*, caches)"
  else
    [ -f "$ORIGEM/package.json" ] || { echo "$ORIGEM não parece o código da Yui (sem package.json)." >&2; exit 1; }
    if [ "$DRY" -eq 1 ]; then echo "    [dry-run] copiaria $ORIGEM para /opt/yui, preservando o estado"
    else
      args=(--anchored); for e in "${EX_RAIZ[@]}" "${PROT[@]}"; do args+=(--exclude="$e"); done
      args+=(--no-anchored); for e in "${EX_NOME[@]}"; do args+=(--exclude="$e"); done
      tar -C "$ORIGEM" -cf - "${args[@]}" . | tar -C /opt/yui -xf - --no-same-owner
      # Arquivos "de estado" que existem no git: entram só se ainda faltam (sem sobrescrever).
      cond=(); for p in "${PROT[@]}"; do cond+=(-o -path "$p"); done
      ( cd "$ORIGEM" && find ./src -type f \( -false "${cond[@]}" \) -print0 | xargs -0 -r cp --parents -n -t /opt/yui ) || true
    fi
  fi
  if [ -n "$COMMIT" ]; then
    [[ "$COMMIT" =~ ^[0-9a-f]{7,40}$ ]] || { echo "--commit inválido (esperado hexadecimal de 7 a 40)." >&2; exit 1; }
    [ "${#COMMIT}" -eq 40 ] || aviso "sha curto em --commit: o atualizador compara com o sha completo e vai atualizar uma vez."
    printf '%s\n' "$COMMIT" | escreve /opt/yui/.versao-instalada 640 yui:yui || true
  fi
  if [ "$DRY" -eq 0 ]; then
    chown -R yui:yui /opt/yui
    chmod -R go-w,o-rwx /opt/yui
    chmod 750 /opt/yui; chmod 700 /opt/yui/secrets; chmod 750 /opt/yui/logs
    if [ -f /opt/yui/.env ]; then chmod 600 /opt/yui/.env; fi
  fi
  CODIGO_NOVO=1
  fez "código copiado para /opt/yui${COMMIT:+ (versão ${COMMIT:0:7})}"
fi
TEM_CODIGO=0; if [ -f /opt/yui/package.json ]; then TEM_CODIGO=1; fi
if [ "$DRY" -eq 1 ] && [ -n "$CODIGO" ]; then TEM_CODIGO=1; fi

# ---------------------------------------------------------------- 6. npm ci
passo "[6/12] Dependências do Node (npm ci, como yui)"
if [ "$TEM_CODIGO" -eq 0 ]; then
  aviso "sem código em /opt/yui: npm ci e venvs pulados. Rode de novo com --codigo."
else
  lock_sha=''; [ -f /opt/yui/package-lock.json ] && lock_sha=$(sha256sum /opt/yui/package-lock.json | cut -d' ' -f1)
  marca=/opt/yui/node_modules/.yui-lock-sha
  if [ -d /opt/yui/node_modules ] && [ -f "$marca" ] && [ "$(cat "$marca")" = "$lock_sha" ]; then
    info "node_modules já corresponde ao package-lock.json."; fez "npm ci: já em dia"
  else
    # O postinstall do puppeteer baixa o Chromium para $HOME/.cache/puppeteer (= /var/lib/yui).
    como_yui /opt/yui npm ci --no-audit --no-fund
    [ "$DRY" -eq 1 ] || printf '%s' "$lock_sha" | runuser -u yui -- tee "$marca" >/dev/null
    fez "npm ci executado"
  fi
fi

# ---------------------------------------------------------------- 7. venvs
passo "[7/12] Ambientes Python da música (.venv-deemix e .venv-spotdl)"
# Troque o Python com PYTHON_BIN=python3.12 se o python3 do sistema for novo demais para os wheels do lock.
PY=${PYTHON_BIN:-python3}
if [ "$TEM_CODIGO" -eq 0 ]; then
  aviso "sem requirements em /opt/yui: venvs pulados."
else
  criar_venv() { # <nome> <modo: deemix|spotdl>
    local nome="$1" modo="$2" v="/opt/yui/$1" marca="/opt/yui/$1/.yui-reqs-sha" reqs soma
    if [ "$modo" = deemix ]; then reqs=(/opt/yui/requirements-deemix.txt)
    else reqs=(/opt/yui/requirements-spotdl.txt /opt/yui/requirements-spotdl.lock.txt); fi
    soma=$( { cat "${reqs[@]}" 2>/dev/null || true; } | sha256sum | cut -d' ' -f1)
    if [ -x "$v/bin/python" ] && [ -f "$marca" ] && [ "$(cat "$marca")" = "$soma" ]; then
      info "$nome já em dia."; fez "$nome: já em dia"; return 0
    fi
    [ -x "$v/bin/python" ] || como_yui /opt/yui "$PY" -m venv "$v"
    if [ "$modo" = deemix ]; then
      como_yui /opt/yui "$v/bin/python" -m pip install -q -r /opt/yui/requirements-deemix.txt
    else
      # O lock foi gerado no Windows (Python 3.12). Se algum pin não existir para Linux, cai para a instalação sem o lock.
      if ! como_yui /opt/yui "$v/bin/python" -m pip install -q --only-binary=:all: -c /opt/yui/requirements-spotdl.lock.txt -r /opt/yui/requirements-spotdl.txt; then
        aviso "$nome: o lock do Windows falhou no Linux; instalando sem o lock (versões podem variar)."
        como_yui /opt/yui "$v/bin/python" -m pip install -q --only-binary=:all: -r /opt/yui/requirements-spotdl.txt
      fi
    fi
    [ "$DRY" -eq 1 ] || printf '%s' "$soma" | runuser -u yui -- tee "$marca" >/dev/null
    fez "$nome: criado/atualizado"
  }
  criar_venv .venv-deemix deemix
  criar_venv .venv-spotdl spotdl
fi

# ---------------------------------------------------------------- 8. ferramentas
passo "[8/12] /opt/yui-tools (scripts de scripts/linux)"
FONTE_LINUX=$DIR_SCRIPT
[ -d "$FONTE_LINUX/systemd" ] || FONTE_LINUX=/opt/yui/scripts/linux
n_tools=0
for f in "$FONTE_LINUX"/*.sh "$FONTE_LINUX"/converter-env.mjs; do
  [ -f "$f" ] || continue
  b=$(basename "$f")
  [ "$b" = instalar-yui-server.sh ] && continue
  if [ "$DRY" -eq 1 ]; then echo "    [dry-run] instalaria /opt/yui-tools/$b"
  else install -m 755 -o root -g root "$f" "/opt/yui-tools/$b"; fi
  n_tools=$((n_tools + 1))
done
fez "ferramentas: $n_tools arquivo(s) em /opt/yui-tools"

# ---------------------------------------------------------------- 9. systemd
passo "[9/12] Unidades systemd (daemon-reload + enable)"
UNIDADES=()
if [ -d "$FONTE_LINUX/systemd" ]; then
  for u in "$FONTE_LINUX"/systemd/*.service "$FONTE_LINUX"/systemd/*.timer; do
    [ -f "$u" ] || continue
    nome=$(basename "$u")
    if [ "$DRY" -eq 1 ]; then echo "    [dry-run] instalaria /etc/systemd/system/$nome"
    else install -m 644 -o root -g root "$u" "/etc/systemd/system/$nome"; fi
    UNIDADES+=("$nome")
  done
else aviso "pasta systemd/ não encontrada em $FONTE_LINUX: unidades não instaladas."; fi
faz systemctl daemon-reload
PARA_INICIAR=()
for nome in "${UNIDADES[@]:-}"; do
  [ -n "$nome" ] || continue
  # Só habilita o que tem [Install] (os oneshot disparados por timer não têm).
  if grep -q '^\[Install\]' "$FONTE_LINUX/systemd/$nome"; then
    faz systemctl enable "$nome"
    PARA_INICIAR+=("$nome")
  fi
done
fez "systemd: ${#UNIDADES[@]} unidade(s) instalada(s); ${#PARA_INICIAR[@]} habilitada(s)"

# ---------------------------------------------------------------- 10. ufw + ssh
passo "[10/12] Firewall (ufw) e SSH"
faz ufw default deny incoming
faz ufw default allow outgoing
faz ufw allow from "$REDE_LAN" to any port 22 proto tcp comment 'ssh da LAN'
faz ufw allow in on tailscale0 to any port 22 proto tcp comment 'ssh pelo Tailscale'
cliente=${SSH_CONNECTION:-}; cliente=${cliente%% *}
case "${cliente:-}" in
  ''|192.168.15.*|100.*|fd7a:115c:a1e0:*) pode_ufw=1 ;;
  *) pode_ufw=0 ;;
esac
if [ "$pode_ufw" -eq 1 ]; then faz ufw --force enable; fez "ufw ativo (22/tcp da LAN $REDE_LAN e de tailscale0)"
else aviso "sessão SSH vinda de fora da LAN/tailnet ($cliente): ufw NÃO foi ativado, para não te trancar. Rode 'ufw --force enable' depois."; fi

# SSH só com chave: só se o usuário que está instalando já tem chave autorizada (senão trancaria o acesso).
adm=${SUDO_USER:-}; chaves=''
if [ -n "$adm" ]; then chaves=$(getent passwd "$adm" | cut -d: -f6)/.ssh/authorized_keys; fi
if [ -n "$chaves" ] && [ -s "$chaves" ]; then
  escreve /etc/ssh/sshd_config.d/10-yui-server.conf 644 <<'SSHD' && mudou=1 || mudou=0
# yui-server: só chave, sem senha (docs/fases/LINUX_YUI_SERVER_LAYOUT.md)
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
SSHD
  if [ "$mudou" -eq 1 ] && [ "$DRY" -eq 0 ]; then
    if sshd -t; then systemctl reload ssh 2>/dev/null || systemctl reload sshd; fez "ssh: só chave"
    else rm -f /etc/ssh/sshd_config.d/10-yui-server.conf; aviso "sshd -t reprovou a configuração; revertida."; fi
  else fez "ssh: só chave (já estava)"; fi
else
  aviso "sem ~/.ssh/authorized_keys do usuário que instala: SSH continua aceitando senha. Ponha a chave do Neon (notebook_yui.pub) e rode de novo."
fi

# ---------------------------------------------------------------- 11. tailscale
passo "[11/12] Tailscale"
if [ "$TAILSCALE" -eq 0 ]; then info "sem --tailscale: pulado."; fez "tailscale: pulado"
else
  if [ ! -f /etc/apt/sources.list.d/tailscale.list ] || [ ! -f /usr/share/keyrings/tailscale-archive-keyring.gpg ]; then
    cod=${VERSION_CODENAME:-$(lsb_release -cs 2>/dev/null || true)}
    if [ "$DRY" -eq 1 ]; then cod=${cod:-CODINOME}; fi
    [ -n "$cod" ] || { echo "não consegui descobrir o codinome do Ubuntu." >&2; exit 1; }
    base="https://pkgs.tailscale.com/stable/ubuntu/$cod"
    faz install -d -m 755 /usr/share/keyrings
    if [ "$DRY" -eq 1 ]; then echo "    [dry-run] baixaria $base.noarmor.gpg e $base.tailscale-keyring.list"
    else
      curl -fsSL --retry 3 "$base.noarmor.gpg" -o /usr/share/keyrings/tailscale-archive-keyring.gpg \
        || { echo "o repositório do Tailscale não tem o codinome '$cod'." >&2; exit 1; }
      curl -fsSL --retry 3 "$base.tailscale-keyring.list" -o /etc/apt/sources.list.d/tailscale.list
      chmod 644 /usr/share/keyrings/tailscale-archive-keyring.gpg /etc/apt/sources.list.d/tailscale.list
    fi
    faz apt-get update -y
  fi
  faz apt-get install -y tailscale
  faz systemctl enable --now tailscaled
  if [ "$DRY" -eq 0 ] && tailscale ip -4 >/dev/null 2>&1; then
    # Já está logado: publica na tailnet (nunca funnel).
    tailscale serve --bg --https=3939 http://127.0.0.1:3939
    tailscale serve --bg --https=8443 http://127.0.0.1:8090
    fez "tailscale: logado; serve 3939 -> 3939 local e 8443 -> yui-data (8090)"
  else
    fez "tailscale: instalado, AINDA SEM LOGIN"
    echo "    >>> Faça o login (é seu): sudo tailscale up --hostname=yui-server"
    echo "    >>> Depois rode este script de novo com --tailscale (aplica o 'tailscale serve' 3939 e 8443)."
  fi
fi

# ---------------------------------------------------------------- 12. conhecimento
passo "[12/12] Base de conhecimento em /srv/yui-data/conhecimento"
if [ -d /srv/yui-data/conhecimento ] && [ -n "$(ls -A /srv/yui-data/conhecimento 2>/dev/null)" ]; then
  info "já tem conteúdo: não mexi."; fez "conhecimento: já existia"
elif [ -d /opt/yui/knowledge ]; then
  if [ "$DRY" -eq 1 ]; then echo "    [dry-run] copiaria /opt/yui/knowledge para /srv/yui-data/conhecimento"
  else
    cp -a /opt/yui/knowledge/. /srv/yui-data/conhecimento/
    chown -R yuidata:yui-dados /srv/yui-data/conhecimento
    find /srv/yui-data/conhecimento -type d -exec chmod 2750 {} +
    find /srv/yui-data/conhecimento -type f -exec chmod 640 {} +
  fi
  fez "conhecimento: semeado com a knowledge/ do repositório"
else
  aviso "sem /opt/yui/knowledge: conhecimento não semeado."
fi

# ---------------------------------------------------------------- iniciar
if [ "$INICIAR" -eq 1 ]; then
  passo "[extra] Iniciando serviços (--iniciar)"
  for nome in "${PARA_INICIAR[@]:-}"; do
    [ -n "$nome" ] || continue
    if [ "$nome" = yui.service ] && [ ! -f /opt/yui/.env ] && [ "$DRY" -eq 0 ]; then
      aviso "yui.service NÃO iniciado: falta /opt/yui/.env (use converter-env.mjs e receber-estado.sh)."; continue
    fi
    if [ "$nome" = yui-data.service ] && [ ! -f /opt/yui-data/app/backend/src/server.js ] && [ "$DRY" -eq 0 ]; then
      aviso "yui-data.service NÃO iniciado: falta o código em /opt/yui-data/app."; continue
    fi
    faz systemctl start "$nome"
  done
  fez "serviços iniciados: ${PARA_INICIAR[*]:-nenhum}"
fi

# ---------------------------------------------------------------- resumo
echo
echo "================ RESUMO ================"
for l in "${RESUMO[@]}"; do echo " - $l"; done
if [ "$DRY" -eq 1 ]; then echo " (--dry-run: nada foi alterado)"; fi
if [ "$INICIAR" -eq 0 ]; then echo " Serviços NÃO iniciados. Para iniciar: sudo systemctl start yui (depois de pôr o .env/estado)."; fi
echo "========================================"
