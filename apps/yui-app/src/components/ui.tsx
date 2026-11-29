import React from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { colors, fonts, radius, spacing, type } from '../theme.ts';

/** Ícones Material Symbols (a mesma família do BDS) na web; no Android, um símbolo simples de texto. */
const ICON_FALLBACK: Record<string, string> = {
  chat_bubble: 'C',
  psychology: 'M',
  admin_panel_settings: 'A',
  monitor_heart: 'S',
  arrow_upward: '↑',
  menu_open: '≡',
  menu: '≡',
  light_mode: '○',
  dark_mode: '●',
  logout: '→',
  add_comment: '+',
  lock: '#',
  schedule: '·',
  delete: '×',
  warning: '!',
  error: '!',
  check_circle: '✓',
  cancel: '×',
  refresh: '⟳',
  dashboard: '▦',
  inbox: '○',
};

export function Icon({ name, size = 22, color = colors.text, style }: { name: string; size?: number; color?: string; style?: StyleProp<TextStyle> }) {
  if (Platform.OS === 'web') {
    return (
      <Text
        aria-hidden
        selectable={false}
        style={[{ fontFamily: fonts.icon, fontSize: size, lineHeight: size, color, fontWeight: '400', letterSpacing: 0 }, style]}
      >
        {name}
      </Text>
    );
  }
  return <Text style={[{ fontSize: size * 0.8, lineHeight: size, color, textAlign: 'center', width: size }, style]}>{ICON_FALLBACK[name] ?? '•'}</Text>;
}

type ButtonProps = {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'ghost' | 'secondary' | 'danger' | 'dangerOutline';
  disabled?: boolean;
  loading?: boolean;
  icon?: string;
  /** Compacto: não estica na linha (fica do tamanho do rótulo); a altura de toque continua 44. */
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

/** Botões: primário (roxo), secundário (contorno; `ghost` é o mesmo) e perigoso (vermelho). Todos com o mesmo raio e altura. */
export function Button({ label, onPress, variant: variantProp = 'primary', disabled, loading, icon, compact, style, testID }: ButtonProps) {
  const variant = variantProp === 'secondary' ? 'ghost' : variantProp;
  const off = disabled || loading;
  // Desabilitado: superfície neutra com rótulo "muted" (contraste legível), sem opacidade sobre a cor cheia.
  const fg = disabled ? colors.disabledFg : variant === 'primary' ? colors.btnFg : variant === 'danger' ? colors.dangerFg : variant === 'dangerOutline' ? colors.danger : colors.text;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      disabled={off}
      {...(Platform.OS === 'web' ? ({ title: label } as any) : null)}
      style={(state: any) => [
        styles.button,
        compact && styles.buttonCompact,
        variant === 'primary' && { backgroundColor: colors.btnBg, borderColor: 'transparent' },
        variant === 'danger' && { backgroundColor: colors.dangerSolid, borderColor: 'transparent' },
        variant === 'ghost' && { backgroundColor: state.hovered ? colors.surfaceAlt : 'transparent', borderColor: colors.borderStrong },
        variant === 'dangerOutline' && { backgroundColor: state.hovered ? colors.surfaceAlt : 'transparent', borderColor: colors.danger },
        disabled && { backgroundColor: colors.disabledBg, borderColor: colors.border },
        { opacity: disabled ? 1 : loading ? 0.7 : state.pressed ? 0.85 : state.hovered && variant !== 'ghost' && variant !== 'dangerOutline' ? 0.9 : 1 },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <View style={styles.buttonInner}>
          {icon ? <Icon name={icon} size={18} color={fg} /> : null}
          <Text style={[styles.buttonText, { color: fg }]}>{label}</Text>
        </View>
      )}
    </Pressable>
  );
}

/** Botão redondo só com ícone (enviar, recolher menu, trocar tema). */
export function IconButton({
  icon,
  label,
  onPress,
  filled = false,
  disabled,
  size = 40,
  testID,
  style,
}: {
  icon: string;
  label: string;
  onPress: () => void;
  filled?: boolean;
  disabled?: boolean;
  size?: number;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      disabled={disabled}
      {...(Platform.OS === 'web' ? ({ title: label } as any) : null)}
      style={(state: any) => [
        {
          width: size,
          height: size,
          borderRadius: radius.md,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: filled ? (disabled ? colors.surfaceAlt : colors.btnBg) : state.hovered ? colors.surfaceAlt : 'transparent',
          opacity: disabled && !filled ? 0.45 : state.pressed ? 0.85 : 1,
        },
        style,
      ]}
    >
      <Icon name={icon} size={Math.round(size * 0.5)} color={filled && !disabled ? colors.btnFg : colors.muted} />
    </Pressable>
  );
}

export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Badge({ label, color = colors.accentText }: { label: string; color?: string }) {
  // Fundo levemente tingido com a própria cor (só na web, onde há color-mix).
  const tint = Platform.OS === 'web' ? { backgroundColor: `color-mix(in srgb, ${color} 14%, transparent)` } : null;
  return (
    <View style={[styles.badge, { borderColor: color }, tint]}>
      <Text style={[styles.badgeText, { color }]}>{label}</Text>
    </View>
  );
}

/** Cabeçalho de página: título da tela, subtítulo logo abaixo, linha embaixo e ações à direita. */
export function PageHeader({ title, subtitle, right, voltar }: { title: string; subtitle?: string; right?: React.ReactNode; voltar?: { label: string; onPress: () => void; testID?: string } }) {
  const { width } = useWindowDimensions();
  const wide = width >= 900;
  const narrow = width < 600;
  return (
    <View
      style={[
        styles.pageHeader,
        { paddingHorizontal: wide ? spacing.xxl : spacing.lg },
        // No celular o título ocupa a linha de cima e as ações quebram para baixo (antes o título sumia com largura 0).
        narrow && { flexDirection: 'column', alignItems: 'stretch', justifyContent: 'center', gap: spacing.sm },
      ]}
    >
      <View style={{ flexShrink: 1, minWidth: narrow ? undefined : 120 }}>
        {voltar ? (
          <Pressable testID={voltar.testID ?? 'btn-voltar'} accessibilityRole="button" accessibilityLabel={`Voltar para ${voltar.label}`} onPress={voltar.onPress} style={styles.voltar}>
            <Icon name="chevron_right" size={20} color={colors.accentText} style={{ transform: [{ rotate: '180deg' }] }} />
            <Text style={[type.label, { color: colors.accentText }]}>{voltar.label}</Text>
          </Pressable>
        ) : null}
        <Text accessibilityRole="header" numberOfLines={narrow ? 2 : 1} style={styles.pageTitle}>
          {title}
        </Text>
        {subtitle ? (
          <Text numberOfLines={narrow ? 2 : 1} style={styles.pageSubtitle}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right ? <View style={[styles.pageRight, narrow && { flexWrap: 'wrap', flexShrink: 1 }]}>{right}</View> : null}
    </View>
  );
}

/** Título de seção dentro de uma tela (hierarquia: tela > seção > rótulo de campo). */
export function SectionHeading({ title, hint, right }: { title: string; hint?: string; right?: React.ReactNode }) {
  return (
    <View style={styles.sectionHeading}>
      <View style={{ flexShrink: 1, gap: 2 }}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>{title}</Text>
        {hint ? <Text style={styles.sectionHint}>{hint}</Text> : null}
      </View>
      {right}
    </View>
  );
}

/** Rótulo de campo (acima de entradas e valores). */
export function FieldLabel({ children }: { children: React.ReactNode }) {
  return <Text style={styles.fieldLabel}>{children}</Text>;
}

/**
 * Estado de carregamento, vazio ou erro, em português e com a mesma cara em todas as telas.
 * `onRetry` mostra o botão "Tentar de novo" (só no erro).
 */
export function StateView({
  kind,
  title,
  message,
  onRetry,
  testID,
}: {
  kind: 'loading' | 'empty' | 'error';
  title?: string;
  message?: string;
  onRetry?: () => void;
  testID?: string;
}) {
  const color = kind === 'error' ? colors.danger : colors.muted;
  const heading = title ?? (kind === 'loading' ? 'Carregando…' : kind === 'error' ? 'Não foi possível carregar' : 'Nada por aqui ainda');
  return (
    <View testID={testID} accessibilityRole={kind === 'error' ? 'alert' : undefined} style={[styles.stateBox, kind === 'error' && { borderColor: colors.danger }]}>
      {kind === 'loading' ? <ActivityIndicator color={colors.accent} /> : <Icon name={kind === 'error' ? 'error' : 'inbox'} size={28} color={color} />}
      <Text style={[styles.stateTitle, kind === 'error' && { color: colors.danger }]}>{heading}</Text>
      {message ? <Text style={styles.stateText}>{message}</Text> : null}
      {kind === 'error' && onRetry ? <Button label="Tentar de novo" variant="ghost" onPress={onRetry} compact /> : null}
    </View>
  );
}

/**
 * Aviso de resultado de uma ação (etapa 1 do painel v2, parecer da Liz): ícone + texto (não só a cor), anunciado pelo leitor de tela
 * (região "polite"; erro como alerta). Sucesso some sozinho (useAviso); erro fica.
 */
export function AvisoDeResultado({ aviso, testID }: { aviso: { tipo: 'ok' | 'erro'; texto: string } | null | undefined; testID?: string }) {
  const erro = aviso?.tipo === 'erro';
  const cor = erro ? colors.danger : colors.success;
  // O contêiner da região viva fica sempre montado (vazio, sem altura): leitor de tela só anuncia mudança numa região que já existia.
  return (
    <View
      testID={testID}
      accessibilityRole={erro ? 'alert' : undefined}
      accessibilityLiveRegion={erro ? 'assertive' : 'polite'}
      {...(Platform.OS === 'web' ? ({ 'aria-live': erro ? 'assertive' : 'polite', role: erro ? 'alert' : 'status' } as any) : null)}
      style={aviso ? { flexDirection: 'row', alignItems: 'flex-start', gap: 6 } : undefined}
    >
      {aviso ? <Icon name={erro ? 'error' : 'check_circle'} size={16} color={cor} /> : null}
      {aviso ? <Text style={[type.hint, { color: cor, flexShrink: 1 }]}>{erro ? 'Erro: ' : ''}{aviso.texto}</Text> : null}
    </View>
  );
}

/**
 * Diálogo de confirmação com o tema do painel (no lugar do window.confirm): título, mensagem, Cancelar e o botão com o VERBO da
 * ação. `tom="perigo"` pinta o botão de vermelho; `normal`, de roxo. Esc, o toque fora e o botão Voltar cancelam.
 */
export function ConfirmDialog({ visible, titulo, mensagem, sim, tom = 'normal', onCancelar, onConfirmar }: { visible: boolean; titulo: string; mensagem: string; sim: string; tom?: 'perigo' | 'normal'; onCancelar: () => void; onConfirmar: () => void }) {
  return (
    <Modal transparent animationType="fade" visible={visible} onRequestClose={onCancelar} accessibilityViewIsModal>
      <Pressable testID="confirm-fundo" accessibilityLabel="Fechar sem confirmar" style={styles.dialogFundo} onPress={onCancelar}>
        <Pressable
          testID="confirm-dialogo"
          accessibilityRole="alert"
          onPress={() => {}}
          {...(Platform.OS === 'web' ? ({ role: 'alertdialog', 'aria-modal': true, 'aria-label': titulo } as any) : null)}
          style={styles.dialogCaixa}
        >
          <Text accessibilityRole="header" style={styles.dialogTitulo}>{titulo}</Text>
          <Text style={styles.dialogMensagem}>{mensagem}</Text>
          <View style={styles.dialogBotoes}>
            <Button testID="confirm-cancelar" label="Cancelar" variant="ghost" onPress={onCancelar} />
            <Button testID="confirm-sim" label={sim} variant={tom === 'perigo' ? 'danger' : 'primary'} onPress={onConfirmar} />
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/**
 * Lista de ações de uma linha (o menu aberto pelo botão "⋮"): uma ação por linha de 44 px, a perigosa em vermelho.
 * Quem usa decide quando abrir (estado da linha) e mostra a lista logo abaixo da linha. Escolher uma ação chama `onEscolher` (para fechar) e depois a ação.
 */
export function ListaDeAcoes({ itens, onEscolher, testID }: { itens: { key: string; label: string; onPress: () => void; perigo?: boolean; testID?: string }[]; onEscolher?: () => void; testID?: string }) {
  return (
    <View testID={testID} style={styles.listaAcoes} {...(Platform.OS === 'web' ? ({ role: 'menu' } as any) : null)}>
      {itens.map((i) => (
        <Pressable
          key={i.key}
          testID={i.testID}
          accessibilityRole="button"
          accessibilityLabel={i.label}
          {...(Platform.OS === 'web' ? ({ role: 'menuitem' } as any) : null)}
          onPress={() => { onEscolher?.(); i.onPress(); }}
          style={(s: any) => [styles.itemDeAcao, s.hovered ? { backgroundColor: colors.surfaceAlt } : null]}
        >
          <Text style={[type.body, { color: i.perigo ? colors.danger : colors.text, fontWeight: '600' }]}>{i.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** Nome da etapa 2 do painel v2 para o aviso de resultado (ícone + texto, aria-live, sucesso some sozinho): o mesmo componente. */
export const Feedback = AvisoDeResultado;

/**
 * Campo de texto único do painel: 44 px de altura, raio md, borda de contraste (3:1), fonte 16 (o iOS não dá zoom).
 * `label` aparece acima e vira o nome acessível do campo; sem `label`, o nome acessível é o `accessibilityLabel` ou o `placeholder`
 * (nenhum campo fica sem nome para o leitor de tela). `erro` aparece embaixo do campo, como alerta; `ajuda`, em uma linha de apoio.
 */
export function TextField({ label, erro, ajuda, style, ...rest }: TextInputProps & { label?: string; erro?: string | null; ajuda?: string }) {
  const nome = rest.accessibilityLabel ?? label ?? rest.placeholder;
  // Campo embutido numa moldura própria (busca da pílula): sem borda, não força uma segunda.
  const semBorda = StyleSheet.flatten(style)?.borderWidth === 0;
  const campo = (
    <TextInput
      placeholderTextColor={colors.muted}
      {...rest}
      accessibilityLabel={nome}
      {...(Platform.OS === 'web' && erro ? ({ 'aria-invalid': true } as any) : null)}
      style={semBorda ? [styles.input, style] : [styles.input, style, { borderColor: erro ? colors.danger : colors.borderStrong, borderRadius: radius.md }]}
    />
  );
  if (!label && !erro && !ajuda) return campo;
  return (
    <View style={{ gap: spacing.xs }}>
      {label ? <Text style={styles.fieldLabel}>{label}</Text> : null}
      {campo}
      {ajuda && !erro ? <Text style={styles.sectionHint}>{ajuda}</Text> : null}
      {erro ? (
        <Text accessibilityRole="alert" style={[type.hint, { color: colors.danger }]}>
          {erro}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * Chip de seleção (seções do painel, modos de entrada, valores de um ajuste).
 * `loading`: este chip está gravando (mostra o indicador e não aceita toque). `disabled`: outro pedido está em andamento.
 * `repetir={false}`: tocar no chip já marcado não faz nada (para chips que GRAVAM um valor: evita mandar o mesmo valor de novo).
 */
export function Chip({ label, on, onPress, testID, disabled, loading, repetir = true }: { label: string; on: boolean; onPress: () => void; testID?: string; disabled?: boolean; loading?: boolean; repetir?: boolean }) {
  const off = disabled || loading;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected: on, disabled: !!off, busy: !!loading }}
      onPress={() => { if (off || (on && !repetir)) return; onPress(); }}
      disabled={off}
      style={(state: any) => [styles.chip, on ? styles.chipOn : state.hovered && !off ? { backgroundColor: colors.surfaceAlt } : null, disabled && !on ? { opacity: 0.6 } : null]}
    >
      {loading ? <ActivityIndicator size="small" color={on ? colors.accentText : colors.muted} /> : <Text style={[styles.chipText, on && { color: colors.accentText }]}>{label}</Text>}
    </Pressable>
  );
}

export { TABS, tabVisible, type TabKey } from '../tabs.ts';

const styles = StyleSheet.create({
  button: {
    minHeight: 44,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonCompact: { alignSelf: 'flex-start', paddingHorizontal: spacing.md },
  buttonInner: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  buttonText: { ...type.body, fontWeight: '600' },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
  },
  badge: { borderWidth: 1, borderRadius: radius.sm, paddingHorizontal: spacing.sm, paddingVertical: 2, alignSelf: 'flex-start' },
  badgeText: { ...type.caption, fontWeight: '600' },
  pageHeader: {
    minHeight: 72,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.bg,
  },
  voltar: { flexDirection: 'row', alignItems: 'center', gap: 2, minHeight: 44, alignSelf: 'flex-start', marginLeft: -4 },
  pageTitle: { ...type.screen, color: colors.text, fontFamily: fonts.title, letterSpacing: -0.2 },
  pageSubtitle: { ...type.hint, color: colors.muted, marginTop: 2 },
  pageRight: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexShrink: 0 },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, marginTop: spacing.sm },
  sectionTitle: { ...type.section, color: colors.text, fontFamily: fonts.title },
  sectionHint: { ...type.hint, color: colors.muted },
  fieldLabel: { ...type.label, color: colors.muted },
  stateBox: {
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.xl,
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.border,
  },
  stateTitle: { ...type.body, color: colors.text, fontWeight: '600', textAlign: 'center' },
  stateText: { ...type.hint, color: colors.muted, textAlign: 'center', maxWidth: 420 },
  listaAcoes: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, backgroundColor: colors.surface, overflow: 'hidden' },
  itemDeAcao: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.lg },
  dialogFundo: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  dialogCaixa: { width: '100%', maxWidth: 440, gap: spacing.md, padding: spacing.xl, borderRadius: radius.md, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.surface },
  dialogTitulo: { ...type.section, color: colors.text, fontFamily: fonts.title },
  dialogMensagem: { ...type.body, color: colors.muted },
  dialogBotoes: { flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: spacing.sm },
  input: {
    ...type.input,
    backgroundColor: colors.inputBg,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    color: colors.text,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: 44,
  },
  chip: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.borderStrong },
  chipOn: { backgroundColor: colors.accentLight, borderColor: colors.accent },
  chipText: { ...type.label, color: colors.muted },
});
