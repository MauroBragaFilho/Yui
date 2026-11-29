# Relatório da etapa 3: cérebro e bot em dois processos (18/11/2026)

O Braga pediu: "pode fazer a separação e testa localmente se está funcionando, mas vai aguardar o meu OK para colocar na produção."

**Situação:** a separação está pronta e testada **localmente**, atrás de uma chave. Nada foi para produção, nada foi commitado e os bancos reais não foram tocados.

O desenho está em [ETAPA3_DONOS_E_CONTRATO.md](../arquitetura/ETAPA3_DONOS_E_CONTRATO.md) (§1–§5), e a implementação na §6 do mesmo documento.

## 1. O que mudou

| Processo | Entrada | O que tem |
|---|---|---|
| **YuiCerebro** | `node src/cerebro.js` | Memória (dona dos 4 bancos `memory-*`), IA pelo Gateway/OmniRoute sem a ponte do bot, API do app, lembretes, relatório matinal, limpeza da memória e canal local (servidor) |
| **YuiBot** | `node src/index.js` com `YUI_CEREBRO_EXTERNO=true` | Discord (comandos, eventos, conversa), motores (GTA, Newswire, YouTube, Twitch, rádio), agendador e os 6 bancos dele; pede a memória e os lembretes ao cérebro pelo canal |

**Sem a chave**, o bot sobe exatamente como antes, num processo só. Isso é o que a produção roda hoje.

## 2. Como foi provado

| Verificação | Resultado |
|---|---|
| `npm run test:ci` no padrão (`sql.js`) | **48/48** (conferido pela Alice, 235 s) |
| `npm run test:ci` com todos os bancos no nativo (`YUI_DB_NATIVE=*`) | **48/48** (conferido pela Alice, 229 s) |
| App (`apps/yui-app`) | **58/58** |
| `test:separacao` (ponta a ponta, processos de verdade, cópia do código, IA falsa, token falso) | 22/22, nos dois motores (~34 s) |
| Grafo de imports (o Core não importa o bot) | 17/17 |

O que a `test:separacao` prova:

- **Cérebro sozinho:** responde `/v1/health` e `/v1/agent` com a persona, sem a ponte do bot.
- **Memória pelo canal:** o dono em DM grava na memória pessoal; um membro em servidor grava na do Discord. O que o bot grava aparece no app. O cérebro remonta o contexto (o bot não escolhe escopo nem papel), recusa plataforma e ID inválidos, e a administração da memória só vale para o dono.
- **Travas de dono:** um segundo cérebro na mesma pasta é recusado (`YUI_DB_OWNER_HELD`). O bot não abre a memória (`YUI_DB_NOT_OWNER`). A trava perdida fecha o banco sem gravar e aparece no relatório de saúde.
- **Lembretes:**
  - saem uma vez só;
  - com o bot fora, ficam pendentes, sem gastar tentativa, e saem quando ele volta;
  - resposta perdida não gera DM repetida (idempotência).
- **Queda e volta:** com o cérebro derrubado, o bot responde "memória indisponível" e segue funcionando. O cérebro volta, retoma a trava do processo morto, o bot reconecta e os dados continuam lá.
- **Subida de verdade do bot** (cópia, token falso):
  - com o cérebro ligado, desligado ou sem a chave, chega ao login;
  - com o contexto por horas ligado, recusa subir, com mensagem clara (pendência 1).

## 3. O que ainda não está separado

1. **Contexto por horas** (`context.read`/`append`) ainda não passa pelo canal. Por isso o bot separado recusa `YUI_CONTEXT_ENABLED=true`.
2. **A conversa do Discord** continua no `llmHandler` do bot (`legacy-chain`). Ou seja, a Yui do Discord ainda não responde pelo cérebro: falta o `chat.turn`. Esse é o passo que realiza o "cérebro único" da visão do Braga.
3. As **listas pessoais** continuam gravadas pelo bot (o cérebro só as lê).
4. **Operação (etapa 5):** duas tarefas agendadas, o atualizador testando as duas entradas e o watchdog cuidando dos dois processos.
5. **Logs:** os dois processos gravam na mesma pasta de logs e dividem a rotação.
6. **Painel no modo separado:** nomes vazios na tela de memória, auditoria só do cérebro, contador e saúde só do cérebro.
7. A idempotência fica na memória do processo: se o bot reiniciar no meio de uma DM, ela pode sair duas vezes.

## 4. Riscos e decisões para a Liz e o Braga

- **Mudanças que valem também no processo único** (a CI e a subida padrão confirmam que o comportamento é o mesmo):
  - a memória passa por uma fachada, síncrona no processo único;
  - `await` nos pontos de chamada;
  - aberturas simultâneas do mesmo banco são compartilhadas;
  - a recusa por dono nunca vai à quarentena;
  - uma linha nova no relatório de saúde.
- **Reinício depois de queda (modo separado):** a trava de um processo morto à força só é retomada depois de ~75 s, que é o prazo de abandono mais um batimento. Um segundo processo vivo é sempre recusado.
- **Política (decidir):** apagar a memória de outra pessoa a partir de uma DM do Discord é classificado de dois jeitos.
  - Pelo canal vira `memory.admin_wipe_user`, que a matriz nega em `enforce`.
  - No processo único passa como `memory.admin_inspect`, que a matriz permite.
  - O certo parece ser `admin_wipe_user` nos dois. Hoje está em `observe`, então só fica registrado.
- **Aborto na saída (já existia):** o bot sai com 0xC0000409 depois de "Falha ao logar" também no processo único, e a CI já tolera isso.

## 5. Revisão da Liz (18/11/2026)

**Etapa 2:** encerrada tecnicamente. O `YUI_DB_NATIVE` continua **fora** da produção. Antes de qualquer migração real, ela exige um procedimento operacional documentado, que está em [PROCEDIMENTO_MIGRACAO_BANCO_NATIVO.md](../guias/PROCEDIMENTO_MIGRACAO_BANCO_NATIVO.md).

**Etapa 3:** aprovada tecnicamente no estado atual, mas **incompleta como cérebro único**. A avaliação dela para cada pendência:

| Pendência | Avaliação |
|---|---|
| `chat.turn` e contexto por horas | precisam migrar |
| Operação dos dois processos | prioridade alta |
| Logs e painel | necessário |
| Idempotência persistente | necessária antes da produção |

**`memory.admin_wipe_user` nos dois modos**, com estas regras:
- só o Braga pode pedir;
- confirmação explícita do usuário-alvo;
- passagem pela política e registro na auditoria;
- nunca a pedido de outro usuário;
- o mesmo comportamento nos dois modos;
- em `enforce`, permitir o dono com confirmação, em vez de negar para todos.

**Próxima rodada** (local e isolada):
1. operação dos dois processos: subida ordenada, desligamento limpo, supervisão, health checks e recuperação;
2. idempotência persistente;
3. atualizador, watchdog e backup cientes dos dois processos;
4. depois o `chat.turn` e o contexto;
5. depois os logs e o painel.

O relatório dessa rodada precisa cobrir:
- subida e encerramento;
- queda de cada processo e dos dois juntos;
- reconexão do WebSocket;
- recusa do segundo cérebro;
- nenhuma mensagem duplicada, também depois de reiniciar;
- o atualizador e o watchdog;
- a RAM e a CPU no ASUS.

A rodada começou em 18/11/2026 e vai virar o `RELATORIO_ETAPA4_OPERACAO.md`.

## 6. Para ir à produção (só com o OK do Braga)

A ordem sugerida:

1. Commit e push só do código, com a chave desligada: nada muda no comportamento.
2. Fechar as pendências 1 e 2 (contexto e `chat.turn`) para o Discord falar pelo cérebro.
3. Fazer a operação (pendência 4).
4. Ligar a chave no notebook, com rollback = desligar a chave e reiniciar.
5. Deixar 7 dias sem intervenção.
