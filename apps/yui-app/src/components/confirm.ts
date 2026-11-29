import { Alert, Platform } from 'react-native';
import { abrirDialogo, tomDoVerbo, type TomDoDialogo } from '../confirmDialogLogic.ts';

/**
 * Confirmação com o verbo da ação. Na web abre o diálogo do painel (ConfirmHost, com o tema); sem ele montado cai no
 * window.confirm. No celular usa o Alert nativo. `tom` ('perigo' | 'normal') vem do verbo do botão quando não é dado.
 */
export function confirmAction(title: string, message: string, onYes: () => void, yesLabel = 'Confirmar', tom?: TomDoDialogo) {
  if (Platform.OS === 'web') {
    if (abrirDialogo({ titulo: title, mensagem: message, sim: yesLabel, tom, aoConfirmar: onYes })) return;
    // eslint-disable-next-line no-alert
    if (typeof window !== 'undefined' && window.confirm(`${title}\n\n${message}`)) onYes();
    return;
  }
  Alert.alert(title, message, [
    { text: 'Cancelar', style: 'cancel' },
    { text: yesLabel, style: (tom ?? tomDoVerbo(yesLabel)) === 'perigo' ? 'destructive' : 'default', onPress: onYes },
  ]);
}
