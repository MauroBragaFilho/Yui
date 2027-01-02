# 🔊 Yui falando na call (TTS): guia de configuração

Como fazer a Yui **responder falando** numa chamada de voz do Discord. Por padrão tudo roda no computador onde a Yui roda (hoje, o Neon), sem rede e sem custo: ela usa a voz **Microsoft Maria (pt-BR)** que já vem no Windows. Não há nada para baixar. Opcionalmente dá para usar uma voz neural da nuvem (`YUI_TTS_CLOUD=true`: Edge, ou Azure com chave), com a voz do Windows de reserva.

> **Estado:** a fala já está ligada ao bot (`voiceHandler`, `llmHandler` e inicialização) e passou em todos os testes automáticos, que são offline e usam dublês. **Ainda não foi testada numa call de verdade.** Faça o primeiro teste num servidor seu, com o [checklist da Operação](OPERACAO.md#-11-checklist-da-fala-tts).
>
> Existe também um teste ponta a ponta **simulado** (`npm run test:tts-e2e`: voz Maria real do Windows, receptor de voz real do Discord, sem rede). Foi ele que achou, e já corrigiu, um defeito sério: a Yui respondia no chat mas nunca saía som (a fala procurava a conexão de voz num registro diferente do que o bot usa para entrar na call).

Variáveis completas: [Variáveis de ambiente](ENVIRONMENT.md#-fala-da-yui-na-call-tts-local). Música e rádio: [Rádio](RADIO.md).

---

## 📂 Sumário

1. [Resumo em 5 passos](#-1-resumo-em-5-passos)
2. [Conferir a voz do Windows](#-2-conferir-a-voz-do-windows)
3. [Ligar no servidor](#-3-ligar-no-servidor)
4. [Como usar na call](#-4-como-usar-na-call)
5. [Quando ela fala e quando não fala](#-5-quando-ela-fala-e-quando-não-fala)
6. [Configurações do `.env`](#-6-configurações-do-env)
7. [Ajustar a pronúncia](#-7-ajustar-a-pronúncia)
8. [Privacidade](#-8-privacidade)
9. [Problemas comuns](#-9-problemas-comuns)
10. [Uma voz melhor, no futuro](#-10-uma-voz-melhor-no-futuro)
11. [Testes](#-11-testes)

---

## ⚡ 1. Resumo em 5 passos

1. Confirme que o Windows tem a voz **Microsoft Maria Desktop (pt-BR)** ([passo 2](#-2-conferir-a-voz-do-windows)).
2. Ouça como ela soa: `npm run tts:amostra`. Ele gera arquivos WAV numa pasta temporária, mostra o caminho no fim e não mexe no Discord.
3. **Reinicie a Yui** (veja [Operação](OPERACAO.md#-3-iniciar-parar-e-reiniciar)). Até reiniciar, o interruptor novo nem aparece na lista de ferramentas.
4. No servidor, ligue **duas chaves** ([passo 3](#-3-ligar-no-servidor)): **🎙️ Assistente de Voz (Call)**, sem a qual o `/entrar-call` recusa, e **🔊 Resposta por Voz (TTS)**. A Yui nasce com as duas **desligadas** em todos os servidores. Quem liga precisa de *Gerenciar Servidor* ou *Gerenciar Canais*.
5. Entre numa call, use `/entrar-call` e fale: *"Yui, qual a capital da Austrália?"*

Se algo não funcionar, vá direto ao [passo 9](#-9-problemas-comuns).

---

## 🎙️ 2. Conferir a voz do Windows

No PowerShell do computador onde a Yui roda:

```powershell
Add-Type -AssemblyName System.Speech
(New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name + '  |  ' + $_.VoiceInfo.Culture.Name }
```

Você deve ver uma linha como `Microsoft Maria Desktop  |  pt-BR` (a `Microsoft Zira Desktop` é inglês e não serve).

**Se não aparecer nenhuma voz `pt-BR`:** Configurações do Windows → Hora e idioma → Idioma e região → *Português (Brasil)* → Opções de idioma → instale o recurso de **texto para fala** (não o de reconhecimento de fala). Reinicie a Yui depois.

**Atenção:** as "vozes naturais" do Narrador do Windows 11 **não** aparecem para esse recurso (são outro sistema). Só valem as vozes da lista acima.

Para escolher outra voz instalada, ou mudar a velocidade, use `YUI_TTS_SAPI_VOICE` e `YUI_TTS_SAPI_RATE` ([passo 6](#-6-configurações-do-env)).

---

**Testar as vozes sem usar a Yui:** dê duplo clique em `Testar Voz.bat` (ou rode `npm run tts:testar`) e abra http://127.0.0.1:4747. Escolha a voz, mova o tom e a velocidade, digite uma frase e ouça na hora; a página mostra as 3 linhas do `.env` para colar. A página só abre no próprio computador onde o script roda (endereço `127.0.0.1`) e testa só as vozes da nuvem (Edge e Azure), então o texto digitado sai para a Microsoft.

## 🔌 3. Ligar no servidor

O TTS é um **interruptor por servidor, desligado por padrão**: todos na call ouvem a Yui, então um administrador precisa autorizar. Quem liga precisa de *Gerenciar Servidor* ou *Gerenciar Canais*.

**Jeito rápido: `/yui-ferramentas`.** Preencha os campos assim, uma ferramenta de cada vez:

| Campo | Valor |
|-------|-------|
| `acao` | **⚡ Alternar Tool (Ativar/Desativar)** |
| `ferramenta` | **🎙️ Assistente de Voz (Call)**, e depois **🔊 Resposta por Voz (TTS)** (digite "voz" para filtrar a lista) |
| `estado` | **✅ Ativar** |

**Jeito pelo painel:** `/yui-servidor` → botão **🔧 Ferramentas MCP** → escolha a ferramenta no menu → **🟢 Ativar Ferramenta**. A descrição da ferramenta aparece ali mesmo.

- **Conferir:** `/yui-ferramentas` com `acao` = **📜 Listar Status das Tools** mostra o que está em 🟢 Ativas e em 🔴 Desativadas.
- **Desligar:** o mesmo caminho com **❌ Desativar**. A fala em curso é **cortada na hora** (de qualquer lugar onde se desligue: `/yui-ferramentas`, o painel do servidor ou o do dono) e nada mais é falado.
- **Voltar ao padrão:** **🔄 Restaurar Padrão do Servidor** devolve todas as ferramentas do servidor ao padrão de fábrica: as duas chaves (e a do reconhecimento de voz do rádio) voltam a ficar desligadas, e as demais ferramentas, ligadas.

As duas chaves são **independentes**: o *Assistente de Voz (Call)* deixa a Yui entrar na call (`/entrar-call`) e atender "Yui, sai da call"; o *TTS* só decide se ela **responde falando**. Ligar o TTS não faz a Yui entrar sozinha.

**O que o 🔊 muda na conversa por voz.** Com o 🔊 **desligado** (o padrão) a conversa por voz continua **como era antes do TTS**: só texto, com as ferramentas, o histórico e o AutoMod de sempre. Com o 🔊 **ligado** (e o TTS ativo no bot) o servidor entra no **modo voz**: tudo o que está descrito abaixo (respostas curtas, sem ferramentas por voz, sem memória nem histórico, "Yui, para", limites de pedidos) passa a valer para **toda** conversa por voz desse servidor.

> Os comandos de barra **não mudaram**: você não precisa rodar `npm run deploy:commands`.

---

## 🗣️ 4. Como usar na call

1. Entre num canal de voz e rode `/entrar-call`. A Yui entra e avisa no chat de texto como falar com ela. Com o TTS ligado, o aviso também explica como interrompê-la.
2. Comece a frase com o nome dela e fale a pergunta: **"Yui, que dia é hoje?"**. A palavra de ativação precisa estar **nas 3 primeiras palavras**.
3. Ela transcreve o que você disse, pensa e responde **primeiro em texto no chat** (com a sua menção) e **em seguida em voz na call**. Normalmente em 1 a 3 frases curtas.
4. Se a resposta for longa (lista, código, link), ela fala só o essencial e diz que **o resto está no chat**.
5. Se o nome dela vier só **depois** das 3 primeiras palavras ("então, o que você acha, Yui?"), ela responde **só em texto** e **não fala**. Continua valendo o modo voz: sem ferramentas, sem memória, sem gravar nada, e os comandos "Yui, para" / "Yui, sai da call" não valem nesse caso.

**Com a voz unificada ligada (`YUI_VOZ_UNIFICADA=true`)**, a chamada é conversa falada, e isto muda:
- **O que ela fala não é repetido por escrito**, nem no chat nem na mensagem privada. Não há "Processando...", aviso de fila nem "respondi por mensagem privada": as frases fixas também são faladas.
- **Vai por escrito só o que a fala não dá conta:** a fala foi recusada ou falhou; a resposta é longa, tem lista, código ou link; há arquivo, botão ou cartão; ou ela disse (ou você pediu) que iria por escrito. Você a sós com ela: mensagem privada. Com mais gente na call: o chat de texto.
- **O que ela diz que mandou, ela manda.** Quando a resposta pede algo para ler (um plano, uma receita), o texto é escrito no mesmo pedido. Se não der, chega um aviso dizendo que não deu.
- **Sair:** "pode sair da chamada", "encerra a call" (com o nome dela em qualquer ponto da frase) valem para qualquer pessoa da call. A sós com ela, "tchau", "até mais" e "pode desligar" também. Ela se despede em voz alta e sai. Precisa do *Assistente de Voz (Call)* ligado no servidor.
- O nome também pode **fechar** a frase: "que horas são, Yui?".

**Interromper:**
- **Quem fez o pedido** pode **falar por cima** dela (cerca de 1 segundo de fala): ela para. O que você falou por cima é descartado, então **repita o pedido** depois que ela parar.
- **"Yui, para"** também funciona (e "chega", "silêncio", "cala a boca"), para qualquer pessoa, **desde que a fala não coincida com a voz da Yui**. Esta é uma limitação aceita: o áudio captado enquanto ela fala (mais 1,5 s depois) é descartado antes de ser transcrito, para ela não ouvir a si mesma. Por isso o "Yui, para" de **outra pessoa**, dito em cima da voz dela, não é entendido. Quem fez o pedido consegue calá-la falando por cima, e o administrador consegue desligando o interruptor.
- **Sair da call** (`/sair-call`, ou "Yui, sai da call" com o *Assistente de Voz* ligado) também interrompe a fala.

---

## 🧭 5. Quando ela fala e quando não fala

**Fala quando** TODAS as condições valem:
- o **🔊 TTS** está ligado no servidor e a Yui está na call (conexão pronta), com permissão de **Falar** no canal;
- o pedido veio **por voz**, com a palavra de ativação nas 3 primeiras palavras;
- quem pediu é **humano** (bots, como o de música da call, são ignorados), não está banido e está **no mesmo canal de voz** que ela;
- o **Modo Rádio** não está ligado;
- a resposta ainda é recente (30 s) e nenhum limite abaixo foi estourado.

**Nunca fala:**
- respostas a mensagens de texto, comandos, DMs ou botões (o TTS é só para quem pediu **por voz**);
- enquanto o **Modo Rádio** está ativo (a música nunca é cortada nem coberta);
- mensagens de erro, avisos do sistema ou JSON de ferramenta;
- respostas com dados pessoais (e-mail, telefone, CPF, tokens...);
- conteúdo de conversa privada ou sensível;
- coisas que a pessoa mandou ela repetir ("repita depois de mim"): ela responde só *"Essa eu passo."* no chat, sem chamar a IA; também não fala uma resposta que só repete o que a pessoa disse (se ela perguntou algo e a resposta traz informação nova, fala; e no turno privado, com o dono sozinho com ela na call, essa regra não vale). Quando isso acontece na call, ela diz onde a resposta foi escrita;
- resposta que contenha palavras da lista de bloqueio (apenas deixa de falar; **ninguém é banido** por isso);
- resposta que contenha o nome de ativação ou um parecido que a transcrição costuma gerar (como "Yui" ou "Ricardo"), para ela não se acionar sozinha pelo eco;
- texto que a voz não sabe ler (por exemplo, só japonês ou russo).

Quando ela deixa de falar, **o texto continua no chat**: só a fala é cortada.

**Por voz ela só conversa (no modo voz, com o 🔊 ligado).** Baixar música, buscar na web, gerar imagem e as outras ferramentas ficam **desligadas** por voz: se a IA tentar usar uma, nada é executado e a resposta vira *"Isso eu faço só pelo chat."* Se ela só **prometer** pesquisar ("Vou pesquisar isso!"), a promessa também não fica sem resposta: vira *"Por voz eu não pesquiso na web. Pede no chat de texto."* e nenhuma busca roda (com `YUI_VOICE_TOOLS=false`, o padrão, o [agente de pesquisa](ENVIRONMENT.md#-agente-de-pesquisa) não pesquisa por voz; no chat de texto ele pesquisa normalmente). A exceção é **"Yui, sai da call"**, um comando fixo (sem IA) que vale se o *Assistente de Voz (Call)* estiver ligado no servidor. `YUI_VOICE_TOOLS=true` libera as ferramentas por voz, mas leia antes o [passo 8](#-8-privacidade).

**Limites** (contra abuso e eco do microfone):
- **Antes da IA (no modo voz):** 1 pedido por pessoa a cada 6 s; no máximo 1 pedido por pessoa e 2 por servidor esperando a vez. O que passar disso é **ignorado**, sem resposta no chat (só aparece no log). Pedido que passa de 30 s na fila da IA é descartado, e a pessoa recebe um aviso curto (*"Demorei demais para responder e perdi o fio. Pode pedir de novo?"*), podendo repetir o pedido.
- **Na fala:** 1 fala a cada 6 s por pessoa, 5 por minuto por pessoa, 8 por minuto por servidor, 12 por minuto no total, fila de 3 por servidor e no máximo 120 s falados por servidor a cada 10 minutos.
- **Em cada resposta:** no máximo ~220 caracteres, 3 frases e 25 s.

---

## ⚙️ 6. Configurações do `.env`

**Você não precisa configurar nada** para o básico. Tudo abaixo é opcional. O `.env_example` tem todas as variáveis, já comentadas com o padrão: copie a linha para o seu `.env` e tire o `#`.

| Variável | Para que serve | Padrão |
|----------|----------------|--------|
| `YUI_TTS_ENABLED` | Chave mestra. `false` = nunca fala e nem sobe o processo da voz. Um valor que ela não reconhece (por exemplo `falso`) também desliga | `true` |
| `YUI_TTS_PROVIDERS` | Provedores de voz, em ordem. Existem `sapi` (voz do Windows), `edge`, `azure`, `omniroute` e `gemini` (nuvem); `piper` ainda não existe e é ignorado com um aviso no log | `sapi` (com `YUI_TTS_CLOUD=true`: `edge,sapi`, ou `azure,edge,sapi` se houver `AZURE_SPEECH_KEY`) |
| `YUI_TTS_CLOUD` | `true` liga a voz neural da nuvem (o texto falado sai para a Microsoft; só resposta não sensível). Veja o [passo 9b](#-9b-azure-speech-oficial-como-criar-a-chave) e o [passo 10](#-10-uma-voz-melhor-no-futuro) | `false` |
| `YUI_TTS_OMNIROUTE` | `true` liga a voz pelo **OmniRoute** (a Leda do Gemini TTS, pelo gateway de IA), na frente das outras (só a voz com a chave paga vem antes). Veja o [passo 9c](#-9c-voz-pelo-omniroute-gemini-tts) | `false` |
| `YUI_TTS_GEMINI` | `true` fala com a Leda direto no Google, com a sua **chave paga** do Gemini, antes do OmniRoute. Veja o [passo 9d](#-9d-voz-com-a-chave-paga-do-gemini) | `false` |
| `YUI_TTS_SAPI_VOICE` | Nome (ou parte do nome) de outra voz instalada | primeira voz pt-BR |
| `YUI_TTS_SAPI_RATE` | Velocidade da fala, de `-10` (lenta) a `10` (rápida) | `0` |
| `YUI_TTS_MAX_CHARS` | Quanto ela fala por resposta, em caracteres (60 a 600) | `220` |
| `YUI_TTS_BARGE_IN` | `false` impede que falar por cima a interrompa (use se ela se cortar sozinha por eco) | `true` |
| `YUI_VOICE_TOOLS` | `true` libera ferramentas por voz (veja o passo 8) | `false` |
| `YUI_VOZ_SEGUIDA` | `ativo`: a sós com ela, a próxima fala (até 10 s depois da resposta) vale sem repetir "Yui" | `off` |
| `YUI_VOZ_INTERRUPCAO` | `ativo`: o que você diz ao interrompê-la é atendido, em vez de só calá-la | `off` |
| `YUI_VOZ_ADIANTAR` | `ativo`: gera a voz da 1ª frase enquanto o texto vai para o chat | `off` |
| `YUI_VOZ_AOS_POUCOS` | `ativo`: a 1ª frase toca enquanto ainda está chegando (só com a voz da chave paga, passo 9d) | `off` |
| `YUI_VOZ_SILENCIO_MS` | Silêncio que fecha a sua fala, em milissegundos (500 a 3000) | `1200` |
| `YUI_PERSONA_VOICE_FILE` | Arquivo com o estilo da resposta falada (passo 7) | `persona/yui-voz.md` |

Depois de editar o `.env`, **reinicie a Yui**. A lista completa (limites por minuto, tempo ocioso, prazos) está em [Variáveis de ambiente](ENVIRONMENT.md#-fala-da-yui-na-call-tts-local).

---

## 🔤 7. Ajustar a pronúncia

Siglas e nomes estranhos ficam no arquivo `src/services/tts/lexicon.pt-BR.json` (palavra → como falar). Exemplos já incluídos: `Yui` → "Iúi", `YouTube` → "Iútube". As pronúncias de "Yui" e de nomes de jogos são palpites: **ouça com `npm run tts:amostra`, ajuste do seu jeito e reinicie a Yui**. Escreva a pronúncia como se lê em português, sem dígitos nem símbolos.

A lista de palavras que a Yui **não fala** está em `src/services/tts/blocklist.pt-BR.json` (reinicie a Yui depois de editar). Ela só impede a fala; não bane ninguém.

O estilo da resposta falada (curta, sem Markdown, sem emoji) vem de `persona/yui-voz.md`. Pode editar à vontade: ela é relida sozinha quando o arquivo muda, **sem reiniciar**. Se o arquivo sumir ou ficar vazio, vale um texto de reserva embutido. O caminho de `YUI_PERSONA_VOICE_FILE` precisa estar dentro da pasta `persona/` e terminar em `.md` ou `.txt` (o conteúdo vai ao prompt de todo pedido de voz); qualquer outro caminho (outra pasta, `..`, caminho absoluto, arquivo oculto) é ignorado e volta ao arquivo padrão.

---

## 🔒 8. Privacidade

- Com a voz do Windows (o padrão), a **voz sintetizada nunca sai do computador onde a Yui roda**: o Windows gera o áudio localmente. Nenhum áudio e nenhuma transcrição são gravados em disco: a transcrição de voz não vai ao `historico.txt` e o log guarda só tamanhos e IDs, nunca o que foi dito.
- **Atenção, a parte que não é local:** para entender o que as pessoas dizem, o áudio de **todos** na call é enviado a serviços de transcrição na nuvem (Groq, Wit.ai, Gemini, Hugging Face e OpenAI, conforme as chaves que estiverem no `.env`) **antes** de a Yui saber se falaram com ela. Só ficaria no computador da Yui (ou na sua rede) se você usasse apenas um transcritor local (`LOCAL_STT_URL`). Isso já era assim na escuta por voz e é dito na mensagem de entrada da call. Avise quem frequenta a call.
- O que a pessoa diz vira texto e segue o mesmo caminho de uma mensagem do chat: vai ao provedor de IA em uso (que pode ser de nuvem) e a resposta fica **escrita no canal de texto**, visível a quem tem acesso a ele. Como a voz é conversa pública, se o provedor local falhar a cadeia pode cair nos provedores **gratuitos e anônimos** (Pollinations, AI Horde, Hugging Face), e o texto do pedido sai para eles; conversa privada nunca usa esses.
- No modo voz (🔊 ligado) a voz é sempre tratada como **conversa pública**: sem memória pessoal, sem histórico do chat de texto, sem contexto privado e sem gravar nada na memória nem no `historico.txt`. Vale para **todo** pedido por voz do servidor, até o em que o nome da Yui vem depois das 3 primeiras palavras. Com o 🔊 desligado a conversa por voz segue as regras de sempre do chat (o pedido e a resposta podem ir ao `historico.txt`, se ele estiver ligado).
- **A moderação continua valendo por voz.** Se a frase de alguém, ou a resposta, tiver uma palavra proibida, o aviso de segurança vai ao webhook de avisos do dono (se houver um configurado), com o trecho. No modo voz o AutoMod **por gatilho** (`trigger` ou `both`) **não bane sozinho** por uma frase transcrita: a transcrição erra, e um ban global por uma palavra mal ouvida seria injusto. O dono recebe só o aviso no webhook, com os botões de banir ou ignorar (decisão provisória; veja [Moderação](MODERATION.md#-2-hierarquia-do-automod-automated-blocking)). Com o 🔊 desligado vale a regra de sempre, e a frase transcrita pode banir.
- `YUI_VOICE_TOOLS=true` permite que **qualquer pessoa na call**, só falando, peça download, imagem etc. (a pesquisa na web por voz é recusada mesmo assim) A transcrição pode errar ou ser manipulada por quem estiver falando. Mantenha `false`, a menos que confie em todos na call. Com o 🔊 ligado e `false`, nenhum pedido por voz executa ferramenta, nem o em que o nome da Yui vem **depois** das 3 primeiras palavras. Com o 🔊 desligado a voz tem as ferramentas de sempre.
- **Voz da nuvem (`YUI_TTS_CLOUD=true`):** o texto que a Yui fala sai do computador dela para a Microsoft. Só vale para respostas NÃO sensíveis (na call tudo é conversa pública), e se a nuvem falhar ou passar do teto (diário no Edge, mensal no Azure), a voz do Windows assume. Com `false`, nada sai do computador.

---

## 🛠️ 9. Problemas comuns

Os logs ficam em `logs/app-AAAA-MM-DD.log`. Para ver só o TTS:

```powershell
Select-String -Path logs\app-*.log -Pattern '\[TTS\]' | Select-Object -Last 30
```

Depois de reiniciar, o log deve ter `[TTS] Provedor "sapi": disponível` e `[TTS] Pronto: provedores=sapi, nuvem=desligada, ...`. A linha `/yui-status` "Voz falada (TTS)" também mostra se ela está ativa, quantas falas fez e quantas foram recusadas.

| Sintoma | Causa provável | O que fazer |
|---------|----------------|-------------|
| A Yui responde só em texto | Interruptor 🔊 desligado no servidor, ou a frase não começou com "Yui" | `/yui-ferramentas` → [passo 3](#-3-ligar-no-servidor); fale **"Yui, ..."** logo no começo |
| `/entrar-call` diz que as ferramentas de voz estão desativadas | O **🎙️ Assistente de Voz (Call)** está desligado no servidor | Ligue-o em `/yui-ferramentas` ([passo 3](#-3-ligar-no-servidor)) |
| Log: `[TTS] Desligado: o codificador Opus não está disponível` | Faltam `opusscript`/`@noble/ciphers` | `npm install` e reinicie; confira `npm ls opusscript` |
| Log: `[TTS] Desligado (YUI_TTS_ENABLED=false)` | Chave mestra desligada no `.env` | Tire a linha ou volte para `true` e reinicie |
| Log: `[TTS] Desligado: nenhum provedor de voz implementado ...` | `YUI_TTS_PROVIDERS` só tem nomes que ainda não existem | Use `sapi` (ou apague a linha) |
| Log: `[TTS] Provedor "sapi": indisponível` | Não é Windows, ou o `powershell.exe` não foi encontrado | A fala só funciona no Windows |
| Log: `[TTS][SAPI] helper não ficou pronto (SAPI_NOVOICE)` ou `Provedor "sapi" falhou (SAPI_NOVOICE)` | Sem voz pt-BR instalada, ou o nome em `YUI_TTS_SAPI_VOICE` não bate com nenhuma | [Passo 2](#-2-conferir-a-voz-do-windows) |
| Log: `[TTS] Disjuntor aberto para "sapi" por 60 s` | 3 falhas da voz em 2 minutos: ela fica 1 minuto só em texto e volta sozinha | Espere; se repetir, veja as linhas `[TTS]` anteriores |
| Log: `[TTS] Fala encerrada: motivo=synth-timeout` (a Yui respondeu só em texto) com `OMNIROUTE_TIMEOUT`, `AZURE_AUTH` ou `TIMEOUT` antes | Os provedores de nuvem demoraram e gastaram o prazo da 1ª frase. Hoje isso não acontece mais: a nuvem divide só o que sobra do prazo (`YUI_TTS_FIRST_SENTENCE_WAIT_MS`, 20 s) depois de reservar o tempo da voz do Windows, que sempre fala. Se ainda aparecer, a voz do Windows também falhou (veja as linhas `[TTS]` e `[TTS][SAPI]` anteriores) | [9c](#-9c-voz-pelo-omniroute-gemini-tts) e [passo 2](#-2-conferir-a-voz-do-windows) |
| Log: `[TTS] Provedor "omniroute" pulado: sem tempo de nuvem sobrando` | A nuvem anterior já gastou o orçamento: a fala foi direto à voz do Windows (normal, uma só vez) | Nada; para dar mais tempo à nuvem suba `YUI_TTS_FIRST_SENTENCE_WAIT_MS` |
| Log: `[TTS] Sem fala: ... motivo=...` | Uma regra barrou. Veja a tabela abaixo | Isso é normal, não é erro |
| Ela entra na call mas não ouve | Opus ausente ou escuta desligada por falhas seguidas | Veja o aviso no chat de texto e os logs `[VOICE]`; rode `/entrar-call` de novo para religar a escuta |
| Ela não fala e o log diz `motivo=no-speak-permission` | Sem permissão de **Falar** no canal, silenciada pelo servidor ou em palco sem permissão | Dê a permissão *Falar* à Yui no canal de voz |
| Ela não fala com o rádio ligado | De propósito: a música nunca é coberta | Encerre o Modo Rádio (botão **👋 Sair** do painel do rádio) e use `/entrar-call` de novo |
| Ela se corta sozinha | Eco: o microfone de alguém capta o som dela | Use fone, ou `YUI_TTS_BARGE_IN=false` |
| Fala atropelada ou demorada | Computador da Yui ocupado (jogo ou programa pesado aberto) | Espere; ou `YUI_TTS_SAPI_RATE=1` |
| Não responde nada, nem em texto | Pedido ignorado pelos limites do modo voz (1 a cada 6 s; 1 por pessoa na fila) | Espere um pouco e repita |
| Com `YUI_VOZ_SEGUIDA` ligada, ela parou de falar no meio de uma conversa longa | Passou de `YUI_TTS_GUILD_SECONDS_PER_10MIN` (120 s de fala a cada 10 min): responde só em texto e a janela não abre | Suba esse limite (por exemplo `240`) |
| Ela corta o seu pedido no meio | Você fez uma pausa maior que `YUI_VOZ_SILENCIO_MS` | Suba o valor (o padrão é `1200`) |
| Ela diz "Demorei demais para responder e perdi o fio" | O pedido ficou mais de 30 s esperando a vez na fila da IA | Peça de novo |
| Responde em texto, mas não fala | A palavra de ativação não estava nas 3 primeiras palavras, ou a transcrição errou o nome | Repita mais devagar: **"Yui, ..."** |
| Pronuncia errado | Palpite do léxico | [Passo 7](#-7-ajustar-a-pronúncia) |

**Motivos mais comuns em `[TTS] Sem fala: ... motivo=...`:**

| Motivo | Quer dizer |
|--------|------------|
| `guild-disabled` / `not-voice` / `tts-off` | Interruptor desligado, pedido que não veio por voz, ou TTS desligado (esses três só entram no log uma vez a cada 10 minutos) |
| `radio-active` | O Modo Rádio está ligado |
| `user-not-in-call` / `banned` / `bot-user` | Quem pediu saiu da call, está banido ou é bot |
| `no-connection` / `no-speak-permission` | A Yui não está na call, ou não pode falar no canal |
| `stale` | A resposta demorou mais de 30 s |
| `rate-user-gap`, `rate-user`, `rate-guild`, `rate-global`, `rate-budget`, `queue-full` | Algum limite do [passo 5](#-5-quando-ela-fala-e-quando-não-fala) |
| `pii` | A resposta tinha dado pessoal |
| `blocked-word` | A resposta tinha palavra da lista de bloqueio |
| `self-trigger` | A resposta continha o nome de ativação |
| `echo-of-input` | A resposta só repetia o que a pessoa disse (resposta a uma pergunta que traz informação nova é falada, e com o dono sozinho com ela na call, no turno privado, esta regra não vale) |
| `system-text` / `tool-json` / `json-text` | Era aviso do sistema, resposta de ferramenta ou um JSON/lista que vazou como resposta |
| `no-transcript` / `nothing-to-say` / `not-speakable` | Sem transcrição do pedido, ou nada legível sobrou para falar |

A linha `[TTS] Fala: ... ms_primeiro_som=... motivo=...` mostra o tempo do pedido até o primeiro som. `motivo=done` é o fim normal; os outros dizem por que parou (interrompida, desligada no meio, falha da voz...).

Se mesmo assim travar, desligue com `YUI_TTS_ENABLED=false` e reinicie: tudo volta a ser só texto, sem efeito colateral.

---

## ☁️ 9b. Azure Speech (oficial): como criar a chave

O Azure tem mais vozes pt-BR e **estilos** (alegre, amigável...). A faixa gratuita (F0) dá 500 mil caracteres por mês, mais que o suficiente. Passo a passo:

1. Crie uma conta em https://portal.azure.com (pede um cartão para validar a identidade; no plano F0 não há cobrança).
2. Procure **"Speech"** (Serviços de IA) e clique em **Criar**. Escolha assinatura, grupo de recursos novo, **região** (ex.: `Brazil South`) e o plano **Free F0**.
3. Quando terminar, abra o recurso e vá em **Chaves e Ponto de Extremidade**. Copie a **Chave 1** e o nome da **região** (em minúsculas e sem espaço: `brazilsouth`).
4. Cole no `.env`: `AZURE_SPEECH_KEY=...` e `AZURE_SPEECH_REGION=brazilsouth`. Nunca cole a chave em chat nem em comando.
5. Abra `Testar Voz.bat`, escolha o motor **Azure** e a página lista as vozes reais do seu recurso (com os estilos de cada uma). Ajuste, ouça e copie as linhas `YUI_TTS_AZURE_*` para o `.env`.
6. Reinicie a Yui. Com `YUI_TTS_CLOUD=true` e a chave, a ordem passa a ser Azure, Edge e voz do Windows (cada um assume se o anterior falhar).

> O Azure é oficial e estável (o Edge usa um acesso não oficial). O texto falado também sai do computador da Yui. Há um teto mensal (`YUI_TTS_AZURE_MAX_CHARS_PER_MONTH`, 450 mil) para não passar da faixa gratuita.

## 🌐 9c. Voz pelo OmniRoute (Gemini TTS)

A voz padrão pode vir do **OmniRoute** (o gateway de IA que a Yui já usa): a Yui manda o texto para `POST /v1/audio/speech` (o protocolo de fala compatível com a OpenAI) e o OmniRoute devolve o áudio, hoje com a voz **Leda** do Gemini TTS, usando as chaves do Google que estão conectadas nele. **Não há chave nova:** o endereço e a chave são os do provedor `omniroute` que a Yui já usa para a IA (cadastrado no painel ou em `YUI_GATEWAY_CUSTOM`).

1. Confirme que o provedor `omniroute` aparece no painel da IA (ele precisa estar ativo no Gateway).
2. No `.env`: `YUI_TTS_OMNIROUTE=true`. A ordem de reserva passa a ser `omniroute,azure,edge,sapi` (ou `omniroute,sapi` sem a nuvem); se você escreveu `YUI_TTS_PROVIDERS` à mão, inclua `omniroute` nela (o log avisa quando ele está ligado e fora da lista).
3. Reinicie a Yui. No log: `[TTS] OmniRoute ligado: modelo=... voz=... sensivel=... teto_dia=...`.

**Como funciona e o que acontece quando falha**
- **A voz do Windows nunca fica sem tempo (orçamento de nuvem).** A ordem de reserva roda um provedor por vez e a fala só espera `YUI_TTS_FIRST_SENTENCE_WAIT_MS` (20 s) pela 1ª frase. Os provedores de nuvem (OmniRoute, Azure, Edge) dividem esse prazo **menos a reserva da voz do Windows** (5 s com ela quente, até `YUI_TTS_LOCAL_RESERVE_MS`, 7 s, com ela fria): cada um fica com o menor entre o prazo dele e o que sobra, e com menos de `YUI_TTS_CLOUD_MIN_MS` (1,5 s) sobrando a nuvem que falta é pulada. Assim, mesmo com o OmniRoute pendurado, o Azure sem autorização e o Edge lento, a fala sai pela voz do Windows dentro dos 20 s, em vez de ficar só em texto. A espera pela vez na fila de síntese também conta, e a regra do "mesma voz na resposta inteira" continua valendo.
- **Primeira fala depois de ocioso (prazo frio).** Num computador com HDD a memória do OmniRoute vai para o disco (medido no notebook antigo): a 1ª chamada depois de um tempo parado chegou a levar 12,7 s (depois responde em 0,1 s). Por isso, sem uma fala bem-sucedida há `YUI_TTS_OMNIROUTE_WARM_MINUTES` (5) minutos ele é "frio" e ganha o prazo de `YUI_TTS_OMNIROUTE_COLD_TIMEOUT_MS` (14 s, sempre limitado ao orçamento acima); com um sucesso ele fica "quente" (10 s). Se a chamada fria falhar, a fala seguinte já volta ao prazo quente (o frio é uma chance só), e uma falha fria não abre o disjuntor sozinha.
- **Toque leve na call.** Ao entrar na call com a voz ligada, e a cada `YUI_TTS_OMNIROUTE_KEEPALIVE_MINUTES` minutos (por exemplo 4; **o padrão é 0, desligado**) enquanto ela está lá, a Yui faz um `GET /v1/models` no OmniRoute (o mesmo endereço e a mesma chave da IA; a chave só no cabeçalho, nunca no log) só para manter o processo dele na memória. Não gasta o teto diário, falha em silêncio e nunca atrasa a call nem a fala; `0` desliga.
- **Uma tentativa e prazo curto** (`YUI_TTS_OMNIROUTE_TIMEOUT_MS`, 10 s com ele quente). Rede, 401, 429, 5xx, resposta vazia, áudio inválido ou mudo, ou demora: o próximo provedor da ordem fala, sem erro para a pessoa, e o log ganha **uma linha** com o código, o status e o tempo (nunca o texto, a chave ou o endereço). Se o provedor falhar 3 vezes em 2 minutos, ele é pulado por 10 minutos.
- **Teto por dia** (`YUI_TTS_OMNIROUTE_TETO_DIA`, 400): cada frase falada é uma chamada. Passado o teto, o próximo provedor assume até o dia seguinte. O contador fica só na memória do bot (reiniciar zera).
- **Cache** de RAM das falas repetidas (até 40 entradas, 10 minutos): poupa a cota. Texto sensível nunca entra no cache.
- **Latência:** cada fala logada tem `ms_rede` e `ms_total` (só números). O áudio do Gemini chega pronto (WAV), então o tempo é o da chamada inteira por frase (alguns segundos, estimativa ainda não medida com o OmniRoute real: os números do log mostram o valor verdadeiro).
- **Modelo, voz e estilo** vêm das chaves `YUI_TTS_OMNIROUTE_MODELO`, `YUI_TTS_OMNIROUTE_VOZ` e `YUI_TTS_OMNIROUTE_ESTILO` (o nome do modelo e da voz são só repassados). A instrução de estilo (em inglês) e as marcas `<short pause>`, `<long pause>`, `<laugh>` e `<sigh>` só entram para modelo do Gemini ou quando o estilo está definido; para outros modelos o texto vai puro. O áudio pode vir em WAV ou MP3 (escolhido pelo Content-Type; o MP3 passa pelo `ffmpeg`).
- **Acabamento da voz (`YUI_VOZ_DSP`, desligado por padrão).** Um filtro fixo do FFmpeg, aplicado ao áudio depois que o provedor o gera e antes de tocar na call ou de devolver o WAV ao Yui Desktop (módulo `src/services/tts/dsp.js`). `claro`: passa-alta, realce suave perto de 2,8 kHz, compressão leve e limitador (mais presença e volume nivelado). `suave`: passa-alta, corte de agudos acima de 9,5 kHz, compressão leve e limitador. `desligado`: o áudio cru. Os dois perfis compensam o volume que o compressor tira (+5 dB) e o limitador segura o pico em -1,5 dBFS, então a fala sai com o mesmo volume médio do áudio cru. Os filtros são textos fixos do código, nunca montados a partir de entrada. Se o FFmpeg não existir, passar do prazo (3 s), sair com erro ou devolver um áudio de tamanho estranho, a Yui fala com o áudio original e registra um aviso (no máximo um por motivo a cada 10 minutos, só com palavras fixas). O Yui Desktop usa o FFmpeg de `FFMPEG_PATH`; sem essa chave, fica o áudio cru. As falas fixas em cache guardam o perfil na chave, então trocar o acabamento não repete áudio antigo. Para ouvir a diferença sem a call: `node scripts/amostra-voz-dsp.mjs entrada.wav` grava `cru.wav`, `claro.wav` e `suave.wav` em `logs/amostras-voz/`.

**Privacidade**
- O texto falado sai do computador da Yui para o OmniRoute e, por ele, para o serviço de voz (hoje o Google). No plano gratuito do Google esse conteúdo pode ser usado por eles para melhorar produtos.
- Texto **sensível** (resposta de conversa privada, com memória pessoal) **nunca** vai ao OmniRoute com `YUI_TTS_OMNIROUTE_SENSIVEL=false` (o padrão): se a fala for permitida, sai pelo provedor local (e na call pública a regra do passo 5 nem deixa falar conteúdo sensível, então hoje esta chave não muda o que a Yui diz em voz alta). Com `true` ele vai: é uma **exceção explícita**, nunca o padrão. Quem a liga aceita que esse conteúdo passe pelo Google; **no plano gratuito (chaves gratuitas do AI Studio) o conteúdo enviado pode ser usado por eles para melhorar produtos**. Para conteúdo sensível o recomendado é um projeto Google com cobrança (os termos de dados são outros); continuar nas chaves gratuitas é um risco aceito por quem liga a chave. O texto sensível não é guardado no cache.
- **Cada uso da exceção fica registrado**: um contador (no diagnóstico da fala, bloco `omniroute`: `sensitiveSent`) e uma linha de log `fala sensível enviada ao OmniRoute (total=N)`. O log nunca leva o texto, trecho dele, tamanho nem hash.
- **Credenciais nunca vão à síntese**, nem com a exceção ligada: texto com cara de chave de API, token (inclusive de bot do Discord), `Bearer`, hexadecimal longo ou senha, ou que contenha o valor de uma variável de segredo, passa pelo mascaramento de segredos da Yui e é falado **só pelo provedor local** (que não sai do computador); o evento é contado (`secretBlocked`, no mesmo diagnóstico) e o log leva só um número. Vale para o OmniRoute, o Azure e o Edge.
- Esta chave só escolhe para onde o texto pode ir: a regra de nunca falar conteúdo sensível numa call pública (passo 5) continua valendo à parte.

## ⚡ 9d. Voz com a chave paga do Gemini

A mesma **Leda**, direto no Google e sem passar pelo OmniRoute. Resolve duas coisas: a cota gratuita, que acaba depois de poucas falas por dia, e parte da espera. Medido em 30/12/2026, com três frases por modo: a frase completa chegou em 1,7 s, contra 3,0 s do pedido feito do jeito antigo.

1. Tenha a [chave paga do Gemini](GATEWAY.md#chave-paga-do-gemini) cadastrada e ligada.
2. Em **Configurações → Voz**, ligue **Voz com a chave paga** (`YUI_TTS_GEMINI`). Só a voz é religada, depois de a fala em curso terminar.
3. O teto dela (`YUI_TTS_GEMINI_TETO`, 5 dólares por mês, dentro do teto da chave paga) fica nas **Opções avançadas**. Cinco dólares dão umas três horas de fala no Flash.

- **Se você escreveu `YUI_TTS_PROVIDERS` à mão**, ponha `gemini` no começo da lista (por exemplo `gemini,omniroute,sapi`). Fora dela, a chave paga não é usada, e o log avisa.
- **Quem usa:** a fala na call do Discord e o botão de ouvir a resposta no Yui Desktop e no celular.
- **Se falhar ou chegar ao teto**, o OmniRoute assume (se ele estiver ligado, [passo 9c](#-9c-voz-pelo-omniroute-gemini-tts)). Como a voz é a mesma, isso vale até no meio de uma resposta. Os outros provedores (voz diferente) só entram na resposta seguinte.
- **Modelo** (`YUI_TTS_GEMINI_MODELO`): o Flash é a voz de sempre; o Flash-Lite começou ainda mais rápido na medição (frase completa em 1,1 s) e custa um terço a menos.
- **Tocar enquanto chega** (`YUI_VOZ_AOS_POUCOS=ativo`, desligada por padrão, só na call do Discord): a 1ª frase começa assim que há 240 ms de som prontos, em vez de esperar ela inteira. As outras frases já são geradas enquanto a anterior toca. O som é o mesmo, com o volume dessa frase até 1 dB mais baixo (o ajuste fino do volume precisa da frase toda). Se o Google cair com a frase no ar, ela para, e depois de uma pausa recomeça inteira pelo OmniRoute.
- **A voz** é a de `YUI_TTS_OMNIROUTE_VOZ`. A instrução de estilo (`YUI_TTS_OMNIROUTE_ESTILO`) não se aplica: este modelo lê o texto ao pé da letra.
- **O gasto** é uma estimativa, pelos números que o Google devolve e pela tabela de `src/gateway/gastoPago.js`. Fala interrompida ou que passou do prazo conta como cheia.
- **Privacidade:** as mesmas regras do passo 9c, com a mesma chave para o texto sensível (`YUI_TTS_OMNIROUTE_SENSIVEL`). O pedido vai com `store: false`, para o Google não guardar a conversa.

---

## 🚀 10. Uma voz melhor, no futuro

> ✅ **Já feito:** a voz neural da nuvem (Francisca/Thalita) está disponível com `YUI_TTS_CLOUD=true`; veja as variáveis `YUI_TTS_EDGE_*` em [Variáveis de ambiente](ENVIRONMENT.md#-fala-da-yui-na-call-tts-local). Ela usa um acesso não oficial da Microsoft, que pode mudar sem aviso (por isso a voz do Windows fica de reserva). O Piper continua como ideia futura.

A voz Maria é clara, mas **robótica**. Das melhorias previstas, uma já foi feita e outra **ainda não** (e exige a sua aprovação, porque baixa arquivos grandes):

- **Piper** (voz neural local, ainda não feito): ~100 a 250 MB de download. As vozes pt-BR dele são provavelmente **masculinas**, então precisa ouvir amostras antes de decidir. Rodaria como um processo local sem porta de rede.
- **Edge TTS** (nuvem, voz feminina natural, **já feito**): usa uma API não oficial da Microsoft; o texto falado sai do computador da Yui. Fica desligado por padrão (`YUI_TTS_CLOUD=false`). O **Azure Speech** (oficial) entrou junto; veja o [passo 9b](#-9b-azure-speech-oficial-como-criar-a-chave).

Hoje só `piper` em `YUI_TTS_PROVIDERS` é ignorado (com um aviso no log); `sapi`, `edge` e `azure` funcionam. Quando quiser testar o Piper, é só pedir.

---

## ✅ 11. Testes

```powershell
npm run test:tts
```

Roda as 7 suítes do TTS em sequência (cerca de 1 minuto): texto, áudio, motor, saída, ponta a ponta, integração com o bot (voz, inicialização e rádio) e o lado da IA (ferramentas bloqueadas por voz, persona e fila). Dá 974 verificações. Não usam rede nem o Discord; só a de áudio abre a voz do Windows por alguns segundos, sem tocar som.

Cada uma também roda sozinha: `npm run test:tts-text`, `test:tts-audio`, `test:tts-engine`, `test:tts-output`, `test:tts-pipeline`, `test:tts-integration` e `test:tts-ia`. A tabela do que cada uma cobre está em [README_TESTES.md](../../README_TESTES.md). As vozes da nuvem têm testes próprios, também sem rede e fora do `test:tts`: `npm run test:tts-edge` e `npm run test:tts-azure`.

**Ponta a ponta (opcional, fora do `test:tts`):**

```powershell
npm run test:tts-e2e            # modo rápido: 13 cenários e a auditoria final, cerca de 3 minutos
npm run test:tts-e2e -- --full  # todos (51 cenários e a auditoria), cerca de 15 minutos
npm run test:tts-e2e -- S1 S8   # só os cenários indicados
```

Liga as peças **reais** sem o Discord: voz Maria do Windows falando como se fosse uma pessoa, receptor de voz real do `@discordjs/voice`, `voiceHandler`, fila da IA, `llmHandler`, serviço de TTS, `AudioPlayer` e conexão de voz reais (só o gateway do Discord, a rede, a IA e a transcrição são falsos). Roda em tempo real e confere o texto no chat, os pacotes de áudio enviados, os logs (sem texto de ninguém) e o isolamento (nada é escrito no projeto). Se o PC não tiver a voz pt-BR, ele se pula sozinho com saída 0.
