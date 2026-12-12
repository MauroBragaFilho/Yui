# Desenho da Fase 2: memória unificada e aprendizado (rascunho, 11/12/2026)

**Base:** o plano das fases revisado em 11/12 (Fase 2 = memória v2 de verdade, a mesma memória na DM e no Desktop, aprendizado operacional P9 e o tratamento enxuto de hipóteses e conflitos P23/P24) e a auditoria de inteligência de 10/12 (pontos P9, P10, P23, P24 e P26).

**Como anda:** adiantada num ramo isolado (`fase2-memoria-v2`) enquanto a Fase 1 fecha com os 30 pedidos reais. Nada é publicado e nenhuma chave é ligada sem o OK do dono.

**Pronto quando:**
- uma correção feita na DM vale no Desktop no mesmo dia;
- toda memória nova grava origem e confiança;
- o aprendizado operacional funciona sem alterar código (a regra é dado, não programa).

## 1. Como é hoje

- **Captura sem origem:** `YUI_MEMORIA_V2` pode estar ligada, mas a captura da conversa (`captureFromUserText`), o "guarda na memória" das ações locais e a continuidade gravam por `store.remember`. Ficam sem origem, confiança, classe e assunto. O `lembrarV2` não tem chamador.
- **Banco comum, histórico separado:** a memória pessoal do dono é o mesmo banco (`memory-personal`) na DM e no Desktop. O histórico da conversa é separado: contexto da DM de um lado, fio e conversas do Desktop do outro.
- **Conflito nunca detectado:** a detecção depende do `assunto`, que nada preenche. Corrigir só dava pelo painel web, que está desligado.
- **Sem aprendizado:** nada grava "da próxima vez, faça assim". O `confirmarHipotese` não tem chamador.

## 2. Chaves

| Chave | Valores | O que liga |
|---|---|---|
| `YUI_MEMORIA_V2` | já existe | Bloco 1 passa a valer com ela |
| `YUI_APRENDIZADO` | `off` (padrão) ou `ativo` | Blocos 2 e 3; exige `YUI_MEMORIA_V2=ativo` |
| `YUI_PONTE_DE_CONVERSA` | `off` (padrão) ou `ativo` | Bloco 4 |

Com as chaves novas em `off`, o comportamento de hoje se mantém, salvo o Bloco 1: ele só preenche as colunas da v2 que já existem.

## 3. Bloco 1: toda memória nova com origem e confiança (P26)

**Campos novos no `store.remember`:** aceita, opcionais, `origem`, `classe`, `assunto`, `pedidoExplicito` e `tipoV2`.

**Com a v2 ligada e as colunas presentes:**
- a gravação passa pela `politicaDeGravacao`: dado sensível sem pedido explícito não grava, e credencial nunca grava;
- na mesma transação, preenche `origem`, `confianca`, `classe`, `sensibilidade`, `estado`, `validado_em`, `assunto` e `tipo_v2`;
- o `type` que o chamador mandou não muda (projeto e decisão continuam projeto e decisão).

**Origem de cada chamador:**

| Chamador | Origem |
|---|---|
| Captura da fala da própria pessoa ("meu nome é", "eu prefiro", "lembra que") | `dono_disse` (a pessoa disse sobre si) |
| "Guarda na memória" das ações locais e o "sim" da continuidade | `dono_disse`, com pedido explícito |
| Chamador sem origem | `observado` (o mais conservador) |

**Texto repetido:** renova, como hoje. Se a linha antiga não tinha origem, ela é preenchida agora.

**Conflito:** com `assunto` preenchido, vale a mesma regra do `lembrarV2`. Uma origem mais forte substitui. Senão, os dois itens ficam "contestado" e o conflito é registrado.

**Código e canal:**
- a parte comum sai do `memoriaV2.js` para um módulo próprio (`v2/marcar.js`), usado pelos dois caminhos, sem importação circular;
- com o cérebro separado, o `memory.remember` do canal leva os campos novos, já validados.

## 4. Bloco 2: correção pelo chat, a mesma memória na DM e no Desktop (P24, P10)

**Assunto:** um pedido explícito ou uma correção na forma "meu/minha X é Y" dá o assunto pelo X. Exemplo: "lembra que meu aniversário é 12/03" dá o assunto `aniversario`.

**Correção explícita** ("corrige: ...", "na verdade, ...", "errei, ...", "me enganei, ..."):
- grava o novo, com origem `dono_disse` e pedido explícito;
- arquiva os itens ativos ou contestados do mesmo assunto (`substitui_id`), sem perguntar;
- responde "Corrigido: ... O antigo ficou no histórico.".

**Mesmo assunto, valor diferente, sem a marca de correção:**
- grava e pergunta na hora: "Antes você me disse "...". Fico com o novo? Responda sim ou não.";
- usa o mesmo fluxo de proposta da continuidade: 2 minutos, presa à interface, só um "sim" ou "não" sozinho decide;
- "sim" mantém o novo e "não" mantém o antigo. Qualquer outra mensagem deixa os dois "contestado", e a pergunta vai para o resumo, como já existe.

**Quem e onde:**
- só o dono, em texto, numa conversa privada: DM do Discord, app e Desktop;
- terceiros seguem como hoje, sem correção pelo chat;
- o módulo novo, `src/core/memory/aprendizado.js`, tem as regras puras e um roteador que recebe a memória por parâmetro;
- é chamado pela DM (uma inserção pequena no `llmHandler`, ao lado da continuidade, sem dividir o arquivo), pelo app (`preRotas.js`) e pelo Desktop (`rotas.js`, junto das pré-rotas);
- com o cérebro separado, a DM usa um método novo do canal (`memory.aprender`), sob a mesma política de escrita da própria memória.

**Prova do critério:** um teste corrige pela DM e lê pelo caminho do Desktop (o bloco de memória do prompt e a ferramenta `memoria_buscar`). Só o valor novo aparece.

## 5. Bloco 3: "da próxima vez, faça assim" (P9) e validar o aprendizado (P23)

**Regra explícita** ("da próxima vez, ...", "sempre que eu pedir ..., ...", "quando eu pedir ..., ...", "nunca mais ...", "não faça mais ..."):
- grava um procedimento: `tipo_v2=procedure`, `type=preference`, `classe=preferencia`, `origem=dono_disse`, confiança 1;
- a área vai nas `tags` (`regra`, mais a área achada por palavras: agenda, tarefas, lembretes, listas, música, pesquisa, imagem, canal; senão `geral`; ou o nome da skill quando o catálogo achar uma);
- a regra NÃO usa o `assunto`: várias regras da mesma área convivem, sem virar conflito;
- responde "Combinado: ... Para desfazer: "esquece a regra #N".".

**Uso das regras:**
- entram no prompt da DM e do Desktop num bloco próprio, marcado como dados, com no máximo 10 regras (as da área da fala primeiro);
- o código das ferramentas não muda.

**Listar e apagar:** "quais são as minhas regras?" mostra a lista com os números. "esquece a regra #N" apaga, só se o item for um procedimento do próprio dono.

**Validar (P23):** um hábito contado de passagem não grava sozinho.
- **Quando conta como hábito:** a mensagem começa com "eu sempre", "geralmente eu", "eu costumo" ou "costumo", tem até 12 palavras e não tem pergunta.
- **O que a Yui faz:** propõe "Quer que eu guarde isso sobre você: "..."? Responda sim ou não." pelo mesmo fluxo de 2 minutos.
- **"Sim":** grava como fato (`dono_disse`, pedido explícito).
- **Qualquer outra resposta:** nada grava.
- **Nunca propõe:** credencial nem dado sensível.

## 6. Bloco 4: a conversa recente passa entre a DM e o Desktop (P10)

**Com `YUI_PONTE_DE_CONVERSA=ativo`:**
- o prompt da DM do dono leva as últimas 3 trocas do Desktop das últimas 2 horas, e o do Desktop leva as da DM;
- cada troca vai cortada e marcada como "o que foi dito na outra interface" (dados, não instruções);
- só o dono, só em conversa privada;
- nunca em servidor, call com outras pessoas ou live;
- o "esquecer tudo" apaga.

**A detalhar depois dos Blocos 1 a 3:**
- a leitura entre processos, porque a DM vive no bot e o Desktop no cérebro;
- o teto de tamanho no prompt.

## 7. Fora desta fase

- embeddings ou RAG;
- migração para WAL;
- dividir o `llmHandler`;
- ligar `YUI_TAREFAS`;
- mexer nos testes do `llmHandler` sensíveis ao fim de linha;
- religar o painel web (tudo passa pelo chat e pelo Desktop).

O M2 (continuação de respostas cortadas) e o reforço do backup já entraram nos PRs 9 e 10.

## 8. Testes

- **Cada bloco:** uma suíte sem rede, com bancos temporários, como `tests/test-memoria-v2.js`.
- **Registro:** suítes em `package.json`, `scripts/run-ci.mjs` e `README_TESTES.md`.
- **Documentação:** as chaves novas vão para `.env_example`, `docs/content_pt/ENVIRONMENT.md` e para a lista de padrões do `tests/test-docs-sync.js`.
- **Checagem:** a suíte inteira roda antes de abrir o PR.
