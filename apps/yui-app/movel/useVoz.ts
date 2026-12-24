// Microfone e voz da Yui no chat. A gravação só existe enquanto a pessoa grava: o arquivo é temporário e é apagado assim que é lido (ou cancelado).
// `vez`: cada gravação e cada fala tem um número; o que chega atrasado (cancelou, trocou de tela, tocou em outra) é descartado.
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  createAudioPlayer, getRecordingPermissionsAsync, requestRecordingPermissionsAsync, setAudioModeAsync, setIsAudioActiveAsync, useAudioRecorder, useAudioRecorderState,
  type AudioPlayer, type RecordingOptions,
} from 'expo-audio';
import { Directory, File, Paths } from 'expo-file-system';
import {
  descartaAoSairDaAba, FORMATO_DA_GRAVACAO, LIMITE_DA_GRAVACAO_MS, MINIMO_DA_GRAVACAO_MS, MSG_GRAVACAO_CURTA, MSG_GRAVACAO_FALHOU, MSG_GRAVACAO_INTERROMPIDA, MSG_NADA_PARA_LER, MSG_NAO_TOCOU,
  MSG_SEM_MICROFONE, silencioWav, sobraDeAudio, textoParaFalar,
} from './audioLogic.ts';
import { textoDoErro } from './erroLogic.ts';
import { audioDe, conexao } from './servicos.ts';

// Voz, não música: um canal e taxa baixa dão ~360 KB por minuto, e o Whisper trabalha em 16 kHz.
const OPCOES: RecordingOptions = {
  extension: `.${FORMATO_DA_GRAVACAO}`,
  sampleRate: 16_000,
  numberOfChannels: 1,
  bitRate: 48_000,
  android: { outputFormat: 'mpeg4', audioEncoder: 'aac' },
  ios: { audioQuality: 64, outputFormat: 'aac ' },
  web: {},
};

const apagar = (uri: string | null | undefined) => { try { if (uri) new File(uri).delete(); } catch { /* já não existe */ } };
const modoDeGravar = () => setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true, interruptionMode: 'doNotMix' });
/** A música de outro app abaixa enquanto a Yui fala e volta depois. */
const modoDeOuvir = () => setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true, interruptionMode: 'duckOthers' });

/** Se o app foi fechado no meio, o temporário ficou: apaga ao abrir a conversa. */
function limparSobras() {
  for (const pasta of [new Directory(Paths.cache, 'Audio'), new Directory(Paths.cache)]) {
    try { for (const a of pasta.exists ? pasta.list() : []) if (a instanceof File && sobraDeAudio(a.name)) apagar(a.uri); } catch { /* fica para a próxima */ }
  }
}

/** Para e solta o tocador. Quando ele nem tinha começado a tocar, o Android não devolve o som ao outro app sozinho: desliga e religa o áudio do app. */
function soltarTocador(player: AudioPlayer) {
  try {
    const tocava = player.playing;
    player.pause();
    player.remove();
    if (!tocava) void setIsAudioActiveAsync(false).catch(() => undefined).then(() => setIsAudioActiveAsync(true)).catch(() => undefined);
  } catch { /* já solto */ }
}

/**
 * No Android só quem toca pausa o som de outro app; o gravador não. Um silêncio em laço pausa a música enquanto a pessoa grava, e ela volta depois.
 * Espera o silêncio começar (no máximo 400 ms). Sem ele a gravação segue igual.
 */
async function pausarOutroSom(): Promise<AudioPlayer | null> {
  try {
    const arquivo = new File(Paths.cache, 'yui-silencio.wav');
    if (!arquivo.exists) arquivo.write(silencioWav());
    const player = createAudioPlayer({ uri: arquivo.uri }, { updateInterval: 100 });
    player.loop = true;
    await new Promise<void>((pronto) => {
      const relogio = setTimeout(pronto, 400);
      player.addListener('playbackStatusUpdate', (s) => { if (s.playing) { clearTimeout(relogio); pronto(); } });
      player.play();
    });
    return player;
  } catch {
    return null;
  }
}

export type EstadoDoMicrofone = 'parado' | 'pedindo' | 'gravando' | 'entendendo';

export function useMicrofone({ ativo, aoEntender, aoAvisar }: { ativo: boolean; aoEntender: (texto: string) => void; aoAvisar: (texto: string | null) => void }) {
  const gravador = useAudioRecorder(OPCOES);
  const { durationMillis } = useAudioRecorderState(gravador, 250);
  const [estado, setEstado] = useState<EstadoDoMicrofone>('parado');
  const vez = useRef(0);
  const agora = useRef<EstadoDoMicrofone>('parado');
  // Guardados à parte: ao fechar a tela o gravador é solto antes da limpeza daqui, e já não diz onde está o arquivo.
  const arquivo = useRef<string | null>(null);
  const silencio = useRef<AudioPlayer | null>(null);
  const saidas = useRef({ aoEntender, aoAvisar });
  saidas.current = { aoEntender, aoAvisar };
  const mudar = useCallback((e: EstadoDoMicrofone) => { agora.current = e; setEstado(e); }, []);

  /** Para o gravador e devolve o arquivo (ou null). Nunca lança. */
  const encerrar = useCallback(async (): Promise<string | null> => {
    let uri = arquivo.current;
    arquivo.current = null;
    if (silencio.current) soltarTocador(silencio.current);
    silencio.current = null;
    try { await gravador.stop(); } catch { /* não chegou a gravar */ }
    try { uri = gravador.uri ?? uri; } catch { /* a tela já fechou */ }
    await modoDeOuvir().catch(() => undefined);
    return uri;
  }, [gravador]);

  const cancelar = useCallback(async (aviso: string | null = null) => {
    if (agora.current === 'parado') return;
    const gravando = agora.current === 'gravando';
    vez.current += 1;
    mudar('parado');
    if (gravando) apagar(await encerrar());
    if (aviso) saidas.current.aoAvisar(aviso);
  }, [encerrar, mudar]);

  const comecar = useCallback(async () => {
    if (agora.current !== 'parado') return;
    const minha = ++vez.current;
    saidas.current.aoAvisar(null);
    mudar('pedindo');
    try {
      const antes = await getRecordingPermissionsAsync();
      const pode = antes.granted || (await requestRecordingPermissionsAsync()).granted;
      if (minha !== vez.current) return;
      if (!pode) { mudar('parado'); saidas.current.aoAvisar(MSG_SEM_MICROFONE); return; }
      await modoDeGravar();
      await gravador.prepareToRecordAsync();
      arquivo.current = gravador.uri;
      if (minha === vez.current) silencio.current = await pausarOutroSom();
      if (minha !== vez.current) { apagar(await encerrar()); return; }
      gravador.record();
      mudar('gravando');
    } catch {
      // Sem o encerrar, o gravador ficaria preparado e recusaria toda gravação seguinte nesta conversa.
      apagar(await encerrar());
      if (minha !== vez.current) return;
      mudar('parado');
      saidas.current.aoAvisar(MSG_GRAVACAO_FALHOU);
    }
  }, [encerrar, gravador, mudar]);

  const terminar = useCallback(async () => {
    if (agora.current !== 'gravando') return;
    const minha = ++vez.current;
    let duracao = 0;
    try { duracao = gravador.getStatus().durationMillis; } catch { /* sem duração: trata como curta */ }
    mudar('entendendo');
    const uri = await encerrar();
    try {
      if (minha !== vez.current) return;
      if (!uri || duracao < MINIMO_DA_GRAVACAO_MS) { mudar('parado'); saidas.current.aoAvisar(MSG_GRAVACAO_CURTA); return; }
      const audio = await new File(uri).base64();
      apagar(uri);
      const r = await conexao.chamar((acesso, base) => audioDe(base).transcrever(acesso, audio, FORMATO_DA_GRAVACAO));
      if (minha !== vez.current) return;
      mudar('parado');
      if (r.ok) saidas.current.aoEntender(r.dados);
      else saidas.current.aoAvisar(textoDoErro(r.erro));
    } catch {
      if (minha !== vez.current) return;
      mudar('parado');
      saidas.current.aoAvisar(MSG_GRAVACAO_FALHOU);
    } finally {
      apagar(uri);
    }
  }, [encerrar, gravador, mudar]);

  useEffect(() => { if (estado === 'gravando' && durationMillis >= LIMITE_DA_GRAVACAO_MS) void terminar(); }, [estado, durationMillis, terminar]);
  useEffect(() => { if (!ativo && descartaAoSairDaAba(agora.current)) void cancelar(agora.current === 'gravando' ? MSG_GRAVACAO_INTERROMPIDA : null); }, [ativo, cancelar]); // trocou de aba
  useEffect(() => {
    // O pedido de permissão do Android também tira o app da frente: por isso só vale enquanto grava.
    const sub = AppState.addEventListener('change', (s) => { if (s === 'background' && agora.current === 'gravando') void cancelar(MSG_GRAVACAO_INTERROMPIDA); });
    return () => sub.remove();
  }, [cancelar]);
  useEffect(() => { limparSobras(); return () => { void cancelar(); }; }, [cancelar]);

  return { estado, duracaoMs: estado === 'gravando' ? durationMillis : 0, comecar, terminar, cancelar: () => void cancelar() };
}

/** A voz da Yui, uma por vez. `chave` é a da mensagem que está sendo preparada ou tocada. */
export function useVozDaYui({ ativo, aoAvisar }: { ativo: boolean; aoAvisar: (texto: string | null) => void }) {
  const [atual, setAtual] = useState<{ chave: string; tocando: boolean } | null>(null);
  const vez = useRef(0);
  const tocador = useRef<{ player: AudioPlayer; uri: string } | null>(null);
  const avisar = useRef(aoAvisar);
  avisar.current = aoAvisar;

  const soltar = useCallback(() => {
    const t = tocador.current;
    tocador.current = null;
    if (!t) return;
    soltarTocador(t.player);
    apagar(t.uri);
  }, []);
  const parar = useCallback(() => { vez.current += 1; soltar(); setAtual(null); }, [soltar]);

  const falar = useCallback(async (chave: string, resposta: string) => {
    const texto = textoParaFalar(resposta);
    if (!texto) { avisar.current(MSG_NADA_PARA_LER); return; }
    parar();
    const minha = vez.current;
    avisar.current(null);
    setAtual({ chave, tocando: false });
    const r = await conexao.chamar((acesso, base) => audioDe(base).falar(acesso, texto));
    if (minha !== vez.current) return;
    if (!r.ok) { setAtual(null); avisar.current(textoDoErro(r.erro)); return; }
    try {
      const arquivo = new File(Paths.cache, `yui-fala-${minha}.wav`);
      arquivo.write(r.dados, { encoding: 'base64' });
      await modoDeOuvir();
      if (minha !== vez.current) { apagar(arquivo.uri); return; }
      const player = createAudioPlayer({ uri: arquivo.uri });
      tocador.current = { player, uri: arquivo.uri };
      player.addListener('playbackStatusUpdate', (s) => {
        if (minha !== vez.current) return;
        if (s.didJustFinish) parar();
        else if (s.error) { parar(); avisar.current(MSG_NAO_TOCOU); }
      });
      player.play();
      setAtual({ chave, tocando: true });
    } catch {
      if (minha !== vez.current) return;
      parar();
      avisar.current(MSG_NAO_TOCOU);
    }
  }, [parar]);

  useEffect(() => { if (!ativo) parar(); }, [ativo, parar]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => { if (s === 'background') parar(); });
    return () => sub.remove();
  }, [parar]);
  useEffect(() => () => { vez.current += 1; soltar(); }, [soltar]);

  return { atual, falar, parar };
}
