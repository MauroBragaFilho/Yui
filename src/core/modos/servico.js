// MODOS DE TRABALHO (Frente 3), o lado do SERVIDOR (o cérebro). Contrato para o Desktop: docs/fases/F3_MODOS_DE_TRABALHO.md.
//
// Quem executa é o Yui Desktop de CADA máquina (local). O cérebro só guarda:
//  - as DEFINIÇÕES resumidas (id, rótulo, exigeConfirmacao e os TIPOS das ações, por aparelho; nunca caminho nem URL);
//  - o ESTADO (quem está online, as ordens de 2 minutos);
//  - a AUDITORIA (só ids e números).
// A IA nunca escreve caminho, comando nem argumento: ela só escolhe o id de um modo já declarado.
//
// Regras que os testes de tests/test-modos-trabalho.js seguram:
//  - YUI_MODOS_TRABALHO != ativo: as rotas respondem 404 e nenhuma pré-rota reconhece nada;
//  - cada ordem é entregue UMA vez só (entrega = consumo): outra leitura ou reconexão nunca devolve a mesma ordem, então um preset não roda duas vezes;
//  - ordem não buscada em 2 minutos expira e a expiração vai para a auditoria;
//  - ordem de outro aparelho = a mesma recusa de uma ordem que não existe;
//  - modo com exigeConfirmacao só vira ordem DEPOIS do "sim CÓDIGO" do dono na DM (o mesmo aprovador do Desktop), uso único;
//  - pela DM: 0 Desktops online com o modo = aviso claro; 1 = esse; 2 ou mais = pergunta qual PC, nunca chuta.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { audit as auditoriaPadrao } from '../audit.js';
import { aparelhosDoDesktop } from '../desktop/aparelhos.js';
import { aprovacoesDoDesktop, CANAL_DA_APROVACAO } from '../orquestracao/desktopAprovacao.js';
import { validarPresets, resumoDoModo, contarTipos, RE_ID } from './presets.js';

export const ORDEM_MS = 2 * 60 * 1000;
export const ONLINE_MS = 45 * 1000; // o Desktop busca as ordens a cada 5 a 15 s; passou disso sem buscar, está offline
export const ORDEM_GUARDADA_MS = 10 * 60 * 1000; // a ordem entregue ou vencida fica na memória para validar o resultado
export const PERGUNTA_MS = 2 * 60 * 1000; // "qual PC?" espera a resposta por 2 minutos
const MAX_ORDENS_POR_APARELHO = 5;
const MAX_DECLARACOES = 30; // por aparelho, por 10 minutos
const RE_ORDEM = /^[0-9a-f]{32}$/;
const RE_CODIGO_DE_ERRO = /^[a-z0-9_-]{1,40}$/;
const TOOL_ID = 'yui.modo_trabalho';
const VERSAO_DA_FERRAMENTA = '1';

export const modosLigado = (env = process.env) => String(env.YUI_MODOS_TRABALHO ?? 'off').trim().toLowerCase() === 'ativo';

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 _-]+/g, ' ').replace(/\s+/g, ' ').trim();
const semMarkdown = (s) => String(s ?? '').replace(/[*_`~|>\\@#]/g, '').slice(0, 60);

// ── a frase do dono ──
const SAUDACAO = /^(?:(?:oi|ola|ei|yui|alice)\s+)?/;
const PREFIXO = /^(?:(?:por favor|pfv|pf|pode|poderia|quero|queria|vamos|vamo|bora|agora)\s+)*/;
const VERBO = /^(?:(?:ativa|ativar|ative|liga|ligar|ligue|entra|entrar|entre|coloca|colocar|coloque|muda|mudar|mude|troca|trocar|troque|vai|va|ir|passa|passar|passe|inicia|iniciar|inicie|abre|abrir|abra|comeca|comecar|comece)\s+)?/;
const ARTIGO = /^(?:(?:a gente|nos|me|o|a|no|na|em|pro|pra|para|de|do|da|nesse|neste)\s+)*/;
const CAUDA = /(?:\s+(?:por favor|pfv|pf|agora|ai|pra mim|pra gente))+$/;

/** "ativa o modo live" -> "live"; null se a frase não é um pedido de modo. */
export function alvoDoPedido(texto) {
  const t = norm(texto);
  if (!t || t.length > 200) return null;
  let r = t.replace(SAUDACAO, '').replace(PREFIXO, '').replace(VERBO, '').replace(PREFIXO, '').replace(ARTIGO, '');
  const m = /^modo\s+(?:de\s+|do\s+|da\s+)?(.+)$/.exec(r);
  if (!m) return null;
  r = m[1].replace(CAUDA, '').trim();
  return r || null;
}

export function criarModos({
  env = process.env, arquivo = null, agora = () => Date.now(), audit = auditoriaPadrao, aparelhos = null, aprovacoes = null, dono = null, gerarId = null, temporizador = false,
} = {}) {
  const caminho = () => arquivo ?? path.join(env.DATABASE_DIR || path.join(process.cwd(), 'database'), 'desktop-modos.json');
  const donoId = () => String((dono ? dono() : env.YUI_OWNER_ID) ?? '');
  const novoId = () => (gerarId ? gerarId() : crypto.randomBytes(16).toString('hex'));
  const listaDeAparelhos = () => { try { return (aparelhos ? aparelhos() : aparelhosDoDesktop().listar()) ?? []; } catch { return []; } };
  const am = () => (typeof aprovacoes === 'function' ? aprovacoes() : aprovacoes) ?? aprovacoesDoDesktop();

  let dados = { versao: 1, aparelhos: {} }; // aparelhoId -> { maquina, declaradoEm, modos: [{ id, rotulo, exigeConfirmacao, tipos }] }
  try {
    const lido = JSON.parse(fs.readFileSync(caminho(), 'utf8'));
    if (lido && typeof lido === 'object' && lido.aparelhos && typeof lido.aparelhos === 'object') dados = lido;
  } catch { /* sem arquivo: começa vazio */ }
  const vistos = new Map(); // aparelhoId -> ms da última vez que o aparelho falou com as rotas de modos
  const ordens = new Map(); // id -> { id, aparelho, modoId, criadoEm, expiraEm, estado: 'emitida' | 'entregue' | 'concluida' | 'expirada', ok?, executadas? }
  const aguardando = new Map(); // ticketId -> { aparelho, modoId, origem, ate }
  const perguntas = new Map(); // 'dm' -> { modoId, maquinas: [{ aparelho, nome }], ate }
  const declaracoes = new Map(); // aparelhoId -> horários

  const auditar = (evento, dadosDoEvento = {}) => { try { audit(evento, { userId: donoId(), platform: 'desktop' }, dadosDoEvento); } catch { /* a auditoria nunca muda a resposta */ } };
  function gravar() {
    const alvo = caminho();
    fs.mkdirSync(path.dirname(alvo), { recursive: true });
    const tmp = `${alvo}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(dados), { mode: 0o600 });
    fs.renameSync(tmp, alvo);
  }

  /** Os aparelhos que valem agora (existem e não foram revogados), com nome. */
  function ativos() {
    const mapa = new Map();
    for (const a of listaDeAparelhos()) if (a && !a.revogado) mapa.set(String(a.id), { id: String(a.id), nome: String(a.nome ?? 'aparelho') });
    return mapa;
  }
  const nomeDe = (id) => ativos().get(id)?.nome ?? 'aparelho';
  const online = (id) => agora() - (vistos.get(id) ?? -Infinity) < ONLINE_MS;
  const modosDe = (id) => (ativos().has(id) ? dados.aparelhos[id]?.modos ?? [] : []);

  // ── o relógio: vence ordens, resolve aprovações ──
  function varrer() {
    const t = agora();
    // 1. aprovações do dono: aprovada vira ordem; negada, vencida ou usada some
    for (const [ticket, p] of [...aguardando]) {
      let e = null;
      try { e = am().estado(ticket); } catch { /* sem o aprovador: vence pelo prazo */ }
      if (e?.estado === 'aprovada') {
        aguardando.delete(ticket);
        const vinculo = vinculoDaOrdem(p);
        let c = { ok: false };
        try { c = am().conferir({ id: ticket, toolId: TOOL_ID, toolVersion: VERSAO_DA_FERRAMENTA, vinculo }); } catch { /* */ }
        if (c.ok) { const o = emitir(p.aparelho, p.modoId, p.origem, p.aprovadaEm ?? t);  auditar('desktop.modos', { acao: 'aprovada', aparelho: p.aparelho, modo: p.modoId, ordem: o.id }); } else auditar('desktop.modos', { acao: 'aprovacao_invalida', aparelho: p.aparelho, modo: p.modoId, motivo: String(c.estado ?? 'negada').slice(0, 20) });
      } else if (e && e.estado !== 'pendente') {
        aguardando.delete(ticket);
        auditar('desktop.modos', { acao: 'aprovacao_encerrada', aparelho: p.aparelho, modo: p.modoId, estado: e.estado });
      } else if (t >= p.ate) {
        aguardando.delete(ticket);
        auditar('desktop.modos', { acao: 'aprovacao_encerrada', aparelho: p.aparelho, modo: p.modoId, estado: 'expirada' });
      }
    }
    // 2. ordens: a que ninguém buscou em 2 minutos expira (e fica registrado); as velhas saem da memória
    for (const [id, o] of [...ordens]) {
      if (o.estado === 'emitida' && t >= o.expiraEm) {
        o.estado = 'expirada';
        auditar('desktop.modos', { acao: 'ordem_expirada', aparelho: o.aparelho, modo: o.modoId, ordem: o.id });
      } else if (o.estado !== 'emitida' && t >= o.expiraEm + ORDEM_GUARDADA_MS) ordens.delete(id);
    }
    for (const [k, p] of [...perguntas]) if (t >= p.ate) perguntas.delete(k);
  }
  const vinculoDaOrdem = (p) => ({ ferramenta: 'ativar o modo de trabalho', parametros: { aparelho: p.aparelho, modo: p.modoId }, cwd: null, sessao: p.aparelho });

  function emitir(aparelho, modoId, origem, nascidaEm = null) {
    const t = nascidaEm ?? agora();
    const o = { id: novoId(), aparelho, modoId, criadoEm: t, expiraEm: t + ORDEM_MS, estado: 'emitida', origem };
    ordens.set(o.id, o);
    return o;
  }
  const visaoDaOrdem = (o) => ({ id: o.id, aparelho: o.aparelho, modoId: o.modoId, criadoEm: new Date(o.criadoEm).toISOString(), expiraEm: new Date(o.expiraEm).toISOString() });
  /** Entrega = consumo: depois disto a ordem nunca mais sai. */
  function consumir(o) {
    o.estado = 'entregue';
    o.entregueEm = agora();
    auditar('desktop.modos', { acao: 'ordem_entregue', aparelho: o.aparelho, modo: o.modoId, ordem: o.id });
    return visaoDaOrdem(o);
  }

  // ── as rotas do aparelho ──
  /** POST /v1/desktop/modos/declarar: o corpo é o arquivo de presets inteiro; só o resumo é guardado. */
  function declarar({ aparelhoId, corpo }) {
    varrer();
    const t = agora();
    const h = (declaracoes.get(aparelhoId) ?? []).filter((x) => t - x < 10 * 60_000);
    if (h.length >= MAX_DECLARACOES) { declaracoes.set(aparelhoId, h); return { status: 429, body: { error: { code: 'muitas-requisicoes', message: 'Muitas declarações seguidas. Tente de novo mais tarde.' } } }; }
    h.push(t); declaracoes.set(aparelhoId, h);
    const v = validarPresets(corpo);
    if (!v.ok) {
      auditar('desktop.modos', { acao: 'declarar', aparelho: aparelhoId, resultado: 'invalido', erros: v.erros.length });
      return { status: 400, body: { error: { code: 'presets-invalidos', message: 'O arquivo de presets não passou na validação.', detalhes: v.erros } } };
    }
    const modos = v.valor.modos.map(resumoDoModo);
    dados.aparelhos[aparelhoId] = { maquina: v.valor.maquina, declaradoEm: t, modos };
    // aparelhos que sumiram da lista (revogados e já apagados) saem do arquivo
    const vivos = new Set(listaDeAparelhos().map((a) => String(a.id)));
    for (const id of Object.keys(dados.aparelhos)) if (vivos.size && !vivos.has(id)) delete dados.aparelhos[id];
    try { gravar(); } catch { return { status: 500, body: { error: { code: 'erro-interno', message: 'Não consegui guardar os modos.' } } }; }
    vistos.set(aparelhoId, t);
    auditar('desktop.modos', { acao: 'declarar', aparelho: aparelhoId, resultado: 'ok', modos: modos.length, acoes: v.valor.modos.reduce((n, m) => n + m.acoes.length, 0), tipos: contarTipos(v.valor.modos) });
    return { status: 200, body: { ok: true, maquina: v.valor.maquina, modos } };
  }

  /** GET /v1/desktop/modos: os modos declarados pelo aparelho que pergunta. */
  function listar({ aparelhoId }) {
    varrer();
    vistos.set(aparelhoId, agora());
    const d = dados.aparelhos[aparelhoId];
    return { status: 200, body: { maquina: d?.maquina ?? null, declaradoEm: d ? new Date(d.declaradoEm).toISOString() : null, modos: d?.modos ?? [] } };
  }

  /** GET /v1/desktop/modos/ordens: as ordens deste aparelho que ainda não saíram. Cada uma sai UMA vez (entregar é consumir). */
  function buscarOrdens({ aparelhoId }) {
    vistos.set(aparelhoId, agora());
    varrer();
    const saem = [];
    for (const o of ordens.values()) if (o.aparelho === aparelhoId && o.estado === 'emitida' && agora() < o.expiraEm) saem.push(consumir(o));
    return { status: 200, body: { ordens: saem } };
  }

  /** POST /v1/desktop/modos/resultado: { ordemId, ok, executadas, erro }. Só vale para ordem DESTE aparelho, entregue e dentro do prazo, uma vez. */
  function resultado({ aparelhoId, corpo }) {
    varrer();
    vistos.set(aparelhoId, agora());
    const recusa = (status, code, message, motivo) => { auditar('desktop.modos', { acao: 'resultado', aparelho: aparelhoId, resultado: motivo }); return { status, body: { error: { code, message } } }; };
    const c = corpo && typeof corpo === 'object' && !Array.isArray(corpo) ? corpo : {};
    for (const k of Object.keys(c)) if (!['ordemId', 'ok', 'executadas', 'erro'].includes(k)) return recusa(400, 'entrada-invalida', 'Campo desconhecido no resultado.', 'invalido');
    if (typeof c.ordemId !== 'string' || !RE_ORDEM.test(c.ordemId)) return recusa(400, 'entrada-invalida', '"ordemId" inválido.', 'invalido');
    if (typeof c.ok !== 'boolean') return recusa(400, 'entrada-invalida', '"ok" precisa ser true ou false.', 'invalido');
    if (!Number.isInteger(c.executadas) || c.executadas < 0 || c.executadas > 10) return recusa(400, 'entrada-invalida', '"executadas" precisa ser um inteiro de 0 a 10.', 'invalido');
    if (c.erro !== undefined && c.erro !== null && (typeof c.erro !== 'string' || !RE_CODIGO_DE_ERRO.test(c.erro))) return recusa(400, 'entrada-invalida', '"erro" precisa ser um código curto (letras minúsculas, números, _ ou -), nunca texto com caminho.', 'invalido');
    const o = ordens.get(c.ordemId);
    if (!o || o.aparelho !== aparelhoId) return recusa(404, 'ordem-inexistente', 'Ordem não encontrada.', 'ordem-inexistente'); // ordem de outro aparelho = a mesma resposta de uma que não existe
    if (o.estado === 'concluida') return recusa(409, 'ordem-ja-concluida', 'Essa ordem já teve o resultado informado.', 'ja-concluida');
    if (o.estado === 'expirada' || agora() >= o.expiraEm) { if (o.estado === 'entregue') { o.estado = 'expirada'; auditar('desktop.modos', { acao: 'ordem_expirada', aparelho: o.aparelho, modo: o.modoId, ordem: o.id }); } return recusa(410, 'ordem-expirada', 'A ordem expirou.', 'expirada'); }
    if (o.estado !== 'entregue') return recusa(409, 'ordem-nao-entregue', 'Essa ordem ainda não foi entregue a este aparelho.', 'nao-entregue');
    o.estado = 'concluida'; o.ok = c.ok; o.executadas = c.executadas; o.erro = c.erro ?? null;
    auditar('desktop.modos', { acao: 'resultado', aparelho: aparelhoId, modo: o.modoId, ordem: o.id, resultado: c.ok ? 'ok' : 'falhou', executadas: c.executadas, ...(c.erro ? { erro: c.erro } : {}) });
    return { status: 200, body: { ok: true } };
  }

  // ── o pedido por conversa ──
  /** Quais modos (ids) a frase "alvo" nomeia, entre os declarados por aparelhos ativos. */
  function acharModos(alvo) {
    const achados = new Set();
    for (const id of ativos().keys()) {
      for (const m of modosDe(id)) {
        const nomes = [norm(m.id), norm(m.id).replace(/[-_]/g, ' '), norm(m.rotulo), norm(m.rotulo).replace(/^modo\s+/, '')];
        if (nomes.includes(alvo)) achados.add(m.id);
      }
    }
    return [...achados];
  }
  const rotuloDo = (aparelhoId, modoId) => modosDe(aparelhoId).find((m) => m.id === modoId)?.rotulo ?? modoId;
  const maquinaDe = (id) => dados.aparelhos[id]?.maquina ?? nomeDe(id);
  const nomesDosPCs = (ids) => ids.map((id) => `**${semMarkdown(maquinaDe(id))}**`).join(', ');

  // o aprovador avisa a hora exata do "sim CÓDIGO" (devolve false: não toma a resposta para si); a ordem nasce nesse instante
  let ouvindo = null;
  function ouvirAprovacoes() {
    const servico = am();
    if (ouvindo === servico) return;
    ouvindo = servico;
    try { servico.registrarDecisao?.(({ id, aprovada }) => { const p = aguardando.get(id); if (p && aprovada === true) p.aprovadaEm = agora(); return false; }); } catch { /* sem o aviso, a ordem nasce quando o polling resolver */ }
  }

  /** Emite a ordem (ou pede o "sim CÓDIGO"). `direto`: quem pediu é o próprio Desktop (o chat dele), que recebe a ordem na resposta. */
  function pedirParaAparelho({ aparelhoId, modoId, origem, direto = false }) {
    varrer();
    const modo = modosDe(aparelhoId).find((m) => m.id === modoId);
    if (!modo) return { handled: true, text: 'Esse PC não tem esse modo declarado.' };
    const rot = semMarkdown(modo.rotulo);
    const pc = semMarkdown(maquinaDe(aparelhoId));
    const jaTem = [...ordens.values()].find((o) => o.aparelho === aparelhoId && o.modoId === modoId && (o.estado === 'emitida' || o.estado === 'entregue') && agora() < o.expiraEm);
    if (jaTem) {
      if (jaTem.estado === 'emitida' && direto) return { handled: true, text: `Certo, ativando **${rot}** neste PC.`, ordem: consumir(jaTem) };
      return { handled: true, text: `Já pedi o modo **${rot}** ao PC ${pc} agora há pouco. Se ele não começar, espere 2 minutos e peça de novo.` };
    }
    if ([...ordens.values()].filter((o) => o.aparelho === aparelhoId && o.estado === 'emitida').length >= MAX_ORDENS_POR_APARELHO) return { handled: true, text: 'Tem pedidos demais esperando esse PC. Tente de novo daqui a pouco.' };
    if (modo.exigeConfirmacao) {
      const aberta = [...aguardando.values()].find((p) => p.aparelho === aparelhoId && p.modoId === modoId);
      if (aberta) return { handled: true, text: `Ainda aguardo o seu OK na DM para o modo **${rot}** no PC ${pc}.` };
      let ab;
      ouvirAprovacoes();
      try {
        ab = am().abrir({ ctx: { userId: donoId() }, toolId: TOOL_ID, riskClass: 3, toolVersion: VERSAO_DA_FERRAMENTA, ferramenta: 'ativar o modo de trabalho', parametros: { aparelho: aparelhoId, modo: modoId }, cwd: null, sessao: aparelhoId, alvo: `"${rot}" no PC ${pc}`, quem: 'A Yui' });
      } catch { return { handled: true, text: 'Não consegui pedir a sua confirmação agora, então não ativei o modo.' }; }
      if (!ab.avisado) { try { am().recusarPedido(ab.id); } catch { /* */ } return { handled: true, text: 'Não consegui te avisar na DM para confirmar, então não ativei o modo.' }; }
      aguardando.set(ab.id, { aparelho: aparelhoId, modoId, origem, ate: agora() + 10 * 60_000 });
      auditar('desktop.modos', { acao: 'confirmacao_pedida', aparelho: aparelhoId, modo: modoId, origem });
      return { handled: true, confirmacao: true, text: origem === 'dm' ? `Esse modo pede confirmação: te mandei o pedido acima (responda "sim ${ab.codigo}"). Aprovando, o PC ${pc} ativa o **${rot}**.` : `O modo **${rot}** pede confirmação: pedi o seu OK na DM. Depois de aprovar, o PC ativa o modo.` };
    }
    const o = emitir(aparelhoId, modoId, origem);
    auditar('desktop.modos', { acao: 'ordem_emitida', aparelho: aparelhoId, modo: modoId, ordem: o.id, origem, confirmacao: false });
    if (direto) return { handled: true, text: `Certo, ativando **${rot}** neste PC.`, ordem: consumir(o) };
    return { handled: true, text: `Pedi ao PC ${pc} para ativar o modo **${rot}**.` };
  }

  /** Escolhe o PC pela DM. 0 online = aviso; 1 = ele; 2 ou mais = pergunta. */
  function pedirPorDm({ modoId, maquina = null }) {
    varrer();
    let candidatos = [...ativos().keys()].filter((id) => modosDe(id).some((m) => m.id === modoId));
    if (maquina) {
      const alvo = norm(maquina);
      candidatos = candidatos.filter((id) => norm(maquinaDe(id)) === alvo || norm(nomeDe(id)) === alvo);
      if (!candidatos.length) return { handled: true, text: `Nenhum PC com esse nome tem o modo **${semMarkdown(modoId)}**.` };
    }
    const noar = candidatos.filter(online);
    if (noar.length === 0) return { handled: true, text: candidatos.length ? `Nenhum Desktop está disponível agora para ativar esse modo (${nomesDosPCs(candidatos)} sem conexão). Abra o Yui Desktop no PC e peça de novo.` : 'Nenhum Desktop declarou esse modo.' };
    if (noar.length === 1) return pedirParaAparelho({ aparelhoId: noar[0], modoId, origem: 'dm' });
    perguntas.set('dm', { modoId, maquinas: noar, ate: agora() + PERGUNTA_MS });
    return { handled: true, text: `Em qual PC? ${nomesDosPCs(noar)}. Responda só com o nome do PC.` };
  }

  /** A resposta curta ao "em qual PC?". */
  function respostaDaPergunta(texto) {
    const p = perguntas.get('dm');
    if (!p || agora() >= p.ate) return null;
    const t = norm(texto).replace(/^(?:no|na|em|o|a|pc|computador|no pc|do)\s+/g, '').replace(/^(?:pc|computador)\s+/, '');
    const id = p.maquinas.find((i) => norm(maquinaDe(i)) === t || norm(nomeDe(i)) === t);
    if (!id) return null;
    perguntas.delete('dm');
    return pedirParaAparelho({ aparelhoId: id, modoId: p.modoId, origem: 'dm' });
  }

  /** Separa "live no orion" em { alvo: 'live', maquina: 'orion' } quando o final é um PC conhecido. */
  function separarMaquina(alvo) {
    for (const id of ativos().keys()) {
      for (const nome of new Set([norm(maquinaDe(id)), norm(nomeDe(id))])) {
        if (!nome) continue;
        const re = new RegExp(`\\s+(?:no|na|em|pro|pra|do|da)\\s+(?:pc\\s+|computador\\s+)?${nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
        if (re.test(alvo)) return { alvo: alvo.replace(re, '').trim(), maquina: nome };
      }
    }
    return { alvo, maquina: null };
  }

  /** O CHAT DO DESKTOP: o alvo é o aparelho que mandou o pedido. @returns {{ handled: boolean, text?: string, ordem?: object }} */
  function rotearNoChat({ ctx, texto }) {
    if (!modosLigado(env)) return { handled: false };
    const aparelhoId = String(ctx?.principal?.aparelhoId ?? '');
    if (ctx?.role !== 'OWNER' || !aparelhoId || !ativos().has(aparelhoId)) return { handled: false };
    const bruto = alvoDoPedido(texto);
    if (!bruto) return { handled: false };
    vistos.set(aparelhoId, agora());
    const { alvo } = separarMaquina(bruto);
    const ids = acharModos(alvo);
    if (ids.length === 0) return { handled: false }; // não é um modo declarado: a conversa segue (a IA pode escolher entre os declarados)
    if (ids.length > 1) return { handled: true, text: `Qual modo? ${ids.map((i) => `**${semMarkdown(i)}**`).join(', ')}.` };
    const meu = modosDe(aparelhoId).some((m) => m.id === ids[0]);
    if (!meu) {
      const outros = [...ativos().keys()].filter((i) => i !== aparelhoId && modosDe(i).some((m) => m.id === ids[0]));
      return { handled: true, text: `Este PC não tem o modo **${semMarkdown(ids[0])}** declarado. Quem tem: ${nomesDosPCs(outros)}. Peça lá, ou me chame pela DM dizendo o PC.` };
    }
    const r = pedirParaAparelho({ aparelhoId, modoId: ids[0], origem: 'desktop', direto: true });
    auditar('desktop.modos', { acao: 'pedido_chat', aparelho: aparelhoId, modo: ids[0], resultado: r.ordem ? 'ordem' : r.confirmacao ? 'confirmacao' : 'sem-ordem' });
    return r;
  }

  /** A DM do dono (gancho do aprovador do Desktop: só dono, só DM, só texto digitado). Síncrono. */
  function responderNaDm({ texto, canal, ehDono = false } = {}) {
    if (!modosLigado(env) || !ehDono || canal !== CANAL_DA_APROVACAO) return { handled: false };
    varrer();
    const resp = respostaDaPergunta(texto);
    if (resp) return resp;
    const bruto = alvoDoPedido(texto);
    if (!bruto) return { handled: false };
    const { alvo, maquina } = separarMaquina(bruto);
    const ids = acharModos(alvo);
    if (ids.length === 0) return { handled: false };
    if (ids.length > 1) return { handled: true, text: `Qual modo? ${ids.map((i) => `**${semMarkdown(i)}**`).join(', ')}.` };
    const r = pedirPorDm({ modoId: ids[0], maquina });
    auditar('desktop.modos', { acao: 'pedido_dm', modo: ids[0], resultado: r.confirmacao ? 'confirmacao' : 'resposta' });
    return r;
  }

  // ── a ferramenta da IA: só escolhe entre ids declarados ──
  const idsDeclarados = () => { const s = new Set(); for (const id of ativos().keys()) for (const m of modosDe(id)) s.add(m.id); return [...s]; };
  const maquinasDeclaradas = () => [...ativos().keys()].filter((i) => modosDe(i).length).map((i) => maquinaDe(i));
  function pedirPelaFerramenta({ ctx, modo, maquina = null }) {
    if (!modosLigado(env)) return { handled: false, text: 'Os modos de trabalho estão desligados.' };
    if (typeof modo !== 'string' || !RE_ID.test(modo) || !idsDeclarados().includes(modo)) return { handled: true, text: 'Esse modo não está declarado. Use só um dos modos da lista.' };
    const aparelhoId = String(ctx?.principal?.aparelhoId ?? '');
    if (aparelhoId && ativos().has(aparelhoId)) {
      vistos.set(aparelhoId, agora());
      if (!modosDe(aparelhoId).some((m) => m.id === modo)) return { handled: true, text: 'Este PC não tem esse modo declarado. Nada foi feito.' };
      const r = pedirParaAparelho({ aparelhoId, modoId: modo, origem: 'ferramenta' });
      auditar('desktop.modos', { acao: 'pedido_ferramenta', aparelho: aparelhoId, modo, resultado: r.confirmacao ? 'confirmacao' : 'ordem' });
      return r;
    }
    const r = pedirPorDm({ modoId: modo, maquina: typeof maquina === 'string' && maquina ? maquina : null });
    auditar('desktop.modos', { acao: 'pedido_ferramenta', modo, resultado: r.confirmacao ? 'confirmacao' : 'resposta' });
    return r;
  }

  let intervalo = null;
  if (temporizador) { intervalo = setInterval(() => { try { varrer(); } catch { /* */ } }, 30_000); intervalo.unref?.(); }

  return {
    declarar, listar, buscarOrdens, resultado, rotearNoChat, responderNaDm, pedirPelaFerramenta, varrer, idsDeclarados, maquinasDeclaradas,
    parar: () => { if (intervalo) clearInterval(intervalo); },
    // só para os testes
    _ordens: () => [...ordens.values()].map((o) => ({ ...o })),
  };
}

let compartilhado = null;
/** O serviço único do processo (o cérebro). Liga o gancho da DM do dono ao aprovador do Desktop. */
export function modosDoDesktop() {
  if (!compartilhado) {
    compartilhado = criarModos({ temporizador: true });
    try { aprovacoesDoDesktop().registrarResposta((a) => compartilhado.responderNaDm(a)); } catch { /* sem aprovações: só as rotas funcionam */ }
  }
  return compartilhado;
}
export function resetModosParaTestes() { compartilhado?.parar(); compartilhado = null; }
