import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { ApiError, type YuiClient } from '../api/client.ts';
import {
  errorMessage,
  expireStale,
  fromAgentReply,
  imageExpired,
  imageLimitText,
  resolvePending,
  userMessage,
  type ChatMessage,
} from '../chat/messages.ts';
import { confirmAction } from '../components/confirm.ts';
import { Badge, Button, Icon, IconButton, PageHeader, TextField } from '../components/ui.tsx';
import { clearHistory, loadHistory, saveHistory } from '../storage.ts';
import { colors, fonts, radius, spacing } from '../theme.ts';

type Props = { client: YuiClient };

export function ChatScreen({ client }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  // Relógio da tela: a imagem do chat vira o aviso "expirou" quando o link curto vence (sem esperar outra mensagem).
  const [now, setNow] = useState(Date.now());
  const listRef = useRef<FlatList<ChatMessage>>(null);

  useEffect(() => {
    loadHistory().then((h) => {
      setMessages(expireStale(h));
      setLoaded(true);
    });
  }, []);

  useEffect(() => {
    if (loaded) saveHistory(messages);
  }, [messages, loaded]);

  // Confirmações antigas expiram sozinhas (a API as descarta em 2 minutos).
  useEffect(() => {
    const t = setInterval(() => {
      setMessages((m) => expireStale(m));
      setNow(Date.now());
    }, 15_000);
    return () => clearInterval(t);
  }, []);

  const scrollToEnd = useCallback(() => {
    setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 50);
  }, []);

  async function send(override?: string) {
    const text = (override ?? input).trim();
    if (!text || busy) return;
    setInput('');
    setMessages((m) => [...m, userMessage(text)]);
    setBusy(true);
    scrollToEnd();
    try {
      const reply = await client.send(text);
      setMessages((m) => [...m, fromAgentReply(reply, Date.now(), client.baseUrl)]);
    } catch (e) {
      setMessages((m) => [...m, errorMessage(e instanceof ApiError ? e.message : 'Algo deu errado.')]);
    } finally {
      setBusy(false);
      scrollToEnd();
    }
  }

  async function answer(pendingId: string, approve: boolean) {
    setMessages((m) => resolvePending(m, pendingId, approve ? 'approved' : 'cancelled'));
    setBusy(true);
    try {
      const reply = await client.confirm(pendingId, approve);
      setMessages((m) => [...m, fromAgentReply(reply, Date.now(), client.baseUrl)]);
    } catch (e) {
      setMessages((m) => [...m, errorMessage(e instanceof ApiError ? e.message : 'Algo deu errado.')]);
    } finally {
      setBusy(false);
      scrollToEnd();
    }
  }

  async function newConversation() {
    await clearHistory();
    setMessages([]);
  }
  // Com mensagens na tela, pergunta antes de apagar o histórico; tela vazia não pergunta.
  function pedirNovaConversa() {
    if (messages.length === 0) { newConversation(); return; }
    confirmAction('Iniciar uma nova conversa?', 'O histórico desta conversa será removido deste aparelho. As memórias da Yui e os registros do servidor não são apagados.', () => { newConversation(); }, 'Iniciar');
  }

  const suggestions = ['O que você lembra sobre mim?', 'Como está o meu computador?', 'Me ajuda a organizar o meu dia'];

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <PageHeader
        title="Conversas"
        subtitle="Converse com a Yui"
        right={
          <Button testID="btn-new-chat" label="Nova conversa" variant="ghost" icon="add_comment" onPress={pedirNovaConversa} style={styles.newChat} />
        }
      />

      <FlatList
        ref={listRef}
        testID="message-list"
        data={messages}
        keyExtractor={(m) => m.id}
        contentContainerStyle={styles.list}
        onContentSizeChange={scrollToEnd}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Icon name="chat_bubble" size={36} color={colors.accentText} />
            <Text style={styles.emptyTitle}>Oi! Eu sou a Yui</Text>
            <Text style={styles.emptyText}>
              Converse comigo, peça para eu lembrar de algo ou, se o seu PC estiver configurado, para abrir projetos.
            </Text>
            <View style={styles.examples}>
              {suggestions.map((s) => (
                <Pressable
                  key={s}
                  accessibilityRole="button"
                  onPress={() => send(s)}
                  style={(state: any) => [styles.example, (state.hovered || state.focused) && { backgroundColor: colors.accentLight, borderColor: colors.accent }, state.pressed && { opacity: 0.85 }]}
                >
                  <Text style={styles.exampleText}>{s}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        }
        extraData={now}
        renderItem={({ item }) => <Bubble message={item} busy={busy} onAnswer={answer} now={now} />}
      />

      {busy ? (
        <View style={styles.typing} testID="typing">
          <ActivityIndicator size="small" color={colors.accent} />
          <Text style={styles.typingText}>Yui está pensando…</Text>
        </View>
      ) : null}

      <View style={styles.composer}>
        <View style={styles.composerInner}>
          <TextField
            testID="input-message"
            style={styles.input}
            value={input}
            onChangeText={setInput}
            placeholder="Escreva uma mensagem…"
            placeholderTextColor={colors.muted}
            multiline
            maxLength={4000}
            onSubmitEditing={() => send()}
            blurOnSubmit={false}
            {...(Platform.OS === 'web'
              ? {
                  // Enter envia; Shift+Enter quebra a linha.
                  onKeyPress: (e: any) => {
                    if (e.nativeEvent.key === 'Enter' && !e.nativeEvent.shiftKey) {
                      e.preventDefault?.();
                      send();
                    }
                  },
                }
              : {})}
          />
          <IconButton testID="btn-send" icon="arrow_upward" label="Enviar" filled size={44} onPress={() => send()} disabled={!input.trim() || busy} />
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

/** A imagem do chat (link curto do servidor, vence em minutos): mostra a imagem com o texto alternativo; vencida ou com erro, mostra o aviso e o texto. */
function ChatImageView({ image, now }: { image: NonNullable<ChatMessage['image']>; now: number }) {
  const [failed, setFailed] = useState(false);
  if (failed || imageExpired(image, now)) {
    return (
      <View style={styles.imageGone} testID="chat-image-expired">
        <Icon name="history" size={18} color={colors.muted} />
        <Text style={styles.imageGoneText}>
          {failed ? 'Não consegui abrir a imagem.' : 'A imagem expirou (o link vale poucos minutos). Peça de novo se quiser vê-la.'} {image.alt}
        </Text>
      </View>
    );
  }
  return (
    <Image
      testID="chat-image"
      source={{ uri: image.uri }}
      accessibilityRole="image"
      accessibilityLabel={image.alt}
      alt={image.alt}
      resizeMode="contain"
      onError={() => setFailed(true)}
      style={styles.image}
    />
  );
}

function Bubble({
  message,
  busy,
  onAnswer,
  now,
}: {
  message: ChatMessage;
  busy: boolean;
  onAnswer: (pendingId: string, approve: boolean) => void;
  now: number;
}) {
  const mine = message.role === 'user';
  const isError = message.kind === 'error' || message.kind === 'denied';
  const fg = mine ? colors.btnFg : isError ? colors.danger : colors.text;
  const limitText = imageLimitText(message.imageLimit);
  return (
    <View style={[styles.row, { justifyContent: mine ? 'flex-end' : 'flex-start' }]}>
      <View
        style={[
          styles.bubble,
          mine ? styles.bubbleMine : styles.bubbleYui,
          isError ? { borderColor: colors.danger, backgroundColor: colors.dangerBg } : null,
          message.kind === 'confirmation' ? { borderColor: colors.warning } : null,
        ]}
      >
        {message.kind === 'tool_result' ? <Badge label={message.image ? 'Imagem' : message.tool ?? 'ferramenta'} color={colors.success} /> : null}
        {message.kind === 'confirmation' ? <Badge label="Precisa da sua confirmação" color={colors.warning} /> : null}
        {limitText ? <Badge label="Limite de imagens" color={colors.warning} /> : null}
        <Text selectable style={[styles.bubbleText, { color: fg }]}>
          {message.text}
        </Text>
        {message.image ? <ChatImageView image={message.image} now={now} /> : null}
        {limitText ? <Text style={styles.limitText} testID="chat-image-limit">{limitText}</Text> : null}

        {message.pending ? (
          message.pending.status === 'waiting' ? (
            <View style={styles.actions}>
              <Button
                testID="btn-confirm"
                label="Confirmar"
                onPress={() => onAnswer(message.pending!.id, true)}
                disabled={busy}
                style={styles.actionBtn}
              />
              <Button
                testID="btn-cancel"
                label="Cancelar"
                variant="ghost"
                onPress={() => onAnswer(message.pending!.id, false)}
                disabled={busy}
                style={styles.actionBtn}
              />
            </View>
          ) : (
            <Text style={styles.pendingDone}>
              {message.pending.status === 'approved'
                ? 'Confirmado'
                : message.pending.status === 'cancelled'
                  ? 'Cancelado'
                  : 'Expirou'}
            </Text>
          )
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  newChat: { minHeight: 44, paddingHorizontal: spacing.lg },
  list: { padding: spacing.lg, gap: spacing.sm, flexGrow: 1, width: '100%', maxWidth: 860, alignSelf: 'center' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 64, gap: spacing.sm },
  emptyTitle: { color: colors.text, fontSize: 22, fontFamily: fonts.title, fontWeight: '700' },
  emptyText: { color: colors.muted, textAlign: 'center', maxWidth: 380, lineHeight: 20, fontSize: 14 },
  examples: { width: '100%', maxWidth: 380, gap: 6, marginTop: spacing.md },
  example: {
    minHeight: 44,
    justifyContent: 'center',
    paddingVertical: 10,
    paddingHorizontal: spacing.md,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.muted,
    backgroundColor: colors.surface,
  },
  exampleText: { color: colors.text, fontSize: 14, fontWeight: '600' },
  row: { flexDirection: 'row' },
  bubble: { maxWidth: '85%', borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 10, gap: spacing.sm, borderWidth: 1 },
  bubbleMine: { backgroundColor: colors.btnBg, borderColor: 'transparent' },
  bubbleYui: { backgroundColor: colors.surfaceAlt, borderColor: colors.border },
  bubbleText: { fontSize: 14, lineHeight: 21 },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  actionBtn: { flex: 1, minHeight: 44 },
  pendingDone: { color: colors.muted, fontSize: 12, marginTop: spacing.xs },
  image: { width: 260, height: 260, maxWidth: '100%', borderRadius: radius.sm, backgroundColor: colors.surface },
  imageGone: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs },
  imageGoneText: { flex: 1, color: colors.muted, fontSize: 13, lineHeight: 19, fontStyle: 'italic' },
  limitText: { color: colors.warning, fontSize: 13, lineHeight: 19, fontWeight: '600' },
  typing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
    width: '100%',
    maxWidth: 860,
    alignSelf: 'center',
  },
  typingText: { color: colors.muted, fontSize: 13, fontStyle: 'italic' },
  composer: { borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface, padding: spacing.md },
  composerInner: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm, width: '100%', maxWidth: 860, alignSelf: 'center' },
  input: {
    flex: 1,
    maxHeight: 140,
    minHeight: 44,
    backgroundColor: colors.inputBg,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.sm,
    color: colors.text,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontSize: 16, // 16 px evita o zoom automático do iOS ao focar o campo
  },
});
