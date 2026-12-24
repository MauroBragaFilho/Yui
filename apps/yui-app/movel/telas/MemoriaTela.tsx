// Memória: ver e apagar as lembranças pessoais da Yui (/v1/desktop/memoria), apagar com confirmação.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, radius, spacing, type } from '../../src/theme.ts';
import type { YuiMemoria } from '../api/tiposCompartilhados.ts';
import { montarMemoria, textoDaConfirmacao } from '../centralLogic.ts';
import { textoDoErro } from '../erroLogic.ts';
import { conexao } from '../servicos.ts';
import { BotaoIcone, Cabecalho, Cartao, Carregando, confirmar, Falha, TelaComTeclado, Vazio } from '../ui.tsx';
import { useAtualizarAVista, useLeituras } from '../useAtualizacao.ts';

export function MemoriaTela({ ativa = true }: { ativa?: boolean }) {
  const [lista, setLista] = useState<YuiMemoria[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [atualizando, setAtualizando] = useState(false);
  const [busca, setBusca] = useState('');

  const leituras = useLeituras();
  const buscaAtual = useRef(''); // o termo de agora, para quem termina depois (apagar) não reler com o termo antigo
  useEffect(() => { buscaAtual.current = busca; }, [busca]);

  // `quieta`: a tela se atualizou sozinha. Se falhar, a lista que já está na tela continua, sem aviso.
  const carregar = useCallback(async (termo: string, quieta = false) => {
    const n = leituras.comecar(quieta);
    if (n === null) return;
    if (!quieta) setErro(null);
    const r = await conexao.chamarCliente((c, acesso) => c.memoria.listar(acesso, termo.trim() || undefined));
    if (!leituras.vale(n)) return;
    leituras.terminar(n);
    if (r.ok) { setErro(null); setLista(r.dados); } else if (!quieta) setErro(textoDoErro(r.erro));
  }, [leituras]);

  // A busca espera o usuário parar de digitar (400 ms) para não chamar a Yui a cada letra.
  useEffect(() => {
    const t = setTimeout(() => void carregar(busca), busca ? 400 : 0);
    return () => clearTimeout(t);
  }, [busca, carregar]);
  useAtualizarAVista(ativa, () => void carregar(busca, true));

  const atualizar = async () => { setAtualizando(true); await carregar(busca); setAtualizando(false); };

  const apagar = (id: string, texto: string) => confirmar(textoDaConfirmacao('apagar-memoria'), 'Apagar', async () => {
    setAviso(null);
    const r = await conexao.chamarCliente((c, acesso) => c.memoria.apagar(acesso, id));
    if (r.ok) {
      const reler = leituras.invalidar();
      setLista((l) => (l ?? []).filter((m) => String(m.id) !== id));
      if (reler) void carregar(buscaAtual.current);
    } else setAviso(textoDoErro(r.erro));
  });

  const itens = lista ? montarMemoria(lista) : [];

  return (
    <TelaComTeclado style={estilos.tela}>
      <Cabecalho titulo="Memória" />
      <View style={{ padding: spacing.lg, paddingBottom: 0 }}>
        <TextInput value={busca} onChangeText={setBusca} placeholder="Buscar na memória" placeholderTextColor={colors.muted} accessibilityLabel="Buscar na memória" maxLength={100} style={estilos.campo} />
      </View>
      {erro ? <Falha texto={erro} onTentar={() => void carregar(busca)} /> : null}
      {aviso ? <Text style={[type.hint, { color: colors.danger, padding: spacing.lg }]} accessibilityRole="alert">{aviso}</Text> : null}
      {!lista && !erro ? <Carregando /> : null}
      {lista ? (
        <FlatList
          data={itens}
          keyboardShouldPersistTaps="handled"
          keyExtractor={(i) => i.id}
          refreshControl={<RefreshControl refreshing={atualizando} onRefresh={atualizar} tintColor={colors.accentText} />}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm, flexGrow: 1 }}
          ListEmptyComponent={<Vazio texto={busca ? 'Nada encontrado.' : 'A memória da Yui está vazia.'} />}
          renderItem={({ item }) => (
            <Cartao style={estilos.linha}>
              <View style={{ flex: 1, gap: spacing.xs }} accessible accessibilityLabel={`${item.texto}${item.criadaEm ? `. Guardada em ${item.criadaEm}` : ''}`}>
                <Text style={[type.body, { color: colors.text }]}>{item.texto}</Text>
                {item.criadaEm ? <Text style={[type.caption, { color: colors.muted }]}>{item.criadaEm}</Text> : null}
              </View>
              <BotaoIcone icone="apagar" rotulo="Apagar esta lembrança" onPress={() => apagar(item.id, item.texto)} cor={colors.danger} />
            </Cartao>
          )}
        />
      ) : null}
    </TelaComTeclado>
  );
}

const estilos = StyleSheet.create({
  tela: { flex: 1, backgroundColor: colors.bg },
  linha: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
  campo: { minHeight: 44, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.md, backgroundColor: colors.inputBg, color: colors.text, paddingHorizontal: spacing.md, ...type.input },
});
