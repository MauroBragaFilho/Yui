# Fase 0, área 5: proatividade, painel/app, provedores de IA e operação (relatório do agente de leitura, 25/11/2026)

Fonte: agente somente leitura (main, HEAD ef2810c; não leu .env; não rodou nada). "Publicado" = em origin/main. Rascunho para consolidar em `docs/relatorios/AUDITORIA_FASE0_YUI_PERSONAL_AI.md`.

## 1. Proatividade
- **Resumo diário** 08:00 no fuso do dono (`reminders/morning.js:114-144`); recupera até as 12h; junta lembretes, pendências das listas, saúde e agenda (com YUI_GOOGLE).
- **Lembretes** a cada minuto; avisa atrasado se a Yui caiu; de outra pessoa, descarta após 60 tentativas. Não há "relevância".
- **Alertas ao dono** (`core/alerts.js`): IA fora, erro grave, falha de backup/auditoria, login bloqueado, "Estou no ar". Intervalo por chave (30 min), teto global 10/h, tudo só em RAM (zera no reinício). O "nível" só muda o ícone.
- **Eventos (DESLIGADO)**: disco, RAM, internet, religadas do supervisor; passam pelo teto de 10/h.
- **Monitores (DESLIGADO)**: só o dono, só no cérebro separado, máx. 5, 6 h, prazo 14 dias; avisam só com endereço novo; a DM sai pelo motivo `lembrete` e **fura o teto de 10/h**.
- **Avisos de live**: YouTube 5 min, Twitch 2 min, para o canal.
- **FALTA**: horário silencioso, prioridade de aviso, cota diária unificada, "só o relevante", sugestão contextual. Alertas do bot e do cérebro usam alertadores separados em RAM (o mesmo "ai-down" pode vir duplicado, inferido).

## 2. Painel e app
- Painel e app são o mesmo código (`apps/yui-app`). Abas: Início, Chat, Lembretes, Arquivos, Memória, Admin, Status; Início/Lembretes/Arquivos/Admin só para o dono. Admin tem 10 seções + Configuração e chaves.
- O painel NÃO mostra monitores nem alertas de evento (a rota `/v1/admin/monitores` existe, o cliente não usa).
- Quem serve o painel estático: `serve-web.mjs` (tarefa YuiWebApp, portas 80/8081); a API fica na 3939.
- **Compartilha com o Discord só a memória de longo prazo.** O histórico do app é um Map em RAM (10 turnos); o chat do app não roteia lembretes, monitores, listas nem clima.
- App Android: o código de dois endereços/Ed25519 foi removido (95696dd); sem `eas.json` nem APK. Não existe cliente desktop.
- Para continuidade faltam: histórico no servidor por usuário compartilhado entre Discord/painel/app; roteador de comandos no chat do app; sincronização entre aparelhos.

## 3. Provedores de IA
- Cadeia do bot (legado): LM Studio → gateway → HF → Groq → Gemini → Cloudflare → Pollinations → Horde; privada tenta antes a local privada.
- Cérebro: backend `gateway` com OmniRoute cadastrado (prioridade 5) e perfis; perfil privado falha fechado.
- Gateway: Groq 10, Gemini 20, HF 30, OpenRouter 40, Cloudflare 50, Together 60, Pollinations 90; 4 tentativas, 25 s cada, 60 s no total. Descansos: 429 = 60 s/Retry-After; auth 10 min; crédito e modelo 30 min; vazio 15 s; rede/5xx 30 s dobrando até 15 min. Estado só em RAM.
- Conversa sensível só exclui provedor "anônimo" (Pollinations e o OmniRoute marcado assim). Groq, Gemini e HF recebem conversa privada; chaves gratuitas do Google podem ser usadas para treino.
- Frágeis: OmniRoute (stalls de 70 a 96 s com heap ~400 MB; vigia não está no repositório); Gemini 429 sem noção de cota diária; alerta "provedor parou" só no bot, não no cérebro (inferido); perfil privado nunca validado (cabeçalho X-OmniRoute-Decision desconhecido).

## 4. Operação
- Supervisor sobe cérebro e bot, checa a cada 15 s, religa após 3 falhas, espera 5 a 60 s; religa o bot se o Discord ficar fora 10 min.
- Atualizador diário com backup, rollback automático e teste de subida; watchdog a cada 2 min.
- RAM: OmniRoute ~470 MB, bot ~170 MB, supervisor ~47 MB, cérebro 80-97 MB, mais serve-web, BDS e Minecraft. O Chrome do semanal foi o suspeito das quedas de 21/11 (Reddit off aplicado).

## 5. Capacidades
| Capacidade | Implementado | Publicado | Ligado | Testado | Uso |
|---|---|---|---|---|---|
| Resumo diário | sim | sim | sim | sim | provável |
| Alertas de erro | sim | sim | sim | test:alerts | sim |
| Monitores | sim | sim | NÃO | sim | não |
| Alertas por evento | sim | sim | NÃO | sim | não |
| Painel | sim | sim (cofre/config NÃO) | sim | só lógica; telas não renderizadas | sim |
| App Android | parcial | sem APK | piloto | só lógica | pouco |
| Chat no app | sim | sim | sim | pilotoapp | pouco |
| Continuidade entre interfaces | só memória | — | parcial | não | — |
| Visão de imagens | só Discord | sim | sim | test:vision | provável |
| Controle de dispositivos | só ferramentas do notebook | sim | read-only | sim | pouco |

## 6. Riscos
Sem horário silencioso nem relevância (ao ligar eventos e monitores, avisos a qualquer hora); DM de monitor fura o teto; OmniRoute ponto único; conversa privada indo a provedores gratuitos; alertas do cérebro não enxergam o gateway; painel com resultados menores que o Discord; aviso de monitor após reinício sai genérico.
