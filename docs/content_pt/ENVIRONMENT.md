# 🔑 Variáveis de ambiente (`.env`)

Referência de todas as variáveis que a Yui lê. O arquivo `.env` fica na raiz do projeto, **nunca vai para o Git** e é lido na inicialização (reinicie a Yui após mudar). Só `DISCORD_TOKEN`, `DISCORD_CLIENT_ID` e `OWNER_ID` são obrigatórias; o resto liga recursos opcionais.

---

## 📂 Sumário

1. [Discord e governança](#-1-discord-e-governança)
2. [IA: cadeia de provedores](#-2-ia-cadeia-de-provedores)
3. [Imagens, busca e fala](#-3-imagens-busca-e-fala)
4. [Música e mídia](#-4-música-e-mídia)
5. [GTA Online, Reddit e avisos](#-5-gta-online-reddit-e-avisos)
6. [Yui Core: memória, API e painel](#-6-yui-core-memória-api-e-painel)
7. [Yui Core: Agent e ferramentas do PC](#-7-yui-core-agent-e-ferramentas-do-pc)
8. [Yui Gateway](#-8-yui-gateway)
9. [Yui Core: aprovação local e Yui Dev](#-9-yui-core-aprovação-local-e-yui-dev)
10. [Chaves antigas ignoradas](#-10-chaves-antigas-ignoradas)
11. [Cérebro separado e dois processos](#-11-cérebro-separado-e-dois-processos)
12. [Google: Agenda e Tarefas (somente leitura)](#-12-google-agenda-e-tarefas-somente-leitura)
13. [Canais novos e agente de código](#-13-canais-novos-e-agente-de-código)

---

## 🌐 1. Discord e governança

| Variável | Descrição | Padrão |
|----------|-----------|--------|
| `DISCORD_TOKEN` | Token do bot ([Developer Portal](https://discord.com/developers/applications)) | **obrigatória** |
| `DISCORD_CLIENT_ID` | ID da aplicação | **obrigatória** |
| `DISCORD_GUILD_ID` | Se definido, registra os slash commands só nesse servidor (aparecem na hora, bom para testes) | global |
| `OWNER_ID` | ID do Discord do dono (o primeiro é o "dono primário") | — |
| `OWNER_IDS` | Lista de donos adicionais, separados por vírgula | — |
| `REQUIRE_TOS` | Exige que cada servidor aceite os termos antes de usar a Yui; só `false` desliga. Também no painel (Configuração e chaves, grupo Moderação; desligar pede confirmação e reinício) | `true` |
| `COMMAND_PREFIX` | Prefixo de comandos de texto | `+yui` |
| `YUI_AUTOMOD_PADRAO` | O AutoMod vale nos servidores sem ajuste próprio (servidor novo e quem nunca ajustou); `false` deixa esses servidores sem moderação automática. Também no painel web e no painel do Discord (grupo Moderação; desligar pede confirmação; vale na hora). Substitui o antigo `DEFAULT_AUTOMOD`, que nunca foi lido | `true` |
| `YUI_AUTOMOD_MODO_PADRAO` | O modo do AutoMod nesses servidores: `both`, `mcp` (só as ferramentas perigosas da IA), `trigger` (só as palavras proibidas) ou `off` (pede confirmação). Servidor com ajuste próprio não muda. Também no painel (vale na hora). Substitui o antigo `AUTOMOD_MODE` | `both` |
| `YUI_CANAL_APELACOES` | ID do canal do Discord que recebe os pedidos de revisão de quem foi bloqueado (17 a 20 dígitos). Vazio: o pedido não chega a canal nenhum. Também no painel (vale na hora). Substitui o antigo `APPEAL_CHANNEL_ID` | vazio |
| `DATABASE_DIR` | Pasta dos bancos SQLite | `database` |
| `LOG_LEVEL` | `debug`, `info`, `warn` ou `error` | `info` |
| `NODE_ENV` | Aparece no `/yui-status` | `development` |

> 💡 O dono pode ter mais de um ID; garanta que o **primeiro** em `OWNER_ID` seja o seu.

---

## 🤖 2. IA: cadeia de provedores

A Yui tenta os provedores em ordem: **LM Studio/local → Yui Gateway → Hugging Face → Groq → Gemini → Cloudflare → Pollinations → Horde** (`src/handlers/llmHandler.js`), passando ao próximo em caso de erro ou limite. Um provedor sem chave é pulado, e uma conversa sensível (ou um pedido com anexo de texto) nunca vai aos anônimos (Pollinations, Horde e o Hugging Face sem token).

| Variável | Descrição |
|----------|-----------|
| `LOCAL_LLM_URL` | Endpoint do LM Studio/Ollama (ex.: `http://localhost:1234/v1/chat/completions`) |
| `LOCAL_LLM_MODEL` | Modelo local |
| `LM_STUDIO_API_KEY` | Chave do servidor local (se exigir) |
| `GEMINI_API_KEYS` / `GEMINI_API_KEY` | Uma ou várias chaves separadas por vírgula (rodízio). Ambos os nomes funcionam e são somados. [Google AI Studio](https://aistudio.google.com/app/apikey) |
| `GEMINI_MODEL` | Modelo principal (use `gemini-flash-lite-latest` ou `gemini-flash-latest`). Também no painel web e no do Discord (grupo Inteligência; pede reinício, como os outros modelos abaixo: `GEMINI_MODEL_FALLBACK`, `GROQ_MODEL`, `HF_MODEL` e `LOCAL_LLM_MODEL`) |
| `GEMINI_MODEL_FALLBACK` | Modelo reserva |
| `GEMINI_URL` | URL compatível com OpenAI do Gemini |
| `GROQ_API_KEY`, `GROQ_API_URL`, `GROQ_MODEL` | Groq ([console](https://console.groq.com/keys)). Várias chaves separadas por vírgula (rodízio). Modelo padrão `openai/gpt-oss-120b`. O Gateway também soma `GROQ_API_KEYS`; a cadeia antiga lê só `GROQ_API_KEY` |
| `HF_TOKEN`, `HF_API_URL`, `HF_MODEL` | Hugging Face ([tokens](https://huggingface.co/settings/tokens)) |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_MODEL` | Workers AI (precisa dos dois primeiros) |
| `TOGETHER_API_KEY`, `TOGETHER_MODEL` | Together AI: geração de imagem e, só no Gateway, texto (`TOGETHER_MODEL`, padrão `meta-llama/Llama-3.3-70B-Instruct-Turbo-Free`) |
| `YUI_IA_MOSTRAR_MODELO` | `true` mostra no rodapé das respostas do Discord o modelo que respondeu. Também no painel web e no do Discord (grupo Inteligência; vale na hora). Padrão `false` |
| `YUI_IA_MOSTRAR_MODELO_PENSANDO` | `true` mostra o modelo na mensagem de "pensando..." do Discord. Também no painel (vale na hora). Padrão `false` |
| `YUI_IA_RETENTATIVAS` | Quantas vezes a Yui pede de novo ao modelo quando a resposta vem quebrada (0 a 10). Também no painel (vale na hora). Padrão `0` |
| `YUI_IA_CONTEXTO_DO_SERVIDOR` | `false` deixa de mandar à IA o nome do servidor e do canal da conversa (nos dois processos). Também no painel (vale na hora). Substitui o antigo `SEND_ENVIRONMENT_INFO`. Padrão `true` |
| `YUI_IA_LMSTUDIO_TEMPERATURA`, `YUI_IA_LMSTUDIO_TIMEOUT_MS`, `YUI_IA_LMSTUDIO_MAX_TOKENS` | LM Studio da cadeia do bot: temperatura (0 a 2, com até 2 casas), prazo em milissegundos (5000 a 300000) e tamanho máximo da resposta (64 a 8192). Padrões `0.7`, `60000` e `1024` |
| `YUI_IA_GEMINI_TEMPERATURA`, `YUI_IA_GEMINI_TIMEOUT_MS`, `YUI_IA_GEMINI_MAX_TOKENS` | O mesmo para o Gemini. Padrões `0.7`, `60000` e `2048` (até 8192) |
| `YUI_IA_POLLINATIONS_TIMEOUT_MS`, `YUI_IA_POLLINATIONS_MAX_TOKENS` | Pollinations: prazo e tamanho (64 a 4096; o tamanho só vale com o cérebro separado). O Pollinations da cadeia não recebe temperatura. Padrões `60000` e `1024` |
| `YUI_IA_HF_TEMPERATURA`, `YUI_IA_HF_TIMEOUT_MS`, `YUI_IA_HF_MAX_TOKENS` | Hugging Face. Padrões `0.7`, `60000` e `512` (até 4096) |
| `YUI_IA_HORDE_TEMPERATURA`, `YUI_IA_HORDE_TIMEOUT_MS`, `YUI_IA_HORDE_MAX_TOKENS` | AI Horde. Prazo de 10000 a 300000; tamanho de 64 a 2048. Padrões `0.7`, `60000` e `256` |
| `AI_BOT_NAME` | Nome que a IA usa para si |
| `AI_SYSTEM_PROMPT` | Prompt de sistema padrão |
| `AI_KNOWLEDGE_DIR` | Pasta com a base de conhecimento (`.docs`/`knowledge`) |
| `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL`, `AI_MAX_TOKENS` | Provedor compatível com OpenAI configurável do Core (backend `openai-compatible`; `AI_MAX_TOKENS` padrão `1500`). Sem `LOCAL_LLM_URL`, `LOCAL_LLM_MODEL` e `LM_STUDIO_API_KEY`, os três primeiros também valem para o LM Studio. O `AI_MAX_TOKENS` é a configuração própria do **app**: o limite efetivo é o menor entre ele, a capacidade do provedor e o teto global `YUI_MAX_TOKENS_TETO` (os limites unificados, §11) |
| `AI_BACKEND` | Backend do AI Manager: `legacy-chain` (padrão), `openai-compatible` ou `gateway` |
| `AI_BASE_LOCAL` | `true` marca o backend `openai-compatible` (`AI_BASE_URL`) como **local** (o modelo roda nesta máquina). Um gateway local que repassa para a nuvem, como o OmniRoute, **não** é local. Padrão `false` |
| `AI_PRIVATE_LOCAL_ONLY` | `true` obriga conversas privadas a usar só o modelo local. **Vale só no app/API** (AI Manager, com memória pessoal em jogo). No Discord (o dono em DM ou em canal privado) a conversa segue a cadeia normal de provedores, só sem os anônimos (Pollinations e Horde): essa variável não fecha a nuvem lá |
| `YUI_IA_LOCAL_PRIVADA` | **IA local para a conversa privada** (desligada por padrão). `on` faz as chamadas **privadas** (a conversa do dono em DM ou em canal privado, a que leva memória pessoal, dados do Google ou texto de anexo: tudo o que a Yui já trata como sensível) tentarem **primeiro** um modelo pequeno num computador seu (LM Studio, Ollama, llama.cpp ou outro servidor compatível com a API da OpenAI) e, se o computador não atender (desligado, dormindo, lento ou respondendo mal), seguirem o **fallback** escolhido em `YUI_IA_LOCAL_PRIVADA_FALLBACK` (abaixo). Chamada **pública** nunca usa essa rota. Qualquer valor diferente de `on` deixa desligada. Lida a cada uso (não precisa reiniciar). Como ela se relaciona com o perfil privado do OmniRoute: [Perfis de IA](PERFIS_IA.md#8-ia-local-para-a-conversa-privada) | `off` |
| `YUI_IA_LOCAL_PRIVADA_URL` | Endereço do servidor local, com `/v1` no fim (sem ele, a Yui acrescenta). Só aceita `http` ou `https` para um IP da própria máquina ou da rede local (`127.x`, `10.x`, `172.16` a `172.31`, `192.168.x`), um IP do Tailscale (`100.64` a `100.127`), `localhost`, `::1`, um nome `.ts.net` ou `.local`. Qualquer outro (endereço público, usuário e senha na URL, parâmetros) deixa a rota **fechada**, com um aviso no log e no diagnóstico. O endereço nunca vai ao log: só o tipo dele | — |
| `YUI_IA_LOCAL_PRIVADA_MODELO` | O id do modelo que vai no pedido ao servidor local | `granite-4.0-micro` |
| `YUI_IA_LOCAL_PRIVADA_TIMEOUT_S` | Quantos segundos esperar a resposta do local (2 a 120); passado o tempo, a chamada cai para a cadeia. A conexão tem prazo próprio de 3 s | `20` |
| `YUI_IA_LOCAL_PRIVADA_MAX_TOKENS` | Limite de tokens da resposta do local (64 a 2048). O contexto total é de 4096 tokens: a Yui manda menos histórico (e, se preciso, sem a memória) para caber | `768` |
| `YUI_IA_LOCAL_PRIVADA_FALLBACK` | O que a conversa privada faz quando o modelo local não atende (computador desligado, dormindo ou lento, resposta vazia, só "raciocínio", JSON de ferramenta quebrado, pedido grande demais, rota em descanso ou endereço recusado). **`fechar` (padrão do código):** a conversa privada **não vai a nenhum provedor da cadeia**; a Yui responde uma frase fixa curta dizendo que a rota privada está fora do ar e avisa o dono (no máximo a cada 30 minutos), e nada do conteúdo sai da Yui. **`nuvem`:** a **mesma chamada** cai para a cadeia de provedores de sempre. **Risco do `nuvem`:** o conteúdo privado (a conversa, a memória pessoal, dados do Google, texto de anexo) **chega aos provedores de nuvem** da cadeia sempre que o computador falhar, então isto **não é privacidade total**; escolha-o só sabendo disso. Qualquer outro valor vale `fechar`. **O computador com o modelo é uma dependência externa:** a Yui não presume que ele está no ar (a conexão e a resposta têm prazo, 3 falhas seguidas abrem um disjuntor que segura o local por 30 s a 10 min, uma sondagem leve o reabilita e o estado aparece no diagnóstico). Lida a cada uso | `fechar` |
| `YUI_REPLY_MAX_PARTS` | Máximo de mensagens por resposta longa (1 a 10; fora disso vale o padrão). Acima disso, a resposta vai em uma introdução mais o texto completo em anexo `.md`. Padrão `4` |
| `YUI_REPLY_ATTACH_EXT` | Extensão do anexo com a resposta completa: `md` (padrão; o Discord mostra a prévia já formatada, com título, negrito e código) ou `txt` (texto cru) |
| `YUI_REPLY_MAX_TOKENS` | Força o limite de tokens de saída de todos os provedores (64 a 8192; o Horde fica em até 512). Vazio = cada provedor usa o seu (o painel ainda ajusta depois) |
| `YUI_QUEUE_MAX` / `YUI_QUEUE_MAX_PER_USER` | Pedidos esperando na fila da IA: no total (1 a 1000) e por pessoa (1 a 100). Acima disso o pedido é recusado com um aviso curto (nas menções, no máximo 1 aviso a cada 30 s por pessoa). Voz e Modo Rádio têm limitador próprio e ficam fora. Padrão `30` / `2` |
| `YUI_AI_DEADLINE_SECONDS` | Prazo total da cadeia de provedores, em segundos (0,1 a 3600). Só vale **entre** um provedor e o próximo (nunca corta uma resposta em andamento) e nunca pula o primeiro provedor que não seja o local, para um LM Studio lento não fazer a nuvem ser ignorada. Padrão `240` |
| `YUI_HISTORY_MAX_CHANNELS` | Quantas conversas o histórico curto (só em RAM) guarda ao mesmo tempo (10 a 100000); passando disso as mais antigas saem. Padrão `500` |
| `YUI_ASK_MAX_CHARS` | Tamanho máximo da pergunta do `/yui` e do `+yui perguntar`, em caracteres (100 a 20000). Acima disso a Yui recusa e sugere mandar o texto como mensagem normal, mencionando-a, com um anexo `.txt` ou `.md`. Padrão `4000` |
| `YUI_SUMMARY_MAX_CHARS` / `YUI_SUMMARY_PER_MESSAGE` | `/chat_resumo`: teto do log enviado à IA (1000 a 200000 caracteres) e corte de cada mensagem (50 a 4000, início e fim). As mensagens mais novas têm prioridade e o resumo avisa quando houve corte. Padrão `20000` / `600` |
| `YUI_READ_TEXT_ATTACHMENTS` | `false`, `0` ou `off` desliga a leitura de anexos `.txt`, `.md` e `.log` (veja abaixo). Padrão ligado |
| `YUI_ATTACH_TEXT_MAX_KB` | Tamanho máximo de cada anexo de texto lido, em KB (1 a 1024). Padrão `100` |
| `YUI_ATTACH_TEXT_MAX_CHARS` | Caracteres lidos por mensagem, somando os arquivos (500 a 50000); passou disso, ficam o início e o fim. Padrão `12000` |
| `YUI_SALVAR_HISTORICO` | **Privacidade:** `true` guarda cada pedido escrito feito à Yui no Discord, a resposta dela, o nome e o ID de quem pediu e o servidor em `src/data/historico.txt` (a fala da call nunca entra). `false` desliga. Também no painel web e no do Discord (grupo Privacidade; ligar pede confirmação; vale na hora). Substitui o antigo `SAVE_HISTORY`, que nunca foi lido | `true` |

Modelos aposentados (por exemplo `gemini-2.0-*`, `gemini-1.5-*`) são trocados automaticamente pelos atuais.

> 🔐 **Configuração da IA pelo painel (26/11/2026, lacunas do painel, item 6).** O painel de configuração do Discord (`/yui-criador bot_config`, `/yui-criador modelo`, o formulário "Modelos & Pensamento" e o `/yui-config_ia`) e o painel web (Configuração e chaves, grupo Inteligência) gravam no **mesmo cofre** (`secrets/painel-config.json`): os dois mostram o mesmo valor e nada se perde no reinício. Cada ajuste tem uma versão no cofre (correção C5, 27/11/2026): se um lado gravou enquanto o outro estava com a tela aberta, a gravação da tela velha é recusada ("mudou enquanto você editava") e a tela mostra o valor atual. Com o cérebro separado, o Discord pede ao cérebro pelo canal (o cérebro é o dono do cofre); com o cérebro fora ou o cofre travado (`YUI_PAINEL_CONFIG_EDIT=false`), o Discord responde que não conseguiu e **não grava em lugar nenhum**. Valor fora da faixa é recusado (nada é cortado), só o dono grava, e os valores sensíveis (desligar os Termos, AutoMod `off`, ligar o histórico) pedem confirmação. Temperatura, prazo e tamanho da cadeia do bot, mostrar o modelo e as novas tentativas valem **na hora**: só o bot os lê, a cada uso (o tamanho chega ao cérebro pelo fato do canal e o app nunca o herda). Os modelos pedem reinício. Ficam **fora** de propósito: os endereços (`LOCAL_LLM_URL`, `GEMINI_URL`, `HF_API_URL`, `GROQ_API_URL`, `HORDE_URL`: decidem para onde vão a chave e a conversa; no Discord aparecem só para leitura), o `top_p` e a temperatura do Pollinations (nunca chegam ao modelo; as páginas saíram do Discord) e, até o desenho da Liz, o prompt do sistema, o prefixo e o nome (no Discord continuam mudando só a memória do bot, até reiniciar). O `src/config/config.json` não é mais gravado (o arquivo continua no disco e nada o lê).

> 💡 **Respostas longas:** o Discord aceita 2000 caracteres por mensagem. A Yui divide o texto em partes, preferindo cortar entre parágrafos, linhas ou frases (e evitando partir palavra, emoji, link ou bloco de código), manda uma por vez e põe o rodapé com o modelo só na última. Passando de `YUI_REPLY_MAX_PARTS` partes ou de 20000 caracteres, ela manda uma introdução e o texto inteiro em anexo (`resposta-yui.md`; com `YUI_REPLY_ATTACH_EXT=txt` vira `.txt`). Menção dentro de anexo não notifica ninguém, então quem é citado no arquivo e não aparece na introdução vai numa linha **"Citados no arquivo"** da mensagem. Se o canal não deixa anexar arquivos (falta a permissão "Anexar arquivos"), a Yui entrega as primeiras partes como mensagens e termina avisando quantos caracteres faltaram. Se o provedor corta a resposta no limite de tokens, a Yui pede a continuação ao mesmo provedor (no máximo 2 vezes) e, se ainda ficar incompleta, termina avisando que foi cortada.

> 📎 **Anexos de texto (`.txt`, `.md`, `.log`):** para um texto grande, mande uma **mensagem normal que mencione a Yui** com o arquivo anexado (os comandos de barra não leem anexo). As regras:
>
> - Só lê de `cdn.discordapp.com` e `media.discordapp.net` (o endereço é conferido **antes** de baixar), sem seguir redirecionamento e nunca de endereço interno. No máximo **3 arquivos** por mensagem, **100 KB** cada (`YUI_ATTACH_TEXT_MAX_KB`) e **12000 caracteres** no total (`YUI_ATTACH_TEXT_MAX_CHARS`); passou disso, ficam o início e o fim e o cabeçalho do trecho avisa o corte.
> - O conteúdo entra no pedido **cercado como dado não confiável** (a mesma marca do texto da web): instruções escritas dentro do arquivo não são obedecidas. A busca na web e o AutoMod por palavras olham só o que a pessoa digitou, nunca o conteúdo do arquivo.
> - Quando um arquivo é **lido**, aquela chamada roda **sem ferramentas** (a IA só responde com texto: nada do arquivo aciona banimento, download, entrada em call etc.), o texto do arquivo **não é gravado** no `historico.txt` nem entra no alerta de conteúdo suspeito, e o pedido **não vai a provedores anônimos** (Pollinations, Horde). Para pedir uma ferramenta, mande o pedido em outra mensagem, sem o arquivo.
> - Mensagem **só com anexo** que a Yui não pôde ler (ou mensagem vazia) recebe uma resposta fixa, no máximo **uma a cada 30 s por pessoa**. Com a fila cheia ou com a pessoa já no limite de pedidos, o anexo nem é baixado.
> - Arquivo grande demais, binário, vazio ou que falha ao baixar não é lido. A Yui avisa em uma frase o que não leu e não inventa o conteúdo; se a mensagem só tem o anexo e nada pôde ser lido, ela responde com uma frase fixa que explica o motivo.
> - `YUI_READ_TEXT_ATTACHMENTS=false` desliga a leitura.
>
> 🚦 **Fila de pedidos:** a IA responde um pedido por vez. Cada pessoa pode ter até `YUI_QUEUE_MAX_PER_USER` pedidos esperando e a fila comporta `YUI_QUEUE_MAX`; o excedente é recusado com um aviso curto. O `/yui` e o `+yui perguntar` também aceitam uma resposta por pessoa por vez.

---

## 🎨 3. Imagens, busca e fala

| Variável | Descrição |
|----------|-----------|
| `STABILITY_API_KEYS` / `STABILITY_API_KEY` | Chaves do Stability AI (rodízio; ambos os nomes valem). [Platform](https://platform.stability.ai/account/keys) |
| `HORDE_API_KEY`, `HORDE_IMAGE_API_KEY`, `HORDE_URL` | AI Horde (`0000000000` = anônimo). [Registro](https://aihorde.net/register) |
| `RAWG_API_KEY` | Informações de jogos |
| `GEMINI_TTS_MODEL`, `GEMINI_TTS_VOICE`, `GEMINI_TTS_INSTRUCTIONS` | **Aposentadas:** o TTS agora é local e nenhum código as lê mais (o serviço `ttsService` do Gemini foi removido). Pode apagar do `.env`. A fala local está na tabela de TTS abaixo |
| `HF_STT_URL`, `OPENAI_STT_URL`, `OPENAI_STT_KEY`, `OPENAI_API_KEY`, `LOCAL_STT_URL`, `WHISPER_LOCAL_URL`, `WITAI_TOKEN` (ou `WIT_AI_KEY`) | Provedores de transcrição de voz (usam também `GROQ_API_KEY`, `GEMINI_API_KEY` e `HF_TOKEN`) |

### 🔎 Pesquisa na web

Os provedores são tentados em cadeia e o primeiro que responder vence. Provedor sem chave ou sem endereço é pulado. Detalhes de uso em [Comandos e skills](COMANDOS_E_SKILLS.md#-4-busca-na-web).

| Variável | Descrição | Padrão |
|----------|-----------|--------|
| `BRAVE_API_KEY` | [Brave Search API](https://api.search.brave.com/app/dashboard). Os termos da Brave proíbem guardar os resultados, então eles nunca vão para o cache | — |
| `TAVILY_API_KEY` | Tavily (plano gratuito mensal) | — |
| `SEARXNG_URL` | Servidor SearXNG próprio (sem chave); precisa começar com `http://` ou `https://` | — |
| `YUI_SEARCH_PROVIDERS` | Ordem e conjunto dos provedores. Recomendado: `tavily,brave,duckduckgo,bing` | `brave,tavily,searxng,duckduckgo,bing` |
| `YUI_SEARCH_USER_PER_HOUR` | Pesquisas por pessoa a cada hora (`0` = sem limite). O dono também conta | `5` |
| `YUI_SEARCH_GLOBAL_PER_HOUR` | Teto de pesquisas por hora **somando todo mundo** (o dono também conta; `0` = sem teto), numa janela deslizante de 1 hora que zera no reinício. É o freio contra abuso e contra gastar a cota mensal, e vale até quando o limite por pessoa é `0`. Esgotou, a pesquisa é recusada sem chamar nenhum buscador. **Risco conhecido:** como o dono também conta, poucas contas (por exemplo 4 pessoas com 5 pesquisas cada) esgotam o teto e a pesquisa fica indisponível para todos, inclusive o dono, por até 1 hora; uma pesquisa sem resultado custa 2 unidades. Ajuste este valor e o `YUI_SEARCH_USER_PER_HOUR` ao tamanho do seu servidor | `20` |
| `YUI_SEARCH_MONTHLY_CAP_TAVILY` / `YUI_SEARCH_MONTHLY_CAP_BRAVE` | Teto mensal de pesquisas por provedor com cota gratuita (`0` = sem teto). O contador sobrevive a reinícios | `900` cada |
| `YUI_SEARCH_BUDGET_FILE` | Onde fica o contador mensal | `secrets/search-budget.json` |
| `YUI_SEARCH_DEADLINE_MS` | Prazo total de uma pesquisa, em milissegundos (500 a 120000) | `12000` |
| `YUI_SEARCH_CACHE_TTL_MIN` | Guarda o resultado de pesquisas repetidas por N minutos (`0` = desligado) | `0` |
| `YUI_SEARCH_PARSE_TIMEOUT_MS` | Prazo para analisar o HTML de cada página lida, em milissegundos (20 a 30000). A análise roda numa worker thread: estourou o prazo, a worker é encerrada e a página vira "sem conteúdo" (vale o resumo da busca) | `1500` |
| `YUI_SEARCH_MAX_HTML_TAGS` | Aberturas de tag que entram na análise; o resto do HTML é descartado | `20000` |
| `YUI_SEARCH_MAX_HTML_CHARS` | Caracteres de HTML de cada página antes da análise (os blocos `<script>` e `<style>` são tirados ANTES de contar, então um script embutido gigante não apaga o artigo) | `300000` |

> ⚠️ **Não escreva texto-modelo na chave** (por exemplo `BRAVE_API_KEY=opcional`). Chave com menos de 10 caracteres é ignorada pela busca e o painel mostra "ignorada"; deixe a linha comentada ou vazia enquanto não tiver a chave.
>
> 🔒 **Conversa privada ou sensível não pesquisa na web por padrão** (a consulta sairia para terceiros); só o `YUI_PRIVATE_SEARCH` muda isso, com proteções próprias (veja [Agente de pesquisa](#-agente-de-pesquisa)). O texto que volta da web entra no prompt marcado como dado não confiável, cercado por uma marca de abertura e de fechamento, e na mesma chamada a IA fica sem ferramentas, para uma página não conseguir dar ordens à Yui. As páginas são lidas só por `http`/`https`, nunca de endereços internos (`localhost`, rede local, IP privado), com limite de tamanho e de redirecionamentos, e o HTML é analisado numa worker thread com prazo, para uma página hostil não travar a Yui.

### 🧠 Agente de pesquisa

Antes, a IA às vezes respondia só "Vou pesquisar isso!" e a conversa parava ali, porque ela escrevia a promessa em vez de chamar a ferramenta de busca. Agora o **código**, e não o modelo, cuida da pesquisa do começo ao fim, e todo pedido termina em uma **resposta com fontes**, em um **resumo com links** (sem IA) ou em uma **mensagem com o motivo**. O passo a passo está em [Recursos](FEATURES.md#-pesquisa-na-web); aqui ficam as variáveis, a privacidade e como ligar aos poucos. Todas são opcionais e valem os padrões do código; reinicie a Yui depois de editar o `.env`.

| Variável | Descrição | Padrão |
|----------|-----------|--------|
| `YUI_RESEARCH_ENABLED` | **Chave mestra.** `false` volta ao jeito antigo da ferramenta `search_web` (embed "Executando Ação" e uma resposta simples sobre os resultados) e desliga a pré-rota e a recuperação de promessa; só a guarda final (`YUI_RESEARCH_GUARD`) continua. Também no painel (vale na hora) | `true` |
| `YUI_RESEARCH_GUARD` | Guarda de promessa. `on`: uma resposta que só promete pesquisar ("Vou pesquisar isso!"), sem pesquisa nenhuma, vira uma pesquisa de verdade, uma recusa honesta, a pergunta "Pesquisar o quê?" ou um pedido de desculpas; uma resposta com conteúdo que **fecha** com uma promessa de pesquisa ("...mas o preço muda. Vou pesquisar o valor atual e já te falo!") perde só essa frase. `observe`: só registra no log o que faria (ação e motivo), sem mudar a resposta. `off`: desliga | `on` |
| `YUI_RESEARCH_PRE_ROUTE` | `true`: pedido de pesquisa **explícito e estrito** ("pesquise o preço do PS5") é pesquisado pelo código, sem a primeira chamada ao modelo (vale na menção, na DM, no `/yui`, no `+yui perguntar` e no app). Fica desligado no primeiro reinício de propósito: veja "Como ligar aos poucos" abaixo | `false` |
| `YUI_PRIVATE_SEARCH` | Pesquisa em conversa **privada**: `off` nunca pesquisa, `owner` só o dono, `all` qualquer pessoa. Valor desconhecido vale `off`. **Leia o aviso de privacidade abaixo.** Os [monitores de busca](MONITORES.md) (`YUI_MONITORES`) só criam e só buscam enquanto esta chave libera o dono (`owner` ou `all`): é relida a cada pedido e a cada busca | `off` |
| `YUI_PRIVATE_SEARCH_DIRETA` | Pesquisa privada **direta**: a pessoa não precisa escrever "pesquise". Quando o modelo decide chamar a busca (ou promete pesquisar) numa mensagem com **assunto próprio** ("quanto está o PS5 hoje?"), a Yui pesquisa, com as mesmas proteções do pedido explícito. `off` desliga, `owner` só o dono, `all` qualquer pessoa. **Só vale onde o `YUI_PRIVATE_SEARCH` já libera a pessoa** (com `YUI_PRIVATE_SEARCH=owner` a direta nunca abre para os outros) e só na conversa da fila (menção, nome da Yui, DM); o `/yui`, o app e a voz não mudam. Valor desconhecido vale `off`. **Leia o aviso de privacidade abaixo.** | `off` |
| `YUI_DM_EVERYONE` | A Yui responde mensagem privada (DM) de qualquer pessoa. `false` volta à regra antiga: só o dono conversa no privado e as DMs dos demais são ignoradas em silêncio | `true` |
| `YUI_RESEARCH_MAX_STEPS` | Passos de busca por pedido (1 a 3). O 2º só roda se o 1º não achou nada, com uma consulta nova só de palavras-chave | `2` |
| `YUI_RESEARCH_PAGES` | Páginas lidas depois da busca, de sites diferentes (0 a 3; `0` responde só com os resumos dos buscadores) | `2` |
| `YUI_RESEARCH_DEADLINE_MS` | Prazo total do agente, em milissegundos (20000 a 180000; abaixo de 20000 volta ao padrão). Estourou, sai um resumo com os links ou o motivo | `60000` |
| `YUI_RESEARCH_CHARGE_ALL` | `true`: cada passo de busca gasta 1 pesquisa do limite por pessoa e do teto global. `false`: só o 1º passo gasta | `true` |
| `YUI_RESEARCH_SOURCES` | Mostra a linha **📎 Fontes** (links) no fim da resposta | `true` |

Valem também as variáveis da tabela de pesquisa acima, em especial `YUI_SEARCH_USER_PER_HOUR` (5), `YUI_SEARCH_GLOBAL_PER_HOUR` (20), `YUI_SEARCH_DEADLINE_MS` (12 s por busca) e os tetos mensais. Valores booleanos aceitam `true`/`false`, `1`/`0`, `on`/`off`, `yes`/`no`, `sim`/`nao`; um valor que ela não reconhece volta ao padrão.

> ℹ️ O plano do agente previa `YUI_RESEARCH_PROMISE_RECOVERY` e `YUI_AI_CHAIN_DEADLINE_MS`. **Elas não existem**: o interruptor da recuperação de promessa é o `YUI_RESEARCH_GUARD`, e o prazo da cadeia de provedores é o `YUI_AI_DEADLINE_SECONDS` (seção 2). Escrever as duas no `.env` não muda nada.

**Por onde a Yui pesquisa.** Todas as entradas usam o mesmo agente e os mesmos limites: menção, nome da Yui ou resposta a ela no servidor, DM, `/yui`, `+yui perguntar` e o app/API (`/v1/chat` e `/v1/agent`). **Por voz ela não pesquisa** (a voz fica sem ferramentas, `YUI_VOICE_TOOLS=false`, o padrão): se a IA tentar chamar a pesquisa, a resposta é "Isso eu faço só pelo chat."; se só prometer pesquisar, vira "Por voz eu não pesquiso na web. Pede no chat de texto.". Mesmo com `YUI_VOICE_TOOLS=true` a pesquisa por voz é recusada com essa mesma frase (a fala de outras pessoas na call nunca vira consulta a buscador). O Modo Rádio, o `/chat_resumo` e a conversa espontânea (a Yui falando no canal sem ter sido chamada: a ferramenta nem é oferecida ao modelo, e nada gasta a cota de quem só falou) também nunca pesquisam.

**Conversa privada, o que é.** Para a **pesquisa**, "privada" é o dono em DM, o dono em canal listado em `YUI_PRIVATE_CHANNEL_IDS`, o **app/API** (sempre privado) e a **DM de qualquer pessoa** ("DM e app para todos, com as proteções"). Só a pesquisa trata a DM de um membro comum como privada: o resto (memória pública, cadeia de provedores, histórico) segue como numa conversa de servidor. Com `YUI_PRIVATE_SEARCH=off` ou `owner`, a DM de um membro não pesquisa; com `all`, pesquisa com as proteções abaixo. Desde novembro de 2026 a Yui só responde **mensagem privada do dono**: a mensagem na DM de qualquer outra pessoa é ignorada em silêncio (`src/events/messageCreate.js`), então, para um membro, "DM" aqui é o `/yui` usado no privado com a Yui (os comandos de barra continuam valendo lá).

#### 🔒 Privacidade da pesquisa em conversa privada

Com `YUI_PRIVATE_SEARCH=off` (padrão) a conversa privada **nunca** pesquisa e a Yui responde "Não pesquiso na web numa conversa privada.", porque a consulta sairia do seu PC para buscadores de terceiros. Com `owner` ou `all`, valem estas proteções, para qualquer pessoa:

- Só pesquisa em pedido **explícito** ("pesquise o preço do PS5"), com o assunto na mesma mensagem. Uma promessa do modelo ou uma pergunta solta não abre a pesquisa; a Yui responde como pedir. A exceção é a **pesquisa direta** (`YUI_PRIVATE_SEARCH_DIRETA`, abaixo), desligada por padrão.
- A consulta sai **só do texto literal da mensagem atual**: nunca do histórico, da memória, do contexto por horas nem de dados do servidor, e a consulta que o modelo sugerir é ignorada. A consulta é reduzida ao pedido: corta na primeira justificativa ("...porque estou juntando dinheiro para...") ou no fim da frase, com no máximo 120 caracteres.
- A mensagem inteira passa pelo filtro de dados pessoais (e-mail, CPF/CNPJ, cartão, telefone, número longo, IP, agência/conta, senha, token) e pelas palavras proibidas do AutoMod. O filtro normaliza o texto antes (letras e dígitos de largura total, caracteres invisíveis) e pega os disfarces mais comuns (CPF ou telefone com espaços, e-mail "por extenso", palavra proibida com letras separadas ou em "leet"). Se bater, a Yui pede para reescrever e **não pesquisa**. Atenção: um número de 9 ou mais dígitos, um IP ou um token de 32 ou mais caracteres, mesmo legítimos, também bloqueiam. É um filtro de padrões, não uma garantia: quem escrever o dado de um jeito inventado ainda passa.
- A resposta é montada por uma chamada **sensível**: nunca vai a provedor anônimo (Pollinations, Horde), sem histórico, sem memória e sem ferramentas.
- O log guarda só metadados (nunca o texto da consulta nem o host das páginas lidas). O histórico em RAM e o `historico.txt` guardam uma única linha neutra no lugar do resultado ("Pesquisei na web a pedido do usuário (conversa privada) e respondi."), e a troca não entra no contexto por horas. O pedido em si continua sendo gravado no `historico.txt` como qualquer mensagem.
- No app, `AI_PRIVATE_LOCAL_ONLY=true` com memória pessoal em jogo mantém a pesquisa fechada (o texto sairia para a nuvem).

**Pesquisa direta (`YUI_PRIVATE_SEARCH_DIRETA`).** Tira só a exigência do verbo "pesquise": todas as proteções acima continuam (consulta só do texto literal da mensagem, cortada no pedido e com no máximo 120 caracteres, filtro de dados pessoais e de palavras proibidas na mensagem inteira, síntese sensível, log e histórico neutros, 5 pesquisas por hora por pessoa e 20 por hora no total). Além delas:

- A mensagem precisa ter **assunto próprio** (ao menos duas palavras com conteúdo). "E o João?" ou "bitcoin" sozinhos não pesquisam: a consulta sai só desta mensagem, então a Yui pergunta o assunto em vez de adivinhar pelo histórico.
- Mensagem em **primeira pessoa** ("meu", "tenho", "estou", "eu moro...") não vale como direta: sem o "pesquise" a pessoa não escolheu mandar isso a um buscador. Com o verbo, o pedido explícito segue valendo.
- Continuam barrados: negação ("não pesquise"), "como pesquisar...", "vou pesquisar...", pedido que tem ferramenta própria (download, imagem, Steam, música, cotação de moeda), link no texto, texto grande, voz e conversa espontânea.
- **O que muda na privacidade:** no pedido explícito a pessoa escolheu pesquisar naquela mensagem; na direta a decisão é do modelo. Qualquer mensagem com assunto próprio que o modelo decida pesquisar sai, como texto, para buscadores de terceiros (sem identificar a pessoa). Com `all` isso vale para qualquer pessoa que use a DM, e os Termos de Uso continuam sem citar a pesquisa: é o mesmo risco aceito do `YUI_PRIVATE_SEARCH=all`, sem o aceite a cada mensagem.

> ⚠️ **Aviso de privacidade e Termos de Uso.** Em `all`, o texto do pedido de **qualquer pessoa** que use uma conversa privada da Yui (o app/API de qualquer papel, a DM de qualquer pessoa e o dono no Discord) pode sair para Tavily, Brave, DuckDuckGo ou Bing, e a retenção desse texto passa a ser regra deles. O texto dos Termos de Uso (`src/handlers/tosHandler.js`) **não foi alterado** e não cita isso: se for usar `all` com outras pessoas, avalie se os Termos precisam avisar. `owner` mantém tudo restrito ao dono.

#### 🚦 Como ligar aos poucos

1. **Primeiro reinício:** padrões do código. A guarda de promessa já fica em `on` e a pré-rota em `false`. Para só observar por alguns dias, use `YUI_RESEARCH_GUARD=observe` e procure no log as linhas `[Pesquisa] guarda (observe)` e `[Pesquisa] guarda final (observe)`: elas mostram o que a guarda trocaria, sem mudar nenhuma resposta.
2. **Depois de olhar os logs:** `YUI_RESEARCH_GUARD=on` e, se quiser que o pedido explícito nem espere a primeira resposta do modelo, `YUI_RESEARCH_PRE_ROUTE=true`. A regra da pré-rota é estrita de propósito (não pega "o que você acha de pesquisa de satisfação?", links, texto grande nem pedido de música ou de jogo).
3. **Voltar atrás:** `YUI_RESEARCH_ENABLED=false` e reinicie. As linhas `[Pesquisa]` do log trazem só tipo, passos, buscas, páginas, fontes, tempo, provedor e motivo, nunca a pergunta.

### 🧩 Lista de mods (Minecraft)

Quando alguém manda 5 ou mais linhas de nomes de mods e pede os links ("me manda o download desses mods"), o **código** procura cada nome na API pública do Modrinth (gratuita, sem chave), calcula em qual loader e versão do Minecraft os mods achados existem juntos e devolve a lista numerada com o link do mod e o da versão certa. As dependências obrigatórias que não estavam na lista aparecem à frente do mod entre parênteses, como **(Important Complements: ...)**. A IA não escreve link nenhum, e nome com erro de digitação sai com o aviso "achei como X, confira". Vale na menção, na DM, no `/yui` e no `+yui perguntar`; o app/API fica de fora.

| Variável | Descrição | Padrão |
|----------|-----------|--------|
| `YUI_MODLIST_ENABLED` | Chave mestra. `false` volta ao jeito antigo: a IA responde ao pedido sem consultar o Modrinth | `true` |
| `YUI_LISTS_ENABLED` | Listas pessoais por conversa natural (guardadas em `database/listas/<seu id>.json`, só você lê). `false` desliga. Também no painel (vale na hora) | `true` |
| `YUI_MODLIST_MAX_ITEMS` | Máximo de nomes por pedido (5 a 300). Os que passarem ficam de fora e a resposta diz quantos | `120` |
| `YUI_MODLIST_DEADLINE_MS` | Prazo total do pedido, em milissegundos (20000 a 300000). Estourou: sai o que já foi achado e o resto vira link de busca | `120000` |
| `YUI_MODLIST_CONCURRENCY` | Pedidos simultâneos ao Modrinth, somando todos os trabalhos (1 a 5) | `3` |

> 🔒 Em **conversa privada** (a DM de qualquer pessoa e o dono em canal privado) a Yui só consulta o Modrinth se o `YUI_PRIVATE_SEARCH` liberar essa pessoa; senão ela diz que não consulta serviços externos e devolve links de busca prontos. A ferramenta `search_web` desligada no servidor também impede a consulta. Cada nome passa pelo filtro de dados pessoais e palavras proibidas antes de sair, e o log guarda só contagens, nunca os nomes.

Limites: uma lista por pessoa por vez e no máximo duas ao mesmo tempo (a terceira recebe um aviso para tentar de novo), ritmo de no máximo 240 pedidos por minuto ao Modrinth, resposta do Modrinth que pede espera (429) é respeitada e, se não passar, a lista sai parcial dizendo onde parou. Uma lista de 70 nomes leva cerca de 15 a 20 segundos e uns 180 pedidos. Mods que só existem no CurseForge ganham um link de busca marcado como busca (não é download). Para fixar a combinação, escreva na mensagem, por exemplo, `Forge 1.20.1` ou `fabric 1.21`.

### 🔊 Fala da Yui na call (TTS local)

Voz do Windows (SAPI): roda na própria máquina da Yui (hoje, o notebook servidor), sem rede e sem custo; precisa de uma voz pt-BR instalada. O módulo fica em `src/services/tts/` e lê as variáveis abaixo na inicialização, por isso **reinicie a Yui depois de editar o `.env`** (números fora do intervalo são ajustados ao limite; valor inválido volta ao padrão). A Yui fala uma resposta curta e manda o resto no chat; ela só fala resposta a um pedido feito **por voz**, nunca em conversa privada ou sensível e nunca enquanto o Modo Rádio estiver ligado.

> ✅ **Estado:** ligado ao bot (iniciado em `src/discord/client.js`, junto com o login). Vale a partir do próximo reinício **e** só nos servidores onde um administrador ligou **🔊 Resposta por Voz (TTS)** (desligado por padrão) e **🎙️ Assistente de Voz (Call)**, em `/yui-ferramentas`. Passo a passo e problemas comuns em [TTS](TTS.md). Testado só offline: o primeiro teste numa call real ainda está pendente ([checklist](OPERACAO.md#-11-checklist-da-fala-tts)).

| Variável | Descrição | Padrão |
|----------|-----------|--------|
| `YUI_TTS_ENABLED` | `false` desliga a fala por completo (nenhum processo de voz sobe). Um valor escrito que ela não reconhece, como `falso`, também desliga | `true` |
| `YUI_TTS_PROVIDERS` | Provedores de voz, em ordem. Existem `sapi` (Windows), `edge`, `azure` e `omniroute` (nuvem); `piper` ainda não existe e, como qualquer nome desconhecido, é ignorado com um aviso no log. A ordem de reserva completa é `omniroute,azure,edge,sapi` | `sapi` |
| `YUI_TTS_CLOUD` | `true` liga a voz neural da NUVEM (Microsoft Edge, bem mais natural e sem gastar CPU/GPU): o TEXTO falado sai do PC, só em respostas não sensíveis; se a nuvem falhar ou o teto diário acabar, a voz do Windows assume. `false` mantém tudo local | `false` |
| `YUI_TTS_PROVIDERS` com nuvem | Sem definir, a ordem é `edge,sapi` quando `YUI_TTS_CLOUD=true` e só `sapi` quando `false` | automático |
| `YUI_TTS_OMNIROUTE` | `true` liga a voz pelo **OmniRoute** (o gateway de IA: `POST /v1/audio/speech`, compatível com a OpenAI). Ele passa a ser o primeiro da ordem (`omniroute,azure,edge,sapi`, ou `omniroute,sapi` sem nuvem) e não precisa de `YUI_TTS_CLOUD`. O endereço e a chave são os do provedor `omniroute` que a Yui já usa para a IA (cadastrado no painel ou em `YUI_GATEWAY_CUSTOM`): não há chave nova. Sem esse provedor, desligado no Gateway ou com o endereço fora do padrão `.../chat/completions`, o provedor de fala se declara indisponível e a ordem segue. O texto falado sai para o serviço de voz que o OmniRoute usa. Um valor que ela não reconhece desliga | `false` |
| `YUI_TTS_OMNIROUTE_MODELO` | Modelo de fala enviado ao OmniRoute, do jeito que está escrito (letras, números e `. : @ / _ -`; algo fora disso volta ao padrão). Nada presume o prefixo do modelo | `google/gemini-3.8-flash-tts` |
| `YUI_TTS_OMNIROUTE_VOZ` | Voz, só repassada ao OmniRoute. As vozes pré-definidas do Gemini são Zephyr, Puck, Charon, Kore, Fenrir, Leda, Orus, Aoede e outras | `Leda` |
| `YUI_TTS_OMNIROUTE_ESTILO` | Instrução de estilo, de preferência em inglês, acrescentada antes do texto (`estilo: texto`; até 200 caracteres). Vazia: vale o padrão só quando o modelo é do Gemini (para outros modelos o texto vai puro). `nenhum` = sempre texto puro. Quando há estilo (ou modelo do Gemini), as marcas `<short pause>`, `<long pause>`, `<laugh>` e `<sigh>` do texto são mantidas; sem isso elas são retiradas | vazia (padrão para o Gemini: `Say in a warm, natural and slightly playful tone, in Brazilian Portuguese`) |
| `YUI_TTS_OMNIROUTE_SENSIVEL` | **Exceção explícita, desligada por padrão.** `true` deixa texto SENSÍVEL (resposta de conversa privada, com memória pessoal) ir ao OmniRoute e, por ele, ao serviço de voz. **Atenção:** no plano gratuito do Google (as chaves gratuitas do AI Studio) o conteúdo enviado pode ser usado por eles para melhorar produtos; para conteúdo sensível o recomendado é um projeto Google com cobrança, e quem liga esta chave aceita o risco de continuar nas chaves gratuitas. Cada uso fica registrado (um contador e uma linha de log com palavras fixas, "fala sensível enviada ao OmniRoute", sem o texto, trecho, tamanho nem hash). `false`: texto sensível NUNCA vai ao OmniRoute e cai no provedor local. Em qualquer caso, texto com cara de chave de API, token, `Bearer`, hexadecimal longo ou senha (ou o valor de uma variável de segredo) nunca vai a nenhuma voz da nuvem: só o provedor local o fala e o evento é contado. Esta chave só escolhe para onde o texto pode ir; a regra de nunca falar conteúdo sensível numa call pública continua valendo à parte | `false` |
| `YUI_TTS_OMNIROUTE_TETO_DIA` | Máximo de chamadas de fala ao OmniRoute por dia (1 a 100000). Cada frase falada é uma chamada (uma resposta de 3 frases gasta 3); o que vem do cache não conta e falhas contam. Passado o teto, o próximo provedor da ordem assume até o dia seguinte (pelo relógio do computador da Yui). O contador fica só na memória do bot: reiniciar zera | `400` |
| `YUI_TTS_OMNIROUTE_TIMEOUT_MS` | Prazo da chamada ao OmniRoute em ms (2000 a 60000) com ele "quente" (respondeu uma fala há pouco). É UMA tentativa: passou do prazo, falhou ou veio áudio inválido, o próximo provedor da ordem fala, sem erro para a pessoa | `10000` |
| `YUI_TTS_OMNIROUTE_COLD_TIMEOUT_MS` | Prazo da chamada ao OmniRoute em ms (2000 a 60000) quando ele está "frio": sem uma fala bem-sucedida há `YUI_TTS_OMNIROUTE_WARM_MINUTES` (o OmniRoute do notebook com HDD tem a memória paginada para o disco e a 1ª fala depois de ocioso levou 12,7 s). Nunca fica abaixo do prazo quente e nunca passa do orçamento de nuvem (veja `YUI_TTS_FIRST_SENTENCE_WAIT_MS`). Depois de uma falha o prazo volta ao quente: o frio é uma chance só | `14000` |
| `YUI_TTS_OMNIROUTE_WARM_MINUTES` | Minutos sem uma fala bem-sucedida pelo OmniRoute (o cache e o toque abaixo não contam) até ele voltar a ser considerado frio (1 a 240) | `5` |
| `YUI_TTS_OMNIROUTE_KEEPALIVE_MINUTES` | Enquanto a Yui está numa call com a voz ligada, de quantos em quantos minutos ela faz um toque leve no OmniRoute (`GET /v1/models`, o mesmo endereço e a mesma chave da IA) para manter o processo dele na memória (0 a 60; `0` = nunca). Um toque também sai ao entrar na call. Falha em silêncio e nunca atrasa a call nem a fala. **Nasce desligado**: com `0` (o padrão) nenhuma sondagem sai, nem a da entrada na call; para ligar, ponha por exemplo `4` | `0` |
| `YUI_PAINEL_CONFIG_EDIT` | `false` trava toda edição de chaves e ajustes pelo painel (as rotas `/v1/admin/config`); a leitura continua. Ajustes que afrouxam privacidade ou segurança (voz unificada, agenda por voz, contexto por horas, histórico compartilhado, desligar os avisos de erro, desligar os Termos de Uso ou a memória, o ban automático pela IA, desligar o AutoMod padrão e ligar o histórico em arquivo) pedem confirmação (`confirm: true`). Além das chaves, dá para ajustar pelo painel a voz na call (com aviso de privacidade), o contexto das conversas, os monitores, os alertas, o relatório matinal e o de saúde, o clima, a pesquisa por intenção, o agente de pesquisa, a memória, as listas e os lembretes pela conversa, a visão, o semanal e as notícias do GTA, os Termos de Uso, o ban pela IA, a configuração da IA (modelos, temperatura, prazo e tamanho por provedor, mostrar o modelo, novas tentativas, contexto do servidor), o AutoMod dos servidores sem ajuste próprio, o canal das apelações, o histórico em arquivo, o cartão da música e os ajustes finos de voz e mídia (a lista fechada está em `src/core/painelConfig.js`). O painel de configuração do Discord grava no mesmo cofre. Os valores salvos pelo painel ficam em `secrets/painel-config.json` e **vencem** o `.env` (remover do painel devolve o do `.env`); o `.env` nunca é reescrito. Itens sem o selo "Pede reinício" valem **na hora**, nos dois processos: contexto (prazo e tamanhos; diminuir apaga de vez), continuidade, pesquisa por intenção, clima e cidade, Reddit do semanal, Google, avisos de erro por DM, observação dos avisos, reserva dos monitores, limites de download, anexo e imagem, a imagem no Chat do app, janela do aviso de live, refazer recusa, skills, histórico compartilhado, agente de pesquisa, memória, listas, lembretes pela conversa, visão, ban pela IA, a configuração da IA da cadeia do bot (menos os modelos), o AutoMod padrão, o canal das apelações, o histórico em arquivo e o cartão da música. Com o cérebro separado, o cérebro avisa o bot (sem valores) e o bot relê o cofre; com o bot fora, ele relê ao reconectar; se não conseguir abrir o cofre, registra um aviso no log, segue com os valores anteriores e só tenta o mesmo arquivo de novo após 5 minutos (no próximo aviso ou reconexão). Os demais (voz, privacidade de voz, chaves, agendamentos, como o semanal e as notícias do GTA e o relatório de saúde, os Termos de Uso e os modelos de IA) pedem reinício; `YUI_APP_COMANDOS` não muda em execução nem no cérebro, para bot e cérebro não gravarem as mesmas listas (reinicie os dois juntos; se só um religar, o cérebro com a chave ligada continua sendo o único a gravar) | `true` |
| `YUI_PAINEL_CONFIG_DPAPI` | `true` grava o cofre do painel (e o `.bak`) protegido pela DPAPI do Windows (escopo do usuário que roda a Yui; só essa conta, nessa máquina, abre). Um cofre protegido que não abre nunca é sobrescrito: a edição é recusada. Parecer da Liz: ligar antes de usar o cofre em produção, depois de fechar a herança de permissões da pasta `secrets` | `false` |
| `YUI_PAINEL_CONFIG_FILE` | Onde o painel guarda as chaves e os ajustes salvos (arquivo restrito, fora do Git) | `secrets/painel-config.json` |
| `YUI_IA_REFAZER_RECUSA` | `true` refaz UMA vez, com o contexto de que é um jogo, a resposta do modelo que for só uma recusa genérica curta ("Desculpa, não posso ajudar com isso") a uma pergunta de GTA Online (golpe, assalto e Cayo Perico são missões do jogo). Só na chamada principal; nunca mais de uma nova tentativa; a nova resposta só vale se não for outra recusa | `false` |
| `YUI_TTS_ESPERA_429_S` | Segundos de espera depois de um erro 429 (limite de uso) de um provedor de voz na nuvem: o disjuntor dele abre na hora e as próximas falas vão direto ao provedor seguinte (a voz local), em vez de tentar a cota estourada a cada frase. Só nuvem; a nuvem volta passada a espera. De 0 a 600 | `0` (desligado) |
| `YUI_TTS_FIRST_SENTENCE_WAIT_MS` | Quanto a fala espera pela 1ª frase antes de desistir e ficar só em texto (8000 a 60000). Os provedores de **nuvem** dividem esse prazo menos a reserva do provedor local; o local (voz do Windows) nunca fica sem tempo | `20000` |
| `YUI_TTS_LOCAL_RESERVE_MS` | Tempo (1000 a 30000) que o orçamento reserva para o provedor local falar depois da nuvem, no máximo: com o SAPI quente reserva o prazo dele mais 1 s (5 s), com ele frio reserva este valor | `7000` |
| `YUI_TTS_CLOUD_MIN_MS` | Orçamento de nuvem mínimo útil (500 a 10000): com menos que isso sobrando, a nuvem que falta é pulada e a fala vai direto ao provedor local | `1500` |
| `AZURE_SPEECH_KEY` / `AZURE_SPEECH_REGION` | Chave e região do recurso **Azure Speech** (oficial, mais vozes pt-BR e estilos; faixa gratuita de 500 mil caracteres/mês). Com `YUI_TTS_CLOUD=true` e a chave, a ordem vira `azure,edge,sapi`. A chave fica SÓ no `.env` (veja o passo a passo em [TTS](TTS.md)) | — |
| `YUI_TTS_AZURE_VOICE` / `YUI_TTS_AZURE_STYLE` | Voz (ex.: `pt-BR-ThalitaMultilingualNeural`) e estilo opcional (ex.: `cheerful`; nem toda voz tem) | `pt-BR-ThalitaMultilingualNeural` / vazio |
| `YUI_TTS_AZURE_RATE` / `YUI_TTS_AZURE_PITCH` | Velocidade e tom da voz do Azure | `+0%` / `+0Hz` |
| `YUI_TTS_AZURE_MAX_CHARS_PER_MONTH` | Teto mensal de caracteres enviados ao Azure (abaixo da faixa gratuita); passou disso, o Edge/Windows assumem | `450000` |
| `YUI_TTS_AZURE_TIMEOUT_MS` / `YUI_TTS_AZURE_COLD_TIMEOUT_MS` | Prazo da síntese no Azure e o da primeira, em ms | `8000` / `12000` |
| `YUI_TTS_EDGE_VOICE` | Voz neural: `pt-BR-FranciscaNeural` (calma e natural) ou `pt-BR-ThalitaNeural` (mais jovem) | `pt-BR-FranciscaNeural` |
| `YUI_TTS_EDGE_RATE` / `YUI_TTS_EDGE_PITCH` | Velocidade (ex.: `-4%`) e tom (ex.: `+3Hz`) da voz neural | `-4%` / `+0Hz` |
| `YUI_TTS_EDGE_MAX_CHARS_PER_DAY` | Teto diário de caracteres enviados à nuvem (1000 a 2000000); passou disso, a voz do Windows fala | `100000` |
| `YUI_TTS_EDGE_TIMEOUT_MS` / `YUI_TTS_EDGE_COLD_TIMEOUT_MS` | Prazo da síntese na nuvem (2000 a 30000) e o da primeira (3000 a 60000), em ms | `8000` / `12000` |
| `YUI_VOICE_TOOLS` | `true` libera ferramentas por voz (baixar, gerar imagem...; a pesquisa na web por voz é sempre recusada com o agente de pesquisa ligado); `false` deixa a voz só conversar: qualquer ferramenta pedida por voz é descartada e a resposta vira "Isso eu faço só pelo chat." (só "Yui, sai da call" continua valendo, e só com o Assistente de Voz ligado) | `false` |
| `YUI_VOZ_UNIFICADA` | `true` liga a política de audiência na voz: só quando o dono está SOZINHO na call (nenhum outro humano, mutado ou não) e o Discord confirma quem falou, a Yui usa a memória pessoal, a persona e o fio da DM do dono (a resposta vai por mensagem privada, não pelo canal do servidor); qualquer dúvida ou outra pessoa na call = público, como sempre. Padrão: `false` (a voz é exatamente a de antes). Vale após reiniciar o bot |
| `YUI_VOZ_GOOGLE` | `true` deixa o dono, sozinho na call, consultar a agenda por voz (só leitura, resposta curta). Só vale com `YUI_VOZ_UNIFICADA=true`. Padrão: `false` |
| `YUI_VOZ_TOOLS` | RESERVADA nesta fase: o bloqueio deny-by-default por audiência já existe no executor, mas a oferta de ferramentas à voz continua fechada, então a chave ainda não abre nada. Mesmo no futuro só valerá com `YUI_VOZ_UNIFICADA=true` e com o dono sozinho na call; não muda o `YUI_VOICE_TOOLS` antigo. Padrão: `false` |
| `YUI_VOZ_PRAZO_S` | Prazo, em segundos, da resposta de voz no modo unificado (de 3 a 12): passou disso, a Yui avisa que demorou e a resposta tardia NÃO é publicada. Padrão: `8` |
| `YUI_APP_COMANDOS` | `true` faz o chat do painel/app do dono entender por conversa listas, lembretes, resumo do dia e memória (ver, esquecer, apagar tudo com confirmação), como a DM. Com o cérebro separado, as listas passam a ser gravadas só pelo cérebro. Padrão: `false` |
| `YUI_CONTINUIDADE` | `true` permite ao dono, na DM e no app, registrar projetos e decisões ("registra a decisão: ...", "decidimos que ...", "novo projeto: ...", "registra no projeto X: ..."), sempre com confirmação "sim ou não", e consultar com "quais são meus projetos". Precisa de `YUI_MEMORY_ENABLED=true`. Padrão: `false` |
| `YUI_HISTORICO_DIAS` | Por quantos dias o registro de uso (`src/data/historico.txt`, perguntas e respostas) é guardado. A poda roda na subida e a cada hora. Entrada sem data legível vale a data da próxima entrada datada; sem nenhuma depois, fica. `0` desliga a poda; valor inválido vale o padrão. Também no painel | `7` |
| `YUI_HISTORICO_COMPARTILHADO` | `true` faz o chat do painel/app do dono usar o mesmo fio de conversa da DM do Discord (e da voz privada). Só o dono, só com o contexto por horas ligado (`YUI_CONTEXT_ENABLED=true`); turno que pesquisou na web não entra no fio. Padrão: `false` (o app guarda o histórico só em memória, como antes) |
| `YUI_TTS_SAPI_VOICE` | Nome (ou parte do nome) da voz SAPI; vazio usa a primeira voz pt-BR instalada | — |
| `YUI_TTS_SAPI_RATE` | Velocidade, de `-10` a `10` | `0` |
| `YUI_TTS_MAX_CHARS` / `YUI_TTS_MAX_SENTENCES` / `YUI_TTS_MAX_SENTENCE_CHARS` / `YUI_TTS_MAX_SECONDS` | Quanto ela fala por resposta: caracteres (60 a 600), frases (1 a 6), caracteres por frase (60 a 400) e segundos (5 a 60) | `220` / `3` / `160` / `25` |
| `YUI_TTS_STALE_SECONDS` | Resposta que demorou mais que isso para ficar pronta não é mais falada (5 a 300) | `30` |
| `YUI_TTS_USER_GAP_SECONDS` | Intervalo mínimo entre falas para a mesma pessoa (0 a 120) | `6` |
| `YUI_TTS_USER_PER_MIN` / `YUI_TTS_GUILD_PER_MIN` / `YUI_TTS_GLOBAL_PER_MIN` | Falas por minuto por pessoa (1 a 60), por servidor (1 a 120) e no total (1 a 240) | `5` / `8` / `12` |
| `YUI_TTS_GUILD_SECONDS_PER_10MIN` | Segundos de fala por servidor a cada 10 minutos (10 a 1200) | `120` |
| `YUI_TTS_QUEUE_MAX` | Falas na fila por servidor (1 a 10) | `3` |
| `YUI_TTS_BARGE_IN` / `YUI_TTS_BARGE_IN_MS` | A Yui para de falar quando alguém fala por cima por mais de N milissegundos (200 a 5000) | `true` / `800` |
| `YUI_TTS_ECHO_GUARD_MS` | Margem anti-eco em volta da fala da Yui em que o áudio captado é descartado antes de ser transcrito (0 a 10000) | `1500` |
| `YUI_TTS_IDLE_MINUTES` | Minutos sem falar até o processo da voz ser encerrado (1 a 240) | `10` |
| `YUI_TTS_SAPI_TIMEOUT_MS` / `YUI_TTS_SAPI_COLD_TIMEOUT_MS` | Prazo da síntese, em ms: normal (1000 a 30000) e a primeira depois da partida (3000 a 60000) | `4000` / `15000` |
| `YUI_PERSONA_VOICE_FILE` | Arquivo com as regras de estilo da resposta falada (curta, sem Markdown, sem ferramentas). Precisa ficar dentro da pasta `persona/` (ou de uma subpasta dela) e ser `.md` ou `.txt`, sem ser arquivo oculto: qualquer outro caminho (outra pasta, `..`, caminho absoluto) é ignorado e volta ao arquivo padrão, porque o conteúdo vai ao prompt de todo pedido de voz. É relido sozinho quando o arquivo muda, e um texto de reserva vale se ele faltar | `persona/yui-voz.md` |

Para ouvir as vozes antes de escolher, rode `npm run tts:amostra`: ele gera arquivos WAV com frases fixas numa pasta temporária (não toca no Discord, no `.env` nem em banco).

As listas editáveis de pronúncia (`lexicon.pt-BR.json`) e de palavras que ela não fala (`blocklist.pt-BR.json`) ficam em `src/services/tts/` e são lidas na inicialização; veja o [passo 7 do guia](TTS.md#-7-ajustar-a-pronúncia).

---

## 🎵 4. Música e mídia

| Variável | Descrição |
|----------|-----------|
| `DEEZER_ARL` (ou `DEEMIX_ARL`) | Cookie `arl` da sua conta Deezer, para downloads via `deemix`. **É um segredo**: só no `.env`, nunca em comando nem em log (a Yui o passa ao Python por variável de ambiente, nunca na linha de comando) |
| `PYTHON_PATH` | Caminho **completo** do `python.exe` do ambiente virtual do deemix (veja abaixo). Vazio: a Yui tenta `python` (Windows) ou `python3` (Linux) |
| `YUI_DEEZER_TIMEOUT_S` | Tempo máximo de cada download pelo Deezer, em segundos (10 a 900). Padrão `180` |
| `YUI_DEEMIX_CONFIG_DIR` | Pasta de configuração própria do deemix (opcional). Padrão: a do deemix em `%APPDATA%\deemix` |
| `YTDLP_PATH`, `FFMPEG_PATH`, `FFPROBE_PATH` | Caminhos dos binários (a Yui os baixa/localiza sozinha se vazios) |
| `YTDLP_COOKIES_PATH` | Cookies para o yt-dlp (vídeos com restrição de idade/login) |
| `YTDLP_AUTO_UPDATE` | `false` desliga a atualização automática do yt-dlp. Padrão `true` |
| `YUI_MUSICA_MANTER_CARTAO` | `false` tira o cartão da música (capa, artista, álbum) da mensagem com o arquivo baixado; fica só o texto e o arquivo. Também no painel (grupo Mídia; vale na hora). Substitui o antigo `KEEP_MUSIC_EMBED`. Padrão `true` |
| `YTDLP_UPDATE_HOUR` | Hora (0 a 23) a partir da qual a atualização diária roda. Padrão `4` |
| `YUI_DL_MAX_MINUTES` | Duração máxima de um download, em minutos (`0` = sem limite). Não vale para o Modo Rádio nem para o Spotify. Padrão `20` |
| `YUI_DL_MAX_FILESIZE_MB` | Tamanho máximo do arquivo, em MB (`0` = sem limite). Padrão `200` |
| `YUI_DL_TIMEOUT_SECONDS` | Tempo máximo de cada execução do yt-dlp ou do spotdl, em segundos (mínimo `30`). Padrão `300` |
| `YUI_DL_MAX_CONCURRENT` | Downloads ao mesmo tempo, somando todos os usuários (áudio e vídeo; `0` = sem teto, máximo `50`). O dono nunca é barrado pelo teto. Padrão `3` |
| `YUI_UPLOAD_LIMIT_MB` | Limite de anexo do Discord, em MB, para servidor sem boost nível 2 ou 3 e conversa privada. Padrão `10`. O nível 2 usa pelo menos 50 e o nível 3 pelo menos 100; a Yui usa 95% do valor como folga. Aceita decimal; fora de 1 a 100 é ajustado ao limite e valor inválido volta ao padrão |
| `YUI_AUDIO_REENCODE` | `false` desliga a recompressão do MP3 que passa do limite de anexo (aí o arquivo grande vira só um aviso de que passou do limite). Padrão ligado |
| `YUI_AUDIO_FIT_TIMEOUT_S` | Prazo de cada execução do ffmpeg na recompressão, em segundos (10 a 900; fora disso vale o padrão). No máximo 2 ao mesmo tempo. Padrão `120` |
| `SPOTDL_PATH` | Caminho do `spotdl.exe` (precisa ser um **arquivo**; pasta, `.cmd` e `.bat` não valem). Caminho relativo vale a partir da pasta onde a Yui roda. Vazio: o `.venv-spotdl` da raiz do projeto e, depois, o `PATH` |
| `YUI_SPOTDL_BITRATE` | Bitrate do MP3 do Spotify, de `64k` a `320k` (outro valor volta ao padrão). Padrão `192k` |
| `YUI_SPOTDL_LOG_LEVEL` | Detalhe do log do spotdl: `WARNING`, `INFO` ou `DEBUG` (use `DEBUG` só para investigar uma falha). Padrão `WARNING` |
| `YUI_SPOTDL_MAX_PARALLEL` | Quantos `spotdl` rodam ao mesmo tempo (1 a 4). Padrão `2` |

### 📥 Downloads: como funcionam e o que limita

- **Só links de plataformas conhecidas:** o link é validado, a URL é reconstruída a partir do identificador do vídeo e só ela chega ao yt-dlp. O texto digitado nunca vai para o terminal, e os programas rodam sem shell, com tempo limite.
- **Playlist:** link de vídeo que traz uma playlist (`watch?v=...&list=...`) baixa **só o vídeo**; playlist pura, perfil ou coleção baixa **só o primeiro item**. A Yui avisa numa linha discreta quando isso acontece.
- **Spotify:** só links de faixa (`open.spotify.com/track/...`). Álbum, playlist, artista e podcast são recusados. Depende do `spotdl`, que a Yui **não instala** (veja [Spotify: ambiente Python do spotdl](#-spotify-ambiente-python-do-spotdl)). Sem o `spotdl`, só o `yt-dlp` é tentado e ele não baixa áudio do Spotify, então o pedido falha com um aviso.
- **Deezer:** só faixa (ID ou `deezer.com/track/...`). Se o `deemix` falhar (inclusive por ARL inválido ou vencido), a Yui baixa a música do YouTube e **avisa só que a qualidade pode ser menor**. A mensagem não diz de onde veio o arquivo (a origem fica no log).
- **Limite de anexo e recompressão do MP3:** o servidor aceita **10 MB** por anexo (`YUI_UPLOAD_LIMIT_MB`). Um MP3 maior que isso é **recomprimido** com o ffmpeg a 192, 128 e 96 kbps, nessa ordem, até caber; nunca no Modo Rádio, que toca o arquivo local e não o envia. Com os 10 MB cabem cerca de 6 min 55 s a 192 kbps e 13 min a 96 kbps. Faixa que nem a 96 kbps cabe, ou qualquer arquivo grande com `YUI_AUDIO_REENCODE=false`, vira um aviso de que passou do limite. Antes de baixar, o áudio de YouTube, Instagram ou TikTok mais longo do que cabe a 96 kbps é recusado (vale o menor entre esse tempo e `YUI_DL_MAX_MINUTES`).
- **A origem do MP3 não aparece:** nada que o usuário recebe na entrega diz se o arquivo veio do Deezer, do YouTube ou do Spotify (não há campo "Fonte", rodapé nem aviso com o nome do serviço). As tags de URL e de comentário do MP3 também são tiradas; título, artista e álbum ficam. A origem vai só para os logs. A ajuda e as mensagens de erro continuam citando as plataformas aceitas como **link** (YouTube, Spotify, Instagram, TikTok). O rodapé "Powered by Deezer" do Modo Rádio não mudou.
- **Pastas temporárias:** cada pedido usa uma subpasta própria em `src/data/temp_audio`, `temp_videos` ou `temp_spotify`, apagada logo depois do envio. A cada 5 minutos uma faxina remove subpastas vazias antigas e as esquecidas há mais de 24 horas.

### 🐍 Deezer: ambiente Python do deemix

O `deemix` roda num ambiente virtual próprio, testado com **Python 3.12**. Na pasta do projeto:

```powershell
py -3.12 -m venv .venv-deemix
.venv-deemix\Scripts\python.exe -m pip install -r requirements-deemix.txt
```

Depois, no `.env`: `PYTHON_PATH=D:\Projetos\Yui\.venv-deemix\Scripts\python.exe` (o seu caminho) e `DEEZER_ARL=...`. As versões ficam fixas em `requirements-deemix.txt`. A pasta `.venv-deemix` está no `.gitignore`. O `setup.ps1` (via `setup.bat`) oferece criar esse ambiente de forma opcional.

### 🟢 Spotify: ambiente Python do spotdl

O `spotdl` (que baixa as faixas do Spotify) também roda num ambiente virtual próprio, testado com **Python 3.12** e `spotdl` 4.5.2. Na pasta do projeto:

```powershell
py -3.12 -m venv .venv-spotdl
.venv-spotdl\Scripts\python.exe -m pip install --only-binary=:all: -c requirements-spotdl.lock.txt -r requirements-spotdl.txt
```

O `requirements-spotdl.lock.txt` fixa as 63 versões testadas; sem o `-c requirements-spotdl.lock.txt` as dependências indiretas variam. A pasta `.venv-spotdl` está no `.gitignore`. A Yui acha o `spotdl` sozinha, nesta ordem: `SPOTDL_PATH` (se apontar para um arquivo que existe), `.venv-spotdl\Scripts\spotdl.exe` e o `PATH`. Na inicialização o log traz `[MediaTools] Spotdl: OK (...)` ou `[MediaTools] Spotdl: FALTANDO (...)`; a checagem só confere se o arquivo existe, sem rede e sem rodar o `spotdl`.

Como funciona e o que limita:

- **Isolamento:** cada pedido roda com uma pasta `_home` própria, **sem as chaves da Yui** (o `spotdl` não recebe token, ARL nem chave de IA), baixa **uma faixa** e a pasta inteira é apagada no fim.
- **Pasta temporária:** nenhum nome de pasta do caminho de `src/data/temp_spotify`, incluindo as pastas acima dela (a pasta do projeto, por exemplo), pode **começar com `.`** nem **terminar com `.`, `*` ou `$`**. O `spotdl` alteraria o nome e gravaria o arquivo em outra pasta; nesse caso o pedido falha cedo e o log diz o motivo.
- **Fallback:** só se o `spotdl` estiver **ausente** a Yui tenta o `yt-dlp` (que não baixa áudio do Spotify). Se o `spotdl` existe e falha, a resposta é a causa real e o `yt-dlp` não é tentado.
- **Limites:** `YUI_DL_MAX_MINUTES` **não vale** para o Spotify (o `spotdl` não tem filtro de duração); valem `YUI_DL_MAX_FILESIZE_MB`, `YUI_DL_TIMEOUT_SECONDS` e o limite de anexo (um MP3 acima de 10 MB é recomprimido).
- **Relógio do PC:** o acesso ao Spotify depende da hora do computador; com a hora errada o `spotdl` não consegue a sessão. Mantenha a hora do Windows sincronizada.
- **Versão da faixa:** o áudio é procurado em outro catálogo, então a faixa pode vir numa versão diferente da do Spotify (ao vivo, remix, outra masterização).
- **Proteções:** no máximo `YUI_SPOTDL_MAX_PARALLEL` rodam juntos e 3 esperam na fila (até 3 minutos); acima disso o pedido recebe um aviso de "ocupado". Depois de 3 falhas seguidas do lado do Spotify ou da rede, os pedidos são recusados por 5 minutos, sem iniciar processo.
- **Atualizar:** o auto-update da Yui cobre só o `yt-dlp` dela. Para atualizar o do ambiente do `spotdl`: `.venv-spotdl\Scripts\python.exe -m pip install -U "yt-dlp[default]"`. Se algo quebrar depois, reinstale com o lock acima.

### 🎙️ Voz e Modo Rádio: Opus e criptografia

A voz precisa de um codificador **Opus**. O `package.json` traz o `opusscript` (puro JavaScript, sem compilar) e o `@noble/ciphers` (criptografia de voz alternativa); rode `npm install` e reinicie a Yui depois de atualizar. Sem Opus, a primeira fala ou música gerava uma sequência de erros graves; agora a Yui checa na inicialização (linha `[MediaTools] Opus` no log), recusa `/entrar-call` e o Modo Rádio com um aviso claro e manda uma DM ao dono. O mesmo relatório informa se a criptografia de voz e o DAVE (E2EE do Discord) estão presentes.

---

## 🎮 5. GTA Online, Reddit e avisos

| Variável | Descrição | Padrão |
|----------|-----------|--------|
| `GTA_WEEKLY_ENABLED` | Liga a checagem do evento semanal. Também no painel (Configuração e chaves; pede reinício) | `true` |
| `GTA_WEEKLY_INTERVAL_MINUTES` | Intervalo da checagem | `30` |
| `GTA_WEEKLY_GTABASE` | Reserva do ciclo agendado: se o Reddit não responde, publica o semanal do GTABase (no máximo 1 consulta por hora e só se a semana ainda não foi publicada). `false` desliga | `true` |
| `REDDIT_FETCH_MODE` | `browser` (Chrome/Edge via Puppeteer, um único Chrome por ciclo e sem plano B por cookies), `cookies` ou `off` (nenhuma tentativa e nenhum Chrome: o semanal segue pelo cache e pelas outras fontes; para máquinas de pouca memória, onde o Chrome travava o bot) | `browser` |
| `REDDIT_BACKOFF_MIN` / `REDDIT_BACKOFF_MAX_MIN` | Espera (min) antes de abrir o Chrome de novo depois de uma falha do Reddit; dobra a cada falha seguida até o teto. Um sucesso zera | `60` / `720` |
| `REDDIT_BROWSER_DEADLINE_MS` | Prazo total da busca no Chrome; passou, o Chrome que a Yui abriu é encerrado | `60000` |
| `REDDIT_BROWSER_PATH` | Caminho do Chrome/Edge (também vale `PUPPETEER_EXECUTABLE_PATH`) | detecta |
| `REDDIT_USER_AGENT` | Identificação no método de cookies | — |
| `NEWSWIRE_ENABLED` | Liga a checagem automática do Rockstar Newswire. Também no painel (Configuração e chaves; pede reinício) | `false` |
| `NEWSWIRE_INTERVAL_MINUTES` | Intervalo do Newswire | `30` |
| `YOUTUBE_API_KEY`, `YOUTUBE_INTERVAL_MINUTES` | Avisos de YouTube | — / `5` |
| `YUI_OWNER_NAME` | Nome do dono na saudação da Visão Geral do painel (opcional; sem ele a tela só diz "Boa noite.") | — |
| `YUI_YT_LIVE_AUTO_EDIT_MIN` | Modo automático das lives: se a live começa em até esse tempo (minutos, 5 a 1440) depois de agendada, edita a mensagem; senão avisa de novo | `120` |
| `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET`, `TWITCH_INTERVAL_MINUTES` | Avisos de Twitch | — / `2` |

> O Reddit responde `429` se for consultado demais. Evite testes ao vivo em sequência. Detalhes em [GTA Online](GTA_ONLINE.md).

---

## 🧠 6. Yui Core: memória, API e painel

| Variável | Descrição | Padrão |
|----------|-----------|--------|
| `YUI_MEMORY_ENABLED` | Liga a memória por usuário (só `true` liga). Também no painel (Configuração e chaves; vale na hora; desligar pede confirmação e não apaga nada) | `false` |
| `MEMORY_RETENTION_DAYS` | Dias sem interação até a memória pública expirar (a pessoal do dono é permanente). `0` (ou `permanente`, `forever`, `sempre`) deixa a memória dos usuários **permanente**: só some se o dono apagar no painel (Admin, Memória, onde ele vê o conteúdo) ou se a própria pessoa pedir para esquecer | `30` |
| `YUI_CONTEXT_ENABLED` | Liga o **contexto das conversas por horas** (a Yui lembra as últimas falas de cada pessoa em cada canal). Desligado, vale o buffer antigo (por canal, só em RAM). Com o cérebro separado (`YUI_CEREBRO_EXTERNO=true`), o contexto e o histórico são do cérebro (etapa 5) e a chave vale do mesmo jeito | `false` |
| `YUI_CONTEXT_SCOPE` | `owner` = só o dono; `all` = todos (faça só depois de avisar nos Termos de Uso) | `owner` |
| `YUI_CONTEXT_TTL_HOURS` | Quanto tempo cada fala fica guardada, em horas (1 a 48) | `6` |
| `YUI_CONTEXT_MAX_CHARS` | Limite de caracteres do fio enviado à IA (1000 a 30000) | `6000` |
| `YUI_CONTEXT_MAX_TURNS` | Limite de falas do fio, usuário mais IA (2 a 60; sempre par) | `20` |
| `YUI_OWNER_ID` | ID do dono no Core (se vazio, usa `OWNER_ID`) | — |
| `YUI_TRUSTED_IDS` | IDs de confiança, separados por vírgula | — |
| `YUI_PRIVATE_CHANNEL_IDS` | Canais tratados como privados (memória pessoal liberada para o dono) | — |
| `YUI_OWNER_NAME` | Nome pelo qual a Yui trata o dono no perfil pessoal | — |
| `YUI_FUSO` | **Fuso horário do dono** (nome IANA, ex.: `America/Cuiaba`). Uma configuração só, lida por `src/core/fuso.js`: a hora e o "hoje" que a Yui diz (inclusive na persona), os lembretes ("amanhã às 9h", "todo dia às 8h" e o horário dos avisos), o relatório matinal e o de saúde (a hora de `YUI_MORNING_REPORT_HOUR` e `YUI_HEALTH_REPORT_HOUR`), a data de hoje da pesquisa, os horários mostrados nos avisos de moderação e a agenda do Google (se `YUI_GOOGLE_FUSO` não existir). Valor inválido volta ao padrão, com um aviso no log. **Não muda** o que segue o relógio de outro: os resets do GTA Online (UTC, Rockstar), a chave da semana, os agendadores em UTC, os dias dos logs e a cota diária das APIs. Os lembretes já gravados guardam o instante (UTC) e continuam avisando na mesma hora; só as repetições ("todo dia às 8h") passam a valer no relógio do fuso novo a partir da próxima vez | `America/Sao_Paulo` |
| `YUI_AUTOMOD_AI_BAN` | `review` (padrão): quando a IA decide banir (ferramenta `ia_automod`), ela só PROPÕE: o dono recebe o aviso no Webhook de Avisos com o botão "Banir Usuário" e nada é aplicado sozinho. `auto`: bane na hora, como antes. Também no painel (grupo Moderação; vale na hora; `auto` pede confirmação) | `review` |
| `YUI_AI_BASEURL_HOSTS` | Hosts públicos liberados para **provedor de IA próprio** cadastrado pelo painel (separados por vírgula; `api.exemplo.com` ou `*.exemplo.com`). Máquina e rede local (OmniRoute, LM Studio) não precisam de liberação. Vazio (padrão): nenhum host público; quem tem o token do dono não consegue mandar as conversas para um servidor externo pelo painel. Só vale ao cadastrar: provedores já salvos continuam | vazio |
| `YUI_BINARIES_VERIFY` | `true` (padrão): o yt-dlp (e o ffmpeg no Linux) só é instalado se o hash bater com o publicado pelo projeto (SHA2-256SUMS do yt-dlp; MD5 do ffmpeg); sem hash publicado ou com hash diferente nada é instalado e o arquivo anterior fica como estava. `false` é só saída de emergência (instala sem conferir, com aviso no log) | `true` |
| `YUI_POLICY_MODE` | Motor de políticas (Fase 1): `observe` (padrão) só **registra** na auditoria (`policy.evaluate`) a decisão do motor e onde ela difere do comportamento atual, sem mudar nada; `enforce` **impõe**: vale a decisão mais restritiva entre o código antigo e a matriz (nunca afrouxa); ação crítica do chat (ex.: `commands.run`) vira ticket aprovado só no computador da Yui (`yui-aprovar`) e depois confirmado no chat; as tarefas automáticas (agendador, lembretes, limpezas e a manutenção que baixa yt-dlp e dados) também passam pelo motor: em `enforce` com `YUI_READ_ONLY=true` a **manutenção para** (não atualiza yt-dlp nem baixa dados), o resto segue; as rotas da API que mudam estado (admin, BDS, memória) também passam pelo motor: em `enforce`, negado/somente leitura vira 403 e ação crítica pelo app remoto vira 403 "só no computador"; `off` desliga o registro | `observe` |
| `YUI_FACHADA` | Fachada única de orquestração (Fase B2.3/B2.6): `off` (padrão) não chama nada; `sombra` faz o chat do Discord (cérebro `chat.turn`) e a API do app/painel montarem o mesmo contexto padronizado e passarem pela fachada **em paralelo**, depois da resposta: ela interpreta, avalia a segurança (registro de ferramentas + matriz) e só **registra** o que faria em `logs/fachada.jsonl` (sem texto, só hashes), sem executar nada e sem atrasar a resposta; `ativo` por enquanto se comporta como `sombra` (a execução pela fachada só vale depois da B2.4) Desde a B2.4, `ativo` tamb?m p?e o llmHandler atr?s do Security.evaluate da fachada: ferramentas de risco (ia_automod, criar_lembrete, voz/r?dio, downloads, search_game, generate_image, bds.*, apagar mem?ria por conversa e o fallback por regex) s? executam com decis?o allow; deny ou confirm sem confirma??o do pr?prio dom?nio viram recusa. | `off` |
| `YUI_FACHADA_LOG` | Caminho do registro da fachada (`YUI_FACHADA`) | `logs/fachada.jsonl` |
| `YUI_POLICY_ENFORCE_CLASSES` | B2.5: classes de risco (1 a 7, doc 03) em que o motor de políticas IMPÕE a matriz mesmo com `YUI_POLICY_MODE=observe` (ex.: `3,4`, `5-7`, `all`). Vazio = nada muda | vazio |
| `YUI_APPROVAL_TTL_CLASSE_3_4_MS` | B2.5: validade da autorização de ações classe 3 e 4 (ms) | `600000` (10 min) |
| `YUI_APPROVALS_FILE` | B2.5: arquivo opcional para persistir autorizações pendentes/aprovadas (só metadados e hash, assinadas com o segredo local). Vazio = só em memória, como antes | vazio |
| `YUI_AUDIT_HMAC` | B2.5: `on` acrescenta `hmac` (HMAC-SHA256 com o segredo local) a cada linha da auditoria; a leitura de linhas antigas não muda | `off` |
| `YUI_SEGREDO_LOCAL_FILE` | B2.5: arquivo do segredo local do HMAC (criado na primeira vez, fora do git) | `database/.segredo-local` |
| `POLICY_<CATEGORIA>_AUTONOMY` | O dono pode **apertar** uma categoria (`DEV`, `ADMIN`, `MEMORY`, `RADIO`, `CHAT`, `COMMANDS`...) para `ASK`, `CRITICAL` ou `DENY`; nunca afrouxa | — |
| `YUI_PERSONA_FILE` | **Personalidade comum** a todos os lugares onde a Yui responde (Discord público, DM/app do dono, outros usuários da API e voz). Arquivo dentro de `persona/` (`.md`/`.txt`); `off` desliga. Os arquivos abaixo acrescentam as regras de cada contexto | `persona/yui-personalidade.md` |
| `YUI_PERSONA_PUBLIC_FILE` | Arquivo das regras do Discord público (padrão `persona/yui-publica.md`, relido ao ser alterado); a personalidade e o jeito de falar são os mesmos de todos os contextos | `persona/yui-publica.md` |
| `YUI_PERSONA_PERSONAL_FILE` | Arquivo de texto que substitui a personalidade pessoal (`{nome}` = nome do dono) | — |
| `YUI_READ_ONLY` | **Modo somente leitura**: bloqueia ferramentas que apagam, gravam, movem ou executam | `true` |
| `YUI_AUDIT_FILE` | Caminho do arquivo de auditoria | `logs/core-audit.jsonl` |
| `YUI_BANS_FILE` | Caminho do arquivo de banimentos. Existe para os testes não tocarem o arquivo real; na prática não precisa mudar | `src/data/bans.json` |
| `YUI_API_ENABLED` | Liga a Yui API | `false` |
| `YUI_API_HOST` / `YUI_API_PORT` | Endereço e porta (mantenha `127.0.0.1`) | `127.0.0.1` / `3939` |
| `YUI_API_TOKENS` | Tokens fixos `token=ID_do_Discord`, separados por vírgula (16+ caracteres) | — |
| `YUI_API_CORS_ORIGINS` | Origens web autorizadas (CORS), separadas por vírgula | vazio (desligado) |
| `YUI_API_IDENTIDADE_ARQUIVO` | Arquivo da chave **privada** Ed25519 do servidor, com a qual a rota pública `GET /v1/identidade` assina o desafio do app (**prova de identidade**: o app só envia senha e token a um servidor que provar ser a Yui, e não a qualquer máquina que responda `/v1/health`). Gere com `node scripts/gerar-identidade-yui.mjs` (grava o arquivo com permissão restrita ao seu usuário, nunca sobrescreve um existente sem `--forcar` e imprime só a chave **pública**, que vai no build do app em `EXPO_PUBLIC_YUI_IDENTIDADE_PUBKEY`). Sem o arquivo a rota responde `404` (desligada) e a API se comporta como antes. A chave privada nunca vai para log, para uma resposta nem para o repositório; reinicie a Yui depois de criar ou trocar o arquivo | `secrets/identidade-yui.key` |
| `YUI_PANEL_USER` | Usuário do login do app/painel | — |
| `YUI_PANEL_PASSWORD_HASH` | Hash scrypt da senha, gerado por `npm run panel:password` | — |
| `YUI_PANEL_PASSWORD` | Senha em texto (menos segura; mínimo 10 caracteres). O hash tem prioridade | — |
| `YUI_PANEL_USER_ID` | Dono a quem o login se aplica (se vazio, o dono) | — |
| `YUI_ALERTS` | `false` desliga os avisos automáticos por DM quando algo dá errado (no máximo 10 por hora). A falha de rede "Opening handshake has timed out" numa conexão do Discord já descartada não vira DM de "Erro grave": vai só para o log, porque a Yui reconecta sozinha | `true` |
| `YUI_ALERTS_COOLDOWN_MINUTES` | Intervalo mínimo para repetir o mesmo aviso | `30` |
| `YUI_AVISOS_FILTRO` | Avisos na hora certa (Fase 3). `observar`: para cada aviso automático enviado grava uma linha de log com o prefixo da chave, a classe e o que o filtro faria, sem título, texto ou usuário; nada é adiado. `ligar`: o filtro vale. Crítico e lembrete com hora marcada saem sempre; avisos importantes e informativos esperam o fim do silêncio ou, acima do teto, o resumo da manhã, numa fila em disco (`DATABASE_DIR/avisos-fila.json`, só no cérebro ou no processo único), e só saem dela com o envio confirmado; monitores ficam pendentes no próprio `monitores.json`; o resumo da manhã é refeito e repetido até sair. Nada é descartado; erro no filtro, fila ilegível ou cérebro fora = envia na hora. Voltar a `off` envia o que estava guardado. Qualquer outro valor é `off` | `off` |
| `YUI_SILENCIO` | Horário silencioso `início-fim` (horas de 0 a 23, no fuso `YUI_FUSO`; pode cruzar a meia-noite; iguais = sem silêncio). Valor inválido vale o padrão. Usado por `observar` e `ligar` | `23-07` |
| `YUI_AVISOS_POR_DIA` | Teto diário de avisos importantes e informativos ao dono. Usado por `observar` e `ligar` | `8` |
| `YUI_PLANOS` | Planos com aprovação (Fase 3, só leitura). Na DM do dono, `monta um plano: ...` (ou `plano com aprovação para ...`) faz a IA propor até 5 leituras de uma lista fechada (biblioteca, agenda e tarefas do Google, pesquisa na web, lembretes, listas, estado do computador); a Yui manda o plano com os botões Aprovar e Recusar e só executa depois da aprovação (vale 30 minutos). `cancela o plano` e `como está o plano` também funcionam. A matriz de política é imposta nos passos do plano (não precisa mudar `YUI_POLICY_MODE`); cada leitura depende da própria chave (`YUI_BDS_URL`, `YUI_GOOGLE`, `YUI_PRIVATE_SEARCH`, `YUI_TOOLS_PC_ENABLED`). Os resultados não vão para o disco e o texto final não passa pela IA. Estado em `DATABASE_DIR/planos.json`, apagado 7 dias depois de encerrado e no apagar a memória. Precisa reiniciar | `false` |
| `YUI_PLANOS_AUTO` | Aprovação automática dos planos (só vale com `YUI_PLANOS`). O pedido comum (`monta um plano: ...`) escrito pelo dono na DM é proposto, enviado por DM com o aviso de que foi aprovado automaticamente e, só depois da entrega confirmada, executado sem clique. Continuam com os botões: `só o plano: ...`, `apenas o plano para ...`, `monta um plano sem executar: ...`, `plano com aprovação para ...`, pedidos com qualquer sinal de ressalva no texto (por exemplo "não", "nem", "sem", "só", "antes", "depois", "primeiro", "meu ok", "rascunho"; na dúvida não executa sozinho), comandos `/`, respostas, mensagens encaminhadas ou com anexo, e qualquer plano com um passo não liberado (hoje, a pesquisa na web). Se a entrega ficar incerta, nada é executado. `cancela o plano` para a execução antes do próximo passo. A aprovação gravada e a auditoria registram que foi automática. Precisa reiniciar | `false` |
| `YUI_PLANOS_PAINEL` | Aprovar e recusar planos **pelo painel web** (lacunas do painel, item 3 v2; só vale com `YUI_PLANOS`). Os planos que esperam aprovação ganham os botões Aprovar e Recusar em Admin > Planos e avisos, que chamam a **mesma** decisão dos botões da DM (o plano do dono, a mesma versão e o mesmo hash, dentro dos 30 minutos; a primeira decisão vale e a DM depois responde "Esse plano já foi respondido"). A auditoria registra `plan.approved` e `plan.rejected` com a origem `painel`, sem conteúdo. Desligada, `POST /v1/admin/planos/:id/decisao` responde `404` e a tela só mostra. Só o dono; também no painel (vale na hora, pede confirmação para ligar) | `false` |
| `YUI_SERVER_SETTINGS_FILE` | Arquivo das configurações por servidor (canal de avisos, último canal). Existe para os testes não gravarem no arquivo real; em produção não mexa | `src/data/server_settings.json` |
| `YUI_REMINDERS_ENABLED` | Lembretes por conversa e a conferência a cada minuto (guardados em `database/lembretes.json`). `false` desliga a conversa. Também no painel (vale na hora) | `true` |
| `YUI_REMINDERS_ALL_USERS` | Qualquer pessoa cria e mexe nos PRÓPRIOS lembretes (o aviso vai por DM para ela; máximo de 20 por pessoa). O dono também pode criar para outra pessoa ("lembra o @fulano de ... daqui 5 minutos"). `false` volta a só o dono | `true` |
| `YUI_VISION` | Visão: a Yui analisa imagens anexadas (png, jpg, webp, gif) por um modelo com visão (Gemini primeiro, Groq de reserva) e responde com base na descrição. `false` desliga. Também no painel (vale na hora) | `true` |
| `YUI_VISION_FIRST` | Qual provedor de visão tenta primeiro: `gemini` (padrão) ou `groq` | `gemini` |
| `YUI_VISION_MAX_MB` | Tamanho máximo de cada imagem, em MB (1 a 15) | `4` |
| `YUI_VISION_MAX_IMAGES` | Imagens analisadas por mensagem (1 a 5) | `3` |
| `GROQ_VISION_MODEL` | Modelo do Groq para visão (o Llama 4 Scout saiu do Groq; o Qwen aceita imagem, mas errou contagem em teste) | `qwen/qwen3.8-27b` |
| `GEMINI_VISION_MODEL` | Modelo do Gemini para visão | `gemini-flash-lite-latest` |
| `YUI_MORNING_REPORT` / `YUI_MORNING_REPORT_HOUR` | Relatório matinal por DM ao dono (lembretes de hoje, pendências das listas e a saúde da Yui). `false` volta ao relatório só de saúde; hora no fuso do dono, `YUI_FUSO` (0 a 23; se faltar, usa `YUI_HEALTH_REPORT_HOUR`) | `true` / `8` |
| `YUI_HEALTH_REPORT` / `YUI_HEALTH_REPORT_HOUR` | Relatório diário de saúde por DM ao dono (uptime, RAM, disco, respostas da IA, reconexões, erros, última atualização). `false` desliga; hora no fuso do dono, `YUI_FUSO` (0 a 23). O liga/desliga também está no painel (pede reinício; só vale com `YUI_MORNING_REPORT=false`) | `true` / `8` |
| `YUI_SUPERVISOR_LOG` | Log do watchdog (`YuiWatchdog`) lido pelo relatório diário | `C:\Tools\supervisor\supervisor.log` (Windows) |
| `YUI_UPDATE_LOG` | Log do atualizador lido pelo relatório | `C:\Tools\atualizar-yui.log` (Windows) |
| `YUI_HTTP_TIMEOUT_MS` | Prazo padrão de toda chamada de rede (`fetch` e `axios`) que não define o seu; `0` desliga | `45000` |
| `YUI_PANEL_AI_EDIT` | `false` trava a edição de chaves e provedores de IA pelo painel | `true` |
| `YUI_AI_SETTINGS_FILE` | Onde o painel guarda as chaves/provedores que você adicionou | `secrets/ai-providers.json` |
| `YUI_PANEL_SESSION_HOURS` | Validade da sessão de login | `12` |

Como entrar e as rotas: [Yui API](YUI_API.md).

---

## 🧰 7. Yui Core: Agent e ferramentas do PC

| Variável | Descrição |
|----------|-----------|
| `YUI_TOOLS_PC_ENABLED` | `true` registra as ferramentas do PC (`system.info`, `projects.open`, `apps.open`, `files.search`, `commands.list` e `commands.run`) |
| `YUI_PROJECTS` | Projetos que podem ser abertos: `NOME=CAMINHO`, separados por `\|` |
| `YUI_APPS` | Programas que podem ser abertos (bloqueado em somente leitura) |
| `YUI_COMMANDS` | Comandos que a Yui pode rodar pelo **nome**: `NOME=executável args`, separados por `\|`; sem shell, com confirmação, bloqueado em somente leitura. [Comandos e skills](COMANDOS_E_SKILLS.md) |
| `YUI_SKILLS_DIR` | Pasta das skills (receitas em texto do dono; padrão `skills/`) |
| `YUI_SKILLS` | `true` liga as **skills no padrão aberto** ([agentskills.io](https://agentskills.io/specification)) na conversa do Discord quando a Yui roda com o cérebro separado (`YUI_CEREBRO_EXTERNO=true`): só para o dono, em DM ou canal privado, quando a mensagem é dirigida à Yui; o texto da skill escolhida orienta a resposta, sem ferramentas e sem executar nada. Padrão `false` (nada muda). [Skills](SKILLS.md) |
| `YUI_SKILLS_PERMITIDAS` | Lista de nomes de skills liberadas (separadas por vírgula, espaço, `;` ou `\|`). Vazia = todas as skills válidas. Só vale com `YUI_SKILLS=true` |
| `YUI_SKILLS_PASTAS` | Pastas extras de skills, além de `skills/` e `secrets/skills/` (separadas por `\|`; caminho absoluto, ou relativo à raiz da Yui). Só vale com `YUI_SKILLS=true` |
| `YUI_FILE_ROOTS` | Pastas onde a busca de arquivos por nome é permitida |
| `YUI_EDITOR_COMMAND` | Executável do editor usado ao abrir projetos |
| `YUI_MCP_ALLOW` | Ferramentas MCP liberadas ao Agent (`servidor.ferramenta,...`) |
| `YUI_MCP_READ_ONLY` | Dentre as liberadas, as que só leem (as demais ficam bloqueadas em somente leitura) |
| `YUI_BACKUP_KEY` / `YUI_BACKUP_KEY_FILE` | Chave de 32 bytes (hex de 64 caracteres ou base64; outro texto vira chave pelo SHA-256 dele) do **backup cifrado da memória** (`node scripts/backup-memory.mjs`), direta ou por arquivo. **Guarde fora do repositório** e faça uma cópia offline: sem ela o backup não abre | (obrigatória para fazer backup) |
| `YUI_BACKUP_DIR` | Destino dos backups (fora do repositório). Padrão: uma pasta `yui-backups` ao lado do projeto | `../yui-backups` |
| `YUI_BACKUP_REPO_URL` / `YUI_BACKUP_SSH_KEY` / `YUI_BACKUP_WORKDIR` / `YUI_BACKUP_LOG` / `YUI_BACKUP_KEEP` | Backup cifrado fora do notebook (`scripts/backup-offsite.mjs`): repositório **privado** do GitHub, chave de acesso (deploy key), clone de trabalho, log lido pelo relatório diário e quantos backups manter. A chave de cifra é a `YUI_BACKUP_KEY_FILE` | `git@github.com:MauroBragaFilho/Yui-backup.git` / `C:\Tools\backup\yui_backup_deploy` / `C:\Yui-backup-offsite` / `C:\Tools\backup\backup.log` / `30` |
| `YUI_BACKUP_MAX_KEEP` | Quantos backups manter (rotação) | `7` |
| `YUI_AUDIT_MAX_BYTES` / `YUI_AUDIT_MAX_ROTATE` | Tamanho máximo do `core-audit.jsonl` antes de girar e quantos arquivos girados guardar. O que passa do limite só sai depois de gravada uma âncora (`core-audit-ancoras.jsonl`) | `10485760` (10 MB) e `4` |
| `YUI_AUDIT_RETENCAO_DIAS` | Prazo máximo da auditoria, em dias, para toda ela (decisão do dono em 28/11/2026: 2 meses). O arquivo atual gira quando a primeira linha passa de 30 dias; um arquivo girado é apagado quando a linha mais antiga dele passa do prazo, sempre depois de gravar e conferir a âncora (sem dado pessoal). Roda na subida e a cada 6 horas; cada processo cuida só do próprio arquivo | `60` |
| `YUI_INTERPRETADOR` | **Interpretador de intenção (docs/inteligencia/06).** `off` (padrão): nada roda e nenhuma chamada de IA é feita. `ativo` (Fase C): só para mensagens pessoais do dono (DM, painel e app; nunca voz, terceiros ou conversa pública) a Yui ESPERA a interpretação (até 4 s) ANTES das pré-rotas; com confiança de 0,8 ou mais e sem ambiguidade, numa intenção de LEITURA (`agenda.consultar`, `agenda.livre`, `tarefas.consultar`, `lembrete.consultar`, `lista.consultar`, `memoria.consultar`, `clima.consultar`), executa a leitura pelos mesmos caminhos e travas das pré-rotas (`YUI_GOOGLE` e o portão da rota privada, lembretes, listas, memória, clima); entre 0,5 e 0,8 faz UMA pergunta curta e nada mais; todo o resto (conversa, escrita como criar lembrete ou anotar em lista, baixa confiança, timeout, disjuntor aberto, perfil desligado) segue o fluxo atual, com as pré-rotas como reserva. Continuações ("e na quinta?", "tem horário livre?") usam o assunto em curso (10 min). Cada decisão vai para `logs/interpretacao.jsonl` com `modo` e `acao` (`executou-leitura`, `perguntou` ou `fluxo-atual`). `observar` (Fase B): para cada mensagem pessoal do dono (DM, painel e app; nunca voz, nunca terceiros), o perfil de IA `interpretar` (configure em `YUI_IA_PERFIS`, por exemplo `{"interpretar":{"modelo":"auto/fast","maxTokens":200,"privacidade":"geral","temperatura":0}}`) classifica a intenção em paralelo, sem atrasar a resposta, e a comparação com a pré-rota atual vai para `logs/interpretacao.jsonl` (só o hash do texto). Timeout de 4 s; 3 falhas seguidas abrem um disjuntor por 5 min. Nenhuma ação é executada. Relatório: `npm run interpretacao:relatorio` | `off` |
| `YUI_INTERPRETADOR_TEXTO` | Com `true`, o registro do interpretador guarda também o texto bruto da mensagem (só para depurar; padrão guarda apenas o hash) | `false` |
| `YUI_INTERPRETADOR_POR_HORA` | Máximo de interpretações por hora (de 1 a 5000), para não gastar a cota de IA | `120` |
| `YUI_INTERPRETADOR_LIMIARES` | Limiares de confiança da Fase C (só valem com `YUI_INTERPRETADOR=ativo`). `v1` (padrão): 0,8 ou mais executa a leitura; 0,5 a 0,79 pergunta. `liz` (B2.9): 0,90 ou mais executa; 0,80 a 0,89 pede confirmação; 0,50 a 0,79 pede esclarecimento; abaixo disso, fluxo atual. Valor desconhecido = `v1`. Ver docs/inteligencia/B2_9_Avaliacao.md | `v1` |
| `YUI_INTERPRETACAO_ARQUIVO` | Caminho do registro do interpretador. Gira com 5 MB e guarda 7 dias (até 3 arquivos antigos) | `logs/interpretacao.jsonl` |
| `YUI_AVALIAR_REAL` | Com `1`, libera o avaliador do interpretador (`scripts/interpretacao-avaliar.mjs`) a chamar a IA de verdade, como o argumento `--real`. Gasta cota de IA, por isso nunca roda na CI nem sem este pedido explícito | vazio (desligado) |
| `YUI_LIVE_AMIGOS` | **Amigos autorizados na live**, etapa 1 (vínculos; `docs/PLANO_TECNICO_LIVE_AMIGOS_ETAPA1.md`). Libera o dono a autorizar amigos pela DM: `autoriza amigo da live <ID do Discord> canal <UC...>`, com confirmação por botão. Desligado, ninguém novo é autorizado, mas `lista os amigos da live`, `revoga o amigo <código>` e o `apagar meus dados da live` do amigo continuam funcionando. Os vínculos ficam em `vinculos-live-amigos.json` (fora de todo backup, de propósito); a auditoria leva só o código do vínculo. Etapa 1: ainda sem live dos amigos | `false` |
| `YUI_LIVE_AMIGOS_POLITICA_URL` | **Etapa 2 da live dos amigos (perfil e consentimento; `docs/LIVE_AMIGOS_ETAPA2_RELATORIO.md`).** Endereço `https://` da política de privacidade da Yui (GitHub Pages). Sem ele, o consentimento não é oferecido a nenhum amigo e o perfil não vale: o texto dos termos cita este link, os Termos de Serviço do YouTube e a Política de Privacidade do Google, e o aceite vale só para a versão do texto (a Yui guarda a versão e a data no vínculo). Ainda exige `YUI_LIVE_AMIGOS=true` para dar o aceite e mexer no perfil; retirar o consentimento e apagar os dados funcionam sempre | vazio |
| `YUI_IMAGE_PRE_ROUTE` | `false` desliga a **Porta I** (imagem por conversa: "yui gera uma imagem de um gato" vira `generate_image` pelo código). Padrão `true`. A ferramenta chamada pelo modelo continua valendo | `true` |
| `YUI_BDS_URL` | Endereço do **BDS Server** (biblioteca de arquivos) visto por esta máquina; vazio = Yui não usa a biblioteca. Liga as ferramentas `bds.buscar/listar/recentes/status` e a **Porta B** (só dono, só leitura) **e a aba Arquivos do painel** (só dono; ali sim ele escreve: enviar, criar pasta, renomear, apagar para a lixeira). As ferramentas valem no Agent do app (`/v1/agent`, dono em conversa privada) mesmo sem `YUI_TOOLS_PC_ENABLED`; a Porta B vale no Discord e só mostra o conteúdo em DM ou canal privado | _(vazio)_ |
| `YUI_BDS_KEY` | Chave de API do BDS Server (`Authorization: Bearer`), só se o login dele estiver ligado. Nunca vai para log nem erro | _(vazio)_ |
| `YUI_BDS_PRE_ROUTE` | `false` desliga a **Porta B** (biblioteca por conversa); as ferramentas continuam | `true` |
| `YUI_BDS_TIMEOUT_MS` | Tempo máximo de cada consulta ao BDS Server, em ms (1000 a 60000) | `8000` |
| `YUI_IMAGE_PER_HOUR` | Imagens por pessoa por hora, um limite só para a conversa, a ferramenta, o `/yui-imagem` (desde 27/11/2026) e o Chat do app (o dono não tem limite; `0` desliga o limite; a contagem fica na memória do bot e zera quando ele reinicia) | `6` |
| `YUI_APP_IMAGEM` | `true` liga a **imagem no Chat do app**: "gera uma imagem de..." e "desenha..." viram imagem pelo código (a Porta I do Discord) e o agente ganha a ferramenta `imagem.gerar`. Vale para quem a política permite (papel membro ou acima; `POLICY_CHAT_AUTONOMY` aperta), com o mesmo filtro de conteúdo e o mesmo `YUI_IMAGE_PER_HOUR` do Discord (um limite só por pessoa, somando Discord e app: com o cérebro separado, o bot conta os dois), e só com a `generate_image` ligada no padrão global (no app não há servidor). Quem gera é o processo do bot (com o cérebro separado o pedido vai pelo canal). A imagem chega por um link curto (`/v1/imagem/...`) que vence em 10 minutos; a resposta nunca traz caminho de arquivo e a auditoria nunca traz o pedido. Também no painel (vale na hora). Detalhes: [Imagem no Chat do app](YUI_API.md#imagem-no-chat-do-app) | `false` |

---

## 🧭 8. Yui Gateway

| Variável | Descrição |
|----------|-----------|
| `YUI_GATEWAY_ENABLED` | `true` liga o servidor HTTP do Gateway (`127.0.0.1:20130`). Padrão `false` |
| `YUI_GATEWAY_KEYS` | Chaves de acesso do servidor (16+ caracteres, separadas por vírgula). Sem nenhuma, o servidor HTTP não sobe |
| `YUI_GATEWAY_HOST` / `YUI_GATEWAY_PORT` | Endereço e porta do servidor (padrão `127.0.0.1` / `20130`) |
| `YUI_GATEWAY_IN_CHAIN` | Padrão `true`: mantém o Gateway na cadeia interna de IA da Yui (logo após o LM Studio); `false` desliga |
| `YUI_GATEWAY_DISABLE` | Provedores a desligar |
| `YUI_GATEWAY_PRIORITY` | Ordem dos provedores |
| `YUI_GATEWAY_COMBOS` | Combos de modelos |
| `YUI_GATEWAY_CUSTOM` | Provedores personalizados compatíveis com OpenAI |
| `YUI_GATEWAY_CHECAGEM_RAPIDA` | Checagem rápida de vida dos provedores próprios que estão **fora desta máquina** (nem `127.x`, nem `localhost`, nem `::1`), como um OmniRoute noutro PC da rede. Antes de tentar, o Gateway faz um `GET .../models` sem chave (prazo de 2,5 s; qualquer resposta HTTP vale como vivo) e, sem resposta, pula o provedor e vai ao próximo. O "vivo" vale 30 s; o "fora" vale 30 s, depois 60 s, até 2 min. Se nenhum outro provedor puder ser tentado, ele é tentado assim mesmo. `false` desliga para todos; no cadastro de um provedor, o campo `"checagemRapida": false` (ou `true`) decide só para ele. Padrão `true` |
| `OPENROUTER_API_KEY` | Chave do OpenRouter (só no Gateway) |
| `OPENROUTER_MODELS` | Modelos do OpenRouter, separados por vírgula. Padrão `meta-llama/llama-3.3-70b-instruct:free` |

As demais chaves dos provedores do Gateway reaproveitam as da seção 2 (Groq, Gemini, Hugging Face, Cloudflare, Together). Os provedores próprios cadastrados pelo painel (**Admin → IA**) ficam em `secrets/ai-providers.json` (`YUI_AI_SETTINGS_FILE`); o modelo pronto **OmniRoute** aponta para `http://127.0.0.1:20128/v1`, a porta em que o OmniRoute roda no notebook servidor da Yui. Formatos e exemplos em [Gateway](GATEWAY.md).

---

## ⌨️ 9. Yui Core: aprovação local e Yui Dev

A aba **Código** (a Yui lendo e editando os seus projetos pelas rotas `/v1/dev/*`) saiu do painel em 11/11/2026, e os restos dela saíram do servidor em 27/11/2026: as rotas (hoje `404`), o módulo e as variáveis `YUI_DEV_APPROVAL`, `YUI_DEV_MAX_STEPS` e `YUI_DEV_PROJECTS_FILE`, que não são mais lidas (pode tirá-las do `.env`; as pastas antigas `database/dev-history/` e `database/dev-index/` e o `secrets/dev-projects.json`, se existirem, podem ser apagados à mão). Ficaram só as peças que têm outro uso:

| Variável | Descrição | Padrão |
|----------|-----------|--------|
| `YUI_DEV_ENABLED` | Abre o **canal local de aprovação crítica** (linhas abaixo) e é a segunda chave das tarefas do Yui Dev (`YUI_DEV_TAREFAS`, [seção 13](#-13-canais-novos-e-agente-de-código)). Não liga mais nenhuma rota | `false` |
| `YUI_APPROVAL_CHANNEL` | `false` desliga o canal local de aprovação crítica (só em 127.0.0.1). Sem ele, as ações **críticas** do agente (com `YUI_POLICY_MODE=enforce`, como `commands.run` no próprio computador) não podem ser aprovadas pelo `npm run aprovar` (`scripts/yui-aprovar.mjs`) | `true` (só abre com `YUI_DEV_ENABLED=true`) |
| `YUI_APPROVAL_PORT` | Porta do canal local (só em 127.0.0.1) | `3940` |
| `YUI_APPROVAL_NONCE_FILE` | Onde a Yui grava o segredo do canal (apagado ao fechar); a CLI `scripts/yui-aprovar.mjs` lê o mesmo arquivo | `secrets/approval-channel.json` |
| `YUI_DEV_ALLOWED_EXECUTABLES` | Executáveis que a lista do terminal aceita (as regras que as tarefas do Yui Dev e o `npm run validar:enforce` usam; lista separada por vírgula). Interpretadores de comando (`cmd`, `powershell`, `bash`...) nunca entram, e programa fora de git/node/npm/npx/pytest/python/tsc/eslint não tem regras de segurança e é recusado | `git,node,npm,npx,pytest,python,tsc,eslint` |

---

## 🗑️ 10. Chaves antigas ignoradas

Se o seu `.env` tiver estas linhas, **nada no código as lê mais**; pode removê-las:

`PREFIX`, `BOT_NAME`, `SAVE_HISTORY`, `DEFAULT_AUTOMOD`, `AUTOMOD_MODE`, `LOG_WEBHOOK_URL`, `APPEAL_CHANNEL_ID`, `AVISOS_URL`, `AUTOMOD_WHITELIST`, `SEND_ENVIRONMENT_INFO`, `KEEP_MUSIC_EMBED`, `SYSTEM_PROMPT`, `YTDLP_EXTRA_FLAGS`, `YUI_DEV_APPROVAL`, `YUI_DEV_MAX_STEPS`, `YUI_DEV_PROJECTS_FILE` (as três últimas eram da aba Código, removida; veja a [seção 9](#-9-yui-core-aprovação-local-e-yui-dev)).

(O prefixo agora é `COMMAND_PREFIX`; o nome é `AI_BOT_NAME`; o prompt de sistema é `AI_SYSTEM_PROMPT`; o AutoMod é configurado por servidor com os comandos de moderação; as flags extras do yt-dlp são fixas em `src/config/index.js`. Desde 26/11/2026 os ajustes que algumas delas prometiam têm nomes novos, também no painel: `YUI_SALVAR_HISTORICO`, `YUI_AUTOMOD_PADRAO`, `YUI_AUTOMOD_MODO_PADRAO`, `YUI_CANAL_APELACOES`, `YUI_IA_CONTEXTO_DO_SERVIDOR` e `YUI_MUSICA_MANTER_CARTAO`; os nomes antigos continuam ignorados, para um valor esquecido num `.env` não voltar a valer de surpresa. O `src/config/config.json` não é lido ao iniciar e, desde 26/11/2026, também não é mais gravado pelo painel do Discord, que grava no cofre do painel.)

---

## 🧩 11. Cérebro separado e dois processos

**Nada disto está ligado na produção.** Sem `YUI_CEREBRO_EXTERNO=true`, a Yui roda num processo só, como sempre. O desenho está em [ETAPA3_DONOS_E_CONTRATO.md](../ETAPA3_DONOS_E_CONTRATO.md) e a operação em [RELATORIO_ETAPA4_OPERACAO.md](../RELATORIO_ETAPA4_OPERACAO.md).

| Variável | Descrição | Padrão |
|----------|-----------|--------|
| `YUI_CEREBRO_EXTERNO` | `true` separa o cérebro (`node src/cerebro.js`) do bot (`node src/index.js`). Com a tarefa rodando `node src/supervisor.js`, o supervisor sobe os dois em ordem | `false` |
| `YUI_DB_OWNER_ROLE` | Papel do processo dono dos bancos (`cerebro` ou `bot`). **Não vai no `.env`**: cada entrada define o seu | — |
| `YUI_DB_NATIVE` | Bancos no motor nativo (`node:sqlite`, WAL): `*` ou a lista de nomes. Fora da produção ([procedimento](../PROCEDIMENTO_MIGRACAO_BANCO_NATIVO.md)) | — |
| `YUI_CHANNEL_PORT` | Porta do canal local cérebro ↔ bot (só 127.0.0.1) | `3941` |
| `YUI_CHANNEL_SECRET_FILE` | Arquivo do segredo do canal (permissão restrita, trocado a cada subida do cérebro) | `secrets/channel-secret.json` |
| `YUI_AUDIT_FILE_BOT` | Auditoria do bot separado (o cérebro grava a principal) | `core-audit-bot.jsonl` ao lado da principal |
| `YUI_CEREBRO_AI_BACKEND` | Backend de IA do cérebro (nunca o `legacy-chain`, que depende do bot) | `gateway` |
| `YUI_CEREBRO_LEMBRETES_MS` | Intervalo da conferência dos lembretes no cérebro | `60000` |
| `YUI_CEREBRO_DM_TIMEOUT_MS` | Prazo de cada DM pedida ao bot | `30000` |
| `YUI_CHAT_ESPERA_CEREBRO_MS` | Conversa pelo cérebro (etapa 5): quanto um pedido espera o cérebro voltar (um religamento) antes de a Yui responder "está indisponível agora". Passado esse tempo com o cérebro ainda fora, os pedidos seguintes recebem o aviso na hora (a fila não fica presa) | `15000` |
| `YUI_CHAT_TURN_TIMEOUT_MS` | Prazo de cada passo da conversa no cérebro (`chat.turn`; a IA pode demorar trocando de provedor). Vale no bot e no cérebro | `300000` |
| `YUI_SUPERVISOR_SAUDE_MS` / `YUI_SUPERVISOR_PRAZO_SAUDE_MS` / `YUI_SUPERVISOR_FALHAS` | Pergunta de saúde a cada processo, prazo da resposta e quantas respostas perdidas seguidas contam como travado | `15000` / `5000` / `3` |
| `YUI_SUPERVISOR_ESPERA_MIN_MS` / `YUI_SUPERVISOR_ESPERA_MAX_MS` / `YUI_SUPERVISOR_ESTAVEL_MS` | Espera crescente para religar (dobra a cada queda seguida até o máximo) e quanto tempo de pé zera a contagem | `5000` / `60000` / `300000` |
| `YUI_SUPERVISOR_SUBIDA_MS` / `YUI_SUPERVISOR_ESPERA_CEREBRO_MS` | Prazo para cada processo avisar "pronto" e quanto o bot espera o cérebro antes de subir sem ele | `900000` / `120000` |
| `YUI_SUPERVISOR_ESTADO_MS` | De quanto em quanto tempo, sem mudança, o supervisor renova o `logs/supervisor-estado.json` (o watchdog estranha depois de 3 min sem renovação) | `30000` |
| `YUI_SUPERVISOR_REINICIO_ATRASO_MS` | Reinício controlado pedido pelo dono no app (só com o cérebro separado): quanto o supervisor espera antes de parar o bot e o cérebro, para a resposta HTTP do pedido sair primeiro | `700` |
| `YUI_SUPERVISOR_DISCORD_FORA_MS` / `YUI_SUPERVISOR_CANAL_FORA_MS` | Discord fora, ou bot sem o canal com o cérebro pronto, por esse tempo = religa o bot | `600000` / `600000` |
| `YUI_SUPERVISOR_PARADA_MS` / `YUI_SUPERVISOR_UNICO_REINICIO_MS` | Prazo do desligamento limpo antes de encerrar pelo handle; intervalo de religar no modo único | `20000` / `15000` |
| `YUI_SUPERVISOR_SAIDA` | Saída dos processos filhos: `ignorar` (o log de cada um já vai para `logs/app-*.log`), `herdar` (console) ou `arquivo` (`logs/<papel>-saida.log`) | `ignorar` |
| `YUI_TESTE_IA_FALSA`, `YUI_TESTE_IA_FALSA_CONTROLE` | **Só testes** (valem só com `NODE_ENV=test`): IA falsa no cérebro; o arquivo de controle simula a IA lenta (`atrasoMs`) ou fora do ar (`falhar`) | — |
| `YUI_TESTE_CHAT_PAUSA_GRAVACAO` | **Só testes** (vale só com `NODE_ENV=test`): `antes:<ms>` ou `depois:<ms>` pausa o cérebro antes ou depois de gravar a troca de um turno, para o teste derrubá-lo no meio da gravação | — |
| `YUI_DM_NONCE_JANELA_MS` | Na reconciliação de uma DM sem acesso ao histórico, até quanto tempo depois da primeira tentativa a `nonce` do Discord ainda é confiável para não duplicar. Passado isso, o aviso fica **incerto** para o dono decidir | `60000` |
| `YUI_TESTE_DISCORD_FALSO`, `YUI_TESTE_DISCORD_FALSO_ARQUIVO`, `YUI_TESTE_DISCORD_FALSO_ATRASO_MS`, `YUI_TESTE_DISCORD_FALSO_CONTROLE`, `YUI_TESTE_DISCORD_FALSO_ENTRADA`, `YUI_TESTE_DISCORD_FALSO_CANAL` | **Só testes** (valem só com `NODE_ENV=test` e o cérebro separado): o bot não faz login; as DMs vão para um arquivo que faz o papel do Discord (nonce e histórico da DM); o arquivo de controle simula Discord sem histórico e atrasos; cada linha nova do arquivo de entrada vira uma mensagem recebida pelo `messageCreate` de verdade, e as respostas vão para o arquivo do canal (que também faz o papel do "servidor" das mensagens: o bot relê e edita o "Processando..." por ele) | — |
| `YUI_CEREBRO_MAX_TOKENS` | Etapa 6: limite de tokens da resposta **por provedor** no cérebro. JSON (`{"groq":2048,"huggingface":512}`) ou um número para todos (64 a 8192). Vence o `YUI_REPLY_MAX_TOKENS` e o padrão. JSON inválido é ignorado (com aviso no log) | — |
| `YUI_MAX_TOKENS_TETO` | Etapa 6: teto global de segurança do tamanho da resposta (256 a 8192): no cérebro e, desde os ajustes da revisora, também no **app** (nos dois modos). Nenhum provedor recebe mais que isto. O Discord no processo único não usa o teto | `4096` |
| `YUI_CEREBRO_BUSCA_AUTOMATICA` | Etapa 6: a busca automática do `/yui` (e do "jogo não encontrado" da fila) roda no cérebro, **decidida pelo contexto** (ajustes da revisora): só quando a pergunta pede fonte externa (pedido explícito, assunto atual, documentação ou fonte). `false` desliga (a pesquisa pelo agente continua) | `true` |
| `YUI_CEREBRO_BUSCA_RESERVA` | Ajustes da revisora na etapa 6: reserva da cota de busca, em % (0 a 90). Quando sobram até isto do limite por hora da pessoa (`YUI_SEARCH_USER_PER_HOUR`), do teto global por hora (`YUI_SEARCH_GLOBAL_PER_HOUR`) ou, com todos os buscadores com teto mensal, da cota do mês (no mínimo 1 busca), o `/yui` não começa a busca que a pessoa não pediu e avisa; o pedido explícito ("pesquise...") ainda busca. `0` desliga o aviso | `20` |
| `YUI_PESQUISA_RETOMADA` | Ajustes da revisora na etapa 6: o diário da pesquisa no cérebro (`<DATABASE_DIR>/pesquisa-retomada/`, um arquivo por pessoa, nome = hash do id). Depois de um reinício do cérebro, a mesma chave retoma de onde parou: busca concluída e guardada não roda de novo; busca enviada sem resultado vira "incerta" e tem UMA nova tentativa. **Falhar fechado (revisão da revisora da etapa 8):** com o diário ligado, nenhuma pesquisa (privada ou pública, automática ou explícita) envia a busca ao buscador se a marca de envio não grava no disco; a Yui continua conversando e responde, sem dizer a causa, "Não consegui realizar a pesquisa agora. Posso continuar ajudando com o que já sei." `false` desliga o diário **de propósito** (escolha explícita do dono: a pesquisa perdida roda de novo, como antes, e a busca sai sem a marca) | `true` |
| `YUI_PESQUISA_RETOMADA_MIN` | Validade (minutos, de 1 a 1440) de cada pesquisa no diário da retomada. Vencida, sai do disco | `30` |
| `YUI_PESQUISA_RETOMADA_PRIVADA` | **REMOVIDA** (segunda revisão da revisora, §12 e §13 do [relatório da etapa 6](../RELATORIO_ETAPA6_PESQUISA.md)): a pesquisa PRIVADA nunca guarda conteúdo em disco (só o estado, a chave em hash, as etapas e os horários); interrompida por um reinício, a Yui pede para mandar de novo e não pesquisa sozinha. Se ainda estiver no `.env`, é ignorada e o log do cérebro avisa uma vez | — |
| `YUI_COTA_HORA_DISCO` | Segunda revisão da revisora na etapa 6: os contadores POR HORA da cota de busca (por pessoa e o global) ficam também em disco no cérebro (o dono da cota), em `search-budget-hora.json` ao lado do `YUI_SEARCH_BUDGET_FILE` (gravação atômica a cada busca aceita, antes de ela sair; só instantes e um hash do id da pessoa). Num reinício, as buscas da última hora voltam a contar, cada uma no instante dela (a janela de 1 h continua certa). **Etapa 8:** vale também no **processo único** (o dono do arquivo é o próprio processo; com o cérebro separado, o dono é o cérebro e o bot nunca grava). Quem grava pega uma trava de dono (`search-budget-hora.json.owner`): se ela é de outro processo vivo, este não grava (fica só na memória, com aviso no log); a busca que não chegou a nenhum provedor (nenhum ativo, todos descansando, cota mensal cheia, cancelada, ou só aproveitou uma busca idêntica em andamento) devolve a vaga (sem despacho, sem cobrança). **Um dono só, nenhuma cota independente em memória (revisão da revisora da etapa 8):** o processo que **não tem a trava** (esperando a de outro processo vivo ou o prazo de abandono de um dono morto, com a trava perdida, com erro na trava, ou o **bot separado**, que nunca busca) **não começa nenhuma busca externa**: a Yui continua conversando e, no lugar da pesquisa, responde o texto único (sem dizer a causa): "Não consegui realizar a pesquisa agora. Posso continuar ajudando com o que já sei." (por até ~75 s depois de uma queda, enquanto a trava do dono morto não vence). Se o registro da cota em disco não grava (disco cheio, somente leitura), a busca também não sai. **Nenhum caminho de busca contorna o dono da cota:** a busca do agente de código do app (`src/core/dev/web-search.js`) também passa pelo mesmo `searchWeb` (cota por hora e mensal, dono da cota e teto global), como consulta **privada** (nunca em cache nem compartilhada) e com o id do dono. **Reutilização cancelada:** quem só aproveitava uma busca pública idêntica em andamento e a vê cancelada por quem a iniciou (razão `dono`) pode fazer a **própria** busca, com cobrança normal, se tiver reserva própria (limite por pessoa, teto global e a porta de saída); não repete se ele mesmo cancelou, por política, por prazo ou por razão desconhecida, e no máximo uma vez (vários esperadores se juntam numa única nova busca) `false` é a **escolha explícita do dono** de voltar a só memória (zera num reinício) nas duas configurações: as buscas seguem saindo, com o aviso no log e `desligada` no diagnóstico (não é uma falha) | `true` |
| `YUI_CEREBRO_COMENTARIOS_MAX` | Etapa 7: quantos comentários fora da fila (o comentário curto embaixo do embed do `/steam_jogo` e do `/converter_moeda`, `chat.comentario`) podem rodar ao mesmo tempo no cérebro (1 a 20). Acima disso, o comando sai sem comentário na hora (o embed não espera) | `4` |
| `YUI_COMENTARIO_PRAZO_MS` | Etapa 7: quanto o bot espera o comentário do cérebro (5000 a 300000 ms). Sem resposta a tempo (ou com o cérebro fora além de `YUI_CHAT_ESPERA_CEREBRO_MS`), o embed sai sozinho, sem comentário. Vale no bot e no cérebro | `45000` |
| `YUI_IA_PERFIS` | **Etapa 9 (perfis de IA no Motor 0; nada liga por padrão):** o JSON dos perfis de IA (`conversa`, `rapido`, `pesquisa`, `raciocinio`, `privado`, `visao` e o `local`, reservado e desligado). Cada perfil: `modelo` (o id do combo do OmniRoute que vai no campo `model`), `maxTokens`, `privacidade` explícita (`geral` ou `privada`) e `provedor` (um provedor cadastrado na Yui; padrão `omniroute`); o `privado` ainda leva `chaveVinculada: true`, `provedoresPermitidos` e `decisao`. Validado na subida (modelo com `chaos` e campo de agente como persona ou permissão são recusados). Sem isto, a Yui segue **exatamente** como hoje. Detalhes abaixo e no [relatório da etapa 9](../RELATORIO_ETAPA9_PERFIS_IA.md) | — |
| `YUI_IA_PERFIS_ARQUIVO` | Etapa 9: o caminho de um arquivo com o mesmo JSON dos perfis. A variável `YUI_IA_PERFIS` vence o arquivo, perfil por perfil; o arquivo trocado é relido sozinho (e a rota privada volta a exigir verificação) | — |
| `YUI_IA_PERFIL_TIMEOUT_MS` | Etapa 9: o tempo máximo de UMA chamada por perfil ao OmniRoute (500 a 300000 ms). Passado o tempo, o perfil geral cai no fluxo de hoje e o privado falha fechado | `60000` |
| `YUI_IA_SONDA_INTERVALO_S` | Etapa 9: o intervalo mínimo (1 a 86400 s) entre as sondas que o cérebro tenta sozinho, em segundo plano, quando a rota privada ainda não foi verificada ou a última sonda falhou por rede. Padrão **5 minutos** (decisão da revisora, 18/11/2026). `0` desliga as sondas sozinhas (ficam só a da subida e o pedido explícito). A rota **bloqueada** nunca é sondada sozinha | `300` |
| `YUI_IA_SONDA_MAX_TENTATIVAS` | Etapa 9: quantas sondas **seguidas** podem falhar antes de as sozinhas **pararem** (1 a 1000). Cada falha fica registrada (contagem, motivo e há quanto tempo, no diagnóstico, e uma linha de aviso no log). Pausadas, só voltam por um pedido de propósito (a subida do cérebro ou o dono), por uma configuração nova ou por um reinício. Uma sonda válida zera a conta | `12` |
| `YUI_IA_ESCALADA`, `YUI_IA_ESCALADA_CONTEXTO_CHARS` | Etapa 9: a escalada da conversa para o perfil `raciocinio`. `YUI_IA_ESCALADA`: `on` (os três sinais), `off` ou uma lista (`codigo,planejamento,contexto`). `YUI_IA_ESCALADA_CONTEXTO_CHARS` (a partir de 500): quantos caracteres (histórico mais o pedido) contam como contexto longo | `on` / `8000` |
| `YUI_MOTOR_AGENTE` | Etapa 9 (só a interface): o motor do agente. `nativo` (Motor 0) é o único implementado. `mastra` (Motor 1) **não está implementado**: o cérebro recusa, registra no log e na auditoria, mostra no diagnóstico e continua no nativo | `nativo` |
| `YUI_PROCESSANDO_VALIDADE_MIN` | Etapa 6: por quanto tempo (minutos, de 1 a 10080) o bot guarda o "Processando..." de um turno para avisar depois de uma queda. Vencido, o registro é descartado sem editar nada | `1440` |
| `YUI_MONITORES` | Etapa 16 (proatividade; **só com o cérebro separado**): liga os **monitores de busca** do dono ("me avisa quando sair o patch X", "meus monitores", "cancela o monitor 2"). **Dependem da pesquisa privada liberada ao dono** (`YUI_PRIVATE_SEARCH=owner` ou `all`, relida a cada pedido e a cada busca: desligada, não criam, não buscam, não gastam cota e não enviam a consulta; ficam adiados e voltam sozinhos). O pedido é lido por código (sem IA em nenhum ponto; só o dono, só mensagem dirigida à Yui); o assunto passa pela limpeza de dados pessoais da pesquisa privada antes de gravar e antes de cada busca (falha fechada: o monitor nem é criado); a cada `YUI_MONITORES_MS` o cérebro busca pela porta central de pesquisa (busca privada, com cota própria) e, se a assinatura dos 3 primeiros resultados mudou (e não é a primeira checagem), manda UMA DM curta ao dono pelo mesmo caminho dos lembretes (estados e reconciliação: nunca em dobro). No máximo 5 ativos; prazo padrão 14 dias (máximo 60); intervalo 6 h (mínimo 60 min). Estado em `<DATABASE_DIR>/monitores.json` (dono: o cérebro; só o hash dos resultados, nunca o texto; **o assunto limpo fica em texto puro enquanto o monitor está ativo ou pausado e é apagado ao cancelar, vencer ou encerrar; o arquivo não entra no backup**). Veja [Monitores](MONITORES.md) | `false` |
| `YUI_MONITORES_MS` | Etapa 16: de quanto em quanto tempo o laço dos monitores olha quais estão devidos (de 200 ms a 24 h) | `600000` |
| `YUI_MONITORES_RESERVA` | Etapa 16: a reserva da cota de busca para a conversa, em % do limite por hora (0 a 90; `0` = sem reserva). Os monitores só buscam enquanto sobra mais que isso do teto global, do limite da identidade deles e (com teto mensal em todos os buscadores) da cota do mês; cota cheia ou porta de saída fechada adia a passada sem custo e sem erro | `10` |
| `YUI_ALERTAS_EVENTOS` | Etapa 16 (proatividade): liga os **alertas por evento** do cérebro: disco, memória, internet e religadas do supervisor. Cada um chama o `alertOwner` de sempre (DM curta ao dono, com o limite por hora dele) e tem o **seu intervalo de repetição**, fixo no código: disco 12 h, memória 3 h, internet 2 h (o aviso do supervisor segue o `YUI_ALERTS_COOLDOWN_MINUTES`). Sem a chave, nada roda. Veja [Monitores](MONITORES.md) | `false` |
| `YUI_ALERTAS_EVENTOS_MS` | Etapa 16: de quanto em quanto tempo os alertas por evento conferem (de 200 ms a 24 h) | `300000` |
| `YUI_ALERTA_DISCO_GB` | Etapa 16: avisa quando o espaço livre no disco dos dados (`DATABASE_DIR`) fica abaixo disto, em GB. `0` desliga a verificação | `5` |
| `YUI_ALERTA_RAM_MB`, `YUI_ALERTA_RAM_MIN` | Etapa 16: avisa quando a RAM livre fica abaixo de `YUI_ALERTA_RAM_MB` (MB; `0` desliga) por pelo menos `YUI_ALERTA_RAM_MIN` minutos seguidos (um pico curto não avisa; `0` = na hora) | `400` / `5` |
| `YUI_ALERTA_INTERNET_ALVO` | Etapa 16: o alvo da sonda de internet, `host` ou `host:porta` (padrão da porta: 443), uma conexão TCP sem enviar nada. 3 sondas seguidas falhando avisam o dono (e a volta gera um segundo aviso curto). **Vazio desliga**, que é o padrão. Em teste (`NODE_ENV=test`) um alvo fora do computador não é sondado | vazio |
| `YUI_TESTE_MONITORES_BUSCA_FALSA`, `YUI_TESTE_MONITORES_CONTROLE`, `YUI_TESTE_MONITORES_REGISTRO`, `YUI_TESTE_MONITORES_INTERVALO_S` | **Só testes** (valem só com `NODE_ENV=test`): a busca falsa dos monitores (sem rede; o arquivo de controle troca a "variante" dos resultados, simula falha, pesquisa indisponível e título hostil; o registro anota cada busca) e o intervalo de todos os monitores em segundos, para os testes com processos de verdade não esperarem horas | — |
| `YUI_TESTE_BUSCA_FALSA`, `YUI_TESTE_BUSCA_FALSA_CONTROLE`, `YUI_TESTE_BUSCA_FALSA_REGISTRO`, `YUI_TESTE_BUSCA_FALSA_COTA` | **Só testes** (valem só com `NODE_ENV=test`): buscadores e leitor de páginas falsos no cérebro; o controle simula a busca lenta (`atrasoMs`), fora do ar (`falhar`) ou sem resultados (`semResultados`); o registro guarda uma linha por busca e por leitura (o teste conta quantas buscas rodaram); com `..._COTA=true` cada busca falsa passa pela cota por hora de verdade (o teste confere a contagem depois de uma retomada). A IA falsa ganhou `atrasoSinteseMs` no arquivo de controle (só a síntese da pesquisa fica lenta) | — |
| `YUI_TESTES_EXTERNOS`, `YUI_REGISTRO_EXTERNOS` | **Só testes** (rodada depois da revisão da revisora da etapa 8): `YUI_TESTES_EXTERNOS=true` é a chave que liga os testes que acessam serviços ou programas de verdade (`npm run test:externos`, o Reddit de verdade, a voz do Windows, o Deezer, o spotdl, o PowerShell dos downloads...); sem ela o executor (`scripts/run-externos.mjs`) não roda nada e sai com o código 3. Esses testes **nunca** entram na CI. `YUI_REGISTRO_EXTERNOS` aponta o registro falso que o `test:cobertura-bloqueio` usa (vale só com `NODE_ENV=test`). O registro verdadeiro é `tests/externos.json`. Não vão no `.env` | — |
| `YUI_TESTE_STEAM_FALSA` | **Só testes** (vale só com `NODE_ENV=test` e o Discord falso): etapa 8, a loja da Steam responde por um dublê no bot (`src/discord/steamFalsa.js`), sem rede; o nome do jogo devolvido é "Jogo <o que foi pedido>" (`tests/test-steam-jogo-processos.js`) | — |
| `YUI_TESTE_BLOQUEIO_REGISTRO`, `YUI_TESTE_BLOQUEIO_PORTAS`, `YUI_TESTE_BLOQUEIO_PAPEL` | **Só testes** (lidas só por `tests/helpers/bloqueioExterno.mjs`, que exige `NODE_ENV=test`): o bloqueio de integração externa dos testes com processos de verdade registra cada tentativa de rede, DNS, UDP ou programa no arquivo do registro; as portas que os processos do teste escutam ficam no arquivo de portas (o loopback só vale para elas) | — |
| `YUI_TESTE_BLOQUEIO_TESTE`, `YUI_TESTE_BLOQUEIO_LIBERAR`, `YUI_TESTE_BLOQUEIO_LIBERACOES` | **Só testes** (lidas só por `tests/helpers/bloqueioExterno.mjs`): segunda revisão da revisora na etapa 6, sem exceção global: o nome do teste, as exceções que ESTE teste declarou (`programa:<nome>`, `worker:parseWorker`, `node:com-bloqueio`, cada uma com o motivo) e o arquivo onde ficam a declaração de cada exceção (qual teste a abriu) e cada uso dela | — |

**Limite de tokens da resposta: qual vale em cada caso (etapa 6 e os ajustes da revisora: limites unificados).** Em todo canal, o limite efetivo é o **menor** entre (1) a configuração do canal, (2) a capacidade do provedor (Groq e Gemini 8192; Hugging Face, OpenRouter, Together e Pollinations 4096; Cloudflare 2048; um provedor próprio do `YUI_GATEWAY_CUSTOM` pode declarar `"maxTokens"`; sem declaração, 4096) e (3) o teto global `YUI_MAX_TOKENS_TETO` (4096). A tabela mora em `src/core/ai/limitesTokens.js`.

- **Discord no processo único:** nada mudou. A cadeia do bot usa o limite de cada provedor (`local` 1024, `gemini` 2048, `cloudflare` 1024, `pollinations` 1024, `hf` 512, `groq` 1024, `gateway` 1024, `horde` 256), o `YUI_REPLY_MAX_TOKENS` sobe todos e o painel do Discord ajusta cada um (sem o teto global: o que vai ao provedor é idêntico ao de antes).
- **Discord pelo cérebro** (`YUI_CEREBRO_EXTERNO=true`: a conversa, o `/yui` e a síntese da pesquisa): o configurado é o ajuste do **painel do Discord** para o provedor equivalente (o bot manda como fato do canal: `maxTokens`) > `YUI_CEREBRO_MAX_TOKENS` do provedor > `YUI_REPLY_MAX_TOKENS` > o padrão da cadeia do bot para o mesmo provedor (OpenRouter, Together e os próprios usam o do `gateway`, 1024; o `local` e o `horde` da cadeia não têm equivalente no Gateway). O backend `openai-compatible` usa o `AI_MAX_TOKENS` (1500) abaixo do teto.
- **App** (`/v1/chat` e o agente, nos dois modos): o configurado é o `AI_MAX_TOKENS` (1500), cortado pela capacidade de cada provedor do Gateway e pelo teto (`openai-compatible`: só pelo teto). Pelo backend `legacy-chain` (a cadeia do bot, só no processo único), o configurado continua sendo o da cadeia, agora cortado pela capacidade e pelo teto. Com os padrões, nada muda; muda só quando a capacidade ou o teto ficam abaixo do configurado (a lista está no §11 do [relatório da etapa 6](../RELATORIO_ETAPA6_PESQUISA.md)).
- **`AI_MAX_TOKENS` inválido** (segunda revisão da revisora, §12): a mesma regra no Discord (o `openai-compatible` do cérebro) e no app: vale um número inteiro a partir de 64 (acima do teto global, o teto corta). Vazio = o padrão 1500. Qualquer outra coisa (texto, 0, negativo, abaixo de 64, "1500abc") vale o padrão 1500, **sem esconder o erro**: vai para o log UMA vez (na subida dos dois processos) e aparece no relatório diário de saúde e no `/v1/health` (`avisosDeConfiguracao`), junto com `YUI_CEREBRO_MAX_TOKENS`, `YUI_MAX_TOKENS_TETO` e `YUI_REPLY_MAX_TOKENS` inválidos.
- **O painel do Discord vence só no Discord:** no Discord pelo cérebro a ordem é painel > `YUI_CEREBRO_MAX_TOKENS` > padrão, sempre dentro da capacidade do provedor e do teto; o **app nunca herda o ajuste do painel** (pela cadeia do bot no processo único, o app usa a configuração da cadeia SEM o ajuste do painel).

A tabela em uso aparece na saúde do cérebro (`limitesTokens`).

### Perfis de IA e o OmniRoute (etapa 9, só local, só com provedores falsos nos testes)

Guia completo (configuração, rota privada, verificação e teste do cabeçalho): [Perfis de IA e a rota privada](PERFIS_IA.md). Detalhes, provas e pendências no [relatório da etapa 9](../RELATORIO_ETAPA9_PERFIS_IA.md); o contrato está no §12 de [ETAPA3_DONOS_E_CONTRATO.md](../ETAPA3_DONOS_E_CONTRATO.md). **Nada disto está ligado, e nenhum perfil aponta para o OmniRoute real nem para o combo `yui-gemini`.** Só vale com `YUI_CEREBRO_EXTERNO=true` (o cérebro escolhe o perfil de cada chamada); sem nenhum perfil configurado, o que vai ao provedor é idêntico ao de hoje.

- **O que é um perfil:** uma modalidade de execução da IA, não um agente. Ele diz só o `modelo` (o combo), o `maxTokens`, a `privacidade` e o `provedor` cadastrado na Yui. Não tem persona, memória, ferramentas nem permissão (um campo desses é recusado). O modelo escolhido **não concede permissão nenhuma**: o motor de políticas e o `guardToolCall` valem igual para qualquer perfil.
- **Quem escolhe o quê:** o cérebro escolhe o **perfil** (regras simples, sem chamar IA); o **OmniRoute** escolhe o provedor dentro do combo. A Yui não tem um segundo roteador: cada chamada por perfil é UMA só ao OmniRoute.
- **Exemplo do mapeamento PROPOSTO** (só como exemplo; nunca ligado por padrão, e os combos `auto`, `auto/fast` e `auto/smart` precisam ser conferidos no OmniRoute real antes de usar). O `provedor` de cada perfil é um provedor cadastrado na Yui (`YUI_GATEWAY_CUSTOM` ou o painel); `omniroute` é o do template (anônimo) e `omniroute-privado` seria outro cadastro, **não anônimo**, com a chave vinculada ao combo privado:

```json
{
  "conversa":   { "modelo": "auto",       "maxTokens": 1024, "privacidade": "geral", "provedor": "omniroute" },
  "rapido":     { "modelo": "auto/fast",  "maxTokens": 256,  "privacidade": "geral", "provedor": "omniroute" },
  "pesquisa":   { "modelo": "auto/smart", "maxTokens": 2048, "privacidade": "geral", "provedor": "omniroute" },
  "raciocinio": { "modelo": "auto/smart", "maxTokens": 4096, "privacidade": "geral", "provedor": "omniroute" },
  "visao":      { "modelo": "<combo com suporte comprovado a imagens>", "maxTokens": 1024, "privacidade": "geral", "provedor": "omniroute" },
  "privado":    { "modelo": "<combo autenticado e exclusivo>", "maxTokens": 1024, "privacidade": "privada", "provedor": "omniroute-privado",
                  "chaveVinculada": true, "provedoresPermitidos": ["<provedor privado 1>", "<provedor privado 2>"],
                  "decisao": { "formato": "pares", "campoProvedor": "<o campo do provedor no cabeçalho, depois de confirmado>" } }
}
```

- **Nunca `auto/chaos`** (dispara um painel de modelos em paralelo e gasta cota): qualquer modelo com "chaos" é recusado na validação. O perfil `privado` também nunca usa um combo virtual (`auto`, `auto/...`), porque eles misturam provedores anônimos.
- **Qual perfil em cada ponto** (o seletor do cérebro, `src/cerebro/seletorPerfil.js`): chamada **privada** (a do dono em DM, a que leva memória pessoal ou texto de anexo, e o otimizador da busca, que já é sensível): `privado`; imagem anexada: `visao`; a conversa principal e o `/yui`: `conversa`, com a **escalada** para `raciocinio` por sinais simples (bloco ou erro de código, pedido de plano ou comparação, contexto longo; ajustável por `YUI_IA_ESCALADA` e `YUI_IA_ESCALADA_CONTEXTO_CHARS`); a síntese da pesquisa: `pesquisa`; os comentários do `/steam_jogo` e do `/converter_moeda` e a voz: `rapido`. Perfil não configurado: `rapido`, `pesquisa` e `raciocinio` descem para `conversa`; sem `conversa`, o fluxo de hoje.
- **Falha da rota:** perfil **geral** que falha por inteiro (rede, tempo, 429, 500, resposta vazia ou provedor não cadastrado) cai no fluxo de hoje, **registrando** o fallback (contador e diagnóstico). O perfil **privado nunca cai** em outra rota nem em rota anônima: **falha fechada**, com uma mensagem curta. Um perfil geral nunca atende uma chamada privada.
- **O perfil privado (falha fechada, decisão da revisora):** só liga com a configuração **completa** (privacidade `privada`, `chaveVinculada`, `provedoresPermitidos`, o formato estrito `decisao` e o provedor da Yui cadastrado como **não anônimo** e com chave) **e** depois de uma **verificação prévia** (uma sonda sem conteúdo privado, pela mesma rota e chave, na subida do cérebro): o cabeçalho `X-OmniRoute-Decision`, lido por um leitor **estrito**, tem de nomear um provedor da lista. Em cada chamada privada real, cabeçalho ausente, inválido, em formato desconhecido ou com provedor fora da lista = a resposta **não é entregue**, a rota fica **bloqueada** (só volta por nova verificação pedida de propósito), o dono recebe um aviso (no máximo um por hora) e a auditoria registra. **O formato do cabeçalho:** o OmniRoute devolve `strategy=<nome|single>; provider=<APELIDO>; latency_ms=<n>`, e o leitor estrito (`decisao` = formato `pares` com o campo `provider`) compara o apelido com `provedoresPermitidos`. Ainda **não está provado** que, numa combinação com fallback, o campo `provider` seja o provedor que de fato respondeu: o teste real (`scripts/testar-cabecalho-omniroute.mjs`, veja [Perfis de IA](PERFIS_IA.md)) precisa confirmar isso antes de ligar o perfil privado; sem a definição do `decisao`, o perfil privado simplesmente não habilita. Os perfis gerais usam um leitor **tolerante**, só para o diagnóstico (cabeçalho ausente ou estranho vira "não confirmado" e a conversa segue).
- **Limite de tokens:** o menor entre o `maxTokens` do perfil, a capacidade **conhecida** do provedor (a declarada no cadastro ou a da tabela da Yui; desconhecida não se inventa) e o teto global (`YUI_MAX_TOKENS_TETO`), e **nunca passa de 4096** nas chamadas por perfil.
- **Diagnóstico:** `GET /v1/admin/diagnostico` ganhou `perfisDeIa` (perfis, contadores, as últimas chamadas com perfil, combo, provedor, estratégia, fallback, limite, latência e resultado, e o estado da rota privada: `desligada`, `incompleta`, `nao-verificada`, `validada`, `nao-validada` ou `bloqueada`) e `motorAgente`. Nunca leva chave, cabeçalho, prompt nem conteúdo privado.

### Clima e pesquisa por intenção no chat (só com o cérebro separado)

Duas funções do chat decididas por código (não pelo modelo), no passo principal da conversa do cérebro, só em chamada **dirigida** à Yui (menção, DM, `/yui`; nunca conversa espontânea, voz nem o log de terceiros do `/chat_resumo`). Sem `YUI_CEREBRO_EXTERNO=true` o chat segue o caminho de sempre.

| Variável | O que faz | Padrão |
|---|---|---|
| `YUI_CLIMA` | O pedido de clima, tempo, temperatura, chuva ou previsão ("como está o clima em Manaus?", "vai chover hoje em São Paulo?", "clima de Cuiabá-MT essa semana") vira uma consulta ao Open-Meteo, feita **só pelo cérebro**, e a Yui responde com os números. Reconhece o local ("Cidade", "Cidade-UF", "Cidade, UF") e o quando (hoje, agora, amanhã, depois de amanhã, a semana, o fim de semana, um dia da semana). Vale na DM do dono, na DM de outras pessoas e nos servidores, sem precisar de `YUI_PRIVATE_SEARCH`. Conversa que só cita a palavra ("tempo de download", "clima da reunião") não dispara. O local só vale se for um nome com cara de lugar, colado ao pedido; sinais fracos ("tá quente", "vai esfriar") só valem com "?" ou com o local dito, e nunca com assunto figurado ("o servidor tá quente"); a mensagem com outro pedido junto (baixar, lembrar, criar...) segue o caminho de sempre. `false` desliga | `true` |
| `YUI_CLIMA_CIDADE_PADRAO` | A cidade usada quando a pessoa pede o clima sem dizer o local (texto livre, por exemplo `Curitiba-PR`). Vazia, a Yui pergunta "De qual cidade?" e usa como o local a próxima fala da mesma pessoa na mesma conversa, só em até 10 minutos e só se ela parecer o nome de um lugar (a pergunta fica apenas na memória do processo) | vazio |
| `YUI_CLIMA_POR_HORA` | Limite de consultas ao Open-Meteo por hora: `20` vale por pessoa; `20,300` vale por pessoa e no total. `0` tira o limite daquela conta; valor inválido volta ao padrão. A consulta atendida pelo cache não gasta vaga, a chamada que nem chegou a sair devolve a vaga e qualquer dúvida na conta recusa a consulta | `20,300` |
| `YUI_PESQUISA_POR_INTENCAO` | A pergunta que pede um dado externo **atual** (resultado de jogo, "já saiu o trailer do GTA 6?", preço ou estoque hoje, "está fora do ar?", horário de jogo, patch, última versão) pesquisa na web antes de responder, mesmo sem a palavra "pesquise", pela mesma busca automática de sempre (cota por hora, reserva da cota, dono da cota, diário da retomada e falha fechada). `off` desliga; `servidor` vale só nos servidores; `dono` vale nos servidores e na **DM do proprietário**; `todos` é reservado e hoje vale o mesmo que `dono` (a DM de outras pessoas e os canais privados ficam como antes). Não dispara em conversa comum, opinião, código, pedido de ferramenta própria (baixar, imagem, música, Steam, câmbio, clima) nem no pedido explícito ("pesquise ...", que já vai ao agente de pesquisa). Só vale com um tópico, serviço ou produto reconhecido (a inicial maiúscula não basta) e não dispara com primeira pessoa, saúde, nome de pessoa, assunto doméstico nem com outro pedido junto (baixar, lembrar, criar...); quando a Agenda do Google ou uma skill assume o passo, a pesquisa não roda por cima. Na DM do proprietário exige também `YUI_PRIVATE_SEARCH` liberando o dono (`owner` ou `all`) e o agente de pesquisa ligado; só o pedido (sem a justificativa pessoal) vira consulta, só as categorias seguras (resultado esportivo, serviço fora do ar, lançamento de produto) pesquisam sozinhas (o resto pede "pesquise ..."), o registro de log fica mudo, e ela passa antes pela limpeza de dados pessoais; a busca é privada (sem cache, sem compartilhamento, sem otimizador por IA). Classificação incerta da conversa ou falha na limpeza: não pesquisa, e a Yui responde sem a web. Desligada junto com `YUI_CEREBRO_BUSCA_AUTOMATICA=false` | `dono` |
| `YUI_TESTE_CLIMA_URL` | **Só testes** (vale só com `NODE_ENV=test` e só um endereço `http://127.0.0.1:<porta>`): aponta o clima para o servidor local de um teste, no lugar do Open-Meteo. Não vai no `.env` | — |

**Como o clima funciona.** O cérebro geocodifica o nome do local (`geocoding-api.open-meteo.com`, só o nome, com `countryCode=BR`) e busca a previsão (`api.open-meteo.com`, só as coordenadas devolvidas), sem chave, com prazo de 6 segundos por chamada e **uma tentativa só**. Nada da conversa sai: nem o texto, nem o nome da pessoa, nem o canal. Os dados (números e textos curtos de uma tabela própria dos códigos de tempo) entram no prompt cercados como **dado externo não confiável**, e a Yui responde na própria voz. Com "Cidade-UF" a geocodificação escolhe o resultado do estado certo. Falha, limite, serviço fora do ar ou local não achado viram **uma frase fixa** ("Não consegui ver o clima agora. Tenta de novo daqui a pouco?" ou "Não achei essa cidade. Me diz o nome de novo, com o estado se puder?"), sem chamar a IA: o modelo nunca inventa o tempo. Cache de 10 minutos por cidade e dia; a mesma consulta ao mesmo tempo vira uma chamada só.

**Atribuição e licença.** Weather data by [Open-Meteo.com](https://open-meteo.com/) (licença CC BY 4.0). Location data based on [GeoNames](https://www.geonames.org/). O uso gratuito e sem chave do Open-Meteo vale para projetos **não comerciais** (limites do serviço: 600 chamadas por minuto, 5.000 por hora e 10.000 por dia); os limites da Yui ficam bem abaixo.

---

## 📅 12. Google: Agenda e Tarefas (somente leitura)

**Nada disto está ligado por padrão.** Sem `YUI_GOOGLE=true`, a Yui nunca fala com o Google e se comporta exatamente como antes. Só leitura, só o dono, só em conversa privada. **Mesmo ligada, a Yui só lê o Google com a rota privada de IA validada** (o portão, consultado a cada uso e antes de qualquer consulta ao Google); sem ela, nada é baixado, nenhuma IA é chamada e a Yui diz que ainda não lê. A exceção explícita do dono, abaixo, dispensa o portão só para a Agenda e as Tarefas, nunca para o Gmail. O passo a passo da autorização (`node scripts/google-autorizar.mjs`), as permissões pedidas, o portão, a expiração (em modo de teste do Google a autorização expira em cerca de 7 dias) e a segurança estão em [Google](GOOGLE.md).

| Variável | Descrição | Padrão |
|----------|-----------|--------|
| `YUI_GOOGLE` | Liga a leitura da Agenda e das Tarefas do dono (perguntas por conversa, com o cérebro separado, e a seção "Agenda e tarefas de hoje" do relatório matinal por DM) | `false` |
| `YUI_GOOGLE_SEM_ROTA_PRIVADA` | **Exceção explícita do dono, desligada por padrão.** Só o texto exato `true` (minúsculo e sem espaços: `True`, `TRUE`, ` true ` e `1` **não** valem) dispensa o portão da rota privada de IA **para a Agenda e as Tarefas** (inclusive a seção do relatório matinal): o texto da agenda e das tarefas passa pela IA em nuvem, sempre por provedor **não anônimo** (a conversa continua sensível). **Atenção:** os planos gratuitos de alguns provedores podem usar o conteúdo das conversas para melhorar os produtos deles. **Nunca vale para o Gmail.** Só vale com `YUI_GOOGLE=true` | `false` |
| `YUI_GOOGLE_GMAIL` | Libera o código do Gmail (somente leitura). **Só funciona** com a rota privada de IA validada (hoje desligada); sem ela, nada é baixado e a Yui responde que ainda não lê e-mails | `false` |
| `YUI_GOOGLE_TOKEN_ARQUIVO` | Caminho do arquivo da autorização (o cliente e o refresh token: um segredo, com permissão restrita ao dono) | `secrets/google-token.json` |
| `YUI_GOOGLE_REAUTORIZAR_PAINEL` | Reautorizar o Google **pelo painel web** (lacunas do painel, item 14). Em Admin > Integrações aparece o botão "Reautorizar o Google": a Yui gera o link de consentimento (só Agenda e Tarefas, somente leitura; **o Gmail nunca entra pelo painel**, continua só pelo script), você autoriza no navegador e cola de volta o endereço inteiro da página `http://127.0.0.1:47615/?...` que não abre. O servidor confere o endereço, troca o código (PKCE, verificador só na memória dele) e grava o arquivo da autorização com a permissão restrita; nada de token, código ou segredo volta à tela. Só funciona quando **já existe** um arquivo de autorização (a primeira vez continua pelo script). Sessão de 10 minutos, uso único, 5 inícios por hora, só o dono. Não depende de `YUI_GOOGLE`. Está no cofre (Configuração e chaves, grupo Geral; ligar pede confirmação); vale na hora. Detalhes em [Google](GOOGLE.md#reautorizar-pelo-painel-web) | `false` |
| `YUI_GOOGLE_ESCRITA` | **Fase 4**: escrever na Agenda e nas Tarefas do Google (**o Gmail nunca**). `off` (padrão): só leitura, nada muda. `ativo`: a reautorização pelo painel passa a pedir os escopos mínimos de escrita (`calendar.events` e `tasks`, que também leem; nunca o Gmail) e os pedidos do dono por conversa ("coloca na agenda ... às 18h", "marca na agenda", "cria um evento", "adiciona uma tarefa no Google ...", "conclui a tarefa ...", inclusive vários compromissos na mesma frase) viram uma proposta que mostra o item final (título, data e hora no fuso do dono, duração, agenda) e só é executada pela fachada depois do "sim" (autorização vinculada: versão da ferramenta e hash dos parâmetros, uso único, 10 minutos; mudou qualquer campo, nova confirmação). Depois de escrever, a Yui relê pela API e só então diz "feito" com o link. Com o token antigo (só leitura) a leitura continua; a escrita responde "reconecte a conta pelo painel" e "coloca na agenda" cria os lembretes da Yui como hoje, com esse aviso. Lida a cada uso; está no cofre (grupo Geral) | `off` |
| `YUI_GOOGLE_FUSO` | Fuso (nome IANA, ex.: `America/Cuiaba`) dos "hoje", "amanhã" e "semana" das consultas, só para o Google. Se não existir (ou for inválido), vale o fuso do dono, `YUI_FUSO` | o valor de `YUI_FUSO` (`America/Sao_Paulo` se também faltar) |
## 🔌 13. Canais novos e agente de código

**Nada disto está ligado, e nenhuma destas chaves liga uma função sozinha:** são pontos de ligação, preparados e desligados por padrão. Sem elas, a Yui se comporta exatamente como antes.

| Variável | Descrição | Padrão |
|----------|-----------|--------|
| `YUI_YOUTUBE_LIVE` | Liga a **Yui no chat de uma live do YouTube**. O dono manda, pela DM do Discord ou pelo chat do app, `entra na live <link>`, `sai da live` ou `como está a live`; o painel web (Admin > Live do YouTube) tem os botões Entrar e Sair, que passam pelo mesmo comando. Ela responde quando a chamam e às vezes puxa assunto, com mensagens de até 200 caracteres. Todo mundo no chat é público (inclusive o dono): sem memória pessoal, ferramentas, busca nem agenda. Precisa da autorização do canal dela ([guia](../GUIA_YOUTUBE_LIVE.md)). Só `true` liga; precisa reiniciar. Depois de um reinício ela não volta sozinha para a live | `false` |
| `YUI_YOUTUBE_LEITURA` | Como a Yui lê o chat da live: `fluxo` (padrão) mantém uma conexão gRPC aberta e o YouTube empurra as mensagens (cerca de 1,4 s), e a cota é cobrada por conexão aberta (5 unidades); se o fluxo falhar de um jeito que não passa, ela troca sozinha para a consulta até o fim dessa live, sem sair do chat. `consulta` força só a consulta de tempos em tempos (15, 20 ou 30 s pela duração). Lida a cada entrada na live: vale sem reiniciar, na próxima vez que ela entrar ([guia](../GUIA_YOUTUBE_LIVE.md)) | `fluxo` |
| `YUI_YOUTUBE_TOKEN_ARQUIVO` | Caminho da autorização do canal da Yui no YouTube (um segredo, separado do Google da Agenda) | `secrets/youtube-token.json` |
| `YUI_DEV_TAREFAS` | Libera as **tarefas do agente de código**: a Yui trabalha numa tarefa em segundo plano, numa branch isolada (nunca na `main`), e entrega um pacote de revisão para o dono aprovar ou rejeitar. Só vale junto com `YUI_DEV_ENABLED=true` ([seção 9](#-9-yui-core-aprovação-local-e-yui-dev)) e só liga com `true`. Hoje existem as regras e o formato do pacote, mas não o executor: pedir a execução devolve "não implementado" (veja [Tarefas do Yui Dev](ASSISTENTE_PESSOAL.md#-tarefas-do-yui-dev-preparado-desligado)) | `false` |
| `YUI_IA_LOCAL_URL` | Endereço de um servidor de IA **local** compatível com a API da OpenAI (LM Studio, Ollama, llama.cpp...), por exemplo `http://127.0.0.1:1234/v1`. Vazio, nada é testado. Preenchido, a Yui só confere se ele responde e quantos modelos tem (para o diagnóstico) e **não usa o servidor para conversar**: o perfil de IA `local` continua reservado. Só aceita endereço da própria máquina ou da rede local, sem usuário, senha nem parâmetros | vazio (desligado) |

---

## 💡 Dicas

- **Rodízio de chaves:** várias chaves separadas por vírgula em Gemini/Stability evitam parar quando uma atinge o limite gratuito.
- **Economia:** use `LOCAL_LLM_URL` com LM Studio/Ollama para conversar sem gastar tokens.
- **Segredos:** nunca versione o `.env`; faça backup em local seguro (veja [Operação](OPERACAO.md#-6-dados-e-backups)).

[🏠 Voltar ao índice](../README.md)
