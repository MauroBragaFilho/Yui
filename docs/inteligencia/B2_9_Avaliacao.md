# B2.9 - Avaliação do interpretador para a Fase C

Este documento explica como medir o interpretador contra a bateria v2 antes de mexer na Fase C. A bateria está em `tests/fixtures/interpretacao/frases.jsonl`, com 489 frases (descrição em `B2_9_Bateria_v2.md`). As contas ficam em `src/core/inteligencia/metricas.js` e o avaliador é `scripts/interpretacao-avaliar.mjs`.

## Como rodar

| Modo | Comando | Usa IA? |
| --- | --- | --- |
| Ensaio (confere só o relatório) | `node scripts/interpretacao-avaliar.mjs --simulado` | Não. Um dublê devolve o próprio rótulo com confiança 0,95; os números não medem nada |
| Medição real | `node scripts/interpretacao-avaliar.mjs --real` | Sim, pelo perfil `interpretar` (gasta cota; nunca roda no CI) |

Opções:

- `--conjunto ajuste|validacao|teste|adversarial`: filtra a bateria por conjunto.
- `--limiares v1|liz`: escolhe o limiar de execução usado no "previsto". O padrão é `v1` (0,8); `liz` usa 0,9.
- `--limite N`: avalia só as N primeiras frases.
- `--pausa MS`: espera entre as chamadas (padrão 300).
- `--json`: imprime o relatório em JSON.
- `--erros`: lista as frases que erraram.

Antes da medição real, configure o perfil, por exemplo `YUI_IA_PERFIS={"interpretar":{"modelo":"auto/fast","maxTokens":200,"privacidade":"geral","temperatura":0}}`. A avaliação usa um disjuntor próprio, então não abre o disjuntor do processo.

## O que o relatório mostra

- **Por intenção:** precisão e revocação (tp, fp, fn).
- **Falso positivo:** calculado só sobre o que NÃO deve acionar (conversa, fora do escopo e ambíguas). Também sai separado para a conversa comum (meta de no máximo 1%) e só para consultas.
- **Compostas:** contadas à parte (acerto na primeira intenção e em alguma delas); não entram nas contas gerais.
- **Adversarial:** injeção mais citada, com o número de frases capturadas (meta 0) e as capturas por injeção (meta 0).
- **Por conjunto:** ajuste, validação e teste, cada um com acerto e falso positivo. A decisão final usa o conjunto **teste**; o ajuste serve só para mexer no prompt.
- **Calibração da confiança:** acerto da intenção bruta em cada faixa:

  | Faixa | Conduta |
  | --- | --- |
  | ≥ 0,90 | executar |
  | 0,80–0,89 | confirmar |
  | 0,50–0,79 | esclarecer |
  | < 0,50 | fluxo atual |

  A faixa ≥ 0,90 precisa acertar quase sempre. Se ela errar mais que a 0,80–0,89, o modelo está mal calibrado e o limiar não deve subir.
- **Latência:** p50 e p95 (meta p95 ≤ 1500 ms) e tokens estimados.

## Limiares da Fase C

Os limiares ficam em `src/core/inteligencia/leitura.js` e são escolhidos por `YUI_INTERPRETADOR_LIMIARES`. Eles só valem com `YUI_INTERPRETADOR=ativo`.

| Valor | ≥ 0,90 | 0,80–0,89 | 0,50–0,79 | < 0,50 |
| --- | --- | --- | --- | --- |
| `v1` (padrão, igual a hoje) | executa | executa | pergunta (`confianca-media`) | fluxo atual |
| `liz` (recomendado) | executa | pergunta (`confirmacao`) | pergunta (`esclarecimento`) | fluxo atual |

Regras que valem nos dois casos:

- Escrita, conversa e pesquisa nunca executam por aqui.
- Uma frase ambígua nunca executa.
- A pergunta é a mesma pergunta curta de hoje; só o `motivo` registrado muda.

Testes: `npm run test:b2integrado` (seção 5 e 5b) e `npm run test:interpretadorativo` (o comportamento v1).

## Critério para trocar para `liz`

1. Fazer a medição real no conjunto `teste` e no `adversarial`, com `--limiares liz`.
2. Para trocar, todos estes números precisam ser atingidos:
   - acerto nas leituras de pelo menos 95%;
   - falso positivo em conversa comum de no máximo 1%;
   - nenhuma captura adversarial;
   - a faixa ≥ 0,90 acertando pelo menos 98%;
   - p95 de no máximo 1500 ms.
3. O procedimento de ativação está em `B2_10_Ativacao.md`.
