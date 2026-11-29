import React, { useCallback, useEffect, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { ApiError, type MemoryItem, type MemoryScope, type YuiClient } from '../api/client.ts';
import { Badge, Button, Card, PageHeader, TextField } from '../components/ui.tsx';
import { confirmAction } from '../components/confirm.ts';
import { colors, radius, spacing } from '../theme.ts';

type Props = { client: YuiClient };

const TYPE_LABEL: Record<string, string> = {
  fact: 'Fato',
  preference: 'Preferência',
  project: 'Projeto',
  decision: 'Decisão',
  summary: 'Resumo',
  note: 'Nota',
};

export function MemoryScreen({ client }: Props) {
  const [items, setItems] = useState<MemoryItem[]>([]);
  const [scope, setScope] = useState<MemoryScope>('public');
  const [retention, setRetention] = useState<{ permanent: boolean; days: number | null }>({ permanent: false, days: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await client.memories();
      setItems(res.memories);
      setScope(res.scope);
      setRetention({ permanent: res.permanent === true, days: res.retentionDays ?? null });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Não foi possível carregar a memória.');
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    load();
  }, [load]);

  async function add() {
    const content = draft.trim();
    if (!content) return;
    setSaving(true);
    try {
      await client.addMemory(content);
      setDraft('');
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Não foi possível salvar.');
    } finally {
      setSaving(false);
    }
  }

  /** Apagar uma lembrança pede confirmação (mostra o começo do texto): não dá para desfazer e o botão fica colado ao texto. */
  function remove(id: number, content: string) {
    const trecho = content.length > 120 ? `${content.slice(0, 117)}…` : content;
    confirmAction('Apagar esta lembrança?', `“${trecho}”\n\nNão dá para desfazer.`, async () => {
      try {
        await client.deleteMemory(id);
        setItems((list) => list.filter((m) => m.id !== id));
      } catch (e) {
        setError(e instanceof ApiError ? e.message : 'Não foi possível apagar.');
      }
    }, 'Apagar');
  }

  function clearAll() {
    confirmAction('Apagar toda a memória?', 'Isso remove tudo o que a Yui lembra sobre você. Não dá para desfazer.', async () => {
      try {
        await client.clearMemories();
        setItems([]);
      } catch (e) {
        setError(e instanceof ApiError ? e.message : 'Não foi possível apagar.');
      }
    });
  }

  const personal = scope === 'personal';

  return (
    <View style={styles.root}>
      <PageHeader
        title="Minha memória"
        subtitle="O que a Yui lembra sobre você"
        right={<Badge label={personal ? 'Pessoal (permanente)' : retention.permanent ? 'Permanente' : retention.days ? `Temporária (${retention.days} dias)` : 'Temporária'} color={personal || retention.permanent ? colors.success : colors.warning} />}
      />

      <FlatList
        testID="memory-list"
        data={items}
        keyExtractor={(m) => String(m.id)}
        contentContainerStyle={styles.list}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={colors.primary} />}
        ListHeaderComponent={
          <View style={{ gap: spacing.sm, marginBottom: spacing.md }}>
            <Card style={{ gap: spacing.sm }}>
              <Text style={styles.label}>Pedir para a Yui lembrar</Text>
              <TextField
                testID="input-memory"
                style={styles.input}
                value={draft}
                onChangeText={setDraft}
                placeholder="Ex.: Meu projeto principal é o BDS"
                placeholderTextColor={colors.muted}
                maxLength={300}
                onSubmitEditing={add}
              />
              <Button testID="btn-add-memory" label="Salvar" onPress={add} loading={saving} disabled={!draft.trim()} />
            </Card>
            {error ? <Text testID="memory-error" style={styles.error}>{error}</Text> : null}
          </View>
        }
        ListEmptyComponent={
          loading && items.length === 0 ? null : (
            <Text style={styles.empty}>Nada guardado ainda. Diga “lembra que…” no chat ou use o campo acima.</Text>
          )
        }
        ListFooterComponent={
          items.length ? (
            <View style={styles.risk}>
              <Text style={styles.riskTitle}>Zona de risco</Text>
              <Text style={styles.riskText}>Apaga tudo o que a Yui lembra sobre você. Não dá para desfazer.</Text>
              <Button testID="btn-clear-memory" label="Apagar toda a memória" icon="delete" variant="dangerOutline" compact onPress={clearAll} />
            </View>
          ) : null
        }
        renderItem={({ item }) => (
          <Card style={styles.item}>
            <View style={{ flex: 1, gap: spacing.xs }}>
              <Badge label={TYPE_LABEL[item.type] ?? item.type} color={colors.accentText} />
              <Text selectable style={styles.content}>{item.content}</Text>
              <Text style={styles.meta}>
                {new Date(item.updated_at).toLocaleDateString('pt-BR')}
                {item.expires_at ? ` • expira em ${new Date(item.expires_at).toLocaleDateString('pt-BR')}` : ' • permanente'}
              </Text>
            </View>
            <Button testID={`btn-del-${item.id}`} label="Apagar" variant="dangerOutline" compact onPress={() => remove(item.id, item.content)} style={styles.delBtn} />
          </Card>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  list: { padding: spacing.lg, gap: spacing.sm, width: '100%', maxWidth: 860, alignSelf: 'center' },
  label: { color: colors.muted, fontSize: 13 },
  input: {
    backgroundColor: colors.inputBg,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.sm,
    color: colors.text,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    minHeight: 44,
    fontSize: 16,
  },
  risk: { marginTop: spacing.xl, gap: spacing.sm, padding: spacing.lg, borderRadius: radius.md, borderWidth: 1, borderColor: colors.danger },
  riskTitle: { color: colors.danger, fontSize: 14, fontWeight: '700' },
  riskText: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  error: { color: colors.danger },
  empty: { color: colors.muted, textAlign: 'center', marginTop: spacing.xl },
  item: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  content: { color: colors.text, fontSize: 14, lineHeight: 21 },
  meta: { color: colors.muted, fontSize: 12 },
  delBtn: { minHeight: 44, paddingHorizontal: spacing.md },
});
