/**
 * O aviso "o WhatsApp parou" (zap.aviso): o programa do WhatsApp manda só um código; o texto é daqui. Nada que venha de lá entra na mensagem.
 */
import { avisarAteEntregar } from '../alerts.js';

const VOLTAR = 'Para voltar, peça "conecta o meu WhatsApp" no Yui Desktop';

export const AVISOS_DO_ZAP = Object.freeze({
  desvinculado: `O aparelho Yui foi removido no seu celular, então parei de ler o WhatsApp. ${VOLTAR}.`,
  recusado: 'O WhatsApp recusou a conexão da Yui e eu parei por completo, para não arriscar o seu número. Veja no celular se há algum aviso do WhatsApp antes de conectar de novo.',
  substituido: 'Outra conexão assumiu o lugar da Yui no WhatsApp e eu parei, para as duas não ficarem disputando. Confira os Aparelhos conectados no celular antes de conectar de novo.',
  desatualizado: 'O WhatsApp não aceita mais a versão que a Yui usa, então parei. Ela precisa ser atualizada antes de conectar de novo.',
  'sessao-perdida': `Não consegui abrir a conexão salva do WhatsApp, então parei de ler. ${VOLTAR} e leia o QR code de novo.`,
});

/** O tratador do canal. Código desconhecido não avisa nada. */
export function criarTratadorDoAviso({ alertar = avisarAteEntregar } = {}) {
  let parar = null; // o aviso repetido pelo programa (resposta perdida) não abre uma segunda fila de tentativas
  return async (p) => {
    const codigo = String(p?.codigo ?? '');
    if (!Object.hasOwn(AVISOS_DO_ZAP, codigo)) return { ok: false };
    parar?.();
    parar = alertar('whatsapp-parou', 'O WhatsApp da Yui parou', AVISOS_DO_ZAP[codigo]);
    return { ok: true };
  };
}
