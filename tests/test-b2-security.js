// B2.5: Security efetivo. Sem rede, sem Discord, sem IA.
//  1. YUI_POLICY_ENFORCE_CLASSES: cada classe imposta bloqueia o que a matriz nega; vazio (padrão) = observe não bloqueia nada;
//  2. as lacunas da B2.2 têm linha na matriz (toda ferramenta do registro cai numa ação canônica);
//  3. guardToolCall: em enforce, ferramenta fora do registro é recusada; em observe nada muda;
//  4. autorização vinculada: uso único, maxUses, TTL de classe 3-4 (10 min, configurável), versão da ferramenta, persistência assinada;
//  5. auditoria: HMAC com o segredo local (padrão off), verificação e compatibilidade com linhas sem hmac.
// Execução: npm run test:b2security   (node tests/test-b2-security.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-b2sec-'));
process.env.YUI_AUDIT_FILE = path.join(tmp, 'audit.jsonl');
process.env.YUI_SEGREDO_LOCAL_FILE = path.join(tmp, 'segredo');
process.env.YUI_OWNER_ID = '111';
delete process.env.YUI_POLICY_MODE;
delete process.env.YUI_POLICY_ENFORCE_CLASSES;
delete process.env.YUI_AUDIT_HMAC;
delete process.env.YUI_APPROVALS_FILE;

const { createPolicyEngine } = await import('../src/core/security/policyEngine.js');
const { classeDaAcao, classesImpostas } = await import('../src/core/security/classes.js');
const { canonicalAction, MATRIX, ORIGINS, ESCRITA_ISOLADA } = await import('../src/core/security/permissionMatrix.js');
const { guardToolCall } = await import('../src/core/security/discordGuard.js');
const { createApprovalManager, TTL_MS } = await import('../src/core/security/approvalManager.js');
const { audit, verifyAudit } = await import('../src/core/audit.js');
const { listar } = await import('../src/core/runtime/registro.js');
const { POLICY_STATES, ROLES } = await import('../src/core/permissions.js');

let ok = 0;
const falhas = [];
const test = async (nome, fn) => { try { await fn(); ok += 1; console.log(`ok   ${nome}`); } catch (e) { falhas.push(nome); console.log(`FALHA ${nome}\n  ${e.message}`); } };
const engine = (env) => createPolicyEngine({ env, readOnly: () => false, auditFn: () => {} });
const membro = { role: ROLES.MEMBER, platform: 'discord' };

await test('classes: parse de YUI_POLICY_ENFORCE_CLASSES (vazio, lista, faixa, all, lixo)', () => {
  assert.equal(classesImpostas({}).size, 0);
  assert.deepEqual([...classesImpostas({ YUI_POLICY_ENFORCE_CLASSES: '3, 4' })], [3, 4]);
  assert.deepEqual([...classesImpostas({ YUI_POLICY_ENFORCE_CLASSES: '5-7' })], [5, 6, 7]);
  assert.equal(classesImpostas({ YUI_POLICY_ENFORCE_CLASSES: 'all' }).size, 7);
  assert.deepEqual([...classesImpostas({ YUI_POLICY_ENFORCE_CLASSES: '0,9,x,2' })], [2]);
});

await test('lacunas da B2.2: toda ferramenta do registro cai numa ação da matriz', () => {
  const sem = listar().filter((d) => !canonicalAction(d.acaoMatriz ?? d.id)).map((d) => d.id);
  assert.deepEqual(sem, []);
  assert.equal(canonicalAction('ia_automod'), 'moderation.ai_automod');
  assert.equal(MATRIX.get('moderation.ai_automod').decisions.MEMBER, POLICY_STATES.DENY);
  assert.equal(classeDaAcao('mcp.ponte'), 6);
});

await test('cada classe imposta bloqueia o que a matriz nega; as outras classes ficam como antes', () => {
  // Para cada classe com alguma ação negada a membro em servidor: impor a classe nega; não impor mantém o legado (allow).
  const porClasse = new Map();
  for (const [a, row] of MATRIX) if (row.decisions.MEMBER === POLICY_STATES.DENY) { const c = classeDaAcao(a); if (!porClasse.has(c)) porClasse.set(c, a); }
  assert.ok(porClasse.size >= 2, 'precisa de pelo menos 2 classes para comparar');
  for (const [c, acao] of porClasse) {
    const e = engine({ YUI_POLICY_ENFORCE_CLASSES: String(c) });
    const r = e.gate({ action: acao, ctx: membro, origin: ORIGINS.DISCORD_GUILD, legacy: 'allow' });
    assert.equal(r.enforced, true, `${acao} (classe ${c})`);
    assert.equal(r.decision, POLICY_STATES.DENY, `${acao} (classe ${c})`);
    const outra = [...porClasse].find(([k]) => k !== c);
    const r2 = e.gate({ action: outra[1], ctx: membro, origin: ORIGINS.DISCORD_GUILD, legacy: 'allow' });
    assert.equal(r2.enforced, false);
    assert.equal(r2.decision, POLICY_STATES.AUTO);
  }
});

await test('observe sem classes (padrão) não bloqueia nada', () => {
  const e = engine({});
  for (const [a] of MATRIX) {
    const r = e.gate({ action: a, ctx: membro, origin: ORIGINS.DISCORD_GUILD, legacy: 'allow' });
    assert.equal(r.enforced, false, a);
    assert.equal(r.decision, POLICY_STATES.AUTO, a);
  }
});

await test('guardToolCall: enforce recusa ferramenta fora do registro; observe deixa passar como antes', () => {
  const auditados = [];
  const enf = guardToolCall({ tool: 'ferramenta_inventada', userId: '222', engine: engine({ YUI_POLICY_MODE: 'enforce' }), auditFn: (ev, c, d) => auditados.push(d) });
  assert.ok(enf?.message, 'enforce deve recusar');
  assert.match(auditados[0].reason, /fora do registro/);
  assert.equal(guardToolCall({ tool: 'ferramenta_inventada', userId: '222', engine: engine({}), auditFn: () => {} }), null);
  // ferramenta registrada e permitida passa em enforce
  assert.equal(guardToolCall({ tool: 'search_game', userId: '222', engine: engine({ YUI_POLICY_MODE: 'enforce' }), auditFn: () => {} }), null);
  // enforce: membro em servidor pedindo a ponte MCP (classe 6) é negado pela matriz via registro
  assert.ok(guardToolCall({ tool: 'mcp.ponte', userId: '222', engine: engine({ YUI_POLICY_MODE: 'enforce' }), auditFn: () => {} })?.message);
});

await test('autorização: uso único, TTL de sempre sem classe, 10 min na classe 3-4 (e configurável)', () => {
  let t = 1_000;
  const m = createApprovalManager({ auditFn: () => {}, now: () => t });
  const a = m.request({ action: 'bds.write', params: { x: 1 }, level: 'ASK' });
  assert.equal(a.expiresAt - a.createdAt, TTL_MS.ASK);
  const b = m.request({ action: 'bds.write', params: { x: 1 }, level: 'ASK', riskClass: 3 });
  assert.equal(b.expiresAt - b.createdAt, 600_000);
  const m2 = createApprovalManager({ auditFn: () => {}, now: () => t, env: { YUI_APPROVAL_TTL_CLASSE_3_4_MS: '30000' } });
  const c = m2.request({ action: 'bds.write', params: {}, level: 'ASK', riskClass: 4 });
  assert.equal(c.expiresAt - c.createdAt, 30_000);
  m.decide(b.id, { approve: true, approverRole: ROLES.OWNER, approverOrigin: ORIGINS.LOCAL_PC });
  t += 300_000; // 5 min: ainda vale
  assert.equal(m.consume(b.id, { action: 'bds.write', params: { x: 1 } }).ok, true);
  assert.equal(m.consume(b.id, { action: 'bds.write', params: { x: 1 } }).ok, false, 'uso único');
  const d = m.request({ action: 'bds.write', params: {}, level: 'ASK', riskClass: 3 });
  m.decide(d.id, { approve: true, approverRole: ROLES.OWNER, approverOrigin: ORIGINS.LOCAL_PC });
  t += 600_001;
  assert.equal(m.consume(d.id, { action: 'bds.write', params: {} }).ok, false, 'expirado');
});

await test('autorização: maxUses e versão da ferramenta', () => {
  const m = createApprovalManager({ auditFn: () => {} });
  const a = m.request({ action: 'bds.write', params: { y: 2 }, level: 'ASK', maxUses: 2, toolVersion: '1.0.0' });
  m.decide(a.id, { approve: true, approverRole: ROLES.OWNER, approverOrigin: ORIGINS.LOCAL_PC });
  assert.equal(m.consume(a.id, { action: 'bds.write', params: { y: 2 }, toolVersion: '1.0.0' }).usesLeft, 1);
  assert.equal(m.consume(a.id, { action: 'bds.write', params: { y: 2 }, toolVersion: '1.0.0' }).ok, true);
  assert.equal(m.consume(a.id, { action: 'bds.write', params: { y: 2 }, toolVersion: '1.0.0' }).ok, false, 'esgotado');
  const b = m.request({ action: 'bds.write', params: {}, level: 'ASK', toolVersion: '1.0.0' });
  m.decide(b.id, { approve: true, approverRole: ROLES.OWNER, approverOrigin: ORIGINS.LOCAL_PC });
  const r = m.consume(b.id, { action: 'bds.write', params: {}, toolVersion: '1.1.0' });
  assert.equal(r.ok, false);
  assert.match(r.reason, /versão/);
});

await test('autorização: persistência opcional sobrevive à reinicialização, sem parâmetros brutos, e recusa arquivo adulterado', () => {
  const arq = path.join(tmp, 'aut.json');
  const m = createApprovalManager({ auditFn: () => {}, persistFile: arq });
  const a = m.request({ action: 'bds.write', params: { segredoDoUsuario: 'abc123' }, level: 'ASK', riskClass: 3 });
  m.decide(a.id, { approve: true, approverRole: ROLES.OWNER, approverOrigin: ORIGINS.LOCAL_PC });
  const bruto = fs.readFileSync(arq, 'utf8');
  assert.ok(!bruto.includes('abc123'), 'parâmetros brutos não podem ir para o arquivo');
  const m2 = createApprovalManager({ auditFn: () => {}, persistFile: arq });
  assert.equal(m2.consume(a.id, { action: 'bds.write', params: { segredoDoUsuario: 'abc123' } }).ok, true);
  // adulterar: trocar a ação no arquivo invalida a assinatura
  const b = m2.request({ action: 'bds.write', params: {}, level: 'ASK' });
  m2.decide(b.id, { approve: true, approverRole: ROLES.OWNER, approverOrigin: ORIGINS.LOCAL_PC });
  const dados = JSON.parse(fs.readFileSync(arq, 'utf8'));
  dados.tickets[0].ticket.action = 'bds.purge';
  fs.writeFileSync(arq, JSON.stringify(dados));
  const viol = [];
  const m3 = createApprovalManager({ auditFn: (ev) => viol.push(ev), persistFile: arq });
  assert.equal(m3.get(b.id), null);
  assert.ok(viol.includes('policy.violation'));
});

await test('auditoria: HMAC desligado por padrão; ligado assina e a verificação pega adulteração; linhas antigas continuam válidas', () => {
  audit('teste.sem_hmac', null, { a: 1 });
  let linhas = fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(linhas.at(-1).hmac, undefined);
  audit('teste.com_hmac', null, { a: 2 }, { env: { ...process.env, YUI_AUDIT_HMAC: 'on' } });
  linhas = fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.match(linhas.at(-1).hmac, /^[0-9a-f]{64}$/);
  assert.equal(verifyAudit().ok, true);
  assert.equal(verifyAudit(undefined, { exigirHmac: true }).ok, false, 'linha antiga sem hmac falha só quando exigido');
  linhas.at(-1).hmac = '0'.repeat(64);
  fs.writeFileSync(process.env.YUI_AUDIT_FILE, linhas.map((l) => JSON.stringify(l)).join('\n') + '\n');
  const v = verifyAudit();
  assert.equal(v.ok, false);
  assert.match(v.errors[0].reason, /HMAC inválido/);
});

await test('autorização persistida: editar status/usos no arquivo ou trocar a versão da política invalida o ticket', () => {
  const arq = path.join(tmp, 'aut-estado.json');
  const m = createApprovalManager({ auditFn: () => {}, persistFile: arq });
  const p = m.request({ action: 'bds.write', params: { a: 1 }, level: 'ASK' });
  const dados = JSON.parse(fs.readFileSync(arq, 'utf8'));
  dados.tickets[0].ticket.status = 'APPROVED';
  fs.writeFileSync(arq, JSON.stringify(dados));
  const viol = [];
  const m2 = createApprovalManager({ auditFn: (ev) => viol.push(ev), persistFile: arq });
  assert.equal(m2.get(p.id), null, 'PENDING virado APPROVED no arquivo não pode valer');
  assert.equal(m2.consume(p.id, { action: 'bds.write', params: { a: 1 } }).ok, false);
  assert.ok(viol.includes('policy.violation'));
  // maxUses > 1: zerar uses no arquivo não reabre a aprovação
  const arq2 = path.join(tmp, 'aut-usos.json');
  const m3 = createApprovalManager({ auditFn: () => {}, persistFile: arq2 });
  const q = m3.request({ action: 'bds.write', params: {}, level: 'ASK', maxUses: 2 });
  m3.decide(q.id, { approve: true, approverRole: ROLES.OWNER, approverOrigin: ORIGINS.LOCAL_PC });
  assert.equal(m3.consume(q.id, { action: 'bds.write', params: {} }).ok, true);
  const d2 = JSON.parse(fs.readFileSync(arq2, 'utf8'));
  d2.tickets[0].ticket.uses = 0;
  fs.writeFileSync(arq2, JSON.stringify(d2));
  assert.equal(createApprovalManager({ auditFn: () => {}, persistFile: arq2 }).get(q.id), null);
  // versão da política diferente: descartado (o arquivo assinado com outra versão não sobrevive ao deploy)
  const m4 = createApprovalManager({ auditFn: () => {}, persistFile: arq2 });
  const r = m4.request({ action: 'bds.write', params: {}, level: 'ASK' });
  const d3 = JSON.parse(fs.readFileSync(arq2, 'utf8'));
  d3.tickets.find((x) => x.ticket.id === r.id).ticket.policyVersion = '0.9.0';
  fs.writeFileSync(arq2, JSON.stringify(d3));
  assert.equal(createApprovalManager({ auditFn: () => {}, persistFile: arq2 }).get(r.id), null);
});

await test('guardToolCall usa o env do motor (não o process.env) para saber se há classe imposta', () => {
  const e = engine({ YUI_POLICY_ENFORCE_CLASSES: '4' });
  assert.equal(e.env.YUI_POLICY_ENFORCE_CLASSES, '4');
  assert.equal(guardToolCall({ tool: 'ferramenta_inventada', userId: '222', engine: e, auditFn: () => {} }), null, 'observe: segue como antes');
});

await test('somente leitura (YUI_READ_ONLY): editar e propor no laboratório passam (só a cópia isolada); o que mexe no computador continua negado (01/12/2026)', () => {
  const dono = { role: ROLES.OWNER, platform: 'desktop' };
  for (const classes of ['', 'all', '1-7']) {
    const ro = createPolicyEngine({ env: { YUI_POLICY_ENFORCE_CLASSES: classes }, readOnly: () => true, auditFn: () => {} });
    for (const acao of ['lab.leitura', 'lab.editar', 'lab.proposta']) {
      const r = ro.gate({ action: acao, ctx: dono, origin: ORIGINS.DISCORD_DM, legacy: 'allow', target: 'teste' });
      assert.equal(r.decision, POLICY_STATES.AUTO, `${acao} com classes "${classes}": ${r.verdict?.reason ?? r.reason ?? ''}`);
    }
    // com as classes impostas (a produção roda em enforce_class), o que mexe no computador segue negado pelo somente leitura; sem classes impostas (observar) vale o legado
    if (classes) {
      for (const acao of ['commands.run', 'dev.write_apply_diff']) {
        const r = ro.gate({ action: acao, ctx: dono, origin: ORIGINS.DISCORD_DM, legacy: 'allow', target: 'teste' });
        assert.equal(r.decision, POLICY_STATES.DENY, `${acao} tem de continuar negado no somente leitura (classes "${classes}")`);
      }
    }
  }
  // escrita isolada: continua `modifies` (é escrita), com a marca que o somente leitura reconhece
  for (const a of ['lab.editar', 'lab.proposta']) { assert.equal(MATRIX.get(a).modifies, true, a); assert.equal(MATRIX.get(a).escritaIsolada, true, a); }
});

await test('escritaIsolada: a lista é EXATAMENTE lab.editar e lab.proposta, todas `lab.*`, e nenhuma outra linha da matriz leva a marca', () => {
  const marcadas = [...MATRIX.values()].filter((r) => r.escritaIsolada === true).map((r) => r.action).sort();
  assert.deepEqual(marcadas, ['lab.editar', 'lab.proposta']);
  assert.deepEqual([...ESCRITA_ISOLADA].sort(), ['lab.editar', 'lab.proposta']);
  for (const a of marcadas) assert.ok(a.startsWith('lab.'), a);
  for (const r of MATRIX.values()) assert.equal(typeof r.escritaIsolada, 'boolean', r.action);
  for (const a of ['commands.run', 'dev.write_apply_diff', 'lab.leitura']) assert.equal(MATRIX.get(a).escritaIsolada, false, a);
});

await test('escritaIsolada só vale para lab.*: a marca em ação de outro prefixo derruba o módulo; lab.* com modifies e SEM a marca continua negada no somente leitura; a marca fora de lab.* não abre nada', async () => {
  // (1) o módulo não carrega com marca fora de lab.* (leitura do código-fonte: a verificação roda ao carregar)
  const fonte = fs.readFileSync(new URL('../src/core/security/permissionMatrix.js', import.meta.url), 'utf8');
  assert.match(fonte, /startsWith\('lab\.'\)\) throw new Error\(`escritaIsolada só vale para ações lab/);
  // (2) injeção na matriz (Map congelado ainda aceita set): lab.* modifies sem marca = DENY no somente leitura; com a marca = AUTO
  const molde = MATRIX.get('lab.editar');
  const novas = {
    'lab.teste_sem_marca': { ...molde, action: 'lab.teste_sem_marca', modifies: true, escritaIsolada: false },
    'lab.teste_com_marca': { ...molde, action: 'lab.teste_com_marca', modifies: true, escritaIsolada: true },
    // marca indevida em ação de outro prefixo (corrupção da matriz): o motor ainda nega
    'commands.teste_marca_indevida': { ...MATRIX.get('commands.run'), action: 'commands.teste_marca_indevida', modifies: true, escritaIsolada: true },
  };
  for (const [k, v] of Object.entries(novas)) MATRIX.set(k, Object.freeze(v));
  try {
    const ro = createPolicyEngine({ env: {}, readOnly: () => true, auditFn: () => {} });
    const dono = { action: null, role: ROLES.OWNER, origin: ORIGINS.DISCORD_DM };
    assert.equal(ro.evaluate({ ...dono, action: 'lab.teste_sem_marca' }).decision, POLICY_STATES.DENY);
    assert.equal(ro.evaluate({ ...dono, action: 'lab.teste_sem_marca' }).reason, 'modo somente leitura');
    assert.equal(ro.evaluate({ ...dono, action: 'lab.teste_com_marca' }).decision, POLICY_STATES.AUTO);
    assert.equal(ro.evaluate({ ...dono, action: 'commands.teste_marca_indevida' }).decision, POLICY_STATES.DENY, 'marca fora de lab.* não vale');
    const livre = createPolicyEngine({ env: {}, readOnly: () => false, auditFn: () => {} });
    assert.equal(livre.evaluate({ ...dono, action: 'lab.teste_sem_marca' }).decision, POLICY_STATES.AUTO, 'sem somente leitura a decisão é a da matriz');
  } finally { for (const k of Object.keys(novas)) MATRIX.delete(k); }
});

await test('somente leitura com classes "all" e "1-7": as três ações do laboratório ficam AUTO para o dono e commands.run e dev.write_apply_diff ficam DENY (dono no Desktop e na DM)', () => {
  for (const classes of ['all', '1-7']) {
    const ro = createPolicyEngine({ env: { YUI_POLICY_ENFORCE_CLASSES: classes }, readOnly: () => true, auditFn: () => {} });
    for (const origin of [ORIGINS.DISCORD_DM, ORIGINS.REMOTE]) {
      for (const acao of ['lab.leitura', 'lab.editar', 'lab.proposta']) {
        assert.equal(ro.gate({ action: acao, ctx: { role: ROLES.OWNER, platform: 'desktop' }, origin, legacy: 'allow', target: 't' }).decision, POLICY_STATES.AUTO, `${acao} ${classes} ${origin}`);
      }
    }
    for (const acao of ['commands.run', 'dev.write_apply_diff']) {
      assert.equal(ro.gate({ action: acao, ctx: { role: ROLES.OWNER, platform: 'desktop' }, origin: ORIGINS.DISCORD_DM, legacy: 'allow', target: 't' }).decision, POLICY_STATES.DENY, `${acao} ${classes}`);
    }
  }
});

fs.rmSync(tmp, { recursive: true, force: true });
if (falhas.length) { console.log(`\n${ok} verificações ok, ${falhas.length} FALHARAM:\n - ${falhas.join('\n - ')}`); process.exit(1); }
console.log(`\n${ok} verificações ok (test:b2security)`);
