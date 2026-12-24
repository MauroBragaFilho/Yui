// Quando as telas do celular se recarregam sozinhas, sem React: ao entrar na aba, quando o app volta para a frente e,
// na Central e nos Lembretes, de tempos em tempos enquanto a tela está à vista. Fora da vista, nada roda.

/** Uma leitura mais recente do que isto ainda vale: abrir o app já carrega a aba, não precisa ler de novo. */
export const ESPACO_MINIMO_MS = 2_000;
/** A Central mostra pedidos que vencem: confere mais vezes. */
export const INTERVALO_CENTRAL_MS = 30_000;
export const INTERVALO_LEMBRETES_MS = 60_000;

export interface Vigia {
  /** Conta se a aba está ativa e se o app está na frente. Só recarrega quando a tela PASSA a estar à vista. */
  mudou: (ativa: boolean, naFrente: boolean) => void;
  encerrar: () => void;
}

/** A tela carrega uma vez ao nascer, por conta própria: por isso o vigia nasce como se tivesse acabado de ler. */
export function criarVigia(d: { recarregar: () => void; agora: () => number; repetir: (fn: () => void, ms: number) => () => void; intervaloMs?: number | null }): Vigia {
  let aVista = false;
  let ultima = d.agora();
  let parar: (() => void) | null = null;
  const ler = () => { ultima = d.agora(); d.recarregar(); };
  const desligar = () => { parar?.(); parar = null; };
  return {
    mudou(ativa, naFrente) {
      const agoraAVista = ativa && naFrente;
      if (agoraAVista === aVista) return;
      aVista = agoraAVista;
      desligar();
      if (!aVista) return;
      if (d.agora() - ultima >= ESPACO_MINIMO_MS) ler();
      if (d.intervaloMs) parar = d.repetir(ler, d.intervaloMs);
    },
    encerrar() { aVista = false; desligar(); },
  };
}

/** Controle das leituras de uma tela:
 *  - só a leitura mais nova vale;
 *  - a atualização automática não começa com outra leitura em curso (senão esconderia o erro de quem tocou em "Tentar de novo");
 *  - uma mudança feita na tela (apagar, criar, recusar) invalida a leitura a caminho, senão o item apagado voltaria a aparecer.
 *    Quem invalidou uma leitura em curso lê de novo: o que ela buscava (uma busca na Memória, por exemplo) ainda interessa. */
export interface Leituras {
  /** Começa uma leitura e devolve o número dela; null = não é para ler agora (automática com outra em curso). */
  comecar: (automatica: boolean) => number | null;
  /** Ainda é a leitura mais nova? */
  vale: (n: number) => boolean;
  /** Devolve true se havia uma leitura em curso (e aí é preciso ler de novo). */
  invalidar: () => boolean;
  /** Encerra a leitura (também quando ela falhou). */
  terminar: (n: number) => void;
}

export function criarLeituras(): Leituras {
  let atual = 0;
  let lendo = false;
  return {
    comecar(automatica) {
      if (automatica && lendo) return null;
      atual += 1;
      lendo = true;
      return atual;
    },
    vale: (n) => n === atual,
    invalidar() {
      const haviaLeitura = lendo;
      atual += 1;
      lendo = false;
      return haviaLeitura;
    },
    terminar: (n) => { if (n === atual) lendo = false; },
  };
}
