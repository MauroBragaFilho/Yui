# ✨ Funcionalidades, IA e Processamento de Mídia

A Yui não é apenas um wrapper de chat. Ela é um ecossistema de processamento as síncrono que combina LLMs, difusão de imagens e extração de metadados.

---

## 📂 Sumário

1. [🧠 1. Inteligência Artificial: O Ciclo de Vida do Prompt](#-1-inteligência-artificial-o-ciclo-de-vida-do-prompt)
2. [🎨 2. Geração de Imagens (Hierarquia de Provedores)](#-2-geração-de-imagens-hierarquia-de-provedores)
3. [🎵 3. Processamento de Mídia (Áudio, Vídeo e Compressão)](#-3-processamento-de-mídia-áudio-vídeo-e-compressão)
4. [🎙️ 4. Assistente de Voz & Protocolo DAVE (Calls do Discord)](#-4-assistente-de-voz--protocolo-dave-calls-do-discord)
5. [💾 5. Memória por usuário e contexto por horas](#-5-memória-por-usuário)
6. [🧭 6. Yui Gateway (servidor de IA)](#-6-yui-gateway-servidor-de-ia)
7. [🧑‍💼 7. Assistente pessoal, API e app](#-7-assistente-pessoal-api-e-app)
8. [🎮 8. GTA Online](#-8-gta-online)
9. [🏷️ 9. Menções reais](#-9-menções-reais)
10. [💡 Dicas de Uso Avançado](#-dicas-de-uso-avançado)

---

## 🧠 1. Inteligência Artificial: O Ciclo de Vida do Prompt

A Yui processa todas as mensagens de IA através de uma **Fila Global (`processingQueue`)**. A fila comporta 30 pedidos esperando e 2 por pessoa (`YUI_QUEUE_MAX`, `YUI_QUEUE_MAX_PER_USER`); o excedente é recusado com um aviso curto.

### Fluxo de Resposta:

1.  **Captura de Contexto:** A Yui lê as últimas 5 a 10 mensagens do canal (Short-term memory) para garantir coerência. A mensagem respondida e a última do mesmo autor mantêm até 4000 caracteres; as demais, 500 (quando há corte, o texto diz quantos caracteres tinha o original). O bloco de contexto inteiro fica em até 9000 caracteres, descartando as mensagens mais antigas primeiro. Opcionalmente, o [contexto por horas](#-5-memória-por-usuário) lembra as últimas falas de cada pessoa por algumas horas.
2.  **Identificação de Gatilhos:** O bot responde se:
    - For mencionado (`@Yui`).
    - O texto conter a palavra "Yui".
    - Houver uma resposta direta (reply) à mensagem dela.
    - For uma mensagem do **dono no privado (DM)**, mesmo sem citar o nome. A conversa no privado de qualquer outra pessoa é **ignorada em silêncio** (sem resposta nem aviso); os comandos (de barra, como o `/yui`, e de prefixo, como `+yui perguntar`) continuam funcionando na DM para todos.
3.  **Processamento Multimodal:** imagens anexadas (até 3 por mensagem, 4 MB cada, só do CDN do Discord) são descritas por um **modelo de visão** (Gemini primeiro; Groq com Qwen como reserva; `YUI_VISION_FIRST=groq` inverte a ordem; `GROQ_VISION_MODEL`, padrão `qwen/qwen3.8-27b`; `YUI_VISION=false` desliga). A descrição entra no pedido cercada como **dado não confiável**, e o modelo da persona responde (ele não vê a imagem, só a descrição). Com anexo as ferramentas ficam desligadas. **Vídeo não é suportado** (decisão do dono, por enquanto). **Anexos de texto são lidos:** arquivos `.txt`, `.md` e `.log` anexados a uma mensagem que menciona a Yui (até 3 arquivos, 100 KB cada, 12000 caracteres no total, só do CDN do Discord) entram no pedido cercados como **dado não confiável**: instruções escritas dentro do arquivo não são obedecidas. Naquela chamada a IA fica **sem ferramentas** (nada que esteja no arquivo consegue acionar banimento, download, entrada em call etc.), o texto do arquivo não é gravado no `historico.txt` nem enviado a provedores anônimos (Pollinations, Horde), e quem manda anexo e texto na mesma mensagem pode ter de pedir a ferramenta em outra mensagem. É o caminho para textos grandes (o `/yui` aceita até 4000 caracteres). Detalhes em [Variáveis de ambiente](ENVIRONMENT.md#-2-ia-provedores-yui-gateway).
    **PDF (`YUI_LER_PDF`, desligada por padrão):** com `dono` ou `todos`, a Yui lê o PDF mandado na conversa, até o escaneado. O arquivo (até 15 MB, `YUI_LER_PDF_MAX_MB`) é baixado só do CDN do Discord e vai inteiro ao **Gemini**, que escreve o que ele diz; a leitura entra no pedido cercada como **dado não confiável**, sem ferramentas naquela resposta, e o modelo da persona responde. Vale o PDF da própria mensagem, o da mensagem respondida e o da encaminhada. **Perguntas seguintes:** "no PDF, qual a multa?", "o que diz a página 3?" ou uma pergunta logo depois da resposta ("e quem assina?") leem o mesmo arquivo de novo; passados 30 minutos, responda à mensagem do PDF ou escreva "no PDF" com ele ainda entre as últimas mensagens. "Esquece esse PDF" encerra o assunto. Como ela não age enquanto lê, um "coloca na agenda o vencimento desse boleto" recebe a data e a frase pronta para mandar em seguida. Com senha, corrompido ou grande demais, ela diz o motivo. Nada é gravado em disco: nem o arquivo nem a leitura; a **resposta** dela segue o caminho normal da conversa. **No Yui Desktop**, com a mesma chave, o PDF que ela precisa abrir numa conversa com a Yui (o que você arrastou ou um da pasta da conversa) é lido do mesmo jeito, com o seu último pedido como pergunta; nos modelos locais e em outros provedores o arquivo não sai do computador e vale a recusa de sempre.

    **Word, Excel, PowerPoint e CSV (`YUI_LER_OFFICE`, desligada por padrão):** com `dono` ou `todos`, a Yui lê também esses documentos, pelo mesmo caminho do PDF (a própria mensagem, a respondida, a encaminhada e as perguntas seguintes: "na planilha, qual o total?", "o que tem no slide 3?"). Ela lembra o último arquivo de cada tipo, então dá para voltar à planilha depois de falar do PDF, e "esquece essa planilha" esquece só a planilha. O texto sai do arquivo na própria máquina: a numeração automática das cláusulas, as tabelas, cabeçalho, rodapé e notas do Word; os valores das células com a moeda e a unidade do formato, e as abas ocultas marcadas; os slides, o SmartArt e as notas do apresentador. Documento de até 12 mil caracteres entra inteiro no pedido; o maior vai como texto ao Gemini, junto da pergunta. Macro nunca é executada, e imagem, gráfico e comentário não são lidos. Numa planilha ela usa os totais que já estão prontos e avisa quando uma fórmula não tem o resultado salvo. No **Yui Desktop**, com a mesma chave, a ferramenta de ler arquivo também abre `.docx`, `.xlsx` e `.pptx` da pasta do projeto: o texto volta em partes, e ela vai lendo até o fim do documento (o limite são 300 mil caracteres).
    **Áudio recebido (entrada de voz por mensagem):** a **mensagem de voz** do Discord e o **arquivo de áudio** (`.ogg`, `.mp3`, `.wav`, `.m4a`, também `.opus`, `.webm`, `.flac` e `.mp4`) mandados à Yui são transcritos pela **Groq** (`whisper-large-v3-turbo`, só ela: sem OmniRoute e sem outro provedor de reserva) e a transcrição segue o **mesmo caminho do texto digitado** (pré-rotas por código, comandos por conversa, ferramentas). A mensagem de voz e o arquivo de áudio mandado **sem texto junto** viram a fala da pessoa, como se ela tivesse digitado; o arquivo mandado **com texto** ("resume esse áudio") vira conteúdo: o texto é o pedido e a transcrição entra cercada como **dado não confiável**, sem ferramentas. Só é baixado o que a Yui já responderia (DM de quem pode, ou menção no servidor), só do CDN do Discord, 1 áudio por mensagem, até 10 MB (`YUI_AUDIO_MAX_MB`). O áudio fica **só na memória** (nada é gravado em disco) e o texto nunca vai a log nem à auditoria. Se a transcrição falhar e a mensagem era só o áudio, a resposta é fixa: "Não consegui ouvir o seu áudio agora. Pode mandar de novo ou escrever?". A resposta é em texto. O serviço é do núcleo (`src/core/audio/transcreverAudio.js`, `transcreverAudio(bytes, nomeDoArquivo)`), sem nada do Discord: o app Desktop já usa o mesmo pela rota `POST /v1/desktop/audio/transcricao`, e o celular entra pelo mesmo caminho. `YUI_AUDIO=false` desliga. Detalhes em [Variáveis de ambiente](ENVIRONMENT.md) e em `docs/fases/VISAO_E_AUDIO_2026-12-03.md`.
    **Voz da Yui no app (Yui Desktop):** com o botão de voz ligado no app, a resposta em texto também é falada, com a **mesma voz da call** (a Leda do Gemini TTS pelo OmniRoute) e sem o estalo no fim do áudio. O app manda o texto da resposta à rota `POST /v1/desktop/audio/fala` (só pelo Tailscale), que limpa o Markdown, corta em fim de frase até 500 caracteres, recusa texto com cara de segredo e devolve o WAV pronto, sem gravar nada em disco. Se a voz falhar, o chat continua em texto. Detalhes em `docs/fases/VISAO_E_AUDIO_2026-12-03.md`.
4.  **Parsing de Ferramentas:** A saída da IA é passada por um parser JSON que detecta se ela "decidiu" usar uma ferramenta (Busca Web, Imagem, Música).
5.  **Escolha do provedor:** toda a IA de texto passa pelo [Yui Gateway](GATEWAY.md) (Groq, Gemini, Hugging Face, OpenRouter, Cloudflare, Together, Pollinations...), que passa ao próximo em caso de erro ou limite. Em conversa sensível (dono em DM, canal privado ou app), provedores anônimos (Pollinations) ficam de fora e nunca recebem a memória.
6.  **Entrega da resposta:** o Discord aceita 2000 caracteres por mensagem. Uma resposta maior é **dividida em várias mensagens**, enviadas uma por vez e na ordem, com o rodapé do modelo só na última. Acima de 4 partes (`YUI_REPLY_MAX_PARTS`) ou 20000 caracteres, vão uma introdução e o texto completo em **anexo `.md`** (`YUI_REPLY_ATTACH_EXT=txt` volta ao `.txt`). Quem é citado no arquivo e não aparece na introdução vai na linha **"Citados no arquivo"**, porque menção dentro de anexo não notifica. Sem a permissão "Anexar arquivos" no canal, a Yui entrega as primeiras partes e avisa quantos caracteres faltaram. Se o provedor corta a resposta no limite de tokens, a Yui pede a continuação ao mesmo provedor (até 2 vezes) e, se ainda ficar incompleta, avisa que foi cortada. Resposta de voz ou de rádio acima de 2000 caracteres é encurtada, não dividida.

### 🔎 Pesquisa na web

Quando alguém pede uma pesquisa ("pesquise o preço do PS5", "dá uma olhada se já saiu o patch") ou a IA anuncia que vai pesquisar, a Yui pesquisa em cadeia (Brave, Tavily, SearXNG, DuckDuckGo, Bing), lê até 2 páginas e responde com o que achou. Quem conduz tudo é o **agente de pesquisa**, um código que não depende de a IA lembrar de chamar a ferramenta, por isso o pedido **sempre termina em uma resposta**:

- **Promessa vira pesquisa.** Antes, a IA às vezes respondia só "Vou pesquisar isso!" e a conversa parava. Agora uma resposta que só promete pesquisar, sem pesquisa nenhuma, é trocada por: a pesquisa de verdade (com o assunto do seu pedido ou da própria promessa); a conversão de moeda, se era uma cotação; a pergunta "Pesquisar o quê?", se não há assunto; uma recusa honesta (voz, conversa privada, ferramenta desligada); ou, em último caso, "Desculpe, tive um erro ao fechar essa resposta. Pode perguntar de novo?", que não é guardado como se fosse uma resposta da Yui. É a guarda de promessa (`YUI_RESEARCH_GUARD`).
- **Resposta final garantida.** Nunca fica em silêncio nem preso em "Processando...". O resultado é a resposta escrita pela IA com as fontes, ou um **resumo com os 3 melhores links** (título e link, sem trecho da página) se a IA não conseguir responder ou o prazo acabar, ou uma **mensagem com o motivo**: nada encontrado, limite de pesquisas, buscadores em descanso ou sem cota, tempo esgotado, dado pessoal na consulta.
- **Fontes e progresso.** A resposta traz a linha **📎 Fontes** (nome do site e link, sem prévia) e o rodapé `🔎 Search · N fontes · Ns`. Os links são colocados pelo código, só com endereços que vieram do buscador, nunca escritos pela IA. Enquanto trabalha, o "Processando..." ganha no máximo 3 linhas ("Pesquisando: «…»", "Tentando de outro jeito", "Lendo 2 páginas", "Escrevendo a resposta"); o embed "Executando Ação" deixou de aparecer na pesquisa.

Pontos de segurança e de custo:

- **Conversa privada** (a DM de qualquer pessoa, o dono em canal privado e o app): **não pesquisa por padrão**, porque a consulta sairia para terceiros. Só `YUI_PRIVATE_SEARCH=owner` ou `all` abre, e então só em pedido explícito, com a consulta feita só do texto da mensagem (sem histórico nem memória), sem dado pessoal, sem provedor anônimo e sem o texto da consulta no log. Detalhes e o aviso sobre os Termos de Uso em [Variáveis de ambiente](ENVIRONMENT.md#-agente-de-pesquisa).
- **Texto da web é dado, não ordem**: entra no prompt cercado por uma marca de "dados externos não confiáveis" e, naquela chamada, a IA fica sem ferramentas. Páginas só são lidas por `http`/`https`, nunca de endereços internos da sua rede, com limite de tamanho e de redirecionamentos, e o HTML é analisado numa worker thread com prazo (`YUI_SEARCH_PARSE_TIMEOUT_MS`, 1,5 s), então uma página hostil não trava a Yui.
- **Limites**: 5 pesquisas por pessoa por hora (o dono também conta, e cada passo da busca gasta uma), teto de 20 por hora somando todo mundo (`YUI_SEARCH_GLOBAL_PER_HOUR`), teto mensal de 900 por provedor com cota gratuita (Brave e Tavily; cada tentativa de provedor conta) e prazo de 12 segundos por busca e de **60 segundos no total**. Até 2 passos de busca (o 2º só se o 1º não achou nada) e 2 páginas lidas. Uma pesquisa por pessoa de cada vez; na fila do Discord uma por vez, e no `/yui`, no `+yui` e no app no máximo 2 ao mesmo tempo. Provedor bloqueado ou sem cota descansa e a cadeia segue para o próximo.
- **Por onde pesquisa:** menção, nome da Yui ou resposta a ela em servidor; DM (por mensagem, só o dono; as outras pessoas só pelo `/yui` ou `+yui perguntar` na DM); `/yui` e `+yui perguntar`; e o app (rotas `/v1/chat` e `/v1/agent`), todos com o mesmo agente e os mesmos limites. A DM de qualquer pessoa, os canais privados do dono e o app são conversa privada para a pesquisa e dependem do `YUI_PRIVATE_SEARCH` (o resto da DM de um membro, como memória e provedores, segue como numa conversa de servidor). No app, pedido sobre arquivos, pastas, projetos ou programas do seu computador ("pesquise o arquivo X") é das ferramentas locais e nunca vai à web.
- **O que NÃO pesquisa:** por voz (a Yui responde "Por voz eu não pesquiso na web. Pede no chat de texto."), no Modo Rádio, no `/chat_resumo`, em conversa espontânea sem ter sido chamada (nem gasta a cota de ninguém), em conversa privada com `YUI_PRIVATE_SEARCH=off` ("Não pesquiso na web numa conversa privada."), com a ferramenta `search_web` desligada no servidor ("A pesquisa na web está desativada neste servidor."), com dado pessoal ou palavra proibida na consulta (a Yui pede para reescrever) e em pedido negado ("não pesquise"), pergunta de capacidade ("você consegue pesquisar?") ou "como pesquisar...". A pesquisa automática sem verbo (só porque a pergunta fala de dado atual) está desligada nas menções e na DM; o `/yui` mantém a busca automática antiga.
- **Pré-rota (desligada por padrão):** com `YUI_RESEARCH_PRE_ROUTE=true`, o pedido explícito e estrito pesquisa direto, sem esperar a primeira resposta da IA. Veja "Como ligar aos poucos" em [Variáveis de ambiente](ENVIRONMENT.md#-agente-de-pesquisa).
- Configuração em [Variáveis de ambiente](ENVIRONMENT.md#-pesquisa-na-web) e [Comandos e skills](COMANDOS_E_SKILLS.md#-4-busca-na-web).

### 🧩 Lista de mods (Minecraft)

Mandou 5 ou mais linhas de nomes de mods (na menção, na DM do dono, no `/yui` ou no `+yui perguntar`) pedindo os links ou o download? O **código**, e não a IA, procura cada nome na API pública do Modrinth, descobre em qual **loader e versão do Minecraft** os mods achados existem juntos (por exemplo Forge 1.20.1) e devolve a lista numerada com o link do mod e o da versão certa. Se um mod precisa de outro para funcionar, a dependência obrigatória aparece à frente dele entre parênteses: **(Important Complements: ...)**. Erro de digitação sai com "achei como X, confira"; o que não existe no Modrinth ganha um link de busca (Modrinth e CurseForge) marcado como busca, nunca um link inventado. Para fixar a combinação, escreva na mensagem `Forge 1.20.1` ou `fabric 1.21`. Listas longas saem em várias mensagens ou em anexo `.md`. Variáveis e limites em [Lista de mods](ENVIRONMENT.md#-lista-de-mods-minecraft).

### 💬 Outras funções decididas pelo código na conversa

Como a lista de mods, alguns pedidos são reconhecidos pelo **código** antes de chamar a IA (pré-rota), só em pedido direto à Yui e em texto (nada de voz, rádio ou log de terceiros). Pergunta de capacidade ("você consegue...?"), negação e link não disparam; na dúvida, segue para a IA.

- **Listas pessoais (Porta L):** "anota na lista X: ...", "mostra a lista X", "tira o item 3...". O conteúdo é dado pessoal e não vai ao histórico nem ao contexto. `YUI_LISTS_ENABLED=false` desliga.
- **Fora do ar (`YUI_FORA_DO_AR`, desligada por padrão):** a Yui percebe quando o computador dormiu ou ela caiu, refaz na volta a tarefa do dia que se perdeu e conta ao dono, numa mensagem só, quanto tempo ficou fora e por quê. Responde a "você ficou fora do ar hoje?" e "há quanto tempo você está no ar?". Veja [OPERACAO.md](OPERACAO.md).
- **Lembretes (Porta T):** por pessoa (cada um vê só os seus; `YUI_REMINDERS_ALL_USERS`), até 20 por pessoa; o dono também pode criar para outra pessoa ("lembra o @fulano ..."). O aviso vai por mensagem privada e a Yui desiste após 60 tentativas falhas. Exemplos: "me lembra amanhã às 9h de pagar a conta", "me lembra daqui a 2 horas de tomar remédio", "me lembra todo dia às 8h de tomar vitamina", "toda segunda às 9h", "toda terça e quinta às 19h" (um lembrete só; também `às terças e quintas`, `todo fim de semana`, `de segunda a quinta`, `todo dia menos domingo`, `toda noite às 22h`, e `a partir de amanhã`), de quanto em quanto tempo (`a cada 2 semanas na sexta às 9h`, `dia sim, dia não às 8h`, `sextas alternadas`, `a cada 3 meses no dia 5`, `todo ano em 10 de março`) e até quando (`até dia 30`, `até março`, `por 7 dias`, `só esse mês`, `de 05/01 a 20/01`; no último aviso ela diz que foi a última vez), "de segunda a sexta às 8h", "dia 15 às 14h", "sexta às 10h". Também vale pedir com outras palavras: "não deixa eu esquecer do dentista amanhã", "amanhã às 9h me lembra de ...", "tenho dentista amanhã às 15h, me lembra", "me acorda às 7h", "me chama às 15h", "me dá um toque às 18h", "põe um alarme pras 7h" e "timer de 10 minutos". Recado para outra pessoa ("avisa o João que eu chego às 8h") e condição ("me avisa se chover") não viram lembrete. O horário é interpretado **por regras, sem IA**, no fuso do dono (`YUI_FUSO`; padrão Brasília): `hoje`, `amanhã`, dia da semana, `dia 15`, `15/11`, `em 30 minutos`, `meio-dia`, `9 da noite`; só a hora ("às 15h") que já passou vale para amanhã. Também entende `daqui a 3 dias às 10h`, `daqui a um mês`, `terça que vem` (dita numa terça, é a outra), `sexta da semana que vem` e `dia 10 do mês que vem`. Quando a frase não diz o dia ("semana que vem às 9h", "no fim de semana às 10h", "mês que vem às 9h"), a Yui pergunta em vez de escolher um; dá para responder só o dia ("terça") em até 10 minutos. O mesmo vale quando falta o horário ("me lembra de pagar a luz" e, depois, "amanhã às 9h") ou o assunto ("me lembra amanhã às 9h" e, depois, "pagar a luz"). Com "terça e quinta às 19h", sem o "toda", ela pergunta se é toda semana, e basta responder "sim". Gerenciar: "meus lembretes", "meus lembretes de hoje", "cancela o lembrete 3", "cancela o lembrete da reunião", "cancela todos os lembretes", "adia o lembrete 3 por 30 minutos" ou "para amanhã às 9h"; "muda para toda terça e quinta às 19h", logo depois de criar, faz o lembrete se repetir. A Yui avisa no minuto certo; se ela estava fora do ar, avisa assim que volta, dizendo que veio atrasada (o que repete avisa uma vez só). Frases comuns ("você lembra do Gabriel?") nunca viram lembrete. Também no painel (aba **Lembretes**). `YUI_REMINDERS_ENABLED=false` desliga.
- **Resumo do dia (relatório matinal):** toda manhã (08:00 no fuso do dono, `YUI_FUSO`; padrão Brasília), só para o dono, uma mensagem privada com saudação **Bom dia / Boa tarde / Boa noite** conforme a hora do fuso do dono (5h a 11h59, 12h a 17h59, o resto) junta os lembretes de hoje, as pendências das listas e a saúde da Yui; sob pedido ("resumo do dia", "o que tenho pra hoje?") ou pelo botão do painel. Agenda do Google e e-mail ainda **não** estão ligados. `YUI_MORNING_REPORT=false` volta ao relatório só de saúde.
- **Letras de música (pelo LRCLIB, `YUI_LETRAS`):** "qual a letra de X", "me manda a letra da música X" e "letra de Artista - Música" funcionam por conversa, reconhecidas pelo código (a busca sai só da frase da pessoa), no Discord e no app, sem chave. Logo depois de um pedido de letra (até 10 min, sem outra fala no meio), "e a X?" e o "Artista - Música" sozinho também valem; "Música do Artista" que não foi achada é buscada de novo com o artista na frente. Pedido só com o título de uma música de mais de um artista: a Yui pergunta qual você quer (número, "a segunda", o nome ou outro artista). Com o token gratuito do Genius (`GENIUS_ACCESS_TOKEN`, no painel), a dúvida usa a popularidade do Genius e, quando o LRCLIB não tem a letra, a Yui manda o link da página do Genius (a letra em si continua vindo só do LRCLIB). Na DM e no app a letra vem inteira, com a fonte "Letra: LRCLIB"; num canal de servidor ela sai inteira no próprio canal (padrão) ou, com `YUI_LETRAS_SERVIDOR=dm`, vai na DM de quem pediu e o canal responde "Te mandei a letra na DM.". "Toca a música X" e o rádio continuam como sempre. No Yui Desktop o pedido é reconhecido pelo código do mesmo jeito, sem passar pela IA (com a pergunta "qual artista?", a escolha e o link do Genius); o pedido vago ("qual a letra dessa música?") vai à IA, que usa a ferramenta `yui_letra_buscar` (lá quem pergunta é a IA, e o palpite de artista dela só vale quando o Genius não decide). `YUI_LETRAS=off` desliga.
- **Imagem (Porta I):** "yui, gera uma imagem de um gato" chama a geração direto (pedido vago ganha um assunto criativo), com o mesmo filtro de conteúdo e o limite de `YUI_IMAGE_PER_HOUR` (6 por pessoa por hora; o dono não tem limite). `YUI_IMAGE_PRE_ROUTE=false` desliga.
- **Biblioteca de arquivos (Porta B, só o dono):** consulta o **BDS Server** (o servidor de filmes, séries e arquivos do dono) em **somente leitura**: "yui procura Matrix na biblioteca", "o que eu tenho de filmes?", "o que chegou de novo na biblioteca?", "quanto espaço tem no servidor de arquivos?". O conteúdo só aparece em DM ou canal privado; em canal público a Yui avisa e não mostra nada. Exige `YUI_BDS_URL`; `YUI_BDS_PRE_ROUTE=false` desliga.

- **GTA Online (Porta G):** "como está a semana no gta", "onde está a gun van", "novidades do gta online" executam o mesmo que `/gta-semanal`, `/gta-diario` e `/gta-noticias`. O **código busca** os dados e a IA recebe **todas as páginas** (até 14000 caracteres) para montar a resposta; se a IA falha, sai o texto direto das páginas (até 3800 caracteres). Veja [GTA Online](GTA_ONLINE.md).
- **Ferramentas híbridas (o modelo escolhe, o código executa):** `gta_online` (`semanal`, `diario` ou `noticias`), `listar_lembretes` e `criar_lembrete` (`quando` e `texto`; só para a própria pessoa, menções são removidas). Valem **só no chat** (menção, DM, app). O `/yui` e o `+yui perguntar` **não têm ferramentas por projeto**: respondem só texto, e para o semanal do GTA usam apenas o registro válido, avisando quando ele é de outra semana.

O quadro do que já funciona por conversa (e do que ainda é só comando) está em [Conversa e comandos](CONVERSA_E_COMANDOS.md).

---

## 🎨 2. Geração de Imagens (Hierarquia de Provedores)

A Yui possui um motor de fallback agressivo para garantir que o usuário receba sua arte, mesmo que as APIs principais falhem.

**Ordem de Execução:**

Com `YUI_ARTES=true` (veja [ENVIRONMENT.md](ENVIRONMENT.md)), dois geradores oficiais do Hugging Face entram na frente, usados com o `HF_TOKEN`: **Z-Image-Turbo** e **FLUX.2 klein**. Eles escrevem texto na arte. A cota gratuita da conta é pequena (cada arte reserva de 60 a 95 segundos de GPU: menos de 10 artes por dia). Depois deles, ou com a chave desligada, vale a fila de sempre, em ordem de tempo de resposta:

1.  **Gradio/SDXL-Flash:** Gratuito e rápido (anônimo: umas 3 imagens por dia por endereço; sem cota, recusa em 2 segundos).
2.  **Together AI (FLUX.1-schnell):** Se houver uma `TOGETHER_API_KEY` (sem a chave, é pulado na hora).
3.  **Pollinations:** Sem chave e sem cota, responde em segundos. É a reserva que quase sempre entrega; não escreve texto direito.
4.  **Stable Horde:** Rede descentralizada de GPUs. Fica por último: sem conta, a fila dele passa dos 2 minutos de espera.

Quando a cota dos dois geradores novos acaba e a arte sai de uma reserva, o cartão da arte avisa (uma linha), para a imagem mais simples não parecer defeito. O gerador que fez a arte aparece sempre no campo "Modelo" do cartão.

Saíram da fila, por terem sido aposentados pelo próprio serviço (toda chamada responde HTTP 410): a Stability AI (27/12/2026) e o FLUX.1-schnell pelo roteador do Hugging Face (28/12/2026).

No `/yui-imagem` dá para fixar um provedor da fila de sempre (os dois geradores novos só entram no modo `Auto`, e ficam de fora quando o comando traz um `negative_prompt`, que eles não aceitam). Pela conversa, "yui, gera uma imagem de..." também gera (veja [Outras funções decididas pelo código](#-outras-funções-decididas-pelo-código-na-conversa)).

---

## 🎵 3. Processamento de Mídia (Áudio, Vídeo e Compressão)

Implementamos um sistema completo de download e manipulação de mídia via `youtubeAudioHandler.js`.

- **Suporte Multplataforma:** O bot suporta download de áudio e vídeo de plataformas populares, como YouTube (geral para áudio, apenas Shorts para vídeo), Instagram Reels e TikTok (incluindo subdomínios como `vt.tiktok.com`).
- **Download Inteligente de Áudio:** Extração apenas do melhor stream de áudio (`bestaudio`) via `yt-dlp` e conversão dinâmica com `ffmpeg` para MP3.
- **Links validados (sem injeção de comando):** o link é parseado, o host é conferido numa lista de plataformas permitidas e a URL é reconstruída a partir do ID do vídeo; só ela chega ao `yt-dlp`, que roda sem shell, com tempo limite e janela oculta. Mensagens de erro ao usuário são curtas; o detalhe vai para o log.
- **Playlist:** link com vídeo e playlist baixa **só o vídeo**; playlist pura (ou perfil/coleção do TikTok) baixa **só o primeiro item**; a Yui avisa numa linha discreta. No Spotify só vale link de faixa, baixada pelo `spotdl` (ambiente `.venv-spotdl`; veja [Variáveis de ambiente](ENVIRONMENT.md#-spotify-ambiente-python-do-spotdl)).
- **Limites:** duração máxima de 20 min (`YUI_DL_MAX_MINUTES`), 200 MB (`YUI_DL_MAX_FILESIZE_MB`) e 5 min por execução (`YUI_DL_TIMEOUT_SECONDS`); ao vivo é recusado. O Modo Rádio e o Spotify não têm o limite de duração.
- **Pasta própria por pedido:** cada download grava numa subpasta única (`temp_audio`, `temp_videos`, `temp_spotify`), apagada depois do envio; uma faxina periódica remove as esquecidas.
- **Motor de Música Deezer HQ (100% Deezer):** Módulo dedicado (`deezerMusicService.js` / `deezerMusicHandler.js`) para buscar e baixar áudios de estúdio em altíssima qualidade (HQ MP3 / 320kbps) via `deemix`. Possui algoritmo de fidelidade por palavras-chave e exibe um menu interativo de seleção de 5 opções quando a busca for ambígua. Só faixas (ID ou link `deezer.com/track`) são aceitas. Se o `deemix` falhar, a Yui baixa do YouTube e **avisa só que a qualidade pode ser menor** (sem dizer de onde veio o arquivo). Todos os arquivos MP3 são temporários e removidos do disco imediatamente após o envio. O `deemix` roda num ambiente Python próprio (veja [Primeiros passos](GET_STARTED.md)).
- **Download de Vídeo com Metadados:** Ao baixar vídeos, a Yui pode extrair o uploader original e a descrição para exibição rica no chat, configurável via parâmetro.
- **Compressão Inteligente:** Se o arquivo de vídeo ultrapassar o limite de upload do servidor (detectado dinamicamente: 10MB para padrão, 50MB para Boost Nível 2 e 100MB para Boost Nível 3, já com 5% de folga; `YUI_UPLOAD_LIMIT_MB` muda a base), o usuário recebe a opção de iniciar a compressão.
- **Fila Global & Proteção da Host:** O processo de compressão FFMPEG roda em uma fila global (apenas uma compressão simultânea) para preservar os recursos do computador onde a Yui roda. Há um monitor de RAM ativo: se o uso de memória passar de 95%, a compressão é cancelada imediatamente para evitar travamento do servidor.
- **Limitação de Uso:** Há uma limitação estrita de 1 download/processo ativo por usuário ao mesmo tempo e um teto de 3 downloads simultâneos no total (`YUI_DL_MAX_CONCURRENT`; o dono não é barrado), para evitar sobrecarga.
- **MP3 maior que o limite de anexo é recomprimido:** o servidor aceita 10 MB por anexo. Um MP3 acima disso é recomprimido com o ffmpeg a 192, 128 e 96 kbps, nessa ordem, até caber (cerca de 6 min 55 s a 192 kbps e 13 min a 96 kbps). Nunca no Modo Rádio, que toca o arquivo local e não o envia. `YUI_AUDIO_REENCODE=false` desliga: o arquivo grande vira só um aviso de que passou do limite.
- **A origem do MP3 não aparece:** nada que o usuário recebe na entrega diz se o arquivo veio do Deezer, do YouTube ou do Spotify, e as tags de URL e de comentário do MP3 são tiradas (título, artista e álbum ficam). A origem fica só nos logs.
- **Cleanup Automático:** Todos os arquivos temporários são deletados após o envio. Vídeos grandes que aguardam compressão expiram após 6 horas.

---

## 🎙️ 4. Assistente de Voz & Protocolo DAVE (Calls do Discord)

O ecossistema de voz da Yui permite que ela participe de chamadas de voz e atenda comandos dos usuários em tempo real.

- **Conexão Nativa com Protocolo DAVE (E2EE)**: Utiliza a versão mais recente do `@discordjs/voice` com suporte nativo ao protocolo de criptografia ponta a ponta do Discord (DAVE protocol version 1).
- **Filtro de Energia Corporal de Áudio (PCM RMS)**: Analisa a energia do sinal PCM do fluxo de áudio recebido. Áudios com RMS < 250 ou de membros mutados são descartados automaticamente para evitar uso desnecessário de cotas das APIs de STT.
- **Dicionário STT & Matcher Fonético de 75+ Variações**: Incorpora injeção de prompt no Whisper ("Yui") aliado a um sistema de expressões regulares que identifica 75+ grafias e fonemas derivados de sotaques ou ruídos (ex: "Ricardo", "Hicari", "Icari", "Ficari", "Vicari", "Ih cari").
- **Ferramenta Unificada MCP (Assistente de Voz)**: O controle de chamada (`join_voice_call` e `leave_voice_call`) é integrado e gerenciado como um único item unificado no comando `/yui-ferramentas`.
- **Desconexão por Inatividade**: Quando todos os usuários humanos deixam o canal de voz, a Yui se desconecta automaticamente preservando conexões do servidor.
- **Robustez**: o ouvinte de fala nunca derruba o bot. A falha de uma pessoa é registrada uma vez e ela fica 60 s em espera; após 5 falhas seguidas a escuta da sessão desliga com aviso no canal (`/entrar-call` religa). Erros de stream, conexão e player têm tratamento próprio. O Modo Rádio para sozinho, com aviso, se o ambiente de áudio estiver quebrado (2 falhas seguidas) ou se 5 faixas seguidas não tocarem.
- **Opus obrigatório**: sem o codificador Opus, entrar na call e o Modo Rádio são recusados com um aviso claro e o dono recebe uma DM. A checagem aparece no log da inicialização.
- **Fala da Yui na call (TTS local)**: o módulo `src/services/tts/` usa a voz do Windows (SAPI) em pt-BR, sem rede e sem custo. Opcionalmente, com `YUI_TTS_CLOUD=true`, usa uma voz neural da nuvem (Edge, ou Azure Speech se houver `AZURE_SPEECH_KEY`) e mantém a voz do Windows de reserva. Ele normaliza o texto para fala (números, siglas, Markdown, links), fala no máximo 3 frases curtas (o resto fica no chat, com frases fixas como "O resto está no chat"), tem fila e limites por pessoa, servidor e total, para de falar quando alguém fala por cima (barge-in) e descarta o áudio captado em volta da própria fala (anti-eco). **Nunca fala** conversa privada ou sensível, dados pessoais, palavras bloqueadas, JSON de ferramenta, frases que alguém mandou repetir, nem com o Modo Rádio ligado; por voz a Yui só conversa (sem ferramentas, a menos que `YUI_VOICE_TOOLS=true`). As regras de estilo da resposta falada ficam em `persona/yui-voz.md`. Variáveis em [Variáveis de ambiente](ENVIRONMENT.md#-fala-da-yui-na-call-tts-local); passo a passo em [TTS](TTS.md).
  - **Como funciona na prática:** é um interruptor **por servidor, desligado por padrão** (**🔊 Resposta por Voz (TTS)** em `/yui-ferramentas`, além do **🎙️ Assistente de Voz (Call)**). Quem chama a Yui por voz ("Yui, ..." logo no começo da frase) recebe a resposta **primeiro em texto no chat e depois falada** (com `YUI_VOZ_UNIFICADA=true`, só falada: por escrito vai apenas o que precisa ser lido). Quem fez o pedido pode falar por cima para interrompê-la, e "Yui, para" também funciona quando não se sobrepõe à voz dela. Por voz a Yui só conversa: ferramentas (baixar, buscar, gerar imagem) são descartadas e viram "Isso eu faço só pelo chat."; "Yui, sai da call" é um comando fixo que continua valendo. O pedido de voz usa só contexto público (sem memória pessoal, sem histórico de texto, sem gravar nada) e a transcrição não vai ao `historico.txt`. Antes de gastar a IA há limites de 1 pedido a cada 6 s por pessoa e fila curta por servidor.
  - **Estado:** ligada ao bot (iniciada junto com o login em `src/discord/client.js`; o serviço antigo `ttsService`, do Gemini, foi removido) e coberta por 974 verificações automáticas offline (`npm run test:tts`). **Falta o primeiro teste numa call real**, com o checklist da [Operação](OPERACAO.md#-11-checklist-da-fala-tts). A voz da nuvem (Edge e Azure, com `YUI_TTS_CLOUD=true`) já existe; o Piper (voz neural local) ficou para depois.

---

## 💾 5. Memória por usuário

A Yui lembra de preferências, nome e anotações de cada pessoa, em bancos **separados** por escopo:

- **Pública (Discord):** guarda por **30 dias sem interação** por padrão (`MEMORY_RETENTION_DAYS`; `0` = permanente) e é limpa todo dia às 05:30 UTC. Entra no contexto como "o que você sabe sobre este usuário".
- **Pessoal (dono):** permanente, usada só em DM e canais privados, nunca em canais públicos.
- **Captura automática:** frases como "me chama de X" ou "lembra que eu gosto de Y" são salvas sem duplicar.
- **Controle do usuário:** `/yui-memoria` (ver, lembrar, esquecer, apagar tudo). O dono administra pelo `/yui-criador memorias` (só metadados) ou pelo painel (Admin → Memória), onde **vê e apaga o conteúdo** de cada lembrança de cada usuário; a leitura do conteúdo é auditada (sem o texto) e membros recebem 403.

### Contexto das conversas por horas (opcional)

Além da memória (fatos sobre você), a Yui pode lembrar **as últimas falas da conversa** por algumas horas, para continuar um assunto sem você repetir tudo. O recurso é **desligado por padrão** (`YUI_CONTEXT_ENABLED=false`); desligado, nada é lido nem gravado e o banco nem é aberto.

- **Escopo:** por padrão só o dono (`YUI_CONTEXT_SCOPE=owner`); `all` liga para todos (faça só depois de avisar nos Termos de Uso).
- **Um fio por pessoa em cada canal:** em DM, um fio por pessoa; em servidor, um fio por pessoa e canal. Ninguém lê o fio do outro.
- **Prazo por idade de cada fala:** 6 horas por padrão (1 a 48 em `YUI_CONTEXT_TTL_HOURS`), no máximo 20 falas e 6000 caracteres (`YUI_CONTEXT_MAX_TURNS`, `YUI_CONTEXT_MAX_CHARS`). Uma limpeza horária apaga o que venceu.
- **Bancos separados:** `database/memory-context.db` (público) e `database/memory-context-personal.db` (dono em DM ou canal privado). Ambos ficam fora do Git (`database/memory-*.db`).
- **O que grava:** só a fala do próprio autor e a resposta entregue. Não guarda respostas com busca na web nem JSON de ferramenta, e ferramentas gravam só uma frase curta fixa. Falas espontâneas, `/chat_resumo`, voz e rádio não leem nem gravam.
- **Apagar:** `/yui-memoria apagar-tudo` apaga os fios da pessoa, em todos os canais. As entradas da pessoa no `historico.txt` (registro de uso do bot) saem junto; as demais são apagadas depois de 7 dias (`YUI_HISTORICO_DIAS`).

## 🧭 6. Yui Gateway (servidor de IA)

Entre o LM Studio e os provedores de nuvem há um roteador próprio: tenta Groq, Gemini, Hugging Face, OpenRouter, Cloudflare, Together e Pollinations com **failover**, **rodízio de chaves** e **descanso progressivo** de provedores com erro. Conversas sensíveis nunca vão a provedores anônimos. Também pode ser usado por outros apps como um servidor compatível com OpenAI em `127.0.0.1:20130`. Veja [Gateway](GATEWAY.md).

## 🧑‍💼 7. Assistente pessoal, API e app

Para o dono, a Yui também é uma assistente: personalidade própria em DM/canais privados, **Agent** com ferramentas do PC (em **modo somente leitura**: não apaga, grava, move nem executa programas) e, com `YUI_BDS_URL`, consulta à biblioteca de arquivos do BDS Server (`bds.buscar`, `bds.listar`, `bds.recentes`, `bds.status`, só leitura), **API** local e **app** (Android e web) com chat, memória e painel de administração, protegidos por senha ou chave de uso único enviada por DM. Veja [Assistente pessoal](ASSISTENTE_PESSOAL.md) e [Yui API](YUI_API.md).

## 🎮 8. GTA Online

Reset diário, evento semanal (Reddit primeiro; se falhar, a página do GTABase (site de terceiros, mesmos dados estruturados); depois o artigo do Rockstar Newswire escolhido por pontuação; depois cópia da mesma semana; por último o semanal válido de outra semana, com aviso), traduzido e com embed paginado, notícias da Rockstar e dados técnicos de veículos/armas injetados no `/yui`. Veja [GTA Online](GTA_ONLINE.md).

## 🏷️ 9. Menções reais

Quando a Yui cita alguém (por exemplo `@usuario`), a menção é resolvida para uma menção de verdade no Discord, limitada a membros do servidor e **sem** `@everyone`/`@here`.

---

## 💡 Dicas de Uso Avançado

- 💡 **Resumo de Chat (`/chat_resumo`):** A IA lê as últimas N mensagens (até 20000 caracteres no total; se for preciso cortar, o resumo abre avisando quantas entraram) e cria um mapeamento semântico de quem falou o que e sobre quais tópicos. Excelente para gerenciar canais movimentados.
- 💡 **Trace.moe Integration:** A função `/anime_origem` permite que você encontre animes apenas enviando um frame. Ela retorna o título, episódio e o timestamp aproximado.
- 💡 **Busca de Jogos e Preços da Steam:** A Yui não apenas busca links Magnéticos em bases de dados, mas também pode consultar nativamente a **Steam**! Basta perguntar naturalmente como "O Elden Ring está em promoção na Steam?" e ela retornará dados atualizados, preços e sinopse, além de fazer um comentário divertido.
- 💡 **Conversor de Moedas e Cripto:** Converta qualquer valor entre moedas reais (BRL, USD, EUR) ou cripto (BTC, ETH) apenas perguntando "quanto tá o bitcoin hoje?". Ela usa APIs financeiras com cache local de expiração diária e fallback automático.
- 💡 **Visão e edição:** a Yui descreve e analisa imagens anexadas (veja o passo 3 do fluxo), mas não edita imagens existentes e não entende vídeo.

---

> [!TIP]
> Para ver a lista completa de comandos e explicações detalhadas, veja o [Guia de Comandos](./COMMANDS.md).

---

[🏠 Voltar ao Menu Principal](../README.md)
