// Os três comandos do dono por conversa (DM do Discord e chat do app). PURO. Frases explícitas e a mensagem INTEIRA: um comentário que só cita a live não é comando.
//   "entra na live <link>" (opcional: "por 8 horas")   "sai da live"   "como está a live"
const NOME = String.raw`^\s*(?:(?:oi\s+)?yui\s*[,:!]?\s*)?`;
// Cortesias no fim não mudam o comando (a parada de emergência não pode cair na conversa com a IA).
const FIM = String.raw`(?:[\s,]+(?:agora|já|ja|por\s+favor|por\s+gentileza|pfv|pf|yui))*\s*[.!?]*\s*$`;
const ENTRAR_RE = new RegExp(String.raw`${NOME}(?:entra|entre|entrar)\s+(?:na|nesta|nessa)\s+live\s*:?\s*<?((?:https?:\/\/|(?:(?:www|m)\.)?(?:youtube\.com|youtu\.be)\/)[^\s<>]+?)>?(?:\s+(?:por|de)\s+(\d{1,2})\s*(?:h|hs|horas?))?${FIM}`, 'i');
const SAIR_RE = new RegExp(String.raw`${NOME}(?:sai|saia|sair)\s+da\s+live${FIM}`, 'i');
const STATUS_RE = new RegExp(String.raw`${NOME}como\s+(?:está|esta|tá|ta)\s+a\s+live${FIM}`, 'i');

// "Fala no chat da live": o dono pede para a Yui dizer algo no chat da live onde ela está. A Yui escreve com as palavras DELA, seguindo a ideia (não repete o texto do dono).
//   "lança um desafio no chat da live, algo de warzone"   "fala pro chat que a live vai acabar em 10 minutos"   "avisa o chat que eu volto já"   "pergunta pro chat qual mapa preferem"
// Só vale começando por um verbo de fala (a mensagem inteira): comentário que apenas cita a live ou o chat não é comando.
const VERBOS = String.raw`(?:lan[cç]a|lance|lan[cç]ar|solta|solte|soltar|prop[oõ]e|proponha|propor|manda|mande|mandar|envia|envie|enviar|fala|fale|falar|diz|diga|dizer|avisa|avise|avisar|pergunta|pergunte|perguntar|anuncia|anuncie|anunciar|posta|poste|postar|escreve|escreva|escrever|comenta|comente|comentar)`;
const POLIDO = String.raw`(?:(?:voc[eê]|vc|tu)\s+(?:pode|poderia|consegue|conseguiria)\s+|(?:pode|poderia|consegue)\s+|(?:quero|queria|preciso)\s+que\s+(?:voc[eê]|vc)\s+|(?:vai|vamos)\s+)`;
const FALAR_INICIO_RE = new RegExp(String.raw`^\s*(?:(?:oi\s+)?yui\s*[,:!]?\s*)?(?:(?:por\s+favor|pf|pfv)[\s,]+)?(${POLIDO})?(${VERBOS})\b\s*`, 'i');
const DESTINO_RE = /(?:\b(?:no|pro|pra|para\s+o|para\s+a|ao|[àa])\s+chat(?:\s+(?:da|de|dessa|desta|do)\s+(?:live|stream|transmiss[aã]o))?|\bo\s+chat(?:\s+(?:da|de)\s+live)?|\b(?:na|pra|para\s+a)\s+live\b|\b(?:a|pra|para\s+a)\s+galera(?:\s+(?:da|do)\s+(?:live|chat))?)/i;
const LEITURA_RE = /^(?:o\s+que|quem|como|quantos?|quais?\s+(?:[eé]|foi|s[aã]o)|por\s*que)\b/i;
const semAcento = (t) => t.replace(/[À-ſ]/g, (c) => c.normalize('NFD')[0]);
const limparIdeia = (t) => t.replace(/^[\s,:;.\-–—]+/, '').replace(/^(?:que|assim|dizendo|isso)\b[\s,:]*/i, '').replace(/[\s,:;\-–—]+$/, '').trim();

/** Reconhece o pedido de falar no chat. @returns {{ tipo: 'falar', ideia: string } | null} */
export function pedidoDeFalarNoChat(texto) {
  const t = String(texto ?? '').trim();
  if (!t || t.length > 400 || /[\r\n]/.test(t)) return null;
  const a = semAcento(t);
  const ini = FALAR_INICIO_RE.exec(a);
  if (!ini) return null;
  const resto = t.slice(ini[0].length);
  const restoA = a.slice(ini[0].length);
  const d = DESTINO_RE.exec(restoA);
  if (!d || d.index > 70) return null;
  const antes = resto.slice(0, d.index).trim();
  const depois = limparIdeia(resto.slice(d.index + d[0].length).replace(/^\s*(?:(?:da|de)\s+live\b|do\s+chat\b)/i, ''));
  const verbo = ini[2].toLowerCase();
  const soGalera = /galera/i.test(d[0]) && !/live|chat/i.test(d[0]);
  if (soGalera && !/\b(?:live|chat|stream)\b/i.test(a)) return null; // "avisa a galera..." sem falar de live: pode ser outra coisa
  if (/\?\s*$/.test(t) && !ini[1] && !/^pergunt/.test(verbo)) return null; // "fala, o que tem no chat?" é pergunta ao dono, não pedido
  if (LEITURA_RE.test(antes) && /^no\s+chat/i.test(d[0])) return null;
  const antesL = limparIdeia(antes);
  const ideia = antesL && depois ? `${antesL}: ${depois}` : (depois || antesL);
  if (ideia.replace(/[^\p{L}\p{N}]/gu, '').length < 3) return null;
  return { tipo: 'falar', ideia: ideia.slice(0, 300) };
}

/** @returns {{ tipo: 'entrar', link: string, horas?: number } | { tipo: 'sair' } | { tipo: 'status' } | { tipo: 'falar', ideia: string } | null} */
export function pedidoDeLive(texto) {
  const t = String(texto ?? '').trim();
  if (!t || t.length > 400 || /[\r\n]/.test(t)) return null;
  const entrar = ENTRAR_RE.exec(t);
  if (entrar) {
    const horas = Number(entrar[2] ?? 0);
    return { tipo: 'entrar', link: /^https?:/i.test(entrar[1]) ? entrar[1] : `https://${entrar[1]}`, ...(horas > 0 ? { horas } : {}) };
  }
  if (SAIR_RE.test(t)) return { tipo: 'sair' };
  if (STATUS_RE.test(t)) return { tipo: 'status' };
  return pedidoDeFalarNoChat(t);
}
