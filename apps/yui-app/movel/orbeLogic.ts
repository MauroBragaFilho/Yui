// Orbe simples do "Yui está pensando…" (M1). No Desktop o orbe é a biblioteca Thinking Orbs, sempre no roxo da Yui
// (apps/desktop/src/features/yui/orbeConfig.ts: o estado só muda a variante, nunca a cor). Aqui o celular refaz o efeito com `Animated`:
// um núcleo roxo e dois anéis que pulsam. Este arquivo só guarda os números (cores e tempos), para testar sem React.

/** Estados do orbe do Desktop que o celular usa. */
export type EstadoDoOrbe = 'idle' | 'reasoning' | 'working';

/** Mesmo roxo da Yui do painel (theme.ts: accent e accentText); o orbe do Desktop usa a cor do tema por `currentColor`. */
export const ORBE_CORES = { nucleo: '#8a3fe6', anel: '#c9a0ff', brilho: 'rgba(138,63,230,0.24)' } as const;

export interface AnimacaoDoOrbe {
  /** Duração de um pulso, em ms. */
  periodoMs: number;
  /** Escala máxima dos anéis (1 = parado). */
  escalaMaxima: number;
  /** Opacidade mínima dos anéis. */
  opacidadeMinima: number;
}

export const ANIMACAO_DO_ORBE: Readonly<Record<EstadoDoOrbe, AnimacaoDoOrbe>> = {
  idle: { periodoMs: 2800, escalaMaxima: 1.08, opacidadeMinima: 0.6 },
  reasoning: { periodoMs: 1500, escalaMaxima: 1.35, opacidadeMinima: 0.15 },
  working: { periodoMs: 1100, escalaMaxima: 1.5, opacidadeMinima: 0.1 },
};

export const FRASE_PENSANDO = 'Yui está pensando…';

/** Quem pediu menos movimento no sistema recebe o orbe parado (só o brilho, sem pulso). */
export function animacaoDoOrbe(estado: EstadoDoOrbe, reduzirMovimento: boolean): AnimacaoDoOrbe {
  const base = ANIMACAO_DO_ORBE[estado];
  return reduzirMovimento ? { ...base, escalaMaxima: 1, opacidadeMinima: 1 } : base;
}
