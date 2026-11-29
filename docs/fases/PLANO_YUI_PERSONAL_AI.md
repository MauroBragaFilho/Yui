# Plano completo: da Yui de hoje à Yui Personal AI

Escrito em 22/11/2026 a partir da conversa com a Liz ("Analisar repositório para Yui") e da documentação de `docs/historico/PLANO_IMPLEMENTACAO_PROXIMAS_METAS.md`. Feito para andar rápido sem quebrar a produção (notebook ASUS X450LD, Windows 10, 4 GB, HDD).

## Regras que valem para tudo (para não perder tempo depois)

1. **Um passo de cada vez no notebook**: nunca duas mudanças de produção no mesmo dia, para saber o que resolveu o quê.
2. **Código**: entra desligado por chave, com teste, suíte completa no hash final, parecer da Liz e **autorização do Braga** para o push. `.env`, reinício do OmniRoute e credenciais só com "sim" expresso.
3. **Lote por semana**: juntar itens pequenos num único deploy (uma suíte, um CI, um reinício), em vez de publicar um por um.
4. **Antes de criar, reaproveitar**: a Yui já tem cérebro separado, memória, lembretes, Google, skills (desligado), proatividade (desligada), app Android e painel. Cada fase começa pelo que existe.
5. **Leve**: nada de serviço pesado rodando o tempo todo; módulos sob demanda.

## Semana 1 (23 a 29/11): estabilizar e entender

| Dia | O quê | Como | Pronto quando | Quem |
|---|---|---|---|---|
| Seg | **Estabilidade** | ler por SSH o `supervisor.log`, os avisos "Estou no ar", RAM, paginação e o vigia de cada madrugada (21, 22, 23/11) | 3 noites sem religação do bot, ou causa nova identificada | Alice |
| Seg | **Google: continua em Testando** (decisão do Braga em 22/11: a publicação fica para depois) | o token expira a cada 7 dias: o atual vence por volta de 26/11. Antes disso, reautorizar (Braga autoriza no navegador, 5 min; Alice roda `scripts/google-autorizar.mjs`, copia o token com hash e confere os escopos) e repetir a cada 7 dias até a publicação | Agenda e Tarefas sem interrupção | Braga 5 min + Alice |
| Ter | **Cota da Leda: rodízio de chaves** (decisão do Braga em 22/11) | o Braga cria chaves do Google AI Studio e me passa por um canal seguro (nunca no chat do Discord); Alice cadastra no OmniRoute como contas do mesmo provedor para ele alternar quando uma devolver 429, com backup da config, sem tocar nas chaves atuais; atenção às regras de uso do Google para não violar os termos do plano gratuito | a Leda fala sem 429 numa call de teste; log do OmniRoute mostra a troca de conta | Braga (chaves) + Alice |
| Ter | **Voz fixa + 429** | implementar a regra da Liz: voz e provedor fixos na sessão; se falhar, avisa e responde por texto; 429 não dispara tentativas em cadeia | teste dos dois lados; desligado por chave até o OK | Alice |
| Qua | **Recusa genérica (C1)** | ler no log `modelo_reportado` qual modelo recusou; tirá-lo da reserva das conversas ou refazer com outro modelo quando a resposta for recusa curta a pergunta de jogo | Cayo Perico respondido | Alice |
| Qua | **GTA na call (C2)** | injetar o conhecimento de GTA (como no `/yui`) na menção e na voz, só quando o assunto for GTA | pergunta de GTA por voz com dado real | Alice (ou Antigravity) |
| Qua | **Anti-eco (B4)** | desenho para a Liz: manter bloqueio de "repita" e de eco quase integral; liberar resposta que só repete o assunto | parecer da Liz | Alice + Liz |
| Qui | **Segurança** | ACL de `C:\Yui\secrets` (com backup), aperto do `.env`, chave do Azure com o Braga, `ownerlock` (corrida de tempo no teste) | sem herança aberta; CI sem o flake | Alice, com OK do Braga |
| Qui | **Deploy do lote** | voz fixa, C1, C2 e o que estiver aprovado, num deploy só | CI verde, atualizador ok | Alice, com OK do Braga |
| Qui a Dom | **Fase 0: auditoria** (só documentação) | ver abaixo | documento entregue à Liz | Alice |

### Fase 0: o que a auditoria entrega (um documento só, `docs/relatorios/AUDITORIA_FASE0_YUI_PERSONAL_AI.md`)

1. **A Yui real**: para cada capacidade da visão, se está implementada, publicada, ligada, testada e **usada de fato** (tabela única).
2. **Fluxo de texto** e **fluxo de voz**, arquivo por arquivo (`voiceHandler.js`, `sttService.js`, `cerebro/conversa.js`, `services/tts/`).
3. **Por que a voz não tem o contexto do texto** (persona de voz separada, sem ferramentas, sem histórico compartilhado: confirmar no código).
4. **Unified Conversation Engine** sobre o cérebro atual: o que muda, em quais arquivos, quanto pesa na RAM.
5. **Skill Engine**: partindo do carregador da etapa 14; o que aproveitar do OpenClaudia, do OpenAgent e do Assistente IA Pessoal.
6. **Riscos, custo de RAM/CPU e roadmap** em entregas pequenas e testáveis.

**Como fazer rápido**: subagentes de leitura em paralelo (um por área: voz, texto/cérebro, memória, skills/ferramentas, proatividade), cada um devolvendo só a tabela da sua área; a Alice junta e revisa.

## Semanas 2 a 6: a Yui Personal AI (cada fase só começa com a aprovação da anterior pela Liz e pelo Braga)

| Semana | Fase | Entrega prática | Pronto quando |
|---|---|---|---|
| 2 | **1. Texto e voz com um cérebro só** | a voz passa a usar o mesmo turno do cérebro (histórico, memória e ferramentas), mantendo resposta curta e rápida para falar | pergunta por voz continua no texto e vice-versa, sem repetir o assunto |
| 3 | **2. Agent Core** | laço "planejar → executar ferramenta → verificar" no cérebro, com limite de passos e de tempo, e retomada após reinício | pedido de várias etapas concluído e conferido |
| 3 | **3. Memória pessoal** | perfil, preferências e projetos do dono; outros usuários por 30 dias; busca da memória relevante por assunto | a Yui lembra de projeto e preferência sem ser lembrada |
| 4 | **4. Skills e ferramentas** | ligar o carregador existente para o dono; primeiras skills: tarefas, planejador semanal, lembretes, pesquisa, mensagens no Discord; criar eventos no Google (com as garantias da Liz) | "organize minha semana" funcionando por texto e voz |
| 5 | **5. Proatividade** | resumo diário, alertas de compromisso e de problemas (monitores já existem desligados), sempre com permissão | aviso útil sem pedido, sem spam |
| 6 | **6. Controle de dispositivos** | só leitura primeiro (estado do PC, diagnóstico); ações com aprovação vinculada ao pedido | diagnóstico do Neon pelo Discord |
| depois | **7. Ecossistema** | o mesmo contexto no painel web e no app Android | conversa começada no Discord continua no app |
| depois | **8. Percepção** | entender imagens e telas | — |
| pausado | Voz local no Neon | retomar só se o Braga decidir | — |

## Versão comprimida: tudo nesta semana (23 a 29/11), pedido do Braga em 22/11

Cada fase entra como **versão mínima funcional (MVP)**, desligada por chave, num **lote de deploy por dia ímpar** (seg, qua, sex), com suíte completa, parecer da Liz por lote e autorização do Braga. O que não couber vira a próxima melhoria da mesma fase, não uma fase nova.

| Dia | Manhã (decisões e produção) | Tarde e noite (código, MVP) | Deploy |
|---|---|---|---|
| **Seg 23** | madrugadas; reautorizar o Google (segue em Testando, token vence ~26/11); o Braga gera as chaves extras da Leda | **Fase 0 relâmpago** (auditoria em 1 dia, com subagentes em paralelo); voz fixa + 429; C1 (modelo que recusa) | lote 1: voz fixa, 429, C1 |
| **Ter 24** | parecer da Liz sobre a Fase 0 | **Fase 1: texto e voz com o mesmo cérebro** (a voz usa o turno do cérebro com histórico, memória e ferramentas, mantendo resposta curta); C2 (GTA na call) | — |
| **Qua 25** | teste de voz em call com o Braga | **Fase 2 e 3 MVP**: laço planejar-executar-verificar (até 3 passos, com tempo limite) e memória pessoal por assunto (perfil, preferências, projetos) | lote 2: Fase 1, C2, Fases 2 e 3 desligadas |
| **Qui 26** | ligar a Fase 1 para o dono (com OK) | **Fase 4 MVP**: ligar o carregador de skills existente para o dono + 3 skills (tarefas, planejador semanal, pesquisa); segurança (secrets, `.env`, Azure, `ownerlock`) | — |
| **Sex 27** | ligar Fases 2 e 3 para o dono (com OK) | **Fase 5 MVP**: proatividade com o que já existe desligado (resumo diário, alertas de compromisso, monitores), sempre com permissão; anti-eco (B4) se a Liz aprovar | lote 3: Fase 4, segurança, Fase 5 desligada |
| **Sáb 28** | ligar skills para o dono (com OK) | **Fase 6 MVP só leitura**: estado e diagnóstico do PC/notebook pelo Discord, sem nenhuma ação | — |
| **Dom 29** | revisão da semana com o Braga e a Liz | correções; **Fase 7 só especificação** (painel e Android com o mesmo contexto); criar eventos no Google só se as garantias da Liz estiverem prontas | lote 4: correções e Fase 6 |

**Fica de fora desta semana, de propósito:** ações reais no computador (Fase 6 além de leitura), percepção de imagem (Fase 8), voz local (pausada) e o app/painel completos (Fase 7 só no papel).
**Riscos de comprimir:** pouco tempo de observação entre um lote e outro no notebook de 4 GB; se uma madrugada cair, o lote seguinte espera até achar a causa.

## O que acelera de verdade

- **Pré-requisitos da semana**: reautorizar o Google antes de 26/11 (o app segue em Testando, então repetir a cada 7 dias) e as chaves extras do AI Studio para o rodízio da Leda.
- **Decisões já tomadas (22/11)**: Google fica em Testando por enquanto; Leda com rodízio de chaves. Voz fixa: o Braga decidiu NÃO adotar (mantém a troca Leda → Edge → Windows na falha).
- **Antigravity**: só itens pequenos e isolados (C2, testes), um por vez, sem push.
- **Liz**: um relatório por lote, não por item.
