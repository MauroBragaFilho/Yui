// Yui Desktop e app do celular: as CONVERSAS no servidor, uma por conversa, com compactação automática (contrato: docs/fases/CONVERSAS_E_MOVEL.md, seções 1, 2 e 5).
//
// Cada conversa é um arquivo JSON em <DATABASE_DIR>/desktop-conversas/<id>.json (gravação atômica: tmp + rename). Guarda o texto INTEIRO das falas e das respostas e a trilha
// de ferramentas do turno (cada resultado cortado em 8 KB), para ela lembrar o que leu. No prompt, só as leituras mais recentes vão inteiras (RESULTADOS_INTEIROS_NO_PROMPT);
// as antigas vão só com o começo e um aviso para ler de novo. O arquivo gravado continua completo. Quando o histórico passa de 30% do orçamento (YUI_DESKTOP_CONTEXTO_TOKENS; ver FRACAO_DE_ALERTA), o servidor
// resume a parte antiga (o modelo, pela mesma rota do chat do dono) e mantém o trecho recente inteiro; sem modelo, ou se ele falhar, o corte de reserva descarta a parte antiga.
//
// Este módulo é PURO em relação ao resto do servidor: não chama IA nem auditoria sozinho (`resumir` é injetado) e tudo é injetável para teste (pasta, relógio, resumir).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ocultarSegredos } from './segredos.js';

// ───────────────────────── limites do contrato ─────────────────────────
export const ID_CONVERSA_RE = /^[0-9a-f]{12,32}$/;
export const MAX_CONVERSAS = 200;
export const MAX_ARQUIVO_BYTES = 4 * 1024 * 1024;
export const MAX_RESULTADO_BYTES = 8 * 1024; // cada resultado de ferramenta guardado na conversa
export const MAX_FALA = 32_000; // a maior fala aceita pela rota (modo agente); o chat sem ferramentas aceita 16 mil
export const TITULO_MAX = 60;
export const ORCAMENTO_PADRAO = 128_000; // YUI_DESKTOP_CONTEXTO_TOKENS (tokens)
export const DIAS_PADRAO = 30; // YUI_DESKTOP_CONVERSAS_DIAS
// O orçamento (128k tokens) é o do MODELO INTEIRO, e o histórico é só uma parte dele: o system (persona, memória, contexto do app), as definições de ferramentas e o
// turno atual (arquivos lidos agora) precisam do resto, e a janela das mensagens do modo agente é de 300 mil caracteres (YUI_DESKTOP_AGENTE_CONTEXTO_CHARS), que o
// ajustarJanela nunca corta no histórico. Por isso o histórico compacta cedo: a 30% do orçamento (~150 mil caracteres, metade da janela), o que dá perto de 80% do
// contexto total contando o resto; acima de 40% compacta ANTES do turno; e o trecho recente que fica inteiro é ~10% (~50 mil caracteres).
export const FRACAO_DE_ALERTA = 0.3; // compacta sozinho (depois da resposta) acima de 30% do orçamento
export const FRACAO_LIMITE = 0.4; // no começo de um turno novo, acima disto compacta antes de chamar o modelo
export const FRACAO_RECENTE = 0.1; // o trecho recente que fica inteiro
export const SAIDA_DO_RESUMO_TOKENS = 4096;
export const MAX_RESUMO_CHARS = 20_000;
export const MARCADOR_CORTADO = '\n[cortado]';
export const LINHA_PARTE_ANTIGA_CORTADA = '[parte antiga cortada]';
export const TEXTO_NADA_PARA_COMPACTAR = 'Nada para resumir ainda: o pedido original continua valendo; comece por ele.';
// As leituras ANTIGAS no prompt do modo agente (resultados de ferramenta guardados na conversa): as mais recentes vão inteiras até este total; daí para trás,
// só o começo e o aviso. 13/12 18:27: 27 leituras (~135 mil caracteres) iam inteiras a cada pedido, e nenhum modelo gratuito respondeu a tempo.
export const RESULTADOS_INTEIROS_NO_PROMPT = 32_000; // caracteres
export const INICIO_DO_RESULTADO_ANTIGO = 300; // caracteres
export const AVISO_DO_RESULTADO_ANTIGO = '[leitura antiga encurtada para caber no modelo; se precisar do conteúdo inteiro, chame a ferramenta de novo]';
const DIA_MS = 86_400_000;
const ENTRADA_DO_RESUMIDOR_MAX_BYTES = 600 * 1024; // o que vai ao modelo de uma vez (o resto mais antigo é omitido com aviso)
const RESULTADO_PARA_O_RESUMIDOR_BYTES = 3 * 1024;

const dataIso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const bytes = (s) => Buffer.byteLength(String(s ?? ''), 'utf8');

/** Corta `texto` em `max` bytes UTF-8 (sem partir um caractere) e põe o marcador. Sem corte, devolve igual. */
export function cortarTexto(texto, max) {
  const t = String(texto ?? '');
  if (bytes(t) <= max) return t;
  const b = Buffer.from(t, 'utf8');
  let fim = Math.max(0, max - bytes(MARCADOR_CORTADO));
  while (fim > 0 && (b[fim] & 0xc0) === 0x80) fim -= 1;
  return `${b.subarray(0, fim).toString('utf8')}${MARCADOR_CORTADO}`;
}

/** Um resultado antigo no prompt: o começo (sem partir emoji) e o aviso; o que já é curto fica igual. */
export function encurtarResultadoAntigo(texto) {
  if (typeof texto !== 'string' || texto.length <= INICIO_DO_RESULTADO_ANTIGO + AVISO_DO_RESULTADO_ANTIGO.length) return texto;
  let inicio = texto.slice(0, INICIO_DO_RESULTADO_ANTIGO);
  if (/[\uD800-\uDBFF]$/.test(inicio)) inicio = inicio.slice(0, -1);
  return `${inicio}…\n${AVISO_DO_RESULTADO_ANTIGO}`;
}

/** YUI_DESKTOP_CONTEXTO_TOKENS: 16000 a 2000000 (padrão 128000); inválido volta ao padrão. */
export function orcamentoDeContexto(env = process.env) {
  const n = Number.parseInt(String(env?.YUI_DESKTOP_CONTEXTO_TOKENS ?? '').trim(), 10);
  return Number.isInteger(n) && n >= 16_000 && n <= 2_000_000 ? n : ORCAMENTO_PADRAO;
}

/** YUI_DESKTOP_CONVERSAS_DIAS: 1 a 365 (padrão 30); inválido volta ao padrão. */
export function diasDeRetencao(env = process.env) {
  const n = Number.parseInt(String(env?.YUI_DESKTOP_CONVERSAS_DIAS ?? '').trim(), 10);
  return Number.isInteger(n) && n >= 1 && n <= 365 ? n : DIAS_PADRAO;
}

// ───────────────────────── estimativa de tokens ─────────────────────────

/** Os bytes de uma mensagem para a estimativa: o texto e as chamadas de ferramenta. */
function bytesDaMensagem(m) {
  return bytes(typeof m?.content === 'string' ? m.content : '') + (m?.tool_calls ? bytes(JSON.stringify(m.tool_calls)) : 0);
}
/** tokens = ceil(bytes UTF-8 / 4) do resumo e das mensagens. */
export function estimarTokensDaConversa(conv) {
  let total = bytes(conv?.resumo ?? '');
  for (const m of conv?.mensagens ?? []) total += bytesDaMensagem(m);
  return Math.ceil(total / 4);
}

// ───────────────────────── turnos e trecho recente ─────────────────────────

/** Os turnos: cada um começa numa mensagem `user`. Devolve [{ de, ate (exclusivo), bytes }]. Mensagens antes do primeiro `user` formam o primeiro turno. */
export function turnosDe(mensagens) {
  const lista = Array.isArray(mensagens) ? mensagens : [];
  const turnos = [];
  for (let i = 0; i < lista.length; i += 1) {
    if (lista[i]?.role === 'user' || !turnos.length) turnos.push({ de: i, ate: i + 1, bytes: 0 });
    const t = turnos[turnos.length - 1];
    t.ate = i + 1; t.bytes += bytesDaMensagem(lista[i]);
  }
  return turnos;
}

/**
 * Divide em parte antiga e trecho recente: os turnos mais novos que somam até ~10% do orçamento (FRACAO_RECENTE; nunca corta um turno ao meio; no mínimo o último turno).
 * @returns {{ antigas: object[], recentes: object[], turnosAntigos: number }}
 */
export function dividirConversa(mensagens, orcamento = ORCAMENTO_PADRAO) {
  const lista = Array.isArray(mensagens) ? mensagens : [];
  const turnos = turnosDe(lista);
  if (!turnos.length) return { antigas: [], recentes: [], turnosAntigos: 0 };
  const alvoBytes = Math.floor(orcamento * FRACAO_RECENTE) * 4;
  let acumulado = 0;
  let primeiro = turnos.length - 1;
  acumulado += turnos[primeiro].bytes;
  while (primeiro > 0 && acumulado + turnos[primeiro - 1].bytes <= alvoBytes) { primeiro -= 1; acumulado += turnos[primeiro].bytes; }
  const corte = turnos[primeiro].de;
  return { antigas: lista.slice(0, corte), recentes: lista.slice(corte), turnosAntigos: primeiro };
}

// ───────────────────────── o prompt do resumo ─────────────────────────

/** O prompt de sistema do resumo: próprio, em português, SEM a persona e SEM ferramentas. */
export const SISTEMA_DO_RESUMO = [
  'Você resume o início de uma conversa longa entre o Braga (o dono) e a Yui, uma assistente que trabalha com ele no computador e no servidor, para que a conversa continue sem perder o fio.',
  'Escreva em português do Brasil, em tópicos curtos e objetivos, só com fatos da conversa (nunca invente). Organize assim, pulando o que não houver:',
  '1. Objetivo e pedidos do Braga (o que ele quer e o que já pediu).',
  '2. Decisões tomadas.',
  '3. Arquivos e pastas lidos, com o que importa de cada um (caminho completo, trechos, nomes de funções, valores relevantes).',
  '4. O que foi feito (comandos rodados, arquivos criados ou alterados, resultados).',
  '5. O que falta fazer.',
  '6. Erros encontrados e como ficaram.',
  '7. Preferências ditas pelo Braga na conversa.',
  'Se houver um resumo anterior, incorpore tudo o que ainda vale nele. Não cumprimente, não explique o que está fazendo e não use as ferramentas: responda só com o resumo.',
].join('\n');

const rotulo = { user: 'Braga', assistant: 'Yui', tool: 'Resultado' };

/** Uma mensagem em texto para o modelo do resumo (resultado de ferramenta mais curto). */
function linhaParaOResumo(m) {
  if (m.role === 'tool') return `[Resultado de ferramenta] ${cortarTexto(ocultarSegredos(String(m.content ?? '')).texto, RESULTADO_PARA_O_RESUMIDOR_BYTES)}`;
  const partes = [];
  const texto = typeof m.content === 'string' ? m.content.trim() : '';
  if (texto) partes.push(`${rotulo[m.role] ?? m.role}: ${texto}`);
  for (const c of m.tool_calls ?? []) partes.push(`[Yui chamou ${c?.function?.name ?? 'ferramenta'}] ${cortarTexto(String(c?.function?.arguments ?? ''), 2 * 1024)}`);
  return partes.join('\n');
}

/** O texto do pedido de resumo: o resumo anterior e as mensagens antigas. Acima de ~600 KB omite as MAIS antigas (com aviso). */
export function montarPedidoDeResumo({ resumoAnterior = '', mensagens = [] } = {}) {
  const linhas = mensagens.map(linhaParaOResumo).filter(Boolean);
  let total = 0;
  let inicio = linhas.length;
  while (inicio > 0 && total + bytes(linhas[inicio - 1]) <= ENTRADA_DO_RESUMIDOR_MAX_BYTES) { inicio -= 1; total += bytes(linhas[inicio]) + 1; }
  const omitidas = inicio;
  return [
    resumoAnterior ? `RESUMO ANTERIOR (incorpore o que ainda vale):\n${resumoAnterior}` : 'Não há resumo anterior.',
    `MENSAGENS A RESUMIR:${omitidas ? `\n[${omitidas} mensagens ainda mais antigas foram omitidas por tamanho]` : ''}\n${linhas.slice(inicio).join('\n')}`,
    'Escreva agora o novo resumo.',
  ].join('\n\n');
}

// ───────────────────────── o armazenamento ─────────────────────────

const emVoo = new Map(); // `${pasta}|${id}` -> Promise da compactação em andamento (uma por conversa de cada vez, entre todas as instâncias do processo)

/** O título: a primeira fala, numa linha, até 60 caracteres. */
const tituloDe = (fala) => String(fala ?? '').replace(/\s+/g, ' ').trim().slice(0, TITULO_MAX);

/**
 * Cria o armazenamento das conversas.
 * @param {object} [o]
 * @param {string} [o.pasta]     a pasta dos arquivos; sem ela, <DATABASE_DIR ou ./database>/desktop-conversas (lida a cada chamada)
 * @param {object} [o.env]
 * @param {() => number} [o.agora]  relógio em ms
 * @param {(p: { sistema: string, usuario: string, deadlineAt: number }) => Promise<string>} [o.resumir]  o resumidor (sem ele, só o corte de reserva)
 */
export function criarConversas({ pasta = null, env = process.env, agora = () => Date.now(), resumir = null } = {}) {
  const dir = () => pasta ?? path.join(env?.DATABASE_DIR || path.join(process.cwd(), 'database'), 'desktop-conversas');
  const arquivo = (id) => path.join(dir(), `${id}.json`);
  const chaveVoo = (id) => `${path.resolve(dir())}|${id}`;
  const retencaoMs = () => diasDeRetencao(env) * DIA_MS;
  const expirada = (c) => agora() - (Number(c.atualizadaEm) || 0) > retencaoMs();

  function lerArquivo(id) {
    if (!ID_CONVERSA_RE.test(String(id))) return null;
    try {
      const c = JSON.parse(fs.readFileSync(arquivo(id), 'utf8'));
      if (!c || typeof c !== 'object' || c.id !== id || !Array.isArray(c.mensagens)) return null;
      return c;
    } catch { return null; }
  }
  function gravarArquivo(c) {
    fs.mkdirSync(dir(), { recursive: true });
    const alvo = arquivo(c.id);
    const tmp = `${alvo}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(c), { mode: 0o600 });
      fs.renameSync(tmp, alvo);
    } catch (err) { try { fs.rmSync(tmp, { force: true }); } catch { /* */ } throw err; }
  }
  const removerArquivo = (id) => { try { fs.rmSync(arquivo(id), { force: true }); } catch { /* */ } };
  const ids = () => { try { return fs.readdirSync(dir()).filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5)).filter((i) => ID_CONVERSA_RE.test(i)); } catch { return []; } };

  /** A conversa, ou null (inexistente ou vencida: a vencida é apagada). */
  function obter(id) {
    const c = lerArquivo(id);
    if (!c) return null;
    if (expirada(c)) { removerArquivo(c.id); return null; }
    return c;
  }

  /** Apaga as conversas sem uso há mais que a retenção. Devolve quantas. */
  function limpar() {
    let n = 0;
    for (const id of ids()) {
      const c = lerArquivo(id);
      if (!c || expirada(c)) { removerArquivo(id); n += 1; }
    }
    return n;
  }

  /** Mantém no máximo MAX_CONVERSAS: apaga a de `atualizadaEm` mais antiga (nunca a `poupar`). */
  function aparar(poupar) {
    const todos = ids();
    if (todos.length <= MAX_CONVERSAS) return;
    const itens = todos.map((id) => ({ id, em: lerArquivo(id)?.atualizadaEm ?? 0 })).filter((x) => x.id !== poupar).sort((a, b) => a.em - b.em);
    for (const x of itens.slice(0, todos.length - MAX_CONVERSAS)) removerArquivo(x.id);
  }

  /** Cabe em 4 MB? Senão corta os turnos mais antigos (inteiros) e acrescenta a linha neutra ao resumo; um turno só e ainda grande: encurta os resultados dele. */
  function caberNoArquivo(c) {
    let cortou = false;
    while (bytes(JSON.stringify(c)) > MAX_ARQUIVO_BYTES) {
      const turnos = turnosDe(c.mensagens);
      if (turnos.length > 1) { c.mensagens = c.mensagens.slice(turnos[1].de); cortou = true; continue; }
      c.mensagens = c.mensagens.map((m) => (typeof m.content === 'string' && bytes(m.content) > 1024 ? { ...m, content: cortarTexto(m.content, 1024) } : m));
      if (bytes(JSON.stringify(c)) > MAX_ARQUIVO_BYTES) { c.mensagens = c.mensagens.slice(-2); }
      break;
    }
    if (cortou && !String(c.resumo ?? '').includes(LINHA_PARTE_ANTIGA_CORTADA)) c.resumo = `${c.resumo ? `${c.resumo}\n` : ''}${LINHA_PARTE_ANTIGA_CORTADA}`;
    return c;
  }

  /** Uma mensagem da trilha de ferramentas, com o resultado (e os argumentos longos) cortados em 8 KB. */
  function limparDaTrilha(m, em, origem) {
    // o resultado de ferramenta guardado também sai sem segredo (a conversa fica no disco e volta ao modelo nos turnos seguintes)
    if (m.role === 'tool') return { role: 'tool', tool_call_id: String(m.tool_call_id ?? ''), content: cortarTexto(ocultarSegredos(typeof m.content === 'string' ? m.content : '').texto, MAX_RESULTADO_BYTES), em, origem };
    const chamadas = (m.tool_calls ?? []).map((c) => {
      const args = typeof c?.function?.arguments === 'string' ? c.function.arguments : '{}';
      const seguro = bytes(args) > MAX_RESULTADO_BYTES ? JSON.stringify({ cortado: cortarTexto(args, 2 * 1024) }) : args; // continua JSON válido para o provedor
      return { id: String(c?.id ?? ''), type: 'function', function: { name: String(c?.function?.name ?? ''), arguments: seguro } };
    });
    return { role: 'assistant', content: typeof m.content === 'string' && m.content ? m.content : null, tool_calls: chamadas, em, origem };
  }

  /**
   * Grava UM turno terminado: a fala, a trilha de ferramentas (assistant com tool_calls e tool) e a resposta. Cria a conversa se preciso.
   * @returns {{ conversa: object, criada: boolean }}
   */
  function anexarTurno(id, { origem = 'desktop', fala, trilha = [], resposta }) {
    if (!ID_CONVERSA_RE.test(String(id))) throw new Error('id de conversa inválido');
    const t = agora();
    const origemDaMensagem = origem === 'celular' ? 'celular' : 'desktop';
    let c = obter(id);
    const criada = !c;
    if (criada) {
      limpar();
      c = { id, titulo: tituloDe(fala), origem: origemDaMensagem, criadaEm: t, atualizadaEm: t, resumo: null, compactacoes: 0, mensagens: [] };
    }
    c.mensagens.push({ role: 'user', content: String(fala ?? '').slice(0, MAX_FALA), em: t, origem: origemDaMensagem });
    for (const m of trilha) {
      if (m && (m.role === 'tool' || (m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length))) c.mensagens.push(limparDaTrilha(m, t, origemDaMensagem));
    }
    c.mensagens.push({ role: 'assistant', content: String(resposta ?? ''), em: t, origem: origemDaMensagem });
    if (!c.titulo) c.titulo = tituloDe(fala);
    c.atualizadaEm = t;
    gravarArquivo(caberNoArquivo(c));
    if (criada) aparar(id);
    return { conversa: c, criada };
  }

  function apagar(id) {
    if (!lerArquivo(id)) return false;
    removerArquivo(id);
    return true;
  }
  /** "Esquecer tudo": apaga todas as conversas. Devolve quantas. */
  function apagarTodas() {
    let n = 0;
    for (const id of ids()) { removerArquivo(id); n += 1; }
    return n;
  }

  /** A lista para as telas: mais nova primeiro (já sem as vencidas). */
  function listar({ limite = 50 } = {}) {
    limpar();
    const max = Math.min(Math.max(Number.parseInt(limite, 10) || 50, 1), MAX_CONVERSAS);
    const itens = [];
    for (const id of ids()) {
      const c = lerArquivo(id);
      if (c) itens.push(c);
    }
    return itens.sort((a, b) => b.atualizadaEm - a.atualizadaEm).slice(0, max).map((c) => ({
      id: c.id, titulo: c.titulo, origem: c.origem, criadaEm: dataIso(c.criadaEm), atualizadaEm: dataIso(c.atualizadaEm),
      mensagens: contarFalas(c), compactada: (c.compactacoes ?? 0) > 0 || Boolean(c.resumo),
    }));
  }

  const aguardar = (id) => emVoo.get(chaveVoo(id)) ?? Promise.resolve(null);

  /**
   * Compacta a conversa (uma por vez por conversa: um pedido durante outro recebe a MESMA promessa). Parte antiga + resumo anterior -> resumo novo pelo modelo (`resumir`);
   * sem `resumir`, ou se ele falhar ou vier vazio, o corte de reserva.
   * @param {string} id
   * @param {object} [o]
   * @param {number} [o.orcamento]   tokens (padrão: YUI_DESKTOP_CONTEXTO_TOKENS)
   * @param {number} [o.minTurnosAntigos]  turnos fora do trecho recente para valer a pena (auto: 1; manual: 2)
   * @param {number} [o.prazoMs]     prazo do resumo pelo modelo
   * @param {Function} [o.resumir]   o resumidor desta chamada (vale no lugar do da criação)
   * @returns {Promise<{ resultado: 'ok'|'reserva'|'nada', antes: number, depois: number, resumo: string|null }>}
   */
  function compactar(id, { orcamento = orcamentoDeContexto(env), minTurnosAntigos = 1, prazoMs = 100_000, resumir: resumirDaChamada = null } = {}) {
    const chave = chaveVoo(id);
    if (emVoo.has(chave)) return emVoo.get(chave);
    const p = executarCompactacao(id, { orcamento, minTurnosAntigos, prazoMs, resumir: resumirDaChamada ?? resumir }).finally(() => { if (emVoo.get(chave) === p) emVoo.delete(chave); });
    emVoo.set(chave, p);
    return p;
  }

  async function executarCompactacao(id, { orcamento, minTurnosAntigos, prazoMs, resumir: fazerResumo }) {
    const c = obter(id);
    if (!c) return { resultado: 'nada', antes: 0, depois: 0, resumo: null };
    const antes = estimarTokensDaConversa(c);
    const { antigas, turnosAntigos } = dividirConversa(c.mensagens, orcamento);
    if (turnosAntigos < minTurnosAntigos || !antigas.length) return { resultado: 'nada', antes, depois: antes, resumo: c.resumo ?? null };
    const quantas = antigas.length;
    const primeira = JSON.stringify(antigas[0]);
    const ultima = JSON.stringify(antigas[quantas - 1]);
    let resumoNovo = null;
    let resultado = 'reserva';
    if (typeof fazerResumo === 'function') {
      try {
        const deadlineAt = Date.now() + prazoMs;
        let timer;
        const prazo = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('prazo do resumo')), prazoMs); timer.unref?.(); });
        let texto;
        try { texto = await Promise.race([Promise.resolve(fazerResumo({ sistema: SISTEMA_DO_RESUMO, usuario: montarPedidoDeResumo({ resumoAnterior: c.resumo ?? '', mensagens: antigas }), deadlineAt })), prazo]); } finally { clearTimeout(timer); }
        const limpo = typeof texto === 'string' ? texto.trim() : '';
        if (limpo) { resumoNovo = limpo.length > MAX_RESUMO_CHARS ? `${limpo.slice(0, MAX_RESUMO_CHARS)}${MARCADOR_CORTADO}` : limpo; resultado = 'ok'; }
      } catch { /* o corte de reserva cobre */ }
    }
    if (resultado !== 'ok') {
      const anterior = c.resumo ?? '';
      const seguro = anterior.length > MAX_RESUMO_CHARS ? anterior.slice(-MAX_RESUMO_CHARS) : anterior;
      resumoNovo = `${seguro ? `${seguro}\n` : ''}[${quantas} mensagens antigas foram removidas sem resumo]`;
    }
    // Aplica sobre a versão MAIS NOVA do arquivo (turnos podem ter sido gravados durante o resumo): tira só o prefixo que foi resumido. Conversa apagada = não ressuscita.
    const fresca = lerArquivo(id);
    if (!fresca || fresca.mensagens.length < quantas || JSON.stringify(fresca.mensagens[0]) !== primeira || JSON.stringify(fresca.mensagens[quantas - 1]) !== ultima) {
      return { resultado: 'nada', antes, depois: antes, resumo: c.resumo ?? null };
    }
    fresca.mensagens = fresca.mensagens.slice(quantas);
    fresca.resumo = resumoNovo;
    fresca.compactacoes = (fresca.compactacoes ?? 0) + 1;
    gravarArquivo(caberNoArquivo(fresca));
    return { resultado, antes, depois: estimarTokensDaConversa(fresca), resumo: resumoNovo };
  }

  /**
   * As mensagens que vão ao modelo (modo agente): o resumo como `system` curto e depois as mensagens, com a trilha de ferramentas. Os resultados mais recentes vão
   * inteiros até `inteiros` caracteres (o último sempre inteiro); os mais antigos, encurtados (encurtarResultadoAntigo). A conversa gravada não muda.
   */
  function mensagensParaOPrompt(c, { inteiros = RESULTADOS_INTEIROS_NO_PROMPT } = {}) {
    if (!c) return [];
    // também na leitura: conversa gravada antes dos segredos ocultos pode ter resultado com segredo
    const resultados = c.mensagens.map((m) => (m.role === 'tool' ? ocultarSegredos(m.content).texto : null));
    let primeiroInteiro = 0;
    let total = 0;
    let algum = false;
    for (let i = resultados.length - 1; i >= 0; i -= 1) {
      if (c.mensagens[i].role !== 'tool') continue;
      total += typeof resultados[i] === 'string' ? resultados[i].length : 0;
      if (algum && total > inteiros) { primeiroInteiro = i + 1; break; }
      algum = true;
    }
    const out = [];
    if (c.resumo) out.push({ role: 'system', content: `Resumo do início desta conversa (compactado): ${c.resumo}` });
    for (const [i, m] of c.mensagens.entries()) {
      if (m.role === 'tool') out.push({ role: 'tool', tool_call_id: m.tool_call_id, content: i < primeiroInteiro ? encurtarResultadoAntigo(resultados[i]) : resultados[i] });
      else if (m.role === 'assistant' && m.tool_calls?.length) out.push({ role: 'assistant', content: m.content ?? null, tool_calls: m.tool_calls });
      else out.push({ role: m.role, content: m.content });
    }
    return out;
  }
  /** Só as falas e respostas com texto (o chat sem ferramentas), no formato { role, content }. */
  function historicoDeTexto(c) {
    return (c?.mensagens ?? []).filter((m) => (m.role === 'user' || m.role === 'assistant') && !m.tool_calls?.length && typeof m.content === 'string' && m.content).map((m) => ({ role: m.role, content: m.content }));
  }
  /** O bloco de resumo para o chat sem ferramentas (que não aceita uma mensagem `system` no histórico). */
  const blocoDoResumo = (c) => (c?.resumo ? `Resumo do início desta conversa (compactado): ${c.resumo}` : '');

  /** Quando foi a última troca (ms): a mensagem mais nova, ou `atualizadaEm`. */
  function ultimaTrocaEm(c) {
    if (!c) return null;
    const ultima = [...c.mensagens].reverse().find((m) => Number.isFinite(m?.em));
    return ultima?.em ?? c.atualizadaEm ?? null;
  }

  return {
    obter, anexarTurno, apagar, apagarTodas, listar, limpar, compactar, aguardar,
    mensagensParaOPrompt, historicoDeTexto, blocoDoResumo, ultimaTrocaEm,
    tokens: estimarTokensDaConversa, orcamento: () => orcamentoDeContexto(env), pasta: dir,
  };
}

/** Quantas mensagens `user` + `assistant` com texto a conversa tem (a trilha de ferramentas não conta). */
export function contarFalas(c) {
  return (c?.mensagens ?? []).filter((m) => (m.role === 'user' || m.role === 'assistant') && !m.tool_calls?.length && typeof m.content === 'string' && m.content).length;
}

/** O que a rota de leitura devolve: só falas e respostas com texto; a trilha de ferramentas não sai. */
export function visaoDaConversa(c) {
  const iso = dataIso;
  return {
    id: c.id, titulo: c.titulo, origem: c.origem, criadaEm: iso(c.criadaEm), atualizadaEm: iso(c.atualizadaEm), resumo: c.resumo ?? null,
    mensagens: c.mensagens.filter((m) => (m.role === 'user' || m.role === 'assistant') && !m.tool_calls?.length && typeof m.content === 'string' && m.content)
      .map((m) => ({ role: m.role, texto: m.content, em: iso(m.em), origem: m.origem ?? c.origem })),
  };
}
