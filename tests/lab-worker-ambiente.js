// Apoio dos testes do YuiLab Worker (não é um teste): monta, numa pasta temporária, o ambiente do worker com projetos FICTÍCIOS:
// raiz do laboratório, fila (pedidos e respostas), estado, vazio, tmp, segredo, o git portátil copiado do PC (git.exe + 4 DLLs, com o manifesto de hashes) e a configuração.
// Nada aqui toca a produção; tudo vive em os.tmpdir() e é apagado no fim.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const repoRoot = path.resolve(import.meta.dirname, '..');
export const imp = (rel) => import(pathToFileURL(path.join(repoRoot, rel)).href);
export const GIT_DO_PC = 'C:\\Program Files\\Git\\mingw64\\bin';
export const ARQUIVOS_DO_GIT = ['git.exe', 'libiconv-2.dll', 'libintl-8.dll', 'libpcre2-8-0.dll', 'zlib1.dll'];
export const git_do_pc_existe = () => ARQUIVOS_DO_GIT.every((a) => fs.existsSync(path.join(GIT_DO_PC, a)));
export const NL = '\n';
/**
 * Abre o worker (ou outro script do Node) como processo filho COM canal de mensagens (`process.send`), como o `fork`, mas por `spawn(process.execPath)`: o bloqueio de integração externa do CI
 * trata `fork` à parte (exige que o filho carregue o bloqueio); o worker não usa rede, e o teste declara `programa:node` no registro tests/externos.json.
 */
export const abrirNode = (script, args = [], { cwd, env, execArgv = [] } = {}) => spawn(process.execPath, [...execArgv, script, ...args], { cwd, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true });
export const SID_WORKER_FALSO = 'S-1-5-21-1111111111-2222222222-3333333333-1001';

const limpo = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
/** O git COMUM do PC (só para montar as bases e conferir o resultado nos testes). */
export const gitPC = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: limpo, windowsHide: true });
  return { ok: r.status === 0, saida: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
};
export const gitPCOk = (cwd, ...args) => { const r = gitPC(cwd, ...args); if (!r.ok) throw new Error(`git ${args.join(' ')}: ${r.saida}`); return r.saida; };

export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
export const escrever = (dir, rel, c) => { const f = path.join(dir, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, c); };

/** O SID do usuário atual (para os testes de ACL de verdade). */
export function sidDoUsuarioAtual() {
  const r = spawnSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true });
  const m = /"(S-1-[0-9-]+)"/.exec(String(r.stdout));
  if (!m) throw new Error('não achei o SID do usuário atual');
  return m[1];
}

export const SDDL_PEDIDOS = (sids) => `D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FR;;;${sids.worker})`;
export const SDDL_RESPOSTAS = (sids) => `D:P(A;OICI;FA;;;${sids.worker})(A;OICI;FA;;;BA)(A;OICI;FR;;;SY)`;
/** A leitura de ACL falsa: devolve o SDDL certo para cada pasta, ou o de `troca[pasta]` (por nome da pasta: 'pedidos' ou 'respostas'). */
export function criarLerSddlFalso(sids, troca = {}) {
  return async (pasta) => {
    const nome = path.basename(pasta);
    if (Object.hasOwn(troca, nome)) return typeof troca[nome] === 'function' ? troca[nome]() : troca[nome];
    return nome === 'pedidos' ? SDDL_PEDIDOS(sids) : SDDL_RESPOSTAS(sids);
  };
}

/** Um relógio que os testes controlam. */
export function criarRelogio(inicio = Date.now()) {
  const r = { t: inicio, agora: () => new Date(r.t), avancar: (ms) => { r.t += ms; } };
  return r;
}

export const esperar = async (cond, ms = 8000, passo = 20) => {
  const fim = Date.now() + ms;
  for (;;) {
    const v = await cond();
    if (v) return v;
    if (Date.now() > fim) throw new Error('esperei demais');
    await new Promise((r) => setTimeout(r, passo));
  }
};

/**
 * @param {object} [o]
 * @param {string[]} [o.projetos]  nomes dos projetos fictícios (cada um com git, base e lab-manifesto.json)
 * @param {object} [o.sids]  sobrescreve os SIDs da configuração
 */
export function montarAmbiente({ projetos = ['demo'], sids = null } = {}) {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'yui-lab-worker-')));
  const d = (...p) => path.join(tmp, ...p);
  const amb = {
    tmp, raiz: d('projetos'), fila: d('fila'), pedidos: d('fila', 'pedidos'), respostas: d('fila', 'respostas'), estado: d('estado'), vazio: d('vazio'), gitTmp: d('tmpgit'), db: d('db'),
    gitRaiz: d('ferramentas', 'git'), segredoArq: d('worker', 'canal'), configArq: d('worker', 'config.json'), fora: d('fora-do-lab'),
  };
  for (const p of [amb.raiz, amb.pedidos, amb.respostas, amb.estado, amb.vazio, amb.gitTmp, amb.db, path.dirname(amb.segredoArq), path.join(amb.gitRaiz, 'mingw64', 'bin'), amb.fora]) fs.mkdirSync(p, { recursive: true });
  amb.segredoHex = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(amb.segredoArq, amb.segredoHex);
  amb.segredo = Buffer.from(amb.segredoHex, 'hex');
  const manifesto = {};
  for (const a of ARQUIVOS_DO_GIT) {
    const destino = path.join(amb.gitRaiz, 'mingw64', 'bin', a);
    fs.copyFileSync(path.join(GIT_DO_PC, a), destino);
    manifesto[`mingw64/bin/${a}`] = sha256(fs.readFileSync(destino));
  }
  amb.manifesto = manifesto;
  amb.gitExe = path.join(amb.gitRaiz, 'mingw64', 'bin', 'git.exe');
  amb.sids = sids ?? { sistema: 'S-1-5-18', administradores: 'S-1-5-32-544', worker: SID_WORKER_FALSO };
  amb.configObj = {
    raiz: amb.raiz, fila: amb.fila, segredo: amb.segredoArq, estado: amb.estado, vazio: amb.vazio, tmp: amb.gitTmp,
    git: { exe: amb.gitExe, manifesto }, sids: amb.sids, intervaloMs: 20,
  };
  fs.writeFileSync(amb.configArq, JSON.stringify(amb.configObj, null, 2));
  amb.criarProjeto = (nome, extras = {}) => criarProjeto(amb, nome, extras);
  amb.limpar = () => { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* inofensivo */ } };
  for (const p of projetos) amb.criarProjeto(p);
  return amb;
}

export const APP_ORIGINAL = "export function soma(a, b) {\n  return a + b;\n}\n\nexport const nome = 'demo';\n";

/** Um projeto fictício na raiz: arquivos, lab-manifesto.json válido e um git NOVO com a base (como o script de cópia deixa). */
export function criarProjeto(amb, nome, extras = {}) {
  const dir = path.join(amb.raiz, nome);
  fs.mkdirSync(dir, { recursive: true });
  escrever(dir, 'README.md', `# ${nome}\n`);
  escrever(dir, 'src/app.js', APP_ORIGINAL);
  escrever(dir, 'src/outro.js', 'export const outro = 1; // achei-me\n');
  escrever(dir, 'docs/notas.md', 'notas\nachei-me aqui\n');
  for (const [rel, c] of Object.entries(extras)) escrever(dir, rel, c);
  const manifesto = { versao: 1, projeto: nome, hashDaLista: sha256(nome), arquivosCopiados: 4, data: '2026-12-01T12:00:00Z', origemCommit: 'a'.repeat(40) };
  fs.writeFileSync(path.join(dir, 'lab-manifesto.json'), JSON.stringify(manifesto, null, 2));
  gitPCOk(dir, 'init', '-q', '--template=');
  gitPCOk(dir, 'config', 'user.name', 'Lab'); gitPCOk(dir, 'config', 'user.email', 'lab@exemplo.invalid');
  gitPCOk(dir, 'config', 'core.autocrlf', 'false'); gitPCOk(dir, 'config', 'core.safecrlf', 'false'); gitPCOk(dir, 'config', 'core.fileMode', 'false'); gitPCOk(dir, 'config', 'commit.gpgsign', 'false');
  gitPCOk(dir, 'add', '-A');
  gitPCOk(dir, 'commit', '-q', '-m', 'base', '--no-verify');
  return dir;
}

/** Um retrato (caminho -> sha256) de TODOS os arquivos de uma pasta (inclusive .git), para provar que nada mudou. */
export function retrato(dir, { semGit = false } = {}) {
  const out = {};
  const andar = (p, rel) => {
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      if (semGit && !rel && e.name === '.git') continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) { out[r] = 'link'; continue; }
      if (e.isDirectory()) { out[r] = 'dir'; andar(path.join(p, e.name), r); } else out[r] = sha256(fs.readFileSync(path.join(p, e.name)));
    }
  };
  andar(dir, '');
  return out;
}
