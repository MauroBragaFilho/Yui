# Preparo do item 7: o agente de código (Yui Dev), a IA local e a máquina nova

> **PRIVADO** (fica fora do Git). Preparo de 19/11/2026 (item 7 do roadmap de 18/11): **tudo desligado por chave e sem efeito**. Base: `docs/historico/PROPOSTA_FASES_YUI_UNIFICADA.md` (Fases 3, 4 e M). Decisões do dono que valem aqui: **a voz é só na nuvem por enquanto** (nada de teste ou provedor de voz local); **o Mastra foi descartado** (o núcleo é o cérebro próprio, Motor 0); **a IA local fica adiada** (só provedores externos), mas o ponto de ligação existe.

## 1. O que existe agora

| Peça | Arquivo | Chave | Estado |
|---|---|---|---|
| Tarefas do Yui Dev | `src/core/dev/tarefas.js` | `YUI_DEV_TAREFAS=false` (e `YUI_DEV_ENABLED`) | Máquina de estados, regras da Fase 4 como validações e o formato do pacote de revisão, só funções puras. O executor (`executarTarefa`) devolve "não implementado" |
| Sonda de hardware | `scripts/sonda-hardware.mjs` (`npm run sonda:hardware`) | nenhuma | Só leitura e sem rede: CPU, RAM, GPU, disco e a recomendação por faixa |
| Ponto de ligação da IA local | `src/core/ai/local.js` | `YUI_IA_LOCAL_URL` (vazio) | Testa `GET <base>/models` só com a chave preenchida e mostra o estado ("desligado", "sem resposta", "ok, N modelos"). **O perfil `local` continua reservado e recusado** em `src/core/ai/perfis.js` (que não foi alterado) |
| Testes | `test:devtarefas` (37), `test:sondahardware` (14), `test:ialocal` (15) | | Veja o `README_TESTES.md` |

## 2. Yui Dev: as tarefas

### 2.1 A máquina de estados

```
pendente ─▶ preparando ─▶ rodando ─▶ revisao ─▶ aprovada | rejeitada
    │           │            │          │
    └───────────┴────────────┴──────────┴──▶ cancelada (o dono)        preparando e rodando ─▶ falhou (erro ou tempo esgotado)
```

`aplicarEvento(tarefa, evento, dados)` devolve uma tarefa **nova** (a antiga não muda; tudo congelado). Eventos: `preparar`, `iniciar` (confere o ambiente isolado), `entregar` (monta e valida o pacote), `aprovar`, `rejeitar`, `cancelar`, `falhar`, `tempo_esgotado` (só vale se o prazo estourou de verdade). Aprovar, rejeitar e cancelar são **só do dono**, por `app`, `pc` ou `discord_dm`. Aprovar um pacote com testes falhando ou sem testes exige `ciente: true` explícito. Os 4 estados finais não aceitam mais nada. A tabela 8 por 8 é testada.

### 2.2 As regras da Fase 4, como validações

| Regra | Função | O que garante |
|---|---|---|
| Só o dono | `validarSolicitante` | `papel === 'dono'` (decidido pelo cérebro) e canal `app`, `pc` ou `discord_dm`; servidor público e chat da live nunca |
| Só projeto da lista permitida | `validarProjeto` | Por **id** (a mesma lista de `src/core/dev/projects.js`: `YUI_PROJECTS` ou o cadastro do app), nunca por caminho; pasta que sumiu é recusada. O pedido não traz `branch`, `pasta`, `worktree` nem `papel` (campo desconhecido é recusado) |
| **Sempre branch e worktree isolados, nunca a `main`** | `validarBranch`, `nomeDaBranch`, `validarAmbiente`, `conferirBranchAtual` | A branch é `yui/<id>-<assunto>` (uma só forma; `main`, `master`, `develop`, `prod`, `release`, `HEAD`, `origin/main`, `refs/heads/main`, em qualquer caixa, são recusadas com `branch-protegida`). O worktree fica **só em `<projeto>/.yui/worktrees/<id da tarefa>`**: nunca a pasta do projeto, nunca outra tarefa, nunca dentro de `.git`, nunca um caminho que escapa. Uma tarefa com a branch trocada para `main` é recusada ao iniciar, ao entregar, ao executar e em todo `git` que muda algo |
| Push só em branch | `validarPush` | Só `git push origin <a branch da própria tarefa>` (também `-u`, `X:X`, `HEAD:X`, `refs/heads/X`). Recusa: sem destino explícito, força (`-f`, `--force*`, `+`), apagar (`--delete`, `:X`), `--all`, `--mirror`, `--tags`, `--no-verify`, `-o`, outro remoto ou URL, outra branch |
| Tempo máximo | `normalizarTempoMaximo`, `verificarPrazo` | 30 min por padrão, de 1 min a 2 h; o relógio começa ao sair de `pendente` |
| Lista de binários permitidos | `decidirComando` | Usa **a mesma análise do terminal da aba Código** (`analyzeCommand`: sem shell, só `git`, `node`, `npm`, `npx`, `pytest`, `python`, `tsc`, `eslint`; `YUI_DEV_ALLOWED_EXECUTABLES` muda a lista; `cmd`, `powershell`, `bash`, `curl`, `ssh`... nunca entram) |
| Aprovação para o destrutivo | `decidirComando` | `allow`: consulta e teste (`git status/diff/log`, `npm test`, `npm run test:*`, `git add/commit`, `git checkout <a branch da tarefa>`); `ask` (o dono aprova no computador): `npm install/ci/update`, `git push`, `restore`, `stash`, `merge`, `pull`, `fetch`, qualquer comando que não é de consulta; `deny`: tudo fora da lista, sintaxe de shell, `reset --hard`, `clean`, push com força, outra branch, criar/apagar branch, tag, init |

### 2.3 O pacote de revisão

`montarPacoteDeRevisao` produz (e valida) `{ versao, tarefa, projeto, branch, base, commit, geradoEm, resumo, arquivos, totais, diff, testes, alertas }`:

- `resumo`: até 2000 caracteres. `arquivos`: de 1 a 200, `{ caminho, situacao, adicoes, remocoes }`, caminho relativo e dentro do projeto (sem `..`, sem absoluto, sem letra de unidade, **sem arquivo sensível**: `.env`, `secrets/`, chaves, `.git/`).
- `diff`: **limitado a 100 KB** (corta numa quebra de linha, nunca parte um caractere UTF-8, avisa quanto ficou de fora; o total nunca passa do limite) e **com segredos mascarados** (chave de IA, Bearer, chave privada, token do GitHub, senha atribuída). O mesmo vale para o resumo e a saída dos testes.
- `testes`: `{ comando, executados, passaram, falharam, duracaoMs, ok, saidaFinal }` ou `{ semTestes: true }`. O comando segue a lista de executáveis; as contagens têm de ser coerentes; **`ok` é calculado** (nunca informado): rodar zero testes não é passar.
- `alertas` (calculados, para o dono olhar com cuidado): `package-json-alterado`, `lockfile-alterado`, `workflow-alterado`, `hook-ou-config-do-git-alterado`, `script-do-sistema-alterado`, `muitas-remocoes`, `diff-cortado`, `sem-testes`, `testes-falhando`.
- **Quem leva o trabalho para a `main` é o dono.** A Yui nunca faz push na `main`; aprovar o pacote é o dono dizer "pode levar", não um merge.

### 2.4 O que falta para ligar (nada disto foi feito)

1. **O executor** (`executar(tarefa, { decidirComando })`, a interface que `executarTarefa` chama): `git worktree add <projeto>/.yui/worktrees/<id> -b <branch>` a partir da base; conferir o `realpath` (links simbólicos); rodar cada comando **só depois de `decidirComando`**, passando pelo `prepareCommand`/`runCommand` do `src/core/dev/terminal.js` (sem shell, ambiente sem segredos: `safeEnv`); conferir a branch atual (`conferirBranchAtual`) antes de cada `git add`/`git commit`; manter o prazo (`verificarPrazo` e o evento `tempo_esgotado`); montar o pacote (`git diff`, o resultado dos testes) e limpar o worktree no fim (o diff fica no pacote e o commit na branch).
2. **Aprovações dos `ask`**: ligar ao `approvalManager` (aprovação crítica só no computador do dono, ticket de uso único de 60 s, preso à operação exata). Em segundo plano não há ninguém para aprovar cada gravação: por isso as gravações dentro do worktree são `allow` (reversíveis pelo git) e só o que sai da máquina ou apaga trabalho pede aprovação.
3. **Onde guardar as tarefas**: um arquivo de estado novo **do cérebro** (um só processo escreve, gravação atômica; padrão de `src/reminders/store.js` e `src/database/owners.js`), por exemplo `database/dev-tarefas.json`, com recuperação depois de queda (uma tarefa `rodando` que o cérebro não reencontra vira `falhou` com `reinicio`).
4. **Rotas e eventos** para o app (`/v1/dev/tarefas`: listar, criar, cancelar, aprovar, rejeitar; o pacote de revisão como resposta) e a **caixa de tarefas e revisão no app** (`apps/yui-app`) e na DM privada, **sem refazer um app Electron**. As rotas passam pela mesma proteção de borda e só do dono.
5. **O token do push**: um token restrito (só este repositório, só escrita de conteúdo) e, no remoto, proteção da `main` (merge só por pull request). A Yui nunca guarda um token com poder sobre a `main`.
6. **Os riscos conhecidos do que a Yui escreve e depois executa**: `package.json` (scripts e dependências), `npm install` (scripts de instalação), hooks (`.husky`, `.git/hooks`), arquivos `.ps1`, `.sh`, `.bat`. Hoje: `npm install` é `ask`; `git config`, `git -c` e `--no-verify` são recusados pelo analisador; e o pacote **alerta** quando a tarefa mexe nesses arquivos. **Limite honesto:** o que a Yui escreve ela executa ao rodar os testes (um `npm test` ou `node --test` roda o código que ela mesma acabou de gravar), e a política de comandos não impede isso: é o próprio trabalho. A defesa é o **isolamento**: worktree próprio, ambiente sem segredos (`safeEnv`), sem rede de saída para o processo dos testes, prazo curto e o dono revisando o pacote (com os alertas) antes de levar qualquer coisa para a `main`. O alerta chega depois da execução, então esse isolamento precisa estar pronto **antes** de ligar o executor.
7. **O motor plugável** (Fase 4): o "motor 0" derivado de `src/core/dev` (o laço atual do `agent.js`, um passo por vez); OpenCode e Goose foram os candidatos levantados. **O Mastra foi descartado**; a interface dos motores fica. O modelo vem por configuração: nuvem agora (perfis de IA pelo OmniRoute), local depois da §3.
8. **Testes do executor** com um repositório git **temporário** (sem tocar o do dono) e o bloqueio de integração externa.
9. **Feito quando** (Fase 4): uma tarefa pequena real (por exemplo, corrigir um teste) vira um pacote de revisão aprovado pelo dono, sem tocar fora da branch.

## 3. A IA local

### 3.1 O que existe

`src/core/ai/local.js`: com `YUI_IA_LOCAL_URL` preenchida, `testarIaLocal` faz **um GET** em `<base>/models` (acrescenta `/v1` se faltar) e devolve `ok, N modelos`, `sem resposta` (com o motivo em código: rede, prazo, HTTP, JSON, formato, tamanho, redirecionamento) ou `endereço inválido`. Vazia (o padrão), **nada** é testado. Regras de segurança: só endereço da própria máquina ou da rede local (127.x, `localhost`, 10.x, 172.16 a 31.x, 192.168.x e 100.64 a 127.x do Tailscale; nada de nome de computador), sem usuário, senha ou parâmetros; não segue redirecionamento; nenhuma chave de API é lida nem enviada; a resposta é lida com limite de 256 KB; o diagnóstico (`diagnosticoDaIaLocal`) nunca mostra o endereço. `criarSondaLocal` guarda o resultado por 30 s.

**O perfil `local` continua reservado e recusado.** `perfis.js` não mudou: `habilitado: true` dá erro `local-reservado`, e `perfisAtivos` nunca o devolve. Estar "ok" não ativa nada: `perfilLocalAtivo()` é sempre `false` (o teste prova com o servidor falso no ar e a URL preenchida). Ainda **não** está ligado ao diagnóstico (`src/core/diagnostico.js` não foi tocado); `diagnosticoDaIaLocal` já devolve o formato certo para quando for.

### 3.2 Critérios de entrada (quando faz sentido ligar)

1. **A máquina aguenta**: `npm run sonda:hardware` na máquina que vai rodar o modelo e **medir de verdade** dois ou três modelos (tokens por segundo e RAM com o contexto real), porque as faixas da sonda são **estimativas**. O notebook de 4 GB **não** entra: a IA local fica para a máquina nova (ou para este PC, se a RAM livre permitir).
2. **A qualidade serve** para o uso que se quer (conversa curta, comentários, primeiros passos de código) e há um **modelo de contingência** para ficar sem internet.
3. **A privacidade fica coerente**: o servidor local é a única rota que nunca sai da máquina; hoje o `perfis.js` exige `privacidade: "geral"` para todo perfil menos o `privado`. Ligar o `local` exige decidir a classificação dele (provavelmente `privada`) e atualizar a validação e o seletor de perfil (`src/cerebro/seletorPerfil.js`) **com testes**.
4. **Um provedor cadastrado** no Gateway que aponte para o servidor (o `provedor` do perfil), com `maxTokens` declarado; o limite efetivo continua o menor entre o perfil, a capacidade do provedor e o teto global.
5. **Os passos**: medir (item 1); decidir a privacidade (item 3); liberar o `local` em `perfis.js` (tirar a reserva, com teste de que o `privado` não muda); cadastrar o provedor; ligar `diagnosticoDaIaLocal` ao diagnóstico; suítes verdes; **7 dias** sem intervenção.
6. **Voz**: **só na nuvem** (decisão do dono). A IA local não traz voz local.

### 3.3 A sonda de hardware

`node scripts/sonda-hardware.mjs [--json] [--pasta=<pasta dos modelos>]`: só leitura e sem rede (o teste prova que o script não importa rede, não grava e só abre dois programas de leitura). No Windows, o PowerShell com `Get-CimInstance` (CPU e placa de vídeo) e, havendo placa NVIDIA, o `nvidia-smi` só de consulta (a VRAM exata: o `AdapterRAM` do Windows trava em uns 4 GB). **Atenção:** o PowerShell chegou a levar uns 20 s neste PC ocupado (a primeira consulta ao WMI é lenta); o prazo é de 60 s.

Faixas (**estimativas**; modelos de 4 bits ocupam algo perto de 0,6 GB por bilhão de parâmetros, mais o contexto):

| Faixa | Exige | Modelos | Para quê |
|---|---|---|---|
| Apenas provedores externos | qualquer máquina | nenhum local | é o que a Yui faz hoje |
| Modelos pequenos locais | placa com 6 GB de VRAM ou mais, ou 16 GB de RAM no total e 4 núcleos (só na CPU, devagar; uns 8 GB livres para o modelo) | 1 a 8 bilhões, 4 bits (2 a 6 GB cada) | conversa curta e tarefas simples; código só o básico |
| Modelos médios locais | placa com 16 GB de VRAM ou mais (o ideal é 24 GB), ou 32 GB de RAM com 8 núcleos (só na CPU, bem devagar) | 14 a 32 bilhões, 4 bits (9 a 20 GB cada) | a faixa mínima razoável para um agente de código |

A conta da faixa usa a **RAM total** (a RAM livre muda o tempo todo e entra só como aviso).

**Retrato real deste PC (19/11/2026, sonda rodada uma vez):** i5-11300H (4 núcleos, 8 lógicos), 23,8 GB de RAM (poucos GB livres com tudo aberto), GTX 1650 de 4 GB (VRAM lida pelo `nvidia-smi`: 4096 MiB), Iris Xe integrada e um adaptador virtual (os dois fora da conta), disco com mais de 150 GB livres. **Recomendação: modelos pequenos locais, só na CPU, devagar**; a placa de 4 GB só ajuda com modelos de uns 3 bilhões de parâmetros. Para código a sério, continuam os provedores externos.

## 4. A máquina nova (a Fase M)

Ainda **sem especificação** (decisão de hardware em aberto). Checklist da Fase M, como está na proposta, para usar quando a máquina chegar:

1. **Decidir o hardware antes de comprar**: rodar `sonda:hardware` na candidata (ou emprestada) e medir dois ou três modelos reais; os modelos úteis para código pedem 16 a 24 GB de VRAM. Não comprar antes do teste (riscos da proposta, §4).
2. **Windows em modo servidor**: sem suspensão nem hibernação, religar sozinho depois de queda de energia (BIOS), atualizações do Windows fora do horário, relógio certo (a cota de busca e os lembretes dependem dele).
3. **As tarefas do Agendador**: `YuiCerebro` e `YuiBot` (hoje pelo supervisor, `node src/supervisor.js`, com `YUI_CEREBRO_EXTERNO=true`), `YuiWebApp`, `YuiAtualizar`, `YuiBackup` e `YuiWatchdog`, como no notebook; mais o OmniRoute e o servidor de arquivos (a confirmar o que mais roda lá).
4. **Rede**: Tailscale, IP fixo (hoje o IP do notebook é DHCP), porta do OmniRoute só na rede local, SSH com chave.
5. **Dados**: `.env` e `secrets/` copiados, bancos migrados com o dono único por arquivo, **restauração do backup testada antes de desligar o notebook** (`scripts/restore-memory.mjs`, `--verify`).
6. **Manter o notebook como reserva por uma semana.**
7. **Feito quando**: a Yui roda na máquina nova por **7 dias sem intervenção**, com a restauração de backup comprovada.

Só depois disto a IA local (§3) e a voz local (Fase 5, hoje fora do foco) entram em discussão. A sonda e os critérios acima são o que ficou pronto para esse dia.

## 5. Como rodar

```bash
npm run sonda:hardware       # o retrato desta máquina e a recomendação (só leitura, sem rede)
npm run test:devtarefas      # 37
npm run test:sondahardware   # 14
npm run test:ialocal         # 15
```

Os três testes entram em `npm run test:ci` e nenhum abre programa nem fala com serviço de verdade (o da IA local usa um servidor falso em loopback aberto pelo próprio teste).
