// Conta: nome do aparelho, servidor e "Desconectar".
import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { colors, spacing, type } from '../../src/theme.ts';
import type { YuiEstadoConexao } from '../api/tiposCompartilhados.ts';
import { textoDaConfirmacao } from '../centralLogic.ts';
import { textoDoErro } from '../erroLogic.ts';
import { ROTULO_DO_CAMINHO, type CaminhoDaYui } from '../caminhoLogic.ts';
import { CHAVE_ABRIR_SOZINHA, CHAVE_ENVIAR_FALA, CHAVE_LER_RESPOSTA, CHAVE_USAR_LOCALIZACAO, gravarOpcao, lerOpcao } from '../preferencias.ts';
import { conexao, roteador } from '../servicos.ts';
import { Botao, Cabecalho, Cartao, confirmar, TelaComTeclado, TOQUE } from '../ui.tsx';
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
    <TelaComTeclado style={estilos.tela}>
      <Cabecalho titulo="Conta" />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg }}>
        <Cartao style={{ gap: spacing.md }}>
          <Linha rotulo="Aparelho" valor={estado.aparelho} />
          <Linha rotulo="Servidor" valor={estado.servidor.replace(/^https:\/\//, '')} />
          {roteador.temPublico ? <Linha rotulo="Caminho em uso" valor={caminho ? ROTULO_DO_CAMINHO[caminho] : 'Ainda não definido'} /> : null}
        </Cartao>
        <Cartao style={{ gap: spacing.md }}>
          <Opcao chave={CHAVE_ABRIR_SOZINHA} rotulo="Abrir o YouTube Music e o Waze sozinha" dica="Quando você pede uma música ou uma rota, a Yui abre o app. Desligada, ela só mostra o botão." />
          <Opcao chave={CHAVE_USAR_LOCALIZACAO} rotulo="Usar a minha localização para o tempo de rota" dica="A posição é pedida só quando você pergunta o tempo até um lugar, e não fica guardada. A permissão de verdade é a do Android." />
        </Cartao>
        <Cartao style={{ gap: spacing.md }}>
          <Opcao chave={CHAVE_ENVIAR_FALA} rotulo="Enviar a minha fala direto" dica="Ao parar de gravar, a mensagem vai para a Yui. Desligada, o texto fica no campo para você conferir antes." />
          <Opcao chave={CHAVE_LER_RESPOSTA} rotulo="Ler a resposta em voz alta" dica="Só quando você manda a mensagem por voz. Em qualquer resposta dá para tocar no ícone de som. Longas, ela lê o começo." />
        </Cartao>
        {roteador.temPublico ? <Cartao><CampoChave /></Cartao> : null}
        {erro ? <Text style={[type.body, { color: colors.danger }]} accessibilityRole="alert">{erro}</Text> : null}
        <Botao rotulo="Desconectar" variante="perigo" onPress={desconectar} ocupado={saindo} />
        <Text style={[type.hint, { color: colors.muted }]}>Desconectar revoga este aparelho na Yui. Para voltar, você pareia de novo pelo Discord.</Text>
      </ScrollView>
    </TelaComTeclado>
  );
}

/** Uma opção ligar/desligar guardada no aparelho (padrão ligada). */
function Opcao({ chave, rotulo, dica }: { chave: string; rotulo: string; dica: string }) {
  const [ligada, setLigada] = useState(true);
  useEffect(() => { void lerOpcao(chave).then(setLigada); }, [chave]);
  const mudar = (v: boolean) => { setLigada(v); void gravarOpcao(chave, v); };
  return (
    <View style={{ gap: spacing.xs }}>
      <Pressable
        onPress={() => mudar(!ligada)}
        accessibilityRole="switch"
        accessibilityState={{ checked: ligada }}
        accessibilityLabel={rotulo}
        accessibilityHint={dica}
        style={({ pressed }) => [estilos.opcaoLinha, pressed && { opacity: 0.7 }]}
      >
        <Text style={[type.body, { color: colors.text, flex: 1 }]}>{rotulo}</Text>
        <Switch
          value={ligada}
          onValueChange={mudar}
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          trackColor={{ false: colors.borderStrong, true: colors.accent }}
          thumbColor={ligada ? colors.text : colors.muted}
        />
      </Pressable>
      <Text style={[type.hint, { color: colors.muted }]} importantForAccessibility="no">{dica}</Text>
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

const estilos = StyleSheet.create({
  tela: { flex: 1, backgroundColor: colors.bg },
  opcaoLinha: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: TOQUE },
});
