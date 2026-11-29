/**
 * Painel v2, etapa 2: lógica do diálogo de confirmação com o tema do painel (sem React, testável em Node).
 * `confirmAction` (components/confirm.ts) entrega o pedido aqui e o `ConfirmHost` (montado uma vez no App) mostra o diálogo.
 * O botão da confirmação diz o VERBO da ação ("Apagar", "Bloquear"), e o tom (perigo ou normal) vem do verbo ou do chamador.
 */
export type TomDoDialogo = 'perigo' | 'normal';

export type PedidoDeConfirmacao = {
  titulo: string;
  mensagem: string;
  /** Rótulo do botão de confirmar: o verbo da ação. */
  sim: string;
  tom: TomDoDialogo;
  aoConfirmar: () => void;
};

/** Verbos que perdem dado, cortam acesso ou interrompem algo em andamento: botão vermelho. */
const VERBOS_DE_PERIGO = /^(apagar|excluir|remover|bloquear|banir|recusar|cancelar|parar|tirar|revogar|zerar|reiniciar|esvaziar|desfazer|sair|restaurar|limpar|permitir)/i;

export function tomDoVerbo(sim: string): TomDoDialogo {
  return VERBOS_DE_PERIGO.test(String(sim ?? '').trim()) ? 'perigo' : 'normal';
}

type Ouvinte = (pedido: PedidoDeConfirmacao | null) => void;
let ouvinte: Ouvinte | null = null;

/** O ConfirmHost se registra aqui ao montar (e sai ao desmontar). Devolve a função de sair. */
export function registrarOuvinte(fn: Ouvinte): () => void {
  ouvinte = fn;
  return () => { if (ouvinte === fn) ouvinte = null; };
}

export function haOuvinte(): boolean {
  return ouvinte !== null;
}

/** Abre o diálogo. `false` = ninguém está ouvindo (o chamador usa o plano B). */
export function abrirDialogo(pedido: Omit<PedidoDeConfirmacao, 'tom'> & { tom?: TomDoDialogo }): boolean {
  if (!ouvinte) return false;
  ouvinte({ ...pedido, tom: pedido.tom ?? tomDoVerbo(pedido.sim) });
  return true;
}

export function fecharDialogo(): void {
  ouvinte?.(null);
}
