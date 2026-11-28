# 08. Yui: roadmap da Inteligência (resumo)

**Atualizado em:** 28/11/2026. O detalhe de cada fase está no doc 06; os critérios de aceitação estão no doc 05.

## Lista

1. **Fase A: base.** Estabilidade, backup (GitHub + Neon), reserva fria e CI completo.
2. **Fase B: interpretador em observação.** A IA lê os pedidos do dono e só registra.
3. **Fase C: leituras pelo interpretador.** Agenda, tarefas, lembretes, listas e memória entendidos por significado, mais o assunto em curso.
4. **Fase D: ações locais com confirmação.** Criar e alterar lembretes, listas e notas pelo interpretador, com desfazer e confirmação ligada ao alvo.
5. **Fase E: tarefas contínuas.** Fila persistente, prioridade, retomada e trabalho em segundo plano.
6. **Fase F: memória estendida.** Origem, confiança, conflitos, hipóteses, procedimentos e avisos agrupados.
7. **Fase G: desenvolvimento isolado.** Propostas de melhoria testadas no Neon, entregues com diff, testes e reversão.
8. **Fase H: clientes com cache offline.** App Android e desktop com fila offline e sincronização.
9. **Fase 4 (Google com escrita).** Criar eventos e tarefas no Google, sempre com confirmação. Esta é a numeração do roadmap antigo; o encaixe proposto é junto da Fase D.

## O que muda em cada parte

| Fase | Estado | O que é alterado na Yui | O que você percebe | Depende de |
|---|---|---|---|---|
| **A** | quase pronta | backup de lembretes, listas e planos; histórico de 7 dias; atualizador corrigido; scripts e tarefa do Neon; reserva fria; testes antigos de volta ao CI | backup mais completo; a Yui volta em ~5 min se o notebook morrer | — |
| **B** | observando desde 28/11 | perfil de IA `interpretar`, `src/core/inteligencia/*`, disjuntor de provedor, registro `logs/interpretacao.jsonl`, relatório | nada muda nas respostas | A; Neon ligado (o OmniRoute roda nele) |
| **C** | a fazer | o interpretador passa a **decidir** as consultas de leitura; as listas de palavras viram reserva; assunto em curso; política `enforce` na classe 1 | "veja meu calendário", "e na quinta?", "tô livre sexta à tarde?" funcionam | B com as metas cumpridas (~2 semanas) |
| **D** | a fazer | criar e alterar lembretes, listas e notas pelo interpretador; pergunta o dado faltante; desfazer; confirmação vinculada; `enforce` até a classe 4 | "me lembra de pagar a conta" pergunta "quando?"; frases livres viram ações; pede "confirma?" quando é sério | C |
| **4** | a fazer (precisa do seu OK) | nova autorização do Google com escrita na agenda e nas tarefas; ferramenta "criar evento" na classe 4 (confirmação a cada evento) | "coloca na agenda" cria o evento no Google Agenda | D |
| **E** | a fazer | `tarefas.db` (SQLite nativo), fila com prioridade, estados, retomada, limites de recursos; os planos atuais migram para cá | "precisamos terminar o projeto X" vira um trabalho que ela acompanha sozinha e relata | D |
| **F** | a fazer | colunas novas na memória (origem, confiança, classe), tabela de conflitos, hipóteses propostas, procedimentos; avisos agrupados | ela pergunta quando duas informações se contradizem; menos notificações repetidas | E |
| **G** | a fazer | área isolada no Neon (worktree + usuário sem privilégio); propostas com diff, testes e reversão | ela sugere melhorias prontas para você aprovar | E; Neon livre (sem jogo, live ou edição) |
| **H** | a fazer | cache cifrado e fila offline no app Android e no desktop; sincronização com conflitos | o app funciona sem internet e sincroniza depois | D; prioridades Painel → Desktop → Mobile |

**Regras que valem em todas as fases:**
- nada é publicado durante uma live;
- cada fase começa com o seu OK;
- nenhuma fase amplia permissões sozinha.
