// TRIAGEM LOCAL DO INTERPRETADOR (docs/inteligencia/PLANO_TRIAGEM_INTERPRETADOR_2026-12-01.md): classifica CADA mensagem, por CÓDIGO, no notebook, ANTES de qualquer IA.
// Pura, síncrona, sem rede, sem disco, sem IA, sem log e NUNCA lança.
//
// Categorias (quem decide para onde a mensagem pode ir é o interpretador, pela cadeia de provedores do perfil `interpretar`):
//   generica: comando curto e impessoal do tipo que o interpretador existe para entender (agenda, lembrete, lista, clima...): pode ir a toda a cadeia;
//   pessoal:  tem dado pessoal, segredo, saúde, finanças, família, trabalho, desabafo, nome de terceiro ou texto citado: só a provedor com retenção zero;
//   incerta:  nem uma coisa nem outra (NA DÚVIDA É ESTA): tratada como pessoal.
// `motivos` são códigos fixos (palavras do próprio código), NUNCA trechos do texto.
import { dadoPessoal, dadoSensivel, pedeDadoPessoal } from '../liveAmigos/filtros.js';

export const CATEGORIAS = Object.freeze(['generica', 'pessoal', 'incerta']);
export const GENERICA_MAX_CARACTERES = 120;
export const GENERICA_MAX_PALAVRAS = 16;
/** Só os primeiros caracteres são analisados (texto enorme não pode custar caro; ele nunca é genérico de qualquer jeito). */
const ANALISE_MAX = 5000;

/** Minúsculas e sem acento (o que os padrões enxergam). */
// NFKC leva dígitos largos, sobrescritos e circulados para ASCII; caracteres invisíveis de formato (largura zero etc.) saem, para não partir um número ou uma palavra.
const sem = (t) => String(t ?? '').normalize('NFKC').replace(/\p{Cf}/gu, '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

// ── Gatilhos de PESSOAL (sobre o texto sem acento e em minúsculas) ──────────────────────────────────────────────────────────────

const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
// Palavras que anunciam um identificador (o dado em si pode vir ofuscado ou em outra mensagem): sozinhas já tornam a mensagem `pessoal`.
const IDENTIFICADOR_RE = /\b(?:cpf|rg|cnh|passaporte|telefones?|celular(?:es)?|whats(?:app)?|zap(?:zap)?|endereco|enderecos|cep|e-?mails?|placa|conta bancaria|agencia|moro (?:na|no|em)|rua|avenida|travessa|alameda|rodovia|bairro)\b/;
// Números ofuscados: dígitos Unicode soltos (espaços, pontos, hífens, quebras de linha no meio), máscara (***, xxx) e dígitos escritos por extenso em sequência.
const PALAVRA_DIGITO = '(?:zero|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove)';
const DIGITOS_POR_EXTENSO_RE = new RegExp(String.raw`\b${PALAVRA_DIGITO}(?:[\s,.;:/-]+(?:e\s+)?${PALAVRA_DIGITO}\b){2,}`);
const MASCARA_RE = /[*#•]{2,}|\bx{2,}\b/;
/** Quantidade de dígitos (Unicode, já pós-NFKC) fora de hora e data permitidas. */
const contarDigitos = (n) => (n.replace(HORA_DATA_RE, ' ').match(/\p{Nd}/gu) ?? []).length;
const GATILHOS = [
  ['segredo', /\b(?:senhas?|tokens?|api key|chave (?:de|da|do) api|chave secreta|pin|codigo (?:de )?(?:verificacao|acesso|seguranca)|codigo do banco|pix)\b/],
  ['saude', /\b(?:medic[oa]s?|remedios?|medicamentos?|exames?|doencas?|doente|sintomas?|dor|dores|hospital|internad[oa]s?|psicolog[oa]s?|psiquiatra|terapia|terapeuta|vacinas?|dentista|cirurgia|diagnostico|pressao (?:alta|baixa)|receita medica|consulta medica|(?:a|da|na|minha|sua|uma|essa|nossa) consulta|febre|gripe|gripad[oa]|enjoo|enjoad[oa]|insonia|dormi mal|passando mal|gravida|gravidez)\b/],
  ['financas', /\b(?:salarios?|bancos?|conta (?:bancaria|corrente|poupanca|do banco|de (?:luz|agua|gas|internet|telefone|celular))|contas? a pagar|cartao|cartoes|faturas?|dividas?|devendo|devo|deve|emprestimos?|saldo|boletos?|investimentos?|impostos?|financiamento|r\$|reais)\b|r\$/],
  ['familia', /\b(?:mae|mamae|pai|papai|pais|esposa|marido|namorad[oa]s?|noiv[oa]s?|filh[oa]s?|irma[oa]s?|avo|avos|familia|familiar|familiares|casamento|casad[oa]s?|sogr[oa]s?|tios?|tias?|prim[oa]s?|ex|cunhad[oa]s?|genro|nora)\b/],
  ['trabalho', /\b(?:clientes?|contratos?|processos?|sigilo|sigilos[oa]|confidencial|confidenciais|proposta comercial|demissao|demitid[oa]|chefe|patrao|rh|trabalho|emprego|empresa|colegas?|entrevista)\b/],
  ['intimo', /\b(?:me sinto|me sentindo|triste|tristeza|ansios[oa]s?|ansiedade|deprimid[oa]s?|depressao|chorando|chorar|estressad[oa]s?|estresse|sozinh[oa]s?|solidao|angustia|angustiad[oa]|desabaf\w*|cansad[oa]s? de|com medo|(?:to|tou|estou|ando|acordei|fiquei|me senti) mal|brigue[iu]|brigamos|briga|discuti|discutimos|discussao|terminei|terminamos|separei|separacao|divorcio|morreu|faleceu|falecimento|velorio|enterro|luto|traicao|traiu|ciumes?|sexo|minha vida|problemas? (?:pessoa(?:l|is)|familiar(?:es)?|financeir[oa]s?|conjugais?|conjugal|de saude|de casa|em casa)|(?:meus|minhas|nossos|nossas) problemas?|aquele problema)\b/],
];

const PALAVRAS_GENERICAS_PERMITIDAS = new Set([
  'yui', 'discord', 'steam', 'google', 'youtube', 'spotify',
  'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado', 'domingo', 'segunda-feira', 'terca-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira',
  'janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
]);

/** Menção `@...` ou palavra com inicial maiúscula fora do começo da frase (nome próprio provável) que não esteja na lista curta de genéricas. */
function temTerceiro(texto) {
  if (/(?:^|[\s(])@\S/.test(texto)) return true;
  const re = /[\p{L}][\p{L}\p{N}'-]*/gu;
  let m;
  while ((m = re.exec(texto)) !== null) {
    const palavra = m[0];
    if (!/^\p{Lu}/u.test(palavra)) continue;
    const antes = texto.slice(0, m.index);
    // começo do texto ou da frase (depois de . ! ? ou quebra de linha) não conta
    if (/^[\s"'“‘(\[¿¡>-]*$/.test(antes) || /[.!?\n]["'”’)\]]*\s*[\s"'“‘(\[¿¡-]*$/.test(antes)) continue;
    if (PALAVRAS_GENERICAS_PERMITIDAS.has(sem(palavra))) continue;
    return true;
  }
  return false;
}

/** Linha começando com `>` ou trecho entre aspas com mais de 3 palavras (texto de outra pessoa). */
function temCitacao(texto) {
  if (/^\s*>/m.test(texto)) return true;
  const re = /["“”«]([^"“”«»]*)["“”»]/g;
  let m;
  while ((m = re.exec(texto)) !== null) {
    if (m[1].trim().split(/\s+/).filter(Boolean).length > 3) return true;
  }
  return false;
}

// ── Padrões GENÉRICOS (lista fechada, ligada às capacidades do interpretador) ───────────────────────────────────────────────

const GENERICOS = [
  /\b(?:agenda|compromissos?|reuniao|reunioes|evento|eventos|horarios? livres?|horario livre|estou livre|to livre)\b/,
  /\b(?:lembretes?|me lembra|me lembre|me avisa|me avise|lembra de)\b/,
  /\b(?:coloca|coloque|poe|bota|adiciona|adicione|tira|tire|remove|remova|risca|apaga)\b.{0,50}\b(?:na|da|a|em|nessa|nesta|minha) lista\b/,
  /\b(?:o que|oq) (?:tem|ta|esta|falta) (?:na|nessa|em) lista\b|\b(?:minha|a|ver|mostra|mostre) lista\b|\blista de (?:compras|mercado|tarefas|filmes|jogos)\b/,
  /\b(?:tarefas?|pendencias?|pendentes?|to-?do)\b/,
  /\b(?:clima|chuva|chover|chove|temperatura|previsao do tempo|como (?:ta|esta|vai estar) o tempo|o tempo (?:hoje|amanha|la fora)|vai fazer (?:frio|calor))\b/,
  /\b(?:pesquis[ae]r?|pesquisa|procura|procure|procurar|busca|busque|buscar)\b/,
  /\b(?:o que|oq) (?:voce|vc) (?:sabe|lembra|anotou)\b|\b(?:anota|anote|anotar)\b/,
  // "o que eu tenho amanhã?", "que horas são?", "que dia é hoje?": palavras de tempo SOZINHAS não bastam (elas aparecem em qualquer desabafo)
  /\b(?:o que|oq|que) (?:eu )?tenho (?:hoje|amanha|depois de amanha|(?:essa|esta|nessa|na) semana|pra hoje|pra amanha)\b|\bque horas (?:sao|e)\b|\bque dia (?:e|eh) hoje\b/,
];
/** Cumprimento e conversa curta só contam como genéricos quando são a mensagem INTEIRA (até 4 palavras): "bom dia" sim, "bom dia, hoje acordei..." não. */
const SAUDACAO_RE = /\b(?:oi|ola|opa|e ai|eae|bom dia|boa tarde|boa noite|valeu|vlw|obrigad[oa]|brigad[oa]|kkk+|haha+|tchau|blz|beleza|tudo bem)\b/;
const SAUDACAO_MAX_PALAVRAS = 4;
/** Clima: nome de lugar depois de "em/de/no/na/pra/para" ("vai chover em Cuiabá?", "o tempo em São Paulo") não é nome de terceiro. */
const CLIMA_RE = /\b(?:clima|chuva|chover|chove|temperatura|previsao do tempo|o tempo|frio|calor)\b/;
const LUGAR_NO_CLIMA_RE = /\b(?:em|de|no|na|pra|para)\s+\p{Lu}[\p{L}'-]*(?:\s+(?:(?:do|da|de|dos|das)\s+)?\p{Lu}[\p{L}'-]*)*/gu;

// hora e data permitidas num texto genérico: 8h, 8h30, 10:30, 12/05, 12/05/2026, "dia 5"
const HORA_DATA_RE = /\b\d{1,2}(?:h(?:\d{2})?|:\d{2}| ?(?:horas?|hrs?))\b|\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b|\bdia \d{1,2}(?:\/\d{1,2}(?:\/\d{2,4})?)?\b/g;

/**
 * Classifica a mensagem. Nunca lança.
 * @param {string} texto
 * @returns {{ categoria: 'generica'|'pessoal'|'incerta', motivos: string[] }}
 */
export function triarMensagem(texto) {
  try {
    if (typeof texto !== 'string' || !texto.trim()) return { categoria: 'incerta', motivos: ['sem-texto'] };
    const original = texto.slice(0, ANALISE_MAX);
    const n = sem(original);

    // 2. pessoal: qualquer gatilho
    const motivos = [];
    if (dadoPessoal(original) || dadoSensivel(original) || pedeDadoPessoal(original) || EMAIL_RE.test(original)) motivos.push('identificador');
    const digitos = contarDigitos(n);
    if (IDENTIFICADOR_RE.test(n) || digitos >= 6 || (digitos >= 2 && MASCARA_RE.test(n)) || DIGITOS_POR_EXTENSO_RE.test(n)) { if (!motivos.includes('identificador')) motivos.push('identificador'); }
    for (const [codigo, re] of GATILHOS) if (re.test(n)) motivos.push(codigo);
    if (temTerceiro(CLIMA_RE.test(n) ? original.replace(LUGAR_NO_CLIMA_RE, ' ') : original)) motivos.push('terceiro');
    if (temCitacao(original)) motivos.push('citacao');
    if (motivos.length) return { categoria: 'pessoal', motivos };

    // 3. genérica: TODAS as condições
    const razoes = [];
    const aparado = texto.trim();
    if (texto.length > ANALISE_MAX || aparado.length > GENERICA_MAX_CARACTERES) razoes.push('longo');
    if (aparado.split(/\s+/).filter(Boolean).length > GENERICA_MAX_PALAVRAS) razoes.push('muitas-palavras');
    if (/[\r\n]/.test(aparado)) razoes.push('varias-linhas');
    if (contarDigitos(n) > 0) razoes.push('numero');
    const palavras = aparado.split(/\s+/).filter(Boolean).length;
    const saudacaoSozinha = palavras <= SAUDACAO_MAX_PALAVRAS && SAUDACAO_RE.test(n);
    if (!saudacaoSozinha && !GENERICOS.some((re) => re.test(n))) razoes.push('sem-padrao-generico');
    if (razoes.length === 0) return { categoria: 'generica', motivos: ['padrao-generico'] };
    return { categoria: 'incerta', motivos: razoes };
  } catch {
    return { categoria: 'incerta', motivos: ['erro'] };
  }
}
