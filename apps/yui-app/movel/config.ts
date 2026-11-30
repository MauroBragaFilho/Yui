// Endereços do build. O Expo troca process.env.EXPO_PUBLIC_* pelo valor na hora do build (precisa aparecer escrito assim).
import { resolverBaseDaYui, type BaseDaYui } from './enderecoLogic.ts';

export const ENDERECOS_DO_BUILD: string = process.env.EXPO_PUBLIC_YUI_SERVER_URLS ?? '';

export function baseDoBuild(): BaseDaYui {
  return resolverBaseDaYui(ENDERECOS_DO_BUILD);
}
