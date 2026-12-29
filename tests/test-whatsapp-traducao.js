// WhatsApp, a tradução (zap/traducao.js): dos eventos da biblioteca para os eventos neutros. Usa as funções e o protobuf da biblioteca real,
// sem criar socket nem conectar. Contatos inventados; o teste ponta a ponta usa a guarda real numa pasta temporária.
// Execução: npm run test:whatsapptraducao   (node tests/test-whatsapp-traducao.js)
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as lib from '../zap-lib/index.js';
import { criarTradutor, aceitarHistorico, ignorarJid } from '../src/core/whatsapp/zap/traducao.js';
import { abrirGuarda } from '../src/core/whatsapp/zap/guarda.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-whatsapp-traducao-'));
let passed = 0;
const failures = [];
const test = async (name, fn) => {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (err) {
    failures.push(name); console.log(`  FALHA ${name}\n        ${String(err?.stack ?? err).split('\n').slice(0, 10).join('\n        ')}`);
  }
};
const section = (t) => console.log(`\n${t}`);

const AGORA = Date.parse('2026-12-28T12:00:00Z');
const SEG = Math.floor(AGORA / 1000) - 60;
const EU = '5500900000000@s.whatsapp.net';
const EU_LID = '111000111000@lid';
const ANA = '5500900001234@s.whatsapp.net';
const ANA_LID = '999000111222@lid';
const BRUNO = '5500900005678@s.whatsapp.net';
const BRUNO_LID = '999000333444@lid';
const CARLA_LID = '999000555666@lid';
const FAMILIA = '5500900001234-1600000000@g.us';
const PAR_ANA = { id: ANA, lid: ANA_LID, numero: '5500900001234' };

const novo = (extra = {}) => criarTradutor({ lib, meu: () => ({ id: EU.replace('@', ':7@'), lid: EU_LID.replace('@', ':7@') }), agora: () => AGORA, ...extra });
const wm = (key, message, extra = {}) => ({ key: { remoteJid: ANA, id: 'M1', fromMe: false, ...key }, message, messageTimestamp: SEG, ...extra });
/** A mesma mensagem como a biblioteca entrega: classe do protobuf, depois de ir e voltar do fio (Long, campos no protótipo). */
// os campos *Alt da chave não são do protobuf: a biblioteca os acrescenta depois de decodificar
const real = (m) => {
  const d = lib.proto.WebMessageInfo.decode(lib.proto.WebMessageInfo.encode(lib.proto.WebMessageInfo.fromObject(m)).finish());
  Object.assign(d.key, m.key);
  return d;
};
const um = (m, t = novo()) => t.mensagens({ messages: [m], type: 'notify' });
const soMensagens = (eventos) => eventos.filter((e) => e.tipo !== 'contatos');
const msg = (m, t) => soMensagens(um(m, t))[0];
const contatos = (eventos, soConhecidos = false) => eventos.filter((e) => e.tipo === 'contatos' && Boolean(e.soConhecidos) === soConhecidos).flatMap((e) => e.lista);
const texto = (t) => ({ conversation: t });
const prot = (p) => ({ protocolMessage: p });

section('Histórico aceito e endereços ignorados');
await test('só os tipos 0, 3, 4 e 5, até 30 MB (número ou Long)', () => {
  for (const syncType of [0, 3, 4, 5]) assert.equal(aceitarHistorico({ syncType }), true, String(syncType));
  for (const syncType of [1, 2, 6, 9, '3', undefined]) assert.equal(aceitarHistorico({ syncType }), false, String(syncType));
  const teto = 30 * 1024 * 1024;
  const n = (fileLength) => aceitarHistorico(lib.proto.Message.HistorySyncNotification.decode(
    lib.proto.Message.HistorySyncNotification.encode({ syncType: 3, fileLength }).finish()));
  assert.equal(n(teto), true);
  assert.equal(n(teto + 1), false);
  assert.equal(aceitarHistorico({ syncType: 0, fileLength: teto + 1 }), false);
  for (const ruim of [null, undefined, 7, {}, { syncType: 3, fileLength: {} }, { syncType: 3, fileLength: -1 }]) assert.equal(aceitarHistorico(ruim), false);
});
await test('status, transmissão, canal e bot ficam fora; pessoa e grupo nunca', () => {
  for (const j of ['status@broadcast', '123@broadcast', '123@newsletter', '123@bot']) assert.equal(ignorarJid(j), true, j);
  for (const j of [ANA, ANA_LID, FAMILIA, undefined, null, 7]) assert.equal(ignorarJid(j), false, String(j));
});

section('Mensagem comum');
await test('texto simples e da biblioteca real: ms, autor pelo envelope, nome público', () => {
  for (const forma of [(x) => x, real]) {
    const eventos = um(forma(wm({}, texto('oi'), { pushName: 'Ana Exemplo' })));
    assert.deepEqual(contatos(eventos), [{ id: ANA, nomePublico: 'Ana Exemplo' }]);
    assert.deepEqual(soMensagens(eventos), [{ tipo: 'mensagem', conversa: ANA, id: 'M1', minha: false, autor: { id: ANA, nome: 'Ana Exemplo' }, quando: SEG * 1000, texto: 'oi', midia: null }]);
  }
});
await test('quando aceita number, Long e string', () => {
  for (const messageTimestamp of [SEG, String(SEG), lib.proto.WebMessageInfo.decode(lib.proto.WebMessageInfo.encode({ key: { id: 'a' }, messageTimestamp: SEG }).finish()).messageTimestamp]) {
    assert.equal(msg(wm({}, texto('a'), { messageTimestamp })).quando, SEG * 1000);
  }
  for (const messageTimestamp of [0, 'x', null, -5]) assert.equal(msg(wm({}, texto('a'), { messageTimestamp })), undefined);
});
await test('endereços normalizados: aparelho, c.us, hosted; grupo sem autor não vira mensagem', () => {
  assert.equal(msg(wm({ remoteJid: '5500900001234:12@s.whatsapp.net' }, texto('a'))).conversa, ANA);
  assert.equal(msg(wm({ remoteJid: '5500900001234@c.us' }, texto('a'))).conversa, ANA);
  assert.equal(msg(wm({ remoteJid: '5500900001234:99@hosted' }, texto('a'))).conversa, ANA);
  assert.equal(msg(wm({ remoteJid: FAMILIA, participant: '999000111222:3@hosted.lid' }, texto('a'))).autor.id, ANA_LID);
  assert.equal(msg(wm({ remoteJid: FAMILIA, participant: '' }, texto('a'))), undefined);
  assert.equal(msg(wm({ remoteJid: FAMILIA }, texto('a'), { participant: BRUNO })).autor.id, BRUNO);
  for (const remoteJid of ['status@broadcast', '1@newsletter', '', 'x'.repeat(5000)]) assert.equal(um(wm({ remoteJid }, texto('a'))).length, 0, remoteJid.slice(0, 20));
});
await test('minha mensagem e mensagem para mim mesmo', () => {
  const minha = um(wm({ fromMe: true }, texto('vou'), { pushName: 'Dono' }));
  assert.deepEqual(minha, [{ tipo: 'mensagem', conversa: ANA, id: 'M1', minha: true, autor: { id: 'eu', nome: null }, quando: SEG * 1000, texto: 'vou', midia: null }]);
  const nota = um(real(wm({ remoteJid: EU, remoteJidAlt: EU_LID, fromMe: true }, texto('lembrar'))));
  assert.equal(soMensagens(nota)[0].conversa, EU);
  assert.deepEqual(contatos(nota), [{ id: EU, lid: EU_LID, numero: '5500900000000' }]);
  // vinda de outro aparelho, ainda embrulhada
  assert.equal(msg(wm({ fromMe: true }, { deviceSentMessage: { destinationJid: ANA, message: texto('do celular') } })).texto, 'do celular');
});

section('Visualização única');
const unicas = {
  viewOnceMessage: { viewOnceMessage: { message: { imageMessage: { caption: 'segredo' } } } },
  viewOnceMessageV2: { viewOnceMessageV2: { message: { videoMessage: { caption: 'segredo' } } } },
  viewOnceMessageV2Extension: { viewOnceMessageV2Extension: { message: { audioMessage: {} } } },
  'viewOnce na imagem': { imageMessage: { caption: 'segredo', viewOnce: true } },
  'viewOnce no áudio': { audioMessage: { viewOnce: true } },
  'dentro de temporária': { ephemeralMessage: { message: { viewOnceMessage: { message: { imageMessage: {} } } } } },
  'dentro de deviceSent': { deviceSentMessage: { message: { viewOnceMessageV2: { message: { imageMessage: {} } } } } },
  'dentro de documentWithCaption': { documentWithCaptionMessage: { message: { documentMessage: { caption: 'segredo' }, viewOnceMessage: { message: { imageMessage: {} } } } } },
  'na edição': prot({ type: 14, key: { id: 'M0' }, editedMessage: { imageMessage: { caption: 'segredo', viewOnce: true } } }),
  'no cabeçalho interativo': { interactiveMessage: { header: { imageMessage: { viewOnce: true } }, body: { text: 'segredo' } } },
};
for (const [nome, message] of Object.entries(unicas)) {
  await test(`${nome}: nenhum evento, nem o par nem o nome`, () => {
    const m = wm({ remoteJidAlt: ANA_LID }, message, { pushName: 'Ana Exemplo' });
    assert.deepEqual(um(m), []);
    assert.deepEqual(um(real(m)), []);
    assert.deepEqual(novo().historico({ messages: [m], contacts: [], chats: [] }), []);
  });
}
await test('key.isViewOnce, com ou sem conteúdo, e conteúdo grande demais para examinar: nada', () => {
  assert.deepEqual(um(wm({ isViewOnce: true, remoteJidAlt: ANA_LID }, undefined, { pushName: 'Ana Exemplo' })), []);
  assert.deepEqual(um(wm({ isViewOnce: true }, texto('a'))), []);
  assert.deepEqual(um(wm({}, { conversation: 'a', x: Array.from({ length: 6000 }, () => ({})) })), []);
});
await test('responder a uma visualização única guarda só a resposta, nada do citado', () => {
  const resposta = { extendedTextMessage: { text: 'vi', contextInfo: { quotedMessage: unicas.viewOnceMessageV2 } } };
  assert.equal(msg(real(wm({}, resposta))).texto, 'vi');
  assert.ok(!JSON.stringify(um(wm({}, resposta))).includes('segredo'));
});
await test('o nome público vindo da biblioteca só completa quem já existe', () => {
  const eventos = novo().contatos([{ id: ANA, notify: 'Ana Exemplo', verifiedName: undefined }]);
  assert.deepEqual(contatos(eventos), []);
  assert.deepEqual(contatos(eventos, true), [{ id: ANA, numero: '5500900001234', nomePublico: 'Ana Exemplo' }]);
});

section('Apagar e editar');
const apagar = (key, alvo, extra) => wm({ id: 'R1', ...key }, prot({ type: 0, key: alvo }), extra);
await test('REVOKE: autor do envelope, nunca do protocolMessage.key', () => {
  for (const forma of [(x) => x, real]) {
    // o alvo diz que a mensagem era minha e de outra conversa: só o id vale
    assert.deepEqual(um(forma(apagar({}, { id: 'M0', fromMe: true, remoteJid: BRUNO }))), [{ tipo: 'apagada', conversa: ANA, id: 'M0', por: ANA, admin: false }]);
    assert.equal(msg(forma(apagar({ fromMe: true }, { id: 'M0' }))).por, 'eu');
  }
  assert.equal(msg(wm({}, prot({ type: 32, key: { id: 'M0' } }))).tipo, 'apagada');
  assert.equal(um(apagar({}, {})).length, 0);
  assert.equal(um(apagar({ remoteJid: FAMILIA, participant: '' }, { id: 'M0' })).length, 0);
});
await test('admin só em grupo e quando o alvo nomeia outro participante', () => {
  const g = { remoteJid: FAMILIA, participant: ANA_LID, participantAlt: ANA };
  const admin = (key, alvo) => msg(apagar(key, { id: 'M0', ...alvo })).admin;
  assert.equal(admin(g, { participant: BRUNO_LID }), true);
  assert.equal(admin(g, {}), false);
  assert.equal(admin(g, { participant: ANA_LID }), false);
  assert.equal(admin(g, { participant: ANA }), false); // o mesmo pelo outro endereço
  assert.equal(admin({ ...g, fromMe: true, participant: EU_LID, participantAlt: undefined }, { participant: EU }), false);
  assert.equal(admin({}, { participant: BRUNO }), false); // fora de grupo nunca
});
await test('EDIT, também embrulhado em editedMessage: texto ou legenda', () => {
  const edicao = prot({ type: 14, key: { id: 'M0', participant: BRUNO }, editedMessage: texto('novo') });
  for (const message of [edicao, { editedMessage: { message: edicao } }]) {
    for (const forma of [(x) => x, real]) assert.deepEqual(um(forma(wm({ id: 'E1' }, message))), [{ tipo: 'editada', conversa: ANA, id: 'M0', por: ANA, texto: 'novo' }]);
  }
  assert.equal(msg(wm({}, prot({ type: 14, key: { id: 'M0' }, editedMessage: { imageMessage: { caption: 'legenda' } } }))).texto, 'legenda');
  assert.equal(um(wm({}, prot({ type: 14, key: { id: 'M0' } }))).length, 0); // sem conteúdo novo não apaga o texto
});
await test('o par LID/número sai antes da mensagem, da edição e do apagar', () => {
  const key = { remoteJid: ANA_LID, remoteJidAlt: ANA };
  for (const message of [texto('a'), prot({ type: 0, key: { id: 'M0' } }), prot({ type: 14, key: { id: 'M0' }, editedMessage: texto('b') })]) {
    const eventos = um(wm(key, message));
    assert.deepEqual(eventos[0], { tipo: 'contatos', lista: [PAR_ANA] });
    assert.equal(eventos.length, 2);
  }
  const grupo = um(wm({ remoteJid: FAMILIA, participant: ANA_LID, participantAlt: ANA }, texto('a')));
  assert.deepEqual(grupo[0].lista, [PAR_ANA]);
});
await test('nunca associa a um contato um endereço do dono', () => {
  const casos = [
    { remoteJid: ANA_LID, remoteJidAlt: EU, fromMe: true },
    { remoteJid: ANA, remoteJidAlt: EU_LID },
    { remoteJid: EU, remoteJidAlt: ANA_LID, fromMe: true },
    { remoteJid: FAMILIA, participant: ANA_LID, participantAlt: EU },
  ];
  for (const key of casos) assert.deepEqual(contatos(um(wm(key, texto('a')))), [], JSON.stringify(key));
  // sem saber quem é o dono, o outro endereço de mensagem minha não é confiável
  const semDono = criarTradutor({ lib, meu: () => null, agora: () => AGORA });
  assert.deepEqual(contatos(um(wm({ remoteJid: ANA_LID, remoteJidAlt: EU, fromMe: true }, texto('a')), semDono)), []);
  assert.deepEqual(novo().par({ lid: ANA_LID, pn: EU }), []);
  assert.deepEqual(contatos(novo().contatos([{ id: ANA_LID, phoneNumber: EU, name: 'Ana Exemplo' }])), []);
  assert.deepEqual(contatos(novo().contatos([{ id: ANA, lid: EU_LID, name: 'Ana Exemplo' }])), [{ id: ANA, numero: '5500900001234', nome: 'Ana Exemplo' }]);
});

section('Conteúdo');
await test('cada tipo: texto visível e a mídia certa, sem citação, coordenada, vcard, link nem chave', () => {
  const secreto = { url: 'https://yui.exemplo.ts.net/x', mediaKey: Buffer.from('chave-secreta'), directPath: '/x/SEGREDO', fileName: 'SEGREDO.pdf' };
  const casos = [
    [{ extendedTextMessage: { text: 'com citação', contextInfo: { quotedMessage: texto('SEGREDO') } } }, 'com citação', null],
    [{ imageMessage: { ...secreto, caption: 'praia' } }, 'praia', 'foto'],
    [{ imageMessage: secreto }, '', 'foto'],
    [{ videoMessage: secreto }, '', 'video'],
    [{ ptvMessage: secreto }, '', 'video'],
    [{ audioMessage: secreto }, '', 'audio'],
    [{ documentMessage: secreto }, '', 'documento'],
    [{ documentWithCaptionMessage: { message: { documentMessage: { ...secreto, caption: 'boleto' } } } }, 'boleto', 'documento'],
    [{ stickerMessage: secreto }, '', 'figurinha'],
    [{ lottieStickerMessage: { message: { stickerMessage: secreto } } }, '', 'figurinha'],
    [{ locationMessage: { degreesLatitude: -10.5, degreesLongitude: -20.5, name: 'SEGREDO' } }, '', 'localizacao'],
    [{ contactMessage: { displayName: 'SEGREDO', vcard: 'SEGREDO' } }, '', 'contato'],
    [{ pollCreationMessageV3: { name: 'Almoço?', options: [{ optionName: 'Sim' }, { optionName: 'Não' }] } }, 'Almoço?\n- Sim\n- Não', 'enquete'],
    [{ buttonsMessage: { contentText: 'escolha', imageMessage: secreto } }, 'escolha', 'foto'],
    [{ templateMessage: { hydratedTemplate: { hydratedContentText: 'modelo' } } }, 'modelo', null],
    [{ listResponseMessage: { title: 'item 2' } }, 'item 2', null],
    [{ buttonsResponseMessage: { selectedDisplayText: 'sim' } }, 'sim', null],
    [{ interactiveMessage: { body: { text: 'menu' } } }, 'menu', null],
    [{ groupInviteMessage: { groupName: 'SEGREDO', inviteCode: 'SEGREDO' } }, '', 'outra'],
  ];
  for (const [message, esperado, midia] of casos) {
    const ev = msg(real(wm({}, message)));
    assert.deepEqual([ev?.texto, ev?.midia], [esperado, midia], Object.keys(message)[0]);
    assert.ok(!/SEGREDO|exemplo\.ts|chave|10\.5/.test(JSON.stringify(um(wm({}, message)))), Object.keys(message)[0]);
  }
});
await test('reação, voto, álbum, chamada, chave de grupo, stub e protocolo alheio: nada', () => {
  const nada = [
    { reactionMessage: { key: { id: 'M0' }, text: 'x' } }, { pollUpdateMessage: {} }, { encReactionMessage: {} }, { albumMessage: {} },
    { pinInChatMessage: {} }, { keepInChatMessage: {} }, { senderKeyDistributionMessage: { groupId: FAMILIA } }, { call: {} }, prot({ type: 5 }), prot({}), {}, undefined,
  ];
  for (const message of nada) assert.deepEqual(um(wm({ remoteJidAlt: ANA_LID }, message, { pushName: 'Ana Exemplo' })), [], JSON.stringify(message));
  for (const messageStubType of [2, 27, 40]) assert.deepEqual(um(wm({}, undefined, { messageStubType })), []);
});
await test('stub de revogação vira apagada para mim', () => {
  assert.deepEqual(um(real(wm({}, undefined, { messageStubType: 1 }))), [{ tipo: 'apagada-para-mim', conversa: ANA, id: 'M1' }]);
});

section('Temporárias');
const temp = (contextInfo) => ({ extendedTextMessage: { text: 'some', contextInfo } });
await test('a duração: contextInfo, mensagem, conversa, embrulho; desligar e teto', () => {
  const t = novo();
  const dur = (message, extra, key) => msg(wm(key ?? {}, message, extra), t).somePorSegundos;
  assert.equal(dur(texto('a')), undefined);
  assert.equal(dur({ ephemeralMessage: { message: texto('a') } }), 86_400);
  t.conversas([{ id: ANA, ephemeralExpiration: 700 }]);
  assert.equal(dur(texto('a')), 700);
  assert.equal(dur({ ephemeralMessage: { message: texto('a') } }), 700);
  assert.equal(dur(texto('a'), { ephemeralDuration: 800 }), 800);
  assert.equal(dur(temp({ expiration: 900 }), { ephemeralDuration: 800 }), 900);
  assert.equal(dur({ ephemeralMessage: { message: temp({ expiration: 900 }) } }), 900);
  t.conversas([{ id: ANA }]); // atualização parcial sem o campo não desliga
  assert.equal(dur(texto('a')), 700);
  assert.deepEqual(um(wm({}, prot({ type: 3, ephemeralExpiration: 1000 })), t), []);
  assert.equal(dur(texto('a')), 1000);
  um(wm({}, prot({ type: 3, ephemeralExpiration: 0 })), t);
  assert.equal(dur(texto('a')), undefined);
  t.grupos([{ id: FAMILIA, ephemeralDuration: 500 }]);
  assert.equal(dur(texto('a'), {}, { remoteJid: FAMILIA, participant: ANA }), 500);
  t.conversas([{ id: ANA, ephemeralExpiration: 700 }]);
  t.conversas(Array.from({ length: 2000 }, (_, i) => ({ id: `55009${String(i).padStart(7, '0')}@s.whatsapp.net`, ephemeralExpiration: 60 })));
  assert.equal(dur(texto('a')), undefined, 'o mapa tem teto: a mais antiga sai');
});

section('Contatos, conversas, grupos e apagar do celular');
await test('nome da agenda, remoção, número e lid', () => {
  const t = novo();
  assert.deepEqual(contatos(t.contatos([{ id: ANA_LID, phoneNumber: ANA, name: 'Ana Exemplo' }])), [{ ...PAR_ANA, nome: 'Ana Exemplo' }]);
  // remoção: limpa de quem existe, sem criar ninguém
  assert.deepEqual(contatos(t.contatos([{ id: ANA, name: undefined, notify: undefined }]), true), [{ id: ANA, numero: '5500900001234', nome: null, nomePublico: null }]);
  assert.deepEqual(contatos(t.par({ lid: ANA_LID, pn: '5500900001234:0@s.whatsapp.net' })), [PAR_ANA]);
  assert.deepEqual(contatos(t.par({ lid: EU_LID, pn: EU })), [{ id: EU, lid: EU_LID, numero: '5500900000000' }]);
});
await test('grupos e conversas: nome, total de participantes; conversa de pessoa não vira nome', () => {
  const t = novo();
  assert.deepEqual(contatos(t.grupos([{ id: FAMILIA, subject: 'Família de Teste', participants: [{}, {}, {}] }])), [{ id: FAMILIA, grupo: true, nome: 'Família de Teste', participantes: 3 }]);
  assert.deepEqual(contatos(t.conversas([{ id: FAMILIA, name: 'Novo nome' }, { id: ANA, name: 'Ana Exemplo' }])), [{ id: FAMILIA, grupo: true, nome: 'Novo nome' }]);
});
await test('apagar para mim e conversa excluída', () => {
  const t = novo();
  assert.deepEqual(t.apagadas({ keys: [{ remoteJid: ANA, id: 'M0', fromMe: false }, null, { remoteJid: 'x' }] }), [{ tipo: 'apagada-para-mim', conversa: ANA, id: 'M0' }]);
  assert.deepEqual(t.apagadas({ jid: ANA, all: true }), [{ tipo: 'conversa-apagada', conversa: ANA, ate: null }]);
  assert.deepEqual(t.conversasApagadas([ANA, 'status@broadcast']), [{ tipo: 'conversa-apagada', conversa: ANA, ate: null }]);
});
await test('edição cifrada pelo messages.update; revogação por lá é ignorada', () => {
  const t = novo();
  const key = { remoteJid: ANA_LID, remoteJidAlt: ANA, id: 'M0', fromMe: false };
  assert.deepEqual(t.atualizacoes([{ key, update: { message: { editedMessage: { message: texto('novo') } } } }]), [
    { tipo: 'contatos', lista: [PAR_ANA] }, { tipo: 'editada', conversa: ANA_LID, id: 'M0', por: ANA_LID, texto: 'novo' },
  ]);
  assert.deepEqual(t.atualizacoes([{ key, update: { message: null, messageStubType: 1 } }, { key, update: { status: 4 } }]), []);
});

section('Histórico');
await test('ordem: agenda e grupos, pares do lote, o resto só para conhecidos, depois as mensagens; sem tocar no objeto', () => {
  const h = {
    syncType: 3,
    chats: [{ id: FAMILIA, name: 'Família de Teste', participant: [{}, {}], messages: [{}] }, { id: ANA, ephemeralExpiration: 600 }],
    contacts: [
      { id: ANA, name: 'Ana Exemplo' }, { id: BRUNO_LID, name: undefined, phoneNumber: BRUNO },
      { id: CARLA_LID, notify: 'Carla Exemplo' }, { id: FAMILIA, name: 'Família de Teste' },
    ],
    lidPnMappings: [{ lid: ANA_LID, pn: ANA }, { lid: BRUNO_LID, pn: BRUNO }, { lid: CARLA_LID, pn: '5500900009999@s.whatsapp.net' }],
    messages: [
      real(wm({ remoteJid: FAMILIA, participant: BRUNO_LID, id: 'H1' }, texto('oi'), { pushName: 'Bruno Teste' })),
      real(wm({ id: 'H2' }, texto('antiga'), { messageTimestamp: SEG - 30 * 86_400, pushName: 'Ana Exemplo' })),
      wm({ id: 'H3' }, undefined, { messageStubType: 1 }),
      wm({ id: 'H4' }, prot({ type: 3, ephemeralExpiration: 0 })),
    ],
  };
  const antes = JSON.stringify(h);
  const eventos = novo().historico(h);
  assert.equal(JSON.stringify(h), antes);
  assert.deepEqual(eventos.slice(0, 3).map((e) => [e.tipo, Boolean(e.soConhecidos)]), [['contatos', false], ['contatos', false], ['contatos', true]]);
  assert.deepEqual(eventos[0].lista.map((c) => c.nome), ['Família de Teste', 'Ana Exemplo', 'Família de Teste']);
  assert.equal(eventos[0].lista[0].participantes, 2);
  assert.deepEqual(eventos[1].lista.map((c) => c.lid), [BRUNO_LID, ANA_LID]);
  assert.ok(eventos[2].lista.some((c) => c.lid === CARLA_LID) && eventos[2].lista.some((c) => c.nomePublico === 'Carla Exemplo'));
  assert.ok(!eventos[2].lista.some((c) => c.lid === ANA_LID || c.lid === BRUNO_LID));
  assert.deepEqual(soMensagens(eventos).map((e) => [e.tipo, e.id]), [['mensagem', 'H1'], ['mensagem', 'H2'], ['apagada-para-mim', 'H3']]);
  // o aviso velho de duração não desliga a da conversa, e a mensagem que já não cabe na guarda não cria contato
  assert.equal(soMensagens(eventos)[1].somePorSegundos, 600);
  assert.ok(!contatos(eventos).some((c) => c.id === ANA && c.nomePublico));
  assert.deepEqual(contatos(novo().historico({ syncType: 4, contacts: [{ id: ANA, notify: 'Ana Exemplo' }] })), []);
});

section('Invólucros que a biblioteca não abre');
const INVOLUCROS = ['groupMentionedMessage', 'spoilerMessage', 'botInvokeMessage', 'questionMessage', 'questionReplyMessage', 'pollCreationMessageV4'];
const dentro = (campo, message) => ({ [campo]: { message } });
await test('menção ao grupo, spoiler, Meta AI, pergunta, resposta e enquete nova: o conteúdo de dentro entra', () => {
  for (const campo of INVOLUCROS) {
    assert.equal(msg(real(wm({}, dentro(campo, texto('dentro'))))).texto, 'dentro', campo);
  }
  const aninhada = dentro('spoilerMessage', dentro('groupMentionedMessage', { extendedTextMessage: { text: 'fundo', contextInfo: { expiration: 600 } } }));
  assert.deepEqual([msg(real(wm({}, aninhada))).texto, msg(real(wm({}, aninhada))).somePorSegundos], ['fundo', 600]);
  const enquete = msg(real(wm({}, dentro('pollCreationMessageV4', { pollCreationMessage: { name: 'Onde?', options: [{ optionName: 'Praça' }] } }))));
  assert.deepEqual([enquete.texto, enquete.midia], ['Onde?\n- Praça', 'enquete']);
  const modelo = { templateMessage: { interactiveMessageTemplate: { body: { text: 'da empresa' } } } };
  assert.equal(msg(real(wm({}, modelo))).texto, 'da empresa');
  let fundo = texto('x');
  for (let i = 0; i < 50; i += 1) fundo = dentro('spoilerMessage', fundo);
  assert.deepEqual(um(wm({}, fundo)), [], 'há um teto de camadas');
});
await test('visualização única dentro de qualquer um deles continua barrada', () => {
  for (const campo of INVOLUCROS) {
    for (const [nome, unica] of [['V2', unicas.viewOnceMessageV2], ['na imagem', unicas['viewOnce na imagem']]]) {
      const m = wm({ remoteJidAlt: ANA_LID }, dentro(campo, unica), { pushName: 'Ana Exemplo' });
      assert.deepEqual(um(m), [], `${campo} ${nome}`);
      assert.deepEqual(um(real(m)), [], `${campo} ${nome}`);
    }
  }
});
await test('visualização única na edição cifrada: nada', () => {
  const key = { remoteJid: ANA, id: 'M0', fromMe: false };
  for (const nova of [unicas.viewOnceMessageV2, unicas['viewOnce na imagem']]) {
    assert.deepEqual(novo().atualizacoes([{ key, update: { message: { editedMessage: { message: nova } } } }]), []);
  }
});
await test('aviso antigo de duração no histórico não desliga a temporária da conversa', () => {
  const eventos = novo().historico({
    chats: [{ id: ANA, ephemeralExpiration: 3600 }],
    messages: [wm({ id: 'H1' }, prot({ type: 3, ephemeralExpiration: 0 })), wm({ id: 'H2' }, texto('depois do aviso'))],
  });
  assert.equal(soMensagens(eventos)[0].somePorSegundos, 3600);
});

section('Lixo');
await test('mais de 300 formas tortas: não lança, não trava, só devolve eventos', () => {
  const explode = () => new Proxy({}, { get() { throw new Error('getter'); }, ownKeys() { throw new Error('chaves'); }, getOwnPropertyDescriptor() { throw new Error('d'); } });
  const comGetter = (campo) => Object.defineProperty({}, campo, { enumerable: true, get() { throw new Error(campo); } });
  let fundo = texto('x');
  for (let i = 0; i < 20_000; i += 1) fundo = { ephemeralMessage: { message: fundo } };
  const ciclo = { conversation: 'a' };
  ciclo.eu = ciclo;
  const atomos = [null, undefined, 0, 1, -1, NaN, Infinity, true, '', 'x', 'x'.repeat(1_000_000), `${'1'.repeat(100_000)}@lid`, [], {}, [null], Symbol('s'), 10n, () => 1,
    explode(), comGetter('key'), comGetter('messages'), ciclo, Buffer.alloc(4)];
  const tortos = [...atomos];
  for (const v of atomos) {
    tortos.push({ key: v }, { key: { remoteJid: v, id: 'a' }, message: texto('a') }, { key: { remoteJid: ANA, id: v }, message: texto('a') },
      wm({}, v), wm({}, texto('a'), { messageTimestamp: v, pushName: v }), wm({ participant: v, remoteJidAlt: v, remoteJid: FAMILIA }, texto('a')),
      wm({}, { protocolMessage: v }), wm({}, prot({ type: 0, key: v })), wm({}, prot({ type: 14, key: { id: 'a' }, editedMessage: v })),
      wm({}, { pollCreationMessage: { options: v, name: v } }), wm({}, temp(v)), { messages: v, chats: v, contacts: v, lidPnMappings: v, keys: v },
      { id: v, name: v, lid: v, phoneNumber: v, subject: v, participants: v, ephemeralExpiration: v }, { key: { remoteJid: ANA, id: 'a' }, update: v });
  }
  tortos.push(wm({}, fundo), wm({}, ciclo), wm({}, comGetter('conversation')), comGetter('message'));
  assert.ok(tortos.length >= 300, `só ${tortos.length}`);
  const t = novo();
  const inicio = Date.now();
  for (const v of tortos) {
    for (const r of [t.mensagens(v), t.mensagens({ messages: [v] }), t.historico(v), t.historico({ messages: [v], chats: [v], contacts: [v], lidPnMappings: [v] }),
      t.apagadas(v), t.apagadas({ keys: [v] }), t.conversasApagadas([v]), t.contatos([v]), t.conversas([v]), t.grupos([v]), t.par(v), t.atualizacoes([v])]) {
      assert.ok(Array.isArray(r));
      assert.ok(r.every((e) => typeof e.tipo === 'string'));
    }
    t.lembrarOriginal(v);
    assert.equal(typeof aceitarHistorico(v), 'boolean');
    assert.equal(typeof ignorarJid(v), 'boolean');
  }
  assert.ok(Date.now() - inicio < 30_000);
  // um torto no meio não leva os bons junto
  assert.equal(soMensagens(t.mensagens({ messages: [comGetter('key'), wm({}, texto('boa'))] })).length, 1);
});

section('Ponta a ponta com a guarda real');
let n = 0;
const abertas = [];
function montar() {
  const g = abrirGuarda({ pasta: path.join(tmp, `g${n += 1}`), chave: crypto.randomBytes(32), agora: () => AGORA });
  abertas.push(g);
  const t = novo();
  return { g, t, entra: (...ms) => g.aplicarVarios(t.mensagens({ messages: ms.map(real) })), textos: () => g.mensagens().map((m) => m.texto) };
}
await test('apagar em grupo quando o autor chega por LID e depois por número', () => {
  const { g, entra, textos } = montar();
  entra(wm({ remoteJid: FAMILIA, participant: ANA, participantAlt: ANA_LID }, texto('apagar isto')));
  entra(wm({ remoteJid: FAMILIA, participant: BRUNO, id: 'R0' }, prot({ type: 0, key: { id: 'M1' } })));
  assert.deepEqual(textos(), ['apagar isto'], 'outra pessoa não apaga');
  entra(wm({ remoteJid: FAMILIA, participant: ANA_LID, participantAlt: ANA, id: 'R1' }, prot({ type: 0, key: { id: 'M1' } })));
  assert.deepEqual(textos(), []);
  g.fechar();
});
await test('edição e temporária', () => {
  const { g, entra, textos } = montar();
  entra(wm({ remoteJid: ANA_LID, remoteJidAlt: ANA }, texto('antes')));
  entra(wm({ id: 'E1' }, prot({ type: 14, key: { id: 'M1' }, editedMessage: texto('depois') })));
  assert.deepEqual(textos(), ['depois']);
  // temporária de 30 s mandada há 60: já venceu
  entra(wm({ id: 'T1' }, temp({ expiration: 30 })), wm({ id: 'T2' }, temp({ expiration: 3600 })));
  assert.deepEqual(g.mensagens().map((m) => m.id).sort(), ['M1', 'T2']);
  g.fechar();
});
await test('visualização única não deixa nada na guarda', () => {
  const { g, t, entra } = montar();
  entra(wm({ remoteJidAlt: ANA_LID }, unicas.viewOnceMessageV2, { pushName: 'Ana Exemplo' }));
  g.aplicarVarios(t.contatos([{ id: ANA, notify: 'Ana Exemplo' }])); // o que a biblioteca avisa depois
  assert.deepEqual(g.numeros(), { mensagens: 0, contatos: 0, ilegiveis: 0 });
  g.fechar();
});
await test('histórico: nomes entram, gente solta não', () => {
  const { g, t } = montar();
  g.aplicarVarios(t.historico({
    contacts: [{ id: ANA, name: 'Ana Exemplo' }, { id: CARLA_LID, notify: 'Carla Exemplo' }],
    lidPnMappings: [{ lid: BRUNO_LID, pn: BRUNO }],
    messages: [real(wm({}, texto('do histórico')))],
  }));
  assert.deepEqual(g.contatos().contatos.map((c) => c.nome), ['Ana Exemplo']);
  assert.equal(g.mensagens().length, 1);
  g.fechar();
});

for (const g of abertas) g.fechar();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} passaram, ${failures.length} falharam`);
if (failures.length) {
  console.log(failures.map((f) => `  - ${f}`).join('\n'));
  process.exit(1);
}
