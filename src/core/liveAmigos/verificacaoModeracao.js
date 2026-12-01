// A VERIFICAÇÃO DE MODERAÇÃO da entrada automática (docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA3.md §13, passo 4). SEM PROCESSAR NADA.
//
// Quando o avisador vê a live de um canal do registro, a Yui abre o chat SÓ PARA LER e confere, nas mensagens da PRÓPRIA conta dela, a marca de moderadora (`authorDetails.isChatModerator`).
// NESTE MODO ELA: NÃO manda nada à Groq, NÃO roda a IA, NÃO escreve no chat e NÃO guarda conteúdo. Cada mensagem é olhada na hora (só o autor e as marcas) e descartada: nenhuma lista, nenhum buffer, nenhum texto
// em memória, log, auditoria ou disco. O que sobra é um punhado de números (mensagens próprias vistas, com e sem a marca) e o último status no registro (`sim`, `nao` ou `desconhecido`).
//
// Regras (a decisão do Braga e o parecer da Liz, 30/11/2026):
//  - confirmada a marca: a sessão fica "confirmada" (com `ligado`, também "liberada" para o passo seguinte, E3.5, que ainda NÃO existe: aqui só registra e continua só verificando);
//  - ausente, desconhecida ou inconclusiva até o prazo (YUI_LIVE_ENTRADA_AUTO_PRAZO_MS, padrão 10 min): sai em silêncio;
//  - a verificação se repete a cada RECONEXÃO (o leitor foi refeito depois de um erro: a confirmação cai e o histórico é lido de novo) e a cada TROCA DE SESSÃO (outra live, outro chat). A rotação normal da conexão
//    do fluxo (cerca de 10 s, com o mesmo token) NÃO é reconexão;
//  - perdeu a marca (mensagem própria SEM a marca depois de confirmada, ou 403 de permissão): para na hora, cancela o que estiver pendente (a leitura em andamento é descartada sem olhar), encerra a sessão, marca no
//    registro e NÃO volta sozinha naquela live;
//  - fim da live, limite de 4 h, canal revogado, chave desligada ou "sai da live do canal ...": sai;
//  - a cota passa pelo orçamento (E3.1): reserva 5 unidades antes de cada leitura que pode abrir conexão; sem saldo, sai em silêncio.
// Tudo é INJETÁVEL (leitor, relógio, agenda, orçamento, registro, auditoria): os testes usam dublês, sem rede.
import { audit as auditPadrao } from '../audit.js';
import { ROLES } from '../permissions.js';
import { modoDaEntradaAuto, prazoDaVerificacaoMs } from './modo.js';

export const LIMITE_DA_LIVE_MS = 4 * 3_600_000;
export const PAUSA_VERIFICANDO_MS = 10_000;
export const PAUSA_CONFIRMADA_MS = 20_000;
export const CUSTO_DA_LEITURA = 5; // uma conexão do fluxo (a cota cobra 5 por conexão aberta)
export const FALHAS_SEGUIDAS_MAX = 3;
const BLOQUEADAS_MAX = 200;

/** A marca de moderadora numa `authorDetails`. `aceitaDono`: só para a live do dono (isChatOwner); nas lives de amigos vale só isChatModerator. */
export const marcaDeModeradora = (autor, { aceitaDono = false } = {}) => autor?.isChatModerator === true || (aceitaDono === true && autor?.isChatOwner === true);

/**
 * @param {{
 *   registro: () => { valido: Function, marcarModeracao: Function },
 *   criarLeitor: (p: { chatId: string, pausaMs: () => number }) => Promise<{ lerMensagens: Function, fechar: Function }> | { lerMensagens: Function, fechar: Function },
 *   minhaConta: () => string | null | Promise<string | null>,
 *   orcamento?: { reservar: Function, confirmar: Function, liberar: Function, liberarDoCodigo: Function } | null,
 *   modo?: () => string, prazoMs?: () => number, agora?: () => number,
 *   agendar?: (fn: Function, ms: number) => any, cancelar?: (t: any) => void,
 *   auditFn?: Function, logger?: object, limiteMs?: number, pausaVerificandoMs?: number, pausaConfirmadaMs?: number,
 * }} o
 */
export function criarVerificadorDeModeracao({
  registro, criarLeitor, minhaConta, orcamento = null, criarResponder = null, modo =() => modoDaEntradaAuto(process.env), prazoMs = () => prazoDaVerificacaoMs(process.env), agora = Date.now,
  agendar = (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; }, cancelar = clearTimeout,
  auditFn = auditPadrao, logger = console, limiteMs = LIMITE_DA_LIVE_MS, pausaVerificandoMs = PAUSA_VERIFICANDO_MS, pausaConfirmadaMs = PAUSA_CONFIRMADA_MS,
} = {}) {
  if (typeof registro !== 'function' || typeof criarLeitor !== 'function' || typeof minhaConta !== 'function') throw new TypeError('criarVerificadorDeModeracao: informe registro, criarLeitor e minhaConta');
  const audit = auditFn;
  const sessoes = new Map(); // codigo -> sessão (SÓ números e IDs públicos; nenhum texto de chat)
  const bloqueadas = new Map(); // codigo -> Set(videoId): lives onde NÃO volta (perdeu a marca, o dono mandou sair, prazo vencido)
  let contadorDeGeracao = 0;

  // A auditoria leva só o código do canal e números (nunca o ID do canal, o ID do vídeo, o ID do chat nem texto).
  const auditar = (codigo, campos) => {
    try { audit('live_amigos.moderacao_fim', { role: ROLES.OWNER, platform: 'api', channelKind: 'dm' }, { canal: codigo, ...campos }); } catch { /* a auditoria nunca derruba a verificação */ }
  };
  const bloquear = (codigo, videoId) => {
    if (bloqueadas.size > BLOQUEADAS_MAX) bloqueadas.clear();
    if (!bloqueadas.has(codigo)) bloqueadas.set(codigo, new Set());
    bloqueadas.get(codigo).add(videoId);
  };
  const fecharLeitor = (s) => { const l = s.leitor; s.leitor = null; try { l?.fechar?.(); } catch { /* já fechado */ } };
  const marcar = (s, status) => { try { registro().marcarModeracao(s.codigo, status); } catch { /* o registro tenta de novo na próxima conclusão */ } };

  /** Fim da sessão (qualquer motivo): cancela o que está pendente, fecha o leitor, devolve a reserva de cota e audita só números. Idempotente. */
  function encerrar(s, motivo, { bloqueia = false } = {}) {
    if (s.encerrada) return;
    s.encerrada = true;
    s.geracao = -1; // uma leitura em andamento que voltar depois disto é DESCARTADA sem olhar
    if (s.timer !== null) { try { cancelar(s.timer); } catch { /* */ } s.timer = null; }
    fecharLeitor(s);
    try { s.resp?.parar?.(motivo); } catch { /* */ }
    s.resp = null;
    try { orcamento?.liberarDoCodigo?.(s.codigo); } catch { /* */ }
    if (sessoes.get(s.codigo) === s) sessoes.delete(s.codigo);
    if (bloqueia) bloquear(s.codigo, s.videoId);
    auditar(s.codigo, { motivo, segundos: Math.max(0, Math.round((agora() - s.inicioMs) / 1000)), conexoes: s.conexoes, reconexoes: s.reconexoes, proprias: s.proprias, comMarca: s.comMarca, semMarca: s.semMarca, confirmada: s.confirmada === true });
  }

  /** A marca de moderadora apareceu na mensagem da própria conta. */
  function confirmar(s) {
    if (s.confirmada) return;
    s.confirmada = true;
    s.estado = 'confirmada';
    if (s.statusNoRegistro !== 'sim') { s.statusNoRegistro = 'sim'; marcar(s, 'sim'); }
  }

  /** Perdeu a marca (mensagem própria sem ela depois de confirmada) ou levou 403: para na hora e não volta naquela live. */
  function perder(s, motivo) {
    if (s.encerrada) return;
    s.estado = 'perdida';
    s.statusNoRegistro = 'nao';
    marcar(s, 'nao');
    encerrar(s, motivo, { bloqueia: true });
  }

  /** O que a Yui viu até o prazo: nada próprio = desconhecido; só mensagem própria sem a marca = não. */
  const statusInconclusivo = (s) => (s.semMarca > 0 && s.comMarca === 0 ? 'nao' : 'desconhecido');

  /** Olha UMA mensagem e a descarta: só o autor e as marcas. Nada do texto é lido. */
  function olhar(s, mensagem, minha) {
    const autor = mensagem?.authorDetails;
    const proprio = Boolean(minha) && (autor?.channelId === minha || mensagem?.snippet?.authorChannelId === minha);
    if (!proprio) return;
    s.proprias += 1;
    if (marcaDeModeradora(autor)) {
      s.comMarca += 1;
      confirmar(s);
    } else {
      s.semMarca += 1;
      if (s.confirmada) perder(s, 'sem-marca');
    }
  }

  /** O leitor foi refeito (ou a sessão trocou): a confirmação cai e vale de novo o prazo; o histórico do chat é lido outra vez. */
  function reverificar(s) {
    fecharLeitor(s);
    try { s.resp?.pausar?.(); } catch { /* */ } // nada novo sai até a marca ser confirmada de novo
    s.pageToken = null;
    s.reconexoes += 1;
    s.confirmada = false;
    s.statusNoRegistro = null;
    s.estado = 'verificando';
    s.prazoAte = agora() + prazoMs();
  }

  const agendarTick = (s, ms) => {
    if (s.encerrada) return;
    s.timer = agendar(() => { s.timer = null; return tick(s); }, Math.max(0, ms));
  };

  async function tick(s) {
    if (s.encerrada) return;
    const g = s.geracao;
    const vivo = () => !s.encerrada && s.geracao === g;
    // 1. As condições de continuar (todas conferidas a cada rodada, antes de qualquer leitura)
    if (modo() === 'off') return encerrar(s, 'chave-desligada');
    let valido;
    try { valido = registro().valido(s.codigo); } catch { valido = null; }
    if (!valido || valido.canalId !== s.canalId) return encerrar(s, 'canal-sem-valer', { bloqueia: true });
    if (agora() - s.inicioMs >= limiteMs) return encerrar(s, 'limite-4h');
    if (!s.confirmada && agora() >= s.prazoAte) {
      marcar(s, statusInconclusivo(s));
      return encerrar(s, 'prazo', { bloqueia: true });
    }
    // 2. A cota: reserva atômica antes da leitura (sem saldo, sai em silêncio)
    let reserva = null;
    if (orcamento) {
      reserva = orcamento.reservar(s.codigo, CUSTO_DA_LEITURA);
      if (!reserva.ok) return encerrar(s, `sem-cota:${reserva.motivo}`, { bloqueia: true });
    }
    const soltar = (gastou) => { if (!reserva?.ok) return; if (gastou) orcamento.confirmar(reserva.id, CUSTO_DA_LEITURA); else orcamento.liberar(reserva.id); reserva = null; };
    // 3. O leitor (um por sessão; refeito na reconexão)
    let minha = null;
    try { minha = await minhaConta(); } catch { minha = null; }
    if (!vivo()) { soltar(false); return; }
    if (!minha) { soltar(false); return encerrar(s, 'sem-credencial', { bloqueia: true }); }
    if (!s.leitor) {
      try { s.leitor = await criarLeitor({ chatId: s.chatId, pausaMs: () => (s.confirmada ? pausaConfirmadaMs : pausaVerificandoMs) }); } catch { s.leitor = null; }
      if (!vivo()) { try { s.leitor?.fechar?.(); } catch { /* */ } s.leitor = null; soltar(false); return; }
      if (!s.leitor) { soltar(false); return encerrar(s, 'leitor-indisponivel', { bloqueia: true }); }
    }
    // 4. A leitura
    let r;
    try {
      r = await s.leitor.lerMensagens({ liveChatId: s.chatId, pageToken: s.pageToken, podeAbrir: true });
    } catch (e) {
      soltar(e?.novaConexao === true);
      if (!vivo()) return; // cancelada no meio (perdeu a marca, revogada, o dono mandou sair): nada a olhar
      const codigo = String(e?.code ?? '');
      if (codigo === 'SEM_PERMISSAO') { // 403: o YouTube recusou o acesso ao chat
        if (s.confirmada) return perder(s, '403-depois-de-confirmada');
        marcar(s, 'desconhecido');
        return encerrar(s, '403', { bloqueia: true });
      }
      if (['LIVE_ACABOU', 'CHAT_NAO_ENCONTRADO', 'CHAT_DESLIGADO'].includes(codigo)) return encerrar(s, 'live-acabou');
      if (['NAO_AUTENTICADO', 'SEM_CREDENCIAL', 'COTA_ESGOTADA'].includes(codigo)) return encerrar(s, codigo === 'COTA_ESGOTADA' ? 'cota-esgotada' : 'sem-credencial', { bloqueia: true });
      // qualquer outra falha (rede, fluxo indisponível, limite de taxa): reconexão, a verificação recomeça
      s.falhas += 1;
      if (s.falhas > FALHAS_SEGUIDAS_MAX) return encerrar(s, 'falhas-seguidas', { bloqueia: true });
      reverificar(s);
      return agendarTick(s, pausaVerificandoMs * s.falhas);
    }
    soltar(r?.novaConexao === true);
    if (!vivo()) return; // a sessão acabou durante a leitura: as mensagens que chegaram são descartadas SEM olhar
    s.falhas = 0;
    if (r?.novaConexao === true) s.conexoes += 1;
    if (typeof r?.proximaPagina === 'string' && r.proximaPagina) s.pageToken = r.proximaPagina;
    for (const m of Array.isArray(r?.mensagens) ? r.mensagens : []) {
      olhar(s, m, minha);
      if (s.encerrada) return; // perdeu a marca: o resto do lote é descartado sem olhar
    }
    // E3.5 (só com `ligado`): confirmada a marca, a sessão ganha um respondedor. O lote em que a confirmação apareceu (e o histórico) NUNCA é respondido; só os lotes seguintes.
    if (typeof criarResponder === 'function') {
      try {
        if (s.confirmada && modo() === 'ligado') {
          if (!s.resp) {
            s.resp = criarResponder({
              codigo: s.codigo, canalId: s.canalId, videoId: s.videoId, chatId: s.chatId, minhaConta: minha,
              perfil: valido.perfil ?? null, responsavel: valido.responsavel ?? '',
              portao: () => !s.encerrada && s.confirmada === true && modo() === 'ligado' && Boolean(registro().valido(s.codigo)),
              perder: (motivo) => perder(s, motivo), sair: (motivo) => encerrar(s, motivo, { bloqueia: true }),
            }) ?? null;
            void s.resp?.iniciar?.();
          } else if (!s.resp.ativo) s.resp.retomar();
          else s.resp.mensagens(Array.isArray(r?.mensagens) ? r.mensagens : []);
        } else if (s.resp?.ativo) s.resp.pausar();
      } catch { try { s.resp?.pausar?.(); } catch { /* */ } }
    }
    const espera = s.resp?.ativo ? 1000 : s.confirmada ? pausaConfirmadaMs : pausaVerificandoMs;
    return agendarTick(s, Math.max(Number.isFinite(r?.intervaloMs) ? r.intervaloMs : 0, espera));
  }

  function iniciar({ codigo, canalId, videoId, chatId }) {
    contadorDeGeracao += 1;
    const t = agora();
    const s = {
      codigo, canalId, videoId, chatId, inicioMs: t, prazoAte: t + prazoMs(), estado: 'verificando', confirmada: false, statusNoRegistro: null, geracao: contadorDeGeracao,
      leitor: null, pageToken: null, timer: null, encerrada: false, falhas: 0, conexoes: 0, reconexoes: 0, proprias: 0, comMarca: 0, semMarca: 0,
    };
    sessoes.set(codigo, s);
    agendarTick(s, 0);
    return s;
  }

  const api = {
    /**
     * O avisador viu a live de um canal do registro (`live_started`) ou ela acabou (`live_ended`). Com a chave desligada não faz nada.
     * @param {{ tipo: string, canal: { codigo: string, canalId: string }, videoId: string, chatId: string|null }} ev
     */
    liveEvento(ev) {
      if (modo() === 'off') return { ok: false, motivo: 'desligado' };
      const codigo = ev?.canal?.codigo;
      if (!codigo) return { ok: false, motivo: 'formato' };
      const atual = sessoes.get(codigo);
      if (ev.tipo === 'live_ended') {
        if (atual && atual.videoId === ev.videoId) encerrar(atual, 'live-acabou');
        bloqueadas.get(codigo)?.delete(ev.videoId);
        return { ok: true };
      }
      if (ev.tipo !== 'live_started' || !ev.chatId) return { ok: false, motivo: 'formato' };
      if (bloqueadas.get(codigo)?.has(ev.videoId)) return { ok: false, motivo: 'bloqueada' }; // perdeu a marca (ou o dono mandou sair) nesta live: não volta sozinha
      if (atual) {
        if (atual.videoId === ev.videoId && atual.chatId === ev.chatId) return { ok: true, igual: true };
        encerrar(atual, 'troca-de-sessao'); // outra live ou outro chat: a verificação recomeça do zero
      }
      iniciar({ codigo, canalId: ev.canal.canalId, videoId: ev.videoId, chatId: ev.chatId });
      return { ok: true };
    },
    /** "Sai da live do canal ...": encerra a verificação (de um canal, ou de todas com `alvo` nulo) e não volta naquela live. @returns {number} quantas sessões encerrou */
    sair(alvo = null) {
      let n = 0;
      for (const s of [...sessoes.values()]) {
        if (alvo && !((alvo.codigo && s.codigo === alvo.codigo) || (alvo.canalId && s.canalId === alvo.canalId))) continue;
        encerrar(s, 'dono-mandou-sair', { bloqueia: true });
        n += 1;
      }
      return n;
    },
    /** O registro mudou (revogado, apagado, perfil): quem deixou de valer sai AGORA, sem esperar a próxima rodada. */
    revalidar() {
      for (const s of [...sessoes.values()]) {
        let valido = null;
        try { valido = registro().valido(s.codigo); } catch { /* ilegível = não vale */ }
        if (!valido || valido.canalId !== s.canalId) encerrar(s, 'canal-sem-valer', { bloqueia: true });
      }
    },
    /** Desligamento do processo: nada fica aberto. */
    parar() { for (const s of [...sessoes.values()]) encerrar(s, 'desligamento'); },
    /** Só números e o código do canal. `liberada`: a sessão está confirmada E a chave está em `ligado` (o passo de responder, E3.5, ainda não existe). */
    sessoes() {
      return [...sessoes.values()].map((s) => ({
        codigo: s.codigo, estado: s.estado, confirmada: s.confirmada, liberada: s.confirmada && modo() === 'ligado', desdeMs: s.inicioMs, prazoAteMs: s.prazoAte,
        conexoes: s.conexoes, reconexoes: s.reconexoes, proprias: s.proprias, comMarca: s.comMarca, semMarca: s.semMarca,
      }));
    },
    estadoDe(codigo) { return api.sessoes().find((x) => x.codigo === codigo) ?? null; },
    /** As lives onde a Yui não volta sozinha (só o código e quantas). */
    bloqueadas: () => [...bloqueadas.entries()].map(([codigo, v]) => ({ codigo, lives: v.size })),
  };
  return api;
}
