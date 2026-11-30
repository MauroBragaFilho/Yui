// Texto de erro para a tela do celular. A tela escolhe a frase pelo CÓDIGO (como no Desktop); sem rede, manda abrir o Tailscale.
import type { ErroMovel } from './api/conversasCliente.ts';
import { FRASE_SEM_TAILSCALE } from './enderecoLogic.ts';

export function textoDoErro(e: ErroMovel): string {
  switch (e.codigo) {
    case 'yui-fora-do-ar':
      // Mensagem própria (ex.: "Resposta inesperada da Yui") fica; a genérica "Yui fora do ar" ganha a dica do Tailscale.
      return e.mensagem === 'Yui fora do ar' ? `Yui fora do ar. ${FRASE_SEM_TAILSCALE}` : e.mensagem;
    case 'tempo-esgotado':
      return 'Tempo esgotado. Tente de novo';
    default:
      return e.mensagem;
  }
}

/** Erros que pedem para parear de novo (a conexão já voltou ao início sozinha). */
export const pedeNovoPareamento = (e: ErroMovel): boolean =>
  e.codigo === 'aparelho-nao-autorizado' || e.codigo === 'renovacao-reutilizada' || e.codigo === 'aparelho-nao-encontrado' || e.codigo === 'nao-conectado';
