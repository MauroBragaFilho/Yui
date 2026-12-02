# Base de conhecimento da Yui

A Yui lê esta pasta para saber de verdade sobre **jogos, carros ou qualquer outro assunto** que você colocar aqui. Ela usa isso em **todas as conversas**: menção, DM, call, app, Desktop e `/yui`.

- Ela reconhece o assunto da pergunta. Podem ser dois ao mesmo tempo, como em "melhor carro no GTA".
- Ela leva ao modelo **só os trechos dos guias que respondem**, nunca os arquivos inteiros.
- A resposta não mostra a fonte. Se perguntarem de onde veio a informação, a Yui diz que foi do guia dela.

O código está em `src/utils/knowledgeBase.js`. O plano está em `docs/inteligencia/rascunhos/PLANO_CONHECIMENTO_JOGOS_2026-12-02.md`.

## Uma pasta por assunto

```
knowledge/
  _geral/_jogo.md      regras de jogos em geral (vale quando a pergunta é de jogo, mas de nenhum assunto com pasta)
  gta-online/
    _jogo.md           nome, apelidos e regras curtas do assunto
    iniciante.md       os guias
    dinheiro.md
  carros/              (exemplo de outro assunto)
    _assunto.md
    manutencao.md
```

**Assunto novo:** é só criar a pasta e soltar os guias `.md` ou `.txt`.
- O arquivo de cabeçalho é opcional e pode se chamar `_jogo.md` ou `_assunto.md`, tanto faz.
- Sem ele, o nome da pasta vira o apelido do assunto.
- Os carros de um jogo ficam dentro da pasta do jogo, por exemplo `gta-online/carros.md`.
- Carros de verdade ficam numa pasta própria, `carros/`.

O cabeçalho fica entre linhas `---`:

```
---
assunto: Carros
apelidos: carro, carros, automovel
termos: motor, pneu, oleo, cambio
sinonimos: oleo = lubrificante; pneu = roda
atualizado: 2026-12-02
---
Regras curtas para responder sobre este assunto (no máximo uns 1.500 caracteres).
```

| Campo | Para que serve |
|---|---|
| `assunto` (ou `jogo`) | O nome do assunto. |
| `apelidos` | Um só na pergunta basta para reconhecer o assunto. |
| `termos` | Palavras do assunto. Para reconhecer o assunto, precisam aparecer duas diferentes na mesma pergunta, porque palavras como "golpe" ou "motor" também aparecem fora do assunto. Na escolha dos trechos, os termos e os apelidos pesam 2,5 vezes mais que as outras palavras. |
| `sinonimos` | Palavras iguais para a busca, em grupos separados por `;`. Uma palavra comum que a busca ignora, como "mais", volta a contar quando está num grupo (`maior = maiores = mais`). |
| `atualizado` | A data das regras. |

## Os guias

- Escreva com títulos `##`: cada seção vira um pedaço que a Yui pode escolher. Seção muito grande é cortada nos `###`.
- Tabela fica dentro da seção dela.
- Uma seção chamada "Fontes de referência" nunca vai ao modelo.
- No começo do guia pode ter um cabeçalho com `titulo:` e `atualizado: AAAA-MM-DD`. Com a data, a Yui avisa que um valor pode ter mudado.
- Não ponha bônus da semana aqui: o dado ao vivo (semanal e diário do GTA) vem do sistema e sempre vence o guia.
- Só conhecimento público. Nada pessoal, nenhuma senha ou chave: arquivo que parece ter chave fica de fora.

**Limites:**
- arquivo de até 1 MB;
- pedaço de até 1.500 caracteres;
- no máximo 4 trechos por resposta, somando até 4.000 caracteres;
- na call, 2 trechos.

Arquivo novo ou alterado entra em até 1 minuto, sem reiniciar.

## Mais de uma pasta

O `AI_KNOWLEDGE_DIR` aceita várias pastas, separadas como no PATH: `;` no Windows e `:` no Linux. Por exemplo, esta pasta mais a `conhecimento/` do servidor de arquivos, onde chegam os envios do Yui Desktop. O mesmo assunto nas duas pastas vira um só.
