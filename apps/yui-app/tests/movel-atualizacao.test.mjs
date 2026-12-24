// Atualização sozinha das telas do celular (Central, Lembretes, Chat e Memória), teclado e tema sempre escuro no Android.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { criarLeituras, criarVigia, ESPACO_MINIMO_MS, INTERVALO_CENTRAL_MS, INTERVALO_LEMBRETES_MS } from '../movel/atualizacaoLogic.ts';

const ler = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const telas = readdirSync(new URL('../movel/telas/', import.meta.url)).filter((f) => f.endsWith('Tela.tsx'));

/** Relógio falso: nada de espera real. */
function bancada(intervaloMs = null) {
  let agora = 1_000_000;
  let marcados = [];
  let leituras = 0;
  const vigia = criarVigia({
    recarregar: () => { leituras += 1; },
    agora: () => agora,
    repetir: (fn, ms) => { const m = { fn, ms, em: agora + ms }; marcados.push(m); return () => { marcados = marcados.filter((x) => x !== m); }; },
    intervaloMs,
  });
  const passar = (ms) => {
    const fim = agora + ms;
    for (;;) {
      const proximo = marcados.filter((m) => m.em <= fim).sort((a, b) => a.em - b.em)[0];
      if (!proximo) break;
      agora = proximo.em;
      proximo.em += proximo.ms;
      proximo.fn();
    }
    agora = fim;
  };
  return { vigia, passar, leituras: () => leituras, relogios: () => marcados.length };
}

test('abrir o app não lê duas vezes: a tela já carregou ao nascer', () => {
  const b = bancada();
  b.vigia.mudou(true, true);
  assert.equal(b.leituras(), 0);
});

test('entrar na aba recarrega; continuar nela não recarrega de novo', () => {
  const b = bancada();
  b.vigia.mudou(false, true);
  b.passar(ESPACO_MINIMO_MS);
  b.vigia.mudou(true, true);
  assert.equal(b.leituras(), 1);
  b.vigia.mudou(true, true);
  assert.equal(b.leituras(), 1);
});

test('trocar de aba depressa, dentro do espaço mínimo, não repete a leitura', () => {
  const b = bancada();
  b.passar(10_000);
  b.vigia.mudou(true, true);
  b.vigia.mudou(false, true);
  b.passar(ESPACO_MINIMO_MS - 1);
  b.vigia.mudou(true, true);
  assert.equal(b.leituras(), 1);
});

test('voltar o app para a frente recarrega só a aba que está à vista', () => {
  const visivel = bancada();
  const escondida = bancada();
  for (const [b, ativa] of [[visivel, true], [escondida, false]]) {
    b.vigia.mudou(ativa, true);
    b.vigia.mudou(ativa, false);
    b.passar(60_000);
    b.vigia.mudou(ativa, true);
  }
  assert.equal(visivel.leituras(), 1);
  assert.equal(escondida.leituras(), 0);
});

test('com intervalo, relê enquanto está à vista e para ao sair da aba, ir para segundo plano ou encerrar', () => {
  const b = bancada(INTERVALO_CENTRAL_MS);
  b.vigia.mudou(true, true);
  b.passar(INTERVALO_CENTRAL_MS * 3);
  assert.equal(b.leituras(), 3);
  b.vigia.mudou(false, true);
  assert.equal(b.relogios(), 0);
  b.passar(INTERVALO_CENTRAL_MS * 5);
  assert.equal(b.leituras(), 3);
  b.vigia.mudou(true, true);
  assert.equal(b.leituras(), 4);
  b.vigia.mudou(true, false);
  assert.equal(b.relogios(), 0, 'em segundo plano nada roda');
  b.vigia.mudou(true, true);
  b.vigia.encerrar();
  assert.equal(b.relogios(), 0);
});

test('sem intervalo não fica nenhum relógio ligado', () => {
  const b = bancada();
  b.vigia.mudou(true, true);
  assert.equal(b.relogios(), 0);
});

test('a Central confere mais vezes que os Lembretes, e nenhuma martela o servidor', () => {
  assert.ok(INTERVALO_CENTRAL_MS >= 15_000 && INTERVALO_CENTRAL_MS <= 60_000);
  assert.ok(INTERVALO_LEMBRETES_MS >= INTERVALO_CENTRAL_MS);
});

test('leituras: só a mais nova vale', () => {
  const l = criarLeituras();
  const a = l.comecar(false);
  const b = l.comecar(false);
  assert.equal(l.vale(a), false);
  assert.equal(l.vale(b), true);
});

test('leituras: a automática espera a que está em curso, e a pedida pela pessoa sempre começa', () => {
  const l = criarLeituras();
  const primeira = l.comecar(false);
  assert.equal(l.comecar(true), null, 'não atropela quem está carregando');
  assert.equal(l.vale(primeira), true, 'o erro da primeira ainda aparece');
  l.terminar(primeira);
  const automatica = l.comecar(true);
  assert.equal(typeof automatica, 'number');
  assert.equal(typeof l.comecar(false), 'number');
  assert.equal(l.vale(automatica), false);
});

test('leituras: apagar um item invalida a leitura a caminho (o item não volta) e libera a próxima', () => {
  const l = criarLeituras();
  const aCaminho = l.comecar(true);
  assert.equal(l.invalidar(), true, 'havia leitura em curso: a tela precisa ler de novo');
  assert.equal(l.vale(aCaminho), false);
  l.terminar(aCaminho); // chegou atrasada: não atrapalha
  assert.equal(l.invalidar(), false, 'sem leitura em curso não precisa reler');
  assert.equal(typeof l.comecar(true), 'number');
});

test('toda mudança que invalida uma leitura em curso lê de novo (apagar no meio de uma busca não perde a busca)', () => {
  for (const f of telas) {
    const fonte = ler(`../movel/telas/${f}`);
    const invalida = fonte.match(/leituras\.invalidar\(\)/g)?.length ?? 0;
    assert.equal(fonte.match(/const reler = leituras\.invalidar\(\);/g)?.length ?? 0, invalida, f);
    assert.equal(fonte.match(/if \(reler\) void carregar\(/g)?.length ?? 0, invalida, f);
  }
});

// ───────── teclado e abas ─────────

test('toda tela com campo de texto usa a TelaComTeclado, e ninguém usa o KeyboardAvoidingView por fora', () => {
  const comCampo = telas.filter((f) => /<(TextInput|CampoChave)\b/.test(ler(`../movel/telas/${f}`))); // a CampoChave tem um TextInput dentro
  assert.deepEqual([...comCampo].sort(), ['ChatTela.tsx', 'ContaTela.tsx', 'LembretesTela.tsx', 'MemoriaTela.tsx', 'PareamentoTela.tsx']);
  for (const f of comCampo) assert.match(ler(`../movel/telas/${f}`), /<TelaComTeclado\b/, f);
  for (const f of telas) assert.doesNotMatch(ler(`../movel/telas/${f}`), /KeyboardAvoidingView/, f);
});

test('a TelaComTeclado age também no Android e conta a margem de cima', () => {
  const uso = /<KeyboardAvoidingView[^>]*>/.exec(ler('../movel/ui.tsx'))?.[0] ?? '';
  assert.match(uso, /behavior="padding"/);
  assert.match(uso, /keyboardVerticalOffset=\{top\}/);
});

test('o app diz a cada aba se ela está à vista', () => {
  const app = ler('../App.native.tsx');
  for (const [tela, aba] of [['ChatTela', 'chat'], ['CentralTela', 'central'], ['LembretesTela', 'lembretes'], ['MemoriaTela', 'memoria']]) {
    assert.ok(app.includes(`<${tela} ativa={aba === '${aba}'} />`), tela);
    assert.match(ler(`../movel/telas/${tela}.tsx`), /useAtualizarAVista\(ativa,/, tela);
  }
});

// ───────── tema sempre escuro no Android ─────────
const { aplicarTemaEscuro } = createRequire(import.meta.url)('../plugins/tema-escuro-android.js');
const estilosDoExpo = () => ({
  resources: {
    style: [
      { $: { name: 'AppTheme', parent: 'Theme.AppCompat.DayNight.NoActionBar' }, item: [{ $: { name: 'colorPrimary' }, _: '@color/colorPrimary' }, { $: { name: 'android:enforceNavigationBarContrast' }, _: 'true' }] },
      { $: { name: 'Theme.App.SplashScreen', parent: 'AppTheme' }, item: [] },
    ],
  },
});

test('tema: pai sempre escuro e barra de botões sem o fundo claro, sem perder o que já havia', () => {
  const xml = aplicarTemaEscuro(estilosDoExpo());
  const [tema, abertura] = xml.resources.style;
  assert.equal(tema.$.parent, 'Theme.AppCompat.NoActionBar');
  const itens = Object.fromEntries(tema.item.map((i) => [i.$.name, i._]));
  assert.deepEqual(itens, { colorPrimary: '@color/colorPrimary', 'android:enforceNavigationBarContrast': 'false', 'android:windowLightNavigationBar': 'false' });
  assert.equal(tema.item.length, 3, 'não repete o item');
  assert.equal(abertura.$.parent, 'AppTheme');
  assert.equal(xml.resources.$['xmlns:tools'], 'http://schemas.android.com/tools');
});

test('tema: aplicar duas vezes dá no mesmo, e sem o tema esperado falha alto', () => {
  const uma = aplicarTemaEscuro(estilosDoExpo());
  const copia = structuredClone(uma);
  assert.deepEqual(aplicarTemaEscuro(uma), copia);
  assert.throws(() => aplicarTemaEscuro({ resources: { style: [] } }), /AppTheme/);
});

test('tema: o plugin está ligado no app.json', () => {
  const app = JSON.parse(ler('../app.json'));
  assert.ok(app.expo.plugins.includes('./plugins/tema-escuro-android'));
  assert.equal(app.expo.userInterfaceStyle, 'dark');
});
