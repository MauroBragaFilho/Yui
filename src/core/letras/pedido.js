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
//  - "o que significa a letra de X", "explica", "traduz", "resume": a pessoa quer análise, não o texto da letra: segue para a IA.

export const PEDIDO_MAX_CHARS = 300;
export const BUSCA_MAX = 120;

const fold = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const PALAVRAS_DO_PREFIXO = new Set(`
  oi ola opa ei hey fala salve eai e ai bom boa dia tarde noite yui por favor pf pfv pls please obrigado obrigada vlw valeu
  pode poderia podia poderiam consegue conseguiria sabe saberia voce vc tu da dava dar pra para pro mim me eu nos quero queria preciso precisava gostaria quer vai vamos
  qual quais seria tem tenho teria existe
  manda mande mandar envia envie enviar passa passe passar mostra mostre mostrar acha ache achar procura procure procurar busca busque buscar
  pesquisa pesquise pesquisar encontra encontre encontrar traz traga trazer ve veja ver le leia ler lista liste diz diga fala fale escreve escreva escrever
  cola cole colar copia copie descobre descubra descobrir
  a o as os um uma uns umas aqui ali la agora ja tambem so mesmo mais na no internet web google online net
`.split(/\s+/).filter(Boolean));

// letra(s) de/da/do [a/essa/esta música de/da/do] SUBJETO
const LETRA_RE = /\b(?:letras?|lyrics?)\s+(?:(?:completas?|inteiras?)\s+)?(?:(?:da|do|das|dos)\s+(?:(?:musica|cancao)\s+(?:(?:de|da|do)\s+)?)?|(?:de|of|for)\s+(?:(?:a|essa|esta)\s+(?:musica|cancao)\s+(?:(?:de|da|do)\s+)?)?)(.+)$/d;

// o que a pessoa quer é a análise, não o texto da letra
const ANALISE_RE = /\be\s+(?:depois\s+|tambem\s+)?(?:me\s+)?(?:explic|traduz|traduc|interpret|analis|resum)\w*/;
const TAILS = [
  /\s+e\s+(?:tambem\s+)?(?:me\s+)?(?:envia|envie|enviar|manda|mande|mandar|passa|passe|passar|mostra|mostre|mostrar|cola|cole|colar|traz|traga|trazer)\b.*$/,
  /\s+(?:aqui\s+|ai\s+|ali\s+)?(?:no|na|pelo|pela|por)\s+(?:discord|chat|privado|dm|pv|canal|conversa|mensagem)\b.*$/,
  /\s+(?:pra|para|pro)\s+mim\b.*$/,
  /\s+(?:por favor|pf|pfv|pls|please)\b.*$/,
];
// o que não é um título: "dessa música", "a que está tocando", "uma música qualquer"
const SUJEITO_VAGO = /^(?:dessa|desse|disso|desta|deste|dela|dele|daquela|daquele|essa|esse|ela|ele|aquela|aquele|alguma|algum|algumas|alguns|qualquer|minha|meu|qual|quais)\b|^(?:musicas?|cancao|cancoes)\s*$|^(?:uma?|a|o)?\s*(?:musicas?|cancao)\s+(?:qualquer|pra|para|que|boa|legal|nova|triste|alegre)\b|^que\s+(?:esta|estou|to|ta|tocou|toca|ouvi|ouvindo|acabou|tocando)\b/;

const ASPAS = /["“”«»„]([^"“”«»„]{2,120})["“”«»„]/;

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
  const m = LETRA_RE.exec(folded);
  if (!m || !m.indices?.[1]) return { letra: false, motivo: 'sem-letra' };
  // o que vem antes de "letra": só cumprimento, educação e verbo de pedir
  const antes = folded.slice(0, m.index).split(/[^a-z0-9]+/).filter(Boolean);
  if (!antes.every((p) => PALAVRAS_DO_PREFIXO.has(p))) return { letra: false, motivo: 'nao-e-pedido' };
  const [ini, fim] = m.indices[1];
  const fonte = mesmoTamanho ? clean : folded;
  let sujeito = fonte.slice(ini, fim);
  let sujeitoFold = folded.slice(ini, fim);

  const aspas = ASPAS.exec(sujeito);
  if (aspas) {
    sujeito = aspas[1];
    sujeitoFold = fold(sujeito);
  } else {
    if (ANALISE_RE.test(sujeitoFold)) return { letra: false, motivo: 'analise' };
    // corta no primeiro "?" (o resto é outra frase) e tira o que vem depois da música ("e me envia aqui no discord", "por favor", "pra mim")
    const q = sujeitoFold.indexOf('?');
    if (q >= 0) { sujeito = sujeito.slice(0, q); sujeitoFold = sujeitoFold.slice(0, q); }
    for (let i = 0; i < 4; i += 1) {
      let cortou = false;
      for (const re of TAILS) {
        const t = re.exec(sujeitoFold);
        if (t && sujeitoFold.length === sujeito.length) { sujeito = sujeito.slice(0, t.index); sujeitoFold = sujeitoFold.slice(0, t.index); cortou = true; }
      }
      if (!cortou) break;
    }
  }
  const busca = sujeito.replace(/^[\s"'“”‘’«»,;:.!?-]+|[\s"'“”‘’«»,;:.!?…-]+$/g, '').replace(/\s+/g, ' ').trim();
  const buscaFold = fold(busca);
  if (busca.length < 2 || busca.length > BUSCA_MAX || (buscaFold.match(/[a-z0-9]/g) ?? []).length < 2) return { letra: false, motivo: 'sem-assunto' };
  if (SUJEITO_VAGO.test(buscaFold)) return { letra: false, motivo: 'vago' };
  return { letra: true, busca, motivo: 'ok' };
}
