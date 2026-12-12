// Aprendizado pelo chat (Fase 2, bloco 2), chave YUI_APRENDIZADO (padrão: off; só vale com YUI_MEMORIA_V2=ativo).
//
// O dono corrige ou ensina um fato sobre ele ("corrige: meu aniversário é 12/03", "lembra que minha cor favorita é verde") e a MESMA memória
// vale na DM do Discord, no app e no Desktop (o banco memory-personal é um só). O assunto vem do X de "meu/minha X é Y":
//  - com a marca de correção ("corrige:", "na verdade,", "errei,", "me enganei,"): grava o novo e arquiva o antigo, sem perguntar;
//  - sem a marca, se já havia outro valor no assunto: grava, deixa o conflito registrado e pergunta "Fico com o novo?" (proposta em RAM,
//    2 minutos, presa à interface, só um "sim" ou "não" sozinho decide; qualquer outra mensagem descarta a pergunta e os dois ficam "contestado").
//
// Bloco 3 (Fase 2): regras do dono ("da próxima vez, ...", "nunca mais ..."; listar e apagar pelo número) e a validação de hábitos contados de passagem
// ("eu sempre ..."): a Yui propõe guardar e só o "sim" grava. A regra é dado (procedimento v2), nunca programa: entra no prompt num bloco próprio.
//
// Só o DONO, na memória pessoal e numa conversa privada 1:1 (DM do Discord, app e Desktop). Módulo sem Discord e sem rede: a memória entra por
// parâmetro (a fachada, memory/facade.js: funciona no processo único e com o cérebro separado). Nunca lança.
import { podeContinuidade, VALIDADE_MS } from '../continuidade.js';
import { memoriaV2Ligada, ehCredencial, ehSensivel, AVISO_CREDENCIAL, detectarLembra } from './v2/politica.js';
import { detectarRegra, detectarListarRegras, detectarApagarRegra, detectarHabito, areaDaRegra, MAX_REGRA } from './v2/regras.js';
import { carregarCatalogo } from '../skills/carregador.js';
import { filtrarPermitidas } from '../skills/catalogo.js';

const INTERFACES = ['dm', 'app', 'desktop'];
const MAX_FALA = 400;
const MAX_VALOR = 300;
const MAX_PALAVRAS_DO_ASSUNTO = 3;
const MAX_MOSTRA = 200;

/** A chave do aprendizado: `YUI_APRENDIZADO=ativo` E a memória v2 ligada (sem a v2 não há assunto nem conflito). */
export function aprendizadoLigado(env = process.env) {
  return String(env?.YUI_APRENDIZADO ?? '').trim().toLowerCase() === 'ativo' && memoriaV2Ligada(env);
}

/**
 * Só o dono, na memória pessoal e numa conversa 1:1. Aceita:
 *  - a DM do Discord e o app (buildContext puro: sem `principal`);
 *  - o Desktop: o ctx montado pelo servidor (canal 'desktop:owner' e principal de aparelho do próprio dono; a plataforma não conta).
 * Qualquer outro `principal` ou canal é recusado.
 */
export function podeAprender(ctx) {
  if (!podeContinuidade(ctx)) return false;
  if (ctx.principal === undefined) return ctx.canal === undefined;
  const p = ctx.principal;
  return ctx.canal === 'desktop:owner' && p?.tipo === 'aparelho' && String(p.userId ?? '') === String(ctx.userId);
}

const semAcento = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Tira a menção e o nome da Yui do começo. */
function limpar(texto) {
  return String(texto ?? '').normalize('NFC').replace(/^\s*(?:<@!?\d+>\s*)+/, '').trim().replace(/^@?yui\b[\s,:!-]*/i, '').trim();
}

// `forte`: o pedido de corrigir é explícito ("corrige: ...") e vale mesmo sem um valor anterior. As outras marcas ("na verdade", "errei",
// "me enganei") também aparecem em conversa comum ("na verdade, minha ideia é..."): só valem como correção quando já havia outro valor
// guardado no mesmo assunto; sem ele, a fala segue o fluxo normal e nada é gravado.
const CORRECOES = [
  { re: /^(?:corrige|corrija)\s*(?:que\s*|[:,-]\s*)(.+)$/is, forte: true },
  { re: /^na\s+verdade\s*[,:-]?\s+(.+)$/is, forte: false },
  { re: /^(?:errei|me\s+enganei)\s*[,:.-]?\s+(.+)$/is, forte: false },
];

const FATO_RE = /^(meu|minha)\s+([\p{L}][\p{L}\d '-]{0,58}?)\s+(?:agora\s+)?(é|e|eh)\s+(.{1,300})$/isu;
const POSSESSIVO_RE = /^(?:meu|minha|meus|minhas)\s/i;
// "e" sem acento só vale como verbo em frase escrita sem acento ("meu time e o flamengo"); com acento na frase, "e" é a conjunção
// ("minha mãe e eu fomos..."). Valor que começa com pronome pessoal também é a conjunção ("minha mae e eu...").
const TEM_ACENTO_RE = /[^\x00-\x7F]/;
const PRONOME_RE = /^(?:eu|ele|ela|eles|elas|nos|nós|a gente|voce|você|vc|voces|vocês|vcs)\b/i;

/** "X" de "meu X é Y" como assunto: sem acento, minúsculas, até 3 palavras. Mais que isso (ou vazio) = null. */
export function extrairAssunto(x) {
  const a = semAcento(x).replace(/[^a-z0-9\s'-]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!a) return null;
  return a.split(' ').length > MAX_PALAVRAS_DO_ASSUNTO ? null : a;
}

/** "meu/minha X é Y" -> { assunto, texto } (o texto é a frase como a pessoa disse, sem ponto final). Outra coisa = null. */
export function detectarFato(frase) {
  const t = String(frase ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().replace(/[.!\s]+$/, '');
  if (!t || t.length > MAX_FALA || t.includes('?')) return null;
  const m = FATO_RE.exec(t);
  if (!m) return null;
  const assunto = extrairAssunto(m[2]);
  const valor = m[4].trim();
  if (!assunto || !valor || valor.length > MAX_VALOR || POSSESSIVO_RE.test(valor) || PRONOME_RE.test(valor)) return null;
  if (m[3].toLowerCase() === 'e' && TEM_ACENTO_RE.test(t)) return null;
  return { assunto, texto: t.charAt(0).toUpperCase() + t.slice(1) };
}

/** Correção explícita: "corrige: ...", "na verdade, ...", "errei, ...", "me enganei, ..." seguida de "meu/minha X é Y". */
export function detectarCorrecao(texto) {
  const t = limpar(texto);
  if (!t || t.length > MAX_FALA || /[\r\n]/.test(t)) return null;
  for (const { re, forte } of CORRECOES) {
    const m = re.exec(t);
    if (!m) continue;
    const fato = detectarFato(m[1]);
    return fato ? { kind: 'correcao', forte, ...fato } : null;
  }
  return null;
}

/** "lembra que meu/minha X é Y" (sem a marca de correção). */
export function detectarLembraFato(texto) {
  const t = limpar(texto);
  if (!t || t.length > MAX_FALA || /[\r\n]/.test(t)) return null;
  const l = detectarLembra(t);
  const fato = l ? detectarFato(l.conteudo) : null;
  return fato ? { kind: 'lembra', ...fato } : null;
}

/** O que a fala pede, ou null. A correção vem primeiro. */
export function detectarAprendizado(texto) {
  return detectarCorrecao(texto) ?? detectarLembraFato(texto);
}

const SIM_RE = /^(?:sim(?:[\s,]+(?:pode|fica|fico|com o novo|o novo))?|confirmo|pode ficar|fica com o novo|isso mesmo)[\s.!]*$/;
const NAO_RE = /^(?:nao(?:[\s,]+(?:obrigado|fica|fico|com o antigo|o antigo|deixa))?|cancela|cancelar|cancele|deixa|deixa pra la|fica com o antigo)[\s.!]*$/;

// `${interface}:${userId}` -> { tipo: 'conflito', novoId, antigosIds, novo, antigo, ate } ou { tipo: 'habito', texto, ate }
const pendentes = new Map();
const chave = (interfaceId, userId) => `${interfaceId}:${userId}`;

/**
 * Para a porta de entrada das mensagens da DM (como `observarMensagem` da continuidade): o que não for "sim"/"não" sozinho descarta a
 * pergunta pendente, mesmo que a mensagem nunca chegue a `rotearAprendizado` (comando por prefixo, anexo, fila recusada).
 */
export function observarAprendizado(userId, interfaceId, text, { comAnexo = false } = {}) {
  if (!pendentes.size) return;
  const dito = semAcento(limpar(text));
  if (comAnexo || !(SIM_RE.test(dito) || NAO_RE.test(dito))) descartarAprendizado(userId, interfaceId);
}

/** Descarta a pergunta pendente desta pessoa (sem `interfaceId`, a de todas as interfaces). */
export function descartarAprendizado(userId, interfaceId = null) {
  for (const i of interfaceId ? [interfaceId] : INTERFACES) pendentes.delete(chave(i, userId));
}
export function __resetAprendizadoForTests() { pendentes.clear(); }

const resposta = (kind, text) => ({ handled: true, kind, text });
const NAO_TRATADO = Object.freeze({ handled: false });
const mostrar = (t) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_MOSTRA);
const ERRO = 'Não consegui mexer na sua memória agora. Tente de novo daqui a pouco.';
const SEM_REGRAS = 'Você ainda não tem regras. Para criar uma, diga por exemplo: "da próxima vez, responda mais curto".';

/** As skills do catálogo do dono, para escolher a área da regra (só com YUI_SKILLS ligada; qualquer falha = sem skills). */
function skillsDoDono(env) {
  try {
    if (!['true', '1', 'on', 'sim', 'yes'].includes(String(env?.YUI_SKILLS ?? '').trim().toLowerCase())) return [];
    return filtrarPermitidas(carregarCatalogo({ env }).skills, env);
  } catch { return []; }
}

/** Regra, listar, apagar. `handled:false` = não é nada disso. */
async function tratarRegras({ text, ctx, memory, env, skills }) {
  const regra = detectarRegra(text);
  if (regra) {
    if (regra.longa) return resposta('longa', `Essa regra ficou longa demais (o limite é ${MAX_REGRA} caracteres). Pode me dizer de um jeito mais curto? Não guardei nada.`);
    if (ehCredencial(regra.texto)) return resposta('credencial', AVISO_CREDENCIAL);
    const area = areaDaRegra(regra.texto, skills ?? skillsDoDono(env));
    const r = await memory.remember(ctx, {
      type: 'preference', content: regra.texto, tags: ['regra', area], source: 'regra', importance: 4,
      origem: 'dono_disse', classe: 'preferencia', tipoV2: 'procedure', pedidoExplicito: true,
    });
    if (r?.recusado) return resposta(r.recusado === 'credencial' ? 'credencial' : 'recusado', r.recusado === 'credencial' ? AVISO_CREDENCIAL : 'Não guardei essa regra.');
    if (!(r?.id > 0)) return resposta('erro', ERRO);
    return resposta('regra', `Combinado: ${regra.texto}. Para desfazer: "esquece a regra #${r.id}".`);
  }
  if (detectarListarRegras(text)) {
    const lista = await memory.regras(ctx, { limit: 100 });
    if (!Array.isArray(lista) || !lista.length) return resposta('regras', SEM_REGRAS);
    return resposta('regras', `Suas regras:\n${lista.map((x) => `#${x.id} - ${String(x.content).replace(/\s+/g, ' ').trim()}`).join('\n')}`);
  }
  const apagar = detectarApagarRegra(text);
  if (apagar) {
    const lista = await memory.regras(ctx, { limit: 200 });
    const alvo = Array.isArray(lista) ? lista.find((x) => Number(x.id) === apagar.id) : null;
    if (!alvo || (await memory.forget(ctx, alvo.id)) !== true) {
      return resposta('regra_inexistente', `Não achei a regra #${apagar.id} entre as suas. Para ver os números, pergunte: "quais são as minhas regras?".`);
    }
    return resposta('regra_apagada', `Apaguei a regra #${apagar.id}: ${mostrar(alvo.content)}.`);
  }
  return null;
}

/**
 * Trata a mensagem. `handled:false` = segue o fluxo normal. Nunca lança.
 * `semProposta`: a mensagem tem anexo ou não é só texto do autor: não decide nem cria nada (e descarta a pergunta pendente).
 * `enabled`: a memória está ligada (YUI_MEMORY_ENABLED); desligada, nada é gravado.
 * `skills`: a lista de skills para achar a área da regra (sem ela, o catálogo do dono só com YUI_SKILLS ligada; nos testes, injetada).
 * @returns {Promise<{handled:false} | {handled:true, kind:string, text:string}>}
 */
export async function rotearAprendizado({ text, ctx, interfaceId, memory, enabled = true, semProposta = false, env = process.env, now = Date.now(), skills = null } = {}) {
  try {
    if (!aprendizadoLigado(env) || !podeAprender(ctx)) return NAO_TRATADO;
    const k = chave(interfaceId, ctx.userId);
    const pendente = pendentes.get(k);
    pendentes.delete(k); // qualquer mensagem consome a pergunta
    if (semProposta || !enabled) return NAO_TRATADO;
    const dito = semAcento(limpar(text));
    if (pendente?.tipo === 'habito' && now <= pendente.ate) {
      if (SIM_RE.test(dito)) {
        const r = await memory.remember(ctx, { type: 'fact', content: pendente.texto, source: 'aprendizado', importance: 3, origem: 'dono_disse', pedidoExplicito: true });
        if (r?.recusado) return resposta(r.recusado === 'credencial' ? 'credencial' : 'recusado', r.recusado === 'credencial' ? AVISO_CREDENCIAL : 'Não guardei essa informação.');
        return resposta('guardado', 'Guardei.');
      }
      if (NAO_RE.test(dito)) return resposta('descartado', 'Certo, não guardei.');
    } else if (pendente && now <= pendente.ate) {
      if (SIM_RE.test(dito)) {
        const r = await memory.resolverAprendizado(ctx, { manter: 'novo', novoId: pendente.novoId, antigosIds: pendente.antigosIds });
        if (r?.ok !== true) return resposta('erro', 'Não achei mais esses itens na sua memória; não mudei nada.');
        return resposta('novo', `Certo, fiquei com o novo: ${pendente.novo}. O antigo ficou no histórico.`);
      }
      if (NAO_RE.test(dito)) {
        const r = await memory.resolverAprendizado(ctx, { manter: 'antigo', novoId: pendente.novoId, antigosIds: pendente.antigosIds });
        if (r?.ok !== true) return resposta('erro', 'Não achei mais esses itens na sua memória; não mudei nada.');
        return resposta('antigo', `Certo, fiquei com o antigo: ${pendente.antigo}. O novo ficou no histórico.`);
      }
    }
    const pedido = detectarAprendizado(text);
    if (!pedido) {
      const tratada = await tratarRegras({ text, ctx, memory, env, skills });
      if (tratada) return tratada;
      // Hábito contado de passagem ("eu sempre ..."): propõe guardar e espera o "sim" (nunca credencial nem dado sensível).
      const habito = detectarHabito(text);
      if (!habito || ehCredencial(habito.texto) || ehSensivel(habito.texto)) return NAO_TRATADO;
      pendentes.set(k, { tipo: 'habito', texto: habito.texto, ate: now + VALIDADE_MS });
      return resposta('pergunta', `Quer que eu guarde isso sobre você: "${mostrar(habito.texto)}"? Responda sim ou não.`);
    }
    if (ehCredencial(pedido.texto)) return resposta('credencial', AVISO_CREDENCIAL);
    const correcao = pedido.kind === 'correcao';
    const r = await memory.aprender(ctx, { texto: pedido.texto, assunto: pedido.assunto, correcao, soComAnterior: correcao && !pedido.forte });
    if (!r || r.desligada || r.semAnterior) return NAO_TRATADO;
    if (r.recusado) return resposta(r.recusado === 'credencial' ? 'credencial' : 'recusado', r.recusado === 'credencial' ? AVISO_CREDENCIAL : 'Não guardei essa informação.');
    const anteriores = Array.isArray(r.anteriores) ? r.anteriores : [];
    if (pedido.kind === 'correcao' && anteriores.length) return resposta('corrigido', `Corrigido: ${mostrar(pedido.texto)}. O antigo ficou no histórico.`);
    if (pedido.kind === 'lembra' && r.conflito === 'contestado' && anteriores.length) {
      pendentes.set(k, { tipo: 'conflito', novoId: r.id, antigosIds: anteriores.map((a) => a.id), novo: mostrar(pedido.texto), antigo: mostrar(anteriores[0].texto), ate: now + VALIDADE_MS });
      return resposta('pergunta', `Antes você me disse "${mostrar(anteriores[0].texto)}". Fico com o novo? Responda sim ou não.`);
    }
    return resposta('guardado', `Guardei: ${mostrar(pedido.texto)}.`);
  } catch (_) {
    return resposta('erro', ERRO);
  }
}
