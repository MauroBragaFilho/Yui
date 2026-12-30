// Testes da ORDEM DAS IAs escolhida no Yui Desktop: a conta da ordem, o roteador, os ajustes salvos e as três filas.
// Nada chama provedor real: a rede é falsa e o arquivo de ajustes é temporário.
// Execução: npm run test:ordemias
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';

// Isola do .env real: nenhuma chave verdadeira pode influenciar este teste.
for (const k of ['GROQ_API_KEY', 'GROQ_API_KEYS', 'GROQ_MODEL', 'GEMINI_API_KEY', 'GEMINI_API_KEYS', 'GEMINI_MODEL', 'GEMINI_MODEL_FALLBACK', 'HF_TOKEN', 'HF_MODEL', 'OPENROUTER_API_KEY',
  'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'TOGETHER_API_KEY', 'NVIDIA_API_KEY', 'NVIDIA_API_KEYS', 'NVIDIA_MODEL', 'YUI_GATEWAY_DISABLE', 'YUI_GATEWAY_PRIORITY', 'YUI_GATEWAY_ORDEM',
  'YUI_GATEWAY_CUSTOM', 'YUI_GATEWAY_COMBOS', 'YUI_DESKTOP_AGENTE_MODELO', 'YUI_DESKTOP_SUBAGENTE_MODELO', 'YUI_DESKTOP_SUBAGENTE_NVIDIA', 'AI_MODEL', 'YUI_PANEL_AI_EDIT']) delete process.env[k];
const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-ordem-'));
const ARQUIVO = path.join(pasta, 'ai-providers.json');
process.env.YUI_AI_SETTINGS_FILE = ARQUIVO;
process.env.GROQ_API_KEY = 'gsk_falsa_0123456789';
process.env.GEMINI_API_KEY = 'gemini_falsa_0123456789';
process.env.NVIDIA_API_KEY = 'nvapi_falsa_0123456789';
process.env.YUI_DESKTOP_AGENTE_MODELO = 'omniroute/rapido, groq/openai/gpt-oss-120b ,auto,gemini/gemini-x,groq/openai/gpt-oss-20b,rapidinho';

const { lerOrdem, ordenarIds, guardarAusentes, enxugarOrdem, MAX_ITENS_DA_ORDEM } = await import('../src/gateway/ordem.js');
const { createRouter, MAX_TENTATIVAS } = await import('../src/gateway/router.js');
const { loadProviders } = await import('../src/gateway/providers.js');
const gw = await import('../src/gateway/index.js');
const S = await import('../src/core/aiSettings.js');
const { modelosDoAgente } = await import('../src/core/desktop/agente.js');
const { resolverRotaDoPainel } = await import('../src/core/desktop/painelApi.js');
const { montarDiagnostico } = await import('../src/core/diagnostico.js');
const { AI_SETTINGS_METHODS } = await import('../src/cerebro/painel.js');

let passed = 0;
const test = async (nome, fn) => { await fn(); passed++; console.log(`  ✔ ${nome}`); };

const prov = (id, modelos, extra = {}) => ({ id, label: id.toUpperCase(), priority: 10, endpoint: `https://${id}.test/v1/chat/completions`, keys: [`${id}-chave-0123456789`], headers: {}, models: modelos.map((m) => ({ id: m, tier: 'smart' })), ...extra });
const PROVEDORES = () => [prov('alfa', ['a1', 'a2']), prov('beta', ['b1']), prov('gama', ['g1']), prov('anon', ['x'], { keys: [], noAuth: true, anonymous: true })];
/** Rede falsa: cada host responde o que o teste mandar (padrão: 503) e registra a sequência. */
function rede(respostas = {}) {
  const chamadas = [];
  const fetchImpl = async (url, init) => {
    const host = new URL(url).hostname.split('.')[0];
    const { model } = JSON.parse(init.body);
    chamadas.push(`${host}/${model}`);
    const r = respostas[`${host}/${model}`] ?? respostas[host] ?? 503;
    if (typeof r === 'number') return new Response(JSON.stringify({ error: { message: 'erro falso' } }), { status: r });
    return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: r }, finish_reason: 'stop' }] }), { status: 200 });
  };
  return { fetchImpl, chamadas };
}
const pedido = { model: 'auto', messages: [{ role: 'user', content: 'oi' }] };
const erroDe = (fn) => { try { fn(); } catch (e) { return e; } return null; };
const filaDe = (id) => S.describeAi().filas.find((f) => f.id === id);
const idsDe = (id) => filaDe(id).itens.map((i) => i.id);

console.log('\n── A conta da ordem ──');
const IDS = ['alfa/a1', 'alfa/a2', 'beta/b1', 'gama/g1'];
await test('sem ordem escolhida nada muda; a lista de entrada nunca é alterada', () => {
  assert.deepEqual(ordenarIds(IDS, []), IDS);
  const copia = [...IDS];
  ordenarIds(IDS, ['gama/g1']);
  assert.deepEqual(IDS, copia);
});
await test('modelo a modelo, intercalando provedores; quem não foi citado vai para o fim na ordem de sempre', () => {
  assert.deepEqual(ordenarIds(IDS, ['beta/b1', 'alfa/a2', 'gama/g1', 'alfa/a1']), ['beta/b1', 'alfa/a2', 'gama/g1', 'alfa/a1']);
  assert.deepEqual(ordenarIds(IDS, ['gama/g1']), ['gama/g1', 'alfa/a1', 'alfa/a2', 'beta/b1']);
});
await test('o provedor citado sozinho vale para todos os modelos dele', () => {
  assert.deepEqual(ordenarIds(IDS, ['gama', 'alfa']), ['gama/g1', 'alfa/a1', 'alfa/a2', 'beta/b1']);
});
await test('modelo trocado herda o lugar do antigo; o que sumiu não aparece', () => {
  const ordem = ['beta/velho', 'gama/g1', 'alfa/a1', 'alfa/a2'];
  assert.deepEqual(ordenarIds(IDS, ordem), ['beta/b1', 'gama/g1', 'alfa/a1', 'alfa/a2']);
  assert.deepEqual(ordenarIds(['alfa/novo1', 'alfa/novo2', 'beta/b1'], ['alfa/x', 'beta/b1', 'alfa/y']), ['alfa/novo1', 'beta/b1', 'alfa/novo2'], 'duas vagas, dois novos');
  assert.deepEqual(ordenarIds(IDS, ['provedor-que-saiu/x', 'gama/g1']).length, IDS.length);
});
await test('lista repetida, vazia ou enorme não quebra nem perde item', () => {
  assert.deepEqual(lerOrdem(' a/1, ,a/1,b/2 '), ['a/1', 'b/2']);
  assert.deepEqual(lerOrdem(null), []);
  assert.equal(lerOrdem(Array.from({ length: 999 }, (_, i) => `p/${i}`)).length, MAX_ITENS_DA_ORDEM);
  assert.deepEqual(ordenarIds(['p/a', 'p/a', 'q/b'], ['q/b', 'p/a']), ['q/b', 'p/a', 'p/a']);
});
await test('quem está desligado guarda o lugar para quando voltar', () => {
  assert.deepEqual(guardarAusentes(['c', 'a'], ['a', 'fora', 'c'], ['a', 'c']), ['c', 'a', 'fora'], 'logo depois de quem vinha antes dele');
  assert.deepEqual(guardarAusentes(['c', 'a'], ['fora', 'a', 'c'], ['a', 'c']), ['fora', 'c', 'a'], 'era o primeiro: continua primeiro');
  assert.deepEqual(guardarAusentes(['c', 'a'], ['a', 'c'], ['a', 'c']), ['c', 'a']);
  assert.deepEqual(guardarAusentes(['q/1', 'p/novo1', 'p/novo2'], ['p/velho1', 'p/velho2', 'fora/1', 'q/1'], ['p/novo1', 'p/novo2', 'q/1']), ['q/1', 'p/novo1', 'p/novo2', 'fora/1'], 'quem vinha antes trocou de modelo: depois do provedor dele, nunca no topo');
  assert.deepEqual(guardarAusentes(['p/novo', 'q/1'], ['p/velho', 'q/1'], ['p/novo', 'q/1']), ['p/novo', 'q/1'], 'modelo trocado de um provedor que está no ar é esquecido');
});
await test('só fica guardado o que saiu do lugar normal', () => {
  assert.deepEqual(enxugarOrdem(['alfa/a2', 'alfa/a1', 'beta/b1', 'gama/g1'], IDS), ['alfa/a2']);
  assert.deepEqual(enxugarOrdem(IDS, IDS), []);
  assert.deepEqual(enxugarOrdem(['alfa/a2', 'beta/b1', 'gama/g1', 'alfa/a1'], IDS), ['alfa/a2', 'beta/b1', 'gama/g1']);
  assert.deepEqual(enxugarOrdem(['alfa/a2', 'alfa/a1', 'fora/x', 'beta/b1', 'gama/g1'], IDS), ['alfa/a2', 'alfa/a1', 'fora/x'], 'quem está desligado não se perde');
  for (const ordem of [['gama/g1', 'beta/b1', 'alfa/a2', 'alfa/a1'], ['beta/b1', 'alfa/a1', 'gama/g1', 'alfa/a2']]) assert.deepEqual(ordenarIds(IDS, enxugarOrdem(ordem, IDS)), ordem);
});

console.log('\n── O roteador ──');
await test('tenta na ordem escolhida, modelo a modelo, e respeita o teto de tentativas', async () => {
  const { fetchImpl, chamadas } = rede({ 'alfa/a1': 'cheguei' });
  const r = createRouter({ providers: PROVEDORES(), fetchImpl, ordem: ['gama/g1', 'beta/b1', 'alfa/a1', 'alfa/a2'] });
  const out = await r.chat(pedido, { sensitive: true });
  assert.deepEqual(chamadas, ['gama/g1', 'beta/b1', 'alfa/a1']);
  assert.equal(out.x_gateway.attempts, 3);
  assert.equal(MAX_TENTATIVAS, 4);
});
await test('sem ordem, a sequência é exatamente a de antes', async () => {
  const { fetchImpl, chamadas } = rede({ gama: 'ok' });
  const r = createRouter({ providers: PROVEDORES(), fetchImpl });
  await r.chat(pedido);
  assert.deepEqual(chamadas, ['alfa/a1', 'beta/b1', 'gama/g1'], 'alfa caiu inteiro (503): o segundo modelo dele é pulado, como sempre');
  assert.deepEqual(r.status().fila, ['alfa/a1', 'alfa/a2', 'beta/b1', 'gama/g1', 'anon/x']);
  assert.deepEqual(r.status().providers.map((p) => p.id), ['alfa', 'beta', 'gama', 'anon']);
});
await test('PRIVACIDADE: pôr o anônimo em primeiro não manda conversa pessoal para ele', async () => {
  const { fetchImpl, chamadas } = rede({ anon: 'eu não devia ver isto', alfa: 'ok' });
  const r = createRouter({ providers: PROVEDORES(), fetchImpl, ordem: ['anon/x', 'alfa/a1'] });
  assert.equal((await r.chat(pedido, { sensitive: true })).x_gateway.provider, 'alfa');
  assert.ok(!chamadas.some((c) => c.startsWith('anon')));
  assert.equal((await r.chat(pedido, { sensitive: false })).x_gateway.provider, 'anon', 'o que não é pessoal segue a ordem');
});
await test('PRIVACIDADE: provedor sem conversa pessoal (semPrivado) em primeiro continua de fora', async () => {
  const { fetchImpl, chamadas } = rede({ nv: 'não', alfa: 'ok' });
  const r = createRouter({ providers: [prov('alfa', ['a1']), prov('nv', ['n1'], { semPrivado: true })], fetchImpl, ordem: ['nv/n1'] });
  await r.chat(pedido, { sensitive: true });
  assert.deepEqual(chamadas, ['alfa/a1']);
});
await test('reordenar com o roteador no ar: vale no pedido seguinte e não zera descanso nem contador; vazio volta ao normal', async () => {
  const { fetchImpl, chamadas } = rede({ beta: 'ok' });
  const r = createRouter({ providers: PROVEDORES(), fetchImpl });
  await r.chat(pedido);
  assert.ok(r.status().providers.find((p) => p.id === 'alfa').cooldownSeconds > 0, 'alfa está descansando');
  r.reordenar(['gama/g1', 'beta/b1']);
  assert.ok(r.status().providers.find((p) => p.id === 'alfa').cooldownSeconds > 0, 'continua descansando');
  assert.equal(r.status().totals.requests, 1);
  chamadas.length = 0;
  await r.chat(pedido);
  assert.deepEqual(chamadas, ['gama/g1', 'beta/b1']);
  assert.deepEqual(r.status().fila.slice(0, 2), ['gama/g1', 'beta/b1']);
  r.reordenar([]);
  assert.deepEqual(r.status().fila, ['alfa/a1', 'alfa/a2', 'beta/b1', 'gama/g1', 'anon/x']);
});
await test('"smart" e o provedor pelo nome seguem a mesma ordem', () => {
  const r = createRouter({ providers: PROVEDORES(), ordem: ['alfa/a2', 'beta/b1', 'alfa/a1'] });
  assert.deepEqual(r.resolve('smart').slice(0, 3).map((t) => t.id), ['alfa/a2', 'beta/b1', 'alfa/a1']);
  assert.deepEqual(r.resolve('alfa').map((t) => t.id), ['alfa/a2', 'alfa/a1']);
});

console.log('\n── Os ajustes salvos ──');
S.applyAiSettings();
const NORMAL = idsDe('conversa');
await test('sem nada salvo: a fila é a normal, nenhuma variável é criada e a do Desktop fica como o .env mandou', () => {
  assert.deepEqual(NORMAL.slice(0, 4), ['groq/openai/gpt-oss-120b', 'groq/openai/gpt-oss-20b', 'gemini/gemini-flash-lite-latest', 'gemini/gemini-flash-latest']);
  assert.equal(process.env.YUI_GATEWAY_ORDEM, undefined);
  assert.equal(process.env.YUI_DESKTOP_AGENTE_MODELO, 'omniroute/rapido, groq/openai/gpt-oss-120b ,auto,gemini/gemini-x,groq/openai/gpt-oss-20b,rapidinho', 'sem reescrever à toa');
  assert.ok(S.describeAi().filas.every((f) => f.personalizada === false));
  assert.deepEqual(S.describeAi().filas.map((f) => f.id), ['conversa', 'desktop', 'programadora']);
});
await test('a ordem salva vale no Gateway de verdade, sem reiniciar, e sobrevive a reler o arquivo', () => {
  const nova = [NORMAL[2], NORMAL[0], ...NORMAL.filter((_, i) => i !== 0 && i !== 2)];
  gw.resetGateway();
  assert.equal(gw.getGateway().status().fila[0], NORMAL[0]);
  assert.deepEqual(S.setOrdem('conversa', nova), { fila: 'conversa', personalizada: true });
  gw.reordenarGateway();
  assert.deepEqual(gw.getGateway().status().fila, nova, 'o roteador que já estava no ar');
  gw.resetGateway();
  assert.deepEqual(gw.getGateway().status().fila, nova, 'o roteador novo');
  delete process.env.YUI_GATEWAY_ORDEM;
  S.applyAiSettings();
  assert.deepEqual(idsDe('conversa'), nova, 'relido do arquivo, como na subida');
  assert.equal(filaDe('conversa').personalizada, true);
  assert.equal(filaDe('conversa').limite, MAX_TENTATIVAS);
});
await test('null volta à ordem normal e não deixa sobra no ambiente', () => {
  assert.deepEqual(S.setOrdem('conversa', null), { fila: 'conversa', personalizada: false });
  assert.deepEqual(idsDe('conversa'), NORMAL);
  assert.equal(process.env.YUI_GATEWAY_ORDEM, undefined);
  assert.deepEqual(JSON.parse(fs.readFileSync(ARQUIVO, 'utf8')).ordem, {});
});
await test('lista incompleta vai para a frente e o resto continua atrás; pedido ruim é recusado e não grava', () => {
  S.setOrdem('conversa', [NORMAL[3]]);
  assert.deepEqual(idsDe('conversa'), [NORMAL[3], ...NORMAL.filter((x) => x !== NORMAL[3])]);
  const antes = fs.readFileSync(ARQUIVO, 'utf8');
  for (const [fila, ordem, status] of [['outra', [NORMAL[0]], 404], ['constructor', [NORMAL[0]], 404], ['conversa', [], 400], ['conversa', 'groq', 400], ['conversa', [1], 400], ['conversa', [''], 400],
    ['conversa', [NORMAL[0], NORMAL[0]], 400], ['conversa', ['groq/modelo-que-nao-existe'], 409], ['conversa', undefined, 400], ['conversa', Array(MAX_ITENS_DA_ORDEM + 1).fill('x'), 400]]) {
    assert.equal(erroDe(() => S.setOrdem(fila, ordem))?.status, status, `${fila} ${JSON.stringify(ordem)?.slice(0, 40)}`);
  }
  assert.equal(fs.readFileSync(ARQUIVO, 'utf8'), antes);
  S.setOrdem('conversa', null);
});
await test('desligar e religar um provedor devolve o lugar dele, mesmo se a ordem mudou no meio', () => {
  const [g1, g2, m1, m2, ...resto] = NORMAL;
  S.setOrdem('conversa', [m1, g1, m2, g2, ...resto]);
  S.setEnabled('groq', false);
  assert.ok(!idsDe('conversa').includes(g1));
  S.setOrdem('conversa', [m2, m1, ...resto]);
  S.setEnabled('groq', true);
  assert.deepEqual(idsDe('conversa').slice(0, 4), [m2, m1, g1, g2], 'o que ele tinha posto num lugar volta logo depois de quem vinha antes');
  S.setOrdem('conversa', null);
});
await test('trocar o modelo de um provedor mantém o lugar na fila', () => {
  const [g1, g2, m1, m2, ...resto] = NORMAL;
  S.setOrdem('conversa', [m1, g1, m2, g2, ...resto]);
  process.env.GEMINI_MODEL = 'gemini-modelo-novo';
  try { assert.deepEqual(idsDe('conversa').slice(0, 2), ['gemini/gemini-modelo-novo', g1]); } finally { delete process.env.GEMINI_MODEL; }
  S.setOrdem('conversa', null);
});
await test('trocar o modelo, reordenar e trocar de novo: vale a última escolha, sem lugar fantasma', () => {
  const [g1, g2, m1, m2, ...resto] = NORMAL;
  S.setOrdem('conversa', [g2, g1, m1, m2, ...resto]);
  process.env.GEMINI_MODEL = 'gemini-v2';
  try {
    S.setOrdem('conversa', [g2, g1, m2, ...resto, 'gemini/gemini-v2']);
    assert.ok(!fs.readFileSync(ARQUIVO, 'utf8').includes(m1));
    process.env.GEMINI_MODEL = 'gemini-v3';
    assert.equal(idsDe('conversa').at(-1), 'gemini/gemini-v3');
  } finally { delete process.env.GEMINI_MODEL; }
  S.setOrdem('conversa', null);
});
await test('PRIVACIDADE: provedor novo entra no lugar normal, nunca atrás do anônimo que o dono não mexeu', () => {
  S.setOrdem('conversa', [NORMAL[1], NORMAL[0], ...NORMAL.slice(2)]);
  S.addKey('huggingface', 'hf_falsa_0123456789');
  S.addCustom({ id: 'novo', baseUrl: 'http://127.0.0.1:9/v1', models: ['m'], key: 'sk-falsa-0123456789' });
  const ids = idsDe('conversa');
  const onde = (p) => ids.findIndex((id) => id.startsWith(`${p}/`));
  assert.deepEqual(ids.slice(0, 2), [NORMAL[1], NORMAL[0]]);
  assert.ok(onde('gemini') < onde('novo') && onde('novo') < onde('huggingface') && onde('huggingface') < onde('nvidia'), ids.join(' '));
  assert.ok(ids.at(-1).startsWith('pollinations/'));
  S.removeCustom('novo');
  S.removeKey('huggingface', 0);
  S.setOrdem('conversa', null);
});
await test('arrastar tudo de volta à mão equivale à ordem normal (nada fica guardado)', () => {
  S.setOrdem('conversa', [NORMAL[1], NORMAL[0], ...NORMAL.slice(2)]);
  assert.deepEqual(S.setOrdem('conversa', NORMAL), { fila: 'conversa', personalizada: false });
  assert.deepEqual(JSON.parse(fs.readFileSync(ARQUIVO, 'utf8')).ordem, {});
});
await test('o roteador criado com uma cópia do ambiente também recebe a ordem nova', () => {
  gw.resetGateway();
  assert.equal(gw.getGateway({ ...process.env }).status().fila[0], NORMAL[0]);
  S.setOrdem('conversa', [NORMAL[2], ...NORMAL.filter((x) => x !== NORMAL[2])]);
  gw.reordenarGateway();
  assert.equal(gw.getGateway().status().fila[0], NORMAL[2]);
  // e o Diagnóstico do app diz a verdade sobre quem responderia agora
  assert.equal(montarDiagnostico({ fontes: { gateway: { status: gw.getGateway().status() } } }).ia.provedorAtual, 'gemini');
  S.setOrdem('conversa', null);
  gw.reordenarGateway();
  assert.equal(montarDiagnostico({ fontes: { gateway: { status: gw.getGateway().status() } } }).ia.provedorAtual, 'groq');
});
await test('provedor próprio: novo entra no lugar normal; "primeiro" e "ordem normal" também valem com a ordem escolhida; remover limpa', () => {
  S.setOrdem('conversa', [NORMAL[2], ...NORMAL.filter((x) => x !== NORMAL[2])]);
  S.addCustom({ id: 'meu', baseUrl: 'http://127.0.0.1:9/v1', models: ['m1', 'm2'], key: 'sk-falsa-0123456789' });
  const semOrdem = idsDe('conversa').filter((id) => id !== NORMAL[2]);
  assert.deepEqual(semOrdem.slice(3, 5), ['meu/m1', 'meu/m2'], 'depois do Gemini e antes da NVIDIA, como sempre');
  S.setCustomOptions('meu', { first: true });
  assert.deepEqual(idsDe('conversa').slice(0, 3), ['meu/m1', 'meu/m2', NORMAL[2]]);
  S.setCustomOptions('meu', { models: 'm3' });
  assert.equal(idsDe('conversa')[0], 'meu/m3', 'o modelo novo fica no lugar do antigo');
  S.setCustomOptions('meu', { first: false });
  assert.deepEqual(idsDe('conversa').filter((id) => id !== NORMAL[2])[3], 'meu/m3', 'de volta ao lugar normal');
  S.addCustom({ id: 'outro-meu', baseUrl: 'http://127.0.0.1:9/v1', models: ['z'], key: 'sk-falsa-0123456789', first: true });
  assert.equal(idsDe('conversa')[0], 'outro-meu/z');
  S.removeCustom('outro-meu');
  S.removeCustom('meu');
  assert.ok(!fs.readFileSync(ARQUIVO, 'utf8').includes('meu/'));
  S.setOrdem('conversa', null);
});
await test('chat do Desktop: a mesma lista em outra ordem, lida pelo modo agente na hora; item fora do limite pode subir', () => {
  assert.equal(S.LIMITE_DA_LISTA, modelosDoAgente({ YUI_DESKTOP_AGENTE_MODELO: 'a,b,c,d,e,f' }).length, 'o limite da tela é o do modo agente');
  const lista = idsDe('desktop');
  assert.equal(lista.length, 6);
  S.setOrdem('desktop', [lista[4], lista[0], lista[2], lista[1], lista[3]]);
  assert.deepEqual(modelosDoAgente(process.env), ['groq/openai/gpt-oss-20b', 'omniroute/rapido', 'auto', 'groq/openai/gpt-oss-120b']);
  assert.equal(erroDe(() => S.setOrdem('desktop', ['gemini/que-nao-esta-na-lista']))?.status, 409, 'não dá para incluir modelo por aqui');
  S.setOrdem('desktop', null);
  assert.deepEqual(modelosDoAgente(process.env)[0], 'omniroute/rapido');
});
await test('Programadora: sem lista própria a fila vem vazia (ela usa a do Desktop) e não há o que ordenar', () => {
  assert.deepEqual(filaDe('programadora').itens, []);
  assert.equal(erroDe(() => S.setOrdem('programadora', ['auto']))?.status, 409);
  assert.equal(process.env.YUI_DESKTOP_SUBAGENTE_MODELO, undefined);
});
await test('a tela sabe quem está ativo e quem pode receber conversa pessoal', () => {
  const d = Object.fromEntries(filaDe('desktop').itens.map((i) => [i.id, i]));
  assert.deepEqual([d['omniroute/rapido'].ativo, d['omniroute/rapido'].privado], [false, null], 'provedor que não está cadastrado');
  assert.deepEqual([d.auto.ativo, d.auto.privado, d.auto.modelo], [true, true, 'auto']);
  assert.deepEqual([d['groq/openai/gpt-oss-120b'].rotulo, d['groq/openai/gpt-oss-120b'].modelo, d['groq/openai/gpt-oss-120b'].privado], ['Groq', 'openai/gpt-oss-120b', true]);
  const c = filaDe('conversa').itens;
  assert.equal(c.find((i) => i.provedor === 'pollinations').privado, false);
  assert.ok(c.filter((i) => i.provedor === 'nvidia').every((i) => i.privado === false));
  assert.ok(!JSON.stringify(S.describeAi()).includes('falsa_0123456789'), 'nenhuma chave na resposta');
});
await test('um combo do Gateway na lista do Desktop aparece ativo, com a privacidade dos modelos dele', () => {
  const combo = () => { const d = filaDe('desktop').itens.at(-1); return [d.id, d.rotulo, d.ativo, d.privado]; };
  try {
    process.env.YUI_GATEWAY_COMBOS = JSON.stringify({ rapidinho: ['groq/openai/gpt-oss-20b', 'pollinations'], auto: ['pollinations'] });
    assert.deepEqual(combo(), ['rapidinho', 'Combo', true, true]);
    assert.equal(filaDe('desktop').itens.find((i) => i.id === 'auto').privado, true, 'um combo chamado auto não vale no roteador, nem aqui');
    process.env.YUI_GATEWAY_COMBOS = JSON.stringify({ rapidinho: ['pollinations/openai'] });
    assert.deepEqual(combo(), ['rapidinho', 'Combo', true, false]);
    process.env.YUI_GATEWAY_COMBOS = JSON.stringify({ rapidinho: ['rapidinho'] });
    assert.deepEqual(combo(), ['rapidinho', 'Combo', false, false], 'um combo que cita a si mesmo não trava a tela');
  } finally { delete process.env.YUI_GATEWAY_COMBOS; }
});
await test('arquivo mexido à mão com ordem estragada não derruba as chaves nem a fila', () => {
  const bom = fs.readFileSync(ARQUIVO, 'utf8');
  for (const ordem of ['texto', 5, null, [], { conversa: 'groq', desktop: { a: 1 }, outra: ['x'] }, { conversa: [null, {}, ' '] }]) {
    fs.writeFileSync(ARQUIVO, JSON.stringify({ version: 1, keys: { gemini: ['chave_do_painel_0123456789'] }, ordem }));
    S.applyAiSettings();
    assert.ok(loadProviders(process.env).providers.find((p) => p.id === 'gemini').keys.includes('chave_do_painel_0123456789'), JSON.stringify(ordem));
    assert.deepEqual([...idsDe('conversa')].sort(), [...NORMAL].sort());
  }
  fs.writeFileSync(ARQUIVO, bom);
  S.applyAiSettings();
});

console.log('\n── Os caminhos até o app ──');
await test('a porta do Desktop deixa passar só o PUT, e o bot é avisado', () => {
  assert.deepEqual(resolverRotaDoPainel('PUT', '/v1/desktop/painel/admin/ai/ordem').caminho, '/v1/admin/ai/ordem');
  for (const m of ['GET', 'POST', 'DELETE']) assert.equal(resolverRotaDoPainel(m, '/v1/desktop/painel/admin/ai/ordem').ok, false);
  assert.ok(AI_SETTINGS_METHODS.includes('aiOrdem'));
});

fs.rmSync(pasta, { recursive: true, force: true });
console.log(`\n${passed} testes passaram.`);
process.exit(0);
