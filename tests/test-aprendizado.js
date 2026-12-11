// Fase 2 da Yui (memória unificada), bloco 1: origem e confiança em toda memória nova (store.remember). Bancos e pastas temporários, sem rede e sem IA de verdade.
// Execução: npm run test:aprendizado   (node tests/test-aprendizado.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { useIsolatedDatabaseDir, assertNotRealDatabaseDir } from './helpers/isolatedDatabaseDir.js';

const isolated = useIsolatedDatabaseDir('yui-aprendizado-');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-aprendizado-cwd-'));
const DONO = '111111111111111111';
const OUTRO = '222222222222222222';
const SERVIDOR = '333333333333333333';
const CANAL = '444444444444444444';
Object.assign(process.env, {
  YUI_OWNER_ID: DONO, YUI_TRUSTED_IDS: '', YUI_MEMORY_ENABLED: 'true', YUI_AUDIT_FILE: path.join(work, 'audit.jsonl'), YUI_ALERTS: 'false', LOG_LEVEL: 'error',
  YUI_APPROVALS_FILE: '', YUI_DESKTOP: 'ativo', YUI_DESKTOP_LOG: path.join(work, 'desktop.jsonl'), YUI_HISTORICO_COMPARTILHADO: 'false',
  YUI_REMINDERS_FILE: path.join(work, 'lembretes.json'), MEMORY_RETENTION_DAYS: '30',
});
for (const k of ['YUI_POLICY_MODE', 'YUI_READ_ONLY', 'AI_BACKEND', 'AI_BASE_URL', 'YUI_CONTINUIDADE', 'YUI_MEMORIA_V2', 'YUI_APRENDIZADO', 'YUI_DB_NATIVE', 'YUI_APP_COMANDOS']) delete process.env[k];

const { config } = await import('../src/config/index.js');
assertNotRealDatabaseDir(path.resolve(config.database.dir));
const { getDbWrapper } = await import('../src/database/db.js');
const store = await import('../src/core/memory/store.js');
const facade = await import('../src/core/memory/facade.js');
const pol = await import('../src/core/memory/v2/politica.js');
const v2 = await import('../src/core/memory/v2/memoriaV2.js');
const { buildContext } = await import('../src/core/permissions.js');
const { registerCerebroMethods } = await import('../src/cerebro/metodos.js');
await store.initMemory();

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`  ok   ${name}`); };
const ON = { YUI_MEMORIA_V2: 'ativo', YUI_APRENDIZADO: 'ativo' };
const ligar = () => { process.env.YUI_MEMORIA_V2 = 'ativo'; process.env.YUI_APRENDIZADO = 'ativo'; };
const desligar = () => { delete process.env.YUI_MEMORIA_V2; delete process.env.YUI_APRENDIZADO; };

const ctxDM = buildContext({ platform: 'discord', userId: DONO, isDM: true });
const ctxApp = buildContext({ platform: 'api', userId: DONO, isDM: true });
// o ctx do aparelho do Desktop (montado pelo servidor em core/api/server.js): o dono, com canal e principal
const ctxDesktop = Object.freeze({ ...buildContext({ platform: 'desktop', userId: DONO, isDM: true }), principal: Object.freeze({ tipo: 'aparelho', aparelhoId: 'ap-teste-1', userId: DONO }), canal: 'desktop:owner' });
const ctxServidor = buildContext({ platform: 'discord', userId: DONO, guildId: SERVIDOR, channelId: CANAL });
const ctxTerceiro = buildContext({ platform: 'discord', userId: OUTRO, isDM: true });
assert.equal(ctxDM.memoryScope, 'personal'); assert.equal(ctxDesktop.channelKind, 'dm'); assert.equal(ctxServidor.memoryScope, 'public'); assert.equal(ctxTerceiro.memoryScope, 'public');

const pessoal = () => getDbWrapper('memory-personal');
const publico = () => getDbWrapper('memory-discord');
const linhas = (db = pessoal()) => db.prepare('SELECT * FROM memories ORDER BY id').all();
const achar = (texto, db = pessoal()) => db.prepare('SELECT * FROM memories WHERE content = ?').get(texto) ?? undefined;
const limpar = () => { for (const db of [pessoal(), publico()]) { db.prepare('DELETE FROM memories').run(); db.prepare('DELETE FROM memory_conflitos').run(); } };
const abertos = () => pessoal().prepare('SELECT COUNT(*) AS n FROM memory_conflitos WHERE resolucao IS NULL').get().n;

// ───────────────────────── Bloco 1: origem e confiança ─────────────────────────
console.log('Bloco 1: origem e confiança');

await test('chave desligada: nada muda (colunas da v2 ficam vazias, nada é recusado)', () => {
  limpar(); desligar();
  const r = store.remember(ctxDM, { type: 'decision', content: 'Meu saldo do banco é pequeno', origem: 'dono_disse', assunto: 'saldo', pedidoExplicito: false });
  assert.equal(r.changes, 1); assert.equal(r.recusado, undefined); assert.equal(r.id, undefined);
  const l = achar('Meu saldo do banco é pequeno');
  assert.equal(l.origem, null); assert.equal(l.assunto, null); assert.equal(l.classe, null); assert.equal(l.estado, 'ativo');
  const d = store.remember(ctxDM, { type: 'note', content: 'minha senha é 1234' }); // como hoje: quem chama é que filtra credencial
  assert.equal(d.changes, 1);
});

await test('chave ligada: grava origem, confiança, classe, assunto e validação na mesma operação; o type do chamador não muda', () => {
  limpar(); ligar();
  const r = store.remember(ctxDM, { type: 'decision', content: 'Decidimos usar o plano B', origem: 'dono_disse', pedidoExplicito: true, assunto: 'Plano  Principal' });
  assert.ok(r.id > 0);
  const l = achar('Decidimos usar o plano B');
  assert.equal(l.type, 'decision'); assert.equal(l.origem, 'dono_disse'); assert.equal(l.confianca, 1); assert.equal(l.classe, 'fato');
  assert.equal(l.assunto, 'plano principal'); assert.equal(l.estado, 'ativo'); assert.ok(l.validado_em > 0); assert.equal(l.sensibilidade, 'normal');
  store.remember(ctxDM, { type: 'preference', content: 'Eu prefiro café', origem: 'dono_disse' });
  assert.equal(achar('Eu prefiro café').classe, 'preferencia'); assert.equal(achar('Eu prefiro café').type, 'preference');
  store.remember(ctxDM, { type: 'fact', content: 'Gosto de jazz', origem: 'dono_disse', classe: 'preferencia' });
  assert.equal(achar('Gosto de jazz').classe, 'preferencia'); assert.equal(achar('Gosto de jazz').type, 'fact');
});

await test('sem origem vale "observado" (inferência, confiança 0,6, sem validação)', () => {
  store.remember(ctxDM, { type: 'note', content: 'Anotação solta' });
  const l = achar('Anotação solta');
  assert.equal(l.origem, 'observado'); assert.equal(l.classe, 'inferencia'); assert.equal(l.confianca, 0.6); assert.equal(l.validado_em, null); assert.equal(l.type, 'note');
});

await test('política: sensível só com pedido explícito; credencial nunca; recusa não lança nem grava', () => {
  limpar();
  const antes = linhas().length;
  const a = store.remember(ctxDM, { type: 'fact', content: 'Tomo remédio para a pressão', origem: 'dono_disse' });
  assert.deepEqual({ changes: a.changes, recusado: a.recusado }, { changes: 0, recusado: 'sensivel' });
  const b = store.remember(ctxDM, { type: 'fact', content: 'Tomo remédio para a pressão', origem: 'observado', pedidoExplicito: true });
  assert.equal(b.recusado, 'sensivel', 'pedido explícito só vale com origem dono_disse');
  const c = store.remember(ctxDM, { type: 'fact', content: 'minha senha do banco é 123456', origem: 'dono_disse', pedidoExplicito: true });
  assert.equal(c.recusado, 'credencial');
  assert.equal(linhas().length, antes);
  const d = store.remember(ctxDM, { type: 'fact', content: 'Tomo remédio para a pressão', origem: 'dono_disse', pedidoExplicito: true });
  assert.equal(d.changes, 1); assert.equal(achar('Tomo remédio para a pressão').sensibilidade, 'sensivel');
});

await test('texto repetido renova como hoje e preenche a origem da linha antiga que não tinha', () => {
  limpar(); desligar();
  store.remember(ctxDM, { type: 'fact', content: 'Moro em Cuiabá' });
  assert.equal(achar('Moro em Cuiabá').origem, null);
  ligar();
  const r = store.remember(ctxDM, { type: 'fact', content: 'moro em cuiabá', origem: 'dono_disse' });
  assert.equal(r.deduplicated, true); assert.equal(linhas().length, 1);
  assert.equal(achar('Moro em Cuiabá').origem, 'dono_disse'); assert.equal(achar('Moro em Cuiabá').confianca, 1);
  store.remember(ctxDM, { type: 'fact', content: 'Moro em Cuiabá', origem: 'observado' });
  assert.equal(achar('Moro em Cuiabá').origem, 'dono_disse', 'quem já tem origem a mantém');
});

await test('conflito do mesmo assunto: origem mais forte substitui; igual contesta e registra; decisão nunca é substituída sozinha', () => {
  limpar();
  store.remember(ctxDM, { type: 'fact', content: 'Cor favorita: azul', origem: 'observado', assunto: 'cor favorita' });
  const n = store.remember(ctxDM, { type: 'fact', content: 'Cor favorita: verde', origem: 'dono_disse', assunto: 'cor favorita' });
  assert.equal(n.conflito, 'substituido');
  assert.equal(achar('Cor favorita: azul').estado, 'arquivado'); assert.equal(achar('Cor favorita: verde').substitui_id, achar('Cor favorita: azul').id);
  const c = store.remember(ctxDM, { type: 'fact', content: 'Cor favorita: roxo', origem: 'dono_disse', assunto: 'cor favorita' });
  assert.equal(c.conflito, 'contestado');
  assert.equal(achar('Cor favorita: verde').estado, 'contestado'); assert.equal(achar('Cor favorita: roxo').estado, 'contestado');
  assert.equal(abertos(), 1);
  store.remember(ctxDM, { type: 'decision', content: 'Decisão: usar A', origem: 'observado', assunto: 'caminho' });
  const d = store.remember(ctxDM, { type: 'decision', content: 'Decisão: usar B', origem: 'dono_disse', assunto: 'caminho', pedidoExplicito: true });
  assert.equal(d.conflito, 'contestado', 'decisão é protegida');
});

await test('terceiros (memória pública) também recebem a marca, com o prazo de sempre', () => {
  limpar(); ligar();
  const r = store.remember(ctxTerceiro, { type: 'fact', content: 'Gosto de pizza', origem: 'dono_disse' });
  assert.ok(r.id > 0);
  const l = achar('Gosto de pizza', publico());
  assert.equal(l.origem, 'dono_disse'); assert.ok(l.expires_at > Date.now(), 'terceiro continua com expires_at');
  assert.equal(linhas(pessoal()).length, 0);
});

await test('lembrarV2 continua igual (uma linha só, marcada uma vez) e passa pelo mesmo módulo', () => {
  limpar();
  const r = v2.lembrarV2(ctxDM, { texto: 'Trabalho com vídeo', origem: 'dono_disse', assunto: 'trabalho' }, { env: ON });
  assert.equal(r.gravado, true); assert.equal(linhas().length, 1);
  const l = achar('Trabalho com vídeo'); assert.equal(l.assunto, 'trabalho'); assert.equal(l.origem, 'dono_disse'); assert.equal(l.source, 'v2:dono_disse');
  const s = v2.lembrarV2(ctxDM, { texto: 'Tomo remédio X', origem: 'dono_disse' }, { env: ON });
  assert.equal(s.motivo, 'sensivel');
});

// ───────────── rotulagem dos chamadores (a captura, a continuidade e as ações locais) ─────────────
await test('captura da fala da própria pessoa: dono_disse, e "lembra que" é pedido explícito', async () => {
  limpar();
  const { captureFromUserText } = await import('../src/core/discordAdapter.js');
  assert.equal(captureFromUserText(ctxDM, 'meu nome é Ana Souza'), 1);
  assert.equal(pessoal().prepare("SELECT origem FROM memories WHERE content LIKE 'O nome do usu%'").get().origem, 'dono_disse');
  assert.equal(captureFromUserText(ctxDM, 'lembra que tomo remédio de manhã'), 1, 'pedido explícito grava o sensível');
  assert.equal(pessoal().prepare("SELECT sensibilidade FROM memories WHERE content LIKE '%remédio%'").get().sensibilidade, 'sensivel');
  assert.equal(captureFromUserText(ctxDM, 'eu gosto de investimentos'), 0, 'sem pedido explícito, o sensível não grava (e não conta)');
});

await test('continuidade (o "sim"), ações locais, POST da API e /yui-memoria gravam como dono_disse', async () => {
  limpar();
  const cont = await import('../src/core/continuidade.js');
  const env = { YUI_CONTINUIDADE: 'true' };
  await cont.rotearContinuidade({ text: 'novo projeto: canal novo', ctx: ctxDM, interfaceId: 'dm', memory: facade, enabled: true, env });
  await cont.rotearContinuidade({ text: 'sim', ctx: ctxDM, interfaceId: 'dm', memory: facade, enabled: true, env });
  assert.equal(achar('canal novo').origem, 'dono_disse'); assert.equal(achar('canal novo').type, 'project');
  const { adaptadoresDeProducao } = await import('../src/core/orquestracao/acoesLocais.js');
  const a = await adaptadoresDeProducao();
  await a.memoria.lembrar(DONO, 'meu cachorro se chama Bolt');
  assert.equal(achar('meu cachorro se chama Bolt').origem, 'dono_disse');
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'core', 'api', 'server.js'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(src, /source: 'api',\s+origem: 'dono_disse',\s+pedidoExplicito: true/);
  const cmd = fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'discord', 'commands', 'memoria.js'), 'utf8');
  assert.match(cmd, /source: 'discord-command', origem: 'dono_disse', pedidoExplicito: true/);
});

// ───────────── canal do cérebro separado ─────────────
console.log('Canal do cérebro separado');
const metodos = new Map();
registerCerebroMethods({ handle: (m, fn) => metodos.set(m, fn) }, { engine: { gate: () => ({ decision: 'ALLOW' }) } });
const ligacao = { request: async (method, params) => {
  const fn = metodos.get(method);
  if (!fn) throw Object.assign(new Error('método?'), { code: 'NO_METHOD' });
  return JSON.parse(JSON.stringify(await fn(params, { role: 'bot' }))); // como o canal: passa por JSON
} };

await test('memory.remember do canal leva origem, classe, assunto, tipoV2 e pedido explícito, validados', async () => {
  limpar(); ligar(); facade.setMemoryRemote(ligacao);
  try {
    const r = await facade.remember(ctxDM, { type: 'fact', content: 'Pelo canal', origem: 'dono_disse', classe: 'preferencia', assunto: 'Canal X', pedidoExplicito: true });
    assert.ok(r.id > 0);
    const l = achar('Pelo canal');
    assert.equal(l.origem, 'dono_disse'); assert.equal(l.classe, 'preferencia'); assert.equal(l.assunto, 'canal x');
    const s = await facade.remember(ctxDM, { type: 'fact', content: 'Tomo remédio Y', origem: 'dono_disse' });
    assert.equal(s.recusado, 'sensivel', 'a recusa da política chega ao bot sem erro');
    await facade.remember(ctxDM, { type: 'note', content: 'Sem origem pelo canal' });
    assert.equal(achar('Sem origem pelo canal').origem, 'observado');
    for (const ruim of [{ origem: 'hacker' }, { classe: 'xis' }, { tipoV2: 'zzz' }, { pedidoExplicito: 'sim' }, { assunto: 5 }]) {
      await assert.rejects(() => ligacao.request('memory.remember', { ctx: { userId: DONO, isDM: true }, content: 'x ruim', ...ruim }), /inválid/i, JSON.stringify(ruim));
    }
    assert.equal(achar('x ruim'), undefined);
    assert.equal((await ligacao.request('memory.remember', { ctx: { userId: DONO, isDM: true }, content: 'Sem campos novos', type: 'note' })).changes, 1);
    assert.equal(achar('Sem campos novos').origem, 'observado');
  } finally { facade.setMemoryRemote(null); }
});

isolated.cleanup();
console.log(`\n${passed} testes OK`);
process.exit(0);
