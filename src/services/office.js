/**
 * Leitura de documentos do Office e de CSV (YUI_LER_OFFICE, padrão desligada).
 *
 * O texto é extraído aqui mesmo (officeExtrator.js), sem mandar o arquivo para fora. Como o arquivo pode vir de qualquer pessoa, cada leitura roda
 * num processo próprio, com teto de memória e prazo, sempre encerrado no fim. Uma worker não serve: o teto dela não segura uma alocação grande feita
 * de uma vez, e aí o processo inteiro cai (um arquivo de 94 KB fazia isso). O texto que cabe no prompt entra inteiro; o maior vai ao
 * Gemini com a pergunta, como o PDF, e se ele falhar entram o começo e o fim. O arquivo fica na memória e nunca vai para o disco; o log leva motivo
 * e tamanho, nunca o nome nem o texto.
 *
 *   YUI_LER_OFFICE   off (padrão) | dono (só os pedidos do dono) | todos
 */
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { logger } from '../utils/logger.js';
import { clipHeadTail } from '../utils/promptBudget.js';
import { limparTexto, MAX_TEXTO } from './officeExtrator.js';
import { baixarAnexo, lerTextoLongo, PDF_MAX_CHARS } from './pdf.js';

const MAX_MB = 15;
const PRAZO_DA_LEITURA_MS = 15_000;
const MEMORIA_MB = 384;
/** Processos de leitura ao mesmo tempo: o Desktop pode pedir vários arquivos de uma vez, e cada um pode chegar ao teto de memória. Os outros esperam. */
const AO_MESMO_TEMPO = 2;
const PROCESSO = fileURLToPath(new URL('./officeProcesso.js', import.meta.url));
/** O processo da leitura não recebe as chaves nem os endereços da Yui: só o que o Node precisa para subir (e, nos testes, o bloqueio de rede). */
export const ambiente = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(?:SYSTEMROOT|WINDIR|TE?MP|NODE_ENV|NODE_OPTIONS|YUI_TESTE_BLOQUEIO_\w+)$/i.test(k)));

const OPENXML = 'application/vnd.openxmlformats-officedocument';
// Os formatos antigos (.doc, .xls e .ppt) entram para a pessoa ouvir o motivo em vez de silêncio
const MIMES = new Map([
  [`${OPENXML}.wordprocessingml.document`, 'word'],
  [`${OPENXML}.spreadsheetml.sheet`, 'excel'],
  [`${OPENXML}.presentationml.presentation`, 'powerpoint'],
  ['application/vnd.ms-word.document.macroenabled.12', 'word'],
  ['application/vnd.ms-excel.sheet.macroenabled.12', 'excel'],
  ['application/vnd.ms-powerpoint.presentation.macroenabled.12', 'powerpoint'],
  ['application/msword', 'word'],
  ['application/vnd.ms-excel', 'excel'],
  ['application/vnd.ms-powerpoint', 'powerpoint'],
]);
const EXTENSOES = new Map([['doc', 'word'], ['xls', 'excel'], ['ppt', 'powerpoint']]);

export function officeSettings(env = process.env) {
  const quem = String(env?.YUI_LER_OFFICE ?? '').trim().toLowerCase();
  return { quem: ['dono', 'todos'].includes(quem) ? quem : 'off', maxMb: MAX_MB, maxBytes: MAX_MB * 1024 * 1024 };
}

const mimeDe = (att) => String(att?.contentType ?? '').split(';')[0].trim().toLowerCase();
/** O Windows e o Discord mandam o .csv com mimes diferentes: vale a extensão, desde que o mime não diga que é outra coisa. */
const ehCsv = (att) => /\.csv$/i.test(String(att?.name ?? '')) && /^(?:|text\/.*|application\/(?:octet-stream|csv|vnd\.ms-excel))$/.test(mimeDe(att));

/** 'word' | 'excel' | 'powerpoint' (o CSV é 'excel'), pelo contentType e, na falta dele ou com octet-stream, pela extensão. '' = não é um documento desses. */
export function tipoDoOffice(att) {
  if (ehCsv(att)) return 'excel';
  const mime = mimeDe(att);
  if (mime && mime !== 'application/octet-stream') return MIMES.get(mime) ?? '';
  return EXTENSOES.get(/\.(doc|xls|ppt)(?:x|m)?$/i.exec(String(att?.name ?? ''))?.[1].toLowerCase()) ?? '';
}

const falha = (reason) => ({ ok: false, reason });

let lendo = 0;
const fila = [];
async function comVaga(ler) {
  if (lendo >= AO_MESMO_TEMPO) await new Promise((r) => fila.push(r)); // quem sai passa a vaga adiante
  else lendo++;
  try { return await ler(); } finally { const proximo = fila.shift(); if (proximo) proximo(); else lendo--; }
}

/**
 * Lê um documento do Office que já está na memória, num processo isolado. Nunca lança.
 * `teste` é só para os testes: { esperaMs } atrasa a leitura e { memoriaMb } troca o teto de memória.
 * @returns {Promise<{ ok: true, tipo: 'word'|'excel'|'powerpoint', texto: string, cortado: boolean, avisos: string[] } | { ok: false, reason: 'senha'|'antigo'|'longo'|'recusado'|'vazio'|'tempo'|'falhou' }>}
 */
export function lerOfficeBytes(buf, { prazoMs = PRAZO_DA_LEITURA_MS, teste = {} } = {}) {
  if (!(buf instanceof Uint8Array)) return Promise.resolve(falha('recusado'));
  if (!buf.length) return Promise.resolve(falha('vazio'));
  return comVaga(() => new Promise((resolve) => {
    let filho = null;
    let prazo = null;
    let acabou = false;
    const fim = (r) => {
      if (acabou) return;
      acabou = true;
      clearTimeout(prazo);
      if (r.reason === 'tempo' || r.reason === 'falhou') logger.warn(`[Office] Leitura sem resultado (${r.reason}, ${buf.length} bytes).`);
      try { filho?.kill('SIGKILL'); } catch { /* já morreu */ }
      resolve(r);
    };
    try {
      filho = fork(PROCESSO, ['ler'], { execArgv: [`--max-old-space-size=${teste.memoriaMb ?? MEMORIA_MB}`], env: ambiente(), serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true });
      filho.on('message', fim);
      filho.on('error', () => fim(falha('falhou')));
      // 134 ou SIGABRT: o Node desistiu por falta de memória
      filho.on('exit', (codigo, sinal) => fim(falha(codigo === 134 || sinal === 'SIGABRT' ? 'longo' : 'falhou')));
      prazo = setTimeout(() => fim(falha('tempo')), prazoMs);
      filho.send({ dados: buf, esperaMs: teste.esperaMs ?? 0 }, (err) => { if (err) fim(falha('falhou')); });
    } catch {
      fim(falha('falhou'));
    }
  }));
}

/** O texto de um CSV: UTF-8, UTF-16 com marca ou, o que o Excel em português grava, Windows-1252. Só o começo, no teto do extrator. */
function lerCsv(buf) {
  const inicio = buf.subarray(0, MAX_TEXTO * 4);
  const utf16 = inicio[0] === 0xff && inicio[1] === 0xfe ? 'utf-16le' : inicio[0] === 0xfe && inicio[1] === 0xff ? 'utf-16be' : '';
  let bruto;
  // `stream`: o corte pode cair no meio de uma letra, e isso não é erro (sem corte, uma letra pela metade no fim quer dizer que não é UTF-8)
  try { bruto = new TextDecoder(utf16 || 'utf-8', { fatal: !utf16 }).decode(inicio, { stream: buf.length > inicio.length }); } catch { bruto = new TextDecoder('windows-1252').decode(inicio); }
  if (bruto.includes('\0')) return falha('recusado');
  const texto = limparTexto(bruto.slice(0, MAX_TEXTO));
  return texto ? { ok: true, tipo: 'excel', texto, cortado: buf.length > inicio.length || bruto.length > MAX_TEXTO, avisos: [] } : falha('vazio');
}

/**
 * Lê um documento do Office ou CSV anexado no Discord. `pergunta`: a fala da pessoa (pode ser vazia); `anterior`: o pedido de antes sobre o mesmo arquivo. Nunca lança.
 * @returns {Promise<{ ok: true, texto: string, cortado: boolean, avisos: string[], direto: boolean } | { ok: false, reason: string }>}
 *   `direto`: o texto é o do próprio arquivo; sem ele, é a leitura que o Gemini fez. Os motivos são os de `lerOfficeBytes` e os do download.
 */
export async function lerOffice(att, pergunta = '', { anterior = '', env = process.env } = {}) {
  try {
    const { buf, reason } = await baixarAnexo(att, { maxBytes: officeSettings(env).maxBytes, rotulo: 'Office' });
    if (reason) return falha(reason);
    if (!buf.length) return falha('vazio');
    const r = ehCsv(att) ? lerCsv(buf) : await lerOfficeBytes(buf);
    if (!r.ok) return r;
    logger.info(`[Office] Lido (${r.tipo}): ${Math.ceil(buf.length / 1024)} KB, ${r.texto.length} caracteres.`);
    if (r.texto.length <= PDF_MAX_CHARS) return { ...r, direto: true };
    const lida = await lerTextoLongo(r.texto, pergunta, { anterior, env });
    if (lida.ok) return { ...r, texto: lida.texto, cortado: r.cortado || lida.cortado, direto: false };
    return { ...r, texto: clipHeadTail(r.texto, PDF_MAX_CHARS), cortado: true, direto: true };
  } catch (err) {
    logger.warn(`[Office] Falha inesperada: ${String(err?.message ?? err).slice(0, 80)}`);
    return falha('falhou');
  }
}
