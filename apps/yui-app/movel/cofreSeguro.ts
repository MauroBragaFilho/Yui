// Cofre do aparelho no celular: a renovação e os dados do aparelho ficam SÓ no expo-secure-store (Keystore do Android).
// O token de acesso nunca vai para o disco. Nada disso passa por AsyncStorage nem por log.
import * as SecureStore from 'expo-secure-store';
import { lerCredencial, type CofreDeAparelho } from './conexaoLogic.ts';
import { ITEM_DA_CREDENCIAL, type ItemSeguro } from './caminhoLogic.ts';

export const CHAVE_DO_APARELHO = ITEM_DA_CREDENCIAL;

/** O SecureStore como item seguro (usado pelo cofre da chave do acesso fora de casa, que é um item À PARTE da credencial). */
export const itemSeguro: ItemSeguro = {
  ler: (nome) => SecureStore.getItemAsync(nome),
  gravar: (nome, valor) => SecureStore.setItemAsync(nome, valor),
  apagar: (nome) => SecureStore.deleteItemAsync(nome),
};

export function criarCofreSeguro(): CofreDeAparelho {
  return {
    async carregar() {
      try {
        const texto = await SecureStore.getItemAsync(CHAVE_DO_APARELHO);
        return texto ? lerCredencial(texto) : null;
      } catch {
        return null;
      }
    },
    async salvar(credencial) {
      try {
        await SecureStore.setItemAsync(CHAVE_DO_APARELHO, JSON.stringify(credencial));
        return true;
      } catch {
        return false;
      }
    },
    async apagar() {
      try {
        await SecureStore.deleteItemAsync(CHAVE_DO_APARELHO);
      } catch {
        // sem acesso ao cofre: a credencial continua presa a este app
      }
    },
  };
}
