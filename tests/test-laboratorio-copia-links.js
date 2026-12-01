// Laboratório da Yui, L0: a cópia NÃO segue junção nem link para fora do projeto (parecer da Liz; scripts/laboratorio/copiar-para-lab.mjs).
// Cada cenário termina com o arquivo de FORA excluído (motivo fora-do-projeto) e ausente da cópia: junção na raiz, junção em subpasta, junções encadeadas (fora e dentro do projeto),
// link simbólico de arquivo e caminho com "..", absoluto ou unidade vindo da listagem. Só pastas temporárias, repositórios git de mentira, sem rede.
// No Windows o link de ARQUIVO pode exigir privilégio: com EPERM o cenário é PULADO com mensagem clara (não falha). Junção não exige privilégio.
// Execução: npm run test:laboratoriocopialinks   (node tests/test-laboratorio-copia-links.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-lab-links-'));
process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); } catch { /* inofensivo */ } });
const C = await import('../scripts/laboratorio/copiar-para-lab.mjs');

let passed = 0;
const pulados = [];
const failures = [];
const test = async (name, fn) => {
  try {
    const r = await fn();
    if (r?.pulado) { pulados.push(`${name}: ${r.pulado}`); console.log(`  PULADO ${name}\n        ${r.pulado}`); return; }
    passed += 1; console.log(`  ok   ${name}`);
  } catch (err) {
    failures.push(name);
    console.log(`  FALHA ${name}\n        ${String(err?.stack ?? err).split(String.fromCharCode(10)).slice(0, 6).join(String.fromCharCode(10) + '        ')}`);
  }
};

const limpo = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
const git = (cwd, ...args) => { const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: limpo, windowsHide: true }); return { ok: r.status === 0, saida: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() }; };
const gitOk = (cwd, ...args) => { const r = git(cwd, ...args); assert.ok(r.ok, `git ${args.join(' ')}: ${r.saida}`); return r.saida; };
const w = (dir, rel, c) => { const f = path.join(dir, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, c); };
const NL = String.fromCharCode(10);
const AGORA = new Date('2026-11-30T15:00:00Z');

/** Um projeto git com um arquivo de dentro (ok.txt); `montar(dir)` cria o resto. */
function projeto(nome, montar) {
  const dir = path.join(tmp, 'origem', nome);
  fs.mkdirSync(dir, { recursive: true });
  gitOk(dir, 'init', '-q'); gitOk(dir, 'config', 'user.name', 'O'); gitOk(dir, 'config', 'user.email', 'o@exemplo.invalid'); gitOk(dir, 'config', 'core.autocrlf', 'false');
  w(dir, 'ok.txt', 'dentro' + NL);
  const extra = montar?.(dir);
  gitOk(dir, 'add', '-A', '-f'); gitOk(dir, 'commit', '-q', '-m', 'o', '--no-verify');
  return { dir, extra };
}
const arvore = (dir, rel = '') => {
  const out = [];
  for (const e of fs.readdirSync(path.join(dir, ...rel.split('/').filter(Boolean)), { withFileTypes: true })) {
    if (e.name === '.git' && !rel) continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...arvore(dir, r)); else out.push(r);
  }
  return out.sort();
};
const fora = (nome, arquivos) => { const d = path.join(tmp, 'fora', nome); for (const [k, v] of Object.entries(arquivos)) w(d, k, v); return d; };
const juncao = (alvo, link) => { fs.mkdirSync(path.dirname(link), { recursive: true }); fs.symlinkSync(alvo, link, 'junction'); };

/** Copia e confere: o de dentro foi, nada de fora, o arquivo de fora está no relatório como fora-do-projeto. */
function copiarEConferir(nome, dir, { marcas, esperados, opcoes = {} }) {
  const r = C.copiarProjeto({ nome, caminho: dir, tipo: 'padrao' }, path.join(tmp, 'destino'), { agora: AGORA, ...opcoes });
  const arv = arvore(r.pasta);
  assert.ok(arv.includes('ok.txt'), 'o arquivo de dentro foi copiado');
  const tudo = arv.map((n) => fs.readFileSync(path.join(r.pasta, ...n.split('/')), 'utf8')).join(NL);
  for (const m of marcas) assert.ok(!tudo.includes(m), `o conteúdo de fora "${m}" não pode estar na cópia`);
  for (const e of esperados) {
    assert.ok(!arv.includes(e), `${e} não pode estar na cópia`);
    assert.ok(r.foraPorRegra.some((x) => x.arquivo === e && x.motivo === 'fora-do-projeto'), `${e} deve estar no relatório como fora-do-projeto: ${JSON.stringify(r.foraPorRegra.slice(0, 8))}`);
  }
  assert.ok(r.manifesto.excluidosPorRegra.porMotivo['fora-do-projeto'] >= esperados.length, 'contado no manifesto como as outras regras');
  return r;
}

console.log('Laboratório da Yui (L0): a cópia não segue junção nem link para fora');

await test('1. junção direto na raiz do projeto, apontando para uma pasta de fora', () => {
  const f = fora('c1', { 'segredo1.txt': 'MARCA-FORA-1' + NL });
  const { dir } = projeto('c1', (d) => juncao(f, path.join(d, 'ligacao')));
  assert.ok(C.listarArquivosDoProjeto(dir).includes('ligacao/segredo1.txt'), 'premissa: o git lista o arquivo de fora');
  copiarEConferir('c1', dir, { marcas: ['MARCA-FORA-1'], esperados: ['ligacao/segredo1.txt'] });
});

await test('2. junção num subdiretório (src/lib/ext)', () => {
  const f = fora('c2', { 'segredo2.txt': 'MARCA-FORA-2' + NL, 'sub/mais.txt': 'MARCA-FORA-2b' + NL });
  const { dir } = projeto('c2', (d) => { w(d, 'src/lib/a.js', 'export const a = 1;' + NL); juncao(f, path.join(d, 'src', 'lib', 'ext')); });
  const r = copiarEConferir('c2', dir, { marcas: ['MARCA-FORA-2', 'MARCA-FORA-2b'], esperados: ['src/lib/ext/segredo2.txt', 'src/lib/ext/sub/mais.txt'] });
  assert.ok(arvore(r.pasta).includes('src/lib/a.js'), 'o arquivo de dentro da mesma pasta foi');
});

await test('3a. junção encadeada: A -> pasta X de fora, que tem a junção B -> pasta Y', () => {
  const y = fora('c3-y', { 'segredo3.txt': 'MARCA-FORA-3' + NL });
  const x = fora('c3-x', { 'x.txt': 'MARCA-FORA-3x' + NL });
  juncao(y, path.join(x, 'inner'));
  const { dir } = projeto('c3a', (d) => juncao(x, path.join(d, 'cadeia')));
  copiarEConferir('c3a', dir, { marcas: ['MARCA-FORA-3', 'MARCA-FORA-3x'], esperados: ['cadeia/x.txt', 'cadeia/inner/segredo3.txt'] });
});

await test('3b. junção do projeto que aponta para outra junção do projeto que sai', () => {
  const f = fora('c3b', { 'segredo4.txt': 'MARCA-FORA-4' + NL });
  const { dir } = projeto('c3b', (d) => { juncao(f, path.join(d, 'saida')); juncao(path.join(d, 'saida'), path.join(d, 'entra')); });
  copiarEConferir('c3b', dir, { marcas: ['MARCA-FORA-4'], esperados: ['saida/segredo4.txt', 'entra/segredo4.txt'] });
});

await test('4. link simbólico de ARQUIVO para um arquivo externo (EPERM no Windows = pulado)', () => {
  const alvoDir = fora('c4', { 'externo.txt': 'MARCA-FORA-5' + NL });
  const alvo = path.join(alvoDir, 'externo.txt');
  let projetoCriado;
  try {
    projetoCriado = projeto('c4', (d) => fs.symlinkSync(alvo, path.join(d, 'elo.txt'), 'file'));
  } catch (err) {
    if (err?.code === 'EPERM' || err?.code === 'EACCES' || err?.code === 'ENOSYS') return { pulado: `sem privilégio para criar link simbólico de arquivo (${err.code}); o Windows exige o modo desenvolvedor ou administrador` };
    throw err;
  }
  const r = C.copiarProjeto({ nome: 'c4', caminho: projetoCriado.dir, tipo: 'padrao' }, path.join(tmp, 'destino'), { agora: AGORA });
  const arv = arvore(r.pasta);
  const tudo = arv.map((n) => fs.readFileSync(path.join(r.pasta, ...n.split('/')), 'utf8')).join(NL);
  assert.ok(arv.includes('ok.txt')); assert.ok(!tudo.includes('MARCA-FORA-5'), 'o conteúdo do arquivo externo não está na cópia');
  const e = r.foraPorRegra.find((x) => x.arquivo === 'elo.txt');
  // se o git listou o link: fora do projeto; se guardou só o texto do alvo (core.symlinks=false), o arquivo copiado nem é o externo
  if (e) assert.equal(e.motivo, 'fora-do-projeto', JSON.stringify(e));
  else assert.ok(!arv.includes('elo.txt') || !fs.readFileSync(path.join(r.pasta, 'elo.txt'), 'utf8').includes('MARCA-FORA-5'));
});

await test('5. caminho com "..", absoluto ou unidade vindo da listagem: a função de checagem e a cópia (listagem injetada) excluem', () => {
  const f = fora('c5', { 'fora.txt': 'MARCA-FORA-6' + NL, 'a.txt': 'MARCA-FORA-6a' + NL });
  const abs = path.join(f, 'fora.txt');
  const maus = ['../fora.txt', 'a/../../fora.txt', abs, abs.split(path.sep).join('/'), '/etc/passwd', 'C:/Windows/win.ini', 'C:' + String.fromCharCode(92) + 'x.txt', String.fromCharCode(92) + '..' + String.fromCharCode(92) + 'x', '//servidor/pasta/x', 'a/b/../../../x'];
  for (const m of maus) assert.equal(C.caminhoEscapaDoProjeto(m), true, m);
  for (const b of ['ok.txt', 'src/a.js', 'a..b/c.txt', '.gitignore', 'a/b/c.d.e']) assert.equal(C.caminhoEscapaDoProjeto(b), false, b);
  const { dir } = projeto('c5');
  const r = copiarEConferir('c5', dir, { marcas: ['MARCA-FORA-6', 'MARCA-FORA-6a'], esperados: maus.map((m) => m.slice(0, 200)), opcoes: { listarArquivos: () => ['ok.txt', ...maus] } });
  assert.deepEqual(arvore(r.pasta), ['lab-manifesto.json', 'ok.txt'].sort(), 'só o arquivo de dentro (e o manifesto)');
  assert.equal(r.manifesto.excluidosPorRegra.porMotivo['fora-do-projeto'], maus.length);
});

console.log(`${NL}${passed} cenários passaram, ${failures.length} falharam, ${pulados.length} pulado(s)`);
for (const p of pulados) console.log(`  pulado: ${p}`);
if (failures.length) { console.log(`Falhas: ${failures.join(' | ')}`); process.exitCode = 1; }
