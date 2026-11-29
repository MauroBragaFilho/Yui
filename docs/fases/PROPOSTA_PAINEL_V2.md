# Painel v2: proposta de reorganização (29/11/2026)

Esta proposta junta duas fontes:
- a revisão técnica de UI/UX (skill ui-ux-pro-max, 4 revisores lendo o código de `apps/yui-app`, mais a navegação real no PC com 1440px e no celular com 375px);
- o parecer da Liz.

O detalhe técnico completo está em `docs/relatorios/REVISAO_UI_PAINEL_2026-11-29.md`.

## Diagnóstico em uma frase

O painel cresceu acompanhando o código, não a forma como o dono pensa. A base técnica é boa: tem tokens de cor, tema claro e escuro, foco visível e botões de 44px. Os problemas estão em três frentes:
- achar as coisas: 7 abas, 19 seções no Admin e nomes repetidos;
- dizer a verdade: indicadores ficam verdes sem leitura, e os alertas aparecem só no fim da página;
- consistência: 12 tamanhos de fonte e bordas quase invisíveis.

## Onde a revisão técnica e a Liz concordam

- O problema principal é a **organização**, não a cor.
- A **Memória** aparece em dois lugares e precisa ficar em um só.
- O **Status** deixa de ser uma aba separada.
- As **19 pílulas do Admin** dão lugar a uma navegação lateral no PC e a uma lista expansível no celular.
- O celular fica com **no máximo 5 destinos** na barra de baixo.
- O **Início ou Central** mostra primeiro o estado e os alertas, e só depois os números.
- A **configuração** é separada por nível de uso e tem busca.
- Precisa de **confirmação de verdade** em ações perigosas e de feedback de "salvando".
- **Carregar leve**: o servidor tem 4 GB de RAM. A ideia é uma API de resumo, esqueletos no lugar de spinners de tela cheia, e nada de consulta repetida o tempo todo.
- O bug da **tela de configuração em branco ao rolar** precisa ter a causa encontrada antes de ser corrigido.
- **Não mexer** em APIs, permissões nem contratos. O painel é só a camada de apresentação.

## Navegação proposta (da Liz, ajustada à revisão)

| Área | O que entra |
|---|---|
| **Central** | Estado da Yui, "o que precisa de você" (aprovações e pendências), alertas, atividade recente, números do dia e, no detalhe, a saúde do computador e o diagnóstico (o antigo Status) |
| **Conversas** | Chat com a Yui e histórico |
| **Conhecimento** | Minha memória, Arquivos (BDS), Projetos e decisões, Listas |
| **Organização** | Lembretes, Objetivos e tarefas, Planos e avisos |
| **Administração** | Operação (Servidores, Bloqueios, Rádio, GTA, Live, Monitores) · Inteligência (IA e modelos, Voz, Skills) · Integrações (Google, YouTube) · Segurança (Ferramentas do computador, Auditoria, Logs) · Configuração (por níveis) · Você (perfil, tema, Sair) |

- **PC:** uma barra lateral com as 5 áreas. A Administração ganha subnavegação própria, numa coluna, no lugar das pílulas.
- **Celular:** a barra de baixo fica com Central, Conversas, Conhecimento e Organização. A Administração vai para o menu do perfil. Um botão discreto para falar com a Yui fica disponível em qualquer tela.
- A tela aberta passa a ficar **no endereço** (`#/admin/logs`). Assim, voltar e recarregar funcionam, e cada alerta abre a seção certa.

## Configuração em três níveis (da Liz)

1. **Do dia a dia:** ligar e desligar funções e escolher provedores, com texto humano.
2. **Avançado:** limites, prazos e fallback.
3. **Técnico:** as chaves `YUI_*` em valor bruto.

Cada item mostra:
- o valor atual e o valor padrão;
- se pede reinício e se está protegido;
- o histórico de mudanças e o botão para restaurar o padrão.

Nenhum segredo é exposto. As chaves protegidas continuam exigindo autorização.

## Identidade "Jarvis/Cortana" sem virar enfeite (da Liz)

- **Presença da Yui:** um elemento circular roxo que mostra o estado (aguardando, pensando, executando, aguardando autorização). Ele muda de estado, mas não fica em animação permanente.
- **A Yui explica com a própria voz:** "Estou verificando a conexão com o Discord", "Preciso da sua autorização".
- **Centro de notificações** separado em informação, alerta, problema e decisão pendente.
- **Linha do tempo** do que a Yui investigou, fez e deixou pendente.
- **Caixa de comando global**, que passa pelas mesmas permissões de sempre.

## Etapas (cada uma pode ser publicada sozinha, com a suíte completa e revisão da Liz)

0. **Inventário e bug:** mapear as 19 seções e as chaves para o novo lugar de cada uma, sem perder função. Achar a causa da tela em branco ao rolar.
1. **Verdade e segurança** (sem mudar o layout):
   - estados com três valores: sem leitura, ok e aviso;
   - alertas no topo;
   - confirmação com verbo e consequência para banir, apagar, recusar plano, liberar memória para terceiros e "Nova conversa";
   - "salvando" e bloqueio de clique duplo.
2. **Base visual:**
   - bordas legíveis, com contraste de 3:1;
   - uma escala de fonte só;
   - componentes únicos: diálogo de confirmação, aviso de resultado, campo de texto e chip;
   - rótulos acessíveis;
   - recarga sem a lista piscar.
3. **Navegação nova:** as 5 áreas, o endereço na URL, a barra do celular com 4 destinos mais o perfil, e as renomeações.
4. **Central nova e presença da Yui**, com uma API de resumo leve.
5. **Configuração por níveis**, com busca, histórico e restauração do padrão.
6. **Ajustes finos de telas:**
   - Arquivos: seleção em lote e nome em duas linhas no celular;
   - Lembretes: ações num menu;
   - seletor de canal e cargo com busca.

## Decisões do Braga

- Os nomes das áreas: Central, Conversas, Conhecimento, Organização e Administração.
- No celular, a Administração fica no menu do perfil, e não na barra de baixo.
- O Status e o "Admin > Geral" passam a fazer parte da Central.
