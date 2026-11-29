# Painel v2, etapa 0: inventário (29/11/2026)

Este documento é só leitura do código. Nada foi alterado no painel.

- **Base:** `docs/fases/PROPOSTA_PAINEL_V2.md` (aprovada) e o código de `apps/yui-app/src`.
- **Inventário antigo:** `docs/arquitetura/PAINEL_FASE0_MATRIZ.md` (27/11). Ele define dono, escopo e permissão de cada recurso. Continua valendo para permissões. Este aqui cobre o que ele não cobre: a tela atual, as chamadas `client.*` e o destino na navegação nova.
- **Como ler as chamadas:** o nome vem de `client.<grupo>.<método>`. `admin.*` é o grupo de `/v1/admin/*`.
- **Quem vê:** só o dono vê Início, Lembretes, Arquivos e Admin (`src/tabs.ts`, `tabVisible`). Chat, Memória e Status aparecem para todos.

## 1. Tabela "de → para"

### 1.1 As 7 abas

| Aba (chave) | Arquivo | O que faz | Chamadas `client.*` | Área nova |
|---|---|---|---|---|
| Início (`home`) | `screens/OverviewScreen.tsx` | Estado da Yui: saúde (cérebro, bot, IA, rádio), Yui na live, alertas, números do dia, IA por hora, saúde do PC, atividade recente, memória, lembretes. | `admin.overview`, `admin.diagnostico`, `admin.gateway`, `admin.google`, `admin.live`, `admin.radio`, `reminders.list`, `reminders.morningSend` | **Central** |
| Chat (`chat`) | `screens/ChatScreen.tsx` | Conversa com a Yui, confirmação de ação e "Nova conversa". | `send`, `confirm` | **Conversas** |
| Lembretes (`reminders`) | `screens/RemindersScreen.tsx` | Lista, cria, adia e apaga lembretes; prévia e envio do resumo da manhã. | `reminders.list`, `add`, `remove`, `snooze`, `morningPreview`, `morningSend` | **Organização** |
| Arquivos (`files`) | `screens/FilesScreen.tsx` | Servidor de arquivos (BDS): navegar, enviar, pasta, renomear, apagar, lixeira, link, busca, recentes, uso, auditoria. | `bds.roots`, `list`, `search`, `recent`, `usage`, `status`, `audit`, `upload`, `mkdir`, `rename`, `remove`, `trash`, `restore`, `purge`, `link`, `linkInfo` | **Conhecimento** (Arquivos) |
| Memória (`memory`) | `screens/MemoryScreen.tsx` | Memória pessoal de quem está logado: ver, adicionar, apagar uma, apagar tudo. | `memories`, `addMemory`, `deleteMemory`, `clearMemories` | **Conhecimento** (Minha memória) |
| Admin (`admin`) | `screens/AdminScreen.tsx` | Contêiner das 19 seções (tabela 1.2). | (ver 1.2) | **Administração** |
| Status (`status`) | `screens/StatusScreen.tsx` | Serviço conectado, quem é você (papel), diagnóstico da IA e da segurança, botão Atualizar e **Sair**. | `health`, `admin.diagnostico` | Diagnóstico vai para **Central** (detalhe); "Você" e **Sair** vão para **Administração > Você** |

Observação: o Status também aparece para quem não é dono. Na v2, a parte "Você" e o Sair precisam continuar acessíveis a todos (menu do perfil), mesmo sem a Administração.

### 1.2 As 19 seções do Admin

Chave interna = `Section` em `AdminScreen.tsx`. Grupo atual = título em `GROUPS`.

| # | Nome visível | Chave | Grupo atual | Componente (arquivo) | O que faz | Chamadas `client.admin.*` | Destino |
|---|---|---|---|---|---|---|---|
| 1 | Geral | `geral` | Operação | `Geral` + `DmCard` (`AdminScreen.tsx`) | Discord online, tempo ligado, RAM, bloqueios, proteções, DM de teste, **Reiniciar a Yui**. | `overview`, `sendDiscordDm`, `restart` | **Central** (estado) e **Administração > Operação** (DM de teste e Reiniciar) |
| 2 | Servidores | `servidores` | Operação | `Servidores`, `GuildDetail` (`AdminScreen.tsx`); `GuildEditor` (`AdminGuild.tsx`); `GuildExtras` (`AdminGuildExtras.tsx`) | Por servidor: AutoMod, canais de avisos, seguir YouTube e Twitch, ferramentas, persona, falas espontâneas, menções, termos de uso. | `guilds`, `guildDetail`, `setAutomod`, `setGuildChannel`, `setYoutubeLiveMode`, `followYoutube`, `unfollowYoutube`, `followTwitch`, `unfollowTwitch`, `guildTools`, `setGuildTool`, `resetGuildTools`, `channelConfig`, `setPersona`, `resetPersona`, `setChatter`, `setMentions`, `guildTos`, `tosTerms`, `acceptGuildTos`, `revokeGuildTos` | **Administração > Operação** |
| 3 | GTA | `gta` | Operação | `Gta` (`AdminGta.tsx`) | Estado do diário, do semanal e da notícia do GTA; republicar por servidor. | `gta`, `republicarGta` | **Administração > Operação** |
| 4 | Rádio | `radio` | Operação | `Radio` (`AdminOps.tsx`) | Controle do rádio por servidor: iniciar, tocar, pausar, retomar, pular, parar, sair da call, fila. | `radio`, `radioAction`, `radioCanais`, `radioEscolher`, `radioIniciar`, `radioTocar`, `guilds` | **Administração > Operação** |
| 5 | Monitores | `monitores` | Operação | `Monitores` (`AdminMonitores.tsx`) | Lista dos monitores ativos e cancelamento. | `monitores`, `cancelMonitor` | **Administração > Operação** |
| 6 | Objetivos e tarefas | `tarefas` | Operação | `Tarefas` (`AdminTarefas.tsx`) | Objetivos e tarefas da Yui: pausar, retomar, cancelar. | `tarefas`, `acaoTarefa` | **Organização** |
| 7 | Planos e avisos | `planos` | Operação | `PlanosEAvisos` (`AdminPlanos.tsx`) | Planos esperando decisão (aprovar, recusar), modo dos avisos e fila de avisos. | `planos`, `decidirPlano`, `avisos`, `pedirConfirmacao` | **Organização** (a fila de decisões também aparece na Central, em "precisa de você") |
| 8 | Yui na live | `live` | Operação | `LiveDoYoutube` (`AdminLive.tsx`) | Estado da Yui na live do YouTube, cota; entrar e sair da live. | `live`, `entrarNaLive`, `sairDaLive` | **Administração > Operação** |
| 9 | Bloqueios da Yui | `bans` | Operação | `Bans` (`AdminScreen.tsx`) | Bloqueios de usuário, servidor e canal: ver, banir, remover. | `bans`, `addBan`, `removeBan` | **Administração > Operação** |
| 10 | Configuração e chaves | `config` | IA e memória | `ConfigPainel` (`AdminConfig.tsx`) | Cofre de ajustes: 137 itens em 11 grupos; salvar, desfazer, ajuda por item. | `config`, `configSet`, `configRemove` | **Administração > Configuração** (por níveis, etapa 5) |
| 11 | IA | `ia` | IA e memória | `Ia` (`AdminScreen.tsx`); `AiProviders` (`AdminAi.tsx`) | Estado dos provedores, chaves por provedor, provedores próprios, teste, ligar e desligar, OmniRoute, zerar descansos. | `gateway`, `gatewayReset`, `ai`, `aiAddKey`, `aiRemoveKey`, `aiSetEnabled`, `aiTest`, `aiAddCustom`, `aiAddCustomKey`, `aiRemoveCustom`, `aiCustomOptions`, `aiCloudflare` | **Administração > Inteligência** |
| 12 | Memória | `memoria` | IA e memória | `Memoria` (`AdminScreen.tsx`) | Memória de **outras pessoas**: contagem, ver itens, apagar um item, apagar tudo de um usuário. | `memoryUsers`, `memoryInspect`, `memoryForget`, `memoryForgetUser` | **Administração > Segurança** (ver 2.1) |
| 13 | Projetos e decisões | `continuidade` | IA e memória | `Continuidade` (`AdminTransparencia.tsx`) | O que a Yui guardou de projetos e decisões; apagar. | `continuidade`, `apagarContinuidade` | **Conhecimento** |
| 14 | Listas | `listas` | IA e memória | `Listas` (`AdminTransparencia.tsx`) | Listas guardadas (só leitura, ver itens). | `listas` | **Conhecimento** |
| 15 | Skills | `skills` | IA e memória | `Skills` (`AdminTransparencia.tsx`) | Skills carregadas e pastas que não carregaram (só leitura). | `skills` | **Administração > Inteligência** |
| 16 | Integrações | `integracoes` | IA e memória | `Integracoes` (`AdminScreen.tsx`); `ReautorizarGoogle` (`AdminGoogle.tsx`) | Estado de cada integração (só leitura) e reautorização do Google. | `integrations`, `google`, `googleReautorizarInicio`, `googleReautorizarRetorno`, `pedirConfirmacao` | **Administração > Integrações** (Google, YouTube) |
| 17 | Ferramentas do computador | `ferramentas` | Segurança e registros | `Ferramentas` (`AdminScreen.tsx`) | Lista de ferramentas do PC, se estão liberadas e se pedem confirmação (só leitura). | `tools` | **Administração > Segurança** |
| 18 | Auditoria | `auditoria` | Segurança e registros | `Auditoria` (`AdminScreen.tsx`) | Últimos 100 eventos de auditoria. | `audit` | **Administração > Segurança** |
| 19 | Logs | `logs` | Segurança e registros | `Logs` (`AdminOps.tsx`) | Busca e leitura dos logs. | `logs` | **Administração > Segurança** |

### 1.3 Como fica cada área nova

| Área | Itens que entram |
|---|---|
| **Central** | Início (tudo), Admin > Geral (estado), Status (diagnóstico) |
| **Conversas** | Chat |
| **Conhecimento** | Minha memória (aba Memória), Arquivos, Projetos e decisões (seção 13), Listas (seção 14) |
| **Organização** | Lembretes, Objetivos e tarefas (6), Planos e avisos (7) |
| **Administração > Operação** | Servidores (2), Bloqueios (9), Rádio (4), GTA (3), Yui na live (8), Monitores (5), mais DM de teste e Reiniciar (1) |
| **Administração > Inteligência** | IA e modelos (11), Skills (15), Voz (grupo de chaves) |
| **Administração > Integrações** | Integrações (16): Google, YouTube |
| **Administração > Segurança** | Ferramentas do computador (17), Auditoria (18), Logs (19), Memória de terceiros (12) |
| **Administração > Configuração** | Configuração e chaves (10), por níveis |
| **Administração > Você** | Perfil, tema, Sair |

## 2. Duplicações a resolver

| # | Duplicação | Onde está | Proposta |
|---|---|---|---|
| 2.1 | **Memória** | Aba Memória (minha memória, `memories`) e Admin > Memória (memória das outras pessoas, `admin.memoryUsers`). Os dois se chamam "Memória". | Ficam **duas telas com nomes diferentes**: "Minha memória" em Conhecimento e "Memória de outras pessoas" em Administração > Segurança. A proposta aprovada não diz onde a segunda mora; sugiro Segurança, porque é privacidade e apagamento. **Precisa de decisão do Braga.** |
| 2.2 | **Status vs Início vs Admin > Geral** | Os três mostram saúde. Início: saúde, números e alertas. Status: diagnóstico e segurança. Geral: Discord, RAM, bloqueios, proteções. | A **Central** fica com o resumo e os alertas. O diagnóstico completo vira "Ver detalhes" dentro da Central. Do Geral, só a DM de teste e o Reiniciar saem da Central e vão para Administração > Operação, por serem ações. Os cartões de Bloqueios e Proteções do Geral viram um resumo com link para Bloqueios e Segurança. |
| 2.3 | **Sair** dentro do Status | Só o Status tem o botão. | Vai para Administração > Você e para o menu do perfil no celular. Nada de Sair escondido num diagnóstico. |
| 2.4 | **Saúde do computador, memória e lembretes** | Aparecem como cartões no Início e têm tela própria. | Na Central ficam como resumo com link. A tela completa fica só no lugar dela (Lembretes em Organização, memória em Conhecimento). |
| 2.5 | **Planos pendentes** | Admin > Planos e avisos; a Central também vai mostrar "o que precisa de você". | A decisão (aprovar, recusar) fica **só em Organização > Planos**. A Central mostra a contagem e abre a tela certa. |
| 2.6 | **Integrações vs Configuração** | Integrações é só leitura; os ajustes estão em Configuração e chaves (Google em "Geral", chaves em "Chaves"). | Integrações mostra o estado e o botão do Google. Cada linha leva ao item certo da Configuração. |
| 2.7 | **IA vs Configuração > Inteligência** | A tela IA tem atalho para Configuração, grupo "Inteligência" (26 itens). | Manter o atalho. Na v2, "Inteligência" passa a ser um subgrupo em que provedores e ajustes ficam lado a lado. |
| 2.8 | **Voz** | Não tem seção própria. Está em Configuração, grupo "Voz" (23 itens). | Administração > Inteligência > Voz abre o grupo "Voz" da Configuração (sem duplicar o formulário). |
| 2.9 | **Nome "Geral"** | Seção do Admin (`geral`) e grupo de chaves ("Geral"). | Renomear o grupo de chaves ou a seção para não confundir. Sugestão: o grupo vira "Região e fontes". |
| 2.10 | **Nome "Chat"** | A aba se chama Chat, a área nova se chama Conversas. | Renomear, como a proposta já diz. |

## 3. Configuração

O catálogo fica em `src/core/painelConfig.js` (constante `CATALOGO`). Hoje ele tem **137 itens em 11 grupos**. A tela desenha um cartão por item (a tela de Configuração do painel também lista outros blocos; ver o achado (b) na seção 5).

Níveis: **1** = dia a dia (ligar, desligar, escolher); **2** = avançado (limites, prazos, fallback); **3** = técnico (`YUI_*` em valor bruto).

Contagem por tipo: **b** = bool, **i** = inteiro, **d** = decimal, **e** = opção, **t** = texto, **s** = segredo.

| Grupo | Itens | Tipos | Pedem reinício | Pedem confirmação (afrouxam proteção) | Nível sugerido |
|---|---:|---|---:|---:|---|
| Chaves | 7 | 6 s, 1 t | 7 | 0 | **2**. Entram só pelo campo de segredo; mostra "definido" e os 4 últimos. |
| Voz | 23 | 4 b, 14 i, 5 t | 23 | 0 | **1** para os 4 liga/desliga (`YUI_TTS_OMNIROUTE`, `YUI_TTS_CLOUD`, `YUI_TTS_ENABLED`, `YUI_TTS_BARGE_IN`). **2** para limites por minuto e tamanho. **3** para modelo, voz e prazo. |
| Inteligência | 26 | 6 b, 11 i, 4 d, 5 t | 5 | 0 | **1** para os 6 liga/desliga (ver imagens, skills, mostrar modelo). **2** para tentativas, temperatura, prazo e tamanho por provedor. **3** para nomes de modelo. |
| Geral | 9 | 3 e, 4 b, 2 t | 3 | 2 | **1** (fuso, cidade, Google, GTA semanal, Newswire). `REDDIT_FETCH_MODE` e `YUI_GOOGLE_APP_PUBLICADO`: **3**. |
| Privacidade | 4 | 3 b, 1 i | 3 | 3 | **1**. Tudo aqui pede confirmação ao afrouxar. |
| Moderação | 5 | 2 b, 2 e, 1 t | 1 | 4 | **1** para AutoMod e termos de uso. `YUI_CANAL_APELACOES`: **2**. |
| Conversa | 31 | 14 b, 9 i, 8 e | 8 | 11 | **1** para os 14 liga/desliga (memória, listas, lembretes, planos, clima, pesquisa). **2** para limites de contexto e de tarefas. **3** para as chaves de recurso interno (`YUI_FASE_D`, `YUI_MEMORIA_V2`). |
| Monitores | 3 | 1 b, 2 i | 2 | 0 | **2**. |
| Alertas | 13 | 2 b, 7 i, 2 t, 2 e | 7 | 1 | **1** para `YUI_ALERTS` e `YUI_SILENCIO`. **2** para limites de disco, RAM, cooldown e resumo. |
| Relatório | 3 | 2 b, 1 i | 3 | 0 | **1**. |
| Mídia | 13 | 10 i, 3 b | 4 | 0 | **2** para limites de download e envio. **3** para intervalos do YouTube, da Twitch e do yt-dlp. |
| **Total** | **137** | | **66** | **21** | |

### 3.1 Chaves protegidas (só os nomes)

**Segredos** (o valor entra e nunca volta; a tela mostra só "definido"):
`AZURE_SPEECH_KEY`, `YOUTUBE_API_KEY`, `BRAVE_API_KEY`, `TAVILY_API_KEY`, `HORDE_API_KEY`, `TWITCH_CLIENT_SECRET`.

**Exigem confirmação** (gravar ou remover pede `confirm: true`; afrouxam privacidade ou segurança): `YUI_GOOGLE_REAUTORIZAR_PAINEL`, `YUI_GOOGLE_ESCRITA`, `YUI_VOZ_UNIFICADA`, `YUI_VOZ_GOOGLE`, `YUI_SALVAR_HISTORICO`, `REQUIRE_TOS`, `YUI_AUTOMOD_AI_BAN`, `YUI_AUTOMOD_PADRAO`, `YUI_AUTOMOD_MODO_PADRAO`, `YUI_CONTEXT_ENABLED`, `YUI_HISTORICO_COMPARTILHADO`, `YUI_APP_COMANDOS`, `YUI_PLANOS`, `YUI_PLANOS_AUTO`, `YUI_PLANOS_PAINEL`, `YUI_YOUTUBE_LIVE`, `YUI_LIVE_AMIGOS`, `YUI_CONTINUIDADE`, `YUI_HISTORICO_DIAS`, `YUI_MEMORY_ENABLED`, `YUI_ALERTS`.

**Fora do cofre de propósito** (continuam só no `.env`; não aparecem no painel): token do Discord, senha e sessão do painel, dono, políticas de segurança, rota privada, Gmail, retenção da memória, caminhos de arquivo e comandos. Também ficam fora os endereços (URLs) dos provedores de IA. Fonte: comentário no topo de `src/core/painelConfig.js`.

**Regras que a v2 não pode quebrar:** `YUI_PAINEL_CONFIG_EDIT=false` trava toda edição; cofre ilegível bloqueia a tela; o arquivo pode estar protegido pela DPAPI. A tela atual mostra esses três estados em `AdminConfig.tsx`.

## 4. "Nada se perde": checagem por tela

Marque depois da mudança. "Confirma" = hoje já abre `confirmAction`.

### 4.1 Início (Central)
- [ ] Atualizar o painel.
- [ ] Enviar o resumo da manhã agora (`reminders.morningSend`).
- [ ] Atalhos para outras abas (`onNavigate`) continuam levando ao lugar certo.
- [ ] Cartões: Saúde, Yui na live, Alertas, IA por hora, Saúde do PC, Atividade recente, Memória, Lembretes.

### 4.2 Chat (Conversas)
- [ ] Enviar mensagem.
- [ ] Confirmar ou recusar ação pedida pela Yui (`confirm`).
- [ ] Nova conversa.

### 4.3 Lembretes (Organização)
- [ ] Criar lembrete.
- [ ] Adiar: +30 min, +1 h, Amanhã 9h.
- [ ] Apagar (com "Apagar mesmo" e Cancelar).
- [ ] Atualizar a lista.
- [ ] Ver o resumo agora.
- [ ] Enviar o resumo por mensagem.

### 4.4 Arquivos (Conhecimento)
- [ ] Enviar arquivo.
- [ ] Nova pasta (Criar, Cancelar).
- [ ] Abrir ou Baixar.
- [ ] Renomear (Renomear, Cancelar).
- [ ] Apagar para a lixeira (Apagar, Cancelar).
- [ ] Lixeira: Restaurar e Apagar de vez (com Cancelar).
- [ ] Gerar link de compartilhamento.
- [ ] Buscar, ver recentes, ver uso, ver auditoria.
- [ ] Limpar a lista de envios.
- [ ] Atualizar.

### 4.5 Memória (Conhecimento > Minha memória)
- [ ] Ver as lembranças.
- [ ] Adicionar (Salvar).
- [ ] Apagar uma (confirma).
- [ ] Apagar toda a memória (confirma).

### 4.6 Status (Central > diagnóstico; Você)
- [ ] Atualizar diagnóstico.
- [ ] Ver o papel de quem está logado e o endereço do serviço.
- [ ] Sair.

### 4.7 Admin, uma seção por vez

**Geral**
- [ ] Atualizar.
- [ ] Enviar DM de teste para o meu Discord.
- [ ] Reiniciar a Yui (confirma; texto muda se o cérebro é separado).

**Servidores**
- [ ] Trocar o AutoMod por servidor (Desligado, Gatilho, MCP, Ambos).
- [ ] Mudar o canal de cada aviso (confirma).
- [ ] Seguir canal do YouTube (e o modo de live), parar de seguir (confirma).
- [ ] Seguir streamer da Twitch, parar de seguir (confirma).
- [ ] Ferramentas do servidor: ligar, desligar, restaurar o padrão (confirma).
- [ ] Persona por canal: salvar (confirma), restaurar (confirma).
- [ ] Falas espontâneas: mudar frequência ou porcentagem (confirma).
- [ ] Menções: mudar "responde a todos".
- [ ] Termos de uso: ler, aceitar (confirma), revogar (confirma).

**GTA**
- [ ] Atualizar.
- [ ] Republicar por servidor (confirma).
- [ ] Abrir a fonte.

**Rádio**
- [ ] Iniciar o rádio num servidor (escolher canal de voz e texto).
- [ ] Tocar uma faixa, escolher uma faixa.
- [ ] Pausar, Retomar, Pular.
- [ ] Parar a música (confirma; limpa a fila).
- [ ] Tirar a Yui da call (confirma).
- [ ] Ver e esconder a fila.
- [ ] Atualizar.

**Monitores**
- [ ] Atualizar.
- [ ] Cancelar um monitor (confirma).

**Objetivos e tarefas**
- [ ] Pausar e Retomar a tarefa.
- [ ] Pausar e Retomar o objetivo.
- [ ] Cancelar tarefa e Cancelar objetivo (confirma; é definitivo).
- [ ] Atualizar.

**Planos e avisos**
- [ ] Aprovar plano.
- [ ] Recusar plano (confirma).
- [ ] Ver o modo dos avisos, a fila e os "só observando".
- [ ] Atualizar.

**Yui na live**
- [ ] Entrar na live (colar o endereço).
- [ ] Sair da live.
- [ ] Ver cota e último erro.
- [ ] Atualizar.

**Bloqueios da Yui**
- [ ] Ver os bloqueios de usuário, servidor e canal.
- [ ] Banir (tipo e ID).
- [ ] Remover bloqueio (confirma).
- [ ] Atualizar.

**Configuração e chaves**
- [ ] Filtrar por grupo e buscar.
- [ ] Salvar um valor (confirma quando o item está na lista de confirmação).
- [ ] Salvar um segredo.
- [ ] Desfazer o ajuste (confirma).
- [ ] "Como isso funciona" em cada item.
- [ ] Avisos do cofre: ilegível, edição desligada, arquivo protegido, reinício necessário.

**IA**
- [ ] Adicionar chave a um provedor; remover (confirma).
- [ ] Salvar modelos, Testar provedor.
- [ ] Ligar e desligar provedor.
- [ ] Adicionar provedor próprio (id, endereço, modelos, chave); Cancelar.
- [ ] Excluir provedor próprio (confirma).
- [ ] Zerar descansos (confirma).
- [ ] Abrir o painel do OmniRoute.
- [ ] Atalho para Configuração, grupo Inteligência.
- [ ] Atualizar.

**Memória (outras pessoas)**
- [ ] Ver a lista e a contagem.
- [ ] Ver detalhes e Ocultar.
- [ ] Apagar um item.
- [ ] Apagar tudo de um usuário (confirma).
- [ ] Atualizar.

**Projetos e decisões**
- [ ] Ver os itens.
- [ ] Apagar (confirma).
- [ ] Atualizar.

**Listas**
- [ ] Ver e esconder os itens.
- [ ] Atualizar.

**Skills**
- [ ] Ver skills carregadas e pastas que falharam.
- [ ] Atualizar.

**Integrações**
- [ ] Ver o estado de cada integração.
- [ ] Reautorizar o Google: começar, abrir o link, colar o retorno, concluir (confirma).
- [ ] Atualizar.

**Ferramentas do computador**
- [ ] Ver a lista, o estado (liberada ou bloqueada) e o motivo.

**Auditoria**
- [ ] Ver os 100 últimos eventos.
- [ ] Atualizar.

**Logs**
- [ ] Buscar.
- [ ] Atualizar.

### 4.8 Comportamentos que não podem sumir
- [ ] Acesso restrito ao dono (Início, Lembretes, Arquivos, Admin).
- [ ] Rolagem volta ao topo ao trocar de seção ou de filtro (corrigido na etapa 0).
- [ ] No celular, nenhuma seção fica escondida fora da tela.
- [ ] Atalho IA para Configuração abre o grupo "Inteligência".
- [ ] Testes de `testID` usados pela suíte (`admin-tab-*`, `admin-grupo-*`, `admin-rolagem`, `btn-restart`, `restart-msg`, `overview-error`, `status-error`, `config-cofre-ilegivel`). Se a navegação mudar, os testes mudam junto, sem perder cobertura.

## 5. Achados de rolagem da etapa 0

Causa da "Config em branco ao rolar": não reproduziu como tela vazia em 1440px nem em 375px. O que existe de fato: (a) trocar de seção ou de filtro mantinha a rolagem da lista anterior, então a lista nova abria no meio ou no fim (corrigido na etapa 0: volta ao topo); (b) a Configuração desenha todos os 137 cartões do catálogo de uma vez e só esconde os de fora do filtro (display none), e o 'Todos' chega a ~34 mil px; uma camada desse tamanho pode deixar de ser pintada num painel em segundo plano, o que explica a tela vazia vista na captura; fica para a etapa 5 (renderizar só o grupo escolhido, com busca); (c) no celular, cabeçalho e pílulas ficam fixos e a área que rola tem só ~388 de 812 px; resolve na etapa 3 (navegação nova).

## 6. Pontos para decidir ou conferir

- **Onde mora "Memória de outras pessoas"** (2.1). Sugestão: Administração > Segurança.
- **"Voz" na Administração** (2.8): subgrupo de Inteligência que abre o grupo "Voz" da Configuração.
- **Quem não é dono** continua vendo Chat, Memória e Status. A navegação nova precisa manter Conversas, Minha memória e o menu do perfil (com Sair) para essas pessoas.
- **Permissões:** nenhuma permissão muda. Cada ação mantém a rota e a regra descritas em `PAINEL_FASE0_MATRIZ.md`.
