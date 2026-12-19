// Lembranças curtas do dono sempre na conversa (YUI_LEMBRANCAS_SEMPRE, padrão desligado).
//
// Sem a chave, uma lembrança só entra no pedido quando a fala repete uma palavra dela: "o que eu gosto de comer?" não acha "adoro pizza". Com a chave, as
// lembranças curtas do dono (poucas e pequenas) vão em toda conversa privada dele, e a busca por palavra continua valendo para o resto: os projetos, as decisões
// e os textos longos.
//
// O custo é de privacidade: esses textos passam a ir em cada pedido à IA da nuvem. Por isso só o DONO, na memória pessoal e numa conversa 1:1 (`podeAprender`), e o que
// é sensível (saúde, dinheiro, documento) fica de fora: continua entrando só quando a fala tem a palavra, como sempre.
//
// Só funções puras (sem banco, sem rede): quem lê a lista é o buildMemoryBlock (core/discordAdapter.js).
import { ehCredencial, ehSensivel } from './v2/politica.js';

export const MAX_CURTAS = 15;
// Medido na memória do dono em 18/12/2026 (só os tamanhos): as 13 que não são projeto nem decisão têm de 43 a 351 caracteres e somam uns 2800.
export const MAX_CHARS_POR_LEMBRANCA = 400;
export const MAX_CHARS_DAS_CURTAS = 3000;

/** Lida a cada uso. Só `ativo` liga. */
export function lembrancasSempreLigadas(env = process.env) {
  return String(env?.YUI_LEMBRANCAS_SEMPRE ?? '').trim().toLowerCase() === 'ativo';
}

/** Os que têm caminho próprio: projeto e decisão (busca por palavra e YUI_CONTINUIDADE) e as regras do dono (bloco de regras do YUI_APRENDIZADO). */
const TIPOS_FORA = new Set(['project', 'decision']);
/** Na memória v2, o que a Yui só supôs (e ninguém confirmou) e o que está em disputa ou no histórico não é fato para repetir em toda conversa. */
const CLASSES_FORA = new Set(['hipotese', 'inferencia']);
const ESTADOS_FORA = new Set(['arquivado', 'contestado']);

export function ehLembrancaCurta(m) {
  const texto = String(m?.content ?? '').trim();
  if (!texto || texto.length > MAX_CHARS_POR_LEMBRANCA) return false;
  if (TIPOS_FORA.has(m.type) || m.tipo_v2 === 'procedure' || CLASSES_FORA.has(m.classe) || ESTADOS_FORA.has(m.estado)) return false;
  return m.sensibilidade !== 'sensivel' && !ehSensivel(texto) && !ehCredencial(texto);
}

/** As curtas que cabem no teto: as mais importantes primeiro e, entre iguais, as mais recentes. */
export function escolherCurtas(todas) {
  const ordem = (Array.isArray(todas) ? todas : []).filter(ehLembrancaCurta)
    .sort((a, b) => (b.importance ?? 0) - (a.importance ?? 0) || (b.updated_at ?? 0) - (a.updated_at ?? 0) || b.id - a.id);
  const escolhidas = [];
  let chars = 0;
  for (const m of ordem) {
    if (escolhidas.length >= MAX_CURTAS) break;
    const n = String(m.content).trim().length;
    if (chars + n > MAX_CHARS_DAS_CURTAS) continue; // uma que não cabe não tira a vez das menores
    escolhidas.push(m);
    chars += n;
  }
  return escolhidas;
}

/** Junta as curtas ao que a busca por palavra achou, sem repetir (o que a busca achou vem primeiro: é o que tem a ver com a fala). */
export function juntarCurtas(achadas, todas) {
  const vistos = new Set(achadas.map((m) => m.id));
  return [...achadas, ...escolherCurtas(todas).filter((m) => !vistos.has(m.id))];
}
