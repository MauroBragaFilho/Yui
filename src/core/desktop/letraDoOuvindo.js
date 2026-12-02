// Yui Desktop: a LETRA da música que está tocando (pedido do Braga, 02/12/2026). O código comum (o verso que bateu, os blocos cercados, a espera de ~2 s
// pelo LRCLIB, as regras de não descrever o som e de citar no máximo ~2 linhas) está em src/core/letras/contexto.js, o mesmo do Discord. Aqui só a porta
// do Desktop: a música vem do cabeçalho X-Yui-Ouvindo (só tipo "musica").
//  1. No chat (os dois caminhos: o simples e o modo agente): letraParaOChat.
//  2. No comentário solto (POST /v1/desktop/midia/comentario): letraParaOComentario (um trecho, para comentar o TEMA, nunca o som).
import {
  buscaDaMusica as buscaComum, letraDaMusicaTocando, trechoDaLetra, falaSobreAMusica, pareceCantado, acharVerso,
  PRAZO_DA_LETRA_MS, LETRA_NO_CONTEXTO_MAX, LETRA_NO_COMENTARIO_MAX,
} from '../letras/contexto.js';
import { descricaoDoOuvindo } from './midia.js';

export { falaSobreAMusica, pareceCantado, acharVerso, PRAZO_DA_LETRA_MS, LETRA_NO_CONTEXTO_MAX, LETRA_NO_COMENTARIO_MAX };

/** O que está tocando no Desktop -> a música para o LRCLIB (só música; vídeo e "outro" não têm letra). */
function musicaDoOuvindo(o) {
  return o && o.tipo === 'musica' && o.titulo ? { titulo: o.titulo, artista: o.artista ?? '', descricao: descricaoDoOuvindo(o) } : null;
}

/** "Artista - Título" para o LRCLIB (sem "(New Version)" e afins), ou null se não é música. */
export function buscaDaMusica(o) {
  const m = musicaDoOuvindo(o);
  return m ? buscaComum(m) : null;
}

/** O bloco da letra para o turno do chat do Desktop ('' = nada a acrescentar). Nunca lança. */
export function letraParaOChat({ ouvindo, fala, env = process.env } = {}, deps = {}) {
  return letraDaMusicaTocando({ musica: musicaDoOuvindo(ouvindo), fala, env }, deps);
}

/** O trecho da letra para o comentário solto: { trecho }, { instrumental: true } ou null. Nunca lança. */
export function letraParaOComentario(o, { cliente = null, prazoMs = PRAZO_DA_LETRA_MS, env = process.env } = {}) {
  return trechoDaLetra(musicaDoOuvindo(o), { cliente, prazoMs, env });
}
