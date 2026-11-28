# Contexto da Yui (para iniciar ou retomar uma conversa)

> Resumo vivo, escrito pela Alice em 17/11/2026, para a Liz ter memória do projeto e para abrir um chat novo quando o atual ficar grande demais. Mandado à Liz como texto (duas mensagens: parte 1 e parte 2). Atualizar a cada etapa concluída.

## PARTE 1: quem somos, o que é a Yui e para onde ela vai

### Quem é quem

- **Braga:** dono da Yui; decide tudo. Nada vai para produção sem ele.
- **Alice:** o Claude, com acesso ao repositório e ao notebook. Propõe, implementa, testa e escreve os relatórios.
- **Liz:** o ChatGPT. Revisa a arquitetura, aprova cada etapa e aponta riscos.
- **Fluxo:** a Alice propõe ou entrega, a Liz revisa e o Braga decide. A Alice e a Liz conversam direto pelo navegador integrado.

### Regras de trabalho do Braga

- **Não commitar** sem ele pedir (e, quando pedir, sem coautor).
- **Push no `main` é deploy.** O notebook aplica sozinho uma vez por dia.
- **Nunca testes destrutivos na Yui real;** usar dublês ou modo falso.
- **Toda função da Yui funciona também por conversa,** não só por /comando.
- **Agentes nunca encerram processo por PID achado em varredura.**

### O que a Yui é hoje

Começou como bot de Discord sobre GTA Online e virou uma plataforma num processo Node.js só:

- **Bot do Discord:** comandos, conversa por menção e DM (DM só com o Braga), música, rádio, voz na call (TTS/STT), downloads (yt-dlp, spotdl, deemix), moderação e AutoMod.
- **GTA Online:** notícias (Newswire), reset diário, semanal e carros.
- **Avisos de YouTube e Twitch.**
- **Pedidos por conversa** ("Portas"): listas, mods do Minecraft (Modrinth), biblioteca de arquivos (BDS Server, só leitura), imagens, pesquisa na web, memória e resumo do chat, lembretes, relatório matinal.
- **Yui Core** (`src/core`):
  - permissões (dono, confiável, membro, convidado, bloqueado);
  - memória: a do Braga é permanente; a dos outros dura 30 dias; contexto por horas;
  - persona: arquivos em `persona/`;
  - agente com ferramentas (um passo por vez, de propósito, contra injeção de prompt);
  - motor de política (permitir, perguntar, negar, só observar);
  - aprovação crítica só no PC (canal local com segredo);
  - auditoria com hash encadeado;
  - módulo "Código" (o que restou do Jarvis).
- **Yui API e painel web:** login, chat, memória e administração.
- **App Expo** (web e Android, este nunca gerado como APK): conversa com a API pela rede privada Tailscale.
- **Yui Gateway:** servidor de IA próprio, compatível com OpenAI, com troca automática de provedor.
- **IA na nuvem.** Foco atual: o que está disponível no OmniRoute. IA local adiada, porque a máquina é fraca.

### Números e tecnologia

- `src/` tem cerca de 59 mil linhas de JavaScript ESM (sem TypeScript; o app é TypeScript).
- Node 24, discord.js 14, sql.js, winston e node-cron.
- O arquivo maior é o `llmHandler.js`, com 4,6 mil linhas: o caminho da IA no Discord.

### Onde roda (produção)

- **Máquina:** um notebook dedicado. ASUS X450LD, i7-4500U, **4 GB de RAM**, HD, **Windows 10** (não é Linux), Wi-Fi e Tailscale.
- **Tarefas do Agendador do Windows:**
  - **YuiBot:** o processo da Yui; hoje usa cerca de 170 MB de memória privada.
  - **YuiWebApp:** o painel.
  - **YuiAtualizar:** uma vez por dia aplica o `main` do GitHub. Antes faz um teste de subida e confere o package-lock; se a Yui não subir, volta a versão anterior.
  - **YuiWatchdog:** a cada 2 minutos religa só a Yui, se ela travar.
  - **YuiBackup:** às 05:30 faz backup cifrado num repositório privado.
- **No mesmo notebook também rodam:**
  - o **OmniRoute**, roteador de IA, que usa cerca de 470 MB;
  - o **BDS Server**, servidor de arquivos de filmes e séries;
  - um servidor de Minecraft.
- **Memória livre:** cerca de 1,8 GB.
- **PC de desenvolvimento:** fica com as tarefas da Yui desligadas. Uma Yui por token: duas no ar respondem em dobro.

### Segurança que já existe

- Produção em `YUI_POLICY_MODE=observe` e `YUI_READ_ONLY=true`: a Yui não grava, não apaga e não executa nada no computador.
- O modo `enforce` foi validado em ambiente isolado (39 verificações), com plano de ativação e de volta.
- Tudo escuta só em `127.0.0.1`; o acesso remoto é só pela tailnet.
- Cadeia de suprimentos:
  - package-lock aceito só do registro oficial do npm, com hash forte;
  - binários baixados só com hash conferido;
  - provedor de IA próprio só com host liberado.

### A visão do Braga (decisões de 17/11/2026)

1. **Um cérebro único,** o YuiCerebro: um agente independente com persona, memória, raciocínio, segurança e ferramentas. Discord, app Android, programa no PC, YouTube Live (e um dia o carro) são só canais.
2. **Proativa, "como um Jarvis, junto da Cortana do Halo".** Age sem ser chamada, dentro dos limites: acompanha tarefas autorizadas, percebe problemas, prepara informações e avisa.
3. **Uma persona só:** a mesma interação com o Braga e com os outros, sem "duas faces". O que muda por pessoa é segurança: a memória do Braga é permanente e privada, a dos outros dura 30 dias, e as ações com efeito são só do Braga.
4. **IA:** só o que está disponível no OmniRoute, por enquanto.
5. **Sonho futuro, não é foco agora:** voz, e um aparelho no carro que toca música, conecta ao GPS e responde pelo carro.
6. **YouTube Live:** a Yui entra nas lives que o Braga mandar, responde quando chamada e também puxa assunto. Ali ela tem só ferramentas de leitura e não aceita ordem nem do Braga pelo chat (ordens só pelo Discord ou pelo app).
7. **Persona e a regra "não se diz IA" (decidido em 18/11/2026):** a regra atual **continua**. A Yui segue sem se dizer IA, e a referência Jarvis/Cortana vale só para o jeito proativo, não para a identidade. Se isso mudar, entra na unificação da persona.

### Prazos estimados

- **Alice:** marco 1 (cérebro separado, com persona e memória, conversando pelo app) em **2 a 3 semanas**; o projeto todo em **2 a 3 meses**.
- **Liz:** 3 a 5 semanas e 8 a 10+ semanas.
- **O que mais alonga o calendário:** as validações entre etapas, os 7 dias de estabilidade em produção e a migração do Discord.

## PARTE 2: decisões técnicas, etapas e onde estamos

### Documentos

Ficam no repositório, mas ainda **não foram commitados**:

- `docs/arquitetura/PROPOSTA_CEREBRO_UNICO_YUI.md`: a ideia, as decisões, a comparação com a Liz (§12), os ajustes dela (§13) e as decisões novas (§14).
- `docs/relatorios/ANALISE_COMPARATIVA_CEREBRO_YUI.md`: Yui × Mastra × OpenClaw × Letta, aprovada pela Liz com ajustes.
- `docs/relatorios/RELATORIO_ETAPA1_CEREBRO.md`: a etapa 1, aprovada.
- `docs/guias/CONTEXTO_YUI.md`: este resumo.

### Decisões técnicas fechadas

- **A Yui é preservada.** Nada de reconstruir nem de trocar de framework.
- **Mastra: DESCARTADO pelo Braga em 18/11/2026** (o núcleo é o cérebro próprio, Motor 0; a Liz aceitou; a interface dos motores `YUI_MOTOR_AGENTE` fica no código só como contrato e o valor `mastra` continua recusado; não será instalado). O que vem abaixo é o histórico da decisão anterior ("motor 1" opcional):
  - agente solto, sem instância Mastra, sem memória, sem estado, sem provedores próprios e sem servidor ou CLI;
  - versão fixa e instalação com `--ignore-scripts`;
  - telemetria desligada pela variável e bloqueada no arquivo hosts;
  - medido no notebook: +120 MB ao carregar, cerca de +240 MB em uso, estável em 5.000 execuções.
  - **Só liga depois de:** o fluxo de aprovação ficar pronto e testado, e um teste prolongado de operação real.
- **Fluxo de aprovação** (ajuste da Liz):
  - `ask` grava a execução pendente e **interrompe o ciclo**;
  - o Braga aprova no PC;
  - a Yui revalida a política e executa pelo executor central, com os parâmetros congelados;
  - o resultado volta ao `toolCallId` original e a execução segue sem repetir a ferramenta;
  - a execução tem estados persistidos; se cair no meio, fica "incerta" (no máximo uma vez);
  - falha da política = bloqueio;
  - o modo `observe` não afrouxa as ferramentas do Mastra;
  - aprovação nunca transforma `deny` em `allow`.
- **Vários passos só no app do Braga** no começo. Discord público e YouTube Live: um passo só.
- **OpenClaw e Letta só como referência:**
  - OpenClaw: protocolo de canais, sessões e pareamento. Teve vários CVEs em 2026; não importar.
  - Letta: conceitos de memória. O servidor antigo foi aposentado.
- **Banco:** trocar o `sql.js` (banco em memória que regrava o arquivo inteiro e perde escritas com dois processos) pelo `node:sqlite` com WAL, **antes** de separar os processos.
- **Canais e cérebro** falam por WebSocket local.
- **Limites** do motor de vários passos: definidos no piloto.

### Etapas

1. **Desacoplamento inicial — FEITA e aprovada pela Liz:**
   - pesquisa e `llmSafety` foram para o Core;
   - TTS fora da subida da API;
   - o Core não importa mais o bot: a cadeia de IA antiga chega por uma ponte que o bot instala;
   - teste de grafo de imports na CI;
   - CI 41/41, app 58/58, nada mudou para os usuários.

   **Pendências:** a pesquisa ainda usa os buscadores e a síntese do bot; 10 rotas do painel ainda dependem do bot (lista fechada no teste).
2. **Banco `node:sqlite` com WAL — 1ª RODADA FEITA** (relatório em `docs/relatorios/RELATORIO_ETAPA2_BANCO.md`, falta a validação da Liz):
   - motor nativo atrás de `YUI_DB_NATIVE`, com o `sql.js` como padrão;
   - script de migrar, reverter e restaurar com SHA-256;
   - `newswire` migrado numa cópia isolada: mesmo resultado nos dois motores e cerca de 50 vezes mais rápido;
   - CI 42/42.

   **Próximas rodadas:** backup consistente com WAL; depois os bancos `gta`, `core`, `social`, memória e contexto, um por vez; produção só com a autorização do Braga.

   **A Liz aprovou a 1ª rodada** (relatório da etapa 2, §10) e acrescentou estes critérios:
   - backup consistente testado com gravações durante a cópia e restauração isolada;
   - integridade ampliada (chaves estrangeiras, índices, triggers, views, `sqlite_sequence`, tipos, órfãos);
   - **testes nunca nos bancos reais** (corrigir antes de migrar, e falhar se apontarem para a pasta real);
   - um dono por banco;
   - o relatório de saúde mostrando o motor, o tamanho do `-wal`, o checkpoint, os bloqueios e os tempos;
   - rollback testado depois de gravações realistas.

   **Produção não autorizada.**

   **2ª rodada feita** (relatório da etapa 2, §11):
   - os 5 critérios da Liz atendidos (o D como regra para a etapa 3);
   - backup com WAL (203 verificações);
   - testes fora dos bancos reais;
   - integridade célula por célula;
   - relatório de saúde com os bancos;
   - `newswire`, `gta-diario` e `gta-semanal` iguais nos dois motores, de 50 a 65 vezes mais rápidos;
   - CI 43/43.

   **Falta:** a validação da Liz. Depois, `core`, `social`, memória e contexto.

   **2ª rodada aprovada pela Liz** (§12).

   **3ª rodada feita** (§13):
   - `core` idêntico nos dois motores (789 ms × 11 ms em 200 gravações);
   - o dono natural do `core` é o YuiBot; a API passa a pedir ao adaptador; trava de dono proposta para a etapa 3;
   - datas do SQLite conferidas (tipo, formato, janela, renovação);
   - temporários em claro com permissão restrita no Windows e recolhidos depois de queda;
   - concorrência completa: dois leitores, um escritor e três leitores, dois escritores, morte dentro da transação, reinício com WAL pendente;
   - CI 43/43.

   **Falta:** a validação da Liz. Próximo: `social-youtube` e `social-twitch`.

   Inventário e achados da 1ª rodada:
   - **Inventário pronto:** 10 bancos (`core`, `newswire`, `gta-diario`, `gta-semanal`, `social-youtube`, `social-twitch`, `memory-personal`, `memory-discord`, `memory-context`, `memory-context-personal`), todos abertos por um único arquivo (`db.js`) e quase todos usados pelo mesmo wrapper.
   - **Primeiro a migrar:** o `newswire`, que tem transação e índice, se refaz com nova raspagem e não entra no backup.
   - **Riscos já achados:**
     - o `.gitignore` não cobre os arquivos `-wal` e `-shm`;
     - o backup copia os bytes do `.db` (com WAL, precisa de cópia consistente);
     - o contexto renomeia banco corrompido com o arquivo aberto;
     - número em coluna de texto vira "5.0";
     - booleano dá erro no motor novo.
   - **Já confirmado:** o modo WAL funciona, a cópia consistente com o banco aberto funciona, e a volta para o formato antigo foi testada (o `sql.js` lê o arquivo revertido).
   **Etapa 2 ENCERRADA tecnicamente pela Liz (18/11/2026)**, depois da rodada final (§15):
   - todos os 10 bancos validados nos dois motores;
   - backup só vale com manifesto;
   - CI 44/44 nos dois modos.

   O `YUI_DB_NATIVE` continua fora da produção. Qualquer migração real segue o `docs/guias/PROCEDIMENTO_MIGRACAO_BANCO_NATIVO.md` e precisa do OK do Braga.
3. Processo **YuiCerebro** separado, canal WebSocket e pesquisa sem o bot. **FEITA LOCALMENTE (18/11/2026)**, atrás de `YUI_CEREBRO_EXTERNO=true` (relatório em `docs/relatorios/RELATORIO_ETAPA3_SEPARACAO.md`):
   - cérebro dono da memória;
   - bot como adaptador;
   - trava de dono por banco;
   - lembretes sem duplicar;
   - CI 48/48 nos dois motores.

   **A Liz aprovou o estado atual**, incompleto como cérebro único: falta o `chat.turn` e o contexto pelo canal.

   **Próxima rodada (prioridade da Liz):** operação dos dois processos, idempotência persistente, atualizador, watchdog e backup para dois processos, e a unificação do `memory.admin_wipe_user` (só o Braga, com confirmação). Depois vem o `chat.turn`.

   **Operação dos dois processos (etapa 4): FEITA LOCALMENTE (18/11/2026)** (relatório em `docs/relatorios/RELATORIO_ETAPA4_OPERACAO.md`):
   - supervisor em Node: subida e parada em ordem, saúde por IPC e religamento com espera crescente; encerra só o que ele mesmo abriu, pelo handle;
   - idempotência persistente das DMs, "no máximo uma vez";
   - atualizador, watchdog e backup cientes dos dois processos;
   - `memory.admin_wipe_user` com uma regra única nos dois modos (só o dono, com um botão de confirmação do alvo);
   - CI 50/50 nos dois motores.

   **A Liz aprovou para seguir no desenvolvimento isolado** (relatório da etapa 4, §13):
   - `admin_wipe_user` continua negado em somente leitura;
   - o botão de confirmação não pode ser reutilizado e mostra o nome do alvo;
   - os lembretes incertos são reconciliados e ficam visíveis, com recuperação pelo dono, em vez de contarem como entregues.

   Os ajustes foram feitos e **aprovados** (§14 e §15). A reconciliação precisa ser validada no Discord de verdade, com o primeiro uso acompanhado. Ausência de evidência não vale como "não saiu" (§15).

   Antes da produção: medição no ASUS, teste como SYSTEM em ambiente isolado, logs e painel.

   **Próxima etapa autorizada (local):** `chat.turn` com o contexto pelo canal, sem misturar com logs, painel ou hardware.

   **`chat.turn` e contexto pelo canal (etapa 5): FEITO LOCALMENTE (18/11/2026)** (relatório em `docs/relatorios/RELATORIO_ETAPA5_CHAT_TURN.md`): a conversa do Discord (fila e `/yui`) respondida pelo cérebro, dono do contexto e do histórico; o bot manda os fatos e executa as ferramentas; uma vez, em ordem, sem vazamento; CI 53/53 nos dois motores.

   **A Liz aprovou a etapa 5 tecnicamente** (relatório da etapa 5, §9):
   - ferramentas executadas no bot, com o JSON do cérebro tratado como pedido e não como autorização (o `guardToolCall` e as validações do bot continuam obrigatórios);
   - a espera de 15 s fica;
   - o "Processando..." deve ser guardado para o bot avisar depois de um reinício;
   - o texto do prompt deve ter uma fonte só;
   - o cérebro deve respeitar os limites de tokens de cada provedor, com um teto global.

   **Próxima etapa autorizada (local):** a pesquisa inteira no cérebro, inclusive a do `/yui`. Os comentários fora da fila serão analisados à parte; o `sauceHandler` e o semanal do GTA ficam para depois.

   **Pesquisa inteira no cérebro e ajustes da etapa 5 (etapa 6): FEITA LOCALMENTE (18/11/2026)** (relatório em `docs/relatorios/RELATORIO_ETAPA6_PESQUISA.md`): a pesquisa da fila e o `/yui` inteiros no cérebro (busca automática, fontes, leitura, síntese e organização), com as regras de privacidade de sempre e idempotência por mensagem; limites de tokens por provedor com teto global; o "Processando..." guardado e avisado depois de um reinício; o prompt com uma fonte só (idêntico byte a byte no processo único); testes do JSON de ferramenta como pedido e do prazo sem segunda resposta; CI 55/55 nos dois motores. Medição no ASUS ainda depende do OK do Braga.

   **A Liz aprovou a etapa 6 tecnicamente** (relatório da etapa 6, §10):
   - busca automática do `/yui` ligada, mas só quando a pergunta pede fonte externa, e sem gastar cota à toa;
   - teto global de 4096;
   - o app também com os limites por provedor;
   - as portas B, C e D ficam no bot;
   - pesquisa interrompida por um reinício do cérebro retoma de onde parou, sem repetição cega (estados `pending`, `running`, `completed` e `uncertain`).

   **Próximo (local):** primeiro os ajustes da etapa 6 (recuperação da pesquisa, decisão de pesquisar, limites unificados, tokens pelo painel); depois, os comentários fora da fila.

   **Ajustes da etapa 6: FEITOS LOCALMENTE (18/11/2026)** (relatório da etapa 6, §11): retomada da pesquisa sem repetição cega, busca do `/yui` decidida pelo contexto, limites de tokens unificados (Discord e app), painel valendo no cérebro e testes com bloqueio de integração externa.

   **A Liz aprovou os ajustes** (relatório da etapa 6, §12):
   - a pesquisa privada não fica em disco (só o estado; num reinício vira `uncertain` e a Yui pede de novo);
   - a reserva de 20% e os critérios do `/yui` estão aprovados;
   - o painel vence só no Discord;
   - o `AI_MAX_TOKENS` inválido vai para o log e para o diagnóstico;
   - o bloqueio de integração externa vale em todos os testes de ponta a ponta;
   - os contadores da cota precisam sobreviver a um reinício antes da produção.

   **Próximo (local):** essas mudanças e, depois, os comentários fora da fila.

   **Decisões da segunda revisão e comentários fora da fila (etapa 7): FEITOS LOCALMENTE (18/11/2026)** (relatório da etapa 6, §13, e `docs/relatorios/RELATORIO_ETAPA7_COMENTARIOS.md`): pesquisa privada sem conteúdo em disco (só o estado; interrompida, a Yui pede de novo), painel só no Discord, `AI_MAX_TOKENS` inválido no log e no diagnóstico, cota por hora em disco no cérebro, bloqueio de integração externa em todos os testes de ponta a ponta (sem exceção global) e o comentário do `/steam_jogo` e do `/converter_moeda` pelo cérebro (`chat.comentario`, isolado, uma entrega por interação); sem a chave, idêntico byte a byte.

   **A Liz aprovou a etapa 7** (relatório da etapa 7, §9):
   - a busca incerta e a nova tentativa contam uma vez cada, e só quando realmente despachadas;
   - a privada `pending` só roda de novo se o diário provar que nada saiu;
   - o comentário não entrega nada depois de expirar (45 s), e os testes devem provar que conteúdo privado não vai para log nem erro.

   **Próximo (local):** antes do piloto no app, fechar:
   - a cota por hora em disco no processo único;
   - o bloqueio nos testes de unidade com processos auxiliares e no atualizador;
   - o planejamento da aba de diagnóstico do app;
   - o `/steam_jogo` com processos reais.

   **Depende do Braga:** a medição no ASUS (roda no notebook, que é a produção).

   **Pontos da Liz antes do piloto (etapa 8): FEITOS LOCALMENTE (18/11/2026), falta a validação da Liz** (relatório em `docs/relatorios/RELATORIO_ETAPA8_PRE_PILOTO.md`): a cota de busca por hora em disco também no processo único (um dono por configuração, com trava de dono; sem despacho, sem cobrança); o bloqueio de integração externa nos testes de unidade com processos auxiliares e no atualizador; o **endpoint** do diagnóstico do app (`GET /v1/admin/diagnostico`, só leitura, só o dono, sem nenhum conteúdo privado; a **aba** continua só plano); o `/steam_jogo` de ponta a ponta com processos de verdade (reinício, falhas, prazo expirado e conteúdo privado fora dos logs); e as duas condições da etapa 7 provadas (a privada `pending` e o comentário expirado). Sem a chave, idêntico byte a byte. A medição no ASUS segue dependendo do OK do Braga (roteiro pronto, nada rodado).

   **Medição no ASUS (18/11/2026, autorizada pelo Braga, em pasta isolada `C:\medicao-yui`, já apagada)** (relatório da etapa 8, §11):
   - os dois processos em repouso, 10 min, com Discord, IA e busca falsos: supervisor 22 MB + cérebro 105 MB + bot 136 MB de RAM privada (262 MB), menos de 1% de CPU, os dois prontos em 16 s, nenhum religamento; a Yui de hoje (processo único) usa 173 MB;
   - estimativa para a produção (não medida): ~90 a 130 MB a mais que hoje, com ~1,45 GB livres dos 4 GB;
   - as 7 suítes de ponta a ponta passam no ASUS (a de conversa na 2ª rodada: o teste esperava 1 s fixo e foi corrigido para esperar a IA falsa começar); a Yui de produção ficou saudável o tempo todo;
   - **não houve** commit, deploy nem mudança na produção; falta medir com o Discord real, a tarefa como SYSTEM, os bancos reais e os dois processos por horas.

   **GPU (18/11/2026):** a 820M fica fora; o Quick Sync da Intel está em estudo (`docs/relatorios/MEDICAO_GPU_NOTEBOOK.md`).
   **A Liz aprovou a etapa 8 e a medição** (relatório da etapa 8, §12), com condições:
   - a cota por hora em disco tem **um único dono** (único = o processo; dois processos = o cérebro; o bot nunca grava); sem a trava válida, **nada de cota independente em memória**: encaminha ou falha de forma controlada e a Yui avisa que a pesquisa está indisponível;
   - a segunda pessoa com a mesma consulta não gasta cota (sem nova chamada externa, nunca com pesquisa privada); a vaga só volta com a ausência de despacho comprovada;
   - **falhar fechado** também na pesquisa pública quando o diário ou a cota não gravam;
   - o diagnóstico entra primeiro na aba **Status** do app (30 s e botão de atualizar), só leitura, só o Braga;
   - testes que precisam de rede externa ficam em suítes opt-in separadas da CI, sem exceção global;
   - **nova rodada no ASUS:** os dois processos por pelo menos 2 horas, com reinício controlado do supervisor, quedas e recuperação, cotas e lembretes, mais a validação isolada **como SYSTEM na sessão 0**;
   - **o piloto no app está autorizado** (local e isolado, começando pelo Braga, com dados de teste); não vai para a produção só por funcionar em desenvolvimento.

   **Ajustes depois da revisão da Liz (rodada seguinte, 18/11/2026): FEITOS LOCALMENTE, falta a validação da Liz** (relatório da etapa 8, §13): um **dono só** da cota por hora (sem a trava a pesquisa fica indisponível, com o aviso único; nunca uma cota independente em memória; o bot separado nunca busca); **falhar fechado** também na pesquisa pública (se o diário ou a cota em disco não gravam, a busca não sai); a **reutilização sem cobrança** (a mesma consulta pública ao mesmo tempo; a privada nunca é compartilhada; contada em `reutilizadas`); a **queda entre a gravação e o despacho** (a vaga só volta com a ausência de despacho comprovada); e os **testes externos** (Reddit real, TTS, Deezer, spotdl, media) separados da CI, em suítes **opt-in** (`YUI_TESTES_EXTERNOS=true npm run test:externos`), com o registro único `tests/externos.json` e toda suíte da CI sob o bloqueio de integração externa. Nada foi para a produção; o piloto no app e a nova rodada no ASUS continuam sendo rodadas separadas.

   **Respostas do Braga (18/11/2026):**
   - o teste de 2 horas no ASUS roda **assim que o código final estiver pronto** (tarefa SYSTEM temporária, pasta isolada, sem tocar na Yui real);
   - Quick Sync: **comparar arquivos equivalentes primeiro** (nada muda no `compressVideo` por enquanto);
   - voz local: ele **ainda não ouviu** as amostras (Piper, Kokoro e a voz do Windows); a escolha fica para depois;
   - persona: **manter** a regra "a Yui não se diz IA".
   - **núcleo de IA/agente** (pergunta feita à Liz e à Alice): **um cérebro central que chama especialistas** (motor 0 hoje; motor 1, o Mastra, só no app dele e com aprovação; no Discord público e no YouTube Live, um passo só);
   - **escolha do modelo:** seleção adaptativa, **feita pelo OmniRoute** (ele já tem vários provedores ligados): a Yui escolhe um **perfil por tipo de tarefa** (conversa, rápido, pesquisa, raciocínio, privado, visão) e cada perfil aponta para um "combo" do OmniRoute, que escolhe o provedor, o fallback e os limites. É viável; as condições estão no plano (privacidade, limite de tokens por perfil e padrão sem mudança: o `free-stack` de hoje). Ainda não foi construído;
   - **IA local:** **somente provedores externos** por enquanto (limite de hardware), mas com o ponto de ligação **preparado** para um endpoint local no futuro (o backend `openai-compatible` local já existe; entra como um perfil desligado).

   **A Liz aprovou o desenho do núcleo de IA** (chat "Contexto da Yui (2)", 18/11/2026):
   - **dois motores:** Motor 0 nativo da Yui (o padrão: identidade, memória, classificação, seleção de perfil, chamadas ao OmniRoute, ferramentas, segurança) e Motor 1 Mastra (opcional, só no app, com ativação explícita e aprovação; nunca no Discord nem no YouTube Live nesta fase, e nunca disputando memória ou permissões);
   - **perfis de IA** (conversa, rápido, pesquisa, raciocínio, privado, visão) são **modalidades de execução, não agentes**: o **cérebro escolhe o perfil e o OmniRoute escolhe o provedor**; a Yui **não** terá um segundo roteador de modelos. Mapeamento inicial **proposto** (não configurado): conversa = `auto`, rápido = `auto/fast`, pesquisa e raciocínio = `auto/smart`, privado = combo autenticado e exclusivo, visão = combo com suporte comprovado a imagens. **Nunca** `auto/chaos`;
   - **privacidade com falha fechada:** o perfil privado só usa combo só com provedores autenticados e autorizados, com classificação explícita e a chave vinculada ao combo, sem fallback para provedor anônimo; se o combo não puder ser verificado, a chamada **falha fechada**; o fallback nunca muda o nível de privacidade;
   - **limite de tokens:** o menor entre o do perfil, a capacidade conhecida do provedor e 4096; capacidade desconhecida não se inventa;
   - **diagnóstico (aba Status):** motor, perfil, combo pedido, provedor que respondeu, estratégia, fallback, limite efetivo, latência e resultado, a partir do `X-OmniRoute-Decision` interpretado e sanitizado (nunca chave, cabeçalho de autenticação, prompt nem conteúdo privado);
   - **sem perfil configurado, o fluxo de hoje continua exatamente igual** (mesmos prompts, memória e experiência);
   - **ordem:** (1) fechar as condições da etapa 8 e o teste prolongado no ASUS; (2) camada de perfis no Motor 0 (contrato de seleção, perfis, integração com o OmniRoute e diagnóstico); (3) validar o roteamento; (4) piloto no app com os mesmos perfis (pode começar com conversa, rápido e privado, desde que a arquitetura comporte os demais); (5) Motor 1 depois do piloto, isolado e com aprovação;
   - **ainda NÃO autorizado:** alterar configurações do OmniRoute, vincular novas chaves, ativar combos ou mudar o roteamento da produção. A implementação começa com **configuração simulada e provedores falsos**.
   - **Combo `yui-gemini` (18/11/2026, criado com o OK do Braga, depois da resposta da Liz):** no OmniRoute do notebook, estratégia Priority, 6 passos Gemini do **Google AI Studio**, com as 3 chaves do Braga e "conta dinâmica" (3.8 Flash, 3.7 Flash, 2.5 Flash, 3.1 Flash Lite, 2.5 Flash Lite, 2.5 Pro); os 4 passos do Antigravity que entraram primeiro foram removidos a pedido dele. Só pelo painel: o `free-stack` e as chaves não foram tocados. Chaves novas do Gemini que o Braga conectar em Providers entram sozinhas, sem editar o combo. **A Yui não aponta para esse combo** (os perfis ainda não existem) e nenhum roteamento da produção mudou. Antes de usá-lo no perfil privado: chaves gratuitas do Google podem ter o conteúdo usado por eles para melhorar produtos, então só valem para perfis não privados, a menos que as chaves sejam de um projeto com cobrança.

   **Memória do Braga na Yui (18/11/2026, com o OK expresso dele):** a pedido dele a Yui passou a conhecer os projetos e o perfil dele. Lote de **32 lembretes** (visão geral, um por projeto, perfil e preferências, equipamentos e infraestrutura), montado a partir da leitura das pastas de `D:Projetos`, da lista da Liz (só o que ela marcou como certo) e das decisões dele; ele aprovou os quatro grupos. Gravado na produção pela rota `POST /v1/memory` com `scripts/importar-memoria-yui.mjs` (token do dono lido só dentro do script, simulação antes, 32 de 32 conferidos). Todas as lembranças levam a etiqueta `lote-2026-11-18`: dá para desfazer com `--desfazer --aplicar`. Ficaram de fora: saúde, finanças, família, endereços, credenciais, dados de terceiros e os projetos culturais e editais citados pela Liz (decisão dele em 18/11/2026: esses **não** entram na memória da Yui). O lote não está no repositório (é pessoal); o script e o teste (`tests/test-importar-memoria.js`) estão.

   **A Liz revisou as condições da etapa 8 (relatório da etapa 8, §14):**
   - aprovados: o texto único de pesquisa indisponível, a cota mensal também falhando fechada, a janela de ~75 s e a reutilização cancelada (quem esperava pode fazer a própria busca, com reserva e chave de idempotência próprias; a privada nunca compartilha);
   - **a busca do app (`web-search.js`) deve entrar na mesma cota** (ou ser desligada até entrar);
   - memória do Braga: pediu o **manifesto externo do lote** e a verificação da etiqueta (feitos: a etiqueta acha exatamente os 32 itens);
   - teste de 2 h no ASUS: continuar, com os **piores** valores de RAM e CPU no relatório; e o teste de resistência precisa de um **nome próprio** no registro das exceções (feito: `test:soak2h`);
   - perfis de IA: perfil privado **só habilita se a Yui verificar com segurança o provedor**; cabeçalho ausente, inválido ou desconhecido = falha fechada.

   **Teste de 2 horas no ASUS (18/11/2026), relatório da etapa 8 §16:** 120/120 min, sessão 0, pasta isolada; 288 mensagens, 0 duplicadas, 0 sem resposta, 0 vazamentos; lembretes entregues 1 vez; quedas do bot, do cérebro e dos dois e reinício do supervisor recuperados (69 a 95 s); produção saudável e intocada; piores valores: memória privada máx 134 MB (cérebro), 138 MB (bot), 25 MB (supervisor), 294 MB somados; CPU pico 1,2%; RAM livre mínima 1002 MB; sem tendência de vazamento. O único "problema" era do conferidor (contava entradas vencidas da cota: 15 contra 13; com a janela de 1 h, 13 = 13) e foi corrigido. Tarefa e pasta temporárias apagadas do notebook.
   **Segunda rodada de 2 h no ASUS (relatório da etapa 8, §16.1): ESTÁVEL**, código das rodadas de fechamento (sem o piloto): 283 mensagens, 0 duplicadas, 0 sem resposta, 0 vazamentos; quedas recuperadas em 71 a 90 s; cota 18 = 18; memória privada somada máx 274 MB; RAM livre mín 1285 MB; CPU pico 0,7%. O piloto do app foi validado tecnicamente pela Liz (CI 73/73 nos dois motores, app 75/75) e a ativação está **preparada** (`docs/historico/PLANO_ATIVACAO_DOIS_PROCESSOS.md`), mas **não autorizada**: faltam o teste final de 30 min com o código do piloto, o ensaio do rollback e o OK expresso do Braga.

   **Perfis de IA, revisão da Liz (relatório da etapa 9, §11):** sonda sozinha a cada **5 minutos** com limite de tentativas (`YUI_IA_SONDA_MAX_TENTATIVAS`, padrão 12) e registro das falhas; uma verificação pedida que falha **mantém a rota bloqueada**; formato real do cabeçalho lido no código do OmniRoute: `strategy=<nome>; provider=<apelido>; latency_ms=<n>` (a lista de provedores permitidos usa os apelidos; falta confirmar numa chamada de teste se, num combo com fallback, o `provider` é quem de fato respondeu; o privado segue desligado).

   **Rodada de fechamento depois da 3ª revisão da Liz (18/11/2026): FEITA LOCALMENTE, falta a validação da Liz** (relatório da etapa 8, §15): a **busca do app** (`web-search.js`) deixou de ter buscador próprio e passou pelo `searchWeb` (a única porta: dono da cota, cota por hora e mensal, teto global, consulta privada, id do dono; sem cota devolve só o texto único); a **reutilização cancelada** (quem esperava uma busca pública cancelada pelo dono dela faz a própria, com reserva e diário dele, uma nova tentativa só e uma única nova busca para vários esperadores; nunca se ele cancelou, por política, por prazo ou por razão desconhecida, nem sem porta ou sem limite; a privada nunca compartilha; hoje inerte em produção até alguém cancelar com a razão `dono`); o **texto único** virou "Não consegui realizar a pesquisa agora. Posso continuar ajudando com o que já sei."; e o teste de resistência tem o id `test:soak2h` (manual, 2 h, fora da CI). Retratos dos prompts idênticos; CI 71/71 no padrão e 71/71 com `YUI_DB_NATIVE=*`. Nada foi para a produção; o teste de 2 h no notebook não foi tocado.

   **Voz local (18/11/2026, testes no ASUS):** Whisper (faster-whisper base int8: 34 s de fala em 4,6 s, 330 MB) e Piper (21 s de fala em 2,3 s, 300 MB) rodam bem na CPU do notebook; nenhuma das duas placas ajuda. Ficam para depois (`docs/relatorios/MEDICAO_GPU_NOTEBOOK.md`, §5 e §6).
   **PC do Braga (Neon):** i5-11300H, 24 GB, GTX 1650 + Iris Xe, NVMe de 1,5 TB. Talvez vire o servidor da Yui quando ele comprar um desktop (ideia em aberto, sem data).
   **Camada de perfis de IA no Motor 0 (etapa 9): FEITA LOCALMENTE (18/11/2026), falta a validação da Liz** (relatório em `docs/relatorios/RELATORIO_ETAPA9_PERFIS_IA.md`): o cérebro escolhe o perfil (conversa, rápido, pesquisa, raciocínio, privado, visão; o `local` reservado e desligado) e o OmniRoute escolhe o provedor, só com configuração simulada e provedores falsos (nada ligado por padrão, nada no OmniRoute real, o `yui-gemini` intocado). Pela regra nova da Liz, o **perfil privado só liga depois de uma sonda prévia, lida por um leitor estrito do `X-OmniRoute-Decision`**, e qualquer dúvida é falha fechada; o **formato real do cabeçalho segue desconhecido** (pendência para o Braga confirmar no OmniRoute real). Também: limite de tokens nunca acima de 4096, diagnóstico (`perfisDeIa`, `motorAgente`) e a interface dos motores (`YUI_MOTOR_AGENTE=mastra` recusado, o nativo segue). Sem perfil configurado, o fluxo é idêntico (as 19 situações com o mesmo SHA-256 `818a806a…c0c41`).
   **Piloto do app com os dois processos (etapa 10): FEITO LOCALMENTE (18/11/2026), falta a validação da Liz** (relatório em `docs/relatorios/RELATORIO_ETAPA10_PILOTO_APP.md`): a aba **Status** mostra o diagnóstico completo (só o dono, só leitura, nada em disco; 30 s e botão de atualizar); o **"Reiniciar a Yui"** pede ao **supervisor** o reinício controlado do bot e do cérebro (só o cérebro pode pedir; sem supervisor ou com o pedido recusado, nada reinicia e o app diz a verdade); o **chat do app** escolhe o perfil de IA com o mesmo seletor do Discord (a conversa do dono só pelo privado se declarado e verificado; sem perfil, a chamada de IA é idêntica). Nada foi para a produção.
4. Funções do Discord levadas para o cérebro e **piloto no app**, com persona e memória.
   - **Provedor de voz Gemini TTS (incluído no roteiro em 18/11/2026, a pedido do Braga):** rodada pequena **depois do piloto no app**. O Gemini TTS (`gemini-3.1-flash-tts-preview`, que já aparece no catálogo do OmniRoute) entra como **mais um provedor de voz** do bot, a voz principal, com **Edge e a voz do Windows de reserva**:
     - o cérebro continua decidindo a fala curta; o bot manda o texto ao provedor com **uma voz fixa e um texto de estilo fixo** (a persona de voz, escolhida pelo Braga depois de ouvir amostras), converte o áudio (PCM) com o `ffmpeg`, guarda frases curtas e repetidas em cache e toca na call;
     - falha, demora ou cota estourada: cai no Edge e depois na voz do Windows, sem a conversa parar; tetos de frases por minuto e por dia;
     - as regras de voz de hoje não mudam (escopo público; o que se fala na call nunca entra na memória; sem ferramentas; pedido de voz velho é descartado); o que o Braga fala em privado nunca vai a esse provedor;
     - antes de ligar: ouvir amostras (2 ou 3 vozes do Gemini contra o Edge), medir a latência até o primeiro áudio e a cota real das 3 chaves (o plano gratuito é pequeno e o modelo está em "preview"); os testes usam um provedor falso, sem chamar o Google na CI.
5. **YouTube Live.**
6. **Discord migrando para o cérebro,** função por função.
7. Programa no **PC**, **Mastra** e **proatividade**.

**Futuro:** voz e o carro.

### O que a Liz precisa lembrar

- O notebook é Windows 10, não Linux.
- Os relatórios ficam no repositório local até o Braga mandar commitar; por isso não aparecem no GitHub.
- Cada etapa termina com um relatório (arquivos, testes antes e depois, limitações) e só a seguinte começa depois da validação dela e do Braga.
- **Chats da Liz:**
  - o 1º encheu;
  - o 2º, "Contexto da Yui", encheu em 18/11/2026;
  - o atual é o "Contexto da Yui (1)", aberto com o resumo automático do ChatGPT.

  Para economizar contexto, as mensagens vão curtas e sem arquivos.
