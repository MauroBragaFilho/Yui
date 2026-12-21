// Duas opções do celular guardadas no AsyncStorage (nada de segredo aqui): abrir os apps sozinha e usar a posição para rota.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { opcaoLigada } from './acoesLogic.ts';

export const CHAVE_ABRIR_SOZINHA = 'yui.movel.abrir-apps-sozinha';
export const CHAVE_USAR_LOCALIZACAO = 'yui.movel.usar-localizacao-rota';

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
