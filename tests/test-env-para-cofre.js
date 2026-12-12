// Migração .env -> cofre do painel: a simulação classifica sem mostrar valor nem mudar nada; o --aplicar exige backup recente, copia o .env e comenta o que moveu. Só dublês e pastas temporárias.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { criarBloqueioTemporario } from './helpers/bloqueioExternoTeste.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-env-cofre-'));
process.env.TEMP = process.env.TMP = process.env.TMPDIR = root;
// Os dois `node` auxiliares (o script de ponta a ponta) rodam sob o bloqueio de integração externa: rede, DNS, UDP, programas e workers falham e ficam
// registrados; nenhuma exceção (o script só lê o .env e o cofre de mentira).
const BLOQUEIO = criarBloqueioTemporario({ teste: 'test:envparacofre', liberar: {} });
const E = await import('../src/core/envParaCofre.js');
const B = await import('../src/core/memory/backup.js');
const { configureAlerts } = await import('../src/core/alerts.js');
configureAlerts?.({ send: async () => {} });

const V = { brave: 'ISCA-brave-1234567890', fuso: 'America/Cuiaba', tok: 'ISCA-token-discord-0987654321', dono: '123456789012345678', ro: 'true', voz: 'ISCA-voz-azure-abcdef012345', conf: 'true' };
const envTexto = [
  '# comentário qualquer',
  `DISCORD_TOKEN=${V.tok}`,
  `OWNER_ID=${V.dono}`,
  `YUI_READ_ONLY=${V.ro}`,
  `BRAVE_API_KEY=${V.brave}`,
  `YUI_FUSO="${V.fuso}"`,
  `AZURE_SPEECH_KEY=${V.voz}`,
  `YUI_ALERTS=${V.conf}`,
  'YUI_API_PORT=3939',
  'YUI_LIVE_AMIGOS_POLITICA_URL=https://exemplo.invalid/p',
  'YUI_PAINEL_CONFIG_DPAPI=true',
  'COISA_FORA_DO_CATALOGO=1',
  'TAVILY_API_KEY=',
  'YUI_TTS_MAX_CHARS=abc',
  '',
].join('\r\n');
const isca = (s) => assert.ok(!/ISCA-|123456789012345678|America\/Cuiaba/.test(s), 'nenhum valor na saída');
const decisoes = (it) => Object.fromEntries(it.map((i) => [i.chave, i.decisao]));

// 1. Classificação.
{
  const it = E.classificar(envTexto);
  assert.deepEqual(decisoes(it), {
    DISCORD_TOKEN: 'fica-critica', OWNER_ID: 'fica-critica', YUI_READ_ONLY: 'fica-critica', BRAVE_API_KEY: 'move', YUI_FUSO: 'move', AZURE_SPEECH_KEY: 'move',
    YUI_ALERTS: 'fica-sensivel', YUI_API_PORT: 'fica-critica', YUI_LIVE_AMIGOS_POLITICA_URL: 'fica-critica', YUI_PAINEL_CONFIG_DPAPI: 'fica-critica',
    COISA_FORA_DO_CATALOGO: 'fica-fora-do-catalogo', TAVILY_API_KEY: 'fica-vazia', YUI_TTS_MAX_CHARS: 'fica-invalida',
  });
  assert.equal(it.find((i) => i.chave === 'BRAVE_API_KEY').segredo, true);
  assert.equal(it.find((i) => i.chave === 'YUI_FUSO').segredo, false);
  assert.equal(it.find((i) => i.chave === 'YUI_FUSO').valor, V.fuso, 'aspas tiradas, como o dotenv');
  assert.equal(E.classificar(envTexto, { incluirSensiveis: true }).find((i) => i.chave === 'YUI_ALERTS').decisao, 'move');
  // o catálogo nunca devolve crítica como movível, mesmo que um dia entre nele
  const falso = [{ tipo: 'texto', chave: 'DISCORD_TOKEN', rotulo: 'x', max: 100 }];
  assert.equal(E.classificar('DISCORD_TOKEN=abc', { catalogo: falso })[0].decisao, 'fica-critica');
  // já no cofre: igual só comenta; diferente fica (nada é sobrescrito)
  const j = E.classificar('YUI_FUSO=America/Cuiaba\nBRAVE_API_KEY=outro-valor-1234', { cofreValores: { YUI_FUSO: 'America/Cuiaba', BRAVE_API_KEY: 'valor-do-cofre-1' } });
  assert.deepEqual(decisoes(j), { YUI_FUSO: 'ja-no-cofre', BRAVE_API_KEY: 'fica-conflito' });
  // chave repetida: vale a última; várias linhas
  const rep = E.classificar('YUI_FUSO=a\nYUI_FUSO=America/Cuiaba');
  assert.equal(rep.length, 1); assert.deepEqual(rep[0].linhas, [0, 1]); assert.equal(rep[0].valor, 'America/Cuiaba');
  assert.equal(E.classificar('BRAVE_API_KEY="abre e nao fecha\nresto"')[0].decisao, 'fica-multilinha');
}

// 2. Simulação pelo script: tabela só com nomes, nada muda.
{
  const env = path.join(root, '.env');
  fs.writeFileSync(env, envTexto);
  const antes = fs.readFileSync(env);
  const r = spawnSync(process.execPath, [...BLOQUEIO.argv, 'scripts/env-para-cofre.mjs', env], { encoding: 'utf8', env: { ...process.env, NODE_ENV: 'test', ...BLOQUEIO.env('env-para-cofre'), YUI_PAINEL_CONFIG_FILE: path.join(root, 'nao-existe', 'c.json') } });
  assert.equal(r.status, 0, r.stderr);
  isca(r.stdout + r.stderr);
  for (const k of ['BRAVE_API_KEY', 'fica-critica', 'move', 'segredo', 'SIMULAÇÃO']) assert.ok(r.stdout.includes(k), `a tabela tem ${k}`);
  assert.ok(fs.readFileSync(env).equals(antes), 'a simulação não muda o .env');
  assert.deepEqual(fs.readdirSync(root).filter((f) => f.includes('.bak')), [], 'nem cria cópia');
  assert.ok(!fs.existsSync(path.join(root, 'nao-existe')), 'nem o cofre');
}

// 3. --aplicar recusa sem backup recente (ou com o interruptor desligado).
const key = crypto.randomBytes(32);
const dbDir = path.join(root, 'database');
fs.mkdirSync(dbDir, { recursive: true });
fs.writeFileSync(path.join(dbDir, 'memory-personal.db'), 'banco');
const fazerBackup = (backupDir, extra = {}) => B.createMemoryBackup({ dbDir, backupDir, key, cofreAtivo: true, cofre: { ler: () => ({ estado: { valores: {}, alteradoEm: {} }, situacao: 'ok' }) }, ...extra });
const cofreAusente = { ler: () => ({ estado: { valores: {} }, situacao: 'ausente' }) };
{
  const bd = path.join(root, 'backups');
  assert.equal(E.conferirBackupRecente({ backupDir: bd, key, env: {}, cofre: cofreAusente }).ok, false, 'interruptor desligado');
  assert.match(E.conferirBackupRecente({ backupDir: bd, key, env: { YUI_BACKUP_COFRE: 'ativo' }, cofre: cofreAusente }).motivo, /pasta de backups/);
  const lote = await fazerBackup(bd);
  const ok = E.conferirBackupRecente({ backupDir: bd, key, env: { YUI_BACKUP_COFRE: 'ativo' }, cofre: { ler: () => ({ situacao: 'ok', estado: { valores: {} } }) } });
  assert.equal(ok.ok, true, ok.motivo);
  const velho = E.conferirBackupRecente({ backupDir: bd, key, env: { YUI_BACKUP_COFRE: 'ativo' }, cofre: cofreAusente, agora: Date.now() + 61 * 60_000 });
  assert.equal(velho.ok, false); assert.match(velho.motivo, /mais de 60 minutos/);
  assert.equal(E.conferirBackupRecente({ backupDir: bd, key: crypto.randomBytes(32), env: { YUI_BACKUP_COFRE: 'ativo' }, cofre: cofreAusente }).ok, false, 'chave errada');
  // lote sem cofre com o cofre existindo: recusa
  const bd2 = path.join(root, 'backups2');
  await B.createMemoryBackup({ dbDir, backupDir: bd2, key });
  const sem = E.conferirBackupRecente({ backupDir: bd2, key, env: { YUI_BACKUP_COFRE: 'ativo' }, cofre: { ler: () => ({ situacao: 'ok', estado: { valores: {} } }) } });
  assert.equal(sem.ok, false); assert.match(sem.motivo, /não tem o cofre/);
  assert.equal(E.conferirBackupRecente({ backupDir: bd2, key, env: { YUI_BACKUP_COFRE: 'ativo' }, cofre: cofreAusente }).ok, true, 'cofre ainda inexistente: não há o que proteger');
  assert.ok(lote.folder);
  // o script recusa de ponta a ponta, sem tocar no .env
  const env = path.join(root, '.env2');
  fs.writeFileSync(env, envTexto);
  const r = spawnSync(process.execPath, [...BLOQUEIO.argv, 'scripts/env-para-cofre.mjs', env, '--aplicar', '--backup-dir', path.join(root, 'vazio')], { encoding: 'utf8', env: { ...process.env, NODE_ENV: 'test', ...BLOQUEIO.env('env-para-cofre-recusa'), YUI_BACKUP_COFRE: 'off', YUI_PAINEL_CONFIG_FILE: path.join(root, 'nao-existe', 'c.json') } });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /recusado/);
  isca(r.stdout + r.stderr);
  assert.equal(fs.readFileSync(env, 'utf8'), envTexto);
}

// 4. aplicarMigracao com um cofre falso: cópia do .env, linhas movidas comentadas sem valor, o resto intacto, mesmas quebras de linha.
{
  const env = path.join(root, '.env3');
  fs.writeFileSync(env, envTexto);
  const gravados = {};
  const itens = E.classificar(envTexto);
  const res = E.aplicarMigracao({ caminhoEnv: env, itens, agora: new Date('2026-12-12T10:00:00Z'), definirNoCofre: (k, v) => { gravados[k] = v; } });
  assert.deepEqual(res.movidas.sort(), ['AZURE_SPEECH_KEY', 'BRAVE_API_KEY', 'YUI_FUSO']);
  assert.deepEqual(gravados, { BRAVE_API_KEY: V.brave, YUI_FUSO: V.fuso, AZURE_SPEECH_KEY: V.voz });
  assert.equal(fs.readFileSync(res.copia, 'utf8'), envTexto, 'a cópia é o .env original');
  assert.ok(path.basename(res.copia).startsWith('.env3.2026-12-12T10-00-00-000Z'));
  const novo = fs.readFileSync(env, 'utf8');
  assert.ok(novo.includes('# movido para o cofre em 2026-12-12: BRAVE_API_KEY=\r\n'));
  for (const v of [V.brave, V.fuso, V.voz]) assert.ok(!novo.includes(v), 'os valores movidos saíram do .env');
  for (const v of [V.tok, V.dono, V.ro, V.conf]) assert.ok(novo.includes(v), 'o que fica continua');
  assert.equal(novo.split('\r\n').length, envTexto.split('\r\n').length, 'mesmas linhas');
  assert.ok(!/(^|[^\r])\n/.test(novo), 'sem quebra de linha misturada');
  // rodar de novo não acha mais nada para mover
  assert.deepEqual(E.classificar(novo).filter((i) => i.mover), []);
  // o cofre recusa uma: a linha dela NÃO é comentada
  const env4 = path.join(root, '.env4');
  fs.writeFileSync(env4, 'BRAVE_API_KEY=ISCA-brave-1234567890\nYUI_FUSO=America/Cuiaba\n');
  const r2 = E.aplicarMigracao({ caminhoEnv: env4, itens: E.classificar(fs.readFileSync(env4, 'utf8')), definirNoCofre: (k) => { if (k === 'BRAVE_API_KEY') { const e = new Error('ISCA-brave-1234567890'); e.status = 400; throw e; } } });
  assert.deepEqual(r2.recusadas, [{ chave: 'BRAVE_API_KEY', codigo: '400' }]);
  assert.ok(fs.readFileSync(env4, 'utf8').startsWith('BRAVE_API_KEY=ISCA-brave'), 'recusada continua no .env');
  assert.ok(fs.readFileSync(env4, 'utf8').includes('# movido para o cofre em'));
  assert.ok(!JSON.stringify(r2).includes('ISCA-'), 'o erro não vaza o valor');
}

BLOQUEIO.fechar('test:envparacofre'); // falha alto se o script tentou rede, DNS, UDP, programa ou worker
fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
console.log('4 blocos OK');
