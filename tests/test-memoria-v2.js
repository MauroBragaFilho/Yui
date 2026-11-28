// Fase F: memória estendida (YUI_MEMORIA_V2). Pasta temporária; nunca toca em banco real, sem rede nem IA. npm run test:memoria-v2
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'memv2-'));
process.env.DATABASE_DIR = tmp;
process.env.YUI_AUDIT_FILE = path.join(tmp, 'audit.jsonl');
process.env.YUI_MEMORY_ENABLED = 'true';
process.env.MEMORY_RETENTION_DAYS = '30';
delete process.env.YUI_DB_OWNER_ROLE;
delete process.env.YUI_DB_NATIVE;
delete process.env.YUI_MEMORIA_V2;

const { initDatabase, getDbWrapper } = await import('../src/database/db.js');
const { MEMORY_DISCORD_SCHEMA } = await import('../src/core/memory/schemas.js');
const { migrarMemoriaV2, reverterMemoriaV2, precisaMigrar, COLUNAS_V2 } = await import('../src/core/memory/v2/migracao.js');
const pol = await import('../src/core/memory/v2/politica.js');
const v2 = await import('../src/core/memory/v2/memoriaV2.js');
const store = await import('../src/core/memory/store.js');
const cont = await import('../src/core/continuidade.js');
const { ROLES, MEMORY_SCOPES, CHANNEL_KINDS } = await import('../src/core/permissions.js');

let falhas = 0;
async function test(nome, fn) {
  try { await fn(); console.log(`ok - ${nome}`); } catch (err) { falhas += 1; console.error(`FALHOU - ${nome}\n`, err); }
}
const DAY = 86400000;
const dono = { userId: '1', role: ROLES.OWNER, memoryScope: MEMORY_SCOPES.PERSONAL, platform: 'discord', channelKind: CHANNEL_KINDS.DM };
const pub = (id) => ({ userId: id, role: ROLES.MEMBER, memoryScope: MEMORY_SCOPES.PUBLIC, platform: 'discord' });
const ON = { env: { YUI_MEMORIA_V2: 'ativo' } };
const cols = (db) => db.prepare('PRAGMA table_info(memories)').all().map((c) => c.name);

await test('migração: aditiva, idempotente, com cópia antes, e reversível (dados intactos)', async () => {
  await initDatabase('memory-mig', MEMORY_DISCORD_SCHEMA);
  const db = getDbWrapper('memory-mig');
  db.prepare("INSERT INTO memories (user_id, type, content, created_at, updated_at) VALUES ('9','fact','antigo',1,1)").run();
  const arq = path.join(tmp, 'memory-mig.db');
  fs.writeFileSync(arq, 'x'); // arquivo existe (o db.js grava de verdade; aqui só conferimos a cópia)
  assert.equal(precisaMigrar(db), true);
  const r1 = migrarMemoriaV2(db, { arquivo: arq, now: 123 });
  assert.equal(r1.migrado, true);
  assert.equal(r1.adicionadas.length, COLUNAS_V2.length);
  assert.ok(fs.existsSync(path.join(tmp, 'memory-mig.pre-v2-123.db')), 'cópia antes');
  const r2 = migrarMemoriaV2(db, { arquivo: arq, now: 456 });
  assert.equal(r2.migrado, false, 'idempotente');
  assert.ok(!fs.existsSync(path.join(tmp, 'memory-mig.pre-v2-456.db')), 'sem cópia quando nada muda');
  const row = db.prepare("SELECT * FROM memories WHERE content = 'antigo'").get();
  assert.equal(row.estado, 'ativo');
  assert.equal(row.sensibilidade, 'normal');
  assert.equal(row.classe, null);
  reverterMemoriaV2(db);
  assert.deepEqual(cols(db).filter((c) => COLUNAS_V2.some(([n]) => n === c)), []);
  assert.equal(db.prepare("SELECT content FROM memories WHERE user_id = '9'").get().content, 'antigo');
  assert.equal(reverterMemoriaV2(db).removidas.length, 0, 'reverter também é idempotente');
  migrarMemoriaV2(db, { now: 789 });
  assert.equal(precisaMigrar(db), false);
});

await test('initMemory migra os dois bancos memory-* (com a chave off)', async () => {
  await store.initMemory();
  await store.initMemory();
  for (const n of ['memory-personal', 'memory-discord']) {
    assert.ok(cols(getDbWrapper(n)).includes('estado'), n);
    assert.ok(getDbWrapper(n).prepare("SELECT name FROM sqlite_master WHERE name = 'memory_conflitos'").get(), n);
  }
});

await test('migração: ALTER que falha no meio não deixa o banco pela metade (transação)', async () => {
  await initDatabase('memory-mig2', MEMORY_DISCORD_SCHEMA);
  const real = getDbWrapper('memory-mig2');
  const falho = { transaction: (fn) => real.transaction(fn), prepare: (sql) => { if (/ADD COLUMN projeto/.test(sql)) throw new Error('disco cheio'); return real.prepare(sql); } };
  assert.throws(() => migrarMemoriaV2(falho, { now: 1 }), /disco cheio/);
  assert.deepEqual(cols(real).filter((c) => COLUNAS_V2.some(([n]) => n === c)), [], 'nada ficou pela metade');
  assert.equal(migrarMemoriaV2(real, { now: 2 }).adicionadas.length, COLUNAS_V2.length);
});

await test('recall com a chave ligada e sem a coluna estado (migração falhou): não lança', async () => {
  reverterMemoriaV2(getDbWrapper('memory-personal'));
  process.env.YUI_MEMORIA_V2 = 'ativo';
  try { assert.ok(Array.isArray(store.recall(dono, 'qualquer'))); } finally { delete process.env.YUI_MEMORIA_V2; }
  migrarMemoriaV2(getDbWrapper('memory-personal'), { now: 3 });
});

await test('chave off: nada muda (operações v2 não tocam no banco; recall igual)', () => {
  const antes = store.listMemories(dono).length;
  assert.deepEqual(v2.lembrarV2(dono, { texto: 'x', origem: 'dono_disse' }), { desligada: true });
  assert.deepEqual(v2.listarV2(dono), { desligada: true });
  assert.deepEqual(v2.registrarInferencia(dono, { texto: 'y' }), { desligada: true });
  assert.equal(store.listMemories(dono).length, antes);
  store.remember(dono, { content: 'gosto de café' });
  const r = store.listMemories(dono)[0];
  assert.equal(r.classe, null);
  assert.equal(r.origem, null);
  assert.equal(r.estado, 'ativo');
});

await test('política: "lembra que" do dono vira fato/preferência com confiança 1', () => {
  assert.deepEqual(pol.detectarLembra('lembra que meu aniversário é 3 de maio'), { classe: 'fato', conteudo: 'meu aniversário é 3 de maio' });
  assert.equal(pol.detectarLembra('Yui, lembra que eu prefiro respostas curtas').classe, 'preferencia');
  assert.equal(pol.detectarLembra('você lembra do filme?'), null);
  const r = v2.lembrarV2(dono, { texto: 'meu time é o Cuiabá', origem: 'dono_disse', assunto: 'time' }, ON);
  assert.equal(r.gravado, true);
  const row = getDbWrapper('memory-personal').prepare('SELECT * FROM memories WHERE id = ?').get(r.id);
  assert.equal(row.confianca, 1);
  assert.equal(row.origem, 'dono_disse');
  assert.equal(row.classe, 'fato');
  assert.ok(row.validado_em > 0);
});

await test('nunca grava credencial (nem com pedido explícito) e avisa', () => {
  for (const t of ['minha senha do banco é abc12345', 'o token é ghp_abcdefghijklmnop1234', 'cartão 4111 1111 1111 1111', 'api key sk-abcdefghijkl123']) {
    const r = v2.lembrarV2(dono, { texto: t, origem: 'dono_disse', pedidoExplicito: true }, ON);
    assert.equal(r.gravado, false, t);
    assert.equal(r.motivo, 'credencial');
    assert.match(r.aviso, /senhas/);
  }
  assert.equal(store.listMemories(dono).some((m) => /senha|ghp_|4111|sk-/.test(m.content)), false);
});

await test('sensível: só com pedido explícito do dono', () => {
  assert.equal(v2.lembrarV2(dono, { texto: 'toma remédio para pressão', origem: 'observado' }, ON).motivo, 'sensivel');
  const ok = v2.lembrarV2(dono, { texto: 'toma remédio para pressão às 8h', origem: 'dono_disse', pedidoExplicito: true }, ON);
  assert.equal(ok.gravado, true);
  assert.equal(getDbWrapper('memory-personal').prepare('SELECT sensibilidade FROM memories WHERE id = ?').get(ok.id).sensibilidade, 'sensivel');
});

await test('ferramenta/web: só episódio (não vira fato nem contesta)', () => {
  const r = v2.registrarEpisodio(dono, { texto: 'busca retornou 3 resultados sobre o Cuiabá', origem: 'web', evidencia: 'tarefa:42' }, ON);
  const row = getDbWrapper('memory-personal').prepare('SELECT * FROM memories WHERE id = ?').get(r.id);
  assert.equal(row.tipo_v2, 'episode');
  assert.equal(row.type, 'note');
  assert.equal(row.evidencia, 'tarefa:42');
});

await test('precedência: fonte mais forte substitui inferência (histórico via substitui_id); nunca por ser mais recente', () => {
  assert.equal(pol.resolverConflito({ origem: 'inferido', type: 'fact' }, { origem: 'ferramenta', type: 'fact' }), 'substituir');
  assert.equal(pol.resolverConflito({ origem: 'dono_disse', type: 'fact' }, { origem: 'web', type: 'fact' }), 'contestar');
  assert.equal(pol.resolverConflito({ origem: 'web', type: 'fact' }, { origem: 'web', type: 'fact' }), 'contestar', 'mesma fonte, mais recente: não substitui');
  assert.equal(pol.resolverConflito({ origem: 'inferido', type: 'preference' }, { origem: 'dono_disse', type: 'preference' }), 'contestar', 'preferência nunca automático');
  const a = v2.lembrarV2(dono, { texto: 'reunião é às 14h', origem: 'inferido', assunto: 'reuniao' }, ON);
  const b = v2.lembrarV2(dono, { texto: 'reunião é às 15h', origem: 'observado', assunto: 'reuniao' }, ON);
  assert.equal(b.conflito, 'substituido');
  const db = getDbWrapper('memory-personal');
  assert.equal(db.prepare('SELECT estado FROM memories WHERE id = ?').get(a.id).estado, 'arquivado');
  assert.equal(db.prepare('SELECT substitui_id FROM memories WHERE id = ?').get(b.id).substitui_id, a.id);
  // arquivado não volta para o prompt com a chave ativa
  process.env.YUI_MEMORIA_V2 = 'ativo';
  try { assert.equal(store.recall(dono, 'reunião').some((m) => m.id === a.id), false); } finally { delete process.env.YUI_MEMORIA_V2; }
});

await test('contestado: os dois ficam contestados, conflito registrado, pergunta no resumo, painel resolve', () => {
  const a = v2.lembrarV2(dono, { texto: 'o show é no sábado', origem: 'dono_disse', assunto: 'show' }, ON);
  const b = v2.lembrarV2(dono, { texto: 'o show é no domingo', origem: 'observado', assunto: 'show' }, ON);
  assert.equal(b.conflito, 'contestado');
  const db = getDbWrapper('memory-personal');
  assert.equal(db.prepare('SELECT estado FROM memories WHERE id = ?').get(a.id).estado, 'contestado', 'confiável não é trocado pela mais recente');
  assert.equal(db.prepare('SELECT estado FROM memories WHERE id = ?').get(b.id).estado, 'contestado');
  const { conflitos } = v2.listarConflitos(dono, ON);
  const c = conflitos.find((x) => x.a.id === a.id && x.b.id === b.id);
  assert.ok(c);
  assert.match(v2.perguntasDosConflitos(dono, ON), /sábado/);
  assert.equal(v2.perguntasDosConflitos(dono), '', 'chave off: nada no resumo');
  assert.equal(v2.resolverConflitoV2(dono, c.id, 'a', ON).ok, true);
  assert.equal(db.prepare('SELECT estado FROM memories WHERE id = ?').get(a.id).estado, 'ativo');
  assert.equal(db.prepare('SELECT estado FROM memories WHERE id = ?').get(b.id).estado, 'arquivado');
  assert.equal(v2.listarConflitos(dono, ON).conflitos.some((x) => x.id === c.id), false);
});

await test('hipótese: inferência 3x vira proposta; só vira fato com o "sim" (fluxo da continuidade)', async () => {
  v2.__resetInferenciasForTests();
  cont.__resetContinuidadeForTests();
  const t = 'o dono costuma dormir depois da meia-noite';
  assert.equal(v2.registrarInferencia(dono, { texto: t }, ON).proposta, null);
  assert.equal(v2.registrarInferencia(dono, { texto: t }, ON).proposta, null);
  const r = v2.registrarInferencia(dono, { texto: t }, ON);
  assert.ok(r.proposta?.id);
  const db = getDbWrapper('memory-personal');
  assert.equal(db.prepare('SELECT classe FROM memories WHERE id = ?').get(r.proposta.id).classe, 'hipotese');
  // outra mensagem descarta: continua hipótese
  assert.ok(cont.proporHipotese(dono, 'dm', { confirmar: () => v2.confirmarHipotese(dono, r.proposta.id, ON), recusar: () => v2.recusarHipotese(dono, r.proposta.id, ON) }));
  const outra = await cont.rotearContinuidade({ text: 'que horas são?', ctx: dono, interfaceId: 'dm', memory: store, enabled: true, env: {} });
  assert.equal(outra.handled, false);
  assert.equal(db.prepare('SELECT classe FROM memories WHERE id = ?').get(r.proposta.id).classe, 'hipotese');
  // "sim" sozinho confirma
  cont.proporHipotese(dono, 'dm', { confirmar: () => v2.confirmarHipotese(dono, r.proposta.id, ON) });
  const sim = await cont.rotearContinuidade({ text: 'sim', ctx: dono, interfaceId: 'dm', memory: store, enabled: true, env: {} });
  assert.equal(sim.kind, 'gravado');
  const row = db.prepare('SELECT classe, confianca, type FROM memories WHERE id = ?').get(r.proposta.id);
  assert.equal(row.classe, 'fato');
  assert.equal(row.confianca, 1);
  assert.equal(row.type, 'fact');
  // terceiro não recebe proposta
  assert.equal(cont.proporHipotese(pub('5'), 'dm', { confirmar: () => {} }), false);
});

await test('painel: listar com origem/confiança/estado, corrigir preserva histórico, apagar (com checkpoint)', () => {
  const r = v2.lembrarV2(dono, { texto: 'mora em Cuiabá', origem: 'dono_disse', assunto: 'cidade' }, ON);
  const vista = v2.listarV2(dono, ON).itens.find((i) => i.id === r.id);
  assert.equal(vista.origem, 'dono_disse');
  assert.equal(vista.confianca, 1);
  assert.equal(vista.estado, 'ativo');
  const c = v2.corrigirV2(dono, r.id, 'mora em Várzea Grande', ON);
  assert.equal(c.ok, true);
  const db = getDbWrapper('memory-personal');
  assert.equal(db.prepare('SELECT estado FROM memories WHERE id = ?').get(r.id).estado, 'arquivado');
  assert.equal(db.prepare('SELECT substitui_id FROM memories WHERE id = ?').get(c.id).substitui_id, r.id);
  assert.equal(v2.corrigirV2(dono, c.id, 'senha: hunter2xyz', ON).motivo, 'credencial');
  assert.equal(v2.apagarV2(dono, c.id, ON).ok, true);
  assert.equal(db.prepare('SELECT id FROM memories WHERE id = ?').get(c.id), null);
});

await test('retenção intacta: terceiros expiram em 30 dias; o dono é permanente', () => {
  const t = v2.lembrarV2(pub('77'), { texto: 'gosta de anime', origem: 'dono_disse' }, ON);
  const db = getDbWrapper('memory-discord');
  const row = db.prepare('SELECT expires_at FROM memories WHERE id = ?').get(t.id);
  assert.ok(row.expires_at > Date.now() + 29 * DAY && row.expires_at < Date.now() + 31 * DAY);
  db.prepare('UPDATE memories SET expires_at = ? WHERE id = ?').run(Date.now() - 1, t.id);
  assert.ok(store.purgeExpired() >= 1);
  assert.equal(db.prepare('SELECT id FROM memories WHERE id = ?').get(t.id), null);
  const d = v2.lembrarV2(dono, { texto: 'nasceu em 1990', origem: 'dono_disse' }, ON);
  assert.equal(getDbWrapper('memory-personal').prepare('SELECT expires_at FROM memories WHERE id = ?').get(d.id).expires_at, null);
});

fs.rmSync(tmp, { recursive: true, force: true });
if (falhas) { console.error(`${falhas} falha(s)`); process.exit(1); }
console.log('test-memoria-v2: tudo certo');
process.exit(0);
