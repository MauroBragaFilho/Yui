# Auditoria da Fase 0: Yui Personal AI (25/11/2026)

Consolida cinco auditorias somente leitura (relatórios completos em `docs/auditoria-fase0/01` a `05`). Base: `main` em e6c64c7 (no ar no notebook desde 25/11). Nada aqui foi medido em produção além do que está dito; "provável" é inferência pelo código. Termos: **implementado** = existe no código; **publicado** = em `origin/main`; **ligado** = ativo no notebook; **testado** = coberto por teste que roda no CI; **usado** = há sinal de uso real.

## 1. Resumo em dez linhas
1. Já existe **um cérebro só**: texto e voz entram pelo mesmo `chat.turn` do cérebro. As diferenças da voz são **deliberadas** (privacidade da call), não duplicação de código.
2. A voz não tem o contexto do texto porque a call é pública: escopo público forçado, sem memória pessoal, sem contexto por horas, sem ferramentas, sem Google.
3. **Não existe agente de verdade**: não há laço observa-age, plano persistido nem retomada de tarefa. O agente do app faz um passo por turno e o resultado nunca volta ao modelo (de propósito).
4. **Skills** existem só como texto (YUI_SKILLS=false): não executam nada. Executar módulo exige registro por id, permissão por skill, timeout cancelável e aprovação.
5. **Memória** é por regex + busca LIKE, sem continuidade de relacionamento (projetos, decisões, resumos existem no schema, mas nada grava). Há bug de retenção (`touchUser` nunca renova o prazo).
6. **Proatividade** existe (resumo 08:00, lembretes, alertas de erro), mas sem horário silencioso, prioridade nem relevância; monitores e eventos estão desligados.
7. **Painel e app** compartilham com o Discord só a memória de longo prazo, não o histórico nem o roteador de comandos.
8. **Provedores**: o OmniRoute é ponto único frágil (stalls de 70 a 96 s); conversa privada pode ir a provedores gratuitos; Gemini 429 sem noção de cota diária.
9. **RAM** (notebook 4 GB, ~1,3 GB livres) comporta mais texto e regras, não comporta um segundo processo de IA nem skills com módulo próprio por processo.
10. O caminho mais curto e seguro para "JARVIS/Cortana": **unificar a política**, não o código: uma matriz explícita do que cada interface libera, em cima do cérebro atual.

## 2. Matriz de capacidades

| Capacidade | Implementado | Publicado | Ligado | Testado | Usado |
|---|---|---|---|---|---|
| Conversa por texto com contexto | sim | sim | RAM sempre; contexto por horas não confirmado | sim | sim |
| Memória pessoal (regex + LIKE) | sim | sim | sim | sim | baixo |
| Continuidade (projetos, decisões, resumo) | só o schema | sim | importados à mão | não | pouco |
| Lembretes, recorrentes, resumo diário | sim | sim | sim | sim | provável |
| Listas pessoais | sim | sim | sim | `test:lists` FORA do CI | não confirmado |
| Google Agenda/Tarefas (leitura) | sim | sim | sim (token de teste, expira ~26/11) | sim (Google falso) | provável |
| Google escrita | não | não | não | não | não |
| Pesquisa web | sim | sim | sim | sim; `test-research-agent` FORA do CI | sim |
| Ferramentas Discord (21 internas, sem MCP real) | sim | sim | sim | parcial; guarda cobre só 4 | sim |
| Agente multi-passo / plano / retomada | não | — | — | — | — |
| Aprovação de operação crítica | só no agente do app | sim | só no app; Discord não usa | sim | improvável |
| Skills por intenção | sim (texto) | sim | NÃO | sim | não |
| Skill executando módulo | não | — | — | — | — |
| STT (6 provedores) / TTS (4 provedores) | sim | sim | sim | só dublês; voz exercitada por suítes externas | provável |
| Conversa de voz contínua | não (ativação em toda fala) | — | — | — | — |
| Voz com contexto/ferramentas do texto | não | — | — | isolamento provado em teste | — |
| Proatividade de alertas de erro | sim | sim | sim | sim | sim |
| Monitores e eventos | sim | sim | NÃO | sim | não |
| Horário silencioso / prioridade / relevância | não | — | — | — | — |
| Painel web (dono) | sim | sim | sim (e6c64c7, repaginado) | lógica pura; telas só por revisão visual | sim |
| Cofre de chaves/config pelo painel | sim | sim | sim (DPAPI ligada; primeiro salvamento ainda não testado) | sim | a começar |
| App Android | parcial | sem APK | piloto | lógica | pouco |
| Chat do app | sim | sim | sim | sim | pouco |
| Cliente desktop | não | — | — | — | — |
| Continuidade entre interfaces | só memória | — | parcial | não | — |
| Controle de dispositivo/computador | só 3 ações por allowlist | sim | bloqueado por READ_ONLY | sim | pouco |

## 3. Fluxos reais

**Texto (Discord):** `messageCreate` → fila serial → portas decididas no BOT (listas, lembretes, biblioteca, memória/resumo, GTA, rádio, imagem, pré-rota de pesquisa) → `chat.turn` ao cérebro → no cérebro: Google, skill, histórico, clima, memória, persona, pesquisa, ferramentas, perfil de IA, `ai.chat`, anti-repetição, refazer recusa (GTA) → bot faz acabamento/ferramenta → `chat.commit`. Clima e Google ficam no cérebro, não são portas do bot.

**Voz:** captura (1,2 s de silêncio, teto 30 s) → STT em série (Groq → Wit → Gemini → HF → OpenAI → local) → palavra de ativação checada em TEXTO depois do STT → mesma fila serial do texto → mesmo `chat.turn` (com `call.voice`, escopo público, sem ferramentas) → só depois da entrega no Discord → TTS (`omniroute` → azure → edge → sapi), 220 caracteres, 3 frases.

## 4. Por que a voz hoje não "lembra" o texto (e por que está certo)
A call é ouvida por todos. O código impede de propósito vazamento de memória pessoal, DM e agenda do dono (`channelId: null`, escopo público). Unificar "copiando o contexto do texto" quebraria essa proteção. **A decisão correta é por audiência** (quem está ouvindo), não por interface. Isso é a base da Fase 1.

## 5. Lacunas que importam, por prioridade
**P1 (bloqueiam a visão de uma Yui só):**
- Política por interface é acidental (espalhada em `conversa.js`, `llmHandler.js`, `voiceGuards.js`), sem uma matriz única.
- Voz: palavra de ativação só em texto depois do STT, fila serial compartilhada com o texto, sem streaming LLM→TTS, regex do gatilho com falsos negativos ("ricardo", "icaro") e lista de "alucinações" que descarta "fale com o/a".
- Histórico RAM por canal compartilhado entre pessoas; perde-se no reinício.
- Painel/app não compartilham histórico nem roteador de comandos com o Discord.

**P2 (segurança e operação):**
- `guardToolCall` conhece só 4 das 21 ferramentas; política de segurança em modo "observe".
- `historico.txt` cresce sem limite e grava prompt e resposta de todos; não entra em "esquecer"/"apagar tudo"; `lembretes.json` e `listas/*.json` fora do backup.
- Bug de retenção da memória (`touchUser`); divergência de doc sobre `MEMORY_RETENTION_DAYS`.
- Alertas do cérebro e do bot em RAM e separados (possível duplicata de "ia fora"); DM de monitor fura o teto de 10/h.
- OmniRoute como ponto único; perfil privado nunca validado; OmniRoute `anonymous: true` pode deixar a DM do dono sem rota.
- `rotearGoogle` roda em todo passo do cérebro (possível consulta repetida).

**P3 (evolução):** agente com laço e plano persistido; skills com módulo; escrita no Google; horário silencioso e relevância; cliente desktop; APK.

## 6. Riscos e RAM
- Notebook 4 GB, ~1,3 GB livres (alerta abaixo de 400 MB). Já rodam: OmniRoute (~470 MB), bot (~170 MB), cérebro (80-97 MB), supervisor (~47 MB), painel e BDS.
- Estruturas em RAM do cérebro têm teto (~10 MB de histórico no pior caso). sql.js regrava o arquivo inteiro a cada escrita (pesa no HD).
- Skill com módulo em processo/worker próprio custaria dezenas de MB por skill (estimativa, não medido): fora de questão neste hardware sem medir.
- Voz: o helper SAPI residente (~150 MB, não medido) é aquecido mesmo com o `omniroute` na frente; WAV de entrada até ~5,5 MB por fala.

## 7. O que NÃO fazer agora
Segundo cérebro ou motor novo (Mastra descartado); streaming completo LLM→TTS antes de medir a latência real; skill executando código; controle de dispositivo; Gmail; voz local (pausada).

## 8. Roadmap proposto
- **Fase 1 (este documento + `DESENHO_FASE1_YUI_PERSONAL_AI.md`):** política única por audiência, voz como "dirigida", faixa de baixa latência, tudo desligado por chave.
- **Fase 1b:** medir latência real de voz; corrigir falsos negativos do gatilho; decidir streaming.
- **Fase 2:** histórico compartilhado por usuário entre Discord/painel/app; roteador de comandos no chat do app; continuidade (projetos/decisões) com confirmação do dono.
- **Fase 3:** proatividade com horário silencioso, prioridade e cota diária; agente com plano persistido e aprovação no Discord.
- **Fase 4:** skills com módulo (se a RAM/medição permitir), escrita no Google com garantias aprovadas.
