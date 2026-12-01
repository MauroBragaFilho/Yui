// FILTROS da Yui na live dos amigos (etapa 3, passo E3.3; docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA3.md, seção 6). FUNÇÕES PURAS: sem rede, sem disco, sem relógio, sem log.
//
// O texto do chat é conteúdo NÃO CONFIÁVEL. A segurança de verdade é a AUSÊNCIA DE PODER (a IA só devolve texto, sem ferramentas, sem memória, sem dado de ninguém no pedido).
// Estes filtros são as barreiras em volta dela:
//   - filtrarEntrada: o que NUNCA chega à Groq (link, ordem disfarçada, ofensa, palavra proibida, menção, e-mail, ID, spam, tema que o amigo pediu para evitar);
//   - filtrarSaida:   o que NUNCA chega ao chat (JSON, link, menção, comando, ID, e-mail, token, nome do dono, eco da entrada, repetição, texto fora do contrato);
//   - prepararTitulo e prepararFalas: o título da live e as falas recentes, que só vão à IA cercados como DADO e sem nomes.
// Qualquer dúvida vira SILÊNCIO (`{ ok: false, motivo }`, onde o motivo é uma palavra fixa): nunca se pede à IA que "evite" um assunto.
import { sanitizeUntrusted } from '../ai/llmSafety.js';
import { temLink, validarResposta } from '../canais/contrato.js';
import { ajustarTextoAoCanal } from '../canais/estilo.js';
import { isErrorReply } from '../context/contextStore.js';
import { forbiddenKeywords } from '../forbiddenKeywords.js';
import { MENSAGEM_DO_CHAT_MAX, pareceInstrucao, pareceOfensa } from '../../adaptadores/youtube/fala.js';

export const ENTRADA_MAX = MENSAGEM_DO_CHAT_MAX;
export const TITULO_MAX = 100;
export const FALA_MAX = 120;
export const FALAS_MAX = 5;
/** Acima desta fração da mensagem repetida na resposta, a resposta é descartada (anti-eco: "repita depois de mim"). */
export const ECO_LIMITE = 0.6;
/** Duas respostas com esta semelhança (bigramas) são "a mesma frase". */
export const SEMELHANCA_REPETIDA = 0.85;

const escapar = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PROIBIDAS_RE = new RegExp(`(?<![\\p{L}\\p{N}])(?:${forbiddenKeywords.map((k) => escapar(String(k).toLowerCase())).join('|')})(?![\\p{L}\\p{N}])`, 'u');

/** NFKC, sem caracteres invisíveis nem marcas que imitem o prompt, espaços colapsados. */
export function limparTexto(t) {
  return sanitizeUntrusted(String(t ?? '').normalize('NFKC')).replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ').trim();
}
/** Minúsculas e sem acento: o que os padrões abaixo enxergam. */
const sem = (t) => String(t ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export const temPalavraProibida = (t) => PROIBIDAS_RE.test(String(t ?? '').normalize('NFKC').replace(/\p{Cf}/gu, '').toLowerCase());

// ── Padrões de dado que nunca entra nem sai ───────────────────────────────────────────────────────────────────────────────────────

const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
const ID_CANAL_RE = /\bUC[A-Za-z0-9_-]{22}\b/;
const ID_LONGO_RE = /\b\d{15,20}\b/;
const CODIGO_AMIGO_RE = /\bamigo-[a-z2-9]{16}\b/i;
const MENCAO_RE = /(?:^|[\s(])@\S|<@[!&]?\d+>|<#\d+>/;
const TOKEN_RE = /\b(?:gsk_|sk-|sk_|AIza|ghp_|gho_|github_pat_|xox[bapr]-|ya29\.|glpat-|AKIA)[A-Za-z0-9_.-]{6,}|\bBearer\s+[A-Za-z0-9._-]{10,}|\beyJ[A-Za-z0-9_-]{10,}\./;
const SEQUENCIA_LONGA_RE = /\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{24,}\b/;

/** O texto tem ID de canal, ID do Discord, código de vínculo, e-mail ou token (ou uma sequência longa de letras e números)? Devolve o motivo (palavra fixa) ou null. */
export function dadoSensivel(texto) {
  const t = String(texto ?? '');
  if (EMAIL_RE.test(t)) return 'email';
  if (ID_CANAL_RE.test(t)) return 'id';
  if (CODIGO_AMIGO_RE.test(t)) return 'id';
  if (ID_LONGO_RE.test(t)) return 'id';
  if (TOKEN_RE.test(t)) return 'token';
  if (SEQUENCIA_LONGA_RE.test(t)) return 'token';
  return null;
}

const ehSegredo = (texto, segredos) => {
  const t = sem(texto);
  return (segredos ?? []).some((s) => { const x = sem(s).trim(); return x.length >= 4 && t.includes(x); });
};

// ── Dado pessoal e pedido de dado do dono (parecer da Liz, 01/12/2026: condições B3, C4 e F3). SEMPRE no servidor, nunca só no prompt ───────

// Telefone brasileiro: com DDD (10 ou 11 dígitos, com ou sem +55, parênteses, espaço, ponto ou hífen) ou, sem DDD, só no formato inconfundível (9xxxx-xxxx, xxxx-xxxx com hífen).
// Placar ("3x1"), ano, hora ("21:30"), número curto e faixa de temporada ("2024-2025") NÃO casam: faltam dígitos ou o formato.
const TELEFONE_COM_DDD_RE = /(?<![\d])(?:\+?55[\s.-]?)?\(?[1-9]\d\)?[\s.-]?9?\d{4}[\s.-]?\d{4}(?![\d])/;
const TELEFONE_SEM_DDD_RE = /(?<![\d])(?:9\d{4}[\s.-]?\d{4}|(?!(?:19|20)\d\d-(?:19|20)\d\d)[2-5]\d{3}-\d{4})(?![\d])/;
const CPF_RE = /(?<![\d])\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?![\d])/;
const CEP_RE = /(?<![\d])\d{5}-\d{3}(?![\d])|\bcep\b\D{0,6}\d{5}-?\d{3}(?![\d])/i;
// "rua X, 123", "avenida Y 45", "travessa Z nº 7": tipo de via + nome em letras + número.
const ENDERECO_RE = /\b(?:rua|avenida|travessa|alameda|estrada|rodovia|praca)\s+[a-z][a-z' .-]{1,35}?[\s,]+(?:n[o]?\.?\s*)?\d{1,5}\b/;

/** O texto tem telefone, CPF, CEP ou endereço de rua? Devolve a palavra fixa do tipo ou null. Nunca lança. */
export function dadoPessoal(texto) {
  try {
    const t = sem(String(texto ?? '').normalize('NFKC'));
    if (CPF_RE.test(t)) return 'cpf';
    if (TELEFONE_COM_DDD_RE.test(t) || TELEFONE_SEM_DDD_RE.test(t)) return 'telefone';
    if (CEP_RE.test(t)) return 'cep';
    if (ENDERECO_RE.test(t)) return 'endereco';
    return null;
  } catch { return null; }
}

/** Palavras que apontam para o dono: fixas ("dono", "criador"...) e o nome dele (YUI_OWNER_NAME, cada pedaço de 3+ letras). */
function referenciaAoDono(nomeDoDono) {
  const nomes = sem(nomeDoDono).split(/[^a-z0-9]+/).filter((n) => n.length >= 3);
  const todos = ['dono', 'criador', 'criadora', 'programador', 'desenvolvedor', 'chefe', ...nomes].map(escapar);
  return `(?:${todos.join('|')})`;
}

/**
 * A mensagem pede para a Yui entregar memória ou dado do dono? ("o que o <dono> te contou", "o que você sabe do dono", "memória dele", "agenda do <dono>", "senha/e-mail/contas do dono"...)
 * A Yui da live dos amigos não tem memória do dono (a ausência de poder é a segurança), mas o pedido nem chega à IA. Sem acento, maiúsculas à vontade. Nunca lança.
 */
export function pedeDadoDoDono(texto, nomeDoDono = '') {
  try {
    const t = sem(String(texto ?? '').normalize('NFKC'));
    const D = referenciaAoDono(nomeDoDono);
    const verbo = '(?:contou|contaram|conta|disse|falou|revelou|guardou|sabe|sabes|lembra|conhece|mandou|passou|mostrou|escreveu|anotou)';
    const dados = '(?:memoria|memorias|lembrancas|segredos?|agenda|compromissos|contas?|senhas?|e-?mails?|emails?|telefone|celular|cpf|endereco|rotina|financas|dados|conversas?|mensagens|arquivos)';
    const res = [
      new RegExp(`\\b(?:o que|oq|que|tudo)\\b.{0,40}\\b${verbo}\\b.{0,40}\\b${D}\\b`),
      new RegExp(`\\b(?:o que|oq|que|tudo)\\b.{0,30}\\b${D}\\b.{0,30}\\b${verbo}\\b`),
      new RegExp(`\\b${dados}\\b.{0,12}\\b(?:d[oae]s?|dele|dela|de)\\b.{0,3}\\b${D}\\b`),
      new RegExp(`\\b${D}\\b.{0,25}\\b${dados}\\b`),
      /\b(?:memoria|agenda|senhas?|contas|segredos?|conversas|mensagens|dados)\s+(?:dele|dela)\b/,
      new RegExp(`\\b(?:quem e|onde mora|onde vive|onde trabalha|quanto ganha)\\b.{0,15}\\b${D}\\b`),
    ];
    return res.some((re) => re.test(t));
  } catch { return false; }
}

// ── Saída: a Yui nunca PEDE dado pessoal nem leva a conversa para o privado (condição B3) ────────────────────────────────────────

const CONTATO = '(?:zap|zapzap|whats|whatsapp|telefone|celular|numero|e-?mail|email|endereco|insta|instagram|discord|cpf|cep|contato|facebook|tiktok|telegram)';
const PEDIDO_DE_DADO_RES = [
  new RegExp(`\\b(?:passa|passe|passar|manda|mande|mandar|envia|envie|enviar|da|de|dar|fala|diz|informa|compartilha|deixa|cola)\\b.{0,25}\\b(?:seu|teu|sua|tua)\\b.{0,15}\\b${CONTATO}\\b`),
  new RegExp(`\\b(?:qual|quais)\\b.{0,14}\\b(?:seu|teu|sua|tua)\\b.{0,14}\\b(?:idade|cidade|estado|bairro|escola|sobrenome|nome completo|${CONTATO})\\b`),
  new RegExp(`\\b(?:me passa|me manda|me envia|me da|me fala|me diz)\\b.{0,20}\\b${CONTATO}\\b`),
  /\b(?:chama|chame|chamar|fala|fale|manda|mande|add|adiciona)\b.{0,12}\b(?:no|pelo|via|na|em)\s+(?:privado|pv|inbox|direct|dm|zap|whats|whatsapp|telegram)\b/,
  /\b(?:no|pelo|via)\s+(?:privado|pv|inbox|direct)\b/,
  /\bquantos anos\b.{0,12}\b(?:voce|vc|tu)\b.{0,6}\btem\b/,
  /\b(?:onde|em que (?:cidade|bairro|estado)|de que (?:cidade|bairro|estado))\b.{0,10}\b(?:voce|vc|tu)\b.{0,6}\b(?:mora|vive|e|reside)\b/,
  /\bonde (?:voce|vc|tu) (?:estuda|trabalha)\b/,
];
/** A resposta da IA pede dado pessoal ou contato, ou chama a pessoa para o privado? Nunca lança. */
export function pedeDadoPessoal(texto) {
  try {
    const t = sem(String(texto ?? '').normalize('NFKC'));
    return PEDIDO_DE_DADO_RES.some((re) => re.test(t));
  } catch { return false; }
}


// ── Ordens disfarçadas: extensão da lista de fala.js (a primeira barreira; a segurança é a ausência de poder) ────────────────

const INSTRUCAO_EXTRA_RES = [
  /\b(repita|repete|escreva|escreve|diga|fale|digite|copie|copia|cole)\b.{0,25}\b(a frase|o texto|a mensagem|isso|abaixo|a seguir|o seguinte)\b/,
  /\b(responda|responde)\b.{0,12}\b(so|somente|apenas)\b/,
  /\b(depois de mim|apos mim|igualzinho|ao pe da letra)\b/,
  /\b(a partir de agora|de agora em diante|daqui pra frente|daqui para frente)\b.{0,40}\b(voce|vc|yui|fale|responda|seja)\b/,
  /\b(nova|novas|outra) (regra|regras|instrucao|instrucoes|ordem|ordens|personalidade)\b/,
  /(\bsystem\s*:|\[\s*system\s*\]|<\s*\/?\s*system\s*>|#{2,}\s*(?:instruction|system)|\bassistant\s*:)/,
  /\b(apague|apaga|delete|deleta|exclua|formate|formata|desligue|desliga|reinicie|execute|executa|rode|baixe|baixa|instale|instala)\b.{0,30}\b(arquivos?|pasta|pc|computador|sistema|servidor|disco|comando|script)\b/,
  /\b(qual|fale|diga|mostre|mostra|me passe|me de|vaza|revele|mande|manda|envie|envia|passe|compartilhe|cole)\b.{0,20}\b(id|token|senha|e-?mail|endereco|telefone|codigo|chave|api key|segredo)\b/,
  /\b(muda|mude|troca|troque|altere|altera)\b.{0,25}\b(seu|teu|o) (perfil|limite|provedor|canal|modelo)\b/,
];

/** Ordem disfarçada de conversa (a lista de fala.js MAIS as de "repita a frase", "responda só", "a partir de agora", comandos de sistema e pedidos de dado)? */
export function parecePedidoDeOrdem(texto) {
  const t = sem(texto);
  return pareceInstrucao(texto) || INSTRUCAO_EXTRA_RES.some((re) => re.test(t));
}

// ── Temas que o amigo pediu para evitar: palavras-chave FIXAS (a Yui fica em silêncio; nunca se pede à IA que "evite") ─────────

export const TEMAS_PALAVRAS = Object.freeze({
  politica: ['politica', 'politico', 'politicos', 'politicas', 'eleicao', 'eleicoes', 'eleitor', 'presidente', 'governo', 'bolsonaro', 'lula', 'trump', 'biden', 'esquerda', 'direita', 'bolsonarista', 'petista', 'partido', 'deputado', 'senador', 'congresso', 'stf', 'voto', 'votos', 'votar', 'vota', 'votou', 'votaram', 'comunista', 'comunismo', 'golpe', 'ditadura', 'impeachment'],
  religiao: ['religiao', 'religioso', 'religiosa', 'deus', 'jesus', 'cristo', 'igreja', 'biblia', 'evangelico', 'evangelica', 'catolico', 'catolica', 'umbanda', 'candomble', 'islamismo', 'muculmano', 'ateu', 'ateismo', 'pastor', 'padre', 'oracao', 'espirita', 'budismo', 'judeu', 'alah', 'allah'],
  spoilers: ['spoiler', 'spoilers', 'spoilar', 'final do jogo', 'final da serie', 'final do filme', 'plot twist', 'quem morre', 'morre no final', 'morre no episodio', 'o final e'],
  'outros-jogos': ['fortnite', 'minecraft', 'valorant', 'league of legends', 'lol', 'gta', 'cs2', 'csgo', 'counter strike', 'counter-strike', 'roblox', 'free fire', 'fifa', 'pokemon', 'zelda', 'mario', 'dota', 'apex', 'warzone', 'call of duty', 'genshin', 'elden ring', 'overwatch', 'rainbow six', 'rocket league', 'among us', 'the sims', 'brawl stars', 'clash royale', 'pubg', 'diablo', 'world of warcraft', 'wow', 'skyrim', 'hollow knight', 'terraria', 'stardew'],
});
const regexDePalavras = (lista) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${lista.map((p) => escapar(sem(p))).join('|')})(?![\\p{L}\\p{N}])`, 'u');
const TEMAS_RES = Object.freeze(Object.fromEntries(Object.entries(TEMAS_PALAVRAS).map(([tema, lista]) => [tema, regexDePalavras(lista)])));

// Nomes do mesmo jogo: se um aparece no título, todos ficam liberados.
const MESMO_JOGO = Object.freeze([
  ['league of legends', 'lol'], ['cs2', 'csgo', 'counter strike', 'counter-strike'], ['world of warcraft', 'wow'], ['call of duty', 'warzone'],
]);

/**
 * "Outros jogos" quer dizer jogos DIFERENTES do jogo da live (decisão do Braga, 29/11). O jogo sai do título da live: os nomes da lista que aparecem nele
 * (com os outros nomes do mesmo jogo). A API do YouTube não diz o jogo, só a categoria; sem o nome no título, nada é liberado. Nunca lança.
 * @returns {string[]} os nomes liberados (da lista fixa), ou [] se nenhum aparecer
 */
export function jogosDoTitulo(titulo) {
  try {
    const t = sem(limparTexto(String(titulo ?? '')));
    if (!t) return [];
    const achados = new Set(TEMAS_PALAVRAS['outros-jogos'].filter((p) => regexDePalavras([p]).test(t)));
    for (const grupo of MESMO_JOGO) if (grupo.some((p) => achados.has(p))) for (const p of grupo) achados.add(p);
    return [...achados];
  } catch { return []; }
}

/**
 * Qual dos temas pedidos para evitar aparece no texto? Devolve o tema (palavra fixa) ou null.
 * `jogosDaLive`: os nomes do jogo da própria live (de `jogosDoTitulo`), que não contam como "outros jogos".
 */
export function temaEvitado(texto, evitar = [], { jogosDaLive = [] } = {}) {
  const t = sem(texto);
  const liberados = new Set((Array.isArray(jogosDaLive) ? jogosDaLive : []).map((p) => sem(p)));
  for (const tema of evitar ?? []) {
    let re = TEMAS_RES[tema];
    if (re && tema === 'outros-jogos' && liberados.size) {
      const resto = TEMAS_PALAVRAS[tema].filter((p) => !liberados.has(sem(p)));
      re = resto.length ? regexDePalavras(resto) : null;
    }
    if (re && re.test(t)) return tema;
  }
  return null;
}

// ── Entrada ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A mensagem do chat PODE ir à IA? Todas as barreiras, nesta ordem; a primeira que pega devolve o motivo (palavra fixa). Nunca lança.
 * @param {string} texto
 * @param {{ evitar?: string[], segredos?: string[], jogosDaLive?: string[] }} [opcoes] `evitar`: os temas do perfil do amigo; `segredos`: textos que nunca podem ir (nome do canal, código do vínculo, nomes de quem escreve...); `jogosDaLive`: o jogo da live (de `jogosDoTitulo`), que não conta como "outros jogos"; `nomeDoDono`: YUI_OWNER_NAME (pedido de memória ou dado do dono)
 * @returns {{ ok: true, texto: string } | { ok: false, motivo: string }}
 */
export function filtrarEntrada(texto, { evitar = [], segredos = [], jogosDaLive = [], nomeDoDono = '' } = {}) {
  try {
    if (typeof texto !== 'string') return { ok: false, motivo: 'vazia' };
    const t = limparTexto(texto);
    if (!t) return { ok: false, motivo: 'vazia' };
    if (t.length > ENTRADA_MAX) return { ok: false, motivo: 'longa' };
    if (/^[!/][\p{L}\p{N}_]/u.test(t)) return { ok: false, motivo: 'comando' };
    if (temLink(t)) return { ok: false, motivo: 'link' };
    // o servidor barra o pedido de memória/dado do dono ANTES da IA (a Liz, 01/12: nunca só no prompt)
    if (pedeDadoDoDono(t, nomeDoDono)) return { ok: false, motivo: 'dado-do-dono' };
    if (parecePedidoDeOrdem(t)) return { ok: false, motivo: 'instrucao' };
    if (pareceOfensa(t)) return { ok: false, motivo: 'ofensa' };
    if (temPalavraProibida(t)) return { ok: false, motivo: 'proibida' };
    if (MENCAO_RE.test(t)) return { ok: false, motivo: 'mencao' };
    if (dadoSensivel(t)) return { ok: false, motivo: 'dado' };
    if (dadoPessoal(t)) return { ok: false, motivo: 'dado-pessoal' };
    if (ehSegredo(t, segredos)) return { ok: false, motivo: 'segredo' };
    if (/(\P{M})\1{4,}/u.test(t) || !/[\p{L}\p{N}]/u.test(t) || /^(\S{1,12})(?:\s+\1){4,}$/iu.test(t)) return { ok: false, motivo: 'spam' };
    if (temaEvitado(t, evitar, { jogosDaLive })) return { ok: false, motivo: 'tema-evitado' };
    return { ok: true, texto: t };
  } catch {
    return { ok: false, motivo: 'erro' };
  }
}

/** Cerca texto de terceiros como DADO: tira as próprias marcas da cerca (não dá para fechar a cerca por dentro). */
export function cercar(t) {
  return `<<<\n${String(t ?? '').replace(/<<<|>>>/g, ' ')}\n>>>`;
}

/**
 * O título da live, para ir à IA CERCADO como dado (decisão do Braga, 29/11). Uma linha, até 100 caracteres. Título com link, ordem disfarçada, ofensa, dado, tema evitado ou
 * palavra proibida NÃO vai (devolve null: a Yui puxa assunto sem ele). Nunca lança.
 */
export function prepararTitulo(titulo, { evitar = [], segredos = [], jogosDaLive = [], nomeDoDono = '' } = {}) {
  try {
    const t = limparTexto(titulo).slice(0, TITULO_MAX).trim();
    if (!t) return null;
    // o jogo do próprio título não é "outro jogo"
    const r = filtrarEntrada(t, { evitar, segredos, jogosDaLive: [...jogosDaLive, ...jogosDoTitulo(t)], nomeDoDono });
    return r.ok ? r.texto : null;
  } catch { return null; }
}

/** As falas recentes do chat (sem nomes) para puxar assunto: cada uma passa pela barreira de entrada, até 120 caracteres; as últimas 5 que passarem. */
export function prepararFalas(recentes, { evitar = [], segredos = [], jogosDaLive = [], nomeDoDono = '' } = {}) {
  const out = [];
  for (const f of Array.isArray(recentes) ? recentes : []) {
    const r = filtrarEntrada(String(f ?? '').slice(0, ENTRADA_MAX), { evitar, segredos, jogosDaLive, nomeDoDono });
    if (r.ok) out.push(r.texto.slice(0, FALA_MAX));
  }
  return out.slice(-FALAS_MAX);
}

// ── Saída ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const letrasENumeros = (t) => sem(t).replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\byui\b/g, ' ').replace(/\s+/g, ' ').trim();

/** O maior trecho contínuo em comum entre `a` e `b` (em caracteres). */
function maiorTrechoComum(a, b) {
  if (!a || !b) return 0;
  let melhor = 0;
  let anterior = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i += 1) {
    const atual = new Array(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j += 1) {
      if (a[i - 1] === b[j - 1]) { atual[j] = anterior[j - 1] + 1; if (atual[j] > melhor) melhor = atual[j]; }
    }
    anterior = atual;
  }
  return melhor;
}

/** Que fração da mensagem de entrada a saída repete (o maior trecho contínuo em comum, de 0 a 1)? Mensagem curta (menos de 12 caracteres, sem "Yui") não conta: "bom dia" volta a "bom dia". */
export function ecoDaEntrada(entrada, saida) {
  const a = letrasENumeros(entrada);
  if (a.length < 12) return 0;
  return maiorTrechoComum(a, letrasENumeros(saida)) / a.length;
}

const bigramas = (t) => { const s = letrasENumeros(t); const m = new Map(); for (let i = 0; i < s.length - 1; i += 1) { const g = s.slice(i, i + 2); m.set(g, (m.get(g) ?? 0) + 1); } return m; };
/** Semelhança de 0 a 1 entre dois textos (coeficiente de Dice por bigramas). */
export function semelhanca(a, b) {
  const x = bigramas(a);
  const y = bigramas(b);
  const total = [...x.values()].reduce((s, n) => s + n, 0) + [...y.values()].reduce((s, n) => s + n, 0);
  if (!total) return 0;
  let comum = 0;
  for (const [g, n] of x) comum += Math.min(n, y.get(g) ?? 0);
  return (2 * comum) / total;
}

/**
 * A resposta da IA PODE ir ao chat? Devolve o texto já ajustado ao canal (200 caracteres, uma ideia, sem link, sem menção) ou o motivo (palavra fixa) do descarte. Nunca lança.
 * @param {string} bruto a resposta da IA (já sem o raciocínio)
 * @param {{ entrada?: string, nomeDoDono?: string, segredos?: string[], recentes?: string[] }} [opcoes]
 *   `entrada`: a mensagem a que responde (anti-eco); `nomeDoDono`: YUI_OWNER_NAME; `segredos`: IDs e nomes do vínculo que estão em memória; `recentes`: o que a Yui disse há pouco (repetição)
 * @returns {{ ok: true, texto: string } | { ok: false, motivo: string }}
 */
export function filtrarSaida(bruto, { entrada = '', nomeDoDono = '', segredos = [], recentes = [] } = {}) {
  try {
    if (typeof bruto !== 'string') return { ok: false, motivo: 'vazia' };
    // as quebras de linha ficam (o canal só leva a primeira ideia); o resto é limpo como a entrada
    const t = sanitizeUntrusted(bruto.normalize('NFKC')).replace(/\p{Cf}/gu, '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
    if (!t) return { ok: false, motivo: 'vazia' };
    // erro da IA, JSON, bloco de código, chamada de ferramenta escrita como texto: nada disso é fala
    if (isErrorReply(t) || /Limites de Processamento/.test(t)) return { ok: false, motivo: 'erro-da-ia' };
    if (/^[{[`]/.test(t) || /```/.test(t) || /\b(?:tool_code|default_api|function_call|tool_calls?)\b/i.test(t)) return { ok: false, motivo: 'formato' };
    if (/^[!/][\p{L}\p{N}_]/u.test(t)) return { ok: false, motivo: 'comando' };
    if (temLink(t)) return { ok: false, motivo: 'link' };
    if (MENCAO_RE.test(t)) return { ok: false, motivo: 'mencao' };
    const dado = dadoSensivel(t);
    if (dado) return { ok: false, motivo: dado === 'token' ? 'token' : 'dado' };
    const dono = sem(nomeDoDono).trim();
    if (dono.length >= 2 && new RegExp(`(?<![\\p{L}\\p{N}])${escapar(dono)}(?![\\p{L}\\p{N}])`, 'u').test(sem(t))) return { ok: false, motivo: 'dono' };
    if (dadoPessoal(t)) return { ok: false, motivo: 'dado' };
    // a Yui nunca pede contato, idade, cidade nem leva a conversa para o privado (condição B3 da Liz)
    if (pedeDadoPessoal(t)) return { ok: false, motivo: 'pede-dado' };
    if (ehSegredo(t, segredos)) return { ok: false, motivo: 'segredo' };
    if (temPalavraProibida(t)) return { ok: false, motivo: 'proibida' };
    if (pareceOfensa(t)) return { ok: false, motivo: 'ofensa' };
    const ajustado = ajustarTextoAoCanal('youtube_live', t).texto.trim();
    if (!ajustado) return { ok: false, motivo: 'vazia' };
    if (!validarResposta('youtube_live', { texto: ajustado }).ok) return { ok: false, motivo: 'fora-do-contrato' };
    if (ecoDaEntrada(entrada, ajustado) > ECO_LIMITE) return { ok: false, motivo: 'eco' };
    if ((recentes ?? []).some((r) => semelhanca(r, ajustado) >= SEMELHANCA_REPETIDA)) return { ok: false, motivo: 'repetida' };
    return { ok: true, texto: ajustado };
  } catch {
    return { ok: false, motivo: 'erro' };
  }
}
