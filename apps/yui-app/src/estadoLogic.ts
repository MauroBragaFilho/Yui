/**
 * Painel v2, etapa 1 ("verdade e segurança"; docs/fases/PROPOSTA_PAINEL_V2.md). Sem React e sem rede (testável em Node).
 *
 * 1. Estado de um indicador com significado fixo de cor:
 *    - 'sem-leitura' (cinza): o painel não leu nada ainda, ou a leitura falhou. NUNCA aparece como verde;
 *    - 'ok' (verde): confirmado por uma leitura;
 *    - 'aviso' (amarelo): precisa de atenção;
 *    - 'problema' (vermelho): falha ou ação necessária;
 *    - 'neutro' (cinza): um modo normal, que não é bom nem ruim (ex.: "Nuvem" ou "Local"). Amarelo nunca é usado para um modo normal.
 * 2. Trava contra clique duplo: enquanto uma ação está em andamento, um segundo toque é ignorado (não manda o pedido duas vezes).
 * 3. Duração do aviso: sucesso some sozinho em 6 s; erro fica até a pessoa agir.
 */

export type Estado = 'sem-leitura' | 'ok' | 'aviso' | 'problema' | 'neutro';

/** Nome do token de cor de cada estado (em theme.ts). */
export type CorDoEstado = 'muted' | 'success' | 'warning' | 'danger';

export function corDoEstado(e: Estado): CorDoEstado {
  if (e === 'ok') return 'success';
  if (e === 'aviso') return 'warning';
  if (e === 'problema') return 'danger';
  return 'muted';
}

export const TEXTO_SEM_LEITURA = 'Sem leitura';

/**
 * Estado de uma leitura booleana. `undefined`/`null` (não leu) vira 'sem-leitura', nunca 'ok'.
 * `bom` diz qual valor é o desejado; o outro vira `quandoRuim` ('aviso' por padrão).
 */
export function estadoDeLeitura(valor: boolean | null | undefined, { bom = true, quandoRuim = 'aviso' }: { bom?: boolean; quandoRuim?: 'aviso' | 'problema' } = {}): Estado {
  if (valor === null || valor === undefined) return 'sem-leitura';
  return valor === bom ? 'ok' : quandoRuim;
}

/** O pior de vários estados (problema > aviso > sem-leitura > ok > neutro). Lista vazia = 'sem-leitura'. */
export function piorEstado(estados: readonly Estado[]): Estado {
  if (estados.length === 0) return 'sem-leitura';
  const ordem: Estado[] = ['problema', 'aviso', 'sem-leitura', 'ok', 'neutro'];
  for (const e of ordem) if (estados.includes(e)) return e;
  return 'sem-leitura';
}

/** Trava contra clique duplo, sem React. `rodar` ignora (devolve `undefined`) se já houver uma ação em andamento. */
export function criarTrava() {
  let emAndamento = false;
  return {
    get ocupada() {
      return emAndamento;
    },
    async rodar<T>(fn: () => Promise<T> | T): Promise<T | undefined> {
      if (emAndamento) return undefined;
      emAndamento = true;
      try {
        return await fn();
      } finally {
        emAndamento = false;
      }
    },
  };
}

export const AVISO_SOME_EM_MS = 6000;

/** Quanto tempo um aviso fica na tela: sucesso some em 6 s; erro fica (null). */
export function duracaoDoAviso(tipo: 'ok' | 'erro'): number | null {
  return tipo === 'ok' ? AVISO_SOME_EM_MS : null;
}
