// Laboratório da Yui, L0: a cópia filtrada dos projetos (scripts/laboratorio/copiar-para-lab.mjs e src/core/laboratorio/exclusoes.js).
// Só pastas temporárias e repositórios git de mentira; nada de rede, nada de SSH (o envio só tem os comandos montados, nunca executados).
// Os segredos de mentira são montados em tempo de execução (ou com escape Unicode), para não disparar a varredura de segredos do GitHub.
// Execução: npm run test:laboratoriocopia   (node tests/test-laboratorio-copia.js)
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-lab-copia-'));

const E = await import('../src/core/laboratorio/exclusoes.js');
const C = await import('../scripts/laboratorio/copiar-para-lab.mjs');

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`  ok   ${name}`); };

const limpo = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
const git = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: limpo, windowsHide: true });
  return { ok: r.status === 0, saida: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim(), status: r.status };
};
const gitOk = (cwd, ...args) => { const r = git(cwd, ...args); assert.ok(r.ok, `git ${args.join(' ')}: ${r.saida}`); return r.saida; };

// valores falsos de segredo, nunca escritos por inteiro no código-fonte
const CHAVE_GOOGLE = `AIza${'B'.repeat(35)}`;
const CHAVE_GITHUB = `ghp_${'a'.repeat(36)}`;
const CHAVE_AWS = '\u0041KIAIOSFODNN7EXAMPLE';
const SENHA_DO_ENV = 'valor-falso-do-env-1234567890';

function criarProjetoDeMentira(nome, { remoto = true } = {}) {
  const dir = path.join(tmp, 'origem', nome);
  const w = (rel, conteudo) => { const f = path.join(dir, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, conteudo); };
  fs.mkdirSync(dir, { recursive: true });
  gitOk(dir, 'init', '-q');
  gitOk(dir, 'config', 'user.name', 'Original');
  gitOk(dir, 'config', 'user.email', 'original@exemplo.invalid');
  gitOk(dir, 'config', 'core.autocrlf', 'false');
  w('.gitignore', 'node_modules/\nignorado.txt\n');
  w('README.md', '# projeto\n');
  w('src/app.js', 'export const a = 1;\n');
  w('src/crlf.txt', 'linha 1\r\nlinha 2\r\n');
  w('src/database/modelo.js', 'export const modelo = 1;\n'); // "database" NÃO na raiz: fica, mesmo na Yui
  w('secrets/chave.txt', 'nada\n');
  w('database/dados.json', '{}\n');
  w('logs/app.log', 'log\n');
  w('sources/ref.md', 'referencia\n');
  w('.claude/config.json', '{}\n');
  w('.env', `SENHA_DO_BANCO=${SENHA_DO_ENV}\n`);
  w('.env.local', 'X=1\n');
  w('keys/servidor.pem', 'conteudo falso\n');
  w('keys/app.key', 'conteudo falso\n');
  w('keys/cert.pfx', 'x');
  w('keys/cert.p12', 'x');
  w('config/credentials.json', '{}\n');
  w('lib/tokenizer.js', 'export const t = 1;\n');
  w('lib/meu-secret.txt', 'x\n');
  w('lib/cofre.dpapi', 'x');
  w('dist/saida.js', 'saida\n');
  w('build/saida.js', 'saida\n');
  w('target/saida.txt', 'saida\n');
  w('.gradle/cache.bin', 'x');
  w('app/node_modules/pacote/index.js', 'x\n');
  w('com-chave-google.js', `const k = '${CHAVE_GOOGLE}';\n`);
  w('docs/nota-com-github.md', `use ${CHAVE_GITHUB} para entrar\n`);
  w('docs/aws.txt', `id ${CHAVE_AWS}\n`);
  w('midia/video.mp4', 'video falso');
  w('midia/som.mp3', 'som falso');
  w('midia/foto-pequena.png', Buffer.from([137, 80, 78, 71, 0, 1, 2, 3]));
  w('midia/foto-grande.png', Buffer.alloc(2 * 1024 * 1024 + 10, 1));
  w('midia/foto-media.jpg', Buffer.alloc(1024 * 1024, 2));
  w('dados/enorme.bin', Buffer.alloc(5 * 1024 * 1024 + 10, 3));
  w('dados/grande-mas-ok.dat', Buffer.alloc(3 * 1024 * 1024, 4));
  gitOk(dir, 'add', '-A', '-f');
  gitOk(dir, 'commit', '-q', '-m', 'commit-original-secreto', '--no-verify');
  if (remoto) gitOk(dir, 'remote', 'add', 'origin', 'https://usuario:senha-do-remoto@exemplo.invalid/repo.git');
  w('ignorado.txt', 'ignorado pelo .gitignore\n');
  w('novo-nao-rastreado.js', 'export const novo = 1;\n'); // não rastreado e não ignorado: entra
  w('node_modules/lib/index.js', 'x\n');
  fs.rmSync(path.join(dir, 'README.md')); // rastreado e apagado: não pode quebrar a cópia
  return dir;
}
const lerArvore = (dir) => {
  const out = [];
  const anda = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name === '.git') continue; const f = path.join(d, e.name); if (e.isDirectory()) anda(f); else out.push(path.relative(dir, f).replace(/\\/g, '/')); } };
  anda(dir);
  return out.sort();
};

console.log('Laboratório: cópia filtrada (L0)');

await test('exclusões.js: nomes sensíveis, pastas e mídia', () => {
  for (const n of ['.env', '.env.local', 'a/.env.production', 'x.pem', 'k/a.KEY', 'c.pfx', 'c.p12', 'credentials.json', 'credentials', 'tokenizer.js', 'meu-Token.txt', 'segredo-secret.js', 'cofre.dpapi', 'id_rsa', 'id_ed25519.pub', '.npmrc', 'a/b/.netrc']) assert.equal(E.ehNomeSensivel(n), true, n);
  for (const n of ['app.js', 'README.md', 'src/core/desktop/segredos.js', 'envio.js', 'environment.md', 'keyboard.js', 'monkey.txt']) assert.equal(E.ehNomeSensivel(n), false, n);
  assert.equal(E.ehNomeSensivel('a\\b\\.env'), true, 'barra invertida');
  assert.equal(E.motivoDePasta('a/node_modules/x.js'), 'pasta-fora');
  assert.equal(E.motivoDePasta('dist/x.js'), 'pasta-fora');
  assert.equal(E.motivoDePasta('x/.gradle/y'), 'pasta-fora');
  assert.equal(E.motivoDePasta('src/dist.js'), null, 'só pasta conta');
  assert.equal(E.motivoDePasta('secrets/a.txt'), null, 'secrets/ só na Yui');
  assert.equal(E.motivoDePasta('secrets/a.txt', { daYui: true }), 'pasta-da-yui');
  assert.equal(E.motivoDePasta('database/a.json', { daYui: true }), 'pasta-da-yui');
  assert.equal(E.motivoDePasta('src/database/a.js', { daYui: true }), null, 'só na raiz');
  assert.equal(E.motivoDePasta('.claude/a.json', { daYui: true }), 'pasta-da-yui');
  assert.equal(E.motivoDePasta('.git/config'), 'pasta-git');
  assert.equal(E.motivoDeMidiaOuTamanho('a.mp4', 10), 'midia');
  assert.equal(E.motivoDeMidiaOuTamanho('a.MP3', 10), 'midia');
  assert.equal(E.motivoDeMidiaOuTamanho('a.png', 2 * 1024 * 1024), null);
  assert.equal(E.motivoDeMidiaOuTamanho('a.png', 2 * 1024 * 1024 + 1), 'imagem-grande');
  assert.equal(E.motivoDeMidiaOuTamanho('a.dat', 5 * 1024 * 1024), null);
  assert.equal(E.motivoDeMidiaOuTamanho('a.dat', 5 * 1024 * 1024 + 1), 'arquivo-grande');
  assert.equal(E.motivoDeMidiaOuTamanho('a.js', 100), null);
});

const origem = criarProjetoDeMentira('proj-padrao');
const origemYui = criarProjetoDeMentira('proj-yui', { remoto: false });
const destinoRaiz = path.join(tmp, 'destino');
const agora = new Date('2026-11-30T15:00:00Z');
const hashOriginal = gitOk(origem, 'rev-parse', 'HEAD');
let r;

await test('projeto comum: copia o permitido e exclui por regra e por segredo', () => {
  r = C.copiarProjeto({ nome: 'lab-a', titulo: 'Projeto A', caminho: origem, tipo: 'padrao' }, destinoRaiz, { agora });
  const arvore = lerArvore(r.pasta);
  assert.deepEqual(arvore, [
    '.gitignore', 'dados/grande-mas-ok.dat', 'lab-manifesto.json', 'logs/app.log', 'midia/foto-media.jpg', 'midia/foto-pequena.png', 'novo-nao-rastreado.js',
    'secrets/chave.txt', 'database/dados.json', 'sources/ref.md', '.claude/config.json', 'src/app.js', 'src/crlf.txt', 'src/database/modelo.js',
  ].sort());
  const por = r.manifesto.excluidosPorRegra.porMotivo;
  assert.equal(por['nome-sensivel'], 10, JSON.stringify(por)); // .env, .env.local, pem, key, pfx, p12, credentials, tokenizer, secret, dpapi
  assert.equal(por['pasta-fora'], 5, JSON.stringify(por)); // dist, build, target, .gradle, app/node_modules
  assert.equal(por.midia, 2);
  assert.equal(por['imagem-grande'], 1);
  assert.equal(por['arquivo-grande'], 1);
  assert.equal(r.manifesto.excluidosPorRegra.total, 19);
  assert.equal(r.manifesto.excluidosPorSegredo, 3);
  assert.deepEqual(r.foraPorSegredo.map((s) => s.arquivo).sort(), ['com-chave-google.js', 'docs/aws.txt', 'docs/nota-com-github.md']);
  assert.deepEqual(Object.fromEntries(r.foraPorSegredo.map((s) => [s.arquivo, s.tipos])), { 'com-chave-google.js': ['google'], 'docs/aws.txt': ['aws'], 'docs/nota-com-github.md': ['github'] });
  assert.equal(r.manifesto.arquivosCopiados, arvore.length - 1);
});

await test('projeto da Yui: secrets/, database/, logs/, sources/ e .claude/ da raiz ficam fora (e database dentro de src fica)', () => {
  const y = C.copiarProjeto({ nome: 'lab-yui', caminho: origemYui, tipo: 'yui' }, destinoRaiz, { agora });
  const arvore = lerArvore(y.pasta);
  for (const f of ['secrets/chave.txt', 'database/dados.json', 'logs/app.log', 'sources/ref.md', '.claude/config.json']) assert.ok(!arvore.includes(f), f);
  assert.ok(arvore.includes('src/database/modelo.js'));
  assert.ok(arvore.includes('src/app.js'));
  assert.equal(y.manifesto.excluidosPorRegra.porMotivo['pasta-da-yui'], 5);
});

await test('o .gitignore é respeitado e o rastreado-apagado não quebra', () => {
  const arvore = lerArvore(r.pasta);
  assert.ok(!arvore.includes('ignorado.txt'));
  assert.ok(!arvore.some((f) => f.includes('node_modules')));
  assert.ok(!arvore.includes('README.md'));
  assert.ok(arvore.includes('novo-nao-rastreado.js'));
});

await test('o .git original NÃO vai: git novo, com um commit "base do laboratório <data>", sem remoto e sem o histórico', () => {
  const log = gitOk(r.pasta, 'log', '--format=%s');
  assert.equal(log, 'base do laboratório 2026-11-30');
  assert.notEqual(gitOk(r.pasta, 'rev-parse', 'HEAD'), hashOriginal);
  assert.equal(git(r.pasta, 'cat-file', '-e', hashOriginal).ok, false, 'o objeto do commit original não existe na cópia');
  assert.equal(gitOk(r.pasta, 'status', '--porcelain'), '', 'a cópia está limpa na base');
  assert.equal(git(r.pasta, 'remote').saida, '', 'sem remoto');
  const cfg = fs.readFileSync(path.join(r.pasta, '.git', 'config'), 'utf8');
  assert.ok(!/senha-do-remoto|exemplo\.invalid|original@/.test(cfg), 'o config novo não leva credencial nem autor do original');
  // nenhum arquivo do .git novo leva o texto do commit original nem as credenciais do remoto
  const todos = []; const anda = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) anda(f); else todos.push(f); } };
  anda(path.join(r.pasta, '.git'));
  for (const f of todos) { if (f.includes(`${path.sep}objects${path.sep}`)) continue; const t = fs.readFileSync(f, 'latin1'); assert.ok(!t.includes('commit-original-secreto') && !t.includes('senha-do-remoto'), f); }
  assert.equal(gitOk(r.pasta, 'config', '--get', 'core.autocrlf'), 'false');
  assert.equal(gitOk(r.pasta, 'branch', '--show-current'), 'main');
});

await test('CRLF fica CRLF byte a byte (cópia e base do git)', () => {
  assert.equal(fs.readFileSync(path.join(r.pasta, 'src', 'crlf.txt'), 'latin1'), 'linha 1\r\nlinha 2\r\n');
  const base = spawnSync('git', ['show', 'HEAD:src/crlf.txt'], { cwd: r.pasta, env: limpo, encoding: 'latin1' }).stdout;
  assert.equal(base, 'linha 1\r\nlinha 2\r\n');
});

await test('o manifesto: contagens e hash da lista, sem segredo e sem caminho do PC', () => {
  const texto = fs.readFileSync(path.join(r.pasta, 'lab-manifesto.json'), 'utf8');
  const m = JSON.parse(texto);
  assert.deepEqual(Object.keys(m).sort(), ['arquivosCopiados', 'data', 'excluidosPorRegra', 'excluidosPorSegredo', 'foraTotal', 'hashDaLista', 'origemCommit', 'projeto', 'titulo', 'versao']);
  assert.equal(m.projeto, 'lab-a');
  assert.equal(m.data, '2026-11-30T15:00:00.000Z');
  const lista = lerArvore(r.pasta).filter((f) => f !== 'lab-manifesto.json');
  assert.equal(m.arquivosCopiados, lista.length);
  assert.equal(m.hashDaLista, crypto.createHash('sha256').update(lista.join('\n')).digest('hex'));
  for (const proibido of [CHAVE_GOOGLE, CHAVE_GITHUB, CHAVE_AWS, SENHA_DO_ENV, tmp, origem, path.basename(tmp), 'com-chave-google', 'D:\\', 'D:/', os.homedir()]) assert.ok(!texto.includes(proibido), `o manifesto não pode ter ${proibido.slice(0, 12)}`);
  assert.ok(!/[A-Za-z]:[\\/]/.test(texto) && !texto.includes('\\\\'), 'sem caminho absoluto');
  // o manifesto também está na base (não aparece como mudança)
  assert.equal(gitOk(r.pasta, 'ls-files', 'lab-manifesto.json'), 'lab-manifesto.json');
});

await test('nenhum arquivo da cópia (nem o git) leva o valor de um segredo', () => {
  const procurar = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) { if (e.name === 'objects') continue; procurar(f); } else { const t = fs.readFileSync(f, 'latin1'); for (const s of [CHAVE_GOOGLE, CHAVE_GITHUB, CHAVE_AWS, SENHA_DO_ENV]) assert.ok(!t.includes(s), f); } } };
  procurar(r.pasta);
  // os objetos do git são comprimidos: confere pelo conteúdo da base inteira
  const arquivos = gitOk(r.pasta, 'ls-files').split('\n');
  for (const a of arquivos) { const t = spawnSync('git', ['show', `HEAD:${a}`], { cwd: r.pasta, env: limpo, encoding: 'latin1' }).stdout; for (const s of [CHAVE_GOOGLE, CHAVE_GITHUB, CHAVE_AWS, SENHA_DO_ENV]) assert.ok(!t.includes(s), a); }
});

await test('uma segunda cópia TROCA a anterior (arquivo antigo some) e o git é de novo uma base só', () => {
  fs.writeFileSync(path.join(r.pasta, 'resto-da-copia-anterior.js'), 'x\n');
  const r2 = C.copiarProjeto({ nome: 'lab-a', caminho: origem, tipo: 'padrao' }, destinoRaiz, { agora: new Date('2026-12-01T10:00:00Z') });
  assert.ok(!fs.existsSync(path.join(r2.pasta, 'resto-da-copia-anterior.js')));
  assert.equal(gitOk(r2.pasta, 'log', '--format=%s'), 'base do laboratório 2026-12-01');
  r = r2;
});

await test('entradas inválidas: nome ruim, pasta inexistente, não-git, destino dentro do projeto', () => {
  assert.throws(() => C.copiarProjeto({ nome: '../x', caminho: origem }, destinoRaiz), /nome/);
  assert.throws(() => C.copiarProjeto({ nome: 'Maiusculo', caminho: origem }, destinoRaiz), /nome/);
  assert.throws(() => C.copiarProjeto({ nome: 'x', caminho: path.join(tmp, 'nao-existe') }, destinoRaiz), /não existe/);
  const semGit = path.join(tmp, 'sem-git'); fs.mkdirSync(semGit); fs.writeFileSync(path.join(semGit, 'a.txt'), 'a');
  assert.throws(() => C.copiarProjeto({ nome: 'x', caminho: semGit }, path.join(tmp, 'destino-sem-git')), /git/);
  assert.throws(() => C.copiarProjeto({ nome: 'x', caminho: origem }, path.join(origem, 'dentro')), /dentro/);
  assert.throws(() => C.lerArgumentos([]), /--destino-local/);
  assert.throws(() => C.lerArgumentos(['--destino-local', 'a', '--enviar']), /um dos dois/);
  assert.throws(() => C.lerArgumentos(['--foo']), /desconhecido/);
  const a = C.lerArgumentos(['--destino-local', 'pasta', '--projeto', 'yui', '--projeto', 'braga-link', '--tar']);
  assert.deepEqual([a.destinoLocal, a.projetos, a.tar, a.enviar], ['pasta', ['yui', 'braga-link'], true, false]);
});

await test('projetos.json do repositório: Braga Boost, Braga Link e Yui, com nomes válidos', () => {
  const lista = C.lerProjetos();
  assert.deepEqual(lista.map((p) => p.nome), ['braga-boost', 'braga-link', 'yui']);
  assert.deepEqual(lista.map((p) => p.tipo), ['padrao', 'padrao', 'yui']);
  assert.ok(lista.every((p) => C.NOME_VALIDO.test(p.nome)));
  assert.ok(lista.find((p) => p.nome === 'yui').caminho.toLowerCase().endsWith('yui'));
  assert.equal(lista.find((p) => p.nome === 'braga-boost').titulo, 'Braga Boost');
});

await test('empacotar: o .tar tem a base (com .git novo) e o manifesto, sem o que ficou de fora', () => {
  const tar = C.empacotar(destinoRaiz, 'lab-a');
  assert.ok(fs.existsSync(tar));
  const programa = process.platform === 'win32' && fs.existsSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')) ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
  const l = spawnSync(programa, ['-tf', path.basename(tar)], { cwd: destinoRaiz, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(l.status, 0, l.stderr);
  const itens = l.stdout.split(/\r?\n/).map((s) => s.replace(/^\.\//, '')).filter(Boolean);
  assert.ok(itens.includes('lab-manifesto.json'));
  assert.ok(itens.includes('.git/HEAD'));
  assert.ok(itens.includes('src/app.js'));
  assert.ok(!itens.some((f) => /\.env|\.pem|credentials|tokenizer|com-chave-google/.test(f)));
});

await test('envio: só os COMANDOS são montados (nada é executado); chave, host e script de troca conferem', () => {
  const c = C.montarComandosDeEnvio({ nome: 'yui', host: 'Yui@notebook', chave: 'CHAVE-DE-TESTE' });
  assert.equal(c.scp.programa, 'scp');
  assert.deepEqual(c.scp.args.slice(0, 6), ['-i', 'CHAVE-DE-TESTE', '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes']);
  assert.deepEqual(c.scp.args.slice(6), ['yui.tar', 'Yui@notebook:lab-yui.tar']);
  assert.equal(c.ssh.programa, 'ssh');
  assert.ok(c.ssh.args.includes('Yui@notebook'));
  const cmd = c.ssh.args.at(-1);
  assert.match(cmd, /^powershell -NoProfile -NonInteractive -EncodedCommand [A-Za-z0-9+/=]+$/);
  const roteiro = Buffer.from(cmd.split(' ').at(-1), 'base64').toString('utf16le');
  assert.equal(roteiro, C.scriptRemoto('yui'));
  assert.match(roteiro, /C:\\YuiLab\\projetos/);
  assert.match(roteiro, /Rename-Item -Path \$dest -NewName/);
  assert.match(roteiro, /tar -xf \$tar -C \$novo/);
  assert.ok(!roteiro.includes('Remove-Item -Recurse -Force $raiz'), 'nunca apaga a raiz inteira');
  assert.match(C.montarComandosDeEnvio({ nome: 'yui' }).scp.args[1], /notebook_yui$/);
  assert.throws(() => C.montarComandosDeEnvio({ nome: 'yui; calc' }), /nome/);
  assert.throws(() => C.montarComandosDeEnvio({ nome: 'yui', host: 'Yui@notebook -oProxyCommand=x' }), /host/);
});

await test('linha de comando (principal, --destino-local): resumo, manifesto, relatório sem o valor do segredo e erros', async () => {
  const config = path.join(tmp, 'projetos-teste.json');
  fs.writeFileSync(config, JSON.stringify({ projetos: [{ nome: 'cli-a', titulo: 'CLI A', caminho: origem, tipo: 'padrao' }, { nome: 'cli-yui', caminho: origemYui, tipo: 'yui' }] }));
  const pasta = path.join(tmp, 'saida-cli');
  const linhas = [];
  const rs = await C.principal(['--destino-local', pasta, '--config', config, '--tar'], { escrever: (l) => linhas.push(l) });
  assert.equal(rs.length, 2);
  const saida = linhas.join(String.fromCharCode(10));
  assert.match(saida, /cli-a: \d+ copiados, 19 excluídos por regra .*, 3 excluídos por segredo/);
  assert.match(saida, /cli-yui: \d+ copiados, 24 excluídos por regra/);
  assert.match(saida, /com-chave-google\.js \[google\]/);
  for (const s of [CHAVE_GOOGLE, CHAVE_GITHUB, CHAVE_AWS, SENHA_DO_ENV]) assert.ok(!saida.includes(s));
  assert.ok(fs.existsSync(path.join(pasta, 'cli-a', 'lab-manifesto.json')));
  assert.ok(fs.existsSync(path.join(pasta, 'cli-a.tar')));
  const rel = fs.readFileSync(path.join(pasta, 'cli-a.relatorio.json'), 'utf8');
  assert.match(rel, /docs\/aws\.txt/);
  for (const s of [CHAVE_GOOGLE, CHAVE_GITHUB, CHAVE_AWS, SENHA_DO_ENV]) assert.ok(!rel.includes(s));
  await C.principal(['--destino-local', path.join(tmp, 'saida-so'), '--config', config, '--projeto', 'cli-yui'], { escrever: () => {} });
  assert.ok(!fs.existsSync(path.join(tmp, 'saida-so', 'cli-a')));
  await assert.rejects(C.principal(['--destino-local', path.join(tmp, 'x'), '--config', config, '--projeto', 'nao-existe'], { escrever: () => {} }), /desconhecido/);
  await assert.rejects(C.principal([], { escrever: () => {} }), /--destino-local/);
});

await test('parecer da Liz: credenciais de ferramenta, backups, dumps, compactados e certificados ficam de fora; o manifesto leva o commit da origem', () => {
  const fora = ['.git-credentials', '.pypirc', '.dockercfg', '.docker/config.json', 'a/b.ovpn', 'x.credentials.json', 'service-account-prod.json', 'firebase-adminsdk-abc.json', 'google-services.json',
    '.aws/config', 'x/.azure/a.txt', '.kube/config', '.ssh/known_hosts', 'a.bak', 'a.backup', 'a.old', 'a.dump', 'a.sql', 'a.sqlite', 'a.db', 'a.zip', 'a.7z', 'a.rar', 'a.tar', 'a.gz', 'a.tgz',
    'a.crt', 'a.cer', 'a.der', 'a.p7b', 'A.SQL', 'docs/dump.Sql'];
  for (const n of fora) assert.equal(E.ehNomeSensivel(n), true, n);
  for (const n of ['docker/config.json', 'src/config.json', 'sqlite.md', 'old.js', 'backup.md', 'src/ssh.js', 'aws.md']) assert.equal(E.ehNomeSensivel(n), false, n);
  const o = criarProjetoDeMentira('proj-liz');
  for (const n of ['dump.sql', 'banco.sqlite', 'pacote.zip', '.aws/credentials-x', 'cert.crt', 'x.credentials.json']) { fs.mkdirSync(path.dirname(path.join(o, n)), { recursive: true }); fs.writeFileSync(path.join(o, n), 'dados\n'); }
  gitOk(o, 'add', '-A', '-f'); gitOk(o, 'commit', '-q', '-m', 'extras', '--no-verify');
  const head = gitOk(o, 'rev-parse', 'HEAD').trim();
  const rr = C.copiarProjeto({ nome: 'lab-liz', caminho: o, tipo: 'padrao' }, path.join(tmp, 'destino-liz'), { agora });
  const arv = lerArvore(rr.pasta);
  for (const n of ['dump.sql', 'banco.sqlite', 'pacote.zip', 'cert.crt', 'x.credentials.json']) assert.ok(!arv.includes(n), n);
  assert.ok(!arv.some((n) => n.startsWith('.aws/')));
  assert.equal(rr.manifesto.origemCommit, head);
  assert.equal(rr.manifesto.foraTotal, rr.foraPorRegra.length + rr.foraPorSegredo.length);
  assert.match(C.textoDoResumoFinal(rr), /^Laboratório atualizado: \d+ arquivos de lab-liz; \d+ ficaram de fora por segurança \(veja o relatório\)\.$/);
});

await test('junção (e link) dentro do projeto apontando para FORA: o arquivo de fora não vai para a cópia e o relatório diz fora-do-projeto', () => {
  const o = criarProjetoDeMentira('proj-juncao');
  const fora = path.join(tmp, 'pasta-de-fora');
  fs.mkdirSync(fora, { recursive: true });
  fs.writeFileSync(path.join(fora, 'segredo.txt'), 'conteudo de fora do projeto\n');
  let criou = false;
  try { fs.symlinkSync(fora, path.join(o, 'ligacao'), 'junction'); criou = true; } catch { /* sem permissão: o teste de link abaixo cobre */ }
  fs.writeFileSync(path.join(o, 'ok.txt'), 'dentro\n');
  gitOk(o, 'add', '-A', '-f');
  gitOk(o, 'commit', '-q', '-m', 'com juncao', '--no-verify');
  const listados = C.listarArquivosDoProjeto(o);
  if (criou) assert.ok(listados.includes('ligacao/segredo.txt') || listados.includes('ligacao'), 'o git lista a junção (premissa do teste): ' + listados.filter((n) => n.startsWith('ligacao')).join(','));
  const r = C.copiarProjeto({ nome: 'lab-juncao', caminho: o, tipo: 'padrao' }, path.join(tmp, 'destino-juncao'), { agora: new Date('2026-11-30T15:00:00Z') });
  const arv = lerArvore(r.pasta);
  assert.ok(arv.includes('ok.txt'), 'o arquivo de dentro foi');
  assert.ok(!arv.some((n) => n.startsWith('ligacao')), 'nada da junção: ' + arv.filter((n) => n.startsWith('ligacao')).join(','));
  const conteudos = arv.map((n) => fs.readFileSync(path.join(r.pasta, ...n.split('/')), 'utf8')).join('\n');
  assert.ok(!conteudos.includes('conteudo de fora do projeto'));
  if (criou) {
    assert.ok(r.foraPorRegra.some((x) => x.motivo === 'fora-do-projeto' && x.arquivo.startsWith('ligacao')), JSON.stringify(r.foraPorRegra.filter((x) => x.arquivo.startsWith('ligacao'))));
    assert.ok(r.manifesto.excluidosPorRegra.porMotivo['fora-do-projeto'] >= 1, 'contado no relatório como as outras regras');
  }
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} testes passaram, 0 falharam`);
