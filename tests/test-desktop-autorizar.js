// Testes do YUI DESKTOP (prova de conceito): POST /v1/desktop/autorizar. O PI propõe, a Yui decide (allow | ask | deny), só o dono, falha fechada.
// Num processo só, servidor em 127.0.0.1:porta aleatória, banco/auditoria/logs em pasta temporária. Nada é executado. Execução: npm run test:desktopautorizar
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';

const raiz = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-desktop-'));
process.env.DATABASE_DIR = tmp;
process.env.YUI_AUDIT_FILE = path.join(tmp, 'audit.jsonl');
process.env.YUI_OWNER_ID = '111';
process.env.YUI_MEMORY_ENABLED = 'false';
process.env.LOG_LEVEL = 'error';
process.env.YUI_READ_ONLY = 'false'; // o modo somente leitura da Yui (padrão true) nega toda escrita: testado à parte, no fim
delete process.env.AI_BASE_URL;
delete process.env.AI_BACKEND;
process.chdir(tmp);
process.on('exit', () => { try { process.chdir(raiz); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); } catch { /* inofensivo */ } });

const { createApiServer, parseTokens } = await import('../src/core/api/server.js');
const dk = await import('../src/core/orquestracao/desktopAutorizar.js');
const { registroPadrao } = await import('../src/core/runtime/registro.js');

let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log(`  ✔ ${name}`); };

const DONO = 'token-do-dono-0123456789';
const MEMBRO = 'token-do-membro-0123456789';
const PROJETO = 'D:\\Projetos\\Teste PoC';
const linhas = [];
const envAtivo = { YUI_DESKTOP: 'ativo', YUI_DESKTOP_PROJETOS: `${PROJETO};E:/outro`, YUI_DESKTOP_BLOQUEADOS: 'C:/Yui' };

async function abrir({ env = envAtivo, registro = null } = {}) {
  const desktop = dk.criarAutorizadorDesktop({ env, registro, raiz: 'D:/Projetos/Yui', gravar: (l) => { linhas.push(l); } });
  const server = createApiServer({ tokens: parseTokens(`${DONO}=111,${MEMBRO}=222`), desktop });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const pedir = async (corpo, token = DONO) => {
    const res = await fetch(`${base}/v1/desktop/autorizar`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(corpo) });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  return { pedir, fechar: () => new Promise((r) => server.close(r)) };
}
const chamada = (ferramenta, parametros = {}, extra = {}) => ({ sessao: 'sessao-1', ferramenta, parametros, cwd: PROJETO, origem: 'pi', ...extra });

console.log('Yui Desktop: /v1/desktop/autorizar');

await test('registro: as ferramentas do Desktop existem com as classes combinadas (canal desktop, só o dono)', () => {
  const r = registroPadrao();
  const classes = { 'desktop.read': 1, 'desktop.bash_inspecao': 1, 'desktop.write': 3, 'desktop.edit': 3, 'desktop.mcp': 4, 'desktop.subagente': 4, 'desktop.bash': 6 };
  for (const [id, c] of Object.entries(classes)) {
    const d = r.consultar(id);
    assert.ok(d, id);
    assert.equal(d.riskClass, c, id);
    assert.deepEqual(d.allowedChannels, ['desktop'], id);
    assert.deepEqual(d.roles, ['owner'], id);
  }
});

const s = await abrir();

await test('allow: leitura dentro do projeto permitido', async () => {
  const r = await s.pedir(chamada('Read', { file_path: `${PROJETO}\\src\\index.js` }));
  assert.equal(r.status, 200);
  assert.equal(r.json.decisao, 'allow', r.json.motivo);
  const g = await s.pedir(chamada('Grep', { pattern: 'TODO', path: 'src' }));
  assert.equal(g.json.decisao, 'allow', g.json.motivo);
});

await test('deny: leitura fora dos projetos, com ".." escapando, e cwd fora', async () => {
  assert.equal((await s.pedir(chamada('Read', { file_path: 'D:/Projetos/outro/a.txt' }))).json.decisao, 'deny');
  assert.equal((await s.pedir(chamada('Read', { file_path: '..\\..\\Windows\\win.ini' }))).json.decisao, 'deny');
  assert.equal((await s.pedir(chamada('Read', {}, { cwd: 'D:/Projetos' }))).json.decisao, 'deny');
  assert.equal((await s.pedir(chamada('Read', { file_path: 'C:/Windows/System32/drivers/etc/hosts' }))).json.decisao, 'deny');
});

await test('deny: segredo (.env, chave, .ssh) mesmo dentro do projeto', async () => {
  for (const f of ['.env', '.env.local', 'certs/servidor.pem', 'config/credentials.json', '.ssh/id_rsa']) {
    const r = await s.pedir(chamada('Read', { file_path: f }));
    assert.equal(r.json.decisao, 'deny', f);
  }
  assert.equal((await s.pedir(chamada('Glob', { pattern: '**/.env' }))).json.decisao, 'deny');
});

await test('deny: pasta da Yui (raiz do servidor e as bloqueadas), mesmo se estiver na lista de projetos', async () => {
  const env = { ...envAtivo, YUI_DESKTOP_PROJETOS: 'D:/Projetos/Yui;C:/Yui' };
  const a = dk.criarAutorizadorDesktop({ env, raiz: 'D:/Projetos/Yui', gravar: () => {} });
  const dono = { userId: '111', role: 'OWNER' };
  assert.equal(a.autorizar(dono, { ...chamada('Read', { file_path: 'D:/Projetos/Yui/src/index.js' }), cwd: 'D:/Projetos/Yui' }).decisao, 'deny');
  assert.equal(a.autorizar(dono, { ...chamada('Read', { file_path: 'C:/Yui/x.js' }), cwd: 'C:/Yui' }).decisao, 'deny');
});

await test('bash: inspeção curta passa; escrita, instalação, exclusão e encadeamento são negados', async () => {
  for (const c of ['git status', 'git diff --stat', 'ls -la', 'dir']) assert.equal((await s.pedir(chamada('Bash', { command: c }))).json.decisao, 'allow', c);
  for (const c of ['rm -rf src', 'npm install x', 'git status; rm -rf .', 'git status && del a', 'echo a > b.txt', 'git push', 'git diff --output=x', 'powershell -c x', 'git log $(whoami)']) {
    const r = await s.pedir(chamada('Bash', { command: c }));
    assert.equal(r.json.decisao, 'deny', c);
  }
});

await test('ask: escrita/edição no projeto, MCP, plugin e subagente pedem aprovação (com aprovacaoId)', async () => {
  for (const [f, p] of [['Write', { file_path: 'novo.txt' }], ['Edit', { file_path: 'src/a.js' }], ['mcp_github_list', {}], ['plugin_x_y', {}], ['Task', { prompt: 'x' }]]) {
    const r = await s.pedir(chamada(f, p));
    assert.equal(r.json.decisao, 'ask', f);
    assert.match(r.json.aprovacaoId, /^[0-9a-f-]{36}$/);
  }
  assert.equal((await s.pedir(chamada('Write', { file_path: 'D:/fora/x.txt' }))).json.decisao, 'deny');
});

await test('deny: ferramenta desconhecida, origem errada, sessão ausente', async () => {
  assert.equal((await s.pedir(chamada('Computer', {}))).json.decisao, 'deny');
  assert.equal((await s.pedir(chamada('Read', {}, { origem: 'outro' }))).json.decisao, 'deny');
  assert.equal((await s.pedir(chamada('Read', {}, { sessao: '' }))).json.decisao, 'deny');
});

await test('só o dono: membro recebe 403 deny; sem token 401', async () => {
  const m = await s.pedir(chamada('Read', { file_path: 'a.txt' }), MEMBRO);
  assert.equal(m.status, 403);
  assert.equal(m.json.decisao, 'deny');
  assert.equal((await s.pedir(chamada('Read', {}), null)).status, 401);
});

await test('auditoria: cada decisão registrada, sem caminho nem parâmetros em claro', async () => {
  assert.ok(linhas.length >= 10);
  const texto = JSON.stringify(linhas);
  assert.ok(!texto.includes('Teste PoC') && !texto.includes('index.js') && !texto.includes('rm -rf'), 'sem conteúdo bruto');
  assert.ok(linhas.every((l) => ['allow', 'ask', 'deny'].includes(l.decisao) && l.paramsHash !== undefined));
});
await s.fechar();

await test('off (padrão) = 404, mesmo para o dono e sem token', async () => {
  const o = await abrir({ env: {} });
  assert.equal((await o.pedir(chamada('Read', {}))).status, 404);
  assert.equal((await o.pedir(chamada('Read', {}), null)).status, 404);
  await o.fechar();
});

await test('falha -> deny (registro que lança)', async () => {
  const quebrado = { consultar() { throw new Error('registro fora do ar'); } };
  const f = await abrir({ registro: quebrado });
  const r = await f.pedir(chamada('Read', { file_path: 'a.txt' }));
  assert.equal(r.status, 200);
  assert.equal(r.json.decisao, 'deny');
  await f.fechar();
});

await test('sem projetos (YUI_DESKTOP_PROJETOS vazio) = nada permitido', () => {
  const a = dk.criarAutorizadorDesktop({ env: { YUI_DESKTOP: 'ativo' }, gravar: () => {} });
  assert.equal(a.autorizar({ userId: '111', role: 'OWNER' }, chamada('Read', { file_path: 'a.txt' })).decisao, 'deny');
});

await test('modo somente leitura da Yui (YUI_READ_ONLY, padrão true): escrita/MCP/subagente viram deny; leitura continua', () => {
  process.env.YUI_READ_ONLY = 'true';
  try {
    const a = dk.criarAutorizadorDesktop({ env: envAtivo, raiz: 'D:/Projetos/Yui', gravar: () => {} });
    const dono = { userId: '111', role: 'OWNER' };
    assert.equal(a.autorizar(dono, chamada('Write', { file_path: 'x.txt' })).decisao, 'deny');
    assert.equal(a.autorizar(dono, chamada('Task', {})).decisao, 'deny');
    assert.equal(a.autorizar(dono, chamada('Read', { file_path: 'x.txt' })).decisao, 'allow');
  } finally { process.env.YUI_READ_ONLY = 'false'; }
});

await test('revisão de segurança: bash de inspeção não altera nem lê fora do projeto', () => {
  for (const cmd of ['git branch -D main', 'git branch -f x', 'git branch -m a b', 'git diff --no-index C:/Users/mauri/.ssh/id_ed25519 nul',
    'ls C:/Users/mauri/AppData', 'ls /etc', 'ls ../..', 'git show HEAD:.env', 'git diff --ext-diff', 'git log --output=x', 'dir .env', 'ls E:foo']) {
    assert.equal(dk.bashDeInspecao(cmd), false, cmd);
  }
  for (const cmd of ['git status', 'git branch', 'git diff', 'git log -5', 'ls src', 'pwd']) assert.equal(dk.bashDeInspecao(cmd), true, cmd);
});

await test('revisão de segurança: streams NTFS e caminho relativo a outro drive são negados', () => {
  const op = { cwd: PROJETO, env: envAtivo, raiz: 'D:/Projetos/Yui' };
  assert.equal(dk.conferirCaminho(`${PROJETO}/.env::$DATA`, op).ok, false);
  assert.equal(dk.conferirCaminho(`${PROJETO}/a.txt:oculto`, op).ok, false);
  assert.equal(dk.conferirCaminho('E:foo', op).ok, false);
  assert.equal(dk.normalizarCaminho('E:foo', PROJETO), null);
  assert.equal(dk.conferirCaminho('a.txt', op).ok, true);
});

await test('revisão de segurança: nome desktop.* do cliente é negado; Glob/Grep não saem do projeto', () => {
  const a = dk.criarAutorizadorDesktop({ env: envAtivo, raiz: 'D:/Projetos/Yui', gravar: () => {} });
  const dono = { userId: '111', role: 'OWNER' };
  assert.equal(dk.ferramentaDoRegistro('desktop.bash_inspecao', { command: 'rm -rf /' }), null);
  assert.equal(dk.ferramentaDoRegistro('desktop.read'), null);
  assert.equal(a.autorizar(dono, chamada('desktop.bash_inspecao', { command: 'rm -rf /' })).decisao, 'deny');
  for (const pattern of ['../../**/*', 'C:/Users/**/*', '/etc/*']) assert.equal(a.autorizar(dono, chamada('Glob', { pattern })).decisao, 'deny', pattern);
  assert.equal(a.autorizar(dono, chamada('Grep', { pattern: 'x', glob: '../**/*.js' })).decisao, 'deny');
  assert.equal(a.autorizar(dono, chamada('Glob', { pattern: 'src/**/*.js' })).decisao, 'allow');
  assert.equal(a.autorizar(dono, chamada('Grep', { pattern: 'a:b' })).decisao, 'allow');
});

console.log(`\n${passed} testes passaram.`);
