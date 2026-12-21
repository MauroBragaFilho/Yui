// Ações da Yui no celular (abrir YouTube Music e Waze) e posição só para rota: lógica pura, sem rede e sem Android.
import test from 'node:test';
import assert from 'node:assert/strict';
import { avisoDeFalhaAoAbrir, cabecalhoDeLocal, opcaoLigada, pareceRota, validarAcao } from '../movel/acoesLogic.ts';

const musica = (url) => ({ tipo: 'abrir', app: 'youtube-music', url, rotulo: 'Tocar no YouTube Music' });
const waze = (url) => ({ tipo: 'abrir', app: 'waze', url, rotulo: 'Abrir no Waze' });

test('validarAcao: aceita as 6 formas do contrato', () => {
  const boas = [
    musica('https://music.youtube.com/watch?v=dQw4w9WgXcQ'),
    musica('https://music.youtube.com/search?q=' + encodeURIComponent('Legião Urbana - Tempo Perdido')),
    waze('https://waze.com/ul?ll=-15.601,-56.097&navigate=yes'),
    waze('https://waze.com/ul?q=' + encodeURIComponent('Shopping Pantanal, Cuiabá') + '&navigate=yes'),
    waze('https://waze.com/ul?favorite=home&navigate=yes'),
    waze('https://waze.com/ul?favorite=work&navigate=yes'),
  ];
  for (const b of boas) assert.deepEqual(validarAcao(b), b, b.url);
  assert.ok(validarAcao(waze('https://waze.com/ul?ll=-15.601234,56.097654&navigate=yes')), '6 casas valem');
});

test('validarAcao: recusa o que foge do contrato', () => {
  const ruins = [
    musica('http://music.youtube.com/watch?v=dQw4w9WgXcQ'),
    musica('https://www.youtube.com/watch?v=dQw4w9WgXcQ'),
    musica('https://music.youtube.com.evil.com/watch?v=dQw4w9WgXcQ'),
    musica('https://music.youtube.com:8443/watch?v=dQw4w9WgXcQ'),
    musica('https://user:senha@music.youtube.com/watch?v=dQw4w9WgXcQ'),
    musica('https://music.youtube.com/watch?v=dQw4w9WgXcQ#x'),
    musica('https://music.youtube.com/watch?v=curto'),
    musica('https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=x'),
    musica('https://music.youtube.com/search?q='),
    musica('https://music.youtube.com/search?q=' + encodeURIComponent('a'.repeat(201))),
    musica('https://music.youtube.com/search?q=a b'),
    musica('https://music.youtube.com/search?q=%E0%A4%A'),
    musica('https://music.youtube.com/search?q=' + 'a'.repeat(700)),
    musica('javascript:alert(1)'),
    musica('intent://x#Intent;scheme=https;end'),
    waze('https://waze.com/ul?ll=91,0&navigate=yes'),
    waze('https://waze.com/ul?ll=0,181&navigate=yes'),
    waze('https://waze.com/ul?ll=-15.1234567,-56.1&navigate=yes'),
    waze('https://waze.com/ul?ll=abc,def&navigate=yes'),
    waze('https://waze.com/ul?ll=-15.6,-56.1'),
    waze('https://waze.com/ul?favorite=gym&navigate=yes'),
    waze('https://www.waze.com/ul?favorite=home&navigate=yes'),
    waze('https://waze.com/ul?favorite=home&navigate=yes#a'),
    waze('https://waze.com:444/ul?favorite=home&navigate=yes'),
    waze('https://waze.com/ul?q=x&navigate=yes&extra=1'),
    // app e host trocados
    { ...musica('https://waze.com/ul?favorite=home&navigate=yes') },
    { ...waze('https://music.youtube.com/watch?v=dQw4w9WgXcQ') },
    // rótulo fora dos dois, tipo e app desconhecidos
    { ...waze('https://waze.com/ul?favorite=home&navigate=yes'), rotulo: 'Clique aqui' },
    { ...waze('https://waze.com/ul?favorite=home&navigate=yes'), rotulo: 'Tocar no YouTube Music' },
    { ...waze('https://waze.com/ul?favorite=home&navigate=yes'), tipo: 'executar' },
    { ...waze('https://waze.com/ul?favorite=home&navigate=yes'), app: 'maps' },
  ];
  for (const r of ruins) assert.equal(validarAcao(r), null, String(r.url));
  for (const v of [null, undefined, 'x', 42, [], {}, { tipo: 'abrir', app: 'waze' }, { ...waze(5) }]) assert.equal(validarAcao(v), null);
});

test('validarAcao: devolve só os 4 campos e a URL de até 600 caracteres', () => {
  const r = validarAcao({ ...waze('https://waze.com/ul?favorite=work&navigate=yes'), extra: 'x', senha: '1' });
  assert.deepEqual(Object.keys(r).sort(), ['app', 'rotulo', 'tipo', 'url']);
  const q = encodeURIComponent('a'.repeat(200));
  assert.ok(validarAcao(musica('https://music.youtube.com/search?q=' + q)), '200 caracteres cabem');
});

test('pareceRota: pedidos de rota', () => {
  for (const t of [
    'quanto tempo até o shopping?',
    'quanto tempo até Cuiabá',
    'qnt tempo ate o shopping',
    'qto tmp leva pra chegar no centro',
    'Quanto tempo leva pra chegar no aeroporto',
    'quanto tempo demora para ir até a casa da minha mãe',
    'quanto tempo leva pro centro',
    'yui, quanto tempo vou levar até o trabalho',
    'oi yui, por favor, quanto tempo até o mercado',
    'me leva pra casa',
    'me leve ao centro',
    'Como chego na rodoviária?',
    'como eu chego no centro',
    'rota pra Chapada dos Guimarães',
    'quanto demora até o aeroporto',
    'quanto tempo leva pra ir ao mercado',
    'quanto tempo eu levo daqui até o centro',
    'rota de carro pra Várzea Grande',
    'no waze, me leva pro centro',
    'navegue pra rodoviária',
    'quanto tempo até Cuiabá amanhã',
    'Quanto tempo até Várzea Grande dia 25?',
    'quanto tempo até a UFMT às 18h',
    'abre o waze no trabalho',
    'navega até o mercado',
    'navega pro trabalho',
    'me leva pro trabalho',
  ]) assert.equal(pareceRota(t), true, t);
});

test('pareceRota: gatilhos que o servidor não trata, meio da frase e conversa comum não são rota', () => {
  for (const t of [
    'abre o waze',
    'abre o aplicativo do Waze',
    'o waze está ruim hoje',
    'como vou até o centro',
    'quero ir ao centro',
    'quero ir pro centro',
    'qual o tempo até o trabalho',
    'em quanto tempo chego no mercado',
    'quanto falta pra chegar em casa',
    'abre o Waze pra mim',
    'quanto tempo até o jogo acabar',
    'quanto tempo até a reunião',
    'como chego no nível 50',
    'me leva pro Discord',
    'quanto tempo até o show',
    'isso vai me levar a lugar nenhum',
    'quanto tempo até o natal',
    'quanto tempo falta pra sexta',
    'quanto tempo até as 18h',
    'quanto tempo até as 18:30',
    'quanto tempo até o feriado',
    'quanto tempo até segunda-feira',
    'quanto tempo até amanhã',
    'quanto tempo falta pro show',
    'quanto tempo você está ligada',
    'quanto tempo leva pra cozinhar arroz',
    'quanto tempo demora para cozinhar arroz',
    'quanto tempo leva pra assar um bolo',
    'quanto tempo até meu salário cair',
    'toca uma música',
    'oi yui',
    '',
    '   ',
  ]) assert.equal(pareceRota(t), false, t);
  assert.equal(pareceRota(null), false);
  assert.equal(pareceRota(42), false);
});

test('cabecalhoDeLocal: 3 casas, faixa válida e nada de lixo', () => {
  assert.equal(cabecalhoDeLocal(-15.60123, -56.09777), '-15.601,-56.098');
  assert.equal(cabecalhoDeLocal(0, 0), '0.000,0.000');
  assert.equal(cabecalhoDeLocal(-0.0001, 10), '0.000,10.000', 'sem -0.000');
  assert.equal(cabecalhoDeLocal(90, 180), '90.000,180.000');
  for (const [a, o] of [[91, 0], [0, 181], [-91, 0], [0, -181], [NaN, 0], [0, Infinity], ['1', '2'], [null, 0], [undefined, undefined]]) {
    assert.equal(cabecalhoDeLocal(a, o), null, `${a},${o}`);
  }
});

test('opcaoLigada: sem valor guardado vale ligada; 0 desliga; 1 liga', () => {
  assert.equal(opcaoLigada(null), true);
  assert.equal(opcaoLigada(undefined), true);
  assert.equal(opcaoLigada('0'), false);
  assert.equal(opcaoLigada('1'), true);
  assert.equal(opcaoLigada('lixo'), true);
  assert.equal(opcaoLigada(null, false), false);
});

test('avisoDeFalhaAoAbrir: frase curta com o nome do app', () => {
  assert.equal(avisoDeFalhaAoAbrir('waze'), 'Não consegui abrir o Waze. Ele está instalado?');
  assert.equal(avisoDeFalhaAoAbrir('youtube-music'), 'Não consegui abrir o YouTube Music. Ele está instalado?');
});

test('ChatTela: o primeiro plano é conferido depois de ler a opção, logo antes de abrir', async () => {
  const { readFileSync } = await import('node:fs');
  const fonte = readFileSync(new URL('../movel/telas/ChatTela.tsx', import.meta.url), 'utf8');
  const leitura = fonte.indexOf('await lerOpcao(CHAVE_ABRIR_SOZINHA)');
  const conferencia = fonte.indexOf("AppState.currentState === 'active'");
  assert.ok(leitura > 0 && conferencia > leitura, 'a conferência de AppState vem depois da leitura assíncrona');
});
