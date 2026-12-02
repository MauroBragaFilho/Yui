// Confere por TEXTO os pontos críticos do atualizador e do watchdog do Linux (scripts/linux/*.sh e systemd/*).
// Não executa nada (o Linux não está disponível no Windows): é uma rede de segurança contra regressões na edição dos scripts.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ler = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');
const atualizador = ler('scripts/linux/atualizar-yui.sh');
const watchdog = ler('scripts/linux/watchdog-yui.sh');

// Só as linhas de código: sem comentários inteiros, para que um texto explicativo não mascare nem dispare a checagem.
const codigo = (txt) => txt.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');

test('fim de linha LF e shebang (o bash do Ubuntu quebra com CRLF)', () => {
  for (const [nome, txt] of [['atualizar-yui.sh', atualizador], ['watchdog-yui.sh', watchdog]]) {
    assert.ok(txt.startsWith('#!/usr/bin/env bash\n'), `${nome}: shebang`);
    assert.ok(!txt.includes('\r'), `${nome}: tem CR`);
  }
});

test('o atualizador nunca sobrescreve o estado da máquina (lista do contrato)', () => {
  const preservados = [
    './database', './logs', './secrets', './node_modules', './.venv-deemix', './.venv-spotdl', './.env', './.versao-instalada',
    './src/data/bans.json', './src/data/accepted_servers.json', './src/data/server_settings.json', './src/data/server_tools.json',
    './src/data/server_prompts.json', './src/data/channel_settings.json', './src/data/user_pc_specs.json', './src/data/watchedUsers.json',
    './src/data/presence*.json', './src/data/historico.txt', './src/data/youtube_cookies.txt', './src/data/*_cache.json', './src/data/yt-dlp',
    './src/music/data/*.json',
    './src/engines/gtao/systems/weekly/cache.json', './src/engines/gtao/systems/weekly/ai-translate-cache.json',
    './src/engines/gtao/systems/weekly/reddit-cookies-cache.json',
  ];
  for (const p of preservados) assert.ok(atualizador.includes(p), `falta preservar ${p}`);
  // exclusões ancoradas na raiz: excluir "database" só pelo nome pularia src/database (código da Yui)
  assert.match(atualizador, /--anchored/);
  assert.ok(!/--exclude=database\b/.test(atualizador), 'database não pode ser excluída só pelo nome');
});

test('a saúde exige "ok":true e "bot":true, e nunca confia em discord.online no modo dois processos', () => {
  const c = codigo(atualizador);
  assert.match(c, /"ok": \?true/);
  assert.match(c, /"bot": \?true/);
  assert.match(c, /"online": \?null/, 'o teste de subida confere discord.online = null no cérebro');
  // o único "online": ?true aceito é o do modo único (ramo else), nunca o do modo dois
  const modoDois = c.slice(c.indexOf('saude_ok()'), c.indexOf('# Segundos desde')) ;
  assert.match(modoDois, /if \[ "\$DOIS" = 1 \]; then\s+printf '%s' "\$txt" \| grep -Eq '"bot": \?true'\s+else\s+printf '%s' "\$txt" \| grep -Eq '"online": \?true'/);
});

test('nada é encerrado por PID: sem kill, pkill, killall nem varredura de processos', () => {
  for (const [nome, txt] of [['atualizar-yui.sh', atualizador], ['watchdog-yui.sh', watchdog]]) {
    const c = codigo(txt);
    assert.ok(!/\bkill(all)?\b/.test(c), `${nome}: usa kill/killall`);
    assert.ok(!/\bpkill\b/.test(c), `${nome}: usa pkill`);
    assert.ok(!/\bpgrep\b/.test(c), `${nome}: varre processos com pgrep`);
    assert.ok(!/\bps\s+(-|aux)/.test(c), `${nome}: varre processos com ps`);
    assert.ok(!/\bfuser\b/.test(c), `${nome}: usa fuser`);
  }
});

test('trava flock no atualizador e no watchdog (a mesma trava)', () => {
  assert.match(codigo(atualizador), /flock -n 9/);
  assert.match(codigo(watchdog), /flock -n "\$fd"/);
  assert.match(atualizador, /\/run\/lock\/yui-atualizar\.lock/);
  assert.match(watchdog, /\/run\/lock\/yui-atualizar\.lock/);
});

test('reinício: pedido limpo (supervisor.parar) e depois systemctl restart yui', () => {
  for (const txt of [atualizador, watchdog]) {
    const c = codigo(txt);
    assert.match(c, /logs\/supervisor\.parar/);
    assert.match(c, /systemctl restart "\$SERVICO"/);
    assert.ok(c.indexOf('supervisor.parar') < c.indexOf('systemctl restart'), 'o pedido limpo vem antes do restart');
  }
});

test('supply chain, teste de subida, backup, npm como yui e reversão no atualizador', () => {
  assert.match(atualizador, /verificar-lock\.mjs/);
  assert.match(atualizador, /token-falso-de-teste/);
  assert.match(atualizador, /api\.github\.com\/repos\/\$REPO\/commits\/\$BRANCH/);
  assert.match(atualizador, /github\.com\/\$REPO\/archive\/\$remoto\.tar\.gz/);
  assert.match(atualizador, /Sem novidades/);
  assert.match(atualizador, /\.versao-instalada/);
  assert.match(atualizador, /BACKUPS="\$\{YUI_BACKUPS:-\/opt\/yui-backup\}"/);
  assert.match(atualizador, /rodar_npm install --no-audit --no-fund/);
  assert.match(atualizador, /runuser -u "\$USUARIO"/);
  assert.match(atualizador, /Rollback concluido/);
  assert.match(atualizador, /\/opt\/yui-tools\/atualizar-yui\.log/);
});

test('watchdog: no máximo 3 por hora, carência de 5 min, RELIGADA, --dry-run e arquivos do contrato', () => {
  assert.match(watchdog, /MAX_POR_HORA=3/);
  assert.match(watchdog, /GRACA_SEG=300/);
  assert.match(watchdog, /RELIGADA: \$MOTIVO/);
  assert.match(watchdog, /--dry-run\)/);
  assert.match(watchdog, /\/opt\/yui-tools/);
  assert.match(watchdog, /watchdog\.log/);
  assert.match(watchdog, /watchdog-estado\.json/);
  assert.match(watchdog, /supervisor-estado\.json/);
});

test('unidades systemd: timers (04:00 Persistent, a cada 2 min) e serviços oneshot do root', () => {
  const t = ler('scripts/linux/systemd/yui-atualizar.timer');
  assert.match(t, /OnCalendar=\*-\*-\* 04:00:00/);
  assert.match(t, /Persistent=true/);
  const w = ler('scripts/linux/systemd/yui-watchdog.timer');
  assert.match(w, /OnUnitActiveSec=2min/);
  for (const [nome, exec] of [['yui-atualizar.service', '/opt/yui-tools/atualizar-yui.sh'], ['yui-watchdog.service', '/opt/yui-tools/watchdog-yui.sh']]) {
    const s = ler(`scripts/linux/systemd/${nome}`);
    assert.match(s, /Type=oneshot/);
    assert.match(s, /User=root/);
    assert.ok(s.includes(`ExecStart=${exec}`), `${nome}: ExecStart`);
  }
});
