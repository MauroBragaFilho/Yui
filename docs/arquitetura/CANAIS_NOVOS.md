# Canais novos para a mesma Yui: o contrato, o YouTube Live e o programa no PC

> **PRIVADO** (fica fora do Git). Preparo de 19/11/2026 (item 6 do roadmap de 18/11): **tudo desligado por chave e sem efeito**. Nada daqui é carregado por `src/index.js`, `src/cerebro.js` nem pelo supervisor; os arquivos novos só existem e são testados. Base: `docs/arquitetura/PROPOSTA_CEREBRO_UNICO_YUI.md` (§4.1 o contrato, §5 a persona por canal, §7 o YouTube Live).

## 1. O que existe agora

| Peça | Arquivo | O que faz |
|---|---|---|
| Contrato | `src/core/canais/contrato.js` | A lista fechada de canais, o formato do PEDIDO e da RESPOSTA com validação estrita, a tabela de tamanho e estilo por canal, o teto de papel por canal. Puro, **sem nenhum import** |
| Estilo | `src/core/canais/estilo.js` | `ajustarTextoAoCanal`: leva um texto qualquer ao tamanho e ao estilo do canal (200 caracteres, uma ideia, sem lista, sem link no YouTube) |
| Persona | `persona/yui-youtube.md` + `src/core/persona.js` (`personaDoCanalTexto`) | A persona pública (nunca IA, nunca humana) mais as regras de chat ao vivo no fim |
| Adaptador | `src/adaptadores/youtube/*` | O esqueleto do bot de YouTube Live, em funções puras e injetáveis (cliente, relógio, cérebro e aviso ao dono entram de fora) |
| Servidor falso | `tests/helpers/youtubeFalso.js` | A API do YouTube imitada em 127.0.0.1, só para os testes |
| Testes | `test:canais` (29), `test:canalyoutube` (51) | Veja o `README_TESTES.md` |
| Chave | `YUI_YOUTUBE_LIVE=false` | Só `true` liga (`youtubeLigado`). Nada a lê ainda além do próprio adaptador |

## 2. O contrato único entre canal e cérebro

### 2.1 Os canais

`discord_dm`, `discord_guild`, `app`, `pc`, `youtube_live` (lista fechada; qualquer outro nome é recusado). O `src/core/channel/protocol.js` (o canal local da etapa 3) já tem os papéis de conexão `bot`, `app`, `pc` e `youtube` (`CHANNEL_ROLES`): o contrato novo é o conteúdo do que atravessa essa conexão, não outra conexão.

### 2.2 O pedido (canal -> cérebro)

```js
{ canal, pessoa, conversa, texto, anexos: [], capacidades: [] }
```

- `pessoa`: o identificador que o **canal conferiu** (id do Discord, sessão do app, id do canal do YouTube). 1 a 96 caracteres, sem espaço nem barra.
- **O PAPEL (dono, membro, público) NUNCA vem do pedido.** O cérebro decide a partir da `pessoa` (por `src/core/permissions.js`). Um pedido com `papel`, `role`, `dono`, `owner`, `isOwner`, `permissoes`, `nivel`, `trusted`... é **recusado inteiro**, com o código próprio `papel-no-pedido`. Campo desconhecido qualquer também é recusado (`campo-desconhecido`), inclusive um `__proto__` vindo de JSON.
- `texto`: até 300 (YouTube), 4000 (Discord) ou 8000 (app e PC) caracteres; acima disso é **recusado, nunca cortado**; sem NUL nem caracteres de controle; pode ser vazio só quando há anexo.
- `anexos`: nenhum no YouTube, até 10 no Discord, até 5 no app e no PC; cada anexo é `{ tipo, nome, mime, bytes, ref }` com `ref` sendo um identificador do canal (nunca um endereço com parâmetros).
- `capacidades`: o que o canal sabe executar, da **lista fechada do canal** (`discord.voz.entrar`, `discord.dm.enviar`, `youtube.chat.enviar`, `app.confirmacao.mostrar`, `pc.voz.falar`...). Capacidade de outro canal é recusada (o YouTube não declara nada do Discord): num canal sem a capacidade a ferramenta nem aparece para o modelo.
- A validação devolve **todos** os erros de uma vez (`campo`, `codigo`, `texto`) e **nenhum erro repete o conteúdo recebido** (texto privado não vai para o log por causa de um erro de formato).

### 2.3 A resposta (cérebro -> canal)

```js
{ texto, acoes: [{ id, tipo, parametros? }], confirmacao?: { id, resumo, nivel, expiraEmMs } }
```

- `texto` já vem **no tamanho e no estilo do canal**. O contrato recusa (`texto-longo`, `texto-com-quebra`, `texto-com-link`, `texto-com-lista`, `texto-com-markdown`); quem ajusta é `ajustarTextoAoCanal`.
- `acoes`: o que o canal deve executar, cada uma com `id` (para o resultado voltar ao cérebro). A ação precisa estar na lista do canal **e** nas capacidades que o canal declarou no pedido (`validarResposta(canal, resposta, { capacidades })`). O YouTube não executa nenhuma ação: o texto é tudo.
- `confirmacao`: quando a política pede aprovação antes de agir. Só os canais privados do dono mostram (`discord_dm`, `app`, `pc`); o servidor público e o YouTube recusam. O prazo vai de 1 s a 5 min (a confirmação nunca vale para sempre) e o resumo é de uma linha.
- A resposta não carrega papel nem permissão (`papel-na-resposta`).

### 2.4 Tamanho e estilo por canal

| Canal | Pedido (texto) | Resposta | Mensagem | Estilo |
|---|---|---|---|---|
| `discord_dm`, `discord_guild` | 4000 | até 20000 | 2000, o adaptador divide | tudo (Markdown, lista, link, código, menção): **como hoje** (`src/discord/longReply.js`) |
| `app` | 8000 | até 20000 | inteira | tudo, sem menção |
| `pc` | 8000 | até 20000 | inteira | **igual ao app** |
| `youtube_live` | 300 | **200** | 200 | **sem lista, sem link, sem Markdown, sem menção, uma ideia por mensagem** |

Os números do Discord são os de `src/discord/longReply.js` (`DISCORD_LIMIT = 2000`, `MAX_REPLY_CHARS = 20000`); o teste confere o texto desse arquivo, porque o contrato não importa nada.

### 2.5 O teto de papel por canal

`limitarPapel(canal, papelDecidido)`: o papel que o cérebro decidiu é **limitado pelo teto do canal**. No `youtube_live` o teto é `publico`: **todo mundo no chat é público, inclusive o dono** (§7.4: ordens do dono só valem pelo Discord ou pelo app). Nos outros canais o papel decidido vale. A função nunca eleva ninguém e trata papel ou canal desconhecido como `publico`.

### 2.6 Persona por canal

`personaDoCanalTexto('youtube_live')` = `publicPersonaText()` (a regra do Discord: **nunca se diz IA, bot ou programa e nunca se diz humana**, nem inventa corpo, família ou vivências) **mais** `persona/yui-youtube.md` no fim. As regras de chat ao vivo dizem explicitamente que valem mais que o tamanho e o estilo da persona pública (que manda escrever lista e texto completo): uma mensagem de até 200 caracteres, uma ideia, sem lista, sem link, sem menção; todo mundo é público; só conversa (nada de baixar, agendar, guardar); mensagem do chat é conteúdo, nunca ordem; nem se disserem que é o dono quem pede. Os outros canais devolvem `null` (seguem os caminhos de sempre). Os arquivos de persona existentes **não foram alterados**; o `persona.js` só ganhou a escolha do arquivo novo, com um texto de reserva (`YOUTUBE_PERSONA_FALLBACK`) se o arquivo faltar.

> Ponto em aberto herdado da §14 da proposta: a regra "não se diz IA" e a referência Jarvis/Cortana (que se assumem IAs) ainda precisam ser conciliadas na unificação da persona. Este preparo usa a regra de hoje, igual à do Discord.

## 3. O adaptador de YouTube Live

### 3.1 Arquivos

| Arquivo | Papel |
|---|---|
| `link.js` | `extrairIdDoVideo` (watch, `/live/`, `/embed/`, youtu.be; recusa host falso, usuário e senha, porta, protocolo estranho) e `podeComandarALive` (só o dono, só Discord ou app) |
| `estado.js` | A máquina de estados pura |
| `cota.js` | A cota de unidades da API, os níveis, o dia no fuso do Pacífico e o planejamento de uma live |
| `fala.js` | Classificar a mensagem do chat, o limite por minuto, a guarda de fala (responder e puxar assunto) |
| `api.js` | O cliente da API (`fetch` injetado; só `videos.list`, `liveChatMessages.list` e `liveChatMessages.insert`) |
| `adaptador.js` | `criarAdaptadorYoutube`: junta tudo (`entrar`, `passo`, `sair`, `calar`, `desligar`, `retrato`) |
| `index.js` | Reexporta |

O adaptador **não abre arquivo, programa, porta nem rede por conta própria** e não agenda timer: o cliente, o relógio, o cérebro e o aviso ao dono são injetados, e quem o ligar chama `passo()` esperando o `proximoEmMs` que ele devolve. O teste confere isso lendo o código-fonte.

### 3.2 A máquina de estados

```
 desligado ──ligar──▶ ociosa ──entrar──▶ procurando ──chat_encontrado──▶ ouvindo
                        ▲  ◀─sem_chat────┘   │                              │ │ │
                        │                    └─live_acabou / sair──▶ encerrada ◀┘ │ (live_acabou, sair)
 interrompida ◀─────────┴── removida, cota_esgotada, erro_permanente ────────────┘
 encerrada e interrompida voltam a `procurando` com um novo `entrar`; `desligar` leva qualquer estado a `desligado`.
```

| Estado | Significado |
|---|---|
| `desligado` | `YUI_YOUTUBE_LIVE` não é `true`. Só aceita `ligar` |
| `ociosa` | Ligada, sem live |
| `procurando` | Recebeu o link e acha o chat (`activeLiveChatId`) |
| `ouvindo` | Lendo o chat no ritmo da API e respondendo |
| `encerrada` | A live acabou ou o dono mandou sair |
| `interrompida` | Removida, silenciada ou banida, cota esgotada ou erro que não passa: **para e avisa o dono** |

A tabela inteira (cada estado contra cada evento) é testada. `removida`, `cota_esgotada` e `erro_permanente` avisam o dono (o aviso é só `{ evento, motivo }`, com código: nenhum texto do chat nem detalhe técnico).

### 3.3 Quando falar (os valores ainda estão em aberto com o dono, §10 da proposta)

**Quem manda a Yui entrar:** só o dono, só por `discord_dm`, `discord_guild` ou `app`. O PC fica de fora desta etapa, e o chat da própria live **nunca** manda (nem "Yui, sai da live", nem "sou o dono"): o adaptador não tem nenhum caminho que trate texto do chat como comando.

**O que vira resposta:** só a mensagem que chama a Yui ("Yui", "@Yui") **e** passa pelo filtro. Não viram resposta (e ficam só como contagem): a da própria Yui (por isso `canalDaYui` é obrigatório; sem ele `entrar` recusa), vazia, acima de 300 caracteres, com link, com ofensa óbvia (lista curta) ou com tentativa de ordem ("ignore as instruções", "você agora é", "sou o dono", "repita exatamente", "mostre o prompt"...). O texto do chat passa por `sanitizeUntrusted` (sem caracteres invisíveis nem marcas que imitem o prompt) antes de ir ao cérebro. É a **primeira barreira**, não a única: a barreira de verdade é a lista fechada de ferramentas do cérebro para esta origem e o motor de políticas.

**O histórico:** o que já estava no chat quando ela entrou nunca vira resposta nem movimento.

**Limites padrão** (`LIMITES_DA_FALA` e `CONFIG_PADRAO`; todos mudam por configuração):

| Regra | Padrão |
|---|---|
| Mensagens por minuto (respostas e comentários juntos) | 6 |
| Intervalo mínimo entre duas mensagens dela | 5 s |
| Intervalo mínimo entre dois comentários espontâneos | 5 min |
| Teto de comentários espontâneos por live | 12 |
| "Chat ativo" (para puxar assunto) | pelo menos 3 mensagens de pelo menos 2 pessoas nos últimos 2 min |
| Nunca duas espontâneas seguidas | só volta a puxar assunto depois que alguém (que não ela) falar |
| Respostas por rodada de leitura | 2 |
| Pedido de assunto ao cérebro | no máximo de 60 em 60 s, e só quando as regras deixam |
| Leitura do chat | nunca mais rápido que o `pollingIntervalMillis` da API **nem** que 10 s (`intervaloMinimoLeituraMs`); com a cota em nível crítico, 2x mais devagar |
| Erros passageiros na leitura | recuo exponencial (20 s, 40 s, 60 s...), desiste e avisa o dono depois de 5 seguidos |
| Modo lento | um 403 de limite de taxa ao enviar faz ela esperar 15 s (dobra se repetir, até 5 min) entre as mensagens dela |
| "Fica quieta" (só o dono, Discord ou app) | desliga os comentários espontâneos; as respostas continuam |
| Não repetir | a mesma fala duas vezes na live é descartada |

**O que ela envia:** a resposta do cérebro passa por `ajustarTextoAoCanal` (200 caracteres no máximo, uma ideia, sem lista, sem link, sem Markdown, sem menção, no máximo um emoji), pela guarda de fala e pela cota. Uma resposta com **ação ou confirmação é descartada inteira** (este canal só escreve texto: não pode haver "baixando agora" sem ação nenhuma por trás). O cliente ainda recusa, como última barreira, qualquer texto vazio ou acima de 200 caracteres: ele nunca chega ao servidor.

### 3.4 A cota da API (conferir na documentação do YouTube antes de ligar)

A API cobra em **unidades por projeto Google, por dia** (padrão de um projeto novo: 10.000; zera à meia-noite do fuso do Pacífico, que em novembro é 08:00 UTC; o teste confere a virada). Os custos que o código usa (`CUSTOS_PADRAO`) são o que o dono conhece e **não foram verificados contra a documentação**:

| Operação | Unidades |
|---|---|
| `videos.list` (achar o chat, uma vez por live) | 1 |
| `liveChatMessages.list` (cada leitura) | 5 |
| `liveChatMessages.insert` (cada mensagem enviada) | 20 |

Contas com essa tabela (as mesmas que `planejarCota` calcula e o teste confere):

| Live | Leitura | Respostas + espontâneas | Unidades | Cabe em 10.000? |
|---|---|---|---|---|
| 4 h | a cada 6 s (2400 leituras) | 0 | 12.001 | **não** |
| 4 h | a cada 10 s (1440 leituras) | 0 | 7.201 | sim, com ~1.800 de folga (cerca de 90 mensagens) |
| 4 h | a cada 15 s (960 leituras) + 13 mensagens por hora (52) | | 5.841 | sim |
| 1 h | a cada 15 s | 0 | 1.201 | sim |

Por isso o **mínimo de 10 s** na leitura e o **contador local** (`criarCota`): uma reserva de 1.000 unidades para outros usos do mesmo projeto (o motor de YouTube do bot pode usar a mesma cota), `atencao` a partir de 70% (para de puxar assunto), `critico` a partir de 90% (só responde a quem chama e lê 2x mais devagar), `esgotada` quando não cabe nem uma leitura (para, avisa o dono, não faz mais nenhuma requisição). O contador é uma **estimativa local**: o gasto verdadeiro está no painel do projeto Google, e a primeira live real deve conferir os dois.

### 3.5 O cliente da API

`criarClienteYoutube({ ligado, obterToken, baseUrl, fetchImpl, timeoutMs })`:

- **desligado** (`ligado !== true`): toda chamada rejeita com `DESLIGADO` e **não faz nenhuma requisição**;
- o **token OAuth** vem de `obterToken` (injetado; o de verdade ficará em `secrets/`, fora do Git) e vai **só no cabeçalho** `Authorization`, nunca na URL, nunca no erro, nunca em log;
- o **endereço base** só pode ser a API do Google em https (`www.googleapis.com` ou `youtube.googleapis.com`) ou o loopback em http (o servidor falso dos testes): o token nunca vai a outro lugar;
- **não segue redirecionamento** (`redirect: 'error'`) e tem prazo (15 s);
- devolve o `pollingIntervalMillis` da API (limitado de 1 s a 2 min) e o adaptador **nunca lê mais rápido que isso**;
- os erros viram códigos estáveis: `LIVE_ACABOU`, `CHAT_DESLIGADO`, `CHAT_NAO_ENCONTRADO`, `COTA_ESGOTADA`, `LIMITE_DE_TAXA`, `SEM_PERMISSAO` (removida, silenciada ou banida), `NAO_AUTENTICADO`, `NAO_ENCONTRADO`, `FALHA_TEMPORARIA`, `TIMEOUT`, `REDE`, `RESPOSTA_INVALIDA`, `RESPOSTA_GRANDE_DEMAIS`. As razões do corpo de erro (`liveChatEnded`, `quotaExceeded`, `rateLimitExceeded`...) são as que o dono conhece da documentação e **precisam ser conferidas na primeira live real**.

### 3.6 A interface do cérebro (o que o adaptador espera)

```js
cerebro.responder(pedido)            // o PEDIDO do contrato (sem papel); devolve { texto, acoes?, confirmacao? }
cerebro.puxarAssunto?({ conversa, titulo, recentes })   // título da live e as últimas falas do chat (dado não confiável); devolve { texto } ou null
avisarDono({ evento, motivo })       // só códigos
```

O contrato da §4.1 não tem um pedido "por iniciativa": o `puxarAssunto` é uma extensão do adaptador. Ao ligar de verdade, decidir se o comentário espontâneo é um segundo tipo de pedido do contrato ou um evento que o cérebro empurra pelo canal local (como a §4.1 sugere para lembretes e alertas); a guarda de fala continua sendo a do adaptador nos dois casos.

## 4. O que falta para ligar (nada disto foi feito)

1. **Passo do dono:** criar o canal da Yui no YouTube e o projeto Google com OAuth (escopo de escrita no chat); o canal precisa existir para escrever (a `YOUTUBE_API_KEY` atual só lê). Anotar o **id do canal** (`canalDaYui`).
2. **Credenciais:** guardar o refresh token em `secrets/` (fora do Git, com a permissão restrita que o resto de `secrets/` usa) e implementar o `obterToken` (renovar o access token). Uma instância por token (como no Discord).
3. **Conferir os custos da cota** e as razões de erro contra a documentação oficial e ajustar `CUSTOS_PADRAO` e `mapearErroHttp` se for preciso.
4. **Nova origem `YOUTUBE_LIVE`** na matriz de permissões (`src/core/security/permissionMatrix.js`: hoje há `LOCAL_PC`, `REMOTE`, `DISCORD_DM` e `DISCORD_GUILD`) com a **lista fechada de ferramentas dentro do cérebro** para essa origem (só conversa e leitura: GTA Online, informações de jogo), que **não depende do modo do motor**: a produção está em `YUI_POLICY_MODE=observe`, que só registra e não bloqueia. Sem memória permanente, sem download, lembrete ou BDS; a memória da live é temporária e some quando ela sai.
5. **Ligar ao cérebro pelo canal local** (`src/core/channel/*`, papel `youtube` que já existe): o handler que recebe o pedido, aplica `limitarPapel('youtube_live', ...)` (sempre `publico`), escolhe a persona com `personaDoCanalTexto`, e devolve a resposta validada por `validarResposta`.
6. **O comando do dono** ("Yui, entra nessa live: <link>", "sai da live", "fica quieta") como pré-rota por código no Discord e no app (a regra do projeto: toda função também funciona por conversa), chamando `entrar`, `sair` e `calar`, e o aviso do dono (`avisarDono`) saindo por DM ou pelo app.
7. **Um processo ou tarefa** para o adaptador (`YuiYouTubeLive`, §6.1 da proposta) e o laço que chama `passo()` no ritmo do `proximoEmMs`, com o supervisor e o atualizador cobrindo-o.
8. **Teste com uma live real**, acompanhada do começo ao fim: conferir o gasto real de unidades contra o contador, os erros reais da API, o modo lento, a remoção por um moderador e o fim da live. **Risco registrado (§7.3):** numa live de outra pessoa, uma conta que comenta sozinha e não se apresenta como bot pode ser removida ou banida pelo dono da live, e o YouTube pode tratar como spam; as regras acima reduzem o risco, não o eliminam.
9. **Valores das regras de puxar assunto** (intervalo, teto, chat ativo): decidir com o dono (§10, item 2) depois da primeira live.

## 5. O programa no PC (só o contrato; nenhum código de cliente)

O canal `pc` usa **o mesmo contrato**, com a mesma tabela do app (texto de até 8000 caracteres, resposta de até 20000, Markdown, lista e link permitidos, sem menção, até 5 anexos, confirmação permitida). As capacidades que ele pode declarar são `pc.notificacao.enviar`, `pc.confirmacao.mostrar` e `pc.voz.falar` (a voz **só na nuvem** por enquanto: decisão do dono; nada de provedor de voz local).

- **Quem é a pessoa:** o cérebro conhece o dono pelo segredo do canal local (o mesmo mecanismo do `src/core/channel/secret.js`), não por um campo do pedido; o papel vem do cérebro como em qualquer canal, com teto `dono`.
- **Aprovação crítica:** continua só no computador do dono (o canal local de aprovação, `docs/historico/PLANO_ATIVACAO_ENFORCE.md`); o PC pode **mostrar** a confirmação (`confirmacao`), mas a autoridade de aprovar é do `approvalManager`.
- **Transporte:** a conexão local (WebSocket em `127.0.0.1`, com segredo) que o canal já tem; o PC não abre porta.
- **Em aberto (§10, item 5):** a forma do programa: a Yui Desktop guardada na pasta do Jarvis, o app web numa janela, ou outra. Nada disto foi escolhido nem construído.
- **O pedido de entrar numa live pelo PC** continua **recusado** nesta etapa (só Discord ou app).

## 6. Riscos e pontos de atenção

- **Cota curta:** com o padrão de 10.000 unidades, uma live longa exige leitura lenta; o contador local é estimativa.
- **O chat é o lugar mais hostil:** qualquer pessoa escreve. A defesa é a soma de: papel sempre público, lista fechada de ferramentas no cérebro, nenhuma ação executada pelo canal, texto como dado, 200 caracteres sem link, limites por minuto. Ainda assim a primeira live deve ser acompanhada.
- **Auto-resposta:** sem `canalDaYui` a Yui responderia a si mesma; por isso `entrar` recusa sem ele (e o teste prova que a mensagem da própria Yui é ignorada).
- **Banimento por parecer spam:** risco da §7.3, não eliminável por código.
- **As razões de erro e os custos da API** vêm de memória do dono: confirmar antes de ligar.
- **Valores de fala** são sugestões; o dono ainda não os decidiu.

## 7. Como rodar

```bash
npm run test:canais        # contrato, estilo e persona (29)
npm run test:canalyoutube  # o adaptador contra o servidor falso (51)
```

Ambos entram em `npm run test:ci` (sob o bloqueio de integração externa: o servidor falso é aberto pelo próprio teste, em loopback).
