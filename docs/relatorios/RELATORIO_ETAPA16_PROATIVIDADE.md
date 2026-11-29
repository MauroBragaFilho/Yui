# Relatório da etapa 16: a proatividade (monitores "me avisa quando..." e alertas por evento), tudo desligado (19/11/2026)

Pedido (item 5 do roteiro): a Yui hoje só age quando alguém pede; a proatividade que existe é lembretes, relatório matinal e alertas de erro ao dono. Construir, **desligado por padrão**, (1) monitores de busca pedidos pelo dono em conversa, (2) a execução deles pelo cérebro com a disciplina de cota da pesquisa, (3) alertas por evento (disco, memória, internet, religadas do supervisor), (4) as rotas de administração e (5) a documentação pública.

**Situação:** pronto e testado **localmente** (resultados em §6). Nada foi commitado nem foi para a produção; o `.env` real, os bancos reais, `C:\Yui`, `C:\Tools`, `secrets/`, `sources/`, o notebook e a rede de verdade não foram tocados.

## 1. O que mudou (arquivos)

**Novos**

| Arquivo | O que é |
|---|---|
| `src/cerebro/monitores/config.js` | As chaves (`YUI_MONITORES`, `_MS`, `_RESERVA`), os limites fixos (5 ativos, 14 e 60 dias, 60 min a 24 h, 40 registros) e o intervalo de teste |
| `src/cerebro/monitores/pedido.js` | O pedido em português por código: consulta, prazo, listar, cancelar, pausar, retomar (sem IA, sem relógio) |
| `src/cerebro/monitores/assinatura.js` | O hash dos 3 primeiros resultados (título e endereço normalizados) e a limpeza do texto da web (`tituloSeguro`) |
| `src/cerebro/monitores/store.js` | O estado `<DATABASE_DIR>/monitores.json`: dono único (o cérebro), gravação atômica que, se falha, não vale; só campos conhecidos; nunca texto de resultado |
| `src/cerebro/monitores/entrega.js` | A entrega do aviso com estados (`pendente`, `enviando`, `enviado`, `incerto`) e reconciliação, no desenho dos lembretes |
| `src/cerebro/monitores/executor.js` | A passada: porta central de busca, reserva de cota própria, assinatura, aviso, vencimento |
| `src/cerebro/monitores/rota.js` | A pré-rota da conversa: só o dono, só mensagem dirigida à Yui, motor de políticas, respostas curtas |
| `src/cerebro/monitores/index.js` | `iniciarMonitores` (null com a chave desligada), o laço, a DM ao dono, a vista para a API |
| `src/cerebro/monitores/buscaFalsa.js` | A busca falsa dos monitores (só `NODE_ENV=test`) |
| `src/cerebro/eventos.js` | Os alertas por evento: disco, RAM por vários minutos, internet (3 sondas), religadas do supervisor |
| `docs/content_pt/MONITORES.md` | A documentação pública (sem nomes pessoais) |
| `tests/test-monitores-unidade.js` (`test:monitoresunidade`, 47), `tests/test-monitores.js` (`test:monitores`, 10) | Os testes novos |

**Alterados (edições mínimas)**

| Arquivo | Mudança |
|---|---|
| `src/cerebro.js` (CRLF) | `import` dos dois módulos; `iniciarMonitores` (antes da conversa, depois da cota) e `iniciarEventos` (depois dos lembretes), cada um dentro de um `try` que, se falhar, só registra; passada ao bot conectar; parar no desligamento; `monitores`/`alertasPorEvento` na saúde **só com a chave ligada**; `monitores` entregue ao painel |
| `src/cerebro/conversa.js` (CRLF) | `deps.monitores` e UMA chamada no `chat.turn` (passo 1 da chamada principal): se o pedido é de monitor, responde por código e marca o turno como "pesquisado" (a troca fica fora do contexto, como os lembretes) |
| `src/cerebro/painel.js` (CRLF) | repassa `monitores` ao `createAdmin` |
| `src/core/api/admin.js` (CRLF) | `monitores(ctx)` e `removeMonitor(ctx, id)`, só o dono |
| `src/core/api/server.js` (CRLF) | as duas rotas (`GET` e `DELETE /v1/admin/monitores`). **Fora da lista do briefing**: sem isto a rota não existe |
| `src/core/security/routeGuard.js`, `src/core/security/jobGuard.js` (CRLF) | o `DELETE` passa pelo motor de políticas (ação dos lembretes); `monitores.tick` e `eventos.tick` entram na tabela das tarefas automáticas (o `POLICY_JOB_AUTONOMY=DENY` do dono as pausa). **Fora da lista do briefing** |
| `package.json`, `scripts/run-ci.mjs`, `README_TESTES.md`, `tests/externos.json` (CRLF) | os dois testes (as exceções `icacls` e `whoami` do canal para `test:monitores`) |
| `tests/test-cota-hora-disco.js` (CRLF) | uma linha: o `executor.js` dos monitores entra na lista FECHADA dos chamadores do `searchWeb` (o teste exige revisão a cada chamador novo; §5) |
| `docs/content_pt/ENVIRONMENT.md`, `docs/content_pt/YUI_API.md` (CRLF), `docs/README.md` (CRLF) | as chaves, as rotas e o índice |

**Não tocados:** `src/search/*`, `src/core/skills/*`, `src/services/tts/*`, `src/core/tools/*`, `src/integrations/*`, `src/core/ai/*`, `llmHandler.js`, `mcpToolPanelHandler.js`, `mcp_tools.json`, `scripts/soak-dois-processos.mjs`, `src/reminders/*`, o bot (`src/discord/*`, `src/index.js`).

## 2. As decisões de desenho

- **A DM sai pelo motivo `lembrete`.** É o único motivo do bot que leva o marcador de reconciliação (`-# ref`) e a nonce, ou seja, o único em que "nunca em dobro" se prova. Não mexi no bot para criar um motivo novo.
- **A busca dos monitores tem identidade própria** (`monitores`), que não gasta a cota por pessoa de ninguém, e só roda enquanto sobra mais que a reserva (`YUI_MONITORES_RESERVA`, 10%): reutiliza `cotaDaBusca` (a mesma conta da decisão do `/yui`) com a reserva dos monitores. Porta fechada ou cota cheia: a passada para, sem custo e sem erro.
- **O texto do resultado nunca vai ao disco.** O aviso de novidade só tem o texto completo em memória; se o cérebro reiniciar com o aviso a meio caminho, ele reconcilia e, se precisar mandar, manda um texto genérico (sem o título). Os termos de alguns buscadores proíbem guardar resultados.
- **A nova assinatura e o aviso pendente são gravados juntos, antes de qualquer envio.** Uma queda daí em diante não perde o aviso (o "enviando" é reconciliado) e não o repete (a mesma mudança não é detectada de novo).
- **A conversa:** só o dono (papel do contexto remontado pelo cérebro), só `entry: fila`, `type: mention`, sem conversa espontânea, voz nem terceiros, e só na chamada principal do turno. Para qualquer outra pessoa a frase segue para a IA como sempre.
- **A política:** `admin.reminders_edit` (a mesma dos lembretes do painel). Em `enforce` o dono num canal público é "membro" na matriz e não cria; em conversa privada funciona. Falha da política = bloqueio.
- **Lembretes vêm antes.** `em 7 dias`, `daqui a 3 dias` e `amanhã` na mesma frase continuam sendo lembrete (a pré-rota dos lembretes é do bot e vem antes); o prazo do monitor é "por N dias". O teste confere que as frases do briefing não são engolidas.

## 3. As condições do briefing, cada uma com a prova

| Condição | Onde está provada |
|---|---|
| Pedido por código, em português, só o dono, só mensagem dirigida à Yui, uma frase curta de confirmação | `test:monitoresunidade` A e D (as 12 frases de criar, listar, cancelar, pausar, retomar; membro, bloqueado, conversa espontânea, voz, terceiros, servidor sem menção, `/yui`: nada é criado); `test:monitores` 1 (o membro recebe a IA; o dono recebe `Anotado: monitor #1 de “patch 1.5 do Zeta” por 7 dias (...)` e a IA nem é chamada) |
| Edição mínima em `conversa.js` (um `deps.monitores` e uma chamada); a conversa de sempre não muda | `test:monitoresunidade` D, "retratos idênticos": 16 chamadas à IA (8 frases, dono e membro) com os monitores ausentes, desligados e ligados dão o **mesmo** JSON; as suítes das 19 situações (`818a806a…`) e dos comentários (`5d82ac1d…`) estão na CI |
| Estado do cérebro, dono único, gravação atômica, só a assinatura | `test:monitoresunidade` C (o bot recusa abrir; gravação que falha não vale; campos estranhos somem; nenhum temporário sobra) e E (`naoHaTextoDeResultado` depois da execução e do reinício); `test:monitores` 2, 3 e 7 (o arquivo real nunca tem título, endereço nem trecho) |
| 5 ativos, prazo 14/60, intervalo 60 min mínimo | `test:monitoresunidade` C e "intervalo"; `test:monitores` 8 (cinco criados, o sexto recusado) |
| Primeira checagem sem aviso; mudança avisa UMA vez; igual não avisa | `test:monitoresunidade` E (com o `searchWeb` de verdade, orçamento e relógio injetados); `test:monitores` 2 e 3 (processos de verdade) |
| Busca pela porta central, `privado: true`, reserva própria de 10% que a conversa nunca perde; cota cheia ou porta fechada adia sem custo e sem erro | `test:monitoresunidade` E: com 16 de 20 buscas usadas, os monitores fazem 2, a passada para, e a conversa ainda faz as 2 da reserva (a terceira falha pelo teto); porta fechada: nenhuma chamada ao buscador, nada gasto, o monitor intacto; `test:monitores` 2 (toda busca saiu privada e com a identidade `monitores`) |
| Entrega idempotente (chave por monitor + assinatura), estados e reconciliação; nunca em dobro, nunca perdida em silêncio | `test:monitoresunidade` E (nada saiu → pendente → sai; resposta perdida → reconcilia com a mesma chave e a mesma hora; incerto visível, tenta a cada 10 min, descarta em 24 h com auditoria; desiste com registro depois de 24 recusas); `test:monitores` 4 (bot cai depois da DM: a reconciliação **acha** a mensagem) e 7 (bot e cérebro caem antes da DM: o cérebro novo **prova** que não saiu e manda uma) |
| Texto da web é dado (só título e domínio) | `test:monitoresunidade` B e E; `test:monitores` 3 (título hostil: sem `@`, `<`, `http`, `**`, `[`, `]`) |
| Vencido encerra sozinho e avisa uma vez; reinício retoma sem repetir | `test:monitoresunidade` E (inclusive o pausado que vence e o reinício); `test:monitores` 7 (o prazo acaba com o cérebro fora; a DM sai uma vez, depois do reinício) |
| Alertas por evento com os limites; chave desligada = nada roda | `test:monitoresunidade` F (disco, RAM por 5 min com a conta zerada pela volta ao normal, internet em 3 sondas e a volta, supervisor); `test:monitores` 6 (o aviso das religadas chega pelo `alertOwner` e a segunda religada, dentro do intervalo de repetição, não manda outro) |
| Internet: alvo configurável e **bloqueado em teste** | `sondaTcp` devolve `null` (nem conecta) para qualquer alvo fora do loopback com `NODE_ENV=test`; a suíte roda sob o bloqueio de integração externa e confere o registro vazio |
| Supervisor lido em modo só leitura | o arquivo de teste é lido e comparado byte a byte depois; só entram contagens e o papel no aviso (o `stderrTail` plantado no arquivo nunca aparece) |
| Rotas `GET`/`DELETE /v1/admin/monitores`, só o dono, com auditoria | `test:monitoresunidade` G; `test:monitores` 1 e 8 (401 sem token, 403 membro, 404, auditoria sem a consulta); documentadas em `YUI_API.md` |
| Chaves desligadas: nada muda e os retratos são idênticos | `test:monitoresunidade` ("chaves desligadas": nenhum arquivo, nenhum timer; os campos novos da saúde só são acrescentados com a chave ligada, o que foi conferido pela leitura do código, não por um teste); `test:monitores` 9 (cérebro novo sem nenhuma chave: sem linhas `[Monitores]`/`[Eventos]`, a frase do dono vai para a IA, a API diz `"ligado": false`, nenhum arquivo, nenhum aviso proativo) |

## 4. Mutações (18, uma por vez, restauradas byte a byte pelo hash; todas MORTAS)

Rodada em `test:monitoresunidade` (47 testes), sob o lock. Nenhuma sobrou e nenhum arquivo deixou de voltar idêntico.

| # | Mutação | Testes que falharam |
|---|---|---|
| 1 | **Aviso em dobro:** a assinatura nova não é gravada junto do aviso (a mesma mudança é detectada de novo) | 2 |
| 2 | **Aviso na primeira checagem:** a referência vira "mudança" | 14 |
| 3 | **Cota reservada ignorada:** os monitores gastam a reserva da conversa | 1 |
| 4 | **Texto do resultado guardado em disco:** o título do 1º resultado entra no estado | 3 |
| 5 | **Membro criando monitor:** o papel do dono não é conferido | 2 |
| 6 | **Passar de 5 monitores ativos** | 2 |
| 7 | **A chave desligada ignorada** (`YUI_MONITORES` sempre ligada) | 3 |
| 8 | Vencimento: o monitor vencido não encerra | 16 |
| 9 | A busca deixa de ser privada | 1 |
| 10 | Reconciliação ignorada (o "enviando" é mandado como se fosse novo) | 4 |
| 11 | Título hostil sem limpeza de menção | 2 |
| 12 | Memória baixa avisa sem esperar os minutos | 1 |
| 13 | Internet avisa com 1 sonda só | 1 |
| 14 | Cancelado ou pausado durante a busca ainda ganha referência | 1 |
| 15 | Monitor de outra pessoa é buscado | 1 |
| 16 | Política ignorada na criação | 1 |
| 17 | A mesma consulta vira dois monitores | 2 |
| 18 | A identidade da cota deixa de ser a dos monitores (gasta a de outra pessoa) | 1 |

(Os sete primeiros são os que o briefing exige.)

## 5. Verificação final

Tudo pelo lock de CI compartilhado.

| Verificação | Resultado |
|---|---|
| `test:monitoresunidade` | **47/47** (sozinho, e dentro da CI sob o bloqueio de integração externa: nenhuma tentativa externa) |
| `test:monitores` (processos de verdade) | **10/10** (43,9 s; exceções declaradas: `icacls` e `whoami` do canal, as mesmas dos outros testes com cérebro e bot) |
| `npm run test:ci` no padrão | **74/75** na primeira rodada: a única falha foi o `test:cotahora` ("quem chama o `searchWeb` é uma lista FECHADA"), porque o `src/cerebro/monitores/executor.js` é um chamador novo da porta. Revisei (ele passa pela mesma porta, confere a porta aberta e a reserva antes de buscar, e a busca é privada) e o acrescentei à lista em `tests/test-cota-hora-disco.js` (uma linha). `test:cotahora` depois: **21/21** |
| `YUI_DB_NATIVE=* npm run test:ci` | **75/75** (já com a lista corrigida; o roteiro de hoje tinha 73: os 2 novos) |
| `npm run test:tts-ia` | **67/68**. A falha ("persona.js é LF") **não vem desta etapa**: neste worktree o `src/core/persona.js` está com CRLF (`i/lf w/crlf` pelo `core.autocrlf=true` do checkout; na pasta principal tem 0 CR), e eu não o toquei (`git status` limpo para ele). Na pasta principal o teste fecha 68/68 |
| `npm run test:docssync` | **14/14** |
| Conferidor de fim de linha | `MISTOS: 0` (29 arquivos: 15 CRLF, 14 LF) |
| `npx tsc --noEmit` e `cd apps\yui-app && npm test` | **não rodados**: o app não foi tocado |
| Sobras | nenhum processo nem pasta temporária sobrando (o teste de unidade deixava a pasta temporária; corrigi e apaguei as minhas, 23); junção `node_modules` removida; o lock liberado |


## 6. Riscos e o que NÃO foi verificado

- **Nada rodou com o Discord, o buscador ou o OmniRoute de verdade.** O Discord, a IA e a busca dos monitores são dublês; o `searchWeb` real foi exercitado só com um `fetch` falso (buscador `searxng`). Falta ver, em produção, um monitor de verdade: o primeiro uso deve ser acompanhado (como foi o dos lembretes).
- **O `/yui` não cria monitor.** A pré-rota está no `chat.turn` (mensagem, DM, menção). O `/yui` vai por `chat.yui` (`src/cerebro/pesquisa.js`), que não estava na minha lista; a frase cai na conversa/pesquisa. Documentado em `MONITORES.md`.
- **Prazo "em N dias" é lembrete.** A pré-rota de lembretes vem antes no bot e engole `em 7 dias`, `daqui a 3 dias`, `amanhã` e também `a cada 2 horas` (confirmado com o `parseReminderRequest`); por isso o prazo do monitor é só "por N dias" e o pedido por conversa não escolhe o intervalo (6 h fixo; o campo `intervaloMin` existe no estado, mínimo de 60 min).
- **Busca sem resultado nunca cria referência.** Se a primeira busca de um monitor não achar nada, a referência só nasce na primeira com resultado: o primeiro resultado que aparecer num assunto ainda vazio não avisa. É o lado conservador (evita avisar por causa de uma falha do buscador).
- **A assinatura é do topo da busca:** num assunto de notícias a ordem dos 3 primeiros muda com frequência e pode avisar mais que o esperado; o intervalo de 6 h limita o ritmo (no máximo um aviso por checagem) e o dono cancela ou pausa.
- **O aviso depois de um reinício sai genérico** (sem o título), por regra: o título nunca vai ao disco.
- **Pré-requisito do alerta por evento:** depende do `YUI_ALERTS` (padrão `true`). O `alertOwner` consome o intervalo de repetição antes de enviar: se o bot ainda não conectou quando a primeira conferência roda, aquele aviso se perde e a condição, se persistir, avisa de novo depois do intervalo (30 min). A sonda de internet com o alvo fora do ar não consegue avisar enquanto a internet está fora (por isso o aviso de "voltou").
- **`fs.statfsSync` no Windows 10 do notebook** não foi medido lá (o disco é lido com o `DATABASE_DIR`, ou o diretório atual); no PC de desenvolvimento funciona. `os.freemem()` no Windows conta a memória "disponível".
- **Três arquivos fora da lista do briefing** receberam uma linha cada: `server.js` (sem ela a rota não existe), `routeGuard.js` e `jobGuard.js` (o `DELETE` e as tarefas automáticas passam pelo motor de políticas). O coordenador pode recusar as duas últimas: nada quebra (a rota e as tarefas só ficam fora do motor), mas a regra "toda ação com efeito passa pelo motor" deixa de valer para elas.
- `docs/README.md` (índice) ganhou uma linha.

## 7. Decisões para a Liz (revisora) e para o Braga (dono)

1. **Braga:** ligar ou não (`YUI_MONITORES=true`, `YUI_ALERTAS_EVENTOS=true`). Sugestão de primeiro uso: ligar só os monitores no notebook, com um monitor de teste ("me avisa quando sair o patch X por 3 dias"), acompanhar o primeiro aviso (e a reconciliação, que só se prova com o Discord real) e só depois os alertas por evento.
2. **Braga:** o intervalo de 6 h e o limite de 5 monitores estão fixos no código. Se quiser outro, é uma mudança de uma linha (`LIMITES`).
3. **Liz:** a regra de segurança "em `enforce` o dono num canal público não cria monitor" (por usar a ação dos lembretes, que na matriz é `AAADD`) é intencional; se ela parecer rígida demais, o caminho é uma ação própria na matriz.
4. **Liz:** os monitores usam o motivo de DM `lembrete` (único com marcador de reconciliação) em vez de um motivo novo no bot. Um motivo próprio (`monitor`) exigiria mexer no `canalCerebro.js` do bot.
5. **Liz:** o `/yui` ficou de fora por limite de arquivos; levar a pré-rota para o `chat.yui` é uma chamada em `pesquisa.js`.
6. **Liz:** a busca dos monitores gasta a mesma cota global da conversa, só que com a reserva de 10% e identidade própria; se quiser um teto próprio (ex.: no máximo N buscas por hora só para monitores), é uma segunda conta em `podeBuscar`.

**O caminho do worktree:** `D:\Projetos\Yui\.claude\worktrees\agent-a8ae82631c75f579b` (nada commitado).

## 8. Ajuste da revisão (19/11/2026): a consulta em disco e a pesquisa privada

A revisora não fechou a parte da consulta em texto puro (regra: conteúdo de pesquisa privada não vai a disco sem autorização). Feito sobre o `main` (7d6d380), sem commit:
- **Pesquisa privada liberada ao dono** é condição para criar e para cada busca (`privada.js`: `searchOfferedFor`, a regra do cérebro, relida a cada pedido e a cada busca). Desligada: não cria (frase fixa), o monitor existente não busca, não gasta cota e não envia a consulta; fica adiado (nada encerrado nem apagado, o prazo corre) e volta sozinho.
- **Limpeza** (`limpeza.js`: `scrubQuery` com prova de que a versão final, limpa de novo, volta igual; lançar, bloquear ou não provar = falha fechada, nada gravado, frase fixa sem o texto) dentro do `store.criar` e de novo antes de cada busca; o que fica gravado e vai ao buscador é a mesma versão limpa (um registro sujo é corrigido, ou o monitor é barrado, encerrado e apagado). O `pedido.js` entrega a `consultaBruta` para a limpeza ver o texto como foi escrito.
- **Apagar ao encerrar:** cancelar, vencer e barrar apagam `consulta` na mesma gravação (invariante no `store`: um encerrado com texto é recusado); arquivo antigo é limpo e regravado ao carregar. Decisão: a resposta do cancelamento usa a cópia em memória; o aviso do fim diz só "monitor #N" (refeito depois de um reinício, o texto já não existe).
- **Confirmação** com a linha fixa do disco, do texto puro e do envio ao serviço de busca; a lista avisa quando estão suspensos. Docs: `MONITORES.md`, `ENVIRONMENT.md`, `YUI_API.md`. Backup provado pelas listas do código.
- **Testes:** `test:monitoresunidade` 57 (10 novos, seção H), `test:monitores` 11 (o 8b: pesquisa privada desligada, buscador com zero chamadas, varredura de todos os logs). **33 mutações, 0 sobreviveram** (15 novas e as 18 de antes), restauradas por SHA-256.
- **CI:** padrão 90/90 e `YUI_DB_NATIVE=*` 90/90; `test:docssync` 14/14; `test:tts-ia` 67/68 (o mesmo artefato do worktree: CR no `persona.js`, não tocado); EOL `MISTOS: 0`.
- **Limite conhecido:** o `scrubQuery` reconhece padrões; um endereço em texto livre passa.
