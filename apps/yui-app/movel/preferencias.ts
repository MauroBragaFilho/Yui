// Opções do celular guardadas no AsyncStorage (nada de segredo aqui): abrir os apps sozinha, usar a posição para rota e o áudio do chat.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { opcaoLigada } from './acoesLogic.ts';

export const CHAVE_ABRIR_SOZINHA = 'yui.movel.abrir-apps-sozinha';
export const CHAVE_USAR_LOCALIZACAO = 'yui.movel.usar-localizacao-rota';
export const CHAVE_ENVIAR_FALA = 'yui.movel.enviar-fala-direto';
export const CHAVE_LER_RESPOSTA = 'yui.movel.ler-resposta-da-fala';

export async function lerOpcao(chave: string): Promise<boolean> {
  try {
    return opcaoLigada(await AsyncStorage.getItem(chave));
  } catch {
    return opcaoLigada(null);
  }
}

export async function gravarOpcao(chave: string, ligada: boolean): Promise<void> {
  try {
    await AsyncStorage.setItem(chave, ligada ? '1' : '0');
  } catch {
    /* sem persistência: vale só até fechar o app */
  }
}
