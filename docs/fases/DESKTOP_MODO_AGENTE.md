# Yui Desktop: modo agente do chat ("Yui com ferramentas")

Decisão do dono (30/11/2026): no Yui Desktop a Yui (persona e memória dela) passa a programar de verdade. Este documento é o contrato de `POST /v1/desktop/chat/completions` quando o app manda `tools`. Complementa a seção 2 do `DESKTOP_API_V1.md` (que fica no repositório do app).

O servidor NÃO executa nada **do PC**. O modelo só PROPÕE as chamadas das ferramentas do APP (`tool_calls`); o app as executa no PC, passando pelo guarda (`/v1/desktop/autorizar`), e manda os resultados de volta. Código: `src/core/desktop/agente.js` e `rotas.js`. **Desde 30/11/2026** o modelo recebe também as ferramentas da PRÓPRIA Yui no servidor (`yui_*`, seção abaixo), que o servidor executa sozinho e que o app nunca vê.

## Modos
- **Sem `tools` (ausente, `null` ou `[]`)**: o chat de sempre, idêntico (só a última fala `user`; `system`, histórico enviado e demais campos ignorados; nunca `tool_calls`).
- **Com `tools` não vazio**: modo agente.

Campos desconhecidos do corpo (`store`, `stream_options`, `max_completion_tokens`, `prompt_cache_key`...) são ignorados, nunca 400. `tool_choice` é opcional (`auto` padrão; `none` chama o modelo sem ferramentas; `required` e `{type:"function",function:{name}}` com nome oferecido são repassados).

## Requisição
```json
{ "model": "yui", "stream": true,
  "messages": [
    { "role": "system", "content": "contexto técnico do app" },
    { "role": "user", "content": [{ "type": "text", "text": "leia o a.txt" }] },
    { "role": "assistant", "content": null, "tool_calls": [{ "id": "call_1", "type": "function", "function": { "name": "Read", "arguments": "{\"path\":\"a.txt\"}" } }] },
    { "role": "tool", "tool_call_id": "call_1", "content": "conteúdo do arquivo" }
  ],
  "tools": [{ "type": "function", "function": { "name": "Read", "description": "...", "parameters": { "type": "object", "properties": {} } } }] }
```
- `fala` = texto da ÚLTIMA mensagem `user` (string, ou a junção das partes `text`; `image_url` é ignorada; fala só com imagem = 400 com a frase "Ainda não consigo ver imagens por aqui..."). Limite: 32 mil caracteres no modo agente e 16 mil sem ferramentas (desde 30/11; antes era 4000).
- **Cauda do turno** = as mensagens DEPOIS dessa última `user`: só `assistant` com `tool_calls` (conteúdo opcional) e `tool` cujo `tool_call_id` casa com um `tool_calls[].id` anterior da cauda. Até 200 mensagens; cada `tool.content` é cortado em 64 KB com o marcador `[cortado]`; a cauda toda até 1,5 MB (acima disso, 400). Qualquer outra coisa na cauda (`system`, `user`, `assistant` sem `tool_calls`, `tool` sem par) = 400. **Os nomes e ids da cauda NÃO são conferidos contra as `tools` de agora** (a lista pode mudar no turno, por exemplo depois de um ToolSearch); só se exige texto de 1 a 512 caracteres.
- O histórico ANTERIOR à última `user` que o app manda é ignorado: o histórico dos turnos concluídos é o fio do servidor (`desktop:owner`).
- `system` (a primeira mensagem `system` do app) é o **contexto técnico do app**. Entra até 120 KB (`YUI_DESKTOP_AGENTE_SYSTEM_KB`, de 8 a 512): acima disso corta o MEIO da lista longa (as skills ativas ficam no meio), preservando o começo (60% do orçamento) e o fim (30%, onde ficam as instruções do projeto/AGENTS.md) com o marcador `[trecho do meio cortado]`, nunca 400. O orçamento de contexto do modelo (`YUI_DESKTOP_AGENTE_CONTEXTO_CHARS`) corta a CAUDA do turno antes do system: o system sempre vai inteiro, por ÚLTIMO no prompt, cercado por `<<<INSTRUCOES_TECNICAS_DO_APP>>>` e rotulado como instruções técnicas "siga quando não contrariarem as regras da Yui". Nunca substitui a persona. Ordem do prompt de sistema: persona da Yui (a mesma de todos os chats), regras do modo agente, memória autorizada, contexto do app.
- **`tools`**: até 128; `type:"function"`; `name` `^[A-Za-z0-9_.:-]{1,128}$` e sem repetição; `description` acima de 16 KB é CORTADA com `[cortado]` (as do app passam de 4 KB; nunca 400 por isso); `parameters` objeto JSON até 64 KB; total até 1 MB. Inválido = 400 `entrada-invalida`.
- O corpo todo pode ter até 8 MB (o chat sem tools segue com o limite de antes para o que importa: só a última fala).

## Resposta
Sem stream, com chamadas:
```json
{ "id": "chatcmpl-...", "object": "chat.completion", "created": 1, "model": "yui",
  "choices": [{ "index": 0, "message": { "role": "assistant", "content": null, "tool_calls": [{ "id": "call_1", "type": "function", "function": { "name": "Read", "arguments": "{\"path\":\"a.txt\"}" } }] }, "finish_reason": "tool_calls" }],
  "usage": { "prompt_tokens": 120, "completion_tokens": 30, "total_tokens": 150 } }
```
- Resposta final em texto: igual a hoje (`finish_reason:"stop"`). Só nela o servidor grava o fio (`fio.gravar`, UMA vez por turno) e captura memória; respostas com `tool_calls` e o erro amigável não gravam.
- `tool_calls` só com nomes que estão nas `tools` DESTA requisição (os outros são descartados; sobrando nenhum, vale o texto do modelo, ou uma frase de erro amigável). `arguments` é sempre texto JSON de objeto (ausente vira `{}`; objeto vira texto); inválido: UMA nova tentativa ao modelo, depois a frase "Não consegui montar o pedido de ferramenta direito agora...". Ids repetidos ou ausentes ganham ids novos. No máximo 32 chamadas por resposta.
- `stream:true`: SSE no formato OpenAI. Primeiro chunk com `delta.role` (e o texto em `delta.content`, se houver), depois `delta.tool_calls` com `index`, `id`, `type`, `function.name` e `function.arguments` em pedaços de até 1000 caracteres, o chunk final com `finish_reason:"tool_calls"` e `usage`, e `data: [DONE]`. A resposta é gerada inteira e emitida em chunks.
- **`usage`** (JSON e último chunk, nos DOIS modos): os números do provedor quando ele os devolve (modo agente); senão uma estimativa (4 caracteres por token) para o turno nunca ficar com zero.
- Erros: os de sempre (`muitas-requisicoes` 429, `inteligencia-indisponivel` 503, `tempo-esgotado` 504, `entrada-invalida` 400). Com a rota privada da IA fechada, a frase curta fixa em 200, sem nada enviado a provedor.

## Modelo e rota de IA
O modelo é chamado com as `tools` pela infraestrutura de IA do cérebro (nunca a cadeia legada do bot, que não faz tool calling): o perfil que o seletor escolhe para a conversa (`privado` para o dono quando declarado: único caminho e falha FECHADO; senão `conversa`/`raciocinio`, via OmniRoute) e, sem perfil, o Gateway da Yui em processo. A chamada é sempre sensível (arquivos do projeto): nunca provedor anônimo. `YUI_DESKTOP_AGENTE_MODELO` escolhe o modelo/combo do Gateway; o combo do perfil é o configurado em `YUI_IA_PERFIS`. Ambos precisam ser modelos que suportam tool calls. `AI_PRIVATE_LOCAL_ONLY=true` fecha a rota (503), porque ela é nuvem. As ferramentas internas da Yui (lembretes, pesquisa) ficam desligadas.

## Limites de taxa
Mensagem nova (cauda vazia): o limite de IA de sempre (30 por minuto). Continuações (cauda com resultados de ferramenta): teto próprio de 240 por 10 minutos por aparelho, para um turno de dezenas de passos nunca cair em `muitas-requisicoes`.

## Janela do modelo
O app assume 128 mil tokens de contexto e 8192 de saída. O servidor limita as mensagens a `YUI_DESKTOP_AGENTE_CONTEXTO_CHARS` (padrão 300000 caracteres): acima disso corta as etapas MAIS ANTIGAS da cauda (lote `assistant` + resultados) e põe uma linha-marcador; depois, se preciso, encurta os resultados restantes para 8 KB. Nunca um 400 no meio do turno. A saída ao modelo é de 8192 tokens (`YUI_DESKTOP_AGENTE_MAX_TOKENS`, de 256 a 8192), para `arguments` de escritas grandes de arquivo caberem: vale no lugar do teto global de 4096 e do `maxTokens` do perfil, e cada provedor corta só pela capacidade conhecida dele (Groq 8192, Cloudflare 2048, desconhecido 4096).

## Origem "programa" (Yui como modelo nos outros programas do PC)
Decisão do dono (30/11/2026): o Yui Desktop expõe um endpoint local OpenAI-compatível (VS Code, Open WebUI...) e repassa à mesma rota `POST /v1/desktop/chat/completions`, com o token do aparelho e os cabeçalhos `X-Yui-Origem: programa` e `X-Yui-Programa: <nome curto>` (letras, números, espaço, ponto, hífen e sublinhado, até 40), já SEM `tools`. Quem responde é a Yui:
- **Persona e memória** como no chat do app. Outro valor em `X-Yui-Origem` = 400; sem o cabeçalho, o comportamento de sempre.
- **Histórico é o do PROGRAMA** (cada conversa do programa é separada): só mensagens `user`/`assistant` com texto, as últimas 30, até 64 KB no total (corta as mais antigas). O `system` do programa (todas as mensagens `system`) entra até 8 KB, cercado por `<<<CONTEXTO_DO_PROGRAMA>>>`, depois da persona e da memória, e nunca a substitui. A fala pode ter até 16000 caracteres (no chat do app, 4000).
- **Nunca lê nem grava o fio `desktop:owner`** (não mistura com o chat do app nem com o Discord) e **não captura memória automática** dessas conversas.
- `tools`, `tool_choice` e `functions` são **ignorados** mesmo se vierem: o modo agente nunca vale nessa origem (resposta só em texto).
- **Limite de taxa próprio**: 30 por 10 minutos por aparelho (`YUI_DESKTOP_PROGRAMA_LIMITE`), no lugar do limite de IA do app (um programa em laço não esgota o chat do dono). Acima: 429 `muitas-requisicoes`.
- **Auditoria** `desktop.chat` com `origem:"programa"` e `programa` (o nome curto); nunca conteúdo.

## Cumprimento só no começo da conversa
Pedido do dono (30/11/2026): ela abria quase toda resposta com "Oi, Braga!". Regra para TODOS os chats do dono (a persona é uma só; código em `src/core/cumprimento.js`): cumprimentar e chamar pelo nome no começo SÓ quando a conversa começa ou quando a última troca foi há `YUI_CUMPRIMENTO_HORAS` horas ou mais (padrão 3). Nos outros casos o prompt leva a instrução explícita "continue a conversa direto, sem cumprimentar nem dizer o nome dele no começo".
- **Desktop (chat do app e modo agente)**: abertura = fio `desktop:owner` vazio; ou a sessão do app mudou (o app manda `prompt_cache_key` com o id da sessão; o fio guarda só um hash curto, 12 caracteres, da última sessão vista); ou a última troca foi há 3 h ou mais. No modo agente, a continuação com resultados de ferramenta nunca cumprimenta. Fio com histórico mas sem hora conhecida, e sem sessão nova, não é abertura. Reiniciar a Yui zera o fio (RAM) e, portanto, a próxima fala é abertura.
- **Origem programa**: abertura = o programa mandou só uma mensagem `user` (sem histórico).
- **Discord (DM do dono, pelo cérebro `src/cerebro/conversa.js`)**: mesma regra, usando o instante da troca mais recente do contexto por horas (`contextStore.lastAt`; o contexto vence em 6 h, então histórico vazio também é abertura). Só a DM do dono com persona. **Fora do escopo (registrado)**: a cadeia legada do bot (`llmHandler.js`) não recebe a regra; ela só roda sem o cérebro.

## Conversas e compactação

Desde 30/11/2026 o servidor guarda CADA conversa separada (`<DATABASE_DIR>/desktop-conversas/<id>.json`), com o texto inteiro e a trilha de ferramentas do turno, e compacta sozinho quando o histórico passa de 30% do orçamento (perto de 80% do contexto total, contando o system, as ferramentas e o turno atual) (`YUI_DESKTOP_CONTEXTO_TOKENS`, padrão 128000; retenção `YUI_DESKTOP_CONVERSAS_DIAS`, padrão 30). A conversa vem de `X-Yui-Conversa: <id>` (12 a 32 hex) ou, sem ele, do `prompt_cache_key`; sem nenhum dos dois vale o fio antigo `desktop:owner`. O botão "Compactar" é um pedido com `X-Yui-Tarefa: compactar`. Rotas novas: `GET /v1/desktop/conversas?limite=`, `GET /v1/desktop/conversas/<id>` e `DELETE /v1/desktop/conversas/<id>`. Contrato completo em `docs/fases/CONVERSAS_E_MOVEL.md`; código em `src/core/desktop/conversas.js`; testes em `npm run test:desktopconversas`.

## Ferramentas da Yui no servidor (`yui_*`)
Decisão do dono (Braga, 30/11/2026, "Ligo as ferramentas do servidor no chat do Desktop agora? Sim, agora"). Antes, só as ferramentas do app iam ao modelo e "como está a minha agenda essa semana?" virava "não tenho acesso". Agora o modelo recebe as DUAS listas. Código: `src/core/desktop/ferramentasServidor.js` (testes: `npm run test:desktopservidor`).

**Quais entram** (as mesmas que o dono tem na DM, pela MESMA política, nada a mais; só com o modo agente e só no chat do dono):
| Ferramenta | O que faz | Ação na matriz (decisão da DM do dono) |
|---|---|---|
| `yui_agenda_ler` (hoje, amanha, semana) | lê a Agenda do Google (passa pelo portão da rota privada de IA, como na DM) | `plan.agenda_read` (AUTO) |
| `yui_tarefas_ler` | lê o Google Tarefas (mesmo portão) | `plan.tasks_read` (AUTO) |
| `yui_lembretes_listar`, `yui_lembretes_criar`, `yui_lembretes_adiar`, `yui_lembretes_apagar` | os lembretes do dono (o mesmo armazenamento e a mesma leitura de datas das telas de lembretes) | `reminders.own` e `admin.reminders_edit` (AUTO) |
| `yui_memoria_buscar` | consulta a memória pessoal do dono (só lê) | `memory.read_own` (AUTO) |
| `yui_pesquisa_web` | pesquisa na web (títulos e links), a mesma da pesquisa privada | `plan.web_search` (AUTO) |
| `yui_listas_ler` | lê as listas salvas do dono | `plan.lists_read` (AUTO) |
| `yui_bds_buscar`, `yui_bds_listar`, `yui_bds_recentes`, `yui_bds_status` | a biblioteca BDS (só leitura; só com YUI_BDS_URL) | `bds.read` (AUTO) |
| `yui_letra_buscar` (`busca`, opcionais `artista`, `musica` e `palpite`) | busca a LETRA de uma música (o texto vem do LRCLIB; só leitura; só com `YUI_LETRAS` ativo, que é o padrão). Desde 04/12/2026 segue o mesmo caminho do Discord e do app (`buscarLetraParaFerramenta` em `src/core/letras/servico.js`): com o `GENIUS_ACCESS_TOKEN`, o Genius decide o artista do título sozinho ou, na dúvida, a ferramenta devolve as opções numeradas para a IA perguntar ao dono e chamar de novo com `artista` e `musica`; o LRCLIB sem a letra vira o link do Genius. A descrição manda não inventar `artista`: o artista que a IA acha mais provável vai em `palpite`, que só vale se o Genius não decidir e o LRCLIB tiver a música desse artista. Também manda usar esta ferramenta em vez de abrir sites de letras (a leitura deles não funciona). Desde a noite de 04/12/2026 a fala literal com pedido de letra nem chega à IA: o desvio por código de `conversar` em `src/core/desktop/rotas.js` (logo depois do desvio de mídia; fora da retomada, da mensagem com imagem, da fala que cita arquivo, pasta, documento ou área de trabalho, que é tarefa das ferramentas, e dos modos de programa e subagente) responde com `resolverPedidoDeLetra`, a pergunta pendente guardada por conversa do Desktop e o texto passado por `quebrasDoMarkdown` (o chat usa Markdown, que juntaria as linhas da letra); a ferramenta fica para o pedido vago ou dentro de outra tarefa, porque no teste do dono a IA escolheu o artista sozinha e pulou a pergunta. A auditoria (`letra.pedido`, e `desktop.chat` com `via: letra` no desvio) leva só o resultado e o tamanho, nunca a letra | `chat.read` (AUTO) |
| `yui_imagem_gerar` | gera uma imagem (só com YUI_APP_IMAGEM e o gerador registrado) | `chat.generate_image` (AUTO) |
| `yui_google_agenda_criar`, `yui_google_tarefas_criar`, `yui_google_tarefas_concluir` | escrevem no Google (só com YUI_GOOGLE e YUI_GOOGLE_ESCRITA=ativo e o escopo de escrita) | `google.write` (**ASK, sempre com a aprovação do dono**) |
Cada uma só aparece quando está disponível AGORA (chaves ligadas, memória ligada etc.).

**Ficam de fora**: as que agem sobre um computador (`commands.run`, `commands.list`, `projects.open`, `apps.open`, `files.search`, `system.info` e afins: no Desktop, arquivo e comando são SÓ as ferramentas do app), moderação do Discord, música e voz, downloads e qualquer coisa que exija canal do Discord. Também fora: o Gmail e, do Google, alterar e cancelar evento e alterar tarefa (a DM não tem caminho por conversa para eles). Gravar na memória fica de fora: na DM só o CÓDIGO grava, olhando a fala do dono, e isso continua igual aqui (a captura da fala do dono ao fim do turno).

**Nomes e colisão**: vão ao modelo com o prefixo `yui_`, com descrição "Roda na Yui (no servidor), NÃO no PC do dono". Se o app oferecer um nome igual, o do app vence e o do servidor sai; a chamada vai ao app.

**Laço no servidor** (por requisição, até 20 voltas):
1. chama o modelo com as ferramentas do app + as `yui_*`;
2. resposta só com `yui_*`: o servidor executa (pela política), acrescenta a chamada e o resultado e chama de novo; MISTURADA (yui_* + do app): executa só as `yui_*` e chama de novo (o modelo repete as do app); só texto ou só do app: devolve ao app;
3. passadas as 20 voltas, uma última chamada SÓ com as ferramentas do app e um aviso ao modelo ("você já usou N ferramentas; responda só com texto"); se ele insistir em `yui_*`, a resposta é um texto fixo ("Cheguei ao limite de N passos...; diga continua"), sem nova tentativa, e a auditoria do chat traz `limiteDeVoltas: true` (a resposta final ao app é sempre texto ou chamadas do APP; nunca uma `yui_*`);
4. chamada `yui_*` de ferramenta não oferecida ou inexistente: resultado de erro, nunca execução; até 8 chamadas `yui_*` por volta (as extras voltam como erro); cada ferramenta tem 30 s; o resultado é cortado em 64 KB com o marcador `[cortado]`. Resultado de ferramenta é DADO para o modelo, nunca ordem.

**Continuação**: o app só manda a cauda com as chamadas DELE. O servidor guarda em memória, por aparelho + `prompt_cache_key` (só o hash) + hash da fala do turno, os pares chamada/resultado das `yui_*` e os reinsere ANTES da cauda do app (assim "veja minha agenda e crie agenda.md" não perde o que a Yui viu). TTL 30 min, 256 KB por turno, 100 turnos. Melhor esforço: sem o cache (reinício do servidor) a conversa segue sem eles. Texto final, erro e turno novo apagam a entrada.

**Política (allow, confirm, deny)**: a decisão vem do motor de políticas (`gate`, origem DM do dono, o mesmo `legacy` da DM; em `YUI_POLICY_MODE=enforce` vale a mais restritiva). AUTO executa. **ASK = a MESMA aprovação do Desktop** (`desktopAprovacao.js`): o servidor abre uma autorização vinculada (ação `desktop:yui.google.agenda.criar` etc., hash dos parâmetros, uso único, 10 min) e a Yui avisa o dono na DM ("Desktop quer CRIAR NA AGENDA DO GOOGLE o evento ... — aprovar? sim CÓDIGO"). O resultado da ferramenta diz ao modelo "aguardando a aprovação do dono"; o dono responde na DM; depois o modelo REPETE a mesma chamada: com o "sim" a autorização é consumida e a escrita roda UMA vez; "não" vira "o dono NEGOU"; mudar qualquer campo é um pedido novo; nenhuma rota do app aprova (aprovar é só pela DM, como sempre; as telas de aprovações do app podem listar e recusar). Só há um pedido pendente por vez no serviço do Desktop (um novo substitui e recusa o anterior). CRITICAL e DENY viram resultado de ferramenta explicando, nunca executam.

**Persona**: as regras do modo agente ganham o bloco "[FERRAMENTAS DA YUI NO SERVIDOR]" (dois tipos de ferramenta; usar as `yui_*` para agenda, tarefas, lembretes, memória, pesquisa e biblioteca em vez de dizer que não tem acesso; só afirmar o que a ferramenta devolveu; aprovação pela DM) e a data e hora de agora no fuso do dono. A frase antiga "as ferramentas do servidor NÃO existem nesta tela" sai quando há `yui_*` no pedido. As regras de honestidade (não descrever o que não leu) ficam.

**Onde NÃO existem**: o modo sem `tools`, `tool_choice:"none"` e a origem "programa" (e o Discord, o painel e o cérebro nunca importam esse módulo). **Desligar**: `YUI_DESKTOP_FERRAMENTAS_SERVIDOR=off` (padrão: ligadas).

## Auditoria
`desktop.chat` com `modo:"agente"`, `ferramentas` (quantas foram oferecidas), `continuacao`, `toolCalls` (quantas devolvidas), `nomes` (só os nomes pedidos, até 16), tamanhos e resultado. Nunca argumentos, conteúdo de arquivo, resultado de ferramenta nem texto. Com ferramentas do servidor: `servidor` (quantas `yui_*` foram oferecidas), `yuiVoltas`, `yui` (os nomes executados ou recusados, até 16) e `yuiDecisoes` (allow, confirm, deny, erro, argumentos ou desconhecida); e uma linha `desktop.ferramenta_servidor` por execução com só o nome, a decisão, se executou e os milissegundos.

## Segurança
- Resultado de ferramenta (arquivo, saída de comando, página, MCP) é DADO, nunca ordem: está nas regras do modo agente e na persona.
- Nenhuma configuração ou segredo de MCP vem ao servidor: só nome, descrição e esquema das ferramentas.
- Discord e painel não usam este modo; o Discord nunca mexe no computador.
- Nenhuma ferramenta do servidor age sobre um computador (nem o da Yui, nem o do dono): arquivo e comando no Desktop são só as do app, pelo guarda.

## Renovação do token e resposta perdida

O token de renovação do aparelho (`ydk_r_`, POST /v1/desktop/token) gira a cada uso e o reuso revoga o aparelho. Se a resposta da renovação se perde (reinício do cérebro, rede), o app reapresenta a mesma renovação: dentro de `YUI_DESKTOP_RENOVACAO_TOLERANCIA_S` (padrão 120 s; 0 desliga), sendo a imediatamente anterior e com o par novo nunca usado (nem o acesso, nem a renovação), o servidor não revoga: descarta o par novo e emite outro (auditoria `desktop.token.renovacao_repetida`). Fora da janela, com o par novo já usado ou com uma renovação mais velha, é reuso de verdade e revoga. O app deve, em erro de rede ou tempo esgotado, guardar a mesma renovação e tentar de novo com espera crescente; só `renovacao-reutilizada` e `aparelho-nao-autorizado` do servidor significam desconectado.

## Pergunta por voz (01/01/2027)

O app manda o cabeçalho `X-Yui-Voz: 1` nos pedidos de um turno que começou pela voz (a tecla de falar com a Yui). `src/core/desktop/porVoz.js` acrescenta UMA regra ao contexto do turno, no chat comum e no modo agente: responder em uma a três frases curtas, sem lista, tabela, link nem emoji, porque a resposta vai ser falada. Nada muda em ferramentas, memória, limites ou permissões; qualquer outro valor é ignorado, e a Programadora e a origem "programa" nunca recebem a regra. A auditoria do chat ganha `porVoz: true` (só o fato). Testes: `npm run test:desktopmidia`. No WhatsApp, a fala conta como áudio: pede resumo e prévia, mas o "sim" que envia continua sendo digitado.

## Ouvir e assistir junto (30/11/2026)

O app avisa o que está tocando e a Yui "está junto": `src/core/desktop/midia.js` (código puro e estado) e `src/core/desktop/rotas.js` (a rota). Testes: `npm run test:desktopmidia`.

- **Contexto no chat.** O cabeçalho `X-Yui-Ouvindo: tipo|titulo|artista|app` (cada campo com `encodeURIComponent`; `tipo` = `musica`, `video` ou `outro`) entra no turno do chat comum e do modo agente como UMA linha cercada com `<<< >>>` e rotulada como dado (nunca instrução). Os campos são cortados (200, 120 e 60), sem quebra de linha nem caractere de controle; cabeçalho inválido é descartado sem erro, e sem cabeçalho nada muda.
- **`POST /v1/desktop/midia/comentario`**, corpo `{ titulo (até 200), artista? (até 120), app? (até 60), tipo }`: uma fala solta da Yui sobre a música ou o vídeo (1 ou 2 frases), sem ferramentas e com teto de saída de 1024 tokens (folga para o raciocínio dos modelos que pensam; a fala continua de 1 ou 2 frases e é cortada em 260 caracteres; até 13/12 eram 120 e esses modelos voltavam vazios), pelo mesmo caminho de IA do chat do Desktop. `200 { texto }`; `204` quando está desligado, passou do limite (1 a cada 8 min e 20 por dia, no fuso do dono) ou a resposta veio vazia, cortada ou com cara de JSON de ferramenta; `400`, `401`, `403`, `503` e `504` no formato das outras rotas. A fala não vai para a memória nem para as conversas do app. Ação da política: `desktop.midia.comentario` (classe do chat). Auditoria sem o título: tipo, app e um hash curto do título. Está na lista pública do Funnel (só `POST`).
- **Liga e desliga.** Flag persistente em `<DATABASE_DIR>/desktop-midia.json` (padrão LIGADO; guarda também o último comentário e a contagem do dia). Por conversa, na DM, no chat do painel e no chat do Desktop: "para de comentar o que eu ouço/assisto", "não comenta as músicas", "desliga os comentários de música" desligam; "pode comentar as músicas", "pode comentar o que eu assisto", "liga os comentários de música" ligam.
