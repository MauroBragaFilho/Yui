// WhatsApp, a guarda cifrada (YUI_WHATSAPP): o que entra, a chave, o banco e a limpeza com a chave desligada. Contatos inventados, protetor
// de mentira (um teste usa o DPAPI, só no Windows), relógio falso e tudo numa pasta temporária. Sem rede, sem WhatsApp e sem IA.
// Execução: npm run test:whatsappguarda   (node tests/test-whatsapp-guarda.js)
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { RETENCAO_MS, MAX_TEXTO_GUARDADO, idDeConversa, idDeMensagem, prepararMensagem, prepararContato } from '../src/core/whatsapp/zap/regras.js';
import { criarChaveiro, protetorDoSistema } from '../src/core/whatsapp/zap/chave.js';
import { abrirGuarda, idDoErroDoBanco, NOME_DO_BANCO } from '../src/core/whatsapp/zap/guarda.js';
import { limparGuardaParada, iniciarLimpezaDaGuarda } from '../src/core/whatsapp/limpeza.js';
import { acquireOwnerLock } from '../src/database/ownerLock.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-whatsapp-guarda-'));
let passed = 0;
const failures = [];
const test = async (name, fn) => {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (err) {
    failures.push(name); console.log(`  FALHA ${name}\n        ${String(err?.stack ?? err).split('\n').slice(0, 8).join('\n        ')}`);
  }
};
const section = (t) => console.log(`\n${t}`);

const MIN = 60_000;
const DIA = 24 * 60 * MIN;
const AGORA = Date.parse('2026-12-28T12:00:00Z');
const ANA = '5500900001234@s.whatsapp.net';
const ANA_LID = '999000111222@lid';
const BRUNO = '5500900005678@s.whatsapp.net';
const FAMILIA = '5500900001234-1600000000@g.us';
const MARCADO = 'ZEBRA-LILAS-4471';

let n = 0;
const novaPasta = () => path.join(tmp, `g${++n}`);
const CHAVE = crypto.randomBytes(32);
const abertas = [];
function montar({ pasta = novaPasta(), chave = CHAVE, limites, t = AGORA } = {}) {
  const relogio = { t };
  const g = abrirGuarda({ pasta, chave, agora: () => relogio.t, limites });
  abertas.push(g);
  return { g, pasta, relogio };
}
const msg = (id, extra = {}) => ({
  tipo: 'mensagem', conversa: ANA, id, minha: false, autor: { id: ANA, nome: 'Ana Exemplo' }, quando: AGORA - MIN, texto: `oi ${id}`, ...extra,
});
const doGrupo = (id, autor, extra = {}) => msg(id, { conversa: FAMILIA, autor: { id: autor, nome: null }, ...extra });
const apagada = (id, por, extra = {}) => ({ tipo: 'apagada', conversa: ANA, id, por, admin: false, ...extra });
const ids = (g, filtro) => g.mensagens(filtro).map((m) => m.id).sort();
const temCodigo = (code) => (e) => e.code === code && e.message === code;

/** As formas em que um texto poderia estar escrito no disco. */
function formas(texto) {
  const b = Buffer.from(texto, 'utf8');
  const lista = [b, Buffer.from(texto, 'utf16le'), Buffer.from(b.toString('hex')), Buffer.from(b.toString('hex').toUpperCase())];
  for (let desloc = 0; desloc < 3; desloc += 1) {
    const meio = b.subarray(desloc, desloc + Math.floor((b.length - desloc) / 3) * 3);
    if (meio.length >= 6) lista.push(Buffer.from(meio.toString('base64')), Buffer.from(meio.toString('base64url')));
  }
  return lista;
}
const bytesDaPasta = (pasta) => fs.readdirSync(pasta).map((nome) => [nome, fs.readFileSync(path.join(pasta, nome))]);
function semVazamento(arquivos, proibidos) {
  for (const [nome, bytes] of arquivos) {
    for (const p of proibidos) {
      for (const f of formas(p)) assert.ok(!bytes.includes(f), `"${p}" apareceu em claro em ${nome}`);
    }
  }
}

section('O que entra (regras)');
await test('só conversa de pessoa ou grupo; status, canal e lista de transmissão ficam fora', () => {
  for (const id of [ANA, ANA_LID, FAMILIA]) assert.equal(idDeConversa(id), id);
  for (const id of ['status@broadcast', '123@broadcast', '123@newsletter', '123@c.us', '@g.us', 'a b@g.us', `${'1'.repeat(81)}@lid`, 7, null]) assert.equal(idDeConversa(id), null, String(id));
  assert.equal(idDeMensagem('3EB0ABC'), '3EB0ABC');
  for (const id of ['', 'a b', 'é', 'x'.repeat(129), 3]) assert.equal(idDeMensagem(id), null);
});
await test('visualização única, vazia, sem hora, vencida ou de fora não vira mensagem', () => {
  for (const extra of [{ unicaVez: true, midia: 'foto' }, { texto: '' }, { quando: 0 }, { quando: NaN }, { quando: AGORA - RETENCAO_MS }, { conversa: 'status@broadcast' }, { id: 'com espaço' }]) {
    assert.equal(prepararMensagem(msg('a', extra), AGORA), null, JSON.stringify(extra));
  }
  assert.equal(prepararMensagem(doGrupo('a', 'torto'), AGORA), null, 'em grupo sem autor não há quem possa apagar');
});
await test('o futuro não escapa do prazo, a temporária vence na hora dela e a mídia desconhecida vira "outra"', () => {
  const futura = prepararMensagem(msg('f', { quando: AGORA + 30 * DIA }), AGORA);
  assert.equal(futura.quando, AGORA);
  assert.equal(futura.vence, AGORA + RETENCAO_MS);
  assert.equal(prepararMensagem(msg('t', { somePorSegundos: 120 }), AGORA).vence, AGORA - MIN + 120_000);
  assert.equal(prepararMensagem(msg('t', { somePorSegundos: 60 }), AGORA), null);
  assert.equal(prepararMensagem(msg('t', { somePorSegundos: 90 * 86_400 }), AGORA).vence, AGORA - MIN + RETENCAO_MS);
  assert.equal(prepararMensagem(msg('m', { midia: 'holograma' }), AGORA).midia, 'outra');
});
await test('o texto é cortado sem partir par substituto e nada além dos campos previstos passa', () => {
  const m = prepararMensagem(msg('c', { texto: `${'a'.repeat(MAX_TEXTO_GUARDADO - 1)}😀fim`, citado: MARCADO, url: MARCADO, chaveDeMidia: MARCADO, autor: { id: ANA, nome: 'N'.repeat(300) } }), AGORA);
  assert.equal(m.texto.length, MAX_TEXTO_GUARDADO - 1);
  assert.ok(m.cortado && m.texto.isWellFormed());
  assert.equal(m.autorNome.length, 100);
  assert.deepEqual(Object.keys(m).sort(), ['autor', 'autorNome', 'conversa', 'cortado', 'id', 'midia', 'minha', 'quando', 'texto', 'vence']);
});
await test('contato: só o que veio; nulo limpa', () => {
  assert.deepEqual(prepararContato({ id: ANA }), { id: ANA });
  assert.deepEqual(prepararContato({ id: ANA, nome: null, numero: '+55 00 90000-1234', lid: 'torto', extra: 1 }), { id: ANA, nome: null, numero: '5500900001234' });
  assert.equal(prepararContato({ id: 'status@broadcast' }), null);
});

section('A chave');
const protetorFalso = (extra = {}) => ({
  rotulo: 'falso',
  proteger: async (b) => Buffer.from(b.map((x) => x ^ 0x5a)),
  abrir: async (b) => Buffer.from(b.map((x) => x ^ 0x5a)),
  ...extra,
});
const restritos = [];
const chaveiro = (arquivo, protetor = protetorFalso()) => criarChaveiro({ arquivo, protetor, restringir: (f) => restritos.push([f, fs.statSync(f).size]) });
await test('cria uma vez, restringe o temporário vazio, abre a mesma e nunca grava por cima', async () => {
  const arquivo = path.join(novaPasta(), 'guarda.chave');
  const c = chaveiro(arquivo);
  assert.equal(c.existe(), false);
  await assert.rejects(c.abrir(), temCodigo('CHAVE_AUSENTE'));
  const chave = await c.criar();
  assert.equal(chave.length, 32);
  assert.equal(restritos.at(-1)[1], 0);
  assert.deepEqual(await c.abrir(), chave);
  const antes = fs.readFileSync(arquivo);
  await assert.rejects(c.criar(), temCodigo('CHAVE_JA_EXISTE'));
  assert.deepEqual(fs.readFileSync(arquivo), antes);
  assert.deepEqual(fs.readdirSync(path.dirname(arquivo)), ['guarda.chave']);
  assert.ok(!antes.toString().includes(chave.toString('base64')));
  c.apagar();
  assert.equal(c.existe(), false);
});
await test('duas criações ao mesmo tempo: uma vence e a outra não passa por cima', async () => {
  const c = chaveiro(path.join(novaPasta(), 'guarda.chave'));
  const r = await Promise.allSettled([c.criar(), c.criar()]);
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(r.find((x) => x.status === 'rejected').reason.code, 'CHAVE_JA_EXISTE');
  assert.deepEqual(await c.abrir(), r.find((x) => x.status === 'fulfilled').value);
});
await test('proteção que falha não apaga nada; arquivo torto, outro rótulo e tamanho errado são ilegíveis', async () => {
  const arquivo = path.join(novaPasta(), 'guarda.chave');
  await chaveiro(arquivo).criar();
  const antes = fs.readFileSync(arquivo);
  const quebrado = chaveiro(arquivo, protetorFalso({ abrir: async () => { throw new Error(`falhou ${MARCADO} ${arquivo}`); } }));
  await assert.rejects(quebrado.abrir(), temCodigo('CHAVE_PROTECAO'));
  assert.deepEqual(fs.readFileSync(arquivo), antes);
  await assert.rejects(chaveiro(arquivo, protetorFalso({ rotulo: 'outro' })).abrir(), temCodigo('CHAVE_ILEGIVEL'));
  await assert.rejects(chaveiro(arquivo, protetorFalso({ abrir: async () => Buffer.alloc(16) })).abrir(), temCodigo('CHAVE_ILEGIVEL'));
  fs.writeFileSync(arquivo, 'nada disso');
  await assert.rejects(chaveiro(arquivo).abrir(), temCodigo('CHAVE_ILEGIVEL'));
  // não conseguir LER o arquivo (preso, sem permissão) pode passar: não é "ilegível", que faria a guarda ser apagada
  const preso = `${arquivo}-preso`;
  fs.mkdirSync(preso);
  await assert.rejects(chaveiro(preso).abrir(), temCodigo('CHAVE_PROTECAO'));
});
await test('proteção que não devolve o mesmo ao conferir não grava arquivo nenhum', async () => {
  const pasta = novaPasta();
  const c = chaveiro(path.join(pasta, 'guarda.chave'), protetorFalso({ abrir: async () => Buffer.alloc(32) }));
  await assert.rejects(c.criar(), temCodigo('CHAVE_PROTECAO'));
  assert.equal(c.existe(), false);
});
if (process.platform === 'win32') {
  await test('o protetor do sistema (DPAPI) cria e abre a chave sem deixá-la em claro', async () => {
    const arquivo = path.join(novaPasta(), 'guarda.chave');
    assert.equal(protetorDoSistema.rotulo, 'dpapi-currentuser');
    const c = criarChaveiro({ arquivo, restringir: () => {} });
    const chave = await c.criar();
    assert.deepEqual(await c.abrir(), chave);
    const guardado = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
    assert.equal(guardado.protecao, 'dpapi-currentuser');
    assert.ok(!Buffer.from(guardado.dados, 'base64').includes(chave));
    await assert.rejects(protetorDoSistema.abrir(Buffer.from('nao e um blob')), temCodigo('CHAVE_PROTECAO'));
  });
} else {
  await test('fora do Windows o rótulo é "arquivo"', () => assert.equal(protetorDoSistema.rotulo, 'arquivo'));
}

section('A guarda: entrada e leitura');
await test('guarda, lê em ordem de tempo, não duplica nem troca o texto, e filtra por conversa e hora', () => {
  const { g } = montar();
  assert.equal(g.aplicar(msg('b', { quando: AGORA - MIN })), 'guardada');
  assert.equal(g.aplicar(msg('a', { quando: AGORA - 2 * MIN, midia: 'audio', texto: '' })), 'guardada');
  assert.equal(g.aplicar(msg('b', { texto: 'outro texto' })), 'ignorada');
  assert.equal(g.aplicar(msg('x', { unicaVez: true })), 'ignorada');
  assert.equal(g.aplicar({ tipo: 'qualquer' }), 'ignorada');
  g.aplicar(msg('e', { minha: true, autor: { id: 'eu' }, conversa: BRUNO }));
  const lidas = g.mensagens({ conversa: ANA });
  assert.deepEqual(lidas.map((m) => m.id), ['a', 'b']);
  assert.deepEqual(lidas[1], { conversa: ANA, id: 'b', autor: ANA, autorNome: 'Ana Exemplo', minha: false, quando: AGORA - MIN, texto: 'oi b', midia: null, cortado: false });
  assert.deepEqual(ids(g, { conversa: BRUNO }), ['e']);
  assert.equal(g.mensagens({ conversa: BRUNO })[0].autor, 'eu');
  assert.deepEqual(ids(g, { desde: AGORA - MIN }), ['b', 'e']);
  assert.deepEqual(ids(g, { ate: AGORA - 2 * MIN }), ['a']);
  assert.deepEqual(g.mensagens({ limite: 2 }).map((m) => m.id), ['b', 'e']);
  assert.deepEqual(g.mensagens({ conversa: 'status@broadcast' }), []);
  assert.equal(g.numeros().mensagens, 3);
});
await test('vencida não sai na leitura antes da varredura; a varredura conta e tira', () => {
  const { g, relogio } = montar();
  g.aplicar(msg('t', { somePorSegundos: 3600 }));
  g.aplicar(msg('s'));
  relogio.t = AGORA + 2 * 60 * MIN;
  assert.deepEqual(ids(g), ['s']);
  assert.equal(g.numeros().mensagens, 1);
  assert.equal(g.limpar(), 1);
  relogio.t = AGORA + RETENCAO_MS;
  assert.deepEqual(g.mensagens(), []);
  assert.equal(g.limpar(), 1);
});

section('Apagar e editar');
await test('apagada antes de chegar e apagada e reentregue não voltam', () => {
  const { g } = montar();
  assert.equal(g.aplicar(apagada('antes', ANA)), 'apagada');
  assert.equal(g.aplicar(msg('antes')), 'ignorada');
  g.aplicar(msg('depois'));
  assert.equal(g.aplicar(apagada('depois', ANA)), 'apagada');
  assert.equal(g.aplicar(msg('depois')), 'ignorada');
  assert.deepEqual(g.mensagens(), []);
});
await test('quem não é o autor não apaga, nem com a lápide adiantada; "para mim" sempre vale', () => {
  const { g } = montar();
  g.aplicar(msg('a'));
  assert.equal(g.aplicar(apagada('a', BRUNO)), 'ignorada');
  assert.equal(g.aplicar(apagada('a', 'eu')), 'ignorada');
  assert.equal(g.aplicar(apagada('a', BRUNO, { admin: true })), 'ignorada', 'admin só existe em grupo');
  g.aplicar(apagada('b', BRUNO));
  assert.equal(g.aplicar(msg('b')), 'guardada');
  g.aplicar(msg('minha', { minha: true, autor: { id: 'eu' } }));
  assert.equal(g.aplicar(apagada('minha', ANA)), 'ignorada');
  assert.equal(g.aplicar(apagada('minha', 'eu')), 'apagada');
  assert.equal(g.aplicar({ tipo: 'apagada-para-mim', conversa: ANA, id: 'a' }), 'apagada');
  g.aplicar({ tipo: 'apagada-para-mim', conversa: ANA, id: 'c' });
  assert.equal(g.aplicar(msg('c')), 'ignorada');
  assert.deepEqual(ids(g), ['b']);
});
await test('admin apaga em grupo, antes ou depois; e a lápide do intruso não tira a vez do autor', () => {
  const { g } = montar();
  g.aplicar(doGrupo('a', ANA));
  assert.equal(g.aplicar(apagada('a', BRUNO, { conversa: FAMILIA, admin: true })), 'apagada');
  g.aplicar(apagada('b', BRUNO, { conversa: FAMILIA, admin: true }));
  assert.equal(g.aplicar(doGrupo('b', ANA)), 'ignorada');
  g.aplicar(apagada('c', BRUNO, { conversa: FAMILIA }));
  g.aplicar(apagada('c', ANA, { conversa: FAMILIA }));
  assert.equal(g.aplicar(doGrupo('c', ANA)), 'ignorada');
  assert.deepEqual(g.mensagens(), []);
});
await test('editar: só o autor, sem mudar hora nem vencimento; sem a mensagem, ignora', () => {
  const { g, relogio } = montar();
  g.aplicar(msg('a', { somePorSegundos: 3600 }));
  const editada = (por, texto, id = 'a') => ({ tipo: 'editada', conversa: ANA, id, por, texto });
  assert.equal(g.aplicar(editada(BRUNO, 'invadido')), 'ignorada');
  assert.equal(g.aplicar(editada('eu', 'invadido')), 'ignorada');
  assert.equal(g.aplicar(editada(ANA, 'novo', 'sumida')), 'ignorada');
  assert.equal(g.aplicar(editada(ANA, '')), 'ignorada');
  assert.equal(g.aplicar(editada(ANA, 'x'.repeat(MAX_TEXTO_GUARDADO + 5))), 'editada');
  const [m] = g.mensagens();
  assert.ok(m.cortado && m.texto.length === MAX_TEXTO_GUARDADO);
  assert.equal(m.quando, AGORA - MIN);
  relogio.t = AGORA + 60 * MIN;
  assert.deepEqual(g.mensagens(), []);
});
await test('minha com o meu número como autor continua minha: eu apago', () => {
  const { g } = montar();
  g.aplicar(msg('a', { minha: true, autor: { id: BRUNO } }));
  assert.equal(g.mensagens()[0].autor, 'eu');
  assert.equal(g.aplicar(apagada('a', 'eu')), 'apagada');
  assert.deepEqual(ids(g), []);
});
await test('conversa apagada com hora adiantada não bloqueia o que chega depois', () => {
  const { g, relogio } = montar();
  g.aplicar({ tipo: 'conversa-apagada', conversa: ANA, ate: AGORA + 60 * MIN });
  relogio.t += MIN;
  assert.equal(g.aplicar(msg('nova', { quando: relogio.t })), 'guardada');
});
await test('conversa apagada tira o que havia até ali e não deixa voltar pelo histórico', () => {
  const { g } = montar();
  g.aplicar(msg('velha', { quando: AGORA - 3 * MIN }));
  g.aplicar(msg('nova', { quando: AGORA - MIN }));
  g.aplicar(msg('outra', { conversa: BRUNO, autor: { id: BRUNO }, quando: AGORA - 3 * MIN }));
  assert.equal(g.aplicar({ tipo: 'conversa-apagada', conversa: ANA, ate: AGORA - 2 * MIN }), 'apagada');
  assert.deepEqual(ids(g), ['nova', 'outra']);
  assert.equal(g.aplicar(msg('atrasada', { quando: AGORA - 4 * MIN })), 'ignorada');
  assert.equal(g.aplicar(msg('seguinte', { quando: AGORA - MIN })), 'guardada');
  g.aplicar({ tipo: 'conversa-apagada', conversa: ANA, ate: null });
  assert.equal(g.aplicar(msg('nova')), 'ignorada');
  assert.deepEqual(ids(g), ['outra']);
});
await test('a marca de apagado vale para tudo até ali e sobrevive a reabrir', () => {
  const { g, pasta } = montar();
  g.aplicar(msg('a'));
  g.marcarApagadoAte(AGORA - MIN);
  assert.deepEqual(g.mensagens(), []);
  g.fechar();
  const { g: h } = montar({ pasta });
  assert.equal(h.aplicar(msg('b', { conversa: BRUNO, autor: { id: BRUNO } })), 'ignorada');
  assert.equal(h.aplicar(msg('c', { quando: AGORA })), 'guardada');
});

section('A mesma pessoa em dois endereços');
const peloLid = (id, extra = {}) => msg(id, { conversa: ANA_LID, autor: { id: ANA_LID }, ...extra });
const aprender = (extra = {}) => ({ tipo: 'contatos', lista: [{ id: ANA, lid: ANA_LID, ...extra }] });
await test('aprendido depois, mensagens, autores, lápides e marcas mudam para o número, sem perder nem duplicar', () => {
  const { g, pasta } = montar();
  g.aplicar({ tipo: 'contatos', lista: [{ id: ANA_LID, nomePublico: 'aninha' }] });
  g.aplicar(peloLid('so-lid'));
  g.aplicar(peloLid('nos-dois'));
  g.aplicar(msg('nos-dois'));
  g.aplicar(msg('so-numero'));
  g.aplicar(doGrupo('grupo', ANA_LID));
  g.aplicar(apagada('futura', ANA_LID, { conversa: ANA_LID }));
  g.aplicar(msg('cruzada'));
  g.aplicar({ tipo: 'apagada-para-mim', conversa: ANA_LID, id: 'cruzada' });
  g.aplicar({ tipo: 'conversa-apagada', conversa: ANA_LID, ate: AGORA - 5 * MIN });
  assert.equal(g.aplicar(aprender({ nome: 'Ana Exemplo' })), 'contatos');
  assert.deepEqual(ids(g, { conversa: ANA }), ['nos-dois', 'so-lid', 'so-numero']);
  assert.deepEqual(ids(g, { conversa: ANA_LID }), ['nos-dois', 'so-lid', 'so-numero']);
  assert.ok(g.mensagens().every((m) => m.autor === ANA && m.conversa !== ANA_LID));
  assert.equal(g.aplicar(msg('futura')), 'ignorada', 'a lápide do lid vale no número');
  assert.equal(g.aplicar(msg('antiga', { quando: AGORA - 6 * MIN })), 'ignorada', 'a marca do lid vale no número');
  const c = g.contatos();
  assert.equal(c.total, 1);
  assert.deepEqual(c.contatos[0], { id: ANA, nome: 'Ana Exemplo', nomePublico: 'aninha', numero: null, lid: ANA_LID, grupo: false });
  g.fechar();
  const { g: h } = montar({ pasta });
  assert.equal(h.aplicar(peloLid('so-lid')), 'ignorada', 'o apelido volta ao abrir');
  assert.equal(h.aplicar({ tipo: 'editada', conversa: FAMILIA, id: 'grupo', por: ANA, texto: 'eu mesma' }), 'editada');
  assert.equal(h.aplicar(apagada('so-numero', ANA_LID, { conversa: ANA_LID })), 'apagada');
});
await test('o limite fica com as mais recentes do intervalo, e o número acha o que chega pelo lid depois do par', () => {
  const { g } = montar();
  g.aplicar(aprender());
  // fora de ordem, para a resposta não depender de quem entrou primeiro
  g.aplicarVarios([3, 1, 5, 2, 4].map((i) => msg(`m${i}`, { conversa: i % 2 ? ANA_LID : ANA, autor: { id: i % 2 ? ANA_LID : ANA, nome: null }, quando: AGORA - (10 - i) * MIN })));
  for (const conversa of [ANA, ANA_LID]) assert.deepEqual(g.mensagens({ conversa, limite: 2 }).map((m) => [m.id, m.conversa]), [['m4', ANA], ['m5', ANA]]);
  assert.deepEqual(g.mensagens({ desde: AGORA - 9 * MIN, ate: AGORA - 6 * MIN, limite: 2 }).map((m) => m.id), ['m3', 'm4']);
});
await test('o lid que já tem dono não troca, e o apelido vale depois de um segundo lid', () => {
  const { g, pasta } = montar();
  g.aplicar(aprender());
  g.aplicar({ tipo: 'contatos', lista: [{ id: BRUNO, lid: ANA_LID }] });
  g.aplicar(peloLid('a'));
  assert.equal(g.mensagens()[0].conversa, ANA);
  assert.equal(g.contatos().contatos.find((c) => c.id === BRUNO).lid, null);
  g.aplicar({ tipo: 'contatos', lista: [{ id: ANA, lid: '111@lid' }] });
  g.fechar();
  const { g: h } = montar({ pasta });
  h.aplicar(peloLid('b'));
  assert.deepEqual(ids(h, { conversa: ANA }), ['a', 'b']);
});

await test('com o apelido conhecido, editar e limpar a conversa valem pelos dois endereços', () => {
  const { g } = montar();
  g.aplicar(aprender());
  g.aplicar(msg('a'));
  assert.equal(g.aplicar({ tipo: 'editada', conversa: ANA_LID, id: 'a', por: ANA_LID, texto: 'novo' }), 'editada');
  assert.equal(g.mensagens()[0].texto, 'novo');
  g.aplicar({ tipo: 'conversa-apagada', conversa: ANA_LID, ate: null });
  assert.deepEqual(ids(g), []);
});
await test('conversa apagada pelo número alcança, quando o apelido é aprendido, o que estava no outro endereço', () => {
  const { g } = montar();
  g.aplicar(peloLid('a'));
  g.aplicar({ tipo: 'conversa-apagada', conversa: ANA, ate: null });
  assert.deepEqual(ids(g), ['a']);
  g.aplicar(aprender());
  assert.deepEqual(ids(g), []);
});
await test('aprender centenas de endereços com a guarda cheia não para o programa', () => {
  const { g } = montar();
  const lid = (i) => `77${String(i).padStart(8, '0')}@lid`;
  g.aplicarVarios(Array.from({ length: 20_000 }, (_, i) => doGrupo(`m${i}`, lid(i % 500))));
  g.aplicarVarios(Array.from({ length: 1000 }, (_, i) => ({ tipo: 'apagada', conversa: FAMILIA, id: `depois${i}`, por: lid(i % 500), admin: false })));
  const inicio = performance.now();
  g.aplicar({ tipo: 'contatos', lista: Array.from({ length: 500 }, (_, i) => ({ id: `55009${String(i).padStart(8, '0')}@s.whatsapp.net`, lid: lid(i) })) });
  const ms = performance.now() - inicio;
  assert.ok(ms < 5_000, `${Math.round(ms)} ms`); // varrendo as mensagens a cada contato passava de 7 s aqui e de minutos com a guarda no limite
  assert.equal(g.numeros().mensagens, 20_000);
  assert.equal(g.aplicar(doGrupo('depois0', '5500900000000@s.whatsapp.net')), 'ignorada', 'a lápide mudou de endereço junto');
});

section('Contatos e limites');
await test('atualização parcial não apaga, nulo limpa e as páginas fecham', () => {
  const { g } = montar();
  g.aplicar({ tipo: 'contatos', lista: [{ id: ANA, nome: 'Ana Exemplo', numero: '5500900001234' }, { id: FAMILIA, nome: 'Família de Teste', participantes: 12 }, { id: BRUNO, nome: 'Bruno Teste' }] });
  g.aplicar({ tipo: 'contatos', lista: [{ id: ANA, nomePublico: 'aninha' }, { id: BRUNO, nome: null }, { id: 'status@broadcast' }, null] });
  const a = g.contatos({ limite: 2 });
  assert.equal(a.total, 3);
  assert.equal(a.contatos[0].nome, 'Ana Exemplo');
  assert.equal(a.contatos[0].numero, '5500900001234');
  assert.equal(a.contatos[0].nomePublico, 'aninha');
  assert.deepEqual([a.contatos[1].grupo, a.contatos[1].participantes], [true, 12]);
  const b = g.contatos({ depois: a.proximo, limite: 2 });
  assert.deepEqual([b.contatos.length, b.contatos[0].nome, b.proximo], [1, null, null]);
});
await test('passou do limite: saem as mensagens mais antigas e contato novo é ignorado', () => {
  const { g } = montar({ limites: { mensagens: 3, contatos: 2 } });
  for (let i = 5; i >= 1; i -= 1) g.aplicar(msg(`m${i}`, { quando: AGORA - (10 - i) * MIN }));
  assert.deepEqual(ids(g), ['m3', 'm4', 'm5']);
  g.aplicar({ tipo: 'contatos', lista: [{ id: ANA }, { id: BRUNO }, { id: FAMILIA }] });
  g.aplicar({ tipo: 'contatos', lista: [{ id: ANA, nome: 'Ana Exemplo' }] });
  assert.equal(g.numeros().contatos, 2);
  assert.equal(g.contatos().contatos[0].nome, 'Ana Exemplo');
});
await test('20.000 mensagens entram de uma vez em poucos segundos', () => {
  const { g } = montar();
  const eventos = Array.from({ length: 20_000 }, (_, i) => msg(`v${i}`, { quando: AGORA - i - 1 }));
  const inicio = Date.now();
  const r = g.aplicarVarios(eventos);
  const ms = Date.now() - inicio;
  assert.equal(r.guardada, 20_000);
  assert.equal(g.numeros().mensagens, 20_000);
  assert.equal(g.mensagens().length, 500);
  assert.ok(ms < 15_000, `demorou ${ms} ms`);
  console.log(`       (${ms} ms)`);
});

section('O disco');
await test('nenhum texto, nome, número ou id em claro, nem no diário, nem depois de apagar', () => {
  const { g, pasta } = montar();
  const texto = `segredo ${MARCADO} da conversa`;
  const proibidos = [MARCADO, texto, 'Ana Exemplo', 'aninha-publica', 'Família de Teste', '5500900001234', '999000111222', 's.whatsapp.net', 'IDREAL3EB0', '1600000000'];
  const eventos = [
    { tipo: 'contatos', lista: [{ id: ANA_LID, nomePublico: 'aninha-publica' }, { id: ANA, lid: ANA_LID, nome: 'Ana Exemplo', numero: '5500900001234' }, { id: FAMILIA, nome: 'Família de Teste' }] },
    ...Array.from({ length: 200 }, (_, i) => msg(`IDREAL3EB0${i}`, { texto: `${texto} ${i}` })),
    doGrupo('IDREAL3EB0grupo', ANA, { texto }),
    apagada('IDREAL3EB0lapide', ANA),
  ];
  g.aplicarVarios(eventos);
  g.aplicar({ tipo: 'editada', conversa: ANA, id: 'IDREAL3EB00', por: ANA, texto: `${texto} editado` });
  semVazamento(bytesDaPasta(pasta), proibidos);
  let noMeio = [];
  // o evento com getter fotografa a pasta no meio da transação, com o diário cheio
  g.aplicarVarios([{ tipo: 'conversa-apagada', conversa: ANA, ate: null }, { get tipo() { noMeio = bytesDaPasta(pasta); return 'nada'; } }]);
  assert.ok(noMeio.some(([nome, b]) => nome === `${NOME_DO_BANCO}-journal` && b.length > 4096), 'o diário não tinha conteúdo na hora da foto');
  semVazamento(noMeio, proibidos);
  semVazamento(bytesDaPasta(pasta), proibidos);
  g.fechar();
  semVazamento(bytesDaPasta(pasta), proibidos);
});
/** Os bytes cifrados de uma mensagem, como estão no disco. */
function cifrados(pasta) {
  const db = new DatabaseSync(path.join(pasta, NOME_DO_BANCO), { readOnly: true });
  try { return db.prepare('SELECT dados FROM mensagens ORDER BY rowid').all().map((l) => Buffer.from(l.dados)); } finally { db.close(); }
}
await test('cada gravação tem o seu IV, e o conteúdo de uma linha não abre em outra', () => {
  const { g, pasta } = montar();
  g.aplicar(msg('a'));
  g.aplicar(msg('b'));
  const [a, b] = cifrados(pasta);
  assert.notDeepEqual(a.subarray(0, 12), b.subarray(0, 12));
  g.fechar();
  const db = new DatabaseSync(path.join(pasta, NOME_DO_BANCO));
  db.exec('UPDATE mensagens SET dados = (SELECT dados FROM mensagens WHERE rowid = 2) WHERE rowid = 1');
  db.close();
  assert.deepEqual(ids(montar({ pasta }).g), ['b']);
});
await test('o que sai da guarda sai do disco, nem cifrado fica (na apagada e na limpeza sem a chave)', () => {
  const { g, pasta } = montar();
  const noDisco = (pedaco) => fs.readFileSync(path.join(pasta, NOME_DO_BANCO)).includes(pedaco);
  g.aplicar(msg('a', { texto: 'x'.repeat(200) }));
  g.aplicar(msg('b', { texto: 'y'.repeat(200), somePorSegundos: 3600 }));
  g.aplicar(msg('c'));
  const [a, b] = cifrados(pasta).map((d) => d.subarray(0, 60));
  assert.ok(noDisco(a) && noDisco(b));
  g.aplicar({ tipo: 'apagada-para-mim', conversa: ANA, id: 'a' });
  assert.ok(!noDisco(a) && noDisco(b));
  g.fechar();
  assert.equal(limparGuardaParada({ pasta, agora: () => AGORA + 2 * 60 * MIN }).situacao, 'limpa');
  assert.ok(!noDisco(b));
});
await test('a mesma pessoa em outro aparelho é a mesma autora (o número do aparelho sai do endereço)', () => {
  const { g } = montar();
  const deOutroAparelho = ANA.replace('@', ':12@');
  assert.equal(idDeConversa(deOutroAparelho), ANA);
  g.aplicar(msg('a'));
  assert.equal(g.aplicar({ tipo: 'apagada', conversa: ANA, id: 'a', por: deOutroAparelho }), 'apagada');
  assert.deepEqual(ids(g), []);
});
await test('outra chave, arquivo que não é banco e linha mexida', () => {
  const { g, pasta } = montar();
  g.aplicar(msg('a'));
  g.aplicar(msg('b'));
  g.aplicar({ tipo: 'contatos', lista: [{ id: ANA }] });
  g.fechar();
  g.fechar();
  assert.throws(() => g.mensagens(), temCodigo('GUARDA_INDISPONIVEL'));
  assert.throws(() => abrirGuarda({ pasta, chave: crypto.randomBytes(32) }), temCodigo('GUARDA_ESTRAGADA'));
  assert.throws(() => abrirGuarda({ pasta, chave: Buffer.alloc(4) }), temCodigo('GUARDA_INDISPONIVEL'));
  const db = new DatabaseSync(path.join(pasta, NOME_DO_BANCO));
  db.exec('UPDATE mensagens SET dados = zeroblob(64) WHERE rowid = 1');
  db.close();
  const { g: h } = montar({ pasta });
  assert.deepEqual(ids(h), ['b']);
  assert.equal(h.numeros().ilegiveis, 1);
  h.fechar();
  const torta = novaPasta();
  fs.mkdirSync(torta);
  fs.writeFileSync(path.join(torta, NOME_DO_BANCO), `lixo ${MARCADO} `.repeat(500));
  assert.throws(() => abrirGuarda({ pasta: torta, chave: CHAVE }), temCodigo('GUARDA_ESTRAGADA'));
  const alheia = novaPasta();
  fs.mkdirSync(alheia);
  const outro = new DatabaseSync(path.join(alheia, NOME_DO_BANCO));
  outro.exec('CREATE TABLE qualquer (x)');
  outro.close();
  assert.throws(() => abrirGuarda({ pasta: alheia, chave: CHAVE }), temCodigo('GUARDA_ESTRAGADA'));
  assert.equal(idDoErroDoBanco({ errcode: 5 }), 'GUARDA_INDISPONIVEL');
  assert.equal(idDoErroDoBanco({ errcode: 267 }), 'GUARDA_ESTRAGADA');
});
await test('erro no meio de um lote desfaz tudo, inclusive o apelido aprendido, sem levar conteúdo', () => {
  const { g } = montar();
  g.aplicar(peloLid('a'));
  assert.throws(() => g.aplicarVarios([aprender(), { get tipo() { throw new Error(MARCADO); } }]), temCodigo('GUARDA_INDISPONIVEL'));
  assert.equal(g.contatos().total, 0);
  assert.equal(g.mensagens()[0].conversa, ANA_LID);
});

section('Gente desconhecida e quem some');
const nomes = (g) => g.contatos().contatos.map((c) => c.id).sort();
const contatos = (lista, soConhecidos) => ({ tipo: 'contatos', lista, ...(soConhecidos ? { soConhecidos } : {}) });
await test('nome solto do histórico não cria nem apelida desconhecido; completa quem já existe, pelo id ou pelo lid', () => {
  const { g } = montar();
  g.aplicar(msg('x', { conversa: ANA_LID, autor: { id: ANA_LID } }));
  g.aplicar(contatos([{ id: ANA, lid: ANA_LID, nomePublico: 'aninha' }, { id: BRUNO, nomePublico: 'bru' }], true));
  assert.deepEqual(nomes(g), []);
  assert.equal(g.mensagens()[0].conversa, ANA_LID, 'sem apelido');
  g.aplicar(contatos([{ id: ANA_LID }, { id: BRUNO, nome: 'Bruno Teste' }]));
  g.aplicar(contatos([{ id: ANA, lid: ANA_LID, nomePublico: 'aninha' }, { id: BRUNO, nomePublico: 'bru' }], true));
  assert.deepEqual(nomes(g), [BRUNO, ANA].sort());
  assert.equal(g.mensagens()[0].conversa, ANA, 'o conhecido pelo lid ganha o número');
  assert.equal(g.contatos().contatos.find((c) => c.id === BRUNO).nomePublico, 'bru');
  // quem já é apelido de um número não serve de porta para criar outro contato
  g.aplicar(contatos([{ id: '5500900009999@s.whatsapp.net', lid: ANA_LID }], true));
  assert.equal(g.contatos().total, 2);
});
await test('sem nome de agenda sai 7 dias depois da última aparição, com os apelidos; agenda e grupo ficam', () => {
  const { g, pasta, relogio } = montar();
  const volta = '5500900007777@s.whatsapp.net';
  g.aplicar(contatos([{ id: ANA, lid: ANA_LID, nomePublico: 'aninha' }, { id: BRUNO, nome: 'Bruno Teste' }, { id: FAMILIA }, { id: volta }]));
  g.limpar();
  relogio.t = AGORA + 6 * DIA;
  g.aplicar(contatos([{ id: volta }], true));
  relogio.t = AGORA + RETENCAO_MS;
  g.aplicar(msg('nova', { conversa: BRUNO, autor: { id: BRUNO }, quando: relogio.t }));
  assert.equal(g.limpar(), 0, 'o retorno continua o número de mensagens');
  assert.deepEqual(nomes(g), [BRUNO, FAMILIA, volta].sort());
  g.aplicar(msg('depois', { conversa: ANA_LID, autor: { id: ANA_LID }, quando: relogio.t }));
  assert.equal(g.mensagens({ conversa: ANA_LID }).at(-1).conversa, ANA_LID, 'o apelido saiu da memória');
  g.fechar();
  const { g: h } = montar({ pasta, t: relogio.t });
  assert.deepEqual(h.mensagens({ conversa: ANA }), []);
});
await test('a varredura dos contatos roda na primeira vez e depois só uma vez por dia', () => {
  const { g, relogio } = montar();
  g.aplicar(contatos([{ id: ANA }]));
  relogio.t = AGORA + RETENCAO_MS - 60 * MIN;
  g.limpar();
  relogio.t = AGORA + RETENCAO_MS + 22 * 60 * MIN;
  g.limpar();
  assert.equal(g.contatos().total, 1, 'menos de um dia desde a última varredura');
  relogio.t = AGORA + RETENCAO_MS + 23 * 60 * MIN;
  g.limpar();
  assert.equal(g.contatos().total, 0);
});
/** Regrava o contato sem o `visto`, como ficava antes. */
function semVisto(pasta) {
  const sub = (uso) => Buffer.from(crypto.hkdfSync('sha256', CHAVE, Buffer.alloc(0), `yui-zap-${uso}`, 32));
  const db = new DatabaseSync(path.join(pasta, NOME_DO_BANCO));
  for (const { ref, dados } of db.prepare('SELECT ref, dados FROM contatos').all()) {
    const aad = Buffer.from(`contato:${Buffer.from(ref).toString('hex')}`);
    const b = Buffer.from(dados);
    const d = crypto.createDecipheriv('aes-256-gcm', sub('cifra'), b.subarray(0, 12));
    d.setAAD(aad);
    d.setAuthTag(b.subarray(12, 28));
    const { visto, ...resto } = JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]));
    assert.equal(visto, AGORA);
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', sub('cifra'), iv);
    c.setAAD(aad);
    const corpo = Buffer.concat([c.update(JSON.stringify(resto)), c.final()]);
    db.prepare('UPDATE contatos SET dados = ? WHERE ref = ?').run(Buffer.concat([iv, c.getAuthTag(), corpo]), ref);
  }
  db.close();
}
await test('contato de antes, sem a data, conta a partir da primeira varredura', () => {
  const { g, pasta } = montar();
  g.aplicar(contatos([{ id: ANA }]));
  g.fechar();
  semVisto(pasta);
  const { g: h, relogio } = montar({ pasta, t: AGORA + 30 * DIA });
  h.limpar();
  assert.equal(h.contatos().total, 1);
  relogio.t += RETENCAO_MS - MIN;
  h.limpar();
  assert.equal(h.contatos().total, 1);
  relogio.t += DIA;
  h.limpar();
  assert.equal(h.contatos().total, 0);
});

section('A limpeza com a chave desligada');
/** Guarda fechada com uma mensagem que vence em 1 h, uma que dura e arquivos alheios. */
function parada({ dura = true } = {}) {
  const { g, pasta } = montar();
  g.aplicar(msg('curta', { somePorSegundos: 3600 }));
  if (dura) g.aplicar(msg('longa'));
  g.fechar();
  fs.writeFileSync(path.join(pasta, 'guarda.chave'), '{}');
  fs.writeFileSync(path.join(pasta, 'sessao.txt'), 'de outra coisa');
  return pasta;
}
const anotados = [];
const registro = { anotar: (codigo, numeros) => anotados.push([codigo, numeros]) };
await test('tira só as vencidas, sem a chave, e apaga banco e chave quando esvazia', () => {
  const pasta = parada();
  assert.deepEqual(limparGuardaParada({ pasta, agora: () => AGORA + 2 * 60 * MIN, registro }), { situacao: 'limpa', saiu: 1 });
  assert.ok(fs.existsSync(path.join(pasta, 'guarda.chave')));
  const { g } = montar({ pasta });
  assert.deepEqual(ids(g), ['longa']);
  g.fechar();
  assert.deepEqual(limparGuardaParada({ pasta, agora: () => AGORA + RETENCAO_MS, registro }), { situacao: 'apagada', saiu: 1 });
  assert.deepEqual(fs.readdirSync(pasta), ['sessao.txt']);
  assert.deepEqual(limparGuardaParada({ pasta, registro }), { situacao: 'nada', saiu: 0 });
  assert.deepEqual(anotados.map(([c]) => c), ['guarda-limpa', 'guarda-apagada']);
});
await test('sem mensagem mas com marca do que foi apagado: fica até a marca vencer, senão o histórico traria tudo de volta', () => {
  for (const marcar of [
    (g) => g.aplicar({ tipo: 'apagada-para-mim', conversa: ANA, id: 'x' }),
    (g) => g.aplicar({ tipo: 'conversa-apagada', conversa: ANA, ate: null }),
    (g) => g.marcarApagadoAte(AGORA),
  ]) {
    const { g, pasta } = montar();
    marcar(g);
    g.fechar();
    assert.equal(limparGuardaParada({ pasta, agora: () => AGORA + RETENCAO_MS - MIN }).situacao, 'limpa');
    assert.equal(limparGuardaParada({ pasta, agora: () => AGORA + RETENCAO_MS }).situacao, 'apagada');
  }
  const vazia = novaPasta(); // a queda antes de criar as tabelas
  fs.mkdirSync(vazia);
  fs.writeFileSync(path.join(vazia, NOME_DO_BANCO), '');
  assert.equal(limparGuardaParada({ pasta: vazia }).situacao, 'apagada');
});
await test('trava ocupada: não toca em nada', () => {
  const pasta = parada();
  const trava = acquireOwnerLock(path.join(pasta, 'guarda'), { role: 'zap' });
  try {
    const antes = fs.readFileSync(path.join(pasta, NOME_DO_BANCO));
    assert.deepEqual(limparGuardaParada({ pasta, agora: () => AGORA + 30 * DIA }), { situacao: 'em-uso', saiu: 0 });
    assert.deepEqual(fs.readFileSync(path.join(pasta, NOME_DO_BANCO)), antes);
  } finally { trava.release(); }
});
await test('banco estragado sai inteiro; o que não dá para abrir vira "falhou" sem lançar', () => {
  const pasta = parada();
  fs.writeFileSync(path.join(pasta, NOME_DO_BANCO), 'lixo '.repeat(500));
  assert.equal(limparGuardaParada({ pasta }).situacao, 'apagada');
  assert.deepEqual(fs.readdirSync(pasta), ['sessao.txt']);
  const presa = novaPasta();
  fs.mkdirSync(path.join(presa, NOME_DO_BANCO), { recursive: true });
  assert.equal(limparGuardaParada({ pasta: presa }).situacao, 'falhou');
  assert.equal(limparGuardaParada({ pasta: path.join(tmp, 'nao-existe') }).situacao, 'nada');
  assert.equal(limparGuardaParada().situacao, 'falhou');
  // erro passageiro com o banco apagável: nada sai
  const boa = parada();
  assert.equal(limparGuardaParada({ pasta: boa, agora: () => { throw new Error('passageiro'); } }).situacao, 'falhou');
  assert.ok(fs.existsSync(path.join(boa, NOME_DO_BANCO)) && fs.existsSync(path.join(boa, 'guarda.chave')));
});
await test('a limpeza periódica roda já na partida e para quando mandam', () => {
  const pasta = parada({ dura: false });
  const db = new DatabaseSync(path.join(pasta, NOME_DO_BANCO));
  db.exec('UPDATE mensagens SET vence = 1'); // aqui o relógio é o de verdade
  db.close();
  iniciarLimpezaDaGuarda({ pasta }).parar();
  assert.deepEqual(fs.readdirSync(pasta), ['sessao.txt']);
});

section('A sessão do aparelho parada há 30 dias');
const PARADA = 30 * DIA;
const DA_SESSAO = ['sessao.db', 'sessao.db-journal', 'sessao.chave', 'sessao.chave.tmp-abc', 'ligacao.json', 'ligacao.json.tmp'];
/** Arquivos com a data que se quiser, em relação a AGORA. */
function comSessao(arquivos = DA_SESSAO, { pasta = novaPasta(), idades = {} } = {}) {
  fs.mkdirSync(pasta, { recursive: true });
  for (const nome of arquivos) {
    fs.writeFileSync(path.join(pasta, nome), 'x');
    const quando = new Date(AGORA - (idades[nome] ?? 0));
    fs.utimesSync(path.join(pasta, nome), quando, quando);
  }
  return pasta;
}
const em = (ms) => () => AGORA + ms;
await test('aos 30 dias sai tudo da sessão, mesmo sem guarda; antes disso, nada', () => {
  const pasta = comSessao([...DA_SESSAO, 'outra.txt']);
  anotados.length = 0;
  assert.deepEqual(limparGuardaParada({ pasta, agora: em(PARADA - MIN), registro }), { situacao: 'nada', saiu: 0 });
  assert.equal(fs.readdirSync(pasta).length, DA_SESSAO.length + 1);
  assert.deepEqual(limparGuardaParada({ pasta, agora: em(PARADA), registro }), { situacao: 'nada', saiu: 0 });
  assert.deepEqual(fs.readdirSync(pasta), ['outra.txt']);
  assert.deepEqual(anotados, [['sessao-apagada', undefined]]);
});
await test('vale a data do banco da sessão; sem ele, a mais nova entre a situação e a chave', () => {
  const usada = comSessao(DA_SESSAO, { idades: { 'sessao.chave': 90 * DIA, 'ligacao.json': 90 * DIA } });
  limparGuardaParada({ pasta: usada, agora: em(PARADA - MIN) });
  assert.equal(fs.readdirSync(usada).length, DA_SESSAO.length, 'o banco é recente');
  const velha = comSessao(DA_SESSAO, { idades: { 'sessao.db': 90 * DIA } });
  limparGuardaParada({ pasta: velha, agora: em(0) });
  assert.deepEqual(fs.readdirSync(velha), []);
  for (const sobra of [['ligacao.json'], ['sessao.chave'], ['ligacao.json', 'sessao.chave']]) {
    const pasta = comSessao(sobra);
    limparGuardaParada({ pasta, agora: em(PARADA - MIN) });
    assert.equal(fs.readdirSync(pasta).length, sobra.length);
    limparGuardaParada({ pasta, agora: em(PARADA) });
    assert.deepEqual(fs.readdirSync(pasta), [], sobra.join());
  }
  const misto = comSessao(['ligacao.json', 'sessao.chave'], { idades: { 'sessao.chave': 90 * DIA } });
  limparGuardaParada({ pasta: misto, agora: em(0) });
  assert.equal(fs.readdirSync(misto).length, 2);
});
await test('com a guarda ao lado as duas limpezas rodam; a trava ocupada protege também a sessão', () => {
  const pasta = comSessao(DA_SESSAO, { pasta: parada() });
  const trava = acquireOwnerLock(path.join(pasta, 'guarda'), { role: 'zap' });
  try {
    assert.equal(limparGuardaParada({ pasta, agora: em(PARADA) }).situacao, 'em-uso');
    assert.ok(DA_SESSAO.every((nome) => fs.existsSync(path.join(pasta, nome))));
  } finally { trava.release(); }
  assert.deepEqual(limparGuardaParada({ pasta, agora: em(PARADA) }), { situacao: 'apagada', saiu: 2 });
  assert.deepEqual(fs.readdirSync(pasta), ['sessao.txt']);
});
await test('sessão que não sai não impede a varredura da guarda, e o registro que falha não derruba', () => {
  const pasta = parada();
  fs.mkdirSync(path.join(pasta, 'sessao.db'));
  fs.utimesSync(path.join(pasta, 'sessao.db'), new Date(AGORA), new Date(AGORA));
  anotados.length = 0;
  assert.equal(limparGuardaParada({ pasta, agora: em(PARADA), registro }).situacao, 'apagada');
  assert.equal(anotados[0][0], 'limpeza-falhou');
  assert.ok(!fs.existsSync(path.join(pasta, NOME_DO_BANCO)));
  const outra = comSessao();
  assert.equal(limparGuardaParada({ pasta: outra, agora: em(PARADA), registro: { anotar: () => { throw new Error('x'); } } }).situacao, 'nada');
  assert.deepEqual(fs.readdirSync(outra), []);
});
await test('a limpeza não carrega a biblioteca do WhatsApp', () => {
  for (const arquivo of ['limpeza.js', 'zap/sessao.js', 'zap/guarda.js']) {
    const codigo = fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'core', 'whatsapp', arquivo), 'utf8');
    assert.doesNotMatch(codigo, /baileys|zap-lib|\bimport\(['"`]/, arquivo);
  }
});

for (const g of abertas) g.fechar();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} testes ok, ${failures.length} falhas`);
process.exitCode = failures.length ? 1 : 0;
