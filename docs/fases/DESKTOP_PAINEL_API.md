# Yui Desktop: a porta do app para o painel (`/v1/desktop/painel/*`) — fase D0

Decisão do Braga (30/11/2026): tudo o que o painel web faz passa a ser feito pelo app Yui Desktop (o painel será desligado depois; plano em `docs/fases/PLANO_APP_UNICO_2026-11-30.md`). Esta é a **porta do app**: o mesmo conjunto de rotas do painel, alcançável só com o token de aparelho.

## Como funciona

- **Pedido:** `<método> /v1/desktop/painel/<resto>`. O servidor confere o token de ACESSO do aparelho (`ydk_a_...`, o mesmo das outras `/v1/desktop/*`), monta o contexto do **dono** (plataforma `desktop`, canal `desktop:owner`) e REENTRA no despacho principal (`atender`, em `src/core/api/server.js`) com a URL reescrita para `/v1/<resto>`. Quem responde é o **mesmo handler da rota original**: mesmo guarda de rotas e `policyEngine` (`guardRoute`), mesmas confirmações pela DM, mesmos limites de corpo, mesma auditoria da ação. Nada foi duplicado.
- **Só o token de acesso do aparelho vale.** Sem token: `401 aparelho-nao-autorizado`. Token inválido ou revogado: 401. Token do painel (sessão, token estático) ou token de renovação (`ydk_r_`): `403 escopo-negado` (igual a toda `/v1/desktop/*`). O contrário também vale: o token de aparelho não abre `/v1/admin/*` direto (403).
- **Lista FECHADA** (abaixo). Qualquer outra coisa: `404 rota-nao-encontrada`, no formato de erro do Desktop `{ "error": { "code", "message" } }`. Ficam FORA: `/v1/auth/*` (login e sessão do painel), `/v1/agent*` (o chat do app tem rota própria), `/v1/chat`, `/v1/sync/*`, `/v1/desktop/*` (sem recursão, inclusive `desktop/painel`) e as rotas do admin que o painel não chama (`/admin/memoria-v2*`, `/admin/ia/rota-privada/verificar`).
- **Caminho estrito:** `..`, `.`, `%` (qualquer codificação), `//`, barra invertida e caractere de controle no caminho = `400 entrada-invalida`. A query (`?caminho=`, `?limit=`...) segue intacta para a rota original.
- **Respostas:** as da rota original, sem tradução (sucesso e erro no formato do painel: `{ "error": "texto" }`, com os mesmos códigos: 428 pede a chave da DM, 422 chave errada, 403 política, 409 versão do cofre, 413 corpo grande...). Só os erros da PORTA (sem token, fora da lista, caminho inválido, limite) usam o formato do Desktop.
- **Binários:** `PUT /admin/bds/upload` entrega o corpo em fluxo ao BDS (sem o teto de 64 KB do JSON); `GET /bds/get/<codigo>` e `GET /imagem/<codigo>` devolvem os bytes com os cabeçalhos da rota original (`Content-Type`, `Content-Length`, `Content-Range`, `Accept-Ranges`, `Content-Disposition`...; `Range` vale, 206/416 como na original). O `codigo` vem de `POST /admin/bds/link` (campo `url: "/v1/bds/get/<codigo>"`) ou do `imagem.url` do chat: o app troca o prefixo `/v1/` por `/v1/desktop/painel/`. Pela porta o token continua exigido.
- **Confirmação pela DM:** a chave pedida (`POST /admin/confirmacao/pedir`) fica presa ao **aparelho** (não ao token de acesso, que gira a cada 15 min). Uma chave pedida pelo painel web não vale na porta e vice-versa.
- **Limite de taxa próprio:** 240 pedidos por minuto POR APARELHO na porta (balde separado do chat/telas, que seguem com o deles). Passou: `429 muitas-requisicoes`. Pedidos fora da lista e de caminho inválido também contam.
- **Auditoria `desktop.painel`:** uma linha por pedido que entrou na lista, ao terminar a resposta, com `metodo`, `rota` (o PADRÃO da tabela, ex.: `/admin/guilds/:guildId/mcp-tools`) e `status`, mais o contexto do dono (`platform: desktop`). Nunca o caminho cru com ids, a query nem o corpo. As ações continuam auditadas pela rota original (com `platform: desktop`).
- **Liga e desliga:** vale `YUI_DESKTOP=ativo` (desligado, `404 desktop-desligado`).

## A lista (110 rotas: 48 de leitura e 62 de escrita)

`<resto>` abaixo é o padrão do caminho depois de `/v1/desktop/painel`; `:guildId`, `:id` etc. são numéricos (ids do Discord) ou do formato que a rota original exige.

| Método | Padrão (`<resto>`) | Rota original | Observação |
|---|---|---|---|
| GET | `/health` | `GET /v1/health` |  |
| GET | `/me` | `GET /v1/me` |  |
| GET | `/painel/resumo` | `GET /v1/painel/resumo` |  |
| GET | `/memory` | `GET /v1/memory` |  |
| POST | `/memory` | `POST /v1/memory` |  |
| DELETE | `/memory` | `DELETE /v1/memory` |  |
| DELETE | `/memory/:id` | `DELETE /v1/memory/:id` |  |
| GET | `/admin/overview` | `GET /v1/admin/overview` |  |
| GET | `/admin/limites` | `GET /v1/admin/limites` | Leve: só `{ limits: { dmMax, dmWindowMinutes, fileLinkMinutes } }`. O app lê daqui; se vier 404 (servidor antigo), cai no `limits` do overview. |
| GET | `/admin/guilds` | `GET /v1/admin/guilds` |  |
| GET | `/admin/bans` | `GET /v1/admin/bans` |  |
| GET | `/admin/memory/users` | `GET /v1/admin/memory/users` |  |
| GET | `/admin/audit` | `GET /v1/admin/audit` |  |
| GET | `/admin/tools` | `GET /v1/admin/tools` |  |
| GET | `/admin/gateway` | `GET /v1/admin/gateway` |  |
| GET | `/admin/diagnostico` | `GET /v1/admin/diagnostico` |  |
| GET | `/admin/integrations` | `GET /v1/admin/integrations` |  |
| GET | `/admin/tos` | `GET /v1/admin/tos` |  |
| GET | `/admin/radio` | `GET /v1/admin/radio` |  |
| GET | `/admin/logs` | `GET /v1/admin/logs` |  |
| GET | `/admin/live` | `GET /v1/admin/live` |  |
| GET | `/admin/google` | `GET /v1/admin/google` |  |
| GET | `/admin/canal` | `GET /v1/admin/canal` | o canal do YouTube do dono, só leitura (`YUI_CANAL_YOUTUBE=ativo`) |
| GET | `/admin/planos` | `GET /v1/admin/planos` |  |
| GET | `/admin/tarefas` | `GET /v1/admin/tarefas` |  |
| GET | `/admin/avisos` | `GET /v1/admin/avisos` |  |
| GET | `/admin/gta` | `GET /v1/admin/gta` |  |
| GET | `/admin/listas` | `GET /v1/admin/listas` |  |
| GET | `/admin/skills` | `GET /v1/admin/skills` |  |
| GET | `/admin/continuidade` | `GET /v1/admin/continuidade` |  |
| GET | `/admin/morning` | `GET /v1/admin/morning` |  |
| GET | `/admin/config` | `GET /v1/admin/config` |  |
| GET | `/admin/desktop/areas-livres` | `GET /v1/admin/desktop/areas-livres` | pasta segura do app: `{ areas, inexistentes, recusadas, padrao, origem, versao, edicaoLigada }`; gravar e voltar ao padrão pelo `PUT`/`DELETE /admin/config/YUI_DESKTOP_AREAS_LIVRES` |
| GET | `/admin/ai` | `GET /v1/admin/ai` |  |
| GET | `/admin/monitores` | `GET /v1/admin/monitores` |  |
| GET | `/admin/reminders` | `GET /v1/admin/reminders` |  |
| GET | `/admin/live/canais` | `GET /v1/admin/live/canais` |  |
| GET | `/admin/guilds/:guildId` | `GET /v1/admin/guilds/:guildId` |  |
| GET | `/admin/guilds/:guildId/mcp-tools` | `GET /v1/admin/guilds/:guildId/mcp-tools` |  |
| GET | `/admin/guilds/:guildId/tos` | `GET /v1/admin/guilds/:guildId/tos` |  |
| GET | `/admin/guilds/:guildId/channels/:channelId` | `GET /v1/admin/guilds/:guildId/channels/:channelId` |  |
| GET | `/admin/radio/:guildId/canais` | `GET /v1/admin/radio/:guildId/canais` |  |
| GET | `/admin/memory/users/:userId` | `GET /v1/admin/memory/users/:userId` |  |
| GET | `/admin/live/canais/:id` | `GET /v1/admin/live/canais/:id` |  |
| POST | `/admin/guilds/:guildId/automod` | `POST /v1/admin/guilds/:guildId/automod` |  |
| PUT | `/admin/guilds/:guildId/channels` | `PUT /v1/admin/guilds/:guildId/channels` |  |
| PUT | `/admin/guilds/:guildId/mentions` | `PUT /v1/admin/guilds/:guildId/mentions` |  |
| POST | `/admin/guilds/:guildId/mcp-tools/reset` | `POST /v1/admin/guilds/:guildId/mcp-tools/reset` |  |
| PUT | `/admin/guilds/:guildId/mcp-tools/:nome` | `PUT /v1/admin/guilds/:guildId/mcp-tools/:nome` |  |
| POST | `/admin/guilds/:guildId/tos` | `POST /v1/admin/guilds/:guildId/tos` |  |
| DELETE | `/admin/guilds/:guildId/tos` | `DELETE /v1/admin/guilds/:guildId/tos` |  |
| PUT | `/admin/guilds/:guildId/channels/:channelId/persona` | `PUT /v1/admin/guilds/:guildId/channels/:channelId/persona` |  |
| DELETE | `/admin/guilds/:guildId/channels/:channelId/persona` | `DELETE /v1/admin/guilds/:guildId/channels/:channelId/persona` |  |
| PUT | `/admin/guilds/:guildId/channels/:channelId/espontaneo` | `PUT /v1/admin/guilds/:guildId/channels/:channelId/espontaneo` |  |
| POST | `/admin/guilds/:guildId/youtube` | `POST /v1/admin/guilds/:guildId/youtube` |  |
| PUT | `/admin/guilds/:guildId/youtube/:youtubeId/:channelId` | `PUT /v1/admin/guilds/:guildId/youtube/:youtubeId/:channelId` |  |
| DELETE | `/admin/guilds/:guildId/youtube/:youtubeId/:channelId` | `DELETE /v1/admin/guilds/:guildId/youtube/:youtubeId/:channelId` |  |
| POST | `/admin/guilds/:guildId/twitch` | `POST /v1/admin/guilds/:guildId/twitch` |  |
| DELETE | `/admin/guilds/:guildId/twitch/:login/:channelId` | `DELETE /v1/admin/guilds/:guildId/twitch/:login/:channelId` |  |
| POST | `/admin/bans` | `POST /v1/admin/bans` |  |
| DELETE | `/admin/bans/:tipo/:id` | `DELETE /v1/admin/bans/:tipo/:id` |  |
| DELETE | `/admin/memory/users/:userId` | `DELETE /v1/admin/memory/users/:userId` |  |
| DELETE | `/admin/memory/users/:userId/:memoryId` | `DELETE /v1/admin/memory/users/:userId/:memoryId` |  |
| POST | `/admin/reminders` | `POST /v1/admin/reminders` |  |
| DELETE | `/admin/reminders/:id` | `DELETE /v1/admin/reminders/:id` |  |
| POST | `/admin/reminders/:id/snooze` | `POST /v1/admin/reminders/:id/snooze` |  |
| POST | `/admin/morning/send` | `POST /v1/admin/morning/send` |  |
| DELETE | `/admin/monitores/:id` | `DELETE /v1/admin/monitores/:id` |  |
| POST | `/admin/tarefas/:alvo/:id/:acao` | `POST /v1/admin/tarefas/:alvo/:id/:acao` |  |
| POST | `/admin/planos/:id/decisao` | `POST /v1/admin/planos/:id/decisao` | aprovar pede a chave da DM (428 sem ela) |
| DELETE | `/admin/continuidade/:id` | `DELETE /v1/admin/continuidade/:id` |  |
| POST | `/admin/radio/:guildId` | `POST /v1/admin/radio/:guildId` |  |
| POST | `/admin/gta/republicar` | `POST /v1/admin/gta/republicar` |  |
| POST | `/admin/live/entrar` | `POST /v1/admin/live/entrar` |  |
| POST | `/admin/live/sair` | `POST /v1/admin/live/sair` |  |
| POST | `/admin/live/canais` | `POST /v1/admin/live/canais` |  |
| POST | `/admin/live/canais/:id/revogar` | `POST /v1/admin/live/canais/:id/revogar` |  |
| POST | `/admin/live/canais/:id/perfil` | `POST /v1/admin/live/canais/:id/perfil` |  |
| DELETE | `/admin/live/canais/:id` | `DELETE /v1/admin/live/canais/:id` |  |
| POST | `/admin/confirmacao/pedir` | `POST /v1/admin/confirmacao/pedir` | a chave chega só pela DM; vale presa ao APARELHO |
| POST | `/admin/google/autorizar/inicio` | `POST /v1/admin/google/autorizar/inicio` | pede a chave da DM |
| POST | `/admin/google/autorizar/retorno` | `POST /v1/admin/google/autorizar/retorno` |  |
| POST | `/admin/ai/keys` | `POST /v1/admin/ai/keys` |  |
| DELETE | `/admin/ai/keys/:provedor/:indice` | `DELETE /v1/admin/ai/keys/:provedor/:indice` |  |
| PUT | `/admin/ai/cloudflare` | `PUT /v1/admin/ai/cloudflare` |  |
| PUT | `/admin/ai/ordem` | `PUT /v1/admin/ai/ordem` | a ordem das IAs, por fila |
| POST | `/admin/ai/providers/:provedor` | `POST /v1/admin/ai/providers/:provedor` |  |
| POST | `/admin/ai/custom` | `POST /v1/admin/ai/custom` |  |
| POST | `/admin/ai/custom/:id/keys` | `POST /v1/admin/ai/custom/:id/keys` |  |
| POST | `/admin/ai/custom/:id/options` | `POST /v1/admin/ai/custom/:id/options` |  |
| DELETE | `/admin/ai/custom/:id` | `DELETE /v1/admin/ai/custom/:id` |  |
| POST | `/admin/ai/test/:provedor` | `POST /v1/admin/ai/test/:provedor` |  |
| POST | `/admin/gateway/reset` | `POST /v1/admin/gateway/reset` |  |
| PUT | `/admin/config/:chave` | `PUT /v1/admin/config/:chave` | versão e confirmações do cofre como no painel |
| DELETE | `/admin/config/:chave` | `DELETE /v1/admin/config/:chave` | versão e confirmações do cofre como no painel |
| POST | `/admin/restart` | `POST /v1/admin/restart` | confirm: true; política (crítico pelo app pede o computador em enforce) |
| POST | `/admin/discord/dm` | `POST /v1/admin/discord/dm` | limite de 5 por 10 min da rota original |
| GET | `/admin/bds/status` | `GET /v1/admin/bds/status` |  |
| GET | `/admin/bds/audit` | `GET /v1/admin/bds/audit` |  |
| GET | `/admin/bds/roots` | `GET /v1/admin/bds/roots` |  |
| GET | `/admin/bds/list` | `GET /v1/admin/bds/list` |  |
| GET | `/admin/bds/search` | `GET /v1/admin/bds/search` |  |
| GET | `/admin/bds/recent` | `GET /v1/admin/bds/recent` |  |
| GET | `/admin/bds/usage` | `GET /v1/admin/bds/usage` |  |
| GET | `/admin/bds/trash` | `GET /v1/admin/bds/trash` |  |
| POST | `/admin/bds/mkdir` | `POST /v1/admin/bds/mkdir` |  |
| POST | `/admin/bds/rename` | `POST /v1/admin/bds/rename` |  |
| POST | `/admin/bds/delete` | `POST /v1/admin/bds/delete` |  |
| POST | `/admin/bds/restore` | `POST /v1/admin/bds/restore` |  |
| POST | `/admin/bds/purge` | `POST /v1/admin/bds/purge` |  |
| POST | `/admin/bds/link` | `POST /v1/admin/bds/link` | devolve `url: /v1/bds/get/<codigo>`: o app troca `/v1/` por `/v1/desktop/painel/` para baixar |
| PUT | `/admin/bds/upload` | `PUT /v1/admin/bds/upload` | corpo binário em fluxo (sem o limite de 64 KB do JSON); `?caminho=` |
| GET | `/bds/get/:codigo` | `GET /v1/bds/get/:codigo` | download binário (Range e cabeçalhos da original); o código vem de `POST /admin/bds/link` |
| GET | `/imagem/:codigo` | `GET /v1/imagem/:codigo` | imagem do chat (binária) |

## Testes

`npm run test:desktoppainel` (`tests/test-desktop-painel.js`): servidor de verdade em porta efêmera, aparelho pareado de verdade, BDS de mentira. Cobre a lista (e confere que TODA chamada do `apps/yui-app/src/api/client.ts` está nela, com o método certo, e que `/auth`, `/agent` e `/sync` não estão), os 401/403/404/400, a confirmação pela DM, a política (somente leitura e crítico remoto), upload e download do BDS, o limite de taxa e a auditoria sem ids, corpo nem query.

## Para o app (yui-api)

O cliente do painel (`apps/yui-app/src/api/client.ts`) pode ser reaproveitado trocando só o prefixo base: `baseUrl + "/v1"` vira `baseUrl + "/v1/desktop/painel"`, e o token vira o `ydk_a_` do aparelho (renovado pelo `POST /v1/desktop/token` como nas outras telas). O caminho `/v1/admin/...` do cliente vira `/v1/desktop/painel/admin/...`.
