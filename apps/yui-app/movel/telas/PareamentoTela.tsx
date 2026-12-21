// Tela de pareamento (M0): nome do aparelho, "Conectar", o código e a instrução da DM; espera a aprovação.
import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, radius, spacing, type } from '../../src/theme.ts';
import { formatarCodigo, formatarContagem, instrucaoDeResposta, segundosRestantes } from '../api/gerado/estados.ts';
import type { YuiEstadoConexao } from '../api/tiposCompartilhados.ts';
import { FRASE_SEM_TAILSCALE, type BaseDaYui } from '../enderecoLogic.ts';
import { textoDoErro } from '../erroLogic.ts';
import { avisoDoPrazo, instrucaoFalada, rotuloDoPrazo } from '../pareamentoLogic.ts';
import { roteador } from '../servicos.ts';
import { Botao, Cartao, Orbe } from '../ui.tsx';
import { CampoChave } from './CampoChave.tsx';

export function PareamentoTela({
  estado, base, onConectar, onCancelar,
}: { estado: YuiEstadoConexao; base: BaseDaYui; onConectar: (nome: string) => Promise<void>; onCancelar: () => void }) {
  const [nome, setNome] = useState('Meu celular');
  const [enviando, setEnviando] = useState(false);
  const [restam, setRestam] = useState(0);
  const restamAntes = useRef(0);

  const pareando = estado.estado === 'pareando';
  const expiraEm = estado.estado === 'pareando' ? estado.expiraEm : '';
  useEffect(() => {
    if (!pareando) { restamAntes.current = 0; return undefined; }
    setRestam(segundosRestantes(expiraEm));
    const t = setInterval(() => setRestam(segundosRestantes(expiraEm)), 1000);
    return () => clearInterval(t);
  }, [pareando, expiraEm]);

  useEffect(() => {
    if (!pareando) return;
    const aviso = avisoDoPrazo(restamAntes.current, restam);
    if (aviso) AccessibilityInfo.announceForAccessibility(aviso);
    restamAntes.current = restam;
  }, [pareando, restam]);

  const conectar = async () => {
    setEnviando(true);
    try { await onConectar(nome); } finally { setEnviando(false); }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={estilos.pagina} keyboardShouldPersistTaps="handled">
        <Text style={estilos.marca} accessibilityRole="header">Yui</Text>

        {!base.ok ? (
          <Cartao style={{ gap: spacing.md }}>
            <Text style={[type.section, { color: colors.text }]} accessibilityRole="alert">Sem conexão segura</Text>
            <Text style={[type.body, { color: colors.muted }]}>{FRASE_SEM_TAILSCALE}.</Text>
            <Text style={[type.hint, { color: colors.muted }]}>Este app só fala com a Yui por https.</Text>
          </Cartao>
        ) : pareando ? (
          <Cartao style={{ gap: spacing.lg, alignItems: 'center' }}>
            <Orbe estado="idle" tamanho={40} />
            <Text style={[type.label, { color: colors.muted }]}>Seu código</Text>
            <Text style={estilos.codigo} accessibilityLabel={`Código ${estado.codigo.replace(/\D/g, '').split('').join(' ')}`} selectable>{formatarCodigo(estado.codigo)}</Text>
            <Text style={[type.body, { color: colors.text, textAlign: 'center' }]} accessibilityLabel={instrucaoFalada(instrucaoDeResposta(estado.codigo))}>{instrucaoDeResposta(estado.codigo)}</Text>
            <Text style={[type.hint, { color: colors.muted }]} accessibilityLabel={rotuloDoPrazo(restam)}>
              Esperando a aprovação · vence em {formatarContagem(restam)}
            </Text>
            <Botao rotulo="Cancelar" variante="secundario" onPress={onCancelar} style={{ alignSelf: 'stretch' }} />
          </Cartao>
        ) : (
          <Cartao style={{ gap: spacing.md }}>
            <Text style={[type.section, { color: colors.text }]}>Conectar à Yui</Text>
            <Text style={[type.body, { color: colors.muted }]}>Dê um nome a este aparelho. Depois você confirma no Discord.</Text>
            <Text style={[type.label, { color: colors.text }]} nativeID="rotuloNome">Nome do aparelho</Text>
            <TextInput
              value={nome}
              onChangeText={setNome}
              maxLength={60}
              autoCapitalize="words"
              accessibilityLabel="Nome do aparelho"
              placeholder="Meu celular"
              placeholderTextColor={colors.muted}
              style={estilos.campo}
            />
            {estado.estado === 'erro' ? <Text style={[type.body, { color: colors.danger }]} accessibilityRole="alert">{textoDoErro(estado.erro)}</Text> : null}
            <Botao rotulo="Conectar" onPress={conectar} ocupado={enviando} desabilitado={!nome.trim()} />
          </Cartao>
        )}
        {base.ok && !pareando && roteador.temPublico ? <Cartao><CampoChave /></Cartao> : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const estilos = StyleSheet.create({
  pagina: { flexGrow: 1, justifyContent: 'center', padding: spacing.lg, gap: spacing.xl },
  marca: { fontSize: 40, lineHeight: 46, fontWeight: '700', color: colors.accentText, textAlign: 'center' },
  codigo: { fontSize: 40, lineHeight: 46, fontWeight: '700', color: colors.text, letterSpacing: 4 },
  campo: { minHeight: 44, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.md, backgroundColor: colors.inputBg, color: colors.text, paddingHorizontal: spacing.md, ...type.input },
});
