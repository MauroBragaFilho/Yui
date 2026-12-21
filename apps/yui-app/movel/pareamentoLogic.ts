// Lógica pura da tela de pareamento: avisos do prazo para o leitor de tela e leitura do código.

// Limites (em segundos) em que o prazo do código é anunciado, do maior para o menor.
export const LIMITES_DO_PRAZO = [300, 120, 60, 30];

const AVISOS: Record<number, string> = {
  300: 'Faltam 5 minutos para o código vencer.',
  120: 'Faltam 2 minutos para o código vencer.',
  60: 'Falta 1 minuto para o código vencer.',
  30: 'Faltam 30 segundos para o código vencer.',
};

const AVISO_VENCEU = 'O código venceu. Toque em Cancelar e conecte de novo.';

// Texto a anunciar quando a contagem cruza um limite para baixo; null se nada foi cruzado.
// Se cruzar vários de uma vez, vale só o menor limite cruzado.
export function avisoDoPrazo(antes: number, agora: number): string | null {
  if (!(antes > 0)) return null;
  if (agora <= 0) return AVISO_VENCEU;
  let menor: number | null = null;
  for (const limite of LIMITES_DO_PRAZO) {
    if (antes > limite && limite >= agora && (menor === null || limite < menor)) menor = limite;
  }
  return menor === null ? null : AVISOS[menor];
}

// Rótulo do prazo para o leitor de tela, sem número mudando a cada segundo.
export function rotuloDoPrazo(segundos: number): string {
  if (segundos <= 0) return 'O código venceu';
  if (segundos > 60) return `Esperando a aprovação. Vence em cerca de ${Math.ceil(segundos / 60)} minutos`;
  return 'Esperando a aprovação. Vence em menos de um minuto';
}

// Separa por espaço os dígitos de sequências com 4 ou mais, para o leitor falar dígito a dígito.
export function instrucaoFalada(instrucao: string): string {
  return instrucao.replace(/\d{4,}/g, (seq) => seq.split('').join(' '));
}
