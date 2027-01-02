# 💬 Conversa e comandos: toda função também pelo chat

**Princípio permanente (decisão do dono, 2026-11-05):** toda função da Yui deve poder ser acionada **também pela conversa**, não só por comando de barra (`/`) ou prefixo (`+yui`). Os comandos são atalhos. A pessoa diz "yui, gera uma imagem" e a Yui faz.

Está registrado como princípio 9 em [Assistente pessoal](ASSISTENTE_PESSOAL.md#-1-princípios). Este documento é o **quadro de estado**: o que já funciona por conversa e o que falta.

## Regras para qualquer função acionada por conversa

1. **O código decide a rota.** Uma *pré-rota* estrita reconhece o pedido (como a Porta I da imagem) e chama a função direto. Depender só de o modelo lembrar de chamar a ferramenta falha de vez em quando; o modelo continua valendo como segunda via.
2. **Mesmas verificações do comando.** Papel, permissão do Discord (`ManageGuild`/`ManageChannels` etc.), filtro de conteúdo, limites por hora, ferramenta desligada no servidor (`/yui-ferramentas`) e política de autonomia.
3. **Função sensível ou irreversível pede confirmação pelo chat** e só vale para quem tem a permissão: banir, configurar servidor, seguir ou parar canais, gravar ou executar no PC. Nunca por texto de terceiros, anexo, página da web, voz ou rádio.
4. **Estrito de propósito.** A pré-rota não dispara em pergunta ("você consegue gerar imagem?"), negação, texto colado, link, voz ou conversa espontânea. Na dúvida, segue para o modelo.
5. **Toda função nova nasce com a rota de conversa e o teste dela**, offline.
6. **Exceção por segurança:** o aceite dos Termos de Uso (`/aceitar_tos`) continua explícito por comando/botão, porque consentimento não pode ser inferido de uma frase solta.

## Estado atual (leitura do código em 2026-11-05; nada aqui foi verificado em um Discord real)

Revisado de novo contra o código em 2026-11-10 (Porta B, nomes dos comandos); em 2026-11-10 as Portas N e R foram ligadas ao `llmHandler`. Lembrete: "pela conversa" vale em servidor (menção, nome da Yui ou resposta a ela) e na DM **do dono**; a DM de qualquer outra pessoa é ignorada em silêncio (essas pessoas usam os comandos).

Legenda: ✅ por conversa · 🔶 parcial · ⚠️ módulo pronto e testado, ainda não ligado ao fluxo da conversa · ❌ só por comando · 🔒 exige confirmação/política quando for feito

| Função (comando) | Pela conversa | Observação |
|---|---|---|
| Gerar imagem (`/yui-imagem`) | ✅ | **Porta I** (código) + ferramenta `generate_image`; pedido vago ("yui gera uma imagem") escolhe um assunto criativo; limite `YUI_IMAGE_PER_HOUR`. Teste: `npm run test:imageintent` |
| Pesquisar na web (`/yui`, `+yui perguntar`) | ✅ | Agente de pesquisa (Portas A a D); pré-rota com `YUI_RESEARCH_PRE_ROUTE` |
| Buscar jogo/torrent (`/buscar_jogo`) | ✅ | ferramenta `search_game` |
| Baixar vídeo por link (`/baixar_video`) | ✅ | ferramenta `download_video` |
| Baixar áudio por link / música por nome (`/baixar_musica`) | ✅ | `download_audio`, `search_and_download_music` |
| Preço na Steam (`/steam_jogo`) | ✅ | `check_steam` |
| Converter moeda (`/converter_moeda`) | ✅ | `convert_currency` |
| Menu de ajuda (`/ajuda`) | ✅ | `show_bot_menu` |
| Entrar/sair da call (`/entrar-call`, `/sair-call`) | ✅ | `join_voice_call`, `leave_voice_call` |
| Baixar a música do seu status (`/baixar_musica_atual`) | ✅ | ferramenta `get_current_music` ("yui, baixa a música do meu status"); por conversa vale só a música de quem pediu |
| Info de jogo e "meu PC roda?" (sem comando de barra) | ✅ | ferramentas `check_game_info` (RAWG + HowLongToBeat) e `check_pc_compatibility` |
| Listas pessoais | ✅ | Porta L ("anota na lista X: ...") |
| Lembretes e resumo do dia | ✅ | **Porta T** ("me lembra amanhã às 9h de pagar a conta", "não deixa eu esquecer de ...", "me acorda às 7h", "timer de 10 minutos", "meus lembretes", "cancela o lembrete 2", "adia o lembrete 2 por 30 minutos", "resumo do dia"). Cada pessoa vê e mexe só nos **próprios** lembretes (até 20 por pessoa; `YUI_REMINDERS_ALL_USERS=false` volta a só o dono). O dono também cria para outra pessoa ("lembra o @fulano às 20h de ..."). O aviso sai por mensagem privada no minuto certo; se falhar, tenta de novo a cada minuto e desiste após 60 tentativas. O relatório matinal é só do dono e abre com Bom dia (5h às 11h59), Boa tarde (12h às 17h59) ou Boa noite, pela hora do fuso do dono (`YUI_FUSO`; padrão Brasília) |
| Organizar a semana na Agenda do Google (sem comando de barra) | ✅ | Só o dono, na DM, no Yui Desktop e no celular, com `YUI_GOOGLE_SEMANA=ativo` (padrão off) e a escrita no Google ligada: "organiza minha semana", "organiza meu dia de amanhã", "planeja a semana que vem à noite, 30 minutos cada", "encaixa minhas tarefas na agenda". O código propõe os horários e só marca depois do "sim" (`src/integrations/google/semana.js`). Com `YUI_GOOGLE_SEMANA_SOZINHA=ativo` (padrão off), a proposta chega na DM todo domingo sem ele pedir, e à noite ela propõe outro horário para a tarefa que ficou para trás ("já fiz" conclui a tarefa); "para de organizar minha semana sozinha" e "pode organizar minha semana sozinha" desligam e religam. Teste: `npm run test:googlesemana` e `npm run test:googlesemanaconversa` |
| Pedido solto sobre a própria vida (sem comando de barra) | ✅ | Só o dono, na DM, com `YUI_PEDIDO_SOLTO=ativo` (padrão off) e `YUI_LACO_DM` ligado: "tô livre sexta de tarde?", "o que falta eu fazer?", "resolve aquilo do dentista", "o que eu te falei do projeto?". As perguntas mais comuns entram por código; nas outras, a IA da conversa percebe que precisa olhar as coisas dele e pede. Ela procura na agenda, nas tarefas, nos lembretes, nas listas e na memória antes de perguntar; quem só conta uma pendência ("amanhã tenho que pagar o boleto") não cria nada (`src/cerebro/pedidoSolto.js`). Teste: `npm run test:lacodm` |
| O humor na hora certa (sem comando de barra) | ✅ | Só o dono, na DM, com `YUI_HUMOR=ativo` (padrão off): ela entra na brincadeira quando ele brinca, entende a ironia ("que maravilha, caiu a energia") e deixa a piada de lado quando o assunto pesa, mesmo que a mensagem seguinte seja leve |
| Aprender a rotina (sem comando de barra) | ✅ | Só o dono, na DM, com `YUI_ROTINA=ativo` (padrão off) e `YUI_SUGERIR_LEMBRANCA=ativo`: quando algo se repete na agenda ou nos lembretes ("você costuma ter “Vôlei” às terças, por volta das 19h"), ela pergunta se guarda e só grava com o "sim". "o que você aprendeu da minha rotina?", "para de aprender minha rotina" |
| Lista de mods | ✅ | Porta M (Modrinth) |
| Biblioteca de arquivos (BDS Server; sem comando de barra) | ✅ | **Porta B** (só dono, **só leitura**; em canal público ela avisa e não mostra nada, o conteúdo só sai em DM/canal privado): "yui procura Matrix na biblioteca", "o que eu tenho de filmes?", "o que chegou de novo na biblioteca?", "quanto espaço tem no servidor de arquivos?". Exige `YUI_BDS_URL`; só dispara citando a biblioteca/servidor de arquivos ou uma pasta sua ("meus filmes", "o que eu tenho de séries"). Ferramentas `bds.buscar/listar/recentes/status`. Teste: `npm run test:library` |
| Lembrar algo (`/yui-memoria lembrar`) | 🔶 | captura "lembra que...", "anota: ...", "não esquece que...", "meu nome é...", "eu gosto de..."; pergunta ("você lembra que dia é hoje?"), pedido negado e fala de outra pessoa não viram lembrança |
| Ver/esquecer/apagar a própria memória (`/yui-memoria`) | ✅ | **Porta N** (`src/handlers/chatIntents.js`, chamada pelo `llmHandler` logo depois da Porta B; `/yui-memoria` continua valendo): "o que você sabe de mim?", "esquece a lembrança #3", "esquece que eu gosto de X", "apaga tudo que sabe de mim" 🔒 (pede "sim, apagar tudo" em até 2 min). Em canal público só mostra a contagem; o conteúdo aparece na DM. Teste: `npm run test:chatintents` |
| Perguntar sobre a própria Yui (sem comando de barra) | ✅ | Só o dono, na DM, no Yui Desktop e no celular, com `YUI_AUTOCONHECIMENTO=ativo` (padrão off): "o que você sabe fazer?", "como funciona a sua memória?", "se analisa", "o que mudou em você?", "consegue ver a janela do Chrome?", "por que você demorou?", "o que deu errado hoje?", "você caiu hoje?". Não é uma pré-rota: quem responde é o modelo, com o que o código leu dela na hora (`src/core/autoconhecimento`). Teste: `npm run test:autoconhecimento` |
| Resumo do chat (`/chat_resumo`) | ✅ | **Porta R** (mesmo módulo, ligado ao `llmHandler`; `/chat_resumo` continua valendo): "yui resume as últimas 50 mensagens", "faz um resumo da conversa" (5 a 100, padrão 20; 1 por minuto por pessoa, dono sem limite) |
| Reset/novidades do GTA Online (`/gta-diario`, `/gta-semanal`, `/gta-noticias`) | ✅ | **Porta G** (`src/handlers/gtaChat.js`, ligada ao `llmHandler`): "como está a semana no GTA?" executa o mesmo que o comando; o código busca, a IA recebe todas as páginas (até 14000 caracteres) e monta a resposta; se a IA falha, sai o texto direto (até 3800 caracteres). Também existe a ferramenta `gta_online` (semanal, diário ou notícias). Teste: `npm run test:gtachat`. O estado da Yui (`/yui-status`) segue ❌ por conversa |
| Seguir/parar/listar canais do YouTube e da Twitch (`/yui-seguir-youtube`, `/yui-seguir-twitch`, `/yui-parar-seguir`, `/yui-listar-seguindo`) | ❌ | 🔒 os comandos exigem *Administrador* (permissão padrão no Discord); por conversa, exigiria confirmação |
| Modo rádio (`/modo-radio`) | ✅ | "yui toca lofi" liga a rádio pelo mesmo caminho do comando (só em servidor e com você numa call de voz; sem call, ela avisa); "pausa", "continua", "passa essa música", "que música é essa?" e "desliga o rádio" valem só para quem está no canal de voz do rádio, e sem rádio ligada seguem para a conversa normal. Fila, voltar, aleatório e repetir continuam só nos botões e na voz (Porta M, `detectRadioIntent`) |
| Banir/desbanir, AutoMod (`/yui-criador banir`, `desbanir`, `bans_lista`, `automod`) | 🔶 | existe `ia_automod` (a IA bane sozinha em AutoMod `mcp`/`both`); banir/desbanir por pedido ❌ 🔒 |
| Configurar servidor, ferramentas, IA, criador (`/yui-servidor`, `/yui-ferramentas`, `/yui-config_ia`, `/yui-criador`, `/yui-configurar`) | ❌ | 🔒 só dono/administrador, com confirmação |
| Origem de imagem/anime (`/anime_origem`) | 🔶 | imagens anexadas (até 3 por mensagem, 4 MB cada, só do CDN do Discord) são descritas por um modelo de visão (Gemini, com Groq Qwen de reserva) e a Yui responde em cima da descrição, que entra como dado não confiável e sem ferramentas; o `/anime_origem` em si segue só por comando. Vídeo não é suportado |
| Aceitar os Termos (`/aceitar_tos`) | ❌ por desenho | exceção da regra 6 |

## Ferramentas híbridas

O modelo escolhe a ferramenta e o código executa (`src/data/mcp_tools.json`). Novas: `gta_online` (semanal, diario ou noticias), `listar_lembretes` e `criar_lembrete` (`{quando, texto}`, só para a própria pessoa; menções removidas). Valem só no chat: `/yui` e `+yui perguntar` não têm ferramentas por projeto. Teste: `npm run test:hybrid`.

## Ordem sugerida para fechar o que falta

1. **Somente leitura e baixo risco:** ligar ao fluxo da conversa o que já está pronto em `chatIntents.js` (memória, resumo do chat, GTA e rádio já estão ligados) e completar o modo rádio.
2. **Com permissão:** seguir/parar/listar canais, banir/desbanir. Depende do motor de política da Fase 1 do roadmap (`docs/historico/ROADMAP_EVOLUCAO.md`) para confirmar e auditar.
3. **Administração:** configuração do servidor, ferramentas, IA. Só dono, sempre com confirmação e auditoria.

Cada item entra com a rota de conversa, o teste offline e a linha correspondente atualizada nesta tabela.
