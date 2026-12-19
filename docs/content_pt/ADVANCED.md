# 🛠️ Desenvolvimento Externo e Sistema de Ferramentas (MCP)

Este guia é voltado para desenvolvedores e entusiastas que desejam expandir o cérebro da Yui usando o **Model Context Protocol (MCP)**.

---

## 📂 Sumário

1. [🧰 1. Entendendo as "Tools" (Ferramentas)](#-1-entendendo-as-tools-ferramentas)
2. [🤖 2. Ferramentas Nativas Melhoradas (MCP)](#-2-ferramentas-nativas-melhoradas-mcp)
3. [📂 3. Como criar uma nova Ferramenta?](#-3-como-criar-uma-nova-ferramenta)
4. [🏗️ 4. Personalizando a Alma (System Prompt)](#-4-personalizando-a-alma-system-prompt)
5. [💡 Dicas de Desenvolvimento](#-dicas-de-desenvolvimento)

---

## 🧰 1. Entendendo as "Tools" (Ferramentas)

A Yui não sabe fazer tudo sozinha. Ela utiliza "Tools" para estender suas capacidades. Quando a IA responde em formato JSON contendo um campo `tool`, o bot interrompe a resposta de texto e executa uma função programada.

### O Fluxo Técnico:
1.  **Declaração:** A ferramenta é descrita no arquivo `src/data/mcp_tools.json`.
2.  **Identificação:** A IA recebe essas descrições no System Prompt.
3.  **Execução:** O `llmHandler.js` intercepta o JSON, executa a lógica em Node.js (ex: `performWebSearch`) e devolve o resultado para a IA finalizar a resposta.

---

## 🤖 2. Ferramentas Nativas Melhoradas (MCP)

O ecossistema MCP da Yui foi robustamente aprimorado com comportamentos nativos específicos:

### 1. Câmbio e Finanças (`convert_currency`)
- **Resiliência a Erros:** O MCP foi aprimorado para lidar com rate-limit e falhas de API financeira. Caso a API principal falhe, há um fallback de cotação.
- **Cache Diário:** O sistema salva uma tabela diária de conversões no arquivo JSON local, evitando requisições desnecessárias a moedas frequentes.

### 2. Busca de Jogos (`search_game`)
- **Flexibilidade Linguística:** Se o nome do jogo buscado falhar na base FitGirl/DODI, a IA tenta buscar por nomes ligeiramente diferentes ou variações.
- **Embed de Lista:** A ferramenta pode retornar uma lista interativa de jogos encontrados, permitindo que a IA apresente uma seleção para o usuário escolher em vez de enviar diretamente o Torrent.

### 3. Geração de Imagens (`image_gen`)
- **Nome real:** no `src/data/mcp_tools.json` a ferramenta se chama `generate_image`.
- **Transparência de Limitações:** a Yui cria imagens novas, mas **não edita** uma que já existe, e diz isso quando pedem. Ver imagens ela vê: foto, print e GIF mandados na conversa são descritos e lidos.
- **Também por conversa (Porta I):** "yui gera uma imagem de um gato" aciona a mesma ferramenta pelo **código** (`src/handlers/imageIntent.js`), sem depender de o modelo lembrar dela, com as mesmas regras (filtro de conteúdo, ferramenta desligada no servidor) e um limite de imagens por pessoa por hora (`YUI_IMAGE_PER_HOUR`, padrão 6; o dono não tem limite). `YUI_IMAGE_PRE_ROUTE=false` desliga só a pré-rota.

### 4. Downloader de Mídia (`download_video`, `download_audio` & `search_and_download_music`)
- **Direcionamento Inteligente:** A IA identifica a intenção do usuário sobre baixar vídeo ou áudio. Caso o pedido seja ambíguo, a IA faz perguntas de esclarecimento ao usuário no chat em vez de disparar a ferramenta às cegas. O MCP não inicia processos de compressão; essa decisão fica a cargo do Discord e do usuário via botões.
- **Busca e Download de Música (`search_and_download_music`):** Permite à IA buscar e baixar músicas em MP3 HQ diretamente do Deezer via `deemix`. Se a busca possuir alta pontuação de certeza (>=80%), realiza o download imediato; caso seja ambígua, apresenta uma lista textual com as 5 opções acompanhada de menu suspenso para escolha pelo usuário. Se o `deemix` falhar, a Yui baixa do YouTube e avisa no chat só que a qualidade da faixa pode ser menor (a mensagem não diz de onde veio o arquivo; a origem fica no log). Um MP3 acima do limite de anexo do servidor (10 MB no padrão) é recomprimido automaticamente até caber.
- **Spotify por conversa (`download_audio`):** "baixa essa" com um link de **faixa** do Spotify faz o mesmo que o `/baixar_musica`. Álbum, playlist e artista são recusados com uma mensagem clara.
- **Playlists e limites (`download_audio`, `download_video`):** link com vídeo e playlist baixa só o vídeo; playlist pura baixa só o 1º item (a Yui avisa numa linha discreta no áudio). Valem os limites de duração, tamanho e tempo do `.env` (`YUI_DL_*`) e a pasta temporária do pedido é apagada depois do envio. O link é validado e reconstruído antes de chegar ao `yt-dlp`, que roda sem shell.
- **Pesquisa na web (`search_web`):** só para dado atual ou factual específico. Em conversa privada ou sensível (a DM de qualquer pessoa e o app incluídos) ela responde que não pesquisa, a não ser que o `YUI_PRIVATE_SEARCH` libere (veja "Agente de pesquisa" em [Variáveis de ambiente](ENVIRONMENT.md)); o texto vindo da web entra cercado por uma marca de dado não confiável e a IA fica sem ferramentas naquela chamada. Veja [Comandos e skills](COMANDOS_E_SKILLS.md#-4-busca-na-web).

### 5. Info de Jogos (`check_game_info`)
- **Fontes Combinadas:** Consulta RAWG.io (nota da comunidade, gêneros, plataformas, desenvolvedora) + HowLongToBeat (tempo de campanha, campanha+extras, 100%).
- **Fallback para Steam:** Quando a RAWG não está configurada, o sistema busca metacritic e sinopse pela Steam API (gratuita), mantendo a tool útil mesmo sem `RAWG_API_KEY`.

### 6. Compatibilidade de PC (`check_pc_compatibility`)
- **Comparação de Specs:** Recebe o jogo e (opcionalmente) CPU/GPU/RAM do usuário, compara com os requisitos mínimos/recomendados extraídos da Steam API e dá um veredito natural: "roda tranquilo", "roda no mínimo", "vai sofrer" ou "não vai rodar".
- **As peças do PC valem só para aquela pergunta:** a Yui não guarda o que a pessoa escreveu (um cadastro antigo em `src/data/user_pc_specs.json` ainda é lido, mas nada o preenche). Sem as peças, ela pergunta antes de comparar.

---

## 📂 3. Como criar uma nova Ferramenta?

### Passo 1: Definir no JSON
Adicione um novo objeto em `src/data/mcp_tools.json`:
```json
{
  "type": "function",
  "function": {
    "name": "meu_comando",
    "description": "Explicação para a IA saber quando usar.",
    "parameters": { ... }
  }
}
```

### Passo 2: Implementar no Handler
No arquivo `src/handlers/llmHandler.js`, adicione a lógica de execução dentro da função `processQueue()` ou crie um handler específico. Certifique-se de tratar erros para que a IA não fique "travada" esperando uma resposta.

---

## 🏗️ 4. Personalizando a Alma (System Prompt)

A personalidade da Yui não é apenas texto; é um conjunto de diretrizes de segurança e comportamento.
- **Local:** as regras do Discord público ficam em `persona/yui-publica.md` (troque o arquivo com `YUI_PERSONA_PUBLIC_FILE`; ele é relido quando muda). A personalidade e o jeito de falar são os mesmos de todos os contextos (`persona/yui-personalidade.md` e `estiloDaYui` em `src/core/persona.js`). Um prompt de sistema extra pode vir do prompt próprio do servidor ou, sem ele, de `AI_SYSTEM_PROMPT` (campo `ai.systemPrompt` de `src/config/index.js`), e entra antes da personalidade.
- **Dica:** Se você alterar as regras de formatação (como permitir emojis), lembre-se de que isso pode aumentar o consumo de tokens e mudar o "tom" das conversas.

---

## 📡 5. Feeds de Presença (Rich Presence Monitorado)

O bot pode monitorar a atividade de usuários específicos no Discord (jogando, ouvindo música, em live) e refletir isso no **status próprio do bot** — por exemplo: *"Watching [usuário] jogando Elden Ring"*.

**Arquivos envolvidos:**
- `src/data/watchedUsers.json` — lista de usuários a monitorar (userId, label, prioridade).
- `src/data/presenceEvents.json` — templates de texto por tipo de evento (streaming, playing, listening).
- `src/data/presence.json` — ciclo normal de status do bot (quando nenhum evento monitorado está ativo).
- `src/utils/watchedPresence.js` — lógica de detecção e resolução de templates.
- `src/utils/activity.js` — ciclo normal + timer de checagem (a cada 30s).

### Pré-requisitos manuais (não configurável por código)

O Discord só envia os eventos de presença do bot se as seguintes condições estiverem satisfeitas:

#### A) Privileged Gateway Intents (Developer Portal)
1. Acesse o [Discord Developer Portal](https://discord.com/developers/applications).
2. Selecione seu aplicativo → **Bot** → role até *Privileged Gateway Intents*.
3. Ative:
   - ✅ **Presence Intent**
   - ✅ **Server Members Intent**
4. Clique em **Save Changes**.
5. Reinicie o bot após ativar.

> **Nota:** Sem esses intents, o `member.presence` de todos os membros será `null`/`undefined` — o bot não tem como ver quem está jogando ou ouvindo música.

#### B) Atividade de Status (conta de cada usuário monitorado)
Cada usuário cuja presença será monitorada precisa ter:
1. Abrir Discord → ⚙️ **Configurações** (ícone de engrenagem).
2. **Privacidade e Segurança** → role até *Atividade de Status*.
3. Ativar **"Exibir atividade atual como mensagem de status"**.

> **Importante:** Isso é por **conta**. Se o usuário desativar essa opção, o bot não conseguirá ver suas atividades mesmo com os intents ligados.

### Configuração de `watchedUsers.json`

```json
{
  "_comentario": "Lista de pessoas cuja presença o bot monitora.",
  "users": [
    {
      "userId": "1234567890123456789",   // ← seu ID de usuário Discord real (não @)
      "label": "Yui",
      "priority": 1,
      "preferGuildId": null
    }
  ]
}
```

- **`userId`**: ID numérico do Discord (clique com botão direito no perfil → *Copiar ID de Usuário* — requer "Modo Desenvolvedor" ativado).
- **`label`**: Nome amigável que aparece no template (ex: *"Watching Yui jogando Valorant"*).
- **`priority`**: Menor = mais importante (desempata se dois usuários estão ativos ao mesmo tempo).
- **`preferGuildId`**: Opcional — ID de um servidor específico para agilizar a busca do membro.

### Como funciona o fluxo

1. A cada 30 segundos, `activity.js` → `runEventCheck()` chama `checkWatchedUsers()`.
2. `checkWatchedUsers()` percorre `watchedUsers.json` por prioridade e busca a presença de cada um via `resolveMember()`.
3. Se encontrar um evento (streaming, jogando, ouvindo), `resolveEventPresence()` aplica o template de `presenceEvents.json` no status do bot.
4. Se nenhum evento for detectado por 3 ciclos consecutivos, o bot retoma o ciclo normal de `presence.json`.

### Presença viva (opcional, `YUI_PRESENCA_VIVA=ativo`)

Com a chave ligada, o status também acompanha o que acontece de verdade: vídeo novo e live dos canais que o dono põe na lista pelo chat ("Yui, coloca o canal do Fulano no seu status <link>", "tira o Fulano do seu status", "quem está no seu status?"), mais o canal do dono, as lives da Twitch pelo monitor que já existe e os canais que os servidores já seguem pelos eventos do avisador de YouTube (`live_started`, `live_ended` e `video`; sem leitura nova e nunca os canais internos dos amigos). A lista do chat é lida pelo feed público, que não gasta cota; o mesmo vídeo vindo das duas fontes é um acontecimento só. A frase de cada acontecimento é escrita pela IA e validada por código (modelo fixo de reserva), e quando nada acontece a IA escreve frases a cada 3 h a partir de fatos públicos. Prioridade: live, pessoa acompanhada, rádio, vídeo novo (90 min), frases pensadas, `presence.json`. Desligada (padrão), nada disso roda. Detalhes em `ENVIRONMENT.md` (`YUI_PRESENCA_VIVA`, `YUI_PRESENCA_VIVA_MIN`).

---

## 💡 Dicas de Desenvolvimento

- 💡 **Logs de Pensamento (Thought Trace):** Observe o console. A Yui imprime o `"thought"` da IA antes de cada ação de ferramenta. Se ela estiver "alucinando", ajuste a descrição da ferramenta no JSON.
- 💡 **Permissions:** Ao criar ferramentas que deletam mensagens ou gerenciam cargos, certifique-se de que o Bot tem essas permissões no Discord, caso contrário, a `discord.js` lançará um erro de `Missing Permissions`.
- 💡 **Sanitização de JSON:** Sempre passe as saídas da IA por um filtro de `JSON.parse` se você estiver pedindo logs estruturados, pois modelos menores podem "vazar" chaves como `{"resposta": "..."}` no meio do texto.
- 💡 **Comentários Internos (Internal Comments):** O bot usa chamadas recursivas (`isInternalComment: true`) para gerar falas naturais após o uso de ferramentas, garantindo que a IA sempre tenha uma "voz" humana após processar dados brutos.
- 💡 **Isolamento de Erros:** Sempre use `try-catch` em volta de novas ferramentas. Uma ferramenta mal implementada pode derrubar todo o processo do bot se não for tratada.

---
[🏠 Voltar ao Menu Principal](../README.md)
