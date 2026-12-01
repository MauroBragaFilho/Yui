// Laboratório da Yui, YuiLab Worker (01/12/2026): ACL das pastas da fila, git do worker e o processo de verdade, sobre projetos FICTÍCIOS em pastas temporárias.
// Grupos: [7] ACL (parse de SDDL real, política com SDDL falso, ACL mudada DEPOIS da inicialização, "usuário sem permissão" de verdade com icacls /deny) |
//         [8] git (arquivo extra, hash errado, link, cwd não vazio, .git "gitdir:", reset/clean só na cópia, hooks e diff externo) | [E] o worker como processo filho (src/laboratorio-worker.js).
// As ACLs de verdade só são mexidas em pastas temporárias dos próprios testes e desfeitas no fim. O teste com a conta YuiLab de verdade fica para o notebook (scripts/laboratorio/testar-isolamento-worker.ps1).
// Execução: npm run test:laboratorioworkerseguranca   (node tests/test-laboratorio-worker-seguranca.js)
import assert from 'node:assert/strict';
import { fork, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  criarLerSddlFalso, criarRelogio, escrever, esperar, git_do_pc_existe, gitPC, gitPCOk, imp, montarAmbiente, repoRoot, retrato, sidDoUsuarioAtual, SID_WORKER_FALSO,
} from './lab-worker-ambiente.js';

process.env.NODE_ENV = 'test';
let passed = 0;
let pulados = 0;
const failures = [];
const test = async (name, fn) => {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (err) {
    failures.push(name);
    console.log(`  FALHA ${name}\n        ${String(err?.stack ?? err).split('\n').slice(0, 7).join('\n        ')}`);
  }
};
const pular = (name, motivo) => { pulados += 1; console.log(`  PULADO ${name}\n        motivo: ${motivo}`); };
const section = (t) => console.log(`\n${t}`);

if (!git_do_pc_existe()) {
  console.log('PULADO (tudo): o git do PC (C:\\Program Files\\Git\\mingw64\\bin) não existe; o teste copia git.exe e as 4 DLLs dele.');
  process.exit(0);
}
const ICACLS = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'icacls.exe');
const temIcacls = process.platform === 'win32' && fs.existsSync(ICACLS);

const F = await imp('src/core/laboratorio/fila.js');
const AC = await imp('src/core/laboratorio/acl.js');
const W = await imp('src/core/laboratorio/worker.js');
const C = await imp('src/core/laboratorio/clienteWorker.js');
const GT = await imp('src/core/laboratorio/gitTravado.js');

const ambientes = [];
const novoAmbiente = (o) => { const a = montarAmbiente(o); ambientes.push(a); return a; };
const restauracoes = [];
process.on('exit', () => {
  for (const r of restauracoes) { try { r(); } catch { /* inofensivo */ } }
  for (const a of ambientes) a.limpar();
});

const ic = (...args) => {
  const r = spawnSync(ICACLS, args, { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`icacls ${args.join(' ')}: ${r.stdout}${r.stderr}`);
  return r.stdout;
};
const agoraReal = () => new Date();
const configDe = (amb) => W.normalizarConfiguracao(amb.configObj);
const clienteDe = (amb, o = {}) => C.criarClienteWorker({ env: { DATABASE_DIR: amb.db }, config: configDe(amb), lerSddl: criarLerSddlFalso(amb.sids), agora: agoraReal, prazoMs: 8000, intervaloMs: 10, ...o });
async function subirWorker(amb, { comecar = true, ...o } = {}) {
  const logs = [];
  const w = W.criarWorker({ config: configDe(amb), lerSddl: criarLerSddlFalso(amb.sids), agora: agoraReal, log: (n, e, d) => logs.push({ n, e, ...d }), ...o });
  const ini = await w.iniciar();
  if (comecar) w.comecar();
  return { w, logs, ini };
}
/** O Windows (antivírus, indexador) às vezes segura um arquivo recém-escrito por instantes: tenta de novo. */
const tentar = (fn) => {
  for (let i = 0; ; i += 1) {
    try { return fn(); } catch (e) {
      if (i >= 40 || !['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
};
const INDISPONIVEL = 'O laboratório está indisponível no momento.';
const rejeitaIndisponivel = (p) => assert.rejects(p, (e) => { assert.equal(e.message, INDISPONIVEL); assert.equal(e.expor, true); return true; });

console.log('YuiLab Worker: ACL, git e processo (laboratório da Yui)');

// ════════════════════════ [7] ACL ════════════════════════
section('[7] ACL das pastas da fila');
{
  const SIDS = { sistema: 'S-1-5-18', administradores: 'S-1-5-32-544', worker: SID_WORKER_FALSO };
  const pol = (sddl, papel) => AC.avaliarPoliticaDaFila({ sddl, papel, sids: SIDS });
  const OK_PED = `D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FR;;;${SIDS.worker})`;
  const OK_RESP = `D:P(A;OICI;FA;;;${SIDS.worker})(A;OICI;FA;;;BA)(A;OICI;FR;;;SY)`;

  await test('[7] parse de SDDL REAL: icacls /save numa pasta temporária (UTF-16LE lido e apagado), ACEs com SID e direitos, herança detectada', async () => {
    if (!temIcacls) { pular('[7] parse de SDDL real', 'icacls.exe não existe nesta máquina (não é Windows)'); return; }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-acl-real-'));
    const salvos = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-acl-saida-'));
    try {
      const eu = sidDoUsuarioAtual();
      const sddl = await AC.lerSddlComIcacls(dir, { tmp: salvos });
      assert.match(sddl, /^D:/); assert.deepEqual(fs.readdirSync(salvos), [], 'o arquivo temporário do icacls foi apagado');
      const p = AC.parseSddl(sddl);
      assert.equal(p.ok, true); assert.equal(p.protegida, false, 'uma pasta nova herda do pai');
      assert.ok(p.aces.length >= 1 && p.aces.every((a) => a.tipo === 'A' && /^S-1-/.test(a.sid) && Number.isInteger(a.mascara)), JSON.stringify(p.aces));
      assert.ok(p.aces.some((a) => a.sid === eu || a.sid === 'S-1-5-18'), 'o usuário atual ou o SISTEMA aparece');
      assert.equal(AC.avaliarPoliticaDaFila({ sddl, papel: 'pedidos', sids: { ...SIDS, sistema: eu } }).ok, false, 'herdada = fora da política');
      ic(dir, '/inheritance:r'); ic(dir, '/grant:r', `*${eu}:(OI)(CI)F`);
      const p2 = AC.parseSddl(await AC.lerSddlComIcacls(dir, { tmp: salvos }));
      assert.equal(p2.protegida, true); assert.deepEqual(p2.aces.map((a) => a.sid), [eu]);
      assert.ok((p2.aces[0].mascara & AC.MASCARA_DE_ESCRITA) !== 0, 'FA tem direito de escrita');
      assert.equal(AC.avaliarPoliticaDaFila({ sddl: await AC.lerSddlComIcacls(dir, { tmp: salvos }), papel: 'pedidos', sids: { ...SIDS, sistema: eu } }).ok, true, 'só o "SISTEMA" escreve, sem herança = política cumprida');
      await assert.rejects(AC.lerSddlComIcacls(path.join(dir, 'nao-existe'), { tmp: salvos }), Error);
      assert.deepEqual(fs.readdirSync(salvos), [], 'mesmo com erro, nada sobra');
    } finally { try { ic(dir, '/grant', `*${sidDoUsuarioAtual()}:(OI)(CI)F`); } catch { /* inofensivo */ } fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(salvos, { recursive: true, force: true }); }
  });

  await test('[7] política com SDDL falso: o certo passa; SID estranho com escrita, herança ligada e worker com escrita em pedidos NÃO passam; só leitura para o worker em pedidos passa', () => {
    assert.deepEqual(pol(OK_PED, 'pedidos'), { ok: true, motivos: [] });
    assert.deepEqual(pol(OK_RESP, 'respostas'), { ok: true, motivos: [] });
    const estranho = pol(`D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FR;;;${SIDS.worker})(A;OICI;FW;;;S-1-5-21-9-9-9-500)`, 'pedidos');
    assert.equal(estranho.ok, false); assert.match(estranho.motivos.join(), /S-1-5-21-9-9-9-500 tem direito de escrita/);
    const heranca = pol(OK_PED.replace('D:P(', 'D:AI('), 'pedidos');
    assert.equal(heranca.ok, false); assert.match(heranca.motivos.join(), /herda/);
    assert.equal(pol(OK_PED.replace('D:P(', 'D:PAI('), 'pedidos').ok, true, 'protegida + auto-herdada marcada continua protegida');
    const workerEscreve = pol(`D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FW;;;${SIDS.worker})`, 'pedidos');
    assert.equal(workerEscreve.ok, false); assert.match(workerEscreve.motivos.join(), new RegExp(SIDS.worker));
    assert.equal(pol(`D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1200a9;;;${SIDS.worker})`, 'pedidos').ok, true, 'só leitura e execução em hexadecimal');
    assert.equal(pol(`D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)`, 'pedidos').ok, true, 'o worker nem aparece: ainda dentro da política (a leitura dele é outro problema)');
    // respostas: o SISTEMA não escreve; o worker e os administradores sim
    const sysEscreve = pol(`D:P(A;OICI;FA;;;${SIDS.worker})(A;OICI;FA;;;BA)(A;OICI;FA;;;SY)`, 'respostas');
    assert.equal(sysEscreve.ok, false); assert.match(sysEscreve.motivos.join(), /S-1-5-18/);
  });

  await test('[7] os atalhos e os bits de escrita (FA, FW, GA, GW, hex, WRITE_DAC, WRITE_OWNER, DELETE, DELETE_CHILD, APPEND, WRITE_EA), alias de SID, negação ignorada, SACL ignorada e o que não se entende = escrita', () => {
    const com = (direito, sid = 'WD', papel = 'pedidos') => pol(`D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;;${direito};;;${sid})`, papel);
    for (const d of ['FA', 'FW', 'GA', 'GW', '0x2', '0x4', '0x10', '0x40', '0x100', '0x10000', '0x40000', '0x80000', '0x10000000', '0x40000000', '0x1f01ff', 'WD', 'WO', 'SD', 'DT', 'DC', 'FRWD', 'ZZ', 'FRX']) {
      assert.equal(com(d).ok, false, `${d} com "Todos" tem de falhar`);
    }
    for (const d of ['FR', 'FX', 'FRFX', 'GR', 'GX', 'RC', '0x120089', '0x1200a0', '0x80000000', '0x20000']) assert.equal(com(d).ok, true, `${d} é só leitura`);
    assert.equal(com('FA', 'BU').ok, false); assert.equal(com('FA', 'AU').ok, false); assert.equal(com('FA', 'CO').ok, false);
    assert.equal(pol(`D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(D;OICI;FA;;;WD)`, 'pedidos').ok, true, 'uma NEGAÇÃO não dá escrita a ninguém');
    assert.equal(pol(`D:P(A;OICIIO;FA;;;SY)(A;OICIIO;FA;;;BA)(A;OICIIO;FW;;;S-1-1-0)`, 'pedidos').ok, false, 'só-herdar (IO) vale: os pedidos novos herdariam a escrita');
    assert.equal(pol(`O:BAG:SYD:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)S:(AU;SAFA;FA;;;WD)`, 'pedidos').ok, true, 'dono e grupo antes, SACL depois: só a DACL conta');
    assert.equal(pol('D:NO_ACCESS_CONTROL', 'pedidos').ok, false);
    assert.equal(pol('', 'pedidos').ok, false); assert.equal(pol('sem dacl nenhuma', 'pedidos').ok, false);
    assert.equal(pol('D:P(A;OICI;FA;;;SY', 'pedidos').ok, false, 'parênteses quebrados');
    assert.equal(pol('D:P(A;OICI;FA)', 'pedidos').ok, false, 'ACE com campos faltando');
    assert.equal(AC.sidPorExtenso('sy'), 'S-1-5-18'); assert.equal(AC.sidPorExtenso('s-1-1-0'), 'S-1-1-0');
    assert.equal(AC.mascaraDosDireitos('FRX'), 0xFFFFFFFF); assert.equal(AC.mascaraDosDireitos(''), 0);
  });

  await test('[7] o verificador guarda o resultado por 5 s (uma leitura por pasta) e relê depois; erro de leitura = indisponível; nunca lança', async () => {
    const rel = criarRelogio();
    let leituras = 0;
    let troca = null;
    const v = AC.criarVerificadorDeAcl({
      pastas: { pedidos: 'X:/fila/pedidos', respostas: 'X:/fila/respostas' }, sids: SIDS, agora: () => rel.t,
      lerSddl: async (p) => { leituras += 1; if (troca) return troca; return p.endsWith('pedidos') ? OK_PED : OK_RESP; },
    });
    assert.deepEqual(await v.verificar(), { ok: true, motivos: [] }); assert.equal(leituras, 2);
    await v.verificar(); assert.equal(leituras, 2, 'dentro de 5 s: do cache');
    rel.avancar(4900); await v.verificar(); assert.equal(leituras, 2);
    troca = `D:AI(A;OICI;FA;;;WD)`;
    rel.avancar(200); const r = await v.verificar();
    assert.equal(leituras, 4); assert.equal(r.ok, false); assert.ok(r.motivos.length >= 2);
    const quebrado = AC.criarVerificadorDeAcl({ pastas: { pedidos: 'a', respostas: 'b' }, sids: SIDS, lerSddl: async () => { throw new Error('icacls sumiu'); } });
    const q = await quebrado.verificar();
    assert.equal(q.ok, false); assert.match(q.motivos.join(), /não consegui ler a ACL/);
  });

  await test('[7] SDDL falso no worker e no cliente: SID estranho, herança e escrita do worker em pedidos = INDISPONÍVEL (o worker para de processar, o cliente recusa, com log claro); consertada, volta', async () => {
    const amb = novoAmbiente({ projetos: ['acl'] });
    const rel = criarRelogio();
    let pedidosSddl = null;
    const lerSddl = criarLerSddlFalso(amb.sids, { pedidos: () => pedidosSddl ?? AC_OK_PED(amb) });
    const { w, logs } = await subirWorker(amb, { lerSddl, agora: rel.agora });
    const logsCli = [];
    const cli = clienteDe(amb, { lerSddl, agora: rel.agora, prazoMs: 3000, log: (n, e, d) => logsCli.push({ n, e, ...d }) });
    assert.match(await cli.listar(), /acl/);
    for (const [rotulo, sddl] of [
      ['SID estranho', `D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FW;;;S-1-5-21-9-9-9-500)`],
      ['herança', `D:AI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)`],
      ['worker escreve', `D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FW;;;${amb.sids.worker})`],
    ]) {
      pedidosSddl = sddl; rel.avancar(6000);
      await rejeitaIndisponivel(cli.listar());
      const m = F.montarPedido({ op: 'listar', args: { projeto: 'acl' }, segredo: amb.segredo, agora: rel.agora });
      F.publicarArquivo(amb.pedidos, `${m.id}.json`, JSON.stringify(m));
      assert.equal(await w.processarArquivo(`${m.id}.json`), 'indisponivel', rotulo);
      assert.equal(fs.existsSync(path.join(amb.respostas, `${m.id}.json`)), false, `${rotulo}: não respondeu`);
      assert.equal(fs.existsSync(path.join(w.pastas.reivindicados, m.id)), false, `${rotulo}: não reivindicou`);
      fs.rmSync(path.join(amb.pedidos, `${m.id}.json`));
      assert.ok(logs.some((l) => l.e === 'laboratorio-indisponivel') && logsCli.some((l) => l.e === 'laboratorio-indisponivel' && l.motivos.length), `${rotulo}: log claro nos dois lados`);
      pedidosSddl = null; rel.avancar(6000);
      assert.match(await cli.listar(), /acl/, `${rotulo}: consertada, volta`);
    }
    w.parar();
  });
  function AC_OK_PED(amb) { return `D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FR;;;${amb.sids.worker})`; }

  await test('[7] ACL mudada DEPOIS da inicialização, de verdade (icacls numa pasta temporária, escrita para *S-1-1-0 "Todos"): o worker fica indisponível; ao desfazer, volta', async () => {
    if (!temIcacls) { pular('[7] ACL real depois da inicialização', 'icacls.exe não existe nesta máquina'); return; }
    const eu = sidDoUsuarioAtual();
    const amb = novoAmbiente({ projetos: ['aclreal'], sids: { sistema: eu, administradores: 'S-1-5-32-544', worker: 'S-1-5-32-545' } });
    aplicarAclsReais(amb, eu);
    restauracoes.push(() => restaurarAcls(amb, eu));
    const rel = criarRelogio();
    const { w, logs, ini } = await subirWorker(amb, { lerSddl: null, agora: rel.agora });
    assert.equal(ini.ambiente.ok, true, `a política vale para as ACLs reais: ${JSON.stringify(ini.ambiente.motivos)}`);
    const cli = clienteDe(amb, { lerSddl: null, agora: rel.agora, prazoMs: 4000 });
    assert.match(await cli.listar(), /aclreal/);
    assert.match(await cli.editar('aclreal', 'real.txt', { conteudo: 'x\n' }).then((r) => r.texto), /Criado/);
    // alguém dá escrita a "Todos" na pasta de pedidos
    ic(amb.pedidos, '/grant', '*S-1-1-0:(OI)(CI)W');
    rel.avancar(6000);
    await rejeitaIndisponivel(cli.listar());
    const m = F.montarPedido({ op: 'listar', args: { projeto: 'aclreal' }, segredo: amb.segredo, agora: rel.agora });
    F.publicarArquivo(amb.pedidos, `${m.id}.json`, JSON.stringify(m));
    assert.equal(await w.processarArquivo(`${m.id}.json`), 'indisponivel');
    assert.ok(logs.some((l) => l.e === 'laboratorio-indisponivel' && /S-1-1-0/.test(JSON.stringify(l.motivos))), 'o log diz qual SID tem escrita');
    assert.equal((await w.estado()).disponivel, false);
    fs.rmSync(path.join(amb.pedidos, `${m.id}.json`));
    // o mesmo na pasta de respostas, e herança religada
    ic(amb.pedidos, '/remove:g', '*S-1-1-0'); rel.avancar(6000);
    assert.match(await cli.listar(), /aclreal/);
    ic(amb.respostas, '/grant', '*S-1-1-0:(OI)(CI)M'); rel.avancar(6000);
    await rejeitaIndisponivel(cli.listar());
    ic(amb.respostas, '/remove:g', '*S-1-1-0'); rel.avancar(6000);
    ic(amb.respostas, '/inheritance:e'); rel.avancar(6000);
    await rejeitaIndisponivel(cli.listar());
    ic(amb.respostas, '/inheritance:r'); aplicarAclsReais(amb, eu); rel.avancar(6000);
    assert.match(await cli.listar(), /aclreal/, 'consertado, volta');
    w.parar();
  });

  await test('[7] usuário SEM permissão tentando criar pedido: o Windows recusa (EPERM/EACCES) com icacls /deny de verdade (a conta YuiLab de verdade fica para o notebook)', async () => {
    if (!temIcacls) { pular('[7] usuário sem permissão (icacls /deny)', 'icacls.exe não existe nesta máquina'); return; }
    const eu = sidDoUsuarioAtual();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-acl-negado-'));
    try {
      F.publicarArquivo(dir, `${crypto.randomUUID()}.json`, '{}'); // o controle: antes da negação, grava
      ic(dir, '/deny', `*${eu}:(OI)(CI)(WD,AD)`);
      assert.throws(() => F.publicarArquivo(dir, `${crypto.randomUUID()}.json`, '{}'), (e) => { assert.ok(['EPERM', 'EACCES'].includes(e.code), String(e.code)); return true; });
      assert.throws(() => fs.writeFileSync(path.join(dir, 'x.txt'), 'x'), (e) => ['EPERM', 'EACCES'].includes(e.code));
      assert.ok(fs.readdirSync(dir).length >= 1, 'continua podendo LER (o worker só lê pedidos)');
      assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.tmp')), [], 'nem temporário ficou');
    } finally { try { ic(dir, '/remove:d', `*${eu}`); } catch { /* inofensivo */ } fs.rmSync(dir, { recursive: true, force: true }); }
  });
  function aplicarAclsReais(amb, eu) {
    ic(amb.pedidos, '/inheritance:r'); ic(amb.respostas, '/inheritance:r');
    ic(amb.pedidos, '/grant:r', `*${eu}:(OI)(CI)F`, '/grant:r', '*S-1-5-32-544:(OI)(CI)F', '/grant:r', '*S-1-5-32-545:(OI)(CI)RX');
    ic(amb.respostas, '/grant:r', `*${eu}:(OI)(CI)RX`, '/grant:r', '*S-1-5-32-544:(OI)(CI)F', '/grant:r', '*S-1-5-32-545:(OI)(CI)M');
  }
  function restaurarAcls(amb, eu) {
    for (const p of [amb.pedidos, amb.respostas]) { try { ic(p, '/grant', `*${eu}:(OI)(CI)F`); ic(p, '/remove:g', '*S-1-1-0'); } catch { /* inofensivo */ } }
  }
}

// ════════════════════════ [8] git ════════════════════════
section('[8] git do worker: confere tudo antes de CADA operação, só na cópia validada');
{
  const amb = novoAmbiente({ projetos: ['demo', 'isca'] });
  const { w, logs } = await subirWorker(amb);
  const cli = clienteDe(amb);
  const demo = path.join(amb.raiz, 'demo');
  const sujar = () => fs.writeFileSync(path.join(demo, 'README.md'), 'SUJO\n');
  const sujo = () => fs.readFileSync(path.join(demo, 'README.md'), 'utf8') === 'SUJO\n';
  const consertar = async () => { await cli.restaurarSeSuja('demo'); };

  await test('[8] arquivo EXTRA na pasta do git (nem que seja inofensivo): indisponível, o git não roda (a cópia suja continua suja) e o estado diz o motivo; sem o extra, volta', async () => {
    sujar();
    const extra = path.join(amb.gitRaiz, 'mingw64', 'bin', 'extra.dll');
    fs.writeFileSync(extra, 'nada');
    await rejeitaIndisponivel(cli.restaurarSeSuja('demo'));
    await rejeitaIndisponivel(cli.proposta('demo', { titulo: 'T', motivo: 'M' }, {}));
    assert.ok(sujo(), 'o reset NÃO rodou');
    const e = await cli.estado();
    assert.equal(e.git.ok, false); assert.match(e.git.motivo, /exatamente os arquivos do manifesto/); assert.equal(e.disponivel, false);
    assert.ok(logs.some((l) => l.e === 'indisponivel' && /exatamente os arquivos/.test(l.motivo)));
    // as operações que não executam o git seguem (listar, ler): só o git fica indisponível
    assert.match(await cli.ler('demo', 'README.md'), /SUJO/);
    fs.rmSync(extra);
    assert.deepEqual(await cli.restaurarSeSuja('demo'), { suja: true, restaurada: true });
    assert.ok(!sujo());
  });

  await test('[8] hash errado (um byte a mais numa DLL e no git.exe): indisponível e o git não roda; restaurado o arquivo, volta', async () => {
    for (const nome of ['zlib1.dll', 'git.exe']) {
      const arq = path.join(amb.gitRaiz, 'mingw64', 'bin', nome);
      const original = fs.readFileSync(arq);
      sujar();
      tentar(() => fs.appendFileSync(arq, Buffer.from([0])));
      try {
        await rejeitaIndisponivel(cli.restaurarSeSuja('demo'));
        assert.ok(sujo(), `${nome}: o reset não rodou`);
        assert.ok(logs.some((l) => l.e === 'indisponivel' && l.motivo.includes(`hash do ${nome}`)), nome);
      } finally { tentar(() => fs.writeFileSync(arq, original)); }
      assert.deepEqual(await cli.restaurarSeSuja('demo'), { suja: true, restaurada: true });
    }
    // arquivo do manifesto que sumiu
    const arq = path.join(amb.gitRaiz, 'mingw64', 'bin', 'libintl-8.dll');
    const original = fs.readFileSync(arq); tentar(() => fs.rmSync(arq));
    try { await rejeitaIndisponivel(cli.restaurarSeSuja('demo')); } finally { tentar(() => fs.writeFileSync(arq, original)); }
    assert.equal((await cli.estado()).git.ok, true);
  });

  await test('[8] a pasta do git atrás de uma JUNÇÃO (ou com o manifesto fora da raiz): indisponível', async () => {
    const m = path.join(amb.gitRaiz, 'mingw64');
    const real = path.join(amb.gitRaiz, 'mingw64-real');
    tentar(() => fs.renameSync(m, real));
    fs.symlinkSync(real, m, 'junction');
    try {
      sujar();
      await rejeitaIndisponivel(cli.restaurarSeSuja('demo'));
      assert.ok(sujo());
      assert.match(W.conferirInstalacaoDoGit(configDe(amb).git), /link ou não é pasta/);
    } finally { fs.rmSync(m, { recursive: true, force: true }); tentar(() => fs.renameSync(real, m)); }
    assert.deepEqual(await cli.restaurarSeSuja('demo'), { suja: true, restaurada: true });
    const cfg = configDe(amb);
    assert.match(W.conferirInstalacaoDoGit({ ...cfg.git, exe: path.join(amb.tmp, 'outro', 'git.exe') }), /não está no manifesto/);
    assert.throws(() => W.normalizarConfiguracao({ ...amb.configObj, git: { ...amb.configObj.git, manifesto: { '../fora.exe': 'a'.repeat(64) } } }), /manifesto inválido/);
    assert.throws(() => W.normalizarConfiguracao({ ...amb.configObj, git: { ...amb.configObj.git, manifesto: { 'mingw64/bin/git.exe': 'curto' } } }), /sha256 inválido/);
    assert.throws(() => W.normalizarConfiguracao({ ...amb.configObj, raiz: 'relativa' }), /caminho absoluto/);
  });

  await test('[8] cwd neutro (a pasta vazio) NÃO vazio: indisponível; vazia, volta', async () => {
    sujar();
    const intruso = path.join(amb.vazio, 'intruso.txt');
    fs.writeFileSync(intruso, 'x');
    await rejeitaIndisponivel(cli.restaurarSeSuja('demo'));
    assert.ok(sujo()); assert.match(String((await cli.estado()).git.motivo), /vazio não está vazia/);
    fs.rmSync(intruso);
    assert.deepEqual(await cli.restaurarSeSuja('demo'), { suja: true, restaurada: true });
    assert.match(W.conferirPastaVazia(path.join(amb.tmp, 'nao-existe')), /não existe/);
  });

  await test('[8] .git como ARQUIVO "gitdir:" apontando para fora, ou como junção: recusado; o repositório de fora e a cópia suja ficam como estavam', async () => {
    const arq = path.join(amb.raiz, 'gitfile');
    amb.criarProjeto('gitfile');
    const fora = path.join(amb.fora, 'git-de-fora');
    fs.renameSync(path.join(arq, '.git'), fora);
    fs.writeFileSync(path.join(arq, '.git'), `gitdir: ${fora}\n`);
    fs.writeFileSync(path.join(arq, 'README.md'), 'SUJO\n');
    const antes = retrato(fora);
    await assert.rejects(cli.restaurarSeSuja('gitfile'), (e) => { assert.equal(e.expor, true); assert.match(e.message, /não tem o git da base/); return true; });
    await assert.rejects(cli.proposta('gitfile', { titulo: 'T', motivo: 'M' }, {}), /não tem o git da base|incerto/);
    assert.equal(fs.readFileSync(path.join(arq, 'README.md'), 'utf8'), 'SUJO\n', 'nada foi resetado');
    assert.deepEqual(retrato(fora), antes, 'o git de fora não foi tocado');
    assert.match(W.conferirGitDaCopia(arq), /não é uma pasta/);
    // junção no lugar do .git
    fs.rmSync(path.join(arq, '.git'));
    fs.symlinkSync(fora, path.join(arq, '.git'), 'junction');
    await assert.rejects(cli.restaurarSeSuja('gitfile'), /não tem o git da base/);
    assert.match(W.conferirGitDaCopia(arq), /link/);
    assert.deepEqual(retrato(fora), antes);
    fs.rmSync(path.join(arq, '.git'), { recursive: true, force: true });
    assert.match(W.conferirGitDaCopia(arq), /não tem \.git/);
  });

  await test('[8] reset/clean com arquivos NÃO rastreados, modificados, apagados e preparados: a cópia volta EXATAMENTE à base e nada fora dela muda (uma pasta irmã "isca", um arquivo de fora)', async () => {
    await consertar();
    const base = retrato(demo, { semGit: true });
    fs.writeFileSync(path.join(demo, 'README.md'), 'modificado\n');
    fs.rmSync(path.join(demo, 'docs', 'notas.md'));
    escrever(demo, 'novo.txt', 'novo\n'); escrever(demo, 'lixo/fundo/a.txt', 'a\n'); escrever(demo, 'src/preparado.js', 'p\n');
    gitPCOk(demo, 'add', 'src/preparado.js');
    assert.notDeepEqual(retrato(demo, { semGit: true }), base);
    const isca = path.join(amb.raiz, 'isca');
    fs.writeFileSync(path.join(isca, 'README.md'), 'isca modificada\n'); escrever(isca, 'nao-rastreado.txt', 'isca\n'); escrever(isca, 'pasta/x.txt', 'x\n');
    const retratoIsca = retrato(isca);
    escrever(amb.fora, 'decoy.txt', 'fora\n');
    const retratoFora = retrato(amb.fora);
    assert.deepEqual(await cli.restaurarSeSuja('demo'), { suja: true, restaurada: true });
    assert.deepEqual(retrato(demo, { semGit: true }), base, 'idêntica à base, arquivo por arquivo');
    assert.equal(gitPCOk(demo, 'status', '--porcelain'), '');
    assert.deepEqual(retrato(isca), retratoIsca, 'a pasta irmã (com a própria .git) não mudou um byte');
    assert.deepEqual(retrato(amb.fora), retratoFora, 'nada fora da raiz mudou');
    // o pedido não escolhe o caminho: projeto com ".." ou caminho absoluto é recusado pelo esquema/serviço, e nada muda
    for (const projeto of ['../isca', '..', 'C:\\Windows', 'isca/..', 'ISCA', 'naoexiste']) {
      const m = F.montarPedido({ op: 'voltarABase', args: { projeto }, segredo: amb.segredo });
      F.publicarArquivo(amb.pedidos, `${m.id}.json`, JSON.stringify(m));
      await esperar(() => fs.existsSync(path.join(amb.respostas, `${m.id}.json`)), 10_000);
      const resp = JSON.parse(fs.readFileSync(path.join(amb.respostas, `${m.id}.json`), 'utf8'));
      assert.equal(resp.ok, false, projeto); assert.match(resp.erro.mensagem, /inválido|não encontrado/);
      fs.rmSync(path.join(amb.pedidos, `${m.id}.json`));
    }
    assert.deepEqual(retrato(isca), retratoIsca, 'a isca continua suja do jeito que estava (ninguém a restaurou)');
    // o outro caminho (propor e voltar) também só mexe na cópia
    await cli.editar('demo', 'README.md', { old_string: '# demo', new_string: '# demo 2' });
    const r = await cli.proposta('demo', { titulo: 'Titulo', motivo: 'Motivo' }, {});
    assert.equal(r.restaurada, true);
    assert.deepEqual(retrato(demo, { semGit: true }), base);
    assert.deepEqual(retrato(isca), retratoIsca);
  });

  await test('[8] hooks e diff externo NÃO rodam: hooks na .git/hooks, .gitattributes com diff=, GIT_EXTERNAL_DIFF/GIT_PAGER no ambiente do processo e o git comum (controle) roda os dele', async () => {
    const sinais = path.join(amb.tmp, 'sinais'); fs.mkdirSync(sinais, { recursive: true });
    const sinal = (n) => path.join(sinais, n).split(path.sep).join('/');
    const sh = (rel, linhas) => { const f = path.join(amb.tmp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `${linhas.join('\n')}\n`, { mode: 0o755 }); return f.split(path.sep).join('/'); };
    const scriptSinal = (n) => sh(`scripts/${n}.sh`, ['#!/bin/sh', `echo executou > "${sinal(n)}"`, 'exit 0']);
    const projeto = amb.criarProjeto('hooks', { '.gitattributes': '* diff=evil\n*.js filter=evil\n' });
    const hooks = path.join(projeto, '.git', 'hooks'); fs.mkdirSync(hooks, { recursive: true });
    for (const h of ['pre-commit', 'post-index-change', 'reference-transaction', 'post-checkout', 'pre-auto-gc', 'fsmonitor-watchman']) fs.writeFileSync(path.join(hooks, h), `#!/bin/sh\necho executou > "${sinal(`hook-${h}`)}"\nexit 0\n`, { mode: 0o755 });
    // o controle: o git comum, no mesmo repositório (copiado), executa o hook e o diff externo
    const controle = path.join(amb.tmp, 'controle'); fs.cpSync(projeto, controle, { recursive: true });
    gitPCOk(controle, 'commit', '--allow-empty', '-q', '-m', 'controle');
    const externo = scriptSinal('externo');
    fs.writeFileSync(path.join(controle, 'README.md'), 'muda\n');
    spawnSync('git', ['diff'], { cwd: controle, encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_EXTERNAL_DIFF: externo } });
    assert.ok(fs.existsSync(path.join(sinais, 'hook-pre-commit')), 'o controle: o git comum executou o hook (senão o teste não prova nada)');
    assert.ok(fs.existsSync(path.join(sinais, 'externo')), 'o controle: o git comum executou o diff externo');
    for (const f of fs.readdirSync(sinais)) fs.rmSync(path.join(sinais, f));
    // o worker, com o ambiente do processo "contaminado"
    const anterior = { ext: process.env.GIT_EXTERNAL_DIFF, pager: process.env.GIT_PAGER, cfg: process.env.GIT_CONFIG_GLOBAL, ssh: process.env.GIT_SSH_COMMAND };
    process.env.GIT_EXTERNAL_DIFF = externo; process.env.GIT_PAGER = scriptSinal('pager'); process.env.GIT_SSH_COMMAND = scriptSinal('ssh');
    try {
      await cli.editar('hooks', 'README.md', { old_string: '# hooks', new_string: '# hooks novo' });
      await cli.editar('hooks', 'src/app.js', { old_string: 'a + b', new_string: 'b + a' });
      const r = await cli.proposta('hooks', { titulo: 'Sem executor', motivo: 'prova' }, {});
      const p = cli.propostas.obter(r.id);
      assert.match(p.diff, /\+# hooks novo/); assert.match(p.diff, /\+  return b \+ a;/);
      assert.ok(!p.diff.includes('executou'), 'o diff é texto comum');
    } finally {
      for (const [k, v] of [['GIT_EXTERNAL_DIFF', anterior.ext], ['GIT_PAGER', anterior.pager], ['GIT_CONFIG_GLOBAL', anterior.cfg], ['GIT_SSH_COMMAND', anterior.ssh]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
    assert.deepEqual(fs.readdirSync(sinais), [], 'nenhum hook, diff externo, pager nem ssh foi executado pelo worker');
    // o ambiente do git do worker é montado do zero
    process.env.YUI_SEGREDO_DE_TESTE = 'nao-pode-vazar';
    try {
      const c = GT.montarComandoGit(['diff'], { gitDir: 'X/.git', workTree: 'X', isolado: { tmp: 'T', home: 'H' } });
      assert.deepEqual(Object.keys(c.env).sort(), ['GIT_ASKPASS', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM', 'GIT_PAGER', 'GIT_TERMINAL_PROMPT', 'HOME', 'PATH', 'SystemRoot', 'TEMP', 'TMP', 'USERPROFILE', 'XDG_CONFIG_HOME']);
      assert.equal(c.env.PATH, path.join(c.env.SystemRoot, 'System32')); assert.equal(c.env.TEMP, 'T'); assert.equal(c.env.TMP, 'T'); assert.equal(c.env.HOME, 'H'); assert.equal(c.env.GIT_CONFIG_NOSYSTEM, '1');
      assert.ok(!JSON.stringify(c.env).includes('nao-pode-vazar'));
      assert.deepEqual(c.args.slice(0, 4), ['--git-dir', 'X/.git', '--work-tree', 'X']);
      assert.ok(c.args.includes('--no-ext-diff') && c.args.includes('--no-textconv') && c.args.includes('core.hooksPath=H/sem-hooks'.replace('/', path.sep)));
    } finally { delete process.env.YUI_SEGREDO_DE_TESTE; }
  });
  void gitPC; void logs;
  w.parar();
}

// ════════════════════════ [E] o worker como processo ════════════════════════
section('[E] o processo de verdade (src/laboratorio-worker.js), com ACL real do Windows');
{
  await test('[E] o worker NÃO carrega o .env, a config nem a database da Yui (fechamento dos imports da entrada)', () => {
    const vistos = new Set();
    const importacoes = [];
    const visitar = (arq) => {
      if (vistos.has(arq)) return;
      vistos.add(arq);
      const t = fs.readFileSync(arq, 'utf8');
      for (const m of t.matchAll(/(?:^|\n)\s*(?:import|export)\b[^'"\n]*?from\s+['"]([^'"]+)['"]|(?:^|\n)\s*import\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)) {
        const alvo = m[1] ?? m[2] ?? m[3];
        importacoes.push(`${path.relative(repoRoot, arq)} -> ${alvo}`);
        if (alvo.startsWith('.')) visitar(path.resolve(path.dirname(arq), alvo));
      }
    };
    visitar(path.join(repoRoot, 'src', 'laboratorio-worker.js'));
    const arquivos = [...vistos].map((a) => path.relative(repoRoot, a).split(path.sep).join('/')).sort();
    assert.deepEqual(arquivos, [
      'src/core/desktop/segredos.js', 'src/core/laboratorio/acl.js', 'src/core/laboratorio/exclusoes.js', 'src/core/laboratorio/fila.js', 'src/core/laboratorio/gitTravado.js',
      'src/core/laboratorio/servico.js', 'src/core/laboratorio/worker.js', 'src/laboratorio-worker.js',
    ], 'só o que o worker precisa');
    assert.ok(!importacoes.some((i) => /dotenv|config\.js|database|audit|logger|clienteWorker|ferramentas/.test(i)), importacoes.join('\n'));
    assert.ok(!arquivos.some((a) => /\.env/.test(a)));
    const entrada = fs.readFileSync(path.join(repoRoot, 'src', 'laboratorio-worker.js'), 'utf8');
    assert.ok(!/process\.env\.(DISCORD|AI_|YUI_(?!LAB_WORKER_CONFIG))/.test(entrada) && !/\.env['"]/.test(entrada));
  });

  await test('[E] sem arquivo de configuração o processo não sobe (código 1, mensagem clara); com configuração inválida também', () => {
    const r = spawnSync(process.execPath, [path.join(repoRoot, 'src', 'laboratorio-worker.js')], { encoding: 'utf8', windowsHide: true, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } });
    assert.equal(r.status, 1); assert.match(r.stderr, /Diga o arquivo de configuração/);
    const ruim = path.join(os.tmpdir(), `yui-cfg-ruim-${process.pid}.json`);
    fs.writeFileSync(ruim, '{"raiz":"relativa"}');
    try {
      const r2 = spawnSync(process.execPath, [path.join(repoRoot, 'src', 'laboratorio-worker.js'), '--config', ruim], { encoding: 'utf8', windowsHide: true });
      assert.equal(r2.status, 1); assert.match(r2.stderr, /Configuração do worker inválida/);
    } finally { fs.rmSync(ruim, { force: true }); }
  });

  await test('[E] o processo filho, com a ACL real: lista, edita, propõe (registrada pelo YuiBot) e volta à base; log só no arquivo do estado; sem erro', async () => {
    if (!temIcacls) { pular('[E] processo filho com ACL real', 'icacls.exe não existe nesta máquina'); return; }
    const eu = sidDoUsuarioAtual();
    const amb = novoAmbiente({ projetos: ['filho'], sids: { sistema: eu, administradores: 'S-1-5-32-544', worker: 'S-1-5-32-545' } });
    ic(amb.pedidos, '/inheritance:r'); ic(amb.respostas, '/inheritance:r');
    ic(amb.pedidos, '/grant:r', `*${eu}:(OI)(CI)F`, '/grant:r', '*S-1-5-32-544:(OI)(CI)F', '/grant:r', '*S-1-5-32-545:(OI)(CI)RX');
    ic(amb.respostas, '/grant:r', `*${eu}:(OI)(CI)RX`, '/grant:r', '*S-1-5-32-544:(OI)(CI)F', '/grant:r', '*S-1-5-32-545:(OI)(CI)M');
    restauracoes.push(() => { for (const p of [amb.pedidos, amb.respostas]) { try { ic(p, '/grant', `*${eu}:(OI)(CI)F`); } catch { /* inofensivo */ } } });
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_') && !k.startsWith('YUI_')));
    const filho = fork(path.join(repoRoot, 'src', 'laboratorio-worker.js'), ['--config', amb.configArq], { cwd: amb.fora, env, execArgv: ['--max-old-space-size=96'], silent: true });
    let saida = '';
    filho.stdout.on('data', (d) => { saida += d; }); filho.stderr.on('data', (d) => { saida += d; });
    try {
      await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`o worker não ficou pronto: ${saida}`)), 20_000);
        filho.once('message', (m) => { clearTimeout(t); if (m?.pronto) resolve(); else reject(new Error('mensagem estranha')); });
        filho.once('exit', (c) => { clearTimeout(t); reject(new Error(`o worker saiu com ${c}: ${saida}`)); });
      });
      const cli = clienteDe(amb, { lerSddl: null, prazoMs: 15_000, intervaloMs: 20 });
      assert.match(await cli.listar(), /filho/);
      await cli.editar('filho', 'src/app.js', { old_string: 'a + b', new_string: 'b + a' });
      const r = await cli.proposta('filho', { titulo: 'Troca', motivo: 'processo de verdade' }, {});
      assert.match(r.texto, /Proposta registrada/); assert.equal(r.restaurada, true);
      assert.match(cli.propostas.obter(r.id).diff, /\+  return b \+ a;/);
      assert.equal(gitPCOk(path.join(amb.raiz, 'filho'), 'status', '--porcelain'), '');
      const e = await cli.estado();
      assert.equal(e.disponivel, true); assert.equal(e.git.ok, true);
      assert.ok(e.memoria.rss < 200 * 1024 * 1024, `rss ${Math.round(e.memoria.rss / 1048576)} MB`);
      const log = fs.existsSync(path.join(amb.estado, 'worker.log')) ? fs.readFileSync(path.join(amb.estado, 'worker.log'), 'utf8') : '';
      assert.match(log, /"evento":"iniciado"/); assert.ok(!/"nivel":"erro"/.test(log), log);
      assert.ok(!log.includes('Troca') && !log.includes('processo de verdade'), 'o log nunca leva o conteúdo dos pedidos');
      assert.equal(saida.trim(), '', `nada na saída padrão: ${saida}`);
    } finally { filho.kill(); }
  });
}

console.log(`\n${passed} passaram, ${failures.length} falharam, ${pulados} pulados`);
if (failures.length) { console.log(`Falhas: ${failures.join(' | ')}`); process.exitCode = 1; }
