# 🧭 Yui Gateway — servidor de IA próprio

Um servidor de IA **compatível com a API OpenAI**, no estilo do OmniRoute, que roda dentro da própria Yui. Ele recebe um pedido e tenta vários provedores gratuitos ou baratos em ordem, **trocando sozinho** para o próximo quando um falha. Código em `src/gateway/`.

Ele tem **dois usos**, com o mesmo roteador:

1. **Dentro da Yui** (sempre que houver provedor configurado): o AI Manager e o rádio chamam o gateway direto, sem HTTP e sem chave. É o **caminho único** de IA de texto da Yui.
2. **Como servidor HTTP** (`YUI_GATEWAY_ENABLED=true`): qualquer app (o seu `omniroute_client.py`, scripts, ferramentas de IA) usa `http://127.0.0.1:20130/v1` como se fosse a OpenAI.

```
Pergunta → YUI GATEWAY
                │
                Groq → Gemini → Hugging Face → OpenRouter → Cloudflare → Together → Pollinations
                     (por prioridade; cada um com failover, rodízio de chaves e descanso)
```

---

## ⚙️ Provedores

Entram **somente os que têm chave válida no `.env`** (chaves com menos de 10 caracteres são tratadas como "não configuradas"). O Pollinations é grátis e sem chave.

| Provedor | Variáveis | Modelos padrão |
|----------|-----------|----------------|
| **Groq** | `GROQ_API_KEY` e/ou `GROQ_API_KEYS` (várias: `a,b`) | `GROQ_MODEL` (padrão `openai/gpt-oss-120b`) e `openai/gpt-oss-20b` |
| **Google Gemini** | `GEMINI_API_KEY` ou `GEMINI_API_KEYS` | `GEMINI_MODEL` e `GEMINI_MODEL_FALLBACK` (padrão `gemini-flash-lite-latest` e `gemini-flash-latest`) |
| **Hugging Face** | `HF_TOKEN` | `HF_MODEL` (padrão `Qwen/Qwen2.5-72B-Instruct`) |
| **OpenRouter** | `OPENROUTER_API_KEY`, `OPENROUTER_MODELS` | `meta-llama/llama-3.3-70b-instruct:free` |
| **Cloudflare** | `CLOUDFLARE_API_TOKEN` **e** `CLOUDFLARE_ACCOUNT_ID` | `CLOUDFLARE_MODEL` (padrão `@cf/meta/llama-3.1-8b-instruct-fast`) |
| **Together** | `TOGETHER_API_KEY` | `TOGETHER_MODEL` (padrão `meta-llama/Llama-3.3-70B-Instruct-Turbo-Free`) |
| **Pollinations** | nenhuma (grátis, **anônimo**) | `openai` |

> ⚠️ **Gemini:** o Google aposentou o `gemini-2.5-flash` e o `gemini-2.5-flash-lite` para contas novas (erro 404). Se o `.env` ainda tiver esses nomes, a Yui usa o apelido atual (`…-latest`) e avisa no log. Corrija `GEMINI_MODEL` e `GEMINI_MODEL_FALLBACK` no `.env`.

Ajustes opcionais:

```env
YUI_GATEWAY_DISABLE=pollinations,together        # desliga provedores
YUI_GATEWAY_PRIORITY=gemini,groq                 # ordem de preferência (os demais vêm depois)
YUI_GATEWAY_ORDEM=gemini/gemini-flash-lite-latest,groq  # ordem por modelo; vence a de cima (a escolhida no app vence esta)
YUI_GATEWAY_COMBOS={"rapido":["groq/openai/gpt-oss-20b","gemini/gemini-flash-lite-latest"]}
YUI_GATEWAY_CUSTOM=[{"id":"meu","baseUrl":"https://x.com/v1","apiKeyEnv":"MEU_KEY","models":["m1"],"priority":15}]
```

Em `YUI_GATEWAY_CUSTOM` a chave **nunca** vai no JSON: só o nome da variável (`apiKeyEnv`) que a contém.

### Chave paga do Gemini

Uma chave de um projeto do Google **com cobrança** não deve entrar em `GEMINI_API_KEYS`: o rodízio a gastaria junto com as gratuitas. Ela é um provedor à parte, o `gemini-pago`:

1. No Yui Desktop, **Inteligência → Provedores e chaves → Google Gemini (chave paga)**: cole a chave.
2. Em **Configurações → Inteligência**, ligue **Chave paga do Gemini** (`YUI_GEMINI_PAGO`). O **teto por mês** (`YUI_GEMINI_PAGO_TETO`, em dólares; padrão 10) fica nas **Opções avançadas**.

- Quem usa: as conversas (DM, servidores e voz), as pesquisas e a leitura de imagens, só quando as gratuitas não respondem: ela é a última da fila. Para ela responder antes, mude a Ordem das IAs.
- A voz também pode usá-la (`YUI_TTS_GEMINI`, desligada), e aí ela vem primeiro, com um teto só dela: veja [TTS.md](TTS.md#-9d-voz-com-a-chave-paga-do-gemini).
- Quem não usa: o chat público da live, o que a Yui faz por conta própria (iniciativa, conversa espontânea num servidor, comentários, tarefas de fundo), a Programadora, o laboratório e as conversas com ferramentas do Desktop, do celular e da DM. Estas usam a lista `YUI_DESKTOP_AGENTE_MODELO` e só gastam se você escrever `gemini-pago/...` nela. Na DM, quando essa lista falha, a conversa comum responde, e ela sim pode usar a chave paga.
- Ela ganha uma tentativa além das 4 de sempre, para ser alcançada mesmo quando as gratuitas gastam todas.
- O gasto é uma **estimativa** pelos tokens de cada resposta, com a tabela de preços em `src/gateway/gastoPago.js`. Aparece no nome da chave na tela e quando você pergunta "quanto já gastei do Gemini?". Se o arquivo da conta não puder ser lido, a chave paga para. O saldo de verdade fica no AI Studio: ponha um teto lá também.

### Mudar a ordem pelo app

No Yui Desktop: **Configurações da Yui → Inteligência → Ordem das IAs**. Arraste e pronto: vale na hora, sem reiniciar. São três filas, porque cada uma tem a sua lista:

| Fila | Onde vale | De onde vem a lista |
|---|---|---|
| **Conversas** | DM, servidores, voz, celular e as tarefas da Yui | Os provedores ligados, modelo a modelo |
| **Chat do Desktop** | O chat da Yui no Yui Desktop | `YUI_DESKTOP_AGENTE_MODELO` (só a ordem muda pelo app) |
| **Programadora** | A Yui Programadora | `YUI_DESKTOP_SUBAGENTE_MODELO`; sem ela, usa a do Desktop |

- Cada pedido faz até **4 tentativas**, de cima para baixo, pulando quem está descansando. Um provedor com várias chaves gasta uma tentativa por chave.
- A ordem não muda a privacidade: um provedor anônimo ou sem conversas pessoais continua sem recebê-las, mesmo em primeiro. A única exceção é a de sempre: a NVIDIA atende a Programadora quando `YUI_DESKTOP_SUBAGENTE_NVIDIA=ativo`.
- Provedor desligado guarda o lugar dele; provedor novo entra no lugar normal, entre os que você não moveu.
- O que vem **antes** da fila continua vindo antes: os perfis de `YUI_IA_PERFIS`, a rota privada local e um `AI_MODEL` diferente de `auto`.
- Fica em `secrets/ai-providers.json`. "Voltar para a ordem normal" apaga a escolha.

---

## 🧠 Como ele decide

**Escolha do modelo** (campo `model` do pedido):

| Valor | O que faz |
|-------|-----------|
| `auto` (ou vazio) | Todos os provedores, na ordem de prioridade |
| `smart` / `fast` | Só modelos "inteligentes" ou "rápidos" (cai em `auto` se não houver) |
| `nome-de-combo` | A lista que você definiu em `YUI_GATEWAY_COMBOS` |
| `provedor` | Só os modelos daquele provedor (ex.: `gemini`) |
| `provedor/modelo` | Exatamente aquele (aceita até modelos fora da lista, ex.: `groq/llama-3.3-70b-versatile`). **Não** cai em outro provedor |

**Failover e descanso** (disjuntor):

| O que aconteceu | O que o gateway faz |
|-----------------|---------------------|
| Erro de rede, tempo esgotado (25 s), 5xx | Passa para o próximo; o **provedor inteiro descansa** 30 s, depois 1 min, 2 min... até 15 min; um sucesso zera |
| 429 (limite) | Tenta **outra chave do mesmo provedor**; a chave limitada descansa (respeita `Retry-After`, padrão 60 s) |
| 401/403 (chave inválida) | A chave descansa 10 min |
| 402 (sem créditos) | O provedor inteiro descansa 30 min |
| 404 (modelo inexistente) | Só aquele modelo descansa 30 min |
| Resposta vazia (ex.: poucos tokens) | Tenta outro modelo; só esse modelo descansa 15 s |
| 400/422 (erro do pedido) | **Não** pune o provedor; se todos recusarem, devolve o 400 |

Limites por pedido: até **4 tentativas** e **60 s** no total. Se todos estiverem descansando, responde **503** dizendo em quantos segundos tentar de novo.

**Privacidade:** conversas **sensíveis** (contexto pessoal: você em DM, canal privado ou no app) **nunca** vão para provedores marcados como anônimos (Pollinations). Os demais provedores recebem o texto, como sempre aconteceu na cadeia atual; para dados realmente privados o caminho é IA local. O gateway **não registra** prompts nem respostas, e mensagens de erro passam por um filtro que esconde chaves.

---

## 🌐 Servidor HTTP (compatível com OpenAI)

Ligue no `.env` e reinicie a Yui:

```env
YUI_GATEWAY_ENABLED=true
YUI_GATEWAY_KEYS=uma-chave-longa-com-16-ou-mais-caracteres      # várias: "a,b"
# opcionais:
YUI_GATEWAY_HOST=127.0.0.1
YUI_GATEWAY_PORT=20130
```

Sem `YUI_GATEWAY_KEYS` (ou sem nenhum provedor configurado) o servidor **não sobe** (nunca fica aberto). Em produção ele roda no mesmo computador da Yui (desde 02/12/2026, o Neon), em `127.0.0.1:20130`. Gere uma chave com `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.

| Rota | Função |
|------|--------|
| `GET /health` | Público; só diz que está no ar |
| `GET /v1/models` | `auto`, `smart`, `fast`, seus combos e todos os `provedor/modelo` |
| `POST /v1/chat/completions` | Chat, com ou sem `"stream": true` (SSE). Devolve `x_gateway` com o provedor que respondeu e, se algum falhou antes, `failures` (provedor, modelo, código e tipo, sem a mensagem) |
| `GET /v1/gateway/status` | Saúde de cada provedor e modelo, descansos e contadores (nunca as chaves) |

```bash
curl http://127.0.0.1:20130/v1/chat/completions \
  -H "Authorization: Bearer $YUI_GATEWAY_KEY" -H "Content-Type: application/json" \
  -d '{"model":"auto","messages":[{"role":"user","content":"Oi!"}]}'
```

Em qualquer biblioteca OpenAI, use `base_url = http://127.0.0.1:20130/v1` e a sua chave. **Streaming:** o failover acontece **antes do primeiro byte**; se o provedor cair no meio do texto, o cliente recebe um aviso e a conexão encerra (não dá para trocar de provedor no meio de uma resposta).

Segurança: escuta só em `127.0.0.1`; chave obrigatória em tudo (comparação em tempo constante); corpo máximo de 2 MB (acima disso responde `413`); 120 requisições/min por chave. Para acessar de outro aparelho, use o Tailscale (`tailscale serve`) e nunca abra a porta na internet.

---

## 🛠️ Painel

Na aba **Admin → IA** do app você vê cada provedor e modelo (disponível ou descansando, acertos, falhas e o último erro) e pode **zerar os descansos** depois de resolver um problema de chave ou crédito. Rotas: `GET /v1/admin/gateway` e `POST /v1/admin/gateway/reset` (só o dono).

A mesma aba também **configura** os provedores: colar chaves, ligar/desligar, testar e cadastrar provedores próprios, como o **OmniRoute** (modelo pronto: `http://127.0.0.1:20128/v1`, modelo `free-stack`; no computador da Yui o OmniRoute roda justamente nessa porta, como um gateway de IA externo, separado do Yui Gateway). As chaves ficam em `secrets/ai-providers.json` e valem na hora. Para o OmniRoute (ou qualquer roteador próprio) há duas opções importantes: **"Colocar logo após o LM Studio"** (vai para o começo da fila do Gateway) e **"Sem conversas pessoais"** (ligado por padrão no modelo do OmniRoute, porque ele repassa para serviços de terceiros e suas conversas privadas só devem ir a provedores com conta sua). Dica: se o combo `free-stack` estiver instável, use `auto/best-fast` e `auto/best-chat`, que costumam responder em segundos. Detalhes e proteções em [Yui API](YUI_API.md#provedores-de-ia-chaves-e-provedores-próprios).

## 🎛️ Perfis de IA (etapa 9)

Com o cérebro separado, o cérebro pode escolher um **perfil de IA** por tipo de tarefa (conversa, rápido, pesquisa, raciocínio, privado, visão) e cada perfil aponta para um **combo do OmniRoute**: quem escolhe o provedor é o OmniRoute, não o Yui Gateway. O perfil usa o provedor cadastrado na Yui (como o `omniroute` deste painel, anônimo) e faz UMA chamada com o modelo do perfil; se a rota de um perfil geral falha, a conversa cai na cadeia de hoje (este Gateway). O perfil **privado** exige um provedor **não anônimo** e uma verificação prévia, e **nunca** cai em outra rota. **Nada vem ligado** e nenhum combo do OmniRoute foi mexido: veja [as variáveis](ENVIRONMENT.md#perfis-de-ia-e-o-omniroute-etapa-9-só-local-só-com-provedores-falsos-nos-testes) e o [relatório da etapa 9](../relatorios/RELATORIO_ETAPA9_PERFIS_IA.md). Guia completo da configuração, da rota privada, da rota de administração que pede a nova verificação e do script que testa o cabeçalho do OmniRoute: [Perfis de IA e a rota privada](PERFIS_IA.md). Há também, à parte e desligada por padrão, a **IA local para a conversa privada** (`YUI_IA_LOCAL_PRIVADA`): um modelo pequeno num computador do dono que atende primeiro as chamadas privadas e, se não responder, ou fecha a conversa privada com um aviso (`fechar`, o padrão) ou devolve a mesma chamada à cadeia (`nuvem`, com o risco de o conteúdo privado chegar à nuvem); nunca mexe no perfil `privado` do OmniRoute: [seção 8 do mesmo guia](PERFIS_IA.md#8-ia-local-para-a-conversa-privada).

## 🧪 Testes

```bash
npm run test:gateway     # 42 testes: provedores, roteamento, failover, chaves, streaming e servidor
```

Os testes usam provedores falsos (inclusive um servidor HTTP de verdade) e **não chamam nenhum provedor real**.

## Limitações atuais

- As estatísticas ficam em memória e zeram ao reiniciar a Yui.
- Não há controle de custo/cota por provedor, só reação a erros (429/402).
- O AI Horde (texto) foi aposentado junto com a cadeia antiga. A geração de imagens (`HORDE_IMAGE_API_KEY`) não mudou.
- Chamadas de ferramentas (`tools`) são repassadas ao provedor, mas a Yui continua usando o formato em texto.
