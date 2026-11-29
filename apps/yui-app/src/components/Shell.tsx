import React, { useState } from 'react';
import { Image, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, fonts, radius, spacing, type } from '../theme.ts';
import { getTheme, setTheme, type ThemeMode } from '../web.ts';
import { useLayout } from '../layout.ts';
import { areaDe, areasDaBarra, type Area, type AreaKey, type Rota } from '../nav.ts';
import { Icon, IconButton } from './ui.tsx';

type Props = {
  rota: Rota;
  /** Abre a área (a tela de entrada dela). */
  onArea: (area: AreaKey) => void;
  dono: boolean;
  roleLabel: string;
  onLogout: () => void;
  children: React.ReactNode;
};

const KEY_COLLAPSED = 'yui.sidebar.collapsed';

function loadCollapsed(): boolean {
  if (Platform.OS !== 'web') return false;
  try {
    return localStorage.getItem(KEY_COLLAPSED) === '1';
  } catch {
    return false;
  }
}

/** Atributos de acessibilidade na web: item atual da navegação (`aria-current="page"`). */
const atual = (ativo: boolean) => (Platform.OS === 'web' ? ({ 'aria-current': ativo ? 'page' : undefined } as any) : null);
const comoNavegacao = (rotulo: string) => (Platform.OS === 'web' ? ({ role: 'navigation', 'aria-label': rotulo } as any) : null);

/**
 * Casca do app (painel v2, etapa 3): as 5 áreas. Em tela larga, barra lateral com as áreas (a Administração ganha a subnavegação em
 * coluna dentro da própria tela). No celular: barra de cima com o perfil (menu com Administração, Você, tema e Sair), barra de baixo
 * com Central, Conversas, Conhecimento e Organização, e um botão discreto para falar com a Yui em qualquer tela.
 */
export function Shell({ rota, onArea, dono, roleLabel, onLogout, children }: Props) {
  const { largo } = useLayout();
  const [collapsed, setCollapsed] = useState(loadCollapsed);
  const [theme, setThemeState] = useState<ThemeMode>(getTheme);
  const [menu, setMenu] = useState(false);
  const areas = areasDaBarra(dono);
  // A tela "Você" não é uma área da barra: no celular o destaque fica no perfil; no PC, no item "Você" do rodapé.
  const areaAtiva: AreaKey = rota.area;

  function toggleTheme() {
    const next: ThemeMode = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    setThemeState(next);
  }

  if (!largo) {
    return (
      <View style={styles.root}>
        <View style={styles.topBar}>
          <Image source={require('../../assets/yui-avatar.webp')} style={styles.topAvatar} accessibilityLabel="Yui" />
          <Text style={styles.topTitle}>Yui</Text>
          <Pressable
            testID="btn-perfil"
            accessibilityRole="button"
            accessibilityLabel="Menu do perfil"
            onPress={() => setMenu(true)}
            style={[styles.perfil, areaAtiva === 'voce' && { backgroundColor: colors.accentLight }]}
          >
            <Icon name="monitor_heart" size={20} color={areaAtiva === 'voce' || areaAtiva === 'admin' ? colors.accentText : colors.muted} />
            <Text style={styles.perfilTexto}>{roleLabel}</Text>
          </Pressable>
        </View>
        <View style={styles.main}>{children}</View>
        {areaAtiva !== 'conversas' ? (
          <Pressable testID="btn-falar-com-yui" accessibilityRole="button" accessibilityLabel="Falar com a Yui" onPress={() => onArea('conversas')} style={styles.falar}>
            <Image source={require('../../assets/yui-avatar.webp')} style={styles.falarAvatar} accessibilityLabel="" />
          </Pressable>
        ) : null}
        <View style={styles.bottomBar} {...comoNavegacao('Áreas do painel')}>
          {/* No celular a Administração fica no menu do perfil: a barra tem só 4 destinos. */}
          {areas.filter((a) => a.key !== 'admin').map((a) => (
            <BottomItem key={a.key} area={a} ativo={a.key === areaAtiva} onPress={() => onArea(a.key)} />
          ))}
        </View>
        <PerfilMenu
          visivel={menu}
          onFechar={() => setMenu(false)}
          dono={dono}
          roleLabel={roleLabel}
          theme={theme}
          onTema={toggleTheme}
          onArea={(a) => { setMenu(false); onArea(a); }}
          onLogout={() => { setMenu(false); onLogout(); }}
        />
      </View>
    );
  }

  function toggleCollapsed() {
    const next = !collapsed;
    setCollapsed(next);
    if (Platform.OS === 'web') {
      try {
        localStorage.setItem(KEY_COLLAPSED, next ? '1' : '0');
      } catch {
        /* sem armazenamento: vale só nesta sessão */
      }
    }
  }

  return (
    <View style={[styles.root, { flexDirection: 'row' }]}>
      <View style={[styles.sidebar, { width: collapsed ? 64 : 232 }]}>
        <View style={[styles.brand, collapsed && styles.brandCollapsed]}>
          {collapsed ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Expandir menu" onPress={toggleCollapsed}>
              <Image source={require('../../assets/yui-avatar.webp')} style={styles.brandAvatar} accessibilityLabel="Yui" />
            </Pressable>
          ) : (
            <>
              <Image source={require('../../assets/yui-avatar.webp')} style={styles.brandAvatar} accessibilityLabel="Yui" />
              <View style={{ flexShrink: 1 }}>
                <Text style={styles.brandMark}>Yui</Text>
                <Text numberOfLines={1} style={styles.brandText}>Painel de controle</Text>
              </View>
              <IconButton icon="menu_open" label="Recolher menu" size={32} onPress={toggleCollapsed} style={{ marginLeft: 'auto' }} />
            </>
          )}
        </View>

        <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.nav} {...comoNavegacao('Áreas do painel')}>
          {areas.map((a) => (
            <NavItem key={a.key} testID={a.testID} icon={a.icon} label={a.label} active={a.key === areaAtiva} collapsed={collapsed} onPress={() => onArea(a.key)} />
          ))}
        </ScrollView>

        <View style={styles.footer}>
          {Platform.OS === 'web' ? (
            <NavItem testID="btn-theme" icon={theme === 'dark' ? 'light_mode' : 'dark_mode'} label={theme === 'dark' ? 'Tema claro' : 'Tema escuro'} collapsed={collapsed} onPress={toggleTheme} />
          ) : null}
          <NavItem testID={areaDe('voce').testID} icon={areaDe('voce').icon} label={`Você · ${roleLabel}`} active={areaAtiva === 'voce'} collapsed={collapsed} onPress={() => onArea('voce')} />
        </View>
      </View>

      <View style={styles.main}>{children}</View>
    </View>
  );
}

function BottomItem({ area, ativo, onPress }: { area: Area; ativo: boolean; onPress: () => void }) {
  return (
    <Pressable testID={area.testID} accessibilityRole="button" accessibilityLabel={area.label} accessibilityState={{ selected: ativo }} {...atual(ativo)} onPress={onPress} style={styles.tab}>
      <View style={[styles.tabIcon, ativo && { backgroundColor: colors.accentLight }]}>
        <Icon name={area.icon} size={22} color={ativo ? colors.accentText : colors.muted} />
      </View>
      <Text numberOfLines={1} style={[styles.tabLabel, { color: ativo ? colors.accentText : colors.muted }]}>{area.label}</Text>
    </Pressable>
  );
}

/** Menu do perfil no celular: Administração (só o dono), Você (perfil), aparência e Sair. */
function PerfilMenu({ visivel, onFechar, dono, roleLabel, theme, onTema, onArea, onLogout }: { visivel: boolean; onFechar: () => void; dono: boolean; roleLabel: string; theme: ThemeMode; onTema: () => void; onArea: (a: AreaKey) => void; onLogout: () => void }) {
  return (
    <Modal transparent animationType="fade" visible={visivel} onRequestClose={onFechar}>
      <Pressable testID="perfil-fundo" accessibilityLabel="Fechar o menu" style={styles.menuFundo} onPress={onFechar}>
        <View style={styles.menuCaixa} accessibilityViewIsModal>
          <Text style={styles.menuTitulo}>{roleLabel}</Text>
          {dono ? <MenuItem testID="menu-admin" icon="admin_panel_settings" label="Administração" onPress={() => onArea('admin')} /> : null}
          <MenuItem testID="menu-voce" icon="monitor_heart" label="Você: perfil e aparência" onPress={() => onArea('voce')} />
          {Platform.OS === 'web' ? <MenuItem testID="menu-tema" icon={theme === 'dark' ? 'light_mode' : 'dark_mode'} label={theme === 'dark' ? 'Tema claro' : 'Tema escuro'} onPress={onTema} /> : null}
          <MenuItem testID="menu-sair" icon="logout" label="Sair" perigo onPress={onLogout} />
        </View>
      </Pressable>
    </Modal>
  );
}

function MenuItem({ icon, label, onPress, testID, perigo }: { icon: string; label: string; onPress: () => void; testID?: string; perigo?: boolean }) {
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={(s: any) => [styles.menuItem, s.hovered && { backgroundColor: colors.surfaceAlt }]}>
      <Icon name={icon} size={22} color={perigo ? colors.danger : colors.muted} />
      <Text style={[type.body, { color: perigo ? colors.danger : colors.text, fontWeight: '600' }]}>{label}</Text>
    </Pressable>
  );
}

function NavItem({
  icon,
  label,
  active = false,
  collapsed,
  onPress,
  testID,
}: {
  icon: string;
  label: string;
  active?: boolean;
  collapsed: boolean;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      {...atual(active)}
      onPress={onPress}
      style={(state: any) => [
        styles.navItem,
        collapsed && styles.navItemCollapsed,
        // Só o item ativo tem fundo roxo; hover e foco ganham o fundo de superfície (a borda discreta não aparecia).
        active ? { backgroundColor: colors.accentLight, borderColor: colors.accent } : state.hovered || state.focused ? { backgroundColor: colors.surfaceAlt } : null,
      ]}
    >
      <Icon name={icon} size={24} color={active ? colors.accentText : colors.muted} />
      {collapsed ? null : (
        <Text numberOfLines={1} style={[styles.navLabel, { color: active ? colors.accentText : colors.muted }]}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  main: { flex: 1, minWidth: 0 },
  sidebar: {
    backgroundColor: colors.surface,
    borderRightWidth: 1,
    borderRightColor: colors.border,
  },
  brand: {
    height: 72,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  brandCollapsed: { justifyContent: 'center', paddingHorizontal: 0 },
  brandAvatar: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, borderColor: colors.border },
  brandMark: { ...type.section, color: colors.text, fontFamily: fonts.title },
  brandText: { ...type.caption, color: colors.muted },
  nav: { padding: spacing.md, gap: 4 },
  navItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  navItemCollapsed: { justifyContent: 'center', paddingHorizontal: 0 },
  navLabel: { ...type.body, fontWeight: '600', flexShrink: 1 },
  footer: { padding: spacing.md, gap: 4, borderTopWidth: 1, borderTopColor: colors.border },
  // celular
  topBar: { height: 52, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface },
  topAvatar: { width: 28, height: 28, borderRadius: 14 },
  topTitle: { ...type.section, color: colors.text, fontFamily: fonts.title, flex: 1 },
  perfil: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: 44, paddingHorizontal: spacing.md, borderRadius: radius.md },
  perfilTexto: { ...type.label, color: colors.muted },
  falar: { position: 'absolute', right: spacing.lg, bottom: 84, width: 48, height: 48, borderRadius: 24, borderWidth: 2, borderColor: colors.accent, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  falarAvatar: { width: 44, height: 44, borderRadius: 22 },
  bottomBar: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    // Respeita a área segura (iPhone sem botão): o viewport-fit=cover é ligado em web.ts.
    paddingBottom: (Platform.OS === 'web' ? 'calc(8px + env(safe-area-inset-bottom))' : spacing.sm) as any,
  },
  tab: { flex: 1, minWidth: 0, minHeight: 56, alignItems: 'center', paddingTop: spacing.sm, paddingHorizontal: 0, gap: 2 },
  tabIcon: { width: 48, maxWidth: '100%', height: 28, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  tabLabel: { ...type.caption, fontWeight: '600', textAlign: 'center' },
  menuFundo: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'flex-end', paddingTop: 56, paddingRight: spacing.md },
  menuCaixa: { width: 260, maxWidth: '100%', gap: 2, padding: spacing.sm, borderRadius: radius.md, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.surface },
  menuTitulo: { ...type.label, color: colors.muted, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  menuItem: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 44, paddingHorizontal: spacing.md, borderRadius: radius.md },
});
