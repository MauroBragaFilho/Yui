// O SERVIÇO da live: roda no cérebro (ou no processo único), uma live por vez. Faz o laço de passo() no ritmo que o adaptador pede, atende os comandos do dono,
// avisa quando para e, depois de um reinício, NÃO volta sozinho: só avisa. A única coisa gravada em disco é a marca "estava numa live" (<DATABASE_DIR>/youtube-live.json).
import fs from 'node:fs';
import path from 'node:path';
import { criarAdaptadorYoutube, youtubeLigado } from '../../adaptadores/youtube/adaptador.js';
import { criarCota, cotaComRelato, proximaVirada } from '../../adaptadores/youtube/cota.js';
import { writeJsonAtomic } from '../channel/idemPersistente.js';
import { partesNoFuso, fusoDoDono } from '../fuso.js';
import { orcamentoDoProcesso } from '../liveAmigos/porta.js';
import { criarClienteYoutube, BASE_PADRAO, ErroYoutube } from '../../adaptadores/youtube/api.js';
import { criarLeitorEmFluxo } from './fluxo.js';
import { criarMetricasDoFluxo, criarMedicaoDaMarca, resumoDaLive, textoDoResumo } from './metricas.js';
import { arquivoDaCredencial, lerCredencial, criarObterToken } from './credencial.js';
import { criarPonteDoCerebro, temPalavraProibida } from './ponte.js';
import { pedidoDeLive } from '../../adaptadores/youtube/pedido.js';
import { hostsDoGoogle } from '../../integrations/google/endpoints.js';
import { entradaDoDonoLigada } from './entradaAutoDono.js';

/** Os padrões que cabem numa live de 4 horas (docs/guias/GUIA_YOUTUBE_LIVE.md): leitura a cada 15 s = 4.800 unidades; até 5 mensagens a cada 15 min = 1.600 nas 4 horas. */
export const PADROES_DA_LIVE = Object.freeze({ intervaloMinimoLeituraMs: 15_000 });
/**
 * Ritmo de leitura pela duração que o dono informar: 15 s cabem cerca de 5 h da cota diária falando no limite, 20 s cerca de 7 h, 30 s cerca de 9 h.
 */
export function ritmoDaLive(horas) {
  const fluxo = ritmoDoFluxo(horas);
  if (!(horas > 5)) return { segundos: 15, cabemHoras: 5, fluxo };
  return horas <= 7 ? { segundos: 20, cabemHoras: 7, fluxo } : { segundos: 30, cabemHoras: 9, fluxo };
}
/**
 * Ritmo do FLUXO (leitura principal) pela duração. Cada conexão dura cerca de 10 s e custa 5 unidades; a pausa entre conexões é o que faz o dia durar. Contas com 9.000 unidades usáveis
 * e as mensagens no teto de 20 por hora (400 por hora):
 *  sem horas ou até 4 h: pausa 0     -> 360 conexões/h x 5 + 400 = 2.200/h  -> 4 h = 8.800
 *  de 5 a 6 h:           pausa 10 s  -> 180 conexões/h x 5 + 400 = 1.300/h  -> 6 h = 7.800
 *  de 7 a 8 h:           pausa 15 s  -> 144 conexões/h x 5 + 400 = 1.120/h  -> 8 h = 8.960
 *  9 h ou mais:          pausa 25 s  -> ~103 conexões/h x 5 + 400 = ~915/h  -> 9 h = ~8.235
 * (a reserva REST, ritmoDaLive().segundos, mantém 15/20/30 s)
 */
export function ritmoDoFluxo(horas) {
  if (!(horas > 4)) return { pausaMs: 0, cabemHoras: 4 };
  if (horas <= 6) return { pausaMs: 10_000, cabemHoras: 6 };
  if (horas <= 8) return { pausaMs: 15_000, cabemHoras: 8 };
  return { pausaMs: 25_000, cabemHoras: 9 };
}
/** A chave YUI_YOUTUBE_LEITURA: "fluxo" (padrão) ou "consulta" (força a consulta REST). Lida a cada entrada na live (vale sem reiniciar). */
export const leituraEscolhida = (env = process.env) => (String(env?.YUI_YOUTUBE_LEITURA ?? 'fluxo').trim().toLowerCase() === 'consulta' ? 'consulta' : 'fluxo');
const LEITURA_NO_STATUS = Object.freeze({ fluxo: 'Lendo em fluxo.', reserva: 'Lendo por consulta (o fluxo falhou).' });
const AVISO_TENTATIVAS = 720; // 12 horas, uma por minuto: a queda de internet que derruba a live também derruba a DM
const AVISO_ESPERA_MS = 60_000;

export const arquivoDaMarca = (env = process.env) => path.join(env.DATABASE_DIR || path.join(process.cwd(), 'database'), 'youtube-live.json');
/** As lives das quais o DONO tirou a Yui ("sai da live"): só o videoId (público) e a hora, em disco, para valer também depois de um reinício (entrada automática do dono). */
export const arquivoDasSaidas = (env = process.env) => path.join(env.DATABASE_DIR || path.join(process.cwd(), 'database'), 'youtube-live-saidas.json');
/** Quanto da cota o dia já gastou: só { dia, usado }, para um reinício do cérebro no meio do dia não zerar a conta. */
export const arquivoDaCota = (env = process.env) => path.join(env.DATABASE_DIR || path.join(process.cwd(), 'database'), 'youtube-cota.json');
const COTA_GRAVA_MS = 30_000; // no máximo uma gravação a cada 30 s (a leitura gasta a cada ~10 s)
const RITMO_MINIMO_MS = 5 * 60_000; // antes disso o ritmo de gasto ainda não diz nada

/** "1 h 20 min", "45 min": arredondado de 5 em 5 minutos, para não prometer precisão que a conta não tem. */
export function duracaoCurta(ms) {
  const min = Math.max(5, Math.round(ms / 300_000) * 5);
  const h = Math.floor(min / 60);
  return h ? `${h} h${min % 60 ? ` ${min % 60} min` : ''}` : `${min} min`;
}
/**
 * O aviso ao dono quando a cota do dia passa de 70% e de 90% durante a live: quanto já foi, quanto tempo ainda cabe no ritmo de agora e quando ela zera. Só números.
 * @param {{ cota: { usado: number, restante: number, nivel: string }, porHora?: number | null, agoraMs: number, fuso?: string }} p
 */
export function textoDaCota({ cota, porHora = null, agoraMs, fuso = fusoDoDono() }) {
  const total = cota.usado + cota.restante;
  const pct = total > 0 ? Math.round((cota.usado / total) * 100) : 100;
  const resta = porHora > 0 ? ` No ritmo de agora dá para mais uns ${duracaoCurta((cota.restante / porHora) * 3_600_000)} de live.` : '';
  const v = partesNoFuso(new Date(proximaVirada(agoraMs)), fuso);
  const modo = cota.nivel === 'critico' ? ' Já estou só respondendo quem me chama.' : ' Parei de puxar assunto, para durar mais.';
  return `A cota do YouTube de hoje chegou a ${pct}%.${resta}${modo} Quando ela acabar eu saio do chat e te aviso; ela zera às ${v.hora}h${v.minuto ? String(v.minuto).padStart(2, '0') : ''}.`;
}
const SAIDAS_VALEM_MS = 48 * 3_600_000;
const SAIDAS_MAX = 20;
const RE_VIDEO_ID = /^[\w-]{11}$/;

const TEXTOS = Object.freeze({
  'link-invalido': 'Esse link não parece de uma live do YouTube.',
  'host-nao-permitido': 'Só aceito link do youtube.com ou youtu.be.',
  'sem-video': 'Não achei o vídeo nesse link. Mande o link da live (youtube.com/watch?v=... ou /live/...).',
  'ja-esta-numa-live': 'Já estou numa live. Mande "sai da live" antes.',
  'video-nao-encontrado': 'Não achei esse vídeo (ele é privado?). Use uma live pública ou não listada.',
  'nao-e-live': 'Esse vídeo não é uma transmissão ao vivo.',
  'live-acabou': 'Essa live já acabou.',
  'sem-chat': 'Não achei o chat: a live ainda não começou ou o chat está desligado.',
  'cota-esgotada': 'A cota diária da API do YouTube acabou. Ela volta à meia-noite do horário do Pacífico.',
  'nao-autenticado': 'O YouTube recusou a autorização. Rode scripts/youtube-autorizar.mjs de novo.',
  'sem-credencial': 'Falta a autorização do canal. Rode scripts/youtube-autorizar.mjs (veja docs/guias/GUIA_YOUTUBE_LIVE.md).',
  'sem-permissao': 'O YouTube negou o acesso (permissão, API desligada no projeto ou conta bloqueada).',
  'falha-temporaria': 'Não consegui falar com o YouTube agora. Tente de novo daqui a pouco.',
});
const MOTIVO_DA_PARADA = Object.freeze({
  removida: 'o YouTube recusou meu acesso ao chat (removida, silenciada, banida ou sem permissão)',
  cota_esgotada: 'a cota diária da API do YouTube acabou',
  erro_permanente: 'deu um erro que não passa sozinho',
});

/** Fala de chegada no chat (pedido do dono): frases fixas, uma sorteada a cada entrada. */
export const SAUDACOES_DA_LIVE = Object.freeze(['Cheguei, galera!', 'Cheguei, galera! Bora de live?', 'Oi, galera, cheguei!']);
/** Despedida no chat ao sair (pedido do dono, fim do tempo declarado ou desligamento limpo): frases fixas e curtas, uma sorteada. Nunca em saída por erro, queda ou live encerrada. */
export const DESPEDIDAS_DA_LIVE = Object.freeze(['Tô indo nessa, galera! Valeu pela companhia 💜', 'Fui! Até a próxima live 👋', 'Tchau, galera! Foi ótimo estar aqui com vocês 💜', 'Já vou indo, pessoal! Obrigada pela companhia 👋', 'Até mais, galera! Cuidem-se 💜']);
/** Prazo da despedida: passou disto, ela é abandonada e a saída/desligamento segue. */
export const PRAZO_DA_DESPEDIDA_MS = 3000;
const TEXTOS_DO_FALAR = Object.freeze({
  'nao-esta-numa-live': 'Não estou em nenhuma live agora. Para entrar: entra na live <link>',
  'ia-indisponivel': 'NÃO mandei nada no chat: não consegui escrever a mensagem agora (a IA está indisponível). Tente de novo daqui a pouco.',
  'ia-falhou': 'NÃO mandei nada no chat: não consegui escrever a mensagem agora (a IA falhou ou a resposta não passou nos filtros). Tente de novo.',
  cota: 'NÃO mandei nada no chat: a cota da API do YouTube não deixa mais mensagens agora.',
  'texto-invalido': 'NÃO mandei nada no chat: a mensagem que escrevi não passou nos filtros do chat. Tente de novo.',
  'texto-proibido': 'NÃO mandei nada no chat: a mensagem que escrevi não passou nos filtros do chat. Tente de novo.',
  repetida: 'NÃO mandei nada no chat: ia ficar igual a algo que já falei. Peça de outro jeito.',
  'envio-falhou': 'NÃO mandei nada no chat: o YouTube recusou o envio.',
  'nao-e-o-dono': 'Só o dono pode mandar a Yui falar no chat da live.',
  'canal-nao-permitido': 'Esse pedido só vale na DM ou no app.',
});
const ESPERAS_DO_FALAR = new Set(['intervalo-minimo', 'modo-lento', 'limite-por-minuto', 'teto-de-mensagens', 'limite-de-pedidos']);

/**
 * Os códigos FIXOS do "último erro" que o painel mostra (GET /v1/admin/live): os da entrada (TEXTOS), os das paradas (MOTIVO_DA_PARADA), os do adaptador e
 * os do laço. Qualquer outro vira "outro": nenhum texto de erro, do YouTube ou do chat sai daqui.
 */
export const CODIGOS_DE_ERRO_DA_LIVE = Object.freeze([
  ...Object.keys(TEXTOS), ...Object.keys(MOTIVO_DA_PARADA),
  'leituras-falharam', 'nao-escreve', 'desligado', 'cancelada', 'sem-canal-da-yui', 'chat-desligado', 'base-invalida', 'nao-esta-numa-live', 'outro',
]);
const codigoDeErro = (c) => (CODIGOS_DE_ERRO_DA_LIVE.includes(c) ? c : 'outro');

/**
 * @param {{ env?: object, ai?: object, avisarDono: (texto: string) => Promise<unknown>, ehDono: (id: string) => boolean, logger?: object, agora?: () => number,
 *   baseUrl?: string, tokenUrl?: string, fetchImpl?: typeof fetch, config?: object, agendar?: Function, cancelar?: Function,
 *   fluxo?: { endereco?: string, credenciais?: any, carregarGrpc?: Function, agendar?: Function, cancelar?: Function, agora?: Function } }} o
 * `fluxo` (opções do leitor em fluxo, para os testes): sem ele, o fluxo só vale com o endereço padrão da API do Google (com um `baseUrl` de teste a leitura é sempre a consulta, e nada sai da máquina).
 */
export function criarServicoDaLive({
  env = process.env, ai, avisarDono, ehDono, logger = console, agora = Date.now, baseUrl = BASE_PADRAO, tokenUrl = null, fetchImpl = globalThis.fetch, config = {}, fluxo: fluxoCfg = null,
  agendar = (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; }, cancelar = clearTimeout,
  prazoDaDespedidaMs = PRAZO_DA_DESPEDIDA_MS, agendarLimite = (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; }, cancelarLimite = clearTimeout,
  memoria = () => process.memoryUsage().rss,
  relatarGasto = (unidades) => { orcamentoDoProcesso()?.gastarDono(unidades); }, // E3.1: cada gasto do dono também é anotado no orçamento do dia (sem orçamento no processo, não faz nada)
} = {}) {
  const marca = arquivoDaMarca(env);
  const arquivo = arquivoDaCredencial(env);
  let adaptador = null;
  let composto = null; // o cliente composto (fluxo com reserva na consulta)
  let canalDoAdaptador = null;
  let titulo = '';
  let timer = null;
  let timerDoAviso = null;
  let geracao = 0; // muda a cada entrar/sair/parar: um laço antigo nunca continua
  let entrando = false;
  // Para o painel (só leitura): quando entrou na live atual, os contadores do adaptador naquela hora (os números do painel são DESTA live) e o último erro
  // como código fixo com a hora. Nada disso leva texto do chat, nome de quem escreveu nem texto de erro.
  let desdeEm = null;
  let baseDosContadores = null;
  let ultimoErro = null;
  // Medição (E3.0, só números, em memória): as métricas do fluxo desta live, o retrato de antes (memória e unidades) e o resumo da última live que acabou.
  let medicao = null; // { metricas, desdeMs, usadoAntes, rssAntes }
  let ultimaMedicao = null;
  const anotarErro = (codigo) => { ultimoErro = { codigo: codigoDeErro(codigo), em: agora() }; };

  const avisar = async (texto) => {
    try { return (await avisarDono(texto)) !== false; } catch { logger.warn?.('[Live] não consegui avisar o dono.'); return false; }
  };
  const apagarMarca = () => { try { fs.rmSync(marca, { force: true }); } catch { /* */ } };
  const arquivoSaidas = arquivoDasSaidas(env);
  /** { ok, itens }: arquivo ausente = lista vazia; ilegível = ok:false (falha fechada: na dúvida a Yui não entra sozinha). */
  function lerSaidas() {
    let texto;
    try { texto = fs.readFileSync(arquivoSaidas, 'utf8'); } catch (e) { return e?.code === 'ENOENT' ? { ok: true, itens: [] } : { ok: false, itens: [] }; }
    try {
      const d = JSON.parse(texto);
      if (!Array.isArray(d?.itens)) return { ok: false, itens: [] };
      return { ok: true, itens: d.itens.filter((x) => x && RE_VIDEO_ID.test(String(x.v)) && Number.isFinite(x.em) && agora() - x.em < SAIDAS_VALEM_MS) };
    } catch { return { ok: false, itens: [] }; }
  }
  const foiTirado = (videoId) => { const l = lerSaidas(); return !l.ok || l.itens.some((x) => x.v === videoId); };
  function marcarSaida(videoId) {
    if (!RE_VIDEO_ID.test(String(videoId ?? ''))) return;
    try {
      const itens = [...lerSaidas().itens.filter((x) => x.v !== videoId), { v: videoId, em: agora() }].slice(-SAIDAS_MAX);
      fs.mkdirSync(path.dirname(arquivoSaidas), { recursive: true });
      fs.writeFileSync(arquivoSaidas, JSON.stringify({ itens }));
    } catch { logger.warn?.('[Live] não consegui guardar a live da qual me tiraram.'); }
  }
  // A live em que ela entrou SOZINHA (entrada automática do dono), com a geração do laço: qualquer entrar/sair/parar muda a geração e a marca deixa de valer.
  let entradaAutomatica = null;
  const ehEntradaAutomatica = () => entradaAutomatica !== null && entradaAutomatica.geracao === geracao;
  const gravarMarca = (aviso) => {
    try {
      fs.mkdirSync(path.dirname(marca), { recursive: true });
      fs.writeFileSync(marca, JSON.stringify({ em: new Date(agora()).toISOString(), ...(aviso ? { aviso } : {}), ...(ehEntradaAutomatica() ? { auto: true } : {}) }));
    } catch { logger.warn?.('[Live] não consegui gravar a marca da live.'); }
  };
  let timerDoLimite = null; // o fim do tempo declarado em "por N horas" (relógio próprio, fora da fila do laço)
  /** O retrato de agora da medição desta live (só números), ou null se não há live medida. */
  function retratoDaMedicao() {
    if (!medicao) return null;
    let usadoAgora = null;
    try { usadoAgora = adaptador?.retrato().cota.usado ?? null; } catch { /* sem cota */ }
    let rssAgora = null;
    try { rssAgora = memoria(); } catch { /* sem medida de memória */ }
    return resumoDaLive({ desdeMs: medicao.desdeMs, agoraMs: agora(), usadoAntes: medicao.usadoAntes, usadoAgora, rssAntes: medicao.rssAntes, rssAgora, fluxo: medicao.metricas.resumo(), moderacao: medicao.marca.resumo() });
  }
  /** A live acabou (por qualquer motivo): guarda o resumo (números), escreve uma linha no log e, só com YUI_LIVE_RESUMO_DM=true, manda ao dono. Nunca lança. */
  function fecharMedicao() {
    try {
      if (medicao) composto?.fechar(); // a última conexão aberta entra na medição (código FECHADO)
      if (medicao && cotaDaLive) guardarCota(cotaDaLive, { ja: true });
      const r = retratoDaMedicao();
      medicao = null;
      if (!r) return;
      ultimaMedicao = r;
      const texto = textoDoResumo(r);
      logger.info?.(`[Live] resumo: ${r.duracaoS} s; ${texto}`);
      if (String(env?.YUI_LIVE_RESUMO_DM ?? 'false').trim().toLowerCase() === 'true') void avisar(`Resumo da live (só números): ${Math.round(r.duracaoS / 60)} min; ${texto}.`);
    } catch { medicao = null; }
  }
  // ── a cota do dia: sobrevive ao reinício do cérebro e avisa antes de acabar ──
  const cotaEmDisco = arquivoDaCota(env);
  let cotaGravadaEm = 0;
  const lerCotaDoDia = () => { try { return JSON.parse(fs.readFileSync(cotaEmDisco, 'utf8')); } catch { return null; } };
  function guardarCota(cota, { ja = false } = {}) {
    if (!ja && agora() - cotaGravadaEm < COTA_GRAVA_MS) return;
    cotaGravadaEm = agora();
    try {
      const { dia, usado } = cota.retrato();
      fs.mkdirSync(path.dirname(cotaEmDisco), { recursive: true });
      writeJsonAtomic(cotaEmDisco, { dia, usado });
    } catch { logger.warn?.('[Live] não consegui guardar a conta da cota.'); }
  }
  let cotaDaLive = null; // a cota criada por este serviço (a injetada por quem chama não é gravada)
  let cotaAvisada = { dia: null, nivel: null };
  /** Depois de cada rodada: passou de 70% ou de 90%? Uma DM por nível, por dia da cota. Nunca lança nem segura o laço. */
  function conferirCota() {
    try {
      if (adaptador?.estado !== 'ouvindo') return;
      const { cota } = adaptador.retrato();
      if (cota.nivel !== 'atencao' && cota.nivel !== 'critico') return;
      if (cotaAvisada.dia === cota.dia && (cotaAvisada.nivel === 'critico' || cotaAvisada.nivel === cota.nivel)) return;
      cotaAvisada = { dia: cota.dia, nivel: cota.nivel };
      const ms = medicao ? agora() - medicao.desdeMs : 0;
      const gasto = medicao ? cota.usado - medicao.usadoAntes : 0;
      const porHora = ms >= RITMO_MINIMO_MS && gasto > 0 ? (gasto / ms) * 3_600_000 : null;
      logger.info?.(`[Live] cota em ${cota.nivel}: ${cota.usado} unidades usadas, ${cota.restante} livres.`);
      void avisar(textoDaCota({ cota, porHora, agoraMs: agora(), fuso: fusoDoDono(env) }));
    } catch { /* o aviso nunca derruba a live */ }
  }
  /** Quantas horas cabem de verdade: as do ritmo escolhido, descontado o que o dia já gastou (de meia em meia hora). */
  function horasQueCabem(cabemHoras, cota) {
    const total = cota.usado + cota.restante;
    if (!(total > 0)) return cabemHoras;
    return Math.min(cabemHoras, Math.round((cabemHoras * cota.restante * 2) / total) / 2);
  }

  const pararLaco = () => { geracao += 1; if (timer) cancelar(timer); if (timerDoAviso) cancelar(timerDoAviso); if (timerDoLimite) cancelarLimite(timerDoLimite); timer = null; timerDoAviso = null; timerDoLimite = null; composto?.fechar(); };

  /**
   * O tchau no chat, só com a live em andamento (sair por erro, queda ou live encerrada nunca passa por aqui). Com prazo curto: se o YouTube demorar ou falhar, devolve false e quem
   * chamou segue saindo/desligando; a causa só vai ao log (códigos, nunca texto do chat). @returns {Promise<boolean>} true só com o envio confirmado.
   */
  async function despedida() {
    if (!adaptador || adaptador.estado !== 'ouvindo') return false;
    const texto = DESPEDIDAS_DA_LIVE[Math.floor(Math.random() * DESPEDIDAS_DA_LIVE.length)];
    let t = null;
    const prazo = new Promise((resolve) => { t = setTimeout(() => resolve('prazo'), prazoDaDespedidaMs); t.unref?.(); });
    try {
      const r = await Promise.race([adaptador.despedir(texto).catch(() => false), prazo]);
      if (r === 'prazo') { logger.warn?.('[Live] despedida: estourou o prazo.'); return false; }
      if (r !== true) logger.warn?.('[Live] despedida: não foi enviada.');
      return r === true;
    } catch { return false; } finally { clearTimeout(t); }
  }

  /** A marca (com o texto do aviso) só é apagada quando o dono recebe: até lá tenta de novo, e a próxima subida também. */
  async function entregarAviso(texto, minha, tentativa = 1) {
    if (minha !== geracao) return;
    if (await avisar(texto)) { if (minha === geracao) apagarMarca(); return; }
    if (tentativa < AVISO_TENTATIVAS && minha === geracao) timerDoAviso = agendar(() => entregarAviso(texto, minha, tentativa + 1), AVISO_ESPERA_MS);
  }
  const notificar = (texto) => { gravarMarca(texto); return entregarAviso(texto, geracao); };

  /**
   * O cliente que o adaptador usa: buscar a live e escrever vão pela API de sempre (REST); LER vai pelo fluxo (gRPC) e, se ele falhar de um jeito que não passa
   * (FLUXO_INDISPONIVEL), troca para a consulta REST até o fim DESSA live, sem sair do chat. `iniciar` vale por live: cria o leitor novo e escolhe o modo.
   */
  function criarClienteComposto({ rest, obterToken }) {
    let leitor = null;
    let modo = 'consulta'; // 'fluxo' | 'consulta' | 'reserva' (o fluxo falhou)
    let desde = 0;
    let ultimaPublicacao = 0; // a mensagem mais nova que o fluxo entregou (ms)
    let conexaoExtra = false; // a conexão que falhou e levou à troca foi aberta: a cota conta uma vez a mais
    let trocou = false; // a 1ª leitura da consulta, logo depois da troca, começa do zero e descarta o que o fluxo já tinha entregado
    const publicada = (m) => { const t = Date.parse(m?.snippet?.publishedAt ?? ''); return Number.isFinite(t) ? t : null; };
    return {
      buscarLive: (v) => rest.buscarLive(v),
      enviarMensagem: (a) => rest.enviarMensagem(a),
      async lerMensagens(args) {
        const l = leitor;
        if (l) {
          try {
            const p = await l.lerMensagens(args);
            if (leitor === l) for (const m of p.mensagens) ultimaPublicacao = Math.max(ultimaPublicacao, publicada(m) ?? 0);
            return p;
          } catch (e) {
            if (!(e instanceof ErroYoutube) || e.code !== 'FLUXO_INDISPONIVEL') throw e;
            if (leitor !== l) return { mensagens: [], proximaPagina: null, intervaloMs: 1000, novaConexao: false }; // a live acabou ou mudou durante a espera: não mexe no estado da outra
            logger.warn?.(`[Live] reserva:${String(e.reason ?? e.code).slice(0, 40)}`);
            l.fechar();
            leitor = null;
            modo = 'reserva';
            trocou = true;
            conexaoExtra = e.novaConexao === true;
          }
        }
        if (!trocou) return rest.lerMensagens(args);
        // só depois de a 1ª leitura da reserva dar certo é que a troca está feita (se falhar, a próxima tentativa continua sem o token do gRPC e com o filtro do histórico)
        const p = await rest.lerMensagens({ ...args, pageToken: null });
        trocou = false;
        const corte = Math.max(ultimaPublicacao, desde);
        const extra = conexaoExtra;
        conexaoExtra = false;
        return { ...p, ...(extra ? { conexaoExtra: true } : {}), mensagens: p.mensagens.filter((m) => (publicada(m) ?? Infinity) > corte) };
      },
      /** Nova live: fecha o leitor da anterior e prepara o desta. @param {{ fluxo: boolean, pausaMs?: number }} o */
      iniciar({ fluxo: usarFluxo, pausaMs, metricas = null }) {
        leitor?.fechar();
        leitor = null;
        trocou = false;
        ultimaPublicacao = 0;
        desde = agora();
        modo = usarFluxo ? 'fluxo' : 'consulta';
        if (usarFluxo) {
          leitor = criarLeitorEmFluxo({ obterToken, pausaMs, log: (c) => logger.info?.(`[Live] ${c}`), metricas, ...(fluxoCfg ?? {}) });
        }
      },
      fechar() { leitor?.fechar(); leitor = null; },
      modo: () => modo,
    };
  }

  function criar(canalId) {
    if (adaptador && canalDoAdaptador === canalId) return adaptador; // o contador de cota do dia fica com o adaptador
    canalDoAdaptador = canalId;
    const ligado = youtubeLigado(env);
    const obterToken = criarObterToken({ arquivo, tokenUrl: tokenUrl ?? hostsDoGoogle().token, fetchImpl, agora });
    const bruto = criarClienteComposto({ rest: criarClienteYoutube({ ligado, obterToken, baseUrl, fetchImpl }), obterToken });
    // A medição da marca de moderadora (só números; nada do que a live faz muda): olha o lote que o leitor entrega e anota o instante da primeira fala, logo antes do envio.
    composto = {
      ...bruto,
      async lerMensagens(args) { const p = await bruto.lerMensagens(args); try { medicao?.marca.mensagens(p?.mensagens); } catch { /* a medição nunca derruba a leitura */ } return p; },
      enviarMensagem(args) { try { medicao?.marca.vaiFalar(); } catch { /* idem */ } return bruto.enviarMensagem(args); },
    };
    if (!config.cotaInjetada && !cotaDaLive) cotaDaLive = criarCota({ agora, inicial: lerCotaDoDia(), ...(config.cota ?? {}) });
    adaptador = criarAdaptadorYoutube({
      ligado,
      cliente: composto,
      cerebro: criarPonteDoCerebro({ ...(ai ? { ai } : {}), agora }),
      agora,
      avisarDono: ({ evento }) => { anotarErro(evento); return notificar(`Saí da live: ${MOTIVO_DA_PARADA[evento] ?? 'algo deu errado'}.`); },
      proibido: temPalavraProibida,
      log: (codigo) => logger.info?.(`[Live] ${codigo}`),
      config: { ...PADROES_DA_LIVE, ...config, canalDaYui: canalId, cotaInjetada: config.cotaInjetada ?? cotaComRelato(cotaDaLive, (n) => { try { relatarGasto(n); } finally { guardarCota(cotaDaLive); } }) },
    });
    return adaptador;
  }

  function laco(minha, ms, quebras = 0) {
    timer = agendar(async () => {
      if (minha !== geracao) return;
      let r;
      try {
        r = await adaptador.passo();
      } catch (e) {
        logger.warn?.(`[Live] a rodada falhou (${String(e?.code ?? e?.name ?? 'erro').slice(0, 40)}).`);
        if (minha !== geracao) return;
        if (quebras < 4) { laco(minha, 30_000, quebras + 1); return; }
        anotarErro('leituras-falharam');
        desdeEm = null;
        fecharMedicao();
        composto?.fechar();
        adaptador.sair({ canal: 'app', papel: 'dono' });
        await notificar('Saí da live: as leituras do chat falharam várias vezes seguidas.');
        return;
      }
      if (minha !== geracao) return;
      if (r.proximoEmMs !== null) { conferirCota(); laco(minha, r.proximoEmMs); return; }
      fecharMedicao();
      composto?.fechar(); // a live acabou ou o adaptador parou: nada de conexão aberta
      if (adaptador.estado === 'encerrada') await notificar('A live acabou e eu saí do chat.'); // as outras paradas o adaptador já avisou
    }, ms);
  }

  async function entrar(link, canal, horas) {
    if (entrando) return 'Já estou tentando entrar. Um instante.';
    const lida = lerCredencial(arquivo);
    if (!lida.ok) { anotarErro('sem-credencial'); return TEXTOS['sem-credencial']; }
    entrando = true;
    try {
      const ad = criar(lida.dados.canalId);
      const ritmo = ritmoDaLive(horas);
      const usarFluxo = leituraEscolhida(env) === 'fluxo' && (fluxoCfg !== null || baseUrl === BASE_PADRAO);
      const r = await ad.entrar({ link, canal, papel: 'dono', intervaloLeituraMs: ritmo.segundos * 1000 });
      if (!r.ok) { anotarErro(r.codigo); return TEXTOS[r.codigo] ?? 'Não consegui entrar na live.'; }
      pararLaco();
      fecharMedicao(); // uma live anterior que tenha ficado sem fechar a medição
      const metricas = criarMetricasDoFluxo({ agora });
      composto.iniciar({ fluxo: usarFluxo, pausaMs: ritmo.fluxo.pausaMs, metricas });
      titulo = r.titulo;
      desdeEm = agora();
      const marca = criarMedicaoDaMarca({ agora });
      marca.definirConta(lida.dados.canalId);
      medicao = { metricas, marca, desdeMs: desdeEm, usadoAntes: ad.retrato().cota.usado, rssAntes: (() => { try { return memoria(); } catch { return null; } })() };
      const c = ad.retrato().contadores;
      baseDosContadores = { lidas: c.lidas, respondidas: c.respondidas, espontaneas: c.espontaneas };
      gravarMarca();
      await ad.saudar(SAUDACOES_DA_LIVE[Math.floor(Math.random() * SAUDACOES_DA_LIVE.length)]);
      if (ad.estado !== 'ouvindo') { anotarErro('nao-escreve'); desdeEm = null; fecharMedicao(); composto.fechar(); return 'Entrei no chat, mas o YouTube não me deixou escrever e eu saí. Confira se a conta pode falar nesse chat.'; }
      laco(geracao, 0);
      if (horas > 0) {
        const minha = geracao;
        timerDoLimite = agendarLimite(() => { void fimDoTempo(minha, horas); }, Math.min(horas * 3_600_000, 2_000_000_000));
      }
      const cabem = horasQueCabem(usarFluxo ? ritmo.fluxo.cabemHoras : ritmo.cabemHoras, ad.retrato().cota);
      const abertura = `Entrei no chat da live${titulo ? ` "${titulo}"` : ''}. Respondo quando me chamarem pelo nome.`;
      if (!usarFluxo) return `${abertura} Leio o chat a cada ${ritmo.segundos} s, o que dá para cerca de ${String(cabem).replace('.', ',')} h${horas > cabem ? `; as ${horas} h que você disse podem estourar a cota antes do fim` : ''}. Para parar: "sai da live".`;
      return `${abertura} Leio o chat em fluxo (quase em tempo real), o que dá para cerca de ${String(cabem).replace('.', ',')} h${horas > cabem ? `; as ${horas} h que você disse podem estourar a cota antes do fim` : ''}. Se o fluxo falhar, passo para a consulta (a cada ${ritmo.segundos} s). Para parar: "sai da live".`;
    } finally {
      entrando = false;
    }
  }

  /** O tempo declarado ("por N horas") acabou: tchau no chat, sai e avisa o dono. */
  async function fimDoTempo(minha, horas) {
    if (minha !== geracao) return;
    timerDoLimite = null;
    const enviada = await despedida();
    if (minha !== geracao) return;
    const videoAtual = adaptador?.retrato().videoId ?? null;
    const r = adaptador?.sair({ canal: 'app', papel: 'dono' });
    if (r?.ok) marcarSaida(videoAtual);
    fecharMedicao();
    pararLaco();
    apagarMarca();
    desdeEm = null;
    if (!r?.ok) return;
    await avisar(`O tempo que você pediu (${horas} h) acabou: ${enviada ? 'mandei um tchau no chat e ' : 'não consegui mandar o tchau no chat, mas '}saí da live.`);
  }

  /**
   * A live em que ela entrou SOZINHA terminou por pedido do dono: a resposta já diz que ela não volta; pedido feito fora da DM (pelo app) também vai à DM, porque a entrada foi avisada lá
   * (condição da Liz: entrada E saída avisadas por DM). As outras saídas (live acabou, YouTube recusou, cota, leituras falharam) já avisam o dono por DM. @returns {string} o complemento da resposta
   */
  function saidaDaEntradaAutomatica(eraAuto, canal, tituloDaLive) {
    if (!eraAuto) return '';
    if (canal !== 'discord_dm') void avisar(`Saí da sua live${tituloDaLive ? ` (${tituloDaLive})` : ''}, como você pediu pelo app. Não volto sozinha nessa live.`);
    return ' Não volto sozinha nessa live.';
  }

  async function sair(canal) {
    const videoAtual = adaptador?.retrato().videoId ?? null;
    const eraAuto = ehEntradaAutomatica() && entradaAutomatica.videoId === videoAtual;
    const tituloDaLive = titulo;
    if (!adaptador || adaptador.estado !== 'ouvindo') {
      const r = adaptador?.sair({ canal, papel: 'dono' }); // interrompida/procurando também saem; sem tchau (não está falando no chat)
      if (!r?.ok) return 'Não estou em nenhuma live.';
      marcarSaida(videoAtual);
      fecharMedicao();
      pararLaco();
      apagarMarca();
      desdeEm = null;
      return `Saí da live.${saidaDaEntradaAutomatica(eraAuto, canal, tituloDaLive)}`;
    }
    const enviada = await despedida();
    const r = adaptador?.sair({ canal, papel: 'dono' });
    if (!r?.ok) return 'Não estou em nenhuma live.';
    marcarSaida(videoAtual);
    fecharMedicao();
    pararLaco();
    apagarMarca();
    desdeEm = null;
    return `${enviada ? 'Saí da live. Mandei um tchau no chat.' : 'Saí da live. Não consegui mandar o tchau no chat.'}${saidaDaEntradaAutomatica(eraAuto, canal, tituloDaLive)}`;
  }

  /** O dono pediu para a Yui falar algo no chat da live: ela escreve com as palavras dela e a resposta diz só o que FOI enviado (ou que NÃO foi, e por quê). */
  async function falarNoChat(ideia, canal) {
    if (!adaptador || adaptador.estado !== 'ouvindo') return TEXTOS_DO_FALAR['nao-esta-numa-live'];
    let r;
    try { r = await adaptador.falar({ canal, papel: 'dono', ideia }); } catch { return TEXTOS_DO_FALAR['ia-falhou']; }
    if (r.ok) return `Mandei no chat da live: “${r.texto}”`;
    if (ESPERAS_DO_FALAR.has(r.codigo)) return `NÃO mandei nada no chat: acabei de falar e o chat tem limite de ritmo para eu não ser silenciada. Peça de novo em cerca de ${Math.max(1, Math.ceil((r.esperarMs ?? 0) / 1000))} s.`;
    if (r.codigo === 'envio-falhou') return `${TEXTOS_DO_FALAR['envio-falhou']} (motivo: ${String(r.motivo ?? 'erro').toLowerCase().slice(0, 40)}).`;
    return TEXTOS_DO_FALAR[r.codigo] ?? 'NÃO mandei nada no chat: algo deu errado.';
  }

  /**
   * O retrato para o painel (GET /v1/admin/live; só leitura, só o dono): estado, qual live (id e título), desde quando, mensagens lidas e respondidas DESTA live,
   * a cota do dia e o último erro como código fixo. NUNCA o texto de uma mensagem do chat nem o nome de quem escreveu (o adaptador nem guarda isso no retrato).
   */
  function painel() {
    const r = adaptador ? adaptador.retrato() : null;
    const ativo = Boolean(r?.ativo);
    const c = r?.contadores ?? {};
    const desta = (k) => Math.max(0, (Number(c[k]) || 0) - (Number(baseDosContadores?.[k]) || 0));
    return {
      ligado: youtubeLigado(env),
      estado: r?.estado ?? null,
      ativo,
      videoId: ativo ? r.videoId : null,
      titulo: ativo ? titulo : null,
      desde: ativo && desdeEm ? new Date(desdeEm).toISOString() : null,
      mensagens: baseDosContadores ? { lidas: desta('lidas'), respondidas: desta('respondidas'), espontaneas: desta('espontaneas') } : null,
      cota: r?.cota ? { dia: r.cota.dia, usado: r.cota.usado, limiteDiario: r.cota.limiteDiario, reserva: r.cota.reserva, restante: r.cota.restante, nivel: r.cota.nivel } : null,
      ultimoErro: ultimoErro ? { codigo: ultimoErro.codigo, em: new Date(ultimoErro.em).toISOString() } : null,
    };
  }

  function status() {
    if (!adaptador) return 'Não estou em nenhuma live (desde que liguei).';
    const r = adaptador.retrato();
    const onde = r.estado === 'ouvindo' ? `Estou na live${titulo ? ` "${titulo}"` : ''}.`
      : r.estado === 'interrompida' ? 'Parei por um problema e não estou em live.'
        : r.estado === 'procurando' ? 'Estou procurando o chat.' : 'Não estou em nenhuma live.';
    const espera = r.guarda?.esperaDoTetoMs > 0 ? ` Atingi o teto de mensagens; volto a responder em cerca de ${Math.ceil(r.guarda.esperaDoTetoMs / 60_000)} min.` : '';
    const med = r.ativo && medicao && (medicao.metricas.resumo().conexoes || medicao.marca.resumo().falou) ? textoDoResumo(retratoDaMedicao()) : '';
    return `${onde}${espera} Mensagens lidas: ${r.contadores.lidas}; respostas: ${r.contadores.respondidas}; assuntos puxados: ${r.contadores.espontaneas}.${r.ativo && LEITURA_NO_STATUS[composto?.modo()] ? ` ${LEITURA_NO_STATUS[composto.modo()]}` : ''} Cota de hoje contada por mim: ${r.cota.usado} de ${r.cota.limiteDiario} unidades.${med ? ` Medição (só números): ${med}.` : ''}`;
  }

  function avisarReinicio() {
    if (!youtubeLigado(env) || !fs.existsSync(marca)) return;
    let pendente = null;
    let auto = false;
    try { const m = JSON.parse(fs.readFileSync(marca, 'utf8')); pendente = m.aviso; auto = m.auto === true; } catch { /* marca sem texto */ }
    // entrou sozinha e a entrada automática continua ligada: ela VOLTA sozinha se a live ainda estiver no ar (conferência na subida da entrada automática)
    const padrao = auto && entradaDoDonoLigada(env)
      ? 'Reiniciei enquanto estava na sua live (entrada automática). Se ela ainda estiver no ar, volto sozinha em alguns minutos.'
      : 'Reiniciei enquanto estava numa live e NÃO voltei para ela. Se ainda quiser, mande "entra na live <link>" de novo.';
    const texto = typeof pendente === 'string' && pendente ? pendente : padrao;
    const minha = geracao;
    timerDoAviso = agendar(() => entregarAviso(texto, minha), 15_000);
  }

  return {
    /** Comando do dono. Quem chama já garantiu que é texto digitado em conversa privada; aqui o dono, o canal e a frase são conferidos de novo. */
    async rotear({ userId, texto, canal = 'discord_dm' } = {}) {
      const p = youtubeLigado(env) && ehDono(String(userId ?? '')) && (canal === 'discord_dm' || canal === 'app') ? pedidoDeLive(texto) : null;
      if (!p) return { handled: false };
      if (p.tipo === 'entrar') return { handled: true, text: await entrar(p.link, canal, p.horas) };
      if (p.tipo === 'falar') return { handled: true, text: await falarNoChat(p.ideia, canal) };
      return { handled: true, text: p.tipo === 'sair' ? await sair(canal) : status() };
    },
    /**
     * A ENTRADA AUTOMÁTICA do dono (YUI_LIVE_DONO_AUTO): a MESMA entrada de "entra na live <link>" (papel dono, pelo app), com o link da live do canal do dono.
     * Não entra se já está numa live nem se o dono a tirou dessa live (vale após reinício). @returns {Promise<{ ok: boolean, motivo?: string, titulo?: string }>}
     */
    async entrarAuto({ videoId } = {}) {
      if (!youtubeLigado(env)) return { ok: false, motivo: 'desligado' };
      if (!RE_VIDEO_ID.test(String(videoId ?? ''))) return { ok: false, motivo: 'formato' };
      if (entrando || (adaptador && ['ouvindo', 'procurando'].includes(adaptador.estado))) {
        return { ok: false, motivo: !entrando && adaptador.retrato().videoId === videoId ? 'ja-esta-nesta-live' : 'ja-esta-numa-live' };
      }
      if (foiTirado(videoId)) return { ok: false, motivo: 'tirada' };
      const inicio = agora();
      await entrar(`https://www.youtube.com/watch?v=${videoId}`, 'app', 0);
      if (adaptador?.estado === 'ouvindo' && adaptador.retrato().videoId === videoId) {
        entradaAutomatica = { videoId, geracao };
        gravarMarca(); // agora com a marca "entrou sozinha": depois de um reinício, o aviso diz que ela volta sozinha
        return { ok: true, titulo };
      }
      return { ok: false, motivo: ultimoErro && ultimoErro.em >= inicio ? ultimoErro.codigo : 'outro' };
    },
    /** Na subida: se havia uma live aberta quando o processo parou, avisa o dono (tentando de novo enquanto o Discord não volta). Nunca volta para ela. */
    avisarReinicio,
    /** Encerramento do processo: para o laço sem apagar a marca (a próxima subida avisa o dono). */
    parar() {
      const desligar = () => { fecharMedicao(); pararLaco(); adaptador?.desligar(); };
      if (!adaptador || adaptador.estado !== 'ouvindo') { desligar(); return Promise.resolve(false); }
      // desligamento limpo com a live em andamento: tchau no chat (com prazo curto) e só então para; quem chama pode esperar a promessa
      return despedida().then((enviada) => { desligar(); return enviada; }, () => { desligar(); return false; });
    },
    estado: () => adaptador?.estado ?? null,
    /** Só leitura, para o painel do dono (veja `painel` acima). */
    painel,
    /** A medição (só números): a da live em andamento e o resumo da última que acabou. */
    medicao: () => ({ atual: retratoDaMedicao(), ultima: ultimaMedicao }),
  };
}
