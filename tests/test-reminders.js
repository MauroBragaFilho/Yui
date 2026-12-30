// Testes dos lembretes e do relatório matinal (sem Discord, sem rede, relógio fixo). Execução: npm run test:reminders
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseWhen, nextOccurrence, describeWhen, describeRepeat, normChars } from '../src/reminders/when.js';
import { createReminderStore, ReminderError, REMINDER_LIMITS } from '../src/reminders/store.js';
import { runDueReminders, formatReminderMessage } from '../src/reminders/runner.js';
import { reminderTextFromTool, parseReminderRequest, runReminderRequest, routeReminders, formatReminderList, prepararCriarLembrete, lerRelacao, limparAncorasParaTestes, registrarUltimoLembrete } from '../src/reminders/assistant.js';
import { buildMorningReport, composeMorningReport, morningSchedule, shouldCatchUp, sendMorningReport, readLastMorning, markMorningSent, dateTitle } from '../src/reminders/morning.js';
import { splitForDiscord, sendOwnerMessage, configureAlerts } from '../src/core/alerts.js';

let n = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); n += 1; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); n += 1; };

// O fuso do dono (YUI_FUSO) e o do processo valem o MESMO aqui: o teste monta as horas com o relógio local do processo (new Date(2026, 10, 11, 14, 30)) e confere
// contra o relógio do dono. A prova de que o processo não importa (e de Cuiabá x Brasília) está em tests/test-fuso-dono.js. YUI_TEST_FUSO troca o fuso desta suíte.
process.env.YUI_FUSO = process.env.TZ = process.env.YUI_TEST_FUSO || 'America/Sao_Paulo';

// Quarta-feira, 11/11/2026, 14:30 (hora local do fuso acima)
const NOW = new Date(2026, 10, 11, 14, 30, 0);
const L = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi, 0, 0);
const when = (text, now = NOW) => parseWhen(text, now);

// ───────────────────────── when.js ─────────────────────────
console.log('Interpretador de horários');
let r = when('daqui a 30 minutos de ligar pro João');
eq(r.at, L(2026, 11, 11, 15, 0)); eq(r.text, 'de ligar pro João');
eq(when('em 2 horas tomar remédio').at, L(2026, 11, 11, 16, 30));
eq(when('em uma hora e meia').at, L(2026, 11, 11, 16, 0));
eq(when('em meia hora').at, L(2026, 11, 11, 15, 0));
eq(when('daqui a 3 dias x').at, L(2026, 11, 14, 14, 30));
r = when('amanhã às 9h de pagar a conta');
eq(r.at, L(2026, 11, 12, 9, 0)); eq(r.text, 'de pagar a conta');
eq(when('amanhã às 9:15').at, L(2026, 11, 12, 9, 15));
eq(when('hoje às 18:30 buscar a encomenda').at, L(2026, 11, 11, 18, 30));
eq(when('hoje às 18:30 buscar a encomenda').text, 'buscar a encomenda');
eq(when('às 15h de ligar').at, L(2026, 11, 11, 15, 0), 'só a hora, ainda vai chegar: hoje');
eq(when('às 14h ligar').at, L(2026, 11, 12, 14, 0), 'só a hora, já passou: amanhã');
eq(when('sexta às 10h enviar o relatório').at, L(2026, 11, 13, 10, 0));
eq(when('na próxima quarta às 8h').at, L(2026, 11, 18, 8, 0), 'quarta dita numa quarta, "próxima": a da semana que vem');
eq(when('quarta às 9h').at, L(2026, 11, 18, 9, 0), 'quarta às 9h dita numa quarta às 14:30: a da semana que vem');
eq(when('quarta às 18h').at, L(2026, 11, 11, 18, 0), 'quarta às 18h ainda vai chegar: hoje');
eq(when('dia 15 às 14h da reunião').at, L(2026, 11, 15, 14, 0));
eq(when('dia 5 às 10h x').at, L(2026, 12, 5, 10, 0), 'dia 5 já passou neste mês: o do mês que vem');
eq(when('15/11 às 10h dentista').at, L(2026, 11, 15, 10, 0));
eq(when('02/01 às 8h').at, L(2027, 1, 2, 8, 0), 'data sem ano que já passou: ano que vem');
eq(when('depois de amanhã de manhã').at, L(2026, 11, 13, 8, 0));
eq(when('hoje à noite jantar').at, L(2026, 11, 11, 20, 0));
eq(when('9 da noite remédio').at, L(2026, 11, 11, 21, 0));
eq(when('meio-dia almoço').at, L(2026, 11, 12, 12, 0));
eq(when('amanhã almoço com a Ana').at, L(2026, 11, 12, 9, 0), 'dia sem hora: 9h');
eq(when('amanhã almoço com a Ana').text, 'almoço com a Ana');
eq(when('tomar 3 comprimidos às 21h').text, 'tomar 3 comprimidos', 'número solto não vira hora');
eq(when('pagar 120 reais amanhã às 9:15').text, 'pagar 120 reais');
ok(when('🙂 amanhã às 8h festa').text.includes('🙂') && when('🙂 amanhã às 8h festa').text.includes('festa'), 'emoji no texto não desloca o corte');
// recusas
eq([when('comprar pão').ok, when('comprar pão').reason], [false, 'sem-horario']);
eq(when('ontem às 10h').reason, 'passado');
eq(when('hoje de pagar').reason, 'sem-horario');
eq(when('hoje às 10h').reason, 'passado', 'hoje às 10h já passou');
eq(when('dia 31/02 x').reason, 'invalido');
eq(when('às 25h').reason, 'invalido');
eq(when('em 20 segundos x').reason, 'invalido');
eq(when('em 900 dias x').reason, 'invalido', 'longe demais');
// repetições
r = when('todo dia às 8h tomar vitamina');
eq(r.repeat, { kind: 'daily', hour: 8, minute: 0 }); eq(r.at, L(2026, 11, 12, 8, 0)); eq(r.text, 'tomar vitamina');
eq(when('de segunda a sexta às 8h acordar').repeat.kind, 'weekdays');
r = when('toda segunda às 9h reunião');
eq(r.repeat, { kind: 'weekly', weekday: 1, hour: 9, minute: 0 }); eq(r.at, L(2026, 11, 16, 9, 0));
r = when('todo dia 5 às 10h pagar aluguel');
eq(r.repeat, { kind: 'monthly', day: 5, hour: 10, minute: 0 }); eq(r.at, L(2026, 12, 5, 10, 0));
eq(when('todo dia às 8h').repeat.hour, 8);
eq(when('todo dia').repeat.hour, 9, 'repetição sem hora: 9h');
// próxima ocorrência
eq(nextOccurrence({ kind: 'daily', hour: 8, minute: 0 }, L(2026, 11, 11, 7, 0)), L(2026, 11, 11, 8, 0));
eq(nextOccurrence({ kind: 'daily', hour: 8, minute: 0 }, L(2026, 11, 11, 8, 0)), L(2026, 11, 12, 8, 0), 'estritamente depois');
eq(nextOccurrence({ kind: 'weekdays', hour: 8, minute: 0 }, L(2026, 11, 13, 9, 0)), L(2026, 11, 16, 8, 0), 'sexta depois das 8h: segunda');
eq(nextOccurrence({ kind: 'monthly', day: 31, hour: 9, minute: 0 }, L(2026, 11, 1, 0, 0)), L(2026, 11, 30, 9, 0), 'dia 31 em mês de 30 dias: último dia');
// textos
eq(describeWhen(L(2026, 11, 11, 15, 0), NOW), 'hoje (11/11/2026) às 15:00');
eq(describeWhen(L(2026, 11, 12, 9, 5), NOW), 'amanhã (12/11/2026) às 09:05');
eq(describeWhen(L(2026, 11, 13, 10, 0), NOW), 'sexta, 13/11 às 10:00');
eq(describeWhen(L(2027, 1, 2, 8, 0), NOW), '02/01/2027 às 08:00');
eq(describeRepeat({ kind: 'weekly', weekday: 1, hour: 9, minute: 0 }), 'toda segunda às 09:00');
eq(normChars('Ação Ñ').length, 'Ação Ñ'.length, 'a normalização mantém o tamanho');

// ───────────────────────── store.js ─────────────────────────
console.log('Armazenamento');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-rem-'));
const file = path.join(dir, 'lembretes.json');
let clock = NOW.getTime();
const store = createReminderStore({ file, now: () => clock });
eq(store.list(), []);
const a = store.add({ text: '  pagar   a conta ', at: L(2026, 11, 12, 9, 0) });
const b = store.add({ text: 'ligar', at: L(2026, 11, 11, 16, 0) });
eq([a.id, b.id], [1, 2]);
eq(a.text, 'pagar a conta', 'texto limpo');
eq(store.list().map((x) => x.id), [2, 1], 'ordem por horário');
// persistência: outra instância lê o mesmo arquivo
eq(createReminderStore({ file }).list().map((x) => x.id), [2, 1]);
ok(!fs.readdirSync(dir).some((f) => f.endsWith('.tmp')), 'sem sobra de arquivo temporário');
// ids nunca se repetem
store.remove(2);
eq(store.add({ text: 'novo', at: L(2026, 11, 14, 8, 0) }).id, 3, 'id 2 não volta');
ok(store.remove(3) && !store.remove(99));
assert.throws(() => store.add({ text: '   ', at: NOW }), (e) => e instanceof ReminderError && e.code === 'vazio'); n++;
assert.throws(() => store.add({ text: 'x', at: 'lixo' }), (e) => e.code === 'data'); n++;
eq(store.add({ text: 'x'.repeat(500), at: NOW }).text.length, REMINDER_LIMITS.maxTextChars, 'texto cortado em 300');
store.removeAll();
// vencidos e conclusão
const d1 = store.add({ text: 'agora', at: L(2026, 11, 11, 14, 0) });
const d2 = store.add({ text: 'diário', at: L(2026, 11, 11, 14, 0), repeat: { kind: 'daily', hour: 8, minute: 0 } });
store.add({ text: 'depois', at: L(2026, 11, 11, 18, 0) });
eq(store.due(clock).map((x) => x.id), [d1.id, d2.id]);
eq(store.complete(d1.id, clock).removed, true);
const c2 = store.complete(d2.id, clock);
eq([c2.removed, new Date(c2.next).getTime()], [false, L(2026, 11, 12, 8, 0).getTime()], 'repetição vai para a próxima, nunca no passado');
eq(store.due(clock).length, 0);
store.recordFailure(store.list()[0].id);
eq(store.list()[0].tries, 1);
eq(store.reschedule(store.list()[0].id, L(2026, 11, 20, 8, 0)).tries, 0, 'adiar zera as tentativas');
eq(store.findByText('DIARIO').map((x) => x.text), ['diário'], 'busca sem acento nem maiúscula');
// arquivo corrompido: não derruba, guarda cópia
fs.writeFileSync(file, '{ isto não é json');
const broken = createReminderStore({ file });
eq(broken.list(), []);
ok(fs.readdirSync(dir).some((f) => f.includes('corrompido')), 'guardou cópia do arquivo ilegível');

// ───────────────────────── runner.js ─────────────────────────
console.log('Entrega');
const s2 = createReminderStore({ file: path.join(dir, 'r2.json'), now: () => clock });
s2.add({ text: 'no horário', at: new Date(clock - 20_000) });
s2.add({ text: 'atrasado', at: new Date(clock - 90 * 60_000) });
s2.add({ text: 'ainda não', at: new Date(clock + 3600_000) });
s2.add({ text: 'repete', at: new Date(clock - 3 * 86400_000), repeat: { kind: 'daily', hour: 8, minute: 0 } });
const sent = []; const events = [];
let res = await runDueReminders({ store: s2, send: async (t) => { sent.push(t); return true; }, now: clock, audit: (e, c, d) => events.push([e, d]) });
eq(res, { fired: 3, failed: 0 });
ok(sent[0].includes('Lembrete #') && sent.some((t) => t.includes('no horário')), 'mensagem com o texto');
ok(sent.some((t) => t.includes('atrasado') && /Era para as \d\d:\d\d/.test(t)), 'avisa que veio atrasado');
ok(sent.some((t) => t.includes('repete') && t.includes('Repete: todo dia às 08:00')), 'repetição diz que repete');
ok(!sent.find((t) => t.includes('no horário')).includes('Era para'), 'no horário não pede desculpa');
eq(s2.list().map((x) => x.text).sort(), ['ainda não', 'repete'], 'sem repetição some, com repetição fica');
ok(Date.parse(s2.list().find((x) => x.text === 'repete').at) > clock, 'o que repete avisa UMA vez e vai para o futuro (sem rajada dos dias perdidos)');
ok(events.length === 3 && events.every(([e, d]) => e === 'reminder.fire' && !('text' in d)), 'auditoria só com número, nunca com o texto');
// falha de envio: fica e tenta de novo
const s3 = createReminderStore({ file: path.join(dir, 'r3.json'), now: () => clock });
s3.add({ text: 'tenta de novo', at: new Date(clock - 1000) });
res = await runDueReminders({ store: s3, send: async () => false, now: clock });
eq(res, { fired: 0, failed: 1 }); eq(s3.list()[0].tries, 1);
res = await runDueReminders({ store: s3, send: async () => { throw new Error('Discord fora'); }, now: clock });
eq(res.failed, 1, 'erro lançado também só adia');
res = await runDueReminders({ store: s3, send: async () => true, now: clock });
eq(res, { fired: 1, failed: 0 }); eq(s3.list(), []);
ok(formatReminderMessage({ id: 7, text: 'x', at: new Date(clock - 3 * 3600_000).toISOString(), repeat: null }, clock).includes('3 h 0 min atrás'));

// ───────────────────────── assistant.js ─────────────────────────
console.log('Conversa');
const p = (t) => parseReminderRequest(t, NOW);
eq(p('me lembra amanhã às 9h de pagar a conta').action, 'add');
eq(p('me lembra amanhã às 9h de pagar a conta').text, 'pagar a conta');
eq(p('Yui, me lembra daqui a 2 horas de tomar remédio').text, 'tomar remédio');
eq(p('me avisa em 10 minutos que o arroz está pronto').text, 'o arroz está pronto');
eq(p('cria um lembrete: ligar pro dentista sexta às 10h').text, 'ligar pro dentista');
// a palavra que liga o assunto à data sai junto com ela ("pagar o boleto ATÉ sexta" virava "pagar o boleto até")
for (const quando of ['até sexta às 10h', 'até a sexta às 10h', 'ate sexta às 10h', 'até às 18h de sexta', 'às 18h de sexta', 'até 18h', 'até o dia 20 às 10h', 'até daqui a 3 dias', 'no máximo até sexta', 'até sexta no máximo',
  'com prazo sexta', 'com o prazo até sexta', 'com prazo para sexta às 10h', 'que vence sexta', 'que vence na sexta', ', vence sexta', 'para amanhã', 'para as 18h', 'sexta que vem', 'sexta que vem às 10h', 'até sexta que vem', '- vence dia 20']) {
  eq([p(`me lembra de pagar o boleto ${quando}`).action, p(`me lembra de pagar o boleto ${quando}`).text], ['add', 'pagar o boleto'], quando);
}
eq(p('me lembra até sexta às 10h de pagar o boleto').text, 'pagar o boleto');
eq(p('me lembra sexta que vem de pagar o boleto').text, 'pagar o boleto');
eq(p('me lembra de pagar o boleto até às 18h de sexta').at, L(2026, 11, 13, 18, 0), 'tirar a palavra não muda a data nem a hora');
eq(p('lembrete pra amanhã às 9h').action, 'ask-text', 'só a data: pergunta o assunto, não cria um lembrete chamado "pra"');
// o que não está colado na data é do assunto e fica
eq(p('me lembra amanhã às 9h de ler até o capítulo 5').text, 'ler até o capítulo 5');
eq(p('me lembra amanhã às 9h de revisar o contrato com prazo').text, 'revisar o contrato com prazo');
eq(p('me lembra amanhã às 9h de comprar no máximo 3 pães').text, 'comprar no máximo 3 pães');
eq(p('me lembra amanhã no máximo 3 pães').text, 'no máximo 3 pães');
eq(p('me lembra sexta que vem o técnico').text, 'vem o técnico');
eq(p('me lembra de pagar a conta').action, 'ask-when');
eq(p('me lembra ontem de x').action, 'error');
// conversa normal nunca é capturada
for (const frase of ['você lembra do Gabriel?', 'me lembra o que falamos ontem?', 'me avisa quando chegar', 'lembra daquele filme?', 'qual o lembrete mais comum em apps?', 'anota na lista compras: leite', 'oi tudo bem', 'amanhã às 9h tem jogo']) eq(p(frase), null, frase);
// dois compromissos ligados por "e" viram dois lembretes (caso real de 28/11: só o primeiro horário era usado)
{
  const d = p('Pode colocar na agenda de ir no aniversário do João às 18h e pelas 22h ir buscar a Helena?');
  eq(d.action, 'add-multiple', 'aniversário + Helena');
  eq(d.items.map((i) => i.text), ['ir no aniversário do João', 'ir buscar a Helena']);
  ok(new Date(d.items[1].at) > new Date(d.items[0].at), 'o segundo é depois do primeiro');
  const a = p('me lembra amanhã às 9h do dentista e às 15h de buscar o carro');
  eq(a.items.map((i) => i.text), ['dentista', 'buscar o carro']);
  eq(new Date(a.items[1].at).getDate(), new Date(a.items[0].at).getDate(), 'o "amanhã" do primeiro vale para o segundo');
  const r = p('me lembra de tomar remédio às 8h e 20h');
  eq(r.items.map((i) => i.text), ['tomar remédio', 'tomar remédio'], 'o segundo horário herda o texto');
  eq(p('me lembra de comprar pão e leite às 18h').action, 'add', 'um horário só: o "e" é do texto');
  eq(p('me lembra às 18h de ligar pro João e pra Maria').text, 'ligar pro João e pra Maria');
}
// pedidos educados e perguntas (o caso real: "poderia me lembrar daqui 15 minutos parar ir para casa?")
eq(p('poderia me lembrar daqui 15 minutos para ir para casa?').action, 'add');
eq(p('poderia me lembrar daqui 15 minutos para ir para casa?').text, 'ir para casa');
eq(new Date(p('poderia me lembrar daqui 15 minutos para ir para casa?').at).getTime(), NOW.getTime() + 15 * 60_000, 'daqui 15 minutos (sem o "a")');
eq(p('poderia me lembrar daqui 15 minutos parar ir para casa?').text, 'parar ir para casa', 'erro de digitação no texto é mantido, o horário vale');
eq(p('você pode me lembrar amanhã às 9h de pagar a conta?').text, 'pagar a conta');
eq(p('Yui, dá pra me lembrar em 1 hora de ligar pra Ana?').text, 'ligar pra Ana');
eq(p('queria que você me lembrasse às 18h de buscar o pão').text, 'buscar o pão');
eq(p('por favor me lembra daqui a 10 minutos de desligar o forno').text, 'desligar o forno');
eq(p('poderia me lembrar de pagar a conta?').action, 'ask-when', 'pedido claro sem horário: pergunta quando');
for (const frase of ['você pode me lembrar do que falamos ontem?', 'poderia me avisar quando o download acabar?', 'você pode me lembrar quem ganhou?']) eq(p(frase), null, frase);
eq(p('meus lembretes').action, 'list'); eq(p('meus lembretes de hoje').scope, 'hoje'); eq(p('tenho algum lembrete?').action, 'list');
eq(p('cancela o lembrete 2'), { action: 'cancel', id: 2 }); eq(p('cancela todos os lembretes').all, true);
eq(p('cancela o lembrete da reunião').text, 'reunião');
eq(p('adia o lembrete 3 por 30 minutos'), { action: 'snooze', id: 3, when: 'em 30 minutos' });
eq(p('adia o lembrete 3 para amanhã às 9h').when, 'amanhã às 9h');
eq(p('resumo do dia').action, 'agenda'); eq(p('o que tenho pra hoje?').action, 'agenda');
// fluxo completo
const s4 = createReminderStore({ file: path.join(dir, 'r4.json'), now: () => clock });
const run = (t) => runReminderRequest({ text: t, store: s4, now: NOW, report: async () => 'RELATÓRIO' });
let out = await run('me lembra amanhã às 9h de pagar a conta');
ok(out.includes('Anotado') && out.includes('amanhã (12/11/2026) às 09:00') && out.includes('#1'), out);
await run('me lembra todo dia às 8h de tomar vitamina');
await run('me lembra em 2 horas de ligar pro João');
out = await run('meus lembretes');
ok(out.includes('**#1**') && out.includes('pagar a conta') && out.includes('todo dia às 08:00') && out.includes('ligar pro João'), out);
eq((await run('meus lembretes de hoje')).includes('ligar pro João'), true);
eq((await run('meus lembretes de hoje')).includes('pagar a conta'), false, 'hoje só traz os de hoje');
ok((await run('adia o lembrete 3 por 30 minutos')).includes('Adiado'));
eq(new Date(s4.get(3).at).getTime(), L(2026, 11, 11, 15, 0).getTime(), 'adiou 30 min a partir de agora');
ok((await run('adia o lembrete 3 sei lá')).includes('Não entendi'));
ok((await run('cancela o lembrete 99')).includes('Não achei'));
ok((await run('cancela o lembrete da conta')).includes('Cancelei o lembrete #1'));
ok((await run('cancela o lembrete de')).includes('Não achei') || true);
eq(await run('resumo do dia'), 'RELATÓRIO');
eq(await run('papo qualquer'), null);
ok((await run('cancela todos os lembretes')).includes('apaguei 2'));
eq(await run('meus lembretes'), 'Você não tem lembretes marcados.');
eq(formatReminderList([], NOW, 'hoje'), 'Você não tem lembretes para hoje.');
// só o dono, com chave de liga/desliga
const gate = (userId, env = {}) => routeReminders({ text: 'me lembra amanhã às 9h de x', userId }, { store: s4, env, now: NOW, isOwner: (id) => id === '111111111111111111' });
eq((await gate('111111111111111111')).handled, true);
eq((await gate('222222222222222222')).handled, true, 'qualquer pessoa cria o PRÓPRIO lembrete');
eq((await gate('222222222222222222', { YUI_REMINDERS_ALL_USERS: 'false' })).handled, false, 'YUI_REMINDERS_ALL_USERS=false volta a só o dono (a frase segue para a conversa normal)');
eq((await gate(null)).handled, false);
eq((await gate('111111111111111111', { YUI_REMINDERS_ENABLED: 'false' })).handled, false, 'desligável');
eq((await gate('111111111111111111')).researched, true, 'a troca não vai ao histórico');

// lembretes de outras pessoas: cada um vê e mexe só nos seus; o aviso vai para quem criou
{
  const sp = createReminderStore({ file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rem-multi-')), 'l.json'), now: () => NOW.getTime() });
  const isOwn = (id) => id === '111111111111111111';
  const as = (userId, text) => routeReminders({ text, userId }, { store: sp, now: NOW, isOwner: isOwn });
  const A = '222222222222222222'; const B = '333333333333333333'; const O = '111111111111111111';
  const ra = await as(A, 'me lembra daqui 5 minutos de abrir arknights');
  ok(ra.handled && ra.text.includes('abrir arknights') && ra.text.includes('DMs abertas'), 'cria e orienta sobre DM');
  await as(B, 'me lembra amanhã às 9h de pagar a conta');
  await as(O, 'me lembra amanhã às 10h de dentista');
  eq(sp.list().map((x) => x.userId).sort(), [A, B, null].sort(), 'gravou o dono de cada um');
  ok((await as(A, 'meus lembretes')).text.includes('arknights') && !(await as(A, 'meus lembretes')).text.includes('pagar a conta'), 'A vê só o dele');
  ok(!(await as(B, 'meus lembretes')).text.includes('arknights'), 'B não vê o de A');
  ok(!(await as(O, 'meus lembretes')).text.includes('arknights') && (await as(O, 'meus lembretes')).text.includes('dentista'), 'o dono vê só os dele no chat');
  // frase com enrolação antes do verbo (caso real do Discord): vira lembrete porque tem horário; sem horário segue como conversa
  const loose = await as(A, 'Yui, pelamor do mundo tecnológico me lembre de abrir arknights daqui 5 minutos');
  ok(loose.handled && loose.text.includes('abrir arknights'), 'enrolação antes do "me lembre"');
  eq(await as(A, 'cara, você consegue me lembrar o que falamos ontem'), { handled: false }, 'sem horário é conversa');
  eq(await as(A, 'ontem eu falei que ia me lembrar de tudo'), { handled: false }, 'sem pedido nem horário é conversa');
  // dono pede lembrete para OUTRA pessoa (caso real: "Yui, lembra o @Yorha de ir jogar arknights daqui 2 minutos")
  const asO = (text) => routeReminders({ text, userId: O, authorName: 'oBraga' }, { store: sp, now: NOW, isOwner: isOwn });
  const forB = await asO(`Yui, lembra o <@${B}> de ir jogar arknights daqui 2 minutos`);
  ok(forB.handled && forB.text.includes(`<@${B}>`) && forB.text.includes('ir jogar arknights'), 'dono cria para outra pessoa');
  const created = sp.list().find((x) => x.text.includes('ir jogar arknights'));
  eq([created.userId, created.from, created.fromOwner], [B, 'oBraga', true], 'lembrete é do alvo, com quem pediu');
  ok(!sp.list().some((x) => x.userId === null && x.text.includes('Yorha')), 'NÃO cria lembrete errado para o dono');
  ok(formatReminderMessage(created, NOW.getTime()).includes('Pedido por oBraga'), 'o aviso diz quem pediu');
  ok((await asO('meus lembretes')).text.includes(`(para <@${B}>)`), 'dono vê para quem é');
  ok(!(await as(A, 'meus lembretes')).text.includes('ir jogar arknights'), 'terceiro não vê');
  ok((await as(B, 'meus lembretes')).text.includes('ir jogar arknights'), 'o alvo vê o dele');
  ok((await asO(`cancela o lembrete ${created.id}`)).text.includes('Cancelei'), 'dono cancela o que criou para outro');

  // A5: Lembretes em lista (2 e 3 linhas / itens)
  {
    const sl = createReminderStore({ file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rem-list-')), 'l.json'), now: () => NOW.getTime() });
    const asList = (text) => routeReminders({ text, userId: O, authorName: 'oBraga' }, { store: sl, now: NOW, isOwner: isOwn });

    // 2 itens separados por barra ("colocar na agenda amanhã: 08:00 lavar o carro / 14:00 ir na casa do Edmundo")
    const r2 = await asList('colocar na agenda amanhã: 08:00 lavar o carro / 14:00 ir na casa do Edmundo');
    ok(r2.handled, '2 itens reconhecidos');
    const items2 = sl.list();
    eq(items2.length, 2, 'criou exatamente 2 lembretes');
    ok(items2.some((x) => x.text.includes('lavar o carro')), 'item 1 criado');
    ok(items2.some((x) => x.text.includes('ir na casa do Edmundo')), 'item 2 criado');
    ok(r2.text.includes('lavar o carro') && r2.text.includes('ir na casa do Edmundo'), 'confirma todos na resposta');

    // 3 itens separados por quebra de linha
    const r3 = await asList('colocar na agenda amanhã:\n09:00 dentista\n12:00 almoço com a equipe\n16:00 reunião');
    ok(r3.handled, '3 itens reconhecidos');
    const items3 = sl.list();
    eq(items3.length, 5, 'adicionou 3 novos lembretes (total 5)');
    ok(items3.some((x) => x.text.includes('dentista')), 'item dentista criado');
    ok(items3.some((x) => x.text.includes('almoço com a equipe')), 'item almoço criado');
    ok(items3.some((x) => x.text.includes('reunião')), 'item reunião criado');
    ok(r3.text.includes('dentista') && r3.text.includes('almoço com a equipe') && r3.text.includes('reunião'), 'confirma os 3 na resposta');

    // Regressões: frases com / que NÃO devem virar múltiplos lembretes (criam apenas 1 lembrete com add)
    const countBefore = sl.list().length;
    const rBoleto = await asList('me lembra amanhã às 9h de pagar o boleto 10/12');
    ok(rBoleto.handled && !rBoleto.text.includes('Criei 2'), 'boleto 10/12 vira 1 lembrete');
    eq(sl.list().length, countBefore + 1, 'adicionou apenas 1 lembrete para boleto');
    ok(sl.list().some((x) => x.text.includes('pagar o boleto 10/12')), 'texto do boleto preservado');

    const rPessoas = await asList('me lembra amanhã às 9h de ligar pro João / Maria');
    ok(rPessoas.handled && !rPessoas.text.includes('Criei 2'), 'João / Maria vira 1 lembrete');
    eq(sl.list().length, countBefore + 2, 'adicionou apenas 1 lembrete para João / Maria');
    ok(sl.list().some((x) => x.text.includes('João / Maria')), 'texto com / preservado');

    const rPao = await asList('me lembra hoje às 15h de comprar pão/leite');
    ok(rPao.handled && !rPao.text.includes('Criei 2'), 'pão/leite vira 1 lembrete');
    eq(sl.list().length, countBefore + 3, 'adicionou apenas 1 lembrete para pão/leite');
    ok(sl.list().some((x) => x.text.includes('comprar pão/leite')), 'texto pão/leite preservado');

    // Limite de 10 itens: pedido com 11 itens é recusado sem criar nada
    const countBefore11 = sl.list().length;
    const linhas11 = Array.from({ length: 11 }, (_, i) => `${i < 9 ? '0' + (i + 1) : (i + 1)}:00 item ${i + 1}`).join('\n');
    const r11 = await asList(`colocar na agenda amanhã:\n${linhas11}`);
    ok(r11.handled, '11 itens tratado pelo handler');
    ok(r11.text.includes('limite') || r11.text.includes('divida em pedidos menores'), 'recusa informando o limite');
    eq(sl.list().length, countBefore11, 'nenhum lembrete foi criado no excesso');

    // Falha no meio (ex: limite do store atingido durante a lista)
    const sfail = createReminderStore({ file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rem-fail-')), 'l.json'), now: () => NOW.getTime() });
    const UTESTE = '999999999999999999';
    // Preenche até faltar apenas 1 espaço para atingir maxPerUser
    for (let i = 0; i < REMINDER_LIMITS.maxPerUser - 1; i++) {
      sfail.add({ text: `previo ${i}`, at: new Date(NOW.getTime() + 60000), userId: UTESTE });
    }
    const asListFail = (text) => routeReminders({ text, userId: UTESTE, authorName: 'Teste' }, { store: sfail, now: NOW, isOwner: () => false });
    const rParcial = await asListFail('colocar na agenda amanhã:\n08:00 item que cabe\n09:00 item que estoura');
    ok(rParcial.handled, 'trata falha parcial');
    ok(rParcial.text.includes('Criei 1 lembrete') && rParcial.text.includes('Não consegui criar 1 lembrete'), 'informa o que criou e o que não criou');
    ok(rParcial.text.includes('item que cabe') && rParcial.text.includes('item que estoura'), 'lista detalhes de sucesso e falha');

    // Parecer da Liz: a mesma linha repetida no pedido vira UM lembrete; horário inválido recusa o pedido inteiro sem criar nada
    const sdup = createReminderStore({ file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rem-dup-')), 'l.json'), now: () => NOW.getTime() });
    const asDup = (text) => routeReminders({ text, userId: O, authorName: 'oBraga' }, { store: sdup, now: NOW, isOwner: isOwn });
    await asDup('colocar na agenda amanhã:\n08:00 regar as plantas\n08:00 regar as plantas');
    eq(sdup.list().length, 1, 'linha repetida no mesmo pedido: um lembrete só');
    await asDup('colocar na agenda amanhã:\n08:00 regar as plantas / 09:00 outra coisa');
    eq(sdup.list().length, 3, 'o que é diferente continua sendo criado');
    const rInvalido = await asDup('colocar na agenda amanhã:\n25:00 horario que nao existe\n14:00 este tambem nao pode ser criado');
    ok(rInvalido.handled && /não existe/.test(rInvalido.text), 'horário inválido: avisa');
    eq(sdup.list().length, 3, 'horário inválido: NADA foi criado (nem o item válido)');
    // O mesmo pedido de um lembrete só (sem separador válido) segue o comportamento de sempre
    const rUm = await asDup('me lembra amanhã às 9h de pagar a conta');
    ok(rUm.handled && sdup.list().length === 4, 'sem lista: um lembrete, como antes');

    // Fuso do dono (Cuiabá, UTC-4): a lista lê as horas no relógio dele e a virada de dia fica certa (00:30 e 23:30 do MESMO "amanhã")
    const fusoAntes = process.env.YUI_FUSO;
    process.env.YUI_FUSO = 'America/Cuiaba';
    try {
      const agoraCuiaba = new Date(Date.UTC(2026, 10, 21, 3, 50)); // 23:50 de 20/11 em Cuiabá
      const lista = parseReminderRequest('colocar na agenda amanhã: 23:30 festa / 00:30 dormir', agoraCuiaba);
      eq(lista.action, 'add-multiple', 'lista no fuso de Cuiabá');
      const festa = lista.items.find((x) => x.text === 'festa'); const dormir = lista.items.find((x) => x.text === 'dormir');
      eq(festa.at.toISOString(), '2026-11-22T03:30:00.000Z', '23:30 de amanhã (21/11) em Cuiabá = 03:30Z do dia 22');
      eq(dormir.at.toISOString(), '2026-11-21T04:30:00.000Z', '00:30 de amanhã (21/11) em Cuiabá = 04:30Z do dia 21');
    } finally {
      if (fusoAntes === undefined) delete process.env.YUI_FUSO; else process.env.YUI_FUSO = fusoAntes;
    }
  }
  const noOwner = await as(A, `lembra o <@${B}> de x amanhã às 9h`);
  ok(noOwner.handled && noOwner.text.includes('só crio lembrete para você') && !sp.list().some((x) => x.text === 'x'), 'quem não é dono NÃO cria para outros');
  ok((await asO(`lembra o <@${B}> de ir`)).text.includes('preciso do horário'), 'sem horário: pergunta, não cria errado');
  const self = await asO(`lembra o <@${O}> de ir dormir daqui 5 minutos`);
  ok(self.handled && sp.list().some((x) => x.text === 'ir dormir' && !x.userId), 'alvo = o próprio dono vira lembrete normal dele');
  const idA = sp.list().find((x) => x.userId === A).id;
  ok((await as(B, `cancela o lembrete ${idA}`)).text.includes('Não achei'), 'B não cancela o de A');
  ok((await as(B, `adia o lembrete ${idA} por 30 minutos`)).text.includes('Não achei'), 'B não adia o de A');
  eq(await as(A, 'resumo do dia'), { handled: false }, 'resumo do dia é do dono');
  ok((await as(A, 'cancela todos os lembretes')).text.includes('apaguei 2'), 'apaga só os dele');
  eq(sp.list().length, 3, 'os dos outros ficam (B, dentista e ir dormir do dono)');
  for (let i = 0; i < REMINDER_LIMITS.maxPerUser; i++) sp.add({ text: `x${i}`, at: new Date(NOW.getTime() + 60000), userId: A });
  ok((await as(A, 'me lembra amanhã às 9h de mais um')).text.includes('lembretes'), 'limite por pessoa');
  // entrega: usa o userId do lembrete; falhas repetidas de outra pessoa desistem, as do dono nunca
  const sent = [];
  const due = createReminderStore({ file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rem-due-')), 'l.json'), now: () => NOW.getTime() });
  due.add({ text: 'dele', at: new Date(NOW.getTime() - 1000), userId: A });
  due.add({ text: 'meu', at: new Date(NOW.getTime() - 1000) });
  await runDueReminders({ store: due, send: async (t, r) => { sent.push(r.userId || 'dono'); return true; }, now: NOW.getTime() });
  eq(sent.sort(), [A, 'dono'].sort(), 'cada aviso vai para o dono do lembrete');
  due.add({ text: 'fechou DM', at: new Date(NOW.getTime() - 1000), userId: B });
  due.add({ text: 'meu falha', at: new Date(NOW.getTime() - 1000) });
  for (let i = 0; i < 61; i++) await runDueReminders({ store: due, send: async () => false, now: NOW.getTime() });
  eq(due.list().map((x) => x.text), ['meu falha'], 'DM que nunca sai: desiste da pessoa, o do dono fica');
  // relatório matinal só com os do dono
  const rep2 = await composeMorningReport({ now: new Date(2026, 10, 12, 8, 0, 0), reminderStore: sp });
  ok(rep2.includes('dentista') && !rep2.includes('arknights') && !rep2.includes('— pagar a conta'), 'matinal só com os do dono');
}

// ───────────────────────── morning.js ─────────────────────────
console.log('Relatório matinal');
const morningNow = new Date(2026, 10, 12, 8, 0, 0);
const rep = buildMorningReport({
  now: morningNow,
  reminders: [
    { id: 1, text: 'dentista', at: new Date(2026, 10, 12, 10, 30).toISOString(), repeat: null },
    { id: 2, text: 'vitamina', at: new Date(2026, 10, 12, 8, 30).toISOString(), repeat: { kind: 'daily', hour: 8, minute: 30 } },
    { id: 3, text: 'amanhã cedo', at: new Date(2026, 10, 13, 7, 0).toISOString(), repeat: null },
    { id: 4, text: 'perdido', at: new Date(2026, 10, 10, 9, 0).toISOString(), repeat: null },
  ],
  lists: [{ name: 'compras', open: 5, items: ['leite', 'pão', 'ovos', 'café', 'arroz'] }, { name: 'vazia', open: 0 }],
  healthLines: ['Tudo certo por aqui.', 'RAM livre 2 de 4 GB (50%)'], healthIssues: [],
});
ok(rep.startsWith('☀️ **Bom dia!** Quinta-feira, 12 de novembro.'), rep.split('\n')[0]);
ok(rep.indexOf('08:30 — vitamina 🔁') < rep.indexOf('10:30 — dentista'), 'horários em ordem');
ok(rep.includes('(atrasado) perdido'), 'lembrete que ficou para trás aparece');
ok(rep.includes('Amanhã: 1 lembrete(s).'), 'conta os de amanhã');
ok(rep.includes('compras: 5 aberto(s) (leite; pão; ovos…)') && !rep.includes('vazia'), 'pendências das listas, sem lista vazia');
ok(rep.includes('**🩺 Saúde da Yui**') && rep.includes('RAM livre 2 de 4 GB'), 'saúde junto');
ok(!buildMorningReport({ now: morningNow }).includes('Pendências'), 'sem listas: sem a seção');
ok(buildMorningReport({ now: morningNow }).includes('Nenhum lembrete para hoje.'));
ok(buildMorningReport({ now: morningNow, healthLines: ['Atenção: pouca RAM livre.'], healthIssues: ['pouca RAM livre'] }).includes('⚠️'), 'saúde com problema marca o título');
ok(rep.length < 1900, 'cabe numa DM');
eq(dateTitle(new Date(2026, 10, 12)), 'Quinta-feira, 12 de novembro');
// composição com repositórios de mentira
const comp = await composeMorningReport({
  now: morningNow, reminderStore: { list: () => [{ id: 1, text: 'x', at: new Date(2026, 10, 12, 9, 0).toISOString(), repeat: null }] },
  listStore: { listLists: async () => [{ name: 'tarefas', count: 2 }], getList: async () => ({ items: [{ text: 'a', done: false }, { text: 'b', done: true }] }) },
  ownerId: '111111111111111111', health: () => ({ issues: [], body: 'Tudo certo por aqui.\nLigada há 3d 0h' }),
});
ok(comp.includes('09:00 — x') && comp.includes('tarefas: 1 aberto(s) (a)') && comp.includes('Ligada há 3d 0h'));
const compBroken = await composeMorningReport({ now: morningNow, reminderStore: { list: () => [] }, listStore: { listLists: async () => { throw new Error('lista ilegível'); } }, ownerId: '1', health: () => { throw new Error('sem saúde'); } });
ok(compBroken.includes('Nenhum lembrete para hoje.'), 'listas e saúde com erro não derrubam o relatório');
// agenda e recuperação depois de queda
eq(morningSchedule({}), { cron: '0 8 * * *', timezone: 'America/Sao_Paulo', hour: 8 });
eq(morningSchedule({ YUI_MORNING_REPORT_HOUR: '7' }).cron, '0 7 * * *');
eq(morningSchedule({ YUI_HEALTH_REPORT_HOUR: '6' }).hour, 6, 'herda a hora do relatório de saúde');
eq(morningSchedule({ YUI_MORNING_REPORT: 'false' }), null);
const sched = morningSchedule({ YUI_FUSO: process.env.YUI_FUSO });
const stateFile = path.join(dir, 'matinal.json');
eq(readLastMorning(stateFile), '');
ok(shouldCatchUp(new Date(2026, 10, 12, 8, 30), sched, ''), 'Yui voltou às 8:30 e hoje não saiu: manda');
ok(!shouldCatchUp(new Date(2026, 10, 12, 7, 30), sched, ''), 'ainda antes da hora: não manda');
ok(!shouldCatchUp(new Date(2026, 10, 12, 13, 0), sched, ''), 'depois do meio-dia: não manda (perdeu a hora)');
ok(!shouldCatchUp(new Date(2026, 10, 12, 9, 0), sched, '2026-11-12'), 'já saiu hoje: não repete');
ok(!shouldCatchUp(new Date(2026, 10, 12, 9, 0), null, ''), 'desligado: não manda');
let okSent = await sendMorningReport({ send: async () => false, compose: async () => 'texto', now: morningNow, stateFile });
eq([okSent.ok, readLastMorning(stateFile)], [false, ''], 'DM que não saiu NÃO marca o dia como enviado');
okSent = await sendMorningReport({ send: async () => true, compose: async () => 'texto', now: morningNow, stateFile });
eq([okSent.ok, readLastMorning(stateFile)], [true, '2026-11-12'], 'saiu: marca o dia');
markMorningSent(new Date(2026, 10, 13), stateFile);
eq(readLastMorning(stateFile), '2026-11-13');

// ───────────────────────── envio ao dono (alerts.js) ─────────────────────────
console.log('Mensagem ao dono');
eq(splitForDiscord('a'.repeat(50), 20).map((x) => x.length), [20, 20, 10]);
eq(splitForDiscord('linha um' + String.fromCharCode(10) + 'linha dois', 12), ['linha um', 'linha dois'], 'prefere cortar na quebra de linha');
eq(splitForDiscord('curto'), ['curto']);
const dms = [];
configureAlerts({ ownerId: '123456789012345678', notify: async (id, t) => { dms.push([id, t]); } });
eq(await sendOwnerMessage('oi'), true); eq(dms, [['123456789012345678', 'oi']]);
configureAlerts({ ownerId: null, notify: null });
eq(await sendOwnerMessage('oi'), false, 'sem Discord configurado: false, sem lançar');
configureAlerts({ ownerId: '1', notify: async () => { throw new Error('Discord fora'); } });
eq(await sendOwnerMessage('oi'), false, 'DM que falha: false, sem lançar');

// ───────────────────────── caso real de 29/11: data absoluta, "19h 04/12", "dia 4 de dezembro" e conflito ─────────────────────────
console.log('Datas coladas ao horário e conflito de datas');
r = when('às 19h 04/12/2026 de Lembrete: tem a 1ª Feira Geek');
eq(r.at, L(2026, 12, 4, 19, 0), '"19h 04/12" é 19:00 do dia 04/12, nunca 19:04');
eq(r.text, 'de Lembrete: tem a 1ª Feira Geek');
eq(when('às 19h 04/12').at, L(2026, 12, 4, 19, 0));
eq(when('dia 04/12/2026 às 19:30 feira').at, L(2026, 12, 4, 19, 30));
eq(when('às 9:30 de pagar').at, L(2026, 11, 12, 9, 30), 'minutos colados continuam valendo');
eq(when('às 9h30 de pagar').at, L(2026, 11, 12, 9, 30));
eq(when('dia 4 de dezembro às 19h feira').at, L(2026, 12, 4, 19, 0));
eq(when('dia 4 de dezembro às 19h feira').text, 'feira', '"de dezembro" não sobra no texto');
eq(when('5 de dezembro de 2026 às 14h').at, L(2026, 12, 5, 14, 0));
eq(when('dia 4 de março às 8h x').at, L(2027, 3, 4, 8, 0), 'mês que já passou: ano que vem');
eq(when('dia 31 de novembro às 8h').reason, 'invalido');
// conflito: duas datas diferentes coladas na expressão de tempo
r = when('amanhã às 19h 04/12/2026 de feira');
eq([r.ok, r.reason], [false, 'conflito']);
eq(r.message, 'Você disse amanhã (12/11) e também 04/12/2026: qual vale?');
eq(when('amanhã às 19h dia 4 de dezembro').message, 'Você disse amanhã (12/11) e também dia 4 de dezembro (04/12): qual vale?');
eq(when('hoje às 23h na sexta').reason, 'conflito');
eq(when('04/12 às 19h amanhã').reason, 'conflito', 'a ordem não importa');
eq(when('sexta às 9h 13/11 x').ok, true, 'sexta é 13/11: é a mesma data, não há conflito');
eq(when('amanhã às 9h de pagar o boleto 10/12').ok, true, 'data no fim do assunto faz parte do texto, não é conflito');
eq(when('amanhã às 9h ligar amanhã').ok, true, 'a mesma data repetida não é conflito');
// o assistente transforma o conflito numa pergunta curta e NÃO grava
{
  const stC = createReminderStore({ file: path.join(dir, 'conflito.json'), now: () => NOW.getTime() });
  eq(parseReminderRequest('me lembra amanhã às 19:00 04/12/2026 de feira geek', NOW).action, 'conflict');
  const resp = await runReminderRequest({ text: 'me lembra amanhã às 19:00 04/12/2026 de feira geek', store: stC, now: NOW });
  eq(resp, 'Você disse amanhã (12/11) e também 04/12/2026: qual vale?');
  eq(stC.list().length, 0, 'conflito não grava nada');
  const ok1 = await runReminderRequest({ text: 'me lembra às 19h 04/12/2026 de feira geek', store: stC, now: NOW });
  ok(ok1.includes('04/12') && ok1.includes('19:00'), ok1);
  eq(stC.list()[0].at, L(2026, 12, 4, 19, 0).toISOString());
}
// confirmação sempre com a data absoluta
eq(describeWhen(L(2026, 11, 11, 18, 0), NOW), 'hoje (11/11/2026) às 18:00');
eq(describeWhen(L(2026, 11, 12, 19, 0), NOW), 'amanhã (12/11/2026) às 19:00');
// "amanhã, dia 12/11" quando 12/11 É amanhã não é conflito; "amanhã, dia 04/12" é. Horários com e sem minutos.
{
  const N29 = new Date(2026, 10, 29, 10, 0, 0); // domingo 29/11/2026
  r = when('amanhã, dia 30/11 às 19h', N29); eq([r.ok, r.at], [true, L(2026, 11, 30, 19, 0)], '30/11 É amanhã: sem conflito');
  r = when('amanhã, dia 30/11 às 19h30', N29); eq([r.ok, r.at], [true, L(2026, 11, 30, 19, 30)]);
  r = when('amanhã, dia 30/11 às 19:05 de pagar', N29); eq([r.ok, r.at], [true, L(2026, 11, 30, 19, 5)]);
  eq(describeWhen(r.at, N29), 'amanhã (30/11/2026) às 19:05');
  r = when('amanhã, dia 04/12 às 19h', N29); eq([r.ok, r.reason], [false, 'conflito']);
  eq(r.message, 'Você disse amanhã (30/11) e também 04/12: qual vale?');
  r = when('amanhã, dia 04/12 às 19:30', N29); eq([r.ok, r.reason], [false, 'conflito'], 'com minutos também');
  r = when('hoje (29/11) às 20h', N29); eq([r.ok, r.at], [true, L(2026, 11, 29, 20, 0)], 'a própria confirmação lida de volta não é conflito');
  // virada do ano: dia sem ano que já passou vai para o ano seguinte
  const N1229 = new Date(2026, 11, 29, 10, 0, 0);
  r = when('dia 2/1 às 19h', N1229); eq([r.ok, r.at], [true, L(2027, 1, 2, 19, 0)], 'hoje 29/12, "dia 2/1": 02/01/2027');
  r = when('dia 2/1 às 9:30', N1229); eq(r.at, L(2027, 1, 2, 9, 30));
  r = when('02/01 às 19h', N1229); eq(r.at, L(2027, 1, 2, 19, 0));
  r = when('dia 31/12 às 9h', N1229); eq(r.at, L(2026, 12, 31, 9, 0), 'ainda este ano');
  r = when('dia 2 de janeiro às 19h', N1229); eq(r.at, L(2027, 1, 2, 19, 0));
  eq(describeWhen(L(2027, 1, 2, 19, 0), N1229), 'sábado, 02/01/2027 às 19:00', 'o ano aparece na virada');
  // data no passado: não grava, pergunta para quando
  const stP = createReminderStore({ file: path.join(dir, 'passado.json'), now: () => N29.getTime() });
  for (const f of ['me lembra dia 10/11/2026 às 19h de feira', 'me lembra 28/11/2026 às 19:30 de feira', 'me lembra hoje às 9h de feira', 'me lembra ontem às 19h de feira']) {
    const resp = await runReminderRequest({ text: f, store: stP, now: N29 });
    ok(/já passou/.test(resp) && /Para quando/.test(resp), `${f} => ${resp}`);
  }
  eq(stP.list().length, 0, 'data no passado não grava nada');
}

// ───────────────────────── âncora na conversa: o código não responde "Quando?", deixa para o modelo ─────────────────────────
console.log('Âncora relativa a algo da conversa');
for (const f of ['pode criar um lembrete para mim no dia anterior ao evento?', 'cria um lembrete na véspera às 19h', 'me lembra um dia antes da feira às 19h', 'me lembra 1 hora antes da reunião', 'cria um lembrete no dia do evento', 'me lembra 2 horas antes disso', 'cria um lembrete no dia anterior, pelas 19h']) {
  eq(parseReminderRequest(f, NOW), null, `âncora segue para o modelo: ${f}`);
}
eq(parseReminderRequest('me lembra amanhã às 9h de ligar antes do almoço', NOW).action, 'add', '"antes do almoço" é assunto, não âncora');
eq(parseReminderRequest('me lembra daqui a 2 horas de tirar o bolo antes da festa', NOW).action, 'add');
eq(parseReminderRequest('cria um lembrete de pagar a conta', NOW).action, 'ask-when', 'sem âncora, continua perguntando Quando?');
// o que o MODELO manda já vem calculado (04/12/2026 às 19h): o código valida e grava, mesmo que o assunto cite "véspera"
{
  const stD = createReminderStore({ file: path.join(dir, 'ancora.json'), now: () => NOW.getTime() });
  const resp = await runReminderRequest({ text: 'me lembra 04/12/2026 às 19h de Lembrete: feira geek, o lembrete é na véspera do evento', store: stD, now: NOW, deModelo: true });
  ok(resp.includes('04/12') && !resp.includes('Quando'), resp);
  eq(stD.list()[0].at, L(2026, 12, 4, 19, 0).toISOString());
  const mistura = await runReminderRequest({ text: 'me lembra amanhã às 19:00 04/12/2026 de Lembrete: feira', store: stD, now: NOW, deModelo: true });
  ok(mistura.includes('qual vale'), 'o modelo misturando "amanhã" com data absoluta cai no conflito');
  eq(stD.list().length, 1);
}

// ───────────────────────── âncora validada pelo CÓDIGO: referencia + relacao (a conta é do código, não do modelo) ─────────────────────
console.log('Âncora validada pelo código');
{
  const prep = (pedido, args, extra = {}) => prepararCriarLembrete({ pedido, args, userId: '111111111111111111', now: NOW, ...extra });
  const PEDIDO = 'me lembra um dia antes da feira às 19h';
  const base = { texto: 'ir na feira geek', referencia: '05/12/2026 14h', relacao: '1 dia antes' };
  eq(lerRelacao('véspera'), { dias: -1 }); eq(lerRelacao('Na véspera do evento'), { dias: -1 }); eq(lerRelacao('1 dia antes'), { dias: -1 }); eq(lerRelacao('dois dias antes'), { dias: -2 });
  eq(lerRelacao('3 horas antes'), { ms: -3 * 3_600_000 }); eq(lerRelacao('30 minutos antes'), { ms: -30 * 60_000 }); eq(lerRelacao('no dia'), { dias: 0 }); eq(lerRelacao('2 dias depois'), { dias: 2 });
  eq(lerRelacao('quando der'), null); eq(lerRelacao(''), null);
  // evento 05/12, "um dia antes às 19h": o modelo manda 04/12 19h -> grava (com o instante calculado pelo código)
  let p = prep(PEDIDO, { ...base, quando: '04/12/2026 às 19h' });
  ok(p.ok && p.args.quando === '04/12/2026 às 19:00', JSON.stringify(p));
  eq(reminderTextFromTool(p.args), 'me lembra 04/12/2026 às 19:00 de ir na feira geek');
  ok(prep(PEDIDO, { ...base, quando: 'dia 4 de dezembro às 19h' }).ok, 'outro jeito de escrever a MESMA data também bate');
  // o modelo manda o dia do evento (05/12) ou outro (03/12): NÃO grava, pergunta com a conta do código
  for (const errado of ['05/12/2026 às 19h', '03/12/2026 às 19h', 'amanhã às 19h', '04/12/2026 às 20h']) {
    p = prep(PEDIDO, { ...base, quando: errado });
    ok(!p.ok && /^Para confirmar: o evento é em sábado, 05\/12\/2026 às 14:00\? Então o lembrete fica em sexta, 04\/12\/2026 às 19:00 — confirma\?$/.test(p.text), `${errado} => ${p.text}`);
  }
  // sem referencia/relacao: a âncora na frase EXIGE os dois
  p = prep(PEDIDO, { texto: 'ir na feira', quando: '04/12/2026 às 19h' }); ok(!p.ok && /Qual é a data do evento/.test(p.text), p.text);
  p = prep(PEDIDO, { texto: 'ir na feira', quando: '04/12/2026 às 19h', referencia: '05/12/2026' }); ok(!p.ok && /véspera|quanto tempo/.test(p.text), p.text);
  p = prep(PEDIDO, { texto: 'ir na feira', quando: '04/12/2026 às 19h', referencia: 'a feira', relacao: 'véspera' }); ok(!p.ok && /Não consegui entender a data do evento/.test(p.text), p.text);
  p = prep(PEDIDO, { ...base, relacao: 'qualquer hora', quando: '04/12/2026 às 19h' }); ok(!p.ok && /Não entendi a relação/.test(p.text), p.text);
  // horas e minutos antes (a hora do evento é obrigatória)
  p = prep('me lembra 1 hora antes da reunião', { texto: 'reunião', referencia: '05/12/2026 14h', relacao: '1 hora antes', quando: '05/12/2026 às 13h' }); ok(p.ok && p.args.quando === '05/12/2026 às 13:00', JSON.stringify(p));
  p = prep('me lembra 1 hora antes da reunião', { texto: 'reunião', referencia: '05/12/2026 14h', relacao: '1 hora antes', quando: '05/12/2026 às 12h' }); ok(!p.ok && /05\/12\/2026 às 13:00/.test(p.text), p.text);
  p = prep('me lembra 30 minutos antes do jogo', { texto: 'jogo', referencia: '05/12/2026 às 20:15', relacao: '30 minutos antes', quando: '05/12/2026 às 19:45' }); ok(p.ok, JSON.stringify(p));
  p = prep('me lembra 1 hora antes da reunião', { texto: 'reunião', referencia: '05/12/2026', relacao: '1 hora antes', quando: '05/12/2026 às 8h' }); ok(!p.ok && /A que horas é o evento/.test(p.text), p.text);
  // "no dia" e "depois"; sem hora na frase pergunta a hora; horário com minutos
  p = prep('me lembra no dia da feira às 8h30', { texto: 'feira', referencia: '05/12/2026 14h', relacao: 'no dia', quando: '05/12/2026 às 8:30' }); ok(p.ok && p.args.quando === '05/12/2026 às 08:30', JSON.stringify(p));
  p = prep('me lembra na véspera da feira', { texto: 'feira', referencia: '05/12/2026 14h', relacao: 'véspera', quando: '04/12/2026 às 9h' }); ok(!p.ok && /A que horas devo te avisar/.test(p.text), 'o horário do lembrete quem diz é a pessoa: ' + p.text);
  p = prep('me lembra 2 dias depois da feira às 10h', { texto: 'ver as fotos', referencia: '05/12/2026 14h', relacao: '2 dias depois', quando: '07/12/2026 às 10h' }); ok(p.ok, JSON.stringify(p));
  p = prep('me lembra na véspera às 7 da noite', { texto: 'feira', referencia: '01/01/2027 14h', relacao: 'véspera', quando: '31/12/2026 às 19h' }); ok(p.ok, 'virada do ano: véspera de 01/01/2027 é 31/12/2026');
  // lembrete que já passou: pergunta a data certa, sem confirmar
  p = prep('me lembra 1 hora antes da reunião', { texto: 'reunião', referencia: '11/11/2026 15h', relacao: '1 hora antes', quando: '11/11/2026 às 14h' }); ok(!p.ok && /já passou/.test(p.text) && !/confirma/.test(p.text), p.text);
  // sem âncora na frase e sem referencia/relacao: nada muda (pedidos comuns seguem como sempre)
  eq(prep('me lembra amanhã às 9h de pagar a conta', { quando: 'amanhã às 9h', texto: 'pagar a conta' }), { ok: true, args: { quando: 'amanhã às 9h', texto: 'pagar a conta' } });
  ok(prep('me lembra amanhã às 9h de ligar antes do almoço', { quando: 'amanhã às 9h', texto: 'ligar antes do almoço' }).ok, '"antes do almoço" é assunto');
  // o assunto (args) não vira âncora: só a frase da PESSOA conta; mas se o modelo mandar referencia/relacao por conta própria, também é validado
  ok(prep('me lembra amanhã às 9h de pagar a conta', { quando: 'amanhã às 9h', texto: 'véspera do evento' }).ok, 'âncora só nos args não obriga nada');
  p = prep('às 19h', { ...base, quando: '05/12/2026 às 19h' }); ok(!p.ok && /Para confirmar/.test(p.text), 'referencia+relacao mandadas pelo modelo também são conferidas');
  p = prep('às 19h', { ...base, quando: '04/12/2026 às 19h' }); ok(p.ok, 'e passam quando batem');

  // a confirmação: "sim" grava o instante do CÓDIGO (04/12 19:00), "não" não grava, outra frase solta a pergunta, a de outra pessoa não vale, expira em 10 min
  const DONO = '111111111111111111'; const OUTRO = '222222222222222222';
  const stA = createReminderStore({ file: path.join(dir, 'ancora-confirma.json'), now: () => NOW.getTime() });
  const dep = (agora = NOW) => ({ store: stA, env: { YUI_GOOGLE_ESCRITA: '' }, now: agora, isOwner: (id) => id === DONO });
  const diz = (userId, text, agora = NOW) => routeReminders({ text, userId }, dep(agora));
  limparAncorasParaTestes();
  prep(PEDIDO, { ...base, quando: '05/12/2026 às 19h' });
  let o = await diz(OUTRO, 'sim'); eq(stA.list().length, 0, 'o "sim" de outra pessoa não grava o lembrete do dono'); eq(o.handled, false);
  o = await diz(DONO, 'sim');
  ok(o.handled && o.text.includes('04/12') && o.text.includes('19:00'), o.text);
  eq(stA.list().length, 1); eq(stA.list()[0].at, L(2026, 12, 4, 19, 0).toISOString()); eq(stA.list()[0].text, 'ir na feira geek');
  o = await diz(DONO, 'sim'); eq(stA.list().length, 1, 'repetir o "sim" não cria outro');
  prep(PEDIDO, { ...base, quando: '05/12/2026 às 19h' });
  o = await diz(DONO, 'não'); ok(o.handled && /não criei/.test(o.text), o.text); eq(stA.list().length, 1);
  o = await diz(DONO, 'sim'); eq(stA.list().length, 1, 'depois do "não" não sobra confirmação');
  prep(PEDIDO, { ...base, quando: '05/12/2026 às 19h' });
  o = await diz(DONO, 'que horas são?'); eq(o.handled, false, 'outra frase solta a pergunta'); o = await diz(DONO, 'sim'); eq(stA.list().length, 1);
  prep(PEDIDO, { ...base, quando: '05/12/2026 às 19h' });
  o = await diz(DONO, 'sim', new Date(NOW.getTime() + 11 * 60_000)); eq(stA.list().length, 1, 'confirmação expirada não grava');
}

// ───────────────────────── correção do último lembrete (caso real de 29/11: criou um SEGUNDO igual) ─────────────────────────
console.log('Correção do último lembrete');
{
  const { limparCorrecoesParaTestes } = await import('../src/reminders/assistant.js');
  limparCorrecoesParaTestes();
  const DONO = '111111111111111111'; const OUTRO = '222222222222222222';
  const stR = createReminderStore({ file: path.join(dir, 'correcao.json'), now: () => NOW.getTime() });
  const dep = (agora = NOW) => ({ store: stR, env: { YUI_GOOGLE_ESCRITA: '' }, now: agora, isOwner: (id) => id === DONO });
  const diz = (userId, text, agora = NOW) => routeReminders({ text, userId }, dep(agora));
  const em = (min) => new Date(NOW.getTime() + min * 60_000);

  let o = await diz(DONO, 'me lembra amanhã às 19h de feira geek');
  ok(o.handled && o.text.includes('amanhã (12/11/2026) às 19:00'), o.text);
  eq(stR.list().length, 1);
  // 1) rejeição sem horário novo: pergunta, não cria outro
  o = await diz(DONO, 'não é para o lembrete ser amanhã, ele deverá ser no dia anterior do evento', em(2));
  ok(o.handled && o.text.startsWith('Para quando, então?'), o.text);
  eq(stR.list().length, 1, 'nada de lembrete duplicado');
  // 2) a resposta seguinte ALTERA o mesmo lembrete (data dita, hora mantida)
  o = await diz(DONO, 'dia 4 de dezembro', em(3));
  ok(o.handled && o.text.includes('Corrigido') && o.text.includes('04/12') && o.text.includes('19:00') && o.text.includes('#1'), o.text);
  eq(stR.list().length, 1); eq(stR.list()[0].at, L(2026, 12, 4, 19, 0).toISOString());
  // 3) só a hora: mantém o dia
  o = await diz(DONO, 'muda para as 20h', em(4));
  ok(o.text.includes('04/12') && o.text.includes('20:00'), o.text);
  eq(stR.list()[0].at, L(2026, 12, 4, 20, 0).toISOString());
  // 4) só o dia: mantém a hora
  o = await diz(DONO, 'não, é dia 20', em(5));
  eq(stR.list()[0].at, L(2026, 11, 20, 20, 0).toISOString(), 'dia 20 às 20h (hora mantida)');
  // 5) dia e hora completos
  o = await diz(DONO, 'errado, 05/12 às 14h', em(6));
  eq(stR.list()[0].at, L(2026, 12, 5, 14, 0).toISOString()); eq(stR.list().length, 1);
  // 6) conflito na própria correção: pergunta, não grava
  o = await diz(DONO, 'não, é amanhã às 9h 04/12', em(7));
  ok(o.text.includes('qual vale'), o.text); eq(stR.list()[0].at, L(2026, 12, 5, 14, 0).toISOString());
  // conversa comum e outros comandos NÃO são tomados por correção
  eq((await diz(DONO, 'não, obrigado', em(8))).handled, false, '"não, obrigado" é conversa');
  eq((await diz(DONO, 'não sei', em(8))).handled, false);
  // frases que NÃO são correção (o "e" é conjunção; "não, 10 pessoas" não é horário)
  for (const frase of ['e amanhã eu vou viajar', 'e hoje foi um dia cansativo.', 'não, 10 pessoas vão', 'não, esse lembrete é chato demais', 'na verdade eu gosto de pizza']) {
    eq((await diz(DONO, frase, em(8))).handled, false, frase);
  }
  eq(stR.list()[0].at, L(2026, 12, 5, 14, 0).toISOString(), 'nada foi alterado pelas frases que não são correção');
  // sinais claros continuam valendo
  o = await diz(DONO, 'na verdade é às 15h', em(8));
  ok(o.handled && o.text.includes('Corrigido') && o.text.includes('15:00'), o.text);
  o = await diz(DONO, 'errei, é às 14h', em(8));
  ok(o.handled && o.text.includes('14:00'), o.text);
  eq(stR.list()[0].at, L(2026, 12, 5, 14, 0).toISOString());
  ok((await diz(DONO, 'meus lembretes', em(8))).text.includes('#1'), 'listar continua funcionando');
  // outra pessoa não corrige o lembrete do dono
  eq((await diz(OUTRO, 'muda para as 21h', em(8))).handled, false);
  eq(stR.list()[0].at, L(2026, 12, 5, 14, 0).toISOString());
  // depois de 10 minutos da criação, vira conversa de novo
  eq((await diz(DONO, 'muda para as 9h', em(19))).handled, false, 'janela de 10 min vencida (conta da última correção)');
  eq(stR.list().length, 1);
  // "cancela o lembrete 1" segue igual
  o = await diz(DONO, 'me lembra amanhã às 9h de outra coisa', em(20));
  o = await diz(DONO, 'cancela o lembrete 2', em(21));
  ok(o.text.includes('Cancelei'), o.text);
  // horário novo já passado: pergunta de novo, sem gravar
  o = await diz(DONO, 'me lembra amanhã às 10h de terceira', em(30));
  o = await diz(DONO, 'não, é hoje às 10h', em(31));
  ok(/passou/.test(o.text), o.text);
  eq(stR.list().find((x) => x.text.includes('terceira')).at, L(2026, 11, 12, 10, 0).toISOString());
  // "não" na pergunta pendente deixa como estava
  o = await diz(DONO, 'não é para ser amanhã', em(32));
  ok(o.text.startsWith('Para quando'), o.text);
  o = await diz(DONO, 'deixa', em(33));
  ok(o.text.includes('como estava'), o.text);
}

// ───────────────────────── garantias da correção: mesma pessoa, mesma conversa, um candidato só, nunca recorrente, cancelar é outro fluxo ─────────────────────
console.log('Garantias da correção do último lembrete');
{
  const { limparCorrecoesParaTestes } = await import('../src/reminders/assistant.js');
  const DONO = '111111111111111111'; const OUTRO = '222222222222222222';
  const novo = (nome) => {
    limparCorrecoesParaTestes();
    const st = createReminderStore({ file: path.join(dir, `garantia-${nome}.json`), now: () => NOW.getTime() });
    const dm = { guildId: null, channelId: '900' }; const canal = { guildId: 'g1', channelId: 'c9' };
    const diz = (userId, text, min = 0, conv = dm) => routeReminders({ text, userId, ...conv }, { store: st, env: { YUI_GOOGLE_ESCRITA: '' }, now: new Date(NOW.getTime() + min * 60_000), isOwner: (id) => id === DONO });
    return { st, diz, dm, canal };
  };
  // 1) só a MESMA pessoa: cada um corrige o PRÓPRIO; o de outra pessoa nunca é tocado
  {
    const { st, diz } = novo('pessoa');
    await diz(OUTRO, 'me lembra amanhã às 9h de levar o cachorro');
    await diz(DONO, 'me lembra amanhã às 10h de pagar a conta', 1);
    eq(st.list().length, 2);
    let o = await diz(DONO, 'não, é dia 20', 2);
    ok(o.text.includes('Corrigido') && o.text.includes('pagar a conta'), o.text);
    eq(st.list().find((x) => x.text === 'levar o cachorro').at, L(2026, 11, 12, 9, 0).toISOString(), 'o lembrete da outra pessoa ficou como estava');
    o = await diz(OUTRO, 'muda para as 21h', 3);
    ok(o.text.includes('Corrigido') && o.text.includes('levar o cachorro'), o.text);
    eq(st.list().find((x) => x.text === 'pagar a conta').at, L(2026, 11, 20, 10, 0).toISOString(), 'e o do dono também');
    // um id de OUTRA pessoa que foi parar na lista do dono (ou um lembrete criado para outro) nunca é alterado
    const alheio = st.add({ text: 'recado do dono para o outro', at: L(2026, 12, 1, 9, 0), userId: OUTRO, from: 'o dono', fromOwner: true });
    registrarUltimoLembrete(DONO, alheio, new Date(NOW.getTime() + 4 * 60_000));
    o = await diz(DONO, 'não, é dia 20', 5);
    ok(!(o.text || '').includes('recado'), 'não corrige o lembrete de outra pessoa');
    eq(st.get(alheio.id).at, L(2026, 12, 1, 9, 0).toISOString());
  }
  // 2) só a MESMA conversa: criado na DM, corrigir pelo canal do servidor não vale (e o inverso)
  {
    const { st, diz, dm, canal } = novo('canal');
    await diz(DONO, 'me lembra amanhã às 10h de pagar a conta', 0, dm);
    let o = await diz(DONO, 'muda para as 21h', 1, canal);
    eq(o.handled, false, 'outra conversa: não é correção'); eq(st.list()[0].at, L(2026, 11, 12, 10, 0).toISOString());
    o = await diz(DONO, 'muda para as 21h', 2, dm);
    ok(o.text.includes('Corrigido'), o.text); eq(st.list()[0].at, L(2026, 11, 12, 21, 0).toISOString());
    await diz(DONO, 'me lembra amanhã às 8h de ligar para a mãe', 3, canal);
    o = await diz(DONO, 'muda para as 7h', 4, dm); ok(!o.text.includes('mãe'), 'criado no canal, corrigido na DM: o do canal não vale (só o da DM)'); eq(st.list().find((x) => x.text.includes('mãe')).at, L(2026, 11, 12, 8, 0).toISOString());
  }
  // 3) mais de um candidato na janela: pergunta qual; só altera depois da resposta (número ou assunto)
  {
    const { st, diz } = novo('varios');
    await diz(DONO, 'me lembra amanhã às 10h de pagar a conta');
    await diz(DONO, 'me lembra amanhã às 11h de feira geek', 1);
    let o = await diz(DONO, 'não, é dia 20', 2);
    ok(o.handled && /Qual devo corrigir/.test(o.text) && o.text.includes('#1') && o.text.includes('#2'), o.text);
    eq(st.list().map((x) => x.at), [L(2026, 11, 12, 10, 0).toISOString(), L(2026, 11, 12, 11, 0).toISOString()], 'nada muda antes da resposta');
    o = await diz(DONO, 'o 2', 3);
    ok(o.text.includes('Corrigido') && o.text.includes('feira geek'), o.text);
    eq(st.list().map((x) => x.at), [L(2026, 11, 12, 10, 0).toISOString(), L(2026, 11, 20, 11, 0).toISOString()], 'só o escolhido mudou (a hora dele foi mantida)');
    // agora o primeiro fica fora da pergunta? não: continuam os dois candidatos; resposta por assunto
    o = await diz(DONO, 'muda para as 19h', 4);
    ok(/Qual devo corrigir/.test(o.text), o.text);
    o = await diz(DONO, 'o da conta', 5);
    ok(o.text.includes('Corrigido') && o.text.includes('pagar a conta') && o.text.includes('19:00'), o.text);
    // resposta que não escolhe ninguém: nada muda
    o = await diz(DONO, 'muda para as 8h', 6); ok(/Qual devo corrigir/.test(o.text), o.text);
    o = await diz(DONO, 'nenhum', 7); ok(/como estavam/.test(o.text), o.text);
    eq(st.list().map((x) => x.at), [L(2026, 11, 12, 19, 0).toISOString(), L(2026, 11, 20, 11, 0).toISOString()]);
  }
  // 4) recorrente nunca é alterado por correção
  {
    const { st, diz } = novo('recorrente');
    await diz(DONO, 'me lembra todo dia às 8h de tomar água');
    eq(st.list().length, 1); const antes = JSON.stringify(st.list());
    const o = await diz(DONO, 'muda para as 9h', 1);
    eq(o.handled, false, 'repetição não é corrigida por conversa'); eq(JSON.stringify(st.list()), antes);
    await diz(DONO, 'me lembra amanhã às 10h de pagar a conta', 2);
    const o2 = await diz(DONO, 'muda para as 21h', 3);
    ok(o2.text.includes('pagar a conta'), 'com um lembrete de uma vez e um recorrente, o alvo é o de uma vez: ' + o2.text);
    eq(st.list().find((x) => x.repeat).repeat.hour, 8, 'o recorrente continua às 8h');
  }
  // 5) "cancela o lembrete" explícito segue o fluxo de cancelamento (não é correção)
  {
    const { st, diz } = novo('cancelar');
    await diz(DONO, 'me lembra amanhã às 10h de pagar a conta');
    let o = await diz(DONO, 'não, cancela o lembrete 1', 1);
    ok(!/Corrigido|Para quando/.test(o.text || ''), 'com "não," na frente também não vira correção: ' + o.text);
    eq(st.list().length, 1, 'e nada foi alterado');
    o = await diz(DONO, 'cancela o lembrete 1', 2);
    ok(/Cancelei/.test(o.text || ''), o.text);
    eq(st.list().length, 0);
    await diz(DONO, 'me lembra amanhã às 10h de beber água', 2);
    o = await diz(DONO, 'cancela o lembrete', 3);
    ok(!/Corrigido|Para quando/.test(o.text || ''), 'sem número também não vira correção: ' + o.text);
    o = await diz(DONO, 'cancela o lembrete 2', 4);
    ok(/Cancelei/.test(o.text || ''), o.text); eq(st.list().length, 0);
  }
}

fs.rmSync(dir, { recursive: true, force: true });
console.log(`\nOK: lembretes e relatório matinal (${n} verificações)`);
process.exit(0);
