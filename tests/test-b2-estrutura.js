// B2.8: testes ESTRUTURAIS iniciais da Fase B2 (docs/inteligencia/B2_2_8_Implementacao_Inicial.md). Sem rede, sem Discord, sem bancos reais, sem IA.
//  1. o registro central de ferramentas valida TODAS as ferramentas reais e rejeita cada tipo de definição inválida;
//  2. cobertura: toda ferramenta do mcp_tools.json, do rádio, do Agent (tools.js) e dos planos tem entrada no registro (falha se alguém criar uma sem registrar);
//  3. contratos (RequestContext, InterpretResult, SecurityDecision, ExecutionRequest/Result): formas mínimas e validadores puros;
//  4. permissão ausente = negado; autorização ausente, de outra ferramenta, de outros parâmetros, expirada ou já usada = negada;
//  5. falha de provedor / OmniRoute (Neon) fora: o AI Manager cai para o gateway próprio, com dublês (nenhuma chamada de rede);
//  6. idempotência do approvalManager: o mesmo ticket não vale duas vezes;
//  7. regra de ouro: nada em produção importa o registro; ele não importa executor nenhum.
// Execução: npm run test:b2estrutura   (node tests/test-b2-estrutura.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const repoRoot = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-b2-estrutura-'));
Object.assign(process.env, {
  DATABASE_DIR: path.join(tmp, 'db'), YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: '111111111111111111', YUI_MEMORY_ENABLED: 'false', YUI_ALERTS: 'false',
  YUI_GATEWAY_IN_CHAIN: 'false', LOG_LEVEL: 'error', YUI_CONTEXT_ENABLED: 'false', YUI_POLICY_MODE: 'observe', YUI_IA_SONDA_INTERVALO_S: '0', YUI_IA_PERFIL_TIMEOUT_MS: '3000',
  YUI_SEARCH_BUDGET_FILE: path.join(tmp, 'search-budget.json'), YUI_CHANNEL_SECRET_FILE: path.join(tmp, 'secrets', 'channel-secret.json'),
  YUI_TOOLS_PC_ENABLED: 'true', YUI_BDS_URL: 'http://127.0.0.1:9', YUI_APP_IMAGEM: 'false',
});
for (const k of ['GROQ_API_KEY', 'GROQ_API_KEYS', 'GEMINI_API_KEYS', 'GEMINI_API_KEY', 'HF_TOKEN', 'OPENROUTER_API_KEY', 'TOGETHER_API_KEY', 'LM_STUDIO_API_KEY', 'AI_API_KEY', 'AI_BASE_URL', 'LOCAL_LLM_URL',
  'AI_BACKEND', 'YUI_IA_PERFIS', 'YUI_IA_PERFIS_ARQUIVO', 'YUI_MOTOR_AGENTE', 'AI_PRIVATE_LOCAL_ONLY']) delete process.env[k];
fs.mkdirSync(path.join(tmp, 'db'), { recursive: true });

const imp = (rel) => import(pathToFileURL(path.join(repoRoot, rel)).href);
const lerJson = (rel) => JSON.parse(fs.readFileSync(path.join(repoRoot, rel), 'utf8').replace(/^﻿/, ''));

let passed = 0;
const failures = [];
const test = async (name, fn) => {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (err) {
    failures.push(name);
    console.log(`  FALHA ${name}\n        ${String(err?.stack ?? err).split('\n').slice(0, 8).join('\n        ')}`);
  }
};
const section = (t) => console.log(`\n${t}`);

const contratos = await imp('src/core/runtime/contratos.js');
const def = await imp('src/core/runtime/toolDefinition.js');
const reg = await imp('src/core/runtime/registro.js');
const { MATRIX } = await imp('src/core/security/permissionMatrix.js');

const registro = reg.criarRegistroPadrao();
const modelo = (over = {}) => ({ ...structuredClone(registro.consultar('system.info')), ...over });

// ═════════════════════════════════════════════════════════════════════════════════════════════
section('1. O registro valida todas as ferramentas reais');
// ═════════════════════════════════════════════════════════════════════════════════════════════
await test('o catálogo inteiro entra no registro (cada declaração passa no validador) e os ids são únicos', () => {
  assert.ok(registro.tamanho() >= 100, `esperava >= 100 ferramentas, veio ${registro.tamanho()}`);
  assert.equal(registro.tamanho(), reg.CATALOGO.length);
  assert.equal(new Set(reg.CATALOGO.map((d) => d.id)).size, reg.CATALOGO.length, 'id duplicado no catálogo');
  for (const d of reg.CATALOGO) {
    const v = def.validarDefinicao(d);
    assert.ok(v.ok, `${d.id}: ${v.erros.join('; ')}`);
  }
});

await test('toda ferramenta tem classe 1 a 7, versão MAJOR.MINOR.PATCH, origem e canais conhecidos; as 7 classes aparecem', () => {
  const classes = new Set();
  for (const d of registro.listar()) {
    assert.ok(Number.isInteger(d.riskClass) && d.riskClass >= 1 && d.riskClass <= 7, d.id);
    assert.match(d.version, /^\d+\.\d+\.\d+$/, d.id);
    assert.ok(def.ORIGENS_DE_FERRAMENTA.includes(d.origin), d.id);
    classes.add(d.riskClass);
  }
  assert.deepEqual([...classes].sort(), [1, 2, 3, 4, 5, 6, 7], 'o inventário tem ao menos uma ferramenta de cada classe');
  for (const origem of def.ORIGENS_DE_FERRAMENTA) assert.ok(registro.listar({ origem }).length > 0, `nenhuma ferramenta de origem ${origem}`);
});

await test('as ações da matriz de políticas citadas existem na matriz real (permissionMatrix.js)', () => {
  for (const d of registro.listar()) if (d.acaoMatriz) assert.ok(MATRIX.has(d.acaoMatriz), `${d.id}: ação ${d.acaoMatriz} não está na matriz`);
});

await test('consultar: devolve a definição (congelada), nula para id desconhecido e para versão que não existe (default-deny)', () => {
  const d = registro.consultar('commands.run');
  assert.equal(d.riskClass, 6);
  assert.equal(d.confirmationPolicy, 'critical');
  assert.equal(registro.consultar('nao.existe'), null);
  assert.equal(registro.consultar('commands.run', '9.9.9'), null);
  assert.equal(registro.consultar('commands.run', '1.0.0')?.id, 'commands.run');
  assert.equal(registro.consultar('get_help')?.id, 'show_bot_menu', 'o apelido que o llmHandler aceita resolve para a ferramenta');
  assert.throws(() => { d.riskClass = 1; }, TypeError, 'a definição devolvida é congelada');
  assert.throws(() => { d.sideEffects.push('x'); }, TypeError);
  assert.equal(reg.consultar('system.info').id, 'system.info', 'o registro do processo responde igual');
});

await test('listar: filtros por origem, classe, papel, canal, ligadas e fluxo central', () => {
  assert.ok(registro.listar({ origem: 'radio' }).every((d) => d.origin === 'radio'));
  assert.ok(registro.listar({ riskClass: 1 }).every((d) => d.riskClass === 1));
  assert.ok(registro.listar({ classeMinima: 5 }).every((d) => d.riskClass >= 5));
  assert.ok(registro.listar({ riskClass: [6, 7] }).every((d) => d.riskClass >= 6));
  assert.ok(registro.listar({ papel: 'guest' }).every((d) => d.roles.includes('guest')));
  assert.ok(registro.listar({ canal: 'panel' }).length > 0);
  assert.ok(registro.listar({ ligadas: false }).some((d) => d.id === 'mcp.ponte'), 'a ponte MCP sem chamador fica desligada');
  assert.ok(registro.listar({ ownerOnly: true }).every((d) => d.scope.ownerOnly));
  assert.equal(registro.listar({ origem: 'inexistente' }).length, 0);
  assert.equal(registro.listar().length, registro.tamanho());
});

await test('lacunas(): lista o que executa fora do fluxo central, com motivo, mais grave primeiro; as do inventário estão lá', () => {
  const l = registro.lacunas();
  assert.ok(l.length >= 30, `esperava dezenas de lacunas, veio ${l.length}`);
  for (const x of l) { assert.ok(x.id && x.motivo && x.riskClass >= 1 && x.riskClass <= 7); assert.equal(registro.consultar(x.id).fluxoCentral, false); }
  for (let i = 1; i < l.length; i += 1) assert.ok(l[i - 1].riskClass >= l[i].riskClass, 'ordenada da classe mais alta para a mais baixa');
  const ids = new Set(l.map((x) => x.id));
  for (const esperado of ['ia_automod', 'join_voice_call', 'radio_play_music', 'criar_lembrete', 'search_game', 'bds.buscar', 'prerota.memoria_conversa', 'live.falar_chat', 'moderacao.automod', 'slash.memoria_propria']) {
    assert.ok(ids.has(esperado), `lacuna esperada ausente: ${esperado}`);
  }
  for (const central of ['system.info', 'commands.run', 'biblioteca_buscar', 'generate_image', 'download_audio', 'api.reiniciar']) assert.ok(!ids.has(central), `${central} passa pelo fluxo central`);
  assert.ok(!ids.has('generate_reply') && !ids.has('radio_unknown_command'), 'ferramenta sem efeito não é lacuna');
  assert.ok(l.some((x) => x.semAcaoNaMatriz) && l.some((x) => !x.semAcaoNaMatriz));
});

await test('coerência: classes 5 a 7 sempre pedem confirmação; classe 1 só lê; planos de leitura são todos classe 1', () => {
  for (const d of registro.listar({ classeMinima: 5 })) assert.notEqual(d.confirmationPolicy, 'none', d.id);
  for (const d of registro.listar({ riskClass: 1 })) assert.equal(d.operation, 'read', d.id);
  for (const d of registro.listar({ origem: 'planos' })) assert.equal(d.riskClass, 1, d.id);
});

// ═════════════════════════════════════════════════════════════════════════════════════════════
section('2. O registro rejeita definições inválidas (cada regra)');
// ═════════════════════════════════════════════════════════════════════════════════════════════
const rejeita = (nome, mutar, trecho) => test(`rejeita: ${nome}`, () => {
  const r = reg.criarRegistro();
  const d = modelo({ id: 'teste.nova' });
  mutar(d);
  assert.throws(() => r.registrar(d), (e) => e instanceof reg.ErroDeRegistro && e.code === 'DEFINICAO_INVALIDA' && e.erros.some((m) => m.includes(trecho)), `esperava erro com "${trecho}"`);
  assert.equal(r.tamanho(), 0, 'nada entra no registro');
  assert.equal(r.consultar('teste.nova'), null);
});
await rejeita('sem classe de risco', (d) => { delete d.riskClass; }, 'riskClass ausente');
await rejeita('classe nula', (d) => { d.riskClass = null; }, 'riskClass ausente');
await rejeita('classe 0', (d) => { d.riskClass = 0; }, 'fora de 1 a 7');
await rejeita('classe 8', (d) => { d.riskClass = 8; }, 'fora de 1 a 7');
await rejeita('classe em texto', (d) => { d.riskClass = '3'; }, 'fora de 1 a 7');
await rejeita('classe fracionária', (d) => { d.riskClass = 2.5; }, 'fora de 1 a 7');
await rejeita('id vazio', (d) => { d.id = ''; }, 'id inválido');
await rejeita('id com espaço ou maiúscula', (d) => { d.id = 'Teste Nova'; }, 'id inválido');
await rejeita('sem versão', (d) => { delete d.version; }, 'version inválida');
await rejeita('versão sem patch', (d) => { d.version = '1.0'; }, 'version inválida');
await rejeita('versão com texto', (d) => { d.version = 'v1.0.0'; }, 'version inválida');
await rejeita('sem descrição', (d) => { d.description = ''; }, 'description ausente');
await rejeita('esquema ausente', (d) => { delete d.paramsSchema; }, 'paramsSchema precisa ser um objeto');
await rejeita('esquema que não é objeto', (d) => { d.paramsSchema = { type: 'string', properties: {}, additionalProperties: false }; }, 'type precisa ser "object"');
await rejeita('esquema sem properties', (d) => { d.paramsSchema = { type: 'object', additionalProperties: false }; }, 'properties precisa ser um objeto');
await rejeita('esquema sem additionalProperties', (d) => { d.paramsSchema = { type: 'object', properties: {} }; }, 'additionalProperties precisa ser booleano');
await rejeita('esquema com tipo desconhecido', (d) => { d.paramsSchema = { type: 'object', properties: { a: { type: 'texto' } }, additionalProperties: false }; }, 'type desconhecido');
await rejeita('esquema com required fora de properties', (d) => { d.paramsSchema = { type: 'object', properties: { a: { type: 'string' } }, required: ['b'], additionalProperties: false }; }, 'não está em properties');
await rejeita('esquema com enum vazio', (d) => { d.paramsSchema = { type: 'object', properties: { a: { type: 'string', enum: [] } }, additionalProperties: false }; }, 'enum precisa ser uma lista não vazia');
await rejeita('canal desconhecido', (d) => { d.allowedChannels = ['discord', 'telegram']; }, 'canal desconhecido: telegram');
await rejeita('sem canal nenhum', (d) => { d.allowedChannels = []; }, 'allowedChannels');
await rejeita('papel desconhecido', (d) => { d.roles = ['superdono']; }, 'papel desconhecido');
await rejeita('origem desconhecida', (d) => { d.origin = 'telegram'; }, 'origin desconhecida');
await rejeita('reversibilidade desconhecida', (d) => { d.reversibility = 'talvez'; }, 'reversibility desconhecida');
await rejeita('idempotência fora de booleano', (d) => { d.idempotent = 'sim'; }, 'idempotent precisa ser booleano');
await rejeita('operação desconhecida', (d) => { d.operation = 'hackear'; }, 'operation desconhecida');
await rejeita('classe 6 sem confirmação', (d) => { d.riskClass = 6; d.operation = 'execute'; d.confirmationPolicy = 'none'; }, 'exigem confirmationPolicy');
await rejeita('classe 1 que não é leitura', (d) => { d.operation = 'delete'; }, 'classe 1 só pode ter operation');
await rejeita('timeout absurdo', (d) => { d.timeoutMs = 0; }, 'timeoutMs inválido');
await test('rejeita: definição nula ou lista, e id duplicado (o primeiro continua valendo)', () => {
  const r = reg.criarRegistro();
  assert.throws(() => r.registrar(null), reg.ErroDeRegistro);
  assert.throws(() => r.registrar([]), reg.ErroDeRegistro);
  const a = modelo({ id: 'teste.a', description: 'primeira versão da ferramenta' });
  r.registrar(a);
  assert.throws(() => r.registrar(modelo({ id: 'teste.a', description: 'segunda, tentando sobrescrever' })), (e) => e.code === 'ID_DUPLICADO');
  assert.equal(r.tamanho(), 1);
  assert.equal(r.consultar('teste.a').description, 'primeira versão da ferramenta');
  a.description = 'mudou depois de registrar';
  assert.equal(r.consultar('teste.a').description, 'primeira versão da ferramenta', 'o registro guarda cópia: mexer no original não altera o registro');
});

await test('validarParametros: campo desconhecido, obrigatório ausente, tipo, enum e tamanho', () => {
  const d = registro.consultar('search_and_download_music');
  assert.ok(def.validarParametros(d, { query: 'welcome', selected_index: 2 }).ok);
  assert.ok(!def.validarParametros(d, { query: 'a', extra: 1 }).ok, 'campo desconhecido');
  assert.ok(!def.validarParametros(d, { query: 5 }).ok, 'tipo errado');
  const r = registro.consultar('download_audio');
  assert.ok(!def.validarParametros(r, {}).ok, 'obrigatório ausente');
  const g = registro.consultar('gta_online');
  assert.ok(def.validarParametros(g, { tipo: 'semanal' }).ok);
  assert.ok(!def.validarParametros(g, { tipo: 'mensal' }).ok, 'fora da lista');
  assert.ok(!def.validarParametros(registro.consultar('biblioteca_buscar'), { nome: 'x'.repeat(81) }).ok, 'passa do tamanho');
  assert.ok(!def.validarParametros(d, 'texto').ok, 'parâmetros que não são objeto');
});

// ═════════════════════════════════════════════════════════════════════════════════════════════
section('3. Cobertura: toda ferramenta real tem entrada no registro');
// ═════════════════════════════════════════════════════════════════════════════════════════════
const nomesDoEsquema = (d) => Object.keys(d.paramsSchema.properties).sort();

await test('mcp_tools.json: as 21 ferramentas (nome e parâmetros) estão no registro', () => {
  const json = lerJson('src/data/mcp_tools.json');
  assert.ok(json.length >= 21);
  for (const t of json) {
    const fn = t.function;
    const d = registro.consultar(fn.name);
    assert.ok(d, `ferramenta do mcp_tools.json sem entrada no registro: ${fn.name}`);
    assert.equal(d.origin, 'mcp', fn.name);
    assert.deepEqual(nomesDoEsquema(d), Object.keys(fn.parameters?.properties ?? {}).sort(), `parâmetros de ${fn.name} diferem do mcp_tools.json`);
    assert.deepEqual([...(d.paramsSchema.required ?? [])].sort(), [...(fn.parameters?.required ?? [])].sort(), `obrigatórios de ${fn.name} diferem`);
  }
  assert.equal(registro.listar({ origem: 'mcp' }).length, json.length, 'o registro não tem ferramenta "mcp" que o JSON não oferece');
});

await test('radioMCPTools.json: as ferramentas do rádio estão no registro', () => {
  const json = lerJson('src/music/radioMCPTools.json');
  assert.ok(json.length >= 12);
  for (const t of json) {
    const fn = t.function;
    const d = registro.consultar(fn.name);
    assert.ok(d, `ferramenta do rádio sem entrada no registro: ${fn.name}`);
    assert.equal(d.origin, 'radio', fn.name);
    assert.deepEqual(nomesDoEsquema(d), Object.keys(fn.parameters?.properties ?? {}).sort(), `parâmetros de ${fn.name} diferem do radioMCPTools.json`);
    assert.deepEqual([...(d.paramsSchema.required ?? [])].sort(), [...(fn.parameters?.required ?? [])].sort(), `obrigatórios de ${fn.name} diferem`);
  }
});

await test('Agent (core/agent/tools.js): toda ferramenta registrada tem entrada, com o mesmo esquema, papel mínimo e confirmação', async () => {
  const tools = await imp('src/core/agent/tools.js');
  tools.clearTools();
  try {
    tools.registerBuiltinTools();
    tools.registerImageTool();
    const feitas = tools.listTools();
    assert.ok(feitas.length >= 11, `esperava as 11 ferramentas do Agent, vieram ${feitas.length}`);
    for (const t of feitas) {
      const d = registro.consultar(t.name);
      assert.ok(d, `ferramenta do Agent sem entrada no registro: ${t.name}`);
      assert.equal(d.origin, 'agent', t.name);
      assert.deepEqual(nomesDoEsquema(d), Object.keys(t.params).sort(), `parâmetros de ${t.name} diferem de tools.js`);
      assert.equal(d.paramsSchema.additionalProperties, t.lenient === true, `${t.name}: lenient e additionalProperties devem combinar`);
      assert.equal(d.scope.ownerOnly, t.minRole === 'OWNER', `${t.name}: papel mínimo difere`);
      if (t.confirm) assert.notEqual(d.confirmationPolicy, 'none', `${t.name} exige confirmação no Agent`);
      if (t.access === 'read') assert.ok(d.riskClass <= 2, `${t.name} é de leitura no Agent`);
      if (t.access === 'execute') assert.ok(d.riskClass >= 2, `${t.name} executa no Agent`);
      for (const [k, p] of Object.entries(t.params)) {
        assert.equal(d.paramsSchema.properties[k].type, p.type, `${t.name}.${k}: tipo`);
        assert.equal((d.paramsSchema.required ?? []).includes(k), p.required === true, `${t.name}.${k}: obrigatório`);
      }
    }
  } finally { tools.clearTools(); }
});

await test('planos (core/planos/ferramentas.js): as 10 ferramentas fechadas têm entrada, com a mesma ação da matriz e os mesmos parâmetros', async () => {
  const { criarFerramentasDePlano } = await imp('src/core/planos/ferramentas.js');
  const mapa = criarFerramentasDePlano({ env: { ...process.env } });
  assert.ok(mapa.size >= 10);
  for (const [nome, f] of mapa) {
    const d = registro.consultar(nome);
    assert.ok(d, `ferramenta de plano sem entrada no registro: ${nome}`);
    assert.equal(d.origin, 'planos', nome);
    assert.equal(d.acaoMatriz, f.action, `${nome}: ação da matriz`);
    assert.deepEqual(nomesDoEsquema(d), Object.keys(f.params ?? {}).sort(), `parâmetros de ${nome} diferem`);
    assert.equal(f.access ?? 'read', 'read', `${nome}: planos são só de leitura`);
    assert.equal(d.riskClass, 1, nome);
  }
  assert.equal(registro.listar({ origem: 'planos' }).length, mapa.size, 'o registro não tem ferramenta de plano a mais');
});

await test('toda ferramenta do inventário que o código de fato nomeia no despachante do llmHandler (toolData.tool === ...) está no registro', () => {
  const fonte = fs.readFileSync(path.join(repoRoot, 'src/handlers/llmHandler.js'), 'utf8');
  const nomes = [...fonte.matchAll(/(?<!typeof )toolData\.tool\s*===\s*'([a-z_]+)'/g)].map((m) => m[1]);
  assert.ok(nomes.length > 5, 'o despachante deveria comparar vários nomes de ferramenta');
  for (const n of new Set(nomes)) assert.ok(registro.consultar(n), `o llmHandler despacha "${n}", que não está no registro`);
});

// ═════════════════════════════════════════════════════════════════════════════════════════════
section('4. Contratos: formas mínimas e validadores puros');
// ═════════════════════════════════════════════════════════════════════════════════════════════
const ctxBom = () => ({ requestId: 'r1', correlationId: 'c1', receivedAt: '2026-11-28T12:00:00.000Z', principal: { id: '111', type: 'owner', authLevel: 'discord-session' },
  channel: { type: 'discord', kind: 'dm' }, origin: { type: 'direct', trusted: true }, locale: 'pt-BR', timezone: 'America/Cuiaba', memoryScope: 'personal' });
const interpBom = () => ({ status: 'classified', intents: [{ id: 'agenda.consultar', entities: { periodo: 'hoje' }, confidence: 0.9, missing: [], source: 'rule' }], ambiguous: false, reasons: [], parserVersion: '1.0.0' });
const autBom = (over = {}) => ({ id: 'a1', principalId: '111', toolId: 'agenda', toolVersion: '1.0.0', paramsHash: 'h', scope: ['agenda'], notBefore: '2026-11-28T12:00:00.000Z',
  expiresAt: '2026-11-28T12:10:00.000Z', maxUses: 1, usedCount: 0, policyVersion: 'p1', signature: 's', ...over });

await test('RequestContext: forma mínima aceita; principal, canal, origem, fuso e data inválidos são recusados', () => {
  assert.ok(contratos.validarRequestContext(ctxBom()).ok);
  const ruim = (mut, trecho) => { const c = ctxBom(); mut(c); const v = contratos.validarRequestContext(c); assert.ok(!v.ok && v.erros.some((e) => e.includes(trecho)), `${trecho}: ${v.erros}`); };
  ruim((c) => { delete c.requestId; }, 'requestId');
  ruim((c) => { delete c.principal; }, 'principal ausente');
  ruim((c) => { c.principal.type = 'admin'; }, 'principal.type');
  ruim((c) => { c.principal.authLevel = 'cookie'; }, 'authLevel');
  ruim((c) => { c.channel.type = 'telegram'; }, 'channel.type');
  ruim((c) => { c.origin.trusted = 'sim'; }, 'origin.trusted');
  ruim((c) => { c.origin.type = 'sonho'; }, 'origin.type');
  ruim((c) => { c.timezone = 'UTC'; }, 'timezone');
  ruim((c) => { c.receivedAt = 'ontem'; }, 'receivedAt');
  assert.ok(!contratos.validarRequestContext(null).ok);
});

await test('InterpretResult: várias intenções aceitas; abster-se não traz intenção; interpretar nunca executa', () => {
  assert.ok(contratos.validarInterpretResult(interpBom()).ok);
  const duas = interpBom(); duas.intents.push({ id: 'lembrete.criar', entities: {}, confidence: 0.6, missing: ['quando'], source: 'model' });
  assert.ok(contratos.validarInterpretResult(duas).ok, 'a mesma mensagem pode ter várias intenções');
  assert.ok(contratos.validarInterpretResult({ status: 'abstain', intents: [], ambiguous: false, reasons: ['baixa confiança'], parserVersion: '1' }).ok);
  assert.ok(!contratos.validarInterpretResult({ ...interpBom(), status: 'abstain' }).ok, 'abstain com intenção');
  assert.ok(!contratos.validarInterpretResult({ ...interpBom(), status: 'ambiguous' }).ok, 'ambiguous precisa de ambiguous=true');
  assert.ok(!contratos.validarInterpretResult({ ...interpBom(), status: 'classified', intents: [] }).ok, 'classified sem intenção');
  const conf = interpBom(); conf.intents[0].confidence = 1.5;
  assert.ok(!contratos.validarInterpretResult(conf).ok, 'confiança fora de 0 a 1');
  const fonte = interpBom(); fonte.intents[0].source = 'adivinhacao';
  assert.ok(!contratos.validarInterpretResult(fonte).ok);
  for (const campo of ['execute', 'result', 'toolCalls', 'authorization']) assert.ok(!contratos.validarInterpretResult({ ...interpBom(), [campo]: {} }).ok, `a interpretação não pode trazer ${campo}`);
});

await test('SecurityDecision: allow exige autorização; deny nunca a traz; confirm exige a aprovação pedida', () => {
  assert.ok(contratos.validarSecurityDecision({ decision: 'allow', reason: 'leitura', policyVersion: 'p1', authorization: autBom() }).ok);
  assert.ok(!contratos.validarSecurityDecision({ decision: 'allow', reason: 'x', policyVersion: 'p1' }).ok, 'allow sem autorização');
  assert.ok(contratos.validarSecurityDecision({ decision: 'deny', reason: 'sem permissão', policyVersion: 'p1' }).ok);
  assert.ok(!contratos.validarSecurityDecision({ decision: 'deny', reason: 'x', policyVersion: 'p1', authorization: autBom() }).ok, 'deny com autorização');
  assert.ok(contratos.validarSecurityDecision({ decision: 'confirm', reason: 'classe 4', policyVersion: 'p1', requiredApproval: { level: 'ASK', allowedApprovalOrigin: 'ANY', ttlMs: 120000 } }).ok);
  assert.ok(!contratos.validarSecurityDecision({ decision: 'confirm', reason: 'x', policyVersion: 'p1' }).ok, 'confirm sem aprovação');
  assert.ok(!contratos.validarSecurityDecision({ decision: 'confirm', reason: 'x', policyVersion: 'p1', requiredApproval: { level: 'ASK', allowedApprovalOrigin: 'ANY', ttlMs: 1 }, authorization: autBom() }).ok, 'confirm já com autorização');
  assert.ok(!contratos.validarSecurityDecision({ decision: 'talvez', reason: 'x', policyVersion: 'p1' }).ok);
  assert.ok(!contratos.validarSecurityDecision({ decision: 'allow', reason: 'x', policyVersion: '', authorization: autBom() }).ok, 'sem policyVersion');
});

await test('ExecutionRequest e ExecutionResult: formas mínimas', () => {
  assert.ok(contratos.validarExecutionRequest({ toolId: 'agenda', toolVersion: '1.0.0', params: {}, authorization: autBom(), requestId: 'r', idempotencyKey: 'k' }).ok);
  assert.ok(!contratos.validarExecutionRequest({ toolId: 'agenda', toolVersion: '1.0.0', params: {}, authorization: autBom(), requestId: 'r' }).ok, 'sem chave de idempotência');
  assert.ok(!contratos.validarExecutionRequest({ toolId: 'agenda', toolVersion: '1.0.0', params: {}, requestId: 'r', idempotencyKey: 'k' }).ok, 'sem autorização');
  const ok = { status: 'success', result: 1, startedAt: '2026-11-28T12:00:00.000Z', completedAt: '2026-11-28T12:00:01.000Z', evidence: [], sideEffects: [] };
  assert.ok(contratos.validarExecutionResult(ok).ok);
  assert.ok(!contratos.validarExecutionResult({ ...ok, status: 'failed' }).ok, 'falha sem error');
  assert.ok(contratos.validarExecutionResult({ ...ok, status: 'timeout', error: { code: 'T', message: 'x', retryable: true } }).ok);
  assert.ok(!contratos.validarExecutionResult({ ...ok, error: { code: 'T' } }).ok, 'sucesso com error');
  assert.ok(!contratos.validarExecutionResult({ ...ok, status: 'quase' }).ok);
});

// ═════════════════════════════════════════════════════════════════════════════════════════════
section('5. Permissão e autorização ausentes = negado');
// ═════════════════════════════════════════════════════════════════════════════════════════════
await test('permissão ausente é NEGADA pelo validador; com a permissão, passa; papel, canal, bloqueio e ferramenta desligada também negam', () => {
  const agenda = registro.consultar('agenda');
  assert.deepEqual(agenda.requiredPermissions, ['plan.agenda_read']);
  const dono = { id: '1', type: 'owner' };
  const sem = contratos.conferirPermissao(agenda, { principal: dono, canal: 'discord', permissoes: [] });
  assert.equal(sem.permitido, false);
  assert.match(sem.motivo, /permissão ausente: plan\.agenda_read/);
  assert.equal(contratos.conferirPermissao(agenda, { principal: dono, canal: 'discord' }).permitido, false, 'sem lista de permissões = nenhuma');
  assert.equal(contratos.conferirPermissao(agenda, { principal: dono, canal: 'discord', permissoes: ['outra.coisa'] }).permitido, false);
  assert.equal(contratos.conferirPermissao(agenda, { principal: dono, canal: 'discord', permissoes: ['plan.agenda_read'] }).permitido, true);
  assert.equal(contratos.conferirPermissao(agenda, { principal: { id: '2', type: 'member' }, canal: 'discord', permissoes: ['plan.agenda_read'] }).permitido, false, 'ferramenta só do dono');
  assert.equal(contratos.conferirPermissao(agenda, { principal: { id: '2', type: 'blocked' }, canal: 'discord', permissoes: ['plan.agenda_read'] }).permitido, false);
  assert.equal(contratos.conferirPermissao(agenda, { principal: dono, canal: 'android', permissoes: ['plan.agenda_read'] }).permitido, false, 'canal fora da lista');
  assert.equal(contratos.conferirPermissao(agenda, { permissoes: ['plan.agenda_read'] }).permitido, false, 'sem principal');
  assert.equal(contratos.conferirPermissao(null, { principal: dono }).permitido, false, 'ferramenta fora do registro');
  const ponte = registro.consultar('mcp.ponte');
  assert.match(contratos.conferirPermissao(ponte, { principal: dono, canal: 'panel', permissoes: [] }).motivo, /desligada/);
});

await test('autorização ausente, de outra pessoa, ferramenta, versão ou parâmetros, expirada, ainda não válida ou já usada = negada; a certa = válida', () => {
  const pedido = { principalId: '111', toolId: 'agenda', toolVersion: '1.0.0', paramsHash: 'h', agora: Date.parse('2026-11-28T12:05:00.000Z') };
  assert.equal(contratos.conferirAutorizacao(autBom(), pedido).valida, true);
  assert.match(contratos.conferirAutorizacao(undefined, pedido).motivo, /ausente/);
  assert.match(contratos.conferirAutorizacao(null, pedido).motivo, /ausente/);
  assert.match(contratos.conferirAutorizacao(autBom({ principalId: '222' }), pedido).motivo, /outra pessoa/);
  assert.match(contratos.conferirAutorizacao(autBom({ toolId: 'tarefas' }), pedido).motivo, /outra ferramenta/);
  assert.match(contratos.conferirAutorizacao(autBom({ toolVersion: '2.0.0' }), pedido).motivo, /outra versão/);
  assert.match(contratos.conferirAutorizacao(autBom({ paramsHash: 'outro' }), pedido).motivo, /parâmetros diferem/);
  assert.match(contratos.conferirAutorizacao(autBom(), { ...pedido, agora: Date.parse('2026-11-28T12:10:00.000Z') }).motivo, /expirada/);
  assert.match(contratos.conferirAutorizacao(autBom(), { ...pedido, agora: Date.parse('2026-11-28T11:59:00.000Z') }).motivo, /ainda não vale/);
  assert.match(contratos.conferirAutorizacao(autBom({ usedCount: 1 }), pedido).motivo, /já usada/);
  assert.match(contratos.conferirAutorizacao({ ...autBom(), signature: '' }, pedido).motivo, /malformada/);
});

// ═════════════════════════════════════════════════════════════════════════════════════════════
section('6. Falha de provedor e OmniRoute (Neon) fora: o AI Manager cai para o gateway próprio');
// ═════════════════════════════════════════════════════════════════════════════════════════════
{
  process.env.OMNI_CHAVE_GERAL = 'chave-de-teste-b2';
  process.env.YUI_GATEWAY_CUSTOM = JSON.stringify([{ id: 'omniroute', label: 'OmniRoute (dublê)', baseUrl: 'http://127.0.0.1:9', apiKeyEnv: 'OMNI_CHAVE_GERAL', models: ['auto'], anonymous: true }]);
  process.env.YUI_IA_PERFIS = JSON.stringify({ conversa: { modelo: 'auto', maxTokens: 512, privacidade: 'geral', provedor: 'omniroute' } });
  const perfis = await imp('src/core/ai/perfis.js');
  perfis.esquecerConfigDePerfisParaTeste();
  const rota = await imp('src/core/ai/rotaPerfil.js');
  const manager = await imp('src/core/ai/manager.js');
  const { criarDisjuntor } = await imp('src/core/ai/disjuntor.js');
  const { default: axios } = await import('axios');

  // nenhuma chamada de rede de verdade: o fetch e o axios do processo falham na hora; só o dublê da rota responde
  const fetchReal = globalThis.fetch;
  let foraDoDuble = 0;
  globalThis.fetch = () => { foraDoDuble += 1; throw new Error('fetch bloqueado no teste'); };
  axios.post = axios.get = async () => { foraDoDuble += 1; throw new Error('offline (teste)'); };
  const chamadasAoGateway = [];
  manager.registerBackend({ name: 'gateway', local: false, chat: async (a) => { chamadasAoGateway.push(a.prompt); return 'GATEWAY-PROPRIO-OK'; } }, { activate: true });
  const ctx = { userId: '222222222222222222', platform: 'discord', memoryScope: 'public' };
  const pedir = () => manager.chat({ prompt: 'oi', system: 'SISTEMA', history: [], ctx, memoryBlock: '', perfil: { nome: 'conversa', ponto: 'conversa' } });
  const dubles = [];
  const comDuble = (impl) => rota.configurarRotaPerfilParaTeste({ fetchImpl: async (...a) => { dubles.push(a[0]); return impl(...a); }, alertar: () => {}, auditar: () => {}, log: { info() {}, warn() {}, error() {} } });
  const resposta = (status, corpo) => ({ ok: status >= 200 && status < 300, status, text: async () => (typeof corpo === 'string' ? corpo : JSON.stringify(corpo)), headers: { get: () => null } });
  const reiniciar = () => { rota.zerarEstadoParaTeste(); dubles.length = 0; chamadasAoGateway.length = 0; };

  try {
    await test('com o OmniRoute respondendo (dublê), o perfil atende e o gateway próprio NÃO é chamado', async () => {
      reiniciar();
      comDuble(async () => resposta(200, { choices: [{ message: { content: 'RESPOSTA-DO-OMNI' } }] }));
      assert.equal(await pedir(), 'RESPOSTA-DO-OMNI');
      assert.equal(chamadasAoGateway.length, 0);
      assert.equal(dubles.length, 1);
    });

    await test('OmniRoute INACESSÍVEL (conexão recusada, DNS, tempo esgotado, 500, 429, 401, resposta vazia ou inválida): cai para o gateway próprio, uma vez, sem erro para quem pediu', async () => {
      const falhas = {
        'conexão recusada': async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); },
        'DNS': async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); },
        'tempo esgotado': async (_u, o) => new Promise((_ok, no) => { o.signal.addEventListener('abort', () => no(Object.assign(new Error('abortado'), { name: 'AbortError' }))); }),
        '500': async () => resposta(500, 'erro'),
        '429': async () => resposta(429, 'cota'),
        '401': async () => resposta(401, 'sem chave'),
        'resposta vazia': async () => resposta(200, { choices: [{ message: { content: '' } }] }),
        'resposta inválida': async () => resposta(200, 'isto nao e json'),
      };
      process.env.YUI_IA_PERFIL_TIMEOUT_MS = '700';
      try {
        let n = 0;
        for (const [nome, impl] of Object.entries(falhas)) {
          reiniciar();
          comDuble(impl);
          assert.equal(await pedir(), 'GATEWAY-PROPRIO-OK', nome);
          assert.equal(chamadasAoGateway.length, 1, `${nome}: o gateway próprio atendeu uma vez`);
          assert.equal(dubles.length, 1, `${nome}: uma tentativa ao OmniRoute, sem repetir`);
          const u = rota.estadoDosPerfis().ultimas.at(-1);
          assert.deepEqual([u.perfil, u.resultado, u.fallback], ['conversa', 'fallback', true], nome);
          n += 1;
        }
        assert.equal(n, 8);
      } finally { process.env.YUI_IA_PERFIL_TIMEOUT_MS = '3000'; }
    });

    await test('provedor do perfil NÃO cadastrado: o mesmo fallback, sem chamar nada', async () => {
      reiniciar();
      process.env.YUI_IA_PERFIS = JSON.stringify({ conversa: { modelo: 'auto', maxTokens: 512, privacidade: 'geral', provedor: 'provedor-que-nao-existe' } });
      perfis.esquecerConfigDePerfisParaTeste();
      comDuble(async () => { throw new Error('não deveria chamar'); });
      assert.equal(await pedir(), 'GATEWAY-PROPRIO-OK');
      assert.equal(dubles.length, 0);
      process.env.YUI_IA_PERFIS = JSON.stringify({ conversa: { modelo: 'auto', maxTokens: 512, privacidade: 'geral', provedor: 'omniroute' } });
      perfis.esquecerConfigDePerfisParaTeste();
    });

    await test('uma chamada PRIVADA nunca é desviada para a rota geral (nem manda nada ao OmniRoute): o perfil geral recusa e o fluxo de hoje atende', async () => {
      reiniciar();
      comDuble(async () => resposta(200, { choices: [{ message: { content: 'NAO-DEVERIA-USAR' } }] }));
      const r = await rota.tentarPerfil({ perfil: { nome: 'conversa' }, privada: true, messages: [{ role: 'user', content: 'segredo' }] });
      assert.equal(r.via, 'nenhum');
      assert.equal(dubles.length, 0, 'nada saiu');
    });

    await test('sem configuração de perfis (padrão): nenhuma chamada ao OmniRoute e o gateway atende', async () => {
      reiniciar();
      delete process.env.YUI_IA_PERFIS;
      perfis.esquecerConfigDePerfisParaTeste();
      comDuble(async () => { throw new Error('não deveria chamar'); });
      assert.equal(await pedir(), 'GATEWAY-PROPRIO-OK');
      assert.equal(dubles.length, 0);
    });

    await test('disjuntor: 3 falhas seguidas abrem por 5 min (quem chama nem tenta); passado o prazo, UMA prova passa; o sucesso fecha', () => {
      let t = 1_000_000;
      const d = criarDisjuntor({ agora: () => t });
      assert.equal(d.permitir('omniroute'), true);
      for (let i = 0; i < 3; i += 1) d.falha('omniroute');
      assert.equal(d.estado('omniroute').estado, 'aberto');
      assert.equal(d.permitir('omniroute'), false, 'aberto: nem tenta');
      t += 5 * 60_000 + 1;
      assert.equal(d.permitir('omniroute'), true, 'a chamada de prova');
      assert.equal(d.permitir('omniroute'), false, 'só UMA prova por vez');
      d.sucesso('omniroute');
      assert.equal(d.estado('omniroute').estado, 'fechado');
      assert.equal(d.permitir('outro-provedor'), true, 'o disjuntor é por chave');
    });

    await test('nenhuma chamada de rede de verdade aconteceu em toda a seção', () => {
      assert.equal(foraDoDuble, 0, 'o fetch e o axios reais não foram usados');
    });
  } finally {
    rota.restaurarRotaPerfilParaTeste();
    globalThis.fetch = fetchReal;
  }
}

// ═════════════════════════════════════════════════════════════════════════════════════════════
section('7. Idempotência do approvalManager: o mesmo ticket não vale duas vezes');
// ═════════════════════════════════════════════════════════════════════════════════════════════
{
  const { createApprovalManager, LEVELS, STATUS, ApprovalError } = await imp('src/core/security/approvalManager.js');
  const eventos = [];
  let t = 5_000_000;
  const novo = () => createApprovalManager({ auditFn: (e, _c, d) => eventos.push({ e, ...d }), now: () => t });
  const dono = { approverId: '111', approverRole: 'OWNER', approverOrigin: 'LOCAL_PC' };
  const plano = (over = {}) => ({ action: 'apps.open', params: { name: 'bloco' }, level: LEVELS.ASK, requester: { userId: '111', role: 'OWNER' }, origin: 'LOCAL_PC', sessionId: 's1', summary: 'Abrir o bloco', ...over });

  await test('um ticket aprovado é consumido UMA vez; a segunda tentativa é recusada e registrada como replay', () => {
    eventos.length = 0;
    const m = novo();
    const tk = m.request(plano());
    m.decide(tk.id, { approve: true, ...dono });
    const a = m.consume(tk.id, { action: 'apps.open', params: { name: 'bloco' } });
    assert.equal(a.ok, true);
    const b = m.consume(tk.id, { action: 'apps.open', params: { name: 'bloco' } });
    assert.equal(b.ok, false);
    assert.match(b.reason, /já usada/);
    assert.equal(m.get(tk.id).status, STATUS.CONSUMED);
    assert.equal(m.stats().consumed, 1);
    assert.ok(eventos.some((x) => x.e === 'policy.violation' && x.violationType === 'ticket_replay'), 'o replay fica na auditoria');
  });

  await test('duas tentativas ao mesmo tempo: só uma consome (verificar e marcar é um passo só)', async () => {
    const m = novo();
    const tk = m.request(plano());
    m.decide(tk.id, { approve: true, ...dono });
    const r = await Promise.all([1, 2, 3, 4, 5].map(async () => m.consume(tk.id, { action: 'apps.open', params: { name: 'bloco' } })));
    assert.equal(r.filter((x) => x.ok).length, 1, 'exatamente uma execução');
    assert.equal(m.stats().consumed, 1);
  });

  await test('decidir duas vezes o mesmo ticket falha (409); decidir depois de recusar também; o ticket recusado não é consumível', () => {
    const m = novo();
    const tk = m.request(plano());
    m.decide(tk.id, { approve: true, ...dono });
    assert.throws(() => m.decide(tk.id, { approve: true, ...dono }), (e) => e instanceof ApprovalError && e.status === 409);
    const rec = m.request(plano());
    m.decide(rec.id, { approve: false, ...dono });
    assert.throws(() => m.decide(rec.id, { approve: true, ...dono }), (e) => e.status === 409);
    assert.equal(m.consume(rec.id, { action: 'apps.open', params: { name: 'bloco' } }).ok, false);
  });

  await test('um ticket vale só para a MESMA ação e os MESMOS parâmetros; tentar com outros o invalida de vez (não dá para "tentar de novo")', () => {
    const m = novo();
    const tk = m.request(plano());
    m.decide(tk.id, { approve: true, ...dono });
    assert.equal(m.consume(tk.id, { action: 'apps.open', params: { name: 'outro-programa' } }).ok, false);
    assert.equal(m.get(tk.id).status, STATUS.REJECTED);
    assert.equal(m.consume(tk.id, { action: 'apps.open', params: { name: 'bloco' } }).ok, false, 'depois do desvio, nem os parâmetros certos servem');
  });

  await test('tickets diferentes para o mesmo pedido são independentes: consumir um não consome o outro', () => {
    const m = novo();
    const a = m.request(plano());
    const b = m.request(plano());
    assert.notEqual(a.id, b.id);
    m.decide(a.id, { approve: true, ...dono });
    m.decide(b.id, { approve: true, ...dono });
    assert.equal(m.consume(a.id, { action: 'apps.open', params: { name: 'bloco' } }).ok, true);
    assert.equal(m.consume(a.id, { action: 'apps.open', params: { name: 'bloco' } }).ok, false);
    assert.equal(m.consume(b.id, { action: 'apps.open', params: { name: 'bloco' } }).ok, true);
  });

  await test('ticket expirado não é consumível e ticket inexistente é recusado (sem exceção)', () => {
    const m = novo();
    const tk = m.request(plano());
    m.decide(tk.id, { approve: true, ...dono });
    t += 121_000;
    const r = m.consume(tk.id, { action: 'apps.open', params: { name: 'bloco' } });
    assert.equal(r.ok, false);
    assert.match(r.reason, /expirada/);
    assert.equal(m.consume('nao-existe', { action: 'apps.open', params: {} }).ok, false);
  });

  await test('aprovação crítica só vale no PC e só o dono aprova', () => {
    const m = novo();
    const tk = m.request(plano({ action: 'commands.run', level: LEVELS.CRITICAL, params: { name: 'x' } }));
    assert.throws(() => m.decide(tk.id, { approve: true, approverId: '111', approverRole: 'OWNER', approverOrigin: 'DISCORD_DM' }), (e) => e.status === 403);
    assert.throws(() => m.decide(tk.id, { approve: true, approverId: '999', approverRole: 'MEMBER', approverOrigin: 'LOCAL_PC' }), (e) => e.status === 403);
    assert.equal(m.decide(tk.id, { approve: true, ...dono }).status, STATUS.APPROVED);
  });
}

// ═════════════════════════════════════════════════════════════════════════════════════════════
section('8. Regra de ouro: o registro não muda a produção');
// ═════════════════════════════════════════════════════════════════════════════════════════════
const arquivosJs = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? arquivosJs(path.join(dir, e.name)) : e.name.endsWith('.js') || e.name.endsWith('.mjs') ? [path.join(dir, e.name)] : []));

await test('nenhum arquivo de produção (src/ e scripts/) fora de src/core/runtime e da fachada (B2.3, src/core/orquestracao) importa o registro, os contratos ou o catálogo', () => {
  const dentro = path.join(repoRoot, 'src', 'core', 'runtime');
  const fachada = path.join(repoRoot, 'src', 'core', 'orquestracao');
  for (const dir of ['src', 'scripts']) {
    for (const f of arquivosJs(path.join(repoRoot, dir))) {
      // B2.5: src/core/security/classes.js é o único ponto da segurança que consulta o registro (classe, acaoMatriz, default-deny).
      if (f.startsWith(dentro) || f.startsWith(fachada) || f === path.join(repoRoot, 'src', 'core', 'security', 'classes.js')) continue;
      // WhatsApp: o serviço monta um registro PRÓPRIO, só com a ferramenta de envio (fora do catálogo central), atrás de YUI_WHATSAPP.
      if (f === path.join(repoRoot, 'src', 'core', 'whatsapp', 'servico.js')) continue;
      assert.ok(!/core\/runtime\/|runtime\/registro|runtime\/contratos|runtime\/toolDefinition/.test(fs.readFileSync(f, 'utf8').replaceAll('\\', '/')), `${path.relative(repoRoot, f)} importa o runtime: a produção não pode consultar o registro ainda (B2.3)`);
    }
  }
});

await test('o runtime só importa a si mesmo: nenhum executor, handler, Discord, rede ou disco (só metadados)', () => {
  const arquivos = arquivosJs(path.join(repoRoot, 'src', 'core', 'runtime'));
  assert.ok(arquivos.length >= 9);
  for (const f of arquivos) {
    const fonte = fs.readFileSync(f, 'utf8');
    for (const m of fonte.matchAll(/^\s*import\s[^;]*?from\s+'([^']+)'/gm)) assert.ok(m[1].startsWith('./'), `${path.relative(repoRoot, f)} importa "${m[1]}": só importações relativas do próprio runtime`);
    assert.ok(!/\bimport\s*\(/.test(fonte), `${path.relative(repoRoot, f)} usa import dinâmico`);
    assert.ok(!/process\.env|\bfs\b|child_process|fetch\(|axios/.test(fonte.replace(/\/\/.*$/gm, '')), `${path.relative(repoRoot, f)} toca ambiente, disco ou rede`);
  }
});

console.log(`\n${passed} verificações ok${failures.length ? `, ${failures.length} FALHARAM:\n - ${failures.join('\n - ')}` : ''}`);
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(failures.length ? 1 : 0);
