// Liga a lógica de atualizacaoLogic.ts ao React e ao estado do app no Android (na frente ou em segundo plano).
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { criarLeituras, criarVigia, type Leituras, type Vigia } from './atualizacaoLogic.ts';

const repetir = (fn: () => void, ms: number) => {
  const t = setInterval(fn, ms);
  return () => clearInterval(t);
};

/** Recarrega quando a tela passa a estar à vista e, com `intervaloMs`, de tempos em tempos enquanto ela continua à vista. */
export function useAtualizarAVista(ativa: boolean, recarregar: () => void, intervaloMs: number | null = null): void {
  const atual = useRef(recarregar);
  useEffect(() => { atual.current = recarregar; });
  const vigia = useRef<Vigia | null>(null);
  useEffect(() => {
    const v = criarVigia({ recarregar: () => atual.current(), agora: Date.now, repetir, intervaloMs });
    vigia.current = v;
    return () => { v.encerrar(); vigia.current = null; };
  }, [intervaloMs]);
  useEffect(() => {
    vigia.current?.mudou(ativa, AppState.currentState === 'active');
    const sub = AppState.addEventListener('change', (s) => vigia.current?.mudou(ativa, s === 'active'));
    return () => sub.remove();
  }, [ativa, intervaloMs]);
}

/** O controle das leituras da tela, o mesmo do começo ao fim. */
export function useLeituras(): Leituras {
  const [leituras] = useState(criarLeituras);
  return leituras;
}
