# Relatório da etapa 8: fechar os pontos da Liz antes do piloto no app (18/11/2026)

Pedido (revisão da Liz na etapa 7, §9): antes do piloto no aplicativo, fechar ou documentar:
1. a cota de busca por hora em disco **também no processo único**;
2. o bloqueio de integração externa nos **testes de unidade com processos auxiliares** e no **atualizador**;
3. o **planejamento da aba de diagnóstico** do app;
4. o teste do **`/steam_jogo` com processos reais**, com reinício e falhas;
5. a medição no ASUS X450LD (feita depois, **em ambiente isolado**, com o OK do Braga: veja o §11).

E mais duas condições da Liz (§9 da etapa 7): a privada `pending` só retoma se o diário provar que nada saiu (e a marca vem antes do despacho), e um comentário expirado nunca entrega atrasado nem gera uma segunda entrega.

**Situação:** pronto e testado **localmente**. Nada foi commitado nem foi para a produção; o `.env` real, os bancos reais, `C:\Yui`, `C:\Tools` e o notebook não foram tocados; nenhum processo foi encerrado por PID achado em varredura (os testes encerram só o que abriram, pelo handle); nenhuma IA, buscador, Steam, Discord ou serviço externo de verdade foi chamado (tudo falso, sob o bloqueio de integração externa). Sem a chave `YUI_CEREBRO_EXTERNO`, o que o processo único manda ao provedor continua **idêntico byte a byte**: as 19 situações de sempre mantêm o SHA-256 `818a806a…c0c41` e as 4 dos comentários também são idênticas.

> **Atualização (rodada depois da revisão da Liz, §12 e §13):** o §13 muda o que este relatório diz em alguns pontos: **sem a trava do arquivo da cota, o processo não pesquisa** (a pesquisa fica indisponível; o §2.2, a tabela do §2.3 e os riscos do §8 falavam em "só na memória"); a **pesquisa pública também falha fechado** quando o diário ou a cota não gravam (o §6.1 e a decisão 4 do §10 falavam em a pública seguir como antes); a reutilização não reserva mais a vaga; e os testes externos saíram da CI. Onde este texto e o §13 divergem, vale o §13.

## 1. O que está feito, o que foi provado com processos de verdade e o que ainda é só plano

| Item | Implementado | Testado com processos de verdade | Só plano ou pendente |
|---|---|---|---|
| **1. Cota por hora em disco no processo único** | Sim: `src/search/cotaHora.js` (o dono do arquivo e a trava), `budget.refund` (sem despacho, sem cobrança), ligado no `index.js` (`unico` e `bot-separado`) e no `cerebro.js` (`cerebro`) | Sim: `test:cotahora` (um único e um cérebro disputando o arquivo, o bot separado, a saída limpa e a queda, tudo com processos de verdade) e as subidas reais do `test:separacao` (cérebro, bot separado e processo único) e do `test:steamjogo` | Ligar na produção (precisa do OK do Braga; nada vai para lá sozinho) |
| **2. Bloqueio nos testes que faltavam** | Sim: 11 testes de unidade com processos auxiliares, o `test:atualizador` (PowerShell) e o novo `test:cotahora` | Sim: cada um confere o registro e falha alto se houver qualquer tentativa de rede, DNS, UDP, programa fora da lista ou worker; as exceções estão declaradas, com o motivo, e o registro mostra quantas vezes foram usadas (§3) | Os outros testes que abrem processos e não entram no pedido da Liz (§3.4): ficam documentados |
| **3. Aba de diagnóstico do app** | O **endpoint** `GET /v1/admin/diagnostico` (só leitura, só o dono) e o módulo `src/core/diagnostico.js` | O endpoint foi lido nos **processos de verdade** (cérebro e bot) no `test:steamjogo`, depois dos cenários com conteúdo privado | A **aba** no app (a tela, o desenho e a leitura periódica) é **só plano** (§4). O front do app não foi tocado |
| **4. `/steam_jogo` com processos reais** | Sim: a Steam falsa do bot (`src/discord/steamFalsa.js`, só em teste) | Sim: `test:steamjogo` (10 testes, ~55 s): comentário normal, privado, IA fora, cérebro derrubado no meio, cérebro fora, bot derrubado no meio, prazo expirado e conteúdo privado fora dos logs, da saúde e do diagnóstico | O `/converter_moeda` de ponta a ponta continua no `test:comentarios` da etapa 7 |
| **Condição da Liz 1** (privada `pending`) | Sim: a privada cuja marca de envio não grava **não envia nada** (`TEXTO_SEM_MARCA`) | Num processo só (o `test:retomadapesquisa`, +3 testes): a marca no disco no instante do despacho, a gravação que falha e a tabela de quando a privada roda ou pede para mandar de novo | A pública segue como antes, com a falha na saúde (decisão no §10) |
| **Condição da Liz 2** (expirado e uma entrega só) | Já estava (etapa 7) | Sim, agora com processos de verdade: o cenário 7 do `test:steamjogo` (a IA responde em 9 s, o prazo é de 5 s: nenhuma edição depois) e a conferência de "uma entrega por interação" em todos os cenários | O prazo padrão é de 45 s (os testes usam 5 s, o mínimo permitido) |
| **5. Medição no ASUS** | Feita depois, em ambiente isolado (§11) | Sim, no ASUS | O Braga autorizou em 18/11/2026; o que não foi medido está no §11.6 |

## 2. Item 1: a cota de busca por hora em disco, nas duas configurações

### 2.1 Quem é o dono do arquivo

O arquivo (`search-budget-hora.json`, ao lado do `search-budget.json`) tem **um dono só** em cada configuração, e quem grava pega uma **trava de dono** ao lado dele (`search-budget-hora.json.owner`, o mesmo mecanismo da trava dos bancos: criação atômica, batimento, retomada só se o dono morreu, nunca encerra processo):

| Configuração | Quem grava | Papel |
|---|---|---|
| Processo único (sem a chave) | o próprio processo | `unico` |
| Cérebro separado | o cérebro | `cerebro` |
| Cérebro separado, o bot | **ninguém** (o bot nunca grava, nem tenta pegar a trava) | `bot-separado` |

O código está num lugar só: `src/search/cotaHora.js` (`ligarCotaHora({ papel })`). O `index.js` chama com `unico` no ramo sem a chave e com `bot-separado` no ramo do cérebro separado; o `cerebro.js` chama com `cerebro`. **Mais ninguém chama `persistirHora`** (o teste varre o `src/` para conferir). `YUI_COTA_HORA_DISCO=false` volta a só memória nas duas configurações.

### 2.2 "Nunca dois processos gravam o mesmo arquivo"

Duas camadas: (1) o bot separado nem tenta; (2) quem grava precisa da trava. O que acontece nos casos difíceis:

| Situação | O que o processo faz |
|---|---|
| A trava é de outro processo **vivo** (um processo único e um cérebro na mesma pasta, por engano) | **Não grava.** A cota fica só na memória dele, com um aviso no log e no diagnóstico (`motivo: trava-de-outro-processo`), e ele tenta de novo de tempos em tempos: se o outro sair, este assume |
| A trava é de um dono que **morreu** (queda) | Espera o prazo de abandono **em segundo plano** (não atrasa a subida do bot nem do cérebro). Enquanto isso conta só na memória; quando pega o arquivo, as buscas já contadas vão para o disco **junto** com as do arquivo, sem duplicar |
| A trava é **perdida** depois de ligada (alguém trocou a trava) | Para de gravar na hora e fica só na memória até reiniciar. Nunca volta a ler o arquivo (as buscas que ele já gravou contariam em dobro) |
| Saída normal | A trava é solta (o teste confere que o arquivo `.owner` some) |

Provas: `test:cotahora` B (6 testes, num processo só, com a trava de verdade) e C (**processos de verdade**): um processo único e um cérebro no mesmo arquivo (só o primeiro grava; o segundo conta na memória e **assume quando o primeiro sai**, com as 5 buscas de um e as 2 do outro, cada uma uma vez); o bot separado pesquisando 4 vezes sem gravar nada; a saída limpa; e a **queda** (o processo é encerrado à força, a trava fica para trás, o novo sobe na hora e assume depois do prazo, com as 2 buscas do processo que caiu de volta).

### 2.3 As regras de contagem

| Regra da Liz | Como foi atendida | Prova |
|---|---|---|
| Gravação atômica, **antes** de cada busca sair | A marca vai para o disco no `takeUser` (temporário + fsync + rename), antes de a busca ir ao provedor | `test:cotahora` A: no instante em que a busca chega ao provedor, o arquivo já tem a marca dela |
| A janela de 1 h continua certa | Cada busca volta a contar **no instante em que aconteceu** (a das 10:00 sai da conta às 11:00, não às 11:55) | `test:cotahora` A (3.º teste, o reinício às 10:55 e a vaga abrindo às 11:00) e o A6 do `test:cotalimites` |
| Nada conta em dobro | Dois reinícios seguidos, sem busca no meio, trazem as mesmas marcas; a `restoreUse` da retomada não faz nada com a cota em disco | `test:cotahora` A (1.º teste) e C (o único relê as 8 buscas, nem uma a mais) |
| Cada tentativa **realmente despachada** conta **uma** vez; uma tentativa nunca conta duas vezes por causa de uma recuperação ou de um reinício | A busca que saiu e **falhou** no provedor conta uma vez (ela saiu); a recuperação da pesquisa não conta a mesma busca de novo | `test:cotahora` A (1.º e 2.º testes) e `test:pesquisa` (a incerta e a nova tentativa contam uma cada, só quando despachadas) |
| **Sem despacho, sem cobrança** | A vaga é **reservada e gravada antes** da busca sair (dois pedidos ao mesmo tempo não furam o limite) e **devolvida** (`budget.refund`) se a busca terminar sem ter chegado a nenhum provedor: nenhum provedor ativo, todos descansando, cota mensal do provedor cheia, cancelada antes de sair, ou só aproveitou uma busca idêntica que já estava em andamento. A busca servida do cache nem chega a pedir a vaga | `test:cotahora` A (2.º teste: os 6 casos, e o reinício traz exatamente as 5 despachadas) e C (3 tentativas sem provedor num processo de verdade: nenhuma cobrança, nada novo no arquivo) |

Duas consequências a registrar: uma **queda entre a gravação e o despacho** conta uma busca que talvez não tenha saído (o lado conservador: nunca de menos); e a busca idêntica e simultânea de uma **segunda pessoa** não gasta a cota dela (ela não saiu para provedor nenhum). Está no §10 como decisão.

### 2.4 Arquivos

| Arquivo | Mudança |
|---|---|
| `src/search/cotaHora.js` (novo) | O dono do arquivo, a trava, a espera em segundo plano e o estado para o diagnóstico |
| `src/search/budget.js` | `refund(turn)` (sem despacho, sem cobrança), `desligarHora`, as buscas que já estavam só na memória vão para o disco ao pegar o arquivo, `hourlyStats.persistente` passa a significar "gravando agora" |
| `src/search/providers.js` | `runChain` conta os despachos; o `searchWeb` devolve a vaga quando nenhum saiu e na busca idêntica em andamento |
| `src/index.js` (CRLF), `src/cerebro.js` (CRLF) | Ligam o papel certo; o cérebro mostra o dono na saúde (`cotaBusca.hora`) e solta a trava no desligamento |

Os arquivos CRLF continuam CRLF (conferido, nenhum misto).

## 3. Item 2: o bloqueio de integração externa nos testes que faltavam

### 3.1 O que foi feito

Cada teste cria o próprio bloqueio (`criarBloqueioTemporario`, novo em `tests/helpers/bloqueioExternoTeste.js`), abre os processos auxiliares com `--import tests/helpers/bloqueioExterno.mjs` e `NODE_ENV=test`, e no fim chama `fechar()`, que **falha alto** se algum processo tentou rede, DNS, UDP, programa fora da lista ou worker, e mostra as exceções declaradas e quantas vezes cada uma foi usada. **Nenhuma exceção global nova**: cada teste declara só o que precisa, com o motivo, e o registro guarda qual teste abriu cada exceção.

| Teste | Processos auxiliares | Exceções declaradas (e quantas vezes usadas) |
|---|---|---|
| `test:ownerlock` | filhos que seguram a trava | nenhuma |
| `test:dbatomic` | o filho que grava e é encerrado no meio | nenhuma |
| `test:dbnative` | os filhos dos bancos e o script de migração (`banco-nativo.mjs`) | nenhuma |
| `test:context` e `test:contextnative` | os filhos do contexto por horas | nenhuma |
| `test:discordguard` | o filho do `banHandler` | nenhuma |
| `test:lockverify` | o `verificar-lock.mjs` | nenhuma |
| `test:cleanbootstrap` | o filho que cria os bancos do zero | nenhuma |
| `test:searchlimits` | o filho que lê uma página (usa o worker de leitura do HTML) | `worker:parseWorker` (1): só analisa um texto já baixado, sem rede |
| `test:backup` | o backup encerrado no meio | `programa:icacls` (2), `programa:whoami` (1): restringem a permissão da cópia em claro (sem rede) |
| `test:backupwal` | o retrato morto no meio, a trava do banco e o escritor | `programa:icacls` (2), `programa:whoami` (1) (os mesmos) |
| `test:backupoffsite` | o backup externo e o encerrado no meio | `programa:git` (46): empurra para um repositório "bare" **local**, no lugar do GitHub; `programa:icacls` (16) e `programa:whoami` (8) |
| `test:cotahora` (novo) | os processos único, cérebro e bot | nenhuma |
| `test:atualizador` (PowerShell) | o cérebro e o bot de teste que o atualizador abre | `programa:icacls` (2), `programa:whoami` (1) |
| `test:steamjogo` (novo) | o cérebro e o bot | `programa:icacls` (6), `programa:whoami` (3) (o segredo do canal) |

O `git check-ignore` do `test:dbnative` e os `git init --bare` e `git clone` do `test:backupoffsite` **rodam no processo do teste** (infraestrutura do teste, não código da Yui), por isso não entram no bloqueio.

### 3.2 O `test:atualizador` (PowerShell)

O atualizador abre o `node` por funções do `scripts/atualizar-yui.ps1` (`Testar-Subida` e `Testar-Subida-Dois`), sem passar argumentos de linha de comando. O bloqueio foi pelo **ambiente**: a ponte `tests/helpers/bloqueioParaPowerShell.mjs` cria o registro e imprime as variáveis (`NODE_OPTIONS=--import=...`, `NODE_ENV=test` e as do registro); o teste as põe no próprio processo só durante cada chamada, e confere o registro depois de cada caso. **O que estava acontecendo antes:** o bot de teste, com o token falso, **chegava de verdade ao Discord** (o login era recusado lá). Agora o login é bloqueado antes de qualquer pacote sair, e cada caso exige exatamente isso: as 4 tentativas bloqueadas esperadas (o login no Discord e a procura dos binários de mídia no PATH), e nenhuma outra. As tarefas de manutenção (downloads de dados e binários) ficam desligadas com `YUI_POLICY_MODE=enforce` e `YUI_READ_ONLY=true`, como no `test:separacao`. O `scripts/atualizar-yui.ps1` **não foi tocado** (em produção, o teste de subida continua chegando ao login do Discord, que é o objetivo dele). Antes de rodar o teste inteiro, confirmei com um teste mínimo que um `Start-Process node` herda o bloqueio.

**Um achado do bloqueio:** a primeira versão do `cotaHora.js` perguntava ao `defaultQueryProcess` se o dono da trava estava vivo, e isso chama o PowerShell para ler a hora de início (só quando o processo está vivo). O bloqueio pegou na hora (`execFileSync powershell.exe`); a pergunta passou a usar só o sinal 0 (`processExists`), sem PowerShell. Sem o bloqueio isso teria passado despercebido.

### 3.3 `tests/test-atualizador-dois.ps1`

É o mesmo arquivo do `test:atualizador` (o script do `package.json` aponta para ele). Os outros dois testes em PowerShell (`test:supervisor` e `test:atualizarpainel`) não abrem processos da Yui.

### 3.4 Os testes de ponta a ponta que ainda **não** usam o bloqueio, e por quê

| Teste | Por quê |
|---|---|
| `test:weekly-e2e-real` | A finalidade dele é ler o **post real** do r/gtaonline (Reddit de verdade). É manual, fora da CI. Fica sem bloqueio de propósito; não deve ser rodado sem necessidade |
| `test:tts-e2e` (e `--full`) | Tem a rede e o DNS bloqueados **dentro do próprio processo** (dublês), mas precisa do SAPI do Windows e do `powershell.exe` de verdade (voz Maria). Rodar sob o bloqueio exigiria liberar o PowerShell inteiro. Fora da CI |
| `test:tts-text`, `test:tts-audio`, `test:tts-pipeline`, `test:tts-integration` | Abrem um `node -e` para isolar um módulo e (no `tts-audio`) chamam `ffprobe` e `powershell` locais de verdade. Fora da lista da Liz e fora da CI; candidatos da próxima rodada, junto com a decisão sobre o PowerShell |
| `test:deezer` | Usa o Python local de verdade (`-S -c ...`) para o auxiliar do Deemix, sem rede. Depende de um programa externo real |
| `test:spotdl` | As execuções reais são o `spotdl.exe --version` do `.venv-spotdl` (se existir) e processos `node` do próprio teste; o resto é dublê |
| `test:media` | O PowerShell serve para travar um arquivo (no processo do teste), não é código da Yui |
| `test:approvals` | A CLI `yui-aprovar` conecta numa porta de **loopback aberta pelo próprio processo do teste**; o bloqueio precisaria registrar essa porta (`portaDoTeste`). Fica para a próxima rodada |
| `test:pendencias` | Roda outros arquivos de teste como filhos (para conferir o isolamento da auditoria); não é um processo da Yui |
| `test:supervisor` e `test:atualizarpainel` (PowerShell) | Testam os scripts, sem abrir processos da Yui |

## 4. Item 3: a aba de diagnóstico do app (o plano e o endpoint)

> **O que é implementado:** o endpoint e o módulo de dados. **O que é só plano:** a aba (a tela). O front do app **não foi tocado**.

### 4.1 O que a aba mostra

| Bloco | Conteúdo |
|---|---|
| **Estado geral** | `ok`, `atenção` ou `problema`, com os motivos em frases curtas (um código fixo para cada) |
| **Cérebro** | Quanto tempo está ligado; a conexão com o bot; o Discord visto pelo bot; números da conversa, da pesquisa, da retomada e dos comentários; travas perdidas |
| **Conexão** | A do app com a API é o próprio pedido (se a tela abriu, está conectada); a do cérebro com o bot é `botConectado` |
| **IA** | O backend ativo; qual provedor **responderia agora**; cada provedor com as chaves (só a **quantidade**), o descanso, os modelos, os acertos e as falhas, e o tipo do último erro (cota, autenticação, tempo, rede, servidor), sem o texto |
| **Limites de tokens** | O limite efetivo **por provedor**, para o Discord (pelo cérebro) e para o app: o configurado, a capacidade, o teto global e a origem ("padrão da cadeia do bot", "painel do Discord (gemini)", "AI_MAX_TOKENS (cortado pelo teto global)") |
| **Cotas de busca** | Por hora (global e por pessoa), por mês (por provedor), a reserva da busca automática e **a gravação em disco** (quem é o dono, se está gravando, o motivo se não estiver) |
| **Retomadas e incertas** | As pesquisas interrompidas, as incertas, as novas tentativas e as desistências (só números) |
| **Avisos de configuração** | O `avisosDeConfiguracao` de sempre (variável, problema, o que vale no lugar) |
| **Erros relevantes** | Quantos erros nas últimas 24 h e quais módulos (a etiqueta, como `IA` e `Search`), mais as reconexões do Discord. **Nunca a mensagem do erro** |
| **Bancos** | Quantos, o motor, o tamanho e quais têm alerta |

### 4.2 De onde cada dado vem hoje e o que faltava

| Dado | Já vinha de | O que faltava (agora no endpoint) |
|---|---|---|
| Estado do cérebro e conexão com o bot | `/v1/health` (`cerebro.bot`, uptime) e a saúde do cérebro pelo canal | Um pedido do app, só do dono, com os números da conversa, da pesquisa e dos comentários |
| Provedor ativo | `/v1/health` (`backends`) e `/v1/admin/gateway` | O "responderia agora" e o tipo do último erro (o roteador não guardava o código HTTP: ganhou `lastStatus`) |
| Limites de tokens efetivos | só no log e na saúde do cérebro (`limitesTokens`) | A tabela por provedor, para o Discord **e** para o app, com a origem |
| Cotas de busca | só na saúde do cérebro (`cotaBusca`) | O mês por provedor, a reserva e o dono do arquivo da cota por hora |
| Retomadas e incertas | só na saúde do cérebro e no log | Exposto como números |
| Avisos de configuração | `/v1/health` (sem login), relatório diário e log | Já existia; agora também aqui |
| Erros relevantes | relatório diário (24 h) e `/v1/admin/logs` (o **texto** das linhas) | Só a contagem por módulo, sem o texto |

### 4.3 O que é seguro expor ao app e quem pode ver

**Quem vê:** só o **dono** (o `createAdmin` confere o papel; membro leva 403, sem token 401). **Só leitura:** só `GET`, e chamar não gasta cota, não mexe no roteador e não grava nada (conferido por teste).

**O que nunca sai** (e como se garante):

| Nunca sai | Como |
|---|---|
| Texto de conversa e pesquisa privada | Nenhum campo de texto livre vem das fontes: cada seção é **reconstruída por uma lista de permitidos** (números, booleanos, identificadores curtos de provedor e modelo, palavras fixas). `soNumeros` guarda só número e booleano de um objeto de contadores |
| Ids de pessoas, servidores e canais | Chave de contador que parece id ou hash some; identificador de 12 ou mais dígitos nunca vira nome de provedor; a tag e os servidores do Discord ficam de fora (só "online ou não") |
| Segredos (chaves, tokens) | Só a **quantidade** de chaves; nenhuma variável de ambiente é copiada |
| Caminhos de arquivo | Nenhum; o arquivo da cota vira só o estado e uma palavra fixa (`motivo`) |
| O texto de qualquer erro | O último erro de um provedor vira **tipo + código HTTP**; o erro do log vira **etiqueta + contagem**, e a etiqueta só vale se for uma palavra começando por maiúscula (outra coisa vira "outras") |

**Os testes (`test:diagnostico`, 13):** (A) o formato fixo, as chaves de cada seção conferidas uma a uma; (B) **cada fonte é envenenada com um segredo** (texto de conversa privada, ids de pessoas e de servidor, chave de provedor, caminho, mensagem de erro, etiqueta de log montada com texto de fora) e a resposta inteira é conferida: nenhum deles sai, nenhuma sequência de 12 ou mais dígitos, nenhum caminho. A armadilha é conferida **antes**, com o **roteador de IA de verdade** falhando com um erro que repete o segredo (o texto fica no `lastError` dele e **não** sai no diagnóstico); (C) o estado e os motivos; (D) a rota HTTP de verdade (dono 200 sem cache, membro 403, sem token e token errado 401, POST/PUT/DELETE sem dados, ler várias vezes não muda nada); (E) o admin do cérebro com um canal falso (bot conectado, bot fora, membro barrado **antes** de qualquer pedido ao bot). Mais um teste que varre o `src/` e confere que **nenhum log de erro monta a etiqueta com texto de fora** (a única exceção é o `label` fixo do `voiceSafety`). O `test:steamjogo` lê o endpoint **nos processos de verdade** depois dos cenários privados.

**Um limite honesto:** a etiqueta do log é "a palavra entre colchetes no começo da linha", escrita pelo código. Hoje nenhuma linha de erro monta essa palavra com texto de fora (o teste confere); se alguém escrever uma, o teste falha.

### 4.4 O desenho do endpoint

`GET /v1/admin/diagnostico` (token do dono; sem corpo; resposta JSON com `Cache-Control: no-store`):

```json
{
  "versao": 1,
  "geradoEm": "2026-11-18T13:33:36.144Z",
  "modo": "cerebro-separado",
  "estado": "atencao",
  "motivos": [ { "codigo": "bot-desconectado", "texto": "O bot do Discord não está conectado ao cérebro." } ],
  "processo": { "uptimeSegundos": 8040, "memoriaMB": 92 },
  "cerebro": { "uptimeSegundos": 8040, "backend": "gateway", "ponteDoBot": false, "botConectado": false, "discordOnline": null,
               "canal": { ... }, "conversa": { ... }, "pesquisa": { ... }, "retomadaDaPesquisa": { ... }, "comentarios": { ... }, "lembretes": { ... }, "travasPerdidas": 0 },
  "ia": { "backendAtivo": "gateway", "provedorAtual": "groq", "algumDisponivel": true, "provedores": [ { "id": "groq", "chaves": 1, "alvos": [ { "modelo": "...", "disponivel": true, "ultimoErro": null } ] } ] },
  "limitesDeTokens": { "teto": 4096, "discord": { "aplica": true, "provedores": [ { "provedor": "groq", "limite": 1024, "configurado": 1024, "capacidade": 8192, "origem": "padrão da cadeia do bot" } ] }, "app": { "provedores": [ ... ] } },
  "cotasDeBusca": { "hora": { "global": { "usadas": 3, "limite": 20 }, "porPessoaLimite": 5, "persistencia": { "gravando": true, "papel": "cerebro", "motivo": null } }, "mes": [ ... ], "reservaPercentual": 20 },
  "avisosDeConfiguracao": [ { "variavel": "AI_MAX_TOKENS", "problema": "inválido (...)", "usando": 1500 } ],
  "erros": { "ultimas24h": 7, "reconexoesDoDiscord24h": 1, "porEtiqueta": [ { "etiqueta": "IA", "quantidade": 3 } ] },
  "bancos": { "total": 10, "motores": { "sqljs": 10 }, "tamanhoTotalMB": 2.3, "comAlerta": [] }
}
```

No processo único (`modo: "unico"`) a seção `cerebro` é `null` e `limitesDeTokens.discord.aplica` é `false` (o Discord no processo único usa os limites da cadeia do bot, não esta tabela). Com o bot desconectado, `discordOnline` é `null` (desconhecido) e o resto sai igual.

**O custo:** a parte cara é ler as últimas linhas dos logs (até 4 arquivos no HD do notebook). O resultado dos erros vale **60 s**, então um app que consulta a cada 30 s não faz o disco trabalhar a cada vez. O resto (o roteador de IA, as cotas, os limites) está em memória.

**Onde está o código:** `src/core/diagnostico.js` (o módulo, em Core: sem importar o bot); o método `createAdmin().diagnostico`; o `createCerebroAdmin().diagnostico` (acrescenta o estado do cérebro e o Discord visto pelo bot, só leitura); a rota em `src/core/api/server.js` (CRLF); a fonte do cérebro em `src/cerebro.js` (`cerebroParaDiagnostico`). O `src/gateway/router.js` (CRLF) ganhou `lastStatus`, só um número, e o `/v1/admin/gateway` passa a trazê-lo também.

### 4.5 O esboço da aba (só plano)

```
┌ Diagnóstico ───────────────────────────── [Atualizar] ┐   uma aba nova, só para o dono (como Admin e Arquivos)
│ ● ATENÇÃO                          gerado há 12 s      │   o estado e os motivos em frases
│   • O bot do Discord não está conectado ao cérebro     │
│   • Há variáveis do .env com valor inválido            │
├ Cérebro ───────────────────────────────────────────────┤
│ Modo: cérebro separado      Ligado há 2 h 14 min       │
│ Bot ● conectado    Discord ● online                    │
│ Conversa: 0 em andamento · Pesquisa: 1 retomada        │
├ IA ────────────────────────────────────────────────────┤
│ Backend: gateway     Responderia agora: Groq           │
│ Groq    ● ok            2 de 2 modelos · 1 chave       │
│ Gemini  ◐ descansando   45 s  (cota)                   │
├ Limites de tokens ─────────────────────────────────────┤
│ Provedor   Discord   App    Capacidade   Origem        │
│ groq        1024     1500   8192         padrão        │
├ Cotas de busca ────────────────────────────────────────┤
│ Hora: 3 de 20 (global) · 5 por pessoa                  │
│ Gravada em disco: ● sim (dono: cérebro)                │
│ Mês: tavily 12/900 · brave 3/900                       │
├ Configuração ──────────────────────────────────────────┤
│ ⚠ AI_MAX_TOKENS inválido (valendo 1500)                │
├ Erros (24 h) ──────────────────────────────────────────┤
│ 7 erros: IA 3 · Search 2 · outras 2 · 2 reconexões     │
└────────────────────────────────────────────────────────┘
```

O que a tela faz: lê a rota ao abrir e a cada 30 a 60 s enquanto estiver aberta (sem empurrar nada; sem ficar lendo com a aba fechada); cor pelo `estado` (verde, amarelo, vermelho) com o texto junto (não só a cor); a lista de `motivos` vem pronta do servidor (o app não interpreta); erro ao ler a rota mostra "não consegui consultar o servidor", como o Status de hoje. Ficam para o piloto: o tipo TypeScript do app, o método `client.admin.diagnostico()`, a tela e o teste do app.

## 5. Item 4: o `/steam_jogo` com processos de verdade

`tests/test-steam-jogo-processos.js` (`npm run test:steamjogo`, na CI, ~55 s). O cérebro (`src/cerebro.js`) e o bot (`src/index.js` com `YUI_CEREBRO_EXTERNO=true`) são **processos de verdade**, numa cópia do código em pasta temporária, com a IA falsa no cérebro, o Discord falso e a **Steam falsa** no bot, e o **bloqueio de integração externa** nos dois. O comando de barra entra pelo `interactionCreate` de verdade. Os processos sobem com `LOG_LEVEL=debug` (o máximo de linhas de log, para a conferência de vazamento valer mais).

**A Steam falsa** (`src/discord/steamFalsa.js`, só com `YUI_TESTE_STEAM_FALSA=true`, `NODE_ENV=test` e o Discord falso): troca o `axios.get` do processo para as duas rotas da loja da Steam que o `steamHandler` usa; qualquer outro endereço segue para o axios de verdade (que o bloqueio derruba). O nome do jogo devolvido é "Jogo <o que foi pedido>", para o teste conferir que o texto que a pessoa digitou **nunca** vai parar em log, telemetria nem mensagem de erro.

| # | Cenário | O que prova |
|---|---|---|
| 1 | Comentário normal (público) | O embed da Steam e o comentário numa edição só; veio do cérebro, isolado e não sensível; nada no contexto; o bot não chamou a IA dele |
| 2 | Comentário privado (a DM do Braga, com conversa privada no contexto e o nome do jogo digitado na DM) | Sensível; nada da conversa entrou no comentário (`vistos=[]`); o comentário não ficou no contexto |
| 3 | A IA falha | O embed sai sem comentário, na hora, uma vez; o cérebro avisa que a IA falhou **sem** o nome do jogo |
| 4 | O cérebro cai **no meio** | O bot espera, repete com a **mesma chave** no cérebro novo e entrega **uma vez**; o diagnóstico mostra o cérebro de pé, o bot conectado e o dono da cota por hora |
| 5 | O cérebro está **fora** | O embed sai sem comentário depois da espera (e só depois); um **segundo comando** é atendido ao mesmo tempo (a interação não trava); o comentário volta quando o cérebro volta |
| 6 | O bot cai **no meio** | Nada sai depois, nem em dobro; o diagnóstico mostra `bot-desconectado` e o Discord desconhecido; o bot novo segue comentando |
| 7 | O **prazo expira** (5 s no bot; o padrão é 45 s) | O embed sai sem comentário no prazo; a IA responde em 9 s e **nenhum comentário atrasado** sai, nem segunda entrega; o bot não ficou preso |
| 8 | **Conteúdo privado** | A conversa e o nome do jogo digitados na DM do Braga **não estão** na saída dos dois processos (de todos os que subiram), nos arquivos de log, na auditoria, nos arquivos de estado, na saúde pelo IPC, no `/v1/health` nem no diagnóstico; o texto do comentário também não vai para o log; o diagnóstico não tem nenhum id |

**Em todos os cenários** a regra é a mesma: cada interação recebe **no máximo uma** entrega (edição, resposta ou seguimento), conferida depois de esperar (`waitUntil` para a chegada; nunca lê logo depois da resposta, como combinado depois da falha intermitente). Mais: a trava da cota por hora é do cérebro (`role: cerebro`, o PID dele) enquanto ele roda e **some** na parada limpa; o bot disse "o bot não grava".

**O teste detecta de verdade?** Conferi por mutação: acrescentei temporariamente ao cérebro uma linha de log com o nome do jogo e o cenário 8 falhou na hora ("VAZOU em saída de cerebro#1"), apontando a linha. A mutação foi revertida (o arquivo ficou idêntico ao original).

## 6. As duas condições da Liz (§9 da etapa 7)

### 6.1 A privada `pending` só retoma se o diário provar que nada saiu; a marca vem antes do despacho

| Parte da condição | Como | Prova (`test:retomadapesquisa`, 25; eram 22) |
|---|---|---|
| **A marca persistente vem ANTES do despacho** | A busca é marcada `running` no disco antes de ir ao buscador (já era assim); agora há uma prova direta | "a marca de envio vem ANTES do despacho": no instante em que a busca chega ao buscador (a pausa do buscador falso), o diário **no disco** já tem a pesquisa e a busca como `running`, com o horário, na pública e na **privada (sem conteúdo: nem a consulta, nem o hash dela)** |
| **Qualquer dúvida vira "não enviar"** | **Mudança de comportamento:** se a marca **não grava** (disco com problema), a **privada não envia nada ao buscador** e a Yui diz que não conseguiu registrar (`TEXTO_SEM_MARCA`); sem a marca, um reinício não provaria o que saiu | "a marca NÃO grava": o arquivo do diário é uma pasta (nenhuma gravação consegue); a privada não faz nenhuma busca, **não cobra a cota**, responde o texto novo, não deixa nada no log e a falha de gravação aparece na saúde; a **pública segue como antes**; com o disco de volta, a **mesma chave** roda **uma** vez e conta uma vez |
| **Só roda se o diário provar** | O diário só prova com `pending` e **nenhuma** etapa; o resto pede para mandar de novo | A tabela de 7 casos: `pending` sem etapa **roda** (uma busca); `pending` com uma busca `running`, com uma busca concluída, com uma página lida, `running` sem etapa, `uncertain` e `completed` → "manda de novo", **nenhuma busca, nada cobrado** |

O que o código mudou: `pesquisaRetomada.js` (`salvar` devolve se gravou; a privada sem marca não despacha; `TEXTO_SEM_MARCA`; `privadasSemMarca` na saúde) e `pesquisa.js` (usa o texto certo da desistência).

**Limite que fica (decisão no §10):** um arquivo do diário **ilegível** é apagado na subida (nunca guardado ao lado: podia ter conteúdo privado). Se ele tinha uma busca privada em andamento, não há o que provar e a mesma chave, repetida, rodaria como nova. A gravação é atômica (temporário + rename), então isso exige um disco com defeito; o risco é registrado, não resolvido.

### 6.2 Um comentário expirado nunca entrega atrasado; a mesma interação nunca gera duas entregas

Já estava na etapa 7 (a unidade). Agora com processos de verdade: o cenário 7 do `test:steamjogo` (a IA responde em 9 s, o prazo é de 5 s; o embed sai sozinho, e a edição única não traz o comentário; esperando passar do instante da resposta atrasada, nenhuma entrega nova; e o bot continua comentando) e a conferência de "no máximo uma entrega por interação" nos 8 cenários, inclusive com o cérebro e o bot derrubados no meio.

## 7. Testes e resultados

| Verificação | Resultado |
|---|---|
| `npm run test:ci` no padrão (`sql.js`) | **63/63** suítes (eram 60: entraram `test:cotahora`, `test:diagnostico` e `test:steamjogo`) |
| `npm run test:ci` com `YUI_DB_NATIVE=*` | **63/63** suítes |
| App (`cd apps/yui-app && npm test`) | **58/58** |
| `npm run test:tts-ia` (fora da CI, cobre o `llmHandler`) | **68/68** |
| `npm run test:docssync` | **14/14** |
| `npm run test:cotahora` (novo, na CI) | **11/11**, ~12 s |
| `npm run test:diagnostico` (novo, na CI) | **13/13**, ~3 s |
| `npm run test:steamjogo` (novo, na CI) | **10/10**, ~55 s sozinho e ~72 s dentro da CI |
| `npm run test:retomadapesquisa` (ampliado) | **25/25** (eram 22: +3 das condições da Liz) |
| `npm run test:cotalimites` (um teste ajustado ao `ligarCotaHora`) | **12/12** |
| `npm run test:separacao` (ampliado: o dono da cota por hora nas subidas reais) | **22/22** |
| `npm run test:atualizador` (PowerShell, fora da CI, com o bloqueio) | **23 verificações**, ~17 s |
| Com o bloqueio (§3): `test:ownerlock` / `dbatomic` / `dbnative` / `context` e `contextnative` / `discordguard` / `backup` / `searchlimits` / `lockverify` / `cleanbootstrap` | **13** / **14** / **19** / **67** e **67** / **15** / **14** / **42** / **8** / **1** |
| Com o bloqueio: `test:backupwal` e `test:backupoffsite` | **237** e **36** verificações |
| `npm run test:interactionlimits` (fora da CI) | **56/56** |
| `npm run test:healthreport`, `test:panel`, `test:core-api`, `test:gateway`, `test:routes`, `test:security`, `test:search`, `test:channel`, `test:pesquisaunidade`, `test:chatturnunidade`, `test:comentariosunidade` | todos passam (também dentro da CI) |
| Retrato do que o processo único manda ao provedor: as 19 situações de sempre | **idêntico** byte a byte (SHA-256 `818a806a…c0c41`, o mesmo de antes) e as 4 situações dos comentários **idênticas** (antes e depois, servidor e DM) |
| Fim de linha | conferido em cada arquivo mexido ou novo: **nenhum misto**; `index.js`, `cerebro.js`, `server.js`, `router.js`, `painel.js`, `package.json`, `run-ci.mjs`, `ENVIRONMENT.md` e `test-separacao.js` continuam CRLF e os LF continuam LF; `mcp_tools.json` e `mcpToolPanelHandler.js` não foram tocados |

**Prova de que o bloqueio pega de verdade:** (1) o bloqueio acusou na hora o `execFileSync powershell.exe` da primeira versão do `cotaHora.js` (§3.2); (2) o `test:atualizador` mostra as 4 tentativas bloqueadas esperadas em cada subida (o login no Discord com o token falso, que antes saía de verdade); (3) a mutação do §5 (um log com o nome do jogo) derruba o `test:steamjogo`.

**Falhas antigas fora da CI** (as mesmas das rodadas anteriores; conferi que **não** mudaram com esta etapa): `test:researchentries` (3: o `+yui` com pré-rota, o Q28 e a que confere que o `server.js` é LF puro, e ele é CRLF na pasta de trabalho; as três falham do mesmo jeito com a devolução da cota desligada) e `test:llmlimits` (o `await` sem fim da linha 477: termina com o código 13 depois dos testes que rodam).

Comandos longos rodaram em segundo plano; nenhum monitor ou comando ficou rodando no fim. Pastas temporárias: os testes novos e os ampliados apagam as próprias (o bloqueio temporário também sai ao encerrar o processo, mesmo se o teste falhar antes do `fechar()`); apaguei à mão as duas que sobraram de uma execução minha que caiu no começo.

## 8. Riscos

- **Sem a chave (como está a produção):** o que o processo único manda ao provedor é idêntico (as 19 situações e as 4 dos comentários, o mesmo SHA-256). Mudou o que **não** vai ao provedor: o processo único agora grava `secrets/search-budget-hora.json` e a trava `.owner` ao lado (só quando a etapa 8 for para a produção, com o OK do Braga), e a contagem da cota por hora devolve a vaga das buscas que não saíram.
- **Disco do ASUS (HD):** a cota por hora grava a cada busca (e de novo na devolução), e a trava bate (renova a data do arquivo) a cada 15 s. Entra na medição junto com o diário da pesquisa.
- **A trava da cota depois de uma queda:** o novo processo espera o prazo de abandono em segundo plano. Enquanto espera, a cota conta só na memória dele (pode deixar passar mais buscas do que o limite por um instante, no máximo o que já estava no arquivo). Ao pegar o arquivo, tudo se junta sem duplicar.
- **Uma queda entre a gravação e o despacho** conta uma busca que talvez não tenha saído (o lado conservador).
- **A privada sem marca não pesquisa** (disco com defeito): a pessoa vê o aviso e pede de novo. É o custo de nunca repetir busca às cegas.
- **O diário ilegível** (§6.1): risco residual registrado.
- **O diagnóstico:** o "responderia agora" (`provedorAtual`) é a ordem de prioridade do roteador, não uma garantia; o tipo do último erro é uma classificação aproximada do texto quando o provedor não manda o código; o resultado dos erros vale 60 s.
- **O roteador de IA** ganhou o campo `lastStatus` (só um número) e o `/v1/admin/gateway` o traz também.
- **Testes:** o `test:atualizador` só roda no Windows (PowerShell) e está fora da CI; os que abrem `node` auxiliar sob o bloqueio dependem do `NODE_ENV=test` nos filhos (os filhos veem `NODE_ENV=test`).
- **Testado só com IA, busca, Steam e Discord falsos.** O primeiro uso real precisa ser acompanhado.

## 9. O item 5 (medição no ASUS): o roteiro (executado depois, em ambiente isolado: veja o §11)

Não é desta rodada: roda os dois processos no notebook de produção e só vale com o **OK expresso do Braga**. O script `scripts/medir-dois-processos.mjs` (só lê o `logs/supervisor-estado.json` que o supervisor já grava; não abre, não encerra e não procura processo; não lê o `.env`, os bancos nem a conversa) e o roteiro da etapa 4 (§11 e §12 do [relatório da etapa 4](RELATORIO_ETAPA4_OPERACAO.md)) já existem. O que esta rodada acrescenta ao roteiro:

1. **Antes (processo único, hoje):** o laço A da etapa 4 por 30 min. A medição **não** muda nada; com a etapa 8 no código novo, o processo único passa a gravar o arquivo da cota (só quando houver busca).
2. **Com os dois processos (modo dois):** o laço B da etapa 4 e `node scripts/medir-dois-processos.mjs 30 30` (30 min, a cada 30 s). Conferir, além de RAM e CPU: o tempo até o bot ficar pronto, a memória livre do notebook (com o OmniRoute, o BDS e o Minecraft juntos) e, **no log do cérebro, a linha** `[Cota] Cota de busca por hora em disco (dono: cerebro)` (e, no bot, "o bot não grava").
3. **O diagnóstico, só leitura:** o próprio dono lê `GET /v1/admin/diagnostico` (com o token dele; a Alice não lê o `.env`) uma vez por minuto durante a medição, para ver o estado, a persistência da cota (`gravando: true`, `papel: cerebro`) e as contagens; sem mexer em nada.
4. **Estabilidade (por dias):** o `logs\supervisor.log` (religadas, tempo de subida), o relatório diário de saúde (ele mostra os bancos e a configuração) e o diagnóstico: `estado` e `motivos` ao longo dos dias.
5. **Recuperação, pelos caminhos oficiais** (nunca encerrando processo por PID achado em varredura): "Reiniciar" pelo painel, `Stop-ScheduledTask` e `Start-ScheduledTask` da `YuiBot`, e o `scripts\atualizar-yui.ps1`. Conferir no log: a trava da cota por hora solta na saída (`.owner` some) e retomada na volta (as buscas da última hora voltam: "voltaram a contar"). Para a queda à força, o teste de ponta a ponta já cobre no PC.
6. **Critérios de parada:** memória livre abaixo de 400 MB por mais de 5 min; a CPU do cérebro ou do bot acima de 60% por mais de 5 min em repouso; mais de 2 religadas do supervisor em 1 h; qualquer `motivo` de `problema` no diagnóstico. Parar e voltar com o `YUI_CEREBRO_EXTERNO=false`, como no §12 da etapa 4.

## 10. Decisões para a Liz e o Braga

1. **A cota por hora em disco no processo único** (ligada por padrão, `YUI_COTA_HORA_DISCO=true`; o arquivo e a trava em `secrets/`): de acordo? Só vai para a produção com o OK do Braga.
2. **"Sem despacho, sem cobrança" por devolução:** a vaga é reservada e gravada antes da busca sair e devolvida se nada saiu (nenhum provedor, todos descansando, cota mensal cheia, cancelada, ou a busca idêntica em andamento). Consequência: a segunda pessoa que pede a **mesma** consulta ao mesmo tempo não gasta a cota dela. De acordo?
3. **A queda entre a gravação e o despacho conta uma busca que talvez não tenha saído** (o lado conservador). Aceitável, ou prefere gravar depois do despacho (arriscando contar de menos)?
4. **A privada sem a marca de envio não pesquisa** (e a pública segue como antes, com a falha na saúde). A pública também deve falhar fechada (nenhuma busca sem a marca)? O custo seria a pesquisa pública parar se o disco do diário falhar.
5. **O diário ilegível** (§6.1): aceitável como risco residual?
6. **A aba de diagnóstico:** de acordo com o conteúdo, a leitura a cada 30 a 60 s e o princípio "só números e palavras fixas, nunca o texto de um erro"? Quer a aba própria (como a Admin) ou uma seção dentro do Status? O aviso de configuração inválida deve aparecer também na tela inicial do dono?
7. **O bloqueio:** as exceções declaradas (`git` local, `icacls` e `whoami`, o worker de leitura do HTML) de acordo? Os testes do §3.4 ficam sem bloqueio pelos motivos dados (o SAPI e o PowerShell do TTS, o Python do Deezer, o `spotdl`, a porta do aprovador)?
8. **O prazo de 45 s do comentário:** os testes usam 5 s (o mínimo permitido); o mecanismo é o mesmo. De acordo com o 45 s para o ASUS?
9. **Próximo passo:** o piloto no app. A medição no ASUS foi feita em ambiente isolado (§11); ligar na produção continua dependendo do OK expresso do Braga.

## 11. Medição no ASUS X450LD (18/11/2026, autorizada pelo Braga)

O Braga autorizou medir no notebook ("Autorizo medir") e, em seguida, mexer nele para isso. Esta rodada usou essa autorização **só** para o que a medição precisava: uma pasta isolada e processos de teste. **Não houve** commit, deploy, mudança na `YuiBot` nem no `.env`, reinício da Yui real nem o modo de dois processos ligado na produção. O item 5 da Liz (§9 da etapa 7) fica atendido **em ambiente isolado**; o resto continua pendente (veja "O que NÃO foi medido").

### 11.1 Como foi feito

- **Pasta isolada** `C:\medicao-yui`, criada e apagada no fim: o código final copiado do PC (293 arquivos, sem `.env`, sem bancos e sem segredos), um `node_modules` **copiado** de `C:\Yui` (102 MB; nunca uma junção, para que apagar a pasta jamais alcançasse a original) e um `git init` só dentro dela (os testes copiam o código por `git ls-files`).
- **Sem Discord real, IA real nem busca real:** Discord, IA e busca falsos (os mesmos dos testes do PC), token falso, API desligada e o bloqueio de integração externa em todos os processos.
- **Proteção da Yui de produção:** prioridade abaixo do normal; reserva de RAM (não começa com menos de 600 a 800 MB livres e encerra só a suíte, que é um processo aberto por ele mesmo, se a RAM livre cair abaixo de 350 MB); a saúde da produção (`/v1/health`) conferida **entre as suítes e no começo e no fim**: ok em todas as vezes. As tarefas `YuiBot` e `YuiWebApp` ficaram em execução o tempo todo.
- **Nenhum processo foi encerrado por PID achado em varredura.** Os PIDs lidos vieram do `logs/supervisor-estado.json` do próprio supervisor, que abriu os processos, só para ler contadores. A parada foi pelo arquivo `logs/supervisor.parar`.
- **No fim:** a pasta foi apagada (128 MB), depois de conferir que nenhum processo `node` a usava e que não havia junção ou link dentro dela. `C:\Yui\node_modules` e `.versao-instalada` ficaram intactos, a produção saudável.

### 11.2 Ponto de comparação: a Yui de produção hoje (processo único)

Leitura só dos contadores, 10 minutos, uma leitura a cada 30 s (20 leituras):

| Processo | RAM privada | "RAM" que o Windows mostra | CPU |
|---|---|---|---|
| Yui (o bot, `src/index.js`) | 173 MB | 16 a 37 MB | menos de 1% de um núcleo |
| App da Yui | 74 MB | 22 MB | menos de 1% |
| Painel web | 26 MB | 22 MB | menos de 1% |
| BDS Server | 25 MB | 21 MB | menos de 1% |
| OmniRoute (2 processos) | 451 MB + 52 MB | 41 e 18 MB | menos de 1% |
| **Soma** | **~800 MB** | | |

RAM livre do notebook: 1.610 a 1.652 MB de 3.979 MB. CPU do notebook inteiro: média de 1%, máximo de 5%. **Atenção:** a coluna "RAM que o Windows mostra" (working set) é encolhida pelo Windows nos processos ociosos e não serve para somar; vale a RAM **privada**.

### 11.3 Os dois processos em repouso (supervisor + cérebro + bot)

Supervisor de verdade (`src/supervisor.js`, modo dois processos), Discord, IA e busca falsos, **10 minutos, 20 leituras, uma mensagem falsa por rodada** (o Braga em DM e um membro no servidor, alternando), 40 respostas entregues:

| Processo | RAM privada (mín. / média / máx.) | "RAM do Windows" (média) | CPU |
|---|---|---|---|
| Supervisor | 21 / 22 / 23 MB | 47 MB | 0,0% de um núcleo |
| Cérebro | 103 / 105 / 106 MB | 83 MB | 0,1% |
| Bot (com Discord falso) | 131 / 136 / **195** MB | 112 MB | 0,1% |
| **Soma das médias** | **262 MB** | | |

- **Subida:** cérebro pronto em 7,2 s, bot pronto em 7,7 s (o bot só sobe depois do cérebro); os dois prontos em **16 s** desde o comando, num HD mecânico.
- **Pico do bot (195 MB):** é só a primeira leitura, logo depois da subida; depois ele se acomoda em ~136 MB.
- **Estabilidade:** 1 início de cada processo, 0 religamentos; parada limpa pelo arquivo de parada (cérebro e bot com código 0).
- **RAM livre do notebook durante a rodada:** 1.380 a 1.448 MB (antes: 1.570 MB). Ou seja, os dois processos custaram cerca de 190 MB do que estava livre.
- **Estimativa para a produção** (**não medida**): o bot real é um pouco mais pesado que o bot com Discord falso (o de hoje, com o Discord real, tem 173 MB privados contra os 136 MB do falso). Como o bot separado faz menos que o processo único de hoje (a memória, a API e o Gateway ficam no cérebro), ele deve ficar entre os 136 MB do teste e os 173 MB de hoje. Somando supervisor (22 MB) e cérebro (105 MB) a esse bot, os dois processos ficam em **~265 a 300 MB**, contra os 173 MB de hoje: uns **90 a 130 MB a mais**, deixando perto de **1,45 GB livres** dos 4 GB.

### 11.4 As suítes de ponta a ponta no ASUS (cérebro e bot de verdade, uma suíte por vez)

| Suíte | Resultado | Tempo no ASUS | Tempo no PC |
|---|---|---|---|
| Pesquisa (rajada de 8 pesquisas de 4 pessoas, retomada, ferramenta como pedido) | 10/10 | 60 s | 47 s |
| Conversa (`chat.turn`, quedas e reinícios, gravação do turno) | **12/12 na 2ª rodada** (veja 11.5) | 78 a 98 s | 68 s |
| Comentários | 8/8 | 51 s | 59 s |
| Entrega de lembretes (bot cai no meio do envio) | 15/15 | 36 s | 22 s |
| Memória admin | 3/3 | 5 s | 2 s |
| Separação | 22/22 | 46 s | 37 s |
| Operação (supervisor, queda do bot, do cérebro e dos dois) | 21/21 | 68 s | 50 s |

- **A RAM livre mínima** durante as suítes foi de 1.330 MB; a produção ficou saudável depois de cada uma; o bloqueio de integração externa registrou **nenhuma tentativa externa** (só as exceções declaradas: `icacls`, `whoami` e, onde cabe, `powershell`).
- **Recuperação, no ASUS:** o bot morre no meio do envio de um lembrete, o supervisor o religa e a DM **não sai de novo**; o cérebro derrubado durante um passo faz o bot repetir com a mesma chave e a resposta sai **uma vez**; a gravação do turno interrompida antes e depois entra **inteira e uma vez**; "queda dos dois" volta sozinho.
- **Rajada de 8 pesquisas** (pelo IPC de saúde de cada processo): cérebro 113 MB privados e 6,2% de um núcleo; bot 131 MB e 4,7%. Em repouso: cérebro 101 MB; bot 194 MB logo na subida.
- **Subida (pelo IPC):** cérebro ~1,5 s de CPU, bot ~3,1 s de CPU e supervisor ~0,2 s. As suítes imprimem esses números com o rótulo "PC de desenvolvimento": nesta rodada eles foram medidos no ASUS.
- **Margem de tempo:** o tempo total de cada suíte no notebook ficou entre 0,9 e 1,6 vez o do PC (o PC mediu na CI completa, com outras coisas rodando ao lado). As esperas dos testes (60 s, 30 s) tiveram folga, com exceção da espera fixa de 1 s do cenário da seção 11.5.

### 11.5 A única falha, e o conserto (de um teste)

Na primeira rodada, 6 das 7 suítes passaram; a de **conversa falhou no oitavo cenário** ("o cérebro cai à força DURANTE um passo"). O produto se comportou bem: a resposta saiu uma vez, com o histórico certo. O que falhou foi uma conferência de log ("a conexão caiu no meio"). O teste derrubava o cérebro 1 s depois do "Processando...", supondo que o pedido já estivesse em andamento; no notebook, mais lento, o pedido ainda nem tinha saído do bot, então o bot só esperou o cérebro voltar (o caminho normal, sem "caiu no meio").

**Conserto:** a IA falsa passa a escrever uma linha ("chamada em andamento") quando uma chamada com atraso de teste **começa**, e o teste espera essa linha (e não 1 s fixo) antes de derrubar o cérebro. A conferência do teste não ficou mais fraca: ele ainda exige o "caiu no meio", agora com o pedido de fato em andamento. Resultado: **12/12 no ASUS (2 repetições), 12/12 três vezes no PC com o motor padrão e uma no nativo.** A primeira versão desse conserto quebrou a sintaxe do arquivo da IA falsa (um erro meu ao escrever a linha); a CI do PC apontou na hora e foi corrigida antes de qualquer repetição.

### 11.6 O que NÃO foi medido (continua pendente)

- **O Discord real:** nada de login, de cache de servidores e membros, nem de eventos reais. O bot real é mais pesado que o falso (veja a estimativa em 11.3).
- **IA, busca e rede reais**, com a latência e as quedas do Wi-Fi do notebook.
- **A tarefa agendada da `YuiBot` como SYSTEM (sessão 0)** rodando o supervisor. O teste **como SYSTEM em ambiente isolado** continua pendente (o SSH roda como o usuário `Yui`).
- **Os bancos reais** (tamanho e disco HD com a memória verdadeira) e o diário e a cota em disco com a carga de dias.
- **Os dois processos ao lado do OmniRoute, do BDS e do Minecraft** por horas: foi medida a RAM livre com tudo isso no ar, mas só por 10 a 30 minutos.
- **O atualizador, o `YuiWatchdog` e o backup** com os dois processos.

### 11.7 O que isso muda

- A conta de RAM do modo dois processos no ASUS é **~90 a 130 MB a mais** que hoje (estimativa), com ~1,45 GB livres: **cabe**, e com folga, se o resto do notebook continuar como está.
- Nenhuma suíte, incluindo as quedas e os reinícios, mostrou perda, duplicação ou travamento no ASUS.
- **Antes de ligar na produção ainda faltam:** o teste como SYSTEM em ambiente isolado, logs e painel, o app com a confirmação e o "Reiniciar" por processo, e os pontos do §11.6; e o OK expresso do Braga para o commit e o deploy (a ligação é a do roteiro do §12 da etapa 4).

## 12. Revisão da Liz (18/11/2026)

**Decisão:** etapa 8 aprovada tecnicamente, com condições. A Liz tirou desta rodada a conclusão de que a arquitetura de dois processos **cabe no ASUS** e se mostrou estável nos testes feitos, sem precisar do Neon. O piloto no aplicativo está **autorizado para o desenvolvimento local e isolado**. Continuam proibidos, sem o OK expresso do Braga: commit, migração de bancos reais, alteração do `.env` de produção, reinício da produção, ativação dos dois processos em produção e implantação do aplicativo.

| Item | Decisão da Liz |
|---|---|
| Cota por hora em disco, ligada por padrão | **Aprovada, com um único dono:** processo único = o próprio processo; dois processos = só o cérebro; o bot separado nunca grava. **Condição:** um processo sem a trava válida **não pode** continuar pesquisando com uma cota independente na memória; ele **encaminha a operação ao dono ou falha de forma controlada** (a Yui continua a conversa e avisa que a pesquisa está temporariamente indisponível). Nunca duas cotas independentes |
| Segunda pessoa com a mesma consulta | **Aprovada, sem cobrança extra**, se ela recebe o resultado de uma busca que já aconteceu. Condições: nenhuma chamada externa nova; **nunca** compartilhar resultado de pesquisa privada; nenhuma mistura de contexto, dados ou permissões entre pessoas; registrar a reutilização sem contá-la como busca nova |
| Queda entre a gravação e o despacho | **Abordagem conservadora aprovada:** reservar e registrar a cota antes do despacho. Se o processo cair nesse intervalo, a tentativa pode contar mesmo sem ter chegado ao provedor (falso consumo possível). A vaga só volta quando a **ausência de despacho for comprovada**; sem prova, a cobrança fica |
| Falha ao gravar o diário | **Falhar fechado também para a pesquisa pública:** nenhuma pesquisa externa começa sem registrar a operação de forma persistente (privada, pública, automática ou explícita). A Yui segue conversando e avisa que a pesquisa está temporariamente indisponível. **Nunca** contornar com uma cota só em memória |
| Aba de diagnóstico do app | **Primeira versão dentro da aba Status** (não uma aba própria), atualizando a cada 30 s e com botão de atualizar. Mostrar: processos (supervisor, cérebro e bot: estado e disponibilidade), conexão entre os processos, IA (provedor ativo e disponibilidade, sem credenciais), tokens (limite configurado, efetivo e alertas), pesquisa (cota usada, restante e hora da renovação), memória (RAM e estado), banco (motor, integridade e travas), fila (pendentes, em execução e incertas), lembretes (pendências e incertas) e erros sanitizados. Só leitura, só o Braga, **lista de campos permitidos**, nunca segredo, prompt nem conteúdo privado; uma falha na coleta não pode afetar o cérebro. O endpoint já feito serve de fonte |
| Exceções do bloqueio de integração externa | **Aceitas, desde que separadas:** o Reddit com respostas gravadas (se precisar da rede real, vai para uma suíte de integração à parte); TTS, Deezer, spotdl e media como testes externos **opt-in**, fora da CI normal; approvals e pendências com simulação (exceção de rede só com necessidade comprovada). Toda exceção identifica o teste, o recurso liberado e a justificativa. **Nenhuma exceção global**, e nenhum teste normal acessa serviço externo em silêncio |
| Medições no ASUS | **Quer mais uma rodada antes de dar a infraestrutura por validada** (10 minutos não bastam para estabilidade contínua): ver abaixo |
| Piloto no app | **Aprovado para o desenvolvimento local e isolado.** O objetivo é provar que o app conversa direto com o cérebro, sem duplicar memória, personalidade, regras de segurança, gerenciamento de IA, controle de permissões, histórico e contexto. Começa pelo acesso do Braga, com dados de teste, sem migrar nem alterar dados reais. **Não** é aprovado para produção só por funcionar em desenvolvimento |

**A nova rodada no ASUS (pedida pela Liz):**
1. os dois processos por **pelo menos 2 horas**, com mensagens e pesquisas simuladas em intervalos variados;
2. RAM, CPU e **crescimento de memória** monitorados;
3. **pelo menos uma reinicialização controlada do supervisor**;
4. recuperação depois da queda do cérebro e do bot;
5. conferência das cotas e dos lembretes depois do reinício;
6. conferência de que a produção continua intocada;
7. uma validação isolada da **tarefa executada como SYSTEM, na sessão 0** (não precisa ser a tarefa nem a configuração reais de produção).

Se tudo ficar estável, a infraestrutura pode ser considerada tecnicamente validada para avançar.

**No próximo relatório:** apresentar **separadamente** os resultados do teste prolongado no ASUS e os do piloto do aplicativo.

**Conclusão da Liz:** o ponto mais importante agora é provar que o cérebro continua sendo a **única autoridade** sobre memória, cotas e decisões, mesmo quando os processos falham ou reiniciam.

**Nota do coordenador (incompatibilidade com o código atual):** hoje, se a trava da cota é de outro processo vivo (ou ainda está esperando o dono morto vencer), o segundo processo conta só na memória **e continua pesquisando**. A decisão da Liz proíbe isso; é o primeiro ajuste desta rodada (§2 e §13).


## 13. Ajustes depois da revisão da Liz (18/11/2026)

**Pedido:** fechar os cinco ajustes da revisão da Liz (§12): (1) a cota por hora com **um dono só** e nenhuma cota independente em memória; (2) **falhar fechado** também na pesquisa pública; (3) a **reutilização sem cobrança**, com as condições dela; (4) a **queda entre a gravação e o despacho**, pela abordagem conservadora; (5) os testes que usam integração externa em **suítes opt-in separadas**. Ficaram de fora, de propósito (são outras rodadas): o piloto no app, a aba Status do app, a medição no ASUS e qualquer coisa fora desta lista.

**Situação:** pronto e testado **localmente**. Nada foi commitado nem foi para a produção; o `.env` real, os bancos reais, `C:\Yui`, `C:\Tools` e o notebook não foram tocados; nenhum processo foi encerrado por PID achado em varredura (os testes encerram só o que abriram, pelo handle); nenhuma IA, buscador, Reddit ou serviço externo de verdade foi chamado (tudo falso, e a CI agora roda sob o bloqueio de integração externa; as suítes externas **não foram rodadas**). Sem a chave `YUI_CEREBRO_EXTERNO`, o que o processo único manda ao provedor continua **idêntico byte a byte**: as 19 situações de sempre mantêm o SHA-256 `818a806a…c0c41` e as 4 dos comentários também (`5d82ac1d…`).

### 13.1 O que mudou, em uma tabela

| Arquivo | Mudança |
|---|---|
| `src/search/indisponivel.js` (novo) | O **aviso único** (`TEXTO_PESQUISA_INDISPONIVEL`), o erro fixo (`pesquisa indisponível`), os motivos (palavras fixas) e `resultadoIndisponivel` |
| `src/search/budget.js` | A **porta de saída** (`definirDespacho` / `despacho`); `takeUser` desfaz a reserva e recusa com `scope: "registro"` se o registro em disco não grava; `peekUser` (só confere os limites); `registrarProvedor` (a cota mensal também falha fechado, e passou a gravar com o `writeJsonAtomic`); `registrarReuso` / `reutilizadas`; `restoreUse` não conta em dobro com a porta fechada; `hourlyStats` ganha `gravacaoComFalha` e `reutilizadas` |
| `src/search/cotaHora.js` | Comanda a porta: aberta só com a trava na mão (ou `YUI_COTA_HORA_DISCO=false`); fechada esperando a trava, com a trava perdida, com erro, parada e no bot separado; `pesquisaDisponivel` no estado |
| `src/search/providers.js` | O `searchWeb` confere a porta **antes de tudo** (antes do cache, do compartilhamento e da cobrança); a busca **privada** (`privado: true`) nunca entra nas buscas em andamento nem no cache; a reutilização usa `peekUser` e não cobra; a cota mensal grava antes de cada chamada ou a chamada não sai; a vaga só volta com a ausência de despacho comprovada |
| `src/cerebro/pesquisaRetomada.js` | A marca `running` que não grava **barra a busca também na pública**; `TEXTO_SEM_MARCA` passou a ser o aviso único; `buscasSemMarca` e `gravacaoComFalha` na saúde; desfaz corretamente a etapa se a marca não grava |
| `src/cerebro/pesquisa.js`, `src/cerebro/conversa.js` | `privado` segue do agente, do ramo antigo e da busca automática até o `searchWeb`; o `/yui` leva o aviso uma vez (o caso do `chat.yui`); `pesquisa.indisponiveis` na saúde |
| `src/core/ai/researchAgent.js`, `searchManager.js` (CRLF), `llmSafety.js`, `searchIntent.js`, `manager.js`, `research.js` | O motivo `unavailable` em todos os consumidores (agente, busca automática, ramo antigo, nota ao modelo, guarda final) e `privado` no adaptador do app |
| `src/handlers/llmHandler.js` (CRLF), `src/discord/commands/ask.js` | `privado` no agente do processo único; o `/yui` do processo único leva o aviso uma vez. **Nada do que vai ao provedor mudou** (o retrato é idêntico) |
| `src/cerebro/buscaFalsa.js`, `src/cerebro.js` (CRLF), `src/core/diagnostico.js` | A busca falsa dos testes respeita a porta; a saúde do cérebro e o diagnóstico (motivo `pesquisa-indisponivel`, `pesquisaDisponivel`, `gravacaoComFalha`, `reutilizadas`) |
| `tests/externos.json` (novo) | O **registro único**: as exceções do bloqueio (teste, recurso, justificativa), as suítes da CI fora do bloqueio e os testes externos |
| `tests/helpers/coberturaBloqueio.mjs` (novo), `bloqueioExterno.mjs`, `bloqueioExternoTeste.js` | A classificação das suítes (fonte única); duas exceções novas (`programa:node`, `nome-local:<nome>`); o `criarBloqueio` recusa a exceção que não está no registro |
| `scripts/run-ci.mjs` (CRLF) | Roda cada suíte pela classificação: as "envolvidas" sobem **sob o bloqueio** e a suíte cai com qualquer tentativa externa; 3 suítes novas na lista |
| `scripts/run-externos.mjs` (novo), `package.json` (CRLF) | O executor **opt-in** (`YUI_TESTES_EXTERNOS=true`) e os scripts `test:externos` (geral e por área); os scripts dos testes externos passam por ele |
| Testes novos | `tests/test-pesquisa-falha-fechada.js`, `tests/test-cobertura-bloqueio.js`, `tests/test-weekly-e2e-gravado.js` |
| Testes ampliados | `test-cota-hora-disco.js` (reescrito para as regras novas), `test-retomada-pesquisa.js`, `test-cota-limites.js`, `test-search-skills.js`, `test-diagnostico.js`, `test-bloqueio-externo.js`, `test-approvals.js` (a CLI herda o bloqueio), `test-docs-sync.js`, `helpers/cotaHoraFilho.mjs` |
| Docs | Este relatório, `docs/arquitetura/ETAPA3_DONOS_E_CONTRATO.md` (§11.1), `docs/content_pt/ENVIRONMENT.md`, `README_TESTES.md` e uma linha no `docs/guias/CONTEXTO_YUI.md` |

Os arquivos CRLF continuam CRLF e os LF continuam LF (conferido por um script Node, nenhum misto); `mcp_tools.json` e `mcpToolPanelHandler.js` não foram tocados.

### 13.2 Item 1: um dono só, e nada de cota independente em memória

**O que a Liz proibiu:** "um processo sem a propriedade da trava deve encaminhar a operação ao proprietário ou falhar de forma controlada, nunca operar com uma cota independente em memória". **O que o código fazia:** o segundo processo contava só na memória **e continuava pesquisando**.

**Agora:** a **porta de saída** da busca externa (`budget.despacho()`) só fica **aberta** com a trava do arquivo da cota na mão, ou com `YUI_COTA_HORA_DISCO=false`. Enquanto o processo **não tem a trava**, nenhuma busca externa começa: nenhum provedor é chamado, nada é cobrado, nada é gravado, e a Yui continua conversando e responde, no lugar da pesquisa, **um texto só**:

> A pesquisa na web está temporariamente indisponível. Tenta de novo daqui a pouco.

| Situação do processo | Porta | Motivo (palavra fixa, vai ao diagnóstico) |
|---|---|---|
| Com a trava na mão (único ou cérebro) | aberta | (nenhum) |
| `YUI_COTA_HORA_DISCO=false` (**escolha explícita do dono**, não falha) | aberta, só memória, com o aviso no log | `desligada` |
| A trava é de outro processo **vivo** | fechada | `trava-de-outro-processo` |
| A trava é de um dono **morto**, ainda dentro do prazo de abandono | fechada | `dono-morto` |
| Erro ao pegar a trava | fechada | `erro-na-trava` |
| Trava **perdida** depois de ligada | fechada até reiniciar | `perdida` |
| O **bot separado** (nunca grava e nunca busca: a pesquisa dele vai ao cérebro, que é o dono) | fechada | `bot-separado` |
| Na subida, enquanto o `ligarCotaHora` ainda procura a trava | fechada (o `ligarCotaHora` começa fechando a porta) | `aguardando-trava` |

**Antes de a cota ser ligada nada pode buscar:** o `index.js` e o `cerebro.js` chamam o `ligarCotaHora` **antes** do login do Discord, do agendador, da API e dos métodos de pesquisa do canal (o teste confere a ordem). Eu tinha feito o orçamento do processo nascer fechado, mas isso derrubou suítes que usam o orçamento padrão com um buscador falso (`test:search`, `test:llmsafety`, `test:context`); voltei atrás e deixei a ordem garantida e testada.

**Onde o texto único aparece:** o agente da fila e do `/yui` (resposta no lugar da pesquisa), o ramo antigo, a busca automática (o modelo é avisado e não promete pesquisar; o `/yui` leva o aviso uma vez), o app. Nos três casos que a Liz lista (sem a trava, sem gravar o registro e a reutilização recusada pelos limites) é o mesmo texto (`src/search/indisponivel.js`).

**No diagnóstico:** o estado "sem a trava, pesquisa indisponível" é um **motivo fixo**, `pesquisa-indisponivel` (estado `atencao`; sem texto livre; não vale para o bot separado nem para a cota desligada de propósito); a seção da cota ganha `pesquisaDisponivel` e `gravacaoComFalha`.

**Prova:**

| O quê | Teste |
|---|---|
| Cada estado fecha a porta e o `searchWeb` devolve o aviso sem chamar ninguém: parado, bot separado, o segundo gravador, o dono morto, a trava perdida, o erro na trava | `test:cotahora` B (7 testes, num processo só, com a trava de verdade) |
| **Processos de verdade** sob o bloqueio de integração externa (nenhuma exceção): o único e o cérebro no mesmo arquivo (o segundo, com `saiu: 0`, nenhuma chamada ao "buscador"), o **bot separado tentando 4 vezes sem nenhuma chamada**, a saída limpa passando o arquivo adiante sem contar em dobro, a **queda** (a pesquisa fica indisponível durante a espera e volta depois, com as buscas do dono morto) | `test:cotahora` C (2 testes) |
| **A varredura dos caminhos:** só o `searchWeb` despacha (o provedor só é chamado dentro da cadeia, a cadeia só dentro do `searchWeb`); a ordem "porta, cache, compartilhar, cobrar, cadeia"; a lista **fechada** dos chamadores (`cerebro/conversa.js`, `cerebro/pesquisa.js`, `core/ai/research.js`, `core/ai/searchManager.js`, `handlers/llmHandler.js`): um chamador novo falha o teste até ser revisado; o bot separado fecha a porta antes do login; e **na prática**, com a porta fechada, o `searchForAgent`, o agente inteiro, a busca automática e o ramo antigo falham com o texto único e nenhuma chamada | `test:cotahora` F (5 testes) |
| Tudo isso pelo código de **produção** (os buscadores padrão, com o orçamento do processo) nos quatro caminhos, com cada causa | `test:falhafechada` A |
| Mutação (a regra é de verdade): tirar a porta, abrir a porta do bot e juntar a privada às buscas em andamento derrubam os testes certos (as mutações foram revertidas; os arquivos ficaram idênticos) | veja o §13.7 |

**Um caminho fora da porta, declarado:** o agente de código do app (`src/core/dev/web-search.js`, o terminal do dono) busca no DuckDuckGo por conta própria e **nunca** passou pela cota. **(Resolvido no §15: a busca do app passou a delegar ao `searchWeb`.)** Ele só é alcançável pelas rotas `/v1/dev/*` da API, e o bot separado **não sobe a API** (o `startApi` só no ramo sem a chave; com a chave, quem serve a API é o cérebro): o teste confere isso. Fica como decisão (§13.7).

### 13.3 Item 2: falhar fechado também na pesquisa pública

**Antes:** só a privada parava se a marca de envio não gravava; a pública "seguia sem a marca" e a cota que não gravava só ia para a saúde.

**Agora, em qualquer pesquisa (privada, pública, automática ou explícita):** se o **diário** (a marca `running` antes do despacho), o **registro da cota por hora** (`takeUser` desfaz a reserva e recusa com `scope: "registro"`) ou o **registro da cota mensal** do provedor (`registrarProvedor`) não gravam, **a busca não sai**, nada é cobrado e a Yui avisa com o texto único. Nunca se contorna com a cota só em memória. Só duas escolhas **explícitas** do dono seguem sem o registro: `YUI_COTA_HORA_DISCO=false` e `YUI_PESQUISA_RETOMADA=false`.

**Os caminhos cobertos** (cada um com a gravação falhando, com o código de produção; o "disco cheio" é simulado numa pasta temporária, trocando o arquivo por uma pasta, nunca no disco de verdade): a pesquisa da fila (`research.turn`), o `/yui` (`chat.yui`), a busca automática do passo do `chat.turn` e o ramo antigo (`YUI_RESEARCH_ENABLED=false`), cada um com as causas "o diário não grava", "a cota por hora não grava", "sem a trava" e "bot separado": em todas, **nenhuma chamada chega ao buscador**, nada é cobrado, a conversa continua e o log não leva a consulta. A privada também; com o disco de volta, a mesma chave pesquisa **uma vez** e conta uma vez (`test:falhafechada` A1 a A7).

**Testes antigos que mudaram de propósito** (eles afirmavam o contrário): `test:search` ("falha de disco não derruba a busca" virou "falhar fechado"), `test:cotalimites` A6 (idem, com a cota por hora) e `test:retomadapesquisa` (a pública que "seguia como antes" agora também não busca). Mudou também o texto da privada sem marca: era uma frase própria, agora é o aviso único.

### 13.4 Item 3: reutilização sem cobrança, com as condições da Liz

**O que existia:** a segunda pessoa com a mesma consulta pública ao mesmo tempo **reservava** a vaga dela (e gravava no disco) e, depois, a vaga era **devolvida** (e regravada). Funcionava, mas gravava duas vezes à toa e, com o disco quebrado, recusava quem só ia reaproveitar.

**Agora:** quem só aproveita o resultado de uma busca que **já está acontecendo** não faz nenhuma chamada externa, **não reserva nem grava** nenhuma vaga (`peekUser` só confere os limites: quem já estourou o seu continua recusado) e a reutilização é **contada uma vez** em `reutilizadas` (só um número, na saúde do cérebro e no diagnóstico). A repetição servida do cache (opcional, desligado por padrão) conta do mesmo jeito.

**Achado: havia mistura possível e foi corrigida.** A chave das buscas em andamento e a do cache **não distinguiam a pesquisa privada**: uma busca privada (consulta literal do pedido, feita pelo agente com `sensitive: false`) podia **emprestar** o resultado a uma pública idêntica, ou **aproveitar** o de uma pública, e o cache gravaria o resultado da privada para todos. Agora o `privado: true` vai do agente (fila e `/yui`), do ramo antigo e da busca automática até o `searchWeb`, e a privada **nunca** entra nas buscas em andamento, não aproveita a de ninguém e não lê nem grava o cache. O que se compartilha da pública é só o resultado **cru** do buscador (títulos, endereços e trechos): o contexto, a conversa e a síntese de cada pessoa são montados depois, só com a pergunta dela.

| Condição da Liz | Prova (`test:falhafechada` B) |
|---|---|
| Nenhuma chamada externa nova | B1 (uma chamada só; a segunda nem reservou a vaga), B7 (o cérebro inteiro, os buscadores padrão) |
| **Nunca** compartilhar resultado de pesquisa privada | B4 (privada x pública, pública x privada, privada x privada: duas chamadas, cada uma recebeu o resultado da **própria** chamada e pagou a sua), B5 (a privada não lê nem grava o cache), B7 (duas pessoas em DM com o **mesmo** pedido literal: duas chamadas; sem o `privado` no agente o teste falha) |
| Nenhuma mistura de contexto, dados ou permissões | B6 (duas pessoas, a mesma consulta ao mesmo tempo: cada síntese recebe só a pergunta **dela** e a mesma web crua), B7 (as duas respostas finais não levam nada da outra), B3 (os limites valem para quem reutiliza) |
| Registrar a reutilização sem contá-la como busca nova | B1 (a segunda pagou 0; o global contou 1; `reutilizadas = 1`), B2 (reutilizar **não grava**: com o disco quebrado a segunda ainda recebe), B5, B8 (a saúde e o diagnóstico só como número) |

### 13.5 Item 4: a queda entre a gravação e o despacho (abordagem conservadora)

O código já reservava e gravava a vaga **antes** do despacho e só a devolvia sem despacho. Confirmado e provado, com uma regra mais precisa: a vaga só volta quando a **ausência de despacho é comprovada** (`dispatched === 0`, contado logo depois de a cota mensal gravar e antes de a chamada sair).

| Saída | Devolve a vaga? | Prova (`test:cotahora` E) |
|---|---|---|
| Nenhum provedor ativo | sim | E1 |
| Todos descansando | sim | E1 |
| Cota mensal do provedor cheia | sim | E1 |
| Cancelada antes de sair | sim | E1 |
| O registro que não gravou | sim (nada saiu; o aviso de indisponível) | `test:falhafechada` A |
| **Exceção depois do despacho** (rede caiu, HTTP 500, corpo que não é JSON, o provedor respondeu sem resultados) | **não: a cobrança fica** | E2 (4 casos, com a devolução observada: nenhuma) |
| **Queda do processo no meio** (processo de verdade, derrubado com o pedido já no "buscador"; o teste espera o **sinal** de que a chamada chegou, nunca um tempo fixo) | **não: a cobrança fica** (o processo novo conta a busca; falso consumo possível, nunca de menos) | E3 |

Provado também por mutação: devolver sempre derruba 11 testes; nunca devolver, 4.

### 13.6 Item 5: os testes externos, separados e opt-in

**O registro único** é `tests/externos.json`, com três listas: `excecoesDaCI` (46 exceções do bloqueio: **teste, recurso liberado e justificativa**), `semBloqueio` (as suítes da CI fora do bloqueio, com o motivo) e `externos` (os que acessam algo de verdade, com a área, o comando, o recurso e a justificativa). **Nenhuma exceção global.** O `criarBloqueio` agora **recusa** uma exceção que o teste declara e o registro não tem para ele.

**O bloqueio em toda suíte normal.** O `scripts/run-ci.mjs` roda cada suíte pela classificação de `tests/helpers/coberturaBloqueio.mjs`: **própria** (19: o teste cria o bloqueio dos processos que abre), **sob o bloqueio do CI** (46: o processo de um teste de um processo só sobe com o bloqueio carregado e `NODE_ENV=test`, o registro é conferido no fim e **a suíte cai com qualquer tentativa de rede, DNS, UDP, programa ou worker** que não esteja declarada) e **declarada** (1: o `test:dev`, cujo executor `node --test` abre um processo por arquivo; o teste de cobertura confere no código que os arquivos dele não abrem processo, worker nem rede externa, só o servidor local no loopback que eles mesmos abrem). **Achados** ao rodar a CI inteira sob o bloqueio: o `test:search` (a ferramenta `commands.run` abre um `node -e` local: `programa:node`), o `test:safefetch` (a simulação do DNS rebinding conecta ao nome falso `rebind.test`: `nome-local:rebind.test`, só em portas do teste), o `test:channel` e o `test:approvals` (o `icacls` e o `whoami` do canal; a CLI `yui-aprovar` agora herda o bloqueio e só alcança a porta do canal do teste). Cada uma está no registro, com o recurso e a justificativa.

**Os externos (opt-in, fora da CI):**

| Área | Testes | Recurso liberado |
|---|---|---|
| `reddit` | `test:weekly-e2e-real`, `test:weekly-browser-ao-vivo` (o modo `LIVE=1`) | o Reddit de verdade; o Chrome |
| `tts` | `test:tts-e2e`, `test:tts-audio`, `test:tts-text`, `test:tts-pipeline`, `test:tts-integration` | a voz do Windows (SAPI) e o ffprobe; um `node -e` local |
| `deezer` | `test:deezer` | o Python do auxiliar do Deemix |
| `spotdl` | `test:spotdl` | o `spotdl.exe --version` |
| `media` | `test:media` | o PowerShell que trava um arquivo |

`YUI_TESTES_EXTERNOS=true npm run test:externos` (e um por área: `test:externos:reddit`, `:tts`, `:deezer`, `:spotdl`, `:media`; ou o próprio script, como `test:tts-e2e`). **Sem a chave o executor não roda nada**, avisa o que não rodou e sai com o código 3; com a chave, avisa com todas as letras que vai acessar serviços ou programas externos. O `test:tts` (a cadeia) ficou só com as três suítes normais. **Reddit:** a versão da CI é o novo `test:weeklygravado` (a **mesma cadeia** do e2e real, com a resposta gravada `tests/fixtures/reddit-weekly.rss.xml`; 7 testes). **Approvals:** simulação sob o bloqueio na CI. **Pendências:** abre outros testes como filhos, sem rede; continua fora da CI (não precisou de exceção).

**A prova de que a separação vale** (`test:cobertura-bloqueio`, 11 testes, roda **sem rede** e **sem executar nenhum teste externo**; ele mesmo sobe sob o bloqueio): o registro é válido; **toda** suíte da CI está sob o bloqueio ou declarada; nenhum externo está na CI (nem pelo nome, nem pelo arquivo, nem importado por uma suíte); sem a chave o executor não roda nada (todos, uma área ou um teste só; qualquer valor que não seja `true` não liga); com a chave ele avisa e roda **só** o que foi pedido (provado com um registro falso, nunca com um teste externo de verdade); o que cada teste escreve no código como exceção está no registro para ele; e a documentação cita tudo. Conferi por mutação que o bloqueio da CI pega de verdade (veja o §13.7).

### 13.7 Testes e resultados

| Verificação | Resultado |
|---|---|
| `npm run test:ci` no padrão (`sql.js`) | **66/66** suítes (eram 63: entram `test:falhafechada`, `test:cobertura-bloqueio` e `test:weeklygravado`); **19** com o bloqueio próprio, **46** sob o bloqueio do CI e **1** declarada no registro |
| `npm run test:ci` com `YUI_DB_NATIVE=*` | **66/66** suítes |
| App (`cd apps/yui-app && npm test`) | **58/58** |
| `npm run test:tts-ia` (fora da CI, cobre o `llmHandler`) | **68/68** |
| `npm run test:docssync` | **14/14** |
| `npm run test:cotahora` (reescrito para as regras novas) | **21/21** (eram 11), ~14 s |
| `npm run test:falhafechada` (novo, na CI) | **15/15**, ~10 s |
| `npm run test:cobertura-bloqueio` (novo, na CI) | **11/11**, ~2 s, sem rede e sem executar nenhum teste externo |
| `npm run test:weeklygravado` (novo, na CI) | **7/7**, ~2 s |
| `npm run test:bloqueioexterno` (ampliado: `programa:node`, `nome-local`, `ip-da-maquina`, o `promisify(execFile)` e o registro único) | **8/8** (eram 6) |
| `npm run test:retomadapesquisa` (o teste da marca que não grava agora cobre a pública e a mesma chave depois que o disco volta) | **25/25** |
| `npm run test:cotalimites` (a falha de disco da cota por hora agora falha fechado) | **12/12** |
| `npm run test:diagnostico` (formato, motivo `pesquisa-indisponivel`, `reutilizadas`) | **13/13** |
| `npm run test:search` (o registro mensal que não grava agora falha fechado) | **56/56** |
| `test:approvals`, `test:channel`, `test:safefetch`, `test:search` (agora na CI **sob o bloqueio**) | passam; ajustados: o `test:safefetch` usa uma porta fechada que o próprio teste abriu (em vez da porta 1) e declara o worker de leitura |
| Retrato do que o processo único manda ao provedor: as 19 situações de sempre | **idêntico** byte a byte (SHA-256 `818a806a…c0c41`); as 4 situações dos comentários **idênticas** (servidor e DM; SHA-256 `5d82ac1d…`) |
| Fim de linha | conferido por um script Node em cada arquivo mexido ou novo: **nenhum misto**; `llmHandler.js`, `searchManager.js`, `cerebro.js`, `run-ci.mjs`, `package.json` e `ENVIRONMENT.md` continuam CRLF e os LF continuam LF; `mcp_tools.json` e `mcpToolPanelHandler.js` não foram tocados |
| **Suítes externas** | **não rodei nenhuma** (só provei a separação, sem rede) |

**Os testes detectam de verdade?** Conferi por mutação (uma mudança por vez no código de produção, rodando os testes certos e restaurando o arquivo, que ficou idêntico em todas):

| Mutação | Quem derrubou |
|---|---|
| A busca privada passa a entrar nas buscas em andamento e no cache | `test:falhafechada` B4, B5 e B7 |
| O agente do cérebro deixa de passar o `privado` ao `searchWeb` | `test:falhafechada` B7 |
| A porta de saída deixa de valer | `test:falhafechada` (5) e `test:cotahora` (9) |
| O diário só barra a busca privada (como antes) | `test:falhafechada` (4) e `test:retomadapesquisa` (1) |
| A gravação da cota por hora que falha é ignorada | `test:falhafechada` (5) e `test:cotalimites` (1) |
| Quem só reutiliza volta a reservar e cobrar | `test:falhafechada` (4) e `test:cotahora` (2) |
| A vaga é devolvida sempre (mesmo depois do despacho) | `test:cotahora` (11) |
| A vaga nunca é devolvida | `test:cotahora` (4) |
| O registro mensal que não grava deixa a busca sair | `test:search` |
| O bot separado deixa de fechar a porta | `test:cotahora` (3) |
| **Uma suíte "envolvida" da CI (o `test:mentions`) com uma conexão externa escondida** (ela passa sozinha, "17 testes OK") | o **`run-ci`**: "0/1 suítes OK", com a tentativa bloqueada no registro (a mutação foi revertida) |

Um achado do caminho: uma versão minha fazia o orçamento do processo nascer fechado; isso derrubou o `test:search`, o `test:llmsafety` e o `test:context` (usam o orçamento padrão com buscador falso). Voltei atrás e deixei a **ordem** (a cota é ligada antes de qualquer coisa que possa buscar) garantida por teste (`test:cotahora` D). Outro achado do bloqueio: o `util.promisify(execFile)` usa uma versão do original que **furava** o bloqueio e devolvia só o `stdout`; o bloqueio agora tem a versão dele (o `test:bloqueioexterno` cobre).

**Falhas antigas fora da CI** (resultado desta rodada): As mesmas de antes, **sem mudança**: `test:researchentries` (3: o `+yui` com pré-rota, o Q28 e a que confere que o `server.js` é LF puro, e ele é CRLF na pasta de trabalho) e `test:llmlimits` (o `await` sem fim da linha 477: termina com o código 13 depois dos testes que rodam). Conferi também, fora da CI, que continuam passando: `test:research` (70), `test:searchintent` (55), `test:llmprompts` (44), `test:researchfixes` (31), `test:researchqueue` (77), `test:researchfixesqueue` (26), `test:searchlimits` (42, agora com o registro único) e `test:textinputs` (66).

Comandos longos rodaram em segundo plano; nenhum monitor ou comando ficou rodando no fim. Pastas temporárias: os testes novos apagam as próprias (apaguei à mão as duas que sobraram de uma execução minha de mutação que abortou no meio).

### 13.8 Riscos

- **Pesquisa indisponível por até ~75 s depois de uma queda.** Se o dono da trava morre à força (queda, `Stop-ScheduledTask`, o atualizador), a trava dele fica no disco; o processo novo sobe **na hora** (não espera), mas **não pesquisa** até o prazo de abandono vencer (60 s de batimento parado, mais um batimento de 15 s, com os tempos de produção). A conversa continua e a Yui avisa que a pesquisa está temporariamente indisponível. Saída limpa (a trava é solta no `exit`) não espera nada. Antes desta rodada o segundo processo pesquisava nesse tempo, com uma cota só na memória (o que a Liz proibiu). O teste de queda (`test:cotahora` C) mostra a janela em miniatura (4 s).
- **Trava perdida = sem pesquisa até reiniciar** (nunca volta a ler o arquivo, para não contar em dobro). É o "falhar de forma controlada" da Liz; um reinício resolve.
- **A cota mensal também falha fechado.** Se o `search-budget.json` não grava (disco cheio, somente leitura, antivírus segurando o arquivo), nenhuma busca sai. O arquivo mensal passou a ser gravado com o `writeJsonAtomic` (temporário, fsync e rename, com novas tentativas no Windows): uma gravação a mais com fsync por chamada ao provedor (no HD do notebook, alguns milissegundos). Antes, a falha do arquivo mensal era engolida.
- **(Resolvido no §15: quem esperava e vê o cancelamento do dono refaz a própria busca.)** **A reutilização herda o fim da busca da primeira pessoa.** A busca compartilhada usa o prazo e o cancelamento de quem a começou: se a primeira cancelar, quem só reutilizava recebe "cancelado" (sem cobrança). Não há mistura de dados, só de destino da chamada.
- **O `dev:api` (o servidor de desenvolvimento do app) não é dono de cota nenhuma:** nele a busca seguiria sem trava; ele não chama o `ligarCotaHora` (não é um ponto de entrada de produção), então a cota dele é só a memória do `createBudget` padrão, aberta. Nada muda no que ele faz hoje; fica registrado.
- **O agente de código do app** (`src/core/dev/web-search.js`) seguia fora da cota e da porta (§13.2); **resolvido no §15** (agora delega ao `searchWeb`).
- **Os testes da CI mudaram de jeito de rodar:** 46 suítes sobem agora com `NODE_ENV=test` e o bloqueio carregado (o `run-ci` as derruba com qualquer tentativa externa). Passaram todas, mas qualquer suíte nova de um processo só que use programa, worker ou rede (mesmo no loopback de uma porta que ela não abriu) vai falhar até declarar a exceção no registro: é o desejado.
- **Os scripts dos testes externos mudaram:** `npm run test:media`, `test:deezer`, `test:spotdl`, `test:tts-e2e`, `test:tts-audio`, `test:tts-text`, `test:tts-pipeline`, `test:tts-integration` e `test:weekly-e2e-real` agora exigem `YUI_TESTES_EXTERNOS=true` (senão avisam e saem com o código 3). Quem os rodava de rotina precisa da chave.
- **Nada foi para a produção.** Tudo isto só vale quando o Braga mandar commitar e fazer o deploy.

### 13.9 O que ficou para depois

- **Contar (ou travar) o agente de código do app na cota** e passá-lo pela mesma porta (decisão §13.10, item 4).
- A **aba Status** do app e o **piloto no app**; a **nova rodada no ASUS** (as 2 horas, o reinício controlado do supervisor, a tarefa como SYSTEM): são rodadas separadas. A janela de ~75 s deve entrar na medição.
- O `test:dev` (o executor `node --test` abre um processo por arquivo) segue **declarado**, fora do bloqueio; passá-lo para o bloqueio exige herdar o `NODE_OPTIONS` pelo executor.
- Os testes **fora da CI e fora do registro** (os manuais, como o `test:pendencias`, o `test:researchentries` e o `test:llmlimits`) não foram classificados um a um: não rodei nenhum teste externo para descobrir o que cada um acessa. Se algum precisar de algo de fora, entra no registro.
- Um **prazo de abandono menor só para a trava da cota** (hoje é o mesmo dos bancos), se a Liz quiser encurtar a janela de ~75 s.
- As suítes de TTS que só abrem um `node -e` local (`tts-text`, `tts-pipeline`, `tts-integration`) entraram nos externos porque a Liz listou "`tts-*`"; se a Liz preferir, passam para a CI com a exceção `programa:node` e ficam como externos só a voz do Windows e o ffprobe.

### 13.10 Decisões para a Liz e o Braga

1. **O texto único de pesquisa indisponível** ("A pesquisa na web está temporariamente indisponível. Tenta de novo daqui a pouco."): de acordo? O `/yui` o leva como uma linha de subtexto depois da resposta com o que a Yui já sabe; nos caminhos em que a pesquisa é a própria resposta, ele é a resposta.
2. **A cota mensal falha fechado** (a Liz falou do "registro da cota em disco"; entendi as duas, a por hora e a mensal do provedor): de acordo, ou só a por hora?
3. **A janela de ~75 s** depois de uma queda: aceitável, ou prefere um prazo de abandono menor só para a trava da cota (por exemplo 20 s, com batimento de 5 s), aceitando o risco de uma retomada precoce de um dono que só estava lento?
4. **O agente de código do app** (`web-search.js`): contar na cota e passar pela mesma porta (uma mudança pequena, mas muda o comportamento do terminal do dono), ou deixar como está?
5. **A reutilização** herda o prazo e o cancelamento da primeira busca: aceitável, ou prefere que quem só reutilizava e viu a busca cancelada pelo outro faça a própria busca (uma chamada nova, cobrada)?
6. **Os testes externos:** a lista (Reddit, TTS, Deezer, spotdl, media) e os scripts agora com a chave estão de acordo? O `test:dev` fica declarado e o `test:pendencias` fora da CI?
7. **Próximo passo:** o piloto no app e a nova rodada no ASUS (separadas). Ligar tudo na produção continua dependendo do **OK expresso do Braga**.

## 14. Revisão da Liz sobre as condições da etapa 8, a memória e os perfis (18/11/2026)

**Decisão:** a etapa 8 atendeu as condições técnicas dela; a aprovação continua **restrita ao desenvolvimento isolado**. Pendências dela: o teste de 2 horas no ASUS e a revisão final dos perfis.

| Decisão do agente | Resposta da Liz |
|---|---|
| Texto único de "pesquisa indisponível" | **Aprovado**, curto e sem detalhes internos. Texto sugerido por ela: "Não consegui realizar a pesquisa agora. Posso continuar ajudando com o que já sei." Não dizer se a falha foi na trava, no diário, na cota ou no processo dono |
| Cota mensal também falha fechada | **Aprovado.** A busca (pública ou privada) depende de gravar com sucesso todas as reservas: diário, cota horária e cota mensal. Se uma falhar, não despacha; a conversa segue |
| Janela de ~75 s depois de uma queda | **Aprovada por ora.** Prefere tolerar uma pausa de pesquisa a liberar a trava com o processo anterior talvez ainda trabalhando. Só reduziria com prova confiável de que o dono morreu e de que não há risco de duas instâncias assumirem a cota |
| `web-search.js` do app fora da cota | **Deve entrar na mesma política de cotas.** Ser acessível só pela API não justifica ficar de fora (haveria dois caminhos de pesquisa com contagens e limites diferentes). Nenhum caminho de busca pode contornar o dono da cota; se a integração não estiver pronta, **desabilitar temporariamente** a busca do app em vez de manter uma rota paralela sem controle |
| Reutilização cancelada por outro usuário | **Aceita:** quem esperava uma pesquisa **pública** reutilizada pode iniciar a própria busca, com cobrança normal, **se** (a) obtiver uma reserva própria e válida, (b) o cancelamento não tiver sido pedido por ele nem imposto por política de segurança e (c) a nova execução tiver chave de idempotência própria. A pesquisa privada continua fora de qualquer compartilhamento |

**Memória do Braga na Yui.** A gravação dos 32 registros está dentro da autorização relatada, e a etiqueta `lote-2026-11-18` é boa para auditoria e reversão. **Limitação apontada:** o rascunho de aprovação não substitui a procedência persistida de cada memória. Ela pediu um **manifesto externo do lote**, ligado à etiqueta, com: id do registro, conteúdo aprovado, categoria, origem, data de confirmação, nível de confiança e referência à aprovação do Braga (sem credenciais nem dados sensíveis), e uma **verificação de reversão** (a etiqueta acha exatamente os 32, sem atingir memórias anteriores ou posteriores). Não pediu nova gravação.
**Feito pelo coordenador depois dessa revisão:**
- o modo `--verificar` (só leitura) do `scripts/importar-memoria-yui.mjs`, com teste;
- a verificação na produção: **a etiqueta acha 32 lembranças, o lote tem 32, os 32 estão presentes, 0 sem etiqueta, 0 com a etiqueta fora do lote e 0 outras lembranças** (a memória não tinha mais nada, antes nem depois);
- o manifesto `secrets/memoria/manifesto-lote-2026-11-18.json` (fora do git): os 32 itens com o id de cada um na Yui, origem, data de confirmação (18/11/2026), confiança (28 alta, 4 média), hash do conteúdo, a referência à aprovação do Braga e o como desfazer.

**Teste de 2 horas no ASUS.** Os 22 minutos iniciais não comprovam estabilidade prolongada. Ela quer o teste completo: queda do bot e do cérebro em cenários independentes, queda dos dois, reinício controlado do supervisor, recuperação de cotas, lembretes e filas, RAM, CPU e crescimento de memória, nenhuma mensagem nem lembrete em dobro e a produção saudável e intocada. **No relatório final: os PIORES valores observados de RAM e CPU, não só médias.**
**Exceções do bloqueio:** ela mandou corrigir. Cada teste precisa ter o próprio identificador no registro; **não** vale registrar o teste de resistência como `test:operacao` só porque esse nome existe. **Pendente:** dar ao teste de resistência um nome próprio (`test:soak2h`) no `package.json`, no `tests/externos.json` e no `README_TESTES.md`, o que só pode ser feito sem outro agente mexendo nesses arquivos.

**Perfis de IA (Motor 0).** Aprovado o início no PC, com provedores falsos. Regras reforçadas:
- o cérebro decide o perfil, o OmniRoute decide provedor, modelo e fallback; nenhum segundo roteador na Yui; o modelo escolhido não tem poder de conceder permissões (Policy Engine e `guardToolCall` continuam);
- **o perfil privado não pode ser habilitado enquanto a Yui não conseguir verificar com segurança qual provedor recebeu a solicitação.** Um leitor tolerante do `X-OmniRoute-Decision` serve ao diagnóstico, não a uma decisão de segurança; cabeçalho ausente, inválido ou de formato desconhecido faz a rota privada **falhar fechada**. Os outros perfis só registram a decisão disponível e dizem quando não deu para confirmar;
- limite global de 4096 e limites menores por perfil; comportamento idêntico sem perfil; Motor 1 (Mastra) desligado; nenhuma alteração no OmniRoute real.

**Ordem de continuidade (dela):** (1) incorporar o `web-search.js`, a reutilização cancelada e os nomes individuais das exceções; (2) concluir as 2 horas no ASUS com todos os cenários de recuperação e o relatório final; (3) revisar os perfis; (4) piloto do app, só depois, sem agentes concorrentes nos mesmos arquivos; (5) depois, Gemini TTS, Quick Sync e Mastra, cada um com a própria validação. Nada disso autoriza commit, migração de banco real, alteração do `.env`, ativação dos perfis na produção, mudança de roteamento ou reinício da produção.

## 15. Rodada de fechamento depois da 3ª revisão da Liz (18/11/2026)

**Pedido:** fechar os quatro itens que a Liz e o Braga aprovaram na revisão do §14: (1) a busca do app passa pela mesma cota central; (2) quem esperava uma busca pública cancelada por outra pessoa pode fazer a própria; (3) o texto único de "pesquisa indisponível"; (4) o teste de resistência ganha um nome próprio no registro das exceções.

**Situação:** pronto e testado **localmente**. Nada foi commitado nem foi para a produção; o `.env` real, os bancos reais, `C:\Yui`, `C:\Tools`, `secrets/`, o notebook e o teste de 2 horas que roda lá (numa cópia isolada) **não foram tocados** (nem SSH); nenhum processo foi encerrado por PID achado em varredura (o único processo longo, o driver do teste de resistência, saiu sozinho e parou o supervisor dele pelo próprio caminho); nenhuma IA, buscador, Reddit ou Discord de verdade foi chamado (tudo falso, sob o bloqueio de integração externa). `llmHandler.js`, `mcpToolPanelHandler.js`, `mcp_tools.json` e `sources/` não foram tocados. Os retratos do que o processo único manda ao provedor **não mudaram**: as 19 situações mantêm o SHA-256 `818a806a…c0c41` e as 4 dos comentários, `5d82ac1d…`.

### 15.1 O que mudou, em uma tabela

| Arquivo | Mudança |
|---|---|
| `src/core/dev/web-search.js` | O `createWebSearch` **não fala mais com buscador nenhum**: delega ao `searchWeb` (`providers.js`) como consulta **privada** (`privado: true`, `sensitive: false`, que nem o `searchOptions` troca), com o id do dono (o `searchUserId` da execução; padrão `YUI_OWNER_ID`); contrato igual (`search(query, { maxResults, signal })` → `{ results, text }`, texto marcado como DADO EXTERNO NÃO CONFIÁVEL); sem dono da cota, com a cota cheia, sem registro ou com falha dos buscadores devolve só o texto único. Continua exportando `parseResults`, `inspectResults`, `decodeLink` e `formatResults` |
| `src/search/leituraDuckDuckGo.js` (novo) | A leitura da página do DuckDuckGo (as funções que estavam no `web-search.js`), sem pedido de rede e sem o endereço do buscador; existe para o `providers.js` não importar o módulo de código (**sem ciclo de imports**) |
| `src/core/dev/agent.js`, `src/core/dev/index.js` | O `searchUserId` (o dono que pediu a execução) chega até a cota; o `webSearchEnabled` continua `false` (a ferramenta continua desligada nas execuções do servidor) |
| `src/search/cancelamento.js` (novo, puro) | A razão do cancelamento como **palavra fixa**: `dono`, `politica`, `prazo`, `desconhecida`; o motivo tipado `CancelamentoDeBusca` (`cancelarBusca(controller, 'dono')`) em `signal.reason`; só `dono` repete |
| `src/search/providers.js` | O corpo do `searchWeb` virou uma "tentativa" (`pesquisar(repeticao)`) que a reutilização cancelada pode repetir **uma vez**; o resultado cancelado leva `cancelamento: <palavra>` e o da nova busca, `refeita: true`; o mapa das buscas em andamento guarda `{ exec, job }` (a execução tem identidade própria e só quem a criou a tira do mapa); o `providers.js` lê o DuckDuckGo pelo `leituraDuckDuckGo.js` |
| `src/search/indisponivel.js` | `TEXTO_PESQUISA_INDISPONIVEL` = **"Não consegui realizar a pesquisa agora. Posso continuar ajudando com o que já sei."** |
| `package.json` (CRLF), `scripts/run-ci.mjs` (CRLF) | Scripts `test:soak2h`, `test:buscaapp` e `test:buscacancelada`; os dois testes novos entram na CI (o `test:soak2h` **não**: é manual) |
| `tests/externos.json`, `scripts/soak-dois-processos.mjs` | As exceções do teste de resistência passaram a ser do id `test:soak2h`; o driver declara `test:soak2h` (sem o desvio `YUI_SOAK_TESTE`) |
| Testes novos | `tests/test-busca-app-cota.js` (`test:buscaapp`, 17 testes), `tests/test-busca-cancelada.js` (`test:buscacancelada`, 18 testes) |
| Testes ajustados | `test-cota-hora-disco.js` (a exceção conhecida acabou: **nenhum** arquivo além do `providers.js` conhece os buscadores; o texto exato; a lista fechada de chamadores ganhou o `web-search.js`), `tests/dev/policy-terminal-web.test.js`, `test-cobertura-bloqueio.js` (o id `test:soak2h`: 12 testes) |
| Docs | Este §15, `docs/guias/CONTEXTO_YUI.md`, `docs/arquitetura/ETAPA3_DONOS_E_CONTRATO.md` (§11.1), `docs/content_pt/ENVIRONMENT.md`, `docs/content_pt/CODIGO.md`, `README_TESTES.md` |

Os arquivos CRLF continuam CRLF e os LF continuam LF (conferido por um script Node: nenhum misto).

### 15.2 Item 1: a busca do app passa pela mesma cota

**Decisão da Liz:** nenhum caminho de busca pode contornar o dono da cota. **Antes:** o agente de código do app (`createWebSearch`) fazia o próprio pedido ao DuckDuckGo, fora da cota por hora, da mensal e da porta de saída (§13.2). **Agora:** ele delega ao `searchWeb`, então vale para ele tudo o que vale para o resto: o dono da cota (a trava), o limite por pessoa (o do dono, com o id dele), o teto global, o registro em disco (por hora e mensal) antes de a chamada sair e a falha fechada. A consulta é **privada** (nasce do projeto de código do dono): nunca lê nem grava o cache e nunca é compartilhada nem aproveitada por outra pessoa (nem ela aproveita a de ninguém). Integrou de forma limpa; **não** foi preciso desabilitar a busca do app.

| Situação | O que a busca do app devolve |
|---|---|
| Deu resultado | os resultados e o texto marcado `[DADOS EXTERNOS NÃO CONFIÁVEIS: ...]` (só os que têm endereço `http(s)`) |
| O provedor respondeu sem nada | `Nenhum resultado na web para "..."` |
| Sem dono da cota (bot separado, parado, trava de outro processo), cota por hora/global/mensal cheia, registro que não grava, falha de rede, bloqueio, prazo, cancelamento | **só** o texto único do item 3 (sem causa, sem erro de rede, sem consulta no log) |

**Prova (`test:buscaapp`):** gasta a cota por hora (a do dono e a global) e a mensal, com a marca no disco **antes** de a chamada sair; é recusada pelo limite por pessoa, pelo teto global e pelo teto mensal (a vaga da hora volta porque nada saiu); não sai sem o dono da cota (bot separado, parada, trava de outro processo vivo, registro que não grava, e pela **porta padrão** sem nada injetado, com o `fetch` global contado); nunca fica em cache nem é compartilhada (nas duas ordens, e a pública depois não recebe o resultado dela); o agente do app leva o id do dono até a cota; e a varredura: só o `providers.js` conhece os endereços (o `test:cotahora` F agora afirma **nenhuma exceção**, e o `web-search.js` não faz pedido de rede). O `webSearchEnabled` do `createDev` continua `false`: a ferramenta segue desligada nas execuções do servidor; a mudança fecha o caminho caso alguém a ligue.

### 15.3 Item 2: a reutilização cancelada por outra pessoa

**Regra da Liz:** quem só aproveitava uma busca **pública** idêntica em andamento e a vê cancelada por quem a iniciou pode fazer a **própria** busca, com cobrança normal, se (a) tiver reserva própria e válida, (b) o cancelamento não for dele nem imposto por política, e (c) a nova execução tiver identidade própria. Prazo esgotado continua como hoje; a privada nunca entra.

| Regra | Como ficou | Teste |
|---|---|---|
| Razão do cancelamento | palavra fixa em `signal.reason` (`cancelarBusca(controller, 'dono' \| 'politica')`; `TimeoutError` = `prazo`; qualquer outra coisa = `desconhecida`) e no resultado (`cancelamento`) | A |
| Só o **dono** repete | `politica`, `prazo` (do pedido e da cadeia) e `desconhecida` não repetem; quem esperava recebe o resultado cancelado e nada é cobrado | D |
| (a) reserva própria | a nova tentativa passa de novo pela **porta de saída**, pelo cache, pelo mapa das buscas em andamento e, se liderar, pelo `takeUser` **dela** (limite por pessoa, teto global, registro em disco) | B, E |
| (b) não foi ele | se o signal do esperador abortou, não repete (e quem não cancelou, repete) | D |
| (c) identidade própria | a reserva, a marca da cota em disco, o arquivo e a chave do diário e a etapa do esperador são **dele**: com o diário de verdade, cada pessoa tem o próprio arquivo e a própria chave protegida, e a etapa do dono fica cancelada | H |
| Uma nova tentativa só | o líder e quem o aproveita não repetem outra vez: se a nova busca também for cancelada, ninguém tenta uma 3ª | F |
| Vários esperadores | A, B e C do mesmo cancelamento: **uma** chamada nova e **uma** cobrança (a de quem lidera); B e C aproveitam sem cobrança e contam em `reutilizadas`; se o primeiro não tem reserva, o seguinte lidera | C |
| Dono cancela antes e depois do despacho | antes: a vaga do dono volta e só a do esperador fica; depois: o dono mantém a cobrança de quem despachou | B |
| Sem porta, sem limite, sem teto, sem registro | nenhuma chamada nova, nada cobrado | E |
| Privada | nunca em `inflight`, nunca refeita, nunca aproveita; o cancelamento nunca vai para o cache | G |

**Importante, dito com franqueza:** hoje **nenhum chamador de produção** cancela com a razão `dono` (os `AbortSignal` do agente são `AbortSignal.timeout`, ou seja, `prazo`; o `controller.abort(new Error('cancelado'))` do módulo de código é `desconhecida`). A regra está pronta, testada e **inerte até alguém marcar** o cancelamento de quem iniciou a busca com `cancelarBusca(controller, 'dono')` (por exemplo, um botão de cancelar). Razão desconhecida = não repete, como a Liz pediu.

### 15.4 Item 3: o texto único

`TEXTO_PESQUISA_INDISPONIVEL` = `Não consegui realizar a pesquisa agora. Posso continuar ajudando com o que já sei.` (o texto sugerido por ela; sem a causa: nada de trava, diário, cota ou processo). Os testes passaram a conferir o texto exato e que ele não cita a causa; a frase antiga só sobrou nos §§13 e 14 deste relatório (histórico). **Não** mudei: a nota que o modelo recebe quando a busca não saiu (`SEARCH_FAILURE_NOTES.unavailable`, "a pesquisa na web está temporariamente indisponível": uma instrução ao modelo, sem causa, que não chega à pessoa) e o texto do motivo `pesquisa-indisponivel` do diagnóstico (só o dono vê, e ali a causa é o ponto). Os retratos dos prompts não mudaram.

### 15.5 Item 4: o nome próprio do teste de resistência

`test:soak2h` (`npm run test:soak2h`): script no `package.json`, as exceções do teste (`programa:icacls`, `programa:whoami`, `node:com-bloqueio` e `programa:powershell`) **ligadas a esse id** no `tests/externos.json` (as do `test:operacao` ficaram onde estavam: o `test-operacao.js` as usa), o driver declara `test:soak2h` (e perdeu o desvio `YUI_SOAK_TESTE`, que permitiria registrá-lo com o nome de outro teste) e o `README_TESTES.md` o descreve como **MANUAL, de 2 horas, FORA da CI** (como o `test:importarmemoria`). O `test:cobertura-bloqueio` ganhou um teste que confere tudo isso. **Rodada curta do driver** (modo local, `--sem-producao`, numa cópia do código em pasta temporária, apagada depois): o bloqueio aceitou o novo id (**0 bloqueios externos**), o resultado foi **ESTÁVEL** (18 mensagens, 0 duplicadas, 0 sem resposta, 0 vazamentos, os dois lembretes entregues uma vez, as 3 quedas e o reinício controlado do supervisor, com a cota intacta). **Passou do limite de 3 minutos:** pedi 2 minutos (o mínimo do driver), mas as recuperações de cada queda levam 60 a 80 s e ele só termina depois delas: foram **~6 minutos** no total.

### 15.6 Testes e resultados

| Verificação | Resultado |
|---|---|
| `npm run test:ci` no padrão (`sql.js`) | **71/71** suítes (eram 69: entram `test:buscaapp` e `test:buscacancelada`); 20 com o bloqueio próprio, 50 sob o bloqueio do CI e 1 declarada no registro |
| `npm run test:ci` com `YUI_DB_NATIVE=*` | **71/71** suítes |
| `npm run test:tts-ia` (fora da CI, cobre o `llmHandler`) | **68/68** |
| `npm run test:docssync` | **14/14** |
| App (`cd apps/yui-app && npm test`) | **58 ok**, 0 falha |
| `npm run test:buscaapp` (novo, na CI) | **17/17**, ~3 s |
| `npm run test:buscacancelada` (novo, na CI) | **18/18**, ~3 s |
| `npm run test:cobertura-bloqueio` (ganhou o teste do id `test:soak2h`) | **12/12** (eram 11) |
| `npm run test:cotahora` (a exceção conhecida acabou; o texto exato; a lista fechada de chamadores) | **21/21** |
| `test:dev` (`tests/dev`, dentro da CI; os testes da busca do app foram ajustados e ampliados) | **73 ok** |
| Retrato do que o processo único manda ao provedor: as 19 situações | **idêntico** byte a byte (SHA-256 `818a806a…c0c41`); as 4 dos comentários **idênticas** (`5d82ac1d…`) |
| Rodada curta do driver do `test:soak2h` (modo local, sem produção, cópia do código em pasta temporária apagada depois) | **ESTÁVEL**; o bloqueio aceitou o id novo (**0 bloqueios externos**); ~6 min (passou dos 3 pedidos: veja o §15.5) |
| Fim de linha | conferido por um script Node em todos os arquivos mexidos ou novos: **MISTOS: 0** |
| Processos e pastas temporárias | nenhum processo do teste ficou no ar; as pastas temporárias dos testes novos e da rodada curta foram apagadas (sobram, de antes e de outros testes, as pastas `yui-ag-*`, `yui-dev-p*` e `yui-ws-*` do `test:dev` e de `test-alerts`/`test-llm-safety`, que esses testes nunca apagaram; as que esta sessão criou foram removidas) |

Os comandos longos rodaram em segundo plano, com espera por sinal real (a linha final do log); nenhum monitor ou comando ficou rodando no fim.

### 15.7 Mutações

Uma mudança por vez no código de produção, rodando os testes certos e restaurando o arquivo (conferido byte a byte: **idêntico** em todas):

| # | Mutação no código de produção | Quem derrubou |
|---|---|---|
| 1 | A reutilização cancelada deixa de refazer a busca | `test:buscacancelada` B, C, F (o esperador fica sem resultado) |
| 2 | Refaz por **qualquer** razão (política, prazo, desconhecida) | `test:buscacancelada` D |
| 3 | Ignora o cancelamento do próprio esperador | `test:buscacancelada` D |
| 4 | Sem o limite de uma nova tentativa (laço) | `test:buscacancelada` F |
| 5 | A porta de saída deixa de valer na nova tentativa | `test:buscacancelada` E |
| 6 | A nova busca não entra no mapa das buscas em andamento (cada esperador faz a sua) | `test:buscacancelada` C |
| 7 | A nova tentativa usa uma reserva "ok" em vez da própria (`takeUser`) | `test:buscacancelada` B, C, E (cobrança e limites) |
| 8 | A razão do cancelamento é sempre `dono` | `test:buscacancelada` A, D |
| 9 | A busca privada passa a entrar nas buscas em andamento | `test:buscacancelada` G e `test:buscaapp` D |
| 10 | A busca do app deixa de ser privada (`privado: false`) | `test:buscaapp` D (cache e simultâneas) |
| 11 | A busca do app deixa de levar o dono da consulta (`userId: null`) | `test:buscaapp` A, B, E |
| 12 | A falha dos buscadores vira "nenhum resultado" | `test:buscaapp` B (teto mensal) e E (contrato) |
| 13 | O `web-search.js` volta a ter um endereço de buscador próprio | `test:buscaapp` F e `test:cotahora` F |
| 14 | O texto único volta à frase antiga | `test:cotahora` (texto exato) |
| 15 | O driver volta a declarar o teste como `test:operacao` | `test:cobertura-bloqueio` |
| 16 | As exceções do `test:soak2h` saem do registro (id errado) | `test:cobertura-bloqueio` |

(A mutação 14 não derruba o `test:buscaapp` por causa do texto, de propósito: ele compara com a constante; o texto exato é do `test:cotahora`. Uma 17ª descoberta do caminho: a primeira rodada do `test:cotahora` falhou sozinha depois da integração porque a lista **fechada** de chamadores do `searchWeb` não conhecia o `web-search.js`; ela passou a conhecê-lo, com o comentário de que ele entrou na porta.)

### 15.8 Riscos e o que não foi verificado

- **A reutilização cancelada está inerte em produção** até alguém usar `cancelarBusca(controller, 'dono')` (§15.3).
- **Um esperador só refaz uma vez.** Se a nova busca (de quem liderou) também for cancelada, quem a aproveitava recebe o cancelado: é o "sem laço" da Liz, mas significa que um esperador pode ficar sem resultado mesmo sem ter cancelado nada.
- **A busca do app com `YUI_OWNER_ID` ausente** não tem limite por pessoa (só o teto global e a porta valem); no `dev:api` (que não liga a cota) a porta é aberta e só com memória, como já estava registrado no §13.8.
- **O texto único é o mesmo para falha de rede, bloqueio e prazo**, não só para cota/porta: a pessoa não distingue "cota cheia" de "buscador fora do ar" (é o que a Liz pediu: sem detalhe interno); quem diagnostica usa o log e o diagnóstico do dono.
- **Não verificado:** nada rodou no notebook, no Discord de verdade nem com a IA ou um buscador reais; o teste de 2 horas completo não foi rodado aqui (só a rodada curta); o comportamento em produção só vale depois do commit e do deploy que o Braga autorizar.

### 15.9 Decisões para a Liz e o Braga

1. **A regra da reutilização cancelada está inerte em produção** até haver um chamador que cancele com a razão `dono`. Quer que eu ligue isso a algum cancelamento real (por exemplo, um botão de cancelar a pesquisa no app) numa rodada própria, ou fica só pronta?
2. **Texto único para tudo** (inclusive falha de rede e bloqueio dos buscadores, não só cota e porta): de acordo, ou quer um texto à parte para "o buscador falhou"?
3. **`webSearchEnabled: false` no módulo de código:** a busca do app já passa pela cota, mas a ferramenta continua desligada nas execuções do servidor. Mantém assim ou liga (agora que ela passa pela cota)?
4. **O teste de 2 horas no notebook** usa uma cópia isolada do código **anterior** a esta rodada (com o id antigo `test:operacao`). Para a próxima rodada de 2 horas, copiar o código e o registro desta rodada (o id `test:soak2h`)?

## 16. O teste de 2 horas no ASUS (18/11/2026)

**O que foi:** o `scripts/soak-dois-processos.mjs` (código **anterior** às rodadas de perfis e de fechamento) rodou 120 minutos no ASUS X450LD (i7-4500U, 4 GB, HDD, Node 24.14) como tarefa temporária SYSTEM (sessão 0, o mesmo ambiente da tarefa `YuiBot`), numa pasta isolada (`C:\medicao-yui`), com Discord, IA e busca falsos, o supervisor de verdade e o bloqueio de integração externa. A Yui de produção (`C:\Yui`) não foi tocada; a saúde dela foi lida 25 vezes. Terminou com a tarefa e a pasta temporárias **apagadas** do notebook (conferido: nenhum processo usando a pasta, nenhum link dentro dela).

**Resultado:** o script marcou "COM PROBLEMAS" por **um** item, que é falha da **conferência** e não da Yui (abaixo). Todo o resto passou.

| Verificação | Resultado |
|---|---|
| Mensagens | 288 (239 de chat e 33 de pesquisa mais as das baterias), 288 respostas finais, **0 duplicadas, 0 sem resposta, 0 vazamentos** entre pessoas |
| Lembretes | 2, **cada um entregue 1 vez** (um com o bot caindo no meio do envio; outro no reinício do supervisor) |
| Subida | 8 s até o cérebro e o bot prontos; bateria de 3 mensagens boa depois de cada evento |
| Queda do bot no meio de um lembrete | voltou em 69 s; 1 DM; cérebro intocado |
| Queda do cérebro com uma mensagem em andamento | voltou em 95 s; **1 resposta final**; o bot não foi religado à toa e reconectou; cota 8 para 8 |
| Queda dos dois de uma vez | voltaram em 76 s, com processos novos |
| Reinício controlado do supervisor | saída 0 do anterior; 75 s fora; **cota 16, 16, 16**; 1 DM do lembrete |
| Bloqueios externos | 0 |
| Produção | saudável em 25 leituras, 0 falhas; as tarefas `YuiBot` e `YuiWebApp` seguiram rodando |

**Os PIORES valores (por processo, amostras de 5 s; a Liz pediu os piores e não só as médias):**

| | cérebro | bot | supervisor |
|---|---|---|---|
| Memória física (RSS) máxima | 84 MB | 148 MB | 50 MB |
| RSS mediana (p95) | 32 MB (78) | 32 MB (108) | 9 MB (36) |
| Memória **privada** máxima (a mais fiel no Windows) | 134 MB | 138 MB | 25 MB |
| Heap máximo | 28 MB | 52 MB | 7 MB |
| CPU, pico num intervalo de 5 s | 0,7% | 1,2% | 0,1% |
| CPU p95 | 0,3% | 0,2% | 0,1% |

- **Soma dos três no mesmo instante:** memória privada máxima **294 MB**; soma dos RSS máxima 242 MB (os picos de RSS vêm logo depois de cada subida, quando o Windows ainda não reduziu o conjunto de trabalho).
- **RAM livre mínima do notebook:** **1002 MB** (1455 MB no início). Sobrou folga para a Yui de produção e o OmniRoute.
- **Crescimento de memória** por processo longo: de −10 a +1,5 MB/h, **sem tendência de vazamento** (o processo mais longo, o supervisor, ficou 84 min: −3,4 MB/h). Como as quedas são de propósito, nenhum cérebro ou bot viveu mais de 53 minutos.

**O único "problema" (e por que não é da Yui):** "a cota por hora no disco (15) não bate com as buscas despachadas na última hora (13)". O arquivo da cota só **poda** as entradas com mais de 1 hora quando **grava**; a última gravação foi 3 minutos antes da conferência final, e as duas entradas mais antigas (17:49:32 e 17:50:45 UTC) já tinham passado de 1 hora e continuavam no arquivo. Refeita a conta com a janela de 1 hora (conferido nos dados brutos copiados do notebook): **13 = 13**. O conferidor contava as entradas vencidas. **Corrigido** em `cotaNoDisco({ desde })` (a conferência final conta só as entradas dentro da janela; as comparações "antes e depois" de uma queda continuam contando o arquivo como está, para uma entrada vencida no meio não mudar a conta).

**Limites do teste (ditos com franqueza):** IA, busca e Discord falsos (a IA local e o Whisper não entram); uma máquina só; o código era o **anterior** aos perfis de IA e à rodada de fechamento (a busca do app na cota central, a reutilização cancelada e o texto novo não rodaram lá); o registro das exceções usava o id antigo `test:operacao`. Uma nova rodada de 2 horas com o código final e o id `test:soak2h` fica para antes de qualquer produção, a pedido do Braga.

### 16.1 A segunda rodada de 2 horas (18/11/2026, depois da correção do conferidor)

Mesmo teste, mesma máquina e a mesma pasta isolada, com o código **das rodadas de fechamento** (antes do piloto do app) e o id `test:soak2h` no registro. **Resultado: ESTÁVEL, 120 de 120 minutos, código de saída 0.** Os dados originais estão em `logs/medicao-asus-soak2h-2a-2026-11-18/` (fora do git).

| Verificação | Resultado |
|---|---|
| Mensagens | 283 respostas finais para 283 mensagens; **0 duplicadas, 0 sem resposta, 0 vazamentos** |
| Lembretes | 2, **cada um entregue 1 vez** |
| Quedas | bot no meio do envio de um lembrete: 79 s, 1 DM; cérebro com mensagem em andamento: 90 s, 1 resposta final, cota 5 para 5; os dois de uma vez: 78 s; reinício do supervisor: 71 s fora, cota 21, 21, 21 |
| Cota | **18 no disco = 18 buscas despachadas na última hora** (o falso problema da primeira rodada não voltou) |
| Produção | saudável em 26 leituras, 0 falhas; bloqueios externos: 0 |

**Os PIORES valores:** memória privada máxima: cérebro 134 MB, bot 137 MB, supervisor 25 MB; **soma dos três no mesmo instante: 274 MB** (soma de RSS: 241 MB). RSS máximo (logo depois das subidas): 85, 111 e 50 MB; mediana 33, 32 e 10 MB. CPU, pico num intervalo de 5 s: cérebro 0,7%, bot 0,7%, supervisor 0,1%; p95 de 0,3% ou menos. **RAM livre mínima do notebook: 1285 MB.** Crescimento de RSS por processo longo: de −10 a +7,8 MB/h (o +7,8 é de um cérebro de 34 min, ainda na acomodação depois da subida; abaixo do limite de atenção do teste, 10 MB/h).
**Nota de transparência:** por volta de 4 minutos, no fim do teste (17h58 a 18h03 no relógio do PC), o painel do OmniRoute foi aberto no notebook (para atualizar a lista de modelos do Google) e a RAM livre caiu momentaneamente para cerca de 1250 MB; a mínima registrada pelo teste (1285 MB) pode incluir esse momento.
**O que este teste não cobre:** o código do **piloto** (o reinício controlado dos dois processos pelo supervisor, o diagnóstico no app e o perfil no chat do app). Por isso há um teste final de cerca de 30 minutos com **exatamente o código do piloto** (§16.2).
