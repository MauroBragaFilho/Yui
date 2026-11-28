# Fase 0, área 1: voz (relatório do agente de leitura, 25/11/2026)

Fonte: agente somente leitura (main, HEAD ef2810c; não leu .env). Caminhos em `src/`. Rascunho para consolidar em `docs/relatorios/AUDITORIA_FASE0_YUI_PERSONAL_AI.md`.

## 1. Fluxo
1. `joinVoiceCall` (voiceHandler.js:536) → `setupVoiceReceiver` (:711); com modo voz ligado chama `warmupTts`.
2. Captura: `AfterSilence` 1200 ms, teto de 30 s (voiceSafety.js:32); `precheck` exige humano e não banido.
3. `handleCapturedAudio` (:815) descarta áudio < 9600 bytes, sobreposição com a fala da Yui (anti-eco), mutado e RMS < 250; WAV 48 kHz estéreo.
4. STT em série (`sttService.js:165-254`): Groq → Wit.ai → Gemini → HuggingFace → OpenAI → Whisper local (sem local por padrão).
5. `processVoiceTranscription` (:855): corta em 1500 caracteres, lista de "alucinações".
6. **Palavra de ativação checada DEPOIS do STT**, por regex em qualquer ponto (:45, :86-98); só responde falando se estiver nas 3 primeiras palavras (policy.js:781).
7. Comandos sem IA (parar, anti-papagaio, sair); debounce 6 s; 1 pedido pendente por usuário, 2 por servidor.
8. `addToQueue(..., buildVoiceOptions)` entra na **fila serial global** do llmHandler, sem prioridade → turno do cérebro (`chat.turn`).
9. TTS só depois de `delivery.ok`: `decideSpeak` → `checkSpeakableText` (PII, bloqueios, eco) → `normalizeForSpeech` → `prepareSpeech` (220 caracteres, 3 frases, 25 s) → fila do servidor.
10. Síntese: omniroute → azure → edge → sapi; saída por `toDiscordPcm` e Opus.
Com o interruptor `voice_tts` desligado (padrão), a fala vira pedido de texto comum.

## 2. Por que a voz não tem o contexto do texto (deliberado)
- Histórico `voice:<servidor>:<usuário>` só em RAM, 10 mensagens, apagado ao sair da call.
- Contexto por horas: nulo para voz (llmHandler.js:2298; conversa.js:287).
- Escopo público forçado (`channelId: null`): sem memória pessoal nem persona do dono; memória lê só o público, nada grava.
- Ferramentas fechadas em 4 camadas (`YUI_VOICE_TOOLS=false` padrão); clima, pesquisa por intenção, skills e Google ficam de fora.
- `[MODO VOZ]` por último no prompt (1-2 frases); perfil `conversa-voz`→`rapido` se houver perfis.

## 3. Capacidades
| Capacidade | Implementado | Publicado | Produção | Testado | Uso |
|---|---|---|---|---|---|
| STT | sim, 6 provedores | sim | depende das chaves | só dublês; sem suíte do fallback | provável (Groq) |
| TTS | sim | sim | sim (omniroute) | engine/output/omniroute/pipeline | sem evidência em log local |
| Baixa latência | parcial (prefetch 2 frases, aquecimento) | sim | aquecimento 4 min | sem teste de latência | não medido |
| Barge-in | sim, 800 ms | sim | sim | test-tts-output | não confirmado |
| Conversa contínua | NÃO (ativação em toda fala) | — | — | — | — |
| Mesmo contexto do texto | NÃO | — | — | test-chat-turn-unidade prova isolamento | — |
| Mesmas ferramentas | NÃO (reabrir exige YUI_VOICE_TOOLS) | sim | desligado | parcial | — |
| Fallback de provedor | sim (disjuntor 3 falhas/2 min, nuvem aberta 10 min) | sim | sim | sim | sim, a Azure falha |

Ressalvas: a espera de 429 (`YUI_TTS_ESPERA_429_S`) ainda não estava publicada (vai no deploy 3); vários testes de voz (`integration`, `e2e`, `pipeline`, `text`, `audio`) rodam fora do CI; o `voiceHandler` só é exercitado por suítes externas.

## 4. Lacunas para unificar sem deixar a voz lenta
- Sem streaming LLM→TTS: o primeiro som sai só após resposta completa + entrega + síntese da 1ª frase (+1,2 s de silêncio e STT em série, 10-15 s por provedor).
- Fila serial global com o texto; voz > 30 s é descartada.
- "Mesmo contexto" precisa ser o PÚBLICO (a call é ouvida por todos): unificar com o contexto privado quebraria a proteção.
- Mais histórico de texto no prompt = voz mais lenta.
- Falsos negativos: regex do gatilho inclui "ricardo"/"icaro" (:45) e `matchesTrigger` bloqueia respostas que contenham essas palavras; "fale com o/a" descarta a fala.
- Reaproveitável: fio de voz por usuário, `chat.forgetVoice`, ponto `conversa-voz`, `voicePersona`, `deadlineAt`, todo o lado TTS (o cérebro não pode importar STT: `test-core-import-graph`).
- Cadeia com Azure inválida consome o orçamento de nuvem (13 s) antes do SAPI até o disjuntor abrir.

## 5. Custo no notebook de 4 GB
- `engine.warmup` aquece até o SAPI (helper PowerShell residente ~150 MB, não medido) por 10 min de ociosidade.
- WAV de entrada até ~5,5 MB por fala de 30 s, copiado em base64/FormData.
- Caches: frases fixas 20 MB, omniroute 12 MB, PCM antecipado ~192 KB/s.
- Opus em JS (opusscript); STT em nuvem para toda fala de humano, não só as com "Yui".
