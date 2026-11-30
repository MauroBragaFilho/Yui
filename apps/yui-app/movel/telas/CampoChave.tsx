// Campo da "chave do acesso fora de casa": senha com mostrar/ocultar. Guarda no SecureStore (item próprio) e nunca mostra a chave de volta.
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, radius, spacing, type } from '../../src/theme.ts';
import { limparChave } from '../caminhoLogic.ts';
import { cofreDaChave, roteador } from '../servicos.ts';
import { Botao, TOQUE } from '../ui.tsx';

export function CampoChave() {
  const [texto, setTexto] = useState('');
  const [visivel, setVisivel] = useState(false);
  const [cadastrada, setCadastrada] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    void cofreDaChave.carregar().then((c) => { if (vivo) setCadastrada(c !== null); });
    return () => { vivo = false; };
  }, []);

  const salvar = async () => {
    if (!limparChave(texto)) { setAviso('A chave não parece certa. Copie de novo a mensagem da Yui na DM.'); return; }
    const guardou = await cofreDaChave.salvar(texto);
    if (!guardou) { setAviso('Não foi possível guardar a chave com segurança neste aparelho.'); return; }
    roteador.esquecer();
    setTexto('');
    setVisivel(false);
    setCadastrada(true);
    setAviso('Chave guardada.');
  };

  const remover = async () => {
    await cofreDaChave.apagar();
    roteador.esquecer();
    setCadastrada(false);
    setAviso('Chave removida.');
  };

  return (
    <View style={{ gap: spacing.md }}>
      <Text style={[type.label, { color: colors.text }]}>Chave do acesso fora de casa</Text>
      <Text style={[type.hint, { color: colors.muted }]}>
        {cadastrada ? 'Há uma chave guardada neste aparelho. Digite outra para trocar.' : 'Sem o Tailscale aberto, o app usa esta chave para falar com a Yui pela internet.'}
      </Text>
      <View style={estilos.linha}>
        <TextInput
          value={texto}
          onChangeText={setTexto}
          secureTextEntry={!visivel}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          autoComplete="off"
          importantForAutofill="no"
          accessibilityLabel="Chave do acesso fora de casa"
          placeholder={cadastrada ? 'Nova chave' : 'Cole a chave aqui'}
          placeholderTextColor={colors.muted}
          style={estilos.campo}
        />
        <Pressable
          onPress={() => setVisivel((v) => !v)}
          accessibilityRole="button"
          accessibilityLabel={visivel ? 'Ocultar a chave' : 'Mostrar a chave'}
          style={({ pressed }) => [estilos.mostrar, { opacity: pressed ? 0.6 : 1 }]}
        >
          <Text style={[type.label, { color: colors.accentText }]}>{visivel ? 'Ocultar' : 'Mostrar'}</Text>
        </Pressable>
      </View>
      {aviso ? <Text style={[type.hint, { color: colors.muted }]} accessibilityLiveRegion="polite">{aviso}</Text> : null}
      <Botao rotulo="Guardar chave" onPress={salvar} desabilitado={!texto.trim()} />
      {cadastrada ? <Botao rotulo="Remover chave" variante="secundario" onPress={remover} /> : null}
    </View>
  );
}

const estilos = StyleSheet.create({
  linha: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  campo: { flex: 1, minHeight: TOQUE, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.md, backgroundColor: colors.inputBg, color: colors.text, paddingHorizontal: spacing.md, ...type.input },
  mostrar: { minHeight: TOQUE, minWidth: TOQUE, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.sm },
});
