// Entrada do app NO CELULAR (o Metro escolhe este arquivo no Android/iOS; o painel web continua com App.tsx, que não muda).
// Todo o código do celular fica em movel/. Fluxo: abre -> restaura a credencial do SecureStore -> pareamento ou abas.
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
// O Android desenha o app de ponta a ponta (barra de status e botões de navegação por cima): as margens seguras vêm do sistema.
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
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
  return (
    <SafeAreaProvider>
      <Conteudo />
    </SafeAreaProvider>
  );
}

function Conteudo() {
  const margens = useSafeAreaInsets();
  const [pronto, setPronto] = useState(false);
  const [estado, setEstado] = useState<YuiEstadoConexao>(conexao.estado());

  useEffect(() => {
    const parar = conexao.aoMudar(setEstado);
    void conexao.restaurar().finally(() => { setEstado(conexao.estado()); setPronto(true); });
    return () => { parar(); conexao.encerrar(); };
  }, []);

  return (
    <View style={[estilos.raiz, { paddingTop: margens.top, paddingLeft: margens.left, paddingRight: margens.right }]}>
      <StatusBar style="light" />
      {!pronto ? (
        <View style={estilos.centro}><ActivityIndicator color={colors.accentText} /></View>
      ) : estado.estado === 'conectado' ? (
        <Abas estado={estado} margemDeBaixo={margens.bottom} />
      ) : (
        <View style={[estilos.raiz, { paddingBottom: margens.bottom }]}>
          <PareamentoTela
            estado={estado}
            base={baseDoBuild()}
            onConectar={async (nome) => { await conexao.conectar(nome); }}
            onCancelar={() => conexao.cancelarPareamento()}
          />
        </View>
      )}
    </View>
  );
}

function Abas({ estado, margemDeBaixo }: { estado: Extract<YuiEstadoConexao, { estado: 'conectado' }>; margemDeBaixo: number }) {
  const [aba, setAba] = useState<AbaDoApp>('chat');
  // O "voltar" do Android: numa aba que não é o Chat, volta para o Chat; no Chat, quem decide é a tela dele (conversa aberta volta para a lista; na lista, sai do app).
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (aba !== 'chat') { setAba('chat'); return true; }
      return false;
    });
    return () => sub.remove();
  }, [aba]);
  // Todas as abas ficam montadas (só a ativa aparece): trocar de aba não perde a conversa que a Yui está respondendo.
  const mostra = (a: AbaDoApp) => (a === aba ? estilos.ativa : estilos.escondida);
  return (
    <View style={estilos.raiz}>
      <View style={mostra('chat')}><ChatTela ativa={aba === 'chat'} /></View>
      <View style={mostra('central')}><CentralTela ativa={aba === 'central'} /></View>
      <View style={mostra('lembretes')}><LembretesTela ativa={aba === 'lembretes'} /></View>
      <View style={mostra('memoria')}><MemoriaTela ativa={aba === 'memoria'} /></View>
      <View style={mostra('conta')}><ContaTela estado={estado} /></View>
      <View style={[estilos.barra, { paddingBottom: Math.max(spacing.xs, margemDeBaixo) }]} accessibilityRole="tablist">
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
  barra: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface },
  aba: { flex: 1, minHeight: 56, alignItems: 'center', justifyContent: 'center', gap: 2 },
});
