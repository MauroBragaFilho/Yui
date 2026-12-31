/**
 * O som que toca enquanto ainda está chegando (YUI_VOZ_AOS_POUCOS, desligada por padrão).
 *
 * Só a 1ª frase de uma resposta usa isto: as outras já são geradas enquanto a anterior toca. Os pedaços do provedor passam pelo acabamento (dsp.js) e pela
 * conversão (audio.js) na mesma ordem de sempre, e a fala pode começar quando há COMECA_COM_MS prontos. O Google entrega umas 5 vezes mais depressa do que a voz
 * toca (medido em 30/12/2026), então a folga só cresce dali em diante.
 *
 * Se o provedor cair com a fala já no ar, o que chegou termina com uma descida suave e, depois de uma pausa, a frase recomeça inteira pela reserva (`trocar`).
 *
 * Módulo puro: não registra nada em log e nunca vê o texto falado.
 */
import { Readable } from 'node:stream';
import { criarConversorAosPoucos, DISCORD_FRAME_BYTES } from './audio.js';
import { abrirDsp } from './dsp.js';

const BYTES_POR_MS = DISCORD_FRAME_BYTES / 20;
export const COMECA_COM_MS = 240;
const PAUSA_DA_TROCA_MS = 200;
const PEDACO = 40 * DISCORD_FRAME_BYTES; // o mesmo do pcmToReadable: o codificador não pode travar o laço de eventos

/** Isto é um som que ainda está chegando (e não um PCM pronto)? */
export const ehSomAosPoucos = (x) => typeof x?.readable === 'function' && typeof x?.duracaoMs === 'function';

/**
 * @param {object} o
 * @param {{ perfil: string, ffmpegPath: string|null, spawn?: Function }|null} [o.acabamento]
 * @param {() => void} o.aoComecar            há som bastante para começar a tocar (uma vez só)
 * @param {(motivo: string) => void} [o.avisar]  o acabamento falhou e o resto segue sem ele
 */
export function criarSomAosPoucos({ acabamento = null, aoComecar, avisar = () => {} }) {
  const conversor = criarConversorAosPoucos();
  let fila = Buffer.alloc(0); // convertido e ainda não lido pelo tocador
  let total = 0;
  let comecou = false;
  let fechado = false;
  let provedor = null;
  let leitor = null;
  let leitorQuer = false;

  const servir = () => {
    if (!leitorQuer || leitor.destroyed) return;
    const n = Math.min(PEDACO, fila.length);
    if (!n && !fechado) return;
    leitorQuer = false;
    const pedaco = fila.subarray(0, n);
    fila = fila.subarray(n);
    leitor.push(n ? pedaco : null);
  };
  const tocar = (pcm) => {
    if (fechado || !pcm.length) return;
    fila = Buffer.concat([fila, pcm]);
    total += pcm.length;
    if (!comecou && total >= COMECA_COM_MS * BYTES_POR_MS) { comecou = true; aoComecar(); }
    servir();
  };
  const fechar = () => { fechado = true; servir(); };

  let filtrando = acabamento !== null;
  const cru = []; // tudo o que entrou no acabamento: se ele falhar, a fala segue daqui, do ponto em que ele parou
  let filtrados = 0;
  const dsp = filtrando ? abrirDsp({
    ...acabamento, sampleRate: 24000, channels: 1,
    aoSair: (b) => { filtrados += b.length; tocar(conversor.juntar(b)); },
    aoFalhar: (motivo) => { filtrando = false; avisar(motivo); tocar(conversor.juntar(Buffer.concat(cru).subarray(filtrados))); },
  }) : null;

  return {
    get comecou() { return comecou; },
    /** Quem está mandando os pedaços (só o primeiro que mandou vale). */
    get provedor() { return provedor; },
    duracaoMs: () => total / BYTES_POR_MS,

    receber(pcm, nome) {
      provedor ??= nome;
      if (fechado || nome !== provedor) return;
      if (filtrando) { cru.push(pcm); dsp.escrever(pcm); } else tocar(conversor.juntar(pcm));
    },
    /** Chegou tudo. */
    async concluir() {
      if (filtrando) await dsp.fechar();
      tocar(conversor.fechar());
      fechar();
    },
    /** O provedor caiu no meio: `pcm` é a frase inteira, já pronta, de outro provedor (null = não houve). */
    trocar(pcm) {
      dsp?.matar();
      tocar(conversor.fechar());
      if (pcm) { tocar(Buffer.alloc(PAUSA_DA_TROCA_MS * BYTES_POR_MS)); tocar(pcm); }
      fechar();
    },
    descartar() {
      dsp?.matar();
      fila = Buffer.alloc(0);
      fechar();
    },
    /** O PCM do Discord para o codificador, na medida em que chega. Um leitor por som. */
    readable() {
      leitor = new Readable({ highWaterMark: PEDACO, read() { leitorQuer = true; servir(); } });
      return leitor;
    },
  };
}
