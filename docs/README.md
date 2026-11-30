# 📚 Documentação da Yui

A Yui começou como um bot de Discord sobre o **GTA Online** e hoje é uma **plataforma**: o bot continua sendo a interface pública, e por baixo existe um **Core** que também a torna uma assistente pessoal, com API, aplicativo próprio e um servidor de IA.

> Esta é a página inicial da documentação. Se você só quer rodar a Yui, comece por [Primeiros passos](content_pt/GET_STARTED.md). Para o dia a dia, veja [Operação](content_pt/OPERACAO.md).

---

## 🗺️ Mapa do sistema

```
                    ┌────────────────────────────────────────────────────────┐
                    │    NOTEBOOK SERVIDOR (Windows 10, Wi-Fi, C:\Yui)       │
                    │    YuiBot e YuiWebApp sobem no boot (conta SYSTEM)     │
                    │                                                        │
  Discord  ◄──────► │  BOT DO DISCORD ──┐                                    │
  (servidores,      │  (comandos, GTA,  │                                    │
   DMs)             │   música, voz)    ▼                                    │
                    │               YUI CORE ◄──── YUI API (:3939)           │ ◄── App web (:8081)
                    │   permissões · memória · persona · Agent               │ ◄── App Android (via Tailscale)
                    │               │                                        │
                    │               ▼                                        │
                    │   LM Studio (se houver) → YUI GATEWAY (:20130) → provedores de IA
                    │   Groq · Gemini · HF · OpenRouter · Cloudflare · Together · Pollinations
                    │   + provedores próprios, como o OmniRoute (:20128, no mesmo notebook)
                    └────────────────────────────────────────────────────────┘
                                       ▲  YuiAtualizar (1x por dia): baixa o main,
                                       │  copia para C:\Yui e reinicia a YuiBot
  PC de desenvolvimento ── push ──► GitHub (MauroBragaFilho/Yui, branch main)
  (D:\Projetos\Yui, com Git; tarefas da Yui desativadas)
```

| Peça | O que é | Onde |
|------|---------|------|
| **Bot do Discord** | Comandos, notícias e resets do GTA Online, música, voz, moderação | `src/discord`, `src/handlers`, `src/engines` |
| **Yui Core** | Permissões, memória, personalidade, Agent e ferramentas | `src/core` |
| **Yui API** | Interface HTTP do Core (login, chat, memória, painel) | `src/core/api` |
| **Yui Gateway** | Servidor de IA próprio, compatível com OpenAI, com failover | `src/gateway` |
| **App da Yui** | Cliente Android e web (chat, **código**, memória, painel do dono) | `apps/yui-app` |
| **Código** | A Yui lendo e editando os seus projetos, com aprovação (sem tela no painel desde 11/11/2026; o que era do Jarvis). Age na máquina onde a Yui roda (hoje, o notebook) | `src/core/dev` |
| **Atualizador** | Traz o `main` do GitHub para o notebook uma vez por dia, com volta automática se a Yui não subir | `scripts/atualizar-yui.ps1` (no notebook, `C:\Tools\atualizar-yui.ps1`) |
| **Scripts do notebook** | Instalação sem internet, SSH e limpeza do Windows | `scripts/instalar-tudo-offline.ps1`, `scripts/instalar-ssh.ps1`, `scripts/otimizar-windows.ps1` |
| **Yui Desktop** | A janela do app no computador (Electron), com seletor de pasta e "Iniciar a Yui" | `D:\Projetos\Projeto Jarvis\Yui Desktop` (fora deste repositório) |

---

## 🧭 Por onde começar

| Quero... | Leia |
|----------|------|
| Instalar e rodar a Yui pela primeira vez | [Primeiros passos](content_pt/GET_STARTED.md) |
| Montar um notebook servidor sem internet (como a produção) | [Primeiros passos: instalação no notebook](content_pt/GET_STARTED.md#-instalação-no-notebook-servidor-sem-internet) |
| Operar no dia a dia (reiniciar, logs, backups, problemas) | [Operação](content_pt/OPERACAO.md) |
| Publicar uma mudança na produção | [Operação: atualizar o código](content_pt/OPERACAO.md#-7-atualizar-o-código) |
| Saber o que cada variável do `.env` faz | [Variáveis de ambiente](content_pt/ENVIRONMENT.md) · [Configuração e governança](content_pt/CONFIGURATION.md) |
| Ver todos os comandos | [Comandos](content_pt/COMMANDS.md) |
| Conhecer os recursos (IA, visão de imagens, mídia, voz) | [Funcionalidades](content_pt/FEATURES.md) · [Rádio](content_pt/RADIO.md) |
| Entender as notícias, resets e eventos semanais do GTA (inclusive por conversa) | [GTA Online](content_pt/GTA_ONLINE.md) |
| Moderação, AutoMod e termos de uso | [Moderação](content_pt/MODERATION.md) |
| Entender o Core, a memória, as permissões e o Agent | [Assistente pessoal](content_pt/ASSISTENTE_PESSOAL.md) |
| Usar a API (login, rotas, painel de administração) | [Yui API](content_pt/YUI_API.md) |
| Configurar a IA e os provedores | [Yui Gateway](content_pt/GATEWAY.md) · [Provedores gratuitos](historico/PROVEDORES_IA_GRATUITOS.md) |
| Deixar a Yui ler e editar meus projetos (aba Código) | [Código](content_pt/CODIGO.md) |
| Comandos do PC, skills e provedores de busca na web | [Comandos e skills](content_pt/COMANDOS_E_SKILLS.md) |
| Ligar a leitura da Agenda e das Tarefas do Google (somente leitura, desligada por padrão) | [Google](content_pt/GOOGLE.md) |
| Ver quais funções já funcionam por conversa (e quais ainda só por comando) | [Conversa e comandos](content_pt/CONVERSA_E_COMANDOS.md) |
| Pedir "me avisa quando..." (monitores de busca) e ligar os alertas por evento (disco, memória, internet) | [Monitores](content_pt/MONITORES.md) |
| Instalar ou gerar o app | [App da Yui](../apps/yui-app/README.md) |
| Criar ferramentas (MCP) e mexer na "alma" | [Desenvolvimento avançado](content_pt/ADVANCED.md) |
| Rodar os testes | [Testes](../README_TESTES.md) |

---

## 🟢 Estado atual (resumo)

- **Produção:** desde 03/11/2026 a Yui roda num **notebook servidor dedicado** (ASUS X450LD, i7-4500U, 4 GB de RAM, HD, Windows 10 em português), ligado no Wi-Fi (IP por DHCP) e na tailnet, com acesso por SSH com chave. O código fica em `C:\Yui`, sem Git. Três tarefas do Agendador, como conta SYSTEM: `YuiBot` e `YuiWebApp` sobem **na inicialização do sistema**, sem login, e se religam 15 s depois de qualquer queda; `YuiAtualizar` aplica uma vez por dia o que estiver no `main` do GitHub. Detalhes em [Operação](content_pt/OPERACAO.md#-1-como-a-yui-roda).
- **Ativos no notebook** (conferidos por SSH em 10/11/2026): bot do Discord, memória por usuário, Yui API (`127.0.0.1:3939`, `/v1/health` respondendo), app web (`127.0.0.1:8081`) e Yui Gateway (`127.0.0.1:20130`). No mesmo notebook rodam também, como projetos separados, o OmniRoute (`:20128`) e o BDS Server (`:80`, o servidor de arquivos que a Biblioteca por conversa consulta quando `YUI_BDS_URL` está definido). O `YuiSupervisor` (R08) existe no repositório, mas **não** está instalado.
- **Atualizar a produção** = commit + push no `main`; o notebook aplica na próxima execução da `YuiAtualizar` (ou na hora, por SSH). Veja [Operação](content_pt/OPERACAO.md#-7-atualizar-o-código).
- **Uma Yui por token:** no PC de desenvolvimento as tarefas `YuiBot` e `YuiWebApp` estão **desativadas**, e a VPS da AWS não é a produção e não deve rodar o bot (o estado dela não foi conferido desde a mudança). Duas Yuis com o mesmo token respondem em dobro.
- **Segurança padrão:** a Yui é **somente leitura** no computador (não apaga, grava, move nem executa programas), tudo escuta só em `127.0.0.1` (acesso remoto só pela tailnet), o painel de administração é exclusivo do dono e, no privado do Discord, as mensagens comuns só são respondidas para o dono.
- **Pendências conhecidas:** streaming das respostas, transporte MCP (Whisper), app em aparelho físico e aprovações nativas na Yui Desktop. Lista completa em [Assistente pessoal](content_pt/ASSISTENTE_PESSOAL.md#-pendências).

---


## 🗂️ Índice de todos os documentos (organizado em 28/11/2026)

Superados não são apagados: ficam em `historico/`.

### `content_pt/`

- [ADVANCED.md](content_pt/ADVANCED.md) — 🛠️ Desenvolvimento Externo e Sistema de Ferramentas (MCP)
- [ASSISTENTE_PESSOAL.md](content_pt/ASSISTENTE_PESSOAL.md) — 🧠 Yui como assistente pessoal: o Core
- [COMANDOS_E_SKILLS.md](content_pt/COMANDOS_E_SKILLS.md) — 🧩 Comandos, skills e busca na web
- [COMMANDS.md](content_pt/COMMANDS.md) — 🎮 Guia Avançado de Comandos / Advanced Commands Guide
- [CONFIGURATION.md](content_pt/CONFIGURATION.md) — ⚙️ Configuração, Governança e Rodízio de Chaves
- [CONVERSA_E_COMANDOS.md](content_pt/CONVERSA_E_COMANDOS.md) — 💬 Conversa e comandos: toda função também pelo chat
- [ENVIRONMENT.md](content_pt/ENVIRONMENT.md) — 🔑 Variáveis de ambiente (`.env`)
- [FEATURES.md](content_pt/FEATURES.md) — ✨ Funcionalidades, IA e Processamento de Mídia
- [GATEWAY.md](content_pt/GATEWAY.md) — 🧭 Yui Gateway — servidor de IA próprio
- [GET_STARTED.md](content_pt/GET_STARTED.md) — 🚀 Primeiros passos
- [GOOGLE.md](content_pt/GOOGLE.md) — 📅 Google: Agenda e Tarefas (somente leitura)
- [GTA_ONLINE.md](content_pt/GTA_ONLINE.md) — 🎮 GTA Online: notícias, resets e evento semanal
- [MODERATION.md](content_pt/MODERATION.md) — 🛡️ Sistema de Segurança, AutoMod e TOS
- [MONITORES.md](content_pt/MONITORES.md) — Monitores de busca e alertas por evento
- [OPERACAO.md](content_pt/OPERACAO.md) — 🛠️ Operação no dia a dia
- [PERFIS_IA.md](content_pt/PERFIS_IA.md) — Perfis de IA e a rota privada
- [RADIO.md](content_pt/RADIO.md) — 📻 Sistema de Modo Rádio e Streaming de Áudio
- [SKILLS.md](content_pt/SKILLS.md) — 🧩 Skills no padrão aberto
- [TTS.md](content_pt/TTS.md) — 🔊 Yui falando na call (TTS): guia de configuração
- [YUI_API.md](content_pt/YUI_API.md) — 🌐 Yui API

### `guias/`

- [CONTEXTO_YUI.md](guias/CONTEXTO_YUI.md) — Contexto da Yui (para iniciar ou retomar uma conversa)
- [GUIA_BACKUP_NEON_E_RESERVA.md](guias/GUIA_BACKUP_NEON_E_RESERVA.md) — Backup no Neon e reserva fria (tarefa diária, restauração)
- [GUIA_COMPORTAMENTO_YUI.md](guias/GUIA_COMPORTAMENTO_YUI.md) — Guia de comportamento da Yui (rascunho para o Braga validar)
- [GUIA_CONTAS_E_CHAVES_PENDENTES.md](guias/GUIA_CONTAS_E_CHAVES_PENDENTES.md) — Guia: o que só você pode fazer (contas, chaves e ligar as funções novas)
- [GUIA_YOUTUBE_LIVE.md](guias/GUIA_YOUTUBE_LIVE.md) — Yui no chat de uma live do YouTube
- [PROCEDIMENTO_MIGRACAO_BANCO_NATIVO.md](guias/PROCEDIMENTO_MIGRACAO_BANCO_NATIVO.md) — Procedimento: migrar um banco da Yui para o motor nativo (produção)

### `arquitetura/`

- [CANAIS_NOVOS.md](arquitetura/CANAIS_NOVOS.md) — Canais novos para a mesma Yui: o contrato, o YouTube Live e o programa no PC
- [ESPECIFICACAO_MOTOR_POLITICAS_FASE1.md](arquitetura/ESPECIFICACAO_MOTOR_POLITICAS_FASE1.md) — Especificação Técnica Aprofundada: Motor Unificado de Políticas e Permissões (Fase 1 - R01/R02/R03/R12)
- [ETAPA3_DONOS_E_CONTRATO.md](arquitetura/ETAPA3_DONOS_E_CONTRATO.md) — Etapa 3: dono de cada banco, trava de dono e canal cérebro ↔ bot
- [PAINEL_FASE0_MATRIZ.md](arquitetura/PAINEL_FASE0_MATRIZ.md) — Painel da Yui: Fase 0 (matriz de propriedade e contrato de navegação)
- [PROPOSTA_CEREBRO_UNICO_YUI.md](arquitetura/PROPOSTA_CEREBRO_UNICO_YUI.md) — Proposta: cérebro único da Yui (Discord, app, PC e YouTube Live)
- [Yui_Diagnostico_Tecnico_Atual.md](arquitetura/Yui_Diagnostico_Tecnico_Atual.md) — Yui: diagnóstico técnico atual (Fase 0)

### `inteligencia/`

- [01_Yui_Especificacao_Funcional.md](inteligencia/01_Yui_Especificacao_Funcional.md) — 01. Yui: especificação funcional da Inteligência
- [02_Yui_Arquitetura_Tecnica.md](inteligencia/02_Yui_Arquitetura_Tecnica.md) — 02. Yui: arquitetura técnica
- [03_Yui_Matriz_Permissoes_Riscos.md](inteligencia/03_Yui_Matriz_Permissoes_Riscos.md) — 03. Yui: matriz de permissões e riscos
- [04_Yui_Especificacao_Memoria.md](inteligencia/04_Yui_Especificacao_Memoria.md) — 04. Yui: especificação da memória
- [05_Yui_Plano_Testes_Aceitacao.md](inteligencia/05_Yui_Plano_Testes_Aceitacao.md) — 05. Yui: plano de testes e aceitação
- [06_Yui_Roadmap_Implementacao.md](inteligencia/06_Yui_Roadmap_Implementacao.md) — 06. Yui: roadmap de implementação
- [07_Yui_Decisoes_Arquiteturais.md](inteligencia/07_Yui_Decisoes_Arquiteturais.md) — 07. Yui: decisões arquiteturais (ADR)

### `fases/`

- [LIVE_AMIGOS_ETAPA2_RELATORIO.md](fases/LIVE_AMIGOS_ETAPA2_RELATORIO.md) — Live dos amigos, etapa 2: perfil e consentimento (relatório)
- [DESENHO_FASE1_YUI_PERSONAL_AI.md](fases/DESENHO_FASE1_YUI_PERSONAL_AI.md) — Desenho da Fase 1: uma Yui, texto e voz com a mesma política (rascunho para a Liz, 25/11/2026)
- [DESENHO_FASE3_YUI_PERSONAL_AI.md](fases/DESENHO_FASE3_YUI_PERSONAL_AI.md) — Desenho da Fase 3: avisos na hora certa e planos com aprovação (rascunho, 26/11/2026)
- [DESENHO_FASE4_YUI_PERSONAL_AI.md](fases/DESENHO_FASE4_YUI_PERSONAL_AI.md) — Desenho da Fase 4: skills que executam e escrita no Google (rascunho, 26/11/2026)
- [DESENHO_PAINEL_APROVACAO_E_GOOGLE.md](fases/DESENHO_PAINEL_APROVACAO_E_GOOGLE.md) — Desenho: aprovar planos e reautorizar o Google pelo painel
- [HUB_PLANO_PROXIMAS_METAS.md](fases/HUB_PLANO_PROXIMAS_METAS.md) — Histórico de alterações
- [PLANO_LACUNAS_PAINEL.md](fases/PLANO_LACUNAS_PAINEL.md) — Plano: fechar as lacunas do painel web, por ordem de importância
- [PLANO_LACUNAS_PAINEL_CORRECOES.md](fases/PLANO_LACUNAS_PAINEL_CORRECOES.md) — Complemento ao plano das lacunas do painel: as correções pedidas pela Liz
- [PLANO_TECNICO_LIVE_AMIGOS_ETAPA1.md](fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA1.md) — Plano técnico: Yui na live de amigos, etapa 1 (vínculos)
- [PLANO_YUI_PERSONAL_AI.md](fases/PLANO_YUI_PERSONAL_AI.md) — Plano completo: da Yui de hoje à Yui Personal AI
- [PROPOSTA_YUI_LIVE_AMIGOS.md](fases/PROPOSTA_YUI_LIVE_AMIGOS.md) — Proposta: a Yui na live de amigos youtubers

### `relatorios/`

- [ANALISE_COMPARATIVA_CEREBRO_YUI.md](relatorios/ANALISE_COMPARATIVA_CEREBRO_YUI.md) — Análise comparativa: cérebro da Yui × Mastra, OpenClaw e Letta
- [AUDITORIA_FASE0_YUI_PERSONAL_AI.md](relatorios/AUDITORIA_FASE0_YUI_PERSONAL_AI.md) — Auditoria da Fase 0: Yui Personal AI (25/11/2026)
- [AUDITORIA_FASE1.md](relatorios/AUDITORIA_FASE1.md) — Auditoria e fechamento da Fase 1: relatório técnico
- [DIAGNOSTICO_REDDIT_403.md](relatorios/DIAGNOSTICO_REDDIT_403.md) — Diagnóstico Técnico: Falha HTTP 403 do Reddit no Weekly
- [DIAGNOSTICO_TAREFAS_AGENDADAS.md](relatorios/DIAGNOSTICO_TAREFAS_AGENDADAS.md) — Diagnóstico e Plano de Recuperação: Tarefas Agendadas da Yui
- [EVIDENCIA_ENFORCE.md](relatorios/EVIDENCIA_ENFORCE.md) — Evidência da validação do enforce (ambiente isolado)
- [LEVANTAMENTO_LACUNAS_PAINEL.md](relatorios/LEVANTAMENTO_LACUNAS_PAINEL.md) — Levantamento: lacunas do painel web (26/11/2026)
- [LEVANTAMENTO_YUI_NO_NEON.md](relatorios/LEVANTAMENTO_YUI_NO_NEON.md) — Yui no Neon por um fim de semana: levantamento (26/11/2026)
- [LIVE_AMIGOS_ETAPA1_RELATORIO.md](relatorios/LIVE_AMIGOS_ETAPA1_RELATORIO.md) — Live dos amigos, etapa 1 (vínculos): relatório da implementação
- [LIVE_AMIGOS_ETAPA3_RELATORIO.md](relatorios/LIVE_AMIGOS_ETAPA3_RELATORIO.md) — Live dos amigos, etapa 3 (passos E3.0 a E3.3: medição, orçamento, descoberta e IA só pela Groq): relatório
- [MEDICAO_GPU_NOTEBOOK.md](relatorios/MEDICAO_GPU_NOTEBOOK.md) — Medição das placas de vídeo do notebook (ASUS X450LD)
- [PAINEL_FASE1_RELATORIO.md](relatorios/PAINEL_FASE1_RELATORIO.md) — Painel da Yui: Fase 1 (correções de consistência)
- [RELATORIO_ETAPA10_PILOTO_APP.md](relatorios/RELATORIO_ETAPA10_PILOTO_APP.md) — Relatório da etapa 10: o piloto do app com os dois processos (18/11/2026)
- [RELATORIO_ETAPA11_CLIMA_E_INTENCAO.md](relatorios/RELATORIO_ETAPA11_CLIMA_E_INTENCAO.md) — Relatório da etapa 11: o clima como ferramenta própria e a pesquisa por intenção no chat (19/11/2026)
- [RELATORIO_ETAPA12_VOZ_OMNIROUTE.md](relatorios/RELATORIO_ETAPA12_VOZ_OMNIROUTE.md) — Relatório da etapa 12: a voz da Yui pelo OmniRoute (a Leda do Gemini TTS)
- [RELATORIO_ETAPA13_PERFIL_PRIVADO_PREPARADO.md](relatorios/RELATORIO_ETAPA13_PERFIL_PRIVADO_PREPARADO.md) — Relatório da etapa 13: o perfil privado de IA preparado para ser ligado depois (19/11/2026)
- [RELATORIO_ETAPA14_SKILLS.md](relatorios/RELATORIO_ETAPA14_SKILLS.md) — Relatório da etapa 14, item 4a: carregador de skills no padrão aberto (agentskills.io)
- [RELATORIO_ETAPA15_GOOGLE.md](relatorios/RELATORIO_ETAPA15_GOOGLE.md) — Relatório da etapa 15 (item 4b): Google em SOMENTE LEITURA (Agenda e Tarefas; Gmail no código, travado), desligado
- [RELATORIO_ETAPA16_PROATIVIDADE.md](relatorios/RELATORIO_ETAPA16_PROATIVIDADE.md) — Relatório da etapa 16: a proatividade (monitores "me avisa quando..." e alertas por evento), tudo desligado (19/11/2026)
- [RELATORIO_ETAPA17_PREPARO_6_7.md](relatorios/RELATORIO_ETAPA17_PREPARO_6_7.md) — Relatório da etapa 17: preparo dos itens 6 e 7 (novos canais, agente de código, IA local e máquina nova)
- [RELATORIO_ETAPA18_APP_DOIS_ENDERECOS.md](relatorios/RELATORIO_ETAPA18_APP_DOIS_ENDERECOS.md) — Etapa 18: o app com DOIS endereços de servidor (rede local e Tailscale)
- [RELATORIO_ETAPA19_IDENTIDADE_DO_SERVIDOR.md](relatorios/RELATORIO_ETAPA19_IDENTIDADE_DO_SERVIDOR.md) — Etapa 19: prova de identidade do servidor (assinatura Ed25519) antes de o app enviar qualquer credencial
- [RELATORIO_ETAPA1_CEREBRO.md](relatorios/RELATORIO_ETAPA1_CEREBRO.md) — Relatório da etapa 1: cérebro único da Yui
- [RELATORIO_ETAPA2_BANCO.md](relatorios/RELATORIO_ETAPA2_BANCO.md) — Relatório da etapa 2 (primeira rodada): banco `node:sqlite` com WAL
- [RELATORIO_ETAPA3_SEPARACAO.md](relatorios/RELATORIO_ETAPA3_SEPARACAO.md) — Relatório da etapa 3: cérebro e bot em dois processos (18/11/2026)
- [RELATORIO_ETAPA4_OPERACAO.md](relatorios/RELATORIO_ETAPA4_OPERACAO.md) — Relatório da etapa 4: operação dos dois processos (18/11/2026)
- [RELATORIO_ETAPA5_CHAT_TURN.md](relatorios/RELATORIO_ETAPA5_CHAT_TURN.md) — Relatório da etapa 5: a conversa do Discord pelo cérebro (`chat.turn`) e o contexto por horas no cérebro (18/11/2026)
- [RELATORIO_ETAPA6_PESQUISA.md](relatorios/RELATORIO_ETAPA6_PESQUISA.md) — Relatório da etapa 6: a pesquisa inteira no cérebro e os ajustes da Liz na etapa 5 (18/11/2026)
- [RELATORIO_ETAPA7_COMENTARIOS.md](relatorios/RELATORIO_ETAPA7_COMENTARIOS.md) — Relatório da etapa 7: os comentários fora da fila no cérebro (18/11/2026)
- [RELATORIO_ETAPA8_PRE_PILOTO.md](relatorios/RELATORIO_ETAPA8_PRE_PILOTO.md) — Relatório da etapa 8: fechar os pontos da Liz antes do piloto no app (18/11/2026)
- [RELATORIO_ETAPA9_PERFIS_IA.md](relatorios/RELATORIO_ETAPA9_PERFIS_IA.md) — Relatório da etapa 9: a camada de perfis de IA no Motor 0 (18/11/2026)
- [RELATORIO_PLANO_LACUNAS_PAINEL.md](relatorios/RELATORIO_PLANO_LACUNAS_PAINEL.md) — Relatório para a Liz: plano das lacunas do painel (entregas A a F)
- [RELATORIO_VALIDACAO_CONVERSA.md](relatorios/RELATORIO_VALIDACAO_CONVERSA.md) — Relatório de Validação Integrada das Funcionalidades de Conversa

### `auditoria-fase0/`

- [01-voz.md](auditoria-fase0/01-voz.md) — Fase 0, área 1: voz (relatório do agente de leitura, 25/11/2026)
- [02-texto-cerebro.md](auditoria-fase0/02-texto-cerebro.md) — Fase 0, área 2: conversa por texto e cérebro (relatório do agente de leitura, 25/11/2026)
- [03-memoria-lembretes-google.md](auditoria-fase0/03-memoria-lembretes-google.md) — Fase 0, área 3: memória, contexto, lembretes, tarefas e Google (relatório do agente de leitura, 25/11/2026)
- [04-skills-ferramentas-autonomia.md](auditoria-fase0/04-skills-ferramentas-autonomia.md) — Fase 0, área 4: skills, ferramentas, autonomia e segurança (relatório do agente de leitura, 25/11/2026)
- [05-proatividade-painel-provedores.md](auditoria-fase0/05-proatividade-painel-provedores.md) — Fase 0, área 5: proatividade, painel/app, provedores de IA e operação (relatório do agente de leitura, 25/11/2026)

### `historico/`

- [ARQUITETURA_ATUAL.md](historico/ARQUITETURA_ATUAL.md) — ARQUITETURA_ATUAL — Yui (estado em 2026-11-05)
- [ARQUITETURA_PROPOSTA.md](historico/ARQUITETURA_PROPOSTA.md) — ARQUITETURA_PROPOSTA — Yui como Assistente Pessoal
- [AUDITORIA_TECNICA.md](historico/AUDITORIA_TECNICA.md) — AUDITORIA_TECNICA — Yui rumo a Assistente Pessoal
- [GAPS_E_DEBITOS_TECNICOS.md](historico/GAPS_E_DEBITOS_TECNICOS.md) — GAPS_E_DEBITOS_TECNICOS — Yui
- [HUB_ATUALIZACAO_YUI.md](historico/HUB_ATUALIZACAO_YUI.md) — HUB_ATUALIZACAO_YUI
- [INTEGRACAO_MOTORES_GTA.md](historico/INTEGRACAO_MOTORES_GTA.md) — 🎯 Integração dos Motores GTA Online - Yui Bot
- [MATRIZ_DE_PERMISSOES.md](historico/MATRIZ_DE_PERMISSOES.md) — MATRIZ_DE_PERMISSOES — Autonomia configurável da Yui (proposta)
- [PLANO_ASSISTENTE_PESSOAL.md](historico/PLANO_ASSISTENTE_PESSOAL.md) — Plano: Yui como assistente pessoal (16/11/2026)
- [PLANO_ATIVACAO_DOIS_PROCESSOS.md](historico/PLANO_ATIVACAO_DOIS_PROCESSOS.md) — Plano de ativação dos dois processos na produção (cérebro + bot)
- [PLANO_ATIVACAO_ENFORCE.md](historico/PLANO_ATIVACAO_ENFORCE.md) — Plano de ativação e rollback do `enforce` (Fase 1)
- [PLANO_IMPLEMENTACAO_PROXIMAS_METAS.md](historico/PLANO_IMPLEMENTACAO_PROXIMAS_METAS.md) — Plano de implementação das próximas metas (semana de 23/11/2026)
- [PLANO_TECNICO_SONNET.md](historico/PLANO_TECNICO_SONNET.md) — Plano técnico para o Sonnet executar (implementações do dia)
- [PLANO_UM_DIA.md](historico/PLANO_UM_DIA.md) — Plano de um dia: tudo o que a Liz pediu, por ordem de importância
- [PREPARO_ITEM_7.md](historico/PREPARO_ITEM_7.md) — Preparo do item 7: o agente de código (Yui Dev), a IA local e a máquina nova
- [PROPOSTA_FASES_YUI_UNIFICADA.md](historico/PROPOSTA_FASES_YUI_UNIFICADA.md) — Proposta de fases: Yui única (sem Jarvis), com máquina mais forte
- [PROPOSTA_GITIGNORE_R07.md](historico/PROPOSTA_GITIGNORE_R07.md) — Proposta de .gitignore (Higienização R07)
- [PROPOSTA_ORGANIZACAO_DOCS.md](historico/PROPOSTA_ORGANIZACAO_DOCS.md) — Proposta: organizar a documentação da Yui (28/11/2026)
- [PROVEDORES_IA_GRATUITOS.md](historico/PROVEDORES_IA_GRATUITOS.md) — Provedores de IA Gratuitos Compatíveis com a API OpenAI
- [RESUMO_INTEGRACAO.md](historico/RESUMO_INTEGRACAO.md) — ✅ RESUMO DA INTEGRAÇÃO - YUI BOT GTA ONLINE
- [ROADMAP_EVOLUCAO.md](historico/ROADMAP_EVOLUCAO.md) — ROADMAP_EVOLUCAO — Yui
- [ROTEIRO_DADOS_RUNTIME_GIT_R07.md](historico/ROTEIRO_DADOS_RUNTIME_GIT_R07.md) — Relatório e Roteiro de Remoção de Dados de Runtime do Git (R07)

---

## 🗄️ Documentos históricos

Registros de como o projeto chegou até aqui, mantidos por referência (podem conter informações superadas): [Resumo da integração](historico/RESUMO_INTEGRACAO.md) · [Integração dos motores GTA](historico/INTEGRACAO_MOTORES_GTA.md) · [Documentação inicial](../.docs/README.md).

> A pasta `knowledge/` contém os arquivos de conhecimento que a IA lê antes de responder; veja [knowledge/README.md](../knowledge/README.md).
