// O LAÇO DA DM DO DONO (src/cerebro/lacoDaDm.js, YUI_LACO_DM, padrão off): executa → confere → no máximo uma nova tentativa → resposta que não inventa.
//  A. as decisões puras: quem entra, o que tem cara de tarefa, o que é afirmar ter feito;
//  B. o laço com o modelo falso e as ferramentas DE VERDADE (lembretes em arquivo temporário, Google e política dublês): sucesso conferido, recuperação na 2ª tentativa,
//     falha persistente sem "feito" falso, bloqueio por permissão, escrita repetida, aprovação pela DM, ferramentas do computador fora;
//  C. a ligação no cérebro (createChatBrain): chave desligada = nada muda; ligada = só o dono, na DM, com pedido digitado por ele;
//  D. o arquivo de lembretes: gravação que falha não deixa rastro na memória (tentar de novo nunca duplica).
// Só dublês: sem Discord, sem IA, sem Google, sem rede, sem bancos reais (pasta temporária).
// Execução: npm run test:lacodm   (node tests/test-laco-dm.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const raiz = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-laco-dm-'));
const DONO = '111111111111111111';
const MEMBRO = '222222222222222222';
const GUILD = '444444444444444444';
const DM = '777777777777777777';
Object.assign(process.env, {
  DATABASE_DIR: path.join(tmp, 'db'), YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: DONO, YUI_TRUSTED_IDS: '', YUI_MEMORY_ENABLED: 'false', YUI_ALERTS: 'false',
  LOG_LEVEL: 'error', YUI_APPROVALS_FILE: '', YUI_FUSO: 'America/Cuiaba', YUI_DESKTOP: 'ativo', YUI_CONTEXT_ENABLED: 'false', YUI_GOOGLE_TOKEN_ARQUIVO: path.join(tmp, 'sem-token.json'),
  YUI_REMINDERS_FILE: path.join(tmp, 'lembretes-padrao.json'), YUI_GATEWAY_IN_CHAIN: 'false',
});
for (const k of ['YUI_LACO_DM', 'YUI_POLICY_MODE', 'YUI_READ_ONLY', 'AI_BACKEND', 'AI_BASE_URL', 'YUI_IA_PERFIS', 'YUI_IA_PERFIS_ARQUIVO', 'AI_PRIVATE_LOCAL_ONLY', 'YUI_IA_LOCAL_PRIVADA', 'YUI_INTERPRETADOR',
  'YUI_GOOGLE', 'YUI_GOOGLE_ESCRITA', 'YUI_LAB', 'GROQ_API_KEY', 'GEMINI_API_KEYS', 'GEMINI_API_KEY', 'YUI_IA_REFAZER_RECUSA', 'YUI_FACHADA']) delete process.env[k];
fs.mkdirSync(path.join(tmp, 'db'), { recursive: true });
process.chdir(tmp);
let redeTentada = 0;
globalThis.fetch = async () => { redeTentada += 1; throw new Error('fetch bloqueado no teste'); };

const imp = (rel) => import(`file:///${path.join(raiz, rel).replace(/\\/g, '/')}`);
const { initMemory } = await imp('src/core/index.js');
const { buildContext } = await imp('src/core/permissions.js');
const L = await imp('src/cerebro/lacoDaDm.js');
const S = await imp('src/core/desktop/ferramentasServidor.js');
const conversa = await imp('src/cerebro/conversa.js');
const { createFakeAiBackend } = await imp('src/cerebro/iaFalsa.js');
const { createReminderStore } = await imp('src/reminders/store.js');
const { createApprovalManager } = await imp('src/core/security/approvalManager.js');
const { criarAprovacoesDoDesktop } = await imp('src/core/orquestracao/desktopAprovacao.js');
const { createPolicyEngine } = await imp('src/core/security/policyEngine.js');
const { ESCOPOS_DE_ESCRITA } = await imp('src/integrations/google/endpoints.js');
await initMemory();

let passed = 0;
const falhas = [];
const test = async (nome, fn) => {
  try { await fn(); passed += 1; console.log(`  ok   ${nome}`); } catch (err) { falhas.push(nome); console.log(`  FALHA ${nome}\n        ${String(err?.stack ?? err).split('\n').slice(0, 7).join('\n        ')}`); }
};
const QUIETO = { debug() {}, info() {}, warn() {}, error() {} };
const AGORA = new Date('2026-12-10T15:00:00Z'); // 11:00 em Cuiabá
const CTX = buildContext({ platform: 'discord', userId: DONO, isDM: true });
assert.equal(CTX.role, 'OWNER');
assert.equal(CTX.memoryScope, 'personal');
const ate = async (f, ms = 3000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (f()) return true; await new Promise((r) => setTimeout(r, 10)); } return false; };

// ── dublês ──
const chamada = (name, args = {}, id = 'call_x') => ({ id, type: 'function', function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) } });
const texto = (content) => ({ role: 'assistant', content });
const usa = (...calls) => ({ role: 'assistant', content: null, tool_calls: calls });
/** `passos`: a lista de respostas (a última se repete) ou uma função (pedido, n). */
function modeloFalso(passos) {
  const chamadas = [];
  const fn = async (a) => {
    chamadas.push({ ...a, messages: structuredClone(a.messages) });
    const r = typeof passos === 'function' ? await passos(a, chamadas.length) : passos[Math.min(chamadas.length, passos.length) - 1];
    if (r instanceof Error) throw r;
    return { message: r, usage: null, modelo: 'falso' };
  };
  fn.chamadas = chamadas;
  return fn;
}
const resultados = (messages) => messages.filter((m) => m.role === 'tool').map((m) => m.content);
const ENV_G = { ...process.env, YUI_LACO_DM: 'on', YUI_GOOGLE: 'true', YUI_GOOGLE_ESCRITA: 'ativo', YUI_GOOGLE_SEM_ROTA_PRIVADA: 'true' };
const autenticador = { estado: () => ({ ligado: true, arquivo: 'ok', escopos: [ESCOPOS_DE_ESCRITA.agenda, ESCOPOS_DE_ESCRITA.tarefas] }) };
let nArquivo = 0;
/** Um laço novo: lembretes em arquivo próprio, aprovações próprias e o modelo falso dado. */
function montar({ passos, env = ENV_G, engine, leitura, google, agendaLer } = {}) {
  S.esquecerAprovacoesPendentesDoServidor();
  nArquivo += 1;
  const arquivo = path.join(tmp, `lembretes-${nArquivo}.json`);
  const store = createReminderStore({ file: arquivo, now: () => AGORA.getTime() });
  const avisos = [];
  let cod = 0;
  const aprov = criarAprovacoesDoDesktop({ aprovacoes: createApprovalManager({ auditFn: () => {}, persistFile: null, env: {} }), avisar: async (t) => { avisos.push(t); }, gerarCodigo: () => { cod += 1; return `Q${String(cod).padStart(3, '0')}`; } });
  const noGoogle = [];
  const f = (name, action, params, run) => [name, { name, action, access: 'read', params, preparar: (a) => a, disponivel: () => true, run }];
  const plano = new Map([
    f('agenda', 'plan.agenda_read', { periodo: { type: 'string', required: true, max: 10, enum: ['hoje', 'amanha', 'semana'] } }, agendaLer ?? (async () => '• 2026-12-11 09:00: Reunião com o contador')),
    ...['tarefas', 'listas', 'pesquisa', 'biblioteca_buscar', 'biblioteca_listar', 'biblioteca_recentes', 'biblioteca_estado'].map((n) => f(n, 'chat.read', {}, async () => 'ok')),
  ]);
  const servidor = S.criarFerramentasDoServidor({ env, deps: {
    plano, lembretes: { store: leitura ?? store }, memoriaLigada: () => false, agora: () => AGORA, aprovacoes: () => aprov, google: { autenticador },
    executorGoogle: async (def, params) => { noGoogle.push({ id: def.id, params }); return google ? google() : { ok: true, id: 'ev1', link: 'https://calendar.google.com/evento/ev1', verificado: true }; },
    ...(engine ? { engine } : {}),
  } });
  const executadas = [];
  const espiao = { ...servidor, executar: async (p) => { const r = await servidor.executar(p); executadas.push({ nome: p.nome, decisao: r.decisao, repetivel: r.repetivel }); return r; } };
  const modelo = modeloFalso(passos);
  const laco = L.criarLacoDaDm({ env, logger: QUIETO, audit: () => {}, servidor: espiao, modelo, aprovacoes: aprov, esperar: async () => {}, agoraTexto: () => 'quinta, 11:00' });
  const pedir = (fala, extra = {}) => laco.responder({ ctx: CTX, system: 'PERSONA', history: [], prompt: `Braga: "${fala}"`, fala, ferramentasDoBot: ['search_web', 'generate_image'], ...extra });
  const noDisco = () => (fs.existsSync(arquivo) ? JSON.parse(fs.readFileSync(arquivo, 'utf8')).items : []);
  return { laco, pedir, modelo, store, arquivo, noDisco, avisos, aprov, noGoogle, executadas };
}
/** Faz a gravação do arquivo dado falhar as próximas `vezes` (o rename atômico do Windows, com o arquivo preso por outro programa). */
async function comDiscoRuim(arquivo, vezes, fn) {
  const real = fs.renameSync;
  let falhou = 0;
  fs.renameSync = function ruim(de, para) {
    if (path.resolve(String(para)) === path.resolve(arquivo) && falhou < vezes) { falhou += 1; throw Object.assign(new Error('EBUSY (teste)'), { code: 'EBUSY' }); }
    return real(de, para);
  };
  try { return await fn(); } finally { fs.renameSync = real; }
}
const CRIAR = { texto: 'ligar para o contador', quando: 'amanhã às 9h' };

console.log('A. As decisões puras');
await test('a chave: padrão off; só on, ativo, sim, true ou 1 ligam', () => {
  for (const v of [undefined, '', 'off', 'nao', 'observar', '0']) assert.equal(L.lacoDaDmLigado({ YUI_LACO_DM: v }), false, String(v));
  for (const v of ['on', 'ATIVO', ' sim ', 'true', '1']) assert.equal(L.lacoDaDmLigado({ YUI_LACO_DM: v }), true, v);
});
await test('elegivel: só o dono, na DM, com pedido digitado por ele; cada condição sozinha fecha', () => {
  const base = { ctx: CTX, call: { entry: 'fila', type: 'mention' }, o: { main: true, pedidoDireto: true }, fala: 'cria um lembrete' };
  assert.equal(L.elegivel(base), true);
  assert.equal(L.elegivel({ ...base, ctx: buildContext({ platform: 'discord', userId: MEMBRO, isDM: true }) }), false, 'outra pessoa na DM');
  assert.equal(L.elegivel({ ...base, ctx: buildContext({ platform: 'discord', userId: DONO, guildId: GUILD, channelId: DM }) }), false, 'o dono num servidor');
  assert.equal(L.elegivel({ ...base, call: { ...base.call, entry: 'yui' } }), false, '/yui');
  for (const k of ['voice', 'voiceItem', 'voiceInteraction', 'thirdParty', 'chatter']) assert.equal(L.elegivel({ ...base, call: { ...base.call, [k]: true } }), false, `call.${k}`);
  for (const k of ['noTools', 'noHistory', 'thirdParty', 'chatter', 'attachment', 'image', 'voicePersona']) assert.equal(L.elegivel({ ...base, o: { ...base.o, [k]: true } }), false, `o.${k}`);
  assert.equal(L.elegivel({ ...base, o: { main: true } }), false, 'sem a confirmação do bot (encaminhada, anexo)');
  assert.equal(L.elegivel({ ...base, o: { pedidoDireto: true } }), false, 'fora da chamada principal');
  assert.equal(L.elegivel({ ...base, dadosDeFora: true }), false, 'web, clima, Google ou skill no prompt');
  assert.equal(L.elegivel({ ...base, fala: '' }), false);
  assert.equal(L.elegivel({}), false);
});
await test('pareceTarefa: pedidos entram; conversa não', () => {
  for (const t of ['põe dentista na agenda sexta às 10h', 'marca uma consulta amanhã 15:30', 'me lembra de pagar o boleto', 'o que eu tenho de tarefa hoje?', 'apaga o lembrete 3', 'tem algum filme novo na biblioteca?', 'me avisa amanhã cedo', 'cancela a reunião de segunda']) assert.equal(L.pareceTarefa(t), true, t);
  for (const t of ['oi, tudo bem?', 'o que você acha do GTA VI?', 'por que o céu é azul?', 'me conta uma piada', 'tô cansado hoje', 'qual a marca do seu fone?', 'canta uma música pra mim', 'obrigado!']) assert.equal(L.pareceTarefa(t), false, t);
});
await test('afirmaTerFeito: pega quem diz que fez; não confunde recusa, pergunta, oferta, leitura nem conversa', () => {
  for (const t of ['Pronto, criei o lembrete para amanhã!', 'Marquei na sua agenda: sexta, 10h.', 'O lembrete foi criado.', 'Lembrete criado! 🎉', 'Adicionado à sua lista.', 'Já apaguei esse lembrete pra você', 'Consegui marcar o evento.', 'Pode deixar, vou te lembrar às 9h.', 'Feito! ✅', 'Criei o lembrete. Quer mudar algo?', 'Criei o lembrete; se quiser mudar, me avise.']) assert.equal(L.afirmaTerFeito(t), true, t);
  for (const t of ['Não consegui criar o lembrete.', 'O lembrete não foi criado.', 'Quer que eu crie um lembrete?', 'Posso marcar na agenda, se quiser.', 'Ainda não marquei nada na agenda.', 'Para quando é o lembrete?', 'A agenda é ótima para isso.', 'Nenhum lembrete foi apagado.', 'Pronto! Aqui vai uma lista com cinco filmes de terror que eu gosto muito, e o primeiro é O Iluminado, que é um clássico de respeito.']) assert.equal(L.afirmaTerFeito(t), false, t);
  assert.equal(L.afirmaTerFeito('O evento está marcado para as 10h.', { leu: true }), false, 'é o que ela leu na agenda');
  assert.equal(L.afirmaTerFeito('O evento está marcado para as 10h.', { leu: false }), true);
  assert.equal(L.afirmaTerFeito('Marquei o evento às 10h.', { leu: true }), true, 'ler não é marcar');
  assert.equal(L.afirmaTerFeito('Feito!', { estrito: true }), false, 'na conversa comum, só o inequívoco');
  assert.equal(L.afirmaTerFeito('Criei o lembrete!', { estrito: true }), true);
  assert.equal(L.afirmaTerFeito('depois eu te aviso', { estrito: true, fala: 'kkkk' }), false);
  // a lista que está na própria resposta existe; a pergunta sobre um evento (notícia) não é um pedido de ação
  const LISTA = 'Criei uma lista para você:\n1. O Iluminado\n2. Alien\n3. Corra!';
  assert.equal(L.afirmaTerFeito(LISTA), false);
  assert.equal(L.afirmaTerFeito(LISTA, { estrito: true }), false);
  assert.equal(L.afirmaTerFeito('Criei o lembrete:\n- amanhã\n- 9h'), true);
  assert.equal(L.afirmaTerFeito('O evento foi cancelado pela Rockstar.', { fala: 'quais eventos tem no GTA essa semana?' }), false);
  assert.equal(L.afirmaTerFeito('O evento foi cancelado.', { fala: 'cancela o evento de sexta' }), true);
  assert.equal(L.afirmaTerFeito('Lembrete atualizado!', { fala: 'muda pra dez' }), true, 'na dúvida, é um pedido');
});

console.log('B. O laço');
await test('sucesso CONFERIDO: a ferramenta roda uma vez, o lembrete está no arquivo e a resposta do modelo sai como veio', async () => {
  const m = montar({ passos: [usa(chamada('yui_lembretes_criar', CRIAR)), texto('Pronto, criei o lembrete para amanhã às 9h.')] });
  const r = await m.pedir('me lembra de ligar para o contador amanhã às 9h');
  assert.equal(r.texto, 'Pronto, criei o lembrete para amanhã às 9h.');
  assert.equal(r.usouFerramenta, true);
  assert.deepEqual(m.executadas.map((e) => e.decisao), ['allow']);
  assert.deepEqual(m.noDisco().map((x) => x.text), ['ligar para o contador']);
  assert.match(resultados(m.modelo.chamadas[1].messages)[0], /Lembrete criado: #1/);
  assert.equal(m.laco.contadores().escritasConferidas, 1);
});
await test('FALHA na 1ª, recuperada na 2ª: o disco recusa uma vez, a nova tentativa grava UM lembrete (nunca dois)', async () => {
  const m = montar({ passos: [usa(chamada('yui_lembretes_criar', CRIAR)), texto('Criei o lembrete.')] });
  const r = await comDiscoRuim(m.arquivo, 1, () => m.pedir('me lembra de ligar para o contador amanhã às 9h'));
  assert.equal(r.texto, 'Criei o lembrete.');
  assert.deepEqual(m.executadas.map((e) => [e.decisao, e.repetivel ?? false]), [['erro', true], ['allow', false]]);
  assert.equal(r.registros[0].tentativas, 2);
  assert.equal(m.noDisco().length, 1);
  assert.equal(m.store.count(), 1, 'a tentativa que falhou não ficou na memória');
});
await test('FALHA PERSISTENTE: duas tentativas, nada gravado, e o "feito" do modelo não sai', async () => {
  const m = montar({ passos: [usa(chamada('yui_lembretes_criar', CRIAR)), texto('Pronto, criei o lembrete!')] });
  const r = await comDiscoRuim(m.arquivo, 99, () => m.pedir('me lembra de ligar para o contador amanhã às 9h'));
  assert.equal(m.executadas.length, 2, 'uma execução e UMA nova tentativa');
  assert.equal(m.noDisco().length, 0);
  assert.equal(m.store.count(), 0);
  assert.equal(L.afirmaTerFeito(r.texto), false, r.texto);
  assert.match(r.texto, /Não consegui criar o lembrete/);
  assert.ok(m.laco.contadores().afirmacoesBarradas >= 1);
});
await test('falha persistente com resposta honesta do modelo: sai a do modelo; com uma resposta que esconde a falha, o código acrescenta', async () => {
  const honesta = montar({ passos: [usa(chamada('yui_lembretes_criar', CRIAR)), texto('Não consegui criar agora, o arquivo está ocupado.')] });
  assert.equal((await comDiscoRuim(honesta.arquivo, 99, () => honesta.pedir('me lembra amanhã às 9h'))).texto, 'Não consegui criar agora, o arquivo está ocupado.');
  const esconde = montar({ passos: [usa(chamada('yui_lembretes_criar', CRIAR)), texto('Amanhã vai ser um dia cheio.')] });
  assert.equal((await comDiscoRuim(esconde.arquivo, 99, () => esconde.pedir('me lembra amanhã às 9h'))).texto, 'Amanhã vai ser um dia cheio.\n\nNão consegui criar o lembrete. Motivo: não consegui executar isso agora.');
});
await test('BLOQUEIO por permissão: a política nega, nada roda, não se insiste e o "feito" não sai', async () => {
  const engine = createPolicyEngine({ mode: 'enforce', audit: () => {} });
  engine.gate = () => ({ decision: 'DENY', verdict: { reason: 'bloqueado no teste' } });
  const m = montar({ engine, passos: [usa(chamada('yui_lembretes_criar', CRIAR)), usa(chamada('yui_lembretes_criar', CRIAR)), texto('Feito, lembrete criado.')] });
  const r = await m.pedir('me lembra de ligar para o contador amanhã às 9h');
  assert.deepEqual(m.executadas.map((e) => e.decisao), ['deny'], 'a segunda chamada igual nem chega à ferramenta');
  assert.equal(m.noDisco().length, 0);
  assert.equal(L.afirmaTerFeito(r.texto), false, r.texto);
  assert.equal(r.texto, 'Não consegui criar o lembrete. Motivo: bloqueado no teste.', 'o impedimento exato');
});
await test('a política que LANÇA também nega (falha fechada)', async () => {
  const engine = { gate() { throw new Error('quebrou'); } };
  const m = montar({ engine, passos: [usa(chamada('yui_lembretes_criar', CRIAR)), texto('Não deu, a política não deixou.')] });
  await m.pedir('me lembra amanhã às 9h');
  assert.deepEqual(m.executadas.map((e) => e.decisao), ['deny']);
  assert.equal(m.noDisco().length, 0);
});
await test('disse que fez sem chamar ferramenta: ganha UMA chance; chamando, vale', async () => {
  const m = montar({ passos: [texto('Pronto, criei o lembrete!'), usa(chamada('yui_lembretes_criar', CRIAR)), texto('Agora sim, criei o lembrete.')] });
  const r = await m.pedir('me lembra de ligar para o contador amanhã às 9h');
  assert.equal(r.texto, 'Agora sim, criei o lembrete.');
  assert.equal(m.noDisco().length, 1);
  assert.match(m.modelo.chamadas[1].messages.at(-1).content, /nenhuma ferramenta confirmou/);
});
await test('insistiu em dizer que fez sem fazer: sai o texto honesto do código', async () => {
  const m = montar({ passos: [texto('Pronto, criei o lembrete!')] });
  const r = await m.pedir('me lembra de ligar para o contador amanhã às 9h');
  assert.equal(r.texto, L.TEXTO_NAO_FIZ);
  assert.equal(m.modelo.chamadas.length, 2, 'nunca em laço');
  assert.equal(m.noDisco().length, 0);
});
await test('a conferência: se o que foi gravado não aparece no arquivo, não é sucesso (e não se repete às cegas)', async () => {
  const s = createReminderStore({ file: path.join(tmp, 'some.json'), now: () => AGORA.getTime() });
  const m = montar({ passos: [usa(chamada('yui_lembretes_criar', CRIAR)), texto('Criei o lembrete.')], leitura: { ...s, conferir: () => null } });
  const r = await m.pedir('me lembra de ligar para o contador amanhã às 9h');
  assert.deepEqual(m.executadas.map((e) => [e.decisao, e.repetivel]), [['erro', false]]);
  assert.match(resultados(m.modelo.chamadas[1].messages)[0], /não consegui confirmar/);
  assert.equal(L.afirmaTerFeito(r.texto), false);
});
await test('a MESMA escrita repetida pelo modelo roda uma vez só; e o mesmo lembrete, na mesma hora, nunca é criado duas vezes', async () => {
  const m = montar({ passos: [usa(chamada('yui_lembretes_criar', CRIAR), chamada('yui_lembretes_criar', { quando: CRIAR.quando, texto: CRIAR.texto }, 'b')), usa(chamada('yui_lembretes_criar', CRIAR)), texto('Criei o lembrete.')] });
  await m.pedir('me lembra de ligar para o contador amanhã às 9h');
  assert.equal(m.executadas.length, 1);
  assert.equal(m.noDisco().length, 1);
  assert.match(resultados(m.modelo.chamadas[2].messages).at(-1), /JÁ foi feito/);
  // outro turno, o mesmo pedido (um turno refeito depois de um reinício): a ferramenta reconhece o que já existe
  const de2 = montar({ passos: [usa(chamada('yui_lembretes_criar', CRIAR)), texto('Esse lembrete já existe.')] });
  de2.store.add({ text: CRIAR.texto, at: m.noDisco()[0].at });
  await de2.pedir('me lembra de ligar para o contador amanhã às 9h');
  assert.equal(de2.noDisco().length, 1);
});
await test('leitura que falha uma vez é repetida; pedido errado ("lembrete não encontrado") não é', async () => {
  let n = 0;
  const m = montar({ passos: [usa(chamada('yui_agenda_ler', { periodo: 'amanha' })), texto('Amanhã você tem reunião às 9h.')], agendaLer: async () => { n += 1; if (n === 1) throw new Error('rede'); return '• 09:00: Reunião'; } });
  const r = await m.pedir('o que eu tenho na agenda amanhã?');
  assert.equal(n, 2);
  assert.equal(r.texto, 'Amanhã você tem reunião às 9h.');
  const x = montar({ passos: [usa(chamada('yui_lembretes_apagar', { id: 99 })), texto('Não achei esse lembrete.')] });
  await x.pedir('apaga o lembrete 99');
  assert.deepEqual(x.executadas.map((e) => [e.decisao, e.repetivel]), [['erro', false]]);
});
await test('as ferramentas do computador, do laboratório e fora da lista NUNCA são oferecidas, nem rodam se o modelo inventar', async () => {
  const env = { ...ENV_G, YUI_LAB: 'ativo', YUI_DESKTOP_IMAGEM: 'ativo' };
  const m = montar({ env, passos: [usa(chamada('yui_lab_editar', { projeto: 'x' }), chamada('yui_pesquisa_web', { consulta: 'x' }, 'b')), texto('Isso é pelo Yui Desktop.')] });
  await m.pedir('edita o arquivo da lista de tarefas');
  const oferecidas = m.modelo.chamadas[0].tools.map((t) => t.function.name);
  assert.ok(oferecidas.length >= 5);
  for (const n of oferecidas) assert.ok(L.FERRAMENTAS_DA_DM.includes(n), n);
  assert.ok(!L.FERRAMENTAS_DA_DM.some((n) => /lab|pesquisa|imagem|comando|arquivo|projeto/.test(n)));
  assert.deepEqual(m.executadas.map((e) => e.decisao), ['desconhecida', 'desconhecida']);
});
await test('APROVAÇÃO: escrever no Google pede o "sim" na DM; aprovado, a Yui executa UMA vez sozinha, confere e avisa', async () => {
  const m = montar({ passos: [usa(chamada('yui_google_agenda_criar', { titulo: 'Dentista', inicio: '2026-12-11 10:00' })), texto('Pronto, marquei na agenda!')] });
  const r = await m.pedir('põe dentista na agenda amanhã às 10h');
  assert.equal(m.noGoogle.length, 0, 'nada antes do sim');
  assert.match(r.texto, /Preciso da sua aprovação: responda "sim Q001"\. Nada foi feito ainda\./);
  assert.ok(await ate(() => m.avisos.length === 1));
  assert.match(m.avisos[0], /^Yui quer CRIAR NA AGENDA DO GOOGLE o evento "Dentista"/);
  const dm = m.aprov.responder({ texto: 'sim Q001', canal: 'discord_dm', ehDono: true });
  assert.equal(dm.decisao, 'aprovada');
  assert.match(dm.text, /Vou fazer agora/);
  assert.ok(await ate(() => m.avisos.length === 2));
  assert.equal(m.noGoogle.length, 1);
  assert.match(m.avisos[1], /^Pronto, e conferi\. Feito no Google/);
  // uso único: o mesmo código não vale de novo
  assert.equal(m.aprov.responder({ texto: 'sim Q001', canal: 'discord_dm', ehDono: true }).handled, false);
  assert.equal(m.noGoogle.length, 1);
});
await test('APROVAÇÃO negada: nada roda; e um pedido que não nasceu aqui continua com o texto do Desktop', async () => {
  const m = montar({ passos: [usa(chamada('yui_google_tarefas_criar', { titulo: 'Pagar boleto' })), texto('Preciso da sua aprovação.')] });
  await m.pedir('cria uma tarefa para pagar o boleto');
  const dm = m.aprov.responder({ texto: 'não Q001', canal: 'discord_dm', ehDono: true });
  assert.equal(dm.text, 'Negado (Q001). Não vou fazer isso.');
  const t = m.aprov.abrir({ ctx: CTX, toolId: 'desktop.edit', riskClass: 3, toolVersion: '1', ferramenta: 'Edit', parametros: { a: 1 }, cwd: 'D:/x', sessao: 's', alvo: 'D:/x/a.js' });
  assert.match(m.aprov.responder({ texto: `sim ${t.codigo}`, canal: 'discord_dm', ehDono: true }).text, /O Desktop pode fazer isso UMA vez/);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(m.noGoogle.length, 0);
});
await test('Google que não confirma a gravação: a Yui não diz que fez e NUNCA repete sozinha', async () => {
  for (const google of [() => ({ ok: true, verificado: false, motivo: 'nao-verificado' }), () => ({ ok: false, motivo: 'rede' }), () => { throw new Error('caiu'); }]) {
    const m = montar({ google, passos: [usa(chamada('yui_google_agenda_criar', { titulo: 'Dentista', inicio: '2026-12-11 10:00' })), texto('Preciso da sua aprovação.')] });
    await m.pedir('põe dentista na agenda amanhã às 10h');
    m.aprov.responder({ texto: 'sim Q001', canal: 'discord_dm', ehDono: true });
    assert.ok(await ate(() => m.avisos.length === 2));
    assert.match(m.avisos[1], /não consegui criar o evento na agenda/);
    assert.equal(m.noGoogle.length, 1);
  }
});
await test('sem o Desktop ligado (ninguém responderia ao "sim CÓDIGO"), as que pedem aprovação nem são oferecidas', async () => {
  const m = montar({ env: { ...ENV_G, YUI_DESKTOP: 'off' }, passos: [texto('ok')] });
  await m.pedir('põe dentista na agenda');
  assert.ok(!m.modelo.chamadas[0].tools.some((t) => t.function.name.startsWith('yui_google')));
});
await test('a IA caiu ANTES de qualquer efeito: null (a conversa de sempre responde); caiu DEPOIS: o código conta o que foi feito', async () => {
  const antes = montar({ passos: [new Error('IA fora')] });
  assert.equal(await antes.pedir('me lembra amanhã às 9h'), null);
  const leu = montar({ passos: [usa(chamada('yui_agenda_ler', { periodo: 'hoje' })), new Error('IA fora')] });
  assert.equal(await leu.pedir('o que tenho na agenda hoje?'), null, 'só leu: nada a contar');
  const depois = montar({ passos: [usa(chamada('yui_lembretes_criar', CRIAR)), new Error('IA fora')] });
  const r = await depois.pedir('me lembra de ligar para o contador amanhã às 9h');
  assert.match(r.texto, /^Lembrete criado: #1 ligar para o contador/);
  assert.equal(depois.noDisco().length, 1);
});
await test('a chamada yui_* escrita como JSON no texto vale; a ferramenta do Discord volta para o bot no formato de sempre', async () => {
  const m = montar({ passos: [texto('```json\n{"thought":"x","tool":"yui_lembretes_criar","args":{"texto":"ligar para o contador","quando":"amanhã às 9h"}}\n```'), texto('Criei o lembrete.')] });
  await m.pedir('me lembra amanhã às 9h');
  assert.equal(m.noDisco().length, 1);
  const d = montar({ passos: [usa(chamada('search_web', { query: 'evento de hoje' }))] });
  const r = await d.pedir('pesquisa os eventos de hoje');
  assert.deepEqual(JSON.parse(r.texto), { thought: 'pedido do dono', tool: 'search_web', args: { query: 'evento de hoje' } });
  assert.equal(r.usouFerramenta, false);
  // JSON de ferramenta do Discord no texto passa intacto
  const j = montar({ passos: [texto('{"thought":"x","tool":"generate_image","args":{"prompt":"a cat"}}')] });
  assert.equal((await j.pedir('cria uma imagem da agenda')).texto, '{"thought":"x","tool":"generate_image","args":{"prompt":"a cat"}}');
  // o pedido duplo (um lembrete e uma imagem): o lembrete foi feito e o dono fica sabendo do que faltou; nunca sai um JSON solto no meio do texto
  for (const segunda of [texto('{"thought":"criei o lembrete","tool":"generate_image","args":{"prompt":"a cat"}}'), usa(chamada('generate_image', { prompt: 'a cat' }))]) {
    const dois = montar({ passos: [usa(chamada('yui_lembretes_criar', CRIAR)), segunda] });
    const rd = await dois.pedir('me lembra amanhã às 9h e cria uma imagem de gato');
    assert.match(rd.texto, /^Lembrete criado: #1[^]*O resto do pedido ficou faltando/);
    assert.ok(!rd.texto.includes('{'));
  }
});
await test('continuação curta logo depois de usar ferramenta entra no laço com a troca anterior; outra pessoa não herda', async () => {
  const m = montar({ passos: [usa(chamada('yui_lembretes_criar', CRIAR)), texto('Criei o lembrete.'), texto('Ok.')] });
  assert.equal(await m.laco.atende(DONO, 'e muda pra dez'), false);
  await m.pedir('me lembra de ligar para o contador amanhã às 9h');
  assert.equal(await m.laco.atende(DONO, 'e muda pra dez'), true);
  assert.equal(await m.laco.atende(MEMBRO, 'e muda pra dez'), false);
  assert.equal(await m.laco.atende(DONO, 'x'.repeat(401)), false);
  // um pedido claro da agenda chega às ferramentas mesmo sem o dia nem a palavra "evento"; a partida de um jogo, não
  for (const [t, v] of [['cancela o dentista', true], ['não vou mais no dentista', true], ['cancela a partida', false], ['muda o tom desse texto', false]]) assert.equal(await m.laco.atende(MEMBRO, t), v, t);
  await m.pedir('e muda pra dez');
  assert.deepEqual(m.modelo.chamadas.at(-1).messages.slice(1, 3).map((x) => x.content), ['me lembra de ligar para o contador amanhã às 9h', 'Criei o lembrete.']);
});
await test('a auditoria leva só o nome, a decisão e os números (nunca os argumentos nem o resultado)', async () => {
  const linhas = [];
  const modelo = modeloFalso([usa(chamada('yui_lembretes_criar', { texto: 'segredo do dono', quando: 'amanhã às 9h' })), texto('ok')]);
  const servidor = { listar: () => [{ type: 'function', function: { name: 'yui_lembretes_criar', parameters: {} } }], escreve: () => true, executar: async () => ({ conteudo: 'Lembrete criado: segredo do dono', decisao: 'allow', executou: true }) };
  const laco = L.criarLacoDaDm({ env: ENV_G, logger: QUIETO, audit: (e, c, d) => linhas.push([e, d]), servidor, modelo, esperar: async () => {}, agoraTexto: () => '' });
  await laco.responder({ ctx: CTX, system: 's', history: [], prompt: 'p', fala: 'me lembra' });
  assert.equal(linhas.length, 1);
  assert.equal(linhas[0][0], 'dm.ferramenta');
  assert.ok(!JSON.stringify(linhas).includes('segredo'));
});

await test('o prompt do laço manda contar só o que a ferramenta devolveu e nunca chutar a causa', async () => {
  const modelo = modeloFalso([texto('ok')]);
  const servidor = { listar: () => [{ type: 'function', function: { name: 'yui_lembretes_criar', parameters: {} } }], escreve: () => true, executar: async () => ({ conteudo: 'x', decisao: 'ok' }) };
  const laco = L.criarLacoDaDm({ env: ENV_G, logger: QUIETO, audit: () => {}, servidor, modelo, esperar: async () => {}, agoraTexto: () => '' });
  await laco.responder({ ctx: CTX, system: 's', history: [], prompt: 'p', fala: 'me lembra' });
  const sistema = modelo.chamadas[0].messages[0].content;
  assert.ok(sistema.includes('Conte só o que a ferramenta devolveu'));
  assert.ok(sistema.includes('nunca chute a causa'));
});

// ── YUI_APROVACAO_LEVE: o pedido direto só vale ANTES de qualquer leitura no mesmo pedido ──
const LEVE_ATIVO = { ...ENV_G, YUI_APROVACAO_LEVE: 'ativo' };
const EVENTO = { titulo: 'Dentista', inicio: '2026-12-11 10:00' };
await test('APROVAÇÃO LEVE (ativo): criar no Google como PRIMEIRA ferramenta roda sem código, confere e responde; sem pedido de aprovação', async () => {
  const m = montar({ env: LEVE_ATIVO, passos: [usa(chamada('yui_google_agenda_criar', EVENTO)), texto('Pronto, marquei na agenda!')] });
  const r = await m.pedir('põe dentista na agenda amanhã às 10h');
  assert.equal(m.noGoogle.length, 1, 'rodou sem o "sim"');
  assert.equal(m.avisos.length, 0, 'nenhum aviso de aprovação na DM');
  assert.doesNotMatch(r.texto, /sim Q\d+/);
  assert.equal(r.registros[0].ok, true);
});
await test('APROVAÇÃO LEVE (ativo): ler a agenda e DEPOIS criar no mesmo pedido volta a pedir o código (a leitura pode trazer texto de fora)', async () => {
  const m = montar({ env: LEVE_ATIVO, passos: [usa(chamada('yui_agenda_ler', { periodo: 'semana' })), usa(chamada('yui_google_agenda_criar', EVENTO)), texto('Pronto, marquei na agenda!')] });
  const r = await m.pedir('olha minha agenda e põe dentista amanhã às 10h');
  assert.equal(m.noGoogle.length, 0, 'nada foi criado antes do sim');
  assert.match(r.texto, /Preciso da sua aprovação: responda "sim Q001"/);
  assert.ok(await ate(() => m.avisos.length === 1));
});
await test('APROVAÇÃO LEVE (ativo): criar primeiro e ler depois não muda o que já foi feito; um segundo Google depois da leitura pede o código', async () => {
  const m = montar({ env: LEVE_ATIVO, passos: [usa(chamada('yui_google_tarefas_criar', { titulo: 'Pagar boleto' })), usa(chamada('yui_agenda_ler', { periodo: 'hoje' })), usa(chamada('yui_google_agenda_criar', EVENTO)), texto('ok')] });
  await m.pedir('cria a tarefa, vê a agenda e marca o dentista');
  assert.equal(m.noGoogle.length, 1, 'só a primeira (antes da leitura) rodou');
  assert.equal(m.noGoogle[0].id, 'google.tarefas.criar');
  assert.ok(await ate(() => m.avisos.length === 1));
});
await test('APROVAÇÃO LEVE (off, ausente ou valor estranho): SEMPRE pede o código, até como primeira ferramenta', async () => {
  for (const env of [ENV_G, { ...ENV_G, YUI_APROVACAO_LEVE: 'off' }, { ...ENV_G, YUI_APROVACAO_LEVE: 'sim' }]) {
    const m = montar({ env, passos: [usa(chamada('yui_google_agenda_criar', EVENTO)), texto('Pronto, marquei na agenda!')] });
    const r = await m.pedir('põe dentista na agenda amanhã às 10h');
    assert.equal(m.noGoogle.length, 0);
    assert.match(r.texto, /responda "sim Q001"/);
  }
});

console.log('C. No cérebro');
let seq = 900000000000000000n;
const turno = ({ user = DONO, guild = null, texto: t, call = {}, options = {} }) => ({
  turn: { id: String(++seq), at: Date.now() - 1000 },
  ctx: { platform: 'discord', userId: user, guildId: guild, channelId: DM, isDM: !guild, isBlocked: false },
  call: { entry: 'fila', type: 'mention', mentionsBot: true, hasBotName: false, repliesToBot: false, thirdParty: false, voice: false, voiceInteraction: false, voiceItem: false, chatter: false, contextOptIn: false, ...call },
  ownText: t, memoryQuery: t, channel: { serverPrompt: null, channelSettings: null, radioBlock: '', toolsActive: ['search_web', 'check_steam'], toolsDisabled: [], maxTokens: {} },
  step: 1, prompt: `user: "${t}"`, options: { main: true, persona: false, memory: false, pedidoDireto: true, ...options },
});
function cerebro({ ligado = true, responder, ia } = {}) {
  const fake = createFakeAiBackend();
  const chamadasIa = [];
  const pedidos = [];
  const ai = { listBackends: () => [{ name: 'falsa', active: true }], async chat(a) { chamadasIa.push(a); return ia ? ia(a) : fake.chat(a); } };
  const laco = { elegivel: L.elegivel, atende: (u, f) => L.pareceTarefa(f), contadores: () => ({ pedidos: pedidos.length }), async responder(p) { pedidos.push(p); return responder ? responder(p) : { texto: 'resposta do laço', usouFerramenta: true, registros: [] }; } };
  const gravados = [];
  const brain = conversa.createChatBrain({ ai, logger: QUIETO, env: { ...process.env, YUI_CONTEXT_ENABLED: 'true', YUI_CONTEXT_SCOPE: 'all', ...(ligado ? { YUI_LACO_DM: 'on' } : {}) }, memoryBlock: () => '', lacoDaDm: laco,
    context: { enabled: () => true, init: async () => {}, read: () => [], lastAt: () => null, recordOnce: (target, payload) => { gravados.push(payload); return { recorded: true }; } } });
  return { brain, pedidos, chamadasIa, gravados };
}
const META = { role: 'bot' };
const PEDIDO = 'põe dentista na agenda sexta às 10h';
await test('chave DESLIGADA (padrão): o laço nunca é chamado e a resposta é a de sempre', async () => {
  const off = cerebro({ ligado: false });
  const r = await off.brain.turn(turno({ texto: PEDIDO }), META);
  assert.equal(off.pedidos.length, 0);
  assert.equal(off.chamadasIa.length, 1);
  assert.match(r.text, /IA-FALSA/);
});
await test('ligada: o pedido do dono na DM vai ao laço (com o prompt e as ferramentas do canal) e a IA da conversa não é chamada', async () => {
  const c = cerebro();
  const r = await c.brain.turn(turno({ texto: PEDIDO }), META);
  assert.equal(r.text, 'resposta do laço');
  assert.equal(r.failed, false);
  assert.equal(c.chamadasIa.length, 0);
  assert.equal(c.pedidos[0].fala, PEDIDO);
  assert.equal(c.pedidos[0].ferramentasDoBot.includes('check_steam'), true);
});
await test('ligada: conversa comum segue igual; membro, servidor, voz, terceiros, encaminhada e anexo nunca entram', async () => {
  const c = cerebro();
  await c.brain.turn(turno({ texto: 'oi, tudo bem?' }), META);
  await c.brain.turn(turno({ texto: PEDIDO, user: MEMBRO }), META);
  await c.brain.turn(turno({ texto: PEDIDO, guild: GUILD }), META);
  await c.brain.turn(turno({ texto: PEDIDO, call: { voice: true, voiceItem: true }, options: { noTools: true } }), META);
  await c.brain.turn(turno({ texto: PEDIDO, call: { thirdParty: true } }), META);
  await c.brain.turn(turno({ texto: PEDIDO, options: { pedidoDireto: false } }), META);
  await c.brain.turn(turno({ texto: PEDIDO, options: { attachment: true } }), META);
  await c.brain.turn(turno({ texto: PEDIDO, options: { noTools: true } }), META);
  assert.equal(c.pedidos.length, 0);
  assert.equal(c.chamadasIa.length, 8);
});
await test('o laço que desiste (null) devolve a vez à conversa de sempre, uma vez só', async () => {
  const c = cerebro({ responder: async () => null, ia: async () => 'Criei o evento na sua agenda.' });
  const r = await c.brain.turn(turno({ texto: PEDIDO }), META);
  assert.equal(c.pedidos.length, 1, 'não insiste no mesmo passo');
  assert.equal(c.chamadasIa.length, 1);
  assert.ok(r.text.endsWith(L.NOTA_NADA_MUDOU), 'a conversa afirmou sem ter feito: o aviso vai junto');
});
await test('a conversa comum que diz "criei o lembrete" sem ferramenta: o pedido ganha a vez do laço', async () => {
  const c = cerebro({ ia: async () => 'Criei o lembrete pra você!', responder: async () => ({ texto: 'Lembrete criado de verdade.', usouFerramenta: true, registros: [] }) });
  const r = await c.brain.turn(turno({ texto: 'não posso esquecer do contador' }), META);
  assert.equal(c.pedidos.length, 1);
  assert.equal(r.text, 'Lembrete criado de verdade.');
  // a chamada de ferramenta do Discord (JSON) nunca é lida como afirmação
  const j = cerebro({ ia: async () => '{"thought":"criei o lembrete","tool":"check_steam","args":{"game":"x"}}' });
  await j.brain.turn(turno({ texto: 'não posso esquecer do contador' }), META);
  assert.equal(j.pedidos.length, 0);
});
await test('o que saiu de ferramenta não entra no contexto por horas (dado pessoal lido agora); sem ferramenta, entra como sempre', async () => {
  const c = cerebro();
  const t = turno({ texto: PEDIDO });
  await c.brain.turn(t, META);
  await c.brain.commit({ ...t, contextLine: 'resposta do laço', history: [] }, META);
  assert.equal(c.gravados.length, 0);
  const s = cerebro({ responder: async () => ({ texto: 'para quando?', usouFerramenta: false, registros: [] }) });
  const t2 = turno({ texto: PEDIDO });
  await s.brain.turn(t2, META);
  await s.brain.commit({ ...t2, contextLine: 'para quando?', history: [] }, META);
  assert.equal(s.gravados.length, 1);
});

console.log('D. O arquivo de lembretes');
await test('gravação que falha não deixa rastro: criar, apagar e adiar voltam ao que estava', async () => {
  const arquivo = path.join(tmp, 'rollback.json');
  const s = createReminderStore({ file: arquivo, now: () => AGORA.getTime() });
  const at = new Date(AGORA.getTime() + 3_600_000);
  const a = s.add({ text: 'um', at });
  await comDiscoRuim(arquivo, 1, async () => assert.throws(() => s.add({ text: 'dois', at }), /EBUSY/));
  assert.deepEqual(s.list().map((r) => r.text), ['um']);
  await comDiscoRuim(arquivo, 1, async () => assert.throws(() => s.remove(a.id), /EBUSY/));
  assert.equal(s.get(a.id)?.text, 'um');
  await comDiscoRuim(arquivo, 1, async () => assert.throws(() => s.reschedule(a.id, new Date(AGORA.getTime() + 7_200_000)), /EBUSY/));
  assert.equal(s.get(a.id).at, at.toISOString());
  assert.equal(s.conferir(a.id).at, at.toISOString());
  assert.equal(s.add({ text: 'três', at }).id > a.id, true, 'depois da falha, gravar volta a funcionar');
  assert.equal(s.remove(a.id), true);
  assert.equal(s.conferir(a.id), null);
});
await test('conferir lê o DISCO, não a memória; arquivo ilegível lança (não dá para afirmar nada)', () => {
  const arquivo = path.join(tmp, 'conferir.json');
  const s = createReminderStore({ file: arquivo, now: () => AGORA.getTime() });
  const r = s.add({ text: 'um', at: new Date(AGORA.getTime() + 3_600_000) });
  fs.writeFileSync(arquivo, JSON.stringify({ nextId: 9, items: [] }));
  assert.equal(s.get(r.id)?.text, 'um');
  assert.equal(s.conferir(r.id), null);
  fs.writeFileSync(arquivo, '{quebrado');
  assert.throws(() => s.conferir(r.id));
});
await test('nenhuma rede foi tentada', () => { assert.equal(redeTentada, 0); });

console.log(`\n${passed} testes OK${falhas.length ? `, ${falhas.length} falha(s): ${falhas.join(' | ')}` : ''}`);
try { process.chdir(raiz); fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* o Windows pode segurar o arquivo */ }
process.exit(falhas.length ? 1 : 0);
