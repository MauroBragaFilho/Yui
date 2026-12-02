# Instalar o Ubuntu Server no notebook (yui-server): passo a passo para o Braga

Enquanto isso, a Yui segue rodando no Neon. Nada aqui mexe nela. Quando o Ubuntu estiver de pé e eu entrar por SSH, eu instalo a Yui e o `yui-data` e faço um ensaio. Só então, com o seu OK, a Yui sai do Neon e vai para o servidor.

**Tempo estimado:**
- 30 a 60 min seus: troca do disco, pendrive e instalação;
- depois, cerca de 1 h minha pelo SSH.

## 1. Antes de começar

1. **No Neon:** baixe a ISO do **Ubuntu Server LTS** (a mais nova, 26.04 ou 24.04) no site oficial, `ubuntu.com/download/server`.
2. **Grave a ISO num pendrive** de 4 GB ou mais com o Rufus ou o balenaEtcher. Isso apaga o pendrive.
3. **Se puder, use cabo de rede no notebook** durante a instalação. O Wi-Fi também funciona, mas pelo cabo é mais simples.

## 2. Trocar o disco

1. Desligue o notebook da tomada.
2. Troque o HD pelo SSD.
3. **Guarde o HD sem formatar**, com uma etiqueta como "HD antigo da Yui: não formatar". Ele é o backup completo e o caminho de volta.
   - Opcional: o notebook tem drive de DVD. Com um adaptador (caddy), o HD pode ficar dentro dele como segundo disco. Não é preciso.

## 3. Instalar

Ligue o notebook com o pendrive e, no ASUS, aperte **Esc** ao ligar para escolher o pendrive. Na instalação, escolha:

| Tela | O que escolher |
|---|---|
| Idioma e teclado | o que preferir; teclado "Portuguese (Brazil)" |
| Tipo | **Ubuntu Server** (não o "minimized") |
| Rede | cabo, que entra sozinho; ou o Wi-Fi da casa |
| Proxy e espelho | deixe como vier |
| Disco | **"Use an entire disk": o SSD**. Deixe o LVM como vier. **NÃO marque criptografia**: ela pede senha a cada vez que liga, e a Yui não voltaria sozinha depois de uma queda de luz |
| Perfil | nome: Braga; **nome do servidor: `yui-server`**; usuário: por exemplo `braga`; uma senha forte, que é sua (não me passe) |
| Ubuntu Pro | pular |
| SSH | **marcar "Install OpenSSH server"**; deixe a senha liberada por enquanto (eu desligo depois que a chave estiver no lugar); não importar identidade |
| Snaps | nenhum |

No fim, tire o pendrive e reinicie.

## 4. Primeiro acesso

1. **No notebook,** entre com o seu usuário e veja o IP com o comando `hostname -I`.
2. **No Neon,** ponha a chave que eu uso. Pede a sua senha uma vez. Troque `<IP>` pelo IP do notebook:

   ```powershell
   type $env:USERPROFILE\.ssh\notebook_yui.pub | ssh braga@<IP> "mkdir -p ~/.ssh && chmod 700 ~/.ssh && cat >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys"
   ```

3. **Administração sem senha (decisão sua).** Para eu instalar e atualizar sem pedir a sua senha a cada comando, o seu usuário precisa de `sudo` sem senha. É o mesmo poder que a conta Yui tinha no Windows pelo SSH. Se concordar, rode no notebook:

   ```bash
   echo "braga ALL=(ALL) NOPASSWD:ALL" | sudo tee /etc/sudoers.d/90-yui-admin && sudo chmod 440 /etc/sudoers.d/90-yui-admin
   ```

4. **Me avise o IP.** Daí em diante, eu sigo pelo SSH.

## 5. O que eu faço depois (com você só nos pontos marcados)

1. **Rodo o instalador** (`scripts/linux/instalar-yui-server.sh`):
   - pacotes, Node 24.14 e usuários;
   - pastas, serviços e firewall;
   - a tampa do notebook fechada **não** faz o servidor dormir.
2. **Tailscale:** eu instalo, e **você faz o login** pelo link que aparece. O nome fica `yui-server`.
3. **Instalo o `yui-data`**, com a pasta `conhecimento/`.
4. **Ensaio com token falso** no servidor (o mesmo teste do Neon). A Yui real segue no Neon.
5. **A troca** (com o seu OK, fora da live):
   - paro a Yui do Neon (um UAC seu);
   - levo o estado e o `.env` convertido;
   - subo no servidor;
   - confiro a saúde e o Discord.
   - O Discord fica uns 3 a 5 min fora.
6. **Depois, à parte:**
   - **App e Desktop:** um instalador do Desktop novo (~24 min) e um APK novo, com `yui-server.taild52b5a.ts.net`;
   - **Google:** você cadastra no console o novo endereço de retorno do OAuth;
   - **Limpeza do Tailscale:** tirar a máquina antiga `notebook-yui` e a linha `100.111.131.41 notebook-yui…` do arquivo hosts do Neon.

## Se der errado

- **O Ubuntu não instalou ou o SSD tem defeito:** volte o HD antigo para o notebook. Ele liga como antes, com o Windows e a Yui de lá desabilitada.
  - Para a Yui voltar a rodar no notebook, ela precisa ser religada (`121-neon-religar-notebook.ps1`, depois de parar a do Neon).
  - Atenção: a bateria do interpretador ainda está agendada nele. Se religar o notebook antes de 05/12, desabilite uma das duas baterias.
- **A Yui no servidor não sobe:** ela continua no Neon, sem pressa.
