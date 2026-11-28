/**
 * Fase H: cache offline CIFRADO e fila de ações offline do app (doc 04 §7). Lógica pura, sem React e sem rede: tudo o que
 * toca o aparelho (armazenamento, armazenamento seguro, cifra, relógio, uuid) é injetado. A opção "offline" vem DESLIGADA:
 * sem ela, nada aqui é chamado e o app se comporta como antes.
 *
 *  - Cache: assunto em curso, lembretes/tarefas abertos e os últimos 50 itens de memória/contexto; com teto de tamanho e validade.
 *    Só é gravado cifrado (AES-GCM), com a chave guardada no armazenamento seguro; sem cifra ou sem armazenamento seguro, NÃO grava.
 *  - Fila: só classes 1 e 2 (escritas reversíveis: lembrete, lista, nota), cada ação com id uuid e carimbo de tempo.
 *    Classe 3+ nunca entra (o app diz que precisa de conexão).
 *  - Ao reconectar: envia a fila (POST /v1/sync/acoes); tira da fila o que o servidor respondeu e mostra o que NÃO foi aplicado e por quê.
 */

export const OFFLINE_PADRAO = false;
export const MAX_MEMORIAS = 50;
export const MAX_FILA = 100;
export const CACHE_MAX_BYTES = 256 * 1024;
export const CACHE_VALIDADE_MS = 7 * 24 * 60 * 60_000;
export const FILA_VALIDADE_MS = 7 * 24 * 60 * 60_000; // igual à do servidor: mais velha que isso ele recusa como expirada

export const KEY_OFFLINE_LIGADO = 'yui.offline.ligado.v1';
export const KEY_CACHE = 'yui.offline.cache.v1';
export const KEY_FILA = 'yui.offline.fila.v1';
export const KEY_RECUSAS = 'yui.offline.recusas.v1';
export const KEY_CHAVE_SEGURA = 'yui_offline_chave_v1';

/** Ações que podem esperar na fila (classe 2, reversíveis). Qualquer outra precisa de conexão. */
export const ACOES_OFFLINE: Readonly<Record<string, { classe: 1 | 2; rotulo: string }>> = Object.freeze({
  'lembrete.criar': { classe: 2, rotulo: 'Criar lembrete' },
  'lembrete.alterar': { classe: 2, rotulo: 'Remarcar lembrete' },
  'lembrete.cancelar': { classe: 2, rotulo: 'Cancelar lembrete' },
  'lista.adicionar': { classe: 2, rotulo: 'Anotar na lista' },
  'lista.remover': { classe: 2, rotulo: 'Tirar da lista' },
  'memoria.lembrar': { classe: 2, rotulo: 'Guardar nota' },
  'memoria.esquecer': { classe: 2, rotulo: 'Apagar nota' },
});
export const PRECISA_CONEXAO = 'Precisa de conexão: essa ação não pode ficar na fila offline.';

export interface AcaoOffline { id: string; toolId: string; params: Record<string, unknown>; criadaEm: number }
export interface Recusa { id: string | null; toolId: string | null; motivo: string; tipo: string }
export interface MemoriaCache { id?: number | string; content: string; createdAt?: number }
export interface LembreteCache { id: number; text: string; at: string }
export interface DadosDoCache { assunto: string | null; lembretes: LembreteCache[]; memorias: MemoriaCache[] }
export interface Cache extends DadosDoCache { versao: 1; salvoEm: number; expiraEm: number }

// ---------------------------------------------------------------------------------------------
// Fila
// ---------------------------------------------------------------------------------------------
const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Classe da ação para a fila: 1/2 pode esperar; null = precisa de conexão (classe 3+ ou desconhecida). */
export function classeOffline(toolId: string): 1 | 2 | null {
  return Object.prototype.hasOwnProperty.call(ACOES_OFFLINE, toolId) ? ACOES_OFFLINE[toolId].classe : null;
}

export type ResultadoEnfileirar = { ok: true; fila: AcaoOffline[]; acao: AcaoOffline } | { ok: false; fila: AcaoOffline[]; motivo: string };

/** Põe uma ação na fila (cópia nova). Classe 3+ recusada; teto de MAX_FILA. */
export function enfileirar(fila: AcaoOffline[], pedido: { toolId: string; params?: Record<string, unknown> }, deps: { agora: () => number; uuid: () => string }): ResultadoEnfileirar {
  if (classeOffline(pedido.toolId) === null) return { ok: false, fila, motivo: PRECISA_CONEXAO };
  if (fila.length >= MAX_FILA) return { ok: false, fila, motivo: `A fila offline está cheia (${MAX_FILA} ações). Conecte para enviar.` };
  const id = deps.uuid();
  if (!RE_UUID.test(id)) return { ok: false, fila, motivo: 'Não consegui gerar o identificador da ação.' };
  const acao: AcaoOffline = { id, toolId: pedido.toolId, params: { ...(pedido.params ?? {}) }, criadaEm: deps.agora() };
  return { ok: true, fila: [...fila, acao], acao };
}

/** Lê a fila guardada (JSON), descartando o que estiver malformado ou que não possa ficar offline. */
export function parseFila(raw: string | null): AcaoOffline[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    return v.filter((a) => a && typeof a.id === 'string' && RE_UUID.test(a.id) && classeOffline(a.toolId) !== null && typeof a.criadaEm === 'number' && a.params && typeof a.params === 'object')
      .slice(0, MAX_FILA);
  } catch { return []; }
}

/** Separa as que já passaram do prazo (o servidor as recusaria): ficam como recusas locais, para a pessoa ver. */
export function separarVencidas(fila: AcaoOffline[], agora: number): { fila: AcaoOffline[]; vencidas: Recusa[] } {
  const vencidas: Recusa[] = []; const resto: AcaoOffline[] = [];
  for (const a of fila) (agora - a.criadaEm > FILA_VALIDADE_MS ? vencidas.push({ id: a.id, toolId: a.toolId, motivo: 'expirada (mais de 7 dias sem conexão)', tipo: 'invalida' }) : resto.push(a));
  return { fila: resto, vencidas };
}

export interface RespostaSync { aplicadas: Array<{ id: string; toolId: string; replay?: boolean }>; naoAplicadas: Recusa[] }

/** Aplica a resposta do servidor: tira da fila tudo o que ele respondeu (aplicada ou recusada); fica só o que ele não viu. */
export function aplicarResposta(fila: AcaoOffline[], resposta: RespostaSync): { fila: AcaoOffline[]; recusas: Recusa[]; aplicadas: number } {
  const respondidas = new Set<string>();
  for (const a of resposta?.aplicadas ?? []) if (a?.id) respondidas.add(a.id);
  const recusas = (resposta?.naoAplicadas ?? []).filter((r) => r && typeof r.motivo === 'string');
  for (const r of recusas) if (r.id) respondidas.add(r.id);
  return { fila: fila.filter((a) => !respondidas.has(a.id)), recusas, aplicadas: (resposta?.aplicadas ?? []).length };
}

export type ResultadoEnvio =
  | { estado: 'vazio' }
  | { estado: 'enviado'; fila: AcaoOffline[]; recusas: Recusa[]; aplicadas: number }
  | { estado: 'desligado'; fila: AcaoOffline[]; mensagem: string }
  | { estado: 'sem-conexao'; fila: AcaoOffline[]; mensagem: string };

/** Envia a fila. Em falha de rede a fila fica intacta (será reenviada: o servidor é idempotente pelo id). */
export async function enviarFila(fila: AcaoOffline[], enviar: (acoes: AcaoOffline[]) => Promise<RespostaSync>): Promise<ResultadoEnvio> {
  if (!fila.length) return { estado: 'vazio' };
  try {
    const r = await enviar(fila);
    return { estado: 'enviado', ...aplicarResposta(fila, r) };
  } catch (err) {
    const status = Number((err as { status?: unknown })?.status ?? 0);
    if (status === 404) return { estado: 'desligado', fila, mensagem: 'A sincronização offline está desligada no servidor; as ações continuam guardadas aqui.' };
    return { estado: 'sem-conexao', fila, mensagem: 'Sem conexão com a Yui; as ações continuam na fila.' };
  }
}

/** Texto da indicação RF-25: o que ainda não foi sincronizado e o que o servidor não aplicou. */
export function resumoPendencias(fila: AcaoOffline[], recusas: Recusa[] = []): { titulo: string; linhas: string[] } | null {
  if (!fila.length && !recusas.length) return null;
  const rotulo = (t: string | null) => (t && ACOES_OFFLINE[t]?.rotulo) || t || 'Ação';
  const linhas = [
    ...fila.map((a) => `Aguardando envio: ${rotulo(a.toolId)}`),
    ...recusas.map((r) => `Não aplicado: ${rotulo(r.toolId)} (${r.motivo})`),
  ];
  const partes: string[] = [];
  if (fila.length) partes.push(`${fila.length} ação(ões) ainda não sincronizada(s)`);
  if (recusas.length) partes.push(`${recusas.length} não aplicada(s) pelo servidor`);
  return { titulo: partes.join('; '), linhas };
}

/** O que não funciona offline (para a tela dizer claramente). */
export const INDISPONIVEL_OFFLINE = Object.freeze([
  'Conversa com a Yui (chat e agente)',
  'Painel de administração e arquivos',
  'Ações de impacto (apagar tudo, esvaziar ou apagar lista): pedem confirmação com conexão',
]);

// ---------------------------------------------------------------------------------------------
// Cache (limites e validade)
// ---------------------------------------------------------------------------------------------
const tamanho = (s: string) => new TextEncoder().encode(s).length;

/** Monta o cache: últimas 50 memórias (mais novas primeiro), só lembretes ainda abertos, cortado até caber em CACHE_MAX_BYTES. */
export function montarCache(dados: Partial<DadosDoCache>, agora: number, maxBytes = CACHE_MAX_BYTES): Cache {
  const memorias = [...(dados.memorias ?? [])]
    .filter((m) => m && typeof m.content === 'string')
    .sort((a, b) => Number(b.createdAt ?? 0) - Number(a.createdAt ?? 0))
    .slice(0, MAX_MEMORIAS)
    .map((m) => ({ ...(m.id !== undefined ? { id: m.id } : {}), content: m.content.slice(0, 2000), ...(m.createdAt !== undefined ? { createdAt: m.createdAt } : {}) }));
  const lembretes = (dados.lembretes ?? []).filter((r) => r && typeof r.text === 'string').slice(0, 200).map((r) => ({ id: r.id, text: r.text.slice(0, 300), at: r.at }));
  const c: Cache = { versao: 1, salvoEm: agora, expiraEm: agora + CACHE_VALIDADE_MS, assunto: dados.assunto ? String(dados.assunto).slice(0, 500) : null, lembretes, memorias };
  while (tamanho(JSON.stringify(c)) > maxBytes && (c.memorias.length || c.lembretes.length)) {
    if (c.memorias.length) c.memorias.pop(); else c.lembretes.pop();
  }
  return c;
}

/** Lê o cache decifrado (JSON): null se malformado ou vencido. */
export function lerCache(json: string | null, agora: number): Cache | null {
  if (!json) return null;
  try {
    const c = JSON.parse(json);
    if (!c || c.versao !== 1 || typeof c.expiraEm !== 'number' || agora > c.expiraEm) return null;
    if (!Array.isArray(c.memorias) || !Array.isArray(c.lembretes)) return null;
    return c as Cache;
  } catch { return null; }
}

// ---------------------------------------------------------------------------------------------
// Cifra (AES-GCM, chave de 256 bits no armazenamento seguro)
// ---------------------------------------------------------------------------------------------
export interface Cifrador { cifrar(texto: string): Promise<string>; decifrar(envelope: string): Promise<string> }
export interface ArmazenamentoSeguro { getItemAsync(k: string): Promise<string | null>; setItemAsync(k: string, v: string): Promise<void>; deleteItemAsync?(k: string): Promise<void> }
export interface Armazenamento { getItem(k: string): Promise<string | null>; setItem(k: string, v: string): Promise<void>; removeItem(k: string): Promise<void> }

const b64 = (u: Uint8Array) => { let s = ''; for (const x of u) s += String.fromCharCode(x); return btoa(s); };
const deB64 = (s: string) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));

/** Obtém a chave do armazenamento seguro; cria (32 bytes aleatórios) na primeira vez. null = sem armazenamento seguro. */
export async function obterChave(seguro: ArmazenamentoSeguro | null, aleatorio: (n: number) => Uint8Array): Promise<Uint8Array | null> {
  if (!seguro) return null;
  try {
    const salva = await seguro.getItemAsync(KEY_CHAVE_SEGURA);
    if (salva) { const k = deB64(salva); if (k.length === 32) return k; }
    const nova = aleatorio(32);
    if (!(nova instanceof Uint8Array) || nova.length !== 32) return null;
    await seguro.setItemAsync(KEY_CHAVE_SEGURA, b64(nova));
    return nova;
  } catch { return null; }
}

type Subtle = { importKey: Function; encrypt: Function; decrypt: Function };

/** Cifrador AES-GCM sobre WebCrypto (crypto.subtle). null se o aparelho não tiver WebCrypto: aí o cache NÃO é gravado. */
export function criarCifradorAesGcm(chave: Uint8Array, cr: { subtle?: Subtle; getRandomValues?: (u: Uint8Array) => Uint8Array } | undefined = (globalThis as unknown as { crypto?: { subtle?: Subtle; getRandomValues?: (u: Uint8Array) => Uint8Array } }).crypto): Cifrador | null {
  const subtle = cr?.subtle; const rnd = cr?.getRandomValues?.bind(cr);
  if (!subtle || !rnd || chave.length !== 32) return null;
  let k: Promise<unknown> | null = null;
  const key = () => (k ??= subtle.importKey('raw', chave, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']));
  const enc = new TextEncoder(); const dec = new TextDecoder();
  return {
    async cifrar(texto) {
      const iv = rnd(new Uint8Array(12));
      const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, await key(), enc.encode(texto)));
      return `v1.${b64(iv)}.${b64(ct)}`;
    },
    async decifrar(envelope) {
      const [v, iv, ct] = String(envelope).split('.');
      if (v !== 'v1' || !iv || !ct) throw new Error('envelope inválido');
      return dec.decode(await subtle.decrypt({ name: 'AES-GCM', iv: deB64(iv) }, await key(), deB64(ct)));
    },
  };
}

/** Grava o cache cifrado. Sem cifrador: não grava nada (e devolve false). */
export async function salvarCacheCifrado(arm: Armazenamento, cifrador: Cifrador | null, cache: Cache): Promise<boolean> {
  if (!cifrador) return false;
  try { await arm.setItem(KEY_CACHE, await cifrador.cifrar(JSON.stringify(cache))); return true; } catch { return false; }
}

/** Lê o cache cifrado; vencido, adulterado ou ilegível = apaga e devolve null. */
export async function carregarCacheCifrado(arm: Armazenamento, cifrador: Cifrador | null, agora: number): Promise<Cache | null> {
  if (!cifrador) return null;
  let env: string | null = null;
  try { env = await arm.getItem(KEY_CACHE); } catch { return null; }
  if (!env) return null;
  let c: Cache | null = null;
  try { c = lerCache(await cifrador.decifrar(env), agora); } catch { c = null; }
  if (!c) { try { await arm.removeItem(KEY_CACHE); } catch { /* ignora */ } }
  return c;
}

/** Desligar o offline apaga o cache e a chave (a fila fica, para não perder ações que a pessoa fez). */
export async function apagarCache(arm: Armazenamento, seguro: ArmazenamentoSeguro | null): Promise<void> {
  try { await arm.removeItem(KEY_CACHE); } catch { /* ignora */ }
  try { await seguro?.deleteItemAsync?.(KEY_CHAVE_SEGURA); } catch { /* ignora */ }
}

/** Opção do app: desligada por padrão; só "1" liga. */
export const parseOfflineLigado = (raw: string | null): boolean => (raw === '1' ? true : OFFLINE_PADRAO);
