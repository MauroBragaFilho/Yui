// A ENTRADA AUTOMÁTICA NA LIVE DO PRÓPRIO DONO (pedido do Braga, 01/12/2026; docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA3.md, seção "E3.5 e entrada do dono"). DESLIGADA por padrão.
//
// YUI_LIVE_DONO_AUTO = off (padrão) | ligado; qualquer outro valor vale off. Só funciona com YUI_YOUTUBE_LIVE=true e com YUI_LIVE_DONO_CANAL_ID (o ID UC... do canal do dono: a Yui não tem
// outro jeito confiável de saber qual canal é "o do dono", porque a credencial dela é a do canal DELA).
// Quando o avisador de YouTube vê que o canal do dono começou uma live, esta peça chama a MESMA entrada de "entra na live <link>" (papel dono, pelo app) com o link da live, desde que:
//  - ela não esteja já numa live;
//  - o dono não a tenha tirado dessa live ("sai da live": o videoId fica guardado em disco, e vale também depois de um reinício);
//  - a cota que já existe deixe (a própria entrada confere).
// Entrou: avisa o dono por DM, uma linha. Depois de um reinício, se a live dele ainda está no ar e ela não foi tirada, entra de novo (conferência na subida, 2 unidades, uma vez por processo).
// Não conseguiu entrar por um motivo que não passa sozinho (ou esgotou as tentativas): avisa o dono por DM, uma vez por live. A SAÍDA é avisada pelo serviço da live (src/core/live/servico.js).
// O CANAL É CONFERIDO NO YOUTUBE ANTES DE QUALQUER USO (condição da Liz, 01/12/2026): o ID UC... é o identificador imutável do canal; a Yui pergunta ao YouTube (channels.list, 1 unidade) se
// esse ID existe e se o canal devolvido é exatamente esse ID, guarda o resultado em <DATABASE_DIR>/youtube-live-dono.json (só o ID, o nome do canal e a hora) e manda ao dono, por DM,
// o NOME do canal que achou ("se não for o seu, desligue"). Sem a conferência, o canal nem entra na lista do avisador e ela não entra em live nenhuma (falha fechada).
// Auditoria: só um identificador curto do vídeo (hash) e o resultado; nunca título, chat ou ID inteiro. Nada daqui lê ou escreve no chat: quem entra é o serviço da live do dono.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { audit as auditPadrao } from '../audit.js';
import { ROLES } from '../permissions.js';

export const RE_CANAL_DO_DONO = /^UC[\w-]{22}$/;
export const RE_VIDEO = /^[\w-]{11}$/;
export const MODOS_DA_ENTRADA_DO_DONO = Object.freeze(['off', 'ligado']);
const TENTATIVAS_DO_AVISO = 5;
const ESPERA_DO_AVISO_MS = 60_000;
const TENTATIVAS_DA_ENTRADA = 3;
const MOTIVOS_QUE_TENTAM_DE_NOVO = new Set(['sem-chat', 'falha-temporaria', 'outro', 'canal-nao-conferido']);
/** Motivos que NÃO viram aviso ao dono: ele mesmo causou (tirou, desligou) ou é coisa interna e passageira. Os outros avisam, uma vez por live. */
const MOTIVOS_SEM_AVISO = new Set(['desligado', 'formato', 'em-andamento', 'tirada', 'ja-esta-nesta-live', 'canal-inexistente', 'canal-nao-conferido']);
/** O texto do aviso de "não consegui entrar", por motivo (códigos fixos; nenhum texto do YouTube sai daqui). */
const TEXTOS_DA_FALHA = Object.freeze({
  'ja-esta-numa-live': 'já estou em outra live',
  'nao-escreve': 'entrei no chat, mas o YouTube não me deixou escrever',
  'cota-esgotada': 'a cota diária da API do YouTube acabou',
  'nao-autenticado': 'o YouTube recusou a autorização do canal da Yui (rode scripts/youtube-autorizar.mjs de novo)',
  'sem-credencial': 'falta a autorização do canal da Yui no YouTube',
  'sem-permissao': 'o YouTube negou o acesso',
  'sem-chat': 'não achei o chat (a live ainda não começou ou o chat está desligado)',
  'falha-temporaria': 'o YouTube não respondeu',
  'live-acabou': 'a live já tinha acabado',
});
/** Uma conferência do canal que falhou (bot fora, YouTube fora, sem chave) só é repetida depois disto. */
const CONFERENCIA_ESPERA_MS = 5 * 60_000;
/** O "não existe" vale por um dia para o MESMO ID (sem gastar cota a cada evento); trocar o ID confere de novo na hora. */
const INEXISTENTE_VALE_MS = 24 * 3_600_000;

/** O arquivo da conferência do canal do dono: { canalId, existe, titulo?, em }. Só dados públicos do canal. */
export const arquivoDoCanalDoDono = (env = process.env) => path.join(env?.DATABASE_DIR || path.join(process.cwd(), 'database'), 'youtube-live-dono.json');
/** A conferência guardada, ou null (ausente ou ilegível: na dúvida, conta como não conferido). */
export function lerConferenciaDoCanal(env = process.env) {
  try {
    const d = JSON.parse(fs.readFileSync(arquivoDoCanalDoDono(env), 'utf8'));
    if (!d || !RE_CANAL_DO_DONO.test(String(d.canalId)) || typeof d.existe !== 'boolean' || !Number.isFinite(d.em)) return null;
    return { canalId: d.canalId, existe: d.existe, titulo: typeof d.titulo === 'string' ? d.titulo : '', em: d.em };
  } catch { return null; }
}
/** O canal do dono JÁ CONFERIDO no YouTube (o ID da chave é o mesmo que foi conferido e o canal existe), ou null. */
export function canalDoDonoConferido(env = process.env) {
  const id = canalDoDono(env);
  if (!id) return null;
  const c = lerConferenciaDoCanal(env);
  return c && c.canalId === id && c.existe === true ? id : null;
}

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
/** Ligada E com o canal já conferido no YouTube: só então o canal do dono vai para a lista do avisador. */
export const entradaDoDonoPronta = (env = process.env) => entradaDoDonoLigada(env) && canalDoDonoConferido(env) !== null;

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
 *   conferirCanal?: ((p: { canalId: string }) => Promise<{ ok: boolean, existe?: boolean, canalId?: string, titulo?: string }>) | null,
 *   aoConferir?: (() => unknown) | null,
 *   auditFn?: Function, agora?: () => number, logger?: object,
 *   agendar?: (fn: Function, ms: number) => any, cancelar?: (t: any) => void,
 * }} o
 * `conferirCanal`: pergunta ao YouTube se o ID existe (channels.list); sem ela, o canal nunca fica conferido e ela não entra. `aoConferir`: chamada quando o canal acaba de ser conferido
 * (quem monta entrega a lista nova ao avisador).
 */
export function criarEntradaAutoDoDono({
  env = process.env, live, avisar, verificarCanal = null, conferirCanal = null, aoConferir = null, auditFn = auditPadrao, agora = Date.now, logger = console,
  agendar = (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; }, cancelar = clearTimeout,
} = {}) {
  if (typeof live !== 'function' || typeof avisar !== 'function') throw new TypeError('criarEntradaAutoDoDono: informe live e avisar');
  const emAndamento = new Set(); // videoId: uma tentativa por vez para o mesmo vídeo
  const pendentes = new Map(); // videoId -> tentativas já feitas (falhas que podem passar: o chat ainda não existe, o YouTube falhou)
  const tarefas = new Set();
  const timers = new Set();
  const falhasAvisadas = new Set(); // videoId: o "não consegui entrar" vai ao dono uma vez por live
  let conferidoNaSubida = false;
  let ultimoEntrado = null;
  let conferindo = null; // a conferência do canal em andamento (uma por vez)
  let conferenciaFalhou = null; // { canalId, em }: a última conferência que não teve resposta (espera antes de tentar de novo)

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

  const auditarCanal = (resultado) => {
    try { auditFn('live_amigos.dono_canal_conferido', { role: ROLES.OWNER, platform: 'api', channelKind: 'dm' }, { resultado }); } catch { /* idem */ }
  };
  function gravarConferencia(dados) {
    try {
      const arq = arquivoDoCanalDoDono(env);
      fs.mkdirSync(path.dirname(arq), { recursive: true });
      fs.writeFileSync(arq, JSON.stringify(dados));
      return true;
    } catch { logger.warn?.('[Live] não consegui guardar a conferência do canal do dono.'); return false; }
  }

  /**
   * O canal da chave está conferido no YouTube? Se não, confere agora (uma vez por vez; falha sem resposta espera 5 min; "não existe" vale um dia para o mesmo ID).
   * Nunca lança. @returns {Promise<{ ok: boolean, motivo?: string, novo?: boolean }>}
   */
  async function garantirCanal() {
    const id = canalDoDono(env);
    if (!id) return { ok: false, motivo: 'desligado' };
    const salvo = lerConferenciaDoCanal(env);
    if (salvo?.canalId === id) {
      if (salvo.existe) return { ok: true };
      if (agora() - salvo.em < INEXISTENTE_VALE_MS) return { ok: false, motivo: 'canal-inexistente' };
    }
    if (conferindo) return conferindo;
    if (conferenciaFalhou?.canalId === id && agora() - conferenciaFalhou.em < CONFERENCIA_ESPERA_MS) return { ok: false, motivo: 'canal-nao-conferido' };
    if (typeof conferirCanal !== 'function') return { ok: false, motivo: 'canal-nao-conferido' };
    conferindo = (async () => {
      let r;
      try { r = await conferirCanal({ canalId: id }); } catch { r = null; }
      if (r?.ok !== true) {
        conferenciaFalhou = { canalId: id, em: agora() };
        auditarCanal('sem-resposta');
        return { ok: false, motivo: 'canal-nao-conferido' };
      }
      conferenciaFalhou = null;
      // o YouTube tem de devolver EXATAMENTE este ID (o identificador imutável); qualquer outra coisa conta como "não existe"
      if (r.existe === true && r.canalId === id) {
        const titulo = limparTitulo(r.titulo);
        if (!gravarConferencia({ canalId: id, existe: true, titulo, em: agora() })) { conferenciaFalhou = { canalId: id, em: agora() }; return { ok: false, motivo: 'canal-nao-conferido' }; }
        auditarCanal('existe');
        void avisarDono(`Conferi no YouTube o canal da entrada automática na sua live: ${titulo ? `"${titulo}"` : 'achei o canal'}. Se não for o seu, desligue "Entrar sozinha na minha live" no painel.`, `live-dono-canal:${videoCurto(id)}`);
        try { await aoConferir?.(); } catch { /* a lista vai ao avisador na próxima rodada */ }
        return { ok: true, novo: true };
      }
      gravarConferencia({ canalId: id, existe: false, em: agora() });
      auditarCanal('nao-existe');
      void avisarDono('Não achei no YouTube um canal com o ID que está em "ID do canal do dono no YouTube". Não vou entrar sozinha em live nenhuma até ele ser corrigido.', `live-dono-canal-inexistente:${videoCurto(id)}`);
      return { ok: false, motivo: 'canal-inexistente' };
    })();
    try { return await conferindo; } finally { conferindo = null; }
  }

  /** O "não consegui entrar sozinha", uma vez por live; os motivos que passam sozinhos só avisam quando as tentativas acabam. */
  function avisarFalha(videoId, motivo, desistiu) {
    if (MOTIVOS_SEM_AVISO.has(motivo) || falhasAvisadas.has(videoId)) return;
    if (MOTIVOS_QUE_TENTAM_DE_NOVO.has(motivo) && !desistiu) return;
    falhasAvisadas.add(videoId);
    if (falhasAvisadas.size > 50) falhasAvisadas.delete(falhasAvisadas.values().next().value);
    void avisarDono(`Sua live começou, mas não entrei sozinha: ${TEXTOS_DA_FALHA[motivo] ?? 'algo deu errado'}.${motivo === 'ja-esta-numa-live' ? '' : ' Se quiser, mande "entra na live <link>".'}`, `live-dono-falha:${videoCurto(videoId)}`);
  }

  /** Tenta entrar na live `videoId` do canal do dono. Nunca lança. @returns {Promise<{ ok: boolean, motivo?: string }>} */
  async function tentar(videoId, origem) {
    if (!entradaDoDonoLigada(env)) return { ok: false, motivo: 'desligado' };
    if (!RE_VIDEO.test(String(videoId ?? ''))) return { ok: false, motivo: 'formato' };
    if (emAndamento.has(videoId)) return { ok: false, motivo: 'em-andamento' };
    const canal = await garantirCanal();
    if (!canal.ok) {
      auditar(videoId, { origem, resultado: canal.motivo });
      if (canal.motivo === 'canal-nao-conferido') { const feitas = (pendentes.get(videoId) ?? 0) + 1; if (feitas < TENTATIVAS_DA_ENTRADA) pendentes.set(videoId, feitas); else pendentes.delete(videoId); }
      return { ok: false, motivo: canal.motivo };
    }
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
    let desistiu = false;
    if (MOTIVOS_QUE_TENTAM_DE_NOVO.has(motivo)) {
      const feitas = (pendentes.get(videoId) ?? 0) + 1;
      if (feitas < TENTATIVAS_DA_ENTRADA) pendentes.set(videoId, feitas); else { pendentes.delete(videoId); desistiu = true; }
    } else pendentes.delete(videoId);
    avisarFalha(videoId, motivo, desistiu);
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
        // o canal é conferido no YouTube antes de tudo; sem ele, nem a conferência da live nem as novas tentativas (a próxima rodada tenta de novo)
        const canal = await garantirCanal();
        if (!canal.ok) return;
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
    /** Confere o canal da chave no YouTube, se ainda não foi conferido (para a subida e os testes). Nunca lança. */
    garantirCanal,
    /** Só números e palavras fixas. */
    retrato: () => ({ ligada: entradaDoDonoLigada(env), canalConferido: canalDoDonoConferido(env) !== null, pendentes: pendentes.size, conferidoNaSubida }),
  };
  void logger;
  return api;
}
