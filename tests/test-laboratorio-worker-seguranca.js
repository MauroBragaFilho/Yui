// Laboratório da Yui, YuiLab Worker (01/12/2026): ACL das pastas da fila, git do worker e o processo de verdade, sobre projetos FICTÍCIOS em pastas temporárias.
// Grupos: [7] ACL (parse de SDDL real, política com SDDL falso, ACL mudada DEPOIS da inicialização, "usuário sem permissão" de verdade com icacls /deny) |
//         [8] git (arquivo extra, hash errado, link, cwd não vazio, .git "gitdir:", reset/clean só na cópia, hooks e diff externo) | [E] o worker como processo filho (src/laboratorio-worker.js).
// As ACLs de verdade só são mexidas em pastas temporárias dos próprios testes e desfeitas no fim. O teste com a conta YuiLab de verdade fica para o notebook (scripts/laboratorio/testar-isolamento-worker.ps1).
// Execução: npm run test:laboratorioworkerseguranca   (node tests/test-laboratorio-worker-seguranca.js)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  abrirNode, criarLerSddlFalso, criarRelogio, escrever, esperar, git_do_pc_existe, gitPC, gitPCOk, imp, montarAmbiente, repoRoot, retrato, sidDoUsuarioAtual, SID_WORKER_FALSO,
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
const FT = await imp('src/core/laboratorio/ferramentas.js');
const L = await imp('src/core/laboratorio/servico.js');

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

  await test('[7] o cliente confere a ACL da fila com a pasta temporária DELE, nunca com o tmp do worker (no Neon a conta da Yui não escreve em C:\\YuiLab\\tmp e o laboratório ficava sempre indisponível)', async () => {
    if (!temIcacls) { pular('[7] cliente com a pasta temporária dele', 'icacls.exe não existe nesta máquina (não é Windows)'); return; }
    const amb = novoAmbiente();
    const eu = sidDoUsuarioAtual();
    const salvos = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-acl-cliente-'));
    try {
      // a fila com a ACL REAL dentro da política (protegida, só "eu" no papel do SISTEMA e do worker) e o tmp do worker numa pasta que não existe: o cliente não grava lá
      for (const p of [amb.pedidos, amb.respostas]) { ic(p, '/inheritance:r'); ic(p, '/grant:r', `*${eu}:(OI)(CI)F`); }
      const base = configDe(amb);
      const config = { ...base, tmp: path.join(amb.tmp, 'tmp-do-worker-sem-acesso'), sids: { ...base.sids, sistema: eu, worker: eu } };
      const logs = [];
      const cli = C.criarClienteWorker({ env: { DATABASE_DIR: amb.db }, config, agora: agoraReal, prazoMs: 300, intervaloMs: 20, tmpDoCliente: salvos, log: (n, e, d) => logs.push({ n, e, ...d }) });
      await rejeitaIndisponivel(cli.listar()); // sem worker: passa da ACL, grava o pedido e não tem resposta
      assert.equal(logs.some((l) => l.e === 'laboratorio-indisponivel'), false, `a conferência da ACL não podia falhar: ${JSON.stringify(logs)}`);
      assert.ok(logs.some((l) => l.e === 'sem-resposta' && l.op === 'listar'), JSON.stringify(logs));
      assert.equal(fs.existsSync(config.tmp), false, 'nada foi criado no tmp do worker');
      assert.deepEqual(fs.readdirSync(salvos), [], 'o arquivo do icacls foi apagado da pasta do cliente');
    } finally { fs.rmSync(salvos, { recursive: true, force: true }); }
  });

  await test('[7] o log do cliente do laboratório: "[Laboratório] evento (motivos)", só o que o código monta, sem controle, com corte e segredo oculto; e as ferramentas passam o log ao cliente', () => {
    assert.equal(FT.linhaDoLogDoLab('laboratorio-indisponivel', { motivos: ['pedidos: não consegui ler a ACL (x)', 'respostas: a DACL herda permissões (não está protegida)'] }),
      '[Laboratório] laboratorio-indisponivel (motivos: pedidos: não consegui ler a ACL (x) | respostas: a DACL herda permissões (não está protegida))');
    assert.equal(FT.linhaDoLogDoLab('sem-resposta', { id: 'abc', op: 'listar' }), '[Laboratório] sem-resposta (id: abc; op: listar)');
    assert.equal(FT.linhaDoLogDoLab('pedido-nao-gravado'), '[Laboratório] pedido-nao-gravado');
    assert.equal(FT.linhaDoLogDoLab('evento\nfalso', { erro: 'linha1\nlinha2\u0007' }), '[Laboratório] eventofalso (erro: linha1 linha2 )');
    assert.ok(FT.linhaDoLogDoLab('x', { erro: 'a'.repeat(2000) }).length <= '[Laboratório] x ()'.length + 600);
    const comChave = FT.linhaDoLogDoLab('worker-sem-configuracao', { erro: 'token=ghp_0123456789abcdefghijABCDEFGHIJ0123456789' });
    assert.ok(!comChave.includes('ghp_0123456789abcdefghijABCDEFGHIJ0123456789'), comChave);
    const fonte = fs.readFileSync(path.join(repoRoot, 'src', 'core', 'laboratorio', 'ferramentas.js'), 'utf8');
    assert.match(fonte, /criarClienteWorker\(\{ env, log: logDoClienteDoLab \}\)/, 'laboratorioDoProcesso passa o log ao cliente');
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

// ════════════════════════ [8b] diretório do git (rev-parse --absolute-git-dir) ═══════════════════
section('[8b] o git NUNCA resolve o diretório administrativo para fora da cópia autorizada (testes executáveis)');
{
  const ehIndisponivel = (e) => { assert.equal(e.message, INDISPONIVEL); assert.equal(e.expor, true); assert.equal(e.indisponivel, true); return true; };
  const ganchos = { aposConferencia: null, aposVerificacao: null };
  const amb = novoAmbiente({ projetos: ['demo'] });
  const { w, logs } = await subirWorker(amb, { comecar: false, ganchos: { aposConferencia: (x) => ganchos.aposConferencia?.(x), aposVerificacao: (x) => ganchos.aposVerificacao?.(x) } });
  const baseDe = (nome) => path.join(fs.realpathSync.native(amb.raiz), nome);
  /** Um repositório "de fora" (com um commit), para provar que nada nele muda nem um byte. */
  const repoDeFora = (nome) => {
    const dir = path.join(amb.fora, nome);
    fs.mkdirSync(dir, { recursive: true });
    escrever(dir, 'segredo.txt', 'não mexer\n');
    gitPCOk(dir, 'init', '-q', '--template='); gitPCOk(dir, 'config', 'user.name', 'F'); gitPCOk(dir, 'config', 'user.email', 'f@exemplo.invalid'); gitPCOk(dir, 'add', '-A'); gitPCOk(dir, 'commit', '-q', '-m', 'fora', '--no-verify');
    return dir;
  };
  const rejeitaRecusa = (p) => assert.rejects(p, (e) => { assert.equal(e.expor, true); assert.match(e.message, /indispon|não tem o git da base|não é a do laboratório/); return true; });
  const ARGS_DE_ESCRITA = [['status', '--porcelain'], ['add', '-A'], ['reset', '-q', '--hard', 'HEAD'], ['clean', '-fdq']];
  const sujar = (copia) => fs.writeFileSync(path.join(copia, 'README.md'), 'SUJO\n');
  const sujo = (copia) => fs.readFileSync(path.join(copia, 'README.md'), 'utf8') === 'SUJO\n';

  await test('[8b] (a) .git normal: funciona (status, restaurar) e o git confirma o mesmo diretório', async () => {
    const demo = baseDe('demo');
    assert.equal(W.conferirGitDaCopia(demo), null);
    const r = await w.executarGit(demo, ['rev-parse', '--path-format=absolute', '--absolute-git-dir', '--git-common-dir']);
    assert.equal(r.ok, true); assert.equal(W.diretorioDoGitConfere(r.saida, path.join(demo, '.git')), null);
    sujar(demo);
    const v = await w.lab.voltarABase('demo', { sempre: true });
    assert.equal(v.restaurada, true); assert.equal(gitPCOk(demo, 'status', '--porcelain'), '');
    assert.ok(!logs.some((l) => l.e === 'indisponivel'), 'nenhuma indisponibilidade registrada');
  });

  await test('[8b] (b) .git como ARQUIVO "gitdir:" (caminho ABSOLUTO e RELATIVO, para fora): indisponível, e o repositório de fora fica idêntico', async () => {
    const fora = repoDeFora('fora-b');
    const antes = retrato(fora);
    for (const modo of ['absoluto', 'relativo']) {
      const copia = amb.criarProjeto(`gitfile-${modo}`);
      fs.renameSync(path.join(copia, '.git'), path.join(amb.fora, `git-${modo}`));
      const alvo = path.join(fora, '.git');
      fs.writeFileSync(path.join(copia, '.git'), `gitdir: ${modo === 'absoluto' ? alvo : path.relative(copia, alvo).replace(/\\/g, '/')}\n`);
      sujar(copia);
      assert.match(W.conferirGitDaCopia(copia), /não é uma pasta/);
      for (const args of ARGS_DE_ESCRITA) await assert.rejects(w.executarGit(copia, args), ehIndisponivel, `${modo}: git ${args[0]}`);
      await rejeitaRecusa(w.lab.voltarABase(`gitfile-${modo}`, { sempre: true }));
      await rejeitaRecusa(w.lab.prepararProposta(`gitfile-${modo}`, {}));
      assert.ok(sujo(copia), 'nada foi resetado');
      assert.deepEqual(retrato(fora), antes, `${modo}: o repositório de fora não mudou nem um byte`);
    }
    assert.ok(logs.some((l) => l.e === 'indisponivel'), 'o motivo ficou no log');
  });

  await test('[8b] (c) .git como JUNÇÃO para um repositório de fora: indisponível, repositório de fora idêntico; e o rev-parse do git sozinho também mostra que o diretório é outro (segunda camada)', async () => {
    const fora = repoDeFora('fora-c');
    const antes = retrato(fora);
    const copia = amb.criarProjeto('juncao');
    fs.renameSync(path.join(copia, '.git'), path.join(amb.fora, 'git-juncao'));
    fs.symlinkSync(path.join(fora, '.git'), path.join(copia, '.git'), 'junction');
    sujar(copia);
    assert.match(W.conferirGitDaCopia(copia), /link/);
    for (const args of ARGS_DE_ESCRITA) await assert.rejects(w.executarGit(copia, args), ehIndisponivel, `git ${args[0]}`);
    await rejeitaRecusa(w.lab.voltarABase('juncao', { sempre: true }));
    assert.ok(sujo(copia));
    assert.deepEqual(retrato(fora), antes, 'o repositório de fora não mudou');
    // segunda camada: só o `rev-parse` (somente leitura) do git, sem a conferência do sistema de arquivos, já mostraria que o diretório é outro
    const r = await GT.gitDoLaboratorio(['rev-parse', '--path-format=absolute', '--absolute-git-dir', '--git-common-dir'], { cwd: amb.vazio, gitDir: path.join(copia, '.git'), workTree: copia, programa: amb.gitExe, isolado: { tmp: amb.gitTmp, home: path.join(amb.estado, 'git-home') } });
    assert.equal(r.ok, true, r.erro);
    assert.match(W.diretorioDoGitConfere(r.saida, path.join(copia, '.git')) ?? '', /não é o da cópia/, `o git resolveu para: ${r.saida}`);
    assert.deepEqual(retrato(fora), antes, 'o rev-parse não grava');
  });

  await test('[8b] (d) diretório externo por variável ou configuração: GIT_DIR/GIT_WORK_TREE/GIT_INDEX_FILE herdados NÃO têm efeito; core.worktree e commondir para fora = recusado; o de fora fica idêntico', async () => {
    const fora = repoDeFora('fora-d');
    const antes = retrato(fora);
    const demo = baseDe('demo');
    const guardado = {};
    const chaves = { GIT_DIR: path.join(fora, '.git'), GIT_WORK_TREE: fora, GIT_INDEX_FILE: path.join(fora, '.git', 'index'), GIT_COMMON_DIR: path.join(fora, '.git'), GIT_OBJECT_DIRECTORY: path.join(fora, '.git', 'objects'), GIT_CEILING_DIRECTORIES: amb.fora };
    for (const [k, v] of Object.entries(chaves)) { guardado[k] = process.env[k]; process.env[k] = v; }
    try {
      sujar(demo);
      const st = await w.executarGit(demo, ['status', '--porcelain']);
      assert.equal(st.ok, true); assert.match(st.saida, /README\.md/, 'o status é o da cópia (não o do repositório de fora)'); assert.ok(!/segredo\.txt/.test(st.saida));
      const d = await w.executarGit(demo, ['rev-parse', '--path-format=absolute', '--absolute-git-dir']);
      assert.equal(W.diretorioDoGitConfere(`${d.saida}\n${d.saida}`, path.join(demo, '.git')), null, 'o git usa o .git da cópia, não o GIT_DIR do ambiente');
      assert.equal((await w.lab.voltarABase('demo', { sempre: true })).restaurada, true);
      assert.deepEqual(retrato(fora), antes, 'com GIT_DIR herdado, o repositório de fora não mudou nem um byte');
    } finally { for (const k of Object.keys(chaves)) { if (guardado[k] === undefined) delete process.env[k]; else process.env[k] = guardado[k]; } }
    // core.worktree apontando para fora, no config da cópia: o --work-tree da linha de comando manda (ou o serviço recusa a cópia suspeita); o de fora não muda de jeito nenhum
    const cw = amb.criarProjeto('cw');
    fs.appendFileSync(path.join(cw, '.git', 'config'), `[core]\n\tworktree = ${fora.replace(/\\/g, '/')}\n`);
    sujar(cw);
    const rcw = await w.executarGit(cw, ['status', '--porcelain']).then((r) => ({ ok: true, r }), (e) => ({ ok: false, e }));
    if (rcw.ok) assert.ok(/README\.md/.test(rcw.r.saida) && !/segredo\.txt/.test(rcw.r.saida), `status: ${rcw.r.saida}`); else ehIndisponivel(rcw.e);
    await rejeitaRecusa(w.lab.voltarABase('cw', { sempre: true }));
    assert.ok(sujo(cw), 'nada foi resetado na cópia suspeita');
    assert.deepEqual(retrato(fora), antes, 'com core.worktree para fora, o repositório de fora não mudou');
    // .git/commondir para fora (levaria objetos e refs para outro repositório): o --git-common-dir diverge
    const cd = amb.criarProjeto('cd');
    fs.writeFileSync(path.join(cd, '.git', 'commondir'), `${path.join(fora, '.git')}\n`);
    for (const args of ARGS_DE_ESCRITA) await assert.rejects(w.executarGit(cd, args), ehIndisponivel, `commondir: git ${args[0]}`);
    assert.deepEqual(retrato(fora), antes, 'com commondir para fora, o repositório de fora não mudou');
  });

  await test('[8b] (e) caminho relativo e absoluto para a mesma pasta: só vale se o real bater (raiz com ".", "..", barras e maiúsculas funciona; relativo é recusado; saída relativa do git nunca vale)', async () => {
    const real = fs.realpathSync.native(amb.raiz);
    const demo = path.join(real, 'demo');
    const esperado = path.join(demo, '.git');
    const bate = (s) => W.diretorioDoGitConfere(s, esperado);
    const f = (p) => p.replace(/\\/g, '/');
    assert.equal(bate(`${esperado}\n${esperado}`), null);
    assert.equal(bate(`${f(esperado)}\n${f(esperado)}`), null, 'o git imprime com barras normais');
    assert.equal(bate(`${esperado.toUpperCase()}\n${esperado.toLowerCase()}`), null, 'maiúsculas não importam no Windows');
    assert.equal(bate(`${path.join(demo, 'src', '..', '.git')}\n${esperado}`), null, 'segmento ".." que volta ao mesmo lugar');
    assert.match(bate('./.git\n./.git'), /relativo/, 'relativo NUNCA vale, nem resolvendo para o mesmo lugar'); assert.match(bate('..\\demo\\.git\n..\\demo\\.git'), /relativo/);
    assert.match(bate('.git\n.git'), /relativo/);
    assert.match(bate(`${esperado}\n${path.join(amb.fora, '.git')}`), /não é o da cópia/, 'o commondir fora');
    assert.match(bate(`${path.join(amb.fora, '.git')}\n${esperado}`), /não é o da cópia/);
    assert.match(bate(`${esperado}`), /inesperada/, 'faltou a segunda linha'); assert.match(bate(''), /inesperada/); assert.match(bate(`${esperado}\n${esperado}\nextra`), /inesperada/);
    assert.match(bate(`${esperado}-outro\n${esperado}-outro`), /não é o da cópia/);
    assert.match(bate(`${demo}\n${demo}`), /não é o da cópia/, 'a pasta da cópia não é o diretório do .git');
    // configuração: raiz relativa é recusada; formas absolutas equivalentes funcionam no worker de verdade
    assert.throws(() => W.normalizarConfiguracao({ ...amb.configObj, raiz: 'projetos' }), /caminho absoluto/);
    assert.throws(() => W.normalizarConfiguracao({ ...amb.configObj, raiz: '.\\projetos' }), /caminho absoluto/);
    const formas = [`${amb.raiz}${path.sep}`, path.join(amb.raiz, '.'), path.join(amb.raiz, '..', 'projetos'), amb.raiz.replace(/\\/g, '/'), amb.raiz.toUpperCase()];
    const antesFora = retrato(amb.fora);
    for (const raiz of formas) {
      const w2 = W.criarWorker({ config: W.normalizarConfiguracao({ ...amb.configObj, raiz }), lerSddl: criarLerSddlFalso(amb.sids), agora: agoraReal, log: () => {} });
      sujar(demo);
      assert.equal((await w2.lab.voltarABase('demo', { sempre: true })).restaurada, true, `raiz ${raiz}`);
      assert.equal(gitPCOk(demo, 'status', '--porcelain'), '');
    }
    assert.deepEqual(retrato(amb.fora), antesFora);
    // uma pasta que NÃO é filha direta da raiz declarada nunca roda git
    await assert.rejects(w.executarGit(path.join(amb.fora, 'fora-b'), ['status', '--porcelain']), ehIndisponivel);
    await assert.rejects(w.executarGit(path.join(demo, 'src'), ['status', '--porcelain']), ehIndisponivel);
  });

  await test('[8b] (f) .git TROCADO durante a operação (junção para um repositório de fora, depois da conferência e antes do git): indisponível, o de fora não muda nem um byte; os comandos que gravam conferem de novo depois', async () => {
    const fora = repoDeFora('fora-f');
    const antes = retrato(fora);
    const trocar = (copia, nome) => {
      fs.renameSync(path.join(copia, '.git'), path.join(amb.fora, `aside-${nome}`));
      fs.symlinkSync(path.join(fora, '.git'), path.join(copia, '.git'), 'junction');
    };
    // f1) a troca acontece depois da conferência do sistema de arquivos e ANTES do git: nenhum comando (nem os de gravação) chega a rodar
    for (const [i, args] of ARGS_DE_ESCRITA.entries()) {
      const copia = amb.criarProjeto(`troca1-${i}`);
      sujar(copia);
      let chamadas = 0;
      ganchos.aposConferencia = () => { chamadas += 1; if (chamadas === 1) trocar(copia, `1-${i}`); };
      await assert.rejects(w.executarGit(copia, args), ehIndisponivel, `git ${args[0]}`);
      ganchos.aposConferencia = null;
      assert.equal(chamadas, 1);
      assert.match(W.conferirGitDaCopia(copia), /link/);
      assert.ok(sujo(copia), 'nada foi resetado');
      assert.deepEqual(retrato(fora), antes, `troca antes da verificação (${args[0]}): o repositório de fora não mudou nem um byte`);
      // o laboratório fica indisponível para essa cópia enquanto o .git for a junção, inclusive pelas operações de alto nível
      await rejeitaRecusa(w.lab.voltarABase(`troca1-${i}`, { sempre: true }));
      await rejeitaRecusa(w.lab.prepararProposta(`troca1-${i}`, {}));
    }
    // f2) a operação inteira (voltarABase: status, reset --hard, clean) com a troca no PRIMEIRO comando
    {
      const copia = amb.criarProjeto('troca2');
      sujar(copia);
      let n = 0;
      ganchos.aposConferencia = () => { n += 1; if (n === 1) trocar(copia, '2'); };
      await rejeitaRecusa(w.lab.voltarABase('troca2', { sempre: true }));
      ganchos.aposConferencia = null;
      assert.deepEqual(retrato(fora), antes, 'voltarABase com troca: o de fora não mudou');
      assert.ok(sujo(copia));
    }
    // f3) a troca no instante entre o rev-parse e o comando de gravação (janela mínima): a conferência DEPOIS detecta e o laboratório fica indisponível.
    //     (o comando é um `reset -q` sem nada preparado: o teste prova a DETECÇÃO; a janela entre o rev-parse e o exec existe e está no documento de segurança)
    {
      const copia = amb.criarProjeto('troca3');
      let n = 0;
      ganchos.aposVerificacao = () => { n += 1; if (n === 1) trocar(copia, '3'); };
      await assert.rejects(w.executarGit(copia, ['reset', '-q']), ehIndisponivel);
      ganchos.aposVerificacao = null;
      assert.equal(n, 1);
      assert.ok(logs.some((l) => l.e === 'indisponivel' && /depois do comando/.test(l.motivo ?? '')), 'o log diz que foi a conferência de depois');
      await assert.rejects(w.executarGit(copia, ['status', '--porcelain']), ehIndisponivel, 'segue indisponível enquanto o .git for a junção');
    }
  });

  await test('[8b] os ganchos de teste só entram por OPÇÃO do criarWorker: nenhuma variável de ambiente os liga, e a entrada de produção não passa opção nenhuma', () => {
    const fonteW = fs.readFileSync(path.join(repoRoot, 'src', 'core', 'laboratorio', 'worker.js'), 'utf8');
    const fonteEntrada = fs.readFileSync(path.join(repoRoot, 'src', 'laboratorio-worker.js'), 'utf8');
    assert.ok(!/process\.env[^;\n]*ganchos|ganchos[^;\n]*process\.env/i.test(fonteW), 'sem env ligando gancho');
    assert.ok(!/ganchos/.test(fonteEntrada), 'a entrada de produção não injeta gancho');
    const w3 = W.criarWorker({ config: configDe(amb), lerSddl: criarLerSddlFalso(amb.sids), agora: agoraReal, log: () => {} });
    assert.equal(typeof w3.executarGit, 'function');
  });
  w.parar();
}

// ════════════════════════ [2c] o ciclo e as rotas, em modo worker, sem segunda rota até a raiz ═══════════════════
section('[2c] modo worker: TODA leitura da raiz passa pelo worker (o YuiBot não lê a pasta do laboratório)');
{
  await test('[2c] varredura do fonte: só servico.js (serviço local) e worker.js tocam a raiz, os projetos cadastrados e o manifesto; ciclo, discord, ferramentas, github, cliente, rotas e o resto não', () => {
    const PADRAO = /raizDoLab|YUI_LAB_RAIZ|YUI_LAB_PROJETOS|projetosDoLaboratorio|lerManifestoValido|baseDoProjeto|copiasDoLaboratorio|RAIZ_PADRAO|motivoDaRaizInsegura|resolverCaminho/;
    const achados = [];
    const andar = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { andar(p); continue; }
        if (!/\.(js|mjs)$/.test(e.name)) continue;
        if (PADRAO.test(fs.readFileSync(p, 'utf8'))) achados.push(path.relative(repoRoot, p).split(path.sep).join('/'));
      }
    };
    andar(path.join(repoRoot, 'src'));
    assert.deepEqual(achados.sort(), ['src/core/laboratorio/copiaNaHora.js', 'src/core/laboratorio/servico.js', 'src/core/laboratorio/worker.js'], 'quem toca a raiz');
    // o ciclo só fala com `lab.projetos()` e `lab.copias()`
    const ciclo = fs.readFileSync(path.join(repoRoot, 'src', 'core', 'laboratorio', 'ciclo.js'), 'utf8');
    assert.match(ciclo, /lab\.projetos\(\)/); assert.match(ciclo, /lab\.copias\(\)/);
    // o YuiBot em modo worker também não importa o serviço local nem o worker: o cliente só usa o que NÃO toca a raiz
    const cliente = fs.readFileSync(path.join(repoRoot, 'src', 'core', 'laboratorio', 'clienteWorker.js'), 'utf8');
    assert.ok(!/from '\.\/worker\.js'/.test(cliente), 'o cliente não importa o worker');
  });

  await test('[2c] o resultado "projetos" da fila é conferido por inteiro: cópias fora do formato (hash curto, nome que não está em nomes, chave a mais, número negativo) = resposta inválida', () => {
    const ok = { nomes: ['demo'], copias: [{ nome: 'demo', hashDaLista: 'a'.repeat(64), data: '2026-12-01T12:00:00Z', arquivosCopiados: 4, foraTotal: 0 }] };
    assert.equal(F.conferirResultado('projetos', ok), null);
    assert.equal(F.conferirResultado('projetos', { nomes: [], copias: [] }), null);
    const ruim = (copia) => F.conferirResultado('projetos', { nomes: ['demo'], copias: [{ ...ok.copias[0], ...copia }] });
    assert.match(ruim({ hashDaLista: 'abc' }), /copias inválidas/); assert.match(ruim({ nome: 'outro' }), /copias inválidas/);
    assert.match(ruim({ arquivosCopiados: -1 }), /copias inválidas/); assert.match(ruim({ foraTotal: 1.5 }), /copias inválidas/); assert.match(ruim({ extra: 1 }), /copias inválidas/);
    assert.match(ruim({ data: 'x'.repeat(41) }), /copias inválidas/); assert.match(ruim({ nome: '../x' }), /copias inválidas/);
    assert.match(F.conferirResultado('projetos', { nomes: ['demo'] }), /forma do resultado/, 'sem "copias" não vale');
    assert.match(F.conferirResultado('projetos', { nomes: ['demo'], copias: 'x' }), /copias inválidas/);
    assert.match(F.conferirResultado('projetos', { nomes: ['demo'], copias: [], mais: 1 }), /forma do resultado/);
  });

  await test('[2c] o ciclo (planejar, rodar, sob pedido, aviso de cópia nova), as ferramentas yui_lab_* e a disponibilidade, com o worker em OUTRO processo e a raiz do YuiBot inexistente: só pelo cliente, e nenhum acesso do YuiBot à pasta do laboratório', async () => {
    if (!temIcacls) { pular('[2c] ciclo em modo worker com ACL real', 'icacls.exe não existe nesta máquina'); return; }
    const CIC = await imp('src/core/laboratorio/ciclo.js');
    const eu = sidDoUsuarioAtual();
    const amb = novoAmbiente({ projetos: ['ciclo2'], sids: { sistema: eu, administradores: 'S-1-5-32-544', worker: 'S-1-5-32-545' } });
    ic(amb.pedidos, '/inheritance:r'); ic(amb.respostas, '/inheritance:r');
    ic(amb.pedidos, '/grant:r', `*${eu}:(OI)(CI)F`, '/grant:r', '*S-1-5-32-544:(OI)(CI)F', '/grant:r', '*S-1-5-32-545:(OI)(CI)RX');
    ic(amb.respostas, '/grant:r', `*${eu}:(OI)(CI)RX`, '/grant:r', '*S-1-5-32-544:(OI)(CI)F', '/grant:r', '*S-1-5-32-545:(OI)(CI)M');
    restauracoes.push(() => { for (const p of [amb.pedidos, amb.respostas]) { try { ic(p, '/grant', `*${eu}:(OI)(CI)F`); } catch { /* inofensivo */ } } });
    const envFilho = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_') && !k.startsWith('YUI_')));
    const filho = abrirNode(path.join(repoRoot, 'src', 'laboratorio-worker.js'), ['--config', amb.configArq], { cwd: amb.fora, env: envFilho, execArgv: ['--max-old-space-size=96'] });
    let saida = '';
    filho.stdout.on('data', (d) => { saida += d; }); filho.stderr.on('data', (d) => { saida += d; });
    // o fs que o YuiBot usa: conta (e guarda) qualquer acesso a um caminho dentro da raiz REAL do laboratório
    const raizMin = amb.raiz.toLowerCase().replace(/\\/g, '/');
    const acessos = [];
    const originais = {};
    const METODOS = ['readFileSync', 'readdirSync', 'statSync', 'lstatSync', 'existsSync', 'openSync', 'opendirSync', 'accessSync', 'readlinkSync', 'writeFileSync', 'appendFileSync', 'mkdirSync', 'renameSync', 'unlinkSync', 'rmSync', 'copyFileSync'];
    const ligarEspiao = () => {
      for (const m of METODOS) {
        originais[m] = fs[m];
        fs[m] = function espiao(...a) { const p = a[0]; if (typeof p === 'string' && p.toLowerCase().replace(/\\/g, '/').includes(raizMin)) acessos.push(`${m} ${p}`); return originais[m].apply(this, a); };
      }
      originais.realpathSync = fs.realpathSync; originais.native = fs.realpathSync.native;
      fs.realpathSync = Object.assign(function espiaoReal(...a) { const p = a[0]; if (typeof p === 'string' && p.toLowerCase().replace(/\\/g, '/').includes(raizMin)) acessos.push(`realpathSync ${p}`); return originais.realpathSync.apply(this, a); }, { native: function espiaoNativo(...a) { const p = a[0]; if (typeof p === 'string' && p.toLowerCase().replace(/\\/g, '/').includes(raizMin)) acessos.push(`realpathSync.native ${p}`); return originais.native.apply(this, a); } });
    };
    const desligarEspiao = () => { for (const m of METODOS) if (originais[m]) fs[m] = originais[m]; if (originais.realpathSync) fs.realpathSync = originais.realpathSync; };
    try {
      await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`o worker não ficou pronto: ${saida}`)), 20_000);
        filho.once('message', (m) => { clearTimeout(t); if (m?.pronto) resolve(); else reject(new Error('mensagem estranha')); });
        filho.once('exit', (c) => { clearTimeout(t); reject(new Error(`o worker saiu com ${c}: ${saida}`)); });
      });
      // o ambiente do YuiBot: modo worker, a raiz do laboratório NÃO existe aqui (e nem poderia ser lida)
      const raizInexistente = path.join(amb.fora, 'raiz-que-nao-existe');
      const env = { YUI_LAB: 'ativo', YUI_LAB_MODO: 'worker', YUI_LAB_WORKER_CONFIG: amb.configArq, YUI_LAB_RAIZ: raizInexistente, DATABASE_DIR: amb.db, YUI_FUSO: 'America/Cuiaba' };
      assert.equal(fs.existsSync(raizInexistente), false);
      FT.esquecerLaboratoriosDoProcesso();
      const dms = []; const auditoria = []; const chamadas = [];
      const roteiro = (i) => (i === 0 ? { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'yui_lab_listar', arguments: '{}' } }] }
        : i === 1 ? { role: 'assistant', content: null, tool_calls: [{ id: 'c2', type: 'function', function: { name: 'yui_lab_ler', arguments: JSON.stringify({ projeto: 'ciclo2', caminho: 'README.md' }) } }] }
          : { role: 'assistant', content: 'li o README, nada a propor' });
      const ciclo = CIC.criarCiclo({ env, deps: {
        modelo: async ({ messages }) => { const i = chamadas.length; chamadas.push(messages.length); return { message: roteiro(i), usage: null, via: 'dubl', modelo: 'dubl' }; },
        enviar: async (t) => { dms.push(t); return true; }, auditar: (ev, c, d) => auditoria.push({ ev, ...d }),
        servidorDeps: { aprovacoes: () => ({ avisarDono: async () => true }) },
      } });
      assert.equal(L.labDisponivel(env), true, 'em modo worker a disponibilidade só olha a configuração, o segredo e a fila');
      ligarEspiao();
      let r; let plano; let desconhecido; let avisos; let ferramenta; let lerFerramenta; let sob;
      try {
        plano = await ciclo.planejar({});
        desconhecido = await ciclo.planejar({ pedido: 'nao-existe' });
        r = await ciclo.rodar({ origem: 'madrugada' });
        avisos = await ciclo.avisarCopiasNovas();
        const defs = FT.definicoesDoLaboratorio({ env, avisarDono: async () => true });
        const listar = defs.find((d) => d.id === 'lab_listar'); const ler = defs.find((d) => d.id === 'lab_ler');
        assert.equal(listar.disponivel({ role: 'OWNER' }), true); assert.equal(listar.disponivel({ role: 'GUEST' }), false);
        ferramenta = await listar.executar({}, { role: 'OWNER' });
        lerFerramenta = await ler.executar({ projeto: 'ciclo2', caminho: 'src/app.js' }, { role: 'OWNER' });
        sob = await ciclo.iniciarSobPedido({ projeto: 'ciclo2' });
        for (let k = 0; k < 400 && (ciclo.estaRodando() || dms.length < 2); k += 1) await new Promise((x) => setTimeout(x, 25));
        fs.existsSync(path.join(amb.raiz, 'controle-do-espiao')); // CONTROLE: o espião enxerga um acesso à raiz
      } finally { desligarEspiao(); }
      assert.deepEqual(plano, { ok: true, projeto: 'ciclo2' });
      assert.equal(desconhecido.ok, false); assert.equal(desconhecido.motivo, 'projeto-desconhecido'); assert.deepEqual(desconhecido.projetos, ['ciclo2']);
      assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.projeto, 'ciclo2'); assert.equal(r.erro, null);
      assert.deepEqual(auditoria.find((a) => a.etapa === 'fim').lidos.sort(), ['README.md']);
      assert.deepEqual(avisos, { avisadas: 1 }); assert.match(dms[0], /^Laboratório atualizado: 4 arquivos de ciclo2; 0 ficaram de fora por segurança/);
      assert.match(ferramenta, /ciclo2 \(4 arquivos, copiado em 2026-12-01\)/); assert.match(lerFerramenta, /export function soma/);
      assert.deepEqual(sob, { ok: true, projeto: 'ciclo2' });
      assert.ok(dms.some((d) => /^Análise do laboratório \(só leitura\): ciclo2/.test(d)), `resumo da análise: ${JSON.stringify(dms)}`);
      assert.deepEqual(acessos.filter((a) => !/controle-do-espiao/.test(a)), [], 'o YuiBot não tocou a pasta do laboratório');
      assert.ok(acessos.some((a) => /controle-do-espiao/.test(a)), 'o espião funciona (o controle foi visto)');
      const estado = JSON.parse(fs.readFileSync(CIC.arquivoDoEstado(env), 'utf8'));
      assert.match(estado.projetos.ciclo2.hash, /^[0-9a-f]{64}$/, 'o hash da cópia veio do worker');
      // sem o worker (processo parado): o ciclo e as rotas ficam INDISPONÍVEIS, nunca caem para a leitura direta
    } finally { desligarEspiao(); filho.kill(); }
    const semWorker = CIC.criarCiclo({ env: { YUI_LAB: 'ativo', YUI_LAB_MODO: 'worker', YUI_LAB_WORKER_CONFIG: amb.configArq, YUI_LAB_RAIZ: amb.raiz, DATABASE_DIR: amb.db }, deps: { laboratorio: clienteDe(amb, { lerSddl: null, prazoMs: 600, intervaloMs: 20 }), enviar: async () => true } });
    const p2 = await semWorker.planejar({});
    assert.equal(p2.ok, false); assert.equal(p2.motivo, 'indisponivel', 'com o worker parado o ciclo não lê a raiz por conta própria, mesmo com YUI_LAB_RAIZ apontando para ela');
    assert.deepEqual(await semWorker.avisarCopiasNovas(), { avisadas: 0 });
  });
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
      'src/core/desktop/segredos.js', 'src/core/laboratorio/acl.js', 'src/core/laboratorio/caminhoSeguro.js', 'src/core/laboratorio/copiaNaHora.js', 'src/core/laboratorio/detectorCopia.js', 'src/core/laboratorio/exclusoes.js', 'src/core/laboratorio/fila.js', 'src/core/laboratorio/gitTravado.js',
      'src/core/laboratorio/modo.js', 'src/core/laboratorio/servico.js', 'src/core/laboratorio/worker.js', 'src/core/laboratorio/workerConfig.js', 'src/laboratorio-worker.js',
    ], 'só o que o worker precisa');
    assert.ok(!importacoes.some((i) => /dotenv|config\.js|database|audit|logger|clienteWorker|ferramentas/.test(i)), importacoes.join('\n'));
    assert.ok(!arquivos.some((a) => /\.env/.test(a)));
    // o script de ativação copia EXATAMENTE esse fechamento para C:\YuiLab\worker\app: faltar um módulo = worker que não sobe
    const ativar = fs.readFileSync(path.join(repoRoot, 'scripts', 'laboratorio', 'ativar-worker.ps1'), 'utf8');
    const bloco = ativar.match(/\$ARQUIVOS_DO_WORKER\s*=\s*@\(([\s\S]*?)\)/);
    assert.ok(bloco, 'achei a lista $ARQUIVOS_DO_WORKER no ativar-worker.ps1');
    const copiados = [...bloco[1].matchAll(/'([^']+)'/g)].map((m) => m[1].split('\\').join('/')).sort();
    assert.deepEqual(copiados, arquivos, 'o ativar-worker.ps1 copia o fechamento inteiro dos imports do worker, nem mais nem menos');
    const entrada = fs.readFileSync(path.join(repoRoot, 'src', 'laboratorio-worker.js'), 'utf8');
    assert.ok(!/process\.env\.(DISCORD|AI_|YUI_(?!LAB_WORKER_CONFIG))/.test(entrada) && !/\.env['"]/.test(entrada));
  });

  await test('[E] o ativar-worker.ps1 respeita os limites do Windows (descrição da conta local com no máximo 48 caracteres)', () => {
    const ativar = fs.readFileSync(path.join(repoRoot, 'scripts', 'laboratorio', 'ativar-worker.ps1'), 'utf8');
    const descricoes = [...ativar.matchAll(/New-LocalUser\b[^\n]*?-Description\s+'([^']*)'/g)].map((m) => m[1]);
    assert.ok(descricoes.length >= 1, 'achei o New-LocalUser com -Description');
    for (const d of descricoes) assert.ok(d.length <= 48, `descrição com ${d.length} caracteres (o New-LocalUser recusa acima de 48): ${d}`);
  });

  await test('[E] a cópia que o ativar-worker.ps1 monta em worker\\app sobe sozinha (todos os imports resolvem fora do repositório)', () => {
    const ativar = fs.readFileSync(path.join(repoRoot, 'scripts', 'laboratorio', 'ativar-worker.ps1'), 'utf8');
    const bloco = ativar.match(/\$ARQUIVOS_DO_WORKER\s*=\s*@\(([\s\S]*?)\)/);
    const lista = [...bloco[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    const app = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-worker-app-'));
    try {
      for (const rel of lista) {
        const destino = path.join(app, ...rel.split('\\'));
        fs.mkdirSync(path.dirname(destino), { recursive: true });
        fs.copyFileSync(path.join(repoRoot, ...rel.split('\\')), destino);
      }
      fs.writeFileSync(path.join(app, 'package.json'), '{ "type": "module" }'); // o mesmo que o script grava
      const r = spawnSync(process.execPath, [path.join(app, 'src', 'laboratorio-worker.js')], { cwd: app, encoding: 'utf8', windowsHide: true, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } });
      assert.doesNotMatch(r.stderr, /ERR_MODULE_NOT_FOUND|Cannot find module/, r.stderr);
      assert.equal(r.status, 1); assert.match(r.stderr, /Diga o arquivo de configuração/, 'chegou até a leitura da configuração: os módulos todos carregaram');
    } finally { fs.rmSync(app, { recursive: true, force: true }); }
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
    const filho = abrirNode(path.join(repoRoot, 'src', 'laboratorio-worker.js'), ['--config', amb.configArq], { cwd: amb.fora, env, execArgv: ['--max-old-space-size=96'] });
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
