# Fase 0, área 2: conversa por texto e cérebro (relatório do agente de leitura, 25/11/2026)

Fonte: agente de auditoria somente leitura (worktree `deploy-3`, HEAD 2bd0f15; não leu `.env`, não rodou testes, sem rede). Caminhos relativos à raiz do repositório. "GitHub" = ref local `origin/main` (a3a198a); "uso provável" é inferência pelo código, não por log. Rascunho para consolidar em `docs/relatorios/AUDITORIA_FASE0_YUI_PERSONAL_AI.md`.

## 1. Fluxo de texto
1. `messageCreate` (`src/events/messageCreate.js:504,564`) chama `addToQueue`. A fila é serial. Em `processQueue` (`src/handlers/llmHandler.js:2380-2394`), com `isChatRemote()` o item vira um turno remoto (`createRemoteTurn(cerebroTurnFacts)`, `:2328`), que carrega só fatos do Discord: quem, onde, menção, voz, `ownText` e a config do canal (prompt do servidor, persona, ferramentas ligadas).
2. Em `processQueueItem` o BOT decide sozinho, nesta ordem: autoban e ban (`:2468`, `:2515`); "Processando..." (`:2521`); Porta L, listas (`:2621`); Porta T, lembretes (`:2629`); Porta M, lista de mods (`:2638`); Porta B, biblioteca (`:2656`); Portas N e R, memória e resumo do chat (`:2674`); Porta G, GTA (`:2693`); Porta M, rádio (`:2703`); Porta I, imagem (`:2747`); Porta A, pré-rota de pesquisa (`:2753`, só com `YUI_RESEARCH_PRE_ROUTE`). **Clima e Google NÃO são portas do bot: ficam dentro do passo do cérebro.**
3. Se nenhuma porta resolveu, `generateResponse` chama `generateThroughCerebro` (`:1827`), que envia o `chat.turn` com chave idempotente `chat.turn:<idMsg>:<passo>` (`src/discord/turnoCerebro.js:~250`). Cérebro fora: o bot espera 15 s e responde "indisponível".
4. No cérebro (`src/cerebro/conversa.js`), `turn` valida os fatos (`:122`), `decide` escolhe o alvo do contexto (`:282`), decide a pesquisa por intenção (`:717`) e entra na fila da conversa (`:724`). O `step` (`:469`) faz, nesta ordem: Google (`:477`), skill (`:485`), histórico (`:491`), clima (`:498`), memória (`:524`), persona (`:528`), busca automática ou pesquisa por intenção (`:554`), ferramentas (`:580`), perfil de IA (`:603`), `ai.chat` (`:609`), anti-repetição (`:624`), refazer recusa de GTA (`:641`, ainda não publicado).
5. Prompt de sistema (`src/core/ai/promptConversa.js:88-113`), nesta ordem: prompt do servidor ou padrão, IDENTIDADE (persona pública `persona/yui-publica.md`) → imagem → anti-repetição → persona de contexto (troca só o bloco de identidade) → ambiente → rádio → [REGRAS] → override do canal → memória → [MODO VOZ] (último). Depois o texto das ferramentas (`toolsDefinitionFromNames`, `:204`), dos 21 itens de `src/data/mcp_tools.json`. **O histórico NÃO vai no prompt: vai no campo `history` da chamada.** Skill, Google e clima entram no prompt e/ou desligam as ferramentas (`:580`).
6. IA: `manager.chat` (`src/core/ai/manager.js:131`) tenta rota local privada (desligada), depois o perfil (OmniRoute) e por fim o backend `gateway`, que faz failover entre provedores (`src/gateway/router.js`).
7. O bot recebe o texto e faz o acabamento (JSON de ferramenta, rodapé, pesquisa); executa a ferramenta (precisa do Discord). No fim `turn.finish()` manda `chat.commit` (`chat.commit:<idMsg>`) e o cérebro grava uma vez (`conversa.js:661-698`).

## 2. Histórico, contexto, memória e chaves
| Item | Onde | Dono | Chave |
|---|---|---|---|
| Histórico RAM | Map no cérebro, `canal:<canalId>` ou `canal:dm:<user>`, voz `voice:<guild>:<user>` (`conversa.js:232,304`); máx. 10 mensagens e 500 chaves; só RAM, perdido ao reiniciar o cérebro | Cérebro | **por CANAL (compartilhado entre pessoas)** |
| Contexto por horas | `memory-context.db` e `memory-context-personal.db` (`contextStore.js:265`); TTL 6 h, 20 turnos, 6000 caracteres; padrão desligado, escopo `owner` | Cérebro | `dm:<user>` ou `ch:<canal>:u:<user>` (`:195`); por pessoa; nunca para voz nem turno com pesquisa |
| Memória | `memory-*.db` (`store.js:124`); captura por regex (`discordAdapter.js:74-85`), recall por LIKE, sem embeddings; desligada por padrão | Cérebro | o bot só pede pelo canal (`memory.*`) |
| `historico.txt` | log de moderação do bot (`llmHandler.js:1012-1030`); não alimenta o modelo | Bot | — |

Não confirmado em produção: `YUI_CONTEXT_ENABLED`, `YUI_MEMORY_ENABLED`, `YUI_IA_PERFIS`. Se o contexto por horas estiver desligado, só existe o histórico RAM de 10 mensagens por canal.

## 3. Capacidades
| Capacidade | Implementado | GitHub | Em produção | Testado | Uso provável |
|---|---|---|---|---|---|
| Conversa com contexto | sim | sim | depende de `YUI_CONTEXT_ENABLED` (não confirmado); RAM sempre | test-chat-turn, test-context | sim |
| Memória pessoal | sim (regex + LIKE) | sim | não confirmado | test-memory-permanent | baixo |
| Ferramentas | sim, mas é `mcp_tools.json` + despacho no bot, **sem protocolo MCP** (nenhum pacote nem import MCP) | sim | sim | parcial | sim |
| Pesquisa web | sim (researchAgent: 2 consultas, 2 páginas, 60 s) | sim | sim | test-pesquisa*, test-retomada-pesquisa; **test-research-agent está FORA do run-ci** | sim |
| Planejamento em várias etapas / agent loop | **não** | — | — | — | — |
| Verificação de resultado | só na pesquisa (pontuação de fontes, finalGuard) | sim | sim | sim | só pesquisa |
| Retomada após reinício | parcial (diário da pesquisa, commit idempotente, "Processando" guardado, commits pendentes em RAM: 50, 10 min) | sim | sim | test-retomada-pesquisa, test-separacao | raro |
| Roteamento e fallback | sim (gateway: cooldown, disjuntor, chaves; perfis) | sim | sim | test-gateway, test-perfis-ia-rota | sim |
| Privacidade por perfil/rota privada | sim (perfil privado fecha em falha; local privada) | sim; `recusa.js` e o refazer de GTA não | perfil: não confirmado; local: desligada | test-ia-local-privada, test-rota-privada-admin | não confirmado |
| Aprovação de operação crítica | só no agent do app (`agent.js:~150`, ApprovalManager em RAM, aprova no PC) | sim | só no app | test-approvals, test-core-agent | só o app; **o Discord não usa** |
| Google (só leitura) | sim | sim | ligado (ver riscos) | test-google-* | dono |
| Skills | sim | sim | desligadas | test-skills-cerebro | não |
| Clima | sim (Open-Meteo, frase fixa em falha) | sim | sim | test-clima-* | sim |

## 4. Agent Core hoje
- `src/core/agent/agent.js` (`runAgent`) é usado só pela API do app (`src/core/api/server.js:635`), não pelo Discord. Uma ferramenta por turno e o resultado nunca volta à IA (de propósito, contra injeção). Tem política, confirmação (2 min), aprovação crítica (60 s) e auditoria; o estado pendente fica em RAM.
- `src/core/ai/motorAgente.js` só define a interface; o motor "mastra" é recusado (`:25-28`) e `maxPedidos` é 1.
- **Não há laço de agente, limite de passos genérico, plano nem replanejamento.** Os limites existentes são `maxSteps` 2 da pesquisa e as tentativas de formato.
- Falta: laço observa-age com teto de passos e orçamento; estado do plano persistido e retomada; levar o resultado da ferramenta de volta ao modelo com sanitização; aprovação no Discord; verificação pós-ação.

## 5. Voz versus texto (achado central para a Fase 1)
**A voz JÁ passa pelo mesmo `chat.turn`**: entra pela mesma fila (`voiceHandler.js:109`, `buildVoiceOptions`). As diferenças são **deliberadas** (privacidade), não uma divergência de código:
- `call.voice`, `voiceItem` e `voiceInteraction` (`conversa.js:134`); escopo público e canal removido (`:139`); sem contexto por horas (`:287`); RAM `voice:` (`:304`);
- `chamadaDireta` falsa (`:337`), o que desliga clima, pesquisa por intenção e dono-em-privado; Google responde "só por mensagem privada" (`google.js:106`); pesquisa recusada (`pesquisa.js:275`);
- ferramentas fechadas no bot (`YUI_VOICE_TOOLS`, `voiceGuards.js:33`); `voicePersona` (`conversa.js:172,535,604`) e perfil "conversa-voz"; descarte de pedido velho (30 s, `llmHandler.js:2381`).

**Para a voz usar o MESMO turno do texto seria preciso:** (1) um marcador "dirigida" (palavra de ativação) que reative `chamadaDireta`; (2) identidade do falante confiável antes de liberar contexto, memória ou Google (o STT erra); (3) uma pista de baixa latência, com `deadlineAt` curto e sem a fila serial; (4) decidir por política, e não por acidente, o que libera cada recurso.

## 6. Riscos e RAM (notebook de 4 GB)
- Dois processos Node mais OmniRoute e outros serviços (`OPERACAO.md:44`); o supervisor registra a RAM em `logs/supervisor-estado.json`.
- Estruturas em RAM do cérebro, todas com limite: histórico até 500 chaves × 10 mensagens de até 2000 caracteres (~10 MB no máximo); `committed`/`researched` 5000 entradas cada; `webByTurn` 200 páginas por 30 min; cache de idempotência do canal 1000 respostas por 10 min.
- sql.js regrava o arquivo inteiro a cada escrita (`contextStore.js:21-23`), o que pesa no HD; `YUI_DB_NATIVE` vazio mantém tudo no sql.js.
- Idempotência do `chat.turn` só em RAM no cérebro (cache de 10 min, `protocol.js:20`); depois de reiniciar o cérebro, o mesmo passo chama a IA de novo, mas o commit é protegido (`:661,:681`).
- O TEMPLATE do OmniRoute marca `anonymous: true` (`src/core/aiSettings.js:43`); se o cadastro real herdar isso, o gateway exclui o OmniRoute nas conversas sensíveis (`router.js:181-182`) e a DM do dono ficaria sem rota, a menos que o perfil privado ou outro provedor não anônimo esteja ativo (config real não confirmada).
- Google em produção depende de rota privada validada ou de `YUI_GOOGLE_SEM_ROTA_PRIVADA` (`portao.js:28`). `rotearGoogle` roda em TODO passo (`conversa.js:477`, sem checar `o.main`), ao contrário do clima (`:497`): pode repetir a consulta em passos extras (observação do código, não verificada).
- O histórico RAM por canal é compartilhado entre as pessoas do canal; só o contexto por horas separa por usuário.
- A política de segurança fica em modo observe (padrão), então não bloqueia ferramentas do Discord (valor de `YUI_POLICY_MODE` em produção não confirmado).
- Falhas silenciosas: perda do histórico RAM ao reiniciar e commits pendentes descartados após 10 min fora do ar (`turnoCerebro.js:118`).
