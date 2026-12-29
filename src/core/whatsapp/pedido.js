/**
 * Reconhece o pedido sobre o WhatsApp na fala do dono e a resposta dele à prévia. Sem rede e sem IA: só regras.
 *
 * As regras rodam sobre uma cópia sem acento e em minúsculas do MESMO tamanho da fala (`n`), e o nome e o texto a enviar são
 * recortados do original nas mesmas posições. As expressões são presas ao ponto onde se está (flag y): o custo não explode.
 */
import { limparTexto } from './texto.js';
import { ouveAudio } from './modo.js';

const MAX_FALA = 3000;
const MAX_PALAVRAS_DO_NOME = 8;

/** Mesmo tamanho do original. Emoji vira '¤' (e não espaço) para não ser engolido junto com os espaços. */
function normal(s) {
  return Array.from(s)
    .map((c) => {
      if (c.length > 1) return '¤'.repeat(c.length);
      if (c === '\t' || c === '\u00A0') return ' ';
      return c.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().slice(0, 1) || ' ';
    })
    .join('');
}

const WA = '(?:whats ?app|whatsap|whats|zap ?zap|zap|wpp|wats)(?![a-z0-9])';
const FIM = '(?![a-z0-9])';
const cola = (fonte) => new RegExp(fonte, 'y');

/** Casa `re` (flag y) na posição `i`; devolve o casamento ou null. */
function em(re, n, i) {
  re.lastIndex = i;
  return re.exec(n);
}
const pula = (n, i) => { while (n[i] === ' ') i++; return i; };

// ── peças ──
const DIA = '(?:segunda|terca|quarta|quinta|sexta|sabado|domingo)(?:-feira)?';
const QUANTO = '(?:\\d{1,4}|um|uma|dois|duas|tres|cinco|dez|quinze|vinte|trinta|meia)';
const UNIDADE = '(?:minutos?|min|horas?|hrs?|h|dias?)';
const TEMPO = cola(`(?:hoje|amanha|depois de amanha|mais tarde|semana que vem|na semana que vem`
  + `|(?:daqui(?: a)?|em) ${QUANTO} ?${UNIDADE}(?: e meia)?`
  + `|(?:as|a|umas) \\d{1,2}(?:[:h]\\d{0,2})?(?: ?(?:horas?|hrs?))?(?: da (?:manha|tarde|noite))?`
  + `|\\d{1,2}(?:h\\d{0,2}|:\\d\\d)|ao meio[- ]dia|a meia[- ]noite`
  + `|(?:(?:na|no|nesta|neste|essa|esta) )?(?:(?:proxima|proximo) )?${DIA}|(?:no )?dia \\d{1,2}(?:/\\d{1,2})?|\\d{1,2}/\\d{1,2}`
  + `|(?:de|a|pela) (?:manha|tarde|noite|madrugada)|cedo)${FIM}`);
const CITA = cola(`(?:no|na|do|pelo|pela|via|por) ${WA}`);
const ENCHE = cola(`(?:agora|ja|tambem|de novo|por favor|por gentileza|pfv|rapidinho|ai|la)${FIM}`);

// antes do verbo: nome dela, cortesia, "você pode", e o WhatsApp dito primeiro
const ABERTURA = [
  cola(`(?:(?:oi|ola|ei|hey|e ai|o)[ ,!]+)?yui${FIM}[ ,:!.\\n-]*`),
  cola('(?:oi|ola|ei|hey|opa|entao|agora|ok|beleza|blz|ah)[,!] *'),
  cola('(?:entao|agora|ai|e) +(?!ai )'),
  cola(`(?:voce|vc|tu) +(?=(?:manda|envia|avisa|fala|diz|responde|pergunta)${FIM})`),
  cola(`(?:eu )?(?:quero|queria|preciso) +(?=(?:mandar|enviar|avisar|responder|ver|olhar|conferir|checar|mostrar|contar|resumir|ler|abrir)${FIM})`),
  cola(`(?:me )?(?:faz|faca|fazer) (?:o |um )?favor${FIM}(?: de${FIM})?[ ,:]*`),
  cola(`(?:por favor|por gentileza|pfv|pf)${FIM}[ ,]*`),
  cola(`(?:(?:voce|vc) )?(?:pode|poderia|consegue|conseguiria|da pra|da para|tem como)${FIM}(?: (?:voce|vc)${FIM})?[ ,]*`),
  cola(`(?:eu )?(?:quero|queria|preciso) que${FIM}(?: (?:voce|vc|tu)${FIM})?[ ,]*`),
];

const VERBO = cola(`(manda|mandar|mande|envia|enviar|envie|avisa|avisar|avise|fala|falar|fale|diz|diga|dizer|responde|responder|responda|escreve|escrever|escreva|pergunta|perguntar|pergunte)${FIM}`);
const ARTIGO_DO_OBJETO = '(?:(?:um|uma|essa|esta|esse|este|a|o|as|os|umas|uns) )?';
const NAO_TEXTO = cola(`${ARTIGO_DO_OBJETO}(?:(mensagem|msg) (?:de |em )(?:voz|audio)|(?:foto|imagem|video|audio|arquivo|documento|pdf|figurinha|localizacao|ligacao|print)s?)${FIM}`);
const RECADO = cola(`${ARTIGO_DO_OBJETO}(?:nova )?(?:(mensage(?:m|ns)|mensagenzinha|msgs?|recadinho|recado|textinho)|(${WA}))${FIM}(?: (?:de|em) texto${FIM})?`);

const DO_ZAP_DE = cola(`(?:no|pro|para o|pra o|ao) ${WA} (?:da|do|de) `);
const GRUPO = cola(`(?:(?:(?:pra|para|pro|a|ao)(?: (?:o|a))?|no|o) )?grupo${FIM}(?: (?:da|do|de)${FIM})? *`);
const PREPOSICAO = cola('(pra|para|pro|ao|a)(?: (?:o|a)(?= ))? +');
const ARTIGO = cola('(o|a) +');
const POSSESSIVO = cola('(?:minha|meu|nossa|nosso|tua|teu|sua|seu) +');
const TELEFONE = cola('\\+?\\d[\\d ()-]{6,}\\d');
const PALAVRA = cola('[^ \\n,:;"“”«»!?]+');
const FIM_DO_NOME = cola(`(?:que|q|dizendo|falando|avisando|perguntando|(?:falar|dizer|avisar|de) que|assim|sobre|pra|para|pro|se|quando|onde|como|porque|e (?:pra|para|pro|a|ao|avisa|avise|diz|diga|fala|fale|pergunta|pergunte))${FIM}`);
// "ela/ele" entre a ligação e o recado ("avisando ela que", "perguntando pra ela se") é a própria pessoa: sai junto
const PRA_ELA = '(?:(?:pra|para|a) )?(?:ela|ele)';
const ASSIM = `assim(?! que${FIM})`; // "assim que der eu ligo" é do recado
const LIGACAO = cola(`(?:,? *e (?:avisa|avise|diz|diga|fala|fale)(?: ${PRA_ELA})? que${FIM}|,? *e (pergunta|pergunte)(?: ${PRA_ELA})? se${FIM}`
  + `|,? *(?:so )?(?:pra|para) (?:dizer|avisar|falar)(?: ${PRA_ELA})? (?:que|q)${FIM} *:?|,? *o seguinte${FIM} *,?`
  + `|,? *(?:so )?(?:dizendo|falando|avisando)(?: (?:pra|para|a) (?:ela|ele)| (?:ela|ele)(?= que${FIM}))?(?: que)?(?: ${ASSIM})?${FIM}`
  + `|,? *(perguntando)(?: ${PRA_ELA}(?= se${FIM}))?(?: se)?${FIM}|,? *(?:(?:falar|dizer|avisar|de) )?(?:que|q|${ASSIM})${FIM}) *:?|,?(?: *urgente)? *:|\\n`);
const CORTESIA = cola(`,? *(?:por favor|pfv)${FIM} *,? *`);
const QUE_DO_TEXTO = cola(`,? *(?=que (?:horas?|dia|tal)${FIM})`); // "que horas você chega?": esse "que" é do recado
const SEPARADOR = cola(',|[-–—] ');
// fecham o nome, mas não na primeira palavra: há contato que começa com "Só"
const FECHA_DEPOIS_DO_NOME = cola(`(?:so|pedindo|urgente|agradecendo|o seguinte)${FIM}`);
const ABREVIADO = /^(?:\p{L}{1,2}|dra|sra|srta|prof|profa|eng|adv)\.$/iu; // "Dr. Bruno": o ponto não fecha o nome
const SE = cola(`se${FIM} *`);
const MAIS_UM = cola(',? *e (?:(?:pra|para|pro|ao|a) )|, *(?:pra|para|pro) ');

// destino que não é o WhatsApp
const OUTRO_DESTINO = /(?<![a-z])(?:discord|e-?mail|gmail|telegram|instagram|insta|sms|live|canal|servidor|dm|drive|desktop|celular|laboratorio|lab|agenda|lista|obsidian|chat)(?![a-z])/;
const PRONOME = /^(?:mim|me|eu|tu|essas|esses|estas|estes|aquelas|aqueles|novos|novas|ele|ela|eles|elas|gente|nos|voce|voces|vc|vcs|alguem|galera|pessoal|turma)$/;
const TODOS = /^(?:todo mundo|todos|todas|geral)(?![a-z])/;
// o que vem depois de "pra" e não é nome de ninguém ("manda pra frente", "fala a verdade, ...")
const NAO_E_NOME = /^(?:frente|cima|baixo|la|ca|aqui|ali|fora|dentro|isso|esse|essa|este|esta|isto|aquele|aquela|um|uma|uns|o|a|de|do|da|em|no|na|quem|qual|quanto|mais|menos|outro|outra|ver|final|proxima|proximo|lixeira|fila|fundo|topo|inicio|por|futuro|legenda|status|curriculo|ingles|portugues|espanhol|frances|italiano|alemao|japones)$/;

const ASPAS = { '"': '"', "'": "'", '“': '”', '‘': '’', '«': '»' };

/**
 * Tira do fim "no WhatsApp" e "por favor", guardando a pontuação. Olha só o rabo do texto (custo fixo).
 * Com o WhatsApp já citado antes, o "no zap" é do recado; depois de dois-pontos, o "por favor" também.
 */
function semRabo(texto, { pedindo = false, jaCitou = false, doisPontos = false } = {}) {
  let s = texto;
  let citou = false;
  for (let volta = 0; volta < 4; volta++) {
    const corte = Math.max(0, s.length - 48);
    const rabo = normal(s.slice(corte));
    const m = new RegExp(`(?<![a-z0-9])(?:((?:no|pelo) ${WA})|por favor|pfv)([ .!?…]{0,6})$`).exec(rabo);
    if (!m || (m[1] ? jaCitou : doisPontos)) break;
    const i = corte + m.index;
    if (i > 0 && !/[ ,;.!?\n]/.test(s[i - 1])) break;
    if (m[1]) citou = true;
    let antes = s.slice(0, i).trimEnd();
    while (antes.endsWith(',') || antes.endsWith(';')) antes = antes.slice(0, -1).trimEnd();
    // em "você pode ..., por favor?" o "?" é do pedido, não do recado
    s = !m[1] && pedindo && m[2].includes('?') ? antes : antes + s.slice(s.length - m[2].length).trim();
  }
  return { texto: s, citou };
}

/** As regras do texto a enviar: aspas = literal; fora delas, primeira maiúscula e sem o "no zap"/"por favor" do fim. */
function textoAEnviar(bruto, { pergunta = false, ...rabo } = {}) {
  const { texto: s, citou } = semRabo(String(bruto).trim(), rabo);
  const fecha = ASPAS[s[0]];
  if (fecha) {
    let fim = s.length;
    while (fim > 1 && '.!?, '.includes(s[fim - 1])) fim--;
    const dentro = s.slice(1, fim - 1);
    if (fim >= 2 && s[fim - 1] === fecha && !(fecha !== "'" && fecha !== '’' && dentro.includes(fecha))) return { texto: dentro.trim() || null, citou };
  }
  let t = s;
  if (!/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(t)) return { texto: null, citou };
  if (pergunta) t = t.replace(/^(?:ela|ele)(?![\p{L}])/iu, 'você');
  if (/^\p{Ll}/u.test(t) && !/^(?:https?:|www\.)/i.test(t)) t = t[0].toUpperCase() + t.slice(1);
  if (pergunta && !t.endsWith('?')) t = `${t.replace(/[.! ]+$/, '')}?`;
  return { texto: t, citou };
}

/** Anda pela abertura da fala. Devolve onde o pedido começa, se citou o WhatsApp e se veio horário na frente. */
function abrir(n) {
  let i = pula(n, 0);
  let cita = false;
  let agendado = false;
  for (let andou = true; andou;) {
    andou = false;
    for (const re of ABERTURA) {
      const m = em(re, n, i);
      if (m?.[0]) { i = pula(n, i + m[0].length); andou = true; }
    }
    const z = em(CITA, n, i);
    const t = z ? null : em(TEMPO, n, i);
    const m = z ?? t;
    if (m) {
      if (z) cita = true; else agendado = true;
      i = pula(n, i + m[0].length);
      while (n[i] === ',' || n[i] === ':') i = pula(n, i + 1);
      andou = true;
    }
  }
  return { i, cita, agendado };
}

/** Onde está o destinatário a partir de `i`; null se ali não há um. */
function destino(o, n, i, verbo) {
  let m = em(DO_ZAP_DE, n, i);
  if (m) return { fim: i + m[0].length, grupo: false, cita: true, prep: 'pra' };
  m = em(GRUPO, n, i);
  if (m) return { fim: i + m[0].length, grupo: true, prep: 'pra' };
  m = em(PREPOSICAO, n, i);
  if (m) return { fim: i + m[0].length, grupo: false, prep: m[1] };
  if (/^(?:avis|respond)/.test(verbo)) {
    m = em(ARTIGO, n, i);
    if (m) return { fim: i + m[0].length, grupo: false, prep: 'a' };
    // "avise Ana que ...": sem artigo, só com cara de nome próprio
    if (/^\p{Lu}/u.test(o.slice(i, i + 2))) return { fim: i, grupo: false, prep: 'a' };
  }
  return null;
}

function lerEnvio(o, n) {
  const ab = abrir(n);
  const v = em(VERBO, n, ab.i);
  if (!v) return null;
  const verbo = v[1];
  let i = pula(n, ab.i + v[0].length);
  let cita = ab.cita;
  let agendado = ab.agendado;
  let naoTexto = false;
  let recado = false;
  let citado = null; // texto entre aspas dito antes do destinatário

  const enfeites = () => {
    for (;;) {
      if (em(DO_ZAP_DE, n, i)) return;
      const z = em(CITA, n, i);
      const t = z ? null : em(TEMPO, n, i);
      const m = z ?? t ?? em(ENCHE, n, i);
      if (!m) return;
      if (z) cita = true;
      if (t) agendado = true;
      i = pula(n, i + m[0].length);
    }
  };
  enfeites();
  const nt = em(NAO_TEXTO, n, i);
  if (nt) {
    naoTexto = true;
    if (nt[1]) recado = true;
    i = pula(n, i + nt[0].length);
  } else {
    const r = em(RECADO, n, i);
    if (r) {
      if (r[1]) recado = true; else cita = true;
      i = pula(n, i + r[0].length);
    }
  }
  enfeites();
  const fecha = ASPAS[o[i]];
  if (fecha) {
    const j = o.indexOf(fecha, i + 1);
    if (j > i) {
      citado = o.slice(i + 1, j);
      i = pula(n, j + 1);
      enfeites();
    }
  }

  let d = destino(o, n, i, verbo);
  let perdido = false; // há algo que não entendi entre o verbo e o destinatário
  if (!d && verbo.startsWith('escrev') === false) {
    // só procura mais adiante quando a fala é claramente uma mensagem, e nunca por cima de um "que"
    const linha = n.slice(i, i + 120).split('\n')[0];
    const citaNaLinha = cita || new RegExp(`(?<![a-z])${WA}`).test(linha);
    if (citaNaLinha || recado || naoTexto) {
      const m = /(?<![a-z])(?:pra|para|pro) /.exec(linha);
      if (m && !/(?<![a-z])(?:que|dizendo|falando|avisando|perguntando)(?![a-z])|:/.test(linha.slice(0, m.index))) {
        perdido = true;
        i += m.index;
        d = destino(o, n, i, verbo);
      }
    }
  }
  if (!d) return null;
  if (d.cita) cita = true;
  const antesDoNome = n.slice(ab.i, i);
  i = pula(n, d.fim);
  const pos = em(POSSESSIVO, n, i);
  if (pos) i += pos[0].length;

  // ── o nome ──
  const nome = [];
  let fechado = false;
  let ponto = false;
  const tel = em(TELEFONE, n, i);
  if (tel) {
    nome.push(o.slice(i, i + tel[0].length));
    i += tel[0].length;
    fechado = true;
  }
  for (;;) {
    i = pula(n, i);
    if (i >= n.length || ASPAS[o[i]]) break;
    const z = em(CITA, n, i);
    if (z) { cita = true; fechado = true; i += z[0].length; continue; }
    // "Futebol de Sexta" é nome, não horário
    const t = /^(?:de|da|do)$/i.test(nome[nome.length - 1] ?? '') && em(cola(`${DIA}${FIM}`), n, i) ? null : em(TEMPO, n, i);
    if (t) { agendado = true; fechado = true; i += t[0].length; continue; }
    const e = em(ENCHE, n, i);
    if (e) { fechado = true; i += e[0].length; continue; }
    if (fechado || nome.length >= MAX_PALAVRAS_DO_NOME || em(FIM_DO_NOME, n, i) || em(SEPARADOR, n, i)) break;
    if (nome.length && em(FECHA_DEPOIS_DO_NOME, n, i)) break;
    const p = em(PALAVRA, n, i);
    if (!p) break;
    nome.push(o.slice(i, i + p[0].length));
    i += p[0].length;
    // "pra mãe. cheguei bem": o ponto fecha o nome
    if (p[0].endsWith('.') && !ABREVIADO.test(p[0]) && n.slice(i).trim()) { ponto = true; break; }
  }
  let para = nome.join(' ');
  while (para.endsWith('.')) para = para.slice(0, -1);
  if (!para) return null;
  const chave = normal(para);
  const primeira = chave.split(' ')[0];

  // ── a ligação e o texto ──
  let bruto = null;
  let pergunta = false;
  let ligou = false;
  let varios = false;
  i = pula(n, i);
  const cortesia = em(CORTESIA, n, i)?.[0].length; // "pra Ana, por favor, que cheguei"
  if (cortesia && em(LIGACAO, n, i + cortesia)) i += cortesia;
  let solto = false; // a ligação é um "que": o "?" do fim pode ser do pedido
  const doTexto = em(QUE_DO_TEXTO, n, i);
  if (ponto) bruto = o.slice(i); // só vale nos pedidos fortes, como a vírgula
  else if (em(MAIS_UM, n, i)) varios = true;
  else if (doTexto) {
    ligou = true;
    bruto = o.slice(i + doTexto[0].length);
  } else if (verbo.startsWith('pergunt') && i < n.length && !/[:\n"“']/.test(n[i])) {
    ligou = true;
    pergunta = true;
    bruto = o.slice(i + (em(SE, n, i)?.[0].length ?? 0));
  } else {
    const l = em(LIGACAO, n, i);
    if (l) {
      ligou = true;
      pergunta = Boolean(l[1] || l[2]);
      solto = !pergunta && !/[:\n]$/.test(l[0]);
      bruto = o.slice(i + l[0].length);
    } else if (ASPAS[o[i]]) {
      ligou = true;
      bruto = o.slice(i);
    } else if (em(SEPARADOR, n, i)) {
      bruto = o.slice(i + 1); // só vale nos pedidos fortes
    }
  }
  const sobrou = !ligou && !varios && i < n.length && !/^[ .!?…,]*$/.test(n.slice(i));
  let texto = null;
  if (bruto !== null) {
    const pedindo = /(?<![a-z])(?:pode|poderia|consegue|conseguiria|da pra|da para|tem como)(?![a-z])/.test(n.slice(0, ab.i));
    const doisPontos = /: *$/.test(o.slice(0, o.length - bruto.length));
    const r = textoAEnviar(bruto, { pergunta, pedindo, jaCitou: cita, doisPontos });
    texto = r.texto;
    // "você pode avisar a Ana que cheguei?": o "?" é do pedido
    if (texto && solto && pedindo && !ASPAS[bruto.trim()[0]]) texto = texto.replace(/\s*\?+$/, '') || null;
    if (r.citou) cita = true;
  } else if (sobrou) {
    const r = semRabo(o.slice(i));
    if (r.citou) cita = true;
  }
  if (citado !== null) {
    if (texto) return null;
    texto = citado.trim() || null;
    ligou = true;
  }

  // "escreve uma mensagem de aniversário pra Ana" pede um texto à IA: escrever só é daqui citando o WhatsApp
  // "manda uma mensagem pra alegrar meu dia" também: verbo no lugar do nome só vale se for mesmo um contato
  const forte = cita || (recado && !verbo.startsWith('escrev') && !(!d.grupo && /^\p{Ll}/u.test(para) && /(?:ar|er|ir)$/.test(primeira)));
  const todos = TODOS.test(chave);
  if (todos) varios = true;
  const proprio = chave === 'mim' && cita;
  if (!cita) {
    if (OUTRO_DESTINO.test(antesDoNome) || (!d.grupo && OUTRO_DESTINO.test(chave))) return null;
    if (!d.grupo && !todos && (PRONOME.test(primeira) || chave.startsWith('a gente'))) return null;
  }
  if (!todos && !d.grupo && NAO_E_NOME.test(primeira)) return null;
  if (!forte) {
    // pedido fraco: só com cara de recado mesmo. Sobra sem ligação, vírgula solta ou "a ..." sem texto não são
    if (verbo.startsWith('escrev') || naoTexto || perdido || todos) return null;
    if (!ligou && !varios && (sobrou || bruto !== null || d.prep === 'a' || d.prep === 'ao')) return null;
  }
  return {
    tipo: 'enviar', forte, para, grupo: d.grupo, texto: varios || naoTexto ? null : texto,
    ...(agendado ? { agendado: true } : {}), ...(varios ? { varios: true } : {}), ...(naoTexto ? { naoTexto: true } : {}), ...(proprio ? { proprio: true } : {}),
  };
}

// ── ler, apagar e estado: a fala INTEIRA tem de casar ──
const NOME = "((?:[a-z0-9¤'.-]+)(?: [a-z0-9¤'.-]+){0,3}?)";
const NO_WA = `(?: (?:no|pelo|do|na) (?:meu )?${WA})`;
const QUANDO = '(?: (?:hoje|ontem|agora|ai|de novo|de hoje|de ontem|pra mim|para mim))*';
const NO_MEIO = '(?:(?<! de) (?:hoje|ontem))?'; // entre o nome do grupo e o "no zap"; "de hoje" pode ser do nome
const APAGA = '(?:apaga|apague|apagar|limpa|limpe|limpar|esquece|esqueca|esquecer|deleta|delete)';
const DIZER = '(?:disse|mandou|falou|escreveu|respondeu)';
const NAO_E_PESSOA = /^(?:eu|voce|vc|ele|ela|eles|elas|a gente|gente|nos|isso|que|quem|yui)(?![a-z])/;
// "a conversa de ontem", "a mensagem de erro", "o grupo do zap": ali não há o nome de ninguém
const NAO_E_ALVO = /^(?:um|uma|o|a|os|as|esse|essa|este|esta|aquele|aquela|nosso|nossa|hoje|ontem|amanha|agora|erro|logs?|commit|aviso|bom|boa|boas|voz|audio|sistema|console|terminal|whats ?app|whatsap|whats|zap ?zap|zap|wpp|wats)(?![a-z0-9])/;
const OUTRA_VEZ = /(?<!(?:tem|teve|ha|algo|nada|coisa|chegou|chegaram|veio|rolou|entrou|perdi|apareceu) )de novo(?![a-z])/g; // "resume de novo" repete; "o que tem de novo" é novidade
const VARIOS_DE_UMA_VEZ = /^(?:pessoal|galera|povo|turma|alguem|todo mundo|todos)(?![a-z])/; // só vale como nome de grupo
const MEU = '(?:(?:minha|meu) )?';
const NELE = `(?: (?:no|pelo) (?:meu )?${WA})`; // sem "do": "as novidades do WhatsApp" são as do aplicativo

const inteira = (fonte) => new RegExp(`^(?:${fonte})$`, 'd');
const ESTADO = inteira(`(?:(?:o |meu )?${WA} (?:(?:ta|esta|continua|ficou) (?:conectado|desconectado|ligado|funcionando|online|on)|caiu)(?: ai| agora| ainda)?`
  + `|como (?:esta|ta|anda) (?:o |a conexao do )${WA}|(?:voce |vc )?(?:ta|esta) conectad[ao] (?:no|ao) ${WA})`);
const APAGAR = inteira(`${APAGA} (?:(?:tudo )?(?:o )?que (?:voce |vc )?(?:guardou|salvou|tem guardado|tem salvo) (?:do|no|sobre o) (?:meu )?${WA}`
  + `|(?:a |as |o )?(?:copia|cache|historico|mensagens guardadas|mensagens salvas) do (?:meu )?${WA}|(?:tudo|as mensagens) do (?:meu )?${WA}|(?:o |meu )?${WA})`);

// conectar e desconectar o aparelho (o QR code): só o WhatsApp do próprio dono, sem nada depois ("web", "da loja" e "do Bruno" ficam fora)
const MEU_WA = `(?:o |a |ao )?(?:meu )?${WA}`;
const MAIS = '(?: (?:de novo|agora|ai|aqui|na yui|pra mim|me|por favor|pfv))*';
const QUERO = '(?:eu )?(?:quero|queria|preciso)';
const QR_DO_ZAP = `(?:qr ?code|qr|codigo qr) (?:do|pro|para o) (?:meu )?${WA}`;
const CONECTAR = inteira(`(?:${QUERO} )?(?:me )?(?:conecta|conecte|conectar|reconecta|reconecte|reconectar|pareia|pareie|parear|vincula|vincule|vincular) (?:(?:no|do|com) )?${MEU_WA}${MAIS}`
  + `|(?:${QUERO}|(?:me )?(?:mostra|mostre|mostrar|manda|mande|mandar|envia|envie|gera|gere|gerar|cade)(?: me)?)(?: (?:o|um))?(?: novo)? ${QR_DO_ZAP}${MAIS}`
  // o pedido sem verbo: só "QR code", que "o QR do zap" solto pode ser outro assunto
  + `|(?:qr ?code|codigo qr) (?:do|pro|para o) (?:meu )?${WA}${MAIS}`);
const DESCONECTAR = inteira(`(?:me )?(?:(?:desconecta|desconecte|desconectar|desvincula|desvincule|desvincular) (?:(?:no|do|com) )?`
  + `|(?:para|pare|parar) de ler (?:(?:as )?minhas mensagens d[oe] )?)${MEU_WA}${MAIS}`);

// pedir para ver: imperativo e infinitivo. "abrir" fica de fora: sozinho é abrir o programa (o Desktop faz), nunca ler
const VER = '(?:resume|resuma|resumir|le|leia|ler|mostra|mostre|mostrar|ve|veja|ver|olha|olhe|olhar|confere|confira|conferir|checa|cheque|checar|conta|contar)';
const ABRE = '(?:abre|abra|abrir)';
const DA_CONVERSA = `(?: (?:as|a))?(?: ultimas)? (?:mensagens|mensagem|conversa) (?:da|do|de|com a|com o|com) ${MEU}`;
const NAO_E_O_DO_DONO = /^(?:empresa|loja|golpe)(?: d[aeo] .+)?$/; // "o zap da loja" é o número de outro, não uma conversa dele
// "zap?", "e no zap?": sem verbo só com "?" e só "zap"/"wpp" ("e o whatsapp?" costuma seguir outro assunto)
const SO_O_ZAP = /^ *(?:(?:oi )?yui[ ,:!]+)?(?:e (?:o |no )?)?(?:zap ?zap|zap|wpp) ?\?[ .!?]*$/;

// "transcreve o áudio da Ana": o que foi dito, palavra por palavra
const VOZ = '(?:ultim[oa]s? )?(?:audios?|mensage(?:m|ns) de voz)(?: (?:de hoje|de ontem|nov[oa]s?))?';
const EM_TEXTO = '(?:pra|para|em|por) texto';
const PASSA = '(?:passa|passe|passar|converte|converta|converter|transforma|transforme|transformar|coloca|coloque|bota)'; // só com "em texto": "passa o áudio pro Bruno" é outra coisa
const TRANSCREVE = `(?:me )?(?:transcreve|transcreva|transcrever|ouve|ouca|ouvir|escuta|escute|escutar|${PASSA}(?: ${EM_TEXTO})?|${VER})(?: me)?(?: ai)?(?: pra mim)?(?: tod[oa]s?)?(?: (?:o|a|os|as|esse|essa|esses|essas))?(?: (?:meu|minha|meus|minhas))? ${VOZ}`;
const GRAVOU = '(?:(?: que)?(?: (?:ela|ele))?(?: ja)?(?: me)? (?:mandou|enviou|gravou|deixou|chegou|chegaram))?';
const NO_GRUPO = '(?:do|no) grupo(?: (?:da|do|de))?';
const FALARAM = '(?:diz|dizem|tem|fala|falam|disseram|falaram|mandaram|contaram)';
const DE_ALGUEM = `(?: (?:do|no) (?:meu )?${WA})? (?:da|do|de|que a|que o|que) ${MEU}`;
// "o áudio que chegou", "que eu mandei", "do vídeo que a Ana mandou"
const NAO_E_QUEM_GRAVOU = /^(?:chegou|chegaram|recebi|mandei|enviei|gravei|mandaram|enviaram|videos?|musicas?|filme|live|discord|youtube|podcast)(?![a-z])|^(?:eu|me|te) |(?<![a-z])que(?![a-z])/;

const LER = [
  // [expressão, { grupo, nome (índice da captura), de (índice de quem falou no grupo), fraca (pode valer sem citar), periodo, pergunta (só com "?"), livre (nome sem veto), resto, veto, audio }]
  { re: inteira(`${TRANSCREVE} (?:do|no) (?:meu )?${WA}${QUANDO}`), audio: true },
  { re: inteira(`${TRANSCREVE} que (?:chegou|chegaram|(?:eu )?recebi|(?:me )?mandaram)${QUANDO}${NO_WA}${QUANDO}`), audio: true },
  { re: inteira(`(?:(?:me )?${VER} )?(?:o que|que) ${FALARAM} n?[oa]s? ${VOZ} (?:do|no) (?:meu )?${WA}${QUANDO}`), audio: true },
  { re: inteira(`(?:(?:me )?${VER} )?(?:o que|que) ${FALARAM} n?[oa]s? ${VOZ} ${NO_GRUPO} ${NOME}${NO_MEIO}(${NO_WA})?${QUANDO}`), nome: 1, wa: 2, grupo: true, fraca: true, audio: true },
  // de uma pessoa dentro de um grupo
  { re: inteira(`(?:(?:me )?${VER} )?(?:o que|que) (?:e que )?(?:(?:a|o) )?${MEU}${NOME} (?:me )?(?:${DIZER}|diz|fala) n[oa]s? ${VOZ} ${NO_GRUPO} ${NOME}${NO_MEIO}(${NO_WA})?${QUANDO}`), de: 1, nome: 2, wa: 3, grupo: true, fraca: true, audio: true },
  { re: inteira(`(?:${TRANSCREVE}|(?:(?:me )?${VER} )?(?:o que|que) ${FALARAM} n?[oa]s? ${VOZ})${DE_ALGUEM}${NOME}${GRAVOU}${QUANDO} ${NO_GRUPO} ${NOME}${NO_MEIO}(${NO_WA})?${QUANDO}`), de: 1, nome: 2, wa: 3, grupo: true, fraca: true, audio: true },
  { re: inteira(`${TRANSCREVE}(?: que (?:chegou|chegaram|(?:eu )?recebi|(?:me )?mandaram))?${QUANDO} ${NO_GRUPO} ${NOME}${NO_MEIO}(${NO_WA})?${QUANDO}`), nome: 1, wa: 2, grupo: true, fraca: true, audio: true },
  { re: inteira(`${TRANSCREVE}${DE_ALGUEM}${NOME}${GRAVOU}${QUANDO}(${NO_WA})?${QUANDO}`), nome: 1, wa: 2, fraca: true, audio: true, veto: NAO_E_QUEM_GRAVOU },
  { re: inteira(`(?:(?:me )?${VER} )?(?:o que|que) (?:e que )?(?:(?:a|o) )?${MEU}${NOME} (?:me )?(?:${DIZER}|diz|fala) n[oa]s? ${VOZ}${GRAVOU}${QUANDO}(${NO_WA})?${QUANDO}`), nome: 1, wa: 2, fraca: true, audio: true, veto: NAO_E_QUEM_GRAVOU },
  { re: inteira(`(?:(?:me )?${VER} )?(?:o que|que) (?:diz|tem|fala) n?[oa]s? ${VOZ}${DE_ALGUEM}${NOME}${GRAVOU}${QUANDO}(${NO_WA})?${QUANDO}`), nome: 1, wa: 2, fraca: true, audio: true, veto: NAO_E_QUEM_GRAVOU },
  // o que o resumo anterior deixou de fora
  { re: inteira(`(?:(?:me )?${VER} )?(?:(?:o )?resto|(?:as )?outras (?:conversas|mensagens)|mais) (?:do|no) (?:meu )?${WA}(?: (?:agora|ai|de novo|pra mim|para mim))*`), resto: true },
  { re: inteira(`(?:continua(?: com)?(?: o)?(?: resumo do)?(?: meu)? ${WA}|(?:ainda )?tem mais(?: (?:coisa|algo|alguma|alguma coisa|mensagem|mensagens))? no (?:meu )?${WA}|o que mais (?:tem|chegou) no (?:meu )?${WA})(?: (?:ai|pra mim|para mim))*`), resto: true },
  { re: inteira(`(?:algo|nada|alguma coisa)(?: (?:novo|de novo))?${NELE}${QUANDO}`), pergunta: true },
  { re: inteira(`(?:(?:me )?(?:${VER}|fala|diz)(?: me)? )?(?:o que|que|quais mensagens) (?:e que )?(?:chegou|chegaram|tem|ha|teve|entrou|rolou|(?:eu )?perdi)(?: de novo| de mensagem)?${QUANDO}${NO_WA}${QUANDO}`) },
  { re: inteira(`(?:me )?(?:${VER}|da uma olhada n[oa]s?)(?: tudo(?: (?:do|no))?)?(?: (?:o|a|as|os|meu|minha|minhas|meus))*(?: (?:ultimas )?(?:mensagens|conversas?)(?: (?:novas|de hoje|de ontem))? (?:do|no|da))?(?: meu)? ${WA}${QUANDO}`) },
  { re: inteira(`(?:(?:me )?(?:faz|faca|da|de) )?(?:um )?resumo (?:do|no) (?:meu )?${WA}${QUANDO}`) },
  { re: inteira(`alguem (?:me )?(?:chamou|mandou|escreveu|falou|respondeu)(?: (?:mensagem|msg|comigo|algo|alguma coisa))?${QUANDO}${NELE}${QUANDO}`) },
  { re: inteira(`(?:tem )?(?:alguma )?(?:novidades?|mensage(?:m|ns) novas?)${QUANDO}${NELE}${QUANDO}`), periodo: 'novas' },
  { re: inteira(`(?:(?:me )?${VER}(?: (?:o|as mensagens do|a conversa do))?(?: ${WA} do)?|(?:(?:me )?${ABRE} )?(?:as mensagens|a conversa) do) grupo(?: (?:da|do|de))? ${NOME}${NO_MEIO}(${NO_WA})?${QUANDO}`), nome: 1, wa: 2, grupo: true, fraca: true },
  { re: inteira(`(?:(?:me )?${VER}(?: me)? )?(?:o que|que) (?:e que )?(?:falaram|mandaram|disseram|escreveram|rolou|esta rolando|ta rolando|estao falando|tao falando|tem(?: de novo)?)${QUANDO} no grupo(?: (?:da|do|de))? ${NOME}${NO_MEIO}(${NO_WA})?${QUANDO}`), nome: 1, wa: 2, grupo: true, fraca: true },
  { re: inteira(`(?:me )?${VER}${DA_CONVERSA}${NOME}${QUANDO}(${NO_WA})?${QUANDO}`), nome: 1, wa: 2, fraca: true },
  // abrir uma conversa só é ler quando ele diz que é no WhatsApp
  { re: inteira(`(?:me )?${ABRE}${DA_CONVERSA}${NOME}${QUANDO}(${NO_WA})${QUANDO}`), nome: 1, wa: 2, fraca: true },
  { re: inteira(`(?:me )?${VER}(?: o)? ${WA} (?:da|do|de) ${MEU}(?!grupo )${NOME}${QUANDO}`), nome: 1, fraca: true, veto: NAO_E_O_DO_DONO },
  { re: inteira(`(?:tem|chegou|chegaram|recebi|tenho)(?: (?:alguma|algum|uma|um))?(?: (?:mensagem|mensagens|msg|msgs|coisa|algo|novidade))?(?: (?:nova|novas|novo))?${QUANDO}${NO_WA}${QUANDO}`), periodo: 'novas' },
  { re: inteira(`(?:tem|chegou) (?:(?:alguma|uma) )?(?:mensagem|mensagens|msg) (?:no|do) grupo(?: (?:da|do|de))? ${NOME}${NO_WA}${QUANDO}`), nome: 1, grupo: true },
  { re: inteira(`(?:tem|chegou) (?:(?:alguma|uma) )?(?:mensagem|msg) (?:da|do|de) ${NOME}${NO_WA}${QUANDO}`), nome: 1 },
  { re: inteira(`quem (?:me )?(?:mandou|chamou|escreveu|enviou|falou)(?: (?:mensagem|msg|comigo|algo))?${QUANDO}${NO_WA}${QUANDO}`) },
  { re: inteira(`(?:(?:me )?(?:resume|resuma|mostra) |me (?:fala|conta) (?=.* ${WA}))?(?:o que|que) (?:e que )?(?:(?:a|o) )?${MEU}${NOME} (?:me )?${DIZER}${QUANDO}(${NO_WA})?${QUANDO}`), nome: 1, wa: 2, fraca: true },
  // sem o "?" é o dono contando ("a Ana me chamou no zap")
  { re: inteira(`(?:(?:a|o) )?${MEU}${NOME}(?: ja)? (?:(?:me )?(?:respondeu|chamou)|(?:me )?mandou (?:alguma coisa|algo|(?:alguma |uma )?(?:mensagem|msg)))${QUANDO}${NO_WA}${QUANDO}`), nome: 1, fraca: true, pergunta: true },
  // o que o rodapé do leitor sugere, com o nome do jeito que estiver salvo
  { re: inteira(`(?:me )?(?:resume|resuma) (?:o grupo|as mensagens (de)) ((?:[^ ]+ ){0,7}?[^ ]+)${NELE}${QUANDO}`), nome: 2, pessoa: 1, livre: true },
];

/** A fala sem a abertura e sem o ponto do fim, para os pedidos que precisam casar inteiros. */
function miolo(n) {
  const ab = abrir(n);
  let fim = n.length;
  while (fim > ab.i && ' .!?…,\n'.includes(n[fim - 1])) fim--;
  const rabo = /(?<![a-z])(?:por favor|pfv)$/.exec(n.slice(Math.max(ab.i, fim - 12), fim));
  if (rabo) fim -= rabo[0].length;
  while (fim > ab.i && ' ,'.includes(n[fim - 1])) fim--;
  return { ini: ab.i, s: n.slice(ab.i, fim), cita: ab.cita, agendado: ab.agendado };
}

function lerOutros(o, n, comAudio) {
  if (n.length > 300 || n.includes('\n')) return null;
  const m0 = miolo(n);
  const { cita, agendado } = m0;
  let { ini, s } = m0;
  const citaNaFala = new RegExp(`(?<![a-z])${WA}`).test(n);
  // "ontem o que a Ana mandou no zap"
  if (citaNaFala && s.startsWith('ontem ')) { ini += 6; s = s.slice(6); }
  if (ESTADO.test(s)) return { tipo: 'estado', forte: true };
  // com horário na frente não vale: não agendo, e desconectar agora seria o contrário do pedido
  if (!agendado && CONECTAR.test(s)) return { tipo: 'conectar', forte: true };
  if (!agendado && DESCONECTAR.test(s)) return { tipo: 'desconectar', forte: true };
  if (APAGAR.test(s)) return { tipo: 'apagar', forte: true };
  if (SO_O_ZAP.test(n)) return { tipo: 'ler', forte: true, alvo: null, grupo: false, periodo: null };
  // "passa o áudio da Ana pra texto"; sem o "texto", passar é outra coisa
  const semTexto = s.replace(new RegExp(` ${EM_TEXTO}$`), '');
  const passa = new RegExp(`^(?:me )?${PASSA} (?!${EM_TEXTO}(?![a-z]))`).test(s) && semTexto === s;
  for (const r of LER) {
    if (r.audio && (!comAudio || passa)) continue;
    const m = r.re.exec(r.audio ? semTexto : s);
    if (!m || (r.pergunta && !/\?[ .!]*$/.test(n))) continue;
    let alvo = null;
    let de = null;
    let semONome = n; // "Casa Nova" e "Grupo de Hoje" não são período
    if (r.nome) {
      const [a, b] = m.indices[r.nome];
      const quem = s.slice(a, b);
      semONome = n.slice(0, ini + a) + n.slice(ini + b);
      if (!r.livre && (NAO_E_PESSOA.test(quem) || NAO_E_ALVO.test(quem))) continue;
      if (!r.livre && !r.grupo && quem.startsWith('grupo ')) continue; // grupo não é nome de pessoa
      if (r.veto?.test(quem)) continue;
      if (r.fraca && (OUTRO_DESTINO.test(quem) || (!r.grupo && VARIOS_DE_UMA_VEZ.test(quem)))) continue;
      alvo = o.slice(ini + a, ini + b);
      if (r.de) {
        const [c, d] = m.indices[r.de];
        const falou = s.slice(c, d);
        if (NAO_E_QUEM_GRAVOU.test(falou) || NAO_E_ALVO.test(falou)) continue;
        // "que ele mandou no grupo" não diz quem: ficam os do grupo
        if (!NAO_E_PESSOA.test(falou) && !VARIOS_DE_UMA_VEZ.test(falou)) de = o.slice(ini + c, ini + d);
        semONome = n.slice(0, ini + c) + n.slice(ini + d, ini + a) + n.slice(ini + b);
      }
    }
    const forte = !r.fraca || cita || Boolean(r.wa && m[r.wa]) || citaNaFala;
    // "o que chegou agora" sem alvo é o que ainda não vi; o "agora" que abre a fala ("agora resume...") já saiu de `s`
    const agora = alvo === null && /(?<![a-z])agora(?![a-z])/.test(s);
    semONome = semONome.replace(OUTRA_VEZ, ' ');
    const periodo = r.resto ? null : /(?<![a-z])ontem(?![a-z])/.test(semONome) ? 'ontem' : /(?<![a-z])hoje(?![a-z])/.test(semONome) ? 'hoje' : agora ? 'novas' : r.periodo ?? (/(?<![a-z])nov[ao]s?(?![a-z])/.test(semONome) ? 'novas' : null);
    return { tipo: 'ler', forte, alvo, grupo: r.pessoa ? !m[r.pessoa] : Boolean(r.grupo), periodo, ...(r.resto ? { resto: true } : {}), ...(r.audio ? { audio: /^(?:me )?resum/.test(s) ? 'resumo' : /(?<![a-z])(?:audios|mensagens de voz)(?![a-z])/.test(semONome) ? 'varios' : 'um' } : {}), ...(de ? { de } : {}) };
  }
  return null;
}

function reconhecer(fala, comAudio) {
  const n = normal(fala);
  return lerOutros(fala, n, comAudio) ?? lerEnvio(fala, n);
}

/**
 * `audio`: os áudios viram texto? Sem isso, o pedido de transcrever não é do WhatsApp.
 * @returns null | { tipo:'enviar', forte, para, grupo, texto, agendado?, varios?, naoTexto?, proprio? }
 *   | { tipo:'ler', forte, alvo, grupo, periodo, resto?, audio?: 'um'|'varios'|'resumo', de? (quem falou, dentro do grupo) } | { tipo:'apagar'|'estado'|'conectar'|'desconectar', forte:true }
 */
export function reconhecerPedidoDeWhatsApp(texto, { audio = ouveAudio() } = {}) {
  if (typeof texto !== 'string') return null;
  const fala = limparTexto(texto);
  if (!fala) return null;
  if (fala.length <= MAX_FALA) return reconhecer(fala, audio);
  // fala enorme: só o pedido forte logo na primeira linha (quem chama recusa por tamanho e avisa)
  const primeira = fala.slice(0, MAX_FALA).split('\n')[0];
  const r = reconhecer(primeira, audio);
  if (r?.tipo !== 'enviar' || !r.forte) return null;
  return reconhecer(fala, audio);
}

// ── a resposta à prévia ──
const SIM = new Set(['sim', 'sim pode', 'sim pode enviar', 'sim pode mandar', 'sim envia', 'sim manda', 'sim confirmo', 'confirmo', 'pode enviar', 'pode mandar',
  'sim por favor', 'sim pfv', 'sim obrigado', 'sim obrigada', 'sim yui', 'sim sim', 'sim envie', 'sim mande', 'pode sim', 'manda sim', 'envia sim', 'pode mandar sim', 'pode enviar sim', 'claro que sim',
  'confirmado', 'ok pode mandar', 'ok pode enviar', 'pode mandar por favor', 'pode enviar por favor', 'sim envia por favor', 'sim manda por favor']);
const NAO = new Set(['nao', 'n', 'nao envia', 'nao manda', 'cancela', 'cancelar', 'deixa', 'deixa pra la', 'esquece', 'nao precisa',
  'melhor nao', 'e melhor nao', 'nao manda nao', 'nao envia nao', 'nao mande', 'nao envie', 'nao quero', 'nao cancela', 'nao obrigado', 'nao obrigada', 'cancela isso', 'pode cancelar', 'deixa quieto',
  'cancela o envio', 'cancela a mensagem', 'esquece isso', 'nao manda isso', 'nao nao manda', 'nao deixa', 'nao esquece']);
const QUASE = new Set(['ok', 'okay', 'pode', 'beleza', 'blz', 'isso', 'isso mesmo', 'certo', 's', 'ss', 'sss', 'aham', 'uhum', 'manda', 'envia', 'vai', 'bora', 'claro', 'confirma', 'yes', 'pode ser', 'ok manda', 'ok envia', 'isso pode mandar', 'isso pode enviar', 'manda ai', 'envia ai', 'manda ver']);
const ORDINAIS = ['primeir', 'segund', 'terceir', 'quart', 'quint', 'sext', 'setim', 'oitav', 'non', 'decim'];
const CORRECOES = [
  cola('(?:muda|mude|troca|troque|altera|altere|corrige|corrija)(?: (?:o texto|a mensagem|(o contato|a pessoa|o destinatario)))?(?: (?:para|pra|por)(?! favor)(?![a-z]) *:?| *:)'),
  cola('na verdade(?![a-z]) *[,:]?'),
  cola('nao *, *e(?![a-z]) *:?'),
  cola('escreve assim(?![a-z]) *:?'), // daqui para baixo, só texto
  cola('nao *, *(?:escreve(?: que(?! (?:horas?|dia|tal)(?![a-z])))?|(?:diz|fala) que)(?![a-z]) *:?'),
];

const semPonto = (n) => n.replace(/[\s,]+/g, ' ').replace(/^[ .!?…]+|[ .!?…]+$/g, '');

/** "troca para a Ana", "não, é pra Ana": o nome de quem pode ser o novo destinatário; null se a correção só pode ser texto. `certo` = só pode ser isso. */
function outroDestinatario(x, { troca, contato }) {
  if (/[:\n"“”«»]/.test(x)) return null;
  const m = /^(?:[eé]\s+(?=pra|para|pro))?((?:pra|para|pro|ao)\s+)?((?:o|a)\s+)?(.+?)[ .!?]*$/iu.exec(x.trim());
  const nome = m?.[3].split(/\s+/) ?? [];
  if (!nome.length || nome.length > 4) return null;
  const comArtigo = Boolean(m[1] || m[2]);
  const maiusculo = nome.every((p) => /^(?:\p{Lu}|d[aeo]s?$)/u.test(p));
  if (!troca && !comArtigo && !maiusculo) return null; // "na verdade, chego às 10"
  return { quem: nome.join(' '), certo: contato || (comArtigo && maiusculo) };
}

/** Tira o "diz que" que abre o recado. */
export const semODiz = (t) => t.replace(/^\s*(?:diz|manda|escreve|fala) que\s+(?!(?:horas?|dia|tal)(?![a-z]))/iu, '');

/** @returns {'sim'|'nao'|'quase'|{ correcao: string, quem?: string, certo?: true }|{ novoTexto: true }|{ numero: number }|null} */
export function classificarResposta(texto) {
  if (typeof texto !== 'string') return null;
  const fala = limparTexto(texto);
  if (!fala) return null;
  if (/^(?:👍|✅)[\u{1F3FB}-\u{1F3FF}\uFE0F]*$/u.test(fala)) return 'quase';
  const n = normal(fala);
  if (fala.length <= 60) {
    let fim = n.length;
    while (fim > 0 && ' .!?…,\n'.includes(n[fim - 1])) fim--;
    const s = n.slice(0, fim).replace(/[\s,]+/g, ' ');
    if (SIM.has(s)) return n.slice(fim).includes('?') ? 'quase' : 'sim'; // "pode enviar?" é pergunta
    if (/^(?:troca|muda|altera|corrige) (?:o texto|a mensagem)$/.test(s)) return { novoTexto: true };
    // o dono quer mudar algo: a prévia volta, nada sai
    if (/^sim mas (?:troca|muda|altera|corrige)(?![a-z]).* (?:para|pra) /.test(s)) return 'quase';
    if (NAO.has(s.replace(/ (?:por favor|pfv)$/, ''))) return 'nao';
    if (QUASE.has(s)) return 'quase';
    const num = /^(?:(?:o|a|numero|o numero) )?(\d{1,2})$/.exec(s);
    if (num && Number(num[1]) > 0) return { numero: Number(num[1]) };
    // sem o artigo, "segunda" e "quarta" a "sexta" são dias da semana
    const ord = /^(?:[oa] |(?!(?:segunda|quarta|quinta|sexta)$))([a-z]+)[oa]$/.exec(s);
    if (ord && ORDINAIS.includes(ord[1])) return { numero: ORDINAIS.indexOf(ord[1]) + 1 };
  }
  for (const [i, re] of CORRECOES.entries()) {
    const m = em(re, n, 0);
    if (!m) continue;
    const x = fala.slice(m[0].length);
    if (NAO.has(semPonto(normal(x)))) return 'nao'; // "na verdade, não manda"
    const doisPontos = m[0].trimEnd().endsWith(':');
    const { texto: novo } = textoAEnviar(semODiz(x), { jaCitou: true, doisPontos });
    if (!novo) return null;
    const outro = i > 2 || doisPontos ? null : outroDestinatario(x, { troca: i === 0, contato: Boolean(m[1]) });
    return { correcao: novo, ...(outro ? { quem: outro.quem } : {}), ...(outro?.certo ? { certo: true } : {}) };
  }
  return null;
}
