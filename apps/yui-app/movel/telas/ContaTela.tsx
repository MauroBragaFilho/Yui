// Conta: nome do aparelho, servidor e "Desconectar".
import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, spacing, type } from '../../src/theme.ts';
import type { YuiEstadoConexao } from '../api/tiposCompartilhados.ts';
import { textoDaConfirmacao } from '../centralLogic.ts';
import { textoDoErro } from '../erroLogic.ts';
import { ROTULO_DO_CAMINHO, type CaminhoDaYui } from '../caminhoLogic.ts';
import { conexao, roteador } from '../servicos.ts';
import { Botao, Cabecalho, Cartao, confirmar } from '../ui.tsx';
import { CampoChave } from './CampoChave.tsx';

export function ContaTela({ estado }: { estado: Extract<YuiEstadoConexao, { estado: 'conectado' }> }) {
  const [saindo, setSaindo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [caminho, setCaminho] = useState<CaminhoDaYui | null>(roteador.caminhoAtual());
  useEffect(() => roteador.aoMudarCaminho(setCaminho), []);

  const desconectar = () => confirmar(textoDaConfirmacao('desconectar'), 'Desconectar', async () => {
    setSaindo(true);
    setErro(null);
    const r = await conexao.desconectar();
    setSaindo(false);
    if (!r.ok) setErro(textoDoErro(r.erro));
  });

  return (
    <View style={estilos.tela}>
      <Cabecalho titulo="Conta" />
      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg }}>
        <Cartao style={{ gap: spacing.md }}>
          <Linha rotulo="Aparelho" valor={estado.aparelho} />
          <Linha rotulo="Servidor" valor={estado.servidor.replace(/^https:\/\//, '')} />
          {roteador.temPublico ? <Linha rotulo="Caminho em uso" valor={caminho ? ROTULO_DO_CAMINHO[caminho] : 'Ainda não definido'} /> : null}
        </Cartao>
        {roteador.temPublico ? <Cartao><CampoChave /></Cartao> : null}
        {erro ? <Text style={[type.body, { color: colors.danger }]} accessibilityRole="alert">{erro}</Text> : null}
        <Botao rotulo="Desconectar" variante="perigo" onPress={desconectar} ocupado={saindo} />
        <Text style={[type.hint, { color: colors.muted }]}>Desconectar revoga este aparelho na Yui. Para voltar, você pareia de novo pelo Discord.</Text>
      </ScrollView>
    </View>
  );
}

function Linha({ rotulo, valor }: { rotulo: string; valor: string }) {
  return (
    <View accessible accessibilityLabel={`${rotulo}: ${valor}`} style={{ gap: 2 }}>
      <Text style={[type.caption, { color: colors.muted }]}>{rotulo}</Text>
      <Text style={[type.body, { color: colors.text }]} selectable>{valor}</Text>
    </View>
  );
}

const estilos = StyleSheet.create({ tela: { flex: 1, backgroundColor: colors.bg } });
