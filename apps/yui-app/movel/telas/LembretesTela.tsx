// Lembretes: listar, criar, adiar e apagar (o que o /v1/desktop/lembretes permite). O horário é escrito em português ("amanhã às 9h"): a Yui entende.
import React, { useCallback, useEffect, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, radius, spacing, type } from '../../src/theme.ts';
import { validarNovoLembrete } from '../api/gerado/estados.ts';
import type { YuiLembrete } from '../api/tiposCompartilhados.ts';
import { INTERVALO_LEMBRETES_MS } from '../atualizacaoLogic.ts';
import { montarLembretes, OPCOES_DE_ADIAR, textoDaConfirmacao } from '../centralLogic.ts';
import { textoDoErro } from '../erroLogic.ts';
import { conexao } from '../servicos.ts';
import { Botao, BotaoIcone, Cabecalho, Cartao, Carregando, confirmar, Falha, TelaComTeclado, Vazio } from '../ui.tsx';
import { useAtualizarAVista, useLeituras } from '../useAtualizacao.ts';

export function LembretesTela({ ativa = true }: { ativa?: boolean }) {
  const [lista, setLista] = useState<YuiLembrete[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [atualizando, setAtualizando] = useState(false);
  const [texto, setTexto] = useState('');
  const [quando, setQuando] = useState('');
  const [salvando, setSalvando] = useState(false);

  const leituras = useLeituras();

  // `quieta`: a tela se atualizou sozinha. Se falhar, a lista que já está na tela continua, sem aviso.
  const carregar = useCallback(async (quieta = false) => {
    const n = leituras.comecar(quieta);
    if (n === null) return;
    if (!quieta) setErro(null);
    const r = await conexao.chamarCliente((c, acesso) => c.lembretes.listar(acesso));
    if (!leituras.vale(n)) return;
    leituras.terminar(n);
    if (r.ok) { setErro(null); setLista(r.dados); } else if (!quieta) setErro(textoDoErro(r.erro));
  }, [leituras]);
  useEffect(() => { void carregar(); }, [carregar]);
  useAtualizarAVista(ativa, () => void carregar(true), INTERVALO_LEMBRETES_MS); // o lembrete que já avisou sai da lista

  const atualizar = async () => { setAtualizando(true); await carregar(); setAtualizando(false); };

  /** Aplica na lista o que acabou de ser feito no servidor, sem deixar uma leitura mais velha desfazer. */
  const mudar = (fn: (l: YuiLembrete[]) => YuiLembrete[]) => {
    const reler = leituras.invalidar();
    setLista((l) => fn(l ?? []));
    if (reler) void carregar();
  };

  const criar = async () => {
    setAviso(null);
    const v = validarNovoLembrete(texto, quando);
    if (!v.ok) { setAviso(v.motivo); return; }
    setSalvando(true);
    const r = await conexao.chamarCliente((c, acesso) => c.lembretes.criar(acesso, texto.trim(), quando.trim()));
    setSalvando(false);
    if (r.ok) { mudar((l) => [...l, r.dados]); setTexto(''); setQuando(''); }
    else setAviso(textoDoErro(r.erro)); // a pergunta do leitor de datas ("Diga quando...") vem aqui
  };

  const adiar = async (id: number, minutos: number) => {
    setAviso(null);
    const r = await conexao.chamarCliente((c, acesso) => c.lembretes.adiar(acesso, id, { minutos }));
    if (r.ok) mudar((l) => l.map((x) => (x.id === id ? r.dados : x)));
    else setAviso(textoDoErro(r.erro));
  };

  const apagar = (l: YuiLembrete) => confirmar(textoDaConfirmacao('apagar-lembrete'), 'Apagar', async () => {
    const r = await conexao.chamarCliente((c, acesso) => c.lembretes.apagar(acesso, l.id));
    if (r.ok) mudar((atuais) => atuais.filter((x) => x.id !== l.id));
    else setAviso(textoDoErro(r.erro));
  });

  const itens = lista ? montarLembretes(lista) : [];

  return (
    <TelaComTeclado style={estilos.tela}>
      <Cabecalho titulo="Lembretes" />
      {erro ? <Falha texto={erro} onTentar={() => void carregar()} /> : null}
      {!lista && !erro ? <Carregando /> : null}
      {lista ? (
        <FlatList
          data={itens}
          keyExtractor={(i) => String(i.id)}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={atualizando} onRefresh={atualizar} tintColor={colors.accentText} />}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, flexGrow: 1 }}
          ListHeaderComponent={
            <Cartao style={{ gap: spacing.sm, marginBottom: spacing.sm }}>
              <Text style={[type.section, { color: colors.text }]} accessibilityRole="header">Novo lembrete</Text>
              <TextInput value={texto} onChangeText={setTexto} placeholder="Do que devo te lembrar?" placeholderTextColor={colors.muted} accessibilityLabel="Texto do lembrete" maxLength={500} style={estilos.campo} />
              <TextInput value={quando} onChangeText={setQuando} placeholder="Quando? Ex.: amanhã às 9h" placeholderTextColor={colors.muted} accessibilityLabel="Quando lembrar" maxLength={200} style={estilos.campo} />
              {aviso ? <Text style={[type.hint, { color: colors.danger }]} accessibilityRole="alert">{aviso}</Text> : null}
              <Botao rotulo="Criar lembrete" onPress={criar} ocupado={salvando} />
            </Cartao>
          }
          ListEmptyComponent={<Vazio texto="Nenhum lembrete marcado." />}
          renderItem={({ item }) => {
            const original = lista.find((x) => x.id === item.id);
            return (
              <Cartao style={{ gap: spacing.sm }}>
                <View accessible accessibilityLabel={item.rotuloAcessivel}>
                  <Text style={[type.body, { color: colors.text, fontWeight: '600' }]}>{item.texto}</Text>
                  <Text style={[type.hint, { color: colors.muted }]}>{item.quandoTexto}{item.repete ? ` · repete ${item.repete}` : ''}</Text>
                </View>
                <View style={estilos.acoes}>
                  {OPCOES_DE_ADIAR.map((o) => (
                    <Botao key={o.minutos} rotulo={`+${o.rotulo}`} rotuloAcessivel={`Adiar ${o.rotulo}`} variante="secundario" onPress={() => void adiar(item.id, o.minutos)} />
                  ))}
                  <BotaoIcone icone="apagar" rotulo={`Apagar o lembrete ${item.texto}`} onPress={() => original && apagar(original)} cor={colors.danger} />
                </View>
              </Cartao>
            );
          }}
        />
      ) : null}
    </TelaComTeclado>
  );
}

const estilos = StyleSheet.create({
  tela: { flex: 1, backgroundColor: colors.bg },
  acoes: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  campo: { minHeight: 44, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.md, backgroundColor: colors.inputBg, color: colors.text, paddingHorizontal: spacing.md, ...type.input },
});
