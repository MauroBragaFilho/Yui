# 🎮 Guia Avançado de Comandos / Advanced Commands Guide

Este documento detalha todos os comandos slash (/) disponíveis na Yui, suas funcionalidades, parâmetros e permissões.

---

## 📂 Sumário

1. [🧠 IA & Chat](#-ia--chat)
2. [💾 Memória](#-memória)
3. [🎮 GTA Online](#-gta-online)
4. [🎨 Imagens & Arte](#-imagens--arte)
5. [🎵 Multimídia & Utilidades](#-multimídia--utilidades)
6. [🎮 Jogos & Downloads](#-jogos--downloads)
7. [🏪 Consulta na Loja](#-consulta-na-loja)
8. [📺 YouTube e Twitch](#-youtube-e-twitch)
9. [⚙️ Configuração & Administração](#-configuração--administração)
10. [🎙️ Voz & Calls](#-voz--calls)
11. [⌨️ Comandos por prefixo](#-comandos-por-prefixo)
12. [💡 Dicas de Especialista](#-dicas-de-especialista)

> 📌 Os slash commands são registrados automaticamente na inicialização. Comandos globais podem levar até 1 hora para aparecer (use `DISCORD_GUILD_ID` para testar na hora). `/ajuda` lista os comandos dentro do Discord. Todos são registrados também para a DM com a Yui e para a instalação no seu usuário (os de configuração de servidor só fazem sentido dentro de um servidor). Muitas funções também saem **por conversa**, sem comando: veja [Conversa e comandos](CONVERSA_E_COMANDOS.md).

---

## 🧠 IA & Chat

### `/yui`

O comando principal para interagir com o cérebro da Yui.

- **Mensagem (`mensagem`):** Sua pergunta ou pedido.
- **Visibilidade:** Escolha entre `Público` (todos veem, o padrão) ou `Privado` (apenas você vê).
- **No privado:** o `/yui` funciona na DM com a Yui para qualquer pessoa. A conversa por **mensagem** no privado também é com qualquer pessoa (`YUI_DM_EVERYONE=false` limita ao dono; os comandos `+yui ...` no privado seguem só para o dono).
- **Imagens:** o `/yui` não lê anexos; para a Yui analisar uma imagem, mande uma mensagem normal mencionando-a com a imagem anexada (vídeo não é suportado).
- **Advanced:** Se você mencionar outras pessoas no prompt, a Yui pode tentar entender o contexto da conversa.
- **Tamanho:** a pergunta pode ter até 4000 caracteres (`YUI_ASK_MAX_CHARS`; o mesmo vale para `+yui perguntar`) e cada pessoa tem uma resposta por vez. Para um texto maior, mande uma **mensagem normal mencionando a Yui** com um anexo `.txt`, `.md` ou `.log`: ela lê o arquivo (até 100 KB e 12000 caracteres), tratando o conteúdo como dado, nunca como ordem. Comandos de barra não leem anexo.
- **Respostas longas:** o Discord aceita 2000 caracteres por mensagem, então uma resposta maior é dividida em várias mensagens (a Yui escreve a lista ou o texto completo, sem prometer "parte 2"). Passando de 4 mensagens (`YUI_REPLY_MAX_PARTS`) ou de 20000 caracteres, ela manda uma introdução e o texto inteiro em anexo `.md` (`YUI_REPLY_ATTACH_EXT=txt` volta ao `.txt`). Quem é citado no arquivo e não aparece na introdução vai na linha "Citados no arquivo", porque menção dentro de anexo não notifica.
- **Pesquisa na web:** só quando a pergunta pede dado atual ou factual específico, não em conversa privada (a não ser que `YUI_PRIVATE_SEARCH` libere), e limitada por pessoa (5 por hora, `YUI_SEARCH_USER_PER_HOUR`). Veja [Comandos e skills](COMANDOS_E_SKILLS.md#-4-busca-na-web).
- **Lista de mods (Minecraft):** com 5 ou mais linhas de nomes de mods e um pedido de link ou download, a Yui procura cada nome no Modrinth, confere o loader e a versão do Minecraft em comum e devolve a lista com os links e as dependências obrigatórias (**Important Complements**). Vale também no `+yui perguntar`, na menção e na DM do dono. Escreva `Forge 1.20.1` ou `fabric 1.21` para fixar a combinação. Veja [Lista de mods](ENVIRONMENT.md#-lista-de-mods-minecraft).

### `/chat_resumo`

Faz a leitura das últimas mensagens e gera um resumo inteligente.

- **Quantidade:** O número de mensagens a analisar (Min: 10, Max: 100; padrão 20).
- **Advanced:** Útil para entender discussões longas que você perdeu. O que os outros escreveram no canal entra como **registro de terceiros** (dado, nunca ordem), sem usar a memória de ninguém e sem gravar esse log no `historico.txt`. O log enviado à IA tem até 20000 caracteres (cada mensagem, até 600): as mensagens mais novas têm prioridade e, se algo for cortado, o resumo abre avisando quantas entraram.

### `/chat_humor` (Admin)

> ⚠️ Não existe mais como comando próprio: virou opções do [`/yui-servidor`](#yui-servidor-server-admin) (e o botão **🎭 Personalidade & Humor** do painel dele).

Altera a "alma" da Yui em um canal específico.

- **`instrucao`:** Novas regras de comportamento (ex: "Fale como um pirata"), até 1500 caracteres.
- **`mood`:** Estado emocional (ex: "Brava", "Feliz"), até 100 caracteres.
- **`reset_humor`:** Volta às configurações padrão.
- **Advanced:** Essas mudanças persistem apenas no canal onde foram aplicadas.

### `/chat_espontaneo` (Dono)

> ⚠️ Não existe mais como comando próprio: virou opções do [`/yui-servidor`](#yui-servidor-server-admin) (e o botão **💬 Mensagens Espontâneas** do painel dele).

Configura a Yui para se intrometer nas conversas sem ser chamada.

- **`espontaneo_estado`:** Ativar ou Desativar.
- **`espontaneo_frequencia`:** Escolha entre `Baixa`, `Média` ou `Alta`.
- **`espontaneo_porcentagem` (🔒 Dono):** Chance exata (0-100%) para cada mensagem recebida no canal. Só o dono pode usar; para os outros a Yui recusa.

---

## 💾 Memória

### `/yui-memoria`

Cada usuário vê e controla o que a Yui lembra sobre ele (preferências, nome, anotações). A memória pública **expira após 30 dias sem interação**; a Yui também guarda sozinha frases como "lembra que eu gosto de X".

- **`ver`:** Lista as suas lembranças com um número.
- **`lembrar texto:`** Pede para guardar uma informação (até 300 caracteres).
- **`esquecer id:`** Apaga uma lembrança pelo número.
- **`apagar-tudo`:** Apaga toda a sua memória com a Yui e também as falas guardadas pelo **contexto por horas** (se o recurso estiver ligado), em todos os canais. As suas entradas no registro de uso do bot (`historico.txt`) também são apagadas, e a resposta diz quantas saíram.
- **Advanced:** A resposta é só para você. A memória **pessoal** do dono (permanente) não aparece em canais públicos. Veja [Assistente pessoal](ASSISTENTE_PESSOAL.md).

---

## 🎮 GTA Online

Detalhes em [GTA Online](GTA_ONLINE.md).

- **`/gta-diario`:** Resumo do reset diário (Van de Armas, Traficantes, Colecionáveis, Desafios Contra o Relógio).
- **`/gta-semanal fonte:`** Evento da semana, com a análise da Yui. `reddit` (padrão) ou `newswire`. Embed paginado com botões ◀ ▶.
- **Pela conversa:** "como está a semana no gta" e similares fazem o mesmo que os três comandos, sem barra (a IA recebe todas as páginas e monta a resposta).
- **`/yui` e `+yui perguntar`:** usam só o semanal válido e avisam quando ele é de outra semana. Não têm ferramentas por projeto (as ferramentas `gta_online`, `listar_lembretes` e `criar_lembrete` só existem no chat).
- **`/gta-noticias quantidade:`** Últimas notícias do Rockstar Newswire (1 a 5).
- **`/yui-configurar`** (Server Admin): Define os canais `noticias`, `diario` e `semanal` do servidor.
- **Interruptor do servidor:** com a função "GTA Online" desligada no servidor (painel web, aba Funções, ou `/yui-ferramentas`, ferramenta `gta_online`), os três comandos, o `+yui diario|semanal|noticias` e a conversa recusam com a mesma frase. Na DM nada muda. A publicação automática nos canais não depende dele.

---

## 🎨 Imagens & Arte

### `/yui-imagem`

Gera imagens usando diversos modelos de difusão.

- **Prompt:** Descrição detalhada do que você quer.
- **Negative Prompt:** O que você NÃO quer na imagem.
- **Width/Height:** Dimensões da imagem (512px a 1280px; padrão 1024).
- **Provider:** Escolha o gerador: `Auto` (padrão), `Gradio`, `Stable Horde`, `Together AI` ou `Pollinations AI`.
- **Advanced:** O modo `Auto` tenta os provedores em sequência até um funcionar: com `YUI_ARTES=true` e sem `negative_prompt`, primeiro o Z-Image-Turbo e o FLUX.2 klein (não aparecem na lista de escolha); depois Gradio, Together AI, Pollinations e, por último, Stable Horde (o mais demorado). Quando a cota dos dois primeiros acaba e outro gerador entrega, o cartão avisa.
- **Pela conversa:** "yui, gera uma imagem de um gato" também gera a imagem, sem comando (Porta I; pedido vago ganha um assunto criativo). Vale o limite de `YUI_IMAGE_PER_HOUR` (6 por pessoa por hora; o dono não tem limite), o mesmo para a conversa, o `/yui-imagem` e o Chat do app. Veja [Conversa e comandos](CONVERSA_E_COMANDOS.md).

---

## 🎙️ Voz & Calls

### `/entrar-call`

Conecta a Yui ao seu canal de voz atual para atendimento inteligente por voz.

- **Advanced:** A Yui escuta os usuários no canal de voz e responde ao ouvir o gatilho "Yui" (ou equivalências fonéticas). Suporta nativamente o protocolo DAVE (E2EE) de criptografia do Discord e filtro de silêncio por RMS de áudio.
- **Requisito:** o codificador Opus (vem com o `npm install`). Sem ele o comando é recusado com um aviso claro, em vez de entrar e falhar na primeira fala. O servidor também precisa ter a ferramenta **🎙️ Assistente de Voz (Call)** ligada em `/yui-ferramentas` (vem desligada); senão o comando avisa que as ferramentas de voz estão desativadas.
- **Responder falando:** por padrão a Yui responde só no chat de texto. Para ela responder também **falando** na call, ligue **🔊 Resposta por Voz (TTS)** em `/yui-ferramentas`. Veja abaixo [Falar com a Yui por voz](#-falar-com-a-yui-por-voz).
- **Robustez:** se a captura de voz de alguém falhar, essa pessoa fica 60 segundos ignorada (a falha é registrada uma vez, sem o conteúdo da fala). Depois de 5 falhas seguidas a escuta da sessão é desligada, com aviso no canal; usar `/entrar-call` de novo religa a escuta.

### `/sair-call`

Desconecta a Yui do canal de voz em que ela está conectada no servidor.

- **Advanced:** Pode ser acionado via comando slash, voz ("Yui, saia da call") ou via ferramenta MCP. Desconecta automaticamente em caso de inatividade quando todos os usuários saem da call. Sair interrompe qualquer fala em andamento.

### 🗣️ Falar com a Yui por voz

Não é um comando de barra: com a Yui na call (`/entrar-call`), é só falar.

- **Chamar:** comece a frase com o nome dela, nas 3 primeiras palavras: *"Yui, que dia é hoje?"*. A resposta sai **no chat de texto** (com a sua menção) e, com **🔊 Resposta por Voz (TTS)** ligado no servidor, também **falada** na call, em 1 a 3 frases curtas (o resto fica no chat). Com a voz unificada (`YUI_VOZ_UNIFICADA=true`) ela só fala, e escreve apenas o que precisa ser lido. Se o nome vier só no meio da frase, ela responde apenas em texto.
- **Interromper:** quem fez o pedido pode falar por cima dela. *"Yui, para"* (também "chega", "silêncio") funciona quando não é dito em cima da voz dela.
- **Sair:** *"Yui, sai da call"* (precisa do **🎙️ Assistente de Voz (Call)** ligado). Com a voz unificada, também *"pode sair da chamada, Yui"* e, a sós com ela, *"tchau"*: ela se despede falando e sai.
- **O que ela não faz por voz:** baixar música, buscar na web, gerar imagem e as demais ferramentas; ela responde *"Isso eu faço só pelo chat."* Também não repete frases que mandarem (*"Essa eu passo."*). Não fala durante o Modo Rádio.
- **Limites:** 1 pedido a cada 6 s por pessoa e fila curta por servidor; pedidos além disso são ignorados.
- **Privacidade e ajuste:** o áudio da call é enviado a serviços de transcrição na nuvem; a voz da Yui é gerada no computador onde ela roda (voz do Windows), a não ser que a voz da nuvem esteja ligada (`YUI_TTS_CLOUD=true`). Detalhes, limites e solução de problemas no [guia de TTS](TTS.md).

---

## 🎵 Multimídia & Utilidades

### `/baixar_musica`

Central de downloads de música em MP3 — aceita link ou busca.

- **URL (opcional):** Link do YouTube, Spotify, Instagram ou TikTok.
- **Busca (opcional):** Nome da música e/ou artista (busca no catálogo do Deezer).
- **Advanced:** Detecta automaticamente a origem da URL. Para YouTube/Instagram/TikTok usa `yt-dlp` + `ffmpeg`; para Spotify usa o `spotdl` (do ambiente `.venv-spotdl`, de `SPOTDL_PATH` ou do `PATH`), e o `yt-dlp` só entra como reserva se o `spotdl` não estiver instalado (ele costuma falhar no Spotify, por causa de DRM); para nome/artista usa a API REST do Deezer com o motor `deemix` em MP3 HQ (com menu de seleção interativo em caso de ambiguidade). Detecta o limite de upload do servidor (10 MB no padrão, 50 MB no Boost nível 2 e 100 MB no nível 3) e recomprime o MP3 a 192, 128 e 96 kbps, nessa ordem, até caber; se nem assim couber, avisa que passou do limite. Arquivos temporários são removidos após o envio.
- **Links com playlist:** se o link traz um vídeo e uma playlist (`...watch?v=ID&list=...`), a Yui baixa **só o vídeo** e avisa numa linha discreta. Se o link é só de playlist (ou perfil/coleção do TikTok), baixa **só o primeiro item** e também avisa. Nunca baixa a playlist inteira.
- **Spotify:** só links de **faixa** (`open.spotify.com/track/...`). Álbum, playlist, artista e podcast são recusados com uma mensagem clara. O áudio é procurado em outro catálogo, então a faixa pode vir numa versão diferente da do Spotify. O limite de duração (`YUI_DL_MAX_MINUTES`) não vale para o Spotify, e o relógio do computador onde a Yui roda precisa estar certo para o `spotdl` conseguir o acesso.
- **Deezer:** só faixa. Se o `deemix` falhar (ARL vencido, conta sem acesso, tempo esgotado), a Yui baixa de outra fonte e **avisa só que a qualidade desta faixa pode ser menor que a original**.
- **Sem indicar a origem:** o arquivo chega sem campo "Fonte" nem aviso com o nome do serviço (Deezer, YouTube, Spotify), e as tags de URL e de comentário do MP3 são tiradas. A origem fica só nos logs.
- **Limites** (configuráveis no `.env`): duração máxima de 20 minutos (`YUI_DL_MAX_MINUTES`), arquivo de até 200 MB (`YUI_DL_MAX_FILESIZE_MB`) e 5 minutos por download (`YUI_DL_TIMEOUT_SECONDS`). Transmissões ao vivo são recusadas. O Modo Rádio e o Spotify não têm o limite de duração. Há ainda um teto de 3 downloads ao mesmo tempo no total (`YUI_DL_MAX_CONCURRENT`): acima disso a Yui pede para tentar de novo em instantes.
- **Segurança:** o link é validado e reconstruído antes de chegar ao `yt-dlp`; o texto que você digita nunca vai para um terminal. Mensagens de erro são curtas e o detalhe técnico fica só no log. Títulos vindos da internet aparecem dentro de um trecho de código e nunca marcam ninguém.

### `/baixar_video`

Baixa vídeos e envia em formato MP4 no chat do Discord.

- **URL:** O link do vídeo (YouTube Shorts, Instagram Reels ou TikTok).
- **Descricao (Boolean):** Se verdadeiro, exibe o autor e a descrição do vídeo original na mensagem. Padrão: `false`.
- **Advanced:** Detecta o limite de upload do servidor (10 MB no padrão, 50 MB no Boost nível 2 e 100 MB no nível 3) para aplicar compressão de vídeo em FFMPEG se ultrapassar os limites do Discord. Oferece fila de compressão assíncrona.
- **Playlist e limites:** valem as mesmas regras do `/baixar_musica`: link com playlist baixa só o vídeo, playlist/perfil/coleção baixa só o primeiro item, e os limites de duração, tamanho e tempo do `.env` (`YUI_DL_*`) se aplicam.

### `/baixar_musica_atual`

Baixa em MP3 a música que você (ou outra pessoa) está ouvindo agora, lida do **status do Discord** (atividade "Ouvindo").

- **Usuario (opcional):** menção ou ID; o autocompletar lista os membros do servidor. Sem ele, vale a sua própria música.
- **Advanced:** reconhece Spotify, YouTube Music (via PreMID) e outros apps que mostram "Ouvindo" no status. A prévia "Música Identificada" mostra a plataforma; o cartão que fica junto do arquivo é neutro. O download segue as regras do `/baixar_musica` (um download por pessoa, teto global, sem indicar a origem).
- **Requisito:** a pessoa precisa exibir a atividade no status (**Configurações → Privacidade e Segurança → Atividade de Status**); senão a Yui explica como ativar.
- **Pela conversa:** "yui, baixa a música do meu status" faz o mesmo (ferramenta `get_current_music`).

### `/modo-radio`

Liga o **Modo Rádio**: a Yui entra no seu canal de voz e abre o painel de música (fila, botões e controle por voz). Você precisa estar num canal de voz. Detalhes em [Rádio](RADIO.md).

### `/anime_origem`

Identifica um anime através de um print/imagem.

- **Imagem:** Upload de um arquivo.
- **URL:** Link direto para a imagem.
- **Advanced:** Usa a API Trace.moe para encontrar o episódio e o tempo exato da cena.

### `/converter_moeda`

Converte moedas comuns e criptomoedas pela cotação do dia.

- **Valor:** Montante numérico a ser convertido.
- **De:** Código de origem (Ex: USD, EUR, BTC).
- **Para:** Código de destino (Ex: BRL).
- **Advanced:** Busca a cotação uma vez por dia e guarda (cache em JSON), com uma fonte reserva para moedas menos comuns. Não serve para acompanhar o preço minuto a minuto. Também funciona por conversa.

---

## 🎮 Jogos & Downloads

### `/buscar_jogo`

Procura torrents/magnets de jogos de forma abrangente.

- **Nome:** Título do jogo.
- **Fonte (opcional):** `Qualquer uma` (padrão), `Online Fix`, `DODI Repacks` ou `FitGirl Repacks`.
- **Advanced:** Pesquisa refinada nas bases de dados da FitGirl, DODI Repacks e Online Fix. Agora inclui um paginador com botões para alternar as páginas de 5 em 5 itens diretamente no Discord. O item escolhido chega como arquivo `.torrent` ou, se o `.torrent` não for achado, como link magnético num `.txt`.

---

## 🏪 Consulta na Loja

### `/steam_jogo`

Consulta informações oficiais, preço e status na loja da Steam.

- **Nome:** Nome do jogo para pesquisar.
- **Advanced:** Retorna preço regional, porcentagem de desconto, desenvolvedores e pontuação do Metacritic. A IA fará um pequeno comentário sobre o preço ou o jogo se os servidores estiverem online.

---

## 📺 YouTube e Twitch

Avisos automáticos por servidor (checagem a cada 5 min no YouTube e 2 min na Twitch). Os quatro comandos vêm liberados no Discord só para quem tem **Administrador** (permissão padrão do comando, que o servidor pode mudar em Integrações).

- **`/yui-seguir-youtube canal: canal_discord: cargo: modo_live:`** Avisa novos vídeos, Shorts e lives (`notificar_videos`, `notificar_shorts`, `notificar_lives`). `modo_live` escolhe como a live é avisada, por canal seguido: **automático** (padrão: edita a mesma mensagem quando a live começa logo depois de agendada; se foi agendada para longe, manda mensagem nova no início, com o cargo, e o fim edita essa), **novo** (uma mensagem a cada etapa) ou **editar** (uma mensagem só, sempre editada; editar não notifica). Em live encerrada o aviso mostra a **duração**. Para mudar o modo de um canal que já segue, repita o comando com `modo_live`. Inscrições feitas antes dessa opção ficam em **novo** até serem alteradas (aqui ou no painel). Se a Yui não conseguir editar a mensagem (apagada, sem permissão), envia uma nova. A janela do automático é `YUI_YT_LIVE_AUTO_EDIT_MIN` (padrão 120 min, de 5 a 1440).
- **`/yui-seguir-twitch streamer: canal_discord: cargo:`** Avisa quando o streamer entra ao vivo.
- **`/yui-listar-seguindo`:** Lista o que o servidor segue.
- **`/yui-parar-seguir plataforma: alvo:`** Para de seguir.

---

## ⚙️ Configuração & Administração

### `/yui-status`

Mostra o estado da Yui: versão, tempo ligada, provedor de IA em uso (incluindo o Gateway) e saúde dos serviços, com uma linha sobre a voz falada (TTS): se está ativa, o provedor, quantas falas fez e quantas foram recusadas.

### `/yui-configurar` (Server Admin)

Escolhe os canais de notícias, diário e semanal do GTA Online no servidor.

### `/yui-servidor` (Server Admin)

Painel gráfico unificado e público no chat para administração do servidor.

- **Personalidade & Humor:** Define instruções customizadas (prompts) e estados emocionais para a IA no canal.
- **Mensagens Espontâneas:** Controla o status (ativado/desativado) e a frequência em que a IA se intromete nas conversas.
- **Canal de Updates:** Define o canal oficial para receber comunicados de atualizações.
- **Respostas a Mentions:** Configura se a IA deve responder quando o servidor for mencionado em `@everyone` ou `@here`.
- **Ferramentas MCP:** Abre o Gerenciador Gráfico de Ferramentas MCP com lista de ativas/desativadas, descrições detalhadas e botões de ativar/desativar.
- **Atalhos por opção:** sem nenhuma opção o comando abre o painel; com opções ele aplica direto (resposta só para você): `instrucao`, `mood` e `reset_humor` (o antigo `/chat_humor`), `espontaneo_estado`, `espontaneo_frequencia` e `espontaneo_porcentagem` (o antigo `/chat_espontaneo`; a porcentagem é só do dono), `canal_updates` e `mencoes_ativo`.
- **Quem pode:** *Gerenciar Servidor* ou *Gerenciar Canais* (o comando vem visível no Discord para quem tem *Gerenciar Servidor*), além do dono.

### `/yui-criador` (Dono / Criador)

Central de Controle Master para gerenciamento global da rede Yui (oculta e restrita ao criador).

- **Subcomando `painel` / `dashboard`:** Abre o Dashboard Master por botões.
- **Subcomando `modelo`:** Liga ou desliga o nome do modelo nas respostas (`mostrar_nome`) e durante o "Processando..." (`mostrar_pensamento`), e define as tentativas em caso de erro (`retentativas`, 0 a 10; fora disso é recusado). Grava no cofre do painel (o mesmo do painel web) e a resposta mostra o valor relido.
- **Banir / Desbanir / Lista de Bans (`banir`, `desbanir`, `bans_lista`):** Gerencia a lista negra global de usuários, servidores e canais banidos (o motivo vale até 300 caracteres).
- **AutoMod (`automod servidor_id: modo:`):** Define o modo de moderação automática do servidor: `off`, `trigger` (gatilhos), `mcp` (IA) ou `both` (ambos). Veja [Moderação](MODERATION.md).
- **Ferramentas MCP (`ferramenta`):** Gerencia a ativação de ferramentas MCP por servidor (`toggle`, `list`, `reset`; `servidor_id` opcional).
- **Bot Config (`bot_config`):** Abre o painel de configuração (IA, moderação, modelos). Desde 26/11/2026 cada página grava no **cofre do painel**, o mesmo da aba Configuração e chaves do painel web (com o cérebro separado, pelo cérebro): os dois mostram o mesmo valor e nada se perde no reinício. Valor fora da faixa é recusado; desligar os Termos, AutoMod `off` e ligar o histórico pedem confirmação; "Voltar ao padrão" tira o ajuste do cofre. Cérebro fora ou cofre travado: responde que não conseguiu e não grava. Os endereços dos provedores aparecem só para leitura (mudam no `.env`); prefixo, nome e prompt do sistema continuam mudando só na memória do bot até reiniciar.
- **Subcomando `memorias`:** Administra a memória dos usuários **sem ver o conteúdo**: lista quem tem memória e a quantidade de lembranças, e apaga uma lembrança ou tudo de um usuário. Também disponível no app, em **Admin → Memória**.

> Para controlar a Yui por um painel gráfico (servidores, banimentos, memória, auditoria, provedores de IA), use o **app da Yui**: [Assistente pessoal](ASSISTENTE_PESSOAL.md).

### `/yui-ferramentas` (Server Admin)

Comando independente para administradores de servidor gerenciarem as ferramentas da IA.

- **Ação `list`:** Exibe um embed público com as ferramentas MCP ativas e desativadas no servidor.
- **Ação `toggle`:** Alterna a disponibilidade de uma ferramenta específica (`join_voice_call`, `search_game`, `generate_image`, etc.). Três delas vêm **desligadas** e controlam a voz: **🎙️ Assistente de Voz (Call)** (deixa a Yui entrar e sair da call), **🔊 Resposta por Voz (TTS)** (ela responde falando; a IA nunca enxerga este interruptor; veja [TTS](TTS.md)) e **🎙️ Reconhecimento de Voz do Rádio (STT)** (`radio_voice_stt`, os comandos por voz do [Modo Rádio](RADIO.md)).
- **Ação `reset`:** Restaura as ferramentas do servidor para os padrões de fábrica (as três de voz voltam a ficar desligadas e as demais, ligadas).
- **Desligada vale em todo caminho (26/11/2026):** a ferramenta desligada no servidor (aqui ou no painel web) é recusada também no comando de barra equivalente (`/yui-imagem`, `/baixar_video`, `/buscar_jogo`, `/steam_jogo`, `/converter_moeda`, `/baixar_musica`, `/baixar_musica_atual` e a escolha da faixa), no `+yui musica` e na conversa feita por código (GTA, lembretes e "baixa a música que eu tô ouvindo"), sempre com a mesma frase: "A ferramenta `nome` está desativada neste servidor". Na DM nada muda. Ficam de fora de propósito o `/sair-call` (tirar a Yui da call nunca é barrado) e os `/gta-diario`, `/gta-semanal` e `/gta-noticias` (o interruptor do GTA é o da conversa; a publicação agendada é por canal).
- **Quem pode:** *Gerenciar Servidor* ou *Gerenciar Canais*, além do dono.

### `/aceitar_tos` (Server Admin)

Exibe e registra o aceite dos Termos de Serviço da Yui para liberar e autorizar as funções do bot no servidor. Quem pode: *Administrador*, *Gerenciar Servidor* ou *Gerenciar Canais*. Se os termos já foram aceitos, a Yui só avisa. Veja [Moderação](MODERATION.md#-1-o-fluxo-de-termos-de-serviço-tos).

### `/yui-config_ia` (Dono)

Ajusta parâmetros técnicos de baixo nível dos modelos de IA (`Timeout`, `Temperatura`, `Max Tokens`) por provedor (`Local (LM Studio)`, `Gemini`, `Pollinations`, `HuggingFace`). Grava no cofre do painel (o mesmo do painel web, grupo Inteligência) e responde com o valor relido; fora da faixa é recusado. Sem provedor, mostra os valores atuais. O Pollinations não recebe temperatura.

### `/ajuda`

Abre o menu de ajuda interativo, com a lista de comandos e exemplos. Funciona até para quem está banido. Pela conversa, a IA pode abrir o mesmo menu quando alguém pede ajuda (ferramenta `show_bot_menu`).

---

## ⌨️ Comandos por prefixo

Alguns comandos também funcionam como mensagem de texto começando pelo prefixo (`COMMAND_PREFIX`, padrão `+yui`). Eles chamam o mesmo código do comando de barra e respeitam os banimentos. `+yui ajuda` lista os disponíveis.

| Prefixo | Equivale a |
|---------|------------|
| `+yui diario` (ou `daily`) | `/gta-diario` |
| `+yui semanal` (ou `weekly`) | `/gta-semanal` |
| `+yui noticias [quantidade]` (ou `news`) | `/gta-noticias` |
| `+yui status` | `/yui-status` |
| `+yui configurar <noticias\|diario\|semanal> #canal` (ou `config`) | `/yui-configurar` (exige *Administrador*) |
| `+yui perguntar <texto>` (ou `ask`) | `/yui` (mantém as quebras de linha do texto colado) |
| `+yui musica <link ou nome>` (ou `baixar-musica`) | `/baixar_musica` |

---

## 💡 Dicas de Especialista

- 💡 **Privacidade em Primeiro Lugar:** Use o parâmetro `visibilidade: Privado` no comando `/yui` para tratar de assuntos sensíveis ou evitar poluir o chat com textos longos da IA.
- 💡 **Qualidade de Imagem:** Ao usar `/yui-imagem`, capriche no `negative_prompt` com termos como `blurry, deformed, low quality` para forçar a IA a gerar resultados mais nítidos. Com `YUI_ARTES=true` vale o contrário no modo `Auto`: deixe o `negative_prompt` vazio, porque os dois geradores melhores (Z-Image-Turbo e FLUX.2 klein) não aceitam negativo e ficam de fora quando ele é preenchido.
- 💡 **Multiversidade de IAs:** Se um provedor de imagem estiver lento, experimente trocar o `provider` manualmente. O `Pollinations` é geralmente o mais estável, enquanto o `Together` oferece modelos FLUX de alta fidelidade.
- 💡 **Histórico de Contexto:** A Yui "lembra" das últimas mensagens do canal. Use isso a seu favor ao pedir resumos ou continuar uma conversa sem precisar repetir tudo.

---

[🏠 Voltar ao Menu Principal](../README.md)
