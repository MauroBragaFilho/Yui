# Acesso fora do Tailscale pelo Tailscale Funnel, 30/11/2026

**Decisão do Braga (30/11):** acessar a Yui pelo celular sem deixar a VPN ligada e sem gastar nada. Escolheu o Funnel do Tailscale: grátis, sem domínio, com o https terminando no próprio notebook (ponta a ponta).

**Isto muda a decisão de 19/11** ("celular só pelo Tailscale, falha fechada"). Por isso:
- o código entra **DESLIGADO**;
- só é ligado depois que o Braga habilitar o Funnel no painel do Tailscale e pedir a chave do app;
- a recomendação é que a Liz revise antes de ligar.

## 1. Como fica

```
celular (sem Tailscale) ── https://notebook-yui.taild52b5a.ts.net:8443 ──► Funnel (o https termina no notebook)
                                                                             └─► http://127.0.0.1:3945 (porta PÚBLICA da Yui)
celular/Desktop (com Tailscale) ── https://notebook-yui.taild52b5a.ts.net:3939 ──► a porta de sempre (nada muda)
```

O Funnel é ligado no notebook com `tailscale funnel --bg --https=8443 http://127.0.0.1:3945`. Isso fica com a gente, depois do OK.

## 2. Servidor

### 2.1 Interruptor e porta

- **`YUI_ACESSO_PUBLICO`:** `off` (padrão) ou `ativo`.
- **`YUI_ACESSO_PUBLICO_PORTA`:** padrão `3945`.
- A porta pública escuta **SÓ em 127.0.0.1**. Ela é um servidor HTTP à parte, no mesmo processo que já atende a API (veja onde o `server.js` sobe a porta 3939), e só existe com `ativo`.

### 2.2 O que a porta pública faz, nesta ordem

1. **Só caminhos que começam com `/v1/desktop/`.** O resto responde 404 `{error:{code:'rota-inexistente'}}`, sem outro detalhe.
2. **A chave do app vem antes de tudo**, no cabeçalho `X-Yui-Chave-App`.
   - A comparação é pelo SHA-256 da chave, com `crypto.timingSafeEqual`, contra o hash guardado em `<DATABASE_DIR>/acesso-publico.json`, no formato `{ "hash": "<hex>", "prefixo": "<4 primeiros caracteres>", "criadaEm": <ms> }`, gravado de forma atômica e com permissão restrita.
   - Sem chave guardada: 503 `{error:{code:'acesso-publico-sem-chave'}}`.
   - Chave ausente ou errada: 401 `{error:{code:'chave-app-invalida'}}`.
3. **Freio por IP real.** O IP real é o ÚLTIMO valor de `X-Forwarded-For`, como no `authFailKey` do `server.js`, porque quem conecta na 3945 é o próprio `tailscaled`.
   - 10 chaves erradas em 15 min dão 429 a esse IP por 1 h, sem nem olhar a chave.
   - Há também um teto geral de 300 pedidos por minuto na porta pública: acima disso, 429.
4. **Passou:** o pedido segue para o MESMO despacho que `/v1/desktop/*` já tem (pareamento, token de aparelho, chat, conversas, telas, autorizador), sem caminho novo de autenticação.
   - O pedido conta como origem REMOTA.
   - A auditoria leva `via: 'publico'` (onde já se audita, acrescente esse campo).
   - O cabeçalho `X-Yui-Chave-App` é retirado antes do despacho.
   - Os limites de corpo continuam os mesmos.
5. **Auditoria `acesso.publico`, sem conteúdo:** `{ resultado: 'ok'|'chave-invalida'|'sem-chave'|'bloqueado'|'caminho-fora'|'limite', ip: <hash curto do IP> }`.
   - Recusas: no máximo 1 linha por IP por minuto.
   - `ok`: não auditar cada pedido (o despacho já audita).

### 2.3 A chave pelo chat (regra do dono: toda função também funciona pela conversa)

Só o dono, e só na DM:
- **"gera a chave do acesso público"** (e variações: "cria", "nova"):
  - gera 32 bytes aleatórios em base64url, guarda só o hash e responde a chave na DM;
  - junto vai o aviso "Digite esta chave no app do celular (Conta → Acesso fora de casa) e depois apague esta mensagem. Ela não aparece de novo.";
  - se já existe uma chave, pede confirmação ("sim, trocar"), e a nova invalida a antiga.
- **"revoga a chave do acesso público"**: apaga o arquivo, e a porta passa a recusar tudo.
- **"status do acesso público"**: diz se está ligado, o prefixo da chave, quando foi criada, a porta, e quantas recusas houve na última hora.

Siga o padrão das outras funções do dono pela DM (procure como "meus aparelhos do desktop" e "revoga o aparelho" são tratados em `src/core/desktop/aparelhos.js` e por onde eles entram no fluxo da DM). Pedido fora da DM ou de outra pessoa: a Yui não reconhece a frase, e ela segue o fluxo normal.

### 2.4 Pareamento pelo público

Funciona como hoje: o código chega na DM e o dono responde "sim CÓDIGO". O texto da DM acrescenta "(pela internet, fora do Tailscale)" quando o pedido veio pela porta pública.

## 3. Celular (`apps/yui-app/movel/`)

- **Endereços do build** (`EXPO_PUBLIC_YUI_SERVER_URLS`, em ordem):
  - `https://notebook-yui.taild52b5a.ts.net:3939` (Tailscale);
  - `https://notebook-yui.taild52b5a.ts.net:8443` (público).
  - Os dois são https `.ts.net`, que as regras atuais já aceitam.
- **Chave do acesso fora de casa:** um campo de senha (com mostrar/ocultar) na Conta e na tela de pareamento. Guardada no SecureStore.
  - O cabeçalho `X-Yui-Chave-App` vai **SÓ** para o endereço público, nunca para o do Tailscale.
- **Escolha do caminho:**
  - tenta o Tailscale com prazo curto de conexão (3 s);
  - se não alcançar (erro de rede ou prazo), usa o público, desde que haja chave;
  - lembra o caminho que funcionou por 5 minutos.
  - O token do aparelho vale nos dois caminhos: é o mesmo servidor.
- **Mensagens:**
  - **401 `chave-app-invalida`:** "A chave do acesso fora de casa está errada. Peça uma nova na DM da Yui: 'gera a chave do acesso público'."
  - **503 `acesso-publico-sem-chave`:** "O acesso fora de casa ainda não foi ligado."
  - **Sem Tailscale e sem chave:** "Abra o Tailscale ou cadastre a chave do acesso fora de casa."
- **Na Conta:** mostra qual caminho está em uso ("Tailscale" ou "Internet (Funnel)").

## 4. Segurança (para a Liz)

- **Exposição:** a porta pública só existe com `YUI_ACESSO_PUBLICO=ativo` e com o Funnel ligado no notebook. Desligar é um comando: `tailscale funnel --https=8443 off`, ou `off` na chave.
- **Camadas:**
  1. chave do app (antes de tudo);
  2. só `/v1/desktop/*`;
  3. token do aparelho;
  4. pareamento só com "sim CÓDIGO" na DM;
  5. limites de pedidos e freio por IP.
- **Criptografia:** o https termina no notebook. Nem o Tailscale nem a Cloudflare leem o tráfego.
- **Fraqueza:** não há proteção contra enxurrada de acessos na frente (um notebook com 4 GB). O freio por IP e o teto geral ajudam; se acontecer, desligar o Funnel.
- **Vazamento da chave:** revogar pela DM e gerar outra. Se vazar junto com o celular, revogar também o aparelho ("revoga o aparelho X").
