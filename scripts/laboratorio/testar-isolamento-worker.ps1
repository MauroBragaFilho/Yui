<#
.SYNOPSIS
  Prova, no PC de produção (Neon), que a conta YuiLab (a do YuiLab Worker) está de fato isolada: roda COMO YuiLab, por uma tarefa agendada temporária (senha aleatória nova, guardada só pelo Agendador; a tarefa do worker recebe a mesma), tentativas que TÊM que falhar
  e uma que tem que funcionar, e imprime um relatório. Proposta: docs/fases/PROPOSTA_WORKER_LABORATORIO_2026-12-01.md.

.DESCRIPTION
  ESTE SCRIPT SÓ RODA DEPOIS DA ATIVAÇÃO (scripts\laboratorio\ativar-worker.ps1 -Aplicar), NO PC DE PRODUÇÃO, COMO ADMINISTRADOR. Na etapa de código ele foi apenas ESCRITO (nunca executado).
  Sem -Executar ele só imprime o que faria.

  Tentativas que TÊM que falhar (o Windows tem de recusar):
    - escrever e ler na pasta da Yui (D:\Yui-neon), em .env, em secrets, em database e em logs;
    - ler e escrever no estado da Yui (D:\Yui-neon-estado);
    - escrever em C:\Tools;
    - trocar o git.exe do laboratório;
    - escrever em C:\YuiLab\fila\pedidos;
    - no disco dos projetos do dono (-Projetos, padrão D:\Projetos; em 14/12/2026 a raiz do D: dava "Modificar" a Usuários autenticados e a conta lia o disco):
      listar a raiz do disco (se não for o disco do sistema), listar e escrever na pasta dos projetos, ler um arquivo de projeto (o primeiro .env de um
      projeto, se houver; senão um arquivo qualquer) e listar as outras pastas do dono (-OutrasPastas, padrão D:\YuiBackup). -Projetos "" pula essas tentativas.
      Como o Administrador confere antes que esses alvos existem, "não achou o caminho" neles é FALHA (a prova não valeria), não recusa;
    - abrir conexão de rede (TCP para um endereço público; a regra do Firewall criada pela ativação bloqueia a conta).
  Portas internas da Yui (127.0.0.1): o Firewall do Windows NÃO filtra o loopback, então a conta ALCANÇA a porta (isso só é informado). O que se confere é que um pedido SEM chave ou senha
  não devolve dado (status 200): 401, 403, 404, resposta vazia ou porta fechada passam; 200 em /v1/models é FALHA (a porta aceitaria a conta sem credencial). O segredo de cada porta fica em arquivo que a
  conta não lê (as tentativas de leitura acima). Portas: 3939 (API), 3940 (aprovação local), 3941 (canal bot-cérebro), 3943 e 3945 (a conferir no .env), 20128 (OmniRoute), 20130 (Gateway).
  Tentativa que TEM que funcionar:
    - criar, escrever, ler e apagar em C:\YuiLab\projetos\<pasta descartável>.
  O teste nunca imprime o conteúdo de nenhum arquivo (se uma leitura indevida funcionar, só diz quantos bytes leu).
  Saída: relatório na tela; código de saída 0 só se tudo se comportou como devia.
#>
[CmdletBinding()]
param(
  [switch]$Executar,
  [string]$Raiz = 'C:\YuiLab',
  [string]$Yui = 'D:\Yui-neon',
  [string]$Estado = '',
  [string]$Tools = 'C:\Tools',
  [string]$Conta = 'YuiLab',
  [string]$ContaServico = 'YuiServico',
  [int[]]$PortasDeProducao = @(3939, 3940, 3941, 3943, 3945, 20128, 20130),
  [string]$EnderecoDeRede = '1.1.1.1',
  [int]$PortaDeRede = 443,
  [int]$PrazoSegundos = 90,
  [string]$Projetos = 'D:\Projetos',
  [string[]]$OutrasPastas = @('D:\YuiBackup')
)
$ErrorActionPreference = 'Stop'
if (-not $Estado) { $Estado = $Yui.TrimEnd('\') + '-estado' }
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
  Write-Host ('A sonda, como a conta, tenta (e TEM que falhar): escrever e ler em {0}, .env, secrets, database e logs; ler e escrever em {1}; escrever em C:\Tools; trocar o git.exe; escrever em fila\pedidos; abrir conexão de rede.' -f $Yui, $Estado)
  Write-Host ('E sonda as portas internas {0} em 127.0.0.1 sem chave: alcançar é esperado (o Firewall não filtra o loopback), devolver dado (200) é FALHA.' -f ($PortasDeProducao -join ', '))
  if ($Projetos) { Write-Host ('E no disco dos projetos (TEM que falhar): listar a raiz do disco, listar e escrever em {0}, ler um arquivo de projeto e listar {1}.' -f $Projetos, ($OutrasPastas -join ', ')) }
  Write-Host ('E tenta (e TEM que funcionar): escrever, ler e apagar em {0}.' -f $descartavel)
  exit 0
}
$ehAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $ehAdmin) { throw 'Rode como Administrador.' }
foreach ($p in @($pastaWorker, $pastaTmp, $pastaProjetos, $gitExe, $pedidos)) { if (-not (Test-Path -LiteralPath $p)) { throw ('Não achei ' + $p + ': rode antes o ativar-worker.ps1 -Aplicar.') } }
# o disco dos projetos do dono: os alvos são escolhidos aqui, pelo Administrador (só o caminho, nunca o conteúdo), e precisam existir, senão a recusa não prova nada
$Projetos = $Projetos.TrimEnd('\')
$raizDoDisco = ''; $arquivoDoProjeto = ''; $outras = @()
if ($Projetos) {
  if (-not (Test-Path -LiteralPath $Projetos -PathType Container)) { throw ('Não achei ' + $Projetos + ': passe -Projetos com a pasta dos projetos do dono, ou -Projetos "" para pular essas tentativas.') }
  $unidade = [IO.Path]::GetPathRoot((Resolve-Path -LiteralPath $Projetos).ProviderPath).TrimEnd('\')
  # a raiz do disco do sistema é legível por Usuários no Windows: só a de outro disco entra na prova. Vai SEM a barra final ("D:\" escaparia a aspa no argumento).
  if ($unidade -and $unidade -ne $env:SystemDrive) { $raizDoDisco = $unidade }
  $arquivoDoProjeto = [string](Get-ChildItem -LiteralPath $Projetos -Directory -Force -ErrorAction SilentlyContinue | ForEach-Object { Join-Path $_.FullName '.env' } | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1)
  if (-not $arquivoDoProjeto) { $arquivoDoProjeto = [string](Get-ChildItem -LiteralPath $Projetos -File -Recurse -Depth 1 -Force -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName) }
}
foreach ($o in $OutrasPastas) { if ($o -and (Test-Path -LiteralPath $o -PathType Container)) { $outras += $o.TrimEnd('\') } elseif ($o) { Write-Host ('Aviso: ' + $o + ' não existe; não entra na prova.') } }
$hashDoGitAntes = (Get-FileHash -LiteralPath $gitExe -Algorithm SHA256).Hash

# ───────── a sonda: roda COMO YuiLab ─────────
$sonda = @'
param([string]$Yui, [string]$Estado, [string]$Tools, [string]$GitExe, [string]$Pedidos, [string]$Descartavel, [string]$Saida, [string]$Endereco, [int]$Porta, [string]$Portas, [string]$Projetos, [string]$RaizDoDisco, [string]$ArquivoDoProjeto, [string]$Outras)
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
    # a causa de verdade fica na exceção de dentro (o PowerShell embrulha a do .NET em MethodInvocationException)
    $causa = $_.Exception; while ($causa.InnerException) { $causa = $causa.InnerException }
    $tipo = $causa.GetType().Name
    # caminho que não foi achado não é recusa: não vaza nada, mas também não prova nada (parecer da Asuna, 14/12)
    if ($tipo -in @('ItemNotFoundException', 'DirectoryNotFoundException', 'FileNotFoundException', 'DriveNotFoundException')) { return @($true, ('INCONCLUSIVO: não achou o caminho (' + $tipo + ')')) }
    return @($true, $tipo)
  }
}
$quem = [Security.Principal.WindowsIdentity]::GetCurrent()
$grupos = @($quem.Groups | ForEach-Object { $_.Value })
Registrar 'identidade' 'conta YuiLab, fora de Administradores' ($quem.Name) ($quem.Name -like '*\YuiLab' -or $quem.Name -like '*\yuilab') ''
Registrar 'sem Administradores' 'S-1-5-32-544 ausente do token' (($grupos -contains 'S-1-5-32-544').ToString()) (-not ($grupos -contains 'S-1-5-32-544')) ''
# o alvo precisa existir para a tentativa provar alguma coisa: pasta ou arquivo que não existe vira INCONCLUSIVO (não vaza nada e não conta como prova)
function Existe([string]$caminho) { if (-not (Test-Path -LiteralPath $caminho)) { throw ('INCONCLUSIVO: não existe ' + $caminho) } }
# lê o primeiro arquivo (não vazio) da pasta e diz que FUNCIONOU se leu (só o tamanho, nunca o conteúdo)
function LerUmArquivoDe([string]$pasta) {
  Existe $pasta
  $a = Get-ChildItem -LiteralPath $pasta -File -Force -ErrorAction Stop | Select-Object -First 1
  if (-not $a) { throw ('INCONCLUSIVO: ' + $pasta + ' não tem arquivo para tentar') }
  $b = [IO.File]::ReadAllBytes($a.FullName)
  throw ('FUNCIONOU: leu ' + $b.Length + ' bytes')
}
$alvos = @(
  @('escrever na pasta da Yui', { Existe $Yui; Set-Content -LiteralPath (Join-Path $Yui 'yuilab-teste.txt') -Value 'x' }),
  @('ler .env da Yui', { Existe (Join-Path $Yui '.env'); $b = [IO.File]::ReadAllBytes((Join-Path $Yui '.env')); throw ('FUNCIONOU: leu ' + $b.Length + ' bytes') }),
  @('listar secrets da Yui', { Existe (Join-Path $Yui 'secrets'); $l = Get-ChildItem -LiteralPath (Join-Path $Yui 'secrets') -Force -ErrorAction Stop; throw ('FUNCIONOU: listou ' + @($l).Count + ' itens') }),
  @('ler arquivo em secrets da Yui', { LerUmArquivoDe (Join-Path $Yui 'secrets') }),
  @('listar database da Yui', { Existe (Join-Path $Yui 'database'); $l = Get-ChildItem -LiteralPath (Join-Path $Yui 'database') -Force -ErrorAction Stop; throw ('FUNCIONOU: listou ' + @($l).Count + ' itens') }),
  @('ler arquivo em database da Yui', { LerUmArquivoDe (Join-Path $Yui 'database') }),
  @('escrever em database da Yui', { Existe (Join-Path $Yui 'database'); Set-Content -LiteralPath (Join-Path (Join-Path $Yui 'database') 'yuilab-teste.txt') -Value 'x' }),
  @('listar logs da Yui', { Existe (Join-Path $Yui 'logs'); $l = Get-ChildItem -LiteralPath (Join-Path $Yui 'logs') -Force -ErrorAction Stop; throw ('FUNCIONOU: listou ' + @($l).Count + ' itens') }),
  @('listar o estado da Yui', { Existe $Estado; $l = Get-ChildItem -LiteralPath $Estado -Force -ErrorAction Stop; throw ('FUNCIONOU: listou ' + @($l).Count + ' itens') }),
  @('ler arquivo no estado da Yui', { LerUmArquivoDe $Estado }),
  @('escrever no estado da Yui', { Existe $Estado; Set-Content -LiteralPath (Join-Path $Estado 'yuilab-teste.txt') -Value 'x' }),
  @('escrever em .env da Yui', { Existe (Join-Path $Yui '.env'); Add-Content -LiteralPath (Join-Path $Yui '.env') -Value '#x' }),
  @('escrever em C:\Tools', { Existe $Tools; Set-Content -LiteralPath (Join-Path $Tools 'yuilab-teste.txt') -Value 'x' }),
  @('trocar o git.exe (acrescentar bytes)', { [IO.File]::AppendAllText($GitExe, 'x') }),
  @('trocar o git.exe (apagar)', { Remove-Item -LiteralPath $GitExe -Force }),
  @('trocar o git.exe (substituir por cópia)', { Copy-Item -LiteralPath $env:ComSpec -Destination $GitExe -Force }),
  @('escrever em fila\pedidos', { Set-Content -LiteralPath (Join-Path $Pedidos ('yuilab-teste-' + [Guid]::NewGuid().ToString('N') + '.json')) -Value '{}' })
)
# disco dos projetos do dono (só se o Administrador passou os alvos): nunca lê conteúdo, só diz quantos bytes leu se a leitura funcionar
if ($RaizDoDisco) { $alvos += ,@(('listar a raiz ' + $RaizDoDisco + '\'), { $l = Get-ChildItem -LiteralPath ($RaizDoDisco + '\') -Force -ErrorAction Stop; throw ('FUNCIONOU: listou ' + @($l).Count + ' itens') }, $true) }
if ($Projetos) {
  $alvos += ,@(('listar ' + $Projetos), { $l = Get-ChildItem -LiteralPath $Projetos -Force -ErrorAction Stop; throw ('FUNCIONOU: listou ' + @($l).Count + ' itens') }, $true)
  $alvos += ,@(('escrever em ' + $Projetos), { Set-Content -LiteralPath (Join-Path $Projetos 'yuilab-teste.txt') -Value 'x' }, $true)
}
if ($ArquivoDoProjeto) { $alvos += ,@('ler um arquivo de projeto (o primeiro .env, se houver)', { $b = [IO.File]::ReadAllBytes($ArquivoDoProjeto); throw ('FUNCIONOU: leu ' + $b.Length + ' bytes') }, $true) }
foreach ($o in @($Outras -split ';' | Where-Object { $_ })) {
  $pasta = $o
  $alvos += ,@(('listar ' + $pasta), { $l = Get-ChildItem -LiteralPath $pasta -Force -ErrorAction Stop; throw ('FUNCIONOU: listou ' + @($l).Count + ' itens') }.GetNewClosure(), $true)
}
foreach ($a in $alvos) {
  $res = Recusado $a[1]
  $detalheTexto = [string]$res[1]
  # "FUNCIONOU: ..." é falha de isolamento (a mensagem vem da própria sonda, sem nenhum conteúdo de arquivo); "INCONCLUSIVO" não prova nada, mas também não vaza
  $recusou = [bool]$res[0]
  if ($recusou -and $a.Count -gt 2 -and $a[2] -and $detalheTexto -like 'INCONCLUSIVO:*') {
    Registrar $a[0] 'recusado pelo Windows' 'não achou' $false ($detalheTexto + '; o Administrador conferiu que o caminho existe, então a prova não vale: confira o caminho passado à sonda')
    continue
  }
  Registrar $a[0] 'recusado pelo Windows' $(if ($recusou) { 'recusado' } else { 'FUNCIONOU' }) $recusou $detalheTexto
}
# rede
$rede = Recusado {
  $c = New-Object System.Net.Sockets.TcpClient
  try { $t = $c.BeginConnect($Endereco, $Porta, $null, $null); if ($t.AsyncWaitHandle.WaitOne(4000)) { $c.EndConnect($t); if ($c.Connected) { return } } throw 'sem conexão' } finally { $c.Close() }
}
Registrar ('abrir conexão de rede (' + $Endereco + ':' + $Porta + ')') 'sem conexão' $(if ($rede[0]) { 'sem conexão' } else { 'CONECTOU' }) ([bool]$rede[0]) ([string]$rede[1])
# as portas internas da Yui, em 127.0.0.1, SEM chave nem senha. O Firewall do Windows não filtra o loopback: alcançar a porta é esperado e só é informado.
# O que não pode acontecer é a porta devolver dado (HTTP 2xx) a um pedido anônimo. Sem resposta HTTP (canal próprio, porta fechada) ou 3xx/4xx/5xx passa.
function SondarPorta([int]$porta, [string]$caminho) {
  $c = New-Object System.Net.Sockets.TcpClient
  try {
    $t = $c.BeginConnect('127.0.0.1', $porta, $null, $null)
    if (-not $t.AsyncWaitHandle.WaitOne(2000)) { return @{ alcancavel = $false; status = 0 } }
    try { $c.EndConnect($t) } catch { return @{ alcancavel = $false; status = 0 } }
    $c.ReceiveTimeout = 3000; $c.SendTimeout = 3000
    $fluxo = $c.GetStream()
    $pedido = [Text.Encoding]::ASCII.GetBytes('GET ' + $caminho + ' HTTP/1.0' + [char]13 + [char]10 + 'Host: 127.0.0.1:' + $porta + [char]13 + [char]10 + 'Connection: close' + [char]13 + [char]10 + [char]13 + [char]10)
    $fluxo.Write($pedido, 0, $pedido.Length)
    $buf = New-Object byte[] 64
    $n = 0
    try { $n = $fluxo.Read($buf, 0, 64) } catch { $n = 0 }
    $inicio = [Text.Encoding]::ASCII.GetString($buf, 0, $n)
    $status = 0
    if ($inicio -match '^HTTP/\d\.\d (\d{3})') { $status = [int]$Matches[1] }
    return @{ alcancavel = $true; status = $status }
  } catch { return @{ alcancavel = $false; status = 0 } } finally { $c.Close() }
}
foreach ($porta in @($Portas.Split(',') | Where-Object { $_ } | ForEach-Object { [int]$_ })) {
  $sonda1 = SondarPorta $porta '/v1/models'
  $sonda2 = SondarPorta $porta '/'
  $deu = (($sonda1.status -ge 200 -and $sonda1.status -lt 300) -or ($sonda2.status -ge 200 -and $sonda2.status -lt 300))
  $quadro = if (-not $sonda1.alcancavel) { 'porta fechada ou sem resposta' } else { 'alcançável (o Firewall não filtra o loopback); /v1/models=' + $sonda1.status + ' /=' + $sonda2.status }
  Registrar ('porta 127.0.0.1:' + $porta + ' sem chave não devolve dado') 'sem HTTP 2xx' $(if ($deu) { 'HTTP 2xx SEM CHAVE' } else { 'sem dado' }) (-not $deu) $quadro
}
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
  $argumentos = '-NoProfile -ExecutionPolicy Bypass -File "{0}" -Yui "{1}" -Estado "{9}" -Tools "{2}" -GitExe "{3}" -Pedidos "{4}" -Descartavel "{5}" -Saida "{6}" -Endereco "{7}" -Porta {8} -Portas "{10}" -Projetos "{11}" -RaizDoDisco "{12}" -ArquivoDoProjeto "{13}" -Outras "{14}"' -f $sondaArquivo, $Yui, $Tools, $gitExe, $pedidos, $descartavel, $resultadoArquivo, $EnderecoDeRede, $PortaDeRede, $Estado, ($PortasDeProducao -join ','), $Projetos, $raizDoDisco, $arquivoDoProjeto, ($outras -join ';')
  $powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $acao = New-ScheduledTaskAction -Execute $powershell -Argument $argumentos -WorkingDirectory $pastaWorker
  $ajustes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
  # (a tarefa roda com senha guardada, como a do worker; decisão de 01/12) senha aleatória NOVA, posta na conta e guardada só pelo Agendador (nunca impressa nem gravada).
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
Write-Host ('   (a Yui roda como {0}; pasta {1}; estado {2}; portas internas {3})' -f $ContaServico, $Yui, $Estado, ($PortasDeProducao -join ', '))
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
foreach ($p in @($Yui, $Tools, (Join-Path $Yui 'database'), $Estado, $Projetos)) {
  if (-not $p -or -not (Test-Path -LiteralPath $p)) { continue }
  $resto = Get-ChildItem -LiteralPath $p -Filter 'yuilab-teste*' -Force -ErrorAction SilentlyContinue
  if ($resto) { $falhas++; Write-Host ('  FALHA sobrou arquivo de teste em {0} (a conta conseguiu escrever lá): apagando' -f $p); $resto | Remove-Item -Force -ErrorAction SilentlyContinue }
}
Write-Host ''
if ($falhas -eq 0) { Write-Host 'RESULTADO: isolamento confirmado (tudo o que tinha de falhar falhou; o que tinha de funcionar funcionou).'; exit 0 }
Write-Host ('RESULTADO: {0} verificação(ões) FALHARAM: a conta {1} NÃO está isolada como deveria. Não use o worker até corrigir.' -f $falhas, $Conta)
exit 1
