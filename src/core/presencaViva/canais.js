// A LISTA DE CANAIS DO STATUS (src/data/presencaCanais.json, fora do git): os canais do YouTube e da Twitch que o dono pediu pelo chat para a Yui ficar de olho e
// avisar no status do Discord ("Fulano tá em live, vem assistir junto"). Só dados públicos: plataforma, identificador do canal e o rótulo (o nome que aparece no status).
// ÚNICO ESCRITOR: o processo que atende o chat do dono (o bot no processo único; o cérebro, quando separado). O bot só LÊ (recarrega quando o arquivo muda).
// O estado do motor (ids vistos, frases, contador) é outro arquivo, escrito só pelo bot (database/presenca-viva-estado.json). Nada aqui nasce com a chave desligada:
// quem chama confere a chave antes (frases.js e motor.js).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gravarJsonSeguro, lerJsonComCopia } from '../../utils/jsonSeguro.js';
import { rotuloValido } from './texto.js';

export const LIMITE_DE_CANAIS = 30;
export const RE_CANAL_YOUTUBE = /^UC[\w-]{22}$/;
export const RE_LOGIN_TWITCH = /^[a-z0-9_]{4,25}$/;
export const PLATAFORMAS = Object.freeze(['youtube', 'twitch']);

const aqui = path.dirname(fileURLToPath(import.meta.url));
export const ARQUIVO_PADRAO_DOS_CANAIS = path.join(aqui, '../../data/presencaCanais.json');

/** Normaliza uma entrada (descarta o que não presta). */
function entradaValida(e) {
  if (!e || typeof e !== 'object' || !PLATAFORMAS.includes(e.plataforma)) return null;
  const id = e.plataforma === 'twitch' ? String(e.id ?? '').toLowerCase() : String(e.id ?? '');
  if (e.plataforma === 'youtube' ? !RE_CANAL_YOUTUBE.test(id) : !RE_LOGIN_TWITCH.test(id)) return null;
  const rotulo = rotuloValido(e.rotulo);
  if (!rotulo) return null;
  return { plataforma: e.plataforma, id, rotulo, em: Number.isFinite(e.em) ? e.em : 0 };
}

/**
 * @param {{ arquivo?: string, agora?: () => number }} [o]
 */
export function criarListaDeCanais({ arquivo = ARQUIVO_PADRAO_DOS_CANAIS, agora = Date.now } = {}) {
  let cache = null;
  let cacheMtime = -1;

  function ler() {
    let mtime = -1;
    try { mtime = fs.statSync(arquivo).mtimeMs; } catch { /* sem arquivo: lista vazia */ }
    if (cache && mtime === cacheMtime) return cache;
    const dados = mtime < 0 ? { canais: [] } : lerJsonComCopia(arquivo, () => ({ canais: [] }), { log: () => {}, rotulo: 'presencaCanais.json' });
    const canais = (Array.isArray(dados?.canais) ? dados.canais : []).map(entradaValida).filter(Boolean).slice(0, LIMITE_DE_CANAIS);
    cache = canais;
    cacheMtime = mtime;
    return cache;
  }

  function gravar(canais) {
    gravarJsonSeguro(arquivo, { versao: 1, canais });
    cache = null; // relê do disco na próxima
  }

  return {
    arquivo,
    listar: () => ler().map((c) => ({ ...c })),
    /** Adiciona ou atualiza o rótulo. @returns {{ ok: true, atualizado: boolean } | { ok: false, motivo: 'lista-cheia'|'invalido' }} */
    adicionar({ plataforma, id, rotulo }) {
      const nova = entradaValida({ plataforma, id, rotulo, em: agora() });
      if (!nova) return { ok: false, motivo: 'invalido' };
      const atual = ler();
      const i = atual.findIndex((c) => c.plataforma === nova.plataforma && c.id === nova.id);
      if (i >= 0) { const c = [...atual]; c[i] = { ...c[i], rotulo: nova.rotulo }; gravar(c); return { ok: true, atualizado: true }; }
      if (atual.length >= LIMITE_DE_CANAIS) return { ok: false, motivo: 'lista-cheia' };
      gravar([...atual, nova]);
      return { ok: true, atualizado: false };
    },
    /** Tira pelo rótulo (sem diferenciar maiúsculas e acentos) ou pelo id. @returns {{ removidos: object[] }} */
    remover(alvo) {
      const chave = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
      const k = chave(alvo);
      if (!k) return { removidos: [] };
      const atual = ler();
      let removidos = atual.filter((c) => chave(c.rotulo) === k || c.id.toLowerCase() === k);
      if (!removidos.length) { const parecidos = atual.filter((c) => chave(c.rotulo).includes(k)); if (parecidos.length === 1) removidos = parecidos; }
      if (removidos.length) gravar(atual.filter((c) => !removidos.includes(c)));
      return { removidos };
    },
  };
}
