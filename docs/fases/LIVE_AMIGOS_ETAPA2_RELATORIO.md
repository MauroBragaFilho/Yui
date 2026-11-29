# Yui na live de amigos: etapa 2 (perfil e consentimento), relatório

Alice, 28/11/2026. Implementação da etapa 2 da proposta (`PROPOSTA_YUI_LIVE_AMIGOS.md`, seções 3.3 e 3.8, e o item 2 da ordem de entrega). Critério da Liz: **pronto quando o perfil e os consentimentos estiverem documentados e testados, sem permissões implícitas.**

> **Revisão da Liz (28/11/2026):** as regras da seção 9 valem sobre o que está descrito abaixo (consentimento dinâmico, vínculo suspenso, exclusão verificada, termos v1 da Liz, provedor obrigatório).

Continua **sem live**: nenhuma chamada ao YouTube, nenhuma leitura de chat, nenhuma credencial, nenhuma cota, nenhuma chamada de IA.

## 1. O que a etapa 2 faz

O amigo (já autorizado pelo Braga na etapa 1) conversa com a Yui por DM, sempre sobre o **próprio** vínculo:

| Frase do amigo | O que acontece |
|---|---|
| "ver os termos da live" (ou "aceitar os termos da live") | A Yui mostra o texto do consentimento com os botões **Concordo** e **Cancelar**. **A frase não consente; só o clique em "Concordo" consente.** |
| "ver meu perfil da live" | Mostra o perfil dele (ou o padrão) e uma prévia, em frases fixas, de como a Yui vai se comportar. |
| "mudar meu perfil da live: puxar assunto pouco; so responder quando me chamam sim; evitar politica, spoilers" | Mostra o perfil novo e pede confirmação. Só grava no clique. Vale a partir da próxima live. |
| "retirar meu consentimento da live" | Apaga o aceite e o perfil, com confirmação. O vínculo fica parado (sem uso). |
| "apagar meus dados da live" | Como na etapa 1; agora também apaga o perfil. |

### 1.1 O consentimento
- **Texto** (`textoDoConsentimento`, em `src/core/liveAmigos/perfil.js`), conforme a proposta 3.8: quem responde (o Braga), que a Yui lê o chat do canal dele e que o texto vai para um provedor de IA na nuvem (sem prometer o que ela não controla), o aviso de IA na live, o que fica guardado (vínculo, aceite com versão e data, perfil, auditoria com código; o chat e o nome do canal não), o link da política de privacidade da Yui, os Termos de Serviço do YouTube, a Política de Privacidade do Google, e como sair e como apagar tudo.
- **Registro (quem, quando, o quê):** o vínculo ganha `consentimento: { versao, aceitoEm }`. A auditoria grava `live_amigos.consentir` com o **código do vínculo**, a versão e o resultado, sem ID.
- **Versão:** o aceite vale só para a versão do texto (`POLITICA_VERSAO = 1`). Se a versão subir, o aceite antigo deixa de valer, o perfil deixa de valer para a live e o amigo concorda de novo.
- **Política publicada:** só vale se `YUI_LIVE_AMIGOS_POLITICA_URL` for um endereço `https://` bem formado. Sem ele, **ninguém** vê os termos nem consente (a proposta diz que o fluxo só vai para os amigos com a política publicada).
- **Revogável:** "retirar meu consentimento da live" funciona sempre (interruptor desligado, política fora do ar, modo somente leitura).

### 1.2 O perfil (lista fechada, sem texto livre)
- `puxarAssunto`: `desligado`, `pouco` ou `padrao` (nunca acima do teto global, que é da etapa 3).
- `soChamado`: responder só quando chamam pelo nome (sim ou não).
- `evitar`: subconjunto de `politica`, `religiao`, `spoilers`, `outros-jogos`.
- **Sem jeito de falar** (decisão do Braga, 27/11, pergunta 17): a persona é uma só.
- **Padrão para quem não escolheu nada:** `pouco`, `soChamado: false`, nada evitado (o mais contido).
- **Validado no servidor:** a frase inteira é recusada se qualquer pedaço estiver fora da lista, e a camada obrigatória confere de novo o perfil antes de gravar (`perfil-invalido`).
- **Isolado e versionado:** **um arquivo por perfil**, na pasta `perfis-live-amigos/` (`<código do vínculo>.json`; campos `versao`, `puxarAssunto`, `soChamado`, `evitar`, `atualizadoEm`), gravado de forma atômica. O nome do arquivo sai só do código do vínculo, validado com rigor (`amigo-` + 16 letras ou dígitos: sem barra, ponto nem `..`), então não há como escapar da pasta. Fora da memória do Braga e da memória da Yui, sem acesso cruzado. O arquivo único antigo (`perfis-live-amigos.json`) é migrado na primeira leitura: legível, vira um arquivo por perfil e é apagado; ilegível, é apagado uma vez, sem cópia. Na exclusão de um perfil, o arquivo dele (e os temporários) some antes da migração; se o arquivo antigo não puder ser lido (travado, sem permissão), a exclusão prevalece e ele é apagado inteiro.
- **Só com o que ele consentiu:** o perfil só vale com aceite da versão atual. A API para a etapa 3, `perfilParaLive(codigo)`, devolve `null` sem aceite, com o interruptor desligado, sem política publicada, com vínculo em encerramento ou revogado. Nunca devolve o ID do Discord.

## 2. Sem permissões implícitas
- **Autorizar não é consentir.** O vínculo nasce sem aceite; nada vale até o amigo clicar em "Concordo". O amigo não é avisado nem convidado por DM: ele é quem pede os termos (o Braga avisa por fora).
- **O dono não consente nem mexe no perfil por ninguém.** A camada obrigatória usa sempre o `userId` de quem pede como alvo, nunca um ID vindo do texto; o clique de outra pessoa no botão é recusado ("não é sua").
- **Nenhum amigo vê ou muda o perfil de outro.** A resposta de "ver perfil" não leva ID de ninguém nem dado do dono. A listagem do dono mostra só o estado ("termos aceitos (versão N)" ou "termos pendentes"), nunca o conteúdo do perfil.
- **Camada obrigatória antes do motor, e o motor só aperta**, como na etapa 1. O modo "off" ou "observe" não transforma negação em autorização.
- **Matriz de políticas** (4 linhas novas, `proposed`): `live_amigos.consentir` e `live_amigos.mudar_perfil` com `modifies` e confirmação; `live_amigos.retirar_consentimento` sem `modifies` (funciona em somente leitura, como revogar e apagar); `live_amigos.ver_perfil` só lê.
- **Interruptor `YUI_LIVE_AMIGOS`:** desligado, nega dar aceite, ver e mudar perfil; **nunca** nega retirar o consentimento, revogar, listar nem apagar.
- Os botões `liveamg_` continuam fora do `discordGuard`; a decisão é do serviço, no cérebro.

## 3. Retenção e exclusão (coerente com a etapa 1)
- O aceite está dentro do vínculo e some com ele. O perfil sai no mesmo encerramento recuperável (revogar, apagar meus dados, esquecer): primeiro o vínculo, depois o perfil. Se o perfil falhar, o passo não avança, a auditoria **não** diz "concluída" e a retomada repete.
- Retirar o consentimento: primeiro o aceite (para tudo na hora), depois o perfil. Se o perfil sobrar, a retomada apaga: **perfil sem vínculo ativo com aceite não vale e é apagado** a cada retomada (10 min).
- Perfil ilegível (JSON inválido, grande demais, formato errado ou código do conteúdo diferente do nome do arquivo): **só o arquivo daquele perfil** é apagado, sem cópia `.corrompido` (perfil é preferência e se refaz; a exclusão prevalece); os outros perfis seguem valendo. Erro de pasta ou de disco que não seja ilegibilidade: ninguém lê nem muda perfil (falha fechada) e nada é apagado. O encerramento apaga o arquivo do perfil (e os temporários dele) sem precisar ler o conteúdo.
- A pasta `perfis-live-amigos/` fica **fora de todo backup**, só o cérebro abre (o store recusa o papel bot), temporários órfãos são apagados na abertura, e o arquivo de cada perfil some com ele. A verificação da exclusão (`varrer`) procura o código, o ID do Discord e o do canal no texto cru (e no nome) de **todos** os arquivos da pasta, inclusive temporários e nomes fora do formato.
- Auditoria: eventos `live_amigos.consentir`, `.retirar_consentimento`, `.ver_perfil`, `.mudar_perfil` (e `.negado`) só com código do vínculo, resultado, versão da política e versão do perfil. **Nunca** ID, nome, link nem conteúdo do perfil. Entram na retenção de 2 meses da etapa 1. O dicionário do painel (`auditoriaLogic.ts`) conhece os eventos e o painel web foi recompilado.

## 4. O que está ligado e o que está desligado
- **Desligado por padrão:** tudo atrás de `YUI_LIVE_AMIGOS=false`, e ainda **depende de `YUI_LIVE_AMIGOS_POLITICA_URL`** (vazio por padrão). Sem a URL, o fluxo de consentimento não vai para ninguém, mesmo com a chave ligada.
- Mesmo ligado, a etapa 2 **não inicia live, não lê chat, não fala com o YouTube nem com a IA**. O perfil só será lido pela etapa 3, e só via `perfilParaLive`.
- Continuam fora: apresentação obrigatória na entrada da live (etapa 3), texto livre no perfil, orçamento de cota, entrada automática.

## 5. Arquivos
- Novo: `src/core/liveAmigos/perfil.js` (puro: lista fechada, resumo, prévia, política, texto dos termos).
- Alterados: `camada.js` (4 ações, `consentimentoVale`, `politica`), `frases.js` (frases e `FRASES_DE_AMIGO`), `servico.js` (fluxos, retirada, retomada, `perfilParaLive`), `store.js` (perfis), `permissionMatrix.js`, `liveAmigosDiscord.js` (Porta A deixa o amigo pedir só as frases dele), `auditoriaLogic.ts` e `painel-web/`, `.env_example`, `ENVIRONMENT.md`, `README_TESTES.md`, `package.json`, `scripts/run-ci.mjs`.
- Testes: `tests/test-live-amigos-etapa2.js` (`npm run test:liveamigosetapa2`, 28 testes) e as suítes da etapa 1 (`test:liveamigos` 46, `test:liveamigoscanal` 11) continuam passando.

## 6. Decisões tomadas pela opção mais restritiva (para o Braga e a Liz confirmarem)
1. **Quem inicia o consentimento:** o amigo, pedindo os termos. A Yui **não manda DM de convite** ao amigo depois de autorizado (o `liveamigos.avisar` continua aceitando só o dono e o texto de revogação). Alternativa: um convite único por DM, com texto fixo, ao autorizar.
2. **Perfil padrão** `pouco` (e não `padrao`) para puxar assunto.
3. **Política nova (versão sobe):** o aceite e o perfil deixam de valer; o perfil é **mantido** (não apagado) e volta a valer depois do novo aceite.
4. **O Braga não vê o conteúdo do perfil** do amigo, só se aceitou ou não.
5. **Retirar o consentimento mantém o vínculo** (parado). Quem quer sair de vez usa "apagar meus dados da live".
6. **Endereço da política:** exige `https://` bem formado (não exige `github.io`).
7. **Perfil ilegível:** o arquivo é apagado sem cópia em vez de bloquear a exclusão.

## 7. Decisões pendentes (não travam a etapa 2)
- **Publicar a política de privacidade** no GitHub Pages (decisão 12 do Braga) e revisar o texto dos termos com a Liz; só então preencher `YUI_LIVE_AMIGOS_POLITICA_URL`. Sem isso o fluxo fica fechado de propósito.
- **Texto dos termos (versão 1):** passa pela Liz antes de ir a qualquer amigo (a proposta 3.8 pede).
- **Convite ao amigo por DM** (decisão 1 acima): quer ou prefere avisar por fora?
- **Texto livre no perfil** (proposta: segunda etapa, curto, como preferência, aprovado pelo Braga): fica fora.
- **Frases do "mudar perfil"** são comandos exatos; botões/listas de seleção do Discord (menus) seriam mais amigáveis, mas exigiriam novos `custom_id` e mais superfície (fica para depois, se fizer falta).
- **Lista de assuntos a evitar** (política, religião, spoilers, outros jogos): conferir se o Braga quer outros itens.

## 8. Observações de verificação
- A suíte completa não foi rodada (o coordenador roda).
- Fora do escopo desta etapa e já falhando neste ponto da integração: `apps/yui-app` `painel-fase1` ("valores internos", `YUI_INTERPRETADOR` sem tradução em `valoresLogic.ts`), que não vem desta mudança.

## 9. Revisão da Liz (28/11/2026)

A Liz (arquiteta), com a autorização do Braga para as decisões não críticas, aprovou a etapa 2 **com as correções abaixo, já incorporadas**. A etapa continua **desligada** (`YUI_LIVE_AMIGOS=false`, `YUI_LIVE_AMIGOS_POLITICA_URL` e `YUI_LIVE_AMIGOS_PROVEDOR` vazias). Onde esta seção contradiz as anteriores, vale esta.

### 9.1 O que mudou, item por item

1. **Consentimento como condição dinâmica de autorização.** Não existe mais "já consentiu" guardado: o portão `autorizarProcessamento` / `processarMensagem` (`servico.js`, regra em `camada.js` ação `processar`) confere **a cada processamento**, de forma síncrona e com o relógio de agora: chave ligada, política com provedor, vínculo ativo (nem suspenso nem em encerramento), canal do vínculo e aceite com **versão e provedor atuais, data válida (não futura) e dentro da validade de 365 dias** (`consentimentoVigente`, em `perfil.js`). Confere de novo logo antes do envio ao provedor e logo depois da resposta: se a retirada, o encerramento ou o vencimento chegou no meio, a resposta é **descartada** (`descartada: true`). Aceite vencido ou de versão antiga: preferências inativas (`perfilParaLive` devolve `null`), processamento suspenso, pode concordar de novo.
2. **Persistir antes de depender.** O aceite é gravado e **relido**; se a gravação falhar (ou "passar em branco"), o vínculo volta ao que estava, a pessoa **não** é considerada consentida e não sai o evento de concessão. Falha de leitura do banco (erro de disco ou arquivo ilegível) = barrado (`indisponivel`); nada é presumido. Discord fora do ar não consente nada: o aceite só nasce de um clique recebido.
3. **Retirar e apagar.** "retirar meu consentimento da live" para o processamento na hora (a época do vínculo sobe antes mesmo de gravar), apaga aceite e perfil e deixa o vínculo **SUSPENSO** (`estado: 'suspenso'`), que **nunca reativa sozinho**: nem a retomada, nem o reinício, nem o dono; só um novo "Concordo" do próprio amigo. Se a gravação da retirada falhar, o processamento continua barrado (retirada pendente) e a retomada tenta de novo. "apagar meus dados da live" (e revogar, e "esquecer") agora **verifica** a exclusão: apaga vínculo, perfil, as limpezas de DM agendadas (IDs de mensagem e de DM), as confirmações abertas, a contagem de pedidos em memória e a época; depois **varre** os arquivos dos vínculos e dos perfis (texto cru e temporários), o diário e a memória atrás do código, do ID do Discord e do ID do canal. Sobrou algo: o passo não avança, nada de "concluída" (evento `LIVE_PROCESSING_BLOCKED` com `exclusao-com-sobras` e os nomes das estruturas) e a retomada repete. Só fica a auditoria por códigos. Vínculos suspensos podem ser revogados pelo dono e apagados pelo amigo.
4. **URL da política.** Nova `politicaUrl.js`: só `https`; recusa `localhost`, `*.localhost`, `*.local`, `*.internal`, `*.lan`, nome sem ponto, usuário e senha no endereço e **qualquer endereço IP** (127/8, 10/8, 172.16/12, 192.168/16, 169.254/16, `::1`, fc00::/7, fe80::/10, formas disfarçadas como `2130706433` e `0x7f.0.0.1`). Ao mostrar os termos e no clique em "Concordo", a Yui confere que a página responde (2xx) **sem seguir redirecionamento para destino inseguro** (cada salto passa pela mesma regra; no máximo 3) e que o nome do site não resolve para IP local ou privado. Sem URL válida ou fora do ar: **não apresenta o aceite e não deixa consentir**. A conferência fica em cache por 10 minutos quando deu certo e por 30 segundos quando falhou; no clique em "Concordo" ela é refeita sem cache.
5. **Perfil ilegível.** Só o arquivo daquele perfil é apagado (decisão 4, revisão da Liz de 29/11: exclusão individual), sem ler, copiar nem registrar o conteúdo (nunca há cópia `.corrompido`); os outros perfis seguem valendo; a auditoria leva só `LIVE_PROFILE_INVALIDATED` com o código do vínculo, `motivo: leitura`, `falha: LEITURA_PERFIL` e `escopo: perfil` (o arquivo único antigo ilegível sai uma vez com `escopo: arquivo-antigo`); as preferências ficam desativadas e valem as regras padrão até o amigo escolher de novo (o amigo é avisado quando consulta). Vale para ver, mudar, "meus dados", `perfilParaLive` e a retomada. Erro de disco que não é "ilegível" falha fechado e **não** apaga.
6. **Isolamento.** O dono não tem comando nem listagem que mostre preferência (a lista só diz "termos aceitos (versão N)", "pendentes" ou "suspenso"); o amigo só age sobre o próprio vínculo (a camada recusa o código de outro: `vinculo-de-outro`); o processamento exige o **canal do vínculo** (`canal-diferente`). Nada cruza consentimento, contexto ou perfil entre participantes ou canais.
7. **Minimização.** `minimizarParaProvedor` e o contrato do portão: o provedor recebe **um objeto só, `{ texto }`**, sem menções, e-mails, IDs do Discord, IDs e links de canal, código do vínculo, nome, canal ou perfil. **Nenhuma mensagem vai ao provedor sem consentimento válido** (um teste percorre 16 estados inválidos e confere zero chamadas). O perfil nunca é enviado: ele só orienta a Yui localmente (etapa 3).
8. **Auditoria com os oito eventos** (só códigos, sem termos, mensagens privadas nem preferências, `userId` nulo): `LIVE_TERMS_VIEWED` (termos ou informação mostrados), `LIVE_CONSENT_GRANTED`, `LIVE_CONSENT_WITHDRAWN`, `LIVE_PROFILE_UPDATED`, `LIVE_PROFILE_INVALIDATED` (retirada, leitura ilegível, perfil sem vínculo com aceite), `LIVE_DATA_DELETION_REQUESTED`, `LIVE_DATA_DELETION_COMPLETED` (com `verificacao: ok` e a lista de estruturas conferidas) e `LIVE_PROCESSING_BLOCKED` (motivo e etapa; no máximo uma linha por minuto por motivo, para o chat não virar uma linha por mensagem). Mapeamento: `live_amigos.consentir` (sucesso) vira `LIVE_CONSENT_GRANTED`, `live_amigos.retirar_consentimento` (sucesso) vira `LIVE_CONSENT_WITHDRAWN`, `live_amigos.mudar_perfil` (sucesso) vira `LIVE_PROFILE_UPDATED`; as **falhas** desses três e todos os outros nomes `live_amigos.*` (autorizar, listar, revogar, apagar_meus_dados, encerramento, limpeza_dm, ver_perfil, negado e o novo `acessar_dados`) continuam. O dicionário do painel (`auditoriaLogic.ts`) conhece os oito nomes novos e **continua lendo os antigos**; painel recompilado (`npm run painel:build`), `npm test` do app 191/191 e `tsc` limpo.
9. **Direitos do titular, por DM do amigo:** **acesso** "meus dados da live" (vínculo, estado, final do canal, consentimento com versão, data, provedor e situação, perfil e o que a auditoria guarda; funciona até com a chave desligada e com o vínculo suspenso); **correção** "mudar meu perfil da live" (já existia, com confirmação e versão); **informação** "como a Yui trata meus dados da live" (os termos completos, sem botão de aceite, e a situação do aceite do próprio amigo); **retirada** e **exclusão** como antes. Todos só sobre o próprio vínculo, com as linhas novas `live_amigos.acessar_dados` e `live_amigos.informar` na matriz (só leem).
10. **Texto dos termos v1:** substituído pela versão da Liz, na íntegra, em partes de até 1800 caracteres (não cabe em uma mensagem do Discord; as partes anteriores saem só com texto e a última leva "Concordo" e "Cancelar"). `{PROVEDOR}` vem de `YUI_LIVE_AMIGOS_PROVEDOR` (vazio por padrão; texto de 2 a 60 caracteres, sem quebra de linha); **sem ele, nenhum aceite é apresentado e nada é processado**. O aceite guarda o provedor; se o nome mudar, o aceite antigo deixa de valer e é preciso concordar de novo. Chave registrada em `.env_example` e `docs/content_pt/ENVIRONMENT.md` (não está no `painelConfig`: a `YUI_LIVE_AMIGOS_POLITICA_URL` também não está, e o painel só lista chaves ajustáveis).
11. **Backups (confirmado):**
    - O backup cifrado (`createMemoryBackup`, rotina diária e `scripts/backup-offsite.mjs`) copia **só as listas fixas** `MEMORY_DATABASES`, `EXTRA_DATABASES` e `DATA_FILES`, e o teste `fora de todo backup` (nas etapas 1 e 2) falha se `vinculos-live-amigos.json`, `live-amigos-diario.json`, `perfis-live-amigos.json` ou a pasta `perfis-live-amigos/` entrarem em qualquer uma. **Nenhum dado desta funcionalidade está nos backups**, então um dado excluído **não existe em nenhuma das 30 versões** do repositório privado do GitHub (`YUI_BACKUP_KEEP`, padrão 30) nem na cópia puxada para o Neon: prazo máximo para sumir dos backups = **0 dias**.
    - Fora do backup, o que restaria é a **auditoria só com códigos** (sem ID do Discord, do canal, nome, URL ou preferência), que tem retenção máxima de **2 meses** (`auditRetencao.js`, `YUI_AUDIT_RETENCAO_DIAS=60`). O código do vínculo é um sorteio sem relação com a pessoa; depois da exclusão não há tabela que o ligue a ela.
    - Se um dia estes arquivos entrarem num backup, o teste quebra; nesse caso o prazo seria o de rotação das 30 versões, e a exclusão teria de ser repetida nelas (por isso não entram).
    - Fora do alcance da Yui e a registrar na política: a mensagem que o amigo já recebeu na própria DM do Discord, e o que o provedor de IA reteve do texto do chat (cada um com as suas regras, como dizem os termos).
12. **Testes** (`npm run test:liveamigosetapa2`, **54 testes**): todos os cenários pedidos estão cobertos: amigo autorizado sem consentimento; não autorizado com consentimento antigo; consentimento válido com perfil padrão; atualização dos termos (versão, provedor, vencimento, data inválida); retirada durante a live; processamento simultâneo à retirada e ao encerramento (inclusive retirada pendente por falha de gravação); exclusão completa verificada em todas as estruturas (e com sobra simulada); acesso ao perfil de outro amigo; dono consultando preferências; falha de persistência no aceite (erro e "em branco"); falha de leitura do perfil; política indisponível; URL maliciosa (http, localhost, IP privado, link local, redirecionamento para destino interno e DNS que resolve para IP privado); reinício com vínculos suspensos; **nenhuma mensagem ao provedor sem consentimento válido** (16 estados inválidos, provedor espião zerado); provedor não configurado sem aceite; os oito eventos sem conteúdo; direitos de acesso e de informação; Porta A com as partes dos termos; backup.

### 9.2 Decisões que tomei pela opção mais restritiva (a Liz e o Braga podem trocar)
- **Validade do aceite: 365 dias** (`CONSENTIMENTO_VALIDADE_MS` em `perfil.js`). A Liz pediu "validade" sem prazo.
- **Aceitar de novo reativa o vínculo suspenso** (só pelo "Concordo" do próprio amigo). Se a Liz quiser que reativar exija também o dono, é uma linha na camada.
- **Mudança do provedor invalida o aceite.** A mudança da URL da política, por si só, não (só a versão do texto e o provedor).
- ~~Perfil ilegível apaga o arquivo inteiro~~ **Trocada pela Liz (29/11, decisão 4): exclusão individual.** Um arquivo por perfil; o ilegível apaga só o dele, e os outros amigos não perdem nada.
- **O portão de processamento só usa a camada** (sem o motor de políticas), para não gravar uma linha de política por mensagem do chat; o motor continua nas ações de DM.
- A etapa 3 deve chamar **somente** `processarMensagem` (ou `autorizarProcessamento` imediatamente antes de cada envio): nada de guardar o resultado.

### 9.3 Pendentes só do Braga (nada disso trava o código)
1. **Publicar a política de privacidade** (GitHub Pages) e preencher `YUI_LIVE_AMIGOS_POLITICA_URL` (https, site público).
2. **Confirmar o contato** (os termos dizem "Mauro Braga, proprietário do sistema, por esta conversa privada no Discord") e **informar o provedor** em `YUI_LIVE_AMIGOS_PROVEDOR`, com o nome que a Liz quer ver nos termos.
3. **Autorizar a ativação** (`YUI_LIVE_AMIGOS=true`) depois dos itens 1 e 2. Até lá, a etapa 2 não apresenta aceite a ninguém.

### 9.4 Verificação desta revisão
Rodados: `test:liveamigosetapa2` (50), `test:liveamigos` (46), `test:liveamigoscanal` (11), `test:livefalar` (15), `test:docssync` (14), `test:painelconfig` (27), `test:security` (11) e o `npm test` do app (191) com `tsc --noEmit`. A suíte completa não foi rodada (o coordenador roda).
