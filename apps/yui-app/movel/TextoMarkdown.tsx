// Mostra o markdown das respostas da Yui como texto formatado (negrito, itálico, listas, código e links).
import React from 'react';
import { Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { colors, fonts, radius, spacing, type } from '../src/theme.ts';
import { analisarMarkdown, linkQueAbre, type Bloco, type Trecho } from './markdownLogic.ts';

const MONO = Platform.OS === 'android' ? 'monospace' : fonts.body;

/** Só endereços http e https abrem (linkQueAbre); qualquer outro vira texto comum. */
function abrirLink(url: string): void {
  const certo = linkQueAbre(url);
  if (certo) void Linking.openURL(certo).catch(() => undefined);
}

function Trechos({ trechos, base }: { trechos: Trecho[]; base?: object }) {
  return (
    <>
      {trechos.map((t, i) => {
        const estilo = [
          base,
          t.negrito ? estilos.negrito : null,
          t.italico ? estilos.italico : null,
          t.codigo ? estilos.codigoInline : null,
        ];
        const abre = linkQueAbre(t.url);
        if (abre) {
          return (
            <Text key={i} style={[...estilo, estilos.link]} accessibilityRole="link" onPress={() => abrirLink(abre)}>{t.texto}</Text>
          );
        }
        return <Text key={i} style={estilo}>{t.texto}</Text>;
      })}
    </>
  );
}

function BlocoView({ b, cor }: { b: Bloco; cor: string }) {
  const corpo = [type.body, { color: cor }];
  switch (b.tipo) {
    case 'codigo':
      return (
        <View style={estilos.blocoCodigo}>
          <Text style={[type.body, { color: cor, fontFamily: MONO }]} selectable>{b.texto}</Text>
        </View>
      );
    case 'titulo':
      return <Text style={[...corpo, estilos.negrito]} selectable><Trechos trechos={b.trechos} /></Text>;
    case 'citacao':
      return <Text style={[type.body, { color: colors.muted }]} selectable><Trechos trechos={b.trechos} /></Text>;
    case 'item':
    case 'numerado':
      return (
        <View style={estilos.linhaItem}>
          <Text style={corpo}>{b.marcador}</Text>
          <Text style={[...corpo, estilos.textoItem]} selectable><Trechos trechos={b.trechos} /></Text>
        </View>
      );
    default:
      return <Text style={corpo} selectable><Trechos trechos={b.trechos} /></Text>;
  }
}

export function TextoMarkdown({ texto, cor = colors.text }: { texto: string; cor?: string }) {
  const blocos = React.useMemo(() => analisarMarkdown(texto), [texto]);
  return (
    <View style={estilos.pilha}>
      {blocos.map((b, i) => <BlocoView key={i} b={b} cor={cor} />)}
    </View>
  );
}

const estilos = StyleSheet.create({
  pilha: { gap: spacing.xs },
  negrito: { fontWeight: '700' },
  italico: { fontStyle: 'italic' },
  codigoInline: { fontFamily: MONO },
  link: { color: colors.accentText, textDecorationLine: 'underline' },
  blocoCodigo: { backgroundColor: colors.bg, borderRadius: radius.sm, padding: spacing.sm },
  linhaItem: { flexDirection: 'row', gap: spacing.sm, paddingLeft: spacing.md },
  textoItem: { flex: 1 },
});
