# Relatório da etapa 17: preparo dos itens 6 e 7 (novos canais, agente de código, IA local e máquina nova)

> **PRIVADO** (fica fora do Git). 19/11/2026. **Nada foi ligado**: tudo nasce desligado por chave, sem efeito para quem não ligar, e nenhum arquivo de produção carrega os módulos novos. Sem commit, push, deploy nem SSH; nada tocado no notebook, em `C:\Yui`, no `.env` real, nos bancos reais, em `secrets/` nem em `sources/`.

## 1. O que foi feito

**Item 6 (canais)**

- `src/core/canais/contrato.js`: o contrato único canal <-> cérebro (§4.1): lista fechada de canais, pedido e resposta com validação estrita, tabela de tamanho e estilo por canal, teto de papel por canal. **Sem nenhum import.** O papel nunca vem do pedido.
- `src/core/canais/estilo.js`: `ajustarTextoAoCanal` (YouTube: 200 caracteres, uma ideia, sem lista, sem link, sem Markdown).
- `src/adaptadores/youtube/` (`link`, `estado`, `cota`, `fala`, `api`, `adaptador`, `index`): o esqueleto desligado do bot de YouTube Live, em funções puras e injetáveis, testado contra um servidor falso em loopback. Chave `YUI_YOUTUBE_LIVE`.
- `persona/yui-youtube.md` (novo) e uma edição aditiva em `src/core/persona.js` (`personaDoCanalTexto`, `youtubeRulesText`, `YOUTUBE_PERSONA_FALLBACK`): +40 linhas, nada existente mudou; os arquivos de persona existentes não foram tocados.
- `docs/arquitetura/CANAIS_NOVOS.md` (privado): o contrato, a máquina de estados, as regras de fala, a cota, o que falta para ligar e o desenho do programa no PC (só o contrato, nenhum código de cliente).

**Item 7 (agente de código, IA local, máquina nova)**

- `src/core/dev/tarefas.js`: a máquina de estados das tarefas do Yui Dev, as regras da Fase 4 como validações e o formato do pacote de revisão. Só funções puras; `executarTarefa` devolve "não implementado". Chave `YUI_DEV_TAREFAS` (e `YUI_DEV_ENABLED`). Os outros arquivos de `src/core/dev/` não foram tocados (só importados: `terminalSanitizer`, `policy`, `workspace-fs`).
- `scripts/sonda-hardware.mjs` (`npm run sonda:hardware`): só leitura, sem rede; CPU, RAM, GPU/VRAM, disco e a recomendação por faixa (estimativas).
- `src/core/ai/local.js`: o ponto de ligação do perfil `local` (`YUI_IA_LOCAL_URL`, vazio = desligado). `perfis.js` **não foi alterado** e o perfil `local` continua reservado e recusado.
- `docs/historico/PREPARO_ITEM_7.md` (privado): o plano para ligar depois.

**Documentação pública mínima:** seção 12 em `docs/content_pt/ENVIRONMENT.md` (as três chaves) e a seção 9 em `docs/content_pt/CODIGO.md` (tarefas). Sem nomes pessoais.

**Testes e registro:** `package.json` (5 scripts de teste e `sonda:hardware`), `scripts/run-ci.mjs` (5 suítes), `README_TESTES.md` (a lista e a tabela).

## 2. Arquivos

**Novos:** `src/core/canais/{contrato,estilo}.js`; `src/adaptadores/youtube/{index,adaptador,api,cota,estado,fala,link}.js`; `persona/yui-youtube.md`; `src/core/dev/tarefas.js`; `src/core/ai/local.js`; `scripts/sonda-hardware.mjs`; `tests/{test-canais-contrato,test-youtube-adaptador,test-dev-tarefas,test-sonda-hardware,test-ia-local}.js`; `tests/helpers/youtubeFalso.js`; `docs/arquitetura/CANAIS_NOVOS.md`; `docs/historico/PREPARO_ITEM_7.md`; este relatório.

**Alterados (edições mínimas e aditivas):** `src/core/persona.js` (+40), `package.json` (+6), `scripts/run-ci.mjs` (+8), `README_TESTES.md` (+10), `docs/content_pt/ENVIRONMENT.md` (+13), `docs/content_pt/CODIGO.md` (+16). Fim de linha: os seis continuam CRLF puro (o `sed` do Git Bash tirou o CR de dois deles no meio do caminho; foram reconvertidos e o `git diff --stat` mostra só as linhas acrescentadas). Os novos estão em LF puro.

**Não tocados:** `src/cerebro/*`, `src/core/skills/*`, `src/services/tts/*`, `src/core/tools/*`, `src/integrations/*`, `src/core/ai/{perfis,rotaPerfil,manager}.js`, `src/core/diagnostico.js`, `llmHandler.js`, `mcpToolPanelHandler.js`, `mcp_tools.json`, `soak-dois-processos.mjs`.

## 3. Verificações

| Verificação | Resultado |
|---|---|
| `test:canais` | 29/29 |
| `test:canalyoutube` | 51/51 |
| `test:devtarefas` | 37/37 |
| `test:sondahardware` | 14/14 |
| `test:ialocal` | 15/15 |
| `test:persona` (o existente, depois da edição do `persona.js`) | 22/22 |
| `test:importgraph`, `test:cobertura-bloqueio` | 17/17 e 12/12 |
| `test:docssync` | 14/14 |
| `npm run test:ci` (padrão) | CI_PADRAO |
| `npm run test:ci` com `YUI_DB_NATIVE=*` | CI_NATIVO |
| `npm run test:tts-ia` | TTS_IA |
| `npx tsc --noEmit` (`apps/yui-app`) | TSC |
| Conferidor de fim de linha | `MISTOS: 0` |
| Sobras (processos, pastas temporárias, junção) | SOBRAS |

A sonda de hardware também foi rodada **uma vez de verdade** neste PC (só leitura, sem rede): i5-11300H (4 núcleos, 8 lógicos), 23,8 GB de RAM, GTX 1650 de 4 GB (VRAM pelo `nvidia-smi`); recomendação: **modelos pequenos locais, só na CPU, devagar**. O PowerShell levou uns 20 s para responder neste PC ocupado, então o prazo da leitura é de 60 s.

## 4. Mutações (24, uma por vez, no código de produção)

Cada uma foi aplicada, rodou o teste indicado, e o arquivo foi restaurado **byte a byte** (SHA-256 conferido igual). **Todas foram pegas**, as cinco pedidas incluídas:

| # | Mutação | Pega |
|---|---|---|
| M1 | **papel vindo do pedido aceito** (`papel`, `role`, `dono`, `owner` viram campos aceitos) | `test:canais` |
| M2 | **canal fora da lista aceito** | `test:canais` |
| M3a/b/c | **resposta do YouTube acima de 200 caracteres** (limite do contrato 200 -> 2000; adaptador envia sem ajustar; cliente sem a última barreira) | `test:canais`, `test:canalyoutube` |
| M4 / M4b | **tarefa trabalhando na `main`** (branch protegida aceita; worktree na pasta do projeto aceito) | `test:devtarefas` (7 e 1 testes) |
| M5 / M5b | **perfil `local` ficando ativo** (a constante do ponto de ligação; e, em `perfis.js`, `perfisAtivos` sem a exclusão do `local` e `habilitado` sem a reserva) | `test:ialocal` |
| M6 | limite de mensagens por minuto removido | `test:canalyoutube` |
| M7 | cota de unidades nunca barra | `test:canalyoutube` |
| M8 | filtro de "ordem" do chat removido (o chat viraria comando) | `test:canalyoutube` |
| M9 | qualquer um manda a Yui entrar na live | `test:canalyoutube` |
| M10 | resposta com ação executada no YouTube | `test:canalyoutube` |
| M11 | push com força aceito | `test:devtarefas` |
| M12 | diff sem limite de tamanho | `test:devtarefas` |
| M13 | cliente aceita qualquer endereço base (o token iria para fora) | `test:canalyoutube` |
| M14 | IA local testa mesmo com a chave vazia | `test:ialocal` |
| M15 | cliente segue redirecionamento | `test:canalyoutube` |
| M16 | recomendação: 8 GB de VRAM já é a faixa média | `test:sondahardware` |
| M17 | aprovar/criar tarefa sem ser o dono | `test:devtarefas` |
| M18 | teto de papel do YouTube removido (o dono vira dono no chat) | `test:canais` |
| M19 / M20 | `sair` no meio de uma espera quebra o adaptador / não é percebido | `test:canalyoutube` |

Duas mutações **escaparam na primeira rodada e os testes foram endurecidos**: a M7 travava o teste num laço infinito (agora o laço é limitado e o teste falha limpo) e a M15 passava porque o redirecionamento apontava para uma porta sem servidor (agora aponta para o próprio servidor falso, e a segunda requisição apareceria no registro).

## 5. Coisas achadas no caminho (e corrigidas antes de entregar)

- O `entrar`/`passo` do adaptador quebravam com `TypeError` se o dono mandasse **sair no meio de uma espera** (procurando o chat, lendo a página, esperando o cérebro). Corrigido com uma conferência da live depois de cada espera (3 casos no teste).
- `validarBranch` aceitava um nome com quebra de linha (limpava o espaço); agora só reconhece `main` com espaço para **recusar**, e um nome com espaço nunca vira nome de branch da tarefa.
- `git checkout main` era **permitido** numa tarefa cuja branch tivesse sido trocada para `main` (a "branch da tarefa" era a própria `main`); agora todo `git` que muda algo exige uma branch própria válida.
- `git branch nova` passava como consulta; agora `git branch` só lista.
- Texto que não é string vindo do cérebro (`{ texto: 42 }`) virava "42" no chat; agora é descartado.

## 6. Riscos e o que NÃO foi verificado (com franqueza)

- **Nada rodou contra o YouTube de verdade.** Os custos da cota (1, 5 e 20 unidades) e as razões de erro da API (`liveChatEnded`, `quotaExceeded`, `rateLimitExceeded`, `forbidden`...) vêm do que o dono conhece e **não foram conferidos na documentação oficial**. Precisam ser conferidos antes de ligar.
- **Sem a primeira live real não se sabe** se a Yui é banida por parecer spam (risco da §7.3 da proposta), nem se o contador local de unidades bate com o painel do Google.
- **Os valores das regras de fala** (6 por minuto, 5 min entre comentários, teto de 12, chat ativo = 3 mensagens de 2 pessoas em 2 min) são **sugestões minhas**, não decisões do dono (§10, item 2).
- O filtro de mensagens do chat (link, ofensa, ordem) é uma **primeira barreira com lista curta**, não moderação. A barreira de verdade (lista fechada de ferramentas no cérebro para a origem `YOUTUBE_LIVE` e o motor de políticas) **não existe ainda**: é um pré-requisito para ligar.
- A matriz de permissões não ganhou a origem `YOUTUBE_LIVE` (fora do escopo; `src/core/security/*` não foi tocado).
- O contrato **não tem** um tipo de pedido "por iniciativa" para o comentário espontâneo: o `puxarAssunto` é uma extensão do adaptador (decisão em aberto, anotada em `CANAIS_NOVOS.md` §3.6).
- **Tarefas do Yui Dev:** o que a Yui escreve ela executa ao rodar os testes (`npm test` roda o código novo): a política de comandos não impede isso, a defesa é o isolamento do executor (worktree, ambiente sem segredos, sem rede de saída, prazo), que **ainda não existe e precisa estar pronto antes de ligar**. O alerta de `package.json` alterado chega no pacote, depois da execução. `npm run test:*` está como `allow` (é o trabalho de testar); decisão da revisora se prefere `ask` quando a tarefa alterou os scripts do `package.json`.
- A conferência do worktree é só de **caminho** (sem tocar o disco): o executor ainda precisa conferir o `realpath` (links simbólicos).
- A sonda de hardware: as faixas são **estimativas**; a RAM livre muda o tempo todo (entra só como aviso); o `AdapterRAM` do Windows trava em ~4 GB (o `nvidia-smi` corrige só para NVIDIA; placa AMD/Intel Arc grande fica subestimada, com aviso).
- A IA local ainda **não aparece no diagnóstico** (`src/core/diagnostico.js` não foi tocado): `diagnosticoDaIaLocal` já devolve o formato certo para a hora de ligar.
- O `YUI_DEV_TAREFAS` só vale com o módulo de código (`YUI_DEV_ENABLED`) ligado; a documentação pública diz isso.

## 7. Decisões

**Para a Liz (revisora):**

1. O contrato ficou com **uma lista fechada de capacidades por canal** (e não só o prefixo). Concorda, ou prefere aberta com prefixo?
2. `limitarPapel` aplica o teto por canal (YouTube = público) **sobre** o papel que o cérebro decidiu em `permissions.js`; confirmar que é assim que o cérebro deve usá-lo, em vez de uma regra nova dentro de `permissions.js`.
3. `npm run test:*` como `allow` nas tarefas: aceitar, ou exigir `ask` quando os scripts do `package.json` foram alterados pela própria tarefa?
4. O `puxarAssunto`: segundo tipo de pedido do contrato, ou evento que o cérebro empurra pelo canal local?
5. O worktree em `<projeto>/.yui/worktrees/<id>` (dentro do projeto, ignorado pelo Git) ou numa pasta irmã fora dele?

**Para o Braga (dono):**

1. Valores das regras de fala no YouTube (intervalo entre comentários, teto por live, mensagens por minuto) e o **mínimo de leitura de 10 s** (uma live de 4 h a cada 6 s gastaria 12.001 unidades: mais que o dia inteiro).
2. Criar o canal da Yui no YouTube e o projeto Google com OAuth (passo seu).
3. Quais ferramentas de leitura entram no YouTube (§10, item 3).
4. A forma do programa no PC (§10, item 5).
5. Quando medir modelos locais e decidir a máquina nova (a sonda já mostra: este PC fica na faixa dos modelos pequenos, só na CPU).

## 8. Caminho do worktree

`D:\Projetos\Yui\.claude\worktrees\agent-a9c463a0698a28946` (nada commitado; o coordenador junta).
