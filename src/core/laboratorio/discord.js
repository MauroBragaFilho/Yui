// Laboratório da Yui, pelo Discord (regra do dono, 30/11/2026: "pelo Discord ela só pede análise e lê o resumo, nunca edita").
// Esta fase: a PRÉ-ROTA por código da DM do dono. "propostas do laboratório" e "o que tem no laboratório" listam as propostas ABERTAS (título, projeto, data).
// Sem IA, sem ferramenta, sem arquivo: só a leitura da lista guardada. Só o dono, só com YUI_LAB=ativo; qualquer outra frase segue para o fluxo normal.
// (A ANÁLISE sob pedido, "analisa o laboratório", fica mais abaixo: dispara o ciclo em segundo plano, SEMPRE no modo `somenteAnalise`: o Discord só pede, consulta e lê o resumo.)
import { fusoDoDono } from '../fuso.js';
import { ROLES, MEMORY_SCOPES } from '../permissions.js';
import { labLigado, criarPropostas, AVISO_DE_SEGURANCA } from './servico.js';
import { cicloDoProcesso } from './ciclo.js';

const MAX_FRASE = 80;
const LISTA_MAX = 15;

/** Minúsculas, sem acento, sem pontuação, espaços únicos. */
const limpar = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

const TRATAMENTO = '(?:(?:oi|ola|e ai|yui|alice)(?: yui)? )?(?:por favor )?';
const PEDIDOS = [
  // "propostas do laboratório", "me mostra as propostas do lab", "quais as propostas do laboratório da yui", "lista as propostas abertas do laboratório"
  new RegExp(`^${TRATAMENTO}(?:(?:me )?(?:mostra|mostre|manda|lista|liste|ver|veja|quais sao|quais) )?(?:as )?propostas(?: abertas| novas| pendentes)? (?:do|no|de) (?:laboratorio|lab)(?: da yui)?(?: abertas| novas| pendentes)?$`),
  // "o que tem no laboratório", "o que há no laboratório da yui", "o que ficou no lab"
  new RegExp(`^${TRATAMENTO}o que (?:tem|ha|existe|ficou) (?:no|do) (?:laboratorio|lab)(?: da yui)?$`),
  // "tem proposta nova no laboratório?", "tem alguma proposta no lab"
  new RegExp(`^${TRATAMENTO}tem (?:alguma )?proposta(?: nova| aberta)? (?:no|do) (?:laboratorio|lab)(?: da yui)?$`),
];

/** A frase inteira é um pedido para listar as propostas do laboratório? */
export function pedeAsPropostasDoLab(texto) {
  const t = String(texto ?? '');
  if (!t.trim() || t.length > MAX_FRASE * 2) return false;
  const l = limpar(t).replace(/\bpor favor\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (!l || l.length > MAX_FRASE) return false;
  return PEDIDOS.some((re) => re.test(l));
}

/** O texto da lista de propostas abertas (título, projeto, data no fuso do dono). */
export function textoDasPropostasAbertas(propostas, { env = process.env } = {}) {
  const abertas = propostas.filter((p) => p.estado === 'aberta');
  if (!abertas.length) return 'Nenhuma proposta aberta no laboratório.';
  let fmt;
  try { fmt = new Intl.DateTimeFormat('pt-BR', { timeZone: fusoDoDono(env), day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch { fmt = null; }
  const data = (iso) => { const d = new Date(iso); return fmt && !Number.isNaN(d.getTime()) ? fmt.format(d).replace(',', '') : String(iso ?? '').slice(0, 10); };
  const linhas = abertas.slice(0, LISTA_MAX).map((p, i) => `${i + 1}. ${String(p.titulo).replace(/[\p{Cc}\p{Cf}`]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 120)} (${p.projeto}), ${data(p.criadaEm)}${p.sensivel === true ? `, ${AVISO_DE_SEGURANCA}` : ''}`);
  const mais = abertas.length > LISTA_MAX ? `\n[mais ${abertas.length - LISTA_MAX} propostas no app]` : '';
  return `Propostas abertas no laboratório (${abertas.length}):\n${linhas.join('\n')}${mais}\nO diff e a decisão ficam no app.`;
}

/**
 * Pré-rota da DM do dono. `{ handled: false }` = não é com este assunto (ou o laboratório está desligado) e a conversa segue o fluxo normal.
 * @returns {{ handled: boolean, text?: string, kind?: string }}
 */
export function rotearPropostasDoLab({ text, isOwner } = {}, { env = process.env, propostas = null } = {}) {
  let casou = false;
  try {
    if (isOwner !== true || !labLigado(env)) return { handled: false };
    if (!pedeAsPropostasDoLab(text)) return { handled: false };
    casou = true;
    const lista = (propostas ?? criarPropostas({ env })).listar();
    return { handled: true, text: textoDasPropostasAbertas(lista, { env }), kind: 'lab.propostas' };
  } catch {
    // a frase era deste assunto: um erro de leitura não pode cair na IA (ela poderia inventar a lista)
    return casou ? { handled: true, text: 'Não consegui ler as propostas do laboratório agora.', kind: 'lab.propostas' } : { handled: false };
  }
}

// ───────────────────────── "analisa o laboratório" (L3, sob pedido) ─────────────────────────
// O dono pede uma análise pela DM: o CÓDIGO dispara o ciclo AGORA, em segundo plano, e responde na hora; o resumo chega por DM quando acabar.
// Pelo Discord ela só pede a análise e lê o resumo: nesse modo o ciclo SÓ LÊ (anota pendências), não edita nem a cópia; a edição fica no Yui Desktop. Só o dono, só com YUI_LAB=ativo; um ciclo por vez.

const VERBOS_DA_ANALISE = '(?:analisa|analise|analisar|roda|rode|rodar|executa|execute|executar|inicia|inicie|iniciar|comeca|comece|comecar|faz|faca|fazer)';
const PEDIDOS_DE_ANALISE = [
  // "analisa o laboratório", "roda o laboratório agora", "roda o ciclo do laboratório", "faz uma análise no laboratório"
  new RegExp(`^${TRATAMENTO}${VERBOS_DA_ANALISE} (?:(?:o|a|uma|um) )?(?:(?:ciclo|analise|rodada) (?:do|de|no) )?(?:laboratorio|lab)(?: da yui)?(?: agora(?: mesmo)?)?$`),
];
// "analisa o yui no laboratório", "analisa o braga boost no lab agora"
const PEDIDO_DE_PROJETO = new RegExp(`^${TRATAMENTO}(?:analisa|analise|analisar|roda|rode|rodar) (?:o |a )?([a-z0-9][a-z0-9 _-]{0,40}?) (?:no|do|pelo) (?:laboratorio|lab)(?: da yui)?(?: agora(?: mesmo)?)?$`);
const NAO_E_PROJETO = new Set(['laboratorio', 'lab', 'ciclo', 'ciclo do', 'uma analise', 'analise', 'a analise', 'o ciclo']);

/** A frase inteira pede uma análise? @returns {null | { projeto: string|null }} (o nome já no formato dos projetos: minúsculas, hífen) */
export function pedeAnaliseDoLab(texto) {
  const t = String(texto ?? '');
  if (!t.trim() || t.length > MAX_FRASE * 2) return null;
  const l = limpar(t).replace(/\bpor favor\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (!l || l.length > MAX_FRASE) return null;
  if (PEDIDOS_DE_ANALISE.some((re) => re.test(l))) return { projeto: null };
  const m = PEDIDO_DE_PROJETO.exec(l);
  if (m) {
    const nome = m[1].trim().replace(/[ _]+/g, '-');
    if (NAO_E_PROJETO.has(m[1].trim()) || /^(?:o|a|uma?|ciclo|analise)(?:-|$)/.test(nome)) return null;
    return { projeto: nome };
  }
  return null;
}

/** O texto da resposta imediata de cada situação. */
export function textoDaAnalise(r) {
  if (r.ok) return `Comecei a análise (só leitura) de ${r.projeto} no laboratório. Te aviso quando terminar.`;
  if (r.motivo === 'ocupado') return `Já tem uma análise do laboratório rodando${r.projeto ? ` (${r.projeto})` : ''}. Te aviso quando terminar.`;
  if (r.motivo === 'nada-novo') return 'Nenhum projeto do laboratório mudou desde a última análise. Diga qual projeto quer, por exemplo: "analisa o yui no laboratório".';
  if (r.motivo === 'sem-projeto') return 'O laboratório está vazio: nenhuma cópia de projeto foi enviada ainda.';
  if (r.motivo === 'projeto-desconhecido') return `Não achei o projeto ${r.projeto} no laboratório.${r.projetos?.length ? ` Projetos: ${r.projetos.join(', ')}.` : ''}`;
  if (r.motivo === 'indisponivel') return 'O laboratório está indisponível no momento.';
  return 'Não consegui começar a análise do laboratório agora.';
}

/**
 * Pré-rota da DM do dono para o pedido de análise. `{ handled: false }` = não é com este assunto (ou o laboratório está desligado).
 * @param {{ text?: string, isOwner?: boolean }} p
 * @param {{ env?: object, ciclo?: { iniciarSobPedido: Function } }} [o]  (testes) ciclo
 * @returns {{ handled: boolean, text?: string, kind?: string }}
 */
export async function rotearAnaliseDoLab({ text, isOwner } = {}, { env = process.env, ciclo = null } = {}) {
  let casou = false;
  try {
    if (isOwner !== true || !labLigado(env)) return { handled: false };
    const pedido = pedeAnaliseDoLab(text);
    if (!pedido) return { handled: false };
    casou = true;
    const r = await (ciclo ?? cicloDoProcesso(env)).iniciarSobPedido({ projeto: pedido.projeto, somenteAnalise: true });
    return { handled: true, text: textoDaAnalise(r), kind: 'lab.analise' };
  } catch {
    return casou ? { handled: true, text: 'Não consegui começar a análise do laboratório agora.', kind: 'lab.analise' } : { handled: false };
  }
}

// ───────────────────────── a mesma pré-rota no CÉREBRO (cérebro separado, YUI_CEREBRO_EXTERNO=true) ─────────────────────────
// Com o cérebro separado a conversa do Discord é um turno do cérebro (chat.turn): o generateResponse do bot devolve antes das pré-rotas acima, então "propostas do laboratório" e
// "analisa o laboratório" iam para a IA, que podia inventar a lista. O cérebro chama esta função no passo principal (src/cerebro/conversa.js). O ciclo também roda no cérebro: a IA, a fila do worker
// e o estado são daqui, e o resumo sai pela DM do bot (alerts). Mesmas regras de antes: só o dono, só conversa privada, só frase inteira, só com YUI_LAB=ativo.

/**
 * @param {{ ctx?: object, call?: object, texto?: string }} p  o contexto do turno do cérebro
 * @param {{ env?: object, propostas?: object, ciclo?: object }} [o]  (testes) propostas e ciclo falsos
 * @returns {Promise<null | { resposta: string, kind: string }>}  null = não é com este assunto (a conversa segue o fluxo normal)
 */
export async function preRotaDoLabNoCerebro({ ctx, call = {}, texto } = {}, { env = process.env, propostas = null, ciclo = null } = {}) {
  if (!labLigado(env)) return null;
  if (!ctx || ctx.role !== ROLES.OWNER || ctx.memoryScope !== MEMORY_SCOPES.PERSONAL) return null;
  if (call.voice || call.voiceItem || call.voiceInteraction || call.thirdParty || call.chatter) return null;
  const lista = rotearPropostasDoLab({ text: texto, isOwner: true }, { env, ...(propostas ? { propostas } : {}) });
  if (lista.handled) return { resposta: lista.text, kind: lista.kind };
  const analise = await rotearAnaliseDoLab({ text: texto, isOwner: true }, { env, ...(ciclo ? { ciclo } : {}) });
  return analise.handled ? { resposta: analise.text, kind: analise.kind } : null;
}
