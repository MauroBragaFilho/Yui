# Painel da Yui: Fase 0 (matriz de propriedade e contrato de navegação)

Alice, 27/11/2026. Base: produção `dc5c880`.

- **Origem:** o Braga aprovou o desenho fechado com a Liz no chat "Avaliar Fase 1" e liberou só a Fase 0 ("Sim, faça a Fase 0").
- **Escopo:** este documento é só desenho. Nenhuma linha de código mudou.
- **Para que serve:** é o contrato das fases seguintes. Cada ajuste, botão, indicador e operação tem aqui uma página responsável, uma origem de dados e uma regra de permissão. Nada é movido no código antes de o Braga confirmar esta versão.
- **Revisão 1 (27/11, noite):** incorpora o parecer da Liz sobre a primeira versão. Ela aprovou a matriz conceitualmente e pediu estas mudanças: decisões de A7, A8 e A9; autorização separada por tipo de operação (A1); A4 fora da Saúde; A3 e A5 esclarecidos; resumo por página atualizado; matrizes A e B coerentes. A situação de cada achado está na seção 9.
- **Contrato:** o Braga confirmou a Revisão 1 em 27/11 ("Confirmo"). A partir daqui, as fases seguem esta matriz. Qualquer mudança nela passa de novo pela Liz e pelo Braga.

## 1. Como ler

**As colunas pedidas pela Liz:**
- **Recurso:** o que se administra (ajuste, ação ou indicador).
- **Página responsável:** o único lugar onde se edita o ajuste ou se executa a ação.
- **Origem dos dados:** a rota da API ou o armazenamento que fornece o estado.
- **Configuração:** a chave ou o serviço por trás.
- **Escopo:** Global, Por servidor, Por canal ou Por pessoa.
- **Permissão:** quem consulta e quem altera.
- **Exibição secundária:** onde o recurso pode aparecer só como resumo, sem controle, com "abrir" levando à página responsável.
- **Impacto:**
  - Imediato.
  - Reinício: a Yui precisa reiniciar, o que derruba a call e o rádio.
  - Sessão ativa: afeta o que está acontecendo agora.
- **Sensibilidade:**
  - Público: qualquer pessoa logada vê.
  - Privado: só o dono vê.
  - Segredo: o valor entra e nunca volta à tela; a tela mostra só "definido" ou "não definido".

**Códigos de permissão.** Vêm da matriz de políticas (`src/core/security/permissionMatrix.js`). Cada código tem 5 letras, uma para cada origem, nesta ordem:
1. dono no PC;
2. dono remoto (o painel e o app);
3. dono na DM;
4. admin do servidor;
5. membro.

As letras:
- **A** = automático;
- **S** = pede confirmação;
- **C** = crítica;
- **D** = negado.

Quando o modo é observe, o padrão, a política só registra e deixa passar. Quando o modo é enforce, C e D viram 403.

Duas observações sobre as permissões:
- O painel chega **sempre como remoto**. O `tailscale serve` manda cabeçalho de encaminhamento, e `isLocalRequest` exige endereço de loopback **sem** esse cabeçalho.
- Além da política, as rotas `/v1/admin/*` conferem o dono dentro do próprio código.

## 2. Contrato de navegação

### 2.1 Menu principal

| Item | Quem vê | No celular | O que mora aqui | Substitui |
|---|---|---|---|---|
| Início | dono | barra | O que pede atenção agora: frase de estado, alertas, Yui na live (se houver), próximos lembretes, atividade importante e atalhos. Sem números repetidos. | Início atual |
| Chat | todos | barra | Conversa com a Yui. | Chat (igual) |
| Agenda | dono | barra | Lembretes, resumo do dia e, depois da C3, compromissos e tarefas do Google (só leitura). Seção "Ajustes da agenda" (decidido em A7). | Lembretes |
| Memória | todos | barra | A memória da Yui sobre você. | Memória (igual) |
| Arquivos | dono | Mais | Servidor de arquivos (BDS). | Arquivos (igual) |
| Saúde | dono | Mais | Diagnóstico de infraestrutura e funcional, mais as operações (DM de teste e Reiniciar a Yui). | Parte do dono do Status; saúde e ações do Admin > Geral |
| Administração | dono | Mais | Os 4 grupos da seção 2.2. | Admin |
| Você | todos | Mais (dono) ou barra (membros) | Papel e permissões, tipo e retenção da memória, onde a IA roda (Local ou Nuvem), aparência e um único **Sair**. | Parte de todos do Status e rodapé da barra lateral |

- **Membros veem 3 itens:** Chat, Memória e Você. No celular, os 3 ficam na barra, sem "Mais".
- **Ao entrar:** o dono abre no Início e os outros no Chat, como hoje.

### 2.2 Administração (só o dono)

| Grupo | Página | Seções internas | Vem de (hoje) |
|---|---|---|---|
| Operação | **Servidores** | Nível 1: lista de servidores e "Padrões de todos os servidores". Nível 2, com o seletor no topo: Funções, Publicações, Conversa, Moderação. | Servidores (3 níveis), Moderação do cofre |
| Operação | **GTA** | Estado e ativação; fontes; publicações e republicar; resumo dos canais (só leitura, abre Servidores > Publicações). | GTA, Integrações > GTA, cofre > Geral |
| Operação | **Voz e rádio** | Estado da voz; rádio e sessões; Voz da Yui; ajustes de fala; voz unificada e privacidade. | Rádio, cofre > Voz e Privacidade |
| Operação | **Downloads** | Limites de download e anexos; yt-dlp. | cofre > Mídia |
| Operação | **Alertas e resumo do dia** | Alertas por DM; limites de disco, RAM e internet; filtro de avisos (hora certa, horário silencioso e teto por dia); resumo do dia e relatório de saúde. | cofre > Alertas e Relatório; o filtro de avisos sai de Planos e avisos (A8) |
| Operação | **Monitores** | Interruptor e intervalos; lista com Cancelar. | Monitores, cofre > Monitores |
| Operação | **Transmissões** | Yui na live; intervalos de YouTube e Twitch; avisos de transmissão de todos os servidores (só leitura); estado das conexões (só leitura; as credenciais ficam em Contas e integrações, A9). | Live do YouTube, cofre > Mídia e Conversa |
| Operação | **Planos** | Ativação; aprovação automática; aprovar e recusar; histórico e estado dos planos. | Planos e avisos (sem o filtro de avisos, A8), cofre > Conversa |
| Inteligência | **IA** | Visão geral; provedores e chaves; modelos e parâmetros; imagens e visão; comportamento das respostas; Gateway (Zerar descansos). | Admin > IA, cofre > Inteligência e Chaves (AI Horde) |
| Inteligência | **Conversa** | Contexto e continuidade; pesquisa na internet; clima; privacidade da conversa. É o **comportamento** da Yui ao conversar, não os canais do Discord. | cofre > Conversa e Inteligência |
| Inteligência | **Memória** | Memória das pessoas (ver e apagar) e o interruptor do sistema de memória. | Admin > Memória, cofre |
| Inteligência | **Projetos e decisões** | Interruptor e lista. | Projetos e decisões, cofre |
| Inteligência | **Listas** | Interruptor e listas. | Listas, cofre |
| Inteligência | **Skills** | Interruptor e skills. | Skills, cofre |
| Segurança | **Proteções** | Modo somente leitura (só leitura no painel), modo da política e proteções ativas. | Admin > Geral > Proteções, Status |
| Segurança | **Ferramentas do computador** | O que a IA pode executar no computador (Liberada ou Bloqueada, pede confirmação). | Admin > Ferramentas |
| Segurança | **Bloqueios da Yui** | Usuários, servidores e canais que a Yui ignora. | Bans, Admin > Geral > Bloqueios |
| Segurança | **Auditoria** | Eventos, num dicionário único de nomes. | Auditoria |
| Segurança | **Logs** | Filtros e busca. | Logs |
| Conexões | **Contas e integrações** | Google da Yui; YouTube da Yui; Twitch da Yui; OmniRoute (quando houver credencial de acesso); chaves de serviços externos (voz e busca). A tela separa os tipos: contas OAuth, chaves de API e segredos de cliente (A9). | Integrações, cofre > Chaves, Reautorizar o Google |
| Conexões | **Todos os ajustes** | Busca em todo o cofre; cada resultado tem "Abrir" e leva à página responsável com o campo destacado. | Configuração e chaves |

**Somem:**
- Admin > Geral: o conteúdo se divide entre Saúde e Proteções.
- Integrações: os selos vão para o topo de cada página e as contas para Contas e integrações.
- Os nomes Rádio, Live do YouTube, Bans, Planos e avisos e Configuração e chaves.

### 2.3 Celular (o mesmo código do app Android)

- **Barra do dono:** Início, Chat, Agenda, Memória e Mais. Dentro de Mais ficam Arquivos, Saúde, Administração e Você.
- **Administração:** primeiro a lista de grupos, depois a página. O cabeçalho mostra o título e o botão de voltar.
- **Proibido:**
  - hover;
  - menus só de mouse;
  - tabelas largas: no celular, tabela vira lista de cartões.
- **Servidores:** o seletor fica no topo e as 4 abas são roláveis.
- **Testes:** o celular é testado em **toda** fase. A Fase 6 é só acabamento.

## 3. Regras do contrato

1. **R1, ver em vários lugares e editar em um só.** A tabela da Liz:

   | Elemento | Pode aparecer em vários lugares? | Pode ser editado em vários lugares? |
   |---|---|---|
   | Estado e indicadores | Sim | Não |
   | Configurações | Resumo e atalhos | Não |
   | Ações operacionais | Atalhos contextuais | Só na página responsável |
   | Segredos | Não são exibidos | Só na página responsável |
   | Histórico e auditoria | Resumos | Só na área responsável |

2. **R2, Todos os ajustes não edita.** A busca encontra pelo rótulo, pela descrição ou pelo nome técnico e leva até o campo. Não existe uma segunda implementação de edição.
3. **R3, português na tela.** Título e descrição ficam em português. O nome técnico (`YUI_...`) aparece só em "Detalhes técnicos" e na busca. Os valores internos são traduzidos (tabela na seção 8).
4. **R4, segredos.**
   - O valor entra e nunca volta.
   - A busca não devolve valor de segredo.
   - A tela mostra só "definido" ou "não definido".
   - A versão por chave (C5) continua valendo.
5. **R5, credenciais.** Toda credencial de serviço externo mora em Contas e integrações, **exceto as dos provedores de IA**, que moram na página IA porque têm teste e rodízio próprios. Decidido em A9. A tela diferencia visualmente contas OAuth, chaves de API e segredos de cliente.
6. **R6, herança.** Onde há valor geral e valor por servidor, a página do servidor mostra:
   - "Padrão (valor herdado)";
   - "Personalizado";
   - ou "Desligado no geral", quando a chave mestra geral está desligada.
7. **R7, impacto.** Um ajuste que exige reinício avisa antes de gravar e diz o que cai (call e rádio). Um ajuste que afrouxa a segurança continua pedindo confirmação: é o `confirmar` do catálogo. A classe de autorização de cada ajuste está na seção 4 (A1).
8. **R8, autorização no servidor.** Esconder uma área não protege nada. Toda rota de escrita continua conferindo o dono e a política.
9. **R9, dicionário único.** A Atividade recente do Início e a Auditoria usam o mesmo dicionário de nomes de eventos.
10. **R10, mesma origem.** Indicadores iguais em telas diferentes vêm da mesma rota. Exemplo: os limites de RAM e disco do Início passam a vir do servidor, com os números do cofre, e não de uma porcentagem fixa no app.
11. **R11, celular em toda fase.** Antes de cada publicação, mando à Liz:
    - capturas;
    - a lista de rotas e componentes;
    - os testes de dono e não dono;
    - os testes do cofre (leitura, gravação, concorrência e segredos);
    - os testes no PC e no Android.

    O diff só vai com o OK do Braga.
12. **R12, somente leitura vale para tudo.** Com `YUI_READ_ONLY` ligado, nenhuma gravação passa, de nenhuma classe. A chave da DM (C2) não é exceção.

## 4. Matriz A: os 119 ajustes do cofre

**Colunas comuns a toda a matriz A:**
- **Origem:** o cofre do painel (`GET /v1/admin/config`; gravação `PUT` e `DELETE /v1/admin/config/<CHAVE>`).
- **Escopo:** Global.
- **Permissão:**
  - Só o dono consulta e altera.
  - **Hoje:** os 119 passam pela mesma política, `admin.ai_configure` = `SCDDD`: no PC pede confirmação; pelo painel é **crítica**; em qualquer outro lugar é negada.
  - **Alvo decidido com a Liz (A1):** a autorização passa a depender da classe do ajuste, na tabela abaixo. O armazenamento não muda. A mudança na política precisa de aprovação própria do Braga e da Liz; esta matriz só registra o alvo.
  - O modo somente leitura nega toda gravação, de qualquer classe (R12).
- **Exibição secundária:** todo ajuste aparece também em Todos os ajustes, só como busca. A coluna "Depende de / resumo em" lista só os casos extras.
- **Impacto:**
  - **Reinício** quando o catálogo marca `reinicio: true`; **Imediato** nos outros.
  - Os marcados com **(conf.)** pedem confirmação no valor que afrouxa.
- **Sensibilidade:** **Segredo** quando o tipo é segredo; **Privado** nos outros. **(priv.)** marca os ajustes de privacidade pessoal.

**Classes de autorização (A1).** A classe sai do próprio catálogo, sem lista paralela: `confirmar` marca o ajuste que afrouxa a segurança ou a privacidade, e o tipo segredo marca a credencial.

| Classe | Como reconhecer na matriz | Ajustes | Alvo pelo painel (dono remoto) |
|---|---|---|---|
| Comum | Sem **(conf.)** e sem **Segredo** | 95 | S: confirmação no painel |
| Afrouxa a segurança ou a privacidade | Impacto com **(conf.)** | 18 | S com confirmação reforçada |
| Credencial externa | **Segredo**, fora da página IA | 5 | S mais a chave da DM (C2) |
| Credencial de IA | **Segredo** na página IA (AI Horde) | 1 | S mais a chave da DM (C2); vale também para as chaves de IA da matriz B |
| **Total** | | **119** | |

Resumo por página responsável:

| Página | Ajustes |
|---|---|
| Voz e rádio | 26 |
| IA | 27 |
| Conversa | 12 |
| Alertas e resumo do dia | 14 |
| Contas e integrações | 8 |
| Downloads | 8 |
| Planos | 3 |
| Servidores (padrões) | 5 |
| Transmissões | 4 |
| GTA | 3 |
| Monitores | 3 |
| Agenda | 2 |
| Memória | 1 |
| Projetos e decisões | 1 |
| Listas | 1 |
| Skills | 1 |
| **Total** | **119** |

### 4.1 Voz e rádio (26)

| Ajuste | Chave | Impacto | Sens. | Depende de / resumo em |
|---|---|---|---|---|
| Yui fala na call | YUI_TTS_ENABLED | Reinício | Privado | Chave mestra. Em Servidores > Funções, "Falar na call" mostra "Desligado no geral" (R6). |
| Voz pelo OmniRoute (Leda) | YUI_TTS_OMNIROUTE | Reinício | Privado | Depende da Yui falar na call |
| Vozes de nuvem de reserva (Azure, Edge) | YUI_TTS_CLOUD | Reinício | Privado | Depende da Yui falar na call; usa a chave do Azure (Contas) |
| Aquecimento da voz (minutos) | YUI_TTS_OMNIROUTE_KEEPALIVE_MINUTES | Reinício | Privado | Depende da voz pelo OmniRoute |
| Espera depois de limite de uso (segundos) | YUI_TTS_ESPERA_429_S | Reinício | Privado | Depende da voz pelo OmniRoute |
| Estilo da voz da Leda | YUI_TTS_OMNIROUTE_ESTILO | Reinício | Privado | Depende da voz pelo OmniRoute |
| Modelo de voz no OmniRoute | YUI_TTS_OMNIROUTE_MODELO | Reinício | Privado | Depende da voz pelo OmniRoute |
| Voz no OmniRoute | YUI_TTS_OMNIROUTE_VOZ | Reinício | Privado | Depende da voz pelo OmniRoute |
| Máximo de falas por dia no OmniRoute | YUI_TTS_OMNIROUTE_TETO_DIA | Reinício | Privado | Depende da voz pelo OmniRoute |
| Prazo da voz no OmniRoute (milissegundos) | YUI_TTS_OMNIROUTE_TIMEOUT_MS | Reinício | Privado | Depende da voz pelo OmniRoute |
| Voz do Azure | YUI_TTS_AZURE_VOICE | Reinício | Privado | Depende das vozes de reserva |
| Voz do Edge | YUI_TTS_EDGE_VOICE | Reinício | Privado | Depende das vozes de reserva |
| Velocidade da voz do Windows | YUI_TTS_SAPI_RATE | Reinício | Privado | |
| Caracteres falados por resposta | YUI_TTS_MAX_CHARS | Reinício | Privado | |
| Frases faladas por resposta | YUI_TTS_MAX_SENTENCES | Reinício | Privado | |
| Caracteres por frase falada | YUI_TTS_MAX_SENTENCE_CHARS | Reinício | Privado | |
| Segundos de fala por resposta | YUI_TTS_MAX_SECONDS | Reinício | Privado | |
| Intervalo entre falas para a mesma pessoa (segundos) | YUI_TTS_USER_GAP_SECONDS | Reinício | Privado | |
| Falas por minuto por pessoa | YUI_TTS_USER_PER_MIN | Reinício | Privado | |
| Falas por minuto por servidor | YUI_TTS_GUILD_PER_MIN | Reinício | Privado | |
| Falas por minuto no total | YUI_TTS_GLOBAL_PER_MIN | Reinício | Privado | |
| Parar de falar quando alguém interrompe | YUI_TTS_BARGE_IN | Reinício | Privado | |
| Fala que conta como interrupção (milissegundos) | YUI_TTS_BARGE_IN_MS | Reinício | Privado | Depende de parar quando interrompe |
| Voz unificada (memória pessoal na call) | YUI_VOZ_UNIFICADA | Reinício (conf.) | Privado (priv.) | Resumo em Você (só para o dono) |
| Agenda do Google por voz | YUI_VOZ_GOOGLE | Reinício (conf.) | Privado (priv.) | Depende da voz unificada e do Google ligado. Resumo em Contas e integrações > Google. |
| Prazo da resposta na voz unificada (segundos) | YUI_VOZ_PRAZO_S | Reinício | Privado | Depende da voz unificada |

### 4.2 IA (27)

| Ajuste | Chave | Impacto | Sens. | Depende de / resumo em |
|---|---|---|---|---|
| AI Horde (chave) | HORDE_API_KEY | Reinício | **Segredo** | Sai do grupo Chaves e vai para Provedores e chaves (resolve a duplicata 5) |
| Gemini: modelo principal | GEMINI_MODEL | Reinício | Privado | |
| Gemini: modelo reserva | GEMINI_MODEL_FALLBACK | Reinício | Privado | |
| Groq: modelo | GROQ_MODEL | Reinício | Privado | |
| Hugging Face: modelo | HF_MODEL | Reinício | Privado | |
| LM Studio: modelo | LOCAL_LLM_MODEL | Reinício | Privado | |
| LM Studio: temperatura | YUI_IA_LMSTUDIO_TEMPERATURA | Imediato | Privado | |
| LM Studio: prazo (milissegundos) | YUI_IA_LMSTUDIO_TIMEOUT_MS | Imediato | Privado | |
| LM Studio: tamanho máximo da resposta | YUI_IA_LMSTUDIO_MAX_TOKENS | Imediato | Privado | |
| Gemini: temperatura | YUI_IA_GEMINI_TEMPERATURA | Imediato | Privado | |
| Gemini: prazo | YUI_IA_GEMINI_TIMEOUT_MS | Imediato | Privado | |
| Gemini: tamanho máximo da resposta | YUI_IA_GEMINI_MAX_TOKENS | Imediato | Privado | |
| Pollinations: prazo | YUI_IA_POLLINATIONS_TIMEOUT_MS | Imediato | Privado | |
| Pollinations: tamanho máximo da resposta | YUI_IA_POLLINATIONS_MAX_TOKENS | Imediato | Privado | |
| Hugging Face: temperatura | YUI_IA_HF_TEMPERATURA | Imediato | Privado | |
| Hugging Face: prazo | YUI_IA_HF_TIMEOUT_MS | Imediato | Privado | |
| Hugging Face: tamanho máximo da resposta | YUI_IA_HF_MAX_TOKENS | Imediato | Privado | |
| AI Horde: temperatura | YUI_IA_HORDE_TEMPERATURA | Imediato | Privado | |
| AI Horde: prazo | YUI_IA_HORDE_TIMEOUT_MS | Imediato | Privado | |
| AI Horde: tamanho máximo da resposta | YUI_IA_HORDE_MAX_TOKENS | Imediato | Privado | |
| Refazer recusa genérica em perguntas de jogo | YUI_IA_REFAZER_RECUSA | Imediato | Privado | |
| Mostrar qual modelo respondeu | YUI_IA_MOSTRAR_MODELO | Imediato | Privado | |
| Mostrar o modelo enquanto pensa | YUI_IA_MOSTRAR_MODELO_PENSANDO | Imediato | Privado | |
| Novas tentativas quando a resposta vem quebrada | YUI_IA_RETENTATIVAS | Imediato | Privado | |
| Ver imagens anexadas | YUI_VISION | Imediato | Privado | Seção Imagens e visão |
| Imagens por pessoa por hora | YUI_IMAGE_PER_HOUR | Imediato | Privado | Seção Imagens e visão. Vale para o Discord e o app (C4). |
| Gerar imagem pelo Chat do app | YUI_APP_IMAGEM | Imediato | Privado | Seção Imagens e visão. Não confundir com "Gerar imagens no servidor" (Funções, por servidor; ver A6). |

### 4.3 Conversa (12)

| Ajuste | Chave | Impacto | Sens. | Depende de / resumo em |
|---|---|---|---|---|
| Contexto das conversas por horas | YUI_CONTEXT_ENABLED | Reinício (conf.) | Privado | Chave mestra do contexto |
| Por quantas horas lembrar | YUI_CONTEXT_TTL_HOURS | Imediato | Privado | Depende do contexto |
| Tamanho máximo do contexto (caracteres) | YUI_CONTEXT_MAX_CHARS | Imediato | Privado | Depende do contexto |
| Máximo de falas no contexto | YUI_CONTEXT_MAX_TURNS | Imediato | Privado | Depende do contexto |
| Mesmo fio no painel, no app e na DM | YUI_HISTORICO_COMPARTILHADO | Imediato (conf.) | Privado (priv.) | |
| Listas, lembretes e memória pelo chat do app | YUI_APP_COMANDOS | Reinício (conf.) | Privado | |
| Contar à IA o servidor e o canal | YUI_IA_CONTEXTO_DO_SERVIDOR | Imediato | Privado | Sai do grupo Inteligência |
| Pesquisar sozinha quando a pergunta pede | YUI_PESQUISA_POR_INTENCAO | Imediato | Privado | Seção Pesquisa. Usa as chaves de busca (Contas). |
| Agente de pesquisa na web | YUI_RESEARCH_ENABLED | Imediato | Privado | Seção Pesquisa |
| Consulta de clima e previsão | YUI_CLIMA | Imediato | Privado | Seção Clima |
| Cidade padrão do clima | YUI_CLIMA_CIDADE_PADRAO | Imediato | Privado | Depende do clima |
| Guardar os pedidos e as respostas num arquivo | YUI_SALVAR_HISTORICO | Imediato (conf.) | Privado (priv.) | Seção Privacidade da conversa |

### 4.4 Alertas e resumo do dia (14)

| Ajuste | Chave | Impacto | Sens. | Depende de / resumo em |
|---|---|---|---|---|
| Avisos de erro por DM | YUI_ALERTS | Imediato (conf.) | Privado | A Saúde mostra se está ligado |
| Intervalo para repetir o mesmo aviso (minutos) | YUI_ALERTS_COOLDOWN_MINUTES | Reinício | Privado | |
| Alertas de disco, memória e internet | YUI_ALERTAS_EVENTOS | Reinício | Privado | Chave mestra dos limites abaixo |
| Conferir o computador a cada (milissegundos) | YUI_ALERTAS_EVENTOS_MS | Reinício | Privado | |
| Avisar com disco livre abaixo de (GB) | YUI_ALERTA_DISCO_GB | Reinício | Privado | A Saúde e o Início **leem** este valor (R10) |
| Avisar com memória livre abaixo de (MB) | YUI_ALERTA_RAM_MB | Reinício | Privado | A Saúde e o Início **leem** este valor (R10) |
| Minutos de memória baixa antes de avisar | YUI_ALERTA_RAM_MIN | Reinício | Privado | |
| Endereço para testar a internet | YUI_ALERTA_INTERNET_ALVO | Reinício | Privado | |
| Resumo do dia por DM | YUI_MORNING_REPORT | Reinício | Privado | Hoje se chama "Relatório matinal por DM". A Agenda mostra se está ligado. |
| Hora do resumo do dia | YUI_MORNING_REPORT_HOUR | Reinício | Privado | Depende do resumo do dia |
| Relatório de saúde diário | YUI_HEALTH_REPORT | Reinício | Privado | |
| Avisos na hora certa (filtro) | YUI_AVISOS_FILTRO | Imediato | Privado | Seção Filtro de avisos. Veio de Planos e avisos (A8). |
| Horário silencioso | YUI_SILENCIO | Imediato | Privado | Seção Filtro de avisos (A8) |
| Teto de avisos por dia | YUI_AVISOS_POR_DIA | Imediato | Privado | Seção Filtro de avisos (A8) |

### 4.5 Contas e integrações (8)

| Ajuste | Chave | Impacto | Sens. | Depende de / resumo em |
|---|---|---|---|---|
| Google Agenda e Tarefas (somente leitura) | YUI_GOOGLE | Imediato | Privado | Resumo na Agenda (selo "Google conectado" ou "desligado") |
| Reautorizar o Google pelo painel | YUI_GOOGLE_REAUTORIZAR_PAINEL | Imediato (conf.) | Privado | Fica desligado até a C3. Com a C3, vira o fluxo "Conectar conta". |
| Azure Speech (chave) | AZURE_SPEECH_KEY | Reinício | **Segredo** | Usada pela Voz e rádio (vozes de reserva) |
| Região do Azure Speech | AZURE_SPEECH_REGION | Reinício | Privado | |
| YouTube Data API (chave) | YOUTUBE_API_KEY | Reinício | **Segredo** | Usada pelas Transmissões. Transmissões mostra só o estado (A9). |
| Twitch (segredo do cliente) | TWITCH_CLIENT_SECRET | Reinício | **Segredo** | Usado pelas Transmissões (A9) |
| Brave Search (chave) | BRAVE_API_KEY | Reinício | **Segredo** | Usada pela Conversa > Pesquisa e pelos Monitores |
| Tavily Search (chave) | TAVILY_API_KEY | Reinício | **Segredo** | Usada pela Conversa > Pesquisa e pelos Monitores |

Com a C3, entram nesta página o ID e o segredo do cliente OAuth do Google (Segredo) e o envio do JSON, se o Braga aprovar.

**Tipos de conexão (A9).** A tela separa visualmente três tipos, porque não são equivalentes:
- **conta OAuth:** o Google da Yui (e, com a C3, o cliente OAuth);
- **chave de API:** Azure Speech, YouTube Data API, Brave Search e Tavily Search;
- **segredo de cliente:** Twitch.

O OmniRoute entra aqui quando tiver credencial de acesso. As credenciais dos provedores de IA ficam em IA > Provedores e chaves (R5).

### 4.6 Downloads (8)

| Ajuste | Chave | Impacto | Sens. | Depende de / resumo em |
|---|---|---|---|---|
| Duração máxima de download (minutos) | YUI_DL_MAX_MINUTES | Imediato | Privado | |
| Tamanho máximo de download (MB) | YUI_DL_MAX_FILESIZE_MB | Imediato | Privado | |
| Tempo máximo de um download (segundos) | YUI_DL_TIMEOUT_SECONDS | Imediato | Privado | |
| Downloads ao mesmo tempo | YUI_DL_MAX_CONCURRENT | Imediato | Privado | |
| Limite de anexo do Discord (MB) | YUI_UPLOAD_LIMIT_MB | Imediato | Privado | |
| Manter o cartão da música junto do arquivo | YUI_MUSICA_MANTER_CARTAO | Imediato | Privado | |
| Atualizar o yt-dlp sozinho | YTDLP_AUTO_UPDATE | Reinício | Privado | |
| Hora da atualização do yt-dlp | YTDLP_UPDATE_HOUR | Reinício | Privado | Depende da atualização automática |

### 4.7 Planos (3)

| Ajuste | Chave | Impacto | Sens. | Depende de / resumo em |
|---|---|---|---|---|
| Planos com aprovação | YUI_PLANOS | Reinício (conf.) | Privado | Chave mestra dos planos |
| Aprovar planos automaticamente | YUI_PLANOS_AUTO | Reinício (conf.) | Privado | Depende dos planos |
| Aprovar e recusar planos pelo painel | YUI_PLANOS_PAINEL | Imediato (conf.) | Privado | Depende dos planos; a aprovação exige a chave da DM (C2) |

### 4.8 Servidores, nível "Padrões de todos os servidores" (5)

| Ajuste | Chave | Impacto | Sens. | Depende de / resumo em |
|---|---|---|---|---|
| Exigir os Termos de Uso nos servidores | REQUIRE_TOS | Reinício (conf.) | Privado | Cada servidor mostra em Moderação o estado dos termos |
| AutoMod nos servidores sem ajuste próprio | YUI_AUTOMOD_PADRAO | Imediato (conf.) | Privado | Valor herdado em Servidores > Moderação (R6) |
| Modo do AutoMod nos servidores sem ajuste próprio | YUI_AUTOMOD_MODO_PADRAO | Imediato (conf.) | Privado | Depende do AutoMod padrão. Valores traduzidos (seção 8). |
| Ban decidido pela IA (AutoMod) | YUI_AUTOMOD_AI_BAN | Imediato (conf.) | Privado | Valores traduzidos (seção 8) |
| Canal das apelações de banimento | YUI_CANAL_APELACOES | Imediato | Privado | |

### 4.9 Transmissões (4)

| Ajuste | Chave | Impacto | Sens. | Depende de / resumo em |
|---|---|---|---|---|
| Yui na live (chat de uma live do YouTube) | YUI_YOUTUBE_LIVE | Reinício (conf.) | Privado | Hoje se chama "Yui no chat de uma live do YouTube" |
| Janela para editar o aviso de transmissão (minutos) | YUI_YT_LIVE_AUTO_EDIT_MIN | Imediato | Privado | Hoje se chama "...aviso de live". Sai do grupo Mídia. |
| Conferir o YouTube a cada (minutos) | YOUTUBE_INTERVAL_MINUTES | Reinício | Privado | Sai do grupo Mídia |
| Conferir a Twitch a cada (minutos) | TWITCH_INTERVAL_MINUTES | Reinício | Privado | Sai do grupo Mídia |

### 4.10 Páginas com poucos ajustes (12)

| Página | Ajuste | Chave | Impacto | Sens. | Depende de / resumo em |
|---|---|---|---|---|---|
| GTA | Semanal do GTA: conferir e publicar sozinho | GTA_WEEKLY_ENABLED | Reinício | Privado | |
| GTA | Semanal: consulta ao Reddit | REDDIT_FETCH_MODE | Imediato | Privado | Depende do semanal. Valores traduzidos (seção 8). |
| GTA | Notícias da Rockstar: conferir e publicar sozinho | NEWSWIRE_ENABLED | Reinício | Privado | |
| Monitores | Monitores de busca ("me avisa quando...") | YUI_MONITORES | Reinício | Privado | Na própria tela (hoje a tela só aponta para o cofre) |
| Monitores | Conferir monitores a cada (milissegundos) | YUI_MONITORES_MS | Reinício | Privado | Depende dos monitores |
| Monitores | Cota de busca reservada à conversa (%) | YUI_MONITORES_RESERVA | Imediato | Privado | Não confundir com "Reserva para o /yui" do diagnóstico (outra chave, fora do cofre). Renomear na Fase 1. |
| Agenda (ajustes) | Fuso horário do dono | YUI_FUSO | Reinício | Privado | Vale para lembretes, resumo e Agenda. Fica na Agenda (decidido em A7). |
| Agenda (ajustes) | Lembretes pela conversa | YUI_REMINDERS_ENABLED | Imediato | Privado | Fica na Agenda (decidido em A7) |
| Memória | Memória por usuário | YUI_MEMORY_ENABLED | Imediato (conf.) | Privado | Resumo em Você ("memória ativada") e alerta no Início quando desligada |
| Projetos e decisões | Registrar projetos e decisões | YUI_CONTINUIDADE | Imediato (conf.) | Privado | |
| Listas | Listas pessoais pela conversa | YUI_LISTS_ENABLED | Imediato | Privado | |
| Skills | Skills no padrão aberto | YUI_SKILLS | Imediato | Privado | Sai do grupo Inteligência |

## 5. Matriz B: controles e ações fora do cofre

| Recurso | Página responsável | Origem / configuração | Escopo | Permissão (política) | Exibição secundária | Impacto | Sens. |
|---|---|---|---|---|---|---|---|
| Canais de publicação (Notícias, Reset diário, Evento semanal) | Servidores > Publicações | `PUT /v1/admin/guilds/:id/channels` | Por servidor | Dono; `admin.guild_configure` AAAAD | GTA (resumo só leitura); "GTA agendado" sai de Funções | Imediato | Privado |
| Canal de avisos da Yui (atualizações) | Servidores > Publicações | `PUT .../channels` (tipo atualizacoes, com confirmação) | Por servidor | Dono; AAAAD | | Imediato | Privado |
| Avisos de transmissão: seguir e remover canal do YouTube ou streamer da Twitch; modo do aviso de live | Servidores > Publicações | `POST/PUT/DELETE .../guilds/:id/(youtube|twitch)` | Por servidor | Dono; `admin.follow_social` AAASD | Transmissões (lista de todos os servidores, só leitura) | Imediato | Privado |
| Funções do servidor (14 interruptores e Restaurar padrão) | Servidores > Funções | `PUT .../mcp-tools/:nome`, `POST .../mcp-tools/reset` | Por servidor | Dono; AAAAD | | Imediato | Privado |
| Responder a @everyone e @here | Servidores > Conversa | `PUT .../mentions` | Por servidor | Dono; AAAAD | | Imediato | Privado |
| Persona e humor por canal | Servidores > Conversa | `PUT/DELETE .../channels/:cid/persona` | Por canal | Dono; AAAAD | | Imediato | Privado |
| Falas espontâneas por canal | Servidores > Conversa | `PUT .../channels/:cid/espontaneo` | Por canal | Dono; AAAAD | | Imediato | Privado |
| AutoMod do servidor | Servidores > Moderação | `POST .../automod` | Por servidor | Dono; AAAAD | Cartão da lista mostra "Padrão" ou "Personalizado" | Imediato | Privado |
| Termos de uso: ler, aceitar, revogar | Servidores > Moderação | `GET /v1/admin/tos`, `POST/DELETE .../tos` | Por servidor | Dono; AAAAD | Selo no cartão da lista | Imediato | Privado |
| Rádio: iniciar, tocar, escolher, pausar, pular, parar, tirar da call | Voz e rádio | `GET /v1/admin/radio`, `POST /v1/admin/radio/:guildId` | Por servidor | Dono (rota admin); `radio.play_control` AAAAA; freio de repetição no play (C6) | Início só como alerta; Saúde (estado da voz) | Sessão ativa | Privado |
| Republicar o GTA | GTA | `POST /v1/admin/gta/republicar` | Por servidor | Dono; `admin.gta_republish` AADDD | | Imediato | Privado |
| Cancelar monitor | Monitores | `DELETE /v1/admin/monitores/:id` | Por pessoa (dono) | Dono; `admin.reminders_edit` AAADD | | Imediato | Privado |
| Aprovar e recusar plano | Planos | `POST /v1/admin/planos/:id/decisao` + chave da DM (C2) | Por pessoa (dono) | Dono; `admin.plan_decide` AADDD; plano com pesquisa só pela DM (C1) | Início (alerta "plano aguardando", com Abrir) | Imediato | Privado |
| Yui na live: entrar e sair | Transmissões | `POST /v1/admin/live/(entrar|sair)` | Global | Dono; `admin.live_control` AADDD | Início (cartão só leitura, com Abrir) | Sessão ativa | Privado |
| Lembretes: criar, adiar, apagar | Agenda | `GET/POST/DELETE /v1/admin/reminders...` | Por pessoa (dono) | Dono; `admin.reminders_edit` AAADD; freio (C6) | Início (3 próximos, só leitura, com Abrir) | Imediato | Privado |
| Resumo do dia: ver e enviar agora | Agenda | `GET /v1/admin/morning`, `POST /v1/admin/morning/send` | Por pessoa (dono) | Dono; AAADD; freio (C6) | O botão sai do Início | Imediato | Privado |
| DM de teste dos alertas | Saúde > Operações | `POST /v1/admin/discord/dm` | Por pessoa (dono) | Dono; `admin.discord_dm` AADDD; limite de mensagens | | Imediato | Privado |
| Reiniciar a Yui | Saúde > Operações | `POST /v1/admin/restart` (com confirmação) | Global | Dono; `admin.restart` SSDDD; freio (C6); auditado | | Reinício | Privado |
| Chaves de IA: adicionar, remover; ligar e desligar provedor; conta do Cloudflare; provedor próprio; testar | IA > Provedores e chaves | `GET /v1/admin/ai`, `POST/PUT/DELETE /v1/admin/ai/...` (armazenamento próprio da IA, fora do cofre: A2) | Global | Dono. Hoje `admin.ai_configure` SCDDD. Alvo (A1), com a classe de cada operação ainda como proposta: adicionar, trocar e remover chave, a conta do Cloudflare e o provedor próprio (endereço e chaves) são credencial de IA (S mais a chave da DM); ligar e desligar provedor é comum (S); o testar não grava nada (comum). Freio no testar (C6). | Integrações (os selos vão para o topo da página IA) | Imediato | **Segredo** (chaves) |
| Pedir nova verificação da rota privada da IA | Sem botão por enquanto (A4). Se um dia ganhar, mora em IA > Privacidade e roteamento, nunca na Saúde. | `POST /v1/admin/ia/rota-privada/verificar` (com `confirm: true`, limite de repetição, auditada; nunca libera direto, só uma sonda válida libera) | Global | Dono; `admin.ia_rota_privada` SSDDD | Saúde mostra só o estado da rota (detalhes técnicos) | Imediato | Privado |
| Zerar descansos do Gateway | IA > Gateway | `POST /v1/admin/gateway/reset` | Global | Dono; `admin.gateway_reset` AADDD | | Imediato | Privado |
| Bloqueios da Yui: bloquear e desbloquear | Bloqueios da Yui | `GET/POST /v1/admin/bans`, `DELETE /v1/admin/bans/:tipo/:id` | Global | Dono; `admin.ban_user` AACDD (modifica) | A contagem sai do Admin > Geral | Imediato | Privado |
| Memória das pessoas: ver, apagar item, apagar tudo | Inteligência > Memória | `GET /v1/admin/memory/users[/:id]`, `DELETE ...` | Por pessoa | Dono; `memory.admin_inspect` AAADD; `memory.admin_wipe_user` SSSDD | | Imediato | Privado (conteúdo pessoal) |
| Apagar projeto ou decisão | Projetos e decisões | `DELETE /v1/admin/continuidade/:id` | Por pessoa (dono) | Dono; `memory.forget_item` AAAAA | | Imediato | Privado |
| Google: conectar e reconectar (C3) | Contas e integrações > Google | Hoje `POST /v1/admin/google/autorizar/(inicio|retorno)` + chave da DM | Global | Dono; `admin.google_reauth` SSDDD (modifica) | Agenda (selo); Início (alerta de autorização vencendo) | Imediato | **Segredo** (token e segredo do cliente) |
| Pedir a chave de confirmação pela DM | Transversal (componente, não é página) | `POST /v1/admin/confirmacao/pedir` | Por pessoa (dono) | Dono; `admin.discord_dm` AADDD; 10 pedidos a cada 15 min | Aparece em Planos e em Contas > Google | Imediato | Privado |
| Arquivos: listar, buscar, recentes, uso, lixeira, auditoria, estado | Arquivos | `GET /v1/admin/bds/*` | Global | Dono; `bds.read` AAADD | | Imediato | Privado |
| Arquivos: enviar, nova pasta, renomear | Arquivos | `PUT/POST /v1/admin/bds/(upload|mkdir|rename)` | Global | Dono; `bds.write` SSDDD | | Imediato | Privado |
| Arquivos: apagar (lixeira) e restaurar | Arquivos | `POST /v1/admin/bds/(delete|restore)` | Global | Dono; `bds.delete` SSDDD | | Imediato | Privado |
| Arquivos: apagar de vez | Arquivos > Lixeira | `POST /v1/admin/bds/purge` | Global | Dono; `bds.purge` SCDDD. Continua crítica pelo painel até existir o fluxo próprio descrito em A1. | | Imediato (irreversível) | Privado |
| Minha memória: ver, pedir para lembrar, apagar item, apagar tudo | Memória (menu) | `/v1/memory` | Por pessoa | Cada um a sua; `memory.read_own` e `write_own` AAAAA, `forget_item` AAAAA, `wipe_own` SSSSS | | Imediato | Privado (da pessoa) |
| Conversar, confirmar ação do agente | Chat | `POST /v1/agent`, `POST /v1/agent/confirm` | Por pessoa | Todos | | Imediato | Privado (da pessoa) |
| Entrar e sair | Tela de entrada; Você (Sair) | `/v1/auth/*` | Por pessoa | Todos | O "Sair" da barra lateral sai (um só, em Você) | Sessão | **Segredo** (senha e chave) |
| Aparência (tema) | Você | Só no aparelho | Por aparelho | Todos | O botão do rodapé sai | Imediato | Público |

## 6. Matriz C: indicadores (só leitura)

| Indicador | Página responsável | Origem | Quem vê | Resumo permitido em | Sai de (duplicata) |
|---|---|---|---|---|---|
| Estado geral e motivos | Saúde | `GET /v1/admin/diagnostico` | dono | Início: a frase e os alertas, com os **mesmos** motivos | |
| Discord conectado e nº de servidores | Saúde | diagnóstico e `GET /v1/admin/overview` | dono | Início, só como alerta quando cai | Início (cartão e número), Admin > Geral, Integrações > Núcleo |
| Tempo de atividade | Saúde | diagnóstico | dono | | Início (2 vezes), Admin > Geral |
| RAM da Yui e do computador | Saúde | diagnóstico e overview | dono | Início, só como alerta, com o limite do cofre (R10) | Início (número e barra), Admin > Geral |
| Disco do computador | Saúde | overview (mede a pasta de trabalho) e alerta por DM (mede a pasta dos dados): ver A5 | dono | Início, só como alerta, com a mesma medida do alerta (R10) | Início (barra). Ver A5 (Arquivos). |
| Uso da IA (respostas por hora) | Saúde | overview | dono | | Início (gráfico e número) |
| Saúde da IA e do Gateway (requisições, falhas, descansos) | Saúde | `GET /v1/admin/gateway` e diagnóstico | dono | Início (alerta "IA indisponível"); IA (resumo ao lado do Zerar descansos) | Status (cartão duplicado), Integrações |
| Limites de tokens, cotas de busca, perfis, rota privada, motor do agente | Saúde (detalhes técnicos) | diagnóstico | dono | | |
| Onde a IA roda (Local ou Nuvem) | Você | `GET /v1/health` | todos (só "Local" ou "Nuvem", sem provedor nem infraestrutura: A12) | Saúde (detalhe para o dono) | Status |
| Memória ligada e retenção | Você (a sua); Inteligência > Memória (a das pessoas) | `GET /v1/health`, `GET /v1/me`, `GET /v1/admin/memory/users` | todos (a sua) e dono | Início (alerta quando desligada) | Início (cartão), Status, Admin > Geral > Proteções, Integrações |
| Modo somente leitura e ferramentas do computador | Proteções | `GET /v1/health` e `GET /v1/admin/tools` | dono | Saúde (alerta quando desligado) | Admin > Geral > Proteções, Status (para todos), Integrações > Núcleo |
| Lista de ferramentas da IA no computador | Ferramentas do computador | `GET /v1/admin/tools` | dono | | |
| Estado das contas e integrações (Ativa, Desligada, Falta configurar) | Topo de cada página de assunto; Contas e integrações (contas) | `GET /v1/admin/integrations` | dono | | A aba Integrações deixa de existir |
| Google (autorização, vencimento) | Contas e integrações > Google | `GET /v1/admin/google` | dono | Agenda (selo); Início (alerta) | A frase errada do Início ("ainda não estão ligados") |
| Yui na live (situação, mensagens, cota) | Transmissões | `GET /v1/admin/live` | dono | Início (cartão só leitura, só durante a live) | Admin > Live (cartão igual) |
| Sessões do rádio | Voz e rádio | `GET /v1/admin/radio` | dono | Saúde (estado da voz) | Início ("Voz no Discord") |
| GTA: fontes, últimas publicações | GTA | `GET /v1/admin/gta` | dono | | Integrações > GTA Online |
| Canais do GTA por servidor | Servidores > Publicações | `GET /v1/admin/guilds/:id` | dono | GTA (contagem, só leitura) | Servidores > Funções > GTA agendado |
| Monitores | Monitores | `GET /v1/admin/monitores` | dono | | |
| Planos | Planos | `GET /v1/admin/planos` | dono | Início (alerta "plano aguardando") | |
| Filtro de avisos (modo, fila) | Alertas e resumo do dia (A8) | `GET /v1/admin/avisos` | dono | | Planos e avisos; selo com valor cru (traduzir) |
| Próximos lembretes | Agenda | `GET /v1/admin/reminders` | dono | Início (3 próximos) | |
| Bloqueios (quantos) | Bloqueios da Yui | `GET /v1/admin/bans` | dono | | Admin > Geral > Bloqueios |
| Atividade recente e auditoria | Auditoria | `GET /v1/admin/audit` | dono | Início (atividade importante, **mesmo dicionário**: R9) | |
| Logs | Logs | `GET /v1/admin/logs` | dono | | |
| Listas, skills, projetos e decisões | As páginas de mesmo nome | `GET /v1/admin/(listas|skills|continuidade)` | dono | | |
| Pessoas com memória | Inteligência > Memória | `GET /v1/admin/memory/users` | dono | | Início (número), Admin > Geral |
| Papel e ID | Você | `GET /v1/me` | todos | | Status > Você, rodapé |
| Serviço da Yui online | Você (para todos); Saúde (detalhe) | `GET /v1/health` | todos | | Status > Servidor |
| Espaço do servidor de arquivos | Arquivos > Servidor | `GET /v1/admin/bds/usage` | dono | | Ver A5 |

O Início de hoje carrega 7 rotas a cada 30 s: overview, gateway, lembretes, diagnóstico, rádio, live e Google. Com a matriz C, ele precisa só do diagnóstico, dos lembretes, da live (quando houver) e dos alertas.

## 7. As 16 duplicatas e a decisão

| # | Duplicata | Decisão |
|---|---|---|
| 1 | Saúde (servidores, Discord, tempo ligada, RAM) em 4 lugares | A casa é a Saúde. O Início mostra só os alertas. Saem do Admin > Geral e das Integrações. |
| 2 | Saúde da IA em 5 lugares | A casa é a Saúde. A IA guarda um resumo e o Zerar descansos. Sai o cartão duplicado do Status. |
| 3 | Somente leitura e ferramentas do computador em 4 lugares | A casa é Proteções. A Saúde só alerta. |
| 4 | Memória ligada e retenção em 5 lugares | Você (a sua) e Inteligência > Memória (o interruptor e a das pessoas). O Início só alerta. |
| 5 | IA dividida em 3 lugares | Tudo na página IA, inclusive a chave do AI Horde, os modelos e os parâmetros. |
| 6 | GTA em 5 lugares | Ativação e fontes no GTA. Canais em Servidores > Publicações. O "GTA agendado" sai de Funções. |
| 7 | Rádio e voz espalhados | Tudo em Voz e rádio. A herança geral e por servidor fica explícita (R6, A6). |
| 8 | Telas opcionais ligadas no cofre | O interruptor mora na própria página (Monitores, Transmissões, Planos, Listas, Skills, Projetos). |
| 9 | Live do YouTube, avisos de live e intervalos | "Yui na live" e intervalos em Transmissões. Os avisos de transmissão ficam em Servidores > Publicações. O Início só mostra o cartão durante a live. |
| 10 | Resumo do dia e lembretes no Início e em Lembretes | Tudo na Agenda. O Início mostra os 3 próximos e "Abrir Agenda". |
| 11 | Alertas do Início e da DM com limites diferentes | Um só critério, vindo do servidor e com os números do cofre (R10). |
| 12 | Dois dicionários de auditoria | Um dicionário só (R9). |
| 13 | Contagem e lista de bloqueios | Só em Bloqueios da Yui. |
| 14 | AutoMod geral e por servidor | O geral fica em Servidores > Padrões; o do servidor em Moderação, com a herança. Valores traduzidos. |
| 15 | Canais divididos entre Publicações e Conversa | Todos os canais de publicação, inclusive o de avisos da Yui, ficam em Publicações. Conversa fica com persona, falas e menções. |
| 16 | "Sair" e "Sair deste dispositivo" | Um "Sair" só, em Você. |

## 8. Glossário oficial

| Nome oficial | O que é | Substitui |
|---|---|---|
| Alertas | Problemas que a Yui avisa ao dono (DM e Início) | Avisos de erro, Alertas (grupo), Avisos de configuração |
| Filtro de avisos | Quando a Yui pode mandar mensagens proativas (hora certa, silêncio, teto por dia). Mora em Alertas e resumo do dia. | Avisos na hora certa, Avisos |
| Planos | Ações que a Yui propõe e o dono aprova ou recusa | Planos e avisos |
| Publicações | O que a Yui posta nos servidores (GTA, notícias, atualizações) | Canais de publicação |
| Avisos de transmissão | Posts da Yui quando um canal seguido entra ao vivo ou publica vídeo | Avisos de live, Avisos sociais |
| Yui na live | A Yui participando do chat de uma live do YouTube | Live do YouTube, Yui no chat de uma live |
| Transmissões | A página de YouTube e Twitch | Live do YouTube |
| Bloqueios da Yui | Usuários, servidores e canais que a Yui ignora (não é ban do Discord) | Bans, Bloqueios, Banimento |
| AutoMod | Moderação automática do Discord, por servidor | |
| Resumo do dia | A mensagem diária por DM | Relatório matinal, resumo da manhã |
| Relatório de saúde | O relatório diário de saúde | |
| Rádio | Música na call | Modo Rádio, Voz no Discord |
| Voz da Yui | A Yui falando na call | Fala na call, TTS |
| Tempo de atividade | Há quanto tempo a Yui está no ar | Tempo ligada, No ar há, Ligada há |
| Memória da Yui | O que a Yui lembra das pessoas | Memória (sozinho), Sistema de memória |
| RAM | Memória do computador | Memória RAM em uso |
| Servidor Discord | Um servidor do Discord | Servidor (sozinho) |
| Serviço da Yui | A API da Yui (o que o Status chamava de servidor) | Servidor (no Status) |
| Servidor de arquivos | O BDS | Servidor (na tela Arquivos) |
| Funções do servidor | Os interruptores por servidor | Ferramentas (por servidor), /yui-ferramentas |
| Ferramentas do computador | O que a IA pode executar no computador | Ferramentas (aba), Ferramentas do PC |
| Saúde | O diagnóstico técnico | Status, Diagnóstico |
| Google Gemini | O provedor | Gemini (sozinho) |
| Notícias da Rockstar | As notícias do GTA | Notícias, Última notícia, Rockstar Newswire |
| Semanal do GTA | O evento semanal | Evento semanal, Semanal (Reddit) |

**Termos proibidos sozinhos:** "Geral", "Avisos", "Memória", "Ferramentas" e "Servidor".

**Valores internos e como aparecem na tela:**

| Ajuste | Valor interno → na tela |
|---|---|
| Filtro de avisos | off → Desligado; observar → Só observar; ligar → Ligado |
| Semanal: consulta ao Reddit | browser → Pelo navegador; cookies → Com cookies; off → Não consultar |
| Ban decidido pela IA | review → A IA sugere e você decide; auto → A IA bane sozinha |
| Modo do AutoMod | both → Gatilhos e IA; mcp → Só IA; trigger → Só gatilhos; off → Desligado |
| Pesquisar sozinha | off → Nunca; servidor → Só nos servidores; dono → Nos servidores e na sua DM |

Os significados de `servidor` e `dono` em "Pesquisar sozinha" foram conferidos no catálogo na Fase 1: a primeira versão desta tabela estava invertida e foi corrigida acima.

Os nomes de variáveis que hoje aparecem em textos da tela, como "YUI_MEMORY_ENABLED=false", "GTA_WEEKLY_ENABLED=false" e "(YUI_CONTINUIDADE)", passam a ser o rótulo do ajuste com "Abrir".

## 9. Achados e decisões

Situação depois do parecer da Liz (27/11):

| Achado | Situação |
|---|---|
| A1, política remota | Decidido com condição: autorização separada por operação. Mudar a política precisa de aprovação própria. |
| A2, armazenamentos distintos | Aprovado |
| A3, ajustes sem controle no painel | Conferido. Corrigir os textos na Fase 1, sem criar controle. |
| A4, rota privada da IA | Decidido: sem botão agora, e nunca na Saúde |
| A5, disco | Conferido em parte. Terminar na Fase 1. |
| A6, interruptores com escopos diferentes | Aprovado |
| A7, ajustes da Agenda | Decidido: ficam na Agenda |
| A8, filtro de avisos | Decidido: vai para Alertas e resumo do dia; a página vira Planos |
| A9, credenciais externas | Decidido: Contas e integrações, menos as de IA |
| A10, A11 e A12 | Aprovados |

- **A1. Política em enforce trava o painel (decidido com condição).**
  - **O problema:** o painel chega sempre como remoto. `admin.ai_configure` (cofre e chaves de IA) e `bds.purge` são **C** para o dono remoto. Hoje o modo é observe e tudo passa, registrado. Se um dia ligarem o enforce, Todos os ajustes, a página IA e o Apagar de vez param de gravar pelo painel e pelo app.
  - **A decisão:** não trocar tudo por uma confirmação simples. Hoje `admin.ai_configure` cobre operações diferentes, e cada uma ganha a sua autorização pelo painel:

    | Operação | Alvo pelo painel (dono remoto) |
    |---|---|
    | Alterar ajuste comum | S: confirmação no painel |
    | Alterar ajuste que afrouxa a segurança ou a privacidade | S com confirmação reforçada |
    | Incluir, trocar ou remover credencial externa | S mais a chave da DM (C2) |
    | Incluir, trocar ou remover credencial de IA | S mais a chave da DM (C2) |
    | Apagar arquivos de vez (`bds.purge`) | Continua C, até existir um fluxo próprio |

  - **Somente leitura:** `YUI_READ_ONLY` continua bloqueando toda gravação, inclusive as confirmadas pela chave da DM (R12).
  - **Apagar de vez:** é diferente de mudar um ajuste, porque não tem volta. Se o Braga quiser liberá-lo pelo painel, o fluxo próprio, numa etapa à parte, precisa ter:
    - os arquivos ou pastas exatos;
    - o resumo de quantidade e tamanho;
    - a confirmação visual;
    - a chave da DM presa àquele alvo exato, de uso único e com prazo;
    - a conferência de que o alvo não mudou desde a confirmação.

    Nunca um "apagar de vez" genérico, com chave presa só à ação.
  - **Na matriz:** as classes estão na seção 4 (95 comuns, 18 que afrouxam, 5 credenciais externas, 1 de IA). A classe sai do catálogo (`confirmar` e tipo segredo), então não existe lista paralela para manter.
  - **O que falta:** a mudança na política (`permissionMatrix.js` e `routeGuard.js`) **não** está autorizada. Precisa de aprovação própria do Braga e da Liz antes de ligar o enforce ou de a Fase 3 depender dela.
- **A2. O armazenamento é único por item, não um armazenamento só.** Hoje existem vários:
  - o cofre (global);
  - a configuração de IA (chaves e provedores);
  - o banco por servidor (canais, funções, persona, AutoMod, termos, seguidos);
  - a lista de bloqueios;
  - a memória.

  A regra que vale é que **cada item tem uma só origem**. A reorganização não migra dados entre armazenamentos.
- **A3. Coisas sem ajuste no painel (conferido no código).**
  - **Retenção da memória:** vem de `MEMORY_RETENTION_DAYS`, fora do cofre. O padrão é 30 dias sem interação; `0` ou "permanente" fazem a memória não expirar. A memória pessoal do dono é sempre permanente. As telas só leem o valor.
  - **Texto errado encontrado:** a aba Integrações monta a frase direto da variável. Com a memória permanente (`0`), ela diria "retenção de 0 dias". As outras telas usam o cálculo da própria memória, que dá "permanente".
  - **Skills:** a tela diz que "a lista de permitidas" fica em Configuração e chaves, mas o cofre só tem o liga e desliga.
  - **Decisão:** a Fase 1 corrige os textos e não cria controle novo; nada pode parecer editável se não for. Editar a retenção pelo painel seria mudança de escopo, com pedido do Braga.
- **A4. Rota privada da IA (decidido: sem botão agora).**
  - **O que é:** `POST /v1/admin/ia/rota-privada/verificar` pede uma nova verificação da rota privada com IA local. Manda uma sonda sem conteúdo, só para o dono, com `confirm: true`, limite de repetição e auditoria. Nunca libera direto: só uma sonda válida libera, e aí a conversa privada volta a usar a IA local. Política `admin.ia_rota_privada` SSDDD.
  - **Decisão:** não vai para a Saúde, que só mostra o estado. A rota fica registrada na matriz B, e o botão não é criado agora. Se o Braga quiser um dia, ele mora em IA > Privacidade e roteamento.
- **A5. Disco (conferido em parte no código).** Hoje existem três medidas:
  - o Início e o relatório de saúde medem a pasta de trabalho da Yui;
  - o alerta por DM mede a pasta dos dados (`DATABASE_DIR`, ou a pasta de trabalho quando ela não existe);
  - Arquivos mostra o que o próprio servidor de arquivos (o BDS, outro serviço) informa sobre as pastas dele.

  Ou seja, o Início e a DM podem medir discos diferentes, além de usar limites diferentes (duplicata 11). Na Fase 1, o Início passa a usar a mesma medida e os mesmos limites do alerta (R10). Falta conferir, pelo volume real de cada medida (a letra da unidade) e sem abrir o `.env`, se o BDS está no mesmo disco:
  - se estiver, a Saúde é a casa e Arquivos mostra só um resumo;
  - se não estiver, os nomes deixam claro: "Disco da Yui" e "Espaço do servidor de arquivos".
- **A6. Interruptores parecidos com escopos diferentes.**
  - "Yui fala na call" (geral, chave mestra) e "Falar na call" (por servidor): a tela do servidor mostra "Desligado no geral" quando a geral estiver desligada.
  - "Gerar imagens" (por servidor) e "Gerar imagem pelo Chat do app" (geral, só o app): renomear para "Gerar imagens no servidor" e "Gerar imagens no Chat do app".
- **A7. Ajustes da Agenda (decidido: ficam na Agenda).** A Agenda, que é do menu e só do dono, tem a seção "Ajustes da agenda" com o fuso do dono e os lembretes pela conversa. É uma exceção válida à ideia de que os ajustes ficam na Administração: a Agenda é uma área do dono, e esses ajustes são dela. Colocá-los em Alertas e resumo do dia criaria uma ligação artificial.
- **A8. Filtro de avisos (decidido).** O filtro, o horário silencioso e o teto por dia vão para Alertas e resumo do dia, porque controlam as mensagens proativas ao dono. A página que sobra se chama **Planos** e cuida só da ativação, da aprovação automática, de aprovar e recusar e do histórico e estado dos planos. Os três nomes continuam separados:
  - **Alertas:** problemas que a Yui comunica ao dono;
  - **Filtro de avisos:** as regras das mensagens proativas;
  - **Avisos de transmissão:** as publicações nos servidores.

  O termo "Avisos" sozinho não volta.
- **A9. Credenciais externas (decidido, R5).** Contas e integrações é a casa das credenciais externas: Google, YouTube, Twitch, Azure Speech, Brave Search, Tavily Search e o OmniRoute, quando houver credencial de acesso. Transmissões mostra só o estado das conexões e dos recursos usados. A exceção são os provedores de IA, que ficam em IA > Provedores e chaves por causa do teste, da ativação e do rodízio próprios. A tela diferencia visualmente contas OAuth, chaves de API e segredos de cliente (seção 4.5).
- **A10. Padrões de moderação (aprovado).** Os 5 ajustes gerais são administrados no nível 1 de Servidores ("Padrões de todos os servidores"). Cada servidor mostra se herdou ou personalizou a regra (R6).
- **A11. Imagem.** O limite por pessoa por hora vale para o Discord e para o app (C4) e mora em IA > Imagens e visão.
- **A12. Para membros.** O "Servidor Online/Offline" e o cartão de IA do Status, que hoje todos veem, viram "Serviço da Yui online" e "Onde a IA roda" em Você. Membros não veem diagnóstico. "Onde a IA roda" mostra só "Local" ou "Nuvem", sem nome de provedor nem detalhe de infraestrutura (aprovado).

## 10. O que vem depois

A **Fase 1, correções de consistência**, tem aprovação técnica da Liz, e o Braga confirmou esta versão. Ela **não** muda a navegação, as permissões, a organização do cofre nem a lógica dos recursos. O escopo:
- os 4 textos que apontam para o lugar errado e a frase do Google no Início;
- o texto da retenção nas Integrações (A3);
- um "Sair" só;
- um dicionário só para a auditoria e a atividade recente (R9);
- os indicadores de RAM e disco do Início vindos do servidor, com a medida e os limites do alerta (R10, A5);
- os valores internos traduzidos (seção 8);
- os nomes do glossário onde só muda o texto;
- conferir o disco do BDS (A5) e os significados de "Pesquisar sozinha".

**Cuidados pedidos pela Liz:**
- **Auditoria:** muda só o dicionário de apresentação. Os eventos antigos e os identificadores não mudam, e os registros antigos continuam legíveis.
- **RAM e disco:** o servidor fornece os indicadores e os limites configurados. O app não mantém uma segunda regra de alerta em porcentagem fixa.
- **Google:** a frase do Início reflete o estado real da integração. Não diz que está desligado se a Agenda já consegue consultar os dados.
- **Sair:** encerra a sessão no servidor, não só volta para a tela de entrada.
- **Valores internos:** a tradução é só visual. O que fica gravado e o que o servidor usa não muda.
- **Sem improviso:** se algum texto ou indicador não puder ser corrigido sem mudar a lógica, fica registrado e não é contornado.

**Provas para a Liz antes de publicar a Fase 1** (sem código, salvo OK do Braga):
1. Capturas do Início antes e depois.
2. Capturas da auditoria e da atividade recente com os mesmos nomes.
3. Demonstração do único "Sair".
4. RAM e disco com os valores do servidor.
5. Teste com limites diferentes no cofre, mostrando que o alerta acompanha.
6. Os textos corrigidos sobre Google, Skills e os demais atalhos.
7. A tabela dos valores internos traduzidos.
8. Os testes de dono e de membro.
9. Os testes no PC e no Android.
10. O resultado das suítes de regressão.
11. A lista de rotas e componentes alterados.
12. A confirmação de que navegação, permissões e armazenamento não mudaram.

As fases 2 a 6 seguem a ordem combinada com a Liz:

| Fase | O que entrega |
|---|---|
| 2 | Início, Saúde e Você |
| 3 | Todos os ajustes e as páginas de configuração (a mudança de política de A1 precisa de aprovação própria antes) |
| 4 | Administração por assunto e Conexões |
| 5 | Servidores em 2 níveis |
| 6 | Acabamento |
