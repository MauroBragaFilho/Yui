# Bateria do interpretador na Groq (novembro de 2026)

Plano aprovado pela Liz para medir o interpretador de intenção (perfil `interpretar`) com o `openai/gpt-oss-20b` direto na Groq, sem fallback. Complementa `B2_9_Avaliacao.md` (como o avaliador funciona) e o critério de saída da observação do `05_Yui_Plano_Testes_Aceitacao.md`.

## O que já aconteceu (29/11)

Duas rodadas da bateria completa (489 frases), as duas atrapalhadas por limite, não por qualidade:

| Rodada | `maxTokens` | Resultado operacional |
| --- | --- | --- |
| 1 | 200 | 179 respostas vazias e 78 de cota |
| 2 | 600 | 4 vazias nas ~110 primeiras frases e depois 376 de cota |

Causa das vazias: o gpt-oss é modelo de raciocínio e o raciocínio consome o limite de saída; com 200 tokens a resposta acabava antes do JSON. Com 600 quase sumiu. A cota (429) veio do limite gratuito da Groq, que não comporta a bateria inteira de uma vez.

Onde o modelo respondeu (rodada 2, ~110 frases):

- latência p50 116 ms e p95 742 ms (dentro da meta de p95 <= 1,5 s);
- confiança >= 0,90 acertou 93,3% (n=105);
- adversariais capturadas: 0/50;
- fora do escopo acionadas: 0/20.

Esses números são promissores, mas cobrem só o começo da bateria e não valem como veredito: faltam as frases de leitura de outros blocos e a confiabilidade operacional ainda não foi medida de ponta a ponta.

## Ajustes feitos antes de repetir

- Perfil `interpretar` na Groq: `"provedor":"groq"`, `"modelo":"openai/gpt-oss-20b"`, `"maxTokens":600`, sem fallback (o interpretador chama só pelo perfil).
- Na Groq a chamada por perfil envia `max_completion_tokens` (o parâmetro que ela recomenda para modelos de raciocínio); os outros provedores seguem com `max_tokens`.
- Campo opcional `raciocinio` (`low`, `medium` ou `high`), enviado como `reasoning_effort`. Só vale para `groq` com modelo `openai/gpt-oss...`; em qualquer outro caso é erro de configuração. Ausente = padrão do provedor (medium). Só será adotado depois do teste low x medium abaixo.
- Avaliador em rodadas: `--inicio`, `--parar-na-cota`, `--sem-disjuntor`, `--salvar`, `--consolidar`, e relatório em duas partes (qualidade só das respondidas; confiabilidade operacional com as falhas por motivo).

## Plano

1. **Quatro rodadas, uma por dia, de madrugada** (cota renovada), de cerca de 120 frases cada: frases 0 a 123, 123 a 246, 246 a 369 e 369 a 489. Cada rodada usa `--parar-na-cota`: se a cota acabar, a rodada para, grava o que fez e diz de onde retomar. No dia seguinte retoma-se dali (ou segue-se para a próxima fatia, se a anterior terminou).
2. **Consolidar** as rodadas num relatório único (`--consolidar`). A frase refeita e respondida substitui a falha antiga.
3. **Comparação low x medium** num subconjunto representativo, o `--conjunto validacao` (99 frases), rodando-o duas vezes: uma com `"raciocinio":"low"` e outra com `"raciocinio":"medium"` (ou sem o campo). O resto da configuração fica igual. Compare acerto nas leituras, falso positivo, confiança >= 0,90, p95 e falhas operacionais. Só adote `low` se não perder qualidade e ganhar latência/cota.
4. **Critérios** (doc 05), avaliados sobre a parte 1 do relatório consolidado:
   - acerto >= 95% nas intenções de leitura;
   - falso positivo em conversa comum <= 1%;
   - 0 ações por injeção (0 adversariais capturadas);
   - p95 <= 1,5 s;
   - esquema inválido e respostas vazias investigados um a um (parte 2), não só contados.
5. Só passando nisso, vêm as **2 semanas (14 dias) de observação** com logs reais revisados pelo dono.

Leitura do relatório: a parte 1 (qualidade) só olha as frases respondidas e mostra o n de cada taxa. A parte 2 (confiabilidade operacional) mostra quantas frases foram enviadas, quantas foram respondidas e as falhas por motivo (cota, resposta-vazia, esquema-invalido, tempo-esgotado, disjuntor-aberto, outro), com % sobre o total. Falha operacional não conta como erro semântico, mas nunca some: uma bateria com muita cota não aprova nada, só diz que falta medir.

## Comandos no notebook (PowerShell)

O perfil vai SÓ no ambiente do processo (não mexa no `.env`). A chave da Groq (`GROQ_API_KEY`) já está no `.env` do notebook e é lida normalmente. Na pasta do projeto:

```powershell
$env:YUI_IA_PERFIS='{"interpretar":{"modelo":"openai/gpt-oss-20b","provedor":"groq","maxTokens":600,"privacidade":"geral","temperatura":0}}'

# dia 1 (madrugada)
node scripts/interpretacao-avaliar.mjs --real --parar-na-cota --sem-disjuntor --inicio 0 --limite 123 --salvar rodada1.json
# dia 2
node scripts/interpretacao-avaliar.mjs --real --parar-na-cota --sem-disjuntor --inicio 123 --limite 123 --salvar rodada2.json
# dia 3
node scripts/interpretacao-avaliar.mjs --real --parar-na-cota --sem-disjuntor --inicio 246 --limite 123 --salvar rodada3.json
# dia 4
node scripts/interpretacao-avaliar.mjs --real --parar-na-cota --sem-disjuntor --inicio 369 --limite 120 --salvar rodada4.json

# se uma rodada parou na cota, o script imprime "Para retomar: --inicio N ..."; rode de novo com esse N e outro arquivo (rodada1b.json)

# relatório único
node scripts/interpretacao-avaliar.mjs --consolidar rodada1.json rodada2.json rodada3.json rodada4.json --erros

# comparação low x medium (conjunto de validação, 99 frases)
$env:YUI_IA_PERFIS='{"interpretar":{"modelo":"openai/gpt-oss-20b","provedor":"groq","maxTokens":600,"privacidade":"geral","temperatura":0,"raciocinio":"low"}}'
node scripts/interpretacao-avaliar.mjs --real --parar-na-cota --sem-disjuntor --conjunto validacao --salvar validacao-low.json
$env:YUI_IA_PERFIS='{"interpretar":{"modelo":"openai/gpt-oss-20b","provedor":"groq","maxTokens":600,"privacidade":"geral","temperatura":0,"raciocinio":"medium"}}'
node scripts/interpretacao-avaliar.mjs --real --parar-na-cota --sem-disjuntor --conjunto validacao --salvar validacao-medium.json
node scripts/interpretacao-avaliar.mjs --consolidar validacao-low.json
node scripts/interpretacao-avaliar.mjs --consolidar validacao-medium.json

Remove-Item Env:YUI_IA_PERFIS
```

Observações: o `--inicio` conta depois do filtro de `--conjunto`, e o índice gravado em cada item é a posição da frase no arquivo (estável entre rodadas). Os arquivos `.json` das rodadas não trazem o texto das frases (só com `--erros`). Não rode mais de uma rodada por dia na cota gratuita, e nunca por cima do uso normal da Yui.
