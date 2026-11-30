# Yui na live de amigos: etapa 3 (passos E3.0 a E3.2), relatório

Alice, 29/11/2026. Implementação dos três primeiros passos da seção 10 do plano `docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA3.md`, **um commit por passo**. Nenhum deles muda o comportamento de hoje: a live do dono continua igual, o avisador continua avisando igual e **nenhum amigo entra em live** (isso é E3.4/E3.5, fora deste trabalho). Tudo continua atrás de `YUI_LIVE_AMIGOS=false`.

As respostas do Braga às perguntas da seção 11.2 do plano (29/11) estão registradas lá. As que mexem neste trabalho: latência de até 5 min está bom, com a conferência na hora (D7); o avisador fica a cada 5 min também para os amigos (sem a alavanca de 10 min); pode medir o N de canais (só leitura); o painel do Google já foi feito (o roteiro de comparação é opcional); Groq com a `GROQ_API_KEY` que já existe; sem janela de horário; limite de 4 h por live de amigo; título da live pode ir à IA como dado; teste real com um amigo de confiança; os termos sugerem pôr a Yui como moderadora.

Novo interruptor **`YUI_LIVE_AMIGOS_LIVE`** (`off` padrão, `observar`, `ligado`): só declarado e validado (`src/core/liveAmigos/modo.js`), sem efeito. Qualquer valor desconhecido vale `off`; sem `YUI_LIVE_AMIGOS=true` o modo que vale é sempre `off`. Está no painel (grupo Conversa), e ligar pede a chave da DM.

## E3.0 Medição

**Só números, em memória. Nenhum texto de chat em métricas, logs ou resumo.**

- `src/core/live/metricas.js` (novo): para cada conexão do fluxo, duração, código de fim (`OK`, nome do status gRPC, ou `FECHADO` quando quem fechou foi a Yui; qualquer outra coisa vira `OUTRO`), respostas com dados e mensagens; para cada mensagem nova, o atraso entre `snippet.publishedAt` e o recebimento. Resumo com mínimo, mediana, p95 e máximo da duração, falhas por código, reconexões e atraso mediano e p95. Até 2.000 amostras (as mais novas). O histórico entregue na abertura de uma conexão sem token **não** entra na conta de mensagens nem de atraso.
- `src/core/live/fluxo.js`: parâmetro opcional `metricas` (sem ele o leitor funciona igual); `modo()` ganha o campo `metricas`. Uma métrica que lança nunca derruba a leitura.
- `src/core/live/servico.js` (live do dono): uma medição por live, com a memória (RSS) e as unidades da cota de antes. O **"como está a live"** ganha uma linha "Medição (só números)". Ao fim da live (sair, fim do tempo, live acabou, erro, desligamento), o resumo vai para o **log** (`[Live] resumo: ...`) e para `servico.medicao()` (`atual` e `ultima`). A DM com o resumo é **opcional** (`YUI_LIVE_RESUMO_DM=true`, padrão `false`): ligada por padrão ela mudaria a contagem de avisos que os testes e o dono conhecem. As respostas de "sai da live" e os avisos de hoje não mudam.
- Motor do avisador (`src/engines/youtube/index.js`): `medicao()` com o **N** de canais checados e as **unidades** do último ciclo (1 por `playlistItems`, 1 por `channels.list` quando precisa resolver, 1 por lote de até 50 vídeos) e o acumulado do dia; uma linha de log só com números por ciclo. Os eventos não mudam.
- Teste: `npm run test:livemedicao` (11 verificações).

### Roteiro (opcional) de comparação com o painel do Google
1. Antes de uma live de teste de 30 a 60 min do dono, anotar no painel do projeto (APIs e serviços, YouTube Data API v3, Cotas e Métricas) o consumo **por método**: `liveChatMessages.streamList`, `liveChatMessages.insert`, `videos.list`, `playlistItems.list`.
2. Rodar a live. Ao sair, ler a linha "Medição" do "como está a live" e o `[Live] resumo:` do log (unidades por hora contadas pela Yui, duração mediana e p95 da conexão).
3. Depois da live, ler de novo o painel. A diferença entre a contagem da Yui e a do Google deve ficar abaixo de 5%. O avisador também gasta no mesmo projeto: subtrair o gasto dele (linha `[YoutubeEngine] Medição` do log) ou comparar só `streamList` e `insert`.
4. Se passar de 5%, corrigir os custos de `src/adaptadores/youtube/cota.js` antes de qualquer amigo. Duração mediana da conexão: menor que 15 s, valem as tabelas do plano; entre 15 e 60 s, a marcha lenta pode usar pausa 0; maior que 60 s, o fluxo vira a marcha única (plano 4.6).
