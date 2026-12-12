// Painel v2, etapa 6 (ajustes finos): Arquivos com seleção em lote e nome em duas linhas no celular, Lembretes com as ações num menu, e o seletor de
// canal e cargo com busca (sem rolagem aninhada e sem cortar em 80). Execução: npm test (dentro de apps/yui-app).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { alternarSelecao, avisoDoLote, emLote, perguntaDeApagarEmLote, perguntaDeEsvaziar, podarSelecao, resumoDaSelecao } from '../src/filesLogic.ts';
import { filtrarOpcoes, OPCOES_POR_VEZ, resumoDaEscolha } from '../src/pickerLogic.ts';

const raiz = path.resolve(import.meta.dirname, '..');
const ler = (rel) => fs.readFileSync(path.join(raiz, rel), 'utf8').replace(/\r\n/g, '\n');

// ───────── Arquivos: seleção em lote ─────────
test('seleção: marca e desmarca na ordem, tira o que sumiu da lista e resume em português', () => {
  let s = [];
  s = alternarSelecao(s, 'C:\\a.mkv');
  s = alternarSelecao(s, 'C:\\b.mkv');
  assert.deepEqual(s, ['C:\\a.mkv', 'C:\\b.mkv']);
  s = alternarSelecao(s, 'C:\\a.mkv');
  assert.deepEqual(s, ['C:\\b.mkv']);
  assert.deepEqual(podarSelecao(['x', 'y', 'z'], ['y', 'z', 'w']), ['y', 'z']);
  assert.equal(resumoDaSelecao(0), 'Nenhum selecionado');
  assert.equal(resumoDaSelecao(1), '1 selecionado');
  assert.equal(resumoDaSelecao(20), '20 selecionados');
});

test('confirmações do lote: apagar vai para a lixeira (dá para restaurar); esvaziar a lixeira não tem volta', () => {
  const um = perguntaDeApagarEmLote(1);
  assert.equal(um.titulo, 'Apagar 1 item?');
  assert.match(um.texto, /Ele vai para a lixeira e dá para restaurar/);
  const vinte = perguntaDeApagarEmLote(20);
  assert.equal(vinte.titulo, 'Apagar 20 itens?');
  assert.match(vinte.texto, /Eles vão para a lixeira/);
  assert.equal(vinte.sim, 'Apagar');
  const e = perguntaDeEsvaziar(3);
  assert.equal(e.titulo, 'Esvaziar a lixeira?');
  assert.match(e.texto, /3 itens serão apagados permanentemente\. Isso não pode ser desfeito\./);
  assert.match(perguntaDeEsvaziar(1).texto, /1 item será apagado permanentemente/);
  assert.equal(e.sim, 'Esvaziar');
});

test('lote: um de cada vez, segue depois de uma falha, avisa o progresso e diz o resultado com o motivo do primeiro erro', async () => {
  const ordem = [];
  let emAndamento = 0; let maximo = 0;
  const progresso = [];
  const r = await emLote(['/p/a', '/p/b', '/p/c', '/p/d'], async (c) => {
    emAndamento += 1; maximo = Math.max(maximo, emAndamento);
    await new Promise((ok) => setTimeout(ok, 5));
    ordem.push(c);
    emAndamento -= 1;
    if (c === '/p/b') throw new Error('Arquivo em uso.');
    if (c === '/p/d') throw new Error('Sem permissão.');
  }, (feitos, total) => progresso.push([feitos, total]));
  assert.deepEqual(ordem, ['/p/a', '/p/b', '/p/c', '/p/d'], 'na ordem, e continuou depois do erro');
  assert.equal(maximo, 1, 'nunca dois ao mesmo tempo (não sobrecarrega o servidor)');
  assert.deepEqual(progresso, [[1, 4], [2, 4], [3, 4], [4, 4]]);
  assert.equal(r.feitos, 2);
  assert.deepEqual(r.falhas.map((f) => f.caminho), ['/p/b', '/p/d']);
  const aviso = avisoDoLote(r, { um: 'enviado para a lixeira', varios: 'enviados para a lixeira' });
  assert.equal(aviso.tipo, 'erro');
  assert.equal(aviso.texto, '2 de 4 enviados para a lixeira. 2 itens não deram certo (o primeiro: b: Arquivo em uso.)');
  assert.deepEqual(avisoDoLote({ feitos: 3, falhas: [] }, { um: 'enviado para a lixeira', varios: 'enviados para a lixeira' }), { tipo: 'ok', texto: '3 itens enviados para a lixeira.' });
  assert.deepEqual(avisoDoLote({ feitos: 1, falhas: [] }, { um: 'apagado de vez', varios: 'apagados de vez' }), { tipo: 'ok', texto: '1 item apagado de vez.' });
  assert.equal(avisoDoLote({ feitos: 0, falhas: [{ caminho: 'C:\\x\\y.txt', erro: 'Falhou.' }] }, { um: 'a', varios: 'b' }).texto, '1 item não deu certo (o primeiro: y.txt: Falhou.)');
  assert.deepEqual(await emLote([], async () => { throw new Error('nunca'); }), { feitos: 0, falhas: [] });
});

test('a tela de Arquivos: modo Selecionar com barra de ações, apagar em lote com a confirmação do tema e esvaziar a lixeira', () => {
  const t = ler('src/screens/FilesScreen.tsx');
  assert.match(t, /testID="files-selecionar" label=\{selecionando \? 'Concluir seleção' : 'Selecionar'\}/);
  assert.match(t, /testID="files-barra-selecao"/);
  for (const id of ['files-selecionar-tudo', 'files-selecao-limpar', 'files-apagar-lote', 'files-esvaziar-lixeira']) assert.ok(t.includes(`testID="${id}"`), id);
  assert.match(t, /confirmAction\(q\.titulo, q\.texto, \(\) => \{ apagarSelecionados\(\); \}, q\.sim\)/, 'apagar só depois da confirmação');
  assert.match(t, /confirmAction\(q\.titulo, q\.texto, \(\) => \{ esvaziarLixeira\(\); \}, q\.sim\)/);
  assert.match(t, /emLote\(alvos, \(c\) => client\.bds\.remove\(c\)/, 'apagar pela MESMA rota de antes (vai para a lixeira)');
  assert.match(t, /emLote\(alvos, \(c\) => client\.bds\.purge\(c\)/, 'esvaziar pela mesma rota de apagar de vez');
  assert.match(t, /setSelecao\(\[\]\); setSelecionando\(false\);/, 'trocar de aba sai da seleção');
  assert.match(t, /setFound\(null\); setSelecao\(\[\]\);/, 'trocar de pasta limpa a seleção');
  assert.match(t, /selecionando \? setSelecao\(\(s\) => alternarSelecao\(s, it\.path\)\)/, 'tocar na linha marca em vez de abrir');
  // a ação segue disponível por arquivo (renomear, baixar, apagar um)
  for (const id of ['files-delete', 'files-delete-ok', 'files-rename-ok', 'files-purge-ok', 'files-restore', 'files-open']) assert.ok(t.includes(`testID="${id}"`), id);
});

test('no celular o nome ocupa até duas linhas e o tamanho e a data vão para uma segunda linha; no PC fica como antes', () => {
  const t = ler('src/screens/FilesScreen.tsx');
  assert.match(t, /const \{ compacto \} = useLayout\(\);/);
  assert.match(t, /<Text style=\{styles\.name\} numberOfLines=\{compacto \? 2 : 1\}>\{it\.name\}<\/Text>/);
  assert.match(t, /\{compacto \? <Text testID="files-meta-linha"/);
  assert.match(t, /\{!compacto && !it\.isDir \? <Text style=\{styles\.meta\}>\{formatBytes\(it\.size\)\}<\/Text> : null\}/);
  assert.match(t, /\{!compacto \? <Text style=\{\[styles\.meta, styles\.metaDate\]\}>/);
});

// ───────── Lembretes: ações num menu ─────────
test('Lembretes: a linha mostra só o texto e o horário; as ações (adiar e apagar) ficam num menu "⋮", e apagar ainda confirma', () => {
  const t = ler('src/screens/RemindersScreen.tsx');
  const linha = t.slice(t.indexOf('const Row = '), t.indexOf('  return (\n    <View style={styles.root}>'));
  assert.match(linha, /<IconButton testID=\{`reminder-menu-\$\{r\.id\}`\} icon="more_vert"/);
  assert.doesNotMatch(linha, /<Button label="\+30 min"|<Button label="\+1 h"|<Button label="Amanhã 9h"/, 'sem a fileira de 4 botões na linha');
  for (const rotulo of ['Adiar 30 minutos', 'Adiar 1 hora', 'Adiar para amanhã às 9h', "label: 'Apagar'"]) assert.ok(linha.includes(rotulo), rotulo);
  assert.match(linha, /client\.reminders\.snooze\(r\.id, \{ minutes: 30 \}\)/);
  assert.match(linha, /client\.reminders\.snooze\(r\.id, \{ minutes: 60 \}\)/);
  assert.match(linha, /client\.reminders\.snooze\(r\.id, \{ when: 'amanhã às 9h' \}\)/);
  assert.match(linha, /testID: 'reminder-delete', onPress: \(\) => setConfirm\(r\.id\)/, 'Apagar só pede a confirmação');
  assert.match(linha, /testID="reminder-delete-ok" label="Apagar mesmo"[\s\S]*?client\.reminders\.remove\(r\.id\)/, 'a confirmação "Apagar mesmo" segue igual');
  const ui = ler('src/components/ui.tsx');
  assert.match(ui, /export function ListaDeAcoes/);
  assert.match(ui, /role: 'menu'/);
});

// ───────── Seletor com busca ─────────
const canais = (n) => Array.from({ length: n }, (_, i) => ({ id: String(1000 + i), label: `#canal-${i + 1}` }));

test('busca do seletor: sem acento, ignora # e @, limita e diz quantos faltam', () => {
  const todas = [{ id: '1', label: '#geral' }, { id: '2', label: '#avisos-é' }, { id: '3', label: '@Moderação' }, { id: '4', label: '@Admin' }];
  assert.deepEqual(filtrarOpcoes(todas, 'geral').itens.map((o) => o.id), ['1']);
  assert.deepEqual(filtrarOpcoes(todas, '#geral').itens.map((o) => o.id), ['1']);
  assert.deepEqual(filtrarOpcoes(todas, 'moderacao').itens.map((o) => o.id), ['3'], 'sem acento');
  assert.deepEqual(filtrarOpcoes(todas, '@adm').itens.map((o) => o.id), ['4']);
  assert.deepEqual(filtrarOpcoes(todas, 'zzz'), { itens: [], total: 0, restantes: 0 });
  assert.equal(filtrarOpcoes(todas, '').total, 4);
});

test('nada é cortado em silêncio: com 200 cargos todos são alcançáveis (por "Mostrar mais" e pela busca), não só os 80 primeiros', () => {
  const cargos = canais(200);
  const primeira = filtrarOpcoes(cargos, '');
  assert.equal(primeira.itens.length, OPCOES_POR_VEZ);
  assert.equal(primeira.restantes, 200 - OPCOES_POR_VEZ);
  assert.equal(filtrarOpcoes(cargos, '', 200).itens.length, 200, 'mostrando tudo, são os 200');
  assert.deepEqual(filtrarOpcoes(cargos, 'canal-150').itens.map((o) => o.label), ['#canal-150'], 'o de número 150 se acha pela busca (o corte antigo escondia a partir do 81)');
  assert.equal(filtrarOpcoes(cargos, 'canal-15').total, 11, 'canal-15 e canal-150 a 159');
});

test('o campo fechado mostra a escolha, o "nenhum" ou diz que o valor guardado saiu da lista', () => {
  const o = [{ id: '1', label: '#geral' }];
  assert.equal(resumoDaEscolha(o, '1'), '#geral');
  assert.equal(resumoDaEscolha(o, null), 'Nenhum');
  assert.equal(resumoDaEscolha(o, null, 'Sem cargo'), 'Sem cargo');
  assert.equal(resumoDaEscolha(o, '999'), 'Escolhido (não está mais na lista)');
});

test('canal e cargo usam o SearchablePicker: sem rolagem aninhada, sem corte em 80, e a busca só aparece quando a lista é longa', () => {
  const picker = ler('src/components/SearchablePicker.tsx');
  assert.doesNotMatch(picker, /ScrollView|nestedScrollEnabled|maxHeight/, 'nenhuma rolagem dentro da rolagem da página');
  assert.match(picker, /options\.length > OPCOES_PARA_BUSCAR \? \(\s*<TextField/);
  assert.match(picker, /Mostrar mais \(faltam \$\{achados\.restantes\}\)/);
  assert.match(picker, /accessibilityState=\{\{ expanded: aberto \}\}/);
  const canal = ler('src/components/ChannelPicker.tsx');
  assert.match(canal, /<SearchablePicker/);
  assert.doesNotMatch(canal, /ScrollView|maxHeight/);
  const guild = ler('src/screens/AdminGuild.tsx');
  assert.match(guild, /function RolePicker[\s\S]*?<SearchablePicker titulo="Cargo a mencionar"/);
  assert.doesNotMatch(guild, /slice\(0, 80\)|nestedScrollEnabled|maxHeight: 150/, 'o corte em 80 e a rolagem de 150 px acabaram');
  assert.match(guild, /noneLabel="Sem cargo"/);
  // as mesmas opções de antes: canais com # e cargos com @, e o "Nenhum" onde havia
  assert.match(canal, /label: `#\$\{c\.name\}`/);
  assert.match(guild, /label: `@\$\{r\.name\}`/);
  assert.match(canal, /noneLabel=\{allowNone \? 'Nenhum' : undefined\}/);
  for (const arq of ['src/screens/AdminGuild.tsx', 'src/screens/AdminGuildExtras.tsx']) assert.ok(!/nestedScrollEnabled/.test(ler(arq)), arq);
});

test('os ids de teste dos seletores continuam (pick-*, yt-pick, tw-pick, canal-pick, pick-atualizacoes) e as opções ganham o id do canal', () => {
  const guild = ler('src/screens/AdminGuild.tsx');
  assert.match(guild, /testID=\{`pick-\$\{type\}`\}/);
  assert.match(guild, /testID="yt-pick"/);
  assert.match(guild, /testID="tw-pick"/);
  assert.match(ler('src/screens/AdminGuildExtras.tsx'), /testID="canal-pick"/);
  assert.match(ler('src/screens/AdminGuildExtras.tsx'), /testID="pick-atualizacoes"/);
  assert.match(ler('src/components/SearchablePicker.tsx'), /testID=\{id\(o\.id\)\}/);
});
