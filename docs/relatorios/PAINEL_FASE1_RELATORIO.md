# Painel da Yui: Fase 1 (correções de consistência)

Alice, 27/11/2026. Base: produção `dc5c880`. Contrato: `docs/arquitetura/PAINEL_FASE0_MATRIZ.md` (Revisão 1, confirmada pelo Braga).

- **Estado:** feito localmente e testado; **sem commit e sem deploy**. Falta a revisão da Liz (as provas da seção 6) e o OK do Braga para publicar.
- **O que não mudou:** navegação (menus, abas e telas continuam os mesmos), permissões (nenhuma política nem rota de escrita), organização do cofre (nenhuma chave nova, nenhuma chave mudou de grupo) e o que fica gravado (os valores internos continuam os mesmos).

## 1. O que foi feito, item por item (seção 10 da matriz)

| Item | O que mudou | Onde |
|---|---|---|
| Textos que apontavam para o lugar errado | Proteções: "as chaves de IA ficam na seção IA" (antes: "em Configuração e chaves"). Integrações: diz onde cada coisa muda hoje (IA, Configuração e chaves, arquivo de configuração do servidor) em vez de "edite o arquivo .env". Skills: ligar e desligar fica em Configuração e chaves; a lista de permitidas não muda pelo painel. Projetos e decisões: o rótulo do ajuste no lugar de `(YUI_CONTINUIDADE)`. | `AdminScreen.tsx`, `AdminTransparencia.tsx`, `transparenciaLogic.ts` |
| Frase do Google no Início | A frase do resumo do dia segue o estado real do Google: ligado e conectado ("entram também a agenda e as tarefas de hoje; o e-mail não entra"), desligado, ou precisando de nova autorização. Sem resposta do servidor, não afirma nada. | `contasLogic.ts` (`fraseDoResumoDoDia`), `OverviewScreen.tsx` |
| Retenção nas Integrações (A3) | Usa o cálculo da própria memória ("permanente" ou "30 dias sem interação"). Antes saía direto da variável e diria "retenção de 0 dias" com a memória permanente. Nomes de variável (`YUI_MEMORY_ENABLED=false`, `GTA_WEEKLY_ENABLED=false`) viraram o rótulo do ajuste. | `src/core/api/integrations.js`, `src/core/api/admin.js` |
| Um "Sair" só | Saiu o "Sair" da barra lateral; fica o da aba Status, com o nome "Sair" e a frase "Encerra a sessão no servidor e apaga o acesso guardado neste aparelho". Se o servidor não confirmar o encerramento, a tela de entrada avisa que a sessão vence sozinha em até 12 horas (antes saía em silêncio). | `Shell.tsx`, `App.tsx`, `StatusScreen.tsx` |
| Dicionário único da auditoria (R9) | Um módulo só (`auditoriaLogic.ts`) com o nome em português de todo evento que o servidor grava com nome fixo. O Início e a Auditoria usam ele. Evento antigo ou desconhecido continua legível: nome do grupo pelo prefixo e, na Auditoria, o identificador técnico ao lado. Os eventos gravados não mudam. | `auditoriaLogic.ts`, `overviewLogic.ts`, `AdminScreen.tsx`, `OverviewScreen.tsx` |
| RAM e disco do Início pelo servidor (R10, A5) | O servidor manda, em `GET /v1/admin/overview` (campo `host`), a medida, os limites do alerta por DM (do cofre) e o nível de cada recurso pela mesma regra do alerta: vermelho abaixo do limite, amarelo abaixo do dobro. O app não tem mais regra de porcentagem. O disco passou a ser medido na mesma pasta que o alerta mede (a dos dados), e o relatório de saúde diário também. A regra mora num lugar só: `src/core/limitesDoComputador.js`, usada pelo alerta (`eventos.js`), pelo Início e pelo relatório. | servidor e `OverviewScreen.tsx`, `overviewLogic.ts` |
| Valores internos traduzidos (seção 8) | Os botões e o "valor atual" mostram o nome em português; o botão continua mandando o valor interno. As descrições do catálogo deixaram de citar os valores crus. O AutoMod tem o mesmo nome no padrão geral e em cada servidor. O selo do filtro de avisos também. | `valoresLogic.ts`, `AdminConfig.tsx`, `AdminScreen.tsx`, `AdminPlanos.tsx`, `src/core/painelConfig.js` |
| Nomes do glossário (só texto) | Tempo de atividade; Rádio (no lugar de Modo Rádio e Voz no Discord); RAM; Memória da Yui; Bloqueios da Yui; Ferramentas do computador; Google Gemini; Resumo do dia; Yui na live; Serviço da Yui; Servidor de arquivos; Semanal do GTA; Notícias da Rockstar; Avisos de transmissão; Filtro de avisos. | várias telas e o catálogo |
| Conferências | "Pesquisar sozinha": `servidor` = só nos servidores; `dono` = nos servidores e na DM (a matriz estava invertida e foi corrigida). A5: ver seção 4. A3: ver acima. | `docs/arquitetura/PAINEL_FASE0_MATRIZ.md` |

## 2. Rotas e componentes alterados

- **Rotas:** nenhuma rota nova e nenhuma rota de escrita mudou. Três respostas de leitura mudaram só no conteúdo:
  - `GET /v1/admin/overview`: `host` ganhou `volume` (só a raiz da unidade, ex.: "C:\", nunca o caminho) e `alerta` (limites e níveis). O disco é medido na pasta dos dados.
  - `GET /v1/admin/integrations`: textos (retenção, rótulos, nomes do glossário).
  - `GET /v1/admin/config`: rótulos e descrições de 8 ajustes (texto); valores, chaves, grupos, `confirmar` e `reinicio` iguais.
- **Servidor:** `src/core/limitesDoComputador.js` (novo), `src/cerebro/eventos.js`, `src/core/api/admin.js`, `src/core/api/integrations.js`, `src/core/healthReport.js`, `src/core/painelConfig.js`.
- **App:** `auditoriaLogic.ts` e `valoresLogic.ts` (novos); `App.tsx`, `client.ts`, `Shell.tsx`, `contasLogic.ts`, `diagnosticoLogic.ts`, `filesLogic.ts`, `funcoesLogic.ts`, `gtaLogic.ts`, `liveLogic.ts`, `overviewLogic.ts`, `planosLogic.ts`, `transparenciaLogic.ts` e as telas `AdminConfig`, `AdminGta`, `AdminGuild`, `AdminLive`, `AdminOps`, `AdminPlanos`, `AdminScreen`, `AdminTransparencia`, `FilesScreen`, `OverviewScreen`, `StatusScreen`. Painel web recompilado (`painel-web/`).
- **Testes:** `tests/painel-fase1.test.mjs` (novo, no `npm test` do app) e ajustes de texto em 6 testes do app.

## 3. Valores internos traduzidos

| Ajuste | Valor interno → na tela |
|---|---|
| Avisos na hora certa (filtro de avisos) | off → Desligado; observar → Só observar; ligar → Ligado |
| Semanal: consulta ao Reddit | browser → Pelo navegador; cookies → Com cookies; off → Não consultar |
| Ban decidido pela IA (AutoMod) | review → A IA sugere e você decide; auto → A IA bane sozinha |
| Modo do AutoMod (padrão e por servidor) | off → Desligado; trigger → Só gatilhos; mcp → Só IA; both → Gatilhos e IA |
| Pesquisar sozinha quando a pergunta pede | off → Nunca; servidor → Só nos servidores; dono → Nos servidores e na sua DM |

## 4. O que não foi corrigido nesta fase, e por quê

- **Nomes de variável de ajustes que só existem no arquivo de configuração do servidor** (não estão no cofre, então não há rótulo para mostrar): `YUI_PAINEL_CONFIG_DPAPI`, `YUI_PAINEL_CONFIG_EDIT`, `YUI_PANEL_AI_EDIT` e `YUI_PANEL_USER`. Ficaram como estão, porque o texto precisa dizer o que mudar. Dá para tirar quando a página Proteções (Fase 2) tiver "Detalhes técnicos".
- **Avisos do Google que citam `scripts/google-autorizar.mjs`:** continuam até a C3 trazer o "Conectar conta" pelo painel.
- **Nomes de páginas que as próximas fases reorganizam:** "Geral" (aba do Admin e grupo do cofre), "Status" (vira Saúde e Você na Fase 2), "Planos e avisos" (o filtro muda de página na Fase 4, A8), "Configuração e chaves" (vira Todos os ajustes na Fase 3) e "Integrações" (some na Fase 4). Renomear agora seria mexer duas vezes na mesma tela.
- **Textos do Discord** (comandos e o painel `/yui-config`): fora do escopo do painel. O painel do Discord tem os próprios nomes de opção (Desativado, Somente IA, Somente Gatilhos, Ambos), que batem em sentido com os novos.
- **A5, disco do servidor de arquivos:** a Yui agora informa a unidade medida (`volume`). Falta comparar com a unidade das pastas do BDS na produção, depois da publicação, sem abrir arquivo de configuração.
- **Sair com token fixo da API:** token fixo não tem sessão para encerrar (é configuração do servidor). O painel e o app sempre entram por sessão.
- **Celular Android de verdade:** o A51 não estava conectado ao PC; o celular foi testado pelo navegador na largura de um telefone (seção 6). O teste no aparelho fica para quando ele for conectado.

## 5. Testes

| Verificação | Resultado |
|---|---|
| App, `npm test` (inclui o novo `painel-fase1.test.mjs`, 8 testes) | **191/191** |
| App, `npx tsc --noEmit` | sem erro |
| Painel web recompilado, carimbo da fonte conferido (`painel-build.test.mjs`) | 4/4 |
| Projeto, `npm run test:ci` no padrão | **124/124** suítes |
| Projeto, `npm run test:ci` com `YUI_DB_NATIVE=*` | **124/124** suítes |
| Projeto, `npm run test:docssync` | 14/14 |
| Projeto, `npm run test:tts-ia` | 65/68. As 3 falhas **não vêm da Fase 1**: os três testes leem só `src/handlers/llmHandler.js` e `src/core/persona.js`, que esta fase não tocou. Duas conferem trechos do `llmHandler.js` que mudaram no commit 07b534f (já em produção); a terceira exige `persona.js` com fim de linha LF, e nesta cópia ele está em CRLF. Fica como pendência à parte. |
| Fim de linha dos arquivos alterados | nenhum misto |

O que o teste novo confere:
- todo evento que o servidor grava com nome fixo está no dicionário (hoje são 84);
- o Início e a Auditoria usam o mesmo dicionário;
- cada opção do cofre tem nome em português, e a descrição não cita mais o valor cru;
- o botão continua mandando o valor interno;
- um "Sair" só;
- a frase do Google segue os três estados;
- a retenção sai do cálculo da memória;
- o Início não tem regra de porcentagem;
- o alerta e o Início usam a mesma regra.

Os testes do servidor (`readHostStats`) conferem:
- a pasta medida;
- a unidade;
- os limites;
- os níveis;
- o limite 0, que desliga.

## 6. Provas para a Liz

Capturas em `logs/painel-fase1/` (fora do Git), tiradas numa Yui de teste local (IA simulada, banco temporário, painel simulado):

| Prova pedida | Onde |
|---|---|
| Início antes e depois | `antes/01-inicio-pc.jpg`, `depois/01-inicio-pc.jpg` |
| Auditoria e atividade recente com os mesmos nomes | `antes/03-auditoria-nomes-crus.jpg` ("Memory admin list", "Auth login ok") e `depois/03-auditoria-mesmos-nomes.jpg` ("Pessoas com memória consultadas", "Login no painel", iguais ao Início) |
| O único "Sair" | `antes/02-status-dois-sair.jpg` (barra lateral e Status), `depois/02-status-um-sair.jpg` e `depois/09-celular-status-sair.jpg` |
| O "Sair" encerra no servidor | Teste no navegador: o mesmo token respondia `GET /v1/me` 200 antes e passou a 401 depois de "Sair"; o acesso guardado no aparelho foi apagado e a tela de entrada voltou. |
| RAM e disco com os valores do servidor | `depois/01-inicio-pc.jpg`: o disco passou a ser o da pasta dos dados (C:), o mesmo que o alerta mede; antes o Início media a pasta de trabalho (D:). |
| Limites diferentes, o alerta acompanha | `depois/06-inicio-limites-diferentes.jpg`: com 200 GB e 3000 MB nos limites, o servidor devolveu disco "crítico" e RAM "atenção", e o Início ficou vermelho e amarelo com o aviso "abaixo do limite (o mesmo do alerta por DM)". |
| Textos corrigidos | `antes/04-integracoes-env.jpg` e `depois/05-integracoes.jpg` ("edite o arquivo .env" saiu; retenção pelo cálculo da memória); a frase do Google em `depois/01-inicio-pc.jpg`; Skills e Proteções na seção 1. |
| Valores internos traduzidos | `depois/04-ajustes-valores-traduzidos.jpg` (Moderação) e a tabela da seção 3. |
| Dono e membro | Membro numa Yui de teste: `GET /v1/me` 200 com papel MEMBER; `GET /v1/admin/overview`, `/audit`, `/config` e `/integrations` devolveram 403. Dono: todas as capturas. As suítes de permissão da CI passaram. |
| PC e celular | PC: as capturas. Celular pelo navegador na largura de um telefone: `depois/07-celular-inicio.jpg`, `08-celular-ram-disco.jpg`, `09-celular-status-sair.jpg`. Android de verdade: pendente (o A51 não estava conectado). |
| Suítes de regressão | Seção 5. |
| Rotas e componentes alterados | Seção 2. |
| Navegação, permissões e armazenamento sem mudança | Seção 2: nenhuma rota nova, nenhuma rota de escrita mudou, nenhuma política mudou, nenhuma chave do cofre foi criada ou mudou de grupo, e os valores gravados são os mesmos. |

## 7. Parecer da Liz (27/11, noite)

Aprovação técnica da Fase 1 para publicação, **condicionada ao OK explícito do Braga** (o parecer não autoriza publicar em nome dele).

- **Amarelo em duas vezes o limite:** aprovado, com a condição de a tela deixar claro que amarelo é atenção preventiva, não alerta disparado. Feito depois do parecer: o texto do cartão diz "Amarelo é só atenção preventiva: até o dobro desses limites, sem alerta por DM" (e, na RAM, que o alerta sai depois de N minutos seguidos), e o aviso do Início diz "Atenção preventiva: ... (o alerta por DM ainda não saiu)". Testes do app de novo: 191/191; painel recompilado.
- **Nomes das fases 2 a 4:** manter os atuais até a fase de cada reorganização.
- **Pendências que continuam registradas:** teste no A51 antes de dar a validação no celular por concluída; conferir na produção a unidade do BDS (não presumir que é a mesma dos dados da Yui); Google com os avisos atuais até a C3; as 3 falhas da `test:tts-ia` como pendência independente.
- **Depois da publicação:** registrar o commit, verificar os indicadores na produção e fazer o teste no A51 quando der. Não ampliar o escopo da Fase 1.

## 8. Publicação (27/11, noite)

- **Commits:** `f0824c6` (Fase 1) e `1a73c10` (a `test:tts-ia` de volta a 68/68, só no teste), enviados ao main com o OK do Braga.
- **Deploy no notebook:** o atualizador instalou a `1a73c10`. O teste de subida passou, a Yui voltou nos dois processos (cérebro e bot) e o painel foi atualizado. A saúde respondeu `ok` com o bot conectado.
- **A5 resolvido:** o notebook só tem o disco C: (o F: aparece com 0 GB, sem mídia). Os dados da Yui e as pastas do servidor de arquivos estão no mesmo disco. Pela matriz, a casa do indicador é a Saúde, e Arquivos mostra só um resumo (Fase 2).
- **Falta:**
  - olhar o Início na produção, o que precisa do login do Braga, porque o reinício apagou as sessões;
  - o teste no A51.
