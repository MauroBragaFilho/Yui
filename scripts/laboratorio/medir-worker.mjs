// Laboratório da Yui, YuiLab Worker: mede a MEMÓRIA do worker. Sobe o worker (processo filho, com --max-old-space-size=96, como na tarefa agendada) sobre um projeto FICTÍCIO numa pasta temporária
// (com a ACL de verdade do Windows nas pastas da fila, só nelas), faz 300 pedidos variados pela fila e imprime `rss` e `heapUsed` no início, no pico e no fim.
// Não toca a produção, não usa rede e apaga tudo no fim. Execução: npm run medir:laboratorioworker   (node scripts/laboratorio/medir-worker.mjs)
import fs from 'node:fs';
import path from 'node:path';
import { fork, spawnSync } from 'node:child_process';
import {
  criarLerSddlFalso, escrever, git_do_pc_existe, gitPCOk, imp, montarAmbiente, repoRoot, sidDoUsuarioAtual,
} from '../../tests/lab-worker-ambiente.js';

if (!git_do_pc_existe()) { console.log('PULADO: o git do PC (C:\\Program Files\\Git\\mingw64\\bin) não existe; a medição copia git.exe e as 4 DLLs dele.'); process.exit(0); }
const W = await imp('src/core/laboratorio/worker.js');
const C = await imp('src/core/laboratorio/clienteWorker.js');
const ICACLS = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'icacls.exe');
const temIcacls = process.platform === 'win32' && fs.existsSync(ICACLS);
const ic = (...a) => { const r = spawnSync(ICACLS, a, { encoding: 'utf8', windowsHide: true }); if (r.status !== 0) throw new Error(`icacls ${a.join(' ')}: ${r.stdout}${r.stderr}`); };
const MB = (n) => (n / 1048576).toFixed(1);
const TOTAL = 300;

const eu = temIcacls ? sidDoUsuarioAtual() : null;
const amb = montarAmbiente({ projetos: ['medida'], ...(eu ? { sids: { sistema: eu, administradores: 'S-1-5-32-544', worker: 'S-1-5-32-545' } } : {}) });
let filho = null;
try {
  if (temIcacls) {
    ic(amb.pedidos, '/inheritance:r'); ic(amb.respostas, '/inheritance:r');
    ic(amb.pedidos, '/grant:r', `*${eu}:(OI)(CI)F`, '/grant:r', '*S-1-5-32-544:(OI)(CI)F', '/grant:r', '*S-1-5-32-545:(OI)(CI)RX');
    ic(amb.respostas, '/grant:r', `*${eu}:(OI)(CI)RX`, '/grant:r', '*S-1-5-32-544:(OI)(CI)F', '/grant:r', '*S-1-5-32-545:(OI)(CI)M');
  } else console.log('Aviso: sem icacls; o cliente usa uma ACL falsa e o processo filho não pode ser usado: a medição é em processo.');
  // um projeto fictício com arquivos de tamanhos variados
  const dir = path.join(amb.raiz, 'medida');
  for (let i = 0; i < 150; i += 1) escrever(dir, `src/mod${i}/arquivo${i}.js`, `${Array.from({ length: 40 }, (_, k) => `export const v${i}_${k} = ${k}; // achei-me ${i}`).join('\n')}\n`);
  escrever(dir, 'dados/longo.txt', `${Array.from({ length: 3000 }, (_, i) => `linha ${i + 1} ${'x'.repeat(90)}`).join('\n')}\n`);
  gitPCOk(dir, 'add', '-A'); gitPCOk(dir, 'commit', '-q', '-m', 'mais arquivos', '--no-verify');

  let ate;
  if (temIcacls) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_') && !k.startsWith('YUI_')));
    filho = fork(path.join(repoRoot, 'src', 'laboratorio-worker.js'), ['--config', amb.configArq], { cwd: amb.fora, env, execArgv: ['--max-old-space-size=96'], silent: true });
    let saida = '';
    filho.stdout.on('data', (d) => { saida += d; }); filho.stderr.on('data', (d) => { saida += d; });
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`o worker não ficou pronto: ${saida}`)), 20_000);
      filho.once('message', () => { clearTimeout(t); resolve(); });
      filho.once('exit', (c) => { clearTimeout(t); reject(new Error(`o worker saiu com ${c}: ${saida}`)); });
    });
    ate = () => {};
  } else {
    const w = W.criarWorker({ config: W.normalizarConfiguracao(amb.configObj), lerSddl: criarLerSddlFalso(amb.sids) });
    await w.iniciar(); w.comecar(); ate = () => w.parar();
  }
  const cli = C.criarClienteWorker({
    env: { DATABASE_DIR: amb.db }, config: W.normalizarConfiguracao(amb.configObj), prazoMs: 30_000, intervaloMs: 10,
    ...(temIcacls ? {} : { lerSddl: criarLerSddlFalso(amb.sids) }),
  });

  const amostras = [];
  const medir = async (rotulo) => { const e = await cli.estado(); amostras.push({ rotulo, rss: e.memoria.rss, heapUsed: e.memoria.heapUsed, rssPico: e.memoria.rssPico ?? 0 }); return e; };
  const inicio = await medir('inicio');
  let feitos = 0;
  let erros = 0;
  const t0 = Date.now();
  const passo = async (fn) => { try { await fn(); } catch (err) { erros += 1; if (erros <= 3) console.log(`  erro: ${err.message}`); } feitos += 1; };
  for (let i = 0; feitos < TOTAL; i += 1) {
    const k = i % 12;
    if (k === 0) await passo(() => cli.listar());
    else if (k === 1) await passo(() => cli.listar('medida', `src/mod${i % 150}`));
    else if (k === 2) await passo(() => cli.ler('medida', `src/mod${i % 150}/arquivo${i % 150}.js`));
    else if (k === 3) await passo(() => cli.ler('medida', 'dados/longo.txt', { offset: 1 + (i % 2500), limite: 400 }));
    else if (k === 4) await passo(() => cli.buscar('medida', 'achei-me', { incluir: '*.js' }));
    else if (k === 5) await passo(() => cli.buscar('medida', `linha ${1 + (i % 3000)} `));
    else if (k === 6) await passo(() => cli.editar('medida', `src/mod${i % 150}/arquivo${i % 150}.js`, { old_string: `export const v${i % 150}_1 = 1;`, new_string: `export const v${i % 150}_1 = ${i};` }));
    else if (k === 7) await passo(() => cli.editar('medida', `novos/arquivo-${i}.txt`, { conteudo: `${'conteudo novo\n'.repeat(500)}` }));
    else if (k === 8) await passo(() => cli.restaurarSeSuja('medida'));
    else if (k === 9) await passo(() => cli.editar('medida', `proposta-${i}.txt`, { conteudo: `${'p\n'.repeat(2000)}` }));
    else if (k === 10) await passo(() => cli.proposta('medida', { titulo: `Proposta ${i}`, problema: 'medição', motivo: 'medir a memória do worker' }, {}));
    else await passo(() => medir(`amostra-${feitos}`));
  }
  const fim = await medir('fim');
  const ms = Date.now() - t0;
  const pico = amostras.reduce((a, b) => (b.rss > a.rss ? b : a));
  const picoHeap = Math.max(...amostras.map((a) => a.heapUsed));
  const picoSistema = Math.max(...amostras.map((a) => a.rssPico));
  console.log(`\nYuiLab Worker: memória em ${feitos} pedidos variados (${erros} com erro; ${(ms / 1000).toFixed(1)} s no total, ${(ms / feitos).toFixed(0)} ms por pedido), ${temIcacls ? 'processo filho com --max-old-space-size=96' : 'em processo'}`);
  console.log('                rss (MB)   heapUsed (MB)');
  console.log(`  início        ${MB(inicio.memoria.rss).padStart(8)}   ${MB(inicio.memoria.heapUsed).padStart(8)}`);
  console.log(`  pico          ${MB(pico.rss).padStart(8)}   ${MB(picoHeap).padStart(8)}   (maior valor entre ${amostras.length} amostras; pico de rss que o sistema registrou: ${MB(picoSistema)} MB)`);
  console.log(`  fim           ${MB(fim.memoria.rss).padStart(8)}   ${MB(fim.memoria.heapUsed).padStart(8)}`);
  console.log(JSON.stringify({ pedidos: feitos, erros, inicio: { rss: inicio.memoria.rss, heapUsed: inicio.memoria.heapUsed }, pico: { rss: pico.rss, heapUsed: picoHeap, rssPicoDoSistema: picoSistema }, fim: { rss: fim.memoria.rss, heapUsed: fim.memoria.heapUsed } }));
  ate();
  if (erros) process.exitCode = 1;
} finally {
  if (filho) filho.kill();
  if (temIcacls) for (const p of [amb.pedidos, amb.respostas]) { try { ic(p, '/grant', `*${eu}:(OI)(CI)F`); } catch { /* inofensivo */ } }
  await new Promise((r) => setTimeout(r, 300));
  amb.limpar();
}
