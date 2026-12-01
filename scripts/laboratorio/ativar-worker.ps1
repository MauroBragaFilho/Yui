<#
.SYNOPSIS
  Prepara o YuiLab Worker (laboratório da Yui) no notebook: conta sem privilégio, pastas com ACL, git portátil com manifesto de hashes, segredo da fila, config.json,
  tarefa agendada e as chaves do .env. Proposta: docs/fases/PROPOSTA_WORKER_LABORATORIO_2026-12-01.md.

.DESCRIPTION
  ESTE SCRIPT SÓ RODA COM O OK DO BRAGA, NO NOTEBOOK, COMO ADMINISTRADOR. Na etapa de código ele foi apenas ESCRITO (nunca executado).

  Modos:
    -Simular  (padrão)  só imprime o que faria; não cria, não muda, não escreve nada.
    -Aplicar            faz de verdade.

  Recusa rodar (nos dois modos, antes de qualquer passo) se C:\Yui, C:\Tools, C:\OmniRoute ou C:\BDS-Server ainda derem ESCRITA a
  "Usuários autenticados" (S-1-5-11) ou "Usuários" (S-1-5-32-545): essa correção vem antes, com o Braga (a conta YuiLab é do grupo Usuários).

  O que o -Aplicar faz, em ordem:
    1. conta local YuiLab (usuário padrão, fora de Administradores, senha aleatória descartada; o passo 6 põe outra, guardada só pelo Agendador);
    2. pastas em C:\YuiLab com as ACLs da tabela (DACL protegida em todas);
    3. o código do worker (os 10 arquivos do fechamento dos imports) copiado para C:\YuiLab\worker\app (somente leitura para a YuiLab: ela não consegue trocá-lo) e o git portátil
       (git.exe + 4 DLLs) copiado para C:\YuiLab\ferramentas\git\mingw64\bin, com o manifesto de SHA-256;
    4. o segredo da fila (32 bytes aleatórios em C:\YuiLab\worker\canal) e o config.json;
    5. regras do Firewall do Windows que bloqueiam a conta YuiLab (entrada e saída): o worker não precisa de rede;
    6. a tarefa YuiLabWorker (senha aleatória guardada pelo Agendador, porque o Windows 10 Home recusa S4U; só "logon como lote"; nível Limitado, reinício automático, começa com o Windows);
    7. as chaves YUI_LAB=ativo, YUI_LAB_MODO=worker, YUI_LAB_RAIZ e YUI_LAB_WORKER_CONFIG no .env da Yui (com cópia de segurança do .env).
  Depois: reiniciar a Yui para ler o .env e rodar scripts\laboratorio\testar-isolamento-worker.ps1 -Executar.
  Para atualizar o código do worker depois de um deploy (os arquivos copiados), rode de novo com -Aplicar (idempotente: não recria a conta nem troca o segredo).

.PARAMETER RenovarSegredo
  Gera um segredo novo para a fila (o padrão é manter o que já existe).
#>
[CmdletBinding()]
param(
  [switch]$Aplicar,
  [switch]$Simular,
  [string]$Raiz = 'C:\YuiLab',
  [string]$Yui = 'C:\Yui',
  [string]$GitFonte = 'C:\YuiLab\ferramentas\git\mingw64\bin',
  [string]$NodeExe = '',
  [string]$Conta = 'YuiLab',
  [switch]$RenovarSegredo
)
$ErrorActionPreference = 'Stop'
if ($Aplicar -and $Simular) { throw 'Use -Simular OU -Aplicar, não os dois.' }
$modoAplicar = [bool]$Aplicar

$SID_SISTEMA = 'S-1-5-18'
$SID_ADMIN = 'S-1-5-32-544'
$SID_USUARIOS = 'S-1-5-32-545'
$SID_AUTENTICADOS = 'S-1-5-11'
$ARQUIVOS_DO_GIT = @('git.exe', 'libiconv-2.dll', 'libintl-8.dll', 'libpcre2-8-0.dll', 'zlib1.dll')
# o git mínimo conferido em 01/12/2026 (Git for Windows 2.55.0.windows.3 do PC do Braga; git.exe assinado por Johannes Schindelin; as DLLs não têm
# assinatura, o normal nele, e são idênticas às instaladas). Já guardado em C:\YuiLab\ferramentas\git (o notebook não tem git instalado).
$GIT_ESPERADO = @{
  'git.exe'          = '1a0043555d254618f2d56c936c3d9a1fbfb878bc878416a133c346bc7835eda9'
  'libiconv-2.dll'   = '7a282a854e01be726c6cccfe46f548c716aa45b3014818468253aaa4efbcd067'
  'libintl-8.dll'    = '0537c3dd2378218508ebe3cc416d72a99ee2d24ae1c5525e23458f32544ef861'
  'libpcre2-8-0.dll' = 'c135a87ed0f11eae8ffc4cb469671ff0b3f5d71fab5fb024e9b1e7241ca25b52'
  'zlib1.dll'        = '93e9243a44c29200eeacaf9658efe2558581770e4b11ca4b500e18e424a6e3b5'
}
$ARQUIVOS_DO_WORKER = @(
  'src\laboratorio-worker.js',
  'src\core\laboratorio\acl.js', 'src\core\laboratorio\exclusoes.js', 'src\core\laboratorio\fila.js', 'src\core\laboratorio\gitTravado.js',
  'src\core\laboratorio\modo.js', 'src\core\laboratorio\servico.js', 'src\core\laboratorio\worker.js', 'src\core\laboratorio\workerConfig.js',
  'src\core\desktop\segredos.js'
)
# (é o fechamento EXATO dos imports de src\laboratorio-worker.js: tests\test-laboratorio-worker-seguranca.js confere a lista contra o código)
$icacls = Join-Path $env:SystemRoot 'System32\icacls.exe'
$pastaProjetos = Join-Path $Raiz 'projetos'
$pastaFerramentas = Join-Path $Raiz 'ferramentas'
$pastaGit = Join-Path $Raiz 'ferramentas\git'
$pastaWorker = Join-Path $Raiz 'worker'
$pastaApp = Join-Path $Raiz 'worker\app'
$pastaFila = Join-Path $Raiz 'fila'
$pastaPedidos = Join-Path $Raiz 'fila\pedidos'
$pastaRespostas = Join-Path $Raiz 'fila\respostas'
$pastaEstado = Join-Path $Raiz 'estado'
$pastaTmp = Join-Path $Raiz 'tmp'
$pastaVazio = Join-Path $Raiz 'vazio'
$arquivoSegredo = Join-Path $pastaWorker 'canal'
$arquivoConfig = Join-Path $pastaWorker 'config.json'
$nomeDaTarefa = 'YuiLabWorker'

function Escrever([string]$texto) { Write-Host $texto }
function Detalhe([string]$texto) { Write-Host ('    -> ' + $texto) }

$passoAtual = 0
$totalDePassos = 8
function Passo([string]$titulo, [scriptblock]$acao) {
  $script:passoAtual++
  Escrever ('[{0}/{1}] {2}' -f $script:passoAtual, $totalDePassos, $titulo)
  if ($modoAplicar) { & $acao } else { Detalhe '(simulação: nada foi feito)' }
}

# ───────── 0. a trava: as pastas vivas não podem dar escrita a Usuários autenticados nem a Usuários ─────────
function Get-EscritaIndevida([string]$pasta) {
  $achados = @()
  if (-not (Test-Path -LiteralPath $pasta)) { return $achados }
  $escrita = [System.Security.AccessControl.FileSystemRights]::WriteData -bor [System.Security.AccessControl.FileSystemRights]::AppendData `
    -bor [System.Security.AccessControl.FileSystemRights]::WriteExtendedAttributes -bor [System.Security.AccessControl.FileSystemRights]::WriteAttributes `
    -bor [System.Security.AccessControl.FileSystemRights]::Delete -bor [System.Security.AccessControl.FileSystemRights]::DeleteSubdirectoriesAndFiles `
    -bor [System.Security.AccessControl.FileSystemRights]::ChangePermissions -bor [System.Security.AccessControl.FileSystemRights]::TakeOwnership
  foreach ($ace in (Get-Acl -LiteralPath $pasta).Access) {
    if ($ace.AccessControlType -ne 'Allow') { continue }
    try { $sid = $ace.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value } catch { $sid = [string]$ace.IdentityReference }
    if (($sid -eq $SID_AUTENTICADOS -or $sid -eq $SID_USUARIOS) -and (($ace.FileSystemRights -band $escrita) -ne 0)) {
      $achados += ('{0}: {1} ({2}) tem {3}' -f $pasta, $ace.IdentityReference, $sid, $ace.FileSystemRights)
    }
  }
  return $achados
}
$indevidas = @()
foreach ($p in @('C:\Yui', 'C:\Tools', 'C:\OmniRoute', 'C:\BDS-Server')) { $indevidas += Get-EscritaIndevida $p }
if ($indevidas.Count -gt 0) {
  Escrever 'RECUSADO: estas pastas ainda dão escrita a "Usuários autenticados" ou a "Usuários" (a conta YuiLab é do grupo Usuários):'
  foreach ($i in $indevidas) { Escrever ('  - ' + $i) }
  Escrever 'Corrija isso antes, com o Braga (tirar essas permissões de escrita), e rode de novo.'
  exit 2
}

if ($modoAplicar) {
  $ehAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if (-not $ehAdmin) { throw 'Rode como Administrador.' }
  Escrever '== YuiLab Worker: APLICANDO =='
} else {
  Escrever '== YuiLab Worker: SIMULAÇÃO (nada será criado nem mudado; use -Aplicar para fazer de verdade) =='
}
if (-not $NodeExe) { $cmd = Get-Command node.exe -ErrorAction SilentlyContinue; if ($cmd) { $NodeExe = $cmd.Source } }
if (-not $NodeExe) { $NodeExe = 'C:\Program Files\nodejs\node.exe' }
Escrever ('Raiz: {0} | Yui: {1} | node: {2} | conta: {3}' -f $Raiz, $Yui, $NodeExe, $Conta)

function Set-Acl-Icacls([string]$pasta, [string[]]$regras) {
  # DACL protegida (sem herança) e só as regras da tabela; cada regra é "*SID:(OI)(CI)F"
  & $icacls $pasta '/inheritance:r' | Out-Null
  if ($LASTEXITCODE -ne 0) { throw ('icacls /inheritance:r falhou em ' + $pasta) }
  foreach ($r in $regras) {
    & $icacls $pasta '/grant:r' $r | Out-Null
    if ($LASTEXITCODE -ne 0) { throw ('icacls /grant:r {0} falhou em {1}' -f $r, $pasta) }
  }
}
function Get-SidDaConta {
  try { return (New-Object System.Security.Principal.NTAccount($env:COMPUTERNAME, $Conta)).Translate([System.Security.Principal.SecurityIdentifier]).Value } catch { return $null }
}
function Get-Sha256([string]$arquivo) { return (Get-FileHash -LiteralPath $arquivo -Algorithm SHA256).Hash.ToLower() }

# ───────── 1. a conta ─────────
Passo ('Conta local {0}: usuário padrão (grupo Usuários), fora de Administradores, senha aleatória descartada' -f $Conta) {
  $existe = Get-LocalUser -Name $Conta -ErrorAction SilentlyContinue
  if (-not $existe) {
    $bytes = New-Object byte[] 48
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $senha = ConvertTo-SecureString -String ([Convert]::ToBase64String($bytes)) -AsPlainText -Force
    New-LocalUser -Name $Conta -Password $senha -PasswordNeverExpires -UserMayNotChangePassword -AccountNeverExpires -Description 'Worker sem privilégio do laboratório da Yui' | Out-Null  # o Windows aceita no máximo 48 caracteres
    Remove-Variable senha, bytes
    Detalhe 'conta criada; a senha foi descartada (o passo 6 põe outra, guardada só pelo Agendador)'
  } else { Detalhe 'a conta já existe' }
  $noGrupoUsuarios = Get-LocalGroupMember -SID $SID_USUARIOS -ErrorAction SilentlyContinue | Where-Object { $_.Name -like ('*\' + $Conta) }
  if (-not $noGrupoUsuarios) { Add-LocalGroupMember -SID $SID_USUARIOS -Member $Conta }
  $noAdmin = Get-LocalGroupMember -SID $SID_ADMIN -ErrorAction SilentlyContinue | Where-Object { $_.Name -like ('*\' + $Conta) }
  if ($noAdmin) { throw ('A conta {0} está em Administradores: tire-a de lá antes de continuar.' -f $Conta) }
}
if (-not $modoAplicar) { Detalhe ('faria: New-LocalUser {0} (senha aleatória descartada) e Add-LocalGroupMember Usuários; nunca Administradores' -f $Conta) }

# ───────── 2. pastas e ACLs ─────────
$sidWorker = Get-SidDaConta
if (-not $sidWorker) { $sidWorker = '<SID da ' + $Conta + '>' }
$tabela = @(
  @{ Pasta = $Raiz;             Regras = @(('*{0}:(OI)(CI)F' -f $SID_SISTEMA), ('*{0}:(OI)(CI)F' -f $SID_ADMIN), ('*{0}:RX' -f $sidWorker)) },
  @{ Pasta = $pastaProjetos;    Regras = @(('*{0}:(OI)(CI)F' -f $SID_SISTEMA), ('*{0}:(OI)(CI)F' -f $SID_ADMIN), ('*{0}:(OI)(CI)M' -f $sidWorker)) },
  @{ Pasta = $pastaFerramentas; Regras = @(('*{0}:(OI)(CI)F' -f $SID_SISTEMA), ('*{0}:(OI)(CI)F' -f $SID_ADMIN), ('*{0}:(OI)(CI)RX' -f $sidWorker)) },
  @{ Pasta = $pastaWorker;      Regras = @(('*{0}:(OI)(CI)F' -f $SID_SISTEMA), ('*{0}:(OI)(CI)F' -f $SID_ADMIN), ('*{0}:(OI)(CI)RX' -f $sidWorker)) },
  @{ Pasta = $pastaFila;        Regras = @(('*{0}:(OI)(CI)F' -f $SID_SISTEMA), ('*{0}:(OI)(CI)F' -f $SID_ADMIN), ('*{0}:RX' -f $sidWorker)) },
  # pedidos: só o SISTEMA (YuiBot) e Administradores escrevem; a YuiLab só lê
  @{ Pasta = $pastaPedidos;     Regras = @(('*{0}:(OI)(CI)F' -f $SID_SISTEMA), ('*{0}:(OI)(CI)F' -f $SID_ADMIN), ('*{0}:(OI)(CI)RX' -f $sidWorker)) },
  # respostas: só a YuiLab e Administradores escrevem; o SISTEMA só lê
  @{ Pasta = $pastaRespostas;   Regras = @(('*{0}:(OI)(CI)M' -f $sidWorker), ('*{0}:(OI)(CI)F' -f $SID_ADMIN), ('*{0}:(OI)(CI)RX' -f $SID_SISTEMA)) },
  @{ Pasta = $pastaEstado;      Regras = @(('*{0}:(OI)(CI)F' -f $SID_SISTEMA), ('*{0}:(OI)(CI)F' -f $SID_ADMIN), ('*{0}:(OI)(CI)M' -f $sidWorker)) },
  @{ Pasta = $pastaTmp;         Regras = @(('*{0}:(OI)(CI)F' -f $SID_SISTEMA), ('*{0}:(OI)(CI)F' -f $SID_ADMIN), ('*{0}:(OI)(CI)M' -f $sidWorker)) },
  # vazio: o cwd neutro do git; a YuiLab só lê (nada nasce lá dentro)
  @{ Pasta = $pastaVazio;       Regras = @(('*{0}:(OI)(CI)F' -f $SID_SISTEMA), ('*{0}:(OI)(CI)F' -f $SID_ADMIN), ('*{0}:(OI)(CI)RX' -f $sidWorker)) }
)
Passo 'Pastas e permissões (DACL protegida, só as regras da tabela)' {
  foreach ($t in $tabela) { New-Item -ItemType Directory -Force -Path $t.Pasta | Out-Null }
  New-Item -ItemType Directory -Force -Path $pastaGit, $pastaApp | Out-Null
  # o SID da conta só existe depois do passo 1
  $sid = Get-SidDaConta
  if (-not $sid) { throw 'Não achei o SID da conta YuiLab.' }
  foreach ($t in $tabela) {
    $regras = @($t.Regras | ForEach-Object { $_.Replace($sidWorker, $sid) })
    Set-Acl-Icacls $t.Pasta $regras
  }
  Set-Variable -Name sidWorker -Value $sid -Scope Script
}
if (-not $modoAplicar) {
  foreach ($t in $tabela) { Detalhe ('{0}  (herança removida)  {1}' -f $t.Pasta, ($t.Regras -join '  ')) }
}

# ───────── 3. o código do worker e o git portátil ─────────
$manifesto = [ordered]@{}
Passo 'Código do worker (10 arquivos) em worker\app e git portátil em ferramentas\git, com o manifesto de SHA-256' {
  foreach ($rel in $ARQUIVOS_DO_WORKER) {
    $origem = Join-Path $Yui $rel
    if (-not (Test-Path -LiteralPath $origem)) { throw ('Não achei ' + $origem) }
    $destino = Join-Path $pastaApp $rel
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $destino) | Out-Null
    Copy-Item -LiteralPath $origem -Destination $destino -Force
  }
  [IO.File]::WriteAllText((Join-Path $pastaApp 'package.json'), '{ "type": "module" }', (New-Object System.Text.UTF8Encoding($false)))
  $bin = Join-Path $pastaGit 'mingw64\bin'
  New-Item -ItemType Directory -Force -Path $bin | Out-Null
  foreach ($a in $ARQUIVOS_DO_GIT) {
    $origem = Join-Path $GitFonte $a
    $destino = Join-Path $bin $a
    if (-not (Test-Path -LiteralPath $origem)) { throw ('Não achei ' + $origem) }
    # o git já guardado em C:\YuiLab (origem = destino) não é copiado sobre si mesmo; só conferido
    if ([IO.Path]::GetFullPath($origem) -ne [IO.Path]::GetFullPath($destino)) { Copy-Item -LiteralPath $origem -Destination $destino -Force }
    $hash = Get-Sha256 $destino
    if ($hash -ne $GIT_ESPERADO[$a]) { throw ('Hash inesperado em {0}: {1} (esperado {2}). Nada do git foi aceito.' -f $a, $hash, $GIT_ESPERADO[$a]) }
    $manifesto['mingw64/bin/' + $a] = $hash
  }
  $assinatura = Get-AuthenticodeSignature -LiteralPath (Join-Path $bin 'git.exe')
  if ($assinatura.Status -ne 'Valid' -or $assinatura.SignerCertificate.Subject -notmatch 'CN=Johannes Schindelin') { throw ('Assinatura do git.exe inválida: ' + $assinatura.Status) }
  # a pasta do git tem de ter EXATAMENTE os 5 arquivos
  $sobrando = Get-ChildItem -LiteralPath $bin -Force | Where-Object { $ARQUIVOS_DO_GIT -notcontains $_.Name }
  if ($sobrando) { throw ('Há arquivos a mais na pasta do git: ' + (($sobrando | ForEach-Object { $_.Name }) -join ', ')) }
  foreach ($k in $manifesto.Keys) { Detalhe ('{0}  {1}' -f $manifesto[$k], $k) }
  # o código copiado e o git ficam como os ACLs da tabela mandam (YuiLab só lê e executa): reaplica por garantia
  Set-Acl-Icacls $pastaFerramentas @(('*{0}:(OI)(CI)F' -f $SID_SISTEMA), ('*{0}:(OI)(CI)F' -f $SID_ADMIN), ('*{0}:(OI)(CI)RX' -f $sidWorker))
  Set-Acl-Icacls $pastaWorker @(('*{0}:(OI)(CI)F' -f $SID_SISTEMA), ('*{0}:(OI)(CI)F' -f $SID_ADMIN), ('*{0}:(OI)(CI)RX' -f $sidWorker))
}
if (-not $modoAplicar) {
  foreach ($rel in $ARQUIVOS_DO_WORKER) { Detalhe ('copiaria {0} -> {1}' -f (Join-Path $Yui $rel), (Join-Path $pastaApp $rel)) }
  foreach ($a in $ARQUIVOS_DO_GIT) {
    $origem = Join-Path $GitFonte $a
    if (Test-Path -LiteralPath $origem) {
      $h = Get-Sha256 $origem
      Detalhe ('usaria {0} (sha256 {1}: {2}) -> {3}' -f $origem, $h, $(if ($h -eq $GIT_ESPERADO[$a]) { 'confere com o fixado' } else { 'NÃO CONFERE com o fixado; o -Aplicar recusaria' }), (Join-Path $pastaGit ('mingw64\bin\' + $a)))
    } else { Detalhe ('NÃO ACHEI ' + $origem) }
  }
}

# ───────── 4. o segredo e a configuração ─────────
Passo 'Segredo da fila (32 bytes aleatórios em worker\canal) e config.json' {
  if ((-not (Test-Path -LiteralPath $arquivoSegredo)) -or $RenovarSegredo) {
    $b = New-Object byte[] 32
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
    $hex = -join ($b | ForEach-Object { $_.ToString('x2') })
    [IO.File]::WriteAllText($arquivoSegredo, $hex, (New-Object System.Text.ASCIIEncoding))
    Detalhe 'segredo gerado (não é impresso)'
  } else { Detalhe 'segredo já existe: mantido (use -RenovarSegredo para trocar)' }
  $config = [ordered]@{
    raiz = $pastaProjetos; fila = $pastaFila; segredo = $arquivoSegredo; estado = $pastaEstado; vazio = $pastaVazio; tmp = $pastaTmp
    git = [ordered]@{ exe = (Join-Path $pastaGit 'mingw64\bin\git.exe'); manifesto = $manifesto }
    sids = [ordered]@{ sistema = $SID_SISTEMA; administradores = $SID_ADMIN; worker = $sidWorker }
    intervaloMs = 250
  }
  [IO.File]::WriteAllText($arquivoConfig, ($config | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding($false)))
  Detalhe ('config.json gravado em ' + $arquivoConfig)
  Set-Acl-Icacls $pastaWorker @(('*{0}:(OI)(CI)F' -f $SID_SISTEMA), ('*{0}:(OI)(CI)F' -f $SID_ADMIN), ('*{0}:(OI)(CI)RX' -f $sidWorker))
}
if (-not $modoAplicar) { Detalhe ('faria: segredo em {0} (se ainda não existir) e config.json em {1} com os SIDs (sistema {2}, administradores {3}, worker {4})' -f $arquivoSegredo, $arquivoConfig, $SID_SISTEMA, $SID_ADMIN, $sidWorker) }

# ───────── 5. o firewall: a conta YuiLab não abre rede ─────────
Passo 'Firewall: bloqueia a conta YuiLab (saída e entrada); o worker não precisa de rede' {
  $sdd = 'D:(A;;CC;;;' + $sidWorker + ')'
  foreach ($dir in @('Outbound', 'Inbound')) {
    $nome = 'YuiLab: sem rede (' + $dir + ')'
    Get-NetFirewallRule -DisplayName $nome -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    New-NetFirewallRule -DisplayName $nome -Direction $dir -Action Block -Profile Any -LocalUser $sdd | Out-Null
    Detalhe ('regra criada: ' + $nome)
  }
}
if (-not $modoAplicar) { Detalhe 'faria: New-NetFirewallRule (Block, Outbound e Inbound, Profile Any, -LocalUser com o SID da conta)' }

# ───────── 6. a tarefa ─────────
function Nova-SenhaAleatoria {
  $b = New-Object byte[] 48
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  return ([Convert]::ToBase64String($b) + 'aA1-')   # 68 caracteres; o sufixo garante a regra de complexidade do Windows
}
# Direitos de usuário da conta: "logon como lote" (a tarefa precisa) e NEGA o logon interativo, pela rede e pelo Remote Desktop.
# Só essas quatro linhas são aplicadas pelo secedit; os outros direitos não mudam. Um retrato dos direitos de antes fica em worker\.
function Set-DireitosDaConta([string]$sid) {
  $ts = Get-Date -Format 'yyyyMMdd-HHmmss'
  $antes = Join-Path $pastaWorker ('direitos-antes-' + $ts + '.inf')
  secedit /export /cfg $antes /areas USER_RIGHTS | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'secedit /export falhou' }
  $linhas = Get-Content -LiteralPath $antes
  # UM direito por chamada do secedit: com os quatro juntos ele devolveu código 1 no notebook (01/12/2026); um a um, todos aplicaram
  foreach ($direito in 'SeBatchLogonRight', 'SeDenyInteractiveLogonRight', 'SeDenyNetworkLogonRight', 'SeDenyRemoteInteractiveLogonRight') {
    $atual = $linhas | Where-Object { $_ -like ($direito + ' *') -or $_ -like ($direito + '=*') } | Select-Object -First 1
    $valores = if ($atual) { @((($atual -split '=', 2)[1]).Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ }) } else { @() }
    if ($valores | Where-Object { $_ -eq ('*' + $sid) -or $_ -eq $Conta -or $_ -like ('*\' + $Conta) }) { continue }   # já tem
    $valores += ('*' + $sid)
    $inf = Join-Path $env:TEMP ('yuilab-direito-' + $ts + '-' + $direito + '.inf'); $db = Join-Path $env:TEMP ('yuilab-direito-' + $ts + '-' + $direito + '.sdb')
    @('[Unicode]', 'Unicode=yes', '[Version]', 'signature="$CHICAGO$"', 'Revision=1', '[Privilege Rights]', ($direito + ' = ' + ($valores -join ','))) | Set-Content -LiteralPath $inf -Encoding Unicode
    secedit /configure /db $db /cfg $inf /areas USER_RIGHTS /quiet | Out-Null
    $codigo = $LASTEXITCODE
    Remove-Item -LiteralPath $inf, $db -Force -ErrorAction SilentlyContinue
    if ($codigo -ne 0) { throw ('secedit /configure falhou em {0} (código {1})' -f $direito, $codigo) }
  }
  Detalhe ('direitos da conta: logon como lote; interativo, rede e Remote Desktop negados (retrato de antes: ' + $antes + ')')
}
Passo ('Tarefa agendada {0}: senha guardada pelo Agendador, nível Limitado, reinício automático, começa com o Windows' -f $nomeDaTarefa) {
  $entrada = Join-Path $pastaApp 'src\laboratorio-worker.js'
  $argumentos = '--max-old-space-size=96 "{0}" --config "{1}"' -f $entrada, $arquivoConfig
  $acao = New-ScheduledTaskAction -Execute $NodeExe -Argument $argumentos -WorkingDirectory $pastaWorker
  $gatilho = New-ScheduledTaskTrigger -AtStartup
  $ajustes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 99 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
  # O Windows 10 Home recusa tarefa S4U para conta comum (0x80070005 até rodando como SISTEMA; testado em 01/12/2026). Decisão do Braga: a tarefa
  # roda com SENHA GUARDADA. A senha é aleatória, gerada aqui, posta na conta e entregue direto ao Agendador (que a guarda no cofre do Windows);
  # nunca é impressa nem gravada em arquivo. A conta só pode fazer "logon como lote" (interativo, rede e Remote Desktop negados).
  Set-DireitosDaConta $sidWorker
  $senha = Nova-SenhaAleatoria
  try {
    Set-LocalUser -Name $Conta -Password (ConvertTo-SecureString -String $senha -AsPlainText -Force)
    Register-ScheduledTask -TaskName $nomeDaTarefa -Action $acao -Trigger $gatilho -Settings $ajustes -User ($env:COMPUTERNAME + '\' + $Conta) -Password $senha -RunLevel Limited -Description 'YuiLab Worker (laboratório da Yui), conta sem privilégio' -Force | Out-Null
  } finally { $senha = $null; Remove-Variable senha -ErrorAction SilentlyContinue }
  Start-ScheduledTask -TaskName $nomeDaTarefa
  Detalhe ('tarefa criada e iniciada: {0} {1}' -f $NodeExe, $argumentos)
}
if (-not $modoAplicar) { Detalhe ('faria: direitos da conta (logon como lote; nega interativo, rede e Remote Desktop), senha aleatória nunca impressa e Register-ScheduledTask {0} (senha guardada pelo Agendador, Limited, AtStartup, reinício a cada 1 min) executando {1} --max-old-space-size=96 worker\app\src\laboratorio-worker.js --config config.json' -f $nomeDaTarefa, $NodeExe) }

# ───────── 7. o .env da Yui ─────────
function Set-LinhaDoEnv([string]$arquivo, [string]$chave, [string]$valor) {
  $texto = [IO.File]::ReadAllText($arquivo)
  $fim = if ($texto.Contains("`r`n")) { "`r`n" } else { "`n" }
  $linhas = New-Object System.Collections.Generic.List[string]
  foreach ($l in [regex]::Split($texto, '\r?\n')) { $linhas.Add($l) }
  while ($linhas.Count -gt 0 -and $linhas[$linhas.Count - 1] -eq '') { $linhas.RemoveAt($linhas.Count - 1) }
  $achou = $false
  for ($i = 0; $i -lt $linhas.Count; $i++) { if ($linhas[$i] -match ('^\s*' + [regex]::Escape($chave) + '\s*=')) { $linhas[$i] = $chave + '=' + $valor; $achou = $true } }
  if (-not $achou) { $linhas.Add($chave + '=' + $valor) }
  [IO.File]::WriteAllText($arquivo, (($linhas -join $fim) + $fim), (New-Object System.Text.UTF8Encoding($false)))
}
$arquivoEnv = Join-Path $Yui '.env'
$chavesDoEnv = [ordered]@{ YUI_LAB = 'ativo'; YUI_LAB_MODO = 'worker'; YUI_LAB_RAIZ = $pastaProjetos; YUI_LAB_WORKER_CONFIG = $arquivoConfig }
Passo ('Chaves no .env da Yui ({0}), com cópia de segurança' -f $arquivoEnv) {
  if (-not (Test-Path -LiteralPath $arquivoEnv)) { throw ('Não achei ' + $arquivoEnv) }
  $copia = $arquivoEnv + '.bak-yuilab-' + (Get-Date -Format 'yyyyMMdd-HHmmss')
  Copy-Item -LiteralPath $arquivoEnv -Destination $copia
  Detalhe ('cópia de segurança: ' + $copia + ' (tem as mesmas permissões do .env; apague quando conferir)')
  foreach ($k in $chavesDoEnv.Keys) { Set-LinhaDoEnv $arquivoEnv $k $chavesDoEnv[$k]; Detalhe ('{0}=<definido>' -f $k) }
}
if (-not $modoAplicar) { foreach ($k in $chavesDoEnv.Keys) { Detalhe ('faria: {0}={1} em {2}' -f $k, $chavesDoEnv[$k], $arquivoEnv) } }

# ───────── 8. depois ─────────
Passo 'Próximos passos' {
  Detalhe 'reinicie a Yui para ler o .env novo (a tarefa YuiBot/YuiAtualizar, como sempre)'
  Detalhe ('confira: Get-ScheduledTask {0}; o log do worker fica em {1}\worker.log' -f $nomeDaTarefa, $pastaEstado)
  Detalhe 'rode scripts\laboratorio\testar-isolamento-worker.ps1 -Executar'
}
if (-not $modoAplicar) {
  Escrever ''
  Escrever 'SIMULAÇÃO terminada: nada foi feito. Para aplicar (com o OK do Braga, como Administrador): .\ativar-worker.ps1 -Aplicar'
}
