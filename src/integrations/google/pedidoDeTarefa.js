// TAREFAS DO JEITO QUE A PESSOA FALA: reconhece por código (sem IA) o pedido de criar ou concluir uma tarefa do Google, e não só "adiciona tarefa no google ...".
//
// O problema: "cria uma tarefa: pagar a luz" não era reconhecido por código e dependia da IA; e "coloca pagar a luz na lista de tarefas" ia para uma lista local
// chamada "tarefas", que nunca aparecia em "minhas tarefas" (que mostra as do Google).
//
//   lerPedidoDeTarefa(texto, agora, fuso) -> null | { tipo: 'tarefa', titulo, prazo } | { tipo: 'tarefas', itens: [{ titulo, prazo }] } | { tipo: 'concluir', titulo }
//   ehPedidoDeTarefa(texto)               -> a frase cria ou conclui uma tarefa?
//   ehListaDeTarefas(nome)                -> "tarefas" / "tarefas do google": o nome da lista que é a do Google
//
// Nada é escrito aqui: o resultado vira a proposta de sempre (o título, o prazo e o "sim" do dono). Na dúvida devolve null e a conversa segue.
import { normChars, parseWhen } from '../../reminders/when.js';
import { chaveDoDia, FUSO_PADRAO } from '../../core/fuso.js';

const MAX_FRASE = 600;
const MAX_ITENS = 10;

const CORTESIA = '(?:(?:oi|ola|ei|opa|por favor|pf|pfv|yui)[\\s,:;!.-]+)*(?:(?:(?:voce|vc)\\s+)?(?:poderia|podia|pode|consegue|conseguiria)\\s+|(?:da|daria)\\s+(?:pra|para)\\s+(?:(?:voce|vc)\\s+)?'
  + '|(?:quero|queria|preciso|gostaria)\\s+que\\s+(?:(?:voce|vc)\\s+)?)?(?:me\\s+)?(?:por favor[\\s,]+)?';
const VERBO = '(?:adiciona|adicione|adicionar|acrescenta|acrescente|acrescentar|cria|crie|criar|coloca|coloque|colocar|anota|anote|anotar|poe|ponha|por|bota|bote|botar|inclui|inclua|incluir|registra|registre|registrar)';
const GOOGLE = '(?:\\s+(?:do|no)\\s+google)?';
const AS_TAREFAS = `(?:a\\s+|as\\s+)?(?:minhas?\\s+)?(?:lista\\s+de\\s+)?tarefas${GOOGLE}`;

// "põe nas minhas tarefas: ligar pro banco", "anota na lista de tarefas: pão, leite"
const RE_DENTRO = new RegExp(`^${CORTESIA}${VERBO}\\s+(?:n[ao]s?|em|pras?|para)\\s+${AS_TAREFAS}(?:\\s*[:,]\\s*|\\s+-\\s+|\\s+|$)(.*)$`, 'd');
// "coloca comprar café nas minhas tarefas", "adiciona pagar a luz na lista de tarefas pra sexta" (o grupo 2 só pode ser o prazo)
const RE_ITEM_DENTRO = new RegExp(`^${CORTESIA}${VERBO}\\s+(.+?)\\s+(?:n[ao]s?|em|pras?|para)\\s+${AS_TAREFAS}\\b(.*)$`, 'd');
// "cria uma tarefa: pagar a luz", "anota a tarefa comprar café", "adiciona uma tarefa pra amanhã: pagar a luz"
const RE_CRIA = new RegExp(`^${CORTESIA}${VERBO}\\s+(?:ai\\s+)?(?:(?:mais\\s+)?uma\\s+|a\\s+|outra\\s+)?(?:nova\\s+|outra\\s+)?tarefa${GOOGLE}(?:\\s*[:,]\\s*|\\s+-\\s+|\\s+|$)(.*)$`, 'd');
// "cria as tarefas: pagar a luz, comprar pão"
const RE_CRIA_VARIAS = new RegExp(`^${CORTESIA}${VERBO}\\s+(?:as\\s+|estas\\s+|essas\\s+|umas\\s+|duas\\s+|tres\\s+)?(?:novas\\s+)?tarefas${GOOGLE}\\s*:\\s*(.*)$`, 'd');
// "nova tarefa: pagar a luz", "tarefa: pagar a luz"
const RE_NOVA = /^(?:yui[\s,:;!-]+)?(?:nova\s+)?tarefa(?:\s+nova)?\s*:\s*(.*)$/d;
const RE_FEITA = new RegExp(`^${CORTESIA}(?:marca|marque|marcar)\\s+(?:a\\s+|minha\\s+)?tarefa\\s+(.+?)\\s+como\\s+(?:concluida|feita|pronta|finalizada)[\\s.!]*$`, 'd');
const RE_BAIXA = new RegExp(`^${CORTESIA}(?:risca|risque|(?:da|de)\\s+baixa\\s+n?a)\\s+(?:a\\s+)?tarefa\\s+(.+)$`, 'd');

// o que parece tarefa mas é de outro assunto: as do Windows, as de fundo da própria Yui (Fase E) e as que só têm número
const RE_OUTRO_ASSUNTO = /^(?:(?:agendada|automatica|recorrente|de fundo)\b|(?:no|do|na|da)\s+(?:windows|agendador|pc|computador|notebook|servidor|sistema|yui)\b|#?\d+\s*[.!?]*$)/;
// "coloca isso nas minhas tarefas": só a conversa sabe o que é "isso"
const RE_VAGO = /^(?:isso|isto|esse|essa|este|esta|aquilo|aquele|aquela|ele|ela|eles|elas|tudo|todos|todas|algo|alguma coisa|uma|um|uma coisa|mais um|mais uma|(?:um|o)\s+(?:lembrete|alarme|aviso|evento|compromisso)|(?:pra|para) mim)(?:\s+(?:ai|la|aqui|tambem))?$/;

const letras = (t) => (String(t ?? '').match(/\p{L}/gu) ?? []).length;
const maiuscula = (t) => (t ? t[0].toLocaleUpperCase('pt-BR') + t.slice(1) : t);
const semMarcador = (l) => l.replace(/^\s*(?:[-*•–]|\d{1,2}[.)])\s+/, '').trim();

// Sobras no fim do título depois de tirar a data e a hora ("Café rápido para", "Aulão nas tarefas de", crase solta): sai tudo, em laço até estabilizar.
// Só sai o que sobra DEPOIS de outra palavra: se o título for uma palavra só, ela fica. Etiqueta entre colchetes ("[TESTE]") nunca é tocada.
const PONTA_SOLTA = /^[\s,;:.!?\-–—"'“”‘’`]+|[\s,;:.!?\-–—"'“”‘’`]+$/g;
const RECIPIENTE_NO_FIM = /\s+(?:nas?|nos?|em)\s+(?:(?:minhas?|meus?|nossas?|nossos?)\s+)?(?:tarefas?|agenda|calend[aá]rio|lista)(?:\s+(?:de|do|da|para|pra))?$/i;
const LIGACAO_NO_FIM = /\s+(?:para|pra|pro|no|na|nos|nas|em|de|do|da|dos|das|a|o|às|as|ao|e|com|dia)$/i;
// "reunião no bloco A", "pagar o MEI e o DAS": em maiúsculas, no meio de um texto que não é todo assim, é do nome
const DO_NOME = (s, achado) => /^\s+\p{Lu}+$/u.test(achado) && /\p{Ll}/u.test(s);
export function tirarSobrasDoTitulo(bruto) {
  let s = String(bruto ?? '').replace(PONTA_SOLTA, '');
  for (let i = 0; i < 12; i += 1) {
    const antes = s;
    for (const re of [RECIPIENTE_NO_FIM, LIGACAO_NO_FIM]) {
      const cortado = s.replace(re, (m) => (DO_NOME(s, m) ? m : '')).replace(PONTA_SOLTA, '');
      if (cortado && /\S\s+\S|\S/.test(cortado)) s = cortado;
    }
    if (s === antes) break;
  }
  return s;
}
/** O título limpo: sem "pra mim", "de", "para eu" no começo, sem aspas em volta e sem pontuação nas pontas. */
function limparTitulo(t) {
  let s = String(t ?? '').trim();
  for (let i = 0; i < 4; i += 1) {
    const antes = s;
    s = s.replace(/^[\s:;,.–—-]+/, '').replace(/[\s:;,.!?–—-]+$/, '');
    s = s.replace(/^(?:pra|para)\s+mim\b[\s:,]*/i, '').replace(/^(?:pra|para)\s+eu\s+/i, '').replace(/^(?:de|do|da|para|pra|que|por favor)\s+/i, '').replace(/\s+(?:por favor|pf|pfv)$/i, '');
    // "pagar a luz, obrigada", "enviar o orçamento, prazo" (22/12), "enviar o orçamento ()"
    s = s.replace(/\s*,\s*(?:por favor|pfvr?|obrigad[oa]|valeu|vlw|ok|okay|blz|beleza|viu|yui|t[aá](?: bom)?)$/i, '').replace(/\s*\(\s*\)$/, '').replace(/\s*[,(]\s*(?:com )?(?:o )?(?:prazo|data limite|vencimento|vence)$/i, '');
    s = s.replace(/^["“'](.+)["”']$/, '$1');
    if (s === antes) break;
  }
  return maiuscula(tirarSobrasDoTitulo(s).trim()).slice(0, 300);
}

/** Um item ("pagar a luz sexta") -> { titulo, prazo } ou null. A hora não existe nas tarefas do Google: só o dia vira prazo; o que se repete fica inteiro no título. */
function lerItem(bruto, now, fuso, prazoDito = null) {
  const corpo = String(bruto ?? '').replace(/^(?:pra|para)\s+(?=amanh|hoje|segunda|ter[cç]a|quarta|quinta|sexta|s[aá]bado|domingo|dia\s)/i, '').trim();
  const n = normChars(corpo).trim().replace(/[\s.!?]+$/, '');
  if (letras(n) < 2 || RE_VAGO.test(n) || RE_OUTRO_ASSUNTO.test(n)) return null;
  let w = parseWhen(corpo, now, { fuso });
  // "pagar o cartão hoje": numa tarefa, só o dia já basta ("ler o jornal de hoje" é o nome)
  if (!w.ok && w.reason === 'sem-horario' && /^hoje\b|(?<!\b(?:de|do|da)\s)\bhoje$/.test(n)) w = parseWhen(`${corpo.replace(/[\s.!?]+$/, '')} às 23:59`, now, { fuso });
  if (w.ok && w.at instanceof Date && !w.repeat && letras(limparTitulo(w.text)) >= 2) return { titulo: limparTitulo(w.text), prazo: prazoDito ?? chaveDoDia(w.at, fuso) };
  const titulo = limparTitulo(corpo);
  return letras(titulo) >= 2 && !RE_VAGO.test(normChars(titulo).trim()) ? { titulo, prazo: prazoDito } : null;
}

/** "pra sexta", "até amanhã", "por favor": o que sobrou depois de "nas minhas tarefas" é só o prazo? @returns {{ ok: boolean, prazo: string|null }} */
function lerSobra(sobra, now, fuso) {
  const s = normChars(sobra).replace(/[\s.!?,;]+$/, '').replace(/^[\s,;]+/, '').replace(/\b(?:por favor|pf|pfv|ta|ok)\b/g, '').replace(/^(?:pra|para|ate|com prazo(?: ate| pra| para| de)?|vence(?: em)?)\s+/, '').trim();
  if (!s) return { ok: true, prazo: null };
  const w = parseWhen(s, now, { fuso });
  if (!w.ok || !(w.at instanceof Date) || w.repeat || letras(w.text) > 0) return { ok: false, prazo: null };
  return { ok: true, prazo: chaveDoDia(w.at, fuso) };
}

function montar(brutos, now, fuso) {
  const vistos = new Set();
  const itens = [];
  for (const b of brutos.slice(0, MAX_ITENS)) {
    const i = lerItem(semMarcador(b), now, fuso);
    if (!i || vistos.has(i.titulo.toLowerCase())) continue;
    vistos.add(i.titulo.toLowerCase());
    itens.push(i);
  }
  if (!itens.length) return null;
  return itens.length === 1 ? { tipo: 'tarefa', ...itens[0] } : { tipo: 'tarefas', itens };
}

/** Lê o pedido. Só leitura do texto. @returns {null | { tipo: 'tarefa', titulo: string, prazo: string|null } | { tipo: 'tarefas', itens: object[] } | { tipo: 'concluir', titulo: string }} */
export function lerPedidoDeTarefa(texto, now = new Date(), fuso = FUSO_PADRAO) {
  const linhas = String(texto ?? '').normalize('NFC').split(/\r?\n/).map((l) => l.trim());
  const original = linhas[0].replace(/^\s*@?yui[\s,:;!-]+/i, '').trim();
  if (!original || original.length > MAX_FRASE) return null;
  const head = normChars(original); // mesmo tamanho do original: o trecho com acento e maiúscula sai pela mesma posição
  if (!/\btarefas?\b/.test(head)) return null;
  const trecho = (m, g = 1) => (m.indices[g] ? original.slice(...m.indices[g]).trim() : '');
  const deBaixo = linhas.slice(1).filter(Boolean);
  const daLista = (corpo, virgula) => [...String(corpo).split(virgula ? /[;,]+/ : /;+/), ...deBaixo].map((x) => x.trim()).filter(Boolean);
  let m;
  if ((m = RE_FEITA.exec(head)) || (m = RE_BAIXA.exec(head))) {
    const titulo = limparTitulo(trecho(m));
    return letras(titulo) >= 2 ? { tipo: 'concluir', titulo } : null;
  }
  if ((m = RE_DENTRO.exec(head))) return montar(daLista(trecho(m), /\blista\s+de\s+tarefas\b/.test(head)), now, fuso);
  if ((m = RE_CRIA_VARIAS.exec(head))) return montar(daLista(trecho(m), true), now, fuso);
  if ((m = RE_CRIA.exec(head)) || (m = RE_NOVA.exec(head))) {
    const corpo = trecho(m);
    if (letras(corpo) >= 2) { const i = lerItem(corpo, now, fuso); return i ? { tipo: 'tarefa', ...i } : null; }
    return corpo ? null : montar(deBaixo, now, fuso); // "cria uma tarefa:" e o resto nas linhas de baixo
  }
  if ((m = RE_ITEM_DENTRO.exec(head))) {
    const sobra = lerSobra(trecho(m, 2), now, fuso);
    if (!sobra.ok) return null;
    const i = lerItem(trecho(m), now, fuso, sobra.prazo);
    return i ? { tipo: 'tarefa', ...i } : null;
  }
  return null;
}

/** A frase cria ou conclui uma tarefa? Quem usa: a Fase D e a porta das listas, para não tomar o pedido antes da porta do Google. */
export const ehPedidoDeTarefa = (texto, now = new Date()) => lerPedidoDeTarefa(texto, now) !== null;

/** O nome de lista que, para o dono, é a lista de tarefas do Google. */
export const ehListaDeTarefas = (nome) => /^(?:as\s+|minhas\s+)?tarefas?(?:\s+do\s+google)?$/.test(normChars(nome).trim());
