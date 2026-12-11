// Fase 2 da Yui (memória unificada), blocos 1 e 2: origem e confiança em toda memória nova (store.remember) e correção pelo chat
// (YUI_APRENDIZADO), a mesma memória na DM, no app e no Desktop. Bancos e pastas temporários, sem rede e sem IA de verdade.
// Execução: npm run test:aprendizado   (node tests/test-aprendizado.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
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
const apr = await import('../src/core/memory/aprendizado.js');
const pol = await import('../src/core/memory/v2/politica.js');
const v2 = await import('../src/core/memory/v2/memoriaV2.js');
const { buildContext } = await import('../src/core/permissions.js');
const { registerCerebroMethods } = await import('../src/cerebro/metodos.js');
const { buildMemoryBlock } = await import('../src/core/discordAdapter.js');
const { criarFerramentasDoServidor } = await import('../src/core/desktop/ferramentasServidor.js');
const { preRotaDoApp } = await import('../src/core/api/preRotas.js');
const { despacharRotaDesktop } = await import('../src/core/desktop/rotas.js');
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
const limpar = () => { for (const db of [pessoal(), publico()]) { db.prepare('DELETE FROM memories').run(); db.prepare('DELETE FROM memory_conflitos').run(); } apr.__resetAprendizadoForTests(); };
const abertos = () => pessoal().prepare('SELECT COUNT(*) AS n FROM memory_conflitos WHERE resolucao IS NULL').get().n;
const rotear = (text, o = {}) => apr.rotearAprendizado({ text, ctx: ctxDM, interfaceId: 'dm', memory: facade, env: ON, ...o });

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

// ───────────────────────── Bloco 2: correção pelo chat ─────────────────────────
console.log('Bloco 2: correção pelo chat');

await test('as regras puras: correção, "lembra que meu X é Y", assunto sem acento e até 3 palavras', () => {
  const c = apr.detectarCorrecao('Corrige: meu aniversário é 15/04.');
  assert.deepEqual(c, { kind: 'correcao', forte: true, assunto: 'aniversario', texto: 'Meu aniversário é 15/04' });
  assert.equal(apr.detectarCorrecao('na verdade, meu aniversário é 15/04')?.forte, false, 'marca fraca');
  for (const f of ['corrija: minha cor favorita é verde', 'na verdade, minha cor favorita é verde', 'Na verdade minha cor favorita é verde', 'errei, minha cor favorita é verde', 'me enganei: minha cor favorita é verde', '<@999999> corrige que minha cor favorita é verde', 'Yui, corrige: minha cor favorita é verde']) {
    assert.equal(apr.detectarCorrecao(f)?.assunto, 'cor favorita', f);
  }
  assert.equal(apr.detectarLembraFato('lembra que meu aniversário é 12/03')?.kind, 'lembra');
  assert.equal(apr.detectarLembraFato('Lembra que minha mãe se chama Rosa'), null, 'sem "é" não é fato');
  assert.equal(apr.detectarLembraFato('lembra que meu time de futebol é o Flamengo')?.assunto, 'time de futebol');
  assert.equal(apr.extrairAssunto('Aniversário de Casamento'), 'aniversario de casamento');
  assert.equal(apr.extrairAssunto('time de futebol do meu pai'), null, 'mais de 3 palavras não vira assunto');
  for (const nao of ['meu aniversário é 12/03', 'corrige: o céu é azul', 'corrige: meu aniversário é quando?', 'na verdade eu gosto de café', 'lembra que o jantar é às 20h', 'corrige: meu pai e minha mãe são de Minas', 'corrige: meu time do coração do meu pai é o Cuiabá']) {
    assert.equal(apr.detectarAprendizado(nao), null, nao);
  }
});

await test('quem pode: só o dono, memória pessoal, conversa 1:1 (DM, app e o ctx do aparelho do Desktop)', () => {
  assert.equal(apr.podeAprender(ctxDM), true); assert.equal(apr.podeAprender(ctxApp), true); assert.equal(apr.podeAprender(ctxDesktop), true);
  assert.equal(apr.podeAprender(ctxServidor), false); assert.equal(apr.podeAprender(ctxTerceiro), false); assert.equal(apr.podeAprender(null), false);
  assert.equal(apr.podeAprender({ ...ctxDesktop, principal: { tipo: 'aparelho', aparelhoId: 'x', userId: OUTRO } }), false, 'aparelho de outra pessoa');
  assert.equal(apr.podeAprender({ ...ctxDesktop, principal: { tipo: 'chave', userId: DONO } }), false, 'principal que não é aparelho');
  assert.equal(apr.podeAprender({ ...ctxDesktop, canal: 'outro' }), false);
  assert.equal(apr.podeAprender({ ...ctxDM, canal: 'desktop:owner' }), false, 'canal do desktop sem principal');
});

await test('chaves: sem YUI_APRENDIZADO ou sem a v2, nada é tratado nem gravado', async () => {
  limpar(); ligar();
  assert.equal(apr.aprendizadoLigado(ON), true);
  assert.equal(apr.aprendizadoLigado({ YUI_APRENDIZADO: 'ativo' }), false, 'exige a v2');
  assert.equal(apr.aprendizadoLigado({ YUI_MEMORIA_V2: 'ativo' }), false);
  assert.equal(apr.aprendizadoLigado({ YUI_MEMORIA_V2: 'ativo', YUI_APRENDIZADO: 'true' }), false);
  for (const env of [{}, { YUI_APRENDIZADO: 'ativo' }, { YUI_MEMORIA_V2: 'ativo' }]) {
    assert.deepEqual(await rotear('corrige: meu aniversário é 15/04', { env }), { handled: false });
  }
  assert.deepEqual(await rotear('corrige: meu aniversário é 15/04', { enabled: false }), { handled: false });
  assert.equal(linhas().length, 0);
  desligar(); // a v2 desligada no store: o aprendizado nunca grava
  assert.deepEqual(await rotear('corrige: meu aniversário é 15/04'), { handled: false });
  assert.equal(linhas().length, 0); ligar();
});

await test('terceiros, servidor e anexo: nada é tratado nem gravado', async () => {
  limpar();
  assert.deepEqual(await rotear('corrige: meu aniversário é 15/04', { ctx: ctxTerceiro }), { handled: false });
  assert.deepEqual(await rotear('lembra que meu aniversário é 15/04', { ctx: ctxServidor }), { handled: false });
  assert.deepEqual(await rotear('corrige: meu aniversário é 15/04', { semProposta: true }), { handled: false });
  assert.equal(linhas().length + linhas(publico()).length, 0);
});

await test('primeira vez: "lembra que meu X é Y" só guarda, com origem, assunto e pedido explícito', async () => {
  limpar();
  const r = await rotear('lembra que meu aniversário é 12/03');
  assert.deepEqual(r, { handled: true, kind: 'guardado', text: 'Guardei: Meu aniversário é 12/03.' });
  const l = achar('Meu aniversário é 12/03');
  assert.equal(l.assunto, 'aniversario'); assert.equal(l.origem, 'dono_disse'); assert.equal(l.estado, 'ativo'); assert.equal(l.type, 'fact');
  assert.equal((await rotear('corrige: minha cor favorita é verde')).text, 'Guardei: Minha cor favorita é verde.', 'correção sem anterior só guarda');
});

await test('correção explícita: grava o novo, arquiva o antigo (substitui_id), resolve o conflito e avisa', async () => {
  limpar();
  await rotear('lembra que meu aniversário é 12/03');
  const r = await rotear('corrige: meu aniversário é 15/04');
  assert.deepEqual(r, { handled: true, kind: 'corrigido', text: 'Corrigido: Meu aniversário é 15/04. O antigo ficou no histórico.' });
  const velho = achar('Meu aniversário é 12/03'); const novo = achar('Meu aniversário é 15/04');
  assert.equal(velho.estado, 'arquivado'); assert.equal(novo.estado, 'ativo'); assert.equal(novo.substitui_id, velho.id); assert.equal(novo.origem, 'dono_disse');
  assert.equal(abertos(), 0);
  assert.ok(!store.recall(ctxDM, 'aniversário', { limit: 8 }).some((m) => m.content.includes('12/03')), 'o histórico não volta para o prompt');
  // contestados também são arquivados
  await rotear('lembra que meu time é o Cuiabá'); await rotear('lembra que meu time é o Mixto'); // pergunta pendente
  apr.descartarAprendizado(DONO);
  assert.equal(achar('Meu time é o Cuiabá').estado, 'contestado');
  const t = await rotear('na verdade, meu time é o Dourado');
  assert.equal(t.kind, 'corrigido');
  assert.deepEqual(pessoal().prepare("SELECT estado FROM memories WHERE content LIKE 'Meu time%' ORDER BY id").all().map((x) => x.estado), ['arquivado', 'arquivado', 'ativo']);
  assert.equal(abertos(), 0);
});

await test('outro valor no mesmo assunto, sem correção: grava, deixa o conflito e pergunta; "sim" fica com o novo', async () => {
  limpar();
  await rotear('lembra que minha cidade é Cuiabá');
  const p = await rotear('lembra que minha cidade é Várzea Grande');
  assert.deepEqual(p, { handled: true, kind: 'pergunta', text: 'Antes você me disse "Minha cidade é Cuiabá". Fico com o novo? Responda sim ou não.' });
  assert.equal(achar('Minha cidade é Cuiabá').estado, 'contestado'); assert.equal(achar('Minha cidade é Várzea Grande').estado, 'contestado');
  assert.equal(abertos(), 1);
  const s = await rotear('sim');
  assert.equal(s.kind, 'novo'); assert.match(s.text, /fiquei com o novo: Minha cidade é Várzea Grande/);
  assert.equal(achar('Minha cidade é Cuiabá').estado, 'arquivado'); assert.equal(achar('Minha cidade é Várzea Grande').estado, 'ativo');
  assert.equal(achar('Minha cidade é Várzea Grande').substitui_id, achar('Minha cidade é Cuiabá').id);
  assert.equal(abertos(), 0);
  assert.deepEqual(await rotear('sim'), { handled: false }, 'um "sim" depois não decide nada');
});

await test('"não" mantém o antigo (o novo vai para o histórico); voltar a afirmar o arquivado reativa', async () => {
  limpar();
  await rotear('lembra que minha cidade é Cuiabá');
  await rotear('lembra que minha cidade é Várzea Grande');
  const n = await rotear('não');
  assert.equal(n.kind, 'antigo'); assert.match(n.text, /fiquei com o antigo: Minha cidade é Cuiabá/);
  assert.equal(achar('Minha cidade é Cuiabá').estado, 'ativo'); assert.equal(achar('Minha cidade é Várzea Grande').estado, 'arquivado');
  assert.equal(abertos(), 0);
  const v = await rotear('lembra que minha cidade é Várzea Grande');
  assert.equal(v.kind, 'pergunta'); assert.equal(achar('Minha cidade é Várzea Grande').estado, 'contestado');
});

await test('proposta: qualquer outra mensagem descarta (os dois ficam contestados), vale 2 min e é presa à interface', async () => {
  limpar();
  const T0 = 1_000_000;
  await rotear('lembra que minha cidade é Cuiabá', { now: T0 });
  await rotear('lembra que minha cidade é Várzea Grande', { now: T0 });
  assert.deepEqual(await rotear('que horas são?', { now: T0 + 1000 }), { handled: false });
  assert.deepEqual(await rotear('sim', { now: T0 + 2000 }), { handled: false }, 'a pergunta foi descartada');
  assert.deepEqual(pessoal().prepare('SELECT estado FROM memories ORDER BY id').all().map((x) => x.estado), ['contestado', 'contestado']);
  assert.match(v2.perguntasDosConflitos(ctxDM), /Minha cidade é Cuiabá/, 'a pergunta segue para o resumo');
  limpar(); // expira
  await rotear('lembra que minha cidade é Cuiabá', { now: T0 }); await rotear('lembra que minha cidade é Várzea Grande', { now: T0 });
  assert.deepEqual(await rotear('sim', { now: T0 + 2 * 60 * 1000 + 1 }), { handled: false });
  limpar(); // presa à interface: o "sim" do app não decide a pergunta da DM
  await rotear('lembra que minha cidade é Cuiabá', { now: T0 }); await rotear('lembra que minha cidade é Várzea Grande', { now: T0 });
  assert.deepEqual(await rotear('sim', { now: T0 + 5, interfaceId: 'app', ctx: ctxApp }), { handled: false });
  assert.equal((await rotear('sim', { now: T0 + 6 })).kind, 'novo', 'a da DM seguiu valendo');
});

await test('só um "sim" sozinho decide; descartarAprendizado limpa (apagar tudo, voz)', async () => {
  limpar();
  await rotear('lembra que minha cidade é Cuiabá'); await rotear('lembra que minha cidade é Várzea Grande');
  assert.deepEqual(await rotear('sim, mas não sei'), { handled: false });
  assert.equal(achar('Minha cidade é Cuiabá').estado, 'contestado');
  limpar();
  await rotear('lembra que minha cidade é Cuiabá'); await rotear('lembra que minha cidade é Chapada');
  apr.descartarAprendizado(DONO, 'dm');
  assert.deepEqual(await rotear('sim'), { handled: false });
  await rotear('lembra que minha cidade é Poconé');
  apr.descartarAprendizado(DONO);
  assert.deepEqual(await rotear('sim'), { handled: false });
});

await test('credencial: a resposta é o aviso e nada grava', async () => {
  limpar();
  const r = await rotear('lembra que minha senha do wifi é abc12345');
  assert.deepEqual(r, { handled: true, kind: 'credencial', text: pol.AVISO_CREDENCIAL });
  assert.equal((await rotear('corrige: minha senha é 9999')).kind, 'credencial');
  assert.equal(linhas().length, 0);
});

await test('valor sensível grava (é sempre pedido explícito) e o mesmo valor repetido não pergunta', async () => {
  limpar();
  assert.equal((await rotear('lembra que meu remédio é a losartana')).kind, 'guardado');
  assert.equal(achar('Meu remédio é a losartana').sensibilidade, 'sensivel');
  await rotear('lembra que minha cidade é Cuiabá');
  const igual = await rotear('lembra que minha cidade é cuiabá');
  assert.equal(igual.kind, 'guardado'); assert.equal(pessoal().prepare("SELECT COUNT(*) AS n FROM memories WHERE content LIKE 'Minha cidade%'").get().n, 1);
});

await test('mesmo resultado com o cérebro separado (memory.aprender e memory.resolverAprendizado pelo canal)', async () => {
  limpar(); facade.setMemoryRemote(ligacao);
  try {
    assert.equal((await rotear('lembra que minha cidade é Cuiabá')).kind, 'guardado');
    assert.equal((await rotear('corrige: minha cidade é Chapada')).kind, 'corrigido');
    assert.equal(achar('Minha cidade é Cuiabá').estado, 'arquivado');
    assert.equal((await rotear('lembra que minha cidade é Poconé')).kind, 'pergunta');
    assert.equal((await rotear('sim')).kind, 'novo');
    assert.equal(achar('Minha cidade é Chapada').estado, 'arquivado'); assert.equal(achar('Minha cidade é Poconé').estado, 'ativo');
    // o cérebro valida e não confia no bot
    await assert.rejects(() => ligacao.request('memory.aprender', { ctx: { userId: DONO, isDM: true }, texto: 'x', assunto: '' }), /Assunto/);
    await assert.rejects(() => ligacao.request('memory.resolverAprendizado', { ctx: { userId: DONO, isDM: true }, manter: 'tudo', novoId: 1, antigosIds: [2] }), /inválida/);
    await assert.rejects(() => ligacao.request('memory.resolverAprendizado', { ctx: { userId: DONO, isDM: true }, manter: 'novo', novoId: 1, antigosIds: ['2; DROP'] }), /inválidos/);
    // item de outra pessoa nunca é tocado
    store.remember(ctxTerceiro, { type: 'fact', content: 'Dado do terceiro', origem: 'dono_disse', assunto: 'cidade' });
    const alheio = publico().prepare("SELECT id FROM memories WHERE content = 'Dado do terceiro'").get().id;
    const r = await ligacao.request('memory.resolverAprendizado', { ctx: { userId: DONO, isDM: true }, manter: 'novo', novoId: achar('Minha cidade é Poconé').id, antigosIds: [alheio] });
    assert.equal(r.ok, false);
    assert.equal(publico().prepare('SELECT estado FROM memories WHERE id = ?').get(alheio).estado, 'ativo');
  } finally { facade.setMemoryRemote(null); }
  const fonte = fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'cerebro', 'metodos.js'), 'utf8');
  assert.match(fonte, /handle\('memory\.aprender'[\s\S]*?gateAction\(engine, 'memory\.write_own'/);
  assert.match(fonte, /handle\('memory\.resolverAprendizado'[\s\S]*?gateAction\(engine, 'memory\.write_own'/);
});

// ───────────── o critério: corrigir na DM vale no Desktop ─────────────
console.log('Critério: a mesma memória na DM e no Desktop');

await test('corrige pela DM; o Desktop (bloco de memória e memoria_buscar) mostra só o valor novo', async () => {
  limpar();
  await rotear('lembra que meu aniversário é 12/03'); // origem: DM
  const antes = buildMemoryBlock(ctxDesktop, 'quando é meu aniversário?');
  assert.match(antes, /12\/03/);
  const r = await rotear('corrige: meu aniversário é 15/04'); // DM, ctx da DM
  assert.equal(r.kind, 'corrigido');
  const bloco = buildMemoryBlock(ctxDesktop, 'quando é meu aniversário?');
  assert.match(bloco, /15\/04/); assert.doesNotMatch(bloco, /12\/03/);
  const ferr = criarFerramentasDoServidor({ env: { ...process.env }, deps: { memoriaLigada: () => true } });
  const oferecidas = new Set(ferr.listar(ctxDesktop).map((f) => f.function.name));
  assert.ok(oferecidas.has('yui_memoria_buscar'));
  const out = await ferr.executar({ ctx: ctxDesktop, nome: 'yui_memoria_buscar', argumentos: JSON.stringify({ busca: 'meu aniversário' }), oferecidas });
  assert.equal(out.decisao, 'allow');
  assert.match(out.conteudo, /15\/04/); assert.doesNotMatch(out.conteudo, /12\/03/);
});

await test('o caminho contrário: corrige pelo Desktop e a DM vê só o novo', async () => {
  limpar();
  await rotear('lembra que minha cor favorita é azul', { ctx: ctxDesktop, interfaceId: 'desktop' });
  assert.equal((await rotear('na verdade, minha cor favorita é verde', { ctx: ctxDesktop, interfaceId: 'desktop' })).kind, 'corrigido');
  const bloco = buildMemoryBlock(ctxDM, 'qual minha cor favorita?');
  assert.match(bloco, /verde/); assert.doesNotMatch(bloco, /azul/);
});

// ───────────── os três lugares ligados ─────────────
console.log('Os três lugares');

await test('app (preRotas): corrige e pergunta pela mesma interface; chave off não muda nada', async () => {
  limpar();
  const pre = async (message, env = ON) => preRotaDoApp({ ctx: ctxApp, message }, { env });
  assert.equal((await pre('lembra que meu aniversário é 12/03')).kind, 'aprendizado.guardado');
  const c = await pre('corrige: meu aniversário é 15/04');
  assert.deepEqual({ kind: c.kind, reply: c.reply }, { kind: 'aprendizado.corrigido', reply: 'Corrigido: Meu aniversário é 15/04. O antigo ficou no histórico.' });
  assert.equal((await pre('lembra que meu aniversário é 20/05')).kind, 'aprendizado.pergunta');
  assert.equal((await pre('sim')).kind, 'aprendizado.novo');
  assert.equal(await pre('corrige: meu aniversário é 01/01', {}), null, 'chave off: segue o fluxo normal');
  assert.equal(achar('Meu aniversário é 01/01'), undefined);
  const terceiro = await preRotaDoApp({ ctx: ctxTerceiro, message: 'corrige: meu aniversário é 01/01' }, { env: ON });
  assert.equal(terceiro, null);
});

await test('DM (llmHandler): a porta vem logo depois da continuidade, só com as mesmas condições e o dono; apagar tudo e voz descartam', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'handlers', 'llmHandler.js'), 'utf8').replace(/\r\n/g, '\n');
  const iCont = src.indexOf('rotearContinuidade({');
  const iApr = src.indexOf('rotearAprendizado({');
  assert.ok(iCont > 0 && iApr > iCont && iApr < src.indexOf('await routeLists({'));
  assert.ok(src.slice(iCont, iApr).includes('await unifiedReply(cont.text)'), 'logo depois do bloco da continuidade');
  const porta = src.slice(src.lastIndexOf('if (aprendizadoLigado()', iApr), iApr);
  for (const trava of ['!guildId', '!options.guildId', 'directToYui', '!isVoice', 'isVoice !== true', 'radioMode !== true', 'thirdPartyPrompt !== true', 'isOwnerId(userId)']) assert.ok(porta.includes(trava), trava);
  const corpo = src.slice(iApr, iApr + 900);
  assert.match(corpo, /interfaceId: 'dm'/); assert.match(corpo, /semProposta:/); assert.match(corpo, /await unifiedReply\(apr\.text\);\s+return;/);
  assert.match(src, /descartarContinuidade\(userId, 'dm'\); descartarAprendizado\(userId, 'dm'\)/);
  assert.match(src, /wipeContext: async \(uid\) => \{ descartarContinuidade\(uid\); descartarAprendizado\(uid\)/);
  const ler = (f) => fs.readFileSync(path.join(import.meta.dirname, '..', 'src', f), 'utf8');
  assert.match(ler('discord/canalCerebro.js'), /descartarAprendizado\(String\(p\.userId\)\)/);
  assert.match(ler('discord/commands/memoria.js'), /descartarAprendizado\(userId\)/);
});

// o Desktop: o chat de verdade (despacharRotaDesktop), com IA falsa
const cfg = { ctx: ctxDesktop, deps: {} };
const srv = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  despacharRotaDesktop({ route: `${req.method} ${url.pathname}`, req, res, url, ctx: cfg.ctx, deps: { ligado: () => true, agora: () => new Date('2026-12-11T15:00:00Z'), cache: { em: 0, valor: null }, ...cfg.deps } })
    .then((tratou) => { if (!tratou) { res.writeHead(418); res.end('{}'); } });
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
const iaFalsa = () => { const chamadas = []; return { chamadas, chatTurn: async (a) => { chamadas.push(a); return { text: 'Oi, dono.', researched: false }; } }; };
const conversar = async (fala) => {
  const res = await fetch(`${base}/v1/desktop/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: fala }] }) });
  return { status: res.status, json: await res.json().catch(() => null) };
};

await test('Desktop (rotas): a pré-rota corrige antes da IA, responde no formato do chat e audita o caminho', async () => {
  limpar(); ligar();
  const ia = iaFalsa();
  cfg.deps = { ai: ia, memoria: store, memoriaLigada: () => true };
  const a = await conversar('lembra que meu aniversário é 12/03');
  assert.equal(a.status, 200); assert.equal(a.json.choices[0].message.content, 'Guardei: Meu aniversário é 12/03.');
  const b = await conversar('corrige: meu aniversário é 15/04');
  assert.equal(b.json.choices[0].message.content, 'Corrigido: Meu aniversário é 15/04. O antigo ficou no histórico.');
  assert.equal(ia.chamadas.length, 0, 'a IA nem foi chamada');
  assert.equal(achar('Meu aniversário é 12/03').estado, 'arquivado');
  assert.match(fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8'), /"via":"memoria"/);
  const c = await conversar('me conta uma piada');
  assert.equal(c.json.choices[0].message.content, 'Oi, dono.'); assert.equal(ia.chamadas.length, 1, 'conversa comum segue para a IA');
});

await test('Desktop: pergunta e "sim" pela mesma interface; chave off e outro dono seguem para a IA; a posição no código', async () => {
  limpar(); ligar();
  const ia = iaFalsa();
  cfg.deps = { ai: ia, memoria: store, memoriaLigada: () => true };
  await conversar('lembra que minha cidade é Cuiabá');
  assert.match((await conversar('lembra que minha cidade é Chapada')).json.choices[0].message.content, /Fico com o novo\?/);
  assert.match((await conversar('sim')).json.choices[0].message.content, /fiquei com o novo: Minha cidade é Chapada/);
  assert.equal(ia.chamadas.length, 0);
  desligar();
  await conversar('corrige: minha cidade é Poconé');
  assert.equal(ia.chamadas.length, 1, 'chave off: a IA responde como sempre'); assert.equal(achar('Minha cidade é Poconé'), undefined);
  ligar();
  cfg.ctx = { ...ctxDesktop, principal: { tipo: 'aparelho', aparelhoId: 'x', userId: OUTRO } };
  await conversar('corrige: minha cidade é Poconé');
  assert.equal(ia.chamadas.length, 2); cfg.ctx = ctxDesktop;
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'core', 'desktop', 'rotas.js'), 'utf8').replace(/\r\n/g, '\n');
  const i = src.indexOf('rotearAprendizado({');
  assert.ok(i > src.indexOf('const pre = rotearComentariosDeMidia') && i < src.indexOf('resolverPedidoDeLetra('), 'junto das pré-rotas, antes da letra');
  assert.ok(src.slice(src.lastIndexOf('if (!programa && !continuacao && !subagente) {', i), i).includes('const pre = rotearComentariosDeMidia'), 'só em mensagem nova (não programa, continuação nem subagente)');
  assert.match(src.slice(i - 200, i), /if \(!retomada\)/);
});

// ───────────────────────── revisão: marcas fracas, conjunção "e", busca com acento, porta da DM ─────────────────────────
console.log('Revisão');

await test('"na verdade, ..." sem valor anterior no assunto é conversa comum: segue para a IA e nada grava', async () => {
  limpar(); ligar();
  assert.deepEqual(await rotear('na verdade, minha ideia é fazer um bolo'), { handled: false });
  assert.equal(linhas().length, 0);
  assert.deepEqual(await rotear('errei, meu problema é outro'), { handled: false });
  assert.equal(linhas().length, 0);
  const forte = await rotear('corrige: minha ideia é fazer um bolo'); // o pedido explícito grava mesmo sem anterior
  assert.equal(forte.kind, 'guardado'); assert.equal(linhas().length, 1);
  desligar();
});

await test('"na verdade, ..." com valor anterior no mesmo assunto corrige', async () => {
  limpar(); ligar();
  await rotear('lembra que meu time é o Flamengo');
  const r = await rotear('na verdade, meu time é o Palmeiras');
  assert.equal(r.kind, 'corrigido');
  assert.equal(achar('Meu time é o Flamengo').estado, 'arquivado'); assert.equal(achar('Meu time é o Palmeiras').estado, 'ativo');
  desligar();
});

await test('"e" é verbo só em frase sem acento e sem pronome logo depois', () => {
  assert.equal(apr.detectarLembraFato('lembra que minha mãe e eu fomos ao cinema'), null);
  assert.equal(apr.detectarLembraFato('lembra que minha mae e eu fomos ao cinema'), null);
  assert.equal(apr.detectarLembraFato('lembra que minha irmã e a Ana viajaram'), null);
  assert.equal(apr.detectarLembraFato('lembra que meu time e o flamengo')?.assunto, 'time');
  assert.equal(apr.detectarLembraFato('lembra que minha mãe é professora')?.assunto, 'mae');
  assert.equal(apr.detectarCorrecao('corrige: meu time e o santos')?.assunto, 'time');
});

await test('a busca da memória acha conteúdo com acento pela pergunta com ou sem acento (DM e Desktop)', async () => {
  limpar(); ligar();
  store.remember(ctxDM, { type: 'fact', content: 'Aniversário do Braga é em março', origem: 'dono_disse', pedidoExplicito: true });
  store.remember(ctxDM, { type: 'fact', content: 'Gosta de café sem açúcar', origem: 'dono_disse', pedidoExplicito: true });
  for (const q of ['aniversário', 'aniversario', 'ANIVERSÁRIO']) {
    const achadas = store.recall(ctxDesktop, q);
    assert.equal(achadas.length, 1, q); assert.match(achadas[0].content, /Aniversário/);
  }
  assert.equal(store.recall(ctxDM, 'acucar').length, 1);
  assert.equal(store.recall(ctxDM, 'casa').length, 0, 'o filtro largo do banco não deixa passar o que não casa sem acento');
  desligar();
});

await test('porta da DM: mensagem que não é "sim"/"não" descarta a pergunta mesmo sem passar pelo roteador', async () => {
  limpar(); ligar();
  await rotear('lembra que meu bairro é Centro');
  assert.equal((await rotear('lembra que meu bairro é Boa Esperança')).kind, 'pergunta');
  apr.observarAprendizado(DONO, 'dm', 'sim'); // "sim" sozinho não descarta
  apr.observarAprendizado(DONO, 'dm', '+yui diario'); // comando por prefixo descarta
  assert.deepEqual(await rotear('sim'), { handled: false });
  assert.equal(achar('Meu bairro é Centro').estado, 'contestado');
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'events', 'messageCreate.js'), 'utf8');
  assert.match(src, /observarAprendizado\(message\.author\.id, 'dm', message\.content/);
  desligar();
});

srv.close();
isolated.cleanup();
console.log(`\n${passed} testes OK`);
process.exit(0);
