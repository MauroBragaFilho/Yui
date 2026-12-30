// "Organiza minha semana" (src/integrations/google/semana.js), o módulo puro: o pedido (estrito), a janela, o planejador, os textos e a escolha na lista.
// Sem rede, sem disco e sem relógio de verdade: o "agora" é injetado e os dados são inventados.
// Execução: npm run test:googlesemana   (node tests/test-google-semana.js)
import assert from 'node:assert/strict';

let redeTentada = 0;
globalThis.fetch = async () => { redeTentada += 1; throw new Error('rede proibida no teste'); };

const S = await import('../src/integrations/google/semana.js');

let passed = 0;
const test = async (nome, fn) => { await fn(); passed += 1; console.log(`  ok   ${nome}`); };
const FUSO = 'America/Cuiaba'; // UTC-4, sem horário de verão
/** Um instante pela hora de Cuiabá: dia 29/12/2026 (terça) + `d`. */
const as = (h, m = 0, d = 0) => Date.UTC(2026, 11, 29 + d, h + 4, m);
const AGORA = as(7);
const iso = (t) => new Date(t).toISOString();
const ev = (titulo, ini, fim, extra = {}) => ({ titulo, inicio: iso(ini), fim: fim === null ? null : iso(fim), diaInteiro: false, local: null, ...extra });
const dia = (titulo, inicio, extra = {}) => ({ titulo, inicio, fim: null, diaInteiro: true, local: null, ...extra });
const tf = (titulo, vence = null) => ({ titulo, vence });
const P = (extra = {}) => ({ periodo: null, faixas: null, duracaoMin: null, fimDeSemana: false, ...extra });
function planejar({ eventos = [], tarefas = [], pedido = P(), agora = AGORA } = {}) {
  const janela = S.janelaDaSemana(pedido, { agora, fuso: FUSO });
  return { janela, plano: S.planejarSemana({ eventos, tarefas, janela, agora, fuso: FUSO, pedido }) };
}
const DIA_HORA = new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const quando = (t) => DIA_HORA.format(t).replace(',', '');
const resumo = (plano) => plano.propostas.map((p) => `${p.titulo} ${quando(p.inicio)}`);

// ───────────────────────────── o pedido ─────────────────────────────
const MANHA = [480, 720]; const NOITE = [1140, 1320];
const VALEM = [
  ['organiza minha semana', P()],
  ['Yui, organiza a minha semana pra mim?', P()],
  ['você pode organizar minha semana?', P()],
  ['me ajuda a organizar a semana', P()],
  ['Bom dia, Yui! Quero organizar minha semana toda', P()],
  ['tem como organizar a minha semana agora, por gentileza?', P()],
  ['pode me ajudar a organizar toda a minha semana?', P()],
  ['planeja minha semana que vem', P({ periodo: 'semana que vem' })],
  ['organiza a próxima semana', P({ periodo: 'semana que vem' })],
  ['organiza minha semana à noite, 30 minutos cada', P({ faixas: [NOITE], duracaoMin: 30 })],
  ['organiza minha semana de manhã com o fim de semana', P({ faixas: [MANHA], fimDeSemana: true })],
  ['organiza meu dia', P({ periodo: 'hoje' })],
  ['organiza meu dia de amanhã', P({ periodo: 'amanha' })],
  ['organiza minha quinta', P({ periodo: 'quinta' })],
  ['organiza minha agenda', P()],
  ['organiza minhas tarefas na semana', P()],
  ['encaixa minhas tarefas na agenda', P()],
  ['coloca minhas tarefas na agenda', P()],
  ['distribui as tarefas pela semana', P()],
  ['dá uma organizada na minha semana', P()],
  ['acha um horário pras minhas tarefas', P()],
  ['organiza minha semana das 8 às 12, 1h30 cada', P({ faixas: [[480, 720]], duracaoMin: 90 })],
  ['arruma minha agenda do Google', P()],
  ['organiza o fim de semana', P({ periodo: 'fim de semana', fimDeSemana: true })],
  ['organiza minha semana incluindo o sábado', P({ fimDeSemana: true })],
  ['organiza meu dia depois de amanhã', P({ periodo: 'depois de amanha' })],
  ['organiza minha agenda na quinta-feira', P({ periodo: 'quinta' })],
  ['organiza minha semana de manhã e à noite', P({ faixas: [MANHA, NOITE] })],
  ['organiza minha semana entre 8h e 12h', P({ faixas: [[480, 720]] })],
  ['organiza minha semana das 8:30 às 11h30', P({ faixas: [[510, 690]] })],
  ['organiza minha semana das 19h às 22h, meia hora por tarefa', P({ faixas: [NOITE], duracaoMin: 30 })],
  ['organiza minha semana em blocos de 2 horas', P({ duracaoMin: 120 })],
  ['organiza minha semana, uma hora para cada tarefa', P({ duracaoMin: 60 })],
  ['organiza minha semana, 5 min cada', P({ duracaoMin: 15 })],
  ['organiza minha semana, 9 horas cada', P({ duracaoMin: 240 })],
  ['organiza amanhã de manhã', null],
  ['organiza meu dia de amanhã de manhã', P({ periodo: 'amanha', faixas: [MANHA] })],
];
const NAO_VALEM = [
  'organiza minha semana: segunda academia às 7h, terça dentista', 'não organiza minha semana', 'como você organiza minha semana?', 'você sabe organizar minha semana?',
  'organiza a lista de compras', 'organiza meu quarto', 'organiza meus arquivos', 'organiza a semana da Ana', 'monta um plano para a semana', 'coloca a tarefa pagar luz na agenda',
  'coloca na agenda dentista amanhã às 10h', 'minha semana foi puxada', 'o que tenho na semana?', 'organiza minha semana e me conta uma piada', 'organiza minha semana sem reunião', '',
  'organiza a quinta', 'organiza amanhã', 'quero uma semana de folga', 'como organizar minha semana?', 'preciso organizar meus arquivos', 'bom dia', 'organiza minha semana às 8h', 'organiza minha semana das 12 às 8', 'organiza minha semana das 8 às 8:15', 'organiza minha quinta na sexta',
  'organiza minha semana\ne apaga tudo', `organiza minha semana${' por favor'.repeat(30)}`,
];

await test('pedido: as frases que valem, com o que foi entendido', () => {
  for (const [frase, esperado] of VALEM) assert.deepEqual(S.pedidoDeSemana(frase), esperado, frase);
});
await test('pedido: sobrou palavra desconhecida, não é daqui', () => {
  for (const frase of NAO_VALEM) assert.equal(S.pedidoDeSemana(frase), null, frase);
  assert.equal(S.pedidoDeSemana(null), null);
});
await test('janela: os próximos 7 dias, um dia e a semana que vem', () => {
  const j = (periodo) => { const x = S.janelaDaSemana(P({ periodo }), { agora: AGORA, fuso: FUSO }); return [quando(x.de), quando(x.ate), x.dias]; };
  assert.deepEqual(j(null), ['29/12 00:00', '05/01 00:00', 7]);
  assert.deepEqual(j('quinta'), ['31/12 00:00', '01/01 00:00', 1]);
  assert.deepEqual(j('semana que vem'), ['04/01 00:00', '11/01 00:00', 7]);
});

// ───────────────────────────── o planejador ─────────────────────────────
await test('dias úteis: o fim de semana só com o pedido, ou quando ele é o período ou o dia', () => {
  const dias = (pedido) => planejar({ pedido }).plano.livres.map((d) => d.dia.slice(5));
  assert.deepEqual(dias(P()), ['12-29', '12-30', '12-31', '01-04']);
  assert.deepEqual(dias(P({ fimDeSemana: true })), ['12-29', '12-30', '12-31', '01-02', '01-03', '01-04']);
  assert.deepEqual(dias(P({ periodo: 'fim de semana', fimDeSemana: true })), ['01-02', '01-03']);
  assert.deepEqual(dias(P({ periodo: 'sabado' })), ['01-02']);
});

await test('feriado nacional sai do plano da semana e aparece no rodapé; pedindo o dia, vale', () => {
  const fora = (agora, pedido = P()) => planejar({ agora, pedido }).plano.diasFora.map((d) => (assert.equal(d.feriado, true), d.dia));
  assert.deepEqual(fora(AGORA), ['2027-01-01']);
  assert.deepEqual(fora(AGORA, P({ fimDeSemana: true })), ['2027-01-01']);
  assert.deepEqual(fora(Date.UTC(2027, 2, 22, 12)), ['2027-03-26'], 'Sexta-feira Santa de 2027');
  assert.deepEqual(fora(Date.UTC(2028, 3, 10, 12)), ['2028-04-14'], 'Sexta-feira Santa de 2028');
  assert.deepEqual(fora(Date.UTC(2027, 8, 6, 12)), ['2027-09-07']);
  assert.deepEqual(fora(Date.UTC(2027, 6, 5, 12)), []);
  const { plano, janela } = planejar({ tarefas: [tf('A')], pedido: P({ periodo: 'sexta' }) });
  assert.deepEqual([janela.dias, plano.diasFora, resumo(plano)], [1, [], ['A 01/01 09:00']]);
  assert.match(S.rodapeDaSemana(planejar({ tarefas: [tf('A')] }).plano, { fuso: FUSO }), /^Fora do plano: sex\., 01\/01 \(feriado\)\.\nUsei dias úteis, /);
});

const umDia = (eventos, tarefas = [tf('A')], extra = {}) => planejar({ eventos, tarefas, pedido: P({ periodo: 'quinta', ...extra }) }).plano;
const Q = 2; // quinta = 31/12
await test('ocupa: compromisso e convite sem resposta ocupam, "livre" não, e o foco ocupa mesmo marcado livre', () => {
  const manha = (marcas) => resumo(umDia([ev('X', as(9, 0, Q), as(12, 0, Q), marcas)]))[0];
  assert.equal(manha({}), 'A 31/12 14:00');
  assert.equal(manha({ semResposta: true }), 'A 31/12 14:00');
  assert.equal(manha({ livre: true }), 'A 31/12 09:00');
  assert.equal(manha({ livre: true, bloqueia: true }), 'A 31/12 14:00');
});
await test('margem de 15 min, passos de 30, sem fim = 30 min e evento que atravessa a meia-noite', () => {
  assert.equal(resumo(umDia([ev('X', as(10, 15, Q), as(12, 0, Q))]))[0], 'A 31/12 09:00', '15 min de folga bastam');
  assert.equal(resumo(umDia([ev('X', as(10, 14, Q), as(12, 0, Q))]))[0], 'A 31/12 14:00', '14 min não');
  assert.equal(resumo(umDia([ev('X', as(9, 0, Q), null)]))[0], 'A 31/12 10:00', '09:00 + 30 min sem fim + 15 de folga');
  assert.equal(resumo(umDia([ev('X', as(20, 0, Q - 1), as(13, 0, Q))]))[0], 'A 31/12 14:00');
});
await test('o horário começa pelo menos 30 min depois de agora e cabe inteiro na faixa', () => {
  const p = planejar({ tarefas: [tf('A')], pedido: P({ periodo: 'hoje' }), agora: as(9, 1) }).plano;
  assert.equal(resumo(p)[0], 'A 29/12 10:00');
  const curto = planejar({ tarefas: [tf('A')], pedido: P({ periodo: 'hoje', faixas: [[540, 570]] }) }).plano;
  assert.deepEqual([curto.propostas.length, curto.semVaga], [0, ['A']]);
});
await test('dia inteiro tira o dia (até ateDia), o livre não tira, e fica registrado', () => {
  const { plano } = planejar({ eventos: [dia('Viagem', '2026-12-30', { ateDia: '2027-01-01' }), dia('Feriado', '2027-01-01'), dia('Lembrar', '2026-12-29', { livre: true }), dia('Fora', '2027-01-04', { livre: true, bloqueia: true })] });
  assert.deepEqual(plano.diasFora, [{ dia: '2026-12-30', titulo: 'Viagem' }, { dia: '2026-12-31', titulo: 'Viagem' }, { dia: '2027-01-01', titulo: 'Feriado' }, { dia: '2027-01-04', titulo: 'Fora' }]);
  assert.deepEqual(plano.livres.map((d) => d.dia), ['2026-12-29']);
});
await test('duração: a do pedido, senão a do título (min solto, horas só entre parênteses), senão 60', () => {
  const dur = (titulo, extra) => umDia([], [tf(titulo)], extra).propostas[0].duracaoMin;
  assert.equal(dur('Ler 45 min'), 45);
  assert.equal(dur('Ler (1h30)'), 90);
  assert.equal(dur('Ler (2 horas)'), 120);
  assert.equal(dur('Ligar 2 horas antes'), 60);
  assert.equal(dur('Ler (9h)'), 240);
  assert.equal(dur('Ler (1h)', { duracaoMin: 30 }), 30);
});
await test('já na agenda: título igual (sem caixa, acento e pontuação), futuro, e cada evento absorve uma tarefa', () => {
  const { plano } = planejar({
    eventos: [ev('PAGAR a luz!', as(9, 0, 30), as(10, 0, 30)), dia('Relatorio', '2027-01-02'), ev('Passado', as(5), as(6))],
    tarefas: [tf('Pagar a luz'), tf('Pagar a luz'), tf('Relatório'), tf('Passado')],
  });
  assert.deepEqual(plano.jaMarcadas, ['Pagar a luz', 'Relatório']);
  assert.deepEqual(planejar({ eventos: [ev('🛒', as(9), as(10))], tarefas: [tf('🛒'), tf('???')] }).plano.jaMarcadas, ['🛒'], 'sem letra nem número também não se repete');
  assert.deepEqual(plano.propostas.map((p) => p.titulo).sort(), ['Pagar a luz', 'Passado']);
});
await test('prazo longe conta em paraDepois; a ordem é atrasadas, por prazo e depois sem prazo', () => {
  const { plano } = planejar({ tarefas: [tf('sem'), tf('longe', '2027-01-12'), tf('limite', '2027-01-11'), tf('velha', '2026-12-20')] });
  assert.equal(plano.paraDepois, 1);
  assert.deepEqual(resumo(plano), ['velha 29/12 09:00', 'limite 30/12 09:00', 'sem 31/12 09:00']);
});
await test('dia de cada tarefa: atrasada no primeiro dia; com prazo, o dia mais vazio até ele; sem vaga até o prazo, depois dele', () => {
  const { plano } = planejar({ tarefas: [tf('velha', '2026-12-28'), tf('hoje', '2026-12-29'), tf('quinta', '2026-12-31'), tf('livre')] });
  assert.deepEqual(resumo(plano), ['velha 29/12 09:00', 'hoje 29/12 10:30', 'quinta 30/12 09:00', 'livre 31/12 09:00']);
  assert.deepEqual(plano.propostas.map((p) => p.situacao), ['atrasada', 'no-prazo', 'no-prazo', 'sem-prazo']);
  const cheio = planejar({ eventos: [ev('X', as(8), as(19)), ev('Y', as(8, 0, 1), as(19, 0, 1))], tarefas: [tf('amanhã', '2026-12-30')] }).plano;
  assert.deepEqual([resumo(cheio)[0], cheio.propostas[0].situacao], ['amanhã 31/12 09:00', 'depois-do-prazo']);
  const depois = planejar({ tarefas: [tf('A', '2026-12-31'), tf('B', '2026-12-29')], pedido: P({ periodo: 'semana que vem' }) }).plano;
  assert.deepEqual(depois.propostas.map((p) => S.linhaDaProposta(p, { fuso: FUSO, agora: AGORA })), ['**B** — seg., 04/01, 09:00–10:00 (vence hoje, antes destes dias)', '**A** — seg., 04/01, 10:30–11:30 (vence em 31/12, antes destes dias)'], 'o prazo é antes do período: ela não procurou');
});
await test('no máximo 3 por dia (5 quando é um dia só) e 7 propostas; o resto conta', () => {
  const velhas = Array.from({ length: 10 }, (_, i) => tf(`t${i}`, '2026-12-01'));
  const semana = planejar({ tarefas: velhas }).plano;
  assert.equal(semana.propostas.length, S.MAX_PROPOSTAS);
  assert.equal(semana.sobraram, 3);
  assert.deepEqual(semana.propostas.map((p) => quando(p.inicio).slice(0, 2)), ['29', '29', '29', '30', '30', '30', '31']);
  const so = umDia([], velhas);
  assert.deepEqual([so.propostas.length, so.semVaga.length], [5, 5]);
});
await test('títulos: sem marcação nem quebra de linha, vazio ignorado; entrada estranha nunca lança', () => {
  const p = umDia([null, 7, { inicio: 'x' }, { diaInteiro: true, inicio: null }], [null, tf('  '), tf(42), tf('*Ler* _o_ `guia`\nhoje', 'xx')]);
  assert.deepEqual(p.propostas.map((x) => [x.titulo, x.vence]), [['Ler o guia hoje', null]]);
  assert.doesNotThrow(() => S.planejarSemana({ eventos: null, tarefas: null, janela: p && S.janelaDaSemana(P(), { agora: AGORA, fuso: FUSO }), agora: AGORA, fuso: FUSO }));
});
await test('livres: os intervalos de antes de encaixar, sem margem e só de 30 min ou mais', () => {
  const p = umDia([ev('X', as(9, 20, Q), as(11, 40, Q))]);
  assert.deepEqual(p.livres[0].faixas.map((f) => `${quando(f.de).slice(6)}-${quando(f.ate).slice(6)}`), ['14:00-18:00']);
});
await test('conflitos: as mesmas regras dos avisos, só dentro da janela e por acontecer', () => {
  const c = (eventos, pedido = P()) => planejar({ eventos, pedido }).plano.conflitos.map((x) => `${x.a.titulo}+${x.b.titulo}`);
  const a = ev('A', as(10, 0, 1), as(11, 0, 1));
  const b = (ini, fim, extra) => ev('B', ini, fim, extra);
  assert.deepEqual(c([a, b(as(10, 30, 1), as(11, 30, 1))]), ['A+B']);
  assert.deepEqual(c([a, b(as(10, 56, 1), as(11, 30, 1))]), [], 'menos de 5 min');
  assert.deepEqual(c([a, b(as(10, 30, 1), as(11, 30, 1), { livre: true })]), []);
  assert.deepEqual(c([a, b(as(10, 30, 1), as(11, 30, 1), { semResposta: true })]), []);
  assert.deepEqual(c([a, b(as(10, 30, 1), null)]), [], 'sem fim');
  assert.deepEqual(c([a, b(as(8, 0, 1), as(18, 0, 1))]), [], 'bloco do dia');
  assert.deepEqual(c([a, ev('a', as(10, 0, 1), as(11, 0, 1))]), [], 'repetido');
  assert.deepEqual(c([ev('A', as(5), as(6)), b(as(5), as(6, 30))]), [], 'já acabou');
  assert.deepEqual(c([a, b(as(10, 30, 1), as(11, 30, 1))], P({ periodo: 'quinta' })), [], 'fora da janela');
});
await test('mesma entrada, mesma saída', () => {
  const e = { eventos: [ev('X', as(9), as(10))], tarefas: [tf('A'), tf('B', '2026-12-30')] };
  assert.deepEqual(planejar(e).plano, planejar(e).plano);
});

// ───────────────────────────── os textos ─────────────────────────────
await test('textos: cabeçalho, linha e rodapé', () => {
  const { plano, janela } = planejar({
    eventos: [ev('Dentista', as(10, 0, 1), as(11, 0, 1)), ev('Reunião do projeto', as(10, 30, 1), as(11, 30, 1)), dia('Feriado', '2027-01-01'), ev('Comprar tinta', as(15, 0, 3), as(16, 0, 3))],
    tarefas: [tf('Enviar relatório', '2026-12-28'), tf('Comprar tinta'), tf('Longe', '2027-02-01'), tf('Estudar (30 min)')],
  });
  assert.equal(S.cabecalhoDaSemana(plano, { janela, fuso: FUSO, agora: AGORA }), [
    '**Sua semana** (ter., 29/12 a seg., 04/01, horário de Cuiabá)',
    'Dois compromissos se cruzam: qua., 30/12, “Dentista” (10:00–11:00) e “Reunião do projeto” (10:30–11:30). Não mexi em nenhum.',
    '', 'Vou marcar estes 2 horários na sua agenda do Google:',
  ].join('\n'));
  assert.equal(S.linhaDaProposta(plano.propostas[0], { fuso: FUSO, agora: AGORA }), '**Enviar relatório** — ter., 29/12, 09:00–10:00 (venceu em 28/12)');
  assert.equal(S.linhaDaProposta(plano.propostas[1], { fuso: FUSO, agora: AGORA }), '**Estudar (30 min)** — qua., 30/12, 09:00–09:30');
  assert.equal(S.rodapeDaSemana(plano, { fuso: FUSO }), [
    'Já na agenda: Comprar tinta.', 'Ficou para outra vez: mais 1 tarefa.', 'Fora do plano: sex., 01/01 (“Feriado” ocupa o dia todo).',
    'Usei dias úteis, das 9h às 12h e das 14h às 18h, 1 hora por tarefa, salvo as que dizem o tempo no nome. Dá para pedir diferente: “organiza minha semana à noite, 30 minutos cada”.',
  ].join('\n'));
  const p = { titulo: 'T', inicio: new Date(as(9)), duracaoMin: 60, vence: '2026-12-29', situacao: 'no-prazo' };
  assert.match(S.linhaDaProposta(p, { fuso: FUSO, agora: AGORA }), /\(vence hoje\)$/);
  assert.match(S.linhaDaProposta({ ...p, vence: '2026-12-31' }, { fuso: FUSO, agora: AGORA }), /\(vence em 31\/12\)$/);
  assert.match(S.linhaDaProposta({ ...p, vence: '2026-12-30', situacao: 'depois-do-prazo' }, { fuso: FUSO, agora: AGORA }), /\(vence em 30\/12, não achei vaga antes\)$/);
});
await test('textos: um dia só, um horário, e título de compromisso de terceiro sem link nem marcação', () => {
  const { plano, janela } = planejar({ eventos: [ev('**@todos** http://x.example', as(10, 0, Q), as(11, 0, Q)), ev('', as(10, 30, Q), as(11, 30, Q))], tarefas: [tf('A')], pedido: P({ periodo: 'quinta', faixas: [[60, 180], [510, 600]] }) });
  const c = S.cabecalhoDaSemana(plano, { janela, fuso: FUSO, agora: AGORA });
  assert.match(c, /^\*\*Seu dia\*\* \(qui\., 31\/12, horário de Cuiabá\)/);
  assert.match(c, /“todos” \(10:00–11:00\) e um compromisso/);
  assert.doesNotMatch(c, /http|@/);
  assert.match(c, /Vou marcar este horário na sua agenda/);
  assert.match(S.rodapeDaSemana(plano, { fuso: FUSO }), /^Usei da 1h às 3h e das 8h30 às 10h, 1 hora por tarefa\./);
});
await test('textos: sem proposta, o motivo e os horários livres; sem dia nenhum, avisa', () => {
  const { plano, janela } = planejar({ eventos: [ev('X', as(8, 0, 1), as(19, 0, 1))], pedido: P() });
  const t = S.semTarefas(plano, { janela, fuso: FUSO, motivo: 'sem-tarefas' });
  assert.match(t, /Não achei tarefa aberta no Google Tarefas para encaixar\.\nFora do plano: sex\., 01\/01 \(feriado\)\.\nHorários livres:\n- ter\., 29\/12: 09:00–12:00 e 14:00–18:00\n- qua\., 30\/12: sem horário livre\n/);
  assert.match(S.semTarefas(plano, { janela, fuso: FUSO, motivo: 'ja-na-agenda' }), /As tarefas abertas já estão na agenda\./);
  assert.match(S.semTarefas(plano, { janela, fuso: FUSO, motivo: 'sem-vaga' }), /Não achei vaga para as tarefas nesses dias\./);
  const tarde = planejar({ pedido: P({ periodo: 'hoje' }), agora: as(23) });
  assert.match(S.semTarefas(plano, { janela, fuso: FUSO, motivo: 'prazo-longe' }), /só vencem bem mais para a frente/);
  const fds = planejar({ tarefas: [tf('A')], pedido: P({ periodo: 'fim de semana', fimDeSemana: true }) });
  assert.match(S.cabecalhoDaSemana(fds.plano, { janela: fds.janela, fuso: FUSO }), /^\*\*Seu fim de semana\*\* \(sáb\., 02\/01 a dom\., 03\/01, /);
  assert.match(S.semTarefas(tarde.plano, { janela: tarde.janela, fuso: FUSO, motivo: 'sem-vaga' }), /Não sobrou horário nesse período\.$/);
});
await test('a mensagem cabe em 1900 caracteres sem cortar proposta, até no pior caso', () => {
  const longo = (nome) => `${nome} ${'palavra '.repeat(30)}`;
  for (const situacao of ['sem-prazo', 'depois-do-prazo']) {
    const { plano, janela } = planejar({
      eventos: [1, 2, 3, 4].flatMap((d) => [ev(longo(`a${d}`), as(12, 0, d - 1), as(13, 0, d - 1)), ev(longo(`b${d}`), as(12, 30, d - 1), as(13, 30, d - 1))])
        .concat([dia(longo('feriado'), '2027-01-01'), ...[1, 2, 3].map((i) => ev(longo(`marcada${i}`), as(19, 0, i), as(20, 0, i)))]),
      tarefas: [...[1, 2, 3].map((i) => tf(longo(`marcada${i}`))), ...Array.from({ length: 12 }, (_, i) => tf(longo(`tarefa${i}`)))],
    });
    if (situacao === 'depois-do-prazo') for (const p of plano.propostas) Object.assign(p, { vence: '2026-12-30', situacao });
    plano.semVaga.push(longo('s1'), longo('s2'), longo('s3'), longo('s4'));
    assert.equal(plano.propostas.length, 7);
    const linhas = plano.propostas.map((p, i) => `${i + 1}. ${S.linhaDaProposta(p, { fuso: FUSO, agora: AGORA })}`);
    const pergunta = 'Confirma os 7? Responda **sim** para marcar todos, **só 1 e 3** para escolher, ou **não** para cancelar (vale por 10 minutos).';
    const tudo = [S.cabecalhoDaSemana(plano, { janela, fuso: FUSO, agora: AGORA }), ...linhas, '', S.rodapeDaSemana(plano, { fuso: FUSO }), pergunta].join('\n');
    assert.ok(tudo.length <= 1900, `${situacao}: ${tudo.length}`);
    for (const p of plano.propostas) assert.ok(tudo.includes(p.titulo));
  }
});

// ───────────────────────────── a escolha ─────────────────────────────
await test('escolha na lista', () => {
  const e = (f, n = 3) => S.escolhaDaLista(f, n);
  for (const f of ['so 1 e 3', 'apenas 1 e 3', 'sim, so 1 e 3', '1 e 3', 'sim 1 e 3', 'marca 1 e 3', 'so a primeira e a terceira', '3, 1 e 3']) assert.deepEqual(e(f), { indices: [0, 2] }, f);
  assert.deepEqual(e('apenas 1, 2 e 4', 4), { indices: [0, 1, 3] });
  for (const f of ['so a 2', 'o segundo', '2']) assert.deepEqual(e(f), { indices: [1] }, f);
  assert.deepEqual(e('a primeira'), { indices: [0] });
  for (const f of ['menos a 2', 'sim, menos a 2', 'sem a 2', 'tira a 2']) assert.deepEqual(e(f), { indices: [0, 2] }, f);
  assert.deepEqual(e('todos menos 2 e 3'), { indices: [0] });
  assert.deepEqual(e('todas menos a ultima'), { indices: [0, 1] });
  assert.deepEqual(e('menos 1, 2 e 3'), { indices: [] });
  assert.deepEqual(e('so a 9'), { invalido: 9 });
  assert.deepEqual(e('menos 0'), { invalido: 0 });
  for (const f of ['sim', 'sim, todos', 'sim, por favor', 'todas', 'tudo', 'pode', 'pode sim', 'pode marcar', 'marca todos', 'confirma os 3']) assert.deepEqual(e(f), { indices: [0, 1, 2] }, f);
  assert.deepEqual([e('1 3'), e('nao quero a 2')], [{ indices: [0, 2] }, { indices: [0, 2] }]);
  // parece resposta, mas marcar seria chute: quem chama avisa que nada foi marcado e pergunta de novo
  for (const f of ['ok', 'beleza', 'isso mesmo', 'sim, mas a 2 as 15h', 'confirma os 2', 'confirma 3']) assert.deepEqual(e(f), { duvida: 'qual' }, f);
  for (const f of ['muda a 2 para 15h', 'troca a primeira para sexta', 'cancela 2']) assert.deepEqual(e(f), { duvida: 'mudar' }, f);
  for (const f of ['a segunda', 'so a primeira e a quinta', 'tira a sexta', 'menos a quarta']) assert.match(e(f, 7).ambiguo, /^a (?:segunda|quarta|quinta|sexta)$/, f); // o item ou o dia da semana?
  for (const f of ['1 hora', 'as 3', '1/2', '13h', '1 real', 'nao', 'quinta', 'os 3', 'apaga a tarefa 2', 'coloca 2 ovos na lista', 'muda o evento aula para 15h', 'pode me dizer que horas sao', 'todos os dias me lembra de beber agua', 'beleza, e como esta o tempo?', 'so 1 e apaga o resto', '']) assert.equal(e(f), null, f);
});

assert.equal(redeTentada, 0);
console.log(`\n${passed} testes do módulo da semana: ok`);
