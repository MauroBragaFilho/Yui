// AUTOCONHECIMENTO: as palavras que os reconhecedores (pedido.js e perguntasDela.js) usam do mesmo jeito. Puro, sem imports.

/** Minúsculas, sem acento nem pontuação, um espaço só. */
export function normalizar(texto) {
  return String(texto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9+]+/g, ' ').trim();
}

/** As palavras de um texto com o plural tirado ("planilhas" -> "planilha", "apresentações" -> "apresentacao"), para comparar assunto com assunto. */
export const palavrasDe = (texto) => new Set(normalizar(texto).split(' ').filter((p) => p.length > 1).map((p) => p.replace(/oes$/, 'ao').replace(/ns$/, 'm').replace(/(?<=..)s$/, '')));
/** Os verbos que servem para qualquer assunto: não dizem de que capacidade ele fala. */
export const ACAO_COMUM = new Set('ver ve enxergar olhar ler le mandar manda enviar fazer faz usar mexer controlar acessar abrir ligar liga desligar sozinha minha meu eu me mim uma um com por para pra que de do da no na em os as ou'.split(' '));

export const VOCE = '(?:voce|vc|ce|tu)';
export const SEU = '(?:seu|seus|sua|suas|teu|teus|tua|tuas)';
// o que pode vir depois da pergunta sem mudar o assunto dela
export const FIM = '(?: (?:hein|heim|ne|mano|cara|entao|vei|viu|k{2,}|(?:rs)+|(?:ha){2,}|por favor|pfv|desde o (?:comeco|inicio)|ai|agora|hoje|yui|mesma|mesmo|exatamente|por dentro|de verdade|afinal|ultimamente|recentemente|essa semana|esta semana|esse mes|este mes|nos ultimos dias|desde ontem|ontem|ate agora|no geral|em geral|atualmente|ainda|e me (?:diz|fala|conta|explica|mostra)\\b.*))*$';
