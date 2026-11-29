# Relatório da etapa 11: o clima como ferramenta própria e a pesquisa por intenção no chat (19/11/2026)

Pedido (o dono viu no Discord de verdade): na DM dele, "Olá, poderia ver o clima de Cuiabá-MT para essa semana?" recebeu "Numa conversa privada a pesquisa na web só funciona quando o pedido é explícito...". Ele quer a Yui **funcional e direta**: perguntou o clima, ela vai e responde, sem pedir para "pesquisar" e sem erro. Frases como "Como está o clima em Manaus?", "vai chover hoje em São Paulo?", "quem ganhou o jogo do Flamengo ontem?" não disparavam pesquisa nenhuma no chat; só "pesquise ...".

**Situação:** pronto e testado **localmente**, **só no caminho do cérebro** (`YUI_CEREBRO_EXTERNO=true`). Nada foi commitado nem foi para a produção; o `.env` real, os bancos reais, `C:\Yui`, `C:\Tools`, `secrets/`, `sources/` e o notebook não foram tocados (nem SSH); nenhum processo foi encerrado por PID achado em varredura; nenhum teste usou rede de verdade, IA de verdade, Discord de verdade nem o Open-Meteo de verdade (servidor falso em `127.0.0.1` aberto pelo próprio teste, sempre sob o bloqueio de integração externa). O `llmHandler.js`, o `mcpToolPanelHandler.js`, o `mcp_tools.json`, `src/services/tts/*`, `rotaPerfil.js`, `perfis.js` e o app não foram tocados. A Liz **não autorizou** ativar nada na produção; a cidade padrão do dono **não** está no código (só a variável `YUI_CLIMA_CIDADE_PADRAO`, vazia).

Worktree: `D:\Projetos\Yui\.claude\worktrees\agent-afb6c0f325127049e` (nada commitado).

## 1. O que mudou

**Arquivos novos**

| Arquivo | O que é |
|---|---|
| `src/core/tools/clima.js` | O clima (sem imports de Discord): `detectarPedidoDeClima` (o pedido, o local e o quando), `consultarClima` (Open-Meteo, sem chave, geocodificação + previsão, 6 s por chamada, uma tentativa, nunca lança), `createClimaService` (cota por pessoa e global por hora, cache de 10 min, a mesma consulta ao mesmo tempo vira uma chamada), `montarPromptDeClima` (o bloco CERCADO como dado externo não confiável), as frases fixas da Yui e a atribuição |
| `src/cerebro/intencaoBusca.js` | A pesquisa por intenção: `detectarIntencaoDeBusca` (determinístico, conservador), `classificarConversa` e `avaliarPesquisaPorIntencao` (a política: chave, chamada dirigida, DM do proprietário, `YUI_PRIVATE_SEARCH`, `scrubQuery`, falha fechada) |
| `src/cerebro/cotaDaBusca.js` | A reserva da cota de busca, MOVIDA do `pesquisa.js` (a conversa e a pesquisa usam a mesma conta sem importar uma a outra); o `pesquisa.js` continua exportando as duas funções |
| `tests/helpers/climaFalso.js` | O Open-Meteo falso (servidor HTTP em `127.0.0.1`, guarda cada pedido) |
| `tests/test-clima-deteccao.js`, `tests/test-clima-cliente.js`, `tests/test-intencao-busca.js`, `tests/test-clima-intencao-cerebro.js` | Os 4 testes novos (§5) |

**Arquivos alterados**

| Arquivo | Mudança |
|---|---|
| `src/cerebro/conversa.js` (CRLF preservado) | `chamadaDireta`, `pedidoDeClimaDoTurno` (inclui a resposta curta a "De qual cidade?"), `avaliarIntencaoFechado`/`decidirIntencao`; no `step`: o clima antes da IA (dados cercados no prompt, ferramentas fora, ou UMA frase fixa sem chamar a IA), a pesquisa por intenção pela MESMA `autoSearch` (com `searchDecided`, só a fala do autor ao buscador, diário da retomada), a exceção estreita da `autoSearch` para a DM do proprietário (`privado: true`, sem otimizador por IA, leitura de páginas sem log do host), o texto único de pesquisa indisponível, sem "outra resposta" depois de clima ou de web por intenção; `stats()` com os contadores (só números) e `pedidoDeClima`/`intencaoDeBuscaPrivada` para o `/yui` |
| `src/cerebro/pesquisa.js` (CRLF) | `decidirBusca` do `/yui`: modo novo `clima` (nunca vira pesquisa nem promessa) e, na conversa privada, a pesquisa por intenção só se a política liberar; o passo manda `textoDoAutor` |
| `src/cerebro/buscaFalsa.js`, `src/cerebro/iaFalsa.js` (só teste, CRLF) | a busca falsa registra `privado` e `quiet`; a IA falsa diz `clima=` e `web=` |
| `tests/test-retomada-pesquisa.js` | UM teste antigo exigiu ajuste (§4) |
| `package.json`, `scripts/run-ci.mjs` (CRLF) | os 4 scripts e as 4 suítes na CI |
| `README_TESTES.md`, `docs/content_pt/ENVIRONMENT.md`, `.env_example` (CRLF) | os testes, as 4 chaves (doc público: só o que a chave faz e o padrão), a atribuição do Open-Meteo e do GeoNames, as linhas comentadas |

## 2. As chaves novas

| Chave | O que faz | Padrão |
|---|---|---|
| `YUI_CLIMA` | liga o clima como ferramenta própria | `true` |
| `YUI_CLIMA_CIDADE_PADRAO` | a cidade quando a pessoa não diz o local; **vazia**, a Yui pergunta "De qual cidade?" | vazio |
| `YUI_CLIMA_POR_HORA` | `20` por pessoa ou `20,300` por pessoa e global; inválido volta ao padrão (nunca "sem limite") | `20,300` |
| `YUI_PESQUISA_POR_INTENCAO` | `off`, `servidor`, `dono` (servidores e a DM do proprietário), `todos` (reservado, hoje igual a `dono`) | `dono` |
| `YUI_TESTE_CLIMA_URL` | só teste (`NODE_ENV=test` e só `http://127.0.0.1:<porta>`) | — |

## 3. Como funciona (resumo)

**Clima (A).** Decidido por CÓDIGO sobre a fala do próprio autor, só na chamada principal do `chat.turn` e na resposta do `/yui`, só em chamada dirigida à Yui. O cérebro consulta o Open-Meteo (geocodificação com `countryCode=BR`, "Cidade-UF" escolhe o estado certo pelo `admin1`; previsão de 7 dias com os campos pedidos). **Só sai o nome do local e as coordenadas devolvidas**: o servidor falso do teste confere todos os pedidos e que nada da conversa (nem o id da pessoa, nem o canal) aparece. Os dados (números arredondados e textos curtos de uma tabela própria dos 29 códigos WMO; o nome do local filtrado) entram no prompt CERCADO (o mesmo cercado da web) e o modelo responde na persona da Yui, com os números ditos "como se fala em voz". Falha, limite, 429, serviço fora do ar, prazo, resposta estranha, local não achado e "sem cidade" viram UMA frase fixa, **sem chamar a IA** (o modelo nunca inventa o tempo). Vale na DM do dono, na DM de outras pessoas e nos servidores, **sem** precisar de `YUI_PRIVATE_SEARCH` nem da chave da intenção (não é pesquisa na web). Cache de 10 min por (cidade, dia); cota por pessoa e global por hora com falha fechada ("sem despacho, sem cobrança": a vaga volta se nada saiu).

**Pesquisa por intenção (B).** O detector reconhece resultado de jogo, lançamento, notícia, último episódio ou versão, preço e estoque hoje, serviço fora do ar, horário de evento, patch e "hoje/ontem + fato com nome próprio". Não dispara em conversa comum, opinião, código, link, pergunta sobre o grupo, pedido de ferramenta própria (baixar, imagem, música, Steam, câmbio, clima) nem no pedido explícito e estrito ("pesquise ...": esse já vai ao agente de pesquisa). Quando dispara, o cérebro usa a MESMA busca automática de sempre (`autoSearch`/`smartSearchDetailed`, `searchDecided`): só a fala do autor vai ao buscador (nunca o bloco CONTEXTO), a web vai cercada, as ferramentas saem da chamada (o modelo não chama `search_web` depois), a cota, a porta de saída, o dono da cota, o diário da retomada e a falha fechada ficam EXATAMENTE como são; a reserva da cota vale (a busca que ninguém pediu não gasta o fim da cota).

**A exceção da DM do proprietário (condições da Liz, atendidas e provadas).** (1) só a DM do PROPRIETÁRIO (papel de dono, escopo pessoal, sem servidor): a DM de outras pessoas, os canais privados (inclusive o do dono) e as conversas sensíveis de terceiros ficam exatamente como hoje, em todas as chaves; (2) exige `YUI_PRIVATE_SEARCH` liberando o dono e o agente de pesquisa ligado; (3) só o pedido (sem a justificativa pessoal, cortada por `trimLiteralQuery`) vira consulta e ela passa pelo `scrubQuery` ANTES de sair (dado pessoal ou palavra proibida = não pesquisa); (4) a busca vai com `privado: true`: sem cache, sem compartilhamento, sem reaproveitamento, **sem o otimizador por IA** (nenhuma chamada à IA com o texto privado) e com a leitura de páginas sem o host no log; o turno nunca entra no contexto por horas; (5) **FALHA FECHADA** em duas camadas: a política devolve "não" com a classificação incerta (qualquer fato que falta ou se contradiz), com a limpeza que lança ou que não prova a consulta limpa e com qualquer erro; e a conversa confere de novo (uma política que lança ou que mente, como "busca privada fora da DM do dono", vira "não pesquisa") e a Yui responde sem a web e sem erro cru; (6) o resto não muda. O texto de recusa (`PRIVATE_SEARCH_NEEDS_EXPLICIT` e companhia) continua existindo para o que NÃO foi liberado (provado na fila de verdade com a chave `off`).

## 4. O teste antigo que mudou, e por quê

`tests/test-retomada-pesquisa.js`, "global perto do fim também conta; conversa privada segue as regras de antes": o dono em DM com `YUI_PRIVATE_SEARCH=owner` perguntava "qual o preço do PS5 hoje?" e esperava a decisão `privada`. Com o padrão novo (`YUI_PESQUISA_POR_INTENCAO=dono`) essa pergunta agora é uma intenção de busca na DM do proprietário (no teste, a cota global está perto do fim, então a decisão foi `cota`). O teste agora fixa `YUI_PESQUISA_POR_INTENCAO=off` naquele trecho (as "regras de antes" são a chave `off`) e restaura o valor depois; a política nova está provada nos testes novos. Nenhum texto de recusa foi alterado.

## 5. Testes novos e resultados

| Verificação | Resultado |
|---|---|
| `npm run test:climadeteccao` (novo, na CI) | **104/104** |
| `npm run test:climacliente` (novo, na CI) | **20/20** |
| `npm run test:intencaobusca` (novo, na CI) | **39/39** |
| `npm run test:climaintencao` (novo, na CI) | **40/40** (clima no `chat.turn`, pesquisa por intenção, a fila de verdade do `llmHandler` e o `/yui`) |
| `npm run test:ci` no padrão (`sql.js`) | **77/77** (eram 73; entraram as 4 novas). Rodada antes das últimas adições só de teste (novos negativos do detector, casos de conversa espontânea e a conferência dos hosts do Open-Meteo); depois delas as 4 suítes novas, o `test:docssync`, o `test:cobertura-bloqueio` e o `test:importgraph` foram rodados de novo, um a um, e passaram |
| `npm run test:ci` com `YUI_DB_NATIVE=*` | **77/77**, na árvore final |
| `npm run test:docssync` | **14/14** |
| `npm run test:cobertura-bloqueio` / `test:importgraph` | 12/12 e 17/17 |
| `npm run test:tts-ia` | **67/68**: a única falha é "fontes: ... fim de linha CRLF preservado", que exige `src/core/persona.js` **só com LF**; no worktree o arquivo está com CRLF porque o `git` tem `core.autocrlf=true` (o índice está `i/lf`, o arquivo `w/crlf`) e eu **não toquei** nele (`git status` limpo). Não vem desta rodada (o número de hoje na pasta principal, segundo o briefing, é 68/68; não rodei lá) |
| App (`cd apps/yui-app && npm test`) | **74/75**: a única falha é "o carimbo de painel-web/.fonte bate com o código-fonte atual"; o app **não foi tocado** (`git status` limpo na pasta dele): é o carimbo versionado do painel contra o código-fonte do commit em que o worktree foi aberto, independente desta rodada (o número de hoje na pasta principal, segundo o briefing, é 75; não rodei lá) |
| Retratos dos prompts (19 situações do processo único e os 4 comentários), antes e depois, byte a byte | **idênticos**: SHA-256 `818a806a…c0c41` e `5d82ac1d…` (conferidos de novo na árvore final) |
| Fim de linha (conferidor adaptado ao worktree) | 19 arquivos, **0 mistos**: os existentes continuam CRLF puro (todo o worktree é CRLF por causa do `autocrlf`), os 9 novos são LF puro |
| Processos e pastas temporárias | nenhum processo de teste sobrou; a pasta temporária das mutações e as junções (`node_modules` da raiz e do `apps/yui-app`) foram removidas só pela junção (`cmd /c rmdir`). Resta, por um erro meu, **um processo `bash` de espera** (a fila do lock da rodada final, que o `TaskStop` não encerrou): quando ele pegar o lock ele só falha rápido (o `node_modules` não existe mais) e libera o lock; não o encerrei por PID, pela regra |

**O que cada teste prova**

- **`test:climadeteccao`:** a frase exata do dono; 34 variações positivas com o local e o quando certos; 60 conversas que só citam a palavra e não disparam (inclusive 12 que têm um sinal de clima mas falam de outra coisa, que só as listas de "não é o do céu" barram); `interpretarLocal` (as 27 UFs, hífen, vírgula, barra, maiúscula), a resposta a "De qual cidade?", os 29 códigos WMO, as frases fixas (nenhuma é lida como promessa vazia pelas Portas C e D do bot) e a velocidade com entrada hostil.
- **`test:climacliente`:** servidor falso em `127.0.0.1`; os parâmetros EXATOS das duas chamadas e nada além do nome do local e das coordenadas; UF; o quando (inclusive hoje sábado e domingo); falhas com uma tentativa só; resposta estranha e fora da faixa; prazo; nome de local malicioso não quebra o cercado; só os dois hosts do Open-Meteo (`api.open-meteo.com`, `geocoding-api.open-meteo.com`) são conhecidos; o serviço (cache, junção da mesma consulta, cota por pessoa e global, "sem despacho, sem cobrança", falha fechada, cidade padrão).
- **`test:intencaobusca`:** o detector (45 positivas, mais de 60 negativas) e a política: a tabela chave x quem x onde (servidor, DM, canal privado) x `YUI_PRIVATE_SEARCH` escrita à mão, conferida também em todas as combinações possíveis (**o aprovado não amplia o escopo**: só o servidor e a DM do proprietário pesquisam); a classificação da conversa; a **falha fechada** (classificação incerta, limpeza que lança, devolve lixo ou não prova a consulta limpa, ambiente que lança).
- **`test:climaintencao`:** o clima no `chat.turn` (dado cercado, ferramentas fora, **uma** chamada à IA, só o nome do local e as coordenadas saem, DM do dono, DM de um membro, servidor, falhas e cota com a frase fixa e a IA **não** chamada, "sem cidade" e a resposta "Recife", sem anti-repetição sem os dados); a pesquisa por intenção (só a fala do autor, a DM do dono com `privado: true` e sem otimizador, as 16 combinações da tabela, a reserva da cota, o diário da retomada, o texto único de pesquisa indisponível, o canal privado do dono e a DM de outra pessoa como antes, **falha fechada** com política que lança, limpeza que lança e política que mente); a **fila de verdade do `llmHandler`**: a frase exata do dono na DM recebe UMA resposta com o clima e não a recusa da pesquisa privada, a pergunta de dado atual na DM do dono pesquisa em vez de recusar e, com a chave `off`, a recusa de sempre continua; o `/yui` com clima e com a busca privada.

## 6. Mutações

24 mutações no código de produção, **uma por vez**, cada uma restaurada **byte a byte** (o roteiro confere cada arquivo por `Buffer.equals` e eu conferi de novo o SHA-256 do worktree contra a cópia de antes): **24/24 detectadas**. Duas só foram detectadas depois de eu acrescentar teste (M01 e M17); o roteiro rodou no worktree, e essas duas foram repetidas numa cópia com os testes novos.

| # | Mutação | Detectada por |
|---|---|---|
| M01 | o detector do clima dispara em conversa comum (some a lista "tempo de ... não é o do céu") | `test:climadeteccao` (**depois** de acrescentar 12 negativos que só essa lista barra; antes passava) |
| M02 | o detector da intenção dispara em conversa comum ("o que tem pra jantar hoje?") | `test:intencaobusca` |
| M03 | **a privacidade vaza o TEXTO DA CONVERSA ao servidor do clima** (o cérebro passa o texto e o cliente o manda como parâmetro) | `test:climaintencao` (o servidor falso vê o texto) |
| M04 | **a DM de um MEMBRO passa a pesquisar** (a política deixa de separar a DM de outra pessoa) | `test:intencaobusca` |
| M05 | a DM de um MEMBRO pesquisa também no cérebro (some a política E a defesa em profundidade da conversa) | `test:climaintencao` |
| M06 | **a chave `off` é ignorada** | `test:intencaobusca` |
| M07 | **a cota por pessoa do clima é ignorada** | `test:climacliente` |
| M08 | a cota global do clima é ignorada | `test:climacliente` |
| M09 | o cache de 10 min é ignorado | `test:climacliente` |
| M10 | o bloco do clima deixa de ser cercado como dado externo | `test:climacliente` |
| M11 | **falha aberta:** a limpeza de dados pessoais que lança deixa a consulta privada sair | `test:intencaobusca` |
| M12 | **falha aberta:** classificação incerta (sem contexto) vira "servidor" | `test:intencaobusca` |
| M13 | a busca privada deixa de sair com `privado: true` | `test:climaintencao` |
| M14 | o otimizador por IA roda na conversa privada | `test:climaintencao` |
| M15 | as ferramentas ficam na chamada do clima | `test:climaintencao` |
| M16 | a anti-repetição pede "outra resposta" sem os dados do clima | `test:climaintencao` |
| M17 | a conversa espontânea passa a consultar clima e pesquisar | `test:climaintencao` (**depois** de acrescentar a espontânea que menciona a Yui; antes passava) |
| M18 | a reserva da cota é ignorada na pesquisa por intenção | `test:climaintencao` |
| M19 | `YUI_CLIMA=false` é ignorado | `test:climaintencao` |
| M20 | o pedido explícito ("pesquise ...") também dispara a intenção | `test:intencaobusca` |
| M21 | a defesa em profundidade da conversa aceita uma política que mente | `test:climaintencao` |
| M22 | a UF é ignorada na escolha do resultado | `test:climacliente` |
| M23 | o prazo curto das chamadas ao Open-Meteo some | `test:climacliente` |
| M24 | o "De qual cidade?" vira a frase de falha | `test:climadeteccao` |

Pedidas no briefing: detector disparando em conversa comum (M01, M02), privacidade vazando o texto ao servidor do clima (M03), DM de membro passando a pesquisar (M04, M05), a chave `off` ignorada (M06), a cota ignorada (M07, M08, M18); e mais as da revisão da Liz (M11, M12, M21).

## 7. Riscos e o que NÃO foi verificado

- **Só no cérebro.** No processo único (`YUI_CEREBRO_EXTERNO` desligado) o chat continua sendo o do `llmHandler` e **não** tem clima nem pesquisa por intenção (não toquei no legado, como pedido).
- **Nada foi testado com o Open-Meteo, o Discord ou a IA de verdade.** Os campos e o formato vêm da documentação do Open-Meteo (a resposta de erro `HTTP 400 {error:true, reason}`, os campos `current` e `daily`); o formato real da resposta deve ser conferido na primeira consulta de verdade, acompanhada. Os nomes de estado do `admin1` em português (usados para "Cidade-UF") foram assumidos pela documentação do GeoNames; se o serviço devolver outra grafia, a UF não casa e a Yui diz que não achou a cidade (falha segura).
- **Sem cenário com processos de verdade** (cérebro e bot em processos separados) para o clima: o `chat.turn` foi provado dentro do mesmo processo, com a fila de verdade do `llmHandler` e o canal falso (o mesmo método que as etapas 6 a 8 usaram); o `YUI_TESTE_CLIMA_URL` só foi conferido no nível de unidade. Sugestão para a rodada de processos: um cenário no `test:chatturn`.
- **Só o Brasil** (`countryCode=BR`): "clima em Lisboa" responde "não achei essa cidade". Ampliar é uma linha, mas é decisão de produto.
- **A cota do clima fica em memória** (zera num reinício; o limite global de 300 por hora é bem menor que o do serviço, 5.000 por hora). Não há arquivo nem trava de dono para ela.
- **O detector é heurístico** (regras, sem IA): tem falsos negativos de propósito (conservador; por exemplo "o Steam caiu?" fica de fora porque "steam" é ferramenta própria) e pode ter falsos positivos raros fora das listas testadas. Cada falso positivo gasta uma busca do limite da pessoa (e a reserva de 20% protege o fim da cota).
- **O `/yui` público** continua com a decisão de antes (`YUI_CEREBRO_BUSCA_AUTOMATICA`, `precisaDeFonteExterna`): a chave `YUI_PESQUISA_POR_INTENCAO` vale para o chat (menção e DM) e para o `/yui` na DM do proprietário.
- **Voz e conversa espontânea nunca** consultam clima nem pesquisam por intenção.
- **O clima da conversa entra no contexto por horas** como uma troca normal (os números vêm de uma tabela nossa; a web não, que continua fora do contexto).
- Se o clima ou a busca por intenção estiverem ligados e a Yui responder um dado errado, o desligamento é `YUI_CLIMA=false` e `YUI_PESQUISA_POR_INTENCAO=off`.

## 8. Decisões para a Liz e o Braga

1. **`todos`** ficou reservado (igual a `dono`) porque a revisão da Liz limitou a exceção à DM do proprietário. Mantém o nome, remove o valor ou vale outra coisa?
2. **O canal privado do dono** (`YUI_PRIVATE_CHANNEL_IDS`) ficou de fora (a condição fala de DM). Incluir depois é uma linha na classificação.
3. **Clima fora do Brasil** (hoje só `countryCode=BR`): liberar?
4. **Cota do clima em disco** (como a da busca) antes da produção, ou a memória basta (limites bem abaixo dos do serviço)?
5. **Clima por voz** (hoje fora, como a busca por voz) e **a resposta do clima no contexto por horas**: manter?
6. **Frases fixas** quando o clima falha ("Não consegui ver o clima agora. Tenta de novo daqui a pouco?", "De qual cidade?", "Não achei essa cidade. Me diz o nome de novo, com o estado se puder?"): a Yui não passa pelo modelo nesses casos, para nunca inventar o tempo. Aprovado ou prefere que o modelo reescreva na voz dela (com o risco de inventar)?
7. **Cidade padrão:** o coordenador põe `YUI_CLIMA_CIDADE_PADRAO` no `.env` do notebook (nada no código público).

## 9. Fase 2: a revisão independente (19/11/2026, madrugada)

Uma revisão independente do que foi para o `main` achou defeitos reais. Refeito sobre o `main` (`git reset --hard main`, HEAD 5dd177e), privacidade primeiro. Nada commitado. Arquivos tocados: `src/core/tools/clima.js`, `src/cerebro/conversa.js` (CRLF preservado), `src/cerebro/intencaoBusca.js`, os 4 testes do item, `README_TESTES.md`, `docs/content_pt/ENVIRONMENT.md` e este relatório. `src/core/skills/*` e as linhas de skill do `conversa.js` não foram reescritos; `llmHandler.js`, TTS, app e perfis não foram tocados. Padrão no código: `YUI_PESQUISA_POR_INTENCAO=dono` (a produção vai com `off` no `.env`).

### 9.1 Achados e correções

| # | Achado (reproduzido antes de corrigir) | Correção | Prova |
|---|---|---|---|
| A1 | Depois de "De qual cidade?" **qualquer** fala curta, horas depois e de qualquer assunto, virava "cidade" e saía para o servidor do clima | Estado só em RAM, por pessoa e conversa: vale a **próxima** fala, em **10 min**, e só se parecer um lugar (inicial maiúscula, "em X", "na cidade de X", cidade conhecida; saudação e frase não passam); "Não achei essa cidade" também abre a pergunta; a decisão do `/yui` só espia | e2e "A1" (8 cenários), M25 a M29, M32 |
| A2 | O texto da conversa virava "local" ("vai chover? meu exame de HIV deu positivo" mandava "HIV deu positivo") | O local só vale **colado ao sinal do clima** (até 4 palavras antes da preposição, cortado em `? ! . ;`), com cara de nome (maiúscula, "Cidade-UF" ou cidade conhecida); na dúvida não extrai: usa a cidade padrão ou pergunta | detector (A2), e2e "A2" (nada da conversa chega ao servidor falso), M30, M31, M33 |
| A3 | O local levava a preposição seguinte ("Cuiabá na") e locais errados ("guarda-chuva", "ar em Cuiabá", "Sao Paulo capital") | Parada nas palavras de ligação, nos dias e nos quandos; o candidato mais próximo do sinal vence; apelidos (SP, BH, Floripa...) viram o nome | detector (A3), e2e "A3", M33, M34 |
| B | Sinais fracos ("tá quente", "vai esfriar") disparavam sozinhos e com sujeito figurado ("o servidor tá quente", "o jogo vai esquentar"); mensagem mista ("baixa a música e me diz se vai chover") era sequestrada; frases comuns escapavam | Sinal fraco só com "?" ou com o local, nunca com sujeito figurado; mistas (baixar, tocar, lembrar, criar, avisar, mostrar...) seguem o caminho de sempre com as ferramentas; cobertas as lacunas ("qual a previsão para a semana em Cuiabá-MT?", "previsão pra sexta em Cuiabá", "clima Cuiabá", "tempo em Cuiabá?", "tá calor em Cuiabá?", "Yui, qual o clima?"); a frase exata do dono continua funcionando | detector (B e lacunas), intenção (C), e2e "B", M35 a M38 |
| C | Com a Agenda do Google ou uma skill no passo, a pesquisa por intenção rodava por cima (o prompt levava a AGENDA e a WEB); o clima parava de valer com eles | A intenção é anulada quando o Google ou a skill assume (a contagem só conta a decisão usada); o clima usa o `main` e o `noTools` ORIGINAIS e continua valendo; mensagem com outro verbo de ação mantém as ferramentas | e2e "C" (Google injetado e skill de verdade numa pasta temporária), M39 a M41 |
| D | A inicial maiúscula bastava como "assunto"; primeira pessoa, saúde e nome de pessoa pesquisavam; na DM do dono qualquer categoria; log da busca privada; diário aberto quando os monitores tratam; chave do cache sem a "próxima semana" e o rótulo | Só tópico, serviço ou produto **reconhecido**; barra primeira pessoa, saúde, nome de pessoa e assunto doméstico; na DM do dono só resultado esportivo, serviço fora do ar e lançamento de produto; log MUDO na busca privada; `descartar()` do diário quando o monitor trata; cache com `proximaSemana` e `rotulo` | intenção (D), e2e "D", cliente (cache), M42 a M49 |

**Reprodução antes da correção.** Os testes novos rodados contra uma cópia com os 3 arquivos de produção do commit anterior: **13 testes falham** (e2e 9, intenção 3, cliente 1) e a suíte do detector nem carrega (usa uma exportação nova). No detector antigo: "HIV deu positivo", "Cuiabá na", "guarda-chuva", "ar em Cuiabá" e "Sao Paulo capital" viravam local; "o servidor tá quente", "o jogo vai esquentar" e "baixa a música X e me diz se vai chover" disparavam o clima; "Yui, qual o clima?" e "tempo em Cuiabá?" não disparavam.

### 9.2 Testes antigos que mudaram, e por quê

- **Detector:** a expectativa de que "vai chover no servidor" é clima saiu (agora é figurado); apelidos (BH, Floripa) passaram a valer como cidade; a lista de negativos ganhou os casos da revisão.
- **Intenção:** positivos só com nome próprio e sem tópico reconhecido (um jogo novo, uma cantora, um político) saíram: o detector ficou **conservador de propósito**, e o pedido explícito ("pesquise ...") continua valendo; os textos dos testes de privacidade deixaram de usar primeira pessoa e nome de pessoa ("eu apostei", "com a Ana"), que agora são barrados antes; "onde vai passar o jogo do Brasil?" continua pesquisando; uma asserção que não provava nada virou duas reais.
- **Cliente:** o teste do cache usa a chave nova (cidade, UF, dia, próxima semana, rótulo).
- **E2E:** "sem cidade" não depende mais do histórico gravado por `chat.commit`: a pergunta pendente fica em RAM no `chat.turn`.

### 9.3 Resultados

| Verificação | Resultado |
|---|---|
| `test:climadeteccao` | **111/111** |
| `test:climacliente` | **20/20** |
| `test:intencaobusca` | **42/42** |
| `test:climaintencao` | **49/49** (eram 40; entraram A1, A2, A3, B, C (2), D (4)) |
| `npm run test:ci` no padrão | **92/93** na rodada completa (o 93º, `test:climaintencao`, falhou só no meu teste novo do log mudo, que eu tinha escrito errado: ele olhava o logger do cérebro, e a busca grava no logger global). Corrigi o teste, mostrei por mutação que ele pega o defeito, e rodei de novo a suíte sob o bloqueio do CI no motor padrão: **1/1**. A árvore final difere da rodada completa só nesse arquivo de teste |
| `npm run test:ci` com `YUI_DB_NATIVE=*` | **93/93** (rodada completa, com o teste já corrigido; o total subiu de 77 para 93 porque entraram suítes de outros trabalhos) |
| `npm run test:docssync` | **14/14** |
| Retratos dos prompts (19 situações e 4 comentários), com o meu `repoRoot` | **idênticos**: SHA-256 `818a806ab46b…` (19 situações) e `5d82ac1d619d…` (4 comentários) |
| Fim de linha (conferidor do worktree) | **0 mistos** (9 arquivos alterados: 3 CRLF e 6 LF, como já eram) |
| Mutações novas (A1, A2, A3, B, C, D) | **25/25 detectadas**, restauradas byte a byte |
| Mutações antigas (M01 a M24) contra o código final | **24/24 detectadas** (rodada sob o lock, restauradas byte a byte) |

### 9.4 Mutações novas

| # | Mutação | Detectada por |
|---|---|---|
| M25 | a pergunta da cidade nunca expira | `test:climaintencao` |
| M26 | a pergunta da cidade não é gasta pela resposta | `test:climaintencao` |
| M27 | a pergunta vale para qualquer pessoa e qualquer conversa | `test:climaintencao` |
| M28 | a resposta não é validada (qualquer fala curta vira o local e sai) | `test:climaintencao` |
| M29 | "Não achei essa cidade" não abre a pergunta | `test:climaintencao` |
| M30 | o local não para na pontuação da frase ("HIV") | `test:climadeteccao` |
| M31 | o local não precisa estar colado ao sinal | `test:climadeteccao` |
| M32 | a resposta à cidade aceita nome seguido de conversa | `test:climadeteccao` |
| M33 | qualquer palavra vira local (sem a maiúscula) | `test:climadeteccao` |
| M34 | o local leva as palavras seguintes ("Cuiabá na sexta") | `test:climadeteccao` (**depois** de endurecer a mutação: a lista de parada sozinha já barrava) |
| M35 | sinal fraco sem "?" nem local dispara | `test:climadeteccao` |
| M36 | sinal fraco com sujeito figurado dispara | `test:climadeteccao` |
| M37 | a mensagem mista é sequestrada pelo clima | `test:climadeteccao` |
| M38 | a mensagem mista vira pesquisa por intenção | `test:intencaobusca` |
| M39 | a pesquisa por intenção roda por cima do Google e da skill | `test:climaintencao` |
| M40 | o clima deixa de valer com o Google no passo | `test:climaintencao` |
| M41 | o clima deixa de valer com a skill no passo | `test:climaintencao` |
| M42 | a busca privada por intenção volta a usar o log normal | `test:climaintencao` (**depois** de refazer o teste: o primeiro olhava o logger errado e não provava nada; o novo falha com a mutação, e passa sem ela) |
| M43 | o diário não é descartado quando o monitor trata o pedido | `test:climaintencao` |
| M44 | na DM do dono todas as categorias pesquisam | `test:intencaobusca` |
| M45 | a chave do cache ignora a próxima semana e o rótulo | `test:climacliente` |
| M46 | a pergunta de saúde pesquisa | `test:intencaobusca` (**depois** de acrescentar 3 casos que só a regra de saúde barra) |
| M47 | o nome de pessoa pesquisa | `test:intencaobusca` |
| M48 | a primeira pessoa pesquisa | `test:intencaobusca` |
| M49 | basta um assunto qualquer para pesquisar | `test:intencaobusca` |

### 9.5 Riscos e o que NÃO foi verificado

- **Conservador de propósito.** Nome próprio sozinho (uma cantora, um político, um jogo novo) não pesquisa por intenção; o pedido explícito ("pesquise ...") continua. Haverá falsos negativos.
- **A pergunta pendente da cidade vive só em RAM** do cérebro: um reinício a esquece (a próxima fala vira conversa comum). Os 10 min são uma constante, sem variável de ambiente.
- **A intenção é avaliada em `turn()` antes do Google e da skill** (por causa do diário da retomada) e só depois anulada no passo; o custo é uma avaliação a mais, sem busca, sem contagem e sem gravar nada (o diário aberto é descartado).
- **A rodada de mutações novas (25, ~10 s cada, sem CI) rodou fora do lock**, numa cópia do worktree; as antigas e a CI rodaram sob o lock.
- Nada foi testado com Discord, Open-Meteo ou IA de verdade; a skill do teste é uma pasta temporária com `SKILL.md`.

### 9.6 Decisões para a Liz e o Braga

1. Manter o código com padrão `dono` e a produção com `off` (como combinado) até o Braga querer a pesquisa por intenção.
2. Na DM do dono só 3 categorias seguras pesquisam sozinhas; notícia, preço e horário pedem "pesquise ...". Liberar mais, depois, é uma linha.
3. O prazo da pergunta da cidade (10 min) deve virar variável?
4. Aceitar o detector conservador (menos sequestro e menos busca, mais "pesquise ...")?
