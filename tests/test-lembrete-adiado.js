// O lembrete muito adiado, com ação (YUI_DM_ASSUNTO_AGIR, padrão off): do aviso na DM a passar de dia ou cancelar, depois da resposta do dono. O assunto na DM, os avisos pessoais,
// o armazenamento dos lembretes (em arquivo temporário) e a rota são os de verdade, sem o Google. O choque de horários e a tarefa são do test-aviso-com-acao.js.
// Só a entrega da DM e a IA são dublês, o relógio é próprio e nada acessa a rede.
// Execução: npm run test:lembreteadiado   (node tests/test-lembrete-adiado.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

process.env.NODE_ENV = 'test';
const repoRoot = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-lembrete-adiado-'));
const OWNER = '111111111111111111';
const OUTRO = '222222222222222222';
for (const k of Object.keys(process.env)) if (/^(?:YUI_|AI_)/.test(k)) delete process.env[k];
Object.assign(process.env, {
  DATABASE_DIR: path.join(tmp, 'db'), YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: OWNER, YUI_MEMORY_ENABLED: 'false', YUI_ALERTS: 'false', LOG_LEVEL: 'error',
  YUI_FUSO: 'America/Cuiaba', YUI_HISTORICO_COMPARTILHADO: 'false',
});
let redeTentada = 0;
globalThis.fetch = async () => { redeTentada += 1; throw new Error('rede proibida no teste'); };

const imp = (rel) => import(pathToFileURL(path.join(repoRoot, rel)).href);
const Assunto = await imp('src/cerebro/dmAssunto.js');
const P = await imp('src/cerebro/avisosPessoais.js');
const Prop = await imp('src/core/avisos/propostaAberta.js');
const { montarLembreteAdiado } = await imp('src/reminders/lembreteAdiado.js');
const { ligacoesDoAssunto } = await imp('src/cerebro/dmAssuntoLigacoes.js');
const { routeReminders, limparCorrecoesParaTestes, limparDiasParaTestes } = await imp('src/reminders/assistant.js');
const { createReminderStore } = await imp('src/reminders/store.js');

/** Um instante de Cuiabá (UTC-4): terça, 05/01/2027 + `d` dias. */
const ter = (h, min = 0, d = 0) => Date.UTC(2027, 0, 5 + d, h + 4, min);
const iso = (t) => new Date(t).toISOString();
const relogio = { t: ter(10) };
const limpar = () => { relogio.t = ter(10); limparCorrecoesParaTestes(); limparDiasParaTestes(); Assunto.definirServicoDoAssunto(null); };

let passed = 0;
const failures = [];
const test = async (name, fn) => {
  try { limpar(); await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (err) {
    failures.push(name); console.log(`  FALHA ${name}\n        ${String(err?.stack ?? err).split('\n').slice(0, 8).join('\n        ')}`);
  }
};
const section = (t) => console.log(`\n${t}`);

const LIGADO = { YUI_DM_ASSUNTO: 'ativo', YUI_DM_ASSUNTO_PESSOAL: 'ativo', YUI_DM_ASSUNTO_AGIR: 'ativo', YUI_FUSO: 'America/Cuiaba' };
let n = 0;

/** Um armazenamento de verdade com um lembrete adiado três vezes, avisando em `at`. */
function lembretesCom({ texto = 'ligar para o contador', at = ter(18), vezes = 3, extra = {} } = {}) {
  const arquivo = path.join(tmp, `lembretes${++n}.json`);
  const store = createReminderStore({ file: arquivo, now: () => relogio.t });
  const r = store.add({ text: texto, at: new Date(at - vezes * 60_000), ...extra });
  for (let i = vezes - 1; i >= 0; i -= 1) store.reschedule(r.id, new Date(at - i * 60_000));
  return { store, arquivo, id: r.id };
}

/** O serviço do assunto na DM com os avisos pessoais de verdade, já depois da linha de base. */
async function montar({ extra = {}, ...lembrete } = {}) {
  const { store, arquivo: arquivoDosLembretes, id } = lembretesCom(lembrete);
  const env = { ...LIGADO, ...extra };
  const dms = []; const historico = []; const auditoria = [];
  const arquivo = path.join(tmp, `assunto${++n}.json`);
  const servico = Assunto.criarDmAssunto({
    env, agora: () => relogio.t, ownerId: OWNER, enviar: async (texto) => { dms.push(texto); return { sent: true }; }, ia: async () => 'O Fulano abriu uma live agora, vai ver?',
    registrarNoHistorico: (t) => { historico.push(t); return true; }, atividade: () => 0, outraPergunta: () => false, arquivo, arquivoPresenca: path.join(tmp, `presenca${n}.json`), audit: (...a) => auditoria.push(a),
    pessoal: P.criarAvisosPessoais({ env, lerLembretes: () => store.list(), montarAcao: async (aviso, { agora }) => montarLembreteAdiado({ id: aviso.id, store, agora }) }),
  });
  Assunto.definirServicoDoAssunto(servico);
  const passada = async () => (await servico.passada()).resultado;
  const m = { env, store, id, servico, passada, dms, historico, auditoria, arquivo, arquivoDosLembretes, mudancas: 0 };
  /** A mensagem comum do dono na DM, pela rota de verdade. */
  m.diz = (text, x = {}) => routeReminders({ text, userId: OWNER, privado: true, conversa: true, ...x }, { store: m.store, env, now: new Date(relogio.t), isOwner: (u) => u === OWNER, aoMudar: () => { m.mudancas += 1; } });
  m.aberta = () => servico.semanaAberta();
  m.disco = () => fs.readFileSync(arquivo, 'utf8');
  m.item = () => m.store.get(id);
  const t = relogio.t; relogio.t -= 12 * 3_600_000; await servico.passada(); relogio.t = t; // a linha de base, fora do horário dos avisos
  return m;
}
/** Montado e já com a proposta enviada. */
async function proposto(o) {
  const m = await montar(o);
  assert.equal(await m.passada(), 'enviado');
  assert.ok(m.aberta(), 'a proposta deveria estar aberta');
  return m;
}
const intacto = (m, at = ter(18)) => { assert.equal(m.item()?.at, iso(at)); assert.equal(m.item().adiamentos, 3); assert.equal(m.mudancas, 0); };

section('A. a pergunta');
await test('ainda hoje: duas opções, com o texto exato; nada muda antes da resposta', async () => {
  const m = await proposto();
  assert.equal(m.dms[0], [
    `Você já adiou o lembrete ${m.id} (ligar para o contador) 3 vezes, e agora ele avisa hoje (05/01/2027) às 18:00.`, 'Posso resolver isso:', '1. Passar para amanhã (06/01/2027) às 09:00', '2. Cancelar',
    'Responda **1** ou **2**, diga outro dia e hora, ou **não** para deixar como está.'].join('\n'));
  assert.equal(m.aberta().itens.length, 2);
  intacto(m);
});
await test('já em outro dia: só cancelar', async () => {
  const m = await proposto({ at: ter(9, 0, 2) });
  assert.equal(m.dms[0], [
    `Você já adiou o lembrete ${m.id} (ligar para o contador) 3 vezes, e agora ele avisa quinta, 07/01 às 09:00. Se não precisa mais dele, eu cancelo.`,
    'Responda **sim** para eu cancelar, diga outro dia e hora, ou **não** para deixar como está.'].join('\n'));
  assert.equal(m.aberta().itens.length, 1);
});
await test('sexta e sábado propõem segunda às 9h', async () => {
  for (const d of [3, 4]) {
    relogio.t = ter(10, 0, d);
    const { store, id } = lembretesCom({ at: ter(18, 0, d) });
    const a = montarLembreteAdiado({ id: `p:lembrete:${id}:1`, store, agora: relogio.t, fuso: 'America/Cuiaba' });
    assert.match(a.texto, /^1\. Passar para segunda, 11\/01 às 09:00$/m, String(d));
  }
});
await test('lembrete que repete, de outra pessoa ou que não existe não vira proposta', () => {
  const repete = lembretesCom({ extra: { repeat: { kind: 'daily', hour: 18, minute: 0 } } });
  const alheio = lembretesCom({ extra: { userId: OUTRO } });
  for (const { store, id } of [repete, alheio]) assert.equal(montarLembreteAdiado({ id: `p:lembrete:${id}:1`, store, agora: relogio.t, fuso: 'America/Cuiaba' }), null);
  assert.equal(montarLembreteAdiado({ id: 'p:lembrete:99:1', store: repete.store, agora: relogio.t, fuso: 'America/Cuiaba' }), null);
});
await test('título com marcação, link ou menção sai limpo', async () => {
  const m = await proposto({ texto: '**pagar** _a_ ~conta~ @everyone https://exemplo.test/x <@123> já' });
  const linha = m.dms[0].split('\n')[0];
  assert.doesNotMatch(linha, /[*_~@<>]|https?:|exemplo\.test/);
  assert.match(linha, /\(pagar a conta/);
});
await test('o disco, o histórico e a auditoria ficam sem o texto do lembrete', async () => {
  const m = await proposto({ texto: 'segredo do cofre azul' });
  assert.match(m.dms[0], /segredo do cofre azul/);
  for (const onde of [m.disco(), JSON.stringify(m.historico), JSON.stringify(m.auditoria)]) assert.doesNotMatch(onde, /cofre|azul/);
});

section('B. as respostas');
await test('"1" passa para o dia proposto: mesmo número, sem contar adiamento, e o aviso não volta', async () => {
  const m = await proposto();
  const r = await m.diz('1');
  assert.equal(r.handled, true);
  assert.equal(r.text, `Pronto! O lembrete ${m.id} (ligar para o contador) vai avisar **amanhã (06/01/2027) às 09:00**.`);
  assert.equal(m.item().at, iso(ter(9, 0, 1))); assert.equal(m.item().adiamentos, 3); assert.equal(m.store.count(), 1); assert.equal(m.mudancas, 1); assert.equal(m.aberta(), null);
  relogio.t = ter(15);
  assert.notEqual(await m.passada(), 'enviado'); assert.equal(m.dms.length, 1);
});
await test('"2" cancela', async () => {
  const m = await proposto();
  const r = await m.diz('2');
  assert.equal(r.text, `Pronto, cancelei o lembrete ${m.id} (ligar para o contador).`);
  assert.equal(m.item(), null); assert.equal(m.mudancas, 1); assert.equal(m.aberta(), null);
});
for (const fala of ['cancela', 'pode cancelar', 'não preciso mais dele']) {
  await test(`"${fala}" cancela`, async () => {
    const m = await proposto();
    assert.equal((await m.diz(fala)).handled, true);
    assert.equal(m.item(), null); assert.equal(m.aberta(), null);
  });
}
await test('com uma opção só, "sim" cancela', async () => {
  const m = await proposto({ at: ter(9, 0, 2) });
  assert.equal((await m.diz('sim')).handled, true);
  assert.equal(m.item(), null);
});
for (const fala of ['não', 'deixa assim']) {
  await test(`"${fala}" não mexe e fecha a proposta`, async () => {
    const m = await proposto();
    const r = await m.diz(fala);
    assert.equal(r.text, `Tudo bem, deixei o lembrete ${m.id} como está.`);
    intacto(m); assert.equal(m.aberta(), null);
  });
}
await test('"sim", "pode", "ok" e "a segunda" com duas opções perguntam de novo, e a proposta continua aberta', async () => {
  const m = await proposto();
  for (const fala of ['sim', 'pode', 'ok', 'a segunda']) {
    const r = await m.diz(fala);
    assert.equal(r.handled, true, fala); assert.match(r.text, /^Ainda não mexi no lembrete\. Responda \*\*1\*\* ou \*\*2\*\*/, fala);
    intacto(m); assert.ok(m.aberta(), fala);
  }
  assert.equal((await m.diz('1')).handled, true);
  assert.equal(m.item().at, iso(ter(9, 0, 1)));
});
await test('"3" é opção que não existe: pergunta de novo', async () => {
  const m = await proposto();
  assert.match((await m.diz('3')).text, /^Não tem a opção 3\./);
  intacto(m); assert.ok(m.aberta());
});
for (const [fala, quando] of [['sexta às 10h', ter(10, 0, 3)], ['passa para amanhã às 9h', ter(9, 0, 1)], ['então deixa pra segunda às 14h', ter(14, 0, 6)]]) {
  await test(`"${fala}" muda para esse horário`, async () => {
    const m = await proposto();
    const r = await m.diz(fala);
    assert.equal(r.handled, true); assert.match(r.text, /^Pronto!/);
    assert.equal(m.item().at, iso(quando)); assert.equal(m.item().adiamentos, 3); assert.equal(m.store.count(), 1); assert.equal(m.aberta(), null);
  });
}
await test('horário que já passou não mexe', async () => {
  const m = await proposto();
  const r = await m.diz('hoje às 8h');
  intacto(m); assert.equal(m.store.count(), 1); assert.match(r.text, /^Esse horário já passou/); assert.ok(m.aberta());
});
for (const [fala, quando] of [['amanhã, valeu', ter(9, 0, 1)], ['hoje não, amanhã', ter(9, 0, 1)], ['amanhã 7', ter(7, 0, 1)], ['pode ser amanhã às 10h?', ter(10, 0, 1)], ['daqui a 30 minutos', ter(10, 30)], ['adia 30 min', ter(10, 30)], ['daqui a 2 horas', ter(12)], ['amanhã às 5 da manhã', ter(5, 0, 1)]]) {
  await test(`"${fala}" é o novo horário`, async () => {
    const m = await proposto();
    assert.match((await m.diz(fala)).text, /^Pronto!/); assert.equal(m.item().at, iso(quando)); assert.equal(m.aberta(), null);
  });
}
await test('"2 horas", "1h" e "amanhã às 3" não viram madrugada: pergunta e espera', async () => {
  const m = await proposto();
  for (const [fala, resposta] of [['2 horas', /daqui a 2 horas ou às 2h\?/], ['2h', /daqui a 2 horas ou às 2h\?/], ['1 hora', /daqui a 1 hora ou à 1h\?/], ['uma hora', /daqui a 1 hora ou à 1h\?/], ['amanhã às 3', /às 3h da madrugada ou da tarde\?/], ['amanhã?', /quer que eu passe para amanhã/], ['mais tarde', /falta a hora certa/], ['semana que vem', /Ainda não mexi/]]) {
    const r = await m.diz(fala);
    assert.match(r.text, resposta, fala); assert.match(r.text, /^Ainda não mexi no lembrete/, fala); intacto(m); assert.ok(m.aberta(), fala);
  }
});
await test('o jeito dele de escolher: com gentileza, com o verbo ou os dois', async () => {
  for (const [fala, tipo] of [['1 pfv', 'passa'], ['1, por favor', 'passa'], ['pode passar', 'passa'], ['sim, passa', 'passa'], ['adia', 'passa'], ['passa a 1', 'passa'], ['2 por favor', 'cancela'], ['cancela aí', 'cancela'], ['pode cancelar sim', 'cancela'], ['tá, cancela', 'cancela'], ['deleta', 'cancela'], ['cancela ele então', 'cancela'], ['2, pode cancelar', 'cancela']]) {
    limpar(); const m = await proposto();
    assert.match((await m.diz(fala)).text, /^Pronto/, fala);
    if (tipo === 'passa') assert.equal(m.item()?.at, iso(ter(9, 0, 1)), fala); else assert.equal(m.item(), null, fala);
  }
});
await test('o que pode ser lido de dois jeitos não mexe: "não, cancela", "tira o 2", "cancela a 1", "já liguei"', async () => {
  const m = await proposto();
  for (const fala of ['não, cancela', 'não cancela', 'tira o 2', 'não quero a 2', 'cancela a 1', 'passa a 2', 'os dois', 'cancela?', 'esquece esse lembrete', 'já liguei', 'só um', 'um', 'segundo', 'duas', 'não quero o 1']) {
    assert.equal((await m.diz(fala)).handled, true, fala); intacto(m); assert.ok(m.aberta(), fala);
  }
});
await test('despedida e conversa não mudam o dia: "até amanhã", "só um segundo", "já cheguei"', async () => {
  for (const fala of ['até amanhã', 'ok, até amanhã!', 'até segunda', 'só um segundo', 'já cheguei', 'amanhã tem reunião', '2 pizzas']) {
    limpar(); const m = await proposto();
    assert.equal((await m.diz(fala)).handled, false, fala); intacto(m);
  }
});
await test('fala repetida ou comprida não trava a leitura da resposta', async () => {
  const { lerResposta, limparFala } = await imp('src/core/avisos/resposta.js');
  const verbo = 'cancela|cancelar|apaga|tira|marca|marque|passa|joga|deixa'; // de propósito, com palavras que o leitor também conhece
  const comeco = performance.now();
  for (const p of ['cancela', 'não', 'não marca', 'pode', 'sim', 'joga', 'deixa', 'tira o', 'pode ser', 'ok', 'hoje não']) for (const vezes of [14, 60, 400]) lerResposta(limparFala(`${`${p} `.repeat(vezes)}x`), { n: 2, verbo });
  assert.ok(performance.now() - comeco < 1500, 'a leitura demorou');
});
await test('pausa e data de dois jeitos não mudam o lembrete: "5 min", "1 minuto", "sexta 13" perguntam', async () => {
  for (const [fala, resposta] of [['1 minuto', /daqui a 1 minuto\?/], ['5 min', /daqui a 5 min\?/], ['meia hora', /daqui a meia hora\?/], ['sexta 13', /sexta às 13h ou no dia 13\?/], ['passa pra terça 8', /terça às 8h ou no dia 8\?/], ['sexta 31', /falta a hora certa/], ['tudo ok', /Responda \*\*1\*\* ou \*\*2\*\*/]]) {
    limpar(); const m = await proposto();
    assert.match((await m.diz(fala)).text, resposta, fala); intacto(m); assert.ok(m.aberta(), fala);
  }
  limpar(); const m = await proposto(); await m.diz('5 min'); // e o jeito que ela ensinou vale
  assert.match((await m.diz('daqui a 5 min')).text, /^Pronto!/); assert.equal(Date.parse(m.item().at), ter(10, 5));
});
await test('outro lembrete avisou depois da pergunta: confere de qual ele fala antes de mexer; o número vale direto', async () => {
  for (const [i, fala] of ['em 1 hora', 'cancela', 'amanhã'].entries()) {
    limpar(); const m = await proposto();
    const outro = m.store.add({ text: 'tirar o bolo do forno', at: new Date(ter(10, 30)) });
    relogio.t = ter(10, 31 + i * 5); m.store.complete(outro.id, relogio.t);
    relogio.t = ter(10, 32 + i * 5);
    const r = await m.diz(fala);
    assert.match(r.text, /^Outro lembrete avisou depois da minha pergunta.*Você fala do lembrete \d+ \(ligar para o contador\)\?/, fala); intacto(m); assert.ok(m.aberta(), fala);
    relogio.t += 60_000; assert.match((await m.diz(fala)).text, /^Pronto/, fala);
  }
  limpar(); const m = await proposto();
  const outro = m.store.add({ text: 'tirar o bolo do forno', at: new Date(ter(10, 30)) });
  relogio.t = ter(10, 50); m.store.complete(outro.id, relogio.t);
  assert.match((await m.diz('1')).text, /^Pronto!/); assert.equal(m.item().at, iso(ter(9, 0, 1)));
});
await test('um pedido de lembrete novo cria outro e fecha a proposta', async () => {
  const m = await proposto();
  assert.equal((await m.diz('me lembra de pagar a luz amanhã às 9h')).handled, true);
  assert.equal(m.store.count(), 2); assert.equal(m.item().at, iso(ter(18))); assert.equal(m.aberta(), null);
  assert.ok(m.store.list().some((r) => r.text.includes('pagar a luz') && r.at === iso(ter(9, 0, 1))));
});
await test('"cancela o lembrete 99" e "bom dia" seguem o caminho normal e fecham a proposta', async () => {
  for (const fala of ['cancela o lembrete 99', 'bom dia']) {
    limpar();
    const m = await proposto();
    const r = await m.diz(fala);
    if (fala === 'bom dia') assert.equal(r.handled, false); else assert.doesNotMatch(String(r.text ?? ''), /ligar para o contador/);
    assert.equal(m.item().at, iso(ter(18)), fala); assert.equal(m.store.count(), 1); assert.equal(m.aberta(), null, fala);
  }
});

section('C. o lembrete mudou enquanto a pergunta esperava');
await test('já cancelado: não mexe em nada', async () => {
  const m = await proposto();
  m.store.remove(m.id);
  assert.equal((await m.diz('1')).text, `O lembrete ${m.id} já não está na sua lista, então não mexi em nada.`);
  assert.equal(m.store.count(), 0); assert.equal(m.mudancas, 0);
});
await test('já avisou (fora da lista): ainda dá para passar', async () => {
  const m = await proposto();
  relogio.t = ter(18, 1); m.store.complete(m.id, relogio.t);
  assert.equal(m.item(), null); assert.ok(m.store.avisado(m.id));
  assert.match((await m.diz('1')).text, /^Pronto!/);
  assert.equal(m.item().at, iso(ter(9, 0, 1))); assert.equal(m.item().adiamentos, 3);
});
await test('já avisou: não há o que cancelar', async () => {
  const m = await proposto();
  relogio.t = ter(18, 1); m.store.complete(m.id, relogio.t);
  assert.match((await m.diz('2')).text, /já avisou e saiu da sua lista/);
  assert.equal(m.mudancas, 0);
});
await test('hora mudada depois da pergunta: a opção numerada não age e explica', async () => {
  for (const opcao of ['1', '2']) {
    limpar();
    const m = await proposto();
    m.store.reschedule(m.id, new Date(ter(20)), { contar: false });
    assert.match((await m.diz(opcao)).text, /mudou desde que eu perguntei/, opcao);
    assert.equal(m.item().at, iso(ter(20))); assert.equal(m.mudancas, 0);
  }
});
await test('texto mudado depois da pergunta: a opção numerada não age e explica', async () => {
  for (const opcao of ['1', '2']) {
    limpar();
    const m = await proposto();
    const bruto = JSON.parse(fs.readFileSync(m.arquivoDosLembretes, 'utf8'));
    bruto.items[0].text = 'ligar para a oficina';
    fs.writeFileSync(m.arquivoDosLembretes, JSON.stringify(bruto));
    m.store = createReminderStore({ file: m.arquivoDosLembretes, now: () => relogio.t });
    assert.match((await m.diz(opcao)).text, /mudou desde que eu perguntei/, opcao);
    assert.equal(m.item().at, iso(ter(18))); assert.equal(m.mudancas, 0);
  }
});
await test('o dia proposto já passou quando ele responde: não mexe', async () => {
  const m = await proposto();
  relogio.t = ter(10, 0, 1);
  assert.match((await m.diz('1')).text, /^Esse horário já passou/);
  intacto(m);
});
await test('proposta vencida não é respondida', async () => {
  const m = await proposto();
  relogio.t = ter(0, 1, 2);
  assert.equal(m.aberta(), null);
  assert.equal((await m.diz('2')).handled, false);
  intacto(m);
});
await test('duas respostas "2" juntas: uma só vale', async () => {
  const m = await proposto();
  const rs = await Promise.all([m.diz('2'), m.diz('2')]);
  assert.equal(rs.filter((r) => r.handled).length, 1);
  assert.equal(m.item(), null); assert.equal(m.mudancas, 1);
});

section('D. as portas');
await test('chave desligada: o aviso de sempre, sem pergunta, e nada fica esperando', async () => {
  const m = await montar({ extra: { YUI_DM_ASSUNTO_AGIR: 'off' } });
  assert.equal(await m.passada(), 'enviado');
  assert.match(m.dms[0], /escreva “cancela o lembrete \d+”/); assert.doesNotMatch(m.dms[0], /Responda/);
  assert.equal(m.aberta(), null);
  assert.equal((await m.diz('2')).handled, false); intacto(m);
});
await test('chave desligada depois da pergunta, outra pessoa, fora do privado ou sem conversa: a proposta não é respondida', async () => {
  const m = await proposto();
  for (const [caso, x] of Object.entries({ outra: { userId: OUTRO }, publico: { privado: false }, sem_conversa: { conversa: undefined } })) {
    assert.equal((await m.diz('2', x)).handled, false, caso);
    intacto(m); assert.equal(Boolean(m.aberta()), caso !== 'sem_conversa', caso); // o /yui na DM não responde à proposta, mas a derruba
  }
  limpar(); const d = await proposto();
  d.env.YUI_DM_ASSUNTO_AGIR = 'off';
  assert.equal(Prop.avisosComAcaoLigados(d.env), false);
  assert.equal((await d.diz('2')).handled, false); intacto(d);
});
await test('as ligações de verdade montam a proposta do lembrete gravado no arquivo padrão dos lembretes', async () => {
  const store = createReminderStore({ now: () => relogio.t }) // DATABASE_DIR/lembretes.json, na pasta temporária;
  const r = store.add({ text: 'regar as plantas', at: new Date(ter(17)) });
  for (const h of [18, 19, 20]) store.reschedule(r.id, new Date(ter(h)));
  const { pessoal } = ligacoesDoAssunto({ ownerId: OWNER, env: { ...process.env, ...LIGADO }, agora: () => relogio.t });
  const aviso = await pessoal.proximo({ agora: relogio.t, usado: () => false, agir: true });
  assert.equal(aviso.id, `p:lembrete:${r.id}:1`);
  assert.equal(aviso.guardar.id, aviso.id); assert.equal(aviso.guardar.itens.length, 2);
  assert.match(aviso.texto, /regar as plantas/); assert.match(aviso.texto, /Passar para amanhã/);
  assert.doesNotMatch(JSON.stringify(aviso.guardar), /plantas/);
});
await test('o próximo dia útil pula o feriado nacional', () => {
  const agora = Date.UTC(2026, 11, 31, 13); // quinta, 31/12/2026, às 9h de Cuiabá
  const r = { id: 7, text: 'teste', at: new Date(agora + 6 * 3_600_000).toISOString(), adiamentos: 3 };
  const a = montarLembreteAdiado({ id: 'p:lembrete:7:3', store: { get: () => r }, agora, fuso: 'America/Cuiaba' });
  assert.match(a.texto, /04\/01\/2027/); assert.doesNotMatch(a.texto, /01\/01\/2027/);
});
await test('nada tentou acessar a rede', () => { assert.equal(redeTentada, 0); });

Assunto.definirServicoDoAssunto(null);
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} testes do lembrete adiado: ${failures.length ? `${failures.length} falha(s): ${failures.join('; ')}` : 'ok'}`);
process.exit(failures.length ? 1 : 0);
