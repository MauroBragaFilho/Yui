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
import { ultimaResposta } from '../ai/ultimaResposta.js';
import { fusoDoDono } from '../fuso.js';
import { versaoInstalada, versaoInstaladaEm } from '../versao.js';
import { capacidadesAgora, montarRetrato } from './retrato.js';
import { linhasDoQueAconteceu, VOCE_ERROU } from './acontecimentos.js';
import { comparacaoAgora } from './ficha.js';
import { detectarPerguntaSobreEla, detectarSeguimento, normalizar } from './pedido.js';
import { codigoDoProcesso } from './raiox.js';
import { configDaVoz } from './ias.js';

export const autoconhecimentoLigado = (env = process.env) => String(env?.YUI_AUTOCONHECIMENTO ?? 'off').trim().toLowerCase() === 'ativo';

const SEGUIMENTO_MS = 5 * 60 * 1000;
const RESPOSTA_RECENTE_MS = 24 * 60 * 60 * 1000;
/** Reação curta não fecha a janela; qualquer outra fala não reconhecida fecha. */
const UMA_REACAO = '(?:(?:(?:que|muito|bem) )?(?:legal|massa|bom|boa|top|show|interessante|incrivel)(?: demais)?|show de bola|caramba|h+u*m+|entendi(?:do)?|saquei|sim|ok|okay|valeu|beleza|blz|ta|ta bom|certo|perfeito|otimo|nossa|uau|ah|isso|exato|verdade|adorei|gostei|obrigad[oa]|k{2,}|(?:rs)+|(?:ha){2,})';
const REACAO = new RegExp(`^${UMA_REACAO}(?: ${UMA_REACAO}){0,3}$`);
/** Só emoji ou pontuação também é reação; mensagem sem texto nenhum (uma imagem) não é. */
const soReagiu = (texto) => { const n = normalizar(texto); return n ? REACAO.test(n) : Boolean(String(texto ?? '').trim()); };
const ESPERA_DO_CODIGO_MS = 2500;
const ultimas = new Map(); // porta -> { quando, pergunta } da última pergunta sobre ela (só RAM)

const comPrazo = (promessa, ms) => new Promise((resolve) => {
  const t = setTimeout(() => resolve(null), ms);
  Promise.resolve(promessa).then((v) => { clearTimeout(t); resolve(v ?? null); }, () => { clearTimeout(t); resolve(null); });
});

/** A fila de verdade das conversas privadas (sem provedor anônimo nem de retenção não confirmada), ou null (a linha das conversas sai). */
async function filaDoGateway(env) {
  try { const { getGateway } = await import('../../gateway/index.js'); return getGateway(env).resolve('auto', { sensitive: true, pago: true }).map((t) => t.id); } catch { return null; }
}

const processosDe = (env) => {
  if (String(env?.YUI_CEREBRO_EXTERNO ?? '').trim().toLowerCase() !== 'true') return '';
  return ['leitura', 'ativo'].includes(String(env?.YUI_WHATSAPP ?? '').trim().toLowerCase()) ? 'processos: cérebro, bot do Discord e WhatsApp' : 'processos: cérebro e bot do Discord';
};

/**
 * Fecha a janela do seguimento quando a fala nova é de outro assunto. As portas chamam no COMEÇO do turno: uma fala respondida só por código (agenda, clima, WhatsApp) não passa por
 * `blocoSobreEla`, e sem isto o "continua" seguinte voltaria a falar dela.
 */
export function fecharSeMudouDeAssunto({ texto, porta = 'dm' } = {}) {
  if (ultimas.has(porta) && !soReagiu(texto) && !detectarPerguntaSobreEla(texto) && !detectarSeguimento(texto)) ultimas.delete(porta);
}

/**
 * O texto sobre ela para esta fala, ou '' (chave desligada, não é o dono, não é uma pergunta sobre ela). Nunca lança.
 * @param {{ ctx: object, texto: string, porta: string, curto?: boolean }} p  `texto`: só a fala do dono; `porta`: 'dm' | 'desktop' | 'celular' | 'app' (separa o seguimento de cada conversa);
 *   `curto`: o modelo local, de contexto pequeno
 */
export async function blocoSobreEla({ ctx, texto, porta = 'dm', curto = false } = {}, { env = process.env, agora = Date.now, codigo = codigoDoProcesso, raiz = process.cwd(), dePe = () => process.uptime(), fila = filaDoGateway, ultima = ultimaResposta } = {}) {
  try {
    if (!autoconhecimentoLigado(env) || ctx?.role !== 'OWNER' || ctx?.memoryScope !== 'personal' || ctx?.guildId) return '';
    const anterior = ultimas.get(porta);
    const ha = agora() - (anterior?.quando ?? -Infinity);
    let pergunta = detectarPerguntaSobreEla(texto);
    if (!pergunta && ha >= 0 && ha <= SEGUIMENTO_MS) {
      const seguimento = detectarSeguimento(texto);
      pergunta = seguimento?.repetir ? { ...anterior.pergunta, detalhar: true } : seguimento;
    }
    if (!pergunta) { if (!soReagiu(texto)) ultimas.delete(porta); return ''; } // a conversa mudou de assunto: "continua" volta a ser conversa comum
    if (pergunta.assunto === 'engano') { ultimas.delete(porta); return VOCE_ERROU; } // "você errou": é sobre a conversa, não sobre o sistema
    ultimas.set(porta, { quando: agora(), pergunta });
    const fuso = fusoDoDono(env);
    const aconteceu = pergunta.tipo === 'aconteceu' ? linhasDoQueAconteceu(pergunta, { env, raiz, agora: agora(), fuso, porta, curto, ultima: ultima(porta), comparacao: comparacaoAgora(env), desligadas: capacidadesAgora(env).filter((c) => c.estado === 'desligado').map((c) => c.nome) }) : null;
    const lido = aconteceu || pergunta.tipo === 'capaz' ? null : await comPrazo(codigo({ raiz, fuso }), ESPERA_DO_CODIGO_MS); // sem a leitura do código, o retrato vai com o resto
    const quem = pergunta.tipo === 'origem' ? ultima(porta) : null;
    const idade = agora() - (quem?.quando ?? -Infinity);
    return montarRetrato(pergunta, { aconteceu, ultima: idade >= 0 && idade <= RESPOSTA_RECENTE_MS ? quem : null, fila: pergunta.tipo === 'ias' ? await fila(env) : null, tts: pergunta.tipo === 'ias' ? await configDaVoz(env) : null, env, codigo: lido, versao: versaoInstalada(raiz), versaoEm: versaoInstaladaEm(raiz), dePe: dePe(), processos: processosDe(env), fuso, curto: curto || localPrivadaLigada(env) }); // com a rota privada local ligada, o texto longo tiraria a memória do dono do pedido ao modelo pequeno
  } catch { return ''; }
}
export function _esquecerPerguntas() { ultimas.clear(); }
