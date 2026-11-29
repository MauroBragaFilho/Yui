# Revisão de UX/UI do painel web da Yui: síntese

Revisão feita só por leitura, sem nenhuma edição nem commit. A base é o código em `D:/Projetos/Yui/.claude/worktrees/integra-7/apps/yui-app` e os quatro relatórios de área: base e navegação, Início/Status/Chat/Connect, Admin e as telas de Arquivos, Lembretes e Servidor. As regras vêm da skill ui-ux-pro-max (quick-reference e pro-rules).

---

## 1. Diagnóstico geral

1. **O que já está bem:** a base técnica é boa. O tema tem cores em variáveis (claro e escuro), espaçamento em múltiplos de 4, botões com 44px, contorno de foco, respeito a "reduzir movimento" e componentes prontos (StateView, PageHeader, SectionHeading, Chip).
2. **O maior problema é achar as coisas:** são 7 abas, 19 seções no Admin mostradas como uma parede de chips, e nomes repetidos (há duas "Memória", e "IA" aparece em dois lugares). Recarregar a página ou usar o "voltar" do navegador perde o lugar onde se estava.
3. **O que pede atenção aparece tarde ou aparece errado:** no Início, os Alertas ficam no fim da página. A frase do topo diz "ok" com um alerta vermelho logo abaixo. Algumas telas mostram verde sem ter lido nada (Status "Somente leitura", Cérebro "Normal").
4. **Ações perigosas são tratadas de forma desigual:** banir, apagar uma lembrança, recusar um plano e liberar a memória pessoal para uma IA de terceiros acontecem com um toque. Já ligar uma função inofensiva abre um diálogo do navegador. Muitos botões não mostram "salvando", e por isso um clique duplo envia o pedido duas vezes.
5. **Falta consistência visual:** existe uma escala tipográfica, mas nenhuma tela a usa (12 tamanhos de fonte escritos à mão). As bordas dos controles quase não aparecem (contraste 1,3:1, o mínimo é 3:1). Os avisos de sucesso e erro surgem longe da ação e têm um formato diferente em cada tela.

---

## 2. Os 10 problemas mais importantes

| # | Tela | Problema | Por que importa | Correção |
|---|---|---|---|---|
| 1 | Navegação (celular) — `src/tabs.ts`, `ui.tsx` | 7 abas na barra de baixo, cerca de 53px cada, rótulo de 11px | Toque errado e nomes cortados ("Lembretes", "Arquivos"). A regra é no máximo 5 | Barra com Início, Chat, Lembretes, Arquivos e **Mais**. "Mais" abre Minha memória, Sistema/Admin e Você |
| 2 | Admin — `AdminScreen.tsx` | 19 seções como chips empilhados acima do conteúdo. No celular são 2 níveis de chips | Empurra o conteúdo para baixo e cria uma segunda linguagem de navegação. Os grupos não são óbvios ("Configuração e chaves" está dentro de "IA e memória") | PC: subitens na barra lateral (ou uma coluna de cerca de 220px). Celular: lista agrupada no estilo "Ajustes", que leva a cada seção, com botão de voltar |
| 3 | Todas — `App.tsx` | A aba e a seção abertas só existem na memória do componente | Recarregar volta para Início/Geral. O "voltar" sai do painel. Não dá para mandar um link de "Admin > Logs" | Guardar a aba e a seção no endereço (`#/admin/logs`), com `pushState` e `popstate`. `onNavigate({tab, section})` permite que um alerta abra a seção certa |
| 4 | Início — `OverviewScreen.tsx`, `overviewLogic.ts` | Os Alertas vêm depois de Saúde, Live e 5 KPIs. O resumo ignora alertas "danger". Todo alerta leva ao Status | O dono rola a tela para descobrir que algo está errado, o topo diz que está tudo bem, e o atalho não resolve | Alertas logo abaixo da frase do topo, só quando existirem. O resumo passa a depender dos alertas, com 3 cores. Cada alerta ganha um destino próprio ("Resolver" leva ao Google, Lembretes ou Status) |
| 5 | Status e Início | "Somente leitura" fica verde sem nenhuma leitura. O "Cérebro" é sempre "Normal". "Nuvem" aparece em amarelo de aviso | Indicador que mente sobre segurança ou que alarma à toa | Três estados: **Sem leitura** (cinza), **ok** e **aviso**. O Cérebro passa a depender do diagnóstico. "Nuvem" e "Local" em cor neutra |
| 6 | Admin (Bloqueios, Memória), IA, Planos, Rádio | Banir, apagar uma lembrança, recusar um plano, "Permitir conversas pessoais" e "Tirar da call" acontecem num toque, com botão neutro (ghost) | Perda irreversível de dados, ou a memória pessoal enviada a terceiros por engano | Confirmação dizendo **o quê** e **a consequência** ("Bloquear ID 123?", "OmniRoute passará a receber sua memória"). Variante vermelha (`dangerOutline`) em toda ação destrutiva, separada dos controles comuns |
| 7 | Confirmações — `components/confirm.ts` | Na web, o `window.confirm` mostra só OK/Cancelar, fora do tema. Também aparece em mudanças inofensivas (funções do servidor) | O dono se acostuma a clicar em OK sem ler. Diálogo feio e sem o nome da ação | Um modal próprio com o tema: título, mensagem, "Cancelar" e o botão com o verbo ("Apagar", "Bloquear"). Tom perigo ou normal. Para mudanças leves, aplicar na hora e oferecer "Desfazer" por 5s |
| 8 | Configuração, AutoMod, Rádio, Tarefas, Resumo do dia | Botões e chips gravam sem "salvando" e sem bloquear: Pular duas vezes pula 2 faixas, o resumo do dia é enviado 2 vezes. "Salvo." fica na tela para sempre | Ações duplicadas e falsa sensação de que acabou de salvar | Estado `busy` por item: botão em carregamento e desabilitado. Ignorar o toque no chip já marcado. A mensagem de sucesso some em cerca de 6s, a de erro fica |
| 9 | Arquivos, Lembretes, Servidor, Live, Rádio, Logs | Os avisos de sucesso e erro aparecem no topo ou no fim da página, longe da linha clicada, com 4 formatos diferentes e sem aviso para leitor de tela. A lista some e volta a cada recarga | O dono não vê o resultado do que fez, e a rolagem salta | Um componente `<Feedback>` (ícone e texto, aria-live) **perto da ação**, ou um toast fixo embaixo. Recarga silenciosa que mantém a lista na tela. Spinner grande só quando não há dados |
| 10 | Arquivos e Lembretes — `FilesScreen.tsx`, `RemindersScreen.tsx` | No celular sobram cerca de 100px para o nome do arquivo (cortado, sem tooltip). Não há seleção em lote (apagar 20 episódios custa 60 cliques). Cada lembrete mostra 4 ou 5 botões | As duas telas de uso diário viram uma parede de botões | Arquivos: no celular, o tamanho e a data vão para uma 2ª linha e o nome pode usar 2 linhas. Modo "Selecionar" com barra de ações e "Esvaziar lixeira". Lembretes: só o texto e o horário, com as ações (Adiar, Apagar) num menu "mais" |

**Logo depois desses (próxima leva):** bordas de controles com contraste baixo (ver a seção 4). No celular não há tema nem perfil. Os seletores de canal e cargo usam rolagem dentro de rolagem e cortam em 80 cargos sem avisar (fazer um `SearchablePicker` com filtro). "Nova conversa" do Chat apaga sem confirmar. Faltam rótulos acessíveis nos campos (Connect, Chat, Lembretes, YouTube/Twitch). Os textos de ajuda são longos e técnicos (`.env`, `MEMORY_RETENTION_DAYS`, "descansos") e se contradizem sobre onde ficam as chaves de IA. "Bans", "Bloqueios" e "banimento" se misturam. Os pontos de quebra não batem (600, 700 e 900px).

---

## 3. Proposta de navegação

**Barra lateral (PC), dois blocos com título pequeno:**

- **Uso diário**
  - Início (resumo e alertas no topo)
  - Chat
  - Lembretes
  - Arquivos (BDS)
  - Minha memória (hoje é a aba "Memória")
- **Sistema** (os subitens abrem embaixo, no lugar da parede de chips)
  - **Discord**: Servidores (com o AutoMod), Bloqueios, Rádio, Yui na live, GTA, Monitores
  - **Assistente**: Objetivos e tarefas, Planos e avisos, Projetos e decisões, Listas, Skills
  - **IA e memória**: IA e modelos (junta "IA" com o grupo Inteligência da configuração), Memória das pessoas
  - **Configuração**: Configuração e chaves, Integrações (Google, YouTube), Ferramentas do computador
  - **Registros**: Auditoria, Logs
- **Você** (no rodapé da barra lateral e também no "Mais" do celular): status do serviço e diagnóstico (hoje é a aba Status, junto com "Admin > Geral" e "Reiniciar a Yui"), perfil, tema (Escuro, Claro, Automático) e Sair.

**Celular:** a barra de baixo fica com **Início · Chat · Lembretes · Arquivos · Mais**. "Mais" abre uma lista agrupada (Minha memória, os grupos do Sistema e Você), e cada seção abre com um botão de voltar no cabeçalho e o caminho ("Sistema › Logs") como subtítulo.

**Regras:**

- Todo nome é único. "Memória" vira "Minha memória" e "Memória das pessoas", e "Bloqueios" vale em todo lugar.
- A seção aberta fica no endereço (`#/sistema/logs`).
- Um único ponto de quebra em dois degraus: compacto abaixo de 600px, médio de 600 a 900px (barra lateral recolhida, só ícones, com tooltip) e largo acima de 900px.
- A barra recolhida ganha um botão "Expandir menu" explícito.

---

## 4. Direção visual (escuro e roxo, sem trocar a identidade)

**Cores (tokens em `theme.ts` e `web.ts`):**

- Manter o fundo escuro atual e o roxo `#8a3fe6` só para **preenchimentos** (botão primário, indicador da aba ativa).
- Texto e ícones roxos usam `accentText` (`#c9a0ff`, contraste de 8,5:1), inclusive o ícone ativo da barra de baixo, que hoje usa o roxo escuro (3,4:1).
- Novo `--line-strong`: cerca de `#4a4a55` no escuro e `#8e8e99` no claro (cerca de 3:1) para inputs, chips, botões ghost e hover. O `--line` atual fica só para divisórias.
- Hover da navegação: fundo `surfaceAlt` em vez de uma borda invisível.
- Tokens novos: `--danger-fg`, `--disabled-bg` e `--disabled-fg`. Nada de `#ffffff` fixo.
- As cores de estado ganham **significado fixo**: verde = confirmado, amarelo = precisa de atenção, vermelho = ação ou falha, cinza = sem leitura ou neutro. Nunca usar amarelo para um modo normal.

**Tipografia:**

- Usar a escala `type` que já existe em tudo: screen, section, body 14/20, label, caption 13.
- Acabar com 15, 17 e 18 e com os títulos de seção locais: tudo passa por `SectionHeading`.
- Campos de texto com fonte 16, para o iOS não dar zoom.
- Textos de ajuda com no máximo uma linha. O detalhe técnico vai para um "Detalhes técnicos" recolhível ou para um ícone de informação.
- Números de tamanho e hora com `tabular-nums`.

**Componentes (em `ui.tsx`, para todas as telas reaproveitarem):**

- `ConfirmDialog`: modal com o tema, botão com verbo e tom perigo ou normal.
- `Feedback` e toast: ícone e texto, aria-live, some sozinho em caso de sucesso.
- `TextField`: rótulo ligado ao campo, ajuda, erro embaixo do campo, 44px de altura, raio md.
- `Chip` com `disabled` e `loading`. Apagar as cópias locais no Admin e no AutoMod.
- `Tabs`: as abas sublinhadas do editor de servidor, extraídas e reaproveitadas.
- `SearchablePicker`: canal e cargo, com filtro e sem rolagem aninhada.
- `Button`: os estados ghost, disabled e danger visualmente distintos. Toda ação destrutiva usa `dangerOutline`.
- Um raio só (md) e a remoção de aliases mortos (`radius.lg`, `userBubble`, `yuiBubble`).
- Barra de baixo com `env(safe-area-inset-bottom)` e `viewport-fit=cover`.
- Navegação com `role="navigation"` e `aria-current="page"`.

---

## 5. Plano em 3 etapas pequenas (cada uma publicável sozinha)

**Etapa 1: Verdade e segurança (sem mudar layout nem navegação)**

- Status e Início: estados de três vias ("Sem leitura"), Cérebro ligado ao diagnóstico, "Nuvem" neutra, resumo do topo calculado a partir dos alertas, Alertas subindo para o topo.
- Confirmação com o verbo e a consequência em: Banir, Apagar lembrança, Recusar plano, Permitir conversas pessoais, Nova conversa (Chat) e Tirar da call. Ações destrutivas em `dangerOutline`.
- `busy` e `loading` em Pular/Pausar (Rádio e Tarefas), Resumo do dia, chips da Configuração e do AutoMod e Ligar/Desligar provedor.
- Risco baixo: só lógica de estado e variantes de botão que já existem. Dá para testar com `--fake`.

**Etapa 2: Base visual consistente**

- Tokens `--line-strong`, danger/disabled, ícone ativo com `accentText` e safe area na barra de baixo.
- Ligar `type.*` em `ui.tsx` e trocar os títulos locais por `SectionHeading`.
- Criar `ConfirmDialog`, `Feedback`/toast, `TextField` e `Chip` com disabled, e aplicá-los nas telas (sem mudar a ordem das seções).
- Rótulos acessíveis nos campos. Recarga silenciosa (sem spinner piscando nem lista sumindo).
- Risco baixo a médio: muitos arquivos, mas mudança visual previsível. Conferir no celular e no PC, nos temas claro e escuro.

**Etapa 3: Navegação nova**

- Endereço na URL (`#/aba/seção`), com voltar e recarregar funcionando. `onNavigate({tab, section})` com o destino de cada alerta.
- Barra de baixo com 5 itens e "Mais". Barra lateral com "Uso diário" e "Sistema" e os subitens do Admin no lugar dos chips. Lista agrupada no celular.
- Renomeações (Minha memória / Memória das pessoas, Bloqueios, IA e modelos) e a tela "Você" com tema, perfil, diagnóstico e Sair.
- Ponto de quebra único com `useLayout()`.
- Pode ser dividida em 3a (URL e renomeações) e 3b (layout da navegação), se a Liz preferir passos menores.
- As melhorias específicas de Arquivos (seleção em lote, segunda linha no celular, FlatList), de Lembretes (menu de ações) e do `SearchablePicker` entram como uma etapa 4 opcional, depois que a navegação estabilizar.

**Pontos para a Liz decidir (não críticos):**

- Nome do bloco: "Sistema" ou "Admin".
- Se "Projetos e decisões", "Listas" e "Skills" ficam no grupo Assistente ou em Minha memória.
- Toast global ou feedback na própria linha como padrão.
- Desfazer de 5s ou confirmação nas mudanças leves.

**Ponto crítico para o Braga:** confirmar a nova ordem das abas e a fusão de "Status" e "Admin > Geral" na tela "Você".

---

**Arquivos principais citados** (todos em `D:/Projetos/Yui/.claude/worktrees/integra-7/apps/yui-app/`):
- `src/tabs.ts`, `src/theme.ts`, `src/web.ts`, `App.tsx`
- `src/components/Shell.tsx`, `src/components/ui.tsx`, `src/components/confirm.ts`, `src/components/ChannelPicker.tsx`
- `src/screens/AdminScreen.tsx` (grupos nas linhas 44-76), `AdminConfig.tsx`, `AdminAi.tsx`, `AdminOps.tsx`, `AdminPlanos.tsx`, `AdminGuild.tsx`, `AdminGuildExtras.tsx`, `AdminTarefas.tsx`
- `src/screens/OverviewScreen.tsx`, `src/overviewLogic.ts`, `StatusScreen.tsx`, `ConnectScreen.tsx`, `ChatScreen.tsx`, `FilesScreen.tsx`, `RemindersScreen.tsx`
- `src/guildLogic.ts`