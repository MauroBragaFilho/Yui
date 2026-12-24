// Peças visuais do app do celular (M1): botão, ícones desenhados com formas (sem emoji), cartão, orbe e avisos.
import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Alert, Animated, Easing, KeyboardAvoidingView, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius, spacing, type } from '../src/theme.ts';
import { animacaoDoOrbe, FRASE_PENSANDO, ORBE_CORES, type EstadoDoOrbe } from './orbeLogic.ts';

/** Toque mínimo de 44 px em todo controle. */
export const TOQUE = 44;

// ───────────────────────── ícones ─────────────────────────

import type { NomeDoIcone } from './iconesTipos.ts';
export type { NomeDoIcone };

/** Ícones simples feitos de Views (sem fonte de ícones e sem emoji). */
export function Icone({ nome, cor = colors.text, tamanho = 22 }: { nome: NomeDoIcone; cor?: string; tamanho?: number }) {
  const t = tamanho;
  const traco = Math.max(2, Math.round(t / 11));
  const caixa: ViewStyle = { width: t, height: t, alignItems: 'center', justifyContent: 'center' };
  switch (nome) {
    case 'chat':
      return (
        <View style={caixa} accessible={false}>
          <View style={{ width: t, height: t * 0.72, borderRadius: t * 0.22, borderWidth: traco, borderColor: cor }} />
          <View style={{ position: 'absolute', bottom: t * 0.04, left: t * 0.2, width: t * 0.22, height: t * 0.22, backgroundColor: cor, transform: [{ rotate: '45deg' }] }} />
        </View>
      );
    case 'central':
      return (
        <View style={[caixa, { flexDirection: 'row', flexWrap: 'wrap', gap: t * 0.12, alignContent: 'center' }]} accessible={false}>
          {[0, 1, 2, 3].map((i) => <View key={i} style={{ width: t * 0.4, height: t * 0.4, borderRadius: 3, borderWidth: traco, borderColor: cor }} />)}
        </View>
      );
    case 'lembretes':
      return (
        <View style={caixa} accessible={false}>
          <View style={{ width: t * 0.92, height: t * 0.92, borderRadius: t, borderWidth: traco, borderColor: cor }} />
          <View style={{ position: 'absolute', width: traco, height: t * 0.28, backgroundColor: cor, top: t * 0.2 }} />
          <View style={{ position: 'absolute', width: t * 0.22, height: traco, backgroundColor: cor, left: t * 0.5, top: t * 0.48 }} />
        </View>
      );
    case 'memoria':
      return (
        <View style={[caixa, { gap: t * 0.14 }]} accessible={false}>
          {[0.86, 0.62, 0.78].map((w, i) => <View key={i} style={{ width: t * w, height: traco + 1, borderRadius: 2, backgroundColor: cor }} />)}
        </View>
      );
    case 'conta':
      return (
        <View style={caixa} accessible={false}>
          <View style={{ width: t * 0.38, height: t * 0.38, borderRadius: t, borderWidth: traco, borderColor: cor }} />
          <View style={{ width: t * 0.78, height: t * 0.36, marginTop: t * 0.08, borderTopLeftRadius: t, borderTopRightRadius: t, borderWidth: traco, borderBottomWidth: 0, borderColor: cor }} />
        </View>
      );
    case 'voltar':
      return (
        <View style={caixa} accessible={false}>
          <View style={{ width: t * 0.5, height: t * 0.5, borderLeftWidth: traco, borderBottomWidth: traco, borderColor: cor, transform: [{ rotate: '45deg' }], marginLeft: t * 0.12 }} />
        </View>
      );
    case 'apagar':
      return (
        <View style={caixa} accessible={false}>
          <View style={{ width: t * 0.62, height: t * 0.62, borderWidth: traco, borderTopWidth: 0, borderBottomLeftRadius: 4, borderBottomRightRadius: 4, borderColor: cor, marginTop: t * 0.12 }} />
          <View style={{ position: 'absolute', top: t * 0.14, width: t * 0.82, height: traco, backgroundColor: cor }} />
          <View style={{ position: 'absolute', top: t * 0.04, width: t * 0.3, height: traco, backgroundColor: cor }} />
        </View>
      );
    case 'mais':
      return (
        <View style={caixa} accessible={false}>
          <View style={{ position: 'absolute', width: t * 0.7, height: traco + 1, backgroundColor: cor }} />
          <View style={{ position: 'absolute', width: traco + 1, height: t * 0.7, backgroundColor: cor }} />
        </View>
      );
    case 'enviar':
      return (
        <View style={caixa} accessible={false}>
          <View style={{ width: t * 0.5, height: t * 0.5, borderLeftWidth: traco + 1, borderTopWidth: traco + 1, borderColor: cor, transform: [{ rotate: '45deg' }], marginTop: t * 0.2 }} />
          <View style={{ position: 'absolute', width: traco + 1, height: t * 0.7, backgroundColor: cor, top: t * 0.2 }} />
        </View>
      );
    case 'microfone':
      return (
        <View style={caixa} accessible={false}>
          <View style={{ position: 'absolute', top: 0, width: t * 0.36, height: t * 0.56, borderRadius: t, backgroundColor: cor }} />
          <View style={{ position: 'absolute', top: t * 0.32, width: t * 0.66, height: t * 0.42, borderWidth: traco, borderTopWidth: 0, borderBottomLeftRadius: t, borderBottomRightRadius: t, borderColor: cor }} />
          <View style={{ position: 'absolute', top: t * 0.72, width: traco, height: t * 0.2, backgroundColor: cor }} />
          <View style={{ position: 'absolute', bottom: 0, width: t * 0.42, height: traco, backgroundColor: cor }} />
        </View>
      );
    case 'som':
      return (
        <View style={[caixa, { flexDirection: 'row', gap: Math.max(2, t * 0.1) }]} accessible={false}>
          {[0.36, 0.72, 1, 0.6, 0.3].map((h, i) => <View key={i} style={{ width: traco, height: t * h * 0.8, borderRadius: traco, backgroundColor: cor }} />)}
        </View>
      );
    case 'parar':
      return (
        <View style={caixa} accessible={false}>
          <View style={{ width: t * 0.58, height: t * 0.58, borderRadius: 3, backgroundColor: cor }} />
        </View>
      );
  }
}

// ───────────────────────── botões e blocos ─────────────────────────

type VarianteDoBotao = 'primario' | 'secundario' | 'perigo' | 'quieto';

export function Botao({
  rotulo, onPress, variante = 'primario', desabilitado, ocupado, rotuloAcessivel, style,
}: {
  rotulo: string; onPress: () => void; variante?: VarianteDoBotao; desabilitado?: boolean; ocupado?: boolean; rotuloAcessivel?: string; style?: StyleProp<ViewStyle>;
}) {
  const fora = Boolean(desabilitado || ocupado);
  const fundo = fora ? colors.disabledBg : variante === 'primario' ? colors.btnBg : variante === 'perigo' ? colors.dangerSolid : 'transparent';
  const texto = fora ? colors.disabledFg : variante === 'primario' ? colors.btnFg : variante === 'perigo' ? colors.dangerFg : colors.text;
  const borda = variante === 'secundario' ? colors.borderStrong : 'transparent';
  return (
    <Pressable
      onPress={fora ? undefined : onPress}
      accessibilityRole="button"
      accessibilityLabel={rotuloAcessivel ?? rotulo}
      accessibilityState={{ disabled: fora, busy: Boolean(ocupado) }}
      style={({ pressed }) => [estilos.botao, { backgroundColor: fundo, borderColor: borda, opacity: pressed ? 0.8 : 1 }, style]}
    >
      {ocupado ? <ActivityIndicator color={texto} /> : <Text style={[type.label, { color: texto }]} numberOfLines={1}>{rotulo}</Text>}
    </Pressable>
  );
}

/** Botão só com ícone (área de toque de 44 px). */
export function BotaoIcone({ icone, rotulo, onPress, cor = colors.text, desabilitado }: { icone: NomeDoIcone; rotulo: string; onPress: () => void; cor?: string; desabilitado?: boolean }) {
  return (
    <Pressable
      onPress={desabilitado ? undefined : onPress}
      accessibilityRole="button"
      accessibilityLabel={rotulo}
      accessibilityState={{ disabled: Boolean(desabilitado) }}
      hitSlop={4}
      style={({ pressed }) => [estilos.botaoIcone, { opacity: pressed ? 0.6 : desabilitado ? 0.4 : 1 }]}
    >
      <Icone nome={icone} cor={cor} />
    </Pressable>
  );
}

export function Cartao({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[estilos.cartao, style]}>{children}</View>;
}

/** Tela com campo de texto: encolhe até o topo do teclado, para ele nunca cobrir o campo nem o botão.
 *  O Android não faz isso sozinho, porque o app é desenhado de ponta a ponta. A conta é feita na posição da janela: por isso entra a margem de cima. */
export function TelaComTeclado({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const { top } = useSafeAreaInsets();
  return <KeyboardAvoidingView style={style} behavior="padding" keyboardVerticalOffset={top}>{children}</KeyboardAvoidingView>;
}

export function Cabecalho({ titulo, esquerda, direita }: { titulo: string; esquerda?: React.ReactNode; direita?: React.ReactNode }) {
  return (
    <View style={estilos.cabecalho}>
      <View style={estilos.cabLado}>{esquerda}</View>
      <Text style={[type.section, { color: colors.text, flex: 1, textAlign: 'center' }]} numberOfLines={1} accessibilityRole="header">{titulo}</Text>
      <View style={[estilos.cabLado, { alignItems: 'flex-end' }]}>{direita}</View>
    </View>
  );
}

export function Vazio({ texto }: { texto: string }) {
  return <Text style={[type.body, { color: colors.muted, textAlign: 'center', padding: spacing.xl }]}>{texto}</Text>;
}

export function Carregando({ texto = 'Carregando…' }: { texto?: string }) {
  return (
    <View style={{ padding: spacing.xl, alignItems: 'center', gap: spacing.sm }} accessibilityLiveRegion="polite">
      <ActivityIndicator color={colors.accentText} />
      <Text style={[type.hint, { color: colors.muted }]}>{texto}</Text>
    </View>
  );
}

export function Falha({ texto, onTentar }: { texto: string; onTentar?: () => void }) {
  return (
    <View style={[estilos.cartao, { backgroundColor: colors.dangerBg, borderColor: colors.danger, margin: spacing.lg, gap: spacing.md }]} accessibilityRole="alert">
      <Text style={[type.body, { color: colors.danger }]}>{texto}</Text>
      {onTentar ? <Botao rotulo="Tentar de novo" variante="secundario" onPress={onTentar} /> : null}
    </View>
  );
}

/** Pergunta antes de uma ação que não dá para desfazer (diálogo nativo, acessível). */
export function confirmar(texto: string, rotuloDoOk: string, aoConfirmar: () => void): void {
  Alert.alert('Confirmar', texto, [
    { text: 'Cancelar', style: 'cancel' },
    { text: rotuloDoOk, style: 'destructive', onPress: aoConfirmar },
  ], { cancelable: true });
}

// ───────────────────────── orbe ─────────────────────────

/** Orbe animado (núcleo e dois anéis que pulsam). Com "reduzir movimento" no sistema, fica parado. */
export function Orbe({ estado = 'reasoning', tamanho = 28 }: { estado?: EstadoDoOrbe; tamanho?: number }) {
  const [reduzir, setReduzir] = useState(false);
  useEffect(() => {
    let vivo = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => vivo && setReduzir(v)).catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', (v) => setReduzir(Boolean(v)));
    return () => { vivo = false; sub.remove(); };
  }, []);

  const cfg = animacaoDoOrbe(estado, reduzir);
  const pulso = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduzir) { pulso.setValue(0); return undefined; }
    const loop = Animated.loop(Animated.timing(pulso, { toValue: 1, duration: cfg.periodoMs, easing: Easing.out(Easing.quad), useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [pulso, reduzir, cfg.periodoMs]);

  const anel = (atraso: number) => {
    const fase = Animated.modulo(Animated.add(pulso, atraso), 1);
    return {
      opacity: reduzir ? 0.5 : fase.interpolate({ inputRange: [0, 1], outputRange: [1 - cfg.opacidadeMinima * 0.2, cfg.opacidadeMinima * 0] }),
      transform: [{ scale: fase.interpolate({ inputRange: [0, 1], outputRange: [0.6, cfg.escalaMaxima] }) }],
    };
  };
  const nucleo = tamanho * 0.42;
  return (
    <View style={{ width: tamanho, height: tamanho, alignItems: 'center', justifyContent: 'center' }} accessible accessibilityLabel={FRASE_PENSANDO} importantForAccessibility="yes">
      <Animated.View style={[{ position: 'absolute', width: tamanho, height: tamanho, borderRadius: tamanho, borderWidth: 2, borderColor: ORBE_CORES.anel }, anel(0)]} />
      <Animated.View style={[{ position: 'absolute', width: tamanho, height: tamanho, borderRadius: tamanho, backgroundColor: ORBE_CORES.brilho }, anel(0.5)]} />
      <View style={{ width: nucleo, height: nucleo, borderRadius: nucleo, backgroundColor: ORBE_CORES.nucleo }} />
    </View>
  );
}

export function Pensando() {
  return (
    <View style={estilos.pensando} accessibilityLiveRegion="polite">
      <Orbe />
      <Text style={[type.body, { color: colors.muted }]}>{FRASE_PENSANDO}</Text>
    </View>
  );
}

const estilos = StyleSheet.create({
  botao: { minHeight: TOQUE, paddingHorizontal: spacing.lg, borderRadius: radius.pill, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  botaoIcone: { width: TOQUE, height: TOQUE, alignItems: 'center', justifyContent: 'center' },
  cartao: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radius.md, padding: spacing.lg },
  cabecalho: { minHeight: 52, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.bg },
  cabLado: { width: TOQUE + spacing.sm, alignItems: 'flex-start' },
  pensando: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm, paddingHorizontal: spacing.lg, minHeight: TOQUE },
});
