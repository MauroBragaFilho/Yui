<#
.SYNOPSIS
  Instala o certificado da "rede de casa" da Yui (porta 3943 do Yui Desktop) numa pasta protegida e a tarefa que o renova. Rodar UMA vez, pelo dono, como administrador.

.DESCRIPTION
  O problema: a Yui roda como a conta YuiServico (sem privilegio) e, no Windows, o `tailscale` so atende o dono do Tailscale ou um administrador. Por isso a Yui
  nao consegue pedir o certificado sozinha. Aqui o DONO pede (numa tarefa dele), grava cert.pem e key.pem numa pasta protegida, e a Yui so le os arquivos.

  SEM -Aplicar o script roda em SIMULACAO: so le e imprime o que faria; nao cria nada, nao muda nada, nao grava nada (e nao precisa de administrador).
  COM -Aplicar ele faz de verdade (exige administrador), nesta ordem:
    1. cria a pasta com DACL PROTEGIDA (sem heranca): SISTEMA e Administradores com Controle total, o dono com Modificar, a conta da Yui so com Leitura e execucao.
       Ninguem mais. (A conta da Yui nunca pode escrever aqui: o renovar.ps1 mora nesta pasta e roda como o dono.)
    2. escreve o renovar.ps1 na pasta: pede o certificado ao `tailscale cert` (validade minima de 14 dias), grava cert.pem e key.pem e acrescenta uma linha
       ao renovar.log (data e ok/erro com o codigo de saida; nunca o conteudo do certificado).
    3. recria a tarefa agendada YuiRedeDeCasaCertificado: roda como o dono, so com ele logado (sem senha guardada), nivel Limitado, ao entrar no Windows e a cada 12 horas.
    4. roda a tarefa uma vez agora e espera ate 120 s pelo cert.pem.
  Pode rodar de novo quando quiser (idempotente).

.PARAMETER Aplicar
  Faz de verdade. Sem ele, so simula.
.PARAMETER Dono
  A conta que e dona do Tailscale e roda a tarefa (padrao: o usuario atual).
.PARAMETER ContaDaYui
  A conta Windows que roda a Yui (padrao YuiServico): so le a pasta.
.PARAMETER Pasta
  Onde ficam o certificado e o renovar.ps1 (padrao C:\ProgramData\YuiRedeDeCasa; a Yui usa esse mesmo padrao).
#>
[CmdletBinding()]
param(
  [switch]$Aplicar,
  [string]$Dono = [Security.Principal.WindowsIdentity]::GetCurrent().Name,
  [string]$ContaDaYui = 'YuiServico',
  [string]$Pasta = 'C:\ProgramData\YuiRedeDeCasa'
)
$ErrorActionPreference = 'Stop'
$nomeDaTarefa = 'YuiRedeDeCasaCertificado'
$arquivoRenovar = Join-Path $Pasta 'renovar.ps1'
$arquivoCert = Join-Path $Pasta 'cert.pem'
$totalDePassos = 5
$passoAtual = 0

function Escrever([string]$texto) { Write-Host $texto }
function Detalhe([string]$texto) { Write-Host ('    -> ' + $texto) }
function Passo([string]$titulo) { $script:passoAtual++; Escrever ('[{0}/{1}] {2}' -f $script:passoAtual, $totalDePassos, $titulo) }
function Qualificar([string]$conta) { if ($conta.Contains('\') -or $conta.Contains('@')) { $conta } else { $env:COMPUTERNAME + '\' + $conta } }

# o texto do renovar.ps1 (so ASCII; roda como o dono, por isso a conta da Yui nunca pode escrever na pasta)
$textoDoRenovar = @'
# Renova o certificado da rede de casa da Yui (tarefa YuiRedeDeCasaCertificado, roda como o dono do Tailscale).
$ErrorActionPreference = 'Stop'
$pasta = $PSScriptRoot
$log = Join-Path $pasta 'renovar.log'
$tmpCert = Join-Path $pasta 'cert.tmp'
$tmpKey = Join-Path $pasta 'key.tmp'
$tailscale = 'C:\Program Files\Tailscale\tailscale.exe'
function Registrar([string]$resultado, [int]$codigo) {
  Add-Content -LiteralPath $log -Value ('{0} {1} {2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $resultado, $codigo)
}
$codigo = 1
try {
  $json = (& $tailscale status --json --peers=false) | Out-String
  $nome = ([string](ConvertFrom-Json $json).Self.DNSName).TrimEnd('.').ToLowerInvariant()
  if ($nome -notmatch '^[a-z0-9.-]+\.ts\.net$') { throw 'sem nome' }
  Remove-Item -LiteralPath $tmpCert, $tmpKey -Force -ErrorAction SilentlyContinue
  & $tailscale cert --min-validity 336h --cert-file $tmpCert --key-file $tmpKey $nome | Out-Null
  $codigo = $LASTEXITCODE
  if ($codigo -ne 0) { throw 'tailscale cert falhou' }
  if (-not ((Get-Item -LiteralPath $tmpCert).Length -gt 0 -and (Get-Item -LiteralPath $tmpKey).Length -gt 0)) { throw 'arquivos vazios' }
  # o tailscale pode gravar com permissao so do dono: volta a herdar a da pasta (a conta da Yui so le)
  foreach ($f in @($tmpCert, $tmpKey)) { $acl = Get-Acl -LiteralPath $f; $acl.SetAccessRuleProtection($false, $false); Set-Acl -LiteralPath $f -AclObject $acl }
  Move-Item -LiteralPath $tmpCert -Destination (Join-Path $pasta 'cert.pem') -Force
  Move-Item -LiteralPath $tmpKey -Destination (Join-Path $pasta 'key.pem') -Force
  Registrar 'ok' 0
  exit 0
} catch {
  Remove-Item -LiteralPath $tmpCert, $tmpKey -Force -ErrorAction SilentlyContinue
  try { Registrar 'erro' $codigo } catch { }
  exit 1
}
'@

Escrever ('Modo: ' + $(if ($Aplicar) { 'APLICAR (faz de verdade)' } else { 'SIMULACAO (so le; nada e criado ou mudado)' }))
Escrever ('Dono: {0}   Conta da Yui: {1}   Pasta: {2}' -f $Dono, $ContaDaYui, $Pasta)

if ($Aplicar) {
  $ehAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if (-not $ehAdmin) { Escrever 'RECUSADO: o -Aplicar precisa do PowerShell aberto como administrador.'; exit 2 }
}

# as contas precisam existir (leitura apenas)
try { $sidDono = (New-Object Security.Principal.NTAccount($Dono)).Translate([Security.Principal.SecurityIdentifier]) } catch { Escrever ('RECUSADO: nao achei a conta do dono: ' + $Dono); exit 3 }
try { $sidYui = (New-Object Security.Principal.NTAccount((Qualificar $ContaDaYui))).Translate([Security.Principal.SecurityIdentifier]) } catch { Escrever ('RECUSADO: nao achei a conta da Yui: ' + $ContaDaYui); exit 3 }
$sidSistema = New-Object Security.Principal.SecurityIdentifier('S-1-5-18')
$sidAdmins = New-Object Security.Principal.SecurityIdentifier('S-1-5-32-544')

# ----- 1. a pasta protegida -----
Passo 'Pasta protegida (sem heranca): SISTEMA e Administradores = controle total; dono = modificar; conta da Yui = so leitura e execucao'
if ($Aplicar) {
  if (-not (Test-Path -LiteralPath $Pasta)) { New-Item -ItemType Directory -Path $Pasta -Force | Out-Null }
  $heranca = [Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit'
  $semPropagacao = [Security.AccessControl.PropagationFlags]::None
  $permitir = [Security.AccessControl.AccessControlType]::Allow
  $acl = New-Object Security.AccessControl.DirectorySecurity
  $acl.SetAccessRuleProtection($true, $false)
  $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($sidSistema, 'FullControl', $heranca, $semPropagacao, $permitir)))
  $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($sidAdmins, 'FullControl', $heranca, $semPropagacao, $permitir)))
  $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($sidDono, 'Modify', $heranca, $semPropagacao, $permitir)))
  $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($sidYui, 'ReadAndExecute', $heranca, $semPropagacao, $permitir)))
  Set-Acl -LiteralPath $Pasta -AclObject $acl
  Detalhe 'pasta pronta com a ACL protegida'
} else {
  Detalhe ('existe agora: ' + (Test-Path -LiteralPath $Pasta))
  Detalhe '(simulacao: nada foi feito)'
}

# ----- 2. o renovar.ps1 -----
Passo ('Escreve ' + $arquivoRenovar + ' (pede o certificado ao tailscale, grava cert.pem e key.pem e acrescenta uma linha ao renovar.log)')
if ($Aplicar) {
  # UTF-8 com BOM e CRLF, como os outros scripts
  $conteudo = ($textoDoRenovar -replace "`r?`n", "`r`n") + "`r`n"
  [IO.File]::WriteAllText($arquivoRenovar, $conteudo, (New-Object Text.UTF8Encoding($true)))
  Detalhe 'renovar.ps1 gravado'
} else { Detalhe '(simulacao: nada foi feito)' }

# ----- 3. a tarefa -----
Passo ('Tarefa agendada ' + $nomeDaTarefa + ': como o dono (so logado, sem senha guardada), nivel Limitado, ao entrar no Windows e a cada 12 horas')
if ($Aplicar) {
  $argumentos = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $arquivoRenovar + '"'
  $acao = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $argumentos
  $aoEntrar = New-ScheduledTaskTrigger -AtLogOn -User $Dono
  $aCada12h = New-ScheduledTaskTrigger -Once -At ((Get-Date).Date) -RepetitionInterval (New-TimeSpan -Hours 12) -RepetitionDuration (New-TimeSpan -Days 3650)
  $principal = New-ScheduledTaskPrincipal -UserId $Dono -LogonType Interactive -RunLevel Limited
  $config = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -MultipleInstances IgnoreNew
  if (Get-ScheduledTask -TaskName $nomeDaTarefa -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $nomeDaTarefa -Confirm:$false; Detalhe 'tarefa antiga removida (sera recriada)' }
  Register-ScheduledTask -TaskName $nomeDaTarefa -Action $acao -Trigger @($aoEntrar, $aCada12h) -Principal $principal -Settings $config -Description 'Renova o certificado da rede de casa da Yui (pasta protegida)' | Out-Null
  Detalhe 'tarefa registrada'
} else {
  Detalhe ('existe agora: ' + [bool](Get-ScheduledTask -TaskName $nomeDaTarefa -ErrorAction SilentlyContinue))
  Detalhe '(simulacao: nada foi feito)'
}

# ----- 4. roda agora -----
Passo 'Roda a tarefa uma vez agora e espera ate 120 s pelo cert.pem'
$pronto = $false
if ($Aplicar) {
  Start-ScheduledTask -TaskName $nomeDaTarefa
  $limite = (Get-Date).AddSeconds(120)
  while ((Get-Date) -lt $limite) {
    if ((Test-Path -LiteralPath $arquivoCert) -and ((Get-Item -LiteralPath $arquivoCert).Length -gt 0)) { $pronto = $true; break }
    Start-Sleep -Seconds 2
  }
  if ($pronto) { Escrever 'certificado: pronto' }
  else {
    $info = Get-ScheduledTaskInfo -TaskName $nomeDaTarefa
    Escrever ('certificado: ERRO (cert.pem nao apareceu em 120 s; ultimo resultado da tarefa: ' + $info.LastTaskResult + '). Veja a linha final de ' + (Join-Path $Pasta 'renovar.log') + ' e confira se o Tailscale esta conectado.')
  }
} else { Detalhe '(simulacao: nada foi feito)' }

# ----- 5. o fim -----
Passo 'Fim'
if ($Aplicar) {
  if ($pronto) { Escrever 'A Yui pega o certificado sozinha em ate 10 minutos (ou na hora, ao ligar a chave "Yui Desktop pela rede de casa" no painel). Nao precisa reiniciar nada.'; exit 0 }
  exit 1
} else {
  Escrever 'Simulacao terminada: nada foi criado ou mudado. Para fazer de verdade, rode de novo como administrador com -Aplicar.'
}
