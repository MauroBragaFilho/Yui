# Desenho da Fase 1: uma Yui, texto e voz com a mesma política (rascunho para a Liz, 25/11/2026)

Status: **desenho, nada implementado**. Direção aprovada por Braga em 25/11 ("sim eu aprovo o desenho da fase 1"); este texto detalha. Implementação só desligada por chave, com testes, suíte completa, parecer da Liz e OK do Braga antes de ligar. Base: `docs/relatorios/AUDITORIA_FASE0_YUI_PERSONAL_AI.md`.

## 1. Princípios
1. **Não criar segundo cérebro.** Reusar `chat.turn`/`chat.commit` do cérebro atual (a voz já passa por ele).
2. **A fronteira de privacidade é a AUDIÊNCIA, não a interface.** O que a Yui pode usar numa resposta depende de quem vai ouvir/ler, decidido por código, nunca pelo modelo.
3. **Falha fechado:** na dúvida, escopo público (comportamento de hoje).
4. **Tudo nasce desligado** (`YUI_VOZ_UNIFICADA=false`), configurável no cofre do painel depois.
5. **Voz não pode ficar mais lenta que hoje** sem decisão explícita; orçamento de tempo com retorno ao caminho atual.

## 2. Política única por audiência (o núcleo)
Um módulo novo `src/core/politicaAudiencia.js` (puro, testável) recebe fatos e devolve o que o turno pode usar. Fatos: `interface` (texto-DM, texto-canal, voz), `falante` (userId vindo do receiver do Discord, não do STT), `dono` (bool), `humanosNaCall` (contagem), `dirigida` (bool), `canalPrivado` (bool). Saída:

| Audiência | Memória pessoal | Contexto por horas | Persona do dono | Google (leitura) | Ferramentas | Clima/pesquisa |
|---|---|---|---|---|---|---|
| Texto, DM do dono | sim | sim | sim | sim | conforme toggles | sim |
| Texto, canal público | não | só por pessoa (já existe) | não | não | conforme toggles | sim |
| Voz, dono **sozinho** com a Yui na call | sim (novo) | sim, lendo o fio da DM (novo) | sim | só com `YUI_VOZ_GOOGLE=true`, só leitura, resposta curta | lista fechada (leitura + lembrete + mídia, ver nota de 15/12), `YUI_VOZ_TOOLS` | sim, se dirigida |
| Voz, dono com outras pessoas | não | não | não | não | não | só clima, se dirigida |
| Voz, não-dono | não | não | não | não | não | só clima, se dirigida |

Regras de segurança da matriz:
- `humanosNaCall` conta humanos conectados ao canal de voz **no momento do turno** (não só no início); entrou alguém depois → rebaixa na hora.
- Identidade do falante vem do **mapeamento SSRC→userId do Discord**, que é do protocolo (o STT erra palavras, não o dono do áudio). Mesmo assim, só o dono sozinho libera o privado.
- Resposta com dado privado numa call com mais alguém nunca é gerada (a decisão é antes da IA, não um filtro depois).
- Google por voz: nunca ler em voz alta e-mail (Gmail segue travado); agenda só se `YUI_VOZ_GOOGLE=true`.
- Auditoria: registrar `politica.audiencia` (nível decidido, sem texto) a cada turno de voz com privado liberado.

## 3. Voz como pedido "dirigido"
Hoje a ativação é checada em texto depois do STT e entra na fila geral. Mudanças (todas atrás da chave):
1. O bot calcula `dirigida` com `wakeWordInFirstWords` e passa no fato do turno (`call.directed`); no cérebro, `chamadaDireta` volta a valer só nesse caso (reativa clima e pesquisa por intenção, hoje desligados na voz).
2. **Conversa contínua curta** (opcional, `YUI_VOZ_JANELA_S`, padrão 0): depois de uma resposta, aceita a próxima fala do mesmo falante por N segundos sem repetir a palavra de ativação; só com o dono e sozinho.
3. Correção dos falsos negativos medidos: remover "ricardo"/"icaro" do bloqueio de resposta (`matchesTrigger`) e ajustar a regra "fale com o/a" para só descartar quando for a frase inteira. Cobrir com teste.

## 4. Faixa de baixa latência
- Fila própria para voz com prioridade sobre texto (hoje a fila serial é global). Texto em andamento não é interrompido; a voz passa à frente dos itens ainda não iniciados.
- `deadlineAt` curto (padrão 8 s) no `chat.turn` de voz; estourou → resposta curta fixa de "demorei demais", sem refazer chamada.
- Contexto de voz limitado (últimos 4 turnos, ≤1500 caracteres) e perfil `rapido` (`conversa-voz`), mesmo com o privado liberado.
- Medição: registrar tempos por etapa (fim da fala → STT → turno → entrega → 1º áudio) em log estruturado, sem texto, para decidir streaming LLM→TTS na Fase 1b **com números**.
- Sem streaming nesta fase (mudaria `manager.chat` e a entrega; fica para depois da medição).

## 5. Fio de conversa compartilhado (só dono sozinho)
- Leitura: o turno de voz do dono sozinho lê o contexto do alvo `dm:<dono>` (já existe `contextTargetFor`), com o mesmo teto de tamanho da voz.
- Escrita: o commit da voz grava o turno no mesmo alvo com a etiqueta `fonte=voz`, para o texto da DM lembrar o que foi dito em voz. Só se o contexto por horas estiver ligado.
- Nada disso para qualquer outra audiência (continua `voice:<guild>:<user>` em RAM, apagado ao sair).

## 6. Mudanças pequenas de endurecimento junto (baixo risco)
- Cobrir o refazer-recusa de GTA também na menção e na call (C2): o gancho já exige `o.main`; só falta o assunto chegar nos fatos da voz.
- Alinhar a doc de retenção e corrigir `touchUser` (renovar o prazo quando a pessoa conversa) com teste. Separado em commit próprio.
- Ampliar `guardToolCall` além das 4 ferramentas (lista fechada com nível por ferramenta), em modo "observe" primeiro. **Fica para a Fase 1b se a Liz preferir isolar.**

## 7. Chaves novas (todas no cofre do painel, sem reinício no cérebro)
`YUI_VOZ_UNIFICADA` (padrão false), `YUI_VOZ_GOOGLE` (false), `YUI_VOZ_JANELA_S` (0), `YUI_VOZ_PRAZO_S` (8), `YUI_VOZ_TOOLS` já existe. A voz roda no bot: itens que o bot lê pedem reinício (aviso no painel, já implementado).

## 8. Testes (todos no CI, sem rede)
1. Matriz da política: tabela completa de combinações (inclui "entrou alguém no meio" e "falha de contagem → público").
2. Isolamento: turno de voz com outras pessoas não vê memória pessoal nem Google, mesmo com a chave ligada (mutação: remover a checagem de `humanosNaCall` deve quebrar o teste).
3. Identidade: falante vem do receiver, texto do STT que diz "sou o Braga" não muda a audiência.
4. Prazo: estouro do `deadlineAt` devolve a frase fixa e não chama a IA de novo.
5. Fila: voz passa à frente de texto ainda não iniciado; texto em execução não é cancelado.
6. Falsos negativos do gatilho: "ricardo"/"icaro"/"fale com o" nas respostas.
7. Chave desligada = comportamento idêntico ao de hoje (teste de equivalência sobre fixtures).
8. Registro da suíte (package.json, run-ci, README_TESTES, ENVIRONMENT, .env_example) como manda o teste de sincronia.

## 9. Implantação
1. Implementar desligado; suíte completa; parecer da Liz.
2. Publicar desligado (só código). Medir latência real com a chave desligada (instrumentação ativa).
3. Braga liga `YUI_VOZ_UNIFICADA` no painel, testa só ele sozinho na call, depois com mais uma pessoa (para ver a regra de rebaixo).
4. Rollback: desligar a chave (sem deploy).

## 10. Riscos
- Contagem de humanos errada (bot de música, usuário mutado) → decisão **conservadora**: qualquer humano além do dono, mesmo mutado/ensurdecido, rebaixa.
- Dono compartilhando tela/áudio com terceiros fora do Discord: não detectável; documentar ("voz privada" = só você na call, fones).
- Latência: mais contexto = mais lento; mitigado por teto de 4 turnos e perfil rápido.
- RAM: sem processo novo; custo é só o log de tempos e o contexto extra (KB).

## 11. Perguntas para a Liz
1. A matriz da seção 2 está certa? Falta algum recurso ou audiência (ex.: dono com um único convidado de confiança)?
2. A regra "qualquer humano além do dono rebaixa" é rígida demais?
3. Registro `politica.audiencia` sem texto basta para auditoria?
4. `guardToolCall` ampliado entra na Fase 1 ou na 1b?

## 11b. Parecer da Liz (25/11/2026) e ajustes incorporados
Parecer técnico **favorável com ajustes**; não redesenha a Fase 1; não autoriza implementação nem publicação (isso é do Braga).
Respostas: (1) matriz certa; convidado de confiança **adiado** (só dois níveis, privado e público; arquitetura preparada para `trusted_group` com permissões individuais no futuro). (2) regra rígida mantida. (3) auditoria precisa de mais metadados. (4) `guardToolCall`: bloqueio efetivo **na Fase 1** só para o que a voz privada liberar; endurecimento geral na 1b; modo observe não é proteção.

Ajustes a incorporar na implementação:
1. **Três conceitos separados no código:** identidade (quem fala), audiência (quem ouve), autorização (que recursos).
2. **Quatro regras extras:** contagem falhou → público; falante não confirmado → público; alguém entrou durante o turno → invalida o contexto privado do turno (não só tira mensagens); alguém saiu → só promove a privado no turno seguinte, após nova avaliação completa.
3. **Revalidar a audiência antes de cada passo sensível:** enviar contexto ao provedor, executar ferramenta, incorporar resultado externo, entregar a resposta.
4. **Ferramentas por voz privada:** deny by default no código que executa (ferramenta autorizada para a audiência, operação realmente só leitura, argumentos válidos, identidade/contexto ainda válidos, política ainda permite). Sem isso, `YUI_VOZ_TOOLS` não liga.
   - **Nota de 15/12/2026:** o dono ampliou a lista da voz privada para leitura + lembrete + mídia (antes era só leitura). Lista final: `gta_online`, `convert_currency`, `check_game_info`, `check_steam`, `search_game`, `check_pc_compatibility`; `listar_lembretes`, `criar_lembrete`, `get_current_music`; `search_and_download_music`, `download_audio`, `download_video`, `generate_image`. Segue de fora: `search_web`, `ia_automod`, `join_voice_call`, `leave_voice_call`, `radio_voice_stt`, `voice_tts`, `show_bot_menu`. A lista mora em `src/core/politicaAudiencia.js` (`ferramentasDaVoz`); exige também `YUI_VOICE_TOOLS=true`; o resultado vai por DM (arquivo com o teto de envio da DM) e não é falado.
5. **Auditoria `politica.audiencia`:** `turn_id`, `timestamp`, `interface`, `audience_level`, `speaker_verified`, `owner_present`, `human_count`, `directed`, `policy_version`, `downgrade_reason`, `resources_allowed`; sem nomes de convidados nem texto. Evento separado `politica.audiencia.bloqueio` para acesso negado. Gerado pelo código de autorização, nunca pela IA.
6. **Prazo de 8 s:** resposta que chega depois da frase fixa **não** é publicada. Medir separado: STT, espera na fila, montagem de contexto, provedor, ferramentas, TTS, entrega.
7. **SSRC:** testes para SSRC não associado, mudança de SSRC, reconexão, usuário entrando durante a fala, falha de identificação; qualquer inconsistência → público.
8. **Isolamento entre interfaces:** cada turno com contexto próprio, com origem e audiência; nenhum contexto privado reaproveitado por outro canal. Fio `dm:<dono>`: voz com etiqueta de origem, turno público nunca grava ali, mudança de audiência não reaproveita resposta privada anterior; definir o que acontece com o histórico ao fechar a janela de conversa contínua.
9. **Documentar:** "privado" = só um humano na call do Discord; não detecta transmissão externa, tela, gravação.
10. **Testes extras (8 → 16):** convidado entra durante geração (crítico); durante ferramenta (crítico); falha de SSRC (crítico); timeout seguido de resposta atrasada; convidado sai durante turno público; reutilização de contexto entre interfaces (crítico); reinício com fila de voz pendente; falha do OmniRoute; mais a equivalência de `YUI_VOZ_UNIFICADA=false` com o comportamento anterior e suíte de isolamento com cenários de concorrência antes de liberar a chave.
11. **Nova ordem:** (1) `touchUser` em commit próprio com testes; (2) `politicaAudiencia.js` puro e matriz; (3) integração com o receiver; (4) bloqueios efetivos (memória, Google, ferramentas); (5) fluxo de voz (fila, prazo, contexto, janela, gatilho); (6) auditoria e métricas; (7) suíte completa com concorrência; (8) publicar tudo desligado e provar equivalência; (9) testes controlados com Braga.
12. Streaming LLM→TTS segue adiado até haver medições.

### Decisões do Braga (25/11/2026)
- Direção e o desenho da Fase 1 aprovados; implementação autorizada na ordem do parecer da Liz (publicada DESLIGADA em bddee1a).
- **Fala privada por TTS em nuvem: ACEITO** ("Aceito nuvem"). O texto derivado de memória pessoal pode ir a Edge/Azure/OmniRoute, do mesmo jeito que o texto privado já vai a provedores de IA em nuvem. Mantido: a call é reconferida antes de cada frase.
- Ainda abertas: janela de conversa contínua (não implementada), Google por voz (gate pronto, desligado), DM aberta do dono e ligar a chave nos DOIS processos.

## 12. Perguntas para o Braga (depois do parecer)
1. Aceita "voz privada = só você na call"?
2. Quer a janela de conversa contínua (sem repetir "Yui") ou prefere manter a palavra de ativação sempre?
3. Google por voz (só agenda, resposta curta) liga ou fica de fora por enquanto?
