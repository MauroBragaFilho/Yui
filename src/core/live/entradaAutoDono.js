// A ENTRADA AUTOMÁTICA NA LIVE DO PRÓPRIO DONO (pedido do Braga, 01/12/2026; docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA3.md, seção "E3.5 e entrada do dono"). DESLIGADA por padrão.
//
// YUI_LIVE_DONO_AUTO = off (padrão) | ligado; qualquer outro valor vale off. Só funciona com YUI_YOUTUBE_LIVE=true e com YUI_LIVE_DONO_CANAL_ID (o ID UC... do canal do dono: a Yui não tem
// outro jeito confiável de saber qual canal é "o do dono", porque a credencial dela é a do canal DELA).
// Quando o avisador de YouTube vê que o canal do dono começou uma live, esta peça chama a MESMA entrada de "entra na live <link>" (papel dono, pelo app) com o link da live, desde que:
//  - ela não esteja já numa live;
//  - o dono não a tenha tirado dessa live ("sai da live": o videoId fica guardado em disco, e vale também depois de um reinício);
//  - a cota que já existe deixe (a própria entrada confere).
// Entrou: avisa o dono por DM, uma linha. Depois de um reinício, se a live dele ainda está no ar e ela não foi tirada, entra de novo (conferência na subida, 2 unidades, uma vez por processo).
// Auditoria: só um identificador curto do vídeo (hash) e o resultado; nunca título, chat ou ID inteiro. Nada daqui lê ou escreve no chat: quem entra é o serviço da live do dono.
import crypto from 'node:crypto';
import { audit as auditPadrao } from '../audit.js';
import { ROLES } from '../permissions.js';

export const RE_CANAL_DO_DONO = /^UC[\w-]{22}$/;
export const RE_VIDEO = /^[\w-]{11}$/;
export const MODOS_DA_ENTRADA_DO_DONO = Object.freeze(['off', 'ligado']);
const TENTATIVAS_DO_AVISO = 5;
const ESPERA_DO_AVISO_MS = 60_000;
const TENTATIVAS_DA_ENTRADA = 3;
const MOTIVOS_QUE_TENTAM_DE_NOVO = new Set(['sem-chat', 'falha-temporaria', 'outro']);

/** O modo pedido: `ligado` ou `off` (qualquer outro valor vale off). */
export function modoDaEntradaDoDono(env = process.env) {
  return String(env?.YUI_LIVE_DONO_AUTO ?? 'off').trim().toLowerCase() === 'ligado' ? 'ligado' : 'off';
}
/** O ID do canal do dono (YUI_LIVE_DONO_CANAL_ID), ou null se faltar ou estiver mal formado. */
export function canalDoDono(env = process.env) {
  const v = String(env?.YUI_LIVE_DONO_CANAL_ID ?? '').trim();
  return RE_CANAL_DO_DONO.test(v) ? v : null;
}
/** A entrada automática do dono vale agora? Chave ligada, YUI_YOUTUBE_LIVE=true e o canal do dono informado. */
export const entradaDoDonoLigada = (env = process.env) => modoDaEntradaDoDono(env) === 'ligado'
  && String(env?.YUI_YOUTUBE_LIVE ?? 'false').trim().toLowerCase() === 'true' && canalDoDono(env) !== null;

// O serviço da live do dono que mora NESTE processo (cérebro ou processo único): quem o cria o registra aqui, para a entrada automática chamá-lo sem importar o adaptador.
let liveRegistrada = null;
export const registrarLiveDoDono = (l) => { liveRegistrada = l ?? null; };
export const liveDoDono = () => liveRegistrada;

/** Um identificador curto do vídeo para a auditoria (nunca o ID inteiro). */
export const videoCurto = (videoId) => crypto.createHash('sha256').update(String(videoId ?? '')).digest('hex').slice(0, 8);

const limparTitulo = (t) => String(t ?? '').normalize('NFC').replace(/[\u0000-\u001f\u007f​-‏‪-‮]+/g, ' ').replace(/@/g, '@​').replace(/\s+/g, ' ').trim().slice(0, 80);

/**
 * @param {{
 *   env?: object, live: () => ({ entrarAuto?: Function } | null | undefined),
 *   avisar: (texto: string, chave: string) => Promise<boolean>,
 *   verificarCanal?: ((p: { canalId: string }) => Promise<{ ok: boolean, aoVivo?: boolean, videoId?: string }>) | null,
 *   auditFn?: Function, agora?: () => number, logger?: object,
 *   agendar?: (fn: Function, ms: number) => any, cancelar?: (t: any) => void,
 * }} o
 */
export function criarEntradaAutoDoDono({
  env = process.env, live, avisar, verificarCanal = null, auditFn = auditPadrao, agora = Date.now, logger = console,
  agendar = (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; }, cancelar = clearTimeout,
} = {}) {
  if (typeof live !== 'function' || typeof avisar !== 'function') throw new TypeError('criarEntradaAutoDoDono: informe live e avisar');
  const emAndamento = new Set(); // videoId: uma tentativa por vez para o mesmo vídeo
  const pendentes = new Map(); // videoId -> tentativas já feitas (falhas que podem passar: o chat ainda não existe, o YouTube falhou)
  const tarefas = new Set();
  const timers = new Set();
  let conferidoNaSubida = false;
  let ultimoEntrado = null;

  const auditar = (videoId, campos) => {
    try { auditFn('live_amigos.dono_entrada_auto', { role: ROLES.OWNER, platform: 'api', channelKind: 'dm' }, { video: videoCurto(videoId), ...campos }); } catch { /* a auditoria nunca derruba a entrada */ }
  };
  const rastrear = (p) => { tarefas.add(p); p.finally(() => tarefas.delete(p)); return p; };

  /** O aviso ao dono (uma linha). Se a DM não saiu, tenta de novo algumas vezes (a internet que derruba a live também derruba a DM). */
  function avisarDono(texto, chave, tentativa = 1) {
    return rastrear((async () => {
      let ok = false;
      try { ok = (await avisar(texto, chave)) === true; } catch { ok = false; }
      if (!ok && tentativa < TENTATIVAS_DO_AVISO) {
        const t = agendar(() => { timers.delete(t); void avisarDono(texto, chave, tentativa + 1); }, ESPERA_DO_AVISO_MS);
        timers.add(t);
      }
    })());
  }

  /** Tenta entrar na live `videoId` do canal do dono. Nunca lança. @returns {Promise<{ ok: boolean, motivo?: string }>} */
  async function tentar(videoId, origem) {
    if (!entradaDoDonoLigada(env)) return { ok: false, motivo: 'desligado' };
    if (!RE_VIDEO.test(String(videoId ?? ''))) return { ok: false, motivo: 'formato' };
    if (emAndamento.has(videoId)) return { ok: false, motivo: 'em-andamento' };
    const servico = live();
    if (typeof servico?.entrarAuto !== 'function') return { ok: false, motivo: 'sem-live' };
    emAndamento.add(videoId);
    let r;
    try { r = await servico.entrarAuto({ videoId }); } catch { r = { ok: false, motivo: 'outro' }; } finally { emAndamento.delete(videoId); }
    if (r?.ok === true) {
      pendentes.delete(videoId);
      ultimoEntrado = videoId;
      auditar(videoId, { origem, resultado: 'entrou' });
      const t = limparTitulo(r.titulo);
      void avisarDono(`Entrei sozinha na sua live${t ? ` (${t})` : ''}. Para me tirar: sai da live.`, `live-dono-auto:${videoCurto(videoId)}`);
      return { ok: true };
    }
    const motivo = String(r?.motivo ?? 'outro').replace(/[^a-z0-9-]/gi, '').slice(0, 40) || 'outro';
    auditar(videoId, { origem, resultado: motivo });
    if (MOTIVOS_QUE_TENTAM_DE_NOVO.has(motivo)) {
      const feitas = (pendentes.get(videoId) ?? 0) + 1;
      if (feitas < TENTATIVAS_DA_ENTRADA) pendentes.set(videoId, feitas); else pendentes.delete(videoId);
    } else pendentes.delete(videoId);
    return { ok: false, motivo };
  }

  const api = {
    /**
     * Um evento do avisador para o canal do dono. `live_started`: tenta entrar; `live_ended`: esquece as tentativas pendentes dessa live. Só vale para o canal do dono. Nunca lança.
     * @param {{ tipo: string, canalId: string, videoId: string }} ev
     */
    liveEvento(ev = {}) {
      if (!entradaDoDonoLigada(env)) return rastrear(Promise.resolve({ ok: false, motivo: 'desligado' }));
      if (ev.canalId !== canalDoDono(env)) return rastrear(Promise.resolve({ ok: false, motivo: 'outro-canal' }));
      if (ev.tipo === 'live_ended') { pendentes.delete(ev.videoId); return rastrear(Promise.resolve({ ok: true })); }
      if (ev.tipo !== 'live_started') return rastrear(Promise.resolve({ ok: false, motivo: 'formato' }));
      return rastrear(tentar(ev.videoId, 'evento'));
    },
    /**
     * Chamada a cada rodada de retomada (10 min), já com a lista de canais entregue ao avisador: UMA conferência por processo (depois de um reinício, a live que já estava no ar não gera evento
     * de novo para um canal que o avisador já conhece) e as novas tentativas das falhas que podem passar. Nunca lança.
     */
    async aoRetomar() {
      try {
        if (!entradaDoDonoLigada(env)) return;
        if (!conferidoNaSubida && typeof verificarCanal === 'function') {
          const r = await verificarCanal({ canalId: canalDoDono(env) });
          if (r?.ok === true) {
            conferidoNaSubida = true;
            if (r.aoVivo === true && RE_VIDEO.test(String(r.videoId ?? '')) && r.videoId !== ultimoEntrado) await rastrear(tentar(r.videoId, 'conferencia'));
          }
        }
        for (const videoId of [...pendentes.keys()]) await rastrear(tentar(videoId, 'nova-tentativa'));
      } catch { /* a retomada nunca derruba o serviço */ }
    },
    /** Espera tudo o que está em andamento (para os testes e o desligamento). */
    async aguardar() { while (tarefas.size) await Promise.allSettled([...tarefas]); },
    parar() { for (const t of [...timers]) { try { cancelar(t); } catch { /* */ } } timers.clear(); },
    /** Só números e palavras fixas. */
    retrato: () => ({ ligada: entradaDoDonoLigada(env), pendentes: pendentes.size, conferidoNaSubida }),
  };
  void logger;
  return api;
}
