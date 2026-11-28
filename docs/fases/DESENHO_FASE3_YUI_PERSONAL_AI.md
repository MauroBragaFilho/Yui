# Desenho da Fase 3: avisos na hora certa e planos com aprovação (rascunho, 26/11/2026)

Status: **desenho, nada implementado**. Base: `origin/main` em 73f03ee, lida só no código (nada medido em produção). Tudo nasce desligado por chave.

## 1. O que a Fase 3 entrega
- **3A. Avisos na hora certa:** horário silencioso, prioridade e teto diário para o que a Yui manda **por conta própria** ao dono.
- **3B. Planos com aprovação:** um pedido de vários passos vira um plano gravado, que o dono aprova no Discord e que sobrevive a reinício.

São independentes. 3A vem primeiro: é menor, não usa IA e não executa nada.

## 2. 3A: avisos na hora certa

### 2.1 Como é hoje
Não há horário silencioso, prioridade nem teto diário. Alertas têm intervalo por assunto e 10 por hora, **por processo** e só em memória (na prática até 20/h, zerados a cada reinício). Lembretes não têm teto. Não existe um ponto único de saída.

### 2.2 Regra
Um módulo puro `decidir({ classe, destinatario, agora, usoDoDia })` responde `enviar`, `adiar até X` ou `descartar`.

| Classe | Chaves de hoje | No silêncio | Conta no teto |
|---|---|---|---|
| Crítico | `crash:*`, `lock-*`, `audit.write.fail`, bloqueio de login ou chave, falha de backup, **qualquer chave desconhecida** | envia | não |
| Hora marcada | lembrete que a pessoa pediu | envia | não |
| Importante | `ai-down`, `provider:*`, reautorizar Google, `evento:*` de disco e RAM | adia | sim |
| Informativo | `boot`, `youtube`, `twitch`, `weekly`, volta da internet e religadas, novidade de monitor | adia, agrupado | sim |
| Resumo | matinal e `health-daily` | adia até o fim do silêncio | não |

- A classe vem de uma **tabela chave → classe** no código (o `level` do alerta não serve: `ai-down` é `error` e `boot` é `info`). Um teste cobre todas as chaves existentes; antes de implementar, a lista acima é refeita a partir do código.
- Padrão proposto: silêncio das **23:00 às 07:00** no fuso `YUI_FUSO`; teto de **8 por dia** (Importante + Informativo).
- Estourou o teto: Informativo vai para uma seção "avisos de ontem" do resumo da manhã (com o resumo desligado, uma mensagem única no fim do silêncio); Importante sai mesmo assim, uma vez por assunto. Item só sai da fila com envio confirmado.
- O silêncio vale só para o dono. Lembretes de outras pessoas seguem como hoje.
- Erro no filtro ou fila ilegível: envia.

### 2.3 Fila e quem envia
Hoje um alerta é disparo único: quase ninguém repete e o intervalo é gasto antes do envio. Por isso "adiar" precisa **guardar o aviso**, não só recusar.

- **Fila durável** num arquivo do cérebro: chave de idempotência, classe e texto já mascarado; a mesma chave não entra duas vezes. A descarga da manhã não passa de novo pelo intervalo nem pelo teto de 10 por hora, e marca `enviando` antes de pedir o envio.
- **Crítico** é decidido onde nasce, sem consultar ninguém (inclusive no bot).
- **Bot:** para os demais, entrega o aviso inteiro ao cérebro por um método novo. O cérebro só responde "adiado" depois de gravar e passa a ser o responsável. Sem essa confirmação, o bot envia direto.
- Novo retorno **`adiado`**, distinto de enviado e de falha. O aviso do Google (`alertOwnerConfirmado`) só marca como avisado após o envio real. `eventos.js` precisa ajustar a marca que grava antes de chamar.
- **Processo único:** o mesmo módulo e o mesmo arquivo, no próprio processo, com a descarga no agendador.
- **Resumo da manhã:** hoje ninguém o repete se for recusado. O filtro agenda e grava a própria retomada e compõe o texto na hora de enviar.
- **Monitores:** não entram na fila. O aviso fica `pendente` em `monitores.json`, decidido antes de `enviando`, sem contar tentativa. Enquanto isso aquele monitor não é checado, e após um reinício sai o texto genérico (o texto da novidade não é gravado, por privacidade).

### 2.4 Fora do filtro
Respostas a pedidos, chave de login, "enviar o resumo agora", publicações em canais de servidor (YouTube, Twitch, GTA), falas espontâneas e avisos de voz ou rádio.

### 2.5 Chaves
`YUI_AVISOS_FILTRO` (desligada), `YUI_SILENCIO` (`23-07`), `YUI_AVISOS_POR_DIA` (8). Todas no painel. Com a chave desligada, nada muda.

### 2.6 Observação antes de ligar
Primeiro um modo `observar`: decide e registra (classe e decisão, sem texto), mas envia tudo como hoje. Depois de alguns dias, o dono vê o que teria sido adiado.

## 3. 3B: planos com aprovação

### 3.1 Como é hoje
O agente faz **uma** ferramenta por pedido, o resultado não volta ao modelo, a confirmação vive em memória por 2 minutos e só o app a usa. Não há plano, retomada nem botão de aprovação por DM.

### 3.2 Fluxo
1. O dono pede (DM ou app).
2. A IA **propõe** os passos, escolhendo só de uma lista fechada de ferramentas.
3. O **código** valida e escreve o texto do plano a partir dos argumentos reais (não do resumo da IA).
4. O dono recebe por DM o plano completo, com **Aprovar** e **Recusar**.
5. O cérebro executa um passo por vez, grava o resultado e avisa no fim.

### 3.3 Regras de segurança (inegociáveis)
- Plano **imutável** depois de aprovado. Mudou algo: nova versão e nova aprovação.
- Resultado de ferramenta (página, nome de arquivo, saída de comando) **nunca** cria nem altera passos.
- Na v1 o **texto final é montado só por código, sem IA**: agenda, tarefas, listas, lembretes e arquivos são dados privados e não voltam a nenhum provedor.
- A chamada que propõe o plano é tratada como privada e vai **sem memória nem histórico**.
- Aprovação gravada com `{ plano, versão, hash, validade }`; clique repetido, botão antigo ou versão velha são recusados.
- Cada passo revalida permissão, política, `READ_ONLY` e validade. O executor **recusa ação que a matriz de política não conhece** (hoje `gate()` deixa passar o que não está mapeado, mesmo em `enforce`).
- Pesquisa web como passo: usa a pesquisa existente como conversa privada, exige `YUI_PRIVATE_SEARCH` na proposta e na execução, e a consulta é limpa (`scrubQuery`, palavras proibidas) **antes** de aparecer no plano.
- Gravar `executando` antes do efeito. Caiu no meio ou estourou o tempo: o passo fica `incerto`, **nunca se repete sozinho**, e o dono é avisado.
- Arquivo de planos ilegível: não executa nada.
- Sem DM ou sem bot: o plano espera e expira. Silêncio nunca vira aprovação.
- Um plano ativo por vez e saídas curtas (4 GB de RAM).

### 3.4 O que é gravado
- **Resultados de leitura não vão para o disco**: só o estado de cada passo. Reiniciou antes de entregar: o plano é marcado como interrompido.
- Planos encerrados são apagados em 7 dias, entram no "apagar minha memória", e nenhum conteúdo vai para log ou auditoria.

### 3.5 Primeira versão (v1)
- **Só leitura:** biblioteca BDS, agenda e tarefas do Google, pesquisa web, lembretes e listas, estado do computador. Gmail fora.
- No máximo 5 passos; aprovação vale 30 minutos a partir da entrega confirmada.
- Fica de fora: `commands.run` (continua só no PC), abrir programas, escrever no Google, gravar arquivos, planos disparados por evento ou horário.
- Efeitos (criar lembrete, item em lista) entram na v2, depois de uso real da v1.

### 3.6 Peças
- Reaproveitar: validação de argumentos e permissão do agente, hash de parâmetros do gerenciador de aprovação, o padrão `enviando/incerto/feito` dos monitores, o botão de uso único do apagamento administrativo.
- **Registro de ferramentas de plano no cérebro**, independente da API (hoje as ferramentas só são registradas quando a API sobe com login). Só `bds.*` e `system.info` já são ferramentas; agenda, tarefas, pesquisa, lembretes e listas precisam de um adaptador cada, com parâmetros fechados e só para o dono. Listas são lidas sem gravar.
- Cada ferramenta declara uma ação na matriz de política (várias ainda não têm linha).
- Novas: `planos.json` do cérebro; DM com botões pelo canal (hoje só texto); método de decisão bot → cérebro; guardas do plano **com falha fechada própria** (os atuais liberam em caso de erro).
- Chave: `YUI_PLANOS` (desligada).

## 4. Ordem e critérios de pronto
1. **3A em modo observar** + testes: virada de dia, silêncio que cruza a meia-noite, cérebro fora, adiar sem contar tentativa.
2. **3A ligada** pelo dono.
3. **3B v1 desligada** + testes: reinício no meio, clique duplo, botão velho, injeção por resultado de ferramenta, arquivo corrompido.
4. 3B ligada só depois de revisão da Liz e OK do dono.

## 5. Decisões do Braga
**Aprovadas em 26/11/2026 as propostas padrão:** silêncio 23-07, teto de 8 por dia, lembrete com hora marcada fura o silêncio, v1 dos planos só leitura, planos exigem a política que impõe, pedido de aprovação não espera o silêncio.
1. Horário silencioso: 23:00 às 07:00 serve?
2. Teto de 8 avisos por dia serve?
3. Lembrete com hora marcada deve furar o silêncio? (proposta: sim)
4. Confirma a v1 dos planos só com leitura?
5. Os planos exigem o modo de política que impõe (`YUI_POLICY_MODE=enforce`) em vez do que só observa? (proposta: sim, para as ações do plano)
6. Pedido de aprovação respeita o silêncio? (proposta: não, porque responde a um pedido seu)

## 6. Fora desta fase
Escrita no Google, skills que executam código, controle do computador além das três ações já existentes, Gmail, voz local.
