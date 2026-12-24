// Regras do áudio do chat, sem React nem biblioteca nativa (para testar): tempo da gravação, para onde vai o texto entendido e o que a Yui lê em voz alta.
import { MAX_FALA, type BolhaDoChat } from './chatLogic.ts';
import { tirarMarcas } from './markdownLogic.ts';

/** A gravação para sozinha aqui (uma fala de chat; o servidor aceita bem mais). */
export const LIMITE_DA_GRAVACAO_MS = 120_000;
/** Menos que isto foi um toque sem querer. */
export const MINIMO_DA_GRAVACAO_MS = 700;
/** O m4a em AAC é aceito direto pela transcrição, sem conversão no servidor. */
export const FORMATO_DA_GRAVACAO = 'm4a';

export const MSG_GRAVACAO_CURTA = 'Gravação curta demais. Toque no microfone, fale e toque em enviar.';
export const MSG_SEM_MICROFONE = 'A Yui não tem permissão para usar o microfone. Libere nas permissões do app, no Android.';
export const MSG_GRAVACAO_FALHOU = 'Não consegui gravar agora. Veja se outro app está usando o microfone.';
export const MSG_GRAVACAO_INTERROMPIDA = 'Descartei a gravação porque o chat saiu da tela.';
export const MSG_NAO_TOCOU = 'Não consegui tocar a voz da Yui agora.';
export const MSG_NADA_PARA_LER = 'Essa resposta só tem código, então não há o que ler em voz alta.';

/** 7 s vira "0:07". */
export function tempoDaGravacao(ms: number): string {
  const s = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** O texto entendido entra depois do que já estava escrito. */
export const juntarAoCampo = (atual: string, dito: string): string => [atual.trim(), dito.trim()].filter(Boolean).join(' ');

/** Vai direto para a Yui, ou fica no campo para conferir? Direto só com a opção ligada, o campo vazio e um texto que cabe numa mensagem. */
export function destinoDaFala({ campo, dito, enviarDireto }: { campo: string; dito: string; enviarDireto: boolean }): 'enviar' | 'campo' {
  return enviarDireto && !campo.trim() && dito.trim().length > 0 && dito.trim().length <= MAX_FALA ? 'enviar' : 'campo';
}

/** O que a Yui lê: a resposta sem as marcas de formatação e sem os blocos de código. O servidor corta em fim de frase. null = nada a ler. */
export function textoParaFalar(resposta: string): string | null {
  const limpo = tirarMarcas(resposta, { semCodigo: true }).trim();
  return limpo ? limpo.slice(0, 40_000) : null;
}

/** Depois de uma mensagem por voz, qual resposta ler sozinha: a última, da Yui, e só se ela não abriu outro app. */
export function respostaParaLer(bolhas: readonly BolhaDoChat[]): BolhaDoChat | null {
  const ultima = bolhas.at(-1);
  return ultima && ultima.role === 'assistant' && !ultima.acao && textoParaFalar(ultima.texto) ? ultima : null;
}

/** Trocou de aba: a gravação aberta é descartada; o que já foi enviado para entender segue até a Yui. */
export const descartaAoSairDaAba = (estado: 'parado' | 'pedindo' | 'gravando' | 'entendendo'): boolean => estado === 'pedindo' || estado === 'gravando';

/** Arquivo temporário do áudio que sobrou (o app foi fechado no meio). Nunca casa com outro arquivo do cache. */
export const sobraDeAudio = (nome: string): boolean => /^(?:recording-[0-9a-f-]{36}\.m4a|yui-fala-\d+\.wav)$/i.test(nome);

/** Meio segundo de silêncio em WAV (8 kHz, mono, 16 bits). */
export function silencioWav(): Uint8Array {
  const amostras = 4_000;
  const v = new DataView(new ArrayBuffer(44 + amostras * 2));
  const escrever = (onde: number, texto: string) => { for (let i = 0; i < texto.length; i += 1) v.setUint8(onde + i, texto.charCodeAt(i)); };
  escrever(0, 'RIFF'); v.setUint32(4, 36 + amostras * 2, true); escrever(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 8_000, true); v.setUint32(28, 16_000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  escrever(36, 'data'); v.setUint32(40, amostras * 2, true);
  return new Uint8Array(v.buffer);
}
