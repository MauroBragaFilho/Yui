/**
 * A correção de um lembrete FALADA na chamada: "não, às oito da noite", "é sexta, não quinta", "muda o lembrete pras vinte horas". A fala chega sem pontuação confiável e com
 * rodeio ("ah não yui é que eu falei..."), e uma conversa comum pode começar igual ("não, amanhã eu vou no médico"). Por isso aqui a frase INTEIRA precisa ser a correção: tira o
 * rodeio das pontas, e o que sobra tem de ser só um dia ou uma hora. Sem isso não é correção, e a fala segue para a conversa.
 *
 *   lerCorrecaoFalada(fala, now, { resposta }) -> null | { quando, negada, nega, forte, cita }
 *     quando  o dia ou a hora nova, em texto normalizado, para o parseWhen (null = só disse o que não vale: "não era pra ser amanhã")
 *     nega    "não é X" sem outro horário: pode ser "não, é X" ou "X não"; quem tem o lembrete na mão decide
 *     forte   corrige com todas as letras ("não", "errado", "muda"); a fraca ("é às oito") só vale logo depois de ela falar do lembrete
 *     cita    falou a palavra lembrete
 *     `resposta`: ela acabou de perguntar "para quando, então?", e "dia cinco às oito" já basta
 *     duvida  "às oito não às nove", sem vírgula: pode ser "às oito, não às nove" ou "às oito não, às nove". Quem tem o lembrete na mão decide
 *   comHoraDaMesmaParte(quando, hora) -> "às oito" vira "às oito da noite" quando o lembrete já é da tarde ou da noite
 * Só regras: nada de IA, de rede nem de estado.
 */
import { acharHora } from './horaDita.js';
import { normChars, parseWhen } from './when.js';

const LIMITE = 160;
const LEMBRETE = '(?:(?:o|esse|este|d[oe]|desse|deste|no|nesse|meu) )?(?:ultimo )?(?:lembrete|aviso)';
const ALVO = `(?: (?:${LEMBRETE}|(?:o|esse) horario|a hora|o dia|a data|isso|ele|esse|ai|la|so|entao|d[oe]le))*`;
const PEDE = '(?:(?:voce )?(?:pode|podia|consegue)|da (?:pra|para)|(?:eu )?(?:quero|queria|preciso)(?: que voce)?) ';
const FORTE = [
  '(?:(?:isso|esse|ai|tudo|ta|esta|ficou|foi|horario|hora|dia|e) )*errad[oa]', '(?:eu |voce )?err(?:ei|ou)(?: (?:o|a|de) (?:horario|hora|dia|data))?', '(?:eu )?me (?:enganei|confundi)', '(?:foi )?engano',
  'na (?:verdade|real)', 'quer dizer', 'alias', 'ou melhor', 'corre[cç]ao', 'desculp(?:a|e)', 'perdao', 'foi mal', 'nao', 'nn',
  `(?:${PEDE})?(?:corrig(?:e|ir|indo)|corrija|mud(?:a|e|ar)|troc(?:a|ar)|troque|alter(?:a|e|ar)|ajust(?:a|e|ar)|consert(?:a|e|ar)|remarc(?:a|ar)|remarque)${ALVO}`,
  `(?:${PEDE})?(?:pass(?:a|e|ar)|coloc(?:a|ar)|coloque|bot(?:a|e|ar)|poe|por|jog(?:a|ue|ar)|deix(?:a|e|ar)|adi(?:a|e|ar)|adiant(?:a|e|ar)|antecip(?:a|e|ar)) ${LEMBRETE}`, // com "o lembrete" não há dúvida
];
const FRACA = [
  '(?:eu )?(?:falei|disse|pedi|quis dizer|tinha (?:dito|falado|pedido))', '(?:era|seria|tem que ser|tinha que ser|deveria ser|devia ser)(?: (?:para|pra))?(?: ser)?', '\u00e9(?: (?:para|pra))?(?: ser)?', 'eh(?: (?:para|pra))?(?: ser)?',
  `(?:${PEDE})?(?:pass(?:a|e|ar)|coloc(?:a|ar)|coloque|bot(?:a|e|ar)|poe|jog(?:a|ue|ar)|deix(?:a|e|ar)|adiant(?:a|e|ar)|antecip(?:a|e|ar))${ALVO}`,
];
const ENCHE = '(?:yui|oi|a+h+|i+h+|ei|opa|ops|eita|hu?m+|nossa|poxa|po|cara|mano|pera(?:i| ?ai)?|espera(?: ai)?|calma(?: ai)?|olha|entao|ai|e que|e|so que|so|mas|por favor|ok|ta bom|ta|sim|isso|que|eu|voce|quero|queria|prefiro|melhor|pode ser|fica|vai ser|para|pra|o|a|'
  + `${LEMBRETE}|(?:o |a )?(?:horario|hora certa|certo|correto)|me (?:lembr(?:a|e|ar)|avis(?:a|e|ar)|cham(?:a|e|ar)))`;
const inicio = (lista) => new RegExp(`^(?:${lista.join('|')})(?= |$)`);
const RE_FORTE = inicio(FORTE); const RE_FRACA = inicio(FRACA); const RE_ENCHE = inicio([ENCHE]);
// "não é", "não era pra ser": o que vem depois pode ser o que NÃO vale
const RE_NEGA = /^nao (?:e|é|era|seria)(?: (?:para|pra))?(?: (?:me (?:lembrar|avisar)|ser|o lembrete ser|ele ser))?(?= |$)/;
const RE_FIM = new RegExp(` (?:por (?:favor|gentileza)|yui|ta bom|ta|ok|obrigad[oa]|valeu|viu|n[eé]|hein|tudo bem|certo|beleza|entao|mesmo|na verdade|desculpa|foi mal|nao e isso|isso|eu (?:acho|disse|falei|pedi)|acho|${LEMBRETE}|o horario|faz favor)$`);
// o que pode sobrar de uma data lida: ligação, nunca um assunto
const RE_LIGACAO = /^(?:[\s,.!-]|\b(?:e|de|do|da|no|na|o|a|as|os|para|pra|que|la|em|ser|entao|mesmo|so)\b)*$/;
// "vinte horas", "20h", "dezenove e trinta": a hora dita sem o "às". "Duas horas" sozinho é duração, e fica de fora.
const PEQUENA = '(?:0?[1-5]|uma|duas|tres|quatro|cinco)';
const RE_HORA_SEM_AS = new RegExp(`^(?!${PEQUENA} horas?$)(?:\\d{1,2}|[a-z]+(?: e (?:uma|duas|tres))?)(?: horas?\\b| h\\b|h\\d{0,2}\\b|:\\d{2}| e (?:meia|quinze|trinta|quarenta|cinquenta)\\b)`);
// dito sozinho, o leitor de datas não aceita, mas com o dia ou a hora do lembrete fecha: quem completa é o assistant.js
const RE_SO_A_PARTE = /^(?:(?:n?a|de|da|pela) )?(?:manha|tarde|noite)$|^(?:para )?hoje$/;

/** A frase, sem o que o reconhecimento de voz põe e tira à vontade. O "é" fica com acento: sem ele é a conjunção ("e às oito eu saio"). */
const arrumar = (fala, virgulas = false) => Array.from(String(fala ?? '').normalize('NFC').toLowerCase()).map((c) => (c === 'é' ? c : normChars(c))).join('')
  .replace(/(\d)[.](?=\d{2}\b)/g, '$1:').replace(/[,.;!…]+/g, virgulas ? ' , ' : ' ').replace(/[^a-zé0-9:/, ]+/g, ' ').replace(/\bpras\b/g, 'para as').replace(/\bpros\b/g, 'para os').replace(/\bpro\b/g, 'para o').replace(/:(?!\d)/g, ' ').replace(/\s+/g, ' ').trim();

/** Só um dia, uma hora ou os dois, sem assunto sobrando? Devolve o texto que o parseWhen lê (com o "às" que faltava), ou null. */
function soQuando(trecho, now) {
  const t = trecho.replace(/é/g, 'e').trim();
  if (!t) return null;
  if (RE_SO_A_PARTE.test(t)) return t;
  if (/\bontem\b/.test(t)) return null;
  const texto = RE_HORA_SEM_AS.test(t) ? `as ${t}` : t;
  const w = parseWhen(texto, now, { soRepete: true });
  if (w.ok) return RE_LIGACAO.test(normChars(w.text)) ? texto : null;
  return ['conflito', 'passado', 'dia-vago'].includes(w.reason) ? texto : null;
}

export function lerCorrecaoFalada(fala, now = new Date(), { resposta = false } = {}) {
  if (String(fala ?? '').length > LIMITE) return null;
  let t = arrumar(fala); const cita = /\b(?:lembrete|aviso)\b/.test(t);
  let forte = false; let fraca = false; let nega = false;
  for (let m; t && (m = RE_NEGA.exec(t) ?? RE_FORTE.exec(t) ?? RE_FRACA.exec(t) ?? RE_ENCHE.exec(t));) {
    if (!m[0]) break;
    if (RE_NEGA.test(t)) { forte = true; nega = true; } else if (RE_FORTE.test(t)) { forte = true; nega = false; } else if (RE_FRACA.test(t)) { fraca = true; }
    t = t.slice(m[0].length).trim();
  }
  // "é às oito?" e "não é às oito, né?" perguntam; "não, às oito, tá?" e "dá pra mudar o lembrete para as oito?" pedem
  if (!resposta && (!forte || nega) && (/\?\s*$/.test(fala) || / (?:n[eé]|hein|certo)$/.test(t))) return null;
  for (let antes = null; antes !== t;) { antes = t; t = ` ${t}`.replace(RE_FIM, '').trim(); }
  const solta = !(forte || fraca || resposta); // sem "não", "é" nem "muda" na frente, só "às oito, não às sete", com as duas horas ditas
  if (!t) return null;
  const inteira = (quando, negada, soNega, duvida = false) => ({ quando, negada, nega: soNega, forte, cita, ...(duvida ? { duvida } : {}) });
  const par = (certa, errada) => { // "não é sete, é oito": número solto só vale logo depois do lembrete
    const [a, b] = [soQuando(certa, now), soQuando(errada, now)];
    if (a && b) return inteira(a, b, false);
    const [c, d] = [a ?? soQuando(`as ${certa}`, now), b ?? soQuando(`as ${errada}`, now)];
    if (c && d && !a) forte = false;
    return c && d ? inteira(c, d, false) : null;
  };
  // "às oito da noite, não às sete": o que vem depois do "não" é o que não vale. "Às oito não, às nove" e "não é sexta não, é sábado": é o que vem antes. Quem separa é a vírgula.
  const depois = /^(.+?) (e )?nao(?: (e|é|era))? (.+)$/.exec(t);
  if (depois) {
    const [, antes, liga, ser, resto] = depois; const ultima = antes.split(' ').pop();
    const pausa = new RegExp(`(?:^| )${ultima}( ,)? (?:e )?nao( ,)?(?= |$)`).exec(arrumar(fala, true).replace(/ +/g, ' '));
    const trocado = Boolean(pausa?.[2]) && !liga;
    if (solta) { const [a, b] = [soQuando(antes, now), soQuando(resto, now)]; if (!a || !b || !(pausa?.[1] || pausa?.[2] || liga)) return null; forte = true; return inteira(trocado ? b : a, trocado ? a : b, false); }
    const p = trocado ? par(resto, antes) : par(antes, resto);
    return p && !trocado && !liga && !pausa?.[1] && (nega || !ser) ? { ...p, duvida: true } : p;
  }
  if (solta) return null;
  // "não é amanhã, é sexta": o que está junto do "não" é o que não vale
  if (nega) {
    for (const m of t.matchAll(/ (?:e sim|mas sim|mas|so que|sim|e|é|era|eh)(?: (?:é|e|era|sim))?(?: (?:para|pra))? /g)) {
      if (m[0] === ' e ' && soQuando(t, now)) continue; // "19 e 30" é uma hora só
      const r = par(t.slice(m.index + m[0].length), t.slice(0, m.index));
      if (r) return r;
    }
  }
  if (/é/.test(t)) return null;
  const quando = soQuando(t, now);
  return quando ? inteira(quando, null, nega) : null;
}

/** "não, às oito", num lembrete das 19h, é às 20h: sem "da manhã" nem "da noite", vale a mesma parte do dia do lembrete. Com outro dia dito junto, quem chama não usa. */
export function comHoraDaMesmaParte(quando, horaAtual) {
  const h = acharHora(quando);
  if (!h || h.per || h.fixa || h.faixa || h.h < 1 || h.h > 11 || horaAtual < 12) return quando;
  return `${quando.slice(0, h.fim)} da ${h.h < 6 ? 'tarde' : 'noite'}${quando.slice(h.fim)}`;
}
