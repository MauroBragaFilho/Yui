import React, { useCallback, useEffect, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ApiError, type Me, type ResumoDaYui, type YuiClient } from '../api/client.ts';
import { AvisoDeResultado, Badge, Button, Card, Icon, PageHeader, SectionHeading, StateView, type TabKey } from '../components/ui.tsx';
import { chartBars, estadoDoNivel, estadoDosAlertas, rotuloDosAlertas, formatUptime, groupEvents, corDoMedidor, medidorDeUso, nivelDoServidor, nomeDaUnidade, piorNivel, relativeTime, textoDosLimites, resumoDaVoz, resumoDasRespostas, RESPOSTAS_PARA_GRAFICO, type Level } from '../overviewLogic.ts';
import { alertasDaCentral, estadoDaCentral, estadoDoBot, iaOperacional, leituraParcial, nivelDoComputador, numerosDoDia, pendenciasDoDono, resumoDosLembretes, ROTULO_DA_PRESENCA, type EstadoDaPresenca } from '../centralLogic.ts';
import { cartaoDaLive, fraseDoResumoDoDia, type TomDaConta } from '../contasLogic.ts';
import { corDoEstado, estadoDeLeitura, TEXTO_SEM_LEITURA, type Estado } from '../estadoLogic.ts';
import { useAviso, useOcupado } from '../components/ocupado.ts';
import type { Rota } from '../nav.ts';
import { colors, fonts, radius, spacing, type } from '../theme.ts';

type Props = {
  client: YuiClient;
  me: Me;
  /** Atalhos antigos por aba (TabKey). */
  onNavigate: (tab: TabKey) => void;
  /** Abre a tela exata (o "Abrir" de cada alerta e de cada pendência). */
  onIr?: (rota: Rota) => void;
};

const REFRESH_MS = 30_000;
const LEVEL_COLOR: Record<Level, string> = { ok: colors.success, warn: colors.warning, danger: colors.danger, unknown: colors.muted };
const ESTADO_TEXTO: Record<Estado, string> = { ok: 'Normal', aviso: 'Atenção', problema: 'Problema', 'sem-leitura': TEXTO_SEM_LEITURA, neutro: 'Neutro' };
const LEVEL_TEXT: Record<Level, string> = { ok: 'Folgado', warn: 'Apertado', danger: 'Crítico', unknown: 'Sem leitura' };
const TOM_COR: Record<TomDaConta, string> = { ok: colors.success, atencao: colors.warning, critico: colors.danger, neutro: colors.muted };
/** A cor do anel da presença: roxo da Yui no normal; amarelo quando espera por você; cinza sem leitura. Sem animação contínua. */
const COR_DA_PRESENCA: Record<EstadoDaPresenca, string> = { aguardando: colors.accent, pensando: colors.accentText, executando: colors.success, autorizacao: colors.warning, 'sem-leitura': colors.muted };

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'Não consegui carregar a Central.');

/**
 * Central (só o dono): como a Yui está, o que precisa de você, alertas, atividade recente e números do dia; no detalhe, a saúde do computador e o
 * diagnóstico. Uma única leitura leve do servidor (GET /v1/painel/resumo, sem IA) a cada 30 s. O que ela não mede não aparece com número inventado.
 */
export function OverviewScreen({ client, onNavigate, onIr }: Props) {
  const [resumo, setResumo] = useState<ResumoDaYui | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [detalhes, setDetalhes] = useState(false);
  const { ocupado, rodar } = useOcupado();
  const { aviso: morningAviso, ok: avisoOk, erro: avisoErro } = useAviso();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setResumo(await client.painel.resumo());
      setError(null);
      setUpdatedAt(Date.now());
    } catch (e) {
      setError(errText(e)); // o resumo anterior (se houver) fica na tela: a recarga não faz a página piscar
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  const ir = (r: Rota) => { if (onIr) onIr(r); };
  const data = resumo?.overview ?? null;
  const host = data?.host;
  const ramLevel = nivelDoServidor(host?.alerta?.nivelRam);
  const diskLevel = nivelDoServidor(host?.alerta?.nivelDisco);
  const worst: Level = piorNivel(ramLevel, diskLevel);
  const unidade = nomeDaUnidade(host?.volume);
  const bars = chartBars(data?.interactions?.series);
  const alerts = resumo ? alertasDaCentral(resumo) : [];
  const pendencias = resumo ? pendenciasDoDono(resumo) : [];
  const cartaoLive = cartaoDaLive(resumo?.live ?? null);
  const vozResumo = resumoDaVoz(resumo?.radio?.sessoes ?? null);
  const totalRespostas = bars.reduce((sum, b) => sum + b.count, 0);
  const aiOk = resumo ? iaOperacional(resumo) : null;
  const providersUp = resumo?.ia ? resumo.ia.ativos : null;
  const estado = resumo ? estadoDaCentral(resumo) : null;
  const parcial = resumo ? leituraParcial(resumo) : null;
  const numeros = resumo ? numerosDoDia(resumo, formatUptime) : [];

  return (
    <View style={styles.root}>
      <PageHeader
        title="Central"
        subtitle="Estado da Yui"
        right={<Button testID="overview-refresh" label="Atualizar" variant="ghost" onPress={load} loading={loading && resumo !== null} />}
      />
      <ScrollView style={styles.root} contentContainerStyle={styles.content}>
        {error ? <StateView kind="error" testID="overview-error" title="Não consegui carregar o painel" message={error} onRetry={load} /> : null}
        {!resumo && !error ? <StateView kind="loading" title="Carregando o estado da Yui…" /> : null}

        {resumo && data && estado ? (
          <>
            <Card style={styles.card}>
              <View style={styles.presenca}>
                <PresencaDaYui estado={estado.presenca} />
                <View style={{ flexShrink: 1, gap: 2 }}>
                  <Text testID="presenca-estado" style={styles.presencaEstado}>{ROTULO_DA_PRESENCA[estado.presenca]}</Text>
                  <Text testID="presenca-voz" style={styles.presencaVoz}>{estado.voz}</Text>
                </View>
              </View>
              <View style={styles.status}>
                <View style={[styles.dot, { backgroundColor: colors[corDoEstado(estado.estado)] }]} />
                <Text testID="overview-summary" style={styles.summary}>{estado.frase}</Text>
              </View>
              {parcial ? <Text testID="overview-parcial" style={styles.hint}>{parcial}</Text> : null}
              <View style={styles.health}>
                <HealthCard icon="psychology" title="Cérebro" estado="ok" text={`Tempo de atividade: ${formatUptime(data.uptimeSeconds)}`} />
                <HealthCard
                  icon="forum"
                  title="Bot do Discord"
                  estado={estadoDoBot(resumo)}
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
            </Card>

            {pendencias.length > 0 ? (
              <Card style={styles.card}>
                <View style={styles.rowBetween}>
                  <SectionTitle icon="notifications" title="Precisa de você" />
                  <Badge label={`${pendencias.length}`} color={colors.warning} />
                </View>
                {pendencias.map((p) => (
                  <View key={p.id} style={styles.eventRow} testID="overview-pendencia">
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={styles.eventLabel}>{p.titulo}</Text>
                      <Text style={styles.hint}>{p.voz}</Text>
                    </View>
                    <Button testID={`pendencia-abrir-${p.id}`} label="Abrir" variant="ghost" compact onPress={() => ir(p.destino)} />
                  </View>
                ))}
              </Card>
            ) : null}

            {alerts.length > 0 ? (
              <Card style={styles.card}>
                <View style={styles.rowBetween}>
                  <SectionTitle icon="warning" title="Alertas" />
                  <Badge label={rotuloDosAlertas(alerts)} color={colors[corDoEstado(estadoDosAlertas(alerts))]} />
                </View>
                {alerts.map((a, i) => (
                  <View key={i} style={styles.eventRow} testID="overview-alert">
                    <Icon name={a.level === 'danger' ? 'error' : 'warning'} size={20} color={a.level === 'danger' ? colors.danger : colors.warning} />
                    <Text style={[styles.eventLabel, { flexShrink: 1 }]}>{a.text}</Text>
                    <Button label="Resolver" variant="ghost" compact onPress={() => ir(a.destino)} />
                  </View>
                ))}
                <View style={styles.badges}>
                  <Shortcut testID="alerts-go-status" icon="monitor_heart" label="Ver o diagnóstico" onPress={() => onNavigate('status')} />
                </View>
              </Card>
            ) : null}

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

            <SectionHeading title="Números do dia" />
            <View style={styles.grid}>
              {numeros.map((n) => <Kpi key={n.id} testID={n.id} value={n.valor} label={n.rotulo} />)}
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
                <Text style={styles.hint}>Só números: o texto do chat e quem escreveu nunca saem do servidor. Para sair: "sai da live" na sua DM ou nas Conversas, ou o botão em Administração, Yui na live.</Text>
              </Card>
            ) : null}

            <Card style={styles.card}>
              <View style={styles.rowBetween}>
                <SectionTitle icon="alarm" title="Lembretes" />
                <Badge label={resumoDosLembretes(resumo.lembretes)} color={resumo.lembretes && resumo.lembretes.atrasados > 0 ? colors.warning : colors.accentText} />
              </View>
              {resumo.lembretes === null ? <Text style={styles.hint}>Sem leitura dos lembretes agora.</Text> : (
                <>
                  {resumo.lembretes.proximos.map((r) => (
                    <View key={r.id} style={styles.eventRow} testID="overview-reminder">
                      <Icon name="alarm" size={20} color={colors.accentText} />
                      <Text style={styles.eventLabel} numberOfLines={1}>{r.text}</Text>
                      <Text style={styles.eventTime}>{new Date(r.at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</Text>
                    </View>
                  ))}
                  {resumo.lembretes.total === 0 ? <Text style={styles.hint}>Nada marcado. Diga à Yui: “me lembra amanhã às 9h de pagar a conta”.</Text> : null}
                </>
              )}
              <View style={styles.badges}>
                <Shortcut testID="go-reminders" icon="alarm" label="Abrir lembretes" onPress={() => onNavigate('reminders')} />
                <Shortcut testID="morning-now" icon="wb_sunny" label={ocupado === 'morning' ? 'Enviando o resumo…' : 'Enviar o resumo do dia agora'} disabled={ocupado !== null} onPress={() => rodar('morning', async () => { try { await client.reminders.morningSend(); avisoOk('Resumo enviado por mensagem privada.'); } catch (e) { avisoErro(errText(e)); } })} />
              </View>
              <AvisoDeResultado testID="morning-msg" aviso={morningAviso} />
              <Text testID="overview-resumo-google" style={styles.hint}>{fraseDoResumoDoDia(resumo.google)}</Text>
            </Card>

            <Button testID="btn-central-detalhes" label={detalhes ? 'Esconder os detalhes' : 'Ver os detalhes (computador, memória e diagnóstico)'} icon={detalhes ? 'expand_less' : 'expand_more'} variant="ghost" onPress={() => setDetalhes((v) => !v)} />

            {detalhes ? (
              <>
                <Card style={styles.card}>
                  <View style={styles.rowBetween}>
                    <SectionTitle icon="monitor_heart" title="Saúde do computador" />
                    <Badge label={LEVEL_TEXT[nivelDoComputador(resumo)]} color={LEVEL_COLOR[worst]} />
                  </View>
                  <Meter testID="meter-ram" label="RAM em uso" medidor={medidorDeUso(host?.ramFreeMB, host?.ramTotalMB, 'MB')} level={ramLevel} />
                  <Meter testID="meter-disk" label={unidade ? `Disco dos dados da Yui (${unidade}) em uso` : 'Disco dos dados da Yui em uso'} medidor={medidorDeUso(host?.diskFreeGB, host?.diskTotalGB, 'GB')} level={diskLevel} />
                  {!host ? <Text style={styles.hint}>Este servidor ainda não informa a saúde do computador (atualize a Yui).</Text> : <Text testID="overview-limites" style={styles.hint}>{textoDosLimites(host.alerta)}</Text>}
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
                  <Text style={styles.hint}>As regras de retenção valem no servidor, não só nesta tela. {data.flags?.memoryEnabled === false ? 'A memória está desligada neste momento.' : ''}</Text>
                </Card>

                <View style={styles.badges}>
                  <Shortcut testID="go-diagnostico" icon="monitor_heart" label="Abrir o diagnóstico completo" onPress={() => onNavigate('status')} />
                </View>
              </>
            ) : null}

            {updatedAt ? <Text style={styles.hint}>Atualizado às {new Date(updatedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} (a cada 30 s)</Text> : null}
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

/**
 * A presença da Yui: o avatar num círculo roxo com um anel da cor do estado e um marcador. Muda de estado, mas não tem animação
 * contínua (nada pulsando): a informação está no texto ao lado e no `accessibilityLabel`.
 */
function PresencaDaYui({ estado }: { estado: EstadoDaPresenca }) {
  const cor = COR_DA_PRESENCA[estado];
  return (
    <View testID="presenca-circulo" accessibilityRole="image" accessibilityLabel={`Yui: ${ROTULO_DA_PRESENCA[estado]}`} style={[styles.circulo, { borderColor: cor }]}>
      <Image source={require('../../assets/yui-avatar.webp')} style={styles.circuloImagem} accessibilityLabel="" />
      <View style={[styles.circuloMarca, { backgroundColor: cor }]} />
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
  presenca: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  presencaEstado: { ...type.section, color: colors.text, fontFamily: fonts.title },
  presencaVoz: { ...type.body, color: colors.muted },
  circulo: { width: 64, height: 64, borderRadius: 32, borderWidth: 3, backgroundColor: colors.accentLight, alignItems: 'center', justifyContent: 'center' },
  circuloImagem: { width: 52, height: 52, borderRadius: 26 },
  circuloMarca: { position: 'absolute', right: -2, bottom: -2, width: 16, height: 16, borderRadius: 8, borderWidth: 2, borderColor: colors.surface },
  status: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  summary: { color: colors.text, fontSize: 16, lineHeight: 22, flexShrink: 1 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  kpi: { flexGrow: 1, flexBasis: 150, gap: spacing.xs, padding: spacing.lg },
  kpiValue: { color: colors.text, fontSize: 22, fontFamily: fonts.title, fontWeight: '700' },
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
  memValue: { color: colors.text, fontSize: 16, fontFamily: fonts.title, fontWeight: '700' },
  shortcut: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44, paddingHorizontal: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceAlt },
  dot: { width: 8, height: 8, borderRadius: 4, marginHorizontal: 4 },
  shortcutText: { color: colors.text, fontSize: 13 },
  hint: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  error: { color: colors.danger },
});
