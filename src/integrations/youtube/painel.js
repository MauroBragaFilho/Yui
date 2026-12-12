// O canal do YouTube do dono para a TELA do Yui Desktop (GET /v1/admin/canal, só o dono, só leitura): os mesmos números da DM, em dados (a tela desenha).
// Título, nome e comentário são escritos por outras pessoas: saem limpos (uma linha, sem marcas) e a tela só os mostra como texto.
import { limparTexto } from '../google/dados.js';
import { linkDoComentario, mediana } from './texto.js';
import { semResposta } from './canal.js';

const ANO_MS = 365 * 24 * 3_600_000;
const MAX_VIDEOS = 300;
const MAX_COMENTARIOS = 50;

const resumir = (c) => (c ? { desde: c.desde, views: c.views, inscritos: c.inscritos } : null);

/** @param {object} dados a leitura (canal.js)  @param {{ doDia?: object|null, daSemana?: object|null, fotos?: object[] }} [o] */
export function vistaDoCanal(dados, { doDia = null, daSemana = null, fotos = [] } = {}) {
  const videos = [...dados.videos].sort((a, b) => b.publicado.localeCompare(a.publicado));
  const titulos = new Map(videos.map((v) => [v.id, v.titulo]));
  return {
    em: dados.em,
    canal: { ...dados.canal, titulo: limparTexto(dados.canal.titulo, 80) },
    dia: resumir(doDia), semana: resumir(daSemana),
    // os pontos do gráfico: as leituras guardadas (até 30 dias)
    serie: fotos.map((f) => ({ em: f.em, views: f.views, inscritos: f.inscritos })),
    videos: videos.slice(0, MAX_VIDEOS).map((v) => ({
      id: v.id, titulo: limparTexto(v.titulo, 120), tipo: v.tipo, publicado: v.publicado, duracaoS: v.duracaoS, views: v.views, curtidas: v.curtidas, comentarios: v.comentarios,
      dia: doDia ? doDia.videos[v.id] ?? 0 : null, semana: daSemana ? daSemana.videos[v.id] ?? 0 : null,
    })),
    formatos: ['curto', 'video', 'live'].map((tipo) => ({ tipo, views: videos.filter((v) => v.tipo === tipo && dados.em - Date.parse(v.publicado) <= ANO_MS).map((v) => v.views) }))
      .filter((f) => f.views.length).map((f) => ({ tipo: f.tipo, quantos: f.views.length, mediana: mediana(f.views), melhor: Math.max(...f.views) })),
    comentarios: dados.conversas === null ? null : semResposta(dados).slice(0, MAX_COMENTARIOS).map((c) => ({
      id: c.id, autor: limparTexto(c.autor, 60), texto: limparTexto(c.texto, 500), em: c.em, video: limparTexto(titulos.get(c.videoId) ?? '', 120), link: c.videoId ? linkDoComentario(c) : null,
    })),
    semResposta: dados.conversas === null ? null : semResposta(dados).length,
  };
}
