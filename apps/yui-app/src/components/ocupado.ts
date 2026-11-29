import { useCallback, useEffect, useRef, useState } from 'react';
import { duracaoDoAviso } from '../estadoLogic.ts';

/**
 * Painel v2, etapa 1: "salvando" e trava contra clique duplo.
 * `rodar(chave, fn)` marca `ocupado = chave` enquanto `fn` roda e ignora qualquer outro toque até acabar (a trava é um ref, então
 * dois cliques no mesmo instante também não passam). Use `ocupado === chave` para o `loading` do botão certo e `ocupado !== null`
 * para desabilitar os vizinhos que não podem rodar junto.
 */
export function useOcupado() {
  const trava = useRef(false);
  const montado = useRef(true);
  const [ocupado, setOcupado] = useState<string | null>(null);
  useEffect(() => () => { montado.current = false; }, []);
  const rodar = useCallback(async <T,>(chave: string, fn: () => Promise<T> | T): Promise<T | undefined> => {
    if (trava.current) return undefined;
    trava.current = true;
    setOcupado(chave);
    try {
      return await fn();
    } finally {
      trava.current = false;
      if (montado.current) setOcupado(null);
    }
  }, []);
  return { ocupado, rodar };
}

export type Aviso = { tipo: 'ok' | 'erro'; texto: string };

/** Aviso de resultado: sucesso some sozinho em 6 s, erro fica até o próximo aviso ou `limpar()`. */
export function useAviso() {
  const [aviso, setAviso] = useState<Aviso | null>(null);
  useEffect(() => {
    if (!aviso) return undefined;
    const ms = duracaoDoAviso(aviso.tipo);
    if (ms === null) return undefined;
    const t = setTimeout(() => setAviso(null), ms);
    return () => clearTimeout(t);
  }, [aviso]);
  const ok = useCallback((texto: string) => setAviso({ tipo: 'ok', texto }), []);
  const erro = useCallback((texto: string) => setAviso({ tipo: 'erro', texto }), []);
  const limpar = useCallback(() => setAviso(null), []);
  return { aviso, ok, erro, limpar };
}
