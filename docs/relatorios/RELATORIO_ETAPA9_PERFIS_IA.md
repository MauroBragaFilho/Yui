# Relatório da etapa 9: a camada de perfis de IA no Motor 0 (18/11/2026)

Pedido (a Liz aprovou, com condições, o desenho do núcleo de IA; ver "A Liz aprovou o desenho do núcleo de IA" no [CONTEXTO_YUI.md](../guias/CONTEXTO_YUI.md)): construir a **camada de perfis no Motor 0** (o motor nativo da Yui), **só com configuração simulada e provedores falsos**. O cérebro escolhe um **perfil de IA** por tipo de tarefa e o **OmniRoute** escolhe o provedor.

**Situação:** pronto e testado **localmente**. Nada foi commitado nem foi para a produção; o `.env` real, os bancos reais, `C:\Yui`, `C:\Tools` e o notebook não foram tocados; **nada foi alterado no OmniRoute** (nem combos, nem chaves, nem configuração) e a Yui **não aponta** para o combo `yui-gemini` nem para nada real: os nomes de combos, chaves e provedores dos testes são inventados e vivem num servidor falso em loopback aberto pelo próprio teste. Nenhum processo foi encerrado por PID achado em varredura (os testes encerram só o que abriram, pelo handle) e nenhuma IA, buscador ou serviço externo de verdade foi chamado. **Nenhum perfil vem configurado por padrão: sem configuração, o fluxo é idêntico** (as 19 situações de sempre mantêm o SHA-256 `818a806a…c0c41`, e as 4 dos comentários, `5d82ac1d…`).

> **Uma regra nova da Liz vale mais que o pedido original.** Depois do briefing, a Liz revisou o plano e mudou a regra do cabeçalho `X-OmniRoute-Decision`. Pelo pedido original, um cabeçalho ausente "não provava vazamento" e a rota privada seguia, só marcada como "não validada". **Isso foi trocado:** o perfil **privado não pode ser habilitado** enquanto a Yui não conseguir **verificar com segurança** qual provedor recebeu a solicitação. Um leitor tolerante serve **só para diagnóstico**, não para decisão de segurança. Cabeçalho ausente, inválido ou em formato desconhecido = a rota privada **falha fechada**, nunca "não validada, mas segue". Está tudo no §3 (desenho) e no §5 (a prova).

## 1. O que mudou (arquivos)

**Novos**

| Arquivo | O que é |
|---|---|
| `src/core/ai/perfis.js` | Os perfis: nomes, configuração (`YUI_IA_PERFIS` e/ou arquivo), validação (privacidade explícita, nada de agente, `auto/chaos` recusado), o provedor do perfil, o limite de tokens efetivo e a avaliação da configuração do privado |
| `src/core/ai/decisaoOmniRoute.js` | Os **dois leitores** do cabeçalho de decisão: o tolerante (diagnóstico) e o estrito (a decisão de segurança do privado), mais a validação do formato estrito |
| `src/core/ai/rotaPerfil.js` | A chamada de UM perfil ao OmniRoute, o fallback do perfil geral, a **sonda**, o **bloqueio**, a falha fechada do privado, os contadores e o estado para o diagnóstico |
| `src/core/ai/motorAgente.js` | A interface dos motores: `YUI_MOTOR_AGENTE`, a recusa do Mastra e o contrato (o motor devolve pedidos; o executor guardado) |
| `src/cerebro/seletorPerfil.js` | O seletor de perfil do cérebro (determinístico, sem chamar IA) |
| `tests/helpers/omnirouteFalso.js` | O OmniRoute falso: servidor HTTP em loopback, o cabeçalho de decisão em variações, erros 429/500, lentidão, queda, resposta vazia |
| `tests/test-perfis-ia-unidade.js`, `tests/test-perfis-ia-rota.js`, `tests/test-perfis-ia-processos.js` | As três suítes novas (`test:perfisiaunidade`, `test:perfisiarota`, `test:perfisiaprocessos`) |
| `docs/relatorios/RELATORIO_ETAPA9_PERFIS_IA.md` | Este relatório |

**Alterados**

| Arquivo | Mudança |
|---|---|
| `src/core/ai/manager.js` | `chat()` e `isolatedChat()` aceitam `perfil`; a privacidade da chamada é decidida aqui; sem `perfil` (ou sem configuração) nada muda; reexporta `verificarRotaPrivada`, `estadoDosPerfis` e `ErroDePerfil` |
| `src/cerebro/conversa.js`, `src/cerebro/pesquisa.js`, `src/cerebro/comentario.js` | Escolhem o perfil em cada ponto de chamada e o passam adiante (só quando há perfil); a falha fechada vira a mensagem curta (sem o alerta de "IA fora"); campo opcional `image` no passo do `chat.turn` |
| `src/cerebro.js` (CRLF) | Escolhe o motor (recusa o Mastra), verifica a rota privada na subida (em segundo plano) e põe `motorAgente` e `perfisDeIa` na saúde |
| `src/core/diagnostico.js` | Seções `perfisDeIa` e `motorAgente` (listas de permitidos), motivos novos e fontes padrão |
| `tests/test-diagnostico.js` | O teste do formato fixo ganhou as duas seções novas |
| `tests/externos.json` | As exceções do `test:perfisiaprocessos` (`icacls` e `whoami` do segredo do canal) |
| `scripts/run-ci.mjs` (CRLF), `package.json` (CRLF) | As três suítes na CI e os três scripts |
| `README_TESTES.md`, `docs/README.md`, `docs/guias/CONTEXTO_YUI.md`, `docs/arquitetura/ETAPA3_DONOS_E_CONTRATO.md` (§12), `docs/content_pt/ENVIRONMENT.md` (CRLF), `docs/content_pt/GATEWAY.md`, `docs/content_pt/YUI_API.md` | Documentação |

**Não tocados:** `llmHandler.js`, `mcp_tools.json`, `mcpToolPanelHandler.js`, `scripts/soak-dois-processos.mjs`, `scripts/importar-memoria-yui.mjs`, `tests/test-importar-memoria.js`, `sources/`, o `iaFalsa.js` (a IA falsa de sempre continua valendo nos testes antigos) e o app.

## 2. A fronteira: quem decide o quê

| Quem | Decide |
|---|---|
| **O cérebro** (`seletorPerfil.js`) | O **perfil** de cada chamada. Sem chamar IA e sem saber quem é a pessoa: recebe só o ponto de chamada, se é privada, se tem imagem, o texto e o tamanho do histórico |
| **O AI Manager** (`manager.js`, `rotaPerfil.js`) | **Como** chamar: UMA chamada ao OmniRoute com o `modelo` do perfil, o limite de tokens e a chave do provedor cadastrado na Yui. A **privacidade da chamada** é decidida aqui, pela própria chamada (`sensitive` ou memória pessoal) |
| **O OmniRoute** | O **provedor**, dentro do combo. **A Yui não tem um segundo roteador** |
| **O motor de políticas e o `guardToolCall`** | O que pode ser feito. **O modelo escolhido não concede permissão nenhuma** |

Um perfil é uma **modalidade de execução, não um agente**: só `modelo`, `maxTokens`, `privacidade`, `provedor` (e, no privado, três campos de segurança). Persona, memória, ferramentas, permissão ou prompt no perfil são **recusados** na validação. Nada em `perfis.js` importa permissões ou o guarda (um teste confere).

## 3. O desenho

### 3.1 Os perfis e a configuração

`conversa`, `rapido`, `pesquisa`, `raciocinio`, `privado`, `visao` e o `local` (**reservado e desligado**: aceito na configuração, nunca ativo; ligá-lo é recusado). Configuração por `YUI_IA_PERFIS` (JSON) e/ou `YUI_IA_PERFIS_ARQUIVO` (a variável vence o arquivo, perfil por perfil; o arquivo trocado é relido sozinho). Cada perfil tem `modelo` (o id do combo que vai no campo `model`), `maxTokens` (64 a 8192), `privacidade` **explícita** (`geral` ou `privada`) e `provedor` (um provedor cadastrado na Yui: o padrão é o `omniroute` do template do painel, **anônimo**).

O mapeamento **proposto** pela Liz está só como **exemplo** na documentação ([ENVIRONMENT.md](../content_pt/ENVIRONMENT.md#perfis-de-ia-e-o-omniroute-etapa-9-só-local-só-com-provedores-falsos-nos-testes)): `conversa = auto`, `rapido = auto/fast`, `pesquisa` e `raciocinio = auto/smart`, `privado` = combo autenticado exclusivo, `visao` = combo com suporte comprovado a imagens. **Nunca ligado por padrão.** Os combos virtuais (`auto`, `auto/fast`, `auto/smart`) vêm do README da versão 3.8.52 e precisam ser conferidos no OmniRoute real. **`auto/chaos` nunca:** qualquer modelo com "chaos", em qualquer caixa e posição, é recusado na validação; o perfil privado também recusa qualquer combo virtual `auto...` (eles misturam provedores anônimos).

### 3.2 O seletor (qual perfil em cada ponto)

Regras na ordem; a primeira que vale decide (tudo em `seletorPerfil.js`, testável, sem I/O):

| # | Regra | Perfil |
|---|---|---|
| 1 | Chamada **privada** (o dono em DM, memória pessoal, texto de anexo, o otimizador da busca, que já é sensível) | `privado` (se o dono declarou o perfil; senão `null`: o fluxo de hoje). **A privacidade vence tudo** (imagem e escalada não tiram a chamada do `privado`) |
| 2 | **Imagem** anexada (`options.image` ou o bloco de visão que o bot põe no prompt) | `visao` |
| 3 | O **ponto**: comentário do `/steam_jogo` e do `/converter_moeda`, otimizador da busca (pública) e a conversa por voz | `rapido` |
| 4 | A **síntese da pesquisa** | `pesquisa` |
| 5 | A **conversa** principal e o `/yui` | `conversa`, com a **escalada** para `raciocinio` por sinais simples |
| 6 | Perfil não configurado | `rapido`, `pesquisa` e `raciocinio` descem para `conversa`; sem `conversa`, `null` (o fluxo de hoje) |

**A escalada** (documentada e ajustável por `YUI_IA_ESCALADA` e `YUI_IA_ESCALADA_CONTEXTO_CHARS`): `codigo` (bloco ```` ``` ````, erro de programa como `TypeError` ou `Traceback`, ou duas palavras e três símbolos de código), `planejamento` (pede um plano, um roteiro, uma comparação, "passo a passo"... com pelo menos 60 caracteres) e `contexto` (histórico mais o pedido com 8000 caracteres ou mais).

Sem nenhum perfil configurado o seletor devolve `null` em tudo, e a chamada de IA do cérebro **não ganha nenhum campo** (o teste confere as chaves exatas).

### 3.3 A chamada por perfil e o fallback

Com o perfil configurado, o AI Manager faz **uma** chamada ao OmniRoute (o endereço e a chave do provedor cadastrado na Yui; o corpo é o de sempre, com `model` = o do perfil). Não revezamos provedores nem repetimos. O que acontece quando a rota falha **por inteiro** (rede, tempo, 401, 429, 5xx, resposta vazia ou inválida, provedor não cadastrado):

| Perfil | O que acontece |
|---|---|
| **Geral** | Cai no **fluxo de hoje** (o backend ativo: a cadeia ou o gateway), **registrando o fallback** (contador, log e a lista das últimas chamadas) |
| **Privado** | **Nunca cai** em outra rota nem em rota anônima: **falha fechada** com uma mensagem curta e clara (`ErroDePerfil`) |
| Qualquer um, mas a chamada é **privada** e o perfil é geral | O perfil geral **recusa**: a chamada segue pelo fluxo de hoje, que já nunca usa provedor anônimo. **Um fallback nunca muda o nível de privacidade da tarefa** |

`AI_PRIVATE_LOCAL_ONLY=true` com memória pessoal: a rota do perfil é nuvem, então o backend (local) atende.

### 3.4 O perfil privado: falha fechada (a regra da Liz)

**Habilitar** exige as duas coisas:

1. **Configuração completa e verificável:** classificação `privada`, `chaveVinculada: true` (a declaração de que a chave do provedor está vinculada ao combo no OmniRoute), `provedoresPermitidos` (a lista), o **formato estrito** `decisao` e o provedor da Yui cadastrado como **NÃO anônimo** e com chave. Qualquer item faltando = a chamada privada **não sai**.
2. **Uma verificação prévia da rota (a sonda):** uma chamada **sem nenhum conteúdo privado** (uma frase fixa), pela **mesma rota e chave** do perfil, na subida do cérebro (em segundo plano). O cabeçalho dela é lido pelo **leitor estrito** e precisa nomear um provedor da **lista permitida**. Sem sonda válida, a conversa privada **não sai pelo perfil** e responde a falha fechada.

**Em cada chamada privada real:** cabeçalho **ausente**, **inválido**, em **formato desconhecido**, com o campo **repetido** ou com **provedor fora da lista** = a resposta **NÃO é entregue**, o perfil privado passa a **BLOQUEADO** (volta **só** por nova verificação pedida de propósito), o dono recebe um **aviso** (`alertOwner`, no máximo um por hora), a **auditoria** registra (`ia.rota_privada_bloqueada`: só o motivo e o provedor citado, filtrado) e o diagnóstico mostra o problema. Uma falha de rede, 429 ou 500 **não prova vazamento**: fecha aquela chamada sem bloquear a rota (e sem migrar de rota).

**Os dois leitores são separados** (`decisaoOmniRoute.js`):

| | Tolerante | Estrito |
|---|---|---|
| Serve para | **Só o diagnóstico** (perfis gerais) | **A decisão de segurança** (só o perfil privado) |
| Aceita | JSON, pares chave=valor, texto livre com o nome do provedor | **Só o formato declarado** pelo dono (`pares` com o campo, ou `json` com o caminho do campo) |
| Sem o provedor | `confirmada: false` ("não confirmado"); a conversa segue | O cabeçalho **não vale** (falha fechada) |
| Saída | Só palavras permitidas e números; um valor com cara de segredo vira nada | Só o id do provedor, conferido e em minúsculas |
| Sem a definição do formato | — | **Não lê nada: o perfil privado simplesmente não habilita** (o padrão) |

**O formato estrito vem DESLIGADO:** sem `decisao` na configuração do privado, ele não habilita. É o esperado até o Braga confirmar o formato no OmniRoute real (§6).

**Estados da rota privada:** `desligada` (nada declarado), `incompleta` (a configuração falta algo), `nao-verificada`, `validada`, `nao-validada` (a sonda falhou) e `bloqueada`. **Nenhum sobrevive a um reinício** (a nova sonda decide) e a mudança da configuração, do endereço ou da chave do provedor volta a rota para `nao-verificada`. A sonda sozinha (em segundo plano, com intervalo, `YUI_IA_SONDA_INTERVALO_S`) só roda do `nao-verificada` ou de uma falha de rede; **nunca** do `bloqueada`.

### 3.5 O limite de tokens

O **menor** entre o `maxTokens` do perfil, a **capacidade conhecida** do provedor (a declarada no cadastro ou a da tabela da Yui; **desconhecida não se inventa**: fica fora da conta e o diagnóstico mostra `null`) e o teto global (`YUI_MAX_TOKENS_TETO`), e **nunca passa de 4096** nas chamadas por perfil (mesmo com o teto global em 8192). Usa `limitesTokens.js`.

### 3.6 O diagnóstico

`GET /v1/admin/diagnostico` ganhou `perfisDeIa` e `motorAgente` (só o dono, só leitura, o formato de sempre). Cada campo é reconstruído por uma **lista de permitidos**: o motor, o perfil, o **combo pedido**, o **provedor que respondeu** (sanitizado), a **estratégia**, o **fallback** (sim ou não, e a contagem), o **limite de tokens efetivo**, a **latência**, o **resultado**, os **contadores por perfil** e o **estado da rota privada**. Nunca leva chave, cabeçalho (nem o de autenticação nem o de decisão), prompt ou conteúdo. Uma falha na coleta nunca afeta o cérebro (a seção vira vazia). Estado geral: rota privada **bloqueada** = `problema`; incompleta, não verificada, não validada, perfis com erro e motor recusado = `atencao`.

### 3.7 O motor do agente (só a interface)

`YUI_MOTOR_AGENTE` (padrão `nativo`). `mastra` **não está implementado**: o cérebro **recusa**, registra (log e auditoria `ia.motor_recusado`), mostra no diagnóstico e continua no nativo; nenhum valor instala ou importa o Mastra. **O contrato mínimo de qualquer motor** (`motorAgente.js`): (1) o motor devolve **pedidos** (`{ ferramenta, argumentos }`) e nunca executa; (2) todo pedido passa pelo **`guardToolCall`** (que consulta o **motor de políticas**) e só depois pelo **mesmo executor** que o dono do processo injeta; (3) o motor só recebe `pedirFerramenta` (nunca o executor); (4) o pedido é só dado (nome conferido, argumentos em JSON, tamanho limitado); (5) um pedido por turno por padrão; (6) o guarda que falha vale como bloqueio; (7) nem o motor nem o perfil concedem permissão.

## 4. O que NÃO mudou (a preservação)

- **Sem nenhum perfil configurado:** o seletor devolve `null`, a chamada de IA do cérebro não ganha nenhum campo (o teste confere as chaves exatas) e o AI Manager entrega ao backend exatamente o que entregava. O backend **nunca** recebe o campo `perfil`.
- **Retrato dos prompts do processo único, antes e depois:** as 19 situações de sempre mantêm o SHA-256 `818a806a…c0c41` (o mesmo, byte a byte) e as 4 dos comentários (servidor e DM) mantêm `5d82ac1d…`, **idênticas**. O `llmHandler.js` não foi tocado.
- O **app** (`/v1/chat` e o agente) não passa `perfil`: fica como está (o piloto no app usa os mesmos perfis, em outra rodada).
- Sem `YUI_CEREBRO_EXTERNO` o seletor nem entra em ação (só o cérebro escolhe perfis).

## 5. As condições da Liz, cada uma com a prova

Os números dos testes estão no §7. As três suítes novas: **U** = `test:perfisiaunidade`, **R** = `test:perfisiarota`, **P** = `test:perfisiaprocessos`.

| Condição | Prova |
|---|---|
| **Seleção de perfil com provedor falso (perfil certo)** | **R-A:** cada perfil vai com o seu modelo, a chave geral e o limite do perfil, e o seletor do cérebro leva cada ponto ao combo certo; **U-C:** a tabela do seletor; **P-2 e P-3:** pelos processos, o membro vai por `auto` e `auto/fast` |
| **Privado em combo ou provedor anônimo (bloqueado)** | **U-A:** privado com `auto` ou `auto/...` recusado; provedor anônimo, ausente ou sem chave = configuração incompleta; **R-B:** provedor anônimo na configuração = nenhuma chamada sai; um provedor fora da lista na resposta = bloqueio; **P-5** |
| **Padrão sem configuração (comportamento anterior preservado)** | **U-E** (chaves exatas da chamada de IA e do backend), **R-A** (nenhuma chamada ao OmniRoute, o backend atende) e o **retrato**: SHA-256 `818a806a…c0c41` e `5d82ac1d…` iguais |
| **Cabeçalho com segredo** | **U-B** (o leitor tolerante nunca devolve o segredo, em 7 formas de plantá-lo), **R-D** (o segredo plantado e as chaves de API fora do diagnóstico, do log, do alerta, da auditoria e dos erros, no perfil geral e no privado, na sonda e na chamada real) e **P-7** (nos logs de todos os processos, nos arquivos, na auditoria, nas DMs de alerta, na saúde e no diagnóstico) |
| **Fallback privado (nunca migra para rota anônima)** | **R-B:** 500, 429, queda, lentidão, resposta vazia ou inválida no combo privado = falha fechada; o servidor falso só viu `combo-privado` com a chave privada; o fluxo de hoje não foi usado; um perfil geral nunca atende chamada privada; **P-4** pelos processos |
| **Provedor indisponível (falha controlada)** | **R-C:** 429, 500, queda, lentidão, resposta vazia, resposta inválida, 401 e provedor não cadastrado = fallback registrado; com o fluxo de hoje também fora, a chamada rejeita (controlado); **P-4** |
| **Limite de tokens (nunca passa de 4096)** | **U-C** (a conta) e **R-C** (o que o servidor recebeu: 4096, 100, 512 pela capacidade declarada; com o teto global em 8192 continua 4096; com 512 vale 512); **P-7** (nenhuma chamada acima de 4096) |
| **Motor 1 desativado (Motor 0 funciona normalmente)** | **U-D** (`mastra` recusado, registrado, ativo = nativo) e **P-6b** (o cérebro de verdade sobe com `YUI_MOTOR_AGENTE=mastra`: recusa no log, na auditoria e no diagnóstico, e a conversa do membro e a do Braga seguem normais) |
| **Motor falso pedindo ferramenta (guarda e política obrigatórios)** | **U-D:** com a categoria de mídia apertada (`POLICY_MEDIA_AUTONOMY=DENY`) em `enforce`, o pedido do motor falso é negado, auditado e o executor **nem é chamado**; com a política liberando, o guarda vem antes do executor; pedido com função, nome estranho, argumentos que não são objeto, enorme ou com código é recusado; o guarda que lança vale como bloqueio; o motor só vê `pedirFerramenta`; o perfil não muda a decisão do guarda |
| **Concorrência (sem duplicar chamadas nem gravações)** | **R-E:** 12 conversas ao mesmo tempo = 12 chamadas (uma por conversa, cada resposta com a marca da própria conversa) e **nenhuma** gravação na auditoria; duas violações ao mesmo tempo = **um** bloqueio, **um** alerta e **uma** linha de auditoria; cinco sondas = **uma**; **P-2** pelos processos (seis pedidos, seis chamadas) |
| **Reinício (configuração recuperada)** | **U-A** e **R-E:** a mesma configuração (os mesmos perfis e a mesma assinatura) vinda do arquivo; a rota privada volta a exigir verificação (a validação e o bloqueio não sobrevivem); **P-6:** o cérebro de verdade reinicia com a configuração recuperada e uma sonda com segredo plantado não valida |
| **Isolamento entre usuários** | **R-F:** o Braga em DM e um membro no servidor ao mesmo tempo, seis rodadas, tempos diferentes: cada um com o seu combo, a sua chave e a sua marca (nenhuma requisição mistura os dois); o pedido de uma pessoa nunca herda o perfil, a privacidade ou a chave de outra, **também pelo `chat.turn` e pelo comentário do cérebro de verdade**; **P-2:** pelos processos, 3 rodadas |
| **`auto/chaos` recusado na validação** | **U-A** (cinco grafias, em qualquer perfil e no privado) e **R-A** (nenhuma chamada com ele chega ao servidor) |
| **Regra nova: cabeçalho ausente, inválido, em formato desconhecido ou provedor fora da lista no privado = falha fechada e perfil bloqueado** | **R-B:** 10 casos numa chamada real (ausente, estranho, campo repetido, JSON no lugar de pares, texto livre, segredo no campo do provedor, cabeçalho enorme, sem o campo, provedor fora da lista em três grafias): a resposta é descartada, a rota fica bloqueada, UMA linha de auditoria, UM alerta; bloqueada, a conversa privada nem sai e o aviso não se repete; **P-5** pelos processos |
| **Regra nova: sonda válida habilita; sonda inválida não habilita** | **R-B:** a sonda válida leva só a frase fixa, pelo combo e pela chave do privado, **sem nenhum conteúdo privado** (a marca de uma conversa privada anterior não vai junto) e habilita; 12 sondas inválidas (ausente, estranho, fora da lista, repetido, JSON, texto livre, segredo, queda, 500, 429, vazia, corpo inválido) e uma lenta não habilitam e a conversa privada continua fechada; só o pedido explícito sai do bloqueio; **P-1** pelos processos |
| **Regra nova: perfis NÃO privados seguem com o leitor tolerante mesmo sem cabeçalho** | **R-C:** cabeçalho ausente ou estranho: a conversa segue e o diagnóstico mostra "não confirmado" (provedor `null`, decisão `nao-confirmada`); com os formatos plausíveis (pares, JSON, texto livre) o provedor, a estratégia e a latência aparecem |
| **Alerta ao dono com limite de repetição e auditoria** | **R-B** (o alerta e a auditoria, uma vez por bloqueio), **R-E** (o **alerter de verdade**: duas violações na mesma hora = uma DM; passada a hora, a próxima vai) e **P-5** (a DM de alerta chega ao Discord falso, uma só, com o provedor citado) |

## 6. O formato do cabeçalho `X-OmniRoute-Decision`: PENDÊNCIA (precisa ser confirmado antes de ligar)

**O formato exato é desconhecido.** O que sabemos vem do README da versão instalada (3.8.52): o cabeçalho "diz qual estratégia, provedor e latência atenderam". Ninguém conferiu uma resposta real. Por isso:

- o leitor **tolerante** aceita vários formatos plausíveis e serve só para o diagnóstico (e o diagnóstico diz "não confirmado" quando não entende);
- o leitor **estrito** só lê o formato que o dono **declarar** em `decisao` (`pares` com o nome do campo, ou `json` com o caminho do campo). Hoje os testes usam `provider=<id>;strategy=priority;latency=42`, **inventado** pelo teste;
- **o perfil privado não habilita sem essa definição** (é o estado inicial). Antes de ligar, o Braga precisa: (1) mandar uma chamada de verdade ao OmniRoute, **por um combo e uma chave de teste**, e ler o cabeçalho; (2) conferir se ele nomeia **um** provedor e **qual** é o campo; (3) conferir se, num combo com fallback, ele diz o provedor que **de fato respondeu** (e não só o primeiro da fila); (4) conferir se o nome do provedor no cabeçalho é o **mesmo** que vai na lista `provedoresPermitidos`. Se o OmniRoute não oferecer um cabeçalho com um provedor único e estável, **o perfil privado não pode ser ligado** como está (veja a decisão 1 no §10).

## 7. Testes e resultados

| Verificação | Resultado |
|---|---|
| `npm run test:ci` no padrão (`sql.js`) | **69/69** suítes (eram 66: entram `test:perfisiaunidade`, `test:perfisiarota` e `test:perfisiaprocessos`); 20 com o bloqueio próprio, 48 sob o bloqueio do CI e 1 declarada no registro |
| `npm run test:ci` com `YUI_DB_NATIVE=*` | **69/69** suítes |
| App (`cd apps/yui-app && npm test`) | **58/58** |
| `npm run test:tts-ia` (fora da CI, cobre o `llmHandler`) | **68/68** |
| `npm run test:docssync` | **14/14** |
| `npm run test:perfisiaunidade` (novo, na CI, sob o bloqueio) | **41/41**, ~1 s |
| `npm run test:perfisiarota` (novo, na CI, sob o bloqueio; o servidor falso é aberto pelo próprio teste) | **41/41**, ~5 s |
| `npm run test:perfisiaprocessos` (novo, na CI, com processos de verdade e o bloqueio próprio) | **9/9**, ~26 s |
| `npm run test:diagnostico` (o teste do formato fixo ganhou as duas seções novas) | **13/13** |
| Retrato do que o processo único manda ao provedor: as 19 situações de sempre, **antes e depois** | **idêntico** byte a byte (SHA-256 `818a806a…c0c41`, o mesmo de antes) |
| Retrato dos 4 comentários (servidor e DM), antes e depois | **idêntico** (SHA-256 `5d82ac1d…`) |
| Fim de linha | conferido por um script Node em todos os arquivos mexidos ou novos (186 arquivos): **nenhum misto**; `cerebro.js`, `run-ci.mjs`, `package.json` e `ENVIRONMENT.md` continuam CRLF; os LF continuam LF; `mcp_tools.json`, `mcpToolPanelHandler.js` e `llmHandler.js` não foram tocados |
| Pastas temporárias e processos | os testes apagam as próprias pastas (nenhuma sobrou); nenhum monitor ou comando ficou rodando; nenhum processo foi encerrado por PID achado em varredura |

**Prova de que o bloqueio de integração externa vale:** as três suítes novas rodam sob o bloqueio (as duas de um processo só, pelo `run-ci`; a de processos, pelo bloqueio próprio com só o `icacls` e o `whoami` do segredo do canal declarados no registro `tests/externos.json`). A única "rede" é a porta do OmniRoute falso, aberta pelo próprio teste (a porta entra na lista das portas do teste). Nenhuma tentativa bloqueada em nenhuma delas.

**Os testes detectam de verdade?** Conferi por **mutação** (uma mudança por vez no código de produção, rodando os testes certos e restaurando o arquivo, conferido byte a byte): **16 de 16** mutações foram detectadas.

| Mutação | Quem derrubou |
|---|---|
| O leitor estrito aceita qualquer cabeçalho | `test:perfisiarota` (10) e `test:perfisiaprocessos` |
| O privado que falha cai no fluxo de hoje | `test:perfisiarota` (19) |
| A privacidade deixa de ser decidida no gerente (o perfil geral atenderia uma chamada privada) | `test:perfisiarota` (2) |
| O privado não exige a sonda | `test:perfisiarota` (8) |
| O limite do perfil sem o teto absoluto de 4096 | `test:perfisiaunidade` (1) e `test:perfisiarota` (1) |
| O seletor ignora a privacidade | `test:perfisiaunidade` (2) e `test:perfisiarota` (3) |
| O cérebro não passa o perfil à chamada de IA | as três suítes |
| O leitor tolerante deixa passar valor com cara de segredo | `test:perfisiaunidade` (1) e `test:perfisiarota` (1) |
| A violação não bloqueia a rota | `test:perfisiarota` (7) e `test:perfisiaprocessos` |
| O motor falso executa sem o `guardToolCall` | `test:perfisiaunidade` (3) |
| O diagnóstico deixa passar um identificador com cara de segredo | `test:perfisiaunidade` (1) |
| `AI_PRIVATE_LOCAL_ONLY` deixa de valer para a rota do perfil | `test:perfisiarota` (1) |
| A rota privada não volta a "não verificada" quando a chave muda | `test:perfisiarota` (1) |
| O perfil `local` pode ficar ativo | `test:perfisiaunidade` (1) |
| `auto/chaos` deixa de ser recusado | `test:perfisiaunidade` (1) e `test:perfisiarota` (1) |
| A verificação sem o pedido explícito desbloqueia a rota bloqueada | `test:perfisiarota` (1) |

Um achado do caminho: a mutação "a sonda sozinha também roda do estado bloqueado" **não** foi detectada, porque a rota tem **duas** guardas (a da sonda sozinha e a da própria verificação): é uma mutação equivalente. Troquei por uma que tira a guarda da verificação (a 16ª acima) e acrescentei um teste que prova, com o relógio adiantado, que uma rota bloqueada nunca é sondada sozinha.

**Falhas antigas fora da CI** (registradas no §13.7 do relatório da etapa 8; **não rodei de novo nesta rodada** e esta etapa não mexeu no que elas cobrem): `test:researchentries` (3: o `+yui` com pré-rota, o Q28 e a que confere que o `server.js` é LF puro, e ele é CRLF na pasta de trabalho) e `test:llmlimits` (o `await` sem fim da linha 477). Também não rodei nenhuma suíte externa (opt-in).

Comandos longos rodaram em segundo plano; nenhum monitor ou comando ficou rodando no fim.

## 8. Riscos

- **O formato do cabeçalho é a premissa mais fraca** (§6): enquanto não for confirmado no OmniRoute real, o perfil privado não liga, de propósito.
- **A resposta de uma chamada privada já saiu quando a violação é detectada.** A Yui descarta a resposta, bloqueia a rota e avisa, mas **não dá para desfazer** o envio daquela conversa ao provedor que o OmniRoute escolheu. A sonda existe para reduzir a chance disso; o bloqueio, para ela não se repetir.
- **A sonda mede a rota num instante.** Um combo com fallback pode escolher outro provedor depois: por isso **cada** chamada privada também é conferida pelo cabeçalho.
- **A privacidade é decidida pela chamada** (`sensitive`, memória pessoal): a conversa de um membro que leva memória no prompt também é "sensível" e, com o perfil privado declarado, vai pelo privado (e falha fechada se a rota não estiver verificada). É o que a regra de hoje ("nunca provedor anônimo com memória") pede, mas pesa mais no perfil privado.
- **O otimizador da busca** é uma chamada sensível por desenho hoje. Com o perfil privado declarado ele vai pelo `privado` (não pelo `rapido`); sem o privado, segue como hoje.
- **A escalada é heurística** (regras de texto simples): pode escalar à toa ou deixar de escalar; é ajustável e só vale com o perfil `raciocinio` configurado.
- **O bloqueio e a validação não sobrevivem a um reinício** (de propósito): depois de reiniciar, a conversa privada só volta com uma sonda boa. Um OmniRoute fora na subida deixa a rota "não validada" até a sonda sozinha (a cada 60 s) acertar.
- **Imagem:** hoje a imagem chega ao cérebro como descrição em texto. O perfil `visao` só atende quem passa `options.image` ou o bloco de visão; o modelo do combo de visão não recebe a imagem de verdade nesta fase.
- **Os testes dependem de o servidor falso imitar o OmniRoute.** Eles provam a lógica da Yui, **não** o comportamento do OmniRoute real.
- **Nada foi para a produção.** Tudo isto só vale quando o Braga mandar commitar e fazer o deploy, e com a configuração dos perfis feita por ele.

## 9. O que ficou para depois

- **Confirmar o formato do cabeçalho no OmniRoute real** e escrever a configuração do `privado` (combo, chave vinculada, lista de provedores) com o Braga (§6).
- Uma forma **de operar** a nova verificação da rota privada (hoje: a subida do cérebro, a sonda sozinha e a função `verificarRotaPrivada({ desbloquear: true })`): um botão ou comando do dono, com aprovação.
- O **piloto no app** com os mesmos perfis (o app ainda não passa `perfil`), e a aba de diagnóstico lendo `perfisDeIa`.
- O **Motor 1 (Mastra)**: só depois do piloto, isolado e com aprovação; hoje só existe o contrato e o motor falso dos testes.
- O perfil **`local`** (um endpoint local futuro): o ponto de ligação existe, desligado.
- Um **combo de visão** de verdade e o envio da imagem ao modelo (hoje só a descrição em texto).
- Decidir se o **otimizador** deve ir pelo `rapido` (§10, decisão 4).

## 10. Decisões para a Liz e o Braga

1. **O perfil privado depende de o OmniRoute oferecer um cabeçalho de decisão estável** (§6). Se ele não nomear um provedor único, ou se o combo com fallback não disser quem de fato respondeu, o perfil privado não pode ser habilitado com este desenho. Confirma o desenho (sonda prévia, leitor estrito e bloqueio) e quem vai confirmar o formato no OmniRoute real? Se o formato não servir, a alternativa é um combo privado com **um único provedor** (sem fallback), em que a lista permitida tem um nome só.
2. **A privacidade da chamada** decide o perfil: toda chamada "nunca provedor anônimo" (memória, anexo, DM do dono) vai pelo `privado` se ele estiver declarado. De acordo, ou o `privado` deve valer só para a DM e o contexto pessoal do Braga?
3. **Perfil privado declarado, mas incompleto ou não verificado = a conversa privada fecha** (mensagem curta), em vez de continuar "como hoje". É a leitura de "qualquer coisa faltando = a chamada privada não sai". Quem não quiser isso usa `habilitado: false` (volta ao fluxo de hoje). De acordo?
4. **O otimizador da busca** é sensível hoje e, com o `privado` declarado, vai por ele. Prefere o `rapido` (mudando a regra de hoje: o otimizador deixaria de ser "nunca provedor anônimo")?
5. **A sonda na subida e a sonda sozinha** (a cada 60 s enquanto a rota não está verificada) gastam uma chamada pequena ao combo privado. Aceitável para a cota? O intervalo é `YUI_IA_SONDA_INTERVALO_S` (`0` desliga as sozinhas).
6. **Quem desbloqueia uma rota bloqueada:** hoje só uma nova verificação pedida de propósito (por código) ou um reinício com a sonda boa. Quer um comando do dono para isso (com aprovação) antes do piloto?
7. **A escalada para `raciocinio`** (código, planejamento e contexto de 8000 caracteres): de acordo com os sinais e com o limite? O `raciocinio` com `auto/smart` pode gastar mais cota.
8. **Mapeamento inicial** (conversa `auto`, rapido `auto/fast`, pesquisa e raciocínio `auto/smart`): continua só como exemplo até o Braga conferir os combos virtuais no OmniRoute real e escolher o combo privado e o de visão. O combo `yui-gemini` (chaves gratuitas do Google) **não** serve para o `privado`, a menos que as chaves sejam de um projeto com cobrança.
9. **Próximo passo:** a validação da Liz desta rodada; depois o teste do roteamento contra um OmniRoute de teste (combo e chave só de teste, com o Braga) e o piloto no app.

## 11. Revisão da Liz sobre as decisões do §10 e o que foi aplicado (18/11/2026)

A Liz respondeu as sete decisões do §10 (a aprovação continua **restrita ao desenvolvimento isolado**: nada disso autoriza ativação em produção, alteração do `.env`, commit nem mudança de roteamento).

| Decisão | Resposta da Liz | Situação |
|---|---|---|
| a) A privacidade da chamada decide o perfil | De acordo: a DM do Braga, a memória pessoal e os anexos com conteúdo privado escolhem o perfil privado, quando declarado. **Na dúvida sobre a classificação, tratar como privado** | Já era o comportamento |
| b) Privado declarado, mas incompleto ou não verificado | De acordo: a resposta é bloqueada; **nunca** cai em rota pública | Já era o comportamento |
| c) Otimizador da busca | O perfil `rapido` só quando a pesquisa puder ser feita **sem transmitir conteúdo privado**; se depender de contexto privado, exige rota privada verificada ou **não pesquisa** | O otimizador continua sensível (vai pelo privado); sem o privado verificado, a conversa privada fecha. Nada mudou |
| d) Sonda | 60 s não serve. **Sonda na subida, sob demanda e a cada 5 minutos enquanto não verificada, com limite de tentativas e registro das falhas** | **Aplicado:** padrão de 300 s; `YUI_IA_SONDA_MAX_TENTATIVAS` (padrão 12 seguidas, depois as sozinhas pausam); cada falha registrada (diagnóstico e log) |
| e) Comando do dono | Sim, mas **só pede nova verificação, nunca desbloqueia direto**; o desbloqueio só ocorre depois de uma sonda **válida** e da confirmação do provedor permitido | **Aplicado no núcleo:** uma verificação pedida que falha **mantém a rota bloqueada** (antes passava a "não validada"). O comando do dono em si ainda não existe (depende do piloto) |
| f) Escalada para `raciocinio` | De acordo (código, planejamento e contexto acima de 8000 caracteres), com critérios determinísticos, sem transformar toda mensagem longa em tarefa complexa | Já era assim |
| g) `yui-gemini` no privado | Correto: chaves gratuitas não atendem ao privado. Sem rota autenticada e verificada, o privado fica bloqueado | Já era assim |

**A sonda, depois do ajuste:** na subida do cérebro (um pedido de propósito: recomeça a conta), por pedido do dono (idem) e **sozinha a cada 5 minutos** enquanto a rota não está verificada (ou a última falhou por rede, tempo, servidor, HTTP ou cota). Cada sonda que falha conta como falha seguida; ao chegar ao limite (12, ou `YUI_IA_SONDA_MAX_TENTATIVAS`) as sozinhas **pausam**, com uma linha de aviso no log. Só voltam por um pedido de propósito, por uma configuração nova (a assinatura mudou) ou por um reinício. Uma sonda válida zera a conta. O diagnóstico mostra `falhasSeguidas`, `sondaSozinhaPausada` e `falhasRecentes` (só o motivo em palavra fixa e há quanto tempo). Uma rota **bloqueada** nunca é sondada sozinha. Testes: 3 novos em `test:perfisiarota` (44 no total).

### O formato real do cabeçalho `X-OmniRoute-Decision` (lido no código do OmniRoute 3.8.52 do notebook, só leitura; nenhuma chamada)

`src/domain/omnirouteResponseMeta.ts` monta o valor como **`strategy=<nome>; provider=<apelido>; latency_ms=<n>`** (a estratégia do combo ou `single` para quem não é combo; o provedor é o **apelido** do OmniRoute, o mesmo de `X-OmniRoute-Provider`, e não o id completo). O cabeçalho só leva a estratégia, o apelido público do provedor e a latência (nunca erro, pilha ou segredo).

- O leitor estrito da Yui lê esse formato com `decisao: { formato: 'pares', campoProvedor: 'provider' }` (conferido offline: o valor real passa; campo `provider` repetido, ausente ou valor com caracteres estranhos falham fechados). O separador padrão (`;`) serve, com ou sem espaço depois dele.
- **A lista `provedoresPermitidos` do perfil privado tem que usar os apelidos** que o OmniRoute emite (por exemplo, o apelido do Gemini CLI não é `gemini-cli`).
- **Ainda por confirmar numa chamada de teste (combo e chave só de teste, com o Braga):** se, num combo com fallback, `provider` é quem **de fato respondeu** (o código monta o cabeçalho na resposta de cada tentativa, o que sugere que sim, mas isso é leitura de código, não prova). Enquanto isso o perfil privado continua **desligado**.
