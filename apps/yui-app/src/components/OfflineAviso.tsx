import React from 'react';
import { Text, View } from 'react-native';
import { colors, spacing } from '../theme.ts';
import { Card } from './ui.tsx';
import { INDISPONIVEL_OFFLINE, resumoPendencias, type AcaoOffline, type Recusa } from '../offlineLogic.ts';

/**
 * Fase H (RF-25): mostra o que ainda não foi sincronizado, o que o servidor NÃO aplicou (e por quê) e, sem conexão, o que fica indisponível.
 * Só aparece com a opção "offline" ligada (desligada por padrão) e quando há algo a dizer.
 */
export function OfflineAviso({ fila, recusas, semConexao }: { fila: AcaoOffline[]; recusas: Recusa[]; semConexao: boolean }) {
  const resumo = resumoPendencias(fila, recusas);
  if (!resumo && !semConexao) return null;
  return (
    <Card>
      {semConexao ? <Text style={{ color: colors.text, fontWeight: '600' }}>Sem conexão com a Yui</Text> : null}
      {resumo ? <Text style={{ color: colors.text, marginTop: spacing.xs }}>{resumo.titulo}</Text> : null}
      {resumo?.linhas.map((l, i) => <Text key={i} style={{ color: colors.muted }}>{l}</Text>)}
      {semConexao ? (
        <View style={{ marginTop: spacing.xs }}>
          <Text style={{ color: colors.muted }}>Indisponível offline:</Text>
          {INDISPONIVEL_OFFLINE.map((t) => <Text key={t} style={{ color: colors.muted }}>- {t}</Text>)}
        </View>
      ) : null}
    </Card>
  );
}
