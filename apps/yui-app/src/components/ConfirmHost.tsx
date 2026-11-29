import React, { useEffect, useState } from 'react';
import { registrarOuvinte, type PedidoDeConfirmacao } from '../confirmDialogLogic.ts';
import { ConfirmDialog } from './ui.tsx';

/** Montado uma vez no App: mostra o diálogo de confirmação pedido por `confirmAction` (título, mensagem, Cancelar e o verbo). */
export function ConfirmHost() {
  const [pedido, setPedido] = useState<PedidoDeConfirmacao | null>(null);
  useEffect(() => registrarOuvinte(setPedido), []);
  return (
    <ConfirmDialog
      visible={pedido !== null}
      titulo={pedido?.titulo ?? ''}
      mensagem={pedido?.mensagem ?? ''}
      sim={pedido?.sim ?? 'Confirmar'}
      tom={pedido?.tom ?? 'normal'}
      onCancelar={() => setPedido(null)}
      onConfirmar={() => { const p = pedido; setPedido(null); p?.aoConfirmar(); }}
    />
  );
}
