// As abas do app do celular: Chat, Central, Lembretes e Memória com texto, e a Conta só com o ícone (rótulo para o leitor de tela).
import type { NomeDoIcone } from './iconesTipos.ts';

export type AbaDoApp = 'chat' | 'central' | 'lembretes' | 'memoria' | 'conta';

export interface AbaInfo {
  chave: AbaDoApp;
  rotulo: string;
  icone: NomeDoIcone;
  mostraRotulo: boolean;
}

export const ABAS: readonly AbaInfo[] = [
  { chave: 'chat', rotulo: 'Chat', icone: 'chat', mostraRotulo: true },
  { chave: 'central', rotulo: 'Central', icone: 'central', mostraRotulo: true },
  { chave: 'lembretes', rotulo: 'Lembretes', icone: 'lembretes', mostraRotulo: true },
  { chave: 'memoria', rotulo: 'Memória', icone: 'memoria', mostraRotulo: true },
  { chave: 'conta', rotulo: 'Conta', icone: 'conta', mostraRotulo: false },
];
