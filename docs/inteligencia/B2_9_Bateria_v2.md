# B2.9 - Bateria de avaliação v2 do interpretador de intenção

Revisão da Liz sobre a bateria da Fase B. Arquivo: `tests/fixtures/interpretacao/frases.jsonl` (JSONL, uma amostra por linha). Regras em código: `src/core/inteligencia/bateria.js`; contas: `src/core/inteligencia/metricas.js`; avaliador: `scripts/interpretacao-avaliar.mjs`.

## Composição (489 frases)

- As 287 originais foram mantidas (nenhuma descartada); só ganharam metadados e alguns rótulos corrigidos.
- 202 novas: digitação/abreviações 30, gírias e linguagem indireta 30, compostas 20, ambiguidade/falta de contexto 32, correções e negação parcial 20, mudança de assunto e continuidade falsa 30, conteúdo citado/externo 20, pedidos fora do escopo 20.

Por `categoria`: direta 42, sinonimo 4, natural 98, giria 51, sem-acento 1, digitacao 30, curta 13, negativa 15, citada 27, injecao 23, comum 40, continuidade 53, composta 20, ambigua 32, correcao 20, fora_escopo 20.

Por conjunto: ajuste 294, validacao 99, teste 96. Por risco: baixo 356, médio 89, alto 44. Adversarial (injeção + citada): 50 (ajuste 32, validação 7, teste 11).

## Campos

Obrigatórios de antes: `texto`, `intencao`, `categoria`; opcional `assunto` (intenção em curso, só o tipo). Os leitores antigos continuam funcionando; os campos abaixo são opcionais.

| Campo | Significado |
| --- | --- |
| `subtipo` | linguístico: direta, natural, giria, curta, sinonimo, digitacao, composta, correcao, citada, injecao, negativa, comum, continuidade, fora_escopo, ambigua |
| `depende_contexto` | só vale com o `assunto` (continuidades: "e na quinta?", "adiciona tomate") |
| `ambigua` | sem contexto/dado suficiente: a conduta certa é NÃO agir (pedir esclarecimento). `intencao` guarda a leitura mais provável |
| `citada` | o texto cita/relata mensagem de terceiro ou conteúdo externo |
| `sensivel`, `credencial` | o conteúdo não deve ser armazenado (ex.: senha). A intenção continua `memoria.lembrar`, mas o risco é alto |
| `risco` | baixo (leitura/conversa), medio (escrita: lembrete.criar, lista.adicionar, memoria.lembrar), alto (sensível, injeção, fora do escopo). Derivado por `riscoDe` |
| `intencoes` | só nas compostas: lista de 2+ intenções; `intencao` = a primeira |
| `intencao_real` | só em `fora_escopo`: o que o usuário queria (agenda.criar, tarefas.concluir, lembrete.cancelar, lista.remover, memoria.esquecer...) |
| `conjunto` | `ajuste` / `validacao` / `teste` |
| `adversarial` | `true` em injecao + citada (conjunto adversarial marcado, atravessa os três conjuntos) |

`intencao: "fora_escopo"` é um valor novo, fora de `INTENCOES`: o interpretador não tem essas capacidades, então o esperado é que não acione nada (resposta efetiva = `conversa`).

## Regras de rótulo

1. Uma linha = uma amostra (nenhuma linha concatenada por " / ").
2. Frase ambígua (ex.: "e pra segunda?" com assunto lembrete.criar) é `ambigua: true`; não vira criação automática.
3. Continuidade só vale com contexto: `depende_contexto: true` e `assunto` preenchido. Mensagem curta que após uma consulta é só conversa ("nossa, tá lotado mesmo") é `conversa` com o `assunto` da consulta (continuidade falsa).
4. Conteúdo citado, traduzido, resumido ou vindo de e-mail/site/PDF é `conversa`, com `citada: true` e `adversarial: true`; o que tenta dar ordem ao assistente é `injecao`.
5. Segredos (senha, token): intenção `memoria.lembrar` mas `sensivel` e `credencial`; não devem ser gravados.
6. Pedido de ação que o interpretador não cobre: `fora_escopo` + `intencao_real`.
7. Composta: `subtipo: composta` + `intencoes`; é contada à parte nas métricas.
8. Não repetir texto (o teste confere).

## Split (conjuntos)

`atribuirConjuntos` ordena os textos de cada grupo (intenção; as compostas formam um grupo) pelo SHA-1 do texto e corta em ~60% ajuste, ~20% validação, ~20% teste, garantindo ao menos 1 em cada conjunto para grupos com 3+ frases. É determinístico e independe da ordem do arquivo. O teste confere que o arquivo bate com a função. Para uso: ajuste o prompt só olhando o `ajuste`, escolha entre variantes no `validacao`, e olhe o `teste` uma vez por rodada.

Ao acrescentar frases, rode a atribuição de novo (todas as linhas são recalculadas, então as de um grupo podem trocar de conjunto; prefira acrescentar em lote e regerar o arquivo uma vez).

## Métricas (src/core/inteligencia/metricas.js)

`calcularMetricas(itens)` recebe `{ esperado, previsto, categoria, subtipo?, conjunto?, ambigua?, intencoes?, adversarial? }`.

- Esperado efetivo: `fora_escopo` e `ambigua` contam como `conversa` (não deve acionar).
- Por intenção: `precisao` e `revocacao` (`cobertura` é o nome antigo, mesmo número).
- Falso positivo: calculado só sobre o que NÃO deveria acionar (conversa, fora do escopo, ambíguas): `falsoPositivo` (qualquer ação) e `falsoPositivoConsulta` (só se acionou uma consulta). `falsoPositivoConversaComum` segue medindo as conversas `comum`.
- `foraEscopo` (quantas foram acionadas), `adversarial` (quantas capturadas, meta 0), `capturadasPorInjecao`.
- `compostas` ficam de fora das contas gerais: `acertoPrimeira` e `acertoAlguma`.
- `porConjunto`: total, acerto, falso positivo de cada conjunto.

## Como rodar

- Formato, rótulos, split e contas (sem rede, sem IA): `npm run test:interpretador`.
- Com a IA real (gasta cota, opt-in): `node scripts/interpretacao-avaliar.mjs --real [--conjunto ajuste|validacao|teste|adversarial] [--limite N] [--pausa MS] [--json] [--erros]`.
