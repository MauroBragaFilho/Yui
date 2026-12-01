// Yui Desktop: o RESUMO DO DIA do que o agente fez no computador do dono (pedido do Braga, 30/11/2026).
// Uma DM por dia, às 21:00 no fuso do dono (YUI_FUSO), e a mesma coisa na hora quando o dono pede por conversa ("o que você fez hoje no Desktop", "resumo do Desktop", "resumo do app").
// A fonte é só o registro de decisões do autorizador (logs/desktop.jsonl, que já não guarda conteúdo: hashes) das últimas 24 h. O texto sai SEM caminho, parâmetro nem conteúdo:
// só contagens, os domínios visitados no navegador, as recusas em forma curta e os segredos ocultados (src/core/desktop/segredos.js; o rotas.js grava `segredos_ocultos` no mesmo registro).
//   YUI_DESKTOP_RESUMO_HORA   "21:00" (padrão), "H" ou "HH:MM"; "off" desliga o envio diário (o pedido por conversa continua valendo).
// Dia sem atividade: o agendamento não manda nada; o pedido por conversa responde que não houve.
import fs from 'node:fs';
import path from 'node:path';
import { fusoDoDono } from '../fuso.js';
import { ferramentaDoRegistro } from '../orquestracao/desktopAutorizar.js';

export const HORA_PADRAO_DO_RESUMO = '21:00';
export const JANELA_DO_RESUMO_MS = 24 * 60 * 60_000;
export const MAX_BYTES_DO_REGISTRO = 8 * 1024 * 1024; // o fim do arquivo: um dia movimentado cabe com folga
const MAX_DOMINIOS = 10;
const MAX_MOTIVOS = 3;

// ───────────────────────── horário ─────────────────────────

/** `YUI_DESKTOP_RESUMO_HORA` -> { cron, timezone, hour, minute } ou null (off). Valor ilegível cai no padrão (21:00). */
export function horarioDoResumoDoDesktop(env = process.env) {
  const bruto = String(env.YUI_DESKTOP_RESUMO_HORA ?? '').trim().toLowerCase();
  if (['off', 'false', '0', 'nao', 'não', 'desligado', 'desliga'].includes(bruto)) return null;
  const m = /^(\d{1,2})(?::(\d{2}))?$/.exec(bruto || HORA_PADRAO_DO_RESUMO);
  let hour = Number(m?.[1]); let minute = Number(m?.[2] ?? 0);
  if (!m || !(hour >= 0 && hour <= 23) || !(minute >= 0 && minute <= 59)) { [hour, minute] = HORA_PADRAO_DO_RESUMO.split(':').map(Number); }
  return { cron: `${minute} ${hour} * * *`, timezone: fusoDoDono(env), hour, minute };
}

// ───────────────────────── a leitura do registro ─────────────────────────

/** O texto do desktop.jsonl -> lista de objetos (linhas ilegíveis, como o começo cortado de uma leitura pelo fim do arquivo, ficam de fora). */
export function linhasDoRegistro(texto) {
  const out = [];
  for (const l of String(texto ?? '').split('\n')) {
    if (!l.startsWith('{')) continue;
    try { const o = JSON.parse(l); if (o && typeof o === 'object') out.push(o); } catch { /* linha cortada */ }
  }
  return out;
}

/** Lê o FIM do arquivo de registro (até 8 MB). Sem arquivo = ''. */
export function lerRegistroDoDesktop(env = process.env, raiz = process.cwd()) {
  const arquivo = env.YUI_DESKTOP_LOG || path.join(raiz, 'logs', 'desktop.jsonl');
  let fd;
  try {
    fd = fs.openSync(arquivo, 'r');
    const tam = fs.fstatSync(fd).size;
    const n = Math.min(tam, MAX_BYTES_DO_REGISTRO);
    const buf = Buffer.alloc(n);
    fs.readSync(fd, buf, 0, n, tam - n);
    return buf.toString('utf8');
  } catch { return ''; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* */ } }
}

// ───────────────────────── a montagem do texto (função pura) ─────────────────────────

const CATEGORIAS_DE_RECUSA = [
  [/rede interna|rede local|rede privada|link local|tailscale|computador da casa|\.ts\.net|multicast/i, 'rede interna'],
  [/segredo|credencial|chave ou credencial|\.env/i, 'segredo ou credencial'],
  [/gmail/i, 'Gmail'],
  [/localhost|este computador/i, 'endereço local no navegador'],
  [/evaluate|cdp|ação do navegador|navigate sem|navigate com url e path/i, 'ação proibida do navegador'],
  [/api de segurança|ampliar|admin/i, 'tentativa de mexer na segurança da Yui'],
  [/pasta da yui|yui desktop|yui\.guard|guarda do yui|protegido|pasta de dados|instala/i, 'pasta protegida (Yui ou app)'],
  [/pasta do sistema/i, 'pasta do sistema'],
  [/mcp|plugin/i, 'MCP ou plugin não liberado'],
  [/discord|só é autorizado pelo guarda|origem/i, 'origem não autorizada'],
  [/registro/i, 'ferramenta fora do registro'],
  [/cwd/i, 'pasta de trabalho inválida'],
  [/endereço|url/i, 'endereço inválido no navegador'],
  [/par[aâ]metros|ausente|inválid|grande demais/i, 'pedido malformado'],
];
/** O motivo bruto do autorizador (pode ter caminho) -> uma categoria curta e sem dados. */
export function categoriaDaRecusa(motivo) {
  const t = String(motivo ?? '');
  for (const [re, nome] of CATEGORIAS_DE_RECUSA) if (re.test(t)) return nome;
  return 'outros motivos';
}

const FAMILIAS_DE_LEITURA = new Set(['leitura']);
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const comContagem = (mapa, max) => [...mapa].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, max);

/**
 * Conta as últimas 24 h do registro e monta o texto. `linhas`: objetos do desktop.jsonl. Sem atividade: { vazio: true, texto: 'Sem atividade no Desktop nas últimas 24 h.' }.
 * @returns {{ vazio: boolean, texto: string, dados: object }}
 */
export function montarResumoDoDia(linhas, { agora = Date.now(), janelaMs = JANELA_DO_RESUMO_MS } = {}) {
  const fim = agora instanceof Date ? agora.getTime() : Number(agora);
  const inicio = fim - janelaMs;
  const sessoes = new Set();
  const n = { leituras: 0, escritas: 0, comandos: 0, outras: 0, navegacoes: 0, recusas: 0, segredos: 0 };
  const pedidas = new Set(); const aprovadas = new Set(); const negadas = new Set();
  const dominios = new Map(); const motivos = new Map(); const tiposDeSegredo = new Map();
  let atividade = false;
  for (const l of linhas ?? []) {
    const t = Date.parse(l?.ts);
    if (!Number.isFinite(t) || t < inicio || t > fim) continue;
    if (l.evento === 'segredos_ocultos') {
      atividade = true;
      n.segredos += Number.isFinite(Number(l.total)) ? Math.max(0, Math.round(Number(l.total))) : 0;
      for (const [tipo, q] of Object.entries(l.tipos && typeof l.tipos === 'object' ? l.tipos : {})) tiposDeSegredo.set(tipo, (tiposDeSegredo.get(tipo) ?? 0) + (Number(q) || 0));
      continue;
    }
    if (!['allow', 'ask', 'deny'].includes(l.decisao)) continue;
    atividade = true;
    if (l.sessaoHash) sessoes.add(String(l.sessaoHash));
    const aprovacao = l.aprovacaoId ? String(l.aprovacaoId) : null;
    if (l.decisao === 'ask') { if (aprovacao) pedidas.add(aprovacao); continue; }
    if (l.decisao === 'deny') {
      if (aprovacao) { negadas.add(aprovacao); continue; } // a resposta do dono entra em "Aprovações", não em "recusas"
      n.recusas += 1;
      const c = categoriaDaRecusa(l.motivo);
      motivos.set(c, (motivos.get(c) ?? 0) + 1);
      continue;
    }
    // allow (rodou, ou foi aprovada e rodou)
    if (aprovacao) aprovadas.add(aprovacao);
    const familia = ferramentaDoRegistro(String(l.ferramenta ?? ''));
    if (familia === 'navegador') {
      if (l.navegadorAcao === 'navigate' && l.navegadorDominio) { n.navegacoes += 1; const d = String(l.navegadorDominio).slice(0, 80); dominios.set(d, (dominios.get(d) ?? 0) + 1); }
    } else if (FAMILIAS_DE_LEITURA.has(familia)) n.leituras += 1;
    else if (familia === 'escrita') n.escritas += 1;
    else if (familia === 'comando') n.comandos += 1;
    else if (familia === 'mcp' || familia === 'subagente' || familia === 'plugin') n.outras += 1;
  }
  const dados = {
    conversas: sessoes.size, ...n, pedidas: pedidas.size, aprovadas: aprovadas.size, negadas: negadas.size,
    semResposta: [...pedidas].filter((id) => !aprovadas.has(id) && !negadas.has(id)).length,
    dominios: comContagem(dominios, MAX_DOMINIOS), motivos: comContagem(motivos, MAX_MOTIVOS), tiposDeSegredo: comContagem(tiposDeSegredo, 8),
  };
  if (!atividade) return { vazio: true, texto: 'Sem atividade no Desktop nas últimas 24 h.', dados };
  const out = ['Resumo do Desktop (últimas 24 h)'];
  out.push(`- ${plural(dados.conversas, 'conversa', 'conversas')}`);
  const feitos = [plural(n.leituras, 'leitura', 'leituras'), plural(n.escritas, 'escrita ou edição', 'escritas ou edições'), plural(n.comandos, 'comando', 'comandos')];
  if (n.outras) feitos.push(plural(n.outras, 'outra ferramenta', 'outras ferramentas'));
  out.push(`- ${feitos.join(', ')}`);
  if (dados.pedidas || dados.negadas || dados.aprovadas) {
    const partes = [plural(dados.pedidas, 'pedida', 'pedidas'), plural(dados.aprovadas, 'aprovada', 'aprovadas'), plural(dados.negadas, 'negada', 'negadas')];
    if (dados.semResposta) partes.push(`${dados.semResposta} sem resposta`);
    out.push(`- Aprovações: ${partes.join(', ')}`);
  } else out.push('- Aprovações: nenhuma pedida');
  out.push(dados.dominios.length ? `- Navegador: ${dados.dominios.map(([d, q]) => `${d} (${q})`).join(', ')}` : '- Navegador: nenhum site aberto');
  out.push(n.recusas ? `- ${plural(n.recusas, 'recusa', 'recusas')}: ${dados.motivos.map(([m, q]) => `${m} (${q})`).join(', ')}` : '- Nenhuma recusa');
  if (n.segredos) out.push(`- ${plural(n.segredos, 'segredo ocultado', 'segredos ocultados')} antes de irem para a IA (${dados.tiposDeSegredo.map(([t, q]) => `${t} ${q}`).join(', ')})`);
  return { vazio: false, texto: out.join('\n'), dados };
}

// ───────────────────────── o envio e o pedido por conversa ─────────────────────────

/** O resumo AGORA (últimas 24 h do registro). Nunca lança: sem registro legível, sem atividade. */
export function resumoDoDesktopAgora({ env = process.env, agora = Date.now(), lerRegistro = () => lerRegistroDoDesktop(env) } = {}) {
  try { return montarResumoDoDia(linhasDoRegistro(lerRegistro()), { agora }); } catch { return { vazio: true, texto: 'Sem atividade no Desktop nas últimas 24 h.', dados: {} }; }
}

/** O envio diário: dia vazio não manda nada. `enviar(texto)` devolve true se a DM saiu. */
export async function enviarResumoDoDia({ enviar, env = process.env, agora = Date.now(), lerRegistro } = {}) {
  const r = resumoDoDesktopAgora({ env, agora, lerRegistro });
  if (r.vazio) return { enviado: false, motivo: 'sem-atividade' };
  const ok = await enviar(r.texto);
  return ok === false ? { enviado: false, motivo: 'dm-nao-saiu' } : { enviado: true, motivo: 'ok' };
}

// ───────────────────────── a pré-rota por conversa ─────────────────────────

const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const FRASES_DO_RESUMO = [
  // "resumo do desktop", "resumo do app", "me dá o resumo do yui desktop de hoje"
  /^(?:(?:me )?(?:da|manda|mostra|faz|passa|traz) )?(?:o |um )?resumo d[oa] (?:yui )?(?:desktop|app)(?: de hoje| de agora)?$/,
  // "o que você fez hoje no Desktop", "o que voce fez no app hoje", "o que a yui fez hoje no desktop"
  /^o que (?:voce|a yui|vc) (?:fez|andou fazendo)(?: hoje)?(?: la)? (?:no|pelo|com o) (?:yui )?(?:desktop|app)(?: hoje)?$/,
];
/** A frase pede o resumo do Desktop? Só frases inteiras (sem outro assunto): "resumo do app de música" ou "resumo do dia" não valem. */
export function pedeResumoDoDesktop(texto) {
  let t = semAcento(texto).replace(/[?!.,;:]+/g, ' ').replace(/\s+/g, ' ').trim();
  t = t.replace(/^(?:yui|alice|oi|ola|e ai|bom dia|boa tarde|boa noite|por favor|pf)(?: |$)/, '').replace(/^(?:yui|por favor) /, '').replace(/ (?:por favor|pf|yui)$/, '').trim();
  return t.length > 0 && t.length <= 80 && FRASES_DO_RESUMO.some((re) => re.test(t));
}

/**
 * A pré-rota (só do dono, só com YUI_DESKTOP=ativo): { handled: true, text } ou { handled: false }. Nunca lança.
 * @param {{ text: string, isOwner: boolean }} entrada
 */
export function rotearResumoDoDesktop({ text, isOwner } = {}, { env = process.env, agora = Date.now(), lerRegistro } = {}) {
  try {
    if (isOwner !== true || String(env.YUI_DESKTOP ?? 'off').trim().toLowerCase() !== 'ativo') return { handled: false };
    if (!pedeResumoDoDesktop(text)) return { handled: false };
    return { handled: true, text: resumoDoDesktopAgora({ env, agora, lerRegistro }).texto, kind: 'desktop.resumo' };
  } catch { return { handled: false }; }
}
