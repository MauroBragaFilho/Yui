// A COR DO EVENTO NA AGENDA DO GOOGLE (30/12/2026).
//
// O caso: na DM, "você consegue alterar a cor do ...?" recebia "não consigo mexer na cor". O Google guarda no evento um número de 1 a 11 (`colorId`), cada um com um nome próprio
// (Tomate, Sálvia, Pavão...). Aqui a cor dita do jeito comum ("vermelho", "azul escuro", "tomate") vira esse número. Funções puras, sem rede.
//
//   lerCor(texto)           -> { id, nome, google } | { id: 'padrao', nome } | { naoTem: 'marrom' } | null   (o texto é SÓ a cor: "laranja", "pode ser verde claro")
//   lerPedidoDeCor(texto)   -> "muda a cor da live de amanhã para vermelho" -> { alvo: 'live de amanhã', cor, certo, exato }; null = não é um pedido de cor
//   tirarCorDaCriacao(texto)-> "coloca na agenda ensaio amanhã às 19h na cor verde" -> { texto: 'coloca na agenda ensaio amanhã às 19h', cor }
import { normChars } from '../../reminders/when.js';

/** As 11 cores de evento do Google Agenda: o número da API, o nome comum e o nome que aparece no aplicativo. */
export const CORES = Object.freeze([
  { id: '11', nome: 'vermelho', google: 'Tomate', jeitos: 'vermelh[oa](?: tomate)?|tomate' },
  { id: '4', nome: 'rosa', google: 'Flamingo', jeitos: 'rosa(?:[- ]clar[oa]| flamingo)?|cor de rosa|flamingo|pink|salmao|coral' },
  { id: '6', nome: 'laranja', google: 'Tangerina', jeitos: 'laranja(?: tangerina)?|alaranjad[oa]|tangerina' },
  { id: '5', nome: 'amarelo', google: 'Banana', jeitos: 'amarel[oa](?: banana)?|banana' },
  { id: '2', nome: 'verde claro', google: 'Sálvia', jeitos: 'verde[- ]clar[oa]|verdinh[oa]|(?:verde )?salvia' },
  { id: '10', nome: 'verde', google: 'Manjericão', jeitos: 'verde(?:[- ]escur[oa]| manjericao)?|manjericao' },
  { id: '7', nome: 'azul', google: 'Pavão', jeitos: 'azul(?:[- ]clar[oa]| pavao| turquesa)?|azulzinh[oa]|pavao|ciano|turquesa' },
  { id: '9', nome: 'azul escuro', google: 'Mirtilo', jeitos: 'azul[- ]escur[oa]|(?:azul[- ])?marinho|(?:azul )?mirtilo|indigo|anil' },
  { id: '1', nome: 'lilás', google: 'Lavanda', jeitos: 'lilas|(?:rox[oa] )?lavanda|rox[oa][- ]clar[oa]' },
  { id: '3', nome: 'roxo', google: 'Uva', jeitos: 'rox[oa](?:[- ]escur[oa]| uva)?|uva|violeta' },
  { id: '8', nome: 'cinza', google: 'Grafite', jeitos: 'cinza(?:[- ](?:clar|escur)[oa]| grafite)?|grafite' },
]);
export const COR_PADRAO = Object.freeze({ id: 'padrao', nome: 'a cor padrão da agenda' });
/** O que vale no `cor` dos executores: o número do Google, ou "padrao" (tira a cor do evento). */
export const COR_VALIDA = /^(?:[1-9]|1[01]|padrao)$/;
const PADRAO = '(?:padrao|normal|original|de sempre|de antes)(?: d[ao] (?:agenda|calendario|google))?';
const NAO_TEM = 'pret[oa]|branc[oa]|marrom|bege|dourad[oa]|pratead[oa]|prata|ouro|vinho|bordo|magenta|creme|nude|neon|transparente|colorid[oa]|arco[- ]iris';

/** Todas as palavras de cor numa alternativa só, das mais longas para as mais curtas ("azul escuro" antes de "azul"). */
export const PALAVRA_DE_COR = `(?:${['9', '2', '1', '4', '7', '10', '3', '11', '6', '5', '8'].map((id) => CORES.find((c) => c.id === id).jeitos).join('|')})`;
const COR = `(?:${PALAVRA_DE_COR}|${NAO_TEM})`;
// "pizza de banana", "suco de laranja", "a reunião pra Rosa": a mesma palavra é comida ou nome de gente; sem dizer "cor" nem "pinta", elas não bastam
const COR_CERTA = `(?!(?:banana|uva|vinho|tomate|tangerina|mirtilo|manjericao|salvia|coral|salmao|creme|ouro|prata|laranja|rosa|violeta|flamingo|marinho|nude|neon)\\b)${COR}`;
const doTexto = (dita) => {
  for (const id of ['9', '2', '1', '4', '7', '10', '3', '11', '6', '5', '8']) {
    const c = CORES.find((x) => x.id === id);
    if (new RegExp(`^(?:${c.jeitos})$`).test(dita)) return { id: c.id, nome: c.nome, google: c.google };
  }
  if (new RegExp(`^${PADRAO}$`).test(dita)) return { ...COR_PADRAO };
  return new RegExp(`^(?:${NAO_TEM})$`).test(dita) ? { naoTem: dita } : null;
};
/** "vermelho (Tomate)", para o que a pessoa lê; a cor padrão não tem número. */
export const nomeDaCor = (c) => (c?.google ? `${c.nome} (${c.google})` : c?.nome ?? '');
/** A cor pelo número do Google (o evento sem cor própria usa a da agenda). */
export const corPeloId = (id) => { const c = CORES.find((x) => x.id === String(id ?? '')); return c ? { id: c.id, nome: c.nome, google: c.google } : { ...COR_PADRAO }; };
export const LISTA_DE_CORES = CORES.map((c) => c.nome).join(', ');
export const TEXTO_CORES = `As cores do Google Agenda são: ${LISTA_DE_CORES}. Também posso voltar para a cor padrão.`;

const limpo = (s) => normChars(String(s ?? '').normalize('NFC')).replace(/["“”'‘’*_`]/g, ' ').replace(/\s+/g, ' ').replace(/^[\s,.:;!?-]+|[\s,.:;!?-]+$/g, '').trim();
const RE_SO_COR = new RegExp(`^(?:(?:ah|hum+|entao|acho que|pode ser|pode|quero|queria|deixa|deixe|bota|bote|coloca|coloque|poe|muda|mude|pinta|pinte|vai de|escolho|prefiro|a cor|cor|em|de|na|no|com|para|pra|pro|o|a|um|uma)[\\s,:]+)*(${COR}|${PADRAO})(?:[\\s,.!]+(?:mesmo|por favor|pfv|pf|obrigad[oa]|valeu|entao|yui))*$`);
const RE_NOME_DO_GOOGLE = new RegExp(` ?\\((?:${CORES.map((c) => normChars(c.google)).join('|')})\\)$`); // "vermelho (Tomate)", como a própria Yui escreve
/** O texto é só uma cor (a resposta ao "qual cor?", ou o que a IA mandou na ferramenta)? */
export function lerCor(texto) {
  const m = RE_SO_COR.exec(limpo(texto).replace(RE_NOME_DO_GOOGLE, ''));
  return m ? doTexto(m[1]) : null;
}

// ── o pedido de mudar a cor de um evento que já existe ──
const ANTES = '(?:(?:yui|e|oi|ei|ola|por favor|pfv|agora|entao|tambem|ja|ah|ok)[\\s,!.:]+)*'
  + '(?:(?:(?:voce|vc|tu) )?(?:poderia|podia|pode|consegue|conseguiria|sabe) |(?:da|daria|tem como|tem jeito de) (?:(?:pra|para) )?(?:(?:voce|vc) )?|(?:eu )?(?:quero|queria|preciso|gostaria) (?:de |que )?(?:(?:voce|vc) )?)?(?:me )?(?:por favor[, ]+)?';
const MUDAR = '(?:mud(?:a|e|ar)|troc(?:a|ar)|troque|alter(?:a|e|ar)|coloc(?:a|ar)|coloque|poe|ponha|por|bot(?:a|e|ar)|deix(?:a|e|ar)|ajust(?:a|e|ar)|pass(?:a|e|ar)|defin(?:e|a|ir)|us(?:a|e|ar)|edit(?:a|e|ar)|corrig(?:e|ir)|corrija|volt(?:a|e|ar)|restaur(?:a|e|ar))';
const RE_COR_DE = new RegExp(`^${ANTES}${MUDAR} (?:a |as |uma |outra )?cor(?:es)?\\b(.*)$`);
const RE_TIRA_COR = new RegExp(`^${ANTES}(?:tir(?:a|e|ar)|remov(?:e|a|er)|limp(?:a|e|ar)|apag(?:a|ar)|apague) (?:a )?cor d[oae]s? (.+)$`);
const RE_PINTA = new RegExp(`^${ANTES}(?:pint(?:a|e|ar)|color(?:e|a|ir))\\b(.*)$`);
const RE_DEIXA = new RegExp(`^${ANTES}(?:deix(?:a|e|ar)|coloc(?:a|ar)|coloque|bot(?:a|e|ar)|poe|ponha|marc(?:a|ar)|marque|destac(?:a|ar)|destaque)\\b(.*)$`);
// "... para vermelho", "... na cor verde", "... de azul escuro", "... (para) a cor padrão"
const NO_FIM = (preposicao) => new RegExp(`^(.*?)(?:^|[\\s,:]+)${preposicao}(${COR}|${PADRAO})$`);
const FIM_COM_COR = NO_FIM('(?:(?:para|pra|pro|por|em|de|como|com|ao|a|na|no) )?(?:(?:a|o) )?(?:cor (?:de )?)?');
const FIM_COM_PREPOSICAO = NO_FIM('(?:(?:de|em) |(?:na|com a|com|de|em) cor (?:de )?)');
const RE_COR_ANTES = new RegExp(`^(?:de )?(${COR}) (?:n[oa]s?|em|ao|a|para|pra|pro|d[oa]s?) (.+)$`); // "coloca a cor vermelha no evento X"
// sem dizer "cor" nem "pinta": "troca a live pra vermelho", "coloca vermelho na live", "deixa o ensaio laranja". Só vale se houver um evento com esse nome
const RE_TROCA = new RegExp(`^(${ANTES}(?:mud(?:a|e|ar)|troc(?:a|ar)|troque|alter(?:a|e|ar)) )((?:o|a|os|as|meu|minha|ess[ea]|aquel[ea]) .+?) (?:para|pra|pro) (?:(?:o |a )?cor (?:de )?(${COR})|(?:o |a )?(${COR_CERTA}))$`);
const RE_X_DEPOIS = new RegExp(`^((?:o|a|os|as|meu|minha|ess[ea]|aquel[ea]) [^,]+), (?:pint(?:a|e)|deix(?:a|e)|bot(?:a|e)|coloca|coloque|poe|ponha) (?:(?:ele|ela) )?(?:(?:de|em|na cor|com a cor) )?(${COR})$`); // "a live de hoje, deixa vermelha"
const RE_COR_NO_X = new RegExp(`^(${COR_CERTA}) (?:n[oa]s?) (.+)$`);
const RE_X_COR = new RegExp(`^((?:o|a|os|as|meu|minha|ess[ea]|aquel[ea]) .+?) (${COR})$`);
const RE_COR_PRIMEIRO = new RegExp(`^(?:(?:de|em|na cor|com a cor|da cor) )(${COR}) ((?:o|a|os|as|meu|minha|ess[ea]|aquel[ea]) .+)$`); // "pinta de laranja o ensaio de hoje"
const RE_OUTRA_COR = new RegExp(`\\b(?:para|pra|pro|de|em|por) ${COR}\\b.*\\be\\b|\\be (?:a|o|as|os)(?: d[oae]s?)? .*\\b(?:para|pra|de|em) ${COR}\\b`);
const RE_E_EVENTO = /^(?:(?:o|a|os|as|um|uma|meu|minha|meus|minhas|esse|essa|esses|essas|aquele|aquela)\s+)?(?:eventos?|compromissos?)\b[\s:,]*/;
const RE_LIGACAO = /^(?:d[oae]s?|n[oa]s?|em|ao?|para|pra|pro)\s+/;
const RE_ARTIGO = /^(?:o|a|os|as|meu|minha|meus|minhas|esse|essa|esses|essas|aquele|aquela)\s+/;
const RE_DO_NOME = /^d[aeo]s?\s+(?=(?!(?:hoje|amanha|segunda|terca|quarta|quinta|sexta|sabado|domingo|dia)\b)[a-z])/; // "os eventos de live" ("o evento das 10h" fica)
const RE_SEM_NOME = /^(?:(?:ele|ela|eles|elas|isso|isto|esse|essa|este|esta|dele|dela|disso|desse|dessa|(?:o |a |esse |essa |d?esse |d?essa |d?este |do |no )?(?:evento|compromisso)(?: ai)?)|)$/;
// "muda a cor do fundo", "pinta o cabelo dela", "deixa o texto em azul": é imagem, texto ou aparelho, não um compromisso
const COISAS = 'fundo|tema|textos?|trechos?|frases?|palavras?|paragrafos?|linhas?|tabelas?|planilhas?|celulas?|colunas?|graficos?|mapas?|quadros?|retratos?|letras?|fontes?|titulo|legendas?|imagem|imagens|fotos?|desenhos?|artes?|logo|logotipo|capa|icone|avatar|banner|botao|site|app|aplicativo|tela|slides?|cargos?|embed|perfil|nick|canal|chat|cabelos?|olhos|pele|maquiagem|batom|boca|skin|mouse|teclado|bandeira|casa|mesa|bolo|roupas?|camisa|camiseta|blusa|calca|saia|vestido|tenis|sapatos?|bolsa|unhas?|carro|moto|bicicleta|paredes?|portas?|janelas?|teto|moveis|movel|sofa|cama|ceu|luz|luzes|lampadas?|led|leds|abajur|fita';
const DE_OUTRO_ASSUNTO = new RegExp(`^(?:${COISAS})\\b`);

/**
 * Lê o pedido de mudar a cor. Só o texto (quem acha o evento é o assistente da escrita). null = não é, ou são dois pedidos na mesma frase.
 * @returns {null | { alvo: string, cor: null | { id: string, nome: string, google?: string } | { naoTem: string }, certo: boolean, exato: boolean }}
 *   `alvo`: o que foi dito do evento, com o dia e a hora ("live de amanhã"; '' = "pinta de verde", o de que se falava); `cor` null: ainda não disse qual;
 *   `certo`: disse "evento" ou "compromisso"; `exato`: a frase serve para muita coisa ("pinta o gato de azul"): só vale para um evento com esse nome inteiro;
 *   `comCor`: a cor veio solta no fim ("a cor da reunião Projeto Azul"), então pode ser parte do nome: o alvo com ela junto; `solto`: nem "cor" nem "pinta" foram ditos ("bota o dentista azul")
 */
export const lerPedidoDeCor = (texto) => ler(texto);
function ler(texto, { varios = false } = {}) {
  const original = String(texto ?? '').normalize('NFC').replace(/["“”‘’]/g, ' ').replace(/\s+/g, ' ').replace(/[\s,.:;!?-]+$/, '').replace(/[\s,]+(?:por favor|pfv|pf|obrigad[oa]|valeu)$/i, '').replace(/[\s,.:;!?-]+$/, '').trim();
  const n = normChars(original);
  if (!n || n.length > 200 || n.length !== original.length) return null;
  const parte = (s) => original.slice(n.length - s.length); // o fim da frase, com os acentos e as maiúsculas do dono
  const tirar = (s, re) => s.slice(re.exec(normChars(s))?.[0].length ?? 0);
  let resto; let cor = null; let exato = false; let solto = false; let sobra = ''; let m;
  // tira a cor do fim. `firme`: a ligação que deixa claro que é a cor. Sem ela, a palavra pode ser do nome ("o aniversário da Rosa", "a reunião Projeto Azul")
  const cortar = (nr, fim, firme) => {
    const inteiro = resto;
    cor = doTexto(fim[2]); resto = resto.slice(0, fim[1].length);
    if (firme.test(nr.slice(fim[1].length, nr.length - fim[2].length))) return;
    if (/(?:^|\s)(?:d[oae]s?|n[oa]s?)\s*$/.test(normChars(resto))) { cor = null; resto = inteiro; } else sobra = inteiro.slice(resto.length);
  };
  if ((m = RE_TIRA_COR.exec(n))) { resto = parte(m[1]); cor = { ...COR_PADRAO }; } else if ((m = RE_COR_DE.exec(n))) {
    resto = parte(m[1]).trim();
    const nr = normChars(resto);
    const antes = RE_COR_ANTES.exec(nr); const fim = FIM_COM_COR.exec(nr);
    if (antes && !fim) { cor = doTexto(antes[1]); resto = resto.slice(nr.length - antes[2].length); } else if (fim) cortar(nr, fim, /\b(?:para|pra|pro|por|em|como|com|ao|na|no|cor)\b/); else if (/^(?:volt|restaur)/.test(n.replace(new RegExp(`^${ANTES}`), ''))) cor = { ...COR_PADRAO };
    if (resto && !RE_LIGACAO.test(normChars(resto)) && !antes) return null; // "muda a cor vermelha": não disse de quê
  } else if ((m = RE_TROCA.exec(n))) {
    resto = original.slice(m[1].length, m[1].length + m[2].length); cor = doTexto(m[3] ?? m[4]); exato = true;
  } else if ((m = RE_X_DEPOIS.exec(n))) {
    resto = original.slice(0, m[1].length); cor = doTexto(m[2]); exato = true;
  } else if ((m = RE_PINTA.exec(n)) || (m = RE_DEIXA.exec(n))) {
    const pinta = RE_PINTA.test(n);
    resto = parte(m[1]).trim();
    const nr = normChars(resto);
    if (/\b(?:na|no|em) (?:(?:minha|meu) )?(?:agenda|calendario)\b/.test(nr)) return null; // "coloca na agenda ... em vermelho" é criar
    const fim = (pinta ? FIM_COM_COR : FIM_COM_PREPOSICAO).exec(nr);
    const primeiro = fim ? null : RE_COR_PRIMEIRO.exec(nr);
    const verbo = pinta ? '' : n.slice(0, n.length - m[1].length);
    const noX = pinta || fim || primeiro ? null : RE_COR_NO_X.exec(nr);
    const xCor = pinta || fim || primeiro || noX || !/(?:deix|bot|coloc|coloqu|po[er]|ponh)\w*\s*$/.test(verbo) ? null : RE_X_COR.exec(nr);
    if (primeiro) { cor = doTexto(primeiro[1]); resto = resto.slice(nr.length - primeiro[2].length); } else if (fim) cortar(nr, fim, /\b(?:para|pra|pro|por|de|em|como|com|ao|na|no|cor)\b/); else if (noX) { cor = doTexto(noX[1]); resto = resto.slice(nr.length - noX[2].length); } else if (xCor) {
      cor = doTexto(xCor[2]); resto = resto.slice(0, xCor[1].length); solto = !/deix\w*\s*$/.test(verbo);
      if (/\s(?:d[oae]s?|n[oa]s?|e)$/.test(normChars(resto))) return null; // "deixa o presente da Rosa"
    } else if (!pinta || !RE_E_EVENTO.test(nr)) return null;
    exato = true;
  } else return null;
  if (!varios && RE_OUTRA_COR.test(normChars(resto))) return null; // "a da live para verde e a do ensaio para azul": quem separa é a conversa
  resto = tirar(resto.trim(), RE_LIGACAO).trim();
  if (RE_SEM_NOME.test(normChars(resto))) return cor ? { alvo: '', cor, certo: false, exato: false } : null;
  const certo = RE_E_EVENTO.test(normChars(resto));
  resto = tirar(certo ? tirar(tirar(resto, RE_E_EVENTO), RE_DO_NOME) : resto, RE_ARTIGO).trim();
  if (!resto || (!certo && DE_OUTRO_ASSUNTO.test(normChars(resto)))) return null;
  return { alvo: resto, cor, certo, exato: exato && !certo, ...(sobra ? { comCor: `${resto}${sobra}`.trim() } : {}), ...(solto && !certo ? { solto } : {}) };
}

const RE_POE_COR = new RegExp(`^${ANTES}(?:${MUDAR}|pint(?:a|e|ar)|color(?:e|a|ir)|marc(?:a|ar)|marque|destac(?:a|ar)|destaque) (?!(?:um|uma|uns|umas) (?!evento|compromisso))(?:${COR} n?[oa]s? |.*\\b(?:em|para|pra|de) ${COR_CERTA}\\b|.*\\bcor (?:de )?${COR}\\b|(?:para |pra )?${COR} a cor d[oae]s? )`); // "deixa laranja o ensaio", "o dentista em azul e a live em verde", "muda para azul a cor da live"; "coloca Barão Vermelho" não
const RE_DUAS_CORES = new RegExp(`\\bem ${COR} e [oa]s? .*\\bem ${COR}$`);
export const RE_UM = /^(?:um|uma|uns|umas)\b/; // "pinta um gato de azul": é um desenho novo, não um evento que já existe
const RE_TEM_DIA = /\b(?:hoje|amanha|segunda|terca|quarta|quinta|sexta|sabado|domingo|dia \d{1,2}|agenda|calendario|eventos?|compromissos?)\b|\b\d{1,2}(?:h|:\d{2})/;
/**
 * O dono está pedindo a cor de um evento, mesmo de um jeito que só a conversa resolve (dois eventos na frase, a ordem trocada)? "pinta um gato de azul" e "deixa a foto em preto" não.
 * Sem "cor", sem "evento" e sem dia, "deixa a mesa verde" pode ser qualquer coisa: quem sabe é a agenda (o assistente procura um evento com esse nome). `talvez`: conta essas também.
 */
export function pedeCorDeEvento(texto, { talvez = false } = {}) {
  const n = limpo(texto);
  const p = ler(texto, { varios: true });
  if (p?.certo) return true;
  if (p?.solto || new RegExp(`\\b(?:${COISAS})\\b`).test(n)) return false;
  const temDia = RE_TEM_DIA.test(n) || RE_DUAS_CORES.test(n);
  return p ? p.alvo !== '' && !RE_UM.test(normChars(p.alvo)) && (talvez || !p.exato || temDia) : RE_POE_COR.test(n) && (temDia || /\bcor d[oa]s?\b/.test(n));
}

// ── a cor dita no pedido de criar ──
const TEMPO_NO_FIM = '(?:\\d{1,2}(?:\\s?h(?:\\d{2})?|:\\d{2})|\\d{1,2} horas?|(?:as|dia) \\d{1,2}|\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?|hoje|amanha|(?:segunda|terca|quarta|quinta|sexta|sabado|domingo)(?:[- ]feira)?|que vem|(?:\\d|h|\\bhoras?) da (?:manha|tarde|noite|madrugada)|\\b(?:hoje|amanha|segunda|terca|quarta|quinta|sexta|sabado|domingo|feira|a|de|pela) (?:manha|tarde|noite|madrugada)|meio[- ]?dia|meia[- ]?noite|(?:\\d{1,2}[oº°]?|primeiro)(?: de)? (?:janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)|agenda|calendario)';
const RE_COR_NA_CRIACAO = new RegExp(`(?:(?<=${TEMPO_NO_FIM})[\\s,;]+(?:e )?|\\s*[,;]\\s*(?:e )?|\\s+e (?=pint|deix|coloc|bot|poe|marc|na cor|com a cor))`
  + `(?:(?:pinta|pinte|deixa|deixe|coloca|coloque|bota|bote|poe|marca|marque) (?:(?:ele|ela|isso|(?:o|esse) evento) )?)?(?:(?:(?:na|com a|com|de|em|a) )?cor (?:de )?|(?:em|de) )(${COR})[\\s.!]*$`);
/** Tira do pedido de criar a cor dita no fim. Sem cor (ou com uma que o Google não tem, que fica no texto): { texto igual, cor: null }. */
export function tirarCorDaCriacao(texto) {
  const t = String(texto ?? '').normalize('NFC');
  const semFim = t.replace(/[\s,]+(?:por favor|pfv|pf|obrigad[oa]|valeu)[\s.!]*$/i, '');
  const m = t.includes('\n') ? null : RE_COR_NA_CRIACAO.exec(normChars(semFim));
  const cor = m ? doTexto(m[1]) : null;
  return cor?.id && cor.id !== 'padrao' ? { texto: semFim.slice(0, m.index), cor } : { texto, cor: null };
}
