import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, SafeAreaView, StyleSheet, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { ApiError, createClient, type Me } from './src/api/client.ts';
import { getServerUrl } from './src/config.ts';
import { ConfirmHost } from './src/components/ConfirmHost.tsx';
import { Shell } from './src/components/Shell.tsx';
import { AreaScreen } from './src/screens/AreaScreen.tsx';
import { ConnectScreen } from './src/screens/ConnectScreen.tsx';
import { useLayout } from './src/layout.ts';
import { areaDe, type AreaKey } from './src/nav.ts';
import { useRota } from './src/useRota.ts';
import { clearAll, loadSettings, saveSettings, type Settings } from './src/storage.ts';
import { colors } from './src/theme.ts';

type Session = { settings: Settings; me: Me };

const EXPIRED = 'Sua sessão expirou. Entre novamente.';
const SAIU_SEM_CONFIRMAR = 'Você saiu deste aparelho, mas o servidor não confirmou o encerramento da sessão: ela vence sozinha em até 12 horas.';

const ROLE_LABEL: Record<string, string> = { OWNER: 'Dono', TRUSTED: 'Confiável', MEMBER: 'Membro', GUEST: 'Convidado', BLOCKED: 'Bloqueado' };

export default function App() {
  const serverUrl = getServerUrl();
  const [booting, setBooting] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const expiring = useRef(false);
  const { largo } = useLayout();
  const isOwner = session?.me.role === 'OWNER';
  // A tela aberta fica no endereço (#/admin/logs). Sem sessão a rota não é usada; o endereço fica guardado para depois do login.
  const { rota, ir, limpar: limparRota } = useRota({ dono: Boolean(isOwner), listaNoCelular: !largo, ativo: Boolean(session) });
  const irParaArea = (a: AreaKey) => ir({ area: a, destino: a === 'admin' && !largo ? null : areaDe(a).padrao });

  /** Sessão/token recusado pelo servidor: esquece a sessão e volta ao login. */
  const handleUnauthorized = useCallback(async () => {
    if (expiring.current) return;
    expiring.current = true;
    await clearAll();
    setSession(null);
    setNotice(EXPIRED);
    expiring.current = false;
  }, []);

  // Ao abrir, tenta retomar a sessão salva; se o servidor não responder, volta
  // para a tela de conexão (com o endereço preenchido).
  useEffect(() => {
    (async () => {
      const saved = await loadSettings();
      if (saved) {
        if (saved.via === 'session' && saved.expiresAt && saved.expiresAt <= Date.now()) {
          await clearAll();
          setNotice(EXPIRED);
        } else {
          try {
            // O servidor vem da configuração do build, nunca do que ficou salvo.
            const baseUrl = serverUrl ?? saved.baseUrl;
            const client = createClient({ baseUrl, token: saved.token });
            const me = await client.me();
            setSession({ settings: { ...saved, baseUrl }, me });
          } catch (e) {
            // Token/sessão recusado: esquece. Servidor offline: mantém para tentar de novo.
            if (e instanceof ApiError && e.status === 401) {
              await clearAll();
              if (saved.via === 'session') setNotice(EXPIRED);
            }
          }
        }
      }
      setBooting(false);
    })();
  }, []);

  const client = useMemo(
    () =>
      session
        ? createClient({ baseUrl: session.settings.baseUrl, token: session.settings.token, onUnauthorized: handleUnauthorized })
        : null,
    [session, handleUnauthorized]
  );

  async function onConnected(settings: Settings, me: Me) {
    await saveSettings(settings);
    setNotice(null);
    setSession({ settings, me });
  }

  async function logout() {
    // Sessão de login: encerra no servidor antes de esquecer (Fase 1 do painel). Se o servidor não confirmar, o aparelho sai do mesmo jeito,
    // mas a tela de entrada avisa que a sessão só vence sozinha no servidor (até 12 horas), em vez de fingir que encerrou.
    let aviso: string | null = null;
    if (client && session?.settings.via === 'session') {
      try {
        const r = await client.logout();
        if (!r?.revoked) aviso = SAIU_SEM_CONFIRMAR;
      } catch {
        aviso = SAIU_SEM_CONFIRMAR;
      }
    }
    await clearAll();
    limparRota();
    setNotice(aviso);
    setSession(null);
  }

  if (booting) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" />
      <ConfirmHost />
      {!session || !client ? (
        <ConnectScreen serverUrl={serverUrl} notice={notice} onConnected={onConnected} />
      ) : (
        <Shell rota={rota} onArea={irParaArea} dono={isOwner} roleLabel={ROLE_LABEL[session.me.role] ?? session.me.role} onLogout={logout}>
          <AreaScreen client={client} me={session.me} rota={rota} ir={ir} onLogout={logout} />
        </Shell>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  center: { flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
});
