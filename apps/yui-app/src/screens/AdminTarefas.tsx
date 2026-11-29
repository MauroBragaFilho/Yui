import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ApiError, type AcaoDeTarefa, type ObjetivoView, type TarefasResult, type YuiClient } from '../api/client.ts';
import { confirmAction } from '../components/confirm.ts';
import { useOcupado } from '../components/ocupado.ts';
import { AvisoDeResultado, Badge, Button, Card, SectionHeading, StateView } from '../components/ui.tsx';
import { colors, spacing } from '../theme.ts';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'Algo deu errado.');
const ATIVAS = new Set(['pronta', 'aguardando_dependencia', 'executando', 'verificando']);
type Alvo = 'objetivo' | 'tarefa';

/** Fase E: os objetivos persistentes do dono e as tarefas de cada um. Só leitura, mais pausar, retomar e cancelar. Criar e aprovar é pela conversa. */
export function Tarefas({ client }: { client: YuiClient }) {
  const [data, setData] = useState<TarefasResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ texto: string; ok: boolean } | null>(null);
  const { ocupado, rodar } = useOcupado();

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await client.admin.tarefas());
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    reload();
  }, [reload]);

  // Uma ação por vez em toda a tela: o toque durante outra ação é ignorado até a resposta e o recarregamento.
  async function agir(alvo: Alvo, id: number, acao: AcaoDeTarefa) {
    await rodar(`${alvo}-${id}-${acao}`, async () => {
      setMsg(null);
      try {
        const r = await client.admin.acaoTarefa(alvo, id, acao);
        setMsg({ texto: r.texto, ok: r.ok });
      } catch (e) {
        setMsg({ texto: errText(e), ok: false });
      }
      await reload();
    });
  }
  function cancelar(alvo: Alvo, id: number) {
    confirmAction(`Cancelar ${alvo} #${id}?`, 'Cancelar é definitivo: a Yui para de seguir isso.', () => agir(alvo, id, 'cancelar'), 'Cancelar');
  }

  const objetivos: ObjetivoView[] = data?.ligado ? data.objetivos ?? [] : [];
  return (
    <View style={styles.section}>
      <SectionHeading title="Objetivos e tarefas" right={<Button label="Atualizar" variant="ghost" icon="refresh" compact onPress={reload} loading={loading} />} />
      <Text style={styles.hint}>
        O que a Yui acompanha sozinha no fundo. Para criar, diga na DM: "acompanha a biblioteca" ou "fica de olho em ..."; para começar, "aprova objetivo N".
      </Text>
      {loading && !data ? <StateView kind="loading" /> : null}
      {error ? <StateView kind="error" testID="admin-error" message={error} onRetry={reload} /> : null}
      <AvisoDeResultado testID="tarefas-msg" aviso={msg ? { tipo: msg.ok ? 'ok' : 'erro', texto: msg.texto } : null} />
      {data && !data.ligado ? (
        <Card style={styles.card}>
          <Badge label="Desligadas" color={colors.muted} />
          <Text testID="tarefas-desligadas" style={styles.hint}>
            As tarefas persistentes estão desligadas ("Tarefas persistentes (Fase E)" em Configuração e chaves).
          </Text>
        </Card>
      ) : null}
      {data?.ligado && objetivos.length === 0 ? (
        <StateView testID="tarefas-vazio" kind="empty" title="Nenhum objetivo." message={'Diga na sua DM, por exemplo: "acompanha a biblioteca".'} />
      ) : null}
      {objetivos.map((o) => (
        <Card key={o.id} style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={styles.cardTitle}>#{o.id} {o.titulo}</Text>
            <Badge label={o.estado} color={o.estado === 'ativo' ? colors.success : colors.muted} />
          </View>
          <Text style={styles.hint}>Escopo aprovado: {o.escopo.join(', ') || '(vazio)'}</Text>
          {o.tarefas.map((t) => (
            <View key={t.id} style={styles.rowBetween}>
              <Text style={styles.value}>
                Tarefa {t.id}: {t.rotulo}
                {t.motivo ? ` (${t.motivo})` : ''}
              </Text>
              <View style={styles.row}>
                {ATIVAS.has(t.estado) ? <Button label="Pausar" variant="ghost" compact onPress={() => agir('tarefa', t.id, 'pausar')} loading={ocupado === `tarefa-${t.id}-pausar`} disabled={ocupado !== null} /> : null}
                {t.estado === 'pausada' ? <Button label="Retomar" variant="ghost" compact onPress={() => agir('tarefa', t.id, 'retomar')} loading={ocupado === `tarefa-${t.id}-retomar`} disabled={ocupado !== null} /> : null}
                {t.estado !== 'concluida' && t.estado !== 'cancelada' ? (
                  <Button label="Cancelar" variant="dangerOutline" compact onPress={() => cancelar('tarefa', t.id)} loading={ocupado === `tarefa-${t.id}-cancelar`} disabled={ocupado !== null} />
                ) : null}
              </View>
            </View>
          ))}
          <View style={styles.row}>
            {o.estado === 'ativo' ? <Button label="Pausar objetivo" variant="ghost" compact onPress={() => agir('objetivo', o.id, 'pausar')} loading={ocupado === `objetivo-${o.id}-pausar`} disabled={ocupado !== null} /> : null}
            {o.estado === 'pausado' ? <Button label="Retomar objetivo" variant="ghost" compact onPress={() => agir('objetivo', o.id, 'retomar')} loading={ocupado === `objetivo-${o.id}-retomar`} disabled={ocupado !== null} /> : null}
            {o.estado !== 'cancelado' && o.estado !== 'concluido' ? (
              <Button label="Cancelar objetivo" variant="dangerOutline" compact onPress={() => cancelar('objetivo', o.id)} loading={ocupado === `objetivo-${o.id}-cancelar`} disabled={ocupado !== null} />
            ) : null}
          </View>
        </Card>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.md },
  card: { gap: spacing.sm },
  cardTitle: { color: colors.text, fontSize: 16, fontWeight: '700', flexShrink: 1 },
  value: { color: colors.text, fontSize: 14, flexShrink: 1 },
  hint: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  ok: { color: colors.success, fontSize: 13 },
  error: { color: colors.danger, fontSize: 13 },
  row: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
});
