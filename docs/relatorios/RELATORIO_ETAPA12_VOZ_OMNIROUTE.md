# Relatório da etapa 12: a voz da Yui pelo OmniRoute (a Leda do Gemini TTS)

> 18/11/2026, Alice (agente da voz). **Feito só no worktree, sem commit, sem push, sem deploy e sem tocar no notebook, no `.env` real, nos bancos reais, em `secrets/` ou em `sources/`.** O OmniRoute de verdade **não foi chamado**: tudo foi testado contra o OmniRoute FALSO em loopback. Este relatório é privado (fica fora do git).

Worktree: `D:\Projetos\Yui\.claude\worktrees\agent-a36d40277bf640be3`

## 1. O que foi construído

Um provedor de fala novo, `omniroute`, mais um da ordem do `ttsService`: `omniroute,azure,edge,sapi`. Ele manda o texto a `POST {base}/audio/speech` (a rota compatível com a OpenAI do OmniRoute 3.8.52) com o corpo exato `{ model, input, voice, response_format: "wav" }` e recebe o áudio.

- **Endereço e chave: nada novo.** São os do provedor `omniroute` que a Yui já usa para a IA (`YUI_GATEWAY_CUSTOM`, montado do `.env` e do painel por `aiSettings.js`; leitura por `loadProviders`, só leitura). O endereço de fala é o da IA sem o `/chat/completions`, mais `/audio/speech`. A chave é a primeira do cadastro, relida a cada fala (o painel muda sem reiniciar) e vai só no cabeçalho `Authorization: Bearer`. Sem esse provedor (ou desligado no Gateway, ou com endereço fora do padrão), a "porta" do provedor fecha e o motor segue para o próximo, sem erro.
- **Genérico, como pediu a coordenadora:** o modelo (`YUI_TTS_OMNIROUTE_MODELO`) e a voz (`YUI_TTS_OMNIROUTE_VOZ`) só são repassados; o prefixo `google/` não é presumido. A instrução de estilo em inglês e as marcas `<short pause>`, `<long pause>`, `<laugh>`, `<sigh>` só entram quando o modelo é do Gemini ou quando `YUI_TTS_OMNIROUTE_ESTILO` está definida; para outros modelos o texto vai puro. O áudio pode vir em **WAV** (lido em JS, sem processo) ou **MP3** (escolhido pelo Content-Type; sem ele, pelos primeiros bytes; o MP3 passa pelo `ffmpeg`).
- **Uma tentativa, prazo curto (10 s) e queda silenciosa.** Rede, 401/403, 429, 5xx, corpo vazio, WAV inválido, áudio mudo (pico abaixo de -54 dBFS), JSON no lugar do áudio, áudio enorme, lentidão, redirecionamento: tudo vira uma exceção só com código (`OMNIROUTE_*`) e o motor tenta o próximo da ordem. **Uma linha de log por falha**, só com código, status e milissegundos (nunca o texto, a chave, o endereço nem a mensagem crua de rede).
- **Porta de privacidade própria.** `YUI_TTS_OMNIROUTE=true` liga o provedor sem precisar de `YUI_TTS_CLOUD` (que continua valendo só para Edge e Azure). Texto sensível só passa com `YUI_TTS_OMNIROUTE_SENSIVEL=true` (padrão `false`): com `false` nunca vai ao OmniRoute e cai no provedor local (Azure e Edge também continuam barrados para sensível, como sempre). `sensitive` ausente ou qualquer coisa que não seja exatamente `false` conta como sensível. Texto sensível nunca entra no cache.
- **A exceção da fala sensível, com as condições da Liz.** (1) `YUI_TTS_OMNIROUTE_SENSIVEL=false` por padrão; o dono liga no `.env` dele. (2) A doc pública (`ENVIRONMENT.md`, `TTS.md`, `.env_example`) diz que no plano gratuito do Google o conteúdo enviado pode ser usado por eles para melhorar produtos, que o recomendado para conteúdo sensível é um projeto Google com cobrança, e que continuar nas chaves gratuitas é um risco aceito por quem liga a chave (sem nomes pessoais). (3) **Cada uso fica registrado:** o contador `sensitiveSent` (em `getTtsStatus().omniroute`) e uma linha `[TTS] OmniRoute: fala sensível enviada ao OmniRoute (total=N).`; nenhum log leva o texto, trecho, hash e, na fala sensível, nem o tamanho (`caracteres=-`); o cache nunca guarda texto sensível. (4) Teto diário, latência e queda para o próximo provedor continuam valendo. (5) **Credenciais nunca vão à síntese:** novo `src/services/tts/secretGuard.js` (`findSecret`) junta o mascaramento de segredos que a Yui já tem (`redact` do `panelLogs.js`, o mesmo do `alerts.js`: valores das variáveis de ambiente com nome de segredo e os formatos Google, Groq, Hugging Face, `sk-`, token de bot do Discord, `Bearer`, `?key=`), o detector de segredo da fala (`findPii`, só os tipos `token` e `secret`) e três formatos a mais (hexadecimal longo, `Bearer ...` solto, `api_key = ...`/`token: ...`/`senha: ...`). Texto com cara de segredo **não é sintetizado por nenhuma voz da nuvem** (OmniRoute, Azure e Edge, sensível ou não): o motor o manda só ao provedor local, conta o evento (`getStatus().secretBlocked`) e loga uma linha com um número (`Texto com cara de chave, token ou senha: só o provedor local pode falar (eventos=N)`), sem o trecho nem o tipo; e o provedor, chamado direto, também o recusa (`OMNIROUTE_SECRET`, sem gastar o teto nem contar como falha). Na call, a regra de dado pessoal de sempre (`pii`) já barrava esses textos antes do motor; agora há uma segunda e uma terceira trava.
- **Preparação do texto** (segunda rede; a Yui já normaliza antes): tira Markdown, emoji, links, menções, etiquetas e blocos de código; mantém as 4 marcas do Gemini; corta em fim de frase em 500 caracteres; uma frase única maior que isso não é falada pelo OmniRoute (`OMNIROUTE_TOO_LONG`, e o próximo provedor tenta).
- **Teto diário** (`YUI_TTS_OMNIROUTE_TETO_DIA`, 400): cada chamada ao OmniRoute (uma por frase) conta uma, falhas contam, cache não conta. Passado o teto, a porta fecha e o próximo provedor assume até o dia seguinte (relógio do computador da Yui), sem registrar falha nem abrir o disjuntor. Contador só em memória (reiniciar zera).
- **Cache de RAM** das falas repetidas: chave SHA-256 de modelo, voz e texto final (com estilo), até 40 entradas e 12 MB, validade de 10 minutos.
- **Latência:** cada fala logada traz `ms_rede` e `ms_total` (só números); `getTtsStatus().omniroute` mostra uso do dia, teto, acertos do cache e última, média e máxima das latências (sem texto, chave ou endereço).

## 2. Arquivos

Novos:
- `src/services/tts/providers/omniroute.js` (o provedor)
- `src/services/tts/secretGuard.js` (a guarda de segredos: `findSecret`)
- `tests/test-tts-omniroute.js` (unidade, 68 verificações)
- `tests/test-tts-omniroute-integracao.js` (integração com o OmniRoute falso, 37 verificações)

Alterados:
- `src/services/tts/config.js` (as 7 chaves, a ordem padrão, validações; `omniroute` em `KNOWN_PROVIDERS`)
- `src/services/tts/engine.js` (porta própria do provedor em `selectChain` e `probeAll`; o provedor recebe `sensitive`; segredo só no provedor local, com contador `secretBlocked`; opção `env`)
- `src/services/tts/index.js` (constrói o provedor; log de partida; bloco `omniroute` no status)
- `tests/helpers/omnirouteFalso.js` (rota `/v1/audio/speech` e variações de falha; compatível: as suítes de perfis seguem iguais)
- `package.json`, `scripts/run-ci.mjs`, `README_TESTES.md` (os dois testes novos, na CI)
- `docs/content_pt/ENVIRONMENT.md`, `docs/content_pt/TTS.md` (passo 9c), `.env_example` (as chaves, comentadas)

Não toquei em `llmHandler.js`, `mcpToolPanelHandler.js`, `mcp_tools.json`, `src/cerebro/*`, `src/core/ai/*`, `src/core/tools/*`, no app, nem na conversa, na pesquisa ou nos perfis de IA. `normalize.js` e `persona/yui-voz.md` ficaram como estavam.

## 3. Chaves novas

| Chave | Padrão | O que faz |
|---|---|---|
| `YUI_TTS_OMNIROUTE` | `false` | liga o provedor (o dono liga) |
| `YUI_TTS_OMNIROUTE_MODELO` | `google/gemini-3.8-flash-tts` | modelo, repassado como está |
| `YUI_TTS_OMNIROUTE_VOZ` | `Leda` | voz, repassada |
| `YUI_TTS_OMNIROUTE_ESTILO` | vazia (padrão calorosa em inglês só para modelo Gemini) | instrução de estilo; `nenhum` = texto puro |
| `YUI_TTS_OMNIROUTE_SENSIVEL` | `false` | deixa texto sensível ir ao OmniRoute (o dono quer `true` na produção) |
| `YUI_TTS_OMNIROUTE_TETO_DIA` | `400` | máximo de chamadas por dia |
| `YUI_TTS_OMNIROUTE_TIMEOUT_MS` | `10000` | prazo da chamada (uma tentativa) |

## 4. Como o dono liga (quando quiser; nada disto foi feito)

No notebook, no `.env`: `YUI_TTS_OMNIROUTE=true` e `YUI_TTS_OMNIROUTE_SENSIVEL=true`; reiniciar a Yui. Conferir no log `[TTS] OmniRoute ligado: modelo=google/gemini-3.8-flash-tts voz=Leda sensivel=sim teto_dia=400 ...` e, na primeira fala, `[TTS] OmniRoute: caracteres=... ms_rede=... ms_total=...`. O provedor `omniroute` precisa estar ativo no painel da IA (é de lá que vêm o endereço e a chave). O teste de chamada real continua sendo o `logs/amostras-voz/testar-omniroute-tts.ps1` do dono.

## 5. Testes e números

| Verificação | Resultado |
|---|---|
| `npm run test:ci`, motor padrão (`sql.js`) | **75/75** (eram 73; entram `test:ttsomniroute` e `test:ttsomnirouteint`, as duas sob o bloqueio de integração externa, sem nenhuma tentativa bloqueada) |
| `npm run test:ci` com `YUI_DB_NATIVE=*` | **75/75** |
| `npm run test:tts-ia` | **68/68** (com o `persona.js` em LF só durante a execução: veja o §8) |
| `npm run test:docssync` | **14/14** |
| `test:ttsomniroute` (novo, unidade) | **69** verificações |
| `test:ttsomnirouteint` (novo, OmniRoute falso em loopback) | **37** verificações |
| TTS que já existiam: `test:tts-engine` / `test:tts-output` / `test:tts-edge` / `test:tts-azure` | 151 / 84 / 12 / 9, todas passando |
| TTS opt-in rodadas direto: `test:tts-text` / `test:tts-pipeline` / `test:tts-integration` | 437 / 107 / 61, todas passando |
| App (`apps/yui-app`, `npm test`) | **74/75**: a que falha é o carimbo de `painel-web/.fonte` (hash dos fontes; no worktree o checkout vem com CRLF por causa do `core.autocrlf=true`). Falha IGUAL numa cópia do código SEM as minhas mudanças, então não vem desta etapa; na pasta principal (LF) são os 75 |
| Fim de linha | conferido em todos os arquivos tocados: nenhum misto; CRLF só nos da lista (`package.json`, `scripts/run-ci.mjs`, `ENVIRONMENT.md`, `README_TESTES.md`, `.env_example`), LF no resto |

Rodada de CI feita depois da interrupção do app (que derrubou uma execução no meio) e já com a guarda de segredos e a exceção sensível registrada.

## 6. Mutações

30 mutações, uma por vez, cada uma com o arquivo restaurado byte a byte (SHA-256 conferido) e as duas suítes novas rodadas; **as 30 foram detectadas**. A primeira rodada (21 mutações) saiu antes da guarda de segredos; a rodada final (30) é a da versão que está no worktree. Na rodada final a M26 (o mascaramento ignora o valor de uma variável de segredo) **sobreviveu** de início: o texto do teste também casava com o formato `sk-`; escrevi um teste só com um valor sem formato conhecido e ela passou a ser detectada.

| # | Mutação | Detectada por |
|---|---|---|
| M1 | texto sensível vai ao OmniRoute com `SENSIVEL=false` (a porta do provedor sempre aberta para sensível) | unidade (3) e integração (2) |
| M2 | ordem de reserva quebrada (`omniroute` por último) | unidade e integração |
| M3 | teto ignorado (na porta e na chamada) | unidade (3) e integração |
| M3b | teto ignorado só na chamada (a rajada passa do teto) | unidade (2) |
| M4 | a chave da API aparece no log | integração (varredura do log inteiro) |
| M5 | WAV inválido aceito | unidade (3) |
| M6 | formato pedido errado (`mp3` no lugar de `wav`) | unidade e integração |
| M7 | redirecionamento seguido (a chave iria junto) | unidade e integração |
| M8 | texto sensível entra no cache | unidade e integração |
| M9 | prazo ignorado (a chamada lenta nunca é cortada) | unidade (com guarda de 3 s: falha em vez de pendurar) |
| M10 | `sensitive` ausente conta como público (porta aberta) | unidade |
| M11 | validade do cache ignorada | unidade |
| M12 | o estilo não vai no texto | unidade (5) e integração (4) |
| M13 | estilo em inglês presumido para qualquer modelo | unidade e integração |
| M14 | emoji não é retirado | unidade e integração |
| M15 | a chave `YUI_TTS_OMNIROUTE` é ignorada | unidade |
| M16 | áudio mudo aceito | unidade e integração |
| M17 | `SENSIVEL` liga por padrão | unidade (5) e integração (4) |
| M18 | o motor não consulta a porta do provedor | unidade (7) e integração (3) |
| M19 | a falha não cai no próximo da ordem (o motor para na primeira) | unidade (3) e integração (17) |
| M20 | a chave vai no corpo em vez de só no cabeçalho | unidade (4) e integração |
| M21 | a guarda de segredos do motor desligada (o segredo vai à nuvem) | unidade (2) e integração |
| M22 | o motor conta o segredo mas não filtra para o provedor local | unidade (2) e integração |
| M23 | o provedor não recusa segredo quando chamado direto | unidade |
| M24 | a exceção sensível enviada não é contada | unidade (2) e integração |
| M25 | a linha da exceção sensível leva o texto | unidade e integração |
| M26 | o mascaramento ignora os valores das variáveis de segredo | unidade (o teste novo, só com o valor de uma variável) |
| M27 | a exceção sensível conta também o texto público | unidade e integração |
| M28 | a fala sensível leva o tamanho do texto ao log | unidade |
| M29 | o hexadecimal longo não é segredo | unidade (4) |

## 7. Riscos

1. **Latência esperada (não medida).** Uma chamada ao Gemini TTS devolve o WAV inteiro (sem streaming), então o tempo até o primeiro som é o de UMA frase sintetizada mais a ida e volta ao OmniRoute na rede local: a minha estimativa é de poucos segundos por frase (palpite, sem nenhuma medição com o OmniRoute real; os modelos "preview" podem ser mais lentos). Os números reais saem do log (`ms_rede`, `ms_total`) e do `getTtsStatus().omniroute` na primeira fala. O prazo é de 10 s (uma tentativa) e a resposta velha é descartada com 30 s (`YUI_TTS_STALE_SECONDS`), então uma fala muito lenta cai no Edge/Windows ou vira só texto.
2. **Fala sensível pelo plano gratuito do Google (exceção aprovada pela Liz, risco aceito pelo Braga).** Com `YUI_TTS_OMNIROUTE_SENSIVEL=true` o texto de uma resposta de conversa privada com memória pessoal vai ao OmniRoute e, por ele, às contas do Google AI Studio. Como o próprio `CONTEXTO_YUI.md` já registra para o combo `yui-gemini`, chaves gratuitas do Google podem ter o conteúdo usado por eles para melhorar produtos. A Liz recomenda um projeto Google com cobrança para conteúdo sensível; o Braga decidiu ficar nas chaves gratuitas que já tem, e isso está escrito na doc pública como risco aceito por quem liga a chave (sem nomes). Como o OmniRoute reveza 3 contas, a Yui não sabe qual atendeu (a rota de fala não lê o cabeçalho de decisão como a rota privada de IA faz), então nem dá para provar que foi uma conta paga. A exceção fica registrada (contador e linha fixa), mas só existe de fato se o texto sensível for falado (ver o ponto 3).
3. **Hoje a fala sensível nem chega ao motor na call.** O portão `decideSpeak` (`policy.js`, passo 7) nega TODA fala com `sensitive !== false` com a razão `sensitive`, antes de qualquer provedor: "a call é pública, conteúdo pessoal nunca é falado". Isso é uma regra de privacidade perante os OUTROS na call, diferente da privacidade perante o Google, e eu **não a mexi**. Resultado: `YUI_TTS_OMNIROUTE_SENSIVEL` está implementada e testada no motor (chamada direta com `sensitive: true`), mas no caminho atual da call ela ainda não muda nada. Só teria efeito quando existir um caminho que fale texto sensível (por exemplo, uma mensagem de voz na DM, que não existe no código) ou se o Braga decidir mudar essa regra.
4. **Cota do Gemini TTS no plano gratuito.** Os modelos de fala do plano gratuito costumam ter limites bem mais baixos que os de texto (poucas chamadas por minuto e por dia por chave). Não verifiquei os números atuais. O teto da Yui (400 por dia, uma chamada por frase) pode ser MAIOR que a cota real das 3 contas: quando o OmniRoute devolver 429, a Yui cai no Edge, Azure ou voz do Windows na hora. Efeito colateral: a voz pode trocar no meio da conversa (Leda numa resposta, outra voz na seguinte).
5. **A voz não troca no meio de UMA resposta.** O motor mantém o mesmo provedor para a resposta inteira (regra de antes). Se o OmniRoute falhar na 2ª ou 3ª frase de uma resposta, o resto dessa resposta não é falado (e o "O resto está no chat" também tenta o mesmo provedor). A 1ª frase sempre tem as reservas.
6. **As marcas do Gemini não chegam pelo caminho atual.** O normalizador da fala (`normalize.js`) garante que a saída nunca tem `<` nem `>`, então `<short pause>`, `<laugh>` etc. nunca passam pela cadeia da call hoje. O provedor as mantém (testado), mas para a IA usá-las seria preciso (a) a persona de voz pedi-las e (b) o normalizador preservar essas 4 marcas. Não mexi em nenhum dos dois.
7. **Teto só em memória.** Reiniciar o bot zera o contador. Com o supervisor reiniciando o bot (e as quedas), o teto efetivo por dia pode ser maior que 400. A cota real continua sendo a do Google/OmniRoute.
8. **Frase única acima de 500 caracteres.** O provedor recusa (`OMNIROUTE_TOO_LONG`) e o motor tenta o próximo provedor (que tem os limites dele), em vez de "só texto". Na prática não acontece: a Yui já divide a fala em frases de até 160 caracteres.
9. **Três falhas em 2 minutos abrem o disjuntor da nuvem por 10 minutos** (regra do motor para qualquer provedor de nuvem). Um OmniRoute fora do ar por pouco tempo deixa a Yui sem Leda por mais tempo que a queda.
10. **A chave da IA é a mesma.** A fala usa a primeira chave do provedor `omniroute` cadastrado para a IA. Se o dono criar uma chave só para a IA privada, a fala não a usa.
11. **A guarda de segredos é conservadora (pode acusar a mais).** Um texto com uma sequência longa que lembra chave, ou com o valor de uma variável de ambiente de nome "KEY/TOKEN/SECRET/PASSWORD/HASH/ARL/COOKIE" (por exemplo uma lista de palavras proibidas num `YUI_..._KEYWORDS`), fica só no provedor local: a voz sai robótica naquela frase, sem perder nada. O inverso (um segredo que não parece segredo) não é pego: a guarda reconhece formatos, não adivinha. Na call, a regra de dado pessoal (`pii`) continua sendo a primeira trava.
12. **Nada foi testado contra o OmniRoute real.** O formato do WAV (PCM 16 bits, 24 kHz, mono) e o corpo da chamada seguem o roteiro `testar-omniroute-tts.ps1` e a leitura do código do OmniRoute 3.8.52, não uma chamada de verdade.

## 8. O que não foi verificado

- **Nada ficou pendente da pausa pedida durante a stream do dono:** o CI nos dois motores, o `test:tts-ia`, o `docssync`, o app e as mutações foram refeitos depois dela, no código final, e as execuções pesadas passaram pelo lock compartilhado. Uma execução de CI foi derrubada no meio pelo reinício do app e outra foi parada por mim para mudar o código; os números do §5 são de rodadas completas. Duas coisas mudaram depois das duas rodadas completas de CI: o teste de unidade novo (de 68 para 69 verificações, só um teste a mais) e o número no `README_TESTES.md`; depois disso rodei de novo as duas suítes novas sob o bloqueio, a cobertura do bloqueio e o `docssync`.
- **App 74/75 no worktree** (o carimbo de `painel-web/.fonte`, por causa do CRLF do checkout; falha igual numa cópia sem as minhas mudanças). Não mexi no app.
- **Acidente no scratchpad compartilhado (sem dano):** vários agentes usam a MESMA pasta de scratchpad, e dois arquivos meus de nome genérico (`mutar.mjs` e `verificacao-final.sh`) foram sobrescritos por outro agente. O meu shell em segundo plano acabou lendo linhas do script dele e rodou, no worktree dele (`agent-a1605625f88655ed0`), só `npm test` do app, `tsc --noEmit` e `test:docssync` (nada que grave; o lock foi pego e solto por esse mesmo script). Meus scripts agora têm o prefixo `voz12-`. Vale avisar o outro agente de que o `mutar.mjs` e o `verificacao-final.sh` dele podem ter sido executados duas vezes.
- **Nenhuma chamada real:** nem ao OmniRoute, nem ao Google. A latência real, a cota real do Gemini TTS, o `Content-Type` e o formato exato do WAV do OmniRoute de verdade ficam para o teste do dono.
- **Sem escuta:** não ouvi nenhum áudio (o teste de "tocável" confere o formato do Discord, a duração e o pico, não a qualidade da voz).
- **Suítes opt-in não rodadas:** `test:tts-audio` e `test:tts-e2e` (usam a voz do Windows de verdade; o código que elas cobrem não mudou). Rodei diretamente, e passaram, `test:tts-text`, `test:tts-pipeline` e `test:tts-integration`, além de `test:tts-engine`, `test:tts-output`, `test:tts-edge` e `test:tts-azure`.
- **No worktree o `test:tts-ia` dá 67/68 por um artefato do checkout:** o `src/core/persona.js` vem com CRLF (o `core.autocrlf=true` converte tudo no checkout) e um teste confere que ele é LF, como na pasta principal. Passei o arquivo para LF só durante a execução e o devolvi a CRLF depois (sem diferença para o git): 68/68.

## 9. Decisões para a Liz e o Braga

1. **Falar conteúdo sensível na call?** Hoje a Yui nunca fala resposta de conversa privada numa call pública (o portão `sensitive` do `decideSpeak`). O Braga quer a Leda "inclusive nas sensíveis": se isso significa FALAR essas respostas na call (com os outros ouvindo), é preciso trocar aquela regra (decisão de privacidade perante a call, não perante o Google). Se significa só que, quando uma fala sensível existir (DM, app), ela use a Leda, a chave já está pronta.
2. **Fala sensível pelo plano gratuito do Google:** a Liz aprovou como exceção explícita e o Braga aceitou o risco (as condições dela estão implementadas: padrão `false`, aviso na doc, uso registrado, teto, latência, queda para o próximo, e credencial nunca vai à síntese). Continua valendo a recomendação da Liz de um projeto Google com cobrança para conteúdo sensível; quando o Braga mudar de ideia, basta trocar as chaves no OmniRoute (nada no código).
3. **Teto diário e cota real:** medir a cota das 3 contas para o Gemini TTS e ajustar `YUI_TTS_OMNIROUTE_TETO_DIA` (400 pode ser maior que a cota). Querem o contador em disco (sobreviver a reinícios), como foi feito para a cota de busca?
4. **Troca de voz quando o OmniRoute cai ou estoura a cota** (Leda para Edge/Azure/Windows): aceitável, ou preferem só texto quando a Leda não puder falar (tirar as reservas da ordem)?
5. **Marcas do Gemini (`<laugh>`, `<short pause>`):** querem que a IA as use? Isso pede mexer na persona de voz e no normalizador, em outra rodada.
6. **A chave da IA privada e a fala:** a fala usa a chave geral do provedor `omniroute`. Querem uma chave só para fala (precisaria de um campo novo no cadastro)?
7. **Primeiro teste real, acompanhado pelo Braga:** ligar `YUI_TTS_OMNIROUTE=true` (e `SENSIVEL=true`, se decidido) no notebook, reiniciar e conferir no log a partida e as latências da primeira fala numa call de teste.
