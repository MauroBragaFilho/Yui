<#
.SYNOPSIS
  Prepara o YuiLab Worker (laboratório da Yui) no PC de produção (Neon: Yui em D:\Yui-neon, rodando como a conta YuiServico, Windows 11 Pro): conta sem privilégio, pastas com ACL, git portátil com
  manifesto de hashes, segredo da fila, config.json, tarefa agendada (prioridade baixa) e as chaves do .env. Proposta: docs/fases/PROPOSTA_WORKER_LABORATORIO_2026-12-01.md.

.DESCRIPTION
  ESTE SCRIPT SÓ MUDA ALGUMA COISA COM -Aplicar, COM O OK DO BRAGA, COMO ADMINISTRADOR. Sem -Aplicar ele roda em SIMULAÇÃO: só lê (não precisa de administrador), imprime cada mudança que faria
  e não cria, não muda e não escreve nada.

  Modos:
    -Simular  (padrão)  só imprime o que faria; não cria, não muda, não escreve nada.
    -Aplicar            faz de verdade.

  Recusa rodar (nos dois modos, antes de qualquer passo) se a pasta da Yui, a do estado, C:\Tools, C:\OmniRoute ou C:\BDS-Server ainda derem ESCRITA a
  "Usuários autenticados" (S-1-5-11) ou "Usuários" (S-1-5-32-545): essa correção vem antes, com o Braga (a conta YuiLab é do grupo Usuários). Em disco que não é o do Windows (D:), as pastas
  novas herdam "Usuários autenticados: Modificar" da raiz do disco: é por isso que a trava existe.

  O que o -Aplicar faz, em ordem:
    1. conta local YuiLab (usuário padrão, fora de Administradores, senha aleatória descartada; o passo 7 põe outra, guardada só pelo Agendador);
    2. pastas em C:\YuiLab com as ACLs da tabela (DACL protegida em todas). Quem escreve os pedidos na fila é a conta de SERVIÇO da Yui (-ContaServico, YuiServico), não o SISTEMA;
    3. PRODUÇÃO FECHADA PARA A YuiLab: ACE de NEGAR leitura (RX, herdada) para a conta em <Yui>\.env (e .env.*), <Yui>\secrets, <Yui>\database, <Yui>\logs e na pasta do estado;
    4. o código do worker (os 10 arquivos do fechamento dos imports) copiado de <Yui> para C:\YuiLab\worker\app (somente leitura para a YuiLab: ela não consegue trocá-lo) e o git portátil
       (git.exe + 4 DLLs) copiado para C:\YuiLab\ferramentas\git\mingw64\bin, com o manifesto de SHA-256;
    5. o segredo da fila (32 bytes aleatórios em C:\YuiLab\worker\canal) e o config.json (com o prazo rígido e a prioridade do worker);
    6. regras do Firewall do Windows que bloqueiam a conta YuiLab (entrada e saída): o worker não precisa de rede. ATENÇÃO: o Firewall NÃO filtra o loopback (127.0.0.1); as portas internas da Yui
       (3939, 3940, 3941, 3943, 3945, 20128, 20130) se protegem por senha/segredo em arquivo que a YuiLab não consegue ler (passo 3). O testar-isolamento-worker.ps1 confere isso;
    7. a tarefa YuiLabWorker (senha aleatória guardada pelo Agendador; só "logon como lote"; nível Limitado, PRIORIDADE BAIXA, reinício automático, começa com o Windows);
    8. as chaves YUI_LAB=ativo, YUI_LAB_MODO=worker, YUI_LAB_RAIZ e YUI_LAB_WORKER_CONFIG no .env da Yui (com cópia de segurança do .env, que também fica negada à YuiLab).
  Depois: reiniciar a Yui (a tarefa YuiServico) para ler o .env e rodar scripts\laboratorio\testar-isolamento-worker.ps1 -Executar.
  Para atualizar o código do worker depois de um deploy (os arquivos copiados), rode de novo com -Aplicar (idempotente: não recria a conta nem troca o segredo).

.PARAMETER Yui
  A pasta da Yui em produção (padrão D:\Yui-neon). De lá saem o código do worker e o .env.
.PARAMETER Estado
  A pasta do estado da Yui (padrão: <Yui>-estado, D:\Yui-neon-estado). Fica negada à YuiLab.
.PARAMETER ContaServico
  A conta Windows que roda a Yui (a tarefa agendada; padrão YuiServico). É ela que escreve os pedidos na fila e lê as respostas.
.PARAMETER GitFonte
  De onde vem o git portátil. Vazio: usa C:\YuiLab\ferramentas\git\mingw64\bin se já existir, senão o Git for Windows instalado (C:\Program Files\Git\mingw64\bin ou o do PATH).
  Os SHA-256 do git.exe e das DLLs são fixados no script: se o git do PC for de outra versão o -Aplicar recusa (e a simulação mostra o hash achado).
.PARAMETER PortasDeProducao
  As portas internas da Yui (127.0.0.1) que a YuiLab não pode usar (padrão 3939, 3940, 3941, 3943, 3945, 20128, 20130). Só alimenta o aviso e o teste de isolamento: o Firewall não filtra o loopback.
.PARAMETER RenovarSegredo
  Gera um segredo novo para a fila (o padrão é manter o que já existe).
#>
[CmdletBinding()]
param(
  [switch]$Aplicar,
  [switch]$Simular,
  [string]$Raiz = 'C:\YuiLab',
  [string]$Yui = 'D:\Yui-neon',
  [string]$Estado = '',
  [string]$ContaServico = 'YuiServico',
  [string]$GitFonte = '',
  [string]$NodeExe = '',
  [string]$Conta = 'YuiLab',
  [int[]]$PortasDeProducao = @(3939, 3940, 3941, 3943, 3945, 20128, 20130),
  [switch]$RenovarSegredo
)
$ErrorActionPreference = 'Stop'
if ($Aplicar -and $Simular) { throw 'Use -Simular OU -Aplicar, não os dois.' }
$modoAplicar = [bool]$Aplicar
if (-not $Estado) { $Estado = $Yui.TrimEnd('\') + '-estado' }

$SID_SISTEMA = 'S-1-5-18'
$SID_ADMIN = 'S-1-5-32-544'
$SID_USUARIOS = 'S-1-5-32-545'
$SID_AUTENTICADOS = 'S-1-5-11'
$ARQUIVOS_DO_GIT = @('git.exe', 'libiconv-2.dll', 'libintl-8.dll', 'libpcre2-8-0.dll', 'zlib1.dll')
# o git mínimo conferido em 01/12/2026 (Git for Windows 2.55.0.windows.3 do PC do Braga; git.exe assinado por Johannes Schindelin; as DLLs não têm
# assinatura, o normal nele, e são idênticas às instaladas). No notebook ele já estava guardado em C:\YuiLab\ferramentas\git; no Neon vem do Git for Windows instalado (GitFonte).
$GIT_ESPERADO = @{
  'git.exe'          = '1a0043555d254618f2d56c936c3d9a1fbfb878bc878416a133c346bc7835eda9'
  'libiconv-2.dll'   = '7a282a854e01be726c6cccfe46f548c716aa45b3014818468253aaa4efbcd067'
  'libintl-8.dll'    = '0537c3dd2378218508ebe3cc416d72a99ee2d24ae1c5525e23458f32544ef861'
  'libpcre2-8-0.dll' = 'c135a87ed0f11eae8ffc4cb469671ff0b3f5d71fab5fb024e9b1e7241ca25b52'
  'zlib1.dll'        = '93e9243a44c29200eeacaf9658efe2558581770e4b11ca4b500e18e424a6e3b5'
}
$ARQUIVOS_DO_WORKER = @(
  'src\laboratorio-worker.js',
  'src\core\laboratorio\acl.js', 'src\core\laboratorio\caminhoSeguro.js', 'src\core\laboratorio\copiaNaHora.js', 'src\core\laboratorio\detectorCopia.js', 'src\core\laboratorio\exclusoes.js', 'src\core\laboratorio\fila.js', 'src\core\laboratorio\gitTravado.js',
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
$totalDePassos = 9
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
foreach ($p in @($Yui, $Estado, 'C:\Tools', 'C:\OmniRoute', 'C:\BDS-Server')) { $indevidas += Get-EscritaIndevida $p }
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
Escrever ('Raiz: {0} | Yui: {1} | estado: {2} | node: {3} | conta: {4} | conta de serviço da Yui: {5}' -f $Raiz, $Yui, $Estado, $NodeExe, $Conta, $ContaServico)
if ($NodeExe -like 'C:\Users\*') { Escrever ('AVISO: o node.exe está dentro de C:\Users ({0}); a conta {1} não consegue executá-lo. Use o node instalado para todos (C:\Program Files\nodejs) ou passe -NodeExe.' -f $NodeExe, $Conta) }
if ($PortasDeProducao.Count -gt 0) { Escrever ('Portas internas da Yui (127.0.0.1), fora do alcance do Firewall: {0}. A proteção delas é a senha/segredo em arquivo (passo 3 nega a leitura à {1}).' -f ($PortasDeProducao -join ', '), $Conta) }

function Set-Acl-Icacls([string]$pasta, [string[]]$regras) {
  # DACL protegida (sem herança) e só as regras da tabela; cada regra é "*SID:(OI)(CI)F"
  & $icacls $pasta '/inheritance:r' | Out-Null
  if ($LASTEXITCODE -ne 0) { throw ('icacls /inheritance:r falhou em ' + $pasta) }
  foreach ($r in $regras) {
    & $icacls $pasta '/grant:r' $r | Out-Null
    if ($LASTEXITCODE -ne 0) { throw ('icacls /grant:r {0} falhou em {1}' -f $r, $pasta) }
  }
}
function Get-SidDaConta([string]$nome = $Conta) {
  try { return (New-Object System.Security.Principal.NTAccount($env:COMPUTERNAME, $nome)).Translate([System.Security.Principal.SecurityIdentifier]).Value } catch { return $null }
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
    Detalhe 'conta criada; a senha foi descartada (o passo 7 põe outra, guardada só pelo Agendador)'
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
# a conta que roda a Yui (tarefa YuiServico): é ela, e não o SISTEMA, quem escreve os pedidos da fila e lê as respostas. Vai para o config.json como sids.sistema (o "dono dos pedidos" da política da fila).
$sidServico = Get-SidDaConta $ContaServico
if (-not $sidServico) {
  if ($modoAplicar) { throw ('Não achei a conta {0} (a que roda a Yui). Ajuste -ContaServico.' -f $ContaServico) }
  $sidServico = '<SID da ' + $ContaServico + '>'
  Escrever ('AVISO: a conta {0} não existe neste PC; a simulação usa um SID de mentira. O -Aplicar recusaria.' -f $ContaServico)
}
$tabela = @(
  @{ Pasta = $Raiz;             Regras = @(('*{0}:(OI)(CI)F' -f $SID_SISTEMA), ('*{0}:(OI)(CI)F' -f $SID_ADMIN), ('*{0}:RX' -f $sidWorker), ('*{0}:RX' -f $sidServico)) },
  @{ Pasta = $pastaProjetos;    Regras = @(('*{0}:(OI)(CI)F' -f $SID_SISTEMA), ('*{0}:(OI)(CI)F' -f $SID_ADMIN), ('*{0}:(OI)(CI)M' -f $sidWorker)) },
  @{ Pasta = $pastaFerramentas; Regras = @(('*{0}:(OI)(CI)F' -f $SID_SISTEMA), ('*{0}:(OI)(CI)F' -f $SID_ADMIN), ('*{0}:(OI)(CI)RX' -f $sidWorker)) },
  # worker: a conta de serviço da Yui lê o config.json e o segredo (o cliente da fila); a YuiLab lê e executa o código
  @{ Pasta = $pastaWorker;      Regras = @(('*{0}:(OI)(CI)F' -f $SID_SISTEMA), ('*{0}:(OI)(CI)F' -f $SID_ADMIN), ('*{0}:(OI)(CI)RX' -f $sidWorker), ('*{0}:(OI)(CI)RX' -f $sidServico)) },
  @{ Pasta = $pastaFila;        Regras = @(('*{0}:(OI)(CI)F' -f $SID_SISTEMA), ('*{0}:(OI)(CI)F' -f $SID_ADMIN), ('*{0}:RX' -f $sidWorker), ('*{0}:RX' -f $sidServico)) },
  # pedidos: só a conta de serviço da Yui (YuiBot e cérebro) e Administradores escrevem; a YuiLab só lê. O SISTEMA fica de fora: a política da fila (acl.js) recusa qualquer outro SID com escrita
  @{ Pasta = $pastaPedidos;     Regras = @(('*{0}:(OI)(CI)F' -f $sidServico), ('*{0}:(OI)(CI)F' -f $SID_ADMIN), ('*{0}:(OI)(CI)RX' -f $sidWorker)) },
  # respostas: só a YuiLab e Administradores escrevem; a conta de serviço da Yui só lê
  @{ Pasta = $pastaRespostas;   Regras = @(('*{0}:(OI)(CI)M' -f $sidWorker), ('*{0}:(OI)(CI)F' -f $SID_ADMIN), ('*{0}:(OI)(CI)RX' -f $sidServico)) },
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

# ───────── 3. a produção fechada para a YuiLab ─────────
# O worker não precisa de NADA da Yui em produção. Mesmo que "Usuários" ou "Usuários autenticados" deem leitura na pasta, a ACE de NEGAR (RX) para o SID da YuiLab vale mais que qualquer permissão.
# Pastas: herdam para os filhos ((OI)(CI)); arquivos (.env e cópias .env.*): só neles. O que não existe é pulado.
$pastasNegadas = @((Join-Path $Yui 'secrets'), (Join-Path $Yui 'database'), (Join-Path $Yui 'logs'), $Estado)
function Get-ArquivosDeEnvDaYui { if (Test-Path -LiteralPath $Yui) { return @(Get-ChildItem -LiteralPath $Yui -Force -File -Filter '.env*' -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName }) } else { return @() } }
function Negar-LeituraDaConta([string]$caminho, [bool]$ehPasta) {
  # tira a negação antiga (idempotente) e põe a nova
  & $icacls $caminho '/remove:d' ('*' + $sidWorker) | Out-Null
  $regra = if ($ehPasta) { '*{0}:(OI)(CI)(RX)' -f $sidWorker } else { '*{0}:(RX)' -f $sidWorker }
  & $icacls $caminho '/deny' $regra | Out-Null
  if ($LASTEXITCODE -ne 0) { throw ('icacls /deny {0} falhou em {1}' -f $regra, $caminho) }
}
Passo ('Produção fechada: nega a leitura da conta {0} em .env, secrets, database, logs e no estado da Yui' -f $Conta) {
  foreach ($pasta in $pastasNegadas) {
    if (Test-Path -LiteralPath $pasta) { Negar-LeituraDaConta $pasta $true; Detalhe ('negado (pasta, herdado): ' + $pasta) } else { Detalhe ('não existe, pulado: ' + $pasta) }
  }
  foreach ($arq in (Get-ArquivosDeEnvDaYui)) { Negar-LeituraDaConta $arq $false; Detalhe ('negado (arquivo): ' + $arq) }
}
if (-not $modoAplicar) {
  foreach ($pasta in $pastasNegadas) {
    Detalhe ('faria: icacls "{0}" /remove:d *{1} ; icacls "{0}" /deny *{1}:(OI)(CI)(RX)   [{2}]' -f $pasta, $sidWorker, $(if (Test-Path -LiteralPath $pasta) { 'existe' } else { 'não existe: seria pulado' }))
  }
  $envs = Get-ArquivosDeEnvDaYui
  if ($envs.Count -eq 0) { Detalhe ('faria: icacls "{0}" /deny *{1}:(RX)   [o arquivo .env não foi achado: seria pulado]' -f (Join-Path $Yui '.env'), $sidWorker) }
  foreach ($arq in $envs) { Detalhe ('faria: icacls "{0}" /deny *{1}:(RX)   [arquivo]' -f $arq, $sidWorker) }
  Detalhe ('as portas internas ({0}) NÃO são filtradas pelo Firewall (loopback): a defesa é a senha/segredo em arquivo, que a negação acima esconde da conta' -f ($PortasDeProducao -join ', '))
}

# ───────── 4. o código do worker e o git portátil ─────────
$manifesto = [ordered]@{}
# o git portátil: o já guardado em C:\YuiLab, senão o Git for Windows instalado (o Neon não tem o git guardado)
function Resolve-GitFonte {
  if ($GitFonte) { return $GitFonte }
  $candidatos = @((Join-Path $pastaGit 'mingw64\bin'), 'C:\Program Files\Git\mingw64\bin')
  $g = Get-Command git.exe -ErrorAction SilentlyContinue
  if ($g) { $candidatos += (Join-Path (Split-Path -Parent (Split-Path -Parent $g.Source)) 'mingw64\bin') }
  foreach ($c in $candidatos) { if (Test-Path -LiteralPath (Join-Path $c 'git.exe')) { return $c } }
  return $candidatos[0]
}
$GitFonte = Resolve-GitFonte
Escrever ('git portátil vem de: ' + $GitFonte)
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
Passo 'Segredo da fila (32 bytes aleatórios em worker\canal) e config.json (prazo rígido e prioridade)' {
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
    # "sistema" é o dono dos PEDIDOS da fila (quem escreve): no Neon é a conta de serviço da Yui (YuiServico), não o SISTEMA
    sids = [ordered]@{ sistema = $sidServico; administradores = $SID_ADMIN; worker = $sidWorker }
    intervaloMs = 250
    # o limite rígido de cada pedido (o YuiBot espera 60 s) e a prioridade do processo: uma tarefa pesada do laboratório não pode travar a DM nem a voz
    prazoDaOperacaoMs = 50000
    prioridade = 'abaixo-do-normal'
  }
  [IO.File]::WriteAllText($arquivoConfig, ($config | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding($false)))
  Detalhe ('config.json gravado em ' + $arquivoConfig)
  Set-Acl-Icacls $pastaWorker @(('*{0}:(OI)(CI)F' -f $SID_SISTEMA), ('*{0}:(OI)(CI)F' -f $SID_ADMIN), ('*{0}:(OI)(CI)RX' -f $sidWorker))
}
if (-not $modoAplicar) { Detalhe ('faria: segredo em {0} (se ainda não existir) e config.json em {1} com os SIDs (dono dos pedidos = conta {5} {2}, administradores {3}, worker {4}), prazoDaOperacaoMs 50000 e prioridade abaixo-do-normal' -f $arquivoSegredo, $arquivoConfig, $sidServico, $SID_ADMIN, $sidWorker, $ContaServico) }

# ───────── 5. o firewall: a conta YuiLab não abre rede ─────────
Passo 'Firewall: bloqueia a conta YuiLab (saída e entrada); o worker não precisa de rede. O loopback (127.0.0.1) o Firewall NÃO filtra: ver o passo 3' {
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
# Pela API do LSA (LsaAddAccountRights): só ACRESCENTA o direito a ESTA conta, sem regravar a lista de quem já o tem. O secedit
# regravava a linha inteira do direito e, no Neon (12/12/2026, Windows 11), recusou o SeDenyInteractiveLogonRight com código 1
# (o SeBatchLogonRight tinha entrado). Um retrato dos direitos de antes (secedit /export, só leitura) continua em worker\.
$codigoDireitos = @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Security.Principal;
public static class YuiLabDireitos {
  [StructLayout(LayoutKind.Sequential)]
  struct LSA_UNICODE_STRING { public ushort Length; public ushort MaximumLength; public IntPtr Buffer; }
  [StructLayout(LayoutKind.Sequential)]
  struct LSA_OBJECT_ATTRIBUTES { public int Length; public IntPtr RootDirectory; public IntPtr ObjectName; public uint Attributes; public IntPtr SecurityDescriptor; public IntPtr SecurityQualityOfService; }
  [DllImport("advapi32.dll")] static extern uint LsaOpenPolicy(IntPtr systemName, ref LSA_OBJECT_ATTRIBUTES attributes, uint access, out IntPtr policy);
  [DllImport("advapi32.dll")] static extern uint LsaAddAccountRights(IntPtr policy, byte[] sid, LSA_UNICODE_STRING[] rights, uint count);
  [DllImport("advapi32.dll")] static extern uint LsaEnumerateAccountRights(IntPtr policy, byte[] sid, out IntPtr rights, out uint count);
  [DllImport("advapi32.dll")] static extern uint LsaFreeMemory(IntPtr buffer);
  [DllImport("advapi32.dll")] static extern uint LsaClose(IntPtr policy);
  [DllImport("advapi32.dll")] static extern int LsaNtStatusToWinError(uint status);
  const uint POLICY_VIEW_LOCAL_INFORMATION = 0x1;
  const uint POLICY_CREATE_ACCOUNT = 0x10;
  const uint POLICY_LOOKUP_NAMES = 0x800;
  const uint STATUS_OBJECT_NAME_NOT_FOUND = 0xC0000034;

  static IntPtr Abrir(uint acesso) {
    LSA_OBJECT_ATTRIBUTES a = new LSA_OBJECT_ATTRIBUTES();
    a.Length = Marshal.SizeOf(typeof(LSA_OBJECT_ATTRIBUTES));
    IntPtr p;
    uint st = LsaOpenPolicy(IntPtr.Zero, ref a, acesso, out p);
    if (st != 0) throw new Win32Exception(LsaNtStatusToWinError(st));
    return p;
  }
  static byte[] Binario(string sid) {
    SecurityIdentifier s = new SecurityIdentifier(sid);
    byte[] b = new byte[s.BinaryLength];
    s.GetBinaryForm(b, 0);
    return b;
  }
  public static string[] Listar(string sid) {
    IntPtr p = Abrir(POLICY_LOOKUP_NAMES | POLICY_VIEW_LOCAL_INFORMATION);
    try {
      IntPtr lista; uint n;
      uint st = LsaEnumerateAccountRights(p, Binario(sid), out lista, out n);
      if (st == STATUS_OBJECT_NAME_NOT_FOUND) return new string[0];
      if (st != 0) throw new Win32Exception(LsaNtStatusToWinError(st));
      try {
        string[] r = new string[n];
        int tam = Marshal.SizeOf(typeof(LSA_UNICODE_STRING));
        for (int i = 0; i < n; i++) {
          LSA_UNICODE_STRING u = (LSA_UNICODE_STRING)Marshal.PtrToStructure(new IntPtr(lista.ToInt64() + i * tam), typeof(LSA_UNICODE_STRING));
          r[i] = Marshal.PtrToStringUni(u.Buffer, u.Length / 2);
        }
        return r;
      } finally { LsaFreeMemory(lista); }
    } finally { LsaClose(p); }
  }
  public static void Acrescentar(string sid, string direito) {
    IntPtr p = Abrir(POLICY_LOOKUP_NAMES | POLICY_CREATE_ACCOUNT);
    LSA_UNICODE_STRING u = new LSA_UNICODE_STRING();
    u.Buffer = Marshal.StringToHGlobalUni(direito);
    u.Length = (ushort)(direito.Length * 2);
    u.MaximumLength = (ushort)(u.Length + 2);
    try {
      uint st = LsaAddAccountRights(p, Binario(sid), new LSA_UNICODE_STRING[] { u }, 1);
      if (st != 0) throw new Win32Exception(LsaNtStatusToWinError(st));
    } finally {
      Marshal.FreeHGlobal(u.Buffer);
      LsaClose(p);
    }
  }
}
'@
$direitosDaConta = @('SeBatchLogonRight', 'SeDenyInteractiveLogonRight', 'SeDenyNetworkLogonRight', 'SeDenyRemoteInteractiveLogonRight')
function Set-DireitosDaConta([string]$sid) {
  $ts = Get-Date -Format 'yyyyMMdd-HHmmss'
  $antes = Join-Path $pastaWorker ('direitos-antes-' + $ts + '.inf')
  secedit /export /cfg $antes /areas USER_RIGHTS | Out-Null   # só o retrato de antes (leitura)
  if ($LASTEXITCODE -ne 0) { throw 'secedit /export falhou' }
  if (-not ('YuiLabDireitos' -as [type])) { Add-Type -TypeDefinition $codigoDireitos }
  $tem = @([YuiLabDireitos]::Listar($sid))
  foreach ($direito in $direitosDaConta) {
    if ($tem -contains $direito) { continue }   # já tem (rodar de novo não muda nada)
    [YuiLabDireitos]::Acrescentar($sid, $direito)
  }
  $agora = @([YuiLabDireitos]::Listar($sid))
  $faltam = @($direitosDaConta | Where-Object { $agora -notcontains $_ })
  if ($faltam.Count) { throw ('direitos que não entraram na conta: ' + ($faltam -join ', ')) }
  Detalhe ('direitos da conta: logon como lote; interativo, rede e Remote Desktop negados (retrato de antes: ' + $antes + ')')
}
Passo ('Tarefa agendada {0}: senha guardada pelo Agendador, nível Limitado, reinício automático, começa com o Windows' -f $nomeDaTarefa) {
  $entrada = Join-Path $pastaApp 'src\laboratorio-worker.js'
  $argumentos = '--max-old-space-size=96 "{0}" --config "{1}"' -f $entrada, $arquivoConfig
  $acao = New-ScheduledTaskAction -Execute $NodeExe -Argument $argumentos -WorkingDirectory $pastaWorker
  $gatilho = New-ScheduledTaskTrigger -AtStartup
  $ajustes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 99 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -Priority 7
  # -Priority 7 = prioridade "abaixo do normal" do Agendador (0 a 10; 4 é a normal): o worker e o git que ele abre não disputam CPU com a DM e a voz da Yui. O prazo rígido de cada pedido e a
  # prioridade do processo (os.setPriority) ficam no próprio worker; sem limite de execução da tarefa porque ela é o serviço (se o worker sai por estourar o prazo, o reinício automático o sobe de novo).
  # O Windows 10 Home recusava tarefa S4U para conta comum (0x80070005 até rodando como SISTEMA; testado em 01/12/2026) e a decisão do Braga foi: a tarefa
  # roda com SENHA GUARDADA (mantida no Windows 11 Pro: já testada, e o caminho é o mesmo). A senha é aleatória, gerada aqui, posta na conta e entregue direto ao Agendador (que a guarda no cofre do Windows);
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
if (-not $modoAplicar) { Detalhe ('faria: direitos da conta (logon como lote; nega interativo, rede e Remote Desktop), senha aleatória nunca impressa e Register-ScheduledTask {0} (senha guardada pelo Agendador, Limited, prioridade 7 = abaixo do normal, AtStartup, reinício a cada 1 min) executando {1} --max-old-space-size=96 worker\app\src\laboratorio-worker.js --config config.json' -f $nomeDaTarefa, $NodeExe) }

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
Passo ('Chaves no .env da Yui ({0}), com cópia de segurança (também negada à {1})' -f $arquivoEnv, $Conta) {
  if (-not (Test-Path -LiteralPath $arquivoEnv)) { throw ('Não achei ' + $arquivoEnv) }
  $copia = $arquivoEnv + '.bak-yuilab-' + (Get-Date -Format 'yyyyMMdd-HHmmss')
  Copy-Item -LiteralPath $arquivoEnv -Destination $copia
  Negar-LeituraDaConta $copia $false
  Detalhe ('cópia de segurança: ' + $copia + ' (leitura negada à ' + $Conta + '; apague quando conferir)')
  foreach ($k in $chavesDoEnv.Keys) { Set-LinhaDoEnv $arquivoEnv $k $chavesDoEnv[$k]; Detalhe ('{0}=<definido>' -f $k) }
}
if (-not $modoAplicar) { foreach ($k in $chavesDoEnv.Keys) { Detalhe ('faria: {0}={1} em {2}' -f $k, $chavesDoEnv[$k], $arquivoEnv) } }

# ───────── 8. depois ─────────
Passo 'Próximos passos' {
  Detalhe ('reinicie a Yui para ler o .env novo (a tarefa agendada da conta {0}, como sempre; vale para o bot e para o cérebro)' -f $ContaServico)
  Detalhe ('confira: Get-ScheduledTask {0}; o log do worker fica em {1}\worker.log' -f $nomeDaTarefa, $pastaEstado)
  Detalhe ('rode scripts\laboratorio\testar-isolamento-worker.ps1 -Executar -Yui "{0}" -Estado "{1}" -ContaServico {2}' -f $Yui, $Estado, $ContaServico)
}
if (-not $modoAplicar) {
  Escrever ''
  Escrever 'SIMULAÇÃO terminada: nada foi feito. Para aplicar (com o OK do Braga, como Administrador): .\ativar-worker.ps1 -Aplicar'
}
