// OS CANAIS INTERNOS do avisador de YouTube (docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA3.md §2.1 e D2, passo E3.2): os canais dos amigos com vínculo ativo e aceite vigente, que o avisador também checa
// para descobrir a live deles, SEM aviso em servidor nenhum. SÓ EM MEMÓRIA DO PROCESSO onde o avisador roda (o bot, ou o processo único): NUNCA no social-youtube.db (ele entra no backup e
// guardaria o canal do amigo nas 30 versões). Some ao reiniciar; o cérebro manda a lista de novo (liveamigos.canais) quando a conexão volta. Só o `canalId` circula: nunca o ID do Discord nem o código.
export const RE_CANAL_ID = /^UC[\w-]{22}$/;
export const MAX_CANAIS_INTERNOS = 20;

let lista = [];

/** Troca a lista inteira. Só entram IDs de canal bem formados, sem repetir, no máximo 20. @returns {number} quantos ficaram */
export function definirCanaisInternos(novos) {
  const limpa = [];
  for (const c of Array.isArray(novos) ? novos : []) {
    if (typeof c === 'string' && RE_CANAL_ID.test(c) && !limpa.includes(c)) limpa.push(c);
    if (limpa.length >= MAX_CANAIS_INTERNOS) break;
  }
  lista = limpa;
  return lista.length;
}

/** Cópia da lista atual. */
export const canaisInternos = () => [...lista];

/** A playlist de uploads de um canal, pela convenção do YouTube (UC... vira UU...). Null se o ID não for de canal. */
export const uploadsDoCanal = (canalId) => (typeof canalId === 'string' && RE_CANAL_ID.test(canalId) ? `UU${canalId.slice(2)}` : null);
