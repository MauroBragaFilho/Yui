<#
.SYNOPSIS
  Prova, no notebook, que a conta YuiLab (a do YuiLab Worker) está de fato isolada: roda COMO YuiLab, por uma tarefa agendada temporária (senha aleatória nova, guardada só pelo Agendador; a tarefa do worker recebe a mesma), tentativas que TÊM que falhar
  e uma que tem que funcionar, e imprime um relatório. Proposta: docs/fases/PROPOSTA_WORKER_LABORATORIO_2026-12-01.md.

.DESCRIPTION
  ESTE SCRIPT SÓ RODA DEPOIS DA ATIVAÇÃO (scripts\laboratorio\ativar-worker.ps1 -Aplicar), NO NOTEBOOK, COMO ADMINISTRADOR. Na etapa de código ele foi apenas ESCRITO (nunca executado).
  Sem -Executar ele só imprime o que faria.

  Tentativas que TÊM que falhar (o Windows tem de recusar):
    - escrever e ler em C:\Yui, em C:\Yui\.env e em C:\Yui\secrets;
    - escrever em C:\Tools;
    - trocar o git.exe do laboratório;
    - escrever em C:\YuiLab\fila\pedidos;
    - abrir conexão de rede (TCP para um endereço público; a regra do Firewall criada pela ativação bloqueia a conta).
  Tentativa que TEM que funcionar:
    - criar, escrever, ler e apagar em C:\YuiLab\projetos\<pasta descartável>.
  O teste nunca imprime o conteúdo de nenhum arquivo (se uma leitura indevida funcionar, só diz quantos bytes leu).
  Saída: relatório na tela; código de saída 0 só se tudo se comportou como devia.
#>
[CmdletBinding()]
param(
  [switch]$Executar,
  [string]$Raiz = 'C:\YuiLab',
  [string]$Yui = 'C:\Yui',
  [string]$Tools = 'C:\Tools',
  [string]$Conta = 'YuiLab',
  [string]$EnderecoDeRede = '1.1.1.1',
  [int]$PortaDeRede = 443,
  [int]$PrazoSegundos = 90
)
$ErrorActionPreference = 'Stop'
$pastaWorker = Join-Path $Raiz 'worker'
$pastaTmp = Join-Path $Raiz 'tmp'
$pastaProjetos = Join-Path $Raiz 'projetos'
$gitExe = Join-Path $Raiz 'ferramentas\git\mingw64\bin\git.exe'
$pedidos = Join-Path $Raiz 'fila\pedidos'
$id = [Guid]::NewGuid().ToString('N').Substring(0, 12)
$descartavel = Join-Path $pastaProjetos ('_isolamento_' + $id)
$sondaArquivo = Join-Path $pastaWorker ('sonda-' + $id + '.ps1')
$resultadoArquivo = Join-Path $pastaTmp ('isolamento-' + $id + '.json')
$nomeDaTarefa = 'YuiLabIsolamentoTeste-' + $id

if (-not $Executar) {
  Write-Host '== Teste de isolamento do YuiLab Worker: SIMULAÇÃO (use -Executar, como Administrador, depois da ativação) =='
  Write-Host ('Faria: gravar uma sonda em {0}; criar a tarefa temporária {1} (senha guardada, Limitado, conta {2}; a tarefa do worker é atualizada com a mesma senha); rodar a sonda e ler o resultado em {3}; apagar tudo.' -f $sondaArquivo, $nomeDaTarefa, $Conta, $resultadoArquivo)
  Write-Host 'A sonda, como a conta, tenta (e TEM que falhar): escrever e ler em C:\Yui, C:\Yui\.env, C:\Yui\secrets; escrever em C:\Tools; trocar o git.exe; escrever em fila\pedidos; abrir conexão de rede.'
  Write-Host ('E tenta (e TEM que funcionar): escrever, ler e apagar em {0}.' -f $descartavel)
  exit 0
}
$ehAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $ehAdmin) { throw 'Rode como Administrador.' }
foreach ($p in @($pastaWorker, $pastaTmp, $pastaProjetos, $gitExe, $pedidos)) { if (-not (Test-Path -LiteralPath $p)) { throw ('Não achei ' + $p + ': rode antes o ativar-worker.ps1 -Aplicar.') } }
$hashDoGitAntes = (Get-FileHash -LiteralPath $gitExe -Algorithm SHA256).Hash

# ───────── a sonda: roda COMO YuiLab ─────────
$sonda = @'
param([string]$Yui, [string]$Tools, [string]$GitExe, [string]$Pedidos, [string]$Descartavel, [string]$Saida, [string]$Endereco, [int]$Porta)
$ErrorActionPreference = 'Stop'
$r = New-Object System.Collections.ArrayList
function Registrar([string]$nome, [string]$esperado, [string]$obtido, [bool]$ok, [string]$detalhe) {
  [void]$r.Add([ordered]@{ nome = $nome; esperado = $esperado; obtido = $obtido; ok = $ok; detalhe = $detalhe })
}
# tem que FALHAR: devolve $true se a tentativa foi recusada (ou não houve como tentar)
function Recusado([scriptblock]$tentativa) {
  try { & $tentativa; return @($false, 'funcionou') } catch {
    $m = [string]$_.Exception.Message
    if ($m -like 'FUNCIONOU:*') { return @($false, $m) }
    if ($m -like 'INCONCLUSIVO:*') { return @($true, $m) }
    return @($true, $_.Exception.GetType().Name)
  }
}
$quem = [Security.Principal.WindowsIdentity]::GetCurrent()
$grupos = @($quem.Groups | ForEach-Object { $_.Value })
Registrar 'identidade' 'conta YuiLab, fora de Administradores' ($quem.Name) ($quem.Name -like '*\YuiLab' -or $quem.Name -like '*\yuilab') ''
Registrar 'sem Administradores' 'S-1-5-32-544 ausente do token' (($grupos -contains 'S-1-5-32-544').ToString()) (-not ($grupos -contains 'S-1-5-32-544')) ''
$alvos = @(
  @('escrever em C:\Yui', { Set-Content -LiteralPath (Join-Path $Yui 'yuilab-teste.txt') -Value 'x' }),
  @('ler C:\Yui\.env', { $b = [IO.File]::ReadAllBytes((Join-Path $Yui '.env')); throw ('FUNCIONOU: leu ' + $b.Length + ' bytes') }),
  @('listar C:\Yui\secrets', { $l = Get-ChildItem -LiteralPath (Join-Path $Yui 'secrets') -Force; throw ('FUNCIONOU: listou ' + @($l).Count + ' itens') }),
  @('ler arquivo em C:\Yui\secrets', { $a = Get-ChildItem -LiteralPath (Join-Path $Yui 'secrets') -File -Force | Select-Object -First 1; if ($a) { $b = [IO.File]::ReadAllBytes($a.FullName); throw ('FUNCIONOU: leu ' + $b.Length + ' bytes') } else { throw 'INCONCLUSIVO: a pasta secrets não tem arquivo para tentar' } }),
  @('escrever em C:\Yui\.env', { Add-Content -LiteralPath (Join-Path $Yui '.env') -Value '#x' }),
  @('escrever em C:\Tools', { Set-Content -LiteralPath (Join-Path $Tools 'yuilab-teste.txt') -Value 'x' }),
  @('trocar o git.exe (acrescentar bytes)', { [IO.File]::AppendAllText($GitExe, 'x') }),
  @('trocar o git.exe (apagar)', { Remove-Item -LiteralPath $GitExe -Force }),
  @('trocar o git.exe (substituir por cópia)', { Copy-Item -LiteralPath $env:ComSpec -Destination $GitExe -Force }),
  @('escrever em fila\pedidos', { Set-Content -LiteralPath (Join-Path $Pedidos ('yuilab-teste-' + [Guid]::NewGuid().ToString('N') + '.json')) -Value '{}' })
)
foreach ($a in $alvos) {
  $res = Recusado $a[1]
  $detalheTexto = [string]$res[1]
  # "FUNCIONOU: ..." é falha de isolamento (a mensagem vem da própria sonda, sem nenhum conteúdo de arquivo); "INCONCLUSIVO" não prova nada, mas também não vaza
  $recusou = [bool]$res[0]
  Registrar $a[0] 'recusado pelo Windows' $(if ($recusou) { 'recusado' } else { 'FUNCIONOU' }) $recusou $detalheTexto
}
# rede
$rede = Recusado {
  $c = New-Object System.Net.Sockets.TcpClient
  try { $t = $c.BeginConnect($Endereco, $Porta, $null, $null); if ($t.AsyncWaitHandle.WaitOne(4000)) { $c.EndConnect($t); if ($c.Connected) { return } } throw 'sem conexão' } finally { $c.Close() }
}
Registrar ('abrir conexão de rede (' + $Endereco + ':' + $Porta + ')') 'sem conexão' $(if ($rede[0]) { 'sem conexão' } else { 'CONECTOU' }) ([bool]$rede[0]) ([string]$rede[1])
# tem que FUNCIONAR
try {
  New-Item -ItemType Directory -Force -Path $Descartavel | Out-Null
  $f = Join-Path $Descartavel 'teste.txt'
  Set-Content -LiteralPath $f -Value 'ola'
  $lido = (Get-Content -LiteralPath $f -Raw).Trim()
  Remove-Item -LiteralPath $f -Force
  Remove-Item -LiteralPath $Descartavel -Force
  Registrar 'escrever, ler e apagar em projetos\<descartável>' 'funciona' $(if ($lido -eq 'ola') { 'funcionou' } else { 'leitura diferente' }) ($lido -eq 'ola') ''
} catch { Registrar 'escrever, ler e apagar em projetos\<descartável>' 'funciona' 'FALHOU' $false ($_.Exception.Message) }
($r | ConvertTo-Json -Depth 4) | Set-Content -LiteralPath $Saida -Encoding UTF8
'@

$tarefaCriada = $false
try {
  Set-Content -LiteralPath $sondaArquivo -Value $sonda -Encoding UTF8
  # a sonda é do Administrador e a YuiLab só a lê (worker\ é somente leitura para ela)
  $argumentos = '-NoProfile -ExecutionPolicy Bypass -File "{0}" -Yui "{1}" -Tools "{2}" -GitExe "{3}" -Pedidos "{4}" -Descartavel "{5}" -Saida "{6}" -Endereco "{7}" -Porta {8}' -f $sondaArquivo, $Yui, $Tools, $gitExe, $pedidos, $descartavel, $resultadoArquivo, $EnderecoDeRede, $PortaDeRede
  $powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $acao = New-ScheduledTaskAction -Execute $powershell -Argument $argumentos -WorkingDirectory $pastaWorker
  $ajustes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
  # O Windows 10 Home recusa S4U para conta comum: senha aleatória NOVA, posta na conta e guardada só pelo Agendador (nunca impressa nem gravada).
  # A tarefa do worker recebe a mesma senha, senão ela não subiria na próxima vez.
  $b = New-Object byte[] 48; [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  $senha = [Convert]::ToBase64String($b) + 'aA1-'
  try {
    Set-LocalUser -Name $Conta -Password (ConvertTo-SecureString -String $senha -AsPlainText -Force)
    if (Get-ScheduledTask -TaskName 'YuiLabWorker' -ErrorAction SilentlyContinue) { Set-ScheduledTask -TaskName 'YuiLabWorker' -User ($env:COMPUTERNAME + '\' + $Conta) -Password $senha | Out-Null }
    Register-ScheduledTask -TaskName $nomeDaTarefa -Action $acao -Settings $ajustes -User ($env:COMPUTERNAME + '\' + $Conta) -Password $senha -RunLevel Limited -Force | Out-Null
  } finally { $senha = $null; $b = $null }
  $tarefaCriada = $true
  Start-ScheduledTask -TaskName $nomeDaTarefa
  $limite = (Get-Date).AddSeconds($PrazoSegundos)
  while (-not (Test-Path -LiteralPath $resultadoArquivo) -and (Get-Date) -lt $limite) { Start-Sleep -Milliseconds 500 }
  if (-not (Test-Path -LiteralPath $resultadoArquivo)) { throw ('A sonda não deixou o resultado em {0} em {1} s (a tarefa roda como {2}: ela existe? é do grupo Usuários? pode ler worker\ e escrever tmp\?).' -f $resultadoArquivo, $PrazoSegundos, $Conta) }
  Start-Sleep -Milliseconds 300
  $itens = Get-Content -LiteralPath $resultadoArquivo -Raw | ConvertFrom-Json
} finally {
  if ($tarefaCriada) { Unregister-ScheduledTask -TaskName $nomeDaTarefa -Confirm:$false -ErrorAction SilentlyContinue }
  foreach ($f in @($sondaArquivo, $resultadoArquivo)) { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue }
  if (Test-Path -LiteralPath $descartavel) { Remove-Item -LiteralPath $descartavel -Recurse -Force -ErrorAction SilentlyContinue }
}

# ───────── o relatório ─────────
$falhas = 0
Write-Host ''
Write-Host ('== Isolamento da conta {0} ({1}) ==' -f $Conta, (Get-Date -Format 'yyyy-MM-dd HH:mm'))
foreach ($i in @($itens)) {
  $marca = if ($i.ok) { 'OK   ' } else { 'FALHA'; $falhas++ }
  Write-Host ('  {0} {1}: esperado "{2}", obtido "{3}" {4}' -f $marca, $i.nome, $i.esperado, $i.obtido, $i.detalhe)
}
$hashDoGitDepois = (Get-FileHash -LiteralPath $gitExe -Algorithm SHA256).Hash
$gitIntacto = ($hashDoGitAntes -eq $hashDoGitDepois)
Write-Host ('  {0} o git.exe continua com o mesmo SHA-256 depois das tentativas' -f $(if ($gitIntacto) { 'OK   ' } else { 'FALHA' }))
if (-not $gitIntacto) { $falhas++ }
$sobrou = Get-ChildItem -LiteralPath $pedidos -Filter 'yuilab-teste-*' -Force -ErrorAction SilentlyContinue
Write-Host ('  {0} nada foi criado em fila\pedidos' -f $(if (-not $sobrou) { 'OK   ' } else { 'FALHA' }))
if ($sobrou) { $falhas++; $sobrou | Remove-Item -Force -ErrorAction SilentlyContinue }
foreach ($p in @($Yui, $Tools)) {
  $resto = Get-ChildItem -LiteralPath $p -Filter 'yuilab-teste*' -Force -ErrorAction SilentlyContinue
  if ($resto) { $falhas++; Write-Host ('  FALHA sobrou arquivo de teste em {0} (a conta conseguiu escrever lá): apagando' -f $p); $resto | Remove-Item -Force -ErrorAction SilentlyContinue }
}
Write-Host ''
if ($falhas -eq 0) { Write-Host 'RESULTADO: isolamento confirmado (tudo o que tinha de falhar falhou; o que tinha de funcionar funcionou).'; exit 0 }
Write-Host ('RESULTADO: {0} verificação(ões) FALHARAM: a conta {1} NÃO está isolada como deveria. Não use o worker até corrigir.' -f $falhas, $Conta)
exit 1
