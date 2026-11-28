// FASE G: a ÁREA ISOLADA de uma melhoria. Um git worktree NOVO, numa branch yui/<id>-<assunto>, dentro de YUI_AUTOMELHORIA_DIR.
// O que isola (doc 02 §9; Windows Home não tem Sandbox nem Hyper-V):
//  - git só com subcomandos LOCAIS (worktree add, status, diff, add, commit, log, rev-parse). push, merge, pull, fetch, rebase, reset, checkout e tudo o
//    mais são recusados ANTES de chamar o git: merge e deploy são classe 6/7 e só o dono faz;
//  - o ambiente dos processos filhos é uma LISTA BRANCA (sem tokens, chaves, senhas nem caminhos dos bancos de produção); DATABASE_DIR, TEMP e os logs
//    apontam para dentro da própria área (banco vazio; se precisar de dados, só cópias anonimizadas postas lá de propósito);
//  - leitura e escrita de arquivo só dentro da área, e nunca .env*, secrets/, chaves ou bancos (*.db, *.sqlite);
//  - a área nunca fica dentro da pasta de segredos, da pasta do projeto em produção nem da pasta dos bancos.
import fs from 'node:fs';
import path from 'node:path';
import { nomeDaBranch, validarBranch } from '../dev/tarefas.js';

export class ErroDeIsolamento extends Error {
  constructor(codigo, texto) { super(texto); this.code = codigo; }
}

const dentro = (base, alvo) => {
  const rel = path.relative(path.resolve(base), path.resolve(alvo));
  const norm = process.platform === 'win32' ? rel.toLowerCase() : rel;
  return norm === '' || (!norm.startsWith('..') && !path.isAbsolute(norm));
};

/** Arquivos que nunca são lidos nem escritos pela área (mesmo que apareçam nela). */
export function arquivoProibido(p) {
  const n = String(p ?? '').replace(/\\/g, '/').toLowerCase();
  return /(^|\/)\.env(\.|$)/.test(n) || /(^|\/)secrets?(\/|$)/.test(n) || /\.(db|sqlite|sqlite3|db-wal|db-shm|pem|key|pfx|p12)$/.test(n) || /(^|\/)\.git(\/|$)/.test(n)
    || /(^|\/)(id_rsa|id_ed25519|notebook_yui)(\.pub)?$/.test(n) || /(^|\/)credentials?[^/]*\.json$/.test(n) || /(^|\/)token[^/]*\.json$/.test(n);
}

/** Pastas que a área nunca pode conter nem estar dentro: segredos, bancos e o projeto em produção. */
export function pastasProibidas(env = process.env, { repo = null } = {}) {
  const lista = ['C:\\Yui\\secrets', env.DATABASE_DIR, repo].filter(Boolean).map((p) => path.resolve(String(p)));
  return [...new Set(lista)];
}

/** Confere a pasta base das áreas. */
export function validarDiretorio(dir, { env = process.env, repo = null } = {}) {
  if (!dir || !path.isAbsolute(dir)) throw new ErroDeIsolamento('dir-invalido', 'YUI_AUTOMELHORIA_DIR precisa ser um caminho absoluto.');
  for (const p of pastasProibidas(env, { repo })) {
    if (dentro(p, dir) || dentro(dir, p)) throw new ErroDeIsolamento('dir-proibido', 'A área isolada não pode ficar junto dos segredos, dos bancos nem do projeto em produção.');
  }
  return path.resolve(dir);
}

const GIT_PERMITIDO = Object.freeze({
  worktree: (a) => a[1] === 'add' || a[1] === 'list' || a[1] === 'prune' || (a[1] === 'remove' && a.length <= 4),
  // só apaga branches da própria automelhoria (yui/...), nunca main nem outra
  branch: (a) => a[1] === '-D' && a.length === 3 && /^yui\/mel\d+[-a-z0-9]*$/.test(a[2]),
  status: () => true, diff: () => true, log: () => true, 'rev-parse': () => true, add: () => true,
  commit: (a) => !a.some((x) => /^--(amend|no-verify)$/.test(x)),
});
/** Recusa (lança) tudo o que não for um subcomando git local permitido. Nunca push, merge, pull, fetch, rebase, reset, checkout, remote, config. */
export function conferirGit(args) {
  const a = (args ?? []).map(String);
  const regra = GIT_PERMITIDO[a[0]];
  if (!regra || !regra(a) || a.some((x) => /^-c$|^--exec-path|^--git-dir|^--work-tree/.test(x))) {
    throw new ErroDeIsolamento('git-proibido', `git ${a[0] ?? ''} não é permitido na área isolada (merge, push e deploy são só do dono).`);
  }
  return a;
}

const CHAVES_DO_AMBIENTE = ['PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'windir', 'ComSpec', 'COMSPEC', 'OS', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'LANG', 'TZ'];
/** O ambiente dos processos filhos: lista branca + pastas da própria área. Nada de token, chave, senha, OWNER_ID nem caminho de banco de produção. */
export function ambienteIsolado(area, env = process.env) {
  const out = {};
  for (const k of CHAVES_DO_AMBIENTE) if (env[k] !== undefined) out[k] = env[k];
  const tmp = path.join(area, '.yui-area', 'tmp');
  Object.assign(out, {
    NODE_ENV: 'test', CI: '1', YUI_AREA_ISOLADA: '1',
    TEMP: tmp, TMP: tmp, HOME: path.join(area, '.yui-area', 'home'), USERPROFILE: path.join(area, '.yui-area', 'home'),
    DATABASE_DIR: path.join(area, '.yui-area', 'db'), YUI_AUDIT_FILE: path.join(area, '.yui-area', 'audit.jsonl'), YUI_FACHADA_LOG: path.join(area, '.yui-area', 'fachada.jsonl'),
    GIT_TERMINAL_PROMPT: '0', npm_config_offline: 'true',
  });
  return out;
}

/** Leitura e escrita SÓ dentro da área, e nunca arquivo proibido. É o único acesso a arquivo que o trabalhador (a IA) recebe. */
export function fsDaArea(area, fsImpl = fs) {
  const resolver = (rel) => {
    const alvo = path.resolve(area, String(rel ?? ''));
    if (!dentro(area, alvo) || alvo === path.resolve(area)) throw new ErroDeIsolamento('fora-da-area', 'Caminho fora da área isolada.');
    if (arquivoProibido(path.relative(area, alvo))) throw new ErroDeIsolamento('arquivo-proibido', 'Arquivo de segredo, .env ou banco: proibido na área isolada.');
    return alvo;
  };
  return Object.freeze({
    ler: (rel) => fsImpl.readFileSync(resolver(rel), 'utf8'),
    escrever: (rel, texto) => { const a = resolver(rel); fsImpl.mkdirSync(path.dirname(a), { recursive: true }); fsImpl.writeFileSync(a, String(texto)); },
    existe: (rel) => { try { return fsImpl.existsSync(resolver(rel)); } catch { return false; } },
  });
}

/** Tira da área qualquer coisa proibida que tenha vindo no checkout (não deveria: são ignoradas pelo git). Devolve o que tirou. */
export function limparArea(area, fsImpl = fs) {
  const tirados = [];
  const andar = (d, rel = '') => {
    let itens = [];
    try { itens = fsImpl.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const it of itens) {
      const r = rel ? `${rel}/${it.name}` : it.name;
      if (it.name === 'node_modules' || it.name === '.git' || it.name === '.yui-area') continue;
      if (arquivoProibido(r)) { fsImpl.rmSync(path.join(d, it.name), { recursive: true, force: true }); tirados.push(r); continue; }
      if (it.isDirectory()) andar(path.join(d, it.name), r);
    }
  };
  andar(area);
  return tirados;
}

/**
 * Cria o worktree NOVO da melhoria. `git(args, { cwd })` é injetado (devolve stdout); toda chamada passa por conferirGit.
 * @returns {Promise<{ area: string, branch: string, base: string }>}
 */
export async function prepararArea({ repo, dir, id, titulo, git, env = process.env, fsImpl = fs }) {
  const base = validarDiretorio(dir, { env, repo });
  const branch = nomeDaBranch(`mel${id}`, titulo);
  const b = validarBranch(branch);
  if (!b.ok) throw new ErroDeIsolamento(b.codigo, b.texto);
  const area = path.join(base, `melhoria-${Number(id)}`);
  const g = (args, cwd) => git(conferirGit(args), { cwd });
  if (fsImpl.existsSync(area)) {
    // Área de uma tentativa anterior desta mesma melhoria (ex.: falhou e foi aprovada de novo): descarta e recria. Sem a marca .yui-area, recusa.
    if (!fsImpl.existsSync(path.join(area, '.yui-area'))) throw new ErroDeIsolamento('area-existe', 'A pasta desta melhoria já existe e não é uma área da Yui.');
    await descartarArea({ repo, dir, id, branch, git, env, fsImpl });
  }
  const commitBase = String(await g(['rev-parse', 'HEAD'], repo)).trim();
  await g(['worktree', 'add', '-b', branch, area, commitBase], repo);
  limparArea(area, fsImpl);
  ligarDependencias(repo, area, fsImpl);
  for (const p of ['tmp', 'home', 'db']) fsImpl.mkdirSync(path.join(area, '.yui-area', p), { recursive: true });
  return { area, branch, base: commitBase };
}

/** node_modules do repositório ligado (junção, só leitura na prática) na área: os testes rodam sem `npm install` (que rodaria scripts de instalação sem revisão). */
export function ligarDependencias(repo, area, fsImpl = fs) {
  const origem = path.join(repo, 'node_modules');
  const alvo = path.join(area, 'node_modules');
  try {
    if (!fsImpl.existsSync(origem) || fsImpl.existsSync(alvo)) return false;
    fsImpl.symlinkSync(origem, alvo, 'junction');
    return true;
  } catch { return false; }
}

/** Remove a área (worktree remove --force + prune) e a branch yui/melN. Nunca mexe fora de YUI_AUTOMELHORIA_DIR. */
export async function descartarArea({ repo, dir, id, branch = null, git, env = process.env, fsImpl = fs }) {
  const base = validarDiretorio(dir, { env, repo });
  const area = path.join(base, `melhoria-${Number(id)}`);
  if (!dentro(base, area)) throw new ErroDeIsolamento('fora-da-area', 'Caminho fora da área isolada.');
  const g = (args) => git(conferirGit(args), { cwd: repo });
  // a junção do node_modules sai primeiro (unlink não segue a junção: não apaga as dependências do repositório)
  try { const nm = path.join(area, 'node_modules'); if (fsImpl.lstatSync(nm).isSymbolicLink()) fsImpl.unlinkSync(nm); } catch { /* */ }
  try { await g(['worktree', 'remove', '--force', area]); } catch { /* pode já não estar registrado */ }
  try { fsImpl.rmSync(area, { recursive: true, force: true }); } catch { /* */ }
  try { await g(['worktree', 'prune']); } catch { /* */ }
  if (branch && validarBranch(branch).ok) { try { await g(['branch', '-D', branch]); } catch { /* */ } }
  return { area, branch };
}
