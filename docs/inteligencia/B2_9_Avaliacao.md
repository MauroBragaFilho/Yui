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
- `--limite N`: avalia só N frases (a partir de `--inicio`, se houver).
- `--inicio N`: pula as N primeiras frases (depois do filtro de `--conjunto`); com `--limite` fatia a bateria em rodadas (0-120, 120-240...).
- `--parar-na-cota`: na primeira falha por cota, para a rodada e imprime de onde retomar (`--inicio <n>`); a frase que bateu na cota não entra na rodada.
- `--sem-disjuntor`: usa um disjuntor que nunca abre, para uma falha não derrubar as seguintes em cascata.
- `--salvar arquivo.json`: grava os itens avaliados (índice da frase no arquivo, esperado, previsto, confiança, motivo da falha, latência, tokens estimados), sem o texto da frase (o texto só entra com `--erros`).
- `--consolidar a.json b.json ...`: não chama IA; junta rodadas salvas (a mesma frase refeita e respondida substitui a falha) e gera o relatório único.
- `--pausa MS`: espera entre as chamadas (padrão 300).
- `--json`: imprime o relatório em JSON.
- `--erros`: lista as frases que erraram.

Antes da medição real, configure o perfil, por exemplo `YUI_IA_PERFIS={"interpretar":{"modelo":"auto/fast","maxTokens":200,"privacidade":"geral","temperatura":0}}`. A avaliação usa um disjuntor próprio, então não abre o disjuntor do processo.

## Bateria em rodadas

A cota gratuita não cobre as 489 frases de uma vez. Rode em fatias, salvando cada uma, e consolide no fim. O plano e os comandos da bateria na Groq estão em `BATERIA_GROQ_2026-11.md`.

```
node scripts/interpretacao-avaliar.mjs --real --parar-na-cota --sem-disjuntor --inicio 0 --limite 120 --salvar rodada1.json
node scripts/interpretacao-avaliar.mjs --consolidar rodada1.json rodada2.json rodada3.json rodada4.json
```

O relatório vem em duas partes. A **qualidade** só olha as frases respondidas (cada taxa mostra o seu n). A **confiabilidade operacional** conta todas as frases enviadas, quantas foram respondidas e as falhas por motivo (cota, resposta-vazia, esquema-invalido, tempo-esgotado, disjuntor-aberto, outro) com % sobre o total. Falha operacional não entra como erro semântico, mas nunca some do relatório.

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
