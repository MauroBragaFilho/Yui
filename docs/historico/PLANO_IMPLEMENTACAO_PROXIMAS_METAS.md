# Plano de implementação das próximas metas (semana de 23/11/2026)

Escrito em 20/11/2026. Ponto de partida: Deploy 2 no ar (`81c2d10` em `origin/main`). Este arquivo é o briefing para quem for implementar (a Alice no Claude Code ou o Antigravity). Cada fase termina em um **commit revisável**, nunca em deploy automático.

## Situação em 21/11/2026 e metas do fim de semana (21 e 22/11)

**Feito e no ar (`242bad5`, publicado em 20/11):** A1 continuação do pedido ao Google, A3 orientação em vez de inventar, A4 aniversários, A5 lembretes em lista, B2 fade-out do fim da fala, C3 provedor/modelo no log (`modelo_reportado`). Suíte 96/96; parecer favorável da Liz.

**Pronto e commitado só no PC (não publicado):** `REDDIT_FETCH_MODE=off` (commits `865780c` e o de teste seguinte): o semanal não abre o Chrome. Parecer favorável da Liz (com as três verificações, já feitas); falta a suíte completa nesse hash, a autorização do Braga para o push e, em passo separado, `REDDIT_FETCH_MODE=off` no `.env` do notebook.

**Por que:** o notebook (ASUS X450LD, 4 GB de RAM, HDD) travou o bot 4 vezes na madrugada de 21/11 (supervisor religou cada vez); a hipótese é o Chrome do Reddit do semanal mais as paradas do OmniRoute com pouca memória. O Braga vai colocar um pente DDR3 de 4 GB que tem (total 8 GB; SSD queimado, sem troca de disco por ora).

### Ordem do fim de semana (cada item: parecer da Liz quando for código; autorização expressa do Braga para push e para `.env`)

| # | Meta | Quem | Depende de |
|---|---|---|---|
| 1 | Publicar o `REDDIT_FETCH_MODE=off` (suíte completa, push, CI verde, atualizador) | Alice | OK do Braga para o push |
| 2 | Pente de RAM de 4 GB (parada limpa antes, conferência depois: Windows vê 8 GB, saúde ok) | Braga + Alice | o Braga avisar quando for abrir |
| 3 | `REDDIT_FETCH_MODE=off` no `.env` do notebook (backup verificado, reinício limpo) | Alice | OK expresso do Braga |
| 4 | **Google: publicar o app no console e reautorizar** (o token atual expira por volta de 26/11) | Braga (console) + Alice | o Braga baixar o JSON do cliente |
| 5 | Medir as madrugadas de sábado e domingo (memória livre, paginação, OmniRoute, quedas do supervisor, avisos "Estou no ar") e comparar | Alice | itens 1 a 3 |
| 6 | **D3: o `test:ownerlock` falhou de novo no CI de 20/11** (flake de multiprocesso): investigar a corrida de tempo e corrigir o teste ou o código | Alice | nada |
| 7 | C1 e C2: recusa genérica do modelo (Cayo Perico) e contexto de GTA na menção e na call, agora com o modelo no log | Alice (ou Antigravity só o C2) | uma conversa que mostre o modelo no log |
| 8 | B3: tratamento do 429 do OmniRoute (a Leda cai para a Edge, voz diferente) e B1 estilo em campo próprio | Alice | medição do item 5 |
| 9 | D1: ACL de `C:\Yui\secrets` (fechar a herança, com backup da ACL) | Alice | OK expresso do Braga |
| 10 | Azure: a chave falha com `AZURE_AUTH` (nunca alterar sem autorização) | Braga + Alice | o Braga conferir a chave |

**Se sobrar tempo (nesta ordem):** D2 investigação do OmniRoute (sincronização e memória; a Liz mandou medir antes de mexer no heap); B5 janela de 20 ms de silêncio digital no áudio do provedor.

**Fica para a semana que vem (e depois):** B4 anti-eco da voz (só com a Liz); E1 criar eventos no Google (escopo de escrita, avaliação da Liz); painel web (especificação); monitores e alertas; skills; IA local; app Android.

### Plano da semana de 23 a 29/11 (rascunho para a Liz e o Braga; nada começa sem a ordem do Braga)

**Princípio:** uma mudança de cada vez no notebook, para saber o que resolveu o quê; o que for código passa pela Liz e pela suíte completa; push, `.env` e reinício do OmniRoute só com autorização expressa do Braga.

1. **Estabilidade primeiro (segunda a quarta).** *O quê:* confirmar se o `REDDIT_FETCH_MODE=off` e os 8 GB de RAM pararam as quedas. *Como:* registrar por noite (sem criar nada novo no notebook) as religações do bot no `supervisor.log`, os avisos "Estou no ar", RAM livre, paginação, paradas do OmniRoute e vigia; comparar com 21/11. Só se a pressão continuar: D2, uma proposta isolada para o OmniRoute (sincronização de limites e memória), sem mudar heap antes de medir.
2. **Google (até 26/11, depois a escrita).** *O quê:* publicar o app e reautorizar antes de o token expirar; depois E1, criar eventos no Google Agenda a pedido do Braga. *Como no E1:* escopo `calendar.events` (escrita) só para criar, só o dono, só no privado, com a Yui mostrando o evento e esperando um "confirmo" antes de criar, sem editar nem apagar, com auditoria e teste com Google falso; reautorização com o novo escopo; a Liz avalia o desenho antes de qualquer código.
3. **Voz da Yui.** *O quê:* B3 (429 do OmniRoute derrubando a Leda para outra voz), B1 (estilo em campo próprio, se o OmniRoute aceitar), B4 (anti-eco calando respostas que repetem o assunto) e a decisão da regra de "voz fixa na conversa" da Liz. *Como:* B3 e B1 primeiro, com medição; B4 só com o desenho aprovado pela Liz (manter o bloqueio de papagaio e de eco quase integral, liberar resposta que só repete o tema), com teste dos dois lados.
4. **IA e persona na call.** *O quê:* C1 (recusa genérica de um modelo: "Desculpa, não posso ajudar com isso") e C2 (conhecimento de GTA na menção e na call). *Como:* primeiro ler no log novo (`modelo_reportado`) qual modelo recusou; então retentar com outro modelo ou prompt reforçado quando a resposta for uma recusa curta e genérica a uma pergunta de jogo; injetar o conhecimento de GTA como o `/yui` faz, só quando o assunto for GTA.
5. **Voz local no Neon (protótipo, sem produção).** *O quê:* STT com whisper.cpp e TTS (Piper/Kokoro/XTTS) no Neon, chamados pela rede (Tailscale), com a Yui caindo para texto ou nuvem conforme a regra do Braga. *Como:* a sessão "Whisper e voz local" mede e o Braga escolhe a voz; depois um serviço isolado no Neon; só então um provedor novo na cadeia da Yui, **desligado por chave**, com endereço validado como na IA local privada (sem redirecionamento, sem DNS rebinding), disjuntor, fila curta, proteção de GPU quando há jogo e áudio só em memória. Nada de dependência obrigatória do Neon.
6. **Segurança e testes.** D1 (permissão de `C:\Yui\secrets`, com backup da ACL), a chave do Azure (`AZURE_AUTH`), o flake do `test:ownerlock` e o aperto da permissão do `.env`.
7. **Só especificação, sem implementar:** painel web (por função e por servidor, nunca editor de `.env`), monitores e alertas, skills, app Android (só código e testes).

**Parecer da Liz sobre este plano (21/11):** ordem aprovada com estes ajustes: (1) estabilidade do notebook é prioridade máxima, registrando em separado o horário do `REDDIT_FETCH_MODE=off` (21/11, 09h41, hora do notebook) e o da instalação da RAM, sem atribuir a melhora a uma só sem evidência; (2) segurança e credenciais em seguida (`secrets`, `.env`, `AZURE_AUTH`, e o flake do `ownerlock` sem mascarar com novas tentativas); (3) Google: resolver o token antes de 26/11, separado da escrita; (4) voz e IA: B3 e B1 antes de B4, C1 e C2 depois, com análise do `modelo_reportado` e sem retentativas indiscriminadas; (5) Neon só como protótipo isolado; (6) adiar o E1 até concluir a renovação do token e rever as garantias, e adiar o B4 até haver desenho próprio (o anti-eco não pode confundir repetir o assunto com eco real).
**Garantias mínimas do E1 (criar eventos), exigidas pela Liz antes de qualquer código:** só o Braga, em conversa privada autenticada (nunca voz, canal público ou terceiros); confirmação explícita **por evento** mostrando título, data, horário, fuso `America/Cuiaba` e calendário de destino; confirmação vinculada à proposta (expira, uso único, não vale para proposta alterada); calendário fixo e previamente autorizado (sem escolher calendário, sem calendários compartilhados); sem convidados, notificações externas, recorrência, edição ou exclusão; no máximo 3 eventos por dia e um por confirmação, com limite **persistente**; idempotência (repetição, timeout ou resposta incerta não duplicam: consultar o Google antes de tentar de novo); auditoria sem conteúdo desnecessário; testes com Google falso e falhas simuladas. **Ressalva dela:** o OAuth do Google não tem escopo só de criação; o escopo de escrita de eventos também permitiria editar e apagar, então a proibição precisa ser imposta pela aplicação, com lista fechada de operações e testes que provem que nenhuma outra chamada é possível, sem passar ao Braga a falsa ideia de que o escopo limita sozinho.
**Voz fixa (decisão sugerida pela Liz, a ser decidida pelo Braga):** vale também para a cadeia atual (Leda, Edge, Windows): voz e provedor fixos na sessão; falha do provedor = a Yui avisa e responde por texto; troca de voz só com aviso e autorização ou na próxima sessão; um 429 não pode gerar sequência ilimitada de tentativas em outros provedores. Isso muda o comportamento atual da produção: implementação separada, revisão e autorização expressa do Braga.

**Novo tema da semana (conversa da Liz de 21/11, "Analisar repositório para Yui"):** usar o OpenClaudia (`github.com/OpenClaudia/openclaudia-skills`, MIT, 78 skills em `SKILL.md`) só como **referência** para um "Skill Engine" da Yui: sem fork, sem instalar as 78 skills, sem o CLI deles; habilidades próprias em JavaScript com descrição e gatilhos em `SKILL.md`, permissões por skill, aprovação para operações críticas, auditoria, carregamento sob demanda. Primeiras skills: memória pessoal, tarefas, lembretes, planejador semanal, comunicação no Discord, pesquisa na web. **Nesta semana, só a fase de análise** (auditoria do repositório, matriz de reaproveitamento, arquitetura, plano e matriz de riscos), sem código.
**Correções ao texto da Liz:** (1) a Yui **já tem** um carregador de skills no padrão aberto (etapa 14, `src/core/skills/`, `YUI_SKILLS=false`, já publicado e desligado; regra atual: nunca executar nada vindo de uma skill); o Skill Engine deve partir dele, não do zero, e a mudança de "skill só instrui" para "skill aciona código da própria Yui" é uma decisão nova a registrar; (2) o notebook roda **Windows 10**, não Linux Mint (o texto dela diz Linux Mint 22.2 com Xfce); (3) "executar comandos no sistema" fica fora, mesmo com aprovação, até decisão expressa do Braga.

**Decisões de 22/11 (Braga e Liz):** a voz local no Neon fica **pausada** (decisão do Braga); o notebook de produção **continua o mesmo** (troca de notebook e pente de RAM não deram certo); a Liz registrou a visão oficial "Yui Personal AI" (documento "YUI — Especificação de Evolução para Assistente Pessoal", na conversa "Analisar repositório para Yui"), com prioridade arquitetural para o **Unified Conversation Engine** (texto e voz com o mesmo cérebro, histórico, memória e ferramentas). Aprovado por ela: **Fase 0 = uma auditoria consolidada, só documentação**, reunindo a matriz existente/parcial/inexistente, os fluxos de texto e de voz, a causa da falta de contexto na voz, a proposta do Unified Conversation Engine **reaproveitando o cérebro atual** (sem segundo cérebro) e a parte do Skill Engine (OpenClaudia, OpenAgent e Assistente IA Pessoal como referência, partindo do carregador da etapa 14). Orientação dela: distinguir o que está implementado, publicado, habilitado, testado e efetivamente usado em produção. Implementação nesta fase: **não autorizada**. Ordem da semana segundo ela: estabilidade; Google antes de 26/11; voz e IA na call (cota da Leda, 429, voz fixa, GTA); Fase 0; segurança (antecipar se houver segredo exposto).

**Quem faz o quê:** a Alice faz tudo o que toca Google, voz, segurança e o notebook; o Antigravity só recebe itens pequenos e isolados, um por vez, sem push; a Liz revisa cada desenho e cada hash; o Braga decide a ordem, a voz e toda autorização.

**Regras do fim de semana:** nada de `git push` sem autorização expressa; reinício do OmniRoute só com "sim" explícito; chaves novas nascem desligadas; uma suíte completa por vez, sem nada em paralelo; o Antigravity só commita os próprios arquivos e nunca roda `git add -A`.

## 0. Regras que valem para TODAS as tarefas (ler antes de começar)

1. **Push em `main` = deploy no notebook de produção.** Por decisão do Braga (20/11), o trabalho é feito direto na `main`, sem branches: faça commits **locais** na `main` e NÃO faça `git push`. Quem publica é a Alice, depois da revisão da Liz e do CI verde.
2. Antes de começar, confira `git fetch origin && git status`: se a `main` local estiver atrás de `origin/main` ou com arquivos modificados que não são seus, **pare e avise** (a Alice alinha a `main` antes). Não descarte nem sobrescreva alterações que você não fez.
3. Commits com a identidade `MauroBragaFilho <86899715+MauroBragaFilho@users.noreply.github.com>`. **Nunca** `Co-Authored-By`.
4. Não faça testes destrutivos na Yui real (nada de pedir "formatar/apagar"). Use `--fake` e os testes do repositório.
5. Nunca encerre processo por PID achado em varredura. Nunca leia segredos de produção (`.env`, `secrets/`, token do Google).
6. Chaves novas nascem **desligadas** (`off`/`false`). Ligar em produção só com o "pode ligar" do Braga.
7. Arquivos de `sources/` são somente leitura.
8. Fim de linha: `src/core/ai/llmHandler.js`, `mcpToolPanelHandler.js`, `mcp_tools.json` e `persona.js` têm regras próprias (CRLF no disco do PC, blob em LF). Depois de editar, confira com `node scripts/eol-commit.mjs <sha>` se existir, ou com `git diff --stat` (um arquivo inteiro como alterado = EOL virou).
9. Todo comportamento novo precisa de teste em `tests/` e de linha em `package.json`. Toda chave nova precisa estar em `.env_example` e em `docs/content_pt/ENVIRONMENT.md` (o `tests/test-docs-sync.js` confere).
10. Em dúvida sobre segurança (anti-eco da voz, escopos do Google, ACL, rota privada): **pare e pergunte**, não decida sozinho.
11. Toda função da Yui precisa funcionar também por conversa, não só por `/comando`.

Testes: rode o teste do arquivo que mexeu (`node tests/test-<nome>.js`) e depois a suíte completa antes de pedir revisão. Não rode suítes em paralelo com o CI nem com outra suíte (as de multiprocesso contaminam umas às outras).

## Ordem das fases

| Fase | Tema | Mexe em produção? | Depende de |
|---|---|---|---|
| A | Respostas do Google | só código | nada |
| B | Voz | código (+ 1 chave) | nada |
| C | IA e persona na call | código | nada |
| D | Segurança e operação | ACL e OmniRoute no notebook | autorização do Braga |
| E | Funcionalidades novas | código | A concluída |

Faça A, depois C e B, depois D. E só depois de A revisada.

---

## Fase A: Respostas do Google (prioridade 1)

Pasta: `src/integrations/google/` (`intencao.js`, `google.js`, `index.js`, `agenda.js`, `dados.js`).

**A1. Continuação do pedido.** "E nesta semana?", "e amanhã?", "e as tarefas?" logo depois de uma consulta ao Google devem ser tratadas como nova consulta do mesmo tipo. Guardar o último pedido por usuário com validade curta (ex.: 10 min). Hoje o modelo inventou "agenda livre" sem consultar.
Pronto quando: a continuação dispara a consulta real; sem consulta anterior recente, não dispara; teste com Google falso em 127.0.0.1 (padrão do repositório).

**A2. Mensagens por situação** (pedido da Liz). Diferenciar e dizer a verdade em cada caso: Google desligado ou sem credencial; token expirado ou revogado; pedido não entendido pelo reconhecedor; consulta feita sem resultado; calendário específico inacessível; erro de API ou permissão. A Yui nunca diz "não tenho acesso" quando a situação real é "não entendi o pedido".
Pronto quando: cada motivo tem frase fixa e teste.

**A3. O modelo não afirma agenda sem consultar.** Se a pergunta parece de agenda/tarefas e nenhuma consulta foi feita, responder com orientação curta ("peça: *compromissos da semana* ou *minhas tarefas*"), sem passar pela IA livre.

**A4. Aniversários por consulta direta.** O calendário `addressbook#contacts@group.v.calendar.google.com` respondeu HTTP 200 com o escopo atual (`calendar.events.readonly`). Implementar a leitura **sem ampliar escopo** e sem usar `calendarList` (dá 403). Tratar o caso "calendário não consultado / inacessível / sem eventos" separadamente.
Pronto quando: "quando é o próximo aniversário?" consulta esse calendário e responde com o dado real; teste com Google falso.

**A5. Lembretes em lista.** Mensagem com várias linhas (ex.: "colocar na agenda amanhã: 08:00 lavar o carro / 14:00 ir na casa do Edmundo") criou só o primeiro lembrete. Achar o reconhecedor de lembretes (`grep -rn "lembrete" src/core src/handlers`) e criar um por item, confirmando todos.
Pronto quando: teste com 2 e 3 linhas cria 2 e 3 lembretes.

Limite: **nenhum escopo novo** nesta fase. Gmail continua bloqueado.

---

## Fase B: Voz (`src/services/tts/`)

**B1. Estilo em campo próprio.** Hoje o estilo ("Say in a warm…") ia dentro do texto e o Gemini o lia em voz alta (8,8 s contra 3,9 s). Em produção está `YUI_TTS_OMNIROUTE_ESTILO=nenhum` como remendo. Verificar se o `/audio/speech` do OmniRoute aceita um campo separado (por exemplo `instructions`); se aceitar, enviar o estilo nele; se não, o padrão do código passa a ser **sem estilo** e as marcas (`<short pause>`) continuam. Arquivos: `config.js` (`DEFAULT_OMNIROUTE_STYLE`), `providers/omniroute.js` (`composeInput`).

**B2. Fim da fala "de walkie-talkie".** O áudio termina seco, sem suavização. Acrescentar ~200 ms de silêncio e fade-out de ~20 ms no fim de cada fala antes do Opus (`output.js`).
Pronto quando: teste mede que as últimas amostras vão a zero e que a duração aumentou só o esperado.

**B3. HTTP 429 do OmniRoute.** Cada frase vira uma chamada e o limite por minuto estoura; a fala cai na Edge (voz diferente, "outra personalidade"). Opções: juntar frases curtas em uma chamada; espaçar chamadas; em 429, fallback sem repetir a chamada à toa. Registrar 429 como "limite do provedor", não como falha de saúde.

**B4. Anti-eco com falso positivo.** `echoesInput` em `policy.js` calou a Yui em "Yui, pode me ajudar no golpe do Cayo Perico no GTA Online?" porque a resposta repete 5+ palavras do assunto. **Regra de segurança: não afrouxe sem a Liz.** Proposta: manter o bloqueio para pedido de repetir (já existe `isParrotRequest`) e para eco quase integral; deixar passar resposta que só repete o tema e acrescenta conteúdo novo. Testes obrigatórios dos dois lados (papagaio continua bloqueado; resposta normal passa).

**B5. Clipping.** Medir amostras consecutivas no limite (pico 32761 num teste) e ouvir. Se houver saturação, normalizar o ganho.

---

## Fase C: IA e persona na call

**C1. Recusa genérica do modelo.** A resposta "Desculpa, não posso ajudar com isso" a "qual o melhor jeito de começar o Cayo Perico?" **não existe no código**: veio do filtro de um modelo atrás do OmniRoute. Detectar recusa curta e genérica em pergunta de jogo e refazer com outro modelo/prompt reforçado, em vez de entregar ou falar a recusa.

**C2. Contexto de jogo.** Reforçar na persona de voz (`persona/yui-voz.md`, `src/core/persona.js`) que GTA Online é jogo e que *heists/golpes* são missões do jogo. Na menção e na call, injetar o conhecimento de GTA como o `/yui` faz (`src/discord/commands/ask.js`, `analisarContextoGta`), só quando o assunto for GTA.

**C3. Registrar o modelo que respondeu.** O log só diz `backend=gateway`. Incluir provedor/modelo (sem conteúdo da conversa) para explicar mudanças de "personalidade".

---

## Fase D: Segurança e operação (precisa de autorização do Braga)

Quem executa no notebook é a Alice, com SSH. **Antigravity não executa esta fase.**

**D1. ACL de `C:\Yui\secrets`.** A pasta herda "Usuários" (leitura) e "Usuários autenticados" (modificar). Passos: salvar a ACL atual (`icacls /save`), desligar a herança, manter só SISTEMA e Administradores, validar leitura pelo processo da Yui, reiniciar com parada limpa.

**D2. OmniRoute.** Investigar paradas de 5 a 70 s (ProviderLimitsSync, memória paginada). Separar nos diagnósticos: saúde do serviço, laço de eventos lento, 429 de provedor, falha de autenticação, timeout individual. O reinício automático (vigia) é recuperação, não correção. Não alterar intervalos nem credenciais sem proposta aprovada.

**D3. Testes instáveis do CI.** `ownerlock`, `chatturn` e `pesquisa` falharam uma vez cada. Investigar a corrida de tempo (suítes de multiprocesso).

**D4. Token do Google.** O app está em "Testando" (token expira em ~26/11). Decisão do Braga: **publicar o projeto atual**. Passos: Braga publica no console (Público-alvo → Publicar app) e baixa o JSON do cliente; Alice roda `scripts/google-autorizar.mjs`, copia o token por SSH com hash, confere escopos (só leitura) e apaga as cópias.

**D5. Azure.** `AZURE_AUTH` falha; verificar a chave com o Braga (nunca alterar sem autorização).

---

## Fase E: Funcionalidades novas (depois da Fase A)

- **E1. Criar eventos no Google Agenda** a pedido do Braga: escopo de escrita novo (reautorização), só **criar**, só dono, na rota privada, com **confirmação explícita antes** e registro de auditoria. Exige avaliação da Liz antes de começar.
- **E2. Painel web:** só especificação por enquanto (configurações permitidas, por função e por servidor, nunca editor de `.env`; ver proposta da Liz de 19/11). Sem implementação em produção.
- **E3. Monitores e alertas** (`YUI_MONITORES`, `YUI_ALERTAS_EVENTOS`): prontos e desligados; ligar só com OK.
- **E4. Skills, IA local privada, app Android:** seguem fora; app só código/testes, sem APK nem chave.

## Fora de escopo (não implementar)

Gmail; escopos de escrita do Google antes da avaliação da Liz; mudança em `/yui` na DM de terceiros; Mastra; VG Cast e PNAB na memória; ligar qualquer chave em produção.

## Como entregar cada fase

1. Sem branches: commits locais na `main`, sem push.
2. Commits pequenos e com testes, um por item (A1, A2…), para a revisão e um eventual desfazer serem simples.
3. Resumo curto para a Liz: o que mudou, testes, riscos, o que não foi tocado.
4. Só depois: a Alice cherry-pick/push em `main`, CI verde, atualizador no notebook.
