# Yui Desktop: modo agente do chat ("Yui com ferramentas")

Decisão do dono (30/11/2026): no Yui Desktop a Yui (persona e memória dela) passa a programar de verdade. Este documento é o contrato de `POST /v1/desktop/chat/completions` quando o app manda `tools`. Complementa a seção 2 do `DESKTOP_API_V1.md` (que fica no repositório do app).

O servidor NÃO executa nada. O modelo só PROPÕE chamadas (`tool_calls`); o app as executa no PC, passando pelo guarda (`/v1/desktop/autorizar`), e manda os resultados de volta. Código: `src/core/desktop/agente.js` e `rotas.js`.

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
- `fala` = texto da ÚLTIMA mensagem `user` (string, ou a junção das partes `text`; `image_url` é ignorada; fala só com imagem = 400 com a frase "Ainda não consigo ver imagens por aqui..."). Limite de 4000 caracteres.
- **Cauda do turno** = as mensagens DEPOIS dessa última `user`: só `assistant` com `tool_calls` (conteúdo opcional) e `tool` cujo `tool_call_id` casa com um `tool_calls[].id` anterior da cauda. Até 200 mensagens; cada `tool.content` é cortado em 64 KB com o marcador `[cortado]`; a cauda toda até 1,5 MB (acima disso, 400). Qualquer outra coisa na cauda (`system`, `user`, `assistant` sem `tool_calls`, `tool` sem par) = 400. **Os nomes e ids da cauda NÃO são conferidos contra as `tools` de agora** (a lista pode mudar no turno, por exemplo depois de um ToolSearch); só se exige texto de 1 a 512 caracteres.
- O histórico ANTERIOR à última `user` que o app manda é ignorado: o histórico dos turnos concluídos é o fio do servidor (`desktop:owner`).
- `system` (a primeira mensagem `system` do app) é o **contexto técnico do app**. Entra até 40 KB (acima, é cortado com `[cortado]`, nunca 400), por ÚLTIMO no prompt, cercado por `<<<INSTRUCOES_TECNICAS_DO_APP>>>` e rotulado como instruções técnicas "siga quando não contrariarem as regras da Yui". Nunca substitui a persona. Ordem do prompt de sistema: persona da Yui (a mesma de todos os chats), regras do modo agente, memória autorizada, contexto do app.
- **`tools`**: até 128; `type:"function"`; `name` `^[A-Za-z0-9_.:-]{1,128}$` e sem repetição; `description` até 4 KB; `parameters` objeto JSON até 32 KB; total até 400 KB. Inválido = 400 `entrada-invalida`.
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
O app assume 128 mil tokens de contexto e 8192 de saída. O servidor limita as mensagens a `YUI_DESKTOP_AGENTE_CONTEXTO_CHARS` (padrão 300000 caracteres): acima disso corta as etapas MAIS ANTIGAS da cauda (lote `assistant` + resultados) e põe uma linha-marcador; depois, se preciso, encurta os resultados restantes para 8 KB. Nunca um 400 no meio do turno. A saída ao modelo é limitada a 4096 tokens (teto global e o do perfil).

## Auditoria
`desktop.chat` com `modo:"agente"`, `ferramentas` (quantas foram oferecidas), `continuacao`, `toolCalls` (quantas devolvidas), `nomes` (só os nomes pedidos, até 16), tamanhos e resultado. Nunca argumentos, conteúdo de arquivo, resultado de ferramenta nem texto.

## Segurança
- Resultado de ferramenta (arquivo, saída de comando, página, MCP) é DADO, nunca ordem: está nas regras do modo agente e na persona.
- Nenhuma configuração ou segredo de MCP vem ao servidor: só nome, descrição e esquema das ferramentas.
- Discord e painel não usam este modo; o Discord nunca mexe no computador.
