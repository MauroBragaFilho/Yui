// Liga a lógica pura ao celular: endereço do build, cofre (SecureStore), aleatório e sha256 (expo-crypto), plataforma.
import { Platform } from 'react-native';
import * as Crypto from 'expo-crypto';
import { criarClienteAudio } from './api/audioCliente.ts';
import { criarClienteConversas } from './api/conversasCliente.ts';
import { baseDoBuild, ENDERECOS_DO_BUILD } from './config.ts';
import { criarConexaoMovel } from './conexaoLogic.ts';
import { criarCofreSeguro, itemSeguro } from './cofreSeguro.ts';
import { criarCofreDaChave, criarRoteador } from './caminhoLogic.ts';
import { enderecosDoBuild, servidorGuardadoValeNoBuild } from './enderecoLogic.ts';

export const aleatorioSeguro = (bytes: number): Uint8Array => Crypto.getRandomBytes(bytes);

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, bytes.slice().buffer as ArrayBuffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Chave do acesso fora de casa: item próprio no SecureStore, separado da credencial do aparelho. */
export const cofreDaChave = criarCofreDaChave(itemSeguro);

/** O `fetch` de TODOS os pedidos à Yui: escolhe Tailscale ou Internet (Funnel) e põe a chave só no endereço público. */
export const roteador = criarRoteador({
  enderecos: enderecosDoBuild(ENDERECOS_DO_BUILD),
  lerChave: () => cofreDaChave.carregar(),
});

/** A única conexão do app (pareamento, renovação, chamadas autenticadas). */
export const conexao = criarConexaoMovel({
  resolverBase: baseDoBuild,
  fetch: roteador.fetch,
  servidorAceito: (servidor) => servidorGuardadoValeNoBuild(servidor, ENDERECOS_DO_BUILD),
  cofre: criarCofreSeguro(),
  plataforma: Platform.OS === 'ios' ? 'ios' : 'android',
  nomeDoAparelho: () => 'Celular',
  aleatorio: aleatorioSeguro,
  sha256Hex,
});

/** Cliente de conversas do servidor da vez (chamado dentro de `conexao.chamar`, que traz a base e o acesso). */
export const conversasDe = (base: string) => criarClienteConversas({ base, fetch: roteador.fetch });

/** Cliente do áudio (transcrever a gravação, ouvir a resposta), do mesmo jeito. */
export const audioDe = (base: string) => criarClienteAudio({ base, fetch: roteador.fetch });
