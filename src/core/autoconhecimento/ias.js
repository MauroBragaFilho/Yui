// AUTOCONHECIMENTO: ONDE cada IA entra nela, lido dos ajustes na hora da pergunta. Só nomes de provedor, modelo e voz: nunca chave, endereço nem IP.
import { visionSettings } from '../../services/vision.js';
import { MODELO_DA_TRANSCRICAO } from '../audio/transcreverAudio.js';
import { chavesPagasDoGemini, estadoDaChavePaga } from '../../gateway/providers.js';
import { criarGastoPago, emDolar } from '../../gateway/gastoPago.js';

const ROTULOS = Object.freeze({
  groq: 'Groq', gemini: 'Google Gemini', 'gemini-pago': 'Google Gemini com a chave paga', huggingface: 'Hugging Face', openrouter: 'OpenRouter', cloudflare: 'Cloudflare Workers AI', together: 'Together AI', nvidia: 'NVIDIA', pollinations: 'Pollinations',
  omniroute: 'OmniRoute', freellmapi: 'FreeLLMAPI', local: 'um modelo local em casa', perfil: 'um perfil de IA',
});
const VOZES = Object.freeze({ gemini: 'o Google direto, com a chave paga', omniroute: 'OmniRoute', azure: 'Azure (Microsoft)', edge: 'Edge (Microsoft)', sapi: 'a voz do Windows' });

/** Um nome que pode ir ao texto, ou '' (nada que pareça endereço). */
const nome = (v) => { const s = String(v ?? '').trim(); return s.length <= 80 && /^[\w.:\/@ +-]+$/.test(s) && !/:\/\/|\d{1,3}(\.\d{1,3}){3}|localhost|\.local\b/i.test(s) ? s : ''; };
export const rotuloDoProvedor = (id) => ROTULOS[id] ?? (nome(id) || 'outro provedor');

const lista = (valor) => String(valor ?? '').split(',').map((m) => nome(m)).filter(Boolean).slice(0, 4).map((m) => (m === 'auto' ? 'a fila automática' : m)).join(', ');

/** A fila das conversas privadas ("provedor/modelo"), um modelo por provedor, na ordem. */
function filaDasConversas(fila, max) {
  const vistos = new Map();
  for (const id of fila ?? []) {
    const corte = String(id).indexOf('/');
    const p = corte > 0 ? String(id).slice(0, corte) : String(id);
    if (!vistos.has(p)) vistos.set(p, corte > 0 ? nome(String(id).slice(corte + 1)) : '');
  }
  return [...vistos].slice(0, max).map(([p, m]) => `${rotuloDoProvedor(p)}${m ? ` (${m})` : ''}`).join(', ');
}

function linhaDaVisao(env) {
  const v = visionSettings(env);
  if (!v.enabled) return '- Ver imagem: desligado.';
  const ordem = [`Google Gemini (${nome(v.geminiModel)})`, `Groq (${nome(v.groqModel)})`];
  if (String(env?.YUI_VISION_FIRST ?? '').trim().toLowerCase() === 'groq') ordem.reverse();
  return `- Ver imagem: primeiro ${ordem[0]}; de reserva, ${ordem[1]}${chavesPagasDoGemini(env).length ? ' e, por último, o Gemini com a chave paga' : ''}.`;
}

/** A chave paga do Gemini: se vale agora e quanto gastou no mês (a conta dela; o saldo de verdade só o Google sabe). */
export function linhasDoGasto(env = process.env) {
  const g = criarGastoPago({ env }).resumo();
  const conta = `${emDolar(g.usd)} de um teto de ${emDolar(g.teto)}, em ${g.pedidos} pedido${g.pedidos === 1 ? '' : 's'} (${g.falas ? `${g.conversas} de conversa, ${g.imagens} de imagem e ${g.falas} de voz, que gastou ${emDolar(g.usdVoz)} do teto dela, de ${emDolar(g.tetoVoz)}` : `${g.conversas} de conversa e ${g.imagens} de imagem`})`;
  const ligada = g.ilegivel ? 'ligada, mas parada: a conta do mês não pôde ser lida' : g.usd >= g.teto ? 'ligada, mas no teto: descansa até o mês virar' : 'ligada';
  const estado = { ligada, desligada: 'desligada', 'sem-chave': 'ligada nas Configurações, mas sem chave cadastrada', 'provedor-desligado': 'com o provedor desligado em Provedores e chaves' }[estadoDaChavePaga(env)];
  return [`- Chave paga do Gemini: ${estado}. Neste mês: ${conta}.`,
    '- Essa conta é uma estimativa sua, pelos tokens das respostas. O saldo e os créditos de verdade ficam no AI Studio do Google, e você não os vê. As outras IAs que você usa são gratuitas e não entram nela.'];
}

/** A configuração da voz, por import() na hora: nenhum arquivo do TTS entra na subida da API. null = não deu para ler (a linha sai). */
export async function configDaVoz(env = process.env) {
  try { return (await import('../../services/tts/config.js')).getTtsConfig(env); } catch { return null; }
}

function linhaDaVoz(env, t) {
  if (!t) return '';
  const app = String(env?.YUI_DESKTOP ?? '').trim().toLowerCase() === 'ativo';
  const direto = t.gemini && t.providers[0] === 'gemini' && criarGastoPago({ env }).pode('voz') && chavesPagasDoGemini(env).length > 0;
  if (!t.enabled && !(app && (t.omniroute || direto))) return '- Voz (a sua fala): a fala na call do Discord está desligada.';
  const onde = t.enabled ? '' : ', só no app (na call está desligada)';
  const reservas = t.providers.filter((p) => p !== 'gemini' && (direto || !(t.omniroute && p === 'omniroute'))).map((p) => VOZES[p]).filter(Boolean).join(', ');
  if (direto) return `- Voz (a sua fala): direto no Google com a chave paga, modelo ${t.geminiModel}, voz ${t.geminiVoice}${reservas ? `; reserva: ${reservas}` : ''}${onde}.`;
  if (t.omniroute && t.providers.find((p) => p !== 'gemini') === 'omniroute') return `- Voz (a sua fala): pelo OmniRoute, modelo ${t.omnirouteModel}, voz ${t.omnirouteVoice}${reservas ? `; reserva: ${reservas}` : ''}${onde}.`;
  return `- Voz (a sua fala): ${t.providers.filter((p) => p !== 'gemini').map((p) => VOZES[p]).filter(Boolean).join(', ') || 'nenhum provedor'}${onde}.`;
}

/**
 * As linhas de "onde cada IA entra". `fila`: a do Gateway (null = ele não está de pé, e a linha sai). `assunto`: a IA citada na pergunta, que vai primeiro.
 * `curto`: só a fila das conversas e as linhas da IA citada.
 */
export function linhasDasIas({ env = process.env, fila = null, tts = null, assunto = '', curto = false } = {}) {
  const valor = (k) => String(env?.[k] ?? '').trim().toLowerCase();
  const conversas = filaDasConversas(fila, curto ? 5 : 8);
  const daConversa = conversas ? `- Conversas privadas com o seu dono, na ordem: ${conversas}.` : '';
  const linhas = [
    daConversa,
    linhaDaVisao(env),
    linhaDaVoz(env, tts),
    chavesPagasDoGemini(env).length ? linhasDoGasto(env)[0] : '',
    `- Transcrever áudio: Groq (${MODELO_DA_TRANSCRICAO}) na DM e no app; na call, a Groq primeiro e outros de reserva.`,
    ['leitura', 'ativo'].includes(valor('YUI_WHATSAPP')) ? '- Resumo do WhatsApp: só a Groq, com retenção zero.' : '',
  ];
  if (valor('YUI_DESKTOP') === 'ativo') {
    const doChat = lista(env?.YUI_DESKTOP_AGENTE_MODELO || env?.AI_MODEL || 'auto');
    linhas.push(`- Chat do Desktop com ferramentas: ${doChat}.`, `- Programadora: ${lista(env?.YUI_DESKTOP_SUBAGENTE_MODELO) || doChat}.`);
    if (valor('YUI_DESKTOP_LOCAL') === 'ativo') linhas.push('- Modelo local em casa: só quando o dono escolhe no Desktop.');
  }
  const todas = linhas.filter(Boolean);
  const citadas = String(assunto ?? '').split(' ').filter(Boolean);
  if (!citadas.length) return curto ? [daConversa].filter(Boolean) : todas;
  const com = todas.filter((l) => citadas.some((c) => l.toLowerCase().includes(c)));
  const primeiro = com.length ? com : [`- ${citadas.join(', ')}: não aparece em nenhuma lista sua agora.`];
  return [...primeiro, ...(curto ? [daConversa] : todas).filter((l) => l && !primeiro.includes(l))];
}
