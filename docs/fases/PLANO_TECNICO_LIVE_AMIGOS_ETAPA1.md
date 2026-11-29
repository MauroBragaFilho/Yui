# Plano técnico: Yui na live de amigos, etapa 1 (vínculos)

Alice, 27/11/2026. **Plano, sem código.**
- A implementação só começa com a autorização expressa do Braga. As perguntas 15 (prazo da auditoria: 2 meses) e 16 (vínculos fora dos backups: aceito) foram respondidas em 28/11.
- O desenho está em `docs/fases/PROPOSTA_YUI_LIVE_AMIGOS.md` (Revisão 6).
- Os fatos do código que moldaram este plano estão na seção 13.

**Versões:**
- **2:** ajustes do parecer da Liz sobre a versão 1 (seção 14).
- **3:** ajustes do parecer sobre a versão 2 (seção 15).

## 1. Escopo

**Entra na etapa 1:**
- autorizar, listar e revogar vínculos (pessoa do Discord ↔ canal do YouTube), feitos pelo Braga;
- "apagar meus dados", feito pelo próprio amigo;
- a camada obrigatória de conferência e as ações novas no motor de políticas;
- o interruptor geral `YUI_LIVE_AMIGOS`, desligado por padrão, com as exceções de limpeza;
- a auditoria pseudonimizada desses eventos;
- a retenção de 2 meses para toda a auditoria (pergunta 15, respondida em 28/11).

**Não entra:**
- live e leitura de chat;
- perfil do amigo e consentimento (etapa 2);
- credenciais e cota.

Nenhuma chamada ao YouTube sai nesta etapa: nem para conferir o canal, nem para buscar o nome dele.

**Não muda:**
- `src/adaptadores/youtube/*`, `src/core/live/*` e a credencial do YouTube;
- a persona, o Google, a IA e `src/handlers/llmHandler.js`.

## 2. Arquivos e módulos

### 2.1 Novos

| Arquivo | O que faz | Modelo no código atual |
|---|---|---|
| `src/core/liveAmigos/store.js` | o arquivo dos vínculos e o diário (seção 3) | `src/cerebro/monitores/store.js`: só o cérebro abre, só ENOENT conta como vazio, novas tentativas, limpeza de temporários órfãos. Grava com `writeJsonAtomic` (`src/core/channel/idemPersistente.js`) |
| `src/core/liveAmigos/camada.js` | `conferirLiveAmigos(acao, contexto)`, função pura (seção 5) | — |
| `src/core/liveAmigos/frases.js` | reconhece as frases dos pedidos, função pura | `pedidoDeLive` (`src/adaptadores/youtube/pedido.js`) |
| `src/core/liveAmigos/servico.js` | fila única, os quatro fluxos, confirmações, encerramento com diário, retomada, limpezas de DM e auditoria | confirmações como em `src/handlers/memoryAdminHandler.js` (tokens em memória, presos a quem pediu) |
| `src/discord/liveAmigosDiscord.js` | monta as mensagens com botões (prefixo `liveamg_`), trata os cliques, edita e apaga as mensagens e informa o resultado ao cérebro | `src/discord/planosDiscord.js` |
| `tests/test-live-amigos.js` | a suíte da seção 11, no processo único | `tests/test-planos.js` |
| `tests/test-live-amigos-canal.js` | a suíte da seção 11, com o cérebro e o bot separados pelo canal local | `tests/test-memoria-admin.js` (servidor e cliente do canal de verdade) |

### 2.2 Alterados

| Arquivo | Mudança |
|---|---|
| `src/core/security/permissionMatrix.js` | quatro linhas novas com `proposed=true` (seção 5) |
| `tests/test-security-policy.js` | aceitar o prefixo `live_amigos` na lista de prefixos (L42); a contagem de 15 linhas sem `proposed` não muda |
| `src/events/messageCreate.js` | a "Porta A" (seção 4.0), antes do descarte de DM de terceiros (L359) e da checagem de banimento (L379) |
| `src/events/interactionCreate.js` | despacho dos botões `liveamg_`, como o `plano_` (L555) |
| `src/cerebro.js` e `src/index.js` | criar o serviço e retomar o diário na inicialização; no modo de dois processos, registrar os métodos do canal (seção 6) |
| `src/discord/canalCerebro.js` | o lado do bot dos métodos do canal (seção 6) |
| `src/core/memory/store.js` (`forgetAll`) e `src/core/context/contextStore.js` (`forgetUserContext`) | chamar `apagarVinculoDe(userId)`, como já chamam `apagarPlanosDe` (seção 4.4) |
| `src/core/audit.js` | rotação por idade, exclusão por prazo e âncoras (seção 10.1) |
| `src/core/painelConfig.js` | a chave `YUI_LIVE_AMIGOS` na classe que exige a chave da DM para ligar, porque ligá-la afrouxa a segurança |
| `.env_example` e `docs/content_pt/ENVIRONMENT.md` | as variáveis novas (o `test:docssync` exige) |
| `apps/yui-app/src/auditoriaLogic.ts` | os eventos novos em `EXATOS` (o `painel-fase1.test.mjs` exige), com o painel recompilado (`npm run painel:build`), porque o `painel-build.test` confere o selo |
| `package.json` e `scripts/run-ci.mjs` | `test:live-amigos` e `test:live-amigos-canal` no `package.json` e em `SUITES` |

**Fora do `discordGuard`, de propósito.** O prefixo `liveamg_` não entra no `CUSTOM_ID` de `src/core/security/discordGuard.js`.
- Se entrasse, o bot avaliaria o clique e gravaria a linha `policy.evaluate` com o ID cru.
- Quem avalia é o cérebro, no serviço (seção 8).
- Nenhum teste atual exige que todo botão esteja nessa lista.
- **A camada obrigatória continua obrigatória** e é executada pelo serviço, no cérebro, em toda operação (seção 5). Ficar fora do `discordGuard` tira só a avaliação no bot, nunca a conferência.

## 3. Dados guardados

### 3.1 Arquivo dos vínculos

**Arquivo:** `<DATABASE_DIR>/vinculos-live-amigos.json`. Quem abre e grava é só o cérebro (ou o processo único); o store recusa abrir no papel de bot.

```json
{
  "versao": 1,
  "vinculos": [
    {
      "codigo": "amigo-k7p2qx9mtd4hwr3n",
      "discordId": "123456789012345678",
      "canalId": "UCxxxxxxxxxxxxxxxxxxxxxx",
      "estado": "ativo",
      "criadoEm": "2026-11-28T00:00:00.000Z"
    }
  ]
}
```

**Campos:**
- **`codigo`:** `amigo-` mais **16 caracteres aleatórios** (`crypto.randomBytes`, alfabeto base32 sem letras parecidas, 80 bits).
  - A unicidade é probabilística, e o gerador ainda confere contra os vínculos ativos.
  - Não há lista de códigos usados, para não guardar mais nada.
- **`discordId`:** só dígitos, de 17 a 20.
- **`canalId`:** `UC` mais 22 caracteres (`[A-Za-z0-9_-]`).
  - Também se aceita o link `youtube.com/channel/UC...`, e o ID sai dele.
  - `@handle` e link de vídeo são recusados nesta etapa.
- **`estado`:** `ativo`, ou `encerrando` durante um encerramento (seção 7).

**Não é guardado:**
- nome da pessoa e nome do canal (são mostrados na hora);
- versão da política (só na etapa 2).

**Unicidade:** um vínculo `ativo` ou `encerrando` por `discordId` e um por `canalId`; nesta etapa, sem exceção (`ja-vinculado`).

### 3.2 Diário

**Arquivo:** `<DATABASE_DIR>/live-amigos-diario.json`. Também é só do cérebro, e também fica fora dos backups. Ele guarda o que precisa sobreviver a uma queda:
- **encerramentos em andamento**, com:
  - a operação, o código do vínculo, o tipo, a correlação e o passo em que parou;
  - os avisos pendentes, com o `discordId` do amigo quando houver;
- **limpezas de DM pendentes**:
  - o ID da mensagem, o ID do canal da DM com o Braga, a ação (editar ou apagar), o horário e o número de tentativas;
  - não há conteúdo de mensagem.

**Identificadores do diário:** o `discordId`, o ID da mensagem e o ID do canal são **identificadores operacionais**. Não são conteúdo de conversa, mas também não são anônimos: ligam a contas e a mensagens do Discord. Por isso eles:
- ficam só no diário, com acesso restrito ao cérebro;
- nunca vão para log nem para a auditoria;
- saem do diário quando o passo deles termina:
  - o `discordId`, quando o aviso sai;
  - os IDs de mensagem e de canal, quando a limpeza dá certo ou depois da terceira tentativa sem sucesso.

### 3.3 Fila única e gravação

**Fila:**
- todas as operações do serviço passam por uma fila só (uma corrente de promessas), então ler, alterar e gravar acontecem um de cada vez;
- só um processo é dono dos arquivos, como nos outros stores JSON da Yui.

**Gravação:**
- com `writeJsonAtomic`: temporário `<arquivo>.<pid>.tmp`, fsync e rename;
- na inicialização, temporários órfãos desses arquivos são apagados.

**Arquivo ilegível:**
- nenhum vínculo vale (falha fechada) e o Braga é avisado;
- **não se guarda cópia `.corrompido`**, porque ela teria IDs;
- o arquivo ilegível só é apagado quando o Braga confirmar o recomeço.

## 4. Fluxos (Discord)

### 4.0 Porta A (entrada das frases)

**Onde:** em `messageCreate.execute`, numa DM com texto digitado (sem anexo, voz, resposta ou encaminhamento), **antes** do descarte de DM de terceiros (L359) e da checagem de banimento (L379). Funciona igual com `YUI_DM_EVERYONE` ligado ou desligado.

**O que ela pega:**
- do dono: as frases de autorizar, listar e revogar;
- de qualquer pessoa: só "apagar meus dados da live" (e variações fixas).

A frase reconhecida vai ao serviço e **retorna**: não chega à IA, ao `historico.txt` nem ao webhook de conteúdo.

**O resto da DM de terceiros continua como está.**

**Limite:** 3 pedidos por pessoa a cada 15 minutos, contados no cérebro. O limite não vale para o dono.

### 4.1 Autorizar (só o Braga, na DM dele)

1. O Braga escreve, por exemplo: "autoriza amigo da live 123456789012345678 canal UCxxxx...". Também vale uma menção no lugar do ID e o link `/channel/UC...` no lugar do ID do canal.
2. A Yui confere o formato e a unicidade e mostra a confirmação:
   - a pessoa: o nome atual no Discord, buscado na hora e não guardado, e o ID;
   - o canal: o ID e o link `https://www.youtube.com/channel/<ID>`;
   - o aviso: "Isto é uma autorização sua. Não prova que o canal é dessa pessoa."
3. Botões "Confirmar" e "Cancelar". O token:
   - fica em memória no serviço;
   - fica preso a quem pediu e a um hash do pedido exato;
   - serve uma vez só;
   - vence em 5 minutos.
4. Ao confirmar:
   - confere tudo de novo;
   - grava e registra;
   - edita a mensagem de confirmação para mostrar só o resultado e o código.

   Confirmação vencida ou cancelada também é editada sem os IDs. Cada edição pendente entra no diário até ser feita.

O amigo não é avisado nesta etapa: o vínculo fica inerte até a etapa 2.

### 4.2 Listar (só o Braga, na DM dele)

"lista os amigos da live" mostra, para cada vínculo:
- o código;
- o nome atual no Discord e o ID;
- o ID do canal, com o link;
- a data;
- o estado.

A Yui apaga essa mensagem 10 minutos depois. A exclusão pendente fica no diário, para sobreviver a uma reinicialização.

### 4.3 Revogar (só o Braga, na DM dele)

1. "revoga o amigo amigo-k7p2..." (ou com a menção da pessoa) mostra a confirmação.
2. Ao confirmar, a Yui segue a seção 7.

O amigo recebe uma DM curta: "Seu acesso à Yui na live foi encerrado pelo Braga, e os seus dados foram apagados."

### 4.4 Apagar meus dados (o amigo)

1. "apagar meus dados da live" pela Porta A mostra uma confirmação curta.
2. Ao confirmar, a Yui segue a seção 7.
3. Depois:
   - responde "Pronto: seu vínculo e seus dados foram apagados.";
   - avisa o Braga só com o código.

Sem vínculo, a pessoa recebe a mesma frase neutra, e a auditoria registra `sem-vinculo`.

**Também pelos "esquecer":** `forgetAll` e `forgetUserContext` passam a chamar `apagarVinculoDe(userId)`, pela mesma rotina.

### 4.5 Avisos e limpezas de DM

**Avisos.** O cérebro pede ao bot as DMs pelo método `liveamigos.avisar` (seção 6). Ele aceita só dois destinatários:
- o dono;
- o `discordId` de um encerramento registrado no diário.

Ele não serve para mandar DM a uma pessoa qualquer.

**Limpezas.** O cérebro pede ao bot pelo método `liveamigos.limparDm`, para editar uma confirmação ou apagar uma listagem.
- O bot informa só o resultado (`feito` ou `falhou`, com um motivo codificado).
- O cérebro registra `live_amigos.limpeza_dm`.
- Se falhou:
  - o cérebro avisa o Braga: "não consegui apagar ou editar uma mensagem minha; apague você, se quiser";
  - o pedido sai do diário depois de 3 tentativas;
  - nenhum log nem a auditoria leva o conteúdo da mensagem.

### 4.6 O que fica no Discord e a Yui não controla

- **A mensagem do Braga para autorizar** contém os IDs e fica no histórico da DM dele no Discord. Um bot não apaga mensagens de outra pessoa numa DM.
  - A Porta A impede que ela vá para a IA, para o `historico.txt` e para o webhook.
  - Ela continua existindo no Discord. Se o Braga quiser, ele mesmo apaga.
- **As mensagens da própria Yui** são editadas ou apagadas como acima. Mesmo assim, o Discord pode guardar o que quiser pela política dele.
- **A promessa da Yui vale para o que ela guarda:** os arquivos, a auditoria e os logs dela.

## 5. Permissões e camada obrigatória

**Linhas novas da matriz.** As colunas são OWNER_LOCAL, OWNER_REMOTE, OWNER_DM, ADMIN_GUILD e MEMBER; os códigos são A automático, S pede confirmação, C crítico e D nega.

| Ação | Muda estado? | Códigos | Quem pode (camada obrigatória) | Vínculo exigido | Interruptor desligado |
|---|---|---|---|---|---|
| `live_amigos.listar` | não | `AAADD` | o Braga | não | permitida |
| `live_amigos.autorizar` | sim | `SSSDD` | o Braga | a pessoa e o canal sem vínculo | negada (`desligado`) |
| `live_amigos.revogar` | sim | `SSSDD` | o Braga | o vínculo existe | permitida |
| `live_amigos.apagar_meus_dados` | sim | `SSSSS` | qualquer pessoa, só sobre o próprio vínculo | o dela (sem vínculo: frase neutra) | permitida |

**Camada obrigatória:** `conferirLiveAmigos(acao, { papel, ehDono, userId, alvo, vinculos, interruptor })` devolve `{ ok, motivo }`.
- Os motivos são fixos: `nao-e-o-dono`, `sem-vinculo`, `vinculo-de-outro`, `ja-vinculado`, `desligado`, `formato-invalido`, `acao-desconhecida`, `limite`.
- O interruptor é conferido conforme a linha da tabela.

**Ordem de cada operação, sempre no cérebro, pelo serviço:**
1. O bot recebe a frase ou o clique e encaminha ao cérebro.
2. O cérebro confere a origem: o método só atende uma conexão autenticada como bot (seção 6).
3. O cérebro confere a identidade: o `userId` encaminhado precisa ser o mesmo a que a confirmação está presa (nos botões) e o do dono, quando a ação exige.
4. O serviço roda a camada obrigatória.
5. O serviço roda a matriz de políticas pelo motor.
6. Vale a decisão mais restritiva, e a operação só continua se todas permitirem.

A camada obrigatória funciona igual com o motor em `observe`, `enforce` ou desligado.

**Ligação com o motor (`src/core/security/policyEngine.js`), sempre no cérebro:**
1. `engine.gate({ action, ctx, origin, legacy, target })`.
   - `legacy` é a decisão da camada.
   - `ctx` leva só o papel e a origem, sem `userId`.
   - `target` é o código do vínculo.
2. **Observe:** o `gate` devolve a decisão da camada.
3. **Enforce:** vale a mais estrita.
4. **Depois:** o serviço confere `camada.ok` de novo.

Nenhum modo transforma uma negação da camada em autorização.

## 6. Cérebro e bot

**No modo de dois processos:**
- **O bot só faz entrada e saída:**
  - reconhece a frase na Porta A;
  - recebe o clique;
  - manda DMs;
  - edita e apaga as mensagens da Yui.
- **O cérebro faz o resto:**
  - a camada e o motor;
  - os arquivos e a auditoria;
  - a retomada.

**Métodos do canal local** (WebSocket em 127.0.0.1, como o `youtube.comando`):

| Método | Quem chama → quem atende | O que leva |
|---|---|---|
| `liveamigos.comando` | bot → cérebro (`roles: ['bot']`) | `userId`, texto da frase e `idem` |
| `liveamigos.botao` | bot → cérebro | `userId`, `customId` e `idem` |
| `liveamigos.avisar` | cérebro → bot | destinatário (dono ou do diário), texto fixo e chave de idempotência |
| `liveamigos.limparDm` | cérebro → bot | ID da mensagem, ID do canal e ação |

O texto da frase passa pelo canal só em memória; o canal registra apenas o método e o tamanho.

**Origem autenticada:**
- O canal local já autentica cada conexão pelo arquivo de segredo e pelo papel declarado no aperto de mão.
- `liveamigos.comando` e `liveamigos.botao` são registrados com `roles: ['bot']`. Uma conexão de outro papel é recusada antes de chegar ao serviço.
- O `userId` e o `customId` que chegam no pedido só são aceitos dessa conexão.
- No caso de um botão, o `userId` ainda precisa bater com aquele a que o token de confirmação está preso. Assim um `userId` trocado não confirma nada.

**Idempotência:** o mesmo `idem` devolve a mesma resposta sem repetir a operação, como nos métodos que já existem.

**Queda do canal no meio de uma operação:**
- a operação no cérebro termina ou para num passo do diário;
- o bot responde com uma frase fixa ("não consegui agora, tente de novo");
- a repetição com o mesmo `idem` não duplica nada.

**No processo único,** as mesmas funções são chamadas diretamente.

## 7. Encerramento recuperável (revogar, apagar meus dados, esquecer)

A mesma rotina serve para "revogar", "apagar meus dados" e os "esquecer". Cada passo grava no diário antes de seguir:

1. **Bloquear:** o código entra numa lista em memória, consultada pela camada.
2. **Abrir o encerramento no diário:**
   - operação, código, tipo e correlação;
   - os avisos a mandar (o dono, e o `discordId` do amigo quando houver);
   - `passo: iniciado`.
3. **Marcar** o vínculo `encerrando`.
4. **Cancelar** as confirmações abertas daquele vínculo ou daquela pessoa.
5. **Apagar** o vínculo do arquivo dos vínculos. Diário: `passo: apagado`.
6. **Registrar** `live_amigos.encerramento` na auditoria, com a correlação. Diário: `passo: auditado`.
7. **Avisar** cada destinatário, com chave de idempotência (correlação + destinatário). Cada aviso feito sai do diário, e o `discordId` some com ele.
8. **Fechar:** com tudo feito, a entrada sai do diário.

**Retomada na inicialização** (e a cada 10 minutos, enquanto houver entrada no diário). Cada entrada continua do passo em que parou:
- **`iniciado`:** se o vínculo ainda existir, ele é apagado; depois a entrada segue para os próximos passos.
- **`apagado`:** a auditoria é registrada com `retomada: true`. Antes, o serviço procura a correlação no fim da auditoria (`tailAudit`), para não registrar duas vezes.
- **`auditado`:** os avisos que faltam são enviados.

O resultado da operação nunca depende de restaurar dados pessoais. O único dado guardado até o fim é o `discordId` do aviso pendente.

**Garantia dos avisos: pelo menos uma vez.**
- A operação é recuperável pelo diário.
- Um aviso pode sair de novo se o processo cair depois de mandar a DM e antes de anotar no diário.
- A chave de idempotência reduz as duplicações, mas não garante entrega exatamente uma vez. Ela não sobrevive a uma reinicialização do bot.
- Um aviso repetido não muda o estado de nada: avisar é o último passo e não dispara nenhuma operação.

**Falha repetida num passo:**
- a entrada continua no diário;
- o Braga é avisado uma vez, só com o código;
- a tentativa se repete na próxima rodada.

**Pedidos repetidos e simultâneos:**
- a fila única faz a segunda revogação encontrar o vínculo já apagado (`sem-vinculo`);
- o botão clicado duas vezes vale uma vez.

## 8. Auditoria

**Quem grava cada evento** (um escritor só):

| Evento | Quem grava |
|---|---|
| `live_amigos.*` | o cérebro (ou o processo único), pelo serviço |
| `policy.evaluate` das ações `live_amigos.*` | o cérebro, pelo `gate` chamado no serviço (o bot não avalia esses botões; ver 2.2) |
| `live_amigos.limpeza_dm` | o cérebro, com o resultado que o bot informa |
| Falha de comunicação no canal | ninguém na auditoria. O bot só registra no log o método e um código; a operação é auditada quando chega ao cérebro |

O bot não grava nenhum evento `live_amigos.*`. Um teste confere o arquivo de auditoria do bot.

**Gravação:**
- pela `audit()` de `src/core/audit.js`, com chamadas literais `audit('live_amigos.…', …)`;
- o `ctx` é montado pelo serviço só com papel e origem, então a linha sai com `userId: null`.

**Eventos:**
- `live_amigos.autorizar`;
- `live_amigos.listar`;
- `live_amigos.revogar`;
- `live_amigos.apagar_meus_dados`;
- `live_amigos.encerramento`;
- `live_amigos.limpeza_dm`;
- `live_amigos.negado`.

**Campos:**
- `codigoDaOperacao`;
- `vinculo` (o código);
- `ator`: `dono`, `amigo` ou `outro`;
- `resultado`: `permitido`, `negado`, `concluido` ou `falhou`;
- `motivo`, codificado;
- `correlacao`;
- `retomada`, quando for o caso;
- no `encerramento`, também:
  - o `tipo` (`revogacao`, `exclusao_pelo_amigo`, `esquecer`, `desligamento_geral`);
  - os resultados da interrupção, do cancelamento das pendências e da exclusão dos dados.

**Proibidos:** IDs, nomes, links, texto digitado e conteúdo de mensagem.
- Nenhum campo com nome de texto livre (`texto`, `titulo`).

**Natureza dos registros:**
- são **pseudonimizados, não anônimos**: o código liga a uma pessoa enquanto o vínculo existe, pelo arquivo dos vínculos;
- depois da exclusão, essa ligação deixa de existir na Yui;
- mesmo assim, eles seguem o prazo de retenção da seção 10.1.

## 9. Conteúdo em logs

- **Rotina:** os logs usam só o código e o motivo.
- **Porta A:** retorna antes do `historico.txt` (`savePromptToHistoryOnDisk`) e do webhook de conteúdo.
- **Erros:**
  - a mensagem passa por um filtro que tira sequências de 17 a 20 dígitos e IDs `UC...`, porque o `scrubLogText` só tira segredos;
  - nenhum log leva o texto da mensagem;
  - uma falha ao editar ou apagar uma mensagem registra só o código do motivo.
- **Erros não tratados:** os tratadores globais mandam ao dono algumas linhas da pilha. O filtro de IDs também vale para eles nas mensagens do serviço.

## 10. Retenção e cópias

### 10.1 Auditoria (2 meses, decidido pelo Braga em 28/11)

**Hoje:**
- a auditoria fica em `logs/core-audit.jsonl` (e, no modo de dois processos, a do bot em `core-audit-bot.jsonl`);
- ela gira só por tamanho: 10 MB, 5 arquivos;
- cada arquivo girado começa uma cadeia de hash própria.

**Regra (prazo de 2 meses)**, que vale para toda a auditoria, nos dois arquivos:
- **Rotação por idade:** o arquivo atual também gira quando a primeira linha dele tiver mais de 30 dias.
- **Prazo pela linha mais antiga:** um arquivo girado é apagado quando a **primeira** linha dele (a mais antiga) passar do prazo.
  - Assim nenhuma linha passa do prazo, nem as do começo do arquivo.
  - As linhas mais novas daquele arquivo saem um pouco antes do prazo (até 30 dias), o que está dentro da regra, porque o prazo é um máximo.
  - O limite por quantidade fica em 4 arquivos girados (`YUI_AUDIT_MAX_ROTATE` = 4), o que cabe nos 2 meses. Uma rotação por tamanho pode apagar antes, nunca depois.
- **Sem depender de gravação:** a conferência por idade (girar o atual e apagar os vencidos) roda na inicialização e a cada 6 horas, mesmo sem nenhum evento novo.
- **Âncora:** antes de apagar, a Yui grava em `logs/core-audit-ancoras.jsonl`:
  - o nome do arquivo;
  - a primeira e a última `seq`;
  - o último `hash`;
  - as datas.

  Não há dado pessoal na âncora. Ela registra evidências da cadeia apagada (até onde ela ia e com que hash terminava). Não substitui uma cópia independente e protegida contra alteração, nem prova sozinha tudo o que existiu.
- **Verificação:** depois de cada exclusão, o `verifyAudit` roda nos arquivos que restam, porque cada um tem a própria cadeia, e o resultado vai para a âncora.
- **Segura contra falhas** (condição da aprovação da Liz):
  - a âncora é gravada e confirmada (fsync e releitura da linha) **antes** de apagar o arquivo;
  - se a gravação da âncora falhar, o arquivo não é apagado, e a rotina tenta de novo na rodada seguinte;
  - se a exclusão falhar depois da âncora, a próxima rodada reconhece a âncora já gravada e não grava outra igual.
- **Uma execução por vez:**
  - dentro de cada processo, a rotina tem uma trava (uma segunda chamada enquanto a primeira roda é ignorada);
  - cada processo cuida só do próprio arquivo de auditoria (o cérebro do dele e o bot do dele). Assim duas rotinas nunca mexem no mesmo arquivo.

O prazo pode mudar depois; o mecanismo é o mesmo.

### 10.2 Vínculos, diário e backups

**Fora de todo backup, de propósito:** o arquivo dos vínculos e o diário.
- O backup de memória e o externo copiam só listas fixas.
- O atualizador exclui `database`.
- O backup externo guarda o histórico no git para sempre.

**Teste:**
- os nomes dos dois arquivos não estão em `MEMORY_DATABASES`, `EXTRA_DATABASES` nem `DATA_FILES`;
- um backup criado no teste não os contém.

**Consequência:** se o disco morrer, os vínculos se perdem e o Braga autoriza de novo. **O Braga precisa aceitar isso formalmente (pergunta 16).**

**Temporários:**
- o temporário some no rename;
- os órfãos são apagados na inicialização;
- não há cópia `.corrompido`.

**Fora do alcance da Yui:**
- o histórico do Discord (4.6);
- cópias do próprio Windows, como pontos de restauração;
- blocos antigos no disco.

## 11. Testes automatizados

**Duas suítes:**
- `test:live-amigos`: processo único;
- `test:live-amigos-canal`: cérebro e bot separados, com o servidor e o cliente do canal local de verdade, como em `tests/test-memoria-admin.js`.

**Isolamento:**
- as duas usam `useIsolatedDatabaseDir` e arquivos de auditoria temporários (um para o cérebro e um para o bot);
- as interações de botão são montadas à mão;
- a rede externa fica bloqueada.

Nenhum teste toca o Discord nem o YouTube de verdade.

### 11.1 Processo único

| # | Teste | Resultado obrigatório |
|---|---|---|
| 1 | O Braga autoriza um amigo | vínculo criado, código de 16 caracteres, auditoria `concluido`, edição pendente e depois feita sem IDs |
| 2 | Outra pessoa tenta autorizar | negado (`nao-e-o-dono`), nada gravado |
| 3 | O Braga lista com o interruptor ligado | permitido |
| 4 | O Braga lista com o interruptor desligado | permitido |
| 5 | O Braga autoriza com o interruptor desligado | negado (`desligado`) |
| 6 | O Braga revoga com o interruptor desligado | permitido, vínculo apagado |
| 7 | O amigo apaga os dados com o interruptor desligado | permitido, vínculo apagado, Braga avisado só com o código |
| 8 | O amigo tenta listar, revogar ou agir sobre o vínculo de outro | negado |
| 9 | O amigo tenta mudar o canal vinculado | negado: não há ação para isso |
| 10 | Pessoa sem vínculo pede "apagar meus dados" | frase neutra, nada apagado, `sem-vinculo` |
| 11 | O motor em `observe` com uma ação que a camada nega | continua negada |
| 12 | O motor em `enforce` com a camada permitindo e a matriz negando | negada |
| 13 | Duas revogações simultâneas | uma conclui, a outra dá `sem-vinculo`; arquivo consistente |
| 14 | Revogação com uma confirmação aberta para a mesma pessoa | a confirmação deixa de valer |
| 15 | Botão clicado duas vezes | uma operação só |
| 16 | Confirmação vencida, de outra pessoa ou com IDs trocados | recusada |
| 17 | IDs inválidos, `@handle` e link de vídeo | `formato-invalido` |
| 18 | Pessoa ou canal já vinculados | `ja-vinculado` |
| 19 | Falha ao gravar no passo 2 ou 3 do encerramento | nada apagado, falha registrada e informada |
| 20 | Queda simulada depois do passo 3 (`encerrando`) | a retomada apaga, audita e avisa |
| 21 | Queda simulada depois do passo 5 (apagado, sem auditoria) | a retomada audita uma vez, com `retomada: true`, e avisa |
| 22 | Queda simulada depois do passo 6 (auditado, sem aviso) | a retomada avisa; a auditoria não é duplicada |
| 23 | Queda simulada entre dois avisos | o aviso que faltava sai; o feito não se repete enquanto valer a chave de idempotência |
| 24 | Queda simulada depois do último aviso e antes de fechar | a entrada é fechada sem repetir nada |
| 25 | Retomada de uma entrada com falha repetida | a entrada continua no diário, e o Braga é avisado uma vez |
| 26 | Arquivo ilegível | nenhum vínculo vale, Braga avisado, nenhuma cópia `.corrompido` |
| 27 | "Esquecer tudo" de quem tem vínculo | vínculo apagado pela mesma rotina |
| 28 | DM de terceiro com `YUI_DM_EVERYONE=false` pedindo "apagar meus dados" | atendida pela Porta A |
| 29 | Frase da Porta A | não chega à IA, ao `historico.txt` nem ao webhook |
| 30 | Limite da Porta A | o quarto pedido em 15 min é recusado; o dono não tem limite |
| 31 | Listagem apagada depois de 10 min, inclusive depois de uma reinicialização no meio | apagada; diário limpo |
| 32 | Falha ao editar ou apagar a mensagem | `limpeza_dm` `falhou`, Braga avisado, sem IDs nem conteúdo em log ou auditoria |
| 33 | Gravação interrompida entre o temporário e o rename | o arquivo anterior continua legível; o órfão some |
| 34 | Backup de memória criado no teste | não contém os vínculos nem o diário |

### 11.2 Cérebro e bot separados

| # | Teste | Resultado obrigatório |
|---|---|---|
| 35 | Autorização pelo canal local, do texto na Porta A ao clique de confirmação | vínculo criado no cérebro; o bot não abre os arquivos |
| 36 | Revogação e "apagar meus dados" pelo canal | a rotina da seção 7 roda no cérebro; os avisos saem pelo `liveamigos.avisar` |
| 37 | O canal cai no meio de uma operação | o bot responde com a frase fixa; a operação termina ou fica no diário; nada duplica |
| 38 | Repetição com o mesmo `idem` | mesma resposta, operação uma vez só |
| 39 | O store aberto no papel de bot | recusado |
| 40 | `liveamigos.avisar` para alguém que não é o dono nem está no diário | recusado |
| 41 | Arquivo de auditoria do bot depois da suíte | nenhum `live_amigos.*` nem `policy.evaluate` dessas ações |

### 11.3 As duas suítes

| # | Teste | Resultado obrigatório |
|---|---|---|
| 42 | Auditorias (as duas), âncoras, logs e diário depois da suíte | nenhum ID de teste, nome, link ou conteúdo (o diário não guarda nenhum `discordId` depois de fechado) |
| 43 | Rede | zero chamadas ao YouTube |

### 11.4 Retenção (2 meses)

| # | Teste | Resultado obrigatório |
|---|---|---|
| 44 | Arquivo atual com a primeira linha de mais de 30 dias | gira na conferência seguinte |
| 45 | Arquivo girado com a primeira linha além do prazo, mesmo com a última dentro dele | apagado, com âncora gravada |
| 46 | `verifyAudit` nos arquivos que restam depois de uma exclusão | `ok` |
| 47 | Âncoras | sem dado pessoal |
| 48 | Retenção sem nenhuma gravação nova (na inicialização e na rodada de 6 horas) | gira e apaga do mesmo jeito |
| 54 | Falha ao gravar a âncora | o arquivo não é apagado; a rodada seguinte tenta de novo |
| 55 | Duas chamadas da rotina ao mesmo tempo | só uma roda; nenhuma âncora duplicada, nenhum arquivo apagado duas vezes |
| 56 | Falha ao apagar depois da âncora gravada | a rodada seguinte apaga sem gravar outra âncora |

### 11.5 Acrescentados na versão 3

| # | Teste | Resultado obrigatório |
|---|---|---|
| 49 | O bot reinicia entre mandar a DM de aviso e o diário anotar | a DM pode sair duas vezes, o que é aceito; nenhuma segunda operação, arquivos e auditoria consistentes |
| 50 | `liveamigos.botao` (e `liveamigos.comando`) chamado por uma conexão que não é do papel bot | recusado antes do serviço |
| 51 | Clique encaminhado com um `userId` diferente daquele a que o token está preso | recusado, nada muda |
| 52 | Limpeza de DM que falha três vezes | o pedido sai do diário com os IDs dele; `limpeza_dm` `falhou`; Braga avisado |
| 53 | Motor desligado (`off`) com uma ação que a camada nega | continua negada |

**Testes que já existem e precisam continuar verdes:**
- `test:security-policy`, com o prefixo novo;
- `test:discord-guard`, sem mudança, porque `liveamg_` fica fora do `CUSTOM_ID`;
- o `painel-fase1.test.mjs` do app;
- `painel-build`;
- `test:docssync`;
- a CI completa nos dois modos.

## 12. Critérios de aprovação e provas

**Antes de pedir a publicação, a Liz recebe:**
- a saída da CI completa nos dois modos, do app e das duas suítes novas;
- um trecho da auditoria do cérebro (só códigos) e o arquivo de auditoria do bot sem eventos `live_amigos.*`;
- a busca do teste 42 (zero ocorrências);
- a lista de arquivos tocados, com a confirmação de que live, chat, perfil, credenciais, cota, persona e `llmHandler.js` não foram tocados.

**Publicação:**
- só com o OK do Braga;
- com `YUI_LIVE_AMIGOS` desligado. Ligar é um passo à parte, com o "pode ligar" dele.

## 13. Fatos do código que moldaram o plano

Levantados em 27/11, só com leitura. Os números de linha são de hoje.

**Motor de políticas**
- `createPolicyEngine` e `gate` em `src/core/security/policyEngine.js`; a matriz em `src/core/security/permissionMatrix.js` (códigos A/S/C/D).
- Ação desconhecida é negada.
- **Observe:** o `gate` devolve a decisão `legacy`.
- **Enforce:** vale a mais estrita.
- O `discordGuard` avalia no bot os botões listados no `CUSTOM_ID`; nenhum teste exige que todos estejam lá.

**Comandos de live do dono por DM** (Porta Y, `llmHandler.js` L2762)
- Não passam pelo motor nem gravam auditoria.

**Auditoria**
- `audit()` (`src/core/audit.js` L103) grava `ctx.userId` (fica `null` sem ele).
- Gira só por tamanho (L153), e cada arquivo girado começa uma cadeia própria; o `verifyAudit` (L186) confere arquivo por arquivo.
- O filtro de detalhes só tira chaves de segredo.
- O dicionário do painel é exigido por teste.

**Backups**
- O backup de memória e o externo (`scripts/backup-offsite.mjs`) copiam listas fixas (`MEMORY_DATABASES`, `EXTRA_DATABASES`, `DATA_FILES`).
- O externo faz commit e push no git.
- O atualizador exclui `database`, `logs` e `secrets`.

**DM de terceiros**
- Por padrão (`YUI_DM_EVERYONE` ligado), vai ao chat normal com o papel MEMBER.
- Desligado, é descartada em `messageCreate` (L359).
- Uma frase de live de quem não é o dono hoje chega à IA. Fica anotado para a etapa 3.

**Processos**
- Com o cérebro separado, o bot fala com ele por WebSocket local (`src/core/channel`), com métodos registrados por `channel.handle`.
- Os testes de dois processos já existem nesse molde (`tests/test-memoria-admin.js`).

**Stores JSON**
- Os modelos são `src/core/planos/store.js` e `src/cerebro/monitores/store.js`.
- `apagarPlanosDe` já é chamado pelos "esquecer".

**Riscos de conteúdo em log**
- `historico.txt` (`llmHandler.js` L1052), ligado por padrão e sem rotação.
- O webhook de conteúdo.
- O `scrubLogText`, que não tira conteúdo.

## 14. O que mudou da versão 1 para a 2 (parecer da Liz)

| Pedido da Liz | Onde está |
|---|---|
| Encerramento recuperável entre exclusão, auditoria e avisos | 3.2 (diário) e 7; testes 20 a 25 |
| Testes do caminho bot ↔ cérebro | 6 e 11.2 |
| Um escritor para cada evento; o ID não reaparece por outro componente | 8 (tabela), 2.2 (fora do `discordGuard`); testes 41 e 42 |
| Código de 12 caracteres ou mais | 3.1 (16 caracteres, 80 bits) |
| Prazo para o arquivo atual e para os girados, com a cadeia verificável | 10.1; testes 44 a 47 |
| O Braga aceitar formalmente a perda dos vínculos no disco | 10.2 e pergunta 16 da proposta |
| Mensagem original na DM do Discord | 4.6 |
| Falha ao editar ou apagar sem expor IDs | 4.5 e 9; teste 32 |
| "Pseudonimizados, não anônimos" | 8 |

## 15. O que mudou da versão 2 para a 3 (parecer da Liz)

| Pedido da Liz | Onde está |
|---|---|
| Fora do `discordGuard` só com a camada obrigatória executada no cérebro | 2.2 e 5 (ordem de cada operação) |
| `userId` e `customId` aceitos só da conexão autenticada como bot | 6 (origem autenticada); testes 50 e 51 |
| Semântica do "pelo menos uma vez" | 7; teste 49 |
| Prazo pela linha mais antiga; conferência sem depender de gravação; o que a âncora prova e não prova | 10.1; testes 45 e 48 |
| Identificadores operacionais do diário | 3.2; teste 52 |
| A camada vale também com o motor desligado | 5; teste 53 |

## 16. Parecer final da Liz (27/11)

**Aprovado tecnicamente, com condições.** A versão 3 serve de especificação de implementação da etapa 1, e não há objeções de arquitetura pendentes. As condições:
1. O Braga responder às perguntas 15 (prazo da auditoria; a Liz recomenda 12 meses) e 16 (aceitar perder os vínculos se o disco falhar). A equipe técnica não presume essas decisões. **Respondidas em 28/11: 2 meses e aceito.**
2. A proteção da rotina de retenção: âncora confirmada antes de apagar e uma execução por vez. Já incorporada em 10.1, com os testes 54 a 56.
3. A autorização expressa do Braga para começar.

O parecer não autoriza execução, commit, push, publicação nem ativação.
