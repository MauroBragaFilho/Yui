# Plano técnico para o Sonnet executar (implementações do dia)

Escrito em 22/11/2026 pela Alice. Base: `docs/historico/PLANO_UM_DIA.md` (ordem e prioridades), `docs/fases/PLANO_YUI_PERSONAL_AI.md` (visão) e os pareceres da Liz. Este arquivo é o **briefing completo**: leia inteiro antes de começar, faça **uma tarefa por vez**, na ordem, e pare para relatar ao fim de cada uma.

---

## 0. Regras fixas (quebrar qualquer uma = parar e perguntar)

1. **Repositório:** `D:\Projetos\Yui`, direto na `main` local, **commits locais, nunca `git push`**. Push em `main` publica no notebook de produção; quem publica é a Alice, com parecer da Liz e OK do Braga.
2. **Identidade do commit:** `MauroBragaFilho <86899715+MauroBragaFilho@users.noreply.github.com>`. **Nunca** `Co-Authored-By`. Mensagem curta em português, padrão `tipo(área): o que e por quê`.
3. **Antes de começar:** `git fetch origin && git status`. Se a `main` estiver atrás de `origin/main` ou houver arquivos modificados que não são seus, **pare e avise**. Ignore e não commite `docs/fases/HUB_PLANO_PROXIMAS_METAS.md`, `docs/historico/PLANO_IMPLEMENTACAO_PROXIMAS_METAS.md`, `docs/historico/PLANO_UM_DIA.md`, `docs/fases/PLANO_YUI_PERSONAL_AI.md` e este arquivo. Use `git add <arquivos>` um por um, **nunca** `git add -A`.
4. **Tudo novo nasce desligado por chave** (`false`/`off`) e o comportamento atual fica idêntico sem a chave. Chave nova vai em `.env_example` e em `docs/content_pt/ENVIRONMENT.md` (o `tests/test-docs-sync.js` confere).
5. **Teste para todo comportamento novo**, em `tests/`, registrado no `package.json`, em `scripts/run-ci.mjs` (lista `SUITES`) e no `README_TESTES.md` (lista e tabela). Teste os dois lados (o que deve passar e o que deve ser barrado). Faça **uma mutação** (desfazer o conserto de propósito) e confirme que o teste falha; depois restaure.
6. **Fim de linha:** os arquivos estão em CRLF no disco (autocrlf). Edite preservando CRLF; depois confira `git diff --stat` (um arquivo inteiro marcado como alterado = fim de linha trocado: corrija). `persona.js` precisa ficar LF no disco para o `test:tts-ia`.
7. **Trava de teste pesado:** antes da suíte completa (`npm run test:ci`), crie `D:\Projetos\.teste-pesado.lock` com `mkdir` e escreva `quem.txt` (sessão, o quê, hora). Se a pasta existir, não rode: avise. Apague a sua ao terminar. Nunca rode duas suítes ao mesmo tempo.
8. **Nunca:** ler `.env` real, `secrets/`, tokens ou chaves; mexer no notebook (SSH), no OmniRoute ou no Google de verdade; encerrar processo por PID achado em varredura; teste destrutivo na Yui real; editar `sources/`. Nada de dependência nova sem dizer o nome, o motivo e o tamanho e receber OK.
9. **Segurança das decisões:** se um item tocar em escopo do Google, credencial, anti-eco da voz, rota privada, permissões ou execução de comandos, **pare e pergunte**.
10. **Ao terminar cada tarefa:** commit local, depois um relatório curto: arquivos, testes (números), mutação feita, riscos, o que não foi tocado e o hash.

---

## Tarefa 1 (P1): 429 da voz sem cascata, troca de voz mantida

**Decisão do Braga:** manter a troca de voz (Leda → Edge → voz do Windows). **Não** implementar voz fixa.
**Problema:** quando o OmniRoute devolve 429 (`OMNIROUTE_RATE`), a cadeia cai de voz na hora; e falhas seguidas podem gerar tentativas demais.
**Onde:** `src/services/tts/engine.js` (cadeia e orçamento de tempo), `src/services/tts/providers/omniroute.js` (código `OMNIROUTE_RATE`), `src/services/tts/config.js`.
**O que fazer:**
1. Ao receber 429 do provedor `omniroute`, marcar esse provedor em **espera** por `YUI_TTS_OMNIROUTE_ESPERA_429_S` (padrão 60, limites 10 a 600) e seguir direto para o próximo provedor nas falas desse período, sem tentar o OmniRoute de novo a cada frase.
2. Garantir **no máximo uma tentativa por provedor por frase**, sem laço.
3. Log só com metadados (`[TTS] OmniRoute em espera por 429: N s`), uma vez por entrada na espera.
4. Deixar um **gancho** para o rodízio de chaves (Tarefa 2): se houver chave reserva disponível, tentar a próxima chave **antes** de entrar em espera (sem implementar a fonte das chaves aqui).
**Testes:** `tests/test-tts-engine.js` (ou arquivo novo): 429 coloca em espera e a próxima frase vai direto para a Edge; a espera expira e o OmniRoute volta; nenhuma frase faz mais de uma tentativa por provedor; com a chave nova ausente o comportamento é o de hoje.
**Pronto quando:** testes de voz (`test-tts-engine`, `test-tts-omniroute`, `test-tts-integration`, `test-tts-output`) passam.

## Tarefa 2 (P1): painel para cadastrar chaves e contas (base do rodízio da Leda)

**Decisão do Braga:** ele mesmo cadastra as chaves do AI Studio e conecta contas pelo painel web, depois. Deixar o código pronto e desligado.
**Primeiro passo (só leitura, depois pare e relate):** descobrir como o rodízio deve funcionar:
- (a) o OmniRoute aceita várias contas do mesmo provedor e tem API de administração local? Procure no código que já existe na Yui sobre o OmniRoute (`grep -rn "omniroute" src docs`) e na documentação pública dele; **não** chame o OmniRoute de verdade.
- (b) ou a Yui guarda as chaves e chama o TTS do Gemini direto, com rodízio próprio.
Escreva a recomendação em 10 linhas e **espere a decisão da Alice/Braga** antes de codificar o rodízio.
**O que fazer depois da decisão (núcleo comum aos dois caminhos):**
1. Armazenamento só no servidor: arquivo em `secrets/` com permissão restrita (reaproveitar `restrictFileToOwner` de `src/core/channel/secret.js` e o padrão de gravação atômica de `src/integrations/google/arquivoToken.js`).
2. API do painel em `src/core/api/admin.js` (ou módulo novo chamado por ele), **só o dono**: `POST` grava uma chave, `GET` lista só **estado** (apelido, últimos 4 caracteres, configurada, válida, cota esgotada, erro, quando foi usada), `DELETE` remove. **Nunca** devolve a chave inteira, nem em erro ou log.
3. Auditoria sem o segredo; escrita atômica com backup; mudança que exige reinício fica pendente.
4. Chave mestra `YUI_TTS_CHAVES_PAINEL=false`.
**Testes:** cadastrar, listar sem expor, apagar, permissão (não dono recebe 403), arquivo restrito, segredo nunca no log nem na resposta, rodízio no 429 com chaves falsas (servidor falso em 127.0.0.1, como `tests/helpers/googleFalso.js`).

## Tarefa 3 (P1): recusa genérica do modelo (C1)

**Problema:** "Desculpa, não posso ajudar com isso" a "qual o melhor jeito de começar o Cayo Perico?". A frase não existe no código; veio de um modelo atrás do OmniRoute. O log agora mostra `modelo_reportado`.
**Onde:** `src/core/ai/manager.js` (chamada ao backend e log), `src/cerebro/conversa.js` (passo da conversa).
**O que fazer:**
1. Função pura `pareceRecusaGenerica(texto)`: resposta curta (até ~120 caracteres) que é só recusa ("não posso ajudar com isso", "I can't help with that" e variações), sem conteúdo.
2. Se a resposta for recusa genérica **e** a pergunta for sobre jogo (reaproveitar `isGtaTopic`/`analisarContextoGta` de `src/discord/commands/ask.js`), refazer **uma vez** com o prompt reforçado ("GTA Online é um jogo; golpes/heists são missões do jogo") e pedindo outro modelo se o gateway permitir. Nunca mais de uma nova tentativa.
3. Chave `YUI_IA_REFAZER_RECUSA=false`.
**Testes:** recusa genérica detectada; resposta longa que começa com "não posso" mas explica não é recusa; refaz no máximo uma vez; sem a chave nada muda; pergunta fora de jogo não refaz.

## Tarefa 4 (P1): conhecimento de GTA na menção e na call (C2)

**Problema:** os dados reais do GTA (`analisarContextoGta`, conhecimento, Van de Armas, semana) só entram no `/yui`. Na menção e na voz, não.
**Onde:** `src/discord/commands/ask.js` (de onde extrair), `src/cerebro/conversa.js` (onde injetar no passo), `src/handlers/voiceHandler.js` (caminho da voz).
**O que fazer:** extrair a montagem do bloco de GTA para um módulo reutilizável (sem mudar o comportamento do `/yui`) e injetar o mesmo bloco no passo do cérebro **só quando o assunto for GTA**. Chave `YUI_GTA_CONTEXTO_EM_TODOS=false`.
**Testes:** o `/yui` continua idêntico (`tests/test-ask-gtacars.js`); menção com assunto de GTA recebe o bloco; assunto fora de GTA não recebe; com a chave desligada nada muda.

## Tarefa 5 (P1): o teste instável `ownerlock`

**Problema:** `test:ownerlock` falhou no CI de 20/11 ("hora de início do filho consultada") e passa sozinho. É corrida de tempo entre processos.
**O que fazer:** achar o teste (`grep -n "ownerlock" package.json` e o arquivo), entender a condição de corrida e corrigir **a sincronização** (esperar o evento certo, não um tempo fixo). **Não** mascarar com novas tentativas.
**Pronto quando:** o teste passa 5 vezes seguidas sozinho e a suíte completa passa.

## Tarefa 6 (P2): Fase 0, auditoria consolidada (só documento, nenhum código)

**Entrega:** `docs/relatorios/AUDITORIA_FASE0_YUI_PERSONAL_AI.md` (privado, não vai para o GitHub sem OK).
**Como fazer rápido:** use subagentes de **leitura** em paralelo, um por área, cada um devolvendo só a tabela da sua área: (1) voz (`src/handlers/voiceHandler.js`, `sttService.js`, `src/services/tts/`), (2) texto e cérebro (`src/cerebro/`, `src/handlers/llmHandler.js`, `src/core/ai/`), (3) memória e lembretes (`src/core/memory*`, `src/reminders/`), (4) skills e ferramentas (`src/core/skills/`, `src/data/mcp_tools.json`, `src/handlers/mcpToolPanelHandler.js`), (5) proatividade, monitores, painel e app (`src/core/api/`, `src/monitores*`, `docs/relatorios/RELATORIO_ETAPA16_PROATIVIDADE.md`).
**Conteúdo obrigatório:**
1. Tabela única: cada capacidade da especificação "YUI — Especificação de Evolução para Assistente Pessoal" com **implementado / publicado / ligado em produção / testado / usado de fato**, e o arquivo responsável. **Não chamar de ausente o que só está desligado.**
2. Fluxo de texto e fluxo de voz, passo a passo, com arquivos e funções.
3. **Por que a voz não tem o contexto do texto**: confirmar no código (ex.: `src/cerebro/conversa.js` exclui contexto e memória quando `call.voice`/`call.voiceItem`; chave de histórico separada `voice:<servidor>:<usuário>`; persona de voz separada; ferramentas desligadas na voz).
4. **Unified Conversation Engine sobre o cérebro atual** (nenhum segundo cérebro): o que muda, em quais arquivos, riscos, custo de RAM no notebook de 4 GB.
5. **Skill Engine a partir do carregador da etapa 14** (`src/core/skills/`), com o que aproveitar do OpenClaudia, do OpenAgent e do Assistente IA Pessoal (só conceitos; licenças; nada instalado).
6. Riscos e roteiro em entregas pequenas e testáveis.

## Tarefa 7 (P2): Fase 1 mínima, texto e voz com um cérebro só

**Só começa depois da Tarefa 6 lida pela Alice.** Chave `YUI_VOZ_CEREBRO_UNICO=false`.
**O que fazer:** com a chave ligada, o turno de voz usa o **mesmo** histórico (mesma chave de conversa do canal ou DM do usuário), a mesma memória e o mesmo contexto do texto; a resposta continua curta para ser falada (regras de voz aplicadas só na **saída**). Ferramentas: só as que não exigem confirmação, e só para o dono.
**Testes:** assunto iniciado por voz continua no texto e vice-versa; outro usuário na mesma call não herda a conversa do dono; com a chave desligada tudo fica como hoje; o tempo até a primeira fala não aumenta além de um limite medido.

---

## Fora do escopo do Sonnet (não fazer)

Reautorizar ou publicar o Google; cadastrar chaves reais; mexer no notebook, no OmniRoute ou no `.env` de produção; anti-eco (B4); criar eventos no Google (E1); heap do OmniRoute; Azure; comandos no computador; voz local; push.

## Ordem e entrega

Tarefa 1 → 3 → 4 → 5 → 2 (só a parte de leitura até a decisão) → 6 → 7. Ao fim, a suíte completa uma vez (com a trava) e um relatório único com: os hashes, os números de cada teste, as mutações, os riscos e as chaves novas (todas desligadas).
