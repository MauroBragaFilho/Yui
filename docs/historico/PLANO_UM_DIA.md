# Plano de um dia: tudo o que a Liz pediu, por ordem de importância

Escrito em 22/11/2026. Junta o plano da semana, a especificação "YUI — Especificação de Evolução para Assistente Pessoal" e todos os pareceres da Liz (19 a 22/11). O dia tem **um único deploy** (fim da tarde), para caber suíte, CI, parecer da Liz e o seu OK.

**Escala de importância:** **P0** = sem isso a Yui quebra ou perde função; **P1** = corrige o que você usa todo dia; **P2** = base da Yui Personal AI; **P3** = só documento hoje; **Fora** = não cabe ou precisa de decisão sua.

## Ordem do dia

| Hora | Prioridade | Item | O que exatamente | Pronto quando |
|---|---|---|---|---|
| 08h00 | **P0** | Estabilidade | ler por SSH as madrugadas de 21, 22 e 23/11 (`supervisor.log`, "Estou no ar", RAM, paginação, vigia), com os horários de cada mudança (Reddit off 21/11 09h41; hora corrigida 22/11 13h19) | causa confirmada ou descartada, por escrito |
| — | **Braga** | Google (segue em Testando) | **decisão do Braga em 22/11: ele mesmo faz a reautorização depois; a Alice não mexe nisso hoje**. Lembrete: o token atual vence por volta de 26/11 | — |
| 08h45 | **P0** | Segurança urgente | ACL de `C:\Yui\secrets` (backup da ACL, fechar a herança) e permissão do `.env` | só SISTEMA e Administradores |
| 09h00 | **P1** | Painel: cadastro de chaves e contas (base do rodízio da Leda) | **decisão do Braga em 22/11: deixar o código pronto para ele mesmo adicionar as chaves do AI Studio e conectar contas pelo painel web, depois**. Regras da Liz para o painel: chave guardada só no servidor, com permissão restrita; a tela só **grava** e mostra o estado (configurada, válida, com cota esgotada, erro), **nunca devolve a chave**; só o dono; escrita atômica com backup e auditoria sem o segredo; mudança que exige reinício fica pendente até confirmação. O rodízio usa as chaves cadastradas (tenta a próxima no 429 antes de trocar de voz). Desligado por chave até o Braga cadastrar | testes: cadastrar, listar sem expor, apagar, rodízio no 429 com chaves falsas |
| 09h30 | **P1** | 429 sem cascata (troca de voz mantida) | **decisão do Braga em 22/11: manter a troca de voz** (Leda → Edge → voz do Windows) em vez da voz fixa que a Liz sugeriu; o ajuste é só no 429: com o rodízio de chaves ele tenta a próxima chave da Leda antes de trocar de voz, e nunca entra em tentativas sem fim | testes do 429 com e sem chave livre |
| 10h30 | **P1** | Recusa genérica (C1) | achar no log (`modelo_reportado`) o modelo que recusou o Cayo Perico; tirá-lo da reserva das conversas ou refazer com outro, sem retentativa indiscriminada | pergunta de GTA respondida |
| 11h00 | **P1** | GTA na call (C2) | o conhecimento de GTA do `/yui` também na menção e na voz, só quando o assunto for GTA | resposta com dado real por voz |
| 11h30 | **P2** | Fase 0: auditoria consolidada (só documento) | subagentes em paralelo, um por área; tabela "implementado / publicado / ligado / testado / usado"; fluxos de texto e voz; causa da falta de contexto na voz; Unified Conversation Engine **sobre o cérebro atual**; Skill Engine **a partir do carregador da etapa 14**; OpenClaudia, OpenAgent e Assistente IA Pessoal como referência; riscos e custo de RAM | `docs/relatorios/AUDITORIA_FASE0_YUI_PERSONAL_AI.md` |
| 13h30 | **P2** | Fase 1 mínima: texto e voz com um cérebro só | a voz passa pelo mesmo turno do cérebro (histórico, memória, ferramentas), resposta curta para falar; **desligada por chave** | teste: assunto começado na voz continua no texto |
| 15h00 | **P1** | Teste `ownerlock` | corrigir a corrida de tempo do teste, sem mascarar com novas tentativas | 3 suítes seguidas sem o flake |
| 15h30 | — | **Lote do dia** | suíte completa no hash final → relatório único à Liz → seu OK → push → CI → atualizador | Yui saudável na versão nova |
| 17h00 | **P1** | Ligar o que foi aprovado | 429, C1, C2 (o rodízio fica pronto, desligado até haver chaves) (com seu OK, um por vez) | call de teste com você |
| 17h30 | **P3** | Documentos de desenho para a Liz | **anti-eco (B4)**: manter bloqueio de "repita" e eco quase integral, liberar repetir o assunto; **criar eventos no Google (E1)** com todas as garantias dela; **OmniRoute (D2)**: medir antes de mexer no heap | três propostas enviadas à Liz |
| 18h00 | **P3** | Fechamento | memória do projeto, plano da semana seguinte (Fases 2 a 7), relatório final a você e à Liz | — |

## Garantias da Liz que valem em tudo o que for feito hoje

- Código entra **desligado por chave**, com teste, suíte completa no hash final e parecer dela; o **parecer dela não substitui o seu OK** para push, `.env`, reinício do OmniRoute e credenciais.
- **Uma mudança de produção por vez** e com horário anotado, para separar efeitos.
- Na auditoria, **não tratar como ausente o que só está desligado**.
- **Um cérebro só**: nada de segundo cérebro para a voz.
- Skill só aciona **código da própria Yui**, versionado no repositório; nada baixado ou instalado de fora.
- Áudio e dados pessoais só em memória, sem log de conteúdo.
- Reddit desligado: o diagnóstico mostra o estado, o log registra em nível info, sem alertas repetidos.
- Fallback de IA por provedor: sem tentativas ilimitadas.

## Garantias do E1 (criar eventos), para quando for implementado

Só você, no privado; confirmação por evento mostrando título, data, horário, fuso `America/Cuiaba` e calendário; confirmação de uso único que expira; calendário fixo; sem convidados, notificações externas, recorrência, edição ou exclusão; no máximo 3 por dia e um por confirmação, com limite que sobrevive a reinício; sem duplicar em timeout; auditoria; testes com Google falso. O escopo do Google também permitiria editar e apagar, então o bloqueio fica no código, com testes.

## Fora do dia (e por quê)

| Item | Motivo |
|---|---|
| Fases 2 a 7 da Yui Personal AI (Agent Core, memória pessoal, skills, proatividade, dispositivos, ecossistema) | dependem da auditoria aprovada pela Liz; vão para a semana seguinte, uma fase por lote |
| Criar eventos no Google (E1) | a Liz mandou esperar a renovação do token e rever as garantias; hoje só o desenho |
| Anti-eco (B4) | só depois do desenho aprovado pela Liz |
| Mexer no heap do OmniRoute | a Liz mandou medir antes (uma ou duas madrugadas) |
| Publicar o app do Google | decisão sua: fica em Testando por enquanto |
| Chave do Azure | depende de você conferir a chave |
| Janela de 20 ms de silêncio no áudio (B5) | baixa prioridade; registrar a origem antes de mexer |
| Painel web, monitores, skills extras, app Android | só especificação |
| Executar comandos no computador | fora até decisão expressa sua |
| Voz local no Neon | pausada por você |

## O que eu preciso de você no dia

1. Nada de Google nem de chaves hoje: você reautoriza o Google e cadastra as chaves pelo painel quando quiser (o token atual vence por volta de 26/11).
2. **15h30**: OK para o push do lote.
3. **17h00**: OK para ligar cada função e 15 minutos de call de teste.
Decisão já tomada: **sem voz fixa**; a troca de voz na falha continua (22/11).
