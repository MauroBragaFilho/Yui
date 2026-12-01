// Entrada automática por moderação (docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA3.md §13), passo 4: a VERIFICAÇÃO DE MODERAÇÃO, sem processar nada.
// Confere: confirmada (marca de moderadora na mensagem da própria conta), inconclusiva até o prazo (sai em silêncio), repetição a cada reconexão e a cada troca de sessão, perda da marca e 403 (para na hora,
// descarta o lote, não volta naquela live), fim da live, limite de 4 h, "sai da live do canal", revogação em andamento, chave desligada, a cota pelo orçamento, e que NADA é enviado à Groq, à IA ou ao chat e
// NADA do chat (texto, nome, ID de autor) é guardado. A live do dono não usa este código. Leitor, relógio e agenda são dublês: sem rede.
// Execução: npm run test:liveverificacao
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { useIsolatedDatabaseDir, assertNotRealDatabaseDir } from './helpers/isolatedDatabaseDir.js';

const isolated = useIsolatedDatabaseDir('yui-live-verif-');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-live-verif-cwd-'));
process.chdir(work);
const OWNER = '111111111111111111';
const CANAL = 'UCaaaaaaaaaaaaaaaaaaaaaa';
const CANAL2 = 'UCbbbbbbbbbbbbbbbbbbbbbb';
const MINHA = 'UCminhacontadayui00000001';
const OUTRA = 'UCoutrapessoadochat0000001';
const VIDEO = 'abcdefghijk';
const VIDEO2 = 'lmnopqrstuv';
const CHAT = 'Cg0KC2FiY2RlZmdoaWpr';
const CHAT2 = 'Cg0KC2xtbm9wcXJzdHV2';
const SEGREDO = 'SEGREDO-DO-CHAT-12345';
const NOME_DE_QUEM_ESCREVEU = 'Nome Secreto Da Pessoa';
process.env.YUI_OWNER_ID = OWNER;
process.env.LOG_LEVEL = 'error';
process.env.YUI_LIVE_AMIGOS_PROVEDOR = 'Provedor Teste'; // o registro de canais guarda o provedor aceito (Liz D7): sem ele nenhum canal registra nem vale
process.env.YUI_AUDIT_FILE = path.join(work, 'logs', 'audit.jsonl');
delete process.env.YUI_POLICY_MODE;
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const { config } = await import('../src/config/index.js');
assertNotRealDatabaseDir(path.resolve(config.database.dir));
const { criarServicoLiveAmigos } = await import('../src/core/liveAmigos/servico.js');
const { criarStoreLiveAmigos } = await import('../src/core/liveAmigos/store.js');
const { criarOrcamento } = await import('../src/core/liveAmigos/orcamento.js');
const { criarRegistroDeCanais, NOME_CANAIS } = await import('../src/core/liveAmigos/canaisAutorizados.js');
const { criarVerificadorDeModeracao, marcaDeModeradora, CUSTO_DA_LEITURA, LIMITE_DA_LIVE_MS, VALIDADE_DA_CONFIRMACAO_MS } = await import('../src/core/liveAmigos/verificacaoModeracao.js');
const { criarEntradaAutoPadrao, criarConferenciaDaPolitica, comAvisoDePrivacidade } = await import('../src/core/liveAmigos/entradaAuto.js');
const { FRASE_DE_ENTRADA: FRASE_FIXA } = await import('../src/core/liveAmigos/fraseDeEntrada.js');
const { LEMBRETE: LEMBRETE_FIXO } = await import('../src/core/liveAmigos/respondedorDeAmigo.js');
const { ErroYoutube } = await import('../src/adaptadores/youtube/api.js');

let passed = 0;
let finished = false;
const test = async (name, fn) => { await fn(); passed++; console.log(`  ✔ ${name}`); };
const quiet = { debug() {}, info() {}, warn() {}, error() {} };
const ehDono = (id) => String(id) === OWNER;
const linhasDaAuditoria = () => (fs.existsSync(process.env.YUI_AUDIT_FILE) ? fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
let relogio = Date.parse('2026-12-01T12:00:00Z');
const agora = () => relogio;
let contador = 0;

// ── As mensagens do chat: só o que a verificação pode olhar (autor e marcas). O texto e o nome estão lá de propósito, para provar que nunca são guardados ──
let numeroDaMensagem = 0;
const msg = (canalId, { moderador = false, dono = false, texto = SEGREDO } = {}) => ({
  id: `msg-${++numeroDaMensagem}`,
  snippet: { type: 'textMessageEvent', publishedAt: new Date(relogio).toISOString(), textMessageDetails: { messageText: texto } },
  authorDetails: { channelId: canalId, displayName: NOME_DE_QUEM_ESCREVEU, isChatModerator: moderador, isChatOwner: dono },
});
const minhaMarcada = () => msg(MINHA, { moderador: true });
const minhaSemMarca = () => msg(MINHA);
const deOutra = (moderador = false) => msg(OUTRA, { moderador });

/** O leitor falso: roteiro de respostas; qualquer método além de lerMensagens e fechar (por exemplo, enviar mensagem) FALHA o teste. */
function leitorFalso(roteiro, estado) {
  const alvo = {
    id: ++estado.leitores,
    fechado: false,
    chamadas: [],
    async lerMensagens(p) {
      this.chamadas.push(p);
      estado.chamadas.push(p);
      const passo = roteiro.length ? roteiro.shift() : { mensagens: [], novaConexao: false };
      const r = typeof passo === 'function' ? await passo(p) : passo;
      if (r instanceof Error) throw r;
      return { proximaPagina: `token-${estado.chamadas.length}`, intervaloMs: 1000, ...r };
    },
    fechar() { this.fechado = true; },
  };
  return new Proxy(alvo, { get(t, k) { if (typeof k === 'string' && !['lerMensagens', 'fechar', 'id', 'fechado', 'chamadas', 'then'].includes(k)) throw new Error(`o verificador usou ${k} do leitor: só lerMensagens e fechar são permitidos`); return t[k]; } });
}
const erro = (code, extra = {}) => Object.assign(new ErroYoutube(code), extra);

/** O canal registrado nasce PENDENTE (prova de propriedade, Liz): estes testes não tratam da prova, então ela é dada direto no arquivo (a prova de verdade é testada em test-live-canais.js). */
const provarNoArquivo = (arquivo) => { const f = JSON.parse(fs.readFileSync(arquivo, 'utf8')); for (const c of f.canais) c.prova = { estado: 'verificada', verificadaEm: new Date(0).toISOString() }; fs.writeFileSync(arquivo, JSON.stringify(f)); };

function montar({ modo = 'observar', roteiro = [], minha = MINHA, comOrcamento = true, prazoMs = 600_000, limiteMs = undefined, registrarCanal = true } = {}) {
  const dir = fs.mkdtempSync(path.join(isolated.dir, `caso-${++contador}-`));
  const env = { ...process.env, DATABASE_DIR: dir, YUI_LIVE_AMIGOS: 'true', YUI_LIVE_ENTRADA_AUTO: modo };
  const orcamento = comOrcamento ? criarOrcamento({ env, agora, logger: quiet }) : null;
  const registro = criarRegistroDeCanais({ env, agora, ehDono, orcamento });
  const reg = registrarCanal ? registro.registrar({ canalId: CANAL, responsavel: 'Ana Souza', politicaVersao: '1.1', autorizacao: true }) : null;
  if (reg) provarNoArquivo(registro.arquivo);
  const estado = { leitores: 0, chamadas: [], criados: [], roteiros: [roteiro] };
  const fila = [];
  let modoAtual = modo;
  const v = criarVerificadorDeModeracao({
    registro: () => registro, env, orcamento, agora, logger: quiet, modo: () => modoAtual, prazoMs: () => prazoMs, ...(limiteMs ? { limiteMs } : {}),
    minhaConta: async () => minha,
    criarLeitor: async () => { const l = leitorFalso(estado.roteiros.length > 1 ? estado.roteiros.shift() : estado.roteiros[0], estado); estado.criados.push(l); return l; },
    agendar: (fn, ms) => { const t = { fn, ms }; fila.push(t); return t; },
    cancelar: (t) => { const i = fila.indexOf(t); if (i >= 0) fila.splice(i, 1); },
  });
  const codigo = reg?.canal?.codigo ?? null;
  return {
    v, registro, orcamento, dir, env, estado, fila, codigo, arquivo: path.join(dir, NOME_CANAIS), definirModo: (x) => { modoAtual = x; },
    /** Roda a próxima tarefa agendada (adianta o relógio pelo tempo dela) e espera ela terminar. @returns {boolean} false se não havia nenhuma */
    async passo() { const t = fila.shift(); if (!t) return false; relogio += t.ms; await t.fn(); return true; },
    async passos(n) { for (let i = 0; i < n; i++) if (!(await this.passo())) return i; return n; },
    comeca: (extra = {}) => v.liveEvento({ tipo: 'live_started', canal: { codigo, canalId: CANAL }, videoId: VIDEO, chatId: CHAT, ...extra }),
    acaba: (extra = {}) => v.liveEvento({ tipo: 'live_ended', canal: { codigo, canalId: CANAL }, videoId: VIDEO, chatId: null, ...extra }),
    statusNoRegistro: () => JSON.parse(fs.readFileSync(path.join(dir, NOME_CANAIS), 'utf8')).canais.find((c) => c.codigo === codigo).moderacao,
  };
}
const fim = (codigo) => linhasDaAuditoria().filter((e) => e.event === 'live_amigos.moderacao_fim' && e.canal === codigo).at(-1);

try {
  console.log('Confirmada: a marca de moderadora na mensagem da própria conta');
  await test('mensagem da própria conta COM a marca: sessão confirmada, status "sim" no registro e auditoria; com observar só registra, com ligado também marca como liberada', async () => {
    for (const modo of ['observar', 'ligado']) {
      const roteiro = [{ mensagens: [deOutra(), minhaMarcada()], novaConexao: true }];
      const m = montar({ modo, roteiro });
      assert.deepEqual(m.comeca(), { ok: true });
      assert.equal(m.v.sessoes()[0].estado, 'verificando');
      await m.passo();
      const s = m.v.estadoDe(m.codigo);
      assert.deepEqual([s.confirmada, s.estado, s.liberada, s.proprias, s.comMarca, s.semMarca, s.conexoes], [true, 'confirmada', modo === 'ligado', 1, 1, 0, 1], modo);
      assert.equal(m.statusNoRegistro().status, 'sim');
      assert.ok(m.statusNoRegistro().em);
      assert.ok(linhasDaAuditoria().some((e) => e.event === 'live_amigos.canal_moderacao' && e.canal === m.codigo && e.status === 'sim'));
      assert.equal(m.fila.length, 1, 'continua só verificando (para notar se perder a marca)');
      assert.ok(m.fila[0].ms >= 20_000, 'confirmada: leitura mais espaçada');
    }
  });
  await test('só vale a marca de moderadora da PRÓPRIA conta: moderador de OUTRA pessoa não confirma, e isChatOwner não vale nas lives de amigos', async () => {
    const m = montar({ roteiro: [{ mensagens: [deOutra(true), msg(MINHA, { dono: true })], novaConexao: true }] });
    m.comeca();
    await m.passo();
    const s = m.v.estadoDe(m.codigo);
    assert.deepEqual([s.confirmada, s.proprias, s.comMarca, s.semMarca], [false, 1, 0, 1]);
    assert.equal(marcaDeModeradora({ isChatOwner: true }), false);
    assert.equal(marcaDeModeradora({ isChatOwner: true }, { aceitaDono: true }), true, 'a regra do dono existe no módulo, mas a live do dono não o usa');
    assert.equal(marcaDeModeradora({ isChatModerator: true }), true);
    assert.equal(marcaDeModeradora({}), false);
    assert.equal(marcaDeModeradora(undefined), false);
  });
  await test('o leitor é pedido para o chat certo e a conferência olha até o histórico (a 1ª leitura sem token)', async () => {
    const m = montar({ roteiro: [{ mensagens: [], novaConexao: true }, { mensagens: [], novaConexao: false }] });
    m.comeca();
    await m.passos(2);
    assert.equal(m.estado.chamadas[0].liveChatId, CHAT);
    assert.equal(m.estado.chamadas[0].pageToken, null);
    assert.equal(m.estado.chamadas[1].pageToken, 'token-1', 'a 2ª leitura continua do token da 1ª');
  });

  console.log('Sem processar nada: nada à Groq, à IA ou ao chat; nada do chat guardado');
  await test('o código da verificação não importa a Groq, a IA, o adaptador do chat nem o cliente que escreve, e o leitor só oferece ler e fechar (qualquer outra chamada falha o teste)', async () => {
    for (const f of ['src/core/liveAmigos/verificacaoModeracao.js']) {
      const t = fs.readFileSync(path.join(RAIZ, f), 'utf8');
      assert.ok(!/groq|llmHandler|isolatedChat|\bai\/|persona|filtros|enviarMensagem|despedir|saudar|falar\(|adaptadores\/youtube|search\.list/i.test(t.replace(/\/\/.*$/gm, '')), `${f} não toca IA, Groq nem escrita`);
    }
    const m = montar({ modo: 'ligado', roteiro: [{ mensagens: [minhaMarcada(), deOutra()], novaConexao: true }] });
    m.comeca();
    await m.passos(3); // se o verificador chamasse enviarMensagem ou qualquer outro método do leitor, o Proxy lançaria
    assert.equal(m.v.estadoDe(m.codigo).confirmada, true);
  });
  await test('NADA do chat fica guardado: nem o texto, nem o nome, nem o ID de quem escreveu aparecem no estado, no registro, no orçamento nem na auditoria', async () => {
    const n0 = linhasDaAuditoria().length;
    const m = montar({ modo: 'ligado', roteiro: [{ mensagens: [deOutra(), deOutra(true), minhaMarcada(), msg(OUTRA, { texto: 'link http://x.y/z @fulano' })], novaConexao: true }] });
    m.comeca();
    await m.passos(2);
    m.acaba();
    const registroTexto = fs.readFileSync(m.arquivo, 'utf8'); // o registro guarda o ID do canal (é o que o dono registrou), e SÓ isso
    const tudo = [JSON.stringify(m.v.sessoes()), JSON.stringify(m.v.bloqueadas()), registroTexto, fs.existsSync(path.join(m.dir, 'orcamento-live.json')) ? fs.readFileSync(path.join(m.dir, 'orcamento-live.json'), 'utf8') : '', JSON.stringify(linhasDaAuditoria().slice(n0)), ...fs.readdirSync(m.dir).map((n) => n)].join('\n');
    for (const proibido of [SEGREDO, NOME_DE_QUEM_ESCREVEU, OUTRA, MINHA, 'fulano', 'msg-']) assert.ok(!tudo.includes(proibido), `não guarda ${proibido}`);
    const semRegistro = tudo.replace(registroTexto, '');
    assert.ok(!semRegistro.includes(CANAL), 'o ID do canal não vai para a auditoria, o orçamento nem o estado');
    assert.ok(!tudo.includes(CHAT) && !tudo.includes(VIDEO), 'nem o ID do vídeo nem o do chat');
    // a sessão só carrega números e o código
    const s = (() => { const m2 = montar({ roteiro: [{ mensagens: [minhaMarcada()], novaConexao: true }] }); m2.comeca(); return m2; })();
    await s.passo();
    assert.deepEqual(Object.keys(s.v.sessoes()[0]).sort(), ['codigo', 'comMarca', 'conexoes', 'confirmada', 'desdeMs', 'estado', 'liberada', 'prazoAteMs', 'proprias', 'reconexoes', 'semMarca']);
    for (const valor of Object.values(s.v.sessoes()[0])) assert.ok(['string', 'number', 'boolean'].includes(typeof valor));
  });
  await test('a auditoria do fim leva só o código do canal, o motivo e números (segundos, conexões, mensagens próprias com e sem marca)', async () => {
    const m = montar({ roteiro: [{ mensagens: [minhaMarcada()], novaConexao: true }] });
    m.comeca();
    await m.passo();
    m.acaba();
    const e = fim(m.codigo);
    assert.deepEqual([e.motivo, e.confirmada, e.proprias, e.comMarca, e.semMarca, e.conexoes, e.reconexoes], ['live-acabou', true, 1, 1, 0, 1, 0]);
    assert.deepEqual(Object.keys(e).filter((k) => !['seq', 'prev_hash', 'ts', 'event', 'userId', 'role', 'platform', 'channelKind', 'hash', 'hmac'].includes(k)).sort(), ['canal', 'comMarca', 'conexoes', 'confirmada', 'motivo', 'proprias', 'reconexoes', 'segundos', 'semMarca']);
    const dic = fs.readFileSync(path.join(RAIZ, 'apps/yui-app/src/auditoriaLogic.ts'), 'utf8');
    assert.ok(dic.includes("'live_amigos.moderacao_fim'"));
  });

  console.log('Ausente, desconhecida ou inconclusiva: sai em silêncio no prazo');
  await test('sem nenhuma mensagem própria até o prazo (10 min): sai em silêncio, status "desconhecido", leitor fechado, e não volta naquela live', async () => {
    const m = montar({ roteiro: [{ mensagens: [deOutra(), deOutra(true)], novaConexao: true }] });
    const t0 = relogio;
    m.comeca();
    let guarda = 0;
    while (m.v.sessoes().length && guarda++ < 200) await m.passo();
    assert.deepEqual(m.v.sessoes(), []);
    assert.deepEqual(m.statusNoRegistro().status, 'desconhecido');
    assert.equal(m.estado.criados.at(-1).fechado, true);
    assert.equal(fim(m.codigo).motivo, 'prazo');
    assert.ok(relogio - t0 >= 600_000, 'esperou os 10 minutos do prazo padrão');
    assert.deepEqual(m.comeca(), { ok: false, motivo: 'bloqueada' }, 'mesma live: não volta');
    assert.deepEqual(m.v.bloqueadas(), [{ codigo: m.codigo, lives: 1 }]);
    assert.equal(m.v.liveEvento({ tipo: 'live_started', canal: { codigo: m.codigo, canalId: CANAL }, videoId: VIDEO2, chatId: CHAT2 }).ok, true, 'outra live do mesmo canal: tenta de novo');
    assert.equal(m.orcamento.retrato().reservado, 0, 'nada ficou reservado');
  });
  await test('só mensagens próprias SEM a marca até o prazo: sai em silêncio e o status é "nao"', async () => {
    const m = montar({ roteiro: [{ mensagens: [minhaSemMarca(), minhaSemMarca()], novaConexao: true }] });
    m.comeca();
    let guarda = 0;
    while (m.v.sessoes().length && guarda++ < 200) await m.passo();
    assert.equal(m.statusNoRegistro().status, 'nao');
    assert.equal(fim(m.codigo).semMarca, 2);
  });
  await test('o prazo é configurável (aqui 2 minutos) e a marca que chega ANTES do prazo confirma', async () => {
    const m = montar({ prazoMs: 120_000, roteiro: [{ mensagens: [], novaConexao: true }] });
    const t0 = relogio;
    m.comeca();
    let guarda = 0;
    while (m.v.sessoes().length && guarda++ < 100) await m.passo();
    assert.ok(relogio - t0 >= 120_000 && relogio - t0 < 5 * 60_000, 'saiu perto dos 2 minutos');
    const n = montar({ prazoMs: 120_000, roteiro: [{ mensagens: [], novaConexao: true }, { mensagens: [], novaConexao: false }, { mensagens: [minhaMarcada()], novaConexao: false }] });
    n.comeca();
    await n.passos(3);
    assert.equal(n.v.estadoDe(n.codigo).confirmada, true);
  });
  await test('sem a conta da própria Yui (sem credencial ou live do YouTube desligada): sai em silêncio, sem abrir leitor e sem mexer no status', async () => {
    const m = montar({ minha: null });
    m.comeca();
    await m.passo();
    assert.deepEqual(m.v.sessoes(), []);
    assert.equal(m.estado.leitores, 0);
    assert.equal(fim(m.codigo).motivo, 'sem-credencial');
    assert.equal(m.statusNoRegistro().status, 'desconhecido');
  });

  console.log('Perdeu a marca: para na hora');
  await test('mensagem própria SEM a marca depois de confirmada: encerra no ato, descarta o resto do lote sem olhar, marca "nao", fecha o leitor, libera a cota e não volta naquela live', async () => {
    const m = montar({ modo: 'ligado', roteiro: [{ mensagens: [minhaMarcada()], novaConexao: true }, { mensagens: [minhaSemMarca(), minhaMarcada(), minhaMarcada()], novaConexao: true }] });
    m.comeca();
    await m.passo();
    assert.equal(m.v.estadoDe(m.codigo).liberada, true);
    await m.passo();
    assert.deepEqual(m.v.sessoes(), []);
    assert.equal(m.statusNoRegistro().status, 'nao');
    const e = fim(m.codigo);
    assert.deepEqual([e.motivo, e.proprias, e.comMarca, e.semMarca], ['sem-marca', 2, 1, 1], 'as duas marcadas depois da perda NÃO foram olhadas');
    assert.equal(m.estado.criados.at(-1).fechado, true);
    assert.equal(m.orcamento.retrato().reservado, 0);
    assert.equal(m.fila.length, 0, 'nada agendado');
    assert.deepEqual(m.comeca(), { ok: false, motivo: 'bloqueada' });
    assert.equal(m.v.liveEvento({ tipo: 'live_started', canal: { codigo: m.codigo, canalId: CANAL }, videoId: VIDEO2, chatId: CHAT2 }).ok, true, 'outra live: a verificação recomeça');
  });
  await test('403 (permissão) depois de confirmada: perdeu a marca, para na hora; 403 antes de confirmar: sai em silêncio com "desconhecido"; os dois sem voltar naquela live', async () => {
    const a = montar({ roteiro: [{ mensagens: [minhaMarcada()], novaConexao: true }, erro('SEM_PERMISSAO', { status: 403 })] });
    a.comeca();
    await a.passos(2);
    assert.deepEqual(a.v.sessoes(), []);
    assert.equal(a.statusNoRegistro().status, 'nao');
    assert.equal(fim(a.codigo).motivo, '403-depois-de-confirmada');
    assert.deepEqual(a.comeca(), { ok: false, motivo: 'bloqueada' });
    const b = montar({ roteiro: [erro('SEM_PERMISSAO', { status: 403 })] });
    b.comeca();
    await b.passo();
    assert.deepEqual(b.v.sessoes(), []);
    assert.equal(b.statusNoRegistro().status, 'desconhecido');
    assert.equal(fim(b.codigo).motivo, '403');
    assert.deepEqual(b.comeca(), { ok: false, motivo: 'bloqueada' });
  });
  await test('uma leitura que ainda estava em andamento quando a sessão acabou é DESCARTADA sem olhar (nem confirma, nem marca)', async () => {
    let soltar;
    const m = montar({ roteiro: [() => new Promise((ok) => { soltar = () => ok({ mensagens: [minhaMarcada()], novaConexao: true }); })] });
    m.comeca();
    const andando = m.passo();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(m.v.sair(null), 1, 'o dono mandou sair no meio da leitura');
    soltar();
    await andando;
    assert.equal(m.statusNoRegistro().status, 'desconhecido', 'a marca que chegou depois não foi olhada');
    assert.ok(!linhasDaAuditoria().some((e) => e.event === 'live_amigos.canal_moderacao' && e.canal === m.codigo && e.status === 'sim'));
    assert.equal(m.orcamento.retrato().reservado, 0);
  });

  console.log('Repetição: a cada reconexão e a cada troca de sessão');
  await test('reconexão (leitor refeito depois de um erro): a confirmação cai, o histórico é lido de novo (sem token) e só confirma de novo se a marca aparecer', async () => {
    const m = montar({ roteiro: [{ mensagens: [minhaMarcada()], novaConexao: true }, erro('FLUXO_INDISPONIVEL'), { mensagens: [deOutra()], novaConexao: true }, { mensagens: [minhaMarcada()], novaConexao: false }] });
    m.estado.roteiros = [[{ mensagens: [minhaMarcada()], novaConexao: true }, erro('FLUXO_INDISPONIVEL')], [{ mensagens: [deOutra()], novaConexao: true }, () => ({ mensagens: [minhaMarcada()], novaConexao: false })]]; // a marca de depois da reconexão é criada na hora (publishedAt novo)
    m.comeca();
    await m.passo();
    assert.equal(m.v.estadoDe(m.codigo).confirmada, true);
    await m.passo(); // o erro: reconexão
    let s = m.v.estadoDe(m.codigo);
    assert.deepEqual([s.confirmada, s.estado, s.reconexoes], [false, 'verificando', 1]);
    assert.equal(m.estado.criados[0].fechado, true, 'o leitor velho foi fechado');
    await m.passo(); // novo leitor, sem a marca ainda
    assert.equal(m.estado.criados.length, 2);
    assert.equal(m.estado.criados[1].chamadas[0].pageToken, null, 'sem token: o histórico é lido de novo');
    assert.equal(m.v.estadoDe(m.codigo).confirmada, false);
    await m.passo();
    assert.equal(m.v.estadoDe(m.codigo).confirmada, true, 'confirmou de novo');
    assert.equal(m.v.estadoDe(m.codigo).reconexoes, 1);
  });
  await test('reconexão sem a marca até o novo prazo: sai em silêncio (a confirmação antiga não vale mais) e o status volta a "desconhecido"', async () => {
    const m = montar({ roteiro: [{ mensagens: [minhaMarcada()], novaConexao: true }, erro('REDE')] });
    m.estado.roteiros = [[{ mensagens: [minhaMarcada()], novaConexao: true }, erro('REDE')], [{ mensagens: [deOutra()], novaConexao: true }]];
    m.comeca();
    await m.passos(2);
    assert.equal(m.statusNoRegistro().status, 'sim');
    let guarda = 0;
    while (m.v.sessoes().length && guarda++ < 200) await m.passo();
    assert.equal(m.statusNoRegistro().status, 'desconhecido');
    assert.equal(fim(m.codigo).motivo, 'prazo');
  });
  await test('falhas seguidas demais: sai em silêncio (e a rotação normal da conexão, sem erro, NÃO conta como reconexão)', async () => {
    const m = montar({ roteiro: [erro('REDE'), erro('REDE'), erro('REDE'), erro('REDE')] });
    m.estado.roteiros = [[erro('REDE')], [erro('REDE')], [erro('REDE')], [erro('REDE')], [erro('REDE')]];
    m.comeca();
    let guarda = 0;
    while (m.v.sessoes().length && guarda++ < 50) await m.passo();
    assert.equal(fim(m.codigo).motivo, 'falhas-seguidas');
    const calma = montar({ roteiro: [{ mensagens: [], novaConexao: true }, { mensagens: [], novaConexao: true }, { mensagens: [], novaConexao: true }, { mensagens: [], novaConexao: true }] });
    calma.comeca();
    await calma.passos(4);
    assert.equal(calma.v.estadoDe(calma.codigo).reconexoes, 0);
    assert.equal(calma.estado.leitores, 1, 'o mesmo leitor o tempo todo');
    assert.equal(calma.v.estadoDe(calma.codigo).conexoes, 4);
  });
  await test('troca de sessão (outra live ou outro chat do mesmo canal): a verificação recomeça do zero; o mesmo aviso repetido não faz nada', async () => {
    const m = montar({ roteiro: [{ mensagens: [minhaMarcada()], novaConexao: true }] });
    m.estado.roteiros = [[{ mensagens: [minhaMarcada()], novaConexao: true }], [{ mensagens: [], novaConexao: true }]];
    m.comeca();
    await m.passo();
    assert.equal(m.v.estadoDe(m.codigo).confirmada, true);
    assert.deepEqual(m.comeca(), { ok: true, igual: true });
    assert.equal(m.v.sessoes().length, 1);
    assert.deepEqual(m.v.liveEvento({ tipo: 'live_started', canal: { codigo: m.codigo, canalId: CANAL }, videoId: VIDEO2, chatId: CHAT2 }), { ok: true });
    const s = m.v.estadoDe(m.codigo);
    assert.deepEqual([s.confirmada, s.estado, s.proprias], [false, 'verificando', 0]);
    assert.equal(m.estado.criados[0].fechado, true);
    assert.equal(fim(m.codigo).motivo, 'troca-de-sessao');
    const outro = montar({ roteiro: [] });
    outro.comeca();
    assert.deepEqual(outro.v.liveEvento({ tipo: 'live_started', canal: { codigo: outro.codigo, canalId: CANAL }, videoId: VIDEO, chatId: CHAT2 }), { ok: true }, 'mesmo vídeo, outro chat');
    assert.equal(outro.v.sessoes().length, 1);
  });

  console.log('Fim da live, limite de 4 h, "sai da live", revogação e chave desligada');
  await test('fim da live (live_ended): sai, fecha o leitor e a live seguinte (mesmo ID) volta a ser verificada', async () => {
    const m = montar({ roteiro: [{ mensagens: [minhaMarcada()], novaConexao: true }] });
    m.comeca();
    await m.passo();
    assert.deepEqual(m.acaba(), { ok: true });
    assert.deepEqual(m.v.sessoes(), []);
    assert.equal(m.estado.criados[0].fechado, true);
    assert.equal(fim(m.codigo).motivo, 'live-acabou');
    assert.equal(m.comeca().ok, true);
  });
  await test('o fim do chat durante a leitura (LIVE_ACABOU) também encerra, sem bloquear', async () => {
    const m = montar({ roteiro: [erro('LIVE_ACABOU')] });
    m.comeca();
    await m.passo();
    assert.deepEqual(m.v.sessoes(), []);
    assert.equal(fim(m.codigo).motivo, 'live-acabou');
    assert.deepEqual(m.v.bloqueadas(), []);
  });
  await test('limite de 4 h: confirmada e lendo, sai quando completa 4 horas', async () => {
    const m = montar({ roteiro: [{ mensagens: [minhaMarcada()], novaConexao: true }] });
    m.comeca();
    await m.passo();
    relogio += LIMITE_DA_LIVE_MS;
    await m.passo();
    assert.deepEqual(m.v.sessoes(), []);
    assert.equal(fim(m.codigo).motivo, 'limite-4h');
    assert.equal(LIMITE_DA_LIVE_MS, 4 * 3_600_000);
  });
  await test('"sai da live do canal <código>" e "sai das lives dos canais": pela conversa do dono, encerram a verificação e não voltam naquela live; outra pessoa não consegue', async () => {
    const dir = fs.mkdtempSync(path.join(isolated.dir, `caso-${++contador}-`));
    const env = { ...process.env, DATABASE_DIR: dir, YUI_LIVE_AMIGOS: 'true', YUI_LIVE_ENTRADA_AUTO: 'observar' };
    const orcamento = criarOrcamento({ env, agora, logger: quiet });
    const s = criarServicoLiveAmigos({ env, store: criarStoreLiveAmigos({ env }), ehDono, agora, logger: quiet, orcamento });
    const fila = [];
    const estado = { leitores: 0, chamadas: [] };
    const v = criarVerificadorDeModeracao({
      registro: () => s.registroDeCanais(), orcamento, agora, logger: quiet, modo: () => 'observar', minhaConta: async () => MINHA,
      criarLeitor: async () => leitorFalso([{ mensagens: [minhaMarcada()], novaConexao: true }], estado), agendar: (fn, ms) => { const t = { fn, ms }; fila.push(t); return t; }, cancelar: (t) => { const i = fila.indexOf(t); if (i >= 0) fila.splice(i, 1); },
    });
    s.definirEntradaAuto(v);
    const r = await s.comando({ userId: OWNER, texto: `registra o canal da live ${CANAL} responsável Ana Souza política 1.1 autorização sim` });
    const codigo = /amigo-[a-z2-9]{16}/.exec(r.texto)[0];
    const r2 = await s.comando({ userId: OWNER, texto: `registra o canal da live ${CANAL2} responsável Bia política 1.1 autorização sim` });
    const codigo2 = /amigo-[a-z2-9]{16}/.exec(r2.texto)[0];
    provarNoArquivo(s.registroDeCanais().arquivo); // a prova de propriedade tem teste próprio (test-live-canais.js)
    // o avisador avisa as duas lives pelo caminho de verdade (serviço -> verificação)
    assert.equal(s.liveEvento({ tipo: 'live_started', canalId: CANAL, videoId: VIDEO, chatId: CHAT, emMs: relogio }).ok, true);
    assert.equal(s.liveEvento({ tipo: 'live_started', canalId: CANAL2, videoId: VIDEO2, chatId: CHAT2, emMs: relogio }).ok, true);
    assert.deepEqual(s.verificacoes().map((x) => x.codigo).sort(), [codigo, codigo2].sort());
    assert.match((await s.comando({ userId: '999999999999999999', texto: `sai da live do canal ${codigo}` })).texto, /Só o dono/);
    assert.equal(s.verificacoes().length, 2);
    assert.match((await s.comando({ userId: OWNER, texto: `sai da live do canal ${codigo}` })).texto, /Saí de 1 live/);
    assert.deepEqual(s.verificacoes().map((x) => x.codigo), [codigo2]);
    assert.equal(s.liveEvento({ tipo: 'live_started', canalId: CANAL, videoId: VIDEO, chatId: CHAT, emMs: relogio }).ok, true, 'o serviço guarda que está no ar');
    assert.equal(s.verificacoes().length, 1, 'mas a verificação não volta naquela live');
    assert.match((await s.comando({ userId: OWNER, texto: 'sai das lives dos canais' })).texto, /Saí de 1 live/);
    assert.deepEqual(s.verificacoes(), []);
    assert.match((await s.comando({ userId: OWNER, texto: `sai da live do canal ${codigo}` })).texto, /Não estou verificando/);
  });
  await test('revogar ou apagar o canal com a verificação em andamento: ela sai AGORA, sem esperar a próxima rodada, e a live não volta', async () => {
    const dir = fs.mkdtempSync(path.join(isolated.dir, `caso-${++contador}-`));
    const env = { ...process.env, DATABASE_DIR: dir, YUI_LIVE_AMIGOS: 'true', YUI_LIVE_ENTRADA_AUTO: 'ligado' };
    const orcamento = criarOrcamento({ env, agora, logger: quiet });
    const s = criarServicoLiveAmigos({ env, store: criarStoreLiveAmigos({ env }), ehDono, agora, logger: quiet, orcamento });
    const estado = { leitores: 0, chamadas: [] };
    const v = criarVerificadorDeModeracao({
      registro: () => s.registroDeCanais(), orcamento, agora, logger: quiet, modo: () => 'ligado', minhaConta: async () => MINHA,
      criarLeitor: async () => leitorFalso([], estado), agendar: (fn, ms) => ({ fn, ms }), cancelar: () => {},
    });
    s.definirEntradaAuto(v);
    const codigo = /amigo-[a-z2-9]{16}/.exec((await s.comando({ userId: OWNER, texto: `registra o canal da live ${CANAL} responsável Ana política 1.1 autorização sim` })).texto)[0];
    provarNoArquivo(s.registroDeCanais().arquivo);
    s.liveEvento({ tipo: 'live_started', canalId: CANAL, videoId: VIDEO, chatId: CHAT, emMs: relogio });
    assert.equal(s.verificacoes().length, 1);
    await s.comando({ userId: OWNER, texto: `revoga o canal da live ${codigo}` });
    assert.deepEqual(s.verificacoes(), []);
    assert.equal(linhasDaAuditoria().filter((e) => e.event === 'live_amigos.moderacao_fim' && e.canal === codigo).at(-1).motivo, 'canal-sem-valer');
    assert.equal(s.liveEvento({ tipo: 'live_started', canalId: CANAL, videoId: VIDEO, chatId: CHAT, emMs: relogio }).ok, false, 'revogado: o aviso é ignorado');
    assert.deepEqual(s.verificacoes(), []);
  });
  await test('chave desligada: o aviso é ignorado sem abrir leitor; desligada no meio, a sessão sai na próxima rodada', async () => {
    const off = montar({ modo: 'off' });
    assert.deepEqual(off.comeca(), { ok: false, motivo: 'desligado' });
    assert.equal(off.estado.leitores, 0);
    assert.deepEqual(off.v.sessoes(), []);
    const m = montar({ roteiro: [{ mensagens: [minhaMarcada()], novaConexao: true }] });
    m.comeca();
    await m.passo();
    m.definirModo('off');
    await m.passo();
    assert.deepEqual(m.v.sessoes(), []);
    assert.equal(fim(m.codigo).motivo, 'chave-desligada');
  });

  console.log('Liz: validade da confirmação, reconexão, limite de 4 h e bloqueios que sobrevivem ao reinício');
  /** Um verificador extra ligado ao MESMO registro, orçamento e DATABASE_DIR de `m` (o reinício do processo, ou um respondedor de mentira que só guarda o que recebeu). */
  const verificadorExtra = (m, { roteiro = [], criarResponder = undefined, ...opcoes } = {}) => {
    const fila = [];
    const estado = { leitores: 0, chamadas: [] };
    const v = criarVerificadorDeModeracao({
      registro: () => m.registro, env: m.env, orcamento: m.orcamento, agora, logger: quiet, modo: () => 'ligado', prazoMs: () => 600_000, minhaConta: async () => MINHA,
      criarLeitor: async () => leitorFalso(roteiro, estado), criarResponder,
      agendar: (fn, ms) => { const t = { fn, ms }; fila.push(t); return t; }, cancelar: (t) => { const i = fila.indexOf(t); if (i >= 0) fila.splice(i, 1); }, ...opcoes,
    });
    return { v, fila, async passo(ms = null) { const t = fila.shift(); if (!t) return false; relogio += ms ?? t.ms; await t.fn(); return true; } };
  };
  const comecaEm = (v, codigo, videoId = VIDEO, chatId = CHAT) => v.liveEvento({ tipo: 'live_started', canal: { codigo, canalId: CANAL }, videoId, chatId });
  const marcadaPublicadaHa = (ms) => { const x = minhaMarcada(); x.snippet.publishedAt = new Date(relogio - ms).toISOString(); return x; };

  await test('Liz: a confirmação vale 10 minutos (VALIDADE_DA_CONFIRMACAO_MS, com opção na criação): vencida, o portão do respondedor FECHA e só o portão da batida fica aberto', async () => {
    assert.equal(VALIDADE_DA_CONFIRMACAO_MS, 10 * 60_000);
    const m = montar({ modo: 'ligado' });
    const infos = [];
    const e = verificadorExtra(m, { roteiro: [{ mensagens: [minhaMarcada()], novaConexao: true }, () => ({ mensagens: [] })], criarResponder: (info) => { infos.push(info); return { ativo: true, iniciar() {}, mensagens() {}, pausar() {}, retomar() {}, parar() {} }; } });
    comecaEm(e.v, m.codigo);
    await e.passo();
    const info = infos[0];
    assert.equal(info.validadeMs, VALIDADE_DA_CONFIRMACAO_MS);
    assert.equal(info.portao(), true);
    relogio += VALIDADE_DA_CONFIRMACAO_MS - 1000;
    assert.deepEqual([info.vigente(), info.portao()], [true, true]);
    relogio += 2000;
    assert.deepEqual([info.vigente(), info.portao(), info.portaoDeBatida()], [false, false, true]);
    e.v.parar();
    // a opção na criação (para os testes): 2 minutos
    const n = montar({ modo: 'ligado' });
    const infos2 = [];
    const e2 = verificadorExtra(n, { validadeMs: 2 * 60_000, roteiro: [{ mensagens: [minhaMarcada()], novaConexao: true }], criarResponder: (info) => { infos2.push(info); return { ativo: true, iniciar() {}, mensagens() {}, pausar() {}, retomar() {}, parar() {} }; } });
    comecaEm(e2.v, n.codigo);
    await e2.passo();
    relogio += 2 * 60_000 + 1000;
    assert.equal(infos2[0].portao(), false);
    e2.v.parar();
  });
  await test('Liz: com a batida enviada (aoBater), a marca de volta renova o portão; sem ela até o prazo: status desconhecido, encerra e bloqueia a live', async () => {
    const m = montar({ modo: 'ligado' });
    const infos = [];
    const resp = () => ({ ativo: true, iniciar() {}, mensagens() {}, pausar() {}, retomar() {}, parar() {} });
    const e = verificadorExtra(m, { roteiro: [{ mensagens: [minhaMarcada()], novaConexao: true }, () => ({ mensagens: [] }), () => ({ mensagens: [minhaMarcada()] })], criarResponder: (info) => { infos.push(info); return resp(); } });
    comecaEm(e.v, m.codigo);
    await e.passo();
    relogio += VALIDADE_DA_CONFIRMACAO_MS + 1000;
    assert.equal(infos[0].portao(), false);
    infos[0].aoBater();
    await e.passo(); // leitura sem a marca: o portão continua fechado
    assert.equal(infos[0].portao(), false);
    await e.passo(); // a marca voltou: renovou
    assert.equal(infos[0].portao(), true);
    assert.equal(e.v.sessoes().length, 1);
    e.v.parar();
    // sem a marca até o prazo
    const n = montar({ modo: 'ligado' });
    const infosN = [];
    const e2 = verificadorExtra(n, { roteiro: [{ mensagens: [minhaMarcada()], novaConexao: true }], criarResponder: (info) => { infosN.push(info); return resp(); } });
    comecaEm(e2.v, n.codigo);
    await e2.passo();
    relogio += VALIDADE_DA_CONFIRMACAO_MS + 1000;
    infosN[0].aoBater();
    let guarda = 0;
    while (e2.v.sessoes().length && guarda++ < 100) await e2.passo(60_000);
    assert.deepEqual(e2.v.sessoes(), []);
    assert.equal(JSON.parse(fs.readFileSync(path.join(n.dir, NOME_CANAIS), 'utf8')).canais.find((c) => c.codigo === n.codigo).moderacao.status, 'desconhecido');
    assert.equal(fim(n.codigo).motivo, 'prazo');
    assert.equal(comecaEm(e2.v, n.codigo).motivo, 'bloqueada');
  });
  await test('Liz: mensagem própria sem data válida NÃO confirma (e não derruba): só o publishedAt conta', async () => {
    const semData = minhaMarcada();
    delete semData.snippet.publishedAt;
    const dataRuim = minhaMarcada();
    dataRuim.snippet.publishedAt = 'ontem de tarde';
    const m = montar({ roteiro: [{ mensagens: [semData, dataRuim], novaConexao: true }, { mensagens: [minhaMarcada()], novaConexao: false }] });
    m.comeca();
    await m.passo();
    assert.deepEqual([m.v.estadoDe(m.codigo).confirmada, m.v.estadoDe(m.codigo).comMarca, m.v.estadoDe(m.codigo).semMarca], [false, 0, 0]);
    await m.passo();
    assert.equal(m.v.estadoDe(m.codigo).confirmada, true, 'com data válida confirma');
    m.v.sair();
  });
  await test('Liz: depois de uma RECONEXÃO só vale a mensagem própria publicada DEPOIS dela: o histórico antigo com a marca não confirma, e o antigo sem a marca não derruba', async () => {
    const m = montar({ roteiro: [{ mensagens: [minhaMarcada()], novaConexao: true }, erro('REDE')] });
    m.estado.roteiros = [
      [{ mensagens: [minhaMarcada()], novaConexao: true }, erro('REDE')],
      [() => ({ mensagens: [marcadaPublicadaHa(3_600_000)], novaConexao: true }), () => ({ mensagens: [marcadaPublicadaHa(1_800_000)], novaConexao: false }), () => ({ mensagens: [minhaMarcada()], novaConexao: false }), () => { const x = minhaSemMarca(); x.snippet.publishedAt = new Date(relogio - 3_600_000).toISOString(); return { mensagens: [x], novaConexao: false }; }],
    ];
    m.comeca();
    await m.passo();
    assert.equal(m.v.estadoDe(m.codigo).confirmada, true);
    await m.passo(); // o erro: reconexão
    assert.equal(m.v.estadoDe(m.codigo).confirmada, false);
    await m.passo(); // o histórico de 1 hora atrás, com a marca
    await m.passo(); // e o de meia hora atrás
    assert.equal(m.v.estadoDe(m.codigo).confirmada, false, 'o histórico antigo não confirma');
    assert.equal(m.v.estadoDe(m.codigo).proprias, 3, 'a 1ª confirmação e os dois do histórico');
    await m.passo(); // uma mensagem DEPOIS da reconexão
    assert.equal(m.v.estadoDe(m.codigo).confirmada, true);
    await m.passo(); // um resto de histórico SEM a marca, publicado antes da reconexão: não derruba
    assert.equal(m.v.sessoes().length, 1);
    assert.equal(m.v.estadoDe(m.codigo).confirmada, true);
    m.v.sair();
  });
  await test('Liz: o limite de 4 h BLOQUEIA a live (o mesmo live_started reemitido não abre mais 4 h); só o fim da live (live_ended) libera', async () => {
    const m = montar({ roteiro: [{ mensagens: [minhaMarcada()], novaConexao: true }] });
    m.comeca();
    await m.passo();
    relogio += LIMITE_DA_LIVE_MS;
    await m.passo();
    assert.deepEqual(m.v.sessoes(), []);
    assert.equal(fim(m.codigo).motivo, 'limite-4h');
    assert.deepEqual(m.comeca(), { ok: false, motivo: 'bloqueada' });
    assert.deepEqual(m.v.sessoes(), []);
    assert.deepEqual(m.v.bloqueadas(), [{ codigo: m.codigo, lives: 1 }]);
    m.acaba();
    assert.deepEqual(m.comeca(), { ok: true }, 'uma live nova (depois do fim) começa de novo');
    m.v.sair();
  });
  await test('Liz: o bloqueio da live SOBREVIVE a um reinício (segunda instância, mesmo DATABASE_DIR), guarda só { codigo, videoId, motivo, em }, vale 48 h e libera no fim da live', async () => {
    const m = montar({ roteiro: [{ mensagens: [minhaMarcada()], novaConexao: true }] });
    m.comeca();
    await m.passo();
    assert.equal(m.v.sair(), 1); // "sai da live": bloqueia
    const arquivo = path.join(m.dir, 'live-amigos-bloqueios.json');
    assert.ok(fs.existsSync(arquivo));
    const bruto = fs.readFileSync(arquivo, 'utf8');
    const lido = JSON.parse(bruto);
    assert.equal(lido.itens.length, 1);
    assert.deepEqual(Object.keys(lido.itens[0]).sort(), ['codigo', 'em', 'motivo', 'videoId']);
    assert.deepEqual([lido.itens[0].codigo, lido.itens[0].videoId, lido.itens[0].motivo], [m.codigo, VIDEO, 'dono-mandou-sair']);
    for (const proibido of [CANAL, CHAT, MINHA, SEGREDO, NOME_DE_QUEM_ESCREVEU, 'Ana Souza']) assert.ok(!bruto.includes(proibido), `o arquivo não leva ${proibido}`);
    // o "reinício": outro verificador, outra memória, o mesmo diretório
    const e = verificadorExtra(m);
    assert.deepEqual(comecaEm(e.v, m.codigo), { ok: false, motivo: 'bloqueada' });
    assert.equal(e.v.sessoes().length, 0);
    assert.equal(comecaEm(e.v, m.codigo, VIDEO2, CHAT2).ok, true, 'outra live do mesmo canal não está bloqueada');
    e.v.parar();
    // o fim da live libera (e o arquivo some do item)
    e.v.liveEvento({ tipo: 'live_ended', canal: { codigo: m.codigo, canalId: CANAL }, videoId: VIDEO, chatId: null });
    assert.deepEqual(JSON.parse(fs.readFileSync(arquivo, 'utf8')).itens, []);
    // vale 48 h
    m.registro.valido(m.codigo);
    const f = verificadorExtra(m);
    f.v.liveEvento({ tipo: 'live_started', canal: { codigo: m.codigo, canalId: CANAL }, videoId: VIDEO, chatId: CHAT });
    f.v.sair();
    const g = verificadorExtra(m);
    assert.equal(comecaEm(g.v, m.codigo).motivo, 'bloqueada');
    relogio += 48 * 3_600_000 + 1000;
    assert.equal(comecaEm(g.v, m.codigo).ok, true, 'passadas 48 h o bloqueio caduca');
    g.v.parar();
  });
  await test('Liz: arquivo de bloqueios ilegível = TUDO bloqueado (falha fechada), e ele não é sobrescrito; no máximo 50 itens', async () => {
    const m = montar({ roteiro: [] });
    const arquivo = path.join(m.dir, 'live-amigos-bloqueios.json');
    fs.writeFileSync(arquivo, '{ isto nao e json');
    const e = verificadorExtra(m);
    assert.deepEqual(comecaEm(e.v, m.codigo), { ok: false, motivo: 'bloqueada' });
    assert.deepEqual(comecaEm(e.v, m.codigo, VIDEO2, CHAT2), { ok: false, motivo: 'bloqueada' }, 'qualquer live fica bloqueada');
    fs.writeFileSync(arquivo, JSON.stringify({ outra: 'forma' }));
    assert.equal(comecaEm(verificadorExtra(m).v, m.codigo).motivo, 'bloqueada', 'formato estranho também');
    const antes = fs.readFileSync(arquivo, 'utf8');
    const { criarBloqueios } = await import('../src/core/liveAmigos/bloqueios.js');
    criarBloqueios({ env: m.env, agora, logger: quiet }).bloquear(m.codigo, VIDEO, 'teste');
    assert.equal(fs.readFileSync(arquivo, 'utf8'), antes, 'o arquivo ilegível não é "curado" sozinho');
    fs.rmSync(arquivo);
    const livre = verificadorExtra(m);
    assert.equal(comecaEm(livre.v, m.codigo).ok, true, 'sem o arquivo (apagado pelo dono) volta ao normal');
    livre.v.parar();
    const b = criarBloqueios({ env: { ...m.env, DATABASE_DIR: fs.mkdtempSync(path.join(isolated.dir, `bloq-${++contador}-`)) }, agora, logger: quiet });
    for (let i = 0; i < 60; i++) b.bloquear(m.codigo, `video${String(i).padStart(6, '0')}`, 'teste');
    assert.equal(JSON.parse(fs.readFileSync(b.arquivo, 'utf8')).itens.length, 50);
    assert.equal(b.bloqueada(m.codigo, 'video000059'), true);
  });

  console.log('A cota passa pelo orçamento');
  await test('cada leitura reserva 5 unidades e só gasta se abriu conexão; sem saldo, sai em silêncio sem ler', async () => {
    const m = montar({ roteiro: [{ mensagens: [], novaConexao: true }, { mensagens: [], novaConexao: false }, { mensagens: [], novaConexao: true }] });
    m.comeca();
    await m.passos(3);
    assert.equal(CUSTO_DA_LEITURA, 5);
    assert.equal(m.orcamento.retrato().amigos[m.codigo], 10, 'duas conexões abertas = 10 unidades (a leitura sem conexão não gastou)');
    assert.equal(m.orcamento.retrato().reservado, 0);
    const sem = montar({ roteiro: [{ mensagens: [minhaMarcada()], novaConexao: true }] });
    sem.orcamento.gastarAmigo(sem.codigo, 2998);
    sem.comeca();
    await sem.passo();
    assert.deepEqual(sem.v.sessoes(), []);
    assert.equal(sem.estado.leitores, 0, 'nem abriu leitor');
    assert.match(fim(sem.codigo).motivo, /^sem-cota/);
  });
  await test('o erro de leitura que abriu conexão também é cobrado (e o que não abriu, não)', async () => {
    const m = montar({ roteiro: [erro('REDE', { novaConexao: true }), erro('REDE')] });
    m.estado.roteiros = [[erro('REDE', { novaConexao: true })], [erro('REDE')]];
    m.comeca();
    await m.passos(2);
    assert.equal(m.orcamento.retrato().amigos[m.codigo], 5);
  });

  console.log('Montagem de produção e a live do dono');
  await test('política §2 e avaliação (salvaguarda 1): a frase de entrada e o lembrete levam o aviso da IA externa e o endereço da política, cabendo no chat (200); nenhuma outra mensagem muda', () => {
    const env = { YUI_LIVE_AMIGOS_POLITICA_URL: 'https://maurobragafilho.github.io/yui-privacidade/', YUI_LIVE_AMIGOS_PROVEDOR: 'Groq' };
    for (const base of [FRASE_FIXA, LEMBRETE_FIXO]) {
      const t = comAvisoDePrivacidade(base, env);
      assert.ok(t.startsWith(base), 'a frase fixa continua igual no começo');
      assert.match(t, /IA externa/);
      assert.match(t, /Privacidade: maurobragafilho\.github\.io\/yui-privacidade$/);
      assert.ok(t.length <= 200, `cabe no chat (${t.length})`);
    }
    assert.equal(comAvisoDePrivacidade('Boa pergunta! Eu curto RPG.', env), 'Boa pergunta! Eu curto RPG.', 'resposta da IA não ganha nada');
    assert.equal(comAvisoDePrivacidade(FRASE_FIXA, { YUI_LIVE_AMIGOS_PROVEDOR: 'Groq' }), FRASE_FIXA, 'sem política: a frase fica como está');
    const longa = { ...env, YUI_LIVE_AMIGOS_POLITICA_URL: `https://exemplo.com.br/${'p'.repeat(70)}/` };
    const curta = comAvisoDePrivacidade(LEMBRETE_FIXO, longa);
    assert.ok(curta.length <= 200 && curta.includes('Privacidade: exemplo.com.br/') && !curta.includes('IA externa'), 'passou do limite: fica só o endereço');
    const enorme = { ...env, YUI_LIVE_AMIGOS_POLITICA_URL: `https://exemplo.com.br/${'p'.repeat(200)}/` };
    assert.equal(comAvisoDePrivacidade(LEMBRETE_FIXO, enorme), LEMBRETE_FIXO, 'nem o endereço cabe: a frase sai sozinha');
  });
  await test('Liz (B2): a montagem só manda a frase e só responde com a política CONFERIDA no ar: sem resultado ainda = não; marcador de rascunho = não; página certa = sim; guardada 10 min', async () => {
    let t = 1_000_000;
    const chamadas = [];
    let resposta = { ok: false, motivo: 'marcador-pendente' };
    const avisos = [];
    const env = { YUI_LIVE_AMIGOS_POLITICA_URL: 'https://exemplo.com.br/privacidade-live/', YUI_LIVE_AMIGOS_PROVEDOR: 'Groq' };
    const conferida = criarConferenciaDaPolitica({ env, agora: () => t, logger: { warn: (m) => avisos.push(m) }, verificarPolitica: async (url) => { chamadas.push(url); return resposta; } });
    assert.equal(conferida(), false, 'ainda sem resultado: falha fechada');
    await conferida.aguardar();
    assert.equal(conferida(), false, 'página com marcador de rascunho');
    assert.equal(chamadas.length, 1);
    assert.match(avisos.join(' '), /marcador-pendente/);
    t += 30_000;
    assert.equal(conferida(), false);
    assert.equal(chamadas.length, 1, 'a recusa fica guardada por 1 min');
    resposta = { ok: true, motivo: null };
    t += 31_000;
    conferida();
    await conferida.aguardar();
    assert.equal(conferida(), true);
    assert.equal(chamadas.length, 2);
    t += 9 * 60_000;
    assert.equal(conferida(), true);
    assert.equal(chamadas.length, 2, 'a aprovação fica guardada por 10 min');
    const semEndereco = criarConferenciaDaPolitica({ env: { YUI_LIVE_AMIGOS_PROVEDOR: 'Groq' }, verificarPolitica: async () => ({ ok: true }) });
    assert.equal(semEndereco(), false);
    const verificarFalha = criarConferenciaDaPolitica({ env, logger: { warn() {} }, verificarPolitica: async () => { throw new Error('rede'); } });
    verificarFalha();
    await verificarFalha.aguardar();
    assert.equal(verificarFalha(), false, 'erro na conferência = não');
  });
  await test('a montagem de produção só lê a credencial da Yui com a live do YouTube ligada: sem ela, sai em silêncio sem carregar o gRPC', async () => {
    const dir = fs.mkdtempSync(path.join(isolated.dir, `caso-${++contador}-`));
    const env = { ...process.env, DATABASE_DIR: dir, YUI_LIVE_AMIGOS: 'true', YUI_LIVE_ENTRADA_AUTO: 'observar', YUI_YOUTUBE_LIVE: 'false', YUI_YOUTUBE_TOKEN_ARQUIVO: path.join(dir, 'nao-existe.json') };
    const s = criarServicoLiveAmigos({ env, store: criarStoreLiveAmigos({ env }), ehDono, agora, logger: quiet });
    const fila = [];
    const v = criarEntradaAutoPadrao({ env, logger: quiet, registro: () => s.registroDeCanais(), agora, agendar: (fn, ms) => { const t = { fn, ms }; fila.push(t); return t; }, cancelar: () => {} });
    s.definirEntradaAuto(v);
    await s.comando({ userId: OWNER, texto: `registra o canal da live ${CANAL} responsável Ana política 1.1 autorização sim` });
    provarNoArquivo(s.registroDeCanais().arquivo);
    s.liveEvento({ tipo: 'live_started', canalId: CANAL, videoId: VIDEO, chatId: CHAT, emMs: relogio });
    assert.equal(v.sessoes().length, 1);
    await fila.shift().fn();
    assert.deepEqual(v.sessoes(), []);
  });
  await test('de ponta a ponta com o leitor em fluxo de VERDADE contra um servidor gRPC falso em 127.0.0.1: a marca isChatModerator da conta da Yui chega pelo proto e confirma; sem a marca não confirma; só leitura (nenhum pedido de escrita existe)', async () => {
    const { criarLeitorEmFluxo, carregarGrpcPadrao } = await import('../src/core/live/fluxo.js');
    const { grpc, Servico } = await carregarGrpcPadrao();
    let marcada = true;
    const pedidos = [];
    const srv = new grpc.Server();
    srv.addService(Servico.service, {
      StreamList(call) {
        pedidos.push({ liveChatId: call.request.liveChatId, pageToken: call.request.pageToken ?? null, autorizado: call.metadata.get('authorization')[0] === 'Bearer token-falso' });
        call.write({ nextPageToken: 'T1', items: [
          { id: 'a1', snippet: { type: 'TEXT_MESSAGE_EVENT', textMessageDetails: { messageText: SEGREDO } }, authorDetails: { channelId: OUTRA, displayName: NOME_DE_QUEM_ESCREVEU, isChatModerator: true } },
          { id: 'a2', snippet: { type: 'TEXT_MESSAGE_EVENT', publishedAt: new Date(relogio).toISOString(), textMessageDetails: { messageText: 'oi' } }, authorDetails: { channelId: MINHA, displayName: 'Yui', ...(marcada ? { isChatModerator: true } : {}) } },
        ] });
        setTimeout(() => { try { call.end(); } catch { /* */ } }, 30);
      },
    });
    const porta = await new Promise((resolve, reject) => srv.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? reject(e) : resolve(p))));
    const leitores = [];
    try {
      for (const caso of [{ marcada: true, confirma: true }, { marcada: false, confirma: false }]) {
        marcada = caso.marcada;
        const m = montar({ roteiro: [] });
        const fila = [];
        const v = criarVerificadorDeModeracao({
          registro: () => m.registro, orcamento: m.orcamento, agora, logger: quiet, modo: () => 'observar', minhaConta: async () => MINHA,
          criarLeitor: async ({ pausaMs }) => { const l = criarLeitorEmFluxo({ obterToken: async () => 'token-falso', carregarGrpc: carregarGrpcPadrao, endereco: `127.0.0.1:${porta}`, credenciais: (g) => g.credentials.createInsecure(), pausaMs }); leitores.push(l); return l; },
          agendar: (fn, ms) => { const t = { fn, ms }; fila.push(t); return t; }, cancelar: () => {},
        });
        v.liveEvento({ tipo: 'live_started', canal: { codigo: m.codigo, canalId: CANAL }, videoId: VIDEO, chatId: CHAT });
        await fila.shift().fn();
        const s = v.estadoDe(m.codigo);
        assert.equal(s.confirmada, caso.confirma, `marcada=${caso.marcada}`);
        assert.deepEqual([s.proprias, s.comMarca, s.semMarca], caso.marcada ? [1, 1, 0] : [1, 0, 1], 'só a mensagem da própria conta conta (a de outra pessoa, mesmo moderadora, não)');
        assert.equal(s.conexoes, 1);
        assert.equal(m.orcamento.retrato().amigos[m.codigo], 5, 'uma conexão aberta = 5 unidades');
        v.parar();
      }
      assert.ok(pedidos.length >= 2 && pedidos.every((p) => p.liveChatId === CHAT && p.autorizado === true));
      assert.deepEqual(Object.keys(Servico.service).filter((k) => /insert|send|write|post/i.test(k)), [], 'o serviço gRPC usado só tem a leitura (StreamList)');
    } finally {
      for (const l of leitores) l.fechar();
      srv.forceShutdown();
    }
  });
  await test('a live do dono NÃO usa a verificação nem o registro: nenhum arquivo dela os cita, e o fluxo e o serviço dela ficam como estavam', () => {
    for (const f of ['src/core/live/servico.js', 'src/core/live/fluxo.js', 'src/core/live/ponte.js', 'src/core/live/credencial.js', 'src/adaptadores/youtube/adaptador.js']) {
      assert.ok(!/verificacaoModeracao|entradaAuto\.js|canaisAutorizados|marcaDeModeradora/.test(fs.readFileSync(path.join(RAIZ, f), 'utf8')), `${f} não conhece a verificação`);
    }
  });

  finished = true;
} finally {
  try { (await import('../src/database/db.js')).closeAllDatabases(); } catch { /* */ }
  process.chdir(os.tmpdir());
  process.on('exit', () => { try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* */ } });
  isolated.cleanup();
}
console.log(`\n${passed} testes OK${finished ? '' : ', E O TESTE NÃO CHEGOU AO FIM'}`);
process.exitCode = finished ? 0 : 1;
setTimeout(() => { console.log('FALHA: o processo não terminou sozinho'); process.exit(3); }, 5000).unref();
