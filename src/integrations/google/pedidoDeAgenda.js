// AGENDA PRIMEIRO: reconhece por código (sem IA) o pedido de pôr algo na agenda dito do jeito que a pessoa fala, e não só "coloca na agenda ...".
//
// O problema: "adiciona dentista dia 15 às 14h no calendário" não era reconhecido, caía na IA, e a única ferramenta de escrita que ela tinha era a do
// lembrete do Discord. A agenda avisa no celular; o lembrete só chega na DM. Então o lembrete fica para quem PEDE lembrete ("me lembra", "me avisa").
//
//   lerPedidoDeAgenda(texto, agora)   -> null | { itens: [{ text, at, repeat, duracaoMin? }] } | { semHorario: true, titulo, dia? }  (dia = Date do dia já dito, quando só falta a hora)
//   separarFaixa(texto)               -> "das 14h às 16h" vira "às 14h" + a duração
//   pedeLembrete(texto)               -> a pessoa pediu lembrete/aviso com todas as letras?
//   falaDeAgenda(texto)               -> a frase cita a agenda ou o calendário como destino?
//
// Nada é escrito aqui: o resultado vira a proposta de sempre (título, data e hora, "sim" do dono). Na dúvida devolve null e a conversa segue.
import { parseReminderRequest } from '../../reminders/assistant.js';
import { normChars, parseWhen } from '../../reminders/when.js';

const MAX_FRASE = 300;

const NOME = '(?:google\\s+)?(?:agenda|calendario|calendar)(?:\\s*(?:/|\\bou\\b|\\be\\b)\\s*(?:na\\s+|no\\s+)?(?:agenda|calendario))?(?:\\s+(?:do|da|no)\\s+(?:google|celular|telefone|gmail))?';
const DE_QUEM = '(?:(?:minha|meu|nossa|nosso|sua|seu)\\s+)?';
// "na agenda", "no meu calendário", "pro google calendar"; o grupo 1 é a preposição clara ("à agenda" vira "a agenda", que também é o objeto de "mostra a agenda")
const LUGAR = new RegExp(`\\b(?:(na|no|em|ao|pra|pro|para(?:\\s+[ao])?|dentro\\s+d[ao])|a)\\s+${DE_QUEM}${NOME}\\b`);

// o que vem antes do verbo sem mudar o pedido: "oi yui, você pode...", "eu quero...", "tem como..."
const CORTESIA = '(?:(?:oi|ola|ei|opa|entao|ok|beleza|blz|por favor|pf|pfv|ja|agora|tambem|yui)[\\s,:;!.-]+)*'
  + '(?:(?:(?:voce|vc|tu)\\s+)?(?:poderia|podia|pode|consegue|conseguiria)\\s+|(?:da|tem como|daria)\\s+(?:(?:pra|para)\\s+)?(?:(?:voce|vc)\\s+)?'
  + '|(?:eu\\s+)?(?:quero|queria|preciso|gostaria)\\s+(?:de\\s+|que\\s+)?(?:(?:voce|vc|tu)\\s+)?)?(?:me\\s+)?(?:por favor[\\s,]+)?';

const IMPERATIVOS = 'adiciona|adicione|coloca|coloque|poe|ponha|bota|bote|marca|marque|salva|salve|anota|anote|registra|registre|inclui|inclua|insere|insira|agenda|agende|cria|crie|lanca|lance|joga|jogue|programa|programe|add';
const INFINITIVOS = 'adicionar|colocar|por|botar|marcar|salvar|anotar|registrar|incluir|inserir|agendar|criar|lancar|jogar|programar';
const VERBO_G = new RegExp(`\\b(?:${IMPERATIVOS}|${INFINITIVOS})\\b`, 'g');
const EH_INFINITIVO = new RegExp(`^(?:${INFINITIVOS})$`);

const RE_LEITURA = /^(?:yui[\s,:;!-]+)?(?:o que|oq|que|qual|quais|quando|onde|como|quem|quant[oa]s?|por ?que|mostra|mostre|ve|veja|olha|confere|lista|liste|le|leia|abre|abra|consulta|apaga|remove|tira|cancela|desmarca)\b/;
// "me acorda às 7h" e "me chama às 15h" são aviso (lembrete), não compromisso
const RE_LEMBRETE = /\b(?:lembr\w*|avis(?:a|e|ar|asse|o|os)|alarme|despertador|desperta|acord(?:a|e|ar)|timer|temporizador|cronometro|notifica\w*)\b|\bme\s+(?:cham(?:a|e|ar)|cobr(?:a|e|ar)|cutu(?:ca|que|car)|d(?:a|e|ar) um (?:toque|alo))\b|\b(?:nao|n) (?:me )?deix(?:a|e|ar) (?:eu |me )?esquecer\b|\bdaqui (?:a )?(?:\w+ ){1,3}(?:min\w*|horas?)\b/;
// "nao coloca na agenda", "para de marcar": não é pedido ("não esquece de colocar" é)
const RE_NEGADO = /\b(?:nao|nunca)\b(?!\s+(?:se\s+)?(?:esquec|deix))|\bpar[ae] de\b/;
const RE_AVISO_ANTES = /\bme\s+(?:lembr|avis)\w*|^(?:yui[\s,:;!-]+)?(?:lembr|avis)\w*/;

const RE_AGENDAR = new RegExp(`^${CORTESIA}(?:agenda|agende|agendar)(?:\\s*:\\s*|\\s+)(?!(?:de|do|da|dos|das|google)\\b)(.+)$`);
const RE_MARCAR = new RegExp(`^${CORTESIA}(?:marca|marque|marcar)\\s+(?!(?:como|presenca|todo|todos|geral|quem|lid[oa]|se)\\b|<?@)(.+)$`);
const RE_EVENTO = new RegExp(`^${CORTESIA}(?:cria|crie|criar|adiciona|adicione|adicionar|coloca|coloque|colocar|bota|bote|faz|faca|fazer|marca|marque|marcar|agenda|agende|agendar)\\s+(?:um\\s+|o\\s+|outro\\s+|mais um\\s+)?(?:novo\\s+)?(?:evento|compromisso|agendamento)\\b[\\s:,-]*(.+)$`);
// "agenda o post para amanhã": agendar uma coisa que a Yui faz não é compromisso
const RE_NAO_E_COMPROMISSO = /^(?:(?:um|uma|o|a|os|as)\s+)?(?:posts?|postage\w*|publicac\w*|download\w*|mensage\w*|envio|desligamento|reinicio|reinicializacao|backup|tarefas?|lembretes?|avisos?|comandos?)\b/;

/** A pessoa pediu lembrete, aviso ou contagem com todas as letras? */
export const pedeLembrete = (texto) => RE_LEMBRETE.test(normChars(String(texto ?? '')));
/** A frase cita a agenda ou o calendário como destino ("na agenda", "no meu calendário")? */
export const falaDeAgenda = (texto) => { const m = LUGAR.exec(normChars(String(texto ?? ''))); return Boolean(m && m[1]); };

const ENCHIMENTO = /^(?:[\s,:;.!–—-]+|(?:isso|isto|ai|aí|la|lá|aqui|por favor|pf|pfv|tambem|também|o seguinte|(?:pra|para) mim|e|que)(?=[\s,:;.!?]|$))+/i;
const SOBRA_FIM = /(?:[\s,:;.!?–—-]+|\s(?:e|ai|aí|entao|então|por favor|pf|pfv|pode|(?:pra|para) mim|yui))+$/i;
const limpar = (t) => String(t ?? '').replace(ENCHIMENTO, '').replace(SOBRA_FIM, '').trim();
/** O que vem ANTES do verbo ("tenho dentista dia 15, adiciona na agenda"): sem a saudação e sem o "eu tenho". */
const limparAntes = (t) => limpar(t)
  .replace(/^(?:(?:oi|olá|ola|ei|opa|yui|então|entao|ok|beleza|por favor)[\s,:;!.-]+)+/i, '')
  .replace(/^(?:eu\s+)?(?:tenho|terei|vou ter|marquei|vai ter|tem)\s+(?:que\s+)?/i, '').trim();

/** O título do jeito que vai para a agenda: sem artigo, sem "evento:" no começo e sem ligação sobrando no fim. */
export function tituloDoPedido(texto) {
  let t = limpar(texto);
  t = t.replace(/^(?:(?:um|uma)\s+)?(?:novo\s+)?(?:evento|compromisso|agendamento|lembrete)\s*(?::|,|-|\b(?:de|para|pra)\b)\s*/i, '');
  t = t.replace(/^(?:(?:eu\s+)?(?:tenho|terei|vou ter|tem)\s+)/i, '').replace(/^(?:o|a|os|as|um|uma)\s+/i, '');
  t = t.replace(/\s+(?:de|do|da|em|no|na|para|pra|com|e|o|a|as|às)$/i, (m) => (/\p{Lu}/u.test(m) && /\p{Ll}/u.test(t) ? m : '')); // "reunião no bloco A" fica
  return t.trim();
}

const RE_FAIXA = /\bd[ae]s?\s+(\d{1,2})(?::(\d{2})|h(\d{2})?)?\s*(?:as|a|ate(?:\s+as)?)\s+(\d{1,2})(?::(\d{2})|h(\d{2})?|\s+horas?\b)(?![\d/])/;
// "das 14 às 16", sem "h" nenhum: só com "às" no meio ("de 2 a 3 pessoas" não é horário) e sem mês depois ("de 14 às 16 de dezembro")
const RE_FAIXA_SEM_H = /\bd[ae]s?\s+(\d{1,2})(?::(\d{2})|h(\d{2})?)?\s+(?:as|ate\s+as)\s+(\d{1,2})()()\b(?![\d/:h]|\s+de\s+(?:janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\b)/;
/** "reunião dia 15 das 14h às 16h" -> { texto: "reunião dia 15 às 14:00", duracaoMin: 120 }. Sem faixa legível, o texto volta como veio. */
export function separarFaixa(texto) {
  const t = String(texto ?? '').normalize('NFC');
  const n = normChars(t);
  const m = RE_FAIXA.exec(n) ?? RE_FAIXA_SEM_H.exec(n);
  if (!m) return soAte(t, n);
  const ini = Number(m[1]) * 60 + Number(m[2] ?? m[3] ?? 0); let fim = Number(m[4]) * 60 + Number(m[5] || m[6] || 0);
  if (Number(m[1]) > 23 || Number(m[4]) > 23 || fim === ini) return { texto: t, duracaoMin: null };
  if (fim < ini) { // "das 22h às 2h": cruza a meia-noite (só de noite para madrugada; "das 14 às 2" continua sem leitura)
    if (ini < 17 * 60 || fim > 9 * 60) return { texto: t, duracaoMin: null };
    fim += 24 * 60;
  }
  const hora = `às ${String(Math.floor(ini / 60)).padStart(2, '0')}:${String(ini % 60).padStart(2, '0')}`;
  return { texto: `${t.slice(0, m.index)}${hora}${t.slice(m.index + m[0].length)}`, duracaoMin: fim - ini };
}

// "reunião às 14h até 15h30" (duração) e "reunião até 10h30" (só o fim, sem início): o "até ..." não fica no título.
const RE_ATE = /\s*\bate\s+(?:as\s+)?(\d{1,2})(?::(\d{2})|h(\d{2})?)(?![\d/])/;
const RE_INICIO = /\bas\s+(\d{1,2})(?::(\d{2})|h(\d{2})?)(?![\d/])/;
function soAte(t, n) {
  const a = RE_ATE.exec(n);
  if (!a || Number(a[1]) > 23) return { texto: t, duracaoMin: null };
  const texto = `${t.slice(0, a.index)}${t.slice(a.index + a[0].length)}`;
  const i = RE_INICIO.exec(n.slice(0, a.index));
  if (!i || Number(i[1]) > 23) return { texto, duracaoMin: null };
  const ini = Number(i[1]) * 60 + Number(i[2] ?? i[3] ?? 0); const fim = Number(a[1]) * 60 + Number(a[2] ?? a[3] ?? 0);
  return { texto, duracaoMin: fim > ini ? fim - ini : null };
}

/** Lê "dentista dia 15 às 14h" (o pedido já sem o verbo e sem "na agenda"). null = sem dia nem horário legível. */
function lerCorpo(corpo, agora) {
  const { texto, duracaoMin } = separarFaixa(limpar(corpo));
  const c = limpar(texto);
  if (!c) return null;
  const r = parseReminderRequest(`lembrete: ${c}`, agora);
  if (!r || r.target) return null;
  if (r.action === 'ask-day') return { faltaDia: r.falta, titulo: tituloDoPedido(r.text ?? ''), duracaoMin, maisDeUm: Boolean(r.maisDeUm || r.varios) }; // "dentista semana que vem às 10h": falta dizer o dia
  const itens = r.action === 'add' ? [r] : r.action === 'add-multiple' ? r.items : null;
  if (!itens?.length || itens.some((i) => !(i.at instanceof Date) || !tituloDoPedido(i.text))) return null;
  // só o dia, sem hora dita ("reunião dia 12"): não vira 9h calado, pergunta o horário
  if (itens.length === 1 && !itens[0].repeat) {
    const w = parseWhen(c, agora);
    if (w.ok && w.hasDay && !w.hasTime) return { semHorario: true, titulo: tituloDoPedido(itens[0].text), dia: w.at };
  }
  return itens.map((i) => ({ text: tituloDoPedido(i.text), at: i.at, repeat: i.repeat ?? null, ...(duracaoMin && itens.length === 1 ? { duracaoMin } : {}), ...(i.palpite ? { palpite: true } : {}) }));
}

/** O verbo do pedido. `sem` é a frase com "na agenda" apagado (mesmas posições). */
function acharVerbo(sem, ini, fim) {
  const cortesia = new RegExp(`^${CORTESIA}$`);
  const pergunta = /\?\s*$/.test(sem);
  const acabaNoLugar = limpar(sem.slice(fim)) === '';
  const serve = [];
  for (const m of sem.matchAll(VERBO_G)) {
    const antes = sem.slice(0, m.index);
    if (RE_NEGADO.test(antes) || RE_AVISO_ANTES.test(antes)) continue;
    const noComeco = cortesia.test(antes.replace(/^\s+/, '')); // "na agenda coloca ..." (o "na agenda" apagado deixa só espaços antes do verbo)
    const novaOracao = /(?:[,.;:!?–—-]\s*|\b(?:e|entao|ai|depois|favor|pf|pfv|agora|ja|tambem|yui)\s+)$/.test(antes);
    const noFim = acabaNoLugar && !pergunta && m.index < ini && !/\b(?:ele|ela|voce|vc|tu|eu|quem|que|se|gente)\s+$/.test(antes);
    if (EH_INFINITIVO.test(m[0]) ? noComeco : noComeco || novaOracao || noFim) serve.push({ ini: m.index, fim: m.index + m[0].length, firme: noComeco || novaOracao });
  }
  return serve.filter((v) => v.ini < ini).at(-1) ?? serve.find((v) => v.ini >= fim) ?? null;
}

/** "adiciona dentista dia 15 às 14h no calendário", "dentista dia 15 às 14h, coloca na agenda", "na minha agenda, marca ...". */
function porLugar(original, n, agora) {
  const l = LUGAR.exec(n);
  if (!l) return null;
  const ini = l.index; const fim = ini + l[0].length;
  const v = acharVerbo(n.slice(0, ini) + ' '.repeat(fim - ini) + n.slice(fim), ini, fim);
  if (!v) return null;
  const antes = original.slice(0, Math.min(v.ini, ini));
  const meio = v.ini < ini ? original.slice(v.fim, ini) : original.slice(fim, v.ini);
  const depois = v.ini < ini ? original.slice(fim) : original.slice(v.fim);
  const rotulo = /^(?:(?:um|uma|o|a)\s+)?(?:novo\s+)?(?:evento|compromisso|agendamento|lembrete)$/i; // "cria um evento na agenda: ..."
  const pedido = [limpar(meio).replace(rotulo, ''), limpar(depois)].filter(Boolean).join(' ');
  const inteiro = [limparAntes(antes), pedido].filter(Boolean).join(' ');
  const itens = lerCorpo(pedido, agora) ?? (inteiro !== pedido ? lerCorpo(inteiro, agora) : null);
  if (itens?.semHorario || itens?.faltaDia) return itens;
  if (itens) return { itens };
  // sem dia nem hora: só pergunta se o pedido é claro ("bota o dentista na agenda")
  const titulo = tituloDoPedido(pedido);
  if (!l[1] || !v.firme || /\?\s*$/.test(original) || titulo.length < 3 || titulo.split(/\s+/).length > 12) return null;
  return { semHorario: true, titulo };
}

/** "agenda dentista dia 15 às 14h", "marca uma reunião amanhã às 10h", "cria evento ...": só com dia ou horário na própria frase. */
function porVerbo(original, n, agora) {
  if (RE_LEMBRETE.test(n)) return null;
  const corpo = (m) => original.slice(n.length - m[1].length);
  let m;
  if ((m = RE_EVENTO.exec(n)) || (m = RE_AGENDAR.exec(n))) {
    const c = limpar(corpo(m));
    if (RE_NAO_E_COMPROMISSO.test(normChars(c))) return null;
    const itens = lerCorpo(c, agora);
    return itens?.semHorario || itens?.faltaDia ? itens : itens ? { itens } : null;
  }
  if ((m = RE_MARCAR.exec(n))) { // "marca" sozinho é ambíguo: exige o dia E o horário
    const c = limpar(corpo(m));
    const w = parseWhen(c, agora);
    if (!w.ok || !w.hasDay || !w.hasTime || RE_NAO_E_COMPROMISSO.test(normChars(c))) return null;
    const itens = lerCorpo(c, agora);
    return Array.isArray(itens) ? { itens } : itens;
  }
  return null;
}

/** @returns {null | { itens: Array<{ text: string, at: Date, repeat: object|null, duracaoMin?: number }> } | { semHorario: true, titulo: string } | { faltaDia: object, titulo: string }} */
export function lerPedidoDeAgenda(texto, agora = new Date()) {
  const original = String(texto ?? '').normalize('NFC').split(/\r?\n/)[0].replace(/^\s*@?yui[\s,:;!-]+/i, '').trim();
  if (!original || original.length > MAX_FRASE) return null;
  const n = normChars(original);
  if (RE_LEITURA.test(n)) return null;
  return porLugar(original, n, agora) ?? porVerbo(original, n, agora);
}
