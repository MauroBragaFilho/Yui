# Desenho da Fase 4: skills que executam e escrita no Google (rascunho, 26/11/2026)

Status: **rascunho, nada implementado**. Base: branch `painel-completo` em 51c539f (`.claude/worktrees/painel`), lida só no código; nada medido nesta etapa. Caminhos relativos a `src/`. Tudo nasce desligado por chave. Fora: Gmail, controle do computador, voz local.

## 1. Ordem proposta e dependências
- A Fase 4 usa as peças da Fase 3B (plano gravado, botão de aprovação por DM, estados `executando`/`incerto`). Não encontrei `YUI_PLANOS` nem `planos.json` no código lido: **3B precisa existir antes**.
- **4A:** escrita na agenda. **4B:** tarefas. **4C:** medição de RAM. **4D:** skills que executam, só se 4C permitir. A escrita no Google não depende de skills.

## 2. Skills que executam

### 2.1 Fatos do código
- Skill é só texto. O carregador nunca executa nem importa nada (`core/skills/carregador.js:7-9`); `scripts/` é só registrada como ignorada (`:204-206`) e `allowed-tools` é ignorado (`:163-164`).
- A skill do cérebro vale só para o dono, fora de canal público, em mensagem dirigida (`core/skills/integracao.js:99-101`), e o passo roda sem ferramentas (`cerebro/conversa.js:685-689`). Chave `YUI_SKILLS` desligada.
- A escolha é por pontuação de palavras, sem IA (`core/skills/catalogo.js`). `YUI_SKILLS_PERMITIDAS` só filtra nomes.
- Há um segundo leitor, mais simples, usado pelo agente do app (`core/skills.js:47-63`).
- O tempo limite do agente é um `Promise.race` de 30 s (`core/agent/agent.js:90-93`): desiste de esperar, **não cancela** a ferramenta.
- A aprovação atual vive em memória (`core/security/approvalManager.js:51`), vale 120 s (ASK) ou 60 s (CRITICAL) (`:23`).
- Na matriz só existe `skills.use`, `modifies: false` (`core/security/permissionMatrix.js:59`). Ação fora da matriz mantém a decisão antiga, mesmo em `enforce` (`core/security/policyEngine.js:117-119`).
- Já se usa `worker_threads` com limite de memória (`search/safeFetch.js:605-609`).

### 2.2 Proposta
- **Registro por id no código:** lista fixa `id → { módulo, versão, parâmetros fechados, ação da matriz, modifica?, timeout, saída máxima }`. Id desconhecido não roda.
- **Código só do repositório.** Pasta do dono, pastas extras e `scripts/` continuam sendo só texto. Um `SKILL.md` pode no máximo **apontar** um id (em `metadata`); não define parâmetros, permissão nem caminho.
- **Permissão por skill:** uma linha `skill.<id>` na matriz, lista de ligadas pelo dono (`YUI_SKILLS_EXEC`, vazia por padrão), só o dono em DM ou app. Sem linha na matriz: recusa (falha fechada própria). `READ_ONLY` nega as que modificam.
- **Capacidades explícitas:** a skill recebe só o que declarou (ex.: `fetch` para hosts listados, leitura da agenda). Isto é disciplina de código revisado, **não** sandbox.
- **Timeout cancelável:** a skill recebe um `AbortSignal` e o repassa a toda E/S. Padrão 15 s, teto 60 s. Cálculo síncrono longo não é cancelável no processo principal: fica fora da v1.
- **Aprovação:** leitura roda direto. Efeito vira plano da 3B (imutável, hash, uso único, durável). Estourou o tempo depois de começar um efeito: `incerto`, nunca repete.
- **Resultado** não volta à IA para decidir outra ação e não entra no contexto por horas; texto montado por código. Uma skill por vez.
- Chamada **por conversa** além de comando, reconhecida por código.

### 2.3 O que medir antes (4C)
Notebook de 4 GB, ~1,4 GB livres (a auditoria registrou ~1,3 GB; alerta abaixo de 400 MB). Nenhum processo por skill sem medir.

1. **Linha de base:** `scripts/medir-dois-processos.mjs` (só lê o estado do supervisor), 30 min parado e 30 min em uso; anotar RAM livre mínima da máquina, com OmniRoute e BDS no ar.
2. **Módulo no cérebro:** RSS e heap antes de importar, depois de importar, no pico e 5 min após 100 execuções.
3. **Worker:** custo de 1 worker vazio e com a skill; RSS volta depois de encerrar?
4. **Processo filho:** mesmo teste, só para comparação.
5. Tempo de partida a frio de cada opção (disco é HD).

Critérios propostos: v1 **no próprio processo do cérebro**, import sob demanda; worker só se um módulo precisar de cancelamento de CPU, no máximo 1, custando até 40 MB; RAM livre mínima não cai abaixo de 800 MB. Processo por skill: não.

## 3. Escrita no Google

### 3.1 Fatos do código
- Só leitura: os três escopos são `readonly` (`integrations/google/endpoints.js:22-26`) e o cliente só faz GET (`integrations/google/cliente.js:1`, `:13`).
- Agenda usa só o calendário `primary` (`agenda.js:78`); tarefas, só a lista `@default`, sem ler notas (`tarefas.js:47-49`).
- Arquivo de token sem lista de escopos é aceito para qualquer recurso (`endpoints.js:45-46`). Para escrever isso não pode valer.
- `pedirJson` aceita método e corpo (`http.js:14-21`), mas trata sucesso sem JSON como erro (`:40`): um DELETE com resposta vazia pareceria falha.
- O script pede os escopos todos de uma vez; não há consentimento incremental (`scripts/google-autorizar.mjs:11-12`).
- Autorização recusada para a leitura e avisa o dono (`auth.js:67-111`). A auditoria registrou token de teste com expiração por volta de 26/11.
- O portão da rota privada é conferido antes de qualquer chamada (`portao.js:25-34`).

### 3.2 Escopo e reautorização (proposta)
Os nomes e alcances abaixo vêm do meu conhecimento da API, **não do código**: conferir na documentação do Google e num teste antes de implementar.

| Opção para a agenda | O que permite | Avaliação |
|---|---|---|
| `calendar.app.created` | só agendas secundárias criadas pela Yui | **proposta**: o Google impede mexer nos eventos existentes |
| `calendar.events.owned` | eventos das agendas do dono | garantia só no código |
| `calendar.events` | todos os eventos acessíveis | amplo demais |

- Com a proposta, os eventos criados vão para uma agenda **"Yui"**, visível junto das outras. A leitura precisa passar a incluir essa agenda (hoje só `primary`).
- Se o dono quiser o evento na agenda principal, usar `calendar.events.owned` e aceitar que a proteção é só do código.
- **Tarefas:** o único escopo de escrita é `tasks`, que também edita e apaga tudo. A proteção seria só do código; por isso vem depois (4B).
- Token de escrita em **arquivo separado** do de leitura, usado só pelo módulo de escrita. Revogar ou expirar um não deve derrubar o outro (confirmar: a revogação no Google pode valer para o cliente inteiro).
- Reautorizar uma vez no PC (`--escrita`), copiar ao notebook. Antes, tirar o app OAuth do modo de teste, senão expira em dias.

### 3.3 Garantias a combinar
1. **Confirmação por criação**, por DM, com botões, mostrando os campos que serão enviados, montados pelo código: agenda de destino, título, data e dia da semana, início, fim, fuso, dia inteiro, local, descrição, lembrete. Valores assumidos (ex.: duração de 1 h) marcados como "assumido". Uma confirmação, um item.
2. **Imutável:** hash dos campos; mudou, novo pedido. Validade de 30 min. Silêncio não é "sim".
3. **Nunca** apagar ou editar o que já existe: o módulo não tem PATCH nem PUT, e o DELETE só existe no "desfazer".
4. **Nunca convidar pessoas:** o corpo é montado a partir de lista fechada de campos, sem `attendees`, sem conferência, `sendUpdates=none`. Teste confere o corpo enviado.
5. **Sem recorrência** na v1.
6. **Desfazer só o dela:** exige o id no registro local **e** a marca privada no evento (`extendedProperties.private`). Se o evento mudou desde a criação (`etag`), não apaga e avisa. Pede confirmação. Prazo de 7 dias. Escreve "desfazer" por conversa também.
7. **Texto de terceiros não cria nada:** o pedido vem só da fala do dono; página, arquivo ou resultado de ferramenta nunca preenche nem dispara.
8. **Só DM ou app.** Voz, canal público e conversa espontânea: não.
9. Ações novas na matriz (`calendar.create`, `calendar.undo`, `tasks.create`, `tasks.undo`), `modifies: true`, negadas por `READ_ONLY`; exigem `YUI_POLICY_MODE=enforce`, com falha fechada própria.
10. Teto de 10 criações por dia. Log e auditoria sem título, local ou descrição.

### 3.4 Idempotência após queda
Ordem: gravar registro `executando` com a chave → chamar → gravar `feito` com id e `etag`.

- **Agenda:** a Yui gera o `id` do evento antes de gravar o registro (a API aceita id do cliente; repetir devolve 409). Após queda, consultar por esse id: existe → `feito`; não existe ou não deu para saber → `incerto`, avisa o dono e só tenta de novo com nova confirmação, usando o mesmo id.
- **Tarefas:** a API não aceita id do cliente. Após queda: `incerto`, **nunca repete sozinho**; avisa e pede para o dono conferir.
- Clique duplo ou botão velho: recusado. Registro ilegível: não cria nem desfaz nada.
- O registro guarda os campos só até o desfecho; depois, apenas ids, `etag` e datas. Entra no "apagar minha memória" (isso remove o registro, não o evento, e a Yui diz isso).

### 3.5 Chaves e testes
- `YUI_GOOGLE_ESCRITA` (agenda) e `YUI_GOOGLE_ESCRITA_TAREFAS`, desligadas, no painel.
- Endereços e escopos continuam só em `endpoints.js`; testes só com o Google falso em loopback.
- Testar: queda antes e depois do POST, 409, resposta vazia no DELETE, evento editado antes do desfazer, token sem escopo, corpo sem convidados, fuso e virada de dia.
- Primeiro uso real: uma agenda de teste, com o dono olhando.

## 4. Critérios de pronto
1. 3B pronta e revisada.
2. Escopo conferido na documentação e em teste; dono reautoriza.
3. Escrita na agenda implementada desligada, testes e revisão adversarial; revisão da Liz e OK do dono.
4. Tarefas só depois de uso real da agenda.
5. Medição 4C relatada; só então decidir 4D.

## 5. Decisões do Braga (com proposta padrão)
1. Eventos numa agenda separada "Yui" ou na principal? **Proposta: agenda "Yui".**
2. Tarefas entram nesta fase? **Proposta: sim, mas depois da agenda, ciente de que o escopo é amplo.**
3. Confirmação sempre, para cada criação, inclusive quando o pedido foi completo? **Proposta: sim.**
4. Desfazer: só o que ela criou e não foi editado, por 7 dias? **Proposta: sim.**
5. Convidados e recorrência ficam fora? **Proposta: sim, os dois.**
6. Teto de 10 criações por dia e confirmação válida por 30 min? **Proposta: sim.**
7. Lembretes do evento: padrão da agenda ou escolhido a cada vez? **Proposta: padrão, mostrado na confirmação.**
8. Token de escrita separado e app OAuth fora do modo de teste? **Proposta: sim.**
9. Exigir `YUI_POLICY_MODE=enforce` para escrever? **Proposta: sim.**
10. Skills que executam: só código do repositório, nunca da pasta do dono? **Proposta: sim.**
11. Skills no processo do cérebro, sem processo por skill, e só depois da medição? **Proposta: sim.**
12. Qual a primeira skill? **Proposta: uma de leitura (ex.: resumo do dia montado por código). Se não houver uso concreto, adiar 4D.**
