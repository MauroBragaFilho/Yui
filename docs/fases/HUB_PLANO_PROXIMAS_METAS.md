Texto para colar no projeto "Yui" do Braga AI Hub (memória: Histórico de alterações; e uma tarefa por fase em Tarefas). Fonte completa: `docs/historico/PLANO_IMPLEMENTACAO_PROXIMAS_METAS.md` no repositório da Yui.

## Histórico de alterações

2026-11-20 — Plano das próximas metas (semana de 23/11)
- Estado: Deploy 2 (`81c2d10`) no ar no notebook, com fuso de Cuiabá, Google Agenda e Tarefas (somente leitura), aquecimento da voz, pesquisa direta (`all`) e vigia do OmniRoute. Estilo da voz em `nenhum` (a Leda lia a instrução de estilo em voz alta).
- Plano de implementação em 5 fases, uma por branch, sem push em `main` (push em `main` = deploy): A Google, B Voz, C IA e persona na call, D Segurança e operação (só a Alice, no notebook), E Funcionalidades novas.
- Decisão: publicar o projeto Google atual (token em modo Testando expira ~26/11); o Braga publica no console e baixa o JSON do cliente, a Alice reautoriza.
- Achados do dia: anti-eco da voz calando respostas que repetem o assunto; recusa genérica de um modelo atrás do OmniRoute ("não posso ajudar com isso" no Cayo Perico); 429 do OmniRoute derrubando a Leda para a Edge; pasta `C:\Yui\secrets` com herança de permissões ampla.

## Tarefas sugeridas (uma por fase; instrução comum: ler `docs/historico/PLANO_IMPLEMENTACAO_PROXIMAS_METAS.md` inteiro, seção 0 primeiro; branch a partir de `origin/main`; testes; sem push em `main`)

1. Fase A — Respostas do Google: continuação do pedido, mensagens por situação, o modelo não afirma agenda sem consultar, aniversários por consulta direta (sem novo escopo), lembretes em lista.
2. Fase C — IA e persona na call: recusa genérica do modelo, contexto de GTA na menção e na call, registrar o modelo que respondeu.
3. Fase B — Voz: estilo em campo próprio, suavização do fim da fala, 429 do OmniRoute, anti-eco (só com a Liz), clipping.
4. Fase D — Segurança e operação (somente a Alice, com autorização do Braga): ACL de secrets, OmniRoute, testes instáveis do CI, token do Google, Azure.
5. Fase E — Funcionalidades novas (depois da A): criar eventos no Google (avaliação da Liz antes), painel (só especificação), monitores, skills, IA local, app Android.
