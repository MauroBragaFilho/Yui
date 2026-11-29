# Relatório da etapa 13: o perfil privado de IA preparado para ser ligado depois (19/11/2026)

Pedido: preparar o **perfil privado** da camada de perfis de IA (etapa 9; ver [RELATORIO_ETAPA9_PERFIS_IA.md](RELATORIO_ETAPA9_PERFIS_IA.md), §3.4, §6, §10 e §11) para ser ligado **depois**, sem ligá-lo. O dono decidiu ficar nas chaves gratuitas do OmniRoute, então o privado continua **desligado** até existir uma rota autenticada que não use o conteúdo para treino; falta o **teste real do cabeçalho** `X-OmniRoute-Decision` num combo de teste com chave de teste (o dono faz no PC dele). Esta etapa entrega as três peças que faltavam para esse dia: a rota de administração que **pede** a nova verificação, o script que faz o teste real e a documentação pública com a lista de condições.

**Situação:** pronto e testado **localmente**, contra o OmniRoute **falso** (um servidor em loopback aberto pelo próprio teste, no formato real do cabeçalho). Nada foi commitado nem foi para a produção. O `.env` real, os bancos reais, `C:\Yui`, `C:\Tools`, o notebook, o OmniRoute real e `sources/` não foram tocados; nenhuma chamada saiu da máquina; nenhum processo foi encerrado por PID achado em varredura. **Nenhuma variável nova** (nada para o `.env`): sem o perfil privado declarado, a rota responde "desligada" e nada muda; os retratos dos prompts (`818a806a…`, `5d82ac1d…`) não foram tocados (o `test:ci` os confere).

## 1. O que mudou (arquivos)

**Novos**

| Arquivo | O que é |
|---|---|
| `src/core/ai/verificacaoRotaPrivada.js` | O "pedir verificação": só chama `verificarRotaPrivada({ origem: 'pedido', desbloquear: true })`, aplica o limite de repetição e reduz tudo a palavras fixas (estado, motivo, mensagem). Não mexe no estado da rota |
| `scripts/testar-cabecalho-omniroute.mjs` | O script do dono (Node, sem dependência nova): uma chamada mínima ao OmniRoute e o veredito do cabeçalho, com o leitor **estrito** da Yui |
| `docs/content_pt/PERFIS_IA.md` | Documentação **pública**: os perfis, a configuração, os estados da rota, a sonda, a rota de administração, o script e a lista de condições para ligar o privado |
| `tests/helpers/omnirouteCabecalhoFalso.js` | O OmniRoute falso do cabeçalho (formato real `strategy=...; provider=<apelido>; latency_ms=...`, rodízio de provedores, variações, segredo plantado, servidor que repete a chave). **Não** depende do `omnirouteFalso.js` das etapas 9 e 10 (que outro agente está mudando) |
| `tests/test-rota-privada-admin.js` (`test:rotaprivadaadmin`) | A rota de administração, num processo só |
| `tests/test-script-cabecalho-omniroute.js` (`test:scriptcabecalho`) | O script como processo de verdade, com o bloqueio de integração externa |
| `docs/relatorios/RELATORIO_ETAPA13_PERFIL_PRIVADO_PREPARADO.md` | Este relatório (privado) |

**Alterados** (edições pontuais)

| Arquivo | Mudança |
|---|---|
| `src/core/api/admin.js` | A importação do `criarPedidoDeVerificacao`, o limite criado por `createAdmin` (em memória) e o método `verificarRotaPrivada(ctx, confirm)` (dono, `confirm: true`, auditoria, 429 no limite) |
| `src/core/api/server.js` (CRLF) | A rota `POST /v1/admin/ia/rota-privada/verificar` (4 linhas) |
| `src/core/security/routeGuard.js`, `src/core/security/permissionMatrix.js` | A ação `admin.ia_rota_privada` (`modifies`, `SSDDD`: só o dono, com confirmação; somente leitura nega em `enforce`) e a ligação da rota a ela |
| `package.json` (CRLF), `scripts/run-ci.mjs` (CRLF), `README_TESTES.md` (CRLF) | Os dois scripts `test:*`, as duas suítes na CI e as descrições |
| `docs/content_pt/YUI_API.md`, `ENVIRONMENT.md`, `GATEWAY.md` | A rota documentada (público) e o link para o `PERFIS_IA.md` |

**Não tocados:** `src/cerebro/conversa.js`, `pesquisa.js`, `comentario.js`, `src/cerebro.js`, `src/cerebro/painel.js`, `src/services/tts/*`, `src/core/tools/*`, `src/core/skills/*`, `src/integrations/*`, `tests/helpers/omnirouteFalso.js`, `llmHandler.js`, `mcpToolPanelHandler.js`, `mcp_tools.json`, `soak-dois-processos.mjs`, `docs/README.md` e o app. Também **não foi preciso mexer** em `src/core/ai/rotaPerfil.js`, `perfis.js` e `decisaoOmniRoute.js` (a verificação já tinha tudo o que a rota precisa).

**O cérebro:** o `createCerebroAdmin` espalha (`...admin`) o `createAdmin` de sempre, então o método chega ao cérebro sem uma linha a mais em `painel.js` nem em `cerebro.js` (e a verificação acontece no processo do cérebro, o dono das chamadas de IA e do estado da rota). Um teste prova isso (o admin do cérebro expõe o pedido e serve a rota pela API).

## 2. A rota de administração

`POST /v1/admin/ia/rota-privada/verificar` com `{"confirm": true}`.

- **Só o dono** (membro 403, sem token 401) e **só com o booleano** `confirm: true` (400 com qualquer outra coisa). Nada é enviado nem auditado nesses casos.
- **Só PEDE:** chama `verificarRotaPrivada({ origem: 'pedido', desbloquear: true })`, que mantém a rota bloqueada se a sonda falhar. Quem libera uma rota bloqueada é uma sonda **válida** (cabeçalho lido pelo leitor estrito, provedor da lista). O módulo novo não escreve no estado da rota.
- **Limite de repetição:** 3 pedidos a cada 10 minutos por `createAdmin` (em memória; reinicia com o processo). O 4º é `429` **sem sonda**, com a auditoria `admin.ia.rota_privada.recusado`. Pedidos ao mesmo tempo contam cada um, mas dividem **uma** sonda só. **Sem o perfil privado (ou com a configuração incompleta) o pedido não gasta nada e não conta no limite.**
- **Resposta em palavras fixas:** `{ ok, estado, motivo, liberada, sondaEnviada, mensagem }`. `estado` é um de `desligada`, `incompleta`, `nao-verificada`, `validada`, `nao-validada`, `bloqueada`; `motivo` é uma palavra fixa (`[a-z-]`, sem partes como `sk`, `bearer`, `secret`...) ou `null`, e qualquer coisa estranha vinda de baixo vira `outro`; um estado desconhecido vira `nao-validada` (nunca liberada); só `validada` dá `liberada: true`. Nunca chave, cabeçalho, combo, endereço, provedor citado nem conteúdo.
- **Auditoria:** `admin.ia.rota_privada.verificar` (estado, motivo, `sondaEnviada`) a cada pedido do dono.
- **Política:** ação própria `admin.ia_rota_privada` (`modifies: true`, `SSDDD`): em `enforce` o dono (no PC e pelo app, que manda `confirm: true`) passa; membro e `YUI_READ_ONLY=true` são barrados (403 com a ação); em `observe` só registra.
- **Processo único:** o mesmo `createAdmin` responde `desligada` (sem perfil) ou a verificação normal.

## 3. O script do dono

`node scripts/testar-cabecalho-omniroute.mjs --modelo <combo> [--url ...] [--permitidos a,b] [--repetir N] [--timeout S]` (ajuda em português com `--ajuda`).

- **A chave:** só pela variável `OMNIROUTE_KEY`. Um argumento `--chave`, `--key`, `--token`... é recusado (código 2) sem repetir o valor; um argumento desconhecido ou solto também nunca é repetido. Toda a saída passa por um filtro (a chave inteira, pedaços de 10 caracteres dela e qualquer coisa com cara de segredo viram `[apagado]`), e o **corpo da resposta e o texto de erro do servidor nunca são impressos**.
- **A chamada:** UMA chamada mínima por vez (`POST /v1/chat/completions`, sem streaming, `max_tokens` 8, a frase fixa "Responda apenas: ok", `redirect: 'error'` para a chave não seguir um redirecionamento). A URL aceita com ou sem `/v1` e não pode levar usuário, senha nem parâmetros.
- **O relatório:** o status HTTP; o `X-OmniRoute-Decision` **filtrado** (só `strategy`, `provider` e `latency_ms` de aparência segura; JSON mostra só os campos; texto livre vira "[apagado]"); o **apelido lido pelo leitor ESTRITO** da Yui (`lerDecisaoEstrita` com `{ formato: 'pares', campoProvedor: 'provider' }`); a estratégia; a latência; o `X-OmniRoute-Provider` (com aviso se discordar); e o veredito ("o cabeçalho nomeia UM provedor" ou o que faltou). Com `--permitidos` o apelido é conferido contra a lista; com `--repetir` (1 a 20) o resumo diz se o provedor **mudou**.
- **Códigos de saída:** 0 nomeia um provedor (e está na lista); 2 uso errado; 3 sem `OMNIROUTE_KEY`; 4 sem resposta; 5 HTTP de erro ou corpo que não é resposta de chat; 6 cabeçalho ausente; 7 cabeçalho ilegível; 8 fora da lista. Com `--repetir` vale o primeiro código diferente de zero; servidor que não responde ou recusa a chave (401, 403, 404) para as outras chamadas.

## 4. Documentação pública (`docs/content_pt/PERFIS_IA.md`)

Os perfis, a configuração (`YUI_IA_PERFIS` e `YUI_IA_PERFIS_ARQUIVO`, com o exemplo do privado usando **apelidos** e a definição estrita), os estados da rota, a sonda, a rota de administração, como rodar o script (PowerShell e Bash, argumentos e códigos de saída) e a **lista de condições** para ligar o privado (combo só de provedores autenticados e que não usem o conteúdo para treino; chave vinculada ao combo; apelidos conferidos pelo teste real; o cabeçalho mostrando o provedor que de fato respondeu; a `decisao`; uma sonda válida; o limite de a resposta de uma violação já ter saído; ensaiar com a chave de teste). Sem nomes pessoais. O link foi acrescentado no `GATEWAY.md`, no `ENVIRONMENT.md` e na tabela da `YUI_API.md` (não existe um índice em `docs/content_pt`; `docs/README.md` não foi editado).

## 5. Testes e resultados

| Verificação | Resultado |
|---|---|
| `npm run test:ci` no padrão (`sql.js`) | **75/75** suítes (eram 73; entram `test:rotaprivadaadmin` e `test:scriptcabecalho`); 22 com o bloqueio próprio, 52 sob o bloqueio do CI, 1 declarada no registro |
| `npm run test:ci` com `YUI_DB_NATIVE=*` | **75/75** suítes |
| `npm run test:rotaprivadaadmin` (novo, na CI, sob o bloqueio) | **19/19**, ~2 s |
| `npm run test:scriptcabecalho` (novo, na CI, com o bloqueio próprio nos processos que abre e nenhuma exceção declarada) | **20/20**, ~15 s |
| `npm run test:docssync` | **14/14** |
| `npm run test:routes`, `test:security`, `test:importgraph`, `test:diagnostico`, `test:pilotoapp`, `test:cobertura-bloqueio` (as que tocam a rota nova, a matriz, o grafo e o bloqueio) | passaram, dentro das duas rodadas da CI |
| `npm run test:tts-ia` (fora da CI) | **67/68**. A única falha, `fontes: ... fim de linha CRLF preservado`, é do ambiente deste worktree, **não** da mudança: a última linha desse teste exige `src/core/persona.js` em LF, e neste worktree ele é CRLF (a cópia do git com `core.autocrlf=true` troca o fim de linha de todos os arquivos); o arquivo não foi tocado |
| `npx tsc --noEmit` (do app, a única pasta com `tsconfig.json`) | passou (código 0, sem saída) |
| App (`cd apps\yui-app && npm test`) | **não rodei**: o app não foi tocado |
| Fim de linha | o conferidor, nos 17 arquivos novos ou mexidos: **0 mistos** (os arquivos que já eram CRLF continuam CRLF puro: `server.js`, `package.json`, `run-ci.mjs`, `ENVIRONMENT.md`, `YUI_API.md`, `GATEWAY.md`, `README_TESTES.md`, e os novos de `docs/content_pt` seguem o padrão da pasta; os novos de `src`, `scripts` e `tests` são LF) |
| Processos e pastas temporárias | nenhum processo meu sobrou; os testes apagam as próprias pastas (nenhuma `yui-rota-privada-*` nem `yui-bloqueio-*` minha em `%TEMP%`); a junção `node_modules` do worktree e a do app foram removidas só como junção (as pastas de verdade continuam intactas) |

Duas observações de método, com franqueza: (1) a primeira rodada do `test:ci` deu 66/75 porque as 9 suítes com **processos de verdade** copiam o código para uma pasta temporária e ligam a `node_modules` do worktree, e eu ainda não tinha criado a junção (as suítes de um processo só achavam as dependências subindo as pastas); criei a junção, como pedem as regras, e refiz as duas rodadas: 75/75. (2) A `tests/helpers/omnirouteFalso.js` não foi aberta nem editada: os dois testes novos usam só o `omnirouteCabecalhoFalso.js`.

**Prova de que o bloqueio de integração externa vale:** `test:rotaprivadaadmin` roda sob o bloqueio que a CI abre (a única "rede" é a porta do OmniRoute falso, aberta pelo próprio teste); `test:scriptcabecalho` abre os processos do script com o bloqueio próprio (`criarBloqueioTemporario`, `liberar: {}`): as portas permitidas são a do servidor falso e, na prova da "conexão recusada", uma porta que o próprio teste abriu e fechou. Nenhuma tentativa bloqueada em nenhuma das duas (o teste confere o registro no fim).

## 6. Mutações

Conferi por **mutação** (uma mudança por vez no código de produção, rodando as suítes novas e restaurando o arquivo, conferido por hash SHA-256 byte a byte): **19 de 19** detectadas (o pedido era no mínimo 6). As quatro que o briefing pediu estão em negrito.

| # | Mutação | Quem derrubou |
|---|---|---|
| M1 | **A rota desbloqueando sem sonda válida** (a verificação que falha tira o bloqueio, em `rotaPerfil.js`) | `test:rotaprivadaadmin` (1) |
| M2 | **O membro passando** (o `verificarRotaPrivada` do admin sem `requireOwner`) | `test:rotaprivadaadmin` (4) |
| M3 | **O script imprimindo a chave** (a linha "Chave:" mostra o valor; o filtro final apaga, mas o texto fixo falha) | `test:scriptcabecalho` (1) |
| M4 | O script mostrando o valor do `provider` sem o filtro de segredo | `test:scriptcabecalho` (2) |
| M5 | **O leitor estrito aceitando um cabeçalho sem provedor** (`decisaoOmniRoute.js`) | `test:rotaprivadaadmin` (1) e `test:scriptcabecalho` (2) |
| M6 | O admin sem exigir `confirm: true` | `test:rotaprivadaadmin` (3) |
| M7 | Sem limite de repetição | `test:rotaprivadaadmin` (3) |
| M8 | O pedido sem auditoria | `test:rotaprivadaadmin` (5) |
| M9 | O motivo sem ser reduzido a palavra fixa | `test:rotaprivadaadmin` (1) |
| M10 | Um estado desconhecido passando como está | `test:rotaprivadaadmin` (1) |
| M11 | O script sem conferir `--permitidos` | `test:scriptcabecalho` (2) |
| M12 | O script aceitando a chave por argumento (a lista de nomes de chave some) | `test:scriptcabecalho` (2) |
| M13 | O `routeGuard` sem conhecer a rota | `test:rotaprivadaadmin` (2) |
| M14 | Pedidos ao mesmo tempo sem dividir a sonda (a guarda `if (estado.sonda)` some) | `test:rotaprivadaadmin` (1) |
| M15 | O pedido como `desbloquear: false` | `test:rotaprivadaadmin` (2) |
| M16 | A rota HTTP ignorando a confirmação do corpo (`confirm` sempre `true`) | `test:rotaprivadaadmin` (2) |
| M17 | A matriz sem marcar a ação como `modifies` | `test:rotaprivadaadmin` (2) |
| M18 | O script imprimindo a chave **e** o filtro final de saída sem apagar nada | `test:scriptcabecalho` (6, inclusive a varredura de TODAS as saídas) |
| M19 | O script sem a redação exata da chave e sem a checagem do valor (o servidor repete a chave) | `test:scriptcabecalho` (2) |

Achados do caminho: (1) a **primeira** rodada das mutações do script saiu "detectada" por engano, porque a suíte nova tinha um defeito próprio (uma chave só de espaços comparada com a string vazia); corrigi o teste, rodei a suíte limpa (passou) e **refiz** M3, M4, M5, M11 e M12 (todas detectadas de verdade). (2) O script tem **camadas** de proteção da chave (a redação exata, a checagem de cada valor mostrado, os padrões de segredo e a recusa da chave por argumento): por isso M3 sozinha (a linha "Chave:" mostrando o valor) só é pega pelo texto fixo; a M18 tira a última camada e aí a varredura de todas as saídas também falha. Esse é o comportamento desejado (defesa em profundidade). (3) Acrescentei um teste com uma chave **sem prefixo e curta** (que nenhum padrão reconhece) contra um servidor que a repete em todo lugar, para provar a redação exata.

## 7. Riscos e o que NÃO foi verificado

- **Nada foi testado contra o OmniRoute de verdade.** O formato do cabeçalho vem da leitura do código do 3.8.52 (feita antes, em outra rodada); os testes e o script só foram rodados contra o servidor falso. O primeiro uso real é do dono, com um combo e uma chave de teste: o script existe para isso. Em especial, **continua por confirmar** que, num combo com fallback, `provider` é o provedor que **de fato respondeu** (`--repetir` ajuda a ver, mas só uma chamada real prova).
- **O `fetch` do Node e o cabeçalho:** o script lê o valor que o `fetch` entrega; se o OmniRoute mandasse o cabeçalho repetido, o Node junta os valores com ", " e o leitor estrito falha fechado (formato desconhecido), igual à Yui.
- **A rota nunca foi exercitada com PROCESSOS de verdade** (cérebro e bot): ela foi testada num processo só, com o `createCerebroAdmin` e o `createAdmin` de verdade, a API HTTP de verdade e o OmniRoute falso. O `test:perfisiaprocessos` (que não é meu) não pede a verificação pela API.
- **O limite de repetição é em memória** (por `createAdmin`): reiniciar o cérebro zera a janela. Aceitável (o reinício já recomeça a rota), mas é bom saber.
- **Não há botão no app.** A rota existe e está documentada; a aba Admin ainda não a chama.
- **O app não foi tocado** (`tsc --noEmit` do app passou; os 75 testes do app não foram rodados porque nada lá mudou).
- **Escopo do bloqueio de integração externa:** `test:rotaprivadaadmin` roda sob o bloqueio do CI (num processo só); `test:scriptcabecalho` usa o bloqueio próprio nos processos que abre (nenhuma exceção declarada; o único alvo é a porta do servidor falso, e uma porta fechada declarada pelo teste para a "conexão recusada").

## 8. Decisões para a Liz (revisora) e para o Braga (dono)

1. **A matriz de políticas:** a ação `admin.ia_rota_privada` ficou `SSDDD` (dono no PC e pelo app com confirmação; o app já manda `confirm: true`). A alternativa é `SCDDD` (pelo app, só no computador da Yui, como a troca de chaves de IA). Qual?
2. **O limite** (3 por 10 minutos, fixo no código) está bom? Se quiserem configurável, vira variável `YUI_*` (e linha no `ENVIRONMENT.md`).
3. **Um botão no app** (Admin, IA) chamando a rota e mostrando a `mensagem`: vale a pena nesta etapa ou só quando o privado for ligado?
4. **O teste real** (do Braga, no PC dele): rodar o script com um combo e uma chave de teste, com `--repetir 5` ou mais e `--permitidos` com os apelidos esperados, e mandar a saída (ela não leva a chave). Com o resultado, a lista `provedoresPermitidos` e a `decisao` ficam confirmadas, ou o desenho do privado muda (combo com um provedor só).
5. **Texto da etapa 9 nos docs públicos:** o `ENVIRONMENT.md` e o `GATEWAY.md` (rodada da etapa 9) ainda citam "decisão da Liz" e "o Braga" e dizem que o formato do cabeçalho "é desconhecido" (já não é: está lido no código do 3.8.52). Não mexi (arquivos compartilhados e fora do escopo desta etapa), mas vale limpar na junção.
