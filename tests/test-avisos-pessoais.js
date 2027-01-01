// Avisos pessoais na DM (YUI_DM_ASSUNTO_PESSOAL) e o adiamento do lembrete que já avisou.
// Cobre: a chave desligada idêntica (nada é lido, o estado em disco não muda), os três fatos (compromissos que se cruzam, tarefa de hoje ainda aberta, lembrete adiado várias vezes) e o
// que NÃO é fato, a frase montada por código (nunca vai à IA, ao estado nem ao histórico), a frente sobre as notícias, a mensagem guardada até as 18h, a notícia sem resposta que não
// segura o aviso, o Google lido no máximo de hora em hora e conferido de novo antes de avisar, a falha do Google sem DM, a pausa pelo chat, o bot que recusa com o dono conversando, a
// leitura do Google só com os campos de sempre para os outros usos, e "adia o lembrete N" depois que ele já avisou.
// Só dublês: o relógio, a IA, a entrega, o Google e os lembretes são falsos; nada acessa a rede.
// Execução: npm run test:avisospessoais   (node tests/test-avisos-pessoais.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-avisos-pessoais-'));
const DONO = '111111111111111111';
const OUTRO = '222222222222222222';
const FUSO = 'America/Cuiaba'; // UTC-4, sem horário de verão
Object.assign(process.env, { DATABASE_DIR: path.join(tmp, 'database'), YUI_OWNER_ID: DONO, YUI_ALERTS: 'false', LOG_LEVEL: 'error', YUI_FUSO: FUSO, YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl') });
for (const k of ['YUI_DM_ASSUNTO', 'YUI_DM_ASSUNTO_PESSOAL', 'YUI_DM_ASSUNTO_POR_DIA', 'YUI_SILENCIO', 'YUI_GOOGLE', 'YUI_GOOGLE_FUSO', 'YUI_GOOGLE_ESCRITA', 'YUI_INTERPRETADOR']) delete process.env[k];
fs.mkdirSync(process.env.DATABASE_DIR, { recursive: true });

let redeTentada = 0;
globalThis.fetch = async () => { redeTentada += 1; throw new Error('rede proibida no teste'); };

const P = await import('../src/cerebro/avisosPessoais.js');
const A = await import('../src/cerebro/dmAssunto.js');
const { listarEventos, disponibilidade } = await import('../src/integrations/google/agenda.js');
const { criarGoogle } = await import('../src/integrations/google/google.js');
const { dadosParaAvisosPessoais } = await import('../src/integrations/google/index.js');
const { createReminderStore, AVISADO_VALE_MS } = await import('../src/reminders/store.js');
const { routeReminders, limparCorrecoesParaTestes } = await import('../src/reminders/assistant.js');
const { formatReminderMessage } = await import('../src/reminders/runner.js');

let passed = 0;
const test = async (nome, fn) => { await fn(); passed += 1; console.log(`  ok   ${nome}`); };
const MIN = 60_000;
const HORA = 60 * MIN;
const DIA = 24 * HORA;
/** Um instante pela hora de Cuiabá: dia 21/12/2026 (segunda) + `d`. */
const as = (h, m = 0, d = 0) => Date.UTC(2026, 11, 21 + d, h + 4, m);
const ev = (titulo, ini, fim, extra = {}) => ({ titulo, inicio: new Date(ini).toISOString(), fim: new Date(fim).toISOString(), diaInteiro: false, local: null, ...extra });
const conflitos = (eventos, agora = as(10)) => P.conflitosDaAgenda({ eventos, agora, fuso: FUSO });
let n = 0;
const novoArquivo = (nome) => path.join(tmp, `${nome}-${(n += 1)}.json`);

// ───────────────────────────── A. os três fatos ─────────────────────────────
await test('A1 dois compromissos no mesmo horário ou que se cruzam viram aviso, com o dia e as horas do dono', () => {
  const [igual] = conflitos([ev('Dentista', as(14), as(15)), ev('Reunião do canal', as(14), as(15, 30))]);
  assert.equal(igual.texto, 'Olhei sua agenda e hoje tem dois compromissos às 14:00: “Dentista” e “Reunião do canal”. Se não der para fazer os dois, vale mudar um deles.');
  const [cruza] = conflitos([ev('Reunião', as(9, 0, 1), as(10, 30, 1)), ev('Médico', as(10, 0, 1), as(11, 0, 1))]);
  assert.equal(cruza.texto, 'Olhei sua agenda e amanhã dois compromissos se cruzam: “Reunião”, das 09:00 às 10:30, e “Médico”, que começa às 10:00. Se não der para fazer os dois, vale mudar um deles.');
  // o mais próximo vem primeiro
  assert.deepEqual(conflitos([ev('X', as(9, 0, 1), as(10, 0, 1)), ev('Y', as(9, 0, 1), as(10, 0, 1)), ev('Z', as(15), as(16)), ev('W', as(15), as(16))]).map((c) => /hoje/.test(c.texto)), [true, false]);
});

await test('A2 o que NÃO é conflito: encostados, dia inteiro, livre, convite sem resposta, bloco do dia, repetido, perto demais, já começou, depois de amanhã, sem fim, data estragada', () => {
  const b = ev('B', as(14), as(15));
  const nao = {
    encostados: [ev('A', as(13), as(14)), b],
    poucos_minutos: [ev('A', as(13), as(14, 4)), b],
    dia_inteiro: [{ titulo: 'Feriado', inicio: '2026-12-21', fim: null, diaInteiro: true }, b],
    livre: [ev('A', as(14), as(15), { livre: true }), b],
    convite: [ev('A', as(14), as(15), { semResposta: true }), b],
    bloco: [ev('Trabalho', as(8), as(18)), b],
    repetido: [ev('b', as(14), as(15)), b],
    perto: [ev('A', as(10, 30), as(11)), ev('C', as(10, 30), as(11))],
    comecou: [ev('A', as(9), as(12)), ev('C', as(9, 30), as(11))],
    depois: [ev('A', as(9, 0, 2), as(10, 0, 2)), ev('C', as(9, 0, 2), as(10, 0, 2))],
    sem_fim: [{ ...b, titulo: 'A', fim: null }, b],
    estragado: [{ titulo: 'A', inicio: 'x', fim: 'y' }, null, b],
  };
  for (const [caso, eventos] of Object.entries(nao)) assert.deepEqual(conflitos(eventos), [], caso);
  assert.deepEqual(P.conflitosDaAgenda({ eventos: 'lixo', agora: as(10), fuso: FUSO }), []);
  // dois blocos longos que só se cruzam em parte continuam sendo conflito
  assert.equal(conflitos([ev('Curso', as(12), as(17)), ev('Viagem', as(16), as(21))]).length, 1);
});

await test('A3 o id do conflito não leva o texto e é estável; o que se repete toda semana avisa uma vez só', () => {
  const par = (d, extra = {}) => [ev('Aula de segredo', as(14, 0, d), as(15, 0, d), extra), ev('Reunião', as(14, 0, d), as(15, 0, d), extra)];
  const id = (d, extra, agora) => conflitos(par(d, extra), agora)[0].id;
  assert.match(id(0), /^p:conflito:[0-9a-f]{20}$/);
  assert.equal(id(0), id(0, {}, as(12)));
  assert.notEqual(id(0), id(7, {}, as(10, 0, 7)), 'avulsos em outra data são outro conflito');
  assert.equal(id(0, { serie: true }), id(7, { serie: true }, as(10, 0, 7)), 'os dois em série: o dono já sabe');
});

await test('A4 título de terceiros entra limpo: sem link, menção, marcação nem quebra de linha; título vazio não quebra a frase', () => {
  const [c] = conflitos([ev('**Ganhe** @everyone https://golpe.com/x [clique](http://a.b)\nja', as(14), as(15)), ev('   ', as(14), as(15))]);
  assert.doesNotMatch(c.texto, /https?:|@|\*|\n|golpe\.com|[[\]]/);
  assert.match(c.texto, /e outro compromisso\./);
  assert.ok(conflitos([ev('x'.repeat(300), as(14), as(15)), ev('y'.repeat(300), as(14), as(15))])[0].texto.length < 400);
});

await test('A5 tarefa: só a de hoje, só depois das 15h, um aviso por dia com até três nomes', () => {
  const t = (tarefas, agora) => P.tarefasDeHoje({ tarefas, agora, fuso: FUSO });
  const hoje = { titulo: 'Enviar a nota', vence: '2026-12-21' };
  assert.deepEqual(t([hoje], as(14, 59)), []);
  assert.equal(t([hoje], as(15))[0].texto, 'A tarefa “Enviar a nota” vence hoje e continua aberta. Se você já fez, é só marcar como concluída no Google Tarefas.');
  assert.deepEqual(t([{ titulo: 'velha', vence: '2026-12-20' }, { titulo: 'futura', vence: '2026-12-22' }, { titulo: 'sem prazo', vence: null }], as(16)), [], 'a atrasada já está no relatório da manhã');
  const muitas = ['A', 'B', 'C', 'D', 'E'].map((x) => ({ titulo: x, vence: '2026-12-21' }));
  assert.match(t(muitas.slice(0, 2), as(16))[0].texto, /^Você tem 2 tarefas que vencem hoje e continuam abertas: “A” e “B”\./);
  assert.match(t(muitas, as(16))[0].texto, /“A”, “B”, “C” e mais 2\./);
  assert.equal(t([hoje], as(15))[0].id, t(muitas, as(20))[0].id, 'um aviso só por dia');
});

await test('A6 lembrete: só do dono, que não repete e adiado três vezes ou mais; volta a valer a cada três', () => {
  const r = (extra) => ({ id: 12, text: 'ligar para o contador', at: new Date(as(18)).toISOString(), repeat: null, userId: null, ...extra });
  const l = (...rs) => P.lembretesAdiados({ lembretes: rs });
  assert.deepEqual(l(r({}), r({ adiamentos: 2 }), r({ adiamentos: 5, userId: OUTRO }), r({ adiamentos: 5, repeat: { kind: 'daily' } })), []);
  const [a] = l(r({ adiamentos: 3 }));
  assert.equal(a.texto, 'Você já adiou o lembrete 12 (ligar para o contador) 3 vezes. Se não precisa mais dele, escreva “cancela o lembrete 12”. Se for para um dia melhor, “adia o lembrete 12 para segunda às 9h”.');
  assert.equal(l(r({ adiamentos: 5 }))[0].id, a.id);
  assert.notEqual(l(r({ adiamentos: 6 }))[0].id, a.id);
});

await test('A7 nenhuma frase pede "sim" nem termina em pergunta, e o que vai ao histórico não tem nenhum detalhe', () => {
  const todos = [
    ...conflitos([ev('Dentista', as(14), as(15)), ev('Reunião', as(14, 30), as(16))]),
    ...P.tarefasDeHoje({ tarefas: [{ titulo: 'Enviar a nota', vence: '2026-12-21' }], agora: as(16), fuso: FUSO }),
    ...P.lembretesAdiados({ lembretes: [{ id: 3, text: 'contador', at: new Date(as(18)).toISOString(), adiamentos: 4 }] }),
  ];
  assert.equal(todos.length, 3);
  for (const a of todos) {
    assert.doesNotMatch(a.texto, /\?|\bsim\b|quer que eu/i);
    assert.doesNotMatch(a.historico, /Dentista|Reunião|nota|contador|\d\d:\d\d/);
  }
});

// ───────────────────────────── B. o leitor ─────────────────────────────
function leitor({ eventos = [], tarefas = [], lembretes = [], env = {} } = {}) {
  const ctl = { eventos, tarefas, lembretes, falha: false };
  const pedidos = [];
  const l = P.criarAvisosPessoais({
    env: { YUI_FUSO: FUSO, ...env },
    lerGoogle: async (p) => { pedidos.push(p); if (ctl.falha === 'lança') throw new Error('x'); return ctl.falha ? null : { fuso: FUSO, eventos: ctl.eventos, tarefas: p.comTarefas ? ctl.tarefas : null }; },
    lerLembretes: () => { if (ctl.lembretes === 'lança') throw new Error('x'); return ctl.lembretes; },
  });
  return { l, ctl, pedidos, proximo: (agora, usados = []) => l.proximo({ agora, usado: (id) => usados.includes(id) }) };
}
const CONFLITO = () => [ev('Dentista', as(17), as(18)), ev('Reunião', as(17), as(18))];

await test('B1 o Google é lido no máximo de hora em hora e, se falha, espera meia hora; as tarefas só são pedidas depois das 15h', async () => {
  const x = leitor();
  for (const m of [0, 10, 50]) assert.equal(await x.proximo(as(10, m)), null);
  assert.equal(x.pedidos.length, 1);
  await x.proximo(as(11, 1));
  assert.equal(x.pedidos.length, 2);
  assert.deepEqual(x.pedidos.map((p) => p.comTarefas), [false, false]);
  await x.proximo(as(14, 59));
  await x.proximo(as(15, 0)); // a leitura de um minuto atrás não tinha as tarefas
  assert.equal(x.pedidos.at(-1).comTarefas, true);
  const antes = x.pedidos.length;
  for (const falha of [true, 'lança']) {
    const y = leitor(); y.ctl.falha = falha;
    for (const m of [0, 10, 20]) assert.equal(await y.proximo(as(10, m)), null);
    assert.equal(y.pedidos.length, 1, 'sem insistir');
    await y.proximo(as(10, 31));
    assert.equal(y.pedidos.length, 2);
  }
  assert.equal(x.pedidos.length, antes);
});

await test('B2 antes de avisar, confere de novo: o conflito que o dono resolveu na última hora não vira aviso; se a conferência falha, nada sai', async () => {
  const x = leitor({ eventos: CONFLITO() });
  const visto = (await x.proximo(as(10)));
  assert.equal(visto.tipo, 'conflito');
  assert.equal(x.pedidos.length, 1, 'leitura nova não precisa de outra');
  assert.equal((await x.proximo(as(10, 40))).id, visto.id);
  assert.equal(x.pedidos.length, 2, 'a de 40 minutos é refeita');
  x.ctl.eventos = [CONFLITO()[0]];
  assert.equal(await x.proximo(as(11, 10)), null);
  const y = leitor({ eventos: CONFLITO() });
  await y.proximo(as(10));
  y.ctl.falha = true;
  assert.equal(await y.proximo(as(10, 30)), null);
});

await test('B3 só das 9h às 21h; o lembrete adiado não depende do Google; lembretes ilegíveis não derrubam a agenda; a ordem é conflito, tarefa, lembrete', async () => {
  const lem = { id: 4, text: 'x', at: new Date(as(23)).toISOString(), adiamentos: 3 };
  const x = leitor({ eventos: CONFLITO(), tarefas: [{ titulo: 'T', vence: '2026-12-21' }], lembretes: [lem] });
  for (const h of [0, 8, 21, 23]) assert.equal(await x.proximo(as(h)), null, `${h}h`);
  assert.equal(x.pedidos.length, 0);
  const ordem = []; const usados = [];
  for (let i = 0; i < 4; i += 1) { const a = await x.proximo(as(15, 30), usados); ordem.push(a?.tipo ?? null); if (a) usados.push(a.id); }
  assert.deepEqual(ordem, ['conflito', 'tarefas', 'lembrete', null]);
  x.ctl.falha = true;
  assert.equal((await x.proximo(as(17, 30))).tipo, 'lembrete');
  const y = leitor({ eventos: CONFLITO(), lembretes: 'lança' });
  assert.equal((await y.proximo(as(10))).tipo, 'conflito');
});

// ───────────────────────────── C. dentro do assunto na DM ─────────────────────────────
const vid = (i) => `vid${String(i).padStart(8, '0')}`;
const NOTICIA = 'O Fulano abriu uma live agora, você costuma ver as lives dele?';
function montar({ env = {}, google = {}, arquivo = novoArquivo('assunto') } = {}) {
  const rel = { v: as(10) };
  const x = leitor(google);
  const ctl = { entrega: async () => ({ sent: true }), fala: 0, pergunta: false };
  const arqP = novoArquivo('presenca');
  const enviados = []; const prompts = []; const historico = []; const auditoria = [];
  const servico = A.criarDmAssunto({
    env: { YUI_DM_ASSUNTO: 'ativo', YUI_DM_ASSUNTO_PESSOAL: 'ativo', YUI_FUSO: FUSO, DATABASE_DIR: tmp, ...env }, agora: () => rel.v, ownerId: DONO,
    enviar: async (texto, o) => { enviados.push({ texto, ...o }); return ctl.entrega(texto, o); }, ia: async (p) => { prompts.push(p); return NOTICIA; },
    lerSemanal: async () => null, registrarNoHistorico: (t) => { historico.push(t); return true; }, atividade: () => ctl.fala, outraPergunta: () => ctl.pergunta, aoSair: () => { ctl.saiu = (ctl.saiu ?? 0) + 1; }, pessoal: x.l, arquivo, arquivoPresenca: arqP,
    audit: (e, c, d) => auditoria.push(JSON.stringify([e, d])),
  });
  const live = (i) => fs.writeFileSync(arqP, JSON.stringify({ lives: { [`yt:${vid(i)}`]: { rotulo: 'Fulano', desde: rel.v - MIN } }, videos: {} }));
  return { servico, rel, ctl, x, arquivo, enviados, prompts, historico, auditoria, live, passada: async () => (await servico.passada()).resultado };
}
const ligado = async (o) => { const m = montar(o); assert.equal(await m.passada(), 'base'); return m; };

await test('C1 chave desligada (ou valor estranho): o Google e os lembretes nunca são lidos e o estado em disco fica como sempre foi', async () => {
  for (const v of [undefined, 'off', 'true', '1']) {
    const m = await ligado({ env: { YUI_DM_ASSUNTO_PESSOAL: v }, google: { eventos: CONFLITO() } });
    assert.equal(await m.passada(), 'nada');
    m.live(1);
    assert.equal(await m.passada(), 'enviado');
    m.rel.v += 4 * HORA;
    assert.equal(await m.passada(), 'sem-resposta');
    assert.equal(m.x.pedidos.length, 0);
    assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(m.arquivo, 'utf8'))).filter((k) => /pessoal/i.test(k)), []);
  }
  assert.equal(P.avisosPessoaisLigados({ YUI_DM_ASSUNTO_PESSOAL: ' Ativo ' }), true);
});

await test('C2 o aviso pessoal passa na frente da notícia, sai sem IA, e nada do texto fica no estado, na auditoria ou no histórico', async () => {
  const m = await ligado({ google: { eventos: CONFLITO() } });
  m.live(1);
  assert.equal(await m.passada(), 'enviado');
  assert.equal(m.prompts.length, 0, 'a agenda não vai à IA');
  assert.match(m.enviados[0].texto, /“Dentista” e “Reunião”/);
  assert.match(m.enviados[0].chave, /^assunto:p:conflito:[0-9a-f]{20}$/);
  assert.deepEqual(m.historico, ['Avisei o dono de um choque de horários na agenda dele (hoje). Os detalhes ficaram só naquela mensagem.']);
  assert.doesNotMatch(fs.readFileSync(m.arquivo, 'utf8') + m.auditoria.join(''), /Dentista|Reunião/);
  // o intervalo de 3 h vale para os dois tipos; depois dele a notícia sai, porque o aviso pessoal não conta como "sem resposta"
  m.rel.v += HORA;
  assert.equal(await m.passada(), 'intervalo');
  m.rel.v += 2 * HORA + MIN;
  m.live(2);
  assert.equal(await m.passada(), 'enviado');
  assert.equal(m.prompts.length, 1);
  m.rel.v += 4 * HORA;
  assert.equal(await m.passada(), 'teto');
});

await test('C3 o mesmo aviso não volta, nem depois de um reinício', async () => {
  const m = await ligado({ google: { eventos: CONFLITO() } });
  assert.equal(await m.passada(), 'enviado');
  const depois = montar({ google: { eventos: CONFLITO() }, arquivo: m.arquivo });
  depois.rel.v = as(14);
  assert.equal(await depois.passada(), 'nada');
  assert.equal(depois.enviados.length, 0);
});

await test('C4 até as 18h uma mensagem do dia fica guardada para um aviso pessoal; com teto de uma por dia não há reserva', async () => {
  const m = await ligado({});
  m.live(1);
  assert.equal(await m.passada(), 'enviado');
  m.ctl.fala = m.rel.v + MIN; // ele respondeu
  m.rel.v = as(14); m.live(2);
  assert.equal(await m.passada(), 'reservado');
  m.x.ctl.tarefas = [{ titulo: 'Enviar a nota', vence: '2026-12-21' }];
  m.rel.v = as(15, 10);
  assert.equal(await m.passada(), 'enviado');
  assert.match(m.enviados[1].texto, /“Enviar a nota”/);
  const s = await ligado({});
  s.live(1); await s.passada(); s.ctl.fala = s.rel.v + MIN;
  s.rel.v = as(18, 1); s.live(2);
  assert.equal(await s.passada(), 'enviado', 'depois das 18h a vaga volta para as notícias');
  const u = await ligado({ env: { YUI_DM_ASSUNTO_POR_DIA: '1' } });
  u.live(1);
  assert.equal(await u.passada(), 'enviado');
});

await test('C5 a notícia sem resposta não segura o aviso pessoal, mas continua segurando outra notícia', async () => {
  const m = await ligado({});
  m.live(1);
  assert.equal(await m.passada(), 'enviado');
  m.rel.v = as(13, 30); m.live(2);
  assert.equal(await m.passada(), 'sem-resposta');
  m.x.ctl.eventos = CONFLITO(); m.rel.v = as(14, 40);
  assert.equal(await m.passada(), 'enviado');
  assert.match(m.enviados[1].texto, /Dentista/);
});

await test('C6 as travas de sempre valem: dono ativo, silêncio e a pergunta em aberto seguram, sem ler o Google', async () => {
  const m = await ligado({ google: { eventos: CONFLITO() } });
  m.ctl.fala = m.rel.v - 5 * MIN;
  assert.equal(await m.passada(), 'dono-ativo');
  m.rel.v = as(2, 0, 1);
  assert.equal(await m.passada(), 'silencio');
  m.rel.v = as(10, 0, 1); m.ctl.pergunta = true;
  assert.equal(await m.passada(), 'outra-pergunta');
  assert.equal(m.x.pedidos.length, 0);
});
await test('C6b a pergunta da rotina cede a vez ao aviso pessoal, mas segura a notícia; ela se fecha só quando a DM sai', async () => {
  const m = await ligado({ google: { eventos: CONFLITO() } }); m.ctl.pergunta = 'rotina';
  m.ctl.entrega = async () => { throw Object.assign(new Error('x'), { code: 'DONO_CONVERSANDO' }); }; assert.equal(await m.passada(), 'dono-ativo'); assert.equal(m.ctl.saiu, undefined);
  m.ctl.entrega = async () => ({ sent: true }); m.rel.v += 31 * MIN; assert.equal(await m.passada(), 'enviado'); assert.equal(m.ctl.saiu, 1);
  const n = await ligado(); n.live(1); n.ctl.pergunta = 'rotina'; assert.equal(await n.passada(), 'outra-pergunta'); assert.equal(n.prompts.length, 0); assert.equal(n.servico.falouHaPouco(), false);
  n.ctl.pergunta = false; n.live(1); assert.equal(await n.passada(), 'enviado'); assert.equal(n.servico.falouHaPouco(), true, 'a notícia termina em pergunta');
  n.ctl.fala = n.rel.v + MIN; assert.equal(n.servico.falouHaPouco(), false); n.ctl.fala = 0; n.rel.v += 5 * HORA; assert.equal(n.servico.falouHaPouco(), false);
});
await test('C6c ela pergunta outra coisa enquanto a notícia é escrita: a notícia não sai por cima', async () => {
  const m = await ligado(); m.live(1); let vezes = 0; Object.defineProperty(m.ctl, 'pergunta', { get: () => { vezes += 1; return vezes > 2 ? 'rotina' : false; } });
  assert.equal(await m.passada(), 'outra-pergunta'); assert.equal(m.prompts.length, 1); assert.equal(m.enviados.length, 0); assert.equal(m.servico.status().hoje, 0);
});

await test('C7 o bot recusa enquanto o dono conversa lá: nada é contado, não vale como falha, e o aviso sai quando ele sossega', async () => {
  const m = await ligado({ google: { eventos: CONFLITO() } });
  m.ctl.entrega = async () => { throw Object.assign(new Error('x'), { code: 'DONO_CONVERSANDO' }); };
  for (let i = 0; i < 4; i += 1) { assert.equal(await m.passada(), 'dono-ativo'); assert.equal(m.servico.status().hoje, 0); assert.equal(m.servico.status().pessoalHoje, 0); m.rel.v += 31 * MIN; }
  assert.equal(m.enviados.length, 4);
  assert.equal(m.enviados[0].quietoMs, 29 * MIN);
  m.ctl.entrega = async () => ({ sent: true });
  assert.equal(await m.passada(), 'enviado');
  assert.equal(A.quietoNoBotMs({ YUI_DM_ASSUNTO_SOSSEGO_MIN: '1' }), 11 * MIN, 'nunca menos que a confirmação em aberto no bot');
  // pelo canal de verdade, o sossego vai no pedido ao bot
  const pedidos = [];
  const canal = { isConnected: () => true, request: async (papel, metodo, params) => { pedidos.push(params); return { sent: true }; } };
  const arquivo = novoArquivo('canal');
  fs.writeFileSync(arquivo, JSON.stringify({ base: true }));
  const s = A.iniciarDmAssunto({ channel: canal, ownerId: DONO, env: { YUI_DM_ASSUNTO: 'ativo', YUI_DM_ASSUNTO_PESSOAL: 'ativo', YUI_FUSO: FUSO, DATABASE_DIR: tmp }, agora: () => as(10), ia: async () => NOTICIA, pessoal: leitor({ eventos: CONFLITO() }).l, atividade: () => 0, outraPergunta: () => false, arquivo, arquivoPresenca: novoArquivo('p') });
  try { assert.equal((await s.passada()).resultado, 'enviado'); } finally { s.parar(); }
  assert.equal(pedidos[0].quietoMs, 29 * MIN);
  assert.equal(pedidos[0].motivo, 'lembrete');
});

await test('C8 falha com certeza desfaz a conta; resposta perdida reconcilia com a mesma chave e só então entra no histórico, sem os detalhes', async () => {
  const m = await ligado({ google: { eventos: CONFLITO() } });
  m.live(1); await m.passada(); // o conflito
  assert.equal(m.servico.status().pessoalHoje, 1);
  const r = await ligado({ google: { eventos: CONFLITO() } });
  r.ctl.entrega = async () => { throw Object.assign(new Error('x'), { code: 'DISCORD_OFFLINE' }); };
  assert.equal(await r.passada(), 'adiado');
  assert.equal(r.servico.status().pessoalHoje, 0);
  r.ctl.entrega = async () => { throw new Error('canal caiu'); };
  assert.equal(await r.passada(), 'a-confirmar');
  r.ctl.entrega = async () => ({ sent: true, reconciliado: true });
  assert.equal(await r.passada(), 'enviado');
  assert.equal(r.enviados.at(-1).reconciliar, true);
  assert.equal(r.enviados.at(-1).chave, r.enviados[0].chave);
  assert.equal(r.historico.length, 1);
  assert.doesNotMatch(r.historico[0], /Dentista/);
});

await test('C9 pelo chat, só o dono: pausa e retoma só os avisos pessoais; a pausa sobrevive ao reinício; desligada, a Yui diz que está desligada', async () => {
  const m = await ligado({ google: { eventos: CONFLITO() } });
  const env = { YUI_DM_ASSUNTO: 'ativo', YUI_DM_ASSUNTO_PESSOAL: 'ativo' };
  const diz = (texto, { role = 'OWNER', e = env } = {}) => A.rotearDmAssunto({ ctx: { role, userId: role === 'OWNER' ? DONO : OUTRO, guildId: null }, call: { entry: 'fila', type: 'mention' }, texto }, { env: e, servico: m.servico });
  assert.equal(diz('para de avisar da minha agenda', { role: 'MEMBER' }).handled, false);
  assert.equal(diz('Para de me avisar das minhas tarefas!').text, A.TEXTO_PESSOAL_PAUSEI);
  assert.equal(await m.passada(), 'nada');
  m.live(1);
  assert.equal(await m.passada(), 'enviado', 'as notícias seguem');
  assert.equal(montar({ arquivo: m.arquivo }).servico.status().pessoal, false);
  assert.equal(diz('pode avisar da minha agenda de novo').text, A.TEXTO_PESSOAL_VOLTEI);
  assert.equal(m.servico.status().pessoal, true);
  for (const e of [{}, { YUI_DM_ASSUNTO: 'ativo' }, { YUI_DM_ASSUNTO_PESSOAL: 'ativo' }]) assert.equal(diz('para de avisar da minha agenda', { e }).text, A.TEXTO_PESSOAL_DESLIGADO);
  for (const t of ['para de puxar assunto', 'pode puxar assunto de novo']) assert.ok(!A.reconhecerFrase(t).endsWith('-pessoal'));
  for (const t of ['minha agenda de amanhã', 'me avisa da reunião', 'avisa a minha agenda', 'pode avisar o João da minha agenda', 'para de avisar']) assert.equal(A.reconhecerFrase(t), null, t);
});

// ───────────────────────────── D. a leitura do Google ─────────────────────────────
const item = (summary, h, extra = {}) => ({ summary, status: 'confirmed', start: { dateTime: new Date(as(h)).toISOString() }, end: { dateTime: new Date(as(h + 1)).toISOString() }, ...extra });
function googleDe(itens, { tarefas = [], status = 200, env = {} } = {}) {
  const urls = [];
  const fetchImpl = async (url) => { urls.push(String(url)); return new Response(JSON.stringify({ items: /tasks/.test(String(url)) ? tarefas : itens }), { status, headers: { 'content-type': 'application/json' } }); };
  const envG = { YUI_GOOGLE: 'true', YUI_GOOGLE_SEM_ROTA_PRIVADA: 'true', YUI_FUSO: FUSO, ...env };
  const deps = { env: envG, fetchImpl, autenticador: { obterToken: async () => ({ ok: true, token: 't' }), estado: () => ({}) }, estadoDaRota: () => ({ estado: 'desligada' }) };
  return { urls, envG, deps, g: criarGoogle(deps) };
}

await test('D1 os campos novos só são pedidos por quem precisa: a agenda da conversa e do relatório faz o mesmo pedido de sempre', async () => {
  const x = googleDe([item('A', 14, { transparency: 'transparent', recurringEventId: 'r1' })]);
  const campos = (u) => new URL(u).searchParams.get('fields');
  const comum = { autenticador: x.deps.autenticador, fetchImpl: x.deps.fetchImpl, env: x.envG, estadoDaRota: x.deps.estadoDaRota, agora: () => as(10), fuso: FUSO };
  const normal = await listarEventos({ ...comum, periodo: 'hoje' });
  assert.equal(campos(x.urls[0]), 'nextPageToken,items(summary,start,end,location,status,attendees(self,responseStatus))');
  assert.deepEqual(Object.keys(normal.eventos[0]), ['titulo', 'inicio', 'fim', 'diaInteiro', 'local']);
  const rico = await listarEventos({ ...comum, periodo: 'hoje', comDisponibilidade: true });
  assert.equal(campos(x.urls[1]), 'nextPageToken,items(summary,start,end,location,status,transparency,eventType,recurringEventId,organizer(self),attendees(self,responseStatus))');
  assert.equal(rico.eventos[0].livre, true);
  assert.equal(rico.eventos[0].serie, true);
  assert.deepEqual(disponibilidade({ eventType: 'focusTime' }), { livre: true });
  assert.deepEqual(disponibilidade({ eventType: 'fromGmail' }), {});
  const dele = { organizer: { self: true } };
  assert.deepEqual(disponibilidade({ attendees: [{ self: true, responseStatus: 'needsAction' }], ...dele }), { semResposta: true });
  assert.deepEqual(disponibilidade({ attendees: [{ responseStatus: 'needsAction' }, { self: true, responseStatus: 'accepted' }], ...dele }), {});
  for (const organizer of [undefined, {}, { self: false }]) assert.deepEqual(disponibilidade({ attendees: [{ self: true, responseStatus: 'accepted' }], organizer }), { convite: true }, 'quem marcou foi outra pessoa');
});

await test('D2 os dados para os avisos: hoje e amanhã, tarefas só quando pedidas, e nada sem a chave, com o portão fechado ou com o Google fora', async () => {
  const x = googleDe([item('A', 14), item('B', 14)], { tarefas: [{ title: 'T', due: '2026-12-21T00:00:00.000Z', status: 'needsAction' }] });
  const d = await x.g.dadosParaAvisos({ agora: as(10) });
  assert.equal(d.eventos.length, 2);
  assert.equal(d.tarefas, null);
  assert.equal(x.urls.length, 1);
  const q = new URL(x.urls[0]).searchParams;
  assert.deepEqual([q.get('timeMin'), q.get('timeMax')], [new Date(as(0)).toISOString(), new Date(as(0, 0, 2)).toISOString()]);
  assert.deepEqual((await x.g.dadosParaAvisos({ agora: as(16), comTarefas: true })).tarefas, [{ titulo: 'T', vence: '2026-12-21' }]);
  assert.equal(P.conflitosDaAgenda({ ...d, agora: as(10) }).length, 1);
  const fechado = googleDe([item('A', 14)], { env: { YUI_GOOGLE_SEM_ROTA_PRIVADA: 'false' } });
  assert.equal(await fechado.g.dadosParaAvisos({ agora: as(16), comTarefas: true }), null);
  assert.equal(fechado.urls.length, 0, 'o portão vem antes da rede');
  assert.equal(await googleDe([], { status: 500 }).g.dadosParaAvisos({ agora: as(16), comTarefas: true }), null);
  assert.equal(await dadosParaAvisosPessoais({ env: {}, agora: as(10) }), null);
});

// ───────────────────────────── E. adiar o lembrete que já avisou ─────────────────────────────
function lembretes() {
  const rel = { v: as(10) };
  const file = novoArquivo('lembretes');
  const abrir = () => createReminderStore({ file, now: () => rel.v });
  const m = { rel, file, store: abrir(), abrir };
  m.diz = async (text, userId = DONO) => (await routeReminders({ text, userId }, { store: m.store, env: {}, now: new Date(rel.v), isOwner: (id) => id === DONO })).text;
  m.avisar = (id) => { m.store.complete(id, rel.v); };
  return m;
}

await test('E1 o aviso convida a adiar, e agora funciona: o lembrete volta para a lista com o mesmo número, mesmo depois de um reinício', async () => {
  const m = lembretes();
  const r = m.store.add({ text: 'ligar para o contador', at: new Date(as(10, 30)) });
  assert.match(formatReminderMessage(r, as(10, 30)), /adia o lembrete 1 por 30 minutos/);
  m.rel.v = as(10, 31); m.avisar(1);
  assert.equal(m.store.list().length, 0, 'fora da lista');
  assert.equal(m.store.due(as(12)).length, 0, 'não avisa de novo sozinho');
  assert.match(await m.diz('meus lembretes'), /nenhum|não tem/i);
  m.store = m.abrir();
  assert.match(await m.diz('adia o lembrete 1 por 30 minutos'), /^Adiado! O lembrete #1 \(ligar para o contador\)/);
  const [volta] = m.store.list();
  assert.deepEqual([volta.id, volta.at, volta.adiamentos, volta.tries], [1, new Date(as(11, 1)).toISOString(), 1, 0]);
  assert.equal(m.store.conferir(1).at, volta.at, 'gravado');
  assert.equal(m.store.add({ text: 'outro', at: new Date(as(15)) }).id, 2);
});

await test('E2 vale por um dia, só para o dono do lembrete, e "cancela todos" esquece também os que já avisaram', async () => {
  const m = lembretes();
  m.store.add({ text: 'x', at: new Date(as(10, 10)) });
  m.store.add({ text: 'da outra pessoa', at: new Date(as(10, 10)), userId: OUTRO });
  m.rel.v = as(10, 11); m.avisar(1); m.avisar(2);
  assert.match(await m.diz('adia o lembrete 1 por 30 minutos', OUTRO), /Não achei/);
  assert.match(await m.diz('adia o lembrete 2 por 30 minutos'), /Não achei/);
  assert.match(await m.diz('adia o lembrete 2 por 30 minutos', OUTRO), /^Adiado!/);
  assert.equal(m.store.list()[0].userId, OUTRO);
  await m.diz('cancela todos os lembretes');
  assert.match(await m.diz('adia o lembrete 1 por 30 minutos'), /Não achei/);
  assert.doesNotMatch(fs.readFileSync(m.file, 'utf8'), /"x"/);
  const v = lembretes();
  v.store.add({ text: 'segredo velho', at: new Date(as(10, 10)) });
  v.rel.v = as(10, 11); v.avisar(1);
  v.rel.v += AVISADO_VALE_MS + MIN;
  assert.match(await v.diz('adia o lembrete 1 por 30 minutos'), /Não achei/);
  v.store.add({ text: 'novo', at: new Date(v.rel.v + HORA) });
  assert.doesNotMatch(fs.readFileSync(v.file, 'utf8'), /segredo velho/, 'o texto não fica guardado além do prazo');
});

await test('E3 conta só o que empurra para mais tarde: adiantar e corrigir o horário não contam; o que repete recomeça depois de avisar', async () => {
  limparCorrecoesParaTestes();
  const m = lembretes();
  await m.diz('me lembra hoje às 15h de pagar a conta');
  assert.match(await m.diz('muda para as 19h'), /^Corrigido!/);
  assert.equal(m.store.get(1).adiamentos, undefined, 'correção não é adiar');
  for (let i = 0; i < 3; i += 1) m.store.reschedule(1, new Date(as(20 + i)));
  assert.equal(m.store.get(1).adiamentos, 3);
  m.store.reschedule(1, new Date(as(18)));
  assert.equal(m.store.get(1).adiamentos, 3, 'trazer para antes não conta');
  const [aviso] = P.lembretesAdiados({ lembretes: m.store.list() });
  const comandos = [...aviso.texto.matchAll(/“([^”]+)”/g)].map((x) => x[1]);
  assert.equal(comandos.length, 2);
  assert.match(await m.diz(comandos[1]), /^Adiado! O lembrete #1 .*09:00/, 'o que a frase manda escrever funciona');
  const rep = m.store.add({ text: 'remédio', at: new Date(as(11)), repeat: { kind: 'daily', hour: 11, minute: 0 } });
  m.store.reschedule(rep.id, new Date(as(12)));
  assert.equal(m.store.get(rep.id).adiamentos, 1);
  m.store.complete(rep.id, as(12));
  assert.equal(m.store.get(rep.id).adiamentos, undefined);
  assert.equal(m.store.avisado(rep.id), null, 'o que repete continua na lista');
  assert.match(await m.diz(comandos[0]), /^Cancelei o lembrete #1/);
});

await test('E4 se o disco recusa, nada muda; arquivo antigo (sem os campos novos) abre como sempre', () => {
  const m = lembretes();
  m.store.add({ text: 'x', at: new Date(as(10, 10)) });
  m.rel.v = as(10, 11); m.avisar(1);
  const escrever = fs.writeFileSync;
  fs.writeFileSync = () => { throw Object.assign(new Error('cheio'), { code: 'ENOSPC' }); };
  try { assert.throws(() => m.store.reschedule(1, new Date(as(12))), /cheio/); } finally { fs.writeFileSync = escrever; }
  assert.equal(m.store.list().length, 0);
  assert.equal(m.store.reschedule(1, new Date(as(12))).adiamentos, 1);
  const file = novoArquivo('antigo');
  fs.writeFileSync(file, JSON.stringify({ nextId: 8, items: [{ id: 7, text: 'velho', at: new Date(as(12)).toISOString(), repeat: null, tries: 0, lastFiredAt: null, userId: null }] }));
  const s = createReminderStore({ file, now: () => as(10) });
  assert.equal(s.avisado(7), null);
  assert.equal(s.reschedule(7, new Date(as(13))).id, 7);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))), ['nextId', 'items'], 'sem avisados, o arquivo tem a forma de sempre');
});

assert.equal(redeTentada, 0, 'nenhuma rede');
console.log(`\n${passed} testes passaram.`);
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(0);
