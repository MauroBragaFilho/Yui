// Laboratório da Yui, pelo Discord (regra do dono, 30/11/2026: "pelo Discord ela só pede análise e lê o resumo, nunca edita").
// Esta fase: a PRÉ-ROTA por código da DM do dono. "propostas do laboratório" e "o que tem no laboratório" listam as propostas ABERTAS (título, projeto, data).
// Sem IA, sem ferramenta, sem arquivo: só a leitura da lista guardada. Só o dono, só com YUI_LAB=ativo; qualquer outra frase segue para o fluxo normal.
// (Pedir uma ANÁLISE do código pelo Discord, com listar/ler/buscar, fica para depois: o caminho de ferramentas do Discord é outro e não é simples de limitar a essas três.)
import { fusoDoDono } from '../fuso.js';
import { labLigado, criarPropostas, AVISO_DE_SEGURANCA } from './servico.js';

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
