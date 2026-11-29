import { useWindowDimensions } from 'react-native';

/** Um só conjunto de pontos de quebra do painel: compacto (< 600), médio (600 a 899) e largo (>= 900, com barra lateral). */
export const QUEBRA_COMPACTA = 600;
export const QUEBRA_LARGA = 900;

export function useLayout() {
  const { width } = useWindowDimensions();
  return { width, compacto: width < QUEBRA_COMPACTA, largo: width >= QUEBRA_LARGA };
}
