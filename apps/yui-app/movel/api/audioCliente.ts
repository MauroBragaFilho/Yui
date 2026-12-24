// Cliente das duas rotas de áudio do servidor, as mesmas do Yui Desktop:
//   POST /v1/desktop/audio/transcricao { audio, formato, origem } -> { texto }  · POST /v1/desktop/audio/fala { texto } -> { audio (WAV em base64) }.
// Ficam fora da lista do acesso pela internet: só respondem pelo Tailscale ou na rede de casa. Toda falha vira resultado, nunca exceção.
import { erro, erroDaResposta, ok } from './gerado/erros.ts';
import type { ResultadoMovel } from './conversasCliente.ts';

export const PRAZO_TRANSCRICAO_MS = 60_000;
export const PRAZO_FALA_MS = 60_000;

export const MSG_SEM_FALA = 'Não ouvi nada nessa gravação. Tente de novo, mais perto do microfone.';
export const MSG_GRAVACAO_GRANDE = 'A gravação ficou grande demais. Tente em partes menores.';
export const MSG_TRANSCRICAO_FORA = 'Não consegui entender o áudio agora. Tente de novo ou escreva.';
export const MSG_VOZ_FORA = 'A voz da Yui não está disponível agora.';
export const MSG_NADA_A_FALAR = 'Não há o que falar nessa resposta.';
export const MSG_AUDIO_SO_EM_CASA = 'O áudio só funciona pelo Tailscale ou na rede de casa.';
export const MSG_MUITO_AUDIO = 'Muito áudio seguido. Espere um instante e tente de novo.';

export interface ClienteAudio {
  /** A gravação (base64 puro) vira texto. */
  transcrever(acesso: string, audio: string, formato: string): Promise<ResultadoMovel<string>>;
  /** O texto de uma resposta vira a voz da Yui: WAV em base64. */
  falar(acesso: string, texto: string): Promise<ResultadoMovel<string>>;
}

type Rota = 'transcricao' | 'fala';
const ehObjeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A frase própria do áudio para cada recusa (null = vale a regra comum do app). */
function fraseDaRecusa(rota: Rota, status: number, corpo: unknown): string | null {
  const codigo = ehObjeto(corpo) && ehObjeto(corpo.error) ? corpo.error.code : undefined;
  if (codigo === 'sem-fala') return MSG_SEM_FALA;
  if (codigo === 'nada-a-falar') return MSG_NADA_A_FALAR;
  if (status === 404) return MSG_AUDIO_SO_EM_CASA;
  if (status === 413) return MSG_GRAVACAO_GRANDE;
  if (status === 429) return MSG_MUITO_AUDIO;
  if (status === 503 || status === 504) return rota === 'fala' ? MSG_VOZ_FORA : MSG_TRANSCRICAO_FORA;
  return null;
}

export function criarClienteAudio(opcoes: { base: string; fetch?: typeof fetch; prazoMs?: number }): ClienteAudio {
  const base = opcoes.base.replace(/\/+$/, '');
  const chamar = opcoes.fetch ?? ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args));

  async function pedir(rota: Rota, acesso: string, corpo: unknown, campo: 'texto' | 'audio', prazo: number): Promise<ResultadoMovel<string>> {
    const controle = new AbortController();
    const relogio = setTimeout(() => controle.abort(), opcoes.prazoMs ?? prazo);
    try {
      const resposta = await chamar(`${base}/v1/desktop/audio/${rota}`, {
        method: 'POST',
        headers: { Accept: 'application/json', Authorization: `Bearer ${acesso}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(corpo),
        signal: controle.signal,
        redirect: 'error',
      });
      const texto = await resposta.text();
      let lido: unknown = null;
      try { lido = texto ? JSON.parse(texto) : null; } catch { lido = null; }
      if (resposta.status < 200 || resposta.status >= 300) {
        const frase = fraseDaRecusa(rota, resposta.status, lido);
        return frase ? erro('entrada-invalida', frase) : { ok: false, erro: erroDaResposta(resposta.status, lido) };
      }
      const valor = ehObjeto(lido) ? lido[campo] : null;
      return typeof valor === 'string' && valor.trim() ? ok(valor.trim()) : erro('yui-fora-do-ar', 'Resposta inesperada da Yui');
    } catch (e) {
      const abortou = controle.signal.aborted || (e instanceof Error && e.name === 'AbortError');
      return erro(abortou ? 'tempo-esgotado' : 'yui-fora-do-ar');
    } finally {
      clearTimeout(relogio);
    }
  }

  return {
    transcrever: (acesso, audio, formato) => pedir('transcricao', acesso, { audio, formato, origem: 'gravacao' }, 'texto', PRAZO_TRANSCRICAO_MS),
    falar: (acesso, texto) => pedir('fala', acesso, { texto }, 'audio', PRAZO_FALA_MS),
  };
}
