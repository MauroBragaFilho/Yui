import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ApiError, type AdminOverview, type GatewayStatus, type GoogleView, type LiveView, type Me, type RadioSession, type ReminderView, type YuiClient } from '../api/client.ts';
import { Badge, Button, Card, Icon, PageHeader, SectionHeading, StateView, type TabKey } from '../components/ui.tsx';
import { buildAlerts, chartBars, estadoDoNivel, estadoDosAlertas, rotuloDosAlertas, formatUptime, groupEvents, corDoMedidor, medidorDeUso, nivelDoServidor, nomeDaUnidade, piorNivel, relativeTime, textoDosLimites, resumoDaVoz, resumoDasRespostas, RESPOSTAS_PARA_GRAFICO, systemSummary, type DiagnosticoResumo, type Level } from '../overviewLogic.ts';
import { groupReminders, summarizeReminders } from '../remindersLogic.ts';
import { cartaoDaLive, fraseDoResumoDoDia, type TomDaConta } from '../contasLogic.ts';
import { corDoEstado, estadoDeLeitura, TEXTO_SEM_LEITURA, type Estado } from '../estadoLogic.ts';
import { useAviso, useOcupado } from '../components/ocupado.ts';
import { colors, fonts, radius, spacing } from '../theme.ts';

type Props = { client: YuiClient; me: Me; onNavigate: (tab: TabKey) => void };

const REFRESH_MS = 30_000;
const LEVEL_COLOR: Record<Level, string> = { ok: colors.success, warn: colors.warning, danger: colors.danger, unknown: colors.muted };
const ESTADO_TEXTO: Record<Estado, string> = { ok: 'Normal', aviso: 'Atenção', problema: 'Problema', 'sem-leitura': TEXTO_SEM_LEITURA, neutro: 'Neutro' };
const LEVEL_TEXT: Record<Level, string> = { ok: 'Folgado', warn: 'Apertado', danger: 'Crítico', unknown: 'Sem leitura' };
const TOM_COR: Record<TomDaConta, string> = { ok: colors.success, atencao: colors.warning, critico: colors.danger, neutro: colors.muted };

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'Não consegui carregar a visão geral.');

/**
 * Visão Geral (só o dono): estado da Yui, números do dia, saúde do computador e atividade recente.
 * Tudo vem da API; o que ela não mede (custo de IA, Yui Live) não aparece com número inventado.
 */
export function OverviewScreen({ client, onNavigate }: Props) {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [gateway, setGateway] = useState<GatewayStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);

  const [reminders, setReminders] = useState<ReminderView[] | null>(null);
  const { ocupado, rodar } = useOcupado();
  const { aviso: morningAviso, ok: avisoOk, erro: avisoErro } = useAviso();
  // Diagnóstico (os mesmos motivos da aba Status) e sessões de voz: se o servidor não responder, o Início só não afirma nada sobre eles.
  const [diag, setDiag] = useState<DiagnosticoResumo | null>(null);
  const [voz, setVoz] = useState<RadioSession[] | null>(null);
  // Live do YouTube (o cartão só aparece enquanto a Yui está numa live) e Google (avisos de autorização): servidor antigo ou falha = o Início não afirma nada.
  const [live, setLive] = useState<LiveView | null>(null);
  const [google, setGoogle] = useState<GoogleView | null>(null);
  const load = useCallback(async () => {
    setLoading(true);
    const [overview, gw, rem, dg, rd, lv, gg] = await Promise.allSettled([client.admin.overview(), client.admin.gateway(), client.reminders.list(), client.admin.diagnostico(), client.admin.radio(), client.admin.live(), client.admin.google()]);
    setLive(lv.status === 'fulfilled' ? lv.value : null);
    setGoogle(gg.status === 'fulfilled' ? gg.value : null);
    setReminders(rem.status === 'fulfilled' ? rem.value.reminders : null); // servidor antigo sem lembretes: o cartão só diz que não há dado
    setDiag(dg.status === 'fulfilled' ? { motivos: dg.value.motivos, bancosComAlerta: dg.value.bancos?.comAlerta, reconexoesDoDiscord24h: dg.value.erros?.reconexoesDoDiscord24h } : null);
    setVoz(rd.status === 'fulfilled' ? rd.value : null);
    if (overview.status === 'fulfilled') {
      setData(overview.value);
      setError(null);
      setUpdatedAt(Date.now());
    } else {
      setError(errText(overview.reason));
    }
    setGateway(gw.status === 'fulfilled' ? gw.value : null); // sem o gateway a tela só não afirma nada sobre a IA
    setLoading(false);
  }, [client]);

  useEffect(() => {
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  const aiTargets = gateway?.providers.flatMap((p) => p.targets) ?? null;
  const aiOk = aiTargets ? aiTargets.some((t) => t.available) : null;
  const providersUp = gateway ? gateway.providers.filter((p) => p.targets.some((t) => t.available)).length : null;

  const host = data?.host;
  // Fase 1 do painel (R10): o nível vem do servidor, com os limites do alerta por DM; o app não tem regra própria de porcentagem.
  const ramLevel = nivelDoServidor(host?.alerta?.nivelRam);
  const diskLevel = nivelDoServidor(host?.alerta?.nivelDisco);
  const worst: Level = piorNivel(ramLevel, diskLevel);
  const unidade = nomeDaUnidade(host?.volume);
  const bars = chartBars(data?.interactions?.series);
  const alerts = data ? buildAlerts({ discordOnline: data.discord.online, aiOk, hostLevel: worst, problems: data.problems, diagnostico: diag, google }) : [];
  const cartaoLive = cartaoDaLive(live);
  const vozResumo = resumoDaVoz(voz);
  const totalRespostas = bars.reduce((s, b) => s + b.count, 0);
  // RAM do processo que responde a API: o cérebro (dois processos) ou a Yui inteira (processo único).
  const ramLabel = data?.cerebro ? 'RAM do cérebro' : 'RAM da Yui';
  const summary = data ? systemSummary({ discordOnline: data.discord.online, aiOk, hostLevel: worst, alertas: alerts }) : null;

  return (
    <View style={styles.root}>
      <PageHeader
        title="Início"
        subtitle="Estado da Yui"
        right={<Button testID="overview-refresh" label="Atualizar" variant="ghost" onPress={load} loading={loading} />}
      />
      <ScrollView style={styles.root} contentContainerStyle={styles.content}>
        {error ? <StateView kind="error" testID="overview-error" title="Não consegui carregar o painel" message={error} onRetry={load} /> : null}
        {!data && !error ? <StateView kind="loading" title="Carregando o estado da Yui…" /> : null}

        {data && summary ? (
          <>
            <View style={styles.status}>
              <View style={[styles.dot, { backgroundColor: colors[corDoEstado(summary.estado)] }]} />
              <Text testID="overview-summary" style={styles.summary}>{summary.text}</Text>
            </View>

            {alerts.length > 0 ? (
              <Card style={styles.card}>
                <View style={styles.rowBetween}>
                  <SectionTitle icon="notifications" title="Alertas" />
                  <Badge label={rotuloDosAlertas(alerts)} color={colors[corDoEstado(estadoDosAlertas(alerts))]} />
                </View>
                {alerts.map((a, i) => (
                  <View key={i} style={styles.eventRow} testID="overview-alert">
                    <Icon name={a.level === 'danger' ? 'error' : 'warning'} size={20} color={a.level === 'danger' ? colors.danger : colors.warning} />
                    <Text style={[styles.eventLabel, { flexShrink: 1 }]}>{a.text}</Text>
                  </View>
                ))}
                <View style={styles.badges}>
                  <Shortcut testID="alerts-go-status" icon="monitor_heart" label="Ver detalhes no Status" onPress={() => onNavigate('status')} />
                </View>
              </Card>
            ) : null}

            <SectionHeading title="Saúde" hint="Cérebro, bot, IA e voz de relance." />
            <View style={styles.health}>
              <HealthCard icon="psychology" title="Cérebro" estado="ok" text={`Tempo de atividade: ${formatUptime(data.uptimeSeconds)}`} />
              <HealthCard
                icon="forum"
                title="Bot do Discord"
                estado={estadoDeLeitura(data.discord.online && data.cerebro?.botConectado !== false, { quandoRuim: 'problema' })}
                text={!data.discord.online ? 'Desconectado' : data.cerebro?.botConectado === false ? 'Sem ligação com o cérebro' : `Conectado em ${data.discord.guilds} servidor${data.discord.guilds === 1 ? '' : 'es'}`}
              />
              <HealthCard
                icon="bolt"
                title="IA"
                estado={estadoDeLeitura(aiOk, { quandoRuim: 'problema' })}
                text={aiOk === null ? TEXTO_SEM_LEITURA : aiOk ? `Operacional${providersUp !== null ? ` (${providersUp} provedor${providersUp === 1 ? '' : 'es'})` : ''}` : 'Indisponível'}
              />
              <HealthCard icon="graphic_eq" title="Rádio" estado={estadoDoNivel(vozResumo.level)} text={vozResumo.text} />
            </View>

            {cartaoLive ? (
              <Card style={styles.card}>
                <View style={styles.rowBetween}>
                  <SectionTitle icon="chat_bubble" title="Yui na live" />
                  <Badge label={cartaoLive.estado.texto} color={TOM_COR[cartaoLive.estado.tom]} />
                </View>
                <Text testID="overview-live-titulo" style={styles.eventLabel} numberOfLines={2}>{cartaoLive.titulo}</Text>
                {cartaoLive.linhas.map((l) => (
                  <View key={l.rotulo} style={styles.rowBetween}>
                    <Text style={styles.hint}>{l.rotulo}</Text>
                    <Text style={styles.meterLabel}>{l.valor}</Text>
                  </View>
                ))}
                {cartaoLive.cota ? (
                  <View style={styles.track} accessibilityLabel={`Cota de hoje: ${cartaoLive.cota.percentual}%`}>
                    <View style={[styles.fill, { width: `${cartaoLive.cota.percentual}%`, backgroundColor: cartaoLive.cota.tom === 'ok' ? colors.accent : TOM_COR[cartaoLive.cota.tom] }]} />
                  </View>
                ) : null}
                {cartaoLive.nota ? <Text style={styles.hint}>{cartaoLive.nota}</Text> : null}
                <Text style={styles.hint}>Só números: o texto do chat e quem escreveu nunca saem do servidor. Para sair: "sai da live" na sua DM ou no Chat, ou o botão em Admin, Live do YouTube.</Text>
              </Card>
            ) : null}

            <SectionHeading title="Números do dia" />
            <View style={styles.grid}>
              <Kpi testID="kpi-servers" value={String(data.discord.guilds)} label="Servidores ativos" />
              <Kpi testID="kpi-memory-users" value={data.memoryUsers === null ? '—' : String(data.memoryUsers)} label="Outras pessoas com memória" />
              <Kpi testID="kpi-interactions" value={data.interactions ? String(data.interactions.total) : '—'} label="Respostas da IA (24 h)" />
              <Kpi testID="kpi-uptime" value={formatUptime(data.uptimeSeconds)} label="Tempo de atividade" />
              <Kpi testID="kpi-ram" value={`${data.memoryMB} MB`} label={ramLabel} />
            </View>

            <Card style={styles.card}>
              <View style={styles.rowBetween}>
                <SectionTitle icon="bar_chart" title="Respostas da IA por hora" />
                <Text style={styles.hint}>últimas 24 h</Text>
              </View>
              {data.interactions && totalRespostas < RESPOSTAS_PARA_GRAFICO ? (
                <>
                  <Text testID="overview-respostas-resumo" style={styles.eventLabel}>{resumoDasRespostas(bars)}</Text>
                  <Text style={styles.hint}>O gráfico por hora aparece a partir de {RESPOSTAS_PARA_GRAFICO} respostas no dia.</Text>
                </>
              ) : data.interactions ? (
                <>
                  <View style={styles.chart}>
                    {bars.map((b) => (
                      <View key={b.hour} style={styles.barCol} accessibilityLabel={`${b.label}: ${b.count} respostas`}>
                        <View style={[styles.bar, { height: `${b.heightPercent}%` }]} />
                      </View>
                    ))}
                  </View>
                  <View style={styles.rowBetween}>
                    <Text style={styles.hint}>{bars[0]?.label}</Text>
                    <Text style={styles.hint}>{bars[bars.length - 1]?.label}</Text>
                  </View>
                  <Text style={styles.hint}>Conta as respostas do Discord e do app desde {data.interactions.since ? new Date(data.interactions.since).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'} (continua depois de reiniciar ou atualizar). Não guarda texto nem quem pediu.</Text>
                </>
              ) : <Text style={styles.hint}>Este servidor ainda não conta as respostas (atualize a Yui).</Text>}
            </Card>

            <Card style={styles.card}>
              <View style={styles.rowBetween}>
                <SectionTitle icon="monitor_heart" title="Saúde do computador" />
                <Badge label={LEVEL_TEXT[worst]} color={LEVEL_COLOR[worst]} />
              </View>
              <Meter testID="meter-ram" label="RAM em uso" medidor={medidorDeUso(host?.ramFreeMB, host?.ramTotalMB, 'MB')} level={ramLevel} />
              <Meter testID="meter-disk" label={unidade ? `Disco dos dados da Yui (${unidade}) em uso` : 'Disco dos dados da Yui em uso'} medidor={medidorDeUso(host?.diskFreeGB, host?.diskTotalGB, 'GB')} level={diskLevel} />
              {!host ? <Text style={styles.hint}>Este servidor ainda não informa a saúde do computador (atualize a Yui).</Text> : <Text testID="overview-limites" style={styles.hint}>{textoDosLimites(host.alerta)}</Text>}
            </Card>

            <Card style={styles.card}>
              <SectionTitle icon="history" title="Atividade recente" />
              {data.activity && data.activity.length > 0 ? (
                groupEvents(data.activity).map((v, i) => {
                  const tone = v.tone === 'good' ? colors.success : v.tone === 'bad' ? colors.danger : colors.accentText;
                  return (
                    <View key={`${v.ts}-${i}`} style={styles.eventRow} testID="overview-event">
                      {v.icon === 'history' ? <View style={[styles.dot, { backgroundColor: tone }]} /> : <Icon name={v.icon} size={20} color={tone} />}
                      <Text style={styles.eventLabel} numberOfLines={1}>{v.label}{v.count > 1 ? ` ×${v.count}` : ''}</Text>
                      <Text style={styles.eventTime}>{relativeTime(v.ts)}</Text>
                    </View>
                  );
                })
              ) : (
                <Text style={styles.hint}>Nada registrado ainda.</Text>
              )}
              <Text style={styles.hint}>Vem do registro de auditoria. As conversas do Discord não aparecem aqui: o texto delas nunca é mostrado.</Text>
            </Card>

            <Card style={styles.card}>
              <SectionTitle icon="psychology" title="Memória da Yui" />
              <View style={styles.memRow}>
                <View style={styles.memBox}>
                  <Text style={styles.memTitle}>Proprietário</Text>
                  <Text style={styles.memValue}>Permanente</Text>
                </View>
                <View style={styles.memBox}>
                  <Text style={styles.memTitle}>Demais usuários</Text>
                  <Text style={styles.memValue}>{data.retention?.othersPermanent ? 'Permanente' : data.retention?.othersDays ? `${data.retention.othersDays} dias` : '—'}</Text>
                </View>
              </View>
              <Text style={styles.hint}>As regras de retenção valem no servidor, não só nesta tela. {data.flags.memoryEnabled ? '' : 'A memória está desligada neste momento.'}</Text>
            </Card>

            <Card style={styles.card}>
              <View style={styles.rowBetween}>
                <SectionTitle icon="alarm" title="Lembretes" />
                <Badge label={reminders ? summarizeReminders(reminders) : 'sem dado'} color={reminders && groupReminders(reminders).overdue.length ? colors.warning : colors.accentText} />
              </View>
              {reminders === null ? <Text style={styles.hint}>Este servidor ainda não tem lembretes (atualize a Yui).</Text> : (
                <>
                  {[...groupReminders(reminders).overdue, ...groupReminders(reminders).today, ...groupReminders(reminders).upcoming].slice(0, 3).map((r) => (
                    <View key={r.id} style={styles.eventRow} testID="overview-reminder">
                      <Icon name={r.repeat ? 'repeat' : 'alarm'} size={20} color={colors.accentText} />
                      <Text style={styles.eventLabel} numberOfLines={1}>{r.text}</Text>
                      <Text style={styles.eventTime}>{r.repeatText ? r.repeatText : r.whenText}</Text>
                    </View>
                  ))}
                  {reminders.length === 0 ? <Text style={styles.hint}>Nada marcado. Diga à Yui: “me lembra amanhã às 9h de pagar a conta”.</Text> : null}
                </>
              )}
              <View style={styles.badges}>
                <Shortcut testID="go-reminders" icon="alarm" label="Abrir lembretes" onPress={() => onNavigate('reminders')} />
                <Shortcut testID="morning-now" icon="wb_sunny" label={ocupado === 'morning' ? 'Enviando o resumo…' : 'Enviar o resumo do dia agora'} disabled={ocupado !== null} onPress={() => rodar('morning', async () => { try { await client.reminders.morningSend(); avisoOk('Resumo enviado por mensagem privada.'); } catch (e) { avisoErro(errText(e)); } })} />
              </View>
              {morningAviso ? <Text testID="morning-msg" style={[styles.hint, morningAviso.tipo === 'erro' ? styles.error : null]}>{morningAviso.texto}</Text> : null}
              <Text testID="overview-resumo-google" style={styles.hint}>{fraseDoResumoDoDia(google)}</Text>
            </Card>

            {updatedAt ? <Text style={styles.hint}>Atualizado às {new Date(updatedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} (a cada 30 s)</Text> : null}
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

function SectionTitle({ icon, title }: { icon: string; title: string }) {
  return (
    <View style={styles.sectionTitle}>
      <Icon name={icon} size={18} color={colors.muted} />
      <Text accessibilityRole="header" style={styles.cardTitle}>{title}</Text>
    </View>
  );
}

/** Cartão pequeno de saúde: cor do estado (verde só com leitura confirmada) e texto, nunca só a cor. */
function HealthCard({ icon, title, estado, text }: { icon: string; title: string; estado: Estado; text: string }) {
  const color = colors[corDoEstado(estado)];
  return (
    <View style={styles.healthCard} accessibilityLabel={`${title}: ${ESTADO_TEXTO[estado]}. ${text}`}>
      <View style={styles.rowBetween}>
        <View style={styles.sectionTitle}>
          <Icon name={icon} size={18} color={colors.muted} />
          <Text style={styles.healthTitle}>{title}</Text>
        </View>
        <View style={styles.sectionTitle}>
          <View style={[styles.dot, { backgroundColor: color }]} />
          <Text style={styles.healthState}>{ESTADO_TEXTO[estado]}</Text>
        </View>
      </View>
      <Text style={styles.healthText}>{text}</Text>
    </View>
  );
}

function Kpi({ value, label, testID }: { value: string; label: string; testID?: string }) {
  return (
    <Card style={styles.kpi}>
      <Text testID={testID} style={styles.kpiValue}>{value}</Text>
      <Text style={styles.kpiLabel}>{label}</Text>
    </Card>
  );
}

/** Cores da barra: roxo da Yui no normal; amarelo (apertado) e vermelho (crítico) só quando há motivo. */
const COR_DO_MEDIDOR = {
  yui: { barra: colors.accent, texto: colors.accentText },
  atencao: { barra: colors.warning, texto: colors.warning },
  critico: { barra: colors.danger, texto: colors.danger },
} as const;

/** A barra mostra o que está em uso (cheia = lotado); a cor é a da Yui, e só vira amarela ou vermelha quando falta espaço. */
function Meter({ label, medidor, level, testID }: { label: string; medidor: { usadoPercent: number | null; detalhe: string | null }; level: Level; testID?: string }) {
  const cor = COR_DO_MEDIDOR[corDoMedidor(level)];
  const usado = medidor.usadoPercent;
  return (
    <View style={{ gap: 6 }} testID={testID} accessibilityLabel={usado === null ? `${label}: sem leitura` : `${label}: ${usado}%. ${medidor.detalhe ?? ''}`}>
      <View style={styles.rowBetween}>
        <Text style={styles.meterLabel}>{label}</Text>
        <Text style={[styles.meterValue, { color: cor.texto }]}>{usado === null ? '—' : `${usado}% em uso`}</Text>
      </View>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${usado ?? 0}%`, backgroundColor: cor.barra }]} />
      </View>
      {medidor.detalhe ? <Text style={styles.hint}>{medidor.detalhe}</Text> : null}
    </View>
  );
}

function Shortcut({ icon, label, onPress, testID, disabled }: { icon: string; label: string; onPress: () => void; testID?: string; disabled?: boolean }) {
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled, busy: !!disabled }} disabled={disabled} onPress={onPress} style={[styles.shortcut, disabled ? { opacity: 0.6 } : null]}>
      <Icon name={icon} size={18} color={colors.accentText} />
      <Text style={styles.shortcutText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.md, width: '100%', maxWidth: 1100, alignSelf: 'center' },
  health: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  healthCard: { flexGrow: 1, flexBasis: 220, gap: spacing.xs, padding: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  healthTitle: { color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: '600' },
  healthState: { color: colors.muted, fontSize: 12, lineHeight: 16 },
  healthText: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  status: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  summary: { color: colors.text, fontSize: 16, lineHeight: 22, flexShrink: 1 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  kpi: { flexGrow: 1, flexBasis: 150, gap: spacing.xs, padding: spacing.lg },
  kpiValue: { color: colors.text, fontSize: 24, fontFamily: fonts.title, fontWeight: '700' },
  kpiLabel: { color: colors.muted, fontSize: 12 },
  card: { gap: spacing.md, padding: spacing.lg },
  cardTitle: { color: colors.text, fontSize: 16, lineHeight: 22, fontFamily: fonts.title, fontWeight: '700' },
  sectionTitle: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, flexWrap: 'wrap' },
  meterLabel: { color: colors.text, fontSize: 13 },
  meterValue: { fontSize: 13, fontWeight: '600' },
  chart: { flexDirection: 'row', alignItems: 'flex-end', gap: 4, height: 96 },
  barCol: { flex: 1, height: '100%', justifyContent: 'flex-end', backgroundColor: colors.surfaceAlt, borderRadius: 3, overflow: 'hidden' },
  bar: { width: '100%', backgroundColor: colors.accent, borderRadius: 3 },
  track: { height: 8, borderRadius: radius.pill, backgroundColor: colors.surfaceAlt, overflow: 'hidden' },
  fill: { height: 8, borderRadius: radius.pill },
  eventRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border },
  eventLabel: { color: colors.text, fontSize: 13, flex: 1 },
  eventTime: { color: colors.muted, fontSize: 12 },
  memRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  memBox: { flexGrow: 1, flexBasis: 150, backgroundColor: colors.surfaceAlt, borderRadius: radius.md, padding: spacing.md, gap: 2 },
  memTitle: { color: colors.muted, fontSize: 12 },
  memValue: { color: colors.text, fontSize: 18, fontFamily: fonts.title, fontWeight: '700' },
  shortcut: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44, paddingHorizontal: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceAlt },
  dot: { width: 8, height: 8, borderRadius: 4, marginHorizontal: 4 },
  shortcutText: { color: colors.text, fontSize: 13 },
  hint: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  error: { color: colors.danger },
});
