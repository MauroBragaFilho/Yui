# Guia: o que só você pode fazer (contas, chaves e ligar as funções novas)

Documento PRIVADO (não vai para o GitHub). Atualizado em 19/11/2026. Tudo aqui é opcional e pode ser feito aos poucos; nada disso bloqueia a Yui de hoje.

## 1. Chave de teste do OmniRoute (para testar a voz Leda e o cabeçalho do perfil privado)
A Yui **não precisa** de chave nova: ela já usa a configuração dela do OmniRoute. A chave de teste é só para **você** rodar os scripts de teste no seu PC.
1. Abra o painel do OmniRoute (`http://192.168.15.12:20128`, ou o endereço do Tailscale) e entre com a sua senha.
2. No menu lateral, abra **API Manager** (confirme o nome na tela; na versão instalada o endereço é `/dashboard/api-manager`) e crie uma chave com o nome `teste` (se a tela pedir escopo, o menor possível).
3. Copie a chave **uma vez** (o painel só mostra na criação). Não cole em chat nem em arquivo.
4. No PowerShell do seu PC: `$env:OMNIROUTE_KEY = "COLE_A_CHAVE_AQUI"`.
5. Teste da voz: `powershell -ExecutionPolicy Bypass -File D:\Projetos\Yui\logs\amostras-voz\testar-omniroute-tts.ps1`. Ele gera um `.wav` por modelo na mesma pasta; ouça e me conte o resultado (sem a chave).
6. Teste do cabeçalho (só quando for preparar o perfil privado): `node scripts\testar-cabecalho-omniroute.mjs --modelo <combo>` (o item 3 deixa o script pronto).
7. Quando terminar, **apague a chave `teste`** no painel.

## 2. Credencial do Google (para Agenda e Tarefas, item 4)
O passo a passo completo está em `docs\GUIA_GOOGLE_CONSOLE.md` (escrito pelo agente do item 4). Resumo:
1. Criar um projeto gratuito no console do Google e ativar a **Google Calendar API** e a **Google Tasks API** (a Gmail API só se um dia for ler e-mail).
2. Configurar a tela de consentimento e adicionar a **sua própria conta** como usuário de teste.
3. Criar o cliente OAuth do tipo **app para computador** e baixar o JSON.
4. No PC: `node scripts\google-autorizar.mjs --cliente caminho\do\arquivo.json`, abrir o endereço que ele imprime, autorizar com a sua conta (o Google mostra "app não verificado": é o seu próprio app, siga em "avançado") e copiar o arquivo `secrets\google-token.json` para `C:\Yui\secrets\` no notebook.
5. No `.env` do notebook: `YUI_GOOGLE=true` e reiniciar a Yui pela tarefa.
**Atenção:** em projeto no modo "Testing" o Google expira essa autorização em **7 dias** (documentação oficial). O guia do console explica como evitar (o que muda em produção não foi confirmado). Se expirar, a Yui avisa uma vez e você roda o passo 4 de novo.
O Gmail fica **travado** (não lê e-mail) enquanto não houver rota privada de IA validada.

## 3. Ligar as funções novas (uma chave por vez, no `.env` do notebook)
Todas nasceram desligadas. Para ligar: tire o `#` da linha no `.env` (ou acrescente), reinicie a Yui pela tarefa `YuiBot` e teste. Faça backup do `.env` antes (`Copy-Item C:\Yui\.env C:\Yui\.env.bak-<data>`).
- Clima: ligado por padrão; a cidade padrão é `YUI_CLIMA_CIDADE_PADRAO`.
- Voz Leda pelo OmniRoute: `YUI_TTS_OMNIROUTE=true` (e `YUI_TTS_OMNIROUTE_SENSIVEL=true` para falas sensíveis; conteúdo vai ao Google no plano gratuito).
- Skills: `YUI_SKILLS=true` (só você; pastas `skills\` e `secrets\skills\`).
- Monitores ("me avisa quando..."): `YUI_MONITORES=true`; alertas por evento: `YUI_ALERTAS_EVENTOS=true`.
- Google: `YUI_GOOGLE=true` (depois da credencial).
- Perfil privado de IA: **não ligar** sem uma rota autenticada que não use o conteúdo para treino e o teste real do cabeçalho.
- Canais novos (YouTube Live, programa no PC) e Yui Dev: só preparados; falta conta e teste real.

## 4. App Android da Yui (A51)
O APK de teste já está instalado e mostra a tela de login. Para entrar: abra o app, toque em **Enviar chave para o meu Discord** e digite a chave de uso único que chegar por DM. Quando o app com os dois endereços (rede local e Tailscale) estiver pronto, o APK novo fica em `D:\Projetos\Yui\logs\android-teste\yui-debug.apk`; instale com `adb -s RX8N2025JQX install -r --user 0 <apk>` (o Android pergunta "Instalar mesmo assim" e o Play Protect pergunta se quer enviar o app: escolha "Não enviar").

## 5. Segurança que continua pendente (sua decisão)
- O `.env` do notebook herda de `C:\` acesso de leitura para todos os usuários locais e modificação para usuários autenticados (o backup do `.env` também). Apertar para só SYSTEM e Administradores: `icacls C:\Yui\.env /inheritance:r /grant:r "*S-1-5-18:F" "*S-1-5-32-544:F"` (rode no notebook como administrador; faça o mesmo nos `.env.bak-*`). Só mude se tiver certeza de que nenhum outro usuário do Windows precisa ler.
- O servidor de teste local do app (API falsa nas portas 3939 e 8081 do PC, só em 127.0.0.1) pode ter ficado rodando: feche o processo `node` dele no Gerenciador de Tarefas se for usar essas portas.

## 6. Atualização de 19/11/2026 (depois do deploy)
A Yui está na versão `cd3e894` (clima ligado com Cuiabá-MT; tudo o mais desligado). O que **só você** pode decidir ou fazer agora:
1. **OmniRoute travado (bloqueia a voz Leda).** O log do OmniRoute no notebook mostra `event loop stalled` de 70 a 96 s com a memória do Node perto do teto de 400 MB (`--max-old-space-size=400` na tarefa agendada `OmniRoute`); `/api/health` e `/v1/models` não respondem. Tentei reiniciar só a tarefa e o ambiente negou, então não mexi. Para resolver: reiniciar a tarefa `OmniRoute` no notebook (`Stop-ScheduledTask OmniRoute; Start-ScheduledTask OmniRoute`, como administrador) e, para não voltar a travar, subir o teto na ação da tarefa (por exemplo 800). Depois me peça para repetir o smoke test da voz (`logs\ativacao\06-smoke-voz.ps1`); só se passar eu ligo `YUI_TTS_OMNIROUTE=true`.
2. **Primeiro uso do clima (acompanhado):** pergunte "Olá, poderia ver o clima de Cuiabá-MT para essa semana?", depois "como está o clima?" (sem cidade: ela deve perguntar "De qual cidade?") e uma mensagem mista com dado pessoal. Se algum dado pessoal sair como nome de cidade, desligue `YUI_CLIMA=false` no `.env` do notebook e reinicie a Yui pela tarefa.
3. **Fuso:** o projeto usa `America/Sao_Paulo` (a Yui informa a hora 1 h adiantada para Cuiabá). Decida se quer trocar para `America/Cuiaba` (persona, relatório matinal); o Google já aponta para `America/Cuiaba` no `.env` (comentado).
4. **App Android:** as provas no A51 real estão prontas (expo-crypto, Tailscale obrigatório, Ed25519 em 138 ms no Hermes). Falta a aprovação específica da Liz e uma operação separada para gerar a identidade no notebook. O A51 está com um APK de teste (`yui-prod-2.apk`) que não conecta à Yui; o APK antigo funcional é `logs\android-teste\yui-debug.apk` (`adb -s RX8N2025JQX install -r --user 0 <apk>`).
5. **Antes de ligar cada função nova**, veja a lista de melhorias das revisões (Google, monitores, alertas, voz) no relatório de fechamento.
