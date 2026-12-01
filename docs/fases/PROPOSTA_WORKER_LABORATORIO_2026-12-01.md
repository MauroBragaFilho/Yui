# Proposta técnica: YuiLab Worker (laboratório isolado do YuiBot)

Data: 01/12/2026. Autora: Alice. Pedido da Liz após o teste de transferência: a fronteira do laboratório precisa
continuar valendo mesmo se o código da Yui tiver uma falha. Hoje o servidor (tarefa YuiBot) roda como SISTEMA, então
o confinamento é só no código.

**Atualização de 01/12/2026 (revisão da Liz):** o canal deixou de ser um pipe nomeado e passou a ser uma **fila de
arquivos protegida por ACL NTFS** (seção 4). O resto do desenho segue. O que vale é este texto e o código em
`src/core/laboratorio/` (`fila.js`, `acl.js`, `worker.js`, `clienteWorker.js`) e `src/laboratorio-worker.js`.

## 1. O que muda

```
YuiBot (SISTEMA, como hoje)            YuiLab Worker (conta YuiLab, usuário padrão)
  ferramentas yui_lab_* ── fila de ──▶  lista fechada de operações
  guarda as propostas (database)  arquivos  lê/escreve SÓ em C:\YuiLab\projetos
  nunca roda git do laboratório         roda o git portátil (C:\YuiLab\ferramentas\git)
```

- O YuiBot continua igual para tudo que não é laboratório. Para o laboratório ele vira um **cliente**
  (`clienteWorker.js`, ligado por `YUI_LAB_MODO=worker`): as ferramentas `yui_lab_*` chamam o worker em vez de mexer em
  arquivos. Sem a variável (ou com `local`) tudo fica como era.
- O worker é um processo Node à parte (`src/laboratorio-worker.js`, lógica em `src/core/laboratorio/worker.js`), com o
  mesmo núcleo de hoje (`servico.js`: caminho estrito, realpath, nada de link, exclusões), mas rodando numa conta
  **sem privilégio**. Ele **não lê o `.env`** da Yui, a database nem os segredos: a configuração vem de um `config.json`.
- As propostas continuam guardadas pelo YuiBot (database). O worker só devolve o diff, a lista de arquivos e a base
  (`prepararProposta`); o YuiBot registra a proposta e só então pede `voltarABase`.

## 2. A conta e a tarefa

- Conta local `YuiLab`: só no grupo Usuários, fora de Administradores, com senha aleatória descartada.
- Tarefa agendada `YuiLabWorker`: na inicialização do Windows. O plano era logon **S4U**, mas o Windows 10 Home do
  notebook o recusa para conta comum. Na ativação (01/12/2026), por decisão do Braga, ela passou a usar **senha
  aleatória guardada pelo Agendador**: a senha nunca é impressa, e a conta só tem "logon como lote", com interativo,
  rede e Remote Desktop negados. Nível "Limitado", reinício automático se cair, executando
  `node --max-old-space-size=96 C:\YuiLab\worker\app\src\laboratorio-worker.js --config C:\YuiLab\worker\config.json`.
  O código do worker (os 10 arquivos do fechamento dos imports, conferidos por teste) é **copiado** pelo script de ativação para `C:\YuiLab\worker\app`, somente leitura
  para a YuiLab: ela não precisa ler `C:\Yui` e não consegue trocar o próprio código.
- Regras do Firewall do Windows (entrada e saída) bloqueiam a conta YuiLab: o worker não precisa de rede. Sem isso o S4U
  sozinho **não** impediria uma conexão TCP.
- O YuiBot não inicia nem encerra o worker. Se o worker estiver fora, o laboratório responde "O laboratório está
  indisponível no momento." e o resto da Yui segue normal.

## 3. Permissões (NTFS)

Todas as pastas com a DACL **protegida** (sem herança), só as regras abaixo:

| Pasta | YuiLab | SISTEMA | Administradores |
|---|---|---|---|
| `C:\YuiLab\projetos` | Modificar | Controle total | Controle total |
| `C:\YuiLab\ferramentas` (git) | Ler e executar, **sem escrita** (não troca o git.exe) | Controle total | Controle total |
| `C:\YuiLab\worker` (segredo, config, código) | Ler e executar | Controle total | Controle total |
| `C:\YuiLab\fila\pedidos` | **Só ler** | Controle total (**só o SISTEMA escreve**) | Controle total |
| `C:\YuiLab\fila\respostas` | Modificar (**só a YuiLab escreve**) | **Só ler** | Controle total |
| `C:\YuiLab\estado`, `C:\YuiLab\tmp` | Modificar | Controle total | Controle total |
| `C:\YuiLab\vazio` (cwd do git) | Só ler (nada nasce ali) | Controle total | Controle total |
| `C:\Yui` (instalação viva) | sem acesso (sem a permissão herdada de Usuários) | como hoje | como hoje |

**Achado que já existia (não é do laboratório):** `C:\Yui`, incluindo o `.env`, hoje dá **Modificar** a qualquer
"Usuário autenticado" (herdado da raiz `C:\`). O mesmo vale para `C:\Tools`, `C:\OmniRoute` e `C:\BDS-Server`. Isso vale para a conta `bds`, a do servidor de arquivos, e valeria para a
YuiLab (que é do grupo Usuários). A correção (tirar "Usuários autenticados" e "Usuários" com escrita dessas pastas) vem
**antes** da ativação e é com o Braga: o script de ativação **recusa rodar** enquanto isso não estiver feito.

## 4. O canal (YuiBot ⇄ worker): fila de arquivos

- Dentro de `C:\YuiLab\fila`: `pedidos\` (só o SISTEMA escreve; a YuiLab só lê) e `respostas\` (só a YuiLab escreve; o
  SISTEMA lê). `estado\`, `tmp\` e `vazio\` ficam fora da fila.
- **Mensagem:** um JSON por arquivo, `<id>.json`.
  - pedido: `{ v: 1, id, nonce, ts, op, args, mac }`;
  - resposta: `{ v: 1, id, nonce, ts, ok, resultado | erro, mac }` (o `nonce` da resposta repete o do pedido: ela só
    serve para aquele pedido).
  - `id` é um UUID, `nonce` tem 16 bytes em hex, `ts` é ISO. O `mac` é HMAC-SHA256 do segredo (32 bytes aleatórios,
    gerados pelo script de ativação em `C:\YuiLab\worker\canal`) sobre o JSON **canônico** (chaves em ordem) sem o
    `mac`, comparado com `timingSafeEqual`.
- **Validação estrita, antes de qualquer coisa:** tamanho (pedido até 6 MB, resposta até 2 MB), `JSON.parse`, esquema
  POR OPERAÇÃO (só as chaves permitidas, com tipo e tamanho), `v === 1`, `ts` a até 2 minutos do relógio (nos dois
  lados), `mac` válido, `id` nunca usado (registro em `estado\ids-usados.json`, podado depois de 10 minutos). Qualquer
  falha: recusa e registro no log do worker, sem executar.
- **Escrita atômica e sem sobrescrever:** grava `<id>.<aleatório>.tmp` na mesma pasta, publica com `fs.linkSync`
  (o hard link falha se o final já existir) e apaga o `.tmp`. Só `.json` é lido; `.tmp` e parciais são ignorados.
- **Reivindicação atômica:** antes de processar, o worker cria `estado\reivindicados\<id>` com `open(..., 'wx')`; se já
  existe, não processa (cobre simultâneos e duplicados). O pedido é lido UMA vez, para a memória, e validado: trocar o
  arquivo depois não muda nada.
- **Links:** na fila, qualquer entrada que seja link ou junção, ou cujo realpath saia da pasta, é recusada; as
  próprias pastas da fila também não podem ser link.
- **Limpeza:** o YuiBot apaga o PRÓPRIO pedido depois de receber a resposta (ou depois de vencida a validade mais
  30 s); o worker apaga respostas com mais de 10 minutos; ninguém apaga um pedido que o worker ainda possa ler dentro
  da validade.
- **ACL conferida pelos dois lados** (`icacls <pasta> /save`, parse do SDDL): DACL protegida; nenhum SID além dos
  permitidos com QUALQUER direito de escrita; em `pedidos` só SISTEMA e Administradores escrevem, em `respostas` só a
  YuiLab e Administradores. Na inicialização e ANTES de cada pedido (cache de no máximo 5 s). Se divergir, o
  laboratório fica **indisponível** (o worker para de processar; o cliente recusa; log claro); ninguém corrige permissão sozinho.
- **Operações (lista fechada):** `projetos`, `listar`, `ler`, `buscar`, `editar`, `prepararProposta` (`add -A`, nomes e
  diff com `--no-ext-diff --no-textconv`, base `rev-parse HEAD`, depois `reset -q`, que tira da preparação SEM perder
  as edições), `voltarABase` (`reset --hard HEAD` + `clean -fdq`) e `estado` (operações interrompidas e saúde do git e
  da ACL). Nenhuma executa comando arbitrário. Os argumentos passam pelas mesmas validações do serviço local: o worker
  não aceita caminho absoluto, `..`, `:` nem nome reservado.
- **Limites:** o cliente espera 60 s por resposta; um pedido por vez no worker; o diff já tem limite próprio; o YuiBot
  valida a forma e o tamanho de toda resposta antes de usar (a proposta só é registrada com a resposta COMPLETA e válida).

## 5. Git

- Só o worker roda git, sempre pela função travada (`gitTravado.js`, condição C): hooks desligados, sem remotos, sem
  diff externo, sem configuração herdada e `protocol.allow=never`. Para o worker, o ambiente é montado do zero:
  `SystemRoot`, `PATH` só com `%SystemRoot%\System32`, `TEMP` e `TMP` na pasta `tmp`, `HOME` neutro e os `GIT_*` travados;
  `cwd` = a pasta `vazio` (conferida VAZIA antes de cada operação); `--git-dir` e `--work-tree` explícitos da cópia.
- O git portátil tem só `git.exe` e 4 DLLs (`libiconv-2`, `libintl-8`, `libpcre2-8-0`, `zlib1`). Ele **não tem os
  módulos de rede**. O `config.json` traz o manifesto `{ "mingw64/bin/git.exe": sha256, ... }`.
- **Antes de CADA operação de git:** a pasta `mingw64\bin` tem EXATAMENTE os 5 arquivos do manifesto, cada um com o
  SHA-256 certo e nenhum link; o `.git` da cópia é PASTA (não arquivo "gitdir:", não link) com o realpath dentro da
  cópia; depois do primeiro comando, `rev-parse --absolute-git-dir` bate com o esperado. Se algo falhar, o
  laboratório fica indisponível, sem rodar o git. `reset` e `clean` só rodam com o `--git-dir`/`--work-tree` da cópia
  validada, nunca com caminho vindo do pedido.

## 6. Falhas e recuperação

- `editar` grava em `<arquivo>.yui-tmp-<aleatório>` na mesma pasta e troca com `rename`: o original nunca fica pela
  metade. Na inicialização o worker apaga os `.yui-tmp-*` que sobraram, sem seguir link.
- Diário: antes de `editar`, `prepararProposta` e `voltarABase`, o worker grava `estado\diario\<projeto>.json` e apaga ao
  terminar. Na inicialização, um diário que sobrou vira "interrompida" no `estado` e o estado anterior é recuperado
  (`prepararProposta`: `reset -q`, mantendo as edições; `editar`: limpa os temporários; `voltarABase`: refaz, é
  idempotente). Nada é repetido sozinho além disso.
- No cliente, sem resposta no prazo (60 s): leitura = "O laboratório está indisponível no momento."; escrita = registrada
  como "interrompida" e a ferramenta devolve "Resultado incerto: a operação não foi repetida automaticamente. Consulte o
  estado do laboratório." Operação de escrita NUNCA é repetida automaticamente.

## 7. Impacto

- **RAM:** um processo Node a mais. Medido no PC (`npm run medir:laboratorioworker`, 300 pedidos variados, com
  `--max-old-space-size=96`): `rss` de 65 MB no início, pico de 95 a 113 MB (duas medições; o pico vem dos buffers do git e das leituras) e 73 a 93 MB no fim; o heap fica em 6 a 8 MB, estável (sem vazamento). A estimativa de 35 a 50 MB da primeira versão desta proposta era otimista: no Windows o Node sozinho já pesa uns 65 MB de `rss`. O notebook tem
  4 GB, com cerca de 1,2 GB livres na medição de 01/12.
- **Inicialização:** o worker sobe com o Windows em cerca de 1 s e não atrasa o YuiBot.
- **Latência:** a fila de arquivos (consulta a cada 250 ms) acrescenta dezenas de milissegundos por pedido, pouco perto do tempo da IA.
- **Disco:** o git portátil ocupa 6,4 MB, mais as cópias dos projetos.
- **Falha:** se o worker cair, só o laboratório para. A tarefa o reinicia.

## 8. O que precisa de autorização do Braga (produção)

1. Tirar "Usuários autenticados" e "Usuários" com escrita de `C:\Yui`, `C:\Tools`, `C:\OmniRoute` e `C:\BDS-Server`
   (o script de ativação recusa rodar antes disso).
2. Rodar `scripts\laboratorio\ativar-worker.ps1 -Aplicar` (como Administrador; sem `-Aplicar` ele só simula): cria a conta
   `YuiLab`, as pastas com as ACLs da seção 3, o segredo, o `config.json`, as regras do Firewall, a tarefa `YuiLabWorker`
   e grava no `.env`: `YUI_LAB=ativo`, `YUI_LAB_MODO=worker`, `YUI_LAB_RAIZ` e `YUI_LAB_WORKER_CONFIG`.
3. Reiniciar a Yui e rodar `scripts\laboratorio\testar-isolamento-worker.ps1 -Executar`.

Sem isso, o código do worker fica no repositório, desligado. A conta do YuiBot e a infraestrutura atual não mudam.

## 9. Testes

- **Já, no PC, com projetos fictícios (`tests/test-laboratorio-worker.js` e `tests/test-laboratorio-worker-seguranca.js`):**
  - fila ponta a ponta, HMAC (certo, errado, ausente), id repetido, nonce, expirado, futuro, JSON quebrado, chave a mais, tamanho;
  - arquivo parcial, arquivo trocado durante o processamento, junção e link na fila, pedidos simultâneos e repetidos;
  - ACL (SDDL real, política com SDDL falso, ACL mudada depois da inicialização e `icacls /deny` de verdade);
  - git (arquivo extra, hash errado, cwd não vazio, `.git` "gitdir:", reset e clean só na cópia, hooks e diff externo);
  - recuperação (diário, temporários, sem resposta, resposta inválida) e o processo filho de verdade;
  - memória: `scripts/laboratorio/medir-worker.mjs`.
- **No notebook, depois da conta criada:** `scripts\laboratorio\testar-isolamento-worker.ps1`, que, COMO `YuiLab`, tenta
  escrever e ler em `C:\Yui`, `C:\Yui\.env` e `C:\Yui\secrets`, escrever em `C:\Tools`, trocar o `git.exe`, escrever em
  `pedidos\` e abrir rede (tudo tem que falhar), e escrever numa pasta descartável de `C:\YuiLab\projetos` (tem que
  funcionar). Depois, um ciclo completo com um projeto descartável.

## 10. Fronteira de confiança

A fila separa IDENTIDADES Windows (SISTEMA ⇄ YuiLab), não processos individuais; qualquer processo rodando como SISTEMA
consegue escrever pedidos. A confiança vale enquanto nenhum componente não confiável rodar como YuiLab, e fica
registrado que hoje vários serviços rodam como SISTEMA (OmniRoute, BDS Server).
