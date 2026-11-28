# Proposta: organizar a documentação da Yui (28/11/2026)

Nada foi movido ainda. Depois do OK do Braga: `git mv` nos rastreados, `mv` + `git add` nos não rastreados, links e referências em código/testes atualizados, `npm run test:docssync` e suíte com trava. Nada é apagado. `sources/` e `docs/content_pt/` ficam como estão.

Legenda do estado: **V** vigente · **H** histórico (registro do que foi feito) · **S** superado (por qual).
"NR" = ainda não rastreado pelo git.

## Estrutura proposta

```
README.md, README_TESTES.md, AGENTS.md   (ficam na raiz)
docs/
  README.md          índice: um link e uma linha por documento
  content_pt/        (não mexer: docs de uso, verificados por teste)
  guias/             como fazer / o que o dono precisa fazer
  arquitetura/       como a Yui é e regras de comportamento
  inteligencia/      (já existe: 01–07)
  fases/             planos e desenhos ainda em andamento
  relatorios/        relatórios de etapa, auditorias, diagnósticos (H)
  historico/         superados e assuntos encerrados (GTA, Jarvis, R07…)
```

## Inventário e destino

### Raiz
| Arquivo | Assunto | Estado | Destino |
|---|---|---|---|
| README.md | apresentação | V | fica |
| README_TESTES.md | testes | V | fica |
| AGENTS.md | contexto ChatGPT | V | fica |
| docs/historico/ARQUITETURA_ATUAL.md | arquitetura em 05/11 | S por docs/inteligencia/ + Yui_Diagnostico_Tecnico_Atual | historico/ |
| docs/historico/ARQUITETURA_PROPOSTA.md | proposta 05/11 | S por PROPOSTA_CEREBRO_UNICO / PLANO_YUI_PERSONAL_AI | historico/ |
| docs/historico/AUDITORIA_TECNICA.md | auditoria 10/11 | S por AUDITORIA_FASE0 (25/11) | historico/ |
| docs/historico/GAPS_E_DEBITOS_TECNICOS.md | débitos 10/11 | S por Yui_Diagnostico_Tecnico_Atual | historico/ |
| docs/historico/MATRIZ_DE_PERMISSOES.md | autonomia (proposta) | S por ESPECIFICACAO_MOTOR_POLITICAS_FASE1 | historico/ |
| docs/historico/ROADMAP_EVOLUCAO.md | roadmap 10/11 | S por PLANO_YUI_PERSONAL_AI / HUB_PLANO_PROXIMAS_METAS | historico/ |
| docs/historico/PROVEDORES_IA_GRATUITOS.md | provedores IA | H (hoje tudo via OmniRoute) | historico/ |
| docs/historico/INTEGRACAO_MOTORES_GTA.md | GTA Online | H | historico/ |
| docs/historico/RESUMO_INTEGRACAO.md | GTA Online | H | historico/ |
| PLANO_FLUXO_LIVE.md | citado na tarefa, **não existe** no main hoje | — | — |

### docs/ — guias/
| Arquivo | Estado |
|---|---|
| GUIA_COMPORTAMENTO_YUI.md (NR) | V (rascunho p/ validar) → talvez arquitetura/ |
| GUIA_CONTAS_E_CHAVES_PENDENTES.md (NR) | V |
| GUIA_GOOGLE_CONSOLE.md (NR, PRIVADO) | V — conferir se deve ser rastreado |
| GUIA_YOUTUBE_LIVE.md | V |
| PROCEDIMENTO_MIGRACAO_BANCO_NATIVO.md (NR) | V |
| CONTEXTO_YUI.md (NR) | V |

### docs/ — arquitetura/
| Arquivo | Estado |
|---|---|
| Yui_Diagnostico_Tecnico_Atual.md (NR) | V (retrato atual) |
| PROPOSTA_CEREBRO_UNICO_YUI.md (NR) | V (base implementada) |
| ESPECIFICACAO_MOTOR_POLITICAS_FASE1.md | V |
| ETAPA3_DONOS_E_CONTRATO.md (NR) | V (contrato cérebro↔bot) |
| CANAIS_NOVOS.md (NR) | V |
| PAINEL_FASE0_MATRIZ.md (NR) | V (contrato do painel) |

### docs/ — fases/ (planos em andamento)
| Arquivo | Estado |
|---|---|
| PLANO_YUI_PERSONAL_AI.md (NR) | V (plano mestre) |
| HUB_PLANO_PROXIMAS_METAS.md (NR) | V |
| DESENHO_FASE1/3/4_YUI_PERSONAL_AI.md (NR) | V (rascunhos) |
| DESENHO_PAINEL_APROVACAO_E_GOOGLE.md | V |
| PLANO_LACUNAS_PAINEL.md + _CORRECOES.md | V |
| PROPOSTA_YUI_LIVE_AMIGOS.md (NR) | V (etapas 2 e 3 abertas) |
| PLANO_TECNICO_LIVE_AMIGOS_ETAPA1.md (NR) | H após 1e08488 → relatorios/ ou fica junto da proposta |

### docs/ — relatorios/ (registro)
RELATORIO_ETAPA1…19 (NR, 17–19/11), RELATORIO_PLANO_LACUNAS_PAINEL, RELATORIO_VALIDACAO_CONVERSA (06/11), PAINEL_FASE1_RELATORIO (NR), LIVE_AMIGOS_ETAPA1_RELATORIO (NR), AUDITORIA_FASE0_YUI_PERSONAL_AI (NR) + pasta auditoria-fase0/ (NR), AUDITORIA_FASE1, EVIDENCIA_ENFORCE, DIAGNOSTICO_REDDIT_403, DIAGNOSTICO_TAREFAS_AGENDADAS, LEVANTAMENTO_LACUNAS_PAINEL, LEVANTAMENTO_YUI_NO_NEON (NR), MEDICAO_GPU_NOTEBOOK (NR), ANALISE_COMPARATIVA_CEREBRO_YUI (NR; Mastra descartado). Todos **H**.

### docs/ — historico/ (superados)
| Arquivo | Superado por |
|---|---|
| PLANO_ASSISTENTE_PESSOAL.md (16/11) | PLANO_YUI_PERSONAL_AI |
| PROPOSTA_FASES_YUI_UNIFICADA.md (11/11) | PLANO_YUI_PERSONAL_AI |
| PLANO_ATIVACAO_ENFORCE.md | executado (EVIDENCIA_ENFORCE) |
| PLANO_ATIVACAO_DOIS_PROCESSOS.md (NR) | executado (etapas 3–4) |
| PLANO_IMPLEMENTACAO_PROXIMAS_METAS.md (NR, 22/11) | HUB_PLANO_PROXIMAS_METAS |
| PLANO_TECNICO_SONNET.md, PLANO_UM_DIA.md (NR, 22/11) | executados |
| PREPARO_ITEM_7.md (NR) | pausado (voz/IA local adiadas) |
| HUB_ATUALIZACAO_YUI.md (sem título) | HUB_PLANO_PROXIMAS_METAS |
| PROPOSTA_GITIGNORE_R07.md, ROTEIRO_DADOS_RUNTIME_GIT_R07.md | R07 concluída |

### Ficam
docs/README.md (reescrito como índice), docs/content_pt/, docs/inteligencia/ (01–07), esta proposta (vai para historico/ depois).

## Riscos / a fazer na movimentação
- Referências em código e scripts (ex.: `scripts/validar-enforce.mjs`, `scripts/soak-dois-processos.mjs`, `scripts/youtube-autorizar.mjs`, `src/adaptadores/youtube/*`, `src/cerebro/comentario.js` citam docs) → atualizar caminhos; `scripts/youtube-autorizar.mjs` está modificado por outra sessão: só tocar no caminho do doc, ou deixar para depois.
- Não mexer em `src/reminders/assistant.js` / `tests/test-reminders.js`.
- Os NR entram no git no mesmo commit da mudança (conferir antes se o GUIA_GOOGLE_CONSOLE "PRIVADO" tem segredo).
