// Áudio do chat do celular: cliente das duas rotas (fetch falso, sem rede), regras puras e o que o app pede ao Android.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  criarClienteAudio, MSG_AUDIO_SO_EM_CASA, MSG_GRAVACAO_GRANDE, MSG_MUITO_AUDIO, MSG_NADA_A_FALAR, MSG_SEM_FALA, MSG_TRANSCRICAO_FORA, MSG_VOZ_FORA,
} from '../movel/api/audioCliente.ts';
import { destinoDaFala, juntarAoCampo, respostaParaLer, tempoDaGravacao, textoParaFalar } from '../movel/audioLogic.ts';
import { MAX_FALA } from '../movel/chatLogic.ts';

const resp = (status, corpo) => ({ status, text: async () => (corpo === undefined ? '' : JSON.stringify(corpo)) });
const recusa = (code) => ({ error: { code, message: 'texto do servidor' } });
function cliente(responder, extra = {}) {
  const chamadas = [];
  const c = criarClienteAudio({ base: 'https://yui.ts.net/', fetch: async (url, init) => { chamadas.push({ url, init }); return responder(url, init); }, ...extra });
  return { c, chamadas };
}

test('transcrever: manda a gravação em base64 com o acesso do aparelho e devolve o texto', async () => {
  const { c, chamadas } = cliente(() => resp(200, { texto: ' me lembra às 18h ', provedor: 'x' }));
  assert.deepEqual(await c.transcrever('ydk_a_x', 'QUJD', 'm4a'), { ok: true, dados: 'me lembra às 18h' });
  assert.equal(chamadas[0].url, 'https://yui.ts.net/v1/desktop/audio/transcricao');
  assert.equal(chamadas[0].init.method, 'POST');
  assert.equal(chamadas[0].init.redirect, 'error');
  assert.equal(chamadas[0].init.headers.Authorization, 'Bearer ydk_a_x');
  assert.deepEqual(JSON.parse(chamadas[0].init.body), { audio: 'QUJD', formato: 'm4a', origem: 'gravacao' });
});

test('falar: manda só o texto e devolve o WAV em base64', async () => {
  const { c, chamadas } = cliente(() => resp(200, { audio: 'UklGRg==', formato: 'wav', segundos: 2 }));
  assert.deepEqual(await c.falar('t', 'Oi!'), { ok: true, dados: 'UklGRg==' });
  assert.equal(chamadas[0].url, 'https://yui.ts.net/v1/desktop/audio/fala');
  assert.deepEqual(JSON.parse(chamadas[0].init.body), { texto: 'Oi!' });
});

test('recusas: cada uma com a frase própria do áudio, nunca o texto do servidor', async () => {
  const casos = [
    ['transcrever', 422, 'sem-fala', MSG_SEM_FALA], ['transcrever', 413, 'entrada-invalida', MSG_GRAVACAO_GRANDE], ['transcrever', 429, 'muitas-requisicoes', MSG_MUITO_AUDIO],
    ['transcrever', 503, 'transcricao-indisponivel', MSG_TRANSCRICAO_FORA], ['transcrever', 404, 'nao-encontrada', MSG_AUDIO_SO_EM_CASA],
    ['falar', 422, 'nada-a-falar', MSG_NADA_A_FALAR], ['falar', 503, 'fala-indisponivel', MSG_VOZ_FORA], ['falar', 404, 'nao-encontrada', MSG_AUDIO_SO_EM_CASA], ['falar', 429, 'muitas-requisicoes', MSG_MUITO_AUDIO],
  ];
  for (const [metodo, status, codigo, frase] of casos) {
    const r = await cliente(() => resp(status, recusa(codigo))).c[metodo]('t', 'QUJD', 'm4a');
    assert.equal(r.ok, false);
    assert.equal(r.erro.mensagem, frase, `${metodo} ${status}`);
  }
});

test('acesso vencido segue a regra comum (para a conexão renovar e repetir); rede, prazo e resposta estranha viram erro, sem exceção', async () => {
  assert.equal((await cliente(() => resp(401, recusa('aparelho-nao-autorizado'))).c.falar('t', 'oi')).erro.codigo, 'aparelho-nao-autorizado');
  assert.equal((await cliente(() => { throw new TypeError('rede'); }).c.falar('t', 'oi')).erro.codigo, 'yui-fora-do-ar');
  assert.equal((await cliente(() => resp(200, { nada: 1 })).c.transcrever('t', 'QUJD', 'm4a')).erro.codigo, 'yui-fora-do-ar');
  assert.equal((await cliente(() => resp(200, { texto: '  ' })).c.transcrever('t', 'QUJD', 'm4a')).ok, false);
  const lento = cliente((_u, init) => new Promise((_ok, falha) => init.signal.addEventListener('abort', () => falha(Object.assign(new Error('x'), { name: 'AbortError' })))), { prazoMs: 20 });
  assert.equal((await lento.c.falar('t', 'oi')).erro.codigo, 'tempo-esgotado');
});

test('regras: tempo na tela, juntar ao campo e para onde vai o que ela entendeu', () => {
  assert.deepEqual([0, 7_400, 61_000, 120_000, NaN, -5].map(tempoDaGravacao), ['0:00', '0:07', '1:01', '2:00', '0:00', '0:00']);
  assert.equal(juntarAoCampo('', ' oi '), 'oi');
  assert.equal(juntarAoCampo('compra pão ', 'e leite'), 'compra pão e leite');
  assert.equal(destinoDaFala({ campo: '', dito: 'oi', enviarDireto: true }), 'enviar');
  assert.equal(destinoDaFala({ campo: '', dito: 'oi', enviarDireto: false }), 'campo');
  assert.equal(destinoDaFala({ campo: 'rascunho', dito: 'oi', enviarDireto: true }), 'campo', 'nunca manda por cima do que a pessoa escrevia');
  assert.equal(destinoDaFala({ campo: '', dito: 'a'.repeat(MAX_FALA + 1), enviarDireto: true }), 'campo');
});

test('leitura da resposta: sem as marcas; só a última, da Yui, e nunca a que abriu outro app', () => {
  assert.equal(textoParaFalar('**Oi**, Braga!'), 'Oi, Braga!');
  assert.equal(textoParaFalar('   '), null);
  const yui = (extra = {}) => ({ chave: 'r', role: 'assistant', texto: 'Oi!', em: '', situacao: 'ok', ...extra });
  const eu = { chave: 'u', role: 'user', texto: 'oi', em: '', situacao: 'falhou' };
  assert.equal(respostaParaLer([eu, yui()])?.chave, 'r');
  assert.equal(respostaParaLer([yui(), eu]), null, 'o envio falhou: não lê a resposta antiga');
  assert.equal(respostaParaLer([yui({ acao: { app: 'waze' } })]), null);
  assert.equal(respostaParaLer([]), null);
});

test('Android: microfone só com o app na frente (sem gravar nem tocar em segundo plano)', () => {
  const app = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8'));
  const audio = app.expo.plugins.find((p) => Array.isArray(p) && p[0] === 'expo-audio');
  assert.equal(audio[1].enableBackgroundRecording, false);
  assert.equal(audio[1].enableBackgroundPlayback, false);
});
