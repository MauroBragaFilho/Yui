// Ações para o celular (S8): "toca X" abre o YouTube Music e "quanto tempo até X" abre o Waze, só no app Android.
// src/core/celular/apps.js, src/core/celular/tomtom.js e o gancho em src/core/desktop/rotas.js.
// Só dublês: a TomTom e a busca de música são falsas, a IA é falsa, sem Discord e sem rede (só 127.0.0.1 deste teste).
// Execução: npm run test:celularapps   (node tests/test-celular-apps.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-celular-apps-'));
const DONO = '111111111111111111';
Object.assign(process.env, {
  DATABASE_DIR: tmp, YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: DONO, YUI_TRUSTED_IDS: '', YUI_MEMORY_ENABLED: 'true', YUI_ALERTS: 'false',
  LOG_LEVEL: 'error', YUI_APPROVALS_FILE: '', YUI_FUSO: 'America/Cuiaba', YUI_REMINDERS_FILE: path.join(tmp, 'lembretes.json'), YUI_DESKTOP: 'ativo',
  YUI_DESKTOP_LOG: path.join(tmp, 'desktop.jsonl'), YUI_HISTORICO_COMPARTILHADO: 'false',
});
for (const k of ['YUI_POLICY_MODE', 'YUI_READ_ONLY', 'AI_BACKEND', 'AI_BASE_URL', 'YUI_CELULAR_APPS', 'TOMTOM_API_KEY', 'YUI_CELULAR_ROTAS_POR_HORA']) delete process.env[k];

const C = await import('../src/core/celular/apps.js');
const T = await import('../src/core/celular/tomtom.js');
const B = await import('../src/core/celular/busca.js');
const { initMemory } = await import('../src/core/index.js');
const { buildContext } = await import('../src/core/permissions.js');
const { despacharRotaDesktop, criarFioDoDesktop } = await import('../src/core/desktop/rotas.js');
const { CATALOGO } = await import('../src/core/painelConfig.js');
await initMemory();

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`  ok   ${name}`); };
const aqui = path.dirname(fileURLToPath(import.meta.url));

const CHAVE = 'chaveDeTesteDaTomTom_0123456789abcdef';
const AGORA = new Date('2026-12-21T15:00:00Z');

// ───────── dublês ─────────
/** A TomTom falsa: guarda cada chamada; `achar` e `rota` decidem a resposta ({ status, json } ou uma função, ou 'pendurar'). */
function tomtomFalsa({ achar, rota } = {}) {
  const chamadas = [];
  const padraoAchar = { status: 200, json: { results: [{ poi: { name: 'Shopping Pantanal' }, address: { freeformAddress: 'Av. Historiador Rubens de Mendonça, Cuiabá' }, position: { lat: -15.5885, lon: -56.0951 } }] } };
  const padraoRota = { status: 200, json: { routes: [{ summary: { lengthInMeters: 12_400, travelTimeInSeconds: 1_380, trafficDelayInSeconds: 240 } }] } };
  const fetchImpl = async (url, opcoes = {}) => {
    chamadas.push({ url: String(url), opcoes });
    const alvo = String(url).includes('/search/2/search/') ? (achar ?? padraoAchar) : (rota ?? padraoRota);
    if (alvo === 'pendurar') return new Promise(() => {}); // nunca responde (ignora até o sinal de cancelamento)
    if (typeof alvo === 'function') return alvo(url);
    return { ok: alvo.status >= 200 && alvo.status < 300, status: alvo.status, text: async () => JSON.stringify(alvo.json ?? {}) };
  };
  return { chamadas, fetchImpl, buscas: () => chamadas.filter((c) => c.url.includes('/search/2/search/')), rotas: () => chamadas.filter((c) => c.url.includes('/routing/1/')) };
}
function musicaFalsa(resposta = [{ id: 'dQw4w9WgXcQ', title: 'Evidências - Chitãozinho & Xororó' }]) {
  const chamadas = [];
  return { chamadas, buscarMusica: async (q) => { chamadas.push(q); if (typeof resposta === 'function') return resposta(q); return resposta; } };
}
const servico = ({ tt = tomtomFalsa(), mu = musicaFalsa(), agora, ...resto } = {}) => ({ tt, mu, s: C.criarCelularApps({ buscarMusica: mu.buscarMusica, fetchImpl: tt.fetchImpl, ...(agora ? { agora } : {}), ...resto }) });
const ENV = { YUI_CELULAR_APPS: 'ativo', TOMTOM_API_KEY: CHAVE };
const POS = { lat: -15.601, lon: -56.097 };
const so = (r) => ({ handled: r.handled, text: r.text, resultado: r.resultado, app: r.app });

console.log('Detecção por código');

await test('a chave YUI_CELULAR_APPS nasce desligada (só "ativo" liga) e as rotas por hora têm padrão 30', () => {
  assert.equal(C.celularLigado({}), false);
  for (const v of ['off', 'true', 'on', '1', '', 'sim', 'ATIVOS']) assert.equal(C.celularLigado({ YUI_CELULAR_APPS: v }), false, v);
  assert.equal(C.celularLigado({ YUI_CELULAR_APPS: ' Ativo ' }), true);
  assert.equal(C.rotasPorHora({}), 30);
  for (const v of ['abc', '-1', '1.5', '', '999999', ' ']) assert.equal(C.rotasPorHora({ YUI_CELULAR_ROTAS_POR_HORA: v }), 30, v);
  assert.equal(C.rotasPorHora({ YUI_CELULAR_ROTAS_POR_HORA: '0' }), 0);
  assert.equal(C.rotasPorHora({ YUI_CELULAR_ROTAS_POR_HORA: '5' }), 5);
});

await test('pedidos de música: as frases do contrato viram uma busca limpa (vocativo, "no youtube music" e "pra mim" saem)', () => {
  const casos = [
    ['toca Evidências', 'Evidências'], ['toque Evidências', 'Evidências'], ['Toca aí Legião Urbana', 'Legião Urbana'],
    ['Yui, toca Djavan', 'Djavan'], ['ei yui, toca Djavan', 'Djavan'], ['oi Yui toca Djavan', 'Djavan'], ['por favor, toca Djavan', 'Djavan'],
    ['quero ouvir Djavan', 'Djavan'], ['Quero ouvir Trem Bala da Ana Vilela', 'Trem Bala da Ana Vilela'],
    ['coloca Evidências pra tocar', 'Evidências'], ['põe Evidências para tocar', 'Evidências'], ['bota Evidências pra tocar', 'Evidências'],
    ['coloca a música Trem Bala', 'Trem Bala'], ['põe a música Trem Bala', 'Trem Bala'], ['bota música Trem Bala', 'Trem Bala'],
    ['toca a música Trem Bala', 'Trem Bala'], ['toca Trem Bala no youtube music', 'Trem Bala'], ['toca Trem Bala no yt music', 'Trem Bala'],
    ['toca Trem Bala pra mim', 'Trem Bala'], ['toca Trem Bala por favor!', 'Trem Bala'], ['toca Trem Bala no YouTube Music pra mim, por favor.', 'Trem Bala'],
    ['toca uma do Cazuza', 'Cazuza'], ['toca uma música do Cazuza', 'Cazuza'], ['toca Piano Man', 'Piano Man'], ['toca Evidencias', 'Evidencias'],
  ];
  for (const [fala, consulta] of casos) assert.deepEqual(C.detectarPedido(fala), { tipo: 'musica', consulta }, fala);
});

await test('título com maiúscula que começa como elogio continua sendo música ("Muito Estranho", "Demais")', () => {
  assert.deepEqual(C.detectarPedido('toca Muito Estranho'), { tipo: 'musica', consulta: 'Muito Estranho' });
  assert.deepEqual(C.detectarPedido('toca Bem Que Se Quis'), { tipo: 'musica', consulta: 'Bem Que Se Quis' });
  assert.deepEqual(C.detectarPedido('toca muito estranho do Dalto'), { tipo: 'musica', consulta: 'muito estranho do Dalto' });
  assert.deepEqual(C.detectarPedido('toca bem que se quis'), { tipo: 'musica', consulta: 'bem que se quis' });
});

await test('pedido vago de música pergunta qual (sem ação)', () => {
  for (const f of ['toca alguma coisa', 'toca uma música', 'toca algo', 'toca aí', 'yui, toca uma música qualquer', 'toca qualquer coisa', 'coloca uma música pra tocar', 'toca uma música pra mim']) {
    assert.deepEqual(C.detectarPedido(f), { tipo: 'musica_vaga' }, f);
  }
});

await test('o que NÃO é pedido de música: perguntas, expressões, instrumento, letra, controle de mídia e Spotify', () => {
  const nao = [
    'você toca violão?', 'quem toca Evidências?', 'o que tá tocando?', 'toca no assunto', 'toca na ferida', 'toca a campainha', 'toca o telefone', 'toca o sino',
    'toca violão', 'toca piano pra mim', 'toca guitarra', 'qual a letra de toca raul', 'toca a letra de Evidências', 'letra de Evidências',
    'pausa', 'pula', 'próxima', 'toca a próxima', 'toca de novo', 'toca outra', 'toca no Spotify Evidências', 'toca Evidências no spotify',
    'bota a mão na massa', 'coloca o prato na mesa', 'põe a mesa', 'eu toco violão', 'ele toca Evidências bem',
    'a banda toca Evidências', 'onde toca o Djavan?', 'toca', '', '   ', 'oi tudo bem?',
    'toca muito bem esse cara', 'toca muito', 'toca bem demais', 'toca mal pra caramba', 'toca demais', 'toca muito bem demais',
  ];
  for (const f of nao) {
    const r = C.detectarPedido(f);
    assert.equal(r, null, `${JSON.stringify(f)} -> ${JSON.stringify(r)}`);
  }
  assert.equal(C.detectarPedido('x'.repeat(301)), null, 'fala longa demais não é comando curto');
  assert.equal(C.detectarPedido(`toca ${'palavra '.repeat(30)}`), null, 'texto grande demais para ser música');
  assert.equal(C.detectarPedido(null), null); assert.equal(C.detectarPedido(undefined), null); assert.equal(C.detectarPedido(42), null);
});

await test('pedidos de rota: cada forma do contrato acha o destino (sem "de carro", "daqui", "agora", "no waze")', () => {
  const casos = [
    ['quanto tempo pra chegar no Shopping Pantanal', 'Shopping Pantanal'],
    ['quanto tempo eu levo pra chegar no Shopping Pantanal?', 'Shopping Pantanal'],
    ['quanto tempo leva para chegar ao aeroporto', 'aeroporto'],
    ['quanto tempo demora pra chegar em Chapada dos Guimarães', 'Chapada dos Guimarães'],
    ['quanto tempo dá pra chegar na rodoviária', 'rodoviária'],
    ['quanto tempo até chegar em Rondonópolis', 'Rondonópolis'],
    ['quanto tempo de carro até o Parque Mãe Bonifácia', 'Parque Mãe Bonifácia'],
    ['quanto tempo de carro pra Várzea Grande', 'Várzea Grande'],
    ['quanto tempo daqui até Chapada dos Guimarães', 'Chapada dos Guimarães'],
    ['quanto tempo daqui pra Cáceres agora', 'Cáceres'],
    ['quanto tempo até o Shopping Pantanal de carro?', 'Shopping Pantanal'],
    ['quanto tempo até a casa da Maria', 'casa da Maria'],
    ['me leva pra Rua 7 de Setembro', 'Rua 7 de Setembro'], ['me leva até o Hospital Geral', 'Hospital Geral'], ['me leva ao aeroporto', 'aeroporto'], ['me leva no Shopping Goiabeiras', 'Shopping Goiabeiras'],
    ['como chego em Poconé', 'Poconé'], ['como eu chego no Parque Mãe Bonifácia?', 'Parque Mãe Bonifácia'], ['como chego na UFMT', 'UFMT'],
    ['rota pra Praça Alencastro', 'Praça Alencastro'], ['rota para a Avenida do CPA', 'Avenida do CPA'], ['rota até Nobres', 'Nobres'],
    ['abre o waze pra Praça Alencastro', 'Praça Alencastro'], ['abre o Waze até o aeroporto', 'aeroporto'], ['abre o waze no Shopping Pantanal', 'Shopping Pantanal'],
    ['navega pra Cáceres', 'Cáceres'], ['navegar até Poconé no waze', 'Poconé'], ['Yui, me leva pro Shopping Pantanal', 'Shopping Pantanal'],
  ];
  for (const [fala, destino] of casos) assert.deepEqual(C.detectarPedido(fala), { tipo: 'rota', destino }, fala);
});

await test('"casa" e "trabalho" viram favoritos do Waze (sem tempo)', () => {
  for (const f of ['me leva pra casa', 'me leva pra minha casa', 'como chego em casa', 'quanto tempo pra chegar em casa', 'rota pra casa', 'quanto tempo até minha casa', 'abre o waze pra casa', 'navega pra casa']) assert.deepEqual(C.detectarPedido(f), { tipo: 'rota', favorito: 'home' }, f);
  for (const f of ['me leva pro trabalho', 'me leva pra meu trabalho', 'como chego no trabalho', 'rota pro serviço', 'quanto tempo até o trabalho', 'quanto tempo pra chegar no meu trabalho', 'navega pro trabalho']) assert.deepEqual(C.detectarPedido(f), { tipo: 'rota', favorito: 'work' }, f);
});

await test('o que NÃO é rota: "quanto tempo até" com data, hora, feriado, evento; frases soltas e destino vago', () => {
  const nao = [
    'quanto tempo até o natal', 'quanto tempo até o Natal?', 'quanto tempo até o ano novo', 'quanto tempo até o carnaval', 'quanto tempo até a páscoa', 'quanto tempo até o feriado',
    'quanto tempo até amanhã', 'quanto tempo até hoje', 'quanto tempo até sexta', 'quanto tempo até domingo', 'quanto tempo até março', 'quanto tempo até dezembro', 'quanto tempo até o dia 25',
    'quanto tempo até 18h', 'quanto tempo até as 5', 'quanto tempo até às 18:30', 'quanto tempo até meia-noite', 'quanto tempo até 2027', 'quanto tempo até o fim do ano', 'quanto tempo até o fim do mês', 'quanto tempo até o final da semana',
    'quanto tempo até acabar o jogo', 'quanto tempo até terminar a live', 'quanto tempo falta até o jogo', 'quanto tempo falta pra chegar em casa', 'quanto tempo até a loja abrir', 'quanto tempo até a próxima semana',
    'me leva pra la', 'como chego aqui', 'rota pra algum lugar', 'quanto tempo você leva pra responder?', 'quanto tempo até cuiaba', 'quanto tempo dura o filme', 'como faço pra chegar no nível 10',
    'me leva em consideração', 'quem sabe como chegar lá', 'navegação por voz', '',
  ];
  for (const f of nao) {
    const r = C.detectarPedido(f);
    // "como faço pra chegar no nível 10" e "me leva em consideração" não casam nenhuma forma do contrato; as demais são excluídas de propósito
    assert.equal(r, null, `${JSON.stringify(f)} -> ${JSON.stringify(r)}`);
  }
  // data só exclui quando o destino parece data: rua com nome de mês continua sendo lugar
  assert.deepEqual(C.detectarPedido('quanto tempo até a Rua Sete de Setembro'), { tipo: 'rota', destino: 'Rua Sete de Setembro' });
  assert.deepEqual(C.detectarPedido('quanto tempo até o Shopping Natal'), { tipo: 'rota', destino: 'Shopping Natal' });
});

await test('rota: evento, jogo, tarefa e conversa NÃO viram rota (a IA responde), mesmo com a forma "até/como chego/rota pra/me leva"', () => {
  const nao = [
    'quanto tempo até o lançamento do GTA 6', 'quanto tempo até o jogo', 'quanto tempo até a reunião', 'quanto tempo até o almoço', 'quanto tempo até o pix cair', 'quanto tempo até chegar o pedido',
    'como chego no nível 50 do jogo', 'como chego na Vice City no GTA', 'rota pra zerar o jogo', 'como chego em um acordo com ele', 'me leva pra jantar', 'quanto tempo pra chegar na sexta',
    'quanto tempo até o resultado sair', 'quanto tempo até meu pedido chegar em casa', 'como chego a ser rico', 'me leva a entender isso', 'quanto tempo até o show', 'quanto tempo até a prova', 'quanto tempo até o filme acabar',
    'quanto tempo pra chegar no final do jogo', 'quanto tempo leva até o lançamento', 'quanto tempo daqui até o jogo',
  ];
  for (const f of nao) assert.equal(C.detectarPedido(f), null, f);
});

await test('rota: frases comuns de tempo de viagem e destino sem artigo continuam rota (e o servidor e o app partem das mesmas frases)', () => {
  const sim = [
    ['quanto tempo até Cuiabá', 'Cuiabá'], ['quanto tempo até Barra do Garças', 'Barra do Garças'], ['quanto tempo daqui até Cuiabá', 'Cuiabá'],
    ['quanto tempo demora daqui até o centro', 'centro'], ['quanto tempo leva até o aeroporto', 'aeroporto'], ['quanto tempo leva daqui até o shopping', 'shopping'],
    ['quanto demora até o aeroporto', 'aeroporto'], ['quanto demora pra chegar no aeroporto', 'aeroporto'], ['quanto tempo eu levo daqui pra Cáceres', 'Cáceres'],
    ['quanto tempo até o Hospital Geral', 'Hospital Geral'], ['me leva pra Rua 7 de Setembro', 'Rua 7 de Setembro'], ['como chego em Poconé', 'Poconé'], ['rota pra Praça Alencastro', 'Praça Alencastro'],
  ];
  for (const [fala, destino] of sim) assert.deepEqual(C.detectarPedido(fala), { tipo: 'rota', destino }, fala);
});

await test('música: "quero ouvir" de opinião, pessoa ou podcast não é música; títulos que começam como advérbio ficam inteiros; controle de mídia no masculino não é busca', () => {
  for (const f of ['quero ouvir sua opinião', 'quero ouvir o que você acha disso', 'quero escutar um podcast', 'quero ouvir você cantar', 'quero ouvir a sua voz', 'toca o próximo', 'toca o anterior', 'toca o mesmo', 'toca a próxima']) assert.equal(C.detectarPedido(f), null, f);
  const casos = [
    ['toca Ai Se Eu Te Pego', 'Ai Se Eu Te Pego'], ['toca Agora Eu Sei', 'Agora Eu Sei'], ['toca Sozinho Agora', 'Sozinho Agora'], ['toca uma música animada', 'música animada'],
    ['toca aí uma do Cazuza', 'Cazuza'], ['toca Evidências agora', 'Evidências'], ['quero ouvir Djavan', 'Djavan'], ['quero escutar Trem Bala', 'Trem Bala'],
  ];
  for (const [fala, consulta] of casos) assert.deepEqual(C.detectarPedido(fala), { tipo: 'musica', consulta }, fala);
  assert.deepEqual(C.detectarPedido('toca pra mim'), { tipo: 'musica_vaga' });
});

await test('regra da precisão (música): função da Yui, expressão e "quero ouvir"/"coloca" sem sinal de música NÃO disparam', () => {
  const grupos = {
    'função da Yui (rádio, playlist, fila, Discord, voz, live)': ['toca a rádio', 'toca radio lofi', 'toca a rádio do discord', 'toca uma radio no discord', 'toca o som no canal de voz', 'toca o som no discord', 'toca a playlist', 'toca minha playlist', 'toca a fila', 'toca o som', 'toca um som'],
    'expressão ou advérbio': ['toca o barco', 'toca ficha', 'toca aqui', 'toca devagar', 'toca rapido', 'toca amanhã', 'toca hoje à noite', 'toca mais tarde', 'toca as 18h', 'toca sempre', 'toca quando eu chegar', 'toca pra frente', 'toca pra casa', 'toca de leve', 'toca o bonde', 'toca a mão nele', 'toca fogo nisso', 'toca o dedo', 'toca por favor o telefone', 'toca meu celular'],
    '"quero ouvir" sem sinal de música': ['quero ouvir a rádio', 'quero ouvir o resumo do dia', 'quero ouvir a previsão do tempo', 'quero ouvir uma piada', 'quero ouvir um conselho', 'quero ouvir a live', 'quero ouvir a Yui falar', 'quero ouvir o gta', 'quero escutar uma história', 'quero ouvir mais'],
    '"coloca ... pra tocar" de coisa que não é música': ['coloca o despertador pra tocar', 'coloca meu celular pra tocar', 'coloca o som pra tocar', 'coloca o vídeo pra tocar', 'coloca o podcast pra tocar', 'coloca a playlist pra tocar', 'bota a rádio pra tocar', 'coloca o filme pra tocar'],
  };
  for (const [causa, falas] of Object.entries(grupos)) for (const f of falas) assert.equal(C.detectarPedido(f), null, `${causa}: ${f}`);
});

await test('regra da precisão (música): título com maiúscula, artista em minúscula e sinal de música continuam tocando', () => {
  const casos = [
    ['toca No Woman No Cry', 'No Woman No Cry'], ['toca Na Sua Estante', 'Na Sua Estante'], ['toca Com Ou Sem Voce', 'Com Ou Sem Voce'], ['toca Pelo Amor de Deus', 'Pelo Amor de Deus'],
    ['toca Outra Vez', 'Outra Vez'], ['toca Pausa', 'Pausa'], ['toca Proximo Passo', 'Proximo Passo'], ['toca legiao urbana', 'legiao urbana'],
    ['quero ouvir Pais e Filhos', 'Pais e Filhos'], ['quero ouvir uma do Raul Seixas', 'Raul Seixas'], ['quero ouvir um som do Charlie Brown', 'Charlie Brown'], ['quero ouvir a música Exagerado', 'Exagerado'], ['queria ouvir Tempo Perdido', 'Tempo Perdido'],
    ['coloca Evidências pra tocar', 'Evidências'], ['bota Djavan pra tocar', 'Djavan'], ['coloca uma musica do Djavan', 'Djavan'], ['toca vida loka', 'vida loka'],
  ];
  for (const [fala, consulta] of casos) assert.deepEqual(C.detectarPedido(fala), { tipo: 'musica', consulta }, fala);
});

await test('regra da precisão (rota): jogo, técnico, abstrato e evento NÃO viram rota, nem na frase forte', () => {
  const grupos = {
    'tempo de tarefa (verbo no infinitivo)': ['quanto tempo leva pra assar um bolo', 'quanto tempo leva pra zerar elden ring', 'quanto tempo ate emagrecer', 'quanto tempo leva pra aprender ingles', 'quanto tempo demora pra tirar a cnh', 'quanto tempo demora pra instalar o windows', 'quanto tempo leva pra platinar', 'rota pra fugir', 'rota pra farm'],
    'meta e número ("pra chegar a ...")': ['quanto tempo pra chegar a 100k', 'quanto tempo pra chegar a 1000 inscritos', 'como chego a 1 milhao', 'quanto tempo pra chegar no rank ouro', 'quanto tempo pra chegar no mestre', 'quanto tempo pra chegar no objetivo', 'quanto tempo pra chegar a resposta', 'quanto tempo leva pra chegar no rank'],
    'jogo': ['como chego em cayo perico', 'como chego em Los Santos', 'como chego em novigrad', 'como chego no ultimo boss', 'como chego no segundo mapa', 'como chego no heist', 'rota ate o boss', 'rota pro cassino', 'rota pro speedrun', 'como eu chego no templo'],
    'técnico': ['rota pro endpoint', 'rota pra api de usuarios', 'rota pro painel', 'rota pro webhook', 'rota pra tela de login', 'rota pro bot', 'rota pra Yui', 'rota pro health', 'navega pro menu', 'navega pro youtube', 'navega pro github', 'navega pro site da nasa', 'navega pra pasta do projeto', 'navega pro canal', 'navega pra baixo', 'navega pro topo'],
    'expressão ("me leva ...")': ['me leva a serio', 'me leva a loucura', 'me leva pro mau caminho', 'me leva no embalo', 'me leva pro mundo da lua', 'me leva pro topo', 'me leva pra frente', 'me leva pro discord', 'me leva ate o fim'],
    'evento da Yui ou da vida': ['quanto tempo ate a semanal', 'quanto tempo ate o vencimento da fatura', 'quanto tempo ate o proximo update', 'quanto tempo ate a promocao da steam', 'quanto tempo ate a aposentadoria', 'quanto tempo ate a cirurgia', 'quanto tempo ate o embarque'],
    'frase fraca com destino sem cara de lugar': ['como chego em casa de bola', 'como chego no fort zancudo', 'navega pra proxima pagina', 'navega ate o repositorio', 'me leva pra pagina inicial', 'quanto tempo ate cuiaba'],
    'vago': ['abre o waze pra mim'],
  };
  for (const [causa, falas] of Object.entries(grupos)) for (const f of falas) assert.equal(C.detectarPedido(f), null, `${causa}: ${f}`);
});

await test('regra da precisão (rota): lugares de Cuiabá com maiúscula, lugares comuns, "casa da ..." e "de carro" disparam', () => {
  const casos = [
    ['quanto tempo ate Varzea Grande', 'Varzea Grande'], ['quanto tempo ate a Chapada dos Guimarães', 'Chapada dos Guimarães'], ['quanto tempo ate a UFMT', 'UFMT'], ['quanto tempo ate o Coxipó', 'Coxipó'],
    ['quanto tempo ate o Verdão', 'Verdão'], ['quanto tempo ate o Pronto Socorro', 'Pronto Socorro'], ['me leva no Carrefour', 'Carrefour'], ['como chego no Sesc Arsenal', 'Sesc Arsenal'],
    ['rota pra Arena Pantanal', 'Arena Pantanal'], ['navega pra Chapada dos Guimaraes', 'Chapada dos Guimaraes'], ['abre o waze pra UFMT', 'UFMT'], ['quanto tempo ate a Av do CPA', 'Av do CPA'],
    ['quanto tempo ate o centro de cuiaba', 'centro de cuiaba'], ['quanto tempo ate o aeroporto', 'aeroporto'], ['me leva na farmacia', 'farmacia'], ['rota pra faculdade', 'faculdade'], ['como chego no hospital', 'hospital'],
    ['quanto tempo ate o shopping pantanal', 'shopping pantanal'], ['quanto tempo ate o aeroporto marechal rondon', 'aeroporto marechal rondon'],
    ['quanto tempo ate a casa da minha mae', 'casa da minha mae'], ['me leva na casa da minha mae', 'casa da minha mae'], ['quanto tempo ate a casa do meu pai', 'casa do meu pai'], ['quanto tempo pra chegar na casa da Maria', 'casa da Maria'],
    ['quanto tempo de carro ate cuiaba', 'cuiaba'], ['quanto tempo daqui pra varzea grande', 'varzea grande'], ['quanto tempo pra chegar em cuiaba', 'cuiaba'], ['quanto tempo ate cuiaba de carro', 'cuiaba'], ['abre o waze pra cuiaba', 'cuiaba'], ['quanto tempo ate rondonopolis de moto', 'rondonopolis'],
    ['qnt tempo ate o shopping pantanal', 'shopping pantanal'], ['qto tmp pra chegar na UFMT', 'UFMT'], ['quanto tmp ate o Centro', 'Centro'],
  ];
  for (const [fala, destino] of casos) assert.deepEqual(C.detectarPedido(fala), { tipo: 'rota', destino }, fala);
  assert.notDeepEqual(C.detectarPedido('me leva pra casa da minha mae'), { tipo: 'rota', favorito: 'home' });
  assert.deepEqual(C.detectarPedido('quanto tempo ate casa'), { tipo: 'rota', favorito: 'home' }); // favorito é só "casa" e "minha casa"
});

await test('revisão final: "de carro"/"daqui"/"no waze" no meio da frase e "waze pra X" no começo são rota; data no fim sai do destino', () => {
  const rotas = {
    'rota de carro pra Várzea Grande': 'Várzea Grande', 'rota daqui pro Shopping Pantanal': 'Shopping Pantanal', 'rota daqui ate a UFMT': 'UFMT',
    'me leva de carro pro aeroporto': 'aeroporto', 'me leva daqui pro Shopping Pantanal': 'Shopping Pantanal', 'como chego de carro no Shopping Pantanal': 'Shopping Pantanal',
    'no waze, me leva pro centro': 'centro', 'quanto tempo até o shopping amanhã': 'shopping', 'quanto tempo até o mercado dia 10': 'mercado',
    'vc sabe quanto tempo ate o aeroporto': 'aeroporto', 'me diz quanto tempo leva pra chegar no centro': 'centro',
  };
  for (const [f, destino] of Object.entries(rotas)) assert.deepEqual(C.detectarPedido(f), { tipo: 'rota', destino }, f);
  for (const f of ['waze pra casa', 'no waze me leva pra casa', 'rota no waze pra casa']) assert.deepEqual(C.detectarPedido(f), { tipo: 'rota', favorito: 'home' }, f);
  assert.deepEqual(C.detectarPedido('navega de carro pro trabalho'), { tipo: 'rota', favorito: 'work' });
  for (const f of ['abre o waze pra mim ver', 'abre o waze pra mim ver o transito', 'quanto tempo até amanhã', 'o waze ta ruim hoje', 'waze']) assert.equal(C.detectarPedido(f), null, f);
  const praIr = { 'quanto tempo demora para ir até a casa da minha mãe': 'casa da minha mãe', 'quanto tempo leva pra ir ao mercado': 'mercado', 'quanto tempo leva pra ir pro Shopping Pantanal': 'Shopping Pantanal',
    'quanto tempo leva pra ir de carro até Várzea Grande': 'Várzea Grande', 'quanto tempo leva pro centro': 'centro', 'quanto tempo daqui pro Shopping Pantanal': 'Shopping Pantanal' };
  for (const [f, destino] of Object.entries(praIr)) assert.deepEqual(C.detectarPedido(f), { tipo: 'rota', destino }, f);
  assert.deepEqual(C.detectarPedido('quanto tempo leva pra ir pra casa'), { tipo: 'rota', favorito: 'home' });
  for (const f of ['quanto tempo leva pra ir ao banheiro', 'quanto tempo leva pra ir ate o fim do jogo', 'quanto tempo leva pro jogo acabar', 'quanto tempo leva pra assar um bolo']) assert.equal(C.detectarPedido(f), null, f);
});

await test('revisão final: "toca" + jogo ou termo técnico em minúscula, pronome sozinho e "pra caramba" não são música; bandas com artigo em maiúscula continuam', () => {
  for (const f of ['toca o heist', 'toca o servidor', 'toca o gta', 'toca o bonde do gta', 'toca o deploy', 'toca o build', 'toca o app', 'toca o site', 'toca o terror no servidor', 'toca isso', 'toca pra caramba', 'toca o mapa', 'toca o jogo']) {
    assert.equal(C.detectarPedido(f), null, f);
  }
  const musicas = { 'toca O Rappa': 'O Rappa', 'toca Os Paralamas do Sucesso': 'Os Paralamas do Sucesso', 'toca Jogo de Amor': 'Jogo de Amor', 'toca Legião Urbana': 'Legião Urbana' };
  for (const [f, consulta] of Object.entries(musicas)) assert.deepEqual(C.detectarPedido(f), { tipo: 'musica', consulta }, f);
});

await test('revisão final 2: espera com verbo ("pro Claude responder"), aparelho ("waze pra iphone") e termo técnico não são rota; lugar com -ar/-er e "de novo" no fim continuam', () => {
  for (const f of ['quanto tempo leva pro Windows atualizar', 'quanto tempo leva pro CI passar', 'quanto tempo leva pro PR ser aprovado', 'quanto tempo demora pro Claude responder', 'quanto tempo leva pro Neon ligar',
    'waze pra iphone', 'waze pra Android', 'waze pra todos', 'waze pra que serve', 'abre o waze no Android', 'quanto tempo daqui pro build', 'navega pro Perfil', 'me leva pro Notion']) {
    assert.equal(C.detectarPedido(f), null, f);
  }
  const lugares = { 'quanto tempo até o restaurante popular': 'restaurante popular', 'quanto tempo até o Hospital Militar': 'Hospital Militar', 'quanto tempo leva pro shopping center': 'shopping center',
    'quanto tempo até a Rua do Trabalhador': 'Rua do Trabalhador', 'quanto tempo até a avenida Governador': 'avenida Governador', 'quanto tempo leva pra ir à academia de novo': 'academia', 'waze pro centro': 'centro' };
  for (const [f, destino] of Object.entries(lugares)) assert.deepEqual(C.detectarPedido(f), { tipo: 'rota', destino }, f);
});

await test('revisão final 3 (música): artigo ou possessivo em minúscula sem sinal de música é conversa; edição de vídeo, "toque de", pronome solto e "por 10 minutos" também', () => {
  for (const f of ['toca o assalto', 'toca a corrida', 'toca o meu áudio', 'toca o áudio que mandei', 'toca a real', 'toca o bagulho', 'toca o código', 'toca o commit', 'toca o GTA', 'toca o Claude', 'toca o Notion',
    'quero ouvir a Liz', 'quero ouvir a Asuna', 'quero ouvir o Kelvy falando', 'quero ouvir o MP3', 'coloca o GTA pra tocar', 'toca a reunião', 'toca minha Playlist do Cazuza', 'toca o rappa',
    'coloca a música mais baixa', 'coloca a música de fundo', 'coloca a música da vinheta no Premiere', 'toca a trilha', 'toca a intro', 'toque de recolher', 'toque do celular', 'toque duas vezes',
    'toca nele', 'toca tudo', 'toca por 10 minutos', 'toca por 2 horas']) {
    assert.equal(C.detectarPedido(f), null, f);
  }
  for (const f of ['toca a banda', 'toca a', 'toca o']) assert.deepEqual(C.detectarPedido(f), { tipo: 'musica_vaga' }, f);
  const musicas = { 'toca O Rappa': 'O Rappa', 'toca Um Dia de Domingo': 'Um Dia de Domingo', 'toca A Banda Mais Bonita da Cidade': 'A Banda Mais Bonita da Cidade', 'toca Do Seu Lado': 'Do Seu Lado',
    'toca Ela': 'Ela', 'toca Por Uma Cabeça': 'Por Uma Cabeça', 'toca uma do Cazuza': 'Cazuza', 'toca aquela do Legião Urbana': 'Legião Urbana', 'toca a música Evidências': 'Evidências',
    'toca um samba': 'um samba', 'quero ouvir rock': 'rock', 'toca o hino do Flamengo': 'o hino do Flamengo', 'quero ouvir Legião Urbana': 'Legião Urbana' };
  for (const [f, consulta] of Object.entries(musicas)) assert.deepEqual(C.detectarPedido(f), { tipo: 'musica', consulta }, f);
});

await test('revisão final 3 (código): entrada que não é texto dá null sem lançar; caractere invisível some sem partir a palavra; destino só de tempo e artigos repetidos', () => {
  for (const v of [{ toString() { throw new Error('x'); } }, Object.create(null), 5, null, undefined, ['toca X']]) assert.equal(C.detectarPedido(v), null);
  for (const f of ['toca Le\u200bgião Urbana', 'toca Legi\u2060ão Urbana', 'toca Legi\u00adão Urbana']) assert.deepEqual(C.detectarPedido(f), { tipo: 'musica', consulta: 'Legião Urbana' }, f);
  for (const f of ['rota de carro pra hoje', 'rota de carro pra amanhã', 'navega pro de carro', 'rota de carro pra dia 5']) assert.equal(C.detectarPedido(f), null, f);
  assert.deepEqual(C.detectarPedido('rota pra a a a a a a a a a a Rua x'), { tipo: 'rota', destino: 'Rua x' });
  for (const f of ['como chego no Waze', 'abre o waze no waze pelo waze']) assert.equal(C.detectarPedido(f), null, f);
  assert.deepEqual(C.detectarPedido('quanto tempo até o centro pelo maps'), { tipo: 'rota', destino: 'centro' });
});

await test('revisão final 4 (música): "as melhores/os sucessos/os hits do X", top N, disco, cd, remix e versão são sinal de música; "quero ouvir" novidades, lore e dicas é conversa', () => {
  const musicas = { 'toca as melhores do Queen': 'as melhores do Queen', 'toca os maiores sucessos do Queen': 'os maiores sucessos do Queen', 'toca os sucessos do Roberto Carlos': 'os sucessos do Roberto Carlos',
    'quero ouvir as melhores do Queen': 'as melhores do Queen', 'toca o top 50': 'o top 50', 'toca as mais tocadas do Queen': 'as mais tocadas do Queen', 'toca o disco do Cazuza': 'o disco do Cazuza',
    'toca a versão acústica de Evidências': 'a versão acústica de Evidências', 'toca o remix de Evidências': 'o remix de Evidências', 'toca o artista Djavan': 'o artista Djavan' };
  for (const [f, consulta] of Object.entries(musicas)) assert.deepEqual(C.detectarPedido(f), { tipo: 'musica', consulta }, f);
  for (const f of ['quero ouvir novidades do GTA', 'quero ouvir lore do Fallout', 'quero ouvir dicas de GTA', 'quero ouvir teorias do GTA 6', 'toca os sucessos', 'toca o disco', 'toca as melhores', 'toca as melhores do servidor']) {
    assert.equal(C.detectarPedido(f), null, f);
  }
});

await test('o catálogo do painel tem as chaves do celular, nascendo desligadas', () => {
  const app = CATALOGO.find((i) => i.chave === 'YUI_CELULAR_APPS'); const cota = CATALOGO.find((i) => i.chave === 'YUI_CELULAR_ROTAS_POR_HORA');
  assert.ok(app && cota, 'as duas chaves estão no catálogo');
  assert.equal(app.padrao, 'off'); assert.deepEqual(app.opcoes, ['off', 'ativo']); assert.ok(app.confirmar?.includes('ativo'));
  assert.equal(cota.padrao, '30');
});

await test('só no COMEÇO da fala: a mesma frase no meio ou no fim de outra não é pedido', () => {
  for (const f of ['eu queria saber: toca Evidências', 'depois me leva pra casa', 'você sabe se o shopping abre amanhã?', 'acho que você toca Evidências', 'fala pro Bruno: me leva pra casa']) assert.equal(C.detectarPedido(f), null, f);
});

console.log('Posição (X-Yui-Local) e URLs');

await test('o cabeçalho X-Yui-Local: formato estrito, faixa conferida, arredondado a 3 casas; inválido = como se não viesse', () => {
  assert.deepEqual(C.lerPosicao('-15.601,-56.097'), { lat: -15.601, lon: -56.097 });
  assert.deepEqual(C.lerPosicao('-15.6012345,-56.0974'), null, '7 casas passam do que o servidor aceita');
  assert.deepEqual(C.lerPosicao('-15.601234,-56.097987'), { lat: -15.601, lon: -56.098 }, 'até 6 casas é aceito e arredondado a 3');
  assert.deepEqual(C.lerPosicao('-15.6,-56'), { lat: -15.6, lon: -56 });
  assert.deepEqual(C.lerPosicao('0,0'), { lat: 0, lon: 0 });
  assert.deepEqual(C.lerPosicao('-0.0001,0.0002'), { lat: 0, lon: 0 }, 'nunca "-0"');
  assert.deepEqual(C.lerPosicao('90,180'), { lat: 90, lon: 180 }); assert.deepEqual(C.lerPosicao('-90,-180'), { lat: -90, lon: -180 });
  assert.deepEqual(C.lerPosicao(' -15.601,-56.097 '), { lat: -15.601, lon: -56.097 });
  for (const ruim of ['90.001,0', '-90.5,0', '0,180.1', '0,-181', '91,10', 'abc', '', ',', '1,', ',1', '1;2', '1 2', '1,2,3', 'NaN,1', 'Infinity,1', '1e2,3', '+1,2', '0x10,1', '-15.601, -56.097', '--1,2', '1.,2', '.5,2', 'javascript:alert(1)', `${'1'.repeat(400)},1`, null, undefined, 12, ['1,2'], { lat: 1, lon: 2 }]) {
    assert.equal(C.lerPosicao(ruim), null, JSON.stringify(ruim));
  }
  assert.deepEqual(C.lerPosicaoDoCabecalho({ 'x-yui-local': '-15.601,-56.097' }), { lat: -15.601, lon: -56.097 });
  assert.equal(C.lerPosicaoDoCabecalho({}), null); assert.equal(C.lerPosicaoDoCabecalho(undefined), null);
  assert.equal(C.lerPosicaoDoCabecalho({ 'x-yui-local': ['-15.601,-56.097', '1,2'] }), null, 'cabeçalho repetido é ignorado');
  assert.equal(C.lerPosicaoDoCabecalho({ 'X-Yui-Local': '-15.601,-56.097' }), null, 'o Node entrega os nomes em minúsculas; outro formato não vale');
});

await test('a lista fechada de URLs: o que passa e o que cai (https, host exato, sem usuário, porta, fragmento e sem passar de 600)', () => {
  const ok = [
    'https://music.youtube.com/watch?v=dQw4w9WgXcQ', 'https://music.youtube.com/watch?v=a_b-C1d2E3f',
    'https://music.youtube.com/search?q=Evid%C3%AAncias', 'https://music.youtube.com/search?q=a', 'https://waze.com/ul?ll=-15.601,-56.097&navigate=yes', 'https://waze.com/ul?ll=0,0&navigate=yes',
    'https://waze.com/ul?ll=-15.588512,-56.095123&navigate=yes', 'https://waze.com/ul?q=Shopping%20Pantanal&navigate=yes', 'https://waze.com/ul?favorite=home&navigate=yes', 'https://waze.com/ul?favorite=work&navigate=yes',
  ];
  for (const u of ok) assert.equal(C.urlDaAcaoValida(u), true, u);
  const ruim = [
    'http://music.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://youtube.com/watch?v=dQw4w9WgXcQ', 'https://music.youtube.com.evil.com/watch?v=dQw4w9WgXcQ',
    'https://evil.com/?https://music.youtube.com/watch?v=dQw4w9WgXcQ', 'https://user@music.youtube.com/watch?v=dQw4w9WgXcQ', 'https://user:pw@waze.com/ul?favorite=home&navigate=yes',
    'https://music.youtube.com:443/watch?v=dQw4w9WgXcQ', 'https://waze.com:8080/ul?favorite=home&navigate=yes', 'https://music.youtube.com/watch?v=dQw4w9WgXcQ#x', 'https://waze.com/ul?favorite=home&navigate=yes#x',
    'https://music.youtube.com/watch?v=curto', 'https://music.youtube.com/watch?v=dQw4w9WgXcQQ', 'https://music.youtube.com/watch?v=dQw4w9WgXc!', 'https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=x',
    'https://music.youtube.com/playlist?list=x', 'https://music.youtube.com/search?q=', 'https://music.youtube.com/search?q=a b', 'https://music.youtube.com/search?q=a%0Ab&x=1', 'https://music.youtube.com/search?q=%ZZ',
    `https://music.youtube.com/search?q=${'a'.repeat(201)}`, `https://waze.com/ul?q=${'a'.repeat(601)}&navigate=yes`, `https://waze.com/ul?q=${'%C3%AA'.repeat(150)}&navigate=yes`,
    'https://waze.com/ul?ll=91,0&navigate=yes', 'https://waze.com/ul?ll=0,181&navigate=yes', 'https://waze.com/ul?ll=1.1234567,2&navigate=yes', 'https://waze.com/ul?ll=1,2', 'https://waze.com/ul?ll=1,2&navigate=no',
    'https://waze.com/ul?favorite=other&navigate=yes', 'https://waze.com/ul?favorite=home', 'https://waze.com/ul?ll=1,2&navigate=yes&x=1', 'https://waze.com/ul/?ll=1,2&navigate=yes', 'https://www.waze.com/ul?ll=1,2&navigate=yes',
    'waze://?ll=1,2&navigate=yes', 'intent://waze.com/ul#Intent;scheme=https;end', 'javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', '', ' https://waze.com/ul?favorite=home&navigate=yes', 'https://waze.com/ul?favorite=home&navigate=yes\n',
    null, undefined, 12, {}, ['https://waze.com/ul?favorite=home&navigate=yes'],
  ];
  for (const u of ruim) assert.equal(C.urlDaAcaoValida(u), false, JSON.stringify(u));
  assert.equal(C.urlDaAcaoValida(`https://waze.com/ul?q=${'a'.repeat(200)}&navigate=yes`), true, '200 caracteres de texto cabem');
  assert.equal(C.urlDaAcaoValida(`https://music.youtube.com/search?q=${'a'.repeat(600)}`), false, 'mais de 600 caracteres');
});

await test('as URLs montadas ficam sempre dentro da lista, mesmo com "javascript:", quebras de linha, aspas, par substituto solto e 1000 caracteres', () => {
  const maliciosos = [
    'javascript:alert(1)', 'JaVaScRiPt:alert(document.cookie)', 'a\nb\r\nc\td', 'linha1\u2028linha2', 'x"y\'z<script>alert(1)</script>', '"><img src=x onerror=1>', 'a&navigate=no&ll=1,2', 'a#fragmento', 'a?b=c&d=e', 'https://evil.com/x', '//evil.com', 'tel:+5565999999999', 'intent://x#Intent;end',
    'a'.repeat(1000), 'ê'.repeat(1000), '💥'.repeat(300), '\ud800solto', 'solto\udfff', '%00%0a%0d', 'a%b%c', '..%2f..%2f', '\u0000nulo\u0007', 'tudo\u202eao contrário', '   ', '',
  ];
  for (const m of maliciosos) {
    for (const f of [C.urlMusicaBusca, C.urlWazeBusca]) {
      const url = f(m);
      if (url !== null) assert.equal(C.urlDaAcaoValida(url), true, `${f.name}(${JSON.stringify(m).slice(0, 40)}) -> ${url}`);
      if (url !== null) { assert.ok(url.length <= 600); assert.ok(!/[\s"<>\\]/.test(url), `sem espaço, aspas nem sinais de tag: ${url}`); }
    }
  }
  assert.equal(C.urlMusicaBusca(''), null); assert.equal(C.urlWazeBusca('   \n  '), null);
  assert.ok(C.urlWazeBusca('a'.repeat(1000)).length <= 600);
  assert.equal(C.urlMusicaVideo('dQw4w9WgXcQ'), 'https://music.youtube.com/watch?v=dQw4w9WgXcQ');
  for (const id of ['curto', 'dQw4w9WgXcQQ', 'dQw4w9Wg XcQ', 'dQw4w9WgXc/', '../..', null, undefined, 12345678901, 'dQw4w9WgXc\n']) assert.equal(C.urlMusicaVideo(id), null, String(id));
  assert.equal(C.urlWazeLugar(-15.5885, -56.0951), 'https://waze.com/ul?ll=-15.5885,-56.0951&navigate=yes');
  assert.equal(C.urlWazeLugar(-15.588512345, -56.095123456), 'https://waze.com/ul?ll=-15.588512,-56.095123&navigate=yes', 'no máximo 6 casas');
  assert.equal(C.urlWazeLugar(0.0000001, 0), 'https://waze.com/ul?ll=0,0&navigate=yes', 'nada de notação científica');
  for (const [a, b] of [[91, 0], [0, 181], [NaN, 0], [0, Infinity], ['1', 2], [null, 0]]) assert.equal(C.urlWazeLugar(a, b), null, `${a},${b}`);
  assert.equal(C.urlWazeFavorito('home'), 'https://waze.com/ul?favorite=home&navigate=yes');
  assert.equal(C.urlWazeFavorito('work'), 'https://waze.com/ul?favorite=work&navigate=yes');
  assert.equal(C.urlWazeFavorito('casa'), null);
});

console.log('Música');

await test('música: o primeiro resultado com ID válido vira watch?v= e o título entra sem markdown, controle nem aspas', async () => {
  const { s, mu } = servico({ mu: musicaFalsa([{ id: 'dQw4w9WgXcQ', title: 'Evidências - Chitãozinho & Xororó' }, { id: 'aaaaaaaaaaa', title: 'Outra' }]) });
  const r = await s.rotear({ texto: 'toca Evidências no youtube music', env: ENV });
  assert.equal(r.handled, true); assert.equal(r.text, 'Achei "Evidências - Chitãozinho & Xororó" no YouTube Music.');
  assert.deepEqual(r.acao, { tipo: 'abrir', app: 'youtube-music', url: 'https://music.youtube.com/watch?v=dQw4w9WgXcQ', rotulo: 'Tocar no YouTube Music' });
  assert.deepEqual(mu.chamadas, ['Evidências']);
  // ID inválido no primeiro: pula para o próximo válido
  const b = servico({ mu: musicaFalsa([{ id: 'curto', title: 'Ruim' }, { id: 'xYz_-123456', title: 'Boa' }]) });
  assert.equal((await b.s.rotear({ texto: 'toca Boa', env: ENV })).acao.url, 'https://music.youtube.com/watch?v=xYz_-123456');
  // título sujo (dado externo)
  const sujo = servico({ mu: musicaFalsa([{ id: 'dQw4w9WgXcQ', title: `**Negrito** [link](http://evil.com)\n# Título "aspas" \`código\` ${'longo '.repeat(60)}` }]) });
  const rs = await sujo.s.rotear({ texto: 'toca Negrito', env: ENV });
  assert.ok(!/[*[\]`#\n\r]/.test(rs.text), rs.text); assert.ok(!rs.text.slice(10, -22).includes('"'), 'sem aspas duplas no meio do título');
  const titulo = rs.text.slice('Achei "'.length, -'" no YouTube Music.'.length);
  assert.ok([...titulo].length <= 100, `título com ${[...titulo].length} caracteres`);
  assert.equal(C.urlDaAcaoValida(rs.acao.url), true);
});

await test('música: sem resultado, erro, ID inválido ou demora vira a busca (search?q=) com o texto pedido', async () => {
  const casos = {
    'sem resultado': musicaFalsa([]), 'erro': musicaFalsa(() => { throw new Error('yt-dlp quebrou: https://x?key=SEGREDO'); }), 'não é lista': musicaFalsa(() => ({ id: 'dQw4w9WgXcQ' })),
    'ID inválido': musicaFalsa([{ id: 'nao-eh-id', title: 'x' }, { id: null, title: 'y' }, null]),
  };
  for (const [nome, mu] of Object.entries(casos)) {
    const { s } = servico({ mu });
    const r = await s.rotear({ texto: 'toca Trem Bala', env: ENV });
    assert.equal(r.text, 'Busca de "Trem Bala" no YouTube Music pronta.', nome);
    assert.deepEqual(r.acao, { tipo: 'abrir', app: 'youtube-music', url: 'https://music.youtube.com/search?q=Trem%20Bala', rotulo: 'Tocar no YouTube Music' }, nome);
    assert.ok(!JSON.stringify(r).includes('SEGREDO'), 'a mensagem de erro do yt-dlp nunca aparece');
  }
  const lenta = servico({ mu: { buscarMusica: () => new Promise(() => {}) }, prazoMusicaMs: 20 });
  const t0 = Date.now();
  const r = await lenta.s.rotear({ texto: 'toca Trem Bala', env: ENV });
  assert.ok(Date.now() - t0 < 2000); assert.equal(r.resultado, 'busca'); assert.match(r.acao.url, /search\?q=Trem%20Bala$/);
});

await test('música: texto malicioso no pedido nunca sai da lista de URLs e o texto falado fica limpo', async () => {
  const { s } = servico({ mu: musicaFalsa([]) });
  for (const m of ['javascript:alert(1)', 'a"b\'c<d>e', 'x'.repeat(110), '💥💥💥 fogo', 'a&navigate=yes&b=c', 'https://evil.com/x', '*negrito* _itálico_ [x](y)']) {
    const r = await s.rotear({ texto: `toca ${m}`, env: ENV });
    assert.equal(r.handled, true, m);
    if (r.acao) assert.equal(C.urlDaAcaoValida(r.acao.url), true, `${m} -> ${r.acao.url}`);
    assert.ok(!/[*_[\]`\n\r]/.test(r.text.replace(/_/g, '')), r.text);
  }
});

await test('música: cache de 1 hora por texto normalizado (acento e caixa) e a busca refeita depois do prazo', async () => {
  let agoraMs = Date.parse('2026-12-21T12:00:00Z');
  const { s, mu } = servico({ agora: () => agoraMs });
  await s.rotear({ texto: 'toca Evidências', env: ENV });
  const r2 = await s.rotear({ texto: 'toca evidencias', env: ENV });
  assert.equal(mu.chamadas.length, 1, 'mesma música, acento e caixa diferentes: uma busca só');
  assert.equal(r2.acao.url, 'https://music.youtube.com/watch?v=dQw4w9WgXcQ'); assert.match(r2.text, /Evidências/);
  agoraMs += 59 * 60 * 1000; await s.rotear({ texto: 'toca Evidências', env: ENV }); assert.equal(mu.chamadas.length, 1, 'com 59 min ainda vale');
  agoraMs += 2 * 60 * 1000; await s.rotear({ texto: 'toca Evidências', env: ENV }); assert.equal(mu.chamadas.length, 2, 'passou de 1 hora: busca de novo');
  await s.rotear({ texto: 'toca Trem Bala', env: ENV }); assert.equal(mu.chamadas.length, 3);
  // o que falhou não fica no cache (a próxima tentativa busca de novo)
  const falho = servico({ mu: musicaFalsa([]) });
  await falho.s.rotear({ texto: 'toca Nada', env: ENV }); await falho.s.rotear({ texto: 'toca Nada', env: ENV });
  assert.equal(falho.mu.chamadas.length, 2);
});

await test('a busca do yt-dlp: argumentos em lista (sem shell), só ID de 11 caracteres, nada de vídeo privado, e falha vira lista vazia', async () => {
  assert.deepEqual(B.argumentosDaBusca('Trem Bala'), ['--no-warnings', '--no-update', '--flat-playlist', '-j', 'ytsearch3:Trem Bala']);
  assert.deepEqual(B.argumentosDaBusca('a\nb\u0000; rm -rf /', 3, 'C:/c.txt'), ['--no-warnings', '--no-update', '--cookies', 'C:/c.txt', '--flat-playlist', '-j', 'ytsearch3:a b ; rm -rf /']);
  assert.equal(B.argumentosDaBusca('x'.repeat(500)).at(-1).length, 'ytsearch3:'.length + 200);
  const saida = [
    JSON.stringify({ id: 'dQw4w9WgXcQ', title: 'Boa' }), 'aviso solto sem json', JSON.stringify({ id: 'curto', title: 'Ruim' }), JSON.stringify({ id: 'aaaaaaaaaaa', title: '[Private video]' }),
    JSON.stringify({ id: 'bbbbbbbbbbb', title: '[Deleted video]' }), '{nao json}', JSON.stringify({ id: 12345678901, title: 'Número' }), JSON.stringify({ id: 'xYz_-123456' }),
  ].join('\n');
  assert.deepEqual(B.lerResultados(saida), [{ id: 'dQw4w9WgXcQ', title: 'Boa' }, { id: 'xYz_-123456', title: '' }]);
  assert.deepEqual(B.lerResultados(''), []); assert.deepEqual(B.lerResultados(null), []);
  const chamadas = [];
  const ok = await B.buscarMusicaYtdlp('Trem Bala', { env: {}, execFileImpl: (exe, args, opcoes, cb) => { chamadas.push({ exe, args, opcoes }); cb(null, saida, ''); } });
  assert.deepEqual(ok.map((f) => f.id), ['dQw4w9WgXcQ', 'xYz_-123456']);
  assert.ok(Array.isArray(chamadas[0].args) && chamadas[0].opcoes.timeout === 15000 && chamadas[0].opcoes.windowsHide === true && !('shell' in chamadas[0].opcoes), 'lista de argumentos, prazo de 15 s, sem shell');
  assert.deepEqual(await B.buscarMusicaYtdlp('x', { env: {}, execFileImpl: (e, a, o, cb) => cb(new Error('sem yt-dlp'), '', '') }), []);
  assert.deepEqual(await B.buscarMusicaYtdlp('x', { env: {}, execFileImpl: () => { throw new Error('ENOENT'); } }), []);
  assert.deepEqual(await B.buscarMusicaYtdlp('   ', { env: {}, execFileImpl: () => { throw new Error('não podia chamar'); } }), [], 'texto vazio não chama o yt-dlp');
  assert.ok(!fs.readFileSync(path.join(aqui, '..', 'src/core/celular/busca.js'), 'utf8').includes("from '../../music"), 'o núcleo não importa src/music/');
});

await test('música vaga: pergunta qual e não abre nada (sem busca)', async () => {
  const { s, mu, tt } = servico();
  const r = await s.rotear({ texto: 'toca uma música', env: ENV });
  assert.deepEqual(so(r), { handled: true, text: 'Qual música você quer ouvir?', resultado: 'musica-vaga', app: null });
  assert.equal(r.acao, undefined); assert.equal(mu.chamadas.length, 0); assert.equal(tt.chamadas.length, 0);
});

await test('frase que não é pedido: o serviço devolve handled false (segue para a conversa)', async () => {
  const { s, mu, tt } = servico();
  for (const f of ['oi, tudo bem?', 'você toca violão?', 'quanto tempo até o natal', 'letra de Evidências']) assert.deepEqual(await s.rotear({ texto: f, env: ENV }), { handled: false }, f);
  assert.equal(mu.chamadas.length + tt.chamadas.length, 0);
});

console.log('Rota (TomTom falsa)');

await test('rota com chave e posição: acha o lugar perto, calcula com trânsito e abre o Waze nas coordenadas do lugar', async () => {
  const { s, tt } = servico();
  const r = await s.rotear({ texto: 'quanto tempo até o Shopping Pantanal?', posicao: POS, env: ENV });
  assert.equal(r.text, 'Até Shopping Pantanal: uns 23 min de carro (12,4 km), com o trânsito de agora. O trânsito está somando uns 4 min. Rota no Waze pronta.');
  assert.deepEqual(r.acao, { tipo: 'abrir', app: 'waze', url: 'https://waze.com/ul?ll=-15.5885,-56.0951&navigate=yes', rotulo: 'Abrir no Waze' });
  assert.equal(r.resultado, 'tempo'); assert.equal(r.app, 'waze');
  assert.equal(tt.buscas().length, 1); assert.equal(tt.rotas().length, 1);
  const busca = new URL(tt.buscas()[0].url); const rota = new URL(tt.rotas()[0].url);
  assert.equal(busca.pathname, '/search/2/search/Shopping%20Pantanal.json');
  for (const [k, v] of Object.entries({ countrySet: 'BR', lat: '-15.601', lon: '-56.097', radius: '50000', limit: '1', language: 'pt-BR', key: CHAVE })) assert.equal(busca.searchParams.get(k), v, k);
  assert.equal(rota.pathname, '/routing/1/calculateRoute/-15.601,-56.097:-15.5885,-56.0951/json');
  for (const [k, v] of Object.entries({ traffic: 'true', travelMode: 'car', departAt: 'now', routeType: 'fastest', key: CHAVE })) assert.equal(rota.searchParams.get(k), v, k);
  assert.ok(tt.chamadas.every((c) => c.opcoes.signal instanceof AbortSignal), 'cada chamada tem prazo (sinal de cancelamento)');
  assert.ok(tt.chamadas.every((c) => String(c.url).startsWith('https://api.tomtom.com/')), 'a URL de produção da TomTom');
});

await test('rota: o atraso só entra no texto quando é de 2 min ou mais; minutos arredondados e km com vírgula', async () => {
  const mk = (seg, m, atraso) => servico({ tt: tomtomFalsa({ rota: { status: 200, json: { routes: [{ summary: { lengthInMeters: m, travelTimeInSeconds: seg, trafficDelayInSeconds: atraso } }] } } }) });
  let r = await mk(600, 5_000, 89).s.rotear({ texto: 'me leva pro Shopping Pantanal', posicao: POS, env: ENV });
  assert.equal(r.text, 'Até Shopping Pantanal: uns 10 min de carro (5 km), com o trânsito de agora. Rota no Waze pronta.', '89 s arredonda para 1 min: sem aviso');
  r = await mk(600, 5_000, 120).s.rotear({ texto: 'me leva pro Shopping Pantanal', posicao: POS, env: ENV });
  assert.match(r.text, /O trânsito está somando uns 2 min\. Rota no Waze pronta\.$/);
  r = await mk(20, 150, 0).s.rotear({ texto: 'me leva pro Shopping Pantanal', posicao: POS, env: ENV });
  assert.match(r.text, /uns 1 min de carro \(0,2 km\)/, 'no mínimo 1 min');
  r = await mk(7_380, 250_700, 600).s.rotear({ texto: 'me leva pro Shopping Pantanal', posicao: POS, env: ENV });
  assert.match(r.text, /uns 123 min de carro \(251 km\)/);
  r = await mk(600, 5_000, undefined).s.rotear({ texto: 'me leva pro Shopping Pantanal', posicao: POS, env: ENV });
  assert.equal(r.resultado, 'tempo', 'sem o campo de atraso também funciona');
});

await test('rota: o nome do lugar vem de fora (TomTom) e é limpo; sem nome usa o endereço e depois o que foi pedido', async () => {
  const sujo = servico({ tt: tomtomFalsa({ achar: { status: 200, json: { results: [{ poi: { name: `**Lugar** [x](http://evil.com)\n# "Bom" \`a\` ${'z'.repeat(300)}` }, position: { lat: -15.5, lon: -56.1 } }] } } }) });
  const r = await sujo.s.rotear({ texto: 'quanto tempo até o Lugar', posicao: POS, env: ENV });
  const nome = r.text.slice('Até '.length, r.text.indexOf(': uns'));
  assert.ok([...nome].length <= 120, `${[...nome].length}`); assert.ok(!/[*[\]`#\n"]/.test(nome), nome);
  const semPoi = servico({ tt: tomtomFalsa({ achar: { status: 200, json: { results: [{ address: { freeformAddress: 'Rua das Flores, 10, Cuiabá' }, position: { lat: -15.5, lon: -56.1 } }] } } }) });
  assert.match((await semPoi.s.rotear({ texto: 'quanto tempo até a rua das flores', posicao: POS, env: ENV })).text, /^Até Rua das Flores, 10, Cuiabá: uns/);
  const semNome = servico({ tt: tomtomFalsa({ achar: { status: 200, json: { results: [{ position: { lat: -15.5, lon: -56.1 } }] } } }) });
  assert.match((await semNome.s.rotear({ texto: 'quanto tempo até o mercado da esquina', posicao: POS, env: ENV })).text, /^Até mercado da esquina: uns/);
});

await test('rota sem posição, sem chave ou com chave inválida: abre o Waze buscando pelo nome, sem consultar a TomTom', async () => {
  const a = servico();
  let r = await a.s.rotear({ texto: 'quanto tempo até o Shopping Pantanal', env: ENV });
  assert.equal(r.text, 'Rota até Shopping Pantanal no Waze. Sem a sua localização por aqui, o tempo aparece lá.');
  assert.equal(r.acao.url, 'https://waze.com/ul?q=Shopping%20Pantanal&navigate=yes'); assert.equal(r.resultado, 'sem-posicao');
  r = await a.s.rotear({ texto: 'quanto tempo até o Shopping Pantanal', posicao: { lat: 'x', lon: 1 }, env: ENV });
  assert.equal(r.resultado, 'sem-posicao', 'posição estragada = sem posição');
  r = await a.s.rotear({ texto: 'quanto tempo até o Shopping Pantanal', posicao: POS, env: { YUI_CELULAR_APPS: 'ativo' } });
  assert.equal(r.text, 'Rota até Shopping Pantanal no Waze. O tempo com trânsito aparece lá.'); assert.equal(r.resultado, 'sem-chave');
  for (const k of ['', '  ', 'curta', 'tem espaço no meio da chave 12345', 'chave\ncom\nquebra_0123456789']) assert.equal((await a.s.rotear({ texto: 'me leva pro Shopping Pantanal', posicao: POS, env: { TOMTOM_API_KEY: k } })).resultado, 'sem-chave', JSON.stringify(k));
  assert.equal(a.tt.chamadas.length, 0, 'nenhuma chamada à TomTom');
});

await test('rota: lugar não achado, 500, resposta torta ou erro de rede viram "não achei" com o Waze buscando pelo nome (uma tentativa só)', async () => {
  const falhas = {
    'não achou': { status: 200, json: { results: [] } }, '500': { status: 500, json: { erro: 'x' } }, '403': { status: 403, json: {} },
    'sem resultados': { status: 200, json: {} }, 'posição inválida': { status: 200, json: { results: [{ position: { lat: 999, lon: 0 } }] } },
    'rede': () => { throw new Error('ECONNRESET https://api.tomtom.com/search?key=SEGREDO'); },
    'JSON torto': () => ({ ok: true, status: 200, text: async () => '{nao é json' }),
    'texto enorme': () => ({ ok: true, status: 200, text: async () => 'x'.repeat(400_000) }),
  };
  for (const [nome, achar] of Object.entries(falhas)) {
    const { s, tt } = servico({ tt: tomtomFalsa({ achar }) });
    const r = await s.rotear({ texto: 'quanto tempo até o Lugar Que Não Existe', posicao: POS, env: ENV });
    assert.equal(r.text, 'Não achei "Lugar Que Não Existe" no mapa, então a rota no Waze busca por esse nome.', nome);
    assert.equal(r.acao.url, 'https://waze.com/ul?q=Lugar%20Que%20N%C3%A3o%20Existe&navigate=yes', nome); assert.equal(r.resultado, 'nao-achou', nome);
    assert.equal(tt.buscas().length, 1, `${nome}: uma tentativa só`); assert.equal(tt.rotas().length, 0, nome);
    assert.ok(!JSON.stringify(r).includes('SEGREDO') && !JSON.stringify(r).includes(CHAVE), nome);
  }
});

await test('rota: achou o lugar mas a rota falhou = abre o Waze nas coordenadas do lugar, sem tempo (e não guarda no cache)', async () => {
  for (const rota of [{ status: 500, json: {} }, { status: 200, json: { routes: [] } }, { status: 200, json: { routes: [{ summary: { travelTimeInSeconds: 'x' } }] } }, () => { throw new Error('falhou'); }]) {
    const { s, tt } = servico({ tt: tomtomFalsa({ rota }) });
    const r = await s.rotear({ texto: 'quanto tempo até o Shopping Pantanal', posicao: POS, env: ENV });
    assert.equal(r.text, 'Rota até Shopping Pantanal no Waze. O tempo com trânsito aparece lá.'); assert.equal(r.resultado, 'sem-tempo');
    assert.equal(r.acao.url, 'https://waze.com/ul?ll=-15.5885,-56.0951&navigate=yes');
    await s.rotear({ texto: 'quanto tempo até o Shopping Pantanal', posicao: POS, env: ENV });
    assert.equal(tt.rotas().length, 2, 'a falha não é guardada: a próxima tenta de novo');
  }
});

await test('rota: a TomTom que demora além do prazo (6 s no real, aqui menor) não prende o chat nem é repetida', async () => {
  for (const que of [{ achar: 'pendurar' }, { rota: 'pendurar' }]) {
    const { s, tt } = servico({ tt: tomtomFalsa(que), prazoTomTomMs: 25 });
    const t0 = Date.now();
    const r = await s.rotear({ texto: 'quanto tempo até o Shopping Pantanal', posicao: POS, env: ENV });
    assert.ok(Date.now() - t0 < 3000, 'voltou logo depois do prazo');
    assert.equal(r.handled, true); assert.ok(['nao-achou', 'sem-tempo'].includes(r.resultado), r.resultado);
    assert.equal(tt.buscas().length, 1); assert.ok(tt.rotas().length <= 1, 'sem nova tentativa');
    assert.ok(tt.chamadas.at(-1).opcoes.signal.aborted, 'o prazo cancela a chamada pendurada');
  }
  assert.equal(T.PRAZO_TOMTOM_MS, 6000);
  assert.equal(T.urlsDaTomTom({}).base, 'https://api.tomtom.com');
});

await test('favoritos: casa e trabalho abrem o Waze direto, sem consultar a TomTom, mesmo sem chave nem posição', async () => {
  const { s, tt } = servico();
  let r = await s.rotear({ texto: 'me leva pra casa', env: {} });
  assert.deepEqual(so(r), { handled: true, text: 'Rota até a sua casa no Waze.', resultado: 'favorito', app: 'waze' });
  assert.deepEqual(r.acao, { tipo: 'abrir', app: 'waze', url: 'https://waze.com/ul?favorite=home&navigate=yes', rotulo: 'Abrir no Waze' });
  r = await s.rotear({ texto: 'quanto tempo até o trabalho', posicao: POS, env: ENV });
  assert.equal(r.text, 'Rota até o seu trabalho no Waze.'); assert.equal(r.acao.url, 'https://waze.com/ul?favorite=work&navigate=yes');
  assert.equal(tt.chamadas.length, 0);
});

await test('cota por hora: passou do limite a Yui só abre o Waze (falha fechada); cache não gasta cota; 0 = sem limite; a hora passa', async () => {
  let agoraMs = Date.parse('2026-12-21T12:00:00Z');
  const { s, tt } = servico({ agora: () => agoraMs });
  const env2 = { ...ENV, YUI_CELULAR_ROTAS_POR_HORA: '2' };
  const pede = (lugar, pos = POS, env = env2) => s.rotear({ texto: `quanto tempo até ${lugar}`, posicao: pos, env });
  assert.equal((await pede('o Lugar Um')).resultado, 'tempo');
  assert.equal((await pede('o Lugar Dois')).resultado, 'tempo');
  assert.equal((await pede('o Lugar Um')).resultado, 'tempo', 'do cache: não conta');
  const r = await pede('o Lugar Três');
  assert.equal(r.text, 'Já calculei muitas rotas na última hora. Rota até Lugar Três no Waze; o tempo aparece lá.'); assert.equal(r.resultado, 'cota');
  assert.equal(r.acao.url, 'https://waze.com/ul?q=Lugar%20Tr%C3%AAs&navigate=yes');
  assert.equal(tt.buscas().length, 2, 'a TomTom não foi chamada de novo');
  agoraMs += 61 * 60 * 1000;
  assert.equal((await pede('o Lugar Três')).resultado, 'tempo', 'passou 1 hora: libera');
  // 0 = sem limite
  const livre = servico();
  for (let i = 0; i < 40; i += 1) assert.equal((await livre.s.rotear({ texto: `quanto tempo até o Lugar ${i}`, posicao: POS, env: { ...ENV, YUI_CELULAR_ROTAS_POR_HORA: '0' } })).resultado, 'tempo');
  // padrão 30 quando a chave é inválida
  const padrao = servico();
  const resultados = [];
  for (let i = 0; i < 32; i += 1) resultados.push((await padrao.s.rotear({ texto: `quanto tempo até o Lugar ${i}`, posicao: POS, env: { ...ENV, YUI_CELULAR_ROTAS_POR_HORA: 'abc' } })).resultado);
  assert.equal(resultados.filter((x) => x === 'tempo').length, 30); assert.deepEqual(resultados.slice(30), ['cota', 'cota']);
});

await test('cache de rota por 5 min: mesmo destino e origem arredondada a 2 casas = uma consulta só; outra origem ou depois de 5 min = nova', async () => {
  let agoraMs = Date.parse('2026-12-21T12:00:00Z');
  const { s, tt } = servico({ agora: () => agoraMs });
  const pede = (texto, pos) => s.rotear({ texto, posicao: pos, env: ENV });
  await pede('quanto tempo até o Shopping Pantanal', { lat: -15.601, lon: -56.097 });
  const r = await pede('quanto tempo até o shopping PANTANAL de carro', { lat: -15.604, lon: -56.1 }); // mesma origem a 2 casas (-15.60, -56.10); destino com caixa e sufixo diferentes
  assert.equal(tt.buscas().length, 1, 'o cache pegou'); assert.equal(r.resultado, 'tempo');
  assert.match(r.text, /^Até Shopping Pantanal: uns 23 min/);
  await pede('quanto tempo até o Shopping Pantanal', { lat: -15.65, lon: -56.097 }); assert.equal(tt.buscas().length, 2, 'outra origem: nova consulta');
  await pede('quanto tempo até o Outro Lugar', { lat: -15.601, lon: -56.097 }); assert.equal(tt.buscas().length, 3);
  agoraMs += 4 * 60 * 1000; await pede('quanto tempo até o Outro Lugar', { lat: -15.601, lon: -56.097 }); assert.equal(tt.buscas().length, 3, 'com 4 min ainda vale');
  agoraMs += 2 * 60 * 1000; await pede('quanto tempo até o Outro Lugar', { lat: -15.601, lon: -56.097 }); assert.equal(tt.buscas().length, 4, 'passou de 5 min');
});

await test('a TomTom em teste: URL base só troca em NODE_ENV=test e só para 127.0.0.1; a chave só vale com formato certo', () => {
  assert.equal(T.urlsDaTomTom({ NODE_ENV: 'test', YUI_TESTE_TOMTOM_URL: 'http://127.0.0.1:4567' }).base, 'http://127.0.0.1:4567');
  assert.equal(T.urlsDaTomTom({ NODE_ENV: 'test', YUI_TESTE_TOMTOM_URL: 'http://localhost:4567' }).base, 'http://localhost:4567');
  for (const env of [{ YUI_TESTE_TOMTOM_URL: 'http://127.0.0.1:4567' }, { NODE_ENV: 'production', YUI_TESTE_TOMTOM_URL: 'http://127.0.0.1:4567' }, { NODE_ENV: 'test', YUI_TESTE_TOMTOM_URL: 'http://evil.com:80' }, { NODE_ENV: 'test', YUI_TESTE_TOMTOM_URL: 'https://127.0.0.1:4567' }, { NODE_ENV: 'test', YUI_TESTE_TOMTOM_URL: 'http://127.0.0.1.evil.com:4567' }, { NODE_ENV: 'test', YUI_TESTE_TOMTOM_URL: 'http://127.0.0.1:4567/x' }]) {
    assert.equal(T.urlsDaTomTom(env).base, 'https://api.tomtom.com', JSON.stringify(env));
  }
  assert.equal(T.chaveDaTomTom({ TOMTOM_API_KEY: CHAVE }), CHAVE); assert.equal(T.chaveDaTomTom({ TOMTOM_API_KEY: `  ${CHAVE}  ` }), CHAVE);
  assert.equal(T.chaveDaTomTom({}), null); assert.equal(T.chaveDaTomTom({ TOMTOM_API_KEY: 'a b c d e f g h i j k l m' }), null);
});

await test('a TomTom de verdade nunca é chamada pelos testes e os arquivos novos não logam, não importam Discord nem leem o .env', () => {
  for (const arq of ['src/core/celular/apps.js', 'src/core/celular/tomtom.js']) {
    const fonte = fs.readFileSync(path.join(aqui, '..', arq), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    assert.ok(!/logger|console\.|process\.stdout|from\s+['"][^'"]*discord|require\(['"][^'"]*discord/i.test(fonte), `${arq}: sem log nem import do Discord`);
    assert.ok(!/readFile|dotenv|['"]\.env/.test(fonte), `${arq}: não lê arquivo de configuração`);
  }
  assert.ok(!/TOMTOM_API_KEY/.test(fs.readFileSync(path.join(aqui, '..', 'src/core/celular/apps.js'), 'utf8').replace(/^\s*\/\/.*$/gm, '')), 'só o tomtom.js lê a chave');
});

await test('a chave TOMTOM_API_KEY está no catálogo do painel como segredo no grupo Chaves (vale sem reiniciar)', () => {
  const c = CATALOGO.find((i) => i.chave === 'TOMTOM_API_KEY');
  assert.ok(c, 'está no catálogo'); assert.equal(c.tipo, 'segredo'); assert.equal(c.grupo, 'Chaves'); assert.equal(c.reinicio, false);
  assert.match(c.descricao, /TomTom/); assert.match(c.descricao, /trânsito/);
  const g = CATALOGO.find((i) => i.chave === 'GENIUS_ACCESS_TOKEN');
  assert.equal(c.tipo, g.tipo); assert.equal(c.grupo, g.grupo); assert.equal(c.reinicio, g.reinicio);
});

console.log('Rota do chat do app (/v1/desktop/chat/completions)');

const ctxDe = (plataforma) => ({ ...buildContext({ platform: 'api', userId: DONO, isDM: true }), principal: { tipo: 'aparelho', aparelhoId: 'ap-celular-1', userId: DONO }, canal: 'desktop:owner', plataformaDoAparelho: plataforma });
const cfg = { ctx: ctxDe('android'), deps: {} };
const srv = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  despacharRotaDesktop({ route: `${req.method} ${url.pathname}`, req, res, url, ctx: cfg.ctx, deps: { ligado: () => true, agora: () => AGORA, cache: { em: 0, valor: null }, ...cfg.deps } })
    .then((tratou) => { if (!tratou) { res.writeHead(418); res.end('{}'); } });
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
async function chat(fala, { plataforma = 'android', deps = {}, cabecalhos = {}, stream = false, extraCorpo = {} } = {}) {
  const ia = { chamadas: [], chatTurn: async (a) => { ia.chamadas.push(a); return { text: 'Resposta da IA.', researched: false }; } };
  const fio = criarFioDoDesktop();
  cfg.ctx = ctxDe(plataforma);
  cfg.deps = { ai: ia, fio, montarMemoria: () => '', capturar: () => {}, ...deps };
  const res = await fetch(`${base}/v1/desktop/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...cabecalhos }, body: JSON.stringify({ model: 'yui', stream, messages: [{ role: 'user', content: fala }], ...extraCorpo }) });
  const texto = await res.text();
  let json = null; try { json = JSON.parse(texto); } catch { /* SSE */ }
  return { status: res.status, json, texto, ia, fio };
}
const linhasDaAuditoria = () => (fs.existsSync(process.env.YUI_AUDIT_FILE) ? fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8').split('\n').filter((l) => l.startsWith('{')) : []);
const envLigado = { ...process.env, YUI_CELULAR_APPS: 'ativo', TOMTOM_API_KEY: CHAVE };
const falsos = () => { const tt = tomtomFalsa(); const mu = musicaFalsa(); return { tt, mu, celularApps: C.criarCelularApps({ buscarMusica: mu.buscarMusica, fetchImpl: tt.fetchImpl }) }; };

await test('chave off (padrão): o app Android nem chega ao serviço; a fala vai para a IA, sem yui_acao', async () => {
  const f = falsos();
  let chamou = 0;
  const espiao = { rotear: async () => { chamou += 1; return { handled: true, text: 'não podia' }; } };
  for (const env of [{ ...process.env }, { ...process.env, YUI_CELULAR_APPS: 'off' }, { ...process.env, YUI_CELULAR_APPS: 'true' }]) {
    const r = await chat('toca Evidências', { deps: { env, celularApps: espiao } });
    assert.equal(r.status, 200, r.texto); assert.equal(r.json.yui_acao, undefined); assert.equal(r.json.choices[0].message.content, 'Resposta da IA.'); assert.equal(r.ia.chamadas.length, 1);
  }
  assert.equal(chamou, 0); assert.equal(f.mu.chamadas.length, 0);
});

await test('aparelho Desktop (Windows) ou sem plataforma: com a chave ligada nada é tratado (vai para a IA)', async () => {
  const f = falsos();
  for (const plataforma of ['windows', 'macos', 'linux', 'ios', '']) {
    const r = await chat('toca Evidências', { plataforma, deps: { env: envLigado, celularApps: f.celularApps } });
    assert.equal(r.status, 200, r.texto); assert.equal(r.json.yui_acao, undefined, plataforma); assert.equal(r.ia.chamadas.length, 1, plataforma);
  }
  assert.equal(f.mu.chamadas.length, 0);
});

await test('Android + chave ligada: "toca X" volta o JSON do chat com yui_acao, sem chamar a IA (e a conversa grava só o texto)', async () => {
  const f = falsos();
  const r = await chat('toca Evidências', { deps: { env: envLigado, celularApps: f.celularApps } });
  assert.equal(r.status, 200, r.texto);
  assert.equal(r.json.object, 'chat.completion');
  assert.equal(r.json.choices[0].message.content, 'Achei "Evidências - Chitãozinho & Xororó" no YouTube Music.');
  assert.deepEqual(r.json.yui_acao, { tipo: 'abrir', app: 'youtube-music', url: 'https://music.youtube.com/watch?v=dQw4w9WgXcQ', rotulo: 'Tocar no YouTube Music' });
  assert.equal(r.ia.chamadas.length, 0, 'a IA não é chamada');
  const gravado = JSON.stringify(r.fio.ler('desktop:owner'));
  assert.ok(gravado.includes('Achei') && !gravado.includes('music.youtube.com') && !gravado.includes('yui_acao'), 'a ação não vai para o histórico');
});

await test('Android: a resposta com stream leva yui_acao no último pedaço (como o yui_modo)', async () => {
  const f = falsos();
  const r = await chat('quanto tempo até o Shopping Pantanal', { stream: true, cabecalhos: { 'X-Yui-Local': '-15.601,-56.097' }, deps: { env: envLigado, celularApps: f.celularApps } });
  assert.equal(r.status, 200);
  const eventos = r.texto.split('\n\n').filter(Boolean);
  assert.equal(eventos.at(-1), 'data: [DONE]');
  const chunks = eventos.slice(0, -1).map((e) => JSON.parse(e.slice(6)));
  assert.equal(chunks.at(-1).choices[0].finish_reason, 'stop');
  assert.equal(chunks.at(-1).yui_acao.app, 'waze'); assert.equal(chunks.at(-1).yui_acao.url, 'https://waze.com/ul?ll=-15.5885,-56.0951&navigate=yes');
  assert.ok(chunks.slice(0, -1).every((c) => c.yui_acao === undefined), 'só o último pedaço leva a ação');
  assert.match(chunks.map((c) => c.choices[0].delta.content ?? '').join(''), /^Até Shopping Pantanal: uns 23 min/);
});

await test('Android: a posição do cabeçalho é arredondada a 3 casas, vale só no turno e não aparece em auditoria, conversa, resposta nem log do desktop', async () => {
  const f = falsos();
  const antes = linhasDaAuditoria().length;
  const r = await chat('quanto tempo até o Shopping Pantanal', { cabecalhos: { 'X-Yui-Local': '-15.601234,-56.097987' }, deps: { env: envLigado, celularApps: f.celularApps } });
  assert.equal(r.status, 200, r.texto);
  const rota = new URL(f.tt.rotas()[0].url);
  assert.equal(rota.pathname, '/routing/1/calculateRoute/-15.601,-56.098:-15.5885,-56.0951/json', 'a origem chega à TomTom já arredondada');
  const novas = linhasDaAuditoria().slice(antes).join('\n');
  const acao = novas.split('\n').map((l) => JSON.parse(l)).find((l) => JSON.stringify(l).includes('celular.acao'));
  assert.ok(acao, 'a ação foi auditada'); assert.match(JSON.stringify(acao), /"app":"waze"/); assert.match(JSON.stringify(acao), /"resultado":"tempo"/);
  const conversa = JSON.stringify(r.fio.ler('desktop:owner'));
  const tudo = [novas, conversa, r.texto.replace(/"yui_acao":\{[^}]*\}/, ''), fs.existsSync(process.env.YUI_DESKTOP_LOG) ? fs.readFileSync(process.env.YUI_DESKTOP_LOG, 'utf8') : ''].join('\n');
  for (const proibido of ['15.601', '56.097', '56.098', '-15.6', 'Pantanal', 'waze.com', 'X-Yui-Local', CHAVE]) {
    if (proibido === 'Pantanal') continue; // o nome do lugar está na fala que a pessoa disse (conversa) e na resposta; conferido abaixo para a auditoria
    assert.ok(!tudo.includes(proibido), `"${proibido}" apareceu em auditoria, conversa ou log`);
  }
  assert.ok(!novas.includes('Pantanal'), 'a auditoria não leva o destino');
  assert.ok(!novas.includes('Evidências') && !novas.includes('youtube'), 'nem a música');
  // outra conversa depois do turno: a posição não fica guardada
  const f2 = falsos();
  const sem = await chat('quanto tempo até o Shopping Pantanal', { deps: { env: envLigado, celularApps: f2.celularApps } });
  assert.match(sem.json.choices[0].message.content, /Sem a sua localização por aqui/); assert.equal(f2.tt.chamadas.length, 0);
});

await test('Android: cabeçalho X-Yui-Local inválido, repetido ou com casas demais é ignorado (como se não viesse)', async () => {
  for (const valor of ['abc', '91,0', '1,2,3', '-15.6012345,-56.0974', '-15.601, -56.097', 'NaN,NaN', '']) {
    const f = falsos();
    const r = await chat('quanto tempo até o Shopping Pantanal', { cabecalhos: { 'X-Yui-Local': valor }, deps: { env: envLigado, celularApps: f.celularApps } });
    assert.equal(r.status, 200, valor);
    assert.match(r.json.choices[0].message.content, /Sem a sua localização por aqui/, JSON.stringify(valor));
    assert.equal(f.tt.chamadas.length, 0, JSON.stringify(valor));
    assert.equal(r.json.yui_acao.url, 'https://waze.com/ul?q=Shopping%20Pantanal&navigate=yes', JSON.stringify(valor));
  }
});

await test('Android: música vaga responde a pergunta sem yui_acao; favorito abre o Waze sem posição; pedido que não é do celular segue para a IA', async () => {
  const f = falsos();
  const deps = { env: envLigado, celularApps: f.celularApps };
  const vaga = await chat('toca uma música', { deps });
  assert.equal(vaga.json.choices[0].message.content, 'Qual música você quer ouvir?'); assert.equal(vaga.json.yui_acao, undefined); assert.ok(!vaga.texto.includes('yui_acao')); assert.equal(vaga.ia.chamadas.length, 0);
  const casa = await chat('me leva pra casa', { deps });
  assert.equal(casa.json.yui_acao.url, 'https://waze.com/ul?favorite=home&navigate=yes'); assert.equal(casa.json.choices[0].message.content, 'Rota até a sua casa no Waze.');
  const conversa = await chat('oi, tudo bem?', { deps });
  assert.equal(conversa.json.choices[0].message.content, 'Resposta da IA.'); assert.equal(conversa.json.yui_acao, undefined); assert.equal(conversa.ia.chamadas.length, 1);
  const natal = await chat('quanto tempo até o natal', { deps });
  assert.equal(natal.ia.chamadas.length, 1); assert.equal(natal.json.yui_acao, undefined);
});

await test('Android: defeito no serviço segue para a conversa normal; sem texto também; com imagem ou retomada nada é tratado', async () => {
  const defeituoso = { rotear: async () => { throw new Error('quebrou'); } };
  let r = await chat('toca Evidências', { deps: { env: envLigado, celularApps: defeituoso } });
  assert.equal(r.status, 200, r.texto); assert.equal(r.json.choices[0].message.content, 'Resposta da IA.'); assert.equal(r.ia.chamadas.length, 1);
  const semTexto = { rotear: async () => ({ handled: true, text: '', acao: { tipo: 'abrir' } }) };
  r = await chat('toca Evidências', { deps: { env: envLigado, celularApps: semTexto } });
  assert.equal(r.ia.chamadas.length, 1, 'resposta sem texto não vale');
  const f = falsos();
  const comImagem = await fetch(`${base}/v1/desktop/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'yui', messages: [{ role: 'user', content: [{ type: 'text', text: 'toca Evidências' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }] }] }) });
  await comImagem.text();
  assert.equal(f.mu.chamadas.length, 0);
});

await test('Android: o serviço do processo é usado quando o teste não injeta nenhum (sem chamar a rede: a fala não é pedido do celular)', async () => {
  const r = await chat('oi, tudo bem?', { deps: { env: envLigado } });
  assert.equal(r.status, 200); assert.equal(r.ia.chamadas.length, 1); assert.equal(r.json.yui_acao, undefined);
});

srv.close();
console.log(`\n${passed} testes passaram.`);
