# Live dos amigos, etapa 1 (vínculos): relatório da implementação

Alice, 28/11/2026.
- **Sem commit e sem publicação.** A publicação depende da revisão da Liz e do OK do Braga, e sai com `YUI_LIVE_AMIGOS` desligado.
- **Base:** `docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA1.md` (versão 3, aprovada pela Liz em 27/11) e as respostas do Braga em 28/11:
  - auditoria com prazo máximo de 2 meses;
  - vínculos fora dos backups, aceito;
  - política de privacidade no GitHub Pages;
  - autorização para implementar.

## 1. O que entrou

### 1.1 Arquivos novos

| Arquivo | O que faz |
|---|---|
| `src/core/liveAmigos/frases.js` | Reconhece as frases. Os IDs só são aceitos no formato imutável; `@handle` e link de vídeo são recusados |
| `src/core/liveAmigos/camada.js` | A camada obrigatória: função pura, com regras por ação. O interruptor é conferido conforme a ação |
| `src/core/liveAmigos/store.js` | O arquivo dos vínculos e o diário. Só o cérebro abre (com `YUI_DB_OWNER_ROLE=bot`, recusa), a gravação é atômica e os temporários órfãos são apagados. Arquivo ilegível falha fechado e não gera cópia `.corrompido` |
| `src/core/liveAmigos/servico.js` | A fila única, os quatro fluxos, as confirmações (token de uso único, preso a quem pediu, 5 min), o encerramento recuperável pelo diário, a retomada, as limpezas da DM, o limite de 3 pedidos em 15 min e a auditoria |
| `src/core/liveAmigos/porta.js` | A porta entre o bot e o serviço, e o gancho dos "esquecer" |
| `src/discord/liveAmigosDiscord.js` | A Porta A, os botões `liveamg_`, a montagem das mensagens (nomes buscados na hora) e as ações do Discord: avisar e limpar a DM. Também a subida no processo único |
| `src/cerebro/liveAmigos.js` | A subida no cérebro: métodos do canal só para o papel bot, retomada a cada 10 min e limpezas a cada minuto |
| `src/core/auditRetencao.js` | A retenção da auditoria: giro por idade, prazo pela linha mais antiga, âncora confirmada antes de apagar, trava e a rodada na subida e a cada 6 h |
| `tests/test-live-amigos.js` | 44 testes (processo único) |
| `tests/test-live-amigos-canal.js` | 9 testes (cérebro e bot separados pelo canal de verdade) |

### 1.2 Arquivos alterados

Edições pontuais, com a lógica nos arquivos novos:
- **`src/core/security/permissionMatrix.js`:** 4 linhas com `proposed`.
- **`tests/test-security-policy.js`:** o prefixo `live_amigos`.
- **`src/events/messageCreate.js`:** a Porta A, antes do descarte de DM de terceiros e do banimento.
- **`src/events/interactionCreate.js`:** o despacho de `liveamg_`.
- **`src/discord/canalCerebro.js`:** `liveamigos.avisar`, `liveamigos.limparDm` e a porta do bot.
- **`src/cerebro.js` e `src/index.js`:** a subida do serviço e da retenção.
- **`src/core/memory/store.js` (`forgetAll`) e `src/core/context/contextStore.js` (`forgetUserContext`):** chamam `apagarVinculoDe`.
- **`src/core/audit.js`:** o giro por tamanho passa a usar a âncora.
- **`src/core/painelConfig.js`:** `YUI_LIVE_AMIGOS`, na classe que pede a chave da DM.
- **Documentação:**
  - `.env_example`;
  - `docs/content_pt/ENVIRONMENT.md` e `OPERACAO.md`;
  - `README_TESTES.md`.
- **App:** `apps/yui-app/src/auditoriaLogic.ts` (7 eventos e o grupo `live_amigos.`), com o painel recompilado (`painel-web`).
- **CI:**
  - `package.json` e `scripts/run-ci.mjs`;
  - `tests/externos.json`, com as duas exceções do canal (`icacls` e `whoami`), como nos outros testes com o canal;
  - `tests/test-recarga.js`, com `YUI_LIVE_AMIGOS` na lista das chaves que valem sem reiniciar.

**Não foi tocado:**
- `llmHandler.js`;
- a persona;
- `src/adaptadores/youtube/*` e `src/core/live/*`;
- credenciais, cota e Google.

## 2. Diferenças em relação ao plano (para a Liz conferir)

1. **As 4 linhas da matriz estão sem `modifies`.** Hoje o modo somente leitura vem ligado por padrão (`YUI_READ_ONLY`), e com `modifies` ele negaria revogar e "apagar meus dados" em `enforce`. Segui o precedente de `memory.wipe_own`: são dados de pessoas, não do computador.
2. **"Legacy" do motor.** A decisão da camada vai como `deny` quando ela nega, `allow` para listar e `ask` para as ações confirmadas por botão. Assim o modo observação não acusa uma divergência falsa contra o ASK da matriz.
3. **Frase de dono vinda de outra pessoa** ("lista os amigos da live" enviada por um amigo) não para na Porta A: segue o fluxo normal da DM, como o plano pede ("de qualquer pessoa, só apagar meus dados"). A negação `nao-e-o-dono` é testada no serviço.
4. **Duas revogações simultâneas** (teste 13). A primeira cancela a confirmação da segunda, que responde "venceu"; nada é feito duas vezes. O plano dizia que a segunda daria `sem-vinculo`.
5. **Recomeço do arquivo ilegível.** Entrou a frase do dono "recomeça os vínculos da live", com confirmação. No motor, ela conta como `live_amigos.revogar`.
6. **Teste 41 (auditoria do bot).** No teste de dois processos, o canal roda num processo só. O arquivo de auditoria do bot não existe à parte, então a prova é dupla:
   - o código do bot (`liveAmigosDiscord.js`) não chama `audit()`, e o prefixo não está no `discordGuard`;
   - todas as linhas `live_amigos.*` e `policy.evaluate` dessas ações saem com `userId: null`.
7. **Teste 37 (queda do canal).** Simulado com o bot desconectado antes do pedido: a resposta é a frase fixa, e ao reconectar nada se duplicou. A queda no meio do pedido é coberta pela idempotência (teste 38).
8. **Teste 49 (o bot reinicia entre a DM e o diário).** Coberto no serviço (teste 23): a queda depois de mandar o aviso e antes de anotar. O aviso sai de novo com a mesma chave, o que é aceito, e nada mais se repete.
9. **Auditoria geral:**
   - o padrão de `YUI_AUDIT_MAX_ROTATE` passou de 5 para 4 (cabe nos 2 meses);
   - o excedente do giro por tamanho agora também sai com âncora. Antes ele era sobrescrito sem registro.

## 3. Testes

| Suíte | Resultado |
|---|---|
| `test:liveamigos` | 44/44 |
| `test:liveamigoscanal` | 9/9, sem tentativa de rede; só as exceções declaradas do canal |
| CI completa (padrão e `YUI_DB_NATIVE=*`) | todas as suítes passam depois do ajuste do `test:recarga` (seção 5) |
| `test:tts-ia` | 68/68 |
| `test:recarga` | 10/10 |
| `test:docssync` | 14/14 |
| `test:security`, `test:discordguard`, `test:importgraph`, `test:audit`, `test:painelconfig`, `test:memoriaadmin`, `test:core` | todas passam |
| App (`npm test`) | 191/191 (inclui o dicionário da auditoria e o selo do painel) |
| `tsc --noEmit` | sem erro |
| Fim de linha | sem arquivo misturado. O BOM do `interactionCreate.js` já existia |

## 4. Amostra da auditoria (fluxo completo numa pasta temporária)

O fluxo: o Braga autoriza; outra pessoa tenta autorizar; o Braga lista; o Braga revoga. Os hashes estão encurtados, e a busca pelos 4 IDs usados deu **0 ocorrências**.

```
policy.evaluate  live_amigos.autorizar  OWNER_DM  ASK   userId:null  targetHash:null
live_amigos.autorizar   vinculo:amigo-bhta7nxkygskn2ax  ator:dono   resultado:concluido  userId:null
policy.evaluate  live_amigos.autorizar  MEMBER    DENY  userId:null
live_amigos.negado      acao:live_amigos.autorizar  ator:outro  motivo:nao-e-o-dono  userId:null
live_amigos.listar      ator:dono  resultado:permitido  quantidade:1  userId:null
policy.evaluate  live_amigos.revogar    OWNER_DM  ASK   userId:null  targetHash:6b618bd39717a42f (hash do código)
live_amigos.revogar     vinculo:amigo-bhta7nxkygskn2ax  ator:dono  resultado:permitido
live_amigos.encerramento vinculo:amigo-bhta7nxkygskn2ax tipo:revogacao resultado:concluido interrupcao:sem-live pendencias:canceladas exclusao:concluida correlacao:85d032f45b739f98
```

## 5. CI completa

- **Padrão:** 124/126.
- **`YUI_DB_NATIVE=*`:** 125/126.
- **`test:tts-ia`:** 68/68.

Duas falhas, ambas resolvidas:
- **`test:recarga`** (nos dois modos), por causa desta etapa: a lista fechada das chaves que valem sem reiniciar não tinha `YUI_LIVE_AMIGOS`, que o serviço lê a cada pedido. Acrescentei a chave à lista, com o motivo, e a suíte passou: 10/10.
- **`test:operacao`**, só no modo padrão: "intervalo fixo: 68, 200, 69", uma medida de tempo, com outra CI rodando ao mesmo tempo nesta máquina. No modo nativo ela passou, e rodada sozinha, pela trava, também: 21/21.

## 6. Antes de publicar

- Revisão da Liz deste relatório.
- OK do Braga.
- Publicar com `YUI_LIVE_AMIGOS` desligado. Ligar é um passo à parte, com o "pode ligar" dele.
- **Efeito imediato da publicação**, mesmo com o interruptor desligado:
  - a retenção da auditoria passa a valer (2 meses; o primeiro giro por idade acontece no arquivo atual da produção se a primeira linha dele tiver mais de 30 dias);
  - as frases "lista os amigos da live" e "apagar meus dados da live" passam a ser reconhecidas na DM.

## 7. Ajustes do parecer da Liz sobre a implementação (28/11)

**A. Autorizar respeita o somente leitura.**
- `live_amigos.autorizar` agora tem `modifies`: em `enforce` com `YUI_READ_ONLY` ligado, é negado. Revogar, "apagar meus dados" e listar continuam sem `modifies`.
- O "ask" no modo observação não executa nada sozinho: o vínculo só nasce no clique de Confirmar.
- Teste novo: `test:liveamigos` 46/46.

**B. Quedas reais da conexão do bot** (`test:liveamigoscanal` 11/11). O próprio handler do bot derruba a conexão no meio da operação:
- **Teste 37, queda durante a revogação:** os dados já saíram no cérebro, e o aviso fica no diário no passo "auditado". Depois de o bot voltar, a retomada manda o aviso, e a auditoria tem uma conclusão só.
- **Teste 49, queda depois de mandar a DM e antes de o diário anotar:**
  - na volta, o aviso sai de novo (aceito), com a mesma nonce, que o Discord de verdade deduplica por alguns minutos;
  - nada mais se repete: arquivos e auditoria consistentes.
- **Limite que continua:** a reinicialização é a da conexão do bot (do lado do cérebro é o mesmo que o processo do bot reiniciar). O processo do bot não é morto de fato no teste; a chave da nonce deriva da correlação, então não depende da memória do bot.

**C. Prévia da retenção na produção** (só leitura, pelo SSH, em 28/11 às 05:00 UTC).
- Código novo:
  - `previaDaRetencao()` em `src/core/auditRetencao.js`;
  - `scripts/auditoria-retencao-previa.mjs`.

  Os dois só leem. Na produção rodei o mesmo cálculo avulso, porque o código ainda não está lá.

| Arquivo | Linhas | Seq | Datas | Cadeia | Na primeira rodada |
|---|---|---|---|---|---|
| `core-audit.jsonl` | 4.278: 1.571 encadeadas e 2.707 anteriores ao encadeamento | 1 a 1.571 | 06/10 a 28/11 | **as 1.571 encadeadas: cadeia íntegra. As 2.707 anteriores não têm cadeia de hash, então não há verificação criptográfica para elas** | **gira** (a primeira linha tem 53 dias); nada é apagado |
| `core-audit-bot.jsonl` | 760, todas encadeadas | 1 a 760 | 18/11 a 28/11 | cadeia íntegra nas 760 | nada (gira por volta de 18/12) |

- Não há arquivos girados hoje: nenhuma exclusão pelo prazo ou pela quantidade, nenhuma âncora na primeira rodada.
- **Efeito que o Braga precisa saber:** por volta de **05/12** (60 dias depois de 06/10), o arquivo girado (06/10 a 28/11) sai inteiro, com âncora.
  - Isso leva junto as linhas de novembro, antes de completarem 60 dias. É permitido, porque o prazo é um máximo.
  - Acontece uma vez só, porque esse arquivo acumulou 53 dias antes de a regra existir. Depois, cada arquivo cobre no máximo 30 dias.

## 8. Parecer final da Liz (28/11)

**Favorável à publicação, condicional**, com `YUI_LIVE_AMIGOS` desligado:
- A e B aprovados; o limite de B continua escrito.
- A integridade da auditoria corrigida na seção 7: só as linhas encadeadas têm verificação.
- O efeito de 05/12 precisa ser apresentado ao Braga.
- O Braga precisa dar o OK expresso para publicar.

Ligar a funcionalidade é uma autorização separada.

## 9. Publicação (28/11)

- **O Braga autorizou** ("pode publicar com o interruptor ligado; somente eu posso colocar o pessoal").
- **Commit `1e08488`** no `main`, instalado no notebook às 02:11.
  - O teste de subida deu OK, e os dois processos estão de pé com a saúde ok.
  - O `scripts/youtube-autorizar.mjs`, mudado por outra frente, ficou fora do commit.
- **A retenção rodou na subida**, como a prévia previu: o `core-audit.jsonl` virou `core-audit.jsonl.1`, e nenhum arquivo foi apagado.
- **O motor da produção está em observe**, então o somente leitura (`readOnly: true`) não bloqueia autorizar.
- **Interruptor:** o Braga liga `YUI_LIVE_AMIGOS` pelo painel (Configuração e chaves), com a chave da DM dele. Eu não mexo no `.env`.
