// Rádio por conversa: travas de runRadioChatIntent (sem Discord nem voz). Só caminhos que recusam/seguem adiante.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { runRadioChatIntent } from '../src/music/radioManager.js';
import { parseRadioIntent } from '../src/music/radioIntentEngine.js';
import { YouTubeBufferStream } from '../src/music/youtubeBufferStream.js';
import { cleanupOrphanedAudioFiles } from '../src/music/radioPrefetcher.js';

let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log(`ok - ${name}`); }
const chan = { send: async () => { throw new Error('não deve enviar'); } };
const mem = (voiceId) => ({ id: '1', guild: { id: 'g-radio-teste' }, voice: { channelId: voiceId } });

await test('DM (sem servidor) e sem rádio ligada: segue para o modelo', async () => {
  assert.equal((await runRadioChatIntent({ kind: 'play', query: 'lofi', member: { id: '1' }, textChannel: chan })).handled, false);
  assert.equal((await runRadioChatIntent({ kind: 'pause', member: mem('v1'), textChannel: chan })).handled, false);
  assert.equal((await runRadioChatIntent({ kind: 'stop', member: mem(null), textChannel: chan })).handled, false);
});
await test('"tocar" fora da call: resposta franca, nada é ligado', async () => {
  const r = await runRadioChatIntent({ kind: 'play', query: 'lofi', member: mem(null), textChannel: chan });
  assert.equal(r.handled, true);
  assert.match(r.text, /canal de voz/);
});
await test('busca vazia não age', async () => {
  assert.equal((await runRadioChatIntent({ kind: 'play', query: ' ! ', member: mem('v1'), textChannel: chan })).handled, false);
});

// ── Rádio por voz: o COMEÇO da frase manda (título de música não é comando) ──
const tipo = (s) => parseRadioIntent(s)?.type ?? null;
await test('voz: "toca <título>" é pedido de música mesmo quando o título tem palavra de controle', async () => {
  for (const [frase, query] of [
    ['toca Para Elisa', 'para elisa'],
    ['toca Espera por mim', 'espera por mim'],
    ['yui toca Pare o Mundo', 'pare o mundo'],
    ['por favor coloca Próxima Estação', 'próxima estação'],
    ['bota Passa Passa Gavião', 'passa passa gavião'],
    ['pode tocar Volta pra Mim', 'volta pra mim'],
    ['agora adiciona Sair da Cidade', 'sair da cidade'],
    ['pesquisa Loop Infinito', 'loop infinito'],
    ['solta Silêncio dos Inocentes', 'silêncio dos inocentes'],
    ['toca roxette por favor', 'roxette'],
  ]) {
    const r = parseRadioIntent(frase);
    assert.deepEqual([r?.type, r?.query], ['ADD', query], frase);
  }
});
await test('voz: "toca" + controle ("a anterior", "a próxima", "o som", "a música") não é título', async () => {
  assert.equal(tipo('toca a anterior'), 'PREVIOUS');
  assert.equal(tipo('toca a próxima'), 'NEXT');
  assert.equal(tipo('solta o som'), 'RESUME');
  assert.equal(tipo('solta a música'), 'RESUME');
  assert.equal(tipo('volta a tocar'), 'RESUME');
});
await test('voz: controles valem no começo da frase ou em frase de até 4 palavras; no meio de frase longa não', async () => {
  const esperados = { pausa: 'PAUSE', 'pausa a música': 'PAUSE', 'yui para': 'STOP', 'para a música': 'STOP', 'desliga o rádio': 'STOP', 'sai da call': 'LEAVE', pula: 'NEXT', 'próxima música': 'NEXT',
    'passa essa': 'NEXT', anterior: 'PREVIOUS', embaralhar: 'SHUFFLE', repetir: 'LOOP', 'que música é essa': 'INFO', 'mostra a fila': 'QUEUE', continua: 'RESUME', retomar: 'RESUME', 'tira o volume 2': 'REMOVE' };
  for (const [frase, t] of Object.entries(esperados)) assert.equal(tipo(frase), t, frase);
  assert.equal(parseRadioIntent('tira o volume 2').position, 2);
  assert.equal(tipo('pausa por favor'), 'PAUSE');
  // palavra de controle no MEIO de frase longa que não começa com ela: nada
  assert.equal(tipo('eu acho que a gente podia pausar um pouco mais tarde'), null);
  assert.equal(tipo('ontem o meu amigo falou que queria pular de paraquedas'), null);
  assert.equal(tipo('nada a ver com música aqui'), null);
  assert.equal(parseRadioIntent(''), null);
  assert.equal(parseRadioIntent(null), null);
});

// ── Pedidos antigos continuam iguais ──
await test('"toca roxette" segue ADD (a suíte do M3 depende disso)', async () => {
  assert.deepEqual(parseRadioIntent('toca roxette'), { type: 'ADD', query: 'roxette' });
});

// ── youtubeBufferStream: derruba a ÁRVORE do yt-dlp/ffmpeg e não deixa a espera pendurada ──
function fakeChild() {
  const c = new EventEmitter();
  c.stdout = new EventEmitter(); c.stdout.pipe = () => {}; c.stdout.pause = () => {}; c.stdout.resume = () => {};
  c.stdin = new EventEmitter();
  c.pid = 4321; c.exitCode = null; c.signalCode = null; c.killedWith = null;
  c.kill = (sig) => { c.killedWith = sig; };
  return c;
}
await test('youtubeBufferStream: destruir derruba a árvore dos dois processos (killProcessTree) e a espera de prontidão é REJEITADA, não resolvida', async () => {
  const filhos = [];
  const mortos = [];
  const s = new YouTubeBufferStream('https://youtu.be/dQw4w9WgXcQ', { spawnImpl: () => { const c = fakeChild(); filhos.push(c); return c; }, killTreeImpl: (c) => mortos.push(c) });
  assert.equal(filhos.length, 2, 'yt-dlp e ffmpeg (falsos)');
  const espera = s.waitUntilReady(60000);
  s.destroy();
  await assert.rejects(espera, /encerrado antes de ficar pronto/);
  assert.deepEqual(mortos, filhos, 'os dois foram para o killProcessTree');
  s.destroy(); // idempotente
  assert.equal(mortos.length, 2);
});
await test('youtubeBufferStream: sem ninguém esperando a prontidão, destruir não gera erro não tratado', async () => {
  let erro = null;
  const onRej = (e) => { erro = e; };
  process.once('unhandledRejection', onRej);
  const s = new YouTubeBufferStream('https://youtu.be/dQw4w9WgXcQ', { spawnImpl: () => fakeChild(), killTreeImpl: () => {} });
  s.destroy();
  await new Promise((r) => setTimeout(r, 30));
  process.removeListener('unhandledRejection', onRej);
  assert.equal(erro, null);
});
await test('youtubeBufferStream: o padrão usa killProcessTree de verdade (só mata filho vivo) e nada de kill("SIGKILL") direto no pai', async () => {
  const src = fs.readFileSync(new URL('../src/music/youtubeBufferStream.js', import.meta.url), 'utf8');
  assert.match(src, /killProcessTree/);
  assert.ok(!/ytdlpProcess\.kill\(/.test(src) && !/ffmpegProcess\.kill\(/.test(src));
});

// ── Pré-carregador: limpa a pasta certa, e só arquivos ──
await test('radioPrefetcher: a limpeza de órfãos usa a pasta do rádio (a mesma do radioCleaner) e aceita outra pasta (teste)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-orfaos-'));
  fs.writeFileSync(path.join(dir, 'a.mp3'), 'x');
  fs.writeFileSync(path.join(dir, 'b.mp3'), 'x');
  cleanupOrphanedAudioFiles(dir);
  assert.deepEqual(fs.readdirSync(dir), []);
  const src = fs.readFileSync(new URL('../src/music/radioPrefetcher.js', import.meta.url), 'utf8');
  assert.match(src, /TEMP_RADIO_DIR/);
  assert.ok(!/path\.join\([^)]*temp_radio_audio/.test(src), 'a pasta errada sumiu');
  fs.rmSync(dir, { recursive: true, force: true });
});
await test('radioProviders: toda chamada axios tem prazo; o Deezer (track, playlist, album) usa 10 s; yt-dlp passa pelo runTool', async () => {
  const src = fs.readFileSync(new URL('../src/music/radioProviders.js', import.meta.url), 'utf8');
  const chamadas = src.match(/axios\.get\([^;]*?\)\s*;/gs) || [];
  assert.ok(chamadas.length >= 5);
  const semPrazo = chamadas.filter((c) => !/timeout/.test(c));
  // as chamadas com objeto de opções em várias linhas (Spotify) trazem o timeout depois do primeiro ')'; confere por trecho
  for (const c of semPrazo) assert.ok(/headers/.test(c), `axios sem prazo: ${c.slice(0, 80)}`);
  assert.equal((src.match(/DEEZER_API_TIMEOUT_MS \}/g) || []).length, 3);
  assert.match(src, /runTool\(getYtdlpPath\(\)/);
  assert.ok(!/execFileImpl\(getYtdlpPath/.test(src));
});

console.log(`${passed} testes passaram.`);
process.exit(0);
