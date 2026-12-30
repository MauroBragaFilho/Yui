# Conversas por conversa no servidor, compactação automática e o app mobile (M0 + M1), 30/11/2026

Pedidos do Braga (30/11):
- "cria a compactação automática por conversa";
- "pode iniciar o app mobile";
- "quero poder compartilhar a conversa do app desktop com o mobile".

Painel web CONGELADO desde 30/11: nada novo entra nele.

## 1. O que muda e por quê

**Hoje:** o chat do Desktop usa um fio único no servidor (`desktop:owner`), com as últimas 10 trocas, a fala cortada em 500 caracteres e a resposta em 800. O fio é igual para todas as conversas. Por isso, entre uma mensagem e outra, ela não lembra o que leu. O histórico que o app manda é ignorado. O "128k" do app é só número de catálogo. O botão "Compactar" do app manda um pedido de resumo que o servidor recusa (a fala passa de 4000 caracteres).

**Agora:** o servidor guarda CADA conversa separada, com texto inteiro, e compacta sozinho:
- resume a parte antiga quando o contexto total chega perto de 80% e mantém o trecho recente inteiro (a conta é feita sobre o histórico: ver 2.3);
- vale para o Desktop e para o celular;
- o celular lista as conversas (as do Desktop também) e continua qualquer uma;
- o botão "Compactar" do Desktop passa a compactar a conversa no servidor.

**Fica para o segundo passo:** o Desktop mostrar na tela dele as mensagens que vieram do celular. A Yui já sabe delas (o contexto é do servidor); só a tela do Desktop ainda não exibe.

## 2. Contrato (servidor), todas as rotas autenticadas pelo token de aparelho, como o resto de `/v1/desktop/*`

### 2.1 Qual conversa

Cada pedido do chat aponta para uma conversa. Em ordem de prioridade:

1. **Cabeçalho `X-Yui-Conversa: <id>`.** O id segue `^[0-9a-f]{12,32}$`; qualquer outro valor dá 400.
   - O celular gera o id: 24 hex aleatórios.
   - Se a conversa não existe, ela é criada. A origem vem da plataforma do aparelho: `android`/`ios` vira `celular`, o resto vira `desktop`.
2. **Sem o cabeçalho, `prompt_cache_key` do corpo.** O id é `hashDaSessao(prompt_cache_key)` (12 hex). O Desktop já manda a chave: é o id da sessão do PI.
3. **Sem nenhum dos dois:** o fio antigo `desktop:owner`, que continua como compatibilidade.

A origem "programa" (`X-Yui-Origem: programa`) NÃO muda: usa o histórico do próprio programa e nunca grava em conversa.

### 2.2 O que a conversa guarda

O arquivo de cada conversa é `<pasta de dados>/desktop-conversas/<id>.json`, com gravação atômica (arquivo temporário e depois rename). Campos:

- `id`, `titulo` (a primeira fala do usuário, até 60 caracteres, numa linha), `origem` (`desktop` ou `celular`), `criadaEm`, `atualizadaEm` (ms);
- `resumo` (string ou null) e `compactacoes` (contador);
- `mensagens`: lista de `{ role, content, em, origem, tool_calls?, tool_call_id? }`.
  - A fala do usuário entra inteira (até o limite de 4000 da fala).
  - A resposta final entra inteira.
  - A trilha de ferramentas do turno também entra: as chamadas e os resultados da cauda do app e das `yui_*`. Cada resultado é cortado em 8 KB com o marcador `[cortado]`, para ela lembrar o que leu. No prompt do modo agente, só os resultados mais recentes vão inteiros (até 32 mil caracteres, o último sempre inteiro); os mais antigos vão com os 300 primeiros caracteres e um aviso para chamar a ferramenta de novo. O arquivo gravado continua completo.
  - Turno não terminado (resposta com `tool_calls` do app) não grava nada; grava só no texto final, uma vez, como hoje.
  - O erro amigável nunca entra.

Limites e regras:
- até 200 conversas; ao passar, apaga a de `atualizadaEm` mais antiga;
- retenção de `YUI_DESKTOP_CONVERSAS_DIAS` dias sem uso (padrão 30);
- cada arquivo tem no máximo 4 MB; se passar mesmo depois de compactar, corta as mensagens mais antigas com uma linha neutra "[parte antiga cortada]";
- o "esquecer tudo" do dono (`aoEsquecerTudo`) apaga todas as conversas.

### 2.3 Compactação (servidor)

- **Orçamento:** `YUI_DESKTOP_CONTEXTO_TOKENS`, padrão 128000. A estimativa é tokens = ceil(bytes UTF-8 / 4) do (resumo + mensagens).
- **Automática:** depois de gravar um texto final, se o histórico da conversa passa de 30% do orçamento, compacta em segundo plano. O orçamento é o do modelo inteiro e o histórico é só uma parte: o system, as ferramentas e o turno atual (o que ela lê agora) precisam do resto, e a janela das mensagens do modo agente é de 300 mil caracteres. Com o resto somado, 30% do histórico dá perto de 80% do contexto total. Revisão de 30/11: o contrato dizia 80% do histórico, o que estouraria a janela. Uma por conversa de cada vez; nunca atrasa nem derruba a resposta já enviada.
  - No começo de um turno NOVO (não continuação), se passa de 40%, compacta antes, com o prazo do chat.
  - Se falhar, usa o corte de reserva.
- **Como compacta:**
  - O trecho recente fica inteiro: os turnos mais novos que somam até ~10% do orçamento (~50 mil caracteres), nunca cortando um turno ao meio, e no mínimo o último turno.
  - O resto, junto com o `resumo` anterior, vira um resumo novo pelo modelo. O prompt de sistema é próprio, em português, SEM a persona e SEM ferramentas. Ele pede:
    - objetivo e pedidos do Braga;
    - decisões tomadas;
    - arquivos e pastas lidos, com o que importa de cada um;
    - o que foi feito, o que falta, erros encontrados;
    - preferências ditas na conversa.
  - Saída de até 4096 tokens.
  - A rota é a mesma do chat do dono, respeitando a rota privada e o perfil (`perfilDoApp`/`selecionarPerfil`); perfil fechado = não compacta pelo modelo, usa o corte de reserva.
- **Corte de reserva** (sem modelo ou se ele falhar): mantém o `resumo` anterior, acrescenta "[N mensagens antigas foram removidas sem resumo]" e descarta as mensagens antigas.
- **No prompt:** o `resumo` entra como uma mensagem `system` curta logo depois do system principal: "Resumo do início desta conversa (compactado): …"; depois vêm as mensagens recentes.
- **Manual (botão "Compactar" do Desktop):** é um pedido a `POST /v1/desktop/chat/completions` com o cabeçalho `X-Yui-Tarefa: compactar` (qualquer outro valor dá 400).
  - O servidor compacta a conversa apontada AGORA (se houver pelo menos 2 turnos fora do trecho recente; senão responde o resumo atual ou "Nada para resumir ainda: o pedido original continua valendo; comece por ele.").
  - Responde no formato OpenAI de sempre (stream ou não, como o pedido), com o texto do resumo como resposta do assistant e `usage` estimado.
  - Não passa pelo limite de 4000 caracteres da fala (o corpo traz o pedido de resumo do app, que é ignorado: quem resume é o servidor com a conversa DELE).
  - Conta no limite de continuação (o mesmo das continuações do agente).
  - Não grava fala nem resposta na conversa e não captura memória.
- **Auditoria:** `desktop.conversa`, sem conteúdo: `{ acao: 'compactar', id, antes, depois, modo: 'auto'|'manual', resultado: 'ok'|'reserva'|'nada' }`, mais `acao: 'apagar'` e `acao: 'criar'`.

### 2.4 Rotas novas

| Método e caminho | Resposta |
|---|---|
| `GET /v1/desktop/conversas?limite=50&arquivadas=1&q=texto` (limite de 1 a 200) | `{ conversas: [{ id, titulo, origem, criadaEm, atualizadaEm, mensagens, compactada, fixada, arquivada, tipo, projeto }] }` (ISO nas datas; fixadas primeiro, depois a mais nova primeiro; `mensagens` = quantas `user`+`assistant` com texto). Sem `arquivadas`, só as não arquivadas; com `arquivadas=1`, SÓ as arquivadas. `q`: ver 2.6 |
| `GET /v1/desktop/conversas/<id>` | `{ id, titulo, origem, criadaEm, atualizadaEm, resumo, fixada, arquivada, tipo, projeto, mensagens: [{ role: 'user'\|'assistant', texto, em, origem }] }`: só falas e respostas com texto (a trilha de ferramentas não sai); a fala sai como a pessoa escreveu, sem a descrição da imagem nem a transcrição do áudio (só a imagem: vazia no Desktop, `(imagem)` no celular); 404 `nao-encontrada` |
| `PUT /v1/desktop/conversas/<id>` | corpo JSON com qualquer destes: `titulo`, `fixada`, `arquivada`, `tipo`, `projeto`; responde 200 com o item da lista (ver 2.6); 400 `entrada-invalida`, 404 `nao-encontrada`, 409 `limite-de-fixadas` |
| `DELETE /v1/desktop/conversas/<id>` | `{ ok: true }`; 404 se não existe |

`ehRotaDesktopS2` passa a aceitar `conversas`. O cumprimento passa a ser por conversa: abre com saudação se a conversa está vazia ou se a última troca dela foi há `YUI_CUMPRIMENTO_HORAS` ou mais.

### 2.5 Pareamento do celular (M0)

É o MESMO fluxo do Desktop (`aparelhos.js`): código, "sim CÓDIGO" na DM, token de acesso e renovação. O que muda:
- a plataforma `android` (ou `ios`) é aceita como hoje;
- o texto da DM e das respostas diz "app da Yui no celular" em vez de "Yui Desktop" quando a plataforma é `android`/`ios`;
- "meus aparelhos" mostra os dois tipos.

Aprovar ação ou plano continua SÓ pela DM. O celular só recusa, como o Desktop.

### 2.6 Organizar as conversas: renomear, fixar, arquivar, projeto e busca (13/12/2026)

Campos novos e OPCIONAIS no arquivo da conversa (ausente = padrão, então os arquivos antigos continuam valendo): `fixada` (boolean, padrão `false`), `arquivada` (boolean, padrão `false`), `tipo` (`geral` ou `projeto`, padrão `geral`) e `projeto` (`{ pasta, pc }` ou `null`; só existe quando o tipo é `projeto`). Nas respostas eles sempre aparecem, com `projeto: null` na conversa geral.

Regras:
- **Renomear:** `titulo` do PUT (espaços repetidos viram um, depois do trim: de 1 a 60 caracteres). O título escolhido a mão sobrevive a turnos novos (o servidor só dá o título automático quando ele está vazio).
- **Protegida** = fixada ou de projeto. Não vence por falta de uso, e o corte dos 200 nunca a apaga (sai a não protegida mais antiga). No máximo `MAX_PROTEGIDAS` = 50: o PUT que criaria a 51ª responde 409 `limite-de-fixadas`.
- **Perdeu a proteção** (soltou e não é de projeto, ou virou `geral`): `atualizadaEm` vira agora, para ela ter 30 dias novos em vez de sumir de uma vez. Fixar, arquivar e renomear NÃO mexem em `atualizadaEm`.
- **Arquivada:** fora da lista padrão; `?arquivadas=1` lista só as arquivadas. Continua vencendo normalmente, a menos que seja protegida.
- **Projeto:** `tipo: 'projeto'` exige `projeto` (no mesmo corpo ou já gravado): `pasta` de 1 a 260 caracteres sem caracteres de controle e `pc` de 1 a 64 caracteres (letras, números, espaço, ponto, sublinhado e hífen). `projeto` numa conversa `geral` (enviado ou gravado) = 400; voltar a `geral` apaga o `projeto`.
- **PUT:** chave desconhecida = 400; nenhuma chave conhecida = 400; id inválido = 400. Usa PUT (e não PATCH) porque o CORS do servidor só libera GET, POST, PUT, DELETE e OPTIONS.
- **Busca** (`?q=`): de 2 a 100 caracteres depois do trim (senão 400). Sem diferença de maiúsculas e acentos, no título e no texto das falas e respostas (não nos resultados nem nas chamadas de ferramenta). Combina com `arquivadas` e `limite`.
- **Compactação** preserva os campos novos (ela regrava sobre a versão mais nova do arquivo, então uma mudança feita durante o resumo também fica).
- **Auditoria** (`desktop.conversa`): `alterar` com o id e os NOMES dos campos que mudaram; `buscar` com a quantidade de resultados e o TAMANHO da busca. Nunca o título, a pasta nem o texto buscado.
- **Fora desta lista:** a DM do Discord não faz parte dela (decisão de 13/12). As telas do Desktop e do Android que usam isso vêm depois; esta etapa é só o servidor.

### 2.7 Estado ao vivo: o que o cérebro está fazendo (13/12/2026)

`GET /v1/desktop/estado`, só do dono pelo aparelho, só com `YUI_DESKTOP_ESTADO_VIVO=ativo` (padrão `off`; lida a cada pedido, vale na hora). Desligada, responde `404` com o código `estado-vivo-desligado`. É um fluxo SSE (`text/event-stream`) para o indicador leve do Yui Desktop. A rota fica fora da lista pública do Funnel de propósito (a conexão dura até 30 minutos e a porta pública só atende 8 pedidos ao mesmo tempo, com prazo de 125 s): só pelo Tailscale e pela rede de casa.

- **Eventos.** `event: estado` com `{ "estado", "detalhe", "desde", "seq" }`: o primeiro chega assim que a conexão abre (o estado de agora), os seguintes a cada mudança (rajadas curtas são juntadas em cerca de 150 ms, para não piscar). `event: ping` com `{ "agora": "<ISO>" }` a cada 15 s: o cliente deve tratar uns 45 s sem nenhum evento como conexão perdida e voltar para `idle`. `event: fim` com `{ "motivo": "tempo" | "desligado" }` antes de a Yui fechar (30 minutos de vida; ou a chave desligada, percebido na batida seguinte): o cliente reconecta.
- **`estado`** é um enum fechado: `idle`, `listening`, `thinking`, `searching`, `tool_running`, `waiting_dm`, `speaking`. Com várias atividades juntas, vence: `waiting_dm` > `tool_running` > `searching` > `speaking` > `listening` > `thinking` > `idle`.
- **`detalhe`** é `null` ou uma frase curta FIXA escolhida pelo servidor numa tabela (`DETALHES` em `src/core/desktop/estadoVivo.js`, até 40 caracteres), como "Lendo a agenda" ou "Aguardando aprovação na DM". Nunca texto do modelo, do dono, de arquivos, caminhos, URLs, argumentos de ferramenta nem ids; uma ferramenta que a tabela não conhece vira a frase genérica.
- **De onde vem cada estado (só no processo do cérebro).** `thinking`: o turno do chat do Desktop inteiro. `tool_running` e `searching` (pesquisa na web): a execução de cada ferramenta `yui_*` do servidor. `listening`: `POST /v1/desktop/audio/transcricao`. `speaking`: `POST /v1/desktop/audio/fala`. `waiting_dm`: do pedido de aprovação aberto na DM até ser aprovado, negado, recusado no app, substituído ou vencer (o "Aguardando aprovação na DM" do app). O bot do Discord e a call são outros processos e não aparecem aqui. Cada atividade vence sozinha depois de um tempo (5 min; 15 min na espera da DM), então um fim perdido nunca prende o indicador.
- **Limites.** No máximo 4 fluxos abertos ao mesmo tempo (o 5º leva `429` com o código `muitos-fluxos`). A auditoria (`desktop.estado`) guarda só o resultado da abertura. A rota entra no guarda de rotas (`desktop.estado`, leitura do dono) como as outras telas.

## 3. Desktop (fork, ramo `yui`)

- **Pedido de resumo da compactação** (botão e automática do PI) para o provedor da Yui: leva `X-Yui-Tarefa: compactar` e a mesma `prompt_cache_key` da sessão. O resumo que volta é guardado como o checkpoint do PI, como já é hoje.
- **O repassador local** (que põe o token do aparelho) deixa passar `X-Yui-Tarefa` e `X-Yui-Conversa`, e só esses dois cabeçalhos novos.
- **Janela do modelo `yui` no catálogo:** 128000, igual ao orçamento padrão do servidor.

## 4. App mobile M0 + M1 (`apps/yui-app`, Expo)

- **Entrada só no celular:** `App.native.tsx` (o Metro escolhe esse arquivo no Android/iOS; o site do painel continua usando `App.tsx`, que NÃO muda). O código novo fica em `apps/yui-app/movel/`, fora do `src/` do painel, para o carimbo do painel não mudar.
- **M0, conexão:**
  - o endereço vem do build (`EXPO_PUBLIC_YUI_SERVER_URLS`) e só vale https (o `.ts.net` do Tailscale), como no Desktop; sem https, falha fechada com a frase "Abra o Tailscale no celular";
  - pareamento pelo mesmo protocolo do Desktop, com plataforma `android`;
  - tokens no `expo-secure-store`, renovação com tolerância, sair e desconectar.
- **M1, telas** (barra inferior com 4 abas mais o ícone de conta):
  1. **Chat** (principal): lista de conversas do servidor (as do Desktop e as do celular), abrir uma e continuar, nova conversa. Usa o `/v1/desktop/chat/completions` com `X-Yui-Conversa`, sem ferramentas do app (as `yui_*` do servidor entram pelo modo agente só se o servidor oferecer: não mandar `tools`).
  2. **Central leve:** `/v1/desktop/resumo` (estado da Yui, alertas, "precisa de você" com as aprovações pendentes: só recusar).
  3. **Lembretes:** `/v1/desktop/lembretes`.
  4. **Memória:** `/v1/desktop/memoria` (ver e apagar, com confirmação).
  5. **Conta:** aparelho, servidor e desconectar.
- **Visual:** a identidade da Yui (roxo do `theme.ts`), modo escuro, toque mínimo de 44 px, sem emoji como ícone.

## 5. Segurança (para a Liz)

- **Dado novo guardado no notebook:** o texto das conversas do dono e, dentro da conversa, o que ela leu do PC (cortado em 8 KB por resultado). Tem retenção de 30 dias sem uso, apagar por conversa e o "esquecer tudo". Só o dono, por token de aparelho.
- **O resumo** vai pela mesma rota de IA do chat (respeita a rota privada).
- **Nada muda** em permissões, aprovações (só pela DM) nem na origem "programa".
