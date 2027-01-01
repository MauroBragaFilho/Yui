// O QUE A FALA DELE MANDA GUARDAR, sem IA: nome, gosto e pedido explícito ("lembra que ...", "anota: ...").
//
// Só olha a fala da própria pessoa (nunca a resposta da IA nem saída de ferramenta). Módulo puro: não grava nada.
// Uma lembrança errada é pior que uma perdida: ela volta ao prompt por meses. Por isso a PERGUNTA ("você lembra que dia é hoje?", "o que eu gosto de comer"), o pedido
// NEGADO ("não guarda isso"), a fala dos outros ("ele disse: eu odeio ...") e o que só vale naquela conversa ("eu gosto de você", "hoje eu prefiro ficar em casa") ficam de
// fora. O pedido explícito é o contrário: perdê-lo deixa ela dizer "anotei" sem ter guardado, então ele vale em todas as formas comuns e leva o texto inteiro.
const MAX_FALA = 600;
const MAX_NOTA = 300;
const MAX_GOSTO = 220;

/** Sem acento e em minúsculas, com o MESMO tamanho do original: o índice achado aqui serve para cortar o texto dele. */
const liso = (s) => Array.from(s, (c) => { const b = c.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace('’', "'"); return b.length === c.length ? b : c; }).join('');
/** Corta no último espaço antes do limite e nunca no meio de um emoji. */
function cortar(s, max) {
  const t = s.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const ate = t.lastIndexOf(' ', max);
  return t.slice(0, ate > max * 0.6 ? ate : max).replace(/[\ud800-\udbff]$/, '').trim();
}

// ───────────────────────────── as frases ─────────────────────────────
/** O ponto que não acaba a frase: "Dr. Beto", "Av. Central", "R. 7", "6 a.m. todo dia". */
const RE_ABREVIADO = /(?:^|[\s(])(?:dra?|sra?|srta|profa?|av|r|st|sto|sta|n|no|nro|tel|ap|apto|pg|pag|cap|vol|ed|ex|etc|obs|min|seg|jr|[a-z]|[ap]\.m)\.$/;

/** As frases do texto, com o lugar de cada uma e se é pergunta. */
function frases(plano) {
  const saida = [];
  let de = 0;
  const fecha = (ate, pergunta) => { if (plano.slice(de, ate).trim()) saida.push({ de, ate, pergunta }); de = ate; };
  for (const m of plano.matchAll(/[.!?…]+(?=\s|$)|\n+/g)) {
    const fim = m.index + m[0].length;
    if (m[0][0] === '\n') { if (/(?:\bque|:)\s*$/.test(plano.slice(Math.max(de, m.index - 8), m.index))) continue; fecha(fim, false); continue; }
    if (m[0] === '.' && RE_ABREVIADO.test(plano.slice(Math.max(de, m.index - 8), fim))) continue;
    if (/^(?:\.{2,}|…)$/.test(m[0]) && /^\s+[a-z]/.test(plano.slice(fim, fim + 3))) continue; // "eu gosto de... pizza"
    fecha(fim, m[0].includes('?'));
  }
  fecha(plano.length, false);
  return saida;
}

// ───────────────────────────── o que vem antes ─────────────────────────────
/** Quem disse foi outra pessoa: "ele falou:", "minha chefe disse que". O "eu disse" é dele. */
const RE_DITO = /\b(?:disse|falou|diz|fala|dizia|falava|dizem|falam|disseram|falaram|respondeu|gritou|cantou|canta|escreveu|postou|perguntou|pediu|mandou)(?: (?:assim|pra mim|para mim|pra gente|tipo|que))*\s*[:,]?\s*["“”']?\s*$/;
const ditoPorOutro = (antes) => RE_DITO.test(antes) && !/\beu (?:ja |te |lhe |sempre )*(?:disse|fala|diz)\b[^.]*$/.test(antes);
/** Texto encomendado, tradução e citação: não é ele falando de si. */
const RE_TEXTO_PEDIDO = /\b(?:como (?:se |eu )?(?:diz|fala|escreve|digo|falo|escrevo)|traduz\w*|traducao|escrev[ae]|corrig\w*|reescrev\w*|redacao|tema|titulo|legenda|roteiro|poema|comecando com|comeca com|frase|trecho|verso|letra|refrao|cita(?:cao)?|digamos|finge|imagina|exemplo)\b|["“]\s*$/;

/** Logo antes do gosto: dúvida, condição, pergunta, ou só naquele dia. */
const RE_GOSTO_ANTES = /(?:\b(?:se|nao|nem|quando|caso|talvez|onde|como|(?:sera|acho|acha|acham|pensa|parece|sabe|sabia|o|do|no|ao|jeito|coisas?|tudo|aquilo|aquele|aquela|algo|alguem|unica|unico|mais|musicas?|jogos?|filmes?) que)|\bqua(?:l|is)\b[^,;:]{0,40}|\bque (?:tipo|genero|estilo|musica|jogo|filme|anime|comida)\b[^,;:]{0,30}|\b(?:hoje|agora|amanha|por enquanto|[nd]ess[ea] (?:caso|vez)|[nd]est[ea] (?:caso|vez)|aham|ate parece|nossa|(?:claro|obvio|logico)(?: que)?|ah sim))[\s,]*$/;
/** O gosto que só vale naquela conversa, que é sobre ela, ou que é pergunta sem o sinal. */
const RE_GOSTO_DA_CONVERSA = /^(?:muito |mais |tanto |demais |mesmo |bastante )*(?:(?:de |d)?(?:voce|vc|ti|tu)\b|(?:de )?(?:tudo )?(?:isso|isto|aquilo)\b|d(?:isso|isto|aquilo|ele|ela|eles|elas)\b|d?(?:esse|essa|este|esta|aquele|aquela)s?\b(?! (?:tipo|estilo|genero)\b)|assim\b|(?:de |d?o )?(?:quando|como|que|qual|jeito que|jeito como) |(?:d?o )?(?:seu|teu) (?:jeito|humor|trabalho|estilo)\b|(?:d?a )?(?:sua|tua) (?:voz|resposta|ajuda|companhia|personalidade|ideia)\b|(?:nao )(?:falar|responder|comentar|saber|dizer|contar|opinar)\b|te\b|ser ess[ea]\b|ter que (?:te|voce|vc)\b|d?[oa] (?:ideia|proposta|sugestao|opcao|primeir[oa]|segund[oa]|ultim[oa])\b|(?:mais|muito|demais|tanto|mesmo|tambem|nao)?[\s.!]*$)/;
const RE_GOSTO_INCERTO = /\b(?:quer dizer|nem sei|sei la|so que nao|sqn|hoje|agora|dessa vez|por enquanto|ou nao)\b|[\u{1F644}\u{1F643}]/u;
const RE_RISO = /\bk{3,}|k{4,}|\b(?:ha){2,}|\b(?:rs){2,}|[\u{1F602}\u{1F923}]/u;

/** Logo antes do pedido: o "não", quem lembra é outra pessoa, ou é lembrança de conversa. */
const RE_PEDIDO_NEGADO = /\b(?:nao|nem|nunca|jamais|sem)(?: (?:me|precisa|precisava|quero que|queria que|e pra|era pra|vai|deve|deixa)(?: (?:voce|vc|tu|ela|me))?)*\s*$/;
const RE_NAO_ESQUECE = /\b(?:nao|nunca) (?:se |te |me |va |vai )?esque[cç]\w* (?:de )?$/;
const RE_OUTRO_FAZ = /\b(?:tu|ela|ele|elas|eles|quem|alguem|ninguem|ainda|sempre|ja|onde|como|quando|que|se|(?:isso|isto|aquilo|que) me|a gente)\s*$/;
const RE_VOCE_FAZ = /\b(?:voce|vc|ce)\s*$/;
/** "minha mãe lembra que ...", "o Beto anota que ...": o sujeito é outro. */
const RE_SUJEITO_NOME = /(?:^|[\s,;])(?:o|a|os|as|meus?|minhas?|seus?|suas?|esse|essa|todo|toda|cada) (?:[a-z]+ ){1,3}$/;
const RE_QUERO = /\b(?:quero|queria|preciso|gostaria) que (?:(?:voce|vc|tu) )?$/;
const RE_PEDE = /\b(?:pode|podia|poderia|consegue|da pra|tem como|bora|vamos|favor|nao (?:se )?esque[cç]\w* de)[\s,]*(?:(?:voce|vc|me|ja|por favor|pfv|ai|so)[\s,]*)*$/;
/** Palavras de chamar, que podem vir antes com maiúscula. */
const RE_CHAMA = /^(?:yui|oi|ola|ei|opa|ok|ah|entao|bom|boa|por|favor|agora|ja|so|me|tambem|e|mas|olha|aproveita|beleza|tipo|cara|mano|amor|pode|hey|certo|isso|ai|pfv|please|alias)$/;

// ───────────────────────────── o pedido ─────────────────────────────
const MEIO = "(?:[\\s,]+(?:ai|la|isso|isto|disso|ess[ae](?: (?:informacao|info|dado|detalhe|nota|dica))?|bem|tambem|so|sempre|por favor|pfv|(?:pra|para) (?:mim|sempre)|n?a? ?(?:sua |tua )?(?:memoria|cachola|cabeca)))";
const RE_PEDIDO = new RegExp(`\\b(?:(?<claro>lembr|guard|anot|memoriz)(?<fim>[ae]|ar)(?:-se)?(?<meio>${MEIO}*)|(?<outro>salv|grav|registr)(?<fim2>[ae]|ar)(?<meio2>${MEIO}*)|(?<esquece>(?:nao|nunca) (?:se |te |va )?esque[cç](?:a|e|er)(?: de)?)(?<meio3>))`
  + "(?<liga>\\s+(?:que|q)\\s+|\\s*:\\s*|(?<=\\b(?:ai|isso|isto|mim|memoria|favor))(?:\\s*,\\s+(?=(?:eu|meus?|minhas?|o|a|os|as)\\s)|\\s+(?=(?:eu|meus?|minhas?)\\s))|(?=\\s+(?:meus?|minhas?|o|a|os|as)\\s+[^:.?!,]{2,40}:\\s))", 'g');
/** A pergunta que é um pedido com enfeite: "lembra que sou canhoto, tá?" Sem a vírgula, só o que não pode ser conteúdo ("deu certo" é dele). */
const RE_ENFEITE = /\s*,\s*(?:ta(?: bom)?|ok|okay|beleza|blz|viu|certo|por favor|pfv|pf|hein|ne|combinado|please|yui)\s*[?!.]*\s*$/;
const RE_ENFEITE_DA_PERGUNTA = /\s+(?:ta(?: bom)?|blz|viu|hein|por favor|pfv)\s*\?[?!.\s]*$/;
/** "lembra que dia é", "lembra que eu te falei", "lembra que a gente tava jogando": ele pergunta ou puxa conversa, não conta. */
const RE_CONTEUDO_CONVERSA = new RegExp('^(?:(?:horas?|tipo|genero|musica|filme|jogo|lugar|cor) (?:de |que |e |eh |era |foi |tem |comeca|vai |eu |a gente |ele |ela |voce |vc )|(?:dia|mes|ano|nome) (?:e|eh|era|foi|sao|vai|cai|tem|comeca|eu|a gente|ele|ela|voce|vc)\\b'
  + '|(?:eu |ja )*(?:te|lhe) (?:falei|disse|contei|comentei|mandei|pedi|perguntei|expliquei)\\b|(?:eu |ja )*(?:falei|disse|contei|mandei) (?:pra|para) (?:voce|vc|ti)\\b|(?:voce|vc|tu) (?:me )?(?:falou|disse|prometeu|contou|ficou de|e|eh|era|[a-z]+(?:ou|ava|aste|eu|iu))\\b|ess[ea] [a-z]+ (?:era|foi|tava|estava|tinha)\\b|eu (?:pedi|tava|estava)\\b'
  + '|(?:ontem|anteontem|aquel[ea]|naquel[ea])\\b|a gente (?:ja )?(?:tava|estava|jogou|foi|fez|falou|conversou|viu|riu|ia|tinha|brigou|assistiu)\\b)');
/** "anota aí: quanto é 15% de 80?": a pergunta continua sendo pergunta. */
const RE_CONTEUDO_PERGUNTA = /^(?:quant[oa]s?|qua(?:l|is)|quem|quando|onde|como|por ?que|o que|sera que|cade)\b/;
/** Nada para guardar: só aponta para outra coisa. */
const RE_CONTEUDO_VAZIO = /^(?:(?:isso|isto|ai|aqui|tudo|na (?:sua )?memoria|na lembranca|pra mim|para mim|por favor|pfv|depois|agora|ta|ok|bem|sempre|yui|galera|gente|pessoal|sim|nao)[\s,.!?]*)+$/;

function acharPedido(texto, plano, lista) {
  for (const [i, f] of lista.entries()) {
    const frase = plano.slice(f.de, f.ate);
    for (const m of frase.matchAll(RE_PEDIDO)) {
      const g = m.groups; const antes = frase.slice(0, m.index); const inicio = f.de + m.index + m[0].length;
      const resto = plano.slice(inicio, f.ate); const comSinal = g.liga.includes(':'); const infinitivo = (g.fim ?? g.fim2) === 'ar';
      const pede = RE_PEDE.test(antes) || RE_NAO_ESQUECE.test(antes);
      if (ditoPorOutro(antes) || RE_TEXTO_PEDIDO.test(antes)) continue;
      if (!pede && !g.esquece) {
        if (RE_PEDIDO_NEGADO.test(antes)) continue;
        if (!RE_QUERO.test(antes) && (RE_OUTRO_FAZ.test(antes) || RE_SUJEITO_NOME.test(antes) || (RE_VOCE_FAZ.test(antes) && !(comSinal && g.claro !== 'lembr')))) continue;
        if (infinitivo && antes.trim() && !antes.trim().split(/[\s,]+/).every((p) => RE_CHAMA.test(p))) continue;
        const ultima = texto.slice(f.de, f.de + m.index).match(/([\p{L}]+)\s*$/u)?.[1]; // "Ana lembra que ...": nome próprio logo antes
        if (ultima && /^\p{Lu}/u.test(ultima) && !RE_CHAMA.test(liso(ultima)) && !/^(?:que|voce|vc)$/.test(liso(ultima))) continue;
      }
      if (g.esquece && !/\bq(?:ue)?\b|:/.test(g.liga)) continue; // "não esquece o leite" é lembrete, não memória
      if (g.outro && !g.meio2 && !/\bq(?:ue)?\b/.test(g.liga)) continue; // "salva o arquivo: relatório" não é com a memória
      if (RE_CONTEUDO_CONVERSA.test(resto) || RE_CONTEUDO_VAZIO.test(resto)) continue;
      const enfeite = resto.match(RE_ENFEITE) ?? (f.pergunta ? resto.match(RE_ENFEITE_DA_PERGUNTA) : null);
      if (f.pergunta && !enfeite && (RE_CONTEUDO_PERGUNTA.test(resto) || (!pede && !(comSinal && g.claro !== 'lembr')))) continue;
      // o pedido vale também para as frases seguintes, até a próxima pergunta
      let ate = f.ate; for (const x of lista.slice(i + 1)) { if (x.pergunta) break; ate = x.ate; }
      let conteudo = texto.slice(inicio, enfeite && ate === f.ate ? inicio + enfeite.index : ate);
      if (f.pergunta && pede && ate === f.ate) conteudo = conteudo.replace(/[?!\s]+$/, '');
      conteudo = cortar(conteudo, MAX_NOTA);
      if (conteudo.length >= 4) return conteudo;
    }
  }
  return null;
}

// ───────────────────────────── o nome e o gosto ─────────────────────────────
/** "meu nome é comum", "é complicado de escrever": fala do nome, não diz qual é. */
const RE_NAO_E_NOME = /^(?:(?:comum|feio|bonito|lindo|esse|este|aquele|um|uma|muito|mais|menos|igual|diferente|dificil|complicado|simples|facil|estranho|raro|longo|comprido|curto|grande|pequeno|conhecido|segredo|qual|legal|horrivel|antigo|assim|meio|tao|bem|bastante|nao|so|quase|ruim|bom|normal|composto|outro|errado|certo|italiano|em|de|por|porque|aquilo|isso)\b|[a-z]+ (?:de|pra|para) [a-z]+[aei]r\b)/;
/** "sujo na praça", "citado no texto": nome não tem essas palavras no meio. */
const RE_FRASE_NO_NOME = /\s(?:n[oa]s?|ness[ea]|pra|pro|para|em|com|por|um|uma|k{2,}|que|aqui|la)\b/;
const RE_FIM_DO_NOME = /\s+(?:e\s+(?:eu|minha|meu|tenho|moro|sou|trabalho|quero|gosto|estou|to|nasci|a|o|voce|vc|qual|como)|mas|porque|pois|que|viu|ta|prazer)\b.*$/;

function acharNome(texto, plano, lista) {
  for (const f of lista) {
    const frase = plano.slice(f.de, f.ate);
    for (const m of frase.matchAll(/\b(?:meu nome (?:e|eh)|me chamo)\s+/g)) {
      const antes = frase.slice(0, m.index);
      if (f.pergunta || ditoPorOutro(antes) || RE_TEXTO_PEDIDO.test(antes) || /\b(?:se|que|sera|quando|nao|como|nem)(?: eu)?\s*$/.test(antes)) continue;
      const inicio = f.de + m.index + m[0].length;
      const artigo = texto.slice(inicio).match(/^[oa]\s+(?=\p{Lu})/u)?.[0].length ?? 0; // "meu nome é o Beto"
      if (/^[oa]\s/.test(plano.slice(inicio, f.ate)) && !artigo) continue;
      if (RE_NAO_E_NOME.test(plano.slice(inicio + artigo, f.ate))) continue;
      const nome = texto.slice(inicio + artigo, f.ate).match(/^[\p{L}][\p{L}'’ -]{1,40}/u)?.[0] ?? '';
      const fim = liso(nome).match(RE_FIM_DO_NOME); const limpo = (fim ? nome.slice(0, fim.index) : nome).trim();
      if (limpo.length >= 2 && limpo.split(/\s+/).length <= 5 && !RE_FRASE_NO_NOME.test(liso(limpo))) return `O nome do usuário é ${limpo}.`;
    }
  }
  return null;
}

function acharGosto(texto, plano, lista) {
  for (const f of lista) {
    const frase = plano.slice(f.de, f.ate); const enfeite = f.pergunta ? frase.match(RE_ENFEITE) : null; // "eu prefiro respostas curtas, tá?"
    if (f.pergunta && !enfeite) continue;
    for (const m of frase.matchAll(/\beu\s+(?:(?:realmente|tambem|tb|tbm|so|sempre|ja) )?(?:(?:nao\s+)?(?:gosto|curto)|amo|adoro|prefiro|odeio|detesto)\s+/g)) {
      const antes = frase.slice(0, m.index); const inicio = f.de + m.index + m[0].length; const resto = plano.slice(inicio, f.ate);
      if (ditoPorOutro(antes) || RE_TEXTO_PEDIDO.test(antes) || RE_GOSTO_ANTES.test(antes)) continue;
      if (RE_GOSTO_DA_CONVERSA.test(resto) || RE_GOSTO_INCERTO.test(resto) || RE_RISO.test(resto) || resto.replace(/[.!\s]+$/, '').length < 3) continue;
      const pedido = resto.search(/[,;]\s*(?:e\s+)?(?:yui[,\s]+)?(?:lembr|guard|anot|memoriz)[ae]\b/); // "eu odeio jiló, anota isso": o gosto acaba antes do pedido
      return cortar(texto.slice(f.de + m.index, pedido >= 0 ? inicio + pedido : enfeite ? f.de + enfeite.index : f.ate), MAX_GOSTO);
    }
  }
  return null;
}

// ───────────────────────────── a fala inteira ─────────────────────────────
const semFim = (s) => liso(s).replace(/[\s.!?,;]+$/, '');

/**
 * @param {string} fala  a fala da própria pessoa
 * @returns {{ type: string, content: string, importance: number, source: string, origem: string, pedidoExplicito?: boolean }[]}
 */
export function itensDaFala(fala) {
  const texto = (typeof fala === 'string' ? fala : '').normalize('NFC').replace(/[^\S\n]+/g, ' ').trim().slice(0, MAX_FALA).replace(/[\ud800-\udbff]$/, '');
  if (!texto) return [];
  const plano = liso(texto); const lista = frases(plano);
  const item = (type, content, importance, extra = {}) => ({ type, content, importance, source: 'discord-auto', origem: 'dono_disse', ...extra });
  const nome = acharNome(texto, plano, lista); const gosto = acharGosto(texto, plano, lista); const pedido = acharPedido(texto, plano, lista);
  const itens = [];
  if (nome) itens.push(item('fact', nome, 4));
  if (gosto) itens.push(item('preference', gosto, 2));
  if (pedido) {
    // o gosto dito dentro do pedido não vira outra lembrança: fica o texto maior, e continua sendo um pedido
    const p = semFim(pedido); const igual = itens.findIndex((x) => x.type === 'preference' && (semFim(x.content).includes(p) || p.includes(semFim(x.content))));
    if (igual < 0) itens.push(item('note', pedido, 3, { pedidoExplicito: true }));
    else if (semFim(itens[igual].content).includes(p)) itens[igual].pedidoExplicito = true;
    else itens[igual] = item('note', pedido, 3, { pedidoExplicito: true });
  }
  return itens;
}
