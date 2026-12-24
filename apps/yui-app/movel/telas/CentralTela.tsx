// Central leve: estado da Yui, alertas e "precisa de você" (aprovações pendentes: aqui só RECUSAR; aprovar é só pela DM).
import React, { useCallback, useEffect, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing, type } from '../../src/theme.ts';
import { AVISO_APROVAR_SO_PELA_DM, linhaDosPedidos, montarCentral, semPendencia, textoDaConfirmacao, type PendenciaVisivel, type VisaoDaCentral } from '../centralLogic.ts';
import { INTERVALO_CENTRAL_MS } from '../atualizacaoLogic.ts';
import { textoDoErro } from '../erroLogic.ts';
import { conexao } from '../servicos.ts';
import { Botao, Cabecalho, Cartao, Carregando, confirmar, Falha } from '../ui.tsx';
import { useAtualizarAVista, useLeituras } from '../useAtualizacao.ts';

export function CentralTela({ ativa = true }: { ativa?: boolean }) {
  const [visao, setVisao] = useState<VisaoDaCentral | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [atualizando, setAtualizando] = useState(false);
  const [avisoDeRecusa, setAvisoDeRecusa] = useState<string | null>(null);

  const leituras = useLeituras();

  // `quieta`: a tela se atualizou sozinha. Aqui a falha SEMPRE aparece: um pedido novo pode estar escondido atrás dela.
  const carregar = useCallback(async (quieta = false) => {
    const n = leituras.comecar(quieta);
    if (n === null) return;
    if (!quieta) setErro(null);
    const resumo = await conexao.chamarCliente((c, acesso) => c.resumo(acesso));
    if (!leituras.vale(n)) return;
    if (!resumo.ok) { leituras.terminar(n); setErro(textoDoErro(resumo.erro)); return; }
    // As aprovações são um complemento: se falharem, a Central aparece mesmo assim.
    const aprovacoes = await conexao.chamarCliente((c, acesso) => c.aprovacoes.listar(acesso));
    if (!leituras.vale(n)) return;
    leituras.terminar(n);
    setErro(null);
    setVisao(montarCentral(resumo.dados, aprovacoes.ok ? aprovacoes.dados : null));
  }, [leituras]);

  useEffect(() => { void carregar(); }, [carregar]);
  useAtualizarAVista(ativa, () => void carregar(true), INTERVALO_CENTRAL_MS);

  const atualizar = async () => { setAtualizando(true); await carregar(); setAtualizando(false); };

  const recusar = (p: PendenciaVisivel) => confirmar(textoDaConfirmacao('recusar-aprovacao'), 'Recusar', async () => {
    setAvisoDeRecusa(null);
    const r = await conexao.chamarCliente((c, acesso) => c.aprovacoes.recusar(acesso, p.id));
    if (r.ok) {
      const reler = leituras.invalidar();
      setVisao((v) => (v ? semPendencia(v, p.id) : v));
      if (reler) void carregar();
    } else setAvisoDeRecusa(textoDoErro(r.erro));
  });

  const pedidos = visao ? linhaDosPedidos(visao) : { tipo: 'lista' as const, texto: '' };

  return (
    <View style={estilos.tela}>
      <Cabecalho titulo="Central" />
      {erro ? <Falha texto={erro} onTentar={() => void carregar()} /> : null}
      {!visao && !erro ? <Carregando /> : null}
      {visao ? (
        <ScrollView
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg }}
          refreshControl={<RefreshControl refreshing={atualizando} onRefresh={atualizar} tintColor={colors.accentText} />}
        >
          <Cartao style={{ gap: spacing.sm }}>
            <View style={estilos.linha} accessible accessibilityLabel={`Estado da Yui: ${visao.estado.rotulo}. ${visao.frase}`}>
              <View style={[estilos.bolinha, { backgroundColor: visao.estado.cor }]} />
              <Text style={[type.section, { color: colors.text }]}>{visao.estado.rotulo}</Text>
            </View>
            {visao.frase ? <Text style={[type.body, { color: colors.muted }]}>{visao.frase}</Text> : null}
            {visao.versao ? <Text style={[type.caption, { color: colors.muted }]}>Versão {visao.versao}</Text> : null}
          </Cartao>

          {visao.alertas.length ? (
            <Cartao style={{ gap: spacing.sm }}>
              <Text style={[type.section, { color: colors.text }]} accessibilityRole="header">Alertas</Text>
              {visao.alertas.map((a, i) => (
                <Text key={i} style={[type.body, { color: a.nivel === 'problema' ? colors.danger : colors.warning }]}>
                  {a.nivel === 'problema' ? 'Problema: ' : 'Atenção: '}{a.texto}
                </Text>
              ))}
            </Cartao>
          ) : null}

          <Cartao style={{ gap: spacing.md }}>
            <Text style={[type.section, { color: colors.text }]} accessibilityRole="header">Precisa de você</Text>
            {pedidos.tipo === 'vazio' ? <Text style={[type.body, { color: colors.muted }]}>{pedidos.texto}</Text> : null}
            {pedidos.tipo === 'falhou' ? (
              <View style={{ gap: spacing.sm }}>
                <Text style={[type.body, { color: colors.warning }]} accessibilityRole="alert">{pedidos.texto}</Text>
                <Botao rotulo="Tentar de novo" variante="secundario" onPress={() => void carregar()} />
              </View>
            ) : null}
            {visao.precisaDeVoce.map((p) => (
              <View key={p.id} style={estilos.pendencia}>
                <Text style={[type.body, { color: colors.text, fontWeight: '600' }]}>{p.titulo}</Text>
                {p.detalhe ? <Text style={[type.hint, { color: colors.muted }]}>{p.detalhe}</Text> : null}
                <Botao rotulo="Recusar" rotuloAcessivel={p.rotuloRecusar} variante="perigo" onPress={() => recusar(p)} />
              </View>
            ))}
            {avisoDeRecusa ? <Text style={[type.hint, { color: colors.danger }]} accessibilityRole="alert">{avisoDeRecusa}</Text> : null}
            <Text style={[type.hint, { color: colors.muted }]}>{AVISO_APROVAR_SO_PELA_DM}</Text>
          </Cartao>

          {visao.proximosLembretes.length ? (
            <Cartao style={{ gap: spacing.sm }}>
              <Text style={[type.section, { color: colors.text }]} accessibilityRole="header">Próximos lembretes</Text>
              {visao.proximosLembretes.map((l) => (
                <Text key={l.id} style={[type.body, { color: colors.text }]}>{l.texto} <Text style={{ color: colors.muted }}>· {l.quandoTexto}</Text></Text>
              ))}
            </Cartao>
          ) : null}

          <Text style={[type.caption, { color: colors.muted, textAlign: 'center' }]}>
            Guarda hoje: {visao.guarda.decisoesHoje} decisões, {visao.guarda.negadasHoje} negadas
          </Text>
        </ScrollView>
      ) : null}
    </View>
  );
}

const estilos = StyleSheet.create({
  tela: { flex: 1, backgroundColor: colors.bg },
  linha: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  bolinha: { width: 12, height: 12, borderRadius: 6 },
  pendencia: { gap: spacing.sm, paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border, borderRadius: radius.sm },
});
