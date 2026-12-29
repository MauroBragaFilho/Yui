// AUTOCONHECIMENTO: a Yui sabe responder sobre ela mesma, e sabe porque LÊ o próprio código e os próprios ajustes na hora (pedido do dono, 29/12/2026).
//
// Chave: YUI_AUTOCONHECIMENTO = off (padrão; qualquer outro valor também) | ativo. Só no .env, lida a cada uso. Desligada, nada roda e nenhum pedido à IA muda.
//
// Como funciona: o código reconhece a pergunta sobre ela (pedido.js), lê os arquivos de src/ uma vez por processo (raiox.js), junta o estado de agora das capacidades (ficha.js) e monta um
// texto curto (retrato.js), que vai junto da memória do dono. Ela não decide nada nem executa nada por causa disso: só responde sabendo.
//
// Quem recebe: SÓ o dono, em conversa privada (cada porta confere antes de chamar; aqui confere de novo). Vai no bloco da memória, então nunca chega a um provedor anônimo. Nunca vai para
// servidor, call, live, programa ligado ao Desktop nem para a Programadora. O texto não é guardado; a resposta dela, sim, como qualquer outra.
import { localPrivadaLigada } from '../ai/localPrivada.js';
import { fusoDoDono } from '../fuso.js';
import { versaoInstalada, versaoInstaladaEm } from '../versao.js';
import { detectarPerguntaSobreEla, detectarSeguimento } from './pedido.js';
import { codigoDoProcesso } from './raiox.js';
import { montarRetrato } from './retrato.js';

export const autoconhecimentoLigado = (env = process.env) => String(env?.YUI_AUTOCONHECIMENTO ?? 'off').trim().toLowerCase() === 'ativo';

const SEGUIMENTO_MS = 10 * 60 * 1000;
const ESPERA_DO_CODIGO_MS = 2500;
const ultimas = new Map(); // porta -> quando foi a última pergunta sobre ela (só RAM)

const comPrazo = (promessa, ms) => new Promise((resolve) => {
  const t = setTimeout(() => resolve(null), ms);
  Promise.resolve(promessa).then((v) => { clearTimeout(t); resolve(v ?? null); }, () => { clearTimeout(t); resolve(null); });
});

const processosDe = (env) => {
  if (String(env?.YUI_CEREBRO_EXTERNO ?? '').trim().toLowerCase() !== 'true') return '';
  return ['leitura', 'ativo'].includes(String(env?.YUI_WHATSAPP ?? '').trim().toLowerCase()) ? 'processos: cérebro, bot do Discord e WhatsApp' : 'processos: cérebro e bot do Discord';
};

/**
 * O texto sobre ela para esta fala, ou '' (chave desligada, não é o dono, não é uma pergunta sobre ela). Nunca lança.
 * @param {{ ctx: object, texto: string, porta: string, curto?: boolean }} p  `texto`: só a fala do dono; `porta`: 'dm' | 'desktop' | 'celular' | 'app' (separa o seguimento de cada conversa);
 *   `curto`: o modelo local, de contexto pequeno
 */
export async function blocoSobreEla({ ctx, texto, porta = 'dm', curto = false } = {}, { env = process.env, agora = Date.now, codigo = codigoDoProcesso, raiz = process.cwd(), dePe = () => process.uptime() } = {}) {
  try {
    if (!autoconhecimentoLigado(env) || ctx?.role !== 'OWNER' || ctx?.memoryScope !== 'personal' || ctx?.guildId) return '';
    const ha = agora() - (ultimas.get(porta) ?? -Infinity);
    const pergunta = detectarPerguntaSobreEla(texto) ?? (ha >= 0 && ha <= SEGUIMENTO_MS ? detectarSeguimento(texto) : null);
    if (!pergunta) { if (String(texto ?? '').trim().length > 40) ultimas.delete(porta); return ''; } // a conversa mudou de assunto: "e a voz?" volta a ser conversa comum
    ultimas.set(porta, agora());
    const fuso = fusoDoDono(env);
    const lido = await comPrazo(codigo({ raiz, fuso }), ESPERA_DO_CODIGO_MS); // sem a leitura do código, o retrato vai com o resto
    return montarRetrato(pergunta, { env, codigo: lido, versao: versaoInstalada(raiz), versaoEm: versaoInstaladaEm(raiz), dePe: dePe(), processos: processosDe(env), fuso, curto: curto || localPrivadaLigada(env) }); // com a rota privada local ligada, o texto longo tiraria a memória do dono do pedido ao modelo pequeno
  } catch { return ''; }
}
export function _esquecerPerguntas() { ultimas.clear(); }
