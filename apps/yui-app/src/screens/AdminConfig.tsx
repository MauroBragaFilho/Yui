import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ApiError, type ConfigItem, type ConfigOverview, type YuiClient } from '../api/client.ts';
import { confirmAction } from '../components/confirm.ts';
import { useAviso, useOcupado } from '../components/ocupado.ts';
import { buscarAjustes, campoDoAjuste, escolherGrupo, GRUPO_AVANCADO, gruposDaTela, LIMITE_DA_BUSCA, rotuloDoGrupo, secoesDoGrupo, textoDoPadrao, TEXTO_SEM_HISTORICO } from '../configLogic.ts';
import { perguntaDoAjuste } from '../guildLogic.ts';
import { rotuloDoValor } from '../valoresLogic.ts';
import { AvisoDeResultado, Badge, Button, Card, Chip, FieldLabel, Icon, SectionHeading, StateView, TextField } from '../components/ui.tsx';
import { colors, radius, spacing } from '../theme.ts';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'Algo deu errado.');

/** Valor para mostrar: booleanos viram Ligado/Desligado. */
// Fase 1 do painel: o valor interno de uma opção aparece em português (rotuloDoValor); o que se grava continua o valor interno.
const mostra = (item: ConfigItem, v: unknown) => (item.tipo === 'bool' ? (String(v) === 'true' ? 'Ligado' : String(v) === 'false' ? 'Desligado' : String(v)) : v === '' || v === undefined ? '(vazio)' : item.tipo === 'enum' ? rotuloDoValor(item.chave, String(v)) : String(v));

/** O que aconteceu depois de gravar. `botConectado: false` só vem com o cérebro separado e o bot fora. */
const quandoVale = (r: { reinicio: boolean; botConectado?: boolean }) =>
  r.reinicio ? 'Vale depois de reiniciar a Yui.' : r.botConectado === false ? 'Já vale no cérebro; no bot, quando ele reconectar.' : r.botConectado ? 'Já vale no cérebro; o bot foi avisado para aplicar.' : 'Já está valendo.';

/** "Pede reinício" já aparece como selo: só na exibição, tira a repetição do fim da descrição. */
const semReinicio = (texto: string) => texto.replace(/[\s.;,(\-–—]*\(?\s*pede\s+rein[ií]cio\s*\)?\s*\.?\s*$/i, '').trim();

const ORIGEM: Record<ConfigItem['origem'], { label: string; color: string }> = {
  painel: { label: 'Definido no painel', color: colors.success },
  env: { label: 'Vem do .env', color: colors.accentText },
  padrao: { label: 'Padrão', color: colors.muted },
};

/** Um ajuste: mostra o valor em vigor (segredo nunca: só os 4 últimos caracteres) e deixa trocar ou voltar ao .env. */
function ConfigCard({ item, editable, client, reload, mostrarChave = false }: { item: ConfigItem; editable: boolean; client: YuiClient; reload: () => Promise<void>; mostrarChave?: boolean }) {
  const [text, setText] = useState('');
  const { ocupado, rodar } = useOcupado();
  const { aviso, ok: avisoOk, erro: avisoErro, limpar } = useAviso();
  const busy = ocupado !== null;

  /** Valor que afrouxa privacidade ou segurança pede confirmação antes; os outros gravam direto. */
  function save(valor: string, chave = 'salvar') {
    const pergunta = perguntaDoAjuste(item, valor);
    if (pergunta) confirmAction('Tem certeza?', pergunta, () => gravar(valor, true, chave), 'Confirmar');
    else gravar(valor, false, chave);
  }

  // `chave` diz qual chip/botão está gravando (loading só nele; os outros do cartão ficam desabilitados).
  function gravar(valor: string, confirm: boolean, chave = 'salvar') {
    return rodar(chave, async () => {
      limpar();
      try {
        const r = await client.admin.configSet(item.chave, valor, confirm, item.versao);
        setText('');
        await reload();
        avisoOk(`Salvo. ${quandoVale(r)}`);
      } catch (e) {
        // 409: o ajuste mudou no meio (Discord ou outra aba). Recarrega para mostrar o valor atual; nada foi gravado.
        if (e instanceof ApiError && e.status === 409) await reload().catch(() => undefined);
        avisoErro(errText(e));
      }
    });
  }

  function removeNow() {
    return rodar('desfazer', async () => {
      limpar();
      try {
        const r = await client.admin.configRemove(item.chave, Boolean(item.confirmar), item.versao);
        await reload();
        avisoOk(`Removido do painel. ${quandoVale(r)}`);
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) await reload().catch(() => undefined);
        avisoErro(errText(e));
      }
    });
  }

  const origem = ORIGEM[item.origem];
  const atual = item.secreto
    ? item.definido ? (item.ultimos4 ? `Chave terminada em ${item.ultimos4}` : 'Chave definida no .env') : 'Sem chave'
    : item.definido ? `Valor atual: ${mostra(item, item.valor)}` : `Padrão: ${mostra(item, item.padrao)}`;
  // Booleano/opção com edição: o valor atual já está marcado nos botões, não repete a linha "Valor atual".
  const escolhaVisivel = editable && (item.tipo === 'bool' || item.tipo === 'enum') && item.definido;
  const estado = item.secreto && !item.definido ? { label: 'Não definida', color: colors.warning } : origem;
  const campo = campoDoAjuste(item);
  const campoTexto = campo.digitado;
  const padrao = textoDoPadrao(item, (v) => mostra(item, v));
  const voltar = editable && item.origem === 'painel' ? (
    <Button label="Restaurar o padrão" variant="ghost" compact onPress={() => confirmAction('Restaurar o padrão?', `"${item.rotulo}" volta ao valor do .env (ou ao padrão); o valor salvo no painel será apagado.${item.confirmar ? `\n\n${[item.descricao, item.detalhe].filter(Boolean).join('\n\n')}` : ''}`, removeNow, 'Restaurar')} loading={ocupado === 'desfazer'} disabled={busy} style={styles.smallBtn} testID={`config-remove-${item.chave}`} />
  ) : null;

  return (
    <Card style={styles.card}>
      <View style={styles.rowBetween}>
        <Text style={styles.cardTitle}>{item.rotulo}</Text>
        <View style={styles.badges}>
          {item.origem === 'painel' || estado.color === colors.warning ? <Badge label={estado.label} color={estado.color} /> : <Text style={styles.hint}>{estado.label}</Text>}
          {item.reinicio ? <Badge label="Pede reinício" color={colors.warning} /> : null}
          {item.secreto || item.tipo === 'segredo' ? <Badge label="Segredo" color={colors.muted} /> : null}
          {item.confirmar && item.confirmar.length > 0 ? <Badge label="Protegido: pede confirmação" color={colors.accentText} /> : null}
        </View>
      </View>
      {mostrarChave ? <Text selectable testID={`config-chave-${item.chave}`} style={styles.chave}>{item.chave}</Text> : null}
      <Text style={styles.hint}>{item.reinicio ? semReinicio(item.descricao) : item.descricao}</Text>
      {item.detalhe ? <Text testID={`config-detalhe-${item.chave}`} style={styles.detalhe}>{item.detalhe}</Text> : null}
      {escolhaVisivel ? null : (
        <View style={styles.valueBox}>
          <Icon name={item.secreto ? 'lock' : 'tune'} size={18} color={colors.muted} />
          <Text style={styles.value} testID={`config-atual-${item.chave}`}>{atual}</Text>
        </View>
      )}
      {padrao && item.definido ? <Text testID={`config-padrao-${item.chave}`} style={styles.hint}>{padrao}</Text> : null}
      {item.alteradoEm ? <Text style={styles.hint}>Última alteração: {new Date(item.alteradoEm).toLocaleString('pt-BR')}</Text> : null}

      {editable && item.tipo === 'bool' ? (
        <View style={styles.chips}>
          <Chip label="Ligado" on={item.valor === 'true'} repetir={false} loading={ocupado === 'true'} disabled={busy} onPress={() => save('true', 'true')} testID={`config-${item.chave}-on`} />
          <Chip label="Desligado" on={item.valor === 'false'} repetir={false} loading={ocupado === 'false'} disabled={busy} onPress={() => save('false', 'false')} testID={`config-${item.chave}-off`} />
          {voltar}
        </View>
      ) : null}
      {editable && item.tipo === 'enum' ? (
        <View style={styles.chips}>
          {(item.opcoes ?? []).map((o) => <Chip key={o} label={rotuloDoValor(item.chave, o)} on={item.valor === o} repetir={false} loading={ocupado === o} disabled={busy} onPress={() => save(o, o)} testID={`config-${item.chave}-${o}`} />)}
          {voltar}
        </View>
      ) : null}
      {editable && campoTexto ? (
        <View style={{ gap: spacing.xs }}>
          <FieldLabel>{item.tipo === 'segredo' ? 'Nova chave (o valor nunca é mostrado)' : 'Novo valor'}</FieldLabel>
          <View style={styles.formRow}>
            <TextField
              testID={`config-input-${item.chave}`}
              accessibilityLabel={`${item.rotulo}: ${item.tipo === 'segredo' ? 'nova chave' : 'novo valor'}`}
              style={[styles.input, { flex: 1, minWidth: 180 }]}
              value={text}
              onChangeText={setText}
              placeholder={campo.exemplo}
              placeholderTextColor={colors.muted}
              secureTextEntry={item.tipo === 'segredo'}
              keyboardType={campo.teclado}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              onSubmitEditing={() => !busy && text.trim() && save(text.trim())}
            />
            <Button label="Salvar" onPress={() => save(text.trim())} loading={ocupado === 'salvar'} disabled={!text.trim() || busy} style={styles.smallBtn} testID={`config-save-${item.chave}`} />
            {voltar}
          </View>
        </View>
      ) : null}
      {!campoTexto && !(editable && (item.tipo === 'bool' || item.tipo === 'enum')) ? voltar : null}
      <AvisoDeResultado aviso={aviso} />
    </Card>
  );
}

/**
 * Configuração da Yui pelo painel (painel v2, etapa 5): três níveis (Do dia a dia, Avançado, Técnico), busca em todos, e a tela desenha SÓ o grupo
 * escolhido (antes eram os 137 cartões de uma vez, uma página de ~30 mil px que podia sumir ao rolar). Lista fechada; segredo só entra, nunca volta.
 * `grupoInicial`: quem abre por um atalho (a IA abre "Inteligência", a Voz abre "Voz").
 */
export function ConfigPainel({ client, grupoInicial, aoTrocarFiltro }: { client: YuiClient; grupoInicial?: string; aoTrocarFiltro?: () => void }) {
  const [data, setData] = useState<ConfigOverview | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [escolha, setEscolha] = useState<string | null>(null);
  const [busca, setBusca] = useState('');
  const [limiteDaBusca, setLimiteDaBusca] = useState(LIMITE_DA_BUSCA);
  const [sobre, setSobre] = useState(false);

  const reload = useCallback(async () => {
    try {
      setData(await client.admin.config());
      setError(null);
    } catch (e) {
      setError(errText(e));
    }
  }, [client]);

  useEffect(() => {
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (error && !data) return <StateView kind="error" testID="config-error" title="Não consegui abrir a configuração" message={error} onRetry={reload} />;
  if (!data) return <StateView kind="loading" title="Abrindo a configuração…" />;

  // Sem níveis (pedido do Braga, 12/12/2026): um grupo por vez com tudo junto, e "Opções avançadas" por último.
  const atual = escolha ?? escolherGrupo(data.itens, grupoInicial ?? null);
  const escolher = (grupo: string) => {
    setEscolha(escolherGrupo(data.itens, grupo));
    aoTrocarFiltro?.();
  };
  const grupos = gruposDaTela(data.itens);
  const termo = busca.trim();
  const achados = termo ? buscarAjustes(data.itens, termo, limiteDaBusca) : null;
  // Só o que está na tela entra na árvore: o grupo escolhido (nas avançadas, com o grupo de origem como subtítulo), ou os achados da busca.
  const secoes = achados ? [{ titulo: null, itens: achados.itens }] : secoesDoGrupo(data.itens, atual);
  const visiveis = secoes.flatMap((x) => x.itens);
  const mostrarChave = atual === GRUPO_AVANCADO || Boolean(achados);
  const editavel = data.edicaoLigada && data.problema !== 'cofre-ilegivel';
  return (
    <View style={styles.section}>
      <SectionHeading title="Configuração" hint="Ajustes e chaves da Yui, guardados no cofre do painel." />
      {data.problema === 'cofre-ilegivel' ? (
        <View style={styles.alertBox}>
          <Icon name="error" size={20} color={colors.danger} />
          <Text testID="config-cofre-ilegivel" style={[styles.error, { flex: 1 }]}>O cofre de configuração existe mas não abriu (arquivo quebrado ou protegido por outra conta). Nada será alterado até você conferir o arquivo secrets/painel-config.json e a cópia .bak.</Text>
        </View>
      ) : null}
      {data.edicaoLigada && !data.protegido ? (
        <Text testID="config-sem-protecao" style={styles.warn}>O arquivo das chaves ainda não é criptografado (YUI_PAINEL_CONFIG_DPAPI=true liga a proteção no Windows).</Text>
      ) : null}
      {data.edicaoLigada ? (
        <Button testID="config-sobre" label={sobre ? 'Ocultar explicação' : 'Como isso funciona'} variant="ghost" compact onPress={() => setSobre(!sobre)} />
      ) : null}
      {data.edicaoLigada && !sobre ? null : data.edicaoLigada ? (
        <Card style={styles.intro}>
          <View style={{ gap: spacing.sm }}>
            {[
              'O que você salvar aqui fica só neste computador (pasta secrets/, fora do Git) e vale por cima do .env. Uma chave nunca volta do servidor: só os 4 últimos caracteres aparecem.',
              'O token do Discord, a senha do painel e as regras de segurança continuam só no .env.',
              'Itens sem o selo "Pede reinício" valem na hora (com o bot desconectado, nele valem quando reconectar; se ele não conseguir ler o ajuste, o log dele avisa). Os marcados só valem depois de reiniciar a Yui.',
              'Os ajustes com o selo "Protegido" pedem a sua confirmação antes de mudar para um valor que afrouxa a privacidade ou a segurança.',
              TEXTO_SEM_HISTORICO,
              ...(data.protegido ? ['O arquivo é gravado protegido (DPAPI do Windows).'] : []),
            ].map((t) => (
              <View key={t} style={styles.bulletRow}>
                <Text style={styles.bullet}>•</Text>
                <Text style={styles.introText}>{t}</Text>
              </View>
            ))}
          </View>
        </Card>
      ) : (
        <Card style={styles.intro}>
          <Text style={styles.hint}>A edição pelo painel está desligada (YUI_PAINEL_CONFIG_EDIT=false no .env). Só dá para consultar.</Text>
        </Card>
      )}
      {data.itens.length === 0 ? <StateView kind="empty" title="Nenhum ajuste disponível" message="Este servidor não listou ajustes para o painel." /> : null}
      {data.itens.length > 0 ? (
        <>
          <TextField testID="config-busca" accessibilityLabel="Buscar ajuste" style={styles.input} value={busca} onChangeText={(t) => { setBusca(t); setLimiteDaBusca(LIMITE_DA_BUSCA); }} placeholder="Buscar ajuste (nome, descrição ou a chave YUI_...)" placeholderTextColor={colors.muted} autoCapitalize="none" autoCorrect={false} />
          {termo ? null : (
            <>
              <View style={styles.chips}>
                {grupos.map((g) => <Chip key={g.grupo} testID={`config-grupo-${g.grupo}`} label={`${rotuloDoGrupo(g.grupo)} (${g.total})`} on={atual === g.grupo} onPress={() => escolher(g.grupo)} />)}
              </View>
              {atual === GRUPO_AVANCADO ? <Text testID="config-avancadas-ajuda" style={styles.ajudaDoGrupo}>Modelos, vozes, prazos, limites, intervalos e recursos internos. Mexa só se souber o que faz.</Text> : null}
            </>
          )}
        </>
      ) : null}
      {achados ? <Text testID="config-busca-resumo" style={styles.hint}>{achados.total === 0 ? 'Nenhum ajuste com esse texto.' : `${achados.total} ${achados.total === 1 ? 'ajuste encontrado' : 'ajustes encontrados'} em todos os grupos.`}</Text> : null}
      {data.itens.length > 0 && visiveis.length === 0 && !achados ? <StateView kind="empty" title="Nenhum ajuste neste grupo" /> : null}
      {secoes.map((secao) => (
        <React.Fragment key={secao.titulo ?? 'grupo'}>
          {secao.titulo ? <Text testID={`config-secao-${secao.titulo}`} style={styles.subtitulo}>{rotuloDoGrupo(secao.titulo)}</Text> : null}
          {secao.itens.map((i) => (
            <ConfigCard key={i.chave} item={i} editable={editavel} client={client} reload={reload} mostrarChave={mostrarChave} />
          ))}
        </React.Fragment>
      ))}
      {achados && achados.restantes > 0 ? (
        <Button testID="config-busca-mais" label={`Mostrar mais ${Math.min(achados.restantes, LIMITE_DA_BUSCA)} (faltam ${achados.restantes})`} variant="ghost" onPress={() => setLimiteDaBusca((l) => l + LIMITE_DA_BUSCA)} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.md },
  hidden: { display: 'none' },
  chave: { color: colors.muted, fontSize: 12, lineHeight: 17, fontFamily: 'monospace' },
  ajudaDoGrupo: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  subtitulo: { color: colors.muted, fontSize: 13, fontWeight: '600', marginTop: spacing.sm },
  warn: { color: colors.warning, fontSize: 13, lineHeight: 18 },
  card: { gap: spacing.sm },
  intro: { backgroundColor: colors.surfaceAlt },
  valueBox: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, backgroundColor: colors.surfaceAlt, borderRadius: radius.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  alertBox: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, padding: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.danger, backgroundColor: colors.dangerBg },
  cardTitle: { color: colors.text, fontSize: 16, lineHeight: 20, fontWeight: '600', flexShrink: 1 },
  value: { color: colors.text, fontSize: 14, flexShrink: 1 },
  hint: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  detalhe: { color: colors.muted, fontSize: 12, lineHeight: 17 },
  error: { color: colors.danger, fontSize: 13 },
  ok: { color: colors.success, fontSize: 13 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm },
  formRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, alignItems: 'center' },
  smallBtn: { minHeight: 44, paddingHorizontal: spacing.md },
  bulletRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  bullet: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  introText: { flex: 1, minWidth: 0, color: colors.text, fontSize: 13, lineHeight: 19 },
  input: {
    backgroundColor: colors.inputBg,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.sm,
    color: colors.text,
    paddingHorizontal: spacing.md,
    minHeight: 44,
    paddingVertical: spacing.sm,
    fontSize: 14,
  },
});
