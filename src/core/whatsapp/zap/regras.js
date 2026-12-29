/**
 * O que entra na guarda (puro): a ligação traduz os eventos da biblioteca para eventos neutros e aqui se decide o que vale.
 * Monta tudo campo a campo, nunca espalhando o evento: texto citado, link e chave de mídia não têm por onde entrar.
 */

export const RETENCAO_MS = 7 * 24 * 60 * 60_000;
export const MAX_TEXTO_GUARDADO = 4000;
export const MIDIAS = ['foto', 'video', 'audio', 'documento', 'figurinha', 'localizacao', 'contato', 'enquete', 'outra'];
const MAX_NOME = 100;

// status, canal, lista de transmissão e o resto ficam de fora por não casarem
const CONVERSA_RE = /^[0-9A-Za-z._:-]{1,80}@(s\.whatsapp\.net|lid|g\.us)$/;
const MENSAGEM_RE = /^[\x21-\x7e]{1,128}$/;

/** O endereço sem o número do aparelho (`numero:3@...`): a mesma pessoa em outro celular é a mesma autora, senão não conseguiria apagar o que escreveu. */
export const idDeConversa = (id) => (typeof id === 'string' && CONVERSA_RE.test(id) ? id.replace(/:\d+(?=@)/, '') : null);
export const idDeMensagem = (id) => (typeof id === 'string' && MENSAGEM_RE.test(id) ? id : null);

/** Corta sem deixar meio par substituto no fim. */
export function cortar(texto, max) {
  if (texto.length <= max) return texto;
  const ultimo = texto.charCodeAt(max - 1);
  return texto.slice(0, ultimo >= 0xd800 && ultimo <= 0xdbff ? max - 1 : max);
}

const nomeOuNulo = (n) => (typeof n === 'string' && n ? cortar(n, MAX_NOME) : null);

export function prepararMensagem(ev, agora) {
  if (!ev || ev.unicaVez) return null; // visualização única: nem a marca de que existiu
  const conversa = idDeConversa(ev.conversa);
  const id = idDeMensagem(ev.id);
  if (!conversa || !id) return null;
  const inteiro = typeof ev.texto === 'string' ? ev.texto : '';
  const midia = ev.midia ? (MIDIAS.includes(ev.midia) ? ev.midia : 'outra') : null;
  if (!inteiro && !midia) return null;
  if (!Number.isFinite(ev.quando) || ev.quando <= 0) return null;
  const quando = Math.min(ev.quando, agora); // no futuro nunca venceria
  const some = Number.isFinite(ev.somePorSegundos) && ev.somePorSegundos > 0 ? ev.somePorSegundos * 1000 : Infinity;
  const vence = Math.floor(quando + Math.min(RETENCAO_MS, some));
  if (vence <= agora) return null;
  const minha = ev.minha === true || ev.autor?.id === 'eu';
  // sem saber quem escreveu num grupo, o autor não conseguiria apagar depois: não guarda
  const autor = minha ? 'eu' : idDeConversa(ev.autor?.id) ?? (conversa.endsWith('@g.us') ? null : conversa);
  if (!autor) return null;
  const texto = cortar(inteiro, MAX_TEXTO_GUARDADO);
  return {
    conversa, id, autor, autorNome: nomeOuNulo(ev.autor?.nome), minha,
    quando: Math.floor(quando), vence, texto, midia, cortado: texto.length < inteiro.length,
  };
}

/** Só os campos que vieram: `undefined` não mexe no que já existe, `null` limpa. */
export function prepararContato(c) {
  const id = idDeConversa(c?.id);
  if (!id) return null;
  const saida = { id };
  for (const campo of ['nome', 'nomePublico']) {
    if (c[campo] === null || typeof c[campo] === 'string') saida[campo] = nomeOuNulo(c[campo]);
  }
  if (c.numero === null || typeof c.numero === 'string') saida.numero = String(c.numero ?? '').replace(/\D/g, '').slice(0, 20) || null;
  if (c.lid === null) saida.lid = null;
  else if (idDeConversa(c.lid)?.endsWith('@lid')) saida.lid = idDeConversa(c.lid);
  if (typeof c.grupo === 'boolean') saida.grupo = c.grupo;
  if (c.participantes === null || (Number.isInteger(c.participantes) && c.participantes >= 0)) saida.participantes = c.participantes;
  return saida;
}
