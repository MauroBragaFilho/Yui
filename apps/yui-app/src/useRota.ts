import { useCallback, useEffect, useMemo, useState } from 'react';
import { Platform } from 'react-native';
import { mesmaRota, normalizarRota, parseHash, toHash, type Rota } from './nav.ts';

const web = Platform.OS === 'web' && typeof window !== 'undefined';
const lerHash = (): Rota | null => (web ? parseHash(window.location.hash) : null);

/**
 * A tela aberta fica no endereço (`#/admin/logs`): voltar, avançar e recarregar funcionam, e dá para mandar o link.
 * `ir` muda o endereço (cria uma entrada no histórico); o evento hashchange é a única fonte da tela atual na web.
 * No celular (Android) não há endereço: a rota fica só em memória.
 */
export function useRota({ dono, listaNoCelular, ativo = true }: { dono: boolean; listaNoCelular: boolean; ativo?: boolean }) {
  const [bruta, setBruta] = useState<Rota | null>(lerHash);
  const rota = useMemo(() => normalizarRota(bruta, { dono, listaNoCelular }), [bruta, dono, listaNoCelular]);

  useEffect(() => {
    if (!web) return undefined;
    const aoMudar = () => setBruta(lerHash());
    window.addEventListener('hashchange', aoMudar);
    return () => window.removeEventListener('hashchange', aoMudar);
  }, []);

  // Endereço inválido ou sem permissão: troca (sem criar entrada no histórico) pelo endereço da tela que está de fato aberta.
  // Sem sessão (tela de entrada) o endereço fica como veio: o link pedido vale depois do login.
  useEffect(() => {
    if (!web || !ativo) return;
    const alvo = toHash(rota);
    if (window.location.hash !== alvo) window.history.replaceState(null, '', alvo);
  }, [rota, ativo]);

  const ir = useCallback((r: Rota) => {
    if (web) {
      const alvo = toHash(r);
      if (window.location.hash !== alvo) window.location.hash = alvo; // hashchange atualiza a tela
      else setBruta(r);
    } else {
      setBruta(r);
    }
  }, []);

  const limpar = useCallback(() => {
    setBruta(null);
    if (web) window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }, []);

  return { rota, ir, limpar, mesmaRota };
}
