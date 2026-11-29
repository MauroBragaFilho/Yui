# Plano de ativação dos dois processos na produção (cérebro + bot)

**Situação (18/11/2026, 18h57 no relógio do PC):** os passos 3.1 a 3.3 foram **executados com o OK do Braga**: 4 commits (`902001a`, `dd2914b`, `40cbf69`, `b8ea4ac`) enviados ao GitHub com o e-mail `noreply` da conta (o GitHub recusou o e-mail privado, então os 4 commits locais foram reescritos antes do push); atualizador novo instalado em `C:\Tools` (backup `atualizar-yui.ps1.bak-20261118`, verificado por hash); deploy pelo atualizador, **Yui de pé na versão `b8ea4ac` em processo único, chave desligada**, saúde ok (o atualizador pulou o teste de subida prévio porque o `package-lock.json` mudou, como previsto). **A virada (§3.4, passos A e B) ainda NÃO foi feita.** Antes disso: roteiro **preparado**. Cada passo que muda alguma coisa lá (commit e push, cópia de script, linha no `.env`, troca da tarefa, reinício) só roda com o **OK expresso do Braga, naquele momento**. O Braga disse (18/11, ~16h30) que a ativação será feita em até 3 h 30 e que estará disponível; isso fixa a janela, não substitui o OK de cada passo.

Este documento complementa o §12 do [relatório da etapa 4](../relatorios/RELATORIO_ETAPA4_OPERACAO.md) (que tem o roteiro original) com o que foi **conferido na produção em modo só leitura** e com o que as etapas 5 a 10 acrescentaram.

## 1. O que a produção tem hoje (conferido só lendo, 18/11/2026)

| Item | Estado |
|---|---|
| Código em `C:\Yui` | versão `c428aa1` (a do GitHub de 17/11), **sem** o cérebro separado: o trabalho das etapas 1 a 10 ainda não foi commitado. `C:\Yui` não é um clone do git (o atualizador baixa o zip e grava `C:\Yui\.versao-instalada`) |
| Tarefa `YuiBot` | SYSTEM, laço `while ($true) { node src/index.js; Start-Sleep 15 }` (processo único, **sem** supervisor) |
| Tarefa `YuiWatchdog` | `C:\Yui\scripts\supervisor-yui.ps1` (a cópia vem junto com o deploy) |
| Tarefa `YuiAtualizar` | diária às 04:00, roda `C:\Tools\atualizar-yui.ps1` (a cópia em `C:\Tools` é de 17/11 e **difere** da do repositório: precisa ser atualizada antes) |
| `.env` | **sem** `YUI_CEREBRO_EXTERNO` (só os nomes de chaves de modo foram lidos; nenhum segredo) |
| `scripts\tarefa-dois-processos.ps1` | **ausente** na produção (chega com o deploy) |
| Bancos | pequenos (o maior, `gta-diario.db`, 296 KB): nenhuma migração é necessária para os dois processos |
| Último deploy | 18/11 04:00, "Teste de subida: OK", Yui de pé na versão `c428aa1` |

## 2. Condições para começar (todas precisam estar marcadas)

- [ ] Piloto do app validado (relatório da etapa 10 e revisão da Liz).
- [ ] Nova rodada de 2 h no ASUS com o código final (`test:soak2h`) terminada e o relatório conferido.
- [ ] CI final nos dois motores de banco, `test:tts-ia`, `test:docssync`, app, e fim de linha sem arquivo misto.
- [ ] **OK expresso do Braga** para cada ação da §3 (ele escolhe se aprova o roteiro inteiro de uma vez ou passo a passo).
- [ ] O Braga está presente (para os testes reais da §3.5 e para decidir o rollback).
- [ ] Teste final de cerca de 30 minutos no ASUS com **exatamente o código final** (quedas, reinício do supervisor e lembretes) e o **ensaio do rollback** na pasta isolada, com o tempo medido (condições da Liz).
- [ ] Conferência **visual** da aba Status e do botão "Reiniciar a Yui" do app no navegador (condição da Liz; o painel web foi reconstruído e ainda não foi visto).
- [ ] Perfis de IA **desligados** (nenhum `YUI_IA_PERFIS`), `YUI_MOTOR_AGENTE` no padrão. O perfil privado depende do teste real do cabeçalho e **não** entra nesta ativação.

## 3. O roteiro (tempo estimado: 50 a 60 min com tudo certo)

### 3.1 Commit e push com a chave **desligada** (nada muda na produção por si só)
Só com o pedido do Braga. Os arquivos novos e alterados das etapas 1 a 10 entram em commits por tema (o plano pronto está em `logs\ativacao\00-commits.txt`); **sem** `Co-Authored-By`. **Decisão do Braga (18/11/2026): os documentos novos de trabalho (contexto, relatórios das etapas, propostas e este plano) NÃO entram no commit**, porque o repositório é público; eles estão em `.git/info/exclude` (só neste PC) e o `docs/README.md` também fica de fora. Entram só os docs que já existiam e descrevem funções e variáveis (`docs/content_pt/*` e a especificação do motor de políticas). Antes: `git status` sem nada de `secrets/`, `logs/`, `.env` ou bancos (o `.gitignore` cobre), `npm run test:docssync`. O push em `main` não muda a Yui sozinho: o atualizador só roda às 04:00 ou quando for iniciado à mão. **Se o piloto mudou o app**, rodar `npm run painel:build` em `apps/yui-app` **antes** do commit: a pasta `painel-web` é o build versionado que o atualizador leva ao notebook (o `YuiWebApp` serve ela nas portas 80 e 8081), e o teste `painel-build` confere que ela está em dia.

### 3.2 Atualizar o atualizador em `C:\Tools` (com backup)
Copiar o `scripts\atualizar-yui.ps1` novo para `C:\Tools\atualizar-yui.ps1`, **guardando antes** o atual como `C:\Tools\atualizar-yui.ps1.bak-<data>`, e conferir o hash depois. É ele que sabe testar e conferir os **dois** processos. O `supervisor-yui.ps1` (da `YuiWatchdog`) roda de `C:\Yui\scripts` e chega pelo deploy.

### 3.3 Deploy com a chave desligada
`Start-ScheduledTask YuiAtualizar` e acompanhar `C:\Tools\atualizar-yui.log` até "OK: Yui rodando na versão <nova>". O atualizador testa a subida do código novo antes de aplicar e **volta o código anterior** sozinho se a Yui não subir. Conferir `/v1/health`. A Yui continua em processo único, igual a hoje. O painel web do app (pasta `painel-web`) só muda se for reconstruído e implantado: decisão à parte, depois do piloto.

### 3.4 A virada para os dois processos (em dois passos, condição da Liz)
**Passo A, com a chave ainda desligada.** Os scripts prontos estão em `logs\ativacao\` (fora do git): `03a-trocar-tarefa-chave-desligada.ps1`.
1. Simulação do `tarefa-dois-processos.ps1` (mostra a ação atual e a nova).
2. Com o OK: `-Aplicar` (guarda o XML da tarefa em `C:\Tools\supervisor\YuiBot-<data>.xml`; troca só a ação para `src/supervisor.js`).
3. `Stop-ScheduledTask YuiBot`, esperar a tarefa sair e conferir que **não sobrou** `node` da Yui (sem matar PID achado em varredura: se sobrar, o script para e avisa), `Start-ScheduledTask YuiBot`. Com a chave desligada o supervisor roda o modo único, igual ao de hoje.
4. Conferir (`04-conferir.ps1`): supervisor e bot de pé, a Yui responde, nenhuma instância concorrente.

**Passo B, só depois de o A estar confirmado:** `03b-ligar-chave-dois-processos.ps1`.
5. Com o OK: **descomentar** a linha `# YUI_CEREBRO_EXTERNO=true` do `.env` de `C:\Yui`. Ela já está lá, comentada (desligada), com as outras chaves novas e o `YUI_OWNER_ID` ativo: o Braga pediu e o `.env` foi atualizado em 18/11/2026 (backup `C:\Yui\.env.bak-20261118-173132`, conteúdo antigo conferido byte a byte; relógio do notebook). O script faz um backup novo do `.env` antes. Nada é lido nem mostrado.
6. Parar e iniciar a `YuiBot` pela tarefa (mesma regra), conferir de novo (`04-conferir.ps1`).

### 3.5 Conferência na hora (o Braga participa)
- `C:\Yui\logs\supervisor.log`: "cérebro pronto" e "bot: pronto em X s"; `/v1/health` com `cerebro.bot = true`.
- Pelo Discord de verdade: uma DM para a Yui, uma menção num servidor, um `/yui`, uma pergunta que exija pesquisa e um **lembrete de teste** (chega uma vez só). Pelo app: aba Status com o estado geral.
- Conferir que a Yui responde **uma vez** cada mensagem e que a memória livre do notebook segue acima de 400 MB.

### 3.6 Observação
30 minutos olhando `supervisor.log`, a saúde e a memória (laço do §11 B da etapa 4). O critério de longo prazo do desenho: 7 dias sem intervenção antes de aposentar o processo único.

## 4. Rollback (o tempo é medido no ensaio, não presumido)

A condição da Liz: o rollback restaura o **modo anterior**, não só a chave. O `logs\ativacao\99-rollback.ps1` faz, nesta ordem: (1) `YUI_CEREBRO_EXTERNO=false`; (2) para a `YuiBot` pela tarefa e confere que **não ficou processo órfão**; (3) volta a ação da tarefa para o processo único (`tarefa-dois-processos.ps1 -Modo unico -Aplicar`); (4) inicia a tarefa e espera a saúde; (5) lista os processos da Yui e o tempo total. Depois, conferir que a memória e os lembretes continuam íntegros. O ensaio é feito na pasta isolada do notebook antes da ativação.
Se o problema for o **código** novo: o atualizador mantém o backup do código anterior em `C:\Yui-backup` e volta sozinho se a subida falhar.

## 5. Critérios para abortar e voltar (qualquer um)

- o bot não fica pronto em 4 minutos, ou `/v1/health` falha;
- memória livre do notebook abaixo de 400 MB por mais de 5 minutos;
- mais de 2 religadas do supervisor em 10 minutos;
- qualquer resposta ou lembrete **em dobro**, ou qualquer mensagem do Braga sem resposta;
- cérebro e bot **disputando o mesmo banco** ou outro recurso exclusivo (a trava do dono) (acréscimo da Liz);
- falha de **autenticação ou de comunicação** entre os dois processos (o canal local) (acréscimo da Liz);
- o diagnóstico indicando **divergência** de estado, de cota ou de dono da memória (acréscimo da Liz);
- o Braga mandar parar.

## 5.1 Escopo fechado pelo Braga (18/11/2026): só a separação

Nenhuma função nova entra na ativação de hoje. **Fica de fora, para depois da ativação:** o clima como ferramenta própria, a pesquisa por intenção no chat (hoje a pesquisa automática só dispara com palavra-gatilho), o carregador de skills, a integração com Gmail, Agenda e Tarefas e o resumo diário ampliado. O que vai no commit além da separação em si já está **desligado ou inerte** (perfis de IA sem configuração, Motor 1 recusado, reutilização de busca cancelada sem chamador, busca do app ainda desligada), mais duas peças de **operação dos dois processos** no app: a aba Status com o diagnóstico (só leitura, só o dono) e o "Reiniciar a Yui" que reinicia o cérebro e o bot pelo supervisor. O texto de "pesquisa indisponível" também mudou (só aparece quando a pesquisa falha).

## 6. O que NÃO foi provado (dito com franqueza)

- Todos os testes usaram Discord, IA e busca **falsos**. A primeira vez com Discord, IA e busca de verdade em dois processos é a própria ativação: por isso o Braga presente, o rollback pronto e a observação.
- O notebook (i7-4500U, 4 GB, HDD) foi medido com carga leve e falsa: 294 MB de memória privada somados, CPU baixa, RAM livre mínima de 1002 MB, 120 minutos sem queda de serviço. Não cobre IA local nem Whisper.
- O perfil privado de IA continua **desligado** (falta o teste real do cabeçalho do OmniRoute com combo e chave de teste).
- A reutilização de busca cancelada fica inerte até alguém cancelar com a razão "dono".
