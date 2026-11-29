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
  return { pedir, base, fechar: () => new Promise((r) => server.close(r)) };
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

await test('modo somente leitura da Yui (YUI_READ_ONLY, padrão true): desde 29/11 escrita/subagente seguem pedindo o sim do dono (ask), bash livre negado; leitura continua', () => {
  process.env.YUI_READ_ONLY = 'true';
  try {
    const a = dk.criarAutorizadorDesktop({ env: envAtivo, raiz: 'D:/Projetos/Yui', gravar: () => {} });
    const dono = { userId: '111', role: 'OWNER' };
    assert.equal(a.autorizar(dono, chamada('Write', { file_path: 'x.txt' })).decisao, 'ask');
    assert.equal(a.autorizar(dono, chamada('Task', {})).decisao, 'ask');
    assert.equal(a.autorizar(dono, chamada('Bash', { command: 'rm -rf x' })).decisao, 'deny');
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

// ── Fluxo de aprovação do "ask" (autorização vinculada, DM do dono, uso único, TTL) ──
const { createApprovalManager } = await import('../src/core/security/approvalManager.js');
const dka = await import('../src/core/orquestracao/desktopAprovacao.js');
function montarAprovacao() {
  let t = 1_000_000;
  const avisos = [];
  const am = createApprovalManager({ auditFn: () => {}, now: () => t, persistFile: null });
  const fila = ['K7QD', 'M3PX', 'R8TW', 'Z2HN', 'B5JC'];
  let n = 0;
  const ap = dka.criarAprovacoesDoDesktop({ aprovacoes: am, avisar: async (txt) => { avisos.push(txt); }, agora: () => t, gerarCodigo: () => fila[n++ % fila.length] });
  const a = dk.criarAutorizadorDesktop({ env: envAtivo, raiz: 'D:/Projetos/Yui', gravar: () => {}, aprovacoes: ap });
  return { a, ap, am, avisos, passar: (ms) => { t += ms; } };
}
const donoD = { userId: '111', role: 'OWNER' };
const espera = () => new Promise((r) => setImmediate(r));

await test('aprovação: ask cria autorização vinculada (ação, hash, versão, uso único, TTL 10 min) e avisa o dono com o resumo exato', async () => {
  const { a, am, avisos } = montarAprovacao();
  const r = a.autorizar(donoD, chamada('Edit', { file_path: 'src/x/arquivo.js', old_string: 'a', new_string: 'b' }));
  assert.equal(r.decisao, 'ask');
  const t = am.get(r.aprovacaoId);
  assert.equal(t.action, 'desktop:desktop.edit');
  assert.equal(t.maxUses, 1);
  assert.equal(t.toolVersion, '1.0.0');
  assert.equal(t.expiresAt - t.createdAt, 10 * 60 * 1000);
  assert.match(t.paramsHash, /^[0-9a-f]{64}$/);
  await espera();
  assert.equal(avisos.length, 1);
  assert.match(avisos[0], /^Desktop quer EDITAR d:\/projetos\/teste poc\/src\/x\/arquivo\.js — aprovar\? Responda "sim K7QD" ou "não K7QD"/);
  assert.equal(a.consultarAutorizacao(donoD, r.aprovacaoId).estado, 'pendente');
  // ainda pendente: repetir com o id continua ask (não executa)
  assert.equal(a.autorizar(donoD, chamada('Edit', { file_path: 'src/x/arquivo.js', old_string: 'a', new_string: 'b' }, { aprovacaoId: r.aprovacaoId })).decisao, 'ask');
});

await test('aprovação: "sim" do dono, no mesmo canal, aprova; o mesmo pedido com o id vira allow UMA vez (reuso nega)', () => {
  const { a, ap } = montarAprovacao();
  const c = chamada('Write', { file_path: 'novo.txt', content: 'oi' });
  const r = a.autorizar(donoD, c);
  assert.deepEqual(ap.responder({ texto: 'oi', canal: 'discord_dm', ehDono: false }), { handled: false }); // outra pessoa: não conta nem consome
  assert.deepEqual(ap.responder({ texto: 'sim K7QD', canal: 'app', ehDono: true }), { handled: false }); // outro canal: não conta
  const resp = ap.responder({ texto: 'Sim K7QD!', canal: 'discord_dm', ehDono: true });
  assert.equal(resp.decisao, 'aprovada');
  assert.equal(a.consultarAutorizacao(donoD, r.aprovacaoId).estado, 'aprovada');
  const ok = a.autorizar(donoD, { ...c, aprovacaoId: r.aprovacaoId });
  assert.equal(ok.decisao, 'allow');
  assert.equal(a.consultarAutorizacao(donoD, r.aprovacaoId).estado, 'usada');
  assert.equal(a.autorizar(donoD, { ...c, aprovacaoId: r.aprovacaoId }).decisao, 'deny'); // reuso
  assert.deepEqual(ap.responder({ texto: 'sim', canal: 'discord_dm', ehDono: true }), { handled: false }); // sem código não é resposta ao Desktop
});

await test('aprovação: parâmetro, sessão, cwd ou ferramenta diferente nega (e invalida a aprovação)', () => {
  const { a, ap } = montarAprovacao();
  const c = chamada('Edit', { file_path: 'a.js', old_string: 'x', new_string: 'y' });
  const r = a.autorizar(donoD, c);
  ap.responder({ texto: 'aprovo K7QD', canal: 'discord_dm', ehDono: true });
  for (const outra of [
    { ...c, parametros: { ...c.parametros, new_string: 'Y' } },
    { ...c, sessao: 'sessao-2' },
    { ...c, ferramenta: 'Write' },
  ]) assert.equal(a.autorizar(donoD, { ...outra, aprovacaoId: r.aprovacaoId }).decisao, 'deny');
  assert.equal(a.autorizar(donoD, { ...c, aprovacaoId: r.aprovacaoId }).decisao, 'deny'); // a aprovação caiu com a adulteração
  assert.equal(a.autorizar(donoD, { ...c, aprovacaoId: 'nao-existe' }).decisao, 'deny');
});

await test('aprovação: expiração (10 min) nega, mesmo aprovada; resposta depois de expirar não aprova', () => {
  const m1 = montarAprovacao();
  const c = chamada('Task', { prompt: 'x' });
  const r1 = m1.a.autorizar(donoD, c);
  m1.ap.responder({ texto: 'sim K7QD', canal: 'discord_dm', ehDono: true });
  m1.passar(10 * 60 * 1000 + 1);
  assert.equal(m1.a.consultarAutorizacao(donoD, r1.aprovacaoId).estado, 'expirada');
  assert.equal(m1.a.autorizar(donoD, { ...c, aprovacaoId: r1.aprovacaoId }).decisao, 'deny');
  const m2 = montarAprovacao();
  const r2 = m2.a.autorizar(donoD, c);
  m2.passar(10 * 60 * 1000 + 1);
  assert.equal(m2.ap.responder({ texto: 'sim K7QD', canal: 'discord_dm', ehDono: true }).decisao, 'negada');
  assert.equal(m2.a.autorizar(donoD, { ...c, aprovacaoId: r2.aprovacaoId }).decisao, 'deny');
});

await test('aprovação: resposta ambígua ("ok", "beleza", "pode") NÃO aprova e nega; "não" nega', () => {
  for (const texto of ['ok', 'beleza', 'pode', 'sim, mas depois', 'uhum']) {
    const { a, ap } = montarAprovacao();
    const c = chamada('mcp_github_list', {});
    const r = a.autorizar(donoD, c);
    const resp = ap.responder({ texto: `${texto} K7QD`, canal: 'discord_dm', ehDono: true });
    assert.equal(resp.handled, true, texto);
    assert.equal(resp.decisao, 'negada', texto);
    assert.equal(a.consultarAutorizacao(donoD, r.aprovacaoId).estado, 'negada', texto);
    assert.equal(a.autorizar(donoD, { ...c, aprovacaoId: r.aprovacaoId }).decisao, 'deny', texto);
  }
  const { a, ap } = montarAprovacao();
  const r = a.autorizar(donoD, chamada('Write', { file_path: 'z.txt' }));
  assert.equal(ap.responder({ texto: 'Não K7QD', canal: 'discord_dm', ehDono: true }).decisao, 'negada');
  assert.equal(a.consultarAutorizacao(donoD, r.aprovacaoId).estado, 'negada');
});

await test('revisão de segurança (ALTA): pedido trocado antes da resposta; "sim" com o código do pedido antigo NÃO aprova o novo', async () => {
  const { a, ap, avisos } = montarAprovacao();
  const cA = chamada('Edit', { file_path: 'src/x.js', old_string: 'a', new_string: 'b' });
  const cB = chamada('Write', { file_path: 'src/outro.js', content: 'mal' });
  const rA = a.autorizar(donoD, cA);
  await espera();
  assert.match(avisos[0], /"sim K7QD"/);
  const rB = a.autorizar(donoD, cB); // o agente troca o pedido antes do dono responder
  assert.equal(a.consultarAutorizacao(donoD, rA.aprovacaoId).estado, 'negada');
  const resp = ap.responder({ texto: 'sim K7QD', canal: 'discord_dm', ehDono: true }); // o dono aprova o que LEU (A)
  assert.equal(resp.handled, true);
  assert.equal(resp.decisao, 'negada');
  assert.equal(a.consultarAutorizacao(donoD, rB.aprovacaoId).estado, 'pendente'); // B NÃO foi aprovado
  assert.equal(a.autorizar(donoD, { ...cB, aprovacaoId: rB.aprovacaoId }).decisao, 'ask');
  assert.equal(a.autorizar(donoD, { ...cA, aprovacaoId: rA.aprovacaoId }).decisao, 'deny');
  // código inventado também não aprova
  assert.deepEqual(ap.responder({ texto: 'sim ZZZZ', canal: 'discord_dm', ehDono: true }), { handled: false });
  assert.equal(a.consultarAutorizacao(donoD, rB.aprovacaoId).estado, 'pendente');
  // só o código de B (o aviso que o dono leu por último) aprova B
  assert.equal(ap.responder({ texto: 'sim M3PX', canal: 'discord_dm', ehDono: true }).decisao, 'aprovada');
  assert.equal(a.autorizar(donoD, { ...cB, aprovacaoId: rB.aprovacaoId }).decisao, 'allow');
});

await test('revisão de segurança (MÉDIA): "sim" sem código (resposta a outra pergunta) ou "bom dia" não toca o pedido do Desktop e segue o fluxo normal', () => {
  const { a, ap } = montarAprovacao();
  const c = chamada('Write', { file_path: 'novo.txt', content: 'oi' });
  const r = a.autorizar(donoD, c);
  for (const texto of ['sim', 'Sim!', 'aprovo', 'bom dia', 'não', 'confirmo', 'sim, pode apagar o lembrete']) {
    assert.deepEqual(ap.responder({ texto, canal: 'discord_dm', ehDono: true }), { handled: false }, texto);
    assert.equal(a.consultarAutorizacao(donoD, r.aprovacaoId).estado, 'pendente', texto);
  }
  assert.equal(a.autorizar(donoD, { ...c, aprovacaoId: r.aprovacaoId }).decisao, 'ask');
  assert.equal(ap.responder({ texto: 'sim K7QD', canal: 'discord_dm', ehDono: true }).decisao, 'aprovada');
  assert.equal(a.autorizar(donoD, { ...c, aprovacaoId: r.aprovacaoId }).decisao, 'allow');
});

await test('código do pedido: 4 caracteres sem ambíguos, gerado com crypto', () => {
  for (let i = 0; i < 200; i += 1) assert.match(dka.novoCodigo(), /^[A-HJKMNP-Z2-9]{4}$/);
});

await test('aprovação: bash fora da inspeção continua deny (nunca vira ask); GET /v1/desktop/autorizacao/:id só para o dono', async () => {
  const { a } = montarAprovacao();
  assert.equal(a.autorizar(donoD, chamada('Bash', { command: 'npm install' })).decisao, 'deny');
  const s = await abrir();
  const r = await s.pedir(chamada('Write', { file_path: 'g.txt' }));
  assert.equal(r.json.decisao, 'ask');
  const get = async (id, token) => { const res = await fetch(`${s.base}/v1/desktop/autorizacao/${id}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} }); return { status: res.status, json: await res.json().catch(() => null) }; };
  assert.equal((await get(r.json.aprovacaoId, DONO)).json.estado, 'pendente');
  assert.equal((await get(r.json.aprovacaoId, MEMBRO)).status, 403);
  assert.equal((await get(r.json.aprovacaoId, null)).status, 401);
  assert.equal((await get('00000000-0000-4000-8000-000000000000', DONO)).status, 404);
  await s.fechar();
  const off = await abrir({ env: { YUI_DESKTOP: 'off' } });
  const res = await fetch(`${off.base}/v1/desktop/autorizacao/${r.json.aprovacaoId}`, { headers: { Authorization: `Bearer ${DONO}` } });
  assert.equal(res.status, 404);
  await off.fechar();
});

await test('normalização: apelidos de caminho (file_path, filepath, filePath, filename, fileName, file) valem como path; query vale como pattern', () => {
  const { a } = montarAprovacao();
  for (const k of ['path', 'file_path', 'filepath', 'filePath', 'filename', 'fileName', 'file']) {
    assert.equal(a.autorizar(donoD, chamada('Read', { [k]: 'src/a.js' })).decisao, 'allow', k);
    assert.equal(a.autorizar(donoD, chamada('Read', { [k]: 'D:/Projetos/outro/a.txt' })).decisao, 'deny', k);
    assert.equal(a.autorizar(donoD, chamada('Read', { [k]: '.env' })).decisao, 'deny', k);
    assert.equal(a.autorizar(donoD, chamada('Write', { [k]: '%APPDATA%\\YuiDesktop\\x.json' })).decisao, 'deny', k);
  }
  assert.equal(a.autorizar(donoD, chamada('Grep', { query: 'TODO', path: 'src' })).decisao, 'allow');
  assert.equal(a.autorizar(donoD, chamada('Grep', { query: '.env', path: 'src' })).decisao, 'deny');
  assert.equal(a.autorizar(donoD, chamada('Glob', { query: '../**/*.js' })).decisao, 'deny');
  assert.equal(a.autorizar(donoD, chamada('Glob', { query: 'src/**/*.js' })).decisao, 'allow');
  assert.equal(a.autorizar(donoD, chamada('Read', { paths: ['src/a.js', 'D:/Projetos/outro/b.txt'] })).decisao, 'deny');
  assert.equal(a.autorizar(donoD, chamada('Read', { file: ['src/a.js', '.env'] })).decisao, 'deny');
  const n = dk.normalizarParametros('Grep', { file_path: 'a', query: 'x' });
  assert.deepEqual(n.parametros, { path: 'a', pattern: 'x' });
});

await test('normalização: dois campos de caminho diferentes = deny "parâmetros ambíguos"; iguais passam', () => {
  const { a } = montarAprovacao();
  const r = a.autorizar(donoD, chamada('Read', { path: 'src/a.js', file_path: '.env' }));
  assert.equal(r.decisao, 'deny');
  assert.match(r.motivo, /ambíguos/);
  assert.equal(a.autorizar(donoD, chamada('Read', { path: 'src/a.js', filename: 'src/b.js' })).decisao, 'deny');
  assert.equal(a.autorizar(donoD, chamada('Read', { path: 'src/a.js', file_path: 'src\\A.js' })).decisao, 'allow');
  assert.match(a.autorizar(donoD, chamada('Grep', { pattern: 'a', query: 'b' })).motivo, /ambíguos/);
  assert.equal(a.autorizar(donoD, chamada('Read', { path: 'src/a.js', file: { x: 1 } })).decisao, 'deny');
});

await test('protegidos: escrever, editar, mover ou apagar no guarda e nos dados do Yui Desktop = deny fixo, nunca ask', () => {
  const { a } = montarAprovacao();
  const alvos = [
    '%APPDATA%\\YuiDesktop\\yui.guard.json', 'C:\\Users\\mauri\\AppData\\Roaming\\YuiDesktop\\config.json', 'c:/users/x/appdata/roaming/yuidesktop/aparelho.dpapi',
    '$env:APPDATA/YuiDesktop/x', '~/AppData/Roaming/YuiDesktop/x', 'C:\\Users\\m\\AppData\\Roaming\\PI-Desktop\\settings.json', 'C:\\Users\\m\\AppData\\Roaming\\PI-Desktop Dev\\x',
    'C:\\Users\\m\\AppData\\Local\\Programs\\Yui Desktop\\app.exe', 'C:\\Program Files\\Yui Desktop\\a.dll', 'C:\\Users\\m\\AppData\\Local\\Programs\\Yui Desktop\\resources\\plugins\\p.js',
    'src/yui.guard', 'src/Yui-Guard/regras.json', 'D:\\Projetos\\Yui Desktop\\src\\main.rs', 'd:/projetos/yui desktop/package.json', 'D:/Projetos/Teste PoC/../Yui Desktop/x',
  ];
  for (const f of ['Write', 'Edit', 'MultiEdit', 'NotebookEdit']) {
    for (const alvo of alvos) {
      const r = a.autorizar(donoD, chamada(f, { file_path: alvo, content: 'x', old_string: 'a', new_string: 'b' }));
      assert.equal(r.decisao, 'deny', `${f} ${alvo}`);
      assert.match(r.motivo, /protegido/, `${f} ${alvo}`);
      assert.equal(r.aprovacaoId, undefined);
    }
  }
  assert.equal(a.autorizar(donoD, chamada('MultiEdit', { edits: [{ file_path: 'src/ok.js' }, { filePath: 'src/yui.guard' }] })).decisao, 'deny');
  assert.equal(a.autorizar(donoD, chamada('Write', { file_path: 'src/ok.js', content: 'x' }, { cwd: 'D:\\Projetos\\Yui Desktop' })).decisao, 'deny');
  // Bash/PowerShell: o texto do comando conta.
  for (const [f, cmd] of [['Bash', 'rm -rf "%APPDATA%\\YuiDesktop"'], ['Bash', 'mv x.txt ~/AppData/Roaming/YuiDesktop/'], ['PowerShell', 'Remove-Item $env:APPDATA\\YuiDesktop\\yui.guard -Force'], ['PowerShell', "Set-Content 'D:\\Projetos\\Yui Desktop\\a.txt' x"], ['Bash', 'echo x > yui-guard.json']]) {
    const r = a.autorizar(donoD, chamada(f, { command: cmd }));
    assert.equal(r.decisao, 'deny', cmd);
    assert.match(r.motivo, /protegido/, cmd);
  }
  // Ferramenta de movimentação/remoção desconhecida mirando o protegido: deny.
  assert.equal(a.autorizar(donoD, chamada('Move', { source: 'a.txt', destination: '%APPDATA%\\YuiDesktop\\a.txt' })).decisao, 'deny');
  // Escrita comum no projeto segue ask.
  assert.equal(a.autorizar(donoD, chamada('Write', { file_path: 'src/novo.js', content: 'x' })).decisao, 'ask');
});

await test('protegidos: ler yui-token.dpapi, aparelho.dpapi e config.json da pasta YuiDesktop = deny; leitura comum segue como antes', () => {
  const { a } = montarAprovacao();
  for (const f of ['%APPDATA%\\YuiDesktop\\yui-token.dpapi', 'C:\\Users\\m\\AppData\\Roaming\\YuiDesktop\\aparelho.dpapi', 'C:/Users/m/AppData/Roaming/YuiDesktop/config.json', 'yui-token.dpapi', 'x/aparelho.dpapi']) {
    for (const k of ['path', 'file_path', 'filename']) {
      const r = a.autorizar(donoD, chamada('Read', { [k]: f }));
      assert.equal(r.decisao, 'deny', f);
      assert.match(r.motivo, /Yui Desktop/, f);
    }
  }
  assert.equal(a.autorizar(donoD, chamada('Read', { file_path: 'src/config.json' })).decisao, 'allow');
  assert.equal(a.autorizar(donoD, chamada('Read', { file_path: 'src/yui.guard' })).decisao, 'allow'); // ler o guarda de um projeto comum não é escrever
});

await test('default-deny: ferramenta desconhecida ou parecida com nome conhecido = deny; "desktop.*" do cliente não escolhe a classe', () => {
  const { a } = montarAprovacao();
  for (const f of ['Write2', 'Writer', 'xwrite', 'Reads', 'Bash2', 'PowerShell', 'pwsh', 'Delete', 'Remove', 'Move', 'Rename', 'Fetch', 'WebFetch', 'desktop.write', 'desktop.read', 'Grep2', 'Glob*', 'Re ad', '__proto__', 'constructor', 'toString']) {
    const r = a.autorizar(donoD, chamada(f, { file_path: 'src/a.js' }));
    assert.equal(r.decisao, 'deny', f);
  }
  // A comparação de nome é sem diferença de maiúsculas ("write", "WRITE" são a Write real): ask, nunca allow.
  for (const f of ['write', 'WRITE', 'Write']) assert.equal(a.autorizar(donoD, chamada(f, { file_path: 'src/n.js', content: 'x' })).decisao, 'ask', f);
});

console.log(`\n${passed} testes passaram.`);
