import { fusoDoDono, partesNoFuso } from '../core/fuso.js';
import { RE_COISA_DE_LEMBRETE, tirarCortesia } from './outrasPalavras.js';
import { normChars, parseWhen } from './when.js';
/**
 * A resposta curta às duas perguntas do lembrete. A Yui perguntava "quando devo te lembrar de pagar a luz?" e um "amanhã às 9h" não valia nada: a pessoa tinha de repetir o pedido
 * inteiro. Aqui o código lê só o que faltava; quem guarda a pergunta (por pessoa, por conversa e por alguns minutos) é o assistant.js.
 *
 *   lerQuando(texto, pedido, now, limpar, lerPedido)  -> { at, repeat, doPeriodo?, text? } | { completo } | { denovo, frase?, hora?, numero? } | null    (null = a mensagem é outro assunto)
 *   lerAssunto(texto, now, limpar, { comHora })       -> { text, hora? } | { confirma } | { completo } | { quando } | { desiste } | null
 */
const RE_PODE = /^pode (?:deixar|crer|ir|parar)\b/;
const RE_RODEIO = /^(?:(?:ah+|yui|oi|sim|k{2,}|(?:na )?verdade|tipo|deixa|hum+|hm+|entao|bom|e|eh|acho que|pode ser|pode|poe|bota|coloca|marca|me (?:lembra|avisa|acorda|chama)|lembra|avisa|sei la|talvez|la|so)[\s,.:]+)+/;
const RE_VAGO = /^(?:(?:hoje|amanha) )?(?:mais tarde|depois|daqui a pouco|logo(?: mais)?|agora(?: mesmo)?|outra hora|qualquer hora|quando (?:der|puder))$/;

/** Tira "pode ser", "acho que" e "por favor" das pontas, sem mexer no miolo. */
function enxugar(texto) {
  let t = String(texto ?? '').replace(/\p{Extended_Pictographic}|\uFE0F/gu, '').replace(/\s+/g, ' ').replace(/[\s.!,]+$/, '').trim();
  const inicio = RE_RODEIO.exec(`${normChars(t)} `);
  if (inicio) t = t.slice(Math.min(inicio[0].length, t.length)).trim();
  return tirarCortesia(t).replace(/[\s,]+(?:(?:n?[ao] )?(?:mesm[oa]|msm[oa]?) (?:hora|hor[áa]rio))$/i, '').replace(/\bprox\b\.?/i, 'próxima');
}

/** @param {{ text: string, frase?: string, hora?: string }} pedido  `frase`: o pedido que já trouxe o dia e só espera a hora ("me acorda amanhã"); `hora`: a que foi dita e já tinha passado */
export function lerQuando(texto, { text, frase = null, hora = '', numero = null }, now, limpar, lerPedido = () => null) {
  if (/[?\n]/.test(String(texto ?? '').trim()) || String(texto ?? '').length > 80) return null;
  let dito = enxugar(texto); let n = normChars(dito);
  if (!n) return null;
  let so = null;
  dito = dito.replace(/^(?:(hoje)\s+)?mais tarde[\s,]+(?=\S)/i, (_, h) => (h ? 'hoje ' : '')).replace(/(^|\s)(?:pras|para as|l[áa] pras)\s+(?=\d)/i, '$1às ').replace(/^((?:hoje|amanh[ãa])) (\d{1,2})$/i, '$1 às $2'); n = normChars(dito);
  if (RE_VAGO.test(n)) return { denovo: 'Preciso de um dia ou de uma hora para marcar. Por exemplo: “amanhã às 9h” ou “daqui a 2 horas”.' };
  if (frase) dito = dito.replace(/^(.{1,12}?)[\s,]+(?:(?:que|q|pq|porque|pois) )?(?:eu )?(?:tenho|vou|preciso|tem)\s.*$/i, '$1'); n = normChars(dito); // "7, tenho médico"
  if (frase && (so = /^(?:as )?(\d{1,2})(?: e | )([0-5]\d)$/.exec(n))) dito = `às ${so[1]}:${so[2]}`; // "7 e 15", "6 45"
  const so1a6 = frase ? null : /^(?:(?:as|a|umas) )?([1-6])$|^([1-6]h(?:[0-5]\d)?)$/.exec(n); const qual = so1a6?.[1] ?? so1a6?.[2];
  if (so1a6) return { denovo: `${qual} da tarde, da manhã, ou daqui a ${qual}${/h/.test(qual) ? '' : qual === '1' ? ' hora' : ' horas'}?`, numero: qual }; // "2": às duas da manhã é que não
  if (numero && /^(?:(?:da|de|a|pela) )?(?:manha|tarde|noite|madrugada)$/.test(n)) dito = `às ${numero} da ${n.split(' ').pop()}`;
  else if (/^(?:umas? )?(?:[01]?\d|2[0-3])$/.test(n)) dito = `às ${n.replace(/^umas? /, '')}`; // "9", "umas 9"
  else if (/^(?:uns |umas )?(?:\d{1,3}|uma?|duas|dois|tres|cinco|dez|quinze|vinte|trinta|quarenta|meia) ?(?:min(?:utos?|utinhos?)?|horas?|horinhas?)$/.test(n) && !(frase && /hora/.test(n))) dito = `daqui a ${dito.replace(/^uns |^umas /i, '').replace(/inhos?$|inhas?$/i, (x) => (/^inho/i.test(x) ? 'os' : 'as'))}`; // "20 minutos"
  else if (/^(?:(?:de|pela|a|na|no|ao?) )?(?:manha|tarde|noite|noitinha|fim da tarde)$/.test(n)) dito = [`hoje ${dito}`, `amanhã ${dito}`].find((d) => parseWhen(d, now).ok) ?? dito; // "à noite": a de hoje, se ainda der
  else if (/^(?:e |pra |para )?hoje(?: mesmo)?$/.test(n)) return { frase: `me lembra hoje de ${text}`, denovo: 'Hoje a que horas? Por exemplo: “às 19h”.' };
  else if (frase && /^(?:uma|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze)\b(?! (?:dias?|semanas?|mes(?:es)?|horas? (?:antes|depois)))/.test(n)) dito = `às ${dito}`; // "sete e meia"
  so = parseWhen(dito, now); const comHora = hora && so.ok && !so.hasTime ? parseWhen(`${dito} ${hora}`, now) : null;
  const w = comHora?.ok ? comHora : so;
  const valor = (x) => ({ at: x.at, repeat: x.repeat ?? null, ...(x.doPeriodo ? { doPeriodo: x.doPeriodo } : {}) });
  if (numero && w.ok && w.hasDay && !w.hasTime && !limpar(w.text)) return { frase: `me lembra ${dito} de ${text}`, denovo: `${dito[0].toUpperCase()}${dito.slice(1)} às ${numero} da tarde ou da manhã?`, numero }; // "5" e depois "amanhã"
  if (w.ok && !limpar(w.text)) {
    if (frase && !w.hasTime) return { frase: `me lembra de ${text} ${dito}`, denovo: 'E a que horas? Por exemplo: “às 7h”.' };
    if (frase && !w.hasDay && !w.repeat) { const junto = parseWhen(`${frase.replace(/^me lembra /, '')} ${dito}`, now); if (junto.ok && junto.hasTime) return valor(junto); }
    return valor(w);
  }
  if (frase && w.ok && w.hasTime && !w.horaPadrao && !w.repeat && /^(?:pra|para|pro|pq|porque)\s/.test(normChars(w.text).trim())) { // "me acorda amanhã" + "6h pra ir trabalhar"
    const h = partesNoFuso(new Date(w.at), fusoDoDono()); const junto = w.hasDay ? w : parseWhen(`${frase.replace(/^me lembra /, '')} às ${String(h.hora).padStart(2, '0')}:${String(h.minuto).padStart(2, '0')}`, now);
    if (junto.ok) return { ...valor(junto), text: `${text} ${w.text.trim()}` };
  }
  const vago = w.reason === 'sem-horario' ? parseWhen(`${dito} às 9h`, now) : w;
  if (vago.reason === 'dia-vago' && !limpar(vago.text)) return { completo: `me lembra ${dito} de ${text}` }; // "semana que vem": a pergunta do dia é outra
  const inteiro = `me lembra ${dito} de ${text}`; const r = lerPedido(inteiro); const igual = (x) => normChars(x ?? '') === normChars(text);
  if (r?.action === 'add-multiple' ? r.items.every((i) => igual(i.text)) : r?.action === 'conflict' && igual(r.seSemanal?.text)) return { completo: inteiro }; // "às 9h e às 15h", "terça e quinta às 9h"
  if (w.reason === 'passado' && n.split(' ').length <= 5) return { denovo: 'Esse horário já passou. Para quando eu marco?', ...(w.hour !== null && w.hour !== undefined ? { hora: `às ${String(w.hour).padStart(2, '0')}:${String(w.minute).padStart(2, '0')}` } : {}) };
  return null;
}

const RE_FAZER = /^(?:eu )?(?!fazer o que\b)(?![a-z]+ (?:ta|tava|esta|vai|foi|[a-z]{2,}(?:ou|iu))\b)(?!(?:der|for|quiser|puder|tiver|estiver|vier|fizer|souber|disser|por|quer|qualquer|amor|senhor|melhor|pior|maior|favor|calor|sabor|ser|parar|cancelar|deixar|esquecer|lugar|ar|bar|mar|par|lar|celular|hamburguer|mulher|sequer|super|hiper|player|server|poder|dever|prazer|(?:jantar|almoco) (?:ta|tava|e|foi|estava))\b)[a-z]{1,}(?:ar|er|ir|por)(?:-\w+)?\b/;
const RE_COM_LIGACAO = /^(?:(?:de|pra|para) (?:eu )?(?!(?:ser|parar|deixar|esquecer|variar|sempre|falar nisso|voce|vc)\b)[a-z]+(?:[aei]r|por)\b|sobre [oa]s? (?!que\b)[a-z]|(?:d[oa]s?|d[oa]s? meus?|d[oa]s? minhas?) (?!que\b|nada\b|caralho|ceu\b|inferno|jeito)[a-z]{3}|que (?:eu )?(?:tenho (?:que|q|de)|tem|preciso)\s+\S)/;
const RE_QUE_FRASE = /^que (?!(?:eu|voce|vc|tu|saco|merda|droga|legal|massa|bom|pena|isso|foi|nada)\b)[oa]s? \S+ \S/; // "que a live começa às 20h"
const RE_NAO_E_ASSUNTO = /^(?:bo[ma]|bo[ma]s|bom|oi+|ola|opa|eai|e ai|yui|obrigad\w*|brigad\w*|obg|valeu|vlw|tchau|nada|nenhum\w*|tudo|sim|nao|ok|okay|beleza|blz|legal|massa|show|top|serio|nossa|minha nossa|meu (?:deus|amor|pai do ceu|bem)|credo|caramba|socorro|ajuda|desculpa|espera|calma|perai|pera|ainda|talvez|depois|hoje|amanha|fazer o que|entendi|verdade|mentira|certeza|certo|perfeito|bacana|otimo|maravilha|joia|suave|tranquilo|claro|isso|aquilo|sei|ue|hein|eita|poxa|droga|merda|porra|foda|voce|vc|eu|el[ea]s?|fof[oa]|lind\w+|amor|saudades?|amig[oa]|mana|mano|vish|vixe|parabens|super|devagar|bora|esqueci|o que|qual|quem|como|onde|quando|porque|pq|pode|para|pare|parar|de (?:boa|graca|novo|verdade|nada|vez|fato|ser)|falando|falar|uai|ai|gente|galera|cara|caraca|puts|putz|rs|tipo|mas|e|se|ja)\b/;
const RE_SO_EXPRESSAO = /^(?:(?:pra|para) (?:que|sempre|voce|vc|caramba|nada|mim)\b|(?:pr[oa]|d[oa]) (?:inferno|ceu|caramba|diabo|caralho)\b|bom? ?dia+$)/;
const RE_COMECA_COM_QUANDO = /^(?:(?:as|ao) (?:\d|mei)|\d{1,2}(?:h|:)|hoje\b|hj\b|amanha\b|depois de amanha\b|daqui\b|tod[oa]s? |dia \d|(?:na |no )?(?:segunda|terca|quarta|quinta|sexta|sabado|domingo)\b)/;
/** "amigo secreto da firma", "show do Caio", "depois do treino passar no mercado": começam como um comentário, mas têm assunto */
const RE_TAMBEM_E_NOME = /^(?:(?:e|eh) (?:[oa]s?|d[oa]s?|pra|para|[a-z]+(?:[aei]r|por)) (?!vida$|mesmo|cara)|amig[oa] (?:secreto|oculto)|show d|depois d[oa] [a-z]+ [a-z]+(?:[aei]r|por) |top |super )/;
/** Ordem para a Yui ou carinho: é outro assunto, nunca o nome do lembrete */
const RE_ORDEM = /^(?:(?:yui )?(?:toca|toque|abre|abra|gera|gere|faz|faca|resume|resuma|traduz|traduza|mostra|mostre|conta|conte|fala|fale|diz|diga|procura|procure|pesquisa|pesquise|busca|busque|manda|mande|envia|envie|liga o|liga a|desliga|aumenta|abaixa|pausa|pula|muda|troca|canta|cante|desenha|explica|ajuda|me (?:diz|diga|fala|fale|conta|conte|mostra|mostre|manda|mande|ajuda|explica|da|ve|passa)|te (?:amo|adoro|odeio)|bjs?|beijos?|abracos?|um (?:min|minuto|minutinho|momento|segundo|seg)|deixa|hu+m+|h+m+))\b/;
const RE_CARA_DE_VERBO = /(?:ou|iu|eu|ndo|ei|aram|eram|iram)$/;
const RE_TEM_VERBO = /\b(?:e|eh|ta|to|estou|esta|tava|estava|foi|era|sou|somos|vai|vou|acho|acha|acham|quer|quero|gosto|gostei|amei|odeio|chove|fica|ficou|demais|muito|viu|nao|ja)\b/;

/**
 * Resposta a "do que devo te lembrar?". Na dúvida (um "bom dia", um comentário), null: a mensagem segue para a conversa.
 * @param {{ comHora?: boolean }} pedido  `comHora`: o pedido já tinha dito a hora, então a hora que vier agora é do assunto ("que a live começa às 20h")
 * @returns {{ text, hora? } | { confirma } | { completo } | { quando } | { desiste: true } | null}
 */
export function lerAssunto(texto, now, limpar, { comHora = false, at: jaTem = null } = {}) {
  const semQuando = !jaTem;
  const bruto = String(texto ?? '').trim();
  if (!bruto || /[?\n]/.test(bruto) || bruto.length > 240) return null;
  const t = enxugar(bruto).replace(/^(?:é|eh|seria|e)\s+(?=(?:pra|para|[oa]s?|d[oa]s?|uma?)\s)/iu, ''); const n = normChars(t); const palavras = n.split(' '); // "é o churrasco do Dudu"
  const nb = normChars(bruto); const nomeTambem = palavras.length > 1 && RE_TAMBEM_E_NOME.test(nb);
  if (/^que \S+$/.test(nb) || RE_PODE.test(nb) || (RE_NAO_E_ASSUNTO.test(nb) && !nomeTambem && !RE_COISA_DE_LEMBRETE.test(n) && !RE_COMECA_COM_QUANDO.test(nb))) return null; // "pode deixar", "bom dia", "sei lá"
  if (/^(?:cancela(?:r)?|para|parar|pare|esquece|deixa|deixar)$/.test(n)) return { desiste: true };
  const w = parseWhen(t, now);
  if (w.ok && !limpar(w.text)) return { quando: w }; // "sexta": o dia, sem o assunto
  if (w.ok && RE_COMECA_COM_QUANDO.test(n) && !/\?/.test(bruto)) { // "às 14h pagar a Jussara", "amanhã às 8 levar o carro na oficina"
    const dele = limpar(w.text); const nd = normChars(dele);
    if (RE_FAZER.test(nd) || RE_COISA_DE_LEMBRETE.test(nd) || /^(?:eu )?(?:tenho|preciso) (?:que|q|de) /.test(nd)) {
      if (semQuando) return { completo: `me lembra ${t}` };
      if (w.hasDay || w.repeat) return { confirma: limpar(t) || t }; // outro dia dentro do assunto: confere antes
      return comHora ? { text: t } : { text: dele, hora: w.at }; // a hora já tinha sido dita: esta é do assunto ("às 14h buscar o Theo")
    }
    return null;
  }
  const vou = /^(?:eu )?(?:vou|vamos) ((?!(?:ver|pensar|dormir|sair|tentar|continuar|testar|esperar|ficar|deixar|parar|ser)\b)[a-z]+(?:[aei]r|por) .+)$/.exec(n); if (vou && vou[1].length <= 80) return { confirma: limpar(t.slice(t.length - vou[1].length)) }; // "vou pagar o Dudu"
  if (!n || (RE_NAO_E_ASSUNTO.test(n) && !RE_COISA_DE_LEMBRETE.test(n) && !nomeTambem && !/^(?:e|sim) /.test(nb)) || (RE_ORDEM.test(n) && !RE_COISA_DE_LEMBRETE.test(n)) || RE_SO_EXPRESSAO.test(n) || /^(?:k{2,}|(?:rs)+|(?:ha){2,})/.test(n)) return null;
  const fazer = RE_FAZER.test(n) && palavras.length <= 45; const ligado = RE_COM_LIGACAO.test(n) || RE_QUE_FRASE.test(n); const coisa = RE_COISA_DE_LEMBRETE.test(n) || (w.ok && RE_COISA_DE_LEMBRETE.test(normChars(limpar(w.text)))); // "dentista sexta às 10h"
  const text = limpar(t.replace(/^sobre\s+/i, ''));
  if (!text) return null;
  if (!fazer && !ligado && !coisa) { // "consulta no dr Paulo", "aniversário da Carla": parece um assunto, mas "meu deus do céu" também parecia
    return palavras.length <= 7 && !RE_TEM_VERBO.test(n) && !palavras.some((p) => p.length > 3 && RE_CARA_DE_VERBO.test(p)) ? { confirma: text } : null;
  }
  if (!comHora && w.ok && w.hasTime && !w.horaPadrao && !w.hasDay && !w.repeat && limpar(w.text) && !/\b(?:que|d[ao]s)\b.*\d/.test(n)) return { text: limpar(w.text), hora: w.at }; // "me lembra dia 10" + "pagar a luz às 11h": o dia continua o mesmo
  return { text };
}
