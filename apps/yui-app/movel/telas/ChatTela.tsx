// Chat (aba principal): lista das conversas do servidor (as do Desktop também), abrir, continuar, nova conversa e apagar.
// O servidor guarda o texto inteiro de cada conversa; o celular só manda a fala nova com X-Yui-Conversa (sem ferramentas do app).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, FlatList, Keyboard, Linking, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, radius, spacing, type } from '../../src/theme.ts';
import type { ConversaResumo } from '../api/conversasCliente.ts';
import {
  AVISO_PARTE_ANTIGA, aoEnviar, aoFalhar, aoResponder, chatDaConversa, chatVazio, MAX_FALA, montarLista, novoIdDeConversa, semConversa, semFalhas, validarFala,
  type BolhaDoChat, type EstadoDoChat, type ItemDaLista,
} from '../chatLogic.ts';
import { avisoDeFalhaAoAbrir, pareceRota, type AcaoDaYui } from '../acoesLogic.ts';
import { textoDaConfirmacao } from '../centralLogic.ts';
import { textoDoErro } from '../erroLogic.ts';
import { lerPosicao } from '../localizacao.ts';
import { CHAVE_ABRIR_SOZINHA, CHAVE_USAR_LOCALIZACAO, lerOpcao } from '../preferencias.ts';
import { conexao, conversasDe, aleatorioSeguro } from '../servicos.ts';
import { TextoMarkdown } from '../TextoMarkdown.tsx';
import { tirarMarcas } from '../markdownLogic.ts';
import { Botao, BotaoIcone, Cabecalho, Carregando, confirmar, Falha, Pensando, TelaComTeclado, TOQUE, Vazio } from '../ui.tsx';
import { useAtualizarAVista, useLeituras } from '../useAtualizacao.ts';

export function ChatTela({ ativa = true }: { ativa?: boolean }) {
  const [aberta, setAberta] = useState<EstadoDoChat | null>(null);
  // O "voltar" do Android com uma conversa aberta (e o Chat na tela) volta para a lista, em vez de fechar o app.
  useEffect(() => {
    if (!ativa || !aberta) return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { setAberta(null); return true; });
    return () => sub.remove();
  }, [ativa, aberta]);
  return aberta ? <Conversa inicial={aberta} ativa={ativa} onVoltar={() => setAberta(null)} /> : <Lista ativa={ativa} onAbrir={setAberta} />;
}

// ───────────────────────── lista ─────────────────────────

function Lista({ ativa, onAbrir }: { ativa: boolean; onAbrir: (c: EstadoDoChat) => void }) {
  const [conversas, setConversas] = useState<ConversaResumo[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [atualizando, setAtualizando] = useState(false);
  const [abrindo, setAbrindo] = useState<string | null>(null);

  const leituras = useLeituras();

  // `quieta`: a tela se atualizou sozinha. Se falhar, a lista que já está na tela continua, sem aviso (abrir uma conversa avisa).
  const carregar = useCallback(async (quieta = false) => {
    const n = leituras.comecar(quieta);
    if (n === null) return;
    if (!quieta) setErro(null);
    const r = await conexao.chamar((acesso, base) => conversasDe(base).listar(acesso));
    if (!leituras.vale(n)) return;
    leituras.terminar(n);
    if (r.ok) { setErro(null); setConversas(r.dados); } else if (!quieta) setErro(textoDoErro(r.erro));
  }, [leituras]);

  useEffect(() => { void carregar(); }, [carregar]);
  useAtualizarAVista(ativa, () => void carregar(true)); // as conversas do computador aparecem ao voltar para cá

  const atualizar = async () => { setAtualizando(true); await carregar(); setAtualizando(false); };

  const abrir = async (id: string) => {
    setAbrindo(id);
    const r = await conexao.chamar((acesso, base) => conversasDe(base).abrir(acesso, id));
    setAbrindo(null);
    if (r.ok) onAbrir(chatDaConversa(r.dados));
    else {
      setErro(textoDoErro(r.erro));
      if (r.erro.codigo === 'conversa-nao-encontrada') { const reler = leituras.invalidar(); setConversas((atuais) => (atuais ? semConversa(atuais, id) : atuais)); if (reler) void carregar(true); }
    }
  };

  const apagar = (item: ItemDaLista) => confirmar(textoDaConfirmacao('apagar-conversa'), 'Apagar', async () => {
    const r = await conexao.chamar((acesso, base) => conversasDe(base).apagar(acesso, item.id));
    if (r.ok || r.erro.codigo === 'conversa-nao-encontrada') {
      const reler = leituras.invalidar();
      setConversas((atuais) => (atuais ? semConversa(atuais, item.id) : atuais));
      if (reler) void carregar();
    } else setErro(textoDoErro(r.erro));
  });

  const novaConversa = () => onAbrir(chatVazio(novoIdDeConversa(aleatorioSeguro)));
  const itens = conversas ? montarLista(conversas) : [];

  return (
    <View style={estilos.tela}>
      <Cabecalho titulo="Chat" direita={<BotaoIcone icone="mais" rotulo="Nova conversa" onPress={novaConversa} cor={colors.accentText} />} />
      {erro ? <Falha texto={erro} onTentar={() => void carregar()} /> : null}
      {conversas === null && !erro ? <Carregando texto="Buscando suas conversas…" /> : null}
      {conversas ? (
        <FlatList
          data={itens}
          keyExtractor={(i) => i.id}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={atualizando} onRefresh={atualizar} tintColor={colors.accentText} />}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm, flexGrow: 1 }}
          ListEmptyComponent={<Vazio texto="Nenhuma conversa ainda. Toque em + para começar." />}
          renderItem={({ item }) => (
            <View style={estilos.itemLinha}>
              <Pressable
                onPress={() => void abrir(item.id)}
                accessibilityRole="button"
                accessibilityLabel={item.rotuloAcessivel}
                accessibilityHint="Abre a conversa"
                style={({ pressed }) => [estilos.item, { opacity: pressed || abrindo === item.id ? 0.7 : 1 }]}
              >
                <Text style={[type.body, { color: colors.text, fontWeight: '600' }]} numberOfLines={2}>{item.titulo}</Text>
                <View style={estilos.metaLinha}>
                  <Text style={[type.caption, item.doDesktop ? estilos.selo : estilos.seloCelular]}>{item.origemRotulo}</Text>
                  <Text style={[type.caption, { color: colors.muted }]}>{item.mensagensTexto}{item.quando ? ` · ${item.quando}` : ''}</Text>
                  {item.compactada ? <Text style={[type.caption, { color: colors.muted }]}>· resumida</Text> : null}
                </View>
              </Pressable>
              <BotaoIcone icone="apagar" rotulo={`Apagar a conversa ${item.titulo}`} onPress={() => apagar(item)} cor={colors.muted} />
            </View>
          )}
        />
      ) : null}
    </View>
  );
}

// ───────────────────────── conversa aberta ─────────────────────────

function Conversa({ inicial, ativa, onVoltar }: { inicial: EstadoDoChat; ativa: boolean; onVoltar: () => void }) {
  const [chat, setChat] = useState<EstadoDoChat>(inicial);
  const [texto, setTexto] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const lista = useRef<FlatList<BolhaDoChat>>(null);
  const montada = useRef(true);
  // null até ler: a dica "Toque para abrir" só aparece depois de saber a opção. Relê ao voltar para a aba (a opção muda na Conta).
  const [abreSozinha, setAbreSozinha] = useState<boolean | null>(null);
  useEffect(() => { if (ativa) void lerOpcao(CHAVE_ABRIR_SOZINHA).then(setAbreSozinha); }, [ativa]);
  useEffect(() => () => { montada.current = false; }, []);

  const rolarAoFim = () => setTimeout(() => lista.current?.scrollToEnd({ animated: true }), 50);
  // Com o teclado aberto a conversa encolhe: rola para a última mensagem continuar à vista.
  useEffect(() => {
    if (!ativa) return undefined;
    const sub = Keyboard.addListener('keyboardDidShow', rolarAoFim);
    return () => sub.remove();
  }, [ativa]);

  const enviarTexto = async (fala: string, base: EstadoDoChat) => {
    setErro(null);
    setChat(aoEnviar(base, fala));
    rolarAoFim();
    // A posição só é lida quando a fala parece pedido de rota e o dono deixou; vai neste pedido e não é guardada.
    const posicao = pareceRota(fala) && (await lerOpcao(CHAVE_USAR_LOCALIZACAO)) ? await lerPosicao() : null;
    const r = await conexao.chamar((acesso, url) => conversasDe(url).enviar(acesso, base.id, fala, { posicao }));
    if (r.ok) {
      const { texto: resposta, acao } = r.dados;
      setChat((c) => aoResponder(c, resposta, Date.now(), acao));
      // Abre sozinha só se a opção estiver ligada, o app estiver na frente e esta conversa ainda estiver na tela.
      // A opção é lida antes e o primeiro plano é conferido por último, logo antes de abrir (a leitura é assíncrona).
      const sozinha = acao ? await lerOpcao(CHAVE_ABRIR_SOZINHA) : false;
      if (acao && sozinha && montada.current && AppState.currentState === 'active') void abrirAcao(acao, setErro);
    } else { setChat((c) => aoFalhar(c)); setErro(textoDoErro(r.erro)); }
    rolarAoFim();
  };

  const enviar = () => {
    if (chat.pensando) return;
    const v = validarFala(texto);
    if (!v.ok) { setErro(v.motivo); return; }
    setTexto('');
    void enviarTexto(v.texto, chat);
  };

  const tentarDeNovo = (b: BolhaDoChat) => void enviarTexto(b.texto, semFalhas(chat));

  const apagar = () => confirmar(textoDaConfirmacao('apagar-conversa'), 'Apagar', async () => {
    const r = await conexao.chamar((acesso, base) => conversasDe(base).apagar(acesso, chat.id));
    if (r.ok || r.erro.codigo === 'conversa-nao-encontrada') onVoltar();
    else setErro(textoDoErro(r.erro));
  });

  return (
    <TelaComTeclado style={estilos.tela}>
      <Cabecalho
        titulo={chat.titulo}
        esquerda={<BotaoIcone icone="voltar" rotulo="Voltar para as conversas" onPress={onVoltar} />}
        direita={chat.bolhas.length ? <BotaoIcone icone="apagar" rotulo="Apagar esta conversa" onPress={apagar} cor={colors.muted} /> : undefined}
      />
      <FlatList
        ref={lista}
        data={chat.bolhas}
        keyExtractor={(b) => b.chave}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm, flexGrow: 1 }}
        onContentSizeChange={rolarAoFim}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={chat.resumo ? <AvisoResumo resumo={chat.resumo} /> : null}
        ListEmptyComponent={<Vazio texto="Diga alguma coisa para a Yui." />}
        renderItem={({ item }) => <Bolha b={item} abreSozinha={abreSozinha} onTentar={() => tentarDeNovo(item)} onAbrir={(a) => void abrirAcao(a, setErro)} />}
        ListFooterComponent={chat.pensando ? <Pensando /> : null}
      />
      {erro ? <Text style={[type.hint, { color: colors.danger, paddingHorizontal: spacing.lg }]} accessibilityRole="alert">{erro}</Text> : null}
      <View style={estilos.compositor}>
        <TextInput
          value={texto}
          onChangeText={(t) => { setTexto(t); if (erro) setErro(null); }}
          placeholder="Mensagem para a Yui"
          placeholderTextColor={colors.muted}
          accessibilityLabel="Mensagem para a Yui"
          multiline
          maxLength={MAX_FALA}
          style={estilos.campo}
        />
        <BotaoIcone icone="enviar" rotulo="Enviar mensagem" onPress={enviar} desabilitado={chat.pensando || !texto.trim()} cor={colors.accentText} />
      </View>
    </TelaComTeclado>
  );
}

function AvisoResumo({ resumo }: { resumo: string }) {
  const [aberto, setAberto] = useState(false);
  return (
    <Pressable
      onPress={() => setAberto((v) => !v)}
      accessibilityRole="button"
      accessibilityLabel={`${AVISO_PARTE_ANTIGA}. ${aberto ? 'Esconder' : 'Mostrar'} o resumo`}
      style={estilos.aviso}
    >
      <Text style={[type.label, { color: colors.accentText }]}>{AVISO_PARTE_ANTIGA}</Text>
      <Text style={[type.hint, { color: colors.muted }]} numberOfLines={aberto ? undefined : 2}>{resumo}</Text>
      <Text style={[type.caption, { color: colors.accentText }]}>{aberto ? 'Esconder' : 'Ver resumo'}</Text>
    </Pressable>
  );
}

/** Abre o YouTube Music ou o Waze pela URL já validada. Se o Android não achar o app, avisa na conversa. */
async function abrirAcao(acao: AcaoDaYui, avisar: (texto: string) => void): Promise<void> {
  try {
    await Linking.openURL(acao.url);
  } catch {
    avisar(avisoDeFalhaAoAbrir(acao.app));
  }
}

function Bolha({ b, abreSozinha, onTentar, onAbrir }: { b: BolhaDoChat; abreSozinha: boolean | null; onTentar: () => void; onAbrir: (a: AcaoDaYui) => void }) {
  const minha = b.role === 'user';
  return (
    <View style={{ alignItems: minha ? 'flex-end' : 'flex-start', gap: spacing.xs }}>
      <View
        style={[estilos.bolha, minha ? estilos.bolhaMinha : estilos.bolhaYui, b.situacao === 'falhou' && { borderColor: colors.danger, borderWidth: 1 }]}
        accessible
        accessibilityLabel={minha ? `Você: ${b.texto}` : `Yui: ${tirarMarcas(b.texto)}`}
      >
        {minha ? <Text style={[type.body, { color: colors.btnFg }]} selectable>{b.texto}</Text> : <TextoMarkdown texto={b.texto} cor={colors.text} />}
      </View>
      {b.acao ? <Botao rotulo={b.acao.rotulo} variante="primario" onPress={() => onAbrir(b.acao as AcaoDaYui)} /> : null}
      {b.acao && abreSozinha === false ? <Text style={[type.caption, { color: colors.muted }]}>Toque para abrir</Text> : null}
      {b.situacao === 'enviando' ? <Text style={[type.caption, { color: colors.muted }]}>Enviando…</Text> : null}
      {b.situacao === 'falhou' ? <Botao rotulo="Enviar de novo" variante="secundario" onPress={onTentar} /> : null}
    </View>
  );
}

const estilos = StyleSheet.create({
  tela: { flex: 1, backgroundColor: colors.bg },
  itemLinha: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radius.md, paddingRight: spacing.xs },
  item: { flex: 1, minHeight: TOQUE + spacing.md, padding: spacing.md, gap: spacing.xs, justifyContent: 'center' },
  metaLinha: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  selo: { color: colors.accentText, backgroundColor: colors.accentLight, paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.pill, overflow: 'hidden' },
  seloCelular: { color: colors.muted, borderColor: colors.border, borderWidth: 1, paddingHorizontal: spacing.sm, paddingVertical: 1, borderRadius: radius.pill, overflow: 'hidden' },
  aviso: { backgroundColor: colors.accentLight, borderRadius: radius.md, padding: spacing.md, gap: spacing.xs, marginBottom: spacing.md, minHeight: TOQUE },
  bolha: { maxWidth: '88%', borderRadius: radius.lg, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  bolhaMinha: { backgroundColor: colors.userBubble },
  bolhaYui: { backgroundColor: colors.yuiBubble },
  compositor: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.xs, padding: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.bg },
  campo: { flex: 1, minHeight: TOQUE, maxHeight: 140, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.md, backgroundColor: colors.inputBg, color: colors.text, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, ...type.input },
});
