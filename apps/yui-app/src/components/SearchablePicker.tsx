import React, { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { filtrarOpcoes, OPCOES_PARA_BUSCAR, OPCOES_POR_VEZ, resumoDaEscolha, type OpcaoDoSeletor } from '../pickerLogic.ts';
import { colors, radius, spacing, type } from '../theme.ts';
import { Button, Icon, TextField } from './ui.tsx';

/**
 * Seletor com busca (canal, cargo): um campo que mostra a escolha e abre uma lista filtrada. Sem rolagem dentro de rolagem e sem cortar a lista
 * em silêncio: o que não cabe aparece em "Mostrar mais", e a busca acha qualquer um. `noneLabel` liga a opção "Nenhum" (ex.: "Sem cargo").
 */
export function SearchablePicker({ options, value, onPick, noneLabel, titulo, vazio, testID }: {
  options: OpcaoDoSeletor[];
  value: string | null;
  onPick: (id: string | null) => void;
  noneLabel?: string;
  /** Nome acessível do campo (ex.: "Canal de avisos"). */
  titulo: string;
  /** Texto quando não há nenhuma opção. */
  vazio?: string;
  testID?: string;
}) {
  const [aberto, setAberto] = useState(false);
  const [termo, setTermo] = useState('');
  const [limite, setLimite] = useState(OPCOES_POR_VEZ);
  const achados = filtrarOpcoes(options, termo, limite);
  const id = (suf: string) => (testID ? `${testID}-${suf}` : undefined);

  function fechar() { setAberto(false); setTermo(''); setLimite(OPCOES_POR_VEZ); }
  function escolher(v: string | null) { onPick(v); fechar(); }

  return (
    <View style={styles.box}>
      <Pressable
        testID={id('abrir')}
        accessibilityRole="button"
        accessibilityLabel={`${titulo}: ${resumoDaEscolha(options, value, noneLabel ?? 'Nenhum')}. ${aberto ? 'Fechar a lista' : 'Abrir a lista'}`}
        accessibilityState={{ expanded: aberto }}
        {...(Platform.OS === 'web' ? ({ 'aria-expanded': aberto } as any) : null)}
        onPress={() => (aberto ? fechar() : setAberto(true))}
        style={(s: any) => [styles.campo, s.hovered ? { backgroundColor: colors.surfaceAlt } : null]}
      >
        <Text numberOfLines={1} style={[type.body, { color: value ? colors.text : colors.muted, flex: 1 }]}>{resumoDaEscolha(options, value, noneLabel ?? 'Nenhum')}</Text>
        <Icon name={aberto ? 'expand_less' : 'expand_more'} size={22} color={colors.muted} />
      </Pressable>

      {aberto ? (
        <View style={styles.lista}>
          {options.length === 0 ? <Text style={styles.hint}>{vazio ?? 'Nada para escolher.'}</Text> : (
            <>
              {options.length > OPCOES_PARA_BUSCAR ? (
                <TextField testID={id('busca')} accessibilityLabel={`Buscar em: ${titulo}`} value={termo} onChangeText={(t) => { setTermo(t); setLimite(OPCOES_POR_VEZ); }} placeholder="Buscar pelo nome" autoCapitalize="none" autoCorrect={false} />
              ) : null}
              {noneLabel && !termo.trim() ? <Linha testID={id('nenhum')} label={noneLabel} on={value === null} onPress={() => escolher(null)} /> : null}
              {achados.itens.map((o) => <Linha key={o.id} testID={id(o.id)} label={o.label} on={value === o.id} onPress={() => escolher(o.id)} />)}
              {achados.total === 0 ? <Text testID={id('vazio')} style={styles.hint}>Nada com esse nome.</Text> : null}
              {achados.restantes > 0 ? <Button testID={id('mais')} label={`Mostrar mais (faltam ${achados.restantes})`} variant="ghost" compact onPress={() => setLimite((l) => l + OPCOES_POR_VEZ)} /> : null}
              {options.length > OPCOES_POR_VEZ ? <Text style={styles.hint}>{options.length} no total. Use a busca para achar um nome.</Text> : null}
            </>
          )}
        </View>
      ) : null}
    </View>
  );
}

function Linha({ label, on, onPress, testID }: { label: string; on: boolean; onPress: () => void; testID?: string }) {
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: on }} onPress={onPress} style={(s: any) => [styles.linha, on ? { backgroundColor: colors.accentLight } : s.hovered ? { backgroundColor: colors.surfaceAlt } : null]}>
      <Text numberOfLines={1} style={[type.body, { color: on ? colors.accentText : colors.text, fontWeight: on ? '600' : '400', flex: 1 }]}>{label}</Text>
      {on ? <Icon name="check_circle" size={18} color={colors.accentText} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  box: { gap: spacing.xs },
  campo: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.inputBg },
  lista: { gap: spacing.xs, padding: spacing.sm, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  linha: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radius.sm },
  hint: { ...type.hint, color: colors.muted, paddingHorizontal: spacing.xs },
});
