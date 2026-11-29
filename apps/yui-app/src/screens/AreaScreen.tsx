import React, { useCallback, useEffect, useRef } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { Me, YuiClient } from '../api/client.ts';
import { Icon, PageHeader, Chip } from '../components/ui.tsx';
import { useLayout } from '../layout.ts';
import { areaDe, destinoDe, destinosDaArea, gruposDaAdmin, rotaDaAba, trilha, type DestinoKey, type Rota } from '../nav.ts';
import { colors, radius, spacing, type } from '../theme.ts';
import type { TabKey } from '../tabs.ts';
import { ConfigPainel } from './AdminConfig.tsx';
import { Gta } from './AdminGta.tsx';
import { LiveDoYoutube } from './AdminLive.tsx';
import { Monitores } from './AdminMonitores.tsx';
import { Logs, Radio } from './AdminOps.tsx';
import { PlanosEAvisos } from './AdminPlanos.tsx';
import { Auditoria, Bans, Ferramentas, Geral, Ia, Integracoes, Memoria, Servidores } from './AdminScreen.tsx';
import { Tarefas } from './AdminTarefas.tsx';
import { Continuidade, Listas, Skills } from './AdminTransparencia.tsx';
import { ChatScreen } from './ChatScreen.tsx';
import { FilesScreen } from './FilesScreen.tsx';
import { MemoryScreen } from './MemoryScreen.tsx';
import { OverviewScreen } from './OverviewScreen.tsx';
import { RemindersScreen } from './RemindersScreen.tsx';
import { StatusScreen } from './StatusScreen.tsx';

type Props = {
  client: YuiClient;
  me: Me;
  rota: Rota;
  ir: (r: Rota) => void;
  onLogout: () => void;
};

/**
 * Uma tela de seção do antigo Admin, com cabeçalho (nome e trilha) e rolagem. A rolagem volta ao topo quando a seção muda
 * (e quando o filtro da Configuração muda): sem isso a lista nova abria no meio.
 */
function Pagina({ destino, rota, ir, children }: { destino: DestinoKey; rota: Rota; ir: (r: Rota) => void; children: (voltarAoTopo: () => void) => React.ReactNode }) {
  const { largo } = useLayout();
  const rolagem = useRef<ScrollView>(null);
  const voltarAoTopo = useCallback(() => rolagem.current?.scrollTo({ y: 0, animated: false }), []);
  useEffect(() => { voltarAoTopo(); }, [destino, voltarAoTopo]);
  const d = destinoDe(destino);
  // No celular a Administração é uma lista de seções: cada seção volta para a lista.
  const voltar = rota.area === 'admin' && !largo ? { label: 'Administração', onPress: () => ir({ area: 'admin', destino: null }), testID: 'admin-voltar' } : undefined;
  return (
    <View style={styles.root}>
      <PageHeader title={d.label} subtitle={trilha(rota)} voltar={voltar} />
      <ScrollView ref={rolagem} testID="admin-rolagem" contentContainerStyle={styles.content}>
        {children(voltarAoTopo)}
      </ScrollView>
    </View>
  );
}

function Conteudo({ client, me, rota, ir, onLogout }: Props) {
  const d = rota.destino as DestinoKey;
  const dono = me.role === 'OWNER';
  const pagina = (render: (voltarAoTopo: () => void) => React.ReactNode) => (
    <Pagina destino={d} rota={rota} ir={ir}>{render}</Pagina>
  );
  switch (d) {
    case 'central': return <OverviewScreen client={client} me={me} onNavigate={(t: TabKey) => ir(rotaDaAba(t, dono))} onIr={ir} />;
    case 'diagnostico': return <StatusScreen client={client} me={me} onLogout={onLogout} modo="diagnostico" onVoltar={() => ir({ area: 'central', destino: 'central' })} />;
    case 'voce': return <StatusScreen client={client} me={me} onLogout={onLogout} modo="voce" />;
    case 'chat': return <ChatScreen client={client} />;
    case 'memoria': return <MemoryScreen client={client} />;
    case 'arquivos': return <FilesScreen client={client} />;
    case 'lembretes': return <RemindersScreen client={client} />;
    case 'continuidade': return pagina(() => <Continuidade client={client} />);
    case 'listas': return pagina(() => <Listas client={client} />);
    case 'tarefas': return pagina(() => <Tarefas client={client} />);
    case 'planos': return pagina(() => <PlanosEAvisos client={client} />);
    case 'geral': return pagina(() => <Geral client={client} />);
    case 'servidores': return pagina(() => <Servidores client={client} />);
    case 'bans': return pagina(() => <Bans client={client} />);
    case 'radio': return pagina(() => <Radio client={client} />);
    case 'gta': return pagina(() => <Gta client={client} />);
    case 'live': return pagina(() => <LiveDoYoutube client={client} />);
    case 'monitores': return pagina(() => <Monitores client={client} />);
    case 'ia': return pagina(() => <Ia client={client} irParaConfig={() => ir({ area: 'admin', destino: 'config', param: 'Inteligência' })} />);
    case 'skills': return pagina(() => <Skills client={client} />);
    // Voz não tem formulário próprio: abre o grupo "Voz" da Configuração (o mesmo formulário, sem duplicar).
    case 'voz': return pagina((topo) => <ConfigPainel key="voz" client={client} grupoInicial="Voz" aoTrocarFiltro={topo} />);
    case 'integracoes': return pagina(() => <Integracoes client={client} />);
    case 'ferramentas': return pagina(() => <Ferramentas client={client} />);
    case 'auditoria': return pagina(() => <Auditoria client={client} />);
    case 'logs': return pagina(() => <Logs client={client} />);
    case 'memoria-outros': return pagina(() => <Memoria client={client} />);
    case 'config': return pagina((topo) => <ConfigPainel key={`config-${rota.param ?? ''}`} client={client} grupoInicial={rota.param ?? undefined} aoTrocarFiltro={topo} />);
    default: return null;
  }
}

/** Abas de uma área pequena (Conhecimento, Organização): uma fileira de chips no alto. */
function SubAbas({ rota, dono, ir }: { rota: Rota; dono: boolean; ir: (r: Rota) => void }) {
  const itens = destinosDaArea(rota.area, dono);
  if (itens.length < 2) return null;
  return (
    <View style={styles.subAbas} {...(Platform.OS === 'web' ? ({ role: 'navigation', 'aria-label': areaDe(rota.area).label } as any) : null)}>
      {itens.map((d) => (
        <Chip key={d.key} testID={d.testID} label={d.label} on={rota.destino === d.key} onPress={() => ir({ area: rota.area, destino: d.key })} />
      ))}
    </View>
  );
}

/** A Administração em tela larga: coluna com os 6 grupos e suas seções. No celular, a mesma coisa como lista (`ListaDaAdmin`). */
function ColunaDaAdmin({ rota, ir }: { rota: Rota; ir: (r: Rota) => void }) {
  return (
    <ScrollView style={styles.coluna} contentContainerStyle={styles.colunaConteudo} {...(Platform.OS === 'web' ? ({ role: 'navigation', 'aria-label': 'Administração' } as any) : null)}>
      {gruposDaAdmin().map((g) => (
        <View key={g.key} style={{ gap: 2 }}>
          <Text testID={`admin-grupo-${g.key}`} style={styles.grupoTitulo}>{g.label}</Text>
          {g.destinos.map((d) => {
            const ativo = d.area === 'admin' && rota.destino === d.key;
            return (
              <Pressable
                key={d.key}
                testID={d.testID}
                accessibilityRole="button"
                accessibilityLabel={d.label}
                accessibilityState={{ selected: ativo }}
                {...(Platform.OS === 'web' ? ({ 'aria-current': ativo ? 'page' : undefined } as any) : null)}
                onPress={() => ir(d.area === 'voce' ? { area: 'voce', destino: 'voce' } : { area: 'admin', destino: d.key })}
                style={(s: any) => [styles.colunaItem, ativo ? { backgroundColor: colors.accentLight, borderColor: colors.accent } : s.hovered ? { backgroundColor: colors.surfaceAlt } : null]}
              >
                <Text numberOfLines={2} style={[type.body, { color: ativo ? colors.accentText : colors.text, fontWeight: ativo ? '600' : '400' }]}>{d.label}</Text>
              </Pressable>
            );
          })}
        </View>
      ))}
    </ScrollView>
  );
}

function ListaDaAdmin({ ir }: { ir: (r: Rota) => void }) {
  return (
    <View style={styles.root}>
      <PageHeader title="Administração" subtitle={areaDe('admin').subtitulo} />
      <ScrollView testID="admin-lista" contentContainerStyle={styles.content}>
        {gruposDaAdmin().map((g) => (
          <View key={g.key} style={{ gap: spacing.xs }}>
            <Text testID={`admin-grupo-${g.key}`} style={styles.grupoTitulo}>{g.label}</Text>
            <View style={styles.listaCaixa}>
              {g.destinos.map((d, i) => (
                <Pressable
                  key={d.key}
                  testID={d.testID}
                  accessibilityRole="button"
                  accessibilityLabel={d.label}
                  onPress={() => ir(d.area === 'voce' ? { area: 'voce', destino: 'voce' } : { area: 'admin', destino: d.key })}
                  style={[styles.listaLinha, i > 0 && { borderTopWidth: 1, borderTopColor: colors.border }]}
                >
                  <Text style={[type.body, { color: colors.text, flexShrink: 1 }]}>{d.label}</Text>
                  <Icon name="chevron_right" size={22} color={colors.muted} />
                </Pressable>
              ))}
            </View>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

/** A tela da rota atual, com a subnavegação da área (chips, coluna ou lista) conforme o tamanho da tela. */
export function AreaScreen(props: Props) {
  const { rota, ir, me } = props;
  const { largo } = useLayout();
  const dono = me.role === 'OWNER';

  if (rota.area === 'admin') {
    if (!rota.destino) return <ListaDaAdmin ir={ir} />; // só no celular (a rota larga sempre tem destino)
    return largo ? (
      <View style={styles.linha}>
        <ColunaDaAdmin rota={rota} ir={ir} />
        <View style={styles.root}><Conteudo {...props} /></View>
      </View>
    ) : (
      <Conteudo {...props} />
    );
  }
  const abas = rota.area === 'conhecimento' || rota.area === 'organizacao';
  return (
    <View style={styles.root}>
      {abas ? <SubAbas rota={rota} dono={dono} ir={ir} /> : null}
      <View style={styles.root}><Conteudo {...props} /></View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, minHeight: 0, backgroundColor: colors.bg },
  linha: { flex: 1, flexDirection: 'row', backgroundColor: colors.bg },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl, width: '100%', maxWidth: 860, alignSelf: 'center' },
  subAbas: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface },
  coluna: { width: 232, flexGrow: 0, borderRightWidth: 1, borderRightColor: colors.border, backgroundColor: colors.surface },
  colunaConteudo: { padding: spacing.md, gap: spacing.lg },
  grupoTitulo: { ...type.caption, color: colors.muted, fontWeight: '600', paddingHorizontal: spacing.md, paddingVertical: spacing.xs },
  colunaItem: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: 'transparent' },
  listaCaixa: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, backgroundColor: colors.surface, overflow: 'hidden' },
  listaLinha: { minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, paddingHorizontal: spacing.lg },
});
