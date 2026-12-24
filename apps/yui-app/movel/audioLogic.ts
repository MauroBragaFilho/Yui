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
export const MSG_GRAVACAO_INTERROMPIDA = 'Parei de gravar porque o app saiu da tela.';
export const MSG_NAO_TOCOU = 'Não consegui tocar a voz da Yui agora.';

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

/** O que a Yui lê: a resposta sem as marcas de formatação. O servidor corta em fim de frase. null = nada a ler. */
export function textoParaFalar(resposta: string): string | null {
  const limpo = tirarMarcas(resposta).trim();
  return limpo ? limpo.slice(0, 40_000) : null;
}

/** Depois de uma mensagem por voz, qual resposta ler sozinha: a última, da Yui, e só se ela não abriu outro app. */
export function respostaParaLer(bolhas: readonly BolhaDoChat[]): BolhaDoChat | null {
  const ultima = bolhas.at(-1);
  return ultima && ultima.role === 'assistant' && !ultima.acao && textoParaFalar(ultima.texto) ? ultima : null;
}
