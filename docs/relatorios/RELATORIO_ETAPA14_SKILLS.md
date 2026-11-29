# Relatório da etapa 14, item 4a: carregador de skills no padrão aberto (agentskills.io)

> 19/11/2026. Documento PRIVADO (não vai para o GitHub). Pronto e testado **localmente**, **desligado por padrão** (`YUI_SKILLS=false`). Nada foi commitado, nada foi para a produção; o `.env` real, os bancos reais, `C:\Yui`, `C:\Tools`, o notebook, `secrets/` e `sources/` não foram tocados.

## 1. O que foi construído

Segundo a especificação lida em https://agentskills.io/specification: uma skill é uma PASTA com `SKILL.md` (cabeçalho YAML entre `---` e corpo em Markdown); o `name` é igual ao nome da pasta; campos `name`, `description`, `license`, `compatibility`, `metadata`, `allowed-tools`; pastas opcionais `scripts/`, `references/`, `assets/`; revelação progressiva (só nome e descrição no catálogo; o corpo só no uso; `references/` sob demanda).

**A decisão de segurança da Yui, que a especificação não traz: NUNCA executar nada de uma skill.** `scripts/` e `allowed-tools` são ignorados e registrados como "ignorados" no log; `assets/` nunca é aberta; nada é baixado nem instalado.

| Arquivo (novo) | O que é |
|---|---|
| `src/core/skills/yaml.js` | Leitor de YAML MÍNIMO e SEGURO do cabeçalho (sem dependência nova). Aceita texto puro, aspas, blocos `>` e `\|`, comentários, `metadata` de um nível e `allowed-tools` (só reconhecido). Recusa tag, âncora, apelido, chave de mesclagem (`yaml_perigoso`), tab, chave repetida, aninhamento, escape desconhecido (`yaml_invalido`), controle e CR solto (`caractere_invalido`), cabeçalho de mais de 8 KB ou 120 linhas |
| `src/core/skills/carregador.js` | Lê `skills/` (as da Yui), `secrets/skills/` (as que o dono instala à mão) e as pastas de `YUI_SKILLS_PASTAS`; valida TUDO pelas regras da especificação (nome de 1 a 64, só minúsculas/números/hífens, sem hífen no começo, no fim ou repetido, igual à pasta; descrição de 1 a 1024; compatibilidade de 1 a 500; licença; metadata; campo desconhecido recusa; corpo de menos de 500 linhas e ~5000 tokens, não vazio). Recusa link simbólico e junção do Windows (na pasta, no `SKILL.md` e na pasta `references/`), caminho que resolvido saia da pasta, arquivo de mais de 100 KB, UTF-8 inválido. Skill inválida NÃO carrega e vira `{ pasta, origem, motivo }` com o motivo numa palavra fixa. O catálogo guarda só nome e descrição; `lerSkill` relê e VALIDA DE NOVO na hora do uso e carrega as referências que o corpo pede (`references/<nome>.md`, um nível, sem `..`, até 3 arquivos de 12 KB, só os que existem dentro da pasta da skill). Só leitura: nenhuma chamada de rede, programa ou escrita |
| `src/core/skills/catalogo.js` | Funções puras: escolha DETERMINÍSTICA (palavras sem acento e sem caixa; nome vale 3 pontos e descrição 1; limiar de 4; mensagem de até 60 palavras; empate resolvido por mais palavras no nome e, depois, ordem alfabética: independe da ordem da lista); no máximo UMA skill ou nenhuma, sem IA. `YUI_SKILLS_PERMITIDAS`. O pedido "quais skills você tem?" reconhecido por código e a lista (nomes e descrições, mais as pastas ignoradas) |
| `src/core/skills/integracao.js` | O que o passo da conversa do cérebro chama (`skillDoPasso`). Só com `YUI_SKILLS=true`, só o DONO (papel decidido pelo cérebro), só em DM ou canal privado, só mensagem dirigida à Yui (DM, menção, nome, resposta, `/yui`), nunca voz, conversa espontânea nem texto de terceiros. Devolve `{ resposta }` (a lista, sem IA) ou `{ bloco, nome }` (instruções da skill num bloco `[INSTRUÇÕES DA SKILL x, INSTALADA PELO DONO]`...`[FIM DAS INSTRUÇÕES DA SKILL x]`, com aviso de que não mudam regras, não dão permissão e não pedem ferramentas; marcadores iguais no texto da skill são neutralizados). Uma linha `skill.usada` na auditoria (só o nome, uma por turno e skill). Nunca lança |
| `skills/resumo-do-dia/SKILL.md` | Skill de exemplo (válida): resumo curto do dia com agenda, tarefas e lembretes, só com o que o contexto trouxer; sem scripts |
| `skills/exemplo-modelo/SKILL.md` | Modelo comentado (comentários YAML no cabeçalho e comentários HTML no corpo, que nunca chegam ao modelo de IA) |
| `docs/content_pt/SKILLS.md` | Documentação PÚBLICA: como criar, instalar à mão, validar, o que a Yui faz e o que NÃO faz. Sem nomes pessoais |
| `tests/test-skills-padrao.js` | `test:skillspadrao`, 37 verificações |
| `tests/test-skills-cerebro.js` | `test:skillscerebro`, 20 verificações |

**Edições nos arquivos compartilhados (todas mínimas e pontuais, CRLF preservado):**

- `src/cerebro/conversa.js` (+7 linhas): 1 `import`; em `step()`, `const skill = skillDoPasso({ f, o, env, logger });`, o retorno da lista, `o = { ...o, noTools: true }` quando há bloco; e `system += skill.bloco`. Nenhuma linha existente foi alterada.
- `package.json` (2 scripts, depois de `test:search`), `scripts/run-ci.mjs` (1 linha de suítes + comentário, depois de `test:channel`), `README_TESTES.md` (2 linhas de lista e 2 de tabela), `docs/content_pt/ENVIRONMENT.md` (3 linhas, depois de `YUI_SKILLS_DIR`).
- **Fora da divisão do briefing, por um motivo que precisa da decisão de vocês (§5):** `src/core/skills.js` (o leitor simples do Agent do app), +2 linhas.

## 2. Chaves (todas com padrão seguro)

| Chave | Padrão | |
|---|---|---|
| `YUI_SKILLS` | `false` | Liga as skills no padrão aberto na conversa do cérebro (só com `YUI_CEREBRO_EXTERNO=true`: no processo único e no chat do app a chave não tem efeito) |
| `YUI_SKILLS_PERMITIDAS` | vazia | Lista de nomes liberados; vazia = todas as válidas |
| `YUI_SKILLS_PASTAS` | vazia | Pastas extras (separadas por `\|`) |

## 3. Verificações

Tudo rodado neste worktree, com as execuções pesadas pelo lock de CI compartilhado.

| Verificação | Resultado |
|---|---|
| `npm run test:skillspadrao` | **37/37** (o carregador, o YAML, a especificação regra por regra, o disco, a escolha, o custo linear) |
| `npm run test:skillscerebro` | **20/20** (a conversa do cérebro com a IA falsa) |
| `npm run test:ci` (padrão) | **75/75** suítes (as 73 de antes + as 2 novas, `test:skillspadrao` e `test:skillscerebro`, ambas "sob o bloqueio de integração externa") |
| `npm run test:ci` com `YUI_DB_NATIVE=*` | **75/75** |
| `npm run test:tts-ia` | **68/68**, com uma ressalva do worktree: na 1ª rodada deu 67/68, e a única falha ("persona.js é LF") **não é desta etapa**: `src/core/persona.js` não foi tocado, mas o checkout do worktree o deixa em CRLF (`git ls-files --eol`: `i/lf w/crlf`) e o teste exige LF, como está na pasta principal. Rodei de novo com o `persona.js` temporariamente em LF (restaurado byte a byte, SHA-256 conferido): 68/68 |
| `npm run test:docssync` | **14/14** (as três chaves novas estão no `ENVIRONMENT.md`; os links de `SKILLS.md` conferem) |
| `npm run test:search` (o leitor simples de skills do Agent do app) | 56/56, sem mudança |
| App | `npx tsc --noEmit` em `apps/yui-app`: sem erro. `npm test` do app **não** foi rodado: o app não foi tocado |
| Fim de linha | conferidor de EOL: `MISTOS: 0` (todos os arquivos novos e alterados em CRLF, como o resto da árvore) |
| Sem sobras | a junção `node_modules` foi removida com `rmdir` (só a junção); nenhum processo nem pasta temporária ficou |

**Retrato dos prompts (chave desligada = nada muda).** O script do retrato oficial (o `retrato-9` das etapas anteriores, que não está versionado: vive na pasta de trabalho do coordenador) rodado contra este worktree dá, no processo único, as 19 situações com SHA-256 `818a806ab46b91dd48b1d130e4ac35fc3e06a199716640aa9833c35da37c0c41` (**igual**) e os comentários (servidor e DM, antes e depois) com `5d82ac1d619db92cce38bfea790bd20f22126036720c8478312529a52c319fb8` (**igual**), todos "IDÊNTICO". Isso é esperado (o `llmHandler.js` não foi tocado). Para o cérebro, que é onde a edição está, fiz a conferência direta: o `conversa.js` do `HEAD` (antes da edição) e o do worktree rodaram a mesma matriz de 16 chamadas de IA (dono e membro, DM, servidor, canal privado, espontânea, voz, terceiros, sem ferramentas, passo 2, anexo, o `/yui`, mensagem que pede skill e que pede a lista), com a chave ausente: o SHA-256 de todos os prompts de sistema, prompts, históricos e parâmetros é o **mesmo**, `6749ea55613627dd49d2d65ca49b42879b387343e9c97255013e175df593cfa7`. O `test:chatturnunidade` (que compara o prompt do cérebro com o do processo único) passa. E o `test:skillscerebro` confere o mesmo retrato situação por situação entre a chave desligada e a ligada quando a skill não se aplica (10 situações, hashes iguais).

## 4. Mutações

23 mutações, uma por vez no código de produção, cada uma restaurada byte a byte (SHA-256 conferido pelo executor: **todas restauradas**) e com o resultado de pelo menos um teste novo falhando. **23 de 23 mortas.**

| # | Mutação | Quem a pegou |
|---|---|---|
| M01 | a skill sendo usada para o MEMBRO (sem a conferência do papel do dono) | `skillscerebro` (4 testes) |
| M02 | a skill sendo usada na conversa PÚBLICA | `skillscerebro` (4) |
| M03 | a skill INVÁLIDA carregando (o erro de validação ainda põe a skill no catálogo) | `skillspadrao` (3) e `skillscerebro` (1) |
| M04 | `scripts/` sendo LIDO (a pasta é listada em vez de só consultada) | `skillspadrao` (o espião de disco) |
| M05 | referência em subpasta ou fora do formato `references/<nome>.md` aceita | `skillspadrao` (2) |
| M06 | caminho fora da pasta ACEITO (`dentroDe` sempre verdadeiro) | **sobreviveu na 1ª rodada**: as barreiras de antes (link simbólico recusado antes de resolver o caminho) escondem esta; foi acrescentado o teste direto de `dentroDe` e agora morre |
| M07 | a chave desligada sendo IGNORADA (`skillsLigadas` sempre verdadeira) | `skillscerebro` (4) |
| M08 | nome DIFERENTE da pasta aceito | `skillspadrao` (3) e `skillscerebro` (1) |
| M09 | link simbólico e junção ACEITOS (as três conferências) | `skillspadrao` (2) |
| M10 | o texto da skill FECHANDO o bloco (marcadores não neutralizados) | `skillscerebro` |
| M11 | a skill GANHANDO ferramentas (a oferta não sai do passo) | `skillscerebro` (2) |
| M12 | sem a linha `skill.usada` na auditoria | `skillscerebro` |
| M13 | empate instável (sem o desempate pelo nome) | `skillspadrao` |
| M14 | tag do YAML aceita (`yaml_perigoso` removido) | `skillspadrao` (2) |
| M15 | o limiar de pontos baixado de 4 para 1 | `skillspadrao` e `skillscerebro` |
| M16 | o leitor simples do Agent do app passando a ler as skills do padrão aberto (a guarda de 2 linhas removida) | `skillspadrao` |
| M17 | o bloco da skill NUNCA entra no prompt | `skillscerebro` (8) |
| M18 | mensagem não dirigida à Yui (servidor sem menção) usando a skill | `skillscerebro` (4) |
| M19 | conversa espontânea usando a skill | `skillscerebro` |
| M20 | `allowed-tools` deixando de ser registrado como ignorado | `skillspadrao` (3) |
| M21 | corpo de mais de 500 linhas aceito | `skillspadrao` (2) |
| M22 | "quais skills você tem?" indo para a IA (o atalho por código removido) | `skillscerebro` (3) |
| M23 | extração de referências voltando à expressão regular quadrática | `skillspadrao` (o teste de custo linear) |

## 5. Riscos, limites e decisões

**Decisões para a Liz (revisora):**

1. **Já existia um leitor de skills** (`src/core/skills.js`, usado só pelo Agent do app, `docs/content_pt/COMANDOS_E_SKILLS.md` §3), que lê a MESMA pasta `skills/` da raiz e aceita qualquer `SKILL.md` com `name` e `description`. Sem cuidado, as duas skills novas da Yui passariam a aparecer no Agent do app do dono **mesmo com `YUI_SKILLS=false`** (e, com a lista de skills não vazia, o Agent deixaria de ir direto à conversa quando não há ferramenta). Para a chave desligada não mudar nada, o leitor simples agora **ignora** a skill que traz o campo `metadata` (o do padrão aberto). Foi a única mudança fora da divisão de arquivos (2 linhas, `src/core/skills.js`) e há um teste (e a mutação M16). Se preferirem unificar os dois leitores (o padrão aberto substituindo o simples), é uma etapa à parte: não fiz porque muda o comportamento do app.
2. **Só vale com o cérebro separado.** A integração está em `src/cerebro/conversa.js`, que só roda no processo do cérebro (`YUI_CEREBRO_EXTERNO=true`). No processo único (`llmHandler.js`, que é intocável) e no chat do app (que usa o Agent) a chave `YUI_SKILLS` não tem efeito. Está dito nos dois documentos públicos.
3. **Campo desconhecido no cabeçalho recusa a skill** (como o validador de referência da especificação). Skills de terceiros costumam trazer campos extras (por exemplo `version`, `argument-hint`, `model`): elas serão recusadas com `campo_desconhecido` até o dono tirar o campo. Mais seguro e previsível; se quiserem tolerar, é trocar uma linha.
4. **Corpo vazio recusa a skill** (a especificação não proíbe, mas uma skill sem instruções não serve para nada). Limites escolhidos pela Yui, além dos da especificação: arquivo de até 100 KB, cabeçalho de até 8 KB e 120 linhas, corpo de até ~20 mil caracteres (≈ 5000 tokens) e 500 linhas, `metadata` de até 32 entradas, 100 skills e 200 pastas por raiz, referências de até 12 KB (3 por uso, 24 KB no total).
5. **A skill roda SEM ferramentas.** Pareceu o mais seguro (o texto da skill, que pode ser de terceiros, nunca induz uma ação), ao custo de a skill só poder usar o que o contexto já trouxer (foi o pedido para a `resumo-do-dia`). Se um dia uma skill precisar de ferramentas, deve passar pelo motor de políticas, como qualquer outra ação.
6. **Escolha por palavras, sem IA.** O limiar (4 pontos), os pesos (nome 3, descrição 1), o teto de 60 palavras e a lista de palavras ignoradas são constantes do código e valem uma revisão: o risco é a escolha errada (ou nenhuma) em pedidos naturais; o custo de uma escolha errada é só o texto de uma skill orientando a resposta.
7. O texto da skill é **instrução do dono** colocada no prompt de sistema; mesmo com o aviso do bloco, uma skill de terceiros instalada à mão pode tentar convencer o modelo de algo. A defesa é estrutural (sem ferramentas, sem permissão, bloco que o texto não consegue fechar, auditoria), não a obediência do modelo.

**Para o Braga (o dono):**

- Nada mudou na produção; para usar: `YUI_SKILLS=true` no `.env` do notebook **com o cérebro separado ligado**, e reiniciar. As duas skills que vêm com a Yui ficam disponíveis; as suas ficam em `secrets/skills/<nome>/SKILL.md` (o `secrets/` já é preservado pelo atualizador).
- Sugestão de primeiro uso acompanhado: perguntar "quais skills você tem?" (responde por código, sem gastar IA) e depois "me faz o resumo do dia".

**Limites e o que NÃO foi verificado (com franqueza):**

- Não rodei com Discord real, o cérebro real, o OmniRoute real nem a IA de verdade: a IA é falsa nos testes (`createChatBrain` num processo só). Não testei o comportamento do **modelo** diante do bloco (se segue o formato da `resumo-do-dia`, se respeita o aviso): só o que o código monta.
- A integração é testada no `createChatBrain` (o passo da conversa), não com os dois processos de verdade nem pelo bot (`turnoCerebro.js`). A mudança em `conversa.js` é de 7 linhas e o retrato dos prompts é idêntico (§3), mas o ponta a ponta com processos não foi refeito para a chave ligada.
- O pedido "quais skills você tem?" é reconhecido por expressões regulares sobre mensagens curtas: frases muito diferentes das previstas ("o que eu posso te pedir com receitas?") vão para a IA. Nada de grave.
- A junção do Windows e o link simbólico de arquivo foram testados aqui (este PC aceita); em outro Windows sem o modo desenvolvedor o link de arquivo pode não ser criável (o teste não tem plano B para isso). A varredura do disco é síncrona (poucos arquivos pequenos, só para o dono, só quando a mensagem é dirigida à Yui).
- `docs/README.md` (o índice) e `COMANDOS_E_SKILLS.md` não receberam link para `SKILLS.md` (não estão na divisão de arquivos); o `.env_example` também não ganhou as três chaves (estão em `ENVIRONMENT.md`).
- Achado de desempenho durante o trabalho (já corrigido): a primeira versão da extração de referências usava uma expressão regular com custo quadrático (224 ms para 19 mil caracteres seguidos; 1 s para 40 mil). Foi reescrita em duas expressões lineares e há teste (M23).

## 6. Revisão independente (19/11/2026): achados corrigidos

Uma revisão independente achou defeitos reais depois da entrega. Cada achado foi **reproduzido por um teste novo antes do conserto** (todos falhavam) e depois corrigido. A chave segue desligada por padrão.

| # | Achado | Conserto |
|---|---|---|
| 1 | Uma skill (texto de terceiros) podia mandar o modelo "responder exatamente" um JSON de ferramenta; o cérebro o devolvia cru e o bot o executaria com a permissão do dono | `skillDoPasso` devolve também `revisar`, que usa o **mesmo** `pareceChamadaDeFerramenta`/`RESPOSTA_SEGURA` do Google (`src/integrations/google/dados.js`, sem duplicar a lógica); o passo aplica depois do Google. Vale também para a resposta da nova tentativa |
| 2 | O marcador de cerca em NFD ou com colchetes de largura total sobrevivia no bloco | `neutralizar` agora faz `normalize('NFKC')` no corpo e nas referências, tira o ZWJ entre letras e aceita `_`, `.`, hífen e travessão entre as palavras do marcador |
| 3 | A lista "quais skills você tem?" (descrições vindas de arquivo) entrava no contexto por horas | `marcarPesquisado(f.turnId)` na lista **e** no turno que usa uma skill (também texto derivado de arquivo). A troca fica só no histórico em RAM |
| 4 | "skill" é palavra de jogo: "qual skill é melhor pro Jett?" recebia a lista | O pedido da lista agora é a **frase inteira** feita só de vocabulário de pedir a lista (até 9 palavras, com "skill", e uma palavra de pedir ou de ter). Qualquer outra palavra manda para a IA. A menção do Discord no começo é ignorada |
| 5 | A nova tentativa (resposta idêntica) perdia o bloco da skill | Uma linha: `system: again.withMemory + (skill?.bloco ?? '')` |
| 6 | Com skill ativa não pode haver busca por intenção | **Depende do outro agente** (`porIntencao = ... && !skill?.bloco` em `step()`). Não mexi nisso. O teste existe, reproduz a busca (1 busca com a skill ativa) e fica **PENDENTE** (aviso, sem falha) até esse cálculo mencionar `skill` no `conversa.js`; depois disso vira falha de verdade se a busca voltar |

Em `conversa.js` mexi só nas linhas das skills (o atalho da lista, a linha do bloco, o `system` da nova tentativa e a linha do `revisar`).

**Números:** `test:skillspadrao` 37/37; `test:skillscerebro` 28/28 (eram 20; 8 novos, um deles pendente do item 6); `test:search` 56/56; `test:ci` padrão **93/93** e com `YUI_DB_NATIVE=*` **93/93**; `test:docssync` 14/14; retrato oficial com a chave ausente: as 19 situações com SHA-256 `818a806a…c0c41` e os comentários com `5d82ac1d…`, **iguais**; o `conversa.js` do HEAD e o novo dão o mesmo SHA-256 (`6749ea55…cfa7`) numa matriz de 16 chamadas; EOL `MISTOS: 0`.

**Mutações novas (8, todas mortas, restauração por SHA-256 conferida):** R01 (filtro removido do `conversa.js`), R01b (`revisar` não troca nada), R02 (sem NFKC), R02b (sem tirar o ZWJ), R03 (lista sem `marcarPesquisado`), R03b (turno com skill sem `marcarPesquisado`), R04 (vocabulário fechado da lista removido), R05 (nova tentativa sem o bloco).

**Riscos que sobram:** (a) um homóglifo (letra de outro alfabeto parecida com a latina) no marcador não é igual ao nosso e não é neutralizado: o bloco continua com **um** marcador verdadeiro, e a defesa estrutural é a mesma (sem ferramentas, `revisar`, auditoria); (b) o NFKC no corpo da skill troca símbolos de compatibilidade (por exemplo "²" por "2"); (c) o turno com skill sair do contexto por horas custa um pouco de continuidade (o histórico em RAM do canal continua); (d) a lista só reconhece a frase fechada: paráfrases vão para a IA; (e) o item 6 só fica garantido quando o outro agente entregar o cálculo de `porIntencao`.
