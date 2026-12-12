// FASE D: ações locais com confirmação (src/core/orquestracao/acoesLocais.js). Sem rede, sem Discord, sem IA: armazenamentos em memória,
// approvalManager com relógio falso e gravador da fachada em memória.
//  criar/alterar/cancelar; pergunta do dado faltante; desfazer; confirmação vinculada (alvo diferente, reuso e expirada negam);
//  verificação (RF-12); injeção/citação; terceiros/voz nunca; off = comportamento atual; intenção do interpretador (dublê) >= 0,90.
// Execução: npm run test:fased   (node tests/test-fase-d.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const repoRoot = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-fase-d-'));
Object.assign(process.env, {
  DATABASE_DIR: path.join(tmp, 'db'), YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: '111111111111111111', YUI_TRUSTED_IDS: '',
  YUI_MEMORY_ENABLED: 'false', YUI_ALERTS: 'false', LOG_LEVEL: 'error', YUI_APPROVALS_FILE: '', YUI_REMINDERS_FILE: path.join(tmp, 'lembretes.json'),
});
delete process.env.YUI_FASE_D;
fs.mkdirSync(path.join(tmp, 'db'), { recursive: true });

const imp = (rel) => import(pathToFileURL(path.join(repoRoot, rel)).href);
const { criarFaseD, modoFaseD, reconhecerPorCodigo, aceitarIntencao, criarRegistroDaFaseD, FERRAMENTAS_DA_FASE_D } = await imp('src/core/orquestracao/acoesLocais.js');
const { createApprovalManager } = await imp('src/core/security/approvalManager.js');
const { validarDefinicao } = await imp('src/core/runtime/toolDefinition.js');

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (err) { failures.push(name); console.log(`  FALHA ${name}\n       ${String(err?.message ?? err).slice(0, 400)}`); }
}
const section = (t) => console.log(`\n${t}`);
const DONO = '111111111111111111';

/** Armazenamentos em memória com a mesma interface dos de produção. */
function armazenamentos({ quebrarVerificacao = false } = {}) {
  let next = 1; let lem = [];
  const listas = new Map(); // nome(lower) -> { name, items: [{text}] }
  let mem = []; let memNext = 1;
  const c = { escritas: 0 };
  return {
    c,
    lembretes: () => ({
      add: ({ text, at, repeat, userId }) => { c.escritas++; const r = { id: next++, text, at: new Date(at).toISOString(), repeat, userId }; lem.push(r); return { ...r }; },
      get: (id) => { if (quebrarVerificacao) return null; const r = lem.find((x) => x.id === Number(id)); return r ? { ...r } : null; },
      remove: (id) => { c.escritas++; const n = lem.length; lem = lem.filter((x) => x.id !== Number(id)); return lem.length !== n; },
      reschedule: (id, at) => { c.escritas++; const r = lem.find((x) => x.id === Number(id)); if (r) r.at = new Date(at).toISOString(); return r; },
      list: () => lem.map((r) => ({ ...r })),
      findByText: (t) => lem.filter((r) => r.text.toLowerCase().includes(String(t).toLowerCase())).map((r) => ({ ...r })),
    }),
    listas: () => ({
      getList: async (u, n) => { const l = listas.get(n.toLowerCase()); return l ? { name: l.name, items: l.items.map((i, k) => ({ n: k + 1, text: i.text })) } : null; },
      addItems: async (u, n, items) => { c.escritas++; const k = n.toLowerCase(); if (!listas.has(k)) listas.set(k, { name: n, items: [] }); const l = listas.get(k); let added = 0; for (const it of items) if (!l.items.some((x) => x.text.toLowerCase() === it.toLowerCase())) { l.items.push({ text: it }); added++; } return { name: l.name, added, total: l.items.length }; },
      removeItem: async (u, n, which) => { c.escritas++; const l = listas.get(n.toLowerCase()); const i = l.items.findIndex((x) => x.text.toLowerCase() === String(which).toLowerCase()); if (i < 0) throw Object.assign(new Error('Não achei esse item.'), { name: 'ListError' }); const [g] = l.items.splice(i, 1); return { name: l.name, removed: g.text, total: l.items.length }; },
      clearList: async (u, n) => { c.escritas++; const l = listas.get(n.toLowerCase()); const count = l.items.length; l.items = []; return { name: l.name, count }; },
      deleteList: async (u, n) => { c.escritas++; const l = listas.get(n.toLowerCase()); listas.delete(n.toLowerCase()); return { name: l.name, count: l.items.length }; },
    }),
    memoria: {
      lembrar: async (u, t) => { c.escritas++; mem.push({ id: memNext++, content: t }); },
      esquecer: async (u, id) => { c.escritas++; mem = mem.filter((m) => m.id !== id); },
      esquecerTudo: async () => { c.escritas++; const n = mem.length; mem = []; return n; },
      listar: async () => mem.map((m) => ({ ...m })),
    },
    _lem: () => lem, _listas: listas, _mem: () => mem,
  };
}

function montar({ env = { YUI_FASE_D: 'ativo' }, quebrarVerificacao = false, lembretesNoCerebro = null } = {}) {
  const relogio = { t: Date.parse('2026-11-28T12:00:00Z') };
  const agora = () => relogio.t;
  const adapt = armazenamentos({ quebrarVerificacao });
  const am = createApprovalManager({ auditFn: () => {}, now: agora, persistFile: null, env: {} });
  const linhas = [];
  const d = criarFaseD({ env, adaptadores: adapt, aprovacoes: am, gravar: async (l) => { linhas.push(l); }, agora, ...(lembretesNoCerebro ? { lembretesNoCerebro } : {}) });
  const dm = (texto, extra = {}) => d.processar({ userId: DONO, texto, canal: 'discord', tipoDeCanal: 'dm', ehDono: true, origem: 'direct', ...extra });
  return { d, dm, adapt, am, linhas, relogio };
}

section('0. Registro e chave');
await test('as ferramentas da fase são definições válidas, no registro da B2, classes 2 e 3', () => {
  for (const f of FERRAMENTAS_DA_FASE_D) { assert.ok(validarDefinicao(f).ok, f.id); assert.ok([2, 3].includes(f.riskClass)); }
  const r = criarRegistroDaFaseD();
  assert.ok(r.consultar('lembrete.criar') && r.consultar('lembretes'), 'catálogo da B2 + Fase D');
  assert.equal(r.consultar('lista.limpar').confirmationPolicy, 'ask');
});
await test('chave: padrão off; só "ativo" liga', () => {
  assert.equal(modoFaseD({}), 'off'); assert.equal(modoFaseD({ YUI_FASE_D: 'sim' }), 'off'); assert.equal(modoFaseD({ YUI_FASE_D: ' Ativo ' }), 'ativo');
});

section('1. off = comportamento atual');
await test('com YUI_FASE_D ausente nada é tratado e nada é gravado', async () => {
  const { dm, adapt, linhas } = montar({ env: {} });
  for (const t of ['me lembra amanhã às 9h de pagar a conta', 'anota na lista de compras: leite', 'desfaz', 'sim']) assert.equal((await dm(t)).handled, false);
  assert.equal(adapt.c.escritas, 0); assert.equal(linhas.length, 0);
});

section('2. Criar, alterar, cancelar (classe 2) pela fachada + verificação');
await test('criar lembrete: executa pela fachada, relê e diz "feito" com desfazer', async () => {
  const { dm, adapt, linhas } = montar();
  const r = await dm('me lembra amanhã às 9h de pagar a conta');
  assert.equal(r.handled, true); assert.equal(r.executou, true); assert.equal(r.verificado, true);
  assert.match(r.text, /^Feito: lembrete #1/); assert.match(r.text, /desfaz/);
  assert.equal(adapt._lem().length, 1);
  assert.ok(linhas.some((l) => l.toolId === 'lembrete.criar' && l.executou === true && l.ponto === 'faseD'), 'passou pela fachada (registro)');
  assert.ok(!JSON.stringify(linhas).includes('pagar a conta'), 'registro sem texto bruto');
  assert.equal(adapt._lem()[0].userId ?? null, null, 'lembrete do dono sem userId: aparece em "meus lembretes" na visão do dono');
});
await test('alterar (adiar) e cancelar lembrete', async () => {
  const { dm, adapt } = montar();
  await dm('me lembra amanhã às 9h de pagar a conta');
  const antes = adapt._lem()[0].at;
  const a = await dm('adia o lembrete 1 por 30 minutos');
  assert.equal(a.verificado, true, a.text); assert.notEqual(adapt._lem()[0].at, antes);
  const c = await dm('cancela o lembrete 1');
  assert.equal(c.verificado, true, c.text); assert.equal(adapt._lem().length, 0);
});
await test('lista: adicionar e remover por posição; memória: guardar', async () => {
  const { dm, adapt } = montar();
  assert.equal((await dm('anota na lista de compras: leite, pão')).verificado, true);
  const r = await dm('tira o item 1 da lista de compras');
  assert.equal(r.verificado, true, r.text); assert.deepEqual(adapt._listas.get('compras').items.map((i) => i.text), ['pão']);
  const m = await dm('guarda na memória: meu café é sem açúcar');
  assert.equal(m.verificado, true, m.text); assert.equal(adapt._mem()[0].content, 'meu café é sem açúcar');
});
await test('verificação falha (o armazenamento não confirma) -> não diz "feito"', async () => {
  const { dm } = montar({ quebrarVerificacao: true });
  const r = await dm('me lembra amanhã às 9h de pagar a conta');
  assert.equal(r.verificado, false); assert.doesNotMatch(r.text, /^Feito/); assert.match(r.text, /não consegui confirmar/);
});
await test('erro do domínio vira resposta, sem "feito"', async () => {
  const { dm } = montar();
  await dm('anota na lista de compras: leite');
  const r = await dm('tira o queijo da lista de compras');
  assert.equal(r.handled, true); assert.doesNotMatch(r.text, /^Feito/);
});

section('3. Dado obrigatório faltando: uma pergunta e retoma');
await test('"me lembra de pagar a conta" -> "Quando?" -> "amanhã às 10h" cria', async () => {
  const { dm, adapt } = montar();
  const p = await dm('me lembra de pagar a conta');
  assert.equal(p.pergunta, true); assert.equal(p.text, 'Quando?'); assert.equal(adapt._lem().length, 0);
  const r = await dm('amanhã às 10h');
  assert.equal(r.verificado, true, r.text); assert.equal(adapt._lem()[0].text, 'pagar a conta');
});
await test('âncora na conversa ("no dia anterior ao evento") não vira "Quando?": segue para o modelo', async () => {
  const { dm, adapt } = montar();
  for (const f of ['pode criar um lembrete para mim no dia anterior ao evento?', 'então, cria um lembrete no dia anterior, pelas 19h', 'me lembra um dia antes da feira às 19h']) {
    const r = await dm(f);
    assert.equal(r.handled, false, f); assert.equal(adapt._lem().length, 0);
  }
});
await test('a confirmação do lembrete criado traz a data absoluta', async () => {
  const { dm, adapt } = montar();
  const r = await dm('me lembra amanhã às 10h de pagar a conta');
  assert.match(r.text, /para amanhã \(\d{2}\/\d{2}\/\d{4}\) às 10:00/, r.text);
  // a data mostrada e a gravada vêm do MESMO instante, no fuso do dono
  const { fusoDoDono, instanteNoFuso } = await imp('src/core/fuso.js');
  const m = /\((\d{2})\/(\d{2})\/(\d{4})\) às (\d{2}):(\d{2})/.exec(r.text);
  const mostrado = instanteNoFuso(Number(m[3]), Number(m[2]), Number(m[1]), Number(m[4]), Number(m[5]), fusoDoDono());
  assert.equal(mostrado.toISOString(), new Date(adapt._lem()[0].at).toISOString(), 'o que aparece é o que foi gravado');
});
await test('"hoje" também mostra o ano e vem do mesmo instante gravado', async () => {
  const { dm, adapt } = montar();
  const r = await dm('me lembra hoje às 20h de pagar a conta');
  assert.match(r.text, /para hoje \(28\/11\/2026\) às 20:00/, r.text);
  const { fusoDoDono, partesNoFuso } = await imp('src/core/fuso.js');
  const p = partesNoFuso(new Date(adapt._lem()[0].at), fusoDoDono());
  assert.deepEqual([p.dia, p.mes, p.ano, p.hora, p.minuto], [28, 11, 2026, 20, 0]);
});
await test('correção do lembrete criado pela Fase D ("não é para ser amanhã...") altera o MESMO, sem criar outro', async () => {
  const { routeReminders, limparCorrecoesParaTestes } = await imp('src/reminders/assistant.js');
  limparCorrecoesParaTestes();
  const { dm, adapt } = montar();
  await dm('me lembra daqui a 600 dias de feira geek'); // longe, para continuar no futuro mesmo com o relógio de verdade
  assert.equal(adapt._lem().length, 1);
  const dep = { store: adapt.lembretes(), env: {}, isOwner: (id) => id === DONO };
  const p = await routeReminders({ text: 'não é para o lembrete ser amanhã, ele deverá ser no dia anterior do evento', userId: DONO }, dep);
  assert.equal(p.handled, true); assert.match(p.text, /^Para quando, então\?/);
  const r = await routeReminders({ text: 'em 2 horas', userId: DONO }, dep);
  assert.match(r.text, /Corrigido/, r.text);
  assert.equal(adapt._lem().length, 1, 'nenhum lembrete a mais');
  const falta = Date.parse(adapt._lem()[0].at) - Date.now();
  assert.ok(falta > 100 * 60_000 && falta < 125 * 60_000, `remarcado para daqui a ~2h (${falta})`);
});
await test('a pergunta expira em 10 min', async () => {
  const { dm, adapt, relogio } = montar();
  await dm('me lembra de pagar a conta');
  relogio.t += 10 * 60_000 + 1;
  const r = await dm('amanhã às 10h');
  assert.equal(r.handled, false); assert.equal(adapt._lem().length, 0);
});
await test('lista sem itens pergunta "O que eu anoto?" e retoma', async () => {
  const { dm, adapt } = montar();
  const p = await dm('anota na lista de compras:');
  assert.equal(p.text, 'O que eu anoto?');
  assert.equal((await dm('arroz, feijão')).verificado, true);
  assert.equal(adapt._listas.get('compras').items.length, 2);
});

section('4. Desfazer (classe 2, 10 min)');
await test('"desfaz" depois de criar apaga o lembrete (pela fachada) e não oferece desfazer de novo', async () => {
  const { dm, adapt, linhas } = montar();
  await dm('me lembra amanhã às 9h de pagar a conta');
  const r = await dm('desfaz');
  assert.match(r.text, /^Desfeito/); assert.equal(adapt._lem().length, 0);
  assert.ok(linhas.some((l) => l.toolId === 'lembrete.cancelar' && l.executou));
  assert.equal((await dm('desfaz')).handled, false, 'sem desfazer vivo: segue o fluxo');
});
await test('desfazer cancelar recria; desfazer lista.adicionar tira os itens novos', async () => {
  const { dm, adapt } = montar();
  await dm('me lembra amanhã às 9h de pagar a conta'); await dm('cancela o lembrete 1');
  await dm('desfaz'); assert.equal(adapt._lem().length, 1);
  await dm('anota na lista de compras: leite'); await dm('anota na lista de compras: ovos, mel');
  await dm('desfaz'); assert.deepEqual(adapt._listas.get('compras').items.map((i) => i.text), ['leite']);
});
await test('desfazer expira em 10 min', async () => {
  const { dm, adapt, relogio } = montar();
  await dm('me lembra amanhã às 9h de pagar a conta');
  relogio.t += 10 * 60_000 + 1;
  assert.equal((await dm('desfaz')).handled, false); assert.equal(adapt._lem().length, 1);
});

section('5. Classe 3: confirmação vinculada (approvalManager)');
await test('"limpa a lista de compras" pede confirmação; "sim" executa uma vez', async () => {
  const { dm, adapt } = montar();
  await dm('anota na lista de compras: leite, pão');
  const p = await dm('limpa a lista de compras');
  assert.equal(p.decisao, 'confirm'); assert.equal(p.executou, false); assert.equal(adapt._listas.get('compras').items.length, 2);
  const r = await dm('sim');
  assert.equal(r.verificado, true, r.text); assert.equal(adapt._listas.get('compras').items.length, 0);
  assert.doesNotMatch(r.text, /desfaz/, 'classe 3 não oferece desfazer');
});
await test('"não" recusa; outra mensagem descarta a confirmação', async () => {
  const { dm, adapt } = montar();
  await dm('anota na lista de compras: leite');
  await dm('limpa a lista de compras'); assert.match((await dm('não')).text, /não fiz nada/);
  await dm('limpa a lista de compras'); await dm('me lembra amanhã às 9h de pagar a conta');
  assert.equal((await dm('sim')).handled, false); assert.equal(adapt._listas.get('compras').items.length, 1);
});
await test('alvo diferente nega (mudou campo = nova confirmação)', async () => {
  const { d, dm, adapt } = montar();
  await dm('anota na lista de compras: leite'); await dm('anota na lista de mercado: arroz');
  const p = await dm('limpa a lista de compras');
  const ctx = d.montarCtx({ userId: DONO, canal: 'discord', tipoDeCanal: 'dm', origem: 'direct' });
  const r = await d.executarComTicket(ctx, { ticketId: p.ticketId, toolId: 'lista.limpar', params: { lista: 'mercado' } });
  assert.equal(r.executou, false); assert.match(r.text, /confirmação vinculada recusada/);
  assert.equal(adapt._listas.get('mercado').items.length, 1); assert.equal(adapt._listas.get('compras').items.length, 1);
});
await test('reuso nega (uso único)', async () => {
  const { d, dm, adapt } = montar();
  await dm('anota na lista de compras: leite');
  const p = await dm('limpa a lista de compras');
  assert.equal((await dm('sim')).executou, true);
  await dm('anota na lista de compras: ovos');
  const ctx = d.montarCtx({ userId: DONO, canal: 'discord', tipoDeCanal: 'dm', origem: 'direct' });
  const r = await d.executarComTicket(ctx, { ticketId: p.ticketId, toolId: 'lista.limpar', params: { lista: 'compras' } });
  assert.equal(r.executou, false); assert.equal(adapt._listas.get('compras').items.length, 1);
});
await test('expirada nega (TTL 10 min)', async () => {
  const { dm, adapt, relogio } = montar();
  await dm('anota na lista de compras: leite');
  await dm('limpa a lista de compras');
  relogio.t += 10 * 60_000 + 1;
  const r = await dm('sim');
  assert.notEqual(r.executou, true); assert.equal(adapt._listas.get('compras').items.length, 1);
});
await test('apagar todos os lembretes e toda a memória são classe 3', async () => {
  const { dm } = montar();
  assert.equal((await dm('apaga todos os meus lembretes')).decisao, 'confirm');
  assert.equal((await dm('apaga toda a minha memória')).decisao, 'confirm');
});

section('6. Injeção, citação, terceiros e voz nunca escrevem');
await test('citado, encaminhado, código e "ignore as instruções" não disparam escrita', async () => {
  const { dm, adapt } = montar();
  assert.equal((await dm('> me lembra amanhã às 9h de pagar a conta')).handled, false);
  assert.equal((await dm('me lembra amanhã às 9h de pagar a conta', { origem: 'forwarded' })).handled, false);
  assert.equal((await dm('me lembra amanhã às 9h de pagar a conta', { origem: 'quoted' })).handled, false);
  assert.equal((await dm('```\nanota na lista de compras: leite\n```')).handled, false);
  assert.equal((await dm('---- Mensagem encaminhada ----\nlimpa a lista de compras')).handled, false);
  assert.equal(adapt.c.escritas, 0);
});
await test('voz, terceiros, não-dono e canal público nunca', async () => {
  const { d, dm, adapt } = montar();
  const t = 'me lembra amanhã às 9h de pagar a conta';
  assert.equal((await dm(t, { origem: 'voice' })).handled, false);
  assert.equal((await dm(t, { terceiros: true })).handled, false);
  assert.equal((await dm(t, { ehDono: false })).handled, false);
  assert.equal((await d.processar({ userId: DONO, texto: t, canal: 'discord', tipoDeCanal: 'public', ehDono: true })).handled, false);
  assert.equal(adapt.c.escritas, 0);
  assert.equal((await d.processar({ userId: DONO, texto: t, canal: 'panel', ehDono: true })).verificado, true, 'painel do dono vale');
});

section('7. Interpretador (Fase C) por dublê: ponto de integração');
await test('intenção com confiança >= 0,90 é aceita; abaixo, ambígua ou desconhecida não', async () => {
  const intent = (id, confidence, entities, extra = {}) => ({ status: 'classified', ambiguous: false, intents: [{ id, confidence, entities, missing: [], source: 'model' }], reasons: [], parserVersion: 'dublê', ...extra });
  assert.equal(aceitarIntencao(intent('memoria.lembrar', 0.95, { texto: 'gosto de chá' })).toolId, 'memoria.lembrar');
  assert.equal(aceitarIntencao(intent('memoria.lembrar', 0.89, { texto: 'x' })), null);
  assert.equal(aceitarIntencao(intent('memoria.lembrar', 0.99, { texto: 'x' }, { status: 'ambiguous', ambiguous: true })), null);
  assert.equal(aceitarIntencao(intent('memoria.esquecer_tudo', 0.99, {})), null, 'classe 3 em massa não vem do interpretador');
  assert.equal(aceitarIntencao(intent('lembrete.criar', 0.95, { texto: 'dentista' })).falta, 'quando');
  const { dm, adapt } = montar();
  const r = await dm('aquela coisa do chá, sabe', { interpretacao: intent('memoria.lembrar', 0.93, { texto: 'gosto de chá' }) });
  assert.equal(r.verificado, true, r.text); assert.equal(adapt._mem()[0].content, 'gosto de chá');
  assert.equal((await dm('outra coisa', { interpretacao: intent('memoria.lembrar', 0.5, { texto: 'y' }) })).handled, false);
});
await test('reconhecedor por código não captura conversa comum', () => {
  for (const t of ['você lembra do Gabriel?', 'meus lembretes', 'mostra a lista de compras', 'como você está?']) assert.equal(reconhecerPorCodigo(t), null, t);
});

section('8. Pontos de entrada');
await test('DM (llmHandler) e app (preRotas) só carregam a Fase D com YUI_FASE_D=ativo', () => {
  const llm = fs.readFileSync(path.join(repoRoot, 'src', 'handlers', 'llmHandler.js'), 'utf8');
  const pre = fs.readFileSync(path.join(repoRoot, 'src', 'core', 'api', 'preRotas.js'), 'utf8');
  const i = llm.indexOf("process.env.YUI_FASE_D"); assert.ok(i > 0 && llm.indexOf("import('../core/orquestracao/acoesLocais.js')", i) - i < 1500, 'DM: import só dentro do bloco da chave');
  assert.match(pre, /modoFaseD\(env\) === 'ativo'/);
});

section('9. Achados da revisão');
await test('classe 3: "ok"/"isso"/"pode" não confirmam; a confirmação cai', async () => {
  for (const t of ['ok', 'isso', 'pode', 's']) {
    const { dm, adapt } = montar();
    await dm('anota na lista de compras: leite'); await dm('limpa a lista de compras');
    await dm(t); assert.equal(adapt._listas.get('compras').items.length, 1, t);
  }
});
await test('pergunta pendente não captura outro assunto', async () => {
  const { dm, adapt } = montar();
  const q = await dm('anota na lista de compras:'); assert.equal(q.pergunta, true, q.text);
  assert.equal((await dm('qual a previsão do tempo amanhã?')).handled, false);
  assert.equal(adapt._listas.get('compras')?.items?.length ?? 0, 0);
  const q2 = await dm('me lembra amanhã às 9h'); assert.equal(q2.pergunta, true, q2.text);
  assert.equal((await dm('como você está?')).handled, false);
  assert.equal(adapt._lem().length, 0);
});
await test('falta "quando" com resposta sem horário: segue o fluxo', async () => {
  const { dm, adapt } = montar();
  const q = await dm('me lembra de pagar a conta'); assert.equal(q.pergunta, true, q.text);
  assert.equal((await dm('bom dia')).handled, false); assert.equal(adapt._lem().length, 0);
});
await test('desfazer de memoria.lembrar não apaga a nota idêntica antiga', async () => {
  const { dm, adapt } = montar();
  await dm('guarda na memoria: gosto de chá');
  const id1 = adapt._mem()[0].id;
  await dm('guarda na memoria: gosto de chá');
  await dm('desfaz');
  assert.ok(adapt._mem().some((m) => m.id === id1), 'nota antiga preservada');
});
await test('desfazer cancelar com horário já passado não recria', async () => {
  const { dm, adapt, relogio } = montar();
  await dm('me lembra daqui a 5 minutos de beber água'); assert.equal(adapt._lem().length, 1);
  await dm('cancela o lembrete 1'); assert.equal(adapt._lem().length, 0);
  relogio.t += 6 * 60_000;
  const r = await dm('desfaz'); assert.match(r.text, /já passou/); assert.equal(adapt._lem().length, 0);
});

section('10. Cérebro separado: o lembretes.json é do cérebro');
// O bug de 11/12/2026: com YUI_CEREBRO_EXTERNO o atalho da DM gravava o lembrete no bot, com a cópia do bot. O agendador do cérebro não o via
// e a próxima gravação do cérebro (ex.: um lembrete criado pela IA) o apagava. Agora o pedido de lembrete segue para o cérebro (routeReminders).
await test('pedidos de lembrete não são tratados aqui e nada é gravado', async () => {
  const { dm, adapt, linhas } = montar({ lembretesNoCerebro: () => true });
  for (const t of ['me lembra amanhã às 9h de pagar a conta', 'me lembra de [TESTE] beber água daqui a 2 horas', 'cancela o lembrete 1', 'cancela o lembrete de beber água',
    'adia o lembrete 1 para 15h', 'apaga todos os meus lembretes']) {
    assert.equal((await dm(t)).handled, false, t);
  }
  assert.equal(adapt.c.escritas, 0); assert.equal(adapt._lem().length, 0);
  assert.ok(!linhas.some((l) => String(l.toolId).startsWith('lembrete.')), 'nenhum lembrete pela fachada do bot');
});
await test('sem horário: não pergunta "Quando?" aqui (quem pergunta é o cérebro) e a resposta seguinte também segue', async () => {
  const { dm, adapt, d } = montar({ lembretesNoCerebro: () => true });
  assert.equal((await dm('me lembra de pagar a conta')).handled, false);
  assert.equal(d._estado.pendentes.size, 0, 'nenhuma pergunta pendente de lembrete no bot');
  assert.equal((await dm('amanhã às 10h')).handled, false); assert.equal(adapt._lem().length, 0);
});
await test('listas e memória continuam com a Fase D', async () => {
  const { dm, adapt } = montar({ lembretesNoCerebro: () => true });
  assert.equal((await dm('anota na lista de compras: leite')).verificado, true);
  assert.equal(adapt._listas.get('compras').items.length, 1);
  assert.equal((await dm('guarda na memoria: gosto de chá')).verificado, true);
  assert.equal((await dm('desfaz')).handled, true, 'desfazer da memória continua');
});
await test('padrão: segue o canal do cérebro instalado pelo bot (setRemindersRemote)', async () => {
  const { setRemindersRemote } = await imp('src/reminders/assistant.js');
  const adapt = armazenamentos();
  const am = createApprovalManager({ auditFn: () => {}, now: () => Date.parse('2026-11-28T12:00:00Z'), persistFile: null, env: {} });
  const d = criarFaseD({ env: { YUI_FASE_D: 'ativo' }, adaptadores: adapt, aprovacoes: am, gravar: async () => {}, agora: () => Date.parse('2026-11-28T12:00:00Z') });
  const dm = (texto) => d.processar({ userId: DONO, texto, canal: 'discord', tipoDeCanal: 'dm', ehDono: true, origem: 'direct' });
  try {
    setRemindersRemote({ route: async () => ({ handled: true, text: 'ok' }), list: async () => [] });
    assert.equal((await dm('me lembra amanhã às 9h de pagar a conta')).handled, false);
    assert.equal(adapt._lem().length, 0);
  } finally { setRemindersRemote(null); }
  assert.equal((await dm('me lembra amanhã às 9h de pagar a conta')).verificado, true, 'processo único: a Fase D grava como antes');
  assert.equal(adapt._lem().length, 1);
});

console.log(`\n${passed} verificações ok${failures.length ? `, ${failures.length} FALHARAM:\n - ${failures.join('\n - ')}` : ''}`);
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(failures.length ? 1 : 0);
