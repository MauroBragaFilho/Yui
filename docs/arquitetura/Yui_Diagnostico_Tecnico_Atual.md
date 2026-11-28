# Yui: diagnóstico técnico atual (Fase 0)

**Data:** 28/11/2026. **Autora:** Alice, a partir da ordem de trabalho da Liz.

**Como foi feito**
- Leitura do notebook pelo SSH via Tailscale, com os scripts `logs/ativacao/77-*.ps1` e `78-*.ps1` e as saídas `77-saida.txt` e `78-saida.txt`.
- Leitura do repositório (`main` em 1e08488; produção em d9299fa).
- Somente leitura: nada foi alterado, reiniciado ou encerrado.

**Referências:** `Yui_Especificacao_da_Inteligencia_Consolidada.md` v2.0, as diretrizes de 28/11 e o questionário, recebidos do dono (cópias em Downloads). As seções 7A e 7B comparam com a spec.

---

## 1. Ambiente real (ASUS X450LD)

| Item | Medido | Observação |
|---|---|---|
| Modelo | ASUSTeK X450LD, BIOS 208 | |
| Sistema | **Windows 10 Home Single Language** 22H2, build 19045.6466, 64 bits | **Diverge do informado (Pro).** O Home não tem gpedit, BitLocker nem Hyper-V/Sandbox. Isso afeta o isolamento |
| Suporte do SO | Fim do suporte regular em 14/10/2025. Último hotfix em 07/11/2026 | O Windows Update (`wuauserv`) está Manual e parado. Inscrição no ESU não verificada |
| CPU | i7-4500U, 2 núcleos e 4 threads, 1,8 a 2,4 GHz | CPU média de 0% em repouso |
| RAM | **3,89 GB** (um pente de 4 GB, 1600 MHz). Livre na hora: 1,52 GB | **É a principal restrição** |
| Disco | **HDD** HGST de 500 GB, saudável, 37 °C, 863 h, 0 erros. 421 GB livres | Escrita lenta. O `sql.js` regrava o banco inteiro a cada escrita |
| Temperatura | 45 °C | |
| Bateria | 98% | Funciona como nobreak |
| Energia | Plano Equilibrado | |
| Rede | Tailscale 100.111.131.41. Portas: 22 (ssh), 80 e 8081 (painel), 3939 (Yui API via Tailscale), 3940/3941 (canal local), 8090 (BDS), 20130 (gateway) | O SMB (139/445) está aberto |

**Processos (RAM):**
- **Windows:** Defender com 203 MB, Tailscale com cerca de 180 MB, PowerShell com cerca de 280 MB somados (watchdog e amostrador).
- **Node:** o working set aparece baixo (4 a 20 MB) porque o Windows apara a memória em repouso. Medidas anteriores da Fase 0 dão bot com cerca de 170 MB, cérebro com 80 a 97 MB e supervisor com cerca de 47 MB.
- **OmniRoute:** a tarefa está *Disabled* e o processo não aparecia. Não conferi se ele roda no PC ou sob outro nome. A ser verificado.

**Tarefas agendadas:**

| Tarefa | Estado | O que faz |
|---|---|---|
| YuiBot | rodando | supervisor de dois processos |
| YuiWebApp | rodando | painel |
| YuiWatchdog | a cada 2 min | vigia o supervisor |
| YuiAtualizar | diária às 04:00 | atualização (deploy) |
| YuiBackup | diária às 05:30 | backup, última execução OK |
| YuiAmostraRecursos | no boot | amostragem de recursos |
| BDSServer | rodando | servidor de arquivos |
| OmniRoute | desligada | |
| YuiVigiaOmniRoute | desligada | |

**Pastas da Yui:**
- `C:\Yui` tem 773 MB no total: `node_modules` 107 MB, `apps` 291 MB, `src` 184 MB, venvs Python 156 MB, `database` 21 MB, `logs` 3,5 MB.
- Os bancos reais são pequenos (de 20 a 336 KB). Os maiores arquivos de dados são índices de desenvolvimento (`dev-index/yui.json`, 12 MB).

## 2. Estrutura do projeto

- **Pilha:** Node.js 24 em ESM, com 17 dependências de runtime. As pesadas são `puppeteer` e `sql.js`.
- **Outras partes:** app e painel em Expo/React Native (TypeScript, `apps/yui-app`) e scripts de operação em PowerShell.
- **Tamanho do código em `src/`:** cerca de 98 mil linhas em 373 arquivos. Os testes têm cerca de 98 mil linhas.
- **Maiores áreas:**

  | Área | Linhas |
  |---|---|
  | `src/core` | 26 mil |
  | `handlers` | 16,6 mil |
  | `services` | 9,2 mil |
  | `discord` | 7,6 mil |
  | `cerebro` | 5,4 mil |

- **Arquivo crítico:** `src/handlers/llmHandler.js` tem 4.815 linhas, é monolítico, está em CRLF e tem a cadeia legada de IA.
- **Binários em `src/data`:** `ffmpeg.exe` (140 MB) e `yt-dlp.exe` (23 MB). Não verifiquei se estão no Git. Se estiverem, o zip do atualizador fica mais de 160 MB maior.

## 3. Arquitetura e comunicação atual

```
Agendador (SYSTEM) ─ YuiBot → src/supervisor.js ─┬─ src/cerebro.js  (memória, persona, IA, Yui API :3939, planos, lembretes)
                                                  └─ src/index.js    (Discord, voz, comandos, motores GTA/YouTube/Twitch, cron)
                     canal WebSocket local :3941 (segredo, idempotência, req/res/event)
               YuiWebApp → painel :8081   |   app Android → Yui API
```

**Supervisor:**
- Sobe o cérebro, espera o "pronto" e só então sobe o bot.
- Verifica a saúde por IPC a cada 15 s e religa o que travar, com espera crescente.
- Encerra os processos só pelo handle que ele mesmo abriu (nunca por PID).

**Cérebro:**
- Não importa nada do Discord. Isso é verificado por teste.
- É o único dono dos bancos `memory-*`.
- O bot usa a memória pela fachada. Se o cérebro cair, a conversa segue sem memória.

## 4. Bancos e memória

**Bancos e donos:**

| Banco | Dono | Conteúdo |
|---|---|---|
| `memory-personal.db` | cérebro | memória do dono, permanente |
| `memory-discord.db` | cérebro | memória de terceiros, expira 30 dias após a última interação (`MEMORY_RETENTION_DAYS`) |
| `memory-context.db` | cérebro | contexto por horas, público |
| `memory-context-personal.db` | cérebro | contexto por horas, pessoal |
| `core.db` | bot | dados de operação |
| `newswire.db` | bot | notícias |
| `gta-diario.db` | bot | GTA diário |
| `gta-semanal.db` | bot | GTA semanal |
| `social-youtube.db` | bot | YouTube |
| `social-twitch.db` | bot | Twitch |

**Esquema da memória:** tipos `fact`, `preference`, `project`, `decision`, `summary` e `note`, com campos de fonte, importância e expiração.
- A recuperação é por regex e `LIKE`.
- Não há memória semântica nem resumo automático.
- A continuidade (projetos e decisões) existe, mas está desligada (`YUI_CONTINUIDADE`).

**Estado em JSON, sem esquema nem migração:**
- `lembretes`
- `listas/`
- `planos`
- `monitores`
- `avisos-fila`
- `relatorio-matinal`
- dados de servidor em `src/data/`

**Histórico bruto:** `src/data/historico.txt` cresce sem limite e não entra no "apagar tudo".
- A correção já está pronta: 7 dias e limpeza no "apagar tudo".
- Ela está na worktree `painel`, aprovada mas ainda não publicada.

**Auditoria:** `logs/core-audit.jsonl`, encadeada por SHA-256, com rotação.

**Motor de banco:** padrão `sql.js` (banco inteiro em RAM e regravado a cada escrita). Existe a opção `node:sqlite` com WAL (`YUI_DB_NATIVE`). Cada banco tem um único processo dono, com trava.

### Backups (estado real)

1. **`C:\Yui-backup`:** 369 MB, cópias do código antes de cada atualização. Usado pelo rollback.
2. **Backup cifrado diário (`YuiBackup` → `scripts/backup-offsite.mjs`):**
   - Cifra XChaCha20-Poly1305.
   - Destino: um repositório **privado no GitHub**. O clone de trabalho fica em `C:\Yui-backup-offsite` (5,9 MB).
   - Guarda os últimos 30.
   - Tem `--verify` (teste de restauração).
   - A chave fica em `C:\Tools\backup`.
3. **Fora do backup:** lembretes, listas, planos, `newswire`, `gta-*`, `secrets/`, `.env` e `historico.txt`.
   - A correção de lembretes e listas também já está pronta na worktree `painel` e ainda não foi publicada.
4. **O Neon ainda não recebe nada.**
   - O caminho natural é um segundo destino para o mesmo pacote cifrado, que já está pronto.
   - O Neon receberia só arquivos cifrados, sem a chave.

## 5. Integrações e provedores de IA

**Roteamento:** o OmniRoute é o roteador principal e também um ponto único de falha (já houve travamentos de 70 a 96 s).

**Gateway próprio:** 7 provedores (groq, gemini, huggingface, openrouter, cloudflare, together, pollinations).

**Perfis de IA:** `conversa`, `rapido`, `pesquisa`, `raciocinio`, `privado` e `visao`.
- O perfil `privado` falha fechado.
- A escolha do perfil é feita por regras, sem IA.
- A IA local está pausada.

**Classificação de intenção:** é por código (pré-rotas por listas de palavras).
- Arquivos: `integrations/google/intencao.js`, `core/ai/searchIntent.js`, `cerebro/intencaoBusca.js`, `core/planos/pedido.js` e outros.
- **Esta é a origem do problema "calendário × agenda" das diretrizes.**

**Planos (`YUI_PLANOS`, `YUI_PLANOS_AUTO`):**
- São aprovação de passos fixos, só de leitura.
- Não há laço "observa → age" persistente nem retomada.

**Integrações:**
- Google Agenda e Tarefas, só leitura. O Gmail nunca.
- YouTube live (leitura em fluxo).
- Live dos amigos (etapa 1).
- BDS, Deezer/spotdl, Steam, clima, TTS/STT e motores GTA/Newswire/Twitch (com scraping via puppeteer).

## 6. Segurança

**Já existe:**
- Política em `src/core/security/`: `policyEngine`, `permissionMatrix`, `approvalManager`, `routeGuard`, `discordGuard` e `jobGuard`.
- Autenticação da API.
- Cofre DPAPI do painel.
- Auditoria encadeada.
- Tokens com ACL restrita a SYSTEM e Administradores.

**Problemas:**
- O `policyEngine` está em **`observe`** por padrão: só registra, não bloqueia. O modo do `.env` de produção ainda vai ser conferido.
- O `guardToolCall` cobre poucas das 21 ferramentas internas.
- As aprovações existem nos planos e no agente do app, mas não no Discord em geral.
- No Windows Home não há Sandbox nem Hyper-V. Isso limita o isolamento do "desenvolvimento autônomo em ambiente isolado" no próprio ASUS.
- O SMB está aberto. O Windows Update está parado.

## 7. Lacunas em relação às diretrizes e à ordem de trabalho

| Requisito | Situação |
|---|---|
| Compreensão natural de intenção (sem palavras-chave) | **Ausente.** Pré-rotas por listas |
| Continuidade contextual entre mensagens | **Parcial.** Contexto por horas; sem estado de "assunto em curso" |
| Ciclo objetivo → plano → execução → verificação | **Parcial.** Planos de leitura com aprovação; sem laço multi-passo |
| Autonomia contínua (retomar, monitorar pendências) | **Ausente.** Proatividade por cron fixo; monitores desligados; só pesquisa retomável |
| Fila com prioridade, urgência e dependências | **Ausente** |
| Separação inteligência × política × execução | **Existe, mas não validada.** Política em `observe` |
| Confirmação ligada a operação, alvo e escopo | **Parcial.** Só nos planos e no agente do app |
| Conteúdo externo não vira instrução | **Parcial.** Planos marcam o resultado; não há teste sistemático de injeção |
| Memória episódica, semântica, procedural, preferências, decisões, projetos, estado | **Parcial.** Tipos existem; sem semântica, procedural nem resumo |
| Retenção: dono permanente, terceiros 30 dias | **Implementado** (memória). O `historico.txt` ainda não está coberto (correção pendente) |
| Independência de provedores e operação degradada | **Parcial.** Gateway e fallback existem; o OmniRoute é ponto único; sem circuit breaker |
| Modelos locais | **Existente e pausado.** Sem RAM para eles no ASUS |
| Monitoramento de RAM, CPU, disco e temperatura com gestão adaptativa | **Parcial.** Métricas e alerta de RAM; sem adiamento automático de tarefas |
| Desenvolvimento autônomo isolado; produção só com autorização | **Parcial.** `src/core/dev/*` (`YUI_DEV`); Windows Home sem sandbox |
| Backup no Neon (cifrado, verificado, com restauração testada) | **Parcial.** Backup cifrado existe para o GitHub; Neon ausente; cobertura incompleta |
| Inteligência compartilhada entre interfaces | **Parcial.** O cérebro é central, mas o `llmHandler` do bot ainda tem lógica própria |

## 7A. Critérios de aceitação da spec v2.0 (§11) × estado atual

| Critério | Estado hoje |
|---|---|
| Continuidade de tarefas autorizadas na ausência do dono | Ausente (só pesquisa retomável e lembretes) |
| Degradação controlada se o ASUS ou o Neon cair | Parcial: sem IA, a conversa segue sem memória. **Com o ASUS fora, a Yui para** (ver contradição C2) |
| Separação e sincronização de memória entre interfaces | Parcial: o cérebro é central; o histórico do bot é separado |
| Isolamento dono × outros usuários | Implementado (bancos separados por audiência, política de audiência) |
| Expiração de 30 dias para terceiros | Implementado na memória; falta o `historico.txt` |
| Memória permanente do dono | Implementado |
| Bloqueio efetivo de ações não autorizadas | Parcial: política em `observe` |
| Desenvolvimento isolado sem integração automática | Parcial: `YUI_DEV`; Windows Home sem sandbox |
| Seleção e contingência de modelos locais e nuvem | Parcial: só nuvem; local pausado |
| Cache offline e sincronização posterior | Ausente |
| Registros proporcionais ao impacto, com evidências | Parcial: auditoria encadeada; sem registro de objetivo, plano e evidência por tarefa |
| Tratamento de conflitos de conhecimento | Ausente (a memória não tem origem, confiança nem histórico de validação) |
| Notificações agrupadas com destaque de exceções | Parcial: há a fila de avisos (`YUI_AVISOS_FILTRO=observar`) |
| Verificação de resultado por critério de cada tarefa | Ausente fora dos testes de desenvolvimento |

**Classes de ação da spec (§8):**
- A classe 1 (leitura) já está mapeada nos planos.
- As classes 2 a 7 ainda não existem como matriz única.
- `permissionMatrix.js` e `docs/historico/MATRIZ_DE_PERMISSOES.md` são o ponto de partida.

## 7B. Contradições a registrar (regra 8 do questionário: não escolher em silêncio)

- **C1. Pergunta 4 e §7 da spec × chat posterior.**
  - A spec diz que "parte do núcleo também deverá operar no Neon".
  - A decisão posterior, no chat com a Liz, diz: 100% no ASUS e o Neon só como backup.
  - Considero valendo a decisão mais recente, mas a spec precisa de uma revisão formal.
- **C2. Critério "degradação controlada quando o ASUS ou o Neon estiver indisponível" × ASUS único.**
  - Sem o ASUS não há Yui.
  - Proposta: o critério passa a ser "a queda do Neon não afeta a operação; a queda do ASUS tem recuperação documentada pelo backup, com um tempo-alvo a definir".
- **C3. Windows 10 Pro (informado) × Windows 10 Home Single Language (medido).**
- **C4. Pergunta 28 (cache offline) com núcleo único.**
  - Proposta: o cache offline fica nos clientes (app Android e desktop), com a fila sincronizada com o ASUS.
  - Não se trata de uma réplica no Neon.
- **C5. Celular principal: S20 FE (spec) × A51 (aparelho usado nos testes atuais).** Confirmar.

## 8. Riscos técnicos, por prioridade

1. **RAM de 4 GB em HDD.** Não comporta IA local, nem mais processos, nem classificador local. Toda a inteligência nova tem de ser leve e usar a nuvem. Um upgrade para 8 GB (2º slot, DDR3L) e um SSD barato mudariam muito o cenário. A decisão é do dono.
2. **Windows 10 Home fora do suporte, com o Windows Update parado.** Risco de segurança permanente para um servidor ligado 24 h.
3. **OmniRoute como ponto único de falha.**
4. **Política em modo `observe`.** Autonomia maior exige `enforce` antes.
5. **`llmHandler.js` monolítico.** Alto risco de regressão em qualquer mudança da inteligência.
6. **Estado espalhado em JSON sem esquema e backup parcial.**
7. **Cerca de 76 scripts de teste fora do CI.** Podem estar quebrados sem ninguém notar.

## 9. Recomendações e sequência proposta (sem execução)

**Fase A, base (antes de qualquer autonomia):**
- Publicar os itens já prontos da worktree `painel`: backup de lembretes e listas, histórico de 7 dias, corte C2PA.
- Corrigir o bug do atualizador com o `npm notice`.
- Levar o backup cifrado também para o Neon (segundo destino) e testar a restauração.
- Conferir o modo da política em produção.
- Reativar o Windows Update ou decidir sobre o ESU.

**Fase B, compreensão natural em modo observação:**
- Usar a IA da nuvem pelo gerente atual (sem criar outro AI Manager).
- Classificar a intenção ao lado das pré-rotas e só registrar a comparação, sem executar nada.
- Montar uma bateria de frases (variações, negações, citações, injeção) e medir acertos, latência e custo.

**Fase C, ativação gradual:**
- Primeiro as consultas de leitura (agenda, tarefas, lembretes), com a política em `enforce` para elas.
- Depois a continuidade de assunto.

**Fase D, orquestrador:**
- Tarefas persistentes (fila em SQLite nativo com WAL) com prioridade, dependências e retomada, reaproveitando os planos.

**Fase E, escrita e autonomia maior:**
- Só depois de A a D, com a matriz de confirmações aprovada.

**Antes de escrever os documentos 01 a 07:**
- Receber a spec v2.0.
- Decidir os pontos da seção 10.

## 10. Pontos que exigem decisão do proprietário

1. **Windows:** confirmar que é Home e não Pro. Isso muda o plano de isolamento e de atualizações. Vale ESU, upgrade para Pro ou outra saída?
2. **Hardware:** fazer o upgrade de RAM (8 GB) e trocar por um SSD no ASUS?
3. **Backup:** manter o GitHub privado como cópia fora de casa além do Neon, ou passar a usar só o Neon?
4. **OmniRoute:** onde roda hoje e se continua como roteador principal.
5. **Prioridade:** a Fase A vem antes do restante da Inteligência?
