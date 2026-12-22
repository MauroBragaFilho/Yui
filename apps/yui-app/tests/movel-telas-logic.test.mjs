// Lógica das telas do celular (M1): id de conversa nova, lista, estado do chat, Central, Lembretes, Memória, abas, erros e orbe.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AVISO_PARTE_ANTIGA, aoEnviar, aoFalhar, aoResponder, chatDaConversa, chatVazio, ehIdDeConversa, MAX_FALA, montarLista, novoIdDeConversa, semConversa, semFalhas, tempoRelativo, tituloDa, validarFala,
} from '../movel/chatLogic.ts';
import { AVISO_APROVAR_SO_PELA_DM, dataCurta, linhaDosPedidos, montarCentral, montarLembretes, montarMemoria, semPendencia, textoDaConfirmacao } from '../movel/centralLogic.ts';
import { ABAS } from '../movel/abasLogic.ts';
import { pedeNovoPareamento, textoDoErro } from '../movel/erroLogic.ts';
import { animacaoDoOrbe, ANIMACAO_DO_ORBE, FRASE_PENSANDO, ORBE_CORES } from '../movel/orbeLogic.ts';
import { RE_ID_CONVERSA } from '../movel/api/conversasCliente.ts';

const AGORA = Date.parse('2026-11-30T12:00:00.000Z');
const conv = (id, extra = {}) => ({ id, titulo: `T ${id}`, origem: 'celular', criadaEm: '2026-11-30T10:00:00.000Z', atualizadaEm: '2026-11-30T10:00:00.000Z', mensagens: 2, compactada: false, ...extra });

test('novoIdDeConversa: 24 hex aleatórios no formato que o servidor aceita', () => {
  const bytes = (n) => new Uint8Array(n).map((_, i) => 250 + (i % 6));
  const id = novoIdDeConversa(bytes);
  assert.equal(id.length, 24);
  assert.match(id, RE_ID_CONVERSA);
  assert.equal(ehIdDeConversa(id), true);
  assert.equal(ehIdDeConversa('ABCDEF012345'), false, 'maiúsculas não valem');
  assert.equal(ehIdDeConversa('abc'), false);
  // ids diferentes quando os bytes diferem
  assert.notEqual(novoIdDeConversa(() => new Uint8Array(12).fill(1)), novoIdDeConversa(() => new Uint8Array(12).fill(2)));
  // resposta curta do gerador falha alto, em vez de mandar um id inválido ao servidor
  assert.throws(() => novoIdDeConversa(() => new Uint8Array(4)));
});

test('tempoRelativo: agora, minutos, horas, ontem, dias e data', () => {
  const ha = (ms) => new Date(AGORA - ms).toISOString();
  assert.equal(tempoRelativo(ha(10_000), AGORA), 'agora');
  assert.equal(tempoRelativo(ha(5 * 60_000), AGORA), 'há 5 min');
  assert.equal(tempoRelativo(ha(3 * 3_600_000), AGORA), 'há 3 h');
  assert.equal(tempoRelativo(ha(30 * 3_600_000), AGORA), 'ontem');
  assert.equal(tempoRelativo(ha(4 * 86_400_000), AGORA), 'há 4 dias');
  assert.match(tempoRelativo(ha(40 * 86_400_000), AGORA), /^\d{2}\/\d{2}\/\d{4}$/);
  assert.equal(tempoRelativo('lixo', AGORA), '');
});

test('montarLista: mais nova primeiro, sem id repetido, marca as do Desktop e fala em singular/plural', () => {
  const a = conv('aaaaaaaaaaaa', { origem: 'desktop', atualizadaEm: '2026-11-30T09:00:00.000Z', mensagens: 1, compactada: true });
  const b = conv('bbbbbbbbbbbb', { atualizadaEm: '2026-11-30T11:55:00.000Z' });
  const repetida = conv('bbbbbbbbbbbb', { titulo: 'duplicada' });
  const lista = montarLista([a, b, repetida], AGORA);
  assert.deepEqual(lista.map((i) => i.id), ['bbbbbbbbbbbb', 'aaaaaaaaaaaa']);
  assert.equal(lista[1].doDesktop, true);
  assert.equal(lista[1].origemRotulo, 'Do computador');
  assert.equal(lista[0].origemRotulo, 'Do celular');
  assert.equal(lista[1].mensagensTexto, '1 mensagem');
  assert.equal(lista[0].mensagensTexto, '2 mensagens');
  assert.equal(lista[0].quando, 'há 5 min');
  assert.equal(lista[1].compactada, true);
  assert.match(lista[1].rotuloAcessivel, /Do computador/);
  assert.deepEqual(montarLista([], AGORA), []);
});

test('semConversa tira só a conversa apagada', () => {
  assert.deepEqual(semConversa([conv('aaaaaaaaaaaa'), conv('bbbbbbbbbbbb')], 'aaaaaaaaaaaa').map((c) => c.id), ['bbbbbbbbbbbb']);
});

test('chatDaConversa: o resumo vira o aviso "parte antiga resumida" e só entram as falas', () => {
  const aberta = { id: 'aaaaaaaaaaaa', titulo: 'Papo', origem: 'desktop', criadaEm: '', atualizadaEm: '', resumo: 'Falamos do projeto.', mensagens: [
    { role: 'user', texto: 'oi', em: 'x', origem: 'desktop' }, { role: 'assistant', texto: 'olá', em: 'y', origem: 'desktop' },
  ] };
  const e = chatDaConversa(aberta);
  assert.equal(e.resumo, 'Falamos do projeto.');
  assert.equal(AVISO_PARTE_ANTIGA, 'Parte antiga da conversa resumida');
  assert.deepEqual(e.bolhas.map((b) => [b.role, b.texto, b.situacao]), [['user', 'oi', 'ok'], ['assistant', 'olá', 'ok']]);
  assert.equal(chatDaConversa({ ...aberta, resumo: null }).resumo, null);
  assert.equal(new Set(e.bolhas.map((b) => b.chave)).size, 2, 'chaves únicas');
});

test('fluxo do chat: enviar mostra a fala e a Yui pensando; responder fecha; falhar mantém a fala para reenviar', () => {
  let e = chatVazio('aaaaaaaaaaaa');
  assert.equal(e.titulo, 'Nova conversa');
  e = aoEnviar(e, 'Qual é o plano de hoje?', AGORA);
  assert.equal(e.pensando, true);
  assert.equal(e.titulo, 'Qual é o plano de hoje?');
  assert.deepEqual(e.bolhas.map((b) => b.situacao), ['enviando']);

  const ok = aoResponder(e, 'Reunião às 9h.', AGORA + 1000);
  assert.equal(ok.pensando, false);
  assert.deepEqual(ok.bolhas.map((b) => [b.role, b.situacao]), [['user', 'ok'], ['assistant', 'ok']]);
  assert.equal(new Set(ok.bolhas.map((b) => b.chave)).size, 2);

  const falhou = aoFalhar(e);
  assert.equal(falhou.pensando, false);
  assert.deepEqual(falhou.bolhas.map((b) => b.situacao), ['falhou']);
  assert.equal(falhou.bolhas.length, 1, 'nenhuma resposta inventada');
  assert.equal(semFalhas(falhou).bolhas.length, 0, 'reenviar tira a fala que falhou antes de repor');

  // o título só nasce na primeira fala
  const seg = aoEnviar(ok, 'outra coisa', AGORA + 2000);
  assert.equal(seg.titulo, 'Qual é o plano de hoje?');
});

test('validarFala e tituloDa: vazia, grande demais, título de uma linha com até 60 caracteres', () => {
  assert.equal(validarFala('   ').ok, false);
  assert.equal(validarFala('x'.repeat(MAX_FALA + 1)).ok, false);
  assert.deepEqual(validarFala('  oi  '), { ok: true, texto: 'oi' });
  assert.equal(MAX_FALA, 4000);
  assert.equal(tituloDa('linha 1\n\n   linha 2').includes('\n'), false);
  assert.equal(tituloDa('a'.repeat(100)).length, 60);
  assert.equal(tituloDa('   '), 'Nova conversa');
});

test('Central: estado, alertas, "precisa de você" só com recusar e o aviso de que aprovar é pela DM', () => {
  const resumo = {
    yui: { estado: 'aviso', frase: 'Estou de olho em uma coisa', versao: '2.3', noArDesde: null },
    alertas: [{ nivel: 'problema', texto: 'Disco quase cheio' }, { nivel: 'aviso', texto: 'RAM alta' }],
    pendencias: { autorizacoesDesktop: 1, planos: 1 },
    proximosLembretes: [{ id: 1, texto: 'Pagar luz', quando: '2026-12-01T12:00:00.000Z', quandoTexto: 'amanhã às 9h' }],
    guarda: { decisoesHoje: 5, negadasHoje: 2 },
  };
  const aprov = {
    autorizacoes: [{ id: '11111111-1111-1111-1111-111111111111', ferramenta: 'apagar_arquivo', alvo: 'C:\\x.txt', consequencia: 'Remove o arquivo', pedidaEm: '', expiraEm: '' }],
    planos: [{ id: 'abc123', titulo: 'Reorganizar pastas', resumo: 'Mover 40 arquivos', pedidaEm: '' }],
  };
  const v = montarCentral(resumo, aprov);
  assert.equal(v.estado.rotulo, 'Atenção');
  assert.equal(v.estado.corNome, 'amarelo');
  assert.equal(v.alertas.length, 2);
  assert.deepEqual(v.precisaDeVoce.map((p) => p.tipo), ['autorizacao', 'plano']);
  assert.match(v.precisaDeVoce[0].rotuloRecusar, /Recusar apagar_arquivo/);
  assert.equal(semPendencia(v, 'abc123').precisaDeVoce.length, 1);
  assert.match(AVISO_APROVAR_SO_PELA_DM, /só pode recusar/);
  assert.match(AVISO_APROVAR_SO_PELA_DM, /DM/);
  // sem leitura das aprovações a central ainda aparece
  assert.equal(montarCentral(resumo, null).precisaDeVoce.length, 0);
  // estado desconhecido nunca vira "ok"
  assert.equal(montarCentral({ ...resumo, yui: { ...resumo.yui, estado: 'novo-demais' } }, null).estado.rotulo, 'Sem leitura');
});

test('Central: pedidos lidos x falhou, pedidosNoResumo e linhaDosPedidos', () => {
  const base = { yui: { estado: 'ok', frase: '', versao: '1', noArDesde: null }, alertas: [], proximosLembretes: [], guarda: { decisoesHoje: 0, negadasHoje: 0 } };
  const comPend = (pendencias) => ({ ...base, pendencias });
  const vazio = { autorizacoes: [], planos: [] };
  // leitura ok
  const ok = montarCentral(comPend({ autorizacoesDesktop: 0, planos: 0 }), vazio);
  assert.equal(ok.pedidos, 'lidos');
  assert.equal(ok.pedidosNoResumo, 0);
  assert.deepEqual(linhaDosPedidos(ok), { tipo: 'vazio', texto: 'Nada esperando você agora.' });
  // leitura falhou: nunca diz "nada esperando"
  const f0 = montarCentral(comPend({ autorizacoesDesktop: 0, planos: 0 }), null);
  assert.equal(f0.pedidos, 'falhou');
  assert.deepEqual(linhaDosPedidos(f0), { tipo: 'falhou', texto: 'Não consegui ver os pedidos agora.' });
  assert.equal(linhaDosPedidos(montarCentral(comPend({ autorizacoesDesktop: 1, planos: 0 }), null)).texto, 'Não consegui ver os pedidos agora. A Yui tem 1 pedido esperando.');
  assert.equal(linhaDosPedidos(montarCentral(comPend({ autorizacoesDesktop: 2, planos: 1 }), null)).texto, 'Não consegui ver os pedidos agora. A Yui tem 3 pedidos esperando.');
  // soma defensiva
  assert.equal(montarCentral(comPend({ autorizacoesDesktop: 2, planos: 3 }), vazio).pedidosNoResumo, 5);
  assert.equal(montarCentral(base, null).pedidosNoResumo, 0);
  assert.equal(montarCentral(comPend({ autorizacoesDesktop: 'x', planos: -4 }), null).pedidosNoResumo, 0);
  assert.equal(montarCentral(comPend({ autorizacoesDesktop: NaN, planos: 2 }), null).pedidosNoResumo, 2);
  // com lista, mostra a lista (mesmo se a leitura estiver marcada como falha)
  const comLista = montarCentral(comPend({ autorizacoesDesktop: 1, planos: 0 }), { autorizacoes: [{ id: 'a', ferramenta: 'x', alvo: '', consequencia: '', pedidaEm: '', expiraEm: '' }], planos: [] });
  assert.deepEqual(linhaDosPedidos(comLista), { tipo: 'lista', texto: '' });
  // semPendencia preserva os campos novos
  const s = semPendencia(comLista, 'a');
  assert.equal(s.pedidos, 'lidos');
  assert.equal(s.pedidosNoResumo, 1);
  assert.equal(linhaDosPedidos(s).tipo, 'vazio');
});

test('confirmações: toda ação que apaga ou recusa tem texto próprio', () => {
  for (const a of ['recusar-aprovacao', 'apagar-lembrete', 'apagar-memoria', 'apagar-conversa', 'desconectar']) assert.ok(textoDaConfirmacao(a).length > 10, a);
  assert.match(textoDaConfirmacao('desconectar'), /pareia de novo/);
});

test('Lembretes e Memória: ordem e rótulos', () => {
  const l = montarLembretes([
    { id: 2, texto: 'B', quando: '2026-12-02T10:00:00.000Z', quandoTexto: 'dia 2', repete: 'toda semana' },
    { id: 1, texto: 'A', quando: '2026-12-01T10:00:00.000Z', quandoTexto: 'dia 1' },
    { id: 3, texto: 'C', quando: 'invalida', quandoTexto: '' },
  ]);
  assert.deepEqual(l.map((x) => x.id), [1, 2, 3]);
  assert.equal(l[1].repete, 'toda semana');
  assert.match(l[1].rotuloAcessivel, /Repete toda semana/);
  assert.equal(l[2].quandoTexto, 'invalida');

  const m = montarMemoria([{ id: 7, texto: 'velha', criadaEm: '2026-01-05T12:00:00.000Z' }, { id: 'a9', texto: 'nova', criadaEm: '2026-11-05T12:00:00.000Z' }]);
  assert.deepEqual(m.map((x) => x.id), ['a9', '7']);
  assert.match(m[0].criadaEm, /^\d{2}\/11\/2026$/);
  assert.equal(dataCurta('lixo'), '');
});

test('abas: Chat, Central, Lembretes, Memória e a Conta só com o ícone', () => {
  assert.deepEqual(ABAS.map((a) => a.rotulo), ['Chat', 'Central', 'Lembretes', 'Memória', 'Conta']);
  assert.deepEqual(ABAS.filter((a) => !a.mostraRotulo).map((a) => a.chave), ['conta']);
  assert.equal(new Set(ABAS.map((a) => a.chave)).size, 5);
});

test('textoDoErro: sem rede manda abrir o Tailscale; frase do servidor se mantém; novo pareamento', () => {
  assert.equal(textoDoErro({ codigo: 'yui-fora-do-ar', mensagem: 'Yui fora do ar' }), 'Yui fora do ar. Abra o Tailscale no celular e tente de novo');
  assert.equal(textoDoErro({ codigo: 'yui-fora-do-ar', mensagem: 'Resposta inesperada da Yui' }), 'Resposta inesperada da Yui');
  assert.equal(textoDoErro({ codigo: 'tempo-esgotado', mensagem: 'Tempo esgotado' }), 'Tempo esgotado. Tente de novo');
  assert.equal(textoDoErro({ codigo: 'muitas-requisicoes', mensagem: 'Muitas mensagens seguidas' }), 'Muitas mensagens seguidas');
  assert.equal(pedeNovoPareamento({ codigo: 'renovacao-reutilizada', mensagem: '' }), true);
  assert.equal(pedeNovoPareamento({ codigo: 'tempo-esgotado', mensagem: '' }), false);
});

test('orbe: cores do roxo da Yui, "pensando" mais rápido que parado e sem pulso quando se pede menos movimento', () => {
  assert.equal(ORBE_CORES.nucleo, '#8a3fe6');
  assert.equal(FRASE_PENSANDO, 'Yui está pensando…');
  assert.ok(ANIMACAO_DO_ORBE.reasoning.periodoMs < ANIMACAO_DO_ORBE.idle.periodoMs);
  const parado = animacaoDoOrbe('reasoning', true);
  assert.equal(parado.escalaMaxima, 1);
  assert.equal(parado.opacidadeMinima, 1);
  assert.equal(animacaoDoOrbe('reasoning', false).escalaMaxima, ANIMACAO_DO_ORBE.reasoning.escalaMaxima);
});

test('aoResponder: a ação entra só na bolha da resposta; sem ação o campo nem existe', () => {
  const acao = { tipo: 'abrir', app: 'youtube-music', url: 'https://music.youtube.com/watch?v=abcdefghijk', rotulo: 'Tocar no YouTube Music' };
  const e = aoEnviar(chatVazio('aaaaaaaaaaaa'), 'toca uma música', AGORA);
  const com = aoResponder(e, 'Tocando.', AGORA + 1000, acao);
  assert.deepEqual(com.bolhas[1].acao, acao);
  assert.equal('acao' in com.bolhas[0], false);
  const sem = aoResponder(e, 'Oi.', AGORA + 1000);
  assert.equal('acao' in sem.bolhas[1], false);
});
