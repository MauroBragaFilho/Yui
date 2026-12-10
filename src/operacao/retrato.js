// O RETRATO DA MÁQUINA na hora da lentidão: CPU, RAM e os processos da Yui (o cérebro, o bot, ffmpeg, yt-dlp...), numa linha para o log do supervisor.
// SÓ LÊ: nunca encerra processo nenhum. A lista fica só com a árvore do supervisor (o que ele e os filhos abriram), e de cada processo só o nome, a
// memória e a CPU: nunca a linha de comando (ela pode ter endereço ou chave).
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';

const PRAZO_MS = 20_000; // com a máquina travada o PowerShell demora; passou disto, o retrato sai sem a lista
const AMOSTRA_MS = 1_000;

// Duas leituras com 1 s de diferença (para a CPU de cada processo). Cada uma: "#<relógio>" e uma linha "pid,pai,memória,cpu,nome". Relógio e CPU em 100 ns.
const CONSULTA = `function L { '#' + [DateTime]::UtcNow.Ticks; Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,WorkingSetSize,KernelModeTime,UserModeTime,Name | ForEach-Object { '{0},{1},{2},{3},{4}' -f $_.ProcessId,$_.ParentProcessId,$_.WorkingSetSize,($_.KernelModeTime+$_.UserModeTime),$_.Name } }; L; Start-Sleep -Milliseconds ${AMOSTRA_MS}; L`;

/** A saída da CONSULTA. Fora do Windows (ou com erro) rejeita, e o retrato sai sem a lista. */
function consultarProcessos() {
  if (process.platform !== 'win32') return Promise.reject(Object.assign(new Error('só no Windows'), { code: 'SO_WINDOWS' }));
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise((resolve, reject) => {
    execFile(ps, ['-NoProfile', '-NonInteractive', '-Command', CONSULTA], { timeout: PRAZO_MS, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => (err ? reject(Object.assign(err, { code: err.killed ? 'PRAZO' : err.code })) : resolve(stdout)));
  });
}

/** O texto da CONSULTA -> as duas leituras: [{ relogio, processos: Map(pid -> { pai, bytes, cpu, nome }) }]. */
export function lerProcessos(texto) {
  const leituras = [];
  for (const linha of String(texto ?? '').split(/\r?\n/)) {
    if (linha.startsWith('#')) { leituras.push({ relogio: Number(linha.slice(1)), processos: new Map() }); continue; }
    const m = /^(\d+),(\d+),(\d+),(\d+),(.+)$/.exec(linha);
    if (m && leituras.length) leituras.at(-1).processos.set(Number(m[1]), { pai: Number(m[2]), bytes: Number(m[3]), cpu: Number(m[4]), nome: m[5].trim().replace(/\.exe$/i, '') });
  }
  return leituras;
}

/** Os processos abaixo de `raiz` (ela fica de fora), por nome; os de `papeis` ({ pid: 'cerebro' }) aparecem com o papel. */
export function processosDaYui([antes, depois] = [], { raiz, papeis = {}, nucleos = os.cpus().length } = {}) {
  if (!depois) return [];
  const daArvore = (pid) => {
    for (let p = pid, voltas = 0; voltas < 12; voltas += 1) {
      const pai = depois.processos.get(p)?.pai;
      if (pai === undefined || pai === p) return false;
      if (pai === raiz) return true;
      p = pai;
    }
    return false;
  };
  const grupos = new Map();
  for (const [pid, p] of depois.processos) {
    const nomeMin = p.nome.toLowerCase();
    if (pid === raiz || nomeMin === 'conhost' || (nomeMin === 'powershell' && p.pai === raiz) || !daArvore(pid)) continue; // o PowerShell do supervisor é este retrato
    const nome = papeis[pid] ?? p.nome;
    const g = grupos.get(nome) ?? { nome, n: 0, bytes: 0, cpu: 0 };
    const cpu0 = antes.processos.get(pid)?.cpu;
    g.n += 1;
    g.bytes += p.bytes;
    if (cpu0 !== undefined && depois.relogio > antes.relogio) g.cpu += Math.max(0, (p.cpu - cpu0) / (depois.relogio - antes.relogio) / nucleos) * 100;
    grupos.set(nome, g);
  }
  return [...grupos.values()].sort((a, b) => b.bytes - a.bytes);
}

const somaCpu = () => os.cpus().reduce((s, c) => { const t = Object.values(c.times).reduce((a, b) => a + b, 0); return { total: s.total + t, livre: s.livre + c.times.idle }; }, { total: 0, livre: 0 });
const gb = (bytes) => (bytes / 1024 ** 3).toFixed(1).replace('.', ',');

/** A linha do log. Nunca lança: sem a lista de processos, sai só com a CPU e a RAM. */
export async function retratoDaMaquina({ papeis = {}, raiz = process.pid, consultar = consultarProcessos, amostraMs = AMOSTRA_MS } = {}) {
  const c0 = somaCpu();
  const [lista] = await Promise.all([
    Promise.resolve().then(consultar).then((texto) => {
      const l = processosDaYui(lerProcessos(texto), { raiz, papeis });
      return l.length ? l.map((g) => `${g.nome}${g.n > 1 ? ` x${g.n}` : ''} ${Math.round(g.bytes / 1024 ** 2)} MB e ${Math.round(g.cpu)}% de CPU`).join('; ') : 'nenhum';
    }).catch((err) => `não deu para listar (${err?.code || err?.name || 'erro'})`),
    new Promise((r) => { setTimeout(r, amostraMs); }),
  ]);
  const c1 = somaCpu();
  const cpu = c1.total > c0.total ? Math.round((1 - (c1.livre - c0.livre) / (c1.total - c0.total)) * 100) : null;
  return `CPU da máquina ${cpu ?? '?'}%, RAM livre ${gb(os.freemem())} de ${gb(os.totalmem())} GB; processos da Yui: ${lista}`;
}
