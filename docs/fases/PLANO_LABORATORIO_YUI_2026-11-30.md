# Plano: laboratório da Yui (cópia dos projetos para ela analisar, mexer e propor), 30/11/2026

**O pedido do Braga (30/11):** "fazer uma cópia das minhas pastas de projetos para o notebook da Yui, para ela analisar os códigos, propor melhorias, seguir de forma mais autônoma, ela mexendo em um código separado do principal, para testar essa parte dela".

Este é um rascunho para o Braga e para a Liz. Nada foi implementado. O ponto é crítico: a Yui passaria a mexer em arquivos e, talvez, a rodar código no servidor. Por isso a Liz precisa revisar antes de começar.

## 1. A ideia, em uma frase

O laboratório é uma **cópia** dos projetos, separada do original. Lá a Yui lê, entende, mexe e testa com autonomia. O que ela fizer volta para o Braga como **proposta** (a mudança e a explicação). Só ele decide se aplica no projeto de verdade.

## 2. O que já existe e o que pesa

| Item | Situação |
|---|---|
| Notebook da Yui | i7-4500U, **3,9 GB de RAM** (1,3 livre com a Yui rodando), **420 GB livres** no C:. Liga 24 h. |
| Yui Desktop no PC (Neon) | Já dá autonomia à Yui **dentro da pasta do projeto** (modo projeto). Fora dela, ela pede. Pelo Discord, nunca mexe em arquivos do PC. |
| Regra do Braga | "Quando for conectar um MCP direto no código da Yui do servidor, eu vou estar vindo falar contigo e com a Liz". O laboratório é ferramenta nova do servidor, então entra nessa regra. |
| Regra da Liz | A Yui pode recomendar ampliações, mas não conceder permissões a si mesma. As permissões do laboratório são dadas pelo dono, por escrito, com lista fechada. |

**A memória é o que mais limita.** Ler e analisar código é leve, porque a IA roda na nuvem. Instalar dependências e rodar build ou testes pesados não cabe no notebook. Exemplos:
- o próprio Yui Desktop, em Rust com Electron, não compila lá;
- um `npm install` grande deixa a Yui lenta.

## 3. Três caminhos

| | A. Laboratório no notebook | B. Cópia no PC, pelo Yui Desktop | C. Misto (recomendado) |
|---|---|---|---|
| Onde fica a cópia | `C:\YuiLab\projetos\` no notebook | uma cópia de trabalho (git worktree) ao lado do projeto, no PC | as duas |
| Quando ela trabalha | a qualquer hora, inclusive de madrugada sozinha | só com o PC ligado e o app aberto | analisa e propõe no notebook a qualquer hora; testa e aplica no PC |
| Rodar testes | só testes leves, sem instalar nada | sim, com a força do PC | testes no PC |
| Segredos | precisam ficar FORA da cópia (`.env`, chaves) | não saem do PC | não saem do PC; o notebook recebe a cópia filtrada |
| Trabalho novo | maior (cópia, filtro, executor isolado) | menor (o modo projeto já existe) | médio |

**Por que o C:** a autonomia que você quer, de ela analisar e propor sozinha, roda no notebook, que fica sempre ligado. O que é pesado ou arriscado (rodar o código e aplicar a mudança) fica no PC, onde já existe a guarda do Desktop e a força para testar.

## 4. Desenho do caminho C

### L0. Cópia filtrada (PC → notebook)
- Um script no PC copia os projetos escolhidos para `C:\YuiLab\projetos\<nome>`, pelo Tailscale.
- **Nunca vai junto:** `.env*`, `*.pem`, `*.key`, `credentials*`, `*token*`, `node_modules`, `dist`, `build`, `target`, `.gradle`, mídias grandes.
- Antes de enviar, roda uma busca de segredos (padrões de chave de API e token). Se achar algo, o arquivo fica de fora e o Braga é avisado.
- A cópia leva o `.git`, para ela poder comparar e gerar a proposta como diff. Nunca leva as credenciais do remoto, e ela nunca dá `push`.
- A cópia é atualizada quando o Braga pedir ("atualiza o laboratório") ou numa hora combinada.

### L1. Ferramentas de leitura e proposta (servidor, só o dono)
- `lab_listar`, `lab_ler` e `lab_buscar`: só leitura, só dentro de `C:\YuiLab\projetos`, com a regra de caminho igual à do Desktop (sem `..`, sem atalhos para fora).
- `lab_editar`: altera arquivos **só na cópia**.
- `lab_proposta`: junta as mudanças num diff com título, motivo, riscos e "como testar", e guarda numa fila de propostas.
- As propostas aparecem no app (Desktop e celular) e na DM, como aviso curto. Você abre, lê o diff e escolhe aplicar ou descartar.
- **Aplicar** acontece no PC, pelo Yui Desktop: ele traz o diff para uma cópia de trabalho do projeto e roda os testes lá. Antes de mexer no ramo principal, pede a sua aprovação, como já é hoje.

### L2. Rodar comandos leves no notebook (opcional; é o ponto mais sensível)
- **Usuário separado do Windows (`YuiLab`)**, sem acesso à pasta da Yui nem ao `.env` dela. Isso importa porque, se o comando rodasse com o usuário da Yui, um código do projeto poderia ler os tokens do bot.
- **Lista fechada de comandos:** `git status`, `git diff`, `node --test`, `npm test` (sem `install`).
- Limites: 2 minutos por comando, 1 GB de memória, sem internet, saída cortada.
- Sem isso, ela só lê e propõe, e os testes ficam no PC.

### L3. Autonomia
- **Ciclo de madrugada** (por exemplo às 03:00, longe da bateria da Groq às 02:30 e do Defender às 04:30), com orçamento de IA por noite:
  - escolhe um projeto da lista;
  - lê o que mudou desde a última análise;
  - gera até N propostas.
- **De manhã chega o resumo:** "analisei X, tenho 3 propostas".
- **Pelo Discord:** só pedir análise e ler o resumo. Editar e aplicar, nunca (mesma regra de hoje para os arquivos do PC).

## 5. Decisões do Braga (e da Liz onde é crítico)

1. **Quais projetos** entram no laboratório? Em `D:\Projetos` há 23 pastas. O tamanho medido não conta `node_modules`, mas conta saídas de build, e a cópia filtrada seria menor.
   - **Pequenos:** Braga Launcher, BDS Server, Portfólio, Drive, Braga Boost, Braga Link, Edvance, Games.
   - **Médios:** Braga AI Hub, OpenCut, Braga Music, Braga Frame, HomeFlix.
   - **Grandes:** Unity 1,3 GB, Braga Digital Studio Mobile 2,1 GB, LM Studio Tools 2,6 GB, Braga Digital Studio 2,8 GB, Yui 4,1 GB, GPS Gamer 4,6 GB, R3DCORE 13 GB, Yui Desktop 17 GB.
   - **Recomendação:** começar por 2 ou 3 pequenos ou médios, para testar o laboratório.
2. **Caminho:** A, B ou C (recomendado)?
3. **Rodar comandos no notebook (L2)?** Ou só ler e propor, com os testes ficando no PC? (Liz)
4. **Autonomia:** ciclo de madrugada sozinha, ou só quando você pedir?
5. **Onde chegam as propostas:** só no app, ou também um aviso na DM?
6. **GitHub:** ela continua sem acesso ao seu GitHub? (Recomendado: sim, sem acesso; a cópia vem do PC.)

### Decisões do Braga (30/11, fim da tarde)

1. **Projetos:** Braga Boost, Braga Link e a **própria Yui**. A cópia da Yui é filtrada: sem `.env`, `secrets/`, `database/` e `logs/`.
2. **Caminho:** **misto**. Ela analisa e propõe no notebook; testar e aplicar fica no PC, pelo Yui Desktop, com a aprovação do Braga.
3. **Comandos no notebook:** **não**. Ela só lê e propõe, e os testes rodam no PC. Sem a L2.
4. **Autonomia:** **as duas formas**. Trabalha sob pedido a qualquer hora e também no ciclo de madrugada, com orçamento de IA por noite.
5. **Propostas:** a proposta completa fica **no app** (Desktop e celular), e na DM chega só um aviso curto.
6. **GitHub:** **só leitura** (issues e PRs dos repositórios escolhidos). O token é de leitura e é digitado pelo Braga. Nunca escreve nem faz push.

**Pontos para a Liz:**
- a Yui ler o próprio código, ainda que filtrado;
- o token de leitura do GitHub;
- o ciclo de madrugada.

## 6. Previsão (pelas durações medidas)

| Fase | Tempo |
|---|---|
| L0 | ~1 h |
| L1 | ~2–3 h + revisão da Liz |
| L2 | ~2–3 h + revisão da Liz (usuário separado, permissões, testes de fuga) |
| L3 | ~1–2 h |

Cada fase pode ser publicada sozinha, sempre fora do horário de live.

## 7. Riscos

- **Segredo na cópia:** filtro e busca antes de enviar; se o arquivo for duvidoso, fica de fora.
- **Código do projeto rodando no servidor:** usuário separado, lista fechada de comandos, sem internet. Sem L2, esse risco não existe.
- **Memória do notebook:** nada de instalar nem compilar lá; o ciclo de madrugada tem limite.
- **Proposta errada aplicada:** aplicar é sempre no PC, com os testes e a sua aprovação.
