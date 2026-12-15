// Yui Desktop, 13/12: o ESTADO AO VIVO do cérebro (YUI_DESKTOP_ESTADO_VIVO, nasce off): o rastreador e o fluxo SSE de src/core/desktop/estadoVivo.js, a rota
// GET /v1/desktop/estado (src/core/desktop/rotas.js), a instrumentação (chat, ferramentas do servidor, transcrição, fala e a aprovação na DM) e o encanamento de
// segurança (guarda de rotas, matriz de permissões, fora da lista do Funnel). Só dublês: relógio e temporizadores falsos, requisição e resposta falsas (nenhum socket,
// nenhum processo), armazenamento temporário. Execução: npm run test:desktopestadovivo   (node tests/test-desktop-estado-vivo.js)
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-desktop-estado-vivo-'));
const DONO = '111111111111111111';
Object.assign(process.env, {
  DATABASE_DIR: tmp, YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: DONO, YUI_TRUSTED_IDS: '', YUI_MEMORY_ENABLED: 'true', YUI_ALERTS: 'false',
  LOG_LEVEL: 'error', YUI_APPROVALS_FILE: '', YUI_FUSO: 'America/Cuiaba', YUI_DESKTOP: 'ativo', YUI_DESKTOP_LOG: path.join(tmp, 'desktop.jsonl'), YUI_HISTORICO_COMPARTILHADO: 'false',
});
for (const k of ['YUI_POLICY_MODE', 'YUI_READ_ONLY', 'AI_BACKEND', 'AI_BASE_URL', 'YUI_IA_PERFIS', 'YUI_IA_PERFIS_ARQUIVO', 'AI_PRIVATE_LOCAL_ONLY', 'YUI_DESKTOP_AGENTE_MODELO', 'YUI_DESKTOP_ESTADO_VIVO',
  'YUI_DESKTOP_FERRAMENTAS_SERVIDOR', 'YUI_GOOGLE', 'YUI_GOOGLE_ESCRITA', 'YUI_TOOLS_PC_ENABLED']) delete process.env[k];

const { initMemory } = await import('../src/core/index.js');
const { buildContext } = await import('../src/core/permissions.js');
const EV = await import('../src/core/desktop/estadoVivo.js');
const { despacharRotaDesktop, ehRotaDesktopS2, criarFioDoDesktop } = await import('../src/core/desktop/rotas.js');
const { criarConversas } = await import('../src/core/desktop/conversas.js');
const S = await import('../src/core/desktop/ferramentasServidor.js');
const { createApprovalManager } = await import('../src/core/security/approvalManager.js');
const { criarAprovacoesDoDesktop } = await import('../src/core/orquestracao/desktopAprovacao.js');
const { actionForRoute } = await import('../src/core/security/routeGuard.js');
const { MATRIX } = await import('../src/core/security/permissionMatrix.js');
const { CATALOGO } = await import('../src/core/painelConfig.js');
const AP = await import('../src/core/api/acessoPublico.js');
await initMemory();

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`  ok   ${name}`); };

// ───────────────────────── dublês ─────────────────────────

/** Relógio e temporizadores falsos: `avancar(ms)` roda o que venceu, na ordem. */
function relogio(inicio = Date.parse('2026-12-13T12:00:00Z')) {
  let t = inicio; let n = 0; const fila = new Map();
  const agendar = (fn, ms, cada = null) => { n += 1; fila.set(n, { at: t + ms, fn, cada }); return n; };
  return {
    now: () => t,
    agora: () => new Date(t),
    setTimer: (fn, ms) => agendar(fn, ms),
    clearTimer: (id) => { fila.delete(id); },
    setIntervalo: (fn, ms) => agendar(fn, ms, ms),
    clearIntervalo: (id) => { fila.delete(id); },
    pendentes: () => fila.size,
    avancar(ms) {
      const alvo = t + ms;
      for (;;) {
        let prox = null;
        for (const [id, e] of fila) if (e.at <= alvo && (!prox || e.at < prox[1].at)) prox = [id, e];
        if (!prox) break;
        t = Math.max(t, prox[1].at);
        if (prox[1].cada) prox[1].at += prox[1].cada; else fila.delete(prox[0]);
        prox[1].fn();
      }
      t = alvo;
    },
  };
}

function reqFalso({ method = 'GET', headers = {}, corpo = null } = {}) {
  let r;
  if (corpo === null) { r = new EventEmitter(); r.resume = () => {}; } else { r = Readable.from([Buffer.from(JSON.stringify(corpo))]); }
  r.method = method; r.headers = { ...headers }; r.socketTimeout = 'nunca-definido';
  r.socket = { setTimeout: (ms) => { r.socketTimeout = ms; }, setKeepAlive() {}, setNoDelay() {} };
  return r;
}
class ResFalso extends EventEmitter {
  constructor() { super(); this.status = null; this.headers = {}; this.chunks = []; this.headersSent = false; this.writableEnded = false; this.destroyed = false; this.writableLength = 0; }
  writeHead(s, h) { this.status = s; this.headers = h; this.headersSent = true; }
  flushHeaders() {}
  write(c) { this.chunks.push(String(c)); return true; }
  end(c) { if (c !== undefined) this.chunks.push(String(c)); this.writableEnded = true; this.emit('close'); }
  get texto() { return this.chunks.join(''); }
  get json() { return JSON.parse(this.texto); }
}
/** Os quadros SSE de uma resposta: [{ evento, dados }]. */
const quadros = (res) => res.texto.split('\n\n').filter((q) => /^event: /m.test(q)).map((q) => ({ evento: /^event: (.+)$/m.exec(q)[1], dados: JSON.parse(/^data: (.+)$/m.exec(q)[1]) }));

const ctxDe = (aparelhoId = 'ap-estado-1', userId = DONO) => ({ ...buildContext({ platform: 'api', userId, isDM: true }), principal: { tipo: 'aparelho', aparelhoId, userId }, canal: 'desktop:owner' });
const CTX = ctxDe();
const CTX_MEMBRO = { ...buildContext({ platform: 'api', userId: '222222222222222222', isDM: true }), principal: { tipo: 'aparelho', aparelhoId: 'ap-estado-2', userId: '222222222222222222' }, canal: 'desktop:owner' };
assert.equal(CTX.role, 'OWNER');
assert.notEqual(CTX_MEMBRO.role, 'OWNER');

/** Despacha uma rota do Desktop com requisição e resposta falsas. */
async function despachar(rota, { metodo = 'GET', ctx = CTX, deps = {}, corpo = null, headers = {} } = {}) {
  const req = reqFalso({ method: metodo, headers: corpo === null ? headers : { 'content-type': 'application/json', ...headers }, corpo });
  const res = new ResFalso();
  const url = new URL(rota, 'http://x');
  const tratou = await despacharRotaDesktop({
    route: `${metodo} ${url.pathname}`, req, res, url, ctx,
    deps: { ligado: () => true, agora: () => new Date('2026-12-13T12:00:00Z'), cache: { em: 0, valor: null }, servidor: null, montarMemoria: () => '', capturar: () => {}, conversas: {}, propostasLab: {}, ...deps },
  });
  return { req, res, tratou };
}
const auditoria = () => (fs.existsSync(process.env.YUI_AUDIT_FILE) ? fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8') : '');

// ───────────────────────── o rastreador ─────────────────────────
console.log('rastreador (criarEstadoVivo)');

await test('o enum é fechado e congelado; as frases são fixas, curtas e sem nada dinâmico', () => {
  assert.deepEqual([...EV.ESTADOS], ['idle', 'listening', 'thinking', 'searching', 'tool_running', 'waiting_dm', 'speaking']);
  for (const o of [EV.ESTADOS, EV.PRIORIDADE, EV.DETALHES, EV.TTL_PADRAO_MS]) assert.ok(Object.isFrozen(o));
  assert.deepEqual([...EV.PRIORIDADE], ['waiting_dm', 'tool_running', 'searching', 'speaking', 'listening', 'thinking']);
  assert.ok(EV.PRIORIDADE.every((p) => EV.ESTADOS.includes(p)) && !EV.PRIORIDADE.includes('idle'));
  for (const [chave, frase] of Object.entries(EV.DETALHES)) {
    assert.ok(typeof frase === 'string' && frase.length > 0 && frase.length <= 40, `${chave}: ${frase}`);
    assert.doesNotMatch(frase, /[\\/:<>{}$]|https?|\d{4}/, `${chave}: nada de caminho, URL nem id`);
    assert.match(chave, /^(listening|thinking|searching|tool_running|waiting_dm|speaking|yui_[a-z_]+)$/);
  }
  for (const e of EV.PRIORIDADE) assert.ok(EV.DETALHES[e], `frase genérica de ${e}`);
  assert.equal(EV.DETALHES.waiting_dm, 'Aguardando aprovação na DM');
  assert.equal(EV.DETALHES.yui_agenda_ler, 'Lendo a agenda');
  assert.equal(EV.tipoDaFerramenta('yui_pesquisa_web'), 'searching');
  assert.equal(EV.tipoDaFerramenta('yui_agenda_ler'), 'tool_running');
  assert.equal(EV.tipoDaFerramenta('qualquer coisa'), 'tool_running');
});

await test('a chave só liga com "ativo" (valores fechados; o resto é desligado)', () => {
  assert.equal(EV.estadoVivoLigado({ YUI_DESKTOP_ESTADO_VIVO: 'ativo' }), true);
  assert.equal(EV.estadoVivoLigado({ YUI_DESKTOP_ESTADO_VIVO: ' Ativo ' }), true);
  for (const v of [undefined, '', 'off', 'on', 'true', '1', 'sim', 'ativado', 'ativo;x']) assert.equal(EV.estadoVivoLigado({ YUI_DESKTOP_ESTADO_VIVO: v }), false, String(v));
  assert.equal(EV.estadoVivoLigado({}), false);
});

await test('prioridade: waiting_dm > tool_running > searching > speaking > listening > thinking > idle; encerrar volta para a de baixo', () => {
  const r = relogio();
  const t = EV.criarEstadoVivo({ now: r.now, setTimer: r.setTimer, clearTimer: r.clearTimer });
  assert.equal(t.atual().estado, 'idle');
  const fins = {};
  for (const tipo of ['thinking', 'listening', 'speaking', 'searching', 'tool_running', 'waiting_dm']) fins[tipo] = t.iniciar(tipo, { detalheChave: tipo });
  const ordem = ['waiting_dm', 'tool_running', 'searching', 'speaking', 'listening', 'thinking'];
  for (const tipo of ordem) {
    assert.equal(t.atual().estado, tipo);
    assert.equal(t.atual().detalhe, EV.DETALHES[tipo]);
    fins[tipo]();
  }
  assert.deepEqual({ ...t.atual(), desde: 0, seq: 0 }, { estado: 'idle', detalhe: null, desde: 0, seq: 0 });
  assert.equal(t.ativas(), 0);
});

await test('entre duas atividades do mesmo tipo vale o detalhe da mais recente; o detalhe sai da tabela pelo nome da ferramenta', () => {
  const r = relogio();
  const t = EV.criarEstadoVivo({ now: r.now, setTimer: r.setTimer, clearTimer: r.clearTimer });
  const a = t.iniciar('tool_running', { detalheChave: 'yui_agenda_ler' });
  assert.equal(t.atual().detalhe, 'Lendo a agenda');
  const b = t.iniciar('tool_running', { detalheChave: 'yui_lembretes_criar' });
  assert.equal(t.atual().detalhe, 'Criando um lembrete');
  b();
  assert.equal(t.atual().detalhe, 'Lendo a agenda');
  a();
  assert.equal(t.atual().estado, 'idle');
});

await test('detalhe: só da tabela; ferramenta desconhecida, texto, caminho, URL e nomes perigosos viram a frase genérica (nunca são repetidos)', () => {
  const r = relogio();
  const t = EV.criarEstadoVivo({ now: r.now, setTimer: r.setTimer, clearTimer: r.clearTimer });
  const maus = ['yui_ferramenta_que_nao_existe', 'C:\\Users\\dono\\segredo.txt', 'https://exemplo.test/a?token=abc', 'pesquise o CPF 123.456.789-00', '__proto__', 'constructor', 'toString', 'hasOwnProperty', '', 'x'.repeat(500), 42, null, undefined, { a: 1 }, ['yui_agenda_ler']];
  for (const m of maus) {
    const fim = t.iniciar('tool_running', { detalheChave: m });
    const s = t.atual();
    assert.equal(s.estado, 'tool_running');
    assert.equal(s.detalhe, 'Usando uma ferramenta', String(m).slice(0, 40));
    assert.ok(Object.values(EV.DETALHES).includes(s.detalhe));
    fim();
  }
  // um estado que não tem frase própria (idle) nunca ganha uma
  assert.equal(EV.detalheDe('tool_running', 'yui_agenda_ler'), 'Lendo a agenda');
  assert.equal(EV.detalheDe('idle', 'nada'), null);
  assert.equal(EV.detalheDe('desconhecido', 'nada'), null);
  // tipo fora do enum não rastreia nada
  const fim = t.iniciar('hacking', { detalheChave: 'x' });
  assert.equal(t.ativas(), 0); fim();
  assert.equal(t.atual().estado, 'idle');
});

await test('TTL: uma atividade sem fim vence sozinha (5 min; 15 min na espera da DM; ttl próprio quando informado) e o indicador volta a idle', () => {
  const r = relogio();
  const t = EV.criarEstadoVivo({ now: r.now, setTimer: r.setTimer, clearTimer: r.clearTimer });
  t.iniciar('thinking');
  t.iniciar('waiting_dm');
  r.avancar(5 * 60_000 - 1);
  assert.equal(t.atual().estado, 'waiting_dm');
  assert.equal(t.ativas(), 2);
  r.avancar(1);
  assert.equal(t.ativas(), 1, 'o thinking venceu aos 5 min');
  assert.equal(t.atual().estado, 'waiting_dm');
  r.avancar(10 * 60_000 - 1);
  assert.equal(t.atual().estado, 'waiting_dm');
  r.avancar(1);
  assert.equal(t.atual().estado, 'idle');
  assert.equal(t.ativas(), 0);
  assert.equal(r.pendentes(), 0, 'nenhum temporizador sobrou');
  t.iniciar('waiting_dm', { ttlMs: 1000 });
  r.avancar(1000);
  assert.equal(t.atual().estado, 'idle');
  for (const v of [0, -5, NaN, 'x']) { t.iniciar('thinking', { ttlMs: v }); r.avancar(5 * 60_000 - 1); assert.equal(t.atual().estado, 'thinking', String(v)); r.avancar(1); assert.equal(t.atual().estado, 'idle'); }
});

await test('TTL sem temporizador (só o relógio): a leitura já tira a vencida', () => {
  const r = relogio();
  const t = EV.criarEstadoVivo({ now: r.now, setTimer: () => 1, clearTimer: () => {} });
  t.iniciar('searching');
  r.avancar(5 * 60_000 + 1);
  assert.equal(t.atual().estado, 'idle');
});

await test('encerrar é idempotente: chamar de novo não encerra outra atividade do mesmo tipo', () => {
  const r = relogio();
  const t = EV.criarEstadoVivo({ now: r.now, setTimer: r.setTimer, clearTimer: r.clearTimer });
  const a = t.iniciar('thinking');
  const b = t.iniciar('thinking');
  a(); a(); a();
  assert.equal(t.ativas(), 1);
  assert.equal(t.atual().estado, 'thinking');
  b(); b();
  assert.equal(t.atual().estado, 'idle');
  assert.equal(r.pendentes(), 0);
});

await test('assinar: avisa só na mudança efetiva, junta rajadas (~150 ms) e entrega { estado, detalhe, desde, seq } crescente', () => {
  const r = relogio();
  const t = EV.criarEstadoVivo({ now: r.now, setTimer: r.setTimer, clearTimer: r.clearTimer });
  const vistos = [];
  const cancelar = t.assinar((s) => vistos.push(s));
  // rajada: liga e desliga dentro da janela = nada muda de fato
  const x = t.iniciar('thinking'); x();
  r.avancar(200);
  assert.deepEqual(vistos, []);
  // vários começos na mesma janela: um aviso só, com o estado final
  t.iniciar('thinking'); t.iniciar('tool_running', { detalheChave: 'yui_agenda_ler' });
  r.avancar(149);
  assert.equal(vistos.length, 0, 'ainda dentro da janela');
  r.avancar(1);
  assert.equal(vistos.length, 1);
  assert.equal(vistos[0].estado, 'tool_running'); assert.equal(vistos[0].detalhe, 'Lendo a agenda'); assert.equal(vistos[0].seq, 1);
  assert.equal(vistos[0].desde, new Date(r.now()).toISOString());
  // mudar de detalhe dentro do mesmo estado também conta; repetir o mesmo não
  const fim2 = t.iniciar('tool_running', { detalheChave: 'yui_lembretes_listar' });
  r.avancar(150);
  assert.equal(vistos.length, 2); assert.equal(vistos[1].detalhe, 'Lendo os lembretes'); assert.equal(vistos[1].seq, 2);
  fim2(); const fim3 = t.iniciar('tool_running', { detalheChave: 'yui_agenda_ler' }); fim3();
  r.avancar(150);
  assert.equal(vistos.length, 3, 'voltou ao detalhe anterior: uma mudança'); assert.equal(vistos[2].detalhe, 'Lendo a agenda');
  // um assinante que lança não atrapalha o outro; cancelar para de avisar e não deixa temporizador
  const outro = [];
  t.assinar(() => { throw new Error('assinante ruim'); }); t.assinar((s) => outro.push(s));
  t.iniciar('waiting_dm', { detalheChave: 'waiting_dm' });
  r.avancar(150);
  assert.equal(outro.length, 1); assert.equal(outro[0].estado, 'waiting_dm');
  cancelar();
  assert.equal(t.assinantes(), 2);
  t.parar();
  assert.equal(t.assinantes(), 0); assert.equal(t.ativas(), 0); assert.equal(r.pendentes(), 0);
});

await test('desligado: iniciar é um no-op barato (nada é rastreado, o estado é idle); desligar no meio também some com o estado', () => {
  const r = relogio();
  let on = false;
  const t = EV.criarEstadoVivo({ now: r.now, ligado: () => on, setTimer: r.setTimer, clearTimer: r.clearTimer });
  const fim = t.iniciar('thinking', { detalheChave: 'thinking' });
  assert.equal(typeof fim, 'function'); fim(); fim();
  assert.equal(t.ativas(), 0); assert.equal(r.pendentes(), 0); assert.equal(t.atual().estado, 'idle');
  on = true;
  const f2 = t.iniciar('thinking');
  assert.equal(t.atual().estado, 'thinking');
  on = false;
  assert.equal(t.atual().estado, 'idle', 'chave desligada no meio: idle');
  f2();
  on = true;
  assert.equal(t.atual().estado, 'idle');
});

await test('teto de atividades: um vazamento nunca cresce sem limite', () => {
  const r = relogio();
  const t = EV.criarEstadoVivo({ now: r.now, setTimer: r.setTimer, clearTimer: r.clearTimer });
  for (let i = 0; i < 500; i += 1) t.iniciar('thinking');
  assert.equal(t.ativas(), EV.MAX_ATIVIDADES);
  t.parar();
  assert.equal(r.pendentes(), 0);
});

await test('comEstado: marca durante a função, volta no fim, devolve o valor, repassa o erro dela e nunca lança por conta própria', async () => {
  const r = relogio();
  const t = EV.criarEstadoVivo({ now: r.now, setTimer: r.setTimer, clearTimer: r.clearTimer });
  let durante = null;
  const v = await EV.comEstado(t, 'thinking', 'thinking', async () => { durante = t.atual().estado; return 42; });
  assert.equal(v, 42); assert.equal(durante, 'thinking'); assert.equal(t.atual().estado, 'idle');
  await assert.rejects(EV.comEstado(t, 'searching', 'searching', async () => { throw new Error('falha da própria função'); }), /falha da própria função/);
  assert.equal(t.atual().estado, 'idle');
  // rastreador ausente ou quebrado: a função roda do mesmo jeito
  assert.equal(await EV.comEstado(null, 'thinking', 'x', () => 'a'), 'a');
  assert.equal(await EV.comEstado({ iniciar() { throw new Error('quebrado'); } }, 'thinking', 'x', async () => 'b'), 'b');
  assert.equal(await EV.comEstado({ iniciar: () => { throw 1; } }, 'thinking', 'x', () => 'c'), 'c');
  assert.equal(await EV.comEstado({ iniciar: () => () => { throw new Error('fim quebrado'); } }, 'thinking', 'x', () => 'd'), 'd');
  assert.equal(r.pendentes(), 0);
});

await test('o rastreador do processo liga e desliga pela chave, lida a cada uso', () => {
  EV.resetEstadoVivoDoProcessoParaTestes();
  const t = EV.estadoVivoDoProcesso();
  assert.equal(t, EV.estadoVivoDoProcesso(), 'um só por processo');
  const fim0 = t.iniciar('thinking'); fim0();
  assert.equal(t.ativas(), 0, 'sem a chave nada é rastreado');
  process.env.YUI_DESKTOP_ESTADO_VIVO = 'ativo';
  const fim = t.iniciar('thinking');
  assert.equal(t.atual().estado, 'thinking');
  process.env.YUI_DESKTOP_ESTADO_VIVO = 'off';
  assert.equal(t.atual().estado, 'idle');
  fim();
  delete process.env.YUI_DESKTOP_ESTADO_VIVO;
  EV.resetEstadoVivoDoProcessoParaTestes();
});

await test('cargaDoEstado: só os quatro campos, o estado sempre do enum e o detalhe sempre curto; qualquer outra coisa vira idle', () => {
  assert.deepEqual(Object.keys(EV.cargaDoEstado({ estado: 'thinking', detalhe: 'Pensando na resposta', desde: 'D', seq: 3, extra: 'x', segredo: 'y' })), ['estado', 'detalhe', 'desde', 'seq']);
  assert.deepEqual(EV.cargaDoEstado({ estado: 'rm -rf', detalhe: 'Lendo a agenda', desde: 'D', seq: 1 }), { estado: 'idle', detalhe: null, desde: 'D', seq: 1 });
  assert.equal(EV.cargaDoEstado({ estado: 'thinking', detalhe: 'x'.repeat(41), desde: 'D', seq: 1 }).detalhe, null);
  assert.equal(EV.cargaDoEstado({ estado: 'thinking', detalhe: { a: 1 }, desde: 'D', seq: 1 }).detalhe, null);
  assert.deepEqual(EV.cargaDoEstado(null), { estado: 'idle', detalhe: null, desde: '', seq: 0 });
});

// ───────────────────────── a rota ─────────────────────────
console.log('rota GET /v1/desktop/estado');

/** Monta o par rastreador + fluxo com o mesmo relógio falso. */
function montar({ env = { YUI_DESKTOP_ESTADO_VIVO: 'ativo' }, maxFluxos = undefined } = {}) {
  const r = relogio();
  const tracker = EV.criarEstadoVivo({ now: r.now, setTimer: r.setTimer, clearTimer: r.clearTimer });
  const fluxo = EV.criarFluxoDeEstado({ rastreador: tracker, agora: r.agora, setIntervalo: r.setIntervalo, clearIntervalo: r.clearIntervalo, setTimer: r.setTimer, clearTimer: r.clearTimer, ...(maxFluxos ? { maxFluxos } : {}) });
  return { r, env, tracker, fluxo, deps: { env, estado: tracker, fluxoDeEstado: fluxo } };
}

await test('a rota é do app (S2): o despacho a reconhece; o guarda de rotas e a matriz a conhecem; fica FORA da lista do Funnel', () => {
  assert.equal(ehRotaDesktopS2('/v1/desktop/estado'), true);
  assert.equal(actionForRoute('GET', '/v1/desktop/estado'), 'desktop.estado');
  assert.equal(actionForRoute('POST', '/v1/desktop/estado'), null);
  assert.equal(actionForRoute('GET', '/v1/desktop/estado/x'), null);
  const linha = MATRIX.get('desktop.estado');
  assert.ok(linha, 'linha na matriz de permissões');
  assert.deepEqual(linha.decisions, MATRIX.get('desktop.resumo').decisions, 'a mesma classe de uma leitura do dono (resumo)');
  assert.equal(linha.modifies, false);
  assert.equal(AP.rotaPublica('GET', '/v1/desktop/estado'), false);
  assert.ok(!AP.ROTAS_PUBLICAS.some((x) => /estado/.test(x.padrao)));
});

await test('o catálogo do painel tem a chave: enum off|ativo, padrão off, vale na hora (sem reinício), no grupo Geral e com descrição simples', () => {
  const c = CATALOGO.find((x) => x.chave === 'YUI_DESKTOP_ESTADO_VIVO');
  assert.ok(c);
  assert.equal(c.tipo, 'enum'); assert.deepEqual(c.opcoes, ['off', 'ativo']); assert.equal(c.padrao, 'off'); assert.equal(c.reinicio, false); assert.equal(c.grupo, 'Geral');
  assert.equal(c.rotulo, 'Estado ao vivo no Yui Desktop');
  assert.match(c.descricao, /nunca o texto da conversa/);
  assert.ok(!c.descricao.includes('\u2014'));
});

await test('desligada (padrão, vazio, valores fora do fechado): 404 com o código fixo, sem abrir fluxo', async () => {
  for (const env of [{}, { YUI_DESKTOP_ESTADO_VIVO: 'off' }, { YUI_DESKTOP_ESTADO_VIVO: '' }, { YUI_DESKTOP_ESTADO_VIVO: 'true' }, { YUI_DESKTOP_ESTADO_VIVO: 'ON' }, { YUI_DESKTOP_ESTADO_VIVO: 'ativo!' }]) {
    const m = montar({ env });
    const { res, tratou } = await despachar('/v1/desktop/estado', { deps: m.deps });
    assert.equal(tratou, true);
    assert.equal(res.status, 404, JSON.stringify(env));
    assert.equal(res.json.error.code, 'estado-vivo-desligado');
    assert.match(res.headers['Content-Type'], /^application\/json/);
    assert.equal(m.fluxo.abertos(), 0);
    assert.equal(m.r.pendentes(), 0);
  }
});

await test('só o dono: quem não é OWNER leva 403 escopo-negado e nenhum fluxo abre (mesmo ligada); Yui Desktop desligado = 404 desktop-desligado', async () => {
  const m = montar();
  const { res } = await despachar('/v1/desktop/estado', { ctx: CTX_MEMBRO, deps: m.deps });
  assert.equal(res.status, 403); assert.equal(res.json.error.code, 'escopo-negado');
  assert.equal(m.fluxo.abertos(), 0);
  const sem = await despachar('/v1/desktop/estado', { ctx: null, deps: m.deps });
  assert.equal(sem.res.status, 403);
  const off = await despachar('/v1/desktop/estado', { deps: { ...m.deps, ligado: () => false } });
  assert.equal(off.res.status, 404); assert.equal(off.res.json.error.code, 'desktop-desligado');
});

await test('só GET: outros métodos no mesmo caminho dão rota-inexistente', async () => {
  const m = montar();
  for (const metodo of ['POST', 'PUT', 'DELETE']) {
    const { res } = await despachar('/v1/desktop/estado', { metodo, deps: m.deps });
    assert.equal(res.status, 404, metodo); assert.equal(res.json.error.code, 'rota-inexistente');
  }
  assert.equal(m.fluxo.abertos(), 0);
});

await test('ligada: cabeçalhos do SSE, sem timeout de socket, o estado de agora NA HORA e depois só os quatro campos', async () => {
  const m = montar();
  m.tracker.iniciar('thinking', { detalheChave: 'thinking' });
  const { req, res } = await despachar('/v1/desktop/estado', { deps: m.deps });
  assert.equal(res.status, 200);
  assert.equal(res.headers['Content-Type'], 'text/event-stream; charset=utf-8');
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.equal(res.headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(res.headers['X-Accel-Buffering'], 'no');
  assert.equal(req.socketTimeout, 0, 'o prazo de socket não corta a conexão longa');
  const q = quadros(res);
  assert.equal(q.length, 1);
  assert.equal(q[0].evento, 'estado');
  assert.deepEqual(Object.keys(q[0].dados), ['estado', 'detalhe', 'desde', 'seq']);
  assert.equal(q[0].dados.estado, 'thinking'); assert.equal(q[0].dados.detalhe, 'Pensando na resposta');
  assert.equal(m.fluxo.abertos(), 1);
  assert.equal(res.writableEnded, false);
  req.emit('close');
});

await test('um evento por mudança (rajadas juntadas), nunca repete o igual e a lista de estados é sempre do enum', async () => {
  const m = montar();
  const { req, res } = await despachar('/v1/desktop/estado', { deps: m.deps });
  assert.deepEqual(quadros(res).map((x) => x.dados.estado), ['idle']);
  const fim = m.tracker.iniciar('tool_running', { detalheChave: 'yui_agenda_ler' });
  m.r.avancar(100);
  assert.equal(quadros(res).length, 1, 'ainda juntando a rajada');
  m.r.avancar(50);
  let q = quadros(res).filter((x) => x.evento === 'estado');
  assert.equal(q.length, 2);
  assert.deepEqual({ estado: q[1].dados.estado, detalhe: q[1].dados.detalhe }, { estado: 'tool_running', detalhe: 'Lendo a agenda' });
  assert.equal(q[1].dados.seq, q[0].dados.seq + 1);
  fim();
  m.r.avancar(150);
  q = quadros(res).filter((x) => x.evento === 'estado');
  assert.equal(q.length, 3); assert.equal(q[2].dados.estado, 'idle'); assert.equal(q[2].dados.detalhe, null);
  assert.ok(q.every((x) => EV.ESTADOS.includes(x.dados.estado)));
  req.emit('close');
});

await test('batida: um ping com { agora } a cada 15 s, pelo relógio injetado', async () => {
  const m = montar();
  const { req, res } = await despachar('/v1/desktop/estado', { deps: m.deps });
  m.r.avancar(14_999);
  assert.equal(quadros(res).filter((x) => x.evento === 'ping').length, 0);
  m.r.avancar(1);
  let pings = quadros(res).filter((x) => x.evento === 'ping');
  assert.equal(pings.length, 1);
  assert.deepEqual(Object.keys(pings[0].dados), ['agora']);
  assert.equal(pings[0].dados.agora, new Date(m.r.now()).toISOString());
  m.r.avancar(30_000);
  pings = quadros(res).filter((x) => x.evento === 'ping');
  assert.equal(pings.length, 3);
  req.emit('close');
});

await test('vida do fluxo: aos 30 min manda `fim` (tempo), fecha e não deixa temporizador, assinante nem fluxo', async () => {
  const m = montar();
  const { res } = await despachar('/v1/desktop/estado', { deps: m.deps });
  assert.equal(m.tracker.assinantes(), 1);
  m.r.avancar(30 * 60_000 - 1);
  assert.equal(res.writableEnded, false);
  m.r.avancar(1);
  const q = quadros(res);
  assert.equal(q.at(-1).evento, 'fim'); assert.deepEqual(q.at(-1).dados, { motivo: 'tempo' });
  assert.equal(res.writableEnded, true);
  assert.equal(m.fluxo.abertos(), 0); assert.equal(m.tracker.assinantes(), 0); assert.equal(m.r.pendentes(), 0);
});

await test('chave desligada com o fluxo aberto: fecha na batida seguinte com `fim` (desligado)', async () => {
  const m = montar();
  const { res } = await despachar('/v1/desktop/estado', { deps: m.deps });
  m.r.avancar(15_000);
  assert.equal(quadros(res).at(-1).evento, 'ping');
  m.env.YUI_DESKTOP_ESTADO_VIVO = 'off';
  m.r.avancar(14_999);
  assert.equal(res.writableEnded, false, 'só percebe na batida');
  m.r.avancar(1);
  assert.deepEqual(quadros(res).at(-1), { evento: 'fim', dados: { motivo: 'desligado' } });
  assert.equal(res.writableEnded, true);
  assert.equal(m.fluxo.abertos(), 0); assert.equal(m.tracker.assinantes(), 0); assert.equal(m.r.pendentes(), 0);
});

await test('no máximo 4 fluxos: o 5º leva 429 com o código fixo, sem abrir nada; fechar um libera a vaga', async () => {
  const m = montar();
  const abertos = [];
  for (let i = 0; i < 4; i += 1) { const x = await despachar('/v1/desktop/estado', { deps: m.deps }); assert.equal(x.res.status, 200); abertos.push(x); }
  assert.equal(m.fluxo.abertos(), 4);
  const quinto = await despachar('/v1/desktop/estado', { deps: m.deps });
  assert.equal(quinto.res.status, 429);
  assert.equal(quinto.res.json.error.code, 'muitos-fluxos');
  assert.match(quinto.res.headers['Content-Type'], /^application\/json/);
  assert.equal(m.fluxo.abertos(), 4); assert.equal(m.tracker.assinantes(), 4);
  abertos[0].req.emit('close');
  assert.equal(m.fluxo.abertos(), 3);
  const novo = await despachar('/v1/desktop/estado', { deps: m.deps });
  assert.equal(novo.res.status, 200);
  for (const x of [...abertos.slice(1), novo]) x.req.emit('close');
  assert.equal(m.fluxo.abertos(), 0); assert.equal(m.tracker.assinantes(), 0); assert.equal(m.r.pendentes(), 0);
  m.fluxo.fecharTodos();
});

await test('limpeza: cliente que fecha, aborta ou erra (req ou res) solta tudo; fechar duas vezes não quebra', async () => {
  for (const [alvo, evento] of [['req', 'close'], ['req', 'aborted'], ['req', 'error'], ['res', 'close'], ['res', 'error']]) {
    const m = montar();
    const x = await despachar('/v1/desktop/estado', { deps: m.deps });
    assert.equal(m.fluxo.abertos(), 1, `${alvo}.${evento}`);
    x[alvo].emit(evento, ...(evento === 'error' ? [new Error('rede caiu')] : []));
    assert.equal(m.fluxo.abertos(), 0, `${alvo}.${evento}`);
    assert.equal(m.tracker.assinantes(), 0); assert.equal(m.r.pendentes(), 0);
    x.req.emit('close'); x.res.emit('close');
    m.tracker.iniciar('thinking'); m.r.avancar(1000);
    assert.equal(quadros(x.res).filter((q) => q.evento === 'estado').length, 1, 'nada é escrito depois de fechar');
  }
});

await test('cliente que não lê: a fila de escrita passou do teto, o fluxo se fecha sozinho; escrita que lança também', async () => {
  const m = montar();
  const x = await despachar('/v1/desktop/estado', { deps: m.deps });
  x.res.writableLength = 10 * 1024 * 1024;
  m.tracker.iniciar('thinking'); m.r.avancar(150);
  assert.equal(m.fluxo.abertos(), 0); assert.equal(m.tracker.assinantes(), 0);
  m.tracker.parar(); assert.equal(m.r.pendentes(), 0, 'sem fluxo nem atividade, nada de temporizador');
  const m2 = montar();
  const y = await despachar('/v1/desktop/estado', { deps: m2.deps });
  y.res.write = () => { throw new Error('socket quebrado'); };
  m2.r.avancar(15_000);
  assert.equal(m2.fluxo.abertos(), 0); assert.equal(m2.r.pendentes(), 0);
});

await test('a auditoria da rota leva só o resultado (nunca estado, detalhe nem conteúdo)', async () => {
  const m = montar();
  const a = await despachar('/v1/desktop/estado', { deps: m.deps });
  a.req.emit('close');
  const linhas = auditoria().split('\n').filter((l) => l.includes('desktop.estado'));
  assert.ok(linhas.length >= 1);
  assert.ok(linhas.every((l) => !/Pensando|thinking|detalhe/.test(l)), linhas.join('\n'));
});

// ───────────────────────── a instrumentação ─────────────────────────
console.log('instrumentação');

function rastreadorComEspiao() {
  const r = relogio();
  const tracker = EV.criarEstadoVivo({ now: r.now, setTimer: r.setTimer, clearTimer: r.clearTimer });
  const historico = [];
  const estado = { ...tracker, iniciar: (tipo, o) => { historico.push([tipo, o?.detalheChave ?? null]); return tracker.iniciar(tipo, o); } };
  return { r, tracker, estado, historico };
}
const depsDoChat = (extra = {}) => ({ fio: criarFioDoDesktop(), conversas: criarConversas({ pasta: path.join(tmp, 'conv'), agora: () => Date.parse('2026-12-13T12:00:00Z') }), ...extra });

await test('turno do chat do Desktop: thinking durante o turno inteiro e idle depois', async () => {
  const { tracker, estado, historico } = rastreadorComEspiao();
  const vistos = [];
  const ai = { chatTurn: async () => { vistos.push(tracker.atual()); return { text: 'olá, dono', researched: false }; } };
  const { res } = await despachar('/v1/desktop/chat/completions', { metodo: 'POST', corpo: { messages: [{ role: 'user', content: 'oi' }] }, deps: depsDoChat({ ai, estado }) });
  assert.equal(res.status, 200, res.texto);
  assert.equal(vistos.length, 1);
  assert.equal(vistos[0].estado, 'thinking'); assert.equal(vistos[0].detalhe, 'Pensando na resposta');
  assert.deepEqual(historico, [['thinking', 'thinking']]);
  assert.equal(tracker.atual().estado, 'idle'); assert.equal(tracker.ativas(), 0);
  assert.ok(!JSON.stringify(vistos).includes('oi'), 'o texto da fala nunca vai ao estado');
});

await test('turno que falha: o estado volta a idle mesmo assim (a resposta de erro é a de sempre)', async () => {
  const { tracker, estado } = rastreadorComEspiao();
  const ai = { chatTurn: async () => { throw new Error('modelo caiu'); } };
  const { res } = await despachar('/v1/desktop/chat/completions', { metodo: 'POST', corpo: { messages: [{ role: 'user', content: 'oi' }] }, deps: depsDoChat({ ai, estado }) });
  assert.ok(res.writableEnded && res.status !== null);
  assert.equal(tracker.atual().estado, 'idle'); assert.equal(tracker.ativas(), 0);
  // pedido inválido (400 antes do turno) também não deixa nada para trás
  const ruim = await despachar('/v1/desktop/chat/completions', { metodo: 'POST', corpo: { messages: 'isso não é uma lista' }, deps: depsDoChat({ ai, estado }) });
  assert.equal(ruim.res.status, 400);
  assert.equal(tracker.ativas(), 0);
});

await test('sem a chave (rastreador do processo desligado) o chat roda igual e não rastreia nada', async () => {
  EV.resetEstadoVivoDoProcessoParaTestes();
  const ai = { chatTurn: async () => ({ text: 'ok', researched: false }) };
  const { res } = await despachar('/v1/desktop/chat/completions', { metodo: 'POST', corpo: { messages: [{ role: 'user', content: 'oi' }] }, deps: depsDoChat({ ai }) });
  assert.equal(res.status, 200);
  assert.equal(EV.estadoVivoDoProcesso().ativas(), 0);
  EV.resetEstadoVivoDoProcessoParaTestes();
});

await test('transcrição de áudio: listening durante a transcrição e idle depois (também quando falha)', async () => {
  const { tracker, estado, historico } = rastreadorComEspiao();
  const vistos = [];
  const base = { audio: Buffer.from('RIFFxxxxWAVE').toString('base64'), formato: 'wav' };
  const ok = await despachar('/v1/desktop/audio/transcricao', { metodo: 'POST', corpo: base, deps: { estado, limiteDeAudio: () => false, transcrever: async () => { vistos.push(tracker.atual()); return { ok: true, texto: 'o texto falado', provedor: 'falso' }; } } });
  assert.equal(ok.res.status, 200, ok.res.texto);
  assert.equal(vistos[0].estado, 'listening'); assert.equal(vistos[0].detalhe, 'Transcrevendo o áudio');
  assert.equal(tracker.atual().estado, 'idle');
  const falha = await despachar('/v1/desktop/audio/transcricao', { metodo: 'POST', corpo: base, deps: { estado, limiteDeAudio: () => false, transcrever: async () => { throw new Error('boom'); } } });
  assert.equal(falha.res.status, 503);
  assert.equal(tracker.atual().estado, 'idle'); assert.equal(tracker.ativas(), 0);
  assert.deepEqual(historico, [['listening', 'listening'], ['listening', 'listening']]);
  // limite estourado ou entrada inválida: nem chega a marcar
  const antes = historico.length;
  await despachar('/v1/desktop/audio/transcricao', { metodo: 'POST', corpo: base, deps: { estado, limiteDeAudio: () => true, transcrever: async () => ({ ok: true, texto: 'x' }) } });
  await despachar('/v1/desktop/audio/transcricao', { metodo: 'POST', corpo: { audio: 'não é base64!', formato: 'wav' }, deps: { estado, limiteDeAudio: () => false } });
  assert.equal(historico.length, antes);
});

await test('fala do app: speaking durante a geração da voz e idle depois (também quando falha)', async () => {
  const { tracker, estado, historico } = rastreadorComEspiao();
  const vistos = [];
  const ok = await despachar('/v1/desktop/audio/fala', { metodo: 'POST', corpo: { texto: 'Oi, dono.' }, deps: { estado, limiteDeFala: () => false, falar: async () => { vistos.push(tracker.atual()); return { ok: true, wav: Buffer.from('RIFFxxxxWAVE'), segundos: 1, provedor: 'falso' }; } } });
  assert.equal(ok.res.status, 200, ok.res.texto);
  assert.equal(vistos[0].estado, 'speaking'); assert.equal(vistos[0].detalhe, 'Gerando a voz');
  assert.equal(tracker.atual().estado, 'idle');
  const falha = await despachar('/v1/desktop/audio/fala', { metodo: 'POST', corpo: { texto: 'Oi, dono.' }, deps: { estado, limiteDeFala: () => false, falar: async () => { throw new Error('boom'); } } });
  assert.equal(falha.res.status, 503);
  assert.equal(tracker.ativas(), 0);
  assert.deepEqual(historico, [['speaking', 'speaking'], ['speaking', 'speaking']]);
});

/** Um servidor de ferramentas com um plano falso que anota o estado visto DENTRO de cada ferramenta. */
function servidorComEspiao(estado, tracker, vistos) {
  const f = (name, action, params, extras = {}) => [name, { name, action, access: 'read', params, preparar: (a) => a, disponivel: () => true, run: async () => { vistos.push({ ferramenta: name, ...tracker.atual() }); return 'resultado'; }, ...extras }];
  const plano = new Map([
    f('agenda', 'plan.agenda_read', { periodo: { type: 'string', required: true, max: 10, enum: ['hoje', 'amanha', 'semana'] } }),
    f('tarefas', 'plan.tasks_read', { periodo: { type: 'string', required: true, max: 10, enum: ['hoje', 'amanha', 'semana', 'todas'] } }),
    f('listas', 'plan.lists_read', { lista: { type: 'string', max: 60 } }),
    f('pesquisa', 'plan.web_search', { consulta: { type: 'string', required: true, max: 120 } }),
    f('biblioteca_buscar', 'bds.read', { nome: { type: 'string', required: true, max: 80 } }),
    f('biblioteca_listar', 'bds.read', { pasta: { type: 'string', required: true, max: 20 } }),
    f('biblioteca_recentes', 'bds.read', {}),
    f('biblioteca_estado', 'bds.read', {}),
  ]);
  return S.criarFerramentasDoServidor({ env: { ...process.env }, deps: { plano, estado, memoriaLigada: () => false, aprovacoes: () => ({ avisarDono: async () => true }) } });
}

await test('ferramentas do servidor: tool_running com a frase FIXA da ferramenta; a pesquisa na web é searching; idle no fim; o nome desconhecido nunca vaza', async () => {
  const { tracker, estado, historico } = rastreadorComEspiao();
  const vistos = [];
  const sv = servidorComEspiao(estado, tracker, vistos);
  const of = new Set(sv.nomes());
  const x = (nome, argumentos) => sv.executar({ ctx: CTX, nome, argumentos, oferecidas: of });
  assert.equal((await x('yui_listas_ler', {})).decisao, 'allow');
  assert.equal((await x('yui_pesquisa_web', { consulta: 'preço do PS5' })).decisao, 'allow');
  assert.equal((await x('yui_bds_status', {})).decisao, 'allow');
  const por = Object.fromEntries(vistos.map((v) => [v.ferramenta, v]));
  assert.equal(por.listas.estado, 'tool_running'); assert.equal(por.listas.detalhe, 'Lendo as listas');
  assert.equal(por.pesquisa.estado, 'searching'); assert.equal(por.pesquisa.detalhe, 'Pesquisando na web');
  assert.equal(por.biblioteca_estado.estado, 'tool_running'); assert.equal(por.biblioteca_estado.detalhe, 'Vendo o status da biblioteca');
  assert.equal(tracker.atual().estado, 'idle'); assert.equal(tracker.ativas(), 0);
  // nome inventado pelo modelo (com texto e caminho): a execução recusa, o estado é o genérico e o nome não aparece em lugar nenhum do estado
  const inventado = 'yui_C:\\Users\\dono\\segredo.txt senha=123';
  const r = await sv.executar({ ctx: CTX, nome: inventado, argumentos: {}, oferecidas: of });
  assert.equal(r.decisao, 'desconhecida');
  assert.deepEqual(historico.at(-1), ['tool_running', inventado], 'o nome vai só como CHAVE de busca na tabela');
  const fim = tracker.iniciar('tool_running', { detalheChave: inventado });
  assert.equal(tracker.atual().detalhe, 'Usando uma ferramenta');
  assert.ok(!JSON.stringify(tracker.atual()).includes('segredo'));
  fim();
  // com a ferramenta falhando por dentro, o estado também volta
  const quebrado = S.criarFerramentasDoServidor({ env: { ...process.env }, deps: { plano: new Map([...servidorPlanoQuebrado()]), estado, memoriaLigada: () => false, aprovacoes: () => ({ avisarDono: async () => true }) } });
  const q = await quebrado.executar({ ctx: CTX, nome: 'yui_listas_ler', argumentos: {}, oferecidas: new Set(quebrado.nomes()) });
  assert.equal(q.decisao, 'erro');
  assert.equal(tracker.ativas(), 0);
});
function servidorPlanoQuebrado() {
  const f = (name, action, params, run) => [name, { name, action, access: 'read', params, preparar: (a) => a, disponivel: () => true, run }];
  const ok = async () => 'ok';
  return [
    f('agenda', 'plan.agenda_read', { periodo: { type: 'string', required: true, max: 10, enum: ['hoje', 'amanha', 'semana'] } }, ok),
    f('tarefas', 'plan.tasks_read', { periodo: { type: 'string', required: true, max: 10, enum: ['hoje', 'amanha', 'semana', 'todas'] } }, ok),
    f('listas', 'plan.lists_read', { lista: { type: 'string', max: 60 } }, async () => { throw new Error('quebrou por dentro'); }),
    f('pesquisa', 'plan.web_search', { consulta: { type: 'string', required: true, max: 120 } }, ok),
    f('biblioteca_buscar', 'bds.read', { nome: { type: 'string', required: true, max: 80 } }, ok),
    f('biblioteca_listar', 'bds.read', { pasta: { type: 'string', required: true, max: 20 } }, ok),
    f('biblioteca_recentes', 'bds.read', {}, ok),
    f('biblioteca_estado', 'bds.read', {}, ok),
  ];
}

await test('aprovação na DM: waiting_dm do pedido até a decisão (sim, não, recusa no app, dois pedidos juntos e vencimento) e idle depois', async () => {
  const r = relogio();
  const tracker = EV.criarEstadoVivo({ now: r.now, setTimer: r.setTimer, clearTimer: r.clearTimer });
  let t = 1_000_000;
  const am = createApprovalManager({ auditFn: () => {}, now: () => t, persistFile: null, env: {} });
  const fila = ['K7QD', 'M3PX', 'R8TW', 'Z2HN']; let n = 0;
  const ap = criarAprovacoesDoDesktop({ aprovacoes: am, avisar: async () => {}, agora: () => t, gerarCodigo: () => fila[n++ % fila.length], estadoVivo: tracker });
  const abrir = (alvo = 'E:/fora/a.js') => ap.abrir({ ctx: CTX, toolId: 'desktop.edit', riskClass: 3, toolVersion: '1.0.0', ferramenta: 'Edit', parametros: { alvo }, cwd: null, sessao: 'sessao-1', alvo });
  const dm = (texto) => ap.responder({ texto, canal: 'discord_dm', ehDono: true });

  assert.equal(tracker.atual().estado, 'idle');
  let p = abrir();
  assert.equal(tracker.atual().estado, 'waiting_dm'); assert.equal(tracker.atual().detalhe, 'Aguardando aprovação na DM');
  assert.equal(dm('sim K7QD').decisao, 'aprovada');
  assert.equal(tracker.atual().estado, 'idle', 'aprovado: acabou a espera');
  p = abrir('E:/fora/b.js');
  assert.equal(tracker.atual().estado, 'waiting_dm');
  assert.equal(dm('não M3PX').decisao, 'negada');
  assert.equal(tracker.atual().estado, 'idle', 'negado');
  p = abrir('E:/fora/c.js');
  assert.equal(tracker.atual().estado, 'waiting_dm');
  assert.equal(ap.recusarPedido(p.id).ok, true);
  assert.equal(tracker.atual().estado, 'idle', 'recusado no app');
  const p1 = abrir('E:/fora/d.js');
  const p2 = abrir('E:/fora/e.js'); // o anterior continua aberto: cada pedido espera por conta própria
  assert.equal(tracker.atual().estado, 'waiting_dm');
  assert.equal(tracker.ativas(), 2, 'os dois pedidos esperam ao mesmo tempo');
  assert.notEqual(p1.id, p2.id);
  assert.equal(dm('sim ZZZZ').handled, false, 'código desconhecido não mexe no estado');
  assert.equal(tracker.ativas(), 2);
  assert.equal(dm(`não ${p2.codigo}`).decisao, 'negada');
  assert.equal(tracker.atual().estado, 'waiting_dm', 'o outro pedido ainda espera');
  assert.equal(tracker.ativas(), 1);
  assert.equal(dm(`não ${p1.codigo}`).decisao, 'negada');
  assert.equal(tracker.atual().estado, 'idle');
  assert.equal(tracker.ativas(), 0);
  // ninguém responde: vence sozinho (o tempo do próprio pedido, 10 min)
  abrir('E:/fora/f.js');
  assert.equal(tracker.atual().estado, 'waiting_dm');
  r.avancar(10 * 60_000 - 1); assert.equal(tracker.atual().estado, 'waiting_dm');
  r.avancar(1); assert.equal(tracker.atual().estado, 'idle');
  assert.equal(r.pendentes(), 0);
});

await test('aprovação com a chave desligada: nada é rastreado e a aprovação funciona igual', () => {
  const r = relogio();
  const tracker = EV.criarEstadoVivo({ now: r.now, ligado: () => false, setTimer: r.setTimer, clearTimer: r.clearTimer });
  const am = createApprovalManager({ auditFn: () => {}, now: () => 1_000_000, persistFile: null, env: {} });
  const ap = criarAprovacoesDoDesktop({ aprovacoes: am, avisar: async () => {}, agora: () => 1_000_000, gerarCodigo: () => 'K7QD', estadoVivo: tracker });
  const p = ap.abrir({ ctx: CTX, toolId: 'desktop.edit', riskClass: 3, toolVersion: '1.0.0', ferramenta: 'Edit', parametros: {}, cwd: null, sessao: 's', alvo: 'E:/x' });
  assert.equal(tracker.ativas(), 0);
  assert.equal(ap.responder({ texto: 'sim K7QD', canal: 'discord_dm', ehDono: true }).decisao, 'aprovada');
  assert.equal(ap.estado(p.id).estado, 'aprovada');
  assert.equal(r.pendentes(), 0);
});

await test('o módulo do estado é puro: só módulos do Node (nada de Discord, nada de rede, nada de processo)', () => {
  const fonte = fs.readFileSync(new URL('../src/core/desktop/estadoVivo.js', import.meta.url), 'utf8');
  assert.deepEqual([...fonte.matchAll(/^\s*import\s[^;]*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]).filter((m) => !m.startsWith('node:')), []);
  const codigo = fonte.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(codigo, /discord|child_process|\bfetch\(|net\.|http\./i);
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} testes OK`);
