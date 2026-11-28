// FASE F (P30, RF-20): AVISOS AGRUPADOS. YUI_AVISOS_AGRUPAR = off (padrão; qualquer outro valor também) | ativo.
//
// Com a chave ativa, os avisos de ROTINA (informativos e importantes que não são exceção) vão para um resumo periódico, uma mensagem só;
// as EXCEÇÕES (crítico, hora marcada, risco, bloqueio, falha, prazo, nível error) saem na hora. O resumo respeita o horário silencioso
// do dono (YUI_SILENCIO, o mesmo do filtro de avisos) e sai a cada YUI_AVISOS_RESUMO_MIN minutos (padrão 120) quando há algo.
// Fica sobre as regras de regras.js (classeDaChave, emSilencio) e antes do filtro da fila (fila.js): o que é exceção segue para ele igual.
//
// Durável: os itens moram em <DATABASE_DIR>/avisos-agrupados.json (gravação atômica). Só sai do arquivo com o envio confirmado; erro de
// disco ao guardar = envia na hora (nunca perde). Com a chave off nada é aberto nem criado; se sobrou algo, a passada envia.
import fs from 'node:fs';
import path from 'node:path';
import { logger as loggerPadrao } from '../../utils/logger.js';
import { writeJsonAtomic } from '../channel/idemPersistente.js';
import { fusoDoDono } from '../fuso.js';
import { CLASSES, classeDaChave, emSilencio, lerSilencio } from './regras.js';

const MAX_ITENS = 200;
const MAX_TEXTO = 1500;
const MAX_MENSAGEM = 6000;
export const INTERVALO_PADRAO_MIN = 120;

export function agruparLigado(env = process.env) {
  return String(env?.YUI_AVISOS_AGRUPAR ?? '').trim().toLowerCase() === 'ativo';
}
export function intervaloMin(env = process.env) {
  const n = Number(String(env?.YUI_AVISOS_RESUMO_MIN ?? '').trim());
  return Number.isInteger(n) && n >= 5 && n <= 1440 ? n : INTERVALO_PADRAO_MIN;
}

const EXCECAO_RE = /(?:fail|falh|crash|lock|bloq|risco|prazo|vence|down|fora|reautoriz|purge|erro|error)/i;

/** Exceção (sai na hora) ou rotina (vai para o resumo). */
export function ehExcecao(chave, { nivel = 'warn', excecao = false } = {}) {
  if (excecao || nivel === 'error') return true;
  const classe = classeDaChave(chave);
  if (classe === CLASSES.CRITICO || classe === CLASSES.HORA_MARCADA) return true;
  return EXCECAO_RE.test(String(chave ?? ''));
}

export const arquivoAgrupados = (env = process.env) => path.join(env.DATABASE_DIR || path.join(process.cwd(), 'database'), 'avisos-agrupados.json');

export function criarAgrupador({ env = process.env, file = null, now = () => Date.now(), logger = loggerPadrao, extras = null } = {}) {
  const arquivo = file ?? arquivoAgrupados(env);
  let estado = null;
  let ocupado = false;

  function ler() {
    if (estado) return estado;
    try { const b = JSON.parse(fs.readFileSync(arquivo, 'utf8')); estado = { itens: Array.isArray(b?.itens) ? b.itens : [], ultimo: Number(b?.ultimo) || 0 }; } catch (err) {
      if (err?.code !== 'ENOENT') logger.warn?.('[Avisos] não consegui ler os avisos agrupados; os novos saem na hora.');
      estado = err?.code === 'ENOENT' ? { itens: [], ultimo: 0 } : null;
    }
    return estado;
  }
  function gravar(mutar) {
    const base = ler();
    if (!base) throw new Error('ilegível');
    const novo = JSON.parse(JSON.stringify(base));
    mutar(novo);
    writeJsonAtomic(arquivo, novo);
    estado = novo;
  }

  /** @returns {{ acao: 'enviar'|'agrupado' }} Nunca lança; dúvida = enviar. */
  function receber({ chave, texto, nivel = 'warn', excecao = false } = {}) {
    try {
      if (!agruparLigado(env) || ehExcecao(chave, { nivel, excecao })) return { acao: 'enviar' };
      const s = ler();
      if (!s || s.itens.length >= MAX_ITENS) return { acao: 'enviar' };
      const corpo = String(texto ?? '').slice(0, MAX_TEXTO);
      if (!corpo) return { acao: 'enviar' };
      gravar((n) => { n.itens.push({ chave: String(chave ?? '').slice(0, 100), texto: corpo, em: now() }); if (!n.ultimo) n.ultimo = now(); });
      return { acao: 'agrupado' };
    } catch { return { acao: 'enviar' }; }
  }

  /** Monta e envia o resumo se já é hora. `enviar(texto)` -> true/{ok:true} = saiu. Nunca lança. */
  async function passada({ enviar, forcar = false } = {}) {
    if (ocupado || typeof enviar !== 'function') return { enviado: false };
    ocupado = true;
    try {
      if (!estado && !fs.existsSync(arquivo) && !extras) return { enviado: false };
      const s = ler();
      if (!s) return { enviado: false };
      const t = now();
      const ativo = agruparLigado(env);
      if (ativo && emSilencio(t, lerSilencio(env.YUI_SILENCIO), fusoDoDono(env))) return { enviado: false, motivo: 'silencio' };
      if (ativo && !forcar && t - s.ultimo < intervaloMin(env) * 60_000) return { enviado: false, motivo: 'cedo' };
      let extra = '';
      try { extra = ativo && extras ? String((await extras()) ?? '') : ''; } catch { extra = ''; }
      if (!s.itens.length && !extra) { if (ativo) gravar((n) => { n.ultimo = t; }); return { enviado: false, motivo: 'vazio' }; }
      const levar = [];
      let tam = 0;
      for (const i of s.itens) { if (levar.length && tam + i.texto.length > MAX_MENSAGEM) break; levar.push(i); tam += i.texto.length + 2; }
      const corpo = [`**Resumo das rotinas** (${levar.length} aviso(s))`, ...levar.map((i) => i.texto), extra].filter(Boolean).join('\n\n');
      let r = false;
      try { r = await enviar(corpo); } catch { r = false; }
      if (!(r === true || r?.ok === true)) return { enviado: false, motivo: 'falhou' };
      const n = levar.length;
      try { gravar((x) => { x.itens = x.itens.slice(n); x.ultimo = t; }); } catch { if (estado) { estado.itens = estado.itens.slice(n); estado.ultimo = t; } }
      return { enviado: true, itens: n };
    } finally { ocupado = false; }
  }

  return { arquivo, receber, passada, ligado: () => agruparLigado(env), status: () => ({ guardados: ler()?.itens.length ?? 0 }) };
}

/** Passada periódica (a cada minuto; ela mesma decide se é hora). */
export function iniciarResumoAgrupado(agrupador, { enviar, tickMs = 60_000 } = {}) {
  const timer = setInterval(() => { agrupador.passada({ enviar }); }, tickMs);
  timer.unref?.();
  return { parar: () => clearInterval(timer) };
}
