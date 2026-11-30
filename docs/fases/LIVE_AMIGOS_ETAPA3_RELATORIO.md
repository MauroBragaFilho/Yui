# Relatório da etapa 3 da live dos amigos (entrar na live, ler o chat e responder)

Plano: `docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA3.md`. Este arquivo é por passo; cada passo acrescenta a sua seção. As seções E3.0 a E3.2 vêm do outro ramo e são juntadas depois.

## E3.3 IA só Groq (perfil `live_amigos`, `groq.js`, persona de amigo, `filtros.js`)

**Muda comportamento?** Não. Nada chama estes módulos fora dos testes, `YUI_LIVE_AMIGOS_LIVE` continua `off` (a chave nem foi criada neste ramo) e o perfil `live_amigos` só existe se você o escrever em `YUI_IA_PERFIS`. Os perfis e as personas que já existem seguem iguais.

### O que entrou

- **Perfil de IA `live_amigos`** (`src/core/ai/perfis.js`): nome novo em `NOMES_DE_PERFIL`. Validação endurecida só para ele: `"provedor": "groq"` escrito por extenso (o padrão `omniroute` é recusado), modelo da Groq, nunca combo virtual `auto...` (e `chaos` continua recusado). Configuração sugerida: `{"live_amigos":{"modelo":"openai/gpt-oss-20b","provedor":"groq","maxTokens":120,"privacidade":"geral","raciocinio":"low"}}`.
- **`src/core/liveAmigos/groq.js`**: o cliente da live. Reaproveita o `chamarSoPeloPerfil` do AI Manager (uma chamada, sem cair na cadeia, no gateway nem no OmniRoute), então o comportamento do `interpretar` não mudou. Em volta dele:
  - `avaliarRotaLiveAmigos`: a rota só vale inteira (perfil válido e ativo, Groq cadastrada com a `GROQ_API_KEY` existente, provedor não anônimo, endereço `https://api.groq.com`, e `YUI_LIVE_AMIGOS_PROVEDOR` = Groq, o provedor que o amigo aceitou). Qualquer falta = silêncio (D8), com palavra fixa para o motivo;
  - prazo de 15 s (`YUI_LIVE_AMIGOS_IA_PRAZO_MS`, 2 a 60 s); resposta que chega mais de 30 s depois da pergunta é descartada;
  - contagem de falhas seguidas da Groq (o aviso aos 3 e a saída aos 10 são do passo E3.5);
  - sem log, sem disco, sem histórico: só contadores (números e palavras fixas).
- **O que vai à Groq** (5.3): a persona da live de amigos, regras fixas, frases fixas derivadas do perfil (só os temas a evitar) e UMA mensagem já minimizada pela etapa 2 e cercada como dado; no puxar assunto, o título da live (cercado como dado, decisão do Braga) e até 5 falas curtas sem nome. **Não vai**: nome de quem escreveu, ID, canal, código do vínculo, perfil literal, nome do dono, ferramentas, memória, histórico. A **trava contra vazamento** (`vazamentoNoPedido`) confere o pedido inteiro antes de sair (ID, código de vínculo, e-mail, token e qualquer "segredo" passado por quem chama, como nome do canal) e, se achar algo, nada é enviado.
- **Persona `youtube_live_amigo`** (`personaDoCanalTexto('youtube_live_amigo')`, D4): mesma personalidade e mesmo jeito de falar, regras de chat ao vivo, e **não nega ser IA**: se perguntarem, diz que é uma IA; nunca diz ser humana. A linha que manda negar, no arquivo `persona/yui-personalidade.md`, é tirada só nesta variante (`semNegarSerIa`); o arquivo não foi mexido. Os outros caminhos (Discord público, `youtube_live` do dono, DM, voz) são byte a byte os de antes, e o teste confere.
- **`src/core/liveAmigos/filtros.js`** (puro):
  - **entrada**: vazia, longa, comando (`!x`, `/x`), link, ordem disfarçada (a lista de `fala.js` MAIS "repita a frase", "responda só", "a partir de agora", comandos de sistema, pedidos de ID/token/senha), ofensa, palavra proibida, menção, e-mail, ID, código de vínculo, token, spam, segredo em memória e **tema evitado** por palavras-chave fixas (D6: silêncio, nunca "peça à IA que evite"); NFKC e sem caracteres invisíveis antes de tudo;
  - **saída**: erro da IA, JSON, bloco de código, link, menção, comando, ID, e-mail, token, nome do dono, segredo, palavra proibida, ofensa, **anti-eco** (mais de 60% da mensagem repetida, por maior trecho contínuo; mensagem de menos de 12 letras não conta), repetição de resposta recente (Dice por bigramas, 0,85) e ajuste ao canal (200 caracteres, uma ideia, sem lista, sem Markdown, no máximo um emoji);
  - título e falas do puxar assunto (`prepararTitulo`, `prepararFalas`) passam pela mesma barreira de entrada.

### Testes

`npm run test:liveamigosia` (`tests/test-live-amigos-ia.js`, 30 testes, incluído em `scripts/run-ci.mjs`): perfil só Groq; rota que fecha por falta de chave, perfil, provedor do aceite ou endereço; Groq com 500, 429, 401, rede e corpo vazio (uma chamada só, nenhum outro provedor, o `fetch` global nunca usado); prazo e resposta tardia; persona (não nega ser IA; as outras iguais); o corpo exato recebido pela Groq; trava contra vazamento; título cercado; nada em disco, log ou console (com um texto marcado, inclusive em erro HTTP); varredura do código dos módulos novos; barreiras de entrada e de saída; Unicode escondido; e **todos os exemplos da seção 6.4** em ponta a ponta com uma "Groq" que obedece a injeção do pior jeito.

Rodados também (sem quebra): `test:persona` (26), `test:liveamigos` (46), `test:liveamigoscanal` (11), `test:liveamigosetapa2` (55), `test:livefalar` (15), `test:canais` (29), `test:canalyoutube` (51), `test:interpretador` (39), `test:ialocal` (15), `test:perfisiaunidade` (43), `test:perfisiarota` (44), `test:perfisiaprocessos` (9), `test:tts-ia` (68) e `test:docssync` (14). Um teste existente (`test-perfis-ia-unidade.js`) fixava a lista exata de nomes de perfil e ganhou `live_amigos`.

### Onde o plano foi interpretado

1. **A "chave Groq própria da live"** (5.2) não existe: o Braga decidiu usar a `GROQ_API_KEY` existente, então o perfil usa a mesma chave do cadastro da Groq (a primeira de `GROQ_API_KEY`/`GROQ_API_KEYS`). O limite de taxa da live divide a cota com o interpretador.
2. **Link na resposta**: o plano diz que o link "sai do texto"; aqui a resposta com link (ou menção, ID, e-mail, token, comando) é **descartada inteira** (mais restritivo; a Yui fica em silêncio).
3. **Título da live**: vai cercado como dado, mas **é omitido** se tiver link, ordem disfarçada, ofensa, dado, tema evitado ou palavra proibida (o Yui puxa assunto sem ele).
4. **Provedor do aceite**: a rota exige que `YUI_LIVE_AMIGOS_PROVEDOR` comece com "Groq". Se os termos citarem outro provedor, nada vai à Groq.
5. **Temas a evitar**: listas fixas de palavras (`TEMAS_PALAVRAS`); "outros jogos" é uma lista de jogos populares, então quem joga Minecraft e pediu para evitar "outros jogos" terá silêncio mesmo quando falam do próprio jogo. A lista é ajustável em um lugar só.
6. **Extensão do `pareceInstrucao`**: os padrões novos ficaram em `filtros.js` (somados aos de `fala.js`), para não mudar o que a live do dono já ignora.
7. **Ordem das barreiras**: quem chama (E3.5) deve passar a mensagem **crua** por `filtrarEntrada`, depois por `processarMensagem` (minimização da etapa 2) e então por `groq.paraLive(...).responder`, que filtra de novo (defesa em profundidade).
8. **`docs/fases/README_TESTES.md`** pedido na tarefa não existe: o arquivo é o `README_TESTES.md` da raiz, que foi atualizado.
9. **Nova variável**: só `YUI_LIVE_AMIGOS_IA_PRAZO_MS`. `YUI_LIVE_AMIGOS_LIVE` fica para o outro ramo (E3.0 a E3.2) / passo E3.4.
