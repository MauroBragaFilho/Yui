// Laboratório da Yui, L1: as ferramentas do servidor sobre a CÓPIA dos projetos (src/core/laboratorio/*, as yui_lab_* em src/core/desktop/ferramentasServidor.js,
// as rotas /v1/desktop/lab/propostas em src/core/desktop/rotas.js e a pré-rota da DM).
// Só pastas temporárias, repositórios git de mentira, DM e relógio dublês, servidor de verdade em 127.0.0.1 com aparelho pareado de verdade; nada de rede de fora.
// Os segredos de mentira são montados em tempo de execução, para não disparar a varredura de segredos do GitHub.
// Execução: npm run test:laboratorio   (node tests/test-laboratorio.js)
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

process.env.NODE_ENV = 'test';
const repoRoot = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-laboratorio-'));
const OWNER = '111111111111111111';
const MEMBRO = '222222222222222222';
const T_OWNER = 'token-do-dono-0123456789abcdef';
const AUDIT = path.join(tmp, 'audit.jsonl');
const RAIZ = path.join(tmp, 'lab');
const FORA = path.join(tmp, 'fora-do-lab');
const BANCO = path.join(tmp, 'db');
Object.assign(process.env, {
  DATABASE_DIR: BANCO, YUI_AUDIT_FILE: AUDIT, YUI_OWNER_ID: OWNER, OWNER_ID: OWNER, OWNER_IDS: '', YUI_TRUSTED_IDS: '', YUI_MEMORY_ENABLED: 'false', YUI_ALERTS: 'false', LOG_LEVEL: 'error',
  YUI_POLICY_MODE: 'observe', YUI_DESKTOP: 'ativo', YUI_READ_ONLY: 'false', YUI_APPROVALS_FILE: '', YUI_FUSO: 'America/Cuiaba', YUI_DESKTOP_LOG: path.join(tmp, 'desktop.jsonl'),
  YUI_LAB: 'ativo', YUI_LAB_MODO: 'local', YUI_LAB_RAIZ: RAIZ, YUI_REMINDERS_FILE: path.join(tmp, 'lembretes.json'), YUI_GOOGLE_TOKEN_ARQUIVO: path.join(tmp, 'sem-token.json'),
});
for (const k of ['YUI_CEREBRO_EXTERNO', 'YUI_API_TOKENS', 'AI_BASE_URL', 'AI_BACKEND', 'YUI_DESKTOP_FERRAMENTAS_SERVIDOR', 'YUI_GOOGLE', 'YUI_GOOGLE_ESCRITA']) delete process.env[k];
fs.mkdirSync(BANCO, { recursive: true });
fs.mkdirSync(RAIZ, { recursive: true });
fs.mkdirSync(FORA, { recursive: true });
process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); } catch { /* inofensivo */ } });

const imp = (rel) => import(pathToFileURL(path.join(repoRoot, rel)).href);
const L = await imp('src/core/laboratorio/servico.js');
const F = await imp('src/core/laboratorio/ferramentas.js');
const D = await imp('src/core/laboratorio/discord.js');
const COPIA = await imp('scripts/laboratorio/copiar-para-lab.mjs');
const S = await imp('src/core/desktop/ferramentasServidor.js');
const A = await imp('src/core/desktop/agente.js');
const { buildContext } = await imp('src/core/permissions.js');
const { despacharRotaDesktop } = await imp('src/core/desktop/rotas.js');
const { createApiServer, parseTokens } = await imp('src/core/api/server.js');
const { createAdmin } = await imp('src/core/api/admin.js');
const { criarAparelhos } = await imp('src/core/desktop/aparelhos.js');
const dk = await imp('src/core/orquestracao/desktopAutorizar.js');
const { createApprovalManager } = await imp('src/core/security/approvalManager.js');
const { createPolicyEngine } = await imp('src/core/security/policyEngine.js');
const { ORIGINS, MATRIX } = await imp('src/core/security/permissionMatrix.js');
const { actionForRoute } = await imp('src/core/security/routeGuard.js');
const AP = await imp('src/core/api/acessoPublico.js');
const { logger } = await imp('src/utils/logger.js');
for (const level of ['info', 'warn', 'error', 'debug']) logger[level] = () => {};

let passed = 0;
const failures = [];
const test = async (name, fn) => {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (err) {
    failures.push(name);
    console.log(`  FALHA ${name}\n        ${String(err?.stack ?? err).split('\n').slice(0, 7).join('\n        ')}`);
  }
};
const section = (t) => console.log(`\n${t}`);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const linhasDaAuditoria = () => (fs.existsSync(AUDIT) ? fs.readFileSync(AUDIT, 'utf8').split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l)) : []);
const rejeita = (p, re) => assert.rejects(p, (e) => { assert.match(String(e.message), re); assert.equal(e.expor, true); return true; });

const limpo = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
const git = (cwd, ...args) => { const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: limpo, windowsHide: true }); return { ok: r.status === 0, saida: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() }; };
const gitOk = (cwd, ...args) => { const r = git(cwd, ...args); assert.ok(r.ok, `git ${args.join(' ')}: ${r.saida}`); return r.saida; };

const CHAVE_GOOGLE = `AIza${'C'.repeat(35)}`;
const TEXTO_DE_FORA = 'TEXTO_DE_FORA_UNICO_9f3a';
const SEGREDO_DO_ENV = 'valor-falso-do-env-abcdef123456';

// ───────── o projeto de mentira e a sua cópia (feita pelo script de verdade) ─────────
const origem = path.join(tmp, 'origem', 'demo');
const w = (dir, rel, c) => { const f = path.join(dir, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, c); };
fs.mkdirSync(origem, { recursive: true });
gitOk(origem, 'init', '-q');
gitOk(origem, 'config', 'user.name', 'Original'); gitOk(origem, 'config', 'user.email', 'o@exemplo.invalid'); gitOk(origem, 'config', 'core.autocrlf', 'false');
const APP_ORIGINAL = "export function soma(a, b) {\n  return a + b;\n}\n\nexport const nome = 'demo';\n";
w(origem, 'README.md', '# demo\n');
w(origem, 'src/app.js', APP_ORIGINAL);
w(origem, 'src/crlf.js', 'linha um\r\nlinha dois\r\nlinha tres\r\n');
w(origem, 'src/duplicado.js', 'x = 1;\nx = 1;\n');
w(origem, 'docs/notas.md', 'notas do projeto\nachei-me aqui\n');
w(origem, 'lib/util.test.js', 'export const t = 1; // achei-me\n');
w(origem, 'dados/longo.txt', `${Array.from({ length: 3000 }, (_, i) => `linha ${i + 1} ${'x'.repeat(90)}`).join('\n')}\n`);
w(origem, 'dados/muitos.txt', `${Array.from({ length: 150 }, (_, i) => `achei-me numero ${i + 1}`).join('\n')}\n`);
gitOk(origem, 'add', '-A'); gitOk(origem, 'commit', '-q', '-m', 'original', '--no-verify');
const copiado = COPIA.copiarProjeto({ nome: 'demo', titulo: 'Demo', caminho: origem, tipo: 'padrao' }, RAIZ, { agora: new Date('2026-11-30T15:00:00Z') });
const COP = copiado.pasta;
// arquivos que só existem para provar as defesas do laboratório (o script da cópia nunca os levaria): entram na BASE da cópia, para não aparecerem nas propostas
w(COP, '.env', `SENHA_DO_BANCO=${SEGREDO_DO_ENV}\n`);
w(COP, 'lib/tokenizer.js', 'export const sensivel = 1;\n');
w(COP, 'config/credentials.json', '{}\n');
w(COP, 'src/config-falsa.js', `const chave = '${CHAVE_GOOGLE}';\nconst ok = 1;\n`);
fs.writeFileSync(path.join(COP, 'bin-dados.bin'), Buffer.from([1, 2, 0, 3, 4, 0, 5]));
fs.writeFileSync(path.join(COP, 'dados', 'enorme.txt'), Buffer.alloc(L.MAX_LEITURA_BYTES + 100, 97));
gitOk(COP, 'add', '-A', '-f'); gitOk(COP, 'commit', '-q', '-m', 'extras de teste', '--no-verify');
// as ligações de teste (criadas abaixo) não são conteúdo da cópia: ficam fora do git, como ficariam num ambiente real
fs.mkdirSync(path.join(COP, '.git', 'info'), { recursive: true });
fs.appendFileSync(path.join(COP, '.git', 'info', 'exclude'), 'ligacao\nlink-arquivo.txt\n');
const restaurar = () => { gitOk(COP, 'reset', '-q', '--hard', 'HEAD'); gitOk(COP, 'clean', '-fdq'); };
const estaLimpa = () => gitOk(COP, 'status', '--porcelain') === '';
const lerDisco = (rel) => fs.readFileSync(path.join(COP, ...rel.split('/')), 'utf8');
// uma pasta fora do laboratório, com um arquivo que nenhuma ferramenta pode mostrar, e as ligações para ela
w(FORA, 'segredo.txt', `${TEXTO_DE_FORA}\n`);
fs.symlinkSync(FORA, path.join(COP, 'ligacao'), 'junction');
fs.symlinkSync(FORA, path.join(RAIZ, 'evil'), 'junction');
let linkDeArquivo = false;
try { fs.symlinkSync(path.join(FORA, 'segredo.txt'), path.join(COP, 'link-arquivo.txt'), 'file'); linkDeArquivo = true; } catch { /* sem permissão para link de arquivo (comum no Windows): a junção cobre o caso */ }
// o "dono" e o "membro"
const CTX = { ...buildContext({ platform: 'api', userId: OWNER, isDM: true }), principal: { tipo: 'aparelho', aparelhoId: 'ap-lab-1', userId: OWNER }, canal: 'desktop:owner' };
const CTX_MEMBRO = { ...buildContext({ platform: 'api', userId: MEMBRO, isDM: true }), canal: 'desktop:owner' };
assert.equal(CTX.role, 'OWNER');
assert.notEqual(CTX_MEMBRO.role, 'OWNER');

const AGORA = new Date('2026-11-30T16:00:00Z');
const lab = L.criarLaboratorio({ env: process.env, agora: () => AGORA });

console.log('Laboratório da Yui (L1)');
section('configuração e ferramentas presentes só quando devem');

await test('flag: YUI_LAB só vale com "ativo"; sem a pasta da raiz o laboratório não está disponível', () => {
  assert.equal(L.labLigado({}), false);
  assert.equal(L.labLigado({ YUI_LAB: 'off' }), false);
  assert.equal(L.labLigado({ YUI_LAB: 'true' }), false);
  assert.equal(L.labLigado({ YUI_LAB: ' ATIVO ' }), true);
  assert.equal(L.raizDoLab({}), 'C:\\YuiLab\\projetos');
  assert.equal(L.raizDoLab({ YUI_LAB_RAIZ: 'X:\\lab' }), 'X:\\lab');
  assert.equal(L.labDisponivel({ YUI_LAB: 'ativo', YUI_LAB_MODO: 'local', YUI_LAB_RAIZ: path.join(tmp, 'nao-existe') }), false);
  assert.equal(L.labDisponivel({ YUI_LAB: 'off', YUI_LAB_MODO: 'local', YUI_LAB_RAIZ: RAIZ }), false);
  assert.equal(L.labDisponivel({ YUI_LAB: 'ativo', YUI_LAB_MODO: 'local', YUI_LAB_RAIZ: RAIZ }), true);
  assert.equal(L.pastaDasPropostas({ DATABASE_DIR: 'X' }), path.join('X', 'lab-propostas'));
});

const NOMES_LAB = ['yui_lab_anotar', 'yui_lab_buscar', 'yui_lab_editar', 'yui_lab_ler', 'yui_lab_listar', 'yui_lab_proposta'];
const ferramentas = (env, deps = {}) => S.criarFerramentasDoServidor({ env, deps: { agora: () => AGORA, aprovacoes: () => ({ avisarDono: async () => true }), ...deps } });
const nomesLab = (sv, ctx = CTX) => sv.listar(ctx).map((t) => t.function.name).filter((n) => n.startsWith('yui_lab_')).sort();

await test('flag off, pasta ausente ou quem não é o dono = ferramentas ausentes; ligado e com a pasta = as seis', () => {
  const base = { ...process.env };
  assert.deepEqual(nomesLab(ferramentas({ ...base, YUI_LAB: 'off' })), []);
  const semFlag = { ...base }; delete semFlag.YUI_LAB;
  assert.deepEqual(nomesLab(ferramentas(semFlag)), []);
  assert.deepEqual(nomesLab(ferramentas({ ...base, YUI_LAB_RAIZ: path.join(tmp, 'nao-existe') })), []);
  assert.deepEqual(nomesLab(ferramentas(base)), NOMES_LAB);
  assert.deepEqual(nomesLab(ferramentas(base), CTX_MEMBRO), [], 'só o dono');
  assert.ok(!/"raw"|permitirVazio/.test(JSON.stringify(ferramentas(base).listar(CTX))), 'as marcas internas dos argumentos não vão no esquema do modelo');
  // o catálogo também tem as três do GitHub só de leitura (src/core/laboratorio/github.js), que só APARECEM com o token configurado (tests/test-laboratorio-github.js)
  assert.deepEqual(ferramentas(base).nomes().filter((n) => n.startsWith('yui_lab_')).sort(), [...NOMES_LAB, 'yui_lab_github_issues', 'yui_lab_github_pr', 'yui_lab_github_prs'].sort());
});

await test('a regra do prompt do modo agente: uma linha sobre o laboratório, só quando as yui_lab_* são oferecidas', () => {
  const com = A.regrasDoServidor({ nomes: ['yui_agenda_ler', ...NOMES_LAB] });
  assert.ok(com.includes(A.REGRA_DO_LABORATORIO));
  assert.match(A.REGRA_DO_LABORATORIO, /CÓPIA/);
  assert.match(A.REGRA_DO_LABORATORIO, /NÃO muda o projeto real/);
  assert.match(A.REGRA_DO_LABORATORIO, /proposta/);
  assert.match(A.REGRA_DO_LABORATORIO, /Nunca tente aplicar a mudança no projeto real por conta própria/);
  // condição da Liz (01/12): falhou ou negou = NÃO recorrer às ferramentas do computador; editar e propor na cópia não pedem autorização do dono
  assert.ok(A.REGRA_DO_LABORATORIO.includes(F.AVISO_LAB_SEM_FERRAMENTAS_DO_PC));
  assert.match(A.REGRA_DO_LABORATORIO, /FALHAR, for negada ou o laboratório estiver indisponível/);
  for (const n of ['Read', 'Edit', 'Write', 'Glob', 'Grep', 'Bash']) assert.ok(F.AVISO_LAB_SEM_FERRAMENTAS_DO_PC.includes(n), n);
  assert.match(F.AVISO_LAB_SEM_FERRAMENTAS_DO_PC, /diga ao dono o que falhou e pare/);
  assert.match(F.AVISO_LAB_SEM_FERRAMENTAS_DO_PC, /não precisam de autorização do dono/);
  assert.ok(!A.regrasDoServidor({ nomes: ['yui_agenda_ler'] }).includes('laboratório'));
  assert.ok(!A.regrasDoServidor({}).includes(A.REGRA_DO_LABORATORIO));
});

section('regra de caminho estrita');

await test('listar sem argumento mostra os projetos reais (junção e pasta solta não aparecem)', async () => {
  fs.mkdirSync(path.join(RAIZ, 'Nome Inválido'));
  const t = await lab.listar();
  assert.match(t, /demo \(\d+ arquivos, copiado em 2026-11-30\)/);
  assert.ok(!/evil/.test(t) && !/Inválido/.test(t));
});

await test('".." em qualquer posição, caminho absoluto, UNC, ":" e nomes reservados são negados (ler, listar, editar e buscar)', async () => {
  const ruins = ['..', '../README.md', 'src/../../README.md', 'src/..\\..\\x', '/etc/passwd', '\\Windows\\win.ini', 'C:\\Windows\\win.ini', 'C:/Windows/win.ini', '\\\\servidor\\share\\x', 'src/app.js:fluxo',
    'a:b', '.git/config', '.GIT/HEAD', 'src/.git/x', 'CON', 'src/aux.txt', 'nul', 'COM1.txt', 'src/app.js.', 'src/app.js ', 'PROGRA~1', 'src/a<b', 'src/a?b', 'x\0y', 'a'.repeat(301)];
  for (const c of ruins) {
    await assert.rejects(lab.ler('demo', c), (e) => e.expor === true, `ler ${JSON.stringify(c).slice(0, 40)}`);
    await assert.rejects(lab.listar('demo', c), (e) => e.expor === true, `listar ${JSON.stringify(c).slice(0, 40)}`);
    await assert.rejects(lab.editar('demo', c, { conteudo: 'x' }), (e) => e.expor === true, `editar ${JSON.stringify(c).slice(0, 40)}`);
  }
  assert.ok(estaLimpa(), 'nenhuma tentativa mudou a cópia');
  assert.ok(!fs.existsSync(path.join(tmp, 'README.md')) && !fs.existsSync(path.join(RAIZ, 'README.md')));
});

await test('projeto inválido, inexistente ou que é uma junção para fora: negado', async () => {
  for (const p of ['../demo', 'Demo', 'demo/src', 'demo\\src', '', 'x'.repeat(50), 'nao-existe', 'evil', '.', undefined, 5]) {
    await assert.rejects(lab.ler(p, 'README.md'), (e) => e.expor === true, String(p));
  }
  await assert.rejects(lab.listar('evil'), (e) => e.expor === true);
  await assert.rejects(lab.buscar('evil', 'TEXTO'), (e) => e.expor === true);
  await assert.rejects(lab.editar('evil', 'novo.txt', { conteudo: 'x' }), (e) => e.expor === true);
  assert.ok(!fs.existsSync(path.join(FORA, 'novo.txt')));
});

await test('junção dentro da cópia que aponta para fora (e link de arquivo): ler, listar e editar são negados e nada é escrito fora', async () => {
  await rejeita(lab.listar('demo', 'ligacao'), /sai da cópia/);
  await rejeita(lab.ler('demo', 'ligacao/segredo.txt'), /sai da cópia/);
  await rejeita(lab.editar('demo', 'ligacao/segredo.txt', { old_string: TEXTO_DE_FORA, new_string: 'x' }), /sai da cópia/);
  await rejeita(lab.editar('demo', 'ligacao/novo.txt', { conteudo: 'x' }), /sai da cópia/);
  await rejeita(lab.editar('demo', 'ligacao/sub/novo.txt', { conteudo: 'x' }), /sai da cópia/);
  assert.equal(fs.readFileSync(path.join(FORA, 'segredo.txt'), 'utf8'), `${TEXTO_DE_FORA}\n`);
  assert.deepEqual(fs.readdirSync(FORA), ['segredo.txt']);
  if (linkDeArquivo) await rejeita(lab.ler('demo', 'link-arquivo.txt'), /sai da cópia/);
  const raiz = await lab.listar('demo', '');
  assert.ok(!raiz.includes('ligacao') && !raiz.includes('link-arquivo'), 'a listagem esconde os links');
  const achados = await lab.buscar('demo', TEXTO_DE_FORA);
  assert.ok(!achados.includes(TEXTO_DE_FORA) || /Nada encontrado/.test(achados), 'a busca não segue a junção');
  assert.match(achados, /Nada encontrado/);
});

await test('nome sensível (.env, *token*, credentials*): negado em leitura e escrita, escondido na listagem e fora da busca', async () => {
  for (const c of ['.env', 'lib/tokenizer.js', 'config/credentials.json']) {
    await rejeita(lab.ler('demo', c), /nome sensível/);
    await rejeita(lab.editar('demo', c, { conteudo: 'x' }), /nome sensível/);
  }
  for (const c of ['.env.local', 'chaves/servidor.pem', 'a/b/id_rsa', 'x.key', 'meu-secret.txt', 'cofre.dpapi']) await rejeita(lab.editar('demo', c, { conteudo: 'x' }), /nome sensível/);
  const l1 = await lab.listar('demo', '');
  assert.ok(!l1.includes('.env'));
  assert.ok(!(await lab.listar('demo', 'lib')).includes('tokenizer'));
  assert.ok(!(await lab.listar('demo', 'config')).includes('credentials'));
  assert.ok(!(await lab.buscar('demo', 'sensivel')).includes('tokenizer'));
  assert.ok(!(await lab.buscar('demo', 'SENHA_DO_BANCO')).includes(SEGREDO_DO_ENV));
  assert.ok(estaLimpa());
});

section('leitura, busca e saída limitada');

await test('ler: linhas numeradas, offset e limite, CRLF sem o \\r, pasta e arquivo trocados dão erro claro', async () => {
  const t = await lab.ler('demo', 'src/app.js');
  assert.match(t, /^demo\/src\/app\.js \(linhas 1-5 de 5;/);
  assert.match(t, /\n1\texport function soma\(a, b\) \{\n2\t {2}return a \+ b;/);
  assert.ok(!t.includes('[o arquivo tem'));
  const p = await lab.ler('demo', 'src/app.js', { offset: 2, limite: 2 });
  assert.match(p, /linhas 2-3 de 5/);
  assert.match(p, /\[o arquivo tem 5 linhas; leia mais com offset=4\]/);
  assert.ok(!p.includes('\n1\t'));
  const c = await lab.ler('demo', 'src/crlf.js');
  assert.ok(!c.includes('\r'));
  assert.match(c, /\n2\tlinha dois\n/);
  await rejeita(lab.ler('demo', 'src'), /pasta/);
  await rejeita(lab.listar('demo', 'src/app.js'), /arquivo/);
  await rejeita(lab.ler('demo', 'nao-existe.js'), /Não existe/);
  await rejeita(lab.ler('demo', ''), /caminho/);
});

await test('ler: o segredo vem oculto (e a contagem), binário e arquivo gigante são recusados, a saída tem teto e diz como continuar', async () => {
  const t = await lab.ler('demo', 'src/config-falsa.js');
  assert.ok(!t.includes(CHAVE_GOOGLE));
  assert.match(t, /\[segredo oculto: google\]/);
  assert.match(t, /1 segredo\(s\) ocultado\(s\)/);
  assert.match(t, /const ok = 1;/);
  await rejeita(lab.ler('demo', 'bin-dados.bin'), /binário/);
  await rejeita(lab.ler('demo', 'dados/enorme.txt'), /grande demais/);
  const longo = await lab.ler('demo', 'dados/longo.txt', { limite: 2000 });
  assert.ok(Buffer.byteLength(longo) <= L.MAX_SAIDA_BYTES + 400, `teto: ${Buffer.byteLength(longo)}`);
  const m = /leia mais com offset=(\d+)/.exec(longo);
  assert.ok(m && Number(m[1]) > 100 && Number(m[1]) < 600, longo.slice(-120));
  const seguinte = await lab.ler('demo', 'dados/longo.txt', { offset: Number(m[1]), limite: 10 });
  assert.match(seguinte, new RegExp(`\\n${m[1]}\\tlinha ${m[1]} `));
  assert.match(await lab.ler('demo', 'dados/longo.txt', { offset: 999999, limite: 5 }), /linhas 3000-3000 de 3000/);
});

await test('buscar: acha o texto (sem diferenciar maiúsculas), filtra por incluir, ignora binário e pastas internas, oculta segredo e limita', async () => {
  const t = await lab.buscar('demo', 'ACHEI-ME', { incluir: '*.md' });
  assert.match(t, /1 resultado\(s\) em demo/);
  assert.match(t, /docs\/notas\.md:2: achei-me aqui/);
  assert.ok(!t.includes('util.test.js'));
  const t2 = await lab.buscar('demo', 'achei-me', { incluir: 'lib/' });
  assert.match(t2, /lib\/util\.test\.js:1: export const t = 1; \/\/ achei-me/);
  const t3 = await lab.buscar('demo', 'achei-me');
  assert.match(t3, /100 resultado\(s\)/);
  assert.match(t3, /a busca parou em 100 resultados/);
  assert.ok(Buffer.byteLength(t3) <= L.MAX_SAIDA_BYTES + 500);
  const seg = await lab.buscar('demo', 'const chave');
  assert.ok(!seg.includes(CHAVE_GOOGLE));
  assert.match(seg, /\[segredo oculto: google\]/);
  assert.match(await lab.buscar('demo', 'texto-que-nao-existe-em-lugar-nenhum'), /Nada encontrado/);
  await rejeita(lab.buscar('demo', '   '), /texto/);
  await rejeita(lab.buscar('demo', 'x'.repeat(201)), /longo/);
  assert.ok(!(await lab.buscar('demo', 'ref: refs/heads')).includes('HEAD'), 'o .git não entra na busca');
  assert.ok(!(await lab.buscar('demo', 'a(b')).includes('Error'), 'o texto não é expressão regular');
});

await test('listar: pastas primeiro, tamanho dos arquivos, .git escondido', async () => {
  const t = await lab.listar('demo', '');
  assert.match(t, /^demo\/\n/);
  assert.ok(t.indexOf('src/') < t.indexOf('README.md'));
  assert.match(t, /README\.md \(\d+ bytes\)/);
  assert.ok(!/^\.git\/?$/m.test(t));
  assert.match(await lab.listar('demo', 'src'), /^demo\/src\/\n/);
  assert.ok(!(await lab.listar('demo', '.')).includes('.git/'));
});

section('editar só na cópia');

await test('editar: troca um trecho único só na cópia; o projeto de origem não muda; $& não é padrão de troca', async () => {
  const r = await lab.editar('demo', 'src/app.js', { old_string: 'return a + b;', new_string: "return a + b + '$&' + 0;" });
  assert.match(r.texto, /Editado: demo\/src\/app\.js .* só na cópia do laboratório/);
  assert.equal(lerDisco('src/app.js'), "export function soma(a, b) {\n  return a + b + '$&' + 0;\n}\n\nexport const nome = 'demo';\n");
  assert.equal(fs.readFileSync(path.join(origem, 'src', 'app.js'), 'utf8'), APP_ORIGINAL, 'o projeto real não foi tocado');
  restaurar();
});

await test('editar: trecho ausente, repetido, sem new_string e os dois modos juntos viram erro claro (e nada muda)', async () => {
  await rejeita(lab.editar('demo', 'src/app.js', { old_string: 'não existe', new_string: 'x' }), /não aparece/);
  await rejeita(lab.editar('demo', 'src/duplicado.js', { old_string: 'x = 1;', new_string: 'x = 2;' }), /2 vezes/);
  await rejeita(lab.editar('demo', 'src/app.js', { old_string: 'return a + b;' }), /new_string/);
  await rejeita(lab.editar('demo', 'src/app.js', { old_string: 'return a + b;', new_string: 'x', conteudo: 'y' }), /SÓ um modo/);
  await rejeita(lab.editar('demo', 'src/app.js', {}), /SÓ um modo/);
  await rejeita(lab.editar('demo', 'nao-existe.js', { old_string: 'a', new_string: 'b' }), /não existe/);
  await rejeita(lab.editar('demo', 'src', { conteudo: 'x' }), /pasta/);
  await rejeita(lab.editar('demo', 'bin-dados.bin', { conteudo: 'x' }), /binário/);
  await rejeita(lab.editar('demo', 'src/app.js', { conteudo: 'x'.repeat(L.MAX_ESCRITA_BYTES + 1) }), /grande demais/);
  assert.ok(estaLimpa());
  // modelos mandam o campo que não usam como texto vazio: "conteudo" vazio com um trecho para trocar vale como o modo do trecho
  await lab.editar('demo', 'src/app.js', { old_string: 'return a + b;', new_string: 'return 0;', conteudo: '' });
  assert.match(lerDisco('src/app.js'), /return 0;/);
  restaurar();
});

await test('editar: arquivo em CRLF continua em CRLF (trecho e arquivo inteiro); criar arquivo novo e pastas novas pode', async () => {
  await lab.editar('demo', 'src/crlf.js', { old_string: 'linha dois\nlinha tres', new_string: 'dois\nTRES' });
  assert.equal(lerDisco('src/crlf.js'), 'linha um\r\ndois\r\nTRES\r\n');
  restaurar();
  await lab.editar('demo', 'src/crlf.js', { conteudo: 'a\nb\n' });
  assert.equal(lerDisco('src/crlf.js'), 'a\r\nb\r\n');
  restaurar();
  const novo = await lab.editar('demo', 'novo/dir/arquivo.js', { conteudo: '\n  // começa com quebra e espaço\nexport const n = 1;\n' });
  assert.match(novo.texto, /Criado: demo\/novo\/dir\/arquivo\.js/);
  assert.equal(lerDisco('novo/dir/arquivo.js'), '\n  // começa com quebra e espaço\nexport const n = 1;\n');
  const re = await lab.editar('demo', 'novo/dir/arquivo.js', { conteudo: 'export const n = 2;\n' });
  assert.match(re.texto, /Reescrito/);
  restaurar();
  assert.ok(!fs.existsSync(path.join(COP, 'novo')));
});

await test('editar: nunca grava segredo, e não existe operação de apagar', async () => {
  await rejeita(lab.editar('demo', 'src/novo-segredo.js', { conteudo: `const k = '${CHAVE_GOOGLE}';\n` }), /segredo/);
  await rejeita(lab.editar('demo', 'src/app.js', { old_string: 'return a + b;', new_string: `return '${CHAVE_GOOGLE}';` }), /segredo/);
  assert.ok(!fs.existsSync(path.join(COP, 'src', 'novo-segredo.js')));
  assert.ok(estaLimpa());
  assert.deepEqual(Object.keys(lab).sort(), ['anotar', 'buscar', 'copias', 'editar', 'ler', 'listar', 'pendencias', 'prepararProposta', 'projetos', 'proposta', 'propostas', 'restaurarSeSuja', 'voltarABase']);
});

section('propostas');

const dms = [];
const avisar = async (t) => { dms.push(t); return true; };
let primeira;

await test('proposta: gera o diff contra a base, guarda em <DATABASE_DIR>/lab-propostas/<id>.json, devolve a cópia à base e avisa a DM só com o texto curto', async () => {
  await lab.editar('demo', 'src/app.js', { old_string: 'return a + b;', new_string: 'return a + b + 1;' });
  await lab.editar('demo', 'novo/dir/arquivo.js', { conteudo: 'export const n = 1;\n' });
  await lab.editar('demo', 'src/crlf.js', { old_string: 'linha dois', new_string: 'DOIS' });
  assert.ok(!estaLimpa());
  const r = await lab.proposta('demo', { titulo: '  Somar mais um  ', motivo: 'o contador começava errado', riscos: 'muda o resultado de soma()', comoTestar: 'rodar os testes da soma' }, { avisar });
  primeira = r;
  assert.match(r.id, /^[0-9a-f]{12}$/);
  assert.equal(r.restaurada, true);
  assert.equal(r.avisado, true);
  assert.match(r.texto, /Proposta registrada \(id [0-9a-f]{12}\): "Somar mais um" em demo, 3 arquivo\(s\)/);
  assert.match(r.texto, /A cópia voltou ao estado da base/);
  const arquivo = path.join(BANCO, 'lab-propostas', `${r.id}.json`);
  assert.ok(fs.existsSync(arquivo));
  const p = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  assert.deepEqual(Object.keys(p).sort(), ['arquivos', 'base', 'comoTestar', 'criadaEm', 'diff', 'estado', 'hash', 'id', 'motivo', 'origem', 'problema', 'projeto', 'riscos', 'sensivel', 'titulo']);
  assert.equal(p.id, r.id); assert.equal(p.projeto, 'demo'); assert.equal(p.titulo, 'Somar mais um'); assert.equal(p.estado, 'aberta');
  assert.equal(p.motivo, 'o contador começava errado'); assert.equal(p.riscos, 'muda o resultado de soma()'); assert.equal(p.comoTestar, 'rodar os testes da soma');
  assert.equal(p.criadaEm, '2026-11-30T16:00:00.000Z');
  assert.match(p.diff, /^diff --git a\/novo\/dir\/arquivo\.js b\/novo\/dir\/arquivo\.js/m);
  assert.match(p.diff, /^-  return a \+ b;$/m);
  assert.match(p.diff, /^\+  return a \+ b \+ 1;$/m);
  assert.match(p.diff, /^\+export const n = 1;$/m);
  assert.match(p.diff, /\+DOIS\r?$/m);
  assert.deepEqual(p.arquivos, ['A novo/dir/arquivo.js', 'M src/app.js', 'M src/crlf.js']);
  // a cópia voltou à base
  assert.ok(estaLimpa());
  assert.equal(lerDisco('src/app.js'), APP_ORIGINAL);
  assert.equal(lerDisco('src/crlf.js'), 'linha um\r\nlinha dois\r\nlinha tres\r\n');
  assert.ok(!fs.existsSync(path.join(COP, 'novo')));
  assert.equal(gitOk(COP, 'diff', '--cached', '--name-only'), '', 'nada ficou na área de preparação');
  // a DM é só o aviso curto
  assert.deepEqual(dms, ['Nova proposta do laboratório: Somar mais um (demo). Veja no app.']);
  assert.ok(!dms[0].includes('diff') && !dms[0].includes('return a'));
  // o projeto real não foi tocado em nada
  assert.equal(fs.readFileSync(path.join(origem, 'src', 'app.js'), 'utf8'), APP_ORIGINAL);
});

await test('proposta sem mudança, sem título ou sem motivo: recusada, sem guardar nada e sem restaurar edições', async () => {
  const antes = fs.readdirSync(path.join(BANCO, 'lab-propostas')).length;
  await rejeita(lab.proposta('demo', { titulo: 'x', motivo: 'y' }, { avisar }), /Nenhuma mudança/);
  await lab.editar('demo', 'src/app.js', { old_string: 'return a + b;', new_string: 'return 42;' });
  await rejeita(lab.proposta('demo', { titulo: '', motivo: 'y' }, { avisar }), /título/);
  await rejeita(lab.proposta('demo', { titulo: 'x', motivo: '   ' }, { avisar }), /motivo/);
  await rejeita(lab.proposta('../demo', { titulo: 'x', motivo: 'y' }, { avisar }), /Projeto inválido/);
  assert.match(lerDisco('src/app.js'), /return 42;/, 'a recusa não apaga as edições');
  assert.equal(gitOk(COP, 'diff', '--cached', '--name-only'), '');
  assert.equal(fs.readdirSync(path.join(BANCO, 'lab-propostas')).length, antes);
  assert.equal(dms.length, 1, 'recusada não avisa a DM');
  restaurar();
});

await test('proposta grande demais: recusada, a cópia fica como está (nada é perdido) e a área de preparação é limpa', async () => {
  await lab.editar('demo', 'grande.txt', { conteudo: `${'0123456789abcdef'.repeat(30000)}\n`.replace(/(.{80})/g, '$1\n') });
  await rejeita(lab.proposta('demo', { titulo: 'grande', motivo: 'teste' }, { avisar }), /grande demais/);
  assert.ok(fs.existsSync(path.join(COP, 'grande.txt')));
  assert.equal(gitOk(COP, 'diff', '--cached', '--name-only'), '');
  restaurar();
});

await test('proposta: o aviso da DM que falha não derruba o registro; o diff-limite e a limpeza só mexem DENTRO da cópia', async () => {
  const solto = path.join(RAIZ, 'solto-na-raiz.txt');
  fs.writeFileSync(solto, 'fora da cópia');
  const vizinha = path.join(RAIZ, 'vizinha'); fs.mkdirSync(vizinha); fs.writeFileSync(path.join(vizinha, 'nao-rastreado.txt'), 'x');
  await lab.editar('demo', 'src/app.js', { old_string: 'return a + b;', new_string: 'return 7;' });
  const r = await lab.proposta('demo', { titulo: 'aviso falha', motivo: 'teste' }, { avisar: async () => { throw new Error('DM fora do ar'); } });
  assert.equal(r.avisado, false);
  assert.match(r.texto, /Não consegui avisar o dono na DM; ele vê a proposta no app/);
  assert.ok(L.criarPropostas({ env: process.env }).obter(r.id));
  assert.ok(fs.existsSync(solto) && fs.existsSync(path.join(vizinha, 'nao-rastreado.txt')), 'git clean não saiu da cópia');
  const semAviso = await lab.proposta('demo', { titulo: 'sem aviso', motivo: 'teste' }, {}).catch((e) => e);
  assert.match(String(semAviso.message), /Nenhuma mudança/);
  fs.rmSync(solto); fs.rmSync(vizinha, { recursive: true });
});

await test('proposta: sem o git da base (cópia sem .git ou .git que é um link) é recusada; mais de 50 abertas é recusado', async () => {
  const sem = path.join(RAIZ, 'sem-git'); fs.mkdirSync(sem); fs.writeFileSync(path.join(sem, 'a.txt'), 'a'); fs.writeFileSync(path.join(sem, 'lab-manifesto.json'), JSON.stringify({ versao: 1, projeto: 'sem-git', hashDaLista: 'a'.repeat(64) }));
  await rejeita(lab.proposta('sem-git', { titulo: 'x', motivo: 'y' }, { avisar }), /git da base/);
  const outroBanco = path.join(tmp, 'db-cheio');
  const cheio = L.criarPropostas({ env: { DATABASE_DIR: outroBanco } });
  for (let i = 0; i < L.MAX_PROPOSTAS_ABERTAS; i += 1) cheio.criar({ projeto: 'demo', titulo: `p${i}`, motivo: 'm', riscos: '', comoTestar: '', diff: 'd', arquivos: [] });
  const lab2 = L.criarLaboratorio({ env: process.env, propostas: cheio });
  await lab2.editar('demo', 'src/app.js', { old_string: 'return a + b;', new_string: 'return 8;' });
  await rejeita(lab2.proposta('demo', { titulo: 'x', motivo: 'y' }, { avisar }), /50 propostas abertas/);
  assert.match(lerDisco('src/app.js'), /return 8;/, 'a cópia segue como estava');
  assert.equal(cheio.descartar(cheio.listar()[0].id).ok, true);
  const r = await lab2.proposta('demo', { titulo: 'agora cabe', motivo: 'y' }, { avisar });
  assert.equal(r.restaurada, true);
  assert.ok(estaLimpa());
});

await test('o armazenamento: lista sem o diff (mais novas primeiro), abre com o diff, descarta uma vez só, ids fora do formato não abrem arquivo', () => {
  const loja = L.criarPropostas({ env: process.env });
  const lista = loja.listar();
  assert.ok(lista.length >= 2);
  assert.ok(lista.every((p) => !('diff' in p) && typeof p.tamanhoDoDiff === 'number'));
  assert.deepEqual(lista.map((p) => p.criadaEm), [...lista.map((p) => p.criadaEm)].sort().reverse());
  const completa = loja.obter(primeira.id);
  assert.match(completa.diff, /diff --git/);
  for (const ruim of ['../audit', '..\\x', 'ABCDEF123456', 'abc', '', undefined, null, `${primeira.id}/x`, `${primeira.id}.json`]) assert.equal(loja.obter(ruim), null, String(ruim));
  assert.deepEqual(loja.descartar('ffffffffffff'), { ok: false, motivo: 'inexistente' });
  const d = loja.descartar(primeira.id);
  assert.equal(d.ok, true);
  assert.equal(d.proposta.estado, 'descartada');
  assert.ok(d.proposta.descartadaEm);
  assert.deepEqual(loja.descartar(primeira.id), { ok: false, motivo: 'ja-decidida' });
  assert.equal(loja.obter(primeira.id).estado, 'descartada');
  assert.ok(loja.abertas().every((p) => p.id !== primeira.id));
  fs.writeFileSync(path.join(BANCO, 'lab-propostas', 'lixo.json'), '{ nao e json');
  fs.writeFileSync(path.join(BANCO, 'lab-propostas', 'aaaaaaaaaaaa.json'), '{ "id": "outro" }');
  assert.equal(loja.listar().length, lista.length, 'arquivo estranho não derruba a lista');
});

section('as ferramentas yui_lab_* no chat do Desktop');

const sv = () => ferramentas({ ...process.env }, { avisarDono: async (t) => { dms.push(t); return true; }, laboratorioDeps: { auditar: (e, c, d) => auditoria.push({ e, d }) } });
const auditoria = [];
const rodar = (nome, argumentos, servidor = sv(), ctx = CTX) => servidor.executar({ ctx, nome, argumentos, oferecidas: new Set(servidor.nomes()) });

await test('o título do projeto vale: "Braga Boost" vira braga-boost, "Demo" lista demo (acentos, maiúsculas, espaço e _ normalizados)', async () => {
  assert.equal(F.normalizarNomeDoProjeto('Braga Boost'), 'braga-boost');
  assert.equal(F.normalizarNomeDoProjeto('Yui'), 'yui');
  assert.equal(F.normalizarNomeDoProjeto('  Meu_Projeto Ação '), 'meu-projeto-acao');
  assert.equal(F.normalizarNomeDoProjeto(undefined), undefined);
  const vistos = [];
  const falso = { listar: async (p, c) => { vistos.push(['listar', p, c]); return 'ok'; }, ler: async (p) => { vistos.push(['ler', p]); return 'ok'; }, buscar: async (p) => { vistos.push(['buscar', p]); return 'ok'; }, editar: async (p) => { vistos.push(['editar', p]); return { rel: 'a', texto: 'ok' }; } };
  const defs = F.definicoesDoLaboratorio({ env: process.env, deps: { laboratorio: falso, auditar: () => {} }, avisarDono: async () => true });
  const por = (id) => defs.find((x) => x.id === id);
  await por('lab_listar').executar({ projeto: 'Braga Boost' }, CTX);
  await por('lab_listar').executar({}, CTX);
  await por('lab_ler').executar({ projeto: 'Braga Boost', caminho: 'main.js' }, CTX);
  await por('lab_buscar').executar({ projeto: 'BRAGA_BOOST', padrao: 'x' }, CTX);
  await por('lab_editar').executar({ projeto: 'Braga Boost', caminho: 'a.js', conteudo: 'x' }, CTX);
  assert.deepEqual(vistos.map((v) => v[1]), ['braga-boost', undefined, 'braga-boost', 'braga-boost', 'braga-boost']);
  // pelo catálogo do servidor, de ponta a ponta, na cópia real: o título "Demo" lista a pasta demo
  const s = sv();
  const l = await rodar('yui_lab_listar', { projeto: 'Demo', caminho: 'src' }, s);
  assert.equal(l.executou, true); assert.match(l.conteudo, /app\.js/);
  // a validação do nome continua a mesma depois de normalizar
  const ruim = await rodar('yui_lab_listar', { projeto: '../fora' }, s);
  assert.doesNotMatch(ruim.conteudo, /app\.js/);
});

await test('ler, listar e buscar: AUTO para o dono (executou), pela mesma política da DM; resultado com segredo já oculto', async () => {
  const s = sv();
  const l = await rodar('yui_lab_listar', {}, s);
  assert.equal(l.decisao, 'allow'); assert.equal(l.executou, true); assert.match(l.conteudo, /demo/);
  const lp = await rodar('yui_lab_listar', { projeto: 'demo', caminho: 'src' }, s);
  assert.match(lp.conteudo, /app\.js/);
  const r = await rodar('yui_lab_ler', { projeto: 'demo', caminho: 'src/app.js', offset: '2', limite: 2 }, s);
  assert.equal(r.decisao, 'allow'); assert.match(r.conteudo, /linhas 2-3 de 5/);
  const seg = await rodar('yui_lab_ler', { projeto: 'demo', caminho: 'src/config-falsa.js' }, s);
  assert.ok(!seg.conteudo.includes(CHAVE_GOOGLE));
  const b = await rodar('yui_lab_buscar', { projeto: 'demo', padrao: 'soma', incluir: '*.js' }, s);
  assert.match(b.conteudo, /src\/app\.js:1:/);
  const neg = await rodar('yui_lab_ler', { projeto: 'demo', caminho: '../README.md' }, s);
  assert.equal(neg.decisao, 'erro'); assert.match(neg.conteudo, /Erro: O caminho não pode ter "\.\."/); assert.equal(neg.executou, false);
  assert.ok(neg.conteudo.includes(F.AVISO_LAB_SEM_FERRAMENTAS_DO_PC),'a recusa traz a instrução de não usar as ferramentas do computador');
  const sem = await rodar('yui_lab_ler', { projeto: 'demo' }, s);
  assert.equal(sem.decisao, 'argumentos'); assert.match(sem.conteudo, /Falta o argumento "caminho"/);
});

await test('editar e proposta pelo chat: AUTO (é a cópia), argumentos crus (espaço e quebra de linha preservados, new_string vazio), auditoria sem conteúdo', async () => {
  const s = sv();
  auditoria.length = 0;
  const e1 = await rodar('yui_lab_editar', { projeto: 'demo', caminho: 'src/app.js', old_string: "\nexport const nome = 'demo';\n", new_string: "\n  export const nome = 'MARCADOR_NOVO_77' ;\n" }, s);
  assert.equal(e1.decisao, 'allow'); assert.match(e1.conteudo, /Editado: demo\/src\/app\.js/);
  assert.match(lerDisco('src/app.js'), /\n  export const nome = 'MARCADOR_NOVO_77' ;\n$/);
  const e2 = await rodar('yui_lab_editar', { projeto: 'demo', caminho: 'src/duplicado.js', old_string: 'x = 1;\nx = 1;\n', new_string: '' }, s);
  assert.equal(e2.decisao, 'allow');
  assert.equal(lerDisco('src/duplicado.js'), '');
  const e3 = await rodar('yui_lab_editar', { projeto: 'demo', caminho: 'novo.txt', conteudo: '\n\nstart' }, s);
  assert.equal(lerDisco('novo.txt'), '\n\nstart');
  assert.equal(e3.decisao, 'allow');
  const ruim = await rodar('yui_lab_editar', { projeto: 'demo', caminho: '.env', conteudo: 'x' }, s);
  assert.equal(ruim.decisao, 'erro'); assert.match(ruim.conteudo, /nome sensível/);
  const dmsAntes = dms.length;
  const p = await rodar('yui_lab_proposta', { projeto: 'demo', titulo: 'Pelo chat', problema: 'o contador erra', motivo: 'testando as ferramentas', riscos: 'nenhum', comoTestar: 'abrir no app' }, s);
  assert.equal(p.decisao, 'allow'); assert.match(p.conteudo, /Proposta registrada \(id [0-9a-f]{12}\)/);
  assert.equal(dms.length, dmsAntes + 1);
  assert.equal(dms.at(-1), 'Nova proposta do laboratório: Pelo chat (demo). Veja no app.');
  assert.ok(estaLimpa());
  // auditoria: projeto e caminho, nunca o conteúdo
  const eventos = auditoria.map((a) => a.e);
  assert.deepEqual(eventos.filter((e) => e === 'lab.editar').length, 4);
  assert.ok(eventos.includes('lab.proposta'));
  const texto = JSON.stringify(auditoria);
  assert.ok(!texto.includes('MARCADOR_NOVO_77'), 'a auditoria não leva o texto novo');
  assert.ok(!texto.includes('testando as ferramentas') && !texto.includes('start'));
  assert.ok(auditoria.some((a) => a.e === 'lab.editar' && a.d.resultado === 'recusado'));
  assert.ok(auditoria.some((a) => a.e === 'lab.proposta' && a.d.resultado === 'registrada' && /^[0-9a-f]{12}$/.test(a.d.id)));
});

await test('política: o dono é AUTO; não-dono, somente leitura e DENY do motor viram resultado de negação; desde 01/12 (decisão do Braga) o somente leitura deixa ler, editar a cópia e propor', async () => {
  const sNegado = ferramentas({ ...process.env }, { engine: { gate: () => ({ decision: 'DENY', verdict: { reason: 'sem permissão' } }) } });
  const n = await rodar('yui_lab_ler', { projeto: 'demo', caminho: 'src/app.js' }, sNegado);
  assert.equal(n.decisao, 'deny'); assert.match(n.conteudo, /Negado pela política da Yui/);
  const naoDono = await sv().executar({ ctx: CTX_MEMBRO, nome: 'yui_lab_ler', argumentos: { projeto: 'demo', caminho: 'src/app.js' }, oferecidas: new Set(NOMES_LAB) });
  assert.notEqual(naoDono.decisao, 'allow'); assert.equal(naoDono.executou, false);
  const somenteLeitura = createPolicyEngine({ env: { YUI_POLICY_MODE: 'enforce' }, auditFn: () => {}, readOnly: () => true });
  const sRo = ferramentas({ ...process.env }, { engine: somenteLeitura });
  assert.equal((await rodar('yui_lab_ler', { projeto: 'demo', caminho: 'src/app.js' }, sRo)).decisao, 'allow');
  // editar e propor só mexem na cópia isolada do laboratório: o somente leitura não os nega (permissionMatrix, 01/12/2026)
  const ed = await rodar('yui_lab_editar', { projeto: 'demo', caminho: 'novo-ro.txt', conteudo: 'x' }, sRo);
  assert.equal(ed.decisao, 'allow'); assert.equal(ed.executou, true);
  const enforce = createPolicyEngine({ env: { YUI_POLICY_MODE: 'enforce' }, auditFn: () => {}, readOnly: () => false });
  const sEnf = ferramentas({ ...process.env }, { engine: enforce });
  assert.equal((await rodar('yui_lab_buscar', { projeto: 'demo', padrao: 'soma' }, sEnf)).decisao, 'allow');
  assert.equal((await rodar('yui_lab_editar', { projeto: 'demo', caminho: 'novo-enf.txt', conteudo: 'x' }, sEnf)).decisao, 'allow');
  restaurar();
  assert.ok(estaLimpa());
});

await test('a matriz: as ações do laboratório existem, são AUTO para o dono (DM e aparelho) e negadas para quem não é o dono; editar e propor NÃO são `modifies` (só a cópia isolada; decisão do Braga, 01/12)', () => {
  const motor = createPolicyEngine({ env: { YUI_POLICY_MODE: 'enforce' }, auditFn: () => {}, readOnly: () => false });
  for (const acao of ['lab.leitura', 'lab.editar', 'lab.proposta', 'desktop.lab.propostas.listar', 'desktop.lab.propostas.descartar']) {
    assert.ok(MATRIX.get(acao), acao);
    assert.equal(motor.evaluate({ action: acao, role: 'OWNER', origin: ORIGINS.DISCORD_DM }).decision, 'AUTO', acao);
    assert.equal(motor.evaluate({ action: acao, role: 'OWNER', origin: ORIGINS.REMOTE }).decision, 'AUTO', acao);
    assert.equal(motor.evaluate({ action: acao, role: 'MEMBER', origin: ORIGINS.DISCORD_DM }).decision, 'DENY', acao);
    assert.equal(motor.evaluate({ action: acao, role: 'MEMBER', origin: ORIGINS.REMOTE }).decision, 'DENY', acao);
  }
  // escrita isolada: `modifies` com a marca (só as duas); a leitura não modifica
  for (const a of ['lab.editar', 'lab.proposta']) { assert.equal(MATRIX.get(a).modifies, true, a); assert.equal(MATRIX.get(a).escritaIsolada, true, a); }
  assert.equal(MATRIX.get('lab.leitura').modifies, false);
  assert.equal(MATRIX.get('lab.leitura').escritaIsolada, false);
});

section('rotas do app');

const dmsDoPareamento = [];
const aprov = createApprovalManager({ now: () => Date.now(), auditFn: () => {}, persistFile: null });
const apl = criarAparelhos({ arquivo: path.join(tmp, 'aparelhos.json'), agora: () => Date.now(), avisar: async (t) => { dmsDoPareamento.push(t); }, aprovacoes: () => aprov, dono: () => OWNER });
const admin = createAdmin({ client: null, enviarDmAoDono: async () => true, deps: { integrationData: async () => ({}), getBans: () => ({ users: {}, guilds: {}, channels: {} }) } });
const desktop = dk.criarAutorizadorDesktop({ env: { YUI_DESKTOP: 'ativo' }, raiz: 'D:/Projetos/Yui', gravar: () => {} });
const srv = createApiServer({ tokens: parseTokens(`${T_OWNER}=${OWNER}`), admin, aparelhos: apl, desktop, ownerId: OWNER });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${srv.address().port}`;
process.on('exit', () => { try { srv.close(); } catch { /* */ } });
async function chamar(metodo, rota, { token = null, corpo } = {}) {
  const res = await fetch(BASE + rota, { method: metodo, headers: { ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: corpo !== undefined ? JSON.stringify(corpo) : undefined });
  const texto = await res.text();
  let json = null; try { json = JSON.parse(texto); } catch { /* */ }
  return { status: res.status, json, texto };
}
async function parear() {
  const segredo = crypto.randomBytes(32).toString('hex');
  const r = await chamar('POST', '/v1/desktop/parear', { corpo: { aparelho: 'pc-lab', plataforma: 'windows', segredoHash: sha(Buffer.from(segredo, 'hex')) } });
  assert.equal(r.status, 200, r.texto);
  assert.equal(apl.responder({ texto: `sim ${r.json.codigo.replace('-', '')}`, canal: 'discord_dm', ehDono: true }).handled, true);
  const g = await fetch(`${BASE}/v1/desktop/parear/${r.json.pedidoId}`, { headers: { 'X-Yui-Segredo': segredo } });
  assert.equal(g.status, 200);
  return (await g.json()).acesso;
}
const ACESSO = await parear();
const abertas = () => L.criarPropostas({ env: process.env }).abertas();

await test('com o servidor de verdade: sem token = 401; token que não é de aparelho = recusado; aparelho do dono lista (sem diff), abre (com diff) e descarta', async () => {
  assert.equal((await chamar('GET', '/v1/desktop/lab/propostas')).status, 401);
  assert.equal((await chamar('GET', '/v1/desktop/lab/propostas/aaaaaaaaaaaa')).status, 401);
  assert.equal((await chamar('POST', '/v1/desktop/lab/propostas/aaaaaaaaaaaa/descartar')).status, 401);
  assert.equal((await chamar('GET', '/v1/desktop/lab/propostas', { token: `ydk_a_${'x'.repeat(40)}` })).status, 401);
  assert.equal((await chamar('GET', '/v1/desktop/lab/propostas', { token: 'token-invalido-0123456789' })).status, 403, 'token que não é de aparelho');
  const comTokenDeApi = await chamar('GET', '/v1/desktop/lab/propostas', { token: T_OWNER });
  assert.ok([401, 403].includes(comTokenDeApi.status), String(comTokenDeApi.status));
  const lista = await chamar('GET', '/v1/desktop/lab/propostas', { token: ACESSO });
  assert.equal(lista.status, 200, lista.texto);
  assert.ok(Array.isArray(lista.json.propostas) && lista.json.propostas.length >= 3);
  assert.ok(lista.json.propostas.every((p) => !('diff' in p) && p.id && p.titulo && p.projeto && p.estado && p.criadaEm));
  const alvo = lista.json.propostas.find((p) => p.titulo === 'Pelo chat');
  assert.ok(alvo);
  const um = await chamar('GET', `/v1/desktop/lab/propostas/${alvo.id}`, { token: ACESSO });
  assert.equal(um.status, 200);
  assert.match(um.json.diff, /diff --git/);
  assert.equal(um.json.motivo, 'testando as ferramentas');
  assert.equal(um.json.estado, 'aberta');
  assert.equal((await chamar('GET', '/v1/desktop/lab/propostas/ffffffffffff', { token: ACESSO })).status, 404);
  const d = await chamar('POST', `/v1/desktop/lab/propostas/${alvo.id}/descartar`, { token: ACESSO });
  assert.equal(d.status, 200); assert.deepEqual(d.json, { ok: true, estado: 'descartada' });
  assert.equal((await chamar('POST', `/v1/desktop/lab/propostas/${alvo.id}/descartar`, { token: ACESSO })).status, 409);
  assert.equal((await chamar('GET', `/v1/desktop/lab/propostas/${alvo.id}`, { token: ACESSO })).json.estado, 'descartada');
  assert.equal((await chamar('POST', '/v1/desktop/lab/propostas/ffffffffffff/descartar', { token: ACESSO })).status, 404);
  for (const [m, r] of [['DELETE', `/v1/desktop/lab/propostas/${alvo.id}`], ['PUT', '/v1/desktop/lab/propostas'], ['POST', '/v1/desktop/lab/propostas'], ['GET', `/v1/desktop/lab/propostas/${alvo.id}/descartar`]]) {
    assert.ok([404, 403, 405].includes((await chamar(m, r, { token: ACESSO })).status), `${m} ${r}`);
  }
  assert.ok(abertas().every((p) => p.id !== alvo.id));
});

await test('POST .../aplicada: marca a proposta aberta como aplicada (ramo e data), valida o ramo, uma vez só, só o aparelho do dono; descartada não pode ser aplicada', async () => {
  const rota = (id) => `/v1/desktop/lab/propostas/${id}/aplicada`;
  const alvo = abertas()[0];
  assert.ok(alvo, 'há uma proposta aberta');
  const HASH = L.criarPropostas({ env: process.env }).obter(alvo.id).hash;
  assert.match(HASH, /^[0-9a-f]{64}$/);
  assert.equal((await chamar('POST', rota(alvo.id), { corpo: { ramo: 'lab/x', hash: HASH } })).status, 401);
  assert.equal((await chamar('POST', rota(alvo.id), { token: `ydk_a_${'x'.repeat(40)}`, corpo: { ramo: 'lab/x', hash: HASH } })).status, 401);
  for (const ruim of [undefined, '', 'com espaço', 'ramo;rm -rf', 'acentuação-ç', 'a'.repeat(121), 5, null, ['a']]) {
    const r = await chamar('POST', rota(alvo.id), { token: ACESSO, corpo: ruim === undefined ? { hash: HASH } : { ramo: ruim, hash: HASH } });
    assert.equal(r.status, 400, `${JSON.stringify(ruim)?.slice(0, 30)} -> ${r.texto}`);
  }
  // o hash é obrigatório e tem formato; hash diferente = 409 "a proposta mudou" e nada muda
  for (const semHash of [undefined, '', 'abc', 5, null, 'z'.repeat(64)]) {
    const r = await chamar('POST', rota(alvo.id), { token: ACESSO, corpo: semHash === undefined ? { ramo: 'lab/x' } : { ramo: 'lab/x', hash: semHash } });
    assert.equal(r.status, 400, `hash ${JSON.stringify(semHash)?.slice(0, 20)} -> ${r.texto}`);
  }
  const mudou = await chamar('POST', rota(alvo.id), { token: ACESSO, corpo: { ramo: 'lab/x', hash: 'a'.repeat(64) } });
  assert.equal(mudou.status, 409); assert.equal(mudou.json.error.code, 'proposta-mudou'); assert.match(mudou.json.error.message, /proposta mudou/);
  assert.equal(L.criarPropostas({ env: process.env }).obter(alvo.id).estado, 'aberta', 'hash diferente não muda nada');
  assert.equal(L.criarPropostas({ env: process.env }).obter(alvo.id).estado, 'aberta', 'ramo inválido não muda nada');
  assert.equal((await chamar('POST', rota('ffffffffffff'), { token: ACESSO, corpo: { ramo: 'lab/x', hash: HASH } })).status, 404);
  const ok = await chamar('POST', rota(alvo.id), { token: ACESSO, corpo: { ramo: 'yui-lab/somar_mais-1.0', hash: HASH } });
  assert.equal(ok.status, 200, ok.texto);
  assert.equal(ok.json.ok, true); assert.equal(ok.json.estado, 'aplicada'); assert.equal(ok.json.ramo, 'yui-lab/somar_mais-1.0');
  assert.ok(!Number.isNaN(Date.parse(ok.json.aplicadaEm)));
  const det = await chamar('GET', `/v1/desktop/lab/propostas/${alvo.id}`, { token: ACESSO });
  assert.equal(det.json.estado, 'aplicada'); assert.equal(det.json.ramo, 'yui-lab/somar_mais-1.0'); assert.equal(det.json.aplicadaEm, ok.json.aplicadaEm);
  assert.match(det.json.diff, /diff --git/);
  const na = (await chamar('GET', '/v1/desktop/lab/propostas', { token: ACESSO })).json.propostas.find((p) => p.id === alvo.id);
  assert.equal(na.estado, 'aplicada'); assert.equal(na.ramo, 'yui-lab/somar_mais-1.0'); assert.ok(!('diff' in na));
  assert.equal((await chamar('POST', rota(alvo.id), { token: ACESSO, corpo: { ramo: 'outro', hash: HASH } })).status, 409);
  assert.equal((await chamar('POST', `/v1/desktop/lab/propostas/${alvo.id}/descartar`, { token: ACESSO })).status, 409, 'aplicada não se descarta');
  const descartada = L.criarPropostas({ env: process.env }).listar().find((p) => p.estado === 'descartada');
  assert.equal((await chamar('POST', rota(descartada.id), { token: ACESSO, corpo: { ramo: 'lab/x', hash: 'a'.repeat(64) } })).status, 409);
  assert.ok(abertas().every((p) => p.id !== alvo.id));
  const linhas = linhasDaAuditoria().filter((e) => e.event === 'desktop.lab' && e.acao === 'aplicada');
  assert.ok(linhas.some((e) => e.id === alvo.id && e.resultado === 'aplicada'));
  assert.ok(!JSON.stringify(linhas).includes('somar_mais'), 'a auditoria não leva o ramo');
  assert.equal(actionForRoute('POST', rota('0123456789ab')), 'desktop.lab.propostas.aplicada');
  assert.equal(AP.rotaPublica('POST', rota('0123456789ab')), false);
  assert.equal(MATRIX.get('desktop.lab.propostas.aplicada').decisions.OWNER_REMOTE, 'AUTO');
});

await test('a auditoria das rotas leva só a ação, o id e o resultado (nunca o diff nem o título)', () => {
  const linhas = linhasDaAuditoria().filter((e) => e.event === 'desktop.lab');
  assert.ok(linhas.some((e) => e.acao === 'listar' && e.itens >= 3));
  assert.ok(linhas.some((e) => e.acao === 'abrir' && /^[0-9a-f]{12}$/.test(e.id)));
  assert.ok(linhas.some((e) => e.acao === 'descartar' && e.resultado === 'descartada'));
  assert.ok(linhas.some((e) => e.acao === 'descartar' && e.resultado === 'ja-decidida'));
  const bruto = JSON.stringify(linhas);
  assert.ok(!bruto.includes('diff --git') && !bruto.includes('Pelo chat') && !bruto.includes('testando'));
  assert.ok(linhas.every((e) => e.aparelho));
});

await test('o guarda de rotas e a lista pública: as rotas do laboratório têm ação própria e NÃO estão na lista do Funnel', () => {
  assert.equal(actionForRoute('GET', '/v1/desktop/lab/propostas'), 'desktop.lab.propostas.listar');
  assert.equal(actionForRoute('GET', '/v1/desktop/lab/propostas/0123456789ab'), 'desktop.lab.propostas.listar');
  assert.equal(actionForRoute('POST', '/v1/desktop/lab/propostas/0123456789ab/descartar'), 'desktop.lab.propostas.descartar');
  assert.equal(actionForRoute('DELETE', '/v1/desktop/lab/propostas/0123456789ab'), null);
  assert.equal(actionForRoute('GET', '/v1/desktop/lab/propostas/..'), null);
  assert.equal(AP.rotaPublica('GET', '/v1/desktop/lab/propostas'), false);
  assert.equal(AP.rotaPublica('GET', '/v1/desktop/lab/propostas/0123456789ab'), false);
  assert.equal(AP.rotaPublica('POST', '/v1/desktop/lab/propostas/0123456789ab/descartar'), false);
  assert.ok(!AP.ROTAS_PUBLICAS.some((r) => /lab/.test(r.padrao)));
});

// as rotas direto no despachante: só o dono, e laboratório desligado = 404
const srvDireto = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const quem = req.headers['x-quem'] === 'membro' ? CTX_MEMBRO : CTX;
  const env = req.headers['x-lab'] === 'off' ? { ...process.env, YUI_LAB: 'off' } : process.env;
  despacharRotaDesktop({ route: `${req.method} ${url.pathname}`, req, res, url, ctx: quem, deps: { ligado: () => true, env } }).then((t) => { if (!t) { res.writeHead(418); res.end('{}'); } });
});
await new Promise((r) => srvDireto.listen(0, '127.0.0.1', r));
process.on('exit', () => { try { srvDireto.close(); } catch { /* */ } });
const direto = async (metodo, rota, cab = {}) => { const r = await fetch(`http://127.0.0.1:${srvDireto.address().port}${rota}`, { method: metodo, headers: cab }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch { /* */ } return { status: r.status, json: j }; };

await test('despachante: quem não é o dono = 403 (nada é lido); laboratório desligado = 404 lab-desligado; id fora do formato = 400', async () => {
  const membro = await direto('GET', '/v1/desktop/lab/propostas', { 'x-quem': 'membro' });
  assert.equal(membro.status, 403); assert.equal(membro.json.error.code, 'escopo-negado');
  assert.equal((await direto('POST', '/v1/desktop/lab/propostas/aaaaaaaaaaaa/descartar', { 'x-quem': 'membro' })).status, 403);
  const off = await direto('GET', '/v1/desktop/lab/propostas', { 'x-lab': 'off' });
  assert.equal(off.status, 404); assert.equal(off.json.error.code, 'lab-desligado');
  assert.equal((await direto('POST', '/v1/desktop/lab/propostas/aaaaaaaaaaaa/descartar', { 'x-lab': 'off' })).status, 404);
  assert.equal((await direto('POST', '/v1/desktop/lab/propostas/aaaaaaaaaaaa/aplicada', { 'x-quem': 'membro' })).status, 403);
  assert.equal((await direto('POST', '/v1/desktop/lab/propostas/aaaaaaaaaaaa/aplicada', { 'x-lab': 'off' })).status, 404);
  assert.equal((await direto('GET', '/v1/desktop/lab/propostas/ZZZ')).status, 400);
  assert.equal((await direto('GET', '/v1/desktop/lab/propostas/..%2F..%2Faudit')).status, 400);
  assert.equal((await direto('GET', '/v1/desktop/lab/propostas')).status, 200);
});

section('DM: pré-rota "propostas do laboratório"');

await test('as frases certas listam as propostas abertas (título, projeto, data); frases de outro assunto são ignoradas', () => {
  const sim = ['propostas do laboratório', 'Propostas do laboratório?', 'propostas do laboratorio da Yui', 'as propostas do lab', 'me mostra as propostas do laboratório', 'lista as propostas abertas do laboratório',
    'quais as propostas do laboratório', 'quais são as propostas do laboratório', 'o que tem no laboratório', 'o que tem no laboratório?', 'O QUE HÁ NO LABORATÓRIO DA YUI', 'oi yui, o que tem no lab', 'tem proposta nova no laboratório?', 'tem alguma proposta no lab',
    'Yui, propostas do laboratório por favor'];
  for (const f of sim) assert.equal(D.pedeAsPropostasDoLab(f), true, f);
  const nao = ['', '   ', 'oi', 'o que tem no laboratório de química da escola', 'laboratório', 'propostas', 'quero fazer uma proposta para o laboratório', 'me manda a proposta de casamento do laboratório de ciências',
    'cria uma proposta do laboratório de ideias', 'edita o arquivo no laboratório', 'aplica a proposta do laboratório', 'descarta as propostas do laboratório', 'o que tem no laboratório e apaga tudo',
    'x'.repeat(500), 'propostas do laboratório '.repeat(10)];
  for (const f of nao) assert.equal(D.pedeAsPropostasDoLab(f), false, f.slice(0, 50));
  assert.equal(D.pedeAsPropostasDoLab(undefined), false);
  assert.equal(D.pedeAsPropostasDoLab(42), false);
});

await test('rotearPropostasDoLab: só o dono e só com YUI_LAB=ativo; lista só as abertas; vazio e erro de leitura respondem sem cair na IA', () => {
  const env = { ...process.env };
  L.criarPropostas({ env }).criar({ projeto: 'demo', titulo: 'Aberta para a lista', motivo: 'm', riscos: '', comoTestar: '', diff: 'd', arquivos: [] });
  const r = D.rotearPropostasDoLab({ text: 'propostas do laboratório', isOwner: true }, { env });
  assert.equal(r.handled, true); assert.equal(r.kind, 'lab.propostas');
  assert.match(r.text, /^Propostas abertas no laboratório \(\d+\):\n1\. .+ \(demo\), \d\d\/\d\d \d\d:\d\d/);
  assert.match(r.text, /O diff e a decisão ficam no app\.$/);
  const abertasAgora = abertas();
  assert.equal(Number(/\((\d+)\)/.exec(r.text)[1]), abertasAgora.length);
  assert.ok(!r.text.includes(primeira.id) || false, 'a descartada não aparece');
  assert.ok(!r.text.includes('diff --git'));
  assert.equal(D.rotearPropostasDoLab({ text: 'propostas do laboratório', isOwner: false }, { env }).handled, false);
  assert.equal(D.rotearPropostasDoLab({ text: 'propostas do laboratório' }, { env }).handled, false);
  assert.equal(D.rotearPropostasDoLab({ text: 'propostas do laboratório', isOwner: true }, { env: { ...env, YUI_LAB: 'off' } }).handled, false);
  assert.equal(D.rotearPropostasDoLab({ text: 'bom dia', isOwner: true }, { env }).handled, false);
  const vazio = D.rotearPropostasDoLab({ text: 'o que tem no laboratório', isOwner: true }, { env, propostas: { listar: () => [{ id: 'a', estado: 'descartada', titulo: 'x', projeto: 'p', criadaEm: '2026-11-30T10:00:00Z' }] } });
  assert.equal(vazio.text, 'Nenhuma proposta aberta no laboratório.');
  const quebrado = D.rotearPropostasDoLab({ text: 'o que tem no laboratório', isOwner: true }, { env, propostas: { listar: () => { throw new Error('disco'); } } });
  assert.equal(quebrado.handled, true);
  assert.match(quebrado.text, /Não consegui ler as propostas/);
  const muitas = Array.from({ length: 20 }, (_, i) => ({ id: String(i), estado: 'aberta', titulo: `t${i}`, projeto: 'p', criadaEm: '2026-11-30T10:00:00Z' }));
  const t = D.textoDasPropostasAbertas(muitas, { env });
  assert.match(t, /\(20\):/); assert.match(t, /\[mais 5 propostas no app\]/);
  assert.match(D.textoDasPropostasAbertas([{ id: 'a', estado: 'aberta', titulo: 'Com\nquebra `e crase', projeto: 'p', criadaEm: '2026-11-30T14:05:00Z' }], { env }), /1\. Com quebra e crase \(p\), 30\/11 10:05/);
});

await test('o handler da DM chama a pré-rota (e só para o dono, em DM)', () => {
  const texto = fs.readFileSync(path.join(repoRoot, 'src', 'handlers', 'llmHandler.js'), 'utf8');
  const i = texto.indexOf("laboratorio/discord.js");
  assert.ok(i > 0, 'a pré-rota do laboratório está no handler');
  const antes = texto.slice(Math.max(0, i - 2500), i);
  assert.match(antes, /isOwnerId\(userId\) && privateChat === true/);
  assert.match(texto.slice(i, i + 400), /rotearPropostasDoLab\(\{ text: ownQuestion, isOwner: true \}\)/);
});

await test('o catálogo do laboratório é só do servidor: nada de ferramenta que rode comando, apague ou aplique no projeto real', () => {
  const defs = F.definicoesDoLaboratorio({ env: process.env, avisarDono: async () => true });
  assert.deepEqual(defs.map((d) => d.id).sort(), ['lab_anotar', 'lab_buscar', 'lab_editar', 'lab_ler', 'lab_listar', 'lab_proposta']);
  assert.deepEqual(defs.map((d) => d.acao).sort(), ['lab.editar', 'lab.leitura', 'lab.leitura', 'lab.leitura', 'lab.proposta', 'lab.proposta']);
  for (const d of defs) assert.ok(!/apagar|remover|delete|aplicar|executar comando|npm|shell/i.test(Object.keys(d.props).join(' ')), d.id);
});

srv.close(); srvDireto.close();
console.log(`\n${passed} passaram, ${failures.length} falharam`);
if (failures.length) { console.log(`Falhas: ${failures.join(' | ')}`); process.exitCode = 1; }
