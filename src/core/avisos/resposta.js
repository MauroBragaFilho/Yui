// COMO O DONO RESPONDE a uma proposta com poucas opções na DM ("1", "pode passar a 2", "não, obrigado", "pode ser"). Puro: só texto. Quem decide o que fazer é quem chama.
// A resposta pode vir horas depois e a mensagem comum também passa por aqui: o que não é claramente uma resposta volta null, e o que parece resposta mas não diz o quê volta { vaga }.

const FALA_MAX = 120; // mais longo que isto é conversa, não a resposta a "1 ou 2"
const NUMEROS = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, primeir: 1, segund: 2, terceir: 3 };
const ENFEITE_NO_COMECO = /^(?:yui|oi|opa|ah|aa+h*|hu?m+|olha|ok|okay|beleza|blz|certo|cara|mano|entao|ta bom|ta(?! bom$)|acho que|eu acho que) (?=\S)/;
const ENFEITE_NO_FIM = / (?:por favor|por gentileza|pfvr?|pff?|(?:muito )?obrigad[oa]|brigad[oa]|obg|valeu|vlw|ai|ae|entao|mesmo|msm|mano|cara|yui|viu|ta bom|(?<!como |que )ta|blz|beleza|ok|okay|sim|ne|k{2,}|(?:rs)+|(?:ha){2,}h?|(?:he){2,}h?)$/;

/** Minúsculas, sem acento, emoji nem pontuação (ficam ":", "/" e "?": horas, datas e perguntas). Só o joinha vale "ok"; só o "não" em desenho vale "não". */
export function limparFala(texto) {
  const bruto = String(texto ?? '');
  const t = bruto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}:/?]+/gu, ' ').replace(/ *\?+ */g, '? ').replace(/\s+/g, ' ').trim();
  return t || (/[👍👌✅🆗]/u.test(bruto) ? 'ok' : /[👎❌🚫]/u.test(bruto) ? 'nao' : '');
}

/** Tira o que é só educação ou jeito de falar, no começo e no fim ("ok, amanhã, valeu" -> "amanha"). */
export function semEnfeites(t) {
  let s = t;
  for (let antes = ''; antes !== s;) { antes = s; s = s.replace(ENFEITE_NO_COMECO, '').replace(ENFEITE_NO_FIM, '').trim(); }
  return s;
}

const RECUSA = new RegExp(`^(?:${[
  '(?:(?:melhor|agora|por enquanto|por agora|ainda|hoje prefiro que|prefiro que) )?(?:nao|n|nn|nops?|negativo)',
  'nao (?:agora|por enquanto|quero|quero mudar|quero mexer|mexe|mexa|mexer|muda|mude|mudar|altera|altere|faz|faca|faz nada|faz isso|mexe nisso|precisa (?:mexer|mudar))(?: (?:em )?(?:nada|nisso|neles?))?',
  '(?:(?:nao|n) )?(?:pode )?deixa(?:r|e)?(?: (?:ele|eles|isso|tudo|os dois))?(?: (?:assim(?: mesmo)?|como (?:esta|ta|estao|tao|estava|tava|era)|do jeito que (?:esta|ta|estava|tava|era)|quieto|(?:pra|para) la))?',
  '(?:(?:nao|n) )?(?:esquece|nenhum(?:a)?(?: d[oa]s (?:dois|duas))?|nada)',
].join('|')})$`);
const SIM = /^(?:s+(?:i+m+)?|sim (?:pode|claro|quero|isso|faz|faz isso|confirmo|pode fazer)|pode sim|claro que sim|quero sim|com certeza)$/;
const OS_DOIS = /^(?:(.+) )?(?:os dois|as duas|ambos|ambas|todos|todas|tudo|(?:a |o )?1 e (?:a |o )?2)$/;
const ANTES_DE_TODOS = new Set('sim|pode|quero|entao|muda|mude|mudar|passa|passar'.split('|'));
/** "tudo", "tudo, por favor": todas. "tudo ok" e "oi, tudo beleza" também podem ser só um cumprimento. */
const TUDO_MESMO = /(?:^| )tudo(?: (?:sim|por favor|por gentileza|pfvr?|pff?|(?:muito )?obrigad[oa]))*$/;
const SEM_DIZER_QUAL = /^(?:(?:pode|ser|ok|okay|okey|confirma|confirmo|confirmado|beleza|blz|claro|isso|mesmo|quero|certo|ta|bom|fechado|fechou|perfeito|vai|manda|ver|bala|bora|demorou|pa|show|top|otimo|boa|uhum|aham|tanto faz|qualquer (?:um|uma)|voce (?:escolhe|decide|que sabe)|faz|faca|fazer|por mim|nao sei|(?:1|a 1|o 1) ou (?:a |o )?2|hoje nao|nao precisa)(?: |$))+$/;
/** "tira o 2", "sem o 1", "não quero a 2", "cancela o 2", "fica o 1": cita uma opção, mas para deixar de fora ou para outra coisa. Nunca vira a escolha da outra. */
const PARA_FORA = new Set('nao|sem|menos|exceto|fora|deixa|deixar|fica|ficar|mantem|manter|tira|tire|tirar|cancela|cancele|cancelar|apaga|apague|apagar|remove|remova|remover|exclui|exclua|excluir|deleta|deletar'.split('|'));
const NO_MEIO = new Set('quero|pode|marca|marque|mexe|mexa|mexer|em|no|na|so|a|o|opcao|numero|item'.split('|'));
const ITEM = '(?:(?:a|o) )?(?:(?:opcao|numero|item) )?(\\d{1,2}|uma?|dois|duas|tres|quatro|(?:primeir|segund|terceir|ultim)[ao])(?: opcao)?';
const ANTES_DO_ITEM = 'sim|pode ser|pode|entao|quero|prefiro|escolho|faz|faca|vai (?:de|na|no)|fica com|fico com|vamos de|com|so'; // nenhuma destas palavras pode estar também em `verbo`: repetida, a busca dobraria de tempo a cada vez

/**
 * @param {string} fala de `limparFala`
 * @param {{ n: number, verbo: string, segundaEhDia?: boolean }} o `verbo`: o que a pergunta ofereceu fazer, em alternativas de regex ("muda|mude|mudar"); `segundaEhDia`: "a segunda" pode ser o dia
 * @returns {null | { nao: true } | { sim: true } | { verbo: true } | { numero: number } | { invalido: number } | { dois: true } | { vaga: true }}
 */
export function lerResposta(fala, { n, verbo, segundaEhDia = false }) {
  const pergunta = fala.includes('?'); // "1?" não é "1"
  const inteira = fala.replace(/\?/g, ' ').replace(/\s+/g, ' ').trim();
  if (inteira.length > FALA_MAX) return null;
  if (semEnfeites(inteira) === 'tudo' && !TUDO_MESMO.test(inteira)) return { vaga: true };
  const r = ler(inteira, n, verbo, segundaEhDia) ?? ler(semEnfeites(inteira), n, verbo, segundaEhDia);
  return r && pergunta ? { vaga: true } : r;
}

function ler(t, n, verbo, segundaEhDia) {
  if (!t) return null;
  if (RECUSA.test(t)) return { nao: true };
  if (SIM.test(t)) return { sim: true };
  const verbos = verbo.split('|');
  const todos = OS_DOIS.exec(t);
  if (todos && (todos[1]?.split(' ') ?? []).every((p) => ANTES_DE_TODOS.has(p) || verbos.includes(p))) return { dois: true };
  if (new RegExp(`^(?:(?:sim|pode|entao|quero|ja) )*(?:${verbo})(?: (?:ele|ela|isso|esse|essa|la|sim))?$`).test(t)) return { verbo: true };
  const m = new RegExp(`^(?:(?:${ANTES_DO_ITEM}|${verbo}) )*${ITEM}$`).exec(t);
  if (m) {
    const dito = m[1];
    if (/^(?:uma?|duas|segundo)$/.test(dito) && !/(?:opcao|numero|item) |(?:^| )o segundo$/.test(t)) return { vaga: true }; // "só um", "um segundo", "muda um"
    if (dito === 'segunda' && !/opcao/.test(t)) return segundaEhDia && !/a segunda$/.test(t) ? null : { vaga: true }; // a opção ou o dia?
    return escolher(/^\d/.test(dito) ? Number(dito) : dito.startsWith('ultim') ? n : NUMEROS[dito] ?? NUMEROS[dito.slice(0, -1)], n);
  }
  const antes = new RegExp(`^(.+) ${ITEM}$`).exec(t)?.[1].split(' ') ?? [];
  if (PARA_FORA.has(antes[antes[0] === 'pode' ? 1 : 0]) && antes.every((p) => PARA_FORA.has(p) || NO_MEIO.has(p) || verbos.includes(p))) return { vaga: true };
  return SEM_DIZER_QUAL.test(t) ? { vaga: true } : null;
}
const escolher = (numero, n) => (numero >= 1 && numero <= n ? { numero } : { invalido: numero });
