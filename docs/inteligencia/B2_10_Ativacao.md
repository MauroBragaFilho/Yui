# B2.10 - Ativação controlada das leituras (preparo; NADA está ligado)

Este documento é só o roteiro. Nenhuma chave foi mudada em produção, e cada passo depende do OK do Braga. A Liz revisa os critérios.

## Chaves envolvidas (todas com padrão seguro)

| Chave | Padrão | Papel na ativação |
| --- | --- | --- |
| `YUI_INTERPRETADOR` | `off` | `observar` coleta dados sem agir; `ativo` executa as leituras |
| `YUI_INTERPRETADOR_LIMIARES` | `v1` | `liz` aplica os limiares 0,90 / 0,80 / 0,50 |
| `YUI_INTERPRETADOR_POR_HORA` | `120` | Teto de chamadas de IA por hora |
| `YUI_FACHADA` | `off` | `sombra` registra as decisões da fachada; `ativo` passa as ferramentas de risco pelo Security |
| `YUI_POLICY_ENFORCE_CLASSES` | vazio | Classes em que a matriz é imposta (por exemplo `3,4`) |
| `YUI_AUDIT_HMAC` | `off` | HMAC nas linhas da auditoria |

## Etapas

1. **Observar (1 semana).**
   - Ligar: `YUI_INTERPRETADOR=observar` e `YUI_FACHADA=sombra`.
   - Ver: `npm run interpretacao:relatorio`, `logs/interpretacao.jsonl` e `logs/fachada.jsonl`.
   - Critério para avançar: concordância com as pré-rotas estável, nenhum erro de esquema recorrente, p95 de no máximo 1500 ms e disjuntor raramente aberto.
2. **Medir offline.**
   - Rodar `node scripts/interpretacao-avaliar.mjs --real --conjunto teste --limiares liz` e o mesmo com `--conjunto adversarial`.
   - Critérios: os mesmos de `B2_9_Avaliacao.md`.
3. **Ativar só as leituras, só para o dono.**
   - Ligar: `YUI_INTERPRETADOR=ativo` e `YUI_INTERPRETADOR_LIMIARES=liz`.
   - O escopo já está limitado no código: mensagens pessoais do dono (DM, painel e app), sem voz e sem terceiros, apenas intenções de leitura.
   - Acompanhar por 3 dias: as ações `executou-leitura`, `perguntou` e `fluxo-atual` e as reclamações do dono.
4. **Fachada ativa (opcional e separado).**
   - Só depois de pelo menos uma semana de sombra sem negações inesperadas.
   - Ligar: `YUI_FACHADA=ativo`.
   - Atenção: vira mais rígida (ver os riscos da B2.4). Testar antes com o dono, ferramenta por ferramenta.

## Critérios de reversão (qualquer um basta)

- Uma leitura executada que o dono não pediu (falso positivo real).
- Uma escrita ou ação executada pelo interpretador (não deveria ser possível; é um bug grave).
- p95 do turno piorou de forma perceptível, ou o disjuntor abre com frequência.
- Recusas novas da fachada em pedidos legítimos.

## Como reverter

Basta voltar a chave e reiniciar a Yui. Não há migração de dados.

| Situação | Ação |
| --- | --- |
| Problema no interpretador | `YUI_INTERPRETADOR=observar` (ou `off`) |
| Só os limiares | `YUI_INTERPRETADOR_LIMIARES=v1` |
| Problema na fachada | `YUI_FACHADA=sombra` (ou `off`) |
| Classes impostas | `YUI_POLICY_ENFORCE_CLASSES` vazio |

Os registros em `logs/` ficam para análise e não contêm texto bruto, só hash. A exceção é com `YUI_INTERPRETADOR_TEXTO=true`.
