// O pedido de LETRA de música reconhecido por CÓDIGO (princípio do dono: toda função também funciona por conversa, não só por comando).
// Módulo puro: sem Discord, sem rede, sem ler o .env. Frases que valem: "letra da música X", "me manda a letra de X", "qual a letra de X",
// "pesquisa a letra da música X", "letra de Artista - Música", "oi, pode pesquisar a letra da música "Finch - Letter's to You" e me enviar aqui no discord".
//
// Regras:
//  - o texto da busca sai SÓ da mensagem literal do autor (quem chama passa a fala do próprio autor, nunca a fala do modelo nem o histórico);
//  - só pedido DIRETO à Yui, em texto (nada de voz, rádio, anexo, log de terceiros nem ferramentas desligadas), curto, sem link;
//  - o que vem ANTES da palavra "letra" só pode ser cumprimento, educação e verbo de pedir ("oi", "pode", "me manda", "pesquisa"...): qualquer outra palavra
//    ("essa letra", "mudaram a letra", "não quero a letra") não é pedido;
//  - o que vem DEPOIS da música ("e me envia aqui no discord", "por favor", "pra mim") sai da busca; aspas valem como o título exato;
//  - "toca a música X", "coloca X no rádio" e "qual música está tocando" NÃO têm a palavra "letra": nunca chegam aqui (continuam indo para onde iam);
//  - "o que significa a letra de X", "explica", "traduz", "resume": a pessoa quer análise, não o texto da letra: segue para a IA;
//  - cumprimento esticado ("oii", "olaaa", "opaa") vale como o normal (04/12/2026: "oii, pode me passar a letra de X" caía na IA, que recusava).
//
// SEGUIMENTO (04/12/2026): logo depois de um pedido de letra, "e a True Faith?", "e da Banda - Música?" e o "Artista - Música" sozinho (o formato que a
// própria Yui sugere no "não achei") também são pedido de letra. Quem decide se a conversa está em seguimento é o servico.js (o último pedido foi de letra,
// há pouco); aqui só se reconhece a FORMA da fala (`detectarSeguimentoDeLetra`). "e aí?", "e você?", "e a tradução?" e "e o clipe?" não são música.

export const PEDIDO_MAX_CHARS = 300;
export const BUSCA_MAX = 120;
export const LETRA_INTEIRA_MAX_CHARS = 140;

const fold = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const PALAVRAS_DO_PREFIXO = new Set(`
  oi oie ola opa ei hey fala salve eai eae e ai bom boa dia tarde noite yui por favor pf pfv pls please obrigado obrigada vlw valeu
  pode poderia podia poderiam consegue conseguiria sabe saberia voce vc tu da dava dar pra para pro mim me eu nos quero queria preciso precisava gostaria quer vai vamos
  qual quais seria tem tenho teria existe
  manda mande mandar envia envie enviar passa passe passar mostra mostre mostrar acha ache achar procura procure procurar busca busque buscar
  pesquisa pesquise pesquisar encontra encontre encontrar traz traga trazer ve veja ver le leia ler lista liste diz diga fala fale escreve escreva escrever
  cola cole colar copia copie descobre descubra descobrir
  baixa baixe baixar pega pegue pegar puxa puxe puxar dizer ver tenta tente tentar consulta consulte consultar pela pelas cade ta novamente novo
  a o as os um uma uns umas aqui ali la agora ja tambem so mesmo mais na no internet web google online net
`.split(/\s+/).filter(Boolean));

// letra(s) de/da/do [a/essa/esta música de/da/do] SUBJETO
const LETRA_RE = /\b(?:letras?|lyrics?)\s+(?:(?:completas?|inteiras?)\s+)?(?:(?:da|do|das|dos)\s+(?:(?:musica|cancao)\s+(?:(?:de|da|do)\s+)?)?|(?:de|of|for)\s+(?:(?:a|essa|esta)\s+(?:musica|cancao)\s+(?:(?:de|da|do)\s+)?)?)(.+)$/d;

// com o rótulo (21/12/2026): "letra dessa música: X - Y", "letra da música: X", "letra desta canção "X"". Só vale quando o rótulo vem seguido de ":", de aspas
// ou de um "Artista - Música"; o rótulo sai e fica só o assunto. "a letra dessa música" sozinha continua sem assunto.
const LETRA_ROTULO_RE = /\b(?:letras?|lyrics?)\s+(?:(?:completas?|inteiras?)\s+)?(?:(?:dessa|desta|essa|esta|da|a|de)\s+)?(?:musica|cancao)\s*(?::\s*|(?=["“”«„]\s*\S)|\s+(?:(?:de|da|do|dos|das)\s+)?(?!(?:e|eh|foi|era|me|ta|esta|so|tao|muito|nao|fala|tem|ficou|deixa|faz)\b)(?=\S.*\s[-–—]\s\S))(.+)$/d;

// o que vem antes de "letra" só vale depois do último fim de frase (21/12/2026): "olá Yui, tudo bem? me manda a letra de X" confere só "me manda a".
// A vírgula NÃO separa frase ("tudo bem, a letra de X é linda" continua recusada).
const depoisDoFimDeFrase = (s) => {
  let i = -1;
  for (const c of ['.', '!', '?', ';', '…']) i = Math.max(i, s.lastIndexOf(c));
  return s.slice(i + 1);
};

// houve uma frase antes da frase da letra (com letra ou número, não só pontuação)?
const cortouFrase = (bruto, depois) => depois.length < bruto.length && /[a-z0-9]/.test(bruto.slice(0, bruto.length - depois.length));
// o verbo (ou a pergunta) que faz da frase um PEDIDO: "me manda", "pode", "queria", "qual", "tem como", "sabe"... (cumprimento e artigo não contam)
const VERBO_DO_PEDIDO = new Set(`
  pode poderia podia poderiam consegue conseguiria sabe saberia quero queria preciso precisava gostaria qual quais tem teria existe
  manda mande mandar envia envie enviar passa passe passar mostra mostre mostrar acha ache achar procura procure procurar busca busque buscar
  pesquisa pesquise pesquisar encontra encontre encontrar traz traga trazer ve veja ver le leia ler lista liste diz diga fala fale escreve escreva escrever
  cola cole colar copia copie descobre descubra descobrir baixa baixe baixar pega pegue pegar puxa puxe puxar dizer tenta tente tentar consulta consulte consultar
  cade da dar dava
`.split(/\s+/).filter(Boolean));
const temVerboDePedido = (palavras) => palavras.some((p) => VERBO_DO_PEDIDO.has(p) || VERBO_DO_PEDIDO.has(p.replace(/(.)\1+/g, '$1')));

// sem o "de": "letra: X", "letra "X"", "letra Artista - Música" (o separador diz que é música: "letra maiúscula" não passa)
const LETRA_SEM_DE_RE = /\b(?:letras?|lyrics?)(?:\s*:\s*|\s+(?=["“”«„])|\s+(?=\S.*\s[-–—]\s\S))(.+)$/d;

// o que a pessoa quer é a análise, não o texto da letra
// (21/12/2026) também com substantivo: "e a tradução", "e o significado", "e o que significa", "e o que ela quer dizer"
const ANALISE_RE = /\be\s+(?:depois\s+|tambem\s+)?(?:me\s+)?(?:explic|traduz|traduc|interpret|analis|resum)\w*|\be\s+(?:a|o|as|os|sua|seu)\s+(?:traduc|signific|sentido|explicac|interpretac|analise|resumo)\w*|\be\s+o\s+que\s+(?:(?:ela|ele|isso)\s+)?(?:signific|quer\s+dizer)\w*/;
const TAILS = [
  // (21/12/2026) "tem como a letra de X vir inteira?": o jeito de vir não é parte da música
  /\s+(?:vir|vim|sair|chegar)\s+(?:inteira|completa|toda|certinha|aqui)\b.*$/,
  /\s+(?:ser|ficar|estar)\s+(?:mais|menos|maior|menor|melhor|pior)\b.*$/,
  /\s+e\s+(?:tambem\s+)?(?:me\s+)?(?:envia|envie|enviar|manda|mande|mandar|passa|passe|passar|mostra|mostre|mostrar|cola|cole|colar|traz|traga|trazer)\b.*$/,
  /\s+(?:aqui\s+|ai\s+|ali\s+)?(?:no|na|pelo|pela|por)\s+(?:discord|chat|privado|dm|pv|canal|conversa|mensagem)\b.*$/,
  /\s+(?:pra|para|pro)\s+mim\b.*$/,
  /\s+(?:por favor|pf|pfv|pls|please)\b.*$/,
];
// o que não é um título: "dessa música", "a que está tocando", "uma música qualquer"
const SUJEITO_VAGO = /^(?:dessa|desse|disso|desta|deste|dela|dele|daquela|daquele|essa|esse|ela|ele|aquela|aquele|alguma|algum|algumas|alguns|qualquer|minha|meu|qual|quais)\b|^(?:musicas?|cancao|cancoes)\s*$|^(?:uma?|a|o)?\s*(?:musicas?|cancao)\s+(?:qualquer|pra|para|que|boa|legal|nova|triste|alegre)\b|^que\s+(?:esta|estou|to|ta|tocou|toca|ouvi|ouvindo|acabou|tocando)\b/;

const ASPAS = /["“”«»„]([^"“”«»„]{2,120})["“”«»„]/;

// "oii" -> "oi", "olaaa" -> "ola", "opaa" -> "opa": a palavra esticada vale como a normal (a original é conferida antes)
const encurtar = (p) => p.replace(/(.)\1+/g, '$1');
const palavraDoPrefixo = (p) => PALAVRAS_DO_PREFIXO.has(p) || PALAVRAS_DO_PREFIXO.has(encurtar(p));

/**
 * O pedido de letra desta fala?
 * @param {string} text  SÓ a fala do próprio autor
 * @param {{ direct?: boolean, voice?: boolean, radioMode?: boolean, disableTools?: boolean, thirdPartyPrompt?: boolean, hasAttachment?: boolean }} [ctx]
 * @returns {{ letra: boolean, busca?: string, motivo: string }}
 */
export function detectarPedidoDeLetra(text, ctx = {}) {
  const { voice = false, direct = false, radioMode = false, disableTools = false, thirdPartyPrompt = false, hasAttachment = false } = ctx;
  if (typeof text !== 'string' || !text.trim()) return { letra: false, motivo: 'vazio' };
  if (voice || radioMode || disableTools || thirdPartyPrompt || hasAttachment || !direct) return { letra: false, motivo: 'contexto' };
  if (text.length > PEDIDO_MAX_CHARS * 2 || /\n[\s\S]*\n[\s\S]*\n/.test(text)) return { letra: false, motivo: 'tamanho' };
  const clean = text.replace(/<@[!&]?\d+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean || clean.length > PEDIDO_MAX_CHARS) return { letra: false, motivo: 'tamanho' };
  if (/https?:\/\//i.test(clean)) return { letra: false, motivo: 'link' };
  const folded = fold(clean);
  const mesmoTamanho = folded.length === clean.length;
  const m = LETRA_ROTULO_RE.exec(folded) ?? LETRA_RE.exec(folded) ?? LETRA_SEM_DE_RE.exec(folded);
  if (!m || !m.indices?.[1]) return { letra: false, motivo: 'sem-letra' };
  // o que vem antes de "letra" (depois do último fim de frase): só cumprimento, educação e verbo de pedir
  const antesBruto = folded.slice(0, m.index);
  const antesTxt = depoisDoFimDeFrase(antesBruto).replace(/^\s*nao\s*[,.;:!…-]+\s*/, ''); // "não, manda a letra de X" (só com pontuação depois do "não")
  const antes = antesTxt.split(/[^a-z0-9]+/).filter(Boolean);
  // "como" (21/12/2026) só vale em "tem como ..." e em "como é a letra de X"; "como a letra de X termina/é linda" é conversa sobre a letra
  let comoE = false;
  for (let i = 0; i < antes.length; i += 1) {
    if (antes[i] !== 'como' || antes[i - 1] === 'tem') continue;
    if (antes[i + 1] === 'e' || antes[i + 1] === 'seria') { comoE = true; continue; }
    return { letra: false, motivo: 'nao-e-pedido' };
  }
  if (!antes.every((p) => p === 'como' || palavraDoPrefixo(p))) return { letra: false, motivo: 'nao-e-pedido' };
  // (21/12/2026) uma frase ANTES ("nossa! a letra de X é a melhor", "tudo bem? a letra de X fala de quê?") só libera um pedido com verbo de pedir na frase da letra
  if (cortouFrase(antesBruto, antesTxt) && !comoE && !temVerboDePedido(antes)) return { letra: false, motivo: 'nao-e-pedido' };
  const [ini, fim] = m.indices[1];
  const fonte = mesmoTamanho ? clean : folded;
  let sujeito = fonte.slice(ini, fim);
  let sujeitoFold = folded.slice(ini, fim);

  let depoisDaPergunta = '';
  const aspas = ASPAS.exec(sujeito);
  if (aspas) {
    sujeito = aspas[1];
    sujeitoFold = fold(sujeito);
  } else {
    if (ANALISE_RE.test(sujeitoFold)) return { letra: false, motivo: 'analise' };
    // corta no primeiro "?" (o resto é outra frase) e tira o que vem depois da música ("e me envia aqui no discord", "por favor", "pra mim")
    const q = sujeitoFold.indexOf('?');
    if (q >= 0) { depoisDaPergunta = sujeitoFold.slice(q + 1); sujeito = sujeito.slice(0, q); sujeitoFold = sujeitoFold.slice(0, q); }
    for (let i = 0; i < 4; i += 1) {
      let cortou = false;
      for (const re of TAILS) {
        const t = re.exec(sujeitoFold);
        if (t && sujeitoFold.length === sujeito.length) { sujeito = sujeito.slice(0, t.index); sujeitoFold = sujeitoFold.slice(0, t.index); cortou = true; }
      }
      if (!cortou) break;
    }
  }
  // "como é a letra de Creep, fala de quê?" (21/12/2026) é pergunta sobre a letra, não pedido do texto
  // ... e "como é a letra de Creep? fala de quê" também: o "como é" seguido de outra pergunta quer saber da letra
  if (comoE && (sujeito.includes(',') || /[a-z0-9]/.test(depoisDaPergunta))) return { letra: false, motivo: 'nao-e-pedido' };
  const busca = sujeito.replace(/^[\s"'“”‘’«»,;:.!?-]+|[\s"'“”‘’«»,;:.!?…-]+$/g, '').replace(/\s+/g, ' ').trim();
  const buscaFold = fold(busca);
  if (busca.length < 2 || busca.length > BUSCA_MAX || (buscaFold.match(/[a-z0-9]/g) ?? []).length < 2) return { letra: false, motivo: 'sem-assunto' };
  if (SUJEITO_VAGO.test(buscaFold)) return { letra: false, motivo: 'vago' };
  return { letra: true, busca, motivo: 'ok' };
}

// ── a letra INTEIRA da música que já está na conversa (21/12/2026) ──
// "manda a letra toda", "não, eu quero a letra inteira", "me passa a letra dessa música", "e a letra?": a pessoa quer A LETRA, sem dizer qual música.
// Quem sabe qual é a música é o servico.js (a do pedido anterior) ou o bot (a que está tocando ou foi citada no turno). Aqui só se reconhece a FORMA da fala.
const VERBOS_DE_PEDIR = new Set(`
  manda mande mandar envia envie enviar passa passe passar mostra mostre mostrar quero queria preciso gostaria pode poderia podia consegue cola cole colar
  traz traga trazer escreve escreva escrever da dar cade
`.split(/\s+/).filter(Boolean));
const PALAVRA_LETRA = /\b(?:letras?|lyrics?)\b/d;
const INTEIRA = /^(?:toda|inteira|completa|completinha|todinha)\b\s*/;
const REFERENCIA = /^(?:dela|dele|(?:dessa|desta|da)\s+(?:musica|cancao))\b\s*/;

/**
 * A pessoa quer A LETRA da música que já está na conversa, sem dizer qual? ("manda a letra toda", "não, eu quero a letra inteira", "e a letra?")
 * Quem diz a música é outro (servico.js / letrasHandler.js). Quem nomeia a música ("letra de X") é o `detectarPedidoDeLetra`, que vence aqui.
 * @param {string} text  SÓ a fala do próprio autor
 * @param {object} [ctx]  os mesmos sinais de `detectarPedidoDeLetra`
 * @returns {{ letra: boolean, motivo: string, demonstrativo?: boolean }}  `demonstrativo`: disse "dessa música" / "da música" (a que está tocando vem antes
 *   da música anotada da conversa)
 */
export function detectarPedidoDaLetraInteira(text, ctx = {}) {
  if (typeof text !== 'string' || !text.trim()) return { letra: false, motivo: 'vazio' };
  if (!contextoValido(ctx)) return { letra: false, motivo: 'contexto' };
  if (/\n/.test(text.trim())) return { letra: false, motivo: 'tamanho' };
  const clean = text.replace(/<@[!&]?\d+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean || clean.length > LETRA_INTEIRA_MAX_CHARS) return { letra: false, motivo: 'tamanho' };
  if (/https?:\/\//i.test(clean)) return { letra: false, motivo: 'link' };
  if (detectarPedidoDeLetra(text, ctx).letra) return { letra: false, motivo: 'tem-musica' };
  const folded = fold(clean);
  const m = PALAVRA_LETRA.exec(folded);
  if (!m) return { letra: false, motivo: 'sem-letra' };
  // antes de "letra": só o prefixo, depois do último fim de frase; um "não," no começo sai (só com pontuação: "não quero a letra" não vale)
  const antesBrutoI = folded.slice(0, m.index);
  const antesFrase = depoisDoFimDeFrase(antesBrutoI);
  const antesTxt = antesFrase.replace(/^\s*nao\s*[,.;:!…-]+\s*/, '');
  const antes = antesTxt.split(/[^a-z0-9]+/).filter(Boolean);
  if (!antes.every(palavraDoPrefixo)) return { letra: false, motivo: 'nao-e-pedido' };
  // depois de "letra": só inteira, referência, os finais de TAILS e pontuação
  let resto = ` ${folded.slice(m.index + m[0].length).replace(/[\s?!.…,;]+$/, '')}`;
  let corte = resto.length;
  for (const re of TAILS) { const t = re.exec(resto); if (t) corte = Math.min(corte, t.index); }
  // (21/12/2026) "manda a letra pra mim de Creep": a música veio depois do "pra mim"; não é "a da conversa"
  if (corte < resto.length && /\b(?:de|do|da|dos|das|of)\s+(?!(?:mim|musica|cancao|dm|discord|novo)\b)[a-z0-9]/.test(resto.slice(corte))) return { letra: false, motivo: 'tem-mais' };
  resto = resto.slice(0, corte).replace(/^[\s,;:.!?…-]+/, '');
  let inteira = false;
  let referencia = false;
  let demonstrativo = false;
  for (let i = 0; i < 4 && resto; i += 1) {
    const a = INTEIRA.exec(resto);
    const b = !a && REFERENCIA.exec(resto);
    const aqui = !a && !b && /^(?:ai|aqui)\b\s*/.exec(resto);
    if (aqui) { resto = resto.slice(aqui[0].length); continue; }
    if (a) { inteira = true; resto = resto.slice(a[0].length); } else if (b) {
      referencia = true;
      // "dessa música", "da música": costuma ser a que está TOCANDO agora (o status, o player do Desktop), não a da conversa; "dela/dele" é a da conversa
      if (/^d(?:essa|esta|a)\s/.test(b[0])) demonstrativo = true;
      resto = resto.slice(b[0].length);
    } else break;
  }
  if (resto.replace(/[\s,;:.!?…-]+/g, '')) return { letra: false, motivo: 'tem-mais' };
  const verbo = antes.some((p) => VERBOS_DE_PEDIR.has(p) || VERBOS_DE_PEDIR.has(encurtar(p)));
  const eALetra = /^e(?:\s+a)?$/.test(antes.join(' ')) && /\?/.test(clean) && !resto && !inteira && !referencia;
  if (!inteira && !referencia && !verbo && !eALetra) return { letra: false, motivo: 'nao-e-pedido' };
  // uma frase antes ("nossa! a letra toda") só libera com verbo de pedir ou o "e a letra?"
  if (cortouFrase(antesBrutoI, antesFrase) && !verbo && !eALetra) return { letra: false, motivo: 'nao-e-pedido' };
  return { letra: true, motivo: 'letra-inteira', demonstrativo };
}

export const SEGUIMENTO_MAX_CHARS = 140;
export const SEGUIMENTO_MAX_PALAVRAS = 12;
// "e a X", "e o X", "e da X", "e X": o X é a próxima música
const SEGUIMENTO_E = /^e\s+(?:(?:a|o|as|os|da|do|das|dos|de)\s+)?(.+)$/d;
// "Artista - Música" (hífen ou travessão com espaço dos dois lados)
const SEPARADOR = /\s[-–—]\s/;
// primeira palavra que diz que o X não é uma música ("e aí?", "e você?", "e a outra?", "e a tradução?", "e o clipe?")
const COMECO_VAGO = new Set(`
  que qual quais como quando onde quem porque por pq cade voce vc tu eu ele ela eles elas isso isto aquilo
  essa esse esta este essas esses estas estes aquela aquele aquelas aqueles outra outro outras outros mesma mesmo
  mais dai ai agora tambem entao sim nao ok beleza obrigado obrigada valeu vlw depois antes hoje amanha ontem
  a o as os um uma uns umas de do da dos das dele dela deles delas desse dessa disso deste desta nele nela
  meu minha meus minhas seu sua seus suas teu tua tudo nada algo alguma algum vamos bora pode resto
  proxima proximo seguinte anterior primeira primeiro ultima ultimo segunda segundo inteira completa toda
  letra letras musica musicas cancao traducao significado sentido sobre clipe video cifra cifras acorde acordes
  album banda cantor cantora artista autor nome ano historia link
`.split(/\s+/).filter(Boolean));
const ANALISE_NO_SEGUIMENTO = /\b(?:explic|traduz|traduc|interpret|analis|resum|signific)\w*/;
const RISADA = /^(?:k{2,}|(?:ha)+h?|(?:he)+h?|(?:hu)+e?|rs+|ks(?:ks)+k?)$/;

/**
 * A FORMA de um seguimento de pedido de letra ("e a True Faith?", "e da Banda - Música?", "Artista - Música" sozinho). Só vale quando o servico.js
 * sabe que o pedido anterior da mesma conversa foi de letra; sozinha, esta função não decide nada.
 * @param {string} text  SÓ a fala do próprio autor
 * @param {object} [ctx]  os mesmos sinais de `detectarPedidoDeLetra`
 * @returns {{ letra: boolean, busca?: string, motivo: string }}
 */
export function detectarSeguimentoDeLetra(text, ctx = {}) {
  const { voice = false, direct = false, radioMode = false, disableTools = false, thirdPartyPrompt = false, hasAttachment = false } = ctx;
  if (typeof text !== 'string' || !text.trim()) return { letra: false, motivo: 'vazio' };
  if (voice || radioMode || disableTools || thirdPartyPrompt || hasAttachment || !direct) return { letra: false, motivo: 'contexto' };
  if (/\n/.test(text.trim())) return { letra: false, motivo: 'tamanho' };
  const clean = text.replace(/<@[!&]?\d+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean || clean.length > SEGUIMENTO_MAX_CHARS) return { letra: false, motivo: 'tamanho' };
  if (/https?:\/\//i.test(clean)) return { letra: false, motivo: 'link' };
  const folded = fold(clean);
  const mesmoTamanho = folded.length === clean.length;
  const fonte = mesmoTamanho ? clean : folded;
  const e = SEGUIMENTO_E.exec(folded);
  let ini;
  if (e?.indices?.[1]) ini = e.indices[1][0];
  else if (SEPARADOR.test(folded)) ini = 0;
  else return { letra: false, motivo: 'sem-seguimento' };

  let sujeito = fonte.slice(ini);
  let sujeitoFold = folded.slice(ini);
  const aspas = ASPAS.exec(sujeito);
  if (aspas) {
    sujeito = aspas[1];
    sujeitoFold = fold(sujeito);
  } else {
    if (ANALISE_NO_SEGUIMENTO.test(sujeitoFold)) return { letra: false, motivo: 'analise' };
    // "?" no fim é só a pergunta; "?" no meio é outra frase ("e a X? gostei dela")
    const q = sujeitoFold.indexOf('?');
    if (q >= 0) {
      if (sujeitoFold.slice(q).replace(/[\s?!.…]+/g, '')) return { letra: false, motivo: 'outra-frase' };
      sujeito = sujeito.slice(0, q);
      sujeitoFold = sujeitoFold.slice(0, q);
    }
    for (let i = 0; i < 4; i += 1) {
      let cortou = false;
      for (const re of [...TAILS, /\s+tambem\s*$/]) {
        const t = re.exec(sujeitoFold);
        if (t && sujeitoFold.length === sujeito.length) { sujeito = sujeito.slice(0, t.index); sujeitoFold = sujeitoFold.slice(0, t.index); cortou = true; }
      }
      if (!cortou) break;
    }
  }
  const busca = sujeito.replace(/^[\s"'“”‘’«»,;:.!?-]+|[\s"'“”‘’«»,;:.!?…-]+$/g, '').replace(/\s+/g, ' ').trim();
  const buscaFold = fold(busca);
  const palavras = buscaFold.split(/[^a-z0-9]+/).filter(Boolean);
  if (busca.length < 2 || busca.length > BUSCA_MAX || (buscaFold.match(/[a-z0-9]/g) ?? []).length < 2 || palavras.length > SEGUIMENTO_MAX_PALAVRAS) return { letra: false, motivo: 'sem-assunto' };
  if (RISADA.test(palavras.join(''))) return { letra: false, motivo: 'vago' };
  // com "Artista - Música" a primeira palavra pode ser artigo do nome ("O Rappa - Anjos"); sem o separador, ela diz se é música
  if (!SEPARADOR.test(buscaFold) && COMECO_VAGO.has(palavras[0])) return { letra: false, motivo: 'vago' };
  if (SUJEITO_VAGO.test(buscaFold)) return { letra: false, motivo: 'vago' };
  return { letra: true, busca, motivo: 'seguimento' };
}

// ── letra x música (10/12/2026) ──
// A frase de letra que o código não reconhece vai para a IA, que só tem a ferramenta de BAIXAR música: "me manda a letra dessa música" virava MP3. As duas
// funções abaixo só decidem o que a pessoa quer (a letra ou o áudio) quando a IA já escolheu baixar; quem busca é `letraNoLugarDaMusica` (servico.js).
const FALA_EM_LETRA = /\b(?:letras?|lyrics?)\b/;
// "sem letra", "não quero a letra", "com letra", "a que tem a letra ..." e a letra do alfabeto: nada disso é pedido da letra da música
const NAO_E_A_LETRA = /\b(?:sem|com|tem|cuja|nao\s+(?:e|eh|era|quero|queria|preciso|precisa|manda|mande))\s+(?:(?:a|as|da|das|essa|esta)\s+)?(?:letras?|lyrics?)\b|\b(?:primeira|segunda|ultima)\s+letra\b|\bletras?\s+(?:maiuscula|minuscula|inicial|do\s+alfabeto)/;
// o arquivo de áudio junto: "manda o mp3 e a letra", "baixa a música e a letra"
const AUDIO_JUNTO = /\b(?:mp3|m4a|flac|audio)\b|\b(?:musica|faixa|som)\b.*\be\s+(?:(?:me|tambem|depois|manda|mande|envia|envie|passa|passe|mostra|mostre|traz)\s+)*(?:a\s+)?letra|\bletra\s+e\s+(?:a|o)\s+(?:musica|som)\b/;
const PEDE_AUDIO = /\b(?:baix\w*|download\w*|mp3|m4a|flac|audio|toca\w*|toque|ouvir|escutar|radio|arquivo|clipe)\b|\b(?:manda|mande|envia|envie|quero|passa|passe)\s+(?:(?:a|o|as|essa|esse|aquela|ai|aqui|me)\s+)*(?:musicas?|faixa|som|cancao)\b/;

/** A pessoa quer a LETRA da música (e não o áudio)? */
export function querALetra(text) {
  const f = fold(text).replace(/\s+/g, ' ');
  return FALA_EM_LETRA.test(f) && !NAO_E_A_LETRA.test(f) && !AUDIO_JUNTO.test(f);
}

/** A pessoa pediu o ÁUDIO com todas as letras ("baixa", "mp3", "toca", "quero a música X")? */
export function pedeOAudio(text) {
  return PEDE_AUDIO.test(fold(text).replace(/\s+/g, ' '));
}

/** O que a IA pôs na busca da ferramenta de música, sem a palavra "letra": "letra Hurt Johnny Cash" e "a letra da música Hurt" viram só a música. */
export function buscaSemALetra(busca) {
  const b = String(busca ?? '').replace(/\s+/g, ' ').trim().slice(0, PEDIDO_MAX_CHARS);
  const pedido = detectarPedidoDeLetra(b, { direct: true });
  const q = pedido.letra ? pedido.busca : b
    .replace(/^(?:(?:a|as)\s+)?(?:letras?|lyrics?)\s+(?:(?:completas?|inteiras?)\s+)?(?:(?:de|da|do|of)\s+)?(?:(?:m[uú]sica|can[cç][aã]o)\s+)?/i, '')
    .replace(/\s+(?:letras?|lyrics?)$/i, '');
  const limpa = q.replace(/^[\s"'“”‘’«»,;:.!?-]+|[\s"'“”‘’«»,;:.!?…-]+$/g, '').slice(0, BUSCA_MAX).trim();
  return limpa.length < 2 || SUJEITO_VAGO.test(fold(limpa)) ? '' : limpa;
}

export const RESPOSTA_MAX_CHARS = 80;
const ORDINAIS = Object.freeze({ primeira: 1, primeiro: 1, segunda: 2, segundo: 2, terceira: 3, terceiro: 3, quarta: 4, quarto: 4, quinta: 5, quinto: 5, ultima: -1, ultimo: -1 });
// palavras que não escolhem nada na resposta ("a do New Order", "o 2", "pode ser a segunda", "opção 3")
const ENCHIMENTO = new Set(`
  a o as os e da do de das dos no na num numa numero n opcao essa esse pode ser quero queria prefiro manda me mostra
  letra musica cancao versao por favor pf pfv yui ok entao isso eh vai dele dela
`.split(/\s+/).filter(Boolean));
const palavrasDe = (t) => fold(t).split(/[^a-z0-9]+/).filter(Boolean);

// os mesmos sinais de `detectarPedidoDeLetra`: só fala DIRETA à Yui, em texto
export const contextoValido = ({ voice = false, direct = false, radioMode = false, disableTools = false, thirdPartyPrompt = false, hasAttachment = false } = {}) =>
  direct && !voice && !radioMode && !disableTools && !thirdPartyPrompt && !hasAttachment;
const limparResposta = (texto) => {
  if (typeof texto !== 'string' || /\n/.test(texto.trim())) return '';
  const clean = texto.replace(/<@[!&]?\d+>/g, ' ').replace(/\s+/g, ' ').trim();
  return !clean || clean.length > RESPOSTA_MAX_CHARS || /https?:\/\//i.test(clean) ? '' : clean;
};

/**
 * A resposta à pergunta "qual artista?" ("2", "o 2", "a segunda", "New Order", "a do New Order"). Devolve a opção escolhida ou null (a resposta não escolhe
 * nenhuma, ou cabe em mais de uma). Um pedido de letra novo ("letra de Blue Monday do New Order") NUNCA é resposta: quem chama confere antes.
 * @param {string} texto  SÓ a fala do próprio autor
 * @param {Array<{ artista: string }>} opcoes
 * @param {object} [ctx]  os mesmos sinais de `detectarPedidoDeLetra`
 */
export function escolherOpcao(texto, opcoes, ctx = { direct: true }) {
  if (!Array.isArray(opcoes) || !opcoes.length || !contextoValido(ctx)) return null;
  const clean = limparResposta(texto);
  if (!clean) return null;
  const uteisDaResposta = palavrasDe(clean).filter((p) => !ENCHIMENTO.has(p));
  if (!uteisDaResposta.length) return null;
  if (uteisDaResposta.length === 1) {
    const p = uteisDaResposta[0];
    const num = /^(\d{1,2})(?:o|a)?$/.exec(p);
    if (num) { const n = Number(num[1]); return n >= 1 && n <= opcoes.length ? opcoes[n - 1] : null; }
    if (Object.hasOwn(ORDINAIS, p)) { const n = ORDINAIS[p]; return n === -1 ? opcoes.at(-1) : (n <= opcoes.length ? opcoes[n - 1] : null); }
  }
  // o nome do artista: as palavras da resposta estão no nome de UMA opção, ou o nome inteiro está na resposta (que não pode ser muito maior que ele)
  const achadas = opcoes.filter((o) => {
    const a = palavrasDe(o?.artista).filter((p) => !ENCHIMENTO.has(p));
    if (!a.length) return false;
    return uteisDaResposta.every((p) => a.includes(p)) || (a.every((p) => uteisDaResposta.includes(p)) && uteisDaResposta.length <= a.length + 2);
  });
  return achadas.length === 1 ? achadas[0] : null;
}

// a resposta que é conversa, não um artista ("nenhum", "deixa pra lá", "obrigado", "a original")
const NAO_E_ARTISTA = new Set(`
  nenhum nenhuma nada deixa esquece esquecer cancela cancelar para pare nao sim obrigado obrigada valeu vlw ok okay beleza blz tanto faz qualquer
  sei original originais outra outro outras outros todas todos ambas ambos tudo isso essa esse aquela aquele qual quais que quem como onde quando porque
  oi ola opa eai eae yui hmm hum ah ahn uai nossa pera espera
`.split(/\s+/).filter(Boolean));

/**
 * A resposta à pergunta "qual artista?" que traz um artista FORA da lista ("Chitãozinho e Xororó", "a do Johnny Cash"): o nome, para buscar
 * "Artista - Música" com o título da pergunta. null para conversa ("nenhum", "deixa pra lá", "obrigado"), pergunta, risada, frase longa ou link.
 * @param {string} texto  SÓ a fala do próprio autor
 * @param {object} [ctx]  os mesmos sinais de `detectarPedidoDeLetra`
 * @returns {string|null}
 */
export function respostaComoArtista(texto, ctx = { direct: true }) {
  if (!contextoValido(ctx)) return null;
  const clean = limparResposta(texto);
  if (!clean || /[?]/.test(clean)) return null;
  // "a do", "o do", "é a do", "da", "do": a ligação antes do nome sai ("O Rappa" fica como está)
  const nome = clean.replace(/^(?:(?:e|é|eh)\s+)?(?:(?:(?:a|o)\s+)?(?:da|do|de|dos|das)\s+)?/i, '').replace(/[\s"'“”‘’«»,;:.!…-]+$/g, '').replace(/^["'“”‘’«»]+/, '').trim();
  const palavras = palavrasDe(nome);
  if (nome.length < 2 || nome.length > 60 || palavras.length > 6 || (fold(nome).match(/[a-z0-9]/g) ?? []).length < 2) return null;
  if (palavras.some((p) => NAO_E_ARTISTA.has(p)) || RISADA.test(palavras.join(''))) return null;
  return nome;
}

/**
 * A busca já traz o artista com certeza ("Artista - Música")? Então não há "qual artista?" a perguntar. "Música do Artista" NÃO conta: "Garota de Ipanema"
 * também tem o "de"; nesse caso quem decide é a lista do LRCLIB (só o título exato vira opção).
 */
export function temArtistaNaBusca(busca) {
  return SEPARADOR.test(String(busca ?? '').replace(/\s+/g, ' ').trim());
}

/**
 * "Música do Artista" que o LRCLIB não achou ("letter to you do finch"): a mesma busca com o artista na frente ("finch - letter to you"). O LRCLIB
 * não sabe que o "do" é ligação e o trata como parte do artista. Vira no ÚLTIMO "do/da/de" ("Garota de Ipanema do Tom Jobim"). null quando não há o que virar.
 * @param {string} busca
 * @returns {string|null}
 */
export function buscaAlternativa(busca) {
  const b = String(busca ?? '').replace(/\s+/g, ' ').trim();
  if (!b || SEPARADOR.test(b)) return null;
  const m = /^(.+)\s+(?:do|da|de|dos|das|by)\s+(.+)$/i.exec(b);
  if (!m) return null;
  const titulo = m[1].trim();
  const artista = m[2].trim();
  if (titulo.length < 2 || artista.length < 2) return null;
  return `${artista} - ${titulo}`;
}
