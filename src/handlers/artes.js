// Artes melhores (YUI_ARTES, padrão DESLIGADA; 27/12/2026). Módulo puro: sem Discord, sem rede, sem ler o .env no import.
//
// O que mora aqui (testado em tests/test-artes.js):
//  - a chave (`artesLigadas`);
//  - o FORMATO pelo tipo de arte: banner, capa e wallpaper deitados; pôster e cartaz em pé; avatar e logo quadrados; celular em pé;
//  - o SEGUIMENTO logo depois de uma arte: "refaz", "faz de novo", "outra" (mesmo pedido, imagem nova) e "muda o fundo pra azul",
//    "agora de noite", "mais realista" (o pedido anterior + o ajuste). A última arte de cada pessoa em cada canal fica só na MEMÓRIA do
//    processo, por 15 minutos: nunca vai para o disco, para o log nem para a auditoria;
//  - o PEDIDO ao gerador (`planejarArte`): uma descrição em inglês, em frases, com o texto que a pessoa quer escrito na arte mantido
//    como ela escreveu. Quem chama passa a função que fala com a IA (`melhorar`); se ela falhar, vale o texto da própria pessoa.
//
// Regras de segurança:
//  - o texto da pessoa é DADO: o código só recorta e junta, nunca interpreta ordens dentro dele;
//  - o seguimento só vale para pedido DIRETO à Yui, em texto, curto, sem link e sem anexo (as mesmas regras da Porta I);
//  - "refaz" e os ajustes soltos ("agora...", "mais...") só valem na mensagem SEGUINTE à arte; depois de outra conversa no meio, só
//    quando a frase cita a arte ("muda o fundo da imagem");
//  - o detector é FECHADO de propósito: a frase inteira tem de caber numa forma conhecida; na dúvida devolve null e a fala segue para
//    a conversa de sempre (o modelo ainda pode chamar a ferramenta). Gerar uma imagem que ninguém pediu é pior do que deixar de
//    pegar um ajuste. Palavra livre só vale quando está no pedido da arte anterior ("troca a cor do carro");
//  - o filtro de conteúdo impróprio continua sendo o do despachante, que olha o pedido final E o texto original da pessoa.
import { fold, stripAddressing, pickCreativePrompt, sanitizeEnhancedPrompt } from './imageIntent.js';

/** A chave: `true` liga o gerador novo, o formato pelo tipo de arte e o seguimento. Lida a cada pedido. */
export function artesLigadas(env = process.env) {
    return String(env?.YUI_ARTES ?? 'false').trim().toLowerCase() === 'true';
}

// Tudo neste arquivo é comparado SEM acento e em minúsculas (o \b do JavaScript só entende ASCII).
const baixo = (t) => fold(t).toLowerCase();
const ARTE_NOMES = '(?:imagem|imagens|artes?|desenhos?|fotos?|ilustrac(?:ao|oes)|banners?|wallpapers?|logos?|logotipos?|posters?|capas?|thumbnails?|thumbs?|miniaturas?|figurinhas?|cartaz|cartazes)';

// ── Formato pelo tipo de arte ────────────────────────────────────────────────────────────────────────────────────────────────

export const FORMATOS_DA_ARTE = Object.freeze({
    quadrado: Object.freeze({ nome: 'quadrado', width: 1024, height: 1024, descricao: 'square composition' }),
    deitado: Object.freeze({ nome: 'deitado', width: 1280, height: 720, descricao: 'wide 16:9 composition' }),
    em_pe: Object.freeze({ nome: 'em_pe', width: 720, height: 1280, descricao: 'tall 9:16 composition' }),
    cartaz: Object.freeze({ nome: 'cartaz', width: 832, height: 1248, descricao: 'tall 2:3 poster composition' }),
});

// Orientação que vale em QUALQUER lugar da frase: não se confunde com o assunto.
const SEMPRE = Object.freeze([
    [/\b(?:horizontal|widescreen)\b/, 'deitado'],
    [/\bvertical\b/, 'em_pe'],
    [/\b(?:pra|para|pro)\s+(?:o\s+|os\s+)?(?:meu\s+|seu\s+)?(?:celular|telefone|smartphone|iphone|story|stories|reels?|shorts|tiktok)\b/, 'em_pe'],
    [/\btela de bloqueio\b|\b(?:wallpaper|papel de parede|fundo de tela)\s+d[eo]\s+(?:meu\s+)?(?:celular|telefone|iphone)\b/, 'em_pe'],
    [/\bformato quadrado\b/, 'quadrado'],
    [/\b(?:formato|modo|orientacao)\s+(?:deitad[oa]|paisagem)\b/, 'deitado'],
    [/\b(?:formato|modo|orientacao)\s+(?:em pe|retrato)\b/, 'em_pe'],
]);
// Palavras que também descrevem o ASSUNTO ("um gato deitado", "um homem em pé", "um robô quadrado", "um gato mexendo no celular"):
// só contam ANTES do assunto ("gera uma imagem deitada de...") ou quando o ajuste é só a orientação ("refaz deitado").
const NA_CABECA = Object.freeze([
    [/\bquadrad[oa]s?\b/, 'quadrado'],
    [/\b(?:deitad[oa]s?|paisagem)\b/, 'deitado'],
    [/\b(?:em pe|retrato|celular|story|stories|reels?|shorts|tiktok)\b/, 'em_pe'],
]);
// As proporções em número também aparecem em texto de arte ("FLAMENGO 1x1 VASCO"): só valem antes da palavra que anuncia o texto.
const PROPORCAO = Object.freeze([
    [/\b(?:16:9|16x9|21:9)\b/, 'deitado'],
    [/\b(?:9:16|9x16)\b/, 'em_pe'],
    [/\b(?:1:1|1x1)\b/, 'quadrado'],
]);
const achar = (lista, t) => { const item = lista.find(([re]) => re.test(t)); return item ? FORMATOS_DA_ARTE[item[1]] : null; };
// O que vai ESCRITO na arte não diz o formato ("com a frase "corre pro TikTok"", "com o título Jogando na vertical"): vale o que vem
// antes da palavra que anuncia o texto e, depois dela, só um trecho separado por vírgula no fim ("..., formato vertical").
function formatoDito(t) {
    const tudo = semAspas(t);
    const antes = foraDoTexto(t);
    const virgula = tudo.lastIndexOf(',');
    const depois = antes.length < tudo.length && virgula >= antes.length ? tudo.slice(virgula + 1) : '';
    return achar(SEMPRE, antes) ?? achar(PROPORCAO, antes) ?? achar(SEMPRE, depois);
}

// O tipo da arte. Os compostos valem quando começam antes do assunto ("faz uma capa de álbum de rock"); os simples, só na cabeça
// do pedido ("um herói de capa vermelha" e "um homem segurando um cartaz" são assunto, não tipo). A ordem importa.
const TIPOS_COMPOSTOS = Object.freeze([
    [/\bcapas? d[eo] (?:album|disco|single|playlist|ep)\b/, 'quadrado', 'album cover art'],
    [/\bcapas? d[eo] (?:livro|revista|ebook|e-book|caderno|dvd|jogo)\b/, 'cartaz', 'cover art'],
    [/\bfotos? de perfil\b/, 'quadrado', 'profile picture'],
]);
const TIPOS_SIMPLES = Object.freeze([
    [/\b(?:pfp|avatar|avatares)\b/, 'quadrado', 'profile picture'],
    [/\b(?:logo|logos|logotipo|logotipos)\b/, 'quadrado', 'logo'],
    [/\b(?:figurinhas?|stickers?)\b/, 'quadrado', 'sticker'],
    [/\b(?:posters?|cartaz|cartazes|flyers?|panfletos?)\b/, 'cartaz', 'poster'],
    [/\b(?:thumbnails?|thumbs?|miniaturas?)\b/, 'deitado', 'video thumbnail'],
    [/\b(?:banners?|cabecalhos?|header)\b/, 'deitado', 'promotional banner'],
    [/\b(?:wallpapers?|papel de parede|papeis de parede)\b/, 'deitado', 'wallpaper'],
    [/\bcapas?\b/, 'deitado', 'cover image'],
]);

/**
 * O formato da arte pelo que a pessoa escreveu.
 * @param {string} fala a frase inteira ("gera um banner de um carro roxo")
 * @param {string} [assunto] o assunto já recortado ("um carro roxo"); o tipo e a orientação ambígua só valem ANTES dele
 * @returns {{ nome: string, width: number, height: number, descricao: string, tipo: string|null }}
 */
export function formatoDaArte(fala, assunto = '') {
    const t = baixo(fala).replace(/\s+/g, ' ').trim();
    const a = baixo(assunto).replace(/\s+/g, ' ').trim();
    const corte = a ? t.lastIndexOf(a) : -1;
    // sem assunto (pedido vago) ou assunto não achado: a frase inteira. A orientação colada ao nome da arte abre o assunto recortado
    // ("gera uma imagem DEITADA de um castelo", "faz um banner QUADRADO da loja"): essa primeira palavra ainda é cabeça.
    const colada = corte >= 0 ? (/^(?:deitad[oa]s?|paisagem|em pe|retrato|quadrad[oa]s?)\b/.exec(a)?.[0] ?? '') : '';
    const cabeca = corte >= 0 ? `${t.slice(0, corte)}${colada}` : t;
    const fim = corte >= 0 ? corte : Infinity;
    let tipo = null;
    for (const [re, formato, nome] of TIPOS_COMPOSTOS) {
        const m = re.exec(t);
        if (m && m.index < fim) { tipo = [formato, nome]; break; }
    }
    if (!tipo) { const s = TIPOS_SIMPLES.find(([re]) => re.test(cabeca)); if (s) tipo = [s[1], s[2]]; }
    const dito = formatoDito(t) ?? achar(NA_CABECA, cabeca);
    const formato = dito ?? (tipo ? FORMATOS_DA_ARTE[tipo[0]] : FORMATOS_DA_ARTE.quadrado);
    return { ...formato, tipo: tipo ? tipo[1] : null };
}

// "muda a paisagem" e "troca o retrato" falam do que está na cena: "paisagem" e "retrato" só são orientação sem artigo ou com "pra/em".
const SO_ORIENTACAO_RE = /^(?:agora\s+)?(?:(?:deixa|deixe|deixar|faz|faca|fazer|coloca|coloque|colocar|poe|bota|muda|mude|mudar|troca|troque|trocar)\s+)?(?:(?:(?:pra|para|pro|em|no|na)\s+)?(?:(?:o|a)\s+)?(?:(?:formato|modo)\s+)?(deitad[oa]|em pe|quadrad[oa])|(?:(?:pra|para|pro|em|no|na)\s+(?:(?:o|a)\s+)?)?(?:(?:formato|modo)\s+)?(paisagem|retrato))[\s,.!]*$/;

/** O formato pedido num AJUSTE ("agora deitado", "muda pra vertical", "refaz pra celular"); null quando o ajuste não fala de formato. */
export function formatoDoAjuste(pedido) {
    const t = baixo(pedido).replace(/\s+/g, ' ').trim();
    // Num ajuste que anuncia um texto ("muda o texto pra PLACAR 1x1"), o que vem depois é o texto, não o formato.
    const sempre = achar(SEMPRE, foraDoTexto(t)) ?? achar(PROPORCAO, foraDoTexto(t));
    if (sempre) return sempre;
    const m = SO_ORIENTACAO_RE.exec(t);
    return m ? achar(NA_CABECA, m[1] ?? m[2]) : null;
}

// ── A última arte de cada pessoa em cada canal (memória do processo) ─────────────────────────────────────────────────────────

export const ARTE_RECENTE_MS = 15 * 60 * 1000;
export const ARTES_LEMBRADAS_MAX = 500;
export const ASSUNTO_MAX = 400;
export const PROMPT_MAX = 480;
const ultimas = new Map(); // "canal:pessoa" -> { assunto, prompt, width, height, quando, imediato }

export function chaveDaArte(channelId, userId) {
    return `${String(channelId ?? 'dm')}:${String(userId ?? '')}`;
}

/** Guarda a arte que acabou de sair. `assunto` é o pedido da pessoa (para o próximo ajuste); `prompt` é o que foi ao gerador. */
export function lembrarArte(chave, { assunto, prompt, width, height } = {}, now = Date.now()) {
    const p = String(prompt ?? '').slice(0, PROMPT_MAX).trim();
    if (!chave || !p) return;
    ultimas.delete(chave); // volta para o fim da fila (o Map guarda a ordem de entrada)
    ultimas.set(chave, {
        assunto: String(assunto ?? '').slice(0, ASSUNTO_MAX).trim() || p.slice(0, ASSUNTO_MAX),
        prompt: p,
        width: Number(width) > 0 ? Number(width) : 1024,
        height: Number(height) > 0 ? Number(height) : 1024,
        quando: now,
        imediato: true,
    });
    for (const [k, v] of ultimas) { if (now - v.quando > ARTE_RECENTE_MS) ultimas.delete(k); }
    while (ultimas.size > ARTES_LEMBRADAS_MAX) ultimas.delete(ultimas.keys().next().value);
}

/** A arte recente desta pessoa neste canal (null = não há, ou já passou dos 15 minutos). */
export function arteRecente(chave, now = Date.now()) {
    const a = ultimas.get(chave);
    if (!a) return null;
    if (now - a.quando > ARTE_RECENTE_MS) { ultimas.delete(chave); return null; }
    return { ...a };
}

/** A pessoa falou de outra coisa depois da arte: "refaz" e os ajustes soltos deixam de valer (os que citam a arte continuam). */
export function marcarOutraConversa(chave) {
    const a = ultimas.get(chave);
    if (a) a.imediato = false;
}

export function esquecerArte(chave) { ultimas.delete(chave); }
export function __resetArtesForTests() { ultimas.clear(); }

// ── Seguimento: "refaz" e "ajusta" ───────────────────────────────────────────────────────────────────────────────────────────

export const AJUSTE_MAX_CHARS = 200;
const CITA_A_ARTE_RE = new RegExp('\\b' + ARTE_NOMES + '\\b');
// Elogio ou queixa antes do pedido ("não gostei, faz outra"; "ficou bom, agora de noite").
const ABERTURA_RE = /^(?:nao gostei|nao curti|nao ficou (?:bom|boa|legal)|ficou (?:ruim|fei[oa]|estranh[oa]|quase|bom|boa|legal|otim[oa]|show|top|lind[oa])|gostei|curti|quase|hm+|ah+|ok|beleza|blz|legal|boa|show|perfeito|otimo)\b[\s,.!;:-]*/;
const E_MAS_RE = /^(?:(?:e|mas|porem)\s+)+/;
// "pode refazer?", "dá pra deixar mais escuro?": pedido educado, mesmo com interrogação.
const EDUCADO_RE = /^(?:(?:voce|vc|tu)\s+)?(?:pode|poderia|consegue|conseguiria|da pra|da para|tem como|teria como)\s+(?:(?:voce|vc)\s+)?/;
const AGORA_RE = /^(?:agora|so que)\s+/;

// 1) Os gatilhos de "de novo". Depois de "mais um" não pode vir "pouco" ("mais um pouco de paciência").
const DE_NOVO = '(?:de novo|novamente|outra vez|mais uma vez|(?:uma?\\s+)?outr[ao]|uma?\\s+nov[ao]|mais uma?(?!\\s+pouco))';
const REFAZ_RE = /^refa(?:z|ca|zer)\b/;
const VERBO_DE_NOVO_RE = new RegExp('^(?:faz|faca|fazer|gera|gere|gerar|cria|crie|criar|desenha|desenhe|desenhar|tenta|tente|tentar|manda|mande|mandar)\\s+(?:(?:a|essa|esta|aquela)\\s+' + ARTE_NOMES + '\\s+)?' + DE_NOVO + '\\b');
const SO_DE_NOVO_RE = new RegExp('^(?:(?:quero|me (?:da|ve|manda))\\s+)?' + DE_NOVO + '\\b');
// Depois do gatilho só pode vir a própria arte ("refaz a imagem", "outra versão"); "outra pergunta" e "mais uma coisa" não são arte.
const REFERENCIA_RE = new RegExp('^\\s*(?:(?:a|o|essa|esse|esta|este|aquela|aquele|ela|ele|isso)\\b\\s*)?(?:(?:versao|opcao|variacao|vez|' + ARTE_NOMES + '|dess[ae]s?|assim|igual|parecid[ao]|diferentes?)\\b\\s*)*');
const ENCHIMENTO = '(?:por favor|pf|pfv|pls|please|ai|ae|vai|mano|cara|pra mim|para mim|yui|k{2,}|rs+|(?:ha){2,}h?)';
const SO_ENCHIMENTO_RE = new RegExp('^(?:[\\s,.!?]*\\b' + ENCHIMENTO + '\\b)*[\\s,.!?]*$');
const ENCHIMENTO_NO_FIM_RE = new RegExp('(?:[\\s,.!?]*\\b' + ENCHIMENTO + '\\b)*[\\s,.!?]*$');
const LIGA_O_AJUSTE_RE = /^[\s,.:;!-]*(?:(?:so que|mas|porem|e|agora|pra ficar|para ficar|ficando)\b\s*)*/;
// Assunto NOVO ("faz outra imagem de um cachorro"): é um pedido comum de imagem, não um ajuste da anterior.
const ASSUNTO_NOVO_RE = /^(?:de|do|da|dos|das|sobre)\s/;
// "refaz que ficou feio", "faz outra, não gostei", "refaz, o gato saiu torto": o que vem depois é o MOTIVO, e só vale com uma
// palavra de queixa ("refaz o que você disse" é pedido de repetir a fala; "mais uma que ficou linda" é elogio).
const MOTIVO_RE = /^(?:[,.;:!-]|(?:que|porque|pq|pois)\b)/;
const QUEIXA_RE = /\b(?:nao (?:gostei|curti|era isso|ficou (?:bom|boa|legal|bonit[oa]|igual|cert[oa]))|fei[oa]s?|errad[oa]s?|tort[oa]s?|estranh[oa]s?|esquisit[oa]s?|ruim|ruins|horrivel|horriveis|pessim[oa]s?|tosc[oa]s?|bizarr[oa]s?|bugad[oa]s?|borrad[oa]s?|zoad[oa]s?|mal feit[oa]s?|nada a ver)\b/;

// 2) Os ajustes. Gramática FECHADA e ancorada no FIM: a frase inteira tem de caber numa das formas; sobrou palavra, segue para a
// conversa. Palavra LIVRE só entra em quatro lugares: no texto que vai escrito na arte; depois de "pra/para/por" quando a frase já
// nomeou uma parte da imagem ("muda o fundo pra uma praia"); em formas curtas depois de "agora", "refaz" ou "outra" ("agora com um
// chapéu"); e quando a palavra está no próprio pedido da arte anterior ("troca a cor do CARRO", "tira o CACHORRO").
const PARTE = '(?:fundo|cor|cores|ceu|luz|luzes|iluminacao|sombras?|estilo|fonte|personagem|personagens|rosto|olhos?|cabelo|roupas?|cenario|paisagem|detalhes?|bordas?|moldura|contraste|brilho|saturacao|nitidez|tamanho|formato|tons?|zoom|angulo|enquadramento|expressao)';
const TEXTO_NOME = '(?:textos?|frase|legenda|letreiro|titulo|escrita|letras?)';
const COISA = '(?:chuva|neve|neblina|fumaca|sol|lua|estrelas?|nuvens?|flores|arvores|oculos|chapeu|sorriso|barba|bigode|coroa|asas|fogo|agua|mar|montanhas?|floresta|cidade|praia)';
const COR = '(?:azul|azuis|vermelh[oa]s?|verdes?|amarel[oa]s?|rox[oa]s?|rosa|pret[oa]s?|branc[oa]s?|laranja|dourad[oa]s?|pratead[oa]s?|cinza|marrom|bege|lilas|violeta|turquesa|ciano|magenta|transparentes?|colorid[oa]s?)';
const TOM = '(?:clar[oa]|escur[oa]|bebe|marinho|neon|pastel|viv[oa]|forte)';
const QUALIDADE = '(?:escur[oa]s?|clar[oa]s?|realistas?|detalhad[oa]s?|brilhantes?|brilhos[oa]s?|nitid[oa]s?|sombri[oa]s?|suaves?|vibrantes?|saturad[oa]s?|perto|longe|proxim[oa]s?|distantes?|grandes?|maior(?:es)?|menor(?:es)?|pequen[oa]s?|larg[oa]s?|estreit[oa]s?|alegres?|tristes?|dramatic[oa]s?|modern[oa]s?|antig[oa]s?|minimalistas?|simples|limp[oa]s?|quentes?|fri[oa]s?|borrad[oa]s?|desfocad[oa]s?|fof[oa]s?|assustador(?:a|es|as)?|sinistr[oa]s?|futuristas?|cinematografic[oa]s?|profissiona(?:l|is)|elegantes?|chamativ[oa]s?|sobri[oa]s?|jove(?:m|ns)|velh[oa]s?|feliz(?:es)?|estrelad[oa]s?|nublad[oa]s?|ensolarad[oa]s?|chuvos[oa]s?|iluminad[oa]s?|fosc[oa]s?)';
const QUANTIDADE = '(?:luz|luzes|cor|cores|contraste|brilho|detalhes?|sombras?|saturacao|nitidez|zoom|estrelas|nuvens|flores|arvores|neve|chuva|neblina|fumaca)';
const ESTILOS = '(?:anime|manga|cartoon|desenho animado|pixel art|pixelad[oa]|pixel|3d|neon|aquarela|vintage|retro|preto e branco|realista|fotorrealista|minimalista|cyberpunk|ghibli|pixar|disney|quadrinhos?|hq|pintura a oleo|oleo|lapis|rascunho|sketch|low poly|vaporwave|steampunk|gotic[oa]|chibi|flat|noir|sepia|pop art|grafite|lego|8 bits?|16 bits?)';
const IDIOMAS = '(?:ingles|portugues|espanhol|japones|frances|alemao|italiano)';
const ORIENTACAO = '(?:(?:pra|para|pro)\\s+(?:(?:o|os)\\s+)?(?:meu\\s+)?(?:celular|telefone|story|stories|reels?|shorts|tiktok)|(?:(?:em|no|na|pra|para|pro)\\s+(?:(?:o|a)\\s+)?)?(?:(?:formato|modo)\\s+)?(?:deitad[oa]|paisagem|em pe|retrato|quadrad[oa]|vertical|horizontal|widescreen|16:9|9:16|1:1))';
// Palavra livre: qualquer uma que não seja de ligação, de opinião ou de conversa (com essas a frase não é um pedido curto).
const NAO_LIVRE = '(?:de|do|da|dos|das|em|no|na|nos|nas|num|numa|pra|para|pro|por|pelo|pela|com|sem|que|e|ou|mas|se|nao|ja|la|ca|ai|aqui|ali|assim|mesmo|tambem|muito|bem|mais|menos|demais|so|ta|tava|esta|foi|era|tem|tinha|ficou|fica|ficaram|parece|lembrei|me|te|meu|minha|seu|sua|ele|ela|eles|elas|isso|isto|aquilo|esse|essa|este|nesse|nessa|ne|k{2,}|impossivel|melhor|pior|bom|boa|top|show|foda|massa|lind[oa]|absurdo|comigo|contigo|nada|tudo|todo|toda)';
const LIVRE = '(?:(?!' + NAO_LIVRE + '\\b)[a-z0-9][a-z0-9-]*)';
const ARTIGO = '(?:(?:o|a|os|as|um|uma|uns|umas)\\s+)?';
const GRAU = '(?:(?:um pouco|um pouquinho|bem|muito|bastante|ainda)\\s+)?';
const MOD = '(?:' + COR + '(?:\\s+' + TOM + ')?|' + QUALIDADE + ')';
const LUGAR = '(?:' + PARTE + '|' + TEXTO_NOME + '|' + ARTE_NOMES + '|cabeca|mao|maos|canto|topo|meio|centro|lado|frente|chao|parede|cima|baixo|esquerda|direita)';
const POSICAO_NO_LUGAR = '(?:(?:n[oa]s?|d[oa]s?|a|ao)\\s+(?:parte de\\s+)?' + LUGAR + '(?:\\s+(?:del[ae]s?|esquerd[oa]|direit[oa]|superior|inferior|de cima|de baixo))?)';
const POSICAO = '(?:nel[ae]s?|embaixo|em cima|atras|na frente|ao lado|ao fundo|' + POSICAO_NO_LUGAR + ')';
const MAIS_UM = GRAU + '(?:mais|menos)\\s+(?:' + QUALIDADE + '|' + QUANTIDADE + '|' + COR + ')';
const ancorada = (corpo) => new RegExp('^(?:' + corpo + ')$');

// As formas sem verbo. As de cima valem logo depois da arte; as de baixo pedem um verbo, "agora" ou "refaz"/"outra" antes.
const F_ORIENTACAO = ancorada(ORIENTACAO);
const F_PERIODO = ancorada('de\\s+(?:dia|noite|tarde|madrugada|manha)|ao\\s+(?:por do sol|amanhecer|anoitecer|entardecer)');
const F_MAIS = ancorada(MAIS_UM + '(?:\\s+e\\s+(?:' + MAIS_UM + '|' + QUALIDADE + '))?(?:\\s+n[oa]s?\\s+' + LUGAR + ')?');
const F_COM = ancorada('(?:com|sem)\\s+' + ARTIGO + '(?:(?:mais|menos)\\s+)?(?:' + PARTE + '|' + TEXTO_NOME + '|' + COISA + ')(?:\\s+' + MOD + '){0,2}');
const F_COM_PALAVRA = ancorada('(?:com|sem)\\s+' + ARTIGO + '(' + LIVRE + ')(?:\\s+' + MOD + ')?');
const F_ESTILO = ancorada('(?:(?:em|no|na|num)\\s+(?:estilo\\s+)?|estilo\\s+)' + ESTILOS);
const F_TOM = ancorada('(?:(?:em|no|nos|com)\\s+)?tons?\\s+de\\s+(?:' + COR + '|sepia)');
const F_VERSAO = ancorada('versao\\s+(?:(?:mais|menos)\\s+)?(?:' + ESTILOS + '|' + MOD + ')');
const F_SO_MOD = ancorada('(?:(?:de|em|pra|para)\\s+)?(?:' + ESTILOS + '|' + MOD + '(?:\\s+e\\s+' + MOD + ')?)');
const F_SO_COR = ancorada('(?:(?:de|em|pra|para)\\s+)?(?:' + ESTILOS + '|' + COR + '(?:\\s+' + TOM + ')?)');
const F_COM_LIVRE = ancorada('(?:com|sem)\\s+(?:o|a|os|as|um|uma|uns|umas)\\s+' + LIVRE + '(?:\\s+' + LIVRE + ')?');
const F_COM_TEXTO = new RegExp('^com\\s+' + ARTIGO + TEXTO_NOME + '\\s+\\S');
const F_ESTILO_LIVRE = ancorada('(?:(?:em|no|na)\\s+)?estilo\\s+' + LIVRE + '(?:\\s+' + LIVRE + '){0,2}');
const F_NUM = ancorada('(?:num|numa|em um|em uma)\\s+' + LIVRE + '(?:\\s+' + LIVRE + '){0,2}');
const F_IDIOMA = ancorada('em\\s+' + IDIOMAS);
const F_POSICAO = ancorada(POSICAO);

// Marcas de CONVERSA: com elas a frase não é um ajuste ("agora de noite eu vou sair", "com o meu carro quebrado, to triste").
const CONVERSA_RE = /\b(?:eu|to|tou|estou|tava|estava|vou|vamos|ne|voce|vc|voces|ontem|hoje|amanha|a gente|acho|sei|sabe|como (?:faz|que|eu|e que|assim)|por ?que|quando|onde|quem|qual|duvidas?|sorte|tempo|calma|certeza|pressa|licenca|razao|respeito|vontade|medo|fome|sono|preguica|problemas?|obrigad[oa]|valeu)\b/;
// Palavras de OUTRAS funções da Yui: com elas a frase segue para o caminho de sempre.
const OUTRA_FUNCAO_RE = /\b(?:lembretes?|lembra|lembrar|alarme|timer|cronometro|agenda|evento|reuniao|tarefas?|lista|musica|playlist|radio|volume|som|call|servidor|server|apelido|nick|cargo|pesquis\w*|resum\w*|download|baix\w+|video|memoria|clima|traduz\w*|codigo|script|arquivo|mensagem|canal|grupo|privado|perfil|status|link|email|e-mail|monitor|tela|pc|computador|tv|discord|data|hora|horario|planilha|documento|pdf|site|jogo|steam|filme|serie|episodio|poesia|poema|piada|historia|redacao|live|chat|resposta|post|postagem|anuncio|embed|mapa|convite|meme|bot|comando|fila)\b/;
const FRASE_FEITA_RE = /^(?:deixa (?:pra|para|quieto|eu|comigo|que|baixo|rolar|estar|ver|disso|de(?! (?:noite|dia)\b))|muda de assunto|muda nada|faz (?:o )?favor|faz sentido|faz tempo|faz o seguinte|faz (?:parte|falta|isso|assim|bem|mal)\b|faz (?:um |muito )?(?:frio|quente|calor|sol)\b|tira (?:uma |minha |essa )?duvida|tira (?:uma |um )?(?:foto|print)|tira (?:onda|sarro|proveito|ferias|folga)|bota (?:fe|pilha|pressao|banca|moral)|coloca (?:a )?culpa|sem palavras|com certeza|sem problemas?|sem graca|com licenca|sem duvidas?|com calma|mais ou menos|menos mal|estilo de vida)\b/;
// Tirar a roupa de alguém (ou pedir o corpo à mostra) não é ajuste que a pré-rota faça sozinha: segue para a conversa de sempre.
const PECA = '(?:roup(?:a|as|inha|inhas)|vestid(?:o|os|inho|inhos)|camis(?:a|as|eta|etas|inha|inhas|ola|olas)|blus(?:a|as|inha|inhas)|calc(?:a|as|inha|inhas)|sai(?:a|as|nha|nhas)|shorts?|shortinhos?|bermudas?|biquinis?|sutia|sutians?|cuecas?|maio|lingerie|toalhas?|tops?|tangas?|croppeds?)';
const DESPIR_RE = new RegExp('\\b(?:tir\\w*|remov\\w*|apag\\w*|diminu\\w*|encurt\\w*|reduz\\w*|sem|menos)\\b.*\\b' + PECA + '\\b'
    + '|\\b' + PECA + '\\b.*\\b(?:nenhuma?|nada|transparentes?|invisive(?:l|is)|rasgad[oa]s?|curt[oa]s?|menor(?:es)?|pequen[oa]s?|minuscul[oa]s?|decotad[oa]s?)\\b'
    + '|\\b(?:seios?|peitos?|mamilos?|bundas?|bumbum|nadegas|genita(?:l|is)|partes intimas|decotes?|sensua(?:l|is)|provocantes?|pelad[oa]s?|nu|nua|nus|nuas|despid[oa]s?)\\b');
// O texto que vai ESCRITO na arte pode ter qualquer palavra ("com o texto LIVE HOJE 20H"): as marcas de conversa e de outra função
// só valem ANTES da palavra que anuncia o texto, e nunca dentro de aspas.
const ANUNCIA_TEXTO_RE = /\b(?:texto|frase|escrit[oa]|legenda|letreiro|titulo|escrev\w+)\b/;
const TEM_ASPAS_RE = /["“']/;
const semAspas = (t) => String(t).replace(/"[^"]*"|'[^']*'|“[^”]*”/g, ' ');
function foraDoTexto(t) {
    const s = semAspas(t);
    const m = ANUNCIA_TEXTO_RE.exec(s);
    return m ? s.slice(0, m.index + m[0].length) : s;
}
const conversa = (t) => CONVERSA_RE.test(foraDoTexto(t));
const outraFuncao = (t) => OUTRA_FUNCAO_RE.test(foraDoTexto(t));
const contar = (t) => t.split(/\s+/).filter(Boolean).length;
const enxuto = (t) => String(t ?? '').replace(ENCHIMENTO_NO_FIM_RE, '').replace(/\s+/g, ' ').trim();

// As palavras do pedido da arte anterior: é com elas que "troca a cor do carro" e "tira o cachorro" viram ajuste.
const PARADAS = new Set('uma com sem para pra pro que dos das por nos nas num numa the and mais menos muito bem bom boa aqui ali ela ele isso esse essa este esta meu minha seu sua nao sim'.split(' '));
function palavrasDoPedido(assunto) {
    const palavras = new Set();
    for (const p of baixo(String(assunto ?? '')).split(/[^a-z0-9]+/)) {
        if (p.length >= 3 && !PARADAS.has(p)) { palavras.add(p); palavras.add(p.replace(/s$/, '')); }
    }
    return palavras;
}
const doPedido = (palavras, p) => !!p && !!palavras && palavras.size > 0 && (palavras.has(p) || palavras.has(p.replace(/s$/, '')));

// Verbos de ajuste, por jeito de usar.
const V_TIRAR = '(?:tira|tire|tirar|remove|remova|remover|apaga|apague|apagar)';
const V_MUDAR = '(?:muda|mude|mudar|troca|troque|trocar|ajusta|ajuste|ajustar|melhora|melhore|melhorar|aumenta|aumente|aumentar|diminui|diminua|diminuir|' + V_TIRAR + ')';
const V_POR = '(?:coloca|coloque|colocar|poe|ponha|bota|bote|botar|adiciona|adicione|adicionar|acrescenta|acrescente|acrescentar)';
const V_DEIXAR = '(?:deixa|deixe|deixar|faz|faca|fazer)';
const V_ESCREVER = '(?:escreve|escreva|escrever)';
const V_TROCAR = '(?:troca|troque|trocar|substitui|substitua|substituir)';
const VERBO_RE = new RegExp('^(?:' + V_MUDAR + '|' + V_POR + '|' + V_DEIXAR + '|' + V_ESCREVER + '|' + V_TROCAR + ')\\b');
const SO_DEIXAR_RE = ancorada(V_DEIXAR);
const SO_TIRAR_RE = ancorada(V_TIRAR);
const SO_POR_RE = ancorada(V_POR);
const DEF = '(?:(?:o|a|os|as|esse|essa|este|esta)\\s+)?';
// "escreve "Vídeo novo" no título", "escreve LIVE AMANHÃ na imagem"
const ESCREVE_RE = new RegExp('^' + V_ESCREVER + '\\s+(.+)$');
const F_ESCRITO_NA_ARTE = new RegExp('^(?:\\S+\\s+){1,8}n[oa]s?\\s+(?:' + ARTE_NOMES + '|' + TEXTO_NOME + ')$');
// "muda o texto pra Evento de Natal", "tira a frase", "coloca o texto "X" embaixo", "deixa o texto maior"
const TEXTO_OBJ_RE = new RegExp('^(' + V_MUDAR + '|' + V_POR + '|' + V_DEIXAR + ')\\s+(?:(?:o|a|os|as|esse|essa|este|esta|um|uma|outr[oa])\\s+)?(' + TEXTO_NOME + ')\\b\\s*(.*)$');
const NAO_E_TEXTO_RE = /^(?:la|ca|mim|nos|ti|voce|vc|ele|ela|eu|depois|ver|frente|tras|sempre|nunca|o chat|o canal|o grupo|a live|a galera|todo mundo|todos)\b/;
// "muda o fundo", "troca a cor do carro pra vermelho", "deixa o fundo preto", "faz o fundo transparente"
const PARTE_OBJ_RE = new RegExp('^(' + V_MUDAR + '|' + V_DEIXAR + ')\\s+' + DEF + PARTE + '\\b\\s*(.*)$');
const QUALIFICA_RE = /^(?:de|d[oa]s?)\s+(?:(?:o|a|os|as|meu|minha|esse|essa)\s+)?([a-z0-9][a-z0-9-]*)\b\s*(.*)$/;
const F_NOME_DA_ARTE = ancorada(PARTE + '|' + TEXTO_NOME + '|' + ARTE_NOMES + '|' + COISA);
// "tira o cachorro do desenho", "tira o carro" (o carro está no pedido anterior)
const TIRA_RE = new RegExp('^' + V_TIRAR + '\\s+(?:o|a|os|as|esse|essa|este|esta)\\s+(' + LIVRE + ')(?:\\s+(' + LIVRE + '))?(\\s+(?:d[oa]|dess[ae]|dest[ae]|n[oa])\\s+' + ARTE_NOMES + ')?$');
// "troca o gato por um cachorro" (o gato está no pedido anterior)
const TROCA_RE = new RegExp('^' + V_TROCAR + '\\s+(?:o|a|os|as|esse|essa)\\s+(' + LIVRE + ')(?:\\s+(' + LIVRE + '))?\\s+(?:por|pelo|pela|pelos|pelas)\\s+(?:(?:um|uma|uns|umas|o|a|outr[oa])\\s+)?' + LIVRE + '(?:\\s+' + LIVRE + '){0,2}$');
const F_SO_COISA = ancorada(COISA);
// "coloca um céu estrelado", "bota um chapéu nele", "coloca mais luz", "coloca um dragão no fundo"
const POE_RE = new RegExp('^' + V_POR + '\\s+(?:(?:o|a|os|as|um|uma|uns|umas|outr[oa]|mais|menos)\\s+){0,2}(.+)$');
const F_COISA_POSTA = ancorada('(?:' + PARTE + '|' + COISA + ')(?:\\s+' + MOD + '){0,2}(?:\\s+' + POSICAO + ')?');
const F_PALAVRA_POSTA = ancorada('(' + LIVRE + ')(?:\\s+' + MOD + '){0,2}(?:\\s+' + POSICAO + ')?');
const F_LIVRE_NO_LUGAR = ancorada(LIVRE + '(?:\\s+' + LIVRE + '){0,2}\\s+' + POSICAO_NO_LUGAR);
// "faz essa imagem em anime", "deixa a imagem mais escura"
const NA_ARTE_RE = new RegExp('^(?:' + V_DEIXAR + '|' + V_POR + ')\\s+(?:a|o|essa|esse|esta|este)\\s+' + ARTE_NOMES + '\\s+(.+)$');
// "deixa ele de cabelo azul", "deixa ela mais feliz"
const PRONOME_RE = new RegExp('^(?:' + V_DEIXAR + '|' + V_POR + ')\\s+(?:ele|ela|eles|elas|isso)\\s+(.+)$');
const F_DE_PARTE = ancorada('(?:de|com)\\s+' + ARTIGO + '(?:' + PARTE + '|' + COISA + ')(?:\\s+' + MOD + '){0,2}');
// "deixa mais escuro", "faz de noite", "coloca em preto e branco", "muda pra vertical", "deixa azul"
const ESTADO_RE = new RegExp('^(?:' + V_DEIXAR + '|' + V_POR + '|muda|mude|mudar|troca|troque|trocar)\\s+(?:(?:pra|para)\\s+)?(.+)$');
// Pedido de arte NOVA ("faz uma imagem de um gato", "cria um banner", "faz o desenho do Goku", "faz o banner pra minha live"): não é
// ajuste; quem decide é o detectImageRequest. "faz a imagem pra celular" continua sendo ajuste (é só o formato).
const V_CRIAR = '(?:faz|faca|fazer|gera|gere|gerar|cria|crie|criar|desenha|desenhe|desenhar|quero|manda|mande)';
const SO_FORMATO = '(?:(?:o|a|os)\\s+)?(?:meu\\s+)?(?:celular|telefone|story|stories|reels?|shorts|tiktok|ficar|formato|modo|deitad[oa]|paisagem|em pe|retrato|quadrad[oa]|vertical|horizontal)\\b';
const NOVA_ARTE_RE = new RegExp('^(?:me\\s+)?' + V_CRIAR + '\\s+(?:(?:pra|para)\\s+mim\\s+)?(?:(?:um|uma|uns|umas)\\s+(?:nov[oa]s?\\s+)?' + ARTE_NOMES + '\\b|(?:o|a|os|as|esse|essa|este|esta)\\s+' + ARTE_NOMES + '\\s+(?:(?:de|do|da|dos|das|sobre)\\s+(?!novo\\b|mesm[oa]\\b|del[ae]s?\\b|sempre\\b)|(?:pra|para|pro)\\s+(?!' + SO_FORMATO + ')))');
// "faz um texto sobre cachorros", "cria um título pro meu vídeo": criar coisa nova com artigo indefinido é conversa, não ajuste.
const CRIA_COISA_RE = new RegExp('^(?:' + V_DEIXAR + '|' + V_ESCREVER + '|gera|gere|gerar|cria|crie|criar)\\s+(?:um|uma|uns|umas)\\s');

/**
 * O ajuste sem verbo ("mais escuro", "de noite", "com fundo azul", "em estilo anime", "deitado").
 * `verbo`: veio depois de "deixa"/"faz"/"coloca"/"muda"; `agora`: depois de "agora"/"só que"; `denovo`: depois de "refaz"/"outra".
 */
function ajusteClaro(trecho, { verbo = false, agora = false, denovo = false, palavras = null } = {}) {
    const s = enxuto(trecho);
    if (!s || FRASE_FEITA_RE.test(s) || DESPIR_RE.test(s)) return false;
    if (outraFuncao(s) || conversa(s)) return false;
    if (F_ORIENTACAO.test(s) || F_PERIODO.test(s) || F_MAIS.test(s) || F_COM.test(s) || F_ESTILO.test(s) || F_TOM.test(s) || F_VERSAO.test(s)) return true;
    const com = F_COM_PALAVRA.exec(s);
    if (com && doPedido(palavras, com[1])) return true; // "sem o carro": o carro está no pedido anterior
    if ((verbo || denovo) && F_SO_MOD.test(s)) return true; // "deixa azul", "refaz realista"
    if (agora && F_SO_COR.test(s)) return true; // "agora azul", "agora anime"
    if (F_COM_TEXTO.test(s) && (agora || denovo || TEM_ASPAS_RE.test(s))) return contar(s) <= 12; // "refaz com o texto LIVE HOJE 20H"
    if (agora || denovo) {
        if (F_COM_LIVRE.test(s) || F_NUM.test(s) || F_ESTILO_LIVRE.test(s)) return true; // "agora com um chapéu", "agora numa praia"
    }
    return denovo && F_IDIOMA.test(s); // "refaz em inglês"
}

/** O que vem depois de "muda o texto": nada, o texto novo (entre aspas ou depois de "pra"), o lugar ou o jeito ("maior", "em vermelho"). */
function caudaDoTexto(verbo, nome, cauda) {
    const c = semAspas(cauda).replace(/\s+/g, ' ').trim(); // o que está entre aspas é o texto: vale qualquer coisa
    const deixar = SO_DEIXAR_RE.test(verbo);
    const tirar = SO_TIRAR_RE.test(verbo);
    // "tira o texto", "muda o texto", "coloca o texto "X""; "coloca a letra" sozinho é pedir a letra da música
    if (!c) return TEM_ASPAS_RE.test(cauda) || (!deixar && !(nome === 'letra' && SO_POR_RE.test(verbo)));
    if (F_POSICAO.test(c)) return true; // "... embaixo", "... no topo", "tira o texto da imagem"
    if (tirar) return false;
    if (F_SO_MOD.test(c) || F_MAIS.test(c)) return true; // "deixa o texto maior", "coloca o texto em vermelho"
    if (deixar) return false;
    if (/^(?:pra|para|por)$/.test(c)) return TEM_ASPAS_RE.test(cauda); // "muda o texto pra "X""
    const novo = /^(?:pra|para|por)\s+(.+)$/.exec(c);
    return !!novo && !NAO_E_TEXTO_RE.test(novo[1]) && contar(novo[1]) <= 12; // "muda o texto pra Evento de Natal"
}

/** O que vem depois de "muda o fundo": nada, de quem é ("do carro", só se o carro está na arte), o jeito ("preto") ou o novo ("pra uma praia"). */
function caudaDaParte(verbo, cauda, palavras) {
    let c = cauda.trim();
    const dono = QUALIFICA_RE.exec(c);
    if (dono && (F_NOME_DA_ARTE.test(dono[1]) || doPedido(palavras, dono[1]))) c = dono[2].trim(); // "a cor DO CARRO", "o fundo DA IMAGEM"
    if (!c) return !SO_DEIXAR_RE.test(verbo); // "muda o fundo", "aumenta o contraste"; "deixa o fundo" não diz nada
    if (F_SO_MOD.test(c) || F_MAIS.test(c) || F_ESTILO.test(c) || F_PERIODO.test(c)) return true; // "deixa o fundo preto", "muda o fundo pra azul"
    const novo = /^(?:pra|para|por)\s+(.+)$/.exec(c);
    return !!novo && !NAO_E_TEXTO_RE.test(novo[1]) && contar(novo[1]) <= 6; // "muda o fundo pra uma praia ao pôr do sol"
}

/** "escreve ...": o texto entre aspas (com ou sem o lugar), ou o texto seguido de "na imagem"/"no título". */
function textoEscrito(resto) {
    if (TEM_ASPAS_RE.test(resto)) {
        const c = semAspas(resto).replace(/\s+/g, ' ').trim();
        return !c || F_POSICAO.test(c);
    }
    return F_ESCRITO_NA_ARTE.test(resto);
}

/** O ajuste com verbo ("muda o fundo pra azul", "deixa mais realista", "coloca um chapéu nele", "tira o cachorro da imagem"). */
function ajusteComVerbo(trecho, { palavras = null } = {}) {
    const s = enxuto(trecho);
    if (!s || !VERBO_RE.test(s) || FRASE_FEITA_RE.test(s) || NOVA_ARTE_RE.test(s) || DESPIR_RE.test(s)) return false;
    const escreve = ESCREVE_RE.exec(s);
    if (escreve) return textoEscrito(escreve[1]);
    if (CRIA_COISA_RE.test(s) || outraFuncao(s) || conversa(s)) return false;
    const texto = TEXTO_OBJ_RE.exec(s);
    if (texto) return caudaDoTexto(texto[1], texto[2], texto[3]);
    const parte = PARTE_OBJ_RE.exec(s);
    if (parte) return caudaDaParte(parte[1], parte[2], palavras);
    const tira = TIRA_RE.exec(s);
    if (tira) return !!tira[3] || doPedido(palavras, tira[1]) || doPedido(palavras, tira[2]);
    const troca = TROCA_RE.exec(s);
    if (troca) return doPedido(palavras, troca[1]) || doPedido(palavras, troca[2]) || F_SO_COISA.test(troca[1]);
    const poe = POE_RE.exec(s);
    if (poe) {
        const posta = F_PALAVRA_POSTA.exec(poe[1]);
        if (F_COISA_POSTA.test(poe[1]) || F_LIVRE_NO_LUGAR.test(poe[1]) || (posta && doPedido(palavras, posta[1]))) return true;
    }
    const naArte = NA_ARTE_RE.exec(s);
    if (naArte) return ajusteClaro(naArte[1], { verbo: true, palavras });
    const pronome = PRONOME_RE.exec(s);
    if (pronome) return F_DE_PARTE.test(pronome[1]) || ajusteClaro(pronome[1], { verbo: true, palavras });
    const estado = ESTADO_RE.exec(s);
    return !!estado && ajusteClaro(estado[1], { verbo: true, palavras });
}

/**
 * A fala é um seguimento da arte que acabou de sair?
 * @param {string} text a fala da própria pessoa
 * @param {{ voice?: boolean, direct?: boolean, radioMode?: boolean, disableTools?: boolean, thirdPartyPrompt?: boolean, hasAttachment?: boolean, imediato?: boolean, assunto?: string }} ctx
 *   imediato: a arte foi a última coisa desta pessoa neste canal (nada no meio); assunto: o pedido da arte anterior (as palavras
 *   dele valem como coisas da imagem: "tira o cachorro" só é ajuste se o cachorro estava no pedido).
 * @returns {null | { tipo: 'refazer' } | { tipo: 'ajustar', pedido: string }}
 */
export function detectarAjusteDeArte(text, ctx = {}) {
    const { voice = false, direct = false, radioMode = false, disableTools = false, thirdPartyPrompt = false, hasAttachment = false, imediato = false, assunto = '' } = ctx;
    if (typeof text !== 'string' || !text.trim()) return null;
    if (voice || radioMode || disableTools || thirdPartyPrompt || !direct || hasAttachment) return null;
    if (/\n/.test(text.trim())) return null;
    // "fala de novo" é pedir para repetir a fala: o stripAddressing tiraria o "fala" como saudação e sobraria "de novo".
    if (/^fala\s+(?!@?yui\b)/i.test(text.replace(/<@!?\d+>/g, ' ').trim())) return null;
    const original = stripAddressing(text);
    if (!original || original.length > AJUSTE_MAX_CHARS || /https?:\/\//i.test(original)) return null;
    // A remoção de acento é 1 para 1: a posição achada no texto sem acento vale no original (se não for, desiste).
    const tudo = baixo(original);
    if (tudo.length !== original.length) return null;
    const palavras = palavrasDoPedido(assunto);
    let pos = 0;
    const comer = (re) => { const m = re.exec(tudo.slice(pos)); if (m && m.index === 0 && m[0].length > 0) { pos += m[0].length; return true; } return false; };
    const abriu = comer(ABERTURA_RE);
    const mas = comer(E_MAS_RE);
    const educado = comer(EDUCADO_RE);
    if (tudo.includes('?') && !educado) return null; // pergunta ("de novo?", "mais escuro por quê?") segue para a conversa
    const cita = CITA_A_ARTE_RE.test(tudo.slice(pos));
    if (!imediato && !cita) return null;

    // 1) "refaz", "faz de novo", "outra", "mais uma": o mesmo pedido de novo, ou o pedido anterior com um ajuste claro.
    const inicio = pos;
    if (comer(REFAZ_RE) || comer(VERBO_DE_NOVO_RE) || comer(SO_DE_NOVO_RE)) {
        comer(REFERENCIA_RE);
        const sobra = tudo.slice(pos).trim();
        if (SO_ENCHIMENTO_RE.test(sobra)) return { tipo: 'refazer' };
        if (ASSUNTO_NOVO_RE.test(sobra)) return null;
        const antesDaLiga = pos;
        comer(LIGA_O_AJUSTE_RE);
        const resto = tudo.slice(pos);
        if (ajusteClaro(resto, { denovo: true, palavras }) || ajusteComVerbo(resto, { palavras })) return ajuste(original.slice(pos));
        const motivo = tudo.slice(antesDaLiga).trim();
        if (MOTIVO_RE.test(motivo) && QUEIXA_RE.test(motivo) && !outraFuncao(motivo)) return { tipo: 'refazer' };
        return null;
    }
    pos = inicio;

    // 2) Ajuste solto, com verbo ("muda o fundo") ou sem ("agora de noite", "mais realista"). Depois de um elogio ou de uma queixa, o
    // ajuste sem verbo pede uma ligação ("ficou bom, agora de noite"): "ficou lindo com fundo azul" é comentário, não pedido.
    const agora = comer(AGORA_RE);
    const corpo = tudo.slice(pos);
    if (ajusteComVerbo(corpo, { palavras })) return ajuste(original.slice(pos));
    if ((!abriu || mas || agora) && ajusteClaro(corpo, { agora, palavras })) return ajuste(original.slice(pos));
    return null;
}

function ajuste(trecho) {
    const pedido = String(trecho ?? '').replace(/^[\s,.:;!-]+/, '').replace(/[\s,.!?]*\b(?:por favor|pf|pfv|pls|please)\b[\s,.!?]*$/i, '').replace(/[?!.\s]+$/, '').trim();
    return pedido ? { tipo: 'ajustar', pedido: pedido.slice(0, AJUSTE_MAX_CHARS) } : null;
}

// ── O pedido ao gerador ──────────────────────────────────────────────────────────────────────────────────────────────────────

const REGRAS_DO_PEDIDO = 'Write ONE English prompt for a modern text-to-image model: natural sentences describing subject, scene, style, lighting and composition (max 70 words, one line, no lists, no explanations). If the idea asks for words written in the image, keep those words EXACTLY as the person wrote them, in their original language and spelling, inside double quotes.';

/** A instrução para a IA escrever o pedido de uma arte nova. O texto da pessoa entra como DADO, depois de "Idea:". */
export function instrucaoDaArte({ assunto, formato }) {
    const tipo = formato?.tipo ? ` Kind of art: ${formato.tipo}.` : '';
    return `${REGRAS_DO_PEDIDO}${tipo} Composition: ${formato?.descricao ?? FORMATOS_DA_ARTE.quadrado.descricao}. Idea: ${String(assunto ?? '').slice(0, ASSUNTO_MAX)}`;
}

/** A instrução para juntar o pedido anterior com o ajuste. */
export function instrucaoDoAjuste({ assunto, pedido, formato, prompt = '' }) {
    // O pedido que gerou a arte anterior vai junto: é ele que diz o tipo ("logo", "poster") e o estilo, que o assunto recortado não tem.
    const anterior = String(prompt ?? '').slice(0, PROMPT_MAX).trim();
    return `${REGRAS_DO_PEDIDO} Keep everything from the previous image (kind of art, subject and style) except what the change asks for. Composition: ${formato?.descricao ?? FORMATOS_DA_ARTE.quadrado.descricao}.${anterior ? ` Previous prompt: ${anterior}.` : ''} Previous idea: ${String(assunto ?? '').slice(0, ASSUNTO_MAX)}. Change requested: ${String(pedido ?? '').slice(0, AJUSTE_MAX_CHARS)}`;
}

/** Limpa a resposta da IA (uma linha, sem JSON nem recusa) e fecha a aspa que a limpeza possa ter tirado do fim. '' se não serviu. */
export function limparPedidoDaArte(raw) {
    const t = sanitizeEnhancedPrompt(raw, PROMPT_MAX);
    if (!t) return '';
    return ((t.match(/"/g) ?? []).length % 2 === 1 ? `${t}"` : t).slice(0, PROMPT_MAX);
}

/**
 * Monta o pedido que vai ao gerador.
 * @param {{ pedido?: { vague?: boolean, subject?: string }, ajuste?: { tipo: string, pedido?: string }|null, anterior?: object|null, fala?: string }} p
 *   pedido: o resultado do detectImageRequest; ajuste/anterior: o seguimento e a arte lembrada; fala: a frase inteira da pessoa (para o formato).
 * @param {{ melhorar?: (instrucao: string) => Promise<string>, rnd?: () => number }} deps `melhorar` fala com a IA; falhou ou demorou = ''.
 * @returns {Promise<{ modo: 'nova'|'vaga'|'refazer'|'ajustar', prompt: string, original: string, width: number, height: number, reescrita: 'ia'|'vazia'|'descartada'|'nao_pedida' }>}
 *   prompt: o que vai ao gerador; original: o pedido nas palavras da pessoa (para o filtro de conteúdo e para o próximo ajuste).
 */
export async function planejarArte({ pedido = null, ajuste: seguimento = null, anterior = null, fala = '' } = {}, { melhorar = async () => '', rnd = Math.random } = {}) {
    // `reescrita` vai para o registro (sem texto nenhum): 'ia' = o gerador recebeu o que a IA escreveu; 'vazia' = a IA falhou, demorou ou não
    // respondeu; 'descartada' = respondeu, mas a limpeza não aproveitou (recusa, chamada de ferramenta, resposta curta demais);
    // 'nao_pedida' = "refaz" e pedido vago. Nos casos 'vazia' e 'descartada' o gerador recebe o texto da própria pessoa.
    let reescrita = 'nao_pedida';
    const pedir = async (instrucao) => {
        let bruto = '';
        try { bruto = await melhorar(instrucao); } catch { bruto = ''; }
        const limpo = limparPedidoDaArte(bruto);
        reescrita = limpo ? 'ia' : String(bruto ?? '').trim() ? 'descartada' : 'vazia';
        return limpo;
    };
    if (seguimento && anterior) {
        if (seguimento.tipo === 'refazer') {
            return { modo: 'refazer', prompt: anterior.prompt, original: anterior.assunto, width: anterior.width, height: anterior.height, reescrita };
        }
        const mudanca = String(seguimento.pedido ?? '').slice(0, AJUSTE_MAX_CHARS);
        const dito = formatoDoAjuste(mudanca);
        const formato = dito ?? { width: anterior.width, height: anterior.height, descricao: descricaoPeloTamanho(anterior.width, anterior.height) };
        // O ajuste entra INTEIRO no original (é ele que o filtro de conteúdo precisa ver); quem encolhe é o assunto antigo.
        const sufixo = ` (${mudanca})`;
        const original = `${String(anterior.assunto ?? '').slice(0, Math.max(0, ASSUNTO_MAX - sufixo.length))}${sufixo}`;
        const escrito = await pedir(instrucaoDoAjuste({ assunto: anterior.assunto, pedido: mudanca, formato, prompt: anterior.prompt }));
        return { modo: 'ajustar', prompt: escrito || `${String(anterior.prompt ?? '').slice(0, PROMPT_MAX - mudanca.length - 2)}. ${mudanca}`, original, width: formato.width, height: formato.height, reescrita };
    }
    const vago = !pedido || pedido.vague || !pedido.subject;
    const formato = formatoDaArte(fala, vago ? '' : pedido.subject);
    if (vago) {
        const criativo = pickCreativePrompt(rnd);
        return { modo: 'vaga', prompt: criativo, original: criativo, width: formato.width, height: formato.height, reescrita };
    }
    const assunto = String(pedido.subject).slice(0, ASSUNTO_MAX);
    const escrito = await pedir(instrucaoDaArte({ assunto, formato }));
    // IA fora do ar: o texto da própria pessoa, com o tipo da arte na frente ("logo: minha padaria"), que o assunto recortado não tem.
    const reserva = formato.tipo ? `${formato.tipo}: ${assunto}`.slice(0, PROMPT_MAX) : assunto;
    return { modo: 'nova', prompt: escrito || reserva, original: assunto, width: formato.width, height: formato.height, reescrita };
}

/** A linha que o cartão ganha quando a arte saiu de um gerador reserva porque a cota do principal acabou ('' quando não é o caso). */
export function avisoDaReserva(imageData) {
    return imageData?.semCotaNoPrincipal === true
        ? '\n⏳ **Cota:** a cota de hoje do gerador principal acabou. Esta arte saiu de um gerador reserva, mais simples, que costuma errar texto escrito.'
        : '';
}

function descricaoPeloTamanho(width, height) {
    const r = Number(width) / Number(height);
    if (!Number.isFinite(r) || Math.abs(r - 1) < 0.1) return FORMATOS_DA_ARTE.quadrado.descricao;
    if (r > 1) return FORMATOS_DA_ARTE.deitado.descricao;
    return r < 0.62 ? FORMATOS_DA_ARTE.em_pe.descricao : FORMATOS_DA_ARTE.cartaz.descricao;
}
