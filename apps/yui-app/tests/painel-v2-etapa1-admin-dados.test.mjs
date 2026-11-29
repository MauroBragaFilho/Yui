// Painel v2, etapa 1 (admin-dados): confirmações do Admin e uso de ocupado/aviso nos botões que gravam.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { perguntaDeApagarLembranca, perguntaDeApagarTudo, perguntaDoBloqueio } from '../src/configLogic.ts';

const fonte = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('bloquear: título com o ID, consequência e verbo no botão', () => {
  const p = perguntaDoBloqueio('user', '123');
  assert.equal(p.titulo, 'Bloquear o usuário 123?');
  assert.equal(p.texto, 'Ele perde o acesso às funções da Yui.');
  assert.equal(p.sim, 'Bloquear');
  assert.equal(perguntaDoBloqueio('guild', '9').titulo, 'Bloquear o servidor 9?');
  assert.match(perguntaDoBloqueio('guild', '9').texto, /neste servidor/);
  assert.equal(perguntaDoBloqueio('channel', '8').titulo, 'Bloquear o canal 8?');
  assert.match(perguntaDoBloqueio('channel', '8').texto, /neste canal/);
});

test('apagar lembrança: avisa que não dá para desfazer', () => {
  const p = perguntaDeApagarLembranca(7, '55');
  assert.equal(p.titulo, 'Apagar esta lembrança?');
  assert.equal(p.texto, 'Esta ação não pode ser desfeita.');
  assert.equal(p.sim, 'Apagar');
});

test('apagar tudo: nome, ID, quantidade e consequência', () => {
  const p = perguntaDeApagarTudo('55', 'Ana', 3);
  assert.equal(p.titulo, 'Apagar todas as lembranças de Ana (55)?');
  assert.equal(p.texto, 'Serão apagadas 3 lembranças. Esta ação não pode ser desfeita.');
  assert.equal(p.sim, 'Apagar tudo');
  const s = perguntaDeApagarTudo('55');
  assert.match(s.titulo, /ID 55/);
  assert.match(s.texto, /todas as lembranças/);
});

test('AdminScreen: bans confirmam, memória apaga em vermelho, AutoMod usa o Chip do ui', () => {
  const s = fonte('../src/screens/AdminScreen.tsx');
  assert.match(s, /perguntaDoBloqueio\(tipo, alvo\)/);
  assert.match(s, /rodar\('ban'/);
  assert.match(s, /addBan\(tipo, alvo, motivo\)/, 'a ação usa o alvo copiado no toque');
  assert.match(s, /label="Apagar" variant="dangerOutline"/);
  assert.match(s, /perguntaDeApagarLembranca/);
  assert.match(s, /perguntaDeApagarTudo/);
  assert.match(s, /testID=\{`automod-\$\{g\.id\}-\$\{o\.mode\}`\}[\s\S]{0,200}repetir=\{false\}/);
  assert.doesNotMatch(s, /styles\.chipOn/);
});

test('AdminConfig: useOcupado + useAviso, chips sem repetir', () => {
  const s = fonte('../src/screens/AdminConfig.tsx');
  assert.match(s, /useOcupado\(\)/);
  assert.match(s, /useAviso\(\)/);
  assert.equal((s.match(/repetir=\{false\}/g) ?? []).length, 3);
  assert.doesNotMatch(s, /setBusy|setMsg/);
});

test('AdminGuildExtras: useAcao usa ocupado e aviso; chips de frequência sem repetir', () => {
  const s = fonte('../src/screens/AdminGuildExtras.tsx');
  assert.match(s, /useOcupado\(\)/);
  assert.match(s, /useAviso\(\)/);
  assert.match(s, /canal-freq-[\s\S]{0,160}repetir=\{false\}/);
  assert.doesNotMatch(s, /setBusy|setMsg/);
});
