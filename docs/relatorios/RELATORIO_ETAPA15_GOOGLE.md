# Relatório da etapa 15 (item 4b): Google em SOMENTE LEITURA (Agenda e Tarefas; Gmail no código, travado), desligado

> PRIVADO (o coordenador o mantém fora do git). Escrito em 19/11/2026. Tudo foi construído e testado contra um **Google FALSO** em loopback; **nada do Google de verdade foi tocado**; nada foi para a produção, não houve commit nem deploy. O que NÃO foi verificado está na seção 6.

## 1. O que foi feito

Tudo nasce **desligado** (`YUI_GOOGLE=false`): sem a chave, a Yui nunca fala com o Google e o comportamento (inclusive a chamada à IA, argumento por argumento) é o de antes.

| Peça | Arquivo | O que faz |
|------|---------|-----------|
| Endereços | `src/integrations/google/endpoints.js` | O **único** lugar com os endereços reais do Google e os escopos (todos `readonly`); o Google falso só em loopback e só com `NODE_ENV=test` |
| Configuração | `.../config.js` | `YUI_GOOGLE`, `YUI_GOOGLE_GMAIL`, `YUI_GOOGLE_TOKEN_ARQUIVO`, `YUI_GOOGLE_FUSO` (padrão Brasília) |
| Arquivo da autorização | `.../arquivoToken.js` | Cliente + refresh token; gravação atômica e restrita ao dono (o `restrictFileToOwner` do canal) |
| HTTP | `.../http.js`, `.../cliente.js` | Uma chamada, prazo de 10 s, uma tentativa, sem seguir redirecionamento, resposta limitada, só códigos fixos no resultado |
| Troca do código | `.../troca.js` | A parte leve que o script e a Yui compartilham (não carrega log nem alertas) |
| Autenticador | `.../auth.js` | Renova o access token (só em memória), várias chamadas dividem uma renovação, `invalid_grant`: "precisa autorizar de novo", **avisa o dono UMA vez** (`alertOwner`) e **para de tentar**; a marca fica dentro do arquivo (o reinício não repete; arquivo novo volta sozinho); falha passageira espera 30 s |
| Fuso | `.../fuso.js` | Hoje, amanhã e semana no fuso do dono, só com o `Intl` |
| Agenda | `.../agenda.js` | `calendars/primary/events` com `timeMin/timeMax`, `singleEvents`, `orderBy=startTime`, `timeZone`; dados enxutos (título, hora, local, dia inteiro), no máximo 25 |
| Tarefas | `.../tarefas.js` | `lists/@default/tasks` pendentes (título e prazo; notas fora), com prazo primeiro |
| Dados cercados | `.../dados.js` | Todo texto do Google é limpo (sem controle, invisíveis, marcas, cabeçalhos nem colchetes) e vai CERCADO como dado não confiável; a resposta que parece chamada de ferramenta é descartada |
| Pedido do dono | `.../intencao.js` | Reconhece por código só frases curtas e inteiras ("o que tenho hoje na agenda?", "minhas tarefas", "o que tenho amanhã?", "compromissos da semana", "tenho e-mails novos?") |
| Orquestração | `.../google.js`, `.../index.js` | A pré-rota (`rotear`), as frases curtas das falhas e as linhas do relatório; `preRotaGoogle` devolve `null` NA HORA (sem Promise) com a chave desligada |
| Gmail travado | `.../gmail.js` | Listar e ler (`gmail.readonly`); só com `YUI_GOOGLE_GMAIL=true` **e** `estadoDaRotaPrivada().estado === 'validada'` (consultada a cada uso); senão **nada** é baixado, nem o token é renovado |
| Autorização única | `scripts/google-autorizar.mjs` | Roda no PC do dono: servidor só em `127.0.0.1`, PKCE S256, `state`, imprime o link (e tenta abrir o navegador), troca o código, grava o arquivo restrito; nunca imprime segredo; ignora o `token_uri`/`auth_uri` do JSON do cliente; explica em português a cópia para o notebook, o "app não verificado" e a expiração |
| Documentação pública | `docs/content_pt/GOOGLE.md` (+ `ENVIRONMENT.md` §12 e uma linha em `docs/README.md`) | O que faz, escopos, como autorizar, expiração, arquivo, chaves; sem nomes pessoais |
| Guia PRIVADO | `docs/GUIA_GOOGLE_CONSOLE.md` | Passo a passo do console do Google, com o que está confirmado e o que NÃO |

**Edições em arquivos compartilhados** (mínimas, para o coordenador juntar):

- `src/cerebro/conversa.js`: 1 `import`; 1 linha em `createChatBrain` (`rotearGoogle`, injetável); 8 linhas no começo de `step()` (a chamada e o tratamento do resultado); 1 linha no fim de `step()` (`google.revisar`). Nada mais.
- `src/reminders/morning.js`: `buildMorningReport` aceita `googleLines` (vazio = idêntico), `composeMorningReport` aceita `google` (função), `sendMorningReport` pede `compose(now, { dm: true })`.
- `src/reminders/service.js`: `createMorningComposer` passa o Google só com `dm: true` e `YUI_GOOGLE=true`.
- `package.json` (2 scripts), `scripts/run-ci.mjs` (2 suítes), `README_TESTES.md`, `docs/content_pt/ENVIRONMENT.md`, `tests/externos.json` (4 exceções: `programa:icacls` e `programa:whoami` para cada teste novo), `docs/README.md` (1 linha).

## 2. Como o cérebro usa (a pré-rota)

No começo de `step()` (o passo da conversa, que o `chat.turn` e o `/yui` usam):

1. Chave desligada: `null` na hora; nada muda.
2. A frase (a fala do PRÓPRIO autor) não é um pedido ao Google: `null`.
3. Quem pede **não é o dono** (o papel vem do cérebro, nunca do bot): `null`. O membro, o convidado e o confiável seguem o fluxo de sempre e o Google nem é consultado.
4. Conversa espontânea ou de terceiros: `null`. O dono em canal **público** ou na **voz**: uma frase curta ("Isso eu só mostro por mensagem privada."), sem consultar o Google nem a IA.
5. E-mail: só com o Gmail liberado; senão a frase curta e nada é baixado.
6. Agenda e tarefas: consulta (só `GET`). Falha: UMA frase curta ("Ainda não conectei a sua agenda do Google...", "Preciso que você autorize o Google de novo...", "Não consegui ler a sua agenda agora..."), sem a IA e sem erro técnico.
7. Com os dados: o prompt leva o bloco CERCADO (a instrução de uso fica depois da cerca) e o passo roda com `noTools`, `attachment` (nunca provedor anônimo, o mesmo tratamento do texto de anexo), `allowSearch: false` e `main: false` (a anti-repetição refaria a pergunta sem os dados); o seletor de perfil recebe `privada: true` (o perfil privado, se declarado; sem ele, o fluxo de sempre, que já nunca usa provedor anônimo); a troca é marcada como "pesquisada": **nunca entra no contexto por horas**; a resposta é conferida (`revisar`).

O `usedSearch` NÃO é usado (o bot acrescentaria o rodapé "Search" à resposta no `/yui`): a defesa contra uma "chamada de ferramenta" induzida por um título de evento é a revisão da resposta no próprio cérebro.

## 3. Resultados das verificações

| Verificação | Resultado |
|-------------|-----------|
| `npm run test:google` (novo) | **52/52** (~2,5 s sob o bloqueio de integração externa) |
| `npm run test:googleautorizar` (novo; o script de verdade, processo do Node) | **16/16** (~9 s) |
| `npm run test:ci` no padrão (pelo lock) | **75/75** suítes OK (eram 73; as 2 novas entram) |
| `npm run test:ci` com `YUI_DB_NATIVE=*` (pelo lock) | **75/75** suítes OK |
| `npm run test:docssync` (pelo lock) | **14/14** |
| `npm run test:tts-ia` (pelo lock) | **67/68**: a única falha é `fontes: ... persona.js é LF` (veja abaixo) |
| `test:cobertura-bloqueio` / `test:importgraph` | 12 / 17 OK (a de cobertura confere as 4 exceções novas contra o código) |
| `test:reminders` (211 verificações) / `test:remindersapi` (6) / `test:chatturnunidade` (30, com o SHA-256 `818a806a…` dos retratos dos prompts) | OK |
| Conferidor de fim de linha | `MISTOS: 0` (9 arquivos existentes em CRLF, 22 novos em LF) |
| App (`apps\yui-app`: testes e `tsc`) | **não rodados**: o app não foi tocado |
| Sobras | a junção `node_modules` removida (só ela; a pasta principal intacta); nenhum processo meu aberto; nenhuma pasta temporária minha sobrando (uma sobra de uma rodada antiga, `yui-google-…`, era minha e foi apagada; o teste agora apaga com mais tentativas) |

**A falha do `test:tts-ia` não é desta etapa.** O teste exige que `src/core/persona.js` seja LF, e neste worktree ele está em **CRLF** (o git do PC tem `core.autocrlf=true` e o worktree foi criado com essa conversão: `git ls-files --eol` mostra `i/lf w/crlf`); na pasta principal (`D:\Projetos\Yui`) o mesmo arquivo é LF. Não toquei no `persona.js`. Todo worktree deste PC deve dar a mesma falha; na pasta principal ela não aparece.

**Chave desligada, retratos idênticos:** além dos 19 retratos (SHA `818a806a…`, conferidos pelo `test:chatturnunidade`, que passou), o `test:google` prova que, com `YUI_GOOGLE` desligado, os argumentos da chamada à IA são **idênticos** (deep-equal) com a pré-rota padrão, com uma pré-rota `null` e com uma assíncrona `null`; que a pré-rota devolve `null` **sem Promise** (nenhum ciclo a mais no passo); que o Google não é consultado nem o arquivo lido; e que o relatório matinal tem o **mesmo SHA-256** de antes da etapa (`b88e8e39…8fcd`, gerado a partir da versão do `HEAD` antes da mudança).

## 4. Mutações (22, uma por vez no código de produção, restauradas byte a byte)

Cada mutação foi aplicada, o teste novo rodou, e o arquivo voltou ao original com o **mesmo SHA-256** (conferido a cada uma: 0 problemas de restauração). Resultado final: **22 de 22 pegas**. Duas escaparam na primeira rodada (M08 e M17); a causa era um teste fraco, não código sem prova, e os testes foram reforçados (M08: um cabeçalho inventado que a lista de marcas não cobre; M17: uma frase de várias linhas só com palavras válidas) antes da nova rodada.

| # | Mutação | Quem pegou |
|---|---------|------------|
| M01 | **o Gmail funcionando sem a rota privada** (o portão sempre aberto) | `test:google` H (4 testes: a frase exata, nenhuma chamada ao Google, nada no prompt) |
| M02 | **o membro vendo a agenda** (sem checar o dono) | `test:google` G (o membro e o Gmail do membro) |
| M03 | **o token no log** (um aviso com o access token) | `test:google` C (nenhum segredo em log, aviso ou estado) |
| M04 | **o `state` não conferido** (script) | `test:googleautorizar` (retorno forjado) |
| M05 | **a chave desligada ignorada** (`googleLigado` sempre `true`) | `test:google` A, C e G |
| M06 | **o `invalid_grant` repetindo o aviso** (sem parar de tentar) | `test:google` C (uma tentativa e um aviso só; a autorização nova) |
| M07 | o dono vendo a agenda num **canal público** | `test:google` G |
| M08 | dados do Google **sem tirar os colchetes** (a cerca furável) | `test:google` E |
| M09 | **PKCE errado** (o desafio não é o do verificador) | `test:googleautorizar` (8 testes; o Google falso confere o PKCE de verdade) |
| M10 | o **fuso ignorado** (UTC) | `test:google` A e G |
| M11 | o relatório por DM sem pedir `dm: true` | `test:google` I |
| M12 | a agenda no relatório **sem ser por DM** (o "resumo do dia" num canal) | `test:google` I |
| M13 | dados do Google **com ferramentas e provedor anônimo** (opções não aplicadas) | `test:google` G (3 testes) |
| M14 | a resposta que **parece ferramenta** não é descartada | `test:google` G |
| M15 | o arquivo de token **sem restringir a permissão** | `test:google` B (a ACL conferida de volta) |
| M16 | a marca "autorizar de novo" **não vai para o arquivo** (o reinício repete) | `test:google` C |
| M17 | a pré-rota aceita frase de **várias linhas** | `test:google` F (depois do reforço) |
| M18 | a Agenda **sem `singleEvents`** | `test:google` D |
| M19 | as Tarefas **com as concluídas** | `test:google` D |
| M20 | várias renovações ao mesmo tempo (**sem dividir uma só**) | `test:google` C |
| M21 | o script aceita o **Host de outro nome** (DNS rebinding) | `test:googleautorizar` |
| M22 | o Gmail **baixa antes de conferir a rota** | `test:google` H (3 testes) |

## 5. Riscos

1. **Privacidade da agenda (o principal):** com `YUI_GOOGLE=true` e o perfil privado de IA desligado (hoje), o texto da agenda e das tarefas vai ao provedor da cadeia de IA que responder. A conversa é tratada como sensível (a mesma regra do dono em DM): **nunca** provedor anônimo, mas é um provedor da nuvem. Se isso não for aceitável, não ligar a chave até o perfil privado estar validado (então a chamada passa a ir por ele, sem mudar o código).
2. **As perguntas por conversa só existem no cérebro separado** (`YUI_CEREBRO_EXTERNO=true`): no processo único o `llmHandler.js` não foi tocado (regra). Só o relatório matinal funciona nos dois modos.
3. **Expiração semanal** em modo "Testing" do Google (confirmado na documentação): o dono precisa rodar o script de novo; a Yui avisa uma vez. O que muda ao publicar o app **não foi confirmado**.
4. **Conflito de merge:** `src/cerebro/conversa.js` foi editado em 4 pontos pequenos (import, uma linha em `createChatBrain`, o começo e o fim de `step()`); outro agente também edita esse arquivo.
5. O relatório do painel (`admin.js`: `morningPreview` e `morningSend`) e o "resumo do dia" do chat chamam o compositor **sem** `dm: true`: nunca levam a agenda (de propósito, por privacidade). Se o Braga quiser a agenda no envio pelo painel, é passar `{ dm: true }` em `morningSend` (arquivo de outro dono; não toquei).
6. A pré-rota só reconhece frases inteiras e curtas (de propósito, para nunca capturar conversa comum); um jeito de perguntar fora das frases conhecidas vai ao modelo como sempre, que não tem os dados (diz que não sabe).
7. O texto de um evento (dado de terceiros) pode ainda influenciar o TEXTO da resposta (não as ações): o prompt é cercado, sem ferramentas, e uma "chamada de ferramenta" na resposta é descartada, mas nada impede o modelo de repetir uma frase maliciosa como texto.
8. Se o arquivo de token não puder ser regravado (pasta somente leitura), a marca de "autorizar de novo" fica só em memória: um reinício tenta uma vez e avisa de novo (o aviso tem intervalo de 24 h).

## 6. O que NÃO foi verificado (com franqueza)

- **Nada contra o Google de verdade:** nem a tela de consentimento, nem o formato real das respostas (usei o que a documentação descreve), nem o `invalid_grant` real, nem a expiração de 7 dias. O Google falso confere o PKCE, os escopos, o `state` e o formato dos pedidos, mas é uma suposição minha sobre o Google.
- Se o Google classifica cada escopo como sensível ou restrito, e se a tela de consentimento pede verificação do app para `calendar.events.readonly` e `tasks.readonly` (o script e a doc mandam conferir).
- O que muda em produção (publicar o app) e se listar os escopos no console é obrigatório em modo de teste.
- A Yui real, o Discord real e o notebook: nada foi ligado nem tocado; as conversas foram exercitadas com a IA falsa e o `createChatBrain` direto (também com o caminho de produção sem injeção na pré-rota).
- O relatório matinal real às 08:00 e o texto exato que o modelo gera para a agenda (a IA falsa só devolve o que o teste manda).
- Em Windows, a ACL do arquivo foi conferida só neste PC (usuário atual, SYSTEM e Administradores); a execução como SYSTEM no notebook não foi testada (o cérebro como SYSTEM grava com o `restrictFileToOwner`, que já é usado pelo segredo do canal).
- O app (`apps\yui-app`) não foi tocado; seus testes e o `tsc` não foram rodados (nada muda lá).

## 7. Decisões para a Liz (revisora) e para o Braga (dono)

**Para a Liz:**

1. Aprovar o **ponto de integração**: a pré-rota por código dentro de `step()` do cérebro (e não no bot), com a troca marcada como "pesquisada" (fora do contexto por horas) e **sem usar `usedSearch`** (o rodapé "Search" do `/yui` ficaria errado).
2. Aprovar o escopo da Agenda: **`calendar.events.readonly`** (o mais estreito que a leitura de eventos aceita; a Yui também aceita `calendar.readonly`).
3. Aprovar o desenho da expiração: a marca dentro do arquivo (impressão do refresh token) e o aviso de 24 h, em vez de um estado novo em banco.
4. O Gmail ficou com **duas** frases ("falta a rota privada de IA" quando a chave está ligada; "essa parte está desligada" quando não está) e o portão é consultado **a cada uso**.
5. Aceitar que o `src/cerebro/conversa.js` tem 4 pontos de edição para o merge.

**Para o Braga:**

1. **Ligar ou não `YUI_GOOGLE`**, sabendo que sem o perfil privado o texto da agenda vai a um provedor de IA da nuvem (risco 1). Recomendo ligar só depois de decidir isso.
2. Criar o projeto e o cliente OAuth ("App para computador") no console e autorizar uma vez (passo a passo em `docs/GUIA_GOOGLE_CONSOLE.md`). Na produção: `YUI_GOOGLE_FUSO=America/Cuiaba` (o padrão é Brasília, uma hora de diferença). **Não** ligar `YUI_GOOGLE_GMAIL`.
3. Aceitar a **renovação semanal** enquanto o projeto estiver em modo "Testing", ou testar publicar o app (o efeito real não foi confirmado).
4. Se quer a agenda também no relatório enviado pelo painel (hoje só o das 08:00 por DM a leva).

## 9. RODADA 2 (19/11/2026): o bloqueio da Liz, o portão da rota privada de IA

**Pedido:** dados pessoais da Agenda NÃO podem ir ao provedor de IA público ou gratuito só porque a conversa é privada. Esta rodada **substitui** o risco 1 e as decisões 1 do Braga acima: o padrão agora é fechado.

**Base:** o worktree estava na branch com o commit local `ec73e4d`; o conteúdo dele já estava em `main` (`fc1cdca`), então a branch foi levada a `main` (`git reset --hard main`, que depois avançou para `d2871f5`) e só as mudanças novas foram reaplicadas por patch (`git apply --3way`, limpo). **Nada foi commitado nesta rodada.**

**O que foi feito**

1. **O portão** (`src/integrations/google/portao.js`, novo; a regra tem uma fonte só): para a **Agenda, as Tarefas e a seção do relatório matinal**, ANTES de qualquer consulta ao Google (nem o token é renovado) e antes de qualquer dado entrar no prompt, exige-se `estadoDaRotaPrivada().estado === 'validada'`, consultado a **cada uso**. Qualquer outro estado (`desligada`, `incompleta`, `nao-verificada`, `nao-validada`, `bloqueada`, desconhecido, ou a consulta que lança) fecha: nada baixado, nenhuma IA, nenhum fallback e **uma frase fixa**: "Ainda não leio a sua agenda: falta a rota privada de IA." (Tarefas: "Ainda não leio as suas tarefas: falta a rota privada de IA."; Gmail: a que já existia). O portão fica dentro de `listarEventos` e `listarTarefas` (como já era no Gmail): quem chamar, a pré-rota ou o relatório, passa por ele. O relatório com o portão fechado fica idêntico ao de sempre.
2. **A exceção explícita do dono:** `YUI_GOOGLE_SEM_ROTA_PRIVADA` (padrão `false`; **só o texto exato `true`** liga, nada de `1`, `sim` ou `on`; só vale com `YUI_GOOGLE=true`). Dispensa o portão **só da Agenda e das Tarefas**. A chamada continua sensível (nunca provedor anônimo, seletor com `privada=true`, sem ferramentas, fora do contexto por horas). Com a rota validada vale a rota (a exceção nem é usada). Com a exceção em uso: um aviso único por processo no log, sem conteúdo, e contadores no estado.
3. **O Gmail NUNCA é dispensado:** `portaoDoRecurso('gmail')` não lê a exceção (só `YUI_GOOGLE_GMAIL=true` e a rota validada).
4. **O aviso de 24 h e o reinício:** prova por teste de que reiniciar NÃO reinicia o intervalo nem repete a notificação: um processo NOVO (alerter de verdade com o intervalo zerado e autenticador novo lendo o mesmo arquivo) **1 min, 23 h, 48 h e 30 dias depois** não manda DM, não chama o Google e **nem regrava o arquivo** (bytes e `mtime` iguais; a marca com a hora do aviso fica dentro dele).
5. **Documentação:** `docs/content_pt/GOOGLE.md` (nova seção 7 "O portão da rota privada de IA", a exceção, o modo "Testing" com expiração de cerca de 7 dias, e a lista do que NÃO foi testado: autorização real, `invalid_grant` real, expiração real e execução como SYSTEM), `ENVIRONMENT.md` §12 (a variável nova, com o aviso sobre planos gratuitos) e o guia privado `docs/GUIA_GOOGLE_CONSOLE.md`.

**Arquivos desta rodada:** novo `src/integrations/google/portao.js`; alterados `config.js`, `agenda.js`, `tarefas.js`, `gmail.js`, `google.js` (todos em `src/integrations/google/`), `tests/test-google-unidade.js`, `README_TESTES.md`, `docs/content_pt/GOOGLE.md`, `docs/content_pt/ENVIRONMENT.md` e `docs/README.md` (a linha do índice, que não estava no commit anterior).

**Testes novos (`test:google` 52 → 62):** a frase do portão; a matriz de estados (7 estados + que lança) para Agenda e Tarefas com **zero** chamadas ao Google e zero ao `/token`; o cérebro com a frase exata, nenhuma IA e nenhuma consulta, e consultado a cada uso (validada, bloqueada, validada); o relatório (nulo com o portão fechado, seção com a rota validada, e pelo compositor de verdade idêntico ao sem Google); a exceção (padrão, só `true`, só com `YUI_GOOGLE`); a exceção ligada (Agenda e Tarefas abrem, `sensitive: true`, seletor `privada=true`, sem ferramentas, relatório com a seção, UM aviso no log sem conteúdo, `viaExcecaoDoDono` contado, e a rota validada preferida); o Gmail sem exceção (nada baixado nem o token, nenhuma IA, a frase do Gmail, enquanto a Agenda do mesmo dono abre pela exceção; também com a rota REAL); a **máquina de estados real** da rota privada (sondada num OmniRoute falso: não verificada fecha, a sonda válida abre, uma resposta com provedor fora da lista BLOQUEIA a rota e o portão fecha na hora, sem nova consulta); e o reinício. Os 52 testes antigos foram ajustados só para a rota "validada" simulada (ou a exceção, nos caminhos de produção sem injeção).

**Mutações da rodada (11 novas, 33 no total, 33 de 33 pegas, todas restauradas com o mesmo SHA-256):** M23 portão ignorado na Agenda; M24 nas Tarefas; M25 **exceção valendo para o Gmail**; M26 **renovação do token antes do portão**; M27 exceção lida frouxa; M28 exceção ligada por padrão; M29 estado da rota guardado (não consultado a cada uso); M30 frase errada; M31 relatório sem o portão; M32 exceção sem `YUI_GOOGLE`; M33 portão que deixa passar "não verificada". As 22 anteriores foram repetidas (a M01 agora mira o Gmail dentro do portão) e todas continuam pegas; M16 e M06 também pegam o teste do reinício.

## 10. Verificações da rodada 2 (pelo lock), em cima do `main` `d2871f5`

| Verificação | Resultado |
|-------------|-----------|
| `test:google` | **62/62** (~3 s sob o bloqueio) |
| `test:googleautorizar` | **16/16** (~9 s) |
| `test:ci` com `YUI_DB_NATIVE=*` | **82/82** suítes OK (o `main` cresceu: eram 75 com as minhas 2) |
| `test:ci` no padrão | **81/82** na primeira passada: a única falha foi `test:ownerlock` ("retomada 2", uma corrida de 5 processos que contestam a trava, sob a carga de outros agentes rodando ao mesmo tempo). Repetida pelo lock com o mesmo executor da CI, **passou 2 vezes seguidas** (e uma vez avulsa). Não tem relação com o Google; as outras 81, inclusive as 2 minhas, passaram |
| `test:docssync` | **14/14** |
| `test:tts-ia` | **67/68**: a mesma falha ambiental de antes (`persona.js é LF`: o worktree está em CRLF por `core.autocrlf=true`, e na pasta principal o arquivo é LF; eu não toquei nele) |
| Fim de linha | `MISTOS: 0` (os arquivos que o git reescreveu ficaram em CRLF, o `portao.js` novo em LF) |
| App (`apps\yui-app`) | não rodado (não tocado) |
| Sobras | a junção `node_modules` removida ao fim (só ela); nenhum processo meu aberto; nenhuma pasta temporária minha sobrando |

**Não commitado:** as mudanças estão no worktree, em cima de `main` (`d2871f5`), para o coordenador integrar. `docs/README.md` está no índice do git (staged, pelo `git apply --3way`); o resto como modificado e o `portao.js` como novo.

## 8. Caminho do worktree

`D:\Projetos\Yui\.claude\worktrees\agent-ae4673106524e991b`
