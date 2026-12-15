# Laboratório: cópia na hora, testes no PC e limpeza automática

Data: 14/12/2026. Situação: **plano, nada implementado.** Precisa do OK do Braga e da revisão da Liz, porque mexe no isolamento do laboratório.

Pedido do Braga (14/12): "tem como ela poder copiar um projeto da produção quando for analisar, fazer os testes, ao aplicar, ela remover do laboratório? pois um projeto sempre no laboratório, posso acabar com o projeto até triplicado".

Plano anterior: `docs/fases/PLANO_LABORATORIO_YUI_2026-11-30.md` (decisões de 30/11). Este plano não muda aquelas decisões: o laboratório continua sem rodar comandos, e testar e aplicar continua no PC.

---

## 1. Como é hoje

- **Cópia:** manual. O `scripts/laboratorio/copiar-para-lab.mjs` monta a cópia filtrada e um script de administrador a coloca em `C:\YuiLab\projetos\<nome>`. Ela fica lá até alguém apagar como administrador.
- **O que a cópia leva:** os arquivos do `git ls-files`, sem histórico do git, `node_modules`, build, mídias, arquivos acima de 5 MB e nada que tenha segredo. Exemplo: o braga-boost lá dentro tem 35 arquivos.
- **O laboratório (worker, conta YuiLab):** aceita uma lista fechada de 8 operações: `projetos`, `listar`, `ler`, `buscar`, `editar`, `prepararProposta`, `voltarABase` e `estado`. Ele não recebe cópia nova e não apaga nada.
- **Aplicar:** o Desktop cria uma cópia de trabalho do git ao lado do projeto (`<projeto>-yui-lab-<id>`, ramo `yui-lab/<id>`). Ela divide o histórico com o original, então só os arquivos se repetem. O Desktop não roda testes e não remove essa pasta.
- **Ciclo da madrugada:** escolhe um projeto que está na pasta do laboratório. Está desligado.
- **Propostas:** ficam em `database/lab-propostas/<id>.json`, com o estado `aberta`, `aplicada` ou `descartada`.
- **Fila entre a Yui e o laboratório:** cada pedido tem no máximo 6 MB.

---

## 2. Etapa 0: o disco D: está aberto para a conta do laboratório

**FEITA em 14/12 (~16:50):** o Braga rodou o script. A regra levou 4,5 minutos para chegar a todo o disco, sem erro. O teste de isolamento passou inteiro, com as 5 verificações novas do D: recusadas, e o laboratório continua respondendo (conferido na auditoria às 17:03). Falta só levar as 5 verificações para o teste oficial, num PR.

Achado ao preparar este plano (14/12):

- A raiz `D:\` dá "Modificar" para **Usuários autenticados**, que é o padrão do Windows. A conta YuiLab é um deles.
- Assim, a YuiLab pode **ler e alterar** quase todas as pastas do D:, como `Projetos` (inclusive o `.env` de `D:\Projetos\Yui`), `YuiBackup`, `YuiReserva`, `Backups`, `Obsidian`, `YuiConhecimento`, `Orion-transferencia` e `Marketing Empresa`.
- Estão fechadas, com permissão própria: `Yui-neon`, `Yui-neon-estado`, `Yui-neon-backup`, `YuiMigracao` e `YuiBateria`. `G:`, `Y:` e `Z:` são só do Braga.
- **Por que o teste de isolamento deu 100%:** ele confere a pasta da Yui, o `.env`, os segredos, o banco, os logs, o estado, `C:\Tools`, o git e a rede, mas não confere o resto do D:. Quando o laboratório foi desenhado, ele ficaria no notebook, onde não havia projetos. Ao vir para o Neon (12/12), ficou no mesmo PC dos projetos.
- **Risco hoje:** baixo na prática, porque o worker não roda comandos e só trabalha dentro da raiz dele, com regra de caminho estrita. Mas a promessa "sem leitura dos segredos" só vale de verdade com a conta fechada.
- **Correção:** negar a conta YuiLab no `D:\` inteiro. O laboratório não usa nada do D:, porque tudo dele fica em `C:\YuiLab`. O perfil da conta (`C:\Users\YuiLab`) e a pasta temporária também ficam no C: (conferido em 14/12, a pedido da Asuna).
  - Comando (administrador): `icacls D:\ /deny "YuiLab:(OI)(CI)F"`.
  - O Windows reescreve a permissão de cada arquivo que herda da raiz. Em um disco cheio isso pode levar muitos minutos e usa bastante disco. Por isso o script conta os arquivos antes, roda em prioridade baixa e de preferência fora do horário de uso.
  - O teste de isolamento ganha 5 itens que têm de falhar: listar a raiz `D:\`, listar `D:\Projetos`, ler `D:\Projetos\Yui\.env`, escrever em `D:\Projetos` e listar `D:\YuiBackup`.
  - Scripts prontos (14/12): `D:\YuiLabEntrada\fechar-d-para-o-laboratorio.ps1` (fecha, confere e roda o teste) e `D:\YuiLabEntrada\testar-isolamento-com-D.ps1` (cópia do teste com os 5 itens; a versão definitiva entra no repositório num PR).
- Esta etapa vale **com ou sem** o resto do plano, e é pré-requisito dele, porque a cópia na hora traz projetos do D: para o laboratório.

---

## 3. O que muda

### 3.1 Cópia na hora

- **Quem copia:** o Yui Desktop, que roda na conta do Braga e já lê `D:\Projetos`. O servidor da Yui e o laboratório nunca leem a pasta do projeto. Depois da Etapa 0, o laboratório nem consegue.
- **Filtro:** o mesmo de hoje: `git ls-files -co --exclude-standard`, as exclusões fixas, a busca de segredos e a revarredura.
  - A fonte única continua sendo o repositório da Yui (`src/core/laboratorio/exclusoes.js` e `detectorCopia.js`).
  - O Desktop leva uma cópia dessas regras, com um teste que confere se são iguais às da Yui.
  - O servidor passa o detector de novo antes de entregar ao laboratório. Na dúvida, o arquivo fica fora.
- **Envio:** em partes, pela API do Desktop (token de aparelho) e pela fila (partes de até ~3 MB, abaixo do teto de 6 MB). O laboratório ganha uma operação nova, `receberCopia`, em 3 passos:
  1. `abrir`: nome do projeto, lista de arquivos com tamanho e SHA-256 e o commit de origem;
  2. `parte`: um arquivo ou um pedaço dele;
  3. `fechar`: confere tudo pelo SHA-256, cria o git novo com a base e o `lab-manifesto.json`, e troca a cópia antiga pela nova com um rename.
  - Nada de `.tar` ou `.zip`, para não haver descompactador nem link. Os caminhos seguem as mesmas regras do `editar`.
  - Tudo chega numa pasta de estágio. Se o envio parar no meio (o Desktop fechou ou perdeu a conexão), o estágio é apagado depois de 2 horas sem parte nova, e a cópia antiga continua valendo.
- **Limites (chaves):** até 100 MB por cópia filtrada, até 5.000 arquivos e até 3 cópias temporárias ao mesmo tempo.
- **Por onde se pede (funções também pelo chat):**
  - na tela Laboratório do Desktop, botão "Levar ao laboratório", com a lista dos projetos cadastrados no Desktop;
  - na conversa do Desktop, no modo Agente: ferramenta local nova `yui_lab_trazer`. Para um projeto em `D:\Projetos` ela é automática, igual à leitura;
  - pela DM (segunda fase): se o Desktop do Neon estiver conectado, a Yui deixa um pedido de cópia que o Desktop executa. Até lá, a Yui responde que a cópia precisa do Desktop.
- **Cópia desatualizada:** se o projeto mudou desde a cópia (o commit de origem é outro) e não há proposta aberta, a cópia é trocada sozinha. Se há proposta aberta, a Yui pergunta.

### 3.2 Testes no PC, depois de aplicar

- O laboratório continua sem rodar nada (decisão de 30/11).
- Em "Aplicar em ramo novo", o Desktop roda os testes do projeto **na pasta do ramo novo**. O resultado (quantos passaram e o fim da saída) aparece na tela Laboratório e no aviso.
- **Qual comando:** o do cadastro do projeto (campo novo "comando de teste"). Sem cadastro, o Desktop só reconhece Node: `npm test`, quando o `package.json` tem o script `test`. Se não houver comando, ele avisa e não roda.
- **Nunca instala nada** (nem `npm install`, nem `npm ci`). Se o projeto usa dependências, o `node_modules` do original é ligado na pasta do ramo novo por uma junção. Antes de remover a pasta, a junção é desligada com `rmdir`, que tira só o link.
- **Neon é produção:** prioridade baixa, um teste por vez, prazo de 5 minutos e saída cortada.
- **Ponto para a Liz:** o teste roda código escrito pela Yui, na conta do Braga. Opções:
  - **A.** Roda junto do "Aplicar", porque o Braga já viu o diff.
  - **B.** Botão "Rodar testes" separado.
  - **C.** Igual à A, mas vira B quando a proposta mexe no `package.json`, em lockfiles (`package-lock.json`, `pnpm-lock.yaml` e parecidos), em scripts de teste, na configuração de build ou na do executor de testes e do ambiente.
  - Recomendação: **C** (a Asuna concorda).
- **Sem processo pendurado:** os testes rodam sem modo interativo nem modo de observação (`CI=true`, nada de `--watch`) e com o prazo de 5 minutos.

### 3.3 Limpeza automática

- **Cópia no laboratório:** cada projeto ganha um modo.
  - **Fixo:** fica, para o ciclo da madrugada.
  - **Temporário:** é o padrão das cópias feitas na hora. Sai quando a última proposta aberta dele é aplicada ou descartada e não há análise em andamento. Também sai depois de 7 dias sem atividade, contados da última cópia, análise ou proposta. Com proposta aberta, nunca sai sozinha: no fim do prazo, a Yui avisa na DM e espera.
  - Operação nova no laboratório: `removerCopia`. Ela só apaga a pasta inteira de um projeto, dentro da raiz, depois de conferir o manifesto e a ausência de links. Primeiro renomeia a pasta para uma área de lixo interna e depois apaga.
- **Pasta do ramo novo:** botão "Remover pasta do ramo" na proposta aplicada. Ele:
  - desliga a junção do `node_modules`;
  - faz `git worktree remove`, que recusa se houver mudança não salva, a não ser que o Braga confirme;
  - apaga o ramo só se ele já foi juntado (`git branch -d`).
  - O Desktop continua sem fazer merge nem push.
- **Histórico:** a proposta continua guardada (aplicada ou descartada, o ramo e o resultado do teste). Só a cópia some.
- **Resultado:** durante o trabalho, até 3 versões do projeto. No fim, só o original.

### 3.4 Tela Laboratório

- Lista das cópias, com tamanho, modo (fixo ou temporário), data e o aviso "o projeto mudou desde a cópia".
- Botões: "Levar ao laboratório", "Atualizar cópia" e "Tirar do laboratório".

---

## 4. Chaves (todas nascem desligadas)

| Chave | Padrão | Para quê |
|---|---|---|
| `YUI_LAB_COPIA_NA_HORA` | `false` | Aceitar cópias enviadas pelo Desktop |
| `YUI_LAB_LIMPEZA` | `false` | Apagar sozinha as cópias temporárias |
| `YUI_LAB_LIMPEZA_DIAS` | `7` | Prazo da cópia temporária sem proposta aberta |
| `YUI_LAB_COPIA_MAX_MB` | `100` | Tamanho máximo de uma cópia filtrada |
| `YUI_LAB_COPIAS_TEMPORARIAS_MAX` | `3` | Quantas cópias temporárias ao mesmo tempo |
| Desktop: "Rodar os testes ao aplicar" | desligado | Testes depois de aplicar |

Chave nova no catálogo do painel: atualizar também o `valoresLogic.ts`, a contagem do `painel-v2-etapa5` e rodar o `painel:build` no app, senão a CI do app reprova.

---

## 5. Etapas (um PR por frente, nesta ordem)

0. **Fechar o D: para a YuiLab** e acrescentar os 5 itens ao teste de isolamento. Script de administrador, que o Braga roda. Muda o sistema, então só com o OK dele.
1. **PR A (Yui):**
   - `receberCopia` e `removerCopia` no laboratório e na fila;
   - rotas do Desktop para enviar a cópia em partes e para tirar do laboratório;
   - limpeza automática e as chaves;
   - testes isolados, sem rede;
   - teste de isolamento atualizado: `receberCopia` não grava fora da raiz e `removerCopia` não apaga fora dela nem segue junção.
   - Revisão da Liz. Publicar só com o OK do Braga.
2. **PR B (Yui Desktop):**
   - filtro com teste de igualdade;
   - botão e ferramenta `yui_lab_trazer`;
   - testes depois de aplicar;
   - botão "Remover pasta do ramo";
   - tela com tamanhos e modos.
   - Instalador. Push só com o OK do Braga.
3. **Depois:** pedido de cópia pela DM, por meio do Desktop conectado.

Na fila geral, isto entra no passo "laboratório com projetos reais" da ordem da Asuna, sem passar na frente de correções críticas abertas.

Ordem sugerida pela Asuna (14/12): a Etapa 0 já, por ser segurança. Depois, a fila de estabilização (Orion, as 14 cópias de trabalho, NVIDIA e o veredito do interpretador em 19/12). Com PRs liberados: primeiro o do teste oficial de isolamento com os 5 itens do D:, depois o corte do excesso de "sim CÓDIGO", e por fim este plano (PR A e depois PR B).

---

## 6. Testes novos (CI, sem rede)

- `receberCopia`:
  - estágio incompleto é apagado depois do prazo, e a cópia antiga continua valendo;
  - recusa caminho com `..`, absoluto, `:`, nome reservado ou `.git`;
  - recusa parte com SHA-256 errado, arquivo fora da lista e cópia acima do limite;
  - o `fechar` só troca a cópia se tudo bate;
  - interrompida no meio, volta ao estado anterior.
- `removerCopia`: só apaga pasta de projeto dentro da raiz, recusa link e junção, e não apaga cópia com proposta aberta.
- Limpeza: cópia temporária sai depois de aplicar ou descartar a última proposta, e depois do prazo. Cópia fixa nunca sai sozinha.
- Desktop:
  - o filtro é igual ao da Yui;
  - a junção do `node_modules` é desligada antes de remover a pasta, e o `node_modules` original continua intacto;
  - o teste roda com prazo e prioridade baixa;
  - a opção C pede o clique quando a proposta mexe no `package.json`.

---

## 7. Riscos

| Risco | Como fica coberto |
|---|---|
| O laboratório passa a receber arquivos de fora e a apagar | Lista fechada, partes conferidas por SHA-256, só dentro da raiz, sem link, troca por rename, diário de recuperação |
| Filtro em dois lugares divergir | Teste de igualdade e segunda passada do detector no servidor |
| Teste roda código da proposta na conta do Braga | Opção C, prioridade baixa e prazo |
| Remover a pasta do ramo apagar o `node_modules` original | Desligar a junção com `rmdir` antes, coberto por teste |
| Carga no Neon | Cópia e testes em prioridade baixa, um por vez |
| Espaço | Limites de tamanho e de quantidade, limpeza automática |

---

## 8. Perguntas para o Braga

1. Fazer a Etapa 0 (fechar o D: para a YuiLab) já, mesmo antes do resto?
2. O braga-boost fica fixo ou vira temporário?
3. Testes depois de aplicar: opção A, B ou C?
4. Os limites servem (100 MB por cópia, 3 temporárias, 7 dias)?
5. O pedido pela DM entra agora ou numa segunda fase?

## 9. Pontos para a Liz

- A Etapa 0 e os 5 itens novos do teste de isolamento.
- O laboratório ganhar `receberCopia` e `removerCopia`.
- As regras do filtro em dois lugares.
- Testes rodando código da proposta na conta do Braga (opções A, B e C).
- A junção do `node_modules` na pasta do ramo novo.

## 10. Tempo

Pelas durações medidas nas rodadas anteriores. O risco fica à parte, porque a revisão da Liz pode pedir mudanças.

| Etapa | Tempo |
|---|---|
| Etapa 0 | ~10 min para o script, mais o tempo de o Windows reescrever as permissões do D: |
| PR A | agente 12 a 35 min, CI ~41 min, publicar ~2 min |
| PR B | agente 12 a 35 min, CI do app, instalador ~24 min |

---

## 11. Ideia do Braga (14/12, depois do plano): a Yui sugerir um projeto pela manhã

Nas palavras dele: "ela ter uma lista do que tem lá e ela pensar 'vamos testar esse projeto' meio aleatório, de manhã ela fala 'Achei válido testar um projeto novo, e isso aqui parece ser uma boa melhoria, ou correção' talvez ela pegar o que eu faço no dia a dia, e ela indicar um projeto novo, ou uma automação nova."

Como encaixa (rascunho, nada implementado):

- **Depende** deste plano (a cópia na hora) e do ciclo da madrugada ligado.
- **A lista:** só os projetos que o Braga liberar (uma lista de pastas permitidas), nunca o D: inteiro.
- **A escolha:** de madrugada, o ciclo escolhe um projeto da lista, em rodízio para não repetir. Ele pede a cópia na hora ao Desktop do Neon (que precisa estar conectado), analisa e deixa a proposta. No resumo das 08:00, a Yui conta o que achou e por que escolheu aquele projeto.
- **"O que eu faço no dia a dia":** quem conhece a rotina é a Yui principal (memória e conversas). Por desenho, o laboratório não lê nada disso. A Yui principal escolhe o assunto e manda ao laboratório só o nome do projeto e um pedido curto, sem dado pessoal. É a mesma regra do subagente programador do PR 47.
- **Projeto novo ou automação nova:** vira sugestão em texto no resumo da manhã. Nada é criado sem o OK dele.
- **Quando:** como etapa 4, depois do PR B. Precisa da revisão da Liz, porque a lista de projetos liberados amplia o que o laboratório recebe.
