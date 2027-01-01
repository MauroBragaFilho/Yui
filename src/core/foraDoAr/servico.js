// FORA DO AR (YUI_FORA_DO_AR = off, o padrão | ativo). Em 21/12/2026 o computador dormiu das 00:03 às 07:55: a análise do laboratório e a limpeza da memória daquela madrugada
// não rodaram, e ninguém contou ao dono. O agendador (node-cron) só dispara no segundo exato: o que cai com o computador dormindo, ou com a Yui desligada, some calado.
//
// Com a chave ativa, o cérebro:
//  - deixa um SINAL no disco a cada minuto e percebe a ausência de dois jeitos: o relógio que pulou entre duas passadas (o computador dormiu) e, na subida, o último sinal antigo;
//  - anota quando cada tarefa do dia rodou e refaz a que se perdeu, se ainda faz sentido: cada tarefa diz até quando (a análise do laboratório nunca vai para o meio do dia);
//  - conta ao dono, numa mensagem só, o período fora (a partir de YUI_FORA_DO_AR_MIN minutos, padrão 10), o porquê, o que refez e o que ficou para a próxima.
// Nada disso na hora em que volta: um computador que dorme na bateria acorda por instantes várias vezes. Só depois de seis minutos seguidos de pé, e nunca no silêncio do dono.
//
// Estado em <DATABASE_DIR>/fora-do-ar.json: só horários, nomes de tarefas e motivos. Com a chave desligada nada é lido nem gravado, e o arquivo que sobrou é apagado na subida
// (senão, ao religar semanas depois, o intervalo inteiro pareceria uma queda). Só vale com o cérebro separado (src/cerebro.js), que é o dono da agenda do dia.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeJsonAtomic } from '../channel/idemPersistente.js';
import { chaveDoDia, fusoDoDono, instanteNoFuso, partesNoFuso, somarDias } from '../fuso.js';
import { emSilencio, lerSilencio } from '../avisos/regras.js';

export const MINUTO = 60_000;
export const HORA = 60 * MINUTO;
const DIA = 24 * HORA;
/** Entre uma passada e outra. */
export const INTERVALO_MS = 30_000;
/** A passada que atrasa mais que isto: o computador parou inteiro. Também é o menor período anotado; abaixo disso é só um reinício rápido. */
export const LIMIAR_MS = 2 * MINUTO;
/** Dois períodos com menos que isto de pé entre eles são um só. */
export const JUNTAR_MS = 15 * MINUTO;
/** Quanto tempo de pé antes de refazer e de contar. */
export const ESTAVEL_MS = 6 * MINUTO;
/** Um pulo maior que isto é o relógio que foi acertado, e não uma ausência. */
const PULO_MAXIMO_MS = 60 * DIA;
const GUARDAR_MS = 30 * DIA;
const MAX_PERIODOS = 40;
const MAX_CURTOS = 60;
/** Um aviso com mais que isto já não interessa. */
const VELHO_MS = DIA;
/** Quanto esperar uma tarefa refeita antes de contar "comecei agora". */
const ESPERA_DA_TAREFA_MS = MINUTO;
/** O node-cron dispara dentro do segundo marcado. */
const FOLGA_MS = 1000;

export const foraDoArLigado = (env = process.env) => String(env?.YUI_FORA_DO_AR ?? '').trim().toLowerCase() === 'ativo';
/** A partir de quantos minutos fora ela conta ao dono (2 a 1440; padrão 10). */
export function minimoParaContarMs(env = process.env) {
  const n = Number(String(env?.YUI_FORA_DO_AR_MIN ?? '').trim());
  return (Number.isInteger(n) && n >= 2 && n <= 1440 ? n : 10) * MINUTO;
}
export const arquivoDoForaDoAr = (env = process.env) => path.join(env?.DATABASE_DIR || path.join(process.cwd(), 'database'), 'fora-do-ar.json');

/** Com a chave desligada: o que tinha ficado anotado sai do disco. Nunca lança. */
export function apagarForaDoAr(env = process.env) {
  try { fs.rmSync(arquivoDoForaDoAr(env), { force: true }); } catch { /* fica para a próxima subida */ }
}

// ───────────────────────── o estado ─────────────────────────

const instante = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
const textos = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 20) : []);
const mapaDeInstantes = (v) => Object.fromEntries(Object.entries(v && typeof v === 'object' && !Array.isArray(v) ? v : {}).filter(([, t]) => instante(t)).slice(0, 50));

/** O que veio do disco, com tudo o que não presta fora. */
function limpo(b) {
  const o = b && typeof b === 'object' && !Array.isArray(b) ? b : {};
  return {
    desde: instante(o.desde), sinal: instante(o.sinal), voltou: instante(o.voltou), parada: o.parada && instante(o.parada.em) ? { em: o.parada.em, motivo: String(o.parada.motivo ?? '') } : null,
    periodos: (Array.isArray(o.periodos) ? o.periodos : []).filter((p) => p && instante(p.de) && instante(p.ate) && p.ate > p.de)
      .map((p) => ({ de: p.de, ate: p.ate, motivo: String(p.motivo ?? ''), partes: Math.max(1, Number(p.partes) || 1), fora: instante(p.fora) || p.ate - p.de, maior: instante(p.maior) || p.ate - p.de, contado: p.contado === true })).slice(-MAX_PERIODOS),
    curtos: (Array.isArray(o.curtos) ? o.curtos : []).filter((t) => instante(t)).slice(-MAX_CURTOS),
    feitas: mapaDeInstantes(o.feitas), perdidas: mapaDeInstantes(o.perdidas),
    relato: { refeitas: textos(o.relato?.refeitas), comecadas: textos(o.relato?.comecadas), deixadas: textos(o.relato?.deixadas) },
  };
}

/** O estado do disco: { existe: false } sem arquivo; ilegível vale como vazio. */
export function lerForaDoAr(env = process.env, arquivo = arquivoDoForaDoAr(env)) {
  let bruto;
  try { bruto = fs.readFileSync(arquivo, 'utf8'); } catch { return { existe: false, ...limpo(null) }; }
  try { return { existe: true, ...limpo(JSON.parse(bruto)) }; } catch { return { existe: false, ...limpo(null) }; }
}

// ───────────────────────── contas puras ─────────────────────────

/** A última vez que a tarefa deveria ter rodado depois de `de` e até `ate` (ou 0). `horas` no relógio do fuso dela. */
export function ultimaOcorrencia({ horas, minuto = 0, timezone }, de, ate) {
  const hoje = partesNoFuso(ate, timezone);
  for (const n of [0, -1]) {
    const d = somarDias(hoje, n);
    for (const h of [...horas].sort((a, b) => b - a)) {
      const o = instanteNoFuso(d.ano, d.mes, d.dia, h, minuto, timezone).getTime();
      if (o <= ate) return o > de ? o : 0;
    }
  }
  return 0;
}

/** Os prazos de sempre: no mesmo dia do relógio dela e antes de tal hora; ou por um número de horas. */
export const ateAHora = (hora, timezone) => (o, t) => chaveDoDia(o, timezone) === chaveDoDia(t, timezone) && partesNoFuso(t, timezone).hora < hora;
export const porHoras = (n) => (o, t) => t - o < n * HORA;

/** Acrescenta uma ausência: junta com a anterior se ela quase não ficou de pé no meio (e se a anterior ainda não foi contada ao dono). */
export function juntarPeriodo(periodos, { de, ate, motivo }) {
  const dur = ate - de;
  const ult = periodos.at(-1);
  if (ult && !ult.contado && de - ult.ate <= JUNTAR_MS) {
    Object.assign(ult, { ate, partes: ult.partes + 1, fora: ult.fora + dur });
    if (dur > ult.maior) Object.assign(ult, { maior: dur, motivo });
  } else periodos.push({ de, ate, motivo, partes: 1, fora: dur, maior: dur, contado: false });
  return periodos;
}

// ───────────────────────── o texto ─────────────────────────

const dois = (n) => String(n).padStart(2, '0');
/** "7 h 52 min", "12 min", "1 dia e 3 h". */
export function duracao(ms) {
  const min = Math.max(1, Math.round(ms / MINUTO));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return `${d} dia${d > 1 ? 's' : ''}${h % 24 ? ` e ${h % 24} h` : ''}`;
}
export const horaCurta = (t, fuso) => { const p = partesNoFuso(t, fuso); return `${dois(p.hora)}:${dois(p.minuto)}`; };
const diaCurto = (t, fuso) => { const p = partesNoFuso(t, fuso); return `${dois(p.dia)}/${dois(p.mes)}`; };
/** "hoje", "ontem" ou "21/12". */
export function nomeDoDia(t, agora, fuso) {
  const dia = chaveDoDia(t, fuso);
  if (dia === chaveDoDia(agora, fuso)) return 'hoje';
  const p = partesNoFuso(agora, fuso);
  const o = somarDias(p, -1);
  return dia === `${o.ano}-${dois(o.mes)}-${dois(o.dia)}` ? 'ontem' : diaCurto(t, fuso);
}
const PORQUE = {
  dormiu: 'o computador dormiu',
  pc: 'o computador ficou desligado ou reiniciou',
  pedido: 'me desligaram de propósito (uma atualização, por exemplo)',
  programa: 'o meu programa parou sem aviso, ou o computador foi desligado',
};
export const porque = (motivo) => PORQUE[motivo] ?? PORQUE.programa;

/** "das 00:03 às 07:55 (7 h 52 min)", com o dia quando não é hoje; em pedaços, conta quantas vezes. */
export function quandoFoi(p, agora, fuso) {
  const dia = nomeDoDia(p.de, agora, fuso);
  const fim = nomeDoDia(p.ate, agora, fuso);
  const [de, ate] = [horaCurta(p.de, fuso), horaCurta(p.ate, fuso)];
  const trecho = dia !== fim ? `das ${de} de ${dia} às ${ate} de ${fim}` : `${dia === 'hoje' ? '' : dia === 'ontem' ? 'ontem, ' : `em ${dia}, `}das ${de} às ${ate}`;
  if (p.partes === 1) return `${trecho} (${duracao(p.fora)})`;
  return p.fora >= (p.ate - p.de) * 0.9 ? `${trecho} (${duracao(p.fora)}, voltando só por instantes no meio)` : `${trecho}, ${p.partes} vezes, ${duracao(p.fora)} ao todo`;
}

const maiuscula = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const lista = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} e ${l.at(-1)}` : l[0] ?? '');

/** O alerta do dono corta aqui (core/alerts.js). */
const MAX_DETALHE = 500;

/** O aviso ao dono: { titulo, detalhe }. Mostra as ausências mais novas que couberem e soma as outras numa linha; as tarefas vão sempre. */
export function textoDoAviso(periodos, relato, { agora, fuso }) {
  const linhas = [];
  const { refeitas = [], comecadas = [], deixadas = [] } = relato ?? {};
  if (refeitas.length) linhas.push(`O que se perdeu e eu já refiz: ${lista(refeitas)}.`);
  if (comecadas.length) linhas.push(`Comecei agora, porque tinha ficado para trás: ${lista(comecadas)}.`);
  if (deixadas.length) linhas.push(`Ficou para a próxima vez: ${lista(deixadas)}.`);
  if (!refeitas.length && !comecadas.length && !deixadas.length) linhas.push('Nenhuma tarefa do dia ficou para trás.');
  const montar = (n) => {
    const antes = periodos.slice(0, periodos.length - n);
    const resto = antes.length ? [`Antes disso, mais ${antes.length === 1 ? 'uma vez' : `${antes.length} vezes`}, ${duracao(antes.reduce((s, p) => s + p.fora, 0))} ao todo.`] : [];
    return [...periodos.slice(-n).map((p) => `${maiuscula(quandoFoi(p, agora, fuso))}: ${porque(p.motivo)}.`), ...resto, ...linhas].join('\n');
  };
  let n = Math.min(5, periodos.length);
  while (n > 1 && montar(n).length > MAX_DETALHE) n -= 1;
  return { titulo: 'Fiquei fora do ar', detalhe: montar(n).slice(0, MAX_DETALHE) };
}

// ───────────────────────── o serviço ─────────────────────────

const relatoVazio = () => ({ refeitas: [], comecadas: [], deixadas: [] });

/**
 * @param {{ env?: object, logger?: object, arquivo?: string, agora?: () => number, pcLigadoHaMs?: () => number, discordPronto?: () => boolean,
 *   avisar?: (titulo: string, detalhe: string) => Promise<boolean>, intervaloMs?: number, esperaMs?: number, relogio?: { setInterval: Function, clearInterval: Function } }} o
 *   `avisar` devolve true quando a mensagem saiu (ou quando não há a quem avisar)
 */
export function criarForaDoAr({
  env = process.env, logger = null, arquivo = arquivoDoForaDoAr(env), agora = Date.now, pcLigadoHaMs = () => os.uptime() * 1000, discordPronto = () => true,
  avisar = async () => true, intervaloMs = INTERVALO_MS, esperaMs = ESPERA_DA_TAREFA_MS, relogio = { setInterval, clearInterval },
} = {}) {
  const e = lerForaDoAr(env, arquivo);
  const tarefas = new Map(); // nome -> tarefa registrada
  let ultimoTick = 0;
  let conferido = 0; // até que instante já olhei se alguma tarefa se perdeu
  let gravadoEm = 0;
  let avisouErro = false;
  let timer = null;
  let ocupado = false;
  let falhasDoAviso = 0;
  let proximoAviso = 0;

  function gravar(t) {
    e.sinal = t;
    gravadoEm = t;
    const { existe: _existe, ...estado } = e;
    try { writeJsonAtomic(arquivo, estado); avisouErro = false; } catch (err) {
      if (!avisouErro) logger?.warn?.(`[ForaDoAr] não consegui gravar o sinal (${String(err?.code ?? err?.name ?? 'erro').slice(0, 40)}).`);
      avisouErro = true;
    }
  }

  /** As tarefas que deveriam ter rodado entre `de` e `ate` e não rodaram. Devolve se achou alguma. */
  function conferirPerdidas(de, ate) {
    let achou = false;
    for (const [nome, tarefa] of tarefas) {
      const o = ultimaOcorrencia(tarefa, de, ate);
      if (!o || (e.feitas[nome] ?? 0) >= o - FOLGA_MS) continue;
      e.perdidas[nome] = o;
      achou = true;
    }
    return achou;
  }

  function anotarAusencia(de, ate, motivo) {
    juntarPeriodo(e.periodos, { de, ate, motivo });
    e.periodos = e.periodos.filter((p) => ate - p.ate < GUARDAR_MS).slice(-MAX_PERIODOS);
    logger?.info?.(`[ForaDoAr] fiquei fora ${duracao(ate - de)} (${motivo}).`);
  }

  /** Por que fiquei fora entre `de` e a subida de agora. */
  function motivoDaSubida(de, t) {
    if (t - pcLigadoHaMs() > de) return 'pc'; // o computador ligou depois do último sinal
    return e.parada?.motivo === 'pedido' ? 'pedido' : 'programa';
  }

  /** A subida: compara com o último sinal, confere o que se perdeu e começa a bater. */
  function iniciar() {
    const t = agora();
    const ausente = e.sinal ? t - e.sinal : 0;
    if (!e.desde) e.desde = t;
    if (ausente > 0 && ausente <= PULO_MAXIMO_MS) {
      if (ausente >= LIMIAR_MS) anotarAusencia(e.sinal, t, motivoDaSubida(e.sinal, t));
      else e.curtos = [...e.curtos.filter((x) => t - x < 7 * DIA), t].slice(-MAX_CURTOS);
      conferirPerdidas(e.sinal, t);
    }
    e.parada = null;
    e.voltou = t;
    ultimoTick = t;
    conferido = t;
    gravar(t);
    timer = relogio.setInterval(() => { passada().catch(() => {}); }, intervaloMs);
    timer?.unref?.();
    logger?.info?.(`[ForaDoAr] Ligado: se eu ficar fora ${minimoParaContarMs(env) / MINUTO} min ou mais, conto ao dono; a tarefa do dia que se perder é refeita.`);
  }

  /** Uma passada: o relógio pulou? alguma tarefa se perdeu? já dá para refazer e contar? */
  async function passada() {
    const t = agora();
    const pulo = t - ultimoTick;
    ultimoTick = t;
    if (pulo < 0 || pulo > PULO_MAXIMO_MS) { conferido = t; gravar(t); return; } // acertaram o relógio
    let mudou = false;
    if (pulo >= LIMIAR_MS) { anotarAusencia(t - pulo, t, 'dormiu'); e.voltou = t; mudou = true; }
    const ate = t - 5_000; // a tarefa deste instante pode ainda estar saindo
    if (ate > conferido) { if (conferirPerdidas(conferido, ate)) mudou = true; conferido = ate; }
    if (mudou || t - gravadoEm >= MINUTO) gravar(t);
    if (ocupado || t - e.voltou < ESTAVEL_MS) return;
    ocupado = true;
    try { await refazer(); await contar(); } finally { ocupado = false; }
  }

  async function refazer() {
    for (const [nome, o] of Object.entries(e.perdidas)) {
      if (!timer) return; // desligando: o que falta fica para a próxima subida
      const t = agora();
      const tarefa = tarefas.get(nome);
      const largar = () => { delete e.perdidas[nome]; gravar(agora()); };
      if (!tarefa || (e.feitas[nome] ?? 0) >= o - FOLGA_MS) { largar(); continue; } // foi desligada, ou rodou por outro caminho
      if (!tarefa.prazo(o, t)) { e.relato.deixadas.push(tarefa.rotulo); largar(); logger?.info?.(`[ForaDoAr] "${nome}" se perdeu e já passou da hora de refazer.`); continue; }
      if (tarefa.comDiscord && !discordPronto()) continue; // espera o Discord voltar
      if (tarefa.precisa && !tarefa.precisa()) { largar(); continue; }
      e.feitas[nome] = t;
      largar();
      logger?.info?.(`[ForaDoAr] refazendo "${nome}", que se perdeu às ${horaCurta(o, tarefa.timezone)}.`);
      let limite = null;
      const r = await Promise.race([
        Promise.resolve().then(() => tarefa.rodar()).then((x) => (x === true ? 'refeitas' : x === false ? 'deixadas' : null), () => 'deixadas'),
        new Promise((ok) => { limite = setTimeout(() => ok('comecadas'), esperaMs); limite.unref?.(); }),
      ]);
      clearTimeout(limite);
      if (r) { e.relato[r].push(tarefa.rotulo); gravar(agora()); }
    }
  }

  async function contar() {
    const t = agora();
    for (const p of e.periodos) if (!p.contado && t - p.ate > VELHO_MS) p.contado = true;
    const contaveis = e.periodos.filter((p) => !p.contado && p.fora >= minimoParaContarMs(env));
    if (!contaveis.length) { if (Object.values(e.relato).some((l) => l.length)) { e.relato = relatoVazio(); gravar(t); } return; } // um reinício rápido: refeito em silêncio
    if (!timer || t < proximoAviso || !discordPronto() || emSilencio(t, lerSilencio(env.YUI_SILENCIO), fusoDoDono(env))) return;
    const { titulo, detalhe } = textoDoAviso(contaveis, e.relato, { agora: t, fuso: fusoDoDono(env) });
    // fechados já antes do envio: se o computador dormir no meio dele, a ausência nova não entra num período que esta mensagem não conta
    const relato = e.relato;
    for (const p of contaveis) p.contado = true;
    e.relato = relatoVazio();
    let ok = false;
    try { ok = (await avisar(titulo, detalhe)) === true; } catch { ok = false; }
    if (ok) { falhasDoAviso = 0; proximoAviso = 0; } else {
      for (const p of contaveis) p.contado = false;
      for (const k of Object.keys(relato)) e.relato[k] = [...relato[k], ...e.relato[k]];
      falhasDoAviso += 1;
      proximoAviso = t + Math.min(30, 2 ** falhasDoAviso) * MINUTO;
    }
    gravar(agora());
  }

  return {
    iniciar,
    passada,
    /**
     * Uma tarefa de hora marcada. Devolve a função que a tira daqui.
     * @param {{ nome: string, rotulo: string, horas: number[], minuto?: number, timezone: string, prazo: (o: number, t: number) => boolean, rodar: () => unknown, precisa?: () => boolean, comDiscord?: boolean }} tarefa
     *   `rodar` devolve true quando fez, false quando não deu; qualquer outra coisa (não havia o que fazer, a política não deixou) não entra no aviso; `prazo(o, t)`: a de `o` ainda vale em `t`?
     */
    registrar(tarefa) {
      tarefas.set(tarefa.nome, tarefa);
      return () => { if (tarefas.get(tarefa.nome) === tarefa) tarefas.delete(tarefa.nome); };
    },
    /** A tarefa disparou na hora dela. */
    feita(nome) { const t = agora(); e.feitas[nome] = t; delete e.perdidas[nome]; gravar(t); },
    /** Saiu por outro caminho, depois da hora (a retomada do relatório da manhã na subida): entra no aviso como refeita. */
    recuperada(nome) {
      if (!e.perdidas[nome]) return;
      const t = agora();
      e.feitas[nome] = t;
      delete e.perdidas[nome];
      e.relato.refeitas.push(tarefas.get(nome)?.rotulo ?? nome);
      gravar(t);
    },
    /** O desligamento limpo. `aPedido`: o supervisor pediu (false = ele sumiu). */
    parar({ aPedido = true } = {}) {
      if (!timer) return;
      relogio.clearInterval(timer);
      timer = null;
      const t = agora();
      if (t - ultimoTick >= LIMIAR_MS && t - ultimoTick <= PULO_MAXIMO_MS) anotarAusencia(ultimoTick, t, 'dormiu'); // acordou e já foi desligado
      e.parada = { em: t, motivo: aPedido ? 'pedido' : 'programa' };
      gravar(t);
    },
    status: () => ({ desde: e.desde, voltou: e.voltou, periodos: e.periodos.length, perdidas: Object.keys(e.perdidas), contado: e.periodos.at(-1)?.contado ?? null }),
  };
}

/**
 * Para quem só precisa saber que o computador voltou a andar (o agendador do bot): chama `aoVoltar` quando uma passada atrasa mais que o limiar.
 * @returns {{ stop: () => void }}
 */
export function vigiarVolta({ aoVoltar, agora = Date.now, intervaloMs = INTERVALO_MS, relogio = { setInterval, clearInterval } }) {
  let ultimo = agora();
  const h = relogio.setInterval(() => {
    const t = agora();
    const pulo = t - ultimo;
    ultimo = t;
    if (pulo >= LIMIAR_MS && pulo <= PULO_MAXIMO_MS) aoVoltar();
  }, intervaloMs);
  h?.unref?.();
  return { stop: () => relogio.clearInterval(h) };
}
