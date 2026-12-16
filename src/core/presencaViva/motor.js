// O MOTOR DA PRESENÇA VIVA: lê os acontecimentos reais (vídeo novo e live do YouTube, live da Twitch), pede UMA frase de status à IA por acontecimento (validada por código, com
// modelo fixo de reserva) e, quando nada acontece, "pensa em algo" a cada 3 h a partir de um contexto PÚBLICO que o código monta. Só o bot (src/utils/activity.js) cria e usa o motor:
// ele é o ÚNICO escritor do estado (database/presenca-viva-estado.json). A lista de canais é lida (nunca escrita) daqui.
// Chave YUI_PRESENCA_VIVA desligada: o motor nem é criado (activity.js confere antes).
//
// FONTES (todas atrás da chave):
//  - YouTube: feed público de cada canal da lista + o canal do dono (YUI_LIVE_DONO_CANAL_ID), a cada YUI_PRESENCA_VIVA_MIN (padrão 10) min, sem chave e sem cota.
//    Vídeo novo = entrada publicada há menos de 3 h e ainda não vista. A PRIMEIRA leitura de cada canal só marca como visto. Com a YOUTUBE_API_KEY, um `videos.list` em lote
//    diz se é live (`live`), sala de espera agendada (`upcoming`: nem live nem vídeo novo; fica na espera até virar live) ou vídeo (`none`). Sem a chave, tudo vira "vídeo novo".
//    Entradas /shorts/ nunca viram acontecimento (decisão de projeto).
//  - Twitch: o monitor que já existe (src/engines/twitch) alimenta o gancho; com o monitor desligado a fonte é ignorada em silêncio.
// PRIORIDADE (a ordem final é aplicada em activity.js): live > pessoa acompanhada no Discord > rádio > vídeo novo (90 min) > frases pensadas > presence.json.
// PRIVACIDADE: o status é público em todos os servidores. O contexto das frases pensadas é uma LISTA FECHADA de fontes públicas (relógio, última faixa da rádio, o semanal do GTA
// já em disco e os acontecimentos públicos da lista). Nunca memória pessoal, DM, histórico, moderação ou conversa. A chamada à IA vai com `sensitive: false`.
import path from 'node:path';
import { fusoDoDono, chaveDoDia } from '../fuso.js';
import { lerJsonComCopia, gravarJsonSeguro } from '../../utils/jsonSeguro.js';
import { criarListaDeCanais, RE_CANAL_YOUTUBE } from './canais.js';
import { intervaloDeLeituraMs } from './chave.js';
import { lerFeedDoCanal, criarClienteDeDados } from './youtube.js';
import * as twitchGanchoPadrao from './twitchGancho.js';
import { drenarEventosDoYoutube } from './youtubeGancho.js';
import {
  modeloDeReserva, validarFrase, pedidoDoAcontecimento, pedidoDoDiscord, pedidoDasPensadas, frasesDaResposta, limparDeTerceiros, rotuloValido,
} from './texto.js';

export const JANELA_DO_VIDEO_NOVO_MS = 3 * 3_600_000;   // só vale vídeo publicado há menos disto
export const DURACAO_DO_VIDEO_MS = 90 * 60_000;         // quanto tempo o vídeo novo fica no status
export const DURACAO_MAXIMA_DA_LIVE_MS = 6 * 3_600_000; // teto de uma live no status
export const INTERVALO_DAS_PENSADAS_MS = 3 * 3_600_000;
export const ATRASO_DA_SUBIDA_MS = 2 * 60_000;
export const VALIDADE_DAS_PENSADAS_MS = 4 * 3_600_000;
export const NOVA_TENTATIVA_DAS_PENSADAS_MS = 30 * 60_000;
export const TETO_DE_CHAMADAS_POR_DIA = 40;
export const PRAZO_DA_IA_MS = 20_000;
const VISTOS_MAX = 300;
const FRASES_MAX = 100;
const RECENTES_MAX = 10;
const AGENDADOS_MAX = 20;
const ESPERA_APOS_FALHA_DA_IA_MS = 10 * 60_000;
const TWITCH_VELHA_MS = 30 * 60_000;
export const LEITURA_DO_GTA_MS = 30 * 60_000;     // de quanto em quanto tempo relê o semanal do GTA (banco local, sem rede)

/** O retorno de `gta()`: lista de linhas prontas (forma antiga) ou { semana, linhas } com as linhas curtas ("4x em ..."). */
function normalizarGta(g) {
  if (Array.isArray(g)) return { semana: null, contexto: g.map(String), curtas: [] };
  if (g && typeof g === 'object' && Array.isArray(g.linhas)) {
    const curtas = g.linhas.map((l) => limparDeTerceiros(l, 120)).filter(Boolean).slice(0, 2);
    const semana = limparDeTerceiros(g.semana, 40) || null;
    return { semana, contexto: curtas.map((l) => `Bônus da semana no GTA Online: ${l}`), curtas };
  }
  return null;
}

export const arquivoDoEstado = (env = process.env) => path.join(env?.DATABASE_DIR || path.join(process.cwd(), 'database'), 'presenca-viva-estado.json');

const estadoVazio = () => ({ versao: 1, canaisLidos: {}, vistos: [], agendados: {}, lives: {}, videos: {}, frases: {}, ia: { dia: '', n: 0 }, ultimaFaixa: null, recentes: [], pensadas: { frases: [], geradoEm: 0, tentouEm: 0, indice: 0 }, gta: null });

function reidratar(bruto) {
  const e = estadoVazio();
  if (!bruto || typeof bruto !== 'object') return e;
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  return {
    ...e,
    canaisLidos: obj(bruto.canaisLidos), vistos: Array.isArray(bruto.vistos) ? bruto.vistos.map(String).slice(-VISTOS_MAX) : [],
    agendados: obj(bruto.agendados), lives: obj(bruto.lives), videos: obj(bruto.videos), frases: obj(bruto.frases),
    ia: { dia: String(bruto.ia?.dia ?? ''), n: Number.isFinite(bruto.ia?.n) ? bruto.ia.n : 0 },
    ultimaFaixa: bruto.ultimaFaixa && typeof bruto.ultimaFaixa === 'object' ? bruto.ultimaFaixa : null,
    recentes: Array.isArray(bruto.recentes) ? bruto.recentes.slice(-RECENTES_MAX) : [],
    pensadas: { ...e.pensadas, ...obj(bruto.pensadas), frases: Array.isArray(bruto.pensadas?.frases) ? bruto.pensadas.frases.map(String) : [] },
    gta: bruto.gta && typeof bruto.gta.semana === 'string' && bruto.gta.semana
      ? { semana: bruto.gta.semana.slice(0, 40), linhas: Array.isArray(bruto.gta.linhas) ? bruto.gta.linhas.map(String).slice(0, 2) : [], em: Number.isFinite(bruto.gta.em) ? bruto.gta.em : 0 }
      : null,
  };
}

const comPrazo = (promessa, ms) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('prazo-da-ia')), ms);
  Promise.resolve(promessa).then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
});

// A IA e o bônus do GTA vêm de FORA (o bot os injeta em src/utils/activity.js): o núcleo não importa a pasta do bot (src/handlers). Sem injeção, nada é pedido.
const semIa = async () => { throw new Error('sem-ia'); };
const semGta = async () => null;

/**
 * @param {object} [o] tudo injetável para o teste (sem rede): env, fetchImpl, cliente (null = sem credencial), ia, agora, arquivo, lista, gta, twitch, log
 */
export function criarMotor({
  env = process.env, fetchImpl = globalThis.fetch, cliente, ia = semIa, agora = Date.now, arquivo = arquivoDoEstado(env),
  lista = null, gta = semGta, twitch = twitchGanchoPadrao, avisador = drenarEventosDoYoutube, log = () => {}, feed = null, prazoDaIaMs = PRAZO_DA_IA_MS,
} = {}) {
  const canais = lista ?? criarListaDeCanais();
  const api = cliente === undefined ? criarClienteDeDados({ env, fetchImpl, agora }) : cliente;
  const lerFeed = feed ?? ((id) => lerFeedDoCanal(id, { fetchImpl }));
  const intervalo = intervaloDeLeituraMs(env);
  const nascidoEm = agora();
  let estado = reidratar(lerJsonComCopia(arquivo, () => ({}), { log: () => {}, rotulo: 'presenca-viva-estado.json' }));
  let ultimoSalvo = JSON.stringify(estado);
  let ultimaLeitura = 0;
  let emCurso = null;
  const falhasDaIa = new Map(); // chave -> instante da última falha (só em memória)

  const hojeChave = () => { try { return chaveDoDia(agora(), fusoDoDono(env)); } catch { return new Date(agora()).toISOString().slice(0, 10); } };
  function salvar() {
    const txt = JSON.stringify(estado);
    if (txt === ultimoSalvo) return;
    try { gravarJsonSeguro(arquivo, estado); ultimoSalvo = txt; } catch (err) { log(`[PresencaViva] não consegui gravar o estado: ${err?.code ?? err?.message}`); }
  }
  const aparar = (obj, max) => { const ch = Object.keys(obj); for (const k of ch.slice(0, Math.max(0, ch.length - max))) delete obj[k]; };

  // ── cota diária da IA ──
  function usoDaIa() {
    const dia = hojeChave();
    if (estado.ia.dia !== dia) estado.ia = { dia, n: 0 };
    return estado.ia.n;
  }
  /** A IA ainda pode ser chamada hoje? `parteDoTeto` < 1 reserva o resto do teto para os acontecimentos reais. */
  const podeChamarIa = (parteDoTeto = 1) => usoDaIa() < Math.floor(TETO_DE_CHAMADAS_POR_DIA * parteDoTeto);
  // `origem` = os dados do pedido, para quem não manda texto livre à IA (o cérebro separado remonta o pedido com eles)
  async function perguntar(prompt, origem) {
    estado.ia.n += 1; // conta antes: uma chamada que estoura o prazo também gastou
    return comPrazo(ia(prompt, origem), prazoDaIaMs);
  }

  // ── a frase de cada acontecimento (cache por id: leituras seguintes reaproveitam) ──
  async function frasePara({ id, tipo, rotulo, titulo }) {
    const guardada = estado.frases[id];
    if (guardada?.texto) return guardada.texto;
    const reserva = modeloDeReserva({ tipo, rotulo, titulo });
    if (!reserva) return null;
    let texto = null;
    if (podeChamarIa()) {
      try { texto = validarFrase(await perguntar(pedidoDoAcontecimento({ tipo, rotulo: rotuloValido(rotulo), titulo }), { pedido: 'acontecimento', tipo, rotulo: rotuloValido(rotulo), titulo }), { rotulo }); } catch { texto = null; }
    }
    texto ??= reserva;
    estado.frases[id] = { texto, em: agora() };
    aparar(estado.frases, FRASES_MAX);
    return texto;
  }

  /** O texto da IA para um acontecimento do Discord (pessoa acompanhada, rádio) ou null (o chamador usa o modelo de hoje). Cache por chave; só até metade do teto diário. */
  async function fraseParaDiscord({ chave, tipo, rotulo, fato = '' }) {
    const r = rotuloValido(limparDeTerceiros(rotulo, 40));
    if (!r) return null;
    const id = `d:${chave}`;
    const g = estado.frases[id];
    if (g?.texto) return g.texto;
    if (g && !g.texto && agora() - g.em < ESPERA_APOS_FALHA_DA_IA_MS) return null;
    if (!podeChamarIa(0.5)) return null;
    let texto = null;
    try { texto = validarFrase(await perguntar(pedidoDoDiscord({ tipo, rotulo: r, fato }), { pedido: 'discord', tipo, rotulo: r, fato }), { rotulo: r }); } catch { texto = null; }
    estado.frases[id] = { texto, em: agora() };
    aparar(estado.frases, FRASES_MAX);
    return texto;
  }

  const anotarRecente = (tipo, rotulo) => { estado.recentes.push({ tipo, rotulo, em: agora() }); estado.recentes = estado.recentes.slice(-RECENTES_MAX); };

  // ── leitura do YouTube ──
  const canaisDoYoutube = () => {
    const l = canais.listar().filter((c) => c.plataforma === 'youtube').map((c) => ({ id: c.id, rotulo: c.rotulo }));
    const dono = String(env?.YUI_LIVE_DONO_CANAL_ID ?? '').trim();
    if (RE_CANAL_YOUTUBE.test(dono) && !l.some((c) => c.id === dono)) l.push({ id: dono, rotulo: null });
    return l;
  };

  async function lerYoutube() {
    const agoraMs = agora();
    const candidatos = [];
    for (const c of canaisDoYoutube()) {
      let entradas;
      try { entradas = await lerFeed(c.id); } catch (err) { log(`[PresencaViva] feed de um canal falhou: ${String(err?.message).slice(0, 60)}`); continue; }
      const primeira = !estado.canaisLidos[c.id];
      for (const e of entradas) {
        if (estado.vistos.includes(e.videoId)) continue;
        estado.vistos.push(e.videoId);
        if (primeira || e.short) continue; // 1ª leitura: só marca; /shorts/: decisão de projeto, nunca vira acontecimento
        if (!e.publicadoEm || agoraMs - e.publicadoEm > JANELA_DO_VIDEO_NOVO_MS || e.publicadoEm - agoraMs > 3_600_000) continue;
        const rotulo = c.rotulo ?? rotuloValido(limparDeTerceiros(e.autor, 40));
        if (!rotulo) continue;
        candidatos.push({ videoId: e.videoId, titulo: e.titulo, rotulo, canalId: c.id });
      }
      estado.canaisLidos[c.id] = true;
    }
    estado.vistos = estado.vistos.slice(-VISTOS_MAX);

    // Quem precisa ser conferido no videos.list (1 unidade, até 50 ids): candidatos novos, lives em andamento e salas de espera.
    const idsDasLives = Object.keys(estado.lives).filter((k) => k.startsWith('yt:')).map((k) => k.slice(3));
    const idsAgendados = Object.keys(estado.agendados);
    let mapa = null;
    if (api && (candidatos.length || idsDasLives.length || idsAgendados.length)) {
      try { mapa = await api.videosLive([...new Set([...candidatos.map((c) => c.videoId), ...idsDasLives, ...idsAgendados])].slice(0, 50)); } catch (err) { log(`[PresencaViva] videos.list falhou: ${String(err?.message).slice(0, 60)}`); mapa = null; }
    }
    const estadoDe = (id) => (mapa ? (mapa.get(id)?.estado ?? 'ausente') : 'desconhecido');

    // lives em andamento: acabou (ou sumiu) = sai do status na hora
    if (mapa) for (const id of idsDasLives) if (estadoDe(id) !== 'live') delete estado.lives[`yt:${id}`];
    // salas de espera: viraram live? ou acabaram sem nunca irem ao ar?
    for (const id of idsAgendados) {
      const a = estado.agendados[id];
      if (mapa) {
        const s = estadoDe(id);
        if (s === 'live') { delete estado.agendados[id]; await iniciarLive({ videoId: id, rotulo: a.rotulo, titulo: mapa.get(id)?.titulo ?? a.titulo ?? '', canalId: a.canalId }); } else if (s !== 'upcoming') delete estado.agendados[id];
      }
      if (estado.agendados[id] && agoraMs - a.em > 48 * 3_600_000) delete estado.agendados[id];
    }
    // acontecimentos novos
    for (const c of candidatos) {
      const s = estadoDe(c.videoId);
      if (s === 'live') await iniciarLive(c);
      else if (s === 'upcoming') { estado.agendados[c.videoId] = { canalId: c.canalId, rotulo: c.rotulo, titulo: limparDeTerceiros(c.titulo, 60), em: agoraMs }; aparar(estado.agendados, AGENDADOS_MAX); } // nem live nem vídeo novo: espera virar live
      else if (s === 'ausente') continue; // vídeo apagado ou privado
      else await iniciarVideo(c); // 'none' ou sem credencial/falha do videos.list: vídeo novo
    }
  }

  async function iniciarLive({ videoId, rotulo, titulo, canalId }) {
    const id = `yt:${videoId}`;
    if (estado.lives[id]) return;
    const texto = await frasePara({ id, tipo: 'live', rotulo, titulo });
    if (!texto) return;
    estado.lives[id] = { fonte: 'youtube', canalId, rotulo, desde: agora() };
    anotarRecente('live', rotulo);
  }
  async function iniciarVideo({ videoId, rotulo, titulo }) {
    if (estado.videos[videoId]) return;
    const texto = await frasePara({ id: `v:${videoId}`, tipo: 'video', rotulo, titulo });
    if (!texto) return;
    estado.videos[videoId] = { rotulo, desde: agora() };
    aparar(estado.videos, 20);
    anotarRecente('video', rotulo);
  }

  // ── YouTube pelo avisador que já existe (canais que os servidores seguem; sem leitura nova). Junta por videoId com o feed público: um acontecimento só ──
  async function lerAvisador() {
    let eventos = [];
    try { eventos = avisador() ?? []; } catch { eventos = []; }
    const daLista = new Map(canais.listar().filter((c) => c.plataforma === 'youtube').map((c) => [c.id, c.rotulo]));
    for (const e of eventos) {
      const idLive = `yt:${e.videoId}`;
      if (e.tipo === 'live_ended') { delete estado.lives[idLive]; delete estado.agendados[e.videoId]; continue; }
      const rotulo = (e.canalId && daLista.get(e.canalId)) || rotuloValido(limparDeTerceiros(e.canal, 40));
      if (!rotulo) continue;
      if (e.tipo === 'live_started') {
        if (e.inicio && agora() - e.inicio >= DURACAO_MAXIMA_DA_LIVE_MS) continue; // live antiga que o avisador só viu agora (volta de uma queda, canal recém-cadastrado)
        if (!estado.vistos.includes(e.videoId)) estado.vistos.push(e.videoId);
        delete estado.agendados[e.videoId];
        await iniciarLive({ videoId: e.videoId, rotulo, titulo: e.titulo, canalId: e.canalId });
      } else if (e.tipo === 'video') {
        if (estado.vistos.includes(e.videoId) || estado.videos[e.videoId] || estado.lives[idLive]) continue; // o feed (ou outra leitura) já achou
        estado.vistos.push(e.videoId);
        if (!e.publicadoEm || agora() - e.publicadoEm > JANELA_DO_VIDEO_NOVO_MS) continue;
        await iniciarVideo({ videoId: e.videoId, rotulo, titulo: e.titulo });
      }
    }
    estado.vistos = estado.vistos.slice(-VISTOS_MAX);
  }

  // ── Twitch (alimentada pelo monitor que já existe; desligado = nada acontece, sem log) ──
  async function lerTwitch() {
    const t = twitch.livesDaTwitch?.() ?? [];
    const fresca = agora() - (twitch.ultimaChecagemDaTwitch?.() ?? 0) < TWITCH_VELHA_MS;
    const rotulos = new Map(canais.listar().filter((c) => c.plataforma === 'twitch').map((c) => [c.id, c.rotulo]));
    const vivosAgora = new Set();
    if (fresca) {
      for (const v of t) {
        const rotulo = rotulos.get(v.login);
        if (!rotulo) continue;
        const id = `tw:${v.streamId}`;
        vivosAgora.add(id);
        if (!estado.lives[id]) {
          const texto = await frasePara({ id, tipo: 'live', rotulo, titulo: v.titulo });
          if (!texto) continue;
          estado.lives[id] = { fonte: 'twitch', canalId: v.login, rotulo, desde: v.desde ?? agora() };
          anotarRecente('live', rotulo);
        }
      }
    }
    // a live da Twitch que o monitor já não vê (ou o monitor parou) sai do status
    for (const k of Object.keys(estado.lives)) if (k.startsWith('tw:') && !vivosAgora.has(k)) delete estado.lives[k];
  }

  // ── frases pensadas ──
  const linhasDeContexto = async () => {
    const linhas = [];
    try {
      const d = new Date(agora());
      const fuso = fusoDoDono(env);
      const dia = new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, weekday: 'long' }).format(d);
      // Só o período do dia, nunca hora e minuto: as frases pensadas valem 4 h e um "13:04" fica velho no status (visto na produção em 15/12).
      const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: fuso, hour: 'numeric', hourCycle: 'h23' }).format(d));
      const periodo = h < 5 ? 'de madrugada' : h < 12 ? 'de manhã' : h < 18 ? 'à tarde' : 'à noite';
      linhas.push(`Hoje é ${dia}, ${periodo}.`);
    } catch { /* sem relógio bonito */ }
    const f = estado.ultimaFaixa;
    if (f?.titulo && agora() - f.em < 24 * 3_600_000) linhas.push(`A última música que a rádio da Yui tocou: ${limparDeTerceiros(f.titulo, 60)}${f.artista ? ` de ${limparDeTerceiros(f.artista, 40)}` : ''}.`);
    try { const g = normalizarGta(await gta()); for (const l of g?.contexto ?? []) linhas.push(l); } catch { /* sem o semanal */ }
    for (const r of estado.recentes.filter((x) => agora() - x.em < 6 * 3_600_000).slice(-4)) {
      linhas.push(`${r.rotulo} ${r.tipo === 'live' ? 'abriu uma live' : 'postou um vídeo novo'} há ${Math.max(1, Math.round((agora() - r.em) / 3_600_000))} h.`);
    }
    return linhas;
  };

  // A semana do GTA no estado (só a semana e as linhas curtas, dados públicos): quem lê é o assunto na DM, no cérebro, que não abre o banco do semanal.
  let gtaLidoEm = 0;
  async function atualizarGta() {
    const t = agora();
    if (gtaLidoEm && t - gtaLidoEm < LEITURA_DO_GTA_MS) return;
    gtaLidoEm = t;
    const g = normalizarGta(await gta());
    if (g?.semana && g.curtas.length) estado.gta = { semana: g.semana, linhas: g.curtas, em: t };
  }

  async function atualizarPensadas() {
    const p = estado.pensadas;
    const t = agora();
    const vencida = !p.geradoEm || t - p.geradoEm >= INTERVALO_DAS_PENSADAS_MS;
    if (!vencida) return;
    if (!p.geradoEm && t - nascidoEm < ATRASO_DA_SUBIDA_MS) return; // na subida, com atraso
    if (p.tentouEm && t - p.tentouEm < NOVA_TENTATIVA_DAS_PENSADAS_MS) return;
    p.tentouEm = t;
    if (!podeChamarIa()) return;
    let frases = [];
    try {
      const linhas = await linhasDeContexto();
      frases = frasesDaResposta(await perguntar(pedidoDasPensadas(linhas), { pedido: 'pensadas', linhas }), { max: 6 });
    } catch { frases = []; }
    if (frases.length) estado.pensadas = { frases, geradoEm: t, tentouEm: t, indice: 0 };
  }

  async function lerTudo() {
    const t = agora();
    for (const k of Object.keys(estado.lives)) if (t - estado.lives[k].desde > 12 * 3_600_000) delete estado.lives[k]; // sem o videos.list nunca acabaria sozinha
    try { await lerAvisador(); } catch (err) { log(`[PresencaViva] avisador: ${String(err?.message).slice(0, 60)}`); }
    try { await lerTwitch(); } catch (err) { log(`[PresencaViva] Twitch: ${String(err?.message).slice(0, 60)}`); }
    if (t - ultimaLeitura >= intervalo) {
      ultimaLeitura = t;
      try { await lerYoutube(); } catch (err) { log(`[PresencaViva] YouTube: ${String(err?.message).slice(0, 60)}`); }
    }
    try { await atualizarGta(); } catch { /* sem o semanal: o assunto na DM só não terá o GTA */ }
    try { await atualizarPensadas(); } catch (err) { log(`[PresencaViva] pensadas: ${String(err?.message).slice(0, 60)}`); }
    salvar();
  }

  const motor = {
    /** Chamada a cada checagem do status (30 s). Uma por vez; as leituras de rede respeitam o intervalo. Nunca lança. */
    tick() {
      if (emCurso) return emCurso;
      emCurso = lerTudo().catch(() => {}).finally(() => { emCurso = null; });
      return emCurso;
    },
    /** A live em andamento (mais recente), com a frase pronta; vence o teto de 6 h. Síncrona. */
    eventoDeLive() {
      const t = agora();
      let melhor = null;
      for (const [id, l] of Object.entries(estado.lives)) {
        if (t - l.desde >= DURACAO_MAXIMA_DA_LIVE_MS) continue;
        const texto = estado.frases[id]?.texto;
        if (texto && (!melhor || l.desde > melhor.desde)) melhor = { id, texto, desde: l.desde, rotulo: l.rotulo, tipo: 'live' };
      }
      return melhor;
    },
    /** O vídeo novo mais recente ainda dentro dos 90 min. */
    eventoDeVideo() {
      const t = agora();
      let melhor = null;
      for (const [id, v] of Object.entries(estado.videos)) {
        if (t - v.desde >= DURACAO_DO_VIDEO_MS) continue;
        const texto = estado.frases[`v:${id}`]?.texto;
        if (texto && (!melhor || v.desde > melhor.desde)) melhor = { id, texto, desde: v.desde, rotulo: v.rotulo, tipo: 'video' };
      }
      return melhor;
    },
    /** A próxima frase pensada (em rodízio) ou null: acabou a validade ou nunca houve (aí vale o presence.json). */
    proximaPensada() {
      const p = estado.pensadas;
      if (!p.frases.length || agora() - p.geradoEm >= VALIDADE_DAS_PENSADAS_MS) return null;
      const f = p.frases[p.indice % p.frases.length];
      p.indice = (p.indice + 1) % p.frases.length;
      return f;
    },
    fraseParaDiscord,
    /** Guarda a última faixa da rádio (para o contexto das pensadas). */
    anotarFaixa({ track, artist } = {}) {
      if (!track) return;
      if (estado.ultimaFaixa?.titulo === track && estado.ultimaFaixa?.artista === (artist ?? '')) return;
      estado.ultimaFaixa = { titulo: String(track).slice(0, 120), artista: String(artist ?? '').slice(0, 80), em: agora() };
    },
    salvar,
    /** (teste e diagnóstico) o estado em memória. */
    _estado: () => estado,
  };
  return motor;
}

// O motor do processo (criado só quando a chave está ligada).
let motorDoProcesso = null;
export function motorDoBot(opcoes = {}) { motorDoProcesso ??= criarMotor(opcoes); return motorDoProcesso; }
export function _zerarMotorDoBot() { motorDoProcesso = null; }
