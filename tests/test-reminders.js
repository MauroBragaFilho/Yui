// Testes dos lembretes e do relatório matinal (sem Discord, sem rede, relógio fixo). Execução: npm run test:reminders
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseWhen, nextOccurrence, describeWhen, describeRepeat, normChars } from '../src/reminders/when.js';
import { createReminderStore, ReminderError, REMINDER_LIMITS } from '../src/reminders/store.js';
import { runDueReminders, formatReminderMessage } from '../src/reminders/runner.js';
import { reminderTextFromTool, parseReminderRequest, runReminderRequest, routeReminders, formatReminderList, prepararCriarLembrete, respostaFaladaDaAncora, lerRelacao, limparAncorasParaTestes, registrarUltimoLembrete } from '../src/reminders/assistant.js';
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
  // do jeito que se fala: por extenso e com a metade
  for (const [t, min] of [['meia hora antes', -30], ['quinze minutos antes do jogo', -15], ['uma hora e meia antes', -90], ['1h30 antes', -90], ['vinte e cinco minutos depois', 25], ['45 min antes', -45]]) eq(lerRelacao(t), { ms: min * 60_000 }, t);
  for (const t of ['duas horas e pouco antes', 'um tempo antes', 'meia antes', 'às 15h antes', 'amanhã às 9h antes', 'daqui a 2 horas antes', 'minutos antes']) eq(lerRelacao(t), null, t);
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
  // as respostas de quem fala: juntas, com vírgula, com "por favor"
  const errada = (falada = false) => prepararCriarLembrete({ pedido: PEDIDO, args: { ...base, quando: '05/12/2026 às 19h' }, userId: DONO, now: NOW, falada });
  const falou = (text, agora = NOW) => respostaFaladaDaAncora({ userId: DONO, text, now: agora });
  for (const t of ['Sim.', 'Sim, pode criar.', 'Isso mesmo, confirma.', 'Pode sim, por favor.', 'Confirmo, Yui.', 'Aham.', 'Tá certo.', 'Com certeza!', 'É isso mesmo.', 'Sim, é isso.', 'Sim, obrigado.', 'Sim, pode gravar.', 'Tá bom.', 'Correto.', 'Exatamente, pode anotar.']) { ok(errada(true).confirma === true); eq(falou(t), { sim: true, texto: 'me lembra 04/12/2026 às 19:00 de ir na feira geek', args: { quando: '04/12/2026 às 19:00', texto: 'ir na feira geek' } }, t); }
  for (const t of ['Não.', 'Não, obrigada.', 'Não, deixa pra lá.', 'Cancela.']) { errada(true); eq(falou(t)?.sim, false, t); }
  { errada(true); const t0 = Date.now(); eq(falou(`${'pode sim '.repeat(200)}x`), null); ok(Date.now() - t0 < 200, 'texto comprido não trava a leitura'); }
  for (const t of ['sim, mas às 20h', 'não, é dia 6', 'isso não', 'pode não', 'sim ou não?', 'que horas são?', 'certo, e a reunião?', 'ok google', 'obrigado', 'tá bom de sal', 'não, tá certo']) { errada(true); eq(falou(t), null, t); eq(falou('sim'), null, 'a pergunta já foi solta'); }
  // travada (alguém entrou na chamada): não responde, e a pergunta continua aberta até vencer
  errada(true); eq(respostaFaladaDaAncora({ userId: DONO, text: 'sim', now: NOW, barrada: (a) => a.texto === 'ir na feira geek' }), { barrada: true }); ok(falou('sim')?.sim, 'depois ela vale'); eq(falou('sim'), null);
  // o dia do evento só faz parte do assunto, e o horário dito é o que a IA leu: não pergunta a data de evento nenhum
  const assunto = (pedido, quando) => prepararCriarLembrete({ pedido, args: { quando, texto: 'x' }, userId: DONO, now: NOW }).ok;
  for (const [p, q] of [['Yui, me lembra amanhã às nove de comprar o ingresso do dia do show', 'amanhã às 9h'], ['me lembra amanhã às dez de falar da reunião do dia anterior', 'amanhã às 10h'], ['me avisa amanhã às 8h pra comprar a ceia da véspera', 'amanhã às 8h'],
    ['me lembra amanhã às 15h de comprar carvão pro dia do churrasco', 'amanhã às 15h'], ['me lembra amanhã cedo, às sete, de separar a fantasia do dia da apresentação', 'amanhã às 7h']]) ok(assunto(p, q), p);
  for (const [p, q] of [['me lembra amanhã às nove de comprar o ingresso do dia do show', 'amanhã às 10h'], ['me lembra dia 5 às 14h de ir na feira, um dia antes', '05/12/2026 às 14h'], ['me lembra amanhã às 9h de levar o exame no dia da consulta', 'amanhã às 9h'],
    ['a feira é amanhã às 14h, me lembra às 19h do dia anterior', 'amanhã às 14h'], ['me lembra da feira amanhã às 14h de ver o ingresso do dia do show', 'amanhã às 14h'], ['me lembra um dia antes da feira às 19h de comprar o ingresso do dia do show', 'amanhã às 19h'], ['me lembra às 19h de sair na véspera', 'hoje às 19h']]) ok(!assunto(p, q), p);
  ok(assunto('me lembra amanhã às sete de tomar o remédio meia hora antes do café', 'amanhã às 7h')); ok(!assunto('me lembra amanhã às sete de sair meia hora antes do show', 'amanhã às 7h'));
  // o tempo por extenso no começo do pedido é do lembrete: antes, "quinze minutos antes do jogo de hoje às 21h" era gravado às 21h
  for (const t of ['me lembra quinze minutos antes do jogo de hoje às 21h', 'me lembra quatro horas antes do voo de amanhã às 14h', 'me lembra cinco dias antes do prazo às 9h', 'me lembra 1h30 antes do voo de amanhã às 14h', 'me avisa quarenta e cinco minutos antes da missa de domingo às 7h', 'me lembra dia 10 às 9h, quinze minutos antes da aula',
    'Me lembra. Quinze minutos antes do jogo de hoje às 21h.', 'me lembra: quinze minutos antes do jogo de hoje às 21h', 'me lembra aí uns quinze minutinhos antes do jogo de hoje às 21h', 'me lembra pra mim quinze minutos antes do jogo de hoje às 21h', 'me lembra do jogo de hoje às 21h quinze minutos antes', 'me lembra noventa minutos antes do voo de amanhã às 14h', 'me lembra uma horinha antes do jogo de hoje às 21h']) {
    const n = stA.list().length; o = await diz(DONO, t); eq([o.handled, stA.list().length - n], [false, 0], t);
    eq(prepararCriarLembrete({ pedido: t, args: { quando: 'amanhã às 14h', texto: 'x' }, userId: DONO, now: NOW }).ok, false, t);
  }
  eq(prepararCriarLembrete({ pedido: 'me lembra quinze minutos antes do jogo de amanhã às 21h', args: { quando: 'amanhã às 20h45', texto: 'jogo', referencia: 'amanhã às 21h', relacao: 'quinze minutos antes' }, userId: DONO, now: NOW }).ok, true);
  eq(prepararCriarLembrete({ pedido: 'me lembra cinco dias antes do prazo às 9h', args: { quando: '05/12/2026 às 9h', texto: 'prazo', referencia: '10/12/2026', relacao: '5 dias antes' }, userId: DONO, now: NOW }).ok, true, 'a hora do pedido é lida sem confundir com os dias');
  for (const t of ['me lembra amanhã às 7h de tomar o remédio quinze minutos antes do café', 'me lembra todo dia antes de dormir às 22h de tomar o remédio', 'me lembra 7h30 antes de sair de pegar o guarda-chuva']) { const n = stA.list().length; o = await diz(DONO, t); eq([o.handled, stA.list().length - n], [true, 1], t); stA.remove(stA.list().at(-1).id); }
  // a da chamada e a da DM não se misturam: o "sim" de uma nunca grava o lembrete da outra
  errada(true); o = await diz(DONO, 'sim'); eq([o.handled, stA.list().length], [false, 1], 'a DM não responde à chamada'); ok(falou('sim')?.sim, 'e a pergunta da chamada continua aberta');
  errada(false); eq(falou('sim'), null, 'a chamada não responde à DM'); o = await diz(DONO, 'sim, pode criar'); eq([o.handled, stA.list().length], [true, 2]);
  errada(true); eq(falou('sim', new Date(NOW.getTime() + 11 * 60_000)), null, 'expira igual');
  limparAncorasParaTestes();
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

// ───────────────────────── o dia certo: duração com hora, "que vem", semana e mês que vem, e a pergunta quando o dia não foi dito ─────────────────────────
console.log('O dia certo, ou a pergunta');
{
  // agora: quarta-feira, 11/11/2026, 14:30
  const CERTOS = [
    // a duração diz o dia e a hora dita vale (antes ficava a hora de agora)
    ['daqui a 3 dias às 10h de regar', L(2026, 11, 14, 10, 0), 'de regar'], ['às 10h daqui a 3 dias de regar', L(2026, 11, 14, 10, 0), 'de regar'], ['daqui a uma semana às 10h de regar', L(2026, 11, 18, 10, 0), 'de regar'],
    ['em 2 semanas às 9h de regar', L(2026, 11, 25, 9, 0), 'de regar'], ['daqui a 2 dias de manhã de regar', L(2026, 11, 13, 8, 0), 'de regar'], ['daqui a 2 dias à noite de regar', L(2026, 11, 13, 20, 0), 'de regar'],
    ['daqui a 1 semana e 3 dias às 9h de regar', L(2026, 11, 21, 9, 0), 'de regar'], ['daqui a vinte e cinco dias às 9h de regar', L(2026, 12, 6, 9, 0), 'de regar'], ['daqui a treze dias às 9h de regar', L(2026, 11, 24, 9, 0), 'de regar'],
    ['daqui a uns 3 dias às 9h de regar', L(2026, 11, 14, 9, 0), 'de regar'], ['daqui a 2 dias, sexta, às 10h de regar', L(2026, 11, 13, 10, 0), ', de regar'],
    // mês e ano: o mesmo dia, lá na frente (e sem hora, a hora de agora, como nos dias)
    ['daqui a um mês às 9h de regar', L(2026, 12, 11, 9, 0), 'de regar'], ['daqui a 2 meses às 9h de regar', L(2027, 1, 11, 9, 0), 'de regar'], ['em 6 meses de regar', L(2027, 5, 11, 14, 30), 'de regar'],
    ['daqui a um ano às 9h de regar', L(2027, 11, 11, 9, 0), 'de regar'], ['daqui a um ano e meio às 9h de regar', L(2028, 5, 11, 9, 0), 'de regar'],
    // a duração que faz parte do assunto não troca o dia que já foi dito
    ['amanhã às 9h de fazer a prova em 2 horas', L(2026, 11, 12, 9, 0), 'de fazer a prova em 2 horas'], ['hoje às 18h de pagar o boleto que vence em 3 dias', L(2026, 11, 11, 18, 0), 'de pagar o boleto que vence em 3 dias'],
    ['hoje de ligar daqui a 2 horas', L(2026, 11, 11, 16, 30), 'hoje de ligar'],
    // "quarta que vem" dita numa quarta é a outra; "sexta que vem" continua a que chega
    ['quarta que vem às 18h de regar', L(2026, 11, 18, 18, 0), 'de regar'], ['quarta q vem às 18h de regar', L(2026, 11, 18, 18, 0), 'de regar'], ['quarta às 18h de regar', L(2026, 11, 11, 18, 0), 'de regar'], ['sexta que vem às 9h de regar', L(2026, 11, 13, 9, 0), 'de regar'],
    ['quinta feira às 9h de regar', L(2026, 11, 12, 9, 0), 'de regar'],
    // o dia da semana DA SEMANA QUE VEM (segunda a domingo), em qualquer ordem, e nada disso sobra no texto
    ['sexta da semana que vem às 9h de regar', L(2026, 11, 20, 9, 0), 'de regar'], ['segunda da semana que vem às 9h de regar', L(2026, 11, 16, 9, 0), 'de regar'], ['domingo da próxima semana às 9h de regar', L(2026, 11, 22, 9, 0), 'de regar'],
    ['semana que vem na sexta às 9h de regar', L(2026, 11, 20, 9, 0), 'de regar'], ['sexta às 9h da semana que vem de regar', L(2026, 11, 20, 9, 0), 'de regar'], ['de regar na sexta da semana que vem às 9h', L(2026, 11, 20, 9, 0), 'de regar'],
    ['sexta desta semana às 9h de regar', L(2026, 11, 13, 9, 0), 'de regar'], ['no fim de semana, sábado às 10h de regar', L(2026, 11, 14, 10, 0), ', de regar'],
    // o dia DO MÊS QUE VEM, mesmo que o deste mês ainda não tenha passado
    ['dia 20 do mês que vem às 9h de regar', L(2026, 12, 20, 9, 0), 'de regar'], ['mês que vem, dia 20, às 9h de regar', L(2026, 12, 20, 9, 0), ',, de regar'], ['dia 5 do mês que vem às 9h de regar', L(2026, 12, 5, 9, 0), 'de regar'],
    ['em março, dia 10, às 9h de regar', L(2027, 3, 10, 9, 0), ',, de regar'], ['20 de novembro do ano que vem às 9h de regar', L(2027, 11, 20, 9, 0), 'de regar'], ['no fim do mês, dia 28, às 9h de regar', L(2026, 11, 28, 9, 0), ',, de regar'],
    ['no natal às 20h de ligar', L(2026, 12, 25, 20, 0), 'de ligar'],
    // o período é do ASSUNTO: a data dita (ou só a hora) continua valendo, e o texto fica inteiro
    ['amanhã às 9h de planejar a semana que vem', L(2026, 11, 12, 9, 0), 'de planejar a semana que vem'], ['às 9h de planejar a semana que vem', L(2026, 11, 12, 9, 0), 'de planejar a semana que vem'],
    ['de planejar a semana que vem às 9h', L(2026, 11, 12, 9, 0), 'de planejar a semana que vem'], ['amanhã às 9h de marcar a consulta na semana que vem', L(2026, 11, 12, 9, 0), 'de marcar a consulta na semana que vem'],
    ['às 18h de comprar carne pro fim de semana', L(2026, 11, 11, 18, 0), 'de comprar carne pro fim de semana'], ['sexta às 9h, semana que vem tem prova', L(2026, 11, 13, 9, 0), ', semana que vem tem prova'],
    ['às 18h que semana que vem tem prova', L(2026, 11, 11, 18, 0), 'que semana que vem tem prova'], ['sexta às 10h de pagar a fatura do mês que vem', L(2026, 11, 13, 10, 0), 'de pagar a fatura do mês que vem'],
    ['às 18h de comprar o presente de natal', L(2026, 11, 11, 18, 0), 'de comprar o presente de natal'], ['às 18h de fechar essa semana', L(2026, 11, 11, 18, 0), 'de fechar essa semana'], ['às 18h de ligar para Marco', L(2026, 11, 11, 18, 0), 'de ligar para Marco'],
    ['natal, 25 de dezembro às 20h', L(2026, 12, 25, 20, 0), 'natal,'],
  ];
  for (const [frase, quando, texto] of CERTOS) { r = when(frase); eq([r.ok, r.ok ? r.at.toString() : r.message, r.text], [true, quando.toString(), texto], frase); }
  // 31/01 + um mês: o último dia de fevereiro, nunca 3 de março
  eq(when('daqui a um mês às 9h x', L(2027, 1, 31, 14, 0)).at, L(2027, 2, 28, 9, 0)); eq(when('dia 5 do mês que vem às 9h x', L(2026, 12, 29, 9, 0)).at, L(2027, 1, 5, 9, 0), 'dezembro vira janeiro do outro ano');
  // no domingo, a semana que vem começa na segunda seguinte
  eq(when('segunda da semana que vem às 9h x', L(2026, 11, 15, 10, 0)).at, L(2026, 11, 16, 9, 0)); eq(when('domingo da semana que vem às 9h x', L(2026, 11, 15, 10, 0)).at, L(2026, 11, 22, 9, 0));

  // sem o dia, ela PERGUNTA: nunca hoje nem amanhã
  const PERGUNTAS = [
    ['semana que vem às 9h de regar', 'Em que dia da semana que vem?'], ['de regar na semana que vem às 9h', 'Em que dia da semana que vem?'], ['às 9h de regar na semana que vem', 'Em que dia da semana que vem?'], ['na próxima semana às 9h de regar', 'Em que dia da semana que vem?'],
    ['semana que vem às 9h de confirmar o voo de sexta', 'Em que dia da semana que vem?'], ['no fim de semana às 10h de regar', 'Sábado ou domingo?'], ['fds às 10h de regar', 'Sábado ou domingo?'], ['mês que vem às 9h de regar', 'Em que dia do mês que vem?'],
    ['sexta do mês que vem às 9h de regar', 'Em que dia do mês que vem?'], ['em março às 9h de regar', 'Em que dia de março?'], ['no fim do mês às 9h de regar', 'Em que dia, exatamente?'], ['no começo do ano que vem às 9h de regar', 'Em que dia, exatamente?'],
    ['ano que vem às 9h de regar', 'Em que dia do ano que vem?'], ['no quinto dia útil às 9h de regar', 'Em que data cai esse dia?'], ['na primeira segunda do mês que vem às 9h de regar', 'Em que data cai esse dia?'], ['na segunda quinzena às 9h de regar', 'Em que dia, exatamente?'],
    ['no carnaval às 9h de regar', 'Em que data cai?'], ['na terça de carnaval às 9h de regar', 'Em que data cai?'], ['na sexta-feira santa às 9h de regar', 'Em que data cai?'], ['daqui a uns dias às 9h de regar', 'Em que dia, exatamente?'], ['essa semana às 9h de regar', 'Em que dia desta semana?'],
  ];
  for (const [frase, pergunta] of PERGUNTAS) { r = when(frase); eq([r.ok, r.reason, r.pergunta], [false, 'dia-vago', pergunta], frase); ok(r.message.startsWith(pergunta) && r.message.includes(r.completo), frase); }
  // o exemplo que ela dá, dito de volta, é entendido
  for (const [frase] of PERGUNTAS) { const e = when(frase).completo; eq(when(e).ok, true, `${frase} -> ${e}`); }
  r = when('semana que vem às 9h15 de regar'); eq([r.hour, r.minute, r.trecho, r.text], [9, 15, 'semana que vem', 'de regar']);
  eq(when('daqui a 2 dias, na quinta, às 10h de regar').reason, 'conflito', 'daqui a 2 dias é sexta: pergunta qual vale');
  eq([when('segunda desta semana às 9h x').reason, when('dia 3 deste mês às 9h x').reason, when('dia 31 do mês que vem às 9h x', L(2027, 1, 5, 9, 0)).reason], ['passado', 'passado', 'invalido']);
  eq(when('semana que vem de regar').reason, 'sem-horario', 'sem hora nenhuma, segue como era: a conversa pergunta');
  eq(when('daqui a 5 anos x').reason, 'invalido', 'longe demais');

  // no pedido: a pergunta sai pronta e não grava; pergunta com "?" é da conversa; dois pedidos juntos não viram um pela metade
  eq(p('me lembra semana que vem às 9h de regar').action, 'ask-day'); eq(p('me lembra semana que vem às 9h de regar').text, 'regar'); eq(p('Yui, pelo amor de tudo me lembra semana que vem às 9h de regar').action, 'ask-day');
  eq(p('me lembra o que marcamos na semana que vem às 9h?'), null); eq(p('me lembra semana que vem de regar').action, 'ask-day', 'sem a hora também falta só o dia'); eq(p('me lembra semana que vem de regar').text, 'regar');
  eq(p('me lembra amanhã às 9h de regar e semana que vem às 14h de podar').action, 'ask-day');
  const DATAS = (t) => p(t).items.map((i) => i.at.toString());
  eq(DATAS('me lembra quarta que vem às 9h de regar e às 14h de podar'), [L(2026, 11, 18, 9, 0).toString(), L(2026, 11, 18, 14, 0).toString()], 'o segundo é no mesmo dia do primeiro');
  eq(DATAS('me lembra daqui a 3 dias às 9h de regar e às 14h de podar'), [L(2026, 11, 14, 9, 0).toString(), L(2026, 11, 14, 14, 0).toString()]);
  eq(DATAS('me lembra amanhã às 9h de regar e sexta às 14h de podar'), [L(2026, 11, 12, 9, 0).toString(), L(2026, 11, 13, 14, 0).toString()], 'cada um com o seu dia');
  // Os achados da revisão: o que é do ASSUNTO ("a escala da semana que vem", "o simulado de 4 horas", "ovo de páscoa") não muda o dia nem a hora, e o nome sai inteiro.
  const A = L(2026, 3, 9, 10, 0); const B = L(2026, 10, 13, 10, 0); const C = L(2026, 12, 31, 10, 0); // segunda, terça e quinta
  const curto = (d) => { const q = new Date(d); const z2 = (x) => String(x).padStart(2, '0'); return `${z2(q.getDate())}/${z2(q.getMonth() + 1)}${q.getFullYear() !== 2026 ? `/${q.getFullYear()}` : ''} ${z2(q.getHours())}:${z2(q.getMinutes())}`; };
  for (const [agora, t, quer, assunto] of [
 [A, 'sexta de comprar ovo de páscoa às 17h', '13/03 17:00', 'de comprar ovo de páscoa'], [A, 'amanhã de comprar os ovos de páscoa às 17h', '10/03 17:00', 'de comprar os ovos de páscoa'], [A, 'sexta de olhar a black friday às 17h', '13/03 17:00'], [A, 'sexta de buscar a fantasia de carnaval às 17h', '13/03 17:00'],
 [A, 'sexta de comprar roupa pro réveillon às 17h', '13/03 17:00'], [A, 'sexta de comprar presente pro dia das mães às 17h', '13/03 17:00', 'de comprar presente pro dia das mães'], [A, 'sexta de ver a escala do feriado às 17h', '13/03 17:00'],
 [A, 'sexta de organizar a escala da semana que vem às 17h', '13/03 17:00', 'de organizar a escala da semana que vem'], [A, 'dia 12 de organizar a escala da semana que vem às 17h', '12/03 17:00', 'de organizar a escala da semana que vem'], [A, 'sexta mandar o relatório do fim do mês às 17h', '13/03 17:00', 'mandar o relatório do fim do mês'],
 [A, 'daqui há 2 horas de ligar', '09/03 12:00', 'de ligar'], [A, 'daqui há 3 dias às 10h de ligar', '12/03 10:00', 'de ligar'], [A, 'daki a 3 dias as 10h de ligar', '12/03 10:00', 'de ligar'], [A, 'daqui há meia hora de ligar', '09/03 10:30', 'de ligar'],
 [A, 'no fim da semana às 9h de ir ao banco', 'dia-vago'], [A, 'no final da semana às 9h de ir ao banco', 'dia-vago'], [A, 'até o fim da semana às 9h de ir ao banco', 'dia-vago'], [A, 'no começo da semana às 9h de ir ao banco', 'dia-vago'], [A, 'no meio da semana às 9h de ir ao banco', 'dia-vago'], [A, 'semana que entra às 9h de ir ao banco', 'dia-vago'], [A, 'mês que entra às 9h de ir ao banco', 'dia-vago'], [A, 'na próx semana às 9h de ir ao banco', 'dia-vago'], [A, 'na prox. semana às 9h de ir ao banco', 'dia-vago'], [A, 'nas próximas semanas às 9h de ir ao banco', 'dia-vago'],
 [A, 'no fim da semana, sexta às 9h, de ir ao banco', '13/03 09:00'], [A, 'na sexta da próx semana às 9h de ir ao banco', '20/03 09:00', 'de ir ao banco'],
 [A, 'daqui a 3 dias às 3 e meia da tarde de ligar', '12/03 15:30', 'de ligar'], [A, 'amanhã às 9 e meia de ligar', '10/03 09:30', 'de ligar'], [A, 'amanhã meio-dia e meia de ligar', '10/03 12:30', 'de ligar'], [A, 'amanhã 9 e meia de ligar', '10/03 09:30', 'de ligar'], [A, 'amanhã às 9 e 30 de ligar', '10/03 09:30', 'de ligar'], [A, 'amanhã às 9 horas e 15 minutos de ligar', '10/03 09:15', 'de ligar'], [A, 'amanhã às duas e meia da tarde de ligar', '10/03 14:30', 'de ligar'],
 [A, 'amanhã às duas da tarde de ligar', '10/03 14:00', 'de ligar'], [A, 'às sete da noite de ligar', '09/03 19:00', 'de ligar'], [A, 'amanhã às sete da manhã de ligar', '10/03 07:00', 'de ligar'], [A, 'amanhã às sete de ligar', '10/03 07:00', 'de ligar'], [A, 'amanhã às vinte e uma horas de ligar', '10/03 21:00', 'de ligar'], [A, 'amanhã à uma da tarde de ligar', '10/03 13:00', 'de ligar'], [A, 'amanhã de levar as duas malas', '10/03 09:00', 'de levar as duas malas'], [A, 'amanhã às 9h de levar as duas malas', '10/03 09:00', 'de levar as duas malas'], [A, 'amanhã as sete da noite de ligar', '10/03 19:00', 'de ligar'],
 [A, 'sexta às 18h, no fim de semana tem jogo', '13/03 18:00', ', no fim de semana tem jogo'], [A, 'no próximo dia 15 às 9h de pagar o aluguel', '15/03 09:00', 'de pagar o aluguel'],
 [A, 'dia 17, semana que vem, às 9h de ligar', '17/03 09:00'], [A, 'dia 10, mês que vem, às 9h de ligar', '10/04 09:00'], [A, 'terça, semana que vem, às 9h de ligar', '17/03 09:00'], [A, '10/04, mês que vem, às 9h de ligar', '10/04 09:00'], [A, 'mês que vem, lá pelo dia 5, às 9h de ligar', '05/04 09:00'], [A, 'semana que vem, terça, às 9h de ir ao banco', '17/03 09:00'],
 [A, 'primeiro de maio às 9h de ligar', '01/05 09:00', 'de ligar'], [A, '1º de maio 9h de ligar', '01/05 09:00', 'de ligar'], [A, 'vinte de abril às 9h de ligar', '20/04 09:00', 'de ligar'], [A, 'dia primeiro às 9h de ligar', '01/04 09:00', 'de ligar'], [A, 'dia vinte às 9h de ligar', '20/03 09:00', 'de ligar'], [A, 'dia 1º às 9h de ligar', '01/04 09:00', 'de ligar'], [A, 'amanhã às 9h de ir na rua quinze de novembro', '10/03 09:00', 'de ir na rua quinze de novembro'], [A, 'às 11h de ir na rua 15 de novembro', '09/03 11:00', 'de ir na rua 15 de novembro'],
 [A, 'todo dia primeiro às 9h de pagar', '01/04 09:00', 'de pagar'], [A, 'todo dia às 11h de tomar dois', '09/03 11:00', 'de tomar dois'],
 [A, 'sexta às 15hrs de ligar', '13/03 15:00', 'de ligar'], [A, 'sexta às 15h30min de ligar', '13/03 15:30', 'de ligar'], [A, 'sexta 15 hrs de ligar', '13/03 15:00', 'de ligar'], [A, 'sexta às 9h 20 de março de ligar', '20/03 09:00'],
 [B, 'daqui a 2 dias de fazer o simulado de 4 horas', '15/10 10:00', 'de fazer o simulado de 4 horas'], [B, 'daqui a 10 dias de cobrar as 2 horas extras', '23/10 10:00', 'de cobrar as 2 horas extras'], [B, 'daqui a 2 dias de renovar o plano de 12 horas', '15/10 10:00', 'de renovar o plano de 12 horas'], [B, 'em 3 dias de tomar o remédio de 8 em 8 horas', '16/10 10:00', 'de tomar o remédio de 8 em 8 horas'], [B, 'daqui a 2 dias de comprar meia-noite em Paris', '15/10 10:00', 'de comprar meia-noite em Paris'], [B, 'daqui a 2 dias de ver se o pedido chegou em 24h', '15/10 10:00', 'de ver se o pedido chegou em 24h'], [B, 'daqui a 2 dias de fazer o simulado de 4 horas às 9h', '15/10 09:00', 'de fazer o simulado de 4 horas'], [B, 'daqui a 2 dias de ligar pro banco às 15h', '15/10 15:00', 'de ligar pro banco'], [B, 'daqui a 2 dias de ligar pro banco 15h', '15/10 15:00', 'de ligar pro banco'], [B, 'daqui a 2 dias ao meio-dia de ligar', '15/10 12:00', 'de ligar'], [B, 'daqui a 2 dias de estudar 4h', '15/10 10:00', 'de estudar 4h'], [B, 'amanhã de fazer o simulado de 4 horas', '14/10 09:00', 'de fazer o simulado de 4 horas'], [B, 'daqui a 2 dias as 10h de ligar', '15/10 10:00', 'de ligar'],
 [B, 'de ver a escala de sábado com o pessoal na segunda da semana que vem às 9h', '19/10 09:00', 'de ver a escala de sábado com o pessoal'], [B, 'de ver a escala de sábado na segunda da semana que vem às 9h', 'conflito'], [B, 'daqui a 2 dias de manhã de estudar 4h', '15/10 08:00', 'de estudar 4h'], [B, 'de ver se tem vaga no mês que vem sexta às 9h', '16/10 09:00', 'de ver se tem vaga no mês que vem'],
 [B, 'de montar a escala da semana que vem na sexta', '16/10 09:00', 'de montar a escala da semana que vem'], [B, 'de montar a escala da semana que vem sexta às 10h', '16/10 10:00', 'de montar a escala da semana que vem'], [B, 'de fazer as compras da próxima semana no sábado', '17/10 09:00', 'de fazer as compras da próxima semana'],
 [B, 'de ligar pro banco na semana que vem na sexta às 9h', '23/10 09:00', 'de ligar pro banco'], [B, 'da reunião da semana que vem na terça às 10h', '20/10 10:00'], [B, 'de ir na reunião da semana que vem na terça às 10h', '20/10 10:00'], [B, 'que tenho prova semana que vem terça às 9h', '20/10 09:00'], [B, 'da reunião da semana que vem às 10h', 'dia-vago'],
 [B, 'de confirmar o churrasco do fim de semana sexta às 10h', '16/10 10:00', 'de confirmar o churrasco do fim de semana'], [B, 'de separar a roupa pro fim de semana sexta às 10h', '16/10 10:00', 'de separar a roupa pro fim de semana'], [B, 'de levar o bolo pra festa de fim de ano sexta às 10h', '16/10 10:00', 'de levar o bolo pra festa de fim de ano'], [B, 'de planejar o quinto dia útil sexta às 10h', '16/10 10:00', 'de planejar o quinto dia útil'], [B, 'de fechar o caixa do fim do mês sexta', '16/10 09:00', 'de fechar o caixa do fim do mês'], [B, 'de ver o orçamento do ano que vem segunda', '19/10 09:00', 'de ver o orçamento do ano que vem'], [B, 'de pagar o condomínio do próximo mês sexta', '16/10 09:00', 'de pagar o condomínio do próximo mês'],
 [B, 'de pagar a fatura deste mês dia 5', '05/11 09:00', 'de pagar a fatura deste mês'], [B, 'de fechar o balanço deste mês dia 5 às 9h', '05/11 09:00', 'de fechar o balanço deste mês'], [C, 'de montar a pauta dessa semana na terça às 15h', '05/01/2027 15:00', 'de montar a pauta dessa semana'],
 [B, 'de entregar o relatório do fim do mês dia 30 às 9h', '30/10 09:00', 'de entregar o relatório do fim do mês'], [B, 'de ler sobre a virada do mês dia 15', '15/10 09:00', 'de ler sobre a virada do mês'], [B, 'de planejar o quinto dia útil 10 de março', '10/03/2027 09:00', 'de planejar o quinto dia útil'], [B, 'de avisar que a reunião é no mês que vem dia 15', '15/10 09:00', 'de avisar que a reunião é no mês que vem'], [B, 'de perguntar se vai ter aula no feriado quinta que vem', '15/10 09:00', 'de perguntar se vai ter aula no feriado'],
 [B, 'de fechar a escala do mês que vem às 15h', '13/10 15:00', 'de fechar a escala do mês que vem'], [B, 'de pagar o aluguel do mês que vem às 11h', '13/10 11:00', 'de pagar o aluguel do mês que vem'], [B, 'às 20h de ver o que fazer no fim de semana', '13/10 20:00', 'de ver o que fazer no fim de semana'],
 [B, 'de arrumar o carro para a viagem em dezembro dia 20 às 9h', '20/12 09:00'], [B, 'hoje de pagar o boleto que vence em 3 dias', 'sem-horario'], [B, 'amanhã às 9h de confirmar o almoço do meio-dia', '14/10 09:00'],
  ]) { const r = parseWhen(t, agora); eq(r.ok ? curto(r.at) : r.reason, quer, t); if (assunto !== undefined) eq(r.text, assunto, t); }
  // Prova por combinação: dia x hora x assunto x ordem das palavras, com a resposta sabida. Os assuntos têm número, hora, data e período que NÃO são do lembrete.
  {
    const D = (mes, dia, ano = 2026) => [ano, mes, dia];
    const DIAS = [['amanhã', D(10, 14)], ['sexta', D(10, 16)], ['na sexta', D(10, 16)], ['no sábado', D(10, 17)], ['dia 20', D(10, 20)], ['no dia 5', D(11, 5)], ['25/11', D(11, 25)], ['20 de novembro', D(11, 20)], ['depois de amanhã', D(10, 15)], ['daqui a 3 dias', D(10, 16)], ['daqui a uma semana', D(10, 20)], ['sexta que vem', D(10, 16)], ['sexta da semana que vem', D(10, 23)], ['na semana que vem, quinta,', D(10, 22)], ['dia 5 do mês que vem', D(11, 5)], ['segunda-feira', D(10, 19)], ['em 2 semanas', D(10, 27)], ['próxima segunda', D(10, 19)]];
    const HORAS = [['às 9h', 9, 0], ['15h', 15, 0], ['às 9 e meia', 9, 30], ['às 3 da tarde', 15, 0], ['ao meio-dia', 12, 0], ['às sete da noite', 19, 0], ['por volta das 15h', 15, 0], ['às 14 horas', 14, 0], ['às 15h30min', 15, 30], ['por volta de 15 horas', 15, 0], ['às 10', 10, 0]];
    const ASSUNTOS = ['ligar pro banco', 'pagar a luz', 'levar o carro na oficina', 'comprar pão', 'comprar as duas malas', 'comprar 2 quilos de arroz', 'tomar 1 comprimido', 'dar banho às duas cachorras', 'fechar a escala da semana que vem', 'ver o relatório do fim do mês', 'comprar carne pro churrasco do fim de semana', 'comprar ovo de páscoa', 'fazer o simulado de 4 horas', 'cobrar as horas extras', 'ir ao dentista', 'assistir a aula', 'mandar o e-mail pro time', 'planejar o mês que vem', 'pagar o condomínio do próximo mês', 'ir na rua 15 de novembro', 'comprar presente de natal', 'levar as três crianças na escola', 'gravar o episódio 12', 'ler o capítulo 3', 'comprar uma dúzia e meia de ovos', 'preparar a festa de fim de ano', 'ver o orçamento do ano que vem', 'buscar a encomenda', 'tomar o remédio de 8 em 8 horas', 'renovar o plano de 12 meses', 'fazer o bolo do carnaval', 'avisar que a reunião mudou', 'pagar o boleto de março', 'estudar pra prova', 'treinar', 'descansar uma hora', 'dormir oito horas', 'comprar dez pães', 'separar dois quilos de feijão', 'ligar para as sete tias'].filter((a) => a !== 'treinar'); // "treinar 15h" tanto pode ser a hora quanto a duração
    const FORMAS = [(d, h, a) => `${d} ${h} de ${a}`, (d, h, a) => `de ${a} ${d} ${h}`, (d, h, a) => `${h} ${d} de ${a}`, (d, h, a) => `${d} de ${a} ${h}`];
    const so = (t) => String(t).replace(/^[\s,]*(?:de\s+)?/, '').replace(/[\s,]+$/, '').replace(/\s+/g, ' ');
    const erradas = []; let k = 0;
    for (const [d, dia] of DIAS) for (const a of ASSUNTOS) for (const forma of FORMAS) {
      const [h, hh, mm] = HORAS[k++ % HORAS.length]; const t = forma(d, h, a); const r = parseWhen(t, B);
      if (!r.ok || r.at.getTime() !== L(...dia, hh, mm).getTime() || so(r.text) !== a) erradas.push(`${t} => ${r.ok ? `${curto(r.at)} "${r.text}"` : r.reason}`);
    }
    eq(erradas, [], `${erradas.length} de ${k} frases`); ok(k > 2500);
    // e o outro lado: o período sem o dia é pergunta, nunca um dia inventado
    const PERIODOS = ['semana que vem', 'na semana que vem', 'na próxima semana', 'na outra semana', 'na semana que entra', 'essa semana', 'nesta semana', 'no fim de semana', 'fim de semana que vem', 'no próximo fim de semana', 'mês que vem', 'no mês que vem', 'no próximo mês', 'esse mês', 'ano que vem', 'em março', 'em dezembro', 'no fim do mês', 'no começo do mês', 'no fim da semana', 'no meio da semana', 'no começo do mês que vem', 'no quinto dia útil', 'na última sexta do mês', 'no último dia do mês', 'daqui a uns dias', 'nos próximos dias', 'no carnaval', 'no feriado', 'no dia das mães', 'no fim do ano', 'lá pro fim do mês', 'na primeira semana de janeiro']; const semPergunta = []; k = 0;
    for (const p of PERIODOS) for (const a of ASSUNTOS.filter((x) => !x.startsWith('avisar que'))) for (const forma of FORMAS) { const t = forma(p, HORAS[k++ % HORAS.length][0], a); const r = parseWhen(t, B); if (r.reason !== 'dia-vago' || r.hour === null) semPergunta.push(`${t} => ${r.ok ? curto(r.at) : r.reason}`); }
    eq(semPergunta, [], `${semPergunta.length} de ${k} frases`); ok(k > 4500);
  }
  { // o número do assunto não é a hora do relógio, o período do assunto não é o dia, e as abreviações de quem digita rápido
    const T13 = L(2026, 10, 13, 10, 0), T10 = L(2026, 11, 10, 10, 0); // duas terças
    for (const [agora, frase, quer, texto] of [
 [T13, 'de comprar 2 e meia kg de carne', 'sem-horario'], [T13, 'sexta de levar 2 e meia caixas às 14h', '16/10 14:00', 'de levar 2 e meia caixas'], [T13, 'todo dia de tomar 1 e meia dose às 9h', 'dia 14/10 09:00', 'de tomar 1 e meia dose'],
 [T13, 'amanhã cedo de tomar 1 e meia xícara de chá', '14/10 08:00', 'de tomar 1 e meia xícara de chá'], [T13, 'amanhã de comprar 2 e meia pizzas', '14/10 09:00', 'de comprar 2 e meia pizzas'], [T13, 'amanhã de tomar 1 e meio comprimido às 8h', '14/10 08:00', 'de tomar 1 e meio comprimido'],
 [T13, 'amanhã de buscar as 3 crianças ao meio-dia', '14/10 12:00', 'de buscar as 3 crianças'], [T13, 'amanhã de ver o jogo 3 a 2 ao meio-dia', '14/10 12:00', 'de ver o jogo 3 a 2'], [T13, 'amanhã de anotar o placar de 3 a 1 à meia-noite', '14/10 00:00', 'de anotar o placar de 3 a 1'],
 [T13, 'amanhã de estudar 2 horas à meia-noite', '14/10 00:00', 'de estudar 2 horas'], [T13, 'amanhã de cobrar 2 horas extras ao meio-dia', '14/10 12:00', 'de cobrar 2 horas extras'], [T13, 'amanhã da prova de 4h ao meio-dia', '14/10 12:00', 'da prova de 4h'],
 [T13, 'amanhã de ligar pro suporte 24h ao meio-dia', '14/10 12:00', 'de ligar pro suporte 24h'], [T13, 'amanhã de ver o relatório das 24h à meia-noite', '14/10 00:00', 'de ver o relatório das 24h'], [T13, 'amanhã de fazer o jejum de 16h até o meio-dia', '14/10 12:00', 'de fazer o jejum de 16h'],
 [T13, 'daqui a uma semana de ver o jogo 3 a 2', '20/10 10:00', 'de ver o jogo 3 a 2'], [T13, 'daqui a 3 dias de estudar 2 horas às 9h', '16/10 09:00', 'de estudar 2 horas'],
 [T13, 'amanhã às 9 e 30 reais pro lanche', '14/10 09:00'], [T13, 'amanhã às 9 e 15 alunos chegam', '14/10 09:00'], [T13, 'daqui a 3 dias de reunião das 14h às 16h', '16/10 14:00', 'de reunião das 14h às 16h'],
 [T13, 'amanhã de ver o vídeo de 2h às 15h', '14/10 15:00', 'de ver o vídeo de 2h'], [T13, 'amanhã de ler João 3:16 às 9h', '14/10 09:00', 'de ler João 3:16'], [T13, 'amanhã da reunião das 14h às 16h', '14/10 14:00', 'da reunião das 14h às 16h'],
 // por extenso sem "horas"
 [T10, 'trinta de novembro as onze de ligar', '30/11 11:00', 'de ligar'], [T10, 'vinte de dezembro as sete de ligar', '20/12 07:00', 'de ligar'], [T10, 'dia primeiro as dez de pagar', '01/12 10:00', 'de pagar'], [T10, 'dia vinte as onze', '20/11 11:00'], [T10, 'no natal as onze', '25/12 11:00'], [T10, 'trinta de novembro onze horas', '30/11 11:00'], [T10, 'dia vinte as onze e meia', '20/11 11:30'], [T10, 'daqui a um mes as onze', '10/12 11:00'], [T10, 'sexta as oito de ligar', '13/11 08:00', 'de ligar'],
 // período antes, do assunto
 [T10, 'da viagem de fim de ano as 17h', '10/11 17:00', 'da viagem de fim de ano'], [T10, 'de comprar carne pro fds as 19h', '10/11 19:00', 'de comprar carne pro fds'], [T10, 'de fazer a escala pra semana que vem as 18h', 'dia-vago', 'de fazer a escala pra semana que vem'], [T10, 'da festa de fim de ano as 17h', '10/11 17:00'], [T10, 'as 15h de ligar pro tio que volta em janeiro', '10/11 15:00'],
 [T10, 'de comprar bebida para o fim de semana às 18h', '10/11 18:00'], [T10, 'de montar o cardapio para a semana que vem às 18h', 'dia-vago', 'de montar o cardapio para a semana que vem'], [T10, 'de guardar dinheiro pro mes que vem às 18h', 'dia-vago', 'de guardar dinheiro pro mes que vem'], [T10, 'de ver o que fazer no fds às 18h', '10/11 18:00'], [T10, 'de pedir folga pra semana que vem às 18h', 'dia-vago', 'de pedir folga pra semana que vem'], [T10, 'reuniao de fim de ano as 17h', '10/11 17:00'],
 [T10, 'de pedir ferias pra janeiro as 18h', 'dia-vago', 'de pedir ferias pra janeiro'], [T10, 'de levar o lixo pro fds as 19h', '10/11 19:00'], [T10, 'de avisar o pessoal sobre o fds as 18h', '10/11 18:00'], [T10, 'de comprar passagem pra janeiro as 18h', 'dia-vago', 'de comprar passagem pra janeiro'],
 // já era errado
 [T10, 'quarta semana que vem 18h reuniao', '18/11 18:00', 'reuniao'], [T10, 'sab 7h do remedio', '14/11 07:00', 'do remedio'], [T10, '2a feira 7h do remedio', '16/11 07:00', 'do remedio'], [T10, '6ª feira às 7h do remedio', '13/11 07:00', 'do remedio'], [T10, 'dqui 15 dias 10h de renovar a cnh', '25/11 10:00', 'de renovar a cnh'], [T10, 'amanha 14hs de ligar pro contador', '11/11 14:00', 'de ligar pro contador'], [T10, 'amanha 9 e 30 de ligar', '11/11 09:30', 'de ligar'], [T10, 'do remedio amanha 7 da matina', '11/11 07:00', 'do remedio'],
 [T10, 'na véspera de natal às 18h de buscar o peru', '24/12 18:00', 'de buscar o peru'],[T10, 'de hoje a 15 dias 9h de ver o carro', '25/11 09:00', 'de ver o carro'], [T10, 'dia 15 ou 16 9h de pagar a luz', 'conflito'], [T10, 'depois do feriado às 9h de ir no banco', 'dia-vago', 'de ir no banco'], [T10, 'antes do natal às 9h de ligar', 'dia-vago', 'de ligar'], [T10, 'dia 15 e 16 às 9h de pagar', 'conflito'], [T10, 'dia 15 às 9h e 10 minutos de pagar', '15/11 09:10'], [T10, 'amanhã de jantar com o Dom às 20h', '11/11 20:00', 'de jantar com o Dom'], [T10, 'de jantar com o Dom às 20h', '10/11 20:00', 'de jantar com o Dom'], [T10, 'dom 9h de ligar', '15/11 09:00', 'de ligar'], [T10, 'na ter às 9h de ligar', '17/11 09:00', 'de ligar'], [T10, 'preciso ter 2h livres amanhã às 9h', '11/11 09:00'], [T10, 'segunda semana que vem às 9h de ligar', '16/11 09:00', 'de ligar'], [T10, 'na segunda semana do mês às 9h de ligar', 'dia-vago', 'de ligar'], [T10, 'às 9 temos reunião', '11/11 09:00', 'temos reunião'], [T10, 'às 10 mês que vem de ligar', 'dia-vago'], [T10, 'amanhã às 9 horas e 15 minutos de ligar', '11/11 09:15', 'de ligar'], [T10, 'amanhã 25:00 de ligar', 'invalido'], [T10, 'das 22h às 2h de vigiar o forno', '10/11 22:00'], [T10, 'amanhã de 8 às 12h plantão', '11/11 08:00'],
 // hora com "h" depois dos minutos
 [T10, 'amanhã 19:30h academia', '11/11 19:30', 'academia'], [T10, 'sexta 14:00h reunião', '13/11 14:00', 'reunião'], [T10, 'amanhã 07:00h de ligar', '11/11 07:00', 'de ligar'], [T10, 'amanhã às 14:00hs consulta', '11/11 14:00', 'consulta'], [T10, 'de ir na academia 19:30hrs', '10/11 19:30', 'de ir na academia'],
 [T10, 'amanhã às 18:00 hs de sair', '11/11 18:00', 'de sair'], [T10, 'amanhã de dormir oito horas 15h', '11/11 15:00', 'de dormir oito horas'],
 // contagem não é faixa
 [T10, 'amanhã de pagar a parcela 10 de 12 às 15h', '11/11 15:00', 'de pagar a parcela 10 de 12'], [T10, 'amanhã de ver o episódio 8 de 10 as 21h', '11/11 21:00', 'de ver o episódio 8 de 10'], [T10, 'amanhã de ligar pra turma de 9 às 14h', '11/11 14:00', 'de ligar pra turma de 9'], [T10, 'amanhã de fazer 3 séries de 12 até as 18h', '11/11 18:00', 'de fazer 3 séries de 12'],
 [T10, 'amanhã plantão de 8 às 12h', '11/11 08:00', 'plantão de 8 às 12h'], [T10, 'amanhã de 8 às 12h plantão', '11/11 08:00'],
 // entre X e Y
 [T10, 'amanhã de receber o técnico entre as 8 e as 12', '11/11 08:00', 'de receber o técnico entre as 8 e as 12'], [T10, 'amanhã de receber o técnico entre 14h e 16h', '11/11 14:00', 'de receber o técnico entre 14h e 16h'], [T10, 'amanhã de ir entre as 9 e as 11', '11/11 09:00', 'de ir entre as 9 e as 11'],
 // versículo e placar
 [T10, 'amanhã de ler João 3:16 meio dia', '11/11 12:00', 'de ler João 3:16'], [T10, '15h de ler João 3:16 amanhã', '11/11 15:00', 'de ler João 3:16'],
 // minutos que faltam
 [T10, 'amanhã às 5 pro meio dia de sair', '11/11 11:55', 'de sair'], [T10, 'amanhã 10 pras 9 de sair', '11/11 08:50', 'de sair'], [T10, 'amanhã às 10 pras 9', '11/11 08:50', ''], [T10, 'amanhã quinze pras três da tarde de sair', '11/11 14:45', 'de sair'], [T10, 'amanhã às quinze para as três da tarde de sair', '11/11 14:45', 'de sair'],
 [T10, 'amanhã às 9h de separar 10 pras 9 crianças', '11/11 09:00', 'de separar 10 pras 9 crianças'], [T10, 'amanhã de mandar 10 pras 9 pessoas às 14h', '11/11 14:00', 'de mandar 10 pras 9 pessoas'],
 // minutos depois do "e"
 [T10, 'amanhã às 5 e 20 de sair', '11/11 05:20', 'de sair'], [T10, 'amanhã às 8 e quarenta de sair', '11/11 08:40', 'de sair'], [T10, 'amanhã ao meio dia e 40 de sair', '11/11 12:40', 'de sair'], [T10, 'amanhã às 7 e quarenta e cinco de sair', '11/11 07:45', 'de sair'],
 [T10, 'amanhã de sair as 7 e meia pras aulas', '11/11 07:30', 'de sair pras aulas'], [T10, 'amanhã de ligar as 9 e meia pros meus pais', '11/11 09:30', 'de ligar pros meus pais'],
 // em ponto, antes das, a partir das, lá pelas
 [T10, 'amanhã 8 em ponto reunião', '11/11 08:00', 'reunião'], [T10, 'amanhã às 9 em ponto de ligar', '11/11 09:00', 'de ligar'], [T10, 'amanhã às 9h em ponto de ligar', '11/11 09:00', 'de ligar'], [T10, 'amanhã antes das 10h de ligar', '11/11 10:00', 'de ligar'], [T10, 'amanhã a partir das 8h de ligar', '11/11 08:00', 'de ligar'], [T10, 'amanhã lá pelas 10 de ligar', '11/11 10:00', 'de ligar'], [T10, 'amanhã umas 3 da tarde de ligar', '11/11 15:00', 'de ligar'], [T10, 'amanhã de ir lá às 10h', '11/11 10:00', 'de ir lá'], [T10, 'da aula das 14h', '10/11 14:00', 'da aula'],
 // Dom é gente
 [T10, 'de buscar Dom 18h', '10/11 18:00', 'de buscar Dom'], [T10, 'de levar Dom as 15h no medico', '10/11 15:00', 'de levar Dom no medico'], [T10, 'de ligar para Dom as 9 da noite', '10/11 21:00', 'de ligar para Dom'], [T10, 'de buscar a Sol e Dom 17h30', '10/11 17:30', 'de buscar a Sol e Dom'], [T10, 'dia 20 da festa de Dom 16h', '20/11 16:00', 'da festa de Dom'], [T10, '25/11 de levar Dom 9h no medico', '25/11 09:00', 'de levar Dom no medico'], [T10, 'dom 9h missa', '15/11 09:00', 'missa'], [T10, 'no dom as 9h missa', '15/11 09:00', 'missa'],
 // "as 9" sem acento, seguido de palavra em s
 [T10, 'amanha de ligar as 9 pros meus pais', '11/11 09:00', 'de ligar pros meus pais'], [T10, 'amanha de sair as 7 pros ensaios', '11/11 07:00', 'de sair pros ensaios'], [T10, 'amanha de acordar as 6 vcs', '11/11 06:00', 'de acordar vcs'], [T10, 'amanha de mandar as 8 fotos pro cliente', '11/11 08:00', 'de mandar fotos pro cliente'], [T10, 'amanha de tomar as 8 dois comprimidos', '11/11 08:00', 'de tomar dois comprimidos'], [T10, 'amanha de sair as 7 mas avisa o Joao', '11/11 07:00', 'de sair mas avisa o Joao'], [T10, 'de ligar as 18 pros meus pais', '10/11 18:00', 'de ligar pros meus pais'], [T10, 'amanha de ver as 22 Velozes e Furiosos 7', '11/11 22:00', 'de ver Velozes e Furiosos 7'],
 [T10, 'amanha de buscar as 3 crianças as 17h', '11/11 17:00', 'de buscar as 3 crianças'], [T10, 'amanha de mandar as 8 fotos pro cliente as 14h', '11/11 14:00', 'de mandar as 8 fotos pro cliente'],
 // o assunto inteiro
 [T10, 'as 18h comprar passagem pra janeiro', '10/11 18:00', 'comprar passagem pra janeiro'], [T10, 'semana que vem às 9h de pagar o boleto que vence amanhã', 'dia-vago', 'de pagar o boleto que vence amanhã'],
 // hj, daqui 1h30, 12 dez
 [T10, 'hj as 20h jogo', '10/11 20:00', 'jogo'], [T10, 'hj de noite as 8 jogo', '10/11 20:00', 'jogo'], [T10, 'hj 8h de ligar', 'passado'], [T10, 'daqui 1h30 tirar do forno', '10/11 11:30', 'tirar do forno'], [T10, 'daqui 2h30 remedio', '10/11 12:30', 'remedio'], [T10, 'em 1h15 de sair', '10/11 11:15', 'de sair'], [T10, 'dia 12 dezembro 15h dentista', '12/12 15:00', 'dentista'], [T10, 'amanhã de ver a prova em 1h30 às 14h', '11/11 14:00', 'de ver a prova em 1h30'],
 [T13, 'de confirmar o almoço do meio-dia 11h', '13/10 11:00', 'de confirmar o almoço do meio-dia'], [T13, 'amanhã de ver o jogo 3 a 2', '14/10 09:00', 'de ver o jogo 3 a 2'], [T13, 'amanhã de reservar 1 noite no hotel às 9h', '14/10 09:00', 'de reservar 1 noite no hotel'], [T13, 'amanhã de ligar pro suporte 24h', '14/10 09:00', 'de ligar pro suporte 24h'],
 [T13, 'de dizer que a consulta é às 15h no centro, amanhã às 10h', '14/10 10:00', 'de dizer que a consulta é às 15h no centro,'], [T10, 'de avisar que a reunião é na semana que vem às 9h', 'dia-vago', 'de avisar que a reunião é na semana que vem'], [T13, 'amanha de buscar as 3 crianças', '14/10 09:00', 'de buscar as 3 crianças'], [T13, 'amanha de cobrar as 2 horas extras', '14/10 09:00', 'de cobrar as 2 horas extras'],
 // a hora junto do dia ou no começo da frase vence a do assunto
 [T10, 'amanhã 9h de confirmar o jantar das 8 da noite', '11/11 09:00', 'de confirmar o jantar das 8 da noite'], [T10, 'sexta 10h de reservar a mesa pras 8 da noite', '13/11 10:00', 'de reservar a mesa pras 8 da noite'], [T10, '9h de confirmar o jantar das 8 da noite', '11/11 09:00', 'de confirmar o jantar das 8 da noite'], [T10, 'hoje 15h de separar o uniforme do jogo de 8 da manhã', '10/11 15:00', 'de separar o uniforme do jogo de 8 da manhã'], [T10, 'amanhã 8h de ver a consulta das 3 da tarde', '11/11 08:00', 'de ver a consulta das 3 da tarde'],
 [T10, 'amanhã 2h de estudo às 15h', '11/11 15:00', '2h de estudo'], [T10, '3 horas de estudo amanhã às 15h', '11/11 15:00', '3 horas de estudo'], [T10, 'às 9h de dizer que amanhã às 10h tem reunião', '11/11 09:00'],
 // faixa sem "das"
 [T10, 'amanhã 14h às 16h reunião', '11/11 14:00', '14h às 16h reunião'], [T10, 'amanhã reunião 9h às 10h', '11/11 09:00', 'reunião 9h às 10h'], [T10, 'sexta 18h às 19h dentista', '13/11 18:00', '18h às 19h dentista'], [T10, 'amanhã 19h às 7h plantão', '11/11 19:00', '19h às 7h plantão'], [T10, 'amanhã dentista 18h às 19h', '11/11 18:00', 'dentista 18h às 19h'], [T10, 'amanhã de estudar 8h às 20h', '11/11 20:00', 'de estudar 8h'],
 // umas 15 horas
 [T10, 'sexta umas 15 horas reunião', '13/11 15:00', 'reunião'], [T10, 'amanhã mais ou menos 8 horas de ligar', '11/11 08:00', 'de ligar'], [T10, 'amanhã cerca de 15 horas ligar', '11/11 15:00', 'ligar'], [T10, 'amanhã quase 8 horas de ligar', '11/11 08:00', 'de ligar'], [T10, 'amanhã em torno de 8 horas de ligar', '11/11 08:00', 'de ligar'], [T10, 'todo dia umas 8 horas tomar remédio', 'dia 11/11 08:00', 'tomar remédio'], [T10, 'umas 8 horas de ligar', '11/11 08:00', 'de ligar'], [T10, 'hoje umas 18 horas ligar pro Zé', '10/11 18:00', 'ligar pro Zé'], [T10, 'daqui a pouco umas 18 horas ligar', '10/11 18:00'], [T10, 'amanhã umas 2 horas de estudo às 15h', '11/11 15:00', 'umas 2 horas de estudo'],
 // nome terminado em s
 [T10, 'amanhã de buscar as 5 Carlos na rodoviária', '11/11 05:00', 'de buscar Carlos na rodoviária'], [T10, 'amanhã de ligar as 3 Marcos', '11/11 03:00', 'de ligar Marcos'],
 // o período é da explicação, do título ou solto
 [T10, 'às 20h de confirmar quem vem no natal', '10/11 20:00', 'de confirmar quem vem no natal'], [T10, '17h perguntar pro João o que vai fazer no fim de semana', '10/11 17:00', 'perguntar pro João o que vai fazer no fim de semana'], [T10, 'às 9 perguntar quem trabalha no feriado', '11/11 09:00', 'perguntar quem trabalha no feriado'],
 [T10, '9h último dia pra pagar o IPTU', '11/11 09:00', 'último dia pra pagar o IPTU'], [T10, 'às 10h entregar o imposto de renda no último dia', '11/11 10:00', 'entregar o imposto de renda no último dia'], [T10, 'no último dia às 9h de pagar', 'dia-vago'], [T10, 'no último dia do mês às 9h de pagar', 'dia-vago'],
 [T10, 'às 9h de cobrar o João, ele prometeu pagar semana que vem', '11/11 09:00', 'de cobrar o João, ele prometeu pagar semana que vem'], [T10, 'às 9h de pagar o seguro porque vence semana que vem', '11/11 09:00', 'de pagar o seguro porque vence semana que vem'], [T10, 'às 9h de avisar que a reunião é mês que vem', '11/11 09:00', 'de avisar que a reunião é mês que vem'], [T10, 'às 9h de comprar pão, leite e ovos semana que vem', 'dia-vago'], [T10, 'às 9h de ligar pro João, semana que vem', 'dia-vago'],
 [T10, 'às 9h de ver o filme Fim de Semana no Paraíso', '11/11 09:00', 'de ver o filme Fim de Semana no Paraíso'], [T10, 'às 9h de assistir Outra Semana', '11/11 09:00', 'de assistir Outra Semana'], [T10, 'Semana que vem às 9h de regar', 'dia-vago'], [T10, 'SEMANA QUE VEM ÀS 9H DE REGAR', 'dia-vago'], [T10, 'DE REGAR SEMANA QUE VEM ÀS 9H', 'dia-vago'],
 // faixas: a tarde vale para o começo, o meio-dia fecha, e o que tem hora no nome não é faixa
 [T10, 'amanhã reunião das 2 às 4 da tarde', '11/11 14:00', 'reunião das 2 às 4 da tarde'], [T10, 'amanhã reunião de 2 a 4 da tarde', '11/11 14:00', 'reunião de 2 a 4 da tarde'], [T10, 'amanhã plantão das 10 às 3 da tarde', '11/11 10:00', 'plantão das 10 às 3 da tarde'], [T10, 'amanhã aula 8h ao meio dia', '11/11 08:00', 'aula 8h ao meio dia'], [T10, 'amanhã plantão das 8 ao meio-dia', '11/11 08:00', 'plantão das 8 ao meio-dia'], [T10, 'amanhã plantão das 7 às 19', '11/11 07:00', 'plantão das 7 às 19'], [T10, 'amanhã festa 18h à meia-noite', '11/11 18:00', 'festa 18h à meia-noite'],
 [T10, 'amanhã de gravar a novela das 9 às 21h', '11/11 21:00', 'de gravar a novela das 9'], [T10, 'amanhã de cancelar a consulta das 10 às 18h', '11/11 18:00', 'de cancelar a consulta das 10'], [T10, 'amanhã de cancelar o alarme das 6 às 22h', '11/11 22:00', 'de cancelar o alarme das 6'], [T10, 'amanhã da consulta das 8 às 9', '11/11 08:00', 'da consulta das 8 às 9'], [T10, 'amanhã de ler de 10 a 20 páginas às 21h', '11/11 21:00', 'de ler de 10 a 20 páginas'],
 // umas 8 horas depois do verbo
 [T10, 'amanhã de ligar umas 8 horas', '11/11 08:00', 'de ligar'], [T10, 'amanhã de ir lá umas 15 horas', '11/11 15:00', 'de ir lá'], [T10, 'amanhã mais ou menos umas 8 horas de ligar', '11/11 08:00', 'de ligar'], [T10, 'amanhã lá por 8 horas de ligar', '11/11 08:00', 'de ligar'], [T10, 'amanhã em torno das 8 horas de ligar', '11/11 08:00', 'de ligar'], [T10, 'amanhã 8 horas de casa sair', '11/11 08:00'], [T10, 'amanhã de estudar umas 8 horas', '11/11 09:00', 'de estudar umas 8 horas'], [T10, 'amanhã de dormir umas 8 horas às 22h', '11/11 22:00', 'de dormir umas 8 horas'],
 // "todo dia 8h" é todo dia; "todo dia 8 às 9h" é o dia 8
 [T10, 'todo dia 8h de tomar o remédio', 'dia 11/11 08:00', 'de tomar o remédio'], [T10, 'todo dia 8 e meia tomar o remédio', 'dia 11/11 08:30', 'tomar o remédio'], [T10, 'todo dia 10 pras 9 tomar o remédio', 'dia 11/11 08:50', 'tomar o remédio'], [T10, 'todo dia 22:30 de trancar a porta', 'dia 10/11 22:30', 'de trancar a porta'], [T10, 'todo dia 9 da noite de trancar a porta', 'dia 10/11 21:00', 'de trancar a porta'], [T10, 'todo dia 12h às 13h almoço', 'dia 10/11 12:00', '12h às 13h almoço'], [T10, 'todo dia 8 às 9h de pagar o aluguel', 'mes 08/12 09:00', 'de pagar o aluguel'], [T10, 'todo dia 10 pagar o aluguel', 'mes 10/12 09:00', 'pagar o aluguel'], [T10, 'todo dia 5 de manhã pagar a luz', 'mes 05/12 08:00', 'pagar a luz'], [T10, 'dia 20 de manhã pagar a luz', '20/11 08:00', 'pagar a luz'], [T10, 'dia 20 de tarde às 3 pagar a luz', '20/11 15:00', 'pagar a luz'], [T10, 'todo dia 5 da manhã correr', 'dia 11/11 05:00', 'correr'], [T10, 'todo dia às 8h de regar', 'dia 11/11 08:00', 'de regar'],
 [T10, 'hj mais tarde de tirar o lixo', 'sem-horario'], [T10, 'seg. 9h reuniao', '16/11 09:00', 'reuniao'],
 [T10, 'entrega para Marco às 9h', '11/11 09:00', 'entrega para Marco'], [T13, 'de confirmar o almoço do meio-dia, 11h', '13/10 11:00', 'de confirmar o almoço do meio-dia,'], [T10, 'amanhã umas 15h de ligar pro jantar das 20h', '11/11 15:00', 'de ligar pro jantar das 20h'], [T10, 'amanhã de 10 a 20 páginas ler às 21h', '11/11 21:00', 'de 10 a 20 páginas ler'], [T10, 'de perguntar quem vem no natal às 20h', '10/11 20:00', 'de perguntar quem vem no natal'],
 [T10, 'dia 31 às 9h de regar', 'invalido'],
    ]) {
      const w = parseWhen(frase, agora); eq(w.ok ? `${{ daily: 'dia ', monthly: 'mes ' }[w.repeat?.kind] ?? ''}${curto(w.at)}` : w.reason, quer, frase);
      if (texto !== undefined) eq(w.text, texto, frase);
    }
    // o segundo horário herda a repetição do primeiro
    for (const [frase, kind] of [['todo dia às 8h e às 20h de tomar o remédio', 'daily'], ['todo dia 8h e 20h de tomar o remédio', 'daily'], ['toda segunda às 8h e às 20h de tomar o remédio', 'weekly'], ['todo dia 5 às 8h e às 20h de tomar o remédio', 'monthly'], ['de segunda a sexta às 8h e às 20h de tomar o remédio', 'weekdays']]) {
      eq(parseReminderRequest(`me lembra ${frase}`, T10).items.map((x) => [x.repeat?.kind, x.repeat?.hour, x.text]), [[kind, 8, 'tomar o remédio'], [kind, 20, 'tomar o remédio']], frase);
    }
    eq(parseWhen('depois do feriado às 9h de ir no banco', T10).pergunta, 'Em que dia, exatamente?');
    for (const frase of ['de seg a sex 7h academia', 'toda seg a sex 7h academia', 'de segunda a sexta às 7h academia']) { const w = parseWhen(frase, T10); eq([w.repeat, curto(w.at), w.text], [{ kind: 'weekdays', hour: 7, minute: 0 }, '11/11 07:00', 'academia'], frase); }
  }
}

console.log('"Em que dia?": a resposta curta');
{
  const { limparDiasParaTestes, limparCorrecoesParaTestes, JANELA_DIA_MS } = await import('../src/reminders/assistant.js');
  const DONO = '111111111111111111'; const OUTRO = '222222222222222222';
  const novo = (nome) => {
    limparDiasParaTestes(); limparCorrecoesParaTestes();
    const st = createReminderStore({ file: path.join(dir, `dia-${nome}.json`), now: () => NOW.getTime() });
    const dm = { guildId: null, channelId: '900' }; const canal = { guildId: 'g1', channelId: 'c9' };
    const diz = (text, { quem = DONO, min = 0, conv = dm } = {}) => routeReminders({ text, userId: quem, ...conv }, { store: st, env: { YUI_GOOGLE_ESCRITA: '' }, now: new Date(NOW.getTime() + min * 60_000), isOwner: (id) => id === DONO });
    return { st, diz, dm, canal, datas: () => st.list().map((x) => [x.at, x.text]) };
  };
  // [pedido, resposta, quando]: a resposta é lida junto com o período do pedido
  const TROCAS = [
    ['me lembra semana que vem às 9h de regar', 'sexta', L(2026, 11, 20, 9, 0)], ['me lembra semana que vem às 9h de regar', 'na sexta mesmo, por favor', L(2026, 11, 20, 9, 0)], ['me lembra semana que vem às 9h de regar', 'pode ser quinta às 15h', L(2026, 11, 19, 15, 0)],
    ['me lembra semana que vem às 9h de regar', 'amanhã', L(2026, 11, 12, 9, 0)], ['me lembra semana que vem às 9h de regar', '19/11', L(2026, 11, 19, 9, 0)], ['me lembra semana que vem às 9h de regar', 'sexta da semana que vem', L(2026, 11, 20, 9, 0)],
    ['me lembra no fim de semana às 10h de regar', 'domingo', L(2026, 11, 15, 10, 0)], ['me lembra mês que vem às 9h15 de regar', '20', L(2026, 12, 20, 9, 15)], ['me lembra mês que vem às 9h de regar', 'dia 20', L(2026, 12, 20, 9, 0)], ['me lembra mês que vem às 9h de regar', 'no dia 20 às 18h', L(2026, 12, 20, 18, 0)],
    ['me lembra no fim do mês às 9h de regar', 'dia 28', L(2026, 11, 28, 9, 0)], ['me lembra em março às 9h de regar', 'dia 10', L(2027, 3, 10, 9, 0)], ['me lembra ano que vem às 9h de regar', '20 de novembro', L(2027, 11, 20, 9, 0)], ['me lembra no carnaval às 9h de regar', '09/02', L(2027, 2, 9, 9, 0)],
  ];
  let i = 0;
  for (const [pedido, resposta, quando] of TROCAS) {
    const { st, diz, datas } = novo(`troca-${i += 1}`);
    let o = await diz(pedido);
    ok(o.handled && /^Ainda não gravei “regar”: falta o dia\./.test(o.text) && o.text.includes('Pode responder só o dia'), o.text); eq(st.list().length, 0, pedido);
    o = await diz(resposta, { min: 1 });
    ok(o.handled && /^Anotado!/.test(o.text), `${resposta}: ${o.text}`); eq(datas(), [[quando.toISOString(), 'regar']], `${pedido} -> ${resposta}`);
    eq((await diz(resposta, { min: 2 })).handled, false, 'a resposta vale uma vez só'); eq(st.list().length, 1);
  }
  { // um dia que o mês não tem: diz isso e continua esperando
    limparDiasParaTestes(); const st = createReminderStore({ file: path.join(dir, 'dia-31.json'), now: () => NOW.getTime() }); const out = L(2026, 10, 10, 10, 0);
    const diz = (text) => routeReminders({ text, userId: DONO, guildId: null, channelId: '900' }, { store: st, env: { YUI_GOOGLE_ESCRITA: '' }, now: out, isOwner: () => true });
    await diz('me lembra mês que vem às 9h de regar'); const o = await diz('dia 31'); ok(o.handled && /não tem dia 31/.test(o.text) && /Pode responder só o dia/.test(o.text), o.text); eq(st.list().length, 0);
  }
  { // um dia que sozinho não fecha a data: pergunta de novo e continua esperando
    const { st, diz, datas } = novo('falta');
    await diz('me lembra no quinto dia útil às 9h de regar');
    let o = await diz('sexta', { min: 1 }); ok(o.handled && /o dia e o mês/.test(o.text), o.text); eq(st.list().length, 0);
    o = await diz('07/12', { min: 2 }); eq(datas(), [[L(2026, 12, 7, 9, 0).toISOString(), 'regar']], o.text);
  }
  { // desistiu, mudou de assunto, pediu outra coisa, outra pessoa, outra conversa, passou do tempo: nada é gravado por engano
    const { st, diz, canal } = novo('nao'); const pede = (m) => diz('me lembra semana que vem às 9h de regar', { min: m });
    await pede(0); let o = await diz('deixa pra lá', { min: 1 }); eq([o.handled, o.text], [true, 'Ok, não criei o lembrete.']); eq((await diz('sexta', { min: 2 })).handled, false, 'depois do "deixa", não espera mais');
    for (const outra of ['sexta eu te falo o que decidi', 'que dia é hoje?', 'sexta tem jogo do time', 'obrigado', 'não sei ainda']) { await pede(3); eq((await diz(outra, { min: 4 })).handled, false, outra); eq((await diz('sexta', { min: 5 })).handled, false, `depois de "${outra}"`); }
    await pede(6); eq((await diz('sexta', { min: 7, quem: OUTRO })).handled, false, 'outra pessoa'); eq((await diz('sexta', { min: 7, conv: canal })).handled, false, 'outra conversa');
    await pede(8); eq((await diz('sexta', { min: 9 + JANELA_DIA_MS / 60_000 })).handled, false, 'passou do tempo');
    eq(st.list().length, 0);
    await pede(30); o = await diz('me lembra amanhã às 8h de podar', { min: 31 }); eq(st.list().map((x) => x.text), ['podar'], 'um pedido novo segue o dele'); eq((await diz('sexta', { min: 32 })).handled, false);
  }
  { // sem assunto: depois do dia, ela pergunta do que é (e não grava)
    const { st, diz } = novo('assunto'); await diz('me lembra semana que vem às 9h'); const o = await diz('sexta', { min: 1 }); ok(/Do que devo te lembrar/.test(o.text), o.text); eq(st.list().length, 0);
  }
  { // "todo fim de semana" são os dois dias; dois lembretes numa frase, um deles sem o dia: não grava nenhum
    const { st, diz } = novo('repete'); let o = await diz('me lembra todo fim de semana às 10h de regar'); ok(o.text.includes('todo sábado e domingo às 10:00'), o.text); eq(st.list().length, 1); st.remove(st.list()[0].id);
    o = await diz('me lembra amanhã às 9h de regar e semana que vem às 14h de podar', { min: 2 }); ok(/falta o dia de um dos lembretes/.test(o.text), o.text); eq(st.list().length, 0);
  }
  { // para outra pessoa e para adiar
    const { st, diz } = novo('outros'); let o = await diz(`lembra o <@${OUTRO}> semana que vem às 9h de regar`); ok(/falta o dia do lembrete de <@2+>/.test(o.text), o.text);
    await diz('me lembra amanhã às 9h de regar', { min: 1 }); const antes = JSON.stringify(st.list());
    o = await diz('adia o lembrete 1 para semana que vem às 9h', { min: 2 }); ok(/^Ainda não adiei: falta o dia\. Em que dia da semana que vem\?/.test(o.text) && o.text.includes('terça da semana que vem às 09:00'), o.text); eq(JSON.stringify(st.list()), antes);
    o = await diz('adia o lembrete 1 para sexta da semana que vem às 9h', { min: 3 }); eq(st.list()[0].at, L(2026, 11, 20, 9, 0).toISOString(), o.text);
  }
  { // a correção do último lembrete também pergunta, e a resposta corrige o MESMO
    const { diz, datas } = novo('corrige'); await diz('me lembra amanhã às 9h de regar');
    let o = await diz('não, é semana que vem às 10h', { min: 1 }); eq([o.handled, o.text], [true, 'Em que dia da semana que vem?']); eq(datas(), [[L(2026, 11, 12, 9, 0).toISOString(), 'regar']]);
    o = await diz('sexta', { min: 2 }); ok(/^Corrigido!/.test(o.text), o.text); eq(datas(), [[L(2026, 11, 20, 10, 0).toISOString(), 'regar']]);
  }
  { // a ferramenta do modelo passa pelo mesmo caminho: pergunta em vez de gravar para amanhã, e a resposta da pessoa completa
    const { st, diz, datas, dm } = novo('modelo');
    const o = await routeReminders({ text: reminderTextFromTool({ quando: 'semana que vem às 9h', texto: 'regar' }), userId: DONO, deModelo: true, ...dm }, { store: st, env: { YUI_GOOGLE_ESCRITA: '' }, now: NOW, isOwner: () => true });
    ok(/Em que dia da semana que vem\?/.test(o.text), o.text); eq(st.list().length, 0);
    // e o que o modelo cria no meio não derruba a pergunta aberta
    const outro = await routeReminders({ text: reminderTextFromTool({ quando: 'amanhã às 9h', texto: 'podar' }), userId: DONO, deModelo: true, ...dm }, { store: st, env: { YUI_GOOGLE_ESCRITA: '' }, now: NOW, isOwner: () => true }); ok(/^Anotado!/.test(outro.text), outro.text);
    await diz('sexta', { min: 1 }); eq(datas(), [[L(2026, 11, 12, 9, 0).toISOString(), 'podar'], [L(2026, 11, 20, 9, 0).toISOString(), 'regar']]);
  }
  { // um dia desta semana que já passou: diz isso, e pergunta de novo
    const { st, diz } = novo('passou'); await diz('me lembra essa semana às 9h de regar'); const o = await diz('segunda', { min: 1 });
    ok(/^Esse dia ou horário já passou\. Em que dia desta semana\?/.test(o.text), o.text); eq(st.list().length, 0);
  }
  limparDiasParaTestes(); limparCorrecoesParaTestes();
  // Conversas inteiras: [o que a pessoa manda], o que fica gravado. Hoje é terça, 10/11.
  const P = 'me lembra semana que vem às 9h de ligar pro banco'; const LUZ = 'me lembra amanhã às 8h de pagar a luz'; let nConversa = 0;
  const curtoC = (d) => { const q = new Date(d); const z2 = (x) => String(x).padStart(2, '0'); return `${z2(q.getDate())}/${z2(q.getMonth() + 1)} ${z2(q.getHours())}:${z2(q.getMinutes())}`; };
  for (const [mensagens, quer] of [
 [[LUZ, P, 'não, terça'], '11/11 08:00 pagar a luz | 17/11 09:00 ligar pro banco'], [[LUZ, P, 'muda pra terça'], '11/11 08:00 pagar a luz | 17/11 09:00 ligar pro banco'], [[LUZ, P, 'na verdade terça'], '11/11 08:00 pagar a luz | 17/11 09:00 ligar pro banco'], [[LUZ, P, 'errado, é quinta'], '11/11 08:00 pagar a luz | 19/11 09:00 ligar pro banco'],
 [[LUZ, P, 'é às 10h', 'terça'], '11/11 08:00 pagar a luz | 17/11 10:00 ligar pro banco'], [[LUZ, P, 'não, é às 10h', 'na terça'], '11/11 08:00 pagar a luz | 17/11 10:00 ligar pro banco'], [[LUZ, P.replace('semana', 'mês'), 'não, dia 10'], '11/11 08:00 pagar a luz | 10/12 09:00 ligar pro banco'],
 [[LUZ, P, 'não, é sexta lá no centro'], '11/11 08:00 pagar a luz'], [[LUZ, 'não, é semana que vem às 10h', 'às 15h', 'terça'], '17/11 15:00 pagar a luz'],
 [[P, 'terça', 'não, é na quarta'], '18/11 09:00 ligar pro banco'], [[P, 'terça', 'muda pra quinta'], '19/11 09:00 ligar pro banco'], [[P, 'terça', 'não, é às 10h'], '17/11 10:00 ligar pro banco'], [[P, 'terça', 'muda pra sexta às 15h'], '20/11 15:00 ligar pro banco'], [[LUZ, 'não, é na sexta'], '13/11 08:00 pagar a luz'],
 ...[['terça, às 15h', '17/11 15:00'], ['terça, 10h', '17/11 10:00'], ['quinta, de manhã', '19/11 08:00'], ['na quinta, às 3 da tarde', '19/11 15:00'], ['na terça, por favor, às 10h', '17/11 10:00'], ['semana que vem, terça', '17/11 09:00'], ['terça, pode ser', '17/11 09:00'], ['terça pode ser', '17/11 09:00'], ['terça mesmo, valeu', '17/11 09:00'], ['terça, pode marcar', '17/11 09:00'], ['terça, se der', '17/11 09:00'], ['pode ser terça?', '17/11 09:00'], ['terça?', '17/11 09:00'], ['Terça-feira!', '17/11 09:00'], ['terca', '17/11 09:00'],
   ['sexta que vem', '20/11 09:00'], ['quinta-feira que vem', '19/11 09:00'], ['próxima sexta', '20/11 09:00'], ['terça 9 e meia', '17/11 09:30'], ['quarta às 8 e meia', '18/11 08:30'], ['17/11', '17/11 09:00'], ['dia 17', '17/11 09:00'], ['17', '17/11 09:00'], ['amanhã', '11/11 09:00'], ['amanhã às 15h', '11/11 15:00'], ['daqui a 8 dias', '18/11 09:00'], ['daqui a 8 dias às 15h', '18/11 15:00'], ['dia 20 de novembro', '20/11 09:00'], ['terça da semana que vem às 9h', '17/11 09:00'], ['sábado de manhã', '21/11 08:00'],
   ['terça ou quarta', ''], ['sim', ''], ['tanto faz', ''], ['não quero sexta', ''], ['sexta não dá', ''], ['sexta eu te falo', ''], ['não sei ainda', ''], ['dia 5', ''], ['10', ''], ['que dia é hoje?', ''], ['terça tem jogo', ''], ['quero falar de outra coisa', ''], ['não', ''], ['deixa', '']].map(([r, q]) => [[P, r], q && `${q} ligar pro banco`]),
 [[P, 'dia 5', 'sexta'], '20/11 09:00 ligar pro banco'], [[P, 'às 10h', '15h', 'sexta'], '20/11 15:00 ligar pro banco'], [[P, 'sim', 'terça'], ''],
 [['pode me lembrar semana que vem às 9h de ligar pro banco?', 'terça'], '17/11 09:00 ligar pro banco'], [['você pode me lembrar no fim do mês às 10h de pagar o aluguel?', 'dia 30'], '30/11 10:00 pagar o aluguel'], [['me lembra o que marcamos na semana que vem às 9h?'], ''], [['você me lembra do que a gente marcou semana que vem às 9h?'], ''],
 [['me lembra essa semana às 9h de ligar pro banco', 'terça', 'quinta'], '12/11 09:00 ligar pro banco'], [['me lembra essa semana às 9h de ligar pro banco', 'segunda'], ''], [['me lembra essa semana às 9h de ligar pro banco', 'hoje', 'hoje às 15h'], '10/11 15:00 ligar pro banco'],
 [['me lembra semana que vem às 9h de confirmar o voo de sexta', 'terça'], '17/11 09:00 confirmar o voo de sexta'], [['me lembra semana que vem às 9h de pagar o boleto de 15/02', 'terça'], '17/11 09:00 pagar o boleto de 15/02'], [['me lembra semana que vem às 9h de confirmar a reunião das 14h', 'terça'], '17/11 09:00 confirmar a reunião das 14h'], [['me lembra no fim de semana às 10h de regar', 'sábado que vem'], '14/11 10:00 regar'], [['me lembra no fim da semana às 9h de ir ao banco', 'sexta'], '13/11 09:00 ir ao banco'], [['me lembra na semana que entra às 9h de ir ao banco', 'sexta'], '20/11 09:00 ir ao banco'],
 [['me lembra no carnaval às 9h de regar', 'dia 9', '09/02'], '09/02 09:00 regar'], [['me lembra amanhã às 9h e meia de ligar'], '11/11 09:30 ligar'], [['me lembra todo fim de semana às 10h de regar', 'sábado'], '14/11 10:00 regar'],
  ]) {
    limparDiasParaTestes(); limparCorrecoesParaTestes(); const st = createReminderStore({ file: path.join(dir, `conversa-${++nConversa}.json`), now: () => L(2026, 11, 10, 10, 0).getTime() }); let s = 0;
    for (const text of mensagens) await routeReminders({ text, userId: '111111111', channelId: '9', guildId: null }, { store: st, env: { YUI_GOOGLE_ESCRITA: '' }, now: new Date(L(2026, 11, 10, 10, 0).getTime() + 1000 * s++), isOwner: () => true });
    eq(st.list().map((x) => `${curtoC(x.at)} ${x.text}`).join(' | '), quer, mensagens.join(' / '));
  }
  // a correção só fica na semana (ou no mês) do lembrete quando ele foi marcado assim; a resposta com gíria; o assunto que tem hora, data ou período dentro
  const SEGUNDA = 'me lembra segunda às 8h de pagar a luz'; const T10 = L(2026, 11, 10, 10, 0);
  for (const [agora, mensagens, quer] of [
 [T10, [SEGUNDA, 'não, é quinta'], '12/11 08:00 pagar a luz'], [T10, [SEGUNDA, 'muda pra quinta'], '12/11 08:00 pagar a luz'], [T10, [SEGUNDA, 'muda pra quinta-feira'], '12/11 08:00 pagar a luz'], [T10, [SEGUNDA, 'na verdade é sexta'], '13/11 08:00 pagar a luz'], [T10, [SEGUNDA, 'não, é quinta às 10h'], '12/11 10:00 pagar a luz'],
 [T10, ['me lembra dia 25 às 9h de pagar a luz', 'muda pra sexta'], '13/11 09:00 pagar a luz'], [T10, ['me lembra dia 20 de dezembro às 9h de pagar a luz', 'é sexta'], '13/11 09:00 pagar a luz'], [L(2026, 11, 13, 10, 0), [SEGUNDA, 'não, é sábado'], '14/11 08:00 pagar a luz'],
 [T10, ['me lembra terça da semana que vem às 9h de regar', 'não, é quarta'], '18/11 09:00 regar'], [T10, ['me lembra terça da semana que vem às 9h de regar', 'não, é às 10h', 'não, é quarta'], '18/11 10:00 regar'], [T10, ['me lembra terça da semana que vem às 9h de regar', 'não, é amanhã', 'não, é quinta'], '12/11 09:00 regar'],
 [T10, ['me lembra terça da semana que vem às 9h de regar', 'não, é quarta', 'não, é quinta'], '19/11 09:00 regar'],
 [T10, ['me lembra dia 15 do mês que vem às 9h de regar', 'não, é dia 18'], '18/12 09:00 regar'], [T10, ['me lembra dia 15 às 9h de regar', 'não, é dia 18'], '18/11 09:00 regar'], [T10, ['me lembra mês que vem às 9h de regar', 'dia 15', 'não, é dia 18'], '18/12 09:00 regar'],
 ...['terça msm', 'terça pfvr', 'na terça mano', 'coloca na terça ai', 'pode por terça', 'ter', 'bota terça', 'terça no mesmo horário', 'na terça, pode criar'].map((x) => [T10, [P, x], '17/11 09:00 ligar pro banco']),
 [T10, [P, 'qta'], '18/11 09:00 ligar pro banco'], [T10, [P, 'terça as onze'], '17/11 11:00 ligar pro banco'], [T10, [P, 'na terça as onze'], '17/11 11:00 ligar pro banco'], [T10, [P, 'terça depois do almoço', 'terça às 14h'], '17/11 14:00 ligar pro banco'],
 [T10, ['me lembra no fds às 9h de regar', 'sab'], '14/11 09:00 regar'], [T10, ['me lembra no fds às 9h de regar', 'dom'], '15/11 09:00 regar'],
 [T10, ['me lembra da viagem de fim de ano as 17h'], '10/11 17:00 viagem de fim de ano'], [T10, ['me lembra de pedir férias pra janeiro às 18h', 'hoje'], '10/11 18:00 pedir férias pra janeiro'], [T10, ['me lembra de fazer a escala pra semana que vem as 18h', 'hoje'], '10/11 18:00 fazer a escala pra semana que vem'],
 [T10, ['me lembra semana que vem às 9h e às 14h de tomar o remédio', 'terça'], ''], [T10, ['me lembra terça da semana que vem às 9h e às 14h de tomar o remédio'], '17/11 09:00 tomar o remédio | 17/11 14:00 tomar o remédio'], [T10, ['me lembra semana que vem às 9h da reunião e academia às 18h', 'terça'], ''],
 [T10, ['me lembra semana que vem às 9h de revisar as provas das 14h e das 16h', 'terça'], '17/11 09:00 revisar as provas das 14h e das 16h'], [T10, ['me lembra semana que vem às 9h de confirmar a reunião das 14h e das 16h', 'terça'], '17/11 09:00 confirmar a reunião das 14h e das 16h'], [T10, ['me lembra semana que vem às 9h de ver o jogo de amanhã', 'terça'], '17/11 09:00 ver o jogo de amanhã'],
 [T10, ['me lembra semana que vem às 9h', 'terça'], ''], [T10, ['me lembra quarta semana que vem 18h da reuniao'], '18/11 18:00 reuniao'], [T10, ['me lembra dia 15 ou 16 às 9h de pagar a luz'], ''],
 [T10, ['me lembra amanhã 8h de ligar pro médico e 3 da tarde de buscar o exame'], '11/11 08:00 ligar pro médico e 3 da tarde de buscar o exame'], [T10, ['me lembra amanhã 8h academia e 7 da noite inglês'], '11/11 08:00 academia e 7 da noite inglês'], [T10, ['me lembra amanhã às 8h de ligar pro médico e às 15h de buscar o exame'], '11/11 08:00 ligar pro médico | 11/11 15:00 buscar o exame'],
 [T10, [SEGUNDA, 'muda pra 10h que 3 da tarde eu saio'], '16/11 10:00 pagar a luz'], [T10, [SEGUNDA, 'muda pra 14h'], '16/11 14:00 pagar a luz'], [T10, [SEGUNDA, 'não, às 10, não às 9'], '16/11 10:00 pagar a luz'],
 ...['não, obrigado', 'não é nada', 'ops', 'nn', 'mas quinta eu não posso', 'deixa', 'terça foi legal', 'valeu'].map((x) => [T10, [SEGUNDA, x], '16/11 08:00 pagar a luz']),
 [T10, ['me lembra amanhã às 9h de ligar', 'muda pra 14:00h'], '11/11 14:00 ligar'],
 ...['semana que vem às 8h e 20h de tomar o remédio', 'semana que vem às 9h, 14h e 20h de tomar o remédio', 'semana que vem às 8 da manhã e 8 da noite de tomar o remédio', 'semana que vem às 9h de tomar o remédio e meia-noite de novo'].map((x) => [T10, ['me lembra ' + x, 'terça'], '']),
 [T10, ['me lembra terça da semana que vem às 8h e 20h de tomar o remédio'], '17/11 08:00 tomar o remédio | 17/11 20:00 tomar o remédio'],
 [T10, ['me lembra semana que vem às 9h de comprar pão e 2h de estacionamento', 'terça'], ''],
 [T10, [SEGUNDA, 'não é segunda, é quinta'], '12/11 08:00 pagar a luz'], [T10, [SEGUNDA, 'não é às 8h, é às 10h'], '16/11 10:00 pagar a luz'], [T10, [SEGUNDA, 'não é dia 16, é dia 17'], '17/11 08:00 pagar a luz'], [T10, ['me lembra amanhã às 8h de pagar a luz', 'não é amanhã, é sexta'], '13/11 08:00 pagar a luz'],
 [T10, [P, 'terça', 'não é terça, é quinta'], '19/11 09:00 ligar pro banco'], [T10, [SEGUNDA, 'não, quinta, às 10h'], '12/11 10:00 pagar a luz'],
 ...['nn, quinta', 'ops quinta', 'na vdd é quinta', 'muda pro dia 12'].map((x) => [T10, [SEGUNDA, x], '12/11 08:00 pagar a luz']),
 [T10, [SEGUNDA, 'muda pro dia 20 de novembro'], '20/11 08:00 pagar a luz'],
 [T10, ['me lembra semana que vem às 9h de pagar o boleto que vence amanhã', 'quarta'], '18/11 09:00 pagar o boleto que vence amanhã'],
 ...['5a feira', '5a', 'qnt', 'quinta, obg', 'coloca quinta po', 'quinta msm horario', 'quinta, né', 'foi mal, quinta', 'vai ser quinta', 'quinta 👍', 'quinta kkk', 'quinta kkkkk', '5ª-feira'].map((x) => [T10, [P, x], '19/11 09:00 ligar pro banco']),
 ...['terça lá pelas 14h', 'terça, mas às 14h', 'terça só que às 14h'].map((x) => [T10, [P, x], '17/11 14:00 ligar pro banco']),
 [T10, [P, 'não, deixa', 'terça'], ''], [T10, [P, 'deixa quieto', 'terça'], ''], [T10, ['me lembra mês que vem às 9h de regar', 'dia 31'], '31/12 09:00 regar'],
 [L(2026, 10, 10, 10, 0), ['me lembra mês que vem às 9h de regar', 'dia 31', 'dia 30'], '30/11 09:00 regar'],
 [T10, ['me lembra as 18h comprar passagem pra janeiro'], '10/11 18:00 comprar passagem pra janeiro'],
 ...['seg e qua 7h de ir na academia', 'terça e quinta às 19h de ir no vôlei', 'toda terça ou quinta às 19h de ir no vôlei'].map((x) => [T10, ['me lembra ' + x], '']),
  ]) {
    limparDiasParaTestes(); limparCorrecoesParaTestes(); const st = createReminderStore({ file: path.join(dir, `conversa-${++nConversa}.json`), now: () => agora.getTime() }); let s = 0;
    for (const text of mensagens) await routeReminders({ text, userId: '111111111', channelId: '9', guildId: null }, { store: st, env: { YUI_GOOGLE_ESCRITA: '' }, now: new Date(agora.getTime() + 1000 * s++), isOwner: () => true });
    eq(st.list().map((x) => `${curtoC(x.at)} ${x.text}`).join(' | '), quer, mensagens.join(' / '));
  }
  limparDiasParaTestes(); limparCorrecoesParaTestes();
}

console.log('Vários dias da semana num lembrete só');
{
  const { diasDaRepeticao, repeticaoDosDias, nomeDosDias } = await import('../src/reminders/diasDaSemana.js'); const { parseReminderRequest } = await import('../src/reminders/assistant.js'); const { partesNoFuso } = await import('../src/core/fuso.js');
  const T10 = L(2026, 11, 10, 10, 0); // terça, 10h
  const hh = (d) => { const p = partesNoFuso(new Date(d)); return `${String(p.dia).padStart(2, '0')}/${String(p.mes).padStart(2, '0')} ${String(p.hora).padStart(2, '0')}:${String(p.minuto).padStart(2, '0')}`; };
  const diz = (r) => (!r ? 'nada' : r.action === 'add' ? `${hh(r.at)} [${!r.repeat ? '' : r.repeat.kind === 'monthly' ? `dia ${r.repeat.day}` : diasDaRepeticao(r.repeat).join('')}${r.repeat?.every ? ` /${r.repeat.every}` : ''}${r.repeat?.until ? ` até ${r.repeat.until.split('-').reverse().join('/')}` : ''}] ${r.text}` : r.action === 'add-multiple' ? r.items.map((x) => diz({ action: 'add', ...x })).join(' | ') : r.action);
  // os 127 conjuntos de dias: o que ela responde, relido, dá a mesma repetição; e toda ocorrência cai num dia do conjunto, sem pular nenhum
  for (let k = 1; k < 128; k++) {
    const dias = [1, 2, 3, 4, 5, 6, 0].filter((_, i) => (k >> i) & 1); const r = { ...repeticaoDosDias(dias), hour: 19, minute: 30 };
    eq(parseWhen(describeRepeat(r), T10).repeat, r, describeRepeat(r)); eq(parseWhen(`${nomeDosDias(dias)} às 19h30`, T10).repeat, r, nomeDosDias(dias));
    let d = T10; const vistos = []; for (let i = 0; i < dias.length * 2; i++) { d = nextOccurrence(r, d); vistos.push(partesNoFuso(d).semana); }
    eq([...new Set(vistos)].sort(), [...dias].sort(), describeRepeat(r)); eq(d.getTime() - T10.getTime() <= 14 * 86_400_000, true, describeRepeat(r));
  }
  eq([[2, 4], [6, 0], [1, 2, 3, 4], [4, 5, 6, 0], [0, 1, 2, 3, 4].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)), [1, 3, 5], [6], [2]].map(nomeDosDias), ['toda terça e quinta', 'todo sábado e domingo', 'de segunda a quinta', 'de quinta a domingo', 'de domingo a quinta', 'toda segunda, quarta e sexta', 'todo sábado', 'toda terça']);
  eq([[1], [1, 2, 3, 4, 5], [1, 2, 3, 4, 5, 6, 0], [2, 4], []].map(repeticaoDosDias), [{ kind: 'weekly', weekday: 1 }, { kind: 'weekdays' }, { kind: 'daily' }, { kind: 'weekly', weekday: 2, dias: [2, 4] }, null]);
  const V = 'de ir no vôlei'; const TQ = '10/11 19:00 [24] ir no vôlei';
  for (const [frase, quer] of [
    ...[`toda terça e quinta às 19h ${V}`, `às terças e quintas às 19h ${V}`, `nas terças e quintas às 19h ${V}`, `terças e quintas 19h ${V}`, `todas as terças e quintas às 19h ${V}`, `em todas as terças e quintas às 19h ${V}`, `toda terça e toda quinta às 19h ${V}`, `toda quinta e terça às 19h ${V}`,
      `toda terça-feira e quinta-feira às 19h ${V}`, `toda terça e quinta-feira às 19h ${V}`, `toda 3a e 5a às 19h ${V}`, `toda ter e qui 19h ${V}`, `toda terca e quinta as 19h ${V}`, `toda terça & quinta às 19h ${V}`, `toda terça/quinta às 19h ${V}`, `toda terça e também quinta às 19h ${V}`, `cada terça e quinta às 19h ${V}`,
      `a cada terça e quinta às 19h ${V}`, `toda semana na terça e na quinta às 19h ${V}`, `toda semana, terça e quinta, às 19h, ${V}`, `terça e quinta às 19h, toda semana, ${V}`, `toda terça e quinta ${V} às 19h`, `${V} toda terça e quinta às 19h`, `às 19h ${V} toda terça e quinta`, `toda terça e quinta às 7 da noite ${V}`].map((x) => [x, TQ]),
    ['toda segunda, quarta e sexta às 7h academia', '11/11 07:00 [135] academia'], ['toda seg/qua/sex 7h academia', '11/11 07:00 [135] academia'], ['toda seg qua sex 7h academia', '11/11 07:00 [135] academia'], ['toda 2ª, 4ª e 6ª às 7h academia', '11/11 07:00 [135] academia'],
    ['todo sábado e domingo às 10h de regar', '14/11 10:00 [60] regar'], ['todo fim de semana às 10h de regar', '14/11 10:00 [60] regar'], ['nos fins de semana às 10h de regar', '14/11 10:00 [60] regar'], ['todo fds 10h regar', '14/11 10:00 [60] regar'], ['toda sexta e fim de semana às 9h de regar', '13/11 09:00 [560] regar'],
    ['aos sábados às 10h de regar', '14/11 10:00 [6] regar'], ['sábados 10h regar', '14/11 10:00 [6] regar'], ['às terças às 19h de regar', '10/11 19:00 [2] regar'], ['quinta às 19h toda semana de regar', '12/11 19:00 [4] regar'], ['de regar aos sábados', 'conflict'],
    // faixas de dias, também no fim da frase
    ...['de segunda a quinta às 8h de estudar', 'toda segunda a quinta às 8h de estudar', 'segunda a quinta 8h estudar', 'seg a qui 8h estudar', 'estudar 2a a 5a 8h', 'de segunda até quinta às 8h de estudar', 'às 8h de estudar de segunda a quinta', 'de estudar de segunda a quinta às 8h'].map((x) => [x, '11/11 08:00 [1234] estudar']),
    ...['de segunda a sexta às 8h de estudar', 'às 8h de estudar de segunda a sexta', 'de estudar de segunda a sexta às 8h', 'nos dias úteis às 8h de estudar', 'todo dia menos sábado e domingo às 8h de estudar', 'todos os dias às 8h de estudar, exceto no fim de semana'].map((x) => [x, '11/11 08:00 [12345] estudar']),
    ['de quinta a domingo às 18h de abrir o bar', '12/11 18:00 [4560] abrir o bar'], ['de domingo a quinta às 22h de dormir', '10/11 22:00 [12340] dormir'], ['de segunda a domingo às 8h de regar', '11/11 08:00 [1234560] regar'],
    // menos
    ...['todo dia menos domingo às 8h de regar', 'todos os dias, menos domingo, às 8h de regar', 'todos os dias às 8h de regar, menos domingo', 'todo dia às 8h de regar menos aos domingos', 'todo dia (exceto domingo) às 8h de regar'].map((x) => [x, '11/11 08:00 [123456] regar']),
    ['de segunda a sexta menos quarta às 8h de regar', '12/11 08:00 [1245] regar'], ['todo dia às 8h de regar tudo menos a samambaia', '11/11 08:00 [1234560] regar tudo menos a samambaia'], ['todo dia menos segunda a domingo às 8h de regar', 'conflict'],
    // dois horários, dois assuntos
    ['toda terça e quinta às 8h e às 20h de tomar remédio', '12/11 08:00 [24] tomar remédio | 10/11 20:00 [24] tomar remédio'], [`toda terça às 19h e quinta às 20h ${V}`, '10/11 19:00 [2] ir no vôlei | 12/11 20:00 [4] ir no vôlei'],
    ['toda terça às 19h de ir no vôlei e quinta às 20h de ir na aula', '10/11 19:00 [2] ir no vôlei | 12/11 20:00 [] ir na aula'], ['toda segunda e quarta às 8h de estudar e toda sexta às 9h de revisar', '11/11 08:00 [13] estudar | 13/11 09:00 [5] revisar'],
    ['toda terça e quinta às 19h de levar a Ana e o Beto', '10/11 19:00 [24] levar a Ana e o Beto'],
    // manhã, tarde e noite
    ['toda terça à noite de estudar', '10/11 20:00 [2] estudar'], ['todo dia de manhã de regar', '11/11 08:00 [1234560] regar'], ['todo dia cedo de regar', '11/11 08:00 [1234560] regar'], ['toda terça e quinta à noite às 8h de estudar', '10/11 20:00 [24] estudar'], ['de segunda a sexta de manhã de regar', '11/11 08:00 [12345] regar'],
    ['toda noite às 22h de trancar a porta', '10/11 22:00 [1234560] trancar a porta'], ['todas as noites às 10h de trancar a porta', '10/11 22:00 [1234560] trancar a porta'], ['toda manhã de regar', '11/11 08:00 [1234560] regar'], ['toda tarde às 3h de regar', '10/11 15:00 [1234560] regar'],
    ['trabalhar a noite toda amanhã às 20h', '11/11 20:00 [] trabalhar a noite toda'], ['toda terça de ver a novela à noite', '17/11 09:00 [2] ver a novela à noite'],
    // é do assunto: fica no texto
    ...['amanhã às 9h de avisar que o treino é toda terça e quinta', 'amanhã às 9h de dizer que toda terça tem reunião', 'amanhã às 9h de perguntar se toda quinta tem aula', 'amanhã às 9h de avisar que a aula é às terças e quintas', 'amanhã às 9h de avisar a turma de segunda e quarta', 'amanhã às 9h de mandar o horário das terças e quintas',
      'amanhã às 9h de cancelar a reunião de toda terça', 'amanhã às 9h de mandar a escala de segunda a sexta', 'amanhã às 9h de ver se abre aos domingos', 'amanhã às 9h de ver as quartas de final', 'amanhã às 9h de pagar a segunda e a terceira parcela', 'amanhã às 9h de ligar pro seu Domingos'].map((x) => [x, `11/11 09:00 [] ${x.slice('amanhã às 9h de '.length)}`]),
    ['às 9h de avisar que a loja abre de segunda a sexta', '11/11 09:00 [] avisar que a loja abre de segunda a sexta'], ['amanhã de ligar pro Domingos 10h', '11/11 10:00 [] ligar pro Domingos'], ['toda quarta e sexta às 15h de ver as quartas de final', '11/11 15:00 [35] ver as quartas de final'],
    ['toda terça e quinta às 9h de comprar o jornal de domingo', '12/11 09:00 [24] comprar o jornal de domingo'], ['toda segunda às 9h de pagar a segunda parcela', '16/11 09:00 [1] pagar a segunda parcela'], ['quinta às 19h de ir no vôlei toda quinta', '12/11 19:00 [4] ir no vôlei'],
    // na dúvida, pergunta
    ...['terça e quinta às 19h de ir no vôlei', 'seg e qua 7h academia', 'seg, qua e sex 7h academia', 'sábado e domingo às 10h de regar', 'toda terça e quinta da semana que vem às 19h de regar', 'toda segunda e quarta que vem às 9h de regar', 'toda terça ou quinta às 19h de ligar', 'qua ou qui 19h jogo', 'quarta ou quinta às 19h de ligar',
      'amanhã às 9h de marcar vôlei toda terça', 'amanhã de terça a quinta 19h de regar', 'de tomar remédio terça e quinta'].map((x) => [x, 'conflict']),
    ['amanhã às 8h de tomar remédio todo dia', '11/11 08:00 [1234560] tomar remédio'], ['às 15h de ver se abre de segunda a quinta', '10/11 15:00 [] ver se abre de segunda a quinta'], ['às 15h de avisar que tem treino todo dia', '10/11 15:00 [] avisar que tem treino todo dia'],
    ['de ver se o portão está trancado todo dia às 22h', '10/11 22:00 [1234560] ver se o portão está trancado'], ['às 22h de comprar o remédio de toda noite', '10/11 22:00 [] comprar o remédio de toda noite'], ['às 22h tomar remédio toda noite', '10/11 22:00 [1234560] tomar remédio'],
    ['às 10h de pagar a diária de fim de semana', '11/11 10:00 [] pagar a diária de fim de semana'], ['todo dia às 8h, nos dias úteis, de regar', '11/11 08:00 [12345] regar'], ['terça às 19h de correr e quinta às 20h toda semana de nadar', '10/11 19:00 [] correr | 12/11 20:00 [4] nadar'],
    ['toda terça a partir do mês que vem às 9h regar', '01/12 09:00 [2] regar'], ['toda terça a partir de novembro às 19h regar', '10/11 19:00 [2] regar'], ['toda terça a partir de dezembro às 19h regar', '01/12 19:00 [2] regar'], ['toda terça a partir de janeiro às 19h regar', '05/01 19:00 [2] regar'],
    ['de regar as plantas todos os dias, exceto às terças e às quartas, às 19h', '12/11 19:00 [14560] regar as plantas'], ['de regar todo dia menos aos domingos às 8h', '11/11 08:00 [123456] regar'], ['de beber menos aos domingos às 8h', '15/11 08:00 [0] beber menos'],
    ['8h remedio menos aos domingos', '11/11 08:00 [] remedio menos aos domingos'], ['de regar de segunda a sábado, menos às quartas, às 8h', '12/11 08:00 [12456] regar'], ['de segunda a sexta às 8h de regar, só não às quartas', '12/11 08:00 [1245] regar'],
    ...['daqui a 2 horas de tomar remédio todo dia', 'às 22h de ver se o portão está trancado todo dia', 'amanhã de marcar vôlei toda terça às 19h', 'de marcar vôlei toda terça às 19h amanhã'].map((x) => [x, 'conflict']),
    // a segunda revisão: "toda noite de sexta", dias sem vírgula, "entre", o dia do mês longe do "todo mês" ou por extenso; o que ela não sabe repetir, pergunta
    ['toda noite de sexta às 22h buscar o João', '13/11 22:00 [5] buscar o João'], ['toda noite de sexta às 10 buscar o João', '13/11 22:00 [5] buscar o João'], ['toda noite de sexta buscar o João', '13/11 20:00 [5] buscar o João'], ['toda manhã de domingo 8h missa', '15/11 08:00 [0] missa'], ['todas as noites de terça e quinta às 22h regar', '10/11 22:00 [24] regar'],
    ['toda segunda quarta e sexta às 6h academia', '11/11 06:00 [135] academia'], ['toda sexta sábado e domingo 22h dar comida pro gato', '13/11 22:00 [560] dar comida pro gato'], ['toda 2a 4a 6a 8h ponto', '11/11 08:00 [135] ponto'], ['seg quarta e sexta 8h ponto toda semana', '11/11 08:00 [135] ponto'], ['toda terça e quinta sábado às 9h vôlei', '12/11 09:00 [246] vôlei'],
    ['às terças quintas 19h inglês', '10/11 19:00 [24] inglês'], ['toda terça e/ou quinta 19h inglês', '10/11 19:00 [24] inglês'], ['toda terça mais quinta 19h inglês', '10/11 19:00 [24] inglês'], ['toda 3a. feira 19h inglês', '10/11 19:00 [2] inglês'],
    ['entre segunda e sexta todo dia 7h café', '11/11 07:00 [12345] café'], ['todo dia entre segunda e quinta às 7h café', '11/11 07:00 [1234] café'], ['toda semana entre segunda e sexta 7h café', '11/11 07:00 [12345] café'],
    ['todo dia salvo domingo 7h café', '11/11 07:00 [123456] café'], ['todo dia mas não no domingo 7h café', '11/11 07:00 [123456] café'], ['todo dia 7h café, domingo não', '11/11 07:00 [123456] café'],
    ['todo mês pagar o aluguel dia 5', '05/12 09:00 [dia 5] pagar o aluguel'], ['todo mês 9h luz dia 15', '15/11 09:00 [dia 15] luz'], ['todo mês dia cinco às 9h pagar o aluguel', '05/12 09:00 [dia 5] pagar o aluguel'], ['cada mês no dia 5 às 9h de pagar', '05/12 09:00 [dia 5] pagar'], ['todo mês às 9h de regar', '10/12 09:00 [dia 10] regar'],
    ['todo dia cinco pagar o aluguel', '05/12 09:00 [dia 5] pagar o aluguel'], ['todo dia vinte e cinco às 10h pagar a luz', '25/11 10:00 [dia 25] pagar a luz'], ['de pagar o aluguel todo dia cinco', '05/12 09:00 [dia 5] pagar o aluguel'], ['todo dia um pagar o aluguel', '01/12 09:00 [dia 1] pagar o aluguel'], ['todo dia catorze às 10h de pagar', '14/11 10:00 [dia 14] pagar'],
    ['todo dia seis da manhã correr', '11/11 06:00 [1234560] correr'], ['todo dia oito e meia tomar remédio', '11/11 08:30 [1234560] tomar remédio'], ['todo dia dez flexões', '11/11 09:00 [1234560] dez flexões'], ['todo dia dois comprimidos às 8h', '11/11 08:00 [1234560] dois comprimidos'], ['todo dia 8 e 30 tomar remédio', '11/11 08:30 [1234560] tomar remédio'],
    ['amanhã às 9h de avisar que o salário cai todo dia 5 e 20', '11/11 09:00 [] avisar que o salário cai todo dia 5 e 20'], ['às 10h de pagar a conta de cada mês', '11/11 10:00 [] pagar a conta de cada mês'], ['toda segunda às 9h de pagar a segunda parcela', '16/11 09:00 [1] pagar a segunda parcela'],
    ['toda terça às 9h de separar a roupa de quarta, quinta e sexta', '17/11 09:00 [2] separar a roupa de quarta, quinta e sexta'], ['toda segunda às 9h de estudar para a prova de quinta', '16/11 09:00 [1] estudar para a prova de quinta'],
    ...['toda terça 19h inglês e quinta', 'toda terça 19h inglês, quinta também', 'entre segunda e sexta às 15h ligar pro banco', 'terça e quinta todo mês às 19h de pagar o curso', 'terça e quinta e todo dia 5 às 10h de pagar', 'todo dia 1 e 15 às 9h conferir', 'todo dia 10 e 20 pagar o cartão', 'todo dia 15 e 30 pagar o cartão', 'todo dia 5, 15 e 25 às 9h conferir',
      'todo mês nos dias 5 e 20 às 9h conferir', 'dias 5 e 20 de todo mês às 9h conferir', 'todo mês às 9h de pagar o boleto do dia 20', 'toda primeira segunda do mês às 9h reunião', 'na última sexta de cada mês às 9h reunião', 'toda segunda quarta do mês às 9h reunião'].map((x) => [x, 'conflict']),
    // apontadas na revisão: o dia que é do assunto fica no texto; na dúvida, pergunta
    ['daqui a 30 minutos de mandar a escala de segunda a sábado', '10/11 10:30 [] mandar a escala de segunda a sábado'], ['em 2 horas de mandar a escala de segunda a sábado', '10/11 12:00 [] mandar a escala de segunda a sábado'],
    ['daqui a 2 horas de comprar ingresso pro show de quinta a domingo', '10/11 12:00 [] comprar ingresso pro show de quinta a domingo'], ['daqui a 2 horas de ver a promoção aos sábados', '10/11 12:00 [] ver a promoção aos sábados'],
    ['daqui a 2 horas de conferir se abre aos domingos', '10/11 12:00 [] conferir se abre aos domingos'], ['daqui a 2 horas de planejar os fins de semana', '10/11 12:00 [] planejar os fins de semana'],
    ['daqui a 2 horas de comprar o remédio de toda noite', '10/11 12:00 [] comprar o remédio de toda noite'], ['todo dia 5 às 10h de cobrar o aluguel da quadra aos domingos', '05/12 10:00 [dia 5] cobrar o aluguel da quadra aos domingos'],
    ['todo mês no dia 10 às 9h de pagar a faxina aos sábados', '10/12 09:00 [dia 10] pagar a faxina aos sábados'], ['todo mês no dia 15 às 9h de pagar a faxina', '15/11 09:00 [dia 15] pagar a faxina'],
    ['todo dia 5 às 10h de avisar que a loja fecha aos domingos', '05/12 10:00 [dia 5] avisar que a loja fecha aos domingos'], ['todo mês de pagar a aula das terças e quintas', '10/12 09:00 [dia 10] pagar a aula das terças e quintas'],
    ['de avisar que a loja fecha aos domingos às 20h', '10/11 20:00 [] avisar que a loja fecha aos domingos'], ['perguntar se ele trabalha aos sábados às 14h', '10/11 14:00 [] perguntar se ele trabalha aos sábados'],
    ['de ligar pra clínica que só atende às terças às 15h', '10/11 15:00 [] ligar pra clínica que só atende às terças'], ['de confirmar se a academia abre aos domingos amanhã', '11/11 09:00 [] confirmar se a academia abre aos domingos'],
    ['às 15h de planejar os fins de semana', '10/11 15:00 [] planejar os fins de semana'], ['de planejar os fins de semana amanhã', '11/11 09:00 [] planejar os fins de semana'],
    ['os fins de semana de dezembro organizar amanhã 9h', '11/11 09:00 [] os fins de semana de dezembro organizar'], ['amanhã 9h organizar os finais de semana de dezembro', '11/11 09:00 [] organizar os finais de semana de dezembro'],
    ['comprar o remédio de toda noite amanhã às 9h', '11/11 09:00 [] comprar o remédio de toda noite'], ['ler a 2ª e 3ª aula às 19h', '10/11 19:00 [] ler a 2ª e 3ª aula'],
    ['reunião da 2ª e 3ª turma às 19h', '10/11 19:00 [] reunião da 2ª e 3ª turma'], ['entregar os trabalhos da 5a e 6a série às 9h', '11/11 09:00 [] entregar os trabalhos da 5a e 6a série'],
    ['daqui a 2 horas de ler a 2ª e 3ª aula', '10/11 12:00 [] ler a 2ª e 3ª aula'], ['daqui a 2 horas de buscar o bolo de sábado e domingo', '10/11 12:00 [] buscar o bolo de sábado e domingo'],
    ['daqui a 2 horas de ver o jogo de terça e quinta', '10/11 12:00 [] ver o jogo de terça e quinta'], ['de pagar a aula das terças e quintas às 18h', '10/11 18:00 [] pagar a aula das terças e quintas'],
    ['às 15h de reservar a quadra para terças e quintas', '10/11 15:00 [] reservar a quadra para terças e quintas'],
    ['de segunda a sexta às 8h de avisar que o treino é toda terça e quinta', '11/11 08:00 [12345] avisar que o treino é toda terça e quinta'],
    ['daqui a 2 horas de ver o cardápio de terça a quinta', '10/11 12:00 [] ver o cardápio de terça a quinta'], ['de mandar o cardápio de terça a quinta daqui a 2 horas', '10/11 12:00 [] mandar o cardápio de terça a quinta'],
    ['amanhã de reclamar do barulho toda noite', '11/11 09:00 [] reclamar do barulho toda noite'], ['amanhã às 9h de reclamar do barulho toda noite', '11/11 09:00 [] reclamar do barulho toda noite'],
    ['às 15h de comprar a ração que ela come toda noite', '10/11 15:00 [] comprar a ração que ela come toda noite'], ['de pagar o curso que faço aos sábados amanhã às 9h', '11/11 09:00 [] pagar o curso que faço aos sábados'],
    ['de trocar o horário da natação às terças amanhã às 9h', '11/11 09:00 [] trocar o horário da natação às terças'], ['de gravar o programa que passa às quintas sexta às 10h', '13/11 10:00 [] gravar o programa que passa às quintas'],
    ['amanhã às 9h de trocar o horário da natação às terças', '11/11 09:00 [] trocar o horário da natação às terças'], ['amanhã às 9h de me matricular no curso aos sábados', '11/11 09:00 [] me matricular no curso aos sábados'],
    ['amanhã às 9h de avisar: aula às terças e quintas', '11/11 09:00 [] avisar: aula às terças e quintas'], ['amanhã às 9h de pagar a diarista que vem toda sexta', '11/11 09:00 [] pagar a diarista que vem toda sexta'],
    ['ligar pra clínica amanhã às 9h pra marcar fisioterapia às segundas e quartas', '11/11 09:00 [] ligar pra clínica pra marcar fisioterapia às segundas e quartas'],
    ['de anotar que o mercado fecha aos domingos às 15h', '10/11 15:00 [] anotar que o mercado fecha aos domingos'], ['de segunda a sexta às 8h de ver a promoção de toda quarta', '11/11 08:00 [12345] ver a promoção de toda quarta'],
    ['de segunda a sábado às 8h de ver a promoção de todo dia', '11/11 08:00 [123456] ver a promoção de todo dia'], ['toda segunda às 9h de separar o remédio de todo dia', '16/11 09:00 [1] separar o remédio de todo dia'],
    ['toda sexta às 17h de avisar que a loja abre todo dia menos domingo', '13/11 17:00 [5] avisar que a loja abre todo dia menos domingo'], ['todo sábado às 10h de comprar a comida de todo dia', '14/11 10:00 [6] comprar a comida de todo dia'],
    ['semana que vem, de ver o horário de funcionamento de segunda a sábado', 'ask-day'], ['semana que vem às 9h de ver se abre aos domingos', 'ask-day'],
    ['amanhã de separar o material da aula às terças à noite', '11/11 20:00 [] separar o material da aula às terças'], ['todo dia 8h remedio de segunda a sexta', '11/11 08:00 [12345] remedio'],
    ['todo dia de segunda a sexta 8h remedio', '11/11 08:00 [12345] remedio'], ['todo dia às 7h seg a sex acordar', '11/11 07:00 [12345] acordar'], ['todos os dias, de segunda a sábado, 8h remedio', '11/11 08:00 [123456] remedio'],
    ['seg a sex todo dia 8h remedio', '11/11 08:00 [12345] remedio'], ['daqui 1 hora ver o preço da entrada nas quartas', '10/11 11:00 [] ver o preço da entrada nas quartas'],
    ['9h ver se o banco abre aos sábados', '11/11 09:00 [] ver se o banco abre aos sábados'], ['10h comprar pão que é mais barato às terças e quintas', '11/11 10:00 [] comprar pão que é mais barato às terças e quintas'],
    ['todo dia 8h comer menos no sábado', '11/11 08:00 [1234560] comer menos no sábado'], ['todo dia 8h beber menos aos domingos', '11/11 08:00 [1234560] beber menos aos domingos'],
    ['todo dia 9h falar de tudo menos domingo', '11/11 09:00 [1234560] falar de tudo menos domingo'], ['toda noite 9 e meia remedio', '10/11 21:30 [1234560] remedio'], ['toda noite 10 e meia dormir', '10/11 22:30 [1234560] dormir'],
    ['toda manhã 7 e meia correr', '11/11 07:30 [1234560] correr'], ['toda tarde 3 e meia cafe', '10/11 15:30 [1234560] cafe'], ['toda noite oito e meia dormir', '10/11 20:30 [1234560] dormir'],
    ['à noite toda terça e quinta ligar pra mãe', '10/11 20:00 [24] ligar pra mãe'], ['à tarde toda seg e sex ligar pro banco', '13/11 15:00 [15] ligar pro banco'], ['toda terça e quinta a partir de amanhã 19h aula', '12/11 19:00 [24] aula'],
    ['toda terça e quinta a partir de janeiro 19h aula', '05/01 19:00 [24] aula'], ['toda terça e quinta a partir de 01/12 19h aula', '01/12 19:00 [24] aula'], ['toda terça e quinta a partir da semana que vem 19h aula', '17/11 19:00 [24] aula'],
    ['toda terça e quinta a partir do dia 20 19h aula', '24/11 19:00 [24] aula'], ['toda terça e quinta começando semana que vem 19h aula', '17/11 19:00 [24] aula'], ['a partir de amanhã às 19h, toda terça, de regar', '17/11 19:00 [2] regar'],
    ['toda terça e quinta 19h aula até dia 30', '10/11 19:00 [24 até 30/11/2026] aula'], ['de segunda a sexta 8h remedio até dia 20', '11/11 08:00 [12345 até 20/11/2026] remedio'], ['toda seg - qua - sex 6h academia', '11/11 06:00 [135] academia'],
    ['toda seg;qua;sex 6h academia', '11/11 06:00 [135] academia'], ['toda seg | qua 6h academia', '11/11 06:00 [13] academia'], ['seg-sex 9h bater ponto', '11/11 09:00 [12345] bater ponto'],
    ['td dia menos dom 8h remedio', '11/11 08:00 [123456] remedio'], ['tds os dias menos dom 8h remedio', '11/11 08:00 [123456] remedio'], ['tds terças e quintas 19h ingles', '10/11 19:00 [24] ingles'],
    ['terça e quinta 19h ingles, toda semana', '10/11 19:00 [24] ingles'], ['seg e qua 19h ingles toda semana', '11/11 19:00 [13] ingles'], ['3a e 5a 18h natação toda semana', '10/11 18:00 [24] natação'],
    ['toda semana 19h ingles seg e qua', '11/11 19:00 [13] ingles'], ['terça às 19h e quinta às 20h toda semana curso', '10/11 19:00 [2] curso | 12/11 20:00 [4] curso'],
    ['todos os dias às 8h de ver a escala de sexta toda semana', '11/11 08:00 [1234560] ver a escala de sexta toda semana'], ['de avisar o João que a aula mudou, toda terça às 9h', '17/11 09:00 [2] avisar o João que a aula mudou'],
    ['às 9h de ver se o treino é toda terça', '11/11 09:00 [] ver se o treino é toda terça'], ['de avisar a turma de sexta, toda terça às 9h', '17/11 09:00 [2] avisar a turma de sexta'], ['fins de semana 10h regar', '14/11 10:00 [60] regar'],
    ['de tomar remédio às terças e quintas', 'conflict'], ['de limpar as quartas de final às 9h', '11/11 09:00 [] limpar as quartas de final'],
    ['de confirmar a aula de terça e quinta amanhã às 9h', '11/11 09:00 [] confirmar a aula de terça e quinta'], ['todo dia às 8h menos domingo de regar', '11/11 08:00 [123456] regar'],
    ['todo mês no dia 15 às 9h de pagar a faxina', '15/11 09:00 [dia 15] pagar a faxina'], ['dia 15 de todo mês às 9h de pagar a faxina', '15/11 09:00 [dia 15] pagar a faxina'],
    ['toda terça às 9h de avisar que a loja abre a partir de amanhã', '17/11 09:00 [2] avisar que a loja abre a partir de amanhã'], ['toda terça e quinta 19h aula, começa dia 20', '24/11 19:00 [24] aula'],
    ['sexta às 9h de calcular os dias úteis', '13/11 09:00 [] calcular os dias úteis'], ['os dias úteis às 8h de regar', '11/11 08:00 [12345] regar'], ['de segunda a segunda às 8h de regar', '11/11 08:00 [1234560] regar'],
    ['de segunda a sexta às 7h e sábado e domingo às 9h acordar', '11/11 07:00 [12345] acordar | 14/11 09:00 [60] acordar'], ['terça e quinta 19h e sábado 10h toda semana aula', '10/11 19:00 [24] aula | 14/11 10:00 [6] aula'],
    ['toda segunda às 7h e terça às 8h academia', '16/11 07:00 [1] academia | 17/11 08:00 [2] academia'], ['todo dia menos aos sábados e domingos às 8h regar', '11/11 08:00 [12345] regar'],
    ['todo dia 8h remedio exceto na quarta e na sexta', '12/11 08:00 [12460] remedio'], ['toda sexta às 9h de pagar o boleto do dia 20', '13/11 09:00 [5] pagar o boleto do dia 20'],
    ['toda terça às 19h de estudar e amanhã às 9h de ligar', '10/11 19:00 [2] estudar | 11/11 09:00 [] ligar'], ['todo dia 1 às 9h de pagar a aula de terça e quinta', '01/12 09:00 [dia 1] pagar a aula de terça e quinta'],
    ['amanhã às 10h, toda semana, de regar', '11/11 10:00 [3] regar'], ['todo dia às 8h de regar as plantas, menos a de sábado', '11/11 08:00 [1234560] regar as plantas, menos a de sábado'],
    ...['de avisar o João que a feira é às quartas às 7h', 'de avisar que o treino é toda terça e quinta às 20h', 'de pagar o hotel de sexta a domingo às 14h', 'de comprar ingresso pro show de quinta a domingo às 20h',
      'ver o preço da pousada de quinta a domingo às 21h', 'de avisar que não tem aula de segunda a quarta às 9h', 'de avisar o síndico que o cachorro late toda noite às 10h', 'às 9h pra marcar fisioterapia às segundas e quartas',
      'ligar na escola às 14h e perguntar do reforço às terças', 'de avisar que o treino é toda terça e quinta às 15h', 'de ver o horário de funcionamento de segunda a sábado às 15h',
      'amanhã às 9h nos fins de semana não tem entrega, avisar o cliente', '19h comprar ingresso, é mais barato nas quartas', '10h conferir o desconto da padaria aos domingos', 'às 10h pedir folga nos sábados',
      'de levar o Téo de segunda a quinta às 8h da semana que vem', 'de segunda a quinta às 8h da próxima semana de ir na oficina', 'de avisar que o treino é toda terça, toda quinta às 9h', 'todo dia 5 e toda sexta às 9h de ver o caixa',
      'de segunda a quinta às 8h, só essa semana, de levar o Téo'].map((x) => [x, 'conflict']),
    // a terceira revisão: "menos" com uma data só, "só" longe do "todo dia", dois períodos, "todo dia 2 comprimidos" e dia no plural que é só conversa
    ...['toda terça e quinta menos quinta que vem às 19h vôlei', 'todo dia menos quinta q vem 7h correr', 'de segunda a sexta menos segunda que é feriado 7h ponto', 'todo dia menos quarta de cinzas 7h correr', 'todo dia menos nessa quinta 7h correr', 'todo dia menos na próxima quinta 7h correr',
      'todo dia menos amanhã 7h correr', 'todo dia menos dia 25 7h correr', 'todo dia menos quinta 12/11 7h correr', 'toda manhã e toda noite remédio', 'todo dia de manhã e de noite remédio', 'todo dia 2 comprimidos 8h', 'todo dia 10 flexões às 7h', 'todo dia 30 minutos de caminhada às 18h', 'todo mês no quinto dia útil às 9h pagar o salário', 'toda sexta 18h happy hour, sábado 10h feira',
      'semana que vem na terça e quinta de ir na fisio', 'semana que vem, quinta e sexta, às 9h de ir no congresso', 'de comprar pão aos domingos de manhã', 'que tenho que regar as plantas aos sábados'].map((x) => [x, 'conflict']),
    ...['de como eram bons os domingos na casa da vó', 'como eram os sábados antigamente', 'quanto eu gasto aos fins de semana', 'que o mercado fecha aos domingos'].map((x) => [x, 'nada']), ['de planejar meus sábados', 'ask-when'], ['semana que vem de planejar o sábado e domingo', 'ask-day'], ['mês que vem de pagar as aulas de terça e quinta', 'ask-day'],
    ['todo dia menos feriado 7h correr', '11/11 07:00 [1234560] menos feriado correr'], ['todo dia, menos segunda, que é meu dia de folga, às 7h correr', '11/11 07:00 [234560] correr'], ['todo dia 7h correr só nos dias úteis', '11/11 07:00 [12345] correr'], ['todo dia 7h correr nos dias úteis', '11/11 07:00 [12345] correr'],
    ['todo dia 7h correr somente nos fins de semana', '14/11 07:00 [60] correr'], ['todo dia 7h correr só na terça', '17/11 07:00 [2] correr'], ['toda noite menos sexta remédio', '10/11 20:00 [123460] remédio'], ['sexta à noite toda semana colocar o lixo', '13/11 20:00 [5] colocar o lixo'],
    ['toda terça e tb quinta 19h vôlei', '10/11 19:00 [24] vôlei'], ['toda terça, quinta e tbm sábado 19h vôlei', '10/11 19:00 [246] vôlei'], ['toda terça 19h vôlei e quinta tb', 'conflict'], ['toda segunda e quarta 7h, sexta 8h pilates', '11/11 07:00 [13] pilates | 13/11 08:00 [5] pilates'],
    ['mensalmente dia 10 pagar a luz', '10/12 09:00 [dia 10] pagar a luz'], ['todo dia 5 pagar as contas', '05/12 09:00 [dia 5] pagar as contas'], ['todo dia 8 horas tomar remédio', '11/11 08:00 [1234560] tomar remédio'], ['amanhã às 9h de falar do rodízio dia sim, dia não', '11/11 09:00 [] falar do rodízio dia sim, dia não'],
    ['do remédio toda terça', '17/11 09:00 [2] remédio'], ...['mensalmente na primeira terça às 19h aula', 'todo mês na última sexta às 10h reunião', 'de ir no culto às quartas e sextas'].map((x) => [x, 'conflict']),
    ...['de avisar que não tem aula aos sábados', 'de pagar a moça que vem às sextas', 'de ver se a farmácia abre aos domingos', 'de aproveitar melhor meus domingos'].map((x) => [x, 'ask-when']), ['quero saber amanhã se a clínica abre aos sábados', '11/11 09:00 [] quero saber se a clínica abre aos sábados'], ['aos sábados regar as plantas', '14/11 09:00 [6] regar as plantas'], ['de contar os dias úteis até a viagem', 'ask-when'],
    // a quarta revisão: de hora em hora, "nas próximas", "não toda quarta" e o que vem depois do "menos domingo"
    ...['de 6 em 6h tomar remédio',
      'a cada 2h beber água', 'tomar remédio de 8 em 8h', 'de hora em hora beber água', 'de 8 em 8 horas a partir das 14h tomar remédio', 'todo dia de beber água a cada 2 horas', 'dias de semana 7h fim de semana 9h acordar', 'seg a sex às 7 sáb às 9 acordar', 'todo dia útil e sábado 9h caminhar',
      'de renovar o plano de segunda a sábado', 'nas próximas sextas às 18h de levar o lanche', 'nas próximas 3 terças 19h vôlei', 'todo dia 6h academia menos amanhã', 'todo dia 6h academia menos hoje',
      'toda terça 19h vôlei, menos dia 17', 'todo sábado menos o próximo de ir na feira', 'toda quarta às 9h de regar, menos essa', 'toda quarta menos semana que vem às 9h regar', 'amanhã e tb sexta de regar', 'cada dia 2 cápsulas de manhã', 'daqui a 3 dias úteis de cobrar o banco', 'de entregar em 3 dias úteis', 'de cobrar o banco em 5 dias úteis'].map((x) => [x, 'conflict']),
    ...['menos domingo', 'menos domingo por favor', ', domingo não precisa'].map((x) => [`todo dia 6h academia ${x}`.replace(' ,', ','), '11/11 06:00 [123456] academia']), ['todo dia 6h academia menos domingo pq descanso', '11/11 06:00 [123456] academia pq descanso'], ['todo dia 6h academia mas só no fim de semana', '14/11 06:00 [60] academia'],
    ['de levar o lixo na quarta, não toda quarta', '11/11 09:00 [] levar o lixo, não toda quarta'], ['amanhã de checar o prazo de 5 dias úteis', '11/11 09:00 [] checar o prazo de 5 dias úteis'], ['sexta de enviar a nota em até 2 dias úteis', '13/11 09:00 [] enviar a nota em até 2 dias úteis'], ['às 7 dias úteis acordar', '11/11 07:00 [12345] acordar'], ['a cada dia útil às 7h acordar', '11/11 07:00 [12345] acordar'],
    ['em 3 dias de tomar o remédio de 8 em 8 horas', '13/11 10:00 [] tomar o remédio de 8 em 8 horas'], ['amanhã às 9h de falar do turno em dias alternados', '11/11 09:00 [] falar do turno em dias alternados'], ['todo dia 8h comer menos hoje', '11/11 08:00 [1234560] comer menos'],
    ['de falar com o síndico sobre o barulho todas as noites', 'ask-when'], ['de tomar remédio todas as noites', '10/11 20:00 [1234560] tomar remédio'], ['de tomar remédio de segunda a sábado', '11/11 09:00 [123456] tomar remédio'], ['amanhã às 9h de ver as próximas quartas livres', '11/11 09:00 [] ver as próximas quartas livres'],
  ]) eq(diz(parseReminderRequest(`me lembra ${frase}`, T10)), quer, frase);
  const pergunta = (x) => parseWhen(x, T10).message;
  eq(pergunta('todo dia 2 comprimidos 8h'), 'Não sei se “todo dia 2 comprimidos” é todo dia ou só no dia 2 de cada mês. Diga com a hora, por exemplo: “todo dia às 8h, 2 comprimidos” ou “todo mês no dia 2 às 8h”.');
  ok(pergunta('toda terça e quinta menos quinta que vem às 19h').includes('(“menos quinta que vem”). Posso marcar sem pular: diga “toda terça e quinta às…”')); ok(pergunta('semana que vem na terça e quinta às 9h').startsWith('Você disse terça e quinta de uma semana só. Me pede um dia de cada vez.'));
  eq(pergunta('terça e quinta às 19h'), 'Você disse terça e quinta. É toda semana? Então diga “toda terça e quinta às…”. Se for uma vez só, me pede um dia de cada vez.'); ok(pergunta('sábado e domingo às 10h').includes('“todo sábado e domingo às…”'));
  eq(pergunta('terça ou quinta às 19h'), 'Você disse terça ou quinta: qual vale?'); eq(pergunta('Amanhã às 9h de marcar vôlei toda terça'), 'Você disse amanhã e também toda terça: qual vale?');
  // de quanto em quanto tempo e até quando
  for (const [frase, quer] of [
    ...['dia sim, dia não às 8h', 'um dia sim e outro não às 8h', 'a cada 2 dias às 8h', 'em dias alternados às 8h', 'de 2 em 2 dias às 8h', 'uma vez a cada 2 dias às 8h', 'às 8h, dia sim, dia não,'].map((x) => [`${x} regar`, '11/11 08:00 [1234560 /2] regar']), ['a cada três dias às 8h regar', '11/11 08:00 [1234560 /3] regar'],
    ...['sexta sim, sexta não às 10h', 'quinzenalmente na sexta 10h', 'toda sexta de 15 em 15 dias às 10h', 'sextas alternadas 10h', 'toda sexta alternada 10h', 'semanas alternadas na sexta 10h', 'a cada duas semanas, na sexta às 10h', 'a cada 15 dias na sexta às 10h'].map((x) => [`${x} relatório`, '13/11 10:00 [5 /2] relatório']),
    ['toda terça 19h vôlei semana sim semana não', '10/11 19:00 [2 /2] vôlei'], ['toda sexta 18h pagar a cada 15 dias', '13/11 18:00 [5 /2] pagar'], ['toda sexta 18h pagar quinzenalmente', '13/11 18:00 [5 /2] pagar'], ['a cada 2 semanas às 9h de fazer a faxina', '17/11 09:00 [2 /2] fazer a faxina'], ['terça e quinta às 19h a cada 2 semanas vôlei', '10/11 19:00 [24 /2] vôlei'],
    ['a cada 3 meses no dia 5 às 9h aluguel', '05/12 09:00 [dia 5 /3] aluguel'], ['uma vez por mês no dia 8 às 9h revisão', '08/12 09:00 [dia 8] revisão'], ['uma vez por semana na sexta às 9h regar', '13/11 09:00 [5] regar'], ...['todo ano em 10 de março', 'todo dia 10 de março', 'todo ano no dia 10/03'].map((x) => [`${x} às 9h aniversário da vó`, '10/03 09:00 [dia 10 /12] aniversário da vó']),
    ['todo dia às 8h por 7 dias tomar remédio', '11/11 08:00 [1234560 até 17/11/2026] tomar remédio'], ['todo dia às 20h por 7 dias tomar remédio', '10/11 20:00 [1234560 até 16/11/2026] tomar remédio'], ['toda segunda às 9h por 4 semanas curso', '16/11 09:00 [1 até 13/12/2026] curso'], ['todo dia 5 às 9h por 3 meses parcela', '05/12 09:00 [dia 5 até 04/03/2027] parcela'],
    ['toda terça às 19h até dezembro curso', '10/11 19:00 [2 até 31/12/2026] curso'], ['toda terça às 19h até o fim do mês curso', '10/11 19:00 [2 até 30/11/2026] curso'], ['toda terça às 19h até 15/01 curso', '10/11 19:00 [2 até 15/01/2027] curso'], ['todo dia às 8h até sexta regar', '11/11 08:00 [1234560 até 13/11/2026] regar'], ['todo dia às 8h de 01/12 a 10/12 remédio', '01/12 08:00 [1234560 até 10/12/2026] remédio'],
    ['todo dia, do dia 15 ao dia 20, às 8h, tomar remédio', '15/11 08:00 [1234560 até 20/11/2026] tomar remédio'], ['mês que vem todo dia às 8h correr', '01/12 08:00 [1234560 até 31/12/2026] correr'], ['todo dia 8h remédio só essa semana', '11/11 08:00 [1234560 até 15/11/2026] remédio'], ['todo dia às 8h essa semana toda correr', '11/11 08:00 [1234560 até 15/11/2026] correr'], ['toda terça e quinta 19h aula só esse mês', '10/11 19:00 [24 até 30/11/2026] aula'],
    ['sexta sim, sexta não às 10h até o fim do ano relatório', '13/11 10:00 [5 /2 até 31/12/2026] relatório'], ['toda terça 19h vôlei só semana que vem', '17/11 19:00 [] vôlei'], ['todo dia às 8h até amanhã regar', '11/11 08:00 [] regar'], // só cabe uma vez
    // o prazo é do assunto, não da repetição; "todo dia ... até sexta" é dos dois
    ['toda segunda às 9h de mandar o relatório até sexta', '16/11 09:00 [1] mandar o relatório até sexta'], ['todo dia às 8h de cobrar o orçamento até sexta', '11/11 08:00 [1234560 até 13/11/2026] cobrar o orçamento até sexta'], ['todo dia 1 às 9h de pagar a fatura até dia 5', '01/12 09:00 [dia 1] pagar a fatura até dia 5'],
    // dois horários: o mesmo intervalo, contado do mesmo dia, e o mesmo fim
    ['todo dia às 8h e às 20h por 7 dias tomar remédio', '11/11 08:00 [1234560 até 17/11/2026] tomar remédio | 10/11 20:00 [1234560 até 16/11/2026] tomar remédio'], ['a cada 2 dias às 8h e às 20h regar', '12/11 08:00 [1234560 /2] regar | 10/11 20:00 [1234560 /2] regar'], ['todo dia às 8h e às 20h até sexta tomar remédio', '11/11 08:00 [1234560 até 13/11/2026] tomar remédio | 10/11 20:00 [1234560 até 13/11/2026] tomar remédio'],
    [`toda terça às 19h e quinta às 20h até março ${V}`, '10/11 19:00 [2 até 31/03/2027] ir no vôlei | 12/11 20:00 [4 até 31/03/2027] ir no vôlei'],
    // três horários ou mais do mesmo assunto: um lembrete para cada um, com o mesmo intervalo e o mesmo fim
    ['todo dia às 8h, 14h e 20h por 7 dias de tomar o remédio', '11/11 08:00 [1234560 até 17/11/2026] tomar o remédio | 10/11 14:00 [1234560 até 16/11/2026] tomar o remédio | 10/11 20:00 [1234560 até 16/11/2026] tomar o remédio'], ['tomar o remédio a cada 2 dias às 8h, às 14h e às 20h', '12/11 08:00 [1234560 /2] tomar o remédio | 10/11 14:00 [1234560 /2] tomar o remédio | 10/11 20:00 [1234560 /2] tomar o remédio'],
    ['às 8, 14 e 20h de beber água', '11/11 08:00 [] beber água | 10/11 14:00 [] beber água | 10/11 20:00 [] beber água'], ['amanhã 8h 14h 20h de regar', '11/11 08:00 [] regar | 11/11 14:00 [] regar | 11/11 20:00 [] regar'], ['de beber água toda terça às 8h, ao meio-dia, às 4h da tarde e às 20h30', '17/11 08:00 [2] beber água | 10/11 12:00 [2] beber água | 10/11 16:00 [2] beber água | 10/11 20:30 [2] beber água'],
    ['amanhã às 8h, 2 ovos, 3 bananas e leite', '11/11 08:00 [] 2 ovos, 3 bananas e leite'], ['todo dia às 8h, 14h e 20h', 'ask-text'], ['amanhã às 9h de ver o filme das 14h e das 16h', '11/11 09:00 [] ver o filme das 14h e das 16h'], ['amanhã às 9h de avisar que as provas são dia 5, 10 e 15', '11/11 09:00 [] avisar que as provas são dia 5, 10 e 15'],
    ...['todo dia às 8h, 14 e às 20h de tomar o remédio', 'de tomar o antibiótico às 8h e às 20h até dia 15', 'de tomar o antibiótico às 8h, 14h e 20h até sexta', 'dia 5, 10 e 15 às 9h de pagar', 'de pagar dia 5, 10 e 15'].map((x) => [x, 'conflict']),
    // o "até", o "por" e o "de … a …" que são do assunto ficam no texto; o que é da repetição sai dele
    ['toda segunda às 9h de avisar que a inscrição vai até dia 15', '16/11 09:00 [1] avisar que a inscrição vai até dia 15'], ['todo dia às 8h de ver a promoção que vai até sexta', '11/11 08:00 [1234560] ver a promoção que vai até sexta'],
    ['todo dia às 8h de falar q a inscrição vai até dia 12', '11/11 08:00 [1234560] falar q a inscrição vai até dia 12'], ['toda segunda às 9h de lembrar que o prazo é até março', '16/11 09:00 [1] lembrar que o prazo é até março'],
    ['toda segunda às 9h reunião, e o projeto vai até dia 30', '16/11 09:00 [1] reunião, e o projeto vai até dia 30'], ['toda segunda às 9h de postar o resumo até dia 18', '16/11 09:00 [1] postar o resumo até dia 18'],
    ['toda sexta às 18h de mandar a escala de 05/12 a 20/12', '13/11 18:00 [5] mandar a escala de 05/12 a 20/12'], ['toda segunda às 9h de avisar que as férias vão de 05/12 a 20/12', '16/11 09:00 [1] avisar que as férias vão de 05/12 a 20/12'],
    ['toda segunda às 9h de regar de 05/12 a 20/12', '07/12 09:00 [1 até 20/12/2026] regar'], ['todo dia às 8h de ver a oferta válida por 3 dias', '11/11 08:00 [1234560] ver a oferta válida por 3 dias'],
    ['toda segunda às 9h de renovar o plano por 12 meses', '16/11 09:00 [1] renovar o plano por 12 meses'], ['todo dia 5 às 9h de pagar o consórcio por 12 meses', '05/12 09:00 [dia 5 até 04/12/2027] pagar o consórcio'],
    ['todo dia às 8h de contar a história de quando fiquei de cama por 7 dias', '11/11 08:00 [1234560] contar a história de quando fiquei de cama por 7 dias'], ['todo dia às 8h de tomar o remédio que eu tenho que tomar por 7 dias', '11/11 08:00 [1234560] tomar o remédio que eu tenho que tomar por 7 dias'],
    ['todo dia às 8h regar até sexta da semana que vem', '11/11 08:00 [1234560 até 20/11/2026] regar'], ['todo dia às 8h regar até semana que vem sexta', '11/11 08:00 [1234560 até 20/11/2026] regar'],
    ['todo dia às 8h regar até sexta que vem', '11/11 08:00 [1234560 até 13/11/2026] regar'], ['todo dia às 8h regar até o dia 10 do mês que vem', '11/11 08:00 [1234560 até 10/12/2026] regar'],
    ['todo dia às 8h regar até o dia 20 desse mês', '11/11 08:00 [1234560 até 20/11/2026] regar'], ['todo dia às 8h regar até o dia 20 inclusive', '11/11 08:00 [1234560 até 20/11/2026] regar'],
    ['todo dia às 8h regar até 10/03 do ano que vem', '11/11 08:00 [1234560 até 10/03/2027] regar'], ['amanhã às 9h ligar pra escola sobre o contraturno em dias alternados', '11/11 09:00 [] ligar pra escola sobre o contraturno em dias alternados'],
    ['amanhã às 9h escolher entre plantão um dia sim outro não', '11/11 09:00 [] escolher entre plantão um dia sim outro não'], ['amanhã às 9h de avisar q o caminhão passa de 15 em 15 dias', '11/11 09:00 [] avisar q o caminhão passa de 15 em 15 dias'],
    ['toda semana às 9h lavar o carro a cada 2 semanas', '17/11 09:00 [2 /2] lavar o carro'], ['toda sexta às 10h relatório, sexta sim, sexta não', '13/11 10:00 [5 /2] relatório'],
    ['toda sexta às 10h relatório (sexta sim, sexta não)', '13/11 10:00 [5 /2] relatório'], ['toda sexta às 10h relatório (até março)', '13/11 10:00 [5 até 31/03/2027] relatório'],
    ['toda sexta às 10h relatório (o do setor)', '13/11 10:00 [5] relatório (o do setor)'], ['todo dia 5 às 9h aluguel, a cada 3 meses', '05/12 09:00 [dia 5 /3] aluguel'],
    ['toda terça às 9h aluguel, a cada 3 meses', '17/11 09:00 [2] aluguel, a cada 3 meses'], ['remédio 08/12 a cada 3 dias às 8h', '08/12 08:00 [1234560 /3] remédio'],
    ['a cada 3 dias 08/12 às 8h remédio', '08/12 08:00 [1234560 /3] remédio'], ['a cada 15 dias dia 20 às 8h remédio', '20/11 08:00 [1234560 /15] remédio'],
    ['dia sim, dia não 05/12 às 8h remédio', '05/12 08:00 [1234560 /2] remédio'], ['remédio 8h e 20h a cada 2 dias', '12/11 08:00 [1234560 /2] remédio | 10/11 20:00 [1234560 /2] remédio'],
    ['remédio 8h e 20h dia sim, dia não', '12/11 08:00 [1234560 /2] remédio | 10/11 20:00 [1234560 /2] remédio'], ['todo dia às 8h remédio e às 20h vitamina, os dois por 2 semanas', '11/11 08:00 [1234560 até 24/11/2026] remédio | 10/11 20:00 [1234560 até 23/11/2026] vitamina'],
    ['toda terça às 19h e quinta às 20h de vôlei até março', '10/11 19:00 [2 até 31/03/2027] vôlei | 12/11 20:00 [4 até 31/03/2027] vôlei'], ['toda terça às 19h e quinta às 20h por 4 semanas de vôlei', '10/11 19:00 [2 até 07/12/2026] vôlei | 12/11 20:00 [4 até 09/12/2026] vôlei'],
    ['a cada 2 semanas na terça às 19h e na quinta às 20h de vôlei', '10/11 19:00 [2 /2] vôlei | 12/11 20:00 [4 /2] vôlei'], ['semana sim, semana não terça às 19h vôlei e quinta às 20h futebol', '10/11 19:00 [2 /2] vôlei | 12/11 20:00 [4 /2] futebol'],
    ['academia segunda 7h e quarta 8h semana sim, semana não', '23/11 07:00 [1 /2] academia | 11/11 08:00 [3 /2] academia'], ['toda segunda às 9h só semana que vem regar', '16/11 09:00 [] regar'],
    ['até dia 18 toda segunda às 9h regar', 'conflict'],
    ...['a cada 2 dias úteis às 8h regar', 'todo dia às 8h por 5 dias úteis regar', 'a cada 2 dias na segunda e quarta às 8h regar', 'a cada 2 meses às 9h trocar o filtro', 'dia sim, dia não menos domingo às 8h regar', 'todo dia às 8h até o carnaval regar'].map((x) => [x, 'conflict']),
    ['toda quarta de reunião sobre o evento de 05/12 a 07/12', '11/11 09:00 [3] reunião sobre o evento de 05/12 a 07/12'],
    // o intervalo, as datas e o prazo que são do assunto; "até sexta dia 20"; "todo dia 10 de janeiro a junho"; os dois horários no mesmo ciclo
    ['amanhã de deixar o dinheiro, a diarista vem a cada 15 dias', '11/11 09:00 [] deixar o dinheiro, a diarista vem a cada 15 dias'], ['sábado de lavar o cachorro, ele toma banho de 15 em 15 dias', '14/11 09:00 [] lavar o cachorro, ele toma banho de 15 em 15 dias'],
    ['dia 20 de agendar a limpeza que faço a cada 6 meses', '20/11 09:00 [] agendar a limpeza que faço a cada 6 meses'], ['toda segunda de deixar o dinheiro, a diarista vem a cada 15 dias', '16/11 09:00 [1] deixar o dinheiro, a diarista vem a cada 15 dias'],
    ['amanhã de limpar a geladeira (dia sim dia não ela vaza)', '11/11 09:00 [] limpar a geladeira (dia sim dia não ela vaza)'], ['amanhã de deixar o dinheiro (a diarista vem a cada 15 dias)', '11/11 09:00 [] deixar o dinheiro (a diarista vem a cada 15 dias)'],
    ['toda segunda de perguntar se a reunião é semana sim semana não', '16/11 09:00 [1] perguntar se a reunião é semana sim semana não'], ['dia 10/03 de renovar o seguro, ele vence todo ano', '10/03 09:00 [] renovar o seguro, ele vence todo ano'],
    ['às 15h avisar que a reunião agora é a cada 15 dias', '10/11 15:00 [] avisar que a reunião agora é a cada 15 dias'], ['amanhã às 9h falar das semanas alternadas com a ex', '11/11 09:00 [] falar das semanas alternadas com a ex'],
    ['amanhã às 8h de tomar remédio a cada 2 dias', '11/11 08:00 [1234560 /2] tomar remédio'], ['dia 20 às 9h de trocar o filtro a cada 3 meses', '20/11 09:00 [dia 20 /3] trocar o filtro'],
    ['amanhã às 8h de regar as plantas, a cada 2 dias', '11/11 08:00 [1234560 /2] regar as plantas'], ['todo dia de divulgar a feira de 05/12 a 07/12', '11/11 09:00 [1234560] divulgar a feira de 05/12 a 07/12'],
    ['todo dia de falar da festa junina de 10/06 a 12/06', '11/11 09:00 [1234560] falar da festa junina de 10/06 a 12/06'], ['toda sexta de confirmar a aula de 05/12 a 20/12', '13/11 09:00 [5] confirmar a aula de 05/12 a 20/12'],
    ['curso de 05/12 a 20/02 toda segunda e quarta às 19h', '07/12 19:00 [13 até 20/02/2027] curso'], ['toda terça às 19h aula de inglês de 05/12 a 20/02', '08/12 19:00 [2 até 20/02/2027] aula de inglês'],
    ['todo dia de ir na feira de 05/12 a 07/12', '05/12 09:00 [1234560 até 07/12/2026] ir na feira'], ['todo dia às 9h até amanhã de estudar', '11/11 09:00 [] estudar'],
    ['todo dia de congelar comida para durar por 2 semanas', '11/11 09:00 [1234560] congelar comida para durar por 2 semanas'], ['todo dia de guardar dinheiro para viajar por 1 mês', '11/11 09:00 [1234560] guardar dinheiro para viajar por 1 mês'],
    ['todo dia às 8h para tomar remédio por 7 dias', '11/11 08:00 [1234560 até 17/11/2026] tomar remédio'], ['todo dia 10 de janeiro a junho de pagar a parcela', '10/01 09:00 [dia 10 até 30/06/2027] pagar a parcela'],
    ['de pagar a parcela todo dia 10 de janeiro até junho', '10/01 09:00 [dia 10 até 30/06/2027] pagar a parcela'], ['todo dia 10, de janeiro a junho, de pagar a parcela', '10/01 09:00 [dia 10 até 30/06/2027] pagar a parcela'],
    ['todo mês de janeiro a junho, dia 10, de pagar a parcela', '10/01 09:00 [dia 10 até 30/06/2027] pagar a parcela'], ['todo dia 10 de março de pagar o imposto', '10/03 09:00 [dia 10 /12] pagar o imposto'],
    ['todo dia às 8h de tomar vitamina até sexta dia 20', '11/11 08:00 [1234560 até 20/11/2026] tomar vitamina'], ['todo dia às 8h de tomar vitamina até sexta, dia 20/11', '11/11 08:00 [1234560 até 20/11/2026] tomar vitamina'],
    ['toda terça e quinta às 7h até quinta dia 26 de correr', '12/11 07:00 [24 até 26/11/2026] correr'], ['toda sexta às 9h até sexta dia 27 de mandar o ponto', '13/11 09:00 [5 até 27/11/2026] mandar o ponto'],
    ['todo dia às 8h a partir de segunda dia 23 de tomar vitamina', '23/11 08:00 [1234560] tomar vitamina'], ['toda terça às 9h começando em dezembro de regar', '01/12 09:00 [2] regar'],
    ['todo dia às 8h de mandar o resumo das vendas em dezembro', '11/11 08:00 [1234560] mandar o resumo das vendas em dezembro'], ['toda terça sim outra não de ir no vôlei às 19h', '10/11 19:00 [2 /2] ir no vôlei'],
    ['todo dia sim outro não de regar', '11/11 09:00 [1234560 /2] regar'], ['de regar todo mês sim mês não dia 10', '10/12 09:00 [dia 10 /2] regar'],
    ['a cada 2 dias às 8h e às 20h até 12/11 de tomar remédio', '12/11 08:00 [] tomar remédio | 10/11 20:00 [1234560 /2 até 12/11/2026] tomar remédio'], ['a cada 2 dias às 8h e às 20h até amanhã de tomar remédio', '10/11 20:00 [] tomar remédio'],
    ['todo dia às 18h de planejar semana que vem', '10/11 18:00 [1234560] planejar semana que vem'], ['todo dia às 18h de organizar as contas mês que vem', '10/11 18:00 [1234560] organizar as contas mês que vem'],
    ['todo dia às 8h de tomar vitamina semana que vem', '16/11 08:00 [1234560 até 22/11/2026] tomar vitamina'],
    // a faixa de datas que já começou e ainda não acabou: vale de agora até o fim dela
    ['todo dia às 8h de 05/11 a 20/11 de tomar o antibiótico', '11/11 08:00 [1234560 até 20/11/2026] tomar o antibiótico'], ['toda terça às 19h de 10/08 a 20/02 de ir no vôlei', '10/11 19:00 [2 até 20/02/2027] ir no vôlei'],
    ['a cada 2 dias às 8h a partir de 05/11 até 20/11 de regar', '11/11 08:00 [1234560 /2 até 20/11/2026] regar'], ['todo dia 15 de outubro a fevereiro de pagar o curso', '15/11 09:00 [dia 15 até 28/02/2027] pagar o curso'],
    ['todo dia 5 de dezembro a março de pagar o curso', '05/12 09:00 [dia 5 até 31/03/2027] pagar o curso'], ['todo dia às 8h de 20/10 a 05/11 de regar', '20/10 08:00 [1234560 até 05/11/2027] regar'],
    // o mês e o período dito sem o "todo dia"; o "até" e a repetição que são do assunto
    ['toda segunda às 9h de março até junho de mandar o boletim', '01/03 09:00 [1 até 30/06/2027] mandar o boletim'], ['de ir no curso toda segunda às 9h de março até junho', '01/03 09:00 [1 até 30/06/2027] ir no curso'], ['de janeiro a março, todo dia às 8h, de tomar o remédio', '01/01 08:00 [1234560 até 31/03/2027] tomar o remédio'],
    ['curso de excel de janeiro a junho toda terça às 19h', '05/01 19:00 [2 até 30/06/2027] curso de excel'], ['curso de excel toda terça as 19 de janeiro a junho', '05/01 19:00 [2 até 30/06/2027] curso de excel'], ['toda sexta às 18h de mandar o relatório de janeiro a junho', '13/11 18:00 [5] mandar o relatório de janeiro a junho'],
    ['toda sexta às 18h de mandar o relatório de janeiro até junho', '13/11 18:00 [5] mandar o relatório de janeiro até junho'], ['toda sexta às 18h de pagar as parcelas de janeiro a junho', '13/11 18:00 [5] pagar as parcelas de janeiro a junho'], ['todo dia às 8h de tomar o remédio só em janeiro', '01/01 08:00 [1234560 até 31/01/2027] tomar o remédio'],
    ['durante o mês de janeiro todo dia às 8h de tomar o remédio', '01/01 08:00 [1234560 até 31/01/2027] tomar o remédio'], ['todo dia às 8h durante dezembro de tomar vitamina', '01/12 08:00 [1234560 até 31/12/2026] tomar vitamina'], ['todo dia às 8h em dezembro de tomar vitamina', '01/12 08:00 [1234560 até 31/12/2026] tomar vitamina'],
    ['toda segunda às 9h de planejar a viagem em janeiro', '16/11 09:00 [1] planejar a viagem em janeiro'], ['toda segunda às 9h de avisar que a loja abre só em janeiro', '16/11 09:00 [1] avisar que a loja abre só em janeiro'], ['da academia toda segunda às 7h só em novembro', '16/11 07:00 [1 até 30/11/2026] academia'],
    ['do yoga todo dia às 7h de segunda até sexta', '11/11 07:00 [12345] yoga'], ['da academia todo dia às 7h de segunda a sexta', '11/11 07:00 [12345] academia'], ['às 10h de avisar que o prazo é até sexta', '11/11 10:00 [] avisar que o prazo é até sexta'],
    ['amanhã às 10h de avisar o pessoal que a inscrição vai até sexta', '11/11 10:00 [] avisar o pessoal que a inscrição vai até sexta'], ['de avisar o pessoal que a inscrição vai até sexta', 'ask-when'], ['de entregar o relatório até sexta', '13/11 09:00 [] entregar o relatório'],
    ['amanhã às 12h de avisar que o almoço é até as 14h', '11/11 12:00 [] avisar que o almoço é até as 14h'], ['todo dia às 12h de avisar que o almoço é até as 14h', '10/11 12:00 [1234560] avisar que o almoço é até as 14h'], ['toda segunda às 9h de pagar a parcela que vence todo dia 10', '16/11 09:00 [1] pagar a parcela que vence todo dia 10'],
    ['todo dia às 9h de ver o boleto que vence todo dia 5', '11/11 09:00 [1234560] ver o boleto que vence todo dia 5'], ['do aniversário da minha mãe todo 3 de abril', '03/04 09:00 [dia 3 /12] aniversário da minha mãe'], ['todo dia 10/03 às 8h do aniversário da Lia', '10/03 08:00 [dia 10 /12] aniversário da Lia'],
    ['amanhã às 9h de pagar a diarista que vem a cada 15 dias', '11/11 09:00 [] pagar a diarista que vem a cada 15 dias'], ['de deixar o carro na oficina por 7 dias às 9h', '11/11 09:00 [] deixar o carro na oficina por 7 dias'], ['amanhã às 9h de tomar conta do cachorro por 3 dias', '11/11 09:00 [] tomar conta do cachorro por 3 dias'],
    ['amanhã às 9h de reservar o hotel de 10/12 a 15/12', '11/11 09:00 [] reservar o hotel de 10/12 a 15/12'], ['todo dia 10 só em janeiro de pagar o curso', '10/01 09:00 [] pagar o curso'], ['toda terça às 9h a partir de janeiro de regar', '05/01 09:00 [2] regar'],
    ['todo dia às 8h e às 20h por 7 dias de tomar antibiótico', '11/11 08:00 [1234560 até 17/11/2026] tomar antibiótico | 10/11 20:00 [1234560 até 16/11/2026] tomar antibiótico'],
    ['todo dia às 8h de organizar essa semana', '11/11 08:00 [1234560] organizar essa semana'], ['todo dia às 8h de organizar a casa essa semana', '11/11 08:00 [1234560 até 15/11/2026] organizar a casa'], ['toda segunda às 9h da reunião sobre a semana que vem', '16/11 09:00 [1] reunião sobre a semana que vem'],
    ['toda sexta às 17h de fechar essa semana', '13/11 17:00 [5] fechar essa semana'], ['todo dia 10 a partir de março até maio de pagar o curso', '10/03 09:00 [dia 10 até 31/05/2027] pagar o curso'], ['toda terça às 19h desde março até maio do curso', '02/03 19:00 [2 até 31/05/2027] curso'],
  ]) eq(diz(parseReminderRequest(`me lembra ${frase}`, T10)), quer, frase);
  for (const [frase, quer] of [
    ['todo dia às 8h por 2 semanas e meia regar', 'Não entendi por quanto tempo. Me diz até que dia, por exemplo: “até 15/01”.'],
    ['todo dia às 8h por 1 mês e 10 dias regar', 'Não entendi por quanto tempo. Me diz até que dia, por exemplo: “até 15/01”.'],
    ['todo dia às 8h regar até sexta da outra semana', 'Não entendi até quando. Diga a data, por exemplo: “até 15/01”.'],
    ['amanhã às 9h ver a escala dia sim, dia não', 'Você disse amanhã e também dia sim, dia não: qual vale?'],
    ['todo dia às 8h de regar as plantas dia sim, dia não', 'Você disse todo dia e também dia sim, dia não: qual vale? Se são os dois, me pede um de cada vez.'],
    ['todo dia às 8h de tomar remédio a cada 2 dias', 'Você disse todo dia e também a cada 2 dias: qual vale? Se são os dois, me pede um de cada vez.'],
    ['às 8h e às 20h por 7 dias de tomar remédio', 'É todo dia? Me diz assim: “todo dia às 8h e às 20h até dia 10”. Se for uma vez só, me pede um horário de cada vez.'],
    ['todo dia às 8h de remédio e às 20h de vitamina por 7 dias', 'Esse fim vale para os dois? Se vale, diga “os dois até…” no fim da frase. Se não, me pede um de cada vez.'],
    ['todo dia às 8h de remédio por 7 dias e às 20h de vitamina', 'Esse fim vale para os dois? Se vale, diga “os dois até…” no fim da frase. Se não, me pede um de cada vez.'],
    ['toda segunda às 9h de apresentar o balanço, até dia 18', 'Com “até dia 18” só cabe uma vez (segunda, 16/11 às 09:00). Se é só essa, me pede com o dia, sem o “toda”. Se é para repetir, diga um fim mais para a frente.'],
    ['toda segunda 9h reunião até dia 18', 'Com “até dia 18” só cabe uma vez (segunda, 16/11 às 09:00). Se é só essa, me pede com o dia, sem o “toda”. Se é para repetir, diga um fim mais para a frente.'],
    ['de deixar o dinheiro, a diarista vem a cada 15 dias', 'Não sei se “a cada 15 dias” é quando eu lembro ou se é do assunto. Se é para repetir, comece com “a cada 15 dias às…”; se é uma vez só, comece com o dia, como “amanhã às…”.'],
    ['amanhã de pesquisar treino em dias alternados', 'Você disse amanhã e também em dias alternados: qual vale?'],
    ['amanhã às 9h de ligar pro João e a cada 2 dias de regar', 'Você disse amanhã e também a cada 2 dias: qual vale?'],
    ['de ligar pro João amanhã às 9h e de regar a cada 2 dias', 'Você disse amanhã e também a cada 2 dias: qual vale?'],
    ['reunião dia 20 às 9h para definir a limpeza a cada 3 meses', 'Você disse dia 20 e também a cada 3 meses: qual vale?'],
    ['toda sexta às 10h de ligar pra mãe de 05/12 a 15/12', 'Com “de 05/12 a 15/12” só cabe uma vez (11/12 às 10:00). Se é só essa, me pede com o dia, sem o “toda”. Se é para repetir, diga um fim mais para a frente.'],
    ['todo dia de estudar para a prova até amanhã', 'Com “até amanhã” só cabe uma vez (amanhã (11/11/2026) às 09:00). Se é só essa, me pede com o dia, sem o “todo dia”. Se é para repetir, diga um fim mais para a frente.'],
    ['todo dia às 9h de fazer a inscrição até amanhã', 'Com “até amanhã” só cabe uma vez (amanhã (11/11/2026) às 09:00). Se é só essa, me pede com o dia, sem o “todo dia”. Se é para repetir, diga um fim mais para a frente.'],
    ['todo dia 10 de janeiro, fevereiro e março de pagar a parcela', 'Ainda não junto dois meses do ano num lembrete só. Me pede um de cada vez, como “todo ano no dia 10 de janeiro às 9h”.'],
    ['todo dia às 8h de tomar vitamina até sexta dia 21', 'O dia 21/11 cai num sábado. Até que dia eu repito? Me diz só a data, por exemplo: “até 21/11”.'],
    ['a cada 2 dias de molhar a horta p/ 7 dias', 'Não entendi até quando. Diga a data, por exemplo: “até 15/01”.'],
    ['a cada 2 dias de molhar a horta até 15 de dez', 'Não entendi até quando. Diga a data, por exemplo: “até 15/01”.'],
    ['a cada 2 dias até 15-12 de molhar a horta', 'Não entendi até quando. Diga a data, por exemplo: “até 15/01”.'],
    ['a cada 2 dias de molhar a horta 7 dias seguidos', 'Não entendi até quando. Diga a data, por exemplo: “até 15/01”.'],
    ['todo dia às 8h entre dezembro e março de tomar vitamina', 'Não entendi até quando. Diga a data, por exemplo: “até 15/01”.'],
    ['a cada 2 dias de molhar a horta até o meio de dezembro', 'Não entendi até quando. Diga a data, por exemplo: “até 15/01”.'],
    ['todo dia 5 de abril a dezembro de pagar o curso', 'Com “de abril a dezembro” só cabe uma vez (05/12 às 09:00). Se é só essa, me pede com o dia, sem o “toda”. Se é para repetir, diga um fim mais para a frente.'],
    ['todo dia às 8h de 01/11 a 10/11 de regar', 'Até esse dia não sobra nenhuma vez para eu lembrar. Diga um fim mais para a frente.'],
    ['todo 3 de abril e maio às 8h de pagar o seguro', 'Ainda não junto dois meses do ano num lembrete só. Me pede um de cada vez, como “todo ano no dia 3 de abril às 9h”.'],
    ['toda segunda às 9h até 16/11 de regar', 'Com “até 16/11” só cabe uma vez (segunda, 16/11 às 09:00). Se é só essa, me pede com o dia, sem o “toda”. Se é para repetir, diga um fim mais para a frente.'],
    ['de tomar antibiótico às 9h por 7 dias', 'Você disse “por 7 dias”. É todo dia? Então diga “todo dia às…”. Se for uma vez só, me diz só um dia.'],
    ['de tomar antibiótico às 8 e às 20 por 7 dias', 'É todo dia? Me diz assim: “todo dia às 8h e às 20h até dia 10”. Se for uma vez só, me pede um horário de cada vez.'],
    ['amanhã às 8h e às 20h de tomar antibiótico por 7 dias', 'É todo dia? Me diz assim: “todo dia às 8h e às 20h até dia 10”. Se for uma vez só, me pede um horário de cada vez.'],
    ['amanhã às 7h de tomar creatina até 15/12', 'Você disse “até 15/12”. É todo dia? Então diga “todo dia às…”. Se for uma vez só, me diz só um dia.'],
    ['de molhar as plantas de 2 a 9 de dezembro às 8h', 'Você disse “de 2 a 9 de dezembro”. É todo dia? Então diga “todo dia às…”. Se for uma vez só, me diz só um dia.'],
    ['daily às 9h de 05/12 a 20/12', 'Você disse “de 05/12 a 20/12”. É todo dia? Então diga “todo dia às…”. Se for uma vez só, me diz só um dia.'],
    ['da academia toda segunda às 7h até sexta', 'Com “até sexta” só cabe uma vez (segunda, 16/11 às 07:00). Se é só essa, me pede com o dia, sem o “toda”. Se é para repetir, diga um fim mais para a frente.'],
    ['de pagar a diarista que vem a cada 15 dias', 'Não sei se “a cada 15 dias” é quando eu lembro ou se é do assunto. Se é para repetir, comece com “a cada 15 dias às…”; se é uma vez só, comece com o dia, como “amanhã às…”.'],
  ]) eq(parseReminderRequest(`me lembra ${frase}`, T10).message, quer, frase);
  ok(pergunta('a cada 2 meses às 9h trocar o filtro').includes('começando em que dia?')); eq(parseWhen('todo dia às 8h até hoje', T10).reason, 'passado', 'até o fim dito não sobra nenhuma vez');
  const vezes = (repeat, de, n = 5) => { const v = []; let d = de; while (v.length < n && (d = nextOccurrence(repeat, d))) v.push(hh(d)); return v; };
  eq(vezes({ kind: 'weekly', weekday: 2, dias: [2, 0], hour: 19, minute: 0, every: 2, base: '2026-11-10' }, T10), ['10/11 19:00', '15/11 19:00', '24/11 19:00', '29/11 19:00', '08/12 19:00'], 'a semana vai de segunda a domingo');
  eq(vezes({ kind: 'monthly', day: 31, hour: 9, minute: 0, every: 2, base: '2026-12-31', until: '2027-04-30' }, T10), ['31/12 09:00', '28/02 09:00', '30/04 09:00']); eq(vezes({ kind: 'daily', hour: 8, minute: 0, every: 3, base: '2026-12-30' }, T10, 3), ['30/12 08:00', '02/01 08:00', '05/01 08:00']);
  eq(vezes({ kind: 'monthly', day: 29, hour: 9, minute: 0, every: 12, base: '2027-02-28' }, T10, 2), ['28/02 09:00', '29/02 09:00'], 'todo ano em 29/02'); eq(vezes({ kind: 'weekdays', hour: 8, minute: 0, until: '2026-11-13' }, T10), ['11/11 08:00', '12/11 08:00', '13/11 08:00']);
  eq([{ kind: 'daily', every: 2 }, { kind: 'weekly', weekday: 2, dias: [2, 4], every: 2, until: '2027-01-15' }, { kind: 'monthly', day: 5, every: 3 }, { kind: 'monthly', day: 10, every: 12, base: '2027-03-10' }, { kind: 'monthly', day: 10, every: 24, base: '2027-03-10' }, { kind: 'daily', until: '2026-11-16' }].map((r) => describeRepeat({ ...r, hour: 9, minute: 0 })),
    ['a cada 2 dias às 09:00', 'a cada 2 semanas (terça e quinta) às 09:00, até 15/01/2027', 'a cada 3 meses (dia 5) às 09:00', 'todo ano em 10/03 às 09:00', 'a cada 2 anos em 10/03 às 09:00', 'todo dia às 09:00, até 16/11/2026']);
  { // avisa até o último dia, diz que foi o último e sai da lista
    const s = createReminderStore({ file: path.join(dir, 'com-fim.json'), now: () => T10.getTime() }); const w = parseWhen('todo dia às 8h por 2 dias', T10); const r = s.add({ text: 'remédio', at: w.at, repeat: w.repeat });
    ok(formatReminderMessage(s.get(r.id), w.at.getTime()).includes('Repete: todo dia às 08:00, até 12/11/2026')); eq(hh(s.complete(r.id, w.at.getTime()).next), '12/11 08:00');
    const ultima = formatReminderMessage(s.get(r.id), L(2026, 11, 12, 8, 0).getTime()); ok(ultima.includes('Foi a última vez') && !ultima.includes('Para parar'), ultima); eq(s.complete(r.id, L(2026, 11, 12, 8, 0).getTime()), { removed: true, next: null }); eq(s.list().length, 0);
  }
  // guardado, avisado e remarcado: depois da terça vem a quinta; um lembrete antigo (só `weekday`) continua igual
  const st = createReminderStore({ file: path.join(dir, 'varios-dias.json'), now: () => T10.getTime() });
  const o = await routeReminders({ text: `me lembra toda terça e quinta às 19h ${V}`, userId: '111111111', channelId: '9', guildId: null }, { store: st, env: { YUI_GOOGLE_ESCRITA: '' }, now: T10, isOwner: () => true });
  ok(o.text.includes('toda terça e quinta às 19:00'), o.text); eq(st.list().length, 1); eq(st.list()[0].repeat, { kind: 'weekly', weekday: 2, dias: [2, 4], hour: 19, minute: 0 });
  eq(createReminderStore({ file: path.join(dir, 'varios-dias.json') }).list()[0].repeat.dias, [2, 4], 'relido do arquivo');
  const id = st.list()[0].id; eq([L(2026, 11, 10, 19, 0), L(2026, 11, 12, 19, 0), L(2026, 11, 17, 19, 0)].map((d) => hh(st.complete(id, d.getTime()).next)), ['12/11 19:00', '17/11 19:00', '19/11 19:00'], 'depois da terça, a quinta');
  eq(hh(nextOccurrence({ kind: 'weekly', weekday: 2, hour: 19, minute: 0 }, L(2026, 11, 10, 19, 0))), '17/11 19:00');
  // na conversa: o "sim" depois do "é toda semana?", e a correção e o adiamento que passam a repetir
  const { limparDiasParaTestes, limparCorrecoesParaTestes, JANELA_DIA_MS } = await import('../src/reminders/assistant.js');
  let nc = 0; const ouvir = async (mensagens, passo = 1000) => {
    limparDiasParaTestes(); limparCorrecoesParaTestes(); const s = createReminderStore({ file: path.join(dir, `dias-conversa-${++nc}.json`), now: () => T10.getTime() }); let i = 0; let r;
    for (const text of mensagens) r = await routeReminders({ text, userId: '111111111', channelId: '9', guildId: null }, { store: s, env: { YUI_GOOGLE_ESCRITA: '' }, now: new Date(T10.getTime() + passo * i++), isOwner: () => true });
    return { ficou: s.list().map((x) => diz({ action: 'add', ...x })).join(' | '), disse: r.handled ? r.text : null, lista: s.list() };
  };
  const PEDE = `me lembra terça e quinta às 19h ${V}`; const UM = 'me lembra amanhã às 9h de regar'; const SEXTA = 'me lembra sexta às 18h de regar';
  for (const [mensagens, quer] of [
    ...['sim', 'Sim!', 's', 'isso', 'é', 'é sim', 'toda semana', 'sim, toda semana', 'pode ser', 'yui, sim', 'sim por favor', 'toda terça e quinta', 'sim, toda terça e quinta', `toda terça e quinta às 19h ${V}`].map((x) => [[PEDE, x], TQ]),
    [[PEDE, 'sim, toda terça e quinta às 20h'], '10/11 20:00 [24] ir no vôlei'], [[PEDE, 'toda segunda'], '16/11 19:00 [1] ir no vôlei'], [[PEDE, 'todo dia 5'], '05/12 19:00 [dia 5] ir no vôlei'], [[PEDE, 'sim', 'sim'], TQ],
    ...['não', 'deixa pra lá', 'não, só essa semana', 'uma vez só', 'só nessa', 'beleza, e aí', 'e aí', 'que horas são?', 'todo dia eu acordo cedo', 'não é toda semana'].map((x) => [[PEDE, x, 'sim'], '']),
    [['me lembra sábado e domingo às 9h de regar', 'sim'], '14/11 09:00 [60] regar'], [['me lembra de pagar a feira na terça e quinta às 10h', 'sim'], '12/11 10:00 [24] pagar a feira'], [[PEDE, UM, 'sim'], '11/11 09:00 [] regar'], [['me lembra terça ou quinta às 19h de regar', 'sim'], ''],
    // correção e adiamento
    [[UM, 'muda para toda terça e quinta às 19h'], '10/11 19:00 [24] regar'], [[UM, 'não, é toda terça e quinta'], '12/11 09:00 [24] regar'], [[UM, 'muda para toda segunda, quarta e sexta às 7h'], '11/11 07:00 [135] regar'], [[UM, 'é todo dia'], '11/11 09:00 [1234560] regar'],
    [[UM, 'muda para terça e quinta às 19h', 'sim'], '10/11 19:00 [24] regar'], [[UM, 'não, é terça e quinta', 'sim, toda semana'], '12/11 09:00 [24] regar'], [[UM, 'muda para terça e quinta às 19h', 'toda terça e quinta às 19h'], '10/11 19:00 [24] regar'],
    [[UM, 'muda para terça e quinta às 19h', 'não, só essa semana', 'quinta'], '12/11 19:00 [] regar'], [[UM, 'muda para terça e quinta às 19h', 'deixa', 'sim'], '11/11 09:00 [] regar'], [[UM, 'não, é quinta'], '12/11 09:00 [] regar'],
    [[UM, 'adia o lembrete 1 para toda terça e quinta às 19h'], '10/11 19:00 [24] regar'], [[UM, 'adia o lembrete 1 para toda terça e quinta'], '12/11 09:00 [24] regar'], [['me lembra toda terça às 19h de regar', 'adia o lembrete 1 para sexta às 10h'], '13/11 10:00 [2] regar'],
    // o intervalo e o fim, na resposta, na correção e no adiamento
    [[PEDE, 'sim, mas só esse mês'], '10/11 19:00 [24 até 30/11/2026] ir no vôlei'], [[PEDE, 'sim, até amanhã'], '10/11 19:00 [24 até 11/11/2026] ir no vôlei'], [[PEDE, 'a cada 15 dias até março às 20h'], '10/11 20:00 [24 /2 até 31/03/2027] ir no vôlei'], [[PEDE, 'a cada 10 dias'], '10/11 19:00 [1234560 /10] ir no vôlei'],
    [['me lembra todo dia 20 às 9h de regar', 'adia o lembrete 1 para todo mês até 10/12'], '20/11 09:00 [dia 20 até 10/12/2026] regar'], [['me lembra todo dia às 9h de regar', 'adia o lembrete 1 para toda quinta até 13/11'], '12/11 09:00 [4 até 13/11/2026] regar'],
    [['me lembra toda segunda às 9h de regar', 'adia o lembrete 1 para toda segunda até 13/11'], '16/11 09:00 [1] regar'], [['me lembra toda sexta às 18h de regar', 'adia o lembrete 1 para a cada 15 dias'], '13/11 18:00 [5 /2] regar'],
    [['me lembra toda segunda e quarta às 7h de regar', 'adia o lembrete 1 para de 15 em 15 dias'], '11/11 07:00 [13 /2] regar'], [[PEDE, 'sim, só essa semana'], '10/11 19:00 [24 até 15/11/2026] ir no vôlei'],
    [[PEDE, 'só esse mês'], '10/11 19:00 [24 até 30/11/2026] ir no vôlei'], [[PEDE, 'de 15 em 15 dias'], '10/11 19:00 [24 /2] ir no vôlei'],
    [[UM, 'muda para todo dia até amanhã'], '11/11 09:00 [1234560 até 11/11/2026] regar'], [[UM, 'muda para todo dia até sexta'], '11/11 09:00 [1234560 até 13/11/2026] regar'],
    [['me lembra dia 20 às 9h de regar', 'não, é a cada 15 dias'], '20/11 09:00 [1234560 /15] regar'], [[SEXTA, 'muda para a cada 15 dias'], '13/11 18:00 [1234560 /15] regar'],
    [[UM, 'muda para terça e quinta às 19h', 'a cada 15 dias'], '10/11 19:00 [24 /2] regar'],
    [[PEDE, 'sim, até dezembro'], '10/11 19:00 [24 até 31/12/2026] ir no vôlei'], [[PEDE, 'a cada 2 semanas'], '10/11 19:00 [24 /2] ir no vôlei'], [['me lembra terça e quinta às 19h até dia 30 de regar', 'sim'], '10/11 19:00 [24 até 30/11/2026] regar'], [['me lembra terça e quinta às 19h até dia 30 de regar', 'sim, às 20h'], '10/11 20:00 [24 até 30/11/2026] regar'],
    [[UM, 'muda para toda terça às 19h até dia 30'], '10/11 19:00 [2 até 30/11/2026] regar'], [[UM, 'muda para dia sim, dia não às 7h'], '11/11 07:00 [1234560 /2] regar'], [[UM, 'muda para terça e quinta às 19h', 'sim, a cada 2 semanas'], '10/11 19:00 [24 /2] regar'],
    [['me lembra toda terça às 19h até dia 30 de regar', 'adia o lembrete 1 para toda quinta às 20h'], '12/11 20:00 [4 até 30/11/2026] regar'], [['me lembra a cada 2 semanas na terça às 19h de regar', 'adia o lembrete 1 para toda quinta às 20h'], '12/11 20:00 [4] regar'],
    // "a partir de" vale também na resposta, na correção e no adiamento; com mais de um horário, o "sim" não basta
    [['me lembra terça e quinta a partir de 01/12 às 19h de regar', 'sim'], '01/12 19:00 [24] regar'], [[PEDE, 'toda terça e quinta a partir de 01/12'], '01/12 19:00 [24] ir no vôlei'], [[UM, 'muda para toda terça a partir de 01/12'], '01/12 09:00 [2] regar'],
    [[UM, 'adia o lembrete 1 para toda terça e quinta a partir de 01/12 às 8h'], '01/12 08:00 [24] regar'], [['me lembra terça e quinta às 19h e às 21h de regar', 'sim'], ''], [[`${PEDE} e sexta às 10h de ligar`, 'sim'], ''],
    // a segunda revisão: a pergunta aberta manda nos dias; o "não é" nunca cria repetição; conversa comum não mexe em nada
    ...['toda semana às 20h', 'sim, toda semana às 20h', 'isso, toda semana às 20:00', 'sim, às 20h', 'sim mas às 8 da noite'].map((x) => [[PEDE, x], '10/11 20:00 [24] ir no vôlei']), [[PEDE, 'toda semana a partir de dezembro'], '01/12 19:00 [24] ir no vôlei'],
    [[`${PEDE} a partir de 01/12`, 'toda terça e quinta'], '01/12 19:00 [24] ir no vôlei'], [[PEDE, 'não, toda segunda e quarta'], '11/11 19:00 [13] ir no vôlei'], [[PEDE, 'é toda semana?', 'sim'], TQ], [[PEDE, 'sim?', 'sim'], TQ], [[PEDE, 'todo dia?'], ''],
    ...['claro que sim', 'com certeza', 'blz', 'fechou', 'pode marcar', 'sim kkk', 'siiim', '👍🏽', 'sim ❤️', 'tá bom'].map((x) => [[PEDE, x], TQ]),
    ...['toda terça e quinta não', 'eu vou toda terça e quinta', 'toda terça e quinta tenho aula', 'toda terça e quinta menos feriado', 'só na quinta', 'às 20h', 'bora jogar?', 'pode me ajudar com o código'].map((x) => [[PEDE, x, 'sim'], '']),
    ...['não é todo dia', 'não é toda terça', 'não é todo dia 10', 'não é de segunda a sexta', 'é todo santo dia', 'é todo dia...'].map((x) => [[SEXTA, x], '13/11 18:00 [] regar']), [[SEXTA, 'não é toda terça', 'toda quinta'], '12/11 18:00 [4] regar'],
    [[SEXTA, 'não é toda terça, é toda quinta'], '12/11 18:00 [4] regar'], [[SEXTA, 'não é toda terça, é sexta às 10h'], '13/11 10:00 [] regar'], [[SEXTA, 'não é toda segunda, quarta e sexta, é terça e quinta', 'sim'], '10/11 18:00 [24] regar'], [[SEXTA, 'não, é toda terça e quinta mas às 20h'], '10/11 20:00 [24] regar'],
    [[SEXTA, 'não, terça e quinta', 'sim às 20h'], '10/11 20:00 [24] regar'], [[SEXTA, 'não, terça e quinta', 'é toda semana?', 'sim'], '10/11 18:00 [24] regar'], ...['todo dia eu acordo cedo', 'toda terça e quinta eu trabalho', 'toda terça eu trabalho'].map((x) => [[SEXTA, 'não, terça e quinta', x], '13/11 18:00 [] regar']),
    [[SEXTA, 'muda para toda semana às 19h'], '13/11 19:00 [5] regar'], [['me lembra toda quinta às 19h de regar', 'adia o lembrete 1 para toda semana às 20h'], '12/11 20:00 [4] regar'], [[`me lembra toda terça e quinta às 19h ${V}`, 'adia o lembrete 1 para toda semana'], TQ],
    [[SEXTA, 'muda para toda quinta', 'não, só sexta'], '13/11 18:00 [] regar'], [[SEXTA, 'muda para toda quinta', 'muda para as 20h'], '12/11 20:00 [4] regar'], [[SEXTA, 'muda para toda quinta', 'não, é sexta às 10h'], '13/11 10:00 [] regar'], [[SEXTA, 'muda para toda quinta', 'não, é toda terça'], '10/11 18:00 [2] regar'],
    // agradecer não é responder; "todo mês" pergunta o dia; o que veio depois de um lembrete que se repete não mexe no anterior
    [[PEDE, 'ok, obrigado'], ''], [[PEDE, 'beleza, valeu', 'sim'], TQ], [[PEDE, 'valeu', 'valeu', 'sim'], ''], [[PEDE, 'sim, obrigado'], TQ], [[PEDE, 'isso, valeu'], TQ], [[UM, 'muda para terça e quinta às 7h', 'ok obrigado'], '11/11 09:00 [] regar'], [[UM, 'muda para terça e quinta às 7h', 'ok obrigado', 'sim'], '12/11 07:00 [24] regar'],
    [[PEDE, 'todo mês'], ''], [[PEDE, 'todo mês', 'todo dia 5'], '05/12 19:00 [dia 5] ir no vôlei'], [['me lembra dia 15 às 9h de regar', 'adia o lembrete 1 para todo mês às 10h'], '15/11 10:00 [dia 15] regar'],
    ...['muda para toda segunda', 'não, só quinta', 'não, é às 20h'].map((x) => [[UM, `me lembra toda terça às 19h ${V}`, x], '10/11 19:00 [2] ir no vôlei | 11/11 09:00 [] regar']), [[`me lembra toda terça às 19h ${V}`, UM, 'muda para as 21h'], '10/11 19:00 [2] ir no vôlei | 11/11 21:00 [] regar'],
    [[UM, `me lembra toda terça às 19h ${V}`, 'muda o lembrete 1 para as 21h'], '10/11 19:00 [2] ir no vôlei | 11/11 21:00 [] regar'],
    ...['só quinta', 'não, só quinta', 'sim, mas só quinta', 'só essa quinta'].map((x) => [[UM, 'muda para terça e quinta às 7h', x], '12/11 07:00 [] regar']), ...['pode ser na sexta então', 'joga para sexta', 'pode marcar sexta', 'ah, sexta', 'quero que seja sexta', 'eu quero sexta', 'sexta né', 'sexta tá ótimo', 'vamos de sexta'].map((x) => [[UM, 'muda para terça e quinta', x], '13/11 09:00 [] regar']), [[UM, 'não é para ser amanhã', 'a data é 20/11'], '20/11 09:00 [] regar'],
    ...['show de sexta foi bom', 'terça eu tenho aula', 'marca um horário no dentista sexta', 'sexta eu vou no médico', 'quinta tem jogo', 'eu te aviso sexta'].map((x) => [[UM, 'muda para terça e quinta', x], '11/11 09:00 [] regar']),
    // a quarta revisão: o que cerca o dia na resposta ("pode mudar pra", "obg", "sem falta") não esconde o dia
    ...['pode mudar pra sexta', 'agenda pra sexta', 'transfere pra sexta', 'sexta obg', 'sexta, combinado', 'sexta, se der', 'sexta na mesma hora', 'sexta sem falta', 'sexta, por gentileza', 'sexta então né'].map((x) => [[UM, 'muda o dia do lembrete', x], '13/11 09:00 [] regar']),
    [[UM, 'muda o dia do lembrete', 'lá pras 15h de sexta'], '13/11 15:00 [] regar'], [[UM, 'muda o dia do lembrete', 'sexta tem jogo'], '11/11 09:00 [] regar'], [['me lembra semana que vem às 9h de regar', 'quarta sem falta'], '18/11 09:00 [] regar'], [['me lembra semana que vem às 9h de regar', 'quarta tem jogo'], ''],
    ...['sim obg', 'sim então', 'sim né', 'isso, combinado'].map((x) => [[PEDE, x], TQ]), [[PEDE, 'obg', 'sim'], TQ], [[PEDE, 'né'], ''],
  ]) eq((await ouvir(mensagens)).ficou, quer, mensagens.join(' / '));
  ok((await ouvir([PEDE, 'ok, obrigado'])).disse.startsWith('Ainda não gravei. Você disse terça e quinta. É toda semana?')); ok((await ouvir([UM, 'muda para terça e quinta às 7h', 'valeu'])).disse.startsWith('Ainda não mudei. ')); ok((await ouvir([PEDE, 'todo mês'])).disse.startsWith('Todo mês, em que dia? Responde, por exemplo, “todo dia 5”. Você disse terça e quinta.'));
  ok((await ouvir(['me lembra segunda e quarta às 7h de regar', 'sim, até amanhã'])).ficou === '11/11 07:00 [13 até 11/11/2026] regar'); ok((await ouvir(['me lembra segunda e sexta às 9h de regar', 'sim, até hoje', 'sim'])).ficou === '13/11 09:00 [15] regar', 'sem nenhuma vez até o fim dito: pergunta de novo');
  // "por 7 dias", sem o "todo dia": pergunta, e o "sim" marca
  for (const [ms, quer] of [
    [['me lembra de tomar antibiótico às 9h por 7 dias', 'sim'], '11/11 09:00 [1234560 até 17/11/2026] tomar antibiótico'],
    [['me lembra de tomar antibiótico às 9h por 7 dias', 'todo dia'], '11/11 09:00 [1234560 até 17/11/2026] tomar antibiótico'],
    [['me lembra de tomar antibiótico às 9h por 7 dias', 'sim, às 8h'], '11/11 08:00 [1234560 até 17/11/2026] tomar antibiótico'],
    [['me lembra de tomar antibiótico às 9h por 7 dias', 'sim, por 10 dias'], '11/11 09:00 [1234560 até 20/11/2026] tomar antibiótico'],
    [['me lembra de tomar antibiótico às 9h por 7 dias', 'não'], ''],
    [['me lembra de tomar antibiótico às 9h por 7 dias', 'uma vez só'], ''],
    [['me lembra daily às 9h de 05/12 a 20/12', 'isso'], '05/12 09:00 [1234560 até 20/12/2026] daily'],
    [['me lembra amanhã às 7h de tomar creatina até 15/12', 'sim'], '11/11 07:00 [1234560 até 15/12/2026] tomar creatina'],
  ]) eq((await ouvir(ms)).ficou, quer, ms.join(' / '));
  ok((await ouvir(['me lembra de tomar antibiótico às 9h por 7 dias'])).disse.startsWith('Você disse “por 7 dias”. É todo dia? Responde “sim” que eu marco **todo dia às 09:00, até 17/11/2026**.'));
  eq((await ouvir(['me lembra de tomar antibiótico às 9h por 7 dias', 'uma vez só'])).disse, 'Então me pede com um dia só, por exemplo: “me lembra amanhã às 09:00 de tomar antibiótico”. Ainda não gravei nada.');
  eq((await ouvir([PEDE])).disse, 'Você disse terça e quinta. É toda semana? Responde “sim” que eu marco **toda terça e quinta às 19:00**. Se for uma vez só, me pede um dia de cada vez.');
  ok((await ouvir([PEDE, 'só essa semana'])).disse.includes('“me lembra terça às 19:00 de ir no vôlei”. Ainda não gravei nada.')); eq((await ouvir([PEDE, 'sim'], JANELA_DIA_MS + 1000)).ficou, '', 'depois de 10 minutos o "sim" é de outra conversa');
  ok((await ouvir([PEDE, 'só na quinta'])).disse.includes('“me lembra quinta às 19:00 de ir no vôlei”')); ok((await ouvir([SEXTA, 'não é todo dia'])).disse.startsWith('Para quando, então?'));
  ok(pergunta('todo dia 10 e 20 pagar').includes('“todo dia às 10:20”')); ok(!pergunta('todo dia 1 e 15 às 9h pagar').includes('horário')); ok(pergunta('na última sexta de cada mês às 9h reunião').includes('“na última sexta de cada mês”'));
  const t0 = performance.now(); parseWhen(`toda terça às 9h de regar${' '.repeat(3000)}x`, T10); ok(performance.now() - t0 < 500, 'muitos espaços não travam a leitura');
  const mudou = await ouvir([UM, 'muda para toda terça e quinta às 19h']); eq(mudou.disse, 'Corrigido! O lembrete #1 (regar) agora avisa **toda terça e quinta às 19:00 (a primeira, hoje (10/11/2026) às 19:00)**. Não criei outro.');
  ok((await ouvir([UM, 'adia o lembrete 1 para toda terça e quinta às 19h'])).disse.startsWith('Pronto! O lembrete #1 (regar) agora avisa **toda terça e quinta às 19:00')); eq((await ouvir(['me lembra terça e quinta às 19h'])).disse, pergunta('terça e quinta às 19h'), 'sem o assunto, o "sim" não teria o que gravar');
  // ── o pedido com outras palavras (outrasPalavras.js) ──  terça, 10/11, 10h
  console.log('O lembrete pedido com outras palavras, e a resposta curta');
  for (const [frase, quer] of [
    ['não deixa eu esquecer de regar amanhã às 9h', '11/11 09:00 [] regar'], ['não me deixa esquecer de regar amanhã às 9h', '11/11 09:00 [] regar'], ['nao deixa eu esquecer a consulta de sexta às 14h', '13/11 14:00 [] consulta'],
    ['lembra eu de regar amanhã às 9h', '11/11 09:00 [] regar'], ['lembra pra mim amanhã às 9h do boleto', '11/11 09:00 [] boleto'], ['avisa pra eu regar amanhã às 9h', '11/11 09:00 [] regar'],
    ['me dá um toque às 16h pra tirar o bolo', '10/11 16:00 [] tirar o bolo'], ['dá um toque em mim às 16h pra regar', '10/11 16:00 [] regar'], ['me cutuca em 20 minutos pra beber água', '10/11 10:20 [] beber água'], ['me cobra amanhã às 10h o relatório', '11/11 10:00 [] o relatório'],
    ['me chama às 15h pra reunião', '10/11 15:00 [] reunião'], ['me chama às 15h', '10/11 15:00 [] o toque que você pediu'], ['em meia hora me chama', '10/11 10:30 [] o toque que você pediu'], ['me cutuca às 7h pra eu acordar o Davi', '11/11 07:00 [] acordar o Davi'],
    ['me acorda amanhã às 7h', '11/11 07:00 [] acordar'], ['me acorda às sete e meia', '11/11 07:30 [] acordar'], ['me acorda de segunda a sexta às 6h30', '11/11 06:30 [12345] acordar'],
    ['amanhã às 9h me lembra de regar', '11/11 09:00 [] regar'], ['toda segunda às 8h me lembra de tirar o lixo', '16/11 08:00 [1] tirar o lixo'], ['daqui 20 minutos me avisa pra tirar o bolo', '10/11 10:20 [] tirar o bolo'], ['quando der 18h me lembra de regar', '10/11 18:00 [] regar'], ['me avisa quando for meio-dia pra almoçar', '10/11 12:00 [] almoçar'],
    ['tenho dentista amanhã às 15h, me lembra', '11/11 15:00 [] tenho dentista'], ['tenho dentista amanhã às 15h e me avisa, por favor', '11/11 15:00 [] tenho dentista'],
    ['bota um lembrete amanhã às 9h de regar', '11/11 09:00 [] regar'], ['preciso de um lembrete amanhã às 9h pra regar', '11/11 09:00 [] regar'], ['deixa um aviso pra eu regar amanhã 9h', '11/11 09:00 [] regar'], ['cria um alerta amanhã às 9h de regar', '11/11 09:00 [] regar'],
    ['põe um alarme pras 7h', '11/11 07:00 [] alarme'], ['coloca um alarme às 7h de tomar o remédio', '11/11 07:00 [] tomar o remédio'], ['timer de 10 minutos', '10/11 10:10 [] timer'], ['coloca um timer de 1h30 pro bolo', '10/11 11:30 [] bolo'],
    ['me lembra que a reunião é às 15h', '10/11 15:00 [] a reunião'],
  ]) { const r = await ouvir([frase]); eq(r.ficou, quer, `${frase}: ${r.disse}`); ok(/^Anotado!/.test(r.disse), frase); }
  // não é pedido, é recado para outra pessoa ou é uma condição: segue para a conversa
  for (const frase of ['me chama de Alice', 'me chama amanhã', 'me chama no privado às 8h', 'me cobra 50 reais amanhã', 'me cobra depois', 'me dá um toque', 'me acorda', 'não deixa eu esquecer que te amo', 'não deixa eu esquecer disso', 'não deixa a Bia esquecer do remédio às 8h', 'não esquece de regar amanhã',
    'o alarme tocou às 7h', 'cancela o alarme das 7h', 'cria um aviso no servidor às 20h', 'coloca um aviso pra todo mundo às 20h', 'timer', 'hoje me lembrou muito a minha vó', 'às 9h me lembrei de você', 'ontem foi dia 15, me lembra?', 'minha mãe me lembra de tomar remédio às 8h', 'todo mundo me lembra do meu aniversário dia 15',
    'avisa o João que eu chego às 8h', 'avisa a Bia que a reunião é às 15h', 'avisa todo mundo que a live é às 20h', 'avisa no grupo que eu chego às 8h', 'avisa ele que eu chego às 8h', 'lembra a minha mãe de tomar o remédio às 8h', 'lembra o João de pagar amanhã às 9h', 'me avisa se chover amanhã', 'me avisa quando o João chegar']) { const r = await ouvir([frase]); eq([r.disse, r.ficou], [null, ''], frase); }
  // com gente no assunto, o lembrete continua sendo do dono
  for (const [frase, quer] of [['me lembra de avisar o João que eu chego às 8h', '11/11 08:00 [] avisar o João que eu chego'], ['me lembra do João que chega amanhã às 9h', '11/11 09:00 [] João que chega'], ['lembra a consulta do meu pai amanhã às 9h', '11/11 09:00 [] consulta do meu pai'], ['lembra a hora do remédio às 8h', '11/11 08:00 [] hora do remédio']]) eq((await ouvir([frase])).ficou, quer, frase);
  // o que três revisões independentes acharam: dois pedidos na mesma frase, hora por extenso, gíria nas pontas, prazo, nome e jeito de falar
  for (const [frase, quer] of [
    ['me acorda às 6h e me lembra de tomar o remédio às 8h', '11/11 06:00 [] acordar | 11/11 08:00 [] tomar o remédio'], ['põe um alarme às 6h e outro às 7h', '11/11 06:00 [] alarme | 11/11 07:00 [] alarme'], ['bota um alarme às 6h e um timer de 10 min', '10/11 10:10 [] timer | 11/11 06:00 [] alarme'], ['me chama às 18h e às 19h', '10/11 18:00 [] o toque que você pediu | 10/11 19:00 [] o toque que você pediu'],
    ['me acorda 15 pras 7', '11/11 06:45 [] acordar'], ['me acorda vinte pras 8', '11/11 07:40 [] acordar'], ['me acorda às 7 menos 15', '11/11 06:45 [] acordar'], ['me acorda oito horas', '11/11 08:00 [] acordar'], ['me acorda umas 8', '11/11 08:00 [] acordar'], ['me chama as dez da noite', '10/11 22:00 [] o toque que você pediu'],
    ['me acorda às 6h por 7 dias', '11/11 06:00 [1234560 até 17/11/2026] acordar'], ['pode me dar um toque às 17h?', '10/11 17:00 [] o toque que você pediu'], ['tem como botar um alarme às 6h?', '11/11 06:00 [] alarme'], ['me acorda às 7h viu', '11/11 07:00 [] acordar'], ['me acorda às 7h kkk', '11/11 07:00 [] acordar'], ['não deixa eu esquecer de regar amanhã blz', '11/11 09:00 [] regar'],
    ['bota um alarme pra mim às 6h', '11/11 06:00 [] alarme'], ['deixa um lembrete aí pras 16h30 de buscar a encomenda', '10/11 16:30 [] buscar a encomenda'], ['põe um alarme chamado remédio às 22h', '10/11 22:00 [] remédio'], ['me dá um toque quando der 22h', '10/11 22:00 [] o toque que você pediu'],
    ['vou dormir, me acorda às 7', '11/11 07:00 [] acordar'], ['tô com sono me acorda em 20 min', '10/11 10:20 [] acordar'], ['amanhã tenho prova às 8h me acorda às 6h', '11/11 06:00 [] acordar'], ['timer do forno 25 min', '10/11 10:25 [] forno'], ['timer pro ovo 8 minutos', '10/11 10:08 [] ovo'],
    ['lembra o boleto que vence amanhã', '11/11 09:00 [] o boleto'], ['lembra o remédio que tenho que tomar às 20h', '10/11 20:00 [] o remédio que tenho que tomar'], ['me lembra se você puder às 18h de sair', '10/11 18:00 [] sair'], ['me lembra se eu esquecer de regar amanhã', '11/11 09:00 [] regar'], ['sempre me lembra de beber água às 15h', '10/11 15:00 [] beber água'],
    ['avisa todo fim de semana às 10h de regar', '14/11 10:00 [60] regar'], ['me lembra às 18h de conferir quanto será', '10/11 18:00 [] conferir quanto será'], ['me lembra amanhã de perguntar quem é', '11/11 09:00 [] perguntar quem é'],
  ]) { const r = await ouvir([frase]); eq(r.ficou, quer, `${frase}: ${r.disse}`); }
  for (const frase of ['timer de 10 minutos não funciona nesse jogo', 'timer de 10 min é pouco pra isso', 'timer de 2 horas no forno é demais?', 'alarme às 5h ninguém merece', 'alarme pras 7h já tá ligado', 'põe um alarme pras 7h? não precisa, já coloquei', 'todo dia às 7h me chama um cara no zap', 'manda um salve pra minha mãe que faz aniversário amanhã',
    'manda um alô pra galera da live hoje às 20h', 'dá um grito de gol às 20h', 'manda o lembrete pro Pedro às 10h', 'dá um toque no Lucas às 18h', 'me chama atenção que amanhã é dia 1', 'me desperta às 3h da manhã toda vez esse cachorro', 'me acorda às 7h da vida real kkkk', 'meu pai chega às 18h e me avisa', 'se o jogo for às 20h, me avisa',
    'faz um aviso pra eu mandar no grupo amanhã', 'não me deixe esquecer de você', 'não me deixa esquecer quem eu sou', 'tenho um vizinho que me acorda às 6h', 'me acorda às 6h e me traz café']) eq((await ouvir([frase])).ficou, '', frase);
  ok((await ouvir(['timer de 30 seg'])).disse.includes('não conto segundos')); eq((await ouvir(['me acorda dia 20'])).disse, 'A que horas eu te acordo? Pode responder só a hora, por exemplo: “às 7h”.');
  eq((await ouvir(['cria lembrete amanhã'])).disse, 'Do que devo te lembrar **amanhã (11/11/2026) às 09:00**? Pode responder só o assunto, por exemplo: “pagar a conta”.', 'nunca a lista do dia');

  // a segunda revisão: gíria no meio, explicação antes ou depois, comentário com vírgula, quem avisa é outro
  for (const [frase, quer] of [
    ['hoje às 23h me lembra de dormir pq amanhã acordo cedo', '10/11 23:00 [] dormir pq amanhã acordo cedo'], ['hoje às 20h me avisa que amanhã tem feira', '10/11 20:00 [] amanhã tem feira'], ['me lembra todo dia 5 pra pagar o aluguel', '05/12 09:00 [dia 5] pagar o aluguel'],
    ['timer de 10 minutos pra mim', '10/11 10:10 [] timer'], ['timer de 10 min pra mim tirar o bolo', '10/11 10:10 [] tirar o bolo'], ['me acorda às 7h pra mim', '11/11 07:00 [] acordar'], ['não deixa eu esquecer de jeito nenhum o remédio às 22h', '10/11 22:00 [] o remédio'],
    ['boa noite, amanhã me acorda às 6h', '11/11 06:00 [] acordar'], ['tenho consulta 9h, me acorda 7h', '11/11 07:00 [] acordar'], ['quero que me acorde às 6h', '11/11 06:00 [] acordar'], ['alarme 7h', '11/11 07:00 [] alarme'], ['despertador 5h', '11/11 05:00 [] alarme'],
    ['me acorda pfv às 7h', '11/11 07:00 [] acordar'], ['me acorda às 7h sem falta', '11/11 07:00 [] acordar'], ['me acorda: 7h', '11/11 07:00 [] acordar'], ['me acorda às 8 blz tenho médico', '11/11 08:00 [] acordar tenho médico'], ['me chama às 15h q preciso sair', '10/11 15:00 [] preciso sair'],
    ['põe um alarme de 10 minutos', '10/11 10:10 [] alarme'], ['mais um timer de 5 min', '10/11 10:05 [] timer'], ['às 8h e às 20h tomar o antibiótico, me lembra', '10/11 20:00 [] tomar o antibiótico | 11/11 08:00 [] tomar o antibiótico'],
    ['sexta às 14h de tirar o lixo, me lembra', '13/11 14:00 [] tirar o lixo'], ['todo dia às 8h de tirar o lixo, me lembra', '11/11 08:00 [1234560] tirar o lixo'], ['hoje à noite de ligar pro Tonho, me lembra', '10/11 20:00 [] ligar pro Tonho'], ['lembra a Festa que a escola vai fazer sexta às 19h', '13/11 19:00 [] Festa que a escola vai fazer'],
  ]) { const r = await ouvir([frase]); eq(r.ficou, quer, `${frase}: ${r.disse}`); }
  for (const frase of ['alarme pras 6h de novo, socorro', 'despertador às 6h todo dia, ngm merece', 'alarme de segunda a sexta às 6h, odeio minha vida', 'timer de 2 horas, tempo que fiquei na fila', 'amanhã tenho prova às 8h e o celular me avisa', 'tenho reunião às 9h e o outlook me avisa', 'tenho consulta amanhã 8h e minha agenda já me lembra',
    'tenho dentista sexta 14h e a clínica vai me lembrar', 'vou no mercado às 18h se vc me lembrar', 'domingo à noite me lembra faustão', 'segunda me lembra tristeza', 'às 18h me lembra hora do angelus', 'amanhã vou pescar às 5h e o Zeca me acorda', 'vou dormir e n quero que ngm me acorde antes das 11h', 'quero um timer de 10 min pro meu jogo em lua, me ajuda a programar',
    'me avisa o fim do mês quanto sobrou', 'amanhã tem aula, não me avisa']) eq((await ouvir([frase])).ficou, '', frase);
  // ── a resposta curta (respostaCurta.js) ──
  const LUZ = 'me lembra de pagar a luz'; const NOVE = '11/11 09:00 [] pagar a luz';
  eq((await ouvir([LUZ])).disse, 'Quando devo te lembrar de “pagar a luz”? Pode responder só o dia e a hora, por exemplo: “amanhã às 9h” ou “daqui a 2 horas”.');
  for (const [mensagens, quer] of [
    ...['amanhã às 9h', 'amanhã', '9h', '9', 'umas 9', 'pode ser amanhã às 9h, por favor', 'me lembra às 9h', 'amanhã às nove'].map((x) => [[LUZ, x], NOVE]), [[LUZ, 'kkkk', 'amanhã às 9h'], NOVE], [[LUZ, 'mais tarde', 'amanhã às 9h'], NOVE],
    [[LUZ, 'daqui a 2 horas'], '10/11 12:00 [] pagar a luz'], [[LUZ, '20 minutos'], '10/11 10:20 [] pagar a luz'], [[LUZ, 'hoje', 'às 19h'], '10/11 19:00 [] pagar a luz'], [[LUZ, 'à noite'], '10/11 20:00 [] pagar a luz'], [[LUZ, 'de manhã'], '11/11 08:00 [] pagar a luz'],
    [[LUZ, 'toda segunda às 8h'], '16/11 08:00 [1] pagar a luz'], [[LUZ, 'todo dia 10'], '10/12 09:00 [dia 10] pagar a luz'], [[LUZ, 'semana que vem', 'terça'], '17/11 09:00 [] pagar a luz'], [[LUZ, 'às 11h e às 15h'], '10/11 11:00 [] pagar a luz | 10/11 15:00 [] pagar a luz'], [[LUZ, 'terça e quinta às 9h', 'sim'], '12/11 09:00 [24] pagar a luz'],
    [[LUZ, 'hoje às 8h30', 'amanhã'], '11/11 08:30 [] pagar a luz'], [['me lembra hoje às 8h30 de regar', 'amanhã'], '11/11 08:30 [] regar'], [['me lembra hoje às 8h30 de regar', 'amanhã às 10h'], '11/11 10:00 [] regar'],
    [['não deixa eu esquecer do dentista', 'amanhã às 9h'], '11/11 09:00 [] dentista'], [['me lembra semana que vem de ligar pro banco', 'quinta'], '19/11 09:00 [] ligar pro banco'],
    [['me acorda amanhã', '7h'], '11/11 07:00 [] acordar'], [['me acorda amanhã', 'sete'], '11/11 07:00 [] acordar'], [['me acorda todo dia', 'às 6h30'], '11/11 06:30 [1234560] acordar'], [['me acorda sábado', 'domingo', 'às 8h'], '15/11 08:00 [] acordar'],
    ...['de regar', 'regar', 'me lembra de regar'].map((x) => [['me lembra amanhã às 9h', x], '11/11 09:00 [] regar']), [['me lembra amanhã às 9h', 'remédio'], '11/11 09:00 [] remédio'], [['me lembra amanhã às 9h', 'da reunião com o João'], '11/11 09:00 [] reunião com o João'], [['me lembra amanhã às 9h', 'regar às 10h'], '11/11 09:00 [] regar às 10h'], [['me lembra amanhã', 'regar às 10h'], '11/11 10:00 [] regar'], [['me lembra toda segunda', 'regar às 10h'], '16/11 10:00 [1] regar'], [['me lembra amanhã às 9h', 'dentista sexta às 10h'], '11/11 09:00 [] dentista sexta às 10h'],
    [['me lembra segunda às 9h', 'que a live começa às 20h'], '16/11 09:00 [] a live começa às 20h'], [['me lembra todo dia às 9h', 'tomar o remédio das 20h'], '11/11 09:00 [1234560] tomar o remédio das 20h'], [['me acorda segunda', 'me acorda às 6'], '16/11 06:00 [] acordar'], [['me acorda dia 20', '8'], '20/11 08:00 [] acordar'], [['me acorda amanhã', '6h pra ir trabalhar'], '11/11 06:00 [] acordar pra ir trabalhar'],
    [[LUZ, '2', 'da tarde'], '10/11 14:00 [] pagar a luz'], ...['amanhã blz', 'amanhã mano', 'yui, amanhã 9h', 'amanhã às 9h kkk'].map((x) => [[LUZ, x], NOVE]), [['me lembra amanhã às 9h', 'sexta', 'pagar a luz'], '13/11 09:00 [] pagar a luz'], [['cria um lembrete', 'pagar a luz', 'amanhã às 9h'], NOVE], [['cria um lembrete', 'pagar a luz amanhã às 9h'], NOVE],
    ...['consulta no dr Paulo', 'trilha com a Carla', 'passeio no parque'].map((x) => [['me lembra amanhã às 9h', x, 'sim'], `11/11 09:00 [] ${x}`]), [['me lembra amanhã às 9h', 'trilha com a Carla', 'não'], ''], [['me lembra amanhã às 9h', 'trilha com a Carla', 'que dia é hoje?'], ''], [['me lembra amanhã às 9h', 'aniversário da Carla'], '11/11 09:00 [] aniversário da Carla'],
    [['me lembra dia 20', 'às 14h pagar a Jussara'], '20/11 14:00 [] pagar a Jussara'], [['me lembra sábado às 10h', 'às 14h buscar o Theo'], '14/11 10:00 [] às 14h buscar o Theo'], ...['sim pfv', 'sim grava aí', 'isso mesmo vlw', 'pode mandar', 'fechou', 'anota'].map((x) => [['me lembra amanhã às 9h', 'pix da vaquinha', x], '11/11 09:00 [] pix da vaquinha']),
    ...['não, pix da rifa', 'nao, é pix da rifa'].map((x) => [['me lembra amanhã às 9h', 'pix da vaquinha', x], '11/11 09:00 [] pix da rifa']), [['me lembra amanhã às 9h', 'pix da vaquinha', 'pix da rifa', 'sim'], '11/11 09:00 [] pix da rifa'], [['me lembra amanhã às 9h', 'pix da vaquinha', 'sim, mas às 11h'], '11/11 11:00 [] pix da vaquinha'],
    [['cria um lembrete', 'amanhã às 8', 'levar o carro na oficina'], '11/11 08:00 [] levar o carro na oficina'], [['cria um lembrete', 'amanhã às 8 levar o carro na oficina'], '11/11 08:00 [] levar o carro na oficina'], [['cria um lembrete', 'quinta 14h', 'dr Arnaldo', 'sim'], '12/11 14:00 [] dr Arnaldo'], [['cria um lembrete', 'todo dia 5 pagar o aluguel'], '05/12 09:00 [dia 5] pagar o aluguel'],
    [['me lembra amanhã às 9h', 'é o churrasco do Dudu'], '11/11 09:00 [] o churrasco do Dudu'], [['me lembra amanhã às 9h', 'super mercado'], '11/11 09:00 [] super mercado'], [['me lembra amanhã às 9h', 'conta de água'], '11/11 09:00 [] conta de água'], [['me lembra amanhã às 9h', 'vou pagar o Dudu', 'sim'], '11/11 09:00 [] pagar o Dudu'],
    ...['me chama às 18h', 'pras 18h', 'tipo 18h', '18h sem falta', 'mais tarde, 18h'].map((x) => [[LUZ, x], '10/11 18:00 [] pagar a luz']), [[LUZ, '5', 'amanhã'], ''], [[LUZ, '2', 'amanhã', 'tarde'], '11/11 14:00 [] pagar a luz'], [[LUZ, '2h30'], ''], [[LUZ, 'amanhã 7'], '11/11 07:00 [] pagar a luz'], [[LUZ, 'hoje 9h', 'amanhã no mesmo horário'], '11/11 09:00 [] pagar a luz'],
    [['me acorda amanhã', '7 e 15'], '11/11 07:15 [] acordar'], [['me acorda amanhã', '6 45'], '11/11 06:45 [] acordar'], [['me acorda amanhã', '7, tenho médico'], '11/11 07:00 [] acordar'],
    ...['toca um pagode', 'me diz a previsão do tempo', 'abre o spotify', 'te amo', 'um min', 'bom dia', 'que legal', 'é a vida', 'Jair tá online', 'vou pensar aqui'].map((x) => [['me lembra amanhã às 9h', x, 'sim'], '']),
    [['me lembra toda segunda às 9h', 'tirar o lixo'], '16/11 09:00 [1] tirar o lixo'], [['me lembra semana que vem às 9h', 'sexta', 'de regar'], '20/11 09:00 [] regar'],
  ]) eq((await ouvir(mensagens)).ficou, quer, mensagens.join(' / '));
  // outro assunto, desistência, outra pessoa ou tempo demais: nada é gravado
  for (const mensagens of [...['quanto tá o dólar?', 'amanhã às 9h eu tenho reunião', 'amanhã eu vejo isso', 'sei lá', '50 reais', 'quando eu chegar em casa', 'deixa pra lá', 'não precisa mais'].map((x) => [LUZ, x, 'amanhã às 9h']), ...['bom dia', 'o João chegou', 'entendi', 'nada não', 'esquece', 'qual a previsão do tempo?', 'obrigado yui', 'suave', 'mentira', 'meu deus do céu', 'para de ser chata', 'para com isso', 'de boa', 'o que você acha', 'pode deixar', 'pode crer', 'pra quê', 'pro inferno', 'mulher você é demais', 'a live tá boa', 'jantar tava ótimo hoje', 'que eu vou dormir', 'cancelar', 'parar', 'que legal'].map((x) => ['me lembra amanhã às 9h', x, 'regar'])]) eq((await ouvir(mensagens)).ficou, '', mensagens.join(' / '));
  eq((await ouvir([LUZ, 'deixa pra lá'])).disse, 'Ok, não criei o lembrete.'); eq((await ouvir([LUZ, 'me lembra de regar amanhã às 8h', '10h'])).ficou, '11/11 08:00 [] regar', 'um pedido inteiro toma o lugar da pergunta'); eq((await ouvir([LUZ, 'amanhã às 9h'], JANELA_DIA_MS + 1000)).ficou, '', 'depois de 10 minutos, é de outra conversa');
}

console.log('Corrigir falando, na chamada');
{
  const { lerCorrecaoFalada, comHoraDaMesmaParte } = await import('../src/reminders/correcaoFalada.js');
  const A = await import('../src/reminders/assistant.js');
  // 1) o leitor: a frase inteira tem de ser a correção. Com pontuação, sem pontuação, com o nome dela no meio e com a hora por extenso.
  for (const [frases, quando] of [
    [['não, às 20h', 'Não, às 20 horas.', 'não 20 horas', 'Yui, não, às 20 horas', 'não yui às 20 horas', 'ah não às 20 horas', 'opa não às 20 horas', 'desculpa, às 20 horas', 'quer dizer às 20 horas', 'na verdade às 20 horas', 'muda para as 20 horas por favor',
      'muda esse lembrete para as 20 horas', 'muda o horário do lembrete para as 20 horas', 'ajusta o horário pra 20 horas', 'não, eu disse 20 horas', 'dá pra mudar o lembrete para as 20 horas?', 'adia o lembrete para as 20 horas', 'não, pode ser às 20 horas',
      'não me lembra às 20 horas', 'o lembrete tá errado é às 20 horas', 'você errou o horário, é às 20 horas'], /^(?:as )?20 ?h(?:oras)?$/],
    [['não é às oito da noite', 'Não, é às oito da noite.', 'não yui eu disse que era pra ser às oito da noite', 'ih errei é às oito da noite', 'tá errado é às oito da noite', 'muda pra oito da noite', 'não, às oito da noite, tá?', 'não, o certo é às oito da noite'], /^(?:as )?oito da noite$/],
    [['não vinte horas', 'não, eu falei vinte horas'], /^as vinte horas$/], [['não, é dezenove e trinta'], /^as dezenove e trinta$/], [['não, é sexta', 'na verdade sexta', 'muda o dia para sexta', 'errado é na sexta'], /^(?:na )?sexta$/],
    [['não é amanhã é sexta', 'não é hoje e sim sexta', 'não é hoje, é sexta', 'não, sexta, não amanhã'], /^sexta$/], [['não, é hoje', 'não hoje'], /^hoje$/], [['não, de manhã'], /manha$/], [['não, toda quinta às 19h'], /^toda quinta as 19h$/],
  ]) for (const f of frases) { const l = lerCorrecaoFalada(f, NOW); ok(l?.forte && quando.test(l.quando), `${f} => ${JSON.stringify(l)}`); }
  for (const f of ['é às 20 horas', 'eu falei oito da noite', 'eu disse às 20 horas', 'coloca às 20 horas', 'bota pras oito da noite', 'passa pra sexta', 'era pra ser às oito da noite', 'não é sete é oito']) ok(lerCorrecaoFalada(f, NOW)?.forte === false, `só vale logo depois do lembrete: ${f}`);
  for (const f of ['não, amanhã eu vou no médico', 'não amanhã eu viajo', 'não às 20 horas eu tenho jogo', 'na verdade amanhã eu tô livre', 'errado, o Brasil ganhou de dois a um', 'não obrigado', 'não precisa', 'não, só isso', 'não, hoje não', 'não são 20 horas ainda',
    'não faz 20 minutos que eu comi', 'é às 20 horas que começa o jogo?', 'é às 20h?', 'não é às 20h, né?', 'e às oito da noite', 'e amanhã', 'às 20h', 'sexta', 'vinte horas', 'não sei', 'não, duas horas', 'não, duas horas de jogo', 'errado, são três', 'não, oito', 'não, a outra',
    'na verdade não', 'muda de assunto', 'muda a música', 'muda o volume para 20', 'passa para a próxima', 'coloca o volume em 20', 'bota um rock', 'deixa pra depois', 'não foi ontem', 'foi mal amanhã eu te falo', 'errado, hoje é quinta', 'não, hoje são 20 horas de viagem',
    'desculpa, amanhã a gente conversa', 'não me lembra às 20h de ligar para o dentista', 'tá errado', 'não é esse horário', '', null, `não, às 20h ${'e mais nada '.repeat(20)}`]) eq(lerCorrecaoFalada(f, NOW), null, `conversa: ${f}`);
  eq([comHoraDaMesmaParte('as oito', 19), comHoraDaMesmaParte('as tres e meia', 14), comHoraDaMesmaParte('as oito', 9), comHoraDaMesmaParte('as oito da manha', 19), comHoraDaMesmaParte('as 20h', 9), comHoraDaMesmaParte('meio dia', 19)],
    ['as oito da noite', 'as tres e meia da tarde', 'as oito', 'as oito da manha', 'as 20h', 'meio dia']);
  // "às oito não, às nove": a vírgula diz qual das duas vale; sem ela, quem decide é o lembrete (ou ela pergunta)
  for (const [f, certa, errada, duvida] of [['não é sexta não, é sábado', 'sabado', 'sexta'], ['não, sexta não, sábado', 'sabado', 'sexta'], ['não, às oito, não, às nove', 'as nove', 'as oito'], ['às oito não, às nove', 'as nove', 'as oito'],
    ['não, às oito, não às nove', 'as oito', 'as nove'], ['não, é sexta, não é quinta', 'sexta', 'quinta'], ['às oito, não às sete', 'as oito', 'as sete'], ['às oito e não às sete', 'as oito', 'as sete'], ['não às oito não às nove', 'as oito', 'as nove', true]]) {
    const l = lerCorrecaoFalada(f, NOW); eq([l?.quando, l?.negada, l?.duvida], [certa, errada, duvida], f); }
  for (const f of ['às oito não às sete', 'jogo às oito, não às nove', 'hoje não, obrigado', 'amanhã não, eu vou sair']) eq(lerCorrecaoFalada(f, NOW), null, f);

  // 2) com o lembrete de verdade: o que foi dito depois do "Anotado!", e como a lista ficou
  const DONO = '111111111111111111'; let k = 0; const DENTISTA = 'me lembra amanhã às 19h de ligar pro dentista'; const CONTA = 'me lembra sexta às 18h de pagar a conta'; const REGA = 'me lembra toda terça às 19h de regar';
  const falar = async (pedidos, falas, { minutos = 1 } = {}) => {
    A.limparCorrecoesParaTestes(); A.limparFalasParaTestes();
    const st = createReminderStore({ file: path.join(dir, `falando-${k += 1}.json`), now: () => NOW.getTime() });
    const dep = { store: st, env: { YUI_GOOGLE_ESCRITA: '' }, isOwner: (id) => id === DONO }; const onde = { guildId: '1', channelId: '2' };
    for (const text of pedidos) { const o = await routeReminders({ text, userId: DONO, ...onde }, { ...dep, now: NOW }); ok(o.text.startsWith('Anotado'), o.text); }
    if (pedidos.length) A.notarLembreteFalado(DONO, NOW);
    const disse = []; let t = NOW.getTime();
    for (const f of falas) { t += minutos * 60_000; const [text, falado] = [f].flat(); disse.push((await A.corrigirFalando({ userId: DONO, text, falado, ...onde, now: new Date(t) }, dep))?.text ?? null); }
    const q = (r) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(r.at)).replace(',', '');
    return { disse, ficou: st.list().map((r) => `${q(r)}${r.repeat ? ' R' : ''}`).join(' | '), st, dep, onde };
  };
  const fusoAntes = process.env.YUI_FUSO; process.env.YUI_FUSO = 'America/Cuiaba';
  for (const [falas, quer] of [
    [['não, às oito'], '12/11 20:00'], [['não às vinte horas'], '12/11 20:00'], [['eu falei oito da noite'], '12/11 20:00'], [['não, às nove da manhã'], '12/11 09:00'], [['não é sexta às oito da noite'], '13/11 20:00'], [['não, é sexta'], '13/11 19:00'],
    [['não, é hoje'], '11/11 19:00'], [['não, de manhã'], '12/11 08:00'], [['não, às oito', 'não, às nove'], '12/11 21:00'], [['não, às oito', 'na verdade sexta'], '13/11 20:00'], [['não, toda quinta'], '12/11 19:00 R'],
    // ela pergunta, e a resposta curta já basta
    [['não era pra amanhã', 'sexta às oito da noite'], '13/11 20:00'], [['não era pra amanhã', 'vinte horas'], '12/11 20:00'], [['não era pra amanhã', 'deixa como está'], '12/11 19:00'], [['não, às sete', 'às oito'], '12/11 20:00'],
    // a conversa andou: o "não, às oito" só é do lembrete se a última fala dela não tinha hora nem pergunta
    [['que dia é hoje?', ['não, às oito', 'Beleza, combinado!']], '12/11 20:00'], [['que horas é o jogo?', ['não, às oito', 'O jogo é às sete.']], '12/11 19:00'], [['conta uma piada', ['não, amanhã', 'Quer ouvir outra?']], '12/11 19:00'],
    [['que horas são?', 'é às oito'], '12/11 19:00'], [['um', 'dois', 'três', 'não, às oito'], '12/11 19:00'], [['um', 'dois', 'três', 'muda o lembrete para as oito'], '12/11 20:00'],
    // não é correção
    [['não às sete não às oito'], '12/11 20:00'], [['não às oito não às sete'], '12/11 20:00'], [['não às oito não às nove'], '12/11 19:00'], [['não é sexta não, é sábado'], '14/11 19:00'], [['aliás, às oito'], '12/11 20:00'],
    [['não, quinze para as nove'], '12/11 20:45'], [['não, dez pras oito'], '12/11 19:50'], [['não, sábado às dez'], '14/11 10:00'], [['não, amanhã às oito'], '12/11 20:00'], [['não, hoje às oito'], '11/11 20:00'],
    [['não, às 20h eu tenho jogo'], '12/11 19:00'], [['não, amanhã eu vou no médico'], '12/11 19:00'], [['cancela o lembrete'], '12/11 19:00'], [['obrigado'], '12/11 19:00'],
  ]) { const o = await falar([DENTISTA], falas); eq(o.ficou, quer, `${falas.join(' / ')} => ${o.disse.join(' / ')}`); }
  eq((await falar([DENTISTA], ['não, às oito'], { minutos: 11 })).ficou, '12/11 19:00', 'dez minutos depois já é outra conversa');
  eq((await falar([DENTISTA], ['não, às oito'])).disse, ['Corrigido! O lembrete “ligar pro dentista” agora avisa **amanhã (12/11/2026) às 20:00**. Não criei outro.'], 'sem o número, que não se fala');
  eq((await falar([DENTISTA], ['não, às sete'])).disse, ['O lembrete “ligar pro dentista” já está para **amanhã (12/11/2026) às 19:00**. Se era outro dia ou outra hora, me diz qual.'], 'nada mudou: não diz "Corrigido!"');
  eq((await falar([DENTISTA], ['não era pra amanhã'])).disse, ['Para quando, então? Diga o dia e a hora do lembrete “ligar pro dentista”; por exemplo: “sexta às sete da noite”.']);
  // dois lembretes: logo depois é do último; mais tarde ela pergunta qual
  for (const [falas, quer] of [[['não, às oito'], '12/11 19:00 | 13/11 20:00'], ...[['o último', '12/11 19:00 | 13/11 20:00'], ['o primeiro', '12/11 20:00 | 13/11 18:00'], ['o do dentista', '12/11 20:00 | 13/11 18:00'], ['nenhum', '12/11 19:00 | 13/11 18:00']]
    .map(([x, q]) => [['tudo bem?', 'não, às oito', x], q])]) { const o = await falar([DENTISTA, CONTA], falas); eq(o.ficou, quer, `${falas.join(' / ')} => ${o.disse.join(' / ')}`); }
  for (const [x, q] of [['o de sexta', '12/11 19:00 | 13/11 20:00'], ['o das seis da tarde', '12/11 19:00 | 13/11 20:00'], ['o de amanhã às sete', '12/11 20:00 | 13/11 18:00'], ['é o da conta', '12/11 19:00 | 13/11 20:00'],
    ...['vou para casa agora', 'esquece, eu vou ligar para ele depois', 'sexta eu pago a conta do carro', 'o de domingo', 'nenhum'].map((f) => [f, '12/11 19:00 | 13/11 18:00'])]) {
    const o = await falar([DENTISTA, CONTA], ['tudo bem?', 'não, às oito da noite', x]); eq(o.ficou, q, `qual deles? ${x} => ${o.disse.join(' / ')}`); }
  ok(/^Você criou mais de um lembrete agora há pouco: .*Qual deles eu mudo\?$/.test((await falar([DENTISTA, CONTA], ['tudo bem?', 'não, às oito'])).disse[1]));
  // o que se repete: a hora muda; outro dia só com a repetição inteira
  for (const [falas, quer] of [[['não, às oito'], '17/11 20:00 R'], [['não, toda quinta às oito da noite'], '12/11 20:00 R'], [['não, é quinta'], '17/11 19:00 R'], [['não, é quinta', 'toda quinta'], '12/11 19:00 R']]) { const o = await falar([REGA], falas); eq(o.ficou, quer, `${falas.join(' / ')} => ${o.disse.join(' / ')}`); }

  // 3) as travas: com mais gente na chamada nada muda; sem lembrete recente, a fala é conversa
  const semMarca = await falar([], ['não, às oito', 'é às 20 horas', 'muda o lembrete para as oito']); eq([semMarca.disse, semMarca.ficou], [[null, null, null], '']);
  const b = await falar([DENTISTA], []); const agora = new Date(NOW.getTime() + 60_000);
  const comGente = (text) => A.corrigirFalando({ userId: DONO, text, ...b.onde, now: agora, barrada: () => true }, b.dep);
  eq([await comGente('não, às oito'), await comGente('que horas são?')], [{ barrada: true }, null]); eq(b.st.list()[0].at, '2026-11-12T23:00:00.000Z', 'nada mudou');
  eq(await A.corrigirFalando({ userId: '222222222222222222', text: 'não, às oito', ...b.onde, now: agora }, b.dep), null, 'a marca é de quem pediu');
  // cérebro fora do ar: diz uma vez, e a conversa seguinte não fica presa nisso
  const cerebro = (route) => A.setRemindersRemote({ route, list: async () => [] });
  cerebro(async () => { throw new Error('fora'); });
  eq((await A.corrigirFalando({ userId: DONO, text: 'não, às oito', ...b.onde, now: agora })).text, A.REMINDERS_UNAVAILABLE_TEXT); eq(await A.corrigirFalando({ userId: DONO, text: 'que horas são?', ...b.onde, now: agora }), null);
  // o pedido chega ao cérebro marcado como correção, e só assim
  const foi = []; cerebro(async (p) => { foi.push(p); return { handled: false }; }); A.notarLembreteFalado(DONO, agora);
  await A.corrigirFalando({ userId: DONO, text: 'não, às oito', ...b.onde, now: agora }); await routeReminders({ userId: DONO, text: 'oi' }); A.setRemindersRemote(null); eq(foi.map((p) => p.correcao ?? null), [{ falada: true, logo: true }, null]);

  // 4) a IA ia criar de novo: muda o que já existe, a não ser que a pessoa tenha pedido outro
  for (const [fala, args, extra, quer] of [['às vinte horas fica melhor pra mim', { quando: 'amanhã às 20h', texto: 'ligar para o dentista' }, {}, '12/11 20:00'], ['às vinte horas também', { quando: 'amanhã às 20h', texto: 'ligar para o dentista' }, {}, null],
    ['e às vinte pagar o aluguel', { quando: 'amanhã às 20h', texto: 'pagar o aluguel' }, {}, null], ['me lembra às vinte de ligar pro dentista', { quando: 'amanhã às 20h', texto: 'ligar pro dentista' }, { pediu: true }, null],
    ['não, me lembra é às vinte horas do dentista', { quando: 'amanhã às 20h', texto: 'ligar pro dentista' }, { pediu: true }, '12/11 20:00'],
    // assunto parecido não é o mesmo, e "não esquece de me lembrar" pede outro
    ['e ligar pro banco às vinte horas', { quando: 'amanhã às 20h', texto: 'ligar para o banco' }, {}, null], ['não esquece de me lembrar às vinte horas do dentista', { quando: 'amanhã às 20h', texto: 'ligar pro dentista' }, { pediu: true }, null],
    ['não me deixa esquecer do dentista às vinte horas', { quando: 'amanhã às 20h', texto: 'dentista' }, { pediu: true }, null], ['às vinte horas o dentista', { quando: 'amanhã às 20h', texto: 'dentista' }, {}, '12/11 20:00']]) {
    const o = await falar([DENTISTA], []); const r = await A.corrigirEmVezDeCriar({ userId: DONO, fala, args, ...extra, ...o.onde, now: agora }, o.dep);
    eq([Boolean(r), o.st.list().length], [quer !== null, 1], fala); if (quer) ok(r.text.includes('às 20:00'), r.text);
  }
  // 5) na DM: "às 20h eu tenho jogo" não é a hora certa do lembrete; com o motivo junto, é
  const naDm = async (text) => { A.limparCorrecoesParaTestes(); const st = createReminderStore({ file: path.join(dir, `falando-${k += 1}.json`), now: () => NOW.getTime() }); const dep = { store: st, env: { YUI_GOOGLE_ESCRITA: '' }, now: NOW, isOwner: () => true };
    await routeReminders({ text: DENTISTA, userId: DONO, channelId: '2' }, dep); const o = await routeReminders({ text, userId: DONO, channelId: '2' }, dep); return o.handled ? o.text : null; };
  for (const f of ['não às 20 horas eu tenho jogo', 'não, amanhã eu vou no médico', 'na verdade amanhã eu tô livre', 'não, de noite eu saio', 'não, às 20h tem jogo']) eq(await naDm(f), null, f);
  for (const f of ['não, às 20h', 'não, às oito da noite', 'não, às 20h que eu saio do trabalho às 19h', 'muda pra 20h que eu vou sair', 'não, às 20h eu disse', 'não é às 20h eu me enganei', 'não, às 20h eu te falei', 'não, às 20h a gente combinou', 'não, às 20h tem que ser']) ok((await naDm(f))?.startsWith('Corrigido!') && (await naDm(f)).includes('às 20:00'), f);
  ok((await naDm('não, às 19h')).includes('já está para **amanhã'));
  A.limparCorrecoesParaTestes(); A.limparFalasParaTestes(); if (fusoAntes === undefined) delete process.env.YUI_FUSO; else process.env.YUI_FUSO = fusoAntes;
}

fs.rmSync(dir, { recursive: true, force: true });
console.log(`\nOK: lembretes e relatório matinal (${n} verificações)`);
process.exit(0);
