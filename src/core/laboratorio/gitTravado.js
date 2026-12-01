// Laboratório da Yui: o ÚNICO lugar que executa o `git` (servidor e script de cópia). Condição final da Liz: o git do laboratório é só versionamento e diff, NUNCA executor.
//
// Um repositório da cópia (ou um projeto de origem) pode trazer hooks, filtros, drivers de diff, `core.fsmonitor`, `core.sshCommand`, `credential.helper`, um pager ou um
// `diff.external`: tudo isso é código que o git executaria. Por isso todo comando roda com configuração CONTROLADA:
//  - ambiente: nenhum GIT_* herdado (GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE, GIT_EXEC_PATH, GIT_SSH*, GIT_PROXY*, GIT_EXTERNAL_DIFF, GIT_CONFIG_*...), sem configuração de sistema
//    (GIT_CONFIG_NOSYSTEM=1), global apontando para um arquivo vazio, sem pergunta (GIT_TERMINAL_PROMPT=0, GIT_ASKPASS vazio) e HOME neutro;
//  - sempre `-c`: hooks desligados (hooksPath numa pasta que não existe), fsmonitor, pager, diff.external, protocolos, sshCommand, credential.helper, askPass e gpgsign;
//  - diff: sempre `--no-ext-diff --no-textconv`;
//  - o repositório vai por `--git-dir` e `--work-tree` (argumentos), nunca por variável de ambiente.
// Um `.gitattributes` vindo do projeto que peça `filter=` ou `diff=` NÃO tem efeito: o driver só existe se estiver na configuração, e a configuração do laboratório não define nenhum.
// Os testes (tests/test-laboratorio-seguranca.js) varrem o código: nenhum outro arquivo do laboratório pode importar `child_process`.
import { execFile, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const MENSAGEM_GIT_NAO_ENCONTRADO = 'O git do laboratório não foi encontrado (YUI_LAB_GIT).';

/**
 * O programa do git: `env.YUI_LAB_GIT` (caminho ABSOLUTO do git.exe; o notebook não tem git no PATH) ou, sem a variável, `git`.
 * Variável definida mas relativa ou inexistente = erro claro; NUNCA cai para o PATH.
 * @returns {{ programa: string } | { erro: string }}
 */
export function programaDoGit(env = process.env) {
  const v = typeof env?.YUI_LAB_GIT === 'string' ? env.YUI_LAB_GIT.trim() : '';
  if (!v) return { programa: 'git' };
  try {
    if (path.isAbsolute(v) && fs.statSync(v).isFile()) return { programa: v };
  } catch { /* cai no erro abaixo */ }
  return { erro: MENSAGEM_GIT_NAO_ENCONTRADO };
}

/** A configuração (.git/config) da cópia só pode ter o que o script de cópia grava: nada de filtro, driver de diff, include, remoto, credencial, alias, hooksPath, fsmonitor, sshCommand, pager etc. */
export function configDaCopiaSegura(base) {
  let t;
  try { t = fs.readFileSync(path.join(base, '.git', 'config'), 'utf8'); } catch { return false; }
  if (/^\s*\[\s*(filter|diff|difftool|merge|mergetool|include|includeIf|remote|url|credential|alias|submodule|protocol|gpg|sendemail|http|ssh|uploadpack|receive|transfer)\b/im.test(t)) return false;
  if (/^\s*(fsmonitor|sshcommand|hookspath|pager|askpass|gitproxy|editor|attributesfile|excludesfile|external|textconv|helper|program|worktree)\s*=/im.test(t)) return false;
  return true;
}

/** A pasta neutra (HOME do git): vazia, só com o arquivo de configuração global VAZIO. Nunca tem hooks. */
export function pastaNeutraDoGit() {
  const dir = path.join(os.tmpdir(), `yui-lab-git-${typeof process.getuid === 'function' ? process.getuid() : 'u'}`);
  try { fs.mkdirSync(dir, { recursive: true }); } catch { /* o git reclama sozinho se não der */ }
  const global = path.join(dir, 'gitconfig-vazio');
  try { fs.writeFileSync(global, ''); } catch { /* idem */ }
  return { dir, global, hooks: path.join(dir, 'sem-hooks') }; // `sem-hooks` NÃO é criada: hooksPath inexistente = nenhum hook roda
}

/** As opções `-c`, sempre as mesmas, na ordem. */
export function argumentosDeConfiguracao(hooks = pastaNeutraDoGit().hooks) {
  return [
    '-c', `core.hooksPath=${hooks}`,
    '-c', 'core.fsmonitor=false',
    '-c', 'core.pager=cat',
    '-c', 'diff.external=',
    '-c', 'protocol.allow=never',
    '-c', 'core.sshCommand=',
    '-c', 'credential.helper=',
    '-c', 'core.askPass=',
    '-c', 'commit.gpgsign=false',
    '-c', 'core.autocrlf=false',
    '-c', 'core.safecrlf=false',
    '-c', 'core.quotepath=off',
  ];
}

/** O ambiente do git: o do processo SEM nenhuma variável GIT_* (nem as que eu defino aqui: redefinidas abaixo), com a configuração travada. */
export function ambienteDoGit(base = process.env) {
  const { dir, global } = pastaNeutraDoGit();
  const env = {};
  for (const [k, v] of Object.entries(base ?? {})) {
    const K = k.toUpperCase();
    if (K.startsWith('GIT_') || K === 'SSH_ASKPASS' || K === 'SSH_AUTH_SOCK' || K === 'XDG_CONFIG_HOME' || K === 'PAGER' || K === 'EDITOR' || K === 'VISUAL') continue;
    env[k] = v;
  }
  return Object.assign(env, {
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: global, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', GIT_PAGER: 'cat',
    HOME: dir, USERPROFILE: dir, XDG_CONFIG_HOME: dir,
  });
}

/**
 * O ambiente do git do WORKER, montado do zero (nada herdado do processo): SystemRoot, PATH só com System32, TEMP/TMP na pasta própria, HOME neutro e os GIT_* travados.
 * `isolado` = { tmp, home }; as duas pastas e o arquivo de configuração global VAZIO (`<home>/gitconfig-vazio`) são criados por quem chama (o worker), nunca aqui.
 */
export function ambienteIsolado({ tmp, home }) {
  const systemRoot = process.env.SystemRoot || process.env.SYSTEMROOT || 'C:\\Windows';
  return {
    SystemRoot: systemRoot, PATH: path.join(systemRoot, 'System32'), TEMP: tmp, TMP: tmp,
    HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home,
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(home, 'gitconfig-vazio'), GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', GIT_PAGER: 'cat',
  };
}

const DIFFS = new Set(['diff', 'show', 'log', 'diff-tree', 'diff-index', 'diff-files']);

/** Monta { args, env } de um comando: `[--git-dir, --work-tree], -c..., subcomando...`; diff leva `--no-ext-diff --no-textconv` (sem repetir). */
export function montarComandoGit(args, { gitDir = null, workTree = null, env = process.env, isolado = null } = {}) {
  const resto = [...args].map(String);
  if (DIFFS.has(resto[0])) {
    for (const f of ['--no-ext-diff', '--no-textconv']) if (!resto.includes(f)) resto.splice(1, 0, f);
  }
  const alvo = [];
  if (gitDir) alvo.push('--git-dir', gitDir);
  if (workTree) alvo.push('--work-tree', workTree);
  if (isolado) return { args: [...alvo, ...argumentosDeConfiguracao(path.join(isolado.home, 'sem-hooks')), ...resto], env: ambienteIsolado(isolado) };
  return { args: [...alvo, ...argumentosDeConfiguracao(), ...resto], env: ambienteDoGit(env) };
}

/**
 * Roda o git (assíncrono) com a configuração travada. Nunca lança: { ok, saida, erro }.
 * @param {string[]} args  subcomando e argumentos
 * @param {{ cwd?: string, gitDir?: string, workTree?: string, timeoutMs?: number, env?: object, programa?: string, isolado?: { tmp: string, home: string } }} [o]
 *   `programa` (caminho ABSOLUTO do git.exe, do arquivo de configuração do worker) vale no lugar de YUI_LAB_GIT; `isolado` monta o ambiente do zero (worker).
 */
export function gitDoLaboratorio(args, { cwd, gitDir = null, workTree = null, timeoutMs = 60_000, env = process.env, programa = null, isolado = null } = {}) {
  const prog = programaDoGit(programa ? { YUI_LAB_GIT: programa } : env);
  if (prog.erro) return Promise.resolve({ ok: false, saida: '', erro: prog.erro, naoEncontrado: true });
  const c = montarComandoGit(args, { gitDir, workTree, env, isolado });
  return new Promise((resolve) => {
    execFile(prog.programa, c.args, { cwd, encoding: 'utf8', timeout: timeoutMs, windowsHide: true, maxBuffer: 64 * 1024 * 1024, env: c.env },
      (erro, stdout, stderr) => resolve(erro?.code === 'ENOENT'
        ? { ok: false, saida: '', erro: MENSAGEM_GIT_NAO_ENCONTRADO, naoEncontrado: true }
        : { ok: !erro, saida: String(stdout ?? ''), erro: String(stderr ?? '').trim() || (erro ? String(erro.message ?? erro) : '') }));
  });
}

/** A mesma coisa, síncrona (o script de cópia no PC). { ok, saida, codigo, erro } */
export function gitDoLaboratorioSync(args, { cwd, gitDir = null, workTree = null, timeoutMs = 10 * 60_000, env = process.env } = {}) {
  const prog = programaDoGit(env);
  if (prog.erro) return { ok: false, saida: prog.erro, codigo: null, erro: new Error(prog.erro), naoEncontrado: true };
  const c = montarComandoGit(args, { gitDir, workTree, env });
  const r = spawnSync(prog.programa, c.args, { cwd, encoding: 'utf8', timeout: timeoutMs, windowsHide: true, maxBuffer: 256 * 1024 * 1024, env: c.env });
  return { ok: r.status === 0 && !r.error, saida: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim(), codigo: r.status, erro: r.error };
}
