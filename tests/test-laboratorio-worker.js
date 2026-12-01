// Laboratório da Yui, YuiLab Worker (01/12/2026): a fila de arquivos entre o YuiBot e o worker, ponta a ponta, sobre projetos FICTÍCIOS em pastas temporárias.
// Grupos: [1] ponta a ponta (cliente -> fila -> worker -> git) | [2] HMAC e validação estrita | [3] arquivo parcial | [4] arquivo trocado durante o processamento |
//         [5] junção e link na fila | [6] pedidos simultâneos e repetidos | [9] recuperação. (ACL e git: tests/test-laboratorio-worker-seguranca.js; memória: scripts/laboratorio/medir-worker.mjs)
// O worker roda em processo (o mesmo código de src/laboratorio-worker.js); a ACL é lida por uma função falsa (a de verdade é testada no outro arquivo). Nada de rede, nada de produção.
// Execução: npm run test:laboratorioworker   (node tests/test-laboratorio-worker.js)
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  APP_ORIGINAL, criarLerSddlFalso, esperar, escrever, git_do_pc_existe, gitPC, gitPCOk, imp, montarAmbiente, repoRoot,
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

const F = await imp('src/core/laboratorio/fila.js');
const W = await imp('src/core/laboratorio/worker.js');
const C = await imp('src/core/laboratorio/clienteWorker.js');
const L = await imp('src/core/laboratorio/servico.js');
const FT = await imp('src/core/laboratorio/ferramentas.js');

const ambientes = [];
const novoAmbiente = (o) => { const a = montarAmbiente(o); ambientes.push(a); return a; };
process.on('exit', () => { for (const a of ambientes) a.limpar(); });

const agoraReal = () => new Date();
const configDe = (amb) => W.normalizarConfiguracao(amb.configObj);
const clienteDe = (amb, o = {}) => C.criarClienteWorker({ env: { DATABASE_DIR: amb.db }, config: configDe(amb), lerSddl: criarLerSddlFalso(amb.sids), agora: agoraReal, prazoMs: 8000, intervaloMs: 10, ...o });
/** Sobe um worker em processo. `comecar: false` = só a inicialização (os testes chamam processarArquivo à mão). */
async function subirWorker(amb, { comecar = true, ...o } = {}) {
  const logs = [];
  const w = W.criarWorker({ config: configDe(amb), lerSddl: criarLerSddlFalso(amb.sids), agora: agoraReal, log: (n, e, d) => logs.push({ n, e, ...d }), ...o });
  const ini = await w.iniciar();
  if (comecar) w.comecar();
  return { w, logs, ini };
}
const pedidoDe = (amb, op, args = {}, o = {}) => F.montarPedido({ op, args, segredo: amb.segredo, agora: o.agora ?? agoraReal, id: o.id, nonce: o.nonce });
const publicar = (amb, msg) => { F.publicarArquivo(amb.pedidos, `${msg.id}.json`, JSON.stringify(msg)); return `${msg.id}.json`; };
const respostaDe = (amb, id) => { try { return JSON.parse(fs.readFileSync(path.join(amb.respostas, `${id}.json`), 'utf8')); } catch { return null; } };
const jsonsEm = (pasta) => fs.readdirSync(pasta).filter((n) => n.endsWith('.json'));
const motivoNoLog = (logs, id, inicio) => logs.some((l) => l.e === 'pedido-recusado' && l.id === id && String(l.motivo).startsWith(inicio));
const lerDisco = (amb, projeto, rel) => fs.readFileSync(path.join(amb.raiz, projeto, ...rel.split('/')), 'utf8');

console.log('YuiLab Worker (laboratório da Yui)');

// ════════════════════════ [1] ponta a ponta ════════════════════════
section('[1] a fila no lugar do pipe: cliente -> pedidos -> worker -> git -> respostas -> cliente');
{
  const amb = novoAmbiente({ projetos: ['demo'] });
  const { w, logs } = await subirWorker(amb);
  const cli = clienteDe(amb);
  const dms = [];
  const avisar = async (t) => { dms.push(t); return true; };

  await test('[1] listar, ler e buscar pela fila, com segredo oculto e o mesmo texto do serviço local', async () => {
    assert.match(await cli.listar(), /demo/);
    const pasta = await cli.listar('demo', '');
    assert.match(pasta, /src\//); assert.match(pasta, /README\.md/);
    assert.ok(!/\.git\b/.test(pasta.replace('.gitattributes', '')), 'o .git não aparece');
    const lido = await cli.ler('demo', 'src/app.js');
    assert.match(lido, /1\texport function soma/);
    assert.match(await cli.ler('demo', 'src/app.js', { offset: 2, limite: 1 }), /2\t {2}return a \+ b;/);
    const achados = await cli.buscar('demo', 'achei-me');
    assert.match(achados, /src\/outro\.js:1/); assert.match(achados, /docs\/notas\.md:2/);
    // o mesmo texto que o serviço local (sobre a mesma pasta) devolve
    const local = L.criarLaboratorio({ env: { YUI_LAB: 'ativo', YUI_LAB_RAIZ: amb.raiz, DATABASE_DIR: amb.db } });
    assert.equal(await cli.ler('demo', 'src/app.js'), await local.ler('demo', 'src/app.js'));
    assert.equal(await cli.buscar('demo', 'achei-me'), await local.buscar('demo', 'achei-me'));
    await assert.rejects(cli.ler('demo', '../fora.txt'), (e) => { assert.match(e.message, /\.\./); assert.equal(e.expor, true); return true; });
    await assert.rejects(cli.ler('demo', '.env'), /sens/);
    await assert.rejects(cli.ler('demo', '.git/config'), /\.git/);
  });

  await test('[1] editar pela fila (só a cópia); proposta REGISTRADA pelo YuiBot (database), depois a cópia volta à base; o worker nunca toca a database', async () => {
    const ed = await cli.editar('demo', 'src/app.js', { old_string: 'return a + b;', new_string: 'return Number(a) + Number(b);' });
    assert.match(ed.texto, /Editado: demo\/src\/app\.js/); assert.equal(ed.rel, 'src/app.js'); assert.equal(ed.criou, false);
    assert.match(lerDisco(amb, 'demo', 'src/app.js'), /Number\(a\) \+ Number\(b\)/);
    const novo = await cli.editar('demo', 'src/novo.js', { conteudo: 'export const novo = 1;\n' });
    assert.equal(novo.criou, true);
    assert.deepEqual(gitPCOk(path.join(amb.raiz, 'demo'), 'status', '--porcelain').split('\n').map((l) => l.trim()).sort(), ['?? src/novo.js', 'M src/app.js']);
    const r = await cli.proposta('demo', { titulo: 'Somar como número', problema: 'soma texto', motivo: 'converter antes de somar', riscos: 'nenhum', comoTestar: 'soma("1","2")' }, { avisar });
    assert.match(r.texto, /Proposta registrada \(id [0-9a-f]{12}\)/); assert.match(r.texto, /2 arquivo\(s\)/); assert.match(r.texto, /A cópia voltou ao estado da base\./);
    assert.equal(r.restaurada, true); assert.equal(r.avisado, true); assert.equal(dms.length, 1); assert.match(dms[0], /Somar como número \(demo\)/);
    const p = cli.propostas.obter(r.id);
    assert.equal(p.projeto, 'demo'); assert.equal(p.estado, 'aberta');
    assert.match(p.diff, /\+  return Number\(a\) \+ Number\(b\);/); assert.match(p.diff, /\+export const novo = 1;/);
    assert.match(p.base.commit, /^[0-9a-f]{40}$/); assert.match(p.base.manifesto, /^[0-9a-f]{64}$/); assert.equal(p.origem, 'a'.repeat(40));
    assert.equal(L.hashDaProposta(p), p.hash, 'o hash fecha com o que foi guardado');
    assert.deepEqual([...p.arquivos].sort(), ['A src/novo.js', 'M src/app.js']);
    // a cópia voltou exatamente à base
    assert.equal(lerDisco(amb, 'demo', 'src/app.js'), APP_ORIGINAL);
    assert.ok(!fs.existsSync(path.join(amb.raiz, 'demo', 'src', 'novo.js')));
    assert.equal(gitPCOk(path.join(amb.raiz, 'demo'), 'status', '--porcelain'), '');
    // a proposta mora na database do YuiBot; o worker não tem database
    assert.ok(fs.existsSync(path.join(amb.db, 'lab-propostas', `${r.id}.json`)));
    assert.ok(!fs.existsSync(path.join(amb.estado, 'lab-propostas')) && !fs.existsSync(path.join(amb.estado, 'lab-pendencias.json')));
    // o YuiBot apagou os próprios pedidos; só o worker apaga respostas (depois de 10 min)
    assert.deepEqual(jsonsEm(amb.pedidos), []);
  });

  await test('[1] voltarABase (restaurarSeSuja): copia limpa = não suja; com edição = suja e restaurada; anotar fica no YuiBot e só vale para projeto cadastrado no worker', async () => {
    assert.deepEqual(await cli.restaurarSeSuja('demo'), { suja: false, restaurada: true });
    await cli.editar('demo', 'README.md', { old_string: '# demo', new_string: '# demo editado' });
    assert.deepEqual(await cli.restaurarSeSuja('demo'), { suja: true, restaurada: true });
    assert.equal(lerDisco(amb, 'demo', 'README.md'), '# demo\n');
    const a = await cli.anotar('demo', { titulo: 'achado do teste', detalhe: 'src/app.js:2' });
    assert.equal(a.repetida, false); assert.equal(cli.pendencias.listar('demo').length, 1);
    await assert.rejects(cli.anotar('naoexiste', { titulo: 'x' }), /não encontrado/);
    await assert.rejects(cli.anotar('../x', { titulo: 'x' }), /inválido/);
    assert.equal(cli.pendencias.listar('naoexiste').length, 0);
  });

  await test('[1] as ferramentas yui_lab_* funcionam com o cliente (inclusive o anotar assíncrono); sem YUI_LAB_MODO o processo usa o cliente (fail-closed); o serviço local só com YUI_LAB_MODO=local explícito', async () => {
    const defs = FT.definicoesDoLaboratorio({ env: { YUI_LAB: 'ativo' }, deps: { laboratorio: cli, auditar: () => {} }, avisarDono: async () => true });
    const por = (id) => defs.find((d) => d.id === id);
    const ctx = { role: 'OWNER' };
    assert.match(await por('lab_listar').executar({}, ctx), /demo/);
    assert.match(await por('lab_ler').executar({ projeto: 'demo', caminho: 'src/app.js' }, ctx), /soma/);
    assert.match(await por('lab_anotar').executar({ projeto: 'demo', titulo: 'pelo catálogo' }, ctx), /Pendência anotada/);
    await por('lab_editar').executar({ projeto: 'demo', caminho: 'docs/notas.md', old_string: 'notas', new_string: 'notas novas' }, ctx);
    assert.match(await por('lab_proposta').executar({ projeto: 'demo', titulo: 'Notas', problema: 'p', motivo: 'm' }, ctx), /Proposta registrada/);
    // a escolha do modo
    FT.esquecerLaboratoriosDoProcesso();
    const base = { YUI_LAB: 'ativo', YUI_LAB_RAIZ: amb.raiz, DATABASE_DIR: amb.db, YUI_LAB_WORKER_CONFIG: amb.configArq };
    assert.equal(C.modoDoLab({}), 'worker'); assert.equal(C.modoDoLab({ YUI_LAB_MODO: 'local' }), 'local'); assert.equal(C.modoDoLab({ YUI_LAB_MODO: ' WORKER ' }), 'worker');
    assert.equal(FT.laboratorioDoProcesso({ ...base, YUI_LAB_MODO: 'worker' }).modo, 'worker');
    const local = FT.laboratorioDoProcesso({ ...base, YUI_LAB_MODO: 'local' });
    assert.equal(local.modo, undefined); assert.equal(typeof local.restaurarSeSuja, 'function');
    assert.equal(FT.laboratorioDoProcesso({ ...base }).modo, 'worker', 'sem YUI_LAB_MODO: worker, nunca o serviço local');
    FT.esquecerLaboratoriosDoProcesso();
  });

  await test('[1] o worker responde de verdade com o estado (sem interrompidas, git e ACL ok) e as respostas ficam no máximo 10 min', async () => {
    const e = await cli.estado();
    assert.equal(e.disponivel, true); assert.equal(e.git.ok, true); assert.equal(e.acl.ok, true); assert.deepEqual(e.interrompidas, []);
    assert.ok(e.memoria.rss > 0 && e.memoria.heapUsed > 0);
    assert.ok(jsonsEm(amb.respostas).length > 0, 'as respostas ficam para o worker apagar');
    const velha = path.join(amb.respostas, `${crypto.randomUUID()}.json`);
    fs.writeFileSync(velha, '{}'); fs.utimesSync(velha, new Date(Date.now() - 11 * 60_000), new Date(Date.now() - 11 * 60_000));
    const recente = path.join(amb.respostas, `${crypto.randomUUID()}.json`);
    fs.writeFileSync(recente, '{}');
    assert.equal(F.apagarAntigos(amb.respostas, { idadeMs: F.VALIDADE_DAS_RESPOSTAS_MS }) >= 1, true);
    assert.ok(!fs.existsSync(velha) && fs.existsSync(recente), 'só a de mais de 10 min foi apagada');
    assert.ok(!logs.some((l) => l.n === 'erro'), `sem erro no log: ${JSON.stringify(logs.filter((l) => l.n === 'erro'))}`);
  });
  w.parar();
}

// ════════════════════════ [2] HMAC e validação estrita ════════════════════════
section('[2] HMAC e validação estrita: nada é executado sem passar por tudo');
{
  const amb = novoAmbiente({ projetos: ['hmac'] });
  const { w, logs } = await subirWorker(amb, { comecar: false });
  const marca = (k) => path.join(amb.raiz, 'hmac', `marca-${k}.txt`);
  /** Um pedido de `editar` que cria uma marca: se ela existir, o pedido foi EXECUTADO. */
  const pedidoMarca = (k, o = {}) => pedidoDe(amb, 'editar', { projeto: 'hmac', caminho: `marca-${k}.txt`, conteudo: 'x\n' }, o);
  const assinar = (m) => ({ ...m, mac: F.calcularMac(amb.segredo, m) });
  const recusado = async (k, msg, motivo) => {
    const nome = publicar(amb, msg);
    assert.equal(await w.processarArquivo(nome), 'recusado', k);
    assert.ok(!fs.existsSync(marca(k)), `${k}: não executou`);
    assert.ok(motivoNoLog(logs, msg.id, motivo), `${k}: log com o motivo "${motivo}" (${JSON.stringify(logs.filter((l) => l.id === msg.id))})`);
  };

  await test('[2] mac certo: executa e responde com mac e nonce do pedido; a resposta é válida para o cliente', async () => {
    const m = pedidoMarca('certo');
    assert.equal(await w.processarArquivo(publicar(amb, m)), 'ok');
    assert.ok(fs.existsSync(marca('certo')));
    const r = respostaDe(amb, m.id);
    assert.equal(r.ok, true); assert.equal(r.nonce, m.nonce); assert.equal(r.v, 1);
    const v = F.validarResposta(fs.readFileSync(path.join(amb.respostas, `${m.id}.json`)), { segredo: amb.segredo, esperado: { id: m.id, nonce: m.nonce, op: 'editar' } });
    assert.equal(v.ok, true);
    assert.equal(F.validarResposta(fs.readFileSync(path.join(amb.respostas, `${m.id}.json`)), { segredo: crypto.randomBytes(32), esperado: { id: m.id, nonce: m.nonce, op: 'editar' } }).ok, false, 'outro segredo não valida');
  });

  await test('[2] mac errado, mac ausente e mac de outro segredo: recusados, sem executar e sem resposta', async () => {
    const errado = pedidoMarca('errado'); errado.mac = '0'.repeat(64);
    await recusado('errado', errado, 'mac');
    assert.equal(respostaDe(amb, errado.id), null, 'sem MAC válido não há resposta (nada a oferecer a quem não tem o segredo)');
    const ausente = pedidoMarca('ausente'); delete ausente.mac;
    await recusado('ausente', ausente, 'esquema');
    const outro = F.montarPedido({ op: 'editar', args: { projeto: 'hmac', caminho: 'marca-outro.txt', conteudo: 'x' }, segredo: crypto.randomBytes(32) });
    await recusado('outro', outro, 'mac');
    const adulterado = pedidoMarca('adulterado'); adulterado.args.caminho = 'marca-adulterado2.txt';
    await recusado('adulterado', adulterado, 'mac');
    assert.ok(!fs.existsSync(path.join(amb.raiz, 'hmac', 'marca-adulterado2.txt')));
  });

  await test('[2] id repetido: o mesmo arquivo de novo (reivindicado), o id de novo sem a reivindicação (registro) e o mesmo pedido sob outro nome', async () => {
    const m = pedidoDe(amb, 'listar', { projeto: 'hmac' });
    const nome = publicar(amb, m);
    assert.equal(await w.processarArquivo(nome), 'ok');
    fs.rmSync(path.join(amb.pedidos, nome));
    publicar(amb, m); // o mesmo pedido, de novo
    assert.equal(await w.processarArquivo(nome), 'repetido');
    fs.rmSync(path.join(amb.pedidos, nome));
    fs.rmSync(path.join(w.pastas.reivindicados, m.id)); // sem a reivindicação, o registro de ids usados segura
    publicar(amb, m);
    assert.equal(await w.processarArquivo(nome), 'recusado');
    assert.ok(motivoNoLog(logs, m.id, 'id-repetido'));
    // o mesmo conteúdo sob outro nome de arquivo
    const m2 = pedidoMarca('renomeado');
    const outroNome = `${crypto.randomUUID()}.json`;
    F.publicarArquivo(amb.pedidos, outroNome, JSON.stringify(m2));
    assert.equal(await w.processarArquivo(outroNome), 'recusado');
    assert.ok(!fs.existsSync(marca('renomeado')));
    assert.ok(logs.some((l) => l.e === 'pedido-recusado' && l.motivo === 'id-diferente-do-nome'));
  });

  await test('[2] nonce fora do formato, versão errada, operação fora da lista, id que não é UUID: recusados', async () => {
    const n = pedidoMarca('nonce', { nonce: 'zz'.repeat(16) });
    await recusado('nonce', n, 'nonce');
    assert.equal(respostaDe(amb, n.id).ok, false, 'com mac válido a recusa é respondida');
    const v2 = assinar({ ...(() => { const { mac, ...r } = pedidoMarca('v2'); void mac; return r; })(), v: 2 });
    await recusado('v2', v2, 'versao');
    const { mac: _m, ...base } = pedidoMarca('op');
    await recusado('op', assinar({ ...base, op: 'executar' }), 'operacao');
    const semUuid = assinar({ ...base, id: 'nao-e-uuid' });
    const nomeFeio = 'nao-e-uuid.json';
    F.publicarArquivo(amb.pedidos, nomeFeio, JSON.stringify(semUuid));
    assert.equal(await w.processarArquivo(nomeFeio), 'ignorado');
    assert.ok(!fs.existsSync(marca('op')));
  });

  await test('[2] mensagem expirada (3 min atrás) e ts no futuro (3 min): recusadas, e com mac válido o cliente recebe a recusa', async () => {
    const velho = pedidoMarca('velho', { agora: () => new Date(Date.now() - 3 * 60_000) });
    await recusado('velho', velho, 'ts');
    assert.equal(respostaDe(amb, velho.id).ok, false);
    const futuro = pedidoMarca('futuro', { agora: () => new Date(Date.now() + 3 * 60_000) });
    await recusado('futuro', futuro, 'ts');
    // dentro da janela (1 min para os dois lados) vale
    const quase = pedidoMarca('quase', { agora: () => new Date(Date.now() - 60_000) });
    assert.equal(await w.processarArquivo(publicar(amb, quase)), 'ok');
    const quase2 = pedidoMarca('quase2', { agora: () => new Date(Date.now() + 60_000) });
    assert.equal(await w.processarArquivo(publicar(amb, quase2)), 'ok');
    // do lado do cliente, a resposta com ts fora da janela também é recusada
    const m = pedidoDe(amb, 'listar', { projeto: 'hmac' });
    const resp = F.montarResposta({ id: m.id, nonce: m.nonce, ok: true, resultado: { texto: 'x' }, segredo: amb.segredo, agora: () => new Date(Date.now() - 3 * 60_000) });
    assert.equal(F.validarResposta(Buffer.from(JSON.stringify(resp)), { segredo: amb.segredo, esperado: { id: m.id, nonce: m.nonce, op: 'listar' } }).ok, false);
  });

  await test('[2] JSON quebrado, chave a mais (no topo e nos argumentos), tipo errado e valor fora do limite: recusados', async () => {
    const id = crypto.randomUUID();
    F.publicarArquivo(amb.pedidos, `${id}.json`, '{"v":1,"id":');
    assert.equal(await w.processarArquivo(`${id}.json`), 'recusado');
    assert.ok(motivoNoLog(logs, id, 'json'));
    const { mac: _m, ...base } = pedidoMarca('extra');
    const topo = assinar({ ...base, extra: 1 });
    await recusado('extra', topo, 'esquema');
    const arg = assinar({ ...base, id: crypto.randomUUID(), args: { ...base.args, extra: 1 } });
    await recusado('extra', arg, 'esquema dos argumentos');
    const tipo = assinar({ ...base, id: crypto.randomUUID(), args: { projeto: 'hmac', caminho: 5, conteudo: 'x' } });
    await recusado('extra', tipo, 'esquema dos argumentos');
    const longo = assinar({ ...base, id: crypto.randomUUID(), args: { projeto: 'hmac', caminho: 'a'.repeat(301), conteudo: 'x' } });
    await recusado('extra', longo, 'esquema dos argumentos');
    const fora = assinar({ ...base, id: crypto.randomUUID(), op: 'ler', args: { projeto: 'hmac', caminho: 'README.md', limite: 99999 } });
    await recusado('extra', fora, 'esquema dos argumentos');
    const faltando = assinar({ ...base, id: crypto.randomUUID(), op: 'ler', args: { projeto: 'hmac' } });
    await recusado('extra', faltando, 'esquema dos argumentos');
    const proto = `{"v":1,"id":"${crypto.randomUUID()}","nonce":"${'a'.repeat(32)}","ts":"${new Date().toISOString()}","op":"estado","args":{"__proto__":{"x":1}},"mac":"${'a'.repeat(64)}"}`;
    const idp = JSON.parse(proto).id;
    F.publicarArquivo(amb.pedidos, `${idp}.json`, proto);
    assert.equal(await w.processarArquivo(`${idp}.json`), 'recusado');
  });

  await test('[2] tamanho acima do limite: pedido de mais de 6 MB é recusado sem ser lido; resposta de mais de 2 MB é recusada pelo cliente', async () => {
    const id = crypto.randomUUID();
    fs.writeFileSync(path.join(amb.pedidos, `${id}.json`), Buffer.alloc(F.MAX_PEDIDO_BYTES + 1, 0x20));
    assert.equal(await w.processarArquivo(`${id}.json`), 'recusado');
    assert.ok(motivoNoLog(logs, id, 'tamanho'));
    // no limite certo, um pedido de editar com conteúdo grande passa pelo esquema (o serviço aplica o teto dele, de 512 KB)
    const grande = pedidoDe(amb, 'editar', { projeto: 'hmac', caminho: 'grande.txt', conteudo: 'g'.repeat(550_000) });
    assert.equal(await w.processarArquivo(publicar(amb, grande)), 'erro-da-operacao');
    assert.match(respostaDe(amb, grande.id).erro.mensagem, /grande demais/);
    const m = pedidoDe(amb, 'listar', { projeto: 'hmac' });
    assert.equal(F.validarResposta(Buffer.alloc(F.MAX_RESPOSTA_BYTES + 1, 0x20), { segredo: amb.segredo, esperado: { id: m.id, nonce: m.nonce, op: 'listar' } }).ok, false);
  });

  await test('[2] canônico e mac: ordem das chaves não importa; qualquer mudança invalida; comparação em tempo constante', () => {
    assert.equal(F.canonico({ b: 1, a: { d: [3, { y: 1, x: 2 }], c: undefined } }), '{"a":{"d":[3,{"x":2,"y":1}]},"b":1}');
    const m = pedidoDe(amb, 'estado', {});
    const embaralhado = JSON.parse(JSON.stringify({ mac: m.mac, args: m.args, op: m.op, ts: m.ts, nonce: m.nonce, id: m.id, v: m.v }));
    assert.equal(F.macConfere(amb.segredo, embaralhado), true);
    assert.equal(F.macConfere(amb.segredo, { ...m, ts: new Date(Date.now() + 1000).toISOString() }), false);
    assert.equal(F.macConfere(amb.segredo, { ...m, mac: m.mac.slice(0, 60) }), false);
    assert.equal(F.macConfere(amb.segredo, null), false);
    assert.match(fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'core', 'laboratorio', 'fila.js'), 'utf8'), /timingSafeEqual/);
  });
}

// ════════════════════════ [3] arquivo parcial ════════════════════════
section('[3] arquivo parcialmente escrito não é processado');
{
  const amb = novoAmbiente({ projetos: ['parcial'] });
  const { w, logs } = await subirWorker(amb, { comecar: false });
  await test('[3] só o .tmp (a escrita ainda não foi publicada): a varredura ignora, nada é reivindicado nem executado', async () => {
    const m = pedidoDe(amb, 'editar', { projeto: 'parcial', caminho: 'tmp-so.txt', conteudo: 'x' });
    fs.writeFileSync(path.join(amb.pedidos, `${m.id}.abcdef0123456789.tmp`), JSON.stringify(m));
    const antes = fs.readdirSync(w.pastas.reivindicados).length;
    assert.deepEqual(await w.varrer(), []);
    assert.equal(fs.readdirSync(w.pastas.reivindicados).length, antes);
    assert.ok(!fs.existsSync(path.join(amb.raiz, 'parcial', 'tmp-so.txt')));
    // a publicação atômica: o .json aparece completo de uma vez e o .tmp some
    const nome = publicar(amb, m);
    assert.ok(!fs.readdirSync(amb.pedidos).some((n) => n.startsWith(`${m.id}.`) && n.endsWith('.tmp') && n !== `${m.id}.abcdef0123456789.tmp`), 'o temporário da publicação foi apagado');
    assert.equal(JSON.parse(fs.readFileSync(path.join(amb.pedidos, nome), 'utf8')).id, m.id, 'completo');
    assert.throws(() => F.publicarArquivo(amb.pedidos, nome, '{"outro":1}'), (e) => e.code === 'EEXIST', 'nunca sobrescreve');
    assert.equal(JSON.parse(fs.readFileSync(path.join(amb.pedidos, nome), 'utf8')).id, m.id);
  });
  await test('[3] .json truncado no meio: recusado (JSON inválido), sem executar', async () => {
    const m = pedidoDe(amb, 'editar', { projeto: 'parcial', caminho: 'truncado.txt', conteudo: 'x' });
    const texto = JSON.stringify(m);
    fs.writeFileSync(path.join(amb.pedidos, `${m.id}.json`), texto.slice(0, Math.floor(texto.length / 2)));
    assert.equal(await w.processarArquivo(`${m.id}.json`), 'recusado');
    assert.ok(motivoNoLog(logs, m.id, 'json'));
    assert.ok(!fs.existsSync(path.join(amb.raiz, 'parcial', 'truncado.txt')));
    assert.equal(respostaDe(amb, m.id), null);
  });
  await test('[3] um .json de nome fora do padrão é registrado no log uma vez e nunca lido', async () => {
    fs.writeFileSync(path.join(amb.pedidos, 'qualquer-coisa.json'), '{}');
    await w.varrer(); await w.varrer();
    assert.equal(logs.filter((l) => l.motivo === 'nome-fora-do-padrao').length, 1);
  });
}

// ════════════════════════ [4] arquivo trocado durante o processamento ════════════════════════
section('[4] o que vale é o que foi lido e validado: trocar o arquivo depois não muda nada');
{
  const amb = novoAmbiente({ projetos: ['troca'] });
  const { w, logs } = await subirWorker(amb, { comecar: false });
  await test('[4] depois de lido, o arquivo é trocado por outro pedido válido (editar): a resposta é a do pedido original e o pedido novo nunca roda', async () => {
    const original = pedidoDe(amb, 'listar', { projeto: 'troca' });
    const intruso = pedidoDe(amb, 'editar', { projeto: 'troca', caminho: 'invadiu.txt', conteudo: 'x\n' }, { id: original.id });
    const nome = publicar(amb, original);
    const listarOriginal = w.lab.listar;
    let trocou = false;
    w.lab.listar = async (...a) => {
      fs.writeFileSync(path.join(amb.pedidos, nome), JSON.stringify(intruso)); // troca DEPOIS da leitura e da validação
      trocou = true;
      return listarOriginal(...a);
    };
    assert.equal(await w.processarArquivo(nome), 'ok');
    w.lab.listar = listarOriginal;
    assert.equal(trocou, true);
    const r = respostaDe(amb, original.id);
    assert.equal(r.ok, true); assert.match(r.resultado.texto, /troca\//, 'respondeu o listar original');
    assert.equal(r.nonce, original.nonce);
    assert.ok(!fs.existsSync(path.join(amb.raiz, 'troca', 'invadiu.txt')), 'o pedido trocado não foi executado');
    // e reler o arquivo trocado não o executa (já reivindicado)
    assert.equal(await w.processarArquivo(nome), 'repetido');
    assert.ok(!fs.existsSync(path.join(amb.raiz, 'troca', 'invadiu.txt')));
  });
  await test('[4] a leitura é uma só e em memória: o buffer lido não muda quando o arquivo muda; arquivo substituído entre a conferência e a leitura é recusado', async () => {
    const m = pedidoDe(amb, 'estado', {});
    const nome = publicar(amb, m);
    const lido = F.lerArquivoDaFila(amb.pedidos, nome, F.MAX_PEDIDO_BYTES);
    assert.equal(lido.ok, true);
    const copia = Buffer.from(lido.buf);
    fs.writeFileSync(path.join(amb.pedidos, nome), 'lixo');
    assert.deepEqual(lido.buf, copia);
    assert.equal(F.validarPedido(lido.buf, { segredo: amb.segredo }).ok, true);
    assert.equal(F.lerArquivoDaFila(amb.pedidos, 'nao-existe.json', 100).motivo, 'ausente');
    assert.equal(F.lerArquivoDaFila(amb.pedidos, nome, 2).motivo, 'tamanho');
    assert.ok(!logs.some((l) => l.n === 'erro'));
  });
}

// ════════════════════════ [5] junção e link na fila ════════════════════════
section('[5] junção e link dentro da fila: recusados');
{
  const amb = novoAmbiente({ projetos: ['links'] });
  const { w, logs } = await subirWorker(amb, { comecar: false });
  await test('[5] uma JUNÇÃO com nome de pedido: recusada sem reivindicar e sem ler', async () => {
    const id = crypto.randomUUID();
    const alvo = path.join(amb.fora, 'pasta-alvo'); fs.mkdirSync(alvo);
    fs.symlinkSync(alvo, path.join(amb.pedidos, `${id}.json`), 'junction');
    const antes = fs.readdirSync(w.pastas.reivindicados).length;
    assert.equal(await w.processarArquivo(`${id}.json`), 'recusado');
    assert.ok(motivoNoLog(logs, id, 'link'));
    assert.equal(fs.readdirSync(w.pastas.reivindicados).length, antes, 'nem reivindicou');
    assert.equal(F.lerArquivoDaFila(amb.pedidos, `${id}.json`, 1000).motivo, 'link');
    fs.rmSync(path.join(amb.pedidos, `${id}.json`), { recursive: true, force: true });
    assert.ok(fs.existsSync(alvo), 'o alvo da junção continua lá');
  });
  await test('[5] um LINK de arquivo para um pedido válido de fora da fila: recusado', async (ctx) => {
    const m = pedidoDe(amb, 'editar', { projeto: 'links', caminho: 'via-link.txt', conteudo: 'x' });
    const real = path.join(amb.fora, 'pedido-real.json');
    fs.writeFileSync(real, JSON.stringify(m));
    try { fs.symlinkSync(real, path.join(amb.pedidos, `${m.id}.json`), 'file'); } catch (err) {
      if (err.code === 'EPERM' || err.code === 'EACCES') { pular('[5] link de arquivo na fila', `sem privilégio para criar link simbólico de arquivo (${err.code}); a junção acima cobre o caso`); return; }
      throw err;
    }
    assert.equal(await w.processarArquivo(`${m.id}.json`), 'recusado');
    assert.ok(motivoNoLog(logs, m.id, 'link'));
    assert.ok(!fs.existsSync(path.join(amb.raiz, 'links', 'via-link.txt')));
    void ctx;
  });
  await test('[5] a PASTA pedidos (ou respostas, ou a fila) trocada por uma junção: o worker fica indisponível e o cliente recusa, sem ler nada', async () => {
    const amb2 = novoAmbiente({ projetos: ['links'] });
    const { w: w2, logs: logs2 } = await subirWorker(amb2);
    const cli = clienteDe(amb2, { prazoMs: 500 });
    assert.match(await cli.listar(), /links/);
    // uma troca da pasta depois da inicialização
    const outro = path.join(amb2.fora, 'pedidos-falsos'); fs.mkdirSync(outro);
    fs.rmSync(amb2.pedidos, { recursive: true, force: true });
    fs.symlinkSync(outro, amb2.pedidos, 'junction');
    const m = pedidoDe(amb2, 'listar', { projeto: 'links' });
    fs.writeFileSync(path.join(outro, `${m.id}.json`), JSON.stringify(m));
    assert.equal(await w2.processarArquivo(`${m.id}.json`), 'indisponivel');
    assert.ok(logs2.some((l) => l.e === 'laboratorio-indisponivel' && /link ou junção/.test(JSON.stringify(l.motivos))));
    await assert.rejects(cli.listar(), (e) => { assert.equal(e.message, 'O laboratório está indisponível no momento.'); assert.equal(e.expor, true); return true; });
    assert.deepEqual(fs.readdirSync(outro).filter((n) => n.endsWith('.json')), [`${m.id}.json`], 'o cliente não escreveu nada atrás da junção');
    assert.match(F.conferirPastaDaFila(amb2.pedidos), /link ou junção/);
    assert.match(F.conferirPastaDaFila(path.join(amb2.tmp, 'nao-existe')), /não existe/);
    w2.parar();
    fs.rmSync(amb2.pedidos, { recursive: true, force: true });
  });
}

// ════════════════════════ [6] simultâneos e repetidos ════════════════════════
section('[6] dois pedidos simultâneos e o mesmo pedido duas vezes: processado uma vez só');
{
  const amb = novoAmbiente({ projetos: ['simul'] });
  await test('[6] o MESMO pedido lido por dois workers ao mesmo tempo: um processa, o outro vê "repetido" (reivindicação com wx)', async () => {
    const a = await subirWorker(amb, { comecar: false });
    const b = await subirWorker(amb, { comecar: false });
    let chamadas = 0;
    for (const x of [a, b]) { const o = x.w.lab.listar; x.w.lab.listar = async (...args) => { chamadas += 1; await new Promise((r) => setTimeout(r, 30)); return o(...args); }; }
    const m = pedidoDe(amb, 'listar', { projeto: 'simul' });
    const nome = publicar(amb, m);
    const rs = await Promise.all([a.w.processarArquivo(nome), b.w.processarArquivo(nome)]);
    assert.deepEqual([...rs].sort(), ['ok', 'repetido']);
    assert.equal(chamadas, 1, 'a operação rodou uma vez só');
    // e mais uma vez depois: continua sendo uma só
    assert.equal(await a.w.processarArquivo(nome), 'repetido');
    assert.equal(chamadas, 1);
  });
  await test('[6] vários pedidos simultâneos do cliente, todos atendidos em ordem e sem mistura de respostas', async () => {
    const { w } = await subirWorker(amb);
    const cli = clienteDe(amb);
    const resultados = await Promise.all([cli.ler('simul', 'README.md'), cli.buscar('simul', 'achei-me'), cli.listar('simul', 'src'), cli.ler('simul', 'src/app.js'), cli.listar()]);
    assert.match(resultados[0], /# simul/); assert.match(resultados[1], /src\/outro\.js/); assert.match(resultados[2], /app\.js/); assert.match(resultados[3], /soma/); assert.match(resultados[4], /simul/);
    // duas escritas ao mesmo tempo são serializadas pelo cliente (nenhuma se perde)
    await Promise.all([
      cli.editar('simul', 'a.txt', { conteudo: 'a\n' }), cli.editar('simul', 'b.txt', { conteudo: 'b\n' }), cli.editar('simul', 'c.txt', { conteudo: 'c\n' }),
    ]);
    assert.deepEqual(['a.txt', 'b.txt', 'c.txt'].map((n) => lerDisco(amb, 'simul', n)), ['a\n', 'b\n', 'c\n']);
    assert.deepEqual(await cli.restaurarSeSuja('simul'), { suja: true, restaurada: true });
    w.parar();
  });
  await test('[6] reivindicados antigos (mais de 1 h) são podados e ids-usados guarda só 10 min', async () => {
    const dir = path.join(amb.tmp, 'reiv'); fs.mkdirSync(dir);
    const id = crypto.randomUUID(); fs.writeFileSync(path.join(dir, id), '');
    fs.utimesSync(path.join(dir, id), new Date(Date.now() - 2 * 3600_000), new Date(Date.now() - 2 * 3600_000));
    assert.equal(F.apagarAntigos(dir, { idadeMs: 3600_000 }), 1);
    let t = 1_000_000;
    const reg = F.criarRegistroDeIds(path.join(amb.tmp, 'ids.json'), { agora: () => t });
    const x = crypto.randomUUID();
    assert.equal(reg.usar(x), true); assert.equal(reg.usar(x), false);
    t += 11 * 60_000;
    assert.equal(reg.usar(crypto.randomUUID()), true);
    assert.equal(reg.ja(x), false, 'podado depois de 10 minutos');
    const outro = F.criarRegistroDeIds(path.join(amb.tmp, 'ids.json'), { agora: () => t });
    assert.equal(outro.tamanho(), 1, 'persistido em disco');
  });
}

// ════════════════════════ [9] recuperação ════════════════════════
section('[9] falhas e recuperação');
{
  await test('[9] diário que sobrou de prepararProposta: na inicialização vira "interrompida"; o índice fica limpo e as edições são mantidas', async () => {
    const amb = novoAmbiente({ projetos: ['rec'] });
    const dir = path.join(amb.raiz, 'rec');
    fs.writeFileSync(path.join(dir, 'src', 'app.js'), APP_ORIGINAL.replace('a + b', 'a * b'));
    escrever(dir, 'src/novo.js', 'novo\n');
    gitPCOk(dir, 'add', '-A'); // o estado em que a queda deixaria a cópia: preparada, sem proposta
    assert.notEqual(gitPCOk(dir, 'diff', '--cached', '--name-only'), '');
    fs.mkdirSync(path.join(amb.estado, 'diario'), { recursive: true });
    fs.writeFileSync(path.join(amb.estado, 'diario', 'rec.json'), JSON.stringify({ op: 'prepararProposta', id: crypto.randomUUID(), inicio: new Date().toISOString() }));
    const { w, ini, logs } = await subirWorker(amb);
    assert.equal(ini.recuperadas.length, 1); assert.equal(ini.recuperadas[0].op, 'prepararProposta'); assert.match(ini.recuperadas[0].acao, /reset -q/);
    assert.equal(gitPCOk(dir, 'diff', '--cached', '--name-only'), '', 'o índice ficou limpo');
    assert.equal(gitPCOk(dir, 'diff', '--name-only'), 'src/app.js', 'a edição foi mantida');
    assert.equal(fs.readFileSync(path.join(dir, 'src', 'novo.js'), 'utf8'), 'novo\n', 'o arquivo novo foi mantido');
    assert.ok(!fs.existsSync(path.join(amb.estado, 'diario', 'rec.json')));
    assert.ok(logs.some((l) => l.e === 'operacao-interrompida' && l.projeto === 'rec'));
    const e = await clienteDe(amb).estado();
    assert.equal(e.interrompidas.length, 1); assert.equal(e.interrompidas[0].projeto, 'rec'); assert.equal(e.interrompidas[0].op, 'prepararProposta');
    w.parar();
  });
  await test('[9] diário de voltarABase refaz a operação (idempotente); diário de editar só limpa temporários; diário ilegível ou de nome estranho não quebra nada', async () => {
    const amb = novoAmbiente({ projetos: ['rec2', 'rec3'] });
    fs.writeFileSync(path.join(amb.raiz, 'rec2', 'README.md'), 'sujo\n');
    escrever(path.join(amb.raiz, 'rec2'), 'lixo/novo.txt', 'x');
    fs.mkdirSync(path.join(amb.estado, 'diario'), { recursive: true });
    fs.writeFileSync(path.join(amb.estado, 'diario', 'rec2.json'), JSON.stringify({ op: 'voltarABase', id: 'x', inicio: 'y' }));
    fs.writeFileSync(path.join(amb.estado, 'diario', 'rec3.json'), '{ quebrado');
    fs.writeFileSync(path.join(amb.estado, 'diario', 'Nome Estranho.json'), '{}');
    const { w, ini } = await subirWorker(amb, { comecar: false });
    assert.equal(ini.recuperadas.length, 2);
    assert.equal(fs.readFileSync(path.join(amb.raiz, 'rec2', 'README.md'), 'utf8'), '# rec2\n');
    assert.ok(!fs.existsSync(path.join(amb.raiz, 'rec2', 'lixo')));
    assert.equal(gitPCOk(path.join(amb.raiz, 'rec2'), 'status', '--porcelain'), '');
    void w;
  });
  await test('[9] .yui-tmp-* que sobrou de uma edição interrompida é apagado na inicialização, sem seguir link; o arquivo original nunca fica pela metade', async () => {
    const amb = novoAmbiente({ projetos: ['tmpsobra'] });
    const dir = path.join(amb.raiz, 'tmpsobra');
    escrever(dir, 'src/app.js.yui-tmp-0123456789ab', 'metade');
    escrever(dir, 'docs/fundo/x/y.txt.yui-tmp-ffffffffffff', 'metade');
    const fora = path.join(amb.fora, 'alvo'); fs.mkdirSync(fora);
    fs.writeFileSync(path.join(fora, 'z.txt.yui-tmp-aaaaaaaaaaaa'), 'de fora');
    fs.symlinkSync(fora, path.join(dir, 'lixo'), 'junction');
    const { ini } = await subirWorker(amb, { comecar: false });
    assert.equal(ini.temporarios, 2);
    assert.ok(!fs.existsSync(path.join(dir, 'src', 'app.js.yui-tmp-0123456789ab')) && !fs.existsSync(path.join(dir, 'docs', 'fundo', 'x', 'y.txt.yui-tmp-ffffffffffff')));
    assert.ok(fs.existsSync(path.join(fora, 'z.txt.yui-tmp-aaaaaaaaaaaa')), 'a junção não foi seguida');
    assert.equal(fs.readFileSync(path.join(dir, 'src', 'app.js'), 'utf8'), APP_ORIGINAL);
    fs.rmSync(path.join(dir, 'lixo'), { recursive: true, force: true });
    // a edição normal: grava no temporário da mesma pasta e troca com rename (o temporário nunca sobra)
    const { w } = await subirWorker(amb);
    const cli = clienteDe(amb);
    await cli.editar('tmpsobra', 'src/app.js', { old_string: 'a + b', new_string: 'b + a' });
    assert.ok(!fs.readdirSync(path.join(dir, 'src')).some((n) => n.includes('.yui-tmp-')));
    assert.match(fs.readFileSync(path.join(dir, 'src', 'app.js'), 'utf8'), /b \+ a/);
    assert.equal(L.SUFIXO_TEMPORARIO, '.yui-tmp-');
    w.parar();
  });
  await test('[9] cliente sem resposta no prazo: escrita = "Resultado incerto" (registrada como interrompida e NUNCA repetida sozinha); leitura = "indisponível"', async () => {
    const amb = novoAmbiente({ projetos: ['semresp'] });
    const cli = clienteDe(amb, { prazoMs: 250 });
    await assert.rejects(cli.editar('semresp', 'x.txt', { conteudo: 'x' }), (e) => { assert.equal(e.message, C.MENSAGEM_INCERTA); assert.equal(e.expor, true); return true; });
    assert.equal(C.MENSAGEM_INCERTA, 'Resultado incerto: a operação não foi repetida automaticamente. Consulte o estado do laboratório.');
    assert.equal(jsonsEm(amb.pedidos).length, 1, 'um pedido só: nada foi reenviado');
    const lista = cli.interrompidas();
    assert.equal(lista.length, 1); assert.equal(lista[0].op, 'editar'); assert.equal(lista[0].projeto, 'semresp');
    await assert.rejects(cli.listar(), (e) => { assert.equal(e.message, 'O laboratório está indisponível no momento.'); return true; });
    await assert.rejects(cli.restaurarSeSuja('semresp'), (e) => { assert.equal(e.message, C.MENSAGEM_INCERTA); return true; });
    assert.equal(cli.interrompidas().length, 2);
    assert.equal(jsonsEm(amb.pedidos).length, 3, 'cada chamada mandou UM pedido (nenhuma tentativa automática)');
    // o pedido sem resposta só é apagado depois de vencida a validade mais 30 s (o worker ainda poderia ler dentro da validade)
    const relogio = { t: Date.now() };
    const cli2 = clienteDe(amb, { prazoMs: 100, agora: () => new Date(relogio.t) });
    relogio.t += 60_000;
    await assert.rejects(cli2.listar(), /indisponível/);
    assert.equal(jsonsEm(amb.pedidos).length >= 3, true, 'os pedidos de menos de 150 s continuam');
    for (const n of jsonsEm(amb.pedidos)) fs.utimesSync(path.join(amb.pedidos, n), new Date(Date.now() - 151_000), new Date(Date.now() - 151_000));
    await assert.rejects(cli2.listar(), /indisponível/);
    assert.equal(jsonsEm(amb.pedidos).length, 1, 'os de mais de 150 s foram apagados; sobrou só o recém-enviado');
    // as pastas fora do esperado: ACL/segredo/configuração ausentes = indisponível
    const semConfig = C.criarClienteWorker({ env: { DATABASE_DIR: amb.db, YUI_LAB_WORKER_CONFIG: path.join(amb.tmp, 'nao-existe.json') }, prazoMs: 100 });
    await assert.rejects(semConfig.listar(), /indisponível/);
  });
  await test('[9] a proposta só é registrada com a resposta COMPLETA e VÁLIDA: resposta fora do esquema ou com mac errado = nada registrado e a cópia não é "voltada"', async () => {
    const amb = novoAmbiente({ projetos: ['falso'] });
    const modos = { atual: 'sem-diff' };
    const vistos = [];
    const respondidos = new Set();
    const laco = setInterval(() => {
      for (const nome of F.nomesDeMensagens(amb.pedidos)) {
        if (respondidos.has(nome)) continue;
        const lido = F.lerArquivoDaFila(amb.pedidos, nome, F.MAX_PEDIDO_BYTES);
        const v = lido.ok ? F.validarPedido(lido.buf, { segredo: amb.segredo }) : { ok: false };
        if (!v.ok) continue;
        respondidos.add(nome);
        const p = v.pedido;
        vistos.push(p.op);
        let resultado;
        if (p.op === 'prepararProposta') {
          const bom = { diff: 'diff --git a/x b/x\n+x\n', arquivos: ['M x'], base: { commit: 'b'.repeat(40), manifesto: 'c'.repeat(64) }, origem: '', sensivel: false };
          if (modos.atual === 'sem-diff') { const { diff: _d, ...resto } = bom; resultado = resto; } else if (modos.atual === 'chave-a-mais') resultado = { ...bom, extra: 1 };
          else if (modos.atual === 'tipo') resultado = { ...bom, arquivos: 'M x' };
          else if (modos.atual === 'commit') resultado = { ...bom, base: { commit: 'xyz', manifesto: '' } };
          else resultado = bom;
        } else resultado = { suja: true, restaurada: true };
        const resp = F.montarResposta({ id: p.id, nonce: p.nonce, ok: true, resultado, segredo: amb.segredo });
        if (modos.atual === 'mac-errado') resp.mac = '1'.repeat(64);
        F.publicarArquivo(amb.respostas, `${p.id}.json`, JSON.stringify(resp));
      }
    }, 10);
    try {
      const cli = clienteDe(amb, { prazoMs: 3000 });
      for (const m of ['sem-diff', 'chave-a-mais', 'tipo', 'commit', 'mac-errado']) {
        modos.atual = m;
        await assert.rejects(cli.proposta('falso', { titulo: 'T', motivo: 'M' }, {}), (e) => { assert.equal(e.message, C.MENSAGEM_INCERTA, m); return true; });
        assert.equal(cli.propostas.listar().length, 0, `${m}: nada registrado`);
      }
      assert.deepEqual([...new Set(vistos)], ['prepararProposta'], 'o voltarABase nunca foi pedido: a proposta não foi registrada');
      modos.atual = 'ok';
      const r = await cli.proposta('falso', { titulo: 'T', motivo: 'M' }, {});
      assert.match(r.texto, /Proposta registrada/);
      assert.equal(cli.propostas.listar().length, 1, 'o controle: com a resposta válida registra');
      assert.deepEqual(vistos.slice(-2), ['prepararProposta', 'voltarABase'], 'registrou e SÓ ENTÃO pediu voltarABase');
    } finally { clearInterval(laco); }
  });
}

// ════════════════════════ [10] fail-closed ════════════════════════
section('[10] fail-closed: configuração ausente, inválida ou inconsistente = laboratório indisponível (nunca o serviço local por esquecimento)');
{
  const GH = await imp('src/core/laboratorio/github.js');
  const CIC = await imp('src/core/laboratorio/ciclo.js');
  const DIS = await imp('src/core/laboratorio/discord.js');
  const SRV = await imp('src/core/desktop/ferramentasServidor.js');
  const MODO = await imp('src/core/laboratorio/modo.js');
  const INDISP = 'O laboratório está indisponível no momento.';
  const rejeitaIndisp = (p) => assert.rejects(p, (e) => { assert.equal(e.message, INDISP); assert.equal(e.expor, true); return true; });
  const amb = novoAmbiente({ projetos: ['demo'] });
  const demo = path.join(amb.raiz, 'demo');
  const antesDemo = JSON.stringify(Object.keys(fs.readdirSync(demo)));
  const lerApp = () => fs.readFileSync(path.join(demo, 'src', 'app.js'), 'utf8');
  const OK = { YUI_LAB: 'ativo', YUI_LAB_MODO: 'worker', YUI_LAB_WORKER_CONFIG: amb.configArq, YUI_LAB_RAIZ: amb.raiz, DATABASE_DIR: amb.db };
  const CTX_SISTEMA = { platform: 'system', userId: 'x', role: 'OWNER', channelKind: 'private', memoryScope: 'personal', guildId: null, channelId: null };
  const nomesLab = (env) => SRV.criarFerramentasDoServidor({ env, deps: { aprovacoes: () => ({ avisarDono: async () => true }) } }).listar(CTX_SISTEMA, new Set()).map((t) => t.function.name).filter((n) => n.startsWith('yui_lab_'));

  await test('[10] YUI_LAB_MODO: ausente (ou vazio) = worker; "local" só escrito; qualquer outro valor = inválido', () => {
    for (const v of [undefined, null, '', '   ']) assert.equal(MODO.modoDoLab({ YUI_LAB_MODO: v }), 'worker', JSON.stringify(v));
    assert.equal(MODO.modoDoLab({}), 'worker'); assert.equal(MODO.modoDoLab(undefined), 'worker'); assert.equal(C.modoDoLab({}), 'worker');
    for (const v of ['local', 'LOCAL', ' Local ']) assert.equal(MODO.modoDoLab({ YUI_LAB_MODO: v }), 'local', v);
    for (const v of ['worker', 'WORKER', ' worker ']) assert.equal(MODO.modoDoLab({ YUI_LAB_MODO: v }), 'worker', v);
    for (const v of ['banana', 'locall', 'remoto', 'true', '1', 'off', 'sistema', 'worker;local', 'local worker', '0']) assert.equal(MODO.modoDoLab({ YUI_LAB_MODO: v }), 'invalido', v);
  });

  await test('[10] o worker inteiro (configuração, segredo e fila válidos) fica disponível; qualquer peça ausente, inválida ou inconsistente = indisponível, e nenhuma delas cai no modo local', async () => {
    assert.equal(L.labDisponivel(OK), true, 'controle: tudo certo');
    assert.equal(MODO.motivoDoWorkerIndisponivel(OK), null);
    const raizAntes = lerApp();
    const casos = {
      'sem YUI_LAB_WORKER_CONFIG': { YUI_LAB_WORKER_CONFIG: undefined },
      'YUI_LAB_WORKER_CONFIG vazio': { YUI_LAB_WORKER_CONFIG: '  ' },
      'YUI_LAB_WORKER_CONFIG relativo': { YUI_LAB_WORKER_CONFIG: 'config.json' },
      'configuração inexistente': { YUI_LAB_WORKER_CONFIG: path.join(amb.tmp, 'nao-existe.json') },
    };
    const lixo = path.join(amb.tmp, 'config-lixo.json'); fs.writeFileSync(lixo, '{ nao eh json');
    casos['configuração que não é JSON'] = { YUI_LAB_WORKER_CONFIG: lixo };
    const incompleta = path.join(amb.tmp, 'config-incompleta.json'); fs.writeFileSync(incompleta, JSON.stringify({ ...amb.configObj, sids: { sistema: 'S-1-5-18' } }));
    casos['configuração sem SIDs'] = { YUI_LAB_WORKER_CONFIG: incompleta };
    const relativa = path.join(amb.tmp, 'config-relativa.json'); fs.writeFileSync(relativa, JSON.stringify({ ...amb.configObj, fila: 'fila' }));
    casos['configuração com fila relativa'] = { YUI_LAB_WORKER_CONFIG: relativa };
    const semSegredo = path.join(amb.tmp, 'config-sem-segredo.json'); fs.writeFileSync(semSegredo, JSON.stringify({ ...amb.configObj, segredo: path.join(amb.tmp, 'sem-segredo') }));
    casos['segredo ausente'] = { YUI_LAB_WORKER_CONFIG: semSegredo };
    const segCurto = path.join(amb.tmp, 'segredo-curto'); fs.writeFileSync(segCurto, 'abc123');
    const cfgSegCurto = path.join(amb.tmp, 'config-segredo-curto.json'); fs.writeFileSync(cfgSegCurto, JSON.stringify({ ...amb.configObj, segredo: segCurto }));
    casos['segredo inválido (curto)'] = { YUI_LAB_WORKER_CONFIG: cfgSegCurto };
    const cfgFila = path.join(amb.tmp, 'config-fila-ausente.json'); fs.writeFileSync(cfgFila, JSON.stringify({ ...amb.configObj, fila: path.join(amb.tmp, 'fila-que-nao-existe') }));
    casos['fila ausente'] = { YUI_LAB_WORKER_CONFIG: cfgFila };
    for (const [nome, troca] of Object.entries(casos)) {
      const env = { ...OK, ...troca };
      for (const k of Object.keys(troca)) if (troca[k] === undefined) delete env[k];
      assert.equal(L.labDisponivel(env), false, `${nome}: labDisponivel`);
      assert.ok(MODO.motivoDoWorkerIndisponivel(env), `${nome}: tem motivo`);
      FT.esquecerLaboratoriosDoProcesso();
      const lab = FT.laboratorioDoProcesso(env);
      assert.equal(lab.modo, 'worker', `${nome}: continua sendo o cliente do worker, nunca o local`);
      await rejeitaIndisp(lab.listar()); await rejeitaIndisp(lab.ler('demo', 'src/app.js'));
      await rejeitaIndisp(lab.editar('demo', 'src/app.js', { old_string: 'a + b', new_string: 'b + a' }));
      await rejeitaIndisp(lab.proposta('demo', { titulo: 'T', problema: 'p', motivo: 'm' }, {}));
      assert.deepEqual(lab === undefined, false);
      assert.deepEqual(nomesLab(env), [], `${nome}: nenhuma ferramenta yui_lab_* é oferecida`);
      const ciclo = CIC.criarCiclo({ env: { ...env, DATABASE_DIR: path.join(amb.tmp, `db-${Object.keys(casos).indexOf(nome)}`) }, deps: { enviar: async () => true } });
      assert.equal((await ciclo.planejar({})).ok, false, `${nome}: o ciclo não planeja`);
    }
    assert.equal(lerApp(), raizAntes, 'nenhuma dessas tentativas mexeu na cópia'); assert.equal(JSON.stringify(Object.keys(fs.readdirSync(demo))), antesDemo);
    // a fila inconsistente: junção no lugar da pasta de pedidos
    const copiaFila = path.join(amb.tmp, 'fila-a');
    fs.mkdirSync(path.join(copiaFila, 'respostas'), { recursive: true });
    fs.symlinkSync(amb.pedidos, path.join(copiaFila, 'pedidos'), 'junction');
    const cfgJ = path.join(amb.tmp, 'config-fila-juncao.json'); fs.writeFileSync(cfgJ, JSON.stringify({ ...amb.configObj, fila: copiaFila }));
    assert.equal(L.labDisponivel({ ...OK, YUI_LAB_WORKER_CONFIG: cfgJ }), false, 'a fila com junção é inconsistente');
    // o worker inteiro volta a funcionar quando tudo está certo
    assert.equal(L.labDisponivel(OK), true);
  });

  await test('[10] modo inválido ("banana", "locall", ...) = indisponível; o laboratório do processo recusa TUDO e nunca vira o serviço local, mesmo com a raiz certa e a configuração do worker certa', async () => {
    for (const v of ['banana', 'locall', 'remoto', 'true']) {
      const env = { ...OK, YUI_LAB_MODO: v };
      assert.equal(L.labDisponivel(env), false, v);
      FT.esquecerLaboratoriosDoProcesso();
      const lab = FT.laboratorioDoProcesso(env);
      assert.equal(lab.modo, 'indisponivel', v);
      for (const f of ['listar', 'ler', 'buscar', 'editar', 'proposta', 'prepararProposta', 'voltarABase', 'restaurarSeSuja', 'anotar', 'projetos', 'copias', 'estado']) await rejeitaIndisp(lab[f]('demo', 'src/app.js', {}));
      assert.deepEqual(nomesLab(env), [], v);
      const ciclo = CIC.criarCiclo({ env: { ...env, DATABASE_DIR: path.join(amb.tmp, `db-modo-${v}`) }, deps: { enviar: async () => true } });
      assert.deepEqual(await ciclo.planejar({}), { ok: false, motivo: 'desligado' }, v);
      assert.equal((await ciclo.rodar({ origem: 'madrugada' })).ok, false);
      assert.equal(await ciclo.avisarCopiasNovas().then((r) => r.avisadas), 0);
    }
    assert.equal(lerApp(), APP_ORIGINAL, 'a cópia ficou como estava');
    FT.esquecerLaboratoriosDoProcesso();
  });

  await test('[10] o modo local só existe com YUI_LAB_MODO=local escrito de propósito (e mesmo assim exige a raiz presente e segura); sem a variável, a raiz certa e a pasta existente NÃO bastam', async () => {
    const semModo = { YUI_LAB: 'ativo', YUI_LAB_RAIZ: amb.raiz, DATABASE_DIR: amb.db, YUI_LAB_PASTA_VIVA: path.join(amb.tmp, 'yui-viva') };
    assert.equal(L.labDisponivel(semModo), false, 'sem YUI_LAB_MODO e sem configuração do worker: indisponível (nada de local)');
    assert.equal(L.labDisponivel({ ...semModo, YUI_LAB_MODO: 'local' }), true, 'local explícito, raiz presente');
    assert.equal(L.labDisponivel({ ...semModo, YUI_LAB_MODO: 'local', YUI_LAB_RAIZ: path.join(amb.tmp, 'nao-existe') }), false, 'local com raiz ausente');
    FT.esquecerLaboratoriosDoProcesso();
    assert.equal(FT.laboratorioDoProcesso(semModo).modo, 'worker');
    assert.equal(FT.laboratorioDoProcesso({ ...semModo, YUI_LAB_MODO: 'local' }).modo, undefined, 'o serviço local (sem a marca de worker)');
    FT.esquecerLaboratoriosDoProcesso();
    await rejeitaIndisp(FT.laboratorioDoProcesso(semModo).ler('demo', 'src/app.js'));
    assert.deepEqual(nomesLab(semModo), [], 'sem modo e sem configuração: nenhuma ferramenta');
    assert.equal(nomesLab({ ...semModo, YUI_LAB_MODO: 'local' }).length > 0, true, 'controle: com local explícito elas aparecem');
    assert.equal(nomesLab({ ...OK }).length > 0, true, 'controle: com o worker inteiro elas aparecem');
    FT.esquecerLaboratoriosDoProcesso();
  });

  await test('[10] YUI_LAB ausente (ou diferente de "ativo"): nenhuma ferramenta yui_lab_* faz nada, em qualquer modo, e o ciclo, o resumo, o aviso de cópia nova e a pré-rota da DM ficam quietos', async () => {
    const dms = [];
    for (const base of [OK, { ...OK, YUI_LAB_MODO: 'local' }, { ...OK, YUI_LAB_MODO: undefined }]) {
      for (const valor of [undefined, 'off', '', 'true', 'sim']) {
        const env = { ...base }; if (valor === undefined) delete env.YUI_LAB; else env.YUI_LAB = valor;
        assert.equal(L.labLigado(env), false); assert.equal(L.labDisponivel(env), false);
        assert.deepEqual(nomesLab(env), []);
        const defs = FT.definicoesDoLaboratorio({ env, avisarDono: async () => true });
        assert.ok(defs.every((d) => d.disponivel({ role: 'OWNER' }) === false), 'nenhuma disponível');
        assert.equal(CIC.horarioDoCiclo({ ...env, YUI_LAB_CICLO_HORA: '03:00' }), null); assert.equal(CIC.horarioDoResumoDoCiclo(env), null);
        const ciclo = CIC.criarCiclo({ env: { ...env, DATABASE_DIR: path.join(amb.tmp, 'db-off') }, deps: { enviar: async (t) => { dms.push(t); return true; } } });
        assert.deepEqual(await ciclo.planejar({}), { ok: false, motivo: 'desligado' });
        assert.deepEqual(await ciclo.avisarCopiasNovas(), { avisadas: 0 });
        assert.deepEqual(await DIS.rotearAnaliseDoLab({ text: 'analisa o laboratório', isOwner: true }, { env }), { handled: false });
        assert.deepEqual(DIS.rotearPropostasDoLab({ text: 'propostas do laboratório', isOwner: true }, { env }), { handled: false });
      }
    }
    assert.deepEqual(dms, []); assert.equal(lerApp(), APP_ORIGINAL);
  });

  await test('[10] o servidor nunca cria tarefa nem conta: varredura de src/ (schtasks, net user, New-LocalUser... em nenhum lugar; icacls de ESCRITA só nos 3 arquivos que protegem os segredos da própria Yui; nada disso no laboratório)', () => {
    const arquivos = [];
    const andar = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) andar(p); else if (/\.(js|mjs)$/.test(e.name)) arquivos.push(p); } };
    andar(path.join(repoRoot, 'src'));
    const rel = (p) => path.relative(repoRoot, p).split(path.sep).join('/');
    const CONTA_E_TAREFA = /schtasks|New-LocalUser|Remove-LocalUser|Add-LocalGroupMember|net\s+user\b|net\s+localgroup\b|net1\s+user|Register-ScheduledTask|New-ScheduledTask|\bat\.exe\b|takeown|\/setowner|Win32_UserAccount|NetUserAdd|LogonUser|CreateProcessWithLogon|PsExec/i;
    // a única citação permitida é a LISTA DE COMANDOS BLOQUEADOS do terminal do Desktop (nega, não executa)
    const PERMITIDOS = new Set(['src/core/dev/terminalSanitizer.js']);
    const achados = arquivos.filter((a) => CONTA_E_TAREFA.test(fs.readFileSync(a, 'utf8')) && !PERMITIDOS.has(rel(a))).map(rel);
    assert.deepEqual(achados, [], 'nada que crie conta, tarefa ou assuma outra identidade');
    const sanitizador = fs.readFileSync(path.join(repoRoot, 'src/core/dev/terminalSanitizer.js'), 'utf8');
    assert.match(sanitizador, /'schtasks'/, 'controle: o arquivo permitido só cita');
    // icacls de escrita
    const ESCRITA = /\/grant|\/deny|\/inheritance|\/reset|\/restore|\/remove|\/setintegritylevel|\/save[^\n]*\/restore/i;
    const comIcacls = arquivos.filter((a) => /icacls/i.test(fs.readFileSync(a, 'utf8')));
    const escrevem = comIcacls.filter((a) => ESCRITA.test(fs.readFileSync(a, 'utf8'))).map(rel).sort();
    assert.deepEqual(escrevem, ['src/core/channel/secret.js', 'src/core/security/localChannel.js', 'src/database/snapshot.js'], 'os únicos que gravam ACL: protegem os arquivos de segredo e a pasta do banco da PRÓPRIA Yui, só para o usuário atual, SISTEMA e Administradores');
    assert.ok(escrevem.every((a) => !a.startsWith('src/core/laboratorio/')), 'nada do laboratório grava ACL');
    // no laboratório: o único `child_process` é o do acl.js (icacls /save) e o do gitTravado.js (git); o icacls só lê
    const lab = arquivos.filter((a) => rel(a).startsWith('src/core/laboratorio/'));
    assert.deepEqual(lab.filter((a) => /child_process/.test(fs.readFileSync(a, 'utf8'))).map(rel).sort(), ['src/core/laboratorio/acl.js', 'src/core/laboratorio/gitTravado.js']);
    const acl = fs.readFileSync(path.join(repoRoot, 'src/core/laboratorio/acl.js'), 'utf8');
    assert.match(acl, /'\/save'/); assert.ok(!ESCRITA.test(acl.replace(/\/\/[^\n]*/g, '')), 'acl.js só usa /save (leitura)');
    for (const a of lab) assert.ok(!CONTA_E_TAREFA.test(fs.readFileSync(a, 'utf8')), rel(a));
  });

  await test('[10] a pré-rota da DM continua SÓ analisando: chama iniciarSobPedido com somenteAnalise, nunca editar, propor nem voltar à base; sem configuração do worker, nada roda e a cópia fica intacta', async () => {
    const fonte = fs.readFileSync(path.join(repoRoot, 'src', 'core', 'laboratorio', 'discord.js'), 'utf8');
    assert.match(fonte, /iniciarSobPedido\(\{ projeto: pedido\.projeto, somenteAnalise: true \}\)/);
    assert.ok(!/\.(editar|proposta|prepararProposta|voltarABase|restaurarSeSuja)\(/.test(fonte), 'o arquivo da pré-rota nunca chama escrita');
    const ciclo = fs.readFileSync(path.join(repoRoot, 'src', 'core', 'laboratorio', 'ciclo.js'), 'utf8');
    assert.match(ciclo, /rodar\(\{ origem: 'pedido', plano, somenteAnalise: true \}\)/, 'o pedido da DM roda sempre em somenteAnalise');
    const chamadas = [];
    const r = await DIS.rotearAnaliseDoLab({ text: 'analisa o laboratório', isOwner: true }, { env: OK, ciclo: { iniciarSobPedido: async (p) => { chamadas.push(p); return { ok: true, projeto: 'demo' }; } } });
    assert.equal(r.handled, true); assert.deepEqual(chamadas, [{ projeto: null, somenteAnalise: true }]);
    // sem nada configurado (fail-closed): a pré-rota responde sem iniciar nada e sem tocar a cópia
    FT.esquecerLaboratoriosDoProcesso();
    const env = { YUI_LAB: 'ativo', DATABASE_DIR: path.join(amb.tmp, 'db-pre-rota') };
    const r2 = await DIS.rotearAnaliseDoLab({ text: 'analisa o laboratório', isOwner: true }, { env, ciclo: CIC.criarCiclo({ env, deps: { enviar: async () => true } }) });
    assert.equal(r2.handled, true); assert.match(r2.text, /Não consegui começar a análise/);
    assert.equal(lerApp(), APP_ORIGINAL);
  });

  await test('[10] o GitHub continua desligado sem token: as ferramentas yui_lab_github_* não aparecem, nem com o laboratório inteiro e o dono, e nada sai para a rede', async () => {
    const semArquivo = { ...OK, YUI_LAB_GITHUB_ARQUIVO: path.join(amb.tmp, 'sem-lab-github.json') };
    let rede = 0;
    const defs = GH.definicoesDoGithub({ env: semArquivo, deps: { fetchImpl: async () => { rede += 1; return { ok: true, status: 200, json: async () => ({}) }; } } });
    assert.ok(defs.length >= 1);
    assert.ok(defs.every((d) => d.disponivel({ role: 'OWNER' }) === false), 'sem token: nenhuma disponível (com laboratório disponível e dono)');
    assert.equal(L.labDisponivel(semArquivo), true, 'controle: o laboratório está disponível; só falta o token');
    const comConfig = GH.definicoesDoGithub({ env: semArquivo, deps: { configuracao: () => ({ token: 't'.repeat(40), repositorios: ['o/r'], mapa: {} }) } });
    assert.ok(comConfig.every((d) => d.disponivel({ role: 'OWNER' }) === true), 'controle: com token e laboratório inteiro elas existem');
    assert.ok(comConfig.every((d) => d.disponivel({ role: 'GUEST' }) === false), 'só o dono');
    assert.ok(GH.definicoesDoGithub({ env: { ...semArquivo, YUI_LAB_MODO: 'banana' }, deps: { configuracao: () => ({ token: 't'.repeat(40), repositorios: ['o/r'], mapa: {} }) } }).every((d) => d.disponivel({ role: 'OWNER' }) === false), 'laboratório indisponível: o GitHub também');
    assert.equal(rede, 0);
  });

  await test('[10] o L3 continua desligado sem YUI_LAB_CICLO_HORA (e com "off", e com hora inválida), em qualquer modo; o resumo e o aviso de cópia nova dependem só de YUI_LAB=ativo', () => {
    for (const base of [OK, { ...OK, YUI_LAB_MODO: undefined }, { ...OK, YUI_LAB_MODO: 'local' }, { ...OK, YUI_LAB_MODO: 'banana' }]) {
      assert.equal(CIC.horarioDoCiclo({ ...base }), null, 'sem YUI_LAB_CICLO_HORA');
      for (const v of ['off', 'desligado', '', '25:00', 'banana']) assert.equal(CIC.horarioDoCiclo({ ...base, YUI_LAB_CICLO_HORA: v }), null, v);
    }
    assert.equal(CIC.CICLO_HORA_PADRAO, 'off');
    assert.ok(CIC.horarioDoCiclo({ ...OK, YUI_LAB_CICLO_HORA: '03:00' }), 'controle: com a hora, liga');
  });
  FT.esquecerLaboratoriosDoProcesso();
}

console.log(`\n${passed} passaram, ${failures.length} falharam, ${pulados} pulados`);
if (failures.length) { console.log(`Falhas: ${failures.join(' | ')}`); process.exitCode = 1; }
void gitPC;
