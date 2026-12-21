// Posição do celular SÓ para o tempo de rota. Primeiro plano apenas, nunca em segundo plano, e nada é guardado.
// Qualquer negação ou erro vira null: o pedido segue sem posição.
import * as Location from 'expo-location';

const IDADE_MAXIMA_MS = 120_000;
const PRAZO_MS = 8_000;

export interface Posicao { lat: number; lon: number }

export async function lerPosicao(): Promise<Posicao | null> {
  try {
    let permissao = await Location.getForegroundPermissionsAsync();
    // Só pergunta na primeira vez; depois respeita o que o dono decidiu no Android.
    if (!permissao.granted && permissao.status === Location.PermissionStatus.UNDETERMINED) {
      permissao = await Location.requestForegroundPermissionsAsync();
    }
    if (!permissao.granted) return null;

    const recente = await Location.getLastKnownPositionAsync({ maxAge: IDADE_MAXIMA_MS });
    if (recente) return { lat: recente.coords.latitude, lon: recente.coords.longitude };

    const atual = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), PRAZO_MS)),
    ]);
    return atual ? { lat: atual.coords.latitude, lon: atual.coords.longitude } : null;
  } catch {
    return null;
  }
}
