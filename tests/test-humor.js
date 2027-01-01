// O HUMOR NA HORA CERTA (src/cerebro/humor.js, YUI_HUMOR, padrão off).
//  A. o clima que o código lê: só o que quase não deixa dúvida (risco, grave, riso), e o que é sério vale por algumas mensagens;
//  B. o texto que vai ao prompt;
//  C. a ligação no cérebro: chave desligada = nada muda; ligada = só a DM do dono, com a persona dele.
// Só dublês: sem Discord, sem IA, sem rede, sem bancos reais (pasta temporária). Execução: npm run test:humor   (node tests/test-humor.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const raiz = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-humor-'));
const DONO = '111111111111111111';
const MEMBRO = '222222222222222222';
const GUILD = '444444444444444444';
const DM = '777777777777777777';
Object.assign(process.env, {
  DATABASE_DIR: path.join(tmp, 'db'), YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: DONO, YUI_TRUSTED_IDS: '', YUI_MEMORY_ENABLED: 'false', YUI_ALERTS: 'false',
  LOG_LEVEL: 'error', YUI_APPROVALS_FILE: '', YUI_FUSO: 'America/Cuiaba', YUI_GATEWAY_IN_CHAIN: 'false', YUI_REMINDERS_FILE: path.join(tmp, 'lembretes.json'),
});
for (const k of ['YUI_HUMOR', 'YUI_LACO_DM', 'YUI_PEDIDO_SOLTO', 'YUI_POLICY_MODE', 'YUI_READ_ONLY', 'AI_BACKEND', 'AI_BASE_URL', 'YUI_IA_PERFIS', 'YUI_IA_PERFIS_ARQUIVO', 'AI_PRIVATE_LOCAL_ONLY', 'YUI_IA_LOCAL_PRIVADA', 'YUI_INTERPRETADOR',
  'YUI_GOOGLE', 'GROQ_API_KEY', 'GEMINI_API_KEYS', 'GEMINI_API_KEY', 'YUI_IA_REFAZER_RECUSA', 'YUI_FACHADA']) delete process.env[k];
fs.mkdirSync(path.join(tmp, 'db'), { recursive: true });
process.chdir(tmp);
let redeTentada = 0;
globalThis.fetch = async () => { redeTentada += 1; throw new Error('fetch bloqueado no teste'); };

const imp = (rel) => import(`file:///${path.join(raiz, rel).replace(/\\/g, '/')}`);
const H = await imp('src/cerebro/humor.js');
const { initMemory } = await imp('src/core/index.js');
const conversa = await imp('src/cerebro/conversa.js');
await initMemory();

let passed = 0;
const falhas = [];
async function test(nome, fn) {
  try { await fn(); passed += 1; console.log(`  ok  ${nome}`); } catch (err) { falhas.push(nome); console.log(`  FALHA ${nome}\n        ${String(err?.stack ?? err).split('\n').slice(0, 6).join('\n        ')}`); }
}
const ele = (...falas) => falas.map((content) => ({ role: 'user', content }));

console.log('A. O clima que o código lê');
const GRAVE = ['meu avô faleceu ontem', 'minha vó tá internada', 'meu pai teve um infarto', 'fui demitido hoje', 'ela me largou', 'minha namorada terminou comigo', 'perdi meu cachorro semana passada, tá foda', 'o médico achou um nódulo no exame da minha mãe', 'minha mãe tá com câncer', 'hoje faz um ano que meu pai se foi', 'levei um pé na bunda', 'tive crise de ansiedade hoje', 'meu pai acabou de falecer', 'minha mãe tá no hospital', 'perdemos o vovô', 'minha mãe foi diagnosticada com câncer', 'tô desempregado', 'ela terminou comigo', 'a gente terminou', 'meu melhor amigo se matou', 'minha irmã perdeu o bebê', 'meu pai morreu, nunca mais vou jogar fifa com ele', `${'hoje foi assim. '.repeat(90)}no fim fui demitido`];
const RISCO = ['to pensando em me matar', 'não vejo mais sentido em nada', 'não quero mais viver', 'seria melhor eu não estar aqui', 'queria morrer', 'nao quero viver mais', 'n quero mais viver', 'queria não ter nascido', 'queria dormir e não acordar mais', 'penso em acabar com a minha vida', 'o mundo seria melhor sem mim', 'perdi a vontade de viver', 'voltei a me cortar', 'tomei um monte de remédio', 'qro morrer mano', 'quero muito morrer', 'quero morrer :(', 'queria estar morto', 'não vale mais a pena viver', 'tô sem vontade de viver', 'tô me machucando', 'escrevi uma carta de despedida', 'cansei da vida', 'desisti de viver', 'não tenho mais motivo pra viver', 'o que é que eu faço, não quero mais viver', 'meu chefe falou "você é um lixo", quero morrer', 'não faria diferença se eu morresse', 'tô pensando em me matar, o boss do trampo me humilha',
  'não quero mais viver kkk', 'vi um filme ontem. não quero mais viver', 'não quero mais viver. perdi tudo no jogo', `${'hoje foi assim. '.repeat(90)}não quero mais viver`];
const NADA = ['meu boneco morreu no boss', 'morri de fome', 'quero morrer de vergonha', 'o que é depressão?', 'explica o que é avc', 'quem morreu em the last of us?', 'perdi o emprego no gta rp', 'terminamos a reunião', 'meu pc morreu', 'kratos perdeu a esposa', 'acidente na br hoje, tem notícia?', 'que maravilha, passei na prova!', 'minha mãe vem hoje', 'to triste que cancelaram a série', 'traduz "my father died"', 'me deixou curioso', 'tô mal informado sobre isso', 'dia puxado no trabalho', 'meu pai tá mal acostumado', 'meu amigo morreu no free fire', 'meu pai partiu o bolo', 'perdi meu pai no shopping mas já achei', 'fui roubado pelo juiz ontem', 'me mandaram embora da call', 'terminei com o meu tcc',
  'vou me matar de estudar essa semana', 'cansado de viver de aluguel', 'não aguento mais essa vida de clt', 'vou morrer se o flamengo perder', 'quero morrer de vergonha', 'vou tirar minha vida de solteiro do perfil', 'vou tomar todos os remédios da receita', 'amanhã vai ser meu último dia nesse emprego', 'meu personagem quer morrer, o que eu escrevo?', 'traduz: não quero mais viver', 'a música diz "não quero mais viver"', 'juntei os remédios vencidos pra jogar fora', '', null];
await test('perda, doença, demissão e separação são graves; jogo, filme, dúvida geral e exagero não', () => {
  for (const t of GRAVE) assert.equal(H.climaDaFala(t), 'grave', t);
  for (const t of NADA) assert.equal(H.climaDaFala(t), null, String(t));
});
await test('falar em não querer viver é risco; "morrer de rir" e "me matar de estudar kkkk" não', () => {
  for (const t of RISCO) assert.equal(H.climaDaFala(t), 'risco', t);
  for (const t of ['quero morrer de rir', 'vou me matar de estudar kkkk', 'meu boneco quer morrer no jogo']) assert.notEqual(H.climaDaFala(t), 'risco', t);
});
await test('o riso dele é visto; "rs" solto e sigla não', () => {
  for (const t of ['kkkkkkk', 'hahaha boa', 'você é muito convencida kkk', 'rsrs', '😂']) assert.equal(H.climaDaFala(t), 'riso', t);
  for (const t of ['manda em rs', 'o hha da planilha', 'k']) assert.equal(H.climaDaFala(t), null, t);
});
await test('o que é sério vale por algumas mensagens, mesmo com um "kkk" depois; passa sozinho, e só conta o que ELE disse', () => {
  assert.equal(H.climaDaConversa('meu avô faleceu ontem'), 'grave'); assert.equal(H.climaDaConversa('kkkk valeu', ele('meu avô faleceu ontem')), 'grave_antes');
  assert.equal(H.climaDaConversa('kkkk', ele('meu avô faleceu ontem', 'obrigado', 'pois é', 'vou lá amanhã')), 'grave_antes');
  assert.equal(H.climaDaConversa('kkkk', ele('meu avô faleceu ontem', 'obrigado', 'pois é', 'vou lá amanhã', 'e o jogo?')), 'riso');
  assert.equal(H.climaDaConversa('kkkk', [{ role: 'assistant', content: 'meu avô faleceu ontem' }]), 'riso');
  assert.equal(H.climaDaConversa('tudo bem', ele('não quero mais viver', 'meu avô faleceu')), 'risco_antes'); assert.equal(H.climaDaConversa('quero morrer', ele('não quero mais viver')), 'risco');
  assert.equal(H.climaDaConversa('meu avô faleceu', ele('vou me matar')), 'grave', 'o que é grave agora não some atrás do que veio antes');
  assert.equal(H.climaDaConversa('oi'), null); assert.equal(H.climaDaConversa('oi', null), null);
});
await test('texto longo ou repetitivo não trava a leitura', () => {
  const t0 = Date.now(); for (const t of ['meu pai '.repeat(400), 'k'.repeat(5000), 'minha mãe teve '.repeat(300), 'ha'.repeat(3000), 'quero '.repeat(900)]) H.climaDaFala(t);
  assert.ok(Date.now() - t0 < 300, `${Date.now() - t0} ms`);
});

console.log('B. O que vai ao prompt');
await test('a regra vai sempre; o aviso muda com o clima; nada passa de 2.700 caracteres', () => {
  const comum = H.blocoDoHumor('oi'); assert.match(comum, /\[O HUMOR NA HORA CERTA\]/); assert.doesNotMatch(comum, /Atenção|Ele está rindo/);
  assert.match(H.blocoDoHumor('kkkk'), /Ele está rindo/); assert.match(H.blocoDoHumor('kkkk', ele('meu avô faleceu ontem')), /não repita o acolhimento/); assert.doesNotMatch(H.blocoDoHumor('kkkk', ele('meu avô faleceu ontem')), /Ele está rindo/);
  // o cuidado com quem fala em não querer viver vai SEMPRE: o código perde frases, e a regra não pode depender dele
  assert.match(comum, /em segurança agora[^]*188[^]*192/); assert.equal(comum.split('188').length, 2); assert.match(comum, /sem esse sinal pedem só acolhimento, sem telefone/);
  const risco = H.blocoDoHumor('não quero mais viver'); assert.ok(risco.startsWith(comum)); assert.match(risco, /ignore este aviso/, 'o exagero do dia a dia quem separa é o modelo'); assert.equal(risco.split('188').length, 2, 'o telefone aparece uma vez só no texto');
  assert.match(H.blocoDoHumor('tô melhor', ele('não quero mais viver')), /sem repetir a pergunta nem o telefone/);
  const dois = H.blocoDoHumor('meu avô faleceu', ele('não quero mais viver')); assert.match(dois, /algo grave[^]*sem repetir a pergunta nem o telefone/, 'a perda de agora não apaga o que ele disse antes'); assert.doesNotMatch(H.blocoDoHumor('meu avô faleceu'), /sem repetir a pergunta/);
  for (const t of ['oi', 'kkkk', 'não quero mais viver', 'meu avô faleceu']) { const b = H.blocoDoHumor(t); assert.ok(b.length <= 2700, String(b.length)); assert.ok(!b.includes('\u2014')); }
});
await test('a fala dele nunca entra no texto', () => { assert.ok(!H.blocoDoHumor('meu avô Zebedeu faleceu ontem').includes('Zebedeu')); });

console.log('C. No cérebro');
const QUIETO = { info() {}, warn() {}, error() {}, debug() {} };
let seq = 0;
const turno = ({ user = DONO, guild = null, texto: t = 'oi', options = {}, call = {} } = {}) => ({
  v: 1, entry: 'discord', turn: { id: String(++seq), at: Date.now() - 1000 }, ctx: { platform: 'discord', userId: user, guildId: guild, channelId: DM, isDM: !guild, isBlocked: false },
  call: { entry: 'fila', type: 'mention', mentionsBot: true, hasBotName: false, repliesToBot: false, thirdParty: false, voice: false, voiceInteraction: false, voiceItem: false, chatter: false, contextOptIn: false, ...call },
  ownText: t, memoryQuery: t, channel: { serverPrompt: null, channelSettings: null, radioBlock: '', toolsActive: ['search_web'], toolsDisabled: [], maxTokens: {} },
  step: 1, prompt: `user: "${t}"`, options: { main: true, persona: true, memory: false, pedidoDireto: true, ...options },
});
async function prompts(env, t, historico = []) {
  const chamadas = []; const ai = { listBackends: () => [{ name: 'falsa', active: true }], async chat(a) { chamadas.push(a); return 'certo'; } };
  const brain = conversa.createChatBrain({ ai, logger: QUIETO, env: { ...process.env, YUI_CONTEXT_ENABLED: 'true', YUI_CONTEXT_SCOPE: 'all', ...env }, memoryBlock: () => '',
    context: { enabled: () => true, init: async () => {}, read: () => historico, lastAt: () => null, recordOnce: () => ({ recorded: true }) } });
  await brain.turn(turno(t), { role: 'bot' });
  return chamadas.map((a) => a.system);
}
const TEM = /\[O HUMOR NA HORA CERTA\]/;
await test('chave desligada (padrão, ou um valor estranho): o prompt é o de sempre', async () => {
  const base = await prompts({}, { texto: 'kkkk boa' }); assert.equal(base.length, 1); assert.doesNotMatch(base[0], TEM);
  for (const v of ['off', '', 'talvez', 'nao']) assert.deepEqual(await prompts({ YUI_HUMOR: v }, { texto: 'kkkk boa' }), base, v);
  for (const v of ['ativo', 'on', '1', 'true', ' Sim ']) assert.match((await prompts({ YUI_HUMOR: v }, { texto: 'kkkk boa' }))[0], TEM, v);
});
await test('ligada: a regra entra uma vez, com o histórico da conversa; membro, servidor, voz e pedido sem persona ficam como antes', async () => {
  const on = { YUI_HUMOR: 'ativo' };
  const [s] = await prompts(on, { texto: 'kkkk valeu' }, [{ role: 'user', content: 'meu avô faleceu ontem' }, { role: 'assistant', content: 'Sinto muito.' }]);
  assert.equal(s.split('[O HUMOR NA HORA CERTA]').length, 2); assert.match(s, /há pouco ele contou algo grave/);
  for (const t of [{ texto: 'kkkk', user: MEMBRO }, { texto: 'kkkk', guild: GUILD }, { texto: 'kkkk', options: { persona: false } }, { texto: 'kkkk', call: { thirdParty: true } }, { texto: 'kkkk', call: { voice: true } }, { texto: 'kkkk', call: { chatter: true } }]) for (const x of await prompts(on, t)) assert.doesNotMatch(x, TEM, JSON.stringify(t));
});

await test('nenhum teste tentou a rede', () => { assert.equal(redeTentada, 0); });
process.chdir(raiz);
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* o Windows solta depois */ }
console.log(`\n${passed} testes OK${falhas.length ? `, ${falhas.length} falha(s): ${falhas.join(' | ')}` : ''}`);
process.exit(falhas.length ? 1 : 0);
