# Acesso fora do Tailscale pelo Tailscale Funnel, 30/11/2026

**Decisão do Braga (30/11):** acessar a Yui pelo celular sem deixar a VPN ligada e sem gastar nada. Escolheu o Funnel do Tailscale: grátis, sem domínio, com o https terminando no próprio notebook (ponta a ponta).

**Isto muda a decisão de 19/11** ("celular só pelo Tailscale, falha fechada"). Por isso:
- o código entra **DESLIGADO**;
- só é ligado depois que o Braga habilitar o Funnel no painel do Tailscale e pedir a chave do app;
- a recomendação é que a Liz revise antes de ligar.

## 1. Como fica

```
celular (sem Tailscale) ── https://notebook-yui.taild52b5a.ts.net:8443 ──► Funnel (o https termina no notebook)
                                                                             └─► http://127.0.0.1:3945 (porta PÚBLICA da Yui)
celular/Desktop (com Tailscale) ── https://notebook-yui.taild52b5a.ts.net:3939 ──► a porta de sempre (nada muda)
```

O Funnel é ligado no notebook com `tailscale funnel --bg --https=8443 http://127.0.0.1:3945`. Isso fica com a gente, depois do OK.

## 2. Servidor

### 2.1 Interruptor e porta

- **`YUI_ACESSO_PUBLICO`:** `off` (padrão) ou `ativo`.
- **`YUI_ACESSO_PUBLICO_PORTA`:** padrão `3945`.
- A porta pública escuta **SÓ em 127.0.0.1**. Ela é um servidor HTTP à parte, no mesmo processo que já atende a API (veja onde o `server.js` sobe a porta 3939), e só existe com `ativo`.

### 2.2 O que a porta pública faz, nesta ordem

1. **Só caminhos que começam com `/v1/desktop/`.** O resto responde 404 `{error:{code:'rota-inexistente'}}`, sem outro detalhe.
2. **A chave do app vem antes de tudo**, no cabeçalho `X-Yui-Chave-App`.
   - A comparação é pelo SHA-256 da chave, com `crypto.timingSafeEqual`, contra o hash guardado em `<DATABASE_DIR>/acesso-publico.json`, no formato `{ "hash": "<hex>", "impressao": "<8 primeiros hex do hash>", "criadaEm": <ms>, "sal": "<hex>", "redes": ["<hash curto>", ...] }` (sem prefixo da chave: ver "Condições da Liz"), gravado de forma atômica e com permissão restrita.
   - Sem chave guardada: 503 `{error:{code:'acesso-publico-sem-chave'}}`.
   - Chave ausente ou errada: 401 `{error:{code:'chave-app-invalida'}}`.
3. **Freio por IP real.** O IP real é o ÚNICO valor de `X-Forwarded-For` (o `tailscaled` SUBSTITUI o cabeçalho; ver "Condições da Liz", item 4), porque quem conecta na 3945 é o próprio `tailscaled`. Sem o cabeçalho, ou com valor inválido ou vários valores, o balde é `sem-ip`.
   - 10 chaves erradas em 15 min dão 429 a esse IP por 1 h, sem nem olhar a chave.
   - Há também um teto geral de 300 pedidos por minuto na porta pública: acima disso, 429.
4. **Passou:** o pedido segue para o MESMO despacho que `/v1/desktop/*` já tem (pareamento, token de aparelho, chat, conversas, telas, autorizador), sem caminho novo de autenticação.
   - O pedido conta como origem REMOTA.
   - A auditoria leva `via: 'publico'` (onde já se audita, acrescente esse campo).
   - O cabeçalho `X-Yui-Chave-App` é retirado antes do despacho.
   - Os limites de corpo continuam os mesmos.
5. **Auditoria `acesso.publico`, sem conteúdo:** `{ resultado: 'ok'|'chave-invalida'|'sem-chave'|'bloqueado'|'caminho-fora'|'limite', ip: <hash curto do IP> }`.
   - Recusas: no máximo 1 linha por IP por minuto.
   - `ok`: não auditar cada pedido (o despacho já audita).

### 2.3 A chave pelo chat (regra do dono: toda função também funciona pela conversa)

Só o dono, e só na DM:
- **"gera a chave do acesso público"** (e variações: "cria", "nova"):
  - gera 32 bytes aleatórios em base64url, guarda só o hash e responde a chave na DM;
  - junto vai o aviso "Digite esta chave no app do celular (Conta → Acesso fora de casa) e depois apague esta mensagem. Ela não aparece de novo.";
  - se já existe uma chave, pede confirmação ("sim, trocar"), e a nova invalida a antiga.
- **"revoga a chave do acesso público"**: apaga o arquivo, e a porta passa a recusar tudo.
- **"status do acesso público"**: diz se está ligado, a impressão digital da chave, quando foi criada, a porta, e quantas recusas houve na última hora.

Siga o padrão das outras funções do dono pela DM (procure como "meus aparelhos do desktop" e "revoga o aparelho" são tratados em `src/core/desktop/aparelhos.js` e por onde eles entram no fluxo da DM). Pedido fora da DM ou de outra pessoa: a Yui não reconhece a frase, e ela segue o fluxo normal.

### 2.4 Pareamento pelo público

Funciona como hoje: o código chega na DM e o dono responde "sim CÓDIGO". O texto da DM acrescenta "(pela internet, fora do Tailscale)" quando o pedido veio pela porta pública.

## 3. Celular (`apps/yui-app/movel/`)

- **Endereços do build** (`EXPO_PUBLIC_YUI_SERVER_URLS`, em ordem):
  - `https://notebook-yui.taild52b5a.ts.net:3939` (Tailscale);
  - `https://notebook-yui.taild52b5a.ts.net:8443` (público).
  - Os dois são https `.ts.net`, que as regras atuais já aceitam.
- **Chave do acesso fora de casa:** um campo de senha (com mostrar/ocultar) na Conta e na tela de pareamento. Guardada no SecureStore.
  - O cabeçalho `X-Yui-Chave-App` vai **SÓ** para o endereço público, nunca para o do Tailscale.
- **Escolha do caminho:**
  - tenta o Tailscale com prazo curto de conexão (3 s);
  - se não alcançar (erro de rede ou prazo), usa o público, desde que haja chave;
  - lembra o caminho que funcionou por 5 minutos.
  - O token do aparelho vale nos dois caminhos: é o mesmo servidor.
- **Mensagens:**
  - **401 `chave-app-invalida`:** "A chave do acesso fora de casa está errada. Peça uma nova na DM da Yui: 'gera a chave do acesso público'."
  - **503 `acesso-publico-sem-chave`:** "O acesso fora de casa ainda não foi ligado."
  - **Sem Tailscale e sem chave:** "Abra o Tailscale ou cadastre a chave do acesso fora de casa."
- **Na Conta:** mostra qual caminho está em uso ("Tailscale" ou "Internet (Funnel)").

## 4. Segurança (para a Liz)

- **Exposição:** a porta pública só existe com `YUI_ACESSO_PUBLICO=ativo` e com o Funnel ligado no notebook. Desligar é um comando: `tailscale funnel --https=8443 off`, ou `off` na chave.
- **Camadas:**
  1. chave do app (antes de tudo);
  2. só `/v1/desktop/*`;
  3. token do aparelho;
  4. pareamento só com "sim CÓDIGO" na DM;
  5. limites de pedidos e freio por IP.
- **Criptografia:** o https termina no notebook. Nem o Tailscale nem a Cloudflare leem o tráfego.
- **Fraqueza:** não há proteção contra enxurrada de acessos na frente (um notebook com 4 GB). O freio por IP e o teto geral ajudam; se acontecer, desligar o Funnel.
- **Vazamento da chave:** revogar pela DM e gerar outra. Se vazar junto com o celular, revogar também o aparelho ("revoga o aparelho X").

## 5. Condições da Liz (30/11)

A Liz (revisora de segurança) só aceita o acesso público com as condições abaixo. Tudo continua **DESLIGADO** (`YUI_ACESSO_PUBLICO=off`). Testes: `npm run test:acessopublico` e `npm run test:acessopublico-isolamento`.

### 5.1 Pareamento público só numa janela
- Na DM, o dono manda "libera o pareamento público" (ou "abre o pareamento público", "abre a janela de pareamento"): abre uma janela de **10 minutos**. "fecha o pareamento público" fecha.
- A janela é de **uso único** (seção 5.7) e fecha **sozinha no primeiro pareamento concluído pelo público** (quando os tokens do aparelho são entregues) e quando a chave é revogada. Ela vive só na memória: reiniciar o servidor também fecha.
- "status do acesso público" mostra se a janela está aberta e até que horas (UTC).
- Fora da janela, `POST /v1/desktop/parear` pela porta pública responde **403** `{"error":{"code":"pareamento-publico-fechado","message":"O pareamento pela internet está fechado. Na DM da Yui, mande: \"libera o pareamento público\"."}}`. A checagem vem depois da chave do app e antes de qualquer limite. O pareamento pelo Tailscale (porta 3939) não muda.

### 5.2 Avisos ao dono pela DM (`avisarDono`)
Cada aviso leva a hora (UTC) e o tipo do evento, nunca a chave nem o IP inteiro (só a rede mascarada, ex.: "189.40.x.x", ou o hash curto na auditoria).
- **Aparelho pareado pelo público** (inclusive o texto do pedido de pareamento, que agora mostra só a rede).
- **Rede nova com acesso bem-sucedido** (chave certa): o IP é agrupado em **/16 no IPv4** e **/32 no IPv6** (IPv4 dentro de IPv6 vale como IPv4). Só o hash (com sal) da rede fica em `acesso-publico.json`. No máximo **3 avisos por dia**; as redes novas além disso só contam no "status do acesso público" ("redes novas hoje").
- **IP bloqueado por chaves erradas**: 1 aviso por hora no máximo.
- **Chave gerada, trocada ou revogada** (com a impressão digital da chave e, na troca ou revogação, quantos aparelhos foram revogados).

### 5.3 Proteção contra sobrecarga (só na porta pública)
- No máximo **8 pedidos simultâneos**; o excedente leva **503** `{"error":{"code":"ocupado"}}`, sem fila.
- Corpo de no máximo **2 MB**: **413** `corpo-grande` por `Content-Length` antes de ler e também durante a leitura (o pedido é cortado e a conexão cai). A API ainda tem o limite dela de 64 KB para JSON.
- Prazos: `headersTimeout` 10 s, `requestTimeout` 125 s, `keepAliveTimeout` 5 s e `maxConnections` 64.
- Limites por IP, só pela porta pública: pareamento **5 por hora**, renovação de token **30 por hora**, `chat/completions` **60 por 10 min** (429 com `Retry-After`).
- A porta do Tailscale (3939) é outro servidor, com os contadores dela: encher a pública não a atrapalha (teste com as 8 vagas presas).

### 5.4 IP de origem sem falsificação (o que o código do Tailscale mostra)
Lido em [`ipn/ipnlocal/serve.go`](https://github.com/tailscale/tailscale/blob/main/ipn/ipnlocal/serve.go) (`addProxyForwardedHeaders` e `addTailscaleIdentityHeaders`):
- O `tailscaled` faz `r.Out.Header.Set("X-Forwarded-For", <endereço de quem conectou>)`: **substitui** qualquer `X-Forwarded-For` que o cliente mande (não acrescenta). Para o tráfego do Funnel esse endereço é o do cliente da internet.
- Para o Funnel ele também **apaga** os cabeçalhos `Tailscale-User-*`, `Tailscale-Funnel-Request` e `Tailscale-Headers-Info` que vierem do cliente e **põe `Tailscale-Funnel-Request: ?1`**. Esse cabeçalho só existe em pedidos do Funnel.
- Ajuste feito: vale o **único** valor de `X-Forwarded-For` (e tem de ser um IP válido). Ausente, inválido ou com mais de um valor (algo que o `tailscaled` nunca manda; só um processo local faria) cai no balde **`sem-ip`**, com os mesmos freios, limites e avisos. Antes valia o último valor.
- Decisão: não exigimos `Tailscale-Funnel-Request` (um processo local também poderia pôr o cabeçalho; quem protege é a porta escutar só em 127.0.0.1 e a chave do app).
- Teste: um proxy de teste que imita esse comportamento (substitui o `X-Forwarded-For` e põe `Tailscale-Funnel-Request`); o cliente manda um `X-Forwarded-For` falso e o freio e os avisos usam o IP real.
- O `authFailKey` da porta de sempre (`tailscale serve`, sem Funnel) não mudou.

### 5.5 Isolamento da porta pública
- (Ajuste final da Liz: depois desta lista de caracteres vale a TABELA positiva de rotas, seção 5.7.) O caminho cru só passa numa lista branca: `/v1/desktop/` + letras, números e `. _ ~ - /`; sem `//`, sem segmento `.` ou `..`, sem `%`, barra invertida, espaço ou `#`. `autorizar*`, `autorizacao*` e `aparelhos*` (qualquer sufixo, maiúsculas ou minúsculas) nunca passam. O resto é 404 `rota-inexistente`.
- `tests/test-acesso-publico-isolamento.js` manda mais de 2000 pedidos crus por TCP (caminhos, escapes, unicode, formas absolutas, `?` e `#`, 8 métodos, mais CONNECT, cabeçalhos `Host`, `X-Original-URL`, `X-Rewrite-URL` e `Transfer-Encoding` com `Content-Length`) e prova, com um espião no despacho, que nenhum chega ao admin, ao guarda nem aos aparelhos.

### 5.6 Princípios
- **Revogar ou trocar a chave invalida na hora**, sem reiniciar (a chave é lida do arquivo a cada pedido), e **revoga os aparelhos pareados pelo público com ela**: o aparelho guarda a impressão digital da chave usada (`chavePublica`), a DM do dono recebe a lista dos revogados e um pedido de pareamento pendente da chave antiga deixa de valer (410). Aparelhos pareados pelo Tailscale ficam.
- **A chave nunca reaparece**: o status mostra a **impressão digital** (8 primeiros hex do sha256 da chave), nunca o começo dela. O campo `prefixo` saiu do arquivo.
- **Nenhum log, auditoria, métrica ou relatório recebe a chave** (teste varre terminal, auditoria, arquivos, logs e avisos depois do fluxo inteiro).
- **Sem fallback**: chave ausente ou errada é 401 (503 sem chave guardada), mesmo com token de aparelho ou da API.
- **A autonomia da Yui não muda**: o pedido público usa o mesmo despacho e o mesmo ctx do aparelho (só acrescenta `via: 'publico'`); não cria aprovações novas. A única novidade é a fronteira.

### 5.7 Ajustes finais da Liz

**Ajuste 1: lista positiva de rotas públicas.** A regra "tudo em `/v1/desktop/` menos os bloqueados" saiu. Agora vale a tabela `ROTAS_PUBLICAS` (`src/core/api/acessoPublico.js`): método + caminho, com o formato exato de cada id. A checagem de caracteres da 5.5 continua valendo antes da tabela. Rota ou método fora da tabela = **404** `rota-inexistente`, sem detalhe (escolha: 404 e não 405, para não confirmar que o caminho existe), antes de contar no freio da chave. **Rota nova em `/v1/desktop/` não fica pública sozinha**: precisa entrar na tabela (e o teste de sincronia quebra até alguém decidir).

| Método | Caminho | Id |
|---|---|---|
| POST | `/v1/desktop/parear` | |
| GET | `/v1/desktop/parear/<id>` | uuid |
| POST | `/v1/desktop/token` | |
| POST | `/v1/desktop/sair` | |
| GET | `/v1/desktop/models` | |
| POST | `/v1/desktop/chat/completions` | |
| GET | `/v1/desktop/resumo` | |
| GET | `/v1/desktop/aprovacoes` | |
| POST | `/v1/desktop/aprovacoes/<id>/recusar` | `[0-9a-fA-F-]{6,36}` |
| GET, POST | `/v1/desktop/lembretes` | |
| DELETE | `/v1/desktop/lembretes/<id>` | 1 a 9 dígitos |
| POST | `/v1/desktop/lembretes/<id>/adiar` | 1 a 9 dígitos |
| GET | `/v1/desktop/memoria` | |
| DELETE | `/v1/desktop/memoria/<id>` | 1 a 9 dígitos |
| GET | `/v1/desktop/conversas` | |
| GET, DELETE | `/v1/desktop/conversas/<id>` | `[0-9a-f]{12,32}` |

**Ficam de fora (404 mesmo com a chave certa):** a porta do painel do app (`/v1/desktop/painel/*`, operações administrativas, só pelo Tailscale), o autorizador (`autorizar`, `autorizacao/*`), os aparelhos do dono (`aparelhos*`) e qualquer outra rota. Teste: `tests/test-acesso-publico-isolamento.js` percorre todas as rotas conhecidas do despacho, em 7 métodos, e prova que só as da tabela chegam ao despacho; um teste de sincronia lê `rotas.js`, `server.js` e `painelApi.js` e exige que toda família de rota tenha decisão na lista do teste.

**Ajuste 2: a janela do pareamento é de uso único e a reserva é atômica.**
- O primeiro pedido de pareamento pelo público com a janela aberta **reserva** a janela. Conferir e marcar a reserva é síncrono (`janela.reservar`, chamado em `pedirPareamento` antes de qualquer `await`), então dois pedidos simultâneos nunca passam juntos.
- Enquanto a reserva existe, outro pedido pelo público leva **409** `{"error":{"code":"pareamento-publico-em-uso","message":"Já existe um pareamento pela internet em andamento. Termine ou espere ele vencer."}}`.
- Tokens entregues (pareamento concluído): a janela **fecha**; o pedido seguinte leva 403 `pareamento-publico-fechado`.
- Recusado na DM, vencido (5 minutos do pedido) ou com falha (DM indisponível, 503): a reserva é **liberada** e a janela continua aberta até o fim dos 10 minutos.
- Fechar a janela pela DM, revogar a chave ou trocar a chave **cancela a reserva**; o pedido em andamento morre (410), mesmo que o dono já tenha dito "sim".
- Só vale para o pareamento pela internet: o do Tailscale (3939) não reserva nem é barrado.
- Os apps não precisam de frase nova obrigatória: o 409 traz a mensagem pronta em português. Se quiserem uma frase própria, o código é `pareamento-publico-em-uso`.
