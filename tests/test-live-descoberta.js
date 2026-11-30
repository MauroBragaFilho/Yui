// E3.2 (plano técnico da etapa 3 da live dos amigos, §2.1 e D2): a DESCOBERTA da live do amigo pelo avisador de YouTube que já existe. Sem nenhuma chamada nova de descoberta (nada de search.list).
// Confere: `activeLiveChatId` no evento; os canais internos SÓ EM MEMÓRIA (nunca no social-youtube.db, que vai ao backup); o log do avisador mascarado; a playlist de uploads montada direto (UC vira UU);
// o evento mínimo (`liveEvento`) conferido pelo cérebro (vínculo, aceite vigente, provedor) e guardado só em memória (`livesNoAr`), com auditoria limitada a uma linha por minuto; a lista de canais
// entregue ao avisador só com vínculo ativo e aceite vigente; a conferência na hora (D7), no máximo uma vez a cada 2 minutos por vínculo; e que, SEM amigo, nada muda.
// Sem rede: YouTube e Discord são dublês. Execução: npm run test:livedescoberta
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { useIsolatedDatabaseDir, assertNotRealDatabaseDir } from './helpers/isolatedDatabaseDir.js';

process.env.NODE_ENV = 'test';
const isolada = useIsolatedDatabaseDir('yui-test-descoberta-');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-descoberta-cwd-'));
process.chdir(work);
process.env.LOG_LEVEL = 'error';
const repoRoot = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(pathToFileURL(path.join(repoRoot, rel)).href);
const { config } = await imp('src/config/index.js');
assertNotRealDatabaseDir(path.resolve(config.database.dir));
const { createYoutubeEngine } = await imp('src/engines/youtube/index.js');
const { youtubeRepository } = await imp('src/database/repositories/youtubeRepo.js');
const { definirCanaisInternos, canaisInternos, uploadsDoCanal, MAX_CANAIS_INTERNOS } = await imp('src/core/liveAmigos/canaisInternos.js');
const { criarServicoLiveAmigos } = await imp('src/core/liveAmigos/servico.js');
const { criarStoreLiveAmigos } = await imp('src/core/liveAmigos/store.js');
const { criarOrcamento } = await imp('src/core/liveAmigos/orcamento.js');
const { definirPortaLiveAmigos, relatarLiveEvento } = await imp('src/core/liveAmigos/porta.js');
const { createPolicyEngine } = await imp('src/core/security/policyEngine.js');

let passed = 0;
let failed = 0;
const test = async (nome, fn) => {
  try { await fn(); passed += 1; console.log(`  ok   ${nome}`); } catch (e) { failed += 1; console.log(`  FALHA ${nome}\n        ${String(e?.stack ?? e).split('\n').slice(0, 8).join('\n        ')}`); }
};

const OWNER = '111111111111111111';
const AMIGO = '222222222222222222';
const AMIGO2 = '333333333333333333';
const CANAL = 'UCaaaaaaaaaaaaaaaaaaaaaa';
const CANAL2 = 'UCbbbbbbbbbbbbbbbbbbbbbb';
const CANAL_SERVIDOR = 'UCsssssssssssssssssssss1';
const VIDEO = 'abcdefghijk';
const CHAT = 'Cg0KC2FiY2RlZmdoaWpr';
const POLITICA_URL = 'https://exemplo.github.io/yui/privacidade';
const quieto = { debug() {}, info() {}, warn() {}, error() {} };
const ehDono = (id) => String(id) === OWNER;

// ── O motor com o avisador de mentira ────────────────────────────────────────────────────────────────────────────────────────────────────
const NOW = Date.parse('2026-11-29T12:00:00Z');
const detalhes = (id, { estado = 'live', chat = CHAT } = {}) => ({
  id,
  snippet: { title: `Título ${id}`, channelTitle: 'Canal Y', publishedAt: '2026-11-29T10:00:00Z', liveBroadcastContent: estado === 'live' ? 'live' : 'none', thumbnails: {} },
  contentDetails: { duration: 'PT2H' },
  liveStreamingDetails: { actualStartTime: '2026-11-29T10:00:00Z', ...(estado === 'live' ? { activeLiveChatId: chat } : { actualEndTime: '2026-11-29T11:30:00Z' }) },
});
function motor({ servidores = {}, internos = [], vivos = {}, subs = null, repoFalso = null, falhaPlaylist = null, logs = null } = {}) {
  const chamadas = { playlists: [], detalhes: [], resolve: 0 };
  const ctrl = { vivos: { ...vivos }, internos: [...internos], quota: false };
  const visto = {};
  const repo = repoFalso ?? {
    getAllSubscriptions: () => subs ?? Object.keys(servidores).map((c) => ({ youtube_channel_id: c })),
    getAllTrackedChannels: () => Object.keys(servidores).map((c) => ({ youtube_channel_id: c, channel_name: `Nome ${c}`, uploads_playlist_id: `UU${c.slice(2)}` })),
    getSeenItem: (id) => visto[id],
    upsertSeenItem: (id, ch, st) => { visto[id] = { last_known_state: st, first_seen_at: '2026-11-29 09:00:00' }; },
  };
  const linhas = logs ?? [];
  const log = { info: (t) => linhas.push(t), warn: (t) => linhas.push(t), error: (t) => linhas.push(t) };
  const motorDoCanal = (playlist) => `UC${playlist.slice(2)}`;
  const eng = createYoutubeEngine({
    repo, now: () => NOW, log, internos: () => ctrl.internos,
    api: {
      resolveChannel: async () => { chamadas.resolve += 1; return null; },
      getLatestChannelItems: async (pl) => {
        chamadas.playlists.push(pl);
        if (falhaPlaylist) throw falhaPlaylist(pl);
        const canal = motorDoCanal(pl);
        const v = ctrl.vivos[canal];
        return v ? [{ videoId: v.videoId, title: 't', publishedAt: '2026-11-29T10:00:00Z', thumbnails: {} }] : [];
      },
      fetchVideoDetails: async (ids) => {
        chamadas.detalhes.push([...ids]);
        if (ctrl.quota) { const e = new Error('quotaExceeded'); e.quotaExceeded = true; throw e; }
        const m = new Map();
        for (const v of Object.values(ctrl.vivos)) if (ids.includes(v.videoId)) m.set(v.videoId, detalhes(v.videoId, v));
        return m;
      },
    },
  });
  return { eng, chamadas, ctrl, visto, linhas };
}

try {
  await test('canais internos: só IDs de canal bem formados, sem repetir, no máximo 20; a playlist de uploads é montada direto (UC vira UU)', () => {
    assert.equal(definirCanaisInternos([CANAL, CANAL, 'UCcurto', '../../x', 42, null, CANAL2]), 2);
    assert.deepEqual(canaisInternos(), [CANAL, CANAL2]);
    const copia = canaisInternos(); copia.push('x');
    assert.deepEqual(canaisInternos(), [CANAL, CANAL2], 'devolve cópia');
    assert.equal(definirCanaisInternos(Array.from({ length: 50 }, (_, i) => `UC${String(i).padStart(22, '0')}`)), MAX_CANAIS_INTERNOS);
    assert.equal(definirCanaisInternos('texto'), 0);
    assert.deepEqual(canaisInternos(), []);
    assert.equal(uploadsDoCanal(CANAL), 'UUaaaaaaaaaaaaaaaaaaaaaa');
    assert.equal(uploadsDoCanal('xx'), null);
  });

  await test('o evento de live traz activeLiveChatId (aditivo: o resto do evento não muda) e o aviso de servidor segue como sempre', async () => {
    const m = motor({ servidores: { [CANAL_SERVIDOR]: [] }, vivos: { [CANAL_SERVIDOR]: { videoId: VIDEO } } });
    const [ev] = await m.eng.checkYoutubeChannels();
    assert.equal(ev.type, 'live_started');
    assert.equal(ev.activeLiveChatId, CHAT);
    assert.equal(ev.channelName, 'Canal Y');
    assert.equal(ev.amigo, undefined);
    assert.equal(ev.soInterno, undefined);
    assert.equal(ev.url, `https://youtu.be/${VIDEO}`);
    // vídeo comum: activeLiveChatId nulo
    const v = motor({ servidores: { [CANAL_SERVIDOR]: [] } });
    v.ctrl.vivos[CANAL_SERVIDOR] = { videoId: 'zzzzzzzzzzz', estado: 'none' };
    const evs = await v.eng.checkYoutubeChannels();
    assert.ok(evs.every((e) => e.activeLiveChatId === null));
  });

  await test('canal só de amigo: o avisador o checa SEM servidor nenhum, pela playlist montada direto (nenhum channels.list), e o evento vem marcado (amigo e soInterno) com o chat', async () => {
    const m = motor({ internos: [CANAL], vivos: { [CANAL]: { videoId: VIDEO } } });
    const evs = await m.eng.checkYoutubeChannels();
    assert.deepEqual(m.chamadas.playlists, ['UUaaaaaaaaaaaaaaaaaaaaaa']);
    assert.equal(m.chamadas.resolve, 0, 'sem o channels.list');
    assert.equal(evs.length, 1);
    assert.deepEqual([evs[0].type, evs[0].channelId, evs[0].videoId, evs[0].activeLiveChatId, evs[0].amigo, evs[0].soInterno], ['live_started', CANAL, VIDEO, CHAT, true, true]);
    const med = m.eng.medicao();
    assert.deepEqual([med.canais, med.internos, med.unidades], [0, 1, 2], '1 playlistItems + 1 lote de detalhes');
    // o mesmo vídeo, ainda no ar: nenhum evento novo (o "visto" em memória)
    assert.deepEqual(await m.eng.checkYoutubeChannels(), []);
    // a live termina: live_ended
    m.ctrl.vivos[CANAL] = { videoId: VIDEO, estado: 'none' };
    const fim = await m.eng.checkYoutubeChannels();
    assert.deepEqual(fim.map((e) => [e.type, e.amigo, e.soInterno]), [['live_ended', true, true]]);
  });

  await test('reinício do avisador: a live que já estava no ar aparece como "primeira vez vendo, já ao vivo" e gera live_started de novo (a memória é só do processo)', async () => {
    const a = motor({ internos: [CANAL], vivos: { [CANAL]: { videoId: VIDEO } } });
    assert.equal((await a.eng.checkYoutubeChannels()).length, 1);
    const b = motor({ internos: [CANAL], vivos: { [CANAL]: { videoId: VIDEO } } }); // motor novo = processo novo
    const evs = await b.eng.checkYoutubeChannels();
    assert.deepEqual(evs.map((e) => e.type), ['live_started']);
  });

  await test('SEM amigo nada muda: lista vazia e sem inscrição, o ciclo nem chama a API; com inscrição, só os canais dos servidores', async () => {
    const m = motor({});
    assert.deepEqual(await m.eng.checkYoutubeChannels(), []);
    assert.deepEqual(m.chamadas.playlists, []);
    const s = motor({ servidores: { [CANAL_SERVIDOR]: [] }, vivos: { [CANAL_SERVIDOR]: { videoId: VIDEO } } });
    const evs = await s.eng.checkYoutubeChannels();
    assert.deepEqual(s.chamadas.playlists, [`UU${CANAL_SERVIDOR.slice(2)}`]);
    assert.equal(evs.length, 1);
    assert.equal(s.eng.medicao().internos, 0);
  });

  await test('o canal de um servidor que também é de um amigo: segue como sempre (banco, aviso) e o evento ganha só a marca "amigo" (sem soInterno); nenhum canal checado em dobro', async () => {
    const m = motor({ servidores: { [CANAL]: [] }, internos: [CANAL, CANAL2], vivos: { [CANAL]: { videoId: VIDEO } } });
    const evs = await m.eng.checkYoutubeChannels();
    assert.equal(m.chamadas.playlists.filter((p) => p === 'UUaaaaaaaaaaaaaaaaaaaaaa').length, 1, 'um canal, uma consulta');
    assert.equal(m.chamadas.playlists.length, 2);
    const ev = evs.find((e) => e.videoId === VIDEO);
    assert.deepEqual([ev.amigo, ev.soInterno], [true, undefined]);
    assert.ok(m.visto[VIDEO], 'o canal do servidor grava no repositório de sempre');
  });

  await test('D2: o canal só de amigo NUNCA vai ao banco (social-youtube.db, que entra no backup): nem inscrição, nem item visto; o repositório de verdade fica vazio', async () => {
    const gravacoes = [];
    const espiao = {
      getAllSubscriptions: () => [], getAllTrackedChannels: () => [],
      getSeenItem: () => { gravacoes.push('ler'); return undefined; }, upsertSeenItem: (...a) => { gravacoes.push(['gravar', ...a]); },
    };
    const m = motor({ internos: [CANAL], vivos: { [CANAL]: { videoId: VIDEO } }, repoFalso: espiao });
    assert.equal((await m.eng.checkYoutubeChannels()).length, 1);
    assert.deepEqual(gravacoes, [], 'o repositório do banco não foi tocado');
    // com o repositório de verdade (SQLite isolado, com o esquema do avisador)
    const { initDatabase } = await imp('src/database/db.js');
    const { YOUTUBE_SCHEMA } = await imp('src/database/schemas.js');
    await initDatabase('social-youtube', YOUTUBE_SCHEMA);
    const eng = createYoutubeEngine({
      repo: youtubeRepository, now: () => NOW, log: quieto, internos: () => [CANAL],
      api: { resolveChannel: async () => null, getLatestChannelItems: async () => [{ videoId: VIDEO, title: 't', publishedAt: '2026-11-29T10:00:00Z', thumbnails: {} }], fetchVideoDetails: async (ids) => new Map(ids.map((id) => [id, detalhes(id)])) },
    });
    assert.equal((await eng.checkYoutubeChannels()).length, 1);
    assert.deepEqual(youtubeRepository.getAllSubscriptions(), []);
    assert.deepEqual(youtubeRepository.getAllTrackedChannels(), []);
    assert.ok(!youtubeRepository.getSeenItem(VIDEO), 'nenhum item visto no banco');
    // e a pasta do banco não tem o ID do canal em lugar nenhum (nem no arquivo, nem no log de transações)
    const dir = path.resolve(config.database.dir);
    for (const nome of fs.readdirSync(dir)) {
      const f = path.join(dir, nome);
      if (fs.statSync(f).isFile()) assert.ok(!fs.readFileSync(f).includes(CANAL), `${nome} tem o canal do amigo`);
    }
  });

  await test('log do avisador mascarado: canal interno vira "canal interno" (sem ID, sem playlist, sem texto de erro), inclusive quando a API falha com o ID dentro da mensagem', async () => {
    const logs = [];
    const m = motor({
      internos: [CANAL, CANAL2], vivos: { [CANAL]: { videoId: VIDEO } }, logs,
      falhaPlaylist: (pl) => (pl.includes('bbbb') ? Object.assign(new Error(`erro 500 para ${pl} e UC${pl.slice(2)} SEGREDO-123`), { status: 500 }) : null) ?? undefined,
    });
    await m.eng.checkYoutubeChannels();
    const texto = logs.join('\n');
    assert.match(texto, /Checando canal interno\.\.\./);
    assert.match(texto, /Erro na API para um canal interno \(500\)/);
    for (const proibido of [CANAL, CANAL2, 'aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb', 'SEGREDO-123', VIDEO]) assert.ok(!texto.includes(proibido), `o log tem ${proibido}`);
    assert.match(texto, /Medição: 0 canal\(is\) checado\(s\) e 2 interno\(s\)/);
    // o log dos servidores continua como era (com o nome do canal)
    const s = motor({ servidores: { [CANAL_SERVIDOR]: [] }, logs: [] });
    await s.eng.checkYoutubeChannels();
    assert.ok(s.linhas.some((l) => l.includes(`Nome ${CANAL_SERVIDOR}`)));
  });

  await test('conferência na hora (D7) no motor: só canal da lista interna; 2 unidades; acha o chat; não grava "visto" e não gera evento; cota esgotada bloqueia', async () => {
    const m = motor({ internos: [CANAL], vivos: { [CANAL]: { videoId: VIDEO } } });
    assert.deepEqual(await m.eng.verificarCanal(CANAL2), { ok: false, motivo: 'nao-interno', unidades: 0 });
    assert.deepEqual(await m.eng.verificarCanal('qualquer'), { ok: false, motivo: 'nao-interno', unidades: 0 });
    assert.equal(m.chamadas.playlists.length, 0, 'canal fora da lista: nenhuma chamada');
    assert.deepEqual(await m.eng.verificarCanal(CANAL), { ok: true, aoVivo: true, videoId: VIDEO, chatId: CHAT, unidades: 2 });
    assert.equal(Object.keys(m.visto).length, 0, 'nada gravado como visto');
    assert.equal((await m.eng.checkYoutubeChannels()).length, 1, 'o ciclo normal ainda acha a live como novidade (a conferência não consumiu o evento)');
    m.ctrl.vivos[CANAL] = { videoId: VIDEO, estado: 'none' };
    assert.deepEqual(await m.eng.verificarCanal(CANAL), { ok: true, aoVivo: false, unidades: 2 });
    m.ctrl.vivos = {};
    assert.deepEqual(await m.eng.verificarCanal(CANAL), { ok: true, aoVivo: false, unidades: 1 }, 'sem vídeo nenhum: só o playlistItems');
    m.ctrl.vivos[CANAL] = { videoId: VIDEO };
    m.ctrl.quota = true;
    const q = await m.eng.verificarCanal(CANAL);
    assert.deepEqual([q.ok, q.motivo], [false, 'cota']);
    const depois = await m.eng.verificarCanal(CANAL);
    assert.deepEqual([depois.ok, depois.motivo, depois.unidades], [false, 'cota', 0], 'a pausa por cota vale também aqui');
  });

  // ── O cérebro: o evento mínimo, o portão, a lista de canais e a conferência na hora ───────────────────────────────────────────────────────
  let relogio = Date.parse('2026-12-01T12:00:00Z');
  let contador = 0;
  function montarServico({ ligado = true, publicar = true, verificar = null, comOrcamento = true } = {}) {
    const dir = fs.mkdtempSync(path.join(isolada.dir, `caso-${++contador}-`));
    const env = { DATABASE_DIR: dir, YUI_LIVE_AMIGOS: ligado ? 'true' : 'false', YUI_LIVE_AMIGOS_POLITICA_URL: POLITICA_URL, YUI_LIVE_AMIGOS_PROVEDOR: 'Provedor Teste' };
    const store = criarStoreLiveAmigos({ env });
    const auditoria = [];
    const orcamento = comOrcamento ? criarOrcamento({ env, agora: () => relogio, logger: quieto, ativo: () => String(env.YUI_LIVE_AMIGOS) === 'true' }) : null;
    const entregas = [];
    const falhas = { publicar: false };
    const servico = criarServicoLiveAmigos({
      env, store, orcamento, ehDono, agora: () => relogio, logger: quieto,
      engine: createPolicyEngine({ env: { YUI_POLICY_MODE: 'observe' }, auditFn: () => {}, readOnly: () => false }),
      auditFn: (evento, _ctx, campos) => auditoria.push({ evento, ...campos }),
      avisar: async () => true, limparDm: async () => ({ feito: true }), verificarPolitica: async () => ({ ok: true }),
      ...(publicar ? { publicarCanais: async (lista) => { if (falhas.publicar) throw new Error('bot fora'); entregas.push([...lista]); return true; } } : {}),
      ...(verificar ? { verificarCanal: verificar } : {}),
    });
    return { servico, env, store, auditoria, entregas, falhas, orcamento, dir };
  }
  const clicar = (s, userId, r, i = 0) => s.botao({ userId, customId: r.botoes[i].customId });
  const folga = () => { relogio += 16 * 60_000; };
  async function autorizar(m, discordId = AMIGO, canal = CANAL) {
    const r = await m.servico.comando({ userId: OWNER, texto: `autoriza amigo da live ${discordId} canal ${canal}` });
    const f = await clicar(m.servico, OWNER, r);
    assert.match(f.texto, /Pronto: amigo autorizado/);
    return f.codigo;
  }
  async function consentir(m, userId = AMIGO) {
    folga();
    const r = await m.servico.comando({ userId, texto: 'aceitar os termos da live' });
    assert.ok(r.botoes, r.texto);
    assert.match((await clicar(m.servico, userId, r)).texto, /Anotado: você concordou/);
  }
  const pronto = async (m, discordId = AMIGO, canal = CANAL) => { const c = await autorizar(m, discordId, canal); await consentir(m, discordId); return c; };
  const inicio = (extra = {}) => ({ tipo: 'live_started', canalId: CANAL, videoId: VIDEO, chatId: CHAT, emMs: relogio, ...extra });

  await test('liveEvento: com vínculo e aceite vigente guarda SÓ EM MEMÓRIA que a live está no ar; nada em disco; live_ended tira', async () => {
    const m = montarServico();
    const cod = await pronto(m);
    const antes = fs.readdirSync(m.dir).sort();
    assert.deepEqual(await m.servico.liveEvento(inicio()), { ok: true });
    assert.deepEqual(m.servico.liveNoAr(cod), { videoId: VIDEO, chatId: CHAT, desdeMs: relogio });
    assert.deepEqual(m.servico.livesNoAr(), [{ codigo: cod, desdeMs: relogio }], 'a lista pública não leva ID do YouTube');
    assert.deepEqual(fs.readdirSync(m.dir).sort(), antes, 'nenhum arquivo novo');
    for (const f of fs.readdirSync(m.dir)) { const p = path.join(m.dir, f); if (fs.statSync(p).isFile()) assert.ok(!fs.readFileSync(p, 'utf8').includes(CHAT), `${f} tem o chat`); }
    // fim de OUTRO vídeo do canal não derruba esta live
    await m.servico.liveEvento({ tipo: 'live_ended', canalId: CANAL, videoId: 'zzzzzzzzzzz', chatId: null, emMs: relogio });
    assert.ok(m.servico.liveNoAr(cod));
    await m.servico.liveEvento({ tipo: 'live_ended', canalId: CANAL, videoId: VIDEO, chatId: null, emMs: relogio });
    assert.equal(m.servico.liveNoAr(cod), null);
    assert.deepEqual(m.servico.livesNoAr(), []);
  });

  await test('liveEvento: canal sem vínculo é ignorado em silêncio (nenhuma auditoria); formato ruim e interruptor desligado também', async () => {
    const m = montarServico();
    await pronto(m);
    const n = m.auditoria.length;
    assert.deepEqual(await m.servico.liveEvento(inicio({ canalId: CANAL2 })), { ok: false, motivo: 'sem-vinculo' });
    for (const ruim of [{ tipo: 'video' }, { canalId: 'x' }, { videoId: 'curto' }, { chatId: null }, { chatId: 'a b' }, { chatId: 'x'.repeat(300) }, { tipo: undefined }]) {
      assert.equal((await m.servico.liveEvento(inicio(ruim))).motivo, 'formato', JSON.stringify(ruim));
    }
    assert.equal(m.auditoria.length, n, 'nenhuma linha de auditoria');
    m.env.YUI_LIVE_AMIGOS = 'false';
    assert.deepEqual(await m.servico.liveEvento(inicio()), { ok: false, motivo: 'desligado' });
    assert.deepEqual(m.servico.livesNoAr(), []);
  });

  await test('liveEvento: vínculo SEM aceite, com aceite de outro provedor ou vencido é descartado, com UMA linha de auditoria por minuto (só código do vínculo e motivo)', async () => {
    const m = montarServico();
    const cod = await autorizar(m); // sem consentir
    assert.equal((await m.servico.liveEvento(inicio())).ok, false);
    assert.equal((await m.servico.liveEvento(inicio())).ok, false);
    assert.equal((await m.servico.liveEvento(inicio())).ok, false);
    const d = m.auditoria.filter((a) => a.evento === 'LIVE_EVENT_DISCARDED');
    assert.equal(d.length, 1, 'no máximo uma por minuto');
    assert.deepEqual(Object.keys(d[0]).sort(), ['detalhe', 'evento', 'motivo', 'vinculo']);
    assert.equal(d[0].vinculo, cod);
    const texto = JSON.stringify(d);
    for (const p of [CANAL, VIDEO, CHAT, AMIGO]) assert.ok(!texto.includes(p), `a auditoria tem ${p}`);
    relogio += 61_000;
    await m.servico.liveEvento(inicio());
    assert.equal(m.auditoria.filter((a) => a.evento === 'LIVE_EVENT_DISCARDED').length, 2, 'passado um minuto, outra linha');
    assert.equal(m.servico.liveNoAr(cod), null);
    // aceite dado, depois o provedor muda: o aceite antigo não vale
    await consentir(m);
    assert.equal((await m.servico.liveEvento(inicio())).ok, true);
    m.env.YUI_LIVE_AMIGOS_PROVEDOR = 'Outro Provedor';
    assert.equal(m.servico.liveNoAr(cod), null, 'o portão fecha na leitura também');
    const r = await m.servico.liveEvento(inicio());
    assert.equal(r.ok, false);
    assert.ok(m.auditoria.some((a) => a.evento === 'LIVE_EVENT_DISCARDED' && a.detalhe === 'provedor-mudou'));
    m.env.YUI_LIVE_AMIGOS_PROVEDOR = 'Provedor Teste';
    assert.equal((await m.servico.liveEvento(inicio())).ok, true);
    // aceite vencido
    relogio += 400 * 24 * 3_600_000;
    assert.equal(m.servico.liveNoAr(cod), null, 'aceite vencido: a live no ar não vale mais');
    assert.equal((await m.servico.liveEvento(inicio())).ok, false);
  });

  await test('livesNoAr: vale 12 horas; revogar, retirar o consentimento e "apagar meus dados" tiram a marca na hora', async () => {
    const m = montarServico();
    const cod = await pronto(m);
    await m.servico.liveEvento(inicio());
    relogio += 12 * 3_600_000 + 1000;
    assert.equal(m.servico.liveNoAr(cod), null, 'depois de 12 h a marca vence');
    // retirar o consentimento
    await m.servico.liveEvento(inicio());
    assert.ok(m.servico.liveNoAr(cod));
    folga();
    const ret = await m.servico.comando({ userId: AMIGO, texto: 'retirar meu consentimento da live' });
    await clicar(m.servico, AMIGO, ret);
    assert.equal(m.servico.liveNoAr(cod), null);
    // apagar tudo
    await consentir(m);
    await m.servico.liveEvento(inicio());
    assert.ok(m.servico.liveNoAr(cod));
    folga();
    const ap = await m.servico.comando({ userId: AMIGO, texto: 'apagar meus dados da live' });
    await clicar(m.servico, AMIGO, ap);
    assert.equal(m.servico.liveNoAr(cod), null);
    assert.deepEqual(m.servico.livesNoAr(), []);
    assert.deepEqual(await m.servico.liveEvento(inicio()), { ok: false, motivo: 'sem-vinculo' });
  });

  await test('lista de canais do avisador: só vínculo ATIVO com aceite vigente e interruptor ligado; só IDs de canal; entregue quando muda, e de novo na retomada', async () => {
    const m = montarServico();
    assert.deepEqual(m.servico.canaisParaOAvisador(), []);
    const c1 = await autorizar(m);
    assert.deepEqual(m.servico.canaisParaOAvisador(), [], 'sem aceite não há canal para checar');
    await consentir(m);
    assert.deepEqual(m.servico.canaisParaOAvisador(), [CANAL]);
    assert.deepEqual(m.entregas.at(-1), [CANAL], 'o consentimento já entregou a lista nova');
    const c2 = await pronto(m, AMIGO2, CANAL2);
    assert.deepEqual(m.entregas.at(-1), [CANAL, CANAL2]);
    for (const e of m.entregas) for (const item of e) assert.match(item, /^UC[\w-]{22}$/, 'só IDs de canal circulam');
    const texto = JSON.stringify(m.entregas);
    for (const p of [AMIGO, AMIGO2, c1, c2]) assert.ok(!texto.includes(p), `a entrega tem ${p}`);
    // sem mudança, nada entregue de novo; a retomada entrega mesmo assim (o bot pode ter reiniciado)
    const n = m.entregas.length;
    await m.servico.sincronizarCanais();
    assert.equal(m.entregas.length, n);
    await m.servico.retomar();
    await new Promise((r) => setImmediate(r));
    assert.equal(m.entregas.length, n + 1);
    // retirar o consentimento de um: a lista encolhe
    folga();
    const ret = await m.servico.comando({ userId: AMIGO2, texto: 'retirar meu consentimento da live' });
    await clicar(m.servico, AMIGO2, ret);
    assert.deepEqual(m.entregas.at(-1), [CANAL]);
    // interruptor desligado: lista vazia
    m.env.YUI_LIVE_AMIGOS = 'false';
    assert.deepEqual(m.servico.canaisParaOAvisador(), []);
    await m.servico.sincronizarCanais();
    assert.deepEqual(m.entregas.at(-1), []);
  });

  await test('lista de canais: se a entrega falha (bot fora), guarda para tentar de novo; sem a ponte nada é entregue; revogar tira o canal', async () => {
    const m = montarServico();
    m.falhas.publicar = true;
    const cod = await pronto(m);
    assert.deepEqual(m.entregas, []);
    assert.equal((await m.servico.sincronizarCanais()).ok, false);
    m.falhas.publicar = false;
    assert.equal((await m.servico.sincronizarCanais()).ok, true);
    assert.deepEqual(m.entregas.at(-1), [CANAL]);
    folga();
    const r = await m.servico.comando({ userId: OWNER, texto: `revoga o amigo ${cod}` });
    await clicar(m.servico, OWNER, r);
    assert.deepEqual(m.entregas.at(-1), []);
    const sem = montarServico({ publicar: false });
    await pronto(sem);
    assert.deepEqual(await sem.servico.sincronizarCanais(), { ok: false, motivo: 'sem-ponte' });
  });

  await test('conferência na hora (D7): no máximo uma vez a cada 2 minutos por vínculo; gasta 2 unidades do saldo do próprio amigo; passa pelo portão; sem saldo não chama o avisador', async () => {
    const chamadas = [];
    let resposta = { ok: true, aoVivo: true, videoId: VIDEO, chatId: CHAT, unidades: 2 };
    const m = montarServico({ verificar: async (p) => { chamadas.push(p); return resposta; } });
    const cod = await pronto(m);
    const r1 = await m.servico.conferirNaHora({ codigo: cod });
    assert.deepEqual(r1, { ok: true, aoVivo: true });
    assert.deepEqual(chamadas, [{ canalId: CANAL }], 'só o ID do canal vai ao avisador');
    assert.deepEqual(m.servico.liveNoAr(cod), { videoId: VIDEO, chatId: CHAT, desdeMs: relogio });
    assert.equal(m.orcamento.retrato().amigos[cod], 2);
    relogio += 60_000;
    const r2 = await m.servico.conferirNaHora({ codigo: cod });
    assert.deepEqual([r2.ok, r2.motivo, r2.esperarMs], [false, 'muito-cedo', 60_000]);
    assert.equal(chamadas.length, 1);
    assert.equal(m.orcamento.retrato().amigos[cod], 2, 'a recusa não gasta');
    relogio += 60_001;
    resposta = { ok: true, aoVivo: false, unidades: 2 };
    assert.deepEqual(await m.servico.conferirNaHora({ codigo: cod }), { ok: true, aoVivo: false });
    assert.equal(m.servico.liveNoAr(cod), null, 'a conferência diz que não está no ar: a marca sai');
    assert.equal(m.orcamento.retrato().amigos[cod], 4);
    // o avisador falhou: 2 unidades por segurança, e a janela de 2 minutos vale mesmo assim
    relogio += 121_000;
    resposta = { ok: false, motivo: 'cota', unidades: 0 };
    const f = await m.servico.conferirNaHora({ codigo: cod });
    assert.deepEqual([f.ok, f.motivo], [false, 'falhou']);
    assert.equal(m.orcamento.retrato().amigos[cod], 4, 'o avisador disse que não gastou nada');
    assert.equal((await m.servico.conferirNaHora({ codigo: cod })).motivo, 'muito-cedo');
    // código que não existe e sem aceite: barrados antes de qualquer chamada
    const n = chamadas.length;
    assert.equal((await m.servico.conferirNaHora({ codigo: 'amigo-zzzzzzzzzzzzzzzz' })).ok, false);
    assert.equal((await m.servico.conferirNaHora({ codigo: undefined })).ok, false);
    assert.equal(chamadas.length, n);
    // sem saldo: recusa antes de chamar
    const pobre = montarServico({ verificar: async (p) => { chamadas.push(p); return resposta; } });
    const cod2 = await pronto(pobre);
    pobre.orcamento.gastarAmigo(cod2, 2999); // sobra 1: não cabem as 2 unidades
    const antes = chamadas.length;
    assert.deepEqual([(await pobre.servico.conferirNaHora({ codigo: cod2 })).motivo], ['orcamento']);
    assert.equal(chamadas.length, antes);
    // sem a ponte de conferência
    const sem = montarServico();
    const cod3 = await pronto(sem);
    assert.deepEqual(await sem.servico.conferirNaHora({ codigo: cod3 }), { ok: false, motivo: 'indisponivel' });
    // sem aceite
    const nu = montarServico({ verificar: async () => resposta });
    const cod4 = await autorizar(nu);
    assert.equal((await nu.servico.conferirNaHora({ codigo: cod4 })).ok, false);
    assert.ok(nu.auditoria.some((a) => a.evento === 'LIVE_PROCESSING_BLOCKED' && a.etapa === 'conferencia'));
  });

  await test('conferência na hora: o canal conferido é SEMPRE o do vínculo (o pedido só leva o código); a live achada passa pelo mesmo portão do evento', async () => {
    const m = montarServico({ verificar: async ({ canalId }) => ({ ok: true, aoVivo: true, videoId: VIDEO, chatId: CHAT, unidades: 2, eco: canalId }) });
    const a = await pronto(m, AMIGO, CANAL);
    const b = await pronto(m, AMIGO2, CANAL2);
    await m.servico.conferirNaHora({ codigo: a });
    await m.servico.conferirNaHora({ codigo: b });
    assert.ok(m.servico.liveNoAr(a));
    assert.ok(m.servico.liveNoAr(b));
    assert.notEqual(a, b);
  });

  await test('a ponte do avisador no processo (relatarLiveEvento): só evento de amigo, só live_started e live_ended, só com o interruptor ligado, só o payload mínimo; nunca lança', async () => {
    const recebidos = [];
    definirPortaLiveAmigos({ liveEvento: async (p) => { recebidos.push(p); } });
    const ev = { type: 'live_started', channelId: CANAL, videoId: VIDEO, activeLiveChatId: CHAT, amigo: true, soInterno: true, title: 'Título secreto', channelName: 'Nome secreto', thumbnailUrl: 'x', url: 'y' };
    try {
      assert.equal(await relatarLiveEvento(ev, { YUI_LIVE_AMIGOS: 'true' }), true);
      assert.deepEqual(Object.keys(recebidos[0]).sort(), ['canalId', 'chatId', 'emMs', 'tipo', 'videoId']);
      assert.deepEqual([recebidos[0].tipo, recebidos[0].canalId, recebidos[0].videoId, recebidos[0].chatId], ['live_started', CANAL, VIDEO, CHAT]);
      assert.ok(!JSON.stringify(recebidos).includes('secreto'), 'nada de título ou nome');
      assert.equal(await relatarLiveEvento({ ...ev, type: 'live_ended' }, { YUI_LIVE_AMIGOS: 'true' }), true);
      assert.equal(recebidos[1].tipo, 'live_ended');
      const n = recebidos.length;
      assert.equal(await relatarLiveEvento({ ...ev, amigo: undefined }, { YUI_LIVE_AMIGOS: 'true' }), false, 'evento de servidor não vai');
      assert.equal(await relatarLiveEvento({ ...ev, type: 'video' }, { YUI_LIVE_AMIGOS: 'true' }), false);
      assert.equal(await relatarLiveEvento({ ...ev, type: 'live_scheduled' }, { YUI_LIVE_AMIGOS: 'true' }), false);
      assert.equal(await relatarLiveEvento(ev, { YUI_LIVE_AMIGOS: 'false' }), false, 'interruptor desligado');
      assert.equal(await relatarLiveEvento(null, { YUI_LIVE_AMIGOS: 'true' }), false);
      assert.equal(recebidos.length, n);
      definirPortaLiveAmigos({ liveEvento: async () => { throw new Error('cérebro fora'); } });
      assert.equal(await relatarLiveEvento(ev, { YUI_LIVE_AMIGOS: 'true' }), false);
      definirPortaLiveAmigos({});
      assert.equal(await relatarLiveEvento(ev, { YUI_LIVE_AMIGOS: 'true' }), false);
    } finally { definirPortaLiveAmigos(null); }
  });

  await test('privacidade do caminho todo: o código dos arquivos novos não chama search.list, não grava no banco do avisador e não leva nome, título nem miniatura', () => {
    const ler = (f) => fs.readFileSync(path.join(repoRoot, f), 'utf8');
    for (const f of ['src/core/liveAmigos/canaisInternos.js', 'src/core/liveAmigos/porta.js', 'src/core/liveAmigos/servico.js', 'src/engines/youtube/index.js']) {
      assert.ok(!/search\.list|\/search\?/.test(ler(f)), `${f} não usa search.list`);
    }
    assert.ok(!/youtubeRepo|database/.test(ler('src/core/liveAmigos/canaisInternos.js')), 'a lista interna não toca banco');
    const dicionario = ler('apps/yui-app/src/auditoriaLogic.ts');
    assert.ok(dicionario.includes('LIVE_EVENT_DISCARDED'), 'o dicionário do painel conhece o evento novo');
    const backup = ler('src/core/memory/backup.js');
    assert.ok(!backup.includes('canaisInternos') && !backup.includes('livesNoAr'));
  });
} finally {
  try { (await imp('src/database/db.js')).closeAllDatabases(); } catch { /* */ }
  process.chdir(os.tmpdir());
  try { fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* */ }
  isolada.cleanup();
}

console.log(`\n${passed} testes OK${failed ? `, ${failed} FALHA(S)` : ''}`);
process.exitCode = failed ? 1 : 0;
setTimeout(() => { console.log('FALHA: o processo não terminou sozinho'); process.exit(3); }, 5000).unref();
