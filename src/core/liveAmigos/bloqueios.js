// AS LIVES ONDE A YUI NÃO VOLTA SOZINHA (perdeu a marca de moderadora, prazo vencido, limite de 4 h, o dono mandou sair, canal sem valer).
// Antes isto morava só na memória do verificador: um reinício do processo "esquecia" o bloqueio e o avisador, reemitindo `live_started`, reabria a live. Agora vai também para o disco, no estilo
// de `youtube-live-saidas.json` (src/core/live/servico.js): <DATABASE_DIR>/live-amigos-bloqueios.json.
//  - SÓ { codigo, videoId, motivo, em }: o código do canal no registro, o ID público do vídeo, uma palavra de motivo e o instante. NENHUM texto do chat, nome, ID do autor ou ID do canal;
//  - cada bloqueio vale 48 h (depois a live já acabou há muito tempo) e a lista guarda no máximo 50 itens (os mais novos);
//  - FALHA FECHADA: arquivo existente mas ilegível (JSON quebrado, formato estranho) = TUDO bloqueado. Na dúvida a Yui não entra sozinha. Para voltar ao normal: apagar o arquivo (ou corrigi-lo).
//    Um arquivo ilegível nunca é sobrescrito por aqui (não "se cura" sozinho: quem decide é o dono);
//  - a memória continua valendo mesmo se a gravação falhar (disco cheio, sem permissão): o bloqueio da sessão atual não depende do disco.
import fs from 'node:fs';
import path from 'node:path';

export const NOME_BLOQUEIOS = 'live-amigos-bloqueios.json';
export const BLOQUEIO_VALE_MS = 48 * 3_600_000;
export const BLOQUEIOS_MAX = 50;
const RE_VIDEO_ID = /^[A-Za-z0-9_-]{6,32}$/;
const RE_CODIGO = /^[A-Za-z0-9_-]{1,40}$/;

export const arquivoDosBloqueios = (env = process.env) => path.join(env?.DATABASE_DIR || path.join(process.cwd(), 'database'), NOME_BLOQUEIOS);

/** @param {{ env?: object, agora?: () => number, logger?: object }} o */
export function criarBloqueios({ env = process.env, agora = Date.now, logger = console } = {}) {
  const arquivo = arquivoDosBloqueios(env);
  const memoria = new Map(); // `${codigo}|${videoId}` -> { codigo, videoId, motivo, em }
  const chave = (codigo, videoId) => `${codigo}|${videoId}`;
  const valido = (x) => x && RE_CODIGO.test(String(x.codigo)) && RE_VIDEO_ID.test(String(x.videoId)) && Number.isFinite(x.em) && agora() - x.em < BLOQUEIO_VALE_MS;

  /** { ok, itens }: arquivo ausente = lista vazia; ilegível = ok:false (falha fechada). */
  function ler() {
    let texto;
    try { texto = fs.readFileSync(arquivo, 'utf8'); } catch (e) { return e?.code === 'ENOENT' ? { ok: true, itens: [] } : { ok: false, itens: [] }; }
    try {
      const d = JSON.parse(texto);
      if (!Array.isArray(d?.itens)) return { ok: false, itens: [] };
      return { ok: true, itens: d.itens.filter(valido).map((x) => ({ codigo: String(x.codigo), videoId: String(x.videoId), motivo: String(x.motivo ?? '').slice(0, 40), em: x.em })) };
    } catch { return { ok: false, itens: [] }; }
  }
  function gravar(itens) {
    try {
      fs.mkdirSync(path.dirname(arquivo), { recursive: true });
      const tmp = `${arquivo}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ itens }));
      fs.renameSync(tmp, arquivo);
    } catch { logger.warn?.('[LiveAmigos] não consegui guardar o bloqueio da live (vale só até reiniciar).'); }
  }

  return {
    arquivo,
    /** Bloqueia a live. Nunca lança. */
    bloquear(codigo, videoId, motivo = '') {
      if (!RE_CODIGO.test(String(codigo ?? '')) || !RE_VIDEO_ID.test(String(videoId ?? ''))) return;
      const item = { codigo: String(codigo), videoId: String(videoId), motivo: String(motivo ?? '').slice(0, 40), em: agora() };
      memoria.set(chave(item.codigo, item.videoId), item);
      if (memoria.size > BLOQUEIOS_MAX) memoria.delete(memoria.keys().next().value);
      const lido = ler();
      if (!lido.ok) return; // ilegível: continua tudo bloqueado e o arquivo não é sobrescrito
      gravar([...lido.itens.filter((x) => !(x.codigo === item.codigo && x.videoId === item.videoId)), item].slice(-BLOQUEIOS_MAX));
    },
    /** A Yui NÃO deve entrar nesta live? (memória, disco, ou arquivo ilegível = sim para tudo). */
    bloqueada(codigo, videoId) {
      if (memoria.has(chave(codigo, videoId))) return true;
      const lido = ler();
      return !lido.ok || lido.itens.some((x) => x.codigo === codigo && x.videoId === videoId);
    },
    /** A live acabou: o bloqueio dela não precisa mais existir. */
    liberar(codigo, videoId) {
      memoria.delete(chave(codigo, videoId));
      const lido = ler();
      if (!lido.ok || !lido.itens.some((x) => x.codigo === codigo && x.videoId === videoId)) return;
      gravar(lido.itens.filter((x) => !(x.codigo === codigo && x.videoId === videoId)));
    },
    /** Só o código e quantas lives (sem IDs). */
    resumo() {
      const lido = ler();
      const porCodigo = new Map();
      for (const x of [...lido.itens, ...memoria.values()]) { const s = porCodigo.get(x.codigo) ?? new Set(); s.add(x.videoId); porCodigo.set(x.codigo, s); }
      return [...porCodigo.entries()].map(([codigo, v]) => ({ codigo, lives: v.size }));
    },
  };
}
