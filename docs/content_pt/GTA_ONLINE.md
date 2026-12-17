# 🎮 GTA Online: notícias, resets e evento semanal

Como a Yui coleta, traduz e publica as informações do GTA Online. O código vive em `src/engines/` (coleta), `src/discord/embeds/` (aparência) e `src/scheduler/` (horários).

---

## 📂 Sumário

1. [Visão geral](#-1-visão-geral)
2. [Reset diário](#-2-reset-diário)
3. [Evento semanal (Reddit)](#-3-evento-semanal-reddit)
4. [O embed semanal](#-4-o-embed-semanal)
5. [Notícias (Rockstar Newswire)](#-5-notícias-rockstar-newswire)
6. [Dados de veículos e armas](#-6-dados-de-veículos-e-armas)
7. [Comandos e agendamento](#-7-comandos-e-agendamento)
8. [Testes](#-8-testes)

---

## 🧭 1. Visão geral

| Motor | O que entrega | Fonte | Quando |
|-------|---------------|-------|--------|
| **GTAO Engine (diário)** | Van de Armas, Traficantes, Colecionáveis, Desafios Contra o Relógio | Cálculo determinístico a partir das *seeds* do jogo | Todo dia, **06:00 UTC** |
| **GTAO Engine (semanal)** | Bônus, descontos, pódio, carro premiado, Van de Armas, GTA+, desafio | Post semanal do **r/gtaonline**; reservas: página do **GTABase** e artigo semanal do **Rockstar Newswire** | Verificação periódica |
| **Newswire Engine** | Notícias da Rockstar | Página Newswire (Puppeteer) | **Desligado** por padrão |

Cada servidor escolhe os canais de destino com `/yui-configurar` (`noticias`, `diario`, `semanal`).

---

## 🌅 2. Reset diário

O reset do GTA Online acontece às **06:00 UTC**. A Yui calcula os sistemas do dia com as mesmas regras do jogo e publica um embed no canal `diario`:

- **Van de Armas** (Gun Van), incluindo as armas com desconto.
- **Traficantes** (Street Dealers; no embed aparecem como "Comerciantes", com o produto em destaque de cada um).
- **Colecionáveis** do dia (Naufrágio Diário e Baús do Tesouro).
- **Desafios Contra o Relógio** (RC Bandito e Junk Energy Bike).

O resultado fica em `database/gta-diario.db` e pode ser consultado a qualquer hora com `/gta-diario` (se o dia ainda não está no banco, a Yui calcula na hora).

---

## 📅 3. Evento semanal (Reddit)

A fonte principal é o post **"Weekly Bonuses and Discounts"** do r/gtaonline. O fluxo é:

```
Reddit (feed RSS via Chrome) → conversão para markdown → parser → validação
        → tradução PT-BR (IA + glossário) → embed paginado → publicação
```

### Por que o Chrome?

O Reddit **bloqueia** requisições comuns (`curl`, `fetch`) e o endpoint `.json` com `403 "blocked by network security"`, mesmo com cookies. O **feed RSS da busca**, porém, é entregue normalmente a um navegador real. Por isso a Yui:

1. abre o **Chrome (ou Edge) instalado no sistema**, sem baixar nada, **só durante a consulta**, e o fecha em seguida;
2. carrega o feed Atom de busca do r/gtaonline;
3. converte o HTML de cada post de volta para o markdown que o parser entende (`# Título`, `* [Chave](url): Valor`, `**negrito**`);
4. entrega objetos no mesmo formato do `.json` do Reddit, de modo que o restante do sistema não muda.

Se o navegador falhar, a Yui cai no método antigo (cookies via Puppeteer + `fetch`). Variáveis:

| Variável | Função |
|----------|--------|
| `GTA_WEEKLY_ENABLED` | Liga/desliga a verificação semanal (padrão: ligada) |
| `GTA_WEEKLY_INTERVAL_MINUTES` | Intervalo entre verificações (padrão 30; o `.env` atual usa 120) |
| `REDDIT_FETCH_MODE` | `browser` (padrão), `cookies` (só o método antigo) ou `off` (não consulta o Reddit nem abre o Chrome) |
| `REDDIT_BROWSER_PATH` | Caminho do Chrome/Edge (se não achar sozinho; também vale `PUPPETEER_EXECUTABLE_PATH`) |
| `REDDIT_USER_AGENT` | Identificação usada no método de cookies |

> O Reddit limita o número de consultas (`429`). Evite rodar testes ao vivo em sequência.

### Parser e validação

O parser (`weekly/parser.js`) extrai período, bônus (2x/3x...), veículos (pódio e carro premiado), descontos, Van de Armas, GTA+ e desafios. O validador descarta posts incompletos, e o último post processado fica em cache para não repetir a publicação.

### Ordem das fontes do semanal

Quando alguém pede o semanal (por `/gta-semanal` ou pela conversa), a Yui tenta nesta ordem:

1. **Reddit** (post estruturado, pelo Chrome).
2. **GTABase** (`src/engines/gtao/systems/weekly/gtabase.js`): página "GTA Online Weekly Update" do gtabase.com. É um site de **terceiros, não oficial**, mas o HTML já vem pronto do servidor (sem Chrome) e traz os mesmos dados estruturados do Reddit: bônus por multiplicador, descontos com percentual, pódio, carro premiado, presentes, desafios e Van de Armas. Em evento de várias semanas (Natal, por exemplo) ela lê as datas de cada item, tira o que já passou e mostra até quando vai o evento inteiro. Só a parte do evento é lida (os comentários dos leitores ficam de fora) e a página só vale se o período dela cobre hoje (com 1 dia de folga); página ainda da semana passada, layout que mudou ou erro de rede viram "sem dado" e a Yui segue para a próxima fonte. O rodapé cita a fonte. Resultado em cache por **6 horas**, como o do Newswire (a cópia feita por uma versão mais velha da leitura é refeita na hora). Também dá para pedir direto com `/gta-semanal fonte:GTABase`.
3. **Rockstar Newswire**: o artigo semanal oficial, escolhido por pontuação (veja a [seção 5](#-5-notícias-rockstar-newswire)).
4. **Cópia guardada da mesma semana**, se nenhuma fonte responder agora.
5. **Último semanal válido de outra semana**, sempre **com aviso** de que são dados da semana anterior e podem estar desatualizados.

Registros que não são de fato um semanal (por exemplo, um artigo de notícia gravado por engano) são removidos do banco (`purgeInvalidWeekly`; a regra de validade é `isValidWeekly`, em `src/database/repositories/weeklyRepo.js`).

O `/yui` e o `+yui perguntar` só usam um semanal **válido** e avisam a IA (e, por ela, o usuário) quando o dado é de outra semana.

**Publicação automática (agendador).** O ciclo agendado consulta o Reddit e, se ele não responde (403 ou cooldown) ou não tem post, tenta o GTABase como reserva: no máximo **uma vez por hora** e só se aquele período ainda não saiu. O estado (`cache.json`) guarda o id, a semana e o início do período, então nenhuma fonte republica um período já publicado: o GTABase não repete o que o Reddit publicou e, se o GTABase publicou primeiro, o post do Reddit do mesmo período só atualiza o estado, sem uma segunda mensagem (aceita 1 dia de diferença entre os inícios). `GTA_WEEKLY_GTABASE=false` desliga a reserva.

> O Reddit passou a devolver 403 para o feed RSS e para a busca mesmo com o Chrome automatizado; por isso o GTABase e o Newswire viraram reservas de verdade. Detalhes em [DIAGNOSTICO_REDDIT_403.md](../relatorios/DIAGNOSTICO_REDDIT_403.md).

---

## 🧾 4. O embed semanal

O embed foi pensado para **ler em segundos**: a página 1 é um resumo e os detalhes ficam nas páginas seguintes (botões ◀ ▶, ativos por 24 h na publicação automática; no `/gta-semanal`, só quem pediu navega, por 5 minutos).

| Página | Conteúdo |
|--------|----------|
| **1. Resumo** (~800 caracteres) | Período; bônus compactados (uma linha por multiplicador, até 3 atividades e "+N"); pódio e carro premiado; **só os destaques de desconto** (itens grátis e descontos de 50% ou mais); um desafio |
| **2. Bônus da Semana** | Lista completa de atividades por multiplicador (só aparece se o resumo omitiu algo) |
| **3. Descontos da Semana** | Todos os descontos **agrupados por loja** (Legendary Motorsport, Southern San Andreas Super Autos, Maze Bank Foreclosures...); vira "cont." se passar dos limites do Discord |
| **4. Van de Armas, GTA+ e Desafios** | As seções que existirem |
| **5+. Análise da Yui** | Destaques e itens gratuitos, melhores pontos de farm, avaliação da semana (gerados pela IA a partir do post) |

O código está em `src/discord/embeds/weeklyRedditEmbed.js` (`createWeeklyRedditEmbed` para a página 1 e `buildWeeklyDetailSections` para as de detalhe) e em `src/engines/gtao/weeklyAnalysis.js` (composição das páginas). Os limites do Discord (25 campos, 1024 caracteres por campo, 6000 por embed) são respeitados e testados com posts reais.

---

## 📰 5. Notícias (Rockstar Newswire)

O motor abre o Chromium **sob demanda**, extrai os artigos em lote, ordena por data e deduplica no SQLite (`database/newswire.db`), para não perder artigos publicados no mesmo intervalo. O navegador é fechado num bloco `finally` logo depois.

- **Desligado por padrão:** `NEWSWIRE_ENABLED=true` liga a checagem automática (intervalo em `NEWSWIRE_INTERVAL_MINUTES`, padrão 30).
- Sempre disponível sob demanda: `/gta-noticias quantidade:N` e `/gta-semanal fonte:newswire`.
- Os textos são traduzidos para o português antes de publicar.

### Escolha do artigo semanal

O artigo do evento semanal não é o mais recente, e sim o de **maior pontuação** (`pickWeeklyArticle`, em `src/engines/gtao/systems/weeklyEvents.js`):

- só entram artigos da categoria **GTA Online**;
- o título ganha pontos por pistas de semanal ("this week", "weekly") e de conteúdo (bônus, descontos, pódio, carro premiado, Contra o Relógio...);
- **mínimo de 4 pontos** e artigos de **até 10 dias**; sem isso, a Yui prefere não ter dado a mostrar o artigo errado;
- brindes avulsos do GTA+ ("GTA+ Members Can Now Claim a Free...") são penalizados, para não tomarem o lugar do artigo do evento; empate vai para o mais novo.

O resultado do Newswire fica em cache por **6 horas** (`NEWSWIRE_CACHE_HOURS`, em `src/utils/weekKey.js`): passado esse prazo, o semanal vindo do Newswire é buscado de novo.

### Tradução

O tradutor (`src/utils/translate.js`, API pública MyMemory) divide o texto em pedaços de até **450 caracteres**. Um pedaço que falhe, venha vazio ou venha como mensagem de erro da API **nunca é aceito como tradução**: fica no inglês original.

---

## 🚗 6. Dados de veículos e armas

Para responder com dados técnicos reais (e não só com o conhecimento do modelo), o `/yui` injeta no prompt informações de:

- **Dump do [DurtyFree/gta-v-data-dumps](https://github.com/DurtyFree/gta-v-data-dumps):** `vehicles.json` (nome PT/EN, classe, fabricante, handling) e `weapons.json` (categoria, tipo de munição e de dano). Baixados na inicialização (`src/utils/vehicleData.js`, `weaponData.js`) e guardados em `src/data/vehicles.json` e `src/data/weaponsDump.json`. Se o GitHub estiver fora, usa o cache local.
- **GTACars:** base independente de veículos, atualizada a cada 24 h (`src/services/gta/vehicles/gtacars`).
- **Tunables (RDO.GG):** valores da Van de Armas (`src/data/tunables-decrypted.json`).

A busca (`buildVehicleWeaponContext` em `ask.js`) extrai palavras e bigramas da pergunta, procura correspondências nos dumps e injeta o resultado como "dados técnicos oficiais".

### Velocidade máxima

O campo `MaxSpeed` do dump é o valor bruto do handling (`fInitialDriveMaxFlatVel`). A conversão documentada pela comunidade de modding ([GTAMods Wiki: Handling.meta](https://gtamods.com/wiki/Handling.meta)) é:

> **km/h = MaxSpeed × 1,32**

É o máximo teórico em pista plana e reta; no jogo pode divergir levemente por tração, vento e estrada.

### Limitação das armas

O `weapons.json` **não traz dano numérico, alcance nem precisão**; esses números ficam no `weaponinfo.meta`, que não está nesse repositório. Por isso só categoria, munição e tipo de dano são expostos.

Teste rápido no Discord: `/yui mensagem: qual a classe do Truffade Adder?` e `/yui mensagem: me fala sobre a Carbine Rifle`.

---

## ⏱️ 7. Comandos e agendamento

| Comando | O que faz |
|---------|-----------|
| `/gta-diario` | Resumo do reset diário atual |
| `/gta-semanal fonte:reddit\|newswire` | Evento da semana (Reddit por padrão), com a análise da Yui |
| `/gta-noticias quantidade:N` | Últimas notícias do Newswire (1 a 5; padrão 2) |
| `/yui-configurar` | Define os canais `noticias`, `diario` e `semanal` do servidor (exige *Administrador*) |

Os mesmos comandos existem por prefixo: `+yui diario`, `+yui semanal`, `+yui noticias [N]` e `+yui configurar <noticias|diario|semanal> #canal` (veja [Comandos por prefixo](COMMANDS.md#-comandos-por-prefixo)). 

**Interruptor do servidor:** com a função "GTA Online" desligada no servidor (painel web, aba Funções, ou `/yui-ferramentas`, ferramenta `gta_online`), os comandos de barra, os de prefixo e a conversa recusam com a mesma frase (`src/handlers/ferramentaDesligada.js`). Na DM nada muda. A publicação automática nos canais é por canal e não depende dele.

### Pela conversa

Perguntas como "como está a semana no GTA?" ou "o que tem no GTA hoje?" executam o mesmo que `/gta-diario`, `/gta-semanal` e `/gta-noticias` (detecção em `detectGtaIntent`, `src/handlers/chatIntents.js`; execução em `src/handlers/gtaChat.js`). O **código** busca os dados; a IA recebe **todas as páginas** (até 14000 caracteres) e monta a resposta. Se a IA falhar, a Yui manda o texto direto (cortado em 3800 caracteres). Se o semanal for de outra semana, o aviso vai junto.

O modelo também pode escolher a ferramenta `gta_online` (`semanal`, `diario` ou `noticias`) no chat; quem executa é sempre o código. O `/yui` e o `+yui perguntar` **não** têm ferramentas: só recebem o semanal válido como contexto. Veja [Conversa e comandos](CONVERSA_E_COMANDOS.md).

Agendador (`src/scheduler/scheduler.js`, tudo em **UTC**):

| Tarefa | Horário |
|--------|---------|
| Limpeza da memória temporária expirada | Diária, 05:30 |
| Reset diário do GTA Online | Diária, 06:00 |
| Checagem do evento semanal (Reddit) | A cada `GTA_WEEKLY_INTERVAL_MINUTES` (a primeira, 3 minutos depois de ligar) |
| Newswire (se `NEWSWIRE_ENABLED`) | A cada `NEWSWIRE_INTERVAL_MINUTES` (a primeira, 2 minutos depois de ligar) |
| Evento semanal pelo Newswire (se `NEWSWIRE_ENABLED`) | Quartas e quintas, de hora em hora, das 09:00 às 20:00 |
| YouTube / Twitch | A cada `YOUTUBE_INTERVAL_MINUTES` (5) / `TWITCH_INTERVAL_MINUTES` (2) |

Bancos: `database/gta-diario.db`, `database/gta-semanal.db`, `database/newswire.db`.

---

## 🧪 8. Testes

```bash
npm run test:gtao              # sistemas diários e semanais
npm run test:newswire          # Newswire (Puppeteer)
npm run test:weekly-reddit     # parser, validação e cache do evento semanal
npm run test:weekly-browser    # feed do Reddit via Chrome (offline com posts reais; LIVE=1 consulta o Reddit)
npm run test:gtacars           # base de veículos GTACars
npm run test:gtachat           # GTA por conversa (offline)
npm run test:newswirepick      # escolha do artigo semanal por pontuação
npm run test:gtabase           # semanal pelo GTABase (leitor do HTML salvo, período, páginas)
npm run test:translate         # tradutor em pedaços de 450 caracteres
node tests/test-weekly-embed-ptbr.js        # embed (página 1 e detalhes), tradução e limites do Discord
node tests/test-weekly-combined-embed.js    # composição de todas as páginas
```
