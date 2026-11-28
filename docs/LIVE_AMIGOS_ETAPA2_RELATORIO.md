# Yui na live de amigos: etapa 2 (perfil e consentimento), relatório

Alice, 28/11/2026. Implementação da etapa 2 da proposta (`PROPOSTA_YUI_LIVE_AMIGOS.md`, seções 3.3 e 3.8, e o item 2 da ordem de entrega). Critério da Liz: **pronto quando o perfil e os consentimentos estiverem documentados e testados, sem permissões implícitas.**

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
- **Isolado e versionado:** arquivo `perfis-live-amigos.json` (chave: código do vínculo; campos `versao`, `puxarAssunto`, `soChamado`, `evitar`, `atualizadoEm`). Fora da memória do Braga e da memória da Yui, sem acesso cruzado.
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
- Arquivo de perfis ilegível: ninguém lê nem muda perfil; encerramento e retomada apagam o arquivo, sem cópia `.corrompido` (perfil é preferência e se refaz; a exclusão prevalece).
- `perfis-live-amigos.json` fica **fora de todo backup**, só o cérebro abre (o store recusa o papel bot), temporários órfãos são apagados na abertura, e o arquivo some quando não há perfil.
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
