// FASE E: o ORQUESTRADOR das tarefas persistentes (roda no processo do cérebro; um tique a cada 60 s).
//
//  - Fila: só tarefas "pronta" de objetivo ativo, com a hora chegada e sem dependência pendente; ordem pela prioridade do doc 02 §6
//    (3·urgência + 2·importância + desbloqueia_outros − penalidade_recurso), empate pela ordem de chegada. No máximo N executando (padrão 1).
//  - Cada passo vai SEMPRE pela fachada da B2 (Security.evaluate + Runtime.execute). A autorização herda o escopo aprovado no objetivo
//    (lista de ferramentas): ferramenta fora do escopo = bloqueio de permissão. Sem o dono por perto (é sempre o caso aqui: a tarefa roda no fundo),
//    só classes 1 e 2; classe 3 a 7 para e pede decisão (RF-07, P17 = C). Bloqueio de permissão NUNCA é contornado (nem tentado de novo).
//  - Impedimento (RF-09): diagnóstico (permissão, dado ausente, serviço fora, erro, limite de recurso, decisão do dono) e a alternativa permitida
//    (serviço fora/erro: tentar de novo mais tarde, até 3 vezes; recurso: pausar e retomar sozinha). Acompanhamento que se repete não morre porque
//    um serviço ficou fora: depois das 3 tentativas pula para a próxima rodada e avisa uma vez só, até voltar a funcionar.
//  - Recursos (doc 02 §7): RAM livre < 400 MB, CPU > 85% ou a cota diária de IA de fundo esgotada pausam as tarefas de fundo.
//  - Retomada após reinício: o que estava executando volta a "pronta" e continua do último passo verificado.
//  - Verificação (RF-12): o passo só conta como feito com resultado conferido; o registro (RF-14) fica nas evidências (resumo + hash, sem texto bruto).
//  - Entrega autônoma (YUI_TAREFAS_ENTREGA=ativo): depois de uma rodada verificada, o dono recebe o resultado por DM (montada por código, sem IA) só quando ele
//    é novo: primeira rodada ou hash diferente do último entregue. Só o hash fica no disco (evidência entrega.*); o texto vive na memória durante a rodada.
//  - Modo "observar": decide pela fachada em SOMBRA e registra o que faria; nenhum passo executa e nenhum estado muda.
import os from 'node:os';
import { ESTADOS as E, TERMINAIS, hashDoTexto } from './store.js';
import { limitesDeTarefas, modoTarefas } from './modo.js';

export const MAX_TENTATIVAS = 3;
export const ENTREGA_MAX_CARACTERES = 1500;
export const CHAVE_ACHADO = 'tarefa:achado';
export const CHAVE_IMPEDIMENTO = 'tarefa:impedimento';

/** YUI_TAREFAS_ENTREGA: off (padrão) | ativo. Só vale com YUI_TAREFAS=ativo. */
export const entregaAtiva = (env = process.env) => String(env.YUI_TAREFAS_ENTREGA ?? 'off').trim().toLowerCase() === 'ativo';

/** O texto da DM de novidade (por código): cabeçalho + resultado, cortado em ~1500 caracteres. */
export function textoDaEntrega(obj, resultado) {
  const titulo = String(obj.titulo ?? '').replace(/^acompanhar\s+/i, '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const corpo = String(resultado ?? '').trim();
  const cortado = corpo.length > ENTREGA_MAX_CARACTERES ? `${corpo.slice(0, ENTREGA_MAX_CARACTERES - 1).trimEnd()}…` : corpo;
  return `Objetivo ${obj.id}${titulo ? ` (${titulo})` : ''}: novidade\n${cortado}`;
}
export const ESPERA_RETENTATIVA_MS = 15 * 60_000;
const DIA_MS = 24 * 3_600_000;

/** Urgência pelo prazo (doc 02 §6): sem prazo 0; > 7 d 1; <= 7 d 2; <= 24 h (ou vencido) 3. */
export function urgencia(prazo, agora) {
  if (prazo === null || prazo === undefined || !Number.isFinite(Number(prazo))) return 0;
  const falta = Number(prazo) - agora;
  if (falta <= DIA_MS) return 3;
  if (falta <= 7 * DIA_MS) return 2;
  return 1;
}
const faixa = (n, min, max) => Math.max(min, Math.min(max, Number.isFinite(Number(n)) ? Number(n) : min));

/** Prioridade (doc 02 §6). */
export function prioridade({ prazo = null, importancia = 1, dependentes = 0, penalidade = 0 }, agora = Date.now()) {
  return 3 * urgencia(prazo, agora) + 2 * faixa(importancia ?? 1, 0, 3) + faixa(dependentes, 0, 3) - penalidade;
}

/** Medidor de recursos padrão: RAM livre (MB) e CPU (% de uso entre duas medidas). */
export function medidorPadrao() {
  let antes = null;
  const tempos = () => os.cpus().reduce((a, c) => { const t = Object.values(c.times).reduce((x, y) => x + y, 0); return { total: a.total + t, ocioso: a.ocioso + c.times.idle }; }, { total: 0, ocioso: 0 });
  return () => {
    const agora = tempos();
    let cpuPct = 0;
    if (antes) { const dt = agora.total - antes.total; cpuPct = dt > 0 ? Math.round(100 * (1 - (agora.ocioso - antes.ocioso) / dt)) : 0; }
    antes = agora;
    return { ramLivreMB: Math.round(os.freemem() / 1048576), cpuPct };
  };
}

/** Classificação de um impedimento a partir da resposta da fachada (RF-09). */
export function diagnosticar(res) {
  if (!res) return { tipo: 'erro', motivo: 'sem resposta da fachada' };
  if (res.decisao === 'deny') {
    if (/parâmetros inválidos/.test(String(res.motivo))) return { tipo: 'dado_ausente', motivo: String(res.motivo) };
    return { tipo: 'permissao', motivo: String(res.motivo ?? 'negado') };
  }
  if (res.decisao === 'confirm') return { tipo: 'decisao_do_dono', motivo: 'a ação exige a sua confirmação' };
  const codigo = String(res.resultado?.code ?? res.erro ?? '');
  if (/ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN|TIMEOUT|FORA|INDISPON|503|502/i.test(codigo) || /indispon|fora do ar|não consegui (ler|falar)/i.test(String(res.resultado?.motivo ?? ''))) {
    return { tipo: 'servico_fora', motivo: codigo || 'serviço fora' };
  }
  return { tipo: 'erro', motivo: codigo || 'erro na execução' };
}

/** Verificação do resultado (RF-12): executou, há resultado, e ele não diz que falhou. */
export function verificarResultado(res) {
  if (!res?.executou) return false;
  const r = res.resultado;
  if (r === null || r === undefined) return false;
  if (typeof r === 'object' && r.ok === false) return false;
  if (typeof r === 'string' && !r.trim()) return false;
  return true;
}

const diaDe = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * @param {object} o
 * @param {object} o.store         store de ./store.js
 * @param {object} o.fachada       criarFachada() da B2 (conduzir)
 * @param {object} o.registro      registro da B2 (consultar)
 * @param {Function} [o.ehDono]    (userId) -> bool
 * @param {Function} [o.avisar]    (dono, texto, { chave }) -> Promise (aviso de impedimento ao dono; erro é engolido)
 * @param {Function} [o.entregar]  (dono, texto, { chave }) -> Promise<'enviado'|'adiado'> (a novidade de uma rodada; lança se não saiu). Padrão: usa `avisar`.
 * @param {Function} [o.medir]     () -> { ramLivreMB, cpuPct }
 */
export function criarOrquestrador({ store, fachada, registro, env = process.env, agora = () => Date.now(), ehDono = () => false, avisar = async () => {}, entregar = null, medir = medidorPadrao(), logger = null } = {}) {
  let rodando = 0;
  let emTique = false;
  const modo = () => modoTarefas(env);
  const limites = () => limitesDeTarefas(env);
  const log = (m) => { try { logger?.info?.(`[Tarefas] ${m}`); } catch { /* */ } };
  const aviso = async (dono, texto) => { try { await avisar(dono, texto, { chave: CHAVE_IMPEDIMENTO }); } catch { /* o aviso nunca derruba o tique */ } };
  const entrega = entregar ?? (async (dono, texto, extra) => { await avisar(dono, texto, extra); return 'enviado'; });

  /** Entrega a novidade da rodada ao dono (só com a chave ligada). Compara o hash com o do último entregue; nada do texto vai ao disco. */
  async function entregarNovidade(t, obj, texto) {
    try {
      const hash = hashDoTexto(texto);
      const ultima = store.evidencias(t.id, 200).find((e) => e.tipo === 'entrega.enviada' || e.tipo === 'entrega.semnovidade');
      if (ultima && ultima.hash === hash) { store.registrar({ objetivoId: obj.id, tarefaId: t.id, tipo: 'entrega.semnovidade', resumo: 'sem novidade', hash }); return; }
      const r = await entrega(obj.dono, textoDaEntrega(obj, texto), { chave: CHAVE_ACHADO });
      if (r === 'adiado') { store.registrar({ objetivoId: obj.id, tarefaId: t.id, tipo: 'entrega.adiada', resumo: 'novidade adiada (silêncio ou teto do dia); sai na próxima rodada se ainda for novidade' }); return; }
      store.registrar({ objetivoId: obj.id, tarefaId: t.id, tipo: 'entrega.enviada', resumo: 'novidade enviada', hash });
    } catch (err) {
      try { store.registrar({ objetivoId: obj.id, tarefaId: t.id, tipo: 'entrega.falhou', resumo: `novidade não enviada (${String(err?.code ?? 'erro').slice(0, 40)}); tenta na próxima rodada` }); } catch { /* */ }
    }
  }

  function contexto(obj, t, n) {
    return {
      requestId: `tarefa-${t.id}-p${n}-t${t.tentativas}-${agora()}`, correlationId: `objetivo-${obj.id}`, receivedAt: new Date(agora()).toISOString(),
      principal: { id: String(obj.dono), type: ehDono(obj.dono) ? 'owner' : 'member', authLevel: 'discord-session' },
      channel: { type: obj.canal, kind: obj.tipo_canal ?? 'dm', local: false },
      origin: { type: 'direct', trusted: true }, timezone: 'America/Cuiaba', locale: 'pt-BR', memoryScope: 'personal',
    };
  }

  /** Recursos acima do limite? Devolve o motivo ou null. */
  function limiteDeRecurso() {
    const l = limites();
    let m = null;
    try { m = medir(); } catch { m = null; }
    if (m && Number(m.ramLivreMB) < l.ramLivreMinMB) return `RAM livre ${m.ramLivreMB} MB < ${l.ramLivreMinMB} MB`;
    if (m && Number(m.cpuPct) > l.cpuMaxPct) return `CPU ${m.cpuPct}% > ${l.cpuMaxPct}%`;
    if (store.usoDaCota(diaDe(agora())) >= l.cotaIaDia) return `cota de IA de fundo do dia (${l.cotaIaDia}) esgotada`;
    return null;
  }
  const penalidade = () => {
    const l = limites();
    let m = null;
    try { m = medir(); } catch { m = null; }
    return (m && Number(m.ramLivreMB) < l.ramLivreMinMB) || store.usoDaCota(diaDe(agora())) > 0.8 * l.cotaIaDia ? 2 : 0;
  };

  /** Dependências: libera quem esperava, segura quem tem pendência, bloqueia quem depende de algo que falhou/cancelou. */
  function reavaliarDependencias() {
    for (const t of store.tarefasNoEstado(E.PRONTA, E.AGUARDANDO_DEPENDENCIA)) {
      const deps = store.dependenciasDe(t.id);
      const quebrada = deps.find((d) => d.estado === E.FALHOU || d.estado === E.CANCELADA || d.estado === null);
      if (quebrada) { store.mudarEstado(t.id, E.BLOQUEADA, { motivo: `dado_ausente: a tarefa ${quebrada.id} da qual depende não vai terminar` }); continue; }
      const pendente = deps.some((d) => d.estado !== E.CONCLUIDA);
      if (pendente && t.estado === E.PRONTA) store.mudarEstado(t.id, E.AGUARDANDO_DEPENDENCIA);
      else if (!pendente && t.estado === E.AGUARDANDO_DEPENDENCIA) store.mudarEstado(t.id, E.PRONTA);
    }
  }

  /** A fila (já ordenada) das tarefas que podem rodar agora. */
  function fila() {
    const t0 = agora();
    const pen = penalidade();
    return store.tarefasNoEstado(E.PRONTA)
      .filter((t) => (t.proxima_em === null || t.proxima_em <= t0))
      .map((t) => ({ t, obj: store.obterObjetivo(t.objetivo_id) }))
      .filter(({ obj }) => obj && obj.estado === 'ativo')
      .filter(({ t }) => store.dependenciasDe(t.id).every((d) => d.estado === E.CONCLUIDA))
      .map(({ t, obj }) => ({
        t, obj,
        p: prioridade({ prazo: t.prazo ?? obj.prazo, importancia: t.importancia ?? obj.importancia, dependentes: store.dependentesDe(t.id).filter((id) => !TERMINAIS.includes(store.obterTarefa(id)?.estado)).length, penalidade: pen }, t0),
      }))
      .sort((a, b) => b.p - a.p || a.t.id - b.t.id);
  }

  async function bloquear(t, obj, tipo, motivo, { tentarDeNovo = false } = {}) {
    if (tentarDeNovo) {
      const n = store.contarTentativa(t.id);
      if (n < MAX_TENTATIVAS) {
        store.definirProxima(t.id, agora() + ESPERA_RETENTATIVA_MS * n);
        store.mudarEstado(t.id, E.PRONTA, { motivo: `${tipo}: ${motivo}; nova tentativa (${n}/${MAX_TENTATIVAS}) mais tarde` });
        return;
      }
      if (t.intervalo_ms && tipo === 'servico_fora') {
        const jaAvisou = store.evidencias(t.id, 100).find((e) => e.tipo.startsWith('rodada.'))?.tipo === 'rodada.pulada';
        store.contarTentativa(t.id, true);
        store.reiniciarPassos(t.id);
        store.definirProxima(t.id, agora() + Number(t.intervalo_ms));
        store.mudarEstado(t.id, E.PRONTA, { motivo: `${tipo}: ${motivo}; pulei esta rodada e tento na próxima` });
        store.registrar({ objetivoId: obj.id, tarefaId: t.id, tipo: 'rodada.pulada', resumo: `${tipo} (${n} tentativas)` });
        if (!jaAvisou) await aviso(obj.dono, `A tarefa ${t.id} ("${t.titulo}") não conseguiu ler agora: serviço fora (${motivo}). Continuo tentando e aviso quando tiver novidade.`);
        return;
      }
      store.mudarEstado(t.id, E.FALHOU, { motivo: `${tipo}: ${motivo} (${n} tentativas)` });
      await aviso(obj.dono, `A tarefa ${t.id} ("${t.titulo}") falhou: ${tipo.replace('_', ' ')} (${motivo}).`);
      return;
    }
    store.mudarEstado(t.id, E.BLOQUEADA, { motivo: `${tipo}: ${motivo}` });
    const pedido = tipo === 'decisao_do_dono' ? ' Ela precisa da sua decisão; nada foi feito.' : tipo === 'permissao' ? ' Bloqueio de permissão: não vou contornar.' : '';
    await aviso(obj.dono, `A tarefa ${t.id} ("${t.titulo}") parou: ${tipo.replace(/_/g, ' ')} (${String(motivo).slice(0, 120)}).${pedido}`);
  }

  /** Executa os passos pendentes de UMA tarefa (modo ativo). */
  async function executarTarefa(t, obj) {
    rodando += 1;
    try {
      t = store.mudarEstado(t.id, E.EXECUTANDO, { motivo: null });
      const textos = []; // só em memória: o texto dos passos desta rodada (para a entrega); nunca vai ao disco
      for (const passo of store.passos(t.id)) {
        if (passo.estado === 'verificado') continue;
        const def = registro.consultar(passo.tool_id);
        if (!def || !obj.escopo.includes(passo.tool_id)) { await bloquear(t, obj, 'permissao', `"${passo.tool_id}" fora do escopo aprovado`); return; }
        if (def.riskClass >= 3) { await bloquear(t, obj, 'decisao_do_dono', `passo ${passo.n} é classe ${def.riskClass}`); return; }
        const usaIA = def.origin === 'agent'; // as ferramentas do Agent chamam a IA (contam na cota de IA de fundo)
        if (usaIA) {
          const motivoRec = limiteDeRecurso();
          if (motivoRec) { store.mudarEstado(t.id, E.PAUSADA, { motivo: `recurso: ${motivoRec}` }); return; }
          store.gastarCota(diaDe(agora()), 1);
        }
        // não mexa no estado do passo antes da fachada: a retomada re-roda o passo não verificado (todos os passos aqui são classe 1-2)
        const res = await fachada.conduzir(contexto(obj, t, passo.n), { intencao: { id: passo.tool_id, fonte: 'rule' }, params: passo.params, ponto: 'tarefas', idempotencyKey: `tarefa:${t.id}:${passo.n}:${t.tentativas}:${agora()}` }, { modo: 'ativo' });
        if (res?.decisao !== 'allow') {
          const d = diagnosticar(res);
          await bloquear(t, obj, d.tipo, d.motivo);
          return;
        }
        t = store.mudarEstado(t.id, E.VERIFICANDO);
        if (!verificarResultado(res)) {
          const d = diagnosticar(res);
          store.registrar({ objetivoId: obj.id, tarefaId: t.id, passoN: passo.n, tipo: 'passo.falhou', resumo: `${passo.tool_id}: ${d.tipo}` });
          await bloquear(t, obj, d.tipo === 'permissao' ? 'erro' : d.tipo, d.motivo, { tentarDeNovo: true });
          return;
        }
        const texto = typeof res.resultado === 'string' ? res.resultado : JSON.stringify(res.resultado);
        store.marcarPasso(t.id, passo.n, 'verificado');
        store.registrar({ objetivoId: obj.id, tarefaId: t.id, passoN: passo.n, tipo: 'passo.verificado', resumo: `${passo.tool_id}: ok (${texto.length} caracteres)`, hash: hashDoTexto(texto) });
        textos.push(texto);
        t = store.mudarEstado(t.id, E.EXECUTANDO);
      }
      if (textos.length && entregaAtiva(env)) await entregarNovidade(t, obj, textos.join('\n\n'));
      store.contarTentativa(t.id, true);
      if (t.intervalo_ms) {
        store.reiniciarPassos(t.id);
        store.definirProxima(t.id, agora() + Number(t.intervalo_ms));
        store.mudarEstado(t.id, E.VERIFICANDO);
        store.mudarEstado(t.id, E.PRONTA, { motivo: 'rodada concluída; próxima no intervalo' });
        store.registrar({ objetivoId: obj.id, tarefaId: t.id, tipo: 'rodada.concluida', resumo: 'todos os passos verificados' });
        return;
      }
      store.mudarEstado(t.id, E.VERIFICANDO);
      store.mudarEstado(t.id, E.CONCLUIDA);
      if (store.tarefasDoObjetivo(obj.id).every((x) => TERMINAIS.includes(x.estado))) store.mudarObjetivo(obj.id, 'concluido');
    } catch (err) {
      log(`tarefa ${t?.id} interrompida (${String(err?.code ?? err?.message ?? 'erro').slice(0, 60)})`);
      try { await bloquear(t, obj, 'erro', String(err?.code ?? 'erro interno'), { tentarDeNovo: true }); } catch { /* */ }
    } finally {
      rodando -= 1;
    }
  }

  /** Observar: decide pela fachada em sombra o próximo passo da primeira da fila e registra. Nada executa, nenhum estado muda. */
  async function observar(itens) {
    for (const { t, obj } of itens.slice(0, limites().simultaneas)) {
      const passo = store.passos(t.id).find((p) => p.estado !== 'verificado');
      if (!passo) continue;
      const res = await fachada.conduzir(contexto(obj, t, passo.n), { intencao: { id: passo.tool_id, fonte: 'rule' }, params: passo.params, ponto: 'tarefas.observar', idempotencyKey: `obs:${t.id}:${passo.n}:${agora()}` }, { modo: 'sombra' });
      store.registrar({ objetivoId: obj.id, tarefaId: t.id, passoN: passo.n, tipo: 'observar', resumo: `faria ${passo.tool_id}: ${res?.decisao ?? '?'}${obj.escopo.includes(passo.tool_id) ? '' : ' (fora do escopo: seria bloqueada)'}` });
    }
  }

  /** Um tique. Devolve um resumo (para testes e para o log). */
  async function tique() {
    const m = modo();
    if (m === 'off' || emTique) return { rodou: false, modo: m };
    emTique = true;
    try {
      const t0 = agora();
      // serviço fora: a alternativa permitida é tentar de novo mais tarde
      for (const t of store.tarefasNoEstado(E.BLOQUEADA)) {
        if (/^servico_fora/.test(String(t.motivo)) && t.proxima_em && t.proxima_em <= t0) store.mudarEstado(t.id, E.PRONTA, { motivo: 'nova tentativa' });
      }
      const recurso = limiteDeRecurso();
      if (recurso) {
        if (m === 'ativo') for (const t of store.tarefasNoEstado(E.PRONTA)) { const tf = store.obterTarefa(t.id); if (tf.de_fundo) store.mudarEstado(t.id, E.PAUSADA, { motivo: `recurso: ${recurso}` }); }
        return { rodou: true, modo: m, pausadoPorRecurso: recurso, executadas: 0 };
      }
      if (m === 'ativo') for (const t of store.tarefasNoEstado(E.PAUSADA)) if (/^recurso:/.test(String(t.motivo))) store.mudarEstado(t.id, E.PRONTA, { motivo: 'recursos normalizados' });
      if (m === 'ativo') reavaliarDependencias();
      const itens = fila();
      if (m === 'observar') { await observar(itens); return { rodou: true, modo: m, observadas: Math.min(itens.length, limites().simultaneas), executadas: 0 }; }
      let executadas = 0;
      for (const { t, obj } of itens) {
        if (rodando >= limites().simultaneas || executadas >= limites().simultaneas) break; // no máximo N por tique (e nunca N ao mesmo tempo)
        await executarTarefa(t, obj);
        executadas += 1;
        if (limiteDeRecurso()) break;
      }
      return { rodou: true, modo: m, executadas };
    } finally {
      emTique = false;
    }
  }

  /** Retomada após reinício: o que estava no meio volta para "pronta" (os passos verificados ficam). */
  function retomar() {
    let n = 0;
    for (const t of store.tarefasNoEstado(E.EXECUTANDO, E.VERIFICANDO)) {
      if (t.estado === E.VERIFICANDO) store.mudarEstado(t.id, E.EXECUTANDO, { motivo: 'retomada' });
      store.mudarEstado(t.id, E.PRONTA, { motivo: 'retomada após reinício (continua do último passo verificado)' });
      n += 1;
    }
    return n;
  }

  return { tique, retomar, fila: () => fila().map(({ t, p }) => ({ id: t.id, prioridade: p })), rodando: () => rodando };
}
