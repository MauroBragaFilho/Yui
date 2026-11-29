import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { ApiError, type Diagnostico, type Health, type Me, type YuiClient } from '../api/client.ts';
import { Badge, Button, Card, PageHeader } from '../components/ui.tsx';
import { corDoEstado, type Estado } from '../estadoLogic.ts';
import { useOcupado } from '../components/ocupado.ts';
import { DIAGNOSTICO_ATUALIZA_MS, estadoDoCerebro, estadoDoModoDaIa, estadoDoServico, estadoDoSomenteLeitura, podeVerDiagnostico, separarCartoes, visaoDoDiagnostico, type Cartao, type Tom } from '../diagnosticoLogic.ts';
import { colors, spacing } from '../theme.ts';
import { getTheme, setTheme, type ThemeMode } from '../web.ts';

type Props = {
  client: YuiClient;
  me: Me;
  onLogout: () => void;
  /** 'voce' (perfil, serviço, aparência e Sair, para todos) ou 'diagnostico' (o diagnóstico completo do servidor, só o dono). */
  modo?: 'voce' | 'diagnostico';
  /** No diagnóstico: volta para a Central. */
  onVoltar?: () => void;
};

const ROLE_LABEL: Record<string, string> = {
  OWNER: 'Dono',
  TRUSTED: 'Confiável',
  MEMBER: 'Membro',
  GUEST: 'Convidado',
  BLOCKED: 'Bloqueado',
};

const TOM_COR: Record<Tom, string> = { ok: colors.success, atencao: colors.warning, problema: colors.danger, neutro: colors.muted };

/** Cor de um estado de 3 vias (verde só com leitura confirmada; cinza sem leitura ou neutro). */
const corDe = (e: Estado): string => colors[corDoEstado(e)];

/** Um cartão do diagnóstico: o título com o selo, as linhas (rótulo e valor), os itens e uma nota. Só mostra o que a lógica entregou. */
function CartaoDoDiagnostico({ cartao }: { cartao: Cartao }) {
  return (
    <Card style={styles.card}>
      <View testID={`diag-cartao-${cartao.chave}`} style={styles.row}>
        <Text style={styles.cardTitle}>{cartao.titulo}</Text>
        {cartao.selo ? <Badge label={cartao.selo.texto} color={TOM_COR[cartao.selo.tom]} /> : null}
      </View>
      {cartao.linhas.map((l) => (
        <View key={l.rotulo} style={styles.kv}>
          <Text style={styles.kvLabel}>{l.rotulo}</Text>
          <Text selectable style={[styles.kvValue, l.tom ? { color: TOM_COR[l.tom] } : null]}>{l.valor}</Text>
        </View>
      ))}
      {cartao.itens?.map((i, idx) => i.alinhado ? (
        <View key={`${i.titulo}-${idx}`} style={styles.kv}>
          <Text style={styles.kvLabel}>{i.titulo}</Text>
          <Text selectable style={[styles.kvValue, i.tom ? { color: TOM_COR[i.tom] } : null]}>{i.detalhe ?? '—'}</Text>
        </View>
      ) : (
        <View key={`${i.titulo}-${idx}`} style={styles.item}>
          <Text selectable style={[styles.itemTitle, i.tom ? { color: TOM_COR[i.tom] } : null]}>{i.titulo}</Text>
          {i.detalhe ? <Text selectable style={styles.hint}>{i.detalhe}</Text> : null}
        </View>
      ))}
      {cartao.nota ? <Text style={styles.hint}>{cartao.nota}</Text> : null}
    </Card>
  );
}

/**
 * O diagnóstico completo (só o dono; só leitura). Pede ao abrir, a cada 30 s enquanto a aba está aberta e no botão "Atualizar". Nada é guardado em disco: o dado vive só
 * na memória desta tela e some ao sair dela. Se o servidor recusar (403) ou a sessão acabar, para de pedir.
 */
function DiagnosticoDoServidor({ client, onDiag }: { client: YuiClient; onDiag: (d: Diagnostico | null) => void }) {
  const [diag, setDiag] = useState<Diagnostico | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { ocupado, rodar } = useOcupado();
  const loading = ocupado === 'diag';
  const parado = useRef(false);
  const [verTecnicos, setVerTecnicos] = useState(false);

  const refresh = useCallback(async () => {
    if (parado.current) return;
    await rodar('diag', async () => {
      try {
        const novo = await client.admin.diagnostico();
        setDiag(novo);
        onDiag(novo);
        setError(null);
      } catch (e) {
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) parado.current = true; // sem permissão: não insiste
        setDiag(null); // sem dado velho ao lado de "Sem leitura"
        onDiag(null); // a leitura falhou: o cérebro volta a "Sem leitura"
        setError(e instanceof ApiError ? e.message : 'Falha ao consultar o diagnóstico.');
      }
    });
  }, [client, onDiag, rodar]);

  useEffect(() => {
    parado.current = false;
    refresh();
    const timer = setInterval(refresh, DIAGNOSTICO_ATUALIZA_MS);
    return () => { parado.current = true; clearInterval(timer); };
  }, [refresh]);

  const visao = diag ? visaoDoDiagnostico(diag) : null;
  const { principais, tecnicos } = separarCartoes(visao?.cartoes ?? []);
  return (
    <>
      <View style={styles.row}>
        <Text style={styles.sectionTitle}>Diagnóstico</Text>
        <Button testID="btn-diag-refresh" label="Atualizar diagnóstico" variant="ghost" compact onPress={refresh} loading={loading} />
      </View>
      <Text style={styles.hint}>Só você vê esta parte. Só leitura: números e palavras fixas do servidor, nunca conversas, chaves nem textos de erro. Atualiza sozinho a cada 30 segundos.</Text>
      {error ? <Text testID="diag-error" style={styles.error}>{error}</Text> : null}
      {principais.map((c) => <CartaoDoDiagnostico key={c.chave} cartao={c} />)}
      {tecnicos.length ? (
        <>
          <Button
            testID="btn-diag-tecnicos"
            label={verTecnicos ? 'Esconder detalhes técnicos' : `Mostrar detalhes técnicos (${tecnicos.length})`}
            icon={verTecnicos ? 'expand_less' : 'expand_more'}
            variant="ghost"
            onPress={() => setVerTecnicos((v) => !v)}
          />
          {verTecnicos ? tecnicos.map((c) => <CartaoDoDiagnostico key={c.chave} cartao={c} />) : (
            <Text style={styles.hint}>Limites de tokens, cotas de busca, perfis, rota privada e motor do agente. Ficam recolhidos porque estão normais; um que pedir atenção aparece acima.</Text>
          )}
        </>
      ) : null}
    </>
  );
}

export function StatusScreen({ client, me, onLogout, modo = 'voce', onVoltar }: Props) {
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [diagnostico, setDiagnostico] = useState<Diagnostico | null>(null);
  const { ocupado, rodar } = useOcupado();
  const loading = ocupado === 'health';

  const refresh = useCallback(async () => {
    await rodar('health', async () => {
      setError(null);
      try {
        setHealth(await client.health());
      } catch (e) {
        setHealth(null);
        setError(e instanceof ApiError ? e.message : 'Falha ao consultar o servidor.');
      }
    });
  }, [client, rodar]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const [theme, setThemeState] = useState<ThemeMode>(getTheme);
  // Na tela larga o menu lateral já tem o botão de tema; aqui ele só aparece no celular (onde não há menu lateral).
  const { width } = useWindowDimensions();
  const mostrarTema = Platform.OS === 'web' && width < 900;
  const servico = estadoDoServico(health, error);
  const active = health?.backends.find((b) => b.active);
  const modoIa = estadoDoModoDaIa(active);
  const somenteLeitura = estadoDoSomenteLeitura(health);
  const dono = podeVerDiagnostico(me.role);
  const cerebro = estadoDoCerebro(dono ? diagnostico : null);

  return (
    <View style={styles.root}>
    <PageHeader
      title={modo === 'diagnostico' ? 'Diagnóstico' : 'Você'}
      subtitle={modo === 'diagnostico' ? 'Central › o que o servidor mede' : 'Perfil, serviço e segurança'}
      voltar={modo === 'diagnostico' && onVoltar ? { label: 'Central', onPress: onVoltar, testID: 'btn-voltar-central' } : undefined}
    />
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>

      <Card style={styles.card}>
        <View style={styles.row}>
          <Text style={styles.label}>Serviço da Yui</Text>
          <Badge label={servico.texto} color={corDe(servico.estado)} />
        </View>
        {dono && modo === 'diagnostico' ? (
          <View style={styles.row}>
            <Text style={styles.label}>Cérebro</Text>
            <Badge label={cerebro.texto} color={corDe(cerebro.estado)} />
          </View>
        ) : null}
        <Text selectable style={styles.value}>{client.baseUrl}</Text>
        {error ? <Text testID="status-error" style={styles.error}>{error}</Text> : null}
        <Button label="Atualizar" variant="ghost" compact onPress={refresh} loading={loading} />
      </Card>

      {modo === 'voce' ? (
      <>
      <Card style={styles.card}>
        <Text style={styles.label}>Você</Text>
        <Text style={styles.value}>ID {me.userId}</Text>
        <View style={styles.row}>
          <Badge label={ROLE_LABEL[me.role] ?? me.role} color={colors.accentText} />
          <Badge
            label={me.memoryScope === 'personal' ? 'Memória pessoal' : 'Memória temporária'}
            color={me.memoryScope === 'personal' ? colors.success : colors.muted}
          />
        </View>
        <Text style={styles.hint}>
          O papel e o tipo de memória são decididos pelo servidor, não por este app.
        </Text>
      </Card>

      <Card style={styles.card}>
        <Text style={styles.label}>Inteligência artificial</Text>
        <Text style={styles.value}>{active ? active.name : '—'}</Text>
        {active ? <Badge label={modoIa.texto} color={corDe(modoIa.estado)} /> : null}
        <Text style={styles.hint}>
          Memória: {health ? (health.memory ? 'ativada' : 'desativada') : '—'}
        </Text>
      </Card>

      <Card style={styles.card}>
        <Text style={styles.label}>Segurança no computador</Text>
        <Badge label={somenteLeitura.texto} color={corDe(somenteLeitura.estado)} />
        <Text style={styles.hint}>{somenteLeitura.explica}</Text>
      </Card>

      </>
      ) : null}

      {dono && modo === 'diagnostico' ? <DiagnosticoDoServidor client={client} onDiag={setDiagnostico} /> : null}

      {modo === 'voce' ? (
      <>
      {mostrarTema ? (
        <Card style={styles.card}>
          <Text style={styles.label}>Aparência</Text>
          <View style={styles.row}>
            <Button
              testID="btn-theme-dark"
              label="Escuro"
              variant={theme === 'dark' ? 'primary' : 'ghost'}
              onPress={() => { setTheme('dark'); setThemeState('dark'); }}
              style={styles.themeBtn}
            />
            <Button
              testID="btn-theme-light"
              label="Claro"
              variant={theme === 'light' ? 'primary' : 'ghost'}
              onPress={() => { setTheme('light'); setThemeState('light'); }}
              style={styles.themeBtn}
            />
          </View>
        </Card>
      ) : null}

      <Button testID="btn-logout" label="Sair" variant="danger" icon="logout" onPress={onLogout} />
      <Text style={styles.hint}>Encerra a sessão no servidor e apaga o acesso guardado neste aparelho.</Text>
      </>
      ) : null}
    </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, gap: spacing.md, width: '100%', maxWidth: 860, alignSelf: 'center' },
  themeBtn: { flex: 1, minHeight: 44 },
  card: { gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, flexWrap: 'wrap' },
  label: { color: colors.muted, fontSize: 13 },
  value: { color: colors.text, fontSize: 14 },
  hint: { color: colors.muted, fontSize: 12, lineHeight: 17 },
  error: { color: colors.danger },
  cardTitle: { color: colors.text, fontSize: 16, fontWeight: '600' },
  sectionTitle: { color: colors.text, fontSize: 16, fontWeight: '600' },
  kv: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md, flexWrap: 'wrap' },
  kvLabel: { color: colors.muted, fontSize: 13, flexShrink: 1 },
  kvValue: { color: colors.text, fontSize: 13, flexShrink: 1, textAlign: 'right' },
  item: { gap: 2, paddingTop: spacing.xs },
  itemTitle: { color: colors.text, fontSize: 13, lineHeight: 18 },
});
