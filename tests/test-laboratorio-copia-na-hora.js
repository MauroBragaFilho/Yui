// Laboratório da Yui, "cópia na hora" (PR A do plano docs/fases/PLANO_LABORATORIO_NA_HORA_2026-12-14.md): receberCopia e removerCopia no laboratório e na fila, as rotas
// /v1/desktop/lab/copias, o gestor (modo fixo ou temporário, limites) e a limpeza automática. O lado do Desktop (PR B) não está aqui.
// Grupos: [1] a lista e os caminhos | [2] receber pela fila (worker de verdade em processo, git de verdade em pasta temporária) | [3] nunca grava fora da raiz | [4] interrupção e recuperação |
//         [5] remover | [6] gestor, limites e limpeza | [7] rotas do Desktop (desligadas = 404) | [8] matriz, agendador e esquema da fila
// Tudo em pastas temporárias, sem rede. Os segredos de mentira são montados em tempo de execução (não disparam a varredura de segredos do GitHub).
// Execução: npm run test:laboratoriocopianahora   (node tests/test-laboratorio-copia-na-hora.js)
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  criarLerSddlFalso, criarRelogio, git_do_pc_existe, gitPCOk, imp, montarAmbiente, retrato, sha256,
} from './lab-worker-ambiente.js';

process.env.NODE_ENV = 'test';
const tmpAudit = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-copia-na-hora-audit-'));
const AUDIT = path.join(tmpAudit, 'audit.jsonl');
process.env.YUI_AUDIT_FILE = AUDIT;
process.env.LOG_LEVEL = 'error';
process.on('exit', () => { try { fs.rmSync(tmpAudit, { recursive: true, force: true }); } catch { /* inofensivo */ } });
let passed = 0;
const failures = [];
const test = async (name, fn) => {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (err) {
    failures.push(name);
    console.log(`  FALHA ${name}\n        ${String(err?.stack ?? err).split('\n').slice(0, 7).join('\n        ')}`);
  }
};
const section = (t) => console.log(`\n${t}`);

if (!git_do_pc_existe()) {
  console.log('PULADO (tudo): o git do PC (C:\\Program Files\\Git\\mingw64\\bin) não existe; o teste copia git.exe e as 4 DLLs dele.');
  process.exit(0);
}

const W = await imp('src/core/laboratorio/worker.js');
const C = await imp('src/core/laboratorio/clienteWorker.js');
const F = await imp('src/core/laboratorio/fila.js');
const N = await imp('src/core/laboratorio/copiaNaHora.js');
const G = await imp('src/core/laboratorio/copias.js');
const AG = await imp('src/core/laboratorio/agenda.js');
const FT = await imp('src/core/laboratorio/ferramentas.js');
const L = await imp('src/core/laboratorio/servico.js');
const { despacharRotaDesktop } = await imp('src/core/desktop/rotas.js');
const { MATRIX } = await imp('src/core/security/permissionMatrix.js');
const { actionForRoute } = await imp('src/core/security/routeGuard.js');
const AP = await imp('src/core/api/acessoPublico.js');
const { logger } = await imp('src/utils/logger.js');
for (const level of ['info', 'warn', 'error', 'debug']) logger[level] = () => {};

// ───────────────────────── apoio ─────────────────────────
const ambientes = [];
const novoAmbiente = (o) => { const a = montarAmbiente(o); ambientes.push(a); return a; };
process.on('exit', () => { for (const a of ambientes) a.limpar(); });
const relogio = criarRelogio();
const configDe = (amb) => W.normalizarConfiguracao(amb.configObj);
const clienteDe = (amb, o = {}) => C.criarClienteWorker({ env: { DATABASE_DIR: amb.db }, config: configDe(amb), lerSddl: criarLerSddlFalso(amb.sids), agora: relogio.agora, prazoMs: 20_000, intervaloMs: 10, ...o });
async function subirWorker(amb, { comecar = true } = {}) {
  const w = W.criarWorker({ config: configDe(amb), lerSddl: criarLerSddlFalso(amb.sids), agora: relogio.agora, log: () => {} });
  const ini = await w.iniciar();
  if (comecar) w.comecar();
  return { w, ini };
}
const rejeita = (p, re) => assert.rejects(p, (e) => { assert.match(String(e.message), re); assert.equal(e.expor, true, `expor: ${e.message}`); return true; });
const sha = (b) => sha256(Buffer.from(b));
const ehLixoOuEstagio = (n) => n.startsWith(N.PREFIXO_ESTAGIO) || n.startsWith(N.PREFIXO_LIXO);
const sobrasNaRaiz = (amb) => fs.readdirSync(amb.raiz).filter(ehLixoOuEstagio);
/** Monta a lista e as partes de um conjunto de arquivos { rel: texto|Buffer }. */
function paraEnvio(mapa) {
  const lista = [];
  const partes = [];
  for (const [caminho, c] of Object.entries(mapa)) {
    const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
    lista.push({ caminho, tamanho: buf.length, sha256: sha256(buf) });
    for (let i = 0; i * N.TAMANHO_DA_PARTE < buf.length; i += 1) {
      const pedaco = buf.subarray(i * N.TAMANHO_DA_PARTE, (i + 1) * N.TAMANHO_DA_PARTE);
      partes.push({ caminho, indice: i, sha256: sha256(pedaco), dados: pedaco.toString('base64') });
    }
  }
  return { lista, partes };
}
const lotes = (partes, n = 50) => { const out = []; for (let i = 0; i < partes.length; i += n) out.push(partes.slice(i, i + n)); return out; };
/** abrir, partes e fechar numa chamada só. */
async function enviar(servico, projeto, mapa, { abrir = {}, aposAbrir = null } = {}) {
  const { lista, partes } = paraEnvio(mapa);
  await servico.receberCopia({ fase: 'abrir', projeto, arquivos: lista, origemCommit: 'b'.repeat(40), titulo: `Projeto ${projeto}`, foraTotal: 2, ...abrir });
  if (aposAbrir) await aposAbrir();
  for (const lote of lotes(partes)) await servico.receberCopia({ fase: 'parte', projeto, lote });
  return servico.receberCopia({ fase: 'fechar', projeto });
}
const BASE = { 'README.md': '# novo\n', 'src/app.js': "export const soma = (a, b) => a + b;\n", 'src/util/lib.js': 'export const x = 1;\n', 'docs/vazio.txt': '' };
const lerCopia = (amb, projeto, rel) => fs.readFileSync(path.join(amb.raiz, projeto, ...rel.split('/')), 'utf8');
const segredoDeMentira = () => `ghp_${'aB3dE5gH7jK9mN1pQ3sT5vW7yZ'.repeat(2).slice(0, 36)}`; // formato de token do GitHub, montado em tempo de execução
const vazioDeProposta = (projeto, extra = {}) => ({ projeto, titulo: 't', problema: 'p', motivo: 'm', riscos: 'r', comoTestar: 'c', diff: 'diff --git a/x b/x\n', arquivos: ['M x'], base: null, origem: '', sensivel: false, ...extra });

console.log('Cópia na hora do laboratório (PR A)');

// ════════════════════════ [1] a lista e os caminhos ════════════════════════
section('[1] a lista de arquivos: caminhos estritos, limites e nomes proibidos');
{
  const um = (caminho, extra = {}) => [{ caminho, tamanho: 3, sha256: 'a'.repeat(64), ...extra }];
  const recusa = (lista, re, o) => { const r = N.conferirListaDeArquivos(lista, o); assert.equal(r.ok, false, JSON.stringify(lista).slice(0, 120)); assert.match(r.erro, re); };

  await test('[1] aceita uma lista normal e devolve o total de bytes', () => {
    const { lista } = paraEnvio(BASE);
    const r = N.conferirListaDeArquivos(lista);
    assert.equal(r.ok, true); assert.equal(r.arquivos.length, 4); assert.equal(r.bytes, lista.reduce((s, a) => s + a.tamanho, 0));
  });

  await test('[1] recusa "..", caminho absoluto, ":", unidade, rede, barra invertida e nome reservado do Windows', () => {
    for (const c of ['../fora.txt', 'src/../../fora.txt', '..', 'a/..', '/etc/passwd', '\\\\servidor\\x', 'C:/x.txt', 'C:x.txt', 'a:b.txt', 'src/a.js:fluxo', 'src\\app.js']) {
      const r = N.conferirListaDeArquivos(um(c));
      assert.equal(r.ok, false, c);
    }
    for (const c of ['con.txt', 'src/NUL', 'aux.js', 'COM1.log', 'lpt3', 'src/prn.md']) recusa(um(c), /reservado/);
    for (const c of ['a/./b.txt', 'a//b.txt', './a.txt', 'a/b/', 'a. ', 'a/b.', 'src/ARQUIV~1.TXT']) assert.equal(N.conferirListaDeArquivos(um(c)).ok, false, c);
  });

  await test('[1] recusa .git, nome sensível, o manifesto do laboratório, mídia e regra da cópia', () => {
    for (const c of ['.git/config', 'sub/.git/HEAD', '.GIT/x', '.env', 'src/.env.local', 'chave.pem', 'a/credentials.json', 'meu-token.txt', 'secret.js', 'dump.sql', 'x/.ssh/id_rsa']) assert.equal(N.conferirListaDeArquivos(um(c)).ok, false, c);
    recusa(um('lab-manifesto.json'), /manifesto/); recusa(um('LAB-MANIFESTO.json'), /manifesto/);
    recusa(um('video.mp4'), /mídia|grande/); recusa(um('node_modules/x/index.js'), /sempre de fora/); recusa(um('dist/app.js'), /sempre de fora/);
    assert.equal(N.conferirListaDeArquivos(um('secrets/x.txt'), { projeto: 'yui' }).ok, false, 'pastas da raiz da Yui');
    assert.equal(N.conferirListaDeArquivos(um('secrets/x.txt'), { projeto: 'outro' }).ok, true);
  });

  await test('[1] recusa sha256 inválido, tamanho inválido, chaves a mais, repetido (sem diferenciar maiúsculas) e arquivo que é pasta', () => {
    for (const s of ['A'.repeat(64), 'a'.repeat(63), 'g'.repeat(64), 5, null]) assert.equal(N.conferirListaDeArquivos(um('a.txt', { sha256: s })).ok, false);
    for (const t of [-1, 1.5, '3', 6 * 1024 * 1024]) assert.equal(N.conferirListaDeArquivos(um('a.txt', { tamanho: t })).ok, false);
    assert.equal(N.conferirListaDeArquivos([{ caminho: 'a.txt', tamanho: 1, sha256: 'a'.repeat(64), extra: 1 }]).ok, false);
    assert.equal(N.conferirListaDeArquivos([{ caminho: 'a.txt', tamanho: 1 }]).ok, false);
    recusa([...um('src/A.js'), ...um('src/a.js')], /duas vezes/);
    recusa([...um('src'), ...um('src/a.js')], /arquivo e pasta/);
    assert.equal(N.conferirListaDeArquivos('texto').ok, false); assert.equal(N.conferirListaDeArquivos([]).ok, false); assert.equal(N.conferirListaDeArquivos([null]).ok, false);
  });

  await test('[1] limites: 5.000 arquivos, 5 MB por arquivo e o teto de bytes da cópia (100 MB por padrão)', () => {
    const muitos = Array.from({ length: N.MAX_ARQUIVOS + 1 }, (_, i) => ({ caminho: `f/${i}.txt`, tamanho: 1, sha256: 'a'.repeat(64) }));
    recusa(muitos, /arquivos demais/);
    assert.equal(N.conferirListaDeArquivos(muitos.slice(0, N.MAX_ARQUIVOS)).ok, true);
    const grandes = Array.from({ length: 21 }, (_, i) => ({ caminho: `g/${i}.txt`, tamanho: 5 * 1024 * 1024, sha256: 'a'.repeat(64) }));
    recusa(grandes, /limite de 100 MB/);
    assert.equal(N.conferirListaDeArquivos(grandes.slice(0, 20)).ok, true);
    assert.equal(N.limiteDeBytes(undefined), 100 * 1024 * 1024); assert.equal(N.limiteDeBytes(1), 1024 * 1024); assert.equal(N.limiteDeBytes(10 ** 12), 500 * 1024 * 1024);
    assert.deepEqual(G.limitesDeCopia({}), { maxMB: 100, temporarias: 3, dias: 7 });
    assert.deepEqual(G.limitesDeCopia({ YUI_LAB_COPIA_MAX_MB: '9999', YUI_LAB_COPIAS_TEMPORARIAS_MAX: '0', YUI_LAB_LIMPEZA_DIAS: 'x' }), { maxMB: 500, temporarias: 1, dias: 7 });
    assert.equal(G.copiaNaHoraLigada({}), false); assert.equal(G.limpezaLigada({}), false);
    assert.equal(G.copiaNaHoraLigada({ YUI_LAB_COPIA_NA_HORA: 'true' }), true); assert.equal(G.limpezaLigada({ YUI_LAB_LIMPEZA: 'false' }), false);
  });
}

// ════════════════════════ [2] receber pela fila ════════════════════════
section('[2] receberCopia pela fila: cliente -> pedidos -> worker -> estágio -> git novo -> rename');
const amb = novoAmbiente({ projetos: ['demo'] });
const { w } = await subirWorker(amb);
const cli = clienteDe(amb);
{
  await test('[2] abrir, partes e fechar: a cópia aparece, com git novo e UM commit de base, manifesto válido e nada sobrando na raiz', async () => {
    const r = await enviar(cli, 'novo', BASE);
    assert.equal(r.fase, 'fechar'); assert.equal(r.arquivos, 4); assert.deepEqual(r.foraPorSegredo, []);
    assert.equal(r.hashDaLista, sha(Object.keys(BASE).sort().join('\n')));
    assert.ok((await cli.projetos()).includes('novo'));
    assert.equal(lerCopia(amb, 'novo', 'src/app.js'), BASE['src/app.js']);
    assert.equal(lerCopia(amb, 'novo', 'docs/vazio.txt'), '');
    const pasta = path.join(amb.raiz, 'novo');
    assert.equal(gitPCOk(pasta, 'rev-list', '--count', 'HEAD'), '1');
    assert.equal(gitPCOk(pasta, 'status', '--porcelain'), '', 'a base cobre tudo (o manifesto também)');
    assert.match(gitPCOk(pasta, 'log', '-1', '--format=%s'), /^base do laboratório \d{4}-\d{2}-\d{2}$/);
    assert.ok(!/worktree|remote|filter|hooksPath/i.test(fs.readFileSync(path.join(pasta, '.git', 'config'), 'utf8')), 'o git da cópia é só o do laboratório');
    const m = JSON.parse(fs.readFileSync(path.join(pasta, 'lab-manifesto.json'), 'utf8'));
    assert.equal(m.versao, 1); assert.equal(m.projeto, 'novo'); assert.equal(m.arquivosCopiados, 4); assert.equal(m.origemCommit, 'b'.repeat(40)); assert.equal(m.foraTotal, 2); assert.equal(m.hashDaLista, r.hashDaLista);
    assert.ok(L.lerManifestoValido(pasta, 'novo'), 'o manifesto é válido para o laboratório');
    const c = (await cli.copias()).find((x) => x.nome === 'novo');
    assert.equal(c.arquivosCopiados, 4); assert.equal(c.foraTotal, 2); assert.equal(c.hashDaLista, r.hashDaLista);
    assert.deepEqual(sobrasNaRaiz(amb), [], 'nenhum estágio nem lixo ficou na raiz');
    assert.deepEqual(fs.readdirSync(path.join(amb.estado, 'estagios')), [], 'o estado do envio foi apagado');
    assert.equal(await cli.listar('novo', 'src').then((t) => /app\.js/.test(t)), true, 'o laboratório lê a cópia nova');
  });

  await test('[2] arquivo de mais de uma parte (4,5 MB = 2 partes) chega inteiro e com o sha256 certo', async () => {
    const grande = crypto.randomBytes(4_500_000);
    const alvo = { 'dados/grande.bin': grande, 'a.txt': 'oi\n' };
    await enviar(cli, 'grande', alvo);
    assert.equal(sha256(fs.readFileSync(path.join(amb.raiz, 'grande', 'dados', 'grande.bin'))), sha256(grande));
    assert.equal(paraEnvio(alvo).partes.filter((p) => p.caminho === 'dados/grande.bin').length, 2);
  });

  await test('[2] recusa a parte com sha256 errado (corrompida), fora de ordem, repetida com outro conteúdo, de arquivo fora da lista, de tamanho errado e base64 inválido', async () => {
    const { lista, partes } = paraEnvio({ 'a.txt': 'aaaa\n', 'b.txt': 'bbbb\n', 'g.bin': crypto.randomBytes(4_000_000) });
    await cli.receberCopia({ fase: 'abrir', projeto: 'recusas', arquivos: lista });
    const doA = partes.find((p) => p.caminho === 'a.txt');
    await rejeita(cli.receberCopia({ fase: 'parte', projeto: 'recusas', lote: [{ ...doA, sha256: 'f'.repeat(64) }] }), /sha256 da parte não confere/);
    await rejeita(cli.receberCopia({ fase: 'parte', projeto: 'recusas', lote: [{ ...doA, caminho: 'c.txt' }] }), /não está na lista/);
    await rejeita(cli.receberCopia({ fase: 'parte', projeto: 'recusas', lote: [{ ...doA, caminho: '../a.txt' }] }), /não está na lista/);
    await rejeita(cli.receberCopia({ fase: 'parte', projeto: 'recusas', lote: [{ ...doA, dados: Buffer.from('curt').toString('base64'), sha256: sha('curt') }] }), /tamanho diferente/);
    await rejeita(cli.receberCopia({ fase: 'parte', projeto: 'recusas', lote: [{ ...doA, dados: 'isto não é base64!!' }] }), /base64/);
    const g1 = partes.find((p) => p.caminho === 'g.bin' && p.indice === 1);
    await rejeita(cli.receberCopia({ fase: 'parte', projeto: 'recusas', lote: [g1] }), /fora de ordem/);
    await rejeita(cli.receberCopia({ fase: 'parte', projeto: 'recusas', lote: [{ ...doA, indice: 3 }] }), /parte inválido/);
    const ok = await cli.receberCopia({ fase: 'parte', projeto: 'recusas', lote: [doA] });
    assert.equal(ok.recebidas, 1);
    // a mesma parte de novo (repetição depois de um timeout) é aceita; com outro conteúdo, não (o sha256 dela já não bate com o dado)
    assert.equal((await cli.receberCopia({ fase: 'parte', projeto: 'recusas', lote: [doA] })).recebidas, 1);
    const outro = Buffer.from('xxxx\n');
    await rejeita(cli.receberCopia({ fase: 'parte', projeto: 'recusas', lote: [{ ...doA, dados: outro.toString('base64'), sha256: sha256(outro) }] }), /outro conteúdo/);
    // o fechar sem tudo recebido não troca nada
    await rejeita(cli.receberCopia({ fase: 'fechar', projeto: 'recusas' }), /Falta parte/);
    assert.ok(!(await cli.projetos()).includes('recusas'), 'nada virou projeto');
    // o lote guarda o que veio antes do erro
    const rec = await cli.receberCopia({ fase: 'parte', projeto: 'recusas', lote: [partes.find((p) => p.caminho === 'b.txt')] });
    assert.equal(rec.recebidas, 1);
    relogio.avancar(3 * 60 * 60_000); await w.varrer(); // o envio incompleto vence e sai
    assert.deepEqual(sobrasNaRaiz(amb), []);
  });

  await test('[2] o fechar com o sha256 do ARQUIVO diferente da lista NÃO troca nada: a cópia antiga continua e o arquivo pode ser reenviado', async () => {
    const velho = retrato(path.join(amb.raiz, 'novo'));
    const mentira = { 'README.md': '# trocado\n', 'src/app.js': 'export const a = 1;\n' };
    const { lista, partes } = paraEnvio(mentira);
    lista[0] = { ...lista[0], sha256: sha('outra coisa') }; // a lista diz um hash que os dados não têm
    await cli.receberCopia({ fase: 'abrir', projeto: 'novo', arquivos: lista });
    for (const lote of lotes(partes)) await cli.receberCopia({ fase: 'parte', projeto: 'novo', lote });
    await rejeita(cli.receberCopia({ fase: 'fechar', projeto: 'novo' }), /sha256 de um arquivo não bate.*Nada foi trocado/);
    assert.deepEqual(retrato(path.join(amb.raiz, 'novo')), velho, 'a cópia antiga está intacta');
    assert.equal(lerCopia(amb, 'novo', 'README.md'), BASE['README.md']);
    // sem o estágio reaproveitado: um envio novo (abrir de novo) com a lista certa troca a cópia
    const r = await enviar(cli, 'novo', mentira);
    assert.equal(r.arquivos, 2); assert.equal(lerCopia(amb, 'novo', 'README.md'), '# trocado\n');
    assert.ok(!fs.existsSync(path.join(amb.raiz, 'novo', 'docs')), 'a cópia nova substituiu a antiga por inteiro');
    assert.deepEqual(sobrasNaRaiz(amb), []);
  });

  await test('[2] os limites chegam ao worker: cópia acima do teto de bytes é recusada no abrir e não cria estágio', async () => {
    const { lista } = paraEnvio({ 'a.bin': crypto.randomBytes(2 * 1024 * 1024), 'b.bin': crypto.randomBytes(2 * 1024 * 1024) });
    await rejeita(cli.receberCopia({ fase: 'abrir', projeto: 'estouro', arquivos: lista, maxBytes: 3 * 1024 * 1024 }), /limite de 3 MB/);
    assert.deepEqual(sobrasNaRaiz(amb), []);
    await rejeita(cli.receberCopia({ fase: 'abrir', projeto: 'estouro', arquivos: [{ caminho: '../x', tamanho: 1, sha256: 'a'.repeat(64) }] }), /\.\./);
    await rejeita(cli.receberCopia({ fase: 'abrir', projeto: 'estouro', arquivos: lista, origemCommit: 'xyz' }), /Pedido inválido|commit/);
    await rejeita(cli.receberCopia({ fase: 'parte', projeto: 'estouro', lote: [] }), /Pedido inválido|lote|envio aberto/);
    await rejeita(cli.receberCopia({ fase: 'fechar', projeto: 'sem-abrir' }), /Não há envio aberto/);
    await rejeita(cli.receberCopia({ fase: 'outra', projeto: 'x' }), /desconhecida/);
    await rejeita(cli.receberCopia({ fase: 'abrir', projeto: 'Nome Ruim', arquivos: lista }), /Projeto inválido|Pedido inválido/);
  });

  await test('[2] a segunda passada do detector de segredos: o arquivo com segredo fica FORA da cópia (e é contado), o resto entra', async () => {
    const r = await enviar(cli, 'comsegredo', { 'src/ok.js': 'export const ok = 1;\n', 'src/chave.js': `export const k = '${segredoDeMentira()}';\n`, 'cfg/app.json': '{ "senha": "valor-secreto-aqui-123" }\n' });
    assert.equal(r.arquivos, 1);
    assert.deepEqual(r.foraPorSegredo.map((x) => x.arquivo).sort(), ['cfg/app.json', 'src/chave.js']);
    assert.ok(r.foraPorSegredo.every((x) => x.tipos.length >= 1));
    assert.ok(!JSON.stringify(r).includes(segredoDeMentira()) && !JSON.stringify(r).includes('valor-secreto'), 'a resposta nunca leva o valor');
    assert.ok(!fs.existsSync(path.join(amb.raiz, 'comsegredo', 'src', 'chave.js')));
    assert.ok(fs.existsSync(path.join(amb.raiz, 'comsegredo', 'src', 'ok.js')));
    const m = JSON.parse(fs.readFileSync(path.join(amb.raiz, 'comsegredo', 'lab-manifesto.json'), 'utf8'));
    assert.equal(m.excluidosPorSegredo, 2); assert.equal(m.arquivosCopiados, 1); assert.equal(m.foraTotal, 4);
    assert.ok(!gitPCOk(path.join(amb.raiz, 'comsegredo'), 'ls-files').includes('chave.js'), 'nem no git');
    await rejeita(enviar(cli, 'so-segredo', { 'a.js': `export const k = '${segredoDeMentira()}';\n` }), /nenhum arquivo/);
    assert.ok(!(await cli.projetos()).includes('so-segredo')); assert.deepEqual(sobrasNaRaiz(amb), []);
  });

  await test('[2] um envio incompleto (sem parte nova por 2 horas) é apagado e a cópia antiga continua valendo', async () => {
    const antes = retrato(path.join(amb.raiz, 'novo'));
    const { lista, partes } = paraEnvio({ 'x.txt': 'xxxx\n', 'y.txt': 'yyyy\n' });
    await cli.receberCopia({ fase: 'abrir', projeto: 'novo', arquivos: lista });
    await cli.receberCopia({ fase: 'parte', projeto: 'novo', lote: [partes[0]] });
    assert.ok(fs.existsSync(path.join(amb.raiz, `${N.PREFIXO_ESTAGIO}novo`)));
    relogio.avancar(60 * 60_000); await w.varrer();
    assert.ok(fs.existsSync(path.join(amb.raiz, `${N.PREFIXO_ESTAGIO}novo`)), 'com 1 hora ainda vale');
    await cli.receberCopia({ fase: 'parte', projeto: 'novo', lote: [partes[1]] }); // uma parte nova renova o prazo
    relogio.avancar(90 * 60_000); await w.varrer();
    assert.ok(fs.existsSync(path.join(amb.raiz, `${N.PREFIXO_ESTAGIO}novo`)), '1h30 depois da última parte ainda vale');
    relogio.avancar(31 * 60_000); await w.varrer();
    assert.deepEqual(sobrasNaRaiz(amb), [], 'passou de 2 horas sem parte: o estágio saiu');
    assert.deepEqual(fs.readdirSync(path.join(amb.estado, 'estagios')), []);
    assert.deepEqual(retrato(path.join(amb.raiz, 'novo')), antes, 'a cópia antiga não foi tocada');
    await rejeita(cli.receberCopia({ fase: 'fechar', projeto: 'novo' }), /Não há envio aberto/);
  });

  await test('[2] até 4 envios abertos ao mesmo tempo no worker; o de um projeto já aberto é substituído', async () => {
    const { lista } = paraEnvio({ 'a.txt': 'a\n' });
    for (const n of ['e1', 'e2', 'e3', 'e4']) await cli.receberCopia({ fase: 'abrir', projeto: n, arquivos: lista });
    await rejeita(cli.receberCopia({ fase: 'abrir', projeto: 'e5', arquivos: lista }), /envios demais/);
    await cli.receberCopia({ fase: 'abrir', projeto: 'e1', arquivos: lista }); // o mesmo projeto: substitui
    relogio.avancar(3 * 60 * 60_000); await w.varrer();
    assert.deepEqual(sobrasNaRaiz(amb), []);
  });
}

// ════════════════════════ [3] nunca grava fora da raiz ════════════════════════
section('[3] receberCopia nunca grava fora da raiz do laboratório e removerCopia nunca apaga fora dela nem segue junção');
{
  const antesFora = () => retrato(amb.fora);
  const marca = (rel = 'intocado.txt') => { fs.writeFileSync(path.join(amb.fora, rel), 'não mexa\n'); return antesFora(); };

  await test('[3] caminhos hostis no abrir não deixam nada para trás, dentro nem fora da raiz', async () => {
    const referencia = marca();
    const fora = path.relative(amb.raiz, path.join(amb.fora, 'invadido.txt')).replace(/\\/g, '/');
    for (const c of [fora, '../fora-do-lab/invadido.txt', '..\\fora-do-lab\\invadido.txt', `${amb.fora.replace(/\\/g, '/')}/invadido.txt`, 'C:/Windows/x.txt', 'a/../../fora-do-lab/x', '.git/hooks/pre-commit', 'src/.git/config', 'lab-manifesto.json']) {
      await assert.rejects(cli.receberCopia({ fase: 'abrir', projeto: 'hostil', arquivos: [{ caminho: c, tamanho: 1, sha256: 'a'.repeat(64) }] }), /./, c);
    }
    assert.deepEqual(antesFora(), referencia, 'nada apareceu fora da raiz'); assert.deepEqual(sobrasNaRaiz(amb), []);
    assert.ok(!fs.existsSync(path.join(amb.tmp, 'invadido.txt')));
  });

  await test('[3] um link ou junção no lugar de uma pasta do estágio: a parte é recusada, nada é gravado fora e o fechar descarta o estágio', async () => {
    const referencia = marca();
    const { lista, partes } = paraEnvio({ 'sub/a.txt': 'aaaa\n', 'sub/b.txt': 'bbbb\n', 'c.txt': 'cccc\n' });
    await cli.receberCopia({ fase: 'abrir', projeto: 'trocado', arquivos: lista });
    await cli.receberCopia({ fase: 'parte', projeto: 'trocado', lote: [partes[0], partes[2]] }); // cria sub/ e c.txt
    const estagio = path.join(amb.raiz, `${N.PREFIXO_ESTAGIO}trocado`);
    fs.rmSync(path.join(estagio, 'sub'), { recursive: true, force: true });
    fs.symlinkSync(amb.fora, path.join(estagio, 'sub'), 'junction'); // o estágio ganha uma junção para fora
    await rejeita(cli.receberCopia({ fase: 'parte', projeto: 'trocado', lote: [partes[1]] }), /link/);
    assert.deepEqual(antesFora(), referencia, 'a junção não foi seguida');
    await rejeita(cli.receberCopia({ fase: 'fechar', projeto: 'trocado' }), /link e foi descartado/);
    assert.deepEqual(antesFora(), referencia, 'apagar o estágio não seguiu a junção');
    assert.deepEqual(sobrasNaRaiz(amb), []); assert.ok(!(await cli.projetos()).includes('trocado'));
  });

  await test('[3] removerCopia recusa o nome com caminho, a pasta que é junção, a pasta sem manifesto e o link dentro da cópia; nada fora da raiz é apagado', async () => {
    const referencia = marca('alvo-da-junção.txt');
    fs.writeFileSync(path.join(amb.fora, 'lab-manifesto.json'), JSON.stringify({ versao: 1, projeto: 'atalho', hashDaLista: 'a'.repeat(64) }));
    const referenciaComManifesto = antesFora();
    for (const nome of ['..', '../fora-do-lab', 'a/b', '', 'Demo', '.git', `${amb.fora}`]) await assert.rejects(cli.removerCopia(nome), /Projeto inválido/, nome);
    // 1) a pasta do projeto é uma junção para fora (com um manifesto "válido" lá dentro)
    fs.symlinkSync(amb.fora, path.join(amb.raiz, 'atalho'), 'junction');
    await rejeita(cli.removerCopia('atalho'), /não encontrado/);
    assert.deepEqual(antesFora(), referenciaComManifesto, 'o conteúdo de fora está intacto');
    fs.rmdirSync(path.join(amb.raiz, 'atalho')); // desliga só a junção
    // 2) pasta que não é cópia (sem manifesto)
    fs.mkdirSync(path.join(amb.raiz, 'semmanifesto')); fs.writeFileSync(path.join(amb.raiz, 'semmanifesto', 'a.txt'), 'x');
    await rejeita(cli.removerCopia('semmanifesto'), /sem manifesto válido/);
    assert.ok(fs.existsSync(path.join(amb.raiz, 'semmanifesto', 'a.txt')));
    fs.rmSync(path.join(amb.raiz, 'semmanifesto'), { recursive: true });
    // 3) junção DENTRO de uma cópia verdadeira
    amb.criarProjeto('comlink');
    fs.symlinkSync(amb.fora, path.join(amb.raiz, 'comlink', 'docs', 'atalho'), 'junction');
    await rejeita(cli.removerCopia('comlink'), /link ou junção/);
    assert.ok(fs.existsSync(path.join(amb.raiz, 'comlink', 'src', 'app.js')), 'a cópia continua inteira');
    assert.deepEqual(antesFora(), referenciaComManifesto);
    fs.rmdirSync(path.join(amb.raiz, 'comlink', 'docs', 'atalho'));
    assert.ok(referencia['alvo-da-junção.txt']);
  });

  await test('[3] removerCopia apaga a cópia inteira (inclusive o .git somente leitura) e só ela; fora da raiz nada muda', async () => {
    const referencia = antesFora();
    amb.criarProjeto('descartavel');
    amb.criarProjeto('vizinho');
    const vizinho = retrato(path.join(amb.raiz, 'vizinho'));
    const r = await cli.removerCopia('descartavel');
    assert.deepEqual(r, { removida: true });
    assert.ok(!fs.existsSync(path.join(amb.raiz, 'descartavel')));
    assert.deepEqual(sobrasNaRaiz(amb), [], 'o lixo interno também foi apagado');
    assert.deepEqual(retrato(path.join(amb.raiz, 'vizinho')), vizinho, 'a cópia vizinha não foi tocada');
    assert.deepEqual(antesFora(), referencia);
    assert.ok(!(await cli.projetos()).includes('descartavel'));
    await rejeita(cli.removerCopia('descartavel'), /não encontrado/);
  });

  await test('[3] apagarArvore não segue junção: só o link some', () => {
    const base = fs.mkdtempSync(path.join(amb.tmp, 'arv-'));
    fs.mkdirSync(path.join(base, 'a', 'b'), { recursive: true }); fs.writeFileSync(path.join(base, 'a', 'b', 'x.txt'), 'x');
    const alvo = path.join(amb.fora, 'sobrevive'); fs.mkdirSync(alvo); fs.writeFileSync(path.join(alvo, 'y.txt'), 'y');
    fs.symlinkSync(alvo, path.join(base, 'a', 'j'), 'junction');
    assert.equal(N.primeiroLinkDaArvore(base), 'a/j');
    N.apagarArvore(base);
    assert.ok(!fs.existsSync(base)); assert.equal(fs.readFileSync(path.join(alvo, 'y.txt'), 'utf8'), 'y');
    assert.equal(N.primeiroLinkDaArvore(path.join(amb.tmp, 'nao-existe')), '.');
  });
}

// ════════════════════════ [4] interrupção e recuperação ════════════════════════
section('[4] interrupção no meio da troca: volta ao estado anterior (ou termina de apagar, depois da confirmação)');
{
  /** Uma cópia com UM arquivo, para ver qual versão ficou. */
  const copiaUm = (nome, conteudo) => { amb.criarProjeto(nome, { 'marca.txt': conteudo }); return path.join(amb.raiz, nome); };
  const diario = (projeto, dados) => { fs.mkdirSync(path.join(amb.estado, 'diario'), { recursive: true }); fs.writeFileSync(path.join(amb.estado, 'diario', `${projeto}.json`), JSON.stringify({ id: 'x', inicio: new Date().toISOString(), ...dados })); };
  const diarioExiste = (p) => fs.existsSync(path.join(amb.estado, 'diario', `${p}.json`));

  await test('[4] queda DEPOIS de mover a cópia antiga e ANTES de colocar a nova: ao iniciar o worker, a cópia antiga volta e o estágio é apagado', async () => {
    const pasta = copiaUm('queda1', 'versão antiga');
    fs.renameSync(pasta, path.join(amb.raiz, `${N.PREFIXO_LIXO}queda1`)); // passo 1 da troca
    fs.mkdirSync(path.join(amb.raiz, `${N.PREFIXO_ESTAGIO}queda1`)); fs.writeFileSync(path.join(amb.raiz, `${N.PREFIXO_ESTAGIO}queda1`, 'marca.txt'), 'versão nova');
    diario('queda1', { op: 'receberCopia', fase: 'troca', tinhaVelho: true });
    const { w: w2, ini } = await subirWorker(amb, { comecar: false });
    assert.equal(ini.recuperadas.length, 1); assert.equal(ini.recuperadas[0].op, 'receberCopia'); assert.match(ini.recuperadas[0].acao, /voltou/);
    assert.equal(fs.readFileSync(path.join(pasta, 'marca.txt'), 'utf8'), 'versão antiga');
    assert.ok(L.lerManifestoValido(pasta, 'queda1'));
    assert.deepEqual(sobrasNaRaiz(amb).filter((n) => n.endsWith('queda1')), []); assert.equal(diarioExiste('queda1'), false);
    assert.equal((await w2.estado()).interrompidas.at(-1).op, 'receberCopia');
  });

  await test('[4] queda DEPOIS de confirmar (a cópia nova já está no lugar): só o lixo é apagado e a nova fica', async () => {
    const pasta = copiaUm('queda2', 'versão nova');
    fs.mkdirSync(path.join(amb.raiz, `${N.PREFIXO_LIXO}queda2`)); fs.writeFileSync(path.join(amb.raiz, `${N.PREFIXO_LIXO}queda2`, 'marca.txt'), 'versão antiga');
    diario('queda2', { op: 'receberCopia', fase: 'troca', tinhaVelho: true });
    const { ini } = await subirWorker(amb, { comecar: false });
    assert.match(ini.recuperadas[0].acao, /confirmada/);
    assert.equal(fs.readFileSync(path.join(pasta, 'marca.txt'), 'utf8'), 'versão nova'); assert.deepEqual(sobrasNaRaiz(amb).filter((n) => n.endsWith('queda2')), []);
  });

  await test('[4] queda antes de qualquer rename, ou na primeira cópia do projeto: o estágio é descartado e nada vira projeto', async () => {
    const pasta = copiaUm('queda3', 'a cópia que já existia');
    fs.mkdirSync(path.join(amb.raiz, `${N.PREFIXO_ESTAGIO}queda3`)); diario('queda3', { op: 'receberCopia', fase: 'troca', tinhaVelho: true });
    fs.mkdirSync(path.join(amb.raiz, `${N.PREFIXO_ESTAGIO}queda4`)); diario('queda4', { op: 'receberCopia', fase: 'troca', tinhaVelho: false });
    await subirWorker(amb, { comecar: false });
    assert.equal(fs.readFileSync(path.join(pasta, 'marca.txt'), 'utf8'), 'a cópia que já existia');
    assert.ok(!fs.existsSync(path.join(amb.raiz, 'queda4'))); assert.deepEqual(sobrasNaRaiz(amb).filter((n) => /queda[34]$/.test(n)), []);
  });

  await test('[4] queda no meio de uma REMOÇÃO: a remoção termina (o lixo é apagado e a cópia não ressuscita)', async () => {
    amb.criarProjeto('queda5');
    fs.renameSync(path.join(amb.raiz, 'queda5'), path.join(amb.raiz, `${N.PREFIXO_LIXO}queda5`));
    diario('queda5', { op: 'removerCopia' });
    const { ini } = await subirWorker(amb, { comecar: false });
    assert.match(ini.recuperadas[0].acao, /remoção concluída/);
    assert.ok(!fs.existsSync(path.join(amb.raiz, 'queda5'))); assert.deepEqual(sobrasNaRaiz(amb).filter((n) => n.endsWith('queda5')), []);
  });

  await test('[4] lixo que sobrou SEM diário: apagado se a cópia está no lugar; devolvido se era a única cópia inteira; apagado se não parece cópia', async () => {
    const a = copiaUm('lixo1', 'no lugar');
    fs.mkdirSync(path.join(amb.raiz, `${N.PREFIXO_LIXO}lixo1`)); fs.writeFileSync(path.join(amb.raiz, `${N.PREFIXO_LIXO}lixo1`, 'x'), 'x');
    amb.criarProjeto('lixo2'); fs.renameSync(path.join(amb.raiz, 'lixo2'), path.join(amb.raiz, `${N.PREFIXO_LIXO}lixo2`));
    fs.mkdirSync(path.join(amb.raiz, `${N.PREFIXO_LIXO}lixo3`)); fs.writeFileSync(path.join(amb.raiz, `${N.PREFIXO_LIXO}lixo3`, 'qualquer.txt'), 'não é cópia');
    await subirWorker(amb, { comecar: false });
    assert.ok(fs.existsSync(a)); assert.ok(L.lerManifestoValido(path.join(amb.raiz, 'lixo2'), 'lixo2'), 'a única cópia inteira voltou');
    assert.deepEqual(sobrasNaRaiz(amb).filter((n) => /lixo\d$/.test(n)), []); assert.ok(!fs.existsSync(path.join(amb.raiz, 'lixo3')));
  });

  await test('[4] modo local: a troca que falha no segundo rename volta atrás sozinha; se a volta também falha, o diário fica e recuperarCopias refaz', async () => {
    const raiz = fs.mkdtempSync(path.join(amb.tmp, 'local-')); const db = fs.mkdtempSync(path.join(amb.tmp, 'db-local-'));
    const env = { YUI_LAB: 'ativo', YUI_LAB_MODO: 'local', YUI_LAB_RAIZ: raiz, DATABASE_DIR: db };
    const local = { ...(await import('../src/core/laboratorio/servico.js')).criarLaboratorio({ env }), ...N.criarCopiasLocais({ env, agora: relogio.agora }) };
    await enviar(local, 'loc', { 'marca.txt': 'v1\n', 'a.txt': 'a\n' });
    assert.equal(fs.readFileSync(path.join(raiz, 'loc', 'marca.txt'), 'utf8'), 'v1\n');
    const original = fs.renameSync; let n = 0;
    try {
      const meu = (de, para) => /(\.yui-(estagio|lixo)-loc|[\\/]loc)$/.test(`${de}`) || /(\.yui-(estagio|lixo)-loc|[\\/]loc)$/.test(`${para}`);
      fs.renameSync = (de, para) => { if (meu(de, para)) n += 1; if (n === 2) { const e = new Error('simulado'); e.code = 'EXDEV'; throw e; } return original(de, para); }; // só o 2º rename falha; a volta (3º) funciona
      await rejeita(enviar(local, 'loc', { 'marca.txt': 'v2\n' }), /Não consegui trocar a cópia/);
    } finally { fs.renameSync = original; }
    assert.equal(fs.readFileSync(path.join(raiz, 'loc', 'marca.txt'), 'utf8'), 'v1\n', 'voltou ao estado anterior');
    assert.deepEqual(fs.readdirSync(raiz).filter(ehLixoOuEstagio).filter((x) => x.startsWith(N.PREFIXO_LIXO)), []);
    // agora a volta também falha (a "queda"): o diário fica, e a recuperação posterior refaz
    n = 0;
    try {
      const meu2 = (de, para) => /(\.yui-(estagio|lixo)-loc|[\\/]loc)$/.test(`${de}`) || /(\.yui-(estagio|lixo)-loc|[\\/]loc)$/.test(`${para}`);
      fs.renameSync = (de, para) => { if (meu2(de, para)) n += 1; if (n >= 2) { const e = new Error('simulado'); e.code = 'EXDEV'; throw e; } return original(de, para); };
      await rejeita(enviar(local, 'loc', { 'marca.txt': 'v3\n' }), /Não consegui trocar a cópia/);
    } finally { fs.renameSync = original; }
    assert.ok(!fs.existsSync(path.join(raiz, 'loc')), 'no meio da queda a cópia estava no lixo');
    assert.ok(fs.existsSync(path.join(db, 'lab-estagios', 'diario', 'loc.json')), 'o diário ficou');
    const feitos = await local.recuperarCopias();
    assert.match(feitos[0], /voltou/);
    assert.equal(fs.readFileSync(path.join(raiz, 'loc', 'marca.txt'), 'utf8'), 'v1\n');
    assert.ok(!fs.existsSync(path.join(db, 'lab-estagios', 'diario', 'loc.json')));
    // o modo local também recusa proposta aberta na remoção
    const loja = L.criarPropostas({ env });
    const p = loja.criar(vazioDeProposta('loc'));
    await rejeita(local.removerCopia('loc'), /proposta aberta/);
    loja.descartar(p.id);
    assert.deepEqual(await local.removerCopia('loc'), { removida: true });
  });
}

// ════════════════════════ [5] o worker não perde o que já fazia ════════════════════════
section('[5] as outras operações seguem iguais (a cópia recebida é uma cópia como as do script)');
{
  await test('[5] editar, proposta e voltarABase funcionam na cópia recebida', async () => {
    await enviar(cli, 'trabalho', { 'src/app.js': 'export const a = 1;\n', 'README.md': 'oi\n' });
    await cli.editar('trabalho', 'src/app.js', { old_string: 'a = 1', new_string: 'a = 2' });
    const r = await cli.proposta('trabalho', { titulo: 'Troca', problema: 'p', motivo: 'm', riscos: 'r', comoTestar: 'c' }, { avisar: async () => true });
    assert.match(r.texto, /Proposta registrada/); assert.equal(r.restaurada, true);
    assert.equal(lerCopia(amb, 'trabalho', 'src/app.js'), 'export const a = 1;\n', 'a cópia voltou à base');
  });
}

// ════════════════════════ [6] gestor, limites e limpeza ════════════════════════
section('[6] o gestor: modo fixo ou temporário, limites, proposta aberta e a limpeza automática');
const relogioG = criarRelogio(); // o relógio do gestor e das propostas anda dias; o do worker não (a limpeza do worker apaga respostas pela idade)
const cliG = clienteDe(amb, { propostas: L.criarPropostas({ env: { DATABASE_DIR: amb.db }, agora: relogioG.agora }) });
const envG = (extra = {}) => ({ YUI_LAB: 'ativo', DATABASE_DIR: amb.db, YUI_LAB_COPIA_NA_HORA: 'true', ...extra });
const gestorDe = (extra = {}, o = {}) => G.criarGestorDeCopias({ env: envG(extra), lab: cliG, propostas: cliG.propostas, agora: relogioG.agora, arquivo: path.join(amb.db, `lab-copias-${crypto.randomBytes(3).toString('hex')}.json`), ...o });
/** O gestor faz o abrir/parte/fechar com o corpo do Desktop. */
async function enviarPeloGestor(g, projeto, mapa, corpo = {}) {
  const { lista, partes } = paraEnvio(mapa);
  await g.abrir(projeto, { arquivos: lista, origemCommit: 'c'.repeat(40), ...corpo });
  for (const lote of lotes(partes)) await g.parte(projeto, { partes: lote });
  return g.fechar(projeto);
}
{
  const g = gestorDe({ YUI_LAB_LIMPEZA: 'true' });
  await test('[6] a cópia que já estava no laboratório (feita pelo script) é FIXA e continua fixa quando é atualizada; a nova é temporária', async () => {
    const lista = (await g.listar()).copias;
    assert.equal(lista.find((c) => c.nome === 'demo').modo, 'fixo');
    const r = await enviarPeloGestor(g, 'demo', { 'a.txt': 'nova\n' }, { modo: 'temporario' });
    assert.equal(r.modo, 'fixo', 'pedir temporário numa cópia fixa não a rebaixa');
    assert.equal(g.registro().copias.demo.modo, 'fixo');
    const t = await enviarPeloGestor(g, 't1', { 'a.txt': 'a\n' });
    assert.equal(t.modo, 'temporario');
    const l = (await g.listar()).copias.find((c) => c.nome === 't1');
    assert.equal(l.modo, 'temporario'); assert.equal(l.propostasAbertas, 0); assert.ok(l.saiEm && l.atividadeEm);
    assert.equal(Date.parse(l.saiEm) - Date.parse(l.atividadeEm), 7 * 24 * 3600_000, 'o prazo é de 7 dias');
    const bruto = fs.readFileSync(g.registro && path.join(amb.db, fs.readdirSync(amb.db).find((n) => n.startsWith('lab-copias-')) ?? ''), 'utf8');
    assert.ok(!bruto.includes('a.txt') && !bruto.includes('nova'), 'o registro não leva caminho nem conteúdo');
  });

  await test('[6] o corpo do Desktop é conferido antes da fila: modo, commit, título, lista, lote e nome', async () => {
    const { lista } = paraEnvio({ 'a.txt': 'a\n' });
    const erro = (p, status, codigo) => assert.rejects(p, (e) => { assert.equal(e.status, status, e.message); assert.equal(e.codigo, codigo); return true; });
    await erro(g.abrir('t9', { arquivos: lista, modo: 'eterno' }), 400, 'entrada-invalida');
    await erro(g.abrir('t9', { arquivos: lista, origemCommit: 'zzz' }), 400, 'entrada-invalida');
    await erro(g.abrir('t9', { arquivos: lista, titulo: 5 }), 400, 'entrada-invalida');
    await erro(g.abrir('t9', { arquivos: [{ caminho: '../x', tamanho: 1, sha256: 'a'.repeat(64) }] }), 422, 'copia-recusada');
    await erro(g.abrir('T9 ruim', { arquivos: lista }), 400, 'entrada-invalida');
    await erro(g.parte('t1', { partes: [] }), 400, 'entrada-invalida');
    await erro(g.parte('t1', { partes: [{ caminho: 'a.txt', indice: -1, sha256: 'a'.repeat(64), dados: 'AAAA' }] }), 400, 'entrada-invalida');
    await erro(g.parte('t1', { partes: [{ caminho: 'a.txt', indice: 0, sha256: 'a'.repeat(64), dados: 'A'.repeat(4_300_001) }] }), 413, 'entrada-invalida');
    await erro(g.parte('t1', { partes: Array.from({ length: 201 }, () => ({ caminho: 'a', indice: 0, sha256: 'a'.repeat(64), dados: 'AAAA' })) }), 400, 'entrada-invalida');
    assert.deepEqual(sobrasNaRaiz(amb), [], 'nada foi aberto');
  });

  await test('[6] limite de 3 cópias temporárias ao mesmo tempo (a fixa não conta); a de um projeto que já é temporária pode ser atualizada', async () => {
    await enviarPeloGestor(g, 't2', { 'a.txt': 'a\n' });
    await enviarPeloGestor(g, 't3', { 'a.txt': 'a\n' });
    const { lista } = paraEnvio({ 'a.txt': 'a\n' });
    await assert.rejects(g.abrir('t4', { arquivos: lista }), (e) => { assert.equal(e.status, 409); assert.equal(e.codigo, 'limite-de-copias'); return true; });
    assert.equal((await enviarPeloGestor(g, 't2', { 'a.txt': 'b\n' })).modo, 'temporario', 'atualizar uma temporária não conta como nova');
    const fixa = await enviarPeloGestor(g, 'demo', { 'a.txt': 'x\n' });
    assert.equal(fixa.modo, 'fixo', 'a fixa passa mesmo com 3 temporárias');
    // um envio ABERTO e ainda não fechado também ocupa uma vaga
    await g.remover('t3');
    await g.abrir('t5', { arquivos: lista });
    await assert.rejects(g.abrir('t6', { arquivos: lista }), (e) => e.codigo === 'limite-de-copias');
    await g.remover('t2'); await g.remover('t5').catch(() => {}); // o t5 nem virou cópia: remover recusa, e o estágio vence sozinho
    relogio.avancar(3 * 60 * 60_000); await w.varrer();
    for (const n of ['t1', 't2', 't3']) await g.remover(n).catch(() => {});
    assert.deepEqual(sobrasNaRaiz(amb), []);
  });

  await test('[6] proposta aberta: nem troca a cópia (abrir) nem remove (remover); decidida a proposta, volta a poder', async () => {
    await enviarPeloGestor(g, 'comprop', { 'a.txt': 'a\n' });
    const p = cliG.propostas.criar(vazioDeProposta('comprop'));
    const { lista } = paraEnvio({ 'a.txt': 'b\n' });
    await assert.rejects(g.abrir('comprop', { arquivos: lista }), (e) => { assert.equal(e.status, 409); assert.equal(e.codigo, 'proposta-aberta'); return true; });
    await assert.rejects(g.remover('comprop'), (e) => { assert.equal(e.status, 409); assert.equal(e.codigo, 'proposta-aberta'); return true; });
    // as duas camadas: o cliente da fila também recusa (defesa em profundidade), sem pôr pedido na fila
    await rejeita(cli.receberCopia({ fase: 'abrir', projeto: 'comprop', arquivos: lista }), /proposta aberta/);
    await rejeita(cli.removerCopia('comprop'), /proposta aberta/);
    assert.ok(fs.existsSync(path.join(amb.raiz, 'comprop', 'a.txt')));
    cliG.propostas.descartar(p.id);
    assert.deepEqual(await g.remover('comprop'), { removida: true });
    assert.ok(!fs.existsSync(path.join(amb.raiz, 'comprop')));
  });

  await test('[6] limpeza DESLIGADA (padrão): nada sai sozinho, nem depois de decidir a proposta nem depois de meses', async () => {
    const desligado = gestorDe({ YUI_LAB_LIMPEZA: undefined });
    await enviarPeloGestor(desligado, 'dura', { 'a.txt': 'a\n' });
    const p = cliG.propostas.criar(vazioDeProposta('dura'));
    cliG.propostas.descartar(p.id);
    assert.deepEqual(await desligado.aposDecisao('dura'), { removida: false, motivo: 'limpeza-desligada' });
    relogioG.avancar(365 * 24 * 3600_000);
    assert.deepEqual(await desligado.limpar(), { ligada: false, removidas: [], mantidas: [] });
    assert.ok(fs.existsSync(path.join(amb.raiz, 'dura')));
    await desligado.remover('dura');
  });

  await test('[6] limpeza LIGADA, depois da decisão: sai quando a ÚLTIMA proposta aberta é aplicada ou descartada; fixa e análise em andamento nunca', async () => {
    await enviarPeloGestor(g, 'dec', { 'a.txt': 'a\n' });
    const p1 = cliG.propostas.criar(vazioDeProposta('dec', { titulo: 'um' }));
    const p2 = cliG.propostas.criar(vazioDeProposta('dec', { titulo: 'dois' }));
    assert.deepEqual(await g.aposDecisao('dec'), { removida: false, motivo: 'proposta-aberta' }, 'ainda há proposta aberta');
    cliG.propostas.descartar(p1.id);
    assert.equal((await g.aposDecisao('dec')).motivo, 'proposta-aberta', 'ainda sobra uma');
    const hash = cliG.propostas.obter(p2.id).hash;
    assert.equal(cliG.propostas.aplicar(p2.id, 'yui-lab/dois', hash).ok, true);
    g.marcarAnalise('dec');
    assert.deepEqual(await g.aposDecisao('dec'), { removida: false, motivo: 'em-analise' }, 'há análise em andamento');
    g.fimDaAnalise('dec');
    assert.deepEqual(await g.aposDecisao('dec'), { removida: true, motivo: 'proposta-decidida' });
    assert.ok(!fs.existsSync(path.join(amb.raiz, 'dec')) && !g.registro().copias.dec);
    assert.equal(cliG.propostas.listar().filter((p) => p.projeto === 'dec').length, 2, 'o histórico das propostas fica');
    assert.deepEqual(await g.aposDecisao('demo'), { removida: false, motivo: 'nao-temporaria' });
    assert.deepEqual(await g.aposDecisao('nunca-copiado'), { removida: false, motivo: 'nao-temporaria' });
    assert.ok(fs.existsSync(path.join(amb.raiz, 'demo')));
  });

  await test('[6] limpeza LIGADA, por tempo: sai depois de 7 dias sem atividade; análise e proposta contam como atividade; proposta aberta nunca deixa sair; fixa nunca', async () => {
    await enviarPeloGestor(g, 'idade1', { 'a.txt': 'a\n' });
    await enviarPeloGestor(g, 'idade2', { 'a.txt': 'a\n' });
    await enviarPeloGestor(g, 'idade3', { 'a.txt': 'a\n' });
    relogioG.avancar(6 * 24 * 3600_000);
    assert.deepEqual((await g.limpar()).removidas, [], 'com 6 dias ainda vale');
    assert.equal(g.tocar('idade2'), true); assert.equal(g.tocar('nao-registrada'), false, 'cópia que o gestor não conhece');
    const aberta = cliG.propostas.criar(vazioDeProposta('idade3')); // uma proposta é atividade e também segura a cópia
    relogioG.avancar(2 * 24 * 3600_000); // idade1: 8 dias parada; idade2: 2 dias desde a análise; idade3: 2 dias desde a proposta
    const r = await g.limpar();
    assert.deepEqual(r.removidas, ['idade1']); assert.ok(!fs.existsSync(path.join(amb.raiz, 'idade1')));
    assert.ok(fs.existsSync(path.join(amb.raiz, 'idade2')) && fs.existsSync(path.join(amb.raiz, 'idade3')));
    relogioG.avancar(30 * 24 * 3600_000); // tudo parado há mais de um mês
    g.marcarAnalise('idade2');
    const r2 = await g.limpar();
    assert.deepEqual(r2.removidas, [], 'idade2 em análise e idade3 com proposta aberta');
    assert.deepEqual(r2.mantidas.map((m) => `${m.nome}:${m.motivo}`).sort(), ['idade2:em-analise', 'idade3:proposta-aberta']);
    g.fimDaAnalise('idade2');
    assert.deepEqual((await g.limpar()).removidas, ['idade2']);
    cliG.propostas.descartar(aberta.id);
    assert.deepEqual((await g.limpar()).removidas, [], 'a proposta decidida é atividade nova: o prazo recomeça');
    relogioG.avancar(8 * 24 * 3600_000);
    assert.deepEqual((await g.limpar()).removidas, ['idade3']);
    assert.ok(fs.existsSync(path.join(amb.raiz, 'demo')), 'a fixa nunca sai, nem depois de 40 dias');
    assert.deepEqual(sobrasNaRaiz(amb), []);
  });

  await test('[6] YUI_LAB_LIMPEZA_DIAS muda o prazo; copia que sumiu do laboratório sai do registro; envio esquecido vence', async () => {
    const g2 = gestorDe({ YUI_LAB_LIMPEZA: 'true', YUI_LAB_LIMPEZA_DIAS: '2' });
    await enviarPeloGestor(g2, 'curta', { 'a.txt': 'a\n' });
    await enviarPeloGestor(g2, 'sumida', { 'a.txt': 'a\n' });
    fs.rmSync(path.join(amb.raiz, 'sumida'), { recursive: true, force: true });
    const { lista } = paraEnvio({ 'a.txt': 'a\n' });
    await g2.abrir('esquecida', { arquivos: lista });
    assert.ok(g2.registro().envios.esquecida);
    relogioG.avancar(36 * 3600_000);
    assert.deepEqual((await g2.limpar()).removidas, [], 'com 1,5 dia ainda vale');
    relogioG.avancar(36 * 3600_000);
    const r = await g2.limpar();
    assert.deepEqual(r.removidas, ['curta']); assert.ok(!g2.registro().copias.sumida); assert.ok(!g2.registro().envios.esquecida);
    relogio.avancar(3 * 3600_000); await w.varrer(); assert.deepEqual(sobrasNaRaiz(amb), []);
  });
}

// ════════════════════════ [7] rotas do Desktop ════════════════════════
section('[7] as rotas /v1/desktop/lab/copias: desligadas = 404; ligadas = só o dono, validação e auditoria sem caminho');
{
  const CTX_DONO = { role: 'OWNER', userId: '1', memoryScope: 'owner', principal: { tipo: 'aparelho', aparelhoId: 'aparelho-teste', userId: '1' }, canal: 'desktop:owner' };
  const CTX_MEMBRO = { role: 'MEMBER', userId: '2', principal: { tipo: 'aparelho', aparelhoId: 'aparelho-teste', userId: '2' } };
  const pendentes = [];
  const subirRotas = async (env, copias) => {
    const srv = http.createServer(async (req, res) => {
      const url = new URL(req.url, 'http://x');
      const ctx = req.headers['x-papel'] === 'membro' ? CTX_MEMBRO : CTX_DONO;
      const tratou = await despacharRotaDesktop({ route: `${req.method} ${url.pathname}`, req, res, url, ctx, deps: { env, ligado: () => true, copias, propostasLab: cliG.propostas, aoLimpar: (p) => pendentes.push(p) } });
      if (!tratou) { res.statusCode = 404; res.end(); }
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    process.on('exit', () => { try { srv.close(); } catch { /* inofensivo */ } });
    const base = `http://127.0.0.1:${srv.address().port}`;
    const chamar = async (metodo, rota, corpo, cab = {}) => {
      const r = await fetch(base + rota, { method: metodo, headers: { ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...cab }, body: corpo !== undefined ? JSON.stringify(corpo) : undefined });
      const texto = await r.text(); let json = null; try { json = JSON.parse(texto); } catch { /* não é JSON */ }
      return { status: r.status, json, texto };
    };
    return { chamar, fechar: () => srv.close() };
  };
  const ROTAS = [['GET', '/v1/desktop/lab/copias'], ['POST', '/v1/desktop/lab/copias/rota/abrir'], ['POST', '/v1/desktop/lab/copias/rota/parte'], ['POST', '/v1/desktop/lab/copias/rota/fechar'], ['DELETE', '/v1/desktop/lab/copias/rota']];

  await test('[7] com a chave DESLIGADA (padrão) todas as rotas novas respondem 404 e NADA muda (nem registro, nem fila, nem pasta); as de propostas seguem iguais', async () => {
    const registro = path.join(amb.db, 'lab-copias.json');
    const antes = retrato(amb.raiz);
    for (const env of [{ YUI_LAB: 'ativo', DATABASE_DIR: amb.db }, { YUI_LAB: 'ativo', DATABASE_DIR: amb.db, YUI_LAB_COPIA_NA_HORA: 'false' }, { YUI_LAB: 'ativo', DATABASE_DIR: amb.db, YUI_LAB_COPIA_NA_HORA: 'talvez' }]) {
      const s = await subirRotas(env, null);
      for (const [m, r] of ROTAS) {
        const x = await s.chamar(m, r, m === 'POST' || m === 'DELETE' ? { arquivos: [] } : undefined);
        assert.equal(x.status, 404, `${m} ${r}`); assert.equal(x.json.error.code, 'copia-na-hora-desligada');
      }
      assert.equal((await s.chamar('GET', '/v1/desktop/lab/propostas')).status, 200, 'as propostas continuam');
      s.fechar();
    }
    const semLab = await subirRotas({ DATABASE_DIR: amb.db, YUI_LAB_COPIA_NA_HORA: 'true' }, null);
    assert.equal((await semLab.chamar('GET', '/v1/desktop/lab/copias')).json.error.code, 'lab-desligado', 'sem o laboratório ligado também é 404');
    assert.equal((await semLab.chamar('GET', '/v1/desktop/lab/copias')).status, 404);
    semLab.fechar();
    assert.deepEqual(retrato(amb.raiz), antes, 'a raiz do laboratório não mudou');
    assert.ok(!fs.existsSync(registro), 'nenhum registro foi criado');
    assert.deepEqual(sobrasNaRaiz(amb), []);
  });

  const envLigado = { YUI_LAB: 'ativo', DATABASE_DIR: amb.db, YUI_LAB_COPIA_NA_HORA: 'true', YUI_LAB_LIMPEZA: 'true' };
  const gRotas = gestorDe({ YUI_LAB_LIMPEZA: 'true' });
  const S = await subirRotas(envLigado, gRotas);

  await test('[7] ligada: o aparelho do dono envia (abrir, parte, fechar), lista e remove; o que não é dono leva 403; método errado e nome ruim não passam', async () => {
    const { lista, partes } = paraEnvio({ 'src/a.js': 'export const a = 1;\n', 'b.txt': 'b\n' });
    const ab = await S.chamar('POST', '/v1/desktop/lab/copias/viaapi/abrir', { arquivos: lista, origemCommit: 'd'.repeat(40), titulo: 'Via API' });
    assert.equal(ab.status, 200, ab.texto); assert.equal(ab.json.ok, true); assert.equal(ab.json.fase, 'abrir'); assert.equal(ab.json.modo, 'temporario'); assert.equal(ab.json.arquivos, 2);
    const pt = await S.chamar('POST', '/v1/desktop/lab/copias/viaapi/parte', { partes });
    assert.equal(pt.status, 200, pt.texto); assert.equal(pt.json.recebidas, 2);
    const antes = retrato(amb.raiz);
    assert.equal((await S.chamar('POST', '/v1/desktop/lab/copias/viaapi/fechar', {}, { 'x-papel': 'membro' })).status, 403);
    assert.equal((await S.chamar('GET', '/v1/desktop/lab/copias', undefined, { 'x-papel': 'membro' })).status, 403);
    assert.equal((await S.chamar('DELETE', '/v1/desktop/lab/copias/viaapi', undefined, { 'x-papel': 'membro' })).status, 403);
    assert.deepEqual(retrato(amb.raiz), antes, 'quem não é o dono não mexe em nada');
    const fe = await S.chamar('POST', '/v1/desktop/lab/copias/viaapi/fechar', {});
    assert.equal(fe.status, 200, fe.texto); assert.equal(fe.json.arquivos, 2); assert.equal(fe.json.modo, 'temporario'); assert.match(fe.json.hashDaLista, /^[0-9a-f]{64}$/);
    assert.equal(lerCopia(amb, 'viaapi', 'src/a.js'), 'export const a = 1;\n');
    const li = await S.chamar('GET', '/v1/desktop/lab/copias');
    assert.equal(li.status, 200); const c = li.json.copias.find((x) => x.nome === 'viaapi');
    assert.equal(c.modo, 'temporario'); assert.equal(c.arquivosCopiados, 2); assert.deepEqual(li.json.limites, { maxMB: 100, arquivos: 5000, temporarias: 3, dias: 7 });
    assert.equal(li.json.copias.find((x) => x.nome === 'demo').modo, 'fixo');
    for (const [m, r] of [['PUT', '/v1/desktop/lab/copias/viaapi/abrir'], ['GET', '/v1/desktop/lab/copias/viaapi/abrir'], ['POST', '/v1/desktop/lab/copias'], ['DELETE', '/v1/desktop/lab/copias'], ['PUT', '/v1/desktop/lab/copias/viaapi']]) {
      assert.ok([404, 405].includes((await S.chamar(m, r, m === 'GET' || m === 'DELETE' ? undefined : {})).status), `${m} ${r}`);
    }
    for (const r of ['/v1/desktop/lab/copias/Nome Ruim/abrir', '/v1/desktop/lab/copias/..%2Fx/abrir', '/v1/desktop/lab/copias/a/b/abrir', '/v1/desktop/lab/copias/viaapi/apagar']) assert.equal((await S.chamar('POST', r, {})).status, 404, r);
    const re = await S.chamar('DELETE', '/v1/desktop/lab/copias/viaapi');
    assert.equal(re.status, 200, re.texto); assert.deepEqual(re.json, { ok: true, removida: true });
    assert.ok(!fs.existsSync(path.join(amb.raiz, 'viaapi')));
  });

  await test('[7] erros com o código certo: corpo inválido 400, lista recusada 422, limite 409, proposta aberta 409, sha256 errado 422, fechar sem abrir 422; nada de detalhe interno', async () => {
    const { lista, partes } = paraEnvio({ 'a.txt': 'aaaa\n' });
    const ab = (nome, corpo) => S.chamar('POST', `/v1/desktop/lab/copias/${nome}/abrir`, corpo);
    assert.equal((await ab('erro1', { arquivos: lista, modo: 'eterno' })).status, 400);
    const ruim = await ab('erro1', { arquivos: [{ caminho: '../x', tamanho: 1, sha256: 'a'.repeat(64) }] });
    assert.equal(ruim.status, 422); assert.equal(ruim.json.error.code, 'copia-recusada'); assert.match(ruim.json.error.message, /\.\./);
    assert.equal((await S.chamar('POST', '/v1/desktop/lab/copias/erro1/fechar', {})).status, 422);
    assert.equal((await ab('erro1', { arquivos: lista })).status, 200);
    const errada = await S.chamar('POST', '/v1/desktop/lab/copias/erro1/parte', { partes: [{ ...partes[0], sha256: 'e'.repeat(64) }] });
    assert.equal(errada.status, 422); assert.match(errada.json.error.message, /sha256 da parte/);
    assert.equal((await S.chamar('POST', '/v1/desktop/lab/copias/erro1/parte', { partes: 'x' })).status, 400);
    assert.equal((await S.chamar('POST', '/v1/desktop/lab/copias/erro1/parte', { partes: [{ caminho: 'a.txt', indice: 0, sha256: partes[0].sha256, dados: 'A'.repeat(4_800_100) }] })).status, 413);
    assert.equal((await S.chamar('POST', '/v1/desktop/lab/copias/erro1/parte', { partes })).status, 200);
    assert.equal((await S.chamar('POST', '/v1/desktop/lab/copias/erro1/fechar', {})).status, 200);
    assert.equal((await S.chamar('DELETE', '/v1/desktop/lab/copias/erro1')).status, 200);
    // proposta aberta: nem trocar nem remover
    await enviarPeloGestor(gRotas, 'rota', { 'a.txt': 'a\n' });
    const p = cliG.propostas.criar(vazioDeProposta('rota'));
    const t = await ab('rota', { arquivos: lista });
    assert.equal(t.status, 409); assert.equal(t.json.error.code, 'proposta-aberta');
    const r = await S.chamar('DELETE', '/v1/desktop/lab/copias/rota');
    assert.equal(r.status, 409); assert.equal(r.json.error.code, 'proposta-aberta'); assert.ok(fs.existsSync(path.join(amb.raiz, 'rota')));
    // limite de temporárias
    for (const n of ['lim1', 'lim2']) await enviarPeloGestor(gRotas, n, { 'a.txt': 'a\n' });
    const lim = await ab('lim3', { arquivos: lista });
    assert.equal(lim.status, 409); assert.equal(lim.json.error.code, 'limite-de-copias');
    assert.ok(!/at |\.js:\d+|node_modules|C:\\/.test(JSON.stringify([ruim.json, errada.json, t.json, lim.json])), 'nenhum detalhe interno');
    for (const n of ['lim1', 'lim2']) await gRotas.remover(n);
    cliG.propostas.descartar(p.id);
    await gRotas.remover('rota');
  });

  await test('[7] depois de aplicar ou descartar a ÚLTIMA proposta pela rota, a cópia temporária sai em segundo plano (limpeza ligada); a fixa fica', async () => {
    await enviarPeloGestor(gRotas, 'auto', { 'a.txt': 'a\n' });
    const p = cliG.propostas.criar(vazioDeProposta('auto'));
    const n = pendentes.length;
    const d = await S.chamar('POST', `/v1/desktop/lab/propostas/${p.id}/descartar`);
    assert.equal(d.status, 200, d.texto); assert.equal(pendentes.length, n + 1);
    assert.deepEqual(await pendentes.at(-1), { removida: true, motivo: 'proposta-decidida' });
    assert.ok(!fs.existsSync(path.join(amb.raiz, 'auto')));
    // aplicada pela rota (com o hash)
    await enviarPeloGestor(gRotas, 'auto2', { 'a.txt': 'a\n' });
    const p2 = cliG.propostas.criar(vazioDeProposta('auto2'));
    const ap = await S.chamar('POST', `/v1/desktop/lab/propostas/${p2.id}/aplicada`, { ramo: 'yui-lab/auto2', hash: cliG.propostas.obter(p2.id).hash });
    assert.equal(ap.status, 200, ap.texto);
    assert.deepEqual(await pendentes.at(-1), { removida: true, motivo: 'proposta-decidida' });
    assert.ok(!fs.existsSync(path.join(amb.raiz, 'auto2')));
    // fixa: a proposta decidida não remove
    const pf = cliG.propostas.criar(vazioDeProposta('demo'));
    await S.chamar('POST', `/v1/desktop/lab/propostas/${pf.id}/descartar`);
    assert.equal((await pendentes.at(-1)).motivo, 'nao-temporaria'); assert.ok(fs.existsSync(path.join(amb.raiz, 'demo')));
    // proposta que não existe: nada de limpeza
    const antes = pendentes.length;
    await S.chamar('POST', '/v1/desktop/lab/propostas/ffffffffffff/descartar');
    assert.equal(pendentes.length, antes);
  });

  await test('[7] a auditoria leva só o projeto, contagens e o resultado: nunca caminho de arquivo, conteúdo, parte nem segredo', async () => {
    const { lista, partes } = paraEnvio({ 'segredo-do-projeto/arquivo-secreto-x.js': 'conteudo-unico-98765\n' });
    await S.chamar('POST', '/v1/desktop/lab/copias/aud/abrir', { arquivos: lista });
    await S.chamar('POST', '/v1/desktop/lab/copias/aud/parte', { partes });
    await S.chamar('POST', '/v1/desktop/lab/copias/aud/fechar', {});
    await S.chamar('DELETE', '/v1/desktop/lab/copias/aud');
    await S.chamar('POST', '/v1/desktop/lab/copias/aud/abrir', { arquivos: [{ caminho: '../x', tamanho: 1, sha256: 'a'.repeat(64) }] });
    const linhas = fs.readFileSync(AUDIT, 'utf8').split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l)).filter((e) => e.event === 'desktop.lab.copias');
    for (const acao of ['abrir', 'parte', 'fechar', 'remover']) assert.ok(linhas.some((e) => e.acao === acao && e.projeto === 'aud' && e.resultado), acao);
    assert.ok(linhas.some((e) => e.acao === 'abrir' && e.resultado === 'copia-recusada'));
    const bruto = JSON.stringify(linhas);
    for (const proibido of ['arquivo-secreto-x', 'segredo-do-projeto', 'conteudo-unico', partes[0].dados, partes[0].sha256, '../x']) assert.ok(!bruto.includes(proibido), proibido);
  });
  S.fechar();
}

// ════════════════════════ [8] matriz, agendador e esquema da fila ════════════════════════
section('[8] política das rotas, agendador da limpeza e esquema da fila');
{
  await test('[8] as rotas são do dono pelo aparelho (nunca pela DM), fora da lista pública, e mapeadas na política', () => {
    const r = [['GET', '/v1/desktop/lab/copias', 'desktop.lab.copias.listar'], ['POST', '/v1/desktop/lab/copias/meu-projeto/abrir', 'desktop.lab.copias.enviar'], ['POST', '/v1/desktop/lab/copias/meu-projeto/parte', 'desktop.lab.copias.enviar'],
      ['POST', '/v1/desktop/lab/copias/meu-projeto/fechar', 'desktop.lab.copias.enviar'], ['DELETE', '/v1/desktop/lab/copias/meu-projeto', 'desktop.lab.copias.remover']];
    for (const [m, rota, acao] of r) { assert.equal(actionForRoute(m, rota), acao, `${m} ${rota}`); assert.equal(AP.rotaPublica(m, rota), false, `pública: ${m} ${rota}`); }
    for (const [m, rota] of [['POST', '/v1/desktop/lab/copias'], ['PUT', '/v1/desktop/lab/copias/x'], ['POST', '/v1/desktop/lab/copias/x/outra'], ['DELETE', '/v1/desktop/lab/copias/x/abrir'], ['POST', '/v1/desktop/lab/copias/..%2Fx/abrir'], ['GET', '/v1/desktop/lab/copias/x']]) assert.equal(actionForRoute(m, rota), null, `${m} ${rota}`);
    for (const a of ['desktop.lab.copias.enviar', 'desktop.lab.copias.remover']) {
      assert.equal(MATRIX.get(a).decisions.OWNER_REMOTE, 'AUTO', a); assert.equal(MATRIX.get(a).decisions.OWNER_DM, 'DENY', a); assert.equal(MATRIX.get(a).decisions.MEMBER, 'DENY', a); assert.equal(MATRIX.get(a).modifies, false);
    }
    assert.equal(MATRIX.get('desktop.lab.copias.listar').decisions.MEMBER, 'DENY');
  });

  await test('[8] o agendador só põe a limpeza com YUI_LAB_LIMPEZA ligada (padrão: nada muda) e a tarefa chama o gestor', async () => {
    const nomesDe = (env) => { const t = []; const ok = AG.agendarLaboratorio({ env, logger: {}, agendar: (nome, expr, fn) => t.push({ nome, expr, fn }), ciclo: () => ({}), copias: () => ({ limpar: async () => ({ removidas: ['x'] }) }) }); return { ok, t }; };
    assert.deepEqual(nomesDe({ YUI_LAB: 'ativo' }).t.map((x) => x.nome), ['laboratorio.copias']);
    assert.deepEqual(nomesDe({ YUI_LAB: 'ativo', YUI_LAB_LIMPEZA: 'false' }).t.map((x) => x.nome), ['laboratorio.copias']);
    assert.equal(nomesDe({ YUI_LAB_LIMPEZA: 'true' }).ok, false, 'laboratório desligado: não agenda nada');
    const ligado = nomesDe({ YUI_LAB: 'ativo', YUI_LAB_LIMPEZA: 'true' });
    assert.deepEqual(ligado.t.map((x) => x.nome), ['laboratorio.copias', 'laboratorio.limpeza']);
    await ligado.t.at(-1).fn();
  });

  await test('[8] o esquema da fila: as duas operações são da lista fechada e de escrita; argumento a mais, lista longa e item inválido são recusados', () => {
    for (const op of ['receberCopia', 'removerCopia']) { assert.ok(F.OPERACOES.includes(op)); assert.ok(F.OPERACOES_DE_ESCRITA.includes(op)); }
    assert.equal(F.conferirArgumentos('receberCopia', { fase: 'fechar', projeto: 'x' }), null);
    assert.match(F.conferirArgumentos('receberCopia', { fase: 'fechar', projeto: 'x', caminho: '../x', extra: 1 }), /não permitida/);
    assert.match(F.conferirArgumentos('receberCopia', { fase: 'abrir', projeto: 'x', arquivos: 'texto' }), /lista/);
    assert.match(F.conferirArgumentos('receberCopia', { fase: 'abrir', projeto: 'x', arquivos: Array.from({ length: 5001 }, () => ({ caminho: 'a', tamanho: 1, sha256: 'a' })) }), /longa demais/);
    assert.match(F.conferirArgumentos('receberCopia', { fase: 'abrir', projeto: 'x', arquivos: [{ caminho: 'a', tamanho: 1.5, sha256: 'a' }] }), /item inválido/);
    assert.match(F.conferirArgumentos('receberCopia', { fase: 'parte', projeto: 'x', lote: [{ dados: 'A'.repeat(4_400_001) }] }), /item inválido/);
    assert.equal(F.conferirArgumentos('removerCopia', { projeto: 'x' }), null); assert.match(F.conferirArgumentos('removerCopia', {}), /falta projeto/);
    assert.match(F.conferirArgumentos('removerCopia', { projeto: 'x', caminho: 'y' }), /não permitida/);
    // o resultado conferido pelo cliente
    const ok = { fase: 'fechar', arquivos: 1, bytes: 1, recebidas: 0, foraPorSegredo: [{ arquivo: 'a', tipos: ['github'] }], hashDaLista: 'a'.repeat(64) };
    assert.equal(F.conferirResultado('receberCopia', ok), null);
    assert.ok(F.conferirResultado('receberCopia', { ...ok, extra: 1 })); assert.ok(F.conferirResultado('receberCopia', { ...ok, fase: 'x' })); assert.ok(F.conferirResultado('receberCopia', { ...ok, foraPorSegredo: [{ arquivo: 'a' }] }));
    assert.equal(F.conferirResultado('removerCopia', { removida: true }), null); assert.ok(F.conferirResultado('removerCopia', { removida: false }));
  });

  await test('[8] o laboratório indisponível recusa as duas operações e o código do laboratório não importa nada do Discord nem de child_process fora do git travado', async () => {
    const indisp = FT.laboratorioIndisponivel();
    await assert.rejects(indisp.receberCopia({}), /indisponível/); await assert.rejects(indisp.removerCopia('x'), /indisponível/);
    for (const nome of ['copiaNaHora.js', 'copias.js']) {
      const t = fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'core', 'laboratorio', nome), 'utf8');
      assert.ok(!/child_process|discord\.js|from '\.\.\/\.\.\/cerebro/.test(t), nome);
    }
  });
}

w.parar();
console.log(`\n${passed} testes OK, ${failures.length} falha(s)`);
if (failures.length) { console.log(failures.map((f) => `  - ${f}`).join('\n')); process.exit(1); }
process.exit(0);
