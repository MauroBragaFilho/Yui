/**
 * O lembrete pedido com OUTRAS PALAVRAS. O leitor (assistant.js) só agia quando a frase começava com "me lembra", "me avisa" ou "cria um lembrete": "amanhã às 9h me lembra
 * de pagar a luz", "não deixa eu esquecer de pagar a luz amanhã", "me acorda às 7h" e "põe um alarme pras 7h" passavam direto. Aqui a frase é reescrita no formato que ele já lê;
 * o dia, a hora e a repetição continuam sendo decididos só por ele.
 *
 *   lerOutrasPalavras(original, n, { ler, quando, limpar, ancora }) -> undefined (não é com este arquivo) | null (é conversa) | o pedido, no formato do parseReminderRequest
 *   ehParaOutraPessoa(corpo, n) -> boolean   ("avisa O JOÃO que eu chego às 8h": o recado é para o João, não é lembrete do dono)
 *   ehCondicao(n)               -> boolean   ("me avisa SE chover": não há hora nenhuma para lembrar)
 *
 * Na dúvida, é conversa: "timer de 10 minutos é pouco" comenta, "me chama atenção" não pede nada. Por isso o que sobra depois da hora só vale como assunto quando vem ligado
 * ("pra sair", "de tomar o remédio", ", tenho prova").
 * Sem rede e sem estado. `n` = a frase sem acento e em minúsculas, com o MESMO tamanho da original (normChars).
 */
const re = (s) => new RegExp(s);
const sem = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const POR_FAVOR = '(?:(?:por favor|pf|pfvr?|entao|ai|oi|ei|opa|agora|ah|e|yui)[\\s,]+)*';
const PODE = '(?:(?:voce |vc |ce )?(?:poderia|podia|pode|consegue|conseguiria|tem como|da (?:pra|para)(?: voce| vc)?|(?:queria|quero|gostaria|preciso) que(?: voce| vc)?)\\s+)?';
const INICIO = `^${POR_FAVOR}${PODE}${POR_FAVOR}`;
const PEDE_UM = '(?:cria|crie|criar|coloca|coloque|colocar|poe|ponha|por|bota|bote|botar|deixa|deixe|deixar|faz|faca|fazer|programa|programe|programar|configura|configure|configurar|seta|sete|setar|marca|marque|marcar|arma|arme|quero|queria|preciso de|precisava de|gostaria de)';
const LIGA_UM = '(?:liga|ligue|ligar|ativa|ative|ativar|inicia|inicie|iniciar|comeca|abre|da)';
const UM = '(?: ai)?(?: (?:um|uma|uns|o|a|meu|mais um|outro))?(?: (?:novo|outro))?';
const TOQUE_ = '(?:toque|toquezinho|alo|grito|berro|ping|cutucada|lembrada|avisada)';
const QUANDO_VEM = '(?= (?:as|a|daqui|em|amanha|hoje|depois|quando|toda?s?|na|no|segunda|terca|quarta|quinta|sexta|sabado|domingo|dia|\\d))';
// "timer de 10 minutos": é daqui a 10 minutos
const DURACAO = '(?:\\d{1,3}|um|uma|dois|duas|tres|quatro|cinco|dez|quinze|vinte|trinta|quarenta|meia)\\s?(?:h(?:oras?|\\d{2})?|hrs?|min(?:utos?)?|m)(?: e (?:meia|\\d{1,2}(?: ?min(?:utos?)?)?))?(?![a-z\\d])';
const SEGUNDOS = '\\d{1,4}\\s?(?:s|seg(?:undos?)?)\\b';

const TOQUE = 'o toque que você pediu';
/** O que pode vir depois da hora, por tipo de pedido */
const LIGA = { acorda: /^(?:,|(?:pra|para|pro|pq|porque|que|q|senao|cedo|cedinho|(?:mais|bem) cedo|(?:(?:amanha|hoje) )?(?:eu )?(?:tenho|preciso|vou))\b)/, chama: /^(?:,|(?:pra|para|pr[oa]s?|pq|porque|que|q)\b)/, toque: /^(?:,|(?:pra|para|pr[oa]s?|pq|porque|de|d[oa]s?|que|q|sobre)\b)/, alarme: /^(?:,|(?:pra|para|pr[oa]s?|de|d[oa]s?|sobre|com|pq|porque|que|q)\b)/ };
// [nome, expressão, o que ela aceita]
const GATILHOS = [
  ['esquecer', re(`${INICIO}(?:nao|nn?|num) (?:me )?(?:deixa|deixe|deixar)(?:-me)?(?: que)?(?: eu| a gente)?(?: me)? (?:esquecer|esqueca)(?:-me)?(?: mais)?(?! (?:n?iss[oa]|disso|disto|nunca|jamais)\\b)(?=[\\s,:])`), {}],
  ['eu', re(`${INICIO}(?:me )?(?:lembra|lembre|avisa|avise)(?: ai)? (?:(?:eu|a gente|nois)(?= (?:de|d[oa]s?|que|pra|para|as|amanha|hoje|daqui)\\b)|(?:pra|para) mim\\b|(?:pra|para) eu(?= [a-z]+(?:[aei]r|por)\\b))`), {}],
  ['toque', re(`${INICIO}(?:me (?:da|de|dar|manda|mande|mandar) (?:um|uma|aquele|aquela) ${TOQUE_}\\b(?: (?:em|pra|para) mim)?|(?:da|de|dar|manda|mande|mandar) (?:um|uma) ${TOQUE_} (?:em|pra|para) mim\\b|(?:da|de|dar) um (?:toque|toquezinho)\\b(?: ai| aqui)?${QUANDO_VEM}|me (?:cutuca|cutuque|cutucar)(?=$| ))`), { padrao: TOQUE, liga: LIGA.toque }],
  ['cobra', re(`${INICIO}me (?:cobra|cobre|cobrar)(?=$| (?!(?:r\\$ ?)?\\d+ ?(?:reais|conto|real|pila)|car[oa]|barato|menos|mais|o preco|o valor))`), { padrao: TOQUE }],
  ['chama', re(`${INICIO}me (?:chama|chame|chamar)(?=$| (?!d[eoa]s? |[oa] |por |assim|n[oa] |pelo |pela ))`), { padrao: TOQUE, liga: LIGA.chama, semHora: 'conversa' }],
  ['acorda', re(`${INICIO}me (?:acorda|acorde|acordar|desperta|desperte|despertar)(?=$|[ ,:])`), { padrao: 'acordar', liga: LIGA.acorda, semHora: 'pergunta', junta: true }],
  ['lembrete', re(`${INICIO}(?:me )?${PEDE_UM}${UM} lembretes?(?=[ :,])`), { certo: true }],
  ['aviso', re(`${INICIO}(?:me )?(?:cria|crie|coloca|coloque|poe|ponha|bota|bote|deixa|deixe|programa|programe|marca|marque|quero|preciso de)${UM} (?:aviso|alerta)(?=[^.!?]* (?:(?:pra|para) (?:eu|mim|me)|(?:de|pra|para) [a-z]+(?:[aei]r|por))\\b)(?!.*\\b(?:mandar|postar|enviar|publicar|colar|divulgar|grupo|servidor|canal|todo mundo|galera|pessoal)\\b)`), { comeco: 'cria um lembrete' }],
  ['timer', re(`${INICIO}(?:me )?(?:${PEDE_UM}|${LIGA_UM})${UM} (?:timer|temporizador|cronometro)(?: ai)?(?=$| )`), { padrao: 'timer', liga: LIGA.alarme, dura: true }],
  ['timer', /^(?:(?:mais )?um )?(?:timer|temporizador|cronometro)(?= )/, { padrao: 'timer', liga: LIGA.alarme, dura: true, solto: true }],
  ['alarme', re(`${INICIO}(?:me )?(?:${PEDE_UM}|${LIGA_UM})${UM} (?:alarme|despertador)(?=$| )(?! (?:d[oae]s? (?:casa|carro|incendio|porta|moto|loja|predio|celular)|falso))`), { padrao: 'alarme', liga: LIGA.alarme, semHora: 'pergunta' }],
  ['alarme', /^(?:alarme|despertador)(?= (?:as|pr[ao]s?|para|amanha|hoje|daqui|toda|todo|segunda|terca|quarta|quinta|sexta|sabado|domingo|de segunda)\b| \d)/, { padrao: 'alarme', liga: LIGA.alarme, semHora: 'conversa', solto: true }],
];
const GATILHO_LEMBRA = re(`${INICIO}me (?:lembra|lembre|lembrar|lembrasse|avisa|avise|avisar|avisasse)(?=$|[ ,])`);

function gatilho(n) {
  for (const [tipo, expressao, regras] of GATILHOS) { const m = expressao.exec(n); if (m) return { tipo, fim: m[0].length, regras }; }
  return null;
}

// "tá", "viu", "kkk", "blz" e "por favor" nas pontas não são o assunto
const RE_CORTESIA = /(?:^|[\s,.!?]+)(?:por favor(?:zinho)?|pf|pfvr?|pls|ta bom|ta|ok|okay|okey|pode ser|mesmo|obrigad[oa]|brigad[oa]|obg|valeu|vlw|yui|entao|ai|viu|hein|blz|beleza|msm|sem falta|se der|ne|e obrigad[oa]|boa noite|combinado|mano|cara|amiga?|miga?|k{2,}|(?:rs)+|(?:ha){2,}|(?:he){2,})[\s.!?,]*$/;
/** Tira a cortesia, a risada e a pontuação do fim. */
export function tirarCortesia(texto) {
  let t = String(texto ?? '').replace(/\p{Extended_Pictographic}|\uFE0F/gu, ' ').replace(/\s+$/, '');
  for (let m; (m = RE_CORTESIA.exec(sem(t))); ) t = t.slice(0, m.index);
  return t.replace(/[\s,.!?]+$/, '').trim();
}

const NUMERO = '(?:uma|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze)';
const RE_HORA_CRUA = re(`^(?:(?:umas|pelas|la pelas|la pras|por volta das|pra|pras|para as)\\s+)?(\\d{1,2}|${NUMERO})(?=$|\\s+horas?\\b|\\s+e\\s+(?:meia|quinze)|\\s+d[ae]\\s+(?:manha|tarde|noite|madrugada)|\\s+(?:amanha|hoje)\\b|,)(?!\\s+horas?\\s+(?:antes|depois))`);
/** "pra mim às 6h", "aí pras 7h", "chamado remédio", "às 17h? preciso sair": o mesmo pedido, no formato que o leitor lê */
function arrumar(bruto, tipo) {
  let t = tirarCortesia(bruto).replace(/\?/g, ',').replace(/\s+/g, ' ').trim();
  t = t.replace(/^(?:(?:a[ií]|aqui|l[aá]|(?:pra|para) (?:mim|a? ?gente)|por favor|pfvr?|pf|sem falta|hein|viu|mesmo|n[aã]o(?=,)|de jeito nenhum|por nada(?: nesse mundo)?)(?=\s|,|$)[\s,]*)+/i, '').replace(/^[\s,:;-]+/, '');
  t = t.replace(/(\s)(?:pfvr?|pf|blz|viu|hein|sem falta|msm)(?=\s)/gi, '').replace(/\s+(?:pra|para) (?:mim|a? ?gente)(?=\s*$|,)/i, '').replace(/(\s(?:pra|para)) (?:mim|a? ?gente)(?=\s+\p{L}+(?:[aei]r|[oô]r)(?!\p{L}))/iu, '$1'); // "pra mim", "pra gente tirar"
  t = t.replace(/(^|\s)(?:chamad[oa]|de nome|com o nome(?: de)?)\s+/i, '$1de ');
  t = t.replace(/(?:[aà]s\s+)?\b(\d{1,2})\s*h?\s+menos\s+(5|10|15|20|25|cinco|dez|quinze|vinte)\b/i, '$2 pras $1'); // "às 7 menos 15"
  t = t.replace(/(?<![^\s])(?:pras|para as)\s+(?=\d)/i, (tudo, i) => (/(?:\d|cinco|dez|quinze|vinte)(?:\s+min(?:utos)?)?\s+$/i.test(t.slice(0, i)) ? tudo : 'às ')); // "10 pras 7" é outra hora
  if (['acorda', 'alarme', 'chama'].includes(tipo)) { const m = RE_HORA_CRUA.exec(sem(t)); if (m && (tipo !== 'chama' || /\bhoras?\b|\bd[ae] (?:manha|tarde|noite)/.test(sem(t)))) t = `às ${t.slice(m[0].length - m[1].length)}`; } // "oito horas", "umas 8"
  return t;
}

const RE_ME_LEMBRA = re(`[\\s,:-]+(?=${POR_FAVOR}${PODE}(?:me (?:lembr(?:a|e|ar|asse)|avis(?:a|e|ar|asse)|da um toque|acord(?:a|e|ar)|cobr(?:a|e|ar)|cutu(?:ca|que|car)|cham(?:a|e|ar))|(?:nao|n) (?:me )?deix[ae](?: eu)?(?: me)? esquecer)\\b)`);
const RE_QUANDO_FOR = /\b(?:quando|assim que|qdo) (?:for|forem|der|derem|bater|baterem|chegar|chegarem)(?: (?:as|a|umas?))?(?= (?:\d{1,2}(?:\s?h|:| horas?)|meio[- ]?dia|meia[- ]?noite))/;
// "vou dormir, ME ACORDA às 7": a saudação na frente não muda o pedido, desde que ela não fale de outro dia ou de outra hora
const RE_DEPOIS_DA_SAUDACAO = /^([^?]{2,60}?[,.;!]+|(?:hoje|hj|amanha|to|tou|estou|vou|tenho|preciso|prova|reuniao|aula|consulta|voo)\b[^?,]{0,55}?)\s*(?=\b(?:por favor[\s,]+)?me (?:acord|despert|cham|cutuc|da um toque))/;
const RE_SAUDACAO = /^(?:(?:oi+|ola|opa|eai|e ai|bom dia|boa (?:tarde|noite)|blz|beleza|entao|tudo b[eo]m|td bem|ok|ah|certo|valeu|obrigad[oa])(?=[\s,!.?])[\s,!.?]+(?:yui[\s,!.]+)?)+(?=\S)/;
const RE_UM_DIA = /\b(?:hoje|amanha|segunda|terca|quarta|quinta|sexta|sabado|domingo|dia \d{1,2})\b/g;
// "me acorda às 6h E ME LEMBRA de tomar o remédio às 8h", "põe um alarme às 6h E OUTRO às 7h": dois pedidos numa frase só
const RE_E_MAIS = re(`\\s*,?\\s+e\\s+(?:(outr[oa]|um (?:timer|alarme|lembrete))(?= (?:as|pr[ao]s?|de|d[ao]|daqui|em|amanha|\\d))|(?=me (?:lembr(?:a|e)|avis(?:a|e)|acord(?:a|e)|cham(?:a|e)|da um toque)\\b|(?:poe|bota|coloca) um (?:alarme|timer|lembrete)\\b))`);
// "tenho dentista amanhã às 15h, ME LEMBRA": o pedido veio no fim
const RE_NO_FIM = re(`(\\s*[,.;!–—-]+\\s*|\\s+(?:e|ai|entao)\\s+|\\s+)(?:(?:e|ai|entao|por favor|yui)[\\s,]+)*${PODE}me (?:lembra|lembre|lembrar|avisa|avise|avisar)(?:[\\s,]+(?:disso|dele|dela|ai|la))*$`);
const RE_COMPROMISSO_MEU = /\b(?:tenho|temos|tem|vou|vamos|preciso|precisamos|marquei|combinei|vai ter)\b/;
const RE_TEM_QUANDO = /\b(?:\d{1,2}(?:\s?h|:|\/)|as \d|hoje|amanha|segunda|terca|quarta|quinta|sexta|sabado|domingo|dia \d|meio[- ]?dia|meia[- ]?noite|daqui)/;
const RE_ACABA_NO_QUANDO = /(?:\b\d{1,2}(?:\s?h\d{0,2}|:\d{2}| horas?)?|hoje|amanha|segunda|terca|quarta|quinta|sexta|sabado|domingo|que vem|manha|tarde|noite|meio[- ]?dia|cedo)\s*$/;
const RE_COMECA_NO_QUANDO = /^(?:(?:as|a|ao|no|na|dia|daqui|tod[oa]s?) |hoje|amanha|segunda|terca|quarta|quinta|sexta|sabado|domingo|\d).*?(?:\d|noite|tarde|manha|cedo|meio|meia).*? (?:de|do|da|dos|das|que|q|pra|se eu|sobre|[a-z]+(?:[aei]r|por)) /;
const RE_JA_FOI = /\b(?:ontem|anteontem|passad[oa]|foi|fui|era|estava|tava|tinha|fiquei|ficou|esqueci)\b|\?/;
const RE_NA_AGENDA = /\b(?:agenda|calendario|google)\b/;
const RE_COMENTARIO = /(?:^|\s)(?:é|eh|tá|ta|tava|está|era|foi|são|nao|não|ninguém|ninguem|já|ja|nem|demais|funciona|presta)(?=\s|$|[,.!])/i;

/** O trecho é SÓ um dia ou uma hora ("amanhã às 9h"), sem assunto? */
const RE_QUANDO_VAGO = /^(?:(?:hoje|amanha) )?(?:mais tarde|daqui a pouco|(?:de|a) (?:manha|tarde|noite)|(?:semana|mes) que vem|de hora em hora)$/;
const soQuando = (trecho, { quando, limpar }) => { const w = quando(trecho); return ((w.ok || w.reason === 'dia-vago') && !limpar(w.text)) || RE_QUANDO_VAGO.test(sem(trecho).replace(/[\s,]+$/, '').trim()); };

const igual = (a, b) => sem(a) === sem(b);
/** O pedido lido não tem outro assunto além do nome padrão? ("às 6h e outro às 7h" são dois com o mesmo nome) */
const soPadrao = (r, p) => (r?.action === 'add-multiple' ? r.items.every((i) => igual(i.text, p) || /^(?:e )?outr[oa]$/.test(sem(i.text))) : igual(r?.action === 'conflict' ? r.seSemanal?.text : r?.text, p));

/** "não deixa eu esquecer DO DENTISTA", "DE PAGAR a luz": é lembrete mesmo sem a hora. "de você", "da gente" e "quem eu sou" são conversa. */
const RE_ESQUECER_CLARO = /^(?:de [a-z]+(?:[aei]r|por)\b|d[oa]s? (?!que\b|quanto\b|nos\b|gente\b|noss[oa])[a-z]{3})/;

const RE_HORA_MESMO = re(`\\d|meio[- ]?dia|meia[- ]?noite|\\b(?:daqui|hora|minutos?|${NUMERO.slice(3, -1)})\\b`);

function montar({ tipo, regras }, bruto, deps) {
  const { ler, quando, limpar, ancora } = deps; const { padrao, liga, solto = false } = regras;
  const perguntou = /\?/.test(bruto);
  let resto = arrumar(bruto, tipo); const n = sem(resto);
  if (solto && (perguntou || n.split(' ').length > 9 || RE_COMENTARIO.test(resto))) return null; // "timer de 10 minutos é pouco", "alarme às 6h ninguém merece"
  if (perguntou && /\b(?:como|qual|onde|quanto)\b/.test(n)) return null; // "faz um timer de 5 min no obs, como?"
  if (/\b(?:me ajuda|programar|codigo|script|comando|plugin|bot)\b/.test(n)) return null; // "quero um timer de 10 min no meu jogo, me ajuda a programar"
  if (solto && (/,/.test(resto.trim()) || /^(?:de|com) (?!\d)[a-z]+(?:,|$)/.test(n) || /\b(?:de novo|outra vez)\b/.test(n))) return null; // "alarme pras 6h, odeio minha vida"
  if (tipo === 'alarme' && re(`^(?:de|com) \\d{1,3} ?min(?:utos?)?\\b`).test(n)) resto = resto.replace(/^(?:de|com)/i, 'daqui a');
  if (regras.dura) {
    if (re(`^(?:de |com )?${SEGUNDOS}`).test(n)) return solto && n.split(' ').length > 3 ? null : { action: 'error', message: 'eu aviso de minuto em minuto, então não conto segundos. Me pede de 1 minuto para cima.' };
    const m = re(`^((?:d[oae]s?|pr[oa]s?|pra|para)\\s+[a-z ]{2,30}?\\s+(?:de\\s+)?|(?:de|para|pra|com|por)\\s+)?(?<!\\b(?:as|a|ao|das) )(${DURACAO})`).exec(n); // "de 10 minutos pro bolo", "do forno 25 min"
    if (!m || /\d/.test(n.slice(m[0].length))) return null; // sem a duração, ou com duas ("10 pro macarrão e 20 pro molho")
    const nome = m[1] && !/^(?:de|para|pra|com|por)\s+$/.test(m[1]) ? resto.slice(0, m[1].length).replace(/\s+de\s*$/i, '').trim() : '';
    resto = `daqui a ${resto.slice(m[0].length - m[2].length, m[0].length).replace(/(\d)\s?m$/i, '$1 min')} ${nome || resto.slice(m[0].length).trim()}`.trim();
  }
  if (!resto) return regras.certo ? { action: 'ask-text' } : null;
  if (['acorda', 'alarme'].includes(tipo) && re(`\\b(?:por|durante) (?:\\d{1,2}|um|uma|dois|duas|tres|quatro|cinco|seis|sete|dez) (?:dias|semanas?|mes(?:es)?)$`).test(n) && !/\btod[oa]s?\b|\bcada\b/.test(n)) resto = `todo dia ${resto}`; // "me acorda às 6h por 7 dias"
  if (tipo === 'acorda' && /^(?:(?:bem|mais) )?ced(?:o|inho)$/.test(n)) return { action: 'ask-when', text: padrao, frase: `me lembra de ${padrao}` };
  const w = quando(resto); const disseHora = w.ok ? w.hasTime && !w.horaPadrao && (regras.semHora !== 'pergunta' || RE_HORA_MESMO.test(sem(resto))) : // "me acorda amanhã cedo": cedo a que horas?
    w.reason !== 'dia-vago' || w.hour !== null;
  if (padrao) {
    const r = ler(`me lembra ${resto} de ${padrao}`);
    if (r && ['add', 'add-multiple', 'conflict', 'ask-day'].includes(r.action) && soPadrao(r, padrao)) {
      if (disseHora) return r.action === 'add-multiple' ? { ...r, items: r.items.map((i) => ({ ...i, text: padrao })) } : r;
      if (regras.semHora === 'conversa' || r.action !== 'add') return null;
      return regras.semHora === 'pergunta' ? { action: 'ask-when', text: padrao, frase: `me lembra ${resto} de ${padrao}` } : ler(`me lembra ${resto}`); // "me acorda amanhã": a que horas? / "me cobra amanhã": do quê?
    }
  }
  const sobra = w.ok ? w.text.trim() : '';
  if (liga && !(w.ok && liga.test(sem(sobra)))) { // o que sobrou não está ligado ao pedido: é conversa. Com dois horários, cada um precisa do seu assunto
    const r = w.ok ? null : ler(`me lembra ${resto}`); return r?.action === 'add-multiple' && r.items.every((i) => i.text.length > 2) ? r : null;
  }
  if (liga && RE_COMENTARIO.test(sobra.split(/\s+/).slice(0, 2).join(' ').replace(/^(?:,|pra|para)\s*/i, '')) && !/^(?:pra|para)\b/i.test(sobra)) return null; // "põe um alarme pras 7h? não precisa"
  const certo = regras.certo || (tipo === 'esquecer' && RE_ESQUECER_CLARO.test(n)); const comeco = certo ? 'cria um lembrete' : regras.comeco ?? 'me lembra';
  const r = ler(`${comeco} ${resto}`);
  if (!r) { if (!certo || ancora(`${comeco} ${resto}`)) return null; const text = limpar(resto); return text ? { action: 'ask-when', text } : null; }
  if (regras.junta && r.action === 'add') {
    const text = `${padrao}${/^,/.test(sobra) ? '' : ' '}${sobra}`.replace(/\s+/g, ' ').trim();
    return disseHora ? { ...r, text } : { action: 'ask-when', text, frase: `me lembra ${resto.replace(sobra, '')} de ${text}`.replace(/\s+/g, ' ') };
  }
  if (regras.semHora && !disseHora) return regras.semHora === 'pergunta' && r.action === 'add' ? { action: 'ask-when', text: r.text, frase: `me lembra ${resto}` } : null;
  if (!certo && (['ask-when', 'error'].includes(r.action) || (r.action === 'ask-text' && !r.at))) return null; // sem a hora é conversa: "me cobra depois", "não deixa eu esquecer quem eu sou"
  return r;
}

/** Os dois pedidos da mesma frase, ou null se algum deles não ficou claro (aí a frase segue o caminho de sempre). */
function lerDois(original, n, deps) {
  const m = RE_E_MAIS.exec(n); if (!m || m.index < 6) return null;
  const a = original.slice(0, m.index).trim(); const g = gatilho(sem(a));
  let b = original.slice(m.index + m[0].length).trim();
  if (m[1]) { if (!g || !['alarme', 'timer', 'lembrete'].includes(g.tipo)) return null; b = `põe um ${/^outr/.test(m[1]) ? g.tipo : m[1].slice(3)} ${b}`; }
  const ler = (t) => { const r = lerOutrasPalavras(t, sem(t), deps); return r === undefined ? deps.ler(t) : r; };
  const itens = [ler(a), ler(b)].map((r) => (r?.action === 'add' ? [r] : r?.action === 'add-multiple' ? r.items : null));
  if (itens.includes(null)) return null;
  return { action: 'add-multiple', items: itens.flat().map(({ text, at, repeat }) => ({ text, at, repeat: repeat ?? null })) };
}

export function lerOutrasPalavras(original, n, deps) {
  if (/^lembretes?\b/.test(n)) return undefined; // já está no formato que o leitor lê
  const hora = RE_QUANDO_FOR.exec(n);
  if (hora) { // "me avisa quando for 18h", "quando for 18h me avisa"
    const o = `${original.slice(0, hora.index)}às${original.slice(hora.index + hora[0].length)}`; const r = lerOutrasPalavras(o, `${n.slice(0, hora.index)}as${n.slice(hora.index + hora[0].length)}`, deps);
    if (r !== undefined) return r;
    return /\bme (?:lembr|avis)/.test(n) ? deps.ler(o) : undefined;
  }
  let m = RE_ME_LEMBRA.exec(n);
  if (m && m.index > 1 && m.index <= 60 && soQuando(original.slice(0, m.index), deps)) { // "amanhã às 9h ME LEMBRA de pagar a luz"
    const quando = original.slice(0, m.index).trim(); const i = m.index + m[0].length; const g = gatilho(n.slice(i));
    if (g) return montar(g, `${quando} ${original.slice(i + g.fim).trim()}`, deps);
    const l = GATILHO_LEMBRA.exec(n.slice(i));
    if (!l) return undefined;
    const resto = tirarCortesia(original.slice(i + l[0].length)).trim(); const r = sem(resto);
    if (r && !/^(?:de|d[oa]s?|que|q|pra|para|pr[oa]|sobre|disso|se|caso|:|,|[a-z]+(?:[aei]r|por))(?![a-z])/.test(r) && !RE_COISA_DE_LEMBRETE.test(r)) return null; // "domingo à noite me lembra Faustão": lembra, mas não é pedido
    const w = deps.quando(quando); if (w.ok && w.hasDay && re(RE_UM_DIA.source).test(r)) { const text = deps.limpar(resto); return text ? { action: 'add', text, at: w.at, repeat: w.repeat ?? null } : null; } // "hoje às 23h me lembra de dormir, que amanhã acordo cedo"
    return deps.ler(`me lembra ${quando} ${resto}`);
  }
  const dois = lerDois(original, n, deps); if (dois) return dois;
  if ((m = RE_SAUDACAO.exec(n))) return lerOutrasPalavras(original.slice(m[0].length), n.slice(m[0].length), deps);
  if ((m = RE_DEPOIS_DA_SAUDACAO.exec(n)) && !quemLembraEOutro(m[1]) && !/\b(?:se|quando|caso)\b|\b(?:que|quem|qual|sempre|e|ele|ela|nao|n|ngm|ninguem|toda vez)\s*$/.test(m[1])) {
    const pedido = original.slice(m[0].length); const dias = [...m[1].matchAll(RE_UM_DIA)].map((d) => original.slice(d.index, d.index + d[0].length));
    if (!dias.length || re(RE_UM_DIA.source).test(sem(pedido)) || /\btod[oa]s?\b|\bdaqui\b/.test(sem(pedido))) return lerOutrasPalavras(pedido, sem(pedido), deps);
    if (dias.length === 1) { const inteiro = `${pedido.replace(/[\s.!]+$/, '')} ${dias[0]}`; return lerOutrasPalavras(inteiro, sem(inteiro), deps); } // "AMANHÃ tenho prova às 8h, me acorda às 6h"
  }
  const fim = tirarCortesia(original); const nf = sem(fim);
  if (nf.length === fim.length && (m = RE_NO_FIM.exec(nf)) && m.index > 4) {
    const antes = nf.slice(0, m.index); const pausa = /[,.;!–—-]/.test(m[1]); const ultimo = antes.split(/[,.;!]/).at(-1); // "amanhã tem aula, NÃO me avisa", "..., O APP me avisa": quem avisa é outro
    if (RE_TEM_QUANDO.test(antes) && !RE_JA_FOI.test(antes) && !/\bme (?:lembr|avis)|^(?:se|caso|quando)\b/.test(antes) && (pausa || (RE_COMPROMISSO_MEU.test(antes) && RE_ACABA_NO_QUANDO.test(ultimo)))) return deps.ler(`me lembra ${RE_COMECA_NO_QUANDO.test(antes) ? '' : 'que '}${fim.slice(0, m.index).trim()}`);
  }
  const g = gatilho(n);
  if (!g || (RE_NA_AGENDA.test(n) && !['esquecer', 'eu'].includes(g.tipo))) return undefined; // "bota um lembrete na agenda": é do Google
  return montar(g, original.slice(g.fim), deps);
}

/** O que as pessoas costumam pedir para lembrar com uma palavra só. Na resposta a "do que eu te lembro?", grava direto; o resto ("suave", "consulta no dr Paulo") é confirmado antes. */
const COISAS = '(?:dentista|medic[oa]|remedios?|antibiotico|vitamina|insulina|consulta|exames?|vacina|fisioterapia|terapia|psicolog[oa]|reuniao|aula|prova|trabalho|academia|treino|natacao|mercado|super ?mercado|feira|farmacia|banco|boletos?|contas?|fatura|cartao|aluguel|condominio|luz|agua|internet|gas|imposto|ipva|iptu|das|aniversario|festa|missa|culto|live|jogo|stream|gravacao|entrevista|viagem|voo|onibus|almoco|janta|churrasco|lixo|plantas?|cachorro|gato|racao|banho|tosa|oficina|revisao|oleo|bolo|forno|roupa|salao|cabelo|unha|barbeiro|documentos?|passaporte|cnh|matricula|mensalidade|relatorio|presente|encomenda)';
export const RE_COISA_DE_LEMBRETE = new RegExp(`^(?:[oa]s? |uma? |meus? |minhas? )?${COISAS}(?: (?:d[oae]s?|n[oa]s?|com [oa]s?|com) [\\p{L}\\d. ]{2,40})?$`, 'u');
const RE_COISA_NO_COMECO = re(`^(?:[oa]s? )?${COISAS}\\b`);

const PARA = '(?:(?:pro|pra|ao|a|aos|para|para o|para a|o|os|as)\\s+)?';
const PARENTE = '(?:pai|mae|irma|irmao|irmaos|filh[oa]s?|avo|vo|tia|tio|prim[oa]s?|namorad[oa]|noiv[oa]|espos[oa]|marido|mulher|chefe|professor|professora|amig[oa]s?|soci[oa]|vizinh[oa]|sogr[oa]|cunhad[oa]|sobrinh[oa]|net[oa]|colegas?)';
const RE_ELE = re(`^${PARA}(?:el[ea]s?|todo mundo|tod[oa]s(?= (?:que|para|pra|de|d[oa]s?|sobre|aqui|voces|vcs)\\b)|geral|pessoal|galera|turma|povo|(?:no|na|nos) (?:grupo|chat|canal|servidor|zap|whats\\w*))\\b(?! (?:os|as|dia|dias|noite|tarde|manha|semana|mes|ano|segunda|terca|quarta|quinta|sexta|sabado|domingo)\\b)`);
const RE_PARENTE = re(`^${PARA}(?:(?:meu|minha|meus|minhas|nosso|nossa)\\s+)?${PARENTE}\\b(?=.*\\b(?:que|de|pra|para|se)\\b)`);
// "o João que eu chego", "a Bia que a reunião é": recado. "o boleto que vence", "o remédio que eu tenho que tomar": coisa
const RE_RECADO_MEU = /^(?:o|a|ao|pro|pra|para o|para a) [a-z]{2,}(?: [a-z]{2,})? que (?:(?:eu|a gente|nos) (?:chego|chegamos|chega|vou|vamos|vai|to|estou|estamos|ta|nao|ja|volto|saio|passo|fico|ligo|atraso|atrasei|so)|vou|to|estou|nao (?:vou|posso|consigo))\b/;
const RE_FULANO_QUE = /^(?:[oaàOAÀ]|ao|pr[oa]|para [oa]) \p{Lu}\p{Ll}+(?: \p{Lu}\p{Ll}+)? que (?:eu|a gente|n[óo]s|[oa]s?|hoje|amanh[ãa]|j[áa]|tem|n[ãa]o|vou|t[ôo]|estou|meu|minha|é)(?=\s)/u;
const RE_FULANO_DE = /^(?:[oaàOAÀ]|ao|pr[oa]|para [oa]) \p{Lu}\p{Ll}+(?: \p{Lu}\p{Ll}+)? (?:de|pra|para) \p{L}+[aeiô]r(?![\p{L}])/u;
/** "avisa o João que eu chego às 8h", "lembra a minha mãe de tomar o remédio": o recado é para outra pessoa. `corpo` = o que vem depois do verbo dito SEM o "me". */
export const ehParaOutraPessoa = (corpo, n) => RE_ELE.test(n) || RE_PARENTE.test(n) || RE_RECADO_MEU.test(n) || (RE_FULANO_QUE.test(corpo) && !RE_COISA_NO_COMECO.test(n)) || RE_FULANO_DE.test(corpo);

/** "MINHA MÃE me lembra de tomar o remédio", "todo mundo me lembra": contou uma coisa, não pediu. `antes` = o que veio antes do "me lembra" */
export const quemLembraEOutro = (antes) => /(?:^|\s)(?:(?:meu|minha|meus|minhas|[oa]|ess[ea]|est[ea]|aquel[ea]|uma?) (?!yui\b)[a-z]{2,}(?: (?:ja|sempre|vai|so|ainda))?|todo mundo|ninguem|ngm|alguem|quem|el[ea]s?)\s*$/.test(antes);

/** "me lembra SE VOCÊ PUDER às 18h de sair", "me lembra SE EU ESQUECER de pagar a luz": jeito de falar, que sai do nome do lembrete */
export const semJeitoDeFalar = (corpo) => { const m = /^(?:se|caso)\s+(?:der(?:\s+tempo)?|(?:for\s+)?possivel|puder|(?:nao\s+)?for\s+incomodo|(?:voce|vc|ce)\s+(?:puder|conseguir|lembrar|quiser|possa|consiga)|eu\s+(?:me\s+)?esque[a-z]+)[\s,]+/.exec(sem(corpo)); return m ? corpo.slice(m[0].length) : corpo; };

/** "me avisa SE chover amanhã": o lembrete não sabe conferir nada. "se der", "se você puder" e "se eu esquecer" são só jeito de falar. */
export const ehCondicao = (n) => /^(?:se|caso)\b(?! (?:der|possivel|puder|quiser|conseguir|lembrar|(?:nao )?for (?:possivel|incomodo|bom|ok)|(?:voce|vc|ce|tu) (?:puder|conseguir|lembrar|quiser|possa|consiga)|eu (?:nao )?(?:me )?(?:esquec|lembr))\w*)/.test(n);
