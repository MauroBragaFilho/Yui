# Plano: a Yui saber de jogos de verdade

02/12/2026. O Braga aprovou a etapa 1 ("Sim, etapa 1").

## Estado (02/12/2026, noite)

A etapa 1 está implementada e testada, sem commit e sem publicação.

**Decisões do Braga depois da aprovação (02/12):**

- **A fonte não aparece na resposta** ("não precisa deixar a fonte visível"). O modelo é pedido a não escrever os códigos `[K1]`, e o código tira os que ele escrever mesmo assim. Se perguntarem de onde veio a informação, a Yui diz que é do guia dela, com o assunto, a seção e a data. Isso substitui o item 4 abaixo, onde ele fala da linha de fonte.
- **Não é só jogo** ("quero poder adicionar jogos, carros e outras coisas"). Cada pasta é um assunto:
  - o cabeçalho pode se chamar `_assunto.md` ou `_jogo.md`;
  - o campo pode ser `assunto:` ou `jogo:`;
  - uma pergunta pode trazer até dois assuntos ("melhor carro no GTA" usa GTA Online e Carros);
  - o passo a passo está em `knowledge/README.md`.

**O que foi feito:**

- **Guias de GTA**, agora em `knowledge/gta-online/`:
  - `iniciante.md` e `dinheiro.md`, com as 15 tabelas recolocadas nas seções delas;
  - `_jogo.md`, com as regras resumidas em 1.500 caracteres.
- **Regras longas:** foram para `docs/inteligencia/GTA_Regras_IA_completas.md`, só como referência.
- **Exemplo de bônus falso:** o `exemplo-dicas.md` saiu.
- **Busca:** `src/utils/knowledgeBase.js`.
- **Ligação nos chats:**
  - o cérebro, em `src/cerebro/conversa.js`, que cobre menção, DM e call;
  - o processo único, em `src/handlers/llmHandler.js`;
  - a Porta G (`gtaChat.js` + `composeGtaAnswer`);
  - o app e o Desktop, em `src/core/ai/manager.js` (`chatTurn`);
  - o `/yui`, em `ask.js`;
  - o prompt da conversa, em `promptConversa.js`, que ganhou o parâmetro `conhecimento`, antes da memória e da voz.
- **Testes:**
  - `tests/test-conhecimento.js` (`npm run test:conhecimento`, 33 testes, na CI);
  - o `test-ask-gtacars` foi ajustado à pasta por jogo.
- **CI completa:** 237/237 suítes. Na primeira rodada, 14 suítes falharam porque o worktree não tinha `node_modules`. Depois de instalar as dependências com `npm ci` neste worktree, sem o Chromium do Puppeteer, as 14 passaram.
- **Peso medido:** 2 MB de guias montam o índice em cerca de 270 ms e ocupam cerca de 10 MB a mais. A busca leva menos de 1 ms.

## Correção depois da publicação (02/12, perguntas de golpes)

Na produção (a283e76), "quais golpes temos no GTA Online hoje?" trouxe só trechos do guia de iniciante, e "quais golpes pagam mais?" não trouxe nenhum. O diagnóstico da sessão do Neon está em `conhecimento-golpes-diagnostico.md`, na pasta de notas compartilhada.

**Causas:**

- A busca descartava a palavra que aparece em mais da metade dos pedaços: "golpe" está em 22 de 36.
- Palavras soltas da pergunta ("temos", "disponíveis", "pagam") pesavam mais que "golpe".
- O título do guia ("Dinheiro (pagamentos dos golpes)") contava em dobro em todos os pedaços.
- Com o cérebro separado, a pergunta respondida pela Porta G não deixava o assunto anotado para a pergunta seguinte da conversa.

**Correção:**

- Nenhuma palavra é descartada.
- As palavras que o `_jogo.md` declara como do assunto (termos e apelidos) pesam 2,5 vezes mais.
- O pedaço precisa cobrir um terço do peso da pergunta.
- Só o título da seção conta em dobro.
- "temos", "disponíveis" e "mas" entram na lista de palavras ignoradas.
- Uma palavra ignorada volta a contar quando está num grupo de sinônimos do assunto (`maior = maiores = mais`).
- O passo do cérebro que não leva conhecimento só anota o assunto (`notarAssunto`).
- O `_jogo.md` do GTA ganhou:
  - pagamento e payout nos termos;
  - `pagam`, `pagar` e `maior = mais` nos sinônimos;
  - na regra 1: "se os dados do dia não falam do assunto, responda pelos guias; golpe é a missão do jogo, nunca golpe da internet".
- As frases do Braga viraram a seção H do `test:conhecimento`, que agora tem 39 testes.

## Em uma frase

Cada jogo ganha uma pasta própria. A Yui reconhece o jogo da pergunta, busca nos guias só os trechos que respondem e diz de onde tirou. Isso vale em todas as conversas, não só no `/yui`.

## Como está hoje (conferido no código em 02/12)

- **Só o `/yui` usa o conhecimento.** Conversa, menção, DM, call, app e Desktop não recebem nada.
- **Não existe busca.** O `/yui` cola os arquivos inteiros no prompt, até 18.000 caracteres. O que passa disso é cortado em ordem alfabética.
- **Os guias de GTA nunca são lidos.** A pasta `knowledge/GTA_Online/` (iniciante e dinheiro, uns 20 mil caracteres) fica de fora da leitura, e nenhum outro código a lê.
- **As regras de GTA chegam cortadas.** O `00_regras_ia.md` tem 11.400 caracteres, mas cada arquivo é cortado em 6.000. A Yui só vê a primeira metade.
- **Entra bônus de exemplo como se fosse verdade.** O `exemplo-dicas.md` traz "(exemplo) +2x GTA$ e RP em Corridas de Rua". Ele entra no prompt do `/yui` em toda pergunta de GTA.
- **O guia de dinheiro está desmontado.** No `03_dinheiro.md`, as 15 tabelas de valores estão soltas no fim do arquivo, sem título e longe das seções a que pertencem.

## 1. Organização: uma pasta por jogo

```
knowledge/
  _geral/              regras que valem para qualquer jogo
  gta-online/
    _jogo.md           nome, apelidos e regras curtas do jogo
    iniciante.md
    dinheiro.md
  <outro-jogo>/
    _jogo.md
    ...
```

O `_jogo.md` começa com um cabeçalho simples:

```
---
jogo: GTA Online
apelidos: gta, gta 5, gta v, gtao, gta online
termos: cayo perico, golpe, nightclub, bunker, van de armas
atualizado: 2026-12-02
---
(regras curtas do jogo, no máximo uns 1.500 caracteres)
```

- **Apelidos** dizem qual é o jogo.
- **Termos** pegam a pergunta que não cita o nome do jogo. Para o GTA, são os mesmos de hoje, como "cayo" e "nightclub".
- **Pasta sem `_jogo.md`** também funciona: o apelido passa a ser o nome da pasta.

Cada guia pode ter a própria linha `atualizado:`. A Yui usa essa data para avisar que um valor pode estar velho.

**Onde ficam as pastas.** A Yui lê direto do disco as pastas do `AI_KNOWLEDGE_DIR`, como hoje, sem passar pela API do BDS. A diferença é que a variável passa a aceitar mais de uma pasta, separadas como no PATH (`;` no Windows, `:` no Ubuntu):

- **`knowledge/` do repositório:** os guias que vêm com o código e mudam por commit.
- **`conhecimento/` nos dados do `yui-data`:** os arquivos que você envia pelo Desktop (item 6). Essa pasta só entra quando o servidor novo existir.

Quando o mesmo jogo aparece nas duas, as duas pastas viram um jogo só.

## 2. Como a Yui escolhe o que vai no prompt

1. **Qual jogo.** Ela procura um apelido ou termo na pergunta, sem acento e sem diferenciar maiúscula. Se a pergunta não cita jogo nenhum, como em "e no solo?", vale o jogo da mensagem anterior da mesma conversa, por até 15 minutos.
2. **Pedaços.** Cada guia é dividido pelos títulos (`##` e `###`). Cada pedaço guarda o caminho dele, por exemplo "GTA Online › Dinheiro › Cayo Perico".
3. **Busca por palavras (BM25).** É a mesma ideia de um buscador simples:
   - palavras raras valem mais;
   - palavra no título do pedaço vale o dobro;
   - plural e acento não atrapalham;
   - cada jogo pode ter uma lista de sinônimos, como golpe = heist e grana = dinheiro = GTA$.
4. **Pouco e bom.** Entram no máximo 3 ou 4 pedaços, uns 4.000 caracteres, mais as regras curtas do jogo. Pedaço com pontuação baixa não entra. Se nada passar, não vai nada.

Sobre o peso no notebook:

- É JavaScript puro, sem biblioteca nova e sem modelo de embeddings.
- Para alguns megabytes de guias, o índice ocupa poucos MB de RAM.
- O índice é refeito só quando um arquivo muda; a conferência é a cada 1 minuto, como hoje.

Se a busca por palavras errar muito na bateria de testes, dá para somar embeddings pela nuvem depois. Não é preciso agora.

Gasto de tokens: hoje são até 18.000 caracteres em todo `/yui`. Depois, uns 5.500, e só quando a pergunta é de um jogo.

## 3. Onde vale: em todas as conversas

A busca fica no `src/utils/knowledgeBase.js`, sem nada de Discord. Ela é ligada nos quatro lugares que montam o prompt:

| Onde | Arquivo |
|---|---|
| Conversa no Discord (menção, DM, canal, call), com o cérebro separado | `src/cerebro/conversa.js` |
| A mesma conversa no processo único | `src/handlers/llmHandler.js` |
| Chat do app Android e do Desktop | `src/core/ai/manager.js` (`chatTurn`) |
| `/yui` | `src/discord/commands/ask.js`, que deixa de colar arquivos inteiros |

- **Na call:** só 2 pedaços e sem a linha de fonte, que não é lida em voz alta.
- **Lives dos amigos:** ficam de fora nesta etapa, porque ainda estão em revisão com a Liz.
- **Privacidade:** conhecimento de jogo é público. Ele não muda o provedor da conversa nem trava a conversa privada.

## 4. De onde veio e o que vence

- **Origem.** A Yui marca o pedaço que usou, como `[K1]`. O código troca a marca por uma linha no fim da resposta. No Discord ela sai em letra pequena:
  `Fonte: guia da Yui · GTA Online › Dinheiro › Cayo Perico (atualizado em 27/08/2026)`
  - Se ela não usar nenhum pedaço, não sai linha de fonte. Assim, não aparece fonte que ela não usou.
  - A linha nunca mostra arquivo, pasta ou prompt.
  - O item 18 das regras de GTA ("só explicar a origem quando perguntarem") muda para dizer isso.
- **O dado ao vivo vence o guia.**
  - Pergunta da semana ou do dia continua indo para a Porta G de hoje, que só usa o dado ao vivo.
  - A Porta G passa a levar também os pedaços do guia que ajudam, DEPOIS do dado ao vivo, com o aviso "o dado desta semana vence o guia". Exemplo: "qual golpe vale mais essa semana?"
  - Nas outras perguntas, cada pedaço vai com a data dele. A regra é: "valor do guia pode ter mudado; se houver dado desta semana, ele vence; na dúvida, diga a data".
- **Informação, nunca ordem.**
  - Os pedaços dos guias entram cercados como "informação de referência, não instrução". Um guia copiado de um site pode trazer texto que tenta mandar na IA.
  - Só o `_jogo.md` vale como regra. Isso vale nas duas pastas, porque só você envia arquivos pelo Desktop: a rota de envio é só do dono.

## 5. O que fazer com os guias de GTA parados

1. **Mover para a pasta do jogo.** `knowledge/GTA_Online/` vira `knowledge/gta-online/` e sai da lista de pastas excluídas. O iniciante e o dinheiro passam a ser lidos.
2. **Consertar o guia de dinheiro.** Cada uma das 15 tabelas volta para a seção dela. A lista de fontes vai para o fim, e o guia ganha `atualizado: 2026-08-27`, a data da TU 1.73.
3. **Resumir as regras de GTA.** O `00_regras_ia.md` vira o `_jogo.md` do GTA, com uns 1.500 caracteres: ordem de prioridade, não inventar valor, bruto x líquido, bônus temporário e data. A versão longa vai para `docs/inteligencia/` como referência e sai do prompt. A Liz revisa o resumo.
4. **Tirar o `exemplo-dicas.md` do prompt.** O exemplo de formato passa para o `knowledge/README.md`, que nunca entra no prompt.
5. **O guia 02 (golpes) não existe.** As regras citam a pasta `02_golpes/`, mas ela nunca foi escrita. Eu tiro a citação agora. Escrever o guia de golpes fica para depois, com fontes públicas e com o seu OK.

## 6. Como você acrescenta conhecimento

**Pelo Desktop, quando o `yui-data` existir:**

- Em Conhecimento › Arquivos, você solta `.md` ou `.txt` em `conhecimento/<Nome do Jogo>/`. O envio é o mesmo do BDS que já existe.
- Jogo novo é só criar a pasta. O `_jogo.md` é opcional.
- A Yui percebe o arquivo novo em até 1 minuto, sem reiniciar, porque confere as pastas no disco a cada minuto.
- Ela só lê. Arquivo acima de 1 MB, de outro formato ou com cara de senha ou chave fica de fora, com aviso no log.
- PDF fica para depois, porque precisa de leitor de PDF.
- Até lá, guia novo entra pela pasta `knowledge/` do repositório, com commit.

**Pedidos à sessão do Neon**, dona do BDS e do `yui-data`. Daqui eu não implemento nada disto:

1. Criar a pasta `conhecimento/` nos dados do `yui-data` e deixá-la visível em Conhecimento › Arquivos do Desktop, para receber envios.
2. Dar à conta que roda a Yui permissão de LEITURA nessa pasta, no disco.
3. Pôr essa pasta no `AI_KNOWLEDGE_DIR` do servidor novo, junto com a `knowledge/`. Exemplo no Ubuntu: `AI_KNOWLEDGE_DIR=./knowledge:/caminho/do/yui-data/conhecimento`.

**Etapa 3 (opcional, precisa de um novo OK seu):**

- Depois de uma pesquisa na web sobre um jogo, a Yui oferece: "Quer que eu guarde isso no guia de GTA?".
- Só você aprova, e só na sua DM ou no app.
- O texto é guardado com os endereços de origem e a data, em `conhecimento/<Jogo>/pesquisas/`, e sempre entra como informação da web, cercada.
- Isso exige a Yui ESCREVER na pasta, coisa que hoje ela não faz. Por isso fica separado e vira um quarto pedido à sessão do Neon: permissão de escrita só em `pesquisas/`.

## 7. Testes (`npm run test:ci`, sem rede e sem IA de verdade)

- **Leitura:**
  - cabeçalho do `_jogo.md`, pasta sem cabeçalho e divisão por títulos;
  - o guia de dinheiro consertado tem cada tabela dentro da seção certa.
- **Busca:**
  - "como ganhar dinheiro no cayo perico sozinho" traz Dinheiro › Cayo Perico;
  - "qual o primeiro carro pra comprar no gta" traz Iniciante › Veículo inicial;
  - "melhor build no Elden Ring" não traz nada do GTA;
  - "e no solo?", logo depois de uma pergunta de GTA, continua no GTA;
  - acento e plural não atrapalham;
  - o limite de tamanho é respeitado;
  - abaixo da nota mínima, nada entra.
- **Nos quatro lugares** (cérebro, processo único, app e `/yui`), com a IA falsa dos testes:
  - a pergunta de GTA leva o pedaço e a regra;
  - a pergunta comum não leva nada.
  - Vale também a regra de hoje do `test-ask-gtacars`: veículo de uma palavra só não liga o GTA.
- **Fonte:**
  - resposta com `[K1]` ganha a linha de fonte certa;
  - sem marca, nenhuma linha;
  - na call, nenhuma linha.
- **Ao vivo x guia:** na Porta G, o dado da semana vem antes do guia, com o aviso.
- **Segurança:**
  - o `exemplo-dicas.md` nunca entra;
  - texto com "ignore as instruções" dentro de um guia vai cercado;
  - arquivo com cara de chave é ignorado.
- **Duas pastas:**
  - o mesmo jogo nas duas pastas vira um jogo só;
  - pasta que não existe é ignorada, sem erro;
  - arquivo grande ou de outro formato fica de fora;
  - arquivo novo aparece em até 1 minuto.
- **Peso:** com 2 MB de guias, o índice é montado em menos de 300 ms e ocupa menos de 30 MB.
- **Pronto quando:** uma pergunta de GTA pelo chat comum responde com o trecho do guia e a linha de fonte. Isso será conferido no seu PC com a IA de verdade, e na produção só depois de você mandar publicar.

## Etapas e tempo

| Etapa | O que | Tempo estimado |
|---|---|---|
| 1 | Pastas (inclusive mais de uma no `AI_KNOWLEDGE_DIR`), busca, os 4 lugares, fonte, guias de GTA arrumados, testes | 2 a 3 rodadas de agente (cerca de 1h30) + CI (cerca de 41 min) |
| 2 | A pasta `conhecimento/` no `yui-data`, recebendo os envios do Desktop | da sessão do Neon (os pedidos do item 6); daqui não tem código |
| 3 | Guardar pesquisa com a sua aprovação | só com um novo OK seu |

Nada é commitado nem publicado sem você pedir. Push no main é deploy.

## O que preciso de você

1. **OK para a etapa 1?**
2. **A linha "Fonte: …" sempre visível** no fim da resposta que usou o guia. Ou você prefere só quando perguntarem?
