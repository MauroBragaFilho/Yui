// FASE E: comandos do DONO para os objetivos (DM, painel, app). Reconhecimento só por código (com a Fase C desligada não há IA aqui).
//   "acompanha X" / "fica de olho em Y" [a cada N horas]  -> cria o objetivo com o escopo (ferramentas) mostrado; ele só roda depois de "aprova objetivo N"
//   "fica de olho no preço do jogo X" / "me avisa quando o jogo X entrar em promoção" -> o preço na Steam (precisa dizer "jogo" ou "na Steam")
//   "aprova objetivo N" | "meus objetivos" | "pausa/retoma/cancela objetivo|tarefa N" | "evidências do objetivo|da tarefa N"
// Quem não é o dono nunca passa daqui (handled: false: segue o fluxo de sempre).
import { ESTADOS as E, ROTULOS, TERMINAIS } from './store.js';

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
export const INTERVALO_PADRAO_MS = 6 * 3_600_000;
const INTERVALO_MIN_MS = 30 * 60_000;

/** "preço do jogo X" / "promoção do X na Steam": o nome do jogo, ou null. Sem "jogo" nem "Steam" não é jogo ("preço da gasolina"). */
export function jogoDoPedido(assunto) {
  const m = norm(assunto).match(/^(?:precos?|promoc(?:ao|oes)|descontos?|ofertas?)\s+(?:d[oae]\s+)?(jogo\s+(?:d[oae]\s+)?)?(.{2,80}?)(\s+na\s+steam)?$/);
  return m && (m[1] || m[3]) ? m[2] : null;
}

/** O passo (ferramenta do registro da B2, todas de leitura) que acompanha o assunto. */
export function escolherPasso(assunto) {
  const a = norm(assunto);
  const jogo = jogoDoPedido(a);
  if (jogo) return { toolId: 'check_steam', params: { game: jogo } };
  if (/\b(biblioteca|filmes?|series?|bds|importac)/.test(a)) return { toolId: 'biblioteca_recentes', params: {} };
  if (/\b(agenda|compromissos?|reuni)/.test(a)) return { toolId: 'agenda', params: { periodo: 'semana' } };
  if (/\btarefas? do google\b|\bgoogle tasks\b/.test(a)) return { toolId: 'tarefas', params: { periodo: 'todas' } };
  if (/\b(computador|pc|notebook|servidor da yui|disco|memoria ram)\b/.test(a)) return { toolId: 'computador', params: { parte: 'all' } };
  if (/\blembretes?\b/.test(a)) return { toolId: 'lembretes', params: {} };
  return { toolId: 'pesquisa', params: { consulta: String(assunto).trim().slice(0, 120) } };
}

/** Reconhece um comando. @returns {null | { tipo, ... }} */
export function reconhecerComando(texto) {
  const bruto = String(texto ?? '').trim();
  const t = norm(bruto).replace(/^(?:(?:ei|oi|ola),?\s+)?yui\s*[,:!]\s*/, ''); // "Yui, fica de olho..."
  if (!t || t.length > 300) return null;
  let m = t.match(/^(?:me\s+avis[ae]|avis[ae]\s+me|avisa)\s+(?:quando|se|assim que)\s+(?:o\s+)?(jogo\s+)?(.{2,80}?)\s+(?:(?:entrar|estiver|ficar)\s+(?:em|na|com)\s+(?:promocao|desconto|oferta)|tiver\s+(?:desconto|promocao)|baixar(?:\s+de)?\s+(?:o\s+)?preco)(\s+na\s+steam)?[.!]?$/);
  if (m && (m[1] || m[3])) return { tipo: 'criar', assunto: `preco do jogo ${m[2]}`, intervaloMs: INTERVALO_PADRAO_MS };
  m = t.match(/^(?:acompanha|acompanhe|fica de olho|fique de olho|monitora|monitore)\s+(?:(?:em|no|na|nos|nas|o|a|os|as)\s+)?(.+?)(?:\s+a cada\s+(\d{1,3})\s*(h|hora|horas|min|minuto|minutos))?[.!]?$/);
  if (m) {
    const n = Number(m[2]);
    const ms = m[2] ? (m[3].startsWith('h') ? n * 3_600_000 : n * 60_000) : INTERVALO_PADRAO_MS;
    // o assunto fica normalizado (sem acentos): ele só vira título e consulta de leitura
    const assunto = m[1].replace(/[.!?]+$/, '');
    return { tipo: 'criar', assunto, intervaloMs: Math.max(INTERVALO_MIN_MS, ms) };
  }
  // "minhas tarefas" e "mostra as tarefas" são as do Google (a pré-rota do cérebro); aqui só o que é claramente dos objetivos da Yui.
  if (/^(?:meus|lista|listar|mostra|ver) (?:os )?objetivos$|^(?:minhas |(?:lista|mostra) (?:as )?)tarefas de fundo$/.test(t)) return { tipo: 'listar' };
  m = t.match(/^(aprova|aprovo|pausa|pause|retoma|retome|cancela|cancele)\s+(?:o |a )?(objetivo|tarefa)\s+#?(\d{1,7})[.!]?$/);
  if (m) {
    const verbo = m[1].startsWith('aprov') ? 'aprovar' : m[1].startsWith('paus') ? 'pausar' : m[1].startsWith('retom') ? 'retomar' : 'cancelar';
    if (verbo === 'aprovar' && m[2] !== 'objetivo') return null;
    return { tipo: verbo, alvo: m[2], id: Number(m[3]) };
  }
  m = t.match(/^(?:ver |mostra )?(?:as )?evidencias? (?:do |da )?(objetivo|tarefa)\s+#?(\d{1,7})$/);
  if (m) return { tipo: 'evidencias', alvo: m[1], id: Number(m[2]) };
  return null;
}

/** O que a Yui diz enquanto YUI_TAREFAS=observar. */
export const AVISO_SO_ANOTADO = 'Por enquanto eu só anoto: ainda não executo tarefas de fundo sozinha, então nada vai rodar.';

const quando = (ms) => (ms >= 3_600_000 ? `${Math.round(ms / 3_600_000)} h` : `${Math.round(ms / 60_000)} min`);

/**
 * Serviço de comandos. `registro` (B2) para mostrar a classe de cada ferramenta e recusar o que o canal não permite.
 * @returns {{ processar({ userId, texto, canal, tipoDeCanal, ehDono }): Promise<{handled: boolean, text?: string}>, acao(...) }}
 */
export function criarComandos({ store, registro, modo = () => 'ativo', entrega = () => false }) {
  // YUI_TAREFAS=observar: nada roda, só fica anotado. A resposta diz isso, em vez de prometer que vai acompanhar.
  const soAnota = () => modo() === 'observar';
  const aviso = () => (soAnota() ? `\n${AVISO_SO_ANOTADO}` : '');

  function vistaObjetivo(o) {
    const ts = store.tarefasDoObjetivo(o.id);
    return `#${o.id} ${o.titulo} [${o.estado}]${ts.map((t) => `\n   tarefa ${t.id}: ${ROTULOS[t.estado] ?? t.estado}${t.motivo ? ` (${t.motivo})` : ''}`).join('')}`;
  }

  /** Pausar / retomar / cancelar um objetivo ou uma tarefa do dono (também usado pelo painel). */
  function acao(userId, { tipo, alvo, id }, canal = null) {
    const dono = String(userId);
    if (alvo === 'objetivo') {
      const o = store.obterObjetivo(id);
      if (!o || o.dono !== dono) return { ok: false, text: `Não achei o objetivo ${id}.` };
      const ts = store.tarefasDoObjetivo(o.id).filter((t) => !TERMINAIS.includes(t.estado));
      if (tipo === 'aprovar') {
        if (o.estado !== 'aguardando_aprovacao') return { ok: false, text: `O objetivo ${id} não está aguardando aprovação (${o.estado}).` };
        // a aprovação vale só no canal que cada ferramenta do escopo permite (ex.: pesquisa web só pela DM)
        const negadas = o.escopo.filter((tid) => { const d = registro.consultar(tid); return !d || !canal || !d.allowedChannels.includes(canal); });
        if (negadas.length) return { ok: false, text: `O objetivo ${id} usa ${negadas.join(', ')}; essa aprovação só vale pela DM do Discord.` };
        for (const t of ts) if (t.estado === E.AGUARDANDO_APROVACAO) store.mudarEstado(t.id, E.PRONTA, { motivo: 'aprovada pelo dono' });
        store.mudarObjetivo(o.id, 'ativo', 'aprovado pelo dono');
        return { ok: true, text: `Objetivo ${id} aprovado. ${soAnota() ? `Anotei o que posso usar: ${o.escopo.join(', ')}.${aviso()}` : `Vou seguir só com: ${o.escopo.join(', ')}.`}` };
      }
      if (tipo === 'pausar') {
        for (const t of ts) if ([E.PRONTA, E.AGUARDANDO_DEPENDENCIA].includes(t.estado)) store.mudarEstado(t.id, E.PAUSADA, { motivo: 'dono' });
        store.mudarObjetivo(o.id, 'pausado', 'dono');
        return { ok: true, text: `Objetivo ${id} pausado.` };
      }
      if (tipo === 'retomar') {
        if (o.estado !== 'pausado') return { ok: false, text: `O objetivo ${id} não está pausado.` };
        for (const t of ts) if (t.estado === E.PAUSADA) store.mudarEstado(t.id, E.PRONTA, { motivo: 'retomada pelo dono' });
        store.mudarObjetivo(o.id, 'ativo', 'retomado pelo dono');
        return { ok: true, text: `Objetivo ${id} retomado.${aviso()}` };
      }
      if (tipo === 'cancelar') {
        for (const t of ts) store.mudarEstado(t.id, E.CANCELADA, { motivo: 'dono' });
        store.mudarObjetivo(o.id, 'cancelado', 'dono');
        return { ok: true, text: `Objetivo ${id} cancelado.` };
      }
    }
    if (alvo === 'tarefa') {
      const t = store.obterTarefa(id);
      const o = t ? store.obterObjetivo(t.objetivo_id) : null;
      if (!t || !o || o.dono !== dono) return { ok: false, text: `Não achei a tarefa ${id}.` };
      try {
        if (tipo === 'pausar') { store.mudarEstado(t.id, E.PAUSADA, { motivo: 'dono' }); return { ok: true, text: `Tarefa ${id} pausada.` }; }
        if (tipo === 'retomar') {
          // bloqueio de permissão não se "retoma": o escopo do objetivo não muda por aqui
          if (t.estado === E.BLOQUEADA && /^permissao/.test(String(t.motivo))) return { ok: false, text: `A tarefa ${id} está bloqueada por permissão; ela não é retomada sem mudar o que foi aprovado.` };
          if (t.estado === E.BLOQUEADA && /^decisao_do_dono/.test(String(t.motivo))) return { ok: false, text: `A tarefa ${id} tem um passo que exige a sua confirmação a cada vez; faça esse passo direto comigo.` };
          store.mudarEstado(t.id, E.PRONTA, { motivo: 'retomada pelo dono' });
          if (o.estado === 'pausado') store.mudarObjetivo(o.id, 'ativo', 'retomado pelo dono');
          return { ok: true, text: `Tarefa ${id} retomada.${aviso()}` };
        }
        if (tipo === 'cancelar') { store.mudarEstado(t.id, E.CANCELADA, { motivo: 'dono' }); return { ok: true, text: `Tarefa ${id} cancelada.` }; }
      } catch (err) {
        if (err?.code === 'TAREFA_TRANSICAO') return { ok: false, text: `A tarefa ${id} está ${ROTULOS[t.estado] ?? t.estado}; não dá para ${tipo} agora.` };
        throw err;
      }
    }
    return { ok: false, text: 'Comando inválido.' };
  }

  async function processar({ userId, texto, canal = 'discord', tipoDeCanal = 'dm', ehDono = false } = {}) {
    if (!ehDono) return { handled: false };
    const c = reconhecerComando(texto);
    if (!c) return { handled: false };
    const dono = String(userId);
    if (c.tipo === 'criar') {
      const passo = escolherPasso(c.assunto);
      const def = registro.consultar(passo.toolId);
      if (!def) return { handled: true, text: 'Não tenho uma ferramenta segura para acompanhar isso.' };
      if (!def.allowedChannels.includes(canal)) return { handled: true, text: `Para acompanhar isso eu preciso pesquisar na web, e essa aprovação é só pela DM do Discord.` };
      const jogo = passo.toolId === 'check_steam' ? passo.params.game : null;
      const titulo = (jogo ? `Acompanhar o preço de ${jogo} na Steam` : `Acompanhar ${c.assunto}`).slice(0, 120);
      const comoAvisa = jogo && entrega() ? '\nDepois de aprovado, te mando o preço de hoje e só volto a avisar quando ele mudar.' : '';
      const { objetivoId } = store.criarObjetivo({ titulo, dono, escopo: [passo.toolId], canal, tipoCanal: tipoDeCanal, tarefas: [{ titulo, passos: [passo], intervaloMs: c.intervaloMs }] });
      const escopo = `Escopo (só isto, classe ${def.riskClass}): ${def.id} (${def.description}).`;
      if (soAnota()) return { handled: true, text: `Anotei o objetivo ${objetivoId}: ${titulo}, a cada ${quando(c.intervaloMs)}.${aviso()}\n${escopo}\nPara deixar aprovado desde já: aprova objetivo ${objetivoId}` };
      return { handled: true, text: `Objetivo ${objetivoId} proposto: ${titulo}, a cada ${quando(c.intervaloMs)}.\n${escopo}${comoAvisa}\nPara começar, responda: aprova objetivo ${objetivoId}` };
    }
    if (c.tipo === 'listar') {
      const os = store.listarObjetivos({ dono, limite: 10 });
      return { handled: true, text: os.length ? `Seus objetivos:\n${os.map(vistaObjetivo).join('\n')}${aviso()}` : 'Você não tem objetivos.' };
    }
    if (c.tipo === 'evidencias') {
      let lista;
      if (c.alvo === 'objetivo') { const o = store.obterObjetivo(c.id); lista = o && o.dono === dono ? store.evidenciasDoObjetivo(c.id, 15) : null; }
      else { const t = store.obterTarefa(c.id); const o = t ? store.obterObjetivo(t.objetivo_id) : null; lista = o && o.dono === dono ? store.evidencias(c.id, 15) : null; }
      if (!lista) return { handled: true, text: `Não achei ${c.alvo === 'objetivo' ? 'o objetivo' : 'a tarefa'} ${c.id}.` };
      return { handled: true, text: lista.length ? lista.map((e) => `• ${new Date(e.ts).toISOString().slice(0, 16).replace('T', ' ')} ${e.tipo}${e.tarefa_id ? ` (tarefa ${e.tarefa_id})` : ''}: ${e.tipo === 'entrega.enviada' ? 'novidade enviada' : e.tipo === 'entrega.semnovidade' ? 'sem novidade' : e.resumo ?? ''}`).join('\n') : 'Sem evidências ainda.' };
    }
    return { handled: true, text: acao(dono, c, canal).text };
  }

  /** A lista do painel (só leitura): objetivos e tarefas, sem resultados. */
  function vistaDoPainel(dono = null) {
    return store.listarObjetivos({ dono, limite: 30 }).map((o) => ({
      id: o.id, titulo: o.titulo, estado: o.estado, escopo: o.escopo, criadoEm: o.criado_em,
      tarefas: store.tarefasDoObjetivo(o.id).map((t) => ({ id: t.id, titulo: t.titulo, estado: t.estado, rotulo: ROTULOS[t.estado] ?? t.estado, motivo: t.motivo ?? null, proximaEm: t.proxima_em ?? null })),
    }));
  }

  return { processar, acao, vistaDoPainel };
}
