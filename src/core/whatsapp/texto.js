/**
 * Texto do WhatsApp: limpeza do que sai e do que vem de fora, rótulo do contato e a prévia. Regras puras, sem rede e sem IA.
 */
import { ehRespostaDoWhatsApp } from '../marcasDoHistorico.js';

export const MAX_TEXTO = 1500;
const MAX_NOME = 60;

// controles (menos \n e \t), direção do texto (bidi) e invisíveis: esconderiam na prévia o que vai de verdade. ZWJ e VS16 ficam (emoji).
const INVISIVEIS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200B\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g;

export function limparTexto(t) {
  return String(t ?? '')
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(INVISIVEIS, '')
    .split('\n')
    .map((l) => l.trimEnd())
    .join('\n')
    .trim();
}

/** Nome vindo de fora: uma linha só, sem marcação do Discord e sem nada invisível. */
export function limparNome(t) {
  const limpo = String(t ?? '')
    .normalize('NFC')
    .replace(/[\t\n\r\u2028\u2029]+/g, ' ')
    .replace(INVISIVEIS, '')
    .replace(/[\u00AD\u061C\u180E\u2061-\u2064\u206A-\u206F]/g, '')
    .replace(/[*_~`|>#[\]()<@]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(limpo).slice(0, MAX_NOME).join('').trim() || 'sem nome';
}

export function finalDoNumero(numero) {
  const d = String(numero ?? '').replace(/\D/g, '');
  return d.length >= 8 ? d.slice(-4) : null;
}

export function rotuloDoContato(c) {
  // o nome do grupo é de quem o criou: não vira link, nem passa por aviso de progresso na DM (que não sairia)
  const nome = limparNome(c?.nome || c?.nomePublico).replace(/(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S+/gi, '[link]').replace(/Processando\.\.\./g, 'Processando…');
  if (c?.grupo) {
    const n = Number(c.participantes);
    return `grupo ${nome}${Number.isInteger(n) && n > 0 ? ` (${n} ${n === 1 ? 'pessoa' : 'pessoas'})` : ''}`;
  }
  const fim = finalDoNumero(c?.numero);
  return `${nome} (${fim ? `final ${fim}` : 'número não visível'})`;
}

export function validarTexto(t) {
  const texto = limparTexto(t);
  if (!texto) return { ok: false, motivo: 'vazio' };
  // cada @everyone ou @here ganha um caractere invisível ao ser mostrado no Discord
  if (texto.length + (texto.match(/@(?:everyone|here)/g)?.length ?? 0) > MAX_TEXTO) return { ok: false, motivo: 'grande' };
  if (texto.includes('```')) return { ok: false, motivo: 'crases' }; // fecharia o bloco da prévia: não dá para mostrar igual
  if (texto.includes('Processando...')) return { ok: false, motivo: 'processando' }; // na DM, uma mensagem com isso é tida como aviso de progresso e não sai
  return { ok: true, texto };
}

/** O corpo da prévia, sem a marca. O texto dentro do bloco é exatamente o que será enviado. */
export function montarPrevia({ contato, texto, id, minutos, cabeca = null }) {
  return [
    ...(cabeca ? [cabeca] : []),
    'Vou enviar no WhatsApp:',
    `**Para:** ${rotuloDoContato(contato)}`,
    '**Texto:**',
    '```',
    texto,
    '```',
    `Responda **sim** para enviar ou **não** para cancelar. Prévia ${id}, vale ${minutos} minutos e só para a sua próxima mensagem.`,
  ].join('\n');
}

export const PREVIA_RE = /Prévia ([A-Z0-9]{4}), vale \d+ minutos/;

/** O id da prévia numa mensagem da Yui. Só vale o que vem DEPOIS do bloco: um texto a enviar que imite a frase não engana. */
export function idDaPreviaNoTexto(conteudo) {
  const t = String(conteudo ?? '');
  if (!ehRespostaDoWhatsApp(t)) return null;
  const fecho = t.lastIndexOf('```');
  if (fecho < 0) return null;
  const achados = [...t.slice(fecho + 3).matchAll(new RegExp(PREVIA_RE, 'g'))];
  return achados.length ? achados[achados.length - 1][1] : null;
}
