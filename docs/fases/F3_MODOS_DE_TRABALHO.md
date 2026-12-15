# Frente 3: Modos de Trabalho (contrato para o Yui Desktop)

Chave do servidor: `YUI_MODOS_TRABALHO` (`off` padrão, ou `ativo`). Desligada, todas as rotas abaixo respondem 404 `modos-desligados` e a Yui não reconhece "modo X" em conversa.

## Ideia

- Cada máquina (Orion, Neon) tem o seu `workspace-presets.json`, escrito pelo dono. O Desktop daquela máquina é quem EXECUTA, localmente.
- O servidor (o cérebro) só guarda definições resumidas, estado e auditoria. Ele nunca guarda nem manda caminho, URL ou comando.
- A IA nunca escreve caminho, comando nem argumento: ela só escolhe o `id` de um modo já declarado.
- Fica fora da v1: shell, `fechar_processo`, argumentos, qualquer outro tipo de ação.

## O arquivo `workspace-presets.json`

```json
{
  "maquina": "orion",
  "modos": {
    "live": {
      "rotulo": "Modo live",
      "exigeConfirmacao": false,
      "acoes": [
        { "tipo": "abrir_app", "caminho": "C:\\Program Files\\obs-studio\\bin\\64bit\\obs64.exe" },
        { "tipo": "abrir_url", "url": "https://studio.youtube.com" },
        { "tipo": "volume_sistema", "valor": 40 }
      ]
    }
  }
}
```

O Desktop deve validar com as MESMAS regras de `src/core/modos/presets.js` (função `validarPresets`) antes de usar o arquivo. Regras:

- Só os campos acima. Qualquer campo desconhecido, em qualquer nível, reprova o arquivo inteiro.
- `maquina`: 1 a 32 letras, números, `_` ou `-`.
- No máximo 20 modos; id do modo casa com `^[a-z0-9_-]{1,32}$` (e não pode ser `__proto__` nem `constructor`).
- `rotulo`: 1 a 60 caracteres, sem quebra de linha. `exigeConfirmacao`: `true` ou `false` (obrigatório).
- `acoes`: de 1 a 10 por modo. Tipos permitidos:
  - `abrir_app`: `caminho` absoluto do Windows (`C:\...` ou `C:/...`), terminando em `.exe` ou `.lnk`, até 260 caracteres. Sem argumentos, sem `..`, sem `\\servidor`, sem `% & ; | " ' < > ? * ! , $` nem `^`, sem controle. Para abrir com argumentos, faça um `.lnk`.
  - `abrir_url`: `url` começando com `https://`, até 2000 caracteres, sem usuário e senha, sem espaço.
  - `volume_sistema`: `valor` inteiro de 0 a 100.
  - `yui_acao`: `id` de uma lista FECHADA. Na v1 a lista (`YUI_ACOES_PERMITIDAS`) está VAZIA: nenhuma ação existente da Yui roda no PC do dono sem aprovação própria, então todo `yui_acao` é recusado até o dono pedir uma.
- Arquivo de no máximo 64 KB.

## Rotas (todas com o token de ACESSO do aparelho, só o dono)

Os erros seguem o formato de sempre: `{ "error": { "code", "message" } }`.

### `POST /v1/desktop/modos/declarar`

Corpo: o arquivo de presets inteiro (o mesmo JSON de cima, sem envelope). Chame ao abrir o app e sempre que o arquivo mudar.

- 200: `{ "ok": true, "maquina": "orion", "modos": [{ "id", "rotulo", "exigeConfirmacao", "tipos": ["abrir_app", ...] }] }`
- 400 `presets-invalidos`: `error.detalhes` traz a lista de motivos (posições e regras, nunca o conteúdo do arquivo). Uma declaração inválida NÃO apaga a anterior.
- 429: mais de 30 declarações em 10 minutos por aparelho.
- O servidor guarda SÓ id, rótulo, `exigeConfirmacao` e os TIPOS das ações, por aparelho (memória e `desktop-modos.json` na pasta de dados). Caminhos e URLs nunca saem do PC.

### `GET /v1/desktop/modos`

Os modos que ESTE aparelho declarou: `{ "maquina", "declaradoEm", "modos": [...] }`. Serve para os botões da tela Central (a ser feita no Desktop).

### `GET /v1/desktop/modos/ordens`  (polling)

Chame a cada 5 a 15 segundos. Quem não busca por 45 segundos conta como offline para a Yui. Resposta: `{ "ordens": [{ "id", "aparelho", "modoId", "criadoEm", "expiraEm" }] }`.

- Cada ordem sai UMA vez só. Entregar já é consumir: outra leitura ou uma reconexão nunca devolve a mesma ordem, então um preset nunca roda duas vezes. Se o Desktop perder a resposta, a ordem se perde (expira) e o dono pede de novo.
- `expiraEm` é `criadoEm` + 2 minutos. Não execute ordem com `expiraEm` no passado.
- Ordem que ninguém busca em 2 minutos expira, e a expiração fica na auditoria.
- A ordem só é emitida DEPOIS do "sim CÓDIGO" do dono na DM quando o modo tem `exigeConfirmacao: true` (o Desktop não participa disso: ele só vê a ordem quando já foi aprovada).

### Ordem na resposta do chat

Se o pedido veio do chat do Desktop (`POST /v1/desktop/chat/completions`, por exemplo "ativa o modo live"), a ordem vem na mesma resposta, no campo `yui_modo.ordem` (no JSON, e no último pedaço do SSE antes do `[DONE]`). Ela já conta como entregue: o polling não a devolve de novo. Se o modo exige confirmação, não vem ordem na resposta: ela aparece no polling depois do "sim CÓDIGO".

### `POST /v1/desktop/modos/resultado`

Corpo: `{ "ordemId": "<id>", "ok": true, "executadas": 3, "erro": "app-nao-achado" }`

- `ordemId`: o `id` da ordem. `ok`: booleano. `executadas`: inteiro de 0 a 10. `erro`: opcional; um CÓDIGO curto (`^[a-z0-9_-]{1,40}$`), nunca texto com caminho.
- 200 `{ "ok": true }`.
- 404 `ordem-inexistente`: não existe OU é de outro aparelho (a mesma resposta nos dois casos).
- 409 `ordem-nao-entregue` (ainda não saiu) ou `ordem-ja-concluida` (já recebeu resultado).
- 410 `ordem-expirada`: passou de 2 minutos.
- 400: campo desconhecido ou fora das regras.

## Como a Yui escolhe o PC

- No chat do Desktop: o alvo é o aparelho que mandou o pedido. Se ele não declarou o modo, a Yui diz quem tem e não manda para outro PC.
- Pela DM: 0 Desktops online com o modo = a Yui avisa que nenhum Desktop está disponível agora; 1 = vai para ele; 2 ou mais = pergunta "em qual PC?" e espera o nome (ou "modo live no neon"). Nunca chuta.
- Quando a pré-rota por código não decide, a IA tem a ferramenta `yui_modo_trabalho`, em que o argumento `modo` é um enum só com os ids declarados (e `maquina` só com os nomes dos PCs). Nessa via, a ordem chega pelo polling.

## Auditoria (evento `desktop.modos`)

Só ids e números: declarar (quantidade de modos, ações e tipos), pedido, ordem emitida, entregue, expirada, aprovação (aprovada, negada, expirada) e resultado (ok, falhou, `executadas`, código de erro). Nunca caminho, URL, rótulo nem texto livre.

## O que falta (no Desktop)

Ler e validar o `workspace-presets.json`, declarar, o polling, a execução local das ações (abrir app, abrir URL, volume), o resultado e os botões na Central.
