// Yui Desktop: o ESTADO AO VIVO do cérebro (chave YUI_DESKTOP_ESTADO_VIVO, nasce "off"): um indicador leve de "o que a Yui está fazendo agora".
//
// O que SAI do servidor é só isto: um enum FECHADO (`estado`) e um rótulo curto FIXO (`detalhe`), escolhido por este código numa tabela. Nunca texto do modelo, texto do dono,
// caminho, URL, argumento de ferramenta nem id: o `detalhe` só pode ser uma das frases de DETALHES (uma ferramenta desconhecida cai na frase genérica, o nome dela nunca é repetido).
//
// Peças (sem dependência além do Node; nada de Discord):
//  - criarEstadoVivo(): o rastreador. Cada atividade (`iniciar`) vale até o `encerrar` ou até o TTL (nunca fica "presa"); quando várias estão ativas, a de maior prioridade vence;
//    quem assina (`assinar`) é avisado só quando o estado/detalhe efetivo muda, juntando rajadas (~150 ms) para não piscar. Desligado, `iniciar` não rastreia nada.
//  - comEstado(): envolve uma função async com iniciar/encerrar (try/finally) e nunca lança por conta própria.
//  - criarFluxoDeEstado(): o servidor SSE de GET /v1/desktop/estado (estado atual na hora, a cada mudança, batida a cada 15 s, no máximo 4 fluxos, 30 min de vida).
// O processo do cérebro usa um rastreador só (estadoVivoDoProcesso); o bot do Discord e a call são outros processos e ficam de fora.

export const ESTADOS = Object.freeze(['idle', 'listening', 'thinking', 'searching', 'tool_running', 'waiting_dm', 'speaking']);

/** Quem vence quando há mais de uma atividade ao mesmo tempo (a primeira da lista). `idle` é a ausência de atividade. */
export const PRIORIDADE = Object.freeze(['waiting_dm', 'tool_running', 'searching', 'speaking', 'listening', 'thinking']);

/** Quanto tempo uma atividade vale sem o fim chegar (um fim perdido nunca prende o indicador). Aprovação na DM: 15 min (o pedido vale 10). */
export const TTL_PADRAO_MS = Object.freeze({
  listening: 5 * 60_000, thinking: 5 * 60_000, searching: 5 * 60_000, speaking: 5 * 60_000, tool_running: 5 * 60_000, waiting_dm: 15 * 60_000,
});
export const COALESCER_MS = 150;
export const MAX_ATIVIDADES = 64;

/**
 * As ÚNICAS frases que saem em `detalhe` (até 40 caracteres, em português). A chave é o estado (frase genérica) ou o NOME de uma ferramenta do servidor.
 * O que o modelo ou o dono escrevem nunca entra aqui: o código escolhe a chave, a tabela dá a frase.
 */
export const DETALHES = Object.freeze({
  // genéricas, por estado
  listening: 'Transcrevendo o áudio',
  thinking: 'Pensando na resposta',
  searching: 'Pesquisando na web',
  tool_running: 'Usando uma ferramenta',
  waiting_dm: 'Aguardando aprovação na DM',
  speaking: 'Gerando a voz',
  // por ferramenta do servidor (ferramentasServidor.js; o nome vem do modelo, mas só serve de CHAVE de busca nesta tabela)
  yui_agenda_ler: 'Lendo a agenda',
  yui_tarefas_ler: 'Lendo as tarefas',
  yui_listas_ler: 'Lendo as listas',
  yui_pesquisa_web: 'Pesquisando na web',
  yui_bds_buscar: 'Procurando na biblioteca',
  yui_bds_listar: 'Listando a biblioteca',
  yui_bds_recentes: 'Vendo as novidades da biblioteca',
  yui_bds_status: 'Vendo o status da biblioteca',
  yui_lembretes_listar: 'Lendo os lembretes',
  yui_lembretes_criar: 'Criando um lembrete',
  yui_lembretes_adiar: 'Adiando um lembrete',
  yui_lembretes_apagar: 'Apagando um lembrete',
  yui_memoria_buscar: 'Consultando a memória',
  yui_letra_buscar: 'Buscando uma letra',
  yui_imagem_gerar: 'Gerando uma imagem',
  yui_google_agenda_criar: 'Criando na agenda',
  yui_google_tarefas_criar: 'Criando uma tarefa',
  yui_google_tarefas_concluir: 'Concluindo uma tarefa',
  yui_lab_listar: 'Listando os projetos',
  yui_lab_ler: 'Lendo um projeto',
  yui_lab_buscar: 'Buscando num projeto',
  yui_lab_editar: 'Editando a cópia de um projeto',
  yui_lab_proposta: 'Escrevendo uma proposta',
  yui_lab_anotar: 'Anotando uma ideia',
  yui_lab_github_issues: 'Lendo issues do GitHub',
  yui_lab_github_prs: 'Lendo PRs do GitHub',
  yui_lab_github_pr: 'Lendo um PR do GitHub',
});

/** Que estado uma ferramenta do servidor mostra: a pesquisa na web é `searching`; as demais, `tool_running`. Só pelo NOME, numa tabela fixa. */
export const tipoDaFerramenta = (nome) => (nome === 'yui_pesquisa_web' ? 'searching' : 'tool_running');

/** A frase fixa para (tipo, chave). Chave fora da tabela (ou que não é texto) = a frase genérica do tipo. Nunca devolve nada além de um valor de DETALHES (ou null no idle). */
export function detalheDe(tipo, chave) {
  if (typeof chave === 'string' && chave.length <= 64 && Object.hasOwn(DETALHES, chave)) return DETALHES[chave];
  return Object.hasOwn(DETALHES, tipo) ? DETALHES[tipo] : null;
}

/** A chave está ligada? Valores fechados: "ativo" liga; qualquer outra coisa (inclusive vazio, "on", "true") = desligada. Lida a cada uso. */
export const estadoVivoLigado = (env = process.env) => String(env?.YUI_DESKTOP_ESTADO_VIVO ?? '').trim().toLowerCase() === 'ativo';

const SEM_FIM = () => {};

/**
 * O rastreador. `ligado()` é lido a cada `iniciar` e a cada leitura: desligado, nada é rastreado e o estado é sempre `idle`.
 * @param {{ now?: () => number, ligado?: () => boolean, ttlMs?: object, coalescerMs?: number, setTimer?: Function, clearTimer?: Function }} [o]
 */
export function criarEstadoVivo({ now = Date.now, ligado = () => true, ttlMs = {}, coalescerMs = COALESCER_MS, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const ttls = { ...TTL_PADRAO_MS, ...ttlMs };
  const ativas = new Map(); // id -> { tipo, detalhe, expira, timer }
  const assinantes = new Set();
  let proximoId = 1;
  let pendente = null; // o timer de juntar rajadas
  let publicado = { estado: 'idle', detalhe: null, desde: new Date(now()).toISOString(), seq: 0 };

  const sinalizar = (t) => { try { t?.unref?.(); } catch { /* só higiene do processo */ } return t; };

  /** O estado efetivo agora (tira as vencidas). */
  function calcular() {
    const agora = now();
    for (const [id, a] of ativas) if (agora >= a.expira) soltar(id);
    if (!ligado() || !ativas.size) return { estado: 'idle', detalhe: null };
    for (const tipo of PRIORIDADE) {
      let achada = null;
      for (const a of ativas.values()) if (a.tipo === tipo) achada = a; // entre iguais, a mais recente
      if (achada) return { estado: tipo, detalhe: achada.detalhe };
    }
    return { estado: 'idle', detalhe: null };
  }
  function soltar(id) {
    const a = ativas.get(id);
    if (!a) return false;
    ativas.delete(id);
    if (a.timer) { try { clearTimer(a.timer); } catch { /* */ } }
    return true;
  }
  /** Publica o estado efetivo se ele mudou (estado ou detalhe) e avisa quem assina. */
  function publicar() {
    const novo = calcular();
    if (novo.estado === publicado.estado && novo.detalhe === publicado.detalhe) return false;
    publicado = { estado: novo.estado, detalhe: novo.detalhe, desde: new Date(now()).toISOString(), seq: publicado.seq + 1 };
    const copia = { ...publicado };
    for (const fn of [...assinantes]) { try { fn(copia); } catch { /* um assinante com defeito nunca atrapalha os outros */ } }
    return true;
  }
  function agendar() {
    if (pendente || !assinantes.size) return;
    pendente = sinalizar(setTimer(() => { pendente = null; publicar(); }, coalescerMs));
  }

  function iniciar(tipo, { detalheChave = null, ttlMs: ttlDaAtividade = null } = {}) {
    try {
      if (!ligado() || !PRIORIDADE.includes(tipo)) return SEM_FIM;
      if (ativas.size >= MAX_ATIVIDADES) soltar(ativas.keys().next().value); // teto: um vazamento nunca cresce sem limite
      const id = proximoId++;
      const ttl = Number.isFinite(ttlDaAtividade) && ttlDaAtividade > 0 ? ttlDaAtividade : ttls[tipo];
      const a = { tipo, detalhe: detalheDe(tipo, detalheChave), expira: now() + ttl, timer: null };
      a.timer = sinalizar(setTimer(() => { if (soltar(id)) agendar(); }, ttl));
      ativas.set(id, a);
      agendar();
      let fim = false;
      return () => { if (fim) return; fim = true; try { if (soltar(id)) agendar(); } catch { /* */ } };
    } catch { return SEM_FIM; }
  }

  return {
    iniciar,
    /** O estado de agora: { estado, detalhe, desde, seq }. */
    atual() { if (pendente === null) publicar(); return { ...publicado }; },
    /** `fn(estado)` a cada mudança efetiva; devolve o cancelamento. */
    assinar(fn) {
      if (typeof fn !== 'function') return SEM_FIM;
      assinantes.add(fn);
      return () => { assinantes.delete(fn); if (!assinantes.size && pendente) { try { clearTimer(pendente); } catch { /* */ } pendente = null; } };
    },
    assinantes: () => assinantes.size,
    ativas: () => ativas.size,
    /** Solta tudo e para os timers (testes e encerramento). */
    parar() {
      for (const id of [...ativas.keys()]) soltar(id);
      if (pendente) { try { clearTimer(pendente); } catch { /* */ } pendente = null; }
      assinantes.clear();
    },
  };
}

/**
 * Roda `fn` marcando a atividade `tipo` enquanto ela durar (try/finally). Sem rastreador, ou com ele falhando, só roda `fn`. Nunca lança por conta própria: o que `fn` lançar segue.
 */
export async function comEstado(rastreador, tipo, detalheChave, fn) {
  let fim = SEM_FIM;
  try { fim = rastreador?.iniciar?.(tipo, { detalheChave }) ?? SEM_FIM; } catch { fim = SEM_FIM; }
  try { return await fn(); } finally { try { fim(); } catch { /* */ } }
}

let doProcesso = null;
/** O rastreador único do processo do cérebro; liga e desliga pela chave YUI_DESKTOP_ESTADO_VIVO, lida a cada uso. */
export function estadoVivoDoProcesso() {
  doProcesso ??= criarEstadoVivo({ ligado: () => estadoVivoLigado(process.env) });
  return doProcesso;
}
export function resetEstadoVivoDoProcessoParaTestes() { doProcesso?.parar(); doProcesso = null; fluxoDoProcessoUnico = null; }

// ───────────────────────── o fluxo SSE ─────────────────────────

export const PING_MS = 15_000;
export const VIDA_DO_FLUXO_MS = 30 * 60_000;
export const MAX_FLUXOS = 4;
const CABECALHOS_SSE = Object.freeze({
  'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Accel-Buffering': 'no', Connection: 'keep-alive',
});
const MAX_FILA_DE_ESCRITA = 64 * 1024; // um cliente que não lê não enche a memória: passou disso, o fluxo fecha
const MOTIVOS_DO_FIM = Object.freeze(['tempo', 'desligado']);

/** O que sai por evento `estado`: só estes quatro campos, o estado sempre do enum fechado (qualquer outra coisa vira idle sem detalhe). */
export function cargaDoEstado(s) {
  const ok = ESTADOS.includes(s?.estado);
  return { estado: ok ? s.estado : 'idle', detalhe: ok && typeof s.detalhe === 'string' && s.detalhe.length <= 40 ? s.detalhe : null, desde: String(s?.desde ?? ''), seq: Number(s?.seq) || 0 };
}

/**
 * O servidor do fluxo de eventos. `abrir(req, res, { ligado })` devolve { ok: true } (a resposta SSE já começou) ou { ok: false, motivo: 'cheio' } (a rota responde 429).
 * Tudo que é tempo vem de fora (agora, setIntervalo, setTimer...) para os testes não esperarem de verdade.
 */
export function criarFluxoDeEstado({
  rastreador = null, agora = () => new Date(), setIntervalo = setInterval, clearIntervalo = clearInterval, setTimer = setTimeout, clearTimer = clearTimeout,
  pingMs = PING_MS, vidaMs = VIDA_DO_FLUXO_MS, maxFluxos = MAX_FLUXOS,
} = {}) {
  const abertos = new Set();
  const dono = () => rastreador ?? estadoVivoDoProcesso();

  function abrir(req, res, { ligado = () => true } = {}) {
    if (abertos.size >= maxFluxos) return { ok: false, motivo: 'cheio' };
    // a conexão longa não pode ser cortada por prazo de socket nem juntar pacotes
    try { req.socket?.setTimeout?.(0); req.socket?.setKeepAlive?.(true); req.socket?.setNoDelay?.(true); } catch { /* */ }
    res.writeHead(200, CABECALHOS_SSE);
    try { res.flushHeaders?.(); } catch { /* */ }

    let fechado = false;
    let cancelar = SEM_FIM;
    let batida = null;
    let vida = null;
    const fluxo = { fechar: (m) => fechar(m) };

    const escrever = (texto) => {
      if (fechado) return false;
      if (res.writableEnded || res.destroyed) { fechar(null); return false; }
      try { res.write(texto); } catch { fechar(null); return false; }
      if ((res.writableLength ?? 0) > MAX_FILA_DE_ESCRITA) { fechar(null); return false; }
      return true;
    };
    const evento = (nome, dados) => escrever(`event: ${nome}\ndata: ${JSON.stringify(dados)}\n\n`);
    function fechar(motivo) {
      if (fechado) return;
      if (motivo && MOTIVOS_DO_FIM.includes(motivo)) { try { res.write(`event: fim\ndata: ${JSON.stringify({ motivo })}\n\n`); } catch { /* */ } }
      fechado = true;
      try { cancelar(); } catch { /* */ }
      if (batida !== null) { try { clearIntervalo(batida); } catch { /* */ } batida = null; }
      if (vida !== null) { try { clearTimer(vida); } catch { /* */ } vida = null; }
      abertos.delete(fluxo);
      for (const [alvo, nome, fn] of ouvintes) { try { alvo.off?.(nome, fn); } catch { /* */ } }
      if (!res.writableEnded) { try { res.end(); } catch { /* */ } }
    }
    const ouvintes = [];
    const ouvir = (alvo, nome) => { if (!alvo?.on) return; const fn = () => fechar(null); alvo.on(nome, fn); ouvintes.push([alvo, nome, fn]); };
    for (const nome of ['close', 'aborted', 'error']) ouvir(req, nome);
    for (const nome of ['close', 'error']) ouvir(res, nome);

    abertos.add(fluxo);
    // o estado de agora, na hora (o cliente não espera a primeira mudança), e depois cada mudança
    evento('estado', cargaDoEstado(dono().atual()));
    if (!fechado) cancelar = dono().assinar((s) => { evento('estado', cargaDoEstado(s)); });
    if (fechado) { try { cancelar(); } catch { /* */ } return { ok: true }; }
    batida = setIntervalo(() => {
      let on = false;
      try { on = ligado() === true; } catch { on = false; }
      if (!on) return fechar('desligado');
      evento('ping', { agora: agora().toISOString() });
    }, pingMs);
    batida?.unref?.();
    vida = setTimer(() => fechar('tempo'), vidaMs);
    vida?.unref?.();
    return { ok: true };
  }

  return { abrir, abertos: () => abertos.size, fecharTodos: () => { for (const f of [...abertos]) f.fechar(null); } };
}

let fluxoDoProcessoUnico = null;
/** O servidor de fluxo do processo (sobre o rastreador do processo). */
export function fluxoDeEstadoDoProcesso() {
  fluxoDoProcessoUnico ??= criarFluxoDeEstado({});
  return fluxoDoProcessoUnico;
}
