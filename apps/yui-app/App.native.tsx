// Entrada do app NO CELULAR (o Metro escolhe este arquivo no Android/iOS; o painel web continua com App.tsx, que não muda).
// Todo o código do celular fica em movel/. Fluxo: abre -> restaura a credencial do SecureStore -> pareamento ou abas.
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, SafeAreaView, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { colors, spacing, type } from './src/theme.ts';
import type { YuiEstadoConexao } from './movel/api/tiposCompartilhados.ts';
import { baseDoBuild } from './movel/config.ts';
import { conexao } from './movel/servicos.ts';
import { ABAS, type AbaDoApp } from './movel/abasLogic.ts';
import { CentralTela } from './movel/telas/CentralTela.tsx';
import { ChatTela } from './movel/telas/ChatTela.tsx';
import { ContaTela } from './movel/telas/ContaTela.tsx';
import { LembretesTela } from './movel/telas/LembretesTela.tsx';
import { MemoriaTela } from './movel/telas/MemoriaTela.tsx';
import { PareamentoTela } from './movel/telas/PareamentoTela.tsx';
import { Icone } from './movel/ui.tsx';

export default function App() {
  const [pronto, setPronto] = useState(false);
  const [estado, setEstado] = useState<YuiEstadoConexao>(conexao.estado());

  useEffect(() => {
    const parar = conexao.aoMudar(setEstado);
    void conexao.restaurar().finally(() => { setEstado(conexao.estado()); setPronto(true); });
    return () => { parar(); conexao.encerrar(); };
  }, []);

  return (
    <SafeAreaView style={estilos.raiz}>
      <StatusBar style="light" />
      {!pronto ? (
        <View style={estilos.centro}><ActivityIndicator color={colors.accentText} /></View>
      ) : estado.estado === 'conectado' ? (
        <Abas estado={estado} />
      ) : (
        <PareamentoTela
          estado={estado}
          base={baseDoBuild()}
          onConectar={async (nome) => { await conexao.conectar(nome); }}
          onCancelar={() => conexao.cancelarPareamento()}
        />
      )}
    </SafeAreaView>
  );
}

function Abas({ estado }: { estado: Extract<YuiEstadoConexao, { estado: 'conectado' }> }) {
  const [aba, setAba] = useState<AbaDoApp>('chat');
  // Todas as abas ficam montadas (só a ativa aparece): trocar de aba não perde a conversa que a Yui está respondendo.
  const mostra = (a: AbaDoApp) => (a === aba ? estilos.ativa : estilos.escondida);
  return (
    <View style={estilos.raiz}>
      <View style={mostra('chat')}><ChatTela /></View>
      <View style={mostra('central')}><CentralTela /></View>
      <View style={mostra('lembretes')}><LembretesTela /></View>
      <View style={mostra('memoria')}><MemoriaTela /></View>
      <View style={mostra('conta')}><ContaTela estado={estado} /></View>
      <View style={estilos.barra} accessibilityRole="tablist">
        {ABAS.map((a) => {
          const ativa = a.chave === aba;
          const cor = ativa ? colors.accentText : colors.muted;
          return (
            <Pressable
              key={a.chave}
              onPress={() => setAba(a.chave)}
              accessibilityRole="tab"
              accessibilityLabel={a.rotulo}
              accessibilityState={{ selected: ativa }}
              style={estilos.aba}
            >
              <Icone nome={a.icone} cor={cor} />
              {a.mostraRotulo ? <Text style={[type.caption, { color: cor, fontWeight: ativa ? '700' : '400' }]}>{a.rotulo}</Text> : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const estilos = StyleSheet.create({
  raiz: { flex: 1, backgroundColor: colors.bg },
  centro: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  ativa: { flex: 1 },
  escondida: { display: 'none' },
  barra: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface, paddingBottom: spacing.xs },
  aba: { flex: 1, minHeight: 56, alignItems: 'center', justifyContent: 'center', gap: 2 },
});
