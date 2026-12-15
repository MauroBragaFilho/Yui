<#
.SYNOPSIS
  Aplica um commit do repositorio na copia de producao da Yui no Neon (a pasta Destino), com travas de seguranca e, se pedido, reinicio com conferencia e volta.

.DESCRIPTION
  O atualizador do notebook fica desligado enquanto a Yui roda no Neon; este script e o jeito de publicar la.
  Mexe SO nos arquivos que o diff -De..-Para muda: A/M gravados, R (renomeados) com o caminho antigo apagado, D apagados.
  Nunca toca no estado: database/, secrets/, logs/, node_modules/, .venv-*, o .env da raiz e o .versao-instalada (este so e atualizado no fim).
  Antes de mudar, guarda os arquivos antigos em <Estado>\antes-<sha7 do -Para>\ (se essa pasta ja existir e tiver coisa, usa um sufixo de data e hora).
  Sem -Executar e SIMULACAO: lista o que mudaria e nao muda nada (as travas de segredo e de package-lock valem tambem na simulacao, so avisam).

  PARAMETROS
    -De, -Para        commit (ou ramo) de origem e de destino. O -De tem que ser o que esta em <Destino>\.versao-instalada.
    -Repo             o repositorio git de onde vem o codigo (padrao D:\Projetos\Yui).
    -Destino          a copia de producao (padrao D:\Yui-neon).
    -Estado           onde ficam as copias de seguranca (padrao D:\Yui-neon-estado).
    -Executar         de fato troca os arquivos.
    -TestarAntes      antes de trocar, sobe o cerebro NOVO numa pasta temporaria (git archive do -Para), so em 127.0.0.1, porta livre,
                      sem nenhum segredo, e confere GET /v1/health. Falhou = nada e trocado (codigo 5). Usa o node_modules do Destino
                      por juncao e so roda se o package-lock nao mudou. Funciona tambem na simulacao (nada de producao e tocado).
    -LockConferido    diz que voce ja cuidou do package-lock (parou a Yui e rodou npm ci --omit=dev no Destino); sem isso, -Executar
                      com package-lock mudado e recusado (codigo 4).
    -Reiniciar        depois de trocar, faz a parada limpa (cria <Destino>\logs\supervisor.parar; a tarefa religa a Yui em ~15 s),
                      espera ate -EsperaSeg segundos e confere GET http://127.0.0.1:<PortaApi>/v1/health (200 com JSON, ok=true, processo novo).
    -VoltarSeFalhar   (com -Reiniciar) se a Yui nao responder: devolve os arquivos guardados, apaga os que o deploy criou, volta a
                      .versao-instalada para o -De, faz outra parada limpa e confere a saude de novo.
    -EsperaSeg        prazo da conferencia de saude, em segundos (padrao 120).
    -PortaApi         porta da API da Yui em producao (padrao 3939).

  CODIGOS DE SAIDA
    0 ok (ou simulacao feita)       1 erro de uso ou de git        2 a versao instalada nao e a do -De
    3 caminho de segredo no diff    4 package-lock mudou (sem -LockConferido)
    5 o teste previo do codigo novo falhou (nada foi trocado)
    6 trocou, reiniciou e a Yui nao respondeu (sem -VoltarSeFalhar: os arquivos novos continuam no lugar)
    7 trocou, a Yui nao respondeu, voltou os arquivos e a versao antiga respondeu (deploy desfeito, Yui de pe)
    8 trocou, a Yui nao respondeu, voltou os arquivos e mesmo assim nao respondeu (precisa de mao humana)
    9 falhou NO MEIO de gravar os arquivos: o script devolveu o que tinha guardado

  O QUE NUNCA FAZ: nao le nem copia segredo, nao encerra processo por PID nem por varredura (o teste previo so encerra o node que ele mesmo abriu,
  pelo objeto do processo), nao reinicia sem -Reiniciar, nao roda npm.

.EXAMPLE
  .\scripts\neon\aplicar-commit.ps1 -De a28a514 -Para origin/main
  Simulacao: lista o que mudaria.

.EXAMPLE
  .\scripts\neon\aplicar-commit.ps1 -De a28a514 -Para origin/main -Executar -TestarAntes -Reiniciar -VoltarSeFalhar
  Publica com teste previo, reinicia, confere a saude e desfaz sozinho se a Yui nao subir.
#>
param(
  [Parameter(Mandatory)][string]$De,
  [Parameter(Mandatory)][string]$Para,
  [string]$Repo = 'D:\Projetos\Yui',
  [string]$Destino = 'D:\Yui-neon',
  [string]$Estado = 'D:\Yui-neon-estado',
  [switch]$Executar,
  [switch]$TestarAntes,
  [switch]$LockConferido,
  [switch]$Reiniciar,
  [switch]$VoltarSeFalhar,
  [int]$EsperaSeg = 120,
  [int]$PortaApi = 3939
)
$ErrorActionPreference = 'Stop'

if ($VoltarSeFalhar -and -not $Reiniciar) { 'ERRO: -VoltarSeFalhar so faz sentido junto com -Reiniciar.'; exit 1 }

# ---------------------------------------------------------------------------------------------------------------------
# Funcoes
# ---------------------------------------------------------------------------------------------------------------------

# Caminho (do git, com /) que e de segredo? Devolve $true/$false.
function Caminho-Segredo([string]$p) {
  $nome = ($p -split '/')[-1]
  if ($nome -imatch '^\.env(\..+)?$' -and $nome -inotmatch '^\.env\.example$') { return $true }
  if ($nome -imatch '\.(pem|key|pfx|p12|dpapi)$') { return $true }
  if ($p -imatch '(^|/)secrets/') { return $true }
  if ($nome -imatch '^(id_rsa|id_ed25519)$') { return $true }
  return $false
}

function Porta-Livre {
  $l = New-Object System.Net.Sockets.TcpListener ([System.Net.IPAddress]::Loopback), 0
  $l.Start(); $porta = $l.LocalEndpoint.Port; $l.Stop()
  return $porta
}

# Apaga uma pasta temporaria SEM seguir a juncao node_modules (que aponta para o node_modules de verdade): a juncao sai primeiro, com rmdir
# (que so remove o link), e so depois a pasta.
function Remover-Temporario([string]$dir) {
  $ErrorActionPreference = 'Continue'
  if (-not (Test-Path -LiteralPath $dir)) { return }
  Get-ChildItem -LiteralPath $dir -Recurse -Directory -Force -ErrorAction SilentlyContinue |
    Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint } |
    Sort-Object { $_.FullName.Length } -Descending |
    ForEach-Object { cmd /c "rmdir `"$($_.FullName)`" >nul 2>nul" }
  Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
}

# GET /v1/health: devolve o objeto (200 com JSON) ou $null.
function Consultar-Saude([int]$porta) {
  try {
    $r = Invoke-WebRequest -Uri "http://127.0.0.1:$porta/v1/health" -UseBasicParsing -TimeoutSec 5
    if ($r.StatusCode -ne 200) { return $null }
    $j = $r.Content | ConvertFrom-Json
    return $j
  } catch { return $null }
}

# Espera a Yui responder a saude. So conta um processo NOVO: se o uptime for maior que o tempo desde o pedido de parada, e o processo antigo
# ainda de pe (a parada nao aconteceu). Devolve o objeto da saude ou $null.
function Esperar-Saude([int]$porta, [int]$segundos, [datetime]$desde) {
  $fim = (Get-Date).AddSeconds($segundos)
  while ((Get-Date) -lt $fim) {
    $j = Consultar-Saude $porta
    if ($j -and $j.ok -eq $true) {
      $idade = ((Get-Date) - $desde).TotalSeconds
      if ($null -eq $j.uptimeSeconds -or [double]$j.uptimeSeconds -le ($idade + 2)) { return $j }
    }
    Start-Sleep 3
  }
  return $null
}

# Parada limpa: o supervisor le o arquivo, desliga o bot e o cerebro e sai; a tarefa religa a Yui em ~15 s. O supervisor apaga o arquivo sozinho.
function Parada-Limpa([string]$destino) {
  $parar = Join-Path $destino 'logs\supervisor.parar'
  New-Item -ItemType Directory -Force (Split-Path $parar) | Out-Null
  Set-Content -LiteralPath $parar -Value (Get-Date -Format 'o') -Encoding ascii
}

# Apaga pastas que ficaram vazias depois de apagar arquivos (so as dos caminhos dados).
function Limpar-Pastas-Vazias([string]$destino, [string[]]$caminhos) {
  foreach ($p in $caminhos) {
    $d = Split-Path (Join-Path $destino ($p -replace '/', '\'))
    while ($d.Length -gt $destino.Length -and (Test-Path -LiteralPath $d) -and -not (Get-ChildItem -LiteralPath $d -Force)) { Remove-Item -LiteralPath $d -Force; $d = Split-Path $d }
  }
}

# Devolve os arquivos guardados, apaga os que o deploy criou e volta a .versao-instalada para $versaoAntiga.
function Voltar-Arquivos([string]$destino, [string]$antes, [string[]]$tocados, [string[]]$criados, [string]$versaoAntiga) {
  $n = 0
  foreach ($p in $tocados) {
    $rel = $p -replace '/', '\'
    $guardado = Join-Path $antes $rel
    $alvo = Join-Path $destino $rel
    if (Test-Path -LiteralPath $guardado) {
      New-Item -ItemType Directory -Force (Split-Path $alvo) | Out-Null
      Copy-Item -LiteralPath $guardado -Destination $alvo -Force
      $n++
    } elseif ($criados -contains $p -and (Test-Path -LiteralPath $alvo)) {
      Remove-Item -LiteralPath $alvo -Force
      $n++
    }
  }
  Limpar-Pastas-Vazias $destino $criados
  Set-Content -LiteralPath (Join-Path $destino '.versao-instalada') -Value $versaoAntiga -Encoding ascii -NoNewline
  "volta: $n arquivo(s) devolvido(s) ou apagado(s); .versao-instalada de volta em $($versaoAntiga.Substring(0,7))"
}

# Teste previo: sobe o cerebro do codigo NOVO numa pasta temporaria, so em 127.0.0.1 numa porta livre, sem segredo nenhum, e confere a saude.
# Devolve $null se passou, ou o motivo. Encerra so o node que ELE abriu (pelo objeto do processo) e apaga a pasta temporaria.
function Testar-Codigo-Novo([string]$repo, [string]$sha, [string]$modulos) {
  $nodeExe = $null
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) { $nodeExe = $cmd.Source } elseif (Test-Path 'C:\Program Files\nodejs\node.exe') { $nodeExe = 'C:\Program Files\nodejs\node.exe' }
  if (-not $nodeExe) { return 'nao achei o node para o teste previo' }
  if (-not (Test-Path -LiteralPath $modulos)) { return "o destino nao tem node_modules ($modulos); nao da para testar o codigo novo" }
  $pasta = Join-Path $env:TEMP ('yui-preflight-' + $sha.Substring(0,7) + '-' + [guid]::NewGuid().ToString('N').Substring(0,6))
  $pc = $null
  $guardadas = @{}
  try {
    New-Item -ItemType Directory -Force $pasta | Out-Null
    $zip = Join-Path $pasta 'codigo.zip'
    git -C $repo archive --format=zip -o $zip $sha
    if ($LASTEXITCODE -ne 0) { return 'git archive falhou' }
    $codigo = Join-Path $pasta 'codigo'
    Expand-Archive -LiteralPath $zip -DestinationPath $codigo -Force
    Remove-Item -LiteralPath $zip -Force
    if (-not (Test-Path -LiteralPath (Join-Path $codigo 'src\cerebro.js'))) { return 'o codigo novo nao tem src\cerebro.js' }
    cmd /c "mklink /J `"$codigo\node_modules`" `"$modulos`"" | Out-Null
    $teste = Join-Path $pasta 'estado'
    New-Item -ItemType Directory -Force "$teste\database", "$teste\secrets" | Out-Null
    $out = Join-Path $teste 'saida.txt'; $err = Join-Path $teste 'erro.txt'
    $porta = Porta-Livre
    $vars = @{
      DISCORD_TOKEN = 'token-falso-de-teste'; YUI_API_ENABLED = 'true'; YUI_API_HOST = '127.0.0.1'; YUI_API_PORT = "$porta"
      YUI_API_TOKENS = ('preflight-' + [guid]::NewGuid().ToString('N') + '=100000000000000001'); YUI_GATEWAY_ENABLED = 'false'
      GTA_WEEKLY_ENABLED = 'false'; DATABASE_DIR = "$teste\database"; YUI_CHANNEL_SECRET_FILE = "$teste\secrets\channel-secret.json"
      YUI_CHANNEL_PORT = '0'; YUI_ALERTS = 'false'; YUI_MORNING_REPORT = 'false'; YUI_HEALTH_REPORT = 'false'
      YUI_CEREBRO_EXTERNO = $null; YUI_DB_OWNER_ROLE = $null
    }
    # nenhuma variavel de segredo ou da Yui do ambiente deste PowerShell entra no teste (guardadas e devolvidas no fim)
    foreach ($k in @([Environment]::GetEnvironmentVariables('Process').Keys)) {
      if ($k -match '^(YUI_|DISCORD_|AI_)' -or $k -match '(KEY|TOKEN|SECRET|PASSWORD|PASSWD)') { $guardadas[$k] = [Environment]::GetEnvironmentVariable($k, 'Process'); [Environment]::SetEnvironmentVariable($k, $null, 'Process') }
    }
    foreach ($k in $vars.Keys) { if (-not $guardadas.ContainsKey($k)) { $guardadas[$k] = [Environment]::GetEnvironmentVariable($k, 'Process') }; [Environment]::SetEnvironmentVariable($k, $vars[$k], 'Process') }

    $pc = Start-Process $nodeExe -ArgumentList 'src/cerebro.js' -WorkingDirectory $codigo -RedirectStandardOutput $out -RedirectStandardError $err -PassThru -WindowStyle Hidden
    $saude = $null
    $fim = (Get-Date).AddSeconds(120)
    while (-not $pc.HasExited -and (Get-Date) -lt $fim) {
      $saude = Consultar-Saude $porta
      if ($saude -and $saude.ok -eq $true) { break }
      $saude = $null
      Start-Sleep 2
    }
    $erroC = if (Test-Path -LiteralPath $err) { Get-Content -LiteralPath $err -Raw -Encoding UTF8 } else { '' }
    if ($erroC -match 'ERR_MODULE_NOT_FOUND|SyntaxError|ReferenceError|Cannot find (module|package)|ERR_PACKAGE_PATH_NOT_EXPORTED') {
      return ('erro ao carregar o codigo novo: ' + (($erroC -split "`n" | Where-Object { $_ -match 'Error' } | Select-Object -First 1) -replace '\s+', ' ').Trim())
    }
    if (-not $saude) { return "o cerebro novo nao respondeu /v1/health em 120 s$(if ($pc.HasExited) { " (saiu com codigo $($pc.ExitCode))" })" }
    return $null
  } finally {
    if ($pc -and -not $pc.HasExited) { try { $pc.Kill(); $null = $pc.WaitForExit(10000) } catch { } }   # o node de TESTE, pelo objeto que este script abriu
    foreach ($k in $guardadas.Keys) { [Environment]::SetEnvironmentVariable($k, $guardadas[$k], 'Process') }
    Remover-Temporario $pasta
  }
}

# ---------------------------------------------------------------------------------------------------------------------
# 1. Resolver os commits e ler o diff
# ---------------------------------------------------------------------------------------------------------------------
$de = (git -C $Repo rev-parse --verify "$De^{commit}").Trim()
if ($LASTEXITCODE -ne 0 -or -not $de) { "ERRO: nao achei o commit -De ($De) em $Repo."; exit 1 }
$para = (git -C $Repo rev-parse --verify "$Para^{commit}").Trim()
if ($LASTEXITCODE -ne 0 -or -not $para) { "ERRO: nao achei o commit -Para ($Para) em $Repo."; exit 1 }
$linhas = @(git -c core.quotepath=false -C $Repo diff --name-status --no-renames $de $para)
if ($LASTEXITCODE -ne 0) { 'ERRO: git diff falhou.'; exit 1 }

# ---------------------------------------------------------------------------------------------------------------------
# 2. Trava de segredo (sempre, tambem na simulacao): nenhum caminho de segredo pode ir no diff
# ---------------------------------------------------------------------------------------------------------------------
$segredos = @()
foreach ($l in $linhas) { $c = $l -split "`t"; if ($c.Count -ge 2 -and (Caminho-Segredo $c[1])) { $segredos += $c[1] } }
if ($segredos.Count) {
  'ERRO: o diff mexe em caminho de SEGREDO. Nada foi feito. Tire estes arquivos do commit:'
  $segredos | Sort-Object -Unique | ForEach-Object { "  ! $_" }
  exit 3
}

# ---------------------------------------------------------------------------------------------------------------------
# 3. A versao instalada e a de origem?
# ---------------------------------------------------------------------------------------------------------------------
$arqVersao = Join-Path $Destino '.versao-instalada'
if (-not (Test-Path -LiteralPath $arqVersao)) { "ERRO: nao achei $arqVersao."; exit 2 }
$inst = (Get-Content -LiteralPath $arqVersao -Raw).Trim()
"instalada=$($inst.Substring(0,[Math]::Min(7,$inst.Length))) de=$($de.Substring(0,7)) para=$($para.Substring(0,7))"
if ($inst -ne $de) { 'ERRO: a versao instalada no Neon nao e a de origem (-De).'; exit 2 }

$protegido = '^(database|secrets|logs|node_modules|\.venv-[^/]+)/|^\.env$|^\.versao-instalada$'
$mudar = @(); $apagar = @()
foreach ($l in $linhas) {
  $c = $l -split "`t"; $st = $c[0]; $p = $c[1]
  if ($p -match $protegido) { "PULADO (estado): $p"; continue }
  if ($st -eq 'D') { $apagar += $p } else { $mudar += $p }
}
"gravar: $($mudar.Count) | apagar: $($apagar.Count)"
$mudar | ForEach-Object { "  + $_" }; $apagar | ForEach-Object { "  - $_" }
$lock = [bool](git -C $Repo diff --name-only $de $para -- package-lock.json)
"package-lock mudou: $lock" + $(if ($lock) { ' (pare a Yui e rode npm ci --omit=dev em ' + $Destino + '; depois use -LockConferido)' } else { '' })

# ---------------------------------------------------------------------------------------------------------------------
# 4. Teste previo do codigo novo (opcional) e simulacao
# ---------------------------------------------------------------------------------------------------------------------
function Rodar-Teste-Previo {
  if (-not $TestarAntes) { return }
  if ($lock) { 'teste previo: PULADO (o package-lock mudou; o node_modules do destino nao serve para o codigo novo).'; return }
  'teste previo: subindo o cerebro novo numa pasta temporaria (127.0.0.1, porta livre, sem segredo)...'
  $motivo = Testar-Codigo-Novo $Repo $para (Join-Path $Destino 'node_modules')
  if ($motivo) { "ERRO no teste previo: $motivo. Nada foi trocado."; exit 5 }
  'teste previo: OK (o cerebro novo respondeu /v1/health).'
}

if (-not $Executar) {
  Rodar-Teste-Previo
  'Simulacao: nada mudou. Rode com -Executar.'
  exit 0
}

if ($lock -and -not $LockConferido) {
  'ERRO: o package-lock.json mudou. Nao troco o codigo sem as dependencias novas. Passo manual:'
  '  1) pare a Yui (parada limpa) ou aceite uma pausa;'
  "  2) em $Destino rode: npm ci --omit=dev"
  '  3) rode este script de novo com -LockConferido.'
  exit 4
}
Rodar-Teste-Previo

# ---------------------------------------------------------------------------------------------------------------------
# 5. Copia de seguranca e troca
# ---------------------------------------------------------------------------------------------------------------------
$antes = Join-Path $Estado ('antes-' + $para.Substring(0,7))
if ((Test-Path -LiteralPath $antes) -and (Get-ChildItem -LiteralPath $antes -Force | Select-Object -First 1)) { $antes = $antes + '-' + (Get-Date -Format 'yyyyMMdd-HHmmss') }
$criados = @()
foreach ($p in ($mudar + $apagar)) {
  $orig = Join-Path $Destino ($p -replace '/', '\')
  if (Test-Path -LiteralPath $orig) {
    $alvo = Join-Path $antes ($p -replace '/', '\')
    New-Item -ItemType Directory -Force (Split-Path $alvo) | Out-Null
    Copy-Item -LiteralPath $orig -Destination $alvo -Force
  } elseif ($mudar -contains $p) { $criados += $p }   # arquivo novo: nao existia antes
}
"antigos guardados em $antes"
$tocados = @($mudar + $apagar)

try {
  if ($mudar.Count) {
    $zip = Join-Path $env:TEMP ('yui-' + $para.Substring(0,7) + '.zip')
    git -C $Repo archive --format=zip -o $zip $para -- @mudar
    if ($LASTEXITCODE -ne 0) { throw 'git archive falhou' }
    Expand-Archive -LiteralPath $zip -DestinationPath $Destino -Force
    Remove-Item -LiteralPath $zip -Force
  }
  foreach ($p in $apagar) { $alvo = Join-Path $Destino ($p -replace '/', '\'); if (Test-Path -LiteralPath $alvo) { Remove-Item -LiteralPath $alvo -Force } }
  Limpar-Pastas-Vazias $Destino $apagar
  Set-Content -LiteralPath $arqVersao -Value $para -Encoding ascii -NoNewline
} catch {
  "ERRO ao gravar os arquivos: $($_.Exception.Message)"
  'Devolvendo o que estava guardado...'
  Voltar-Arquivos $Destino $antes $tocados $criados $de
  exit 9
}
"OK: $Destino agora em $($para.Substring(0,7))."

if (-not $Reiniciar) { 'Falta reiniciar a Yui (parada limpa: -Reiniciar, ou criar logs\supervisor.parar).'; exit 0 }

# ---------------------------------------------------------------------------------------------------------------------
# 6. Reinicio com conferencia (e volta)
# ---------------------------------------------------------------------------------------------------------------------
$desde = Get-Date
Parada-Limpa $Destino
"reiniciando: parada limpa pedida; esperando a Yui voltar (ate $EsperaSeg s) em http://127.0.0.1:$PortaApi/v1/health ..."
$saude = Esperar-Saude $PortaApi $EsperaSeg $desde
if ($saude) { "SAUDE OK: a Yui respondeu em $([int]((Get-Date) - $desde).TotalSeconds) s (uptime $($saude.uptimeSeconds) s) ja na versao $($para.Substring(0,7))."; exit 0 }

"FALHOU: a Yui nao respondeu a saude em $EsperaSeg s depois de reiniciar."
if (-not $VoltarSeFalhar) {
  "Os arquivos novos continuam no lugar. Para desfazer: copie de $antes e acerte o .versao-instalada para $($de.Substring(0,7))."
  exit 6
}
'VOLTANDO: devolvendo os arquivos da versao anterior...'
Voltar-Arquivos $Destino $antes $tocados $criados $de
$desde = Get-Date
Parada-Limpa $Destino
"parada limpa pedida de novo; conferindo a saude (ate $EsperaSeg s)..."
$saude = Esperar-Saude $PortaApi $EsperaSeg $desde
if ($saude) { "VOLTOU: a versao antiga ($($de.Substring(0,7))) respondeu a saude. O deploy de $($para.Substring(0,7)) foi DESFEITO."; exit 7 }
"ATENCAO: devolvi os arquivos, mas a Yui AINDA nao respondeu a saude. Precisa de mao humana (tarefa YuiNeon, logs em $Destino\logs)."
exit 8
