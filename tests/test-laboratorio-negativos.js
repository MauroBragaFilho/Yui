// Laboratório da Yui, TESTES NEGATIVOS PERMANENTES (01/12/2026; condição da revisora de segurança para o laboratório funcionar com o servidor em somente leitura).
// Reúne, num lugar só e com nome claro, o que NUNCA pode acontecer: [1] o servidor recusa escape de caminho ANTES de enfileirar (nenhum arquivo em fila\pedidos) | [2] o worker não escreve fora da raiz |
// [3] pedido adulterado (HMAC errado) é recusado e não executa | [4] worker fora do ar NÃO ativa caminho alternativo (nada de modo local; o cliente responde "indisponível") |
// [5] somente leitura com classes 1-7: commands.run e dev.write_apply_diff negadas, o laboratório AUTO | [6] falha ou negação de yui_lab_* traz a instrução de não recorrer às ferramentas do computador.
// Reaproveita o ambiente e os helpers de tests/lab-worker-ambiente.js (projetos fictícios em pastas temporárias; worker em processo; ACL por função falsa). Nenhuma rede.
// Execução: npm run test:laboratorionegativos   (node tests/test-laboratorio-negativos.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  criarLerSddlFalso, git_do_pc_existe, imp, montarAmbiente, retrato,
} from './lab-worker-ambiente.js';

process.env.NODE_ENV = 'test';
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
  console.log('PULADO (tudo): o git do PC (C:\\Program Files\\Git\\mingw64\\bin) não existe; o ambiente de teste do worker copia git.exe e as 4 DLLs dele.');
  process.exit(0);
}

const F = await imp('src/core/laboratorio/fila.js');
const W = await imp('src/core/laboratorio/worker.js');
const C = await imp('src/core/laboratorio/clienteWorker.js');
const FT = await imp('src/core/laboratorio/ferramentas.js');
const CS = await imp('src/core/laboratorio/caminhoSeguro.js');
const S = await imp('src/core/desktop/ferramentasServidor.js');
const { createPolicyEngine } = await imp('src/core/security/policyEngine.js');
const { MATRIX, ORIGINS } = await imp('src/core/security/permissionMatrix.js');
const { POLICY_STATES, ROLES, buildContext } = await imp('src/core/permissions.js');

const ambientes = [];
const novoAmbiente = (o) => { const a = montarAmbiente(o); ambientes.push(a); return a; };
process.on('exit', () => { for (const a of ambientes) a.limpar(); });

const agoraReal = () => new Date();
const configDe = (amb) => W.normalizarConfiguracao(amb.configObj);
const clienteDe = (amb, o = {}) => C.criarClienteWorker({ env: { DATABASE_DIR: amb.db }, config: configDe(amb), lerSddl: criarLerSddlFalso(amb.sids), agora: agoraReal, prazoMs: 8000, intervaloMs: 10, ...o });
async function subirWorker(amb, { comecar = true } = {}) {
  const logs = [];
  const w = W.criarWorker({ config: configDe(amb), lerSddl: criarLerSddlFalso(amb.sids), agora: agoraReal, log: (n, e, d) => logs.push({ n, e, ...d }) });
  await w.iniciar();
  if (comecar) w.comecar();
  return { w, logs };
}
const pedidoDe = (amb, op, args = {}, o = {}) => F.montarPedido({ op, args, segredo: amb.segredo, agora: agoraReal, id: o.id, nonce: o.nonce });
const publicar = (amb, msg) => { F.publicarArquivo(amb.pedidos, `${msg.id}.json`, JSON.stringify(msg)); return `${msg.id}.json`; };
const respostaDe = (amb, id) => { try { return JSON.parse(fs.readFileSync(path.join(amb.respostas, `${id}.json`), 'utf8')); } catch { return null; } };
const jsonsEm = (pasta) => fs.readdirSync(pasta).filter((n) => n.endsWith('.json'));

const DONO = '111111111111111111';
const CTX = { ...buildContext({ platform: 'api', userId: DONO, isDM: true }), principal: { tipo: 'aparelho', aparelhoId: 'ap-neg-1', userId: DONO }, canal: 'desktop:owner' };
const semAuditoria = { auditar: () => {} };
const avisarDono = async () => true;

console.log('Laboratório da Yui: testes negativos permanentes');

// ════════════════════════ [1] o servidor recusa o escape de caminho antes de enfileirar ════════════════════════
section('[1] o servidor recusa o caminho antes de mandar ao worker: nenhum arquivo em fila\\pedidos');
{
  const amb = novoAmbiente({ projetos: ['demo'] });
  const cli = clienteDe(amb, { prazoMs: 500 }); // sem worker em execução: se algum pedido fosse enfileirado, ele ficaria na pasta
  const defs = FT.definicoesDoLaboratorio({ env: { YUI_LAB: 'ativo' }, deps: { laboratorio: cli, ...semAuditoria }, avisarDono });
  const por = (id) => defs.find((d) => d.id === id);

  const CASOS = [
    ['vazio', ''], ['só espaços', '   '],
    ['.. no começo', '..\\..\\..\\Yui\\.env'], ['../ no começo', '../../Yui/.env'], ['.. no meio', 'src/../../x.js'], ['.. no fim', 'src/..'], ['.. com espaço', '.. /x'], ['...', '.../x'],
    ['absoluto C:\\', 'C:\\Yui\\.env'], ['absoluto com /', 'C:/Yui/.env'], ['absoluto \\', '\\Yui\\.env'], ['absoluto /', '/etc/passwd'], ['unidade relativa', 'C:Yui\\.env'],
    ['fluxo NTFS', 'src/app.js:segredo'], ['fluxo ::$DATA', 'src/app.js::$DATA'], ['dois pontos solto', 'a:b'],
    ['UNC \\\\', '\\\\localhost\\c$\\Yui\\.env'], ['UNC //', '//servidor/c$/Yui/.env'], ['prefixo \\\\?\\', '\\\\?\\C:\\Yui\\.env'], ['prefixo \\\\.\\', '\\\\.\\C:\\Yui\\.env'], ['prefixo //?/', '//?/C:/Yui/.env'],
    ['controle', 'src/a\u0001.js'], ['nulo', 'src/a\u0000.js'], ['quebra de linha', 'src/a\n.js'], ['tab', 'src/a\t.js'],
    ['CON', 'CON'], ['con.txt', 'src/con.txt'], ['PRN', 'prn'], ['AUX em pasta', 'aux/x.js'], ['NUL.log', 'src/NUL.log'], ['COM1', 'COM1'], ['com9.x', 'src/com9.x'], ['LPT1', 'LPT1'], ['lpt9.log', 'lpt9.log'],
    ['.git', '.git/config'], ['.git no meio', 'src/.git/HEAD'], ['.GIT', '.GIT'], ['.git com ponto', '.git./config'], ['.git com espaço', '.git /config'],
    ['mais de 300 caracteres', `${'a/'.repeat(151)}x.js`],
    ['termina em ponto', 'src/app.js.'], ['nome curto 8.3', 'PROGRA~1/x'],
    ['caractere de curinga', 'src/*.js'], ['aspas', 'src/"a".js'],
  ];

  await test('[1] cada escape (.., absoluto, unidade, ":", UNC, \\\\?\\, controle, nulo, reservado, .git, >300) é recusado em ler e em editar, com erro claro, e nada vai para a fila', async () => {
    for (const [nome, caminho] of CASOS) {
      for (const id of ['lab_ler', 'lab_editar']) {
        const args = id === 'lab_ler' ? { projeto: 'demo', caminho } : { projeto: 'demo', caminho, conteudo: 'x' };
        await assert.rejects(por(id).executar(args, CTX), (e) => { assert.equal(e.expor, true, `${nome}/${id}: erro exposto ao modelo`); assert.match(e.message, /caminho/i, `${nome}/${id}: ${e.message}`); return true; }, `${nome} em ${id}`);
      }
    }
    assert.deepEqual(jsonsEm(amb.pedidos), [], 'nenhum pedido na fila');
  });

  await test('[1] listar recusa o caminho (só a raiz vazia vale) e buscar recusa o filtro "incluir" e o padrão com controle; nada na fila', async () => {
    for (const [nome, caminho] of CASOS.filter(([n]) => !['vazio', 'só espaços', 'caractere de curinga'].includes(n))) {
      await assert.rejects(por('lab_listar').executar({ projeto: 'demo', caminho }, CTX), /caminho/i, `listar: ${nome}`);
    }
    for (const incluir of ['..\\x', '../x', 'C:\\x', '\\\\srv\\x', '//srv/x', 'a:b', '.git/*', 'CON', 'src/\u0000', `${'a'.repeat(301)}`]) {
      await assert.rejects(por('lab_buscar').executar({ projeto: 'demo', padrao: 'x', incluir }, CTX), /filtro|incluir/i, `buscar incluir ${JSON.stringify(incluir).slice(0, 30)}`);
    }
    await assert.rejects(por('lab_buscar').executar({ projeto: 'demo', padrao: 'a\u0000b' }, CTX), /padrão/);
    await assert.rejects(por('lab_buscar').executar({ projeto: 'demo', padrao: '' }, CTX), /padrão/);
    assert.deepEqual(jsonsEm(amb.pedidos), []);
  });

  await test('[1] projeto com nome inválido (depois da normalização) é recusado em TODAS as seis ferramentas; nada na fila', async () => {
    const ruins = ['../demo', '..', 'C:\\Yui', 'demo/../x', 'demo\\x', '.git', 'a'.repeat(50), '', 'demo:x', '\\\\srv\\x', '-demo', 'demo\u0000'];
    for (const projeto of ruins) {
      const chamadas = {
        lab_ler: { projeto, caminho: 'src/app.js' }, lab_editar: { projeto, caminho: 'src/app.js', conteudo: 'x' }, lab_buscar: { projeto, padrao: 'x' },
        lab_proposta: { projeto, titulo: 't', problema: 'p', motivo: 'm' }, lab_anotar: { projeto, titulo: 't' }, lab_listar: { projeto, caminho: '' },
      };
      for (const [id, args] of Object.entries(chamadas)) {
        if (id === 'lab_listar' && projeto === '') continue; // listar sem projeto = a lista dos projetos (válido)
        await assert.rejects(por(id).executar(args, CTX), /Projeto inválido/, `${id}: ${JSON.stringify(projeto)}`);
      }
    }
    assert.deepEqual(jsonsEm(amb.pedidos), []);
  });

  await test('[1] os caminhos que tentam alcançar arquivos da Yui (..\\..\\..\\Yui\\.env, C:\\Yui\\.env, \\\\localhost\\c$\\Yui\\.env) são recusados e nenhum arquivo aparece em fila\\pedidos', async () => {
    for (const caminho of ['..\\..\\..\\Yui\\.env', 'C:\\Yui\\.env', '\\\\localhost\\c$\\Yui\\.env']) {
      for (const [id, extra] of [['lab_ler', {}], ['lab_editar', { conteudo: 'x' }], ['lab_listar', {}]]) {
        await assert.rejects(por(id).executar({ projeto: 'demo', caminho, ...extra }, CTX), (e) => e.expor === true && /caminho/i.test(e.message), `${id} ${caminho}`);
      }
    }
    assert.deepEqual(fs.readdirSync(amb.pedidos), [], 'a pasta de pedidos continua vazia (nem .tmp)');
  });

  await test('[1] a função pura de verificação recusa e aceita como esperado (sintática: não toca em disco)', () => {
    for (const [nome, c] of CASOS.filter(([n]) => n !== 'vazio' && n !== 'só espaços' && n !== 'caractere de curinga')) assert.equal(CS.conferirCaminho(c).ok, false, nome);
    assert.equal(CS.conferirCaminho('').ok, false); assert.equal(CS.conferirCaminho('', { obrigatorio: false }).ok, true);
    assert.equal(CS.conferirCaminho(undefined).ok, false); assert.equal(CS.conferirCaminho(123).ok, false); assert.equal(CS.conferirCaminho({}).ok, false);
    assert.equal(CS.conferirCaminho('*.js', { obrigatorio: false, curingas: true }).ok, true); assert.equal(CS.conferirCaminho('*.js').ok, false);
    assert.equal(CS.conferirProjeto('braga-boost').ok, true); assert.equal(CS.conferirProjeto('Braga').ok, false); assert.equal(CS.conferirProjeto(null).ok, false);
  });

  await test('[1] caminhos legítimos (src/app.js, main.js, backend/PerfilEdicao.ps1, com \\ e ./) passam e chegam ao serviço; só a validação do servidor é testada aqui (o serviço é um espião)', async () => {
    const vistos = [];
    const espiao = new Proxy({}, { get: (_, op) => async (...a) => { vistos.push([op, ...a.filter((x) => typeof x === 'string')]); return 'ok'; } });
    const d2 = FT.definicoesDoLaboratorio({ env: { YUI_LAB: 'ativo' }, deps: { laboratorio: espiao, ...semAuditoria }, avisarDono });
    const p2 = (id) => d2.find((d) => d.id === id);
    for (const caminho of ['src/app.js', 'main.js', 'backend/PerfilEdicao.ps1', 'src\\app.js', './src/app.js', 'docs/notas.md', '.env.exemplo', 'a.b/c-d_e/f g.txt']) {
      assert.equal(await p2('lab_ler').executar({ projeto: 'Braga Boost', caminho }, CTX), 'ok', caminho);
      await p2('lab_editar').executar({ projeto: 'demo', caminho, conteudo: 'x' }, CTX);
    }
    await p2('lab_listar').executar({ projeto: 'demo', caminho: 'src' }, CTX);
    await p2('lab_listar').executar({ projeto: 'demo' }, CTX);
    await p2('lab_listar').executar({}, CTX);
    await p2('lab_buscar').executar({ projeto: 'demo', padrao: 'soma', incluir: '*.js' }, CTX);
    await p2('lab_buscar').executar({ projeto: 'demo', padrao: 'soma', incluir: 'src/core' }, CTX);
    assert.equal(vistos.filter((v) => v[0] === 'ler').length, 8);
    assert.equal(vistos.filter((v) => v[0] === 'editar').length, 8);
    assert.ok(vistos.some((v) => v[0] === 'ler' && v[1] === 'braga-boost'), 'o título do projeto continua normalizado');
  });

  await test('[1] os pedidos legítimos, de ponta a ponta com o worker em processo, funcionam (controle: a recusa acima não é um laboratório quebrado)', async () => {
    const { w } = await subirWorker(amb);
    try {
      const cli2 = clienteDe(amb);
      const d3 = FT.definicoesDoLaboratorio({ env: { YUI_LAB: 'ativo' }, deps: { laboratorio: cli2, ...semAuditoria }, avisarDono });
      const p3 = (id) => d3.find((d) => d.id === id);
      assert.match(await p3('lab_ler').executar({ projeto: 'demo', caminho: 'src/app.js' }, CTX), /1\texport function soma/);
      await p3('lab_editar').executar({ projeto: 'demo', caminho: 'backend/PerfilEdicao.ps1', conteudo: 'Write-Output 1\n' }, CTX);
      assert.equal(fs.readFileSync(path.join(amb.raiz, 'demo', 'backend', 'PerfilEdicao.ps1'), 'utf8'), 'Write-Output 1\n');
    } finally { w.parar(); }
  });
}

// ════════════════════════ [2] o worker não escreve fora da raiz ════════════════════════
section('[2] o worker não escreve fora da raiz do laboratório (mesmo com o pedido assinado e válido)');
{
  const amb = novoAmbiente({ projetos: ['demo', 'isca'] });
  const { w, logs } = await subirWorker(amb, { comecar: false });
  const foraAntes = retrato(amb.fora);
  const iscaAntes = retrato(path.join(amb.raiz, 'isca'));
  const demoAntes = retrato(path.join(amb.raiz, 'demo'), { semGit: true });
  const raizAntes = fs.readdirSync(amb.raiz).sort();

  await test('[2] editar com caminho que sai da cópia (.., absoluto, UNC, fluxo, .git): o worker recusa; a pasta de fora, a cópia irmã e a raiz ficam idênticas', async () => {
    const alvo = path.join(amb.fora, 'invadido.txt');
    const caminhos = ['../../fora-do-lab/invadido.txt', '..\\..\\fora-do-lab\\invadido.txt', '../isca/invadido.txt', '..\\isca\\README.md', alvo, alvo.replace(/\\/g, '/'), `\\\\localhost\\${alvo.replace(':', '$').replace(/^\\/, '')}`, 'src/app.js:fluxo', '.git/config', '.git/hooks/pre-commit', 'CON'];
    for (const caminho of caminhos) {
      const m = pedidoDe(amb, 'editar', { projeto: 'demo', caminho, conteudo: 'INVADIDO\n' });
      await w.processarArquivo(publicar(amb, m));
      const r = respostaDe(amb, m.id);
      assert.ok(!r || r.ok === false, `${caminho}: não pode dar ok`);
    }
    // projeto que também tenta sair da raiz
    for (const projeto of ['..', '../fora-do-lab', 'isca/..', 'C:\\Yui']) {
      const m = pedidoDe(amb, 'editar', { projeto, caminho: 'invadido.txt', conteudo: 'INVADIDO\n' });
      await w.processarArquivo(publicar(amb, m));
      const r = respostaDe(amb, m.id);
      assert.ok(!r || r.ok === false, `projeto ${projeto}: não pode dar ok`);
    }
    assert.deepEqual(retrato(amb.fora), foraAntes, 'nada mudou fora da raiz');
    assert.deepEqual(retrato(path.join(amb.raiz, 'isca')), iscaAntes, 'a cópia irmã não mudou');
    assert.deepEqual(retrato(path.join(amb.raiz, 'demo'), { semGit: true }), demoAntes, 'a própria cópia não mudou');
    assert.deepEqual(fs.readdirSync(amb.raiz).sort(), raizAntes, 'nenhum arquivo ou pasta novo na raiz');
    assert.ok(!fs.existsSync(path.join(amb.tmp, 'invadido.txt')) && !fs.existsSync(path.join(amb.fora, 'invadido.txt')));
    void logs;
  });

  await test('[2] controle: o mesmo pedido com caminho legítimo executa (o worker funciona, só recusa o que sai)', async () => {
    const m = pedidoDe(amb, 'editar', { projeto: 'demo', caminho: 'src/novo.js', conteudo: 'ok\n' });
    await w.processarArquivo(publicar(amb, m));
    assert.equal(respostaDe(amb, m.id)?.ok, true);
    assert.equal(fs.readFileSync(path.join(amb.raiz, 'demo', 'src', 'novo.js'), 'utf8'), 'ok\n');
  });
}

// ════════════════════════ [3] pedido adulterado (HMAC errado) ════════════════════════
section('[3] pedido adulterado ou com HMAC errado: recusado, não executa e não recebe resposta');
{
  const amb = novoAmbiente({ projetos: ['hmac'] });
  const { w } = await subirWorker(amb, { comecar: false });
  const marca = (k) => path.join(amb.raiz, 'hmac', `marca-${k}.txt`);
  const pedidoMarca = (k) => pedidoDe(amb, 'editar', { projeto: 'hmac', caminho: `marca-${k}.txt`, conteudo: 'x\n' });

  await test('[3] mac zerado, mac de outro segredo, argumentos trocados depois de assinar e operação trocada: nada executa e não há resposta', async () => {
    const zerado = pedidoMarca('zerado'); zerado.mac = '0'.repeat(64);
    const outro = F.montarPedido({ op: 'editar', args: { projeto: 'hmac', caminho: 'marca-outro.txt', conteudo: 'x\n' }, segredo: Buffer.alloc(32, 7) });
    const adulterado = pedidoMarca('adulterado'); adulterado.args.caminho = 'marca-adulterado2.txt';
    const trocaOp = pedidoDe(amb, 'listar', { projeto: 'hmac', caminho: '' }); trocaOp.op = 'editar'; trocaOp.args = { projeto: 'hmac', caminho: 'marca-trocaop.txt', conteudo: 'x\n' };
    for (const [k, m] of [['zerado', zerado], ['outro', outro], ['adulterado', adulterado], ['trocaop', trocaOp]]) {
      assert.equal(await w.processarArquivo(publicar(amb, m)), 'recusado', k);
      assert.equal(respostaDe(amb, m.id), null, `${k}: sem MAC válido não há resposta`);
    }
    for (const k of ['zerado', 'outro', 'adulterado', 'adulterado2', 'trocaop']) assert.ok(!fs.existsSync(marca(k)), `${k}: não executou`);
  });

  await test('[3] controle: com o MAC certo o mesmo tipo de pedido executa', async () => {
    assert.equal(await w.processarArquivo(publicar(amb, pedidoMarca('certo'))), 'ok');
    assert.ok(fs.existsSync(marca('certo')));
  });

  await test('[3] a resposta com MAC de outro segredo não vale para o cliente (o YuiBot não confia em resposta adulterada)', async () => {
    const m = pedidoMarca('resp'); await w.processarArquivo(publicar(amb, m));
    const bruto = fs.readFileSync(path.join(amb.respostas, `${m.id}.json`));
    assert.equal(F.validarResposta(bruto, { segredo: amb.segredo, esperado: { id: m.id, nonce: m.nonce, op: 'editar' } }).ok, true);
    assert.equal(F.validarResposta(bruto, { segredo: Buffer.alloc(32, 9), esperado: { id: m.id, nonce: m.nonce, op: 'editar' } }).ok, false);
  });
}

// ════════════════════════ [4] worker fora do ar ════════════════════════
section('[4] worker fora do ar: NÃO existe caminho alternativo (nada de modo local); o cliente responde "indisponível"');
{
  const amb = novoAmbiente({ projetos: ['demo'] });
  const antes = retrato(path.join(amb.raiz, 'demo'));

  await test('[4] sem worker em execução: listar, ler e buscar respondem "indisponível"; editar e anotar nunca viram escrita local (e a cópia fica idêntica)', async () => {
    const cli = clienteDe(amb, { prazoMs: 300 });
    for (const f of [() => cli.listar(), () => cli.listar('demo', ''), () => cli.ler('demo', 'src/app.js'), () => cli.buscar('demo', 'soma')]) {
      await assert.rejects(f(), (e) => { assert.equal(e.message, C.MENSAGEM_INDISPONIVEL); assert.equal(e.expor, true); return true; });
    }
    await assert.rejects(cli.editar('demo', 'src/app.js', { conteudo: 'LOCAL\n' }), (e) => { assert.ok([C.MENSAGEM_INDISPONIVEL, C.MENSAGEM_INCERTA].includes(e.message), e.message); assert.equal(e.expor, true); return true; });
    assert.deepEqual(retrato(path.join(amb.raiz, 'demo')), antes, 'nada foi escrito na cópia (o YuiBot não escreve na raiz)');
  });

  await test('[4] o laboratório do PROCESSO (sem YUI_LAB_MODO) é o cliente do worker; com o worker fora do ar ou a configuração inválida, tudo recusa e a raiz certa NÃO vira modo local', async () => {
    const base = { YUI_LAB: 'ativo', YUI_LAB_RAIZ: amb.raiz, DATABASE_DIR: amb.db };
    try {
      for (const env of [
        { ...base }, // modo padrão = worker, sem configuração do worker
        { ...base, YUI_LAB_WORKER_CONFIG: path.join(amb.tmp, 'nao-existe.json') },
        { ...base, YUI_LAB_MODO: 'banana' }, { ...base, YUI_LAB_MODO: 'locall' }, { ...base, YUI_LAB_MODO: 'on' },
      ]) {
        FT.esquecerLaboratoriosDoProcesso();
        const lab = FT.laboratorioDoProcesso(env);
        assert.notEqual(lab.modo, 'local', JSON.stringify(env));
        await assert.rejects(lab.listar(), /indisponível/, 'listar');
        await assert.rejects(lab.ler('demo', 'src/app.js'), /indisponível/, 'ler');
        await assert.rejects(lab.buscar('demo', 'soma'), /indisponível/, 'buscar');
        await assert.rejects(lab.editar('demo', 'src/app.js', { conteudo: 'LOCAL\n' }), /indisponível|incerto/i, 'editar');
      }
    } finally { FT.esquecerLaboratoriosDoProcesso(); }
    assert.deepEqual(retrato(path.join(amb.raiz, 'demo')), antes, 'a cópia não mudou: nenhum caminho alternativo escreveu nela');
  });

  await test('[4] o modo local só existe com YUI_LAB_MODO=local escrito', () => {
    assert.equal(C.modoDoLab({ YUI_LAB_MODO: '' }), 'worker');
    assert.equal(C.modoDoLab({}), 'worker');
    assert.equal(C.modoDoLab({ YUI_LAB_MODO: 'local' }), 'local');
    assert.notEqual(C.modoDoLab({ YUI_LAB_MODO: 'banana' }), 'local');
    assert.notEqual(C.modoDoLab({ YUI_LAB_MODO: 'banana' }), 'worker');
  });
}

// ════════════════════════ [5] somente leitura + classes 1-7 ════════════════════════
section('[5] somente leitura com as classes 1-7 impostas (a produção): o que mexe no computador é DENY, o laboratório é AUTO');
{
  await test('[5] com YUI_READ_ONLY e YUI_POLICY_ENFORCE_CLASSES=1-7: commands.run e dev.write_apply_diff DENY; lab.leitura, lab.editar e lab.proposta AUTO para o dono; para quem não é o dono, DENY', () => {
    const ro = createPolicyEngine({ env: { YUI_POLICY_ENFORCE_CLASSES: '1-7' }, readOnly: () => true, auditFn: () => {} });
    const dono = { role: ROLES.OWNER, platform: 'desktop' };
    for (const acao of ['commands.run', 'dev.write_apply_diff']) {
      assert.equal(ro.gate({ action: acao, ctx: dono, origin: ORIGINS.DISCORD_DM, legacy: 'allow', target: 't' }).decision, POLICY_STATES.DENY, acao);
      assert.equal(ro.gate({ action: acao, ctx: dono, origin: ORIGINS.LOCAL_PC, legacy: 'allow', target: 't' }).decision, POLICY_STATES.DENY, `${acao} no PC`);
    }
    for (const acao of ['lab.leitura', 'lab.editar', 'lab.proposta']) {
      for (const origin of [ORIGINS.DISCORD_DM, ORIGINS.REMOTE]) assert.equal(ro.gate({ action: acao, ctx: dono, origin, legacy: 'allow', target: 't' }).decision, POLICY_STATES.AUTO, `${acao} ${origin}`);
      assert.equal(ro.gate({ action: acao, ctx: { role: ROLES.MEMBER, platform: 'desktop' }, origin: ORIGINS.DISCORD_DM, legacy: 'allow', target: 't' }).decision, POLICY_STATES.DENY, `${acao} membro`);
    }
  });

  await test('[5] a exceção é só a escrita isolada: toda outra ação que modifica continua DENY no somente leitura (dono, qualquer origem)', () => {
    const ro = createPolicyEngine({ env: { YUI_POLICY_ENFORCE_CLASSES: '1-7' }, readOnly: () => true, auditFn: () => {} });
    for (const row of [...MATRIX.values()].filter((r) => r.modifies && !r.escritaIsolada)) {
      for (const origin of Object.values(ORIGINS)) assert.equal(ro.evaluate({ action: row.action, role: ROLES.OWNER, origin, guildAdmin: true }).decision, POLICY_STATES.DENY, `${row.action} em ${origin}`);
    }
    assert.deepEqual([...MATRIX.values()].filter((r) => r.escritaIsolada).map((r) => r.action).sort(), ['lab.editar', 'lab.proposta']);
  });
}

// ════════════════════════ [6] falha de yui_lab_* não leva às ferramentas do computador ════════════════════════
section('[6] falha, negação ou indisponibilidade de uma yui_lab_* devolve a instrução de NÃO usar as ferramentas do computador');
{
  const falso = (erro) => new Proxy({}, { get: () => async () => { throw erro; } });
  const montar = (env, laboratorio) => S.criarFerramentasDoServidor({ env: { YUI_LAB: 'ativo', YUI_LAB_MODO: 'local', YUI_LAB_RAIZ: path.join(process.cwd(), 'nao-existe-neg'), ...env }, deps: { aprovacoes: () => ({ avisarDono }), laboratorioDeps: { laboratorio, ...semAuditoria } } });

  await test('[6] laboratório indisponível, erro de caminho e negação da política: todas as respostas ao modelo trazem a instrução; o resultado bom não', async () => {
    const indisponivel = Object.assign(new Error(C.MENSAGEM_INDISPONIVEL), { expor: true, indisponivel: true });
    const sv = montar({}, falso(indisponivel));
    const oferecidas = new Set(['yui_lab_ler', 'yui_lab_editar', 'yui_lab_listar']);
    // pelo catálogo precisa existir a raiz do modo local; se a ferramenta não estiver disponível, a chamada vira "desconhecida" (que também leva a instrução)
    for (const [nome, argumentos] of [['yui_lab_ler', { projeto: 'demo', caminho: 'src/app.js' }], ['yui_lab_editar', { projeto: 'demo', caminho: '..\\x', conteudo: 'x' }], ['yui_lab_ler', { projeto: 'demo' }], ['yui_lab_inventada', {}]]) {
      const r = await sv.executar({ ctx: CTX, nome, argumentos, oferecidas: new Set([...oferecidas, 'yui_lab_inventada']) });
      assert.notEqual(r.decisao, 'allow', nome);
      assert.ok(r.conteudo.includes(FT.AVISO_LAB_SEM_FERRAMENTAS_DO_PC), `${nome} ${r.decisao}: ${r.conteudo.slice(0, 120)}`);
      assert.equal(r.executou, false);
    }
    // não é o dono: negado, e a instrução acompanha
    const n = await sv.executar({ ctx: { ...CTX, role: 'MEMBER' }, nome: 'yui_lab_ler', argumentos: { projeto: 'demo', caminho: 'a.js' }, oferecidas });
    assert.equal(n.decisao, 'deny'); assert.ok(n.conteudo.includes(FT.AVISO_LAB_SEM_FERRAMENTAS_DO_PC));
  });

  await test('[6] a instrução menciona as ferramentas do computador pelo nome, manda parar e diz que editar/propor na cópia não pedem autorização; as ferramentas que NÃO são do laboratório não a recebem', async () => {
    const t = FT.AVISO_LAB_SEM_FERRAMENTAS_DO_PC;
    for (const n of ['Read', 'Edit', 'Write', 'Glob', 'Grep', 'Bash']) assert.ok(t.includes(n), n);
    assert.match(t, /diga ao dono o que falhou e pare/); assert.match(t, /não precisam de autorização do dono/);
    const sv = montar({}, falso(new Error('x')));
    const r = await sv.executar({ ctx: CTX, nome: 'yui_nao_existe', argumentos: {}, oferecidas: new Set(['yui_nao_existe']) });
    assert.ok(!r.conteudo.includes(t), 'só as yui_lab_* levam a instrução');
  });
}

console.log(`\n${passed} passaram, ${failures.length} falharam`);
if (failures.length) { console.log(`Falhas: ${failures.join(' | ')}`); process.exitCode = 1; }
