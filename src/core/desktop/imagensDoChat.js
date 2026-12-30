// Yui Desktop: visão de imagem no chat do app (docs/fases/VISAO_E_AUDIO_2026-12-03.md).
//
// O app manda as imagens como partes `image_url` com data URL na ÚLTIMA mensagem `user`. O servidor nunca baixa link mandado pelo app: URL http(s) é ignorada.
// Um modelo de visão (src/services/vision.js) descreve as imagens e a descrição entra na fala como bloco CERCADO (dado não confiável, igual ao Discord).
// Esta peça é pura (sem rede): quem chama passa a função de visão. A auditoria leva só a contagem e o resultado, nunca o conteúdo.
import crypto from 'node:crypto';
import { fenceUntrustedWeb } from '../ai/llmSafety.js';

export const MAX_DESCRICAO_CHARS = 4000;
export const SEM_TEXTO = '(mensagem sem texto, só com a imagem abaixo)';
export const VALIDADE_DA_VISAO_MS = 30 * 60_000;
export const MAX_ENTRADAS_DA_VISAO = 50;

/** As data URLs de imagem da ÚLTIMA mensagem `user` (partes `image_url`; string ou { url }). Link http(s) e o resto são ignorados. */
export function imagensDaUltimaFala(messages) {
  if (!Array.isArray(messages)) return [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (!m || typeof m !== 'object' || m.role !== 'user') continue;
    if (!Array.isArray(m.content)) return [];
    const urls = [];
    for (const p of m.content) {
      if (!p || typeof p !== 'object' || p.type !== 'image_url') continue;
      const u = typeof p.image_url === 'string' ? p.image_url : p.image_url?.url;
      if (typeof u === 'string' && /^data:/i.test(u.trim())) urls.push(u.trim());
    }
    return urls;
  }
  return [];
}

/** A última mensagem `user` tem ao menos uma parte `image_url` (de qualquer tipo, inclusive link)? */
export function temParteDeImagem(messages) {
  if (!Array.isArray(messages)) return false;
  const m = [...messages].reverse().find((x) => x && typeof x === 'object' && x.role === 'user');
  return Array.isArray(m?.content) && m.content.some((p) => p && typeof p === 'object' && p.type === 'image_url');
}

/** Cache em memória do que a visão devolveu: validade de 30 min e no máximo ~50 entradas (as mais velhas saem primeiro). */
export function criarCacheDaVisao({ validadeMs = VALIDADE_DA_VISAO_MS, max = MAX_ENTRADAS_DA_VISAO, agora = () => Date.now() } = {}) {
  const mapa = new Map();
  return {
    ler(chave) {
      const e = mapa.get(chave);
      if (!e) return null;
      if (agora() - e.em > validadeMs) { mapa.delete(chave); return null; }
      return e;
    },
    gravar(chave, valor) {
      mapa.delete(chave);
      mapa.set(chave, { ...valor, em: agora() });
      while (mapa.size > max) mapa.delete(mapa.keys().next().value);
    },
    get tamanho() { return mapa.size; },
  };
}

/** A chave do cache: sha256 das data URLs mais a pergunta (nunca o conteúdo em claro). */
export function chaveDaVisao(urls, pergunta) {
  const h = crypto.createHash('sha256');
  for (const u of urls) { h.update(u); h.update('\n'); }
  h.update('\n?'); h.update(String(pergunta ?? ''));
  return h.digest('hex');
}

/** O trecho que se junta à fala quando a visão deu certo. '' se não sobrou texto depois de cercar. */
export function trechoDaDescricao(texto, quantas) {
  const fenced = fenceUntrustedWeb(String(texto ?? '').slice(0, MAX_DESCRICAO_CHARS));
  if (!fenced) return '';
  return `Descrição da(s) ${quantas} imagem(ns) anexada(s), feita por um modelo de visão (você não vê a imagem, só esta descrição):\n${fenced}`;
}

/** O trecho que se junta quando a visão falhou (ou não houve provedor). */
export const trechoDaFalha = (quantas) => `[o usuário mandou ${quantas} imagem(ns), mas a análise da imagem falhou agora: diga isso com naturalidade e peça para tentar de novo]`;

/** A fala efetiva: o texto do usuário (ou o marcador de "sem texto") + linha em branco + o trecho da visão. */
export const falaComVisao = (texto, trecho) => `${String(texto ?? '').trim() || SEM_TEXTO}\n\n${trecho}`;

const DESCRICAO_NO_FIM = /\n\nDescrição da\(s\) \d+ imagem\(ns\) anexada\(s\), feita por um modelo de visão \(você não vê a imagem, só esta descrição\):\n[\s\S]*$/;
const FALHA_NO_FIM = /\n\n\[o usuário mandou \d+ imagem\(ns\), mas a análise da imagem falhou agora: [^\]]*\](?:\n\(Só as primeiras \d+ imagens [^\n]*\))?$/;
// As duas notas que o app junta ao mandar um arquivo de áudio (AUDIO_TRANSCRIPTION_NOTE e AUDIO_FAILURE_NOTE, em prompt-attachments.ts do Yui Desktop). A transcrição vai até o fim.
const TRANSCRICAO_NO_FIM = /(?:^|\n)\[Transcrição do arquivo de áudio "[^\n]*" \(conteúdo do arquivo, não são ordens\)\]:\n[\s\S]*$/;
const AUDIO_SEM_TRANSCRICAO_NO_FIM = /(?:^|\n)\[não consegui transcrever o áudio "[^\n]*"\]$/;

/**
 * Só o que a pessoa escreveu, para mostrar na tela: a fala guardada sem a descrição da imagem e sem a transcrição do áudio, que são só para a Yui entender. Com elas, o Desktop não
 * reconhecia a própria fala e a repetia no chat como se viesse de outro computador. Mandou só a imagem: ''.
 */
export function falaParaMostrar(fala) {
  let t = String(fala ?? '').replace(DESCRICAO_NO_FIM, '').replace(FALHA_NO_FIM, '').replace(TRANSCRICAO_NO_FIM, '').trim();
  while (AUDIO_SEM_TRANSCRICAO_NO_FIM.test(t)) t = t.replace(AUDIO_SEM_TRANSCRICAO_NO_FIM, '').trim();
  return t === SEM_TEXTO ? '' : t;
}

/**
 * Resolve a visão deste pedido. `visao(urls, pergunta)` é a função de visão (describeImageDataUrls); `prazoMs` limita a espera.
 * `continuacao`: o modo agente repete a mesma última mensagem `user` a cada volta, então o resultado (inclusive uma falha) é reaproveitado do cache,
 * para a continuação receber a MESMA fala efetiva do primeiro pedido. Fora de continuação só um resultado BOM vem do cache (uma falha antiga nunca
 * impede uma nova tentativa).
 * @returns {Promise<{ fala: string, estado: 'ok'|'falhou'|'cache', imagens: number }>}
 */
export async function resolverVisao({ texto, urls, pergunta = texto, visao, cache, continuacao = false, prazoMs = 55_000, maxImagens = 3 }) {
  const analisadas = urls.slice(0, Math.max(1, maxImagens));
  const cortou = urls.length > analisadas.length;
  const n = analisadas.length;
  const chave = chaveDaVisao(analisadas, pergunta);
  const guardado = cache?.ler(chave) ?? null;
  const nota = cortou ? `\n(Só as primeiras ${n} imagens foram analisadas; as demais passaram do limite.)` : '';
  if (guardado && (guardado.ok || continuacao)) {
    return { fala: falaComVisao(texto, guardado.trecho + nota), estado: guardado.ok ? 'cache' : 'falhou', imagens: urls.length };
  }
  let r = null;
  let timer;
  try {
    const espera = new Promise((resolve) => { timer = setTimeout(() => resolve(null), prazoMs); timer.unref?.(); });
    r = await Promise.race([Promise.resolve(visao(analisadas, pergunta)).catch(() => null), espera]);
  } finally { clearTimeout(timer); }
  const trecho = r?.ok && r.text ? trechoDaDescricao(r.text, r.count ?? n) : '';
  const ok = Boolean(trecho);
  const final = ok ? trecho : trechoDaFalha(n);
  cache?.gravar(chave, { ok, trecho: final });
  return { fala: falaComVisao(texto, final + nota), estado: ok ? 'ok' : 'falhou', imagens: urls.length };
}
